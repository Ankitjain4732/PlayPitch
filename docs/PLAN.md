# SU and site admin panels: build plan

Dec 18, 2026

This plan lists every table, column, page and endpoint for the SU control panel and each betting site. Nothing is built until you approve it.

## Decisions to confirm

Version 2 of the plan, after your review on 18 Dec. These decisions are agreed; the sections below follow them.

| Topic | Decision |
| --- | --- |
| Credits bought and redeemed | Admin entries only (“Credits added”, “Credits returned”). No payment gateway, no cash-out |
| Login | One Login button and one form for site staff and players. SU login is on its own domain |
| Organisations | One installation can host several organisations (operators), or just one. Every row carries `org_id`, and Row-Level Security keeps each org’s data and reports apart |
| Staff roles | **Owner** (the org’s site admin): adds admins, managers and players, sees the whole org. **Admin**: same as owner except billing with the SU. **Manager**: restricted, adds players only, sees only their own players, reports and menu items |
| Who sits where | Anyone created by a staff member is put in that staff member’s org automatically. Players created by a manager are tied to that manager |
| Password change | Only from the profile page (current and new password). No reset link on the login page. A locked-out user asks their admin or manager, who sets a temporary password that must be changed at next login |
| Games | Three levels: game type (Cricket, Football, Casino), game (T20 Men, T20 Women, BBL, Roulette), event (one match or one casino round). Bets and the ledger carry all three ids |
| Delete account | Soft delete; leftover credits go back to the org wallet with a ledger row |
| Credits | Whole numbers (bigint) |
| Code | This repository |

## How credits flow

Credits move in four hops: SU, org wallet, staff, player. Every hop is one database transaction with row locks and a ledger row on both sides. No balance can go below zero.

1. **SU sends credits to an org.** The SU picks an installation and an org on it, and writes a `credit_ledger` row (unique idempotency key) plus an outbox job, in one transaction.
2. **SU pushes to the site.** A worker sends the job to that site’s control API, signed and time-stamped. The site applies it once per idempotency key into that org’s wallet. Retries return the same result.
3. **Org wallet to player.** The owner or an admin gives credits to a player, or to a manager’s float. A manager gives credits to their own players from their float.
4. **Player plays.** Stakes go from the player wallet to the org’s house wallet; wins and refunds come back. Each move is a ledger row tagged with game type, game and event.

### Stopping fake or hacked credit

Only the SU can create credits. Nothing on a site, no user and no anonymous request, can add credits without either a signed SU push or a transfer out of an existing wallet. The layers:

1. **No mint anywhere on a site.** The site’s database function for credits only moves them between wallets. The single exception is the SU-push function, which the web app’s database role cannot call; only the separate control-API process has that role.
2. **Separate control API.** It runs as its own process on its own port, behind a firewall that accepts only the SU server’s fixed IP addresses. It is not reachable through the public site.
3. **Signed requests.** HMAC-SHA256 over method, path, timestamp, idempotency key and body hash. Wrong signature, unknown key, or a timestamp more than 300 seconds off is refused and logged.
4. **No replays.** Each idempotency key and request nonce is stored; a repeat returns the first result and never applies twice.
5. **Mutual TLS** between SU and site (each side has a certificate), so a stolen HMAC secret alone is not enough.
6. **Secrets encrypted at rest**, rotatable from the SU, and never shown again after creation.
7. **Every staff transfer is checked in the database**, not just in the app: role, org, manager-to-own-player, and balance. A bug or a forged browser request cannot move credits it is not allowed to.
8. **Limits and alerts.** Per-push and per-day caps per org on the site side, rate limits per staff member, and an SU alert when a site’s reported total differs from the SU ledger.
9. **2FA required** for SU users and site owners and admins.

## Reused from the earlier Free Hit work

The project zips hold a working Postgres 16 schema with tests (`freehit-platform`). Most of it carries over, including the multi-tenant design.

