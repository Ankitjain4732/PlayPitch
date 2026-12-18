// End-to-end test of the site (homepage, shared login, admin panel, player area), its database rules, the control API,
// and the SU -> site path. Needs the SU app on :3100, the site on :3000 and the control API on :4000, started with the
// test env (see README), on freshly reset sample databases.
import assert from 'node:assert/strict';
import { after, before, test } from 'node:test';
import pg from 'pg';
import sharp from 'sharp';
import { Browser } from './helpers';
import { signedHeaders } from '../lib/signing';
import { totpAt } from '../lib/totp';

const SITE = 'http://localhost:3000';
const SU = 'http://localhost:3100';
const CONTROL = 'http://localhost:4000';
const DEMO = 'demo.playpitch.local';
const SECOND = 'second.playpitch.local';
const STAFF_PW = process.env.SAMPLE_STAFF_PASSWORD!;
const PLAYER_PW = process.env.SAMPLE_PLAYER_PASSWORD!;

let admin: pg.Pool;   // postgres superuser, for checks
let web: pg.Pool;     // the site app's own role, for Row-Level Security checks
let demoId = '', secondId = '';

before(async () => {
  admin = new pg.Pool({ connectionString: process.env.SITE_DATABASE_URL });
  web = new pg.Pool({ connectionString: process.env.SITE_WEB_DATABASE_URL });
  const r = (await admin.query(`select o.id, o.slug from core.orgs o`)).rows;
  demoId = r.find((x) => x.slug === 'demo').id;
  secondId = r.find((x) => x.slug === 'second').id;
});
after(async () => { await admin.end(); await web.end(); });

const n = async (sql: string, p: unknown[] = []) => Number((await admin.query(sql, p)).rows[0].n);
const orgWallet = (org: string) => n(`select balance as n from core.wallets where org_id = $1 and owner_type = 'org'`, [org]);

async function asWeb<T>(ctx: { org: string; role: string; actor?: string | null }, fn: (c: pg.PoolClient) => Promise<T>): Promise<T> {
  const c = await web.connect();
  try {
    await c.query('begin');
    await c.query(`select set_config('app.org_id', $1, true), set_config('app.role', $2, true), set_config('app.actor_id', $3, true)`, [ctx.org, ctx.role, ctx.actor ?? '']);
    return await fn(c);
  } finally { await c.query('rollback').catch(() => {}); c.release(); }
}

// ---------------- homepage and landing pages ----------------
test('static homepage, landing pages and public data', async () => {
  const b = new Browser(SITE, DEMO);
  const home = await b.call('GET', '/');
  assert.equal(home.status, 200);
  assert.match(home.body, /id="login-btn"[^>]*>Login</);
  assert.equal((home.body.match(/<form /g) ?? []).length, 1, 'one login form for staff and players');
  assert.equal((home.body.match(/<button[^>]*>Login</g) ?? []).length, 3, 'header and hero buttons open it; the third submits it');
  for (const p of ['/terms.html', '/privacy.html', '/responsible.html', '/assets/home.css', '/assets/home.js']) assert.equal((await b.call('GET', p)).status, 200, p);
  const who = await b.call('GET', '/api/public/whoami');
  assert.equal(who.body.site_name, 'PlayPitch Demo');
  assert.equal(who.body.user, null);
  const ev = await b.call('GET', '/api/public/events');
  assert.equal(ev.status, 200);
  assert.ok(Array.isArray(ev.body.events));
  assert.ok(ev.body.events.some((e: any) => e.status === 'live'), 'sample data has live matches');
  const games = await b.call('GET', '/api/public/games');
  assert.ok(games.body.games.some((g: any) => g.type_code === 'football'));
  // Second Org turned football off: its homepage shows no football.
  const g2 = await new Browser(SITE, SECOND).call('GET', '/api/public/games');
  assert.ok(!g2.body.games.some((g: any) => g.type_code === 'football'));
  assert.equal((await new Browser(SITE, SECOND).call('GET', '/api/public/whoami')).body.site_name, 'Second Org Games');
  assert.equal((await new Browser(SITE, 'unknown.example').call('GET', '/api/public/whoami')).status, 404);
});

