# PlayPitch

The build plan is in [docs/PLAN.md](docs/PLAN.md).

| Part | Where |
| --- | --- |
| SU control panel and push worker | [apps/su-admin](apps/su-admin/README.md) |
| Betting site: homepage, shared login, site admin panel, player area, control API | [apps/site](apps/site/README.md) |
| Databases, sample data, simulator | `db/`, `scripts/` (below) |

Run every test: `./scripts/test-all.sh` (needs Postgres 16 on localhost; it resets the sample databases).

## Databases and sample data

PostgreSQL 16 schemas for the SU control plane and a site installation (plan v2), 30 days of sample data,
and a simulator that keeps the data moving in real time.

Credits are play money. Nothing here buys or cashes out credits.

## Run it

You need Docker and Node.js 20+.

```bash
cp .env.example .env            # set SU_SEED_USERS to the real SU logins
docker compose up -d            # Postgres 16 with playpitch_su and playpitch_site, plus Redis
npm install
set -a; . ./.env; set +a
npm run db:migrate              # applies db/su/*.sql and db/site/*.sql
npm run db:sample               # 30 days of sample data ending now (about a minute)
npm run db:check                # every balance matches its ledger; SU and site agree
SPEED=10 npm run simulate       # live cricket, casino rounds and bets; SPEED=1 is real pace
```

## Sample logins (dev only)

| Who | Login | Password |
| --- | --- | --- |
| SU users | from `SU_SEED_USERS` | from `SU_SEED_USERS` (must change at first login) |
| Demo org owner | admin@mail.com | `SAMPLE_STAFF_PASSWORD` |
| Demo org admin | admin2@mail.com | `SAMPLE_STAFF_PASSWORD` |
| Demo managers | manager1@mail.com, manager2@mail.com | `SAMPLE_STAFF_PASSWORD` |
| Second Org owner and manager | owner2@mail.com, manager3@mail.com | `SAMPLE_STAFF_PASSWORD` |
| Demo players (direct under the owner) | play1@mail.com, play2@mail.com, play3@mail.com | `SAMPLE_PLAYER_PASSWORD` |
| Other sample players | firstname.lastname@mail.com | `SAMPLE_PLAYER_PASSWORD` |

`seed-sample.js` and `simulate.js` refuse to run when `NODE_ENV=production`.

## What the sample data holds

- 1 installation with 2 orgs (Demo, Second Org). Second Org has football turned off, to show per-org settings.
- Owner, admin and managers, with manager floats; 25 players, one of them soft-deleted.
- SU pushes (credits and one debit) applied on the site through `core.su_apply`, with outbox rows marked applied.
- Game hierarchy: Cricket (T20 Men, T20 Women, Big Bash League), Football (Premier League, Indian Super League),
  Casino (Roulette, Teen Patti).
- About 60 cricket matches played ball by ball, with match odds, session and fancy markets whose versions move
  every over, and a few matches live right now. Football matches and about 500 casino rounds.
- About 4,000 bets, settled through the same functions the app will use, plus rejected bet requests
  (`rate_changed`, `suspended`). Around 12,000 ledger rows.

## Files

| Path | What it holds |
| --- | --- |
| `db/su/001_su.sql` | SU tables, append-only credit ledger, `su.send_credits` |
| `db/su/002_su_admin.sql` | Daily cap in `su.send_credits`, `su.reverse_push` for pushes a site refuses |
| `db/site/001_core.sql` | Orgs, staff, players, wallets, transfers, ledger, SU inbound, audit |
| `db/site/002_games.sql` | Game catalog, events, innings, ball events, markets and versions, bets |
| `db/site/003_logic.sql` | Partitions, role rules, `core._move`, `core.su_apply`, `core.staff_transfer`, `bets.place_bet`, settlement, views |
| `db/site/004_app_security.sql` | Web and control database roles, Row-Level Security, no-mint rules, `core.close_player` |
| `scripts/lib/engine.js` | Cricket simulation, line moves, random bets, top-ups |
| `scripts/seed-sample.js` | Builds the 30 days of history |
| `scripts/simulate.js` | Keeps it running |
| `scripts/check.js` | Balance and SU-to-site reconciliation checks |
| `apps/su-admin/` | SU control panel (Next.js) and its credit push worker |
| `apps/site/` | Betting site (Next.js) and its control API |
| `scripts/test-all.sh` | Resets the sample databases and runs every end-to-end test |
| `docs/PLAN.md` | Build plan v2 for the SU and site admin panels |

## Handy queries

```sql
select * from core.player_list order by credits desc;                         -- admin players list
select * from core.player_ledger where player_id = '<id>' order by created_at desc limit 10;
select * from bets.player_game_summary where player_id = '<id>' order by start_at desc;
select * from core.report_daily where org_id = '<id>' order by day desc;
select * from core.balance_mismatches();                                       -- should be empty
```