| Earlier piece | Kept as | Change |
| --- | --- | --- |
| `tenants`, `tenant_domains`, `tenant_settings` | `core.orgs`, `core.org_domains`, `core.org_settings` | Renamed to org; an installation can hold one or many |
| Reseller and manager hierarchy, `staff_check` trigger | `core.staff` with roles owner, admin, manager | Reseller becomes owner; admin role added |
| Row-Level Security per tenant, `app.set_context` | Same, keyed on `org_id` | Manager scoping also enforced in policies |
| `wallets`, `transfers`, `ledger_entries`, `idempotency_keys`, `app.move_coins` | `core` schema transfer logic | Mint removed; SU push is the only source |
| Append-only trigger, monthly partitions, `app.balance_mismatches()` | Same, on SU and site | None |
| `games`, `tenant_games`, `competitions`, `events` | `catalog.game_types`, `catalog.games`, `catalog.org_games`, `feed.events` | Three-level game hierarchy |
| `session_markets`, versions, `bet_requests`, `app.decide_next_bet()` | `feed` and `bets` schemas | Add org and game ids |
| `otp_codes` | Dropped | No reset link on login |
| `session-app` mock feed and bet worker | Kept for local testing | None |

## SU database (control plane)

The SU has its own Postgres with 7 tables in schema `su`. Every id is a uuid unless noted, and every time is `timestamptz`.

### su\_admins

| Column | Type | Notes |
| --- | --- | --- |
| id | uuid PK |  |
| email | citext unique | Seeded with the email from your message |
| password\_hash | text | argon2id only, never the plain password |
| name | text |  |
| totp\_secret | text, encrypted | Empty until 2FA is turned on |
| totp\_enabled | boolean | Default false |
| must\_change\_password | boolean | Default true for the seeded login |
| status | enum active, suspended |  |
| failed\_logins | int | Lock after 5 |
| locked\_until | timestamptz |  |
| last\_login\_at, created\_at, updated\_at | timestamptz |  |

### su\_sessions

| Column | Type | Notes |
| --- | --- | --- |
| id | uuid PK |  |
| admin\_id | uuid FK su\_admins |  |
| token\_hash | bytea unique | Cookie holds the token, the database only its SHA-256 |
| ip, user\_agent | inet, text |  |
| created\_at, expires\_at, revoked\_at | timestamptz | 12 hour expiry |

### installations

| Column | Type | Notes |
| --- | --- | --- |
| id | uuid PK |  |
| name | text | Shown in lists |
| domain | citext unique | Public site domain |
| api\_base\_url | text | Where the control API lives, https only |
| key\_id | text unique | Sent in every signed request |
| hmac\_secret | text, encrypted | Shown once on creation, then never again |
| prev\_hmac\_secret, secret\_rotated\_at | text, timestamptz | Old secret valid 24 hours after a rotation |
| status | enum pending, active, suspended, retired | Pushes only go to active sites |
| credit\_balance | bigint, check >= 0 | Sum of its orgs’ balances |
| last\_reported\_balance | bigint | Site wallet balance from the last heartbeat |
| last\_seen\_at, last\_reconciled\_at | timestamptz |  |
| contact\_name, contact\_email, notes | text |  |
| created\_by | uuid FK su\_admins |  |
| created\_at, updated\_at | timestamptz |  |

### installation\_orgs

| Column | Type | Notes |
| --- | --- | --- |
| id | uuid PK | Same id as core.orgs on the site |
| installation\_id | uuid FK installations |  |
| name, slug | text, citext | Unique slug per installation |
| primary\_domain | citext | The org’s own domain, if it has one |
| status | enum active, suspended | Suspended orgs get no pushes |
| credit\_balance | bigint, check >= 0 | Net credits sent minus taken back |
| last\_reported\_balance, last\_seen\_at | bigint, timestamptz | From the site’s status call |
| daily\_push\_cap | bigint | Optional limit per day |
| created\_at, updated\_at | timestamptz |  |

The SU creates the org here and the site creates the matching `core.orgs` row through a signed call, so both sides share the id.

### credit\_ledger (append-only)

| Column | Type | Notes |
| --- | --- | --- |
| id | bigint identity PK |  |
| installation\_id | uuid FK |  |
| org\_id | uuid FK installation\_orgs | Which org’s wallet |
| direction | enum credit, debit | Credit gives, debit takes back |
| amount | bigint, check > 0 |  |
| balance\_after | bigint, check >= 0 | The org’s credit\_balance after this row |
| idempotency\_key | text unique | Same key is never applied twice |
| note | text |  |
| created\_by | uuid FK su\_admins |  |
| created\_at | timestamptz |  |

Updates and deletes are blocked by a trigger. A mistake is fixed with a new row in the other direction.

### credit\_push\_outbox