// ---------------- owner: login, forced 2FA, admin work ----------------
const owner = new Browser(SITE, DEMO);
let ownerTotp = '';

test('owner: one login form, then forced 2FA setup, then 2FA at every login', async () => {
  const bad = await owner.call('POST', '/api/auth/login', { email: 'admin@mail.com', password: 'nope' });
  assert.equal(bad.status, 401);
  assert.equal(bad.body.error, 'Wrong email or password.');
  const r = await owner.call('POST', '/api/auth/login', { email: 'admin@mail.com', password: STAFF_PW });
  assert.equal(r.status, 200);
  assert.equal(r.body.role, 'owner');
  assert.equal(r.body.redirect, '/admin/account?setup=2fa');
  assert.equal((await owner.call('GET', '/api/admin/dashboard')).status, 403, 'no 2FA, no panel');
  const page = await owner.call('GET', '/admin/players');
  assert.equal(page.status, 307);
  const s = await owner.call('POST', '/api/admin/account/2fa/setup');
  ownerTotp = s.body.secret;
  assert.equal((await owner.call('POST', '/api/admin/account/2fa/enable', { code: totpAt(ownerTotp, Date.now()) })).status, 200);
  assert.equal((await owner.call('GET', '/api/admin/dashboard')).status, 200);
  await owner.call('POST', '/api/auth/logout');
  const again = await owner.call('POST', '/api/auth/login', { email: 'admin@mail.com', password: STAFF_PW });
  assert.equal(again.body.needs_2fa, true);
  assert.equal((await owner.call('GET', '/api/admin/dashboard')).status, 401);
  const ok = await owner.call('POST', '/api/auth/2fa', { code: totpAt(ownerTotp, Date.now()) });
  assert.equal(ok.body.redirect, '/admin');
});

test('owner: every admin page renders', async () => {
  const pid = (await admin.query(`select id from core.players where org_id = $1 and status = 'active' limit 1`, [demoId])).rows[0].id;
  const pages: [string, string][] = [['/admin', 'Org wallet'], ['/admin/players', 'Players'], ['/admin/players/new', 'Add player'],
    [`/admin/players/${pid}`, 'Full ledger'], [`/admin/players/${pid}/edit`, 'Last 10 credit and debit rows'], ['/admin/staff', 'Add staff'],
    ['/admin/wallet', 'Received from SU'], ['/admin/reports', 'By game'], ['/admin/settings', 'Games'], ['/admin/account', 'Two-factor'], ['/admin/audit', 'Audit log']];
  for (const [p, text] of pages) {
    const r = await owner.call('GET', p);
    assert.equal(r.status, 200, p);
    assert.ok(String(r.body).includes(text), `${p} shows "${text}"`);
  }
});

let newPlayerId = '';
let newPlayerPw = '';
test('owner: add a player with opening credits, from the org wallet', async () => {
  const before = await orgWallet(demoId);
  newPlayerPw = 'Temp-pass-1';
  const r = await owner.call('POST', '/api/admin/players', { username: 'newbie', email: 'Newbie@Mail.com', display_name: 'New Bie',
    password: newPlayerPw, opening_credits: 500, idempotency_key: 'create-newbie-1' });
  assert.equal(r.status, 201, JSON.stringify(r.body));
  newPlayerId = r.body.id;
  assert.equal(await orgWallet(demoId), before - 500);
  const p = (await admin.query(`select org_id, created_by, must_change_password, email from core.players where id = $1`, [newPlayerId])).rows[0];
  assert.equal(p.org_id, demoId);
  assert.equal(p.must_change_password, true);
  assert.equal(p.email, 'newbie@mail.com');
  const dup = await owner.call('POST', '/api/admin/players', { username: 'newbie', email: 'x@mail.com', display_name: 'X', password: 'Temp-pass-1', idempotency_key: 'create-x-1' });
  assert.equal(dup.status, 409);
  assert.equal(dup.body.error, 'That username is taken.');
  const search = await owner.call('GET', '/api/admin/players?q=newbi');
  assert.equal(search.body.rows.length, 1);
  assert.equal(search.body.rows[0].credits, 500);
});

