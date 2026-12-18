import { z } from 'zod';
import { movePlayerCredits } from '@/lib/admin';
import { body, json, staffRoute, uuidParam } from '@/lib/http';
import { Amount, Key, optText } from '@/lib/schemas';

const Move = z.object({ direction: z.enum(['add', 'remove']), amount: Amount, note: optText(200), idempotency_key: Key });

export const POST = staffRoute<{ id: string }>(async (req, { ctx, params }) => {
  const m = await body(req, Move);
  return json(await movePlayerCredits(ctx, uuidParam(params.id), m.direction, m.amount, m.note ?? null, m.idempotency_key));
});