| Column | Type | Notes |
| --- | --- | --- |
| id | uuid PK |  |
| ledger\_id | bigint FK credit\_ledger, unique | One push per ledger row |
| installation\_id | uuid FK |  |
| status | enum pending, sent, applied, failed |  |
| attempts | int | Back-off: 10 s, 1 m, 5 m, 30 m, then failed |
| next\_attempt\_at | timestamptz |  |
| response\_code, last\_error | int, text |  |
| site\_txn\_id | uuid | The site’s transfer id, from its reply |
| applied\_at, updated\_at | timestamptz |  |

If a push fails for good (for example, a debit when the site wallet is too low), the SU writes a reversing ledger row so both sides match again.

### su\_audit\_log

| Column | Type | Notes |
| --- | --- | --- |
| id | bigint identity PK |  |
| admin\_id | uuid |  |
| action | text | login, login\_failed, site\_created, secret\_rotated, credit\_sent, and so on |
| target\_type, target\_id | text, uuid |  |
| details | jsonb |  |
| ip | inet |  |
| created\_at | timestamptz |  |

## SU pages and API

The SU panel is a Next.js app on its own domain (for example su.yourdomain.com), with shadcn/ui.

### SU pages

| Page | Path | What it shows |
| --- | --- | --- |
| Login | /login | Email, password, then a 2FA code |
| Change password | /change-password | Forced on first login of each seeded account |
| Dashboard | / | Total credits issued, active sites and orgs, failed pushes, sites not seen in 10 minutes, balance mismatches |
| Sites list | /installations | Searchable table: name, domain, status, orgs, credit balance, last seen, actions (view, edit, suspend) |
| Add site | /installations/new | Name, domain, API URL, SU certificate. Shows the key id and secret once |
| Site detail | /installations/\[id\] | Site info, rotate secret, suspend, and its list of orgs with balances. Add org button |
| Org detail | /installations/\[id\]/orgs/\[orgId\] | Left: current balance and the site’s reported balance. Right: send or take back credits (amount, note). Below: last 10 ledger rows. Also creates the org’s first owner login |
| Credit ledger | /ledger | Every row, filter by site, org and date, CSV export |
| Push queue | /outbox | Pending and failed pushes, with a retry button |
| SU users | /users | List SU users, add one, suspend one |
| Audit log | /audit | Who did what, when |
| My account | /account | Change password, set up 2FA (QR code) |

### SU API (used by the SU panel)

| Method | Endpoint | Does |
| --- | --- | --- |
| POST | /api/auth/login | Email and password. Returns `needs_2fa` or sets the session cookie |
| POST | /api/auth/2fa | Checks the TOTP code |
| POST | /api/auth/logout | Revokes the session |
| POST | /api/account/password | Current and new password |
| POST | /api/account/2fa/setup, /api/account/2fa/enable | QR secret, then confirm with a code |
| GET, POST, PATCH | /api/users, /api/users/:id | SU users |
| GET | /api/dashboard | Totals for the dashboard |
| GET | /api/installations?q=&page= | Search and page sites |
| POST | /api/installations | Create a site, returns key id and secret once |
| GET, PATCH | /api/installations/:id | Read or edit a site |
| POST | /api/installations/:id/status | Activate, suspend or retire |
| POST | /api/installations/:id/rotate-secret | New secret, old one valid 24 hours |
| GET, POST | /api/installations/:id/orgs | List or create orgs on a site (pushed to the site) |
| PATCH | /api/installations/:id/orgs/:orgId | Rename, suspend, set daily cap |
| POST | /api/installations/:id/orgs/:orgId/owner | Create the org’s first owner login on the site |
| POST | /api/installations/:id/orgs/:orgId/credits | `{direction, amount, note, idempotency_key}` |
| GET | /api/installations/:id/orgs/:orgId/ledger?limit=10 | Last rows for one org |
| GET | /api/ledger?site=&org=&from=&to=&cursor= | All rows, also as CSV |
| GET | /api/outbox?status=, POST /api/outbox/:id/retry | Push queue |
| GET | /api/audit?cursor= | Audit log |

### Signed calls between SU and a site

Every call carries these headers. The receiver rejects a bad signature, a timestamp more than 300 seconds off, or a suspended site.

- `X-Key-Id`: the installation’s key id
- `X-Timestamp`: Unix seconds
- `X-Idempotency-Key`: the credit\_ledger key
- `X-Signature`: hex HMAC-SHA256 of `method + \n + path + \n + timestamp + \n + idempotency_key + \n + sha256(body)`

