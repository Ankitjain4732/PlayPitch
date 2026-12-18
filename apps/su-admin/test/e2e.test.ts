// End-to-end test of the SU panel API against real Postgres databases.
// Needs: the SU app running at SU_BASE_URL (next start), SU_DATABASE_URL, SITE_DATABASE_URL, SU_ENCRYPTION_KEY,
// and an SU user from the sample seed (SU_TEST_EMAIL / SU_TEST_PASSWORD) that has never signed in.
import assert from 'node:assert/strict';
import { after, before, test } from 'node:test';
import pg from 'pg';
import { startDevSite, type DevSite } from './dev-site-control';
import { signedHeaders } from '../lib/signing';
import { totpAt } from '../lib/totp';
import { runOnce } from '../lib/outbox';
import { pool } from '../lib/db';

const BASE = process.env.SU_BASE_URL ?? 'http://localhost:3100';
const EMAIL = process.env.SU_TEST_EMAIL ?? 'su1@example.com';
const PASSWORD = process.env.SU_TEST_PASSWORD ?? 'change-me-please';
const NEW_PASSWORD = 'Better-passw0rd-2026';
const STUB_PORT = 4000;

let site: DevSite;
let siteDb: pg.Pool;
let cookies = new Map<string, string>();

async function call(method: string, path: string, data?: unknown, extra: Record<string, string> = {}) {
  const res = await fetch(BASE + path, {
    method,
    headers: {
      Origin: BASE,
      ...(data !== undefined ? { 'Content-Type': 'application/json' } : {}),
      Cookie: [...cookies].map(([k, v]) => `${k}=${v}`).join('; '),
      ...extra,
    },
    body: data === undefined ? undefined : JSON.stringify(data),
    redirect: 'manual',
  });
  for (const c of res.headers.getSetCookie()) {
    const [pair] = c.split(';');
    const [k, ...v] = pair.split('=');
    const val = v.join('=');
    if (!val || /max-age=0|expires=thu, 01 jan 1970/i.test(c)) cookies.delete(k); else cookies.set(k, val);
  }
  const text = await res.text();
  let body: any = text;
  try { body = JSON.parse(text); } catch { /* html or csv */ }
  return { status: res.status, body, headers: res.headers };
}

let totpSecret = '';
const code = (offset = 0) => totpAt(totpSecret, Date.now() + offset);

before(async () => {
  siteDb = new pg.Pool({ connectionString: process.env.SITE_DATABASE_URL });
  site = await startDevSite(STUB_PORT, process.env.SITE_DATABASE_URL!);
  // The sample installation's secret, as the seed stored it on both sides.
  const s = (await siteDb.query(`select su_key_id, su_hmac_secret from core.installation_settings`)).rows[0];
  site.secrets.set(s.su_key_id, s.su_hmac_secret.replace(/^dev-unencrypted:/, ''));
});
after(async () => { await site.close(); await siteDb.end(); await pool().end(); });

test('signed-out calls are refused, and cross-site writes are refused', async () => {
  assert.equal((await call('GET', '/api/dashboard')).status, 401);
  const page = await call('GET', '/');
  assert.equal(page.status, 307);
  assert.match(page.headers.get('location') ?? '', /\/login$/);
  const cross = await call('POST', '/api/auth/login', { email: EMAIL, password: PASSWORD }, { Origin: 'https://evil.example' });
  assert.equal(cross.status, 403);
});

