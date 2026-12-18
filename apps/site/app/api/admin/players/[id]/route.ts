import { z } from 'zod';
import { deletePlayer, getPlayer, managers, playerBets, playerCreditRows, playerGameSummary, updatePlayer } from '@/lib/admin';
import { body, json, staffRoute, uuidParam } from '@/lib/http';
import { optText, Phone, Username } from '@/lib/schemas';

type P = { id: string };
export const GET = staffRoute<P>(async (_req, { ctx, params, staff }) => {
  const id = uuidParam(params.id);
  const player = await getPlayer(ctx, id);
  const [rows, bets, games, mgrs] = await Promise.all([playerCreditRows(ctx, id), playerBets(ctx, id, 20), playerGameSummary(ctx, id),
    staff.role === 'manager' ? Promise.resolve([]) : managers(ctx)]);
  return json({ player, credit_rows: rows, bets, games, managers: mgrs });
});

const Patch = z.object({
  username: Username.optional(), email: z.string().trim().email().max(200).optional(), display_name: z.string().trim().min(1).max(60).optional(),
  phone: Phone, status: z.enum(['active', 'suspended']).optional(), notes: optText(2000),
  manager_id: z.string().uuid().nullable().optional().or(z.literal('').transform(() => null)),
});
export const PATCH = staffRoute<P>(async (req, { ctx, staff, params }) =>
  json(await updatePlayer(ctx, staff, uuidParam(params.id), await body(req, Patch))));

export const DELETE = staffRoute<P>(async (_req, { ctx, staff, params }) =>
  json(await deletePlayer(ctx, staff, uuidParam(params.id))), { roles: ['owner', 'admin'] });
