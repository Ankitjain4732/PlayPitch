// Shared sample-data engine: cricket ball simulation, market lines, random bets, credit top-ups.
// Used by seed-sample.js (on a virtual clock, 30 days back) and simulate.js (on the real clock).
import { randomUUID } from 'node:crypto';

// ---------- random ----------
export function makeRng(seed = 42) {
  let a = seed >>> 0;
  const next = () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
  return {
    next,
    int: (lo, hi) => lo + Math.floor(next() * (hi - lo + 1)),
    pick: (arr) => arr[Math.floor(next() * arr.length)],
    chance: (p) => next() < p,
    weighted: (pairs) => {
      const total = pairs.reduce((s, [, w]) => s + w, 0);
      let x = next() * total;
      for (const [v, w] of pairs) { if ((x -= w) < 0) return v; }
      return pairs[pairs.length - 1][0];
    },
  };
}

export const SEC = 1000;
export const MIN = 60 * SEC;
export const HOUR = 60 * MIN;
export const DAY = 24 * HOUR;

// ---------- catalog ----------
export const GAME_TYPES = [
  { code: 'cricket', name: 'Cricket', icon: 'cricket', sort: 1 },
  { code: 'football', name: 'Football', icon: 'football', sort: 2 },
  { code: 'casino', name: 'Casino', icon: 'casino', sort: 3 },
];
export const GAMES = [
  { type: 'cricket', code: 't20_men', name: 'T20 Men', engine: 'sports_feed', sort: 1,
    teams: ['India', 'Australia', 'England', 'South Africa', 'New Zealand', 'Pakistan', 'Sri Lanka', 'West Indies'] },
  { type: 'cricket', code: 't20_women', name: 'T20 Women', engine: 'sports_feed', sort: 2,
    teams: ['India Women', 'Australia Women', 'England Women', 'South Africa Women', 'New Zealand Women', 'Sri Lanka Women'] },
  { type: 'cricket', code: 'bbl', name: 'Big Bash League', engine: 'sports_feed', sort: 3,
    teams: ['Sydney Sixers', 'Perth Scorchers', 'Brisbane Heat', 'Adelaide Strikers', 'Melbourne Stars', 'Melbourne Renegades', 'Hobart Hurricanes', 'Sydney Thunder'] },
  { type: 'football', code: 'epl', name: 'Premier League', engine: 'sports_feed', sort: 1,
    teams: ['Arsenal', 'Chelsea', 'Liverpool', 'Manchester City', 'Manchester United', 'Tottenham', 'Newcastle', 'Aston Villa'] },
  { type: 'football', code: 'isl', name: 'Indian Super League', engine: 'sports_feed', sort: 2,
    teams: ['Mumbai City', 'Mohun Bagan', 'East Bengal', 'Bengaluru FC', 'Kerala Blasters', 'FC Goa', 'Chennaiyin', 'Odisha FC'] },
  { type: 'casino', code: 'roulette', name: 'Roulette', engine: 'casino_rng', sort: 1 },
  { type: 'casino', code: 'teen_patti', name: 'Teen Patti', engine: 'casino_rng', sort: 2 },
];
const VENUES = ['Wankhede Stadium', 'MCG', 'SCG', 'Lord\'s', 'Eden Gardens', 'Gabba', 'Adelaide Oval', 'Perth Stadium', 'Newlands', 'Eden Park'];

// ---------- db helpers ----------
export const one = async (c, sql, params) => (await c.query(sql, params)).rows[0];
export const all = async (c, sql, params) => (await c.query(sql, params)).rows;
const ts = (ms) => new Date(ms).toISOString();

export async function loadCatalog(c) {
  const games = await all(c, `select g.*, t.code as type_code from catalog.games g join catalog.game_types t on t.id = g.game_type_id`);
  const byCode = Object.fromEntries(games.map((g) => [g.code, g]));
  const enabled = await all(c, 'select org_id, game_id from catalog.org_games where enabled');
  const enabledSet = new Set(enabled.map((e) => `${e.org_id}:${e.game_id}`));
  return { byCode, isEnabled: (org, game) => enabledSet.has(`${org}:${game}`) };
}

