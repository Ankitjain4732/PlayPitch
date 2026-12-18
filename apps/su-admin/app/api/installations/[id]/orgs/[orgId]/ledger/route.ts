import { adminRoute, json, uuidParam } from '@/lib/http';
import { getOrg, orgLedger } from '@/lib/services';

export const GET = adminRoute<{ id: string; orgId: string }>(async (req, { params }) => {
  const org = await getOrg(uuidParam(params.id), uuidParam(params.orgId));
  const limit = Number(new URL(req.url).searchParams.get('limit')) || 10;
  return json({ rows: await orgLedger(org.id, limit) });
});
