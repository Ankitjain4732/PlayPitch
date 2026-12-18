import { z } from 'zod';
import { secondFactor } from '@/lib/auth';
import { body, json, publicRoute } from '@/lib/http';

export const POST = publicRoute(async (req) => {
  const { code } = await body(req, z.object({ code: z.string().trim().regex(/^\d{6}$/, 'six digits') }));
  const r = await secondFactor(code);
  return r.ok ? json({ redirect: r.redirect }) : json({ error: r.error }, 401);
});