test('owner: edit page credits box adds and removes, never below zero, once per key', async () => {
  const base = `/api/admin/players/${newPlayerId}`;
  const add = await owner.call('POST', `${base}/credits`, { direction: 'add', amount: 250, note: 'bonus', idempotency_key: 'k-add-0001' });
  assert.equal(add.status, 200, JSON.stringify(add.body));
  assert.equal(add.body.credits, 750);
  assert.equal(add.body.rows[0].amount, 250);
  const again = await owner.call('POST', `${base}/credits`, { direction: 'add', amount: 250, idempotency_key: 'k-add-0001' });
  assert.equal(again.body.credits, 750, 'same key moves credits once');
  const tooMuch = await owner.call('POST', `${base}/credits`, { direction: 'remove', amount: 10_000, idempotency_key: 'k-rem-0001' });
  assert.equal(tooMuch.status, 409);
  assert.equal(tooMuch.body.error, 'Not enough credits for that.');
  const rem = await owner.call('POST', `${base}/credits`, { direction: 'remove', amount: 50, idempotency_key: 'k-rem-0002' });
  assert.equal(rem.body.credits, 700);
  const edit = await owner.call('PATCH', base, { display_name: 'New Bie Two', phone: '+91 99999 00000', notes: 'VIP' });
  assert.equal(edit.body.display_name, 'New Bie Two');
});

// ---------------- a new player: temporary password ----------------
test('player with a temporary password must set their own first', async () => {
  const p = new Browser(SITE, DEMO);
  const r = await p.call('POST', '/api/auth/login', { email: 'newbie@mail.com', password: newPlayerPw });
  assert.equal(r.body.role, 'player');
  assert.equal(r.body.redirect, '/first-password');
  assert.equal((await p.call('GET', '/api/me')).status, 403);
  assert.equal((await p.call('GET', '/account')).status, 307);
  const set = await p.call('POST', '/api/auth/first-password', { current_password: newPlayerPw, new_password: 'MyOwnPass9' });
  assert.equal(set.status, 200);
  assert.equal(set.body.redirect, '/account');
  const me = await p.call('GET', '/api/me');
  assert.equal(me.body.credits, 700);
});

test('staff-set temporary password signs the player out and forces a change', async () => {
  const p = new Browser(SITE, DEMO);
  await p.call('POST', '/api/auth/login', { email: 'newbie@mail.com', password: 'MyOwnPass9' });
  assert.equal((await p.call('GET', '/api/me')).status, 200);
  const t = await owner.call('POST', `/api/admin/players/${newPlayerId}/password`);
  assert.ok(t.body.temp_password.length >= 8);
  assert.equal((await p.call('GET', '/api/me')).status, 401, 'old session ended');
  const r = await p.call('POST', '/api/auth/login', { email: 'newbie@mail.com', password: t.body.temp_password });
  assert.equal(r.body.redirect, '/first-password');
  newPlayerPw = 'Another-pass-2';
  assert.equal((await p.call('POST', '/api/auth/first-password', { current_password: t.body.temp_password, new_password: newPlayerPw })).status, 200);
});

// ---------------- staff and managers ----------------
const manager = new Browser(SITE, DEMO);
let managerId = '';
let mgrPlayerId = '';

test('owner adds a manager and gives them a float; the manager signs in without 2FA', async () => {
  const r = await owner.call('POST', '/api/admin/staff', { role: 'manager', name: 'Mo Manager', email: 'mo@mail.com' });
  assert.equal(r.status, 201, JSON.stringify(r.body));
  managerId = r.body.id;
  const f = await owner.call('POST', `/api/admin/staff/${managerId}/float`, { direction: 'add', amount: 2000, idempotency_key: 'float-mo-01' });
  assert.equal(f.body.float, 2000);
  const login = await manager.call('POST', '/api/auth/login', { email: 'mo@mail.com', password: r.body.temp_password });
  assert.equal(login.body.role, 'manager');
  assert.equal(login.body.redirect, '/first-password');
  await manager.call('POST', '/api/auth/first-password', { current_password: r.body.temp_password, new_password: 'Manager-pass-1' });
  assert.equal((await manager.call('GET', '/api/admin/dashboard')).body.wallet, 2000);
});

