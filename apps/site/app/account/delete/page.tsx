import { requirePlayer } from '@/lib/auth';
import { balance } from '@/lib/player';
import { credits } from '@/lib/format';
import { PageTitle } from '@/components/ui';
import { DeleteAccount } from '@/components/delete-account';

export default async function Delete() {
  const { ctx, org } = await requirePlayer();
  const bal = await balance(ctx);
  return <>
    <PageTitle title="Delete account" />
    <DeleteAccount balance={`${credits(bal)} ${org.credit_label}`} />
  </>;
}
