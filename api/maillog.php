<?php
// FILE #1072 · API: the newest lines of the email log (command line only) · see docs/FILE-MAP.md
//
//   php /home/<user>/domains/<domain>/public_html/api/maillog.php [how many]
// To find out why an email did not arrive: when, what for, sent / failed / skipped, and the mail
// service's own words. Addresses are shortened. Changes nothing. Never served on the web.
declare(strict_types=1);

if (PHP_SAPI !== 'cli') { http_response_code(404); exit; }

try {
    $cfg = require getenv('CRDC_CONFIG') ?: dirname(__DIR__, 2) . '/crdc-config.php';
    $d = $cfg['db'];
    $pdo = new PDO("mysql:host={$d['host']};port=" . ($d['port'] ?? 3306) . ";dbname={$d['name']};charset=utf8mb4", $d['user'], $d['pass'],
        [PDO::ATTR_ERRMODE => PDO::ERRMODE_EXCEPTION, PDO::ATTR_DEFAULT_FETCH_MODE => PDO::FETCH_ASSOC]);
    $n = min(100, max(1, (int) ($argv[1] ?? 20)));
    $short = fn(string $a) => mb_substr($a, 0, 2) . '…' . (strrchr($a, '@') ?: '');
    echo 'administrator address in the settings: ', ($cfg['admin_email'] ?? '') !== '' ? $short((string) $cfg['admin_email']) : 'none', PHP_EOL;
    foreach ($pdo->query("SELECT created_at, event, recipient, driver, status, error FROM email_log ORDER BY id DESC LIMIT $n") as $r) {
        echo implode(' | ', [substr($r['created_at'], 0, 19), $r['event'] ?? '-', $short($r['recipient']), $r['driver'], $r['status'], mb_substr((string) $r['error'], 0, 160)]), PHP_EOL;
    }
} catch (Throwable $e) {
    echo 'FAILED: ', $e->getMessage(), PHP_EOL;
    exit(1);
}
