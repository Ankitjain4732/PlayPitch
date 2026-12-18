import Link from 'next/link';
import { requireAdmin } from '@/lib/auth';
import { ago, credits } from '@/lib/format';
import { outbox } from '@/lib/services';
import { Card, Empty, PageTitle, StatusBadge, Table, Td, Th } from '@/components/ui';
import { RetryButton } from '@/components/retry-button';

const TABS = [['', 'Waiting and failed'], ['pending', 'Pending'], ['sent', 'Sending'], ['failed', 'Failed'], ['applied', 'Applied']] as const;

export default async function Outbox({ searchParams }: { searchParams: Promise<{ status?: string }> }) {
  await requireAdmin();
  const { status = '' } = await searchParams;
  const s = TABS.some(([k]) => k === status) ? status : '';
  const rows = await outbox(s || null);
  return <>
    <PageTitle title="Push queue" description="Credit moves waiting to reach a site. The worker retries after 10 s, 1 m, 5 m and 30 m, then marks a push failed." />
    <div className="mb-4 flex flex-wrap gap-1">{TABS.map(([k, label]) =>
      <Link key={k} href={k ? `/outbox?status=${k}` : '/outbox'}
        className={`rounded-md px-3 py-1.5 text-sm ${s === k ? 'bg-white font-medium shadow-sm ring-1 ring-border' : 'text-muted-foreground hover:bg-white'}`}>{label}</Link>)}</div>
    <Card>
      {rows.length ? <Table><thead><tr>
        <Th>Ledger #</Th><Th>Site / org</Th><Th className="text-right">Amount</Th><Th>Status</Th><Th className="text-right">Tries</Th><Th>Next try</Th><Th>Last error</Th><Th></Th>
      </tr></thead><tbody>{rows.map((r) => <tr key={r.id}>
        <Td className="num">{r.ledger_id}</Td>
        <Td><Link className="hover:underline" href={`/installations/${r.installation_id}/orgs/${r.org_id}`}>{r.org_name}</Link>
          <div className="text-xs text-muted-foreground">{r.site_name}</div></Td>
        <Td className="num text-right">{r.direction === 'credit' ? '+' : '-'}{credits(r.amount)}</Td>
        <Td><StatusBadge status={r.status} />{r.reversal_ledger_id && <div className="mt-1 text-xs text-muted-foreground">reversed by #{r.reversal_ledger_id}</div>}</Td>
        <Td className="num text-right">{r.attempts}</Td>
        <Td className="whitespace-nowrap">{r.status === 'pending' || r.status === 'sent' ? ago(r.next_attempt_at).replace(' ago', '') : '-'}</Td>
        <Td className="max-w-xs truncate text-xs" title={r.last_error ?? ''}>{r.last_error || '-'}</Td>
        <Td>{r.status === 'failed' && !r.reversal_ledger_id && <RetryButton id={r.id} />}</Td>
      </tr>)}</tbody></Table> : <Empty>{s === '' ? 'Nothing waiting. Every push reached its site.' : 'Nothing here.'}</Empty>}
    </Card>
  </>;
}
