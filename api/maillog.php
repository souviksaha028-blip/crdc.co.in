<?php
// FILE #1072 · API: the newest lines of the email log (command line only) · see docs/FILE-MAP.md
//
//   php /home/<user>/domains/<domain>/public_html/api/maillog.php [how many]
//   php …/api/maillog.php copy <address>    the administrator's second address for approval emails
//                                           (the same as on the Email log page; only with one administrator)
// To find out why an email did not arrive: when, what for, sent / failed / skipped, and the mail
// service's own words. Addresses are shortened. The list changes nothing. Never served on the web.
declare(strict_types=1);

if (PHP_SAPI !== 'cli') { http_response_code(404); exit; }

try {
    $cfg = require getenv('CRDC_CONFIG') ?: dirname(__DIR__, 2) . '/crdc-config.php';
    $d = $cfg['db'];
    $pdo = new PDO("mysql:host={$d['host']};port=" . ($d['port'] ?? 3306) . ";dbname={$d['name']};charset=utf8mb4", $d['user'], $d['pass'],
        [PDO::ATTR_ERRMODE => PDO::ERRMODE_EXCEPTION, PDO::ATTR_DEFAULT_FETCH_MODE => PDO::FETCH_ASSOC]);
    $short = fn(string $a) => mb_substr($a, 0, 2) . '…' . (strrchr($a, '@') ?: '');
    if (($argv[1] ?? '') === 'copy') {
        $to = strtolower(trim((string) ($argv[2] ?? '')));
        if (!filter_var($to, FILTER_VALIDATE_EMAIL)) throw new RuntimeException('not an email address');
        $ids = $pdo->query("SELECT id FROM profiles WHERE role = 'admin' AND COALESCE(is_active, 1) = 1")->fetchAll(PDO::FETCH_COLUMN);
        if (count($ids) !== 1) throw new RuntimeException(count($ids) . ' administrators: set it on the Email log page');
        $pdo->prepare('INSERT INTO notice_copies (user_id, email) VALUES (?, ?) ON DUPLICATE KEY UPDATE email = VALUES(email)')->execute([$ids[0], $to]);
        exit('approval emails also go to ' . $short($to) . PHP_EOL);
    }
    $n = min(100, max(1, (int) ($argv[1] ?? 20)));
    echo 'administrator address in the settings: ', ($cfg['admin_email'] ?? '') !== '' ? $short((string) $cfg['admin_email']) : 'none', PHP_EOL;
    foreach ($pdo->query("SELECT created_at, event, recipient, driver, status, error FROM email_log ORDER BY id DESC LIMIT $n") as $r) {
        echo implode(' | ', [substr($r['created_at'], 0, 19), $r['event'] ?? '-', $short($r['recipient']), $r['driver'], $r['status'], mb_substr((string) $r['error'], 0, 160)]), PHP_EOL;
    }
} catch (Throwable $e) {
    echo 'FAILED: ', $e->getMessage(), PHP_EOL;
    exit(1);
}
