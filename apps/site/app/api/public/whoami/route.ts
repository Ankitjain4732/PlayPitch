// For the static homepage header: site name, credit label, and who is signed in (name and balance).
import { currentWho } from '@/lib/auth';
import { currentOrg } from '@/lib/org';
import { cone } from '@/lib/db';
import { json, publicRoute } from '@/lib/http';

export const GET = publicRoute(async () => {
  const org = await currentOrg();
  if (!org) return json({ error: 'Unknown site.' }, 404);
  const w = await currentWho();
  let user = null;
  if (w?.kind === 'player') {
    const b = await cone(w.ctx, `select balance from core.wallets where owner_type = 'player' and owner_id = $1`, [w.player.id]);
    user = { kind: 'player', name: w.player.display_name, balance: Number(b?.balance ?? 0), href: '/account' };
  } else if (w?.kind === 'staff') {
    user = { kind: 'staff', role: w.staff.role, name: w.staff.name, href: '/admin' };
  }
  return json({ site_name: org.site_name, logo_url: org.logo_url, credit_label: org.credit_label, user },
  );
});
