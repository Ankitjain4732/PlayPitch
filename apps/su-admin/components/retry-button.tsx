'use client';
import { useRouter } from 'next/navigation';
import { useState } from 'react';
import { Button } from '@/components/ui';
import { api } from '@/lib/client';

export function RetryButton({ id }: { id: string }) {
  const router = useRouter();
  const [busy, setBusy] = useState(false);
  return <Button size="sm" variant="outline" disabled={busy} onClick={async () => {
    setBusy(true);
    try { await api('POST', `/api/outbox/${id}/retry`); router.refresh(); }
    catch (e) { window.alert((e as Error).message); } finally { setBusy(false); }
  }}>Retry</Button>;
}
