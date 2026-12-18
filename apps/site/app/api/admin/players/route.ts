import { z } from 'zod';
import { createPlayer, listPlayers } from '@/lib/admin';
import { body, json, staffRoute } from '@/lib/http';
import { passwordProblem } from '@/lib/password';
import { HttpError } from '@/lib/http';
import { Amount, Key, Phone, Username } from '@/lib/schemas';

export const GET = staffRoute(async (req, { ctx }) => {
  const p = new URL(req.url).searchParams;
  const status = p.get('status');
  return json(await listPlayers(ctx, (p.get('q') ?? '').trim().slice(0, 100), Math.max(1, Number(p.get('page')) || 1),
    status === 'active' || status === 'suspended' ? status : null));
});

const Create = z.object({
  username: Username, email: z.string().trim().email().max(200), display_name: z.string().trim().min(1).max(60), phone: Phone,
  password: z.string().min(1).max(200), opening_credits: Amount.or(z.literal(0)).optional(),
  manager_id: z.string().uuid().nullable().optional().or(z.literal('').transform(() => null)), idempotency_key: Key,
});

export const POST = staffRoute(async (req, { ctx, staff }) => {
  const input = await body(req, Create);
  const problem = passwordProblem(input.password);
  if (problem) throw new HttpError(400, `Temporary password: ${problem}`);
  return json(await createPlayer(ctx, staff, input), 201);
});
