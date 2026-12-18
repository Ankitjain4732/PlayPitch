import { z } from 'zod';
import { totpEnable } from '@/lib/account';
import { body, json, staffRoute } from '@/lib/http';

export const POST = staffRoute(async (req, { who }) => {
  const { code } = await body(req, z.object({ code: z.string().trim().regex(/^\d{6}$/, 'six digits') }));
  await totpEnable(who, code);
  return json({ ok: true, redirect: '/admin' });
}, { allowNo2fa: true });
