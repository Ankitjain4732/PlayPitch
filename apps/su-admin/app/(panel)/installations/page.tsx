import Link from 'next/link';
import { requireAdmin } from '@/lib/auth';
import { ago, credits } from '@/lib/format';
import { listInstallations } from '@/lib/services';
import { Button, Card, Empty, Input, PageTitle, StatusBadge, Table, Td, Th } from '@/components/ui';

export default async function Sites({ searchParams }: { searchParams: Promise<{ q?: string; page?: string }> }) {
  await requireAdmin();
  const sp = await searchParams;
  const search = (sp.q ?? '').trim().slice(0, 100);
  const page = Math.max(1, Number(sp.page) || 1);
  const { rows, total, pageSize } = await listInstallations(search, page);
  const pages = Math.max(1, Math.ceil(total / pageSize));
  const href = (p: number) => `/installations?${new URLSearchParams({ ...(search ? { q: search } : {}), page: String(p) })}`;
  return <>
    <PageTitle title="Sites" description={`${total} installation${total === 1 ? '' : 's'}`}
      action={<Link href="/installations/new"><Button>Add site</Button></Link>} />
    <Card>
      <form className="flex gap-2 border-b border-border p-3" action="/installations">
        <Input name="q" defaultValue={search} placeholder="Search name or domain" className="max-w-sm" />
        <Button variant="outline" type="submit">Search</Button>
      </form>
      {rows.length ? <Table><thead><tr>
        <Th>Name</Th><Th>Domain</Th><Th>Status</Th><Th className="text-right">Orgs</Th><Th className="text-right">Credits</Th><Th>Last seen</Th><Th>Actions</Th>
      </tr></thead><tbody>{rows.map((s) => <tr key={s.id} className="hover:bg-muted/50">
        <Td className="font-medium"><Link href={`/installations/${s.id}`} className="hover:underline">{s.name}</Link></Td>
        <Td className="text-muted-foreground">{s.domain}</Td>
        <Td><StatusBadge status={s.status} /></Td>
        <Td className="num text-right">{s.org_count}</Td>
        <Td className="num text-right">{credits(s.credit_balance)}</Td>
        <Td>{ago(s.last_seen_at)}</Td>
        <Td><Link className="text-sm underline" href={`/installations/${s.id}`}>View</Link>
          <Link className="ml-3 text-sm underline" href={`/installations/${s.id}?edit=1`}>Edit</Link></Td>
      </tr>)}</tbody></Table> : <Empty>{search ? 'No site matches that search.' : 'No sites yet. Add the first one.'}</Empty>}
      {pages > 1 && <div className="flex items-center justify-between p-3 text-sm">
        <span className="text-muted-foreground">Page {page} of {pages}</span>
        <div className="flex gap-2">
          {page > 1 && <Link href={href(page - 1)}><Button variant="outline" size="sm">Previous</Button></Link>}
          {page < pages && <Link href={href(page + 1)}><Button variant="outline" size="sm">Next</Button></Link>}
        </div></div>}
    </Card>
  </>;
}