test('first sign-in: temporary password, then forced password change, then forced 2FA', async () => {
  const bad = await call('POST', '/api/auth/login', { email: EMAIL, password: 'nope' });
  assert.equal(bad.status, 401);
  assert.equal(bad.body.error, 'Wrong email or password.');
  const unknown = await call('POST', '/api/auth/login', { email: 'nobody@example.com', password: 'nope' });
  assert.equal(unknown.body.error, 'Wrong email or password.');

  const r = await call('POST', '/api/auth/login', { email: EMAIL, password: PASSWORD });
  assert.equal(r.status, 200);
  assert.equal(r.body.must_change_password, true);
  assert.equal((await call('GET', '/api/dashboard')).status, 403, 'temp password blocks the API');

  const weak = await call('POST', '/api/account/password', { current_password: PASSWORD, new_password: 'short' });
  assert.equal(weak.status, 400);
  const ch = await call('POST', '/api/account/password', { current_password: PASSWORD, new_password: NEW_PASSWORD });
  assert.equal(ch.status, 200);
  assert.equal(ch.body.redirect, '/account?setup=2fa');
  assert.equal((await call('GET', '/api/dashboard')).status, 403, 'no 2FA blocks the API');

  const setup = await call('POST', '/api/account/2fa/setup');
  assert.equal(setup.status, 200);
  assert.match(setup.body.qr_svg, /^<svg/);
  totpSecret = setup.body.secret;
  assert.equal((await call('POST', '/api/account/2fa/enable', { code: '000000' })).status, 400);
  assert.equal((await call('POST', '/api/account/2fa/enable', { code: code() })).status, 200);
  assert.equal((await call('GET', '/api/dashboard')).status, 200);

  const row = (await pool().query(`select totp_secret from su.su_admins where email = $1`, [EMAIL])).rows[0];
  assert.match(row.totp_secret, /^v1:/, 'TOTP secret is encrypted at rest');
});

test('sign out, then sign in again with password and 2FA', async () => {
  await call('POST', '/api/auth/logout');
  assert.equal((await call('GET', '/api/dashboard')).status, 401);
  const r = await call('POST', '/api/auth/login', { email: EMAIL, password: NEW_PASSWORD });
  assert.equal(r.body.needs_2fa, true);
  assert.equal((await call('GET', '/api/dashboard')).status, 401, 'password alone is not a session');
  assert.equal((await call('POST', '/api/auth/2fa', { code: '123456' })).status, 401);
  const ok = await call('POST', '/api/auth/2fa', { code: code() });
  assert.equal(ok.status, 200);
  assert.equal(ok.body.redirect, '/');
  assert.equal((await call('GET', '/api/dashboard')).status, 200);
});

test('the sample site reconciles on the dashboard', async () => {
  const d = await call('GET', '/api/dashboard');
  assert.equal(d.body.totals.active_sites, 1);
  const sum = (await pool().query(`select sum(credit_balance)::bigint as n from su.installation_orgs`)).rows[0].n;
  assert.equal(d.body.totals.net_issued, Number(sum));
  assert.ok(Number(sum) > 0);
  assert.equal(d.body.totals.mismatched_orgs, 0);
});

let siteId = '', orgId = '', keyId = '', secret = '';

test('add a site: secret shown once and stored encrypted; then activate', async () => {
  const bad = await call('POST', '/api/installations', { name: 'X', domain: 'nope', api_base_url: 'ftp://x' });
  assert.equal(bad.status, 400);
  const r = await call('POST', '/api/installations', {
    name: 'Test site', domain: 'Test.PlayPitch.local', api_base_url: `http://localhost:${STUB_PORT}`, contact_email: '',
  });
  assert.equal(r.status, 201, JSON.stringify(r.body));
  ({ id: siteId, key_id: keyId, hmac_secret: secret } = r.body);
  site.secrets.set(keyId, secret);
  const got = await call('GET', `/api/installations/${siteId}`);
  assert.equal(got.body.domain, 'test.playpitch.local');
  assert.equal(got.body.status, 'pending');
  assert.equal(got.body.hmac_secret, undefined, 'secret is never returned again');
  const stored = (await pool().query(`select hmac_secret from su.installations where id = $1`, [siteId])).rows[0];
  assert.match(stored.hmac_secret, /^v1:/);
  assert.ok(!stored.hmac_secret.includes(secret));

  assert.equal((await call('POST', `/api/installations/${siteId}/orgs`, { name: 'A', slug: 'aa' })).status, 409, 'pending site takes no orgs');
  assert.equal((await call('POST', `/api/installations/${siteId}/status`, { status: 'active' })).body.status, 'active');
  const list = await call('GET', '/api/installations?q=test.play');
  assert.equal(list.body.rows.length, 1);
});

