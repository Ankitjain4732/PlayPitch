import { requireAdmin } from '@/lib/auth';
import { Alert, Badge, Card, CardBody, CardHeader, PageTitle } from '@/components/ui';
import { PasswordForm } from '@/components/password-form';
import { TwoFactorSetup } from '@/components/two-factor-setup';

export default async function Account() {
  const me = await requireAdmin({ twofa: true });
  return <>
    <PageTitle title="My account" description={me.email} />
    {!me.totp_enabled && <div className="mb-6"><Alert tone="amber">2FA is required for SU users. Set it up below to use the rest of the panel.</Alert></div>}
    <div className="grid gap-6 lg:grid-cols-2">
      <Card><CardHeader title="Two-factor sign-in" action={me.totp_enabled ? <Badge tone="green">on</Badge> : <Badge tone="amber">not set</Badge>} />
        <CardBody>{me.totp_enabled
          ? <p className="text-sm text-muted-foreground">2FA is on. If you lose your phone, another SU user can reset it from SU users.</p>
          : <TwoFactorSetup />}</CardBody></Card>
      <Card><CardHeader title="Change password" /><CardBody><PasswordForm /></CardBody></Card>
    </div>
  </>;
}
