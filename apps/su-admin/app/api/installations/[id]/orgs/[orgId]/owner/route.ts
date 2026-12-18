import { z } from 'zod';
import { clientIp } from '@/lib/auth';
import { adminRoute, body, json, uuidParam } from '@/lib/http';
import { createOwner } from '@/lib/services';

const Owner = z.object({
  email: z.string().trim().email().max(200),
  name: z.string().trim().min(1).max(100),
  phone: z.string().trim().max(30).transform((v) => v || null).nullable().optional(),
});

export const POST = adminRoute<{ id: string; orgId: string }>(async (req, { admin, params }) =>
  json(await createOwner(admin.id, await clientIp(), uuidParam(params.id), uuidParam(params.orgId), await body(req, Owner)), 201));