| Direction | Endpoint | Does |
| --- | --- | --- |
| SU to site | POST /api/control/v1/orgs | Create or update an org (same id as on the SU) |
| SU to site | POST /api/control/v1/orgs/:orgId/owner | Create the org’s first owner login |
| SU to site | POST /api/control/v1/orgs/:orgId/credits | `{su_ledger_id, direction, amount, note}`. Applies once and returns `{site_txn_id, org_wallet_balance}`. A repeat key returns the first answer |
| SU to site | GET /api/control/v1/status | Each org’s wallet balance and total in player wallets, for reconciling |
| Site to SU | POST /api/sites/v1/heartbeat | Every minute, signed the same way: version and org balances |

## Site database: core schema

Each installation has its own Postgres. Schema `core` holds orgs, people, wallets and the ledger. Every table except `installation_settings` has `org_id`, and Row-Level Security shows each signed-in user only their own org’s rows (a manager only their own players’ rows).

### core.installation\_settings (one row)

| Column | Type | Notes |
| --- | --- | --- |
| id | int PK, always 1 |  |
| su\_key\_id | text | Matches installations.key\_id on the SU |
| su\_hmac\_secret | text, encrypted |  |
| su\_base\_url | text | For the heartbeat |
| su\_allowed\_ips | inet\[\] | Only these may call the control API |
| updated\_at | timestamptz |  |

### core.orgs, core.org\_domains, core.org\_settings

| Table | Columns | Notes |
| --- | --- | --- |
| core.orgs | id (same as SU), slug unique, name, status (active, suspended), created\_at | Created only by a signed SU call |
| core.org\_domains | domain PK, org\_id, is\_primary | The login page works out the org from the domain |
| core.org\_settings | org\_id PK, site\_name, logo\_url, credit\_label, min\_stake, max\_stake, allow\_self\_signup, managers\_can\_credit, manager\_float\_enabled, branding jsonb, updated\_at | Each org brands and configures its own site |

### core.staff (owners, admins, managers)

| Column | Type | Notes |
| --- | --- | --- |
| id | uuid PK |  |
| org\_id | uuid FK orgs | Always the creator’s org, set by the database |
| role | enum owner, admin, manager |  |
| parent\_id | uuid FK staff | Who created them; empty only for the first owner |
| email | citext | Unique per org |
| password\_hash | text | argon2id |
| name, phone | text |  |
| permissions | jsonb | Room for fine-tuning a role later |
| totp\_secret, totp\_enabled | text encrypted, boolean | Required for owner and admin |
| must\_change\_password | boolean | True for new and reset accounts |
| status | enum active, suspended |  |
| failed\_logins, locked\_until | int, timestamptz |  |
| last\_login\_at, created\_at, updated\_at | timestamptz |  |

Who can create whom (enforced by a database trigger, not only the app):

| Creator | Can create |
| --- | --- |
| Owner | Admin, manager, player |
| Admin | Manager, player |
| Manager | Player (tied to that manager) |

### core.players

| Column | Type | Notes |
| --- | --- | --- |
| id | uuid PK |  |
| org\_id | uuid FK orgs | Always the creator’s org |
| manager\_id | uuid FK staff | Set when a manager creates the player; owner or admin can reassign |
| created\_by | uuid FK staff |  |
| username | citext | Unique per org |
| email | citext | Unique per org; used to log in |
| password\_hash | text | argon2id |
| must\_change\_password | boolean | True after a staff-set temporary password |
| display\_name, phone | text |  |
| avatar\_url | text | Profile image in S3 or R2 |
| status | enum active, suspended, deleted |  |
| deleted\_at | timestamptz | Soft delete: email and name replaced with placeholders |
| notes | text | Staff-only notes |
| failed\_logins, locked\_until | int, timestamptz |  |
| last\_login\_at, created\_at, updated\_at | timestamptz |  |

Trigram search index on username, email and display\_name keeps the list search fast.

### core.auth\_sessions

| Column | Type | Notes |
| --- | --- | --- |
| id | uuid PK |  |
| org\_id | uuid |  |
| subject\_type, subject\_id | enum staff or player, uuid |  |
| token\_hash | bytea unique |  |
| ip, user\_agent | inet, text |  |
| created\_at, expires\_at, revoked\_at | timestamptz | All sessions revoked on password change |

### core.wallets

| Column | Type | Notes |
| --- | --- | --- |
| id | uuid PK |  |
| org\_id | uuid |  |
| owner\_type | enum org, house, staff, player | org = credits from SU; house = stakes and payouts; staff = a manager’s float |
| owner\_id | uuid | Staff or player id; empty for org and house |
| balance | bigint | Check >= 0 except house |
| updated\_at | timestamptz |  |

