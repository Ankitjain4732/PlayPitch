// Keeps the sample site alive on the real clock: plays live cricket ball by ball, moves session lines,
// starts and settles matches, runs casino rounds, places random bets and tops up players who run low.
//
//   SITE_DATABASE_URL=... npm run simulate            real pace (a ball every 35 to 55 seconds)
//   SPEED=10 SITE_DATABASE_URL=... npm run simulate   ten times faster, for demos
//
// Stop it with Ctrl+C. Run it after `npm run db:sample`. It never mints credits: SU pushes stay the only source.
import pg from 'pg';
import {
  makeRng, SEC, MIN, HOUR, GAMES, one, all, loadCatalog, loadPlayers, createCricketMatch, createCasinoRound,
  settleCasinoRound, settleFootballMatch, cricketStep, randomBets, topUps,
} from './lib/engine.js';

if (process.env.NODE_ENV === 'production') { console.error('The simulator is for development only.'); process.exit(1); }
const SPEED = Math.max(1, Number(process.env.SPEED ?? 1));
const TICK = Number(process.env.TICK_MS ?? 1000);
const ROUND_EVERY = Number(process.env.ROUND_MS ?? 90 * SEC) / SPEED;
const r = makeRng(Date.now() % 1e9);
const c = new pg.Client({ connectionString: process.env.SITE_DATABASE_URL });
await c.connect();
await c.query('select core.ensure_partitions(0, 2)');

const cat = await loadCatalog(c);
const ctx = { cat, players: await loadPlayers(c, r) };
const nextStep = new Map();              // cricket event id -> real time of its next step
let lastRound = 0, lastTopUp = Date.now(), lastPlayers = Date.now();
const pending = [];                       // casino rounds waiting to be settled: { at, ev, code }
// Rounds left open by an earlier stop get settled on the first tick.
for (const ev of await all(c, `select e.*, g.code from feed.events e join catalog.games g on g.id = e.game_id
                                where g.engine = 'casino_rng' and e.status = 'live'`)) pending.push({ at: 0, ev, code: ev.code });
const roundNo = {};
for (const code of ['roulette', 'teen_patti']) {
  roundNo[code] = Number((await one(c, `select coalesce(max(split_part(provider_event_id, '-', 2)::bigint), 0) as n
                                        from feed.events where provider_event_id like $1`, [`${code}-%`])).n);
}
const log = (...a) => console.log(new Date().toLocaleTimeString(), ...a);

async function tick() {
  const now = Date.now();

  // Live and due cricket
  const cricket = await all(c, `select e.id, e.title, e.status from feed.events e join catalog.game_types t on t.id = e.game_type_id
                                 where t.code = 'cricket' and (e.status = 'live' or (e.status = 'scheduled' and e.start_at <= now()))`);
  for (const ev of cricket) {
    if ((nextStep.get(ev.id) ?? 0) > now) continue;
    const res = await cricketStep(c, ev.id, now, r);
    if (res.started) log(`started ${ev.title}`);
    if (res.overEnd) {
      const n = await randomBets(c, ctx, ev.id, now, r, r.int(0, 3));
      const inn = await one(c, 'select innings_no, runs, wickets, balls from feed.innings where event_id = $1 order by innings_no desc limit 1', [ev.id]);
      log(`${ev.title}: inns ${inn.innings_no} ${inn.runs}/${inn.wickets} after ${Math.floor(inn.balls / 6)} overs, ${n} bets`);
    }
    if (res.inningsBreak) log(`${ev.title}: innings break`);
    if (res.done) { nextStep.delete(ev.id); log(`${ev.title}: finished`); }
    else nextStep.set(ev.id, now + (res.nextMs - now) / SPEED);
  }

  // Football: kick off, then settle 110 minutes later (scaled)
  await c.query(`update feed.events e set status = 'live', updated_at = now() from catalog.game_types t
                  where t.id = e.game_type_id and t.code = 'football' and e.status = 'scheduled' and e.start_at <= now()`);
  for (const ev of await all(c, `select e.* from feed.events e join catalog.game_types t on t.id = e.game_type_id
                                  where t.code = 'football' and e.status = 'live' and e.start_at + $1::interval <= now()`, [`${110 / SPEED} minutes`])) {
    await settleFootballMatch(c, ev, now, r);
    log(`${ev.title}: full time`);
  }

  // Casino rounds: settle the due ones, then open new ones
  while (pending.length && pending[0].at <= now) {
    const { ev, code } = pending.shift();
    await settleCasinoRound(c, ev, code, now, r);
  }
  if (now - lastRound >= ROUND_EVERY) {
    lastRound = now;
    for (const code of ['roulette', 'teen_patti']) {
      const ev = await createCasinoRound(c, cat, code, ++roundNo[code], now);
      const n = await randomBets(c, ctx, ev.id, now, r, r.int(1, 5));
      pending.push({ at: now + Math.max(5 * SEC, 20 * SEC / SPEED), ev, code });
      log(`${ev.title}: ${n} bets`);
    }
  }

  // Pre-match bets on upcoming fixtures
  if (r.chance(0.08 * SPEED)) {
    const up = await one(c, `select id from feed.events where status = 'scheduled' and game_type_id in
                              (select id from catalog.game_types where code in ('cricket', 'football')) order by random() limit 1`);
    if (up) await randomBets(c, ctx, up.id, now, r, 1, { kinds: ['match_odds'] });
  }

  // Keep at least 4 upcoming cricket matches
  const { n } = await one(c, `select count(*)::int as n from feed.events e join catalog.game_types t on t.id = e.game_type_id
                               where t.code = 'cricket' and e.status = 'scheduled'`);
  if (n < 4) {
    const g = r.pick(GAMES.filter((x) => x.type === 'cricket'));
    const last = await one(c, 'select max(start_at) as m from feed.events where game_id = $1', [cat.byCode[g.code].id]);
    const start = Math.max(new Date(last.m ?? now).getTime() + 6 * HOUR, now + HOUR);
    const a = r.pick(g.teams); let b = r.pick(g.teams); while (b === a) b = r.pick(g.teams);
    await createCricketMatch(c, cat, g, a, b, start, now, r);
    log(`scheduled ${a} v ${b} (${g.name})`);
  }

  if (now - lastTopUp > 10 * MIN / SPEED) { lastTopUp = now; await topUps(c, now, r, { chance: 0.5 }); }
  if (now - lastPlayers > 5 * MIN) { lastPlayers = now; ctx.players = await loadPlayers(c, r); }
}

log(`simulator running at ${SPEED}x. Ctrl+C to stop.`);
let busy = false;
const timer = setInterval(async () => {
  if (busy) return;
  busy = true;
  try { await tick(); } catch (e) { console.error(e); } finally { busy = false; }
}, TICK);
process.on('SIGINT', async () => { clearInterval(timer); await c.end(); process.exit(0); });
