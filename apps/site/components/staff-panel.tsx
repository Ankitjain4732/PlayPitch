'use client';
import { useRouter } from 'next/navigation';
import { useState } from 'react';
import { Alert, Badge, Button, Card, CardBody, CardHeader, Empty, Field, Input, Select, StatusBadge, Table, Td, Th } from '@/components/ui';
import { api, newKey } from '@/lib/client';
import { ago, credits } from '@/lib/format';

type S = { id: string; role: string; name: string; email: string; phone: string | null; status: string; totp_enabled: boolean;
  must_change_password: boolean; last_login_at: string | null; locked_until: string | null; float: number | null; players: number; created_by_name: string | null };

export function StaffPanel({ rows, role, floats, creditLabel }: { rows: S[]; role: string; floats: boolean; creditLabel: string }) {
  const router = useRouter();
  const [msg, setMsg] = useState<{ tone: 'red' | 'green' | 'amber'; text: string } | null>(null);
  const [busy, setBusy] = useState(false);
  const [editing, setEditing] = useState<S | null>(null);
  const [floatFor, setFloatFor] = useState<S | null>(null);

  async function act(fn: () => Promise<any>, confirmText?: string) {
    if (confirmText && !window.confirm(confirmText)) return;
    setBusy(true); setMsg(null);
    try { const r = await fn(); if (r?.temp_password) setMsg({ tone: 'amber', text: `Temporary password for ${r.email ?? 'them'}: ${r.temp_password} (shown once)` }); router.refresh(); }
    catch (e) { setMsg({ tone: 'red', text: (e as Error).message }); } finally { setBusy(false); }
  }
  async function add(e: React.FormEvent<HTMLFormElement>) {
    e.preventDefault();
    const form = e.currentTarget;
    const f = Object.fromEntries(new FormData(form));
    await act(async () => { const r = await api('POST', '/api/admin/staff', f); form.reset(); return r; });
  }
  const canEdit = (s: S) => role === 'owner' || s.role === 'manager';

  return <div className="space-y-6">
    {msg && <Alert tone={msg.tone}>{msg.text}</Alert>}
    <Card>
      {rows.length ? <Table><thead><tr><Th>Name</Th><Th>Role</Th><Th>Email</Th><Th className="text-right">Players</Th>{floats && <Th className="text-right">Float</Th>}
        <Th>Status</Th><Th>Last login</Th><Th>Actions</Th></tr></thead>
        <tbody>{rows.map((s) => {
          const locked = s.locked_until && new Date(s.locked_until) > new Date();
          return <tr key={s.id}>
            <Td className="font-medium">{s.name}<div className="text-xs text-muted-foreground">added by {s.created_by_name ?? '-'}</div></Td>
            <Td className="capitalize">{s.role}</Td><Td className="text-muted-foreground">{s.email}</Td>
            <Td className="num text-right">{s.role === 'manager' ? s.players : '-'}</Td>
            {floats && <Td className="num text-right">{s.role === 'manager' ? credits(s.float) : '-'}</Td>}
            <Td><StatusBadge status={s.status} />{locked && <span className="ml-1"><Badge tone="red">locked</Badge></span>}
              {s.must_change_password && <span className="ml-1"><Badge tone="amber">temp password</Badge></span>}</Td>
            <Td className="text-xs">{ago(s.last_login_at)}</Td>
            <Td>{canEdit(s) && <div className="flex flex-wrap gap-1">
              <Button size="sm" variant="outline" onClick={() => setEditing(s)}>Edit</Button>
              {s.role === 'manager' && floats && <Button size="sm" variant="outline" onClick={() => setFloatFor(s)}>Float</Button>}
              {locked && <Button size="sm" variant="outline" disabled={busy} onClick={() => act(() => api('PATCH', `/api/admin/staff/${s.id}`, { unlock: true }))}>Unlock</Button>}
              <Button size="sm" variant="outline" disabled={busy} onClick={() => act(async () => ({ ...(await api('PATCH', `/api/admin/staff/${s.id}`, { reset_password: true })), email: s.email }),
                `Set a temporary password for ${s.email}?`)}>Temp password</Button>
              {s.status === 'active'
                ? <Button size="sm" variant="destructive" disabled={busy} onClick={() => act(() => api('PATCH', `/api/admin/staff/${s.id}`, { status: 'suspended' }), `Suspend ${s.name}? They are signed out now.`)}>Suspend</Button>
                : <Button size="sm" variant="outline" disabled={busy} onClick={() => act(() => api('PATCH', `/api/admin/staff/${s.id}`, { status: 'active' }))}>Reactivate</Button>}
            </div>}</Td>
          </tr>;
        })}</tbody></Table> : <Empty>No staff yet.</Empty>}
    </Card>
    {editing && <Modal title={`Edit ${editing.name}`} onClose={() => setEditing(null)}>
      <form className="space-y-4" onSubmit={async (e) => { e.preventDefault(); const f = new FormData(e.currentTarget);
        await act(() => api('PATCH', `/api/admin/staff/${editing.id}`, { name: f.get('name'), phone: f.get('phone') })); setEditing(null); }}>
        <Field label="Name"><Input name="name" defaultValue={editing.name} required maxLength={60} /></Field>
        <Field label="Phone"><Input name="phone" defaultValue={editing.phone ?? ''} maxLength={30} /></Field>
        <Button type="submit" disabled={busy}>Save</Button>
      </form></Modal>}
    {floatFor && <FloatModal s={floatFor} creditLabel={creditLabel} onClose={() => { setFloatFor(null); router.refresh(); }} />}
    <Card className="max-w-lg"><CardHeader title="Add staff" description="They get a temporary password and must change it at first login." /><CardBody>
      <form onSubmit={add} className="space-y-4">
        <Field label="Role"><Select name="role" defaultValue="manager">{role === 'owner' && <option value="admin">Admin</option>}<option value="manager">Manager</option></Select></Field>
        <Field label="Name"><Input name="name" required maxLength={60} /></Field>
        <Field label="Email"><Input name="email" type="email" required /></Field>
        <Field label="Phone (optional)"><Input name="phone" maxLength={30} /></Field>
        <Button type="submit" disabled={busy}>Add</Button>
      </form>
    </CardBody></Card>
  </div>;
}

