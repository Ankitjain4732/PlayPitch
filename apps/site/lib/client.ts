'use client';
// Browser-side JSON calls to the SU API. Same-origin cookies; the server checks Origin on writes.
export async function api<T = any>(method: string, path: string, data?: unknown): Promise<T> {
  const res = await fetch(path, {
    method,
    headers: data === undefined ? undefined : { 'Content-Type': 'application/json' },
    body: data === undefined ? undefined : JSON.stringify(data),
    credentials: 'same-origin',
  });
  const out = await res.json().catch(() => ({}));
  if (res.status === 401 && !path.startsWith('/api/auth')) { window.location.href = '/login'; }
  if (!res.ok) throw new Error(out.error ?? `Request failed (${res.status}).`);
  return out as T;
}

export const newKey = () => (crypto.randomUUID ? crypto.randomUUID() : `${Date.now()}-${Math.random().toString(36).slice(2)}`);
