import { setPlayerPassword } from '@/lib/admin';
import { json, staffRoute, uuidParam } from '@/lib/http';

export const POST = staffRoute<{ id: string }>(async (_req, { ctx, staff, params }) => json(await setPlayerPassword(ctx, staff, uuidParam(params.id))));
