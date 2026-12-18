'use client';
import { useState } from 'react';
import { Alert, Button, Card, CardBody, Field, Input } from '@/components/ui';
import { api } from '@/lib/client';

export function DeleteAccount({ balance }: { balance: string }) {
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  async function submit(e: React.FormEvent<HTMLFormElement>) {
    e.preventDefault();
    const f = new FormData(e.currentTarget);
    setBusy(true); setError(null);
    try { const r = await api('DELETE', '/api/me', { password: f.get('password'), confirm: f.get('confirm') }); window.location.href = r.redirect; }
    catch (err) { setError((err as Error).message); setBusy(false); }
  }
  return <Card className="max-w-md"><CardBody>
    <Alert tone="amber">Your account closes for good and your name, email, phone and image are removed. Your balance of <strong>{balance}</strong> goes back to the site.</Alert>
    <form onSubmit={submit} className="mt-4 space-y-4">
      {error && <Alert>{error}</Alert>}
      <Field label="Your password"><Input name="password" type="password" autoComplete="current-password" required /></Field>
      <Field label="Type DELETE to confirm"><Input name="confirm" required pattern="DELETE" autoComplete="off" /></Field>
      <Button type="submit" variant="destructive" disabled={busy}>{busy ? 'Deleting…' : 'Delete my account'}</Button>
    </form>
  </CardBody></Card>;
}
