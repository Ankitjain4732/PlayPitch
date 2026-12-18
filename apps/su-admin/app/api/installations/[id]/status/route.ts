import { z } from 'zod';
import { clientIp } from '@/lib/auth';
import { adminRoute, body, json, uuidParam } from '@/lib/http';
import { setInstallationStatus } from '@/lib/services';

export const POST = adminRoute<{ id: string }>(async (req, { admin, params }) => {
  const { status } = await body(req, z.object({ status: z.enum(['active', 'suspended', 'retired']) }));
  return json(await setInstallationStatus(admin.id, await clientIp(), uuidParam(params.id), status));
});