test('manager: adds players tied to them, sees only their own, restricted menu', async () => {
  const r = await manager.call('POST', '/api/admin/players', { username: 'mo_p1', email: 'mo_p1@mail.com', display_name: 'Mo P1',
    password: 'Temp-pass-1', opening_credits: 300, manager_id: null, idempotency_key: 'mo-p1-create' });
  assert.equal(r.status, 201, JSON.stringify(r.body));
  mgrPlayerId = r.body.id;
  const row = (await admin.query(`select manager_id, org_id from core.players where id = $1`, [mgrPlayerId])).rows[0];
  assert.equal(row.manager_id, managerId);
  assert.equal(row.org_id, demoId);
  const list = await manager.call('GET', '/api/admin/players');
  assert.equal(list.body.total, 1);
  assert.equal(list.body.rows[0].id, mgrPlayerId);
  assert.equal((await manager.call('GET', `/api/admin/players/${newPlayerId}`)).status, 404, "another person's player is invisible");
  assert.equal((await manager.call('POST', `/api/admin/players/${newPlayerId}/credits`, { direction: 'add', amount: 1, idempotency_key: 'mo-steal-01' })).status, 409);
  assert.equal((await manager.call('GET', '/api/admin/dashboard')).body.wallet, 1700);
  assert.equal((await manager.call('GET', '/api/admin/staff')).status, 403);
  assert.equal((await manager.call('GET', '/api/admin/wallet')).status, 403);
  assert.equal((await manager.call('DELETE', `/api/admin/players/${mgrPlayerId}`)).status, 403);
  const html = String((await manager.call('GET', '/admin')).body);
  assert.ok(!html.includes('Org wallet</a>') && !html.includes('>Settings<'), 'manager menu hides owner pages');
  assert.equal((await manager.call('GET', '/admin/settings')).status, 307);
  const rep = await manager.call('GET', '/api/admin/reports');
  assert.equal(rep.status, 200);
});

test('admin cannot add admins; owner can', async () => {
  const a = await owner.call('POST', '/api/admin/staff', { role: 'admin', name: 'Ada Admin', email: 'ada@mail.com' });
  assert.equal(a.status, 201);
  const adminB = new Browser(SITE, DEMO);
  await adminB.call('POST', '/api/auth/login', { email: 'ada@mail.com', password: a.body.temp_password });
  await adminB.call('POST', '/api/auth/first-password', { current_password: a.body.temp_password, new_password: 'Admin-pass-1' });
  assert.equal((await adminB.call('GET', '/api/admin/players')).status, 403, 'admins need 2FA too');
  const s = await adminB.call('POST', '/api/admin/account/2fa/setup');
  await adminB.call('POST', '/api/admin/account/2fa/enable', { code: totpAt(s.body.secret, Date.now()) });
  assert.equal((await adminB.call('GET', '/api/admin/players')).status, 200);
  assert.equal((await adminB.call('POST', '/api/admin/staff', { role: 'admin', name: 'X', email: 'x2@mail.com' })).status, 403);
  assert.equal((await adminB.call('POST', '/api/admin/staff', { role: 'manager', name: 'Y', email: 'y2@mail.com' })).status, 201);
  assert.equal((await adminB.call('GET', '/api/admin/settings')).status, 403, 'settings are owner only');
});

// ---------------- the player area ----------------
const player = new Browser(SITE, DEMO);

