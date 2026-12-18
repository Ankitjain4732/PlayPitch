import { logout } from '@/lib/auth';
import { json, publicRoute } from '@/lib/http';

export const POST = publicRoute(async () => {
  await logout();
  return json({ redirect: '/login' });
});
