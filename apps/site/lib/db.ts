import pg from 'pg';

// int8 (bigint) credits come back as strings; parse them, all balances fit well inside 2^53.
pg.types.setTypeParser(20, (v) => Number(v));

const g = globalThis as unknown as { __sitePool?: pg.Pool };

export function pool(): pg.Pool {
  if (!g.__sitePool) {
    const url = process.env.SITE_WEB_DATABASE_URL;
    if (!url) throw new Error('SITE_WEB_DATABASE_URL is not set');
    g.__sitePool = new pg.Pool({ connectionString: url, max: 10 });
  }
  return g.__sitePool;
}

export async function q<T extends pg.QueryResultRow = any>(text: string, params: unknown[] = []): Promise<T[]> {
  return (await pool().query<T>(text, params)).rows;
}

export async function one<T extends pg.QueryResultRow = any>(text: string, params: unknown[] = []): Promise<T | null> {
  return (await q<T>(text, params))[0] ?? null;
}

export async function tx<T>(fn: (c: pg.PoolClient) => Promise<T>): Promise<T> {
  const c = await pool().connect();
  try {
    await c.query('begin');
    const r = await fn(c);
    await c.query('commit');
    return r;
  } catch (e) {
    await c.query('rollback').catch(() => {});
    throw e;
  } finally {
    c.release();
  }
}

/** Who is asking. Every query from the site app runs inside a transaction with these set, so Row-Level Security applies. */
export type Ctx = { orgId: string; role: 'anon' | 'player' | 'owner' | 'admin' | 'manager'; actorId: string | null };

export async function withCtx<T>(ctx: Ctx, fn: (c: pg.PoolClient) => Promise<T>): Promise<T> {
  return tx(async (c) => {
    await c.query(`select set_config('app.org_id', $1, true), set_config('app.role', $2, true), set_config('app.actor_id', $3, true)`,
      [ctx.orgId, ctx.role, ctx.actorId ?? '']);
    return fn(c);
  });
}

/** One query as `ctx`. */
export async function cq<T extends pg.QueryResultRow = any>(ctx: Ctx, text: string, params: unknown[] = []): Promise<T[]> {
  return withCtx(ctx, async (c) => (await c.query<T>(text, params)).rows);
}
export async function cone<T extends pg.QueryResultRow = any>(ctx: Ctx, text: string, params: unknown[] = []): Promise<T | null> {
  return (await cq<T>(ctx, text, params))[0] ?? null;
}
