import { adminRoute, json } from '@/lib/http';
import { dashboard, mismatchedOrgs, staleSites } from '@/lib/services';

export const GET = adminRoute(async () =>
  json({ totals: await dashboard(), stale_sites: await staleSites(), mismatches: await mismatchedOrgs() }));