test('add an org: created on the site with the same id', async () => {
  const r = await call('POST', `/api/installations/${siteId}/orgs`, { name: 'Test Org', slug: 'test-org', daily_push_cap: 100000 });
  assert.equal(r.status, 201, JSON.stringify(r.body));
  orgId = r.body.id;
  const onSite = (await siteDb.query(`select name from core.orgs where id = $1`, [orgId])).rows[0];
  assert.equal(onSite?.name, 'Test Org');
  const wallet = (await siteDb.query(`select balance from core.wallets where org_id = $1 and owner_type = 'org'`, [orgId])).rows[0];
  assert.equal(Number(wallet.balance), 0);
  const dup = await call('POST', `/api/installations/${siteId}/orgs`, { name: 'Again', slug: 'test-org' });
  assert.equal(dup.status, 409);
});

test('if the site refuses org creation, nothing is kept on the SU', async () => {
  site.secrets.delete(keyId);
  const r = await call('POST', `/api/installations/${siteId}/orgs`, { name: 'Ghost', slug: 'ghost' });
  assert.equal(r.status, 502);
  const n = (await pool().query(`select count(*)::int as n from su.installation_orgs where slug = 'ghost'`)).rows[0].n;
  assert.equal(n, 0);
  site.secrets.set(keyId, secret);
});

test('create the org owner login on the site', async () => {
  const r = await call('POST', `/api/installations/${siteId}/orgs/${orgId}/owner`, { email: 'Owner@Test.local', name: 'Owner' });
  assert.equal(r.status, 201, JSON.stringify(r.body));
  assert.ok(r.body.temp_password.length >= 10);
  const s = (await siteDb.query(`select role, must_change_password from core.staff where org_id = $1`, [orgId])).rows[0];
  assert.deepEqual(s, { role: 'owner', must_change_password: true });
  assert.equal((await call('POST', `/api/installations/${siteId}/orgs/${orgId}/owner`, { email: 'b@test.local', name: 'B' })).status, 409);
});

test('send credits: ledger row, push delivered once, site wallet matches', async () => {
  const base = `/api/installations/${siteId}/orgs/${orgId}`;
  const send = (direction: string, amount: number, key: string) => call('POST', `${base}/credits`, { direction, amount, note: 'test', idempotency_key: key });
  const a = await send('credit', 50000, 'key-aaaa-1');
  assert.equal(a.status, 201, JSON.stringify(a.body));
  assert.equal(a.body.org.credit_balance, 50000);
  const again = await send('credit', 50000, 'key-aaaa-1');
  assert.equal(again.body.ledger.id, a.body.ledger.id, 'same key, same row');
  assert.equal(again.body.org.credit_balance, 50000);

  assert.equal((await send('debit', 60000, 'key-bbbb-1')).status, 409, 'cannot go below zero');
  assert.equal((await send('credit', 60000, 'key-cccc-1')).status, 409, 'daily cap');
  assert.equal((await send('credit', 0, 'key-dddd-1')).status, 400);
  assert.equal((await send('debit', 20000, 'key-eeee-1')).status, 201);

  const results = await runOnce(50);
  assert.deepEqual(results.sort(), ['applied', 'applied']);
  assert.deepEqual(await runOnce(50), [], 'nothing left to send');
  const w = (await siteDb.query(`select balance from core.wallets where org_id = $1 and owner_type = 'org'`, [orgId])).rows[0];
  assert.equal(Number(w.balance), 30000);
  const ledger = await call('GET', `${base}/ledger?limit=10`);
  assert.equal(ledger.body.rows.length, 2);
  assert.ok(ledger.body.rows.every((r: any) => r.push_status === 'applied'));
});

