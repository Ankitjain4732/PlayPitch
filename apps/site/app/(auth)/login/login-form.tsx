'use client';
import { useState } from 'react';
import { Alert, Button, Card, CardBody, Field, Input } from '@/components/ui';
import { api } from '@/lib/client';

// The same one form for staff and players. Owners and admins get a second step for their 2FA code.
export function LoginForm({ initialStep }: { initialStep: 'password' | '2fa' }) {
  const [step, setStep] = useState(initialStep);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  async function submit(e: React.FormEvent<HTMLFormElement>) {
    e.preventDefault();
    const f = new FormData(e.currentTarget);
    setBusy(true); setError(null);
    try {
      if (step === 'password') {
        const r = await api('POST', '/api/auth/login', { email: f.get('email'), password: f.get('password') });
        if (r.needs_2fa) { setStep('2fa'); return; }
        window.location.href = r.redirect;
      } else {
        const r = await api('POST', '/api/auth/2fa', { code: String(f.get('code') ?? '').replace(/\s/g, '') });
        window.location.href = r.redirect;
      }
    } catch (err) {
      setError((err as Error).message);
      if ((err as Error).message.includes('expired')) setStep('password');
    } finally { setBusy(false); }
  }

  return <Card><CardBody>
    <h1 className="mb-4 text-lg font-semibold">{step === 'password' ? 'Login' : 'Enter your 2FA code'}</h1>
    <form onSubmit={submit} className="space-y-4">
      {error && <Alert>{error}</Alert>}
      {step === 'password' ? <>
        <Field label="Email"><Input name="email" type="email" autoComplete="username" required autoFocus /></Field>
        <Field label="Password"><Input name="password" type="password" autoComplete="current-password" required /></Field>
      </> : <Field label="Code from your authenticator app">
        <Input name="code" inputMode="numeric" autoComplete="one-time-code" maxLength={7} required autoFocus /></Field>}
      <Button type="submit" className="w-full" disabled={busy}>{busy ? 'Checking…' : step === 'password' ? 'Login' : 'Continue'}</Button>
    </form>
    <p className="mt-4 text-xs text-muted-foreground">Forgot your password? Ask your admin or manager to set a temporary one.</p>
  </CardBody></Card>;
}
