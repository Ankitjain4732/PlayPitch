import { clientIp } from '@/lib/auth';
import { adminRoute, body, json, uuidParam } from '@/lib/http';
import { getInstallation, updateInstallation } from '@/lib/services';
import { SitePatch } from '@/lib/schemas';

type P = { id: string };
export const GET = adminRoute<P>(async (_req, { params }) => json(await getInstallation(uuidParam(params.id))));
export const PATCH = adminRoute<P>(async (req, { admin, params }) =>
  json(await updateInstallation(admin.id, await clientIp(), uuidParam(params.id), await body(req, SitePatch))));
