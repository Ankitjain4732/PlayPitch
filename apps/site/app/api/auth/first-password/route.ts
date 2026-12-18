// Signed in with a temporary password: set a new one before anything else.
import { z } from 'zod';
import { currentWho, needs2fa } from '@/lib/auth';
import { changePassword } from '@/lib/account';
import { body, HttpError, json, publicRoute } from '@/lib/http';

export const POST = publicRoute(async (req) => {
  const w = await currentWho();
  if (!w) throw new HttpError(401, 'Sign in first.');
  const { current_password, new_password } = await body(req, z.object({ current_password: z.string().min(1).max(200), new_password: z.string().min(1).max(200) }));
  await changePassword(w, current_password, new_password);
  const redirect = w.kind === 'player' ? '/account' : needs2fa(w.staff) && !w.staff.totp_enabled ? '/admin/account?setup=2fa' : '/admin';
  return json({ ok: true, redirect });
});
