// The player's own pages. Every query runs as the player, so Row-Level Security shows only their own rows.
import { cone, cq, type Ctx } from './db';

export const LEDGER_PAGE = 25;
const PLAYER_TYPES = ['credits_added', 'credits_taken_back', 'game_stake', 'game_win', 'game_refund', 'account_closed'] as const;
export const ENTRY_LABEL: Record<string, string> = {
  credits_added: 'Credits added', credits_taken_back: 'Credits returned', credits_returned: 'Credits returned',
  game_stake: 'Game stake', game_win: 'Game win', game_refund: 'Refund', account_closed: 'Account closed',
};

export async function balance(ctx: Ctx): Promise<number> {
  const r = await cone(ctx, `select balance from core.wallets where owner_type = 'player' and owner_id = $1`, [ctx.actorId]);
  return Number(r?.balance ?? 0);
}

export type LedgerFilter = { type?: string; game_type?: string; game?: string; from?: string; to?: string; page?: number };

export async function ledger(ctx: Ctx, f: LedgerFilter) {
  const page = Math.max(1, f.page ?? 1);
  const type = f.type && (PLAYER_TYPES as readonly string[]).includes(f.type) ? f.type : null;
  const rows = await cq(ctx, `
    select created_at, entry_type, amount, balance_after, description, game_type, game, event, bet_id, count(*) over ()::int as total
      from core.player_ledger
     where player_id = $1 and ($2::text is null or entry_type::text = $2 or ($2 = 'credits_taken_back' and entry_type::text = 'credits_returned'))
       and ($3::text is null or game_type = $3) and ($4::text is null or game = $4)
       and ($5::date is null or created_at >= $5::date) and ($6::date is null or created_at < $6::date + 1)
     order by created_at desc limit ${LEDGER_PAGE} offset $7`,
    [ctx.actorId, type, f.game_type || null, f.game || null, f.from || null, f.to || null, (page - 1) * LEDGER_PAGE]);
  return { rows, total: rows[0]?.total ?? 0, page };
}

export async function gameFilters(ctx: Ctx) {
  return cq(ctx, `select distinct gt.name as game_type, g.name as game, gt.sort_order, g.sort_order as gs
                    from bets.bets b join catalog.games g on g.id = b.game_id join catalog.game_types gt on gt.id = b.game_type_id
                   where b.player_id = $1 order by gt.sort_order, gs`, [ctx.actorId]);
}

export async function earnings(ctx: Ctx, f: { game_type?: string; game?: string }) {
  return cq(ctx, `select game_type, game, event_id, event, start_at, bets_count::int, staked::bigint, returned::bigint, net::bigint, open_bets::int
                    from bets.player_game_summary
                   where player_id = $1 and ($2::text is null or game_type = $2) and ($3::text is null or game = $3)
                   order by start_at desc limit 200`, [ctx.actorId, f.game_type || null, f.game || null]);
}

export async function eventDetail(ctx: Ctx, eventId: string) {
  const event = await cone(ctx, `select e.id, e.title, e.start_at, e.status, g.name as game, gt.name as game_type
                                   from feed.events e join catalog.games g on g.id = e.game_id join catalog.game_types gt on gt.id = e.game_type_id
                                  where e.id = $1`, [eventId]);
  const bets = await cq(ctx, `select b.id, b.placed_at, m.name as market, b.side, b.line, b.odds, b.stake, b.status, b.payout, b.potential_return
                                from bets.bets b join feed.markets m on m.id = b.market_id
                               where b.player_id = $1 and b.event_id = $2 order by b.placed_at`, [ctx.actorId, eventId]);
  const rows = await cq(ctx, `select created_at, entry_type, amount, balance_after, description from core.player_ledger
                               where player_id = $1 and bet_id in (select id from bets.bets where player_id = $1 and event_id = $2)
                               order by created_at`, [ctx.actorId, eventId]);
  return { event, bets, rows };
}
