'use client';
import Link from 'next/link';
import { usePathname } from 'next/navigation';
import { api } from '@/lib/client';

const LINKS = [
  ['/', 'Dashboard'], ['/installations', 'Sites'], ['/ledger', 'Credit ledger'], ['/outbox', 'Push queue'],
  ['/users', 'SU users'], ['/audit', 'Audit log'], ['/account', 'My account'],
] as const;

export function Nav({ email }: { email: string }) {
  const path = usePathname();
  const active = (href: string) => (href === '/' ? path === '/' : path.startsWith(href));
  return <aside className="flex w-full flex-col border-b border-border bg-white md:sticky md:top-0 md:h-screen md:w-56 md:border-b-0 md:border-r">
    <div className="px-5 py-4 text-sm font-semibold tracking-wide">PLAYPITCH SU</div>
    <nav className="flex gap-1 overflow-x-auto px-3 pb-3 md:flex-col md:pb-0">
      {LINKS.map(([href, label]) => <Link key={href} href={href}
        className={`whitespace-nowrap rounded-md px-3 py-2 text-sm ${active(href) ? 'bg-muted font-medium' : 'text-muted-foreground hover:bg-muted hover:text-foreground'}`}>
        {label}</Link>)}
    </nav>
    <div className="mt-auto hidden border-t border-border px-5 py-4 text-xs text-muted-foreground md:block">
      <p className="truncate" title={email}>{email}</p>
      <button className="mt-2 underline hover:text-foreground" onClick={async () => {
        const r = await api('POST', '/api/auth/logout'); window.location.href = r.redirect;
      }}>Sign out</button>
    </div>
  </aside>;
}
