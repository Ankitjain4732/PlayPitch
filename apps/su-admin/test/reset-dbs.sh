#!/usr/bin/env bash
# Recreates both sample databases (dev only): drop, migrate, seed. Run from apps/su-admin with the test env loaded.
set -euo pipefail
cd "$(dirname "$0")/../../.."
admin="${SU_DATABASE_URL%/*}/postgres"
psql -q "$admin" -c 'drop database if exists playpitch_su with (force)' -c 'drop database if exists playpitch_site with (force)' \
  -c 'create database playpitch_su' -c 'create database playpitch_site'
export SU_SEED_USERS="${SU_SEED_USERS:-su1@example.com:change-me-please,su2@example.com:change-me-too}"
SAMPLE_DAYS="${SAMPLE_DAYS:-3}" npm run -s db:migrate
SAMPLE_DAYS="${SAMPLE_DAYS:-3}" npm run -s db:sample > /dev/null
