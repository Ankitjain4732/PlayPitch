import { requireAdmin } from '@/lib/auth';
import { PasswordForm } from '@/components/password-form';
import { Card, CardBody } from '@/components/ui';

export const dynamic = 'force-dynamic';

export default async function ChangePasswordPage() {
  const admin = await requireAdmin({ password: true, twofa: true });
  return <Card><CardBody>
    <h1 className="text-lg font-semibold">Set a new password</h1>
    <p className="mb-4 mt-1 text-sm text-muted-foreground">
      {admin.must_change_password ? 'Your account has a temporary password. Pick your own before going on.' : 'Change your password.'}
    </p>
    <PasswordForm />
  </CardBody></Card>;
}
