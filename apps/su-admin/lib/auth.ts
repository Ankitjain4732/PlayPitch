// SU login: argon2id passwords, 5 failures lock for 15 minutes, TOTP second step, 12 hour sessions.
// The cookie holds a random token; the database keeps only its SHA-256.
import { createHash, createHmac, randomBytes, timingSafeEqual } from 'node:crypto';
import { verify } from '@node-rs/argon2';
import { cookies, headers } from 'next/headers';
import { redirect } from 'next/navigation';
import { one, q } from './db';
import { audit } from './audit';
import { decrypt } from './secrets';
import { verifyTotp } from './totp';
import { hashPassword } from './password';

export { hashPassword, passwordProblem } from './password';

export const SESSION_COOKIE = 'su_session';
export const PENDING_COOKIE = 'su_pending_2fa';
const SESSION_HOURS = 12;
const PENDING_SECONDS = 300;
const MAX_FAILS = 5;
const LOCK_MINUTES = 15;

export type Admin = {
  id: string; email: string; name: string; status: string;
  totp_enabled: boolean; must_change_password: boolean;
};

const secure = () => process.env.NODE_ENV === 'production' || process.env.SU_SECURE_COOKIES !== 'false';
const tokenHash = (t: string) => createHash('sha256').update(t).digest();


export async function clientIp(): Promise<string | null> {
  const h = await headers();
  const ip = (h.get('x-forwarded-for') ?? '').split(',')[0].trim() || h.get('x-real-ip') || null;
  return ip && /^[0-9a-fA-F:.]+$/.test(ip) ? ip : null;
}

// ---------- password step ----------
export type LoginResult =
  | { ok: false; error: string }
  | { ok: true; needs2fa: boolean; mustChangePassword: boolean };

const GENERIC = 'Wrong email or password.';

export async function passwordLogin(email: string, password: string): Promise<LoginResult> {
  const ip = await clientIp();
  const a = await one(`select * from su.su_admins where email = $1`, [email]);
  if (!a) {
    await hashPassword(password); // same timing as a real check
    await audit(null, 'login_failed', null, null, { email, reason: 'unknown email' }, ip);
    return { ok: false, error: GENERIC };
  }
  if (a.locked_until && new Date(a.locked_until) > new Date()) {
    await audit(a.id, 'login_failed', 'admin', a.id, { reason: 'locked' }, ip);
    return { ok: false, error: 'Too many attempts. Try again in 15 minutes.' };
  }
  const good = await verify(a.password_hash, password).catch(() => false);
  if (!good || a.status !== 'active') {
    const r = await one<{ failed_logins: number }>(
      `update su.su_admins set failed_logins = failed_logins + 1,
         locked_until = case when failed_logins + 1 >= $2 then now() + make_interval(mins => $3) else locked_until end,
         updated_at = now()
       where id = $1 returning failed_logins`, [a.id, MAX_FAILS, LOCK_MINUTES]);
    await audit(a.id, 'login_failed', 'admin', a.id, { reason: good ? 'suspended' : 'bad password', fails: r?.failed_logins }, ip);
    return { ok: false, error: GENERIC };
  }
  if (a.totp_enabled) {
    await setPendingCookie(a.id);
    return { ok: true, needs2fa: true, mustChangePassword: a.must_change_password };
  }
  await startSession(a.id, ip);
  return { ok: true, needs2fa: false, mustChangePassword: a.must_change_password };
}

// ---------- 2FA step ----------
function pendingSecret(): Buffer {
  const hex = process.env.SU_SESSION_SECRET ?? '';
  if (!/^[0-9a-f]{64}$/i.test(hex)) throw new Error('SU_SESSION_SECRET must be 32 bytes as hex');
  return Buffer.from(hex, 'hex');
}

async function setPendingCookie(adminId: string) {
  const exp = Math.floor(Date.now() / 1000) + PENDING_SECONDS;
  const body = `${adminId}.${exp}`;
  const mac = createHmac('sha256', pendingSecret()).update(body).digest('base64url');
  (await cookies()).set(PENDING_COOKIE, `${body}.${mac}`, {
    httpOnly: true, secure: secure(), sameSite: 'strict', path: '/', maxAge: PENDING_SECONDS,
  });
}

