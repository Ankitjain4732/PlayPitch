import Link from 'next/link';
import { notFound } from 'next/navigation';
import { requireAdmin } from '@/lib/auth';
import { UUID } from '@/lib/http';
import { getOrg, orgLedger } from '@/lib/services';
import { PageTitle, StatusBadge } from '@/components/ui';
import { OrgPanel } from '@/components/org-panel';

export default async function OrgDetail({ params }: { params: Promise<{ id: string; orgId: string }> }) {
  await requireAdmin();
  const { id, orgId } = await params;
  if (!UUID.test(id) || !UUID.test(orgId)) notFound();
  const org = await getOrg(id, orgId).catch(() => null);
  if (!org) notFound();
  const rows = await orgLedger(orgId, 10);
  return <>
    <p className="mb-2 text-sm text-muted-foreground">
      <Link href="/installations" className="hover:underline">Sites</Link> / <Link href={`/installations/${id}`} className="hover:underline">{org.site_name}</Link>
    </p>
    <PageTitle title={org.name} description={<span>{org.slug}{org.primary_domain ? ` · ${org.primary_domain}` : ''} · <StatusBadge status={org.status} /></span>} />
    <OrgPanel org={JSON.parse(JSON.stringify(org))} initialRows={JSON.parse(JSON.stringify(rows))} />
  </>;
}
