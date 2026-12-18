import { auditLog } from '@/lib/admin';
import { json, staffRoute } from '@/lib/http';

export const GET = staffRoute(async (req, { ctx }) => {
  const c = new URL(req.url).searchParams.get('cursor');
  const rows = await auditLog(ctx, c && /^\d+$/.test(c) ? Number(c) : null);
  return json({ rows, next_cursor: rows.length === 50 ? rows[rows.length - 1].id : null });
}, { roles: ['owner', 'admin'] });
