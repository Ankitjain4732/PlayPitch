import { redirect } from 'next/navigation';
import { currentAdmin } from '@/lib/auth';
import { Nav } from '@/components/nav';

export const dynamic = 'force-dynamic';

export default async function PanelLayout({ children }: { children: React.ReactNode }) {
  const admin = await currentAdmin();
  if (!admin) redirect('/login');
  return <div className="flex min-h-screen flex-col md:flex-row">
    <Nav email={admin.email} />
    <main className="min-w-0 flex-1 p-4 md:p-8"><div className="mx-auto max-w-6xl">{children}</div></main>
  </div>;
}
