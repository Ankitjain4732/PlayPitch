import { adminRoute, json } from '@/lib/http';
import { auditLog } from '@/lib/services';

export const GET = adminRoute(async (req) => {
  const c = new URL(req.url).searchParams.get('cursor');
  const rows = await auditLog(c && /^\d+$/.test(c) ? Number(c) : null);
  return json({ rows, next_cursor: rows.length === 50 ? rows[rows.length - 1].id : null });
});
