import { anon } from '@/lib/auth';
import { cq } from '@/lib/db';
import { currentOrg } from '@/lib/org';
import { json, publicRoute } from '@/lib/http';

// Live and upcoming matches for the homepage strip (casino rounds are left out).
export const GET = publicRoute(async () => {
  const org = await currentOrg();
  if (!org) return json({ error: 'Unknown site.' }, 404);
  const rows = await cq(anon(org), `
    select e.id, e.title, e.team_a, e.team_b, e.venue, e.start_at, e.status, g.name as game, gt.name as game_type,
           (select jsonb_build_object('innings', i.innings_no, 'team', i.batting_team, 'runs', i.runs, 'wickets', i.wickets, 'overs', (i.balls / 6) || '.' || (i.balls % 6))
              from feed.innings i where i.event_id = e.id order by i.innings_no desc limit 1) as score
      from feed.events e join catalog.games g on g.id = e.game_id join catalog.game_types gt on gt.id = e.game_type_id
      left join catalog.org_games og on og.game_id = g.id
     where gt.code <> 'casino' and coalesce(og.enabled, true)
       and (e.status = 'live' or (e.status = 'scheduled' and e.start_at < now() + interval '7 days'))
     order by (e.status = 'live') desc, e.start_at limit 12`);
  return json({ events: rows });
});
