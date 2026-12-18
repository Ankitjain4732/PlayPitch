// Site admin reads and writes. Every call runs as the signed-in staff member, so Row-Level Security limits a manager
// to their own players, and credit moves go through core.web_staff_transfer, which checks role, org and balances.
import { randomBytes } from 'node:crypto';
import type pg from 'pg';
import { audit, type Staff } from './auth';
import { cone, cq, withCtx, type Ctx } from './db';
import { HttpError } from './http';
import { hashPassword } from './password';

export const PAGE = 50;
export const tempPassword = () => `${randomBytes(6).toString('base64url')}7a`;

// ---------- dashboard ----------
export async function dashboard(ctx: Ctx, s: Staff) {
  return cone(ctx, `
    select
      (select balance from core.wallets where ${s.role === 'manager' ? `owner_type = 'staff' and owner_id = $1` : `owner_type = 'org' and $1::uuid is not null`}) as wallet,
      (select coalesce(sum(w.balance), 0) from core.wallets w join core.players p on p.id = w.owner_id
        where w.owner_type = 'player' and p.status = 'active')::bigint as held_by_players,
      (select count(*) from core.players where status = 'active')::int as active_players,
      (select count(*) from core.players where status = 'active' and last_login_at > now() - interval '1 day')::int as seen_today,
      (select count(*) from bets.bets where placed_at >= date_trunc('day', now()))::int as bets_today,
      (select coalesce(sum(stake), 0) from bets.bets where placed_at >= date_trunc('day', now()))::bigint as staked_today,
      (select coalesce(sum(stake) - sum(payout), 0) from bets.bets where placed_at >= date_trunc('day', now()) and status <> 'open')::bigint as net_today`,
    [s.id]);
}

// ---------- players ----------
export async function listPlayers(ctx: Ctx, search: string, page: number, status: string | null) {
  const like = `%${search.replace(/[\\%_]/g, (m) => '\\' + m)}%`;
  const rows = await cq(ctx, `
    select p.id, p.username::text, p.display_name, p.email::text, p.status, p.credits, p.last_login_at, p.created_at,
           p.manager_id, m.name as manager_name, count(*) over ()::int as total
      from core.player_list p left join core.staff m on m.id = p.manager_id
     where p.status <> 'deleted' and ($4::text is null or p.status::text = $4)
       and ($1 = '' or p.username::text ilike $2 or p.email::text ilike $2 or p.display_name ilike $2)
     order by p.created_at desc limit ${PAGE} offset $3`, [search, like, (page - 1) * PAGE, status]);
  return { rows, total: rows[0]?.total ?? 0 };
}

export async function getPlayer(ctx: Ctx, id: string) {
  const p = await cone(ctx, `
    select p.id, p.username::text, p.email::text, p.display_name, p.phone, p.avatar_url, p.status, p.notes, p.manager_id,
           p.must_change_password, p.last_login_at, p.created_at, p.locked_until, w.balance as credits, m.name as manager_name,
           c.name as created_by_name
      from core.players p join core.wallets w on w.owner_type = 'player' and w.owner_id = p.id
      left join core.staff m on m.id = p.manager_id left join core.staff c on c.id = p.created_by
     where p.id = $1 and p.status <> 'deleted'`, [id]);
  if (!p) throw new HttpError(404, 'Player not found.');
  return p;
}

/** Last credit and debit rows for the edit page (staff moves only, not game rows). */
export async function playerCreditRows(ctx: Ctx, id: string, limit = 10) {
  return cq(ctx, `
    select l.id, l.created_at, l.entry_type, l.amount, l.balance_after, l.description, coalesce(s.name, 'SU') as by_name
      from core.ledger_entries l
      join core.wallets w on w.id = l.wallet_id and w.owner_type = 'player' and w.owner_id = $1
      left join core.transfers t on t.id = l.transfer_id
      left join core.staff s on s.id = t.actor_id
     where l.entry_type in ('credits_added', 'credits_taken_back', 'credits_returned', 'account_closed')
     order by l.created_at desc, l.id desc limit $2`, [id, limit]);
}

export async function playerLedger(ctx: Ctx, id: string, limit = 100) {
  return cq(ctx, `select created_at, entry_type, amount, balance_after, description, game_type, game, event
                    from core.player_ledger where player_id = $1 order by created_at desc limit $2`, [id, limit]);
}

