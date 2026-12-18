import { requireAdmin } from '@/lib/auth';
import { listUsers } from '@/lib/services';
import { PageTitle } from '@/components/ui';
import { UsersPanel } from '@/components/users-panel';

export default async function Users() {
  const me = await requireAdmin();
  const users = JSON.parse(JSON.stringify(await listUsers()));
  return <>
    <PageTitle title="SU users" description="People who can sign in to this panel. New users get a temporary password and must set up 2FA." />
    <UsersPanel users={users} meId={me.id} />
  </>;
}
