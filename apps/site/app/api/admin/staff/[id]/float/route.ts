import { z } from 'zod';
import { getStaff, moveFloat } from '@/lib/admin';
import { body, HttpError, json, staffRoute, uuidParam } from '@/lib/http';
import { Amount, Key, optText } from '@/lib/schemas';

const Move = z.object({ direction: z.enum(['add', 'remove']), amount: Amount, note: optText(200), idempotency_key: Key });
export const POST = staffRoute<{ id: string }>(async (req, { ctx, staff, org, params }) => {
  if (!org.manager_float_enabled) throw new HttpError(409, 'Manager floats are turned off in Settings.');
  const id = uuidParam(params.id);
  const target = await getStaff(ctx, staff, id);
  if (target.role !== 'manager') throw new HttpError(400, 'Only managers have a float.');
  const m = await body(req, Move);
  await moveFloat(ctx, id, m.direction, m.amount, m.note ?? null, m.idempotency_key);
  return json(await getStaff(ctx, staff, id));
}, { roles: ['owner', 'admin'] });
