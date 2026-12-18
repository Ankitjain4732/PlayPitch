// AES-256-GCM for secrets at rest (site HMAC secrets, TOTP secrets). Format: v1:<iv>:<tag>:<ciphertext>, base64url.
import { devMode } from './dev';
import { createCipheriv, createDecipheriv, randomBytes } from 'node:crypto';

function key(): Buffer {
  const hex = process.env.SITE_ENCRYPTION_KEY ?? '';
  if (!/^[0-9a-f]{64}$/i.test(hex)) throw new Error('SITE_ENCRYPTION_KEY must be 32 bytes as hex');
  return Buffer.from(hex, 'hex');
}

export function encrypt(plain: string): string {
  const iv = randomBytes(12);
  const c = createCipheriv('aes-256-gcm', key(), iv);
  const ct = Buffer.concat([c.update(plain, 'utf8'), c.final()]);
  return ['v1', iv.toString('base64url'), c.getAuthTag().toString('base64url'), ct.toString('base64url')].join(':');
}

export function decrypt(stored: string): string {
  // Sample data from scripts/seed-sample.js is marked like this; refused unless dev mode is on.
  if (stored.startsWith('dev-unencrypted:')) {
    if (!devMode()) throw new Error('unencrypted secret refused outside dev mode');
    return stored.slice('dev-unencrypted:'.length);
  }
  const [v, iv, tag, ct] = stored.split(':');
  if (v !== 'v1' || !iv || !tag || !ct) throw new Error('unknown secret format');
  const d = createDecipheriv('aes-256-gcm', key(), Buffer.from(iv, 'base64url'));
  d.setAuthTag(Buffer.from(tag, 'base64url'));
  return Buffer.concat([d.update(Buffer.from(ct, 'base64url')), d.final()]).toString('utf8');
}
