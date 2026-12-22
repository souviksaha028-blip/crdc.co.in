<?php
// FILE #1024 · API health check on the server (settings, database, Razorpay keys, web answers) · see docs/FILE-MAP.md
//
// Command line only (a Hostinger cron job or SSH):  php .../public_html/api/check.php
// Prints OK / PROBLEM lines. Never prints a secret, only whether it is filled in and accepted.
declare(strict_types=1);

namespace Crdc;

if (PHP_SAPI !== 'cli') { http_response_code(404); exit; }

require __DIR__ . '/index.php';

$line = function (bool $ok, string $what): void { echo $ok ? 'OK       ' : 'PROBLEM  ', $what, PHP_EOL; };
try {
    $cfg = config();
    $line(true, 'settings file found outside public_html');
    $rz = $cfg['razorpay'] ?? [];
    foreach (['key_id', 'key_secret', 'webhook_secret'] as $k) {
        $v = (string) ($rz[$k] ?? '');
        $line($v !== '' && !str_contains($v, 'PASTE-') && !str_contains($v, 'CHANGE-ME'), "razorpay.$k is filled in");
    }
    $line(str_starts_with((string) ($rz['key_id'] ?? ''), 'rzp_test_'), 'razorpay key is a TEST key (expected on the test site)');

    Db::connect($cfg);
    foreach (['services', 'availability_rules', 'users', 'bookings', 'payments'] as $t) {
        echo '         rows in ', str_pad($t, 20), (int) Db::value("SELECT COUNT(*) FROM `$t`"), PHP_EOL;
    }
    $line(true, 'database connection');

    // Razorpay accepts the key id + secret (read-only call, creates nothing)
    $ch = curl_init('https://api.razorpay.com/v1/orders?count=1');
    curl_setopt_array($ch, [\CURLOPT_RETURNTRANSFER => true, \CURLOPT_TIMEOUT => 20, \CURLOPT_USERPWD => ($rz['key_id'] ?? '') . ':' . ($rz['key_secret'] ?? '')]);
    curl_exec($ch);
    $code = (int) curl_getinfo($ch, \CURLINFO_RESPONSE_CODE);
    curl_close($ch);
    $line($code === 200, "Razorpay accepts the key id and secret (HTTP $code)");

    $url = rtrim((string) $cfg['site_url'], '/');
    $expect = ['/' => 200, '/api/auth/v1/settings' => 200, '/api/rest/v1/services?select=id&limit=1' => 200,
        '/api/lib/Db.php' => 404, '/api/setup.php' => 404, '/database/mysql/schema.sql' => 404,
        '/api/backup.php' => 404, '/api/restore-check.php' => 404,
        // the web server refuses hidden files itself (403) before the site's own rules (404): both mean "not served"
        '/api/private/.htaccess' => [403, 404]];
    foreach ($expect as $path => $want) {
        $ch = curl_init($url . $path);
        curl_setopt_array($ch, [\CURLOPT_RETURNTRANSFER => true, \CURLOPT_TIMEOUT => 20]);
        curl_exec($ch);
        $code = (int) curl_getinfo($ch, \CURLINFO_RESPONSE_CODE);
        $err = curl_error($ch);
        curl_close($ch);
        $ok = in_array($code, (array) $want, true);
        $line($ok, "GET $path -> $code (want " . implode(' or ', (array) $want) . ')' . ($err !== '' ? " [$err]" : ''));
    }
} catch (\Throwable $e) {
    $line(false, 'check stopped: ' . $e->getMessage());
    exit(1);
}
