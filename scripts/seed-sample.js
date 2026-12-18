// Fills fresh SU and site databases with 30 days of sample data, ending at the current time.
//
//   SU_DATABASE_URL=... SITE_DATABASE_URL=... SU_SEED_USERS='you@example.com:long-password,second@example.com:other-password' \
//     npm run db:sample
//
// Test logins created on the demo site (dev only; this script refuses to run when NODE_ENV=production):
//   owner   admin@mail.com                    players  play1@mail.com, play2@mail.com, play3@mail.com
// Sample staff use SAMPLE_STAFF_PASSWORD and sample players use SAMPLE_PLAYER_PASSWORD (both from .env, never committed).
//
// Every credit moves through the same database functions the app will use, so ledgers and balances are real.
import { randomUUID, randomBytes } from 'node:crypto';
import pg from 'pg';
import { hash } from '@node-rs/argon2';
import {
  makeRng, MIN, HOUR, DAY, GAME_TYPES, GAMES, one, all, loadCatalog, createCricketMatch, createFootballMatch,
  createCasinoRound, settleCasinoRound, settleFootballMatch, cricketStep, randomBets, topUps, Queue,
} from './lib/engine.js';

if (process.env.NODE_ENV === 'production') { console.error('Sample data is for development only.'); process.exit(1); }
const { SU_DATABASE_URL, SITE_DATABASE_URL, SU_SEED_USERS, SAMPLE_STAFF_PASSWORD, SAMPLE_PLAYER_PASSWORD } = process.env;
if (!SAMPLE_STAFF_PASSWORD || !SAMPLE_PLAYER_PASSWORD || SAMPLE_STAFF_PASSWORD.length < 8 || SAMPLE_PLAYER_PASSWORD.length < 8) {
  console.error('Set SAMPLE_STAFF_PASSWORD and SAMPLE_PLAYER_PASSWORD (8+ characters each) for the sample logins.'); process.exit(1);
}
if (!SU_DATABASE_URL || !SITE_DATABASE_URL || !SU_SEED_USERS) {
  console.error('Set SU_DATABASE_URL, SITE_DATABASE_URL and SU_SEED_USERS (email:password pairs, comma separated).');
  process.exit(1);
}
const suUsers = SU_SEED_USERS.split(',').map((s) => s.trim()).filter(Boolean).map((s) => {
  const i = s.indexOf(':');
  return { email: s.slice(0, i), password: s.slice(i + 1) };
});
if (suUsers.some((u) => !u.email.includes('@') || u.password.length < 8)) {
  console.error('Each SU_SEED_USERS entry needs an email and a password of 8+ characters.'); process.exit(1);
}

const r = makeRng(Number(process.env.SEED ?? 2026));
const NOW = Date.now();
const DAYS = Number(process.env.SAMPLE_DAYS ?? 30);
const IST = 5.5 * HOUR;
const dayStart = (d) => Math.floor((NOW - DAYS * DAY + IST) / DAY) * DAY - IST + d * DAY;   // midnight IST of day d
const atIST = (d, h, m = 0) => dayStart(d) + h * HOUR + m * MIN;
const ts = (ms) => new Date(ms).toISOString();

const su = new pg.Client({ connectionString: SU_DATABASE_URL });
const site = new pg.Client({ connectionString: SITE_DATABASE_URL });
await su.connect(); await site.connect();

if ((await one(site, 'select count(*)::int as n from core.orgs')).n || (await one(su, 'select count(*)::int as n from su.su_admins')).n) {
  console.error('The databases already have data. Run this on freshly migrated databases.'); process.exit(1);
}

const t0 = atIST(0, 9);
console.log(`Sample data from ${ts(t0)} to now (${ts(NOW)})`);

