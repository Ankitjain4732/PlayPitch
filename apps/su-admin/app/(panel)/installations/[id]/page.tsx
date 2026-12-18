import Link from 'next/link';
import { notFound } from 'next/navigation';
import { requireAdmin } from '@/lib/auth';
import { ago, credits, when } from '@/lib/format';
import { UUID } from '@/lib/http';
import { getInstallation, listOrgs } from '@/lib/services';
import { Card, CardHeader, Empty, PageTitle, StatusBadge, Table, Td, Th } from '@/components/ui';
import { AddOrg, SiteActions } from '@/components/site-actions';

export default async function SiteDetail({ params, searchParams }: {
  params: Promise<{ id: string }>; searchParams: Promise<{ edit?: string }>;
}) {
  await requireAdmin();
  const { id } = await params;
  if (!UUID.test(id)) notFound();
  const site = await getInstallation(id).catch(() => null);
  if (!site) notFound();
  const orgs = await listOrgs(id);
  const { edit } = await searchParams;
  return <>
    <p className="mb-2 text-sm"><Link href="/installations" className="text-muted-foreground hover:underline">Sites</Link></p>
    <PageTitle title={site.name} description={<span>{site.domain} · <StatusBadge status={site.status} /></span>} />
    <div className="grid gap-6 lg:grid-cols-3">
      <Card className="lg:col-span-1">
        <CardHeader title="Site" />
        <dl className="grid grid-cols-[8rem_1fr] gap-x-3 gap-y-2 p-5 text-sm">
          <dt className="text-muted-foreground">Control API</dt><dd className="break-all">{site.api_base_url}</dd>
          <dt className="text-muted-foreground">Key id</dt><dd className="break-all font-mono text-xs">{site.key_id}</dd>
          <dt className="text-muted-foreground">Secret rotated</dt><dd>{when(site.secret_rotated_at)}</dd>
          <dt className="text-muted-foreground">Credits (SU)</dt><dd className="num">{credits(site.credit_balance)}</dd>
          <dt className="text-muted-foreground">Site reported</dt><dd className="num">{credits(site.last_reported_balance)}</dd>
          <dt className="text-muted-foreground">Last seen</dt><dd>{ago(site.last_seen_at)}</dd>
          <dt className="text-muted-foreground">Contact</dt><dd>{[site.contact_name, site.contact_email].filter(Boolean).join(', ') || '-'}</dd>
          <dt className="text-muted-foreground">Notes</dt><dd className="whitespace-pre-wrap">{site.notes || '-'}</dd>
          <dt className="text-muted-foreground">Created</dt><dd>{when(site.created_at)}</dd>
        </dl>
        <div className="border-t border-border p-5"><SiteActions site={site} startEditing={edit === '1'} /></div>
      </Card>
      <Card className="lg:col-span-2">
        <CardHeader title="Orgs on this site" description="Each org has its own wallet, staff and players on the site."
          action={site.status === 'active' ? <AddOrg siteId={site.id} /> : undefined} />
        {orgs.length ? <Table><thead><tr>
          <Th>Org</Th><Th>Status</Th><Th className="text-right">Credits (SU)</Th><Th className="text-right">Site reported</Th><Th>Daily cap</Th><Th></Th>
        </tr></thead><tbody>{orgs.map((o) => <tr key={o.id} className="hover:bg-muted/50">
          <Td><Link href={`/installations/${site.id}/orgs/${o.id}`} className="font-medium hover:underline">{o.name}</Link>
            <div className="text-xs text-muted-foreground">{o.slug}{o.primary_domain ? ` · ${o.primary_domain}` : ''}</div></Td>
          <Td><StatusBadge status={o.status} /></Td>
          <Td className="num text-right">{credits(o.credit_balance)}</Td>
          <Td className={`num text-right ${o.last_reported_balance !== null && o.last_reported_balance !== o.credit_balance ? 'text-warning' : ''}`}>
            {credits(o.last_reported_balance)}</Td>
          <Td className="num">{o.daily_push_cap ? credits(o.daily_push_cap) : '-'}</Td>
          <Td><Link href={`/installations/${site.id}/orgs/${o.id}`} className="text-sm underline">Open</Link></Td>
        </tr>)}</tbody></Table>
          : <Empty>{site.status === 'active' ? 'No orgs yet. Add one to start sending credits.' : 'Activate the site to add orgs.'}</Empty>}
      </Card>
    </div>
  </>;
}