### core.transfers

| Column | Type | Notes |
| --- | --- | --- |
| id | uuid PK |  |
| org\_id | uuid |  |
| kind | enum su\_credit, su\_debit, staff\_credit, staff\_debit, bet\_stake, bet\_win, bet\_refund, account\_closed |  |
| from\_wallet, to\_wallet | uuid FK wallets | Empty from\_wallet only for su\_credit |
| amount | bigint, check > 0 |  |
| idempotency\_key | text | Unique per org |
| actor\_type, actor\_id | enum su, staff, player, system; uuid |  |
| game\_type\_id, game\_id, event\_id, bet\_id | uuid | Set for bet moves |
| su\_ledger\_id | bigint | Set for SU moves |
| note | text |  |
| reverses | uuid FK transfers |  |
| created\_at | timestamptz |  |

### core.ledger\_entries (append-only, partitioned by month)

| Column | Type | Notes |
| --- | --- | --- |
| id | bigint identity | PK with created\_at |
| org\_id, wallet\_id, transfer\_id | uuid |  |
| entry\_type | enum credits\_added, credits\_returned, game\_stake, game\_win, game\_refund, account\_closed | What the player sees |
| amount | bigint, not 0 | Plus or minus |
| balance\_after | bigint |  |
| game\_type\_id, game\_id, event\_id, bet\_id | uuid | For per-game history |
| description | text | For example “Cricket, T20 Men, IND v AUS, 6 over runs Yes 52” |
| created\_at | timestamptz |  |

### core.su\_inbound and core.audit\_log

| Table | Columns | Notes |
| --- | --- | --- |
| core.su\_inbound | idempotency\_key PK, nonce unique, org\_id, su\_ledger\_id unique, direction, amount, transfer\_id, response jsonb, received\_at | A retry returns the stored response |
| core.audit\_log | id, org\_id, actor\_type, actor\_id, action, target\_type, target\_id, details jsonb, ip, created\_at | login, player\_created, credit\_added, password\_set, and so on |

### Reports

Report views (`report_players`, `report_staff`, `report_daily`) read through Row-Level Security, so an owner or admin sees the whole org, a manager sees only their own players, and no org ever sees another’s.

## Site database: games, feed and bets

Schema `catalog` holds the game hierarchy, `feed` holds live data from the game APIs, and `bets` holds bets and settlement. Ball data and bets are partitioned by month.

### Game hierarchy (catalog schema)

Three levels, so new sports and casino games fit without schema changes:

| Level | Table | Example rows |
| --- | --- | --- |
| 1. Game type | catalog.game\_types | Cricket, Football, Casino |
| 2. Game | catalog.games | Cricket: T20 Men, T20 Women, BBL. Football: EPL. Casino: Roulette, Teen Patti |
| 3. Event | feed.events | IND v AUS on 20 Dec; Roulette round 18452 |

| Table | Columns | Notes |
| --- | --- | --- |
| catalog.game\_types | id, code unique (cricket, football, casino), name, icon, status (active, hidden), sort\_order | Shared by all orgs |
| catalog.games | id, game\_type\_id, code unique, name, provider, provider\_ref, engine (sports\_feed, casino\_rng), config jsonb, status, sort\_order | One row per league or casino table |
| catalog.org\_games | org\_id, game\_id, enabled, min\_stake, max\_stake, config\_override jsonb | Each org turns games on or off and sets its own limits |

### feed tables

| Table | Columns | Notes |
| --- | --- | --- |
| feed.events | id, game\_type\_id, game\_id, provider, provider\_event\_id (unique with provider), title, team\_a, team\_b, venue, start\_at, status (scheduled, live, completed, abandoned), result jsonb, updated\_at | A match or a casino round |
| feed.innings | event\_id, innings\_no, batting\_team, runs, wickets, overs, target, updated\_at | Cricket only |
| feed.ball\_events | id, event\_id, innings\_no, over\_no, ball\_no, provider\_seq, batter, bowler, runs, extras, extra\_type, is\_wicket, wicket\_type, raw jsonb, received\_at | Partitioned; unique (event\_id, provider\_seq) ignores repeated feed messages |
| feed.markets | id, event\_id, game\_id, kind (match\_odds, session, fancy, casino), name, no\_line, yes\_line, no\_rate, yes\_rate, status (open, suspended, closed, settled, void), version, bet\_delay\_ms, max\_wait\_ms, result, settled\_at, updated\_at | Every change bumps version |
| feed.market\_versions | market\_id, version, status, lines and rates, changed\_at | Every version kept for disputes |

