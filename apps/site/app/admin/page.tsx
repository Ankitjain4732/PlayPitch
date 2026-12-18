import Link from 'next/link';
import { requireStaff } from '@/lib/auth';
import { dashboard } from '@/lib/admin';
import { credits } from '@/lib/format';
import { Button, PageTitle, Stat } from '@/components/ui';

export default async function AdminHome() {
  const { ctx, staff, org } = await requireStaff();
  const d = await dashboard(ctx, staff);
  const label = org.credit_label;
  return <>
    <PageTitle title={`Hello, ${staff.name.split(' ')[0]}`} description={staff.role === 'manager' ? 'Your players only.' : `Everything in ${org.site_name}.`}
      action={<Link href="/admin/players/new"><Button>Add player</Button></Link>} />
    <div className="grid grid-cols-2 gap-4 lg:grid-cols-4">
      <Stat label={staff.role === 'manager' ? `Your float (${label})` : `Org wallet (${label})`} value={credits(d.wallet)} />
      <Stat label={`Held by players (${label})`} value={credits(d.held_by_players)} />
      <Stat label="Active players" value={d.active_players} />
      <Stat label="Players seen today" value={d.seen_today} />
      <Stat label="Bets today" value={d.bets_today} />
      <Stat label={`Staked today (${label})`} value={credits(d.staked_today)} />
      <Stat label={`House net today (${label})`} value={credits(d.net_today)} />
    </div>
  </>;
}
