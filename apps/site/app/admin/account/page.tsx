import { requireStaff } from '@/lib/auth';
import { Alert, Badge, Card, CardBody, CardHeader, PageTitle } from '@/components/ui';
import { PasswordForm } from '@/components/password-form';
import { TwoFactorSetup } from '@/components/two-factor-setup';

export default async function Account() {
  const { staff } = await requireStaff({ allowNo2fa: true });
  const required = staff.role !== 'manager';
  return <>
    <PageTitle title="My account" description={`${staff.email} · ${staff.role}`} />
    {required && !staff.totp_enabled && <div className="mb-6"><Alert tone="amber">2FA is required for owners and admins. Set it up below to use the panel.</Alert></div>}
    <div className="grid gap-6 lg:grid-cols-2">
      <Card><CardHeader title="Two-factor sign-in" action={staff.totp_enabled ? <Badge tone="green">on</Badge> : <Badge tone="amber">not set</Badge>} />
        <CardBody>{staff.totp_enabled ? <p className="text-sm text-muted-foreground">2FA is on.</p> : <TwoFactorSetup />}</CardBody></Card>
      <Card><CardHeader title="Change password" /><CardBody><PasswordForm endpoint="/api/admin/account/password" /></CardBody></Card>
    </div>
  </>;
}
