#!/usr/bin/env bash
# P2 fix 25: build the throwaway CI database from the committed production schema.
# Never `drizzle push`: CI tests against what production actually has, so a
# missing hand-run ALTER shows up here (tests/p2Fix25SchemaDrift.test.ts).
set -euo pipefail

: "${DATABASE_URL:?DATABASE_URL must be set}"

# Guard: this script and the DB-backed tests write and delete rows. Refuse any
# database that is not the local CI container.
case "$DATABASE_URL" in
  postgres://*@localhost:*/cgp_ci|postgresql://*@localhost:*/cgp_ci|postgres://*@127.0.0.1:*/cgp_ci|postgresql://*@127.0.0.1:*/cgp_ci) ;;
  *) echo "::error::refusing to load schema into a non-CI database (expected .../cgp_ci on localhost)"; exit 1 ;;
esac

SCHEMA=sql/schema.sql
if [ ! -s "$SCHEMA" ]; then
  echo "::error::$SCHEMA is missing. Commit a schema-only dump of production (see the P2 wave 2 doc, fix 25)."
  exit 1
fi

# pg_dump 17 writes `SET transaction_timeout`, which Postgres 16 rejects; the
# public schema already exists in a fresh database.
grep -vE '^SET transaction_timeout|^CREATE SCHEMA public;|^ALTER SCHEMA public OWNER' "$SCHEMA" \
  | psql "$DATABASE_URL" -v ON_ERROR_STOP=1 --quiet --no-psqlrc >/dev/null

TABLES=$(psql "$DATABASE_URL" -tAc "SELECT count(*) FROM information_schema.tables WHERE table_schema = 'public'")
echo "[ci-db] loaded $SCHEMA: $TABLES public tables"