export async function playerBets(ctx: Ctx, id: string, limit = 50) {
  return cq(ctx, `select b.id, b.placed_at, b.side, b.line, b.odds, b.stake, b.status, b.payout, e.title as event, m.name as market, g.name as game
                    from bets.bets b join feed.events e on e.id = b.event_id join feed.markets m on m.id = b.market_id
                    join catalog.games g on g.id = b.game_id
                   where b.player_id = $1 order by b.placed_at desc limit $2`, [id, limit]);
}

export async function playerGameSummary(ctx: Ctx, id: string) {
  return cq(ctx, `select game_type, game, count(*)::int as events, sum(bets_count)::int as bets, sum(staked)::bigint as staked,
                         sum(returned)::bigint as returned, sum(net)::bigint as net
                    from bets.player_game_summary where player_id = $1 group by game_type, game order by game_type, game`, [id]);
}

export async function managers(ctx: Ctx) {
  return cq(ctx, `select id, name, email::text from core.staff where role = 'manager' and status = 'active' order by name`);
}

export type NewPlayer = { username: string; email: string; display_name: string; phone?: string | null; password: string;
  opening_credits?: number; manager_id?: string | null; idempotency_key: string };

export async function createPlayer(ctx: Ctx, s: Staff, input: NewPlayer) {
  const hash = await hashPassword(input.password);
  const id = await withCtx(ctx, async (c) => {
    const { rows: [p] } = await c.query(
      `insert into core.players (created_by, org_id, manager_id, username, email, password_hash, display_name, phone, must_change_password, password_set_by)
       values ($1, $2, $3, $4, lower($5), $6, $7, $8, true, $1) returning id`,
      [s.id, s.org_id, s.role === 'manager' ? s.id : input.manager_id ?? null, input.username, input.email, hash, input.display_name, input.phone ?? null]);
    if (input.opening_credits && input.opening_credits > 0) {
      await c.query(`select core.web_staff_transfer('player', $1, 'add', $2, $3, 'Opening credits')`,
        [p.id, input.opening_credits, `open:${input.idempotency_key}`]);
    }
    await auditIn(c, ctx, 'player_created', 'player', p.id, { username: input.username, opening: input.opening_credits ?? 0 });
    return p.id as string;
  });
  return { id };
}

export async function updatePlayer(ctx: Ctx, s: Staff, id: string, input: Partial<{
  username: string; email: string; display_name: string; phone: string | null; status: 'active' | 'suspended'; manager_id: string | null; notes: string | null;
}>) {
  await getPlayer(ctx, id);
  if (s.role === 'manager' && input.manager_id !== undefined) delete input.manager_id;
  const cols = Object.entries(input).filter(([, v]) => v !== undefined);
  if (!cols.length) return getPlayer(ctx, id);
  await withCtx(ctx, async (c) => {
    const sets = cols.map(([k], n) => `${k} = ${k === 'email' ? `lower($${n + 2})` : `$${n + 2}`}`).join(', ');
    const r = await c.query(`update core.players set ${sets}, updated_at = now() where id = $1`, [id, ...cols.map(([, v]) => v)]);
    if (!r.rowCount) throw new HttpError(404, 'Player not found.');
    if (input.status === 'suspended') await c.query(`update core.auth_sessions set revoked_at = now() where subject_type = 'player' and subject_id = $1 and revoked_at is null`, [id]);
    await auditIn(c, ctx, 'player_updated', 'player', id, { fields: cols.map(([k]) => k) });
  });
  return getPlayer(ctx, id);
}

/** Staff-set temporary password: the player must change it at next sign-in. Shown once. */
export async function setPlayerPassword(ctx: Ctx, s: Staff, id: string) {
  await getPlayer(ctx, id);
  const temp = tempPassword();
  const hash = await hashPassword(temp);
  await withCtx(ctx, async (c) => {
    await c.query(`update core.players set password_hash = $2, must_change_password = true, password_set_by = $3, failed_logins = 0,
                     locked_until = null, updated_at = now() where id = $1`, [id, hash, s.id]);
    await c.query(`update core.auth_sessions set revoked_at = now() where subject_type = 'player' and subject_id = $1 and revoked_at is null`, [id]);
    await auditIn(c, ctx, 'password_set', 'player', id);
  });
  return { temp_password: temp };
}

