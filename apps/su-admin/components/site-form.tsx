'use client';
import { useRouter } from 'next/navigation';
import { useState } from 'react';
import { Alert, Button, Card, CardBody, Field, Input, Textarea } from '@/components/ui';
import { api } from '@/lib/client';
import { SecretOnce } from './secret-once';

type Site = { id: string; name: string; domain: string; api_base_url: string; contact_name: string | null; contact_email: string | null; notes: string | null };

export function SiteForm({ site, onDone }: { site?: Site; onDone?: () => void }) {
  const router = useRouter();
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [created, setCreated] = useState<{ id: string; key_id: string; hmac_secret: string } | null>(null);

  async function submit(e: React.FormEvent<HTMLFormElement>) {
    e.preventDefault();
    const f = Object.fromEntries(new FormData(e.currentTarget));
    setBusy(true); setError(null);
    try {
      if (site) { await api('PATCH', `/api/installations/${site.id}`, f); onDone?.(); router.refresh(); }
      else setCreated(await api('POST', '/api/installations', f));
    } catch (err) { setError((err as Error).message); } finally { setBusy(false); }
  }

  if (created) return <Card><CardBody className="space-y-4">
    <SecretOnce keyId={created.key_id} secret={created.hmac_secret}
      note="Put both in the site's control API settings (core.installation_settings), then activate the site." />
    <Button onClick={() => router.push(`/installations/${created.id}`)}>Go to the site</Button>
  </CardBody></Card>;

  return <Card><CardBody>
    <form onSubmit={submit} className="grid gap-4 md:grid-cols-2">
      {error && <div className="md:col-span-2"><Alert>{error}</Alert></div>}
      <Field label="Name"><Input name="name" defaultValue={site?.name} required maxLength={100} /></Field>
      <Field label="Public domain" hint="For example play.example.com"><Input name="domain" defaultValue={site?.domain} required /></Field>
      <div className="md:col-span-2"><Field label="Control API URL" hint="https only. The SU sends signed calls here.">
        <Input name="api_base_url" type="url" defaultValue={site?.api_base_url} placeholder="https://control.play.example.com" required /></Field></div>
      <Field label="Contact name"><Input name="contact_name" defaultValue={site?.contact_name ?? ''} maxLength={100} /></Field>
      <Field label="Contact email"><Input name="contact_email" type="email" defaultValue={site?.contact_email ?? ''} /></Field>
      <div className="md:col-span-2"><Field label="Notes"><Textarea name="notes" defaultValue={site?.notes ?? ''} maxLength={2000} /></Field></div>
      <div className="flex gap-2 md:col-span-2">
        <Button type="submit" disabled={busy}>{busy ? 'Saving…' : site ? 'Save' : 'Create site'}</Button>
        {site && <Button type="button" variant="outline" onClick={onDone}>Cancel</Button>}
      </div>
    </form>
  </CardBody></Card>;
}
