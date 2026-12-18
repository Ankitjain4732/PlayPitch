import Link from 'next/link';
import { redirect } from 'next/navigation';
import { currentWho } from '@/lib/auth';
import { balance } from '@/lib/player';
import { credits } from '@/lib/format';
import { AccountNav } from '@/components/account-nav';

export const dynamic = 'force-dynamic';

export default async function AccountLayout({ children }: { children: React.ReactNode }) {
  const w = await currentWho();
  if (!w) redirect('/login');
  if (w.kind !== 'player') redirect('/admin');
  const bal = await balance(w.ctx);
  return <div className="min-h-screen">
    <header className="border-b border-border bg-white">
      <div className="mx-auto flex h-14 max-w-5xl items-center justify-between px-4">
        <Link href="/" className="font-semibold">{w.org.site_name}</Link>
        <div className="flex items-center gap-3 text-sm"><span className="hidden sm:inline">{w.player.display_name}</span>
          <span className="num rounded-md bg-green-50 px-2 py-1 font-semibold text-green-700">{credits(bal)} {w.org.credit_label}</span></div>
      </div>
      <AccountNav />
    </header>
    <main className="mx-auto max-w-5xl p-4 md:p-8">{children}</main>
  </div>;
}
