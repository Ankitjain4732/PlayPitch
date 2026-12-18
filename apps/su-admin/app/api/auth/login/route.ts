import { z } from 'zod';
import { passwordLogin } from '@/lib/auth';
import { body, json, publicRoute } from '@/lib/http';

const Login = z.object({ email: z.string().trim().email().max(200), password: z.string().min(1).max(200) });

export const POST = publicRoute(async (req) => {
  const { email, password } = await body(req, Login);
  const r = await passwordLogin(email, password);
  if (!r.ok) return json({ error: r.error }, 401);
  return json({
    needs_2fa: r.needs2fa,
    must_change_password: r.mustChangePassword,
    redirect: r.needs2fa ? '/login?step=2fa' : r.mustChangePassword ? '/change-password' : '/',
  });
});
