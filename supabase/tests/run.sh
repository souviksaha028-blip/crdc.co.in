#!/usr/bin/env bash
# FILE #916 · Database test runner · see docs/FILE-MAP.md
# Runs schema.sql and the test suite against a throwaway local PostgreSQL cluster.
# Usage: supabase/tests/run.sh   (requires PostgreSQL 15+ server binaries)
set -euo pipefail
HERE="$(cd "$(dirname "$0")" && pwd)"
PGBIN="${PGBIN:-$(ls -d /usr/lib/postgresql/*/bin | sort -V | tail -1)}"
TMP="$(mktemp -d)"; PORT="${PORT:-55432}"
trap 'as_pg "\"$PGBIN/pg_ctl\" -D $TMP/data stop -m immediate" >/dev/null 2>&1 || true; rm -rf "$TMP"' EXIT
chown -R postgres "$TMP" 2>/dev/null || true
as_pg() { if [ "$(id -u)" = 0 ]; then su postgres -s /bin/bash -c "$*"; else bash -c "$*"; fi; }
as_pg "'$PGBIN/initdb' -D '$TMP/data' -U postgres -A trust >/dev/null"
as_pg "'$PGBIN/pg_ctl' -D '$TMP/data' -o '-p $PORT -k $TMP' -l '$TMP/log' start -w >/dev/null"
export PGOPTIONS="-c client_min_messages=warning"
PSQL="psql -h $TMP -p $PORT -U postgres -d postgres -v ON_ERROR_STOP=1 -q"
$PSQL -f "$HERE/00_stub_supabase.sql"
$PSQL -f "$HERE/../schema.sql"
$PSQL -o /dev/null -f "$HERE/../schema.sql"   # must be re-runnable
$PSQL -o /dev/null -f "$HERE/10_tests.sql"
$PSQL -o /dev/null -f "$HERE/../seed.sql"
$PSQL -o /dev/null -f "$HERE/../seed.sql"   # starter content must be re-runnable too
echo "All database tests passed."