export async function movePlayerCredits(ctx: Ctx, id: string, direction: 'add' | 'remove', amount: number, note: string | null, key: string) {
  await withCtx(ctx, (c) => c.query(`select core.web_staff_transfer('player', $1, $2, $3, $4, $5)`,
    [id, direction, amount, `staff:${ctx.actorId}:${key}`, note]));
  const p = await getPlayer(ctx, id);
  return { credits: p.credits, rows: await playerCreditRows(ctx, id) };
}

export async function deletePlayer(ctx: Ctx, s: Staff, id: string) {
  await getPlayer(ctx, id);
  const r = await cone(ctx, `select core.close_player($1, $2) as returned`, [id, s.id]);
  return { returned: Number(r?.returned ?? 0) };
}

// ---------- staff ----------
export async function listStaff(ctx: Ctx, s: Staff) {
  return cq(ctx, `select st.id, st.role, st.name, st.email::text, st.phone, st.status, st.totp_enabled, st.must_change_password, st.last_login_at,
                         st.locked_until, p.name as created_by_name, w.balance as float,
                         (select count(*) from core.players pl where pl.manager_id = st.id and pl.status <> 'deleted')::int as players
                    from core.staff st left join core.staff p on p.id = st.parent_id
                    left join core.wallets w on w.owner_type = 'staff' and w.owner_id = st.id
                   where st.role <> 'owner' and ($1 = 'owner' or st.role = 'manager')
                   order by st.role, st.name`, [s.role]);
}

export async function getStaff(ctx: Ctx, s: Staff, id: string) {
  const r = (await listStaff(ctx, s)).find((x) => x.id === id);
  if (!r) throw new HttpError(404, 'Staff member not found.');
  return r;
}

export async function createStaff(ctx: Ctx, s: Staff, input: { role: 'admin' | 'manager'; name: string; email: string; phone?: string | null }) {
  if (input.role === 'admin' && s.role !== 'owner') throw new HttpError(403, 'Only the owner can add admins.');
  const temp = tempPassword();
  const hash = await hashPassword(temp);
  const id = await withCtx(ctx, async (c) => {
    const { rows: [r] } = await c.query(
      `insert into core.staff (org_id, role, parent_id, email, password_hash, name, phone, must_change_password, password_set_by)
       values ($1, $2, $3, lower($4), $5, $6, $7, true, $3) returning id`,
      [s.org_id, input.role, s.id, input.email, hash, input.name, input.phone ?? null]);
    await auditIn(c, ctx, 'staff_created', 'staff', r.id, { role: input.role, email: input.email.toLowerCase() });
    return r.id as string;
  });
  return { id, email: input.email.toLowerCase(), temp_password: temp };
}

export async function updateStaff(ctx: Ctx, s: Staff, id: string, input: { name?: string; phone?: string | null; status?: 'active' | 'suspended';
  reset_password?: boolean; unlock?: boolean }) {
  const target = await getStaff(ctx, s, id);
  if (target.role === 'admin' && s.role !== 'owner') throw new HttpError(403, 'Only the owner can change an admin.');
  let temp: string | null = null;
  const hash = input.reset_password ? await hashPassword((temp = tempPassword())) : null;
  await withCtx(ctx, async (c) => {
    if (input.name !== undefined || input.phone !== undefined || input.status !== undefined) {
      await c.query(`update core.staff set name = coalesce($2, name), phone = case when $5 then $3 else phone end, status = coalesce($4, status),
                       updated_at = now() where id = $1`, [id, input.name ?? null, input.phone ?? null, input.status ?? null, input.phone !== undefined]);
    }
    if (input.status === 'suspended' || hash) {
      await c.query(`update core.auth_sessions set revoked_at = now() where subject_type = 'staff' and subject_id = $1 and revoked_at is null`, [id]);
    }
    if (hash) await c.query(`update core.staff set password_hash = $2, must_change_password = true, password_set_by = $3, failed_logins = 0,
                                 locked_until = null, updated_at = now() where id = $1`, [id, hash, s.id]);
    if (input.unlock) await c.query(`update core.staff set failed_logins = 0, locked_until = null where id = $1`, [id]);
    await auditIn(c, ctx, 'staff_updated', 'staff', id, { ...input, reset_password: !!hash });
  });
  return { id, temp_password: temp };
}

