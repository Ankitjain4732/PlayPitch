// TEST ONLY. A stand-in for a site's control API, so the SU can be tested end to end before the site app exists.
// It checks signatures exactly as the real one must, and writes to the real site database through the same functions.
// The real control API (its own process, IP allow-list, mutual TLS) is part of the site build.
import { createServer, type Server } from 'node:http';
import { hash } from '@node-rs/argon2';
import pg from 'pg';
import { verifySignature } from '../lib/signing';

export type DevSite = { server: Server; secrets: Map<string, string>; refuseCredits: boolean; close: () => Promise<void> };

export async function startDevSite(port: number, siteDbUrl: string): Promise<DevSite> {
  const db = new pg.Pool({ connectionString: siteDbUrl, max: 4 });
  const secrets = new Map<string, string>(); // key_id -> plain secret
  const state: DevSite = { server: null as unknown as Server, secrets, refuseCredits: false, close: async () => {} };
  const seen = new Set<string>();

  const server = createServer(async (req, res) => {
    const send = (code: number, data: unknown) => { res.writeHead(code, { 'Content-Type': 'application/json' }); res.end(JSON.stringify(data)); };
    try {
      const chunks: Buffer[] = [];
      for await (const c of req) chunks.push(c as Buffer);
      const raw = Buffer.concat(chunks).toString('utf8');
      const headers = new Headers(Object.entries(req.headers).map(([k, v]): [string, string] => [k, String(v)]));
      const secret = secrets.get(headers.get('x-key-id') ?? '');
      const path = new URL(req.url ?? '/', 'http://x').pathname;
      if (!secret) return send(401, { error: 'unknown key' });
      const v = verifySignature(secret, req.method ?? 'GET', path, headers, raw);
      if (!v.ok) return send(401, { error: v.reason });
      const nonce = headers.get('x-nonce') ?? '';
      if (seen.has(nonce)) return send(401, { error: 'replayed nonce' });
      seen.add(nonce);
      const body = raw ? JSON.parse(raw) : {};
      const idem = headers.get('x-idempotency-key') ?? '';

      if (req.method === 'POST' && path === '/api/control/v1/orgs') {
        await db.query(`insert into core.orgs (id, slug, name, status) values ($1, $2, $3, $4)
                        on conflict (id) do update set name = excluded.name, status = excluded.status`,
          [body.id, body.slug, body.name, body.status ?? 'active']);
        if (body.primary_domain) {
          await db.query(`delete from core.org_domains where org_id = $1 and is_primary`, [body.id]);
          await db.query(`insert into core.org_domains (domain, org_id, is_primary) values ($1, $2, true) on conflict (domain) do nothing`, [body.primary_domain, body.id]);
        }
        return send(200, { ok: true });
      }
      let m = path.match(/^\/api\/control\/v1\/orgs\/([0-9a-f-]{36})\/owner$/);
      if (req.method === 'POST' && m) {
        const has = await db.query(`select 1 from core.staff where org_id = $1 and role = 'owner'`, [m[1]]);
        if (has.rowCount) return send(409, { error: 'This org already has an owner.' });
        const r = await db.query(`insert into core.staff (org_id, role, email, password_hash, name, phone, must_change_password)
                                  values ($1, 'owner', $2, $3, $4, $5, true) returning id`,
          [m[1], body.email, await hash(body.temp_password), body.name, body.phone]);
        return send(201, { staff_id: r.rows[0].id });
      }
      m = path.match(/^\/api\/control\/v1\/orgs\/([0-9a-f-]{36})\/credits$/);
      if (req.method === 'POST' && m) {
        if (state.refuseCredits) return send(422, { error: 'org wallet too low' });
        const r = await db.query(`select core.su_apply($1, $2, $3, $4, $5, $6, $7) as r`,
          [m[1], body.su_ledger_id, body.direction, body.amount, idem, nonce, body.note]);
        return send(200, r.rows[0].r);
      }
      return send(404, { error: 'not found' });
    } catch (e) {
      return send(500, { error: (e as Error).message });
    }
  });
  await new Promise<void>((r) => server.listen(port, '127.0.0.1', r));
  state.server = server;
  state.close = async () => { await new Promise((r) => server.close(r)); await db.end(); };
  return state;
}