export async function loadPlayers(c, r) {
  const rows = await all(c, `select p.id, p.org_id, p.manager_id, p.username from core.players p where p.status = 'active'`);
  // Each player gets a stable activity level from their id, so the simulator matches the seed.
  return rows.map((p) => ({ ...p, activity: 0.15 + (parseInt(p.id.slice(0, 6), 16) % 80) / 100 }));
}

// ---------- event creation ----------
export async function createCricketMatch(c, cat, game, teamA, teamB, startMs, createdMs, r) {
  const g = cat.byCode[game.code];
  const title = `${teamA} v ${teamB}`;
  const ev = await one(c, `insert into feed.events (game_type_id, game_id, provider_event_id, title, team_a, team_b, venue, start_at, updated_at)
     values ($1, $2, $3, $4, $5, $6, $7, $8, $9) returning *`,
    [g.game_type_id, g.id, `${game.code}-${startMs}`, title, teamA, teamB, r.pick(VENUES), ts(startMs), ts(createdMs)]);
  const pA = 0.35 + r.next() * 0.3;
  await addMarket(c, ev, 'match_odds', 'Match winner', { selections: oddsFor([[teamA, pA], [teamB, 1 - pA]]) }, 'open', createdMs);
  const sessions = [['6 over runs (1st inn)', 46], ['10 over runs (1st inn)', 76], ['20 over runs (1st inn)', 158], ['6 over runs (2nd inn)', 46]];
  for (const [name, line] of sessions) await addMarket(c, ev, 'session', name, { line }, 'suspended', createdMs);
  await addMarket(c, ev, 'fancy', '1st wicket runs (1st inn)', { line: 24 }, 'suspended', createdMs);
  return ev;
}

export async function createFootballMatch(c, cat, game, home, away, startMs, createdMs, r) {
  const g = cat.byCode[game.code];
  const ev = await one(c, `insert into feed.events (game_type_id, game_id, provider_event_id, title, team_a, team_b, start_at, updated_at)
     values ($1, $2, $3, $4, $5, $6, $7, $8) returning *`,
    [g.game_type_id, g.id, `${game.code}-${startMs}`, `${home} v ${away}`, home, away, ts(startMs), ts(createdMs)]);
  const ph = 0.3 + r.next() * 0.25, pd = 0.24;
  await addMarket(c, ev, 'match_odds', 'Full time result', { selections: oddsFor([[home, ph], ['Draw', pd], [away, 1 - ph - pd]]) }, 'open', createdMs);
  return ev;
}

export async function createCasinoRound(c, cat, code, roundNo, atMs) {
  const g = cat.byCode[code];
  const ev = await one(c, `insert into feed.events (game_type_id, game_id, provider_event_id, title, start_at, status, updated_at)
     values ($1, $2, $3, $4, $5, 'live', $5) returning *`,
    [g.game_type_id, g.id, `${code}-${roundNo}`, `${g.name} round ${roundNo}`, ts(atMs)]);
  const selections = code === 'roulette'
    ? { Red: 2, Black: 2, Odd: 2, Even: 2, '1-18': 2, '19-36': 2, '1st 12': 3, '2nd 12': 3, '3rd 12': 3 }
    : { 'Player A': 1.95, 'Player B': 1.95 };
  await addMarket(c, ev, 'casino', code === 'roulette' ? 'Outside bets' : 'Winner', { selections }, 'open', atMs);
  return ev;
}

const RED = new Set([1, 3, 5, 7, 9, 12, 14, 16, 18, 19, 21, 23, 25, 27, 30, 32, 34, 36]);
export async function settleCasinoRound(c, ev, code, atMs, r) {
  const m = await one(c, 'select id from feed.markets where event_id = $1', [ev.id]);
  let winners, result;
  if (code === 'roulette') {
    const n = r.int(0, 36);
    winners = [];
    if (n > 0) {
      winners.push(RED.has(n) ? 'Red' : 'Black', n % 2 ? 'Odd' : 'Even', n <= 18 ? '1-18' : '19-36', n <= 12 ? '1st 12' : n <= 24 ? '2nd 12' : '3rd 12');
    }
    result = { number: n, winners };
  } else {
    winners = [r.chance(0.5) ? 'Player A' : 'Player B'];
    result = { winner: winners[0] };
  }
  await c.query('select bets.settle_market($1, null, $2, $3)', [m.id, winners, ts(atMs)]);
  await c.query(`update feed.events set status = 'completed', result = $2, updated_at = $3 where id = $1`, [ev.id, result, ts(atMs)]);
}

