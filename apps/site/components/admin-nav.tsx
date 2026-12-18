'use client';
import Link from 'next/link';
import { usePathname } from 'next/navigation';
import { api } from '@/lib/client';

type Role = 'owner' | 'admin' | 'manager';
const LINKS: [string, string, Role[]][] = [
  ['/admin', 'Dashboard', ['owner', 'admin', 'manager']],
  ['/admin/players', 'Players', ['owner', 'admin', 'manager']],
  ['/admin/staff', 'Staff', ['owner', 'admin']],
  ['/admin/wallet', 'Org wallet', ['owner', 'admin']],
  ['/admin/reports', 'Reports', ['owner', 'admin', 'manager']],
  ['/admin/settings', 'Settings', ['owner']],
  ['/admin/audit', 'Audit log', ['owner', 'admin']],
  ['/admin/account', 'My account', ['owner', 'admin', 'manager']],
];

export function AdminNav({ site, name, role }: { site: string; name: string; role: Role }) {
  const path = usePathname();
  const active = (href: string) => (href === '/admin' ? path === '/admin' : path.startsWith(href));
  return <aside className="flex w-full flex-col border-b border-border bg-white md:sticky md:top-0 md:h-screen md:w-56 md:border-b-0 md:border-r">
    <div className="px-5 py-4"><p className="text-sm font-semibold">{site}</p><p className="text-xs capitalize text-muted-foreground">{role} panel</p></div>
    <nav className="flex gap-1 overflow-x-auto px-3 pb-3 md:flex-col md:pb-0">
      {LINKS.filter(([, , roles]) => roles.includes(role)).map(([href, label]) => <Link key={href} href={href}
        className={`whitespace-nowrap rounded-md px-3 py-2 text-sm ${active(href) ? 'bg-muted font-medium' : 'text-muted-foreground hover:bg-muted hover:text-foreground'}`}>{label}</Link>)}
    </nav>
    <div className="mt-auto hidden border-t border-border px-5 py-4 text-xs text-muted-foreground md:block">
      <p className="truncate">{name}</p>
      <button className="mt-2 underline hover:text-foreground" onClick={async () => { const r = await api('POST', '/api/auth/logout'); window.location.href = r.redirect; }}>Sign out</button>
    </div>
  </aside>;
}
