import Link from 'next/link';
import { requireStaff } from '@/lib/auth';
import { orgWallet } from '@/lib/admin';
import { credits, when } from '@/lib/format';
import { Button, Card, CardHeader, Empty, PageTitle, Stat, Table, Td, Th } from '@/components/ui';

const KIND: Record<string, string> = { su_credit: 'Credits from SU', su_debit: 'Credits back to SU', staff_credit: 'Given to player', staff_debit: 'Back from player',
  float_credit: 'Given to manager', float_debit: 'Back from manager', account_closed: 'Account closed' };

export default async function Wallet({ searchParams }: { searchParams: Promise<{ cursor?: string }> }) {
  const { ctx, org } = await requireStaff({ roles: ['owner', 'admin'] });
  const { cursor } = await searchParams;
  const c = cursor && /^\d+$/.test(cursor) ? Number(cursor) : null;
  const w = await orgWallet(ctx, c);
  return <>
    <PageTitle title="Org wallet" description={`${org.credit_label} the SU sent to ${org.site_name}, and every move in and out.`} />
    <div className="grid gap-4 sm:grid-cols-3">
      <Stat label="Balance" value={credits(w.balance)} />
      <Stat label="Received from SU" value={credits(w.totals?.from_su)} />
      <Stat label="Returned to SU" value={credits(w.totals?.to_su)} />
    </div>
    <Card className="mt-6"><CardHeader title="Movements" />
      {w.rows.length ? <Table><thead><tr><Th>Date</Th><Th>What</Th><Th>Who</Th><Th>By</Th><Th className="text-right">Amount</Th><Th className="text-right">Balance after</Th></tr></thead>
        <tbody>{w.rows.map((r) => <tr key={r.id}><Td className="whitespace-nowrap">{when(r.created_at)}</Td>
          <Td>{KIND[r.kind] ?? r.kind}{r.su_ledger_id ? <span className="ml-1 text-xs text-muted-foreground">SU #{r.su_ledger_id}</span> : null}</Td>
          <Td>{r.counterparty ?? '-'}</Td><Td className="text-xs text-muted-foreground">{r.by_name}</Td>
          <Td className={`num text-right ${r.amount > 0 ? 'text-success' : ''}`}>{r.amount > 0 ? '+' : ''}{credits(r.amount)}</Td>
          <Td className="num text-right">{credits(r.balance_after)}</Td></tr>)}</tbody></Table> : <Empty>Nothing yet.</Empty>}
      {(w.rows.length === 50 || c) && <div className="flex justify-end gap-2 p-3">
        {c && <Link href="/admin/wallet"><Button size="sm" variant="outline">Newest</Button></Link>}
        {w.rows.length === 50 && <Link href={`/admin/wallet?cursor=${w.rows[w.rows.length - 1].id}`}><Button size="sm" variant="outline">Older</Button></Link>}
      </div>}
    </Card>
  </>;
}
