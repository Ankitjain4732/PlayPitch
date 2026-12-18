// Applies db/su/*.sql to SU_DATABASE_URL and db/site/*.sql to SITE_DATABASE_URL, once each, in name order.
import { readdir, readFile } from 'node:fs/promises';
import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';
import pg from 'pg';

const root = join(dirname(fileURLToPath(import.meta.url)), '..', 'db');

async function migrate(url, dir) {
  const c = new pg.Client({ connectionString: url });
  await c.connect();
  try {
    await c.query('create table if not exists public.schema_migrations (name text primary key, applied_at timestamptz not null default now())');
    const done = new Set((await c.query('select name from public.schema_migrations')).rows.map((r) => r.name));
    for (const f of (await readdir(join(root, dir))).filter((f) => f.endsWith('.sql')).sort()) {
      if (done.has(f)) continue;
      await c.query('begin');
      try {
        await c.query(await readFile(join(root, dir, f), 'utf8'));
        await c.query('insert into public.schema_migrations (name) values ($1)', [f]);
        await c.query('commit');
        console.log(`${dir}: applied ${f}`);
      } catch (e) { await c.query('rollback'); throw new Error(`${dir}/${f}: ${e.message}`); }
    }
  } finally { await c.end(); }
}

const { SU_DATABASE_URL, SITE_DATABASE_URL } = process.env;
if (!SU_DATABASE_URL || !SITE_DATABASE_URL) { console.error('Set SU_DATABASE_URL and SITE_DATABASE_URL.'); process.exit(1); }
await migrate(SU_DATABASE_URL, 'su');
await migrate(SITE_DATABASE_URL, 'site');
