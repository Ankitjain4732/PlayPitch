import { reports } from '@/lib/admin';
import { json, staffRoute } from '@/lib/http';
import { reportRange as range } from '@/lib/admin';

export const GET = staffRoute(async (req, { ctx }) => {
  const { from, to } = range(new URL(req.url).searchParams);
  return json({ from, to, ...(await reports(ctx, from, to)) });
});