export async function settleFootballMatch(c, ev, atMs, r) {
  const m = await one(c, `select * from feed.markets where event_id = $1 and kind = 'match_odds'`, [ev.id]);
  const s = m.selections;
  // Pick the result by the market's own implied probabilities.
  const outcome = r.weighted(Object.entries(s).map(([k, o]) => [k, 1 / Number(o)]));
  let hg = r.int(0, 3), ag = r.int(0, 3);
  if (outcome === 'Draw') ag = hg; else if (outcome === ev.team_a && hg <= ag) hg = ag + 1; else if (outcome === ev.team_b && ag <= hg) ag = hg + 1;
  await c.query('select bets.settle_market($1, null, $2, $3)', [m.id, [outcome], ts(atMs)]);
  await c.query(`update feed.events set status = 'completed', result = $2, updated_at = $3 where id = $1`,
    [ev.id, { score: `${hg}-${ag}`, winner: outcome }, ts(atMs)]);
}

async function addMarket(c, ev, kind, name, { selections = null, line = null }, status, atMs) {
  const m = await one(c, `insert into feed.markets (event_id, game_id, kind, name, selections, no_line, yes_line, no_rate, yes_rate, status, updated_at)
     values ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11) returning *`,
    [ev.id, ev.game_id, kind, name, selections, line, line === null ? null : line + 1, line === null ? null : 100, line === null ? null : 100, status, ts(atMs)]);
  await c.query(`insert into feed.market_versions values ($1, 1, $2, $3, $4, $5, $6, $7, $8)`,
    [m.id, status, selections, m.no_line, m.yes_line, m.no_rate, m.yes_rate, ts(atMs)]);
  return m;
}

function oddsFor(pairs) {
  const o = {};
  for (const [k, p] of pairs) o[k] = Math.min(30, Math.max(1.01, Math.round((0.95 / Math.max(p, 0.03)) * 100) / 100));
  return o;
}

// ---------- cricket ----------
function rollBall(r) {
  const kind = r.weighted([['dot', 34], ['1', 33], ['2', 8], ['3', 1], ['4', 11], ['6', 5], ['wicket', 4.6], ['wide', 3]]);
  if (kind === 'wide') return { runs: 0, extras: 1, extra_type: 'wide', is_wicket: false, legal: false };
  if (kind === 'wicket') return { runs: 0, extras: 0, is_wicket: true, wicket_type: r.pick(['bowled', 'caught', 'caught', 'lbw', 'run out', 'stumped']), legal: true };
  return { runs: kind === 'dot' ? 0 : Number(kind), extras: 0, is_wicket: false, legal: true };
}

const SESSION_TARGET = { '6 over runs (1st inn)': [1, 36], '10 over runs (1st inn)': [1, 60], '20 over runs (1st inn)': [1, 120], '6 over runs (2nd inn)': [2, 36] };
const innTag = (n) => (n === 1 ? '(1st inn)' : '(2nd inn)');

async function settleByName(c, eventId, name, runs, atMs) {
  const m = await one(c, `select id from feed.markets where event_id = $1 and name = $2 and status in ('open', 'suspended')`, [eventId, name]);
  if (m) await c.query('select bets.settle_market($1, $2, null, $3)', [m.id, runs, ts(atMs)]);
}