export async function moveFloat(ctx: Ctx, managerId: string, direction: 'add' | 'remove', amount: number, note: string | null, key: string) {
  await withCtx(ctx, (c) => c.query(`select core.web_staff_transfer('manager', $1, $2, $3, $4, $5)`,
    [managerId, direction, amount, `float:${ctx.actorId}:${key}`, note]));
}

// ---------- wallet, reports, audit ----------
export async function orgWallet(ctx: Ctx, cursor: number | null) {
  const w = await cone(ctx, `select id, balance from core.wallets where owner_type = 'org'`);
  const rows = await cq(ctx, `
    select l.id, l.created_at, l.entry_type, l.amount, l.balance_after, l.description, t.kind, t.su_ledger_id,
           coalesce(st.name, case when t.actor_type = 'su' then 'SU' else t.actor_type end) as by_name,
           coalesce(p.display_name, ms.name) as counterparty
      from core.ledger_entries l join core.transfers t on t.id = l.transfer_id
      left join core.staff st on st.id = t.actor_id
      left join core.wallets ow on ow.id = case when l.amount > 0 then t.from_wallet else t.to_wallet end
      left join core.players p on ow.owner_type = 'player' and p.id = ow.owner_id
      left join core.staff ms on ow.owner_type = 'staff' and ms.id = ow.owner_id
     where l.wallet_id = $1 and ($2::bigint is null or l.id < $2)
     order by l.id desc limit 50`, [w?.id, cursor]);
  const totals = await cone(ctx, `select
      coalesce(sum(amount) filter (where kind = 'su_credit'), 0)::bigint as from_su,
      coalesce(sum(amount) filter (where kind = 'su_debit'), 0)::bigint as to_su
    from core.transfers where kind in ('su_credit', 'su_debit')`);
  return { balance: Number(w?.balance ?? 0), rows, totals };
}

export async function reports(ctx: Ctx, from: string, to: string) {
  const range = [from, to];
  const byDay = await cq(ctx, `
    with d as (select generate_series($1::date, $2::date, '1 day')::date as day),
    b as (select date_trunc('day', placed_at)::date as day, count(*) as bets, sum(stake) as staked,
                 sum(payout) filter (where status <> 'open') as paid, sum(stake) filter (where status <> 'open') as settled_stake
            from bets.bets where placed_at >= $1::date and placed_at < $2::date + 1 group by 1),
    c as (select date_trunc('day', l.created_at)::date as day,
                 sum(l.amount) filter (where l.entry_type = 'credits_added') as given,
                 -sum(l.amount) filter (where l.entry_type in ('credits_taken_back')) as taken
            from core.ledger_entries l join core.wallets w on w.id = l.wallet_id and w.owner_type = 'player'
           where l.created_at >= $1::date and l.created_at < $2::date + 1 group by 1)
    select d.day, coalesce(b.bets, 0)::int as bets, coalesce(b.staked, 0)::bigint as staked, coalesce(b.paid, 0)::bigint as paid,
           (coalesce(b.settled_stake, 0) - coalesce(b.paid, 0))::bigint as net, coalesce(c.given, 0)::bigint as given, coalesce(c.taken, 0)::bigint as taken
      from d left join b using (day) left join c using (day) order by d.day desc`, range);
  const byGame = await cq(ctx, `
    select gt.name as game_type, g.name as game, count(*)::int as bets, sum(b.stake)::bigint as staked,
           coalesce(sum(b.payout), 0)::bigint as paid, (sum(b.stake) filter (where b.status <> 'open') - coalesce(sum(b.payout), 0))::bigint as net
      from bets.bets b join catalog.games g on g.id = b.game_id join catalog.game_types gt on gt.id = b.game_type_id
     where b.placed_at >= $1::date and b.placed_at < $2::date + 1 group by gt.name, g.name, gt.sort_order, g.sort_order
     order by gt.sort_order, g.sort_order`, range);
  const byPlayer = await cq(ctx, `
    select p.id, p.username::text, p.display_name, count(*)::int as bets, sum(b.stake)::bigint as staked, coalesce(sum(b.payout), 0)::bigint as paid,
           (sum(b.stake) filter (where b.status <> 'open') - coalesce(sum(b.payout), 0))::bigint as net
      from bets.bets b join core.players p on p.id = b.player_id
     where b.placed_at >= $1::date and b.placed_at < $2::date + 1 group by p.id order by staked desc limit 50`, range);
  return { byDay, byGame, byPlayer };
}

