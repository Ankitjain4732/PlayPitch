// The site's control API: the only way credits enter a site. Plan v2, "Stopping fake or hacked credit".
// - Its own process and port, with its own database role (playpitch_control), the only role allowed to call core.su_apply.
// - Accepts only the SU's IP addresses (core.installation_settings.su_allowed_ips) and, with CONTROL_TLS_* set, only clients
//   holding a certificate signed by the SU's CA (mutual TLS).
// - Every request is signed with HMAC-SHA256 and time-stamped; nonces and idempotency keys stop replays.
// - Per-push and per-day caps per org.
// It also sends the signed heartbeat to the SU every minute.
import { readFileSync } from 'node:fs';
import { createServer as createHttp, type IncomingMessage, type ServerResponse } from 'node:http';
import { createServer as createHttps } from 'node:https';
import { isIP } from 'node:net';
import pg from 'pg';
import { z } from 'zod';
import { decrypt } from '../lib/secrets';
import { devMode } from '../lib/dev';
import { verifySignature } from '../lib/signing';
import { hashPassword, passwordProblem } from '../lib/password';
import { startHeartbeat } from './heartbeat';

pg.types.setTypeParser(20, (v) => Number(v));
const db = new pg.Pool({ connectionString: process.env.CONTROL_DATABASE_URL, max: 5 });
const PORT = Number(process.env.CONTROL_PORT ?? 4000);
const MAX_PUSH = Number(process.env.CONTROL_MAX_PUSH ?? 100_000_000);
const DAILY_CAP = process.env.CONTROL_DAILY_CAP ? Number(process.env.CONTROL_DAILY_CAP) : null;
const MAX_BODY = 64 * 1024;

type Settings = { su_key_id: string; su_hmac_secret: string; su_allowed_ips: string[] };
let cached: { at: number; s: Settings | null } = { at: 0, s: null };
async function settings(): Promise<Settings | null> {
  if (Date.now() - cached.at > 10_000) {
    const r = await db.query(`select su_key_id, su_hmac_secret, su_allowed_ips::text[] as su_allowed_ips from core.installation_settings where id = 1`);
    cached = { at: Date.now(), s: r.rows[0] ?? null };
  }
  return cached.s;
}

const send = (res: ServerResponse, code: number, data: unknown) => {
  res.writeHead(code, { 'Content-Type': 'application/json', 'Cache-Control': 'no-store' });
  res.end(JSON.stringify(data));
};

async function refuse(res: ServerResponse, ip: string, reason: string, code = 401) {
  console.warn(`refused ${ip}: ${reason}`);
  await db.query(`insert into core.audit_log (actor_type, action, details, ip) values ('su', 'control_refused', $1, $2)`,
    [JSON.stringify({ reason }), isIP(ip) ? ip : null]).catch(() => {});
  send(res, code, { error: 'refused' });
}

function ipAllowed(ip: string, allowed: string[]): boolean {
  if (!allowed.length) return devMode();            // no list configured: only on a laptop
  const plain = ip.replace(/^::ffff:/, '');
  return allowed.some((a) => a.replace(/\/32$|\/128$/, '') === plain);
}

async function readBody(req: IncomingMessage): Promise<string> {
  let size = 0; const chunks: Buffer[] = [];
  for await (const c of req) { size += (c as Buffer).length; if (size > MAX_BODY) throw Object.assign(new Error('too large'), { status: 413 }); chunks.push(c as Buffer); }
  return Buffer.concat(chunks).toString('utf8');
}

const OrgBody = z.object({ id: z.string().uuid(), name: z.string().trim().min(1).max(100), slug: z.string().regex(/^[a-z0-9-]{2,40}$/),
  status: z.enum(['active', 'suspended']).default('active'), primary_domain: z.string().trim().toLowerCase().max(253).nullable().optional() });
const OwnerBody = z.object({ email: z.string().trim().toLowerCase().email().max(200), name: z.string().trim().min(1).max(100),
  phone: z.string().trim().max(30).nullable().optional(), temp_password: z.string().min(8).max(200) });
