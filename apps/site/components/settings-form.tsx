'use client';
import { useRouter } from 'next/navigation';
import { useState } from 'react';
import { Alert, Button, Card, CardBody, CardHeader, Field, Input, Table, Td, Th } from '@/components/ui';
import { api } from '@/lib/client';

type G = { id: string; name: string; game_type: string; enabled: boolean; min_stake: number | null; max_stake: number | null };

export function SettingsForm({ initial }: { initial: { settings: any; games: G[] } }) {
  const router = useRouter();
  const [games, setGames] = useState<G[]>(initial.games);
  const [msg, setMsg] = useState<{ tone: 'red' | 'green'; text: string } | null>(null);
  const [busy, setBusy] = useState(false);
  const s = initial.settings;
  const num = (v: FormDataEntryValue | null) => Number(v);
  const opt = (v: string) => (v.trim() ? Number(v) : null);

  async function save(e: React.FormEvent<HTMLFormElement>) {
    e.preventDefault();
    const f = new FormData(e.currentTarget);
    setBusy(true); setMsg(null);
    try {
      await api('PUT', '/api/admin/settings', {
        site_name: f.get('site_name'), logo_url: f.get('logo_url'), credit_label: f.get('credit_label'),
        min_stake: num(f.get('min_stake')), max_stake: num(f.get('max_stake')),
        managers_can_credit: f.get('managers_can_credit') === 'on', manager_float_enabled: f.get('manager_float_enabled') === 'on',
        games: games.map((g) => ({ id: g.id, enabled: g.enabled, min_stake: g.min_stake, max_stake: g.max_stake })),
      });
      setMsg({ tone: 'green', text: 'Saved.' }); router.refresh();
    } catch (err) { setMsg({ tone: 'red', text: (err as Error).message }); } finally { setBusy(false); }
  }
  const setGame = (id: string, patch: Partial<G>) => setGames(games.map((g) => (g.id === id ? { ...g, ...patch } : g)));

  return <form onSubmit={save} className="space-y-6">
    {msg && <Alert tone={msg.tone}>{msg.text}</Alert>}
    <Card><CardHeader title="Site" /><CardBody className="grid gap-4 md:grid-cols-2">
      <Field label="Site name"><Input name="site_name" defaultValue={s.site_name} required maxLength={60} /></Field>
      <Field label="Logo URL" hint="https:// address of a PNG or SVG, or empty."><Input name="logo_url" defaultValue={s.logo_url ?? ''} /></Field>
      <Field label="What credits are called"><Input name="credit_label" defaultValue={s.credit_label} required maxLength={20} /></Field>
      <div />
      <Field label="Minimum stake"><Input name="min_stake" type="number" min={1} defaultValue={s.min_stake} required /></Field>
      <Field label="Maximum stake"><Input name="max_stake" type="number" min={1} defaultValue={s.max_stake} required /></Field>
      <label className="flex items-center gap-2 text-sm"><input type="checkbox" name="managers_can_credit" defaultChecked={s.managers_can_credit} /> Managers can give credits to their players</label>
      <label className="flex items-center gap-2 text-sm"><input type="checkbox" name="manager_float_enabled" defaultChecked={s.manager_float_enabled} /> Managers have a float</label>
    </CardBody></Card>
    <Card><CardHeader title="Games" description="Turn games on or off, and set limits per game (empty uses the site limits)." />
      <Table><thead><tr><Th>On</Th><Th>Game</Th><Th>Min stake</Th><Th>Max stake</Th></tr></thead>
        <tbody>{games.map((g) => <tr key={g.id}>
          <Td><input type="checkbox" aria-label={`${g.name} on`} checked={g.enabled} onChange={(e) => setGame(g.id, { enabled: e.target.checked })} /></Td>
          <Td>{g.game_type} · {g.name}</Td>
          <Td><Input type="number" min={1} className="w-32" value={g.min_stake ?? ''} onChange={(e) => setGame(g.id, { min_stake: opt(e.target.value) })} /></Td>
          <Td><Input type="number" min={1} className="w-32" value={g.max_stake ?? ''} onChange={(e) => setGame(g.id, { max_stake: opt(e.target.value) })} /></Td>
        </tr>)}</tbody></Table></Card>
    <Button type="submit" disabled={busy}>{busy ? 'Saving…' : 'Save settings'}</Button>
  </form>;
}
