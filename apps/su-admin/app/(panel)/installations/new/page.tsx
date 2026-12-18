import { requireAdmin } from '@/lib/auth';
import { PageTitle } from '@/components/ui';
import { SiteForm } from '@/components/site-form';

export default async function NewSite() {
  await requireAdmin();
  return <>
    <PageTitle title="Add site" description="A new installation starts as pending. Activate it once its control API is set up with the key below." />
    <SiteForm />
  </>;
}
