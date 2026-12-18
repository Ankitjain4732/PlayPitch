import { requirePlayer } from '@/lib/auth';
import { Card, CardBody, PageTitle } from '@/components/ui';
import { PasswordForm } from '@/components/password-form';

export default async function Password() {
  await requirePlayer();
  return <>
    <PageTitle title="Reset password" description="This is the only place to change your password. Your other devices are signed out." />
    <Card className="max-w-md"><CardBody><PasswordForm endpoint="/api/me/password" /></CardBody></Card>
  </>;
}
