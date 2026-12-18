import { z } from 'zod';
import { updateStaff } from '@/lib/admin';
import { body, json, staffRoute, uuidParam } from '@/lib/http';
import { Phone } from '@/lib/schemas';

const Patch = z.object({ name: z.string().trim().min(1).max(60).optional(), phone: Phone, status: z.enum(['active', 'suspended']).optional(),
  reset_password: z.boolean().optional(), unlock: z.boolean().optional() });
export const PATCH = staffRoute<{ id: string }>(async (req, { ctx, staff, params }) =>
  json(await updateStaff(ctx, staff, uuidParam(params.id), await body(req, Patch))), { roles: ['owner', 'admin'] });