async function readPendingCookie(): Promise<string | null> {
  const v = (await cookies()).get(PENDING_COOKIE)?.value;
  if (!v) return null;
  const [id, exp, mac] = v.split('.');
  if (!id || !exp || !mac) return null;
  const want = createHmac('sha256', pendingSecret()).update(`${id}.${exp}`).digest();
  const got = Buffer.from(mac, 'base64url');
  if (got.length !== want.length || !timingSafeEqual(got, want)) return null;
  if (Number(exp) < Date.now() / 1000) return null;
  return id;
}

export async function secondFactor(code: string): Promise<{ ok: boolean; error?: string; mustChangePassword?: boolean }> {
  const ip = await clientIp();
  const id = await readPendingCookie();
  if (!id) return { ok: false, error: 'Your sign-in expired. Enter your password again.' };
  const a = await one(`select * from su.su_admins where id = $1 and status = 'active'`, [id]);
  if (!a || !a.totp_secret) return { ok: false, error: 'Your sign-in expired. Enter your password again.' };
  if (a.locked_until && new Date(a.locked_until) > new Date()) return { ok: false, error: 'Too many attempts. Try again in 15 minutes.' };
  if (!verifyTotp(decrypt(a.totp_secret), code.trim())) {
    await q(`update su.su_admins set failed_logins = failed_logins + 1,
               locked_until = case when failed_logins + 1 >= $2 then now() + make_interval(mins => $3) else locked_until end
             where id = $1`, [id, MAX_FAILS, LOCK_MINUTES]);
    await audit(id, 'login_failed', 'admin', id, { reason: 'bad 2fa code' }, ip);
    return { ok: false, error: 'That code is not right. Try the newest one.' };
  }
  (await cookies()).delete(PENDING_COOKIE);
  await startSession(id, ip);
  return { ok: true, mustChangePassword: a.must_change_password };
}

// ---------- sessions ----------
async function startSession(adminId: string, ip: string | null) {
  const token = randomBytes(32).toString('base64url');
  const ua = (await headers()).get('user-agent')?.slice(0, 300) ?? null;
  await q(`insert into su.su_sessions (admin_id, token_hash, ip, user_agent, expires_at)
           values ($1, $2, $3, $4, now() + make_interval(hours => $5))`, [adminId, tokenHash(token), ip, ua, SESSION_HOURS]);
  await q(`update su.su_admins set failed_logins = 0, locked_until = null, last_login_at = now(), updated_at = now() where id = $1`, [adminId]);
  await audit(adminId, 'login', 'admin', adminId, {}, ip);
  (await cookies()).set(SESSION_COOKIE, token, {
    httpOnly: true, secure: secure(), sameSite: 'strict', path: '/', maxAge: SESSION_HOURS * 3600,
  });
}

export async function currentAdmin(): Promise<Admin | null> {
  const token = (await cookies()).get(SESSION_COOKIE)?.value;
  if (!token) return null;
  return one<Admin>(
    `select a.id, a.email::text, a.name, a.status, a.totp_enabled, a.must_change_password
       from su.su_sessions s join su.su_admins a on a.id = s.admin_id
      where s.token_hash = $1 and s.revoked_at is null and s.expires_at > now() and a.status = 'active'`,
    [tokenHash(token)]);
}

export async function logout() {
  const jar = await cookies();
  const token = jar.get(SESSION_COOKIE)?.value;
  if (token) {
    const r = await one(`update su.su_sessions set revoked_at = now() where token_hash = $1 and revoked_at is null returning admin_id`, [tokenHash(token)]);
    if (r) await audit(r.admin_id, 'logout', 'admin', r.admin_id, {}, await clientIp());
  }
  jar.delete(SESSION_COOKIE);
}

/** Revokes every other session of this admin (after a password change). */
export async function revokeOtherSessions(adminId: string) {
  const token = (await cookies()).get(SESSION_COOKIE)?.value ?? '';
  await q(`update su.su_sessions set revoked_at = now() where admin_id = $1 and revoked_at is null and token_hash <> $2`,
    [adminId, tokenHash(token)]);
}

/**
 * For pages. Signed out goes to /login. A temporary password must be changed first, then 2FA must be set up
 * (plan v2: 2FA is required for SU users). `allow` lists the gates this page itself handles.
 */
export async function requireAdmin(allow: { password?: boolean; twofa?: boolean } = {}): Promise<Admin> {
  const a = await currentAdmin();
  if (!a) redirect('/login');
  if (a.must_change_password && !allow.password) redirect('/change-password');
  if (!a.must_change_password && !a.totp_enabled && !allow.twofa) redirect('/account?setup=2fa');
  return a;
}