### bets tables

| Table | Columns | Notes |
| --- | --- | --- |
| bets.bet\_requests | id, org\_id, player\_id, market\_id, side, stake, seen\_version, seen\_line, seen\_rate, status (pending, accepted, rejected), reject\_reason (rate\_changed, suspended, closed, stale, insufficient\_balance), received\_at, due\_at, decided\_at, bet\_id | The queue; workers take due rows with FOR UPDATE SKIP LOCKED |
| bets.bets | id, org\_id, player\_id, manager\_id, game\_type\_id, game\_id, event\_id, market\_id, side, line, rate, stake, potential\_return, status (open, won, lost, void), payout, placed\_at, settled\_at | Partitioned by placed\_at; manager\_id copied for fast manager reports |
| bets.settlements | id, market\_id, result, settled\_by, settled\_at, bets\_count, total\_staked, total\_paid, note | One row per settled or voided market |
| bets.player\_game\_summary (view) | player\_id, game\_type, game, event, bets\_count, staked, returned, net | Feeds the player’s earnings page, grouped by type, game and event |

### How a session or fancy bet is accepted

The worker re-checks at the moment of placing. In one transaction it runs `UPDATE feed.markets ... WHERE id = ? AND version = seen_version AND status = 'open'`. Zero rows means the rate moved or the market is suspended, so the bet is rejected and the player sees “Place again at the new rate”. Otherwise the stake moves to the house wallet with a ledger row and the bet is written. The result reaches the player over WebSocket.

## Homepage, login and player pages

### Static homepage (index.html)

Plain HTML and CSS, no framework, so it loads fast and can be hosted anywhere.

- Header: logo and site name on the left, one **Login** button on the right (shows the player’s name and balance once signed in).
- Hero: headline, short line, “Live matches” button.
- Live and upcoming matches strip (filled by a small script from `/api/public/matches`; shows placeholders if empty).
- How it works: 3 steps.
- Footer: terms, privacy, responsible play, 18+ note.

### Shared login

The Login button opens one form (email and password). The server finds the org from the domain, then checks staff first, then players, within that org.

- Owner or admin: 2FA code, then to `/admin`.
- Manager: to `/admin`, with the restricted menu.
- Player: to `/account`.
- Anyone with a temporary password must set a new one before going further.
- Wrong email or password gets the same message either way; 5 failures lock the account for 15 minutes.
- No “Forgot password” link. A locked-out user contacts their admin or manager.

### Player account pages

| Page | Path | Fields and actions |
| --- | --- | --- |
| Overview | /account | Credits balance (large), email, profile image, display name, quick links |
| Profile | /account/profile | Upload or remove profile image (JPG or PNG, up to 2 MB, cropped square), display name, phone. Email shown read-only |
| Reset password | /account/password | Current password, new password, confirm. The only place a player changes their password. Signs out other devices |
| Transactions | /account/transactions | One ledger: date, type (Credits added, Game stake, Game win, Refund, Credits returned), match or note, amount (+ or -), balance after. Filters by type and date, 25 rows a page |
| Earnings per game | /account/games | Grouped by game type, then game, then event (for example Cricket, T20 Men, IND v AUS): bets, staked, returned, net. Filter by game type and game; click a row for its bets and ledger rows |
| Delete account | /account/delete | Shows the balance that will go back to the site, asks for the password and the word DELETE |

## Site admin pages

The admin area is built for speed: one list, one search box, few clicks. Owners, admins and managers share it, and the menu and data follow the role.

| Page | Path | Owner | Admin | Manager | What it shows |
| --- | --- | --- | --- | --- | --- |
| Dashboard | /admin | Yes | Yes | Own players only | Org wallet (or manager float), credits held by players, active players, bets today |
| Players | /admin/players | All | All | Own only | Search as you type (username, email, name). Columns: Username, Name, Email, Manager, Credits, Status, **Actions** (Edit, View, Delete). 50 a page |
| Add player | /admin/players/new | Yes | Yes | Yes | Username, email, display name, phone, temporary password, opening credits. Org (and manager, if a manager creates it) set automatically |
| View player | /admin/players/\[id\] | Yes | Yes | Own only | Read-only profile, full ledger, bets, per-game summary |
| Edit player | /admin/players/\[id\]/edit | Yes | Yes | Own only | Layout below |
| Delete player | Dialog | Yes | Yes | No | Confirm; leftover balance returns to the org wallet |
| Staff | /admin/staff | Yes | Managers only | No | List, add, edit, suspend admins and managers; give a manager a float |
| Org wallet | /admin/wallet | Yes | Yes | No | Balance and every credit from or to the SU |
| Reports | /admin/reports | Whole org | Whole org | Own players | Credits given, stakes, wins, net by day, game and player |
| Settings | /admin/settings | Yes | No | No | Site name, logo, credit label, stake limits, games on or off |
| My account | /admin/account | Yes | Yes | Yes | Change password, 2FA |
| Audit log | /admin/audit | Yes | Yes | No | Who did what, when |

