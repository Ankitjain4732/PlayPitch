'use client';
import { useRouter } from 'next/navigation';
import { useState } from 'react';
import { Alert, Button, Card, CardBody } from '@/components/ui';
import { api } from '@/lib/client';

export function DeletePlayerButton({ id, username, credits, after }: { id: string; username: string; credits: number; after?: string }) {
  const router = useRouter();
  const [open, setOpen] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  async function confirm() {
    setBusy(true); setError(null);
    try { await api('DELETE', `/api/admin/players/${id}`); setOpen(false); if (after) router.push(after); else router.refresh(); }
    catch (e) { setError((e as Error).message); } finally { setBusy(false); }
  }
  return <>
    <button className="text-sm text-destructive underline" onClick={() => setOpen(true)}>Delete</button>
    {open && <div className="fixed inset-0 z-20 flex items-center justify-center bg-black/30 p-4" role="dialog" aria-modal="true" onClick={() => setOpen(false)}>
      <Card className="w-full max-w-sm" onClick={(e) => e.stopPropagation()}><CardBody className="space-y-3">
        <h3 className="font-semibold">Delete {username}?</h3>
        <p className="text-sm text-muted-foreground">The account is closed and their details are removed. {credits > 0 ? `${credits.toLocaleString('en-IN')} credits go back to the org wallet.` : 'They have no credits left.'}</p>
        {error && <Alert>{error}</Alert>}
        <div className="flex gap-2"><Button variant="destructive" disabled={busy} onClick={confirm}>{busy ? 'Deleting…' : 'Delete player'}</Button>
          <Button variant="outline" onClick={() => setOpen(false)}>Cancel</Button></div>
      </CardBody></Card>
    </div>}
  </>;
}
