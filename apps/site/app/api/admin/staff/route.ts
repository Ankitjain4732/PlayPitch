import { z } from 'zod';
import { createStaff, listStaff } from '@/lib/admin';
import { body, json, staffRoute } from '@/lib/http';
import { Phone } from '@/lib/schemas';

export const GET = staffRoute(async (_req, { ctx, staff }) => json({ staff: await listStaff(ctx, staff) }), { roles: ['owner', 'admin'] });

const Create = z.object({ role: z.enum(['admin', 'manager']), name: z.string().trim().min(1).max(60), email: z.string().trim().email().max(200), phone: Phone });
export const POST = staffRoute(async (req, { ctx, staff }) => json(await createStaff(ctx, staff, await body(req, Create)), 201),
  { roles: ['owner', 'admin'] });
