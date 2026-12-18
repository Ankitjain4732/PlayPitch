import { redirect } from 'next/navigation';
import { currentWho } from '@/lib/auth';
import { AdminNav } from '@/components/admin-nav';

export const dynamic = 'force-dynamic';

export default async function AdminLayout({ children }: { children: React.ReactNode }) {
  const w = await currentWho();
  if (!w) redirect('/login');
  if (w.kind !== 'staff') redirect('/account');
  return <div className="flex min-h-screen flex-col md:flex-row">
    <AdminNav site={w.org.site_name} name={w.staff.name} role={w.staff.role} />
    <main className="min-w-0 flex-1 p-4 md:p-8"><div className="mx-auto max-w-6xl">{children}</div></main>
  </div>;
}
