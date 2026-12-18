# PlayPitch site

One betting-site installation from plan v2 (`docs/PLAN.md`): the static homepage with one Login button, the shared
login for staff and players, the site admin panel (owner, admin, manager), the player area, and the separate control
API that the SU uses to create orgs and send credits. Next.js 16 and Postgres 16. One installation can serve many orgs;
the org comes from the domain.

Credits are play money. They enter a site only through a signed SU push to the control API.

## Run it on a laptop

From the repo root, load the databases first (root `README.md`), then give the two app roles passwords:

```bash
psql "$SITE_DATABASE_URL" -c "alter role playpitch_web password 'pick-one'" -c "alter role playpitch_control password 'pick-another'"
cd apps/site
cp .env.example .env          # fill in both URLs and keys; SITE_DEV_MODE=true on a laptop
npm install
set -a; . ./.env; set +a
npm run dev                   # http://localhost:3000 serves the demo org (SITE_DEV_DOMAIN)
npm run control               # second terminal: control API on :4000, plus the heartbeat to the SU
```

Sample logins are in the root README (owner `admin@mail.com`, managers, players `play1@mail.com` and so on).
Owners and admins set up 2FA at their first login.

## Pages

| Who | Page | Path |
| --- | --- | --- |
| Anyone | Homepage (plain HTML and CSS), one Login button and form | / |
| Anyone | Terms, privacy, responsible play | /terms.html, /privacy.html, /responsible.html |
| Anyone | Login (also the 2FA step) | /login |
| Temp password | Set your own password | /first-password |
| Staff | Dashboard: wallet or float, credits held by players, active players, bets today | /admin |
| Staff | Players: search as you type, 50 a page, Edit, View, Delete | /admin/players |
| Staff | Add player (org and manager set automatically, opening credits) | /admin/players/new |
| Staff | View player: profile, per-game summary, bets, full ledger | /admin/players/[id] |
| Staff | Edit player: details on top; balance and last 10 credit rows bottom left; add or remove credits bottom right | /admin/players/[id]/edit |
| Owner, admin | Staff: add, edit, suspend, temporary password, manager float | /admin/staff |
| Owner, admin | Org wallet: balance, credits from and back to the SU, every move | /admin/wallet |
| Staff | Reports by day, game and player (managers see their own players) | /admin/reports |
| Owner | Settings: site name, logo, credit label, stake limits, games on or off | /admin/settings |
| Staff | My account: password, 2FA | /admin/account |
| Owner, admin | Audit log | /admin/audit |
| Player | Overview: balance, profile, recent activity | /account |
| Player | Profile: image (JPG or PNG up to 2 MB, cropped square), name, phone | /account/profile |
| Player | Reset password (the only place to change it) | /account/password |
| Player | Transactions, filters, 25 a page | /account/transactions |
| Player | Earnings per game: type, game, event, and each event's bets | /account/games |
| Player | Delete account (password and DELETE; balance goes back to the site) | /account/delete |

## Security, as built

- Two database roles (`db/site/004_app_security.sql`). The site app connects as `playpitch_web`: it cannot write
  wallets, transfers or ledger rows, cannot call `core.su_apply` or `core._move`, and cannot read the SU secret.
  Credit moves go through `core.web_staff_transfer` and `core.close_player`, which check role, org, manager-to-own-player
  and balances in the database. Only `playpitch_control` (the control API) can call `core.su_apply`.
- Row-Level Security on players, staff, wallets, ledger, transfers, sessions, audit, settings, org games and bets. Every
  request sets the org (from the domain), the role and the signed-in person. A manager sees only their own players and
  their wallets; a player sees only their own rows; no org sees another's. Views run as the caller.
- Triggers stop the web role from creating owners, creating staff or players as someone else, changing a player's
  manager as a manager, or letting a player change anything but their profile and password.
- Shared login: argon2id, the same message for a wrong email or password, 5 failures lock for 15 minutes, 2FA for owners
  and admins, temporary passwords must be changed, a password change signs out other sessions, no reset link.
- Sessions are per org: a cookie from one org's domain means nothing on another's.
- Writes need a same-origin `Origin` header. Profile images are decoded and re-encoded by sharp, so only real JPG or PNG
  images are kept.
- Control API: its own process and port, the SU's IP list (`core.installation_settings.su_allowed_ips`), optional
  mutual TLS (`CONTROL_TLS_*`), HMAC-SHA256 signatures with a 300-second window, one-time nonces, idempotency keys,
  and per-push and per-day caps. It sends a signed heartbeat with each org's total to the SU every minute.

## Tests

`scripts/test-all.sh` at the repo root resets the sample databases, starts everything and runs both test suites.
`test/site.e2e.test.ts` covers the homepage and landing pages, owner login with forced 2FA, adding and editing players,
credits (once per key, never below zero), temporary passwords, managers and their limits, admins, every admin and player
page rendering, profile images, deleting accounts, org isolation, Row-Level Security, the no-mint rules, lockout, the
control API (signatures, replays, idempotency), the full SU to site path, and the heartbeat reconciling.

## Not in this step

The live betting screens (placing session and fancy bets over WebSocket, the bet worker) are not built yet. The database
functions for them exist (`bets.place_bet`, settlement), and the simulator keeps sample bets flowing.
Profile images are stored on local disk (`UPLOAD_DIR`); swap `lib/storage.ts` for S3 or R2 in production.
