'use client';
import { useRouter } from 'next/navigation';
import { useState } from 'react';
import { Alert, Button, Card, CardBody, CardHeader, Empty, Field, Input, Select, StatusBadge, Table, Td, Th } from '@/components/ui';
import { api, newKey } from '@/lib/client';
import { ago, credits, when } from '@/lib/format';

type Org = {
  id: string; installation_id: string; name: string; status: string; credit_balance: number; last_reported_balance: number | null;
  last_seen_at: string | null; daily_push_cap: number | null; primary_domain: string | null; site_status: string;
};
type Row = { id: number; direction: string; amount: number; balance_after: number; note: string | null; created_at: string;
  by_email: string | null; push_status: string | null; push_error: string | null };

export function OrgPanel({ org: initial, initialRows }: { org: Org; initialRows: Row[] }) {
  const [org, setOrg] = useState(initial);
  const [rows, setRows] = useState(initialRows);
  const base = `/api/installations/${org.installation_id}/orgs/${org.id}`;
  const live = org.status === 'active' && org.site_status === 'active';

  async function reload() {
    const [o, l] = await Promise.all([api<Org>('GET', base), api<{ rows: Row[] }>('GET', `${base}/ledger?limit=10`)]);
    setOrg(o); setRows(l.rows);
  }

  return <div className="space-y-6">
    <div className="grid gap-6 lg:grid-cols-2">
      <Card><CardBody>
        <p className="text-xs font-medium uppercase tracking-wide text-muted-foreground">Current balance (SU)</p>
        <p className="num mt-1 text-4xl font-semibold">{credits(org.credit_balance)}</p>
        <p className="mt-3 text-sm text-muted-foreground">
          Site reported <span className={`num font-medium ${org.last_reported_balance !== null && org.last_reported_balance !== org.credit_balance ? 'text-warning' : 'text-foreground'}`}>
            {credits(org.last_reported_balance)}</span> · {ago(org.last_seen_at)}
        </p>
        <p className="mt-1 text-xs text-muted-foreground">The site total covers the org wallet, manager floats, players and the house wallet.</p>
        {org.daily_push_cap && <p className="mt-1 text-xs text-muted-foreground">Daily cap: {credits(org.daily_push_cap)}</p>}
      </CardBody></Card>
      <CreditBox base={base} disabled={!live} onDone={reload} />
    </div>
    <Card>
      <CardHeader title="Last 10 ledger rows" action={<a className="text-sm underline" href={`/ledger?org=${org.id}`}>All rows</a>} />
      {rows.length ? <Table><thead><tr>
        <Th>Date</Th><Th>Type</Th><Th className="text-right">Amount</Th><Th className="text-right">Balance after</Th><Th>Push</Th><Th>Note</Th><Th>By</Th>
      </tr></thead><tbody>{rows.map((r) => <tr key={r.id}>
        <Td className="whitespace-nowrap">{when(r.created_at)}</Td>
        <Td>{r.direction === 'credit' ? 'Credits sent' : 'Credits taken back'}</Td>
        <Td className={`num text-right ${r.direction === 'credit' ? 'text-success' : 'text-warning'}`}>{r.direction === 'credit' ? '+' : '-'}{credits(r.amount)}</Td>
        <Td className="num text-right">{credits(r.balance_after)}</Td>
        <Td>{r.push_status ? <span title={r.push_error ?? ''}><StatusBadge status={r.push_status} /></span> : <span className="text-xs text-muted-foreground">reversal</span>}</Td>
        <Td className="max-w-xs truncate" title={r.note ?? ''}>{r.note || '-'}</Td>
        <Td className="text-xs text-muted-foreground">{r.by_email ?? 'system'}</Td>
      </tr>)}</tbody></Table> : <Empty>No credits sent yet.</Empty>}
    </Card>
    <div className="grid gap-6 lg:grid-cols-2">
      <OwnerBox base={base} disabled={!live} />
      <OrgSettings org={org} base={base} onDone={reload} />
    </div>
  </div>;
}

