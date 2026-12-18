import Link from 'next/link';
import { notFound } from 'next/navigation';
import { requireStaff } from '@/lib/auth';
import { getPlayer, managers, playerCreditRows } from '@/lib/admin';
import { UUID } from '@/lib/http';
import { Alert, PageTitle, StatusBadge } from '@/components/ui';
import { EditPlayer } from '@/components/edit-player';

export default async function EditPlayerPage({ params, searchParams }: { params: Promise<{ id: string }>; searchParams: Promise<{ created?: string }> }) {
  const { ctx, staff, org } = await requireStaff();
  const { id } = await params;
  if (!UUID.test(id)) notFound();
  const p = await getPlayer(ctx, id).catch(() => null);
  if (!p) notFound();
  const [rows, mgrs] = await Promise.all([playerCreditRows(ctx, id), staff.role === 'manager' ? Promise.resolve([]) : managers(ctx)]);
  const { created } = await searchParams;
  return <>
    <p className="mb-2 text-sm"><Link href="/admin/players" className="text-muted-foreground hover:underline">Players</Link></p>
    <PageTitle title={`Edit ${p.username}`} description={<span>{p.display_name} · <StatusBadge status={p.status} /></span>}
      action={<Link className="text-sm underline" href={`/admin/players/${id}`}>View</Link>} />
    {created && <div className="mb-4"><Alert tone="green">Player added. Give them their email and temporary password.</Alert></div>}
    <EditPlayer player={JSON.parse(JSON.stringify(p))} rows={JSON.parse(JSON.stringify(rows))} managers={mgrs}
      role={staff.role} creditLabel={org.credit_label} />
  </>;
}
