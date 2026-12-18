import { z } from 'zod';
import { saveSettings, settings } from '@/lib/admin';
import { body, json, staffRoute } from '@/lib/http';

export const GET = staffRoute(async (_req, { ctx }) => json(await settings(ctx)), { roles: ['owner'] });

const Stake = z.number().int().positive().max(1_000_000_000);
const Save = z.object({
  site_name: z.string().trim().min(1).max(60),
  logo_url: z.string().trim().max(500).refine((v) => v === '' || /^https:\/\/|^\//.test(v), 'https:// or a site path').transform((v) => v || null).nullable(),
  credit_label: z.string().trim().min(1).max(20), min_stake: Stake, max_stake: Stake,
  managers_can_credit: z.boolean(), manager_float_enabled: z.boolean(),
  games: z.array(z.object({ id: z.string().uuid(), enabled: z.boolean(), min_stake: Stake.nullable(), max_stake: Stake.nullable() })).max(500),
});
export const PUT = staffRoute(async (req, { ctx }) => { await saveSettings(ctx, await body(req, Save)); return json(await settings(ctx)); },
  { roles: ['owner'] });