export async function auditLog(ctx: Ctx, cursor: number | null) {
  return cq(ctx, `select a.id, a.created_at, a.actor_type, a.action, a.target_type, a.target_id, a.details, host(a.ip) as ip,
                         coalesce(s.name, p.display_name) as actor_name
                    from core.audit_log a left join core.staff s on a.actor_type = 'staff' and s.id = a.actor_id
                    left join core.players p on a.actor_type = 'player' and p.id = a.actor_id
                   where $1::bigint is null or a.id < $1 order by a.id desc limit 50`, [cursor]);
}

// ---------- settings (owner) ----------
export async function settings(ctx: Ctx) {
  const s = await cone(ctx, `select site_name, logo_url, credit_label, min_stake, max_stake, managers_can_credit, manager_float_enabled from core.org_settings`);
  const games = await cq(ctx, `
    select g.id, g.name, gt.name as game_type, coalesce(og.enabled, true) as enabled, og.min_stake, og.max_stake
      from catalog.games g join catalog.game_types gt on gt.id = g.game_type_id
      left join catalog.org_games og on og.game_id = g.id
     where g.status = 'active' and gt.status = 'active' order by gt.sort_order, g.sort_order`);
  return { settings: s, games };
}

export async function saveSettings(ctx: Ctx, input: { site_name: string; logo_url: string | null; credit_label: string; min_stake: number;
  max_stake: number; managers_can_credit: boolean; manager_float_enabled: boolean;
  games: { id: string; enabled: boolean; min_stake: number | null; max_stake: number | null }[] }) {
  if (input.max_stake < input.min_stake) throw new HttpError(400, 'Max stake must be at least the min stake.');
  await withCtx(ctx, async (c) => {
    await c.query(`update core.org_settings set site_name = $1, logo_url = $2, credit_label = $3, min_stake = $4, max_stake = $5,
                     managers_can_credit = $6, manager_float_enabled = $7, updated_at = now()`,
      [input.site_name, input.logo_url, input.credit_label, input.min_stake, input.max_stake, input.managers_can_credit, input.manager_float_enabled]);
    for (const g of input.games) {
      await c.query(`insert into catalog.org_games (org_id, game_id, enabled, min_stake, max_stake) values ($1, $2, $3, $4, $5)
                     on conflict (org_id, game_id) do update set enabled = excluded.enabled, min_stake = excluded.min_stake, max_stake = excluded.max_stake`,
        [ctx.orgId, g.id, g.enabled, g.min_stake, g.max_stake]);
    }
    await auditIn(c, ctx, 'settings_saved', 'org', ctx.orgId, {});
  });
}

async function auditIn(c: pg.PoolClient, ctx: Ctx, action: string, targetType: string, targetId: string, details: object = {}) {
  await c.query(`insert into core.audit_log (org_id, actor_type, actor_id, action, target_type, target_id, details) values ($1, 'staff', $2, $3, $4, $5, $6)`,
    [ctx.orgId, ctx.actorId, action, targetType, targetId, JSON.stringify(details)]);
}
// Re-exported for player routes that write audit rows inside their own transaction.
export { auditIn as auditStaffIn, audit };

// Report date range from the query string: defaults to the last 14 days, at most 92.
const DATE = /^\d{4}-\d{2}-\d{2}$/;
export function reportRange(p: URLSearchParams) {
  const today = new Date().toISOString().slice(0, 10);
  const from = p.get('from') || new Date(Date.now() - 13 * 86400e3).toISOString().slice(0, 10);
  const to = p.get('to') || today;
  if (!DATE.test(from) || !DATE.test(to)) throw new HttpError(400, 'Dates are YYYY-MM-DD.');
  if ((Date.parse(to) - Date.parse(from)) / 86400e3 > 92) throw new HttpError(400, 'Pick at most 92 days.');
  if (Date.parse(to) < Date.parse(from)) throw new HttpError(400, 'The end date is before the start date.');
  return { from, to };
}
