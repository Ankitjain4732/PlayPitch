import type pg from 'pg';
import { q } from './db';

export async function audit(admin: string | null, action: string, targetType: string | null, targetId: string | null,
                            details: Record<string, unknown> = {}, ip: string | null = null, c?: pg.PoolClient) {
  const sql = `insert into su.su_audit_log (admin_id, action, target_type, target_id, details, ip) values ($1, $2, $3, $4, $5, $6)`;
  const params = [admin, action, targetType, targetId, JSON.stringify(details), ip];
  if (c) await c.query(sql, params); else await q(sql, params);
}
