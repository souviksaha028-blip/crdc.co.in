<?php
// FILE #1064 · API: backup restore test into a scratch database (command line only) · see docs/FILE-MAP.md
//
//   php /home/<user>/domains/<domain>/public_html/api/restore-check.php [backup-file.sql]
//
// Proves a backup can really be restored: loads the newest backups/crdc-*.sql (or the file named)
// into the SCRATCH database named in the settings file under 'restore_test' => ['name', 'user', 'pass'],
// then compares every table's row count and checksum with the live database and prints the result.
// Afterwards the scratch tables are emptied and dropped again, so no second copy of personal data stays.
// It refuses to run when the scratch database is the live one. Never served on the web (.htaccess).
declare(strict_types=1);

if (PHP_SAPI !== 'cli') { http_response_code(404); exit; }

/** Split our own dump into statements: ';' at a line end, outside '...' strings (backslash escapes). */
function statements(string $sql): Generator
{
    $buf = ''; $inStr = false; $n = strlen($sql);
    for ($i = 0; $i < $n; $i++) {
        $c = $sql[$i];
        $buf .= $c;
        if ($inStr) {
            if ($c === '\\' && $i + 1 < $n) { $buf .= $sql[++$i]; continue; }
            if ($c === "'") {
                if ($i + 1 < $n && $sql[$i + 1] === "'") { $buf .= $sql[++$i]; continue; }   // '' inside a string
                $inStr = false;
            }
            continue;
        }
        if ($c === "'") { $inStr = true; continue; }
        if ($c === '-' && $i + 1 < $n && $sql[$i + 1] === '-' && trim(substr($buf, 0, -1)) === '') {   // comment line
            $end = strpos($sql, "\n", $i); $i = $end === false ? $n : $end; $buf = ''; continue;
        }
        if ($c === ';' && ($i + 1 >= $n || $sql[$i + 1] === "\n")) {
            $s = trim(substr($buf, 0, -1)); $buf = '';
            if ($s !== '') yield $s;
        }
    }
    if ($inStr) throw new RuntimeException('the backup file ends inside a text value: it is cut off or damaged');
    if (trim($buf) !== '') yield trim($buf);
}

function connect(array $d): PDO
{
    return new PDO("mysql:host=" . ($d['host'] ?? '127.0.0.1') . ";port=" . ($d['port'] ?? 3306) . ";dbname={$d['name']};charset=utf8mb4", $d['user'], $d['pass'],
        [PDO::ATTR_ERRMODE => PDO::ERRMODE_EXCEPTION, PDO::ATTR_EMULATE_PREPARES => true]);
}

function tables(PDO $pdo): array
{
    return $pdo->query("SELECT table_name FROM information_schema.tables WHERE table_schema = DATABASE() AND table_type = 'BASE TABLE' ORDER BY table_name")->fetchAll(PDO::FETCH_COLUMN);
}

$scratch = null;
try {
    $path = getenv('CRDC_CONFIG') ?: dirname(__DIR__, 2) . '/crdc-config.php';
    $cfg = require $path;
    $live = $cfg['db'];
    $test = $cfg['restore_test'] ?? null;
    if (!is_array($test) || empty($test['name'])) throw new RuntimeException("no scratch database set: add 'restore_test' => ['name' => ..., 'user' => ..., 'pass' => ...] to the settings file");
    $test += ['host' => $live['host'] ?? '127.0.0.1', 'port' => $live['port'] ?? 3306];
    if ($test['name'] === $live['name'] && ($test['host'] ?? '') === ($live['host'] ?? '') && (int) $test['port'] === (int) ($live['port'] ?? 3306)) {
        throw new RuntimeException('the scratch database is the live database: refused');
    }
    $file = $argv[1] ?? null;
    if ($file === null) {
        $all = glob(dirname($path) . '/backups/crdc-*.sql') ?: [];
        sort($all);
        $file = end($all) ?: null;
    }
    if (!$file || !is_file($file)) throw new RuntimeException('no backup file found (run backup.php first)');

    $scratch = connect($test);
    $before = tables($scratch);
    foreach ($before as $t) if (!preg_match('/^[a-z0-9_]+$/', $t)) throw new RuntimeException('unexpected table in the scratch database: ' . $t);
    $t0 = microtime(true);
    $count = 0;
    $scratch->exec('SET NAMES utf8mb4');
    $scratch->exec('SET FOREIGN_KEY_CHECKS = 0');
    foreach (statements((string) file_get_contents($file)) as $s) { $scratch->exec($s); $count++; }
    $scratch->exec('SET FOREIGN_KEY_CHECKS = 1');
    $secs = round(microtime(true) - $t0, 1);

    // Compare with the live database: same tables, same rows. Tables that change all the time
    // (sign-in counters, page views, the history itself) may have grown since the backup was made.
    $db = connect($live);
    $liveT = tables($db); $restT = tables($scratch);
    $busy = ['audit_log', 'login_attempts', 'page_views', 'auth_sessions', 'notifications', 'email_log', 'auth_tokens'];
    $same = 0; $moved = []; $wrong = [];
    foreach ($liveT as $t) {
        if (!in_array($t, $restT, true)) { $wrong[] = "$t missing"; continue; }
        $a = (int) $db->query("SELECT COUNT(*) FROM `$t`")->fetchColumn();
        $b = (int) $scratch->query("SELECT COUNT(*) FROM `$t`")->fetchColumn();
        $ca = $db->query("CHECKSUM TABLE `$t`")->fetch(PDO::FETCH_NUM)[1];
        $cb = $scratch->query("CHECKSUM TABLE `$t`")->fetch(PDO::FETCH_NUM)[1];
        if ($a === $b && $ca === $cb) $same++;
        elseif (in_array($t, $busy, true)) $moved[] = "$t ($b in backup, $a now)";
        elseif ($a === $b) $moved[] = "$t (same rows, values changed since the backup)";
        else $wrong[] = "$t ($b in backup, $a now)";
    }
    foreach (array_diff($restT, $liveT) as $t) $moved[] = "$t (only in the backup)";

    echo 'restore test: ', basename($file), " loaded into the scratch database in {$secs}s ({$count} statements)", PHP_EOL;
    echo "tables identical to live: $same of " . count($liveT), PHP_EOL;
    if ($moved) echo 'changed since the backup (expected for busy tables): ', implode('; ', $moved), PHP_EOL;
    if ($wrong) echo 'DIFFERENT: ', implode('; ', $wrong), PHP_EOL;
    echo $wrong ? 'RESTORE CHECK: look at the differences above' : 'RESTORE CHECK OK', PHP_EOL;
} catch (Throwable $e) {
    echo 'RESTORE CHECK FAILED: ', $e->getMessage(), PHP_EOL;
    $failed = true;
} finally {
    // Leave no copy of the data behind in the scratch database.
    if ($scratch) {
        try {
            $scratch->exec('SET FOREIGN_KEY_CHECKS = 0');
            foreach (tables($scratch) as $t) $scratch->exec("DROP TABLE `$t`");
            echo 'scratch database emptied again', PHP_EOL;
        } catch (Throwable $e) {
            echo 'could not empty the scratch database: ', $e->getMessage(), PHP_EOL;
        }
    }
}
exit(empty($failed) ? 0 : 1);
