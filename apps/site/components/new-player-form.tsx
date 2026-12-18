'use client';
import { useRouter } from 'next/navigation';
import { useState } from 'react';
import { Alert, Button, Card, CardBody, Field, Input, Select } from '@/components/ui';
import { api, newKey } from '@/lib/client';

export function NewPlayerForm({ managers, isManager, creditLabel }: { managers: { id: string; name: string }[]; isManager: boolean; creditLabel: string }) {
  const router = useRouter();
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [key] = useState(newKey);
  const suggest = () => `${Math.random().toString(36).slice(2, 7)}${Math.floor(Math.random() * 90 + 10)}A`;
  const [pw, setPw] = useState(suggest);

  async function submit(e: React.FormEvent<HTMLFormElement>) {
    e.preventDefault();
    const f = new FormData(e.currentTarget);
    const opening = Number(f.get('opening_credits') || 0);
    setBusy(true); setError(null);
    try {
      const r = await api('POST', '/api/admin/players', {
        username: f.get('username'), email: f.get('email'), display_name: f.get('display_name'), phone: f.get('phone'),
        password: f.get('password'), opening_credits: opening, manager_id: f.get('manager_id') ?? null, idempotency_key: key,
      });
      router.push(`/admin/players/${r.id}/edit?created=1`);
    } catch (err) { setError((err as Error).message); } finally { setBusy(false); }
  }

  return <Card><CardBody>
    <form onSubmit={submit} className="grid gap-4 md:grid-cols-2">
      {error && <div className="md:col-span-2"><Alert>{error}</Alert></div>}
      <Field label="Username" hint="3 to 30 letters, digits, _ or ."><Input name="username" required pattern="[A-Za-z0-9_.]{3,30}" autoComplete="off" /></Field>
      <Field label="Email" hint="The player logs in with this."><Input name="email" type="email" required autoComplete="off" /></Field>
      <Field label="Display name"><Input name="display_name" required maxLength={60} /></Field>
      <Field label="Phone (optional)"><Input name="phone" maxLength={30} /></Field>
      <Field label="Temporary password" hint="Give it to the player. They must change it at first login.">
        <div className="flex gap-2"><Input name="password" value={pw} onChange={(e) => setPw(e.target.value)} required minLength={8} autoComplete="off" />
          <Button type="button" variant="outline" onClick={() => setPw(suggest())}>New</Button></div></Field>
      <Field label={`Opening ${creditLabel.toLowerCase()} (optional)`} hint={isManager ? 'Taken from your float.' : 'Taken from the org wallet.'}>
        <Input name="opening_credits" type="number" min={0} step={1} defaultValue={0} /></Field>
      {!isManager && <Field label="Manager (optional)"><Select name="manager_id" defaultValue=""><option value="">No manager</option>
        {managers.map((m) => <option key={m.id} value={m.id}>{m.name}</option>)}</Select></Field>}
      <div className="md:col-span-2"><Button type="submit" disabled={busy}>{busy ? 'Adding…' : 'Add player'}</Button></div>
    </form>
  </CardBody></Card>;
}
