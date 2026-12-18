import Link from 'next/link';
import { requireAdmin } from '@/lib/auth';
import { q } from '@/lib/db';
import { credits, when } from '@/lib/format';
import { UUID } from '@/lib/http';
import { ledger } from '@/lib/services';
import { Button, Card, Empty, Input, PageTitle, Select, StatusBadge, Table, Td, Th } from '@/components/ui';

const DATE = /^\d{4}-\d{2}-\d{2}$/;

export default async function Ledger({ searchParams }: { searchParams: Promise<Record<string, string | undefined>> }) {
  await requireAdmin();
  const sp = await searchParams;
  const f = {
    site: sp.site && UUID.test(sp.site) ? sp.site : undefined,
    org: sp.org && UUID.test(sp.org) ? sp.org : undefined,
    from: sp.from && DATE.test(sp.from) ? sp.from : undefined,
    to: sp.to && DATE.test(sp.to) ? sp.to : undefined,
    cursor: sp.cursor && /^\d+$/.test(sp.cursor) ? Number(sp.cursor) : undefined,
  };
  const [rows, sites, orgs] = await Promise.all([
    ledger({ ...f, limit: 50 }),
    q(`select id, name from su.installations order by name`),
    q(`select o.id, o.name, i.name as site from su.installation_orgs o join su.installations i on i.id = o.installation_id order by i.name, o.name`),
  ]);
  const filters = Object.fromEntries(Object.entries({ site: f.site, org: f.org, from: f.from, to: f.to }).filter(([, v]) => v)) as Record<string, string>;
  const csv = `/api/ledger?${new URLSearchParams({ ...filters, format: 'csv' })}`;
  const next = rows.length === 50 ? `/ledger?${new URLSearchParams({ ...filters, cursor: String(rows[rows.length - 1].id) })}` : null;
  return <>
    <PageTitle title="Credit ledger" description="Every credit sent to or taken back from an org. Rows are never changed; a fix is a new row."
      action={<a href={csv}><Button variant="outline">Export CSV</Button></a>} />
    <Card>
      <form action="/ledger" className="grid gap-2 border-b border-border p-3 md:grid-cols-5">
        <Select name="site" defaultValue={f.site ?? ''}><option value="">All sites</option>{sites.map((s) => <option key={s.id} value={s.id}>{s.name}</option>)}</Select>
        <Select name="org" defaultValue={f.org ?? ''}><option value="">All orgs</option>{orgs.map((o) => <option key={o.id} value={o.id}>{o.site} / {o.name}</option>)}</Select>
        <Input type="date" name="from" defaultValue={f.from} aria-label="From" />
        <Input type="date" name="to" defaultValue={f.to} aria-label="To" />
        <div className="flex gap-2"><Button type="submit" variant="outline">Filter</Button><Link href="/ledger"><Button type="button" variant="ghost">Clear</Button></Link></div>
      </form>
      {rows.length ? <Table><thead><tr>
        <Th>#</Th><Th>Date</Th><Th>Site / org</Th><Th>Type</Th><Th className="text-right">Amount</Th><Th className="text-right">Balance after</Th><Th>Push</Th><Th>Note</Th><Th>By</Th>
      </tr></thead><tbody>{rows.map((r) => <tr key={r.id}>
        <Td className="num text-muted-foreground">{r.id}</Td>
        <Td className="whitespace-nowrap">{when(r.created_at)}</Td>
        <Td><Link className="hover:underline" href={`/installations/${r.installation_id}/orgs/${r.org_id}`}>{r.org_name}</Link>
          <div className="text-xs text-muted-foreground">{r.site_name}</div></Td>
        <Td><StatusBadge status={r.direction} /></Td>
        <Td className="num text-right">{r.direction === 'credit' ? '+' : '-'}{credits(r.amount)}</Td>
        <Td className="num text-right">{credits(r.balance_after)}</Td>
        <Td>{r.push_status ? <StatusBadge status={r.push_status} /> : <span className="text-xs text-muted-foreground">reversal</span>}</Td>
        <Td className="max-w-xs truncate" title={r.note ?? ''}>{r.note || '-'}</Td>
        <Td className="text-xs text-muted-foreground">{r.by_email ?? 'system'}</Td>
      </tr>)}</tbody></Table> : <Empty>No ledger rows match.</Empty>}
      {(next || f.cursor) && <div className="flex justify-end gap-2 p-3">
        {f.cursor && <Link href={`/ledger?${new URLSearchParams(filters)}`}><Button size="sm" variant="outline">Newest</Button></Link>}
        {next && <Link href={next}><Button size="sm" variant="outline">Older</Button></Link>}
      </div>}
    </Card>
  </>;
}
