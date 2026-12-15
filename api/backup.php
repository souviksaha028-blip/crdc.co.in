<?php
// FILE #1034 · API: database backup before an upgrade (command line only) · see docs/FILE-MAP.md
//
//   php /home/<user>/domains/<domain>/public_html/api/backup.php
// Writes an SQL dump of the site's database (tables and rows, in plain PHP: no shell tools
// needed) to backups/ next to the settings file, outside public_html, and prints its size.
// Restore with: mysql <database> < backups/crdc-<date>.sql. Never served on the web.
declare(strict_types=1);

if (PHP_SAPI !== 'cli') { http_response_code(404); exit; }

try {
    $path = getenv('CRDC_CONFIG') ?: dirname(__DIR__, 2) . '/crdc-config.php';
    $cfg = require $path;
    $d = $cfg['db'];
    $pdo = new PDO("mysql:host={$d['host']};port=" . ($d['port'] ?? 3306) . ";dbname={$d['name']};charset=utf8mb4", $d['user'], $d['pass'],
        [PDO::ATTR_ERRMODE => PDO::ERRMODE_EXCEPTION]);
    $dir = dirname($path) . '/backups';
    if (!is_dir($dir)) mkdir($dir, 0700, true);
    $file = $dir . '/crdc-' . gmdate('Ymd-His') . '.sql';
    $out = fopen($file, 'wb');
    if (!$out) throw new RuntimeException('cannot write ' . $file);
    fwrite($out, "-- CRDC database backup " . gmdate('c') . "\nSET NAMES utf8mb4;\nSET FOREIGN_KEY_CHECKS = 0;\n");
    $pdo->exec('START TRANSACTION WITH CONSISTENT SNAPSHOT');
    $tables = $pdo->query("SELECT table_name FROM information_schema.tables WHERE table_schema = DATABASE() AND table_type = 'BASE TABLE' ORDER BY table_name")->fetchAll(PDO::FETCH_COLUMN);
    $rows = 0;
    foreach ($tables as $t) {
        $create = $pdo->query("SHOW CREATE TABLE `$t`")->fetch(PDO::FETCH_NUM)[1];
        fwrite($out, "\nDROP TABLE IF EXISTS `$t`;\n$create;\n");
        $st = $pdo->query("SELECT * FROM `$t`", PDO::FETCH_NUM);
        $batch = [];
        foreach ($st as $r) {
            $batch[] = '(' . implode(',', array_map(fn($v) => $v === null ? 'NULL' : $pdo->quote((string) $v), $r)) . ')';
            $rows++;
            if (count($batch) >= 200) { fwrite($out, "INSERT INTO `$t` VALUES\n" . implode(",\n", $batch) . ";\n"); $batch = []; }
        }
        if ($batch) fwrite($out, "INSERT INTO `$t` VALUES\n" . implode(",\n", $batch) . ";\n");
    }
    $pdo->exec('COMMIT');
    fwrite($out, "\nSET FOREIGN_KEY_CHECKS = 1;\n");
    fclose($out);
    @chmod($file, 0600);
    echo 'backup ok: ', basename($file), ' — ', count($tables), ' tables, ', $rows, ' rows, ', round(filesize($file) / 1024), ' KB', PHP_EOL;
} catch (Throwable $e) {
    echo 'BACKUP FAILED: ', $e->getMessage(), PHP_EOL;
    exit(1);
}
