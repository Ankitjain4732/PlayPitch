'use client';
import { useRouter } from 'next/navigation';
import { useState } from 'react';
import { Alert, Button, Card, CardBody, CardHeader, Empty, Field, Input, Select, Table, Td, Textarea, Th } from '@/components/ui';
import { api, newKey } from '@/lib/client';
import { credits, when } from '@/lib/format';
import { DeletePlayerButton } from './delete-player';

type Row = { id: number; created_at: string; entry_type: string; amount: number; balance_after: number; description: string | null; by_name: string };
const TYPE: Record<string, string> = { credits_added: 'Added', credits_taken_back: 'Removed', credits_returned: 'Removed', account_closed: 'Account closed' };

export function EditPlayer({ player, rows: initialRows, managers, role, creditLabel }: {
  player: any; rows: Row[]; managers: { id: string; name: string }[]; role: string; creditLabel: string;
}) {
  const router = useRouter();
  const [p, setP] = useState(player);
  const [rows, setRows] = useState(initialRows);
  const [msg, setMsg] = useState<{ tone: 'red' | 'green' | 'amber'; text: string } | null>(null);
  const [busy, setBusy] = useState(false);

  async function save(e: React.FormEvent<HTMLFormElement>) {
    e.preventDefault();
    const f = new FormData(e.currentTarget);
    const data: Record<string, unknown> = { username: f.get('username'), email: f.get('email'), display_name: f.get('display_name'),
      phone: f.get('phone'), status: f.get('status'), notes: f.get('notes') };
    if (role !== 'manager') data.manager_id = f.get('manager_id');
    setBusy(true); setMsg(null);
    try { setP({ ...p, ...(await api('PATCH', `/api/admin/players/${p.id}`, data)) }); setMsg({ tone: 'green', text: 'Saved.' }); router.refresh(); }
    catch (err) { setMsg({ tone: 'red', text: (err as Error).message }); } finally { setBusy(false); }
  }
  async function tempPassword() {
    if (!window.confirm(`Set a temporary password for ${p.username}? They are signed out and must change it at next login.`)) return;
    try { const r = await api('POST', `/api/admin/players/${p.id}/password`); setMsg({ tone: 'amber', text: `Temporary password: ${r.temp_password} (shown once)` }); }
    catch (err) { setMsg({ tone: 'red', text: (err as Error).message }); }
  }

  return <div className="space-y-6">
    <Card><CardHeader title="Player details" action={<div className="flex items-center gap-3">
      <Button size="sm" variant="outline" type="button" onClick={tempPassword}>Set temporary password</Button>
      {role !== 'manager' && <DeletePlayerButton id={p.id} username={p.username} credits={Number(p.credits)} after="/admin/players" />}</div>} />
      <CardBody>
        {msg && <div className="mb-4"><Alert tone={msg.tone}>{msg.text}</Alert></div>}
        <form onSubmit={save} className="grid gap-4 md:grid-cols-3">
          <Field label="Username"><Input name="username" defaultValue={p.username} required pattern="[A-Za-z0-9_.]{3,30}" /></Field>
          <Field label="Email"><Input name="email" type="email" defaultValue={p.email} required /></Field>
          <Field label="Display name"><Input name="display_name" defaultValue={p.display_name} required maxLength={60} /></Field>
          <Field label="Phone"><Input name="phone" defaultValue={p.phone ?? ''} maxLength={30} /></Field>
          <Field label="Status"><Select name="status" defaultValue={p.status}><option value="active">Active</option><option value="suspended">Suspended</option></Select></Field>
          {role !== 'manager' ? <Field label="Manager"><Select name="manager_id" defaultValue={p.manager_id ?? ''}><option value="">No manager</option>
            {managers.map((m) => <option key={m.id} value={m.id}>{m.name}</option>)}</Select></Field> : <div />}
          <div className="flex items-center gap-3 md:col-span-1">
            {p.avatar_url ? <img src={p.avatar_url} alt="" className="h-14 w-14 rounded-full border border-border object-cover" />
              : <div className="grid h-14 w-14 place-items-center rounded-full bg-muted text-lg font-semibold text-muted-foreground">{p.display_name.slice(0, 1)}</div>}
            <p className="text-xs text-muted-foreground">Profile image. The player changes it from their account.</p></div>
          <div className="md:col-span-2"><Field label="Staff notes" hint="Players never see these."><Textarea name="notes" defaultValue={p.notes ?? ''} maxLength={2000} /></Field></div>
          <div className="md:col-span-3"><Button type="submit" disabled={busy}>{busy ? 'Saving…' : 'Save'}</Button></div>
        </form>
      </CardBody></Card>
    <div className="grid gap-6 lg:grid-cols-2">
      <Card><CardBody>
        <p className="text-xs font-medium uppercase tracking-wide text-muted-foreground">Current balance</p>
        <p className="num mt-1 text-4xl font-semibold" aria-live="polite">{credits(p.credits)} <span className="text-base font-normal text-muted-foreground">{creditLabel}</span></p>
        <h3 className="mb-2 mt-6 text-sm font-semibold">Last 10 credit and debit rows</h3>
        {rows.length ? <Table><thead><tr><Th>Date</Th><Th>Type</Th><Th className="text-right">Amount</Th><Th className="text-right">After</Th><Th>By</Th></tr></thead>
          <tbody>{rows.map((r) => <tr key={r.id}><Td className="whitespace-nowrap text-xs">{when(r.created_at)}</Td><Td>{TYPE[r.entry_type] ?? r.entry_type}</Td>
            <Td className={`num text-right ${r.amount > 0 ? 'text-success' : 'text-warning'}`}>{r.amount > 0 ? '+' : ''}{credits(r.amount)}</Td>
            <Td className="num text-right">{credits(r.balance_after)}</Td><Td className="text-xs text-muted-foreground">{r.by_name}</Td></tr>)}</tbody></Table>
          : <Empty>No credits moved yet.</Empty>}
      </CardBody></Card>
      <CreditsBox playerId={p.id} disabled={p.status !== 'active'} creditLabel={creditLabel} role={role}
        onDone={(c, r) => { setP({ ...p, credits: c }); setRows(r); }} />
    </div>
  </div>;
}