const CreditBody = z.object({ su_ledger_id: z.number().int().positive(), direction: z.enum(['credit', 'debit']),
  amount: z.number().int().positive(), note: z.string().max(500).nullable().optional() });

async function handle(req: IncomingMessage, res: ServerResponse) {
  const ip = req.socket.remoteAddress ?? '';
  const s = await settings();
  if (!s?.su_key_id || !s.su_hmac_secret) return refuse(res, ip, 'site not configured', 503);
  if (!ipAllowed(ip, s.su_allowed_ips)) return refuse(res, ip, 'ip not allowed', 403);
  const raw = await readBody(req);
  const path = new URL(req.url ?? '/', 'http://x').pathname;
  const headers = new Headers(Object.entries(req.headers).map(([k, v]): [string, string] => [k, String(v)]));
  if (headers.get('x-key-id') !== s.su_key_id) return refuse(res, ip, 'unknown key');
  const v = verifySignature(decrypt(s.su_hmac_secret), req.method ?? 'GET', path, headers, raw);
  if (!v.ok) return refuse(res, ip, v.reason);
  const nonce = headers.get('x-nonce') ?? '';
  const idem = headers.get('x-idempotency-key') ?? '';
  if (!/^[0-9a-f]{32}$/.test(nonce)) return refuse(res, ip, 'missing nonce');
  let body: any = {};
  try { body = raw ? JSON.parse(raw) : {}; } catch { return send(res, 400, { error: 'bad json' }); }

  // Credits: core.su_inbound keeps the key (a retry gets the first answer) and the nonce.
  const credit = path.match(/^\/api\/control\/v1\/orgs\/([0-9a-f-]{36})\/credits$/);
  if (req.method === 'POST' && credit) {
    const b = CreditBody.safeParse(body);
    if (!b.success || !idem) return send(res, 400, { error: 'bad body' });
    const prev = await db.query(`select response from core.su_inbound where idempotency_key = $1`, [idem]);
    if (prev.rowCount) return send(res, 200, prev.rows[0].response);
    if (b.data.direction === 'credit' && b.data.amount > MAX_PUSH) return send(res, 422, { error: `push above the per-push cap of ${MAX_PUSH}` });
    if (b.data.direction === 'credit' && DAILY_CAP) {
      const t = await db.query(`select coalesce(sum(amount), 0) as n from core.su_inbound where org_id = $1 and direction = 'credit'
                                 and received_at >= date_trunc('day', now())`, [credit[1]]);
      if (t.rows[0].n + b.data.amount > DAILY_CAP) return send(res, 422, { error: 'daily cap reached on the site' });
    }
    const org = await db.query(`select status from core.orgs where id = $1`, [credit[1]]);
    if (!org.rowCount) return send(res, 404, { error: 'org not on this site' });
    try {
      const r = await db.query(`select core.su_apply($1, $2, $3, $4, $5, $6, $7) as r`,
        [credit[1], b.data.su_ledger_id, b.data.direction, b.data.amount, idem, nonce, b.data.note ?? null]);
      return send(res, 200, r.rows[0].r);
    } catch (e) {
      const err = e as { code?: string; message?: string };
      if (err.code === '23514') return send(res, 422, { error: 'org wallet too low' });
      if (err.code === '23505') {   // same key or nonce raced: answer with the stored result
        const again = await db.query(`select response from core.su_inbound where idempotency_key = $1`, [idem]);
        if (again.rowCount) return send(res, 200, again.rows[0].response);
        return refuse(res, ip, 'replayed nonce');
      }
      throw e;
    }
  }

  // Every other call: the nonce is used once.
  const fresh = await db.query(`insert into core.control_nonces (nonce) values ($1) on conflict do nothing`, [nonce]);
  if (!fresh.rowCount) return refuse(res, ip, 'replayed nonce');

  if (req.method === 'POST' && path === '/api/control/v1/orgs') {
    const b = OrgBody.safeParse(body);
    if (!b.success) return send(res, 400, { error: b.error.issues[0].message });
    await db.query(`select core.control_upsert_org($1, $2, $3, $4, $5)`, [b.data.id, b.data.slug, b.data.name, b.data.status, b.data.primary_domain ?? null]);
    await db.query(`insert into core.audit_log (org_id, actor_type, action, target_type, target_id, details) values ($1, 'su', 'org_upserted', 'org', $1, $2)`,
      [b.data.id, JSON.stringify({ name: b.data.name, status: b.data.status })]);
    return send(res, 200, { ok: true });
  }

  const owner = path.match(/^\/api\/control\/v1\/orgs\/([0-9a-f-]{36})\/owner$/);
  if (req.method === 'POST' && owner) {
    const b = OwnerBody.safeParse(body);
    if (!b.success || passwordProblem(b.data.temp_password)) return send(res, 400, { error: 'bad body' });
    const org = await db.query(`select 1 from core.orgs where id = $1`, [owner[1]]);
    if (!org.rowCount) return send(res, 404, { error: 'org not on this site' });
    const has = await db.query(`select 1 from core.staff where org_id = $1 and role = 'owner'`, [owner[1]]);
    if (has.rowCount) return send(res, 409, { error: 'This org already has an owner.' });
    const r = await db.query(`insert into core.staff (org_id, role, email, password_hash, name, phone, must_change_password)
                              values ($1, 'owner', $2, $3, $4, $5, true) returning id`,
      [owner[1], b.data.email, await hashPassword(b.data.temp_password), b.data.name, b.data.phone ?? null]);
    await db.query(`insert into core.audit_log (org_id, actor_type, action, target_type, target_id) values ($1, 'su', 'owner_created', 'staff', $2)`,
      [owner[1], r.rows[0].id]);
    return send(res, 201, { staff_id: r.rows[0].id });
  }

  if (req.method === 'GET' && path === '/api/control/v1/status') {
    return send(res, 200, { orgs: await orgBalances(db) });
  }
  return send(res, 404, { error: 'not found' });
}

