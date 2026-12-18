// Helpers for route handlers: same-origin check on writes, JSON errors, and the signed-in admin.
import { NextResponse } from 'next/server';
import { headers } from 'next/headers';
import type { z } from 'zod';
import { currentAdmin, type Admin } from './auth';

export class HttpError extends Error {
  constructor(public status: number, message: string) { super(message); }
}

export const json = (data: unknown, status = 200) => NextResponse.json(data, { status });

/** Browsers send Origin on every POST/PATCH/DELETE; a cross-site form or script is refused. */
async function checkOrigin(method: string) {
  if (method === 'GET' || method === 'HEAD') return;
  const h = await headers();
  const origin = h.get('origin');
  const host = h.get('x-forwarded-host') ?? h.get('host');
  if (!origin || !host || new URL(origin).host !== host) throw new HttpError(403, 'Cross-site request refused.');
}

type Gate = { allowTempPassword?: boolean; allowNo2fa?: boolean };

export function adminRoute<P = Record<string, string>>(
  handler: (req: Request, ctx: { admin: Admin; params: P }) => Promise<Response>, gate: Gate = {},
) {
  return async (req: Request, ctx: { params: Promise<P> }) => {
    try {
      await checkOrigin(req.method);
      const admin = await currentAdmin();
      if (!admin) throw new HttpError(401, 'Sign in first.');
      if (admin.must_change_password && !gate.allowTempPassword) throw new HttpError(403, 'Change your temporary password first.');
      if (!admin.must_change_password && !admin.totp_enabled && !gate.allowNo2fa) throw new HttpError(403, 'Set up 2FA first.');
      return await handler(req, { admin, params: await ctx.params });
    } catch (e) {
      return errorResponse(e);
    }
  };
}

export function publicRoute(handler: (req: Request) => Promise<Response>) {
  return async (req: Request) => {
    try {
      await checkOrigin(req.method);
      return await handler(req);
    } catch (e) {
      return errorResponse(e);
    }
  };
}

export function errorResponse(e: unknown): Response {
  if (e instanceof HttpError) return json({ error: e.message }, e.status);
  const pgErr = e as { code?: string; message?: string };
  // Business rules raised by the database functions.
  if (pgErr?.code === '23514' || pgErr?.code === '42501') return json({ error: pgErr.message }, 409);
  if (pgErr?.code === '23505') return json({ error: 'That value is already in use.' }, 409);
  if (pgErr?.code === '22P02') return json({ error: 'Not found.' }, 404);
  console.error(e);
  return json({ error: 'Something went wrong.' }, 500);
}

export async function body<T extends z.ZodTypeAny>(req: Request, schema: T): Promise<z.infer<T>> {
  let raw: unknown;
  try { raw = await req.json(); } catch { throw new HttpError(400, 'Send JSON.'); }
  const r = schema.safeParse(raw);
  if (!r.success) {
    const i = r.error.issues[0];
    throw new HttpError(400, `${i.path.join('.') || 'body'}: ${i.message}`);
  }
  return r.data;
}

export const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
export function uuidParam(v: string): string {
  if (!UUID.test(v)) throw new HttpError(404, 'Not found.');
  return v;
}
