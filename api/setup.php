<?php
// FILE #1022 · API one-time setup on Hostinger: config file, database tables, self-check · see docs/FILE-MAP.md
//
// Run from the command line only (a one-off Hostinger cron job, or SSH):
//   php /home/<user>/domains/<domain>/public_html/api/setup.php
// 1. If the settings file was uploaded to api/private/, moves it OUTSIDE public_html
//    (two folders above api/), where index.php reads it.
// 2. Creates the upload folder (storage_dir).
// 3. Creates the database tables from database/mysql/schema.sql if they do not exist yet.
// 4. With --seed: loads the starter content (database/mysql/seed.sql) if the site has no services yet.
// 5. Calls the site's own API once to check that it answers.
// Safe to run again: it never deletes data.
declare(strict_types=1);

namespace Crdc;

if (PHP_SAPI !== 'cli') { http_response_code(404); exit; }

require __DIR__ . '/index.php';

$say = function (string $s): void { echo $s, PHP_EOL; };
$target = getenv('CRDC_CONFIG') ?: dirname(__DIR__, 2) . '/crdc-config.php';
$uploaded = __DIR__ . '/private/crdc-config.php';

try {
    if (is_file($uploaded)) {
        if (!is_file($target)) {
            if (!rename($uploaded, $target)) throw new \RuntimeException('could not move the settings file');
            $say('settings file moved outside public_html');
        } else {
            unlink($uploaded);
            $say('settings file already in place; removed the uploaded copy');
        }
    }
    if (!is_file($target)) throw new \RuntimeException("no settings file at $target");
    @chmod($target, 0600);
    $cfg = config();

    $dir = (string) ($cfg['storage_dir'] ?? '');
    if ($dir === '') throw new \RuntimeException('storage_dir is not set');
    foreach (['', '/media', '/uploads'] as $sub) if (!is_dir($dir . $sub)) mkdir($dir . $sub, 0750, true);
    $say('upload folder ready');

    $d = $cfg['db'];
    $pdo = new \PDO("mysql:host={$d['host']};port=" . ($d['port'] ?? 3306) . ";dbname={$d['name']};charset=utf8mb4", $d['user'], $d['pass'], [
        \PDO::ATTR_ERRMODE => \PDO::ERRMODE_EXCEPTION, \PDO::MYSQL_ATTR_MULTI_STATEMENTS => true, \PDO::ATTR_EMULATE_PREPARES => true,
    ]);
    $has = (int) $pdo->query("SELECT COUNT(*) FROM information_schema.tables WHERE table_schema = DATABASE() AND table_name = 'users'")->fetchColumn();
    if ($has) {
        $say('database tables already exist; left unchanged');
    } else {
        $pdo->exec((string) file_get_contents(dirname(__DIR__) . '/database/mysql/schema.sql'));
        $say('database tables created');
    }
    if (in_array('--seed', $argv ?? [], true)) {
        $services = (int) $pdo->query('SELECT COUNT(*) FROM services')->fetchColumn();
        $users = (int) $pdo->query('SELECT COUNT(*) FROM users')->fetchColumn();
        if ($services === 0 && $users === 0) {
            $pdo->exec((string) file_get_contents(dirname(__DIR__) . '/database/mysql/seed.sql'));
            $say('starter content loaded: ' . (int) $pdo->query('SELECT COUNT(*) FROM services')->fetchColumn() . ' services');
        } else {
            $say('starter content skipped: the database already has content');
        }
    }
    $n = (int) $pdo->query('SELECT COUNT(*) FROM information_schema.tables WHERE table_schema = DATABASE()')->fetchColumn();
    $say("tables: $n; server: " . $pdo->query('SELECT VERSION()')->fetchColumn() . '; php: ' . PHP_VERSION);

    // The site answering through the web server (rewrite rules, front controller, database)
    $url = rtrim((string) $cfg['site_url'], '/');
    foreach (['/api/auth/v1/settings', '/api/rest/v1/services?select=id&limit=1', '/api/lib/Db.php', '/api/config.sample.php', '/database/mysql/schema.sql'] as $path) {
        $ch = curl_init($url . $path);
        curl_setopt_array($ch, [\CURLOPT_RETURNTRANSFER => true, \CURLOPT_TIMEOUT => 15, \CURLOPT_NOBODY => false]);
        curl_exec($ch);
        $say(sprintf('GET %-45s %d', $path, (int) curl_getinfo($ch, \CURLINFO_RESPONSE_CODE)));
        curl_close($ch);
    }
    $say('setup finished');
} catch (\Throwable $e) {
    $say('SETUP FAILED: ' . $e->getMessage());
    exit(1);
}