test('a push the site refuses for good is reversed on the SU', async () => {
  site.refuseCredits = true;
  const base = `/api/installations/${siteId}/orgs/${orgId}`;
  assert.equal((await call('POST', `${base}/credits`, { direction: 'credit', amount: 5000, idempotency_key: 'key-ffff-1' })).status, 201);
  assert.deepEqual(await runOnce(50), ['reversed']);
  site.refuseCredits = false;
  const org = await call('GET', base);
  assert.equal(org.body.credit_balance, 30000);
  const q = await call('GET', '/api/outbox?status=failed');
  const job = q.body.rows.find((r: any) => r.org_id === orgId);
  assert.ok(job.reversal_ledger_id);
  assert.equal((await call('POST', `/api/outbox/${job.id}/retry`)).status, 409, 'a reversed push cannot be retried');
});

test('a site that cannot be reached is retried with back-off', async () => {
  await call('PATCH', `/api/installations/${siteId}`, { api_base_url: 'http://localhost:4999' });
  const base = `/api/installations/${siteId}/orgs/${orgId}`;
  assert.equal((await call('POST', `${base}/credits`, { direction: 'credit', amount: 1000, idempotency_key: 'key-gggg-1' })).status, 201);
  assert.deepEqual(await runOnce(50), ['retry']);
  const job = (await pool().query(`select j.* from su.credit_push_outbox j join su.credit_ledger l on l.id = j.ledger_id
                                     where l.idempotency_key like '%key-gggg-1'`)).rows[0];
  assert.equal(job.status, 'pending');
  assert.equal(job.attempts, 1);
  assert.ok(new Date(job.next_attempt_at).getTime() > Date.now() + 5000);
  // Fix the URL and make it due now: it is delivered.
  await call('PATCH', `/api/installations/${siteId}`, { api_base_url: `http://localhost:${STUB_PORT}` });
  await pool().query(`update su.credit_push_outbox set next_attempt_at = now() where id = $1`, [job.id]);
  assert.deepEqual(await runOnce(50), ['applied']);
});

test('signed heartbeat updates reconciliation; bad signatures are refused', async () => {
  const org = (await siteDb.query(`select sum(balance)::bigint as total from core.wallets where org_id = $1`, [orgId])).rows[0];
  const body = JSON.stringify({ version: 'test', orgs: [{ org_id: orgId, org_wallet_balance: Number(org.total), org_total: Number(org.total) }] });
  const path = '/api/sites/v1/heartbeat';
  const good = await fetch(BASE + path, { method: 'POST', body, headers: signedHeaders(keyId, secret, 'POST', path, 'hb-1', body) });
  assert.equal(good.status, 200);
  const forged = await fetch(BASE + path, { method: 'POST', body, headers: signedHeaders(keyId, 'wrong-secret', 'POST', path, 'hb-2', body) });
  assert.equal(forged.status, 401);
  const old = await fetch(BASE + path, { method: 'POST', body, headers: signedHeaders(keyId, secret, 'POST', path, 'hb-3', body, Date.now() - 600_000) });
  assert.equal(old.status, 401);
  const o = await call('GET', `/api/installations/${siteId}/orgs/${orgId}`);
  assert.equal(o.body.last_reported_balance, 31000);
  assert.equal(o.body.credit_balance, 31000);
  assert.equal((await call('GET', '/api/dashboard')).body.totals.mismatched_orgs, 0);
});

test('rotate secret: the old one still works for heartbeats', async () => {
  const r = await call('POST', `/api/installations/${siteId}/rotate-secret`);
  assert.equal(r.status, 200);
  assert.notEqual(r.body.hmac_secret, secret);
  const body = JSON.stringify({ orgs: [] });
  const path = '/api/sites/v1/heartbeat';
  for (const s of [secret, r.body.hmac_secret]) {
    const res = await fetch(BASE + path, { method: 'POST', body, headers: signedHeaders(keyId, s, 'POST', path, 'hb-r', body) });
    assert.equal(res.status, 200);
  }
  site.secrets.set(keyId, r.body.hmac_secret);
  secret = r.body.hmac_secret;
});

