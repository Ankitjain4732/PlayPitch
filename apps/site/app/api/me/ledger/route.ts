import { json, playerRoute } from '@/lib/http';
import { ledger } from '@/lib/player';

const DATE = /^\d{4}-\d{2}-\d{2}$/;
export const GET = playerRoute(async (req, { ctx }) => {
  const p = new URL(req.url).searchParams;
  const d = (k: string) => { const v = p.get(k); return v && DATE.test(v) ? v : undefined; };
  return json(await ledger(ctx, { type: p.get('type') ?? undefined, game_type: p.get('game_type') ?? undefined, game: p.get('game') ?? undefined,
    from: d('from'), to: d('to'), page: Number(p.get('page')) || 1 }));
});
