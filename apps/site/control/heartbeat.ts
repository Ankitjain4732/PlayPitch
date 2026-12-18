// Every minute: send each org's balances to the SU, signed with the site's key. The SU compares org_total with what it sent.
import type pg from 'pg';
import { request } from 'undici';
import { decrypt } from '../lib/secrets';
import { signedHeaders } from '../lib/signing';

const PATH = '/api/sites/v1/heartbeat';

export async function beatOnce(db: pg.Pool, balances: () => Promise<unknown[]>) {
  const s = (await db.query(`select su_key_id, su_hmac_secret, su_base_url from core.installation_settings where id = 1`)).rows[0];
  const base = process.env.SU_BASE_URL ?? s?.su_base_url;
  if (!s?.su_key_id || !base) return { skipped: true };
  const orgs = (await balances()) as { org_id: string; org_wallet_balance: number; player_total: number; org_total: number }[];
  const body = JSON.stringify({ version: process.env.npm_package_version ?? '0.1.0',
    orgs: orgs.map((o) => ({ org_id: o.org_id, org_wallet_balance: Number(o.org_wallet_balance), player_total: Number(o.player_total), org_total: Number(o.org_total) })) });
  const url = new URL(PATH, base);
  const res = await request(url, { method: 'POST', body,
    headers: signedHeaders(s.su_key_id, decrypt(s.su_hmac_secret), 'POST', url.pathname, `hb:${Date.now()}`, body),
    headersTimeout: 10_000, bodyTimeout: 10_000 });
  await res.body.text();
  return { status: res.statusCode };
}

export function startHeartbeat(db: pg.Pool, balances: () => Promise<unknown[]>): () => void {
  const every = Number(process.env.HEARTBEAT_MS ?? 60_000);
  const tick = () => beatOnce(db, balances).then((r) => { if ('status' in r && r.status !== 200) console.warn('heartbeat answered', r.status); })
    .catch((e) => console.warn('heartbeat failed:', (e as Error).message));
  tick();
  const t = setInterval(tick, every);
  return () => clearInterval(t);
}
