import pg from 'pg';

// int8 (bigint) credits come back as strings; parse them, all balances fit well inside 2^53.
pg.types.setTypeParser(20, (v) => Number(v));

const g = globalThis as unknown as { __suPool?: pg.Pool };

export function pool(): pg.Pool {
  if (!g.__suPool) {
    const url = process.env.SU_DATABASE_URL;
    if (!url) throw new Error('SU_DATABASE_URL is not set');
    g.__suPool = new pg.Pool({ connectionString: url, max: 10 });
  }
  return g.__suPool;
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