function CreditsBox({ playerId, disabled, creditLabel, role, onDone }: { playerId: string; disabled: boolean; creditLabel: string; role: string;
  onDone: (credits: number, rows: Row[]) => void }) {
  const [direction, setDirection] = useState<'add' | 'remove'>('add');
  const [error, setError] = useState<string | null>(null);
  const [ok, setOk] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [key, setKey] = useState(newKey);

  async function submit(e: React.FormEvent<HTMLFormElement>) {
    e.preventDefault();
    const form = e.currentTarget;
    const f = new FormData(form);
    const amount = Number(f.get('amount'));
    if (!Number.isInteger(amount) || amount <= 0) { setError('Enter a whole number above zero.'); return; }
    setBusy(true); setError(null); setOk(null);
    try {
      const r = await api('POST', `/api/admin/players/${playerId}/credits`, { direction, amount, note: f.get('note'), idempotency_key: key });
      onDone(Number(r.credits), r.rows);
      setOk(`${direction === 'add' ? 'Added' : 'Removed'} ${credits(amount)} ${creditLabel.toLowerCase()}.`);
      form.reset(); setKey(newKey());
    } catch (err) { setError((err as Error).message); } finally { setBusy(false); }
  }

  return <Card><CardHeader title={`Add or remove ${creditLabel.toLowerCase()}`}
    description={role === 'manager' ? 'From and back to your float.' : 'From and back to the org wallet.'} /><CardBody>
    {disabled ? <Alert tone="amber">Reactivate the player to move credits.</Alert> :
    <form onSubmit={submit} className="space-y-4">
      {error && <Alert>{error}</Alert>}
      {ok && <Alert tone="green">{ok}</Alert>}
      <div className="grid grid-cols-2 gap-2">
        {(['add', 'remove'] as const).map((d) => <Button key={d} type="button" variant={direction === d ? 'default' : 'outline'} aria-pressed={direction === d}
          onClick={() => { setDirection(d); setKey(newKey()); }}>{d === 'add' ? 'Add' : 'Remove'}</Button>)}
      </div>
      <Field label="Amount"><Input name="amount" type="number" min={1} step={1} required onChange={() => setOk(null)} /></Field>
      <Field label="Note (optional)"><Input name="note" maxLength={200} /></Field>
      <Button type="submit" className="w-full" disabled={busy}>{busy ? 'Saving…' : direction === 'add' ? `Add ${creditLabel.toLowerCase()}` : `Remove ${creditLabel.toLowerCase()}`}</Button>
    </form>}
  </CardBody></Card>;
}
