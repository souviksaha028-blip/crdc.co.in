<?php
// FILE #1017 · API housekeeping, run by a Hostinger cron job (not from the web) · see docs/FILE-MAP.md
//
// hPanel → Advanced → Cron Jobs, every 5 minutes:
//   /usr/bin/php /home/<user>/domains/<domain>/public_html/api/cron.php
// Releases expired payment holds, and removes old sign-in attempts and ended sessions.
declare(strict_types=1);

namespace Crdc;

if (PHP_SAPI !== 'cli') {
    http_response_code(404);
    exit;
}

require __DIR__ . '/index.php';

try {
    $cfg = config();
    date_default_timezone_set('UTC');
    Db::connect($cfg);
    Ctx::asService(function () {
        Db::tx(fn () => Booking::expireStaleHolds());
        Db::run('DELETE FROM login_attempts WHERE created_at < UTC_TIMESTAMP(6) - INTERVAL 1 DAY');
        Db::run('DELETE FROM auth_sessions WHERE expires_at < UTC_TIMESTAMP(6)');
        Db::run('DELETE FROM auth_tokens WHERE expires_at < UTC_TIMESTAMP(6) - INTERVAL 1 DAY');
    });
    echo 'ok ', gmdate('c'), PHP_EOL;
} catch (\Throwable $e) {
    fwrite(STDERR, 'cron failed: ' . $e->getMessage() . PHP_EOL);
    exit(1);
}
