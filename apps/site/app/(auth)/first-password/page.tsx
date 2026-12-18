import { redirect } from 'next/navigation';
import { currentWho } from '@/lib/auth';
import { Card, CardBody } from '@/components/ui';
import { PasswordForm } from '@/components/password-form';

export default async function FirstPassword() {
  const w = await currentWho();
  if (!w) redirect('/login');
  const temp = w.kind === 'staff' ? w.staff.must_change_password : w.player.must_change_password;
  if (!temp) redirect(w.kind === 'staff' ? '/admin' : '/account');
  return <Card><CardBody>
    <h1 className="text-lg font-semibold">Set your own password</h1>
    <p className="mb-4 mt-1 text-sm text-muted-foreground">You signed in with a temporary password. Pick your own to go on.</p>
    <PasswordForm endpoint="/api/auth/first-password" />
  </CardBody></Card>;
}
