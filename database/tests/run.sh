#!/usr/bin/env bash
# FILE #921 · MySQL schema and data-copy test runner · see docs/FILE-MAP.md
# Checks database/mysql/schema.sql and the Supabase -> MySQL copy end to end:
#   1. throwaway PostgreSQL with supabase/schema.sql + seed + test fixtures
#   2. throwaway MariaDB 11.4 and MySQL 8.0 (Docker) with database/mysql/schema.sql (run twice)
#   3. export with database/migrate/supabase_to_mysql.py, import, compare row counts
# Needs: PostgreSQL 15+ server binaries, Docker, python3 with psycopg and pymysql.
set -euo pipefail
ROOT="$(cd "$(dirname "$0")/../.." && pwd)"
PGBIN="${PGBIN:-$(ls -d /usr/lib/postgresql/*/bin | sort -V | tail -1)}"
TMP="$(mktemp -d)"; PORT="${PORT:-55433}"
as_pg() { if [ "$(id -u)" = 0 ]; then su postgres -s /bin/bash -c "$*"; else bash -c "$*"; fi; }
cleanup() {
  as_pg "'$PGBIN/pg_ctl' -D $TMP/data stop -m immediate" >/dev/null 2>&1 || true
  docker rm -f crdc-test-mariadb crdc-test-mysql >/dev/null 2>&1 || true
  rm -rf "$TMP"
}
trap cleanup EXIT
chown -R postgres "$TMP" 2>/dev/null || true

docker run -d --name crdc-test-mariadb -e MARIADB_ROOT_PASSWORD=pw -e MARIADB_DATABASE=crdc -p 33071:3306 mariadb:11.4 >/dev/null
docker run -d --name crdc-test-mysql   -e MYSQL_ROOT_PASSWORD=pw   -e MYSQL_DATABASE=crdc   -p 33072:3306 mysql:8.0 >/dev/null

as_pg "'$PGBIN/initdb' -D '$TMP/data' -U postgres -A trust >/dev/null"
as_pg "'$PGBIN/pg_ctl' -D '$TMP/data' -o '-p $PORT -k $TMP' -l '$TMP/log' start -w >/dev/null"
export PGOPTIONS="-c client_min_messages=warning"
PSQL="psql -h $TMP -p $PORT -U postgres -d postgres -v ON_ERROR_STOP=1 -q -o /dev/null"
$PSQL -f "$ROOT/supabase/tests/00_stub_supabase.sql"
$PSQL -f "$ROOT/supabase/schema.sql"
$PSQL -f "$ROOT/supabase/seed.sql"
$PSQL -f "$ROOT/database/tests/fixtures.sql"
PG_URL="postgresql://postgres@/postgres?host=$TMP&port=$PORT"
python3 -I "$ROOT/database/migrate/supabase_to_mysql.py" export --pg-url "$PG_URL" --out "$TMP/data.sql" >/dev/null

for spec in "crdc-test-mariadb mariadb 33071" "crdc-test-mysql mysql 33072"; do
  set -- $spec
  for i in $(seq 1 60); do docker exec "$1" "$2" -uroot -ppw -e "select 1" crdc >/dev/null 2>&1 && break; sleep 2; done
  for f in "$ROOT/database/mysql/schema.sql" "$ROOT/database/mysql/schema.sql" "$TMP/data.sql"; do
    docker exec -i "$1" "$2" -uroot -ppw crdc < "$f" 2> >(grep -v Warning >&2)
  done
  echo "== $2"
  python3 -I "$ROOT/database/migrate/supabase_to_mysql.py" verify --pg-url "$PG_URL" --mysql-url "mysql://root:pw@127.0.0.1:$3/crdc" | tail -1
  got="$(docker exec "$1" "$2" -uroot -ppw --default-character-set=utf8mb4 -N crdc -e \
    "select concat_ws('|', (select password_hash from users where email='admin@example.com'),
                           (select date_format(starts_at,'%Y-%m-%d %H:%i') from bookings limit 1),
                           (select customer_name from bookings limit 1),
                           (select value from counters where name='invoice'))" 2>/dev/null)"
  want='$2a$10$abcdefghijklmnopqrstuuJ5x3Bq1Vb5Vf6Qy0XfQ1m0n6vK6eD2a|2027-01-05 04:30|Cust 😀|2'
  [ "$got" = "$want" ] || { echo "Value check failed: $got"; exit 1; }
  echo "Values (password hash, UTC time, emoji, invoice counter) copied correctly."
done
echo "All MySQL migration tests passed."
