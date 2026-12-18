import { getPlayer, playerLedger } from '@/lib/admin';
import { json, staffRoute, uuidParam } from '@/lib/http';

export const GET = staffRoute<{ id: string }>(async (_req, { ctx, params }) => {
  const p = await getPlayer(ctx, uuidParam(params.id));
  return json({ rows: await playerLedger(ctx, p.id, 200) });
});
