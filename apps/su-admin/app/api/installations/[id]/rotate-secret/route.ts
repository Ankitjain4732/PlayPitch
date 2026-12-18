import { clientIp } from '@/lib/auth';
import { adminRoute, json, uuidParam } from '@/lib/http';
import { rotateSecret } from '@/lib/services';

export const POST = adminRoute<{ id: string }>(async (_req, { admin, params }) =>
  json(await rotateSecret(admin.id, await clientIp(), uuidParam(params.id))));
