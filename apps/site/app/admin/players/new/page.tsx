import { requireStaff } from '@/lib/auth';
import { managers } from '@/lib/admin';
import { PageTitle } from '@/components/ui';
import { NewPlayerForm } from '@/components/new-player-form';

export default async function NewPlayer() {
  const { ctx, staff, org } = await requireStaff();
  const mgrs = staff.role === 'manager' ? [] : await managers(ctx);
  return <>
    <PageTitle title="Add player" description={staff.role === 'manager' ? 'The player is added to your list.' : `The player joins ${org.site_name}.`} />
    <NewPlayerForm managers={mgrs} isManager={staff.role === 'manager'} creditLabel={org.credit_label} />
  </>;
}