// ---------- SU ----------
const suAdminIds = [];
for (const [i, u] of suUsers.entries()) {
  const row = await one(su, `insert into su.su_admins (email, password_hash, name, must_change_password, created_at, updated_at)
                              values ($1, $2, $3, true, $4, $4) returning id`, [u.email, await hash(u.password), `SU user ${i + 1}`, ts(t0 - DAY)]);
  suAdminIds.push(row.id);
}
const install = await one(su, `insert into su.installations (name, domain, api_base_url, key_id, hmac_secret, status, created_by, created_at, updated_at)
  values ('PlayPitch demo', 'demo.playpitch.local', 'http://localhost:4000', $1, $2, 'active', $3, $4, $4) returning *`,
  [`pp_${randomBytes(6).toString('hex')}`, `dev-unencrypted:${randomBytes(32).toString('hex')}`, suAdminIds[0], ts(t0 - DAY)]);
const ORGS = [
  { slug: 'demo', name: 'Demo', domain: 'demo.playpitch.local' },
  { slug: 'second', name: 'Second Org', domain: 'second.playpitch.local' },
];
for (const o of ORGS) {
  o.id = randomUUID();
  await su.query(`insert into su.installation_orgs (id, installation_id, name, slug, primary_domain, created_at, updated_at)
                  values ($1, $2, $3, $4, $5, $6, $6)`, [o.id, install.id, o.name, o.slug, o.domain, ts(t0 - DAY)]);
  await site.query(`insert into core.orgs (id, slug, name, created_at) values ($1, $2, $3, $4)`, [o.id, o.slug, o.name, ts(t0 - DAY)]);
  await site.query(`insert into core.org_domains (domain, org_id, is_primary) values ($1, $2, true)`, [o.domain, o.id]);
}
const [demo, second] = ORGS;
await site.query(`insert into core.installation_settings (su_key_id, su_hmac_secret, su_base_url) values ($1, $2, 'http://localhost:4100')`,
  [install.key_id, install.hmac_secret]);
await site.query(`update core.org_settings set site_name = 'PlayPitch Demo' where org_id = $1`, [demo.id]);
await site.query(`update core.org_settings set site_name = 'Second Org Games', managers_can_credit = true where org_id = $1`, [second.id]);

// SU push -> site apply, exactly as the outbox worker will do it (minus the HTTP hop).
async function pushCredits(org, direction, amount, atMs, note) {
  const key = `su-${randomUUID()}`;
  const led = await one(su, 'select * from su.send_credits($1, $2, $3, $4, $5, $6, $7)', [org.id, direction, amount, key, note, suAdminIds[0], ts(atMs)]);
  const res = await one(site, 'select core.su_apply($1, $2, $3, $4, $5, $6, $7, $8) as r',
    [org.id, led.id, direction, amount, key, randomUUID(), note, ts(atMs + 2000)]);
  await su.query(`update su.credit_push_outbox set status = 'applied', attempts = 1, response_code = 200, site_txn_id = $2, applied_at = $3, updated_at = $3
                  where ledger_id = $1`, [led.id, res.r.site_txn_id, ts(atMs + 2000)]);
}

// ---------- catalog ----------
for (const t of GAME_TYPES) {
  await site.query('insert into catalog.game_types (code, name, icon, sort_order) values ($1, $2, $3, $4)', [t.code, t.name, t.icon, t.sort]);
}
for (const g of GAMES) {
  await site.query(`insert into catalog.games (game_type_id, code, name, provider, engine, sort_order)
                    select id, $2, $3, 'sample', $4, $5 from catalog.game_types where code = $1`, [g.type, g.code, g.name, g.engine, g.sort]);
}
// Demo has every game; Second Org has cricket and casino only, to show per-org settings.
await site.query(`insert into catalog.org_games (org_id, game_id, enabled) select $1, id, true from catalog.games`, [demo.id]);
await site.query(`insert into catalog.org_games (org_id, game_id, enabled, max_stake)
                  select $1, g.id, t.code <> 'football', case when t.code = 'casino' then 5000 end
                    from catalog.games g join catalog.game_types t on t.id = g.game_type_id`, [second.id]);
const cat = await loadCatalog(site);

