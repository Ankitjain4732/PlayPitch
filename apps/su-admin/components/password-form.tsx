'use client';
import { useState } from 'react';
import { Alert, Button, Field, Input } from '@/components/ui';
import { api } from '@/lib/client';

export function PasswordForm() {
  const [error, setError] = useState<string | null>(null);
  const [done, setDone] = useState(false);
  const [busy, setBusy] = useState(false);

  async function submit(e: React.FormEvent<HTMLFormElement>) {
    e.preventDefault();
    const form = e.currentTarget;
    const f = new FormData(form);
    setError(null); setDone(false);
    if (f.get('new_password') !== f.get('confirm')) { setError('The two new passwords do not match.'); return; }
    setBusy(true);
    try {
      const r = await api('POST', '/api/account/password', { current_password: f.get('current_password'), new_password: f.get('new_password') });
      form.reset(); setDone(true);
      if (r.redirect && window.location.pathname !== '/account') window.location.href = r.redirect;
    } catch (err) { setError((err as Error).message); } finally { setBusy(false); }
  }

  return <form onSubmit={submit} className="space-y-4">
    {error && <Alert>{error}</Alert>}
    {done && <Alert tone="green">Password changed. Your other sessions were signed out.</Alert>}
    <Field label="Current password"><Input name="current_password" type="password" autoComplete="current-password" required /></Field>
    <Field label="New password" hint="At least 10 characters, with a letter and a digit.">
      <Input name="new_password" type="password" autoComplete="new-password" minLength={10} required /></Field>
    <Field label="Confirm new password"><Input name="confirm" type="password" autoComplete="new-password" minLength={10} required /></Field>
    <Button type="submit" disabled={busy}>{busy ? 'Saving…' : 'Change password'}</Button>
  </form>;
}
