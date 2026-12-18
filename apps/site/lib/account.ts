// Password changes and staff 2FA, shared by players and staff.
import { verify } from '@node-rs/argon2';
import QRCode from 'qrcode';
import { audit, revokeOtherSessions, type Who } from './auth';
import { cone } from './db';
import { HttpError } from './http';
import { hashPassword, passwordProblem } from './password';
import { encrypt, decrypt } from './secrets';
import { newTotpSecret, otpauthUrl, verifyTotp } from './totp';

const table = (w: Who) => (w.kind === 'staff' ? 'core.staff' : 'core.players');
const subjectId = (w: Who) => (w.kind === 'staff' ? w.staff.id : w.player.id);

export async function changePassword(w: Who, current: string, next: string) {
  const row = await cone(w.ctx, `select password_hash from ${table(w)} where id = $1`, [subjectId(w)]);
  if (!row || !(await verify(row.password_hash, current).catch(() => false))) throw new HttpError(400, 'Your current password is not right.');
  const problem = passwordProblem(next);
  if (problem) throw new HttpError(400, problem);
  if (await verify(row.password_hash, next).catch(() => false)) throw new HttpError(400, 'Pick a new password, not the current one.');
  await cone(w.ctx, `update ${table(w)} set password_hash = $2, must_change_password = false, updated_at = now() where id = $1`,
    [subjectId(w), await hashPassword(next)]);
  await revokeOtherSessions(w.ctx, w.kind, subjectId(w));
  await audit(w.ctx, 'password_changed', w.kind, subjectId(w));
}

export async function totpSetup(w: Who & { kind: 'staff' }) {
  if (w.staff.totp_enabled) throw new HttpError(409, '2FA is already on.');
  const secret = newTotpSecret();
  await cone(w.ctx, `update core.staff set totp_secret = $2, updated_at = now() where id = $1`, [w.staff.id, encrypt(secret)]);
  const url = otpauthUrl(secret, w.staff.email, w.org.site_name);
  return { secret, otpauth_url: url, qr_svg: await QRCode.toString(url, { type: 'svg', margin: 1, width: 200 }) };
}

export async function totpEnable(w: Who & { kind: 'staff' }, code: string) {
  const row = await cone(w.ctx, `select totp_secret, totp_enabled from core.staff where id = $1`, [w.staff.id]);
  if (row?.totp_enabled) throw new HttpError(409, '2FA is already on.');
  if (!row?.totp_secret) throw new HttpError(400, 'Start the setup first.');
  if (!verifyTotp(decrypt(row.totp_secret), code)) throw new HttpError(400, 'That code is not right. Try the newest one.');
  await cone(w.ctx, `update core.staff set totp_enabled = true, updated_at = now() where id = $1`, [w.staff.id]);
  await audit(w.ctx, '2fa_enabled', 'staff', w.staff.id);
}
