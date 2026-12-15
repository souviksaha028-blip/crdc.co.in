<?php
// FILE #1022 · API one-time setup on Hostinger: config file, database tables, self-check · see docs/FILE-MAP.md
//
// Run from the command line only (a one-off Hostinger cron job, or SSH):
//   php /home/<user>/domains/<domain>/public_html/api/setup.php
// 1. If the settings file was uploaded to api/private/, moves it OUTSIDE public_html
//    (two folders above api/), where index.php reads it. api/private/crdc-config-extra.php,
//    if present, is merged into it and deleted.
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
    // Extra settings (e.g. the mailbox password) uploaded to api/private/ are merged into the
    // settings file and the uploaded copy is deleted. Values already there are replaced.
    $extra = __DIR__ . '/private/crdc-config-extra.php';
    if (is_file($extra)) {
        $add = require $extra;
        $cur = require $target;
        if (!is_array($add) || !is_array($cur)) throw new \RuntimeException('settings files must return an array');
        $merged = array_replace_recursive($cur, $add);
        copy($target, $target . '.bak');
        @chmod($target . '.bak', 0600);
        $php = "<?php\n// CRDC settings. Lives OUTSIDE public_html. Never copy into GitHub. Updated by api/setup.php " . gmdate('Y-m-d H:i') . " UTC.\nreturn " . var_export($merged, true) . ";\n";
        if (file_put_contents($target, $php) === false) throw new \RuntimeException('could not write the settings file');
        unlink($extra);
        $say('extra settings merged: ' . implode(', ', array_keys($add)) . ' (previous file kept as crdc-config.php.bak)');
    }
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
    // Upgrades for databases made by an earlier version of schema.sql
    $chk = (string) $pdo->query("SELECT CHECK_CLAUSE FROM information_schema.CHECK_CONSTRAINTS WHERE CONSTRAINT_SCHEMA = DATABASE() AND CONSTRAINT_NAME = 'auth_tokens_purpose_chk'")->fetchColumn();
    if ($chk !== '' && !str_contains($chk, 'login_otp')) {
        $pdo->exec('ALTER TABLE auth_tokens DROP CONSTRAINT auth_tokens_purpose_chk');
        $pdo->exec("ALTER TABLE auth_tokens ADD CONSTRAINT auth_tokens_purpose_chk CHECK (purpose IN ('confirm_email', 'reset_password', 'login_otp'))");
        $say('database upgraded: sign-in codes allowed');
    }
    $hasPermCol = (int) $pdo->query("SELECT COUNT(*) FROM information_schema.columns WHERE table_schema = DATABASE() AND table_name = 'profiles' AND column_name = 'permissions'")->fetchColumn();
    if (!$hasPermCol) {
        $pdo->exec('ALTER TABLE profiles ADD COLUMN permissions VARCHAR(255) NULL AFTER role');
        $say('database upgraded: per-person staff access added');
    }
    foreach (['designation' => 'VARCHAR(120) NULL AFTER permissions', 'staff_type' => 'VARCHAR(20) NULL AFTER designation'] as $col => $def) {
        $has = (int) $pdo->query("SELECT COUNT(*) FROM information_schema.columns WHERE table_schema = DATABASE() AND table_name = 'profiles' AND column_name = '$col'")->fetchColumn();
        if (!$has) { $pdo->exec("ALTER TABLE profiles ADD COLUMN $col $def"); $say("database upgraded: staff $col added"); }
    }
    foreach (['is_active' => 'TINYINT(1) NOT NULL DEFAULT 1 AFTER staff_type', 'password_change_required' => 'TINYINT(1) NOT NULL DEFAULT 0 AFTER is_active'] as $col => $def) {
        $has = (int) $pdo->query("SELECT COUNT(*) FROM information_schema.columns WHERE table_schema = DATABASE() AND table_name = 'profiles' AND column_name = '$col'")->fetchColumn();
        if (!$has) { $pdo->exec("ALTER TABLE profiles ADD COLUMN $col $def"); $say("database upgraded: staff $col added"); }
    }
    // Per-action permissions (content.view, orders.status...) need more room than the old section list.
    $permType = (string) $pdo->query("SELECT DATA_TYPE FROM information_schema.columns WHERE table_schema = DATABASE() AND table_name = 'profiles' AND column_name = 'permissions'")->fetchColumn();
    if ($permType !== 'text') {
        $pdo->exec('ALTER TABLE profiles MODIFY permissions TEXT NULL');
        $say('database upgraded: per-action staff permissions');
    }
    // Activity log: who did what, where, before and after (the administrator's audit history).
    $auditCols = ['actor_name' => 'VARCHAR(200) NULL', 'actor_email' => 'VARCHAR(320) NULL', 'actor_type' => 'VARCHAR(20) NULL', 'section' => 'VARCHAR(40) NULL',
        'old_value' => 'JSON NULL', 'new_value' => 'JSON NULL', 'status' => 'VARCHAR(30) NULL', 'outcome' => "VARCHAR(10) NOT NULL DEFAULT 'ok'", 'ip' => 'VARCHAR(64) NULL'];
    $added = 0;
    foreach ($auditCols as $col => $def) {
        $has = (int) $pdo->query("SELECT COUNT(*) FROM information_schema.columns WHERE table_schema = DATABASE() AND table_name = 'audit_log' AND column_name = '$col'")->fetchColumn();
        if (!$has) { $pdo->exec("ALTER TABLE audit_log ADD COLUMN $col $def AFTER detail"); $added++; }
    }
    foreach (['audit_log_actor_idx' => '(actor, created_at)', 'audit_log_section_idx' => '(section, created_at)'] as $idx => $cols) {
        $has = (int) $pdo->query("SELECT COUNT(*) FROM information_schema.statistics WHERE table_schema = DATABASE() AND table_name = 'audit_log' AND index_name = '$idx'")->fetchColumn();
        if (!$has) $pdo->exec("ALTER TABLE audit_log ADD KEY $idx $cols");
    }
    if ($added) $say('database upgraded: activity log details added');
    $hadRevisions = (int) $pdo->query("SELECT COUNT(*) FROM information_schema.tables WHERE table_schema = DATABASE() AND table_name = 'content_revisions'")->fetchColumn();
    $pdo->exec((string) file_get_contents(dirname(__DIR__) . '/database/mysql/workflow.sql'));
    if (!$hadRevisions) $say('database upgraded: drafts, approvals and version history added');
    $hadPasskeys = (int) $pdo->query("SELECT COUNT(*) FROM information_schema.tables WHERE table_schema = DATABASE() AND table_name = 'passkeys'")->fetchColumn();
    $pdo->exec((string) file_get_contents(dirname(__DIR__) . '/database/mysql/passkeys.sql'));
    if (!$hadPasskeys) $say('database upgraded: passkey (Face ID) tables added');
    // Custom client bookings (CustomBooking.php): extra columns and statuses on bookings.
    $bookingCols = [
        'kind' => "VARCHAR(10) NOT NULL DEFAULT 'standard' AFTER code", 'title' => 'VARCHAR(300) NULL', 'description' => 'MEDIUMTEXT NULL', 'category' => 'VARCHAR(255) NULL',
        'duration_min' => 'INT NULL', 'client_location' => 'TEXT NULL', 'client_notes' => 'TEXT NULL', 'meeting_details' => 'TEXT NULL', 'special_instructions' => 'TEXT NULL',
        'pricing' => 'JSON NULL', 'deposit_paise' => 'INT NOT NULL DEFAULT 0', 'paid_paise' => 'INT NOT NULL DEFAULT 0', 'payment_terms' => 'TEXT NULL', 'payment_deadline' => 'DATETIME(6) NULL',
        'link_token_hash' => 'CHAR(64) NULL', 'link_token_enc' => 'TEXT NULL', 'link_created_at' => 'DATETIME(6) NULL', 'link_expires_at' => 'DATETIME(6) NULL',
        'link_sent_at' => 'DATETIME(6) NULL', 'link_viewed_at' => 'DATETIME(6) NULL', 'version' => 'INT NOT NULL DEFAULT 1', 'client_version' => 'INT NOT NULL DEFAULT 0',
        'change_log' => 'JSON NULL', 'client_messages' => 'JSON NULL', 'created_by' => 'CHAR(36) NULL', 'assigned_to' => 'CHAR(36) NULL', 'confirmed_at' => 'DATETIME(6) NULL',
    ];
    $addedB = 0;
    foreach ($bookingCols as $col => $def) {
        $has = (int) $pdo->query("SELECT COUNT(*) FROM information_schema.columns WHERE table_schema = DATABASE() AND table_name = 'bookings' AND column_name = '$col'")->fetchColumn();
        if (!$has) { $pdo->exec("ALTER TABLE bookings ADD COLUMN $col $def"); $addedB++; }
    }
    if ($addedB) {
        // Custom bookings may be drafts without a client account, a service or (yet) a time.
        $pdo->exec('ALTER TABLE bookings MODIFY user_id CHAR(36) NULL, MODIFY service_id CHAR(36) NULL, MODIFY starts_at DATETIME(6) NULL, MODIFY ends_at DATETIME(6) NULL, MODIFY blocked_until DATETIME(6) NULL');
        foreach (['bookings_status_chk', 'bookings_payment_status_chk', 'bookings_kind_chk'] as $c) {
            $has = (int) $pdo->query("SELECT COUNT(*) FROM information_schema.CHECK_CONSTRAINTS WHERE CONSTRAINT_SCHEMA = DATABASE() AND CONSTRAINT_NAME = '$c'")->fetchColumn();
            if ($has) $pdo->exec("ALTER TABLE bookings DROP CONSTRAINT $c");
        }
        $pdo->exec("ALTER TABLE bookings ADD CONSTRAINT bookings_status_chk CHECK (status IN ('pending_payment', 'pending_approval', 'confirmed', 'completed', 'cancelled', 'expired', 'rejected', 'no_show',
            'draft', 'link_generated', 'link_sent', 'viewed', 'change_requested', 'awaiting_payment', 'partially_paid', 'refunded'))");
        $pdo->exec("ALTER TABLE bookings ADD CONSTRAINT bookings_payment_status_chk CHECK (payment_status IN ('unpaid', 'paid', 'refund_pending', 'refunded', 'not_required', 'partially_paid'))");
        $pdo->exec("ALTER TABLE bookings ADD CONSTRAINT bookings_kind_chk CHECK (kind IN ('standard', 'custom'))");
        $pdo->exec('ALTER TABLE bookings ADD UNIQUE KEY bookings_link_uq (link_token_hash), ADD KEY bookings_staff_idx (created_by)');
        $say('database upgraded: custom bookings and private client links');
    }
    $hadMedia = (int) $pdo->query("SELECT COUNT(*) FROM information_schema.tables WHERE table_schema = DATABASE() AND table_name = 'media_assets'")->fetchColumn();
    $pdo->exec((string) file_get_contents(dirname(__DIR__) . '/database/mysql/studio.sql'));
    if (!$hadMedia) $say('database upgraded: Media Library and Creative Editor added');
    // Once: the Daily Journal and the Creative Editor became their own permission categories. Staff keep
    // what they could do before (journal posts were part of Content & Posts; images part of each section).
    $done = (int) $pdo->query("SELECT COUNT(*) FROM counters WHERE name = 'upgrade:studio-perms'")->fetchColumn();
    if (!$done) {
        $map = [
            'content.view' => ['journal.view'], 'content.create' => ['journal.create', 'journal.submit', 'media.writing'], 'content.edit_own' => ['journal.edit_own', 'journal.submit', 'media.writing'],
            'content.edit_all' => ['journal.edit_all', 'journal.submit', 'media.writing'], 'content.delete' => ['journal.delete_own'], 'content.categories' => ['journal.categories'],
            'content.media' => ['journal.upload_images', 'journal.upload_videos', 'media.upload', 'media.image', 'media.video', 'media.edit_own', 'media.library'],
        ];
        $mediaish = '/(\.media$|^artworks\.details$|^research\.(create|edit_own|edit_all)$|^pricing\.manage$|^courses\.manage$|^web_(founder|privacy)\.edit$)/';
        $writes = '/\.(create|edit|edit_own|edit_all|manage|details)$/';
        $n = 0;
        foreach ($pdo->query("SELECT id, permissions FROM profiles WHERE role NOT IN ('customer','admin') AND permissions IS NOT NULL")->fetchAll(\PDO::FETCH_ASSOC) as $p) {
            $tok = array_values(array_filter(array_map('trim', explode(',', (string) $p['permissions']))));
            $add = [];
            foreach ($tok as $t) {
                foreach ($map[$t] ?? [] as $x) $add[] = $x;
                if (preg_match($mediaish, $t)) array_push($add, 'media.upload', 'media.image', 'media.edit_own');
                if (preg_match($writes, $t)) $add[] = 'media.writing';
            }
            $new = array_values(array_unique(array_merge($tok, $add)));
            if ($new !== $tok) {
                $pdo->prepare('UPDATE profiles SET permissions = ? WHERE id = ?')->execute([implode(',', $new), $p['id']]);
                $n++;
            }
        }
        $pdo->exec("INSERT INTO counters (name, value) VALUES ('upgrade:studio-perms', 1)");
        $say("permissions upgraded: Daily Journal and Creative Editor access given to $n staff member(s) who had it before");
    }
    // Once: the menu item "Journal" is now called "Daily Journal" (only when it still has the old name).
    if (!(int) $pdo->query("SELECT COUNT(*) FROM counters WHERE name = 'upgrade:journal-nav'")->fetchColumn()) {
        $nav = $pdo->query("SELECT value FROM site_settings WHERE `key` = 'nav'")->fetchColumn();
        $items = is_string($nav) ? json_decode($nav, true) : null;
        if (is_array($items)) {
            $changed = false;
            $walk = function (array &$list) use (&$walk, &$changed) {
                foreach ($list as &$it) {
                    if (($it['href'] ?? '') === 'journal.html' && ($it['label'] ?? '') === 'Journal') { $it['label'] = 'Daily Journal'; $changed = true; }
                    if (isset($it['children']) && is_array($it['children'])) $walk($it['children']);
                }
            };
            $walk($items);
            if ($changed) {
                $st = $pdo->prepare("UPDATE site_settings SET value = ? WHERE `key` = 'nav'");
                $st->execute([json_encode($items, JSON_UNESCAPED_UNICODE | JSON_UNESCAPED_SLASHES)]);
                $say('menu: "Journal" renamed to "Daily Journal"');
            }
        }
        $pdo->exec("INSERT INTO counters (name, value) VALUES ('upgrade:journal-nav', 1)");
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
