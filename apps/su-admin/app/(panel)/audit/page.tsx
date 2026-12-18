import Link from 'next/link';
import { requireAdmin } from '@/lib/auth';
import { when } from '@/lib/format';
import { auditLog } from '@/lib/services';
import { Button, Card, Empty, PageTitle, Table, Td, Th } from '@/components/ui';

export default async function Audit({ searchParams }: { searchParams: Promise<{ cursor?: string }> }) {
  await requireAdmin();
  const { cursor } = await searchParams;
  const c = cursor && /^\d+$/.test(cursor) ? Number(cursor) : null;
  const rows = await auditLog(c);
  return <>
    <PageTitle title="Audit log" description="Who did what, and when." />
    <Card>
      {rows.length ? <Table><thead><tr><Th>When</Th><Th>Who</Th><Th>Action</Th><Th>Target</Th><Th>Details</Th><Th>IP</Th></tr></thead>
        <tbody>{rows.map((r) => <tr key={r.id}>
          <Td className="whitespace-nowrap">{when(r.created_at)}</Td>
          <Td className="text-xs">{r.admin_email ?? 'system'}</Td>
          <Td className="font-mono text-xs">{r.action}</Td>
          <Td className="text-xs text-muted-foreground">{r.target_type ? `${r.target_type} ${String(r.target_id ?? '').slice(0, 8)}` : '-'}</Td>
          <Td className="max-w-sm truncate font-mono text-xs" title={JSON.stringify(r.details)}>{Object.keys(r.details ?? {}).length ? JSON.stringify(r.details) : '-'}</Td>
          <Td className="text-xs">{r.ip ?? '-'}</Td>
        </tr>)}</tbody></Table> : <Empty>Nothing logged yet.</Empty>}
      {(rows.length === 50 || c) && <div className="flex justify-end gap-2 p-3">
        {c && <Link href="/audit"><Button size="sm" variant="outline">Newest</Button></Link>}
        {rows.length === 50 && <Link href={`/audit?cursor=${rows[rows.length - 1].id}`}><Button size="sm" variant="outline">Older</Button></Link>}
      </div>}
    </Card>
  </>;
}
