'use client';
import { useState } from 'react';
import { Alert, Button } from '@/components/ui';

export function SecretOnce({ keyId, secret, note }: { keyId: string; secret: string; note?: string }) {
  const [copied, setCopied] = useState(false);
  return <Alert tone="amber">
    <p className="font-medium">Copy this secret now. It is not shown again.</p>
    {note && <p className="mt-1">{note}</p>}
    <dl className="mt-2 grid grid-cols-[6rem_1fr] gap-1 font-mono text-xs">
      <dt>Key id</dt><dd className="break-all">{keyId}</dd>
      <dt>Secret</dt><dd className="break-all">{secret}</dd>
    </dl>
    <Button size="sm" variant="outline" className="mt-2" onClick={async () => {
      await navigator.clipboard.writeText(`SU_KEY_ID=${keyId}\nSU_HMAC_SECRET=${secret}`); setCopied(true);
    }}>{copied ? 'Copied' : 'Copy both'}</Button>
  </Alert>;
}
