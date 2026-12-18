import { HttpError, json, playerRoute, uuidParam } from '@/lib/http';
import { eventDetail } from '@/lib/player';

export const GET = playerRoute<{ eventId: string }>(async (_req, { ctx, params }) => {
  const d = await eventDetail(ctx, uuidParam(params.eventId));
  if (!d.event || !d.bets.length) throw new HttpError(404, 'No bets on that event.');
  return json(d);
});
