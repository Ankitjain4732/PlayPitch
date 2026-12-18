import Link from 'next/link';
import { requirePlayer } from '@/lib/auth';
import { earnings, gameFilters } from '@/lib/player';
import { credits, when } from '@/lib/format';
import { Button, Card, CardHeader, Empty, PageTitle, Select, Table, Td, Th } from '@/components/ui';

export default async function Games({ searchParams }: { searchParams: Promise<{ game_type?: string; game?: string }> }) {
  const { ctx } = await requirePlayer();
  const sp = await searchParams;
  const [rows, filters] = await Promise.all([earnings(ctx, sp), gameFilters(ctx)]);
  const types = [...new Set(filters.map((g) => g.game_type))];
  const games = filters.filter((g) => !sp.game_type || g.game_type === sp.game_type);
  // Grouped by game type, then game, then event.
  const groups = new Map<string, Map<string, typeof rows>>();
  for (const r of rows) {
    if (!groups.has(r.game_type)) groups.set(r.game_type, new Map());
    const g = groups.get(r.game_type)!;
    if (!g.has(r.game)) g.set(r.game, []);
    g.get(r.game)!.push(r);
  }
  const sum = (rs: typeof rows) => rs.reduce((a, r) => ({ bets: a.bets + r.bets_count, staked: a.staked + r.staked, ret: a.ret + r.returned, net: a.net + r.net }), { bets: 0, staked: 0, ret: 0, net: 0 });
  const tone = (n: number) => (n >= 0 ? 'text-success' : 'text-destructive');
  const all = sum(rows);
  return <>
    <PageTitle title="Earnings per game" description={`Overall: ${all.bets} bets, staked ${credits(all.staked)}, returned ${credits(all.ret)}, net ${credits(all.net)}`} />
    <form action="/account/games" className="mb-4 flex flex-wrap gap-2">
      <Select name="game_type" defaultValue={sp.game_type ?? ''} className="w-44" aria-label="Game type"><option value="">All game types</option>{types.map((t) => <option key={t}>{t}</option>)}</Select>
      <Select name="game" defaultValue={sp.game ?? ''} className="w-44" aria-label="Game"><option value="">All games</option>{games.map((g) => <option key={g.game}>{g.game}</option>)}</Select>
      <Button type="submit" variant="outline">Filter</Button>
    </form>
    {!rows.length ? <Card><Empty>No games played yet.</Empty></Card> : <div className="space-y-6">
      {[...groups].map(([type, byGame]) => <Card key={type}>
        <CardHeader title={type} description={(() => { const t = sum([...byGame.values()].flat()); return `${t.bets} bets · net ${credits(t.net)}`; })()} />
        {[...byGame].map(([game, events]) => { const t = sum(events); return <div key={game} className="border-b border-border last:border-0">
          <div className="flex items-center justify-between bg-muted/40 px-3 py-2 text-sm font-medium"><span>{game}</span>
            <span className={`num ${tone(t.net)}`}>{credits(t.net)}</span></div>
          <Table><thead><tr><Th>Event</Th><Th>Date</Th><Th className="text-right">Bets</Th><Th className="text-right">Staked</Th><Th className="text-right">Returned</Th><Th className="text-right">Net</Th></tr></thead>
            <tbody>{events.map((e) => <tr key={e.event_id} className="hover:bg-muted/50">
              <Td><Link className="hover:underline" href={`/account/games/${e.event_id}`}>{e.event}</Link>{e.open_bets > 0 && <span className="ml-2 text-xs text-warning">{e.open_bets} open</span>}</Td>
              <Td className="whitespace-nowrap text-xs">{when(e.start_at)}</Td><Td className="num text-right">{e.bets_count}</Td>
              <Td className="num text-right">{credits(e.staked)}</Td><Td className="num text-right">{credits(e.returned)}</Td>
              <Td className={`num text-right ${tone(e.net)}`}>{credits(e.net)}</Td></tr>)}</tbody></Table></div>; })}
      </Card>)}
    </div>}
  </>;
}
