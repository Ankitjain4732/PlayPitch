import Link from 'next/link';
import { requirePlayer } from '@/lib/auth';
import { balance, ENTRY_LABEL, ledger } from '@/lib/player';
import { credits, when } from '@/lib/format';
import { Card, CardBody, CardHeader, Empty, Table, Td, Th } from '@/components/ui';
import { Avatar } from '@/components/avatar';

export default async function Overview() {
  const { ctx, player, org } = await requirePlayer();
  const [bal, recent] = await Promise.all([balance(ctx), ledger(ctx, { page: 1 })]);
  return <div className="space-y-6">
    <div className="grid gap-6 md:grid-cols-3">
      <Card className="md:col-span-2"><CardBody>
        <p className="text-xs font-medium uppercase tracking-wide text-muted-foreground">Your balance</p>
        <p className="num mt-1 text-5xl font-semibold">{credits(bal)}</p>
        <p className="mt-1 text-sm text-muted-foreground">{org.credit_label}. Ask your admin or manager for more.</p>
      </CardBody></Card>
      <Card><CardBody className="flex items-center gap-4">
        <Avatar url={player.avatar_url} name={player.display_name} />
        <div className="min-w-0"><p className="truncate font-semibold">{player.display_name}</p><p className="truncate text-sm text-muted-foreground">{player.email}</p>
          <Link href="/account/profile" className="text-sm underline">Edit profile</Link></div>
      </CardBody></Card>
    </div>
    <div className="grid gap-3 sm:grid-cols-3">
      {[['/account/transactions', 'Transactions', 'Every credit in and out'], ['/account/games', 'Earnings per game', 'How you did on each match'],
        ['/', 'Live matches', 'Back to the homepage']].map(([h, t, d]) =>
        <Link key={h} href={h} className="rounded-lg border border-border bg-white p-4 shadow-sm hover:bg-muted/50"><p className="font-medium">{t}</p><p className="text-sm text-muted-foreground">{d}</p></Link>)}
    </div>
    <Card><CardHeader title="Recent activity" action={<Link className="text-sm underline" href="/account/transactions">All</Link>} />
      {recent.rows.length ? <Table><thead><tr><Th>Date</Th><Th>Type</Th><Th>Detail</Th><Th className="text-right">Amount</Th><Th className="text-right">Balance</Th></tr></thead>
        <tbody>{recent.rows.slice(0, 8).map((r, i) => <tr key={i}><Td className="whitespace-nowrap">{when(r.created_at)}</Td><Td>{ENTRY_LABEL[r.entry_type] ?? r.entry_type}</Td>
          <Td className="max-w-xs truncate">{r.description || '-'}</Td>
          <Td className={`num text-right ${r.amount > 0 ? 'text-success' : ''}`}>{r.amount > 0 ? '+' : ''}{credits(r.amount)}</Td><Td className="num text-right">{credits(r.balance_after)}</Td></tr>)}</tbody></Table>
        : <Empty>Nothing yet.</Empty>}</Card>
  </div>;
}
