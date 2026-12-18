import Link from 'next/link';
import { currentOrg } from '@/lib/org';

export const dynamic = 'force-dynamic';

export default async function AuthLayout({ children }: { children: React.ReactNode }) {
  const org = await currentOrg();
  return <main className="flex min-h-screen items-center justify-center p-4">
    <div className="w-full max-w-sm">
      <Link href="/" className="mb-6 block text-center text-sm font-semibold tracking-wide text-muted-foreground hover:underline">{org?.site_name ?? 'PlayPitch'}</Link>
      {children}
    </div>
  </main>;
}