function CreditBox({ base, disabled, onDone }: { base: string; disabled: boolean; onDone: () => Promise<void> }) {
  const [direction, setDirection] = useState<'credit' | 'debit'>('credit');
  const [error, setError] = useState<string | null>(null);
  const [ok, setOk] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  // One key per intended send: a double click or a retry after a network error never sends twice.
  const [key, setKey] = useState(newKey);

  async function submit(e: React.FormEvent<HTMLFormElement>) {
    e.preventDefault();
    const form = e.currentTarget;
    const f = new FormData(form);
    const amount = Number(f.get('amount'));
    if (!Number.isInteger(amount) || amount <= 0) { setError('Enter a whole number above zero.'); return; }
    if (!window.confirm(`${direction === 'credit' ? 'Send' : 'Take back'} ${credits(amount)} credits?`)) return;
    setBusy(true); setError(null); setOk(null);
    try {
      await api('POST', `${base}/credits`, { direction, amount, note: f.get('note'), idempotency_key: key });
      setOk(`${direction === 'credit' ? 'Sent' : 'Took back'} ${credits(amount)} credits. The push to the site is queued.`);
      form.reset(); setKey(newKey()); await onDone();
    } catch (err) { setError((err as Error).message); } finally { setBusy(false); }
  }

  return <Card><CardHeader title="Send or take back credits" /><CardBody>
    {disabled ? <Alert tone="amber">The site or org is not active, so no credits can move.</Alert> :
    <form onSubmit={submit} className="space-y-4">
      {error && <Alert>{error}</Alert>}
      {ok && <Alert tone="green">{ok}</Alert>}
      <div className="grid grid-cols-2 gap-2" role="radiogroup">
        {(['credit', 'debit'] as const).map((d) => <Button key={d} type="button" variant={direction === d ? 'default' : 'outline'}
          aria-pressed={direction === d} onClick={() => { setDirection(d); setKey(newKey()); }}>{d === 'credit' ? 'Send credits' : 'Take back'}</Button>)}
      </div>
      <Field label="Amount"><Input name="amount" type="number" min={1} step={1} required onChange={() => setOk(null)} /></Field>
      <Field label="Note (optional)"><Input name="note" maxLength={500} /></Field>
      <Button type="submit" disabled={busy} className="w-full">{busy ? 'Saving…' : direction === 'credit' ? 'Send credits' : 'Take back credits'}</Button>
    </form>}
  </CardBody></Card>;
}

function OwnerBox({ base, disabled }: { base: string; disabled: boolean }) {
  const [error, setError] = useState<string | null>(null);
  const [made, setMade] = useState<{ email: string; temp_password: string } | null>(null);
  const [busy, setBusy] = useState(false);

  async function submit(e: React.FormEvent<HTMLFormElement>) {
    e.preventDefault();
    const f = Object.fromEntries(new FormData(e.currentTarget));
    setBusy(true); setError(null);
    try { setMade(await api('POST', `${base}/owner`, f)); } catch (err) { setError((err as Error).message); } finally { setBusy(false); }
  }

  return <Card><CardHeader title="Org owner login" description="Creates the org's first owner on the site. They must change the password at first login." /><CardBody>
    {made ? <Alert tone="amber"><p className="font-medium">Give these to the owner. The password is not shown again.</p>
      <p className="mt-2 font-mono text-xs">{made.email}<br />{made.temp_password}</p></Alert> :
    disabled ? <Alert tone="amber">The site and org must be active.</Alert> :
    <form onSubmit={submit} className="space-y-4">
      {error && <Alert>{error}</Alert>}
      <Field label="Owner email"><Input name="email" type="email" required /></Field>
      <Field label="Owner name"><Input name="name" required maxLength={100} /></Field>
      <Field label="Phone (optional)"><Input name="phone" maxLength={30} /></Field>
      <Button type="submit" disabled={busy}>{busy ? 'Creating on the site…' : 'Create owner login'}</Button>
    </form>}
  </CardBody></Card>;
}

function OrgSettings({ org, base, onDone }: { org: Org; base: string; onDone: () => Promise<void> }) {
  const router = useRouter();
  const [error, setError] = useState<string | null>(null);
  const [saved, setSaved] = useState(false);
  const [busy, setBusy] = useState(false);

  async function submit(e: React.FormEvent<HTMLFormElement>) {
    e.preventDefault();
    const f = new FormData(e.currentTarget);
    const cap = String(f.get('daily_push_cap') ?? '').trim();
    setBusy(true); setError(null); setSaved(false);
    try {
      await api('PATCH', base, { name: f.get('name'), status: f.get('status'), primary_domain: f.get('primary_domain'),
        daily_push_cap: cap ? Number(cap) : null });
      setSaved(true); await onDone(); router.refresh();
    } catch (err) { setError((err as Error).message); } finally { setBusy(false); }
  }

  return <Card><CardHeader title="Org settings" /><CardBody>
    <form onSubmit={submit} className="space-y-4">
      {error && <Alert>{error}</Alert>}
      {saved && <Alert tone="green">Saved.</Alert>}
      <Field label="Name"><Input name="name" defaultValue={org.name} required maxLength={100} /></Field>
      <Field label="Status" hint="A suspended org gets no credit pushes.">
        <Select name="status" defaultValue={org.status}><option value="active">Active</option><option value="suspended">Suspended</option></Select></Field>
      <Field label="Own domain"><Input name="primary_domain" defaultValue={org.primary_domain ?? ''} /></Field>
      <Field label="Daily credit cap" hint="Empty means no cap."><Input name="daily_push_cap" type="number" min={1} step={1} defaultValue={org.daily_push_cap ?? ''} /></Field>
      <Button type="submit" disabled={busy || org.site_status !== 'active'}>{busy ? 'Saving…' : 'Save'}</Button>
    </form>
  </CardBody></Card>;
}
