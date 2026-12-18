import { z } from 'zod';
import { clientIp } from '@/lib/auth';
import { adminRoute, body, json, uuidParam } from '@/lib/http';
import { updateUser } from '@/lib/services';

const Patch = z.object({
  name: z.string().trim().min(1).max(100).optional(),
  status: z.enum(['active', 'suspended']).optional(),
  unlock: z.boolean().optional(),
  reset_password: z.boolean().optional(),
  reset_2fa: z.boolean().optional(),
});

export const PATCH = adminRoute<{ id: string }>(async (req, { admin, params }) =>
  json(await updateUser(admin.id, await clientIp(), uuidParam(params.id), await body(req, Patch))));
