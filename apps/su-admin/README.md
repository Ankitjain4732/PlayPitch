# PlayPitch SU control panel

The super-user (SU) panel from plan v2 (`docs/PLAN.md`): sites (installations), their orgs, sending and taking back
credits, the push queue to sites, SU users with required 2FA, and the audit log. Next.js 16, Postgres 16, Tailwind
with shadcn/ui-style components. It runs on its own domain, apart from every betting site.

Credits are play money. Only the SU can create them, and they reach a site only through a signed push.

## Run it on a laptop

From the repo root, start Postgres and load the sample data first (see the root `README.md`). Then:

```bash
cd apps/su-admin
cp .env.example .env          # fill in the two keys: openssl rand -hex 32
npm install
set -a; . ./.env; set +a
npm run dev                   # http://localhost:3100
npm run worker                # in a second terminal: delivers credit pushes to sites
```

Sign in with an SU user from `SU_SEED_USERS`. The first sign-in asks for a new password, then for 2FA setup with an
authenticator app. On a fresh install without sample data, make the first SU user with
`npm run su:create-user -- you@example.com "Your Name"`.

## What is in it

| Page | Path |
| --- | --- |
| Sign in (password, then 2FA code) | /login |
| Forced password change | /change-password |
| Dashboard: credits held, active sites and orgs, waiting and failed pushes, silent sites, balance mismatches | / |
| Sites list with search and paging | /installations |
| Add site (key id and secret shown once) | /installations/new |
| Site detail: edit, activate, suspend, retire, rotate secret, orgs, add org | /installations/[id] |
| Org detail: balance and site-reported total, send or take back credits, last 10 ledger rows, owner login, settings | /installations/[id]/orgs/[orgId] |
| Credit ledger with filters and CSV export | /ledger |
| Push queue with retry | /outbox |
| SU users: add, suspend, unlock, reset password, reset 2FA | /users |
| Audit log | /audit |
| My account: 2FA setup and password | /account |

The JSON API behind them is under `app/api/` and matches the "SU API" table in the plan. Sites call
`POST /api/sites/v1/heartbeat`, signed with their key.

## Security, as built

- Passwords are argon2id. Five wrong tries lock an account for 15 minutes. Wrong email and wrong password get the same message.
- 2FA (TOTP) is required: until it is on, every page except My account and every API call is refused.
- Sessions last 12 hours. The cookie holds a random token; the database keeps only its SHA-256. Changing a password signs out other sessions.
- Writes are refused unless the `Origin` header matches the panel's own host, and cookies are `SameSite=Strict`.
- Site HMAC secrets and TOTP secrets are encrypted at rest with AES-256-GCM (`SU_ENCRYPTION_KEY`). A site secret is shown once.
- Calls to sites are signed (HMAC-SHA256 over method, path, timestamp, idempotency key and body hash) and can use mutual TLS (`SU_TLS_CERT`, `SU_TLS_KEY`, `SU_TLS_CA`).
- Credit moves run in `su.send_credits`: row locks, no balance below zero, the optional daily cap, and one ledger row and one push per idempotency key. The ledger is append-only.
- The push worker retries after 10 s, 1 m, 5 m and 30 m, then marks the push failed. If a site refuses a push for good (a 4xx answer), `su.reverse_push` writes the opposite ledger row so both sides match again.
- Rotating a secret keeps the old one valid for 24 hours.

## Tests

`test/e2e.test.ts` drives the real API against real databases: first sign-in, forced password change and 2FA, sites,
orgs, owner logins, credits, the push worker, reversals, retries, heartbeats, secret rotation, the ledger and CSV,
SU users, the audit log, lockout, and every page rendering.

Sites do not have their control API yet (that is the site admin step), so the test uses `test/dev-site-control.ts`,
a test-only stand-in that checks signatures the same way and writes to the site database through `core.su_apply`.

```bash
cp .env.example .env.test     # set both keys and SU_DEV_MODE=true
set -a; . ./.env.test; set +a
npm run test:reset-db         # drops and reloads both sample databases
npm run build && npm start &  # the test calls the running app on :3100
npm test
```

`SU_DEV_MODE=true` allows `http://localhost` site URLs and the sample data's unencrypted secrets. Never set it on a server.