// ---------- people ----------
async function addStaff(org, role, parentId, email, name, atMs) {
  return (await one(site, `insert into core.staff (org_id, role, parent_id, email, password_hash, name, must_change_password, created_at, updated_at)
                           values ($1, $2, $3, $4, $5, $6, false, $7, $7) returning id`,
    [org.id, role, parentId, email, await hash(SAMPLE_STAFF_PASSWORD), name, ts(atMs)])).id;
}
const demoOwner = await addStaff(demo, 'owner', null, 'admin@mail.com', 'Demo Owner', t0);
const demoAdmin = await addStaff(demo, 'admin', demoOwner, 'admin2@mail.com', 'Priya Nair', t0 + 10 * MIN);
const mgr1 = await addStaff(demo, 'manager', demoOwner, 'manager1@mail.com', 'Rahul Mehta', t0 + 20 * MIN);
const mgr2 = await addStaff(demo, 'manager', demoAdmin, 'manager2@mail.com', 'Sneha Kapoor', t0 + 30 * MIN);
const secondOwner = await addStaff(second, 'owner', null, 'owner2@mail.com', 'Second Owner', t0);
const mgr3 = await addStaff(second, 'manager', secondOwner, 'manager3@mail.com', 'Imran Shaikh', t0 + 25 * MIN);

const NAMES = ['Aarav Shah', 'Vivaan Rao', 'Aditya Iyer', 'Vihaan Gupta', 'Arjun Reddy', 'Sai Kumar', 'Reyansh Jain', 'Krishna Das',
  'Ishaan Bose', 'Kabir Singh', 'Ananya Pillai', 'Diya Menon', 'Saanvi Joshi', 'Aadhya Patel', 'Myra Khan', 'Kiara Sethi',
  'Riya Thomas', 'Neha Arora', 'Rohan Kulkarni', 'Dev Malhotra', 'Yash Chawla', 'Tara Dutta', 'Zoya Ali', 'Om Prakash'];
const ctx = { players: [], cat };
const playerPw = SAMPLE_PLAYER_PASSWORD;
const q = new Queue();
let n = 0;
function planPlayer(org, creatorId, managerId, username, email, name, atMs, opening) {
  q.push(atMs, async () => {
    const p = await one(site, `insert into core.players (created_by, org_id, username, email, password_hash, display_name, avatar_url, created_at, updated_at)
                               values ($1, $2, $3, $4, $5, $6, $7, $8, $8) returning id, org_id, manager_id`,
      [creatorId, org.id, username, email, await hash(playerPw), name, r.chance(0.4) ? `/avatars/sample-${(n++ % 8) + 1}.png` : null, ts(atMs)]);
    await site.query('select core.staff_transfer($1, $2, $3, $4, $5, $6, $7, $8)',
      [creatorId, 'player', p.id, 'add', opening, `open:${p.id}`, 'Opening credits', ts(atMs + MIN)]);
    ctx.players.push({ ...p, username, activity: 0.2 + r.next() * 0.7 });
    if (managerId && p.manager_id !== managerId) throw new Error('manager link failed');
  });
}
planPlayer(demo, demoOwner, null, 'play1', 'play1@mail.com', 'Play One', t0 + 2 * HOUR, 1000);
planPlayer(demo, demoOwner, null, 'play2', 'play2@mail.com', 'Play Two', t0 + 2 * HOUR + 5 * MIN, 1000);
planPlayer(demo, demoOwner, null, 'play3', 'play3@mail.com', 'Play Three', t0 + 2 * HOUR + 10 * MIN, 1000);
const plan = [[demo, mgr1, 7], [demo, mgr2, 7], [second, mgr3, 6], [second, secondOwner, 2]];
let ni = 0;
for (const [org, creator, count] of plan) {
  for (let i = 0; i < count; i++) {
    const name = NAMES[ni++ % NAMES.length];
    const username = name.toLowerCase().replace(' ', '.');
    const at = t0 + 3 * HOUR + r.int(0, 10 * 24) * HOUR;
    planPlayer(org, creator, creator === secondOwner ? null : creator, username, `${username}@mail.com`, name, at, r.pick([2000, 3000, 5000, 10000]));
  }
}

