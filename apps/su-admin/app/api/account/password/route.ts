import { verify } from '@node-rs/argon2';
import { z } from 'zod';
import { audit } from '@/lib/audit';
import { clientIp, hashPassword, passwordProblem, revokeOtherSessions } from '@/lib/auth';
import { one, q } from '@/lib/db';
import { adminRoute, body, HttpError, json } from '@/lib/http';

const Change = z.object({ current_password: z.string().min(1).max(200), new_password: z.string().min(1).max(200) });

export const POST = adminRoute(async (req, { admin }) => {
  const { current_password, new_password } = await body(req, Change);
  const row = await one(`select password_hash from su.su_admins where id = $1`, [admin.id]);
  if (!row || !(await verify(row.password_hash, current_password).catch(() => false))) {
    throw new HttpError(400, 'Your current password is not right.');
  }
  const problem = passwordProblem(new_password);
  if (problem) throw new HttpError(400, problem);
  if (await verify(row.password_hash, new_password).catch(() => false)) throw new HttpError(400, 'Pick a password you have not used here.');
  await q(`update su.su_admins set password_hash = $2, must_change_password = false, updated_at = now() where id = $1`,
    [admin.id, await hashPassword(new_password)]);
  await revokeOtherSessions(admin.id);
  await audit(admin.id, 'password_changed', 'admin', admin.id, {}, await clientIp());
  return json({ ok: true, redirect: admin.totp_enabled ? '/' : '/account?setup=2fa' });
}, { allowTempPassword: true, allowNo2fa: true });
