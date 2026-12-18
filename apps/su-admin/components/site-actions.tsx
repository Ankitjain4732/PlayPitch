'use client';
import { useRouter } from 'next/navigation';
import { useState } from 'react';
import { Alert, Button, Card, CardBody, Field, Input } from '@/components/ui';
import { api } from '@/lib/client';
import { SecretOnce } from './secret-once';
import { SiteForm } from './site-form';

export function SiteActions({ site, startEditing }: { site: any; startEditing: boolean }) {
  const router = useRouter();
  const [editing, setEditing] = useState(startEditing);
  const [error, setError] = useState<string | null>(null);
  const [secret, setSecret] = useState<{ key_id: string; hmac_secret: string } | null>(null);
  const [busy, setBusy] = useState(false);

  async function run(fn: () => Promise<unknown>, confirmText?: string) {
    if (confirmText && !window.confirm(confirmText)) return;
    setBusy(true); setError(null);
    try { await fn(); router.refresh(); } catch (e) { setError((e as Error).message); } finally { setBusy(false); }
  }
  const status = (s: string, c?: string) => run(() => api('POST', `/api/installations/${site.id}/status`, { status: s }), c);

  if (editing) return <SiteForm site={site} onDone={() => setEditing(false)} />;
  return <div className="space-y-3">
    {error && <Alert>{error}</Alert>}
    {secret && <SecretOnce keyId={secret.key_id} secret={secret.hmac_secret}
      note="Put the new secret on the site now. The old one keeps working for 24 hours." />}
    <div className="flex flex-wrap gap-2">
      <Button size="sm" variant="outline" onClick={() => setEditing(true)} disabled={site.status === 'retired'}>Edit</Button>
      {site.status !== 'active' && site.status !== 'retired' &&
        <Button size="sm" onClick={() => status('active')} disabled={busy}>Activate</Button>}
      {site.status === 'active' &&
        <Button size="sm" variant="destructive" disabled={busy} onClick={() => status('suspended', 'Suspend this site? Credit pushes stop until you activate it again.')}>Suspend</Button>}
      {site.status !== 'retired' && <>
        <Button size="sm" variant="outline" disabled={busy} onClick={() => run(async () =>
          setSecret(await api('POST', `/api/installations/${site.id}/rotate-secret`)),
          'Make a new secret? The site must be given it within 24 hours.')}>Rotate secret</Button>
        <Button size="sm" variant="ghost" disabled={busy} onClick={() => status('retired', 'Retire this site for good? This cannot be undone.')}>Retire</Button>
      </>}
    </div>
  </div>;
}

export function AddOrg({ siteId }: { siteId: string }) {
  const router = useRouter();
  const [open, setOpen] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  async function submit(e: React.FormEvent<HTMLFormElement>) {
    e.preventDefault();
    const f = new FormData(e.currentTarget);
    const cap = String(f.get('daily_push_cap') ?? '').trim();
    setBusy(true); setError(null);
    try {
      const r = await api('POST', `/api/installations/${siteId}/orgs`, {
        name: f.get('name'), slug: f.get('slug'), primary_domain: f.get('primary_domain'), daily_push_cap: cap ? Number(cap) : null,
      });
      router.push(`/installations/${siteId}/orgs/${r.id}`);
    } catch (err) { setError((err as Error).message); } finally { setBusy(false); }
  }

  if (!open) return <Button size="sm" onClick={() => setOpen(true)}>Add org</Button>;
  return <div className="fixed inset-0 z-10 flex items-center justify-center bg-black/30 p-4" onClick={() => setOpen(false)}>
    <Card className="w-full max-w-md" onClick={(e) => e.stopPropagation()}><CardBody>
      <h3 className="mb-4 font-semibold">Add org</h3>
      <form onSubmit={submit} className="space-y-4">
        {error && <Alert>{error}</Alert>}
        <Field label="Name"><Input name="name" required maxLength={100} autoFocus /></Field>
        <Field label="Slug" hint="Lowercase letters, digits and dashes."><Input name="slug" required pattern="[a-z0-9-]{2,40}" /></Field>
        <Field label="Own domain (optional)"><Input name="primary_domain" placeholder="play.example.com" /></Field>
        <Field label="Daily credit cap (optional)"><Input name="daily_push_cap" type="number" min={1} step={1} /></Field>
        <div className="flex gap-2"><Button type="submit" disabled={busy}>{busy ? 'Creating on the site…' : 'Create org'}</Button>
          <Button type="button" variant="outline" onClick={() => setOpen(false)}>Cancel</Button></div>
      </form>
    </CardBody></Card>
  </div>;
}
