import QRCode from 'qrcode';
import { q } from '@/lib/db';
import { adminRoute, HttpError, json } from '@/lib/http';
import { encrypt } from '@/lib/secrets';
import { newTotpSecret, otpauthUrl } from '@/lib/totp';

// Makes a new secret, stores it encrypted but not yet enabled, and returns the QR code to scan.
export const POST = adminRoute(async (_req, { admin }) => {
  if (admin.totp_enabled) throw new HttpError(409, '2FA is already on. Ask another SU user to reset it if you lost your device.');
  const secret = newTotpSecret();
  await q(`update su.su_admins set totp_secret = $2, updated_at = now() where id = $1`, [admin.id, encrypt(secret)]);
  const url = otpauthUrl(secret, admin.email);
  return json({ secret, otpauth_url: url, qr_svg: await QRCode.toString(url, { type: 'svg', margin: 1, width: 200 }) });
}, { allowNo2fa: true });
