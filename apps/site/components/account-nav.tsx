'use client';
import Link from 'next/link';
import { usePathname } from 'next/navigation';
import { api } from '@/lib/client';

const LINKS = [['/account', 'Overview'], ['/account/transactions', 'Transactions'], ['/account/games', 'Earnings per game'],
  ['/account/profile', 'Profile'], ['/account/password', 'Password'], ['/account/delete', 'Delete account']] as const;

export function AccountNav() {
  const path = usePathname();
  const active = (h: string) => (h === '/account' ? path === h : path.startsWith(h));
  return <nav className="mx-auto flex max-w-5xl gap-1 overflow-x-auto px-4">
    {LINKS.map(([h, l]) => <Link key={h} href={h} className={`whitespace-nowrap border-b-2 px-3 py-2 text-sm ${active(h) ? 'border-primary font-medium' : 'border-transparent text-muted-foreground hover:text-foreground'}`}>{l}</Link>)}
    <button className="ml-auto whitespace-nowrap px-3 py-2 text-sm text-muted-foreground hover:text-foreground"
      onClick={async () => { const r = await api('POST', '/api/auth/logout'); window.location.href = r.redirect; }}>Sign out</button>
  </nav>;
}