// ---------- credits from the SU and manager floats ----------
q.push(t0 + 5 * MIN, () => pushCredits(demo, 'credit', 500000, t0 + 5 * MIN, 'Opening allocation'));
q.push(t0 + 6 * MIN, () => pushCredits(second, 'credit', 200000, t0 + 6 * MIN, 'Opening allocation'));
q.push(atIST(12, 11), () => pushCredits(demo, 'credit', 300000, atIST(12, 11), 'Monthly top-up'));
q.push(atIST(15, 11), () => pushCredits(second, 'credit', 100000, atIST(15, 11), 'Monthly top-up'));
q.push(atIST(20, 12), () => pushCredits(demo, 'debit', 50000, atIST(20, 12), 'Correction: over-allocation on day 12'));
q.push(atIST(26, 11), () => pushCredits(demo, 'credit', 200000, atIST(26, 11), 'Weekend top-up'));
for (const [mgr, owner, amt] of [[mgr1, demoOwner, 60000], [mgr2, demoAdmin, 60000], [mgr3, secondOwner, 40000]]) {
  q.push(t0 + HOUR, () => site.query('select core.staff_transfer($1, $2, $3, $4, $5, $6, $7, $8)',
    [owner, 'manager', mgr, 'add', amt, `float0:${mgr}`, 'Opening float', ts(t0 + HOUR)]));
}
for (let d = 1; d <= DAYS; d++) q.push(atIST(d, 10, 30), () => topUps(site, atIST(d, 10, 30), r));
// A few removals and one closed account, so every ledger type appears.
q.push(atIST(9, 18), async () => {
  const p = ctx.players.find((x) => x.username === 'play2');
  const bal = Number((await one(site, `select balance from core.wallets where owner_type = 'player' and owner_id = $1`, [p.id])).balance);
  if (bal >= 300) await site.query('select core.staff_transfer($1, $2, $3, $4, $5, $6, $7, $8)',
    [demoOwner, 'player', p.id, 'remove', 300, `rm:${p.id}:9`, 'Credits returned on request', ts(atIST(9, 18))]);
});
// The player stops playing on day 25 and deletes the account on day 27, after their open bets have settled.
let closing;
q.push(atIST(25, 16), () => {
  closing = ctx.players.find((x) => x.org_id === second.id && x.manager_id === mgr3);
  ctx.players = ctx.players.filter((x) => x.id !== closing.id);
});
q.push(atIST(27, 16), async () => {
  const p = closing;
  const w = await one(site, `select id, balance from core.wallets where owner_type = 'player' and owner_id = $1`, [p.id]);
  const ow = await one(site, `select id from core.wallets where org_id = $1 and owner_type = 'org'`, [second.id]);
  if (Number(w.balance) > 0) {
    await site.query(`select core._move($1, 'account_closed', $2, $3, $4, $5, 'player', $6, 'account_closed', 'credits_taken_back', 'Account deleted', p_at => $7)`,
      [second.id, w.id, ow.id, w.balance, `close:${p.id}`, p.id, ts(atIST(27, 16))]);
  }
  await site.query(`update core.players set status = 'deleted', deleted_at = $2, email = 'deleted-' || id || '@invalid', display_name = 'Deleted player', updated_at = $2 where id = $1`,
    [p.id, ts(atIST(27, 16))]);
});

