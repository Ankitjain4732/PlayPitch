import { redirect } from 'next/navigation';
import { currentAdmin } from '@/lib/auth';
import { LoginForm } from './login-form';

export const dynamic = 'force-dynamic';

export default async function LoginPage({ searchParams }: { searchParams: Promise<{ step?: string }> }) {
  if (await currentAdmin()) redirect('/');
  const { step } = await searchParams;
  return <LoginForm initialStep={step === '2fa' ? '2fa' : 'password'} />;
}
