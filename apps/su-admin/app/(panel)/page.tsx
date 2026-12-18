import Link from 'next/link';
import { requireAdmin } from '@/lib/auth';
import { credits, ago } from '@/lib/format';
import { dashboard, mismatchedOrgs, staleSites } from '@/lib/services';
import { Card, CardHeader, Empty, PageTitle, Stat, Table, Td, Th } from '@/components/ui';

export default async function Dashboard() {
  await requireAdmin();
  const [t, stale, mism] = await Promise.all([dashboard(), staleSites(), mismatchedOrgs()]);
  return <>
    <PageTitle title="Dashboard" description="Credits issued, sites and anything that needs a look." />
    <div className="grid grid-cols-2 gap-4 lg:grid-cols-4">
      <Stat label="Credits held by orgs" value={credits(t.net_issued)} />
      <Stat label="Active sites" value={`${t.active_sites} of ${t.all_sites}`} />
      <Stat label="Active orgs" value={t.active_orgs} />
      <Stat label="Pushes waiting" value={t.pending_pushes} tone={t.pending_pushes ? 'amber' : undefined} />
      <Stat label="Failed pushes" value={t.failed_pushes} tone={t.failed_pushes ? 'red' : undefined} />
      <Stat label="Sites silent 10 min+" value={t.stale_sites} tone={t.stale_sites ? 'red' : undefined} />
      <Stat label="Balance mismatches" value={t.mismatched_orgs} tone={t.mismatched_orgs ? 'red' : undefined} />
      <Stat label="Total ever credited" value={credits(t.total_credited)} />
    </div>
    <div className="mt-6 grid gap-6 lg:grid-cols-2">
      <Card>
        <CardHeader title="Sites not seen in 10 minutes" />
        {stale.length ? <Table><thead><tr><Th>Site</Th><Th>Last seen</Th></tr></thead><tbody>
          {stale.map((s) => <tr key={s.id}><Td><Link className="underline" href={`/installations/${s.id}`}>{s.name}</Link>
            <span className="ml-2 text-xs text-muted-foreground">{s.domain}</span></Td><Td>{ago(s.last_seen_at)}</Td></tr>)}
        </tbody></Table> : <Empty>Every active site checked in recently.</Empty>}
      </Card>
      <Card>
        <CardHeader title="Balance mismatches" description="SU balance against the total the site reported, with no push in flight." />
        {mism.length ? <Table><thead><tr><Th>Org</Th><Th className="text-right">SU</Th><Th className="text-right">Site</Th></tr></thead><tbody>
          {mism.map((o) => <tr key={o.id}><Td><Link className="underline" href={`/installations/${o.installation_id}/orgs/${o.id}`}>{o.name}</Link>
            <span className="ml-2 text-xs text-muted-foreground">{o.site_name}</span></Td>
            <Td className="num text-right">{credits(o.credit_balance)}</Td><Td className="num text-right text-destructive">{credits(o.last_reported_balance)}</Td></tr>)}
        </tbody></Table> : <Empty>Every org matches.</Empty>}
      </Card>
    </div>
  </>;
}