test('player: sign in, every account page renders, profile and password', async () => {
  const r = await player.call('POST', '/api/auth/login', { email: 'play1@mail.com', password: PLAYER_PW });
  assert.equal(r.body.redirect, '/account');
  for (const [p, t] of [['/account', 'Your balance'], ['/account/transactions', 'Transactions'], ['/account/games', 'Earnings per game'],
    ['/account/profile', 'Profile image'], ['/account/password', 'Reset password'], ['/account/delete', 'Type DELETE']]) {
    const res = await player.call('GET', p);
    assert.equal(res.status, 200, p);
    assert.ok(String(res.body).includes(t), `${p} shows ${t}`);
  }
  const me = await player.call('GET', '/api/me');
  const bal = await n(`select w.balance as n from core.wallets w join core.players p on p.id = w.owner_id where p.email = 'play1@mail.com'`);
  assert.equal(me.body.credits, bal);
  const who = await player.call('GET', '/api/public/whoami');
  assert.equal(who.body.user.balance, bal);
  const led = await player.call('GET', '/api/me/ledger');
  assert.ok(led.body.rows.length > 0 && led.body.rows.length <= 25);
  const wins = await player.call('GET', '/api/me/ledger?type=game_win');
  assert.ok(wins.body.rows.every((x: any) => x.entry_type === 'game_win'));
  const games = await player.call('GET', '/api/me/games');
  if (games.body.rows.length) {
    const ev = await player.call('GET', `/api/me/games/${games.body.rows[0].event_id}`);
    assert.equal(ev.status, 200);
    assert.ok(ev.body.bets.length > 0);
  }
  assert.equal((await player.call('PATCH', '/api/me', { display_name: 'Play Uno', phone: '12345' })).body.display_name, 'Play Uno');
  assert.equal((await player.call('POST', '/api/me/password', { current_password: 'wrong', new_password: 'NewPass123' })).status, 400);
  assert.equal((await player.call('POST', '/api/me/password', { current_password: PLAYER_PW, new_password: 'short' })).status, 400);
  assert.equal((await player.call('POST', '/api/me/password', { current_password: PLAYER_PW, new_password: 'NewPass123' })).status, 200);
  assert.equal((await player.call('GET', '/api/admin/players')).status, 403);
  assert.equal((await player.call('GET', '/admin')).status, 307);
});

test('player: profile image upload is checked, cropped and served', async () => {
  const png = await sharp({ create: { width: 640, height: 400, channels: 3, background: '#3366ff' } }).png().toBuffer();
  const fd = new FormData();
  fd.append('image', new Blob([new Uint8Array(png)], { type: 'image/png' }), 'me.png');
  const up = await player.call('POST', '/api/me/avatar', fd);
  assert.equal(up.status, 200, JSON.stringify(up.body));
  assert.match(up.body.avatar_url, /^\/media\/avatars\/[0-9a-f-]{36}\.webp$/);
  const img = await player.call('GET', up.body.avatar_url);
  assert.equal(img.status, 200);
  const meta = await sharp(Buffer.from(img.body)).metadata();
  assert.equal(meta.width, 256); assert.equal(meta.height, 256);
  const fake = new FormData();
  fake.append('image', new Blob(['<script>alert(1)</script>'], { type: 'image/png' }), 'x.png');
  assert.equal((await player.call('POST', '/api/me/avatar', fake)).status, 415);
  const gif = new FormData();
  gif.append('image', new Blob([new Uint8Array(png)], { type: 'image/gif' }), 'x.gif');
  assert.equal((await player.call('POST', '/api/me/avatar', gif)).status, 415);
  assert.equal((await player.call('GET', '/media/avatars/../../etc/passwd')).status, 404);
});

test('player: delete account returns credits to the org wallet and ends the login', async () => {
  const p = new Browser(SITE, DEMO);
  await p.call('POST', '/api/auth/login', { email: 'newbie@mail.com', password: newPlayerPw });
  const before = await orgWallet(demoId);
  assert.equal((await p.call('DELETE', '/api/me', { password: newPlayerPw, confirm: 'delete' })).status, 400);
  assert.equal((await p.call('DELETE', '/api/me', { password: 'wrong', confirm: 'DELETE' })).status, 400);
  const d = await p.call('DELETE', '/api/me', { password: newPlayerPw, confirm: 'DELETE' });
  assert.equal(d.status, 200);
  assert.equal(d.body.returned, 700);
  assert.equal(await orgWallet(demoId), before + 700);
  const row = (await admin.query(`select status, email, display_name from core.players where id = $1`, [newPlayerId])).rows[0];
  assert.equal(row.status, 'deleted');
  assert.ok(row.email.startsWith('deleted+'));
  assert.equal((await p.call('GET', '/api/me')).status, 401);
  assert.equal((await p.call('POST', '/api/auth/login', { email: 'newbie@mail.com', password: newPlayerPw })).status, 401);
  const kinds = (await admin.query(`select kind from core.transfers where idempotency_key = $1`, [`close:${newPlayerId}`])).rows;
  assert.equal(kinds[0].kind, 'account_closed');
});

