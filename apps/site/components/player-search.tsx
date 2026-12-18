'use client';
import { useRouter, useSearchParams } from 'next/navigation';
import { useEffect, useRef, useState } from 'react';
import { Input } from '@/components/ui';

/** Search as you type: updates the list 250 ms after the last key. */
export function PlayerSearch({ initial }: { initial: string }) {
  const router = useRouter();
  const sp = useSearchParams();
  const [q, setQ] = useState(initial);
  const first = useRef(true);
  useEffect(() => {
    if (first.current) { first.current = false; return; }
    const t = setTimeout(() => {
      const p = new URLSearchParams(sp.toString());
      if (q.trim()) p.set('q', q.trim()); else p.delete('q');
      p.delete('page');
      router.replace(`/admin/players${p.size ? `?${p}` : ''}`);
    }, 250);
    return () => clearTimeout(t);
  }, [q]); // eslint-disable-line react-hooks/exhaustive-deps
  return <Input type="search" value={q} onChange={(e) => setQ(e.target.value)} placeholder="Search username, email or name"
    aria-label="Search players" className="max-w-sm" />;
}
