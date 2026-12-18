import { requireStaff } from '@/lib/auth';
import { listStaff } from '@/lib/admin';
import { PageTitle } from '@/components/ui';
import { StaffPanel } from '@/components/staff-panel';

export default async function StaffPage() {
  const { ctx, staff, org } = await requireStaff({ roles: ['owner', 'admin'] });
  const rows = JSON.parse(JSON.stringify(await listStaff(ctx, staff)));
  return <>
    <PageTitle title="Staff" description={staff.role === 'owner' ? 'Admins and managers in your org.' : 'Managers in your org.'} />
    <StaffPanel rows={rows} role={staff.role} floats={org.manager_float_enabled} creditLabel={org.credit_label} />
  </>;
}
