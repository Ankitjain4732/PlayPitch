// Route handler helpers: same-origin check on writes, JSON errors, the signed-in staff member or player.
import { NextResponse } from 'next/server';
import { headers } from 'next/headers';
import type { z } from 'zod';
import { currentWho, needs2fa, type Player, type Staff, type StaffRole, type Who } from './auth';
import type { Ctx } from './db';
import type { Org } from './org';

export class HttpError extends Error {
  constructor(public status: number, message: string) { super(message); }
}
export const json = (data: unknown, status = 200) => NextResponse.json(data, { status });

async function checkOrigin(method: string) {
  if (method === 'GET' || method === 'HEAD') return;
  const h = await headers();
  const origin = h.get('origin');
  const host = (process.env.TRUST_PROXY === 'true' ? h.get('x-forwarded-host') : null) ?? h.get('host');
  if (!origin || !host || new URL(origin).host !== host.split(',')[0].trim()) throw new HttpError(403, 'Cross-site request refused.');
}

export function errorResponse(e: unknown): Response {
  if (e instanceof HttpError) return json({ error: e.message }, e.status);
  const pgErr = e as { code?: string; message?: string; constraint?: string };
  if (pgErr?.code === '23514' || pgErr?.code === '42501' || pgErr?.code === '22023') return json({ error: friendly(pgErr.message ?? '') }, 409);
  if (pgErr?.code === '23505') return json({ error: pgErr.constraint?.includes('email') ? 'That email is already in use.' :
    pgErr.constraint?.includes('username') ? 'That username is taken.' : 'That value is already in use.' }, 409);
  if (pgErr?.code === '22P02') return json({ error: 'Not found.' }, 404);
  console.error(e);
  return json({ error: 'Something went wrong.' }, 500);
}

function friendly(m: string): string {
  if (m.includes('insufficient balance')) return 'Not enough credits for that.';
  if (m.includes('new row violates row-level security')) return 'Not allowed.';
  return m.charAt(0).toUpperCase() + m.slice(1) + (m.endsWith('.') ? '' : '.');
}

type StaffCtx<P> = { who: Who & { kind: 'staff' }; staff: Staff; org: Org; ctx: Ctx; params: P };
type PlayerCtx<P> = { who: Who & { kind: 'player' }; player: Player; org: Org; ctx: Ctx; params: P };

export function staffRoute<P = Record<string, string>>(handler: (req: Request, c: StaffCtx<P>) => Promise<Response>,
  opts: { roles?: StaffRole[]; allowTemp?: boolean; allowNo2fa?: boolean } = {}) {
  return async (req: Request, rc: { params: Promise<P> }) => {
    try {
      await checkOrigin(req.method);
      const who = await currentWho();
      if (!who) throw new HttpError(401, 'Sign in first.');
      if (who.kind !== 'staff') throw new HttpError(403, 'Staff only.');
      const s = who.staff;
      if (s.must_change_password && !opts.allowTemp) throw new HttpError(403, 'Set a new password first.');
      if (!s.must_change_password && needs2fa(s) && !s.totp_enabled && !opts.allowNo2fa) throw new HttpError(403, 'Set up 2FA first.');
      if (opts.roles && !opts.roles.includes(s.role)) throw new HttpError(403, 'Your role cannot do that.');
      return await handler(req, { who, staff: s, org: who.org, ctx: who.ctx, params: await rc.params });
    } catch (e) { return errorResponse(e); }
  };
}

export function playerRoute<P = Record<string, string>>(handler: (req: Request, c: PlayerCtx<P>) => Promise<Response>,
  opts: { allowTemp?: boolean } = {}) {
  return async (req: Request, rc: { params: Promise<P> }) => {
    try {
      await checkOrigin(req.method);
      const who = await currentWho();
      if (!who) throw new HttpError(401, 'Sign in first.');
      if (who.kind !== 'player') throw new HttpError(403, 'Players only.');
      if (who.player.must_change_password && !opts.allowTemp) throw new HttpError(403, 'Set a new password first.');
      return await handler(req, { who, player: who.player, org: who.org, ctx: who.ctx, params: await rc.params });
    } catch (e) { return errorResponse(e); }
  };
}

export function publicRoute<P = Record<string, string>>(handler: (req: Request, params: P) => Promise<Response>) {
  return async (req: Request, rc: { params: Promise<P> }) => {
    try { await checkOrigin(req.method); return await handler(req, await rc.params); } catch (e) { return errorResponse(e); }
  };
}

export async function body<T extends z.ZodTypeAny>(req: Request, schema: T): Promise<z.infer<T>> {
  let raw: unknown;
  try { raw = await req.json(); } catch { throw new HttpError(400, 'Send JSON.'); }
  const r = schema.safeParse(raw);
  if (!r.success) { const i = r.error.issues[0]; throw new HttpError(400, `${i.path.join('.') || 'body'}: ${i.message}`); }
  return r.data;
}

export const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
export function uuidParam(v: string): string { if (!UUID.test(v)) throw new HttpError(404, 'Not found.'); return v; }
