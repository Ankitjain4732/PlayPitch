import { z } from 'zod';
import { login } from '@/lib/auth';
import { body, json, publicRoute } from '@/lib/http';

export const POST = publicRoute(async (req) => {
  const { email, password } = await body(req, z.object({ email: z.string().trim().email().max(200), password: z.string().min(1).max(200) }));
  const r = await login(email, password);
  if (!r.ok) return json({ error: r.error }, r.status);
  return json({ role: r.role, needs_2fa: r.needs2fa, must_change_password: r.mustChangePassword, redirect: r.redirect });
});
