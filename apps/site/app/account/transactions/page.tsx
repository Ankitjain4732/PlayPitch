import Link from 'next/link';
import { requirePlayer } from '@/lib/auth';
import { ENTRY_LABEL, gameFilters, ledger, LEDGER_PAGE } from '@/lib/player';
import { credits, when } from '@/lib/format';
import { Button, Card, Empty, Input, PageTitle, Select, Table, Td, Th } from '@/components/ui';

const TYPES = [['', 'All types'], ['credits_added', 'Credits added'], ['game_stake', 'Game stake'], ['game_win', 'Game win'], ['game_refund', 'Refund'], ['credits_taken_back', 'Credits returned']];
const DATE = /^\d{4}-\d{2}-\d{2}$/;

export default async function Transactions({ searchParams }: { searchParams: Promise<Record<string, string | undefined>> }) {
  const { ctx } = await requirePlayer();
  const sp = await searchParams;
  const f = { type: sp.type || undefined, game_type: sp.game_type || undefined, from: sp.from && DATE.test(sp.from) ? sp.from : undefined,
    to: sp.to && DATE.test(sp.to) ? sp.to : undefined, page: Math.max(1, Number(sp.page) || 1) };
  const [{ rows, total, page }, games] = await Promise.all([ledger(ctx, f), gameFilters(ctx)]);
  const types = [...new Set(games.map((g) => g.game_type))];
  const pages = Math.max(1, Math.ceil(total / LEDGER_PAGE));
  const keep = Object.fromEntries(Object.entries({ type: f.type, game_type: f.game_type, from: f.from, to: f.to }).filter(([, v]) => v)) as Record<string, string>;
  const href = (p: number) => `/account/transactions?${new URLSearchParams({ ...keep, page: String(p) })}`;
  return <>
    <PageTitle title="Transactions" description="Every credit in and out of your account." />
    <Card>
      <form action="/account/transactions" className="grid gap-2 border-b border-border p-3 sm:grid-cols-5">
        <Select name="type" defaultValue={f.type ?? ''} aria-label="Type">{TYPES.map(([v, l]) => <option key={v} value={v}>{l}</option>)}</Select>
        <Select name="game_type" defaultValue={f.game_type ?? ''} aria-label="Game type"><option value="">All games</option>{types.map((t) => <option key={t}>{t}</option>)}</Select>
        <Input type="date" name="from" defaultValue={f.from} aria-label="From" />
        <Input type="date" name="to" defaultValue={f.to} aria-label="To" />
        <div className="flex gap-2"><Button type="submit" variant="outline">Filter</Button><Link href="/account/transactions"><Button type="button" variant="ghost">Clear</Button></Link></div>
      </form>
      {rows.length ? <Table><thead><tr><Th>Date</Th><Th>Type</Th><Th>Match or note</Th><Th className="text-right">Amount</Th><Th className="text-right">Balance after</Th></tr></thead>
        <tbody>{rows.map((r, i) => <tr key={i}><Td className="whitespace-nowrap">{when(r.created_at)}</Td><Td>{ENTRY_LABEL[r.entry_type] ?? r.entry_type}</Td>
          <Td className="max-w-md"><span className="line-clamp-2">{r.description || '-'}</span>{r.game && <span className="text-xs text-muted-foreground">{r.game_type} · {r.game}</span>}</Td>
          <Td className={`num text-right font-medium ${r.amount > 0 ? 'text-success' : ''}`}>{r.amount > 0 ? '+' : ''}{credits(r.amount)}</Td>
          <Td className="num text-right">{credits(r.balance_after)}</Td></tr>)}</tbody></Table> : <Empty>No transactions match.</Empty>}
      {pages > 1 && <div className="flex items-center justify-between p-3 text-sm"><span className="text-muted-foreground">Page {page} of {pages}</span>
        <div className="flex gap-2">{page > 1 && <Link href={href(page - 1)}><Button size="sm" variant="outline">Newer</Button></Link>}
          {page < pages && <Link href={href(page + 1)}><Button size="sm" variant="outline">Older</Button></Link>}</div></div>}
    </Card>
  </>;
}
