import Link from 'next/link';
import { requireStaff } from '@/lib/auth';
import { listPlayers, PAGE } from '@/lib/admin';
import { ago, credits } from '@/lib/format';
import { Button, Card, Empty, PageTitle, Select, StatusBadge, Table, Td, Th } from '@/components/ui';
import { PlayerSearch } from '@/components/player-search';
import { DeletePlayerButton } from '@/components/delete-player';

export default async function Players({ searchParams }: { searchParams: Promise<{ q?: string; page?: string; status?: string }> }) {
  const { ctx, staff } = await requireStaff();
  const sp = await searchParams;
  const q = (sp.q ?? '').trim().slice(0, 100);
  const page = Math.max(1, Number(sp.page) || 1);
  const status = sp.status === 'active' || sp.status === 'suspended' ? sp.status : null;
  const { rows, total } = await listPlayers(ctx, q, page, status);
  const pages = Math.max(1, Math.ceil(total / PAGE));
  const href = (p: number) => `/admin/players?${new URLSearchParams({ ...(q ? { q } : {}), ...(status ? { status } : {}), page: String(p) })}`;
  const canDelete = staff.role !== 'manager';
  return <>
    <PageTitle title="Players" description={`${total} player${total === 1 ? '' : 's'}${staff.role === 'manager' ? ' you manage' : ''}`}
      action={<Link href="/admin/players/new"><Button>Add player</Button></Link>} />
    <Card>
      <div className="flex flex-wrap items-center gap-2 border-b border-border p-3">
        <PlayerSearch initial={q} />
        <form action="/admin/players" className="flex gap-2">
          {q && <input type="hidden" name="q" value={q} />}
          <Select name="status" defaultValue={status ?? ''} className="w-36"><option value="">All statuses</option><option value="active">Active</option><option value="suspended">Suspended</option></Select>
          <Button variant="outline" type="submit">Filter</Button>
        </form>
      </div>
      {rows.length ? <Table><thead><tr>
        <Th>Username</Th><Th>Name</Th><Th>Email</Th>{staff.role !== 'manager' && <Th>Manager</Th>}<Th className="text-right">Credits</Th><Th>Status</Th><Th>Last seen</Th><Th>Actions</Th>
      </tr></thead><tbody>{rows.map((p) => <tr key={p.id} className="hover:bg-muted/50">
        <Td className="font-medium"><Link className="hover:underline" href={`/admin/players/${p.id}`}>{p.username}</Link></Td>
        <Td>{p.display_name}</Td>
        <Td className="text-muted-foreground">{p.email}</Td>
        {staff.role !== 'manager' && <Td className="text-muted-foreground">{p.manager_name ?? '-'}</Td>}
        <Td className="num text-right">{credits(p.credits)}</Td>
        <Td><StatusBadge status={p.status} /></Td>
        <Td className="text-xs">{ago(p.last_login_at)}</Td>
        <Td><div className="flex items-center gap-3 text-sm">
          <Link className="underline" href={`/admin/players/${p.id}/edit`}>Edit</Link>
          <Link className="underline" href={`/admin/players/${p.id}`}>View</Link>
          {canDelete && <DeletePlayerButton id={p.id} username={p.username} credits={Number(p.credits)} />}
        </div></Td>
      </tr>)}</tbody></Table> : <Empty>{q ? 'No player matches that search.' : 'No players yet.'}</Empty>}
      {pages > 1 && <div className="flex items-center justify-between p-3 text-sm">
        <span className="text-muted-foreground">Page {page} of {pages}</span>
        <div className="flex gap-2">
          {page > 1 && <Link href={href(page - 1)}><Button variant="outline" size="sm">Previous</Button></Link>}
          {page < pages && <Link href={href(page + 1)}><Button variant="outline" size="sm">Next</Button></Link>}
        </div></div>}
    </Card>
  </>;
}
