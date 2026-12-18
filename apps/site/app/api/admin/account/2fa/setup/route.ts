import { totpSetup } from '@/lib/account';
import { json, staffRoute } from '@/lib/http';

export const POST = staffRoute(async (_req, { who }) => json(await totpSetup(who)), { allowNo2fa: true });
