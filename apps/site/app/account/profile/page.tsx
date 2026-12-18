import { requirePlayer } from '@/lib/auth';
import { PageTitle } from '@/components/ui';
import { ProfileForm } from '@/components/profile-form';

export default async function Profile() {
  const { player } = await requirePlayer();
  return <>
    <PageTitle title="Profile" />
    <ProfileForm player={JSON.parse(JSON.stringify(player))} />
  </>;
}