test('owner deletes a player from the list; their credits go back', async () => {
  const before = await orgWallet(demoId);
  const r = await owner.call('DELETE', `/api/admin/players/${mgrPlayerId}`);
  assert.equal(r.status, 200, JSON.stringify(r.body));
  assert.equal(r.body.returned, 300);
  assert.equal(await orgWallet(demoId), before + 300);
});

test('sessions and data stay inside their org', async () => {
  const cross = new Browser(SITE, SECOND);
  cross.cookies = new Map(owner.cookies);
  assert.equal((await cross.call('GET', '/api/admin/dashboard')).status, 401, "a Demo session means nothing on Second Org's domain");
  assert.equal((await new Browser(SITE, SECOND).call('POST', '/api/auth/login', { email: 'admin@mail.com', password: STAFF_PW })).status, 401);
  const s2 = new Browser(SITE, SECOND);
  const r = await s2.call('POST', '/api/auth/login', { email: 'manager3@mail.com', password: STAFF_PW });
  assert.equal(r.body.role, 'manager');
  const list = await s2.call('GET', '/api/admin/players');
  const ids = list.body.rows.map((x: any) => x.id);
  const foreign = await n(`select count(*) as n from core.players where id = any($1) and org_id <> $2`, [ids, secondId]);
  assert.equal(foreign, 0);
});

test('Row-Level Security: the web role sees only its org, a manager only their players', async () => {
  const mgr1 = (await admin.query(`select id from core.staff where email = 'manager1@mail.com'`)).rows[0].id;
  const own = await n(`select count(*) as n from core.players where manager_id = $1`, [mgr1]);
  const seen = await asWeb({ org: demoId, role: 'manager', actor: mgr1 }, async (c) => Number((await c.query(`select count(*) as n from core.players`)).rows[0].n));
  assert.equal(seen, own);
  const ownerSeen = await asWeb({ org: demoId, role: 'owner' }, async (c) => Number((await c.query(`select count(*) as n from core.players`)).rows[0].n));
  assert.equal(ownerSeen, await n(`select count(*) as n from core.players where org_id = $1`, [demoId]));
  const otherOrg = await asWeb({ org: secondId, role: 'owner' }, async (c) =>
    Number((await c.query(`select count(*) as n from core.players where org_id = $1`, [demoId])).rows[0].n));
  assert.equal(otherOrg, 0);
  const noCtx = await asWeb({ org: '', role: 'owner' }, async (c) => Number((await c.query(`select count(*) as n from core.ledger_entries`)).rows[0].n));
  assert.equal(noCtx, 0, 'no org set, no rows');
});

