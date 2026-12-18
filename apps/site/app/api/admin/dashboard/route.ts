import { dashboard } from '@/lib/admin';
import { json, staffRoute } from '@/lib/http';

export const GET = staffRoute(async (_req, { ctx, staff }) => json(await dashboard(ctx, staff)));
