'use client';
import { useState } from 'react';
import { Alert, Button, Field, Input } from '@/components/ui';
import { api } from '@/lib/client';

export function TwoFactorSetup() {
  const [setup, setSetup] = useState<{ secret: string; qr_svg: string } | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  async function start() {
    setBusy(true); setError(null);
    try { setSetup(await api('POST', '/api/admin/account/2fa/setup')); } catch (e) { setError((e as Error).message); } finally { setBusy(false); }
  }
  async function enable(e: React.FormEvent<HTMLFormElement>) {
    e.preventDefault();
    const code = String(new FormData(e.currentTarget).get('code') ?? '').replace(/\s/g, '');
    setBusy(true); setError(null);
    try { const r = await api('POST', '/api/admin/account/2fa/enable', { code }); window.location.href = r.redirect; }
    catch (err) { setError((err as Error).message); } finally { setBusy(false); }
  }

  if (!setup) return <div className="space-y-3">
    {error && <Alert>{error}</Alert>}
    <p className="text-sm text-muted-foreground">Use an authenticator app such as Google Authenticator, 1Password or Authy.</p>
    <Button onClick={start} disabled={busy}>Set up 2FA</Button>
  </div>;
  return <form onSubmit={enable} className="space-y-4">
    {error && <Alert>{error}</Alert>}
    <p className="text-sm">Scan this code with your app, then type the 6-digit code it shows.</p>
    {/* The SVG comes from our own API (qrcode library), not from user input. */}
    <div className="w-48 rounded border border-border bg-white p-2" dangerouslySetInnerHTML={{ __html: setup.qr_svg }} />
    <p className="text-xs text-muted-foreground">Can't scan? Enter this key: <span className="break-all font-mono">{setup.secret}</span></p>
    <Field label="6-digit code"><Input name="code" inputMode="numeric" autoComplete="one-time-code" maxLength={7} required autoFocus /></Field>
    <Button type="submit" disabled={busy}>Turn on 2FA</Button>
  </form>;
}
