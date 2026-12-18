import Link from 'next/link';
import { requireStaff } from '@/lib/auth';
import { reportRange, reports } from '@/lib/admin';
import { credits } from '@/lib/format';
import { Alert, Button, Card, CardHeader, Empty, Input, PageTitle, Table, Td, Th } from '@/components/ui';

export default async function Reports({ searchParams }: { searchParams: Promise<Record<string, string>> }) {
  const { ctx, staff } = await requireStaff();
  const sp = await searchParams;
  let range: { from: string; to: string };
  try { range = reportRange(new URLSearchParams(sp)); } catch (e) { return <Alert>{(e as Error).message}</Alert>; }
  const r = await reports(ctx, range.from, range.to);
  const tot = r.byDay.reduce((a, d) => ({ given: a.given + d.given, staked: a.staked + d.staked, paid: a.paid + d.paid, net: a.net + d.net }), { given: 0, staked: 0, paid: 0, net: 0 });
  const tone = (n: number) => (n >= 0 ? 'text-success' : 'text-destructive');
  return <>
    <PageTitle title="Reports" description={staff.role === 'manager' ? 'Your players only.' : 'The whole org.'} />
    <form className="mb-6 flex flex-wrap items-end gap-2" action="/admin/reports">
      <label className="text-sm">From <Input type="date" name="from" defaultValue={range.from} /></label>
      <label className="text-sm">To <Input type="date" name="to" defaultValue={range.to} /></label>
      <Button type="submit" variant="outline">Show</Button>
      <Link href="/admin/reports"><Button type="button" variant="ghost">Last 14 days</Button></Link>
    </form>
    <Card><CardHeader title="By day" description={`Totals: credits given ${credits(tot.given)}, staked ${credits(tot.staked)}, paid ${credits(tot.paid)}, house net ${credits(tot.net)}`} />
      <Table><thead><tr><Th>Day</Th><Th className="text-right">Credits given</Th><Th className="text-right">Taken back</Th><Th className="text-right">Bets</Th>
        <Th className="text-right">Staked</Th><Th className="text-right">Paid out</Th><Th className="text-right">House net</Th></tr></thead>
        <tbody>{r.byDay.map((d) => <tr key={String(d.day)}><Td>{new Date(d.day).toLocaleDateString('en-IN', { day: 'numeric', month: 'short', weekday: 'short' })}</Td>
          <Td className="num text-right">{credits(d.given)}</Td><Td className="num text-right">{credits(d.taken)}</Td><Td className="num text-right">{d.bets}</Td>
          <Td className="num text-right">{credits(d.staked)}</Td><Td className="num text-right">{credits(d.paid)}</Td><Td className={`num text-right ${tone(d.net)}`}>{credits(d.net)}</Td></tr>)}</tbody></Table></Card>
    <div className="mt-6 grid gap-6 lg:grid-cols-2">
      <Card><CardHeader title="By game" />
        {r.byGame.length ? <Table><thead><tr><Th>Game</Th><Th className="text-right">Bets</Th><Th className="text-right">Staked</Th><Th className="text-right">House net</Th></tr></thead>
          <tbody>{r.byGame.map((g) => <tr key={g.game_type + g.game}><Td>{g.game_type} · {g.game}</Td><Td className="num text-right">{g.bets}</Td>
            <Td className="num text-right">{credits(g.staked)}</Td><Td className={`num text-right ${tone(g.net)}`}>{credits(g.net)}</Td></tr>)}</tbody></Table> : <Empty>No bets in this range.</Empty>}</Card>
      <Card><CardHeader title="By player" description="Top 50 by stake." />
        {r.byPlayer.length ? <Table><thead><tr><Th>Player</Th><Th className="text-right">Bets</Th><Th className="text-right">Staked</Th><Th className="text-right">House net</Th></tr></thead>
          <tbody>{r.byPlayer.map((p) => <tr key={p.id}><Td><Link className="hover:underline" href={`/admin/players/${p.id}`}>{p.username}</Link></Td><Td className="num text-right">{p.bets}</Td>
            <Td className="num text-right">{credits(p.staked)}</Td><Td className={`num text-right ${tone(p.net)}`}>{credits(p.net)}</Td></tr>)}</tbody></Table> : <Empty>No bets in this range.</Empty>}</Card>
    </div>
  </>;
}
