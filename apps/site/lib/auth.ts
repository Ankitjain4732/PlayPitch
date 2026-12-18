// Shared sign-in for staff and players (plan v2, "Shared login"). The org comes from the domain; staff are checked first.
// argon2id passwords, 5 failures lock for 15 minutes, TOTP for owners and admins, forced change of temporary passwords.
import { createHash, createHmac, randomBytes, timingSafeEqual } from 'node:crypto';
import { verify } from '@node-rs/argon2';
import { cookies, headers } from 'next/headers';
import { redirect } from 'next/navigation';
import { cone, withCtx, type Ctx } from './db';
import { devMode } from './dev';
import { currentOrg, type Org } from './org';
import { hashPassword } from './password';
import { decrypt } from './secrets';
import { verifyTotp } from './totp';

export const SESSION_COOKIE = 'pp_session';
export const PENDING_COOKIE = 'pp_pending_2fa';
const STAFF_HOURS = 12;
const PLAYER_HOURS = 24 * 7;
const MAX_FAILS = 5;
const LOCK_MINUTES = 15;
const GENERIC = 'Wrong email or password.';

export type StaffRole = 'owner' | 'admin' | 'manager';
export type Staff = { id: string; org_id: string; role: StaffRole; email: string; name: string; phone: string | null;
  totp_enabled: boolean; must_change_password: boolean; status: string };
export type Player = { id: string; org_id: string; username: string; email: string; display_name: string; phone: string | null;
  avatar_url: string | null; must_change_password: boolean; status: string; manager_id: string | null };

export type Who =
  | { kind: 'staff'; org: Org; ctx: Ctx; staff: Staff }
  | { kind: 'player'; org: Org; ctx: Ctx; player: Player };

const secure = () => !devMode();
const tokenHash = (t: string) => createHash('sha256').update(t).digest();
export const anon = (org: Org): Ctx => ({ orgId: org.id, role: 'anon', actorId: null });
const needs2fa = (s: { role: string }) => s.role === 'owner' || s.role === 'admin';

export async function clientIp(): Promise<string | null> {
  const h = await headers();
  const ip = (process.env.TRUST_PROXY === 'true' ? (h.get('x-forwarded-for') ?? '').split(',')[0].trim() : '') || h.get('x-real-ip') || null;
  return ip && /^[0-9a-fA-F:.]+$/.test(ip) ? ip : null;
}

export async function audit(ctx: Ctx, action: string, targetType: string | null, targetId: string | null, details: object = {},
                            actor?: { type: string; id: string }) {
  const actorType = actor?.type ?? (ctx.role === 'player' ? 'player' : ctx.role === 'anon' ? 'anon' : 'staff');
  const ip = await clientIp();
  await withCtx(ctx, (c) => c.query(
    `insert into core.audit_log (org_id, actor_type, actor_id, action, target_type, target_id, details, ip) values ($1, $2, $3, $4, $5, $6, $7, $8)`,
    [ctx.orgId, actorType, actor?.id ?? ctx.actorId, action, targetType, targetId, JSON.stringify(details), ip]));
}

// ---------- password step ----------
export type LoginResult =
  | { ok: false; error: string; status: number }
  | { ok: true; kind: 'staff' | 'player'; role: string; needs2fa: boolean; mustChangePassword: boolean; redirect: string };

