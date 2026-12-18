import { z } from 'zod';
import { clientIp } from '@/lib/auth';
import { adminRoute, body, json, uuidParam } from '@/lib/http';
import { sendCredits } from '@/lib/services';

const Credits = z.object({
  direction: z.enum(['credit', 'debit']),
  amount: z.number().int().positive().max(1_000_000_000_000),
  note: z.string().trim().max(500).transform((v) => v || null).nullable().optional(),
  idempotency_key: z.string().trim().min(8).max(100).regex(/^[A-Za-z0-9_.:-]+$/),
});

export const POST = adminRoute<{ id: string; orgId: string }>(async (req, { admin, params }) =>
  json(await sendCredits(admin.id, await clientIp(), uuidParam(params.id), uuidParam(params.orgId), await body(req, Credits)), 201));