### Edit player page layout

- **Top:** all player fields in a form: username, email, display name, phone, status (active or suspended), manager, profile image, staff notes, and a “Set temporary password” button. Save button.
- **Bottom left:** current credit balance in large type, and under it a small table of the last 10 credit and debit rows (date, type, amount, balance after, by whom).
- **Bottom right:** add credits box: amount, Add or Remove toggle, optional note, one button. The balance and the 10 rows update straight away without a reload. Remove cannot take the player below zero, and Add cannot take the org wallet (or a manager’s float) below zero.

## Site API

Every write that moves credits takes an `idempotency_key`, so a double click or a retry never moves credits twice.

| Method | Endpoint | Who | Does |
| --- | --- | --- | --- |
| POST | /api/auth/login | Anyone | Email and password; org from the domain. Returns `{role, needs_2fa, must_change_password, redirect}` |
| POST | /api/auth/2fa | Owner, admin | Checks the TOTP code |
| POST | /api/auth/first-password | Signed in with a temporary password | Sets a new password |
| POST | /api/auth/logout | Signed in | Revokes the session |
| GET | /api/public/games, /api/public/events | Anyone | Game types, games and live events for the homepage |
| GET, PATCH | /api/me | Player | Profile read and edit |
| POST, DELETE | /api/me/avatar | Player | Upload or remove profile image |
| POST | /api/me/password | Player | Current and new password |
| GET | /api/me/ledger?type=&game\_type=&game=&from=&to=&cursor= | Player | Transactions page |
| GET | /api/me/games?game\_type=&game=, /api/me/games/:eventId | Player | Earnings per game, and one event’s detail |
| DELETE | /api/me | Player | Delete account (password required) |
| POST | /api/bets/session | Player | `{market_id, side, stake, seen_version, seen_line, seen_rate, idempotency_key}`, queued |
| WS | /ws | Player | Market updates, bet results, balance changes |
| GET | /api/admin/dashboard | Staff | Numbers scoped by role |
| GET | /api/admin/players?q=&status=&manager=&page= | Staff | Search; managers get only their own |
| POST | /api/admin/players | Staff | Create player in the caller’s org |
| GET, PATCH, DELETE | /api/admin/players/:id | Staff (delete: owner, admin) | View, edit, soft delete |
| POST | /api/admin/players/:id/credits | Staff | `{direction: add or remove, amount, note, idempotency_key}`. Returns new balance and last 10 rows |
| GET | /api/admin/players/:id/ledger?limit=10&cursor= | Staff | Player ledger |
| POST | /api/admin/players/:id/temp-password | Staff | Sets a temporary password that must be changed at next login |
| GET, POST, PATCH | /api/admin/staff, /api/admin/staff/:id | Owner; admin for managers | Manage admins and managers |
| POST | /api/admin/staff/:id/credits | Owner, admin | Give or take a manager’s float |
| POST | /api/admin/staff/:id/temp-password | Owner; admin for managers | Temporary password |
| GET | /api/admin/wallet, /api/admin/wallet/ledger | Owner, admin | Org wallet and history |
| GET | /api/admin/reports/:name?from=&to= | Staff | Reports, scoped by role |
| GET, PATCH | /api/admin/settings | Owner | Org settings and games on or off |
| POST | /api/admin/account/password, /api/admin/account/2fa | Staff | Own password and 2FA |
| GET | /api/admin/audit | Owner, admin | Audit log |
| POST | /api/control/v1/... | SU only | See the signed calls table above |

## Security and the seeded SU login