// Plays one step of a cricket match: the start, one ball, the innings break or the finish.
// Returns { nextMs } for the next step, or { done: true }.
export async function cricketStep(c, eventId, atMs, r) {
  const ev = await one(c, 'select * from feed.events where id = $1', [eventId]);
  if (ev.status === 'scheduled') {
    await c.query(`update feed.events set status = 'live', updated_at = $2 where id = $1`, [ev.id, ts(atMs)]);
    await c.query(`insert into feed.innings (event_id, innings_no, batting_team, updated_at) values ($1, 1, $2, $3)`, [ev.id, ev.team_a, ts(atMs)]);
    for (const m of await all(c, `select id from feed.markets where event_id = $1 and name like '%(1st inn)'`, [ev.id])) {
      await c.query(`select feed.update_market($1, 'open', p_at => $2)`, [m.id, ts(atMs)]);
    }
    return { nextMs: atMs + r.int(40, 55) * SEC, started: true };
  }
  if (ev.status !== 'live') return { done: true };
  let inn = await one(c, 'select * from feed.innings where event_id = $1 order by innings_no desc limit 1', [ev.id]);
  const b = rollBall(r);
  const seq = (await one(c, 'select coalesce(max(provider_seq), 0) + 1 as s from feed.ball_events where event_id = $1', [ev.id])).s;
  const bowling = inn.innings_no === 1 ? ev.team_b : ev.team_a;
  await c.query(`insert into feed.ball_events (event_id, innings_no, over_no, ball_no, provider_seq, batter, bowler, runs, extras, extra_type, is_wicket, wicket_type, received_at)
                 values ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12, $13)`,
    [ev.id, inn.innings_no, Math.floor(inn.balls / 6), (inn.balls % 6) + 1, seq,
      `${inn.batting_team} batter ${Math.min(inn.wickets + 1 + (r.chance(0.5) ? 1 : 0), 11)}`, `${bowling} bowler ${r.int(1, 5)}`,
      b.runs, b.extras, b.extra_type ?? null, b.is_wicket, b.wicket_type ?? null, ts(atMs)]);
  const runs = inn.runs + b.runs + b.extras, wickets = inn.wickets + (b.is_wicket ? 1 : 0), balls = inn.balls + (b.legal ? 1 : 0);
  inn = await one(c, `update feed.innings set runs = $3, wickets = $4, balls = $5, updated_at = $6 where event_id = $1 and innings_no = $2 returning *`,
    [ev.id, inn.innings_no, runs, wickets, balls, ts(atMs)]);

  if (b.is_wicket && wickets === 1 && inn.innings_no === 1) await settleByName(c, ev.id, '1st wicket runs (1st inn)', runs, atMs);
  for (const [name, [n, target]] of Object.entries(SESSION_TARGET)) {
    if (n === inn.innings_no && b.legal && balls === target) await settleByName(c, ev.id, name, runs, atMs);
  }
  const chased = inn.innings_no === 2 && runs >= inn.target;
  if (wickets >= 10 || balls >= 120 || chased) {
    // Settle whatever is still open in this innings at the final score.
    for (const m of await all(c, `select name from feed.markets where event_id = $1 and name like $2 and status in ('open', 'suspended')`,
      [ev.id, `%${innTag(inn.innings_no)}`])) await settleByName(c, ev.id, m.name, runs, atMs);
    if (inn.innings_no === 1) {
      await c.query(`insert into feed.innings (event_id, innings_no, batting_team, target, updated_at) values ($1, 2, $2, $3, $4)`,
        [ev.id, ev.team_b, runs + 1, ts(atMs)]);
      const mo = await one(c, `select id from feed.markets where event_id = $1 and kind = 'match_odds'`, [ev.id]);
      await c.query(`select feed.update_market($1, 'suspended', p_at => $2)`, [mo.id, ts(atMs)]);
      return { nextMs: atMs + 15 * MIN, inningsBreak: true };
    }
    const winner = chased ? ev.team_b : runs === inn.target - 1 ? null : ev.team_a;
    const mo = await one(c, `select id from feed.markets where event_id = $1 and kind = 'match_odds'`, [ev.id]);
    await c.query('select bets.settle_market($1, null, $2, $3)', [mo.id, winner ? [winner] : null, ts(atMs)]);
    const first = await one(c, 'select runs, wickets from feed.innings where event_id = $1 and innings_no = 1', [ev.id]);
    const margin = !winner ? 'Match tied' : chased ? `${winner} won by ${10 - wickets} wickets` : `${winner} won by ${inn.target - 1 - runs} runs`;
    await c.query(`update feed.events set status = 'completed', result = $2, updated_at = $3 where id = $1`,
      [ev.id, { winner, summary: margin, score: { [ev.team_a]: `${first.runs}/${first.wickets}`, [ev.team_b]: `${runs}/${wickets}` } }, ts(atMs)]);
    return { done: true };
  }
  if (inn.innings_no === 2 && inn.balls === 0 && b.legal === false) { /* still first ball */ }
  if (b.legal && balls % 6 === 0) {
    await updateLines(c, ev, inn, atMs, r);
    return { nextMs: atMs + r.int(60, 90) * SEC, overEnd: true };
  }
  return { nextMs: atMs + r.int(35, 55) * SEC };
}

