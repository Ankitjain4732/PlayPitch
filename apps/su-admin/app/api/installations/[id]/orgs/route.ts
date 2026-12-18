import { clientIp } from '@/lib/auth';
import { adminRoute, body, json, uuidParam } from '@/lib/http';
import { createOrg, getInstallation, listOrgs } from '@/lib/services';
import { OrgCreate } from '@/lib/schemas';

type P = { id: string };
export const GET = adminRoute<P>(async (_req, { params }) => {
  const site = await getInstallation(uuidParam(params.id));
  return json({ orgs: await listOrgs(site.id) });
});
export const POST = adminRoute<P>(async (req, { admin, params }) =>
  json(await createOrg(admin.id, await clientIp(), uuidParam(params.id), await body(req, OrgCreate)), 201));
