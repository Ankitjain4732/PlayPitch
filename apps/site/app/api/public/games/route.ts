import { anon } from '@/lib/auth';
import { cq } from '@/lib/db';
import { currentOrg } from '@/lib/org';
import { json, publicRoute } from '@/lib/http';

export const GET = publicRoute(async () => {
  const org = await currentOrg();
  if (!org) return json({ error: 'Unknown site.' }, 404);
  const rows = await cq(anon(org), `
    select gt.code::text as type_code, gt.name as type_name, gt.icon, g.code::text as code, g.name
      from catalog.games g join catalog.game_types gt on gt.id = g.game_type_id
      left join catalog.org_games og on og.game_id = g.id
     where g.status = 'active' and gt.status = 'active' and coalesce(og.enabled, true)
     order by gt.sort_order, g.sort_order`);
  return json({ games: rows });
});
