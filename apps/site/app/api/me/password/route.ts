import { z } from 'zod';
import { changePassword } from '@/lib/account';
import { body, json, playerRoute } from '@/lib/http';

export const POST = playerRoute(async (req, { who }) => {
  const { current_password, new_password } = await body(req, z.object({ current_password: z.string().min(1).max(200), new_password: z.string().min(1).max(200) }));
  await changePassword(who, current_password, new_password);
  return json({ ok: true });
}, { allowTemp: true });