// Moves session lines and match odds after each over. Every change bumps the market version.
async function updateLines(c, ev, inn, atMs, r) {
  if (inn.innings_no === 2 && inn.balls === 6) {
    // The 2nd-innings session opens after the first over of the chase settles in.
    for (const m of await all(c, `select id from feed.markets where event_id = $1 and name like '%(2nd inn)' and status = 'suspended'`, [ev.id])) {
      await c.query(`select feed.update_market($1, 'open', p_at => $2)`, [m.id, ts(atMs)]);
    }
  }
  const rr = (inn.balls ? inn.runs / inn.balls : 1.3) * 0.6 + 1.32 * 0.4;
  for (const m of await all(c, `select * from feed.markets where event_id = $1 and kind in ('session', 'fancy') and status = 'open' and name like $2`,
    [ev.id, `%${innTag(inn.innings_no)}`])) {
    let line;
    if (m.kind === 'fancy') line = inn.runs + Math.max(3, Math.round(16 - inn.balls * 0.2));
    else {
      const target = SESSION_TARGET[m.name][1];
      if (target <= inn.balls) continue;
      line = Math.round(inn.runs + (target - inn.balls) * rr * (1 - inn.wickets * 0.03));
    }
    const [nr, yr] = r.weighted([[[100, 100], 6], [[90, 110], 2], [[110, 90], 2]]);
    await c.query('select feed.update_market($1, $2, null, $3, $4, $5, $6, $7)', [m.id, 'open', line, line + 1, nr, yr, ts(atMs)]);
  }
  const mo = await one(c, `select * from feed.markets where event_id = $1 and kind = 'match_odds'`, [ev.id]);
  let pA;
  if (inn.innings_no === 1) {
    const proj = inn.runs + (120 - inn.balls) * rr * (1 - inn.wickets * 0.04);
    pA = 1 / (1 + Math.exp(-(proj - 160) / 22));
  } else {
    const need = inn.target - inn.runs, left = (120 - inn.balls) * 1.3 * Math.sqrt((10 - inn.wickets) / 10);
    pA = 1 - 1 / (1 + Math.exp(-(left - need) / 14));
  }
  await c.query(`select feed.update_market($1, 'open', $2, p_at => $3)`, [mo.id, oddsFor([[ev.team_a, pA], [ev.team_b, 1 - pA]]), ts(atMs)]);
}

// ---------- bets ----------
const STAKES = [[50, 10], [100, 20], [200, 15], [250, 8], [500, 15], [1000, 10], [2000, 5], [5000, 2]];

// Places up to n random bets on the event's open markets. Session and fancy bets go through bet_requests,
// and a few arrive on an old version, so they are rejected as rate_changed, as in real play.
export async function randomBets(c, ctx, eventId, atMs, r, n, { kinds = null } = {}) {
  const markets = await all(c, `select m.*, e.game_id as eg from feed.markets m join feed.events e on e.id = m.event_id
                                 where m.event_id = $1 and m.status = 'open'`, [eventId]);
  const usable = kinds ? markets.filter((m) => kinds.includes(m.kind)) : markets;
  if (!usable.length) return 0;
  let placed = 0;
  for (let i = 0; i < n; i++) {
    const m = r.pick(usable);
    const eligible = ctx.players.filter((pl) => ctx.cat.isEnabled(pl.org_id, m.game_id));
    if (!eligible.length) continue;
    const p = r.weighted(eligible.map((pl) => [pl, pl.activity]));
    const bal = Number((await one(c, `select balance from core.wallets where owner_type = 'player' and owner_id = $1`, [p.id])).balance);
    let stake = r.weighted(STAKES);
    if (stake > bal) stake = Math.floor(bal / 50) * 50;
    if (stake < 50) continue;
    let side;
    if (m.kind === 'session' || m.kind === 'fancy') side = r.chance(0.5) ? 'yes' : 'no';
    else side = r.weighted(Object.entries(m.selections).map(([k, o]) => [k, 1 / Number(o)]));
    const at = atMs + r.int(0, 20) * SEC;
    const sessionLike = m.kind === 'session' || m.kind === 'fancy';
    if (sessionLike && r.chance(0.07) && Number(m.version) > 1) {
      await c.query(`insert into bets.bet_requests (org_id, player_id, market_id, side, stake, seen_version, seen_line, seen_rate, status, reject_reason, received_at, due_at, decided_at)
                     values ($1, $2, $3, $4, $5, $6, $7, 2.00, 'rejected', $8, $9, $10, $10)`,
        [p.org_id, p.id, m.id, side, stake, Number(m.version) - 1, side === 'yes' ? m.yes_line : m.no_line,
          r.chance(0.7) ? 'rate_changed' : 'suspended', ts(at), ts(at + 3 * SEC)]);
      continue;
    }
    try {
      const { place_bet: betId } = await one(c, 'select bets.place_bet($1, $2, $3, $4, $5, $6, $7)',
        [p.id, m.id, side, stake, m.version, `bet:${randomUUID()}`, ts(at + 3 * SEC)]);
      if (sessionLike) {
        await c.query(`insert into bets.bet_requests (org_id, player_id, market_id, side, stake, seen_version, seen_line, seen_rate, status, received_at, due_at, decided_at, bet_id)
                       values ($1, $2, $3, $4, $5, $6, $7, $8, 'accepted', $9, $10, $10, $11)`,
          [p.org_id, p.id, m.id, side, stake, m.version, side === 'yes' ? m.yes_line : m.no_line,
            1 + (side === 'yes' ? m.yes_rate : m.no_rate) / 100, ts(at), ts(at + 3 * SEC), betId]);
      }
      placed++;
    } catch (e) {
      if (!/stake outside limits|insufficient balance|game not enabled/.test(e.message)) throw e;
    }
  }
  return placed;
}

