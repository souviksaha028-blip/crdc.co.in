<?php
// FILE #1032 · API: database backup before an upgrade (command line only) · see docs/FILE-MAP.md
//
//   php /home/<user>/domains/<domain>/public_html/api/backup.php
// Writes a mysqldump of the site's database to backups/ next to the settings file (outside
// public_html), named by date and time, and prints its size. Never served on the web.
declare(strict_types=1);

namespace Crdc;

if (PHP_SAPI !== 'cli') { http_response_code(404); exit; }

$path = getenv('CRDC_CONFIG') ?: dirname(__DIR__, 2) . '/crdc-config.php';
$cfg = require $path;
$d = $cfg['db'];
$dir = dirname($path) . '/backups';
if (!is_dir($dir)) mkdir($dir, 0700, true);
$file = $dir . '/crdc-' . gmdate('Ymd-His') . '.sql';
putenv('MYSQL_PWD=' . $d['pass']);
$cmd = sprintf('mysqldump --single-transaction --routines --no-tablespaces -h %s -P %d -u %s %s --result-file=%s 2>&1',
    escapeshellarg((string) $d['host']), (int) ($d['port'] ?? 3306), escapeshellarg((string) $d['user']), escapeshellarg((string) $d['name']), escapeshellarg($file));
exec($cmd, $out, $code);
if ($code !== 0 || !is_file($file) || filesize($file) < 1000) { echo 'BACKUP FAILED: ', implode(' ', $out), PHP_EOL; exit(1); }
@chmod($file, 0600);
echo 'backup ok: ', basename($file), ' (', round(filesize($file) / 1024), ' KB)', PHP_EOL;
