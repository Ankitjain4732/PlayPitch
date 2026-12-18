import { verify } from '@node-rs/argon2';
import { z } from 'zod';
import { audit } from '@/lib/auth';
import { cone } from '@/lib/db';
import { body, HttpError, json, playerRoute } from '@/lib/http';
import { balance } from '@/lib/player';
import { removeAvatar } from '@/lib/storage';

export const GET = playerRoute(async (_req, { player, ctx, org }) =>
  json({ ...player, credits: await balance(ctx), credit_label: org.credit_label }));

const Patch = z.object({
  display_name: z.string().trim().min(1).max(60).optional(),
  phone: z.string().trim().max(30).regex(/^[0-9+\-() ]*$/, 'digits, spaces and + - ( ) only').transform((v) => v || null).nullable().optional(),
});

export const PATCH = playerRoute(async (req, { player, ctx }) => {
  const input = await body(req, Patch);
  const r = await cone(ctx, `update core.players set display_name = coalesce($2, display_name),
      phone = case when $4 then $3 else phone end, updated_at = now() where id = $1
      returning display_name, phone`, [player.id, input.display_name ?? null, input.phone ?? null, input.phone !== undefined]);
  await audit(ctx, 'profile_updated', 'player', player.id);
  return json(r);
});

// Delete account: password and the word DELETE. Leftover credits go back to the org wallet with a ledger row.
export const DELETE = playerRoute(async (req, { player, ctx }) => {
  const { password, confirm } = await body(req, z.object({ password: z.string().min(1).max(200), confirm: z.string() }));
  if (confirm !== 'DELETE') throw new HttpError(400, 'Type DELETE to confirm.');
  const row = await cone(ctx, `select password_hash from core.players where id = $1`, [player.id]);
  if (!row || !(await verify(row.password_hash, password).catch(() => false))) throw new HttpError(400, 'Your password is not right.');
  const r = await cone(ctx, `select core.close_player($1, null) as returned`, [player.id]);
  await removeAvatar(player.avatar_url);
  return json({ ok: true, returned: Number(r?.returned ?? 0), redirect: '/' });
});
