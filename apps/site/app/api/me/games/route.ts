import { json, playerRoute } from '@/lib/http';
import { earnings } from '@/lib/player';

export const GET = playerRoute(async (req, { ctx }) => {
  const p = new URL(req.url).searchParams;
  return json({ rows: await earnings(ctx, { game_type: p.get('game_type') ?? undefined, game: p.get('game') ?? undefined }) });
});