test('no mint: the web role cannot create credits or touch balances directly', async () => {
  const ow = (await admin.query(`select id from core.wallets where org_id = $1 and owner_type = 'org'`, [demoId])).rows[0].id;
  const ctx = { org: demoId, role: 'owner', actor: (await admin.query(`select id from core.staff where email = 'admin@mail.com'`)).rows[0].id };
  const tries: [string, unknown[]][] = [
    [`update core.wallets set balance = balance + 1000000 where id = $1`, [ow]],
    [`insert into core.wallets (org_id, owner_type, owner_id, balance) values ($1, 'player', gen_random_uuid(), 999999)`, [demoId]],
    [`select core.su_apply($1, 999999, 'credit', 1000000, 'fake-key')`, [demoId]],
    [`select core._move($1, 'su_credit', null, $2, 1000000, 'fake', 'su', null, null, 'su_credit')`, [demoId, ow]],
    [`select core.staff_transfer($1, 'player', $1, 'add', 1, 'x')`, [demoId]],
    [`insert into core.ledger_entries (org_id, wallet_id, transfer_id, entry_type, amount, balance_after) values ($1, $2, gen_random_uuid(), 'su_credit', 5, 5)`, [demoId, ow]],
    [`insert into core.staff (org_id, role, email, password_hash, name) values ($1, 'owner', 'evil@mail.com', 'x', 'Evil')`, [demoId]],
    [`select * from core.installation_settings`, []],
  ];
  for (const [sql, p] of tries) {
    await assert.rejects(asWeb(ctx, (c) => c.query(sql, p)), /permission denied|not allowed|owners are created by the SU only/, sql);
  }
  // A player cannot change their own status, manager or notes.
  const play2 = (await admin.query(`select id from core.players where email = 'play2@mail.com'`)).rows[0].id;
  await assert.rejects(asWeb({ org: demoId, role: 'player', actor: play2 }, (c) => c.query(`update core.players set notes = 'x' where id = $1`, [play2])),
    /a player can change only/);
  const r = await asWeb({ org: demoId, role: 'player', actor: play2 }, (c) => c.query(`update core.players set display_name = 'P2' where id = $1`, [play2]));
  assert.equal(r.rowCount, 1);
});

test('five wrong passwords lock the account for 15 minutes', async () => {
  const b = new Browser(SITE, DEMO);
  for (let i = 0; i < 5; i++) await b.call('POST', '/api/auth/login', { email: 'play3@mail.com', password: 'wrong' });
  const r = await b.call('POST', '/api/auth/login', { email: 'play3@mail.com', password: PLAYER_PW });
  assert.equal(r.status, 401);
  assert.match(r.body.error, /Too many attempts/);
  assert.equal((await b.call('POST', '/api/auth/login', { email: 'play2@mail.com', password: PLAYER_PW }, { Origin: 'https://evil.example' })).status, 403);
});

// ---------------- control API ----------------
test('control API: signed, replay-proof, applies a push once', async () => {
  const s = (await admin.query(`select su_key_id, su_hmac_secret from core.installation_settings`)).rows[0];
  const secret = s.su_hmac_secret.replace(/^dev-unencrypted:/, '');
  const path = `/api/control/v1/orgs/${secondId}/credits`;
  const body = JSON.stringify({ su_ledger_id: 990001, direction: 'credit', amount: 1234, note: 'test push' });
  const h = signedHeaders(s.su_key_id, secret, 'POST', path, 'ctl-test-1', body);
  const before = await orgWallet(secondId);
  const a = await fetch(CONTROL + path, { method: 'POST', headers: h, body });
  assert.equal(a.status, 200);
  const ar = await a.json();
  assert.equal(ar.org_wallet_balance, before + 1234);
  const replay = await fetch(CONTROL + path, { method: 'POST', headers: h, body });
  assert.equal((await replay.json()).site_txn_id, ar.site_txn_id, 'same key: same answer, applied once');
  assert.equal(await orgWallet(secondId), before + 1234);
  const forged = await fetch(CONTROL + path, { method: 'POST', body, headers: signedHeaders(s.su_key_id, 'not-the-secret', 'POST', path, 'ctl-test-2', body) });
  assert.equal(forged.status, 401);
  const stale = await fetch(CONTROL + path, { method: 'POST', body, headers: signedHeaders(s.su_key_id, secret, 'POST', path, 'ctl-test-3', body, Date.now() - 400_000) });
  assert.equal(stale.status, 401);
  const st = signedHeaders(s.su_key_id, secret, 'GET', '/api/control/v1/status', 'status-1', '');
  assert.equal((await fetch(CONTROL + '/api/control/v1/status', { headers: st })).status, 200);
  assert.equal((await fetch(CONTROL + '/api/control/v1/status', { headers: st })).status, 401, 'nonce used once');
  // Put it back so the SU and site agree again.
  const back = JSON.stringify({ su_ledger_id: 990002, direction: 'debit', amount: 1234, note: 'undo test push' });
  await fetch(CONTROL + path, { method: 'POST', body: back, headers: signedHeaders(s.su_key_id, secret, 'POST', path, 'ctl-test-4', back) });
  assert.equal(await orgWallet(secondId), before);
});

