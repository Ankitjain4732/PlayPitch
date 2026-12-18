import { adminRoute, json } from '@/lib/http';
import { outbox } from '@/lib/services';

export const GET = adminRoute(async (req) => {
  const s = new URL(req.url).searchParams.get('status');
  return json({ rows: await outbox(s && ['pending', 'sent', 'applied', 'failed'].includes(s) ? s : null) });
});
