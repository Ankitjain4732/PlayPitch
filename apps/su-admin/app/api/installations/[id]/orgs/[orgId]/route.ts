import { clientIp } from '@/lib/auth';
import { adminRoute, body, json, uuidParam } from '@/lib/http';
import { getOrg, updateOrg } from '@/lib/services';
import { OrgPatch } from '@/lib/schemas';

type P = { id: string; orgId: string };
export const GET = adminRoute<P>(async (_req, { params }) => json(await getOrg(uuidParam(params.id), uuidParam(params.orgId))));
export const PATCH = adminRoute<P>(async (req, { admin, params }) =>
  json(await updateOrg(admin.id, await clientIp(), uuidParam(params.id), uuidParam(params.orgId), await body(req, OrgPatch))));
