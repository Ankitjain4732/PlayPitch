'use client';
import { useRouter } from 'next/navigation';
import { useState } from 'react';
import { Alert, Badge, Button, Card, CardBody, CardHeader, Field, Input, StatusBadge, Table, Td, Th } from '@/components/ui';
import { api } from '@/lib/client';
import { ago } from '@/lib/format';

type User = { id: string; email: string; name: string; status: string; totp_enabled: boolean; must_change_password: boolean;
  locked_until: string | null; last_login_at: string | null };

export function UsersPanel({ users, meId }: { users: User[]; meId: string }) {
  const router = useRouter();
  const [error, setError] = useState<string | null>(null);
  const [shown, setShown] = useState<{ email: string; temp_password: string } | null>(null);
  const [busy, setBusy] = useState(false);

  async function act(fn: () => Promise<any>, confirmText?: string) {
    if (confirmText && !window.confirm(confirmText)) return;
    setBusy(true); setError(null);
    try { const r = await fn(); if (r?.temp_password) setShown({ email: r.email ?? '', temp_password: r.temp_password }); router.refresh(); }
    catch (e) { setError((e as Error).message); } finally { setBusy(false); }
  }

  async function add(e: React.FormEvent<HTMLFormElement>) {
    e.preventDefault();
    const form = e.currentTarget;
    const f = Object.fromEntries(new FormData(form));
    await act(async () => { const r = await api('POST', '/api/users', f); form.reset(); return r; });
  }

  const patch = (u: User, data: object, c?: string) =>
    act(async () => ({ ...(await api('PATCH', `/api/users/${u.id}`, data)), email: u.email }), c);

  return <div className="space-y-6">
    {error && <Alert>{error}</Alert>}
    {shown && <Alert tone="amber"><p className="font-medium">Temporary password for {shown.email}. It is not shown again.</p>
      <p className="mt-1 font-mono text-xs">{shown.temp_password}</p></Alert>}
    <Card>
      <Table><thead><tr><Th>Name</Th><Th>Email</Th><Th>Status</Th><Th>2FA</Th><Th>Last sign-in</Th><Th>Actions</Th></tr></thead>
        <tbody>{users.map((u) => {
          const locked = u.locked_until && new Date(u.locked_until) > new Date();
          return <tr key={u.id}>
            <Td className="font-medium">{u.name}{u.id === meId && <span className="ml-2 text-xs text-muted-foreground">(you)</span>}</Td>
            <Td>{u.email}</Td>
            <Td><StatusBadge status={u.status} />{locked && <span className="ml-1"><Badge tone="red">locked</Badge></span>}
              {u.must_change_password && <span className="ml-1"><Badge tone="amber">temp password</Badge></span>}</Td>
            <Td>{u.totp_enabled ? <Badge tone="green">on</Badge> : <Badge tone="amber">not set</Badge>}</Td>
            <Td>{ago(u.last_login_at)}</Td>
            <Td><div className="flex flex-wrap gap-1">
              {locked && <Button size="sm" variant="outline" disabled={busy} onClick={() => patch(u, { unlock: true })}>Unlock</Button>}
              {u.id !== meId && <>
                {u.status === 'active'
                  ? <Button size="sm" variant="destructive" disabled={busy} onClick={() => patch(u, { status: 'suspended' }, `Suspend ${u.email}? They are signed out now.`)}>Suspend</Button>
                  : <Button size="sm" variant="outline" disabled={busy} onClick={() => patch(u, { status: 'active' })}>Reactivate</Button>}
                <Button size="sm" variant="outline" disabled={busy} onClick={() => patch(u, { reset_password: true }, `Give ${u.email} a new temporary password?`)}>Reset password</Button>
                {u.totp_enabled && <Button size="sm" variant="outline" disabled={busy} onClick={() => patch(u, { reset_2fa: true }, `Turn off 2FA for ${u.email}? They must set it up again.`)}>Reset 2FA</Button>}
              </>}
            </div></Td>
          </tr>;
        })}</tbody></Table>
    </Card>
    <Card className="max-w-md"><CardHeader title="Add SU user" /><CardBody>
      <form onSubmit={add} className="space-y-4">
        <Field label="Email"><Input name="email" type="email" required /></Field>
        <Field label="Name"><Input name="name" required maxLength={100} /></Field>
        <Button type="submit" disabled={busy}>Add user</Button>
      </form>
    </CardBody></Card>
  </div>;
}