test('suspended site: no new credits', async () => {
  await call('POST', `/api/installations/${siteId}/status`, { status: 'suspended' });
  const r = await call('POST', `/api/installations/${siteId}/orgs/${orgId}/credits`, { direction: 'credit', amount: 10, idempotency_key: 'key-hhhh-1' });
  assert.equal(r.status, 409);
  await call('POST', `/api/installations/${siteId}/status`, { status: 'active' });
});

test('ledger: filters, paging cursor and CSV export', async () => {
  const r = await call('GET', `/api/ledger?org=${orgId}`);
  assert.equal(r.body.rows.length, 5); // 2 sends, 1 refused + its reversal, 1 retried
  const csv = await call('GET', `/api/ledger?org=${orgId}&format=csv`);
  assert.equal(csv.status, 200);
  assert.match(csv.headers.get('content-type') ?? '', /text\/csv/);
  assert.equal(String(csv.body).trim().split('\n').length, 6);
  assert.equal((await call('GET', '/api/ledger?from=bad')).status, 400);
});

test('ledger rows cannot be changed or deleted', async () => {
  await assert.rejects(pool().query(`update su.credit_ledger set amount = 1 where org_id = $1`, [orgId]), /append-only/);
  await assert.rejects(pool().query(`delete from su.credit_ledger where org_id = $1`, [orgId]), /append-only/);
});

test('SU users: add, reset, suspend; the last active user cannot be suspended', async () => {
  const add = await call('POST', '/api/users', { email: 'third@example.com', name: 'Third' });
  assert.equal(add.status, 201);
  assert.ok(add.body.temp_password);
  const id = add.body.id;
  assert.equal((await call('PATCH', `/api/users/${id}`, { status: 'suspended' })).status, 200);
  const users = (await call('GET', '/api/users')).body.users;
  assert.equal(users.find((u: any) => u.id === id).status, 'suspended');
  const me = users.find((u: any) => u.email === EMAIL);
  assert.equal((await call('PATCH', `/api/users/${me.id}`, { status: 'suspended' })).status, 409);
});

test('audit log records what happened', async () => {
  const r = await call('GET', '/api/audit');
  const actions = new Set(r.body.rows.map((x: any) => x.action));
  for (const a of ['login', 'site_created', 'org_created', 'owner_created', 'credit_credit', 'push_reversed', 'secret_rotated', 'su_user_created']) {
    assert.ok(actions.has(a), `missing ${a}`);
  }
});

test('five wrong passwords lock the account', async () => {
  const saved = new Map(cookies);
  cookies = new Map();
  const other = 'su2@example.com';
  for (let i = 0; i < 5; i++) await call('POST', '/api/auth/login', { email: other, password: 'wrong' });
  const r = await call('POST', '/api/auth/login', { email: other, password: 'change-me-too' });
  assert.equal(r.status, 401);
  assert.match(r.body.error, /Too many attempts/);
  cookies = saved;
});

test('every page renders for a signed-in SU user', async () => {
  const pages: [string, string][] = [
    ['/', 'Dashboard'], ['/installations', 'Sites'], ['/installations/new', 'Add site'],
    [`/installations/${siteId}`, 'Orgs on this site'], [`/installations/${siteId}/orgs/${orgId}`, 'Send or take back credits'],
    ['/ledger', 'Credit ledger'], ['/outbox?status=failed', 'Push queue'], ['/users', 'SU users'], ['/audit', 'Audit log'],
    ['/account', 'My account'], ['/change-password', 'Set a new password'],
  ];
  for (const [path, text] of pages) {
    const r = await call('GET', path);
    assert.equal(r.status, 200, path);
    assert.ok(String(r.body).includes(text), `${path} shows "${text}"`);
  }
  assert.equal((await call('GET', '/login')).status, 307, 'signed-in users skip the login page');
  assert.equal((await call('GET', '/installations/not-a-uuid')).status, 404);
});
