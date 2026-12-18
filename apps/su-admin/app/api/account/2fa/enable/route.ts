import { z } from 'zod';
import { audit } from '@/lib/audit';
import { clientIp } from '@/lib/auth';
import { one, q } from '@/lib/db';
import { adminRoute, body, HttpError, json } from '@/lib/http';
import { decrypt } from '@/lib/secrets';
import { verifyTotp } from '@/lib/totp';

export const POST = adminRoute(async (req, { admin }) => {
  const { code } = await body(req, z.object({ code: z.string().trim().regex(/^\d{6}$/, 'six digits') }));
  const row = await one(`select totp_secret, totp_enabled from su.su_admins where id = $1`, [admin.id]);
  if (row?.totp_enabled) throw new HttpError(409, '2FA is already on.');
  if (!row?.totp_secret) throw new HttpError(400, 'Start the setup first.');
  if (!verifyTotp(decrypt(row.totp_secret), code)) throw new HttpError(400, 'That code is not right. Try the newest one.');
  await q(`update su.su_admins set totp_enabled = true, updated_at = now() where id = $1`, [admin.id]);
  await audit(admin.id, '2fa_enabled', 'admin', admin.id, {}, await clientIp());
  return json({ ok: true, redirect: '/' });
}, { allowNo2fa: true });