function Modal({ title, onClose, children }: { title: string; onClose: () => void; children: React.ReactNode }) {
  return <div className="fixed inset-0 z-20 flex items-center justify-center bg-black/30 p-4" role="dialog" aria-modal="true" onClick={onClose}>
    <Card className="w-full max-w-sm" onClick={(e) => e.stopPropagation()}><CardBody><h3 className="mb-4 font-semibold">{title}</h3>{children}</CardBody></Card>
  </div>;
}

function FloatModal({ s, creditLabel, onClose }: { s: S; creditLabel: string; onClose: () => void }) {
  const [dir, setDir] = useState<'add' | 'remove'>('add');
  const [error, setError] = useState<string | null>(null);
  const [bal, setBal] = useState(Number(s.float ?? 0));
  const [key, setKey] = useState(newKey);
  const [busy, setBusy] = useState(false);
  return <Modal title={`${s.name}: float`} onClose={onClose}>
    <p className="num mb-4 text-3xl font-semibold">{credits(bal)} <span className="text-sm font-normal text-muted-foreground">{creditLabel}</span></p>
    <form className="space-y-4" onSubmit={async (e) => {
      e.preventDefault(); const form = e.currentTarget; const amount = Number(new FormData(form).get('amount'));
      setBusy(true); setError(null);
      try { const r = await api('POST', `/api/admin/staff/${s.id}/float`, { direction: dir, amount, idempotency_key: key }); setBal(Number(r.float)); form.reset(); setKey(newKey()); }
      catch (err) { setError((err as Error).message); } finally { setBusy(false); }
    }}>
      {error && <Alert>{error}</Alert>}
      <div className="grid grid-cols-2 gap-2">{(['add', 'remove'] as const).map((d) => <Button key={d} type="button" variant={dir === d ? 'default' : 'outline'}
        onClick={() => { setDir(d); setKey(newKey()); }}>{d === 'add' ? 'Give' : 'Take back'}</Button>)}</div>
      <Field label="Amount"><Input name="amount" type="number" min={1} step={1} required /></Field>
      <div className="flex gap-2"><Button type="submit" disabled={busy}>Save</Button><Button type="button" variant="outline" onClick={onClose}>Close</Button></div>
    </form>
  </Modal>;
}
