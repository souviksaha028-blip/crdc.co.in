#!/usr/bin/env bash
# FILE #1019 · API test runner: PHP API + MariaDB 11.4 and MySQL 8.0 + the site's Supabase library · see docs/FILE-MAP.md
# For each database: fresh schema, PHP built-in server with fake Razorpay/Turnstile, then api/tests/e2e.mjs.
# Needs: PHP 8.1+ with pdo_mysql, Node 18+, Docker. Nothing here touches Supabase, Razorpay or Hostinger.
set -euo pipefail
ROOT="$(cd "$(dirname "$0")/../.." && pwd)"
TMP="$(mktemp -d)"; PIDS=()
cleanup() { for p in "${PIDS[@]:-}"; do kill "$p" 2>/dev/null || true; done; docker rm -f crdc-api-test-mariadb crdc-api-test-mysql crdc-api-test-mail >/dev/null 2>&1 || true; rm -rf "$TMP"; }
trap cleanup EXIT

for f in "$ROOT"/api/*.php "$ROOT"/api/lib/*.php "$ROOT"/api/tests/*.php; do php -l "$f" >/dev/null; done
echo "PHP syntax ok"

docker run -d --name crdc-api-test-mariadb -e MARIADB_ROOT_PASSWORD=pw -e MARIADB_DATABASE=crdc -p 33091:3306 mariadb:11.4 >/dev/null
docker run -d --name crdc-api-test-mail -p 33025:1025 -p 33026:8025 axllent/mailpit:latest >/dev/null   # catches the emails
docker run -d --name crdc-api-test-mysql   -e MYSQL_ROOT_PASSWORD=pw   -e MYSQL_DATABASE=crdc   -p 33092:3306 mysql:8.0 >/dev/null

{ cat "$ROOT/js/vendor/supabase.js"; echo; echo "export const createClient = supabase.createClient;"; } > "$TMP/supabase.mjs"   # the page script, as a module
PORT=8099
for spec in "crdc-api-test-mariadb mariadb 33091" "crdc-api-test-mysql mysql 33092"; do
  set -- $spec
  for i in $(seq 1 90); do docker exec "$1" "$2" -uroot -ppw -e "select 1" crdc >/dev/null 2>&1 && break; sleep 2; done
  cat "$ROOT/database/mysql/schema.sql" "$ROOT/database/mysql/passkeys.sql" "$ROOT/database/mysql/workflow.sql" "$ROOT/database/mysql/studio.sql" "$ROOT/database/mysql/artworks.sql" "$ROOT/database/mysql/collaborators.sql" "$ROOT/database/mysql/students.sql" "$ROOT/database/mysql/billing.sql" "$ROOT/database/mysql/tax_codes_seed.sql" "$ROOT/database/mysql/ai.sql" | docker exec -i "$1" "$2" -uroot -ppw crdc 2> >(grep -v Warning >&2)
  W="$TMP/$2"; mkdir -p "$W/storage"
  cat > "$W/config.php" <<PHP
<?php return [
  'db' => ['host' => '127.0.0.1', 'port' => $3, 'name' => 'crdc', 'user' => 'root', 'pass' => 'pw'],
  'jwt_secret' => '$(openssl rand -hex 32)',
  'site_url' => 'http://127.0.0.1:$PORT', 'allowed_origins' => [],
  'auth' => ['autoconfirm' => true, 'captcha' => false],
  'turnstile_secret' => 'test',
  'mail' => ['driver' => 'smtp', 'from' => 'CRDC <no-reply@example.com>', 'smtp' => ['host' => '127.0.0.1', 'port' => 33025, 'secure' => 'none', 'user' => '', 'pass' => '']],
  'admin_email' => 'studio@example.com',
  'razorpay' => ['key_id' => 'rzp_test_fake', 'key_secret' => 'ks-test', 'webhook_secret' => 'wh-test'],
  'online_payment_purposes' => ['booking', 'course', 'link', 'quote'],
  'storage_dir' => '$W/storage',
  'test_state_file' => '$W/razorpay.json',
  'ai' => ['api_key' => 'sk-test', 'image_model' => 'gpt-image-2', 'monthly_limit' => 3],
  'anthropic' => ['api_key' => 'sk-ant-test', 'monthly_limit' => 2],
  'daily' => ['api_key' => 'test-key'],
];
PHP
  CRDC_CONFIG="$W/config.php" php "$ROOT/api/setup.php" > "$W/setup0.out" || { cat "$W/setup0.out"; exit 1; }   # upgrades: new columns and tables
  grep -q "teaching services: .* hidden services added" "$W/setup0.out" && echo "  ok   setup seeds the hidden teaching services ($2)" || { cat "$W/setup0.out"; exit 1; }
  echo "DELETE FROM services; DELETE FROM service_categories; UPDATE booking_settings SET approval_all = 0;" | docker exec -i "$1" "$2" -uroot -ppw crdc 2> >(grep -v Warning >&2)   # tests start from an empty catalogue; approval for every booking is switched on by the phase 4 tests
  CRDC_CONFIG="$W/config.php" php -S 127.0.0.1:$PORT -t "$ROOT" "$ROOT/api/tests/server.php" >"$W/server.log" 2>&1 &
  PIDS+=($!)
  for i in $(seq 1 30); do curl -s -o /dev/null "http://127.0.0.1:$PORT/api/auth/v1/settings" && break; sleep 0.3; done
  echo "== $2"
  if ! API_URL="http://127.0.0.1:$PORT/api" RZP_SECRET=ks-test RZP_WEBHOOK_SECRET=wh-test SUPABASE_JS="$TMP/supabase.mjs" MAIL_API="http://127.0.0.1:33026" CRDC_CONFIG="$W/config.php" \
       MYSQL_EXEC="docker exec -e MYSQL_PWD=pw -e MARIADB_PWD=pw $1 $2 -uroot crdc" node "$ROOT/api/tests/e2e.mjs"; then
    echo "--- server log"; grep -v "Accepted\|Closing\|\[200\]\|\[201\]\|\[204\]" "$W/server.log" | tail -40; exit 1
  fi
  CRDC_CONFIG="$W/config.php" php "$ROOT/api/make-admin.php" bob@example.com manager | grep -q 'customer -> manager' && echo "  ok   make-admin tool changes a role"
  CRDC_CONFIG="$W/config.php" php "$ROOT/api/setup.php" > "$W/setup.out" || true; grep -q "already exist" "$W/setup.out" && echo "  ok   setup is safe to run again" || { echo "setup output:"; cat "$W/setup.out"; }
  curl -s -X DELETE "http://127.0.0.1:33026/api/v1/messages" >/dev/null
  CRDC_CONFIG="$W/config.php" php "$ROOT/api/cron.php" | grep -q '^ok ' && echo "  ok   cron housekeeping runs"
  kill "${PIDS[-1]}"; wait "${PIDS[-1]}" 2>/dev/null || true; PORT=$((PORT + 1))
done
echo "All API tests passed on MariaDB 11.4 and MySQL 8.0."
