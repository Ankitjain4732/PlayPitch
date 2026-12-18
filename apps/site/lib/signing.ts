// Signed calls between the SU and a site (plan v2, "Signed calls between SU and a site").
// X-Signature = hex HMAC-SHA256 of: method \n path \n timestamp \n idempotency_key \n sha256(body)
import { createHash, createHmac, randomBytes, timingSafeEqual } from 'node:crypto';

export const MAX_SKEW_SECONDS = 300;

export function sha256Hex(body: string | Buffer): string {
  return createHash('sha256').update(body).digest('hex');
}

export function signature(secret: string, method: string, path: string, timestamp: string, idemKey: string, body: string): string {
  const base = [method.toUpperCase(), path, timestamp, idemKey, sha256Hex(body)].join('\n');
  return createHmac('sha256', secret).update(base).digest('hex');
}

export function signedHeaders(keyId: string, secret: string, method: string, path: string, idemKey: string, body: string,
                              nowMs = Date.now()): Record<string, string> {
  const ts = String(Math.floor(nowMs / 1000));
  return {
    'X-Key-Id': keyId,
    'X-Timestamp': ts,
    'X-Idempotency-Key': idemKey,
    'X-Nonce': randomBytes(16).toString('hex'),
    'X-Signature': signature(secret, method, path, ts, idemKey, body),
    'Content-Type': 'application/json',
  };
}

export type VerifyResult = { ok: true } | { ok: false; reason: string };

/** Checks one candidate secret. The caller tries the current secret, then the previous one while it is still valid. */
export function verifySignature(secret: string, method: string, path: string, headers: Headers, body: string,
                                nowMs = Date.now()): VerifyResult {
  const ts = headers.get('x-timestamp') ?? '';
  const idem = headers.get('x-idempotency-key') ?? '';
  const sig = headers.get('x-signature') ?? '';
  if (!/^\d+$/.test(ts)) return { ok: false, reason: 'missing timestamp' };
  if (Math.abs(nowMs / 1000 - Number(ts)) > MAX_SKEW_SECONDS) return { ok: false, reason: 'timestamp out of range' };
  if (!/^[0-9a-f]{64}$/.test(sig)) return { ok: false, reason: 'bad signature' };
  const want = Buffer.from(signature(secret, method, path, ts, idem, body), 'hex');
  if (!timingSafeEqual(want, Buffer.from(sig, 'hex'))) return { ok: false, reason: 'bad signature' };
  return { ok: true };
}

export function newKeyId(): string {
  return `pp_${randomBytes(8).toString('hex')}`;
}

export function newHmacSecret(): string {
  return randomBytes(32).toString('base64url');
}
