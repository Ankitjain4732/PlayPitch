import { clientIp } from '@/lib/auth';
import { adminRoute, json, uuidParam } from '@/lib/http';
import { retryPush } from '@/lib/services';

export const POST = adminRoute<{ id: string }>(async (_req, { admin, params }) =>
  json(await retryPush(admin.id, await clientIp(), uuidParam(params.id))));