export async function login(email: string, password: string): Promise<LoginResult> {
  const org = await currentOrg();
  if (!org || org.status !== 'active') return { ok: false, error: 'This site is not available.', status: 404 };
  const ctx = anon(org);
  const staff = await cone(ctx, `select * from core.staff where email = $1`, [email]);
  const player = staff ? null : await cone(ctx, `select * from core.players where email = $1 and status <> 'deleted'`, [email]);
  const who = staff ?? player;
  const table = staff ? 'core.staff' : 'core.players';
  if (!who) {
    await hashPassword(password);
    await audit(ctx, 'login_failed', null, null, { email, reason: 'unknown email' });
    return { ok: false, error: GENERIC, status: 401 };
  }
  if (who.locked_until && new Date(who.locked_until) > new Date()) {
    return { ok: false, error: 'Too many attempts. Try again in 15 minutes, or ask your admin or manager.', status: 401 };
  }
  const good = await verify(who.password_hash, password).catch(() => false);
  if (!good || who.status !== 'active') {
    await cone(ctx, `update ${table} set failed_logins = failed_logins + 1,
        locked_until = case when failed_logins + 1 >= $2 then now() + make_interval(mins => $3) else locked_until end
      where id = $1`, [who.id, MAX_FAILS, LOCK_MINUTES]);
    await audit(ctx, 'login_failed', staff ? 'staff' : 'player', who.id, { reason: good ? 'suspended' : 'bad password' });
    return { ok: false, error: GENERIC, status: 401 };
  }
  const kind = staff ? 'staff' : 'player';
  const role = staff ? staff.role : 'player';
  if (staff && needs2fa(staff) && staff.totp_enabled) {
    await setPending(org.id, staff.id);
    return { ok: true, kind, role, needs2fa: true, mustChangePassword: staff.must_change_password, redirect: '/login?step=2fa' };
  }
  await startSession(org, kind, who.id);
  return { ok: true, kind, role, needs2fa: false, mustChangePassword: who.must_change_password, redirect: landing(kind, who) };
}

function landing(kind: 'staff' | 'player', who: { must_change_password: boolean; role?: string; totp_enabled?: boolean }) {
  if (who.must_change_password) return '/first-password';
  if (kind === 'staff' && needs2fa(who as { role: string }) && !who.totp_enabled) return '/admin/account?setup=2fa';
  return kind === 'staff' ? '/admin' : '/account';
}

// ---------- 2FA step ----------
function pendingKey(): Buffer {
  const hex = process.env.SITE_SESSION_SECRET ?? '';
  if (!/^[0-9a-f]{64}$/i.test(hex)) throw new Error('SITE_SESSION_SECRET must be 32 bytes as hex');
  return Buffer.from(hex, 'hex');
}
async function setPending(orgId: string, staffId: string) {
  const body = `${orgId}.${staffId}.${Math.floor(Date.now() / 1000) + 300}`;
  const mac = createHmac('sha256', pendingKey()).update(body).digest('base64url');
  (await cookies()).set(PENDING_COOKIE, `${body}.${mac}`, { httpOnly: true, secure: secure(), sameSite: 'strict', path: '/', maxAge: 300 });
}
async function readPending(orgId: string): Promise<string | null> {
  const v = (await cookies()).get(PENDING_COOKIE)?.value;
  const parts = v?.split('.') ?? [];
  if (parts.length !== 4) return null;
  const [o, s, exp, mac] = parts;
  const want = createHmac('sha256', pendingKey()).update(`${o}.${s}.${exp}`).digest();
  const got = Buffer.from(mac, 'base64url');
  if (got.length !== want.length || !timingSafeEqual(got, want) || o !== orgId || Number(exp) < Date.now() / 1000) return null;
  return s;
}

export async function secondFactor(code: string): Promise<{ ok: true; redirect: string } | { ok: false; error: string }> {
  const org = await currentOrg();
  if (!org) return { ok: false, error: 'This site is not available.' };
  const ctx = anon(org);
  const id = await readPending(org.id);
  const s = id ? await cone(ctx, `select * from core.staff where id = $1 and status = 'active'`, [id]) : null;
  if (!s?.totp_secret) return { ok: false, error: 'Your sign-in expired. Enter your password again.' };
  if (s.locked_until && new Date(s.locked_until) > new Date()) return { ok: false, error: 'Too many attempts. Try again in 15 minutes.' };
  if (!verifyTotp(decrypt(s.totp_secret), code)) {
    await cone(ctx, `update core.staff set failed_logins = failed_logins + 1,
        locked_until = case when failed_logins + 1 >= $2 then now() + make_interval(mins => $3) else locked_until end where id = $1`,
      [s.id, MAX_FAILS, LOCK_MINUTES]);
    await audit(ctx, 'login_failed', 'staff', s.id, { reason: 'bad 2fa code' });
    return { ok: false, error: 'That code is not right. Try the newest one.' };
  }
  (await cookies()).delete(PENDING_COOKIE);
  await startSession(org, 'staff', s.id);
  return { ok: true, redirect: landing('staff', s) };
}

