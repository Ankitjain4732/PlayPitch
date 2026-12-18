import { requireStaff } from '@/lib/auth';
import { settings } from '@/lib/admin';
import { PageTitle } from '@/components/ui';
import { SettingsForm } from '@/components/settings-form';

export default async function Settings() {
  const { ctx } = await requireStaff({ roles: ['owner'] });
  const s = JSON.parse(JSON.stringify(await settings(ctx)));
  return <>
    <PageTitle title="Settings" description="Your site's name, look, stake limits and games." />
    <SettingsForm initial={s} />
  </>;
}
