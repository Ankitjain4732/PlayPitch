import Link from 'next/link';
import { notFound } from 'next/navigation';
import { requirePlayer } from '@/lib/auth';
import { ENTRY_LABEL, eventDetail } from '@/lib/player';
import { credits, when } from '@/lib/format';
import { UUID } from '@/lib/http';
import { Card, CardHeader, PageTitle, StatusBadge, Table, Td, Th } from '@/components/ui';

export default async function EventPage({ params }: { params: Promise<{ eventId: string }> }) {
  const { ctx } = await requirePlayer();
  const { eventId } = await params;
  if (!UUID.test(eventId)) notFound();
  const d = await eventDetail(ctx, eventId);
  if (!d.event || !d.bets.length) notFound();
  return <>
    <p className="mb-2 text-sm"><Link href="/account/games" className="text-muted-foreground hover:underline">Earnings per game</Link></p>
    <PageTitle title={d.event.title} description={`${d.event.game_type} · ${d.event.game} · ${when(d.event.start_at)}`} />
    <Card><CardHeader title="Your bets" />
      <Table><thead><tr><Th>Placed</Th><Th>Market</Th><Th>Pick</Th><Th className="text-right">Stake</Th><Th>Result</Th><Th className="text-right">Returned</Th></tr></thead>
        <tbody>{d.bets.map((b) => <tr key={b.id}><Td className="whitespace-nowrap">{when(b.placed_at)}</Td><Td>{b.market}</Td>
          <Td className="capitalize">{b.side}{b.line !== null ? ` ${b.line}` : ''} @ {b.odds}</Td><Td className="num text-right">{credits(b.stake)}</Td>
          <Td><StatusBadge status={b.status} /></Td><Td className="num text-right">{credits(b.payout)}</Td></tr>)}</tbody></Table></Card>
    <Card className="mt-6"><CardHeader title="Ledger rows" />
      <Table><thead><tr><Th>Date</Th><Th>Type</Th><Th className="text-right">Amount</Th><Th className="text-right">Balance after</Th></tr></thead>
        <tbody>{d.rows.map((r, i) => <tr key={i}><Td className="whitespace-nowrap">{when(r.created_at)}</Td><Td>{ENTRY_LABEL[r.entry_type] ?? r.entry_type}</Td>
          <Td className={`num text-right ${r.amount > 0 ? 'text-success' : ''}`}>{r.amount > 0 ? '+' : ''}{credits(r.amount)}</Td>
          <Td className="num text-right">{credits(r.balance_after)}</Td></tr>)}</tbody></Table></Card>
  </>;
}