// ---------- fixtures ----------
const game = (code) => GAMES.find((g) => g.code === code);
function teamsFor(g) {
  const a = r.pick(g.teams); let b = r.pick(g.teams); while (b === a) b = r.pick(g.teams);
  return [a, b];
}
function planCricket(g, startMs) {
  const [a, b] = teamsFor(g);
  const createAt = Math.min(startMs - 24 * HOUR, NOW - MIN);
  q.push(Math.max(createAt, t0 - DAY), async () => {
    const ev = await createCricketMatch(site, cat, g, a, b, startMs, createAt, r);
    for (let i = 0, k = r.int(3, 8); i < k; i++) {
      const at = startMs - r.int(1, 20 * 60) * MIN;
      q.push(at, () => randomBets(site, ctx, ev.id, at, r, 1, { kinds: ['match_odds'] }));
    }
    const step = async (at) => {
      const res = await cricketStep(site, ev.id, at, r);
      if (res.overEnd) await randomBets(site, ctx, ev.id, at, r, r.int(0, 3));
      if (!res.done) q.push(res.nextMs, () => step(res.nextMs));
    };
    q.push(startMs, () => step(startMs));
  });
}
function planFootball(g, startMs) {
  const [a, b] = teamsFor(g);
  const createAt = Math.min(startMs - 48 * HOUR, NOW - MIN);
  q.push(Math.max(createAt, t0 - DAY), async () => {
    const ev = await createFootballMatch(site, cat, g, a, b, startMs, createAt, r);
    for (let i = 0, k = r.int(2, 7); i < k; i++) {
      const at = startMs - r.int(1, 36 * 60) * MIN;
      q.push(at, () => randomBets(site, ctx, ev.id, at, r, 1));
    }
    q.push(startMs, () => site.query(`update feed.events set status = 'live', updated_at = $2 where id = $1`, [ev.id, ts(startMs)]));
    q.push(startMs + 110 * MIN, () => settleFootballMatch(site, ev, startMs + 110 * MIN, r));
  });
}
for (let d = 0; d <= DAYS + 3; d++) {
  planCricket(game('bbl'), atIST(d, 14));
  if (d % 2 === 0) planCricket(game('t20_men'), atIST(d, 19));
  if (d % 3 === 0) planCricket(game('t20_women'), atIST(d, 15, 30));
  if (d % 3 === 1) { planFootball(game('epl'), atIST(d, 20, 30)); planFootball(game('epl'), atIST(d, 23)); }
  if (d % 4 === 2) planFootball(game('isl'), atIST(d, 19, 30));
}
// Make sure one T20 match is live right now.
planCricket(game('t20_men'), NOW - 50 * MIN);

let roundNo = { roulette: 10000, teen_patti: 50000 };
for (let d = 0; d <= DAYS; d++) {
  for (let h = 12; h < 24; h += 1.5) planRound('roulette', atIST(d, Math.floor(h), (h % 1) * 60));
  for (let h = 13; h < 24; h += 2) planRound('teen_patti', atIST(d, h, 15));
}
function planRound(code, at) {
  if (at > NOW) return;
  q.push(at, async () => {
    const ev = await createCasinoRound(site, cat, code, ++roundNo[code], at);
    await randomBets(site, ctx, ev.id, at, r, r.int(1, 6));
    q.push(at + 2 * MIN, () => settleCasinoRound(site, ev, code, at + 2 * MIN, r));
  });
}

// ---------- run the clock up to now ----------
let steps = 0;
while (q.size && q.peek().at <= NOW) {
  const { fn } = q.pop();
  await fn();
  if (++steps % 2000 === 0) process.stdout.write(`  ${steps} steps\r`);
}

// ---------- finishing touches ----------
await site.query(`update core.players set last_login_at = now() - (random() * interval '3 days') where status = 'active'`);
await site.query(`update core.staff set last_login_at = now() - (random() * interval '1 day')`);
// Same numbers a heartbeat reports: every wallet in the org (org, floats, players, house), which equals what the SU sent.
let siteTotal = 0;
for (const o of ORGS) {
  const w = await one(site, `select sum(balance)::bigint as total from core.wallets where org_id = $1`, [o.id]);
  siteTotal += Number(w.total);
  await su.query('update su.installation_orgs set last_reported_balance = $2, last_seen_at = now() where id = $1', [o.id, w.total]);
}
await su.query('update su.installations set last_seen_at = now(), last_reconciled_at = now(), last_reported_balance = $2 where id = $1',
  [install.id, siteTotal]);

const counts = await one(site, `select
  (select count(*) from core.players) as players, (select count(*) from core.staff) as staff,
  (select count(*) from feed.events) as events, (select count(*) from feed.ball_events) as balls,
  (select count(*) from feed.markets) as markets, (select count(*) from feed.market_versions) as versions,
  (select count(*) from bets.bets) as bets, (select count(*) from bets.bet_requests where status = 'rejected') as rejected,
  (select count(*) from core.ledger_entries) as ledger_rows`);
console.log('\nDone.', counts);
await su.end(); await site.end();
