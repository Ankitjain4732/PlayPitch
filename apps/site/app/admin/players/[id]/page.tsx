import Link from 'next/link';
import { notFound } from 'next/navigation';
import { requireStaff } from '@/lib/auth';
import { getPlayer, playerBets, playerGameSummary, playerLedger } from '@/lib/admin';
import { credits, when } from '@/lib/format';
import { UUID } from '@/lib/http';
import { ENTRY_LABEL } from '@/lib/player';
import { Button, Card, CardHeader, Empty, PageTitle, StatusBadge, Table, Td, Th } from '@/components/ui';

export default async function ViewPlayer({ params }: { params: Promise<{ id: string }> }) {
  const { ctx } = await requireStaff();
  const { id } = await params;
  if (!UUID.test(id)) notFound();
  const p = await getPlayer(ctx, id).catch(() => null);
  if (!p) notFound();
  const [ledger, bets, games] = await Promise.all([playerLedger(ctx, id, 100), playerBets(ctx, id, 25), playerGameSummary(ctx, id)]);
  return <>
    <p className="mb-2 text-sm"><Link href="/admin/players" className="text-muted-foreground hover:underline">Players</Link></p>
    <PageTitle title={p.display_name} description={<span>@{p.username} · {p.email} · <StatusBadge status={p.status} /></span>}
      action={<Link href={`/admin/players/${id}/edit`}><Button>Edit</Button></Link>} />
    <div className="grid gap-6 lg:grid-cols-3">
      <Card><CardHeader title="Profile" />
        <dl className="grid grid-cols-[7rem_1fr] gap-y-2 p-5 text-sm">
          <dt className="text-muted-foreground">Credits</dt><dd className="num text-lg font-semibold">{credits(p.credits)}</dd>
          <dt className="text-muted-foreground">Phone</dt><dd>{p.phone || '-'}</dd>
          <dt className="text-muted-foreground">Manager</dt><dd>{p.manager_name || '-'}</dd>
          <dt className="text-muted-foreground">Added by</dt><dd>{p.created_by_name || '-'}</dd>
          <dt className="text-muted-foreground">Joined</dt><dd>{when(p.created_at)}</dd>
          <dt className="text-muted-foreground">Last login</dt><dd>{when(p.last_login_at)}</dd>
          <dt className="text-muted-foreground">Notes</dt><dd className="whitespace-pre-wrap">{p.notes || '-'}</dd>
        </dl></Card>
      <Card className="lg:col-span-2"><CardHeader title="Per game" />
        {games.length ? <Table><thead><tr><Th>Game</Th><Th className="text-right">Bets</Th><Th className="text-right">Staked</Th><Th className="text-right">Returned</Th><Th className="text-right">Net</Th></tr></thead>
          <tbody>{games.map((g) => <tr key={g.game_type + g.game}><Td>{g.game_type} · {g.game}</Td><Td className="num text-right">{g.bets}</Td>
            <Td className="num text-right">{credits(g.staked)}</Td><Td className="num text-right">{credits(g.returned)}</Td>
            <Td className={`num text-right ${g.net >= 0 ? 'text-success' : 'text-destructive'}`}>{credits(g.net)}</Td></tr>)}</tbody></Table>
          : <Empty>No bets yet.</Empty>}</Card>
    </div>
    <Card className="mt-6"><CardHeader title="Recent bets" />
      {bets.length ? <Table><thead><tr><Th>Placed</Th><Th>Event</Th><Th>Market</Th><Th>Pick</Th><Th className="text-right">Stake</Th><Th>Status</Th><Th className="text-right">Paid</Th></tr></thead>
        <tbody>{bets.map((b) => <tr key={b.id}><Td className="whitespace-nowrap">{when(b.placed_at)}</Td><Td>{b.event}</Td><Td>{b.market}</Td>
          <Td>{b.side}{b.line !== null ? ` ${b.line}` : ''} @ {b.odds}</Td><Td className="num text-right">{credits(b.stake)}</Td>
          <Td><StatusBadge status={b.status} /></Td><Td className="num text-right">{credits(b.payout)}</Td></tr>)}</tbody></Table>
        : <Empty>No bets yet.</Empty>}</Card>
    <Card className="mt-6"><CardHeader title="Full ledger" description="Last 100 rows." />
      {ledger.length ? <Table><thead><tr><Th>Date</Th><Th>Type</Th><Th>Detail</Th><Th className="text-right">Amount</Th><Th className="text-right">Balance after</Th></tr></thead>
        <tbody>{ledger.map((l, i) => <tr key={i}><Td className="whitespace-nowrap">{when(l.created_at)}</Td><Td>{ENTRY_LABEL[l.entry_type] ?? l.entry_type}</Td>
          <Td className="max-w-md truncate" title={l.description ?? ''}>{l.description || '-'}</Td>
          <Td className={`num text-right ${l.amount > 0 ? 'text-success' : ''}`}>{l.amount > 0 ? '+' : ''}{credits(l.amount)}</Td>
          <Td className="num text-right">{credits(l.balance_after)}</Td></tr>)}</tbody></Table>
        : <Empty>No ledger rows.</Empty>}</Card>
  </>;
}
