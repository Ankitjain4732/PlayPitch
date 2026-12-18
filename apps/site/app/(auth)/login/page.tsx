import { redirect } from 'next/navigation';
import { currentWho } from '@/lib/auth';
import { currentOrg } from '@/lib/org';
import { Alert } from '@/components/ui';
import { LoginForm } from './login-form';

export default async function LoginPage({ searchParams }: { searchParams: Promise<{ step?: string }> }) {
  if (!(await currentOrg())) return <Alert>This address is not set up as a site.</Alert>;
  const w = await currentWho();
  if (w) redirect(w.kind === 'staff' ? '/admin' : '/account');
  const { step } = await searchParams;
  return <LoginForm initialStep={step === '2fa' ? '2fa' : 'password'} />;
}