- **Seed accounts.** Every seeded password is hashed with argon2id when the seed runs, and only the hash is stored.

  | Account | Where | Seeded from | Notes |
  | --- | --- | --- | --- |
  | SU user 1 (your email) | SU | `SU_SEED_USERS` environment variable | Must change password at first login, then turn on 2FA |
  | SU user 2 (the second email you gave) | SU | Same variable | Same |
  | admin@mail.com | Demo site, org “Demo” | Dev seed file | Owner role, test only |
  | play1@mail.com, play2@mail.com, play3@mail.com | Demo site, org “Demo” | Dev seed file | Players with 1,000 test credits each |
- **Real passwords stay out of git.** The SU passwords come only from the environment. The test passwords from your message live in a dev-only seed that refuses to run when `NODE_ENV=production`, so they never reach a live site.
- **The SU password is weak and was shared in chat.** It is forced to change at first login, and I recommend 2FA right after.
- Passwords: argon2id for everyone. Minimum 8 characters, so the test password fits; I suggest 10 or more for real accounts.
- Sessions: random token in an HttpOnly, Secure, SameSite=Strict cookie; only its hash in the database. CSRF token on every form.
- Rate limits in Redis: login 5 a minute per IP and per account; credit moves 30 a minute per staff member.
- HMAC and TOTP secrets encrypted at rest with a key from the environment.
- Nightly job on SU and each site: recompute balances from the ledger and compare each org’s SU balance with the site’s report. Differences show on the SU dashboard.
- Profile images: type and size checked, re-encoded on upload, served from object storage.

## Build to-do list

Once you approve, I build in this order. Each step ends with tests passing and a short demo.

1. **Repo and tooling** (PlayPitch)
   - [ ] Monorepo: `apps/su`, `apps/site`, `apps/control` (site control API), `apps/home` (static HTML), `packages/db`, `packages/signing`
   - [ ] Docker Compose: SU Postgres, one demo site Postgres, Redis
   - [ ] `docs/CURRENT.md`: a short summary of the current version, kept up to date for later changes
2. **SU database and seed**
   - [ ] su\_admins, su\_sessions, installations, installation\_orgs, credit\_ledger, credit\_push\_outbox, su\_audit\_log
   - [ ] Append-only trigger on credit\_ledger
   - [ ] Seed the two SU users from the environment (argon2id, must change password)
3. **Site database**
   - [ ] `core`: installation\_settings, orgs, org\_domains, org\_settings, staff, players, auth\_sessions, wallets, transfers, ledger\_entries, su\_inbound, audit\_log
   - [ ] Row-Level Security per org, manager scoping, and the who-can-create-whom trigger
   - [ ] `catalog`: game\_types, games, org\_games; `feed`: events, innings, ball\_events, markets, market\_versions; `bets`: bet\_requests, bets, settlements, summary view
   - [ ] Transfer function: row locks, ledger rows both sides, no negative balance, no mint; port the earlier tests
   - [ ] Dev seed: org “Demo”, owner admin@mail.com, players play1 to play3
4. **Signed credit push and security**
   - [ ] HMAC sign and verify package with replay, clock-skew and wrong-key tests
   - [ ] Control API as its own process: orgs, owner, credits, status; IP allowlist and mutual TLS
   - [ ] SU outbox worker with retries and reversing rows; site heartbeat
   - [ ] Attack tests: unsigned, replayed, wrong org, manager crediting another manager’s player, negative amounts
5. **SU panel**
   - [ ] Login, 2FA, forced password change, SU users
   - [ ] Dashboard, sites, add site, site detail with orgs, org detail with send credits and last 10 rows
   - [ ] Credit ledger with CSV, push queue, audit log, my account
6. **Static homepage**
   - [ ] index.html with header Login button, hero, live events, how it works, footer
   - [ ] Shared login with redirect by role and forced first password change
7. **Site admin panel**
   - [ ] Players list with live search and Edit, View, Delete
   - [ ] Edit player: fields on top, balance and last 10 rows bottom left, add credits bottom right
   - [ ] Add and view player, delete dialog, staff management, manager floats, org wallet, reports, settings, audit
   - [ ] Role-based menu and data for owner, admin and manager
8. **Player account**
   - [ ] Overview, profile with image upload, change password
   - [ ] Transactions ledger and earnings by game type, game and event
   - [ ] Delete account
9. **Betting hookup**
   - [ ] Move the earlier session-market worker onto the new schemas; WebSocket updates
10. **Checks before handover**
    - [ ] End-to-end: SU sends 10,000 to org Demo, admin gives 1,000 to play1, play1 bets and wins, every ledger and balance matches
    - [ ] Nightly reconcile job on both sides