export async function orgBalances(pool: pg.Pool) {
  const r = await pool.query(`
    select o.id as org_id, o.status,
           coalesce(sum(w.balance) filter (where w.owner_type = 'org'), 0)::bigint as org_wallet_balance,
           coalesce(sum(w.balance) filter (where w.owner_type = 'player'), 0)::bigint as player_total,
           coalesce(sum(w.balance), 0)::bigint as org_total
      from core.orgs o left join core.wallets w on w.org_id = o.id group by o.id order by o.id`);
  return r.rows;
}

const handler = (req: IncomingMessage, res: ServerResponse) => {
  handle(req, res).catch((e) => {
    console.error(e);
    if (!res.headersSent) send(res, (e as { status?: number }).status ?? 500, { error: 'error' });
  });
};

const { CONTROL_TLS_CERT, CONTROL_TLS_KEY, CONTROL_TLS_CA } = process.env;
const server = CONTROL_TLS_CERT && CONTROL_TLS_KEY
  ? createHttps({ cert: readFileSync(CONTROL_TLS_CERT), key: readFileSync(CONTROL_TLS_KEY),
      ...(CONTROL_TLS_CA ? { ca: readFileSync(CONTROL_TLS_CA), requestCert: true, rejectUnauthorized: true } : {}) }, handler)
  : createHttp(handler);
if (!CONTROL_TLS_CERT && !devMode()) { console.error('Set CONTROL_TLS_CERT and CONTROL_TLS_KEY (and CONTROL_TLS_CA for mutual TLS), or SITE_DEV_MODE=true on a laptop.'); process.exit(1); }
server.headersTimeout = 10_000;
server.requestTimeout = 15_000;
server.listen(PORT, process.env.CONTROL_HOST ?? '0.0.0.0', () => console.log(`control API on :${PORT}`));
const stopBeat = process.env.HEARTBEAT === 'off' ? () => {} : startHeartbeat(db, () => orgBalances(db));
// Old nonces are only needed for the 5-minute signature window.
const prune = setInterval(() => db.query(`delete from core.control_nonces where received_at < now() - interval '1 day'`).catch(() => {}), 3600_000);
for (const sig of ['SIGINT', 'SIGTERM'] as const) process.on(sig, () => { stopBeat(); clearInterval(prune); server.close(() => db.end().then(() => process.exit(0))); });
