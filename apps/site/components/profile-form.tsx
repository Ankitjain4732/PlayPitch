'use client';
import { useRouter } from 'next/navigation';
import { useRef, useState } from 'react';
import { Alert, Button, Card, CardBody, CardHeader, Field, Input } from '@/components/ui';
import { api } from '@/lib/client';
import { Avatar } from './avatar';

export function ProfileForm({ player }: { player: { display_name: string; phone: string | null; email: string; username: string; avatar_url: string | null } }) {
  const router = useRouter();
  const [avatar, setAvatar] = useState(player.avatar_url);
  const [msg, setMsg] = useState<{ tone: 'red' | 'green'; text: string } | null>(null);
  const [busy, setBusy] = useState(false);
  const file = useRef<HTMLInputElement>(null);

  async function upload(f: File) {
    if (f.size > 2 * 1024 * 1024) { setMsg({ tone: 'red', text: 'Images can be up to 2 MB.' }); return; }
    if (!['image/jpeg', 'image/png'].includes(f.type)) { setMsg({ tone: 'red', text: 'Use a JPG or PNG image.' }); return; }
    const fd = new FormData(); fd.append('image', f);
    setBusy(true); setMsg(null);
    try {
      const r = await fetch('/api/me/avatar', { method: 'POST', body: fd, credentials: 'same-origin' });
      const d = await r.json();
      if (!r.ok) throw new Error(d.error ?? 'Upload failed.');
      setAvatar(d.avatar_url); setMsg({ tone: 'green', text: 'Profile image updated. It is cropped to a square.' }); router.refresh();
    } catch (err) { setMsg({ tone: 'red', text: (err as Error).message }); } finally { setBusy(false); if (file.current) file.current.value = ''; }
  }
  async function save(e: React.FormEvent<HTMLFormElement>) {
    e.preventDefault();
    const f = new FormData(e.currentTarget);
    setBusy(true); setMsg(null);
    try { await api('PATCH', '/api/me', { display_name: f.get('display_name'), phone: f.get('phone') }); setMsg({ tone: 'green', text: 'Saved.' }); router.refresh(); }
    catch (err) { setMsg({ tone: 'red', text: (err as Error).message }); } finally { setBusy(false); }
  }

  return <div className="space-y-6">
    {msg && <Alert tone={msg.tone}>{msg.text}</Alert>}
    <Card><CardHeader title="Profile image" description="JPG or PNG, up to 2 MB. Cropped to a square." /><CardBody className="flex items-center gap-4">
      <Avatar url={avatar} name={player.display_name} size={80} />
      <input ref={file} type="file" accept="image/jpeg,image/png" className="hidden" onChange={(e) => e.target.files?.[0] && upload(e.target.files[0])} />
      <Button variant="outline" disabled={busy} onClick={() => file.current?.click()}>{avatar ? 'Change image' : 'Upload image'}</Button>
      {avatar && <Button variant="ghost" disabled={busy} onClick={async () => { await api('DELETE', '/api/me/avatar'); setAvatar(null); router.refresh(); }}>Remove</Button>}
    </CardBody></Card>
    <Card><CardHeader title="Details" /><CardBody>
      <form onSubmit={save} className="grid gap-4 md:grid-cols-2">
        <Field label="Display name"><Input name="display_name" defaultValue={player.display_name} required maxLength={60} /></Field>
        <Field label="Phone"><Input name="phone" defaultValue={player.phone ?? ''} maxLength={30} /></Field>
        <Field label="Email" hint="Ask your admin or manager to change it."><Input value={player.email} readOnly disabled /></Field>
        <Field label="Username"><Input value={player.username} readOnly disabled /></Field>
        <div><Button type="submit" disabled={busy}>Save</Button></div>
      </form>
    </CardBody></Card>
  </div>;
}