// ---------- sessions ----------
async function startSession(org: Org, kind: 'staff' | 'player', id: string) {
  const token = randomBytes(32).toString('base64url');
  const hours = kind === 'staff' ? STAFF_HOURS : PLAYER_HOURS;
  const ctx = anon(org);
  const ua = (await headers()).get('user-agent')?.slice(0, 300) ?? null;
  await withCtx(ctx, async (c) => {
    await c.query(`insert into core.auth_sessions (org_id, subject_type, subject_id, token_hash, ip, user_agent, expires_at)
                   values ($1, $2, $3, $4, $5, $6, now() + make_interval(hours => $7))`,
      [org.id, kind, id, tokenHash(token), await clientIp(), ua, hours]);
    await c.query(`update ${kind === 'staff' ? 'core.staff' : 'core.players'} set failed_logins = 0, locked_until = null, last_login_at = now() where id = $1`, [id]);
  });
  await audit(ctx, 'login', kind, id, {}, { type: kind, id });
  (await cookies()).set(SESSION_COOKIE, token, { httpOnly: true, secure: secure(), sameSite: 'lax', path: '/', maxAge: hours * 3600 });
}

export async function currentWho(): Promise<Who | null> {
  const org = await currentOrg();
  if (!org || org.status !== 'active') return null;
  const token = (await cookies()).get(SESSION_COOKIE)?.value;
  if (!token) return null;
  const sess = await cone(anon(org), `select subject_type, subject_id from core.auth_sessions
     where token_hash = $1 and revoked_at is null and expires_at > now()`, [tokenHash(token)]);
  if (!sess) return null;
  if (sess.subject_type === 'staff') {
    const probe: Ctx = { orgId: org.id, role: 'anon', actorId: null };
    const s = await cone<Staff>(probe, `select id, org_id, role, email::text, name, phone, totp_enabled, must_change_password, status
                                          from core.staff where id = $1 and status = 'active'`, [sess.subject_id]);
    if (!s) return null;
    return { kind: 'staff', org, staff: s, ctx: { orgId: org.id, role: s.role, actorId: s.id } };
  }
  const ctx: Ctx = { orgId: org.id, role: 'player', actorId: sess.subject_id };
  const p = await cone<Player>(ctx, `select id, org_id, username::text, email::text, display_name, phone, avatar_url, must_change_password,
                                            status, manager_id from core.players where id = $1 and status = 'active'`, [sess.subject_id]);
  return p ? { kind: 'player', org, player: p, ctx } : null;
}

export async function logout() {
  const jar = await cookies();
  const token = jar.get(SESSION_COOKIE)?.value;
  const org = await currentOrg();
  if (token && org) await cone(anon(org), `update core.auth_sessions set revoked_at = now() where token_hash = $1 and revoked_at is null`, [tokenHash(token)]);
  jar.delete(SESSION_COOKIE);
}

/** After a password change: every other session of this person ends. */
export async function revokeOtherSessions(ctx: Ctx, kind: 'staff' | 'player', id: string) {
  const token = (await cookies()).get(SESSION_COOKIE)?.value ?? '';
  await cone(ctx, `update core.auth_sessions set revoked_at = now()
                    where subject_type = $1 and subject_id = $2 and revoked_at is null and token_hash <> $3`, [kind, id, tokenHash(token)]);
}

// ---------- page guards ----------
export async function requireStaff(opts: { roles?: StaffRole[]; allowTemp?: boolean; allowNo2fa?: boolean } = {}) {
  const w = await currentWho();
  if (!w) redirect('/login');
  if (w.kind !== 'staff') redirect('/account');
  const s = w.staff;
  if (s.must_change_password && !opts.allowTemp) redirect('/first-password');
  if (!s.must_change_password && needs2fa(s) && !s.totp_enabled && !opts.allowNo2fa) redirect('/admin/account?setup=2fa');
  if (opts.roles && !opts.roles.includes(s.role)) redirect('/admin');
  return w;
}

export async function requirePlayer(opts: { allowTemp?: boolean } = {}) {
  const w = await currentWho();
  if (!w) redirect('/login');
  if (w.kind !== 'player') redirect('/admin');
  if (w.player.must_change_password && !opts.allowTemp) redirect('/first-password');
  return w;
}

export { needs2fa };