// ---------------- the whole path: SU creates an org and its owner, sends credits; the owner gives them to a player ----------------
test('SU -> control API -> site: new org, owner login on its own domain, credits flow to a player', async () => {
  const su = new Browser(SU);
  await su.call('POST', '/api/auth/login', { email: 'su1@example.com', password: 'change-me-please' });
  await su.call('POST', '/api/account/password', { current_password: 'change-me-please', new_password: 'Su-password-2026' });
  const setup = await su.call('POST', '/api/account/2fa/setup');
  await su.call('POST', '/api/account/2fa/enable', { code: totpAt(setup.body.secret, Date.now()) });
  const site = (await su.call('GET', '/api/installations')).body.rows[0];
  const org = await su.call('POST', `/api/installations/${site.id}/orgs`, { name: 'Third Org', slug: 'third', primary_domain: 'third.playpitch.local' });
  assert.equal(org.status, 201, JSON.stringify(org.body));
  const orgId = org.body.id;
  assert.equal((await new Browser(SITE, 'third.playpitch.local').call('GET', '/api/public/whoami')).body.site_name, 'Third Org');
  const ow = await su.call('POST', `/api/installations/${site.id}/orgs/${orgId}/owner`, { email: 'boss@third.local', name: 'Boss' });
  assert.equal(ow.status, 201, JSON.stringify(ow.body));
  const cr = await su.call('POST', `/api/installations/${site.id}/orgs/${orgId}/credits`, { direction: 'credit', amount: 10_000, idempotency_key: 'third-first-10k' });
  assert.equal(cr.status, 201);
  // The SU worker delivers the push to the real control API.
  const { runOnce } = await import('../../su-admin/lib/outbox');
  const { pool: suPool } = await import('../../su-admin/lib/db');
  assert.deepEqual(await runOnce(10), ['applied']);
  await suPool().end();
  assert.equal(await orgWallet(orgId), 10_000);

  const boss = new Browser(SITE, 'third.playpitch.local');
  const l = await boss.call('POST', '/api/auth/login', { email: 'boss@third.local', password: ow.body.temp_password });
  assert.equal(l.body.redirect, '/first-password');
  await boss.call('POST', '/api/auth/first-password', { current_password: ow.body.temp_password, new_password: 'Boss-pass-1' });
  const t = await boss.call('POST', '/api/admin/account/2fa/setup');
  await boss.call('POST', '/api/admin/account/2fa/enable', { code: totpAt(t.body.secret, Date.now()) });
  const p = await boss.call('POST', '/api/admin/players', { username: 'third_p', email: 'p@third.local', display_name: 'Third P', password: 'Temp-pass-1',
    opening_credits: 2500, idempotency_key: 'third-p-create' });
  assert.equal(p.status, 201, JSON.stringify(p.body));
  assert.equal(await orgWallet(orgId), 7500);
  assert.equal((await boss.call('GET', '/api/admin/wallet')).body.totals.from_su, 10_000);
});

test('heartbeat: the SU sees each org total, and it matches', async () => {
  await new Promise((r) => setTimeout(r, 6000));
  const su = new pg.Pool({ connectionString: process.env.SU_DATABASE_URL });
  const rows = (await su.query(`select name, credit_balance, last_reported_balance, last_seen_at from su.installation_orgs`)).rows;
  await su.end();
  for (const o of rows) {
    assert.ok(Date.now() - new Date(o.last_seen_at).getTime() < 15_000, `${o.name} seen recently`);
    assert.equal(Number(o.last_reported_balance), Number(o.credit_balance), `${o.name} reconciles`);
  }
  assert.equal((await admin.query(`select count(*)::int as n from core.balance_mismatches()`)).rows[0].n, 0, 'every wallet matches its ledger');
});
