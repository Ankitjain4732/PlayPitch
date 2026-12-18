import { clientIp } from '@/lib/auth';
import { adminRoute, body, json } from '@/lib/http';
import { createInstallation, listInstallations } from '@/lib/services';
import { SiteCreate } from '@/lib/schemas';

export const GET = adminRoute(async (req) => {
  const u = new URL(req.url);
  const page = Math.max(1, Number(u.searchParams.get('page')) || 1);
  return json(await listInstallations((u.searchParams.get('q') ?? '').trim().slice(0, 100), page));
});

export const POST = adminRoute(async (req, { admin }) =>
  json(await createInstallation(admin.id, await clientIp(), await body(req, SiteCreate)), 201));
