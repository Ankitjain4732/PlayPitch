import Link from 'next/link';
import { requireStaff } from '@/lib/auth';
import { auditLog } from '@/lib/admin';
import { when } from '@/lib/format';
import { Button, Card, Empty, PageTitle, Table, Td, Th } from '@/components/ui';

export default async function Audit({ searchParams }: { searchParams: Promise<{ cursor?: string }> }) {
  const { ctx } = await requireStaff({ roles: ['owner', 'admin'] });
  const { cursor } = await searchParams;
  const c = cursor && /^\d+$/.test(cursor) ? Number(cursor) : null;
  const rows = await auditLog(ctx, c);
  return <>
    <PageTitle title="Audit log" description="Who did what, and when." />
    <Card>
      {rows.length ? <Table><thead><tr><Th>When</Th><Th>Who</Th><Th>Action</Th><Th>Target</Th><Th>Details</Th><Th>IP</Th></tr></thead>
        <tbody>{rows.map((r) => <tr key={r.id}><Td className="whitespace-nowrap">{when(r.created_at)}</Td>
          <Td className="text-xs">{r.actor_name ?? r.actor_type}</Td><Td className="font-mono text-xs">{r.action}</Td>
          <Td className="text-xs text-muted-foreground">{r.target_type ?? '-'}</Td>
          <Td className="max-w-sm truncate font-mono text-xs" title={JSON.stringify(r.details)}>{Object.keys(r.details ?? {}).length ? JSON.stringify(r.details) : '-'}</Td>
          <Td className="text-xs">{r.ip ?? '-'}</Td></tr>)}</tbody></Table> : <Empty>Nothing logged yet.</Empty>}
      {(rows.length === 50 || c) && <div className="flex justify-end gap-2 p-3">
        {c && <Link href="/admin/audit"><Button size="sm" variant="outline">Newest</Button></Link>}
        {rows.length === 50 && <Link href={`/admin/audit?cursor=${rows[rows.length - 1].id}`}><Button size="sm" variant="outline">Older</Button></Link>}
      </div>}
    </Card>
  </>;
}
