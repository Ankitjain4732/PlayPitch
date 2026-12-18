import { orgWallet } from '@/lib/admin';
import { json, staffRoute } from '@/lib/http';

export const GET = staffRoute(async (req, { ctx }) => {
  const c = new URL(req.url).searchParams.get('cursor');
  return json(await orgWallet(ctx, c && /^\d+$/.test(c) ? Number(c) : null));
}, { roles: ['owner', 'admin'] });