// ---------- credits ----------
// Players under 200 credits get topped up by their manager (from the manager's float) or by the org owner.
// Managers under 5,000 float get topped up by the owner.
export async function topUps(c, atMs, r, { chance = 0.6 } = {}) {
  const owners = Object.fromEntries((await all(c, `select org_id, id from core.staff where role = 'owner'`)).map((o) => [o.org_id, o.id]));
  const lowFloats = await all(c, `select s.id, s.org_id from core.staff s join core.wallets w on w.owner_type = 'staff' and w.owner_id = s.id
                                   where s.role = 'manager' and w.balance < 5000`);
  for (const m of lowFloats) {
    await safe(c.query('select core.staff_transfer($1, $2, $3, $4, $5, $6, $7, $8)',
      [owners[m.org_id], 'manager', m.id, 'add', r.pick([20000, 30000, 50000]), `float:${randomUUID()}`, 'Float top-up', ts(atMs)]));
  }
  const low = await all(c, `select p.id, p.org_id, p.manager_id from core.players p join core.wallets w on w.owner_type = 'player' and w.owner_id = p.id
                             where p.status = 'active' and w.balance < 200`);
  for (const p of low) {
    if (!r.chance(chance)) continue;
    const by = p.manager_id ?? owners[p.org_id];
    await safe(c.query('select core.staff_transfer($1, $2, $3, $4, $5, $6, $7, $8)',
      [by, 'player', p.id, 'add', r.pick([1000, 2000, 2500, 5000]), `topup:${randomUUID()}`, 'Top-up', ts(atMs + r.int(1, 50) * MIN)]));
  }
}

async function safe(promise) {
  try { return await promise; } catch (e) { if (!/insufficient balance/.test(e.message)) throw e; return null; }
}

// ---------- a tiny priority queue for the virtual clock ----------
export class Queue {
  constructor() { this.h = []; }
  push(at, fn) {
    const h = this.h; h.push({ at, fn }); let i = h.length - 1;
    while (i > 0) { const p = (i - 1) >> 1; if (h[p].at <= h[i].at) break; [h[p], h[i]] = [h[i], h[p]]; i = p; }
  }
  pop() {
    const h = this.h; const top = h[0]; const last = h.pop();
    if (h.length) {
      h[0] = last; let i = 0;
      for (;;) {
        const l = 2 * i + 1, rr = l + 1; let m = i;
        if (l < h.length && h[l].at < h[m].at) m = l;
        if (rr < h.length && h[rr].at < h[m].at) m = rr;
        if (m === i) break; [h[m], h[i]] = [h[i], h[m]]; i = m;
      }
    }
    return top;
  }
  peek() { return this.h[0]; }
  get size() { return this.h.length; }
}
