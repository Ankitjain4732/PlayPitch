import { z } from 'zod';
import { clientIp } from '@/lib/auth';
import { adminRoute, body, json } from '@/lib/http';
import { createUser, listUsers } from '@/lib/services';

export const GET = adminRoute(async () => json({ users: await listUsers() }));

export const POST = adminRoute(async (req, { admin }) => {
  const input = await body(req, z.object({ email: z.string().trim().email().max(200), name: z.string().trim().min(1).max(100) }));
  return json(await createUser(admin.id, await clientIp(), input), 201);
});
