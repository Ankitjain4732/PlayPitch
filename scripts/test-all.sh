#!/usr/bin/env bash
# Runs every end-to-end test (SU panel, then site + control API + SU path) on freshly reset sample databases.
# Needs Postgres 16 on localhost with the postgres user. Dev-only keys; never use them anywhere real.
set -euo pipefail
root="$(cd "$(dirname "$0")/.." && pwd)"
export SU_DATABASE_URL="${SU_DATABASE_URL:-postgres://postgres@localhost:5432/playpitch_su}"
export SITE_DATABASE_URL="${SITE_DATABASE_URL:-postgres://postgres@localhost:5432/playpitch_site}"
pgbase="${SITE_DATABASE_URL%/*}"; pghost="${pgbase#*@}"
export SITE_WEB_DATABASE_URL="postgres://playpitch_web:web-test@${pghost}/playpitch_site"
export CONTROL_DATABASE_URL="postgres://playpitch_control:control-test@${pghost}/playpitch_site"
export SU_ENCRYPTION_KEY=$(printf '0%.0s' {1..63})1 SU_SESSION_SECRET=$(printf '0%.0s' {1..63})2
export SITE_ENCRYPTION_KEY=$(printf '0%.0s' {1..63})3 SITE_SESSION_SECRET=$(printf '0%.0s' {1..63})4
export SU_SECURE_COOKIES=false SU_DEV_MODE=true SITE_DEV_MODE=true TRUST_PROXY=true
# Fresh random passwords for the sample logins on every run.
export SAMPLE_STAFF_PASSWORD="Staff-$(openssl rand -hex 6)" SAMPLE_PLAYER_PASSWORD="Player-$(openssl rand -hex 6)"
export UPLOAD_DIR="$(mktemp -d)" SU_BASE_URL=http://localhost:3100 HEARTBEAT_MS=5000 NEXT_TELEMETRY_DISABLED=1

pids=()
cleanup() { for p in "${pids[@]}"; do kill "$p" 2>/dev/null || true; done; }
trap cleanup EXIT
reset() {
  bash "$root/apps/su-admin/test/reset-dbs.sh" > /dev/null
  psql -q "$SITE_DATABASE_URL" -c "alter role playpitch_web password 'web-test'" -c "alter role playpitch_control password 'control-test'"
}
wait_port() { for _ in $(seq 60); do curl -s -o /dev/null "http://localhost:$1" && return 0; sleep 0.5; done; echo "port $1 did not open"; exit 1; }

(cd "$root/apps/su-admin" && npx next build > /dev/null)
(cd "$root/apps/site" && npx next build > /dev/null)
reset
(cd "$root/apps/su-admin" && exec npx next start -p 3100 > /tmp/pp-su.log 2>&1) & pids+=($!)
wait_port 3100
(cd "$root/apps/su-admin" && npx tsx --test --test-concurrency=1 test/e2e.test.ts)

reset
(cd "$root/apps/site" && exec npx next start -p 3000 > /tmp/pp-site.log 2>&1) & pids+=($!)
(cd "$root/apps/site" && exec npx tsx control/server.ts > /tmp/pp-control.log 2>&1) & pids+=($!)
wait_port 3000
(cd "$root/apps/site" && npx tsx --test --test-concurrency=1 test/site.e2e.test.ts)
