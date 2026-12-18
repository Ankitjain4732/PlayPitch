import { adminRoute, HttpError, json, UUID } from '@/lib/http';
import { ledger } from '@/lib/services';

const DATE = /^\d{4}-\d{2}-\d{2}$/;

function csvCell(v: unknown): string {
  if (v === null || v === undefined) return '';
  let s = v instanceof Date ? v.toISOString() : String(v);
  if (/^[=+\-@\t\r]/.test(s) && !/^-?\d+$/.test(s)) s = `'${s}`; // keep spreadsheets from running formulas
  return /[",\n\r]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s;
}

export const GET = adminRoute(async (req) => {
  const p = new URL(req.url).searchParams;
  const f = {
    site: p.get('site') || undefined, org: p.get('org') || undefined,
    from: p.get('from') || undefined, to: p.get('to') || undefined,
    cursor: p.get('cursor') ? Number(p.get('cursor')) : undefined,
  };
  if ((f.site && !UUID.test(f.site)) || (f.org && !UUID.test(f.org))) throw new HttpError(400, 'Bad site or org.');
  if ((f.from && !DATE.test(f.from)) || (f.to && !DATE.test(f.to))) throw new HttpError(400, 'Dates are YYYY-MM-DD.');
  if (p.get('format') === 'csv') {
    const rows = await ledger({ ...f, limit: 5000 });
    const cols = ['id', 'created_at', 'site_name', 'org_name', 'direction', 'amount', 'balance_after', 'note', 'by_email', 'push_status', 'idempotency_key'];
    const out = [cols.join(','), ...rows.map((r) => cols.map((c) => csvCell(r[c])).join(','))].join('\n');
    return new Response(out, { headers: { 'Content-Type': 'text/csv; charset=utf-8', 'Content-Disposition': 'attachment; filename="su-credit-ledger.csv"' } });
  }
  const rows = await ledger({ ...f, limit: 50 });
  return json({ rows, next_cursor: rows.length === 50 ? rows[rows.length - 1].id : null });
});
