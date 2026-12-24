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
    // Artwork Management: categories -> series -> artworks, five status flags, "show price to public".
    $hadArtCats = (int) $pdo->query("SELECT COUNT(*) FROM information_schema.tables WHERE table_schema = DATABASE() AND table_name = 'artwork_categories'")->fetchColumn();
    $pdo->exec((string) file_get_contents(dirname(__DIR__) . '/database/mysql/artworks.sql'));
    $artCols = ['artist' => 'VARCHAR(255) NULL', 'story' => 'MEDIUMTEXT NULL', 'provenance' => 'MEDIUMTEXT NULL', 'notes' => 'MEDIUMTEXT NULL',
        'category_id' => 'CHAR(36) NULL', 'series_id' => 'CHAR(36) NULL', 'st_available' => 'TINYINT(1) NOT NULL DEFAULT 1', 'st_sold_out' => 'TINYINT(1) NOT NULL DEFAULT 0',
        'st_part_of_larger' => 'TINYINT(1) NOT NULL DEFAULT 0', 'st_enquiry_image' => 'TINYINT(1) NOT NULL DEFAULT 0', 'st_enquiry_price' => 'TINYINT(1) NOT NULL DEFAULT 0',
        'show_price' => 'TINYINT(1) NOT NULL DEFAULT 0'];
    $addedA = 0;
    foreach ($artCols as $col => $def) {
        $has = (int) $pdo->query("SELECT COUNT(*) FROM information_schema.columns WHERE table_schema = DATABASE() AND table_name = 'artworks' AND column_name = '$col'")->fetchColumn();
        if (!$has) { $pdo->exec("ALTER TABLE artworks ADD COLUMN $col $def"); $addedA++; }
    }
    foreach (['artworks_category_idx' => '(category_id, sort)', 'artworks_series_idx' => '(series_id, sort)'] as $idx => $cols) {
        $has = (int) $pdo->query("SELECT COUNT(*) FROM information_schema.statistics WHERE table_schema = DATABASE() AND table_name = 'artworks' AND index_name = '$idx'")->fetchColumn();
        if (!$has) $pdo->exec("ALTER TABLE artworks ADD KEY $idx $cols");
    }
    foreach (['artworks_category_fk' => 'FOREIGN KEY (category_id) REFERENCES artwork_categories(id) ON DELETE SET NULL',
              'artworks_series_fk' => 'FOREIGN KEY (series_id) REFERENCES artwork_series(id) ON DELETE SET NULL'] as $fk => $def) {
        $has = (int) $pdo->query("SELECT COUNT(*) FROM information_schema.TABLE_CONSTRAINTS WHERE CONSTRAINT_SCHEMA = DATABASE() AND TABLE_NAME = 'artworks' AND CONSTRAINT_NAME = '$fk'")->fetchColumn();
        if (!$has) $pdo->exec("ALTER TABLE artworks ADD CONSTRAINT $fk $def");
    }
    if (!$hadArtCats || $addedA) $say('database upgraded: artwork categories, series, status flags and price visibility');
    // Once: the old category / series words become real categories and series, and the old
    // availability and price display become the new flags. Nothing is removed.
    $convertArtworks = function () use ($pdo, $say): void {
        $uuid = function (): string { $b = random_bytes(16); $b[6] = chr((ord($b[6]) & 0x0f) | 0x40); $b[8] = chr((ord($b[8]) & 0x3f) | 0x80); return vsprintf('%s%s-%s-%s-%s-%s%s%s', str_split(bin2hex($b), 4)); };
        $slug = fn(string $s): string => trim((string) preg_replace('/[^a-z0-9]+/', '-', strtolower($s)), '-') ?: 'series';
        $labels = ['paintings' => 'Paintings', 'drawings' => 'Drawings', 'sculpture' => 'Sculptures', 'marble' => 'Marble artworks', 'limited' => 'Limited editions',
            'prints' => 'Prints', 'experimental' => 'Experimental artworks', 'research' => 'Research-based artworks'];
        $catIds = [];
        $sort = 0;
        $rows = $pdo->query('SELECT id, category, series, images, availability, price_mode FROM artworks')->fetchAll(\PDO::FETCH_ASSOC);
        $insCat = $pdo->prepare("INSERT INTO artwork_categories (id, slug, title, status, sort) VALUES (?, ?, ?, 'published', ?)");
        $insSer = $pdo->prepare("INSERT INTO artwork_series (id, slug, category_id, title, photos, videos, related_research, related_artworks, status, sort) VALUES (?, ?, ?, ?, '[]', '[]', '[]', '[]', 'published', ?)");
        $upd = $pdo->prepare('UPDATE artworks SET category_id = ?, series_id = ?, images = ?, st_available = ?, st_sold_out = ?, st_enquiry_price = ?, show_price = ? WHERE id = ?');
        $serIds = [];
        foreach ($rows as $r) {
            $cat = trim((string) $r['category']);
            $catId = null;
            if ($cat !== '') {
                if (!isset($catIds[$cat])) {
                    $found = $pdo->prepare('SELECT id FROM artwork_categories WHERE slug = ?'); $found->execute([$cat]);
                    $catIds[$cat] = $found->fetchColumn() ?: null;
                    if (!$catIds[$cat]) { $catIds[$cat] = $uuid(); $insCat->execute([$catIds[$cat], $cat, $labels[$cat] ?? ucfirst(str_replace('-', ' ', $cat)), ++$sort]); }
                }
                $catId = $catIds[$cat];
            }
            $ser = trim((string) $r['series']);
            $serId = null;
            if ($ser !== '') {
                $k = $cat . '|' . mb_strtolower($ser);
                if (!isset($serIds[$k])) {
                    $s0 = $slug($ser); $s = $s0;
                    for ($i = 2; ; $i++) { $q = $pdo->prepare('SELECT 1 FROM artwork_series WHERE slug = ?'); $q->execute([$s]); if (!$q->fetchColumn()) break; $s = $s0 . '-' . $i; }
                    $serIds[$k] = $uuid();
                    $insSer->execute([$serIds[$k], $s, $catId, $ser, count($serIds)]);
                }
                $serId = $serIds[$k];
            }
            $imgs = json_decode((string) $r['images'], true);
            $out = [];
            foreach (is_array($imgs) ? $imgs : [] as $i => $im) {
                $im = is_string($im) ? ['src' => $im] : (is_array($im) ? $im : []);
                if (empty($im['src'])) continue;
                $out[] = ['src' => (string) $im['src'], 'caption' => (string) ($im['caption'] ?? ''), 'view' => '', 'public' => true, 'cover' => $i === 0];
            }
            $sold = $r['availability'] === 'sold';
            $upd->execute([$catId, $serId, json_encode($out, JSON_UNESCAPED_UNICODE | JSON_UNESCAPED_SLASHES), $r['availability'] === 'available' ? 1 : 0, $sold ? 1 : 0,
                $r['price_mode'] === 'on_request' ? 1 : 0, $r['price_mode'] === 'fixed' ? 1 : 0, $r['id']]);
        }
        $say('artworks upgraded: ' . count($catIds) . ' categories and ' . count($serIds) . ' series made from ' . count($rows) . ' artwork(s)');
    };
    if (!(int) $pdo->query("SELECT COUNT(*) FROM counters WHERE name = 'upgrade:artwork-taxonomy'")->fetchColumn()) {
        $convertArtworks();
        $pdo->exec("INSERT INTO counters (name, value) VALUES ('upgrade:artwork-taxonomy', 1)");
    }
    // Once: "details, images & prices" became separate actions (images, price) plus categories & series.
    if (!(int) $pdo->query("SELECT COUNT(*) FROM counters WHERE name = 'upgrade:artwork-perms'")->fetchColumn()) {
        $n = 0;
        foreach ($pdo->query("SELECT id, permissions FROM profiles WHERE role NOT IN ('customer','admin') AND permissions IS NOT NULL")->fetchAll(\PDO::FETCH_ASSOC) as $p) {
            $tok = array_values(array_filter(array_map('trim', explode(',', (string) $p['permissions']))));
            if (!in_array('artworks.details', $tok, true)) continue;
            $new = array_values(array_unique(array_merge($tok, ['artworks.images', 'artworks.price'])));
            $pdo->prepare('UPDATE profiles SET permissions = ? WHERE id = ?')->execute([implode(',', $new), $p['id']]);
            $n++;
        }
        $pdo->exec("INSERT INTO counters (name, value) VALUES ('upgrade:artwork-perms', 1)");
        if ($n) $say("permissions upgraded: artwork images and prices kept for $n staff member(s)");
    }
    // Collaboration Management: collaborators (no login) and their profession categories.
    $hadCollab = (int) $pdo->query("SELECT COUNT(*) FROM information_schema.tables WHERE table_schema = DATABASE() AND table_name = 'collaborators'")->fetchColumn();
    $pdo->exec((string) file_get_contents(dirname(__DIR__) . '/database/mysql/collaborators.sql'));
    if (!$hadCollab) $say('database upgraded: collaborators and profession categories added');
    // Student Community: student profiles, guardian consent, MY STUDIO work and its history.
    $hadStudents = (int) $pdo->query("SELECT COUNT(*) FROM information_schema.tables WHERE table_schema = DATABASE() AND table_name = 'student_profiles'")->fetchColumn();
    $pdo->exec((string) file_get_contents(dirname(__DIR__) . '/database/mysql/students.sql'));
    if (!$hadStudents) $say('database upgraded: student community added');
    // GST & Invoice: HSN/SAC code table (starter list loaded once), code imports and manual bills.
    $hadBills = (int) $pdo->query("SELECT COUNT(*) FROM information_schema.tables WHERE table_schema = DATABASE() AND table_name = 'bills'")->fetchColumn();
    $pdo->exec((string) file_get_contents(dirname(__DIR__) . '/database/mysql/billing.sql'));
    if (!(int) $pdo->query('SELECT COUNT(*) FROM tax_codes')->fetchColumn()) {
        $pdo->exec((string) file_get_contents(dirname(__DIR__) . '/database/mysql/tax_codes_seed.sql'));
        $say('HSN/SAC codes: starter list loaded (' . (int) $pdo->query('SELECT COUNT(*) FROM tax_codes')->fetchColumn() . ' codes)');
    }
    if (!$hadBills) $say('database upgraded: GST & non-GST bills added');
    // Creative Editor: the AI Image Assistant's usage log (the key itself stays in this settings file).
    $hadAi = (int) $pdo->query("SELECT COUNT(*) FROM information_schema.tables WHERE table_schema = DATABASE() AND table_name = 'ai_jobs'")->fetchColumn();
    $pdo->exec((string) file_get_contents(dirname(__DIR__) . '/database/mysql/ai.sql'));
    if (!$hadAi) $say('database upgraded: AI Image Assistant usage log added');
    // Booking availability, consultants, consultancy & teaching services, classes and course sessions.
    $hadConsult = (int) $pdo->query("SELECT COUNT(*) FROM information_schema.tables WHERE table_schema = DATABASE() AND table_name = 'consultants'")->fetchColumn();
    $pdo->exec((string) file_get_contents(dirname(__DIR__) . '/database/mysql/consult.sql'));
    $addCols = function (string $table, array $cols) use ($pdo): int {
        $n = 0;
        foreach ($cols as $col => $def) {
            $st = $pdo->prepare('SELECT COUNT(*) FROM information_schema.columns WHERE table_schema = DATABASE() AND table_name = ? AND column_name = ?');
            $st->execute([$table, $col]);
            if (!(int) $st->fetchColumn()) { $pdo->exec("ALTER TABLE $table ADD COLUMN $col $def"); $n++; }
        }
        return $n;
    };
    $addCheck = function (string $table, string $name, string $expr) use ($pdo): void {
        $st = $pdo->prepare('SELECT COUNT(*) FROM information_schema.TABLE_CONSTRAINTS WHERE CONSTRAINT_SCHEMA = DATABASE() AND TABLE_NAME = ? AND CONSTRAINT_NAME = ?');
        $st->execute([$table, $name]);
        if (!(int) $st->fetchColumn()) $pdo->exec("ALTER TABLE $table ADD CONSTRAINT $name CHECK ($expr)");
    };
    $addIndex = function (string $table, string $name, string $cols) use ($pdo): void {
        $st = $pdo->prepare('SELECT COUNT(*) FROM information_schema.statistics WHERE table_schema = DATABASE() AND table_name = ? AND index_name = ?');
        $st->execute([$table, $name]);
        if (!(int) $st->fetchColumn()) $pdo->exec("ALTER TABLE $table ADD KEY $name $cols");
    };
    $addedC = $addCols('booking_settings', [
        'release_mode' => "VARCHAR(10) NOT NULL DEFAULT 'rolling'",   // rolling | weekly | monthly | custom
        'release_weekday' => 'TINYINT NOT NULL DEFAULT 5',            // weekly: the next week opens on this day (1 = Monday ... 7 = Sunday)
        'release_monthday' => 'TINYINT NOT NULL DEFAULT 25',          // monthly: the next month opens on this day of the month
        'release_until' => 'DATE NULL',                               // custom: bookings open up to this date
        'calendar_months' => 'INT NOT NULL DEFAULT 12',               // how far ahead clients can SEE the calendar
        'auto_assign' => 'TINYINT(1) NOT NULL DEFAULT 0',             // pick a free consultant automatically
    ]);
    $addedC += $addCols('service_categories', ['area' => "VARCHAR(20) NOT NULL DEFAULT 'consultancy'"]);
    $addedC += $addCols('services', [
        'format' => "VARCHAR(12) NOT NULL DEFAULT 'appointment'",     // appointment | class (book one session) | course (book all sessions)
        'group_mode' => "VARCHAR(12) NOT NULL DEFAULT 'individual'",  // individual | group
        'capacity' => 'INT NULL', 'sessions_count' => 'INT NULL', 'consultant_id' => 'CHAR(36) NULL',
        'window_days' => 'INT NULL', 'min_notice_hours' => 'INT NULL', 'start_times' => 'JSON NULL',
        'age_min' => 'INT NULL', 'age_max' => 'INT NULL',
        'payment_choice' => "VARCHAR(10) NOT NULL DEFAULT 'deposit'", // deposit (as set) | full | choice (the client chooses)
        'cancel_policy' => 'TEXT NULL', 'reschedule_policy' => 'TEXT NULL',
    ]);
    $addedC += $addCols('availability_rules', ['service_id' => 'CHAR(36) NULL', 'consultant_id' => 'CHAR(36) NULL']);
    $addedC += $addCols('availability_exceptions', ['end_date' => 'DATE NULL', 'yearly' => 'TINYINT(1) NOT NULL DEFAULT 0',
        'consultant_id' => 'CHAR(36) NULL', 'service_id' => 'CHAR(36) NULL']);
    $addedC += $addCols('bookings', ['consultant_id' => 'CHAR(36) NULL', 'session_id' => 'CHAR(36) NULL', 'series_id' => 'CHAR(36) NULL',
        'seats' => 'INT NOT NULL DEFAULT 1', 'participant' => 'JSON NULL', 'pay_option' => 'VARCHAR(10) NULL',
        'assigned_at' => 'DATETIME(6) NULL', 'assigned_by' => 'CHAR(36) NULL']);
    $addCheck('booking_settings', 'booking_settings_release_chk', "release_mode IN ('rolling','weekly','monthly','custom') AND release_weekday BETWEEN 1 AND 7 AND release_monthday BETWEEN 1 AND 28 AND calendar_months BETWEEN 1 AND 24 AND max_advance_days <= 730");
    $addCheck('services', 'services_format_chk', "format IN ('appointment','class','course') AND group_mode IN ('individual','group') AND payment_choice IN ('deposit','full','choice')");
    $addCheck('services', 'services_class_chk', '(capacity IS NULL OR capacity BETWEEN 1 AND 500) AND (sessions_count IS NULL OR sessions_count BETWEEN 1 AND 200) AND (window_days IS NULL OR window_days BETWEEN 1 AND 730)'
        . ' AND (min_notice_hours IS NULL OR min_notice_hours >= 0) AND (age_min IS NULL OR age_min BETWEEN 0 AND 120) AND (age_max IS NULL OR age_max BETWEEN 0 AND 120)');
    $addCheck('bookings', 'bookings_seats_chk', 'seats BETWEEN 1 AND 50');
    $addIndex('availability_rules', 'availability_rules_scope_idx', '(service_id, consultant_id, weekday)');
    $addIndex('availability_exceptions', 'availability_exceptions_scope_idx', '(consultant_id, date)');
    $addIndex('bookings', 'bookings_consultant_idx', '(consultant_id, starts_at)');
    $addIndex('bookings', 'bookings_session_idx', '(session_id)');
    $addIndex('bookings', 'bookings_series_idx', '(series_id)');
    if (!$hadConsult || $addedC) $say('database upgraded: booking availability, consultants, classes and course sessions');
    // Site structure: main headings (the four content folders and any the administrator adds), subheadings, the menu.
    $hadStructure = (int) $pdo->query("SELECT COUNT(*) FROM information_schema.tables WHERE table_schema = DATABASE() AND table_name = 'site_categories'")->fetchColumn();
    $pdo->exec((string) file_get_contents(dirname(__DIR__) . '/database/mysql/structure.sql'));
    $addedS = $addCols('entries', ['category_id' => 'CHAR(36) NULL']);
    $addIndex('entries', 'entries_category_idx', '(category_id, status, publish_at)');
    $seeded = Structure::seed($pdo);
    if (!$hadStructure || $addedS || $seeded) $say("database upgraded: site structure ($seeded categories added)");
    // Student posts: the homepage card design (background, side of the words, text colour), set by adult students or staff.
    if ($addCols('student_posts', ['layout' => 'JSON NULL'])) $say('database upgraded: student post designs');
    // Once: the homepage order of the master plan (Phase 2). A published Design Studio design keeps every section and
    // its styles; the opening, publications, journal and the new sections (students, working, papers, stats) move to the top.
    if (!(int) $pdo->query("SELECT COUNT(*) FROM counters WHERE name = 'upgrade:home-order-2'")->fetchColumn()) {
        $raw = $pdo->query("SELECT value FROM site_settings WHERE `key` = 'design:home'")->fetchColumn();
        $d = is_string($raw) ? json_decode($raw, true) : null;
        if (is_array($d) && !empty($d['sections']) && is_array($d['sections'])) {
            $top = ['opening', 'publications', 'journal', 'students', 'working', 'papers', 'stats'];
            $byKey = [];
            foreach ($d['sections'] as $sec) if (is_array($sec) && ($sec['type'] ?? '') === 'builtin') $byKey[$sec['key'] ?? ''] = $sec;
            $first = array_map(fn($k) => $byKey[$k] ?? ['id' => $k, 'type' => 'builtin', 'key' => $k, 'hidden' => false, 'locked' => false, 'content' => (object) [], 'style' => (object) []], $top);
            $rest = array_values(array_filter($d['sections'], fn($sec) => !(is_array($sec) && ($sec['type'] ?? '') === 'builtin' && in_array($sec['key'] ?? '', $top, true))));
            $d['sections'] = array_merge($first, $rest);
            $pdo->prepare("UPDATE site_settings SET value = ? WHERE `key` = 'design:home'")->execute([json_encode($d, JSON_UNESCAPED_SLASHES | JSON_UNESCAPED_UNICODE)]);
            $say('database upgraded: homepage design reordered (publications, journal, student collaborations, research, papers, numbers first)');
        }
        $pdo->exec("INSERT INTO counters (name, value) VALUES ('upgrade:home-order-2', 1)");
    }
    // Phase 3: founder's and collaborators' artwork, the four switches per collaborator, conservation requests, the gallery.
    $added3 = $addCols('collaborators', [
        'art_sale' => 'TINYINT(1) NOT NULL DEFAULT 0',        // may their artworks be offered for sale
        'art_public' => 'TINYINT(1) NOT NULL DEFAULT 1',      // may their artworks appear in the artwork section
        'art_gallery' => 'TINYINT(1) NOT NULL DEFAULT 1',     // may their pictures appear in the CRDC gallery
        'art_enquiries' => 'TINYINT(1) NOT NULL DEFAULT 1',   // may visitors send enquiries about their artworks
    ]);
    $added3 += $addCols('artworks', ['collaborator_id' => 'CHAR(36) NULL']);   // empty: the founder's artwork
    $added3 += $addCols('requests', ['project' => 'JSON NULL']);   // the commission portal's private project record (staff only)
    $addIndex('artworks', 'artworks_collaborator_idx', '(collaborator_id, status, sort)');
    $fk = $pdo->query("SELECT COUNT(*) FROM information_schema.TABLE_CONSTRAINTS WHERE CONSTRAINT_SCHEMA = DATABASE() AND TABLE_NAME = 'artworks' AND CONSTRAINT_NAME = 'artworks_collaborator_fk'")->fetchColumn();
    if (!(int) $fk) {
        $pdo->exec('UPDATE artworks SET collaborator_id = NULL WHERE collaborator_id IS NOT NULL AND collaborator_id NOT IN (SELECT id FROM collaborators)');
        $pdo->exec('ALTER TABLE artworks ADD CONSTRAINT artworks_collaborator_fk FOREIGN KEY (collaborator_id) REFERENCES collaborators(id) ON DELETE SET NULL');
    }
    // Conservation and restoration requests: a new kind of request (the check is replaced, never loosened otherwise).
    $kinds = "'commission', 'material', 'collaboration', 'research_submission', 'fellowship', 'enquiry', 'artwork_enquiry', 'interview', 'conservation'";
    $clause = (string) $pdo->query("SELECT CHECK_CLAUSE FROM information_schema.CHECK_CONSTRAINTS WHERE CONSTRAINT_SCHEMA = DATABASE() AND CONSTRAINT_NAME = 'requests_kind_chk'")->fetchColumn();
    if (!str_contains($clause, 'conservation')) {
        if ($clause !== '') $pdo->exec('ALTER TABLE requests DROP CONSTRAINT requests_kind_chk');
        $pdo->exec("ALTER TABLE requests ADD CONSTRAINT requests_kind_chk CHECK (kind IN ($kinds))");
        $added3++;
    }
    $hadGallery = (int) $pdo->query("SELECT COUNT(*) FROM information_schema.tables WHERE table_schema = DATABASE() AND table_name = 'gallery_items'")->fetchColumn();
    $pdo->exec((string) file_get_contents(dirname(__DIR__) . '/database/mysql/gallery.sql'));
    if ($added3 || !$hadGallery) $say("database upgraded: founder's and collaborators' artwork, conservation requests, gallery, commission projects");
    // Once: Art → Gallery opens the new Gallery manager; the homepage design gets "Collaborators' Artwork" after the journal.
    if (!(int) $pdo->query("SELECT COUNT(*) FROM counters WHERE name = 'upgrade:phase3'")->fetchColumn()) {
        $pdo->exec("UPDATE site_categories SET admin_href = 'gallery.html' WHERE slug = 'gallery' AND builtin = 1");
        $raw = $pdo->query("SELECT value FROM site_settings WHERE `key` = 'design:home'")->fetchColumn();
        $d = is_string($raw) ? json_decode($raw, true) : null;
        if (is_array($d) && !empty($d['sections']) && is_array($d['sections'])) {
            $has = false; $out = [];
            foreach ($d['sections'] as $sec) if (is_array($sec) && ($sec['key'] ?? '') === 'collabworks') $has = true;
            if (!$has) {
                foreach ($d['sections'] as $sec) {
                    $out[] = $sec;
                    if (is_array($sec) && ($sec['type'] ?? '') === 'builtin' && ($sec['key'] ?? '') === 'journal')
                        $out[] = ['id' => 'collabworks', 'type' => 'builtin', 'key' => 'collabworks', 'hidden' => false, 'locked' => false, 'content' => (object) [], 'style' => (object) []];
                }
                $d['sections'] = $out;
                $pdo->prepare("UPDATE site_settings SET value = ? WHERE `key` = 'design:home'")->execute([json_encode($d, JSON_UNESCAPED_SLASHES | JSON_UNESCAPED_UNICODE)]);
            }
        }
        $pdo->exec("INSERT INTO counters (name, value) VALUES ('upgrade:phase3', 1)");
    }
    // Once: the teaching categories and their services, hidden and without prices until the administrator sets them.
    // Also run again after the starter content (--seed), which empties the services table.
    $teaching = function () use ($pdo, $say): void {
        $n = 0;
        foreach (require dirname(__DIR__) . '/database/mysql/teaching_seed.php' as $cat) {
            $has = $pdo->prepare('SELECT COUNT(*) FROM service_categories WHERE slug = ?');
            $has->execute([$cat['slug']]);
            if (!(int) $has->fetchColumn()) {
                $pdo->prepare('INSERT INTO service_categories (id, slug, title, summary, is_active, sort, area) VALUES (UUID(), ?, ?, ?, 0, ?, ?)')
                    ->execute([$cat['slug'], $cat['title'], $cat['summary'], $cat['sort'], $cat['area']]);
            }
            foreach ($cat['services'] as $i => $s) {
                $slug = $cat['slug'] . '-' . trim((string) preg_replace('/[^a-z0-9]+/', '-', strtolower($s['title'])), '-');
                $dup = $pdo->prepare('SELECT COUNT(*) FROM services WHERE slug = ?');
                $dup->execute([$slug]);
                if ((int) $dup->fetchColumn()) continue;
                $pdo->prepare("INSERT INTO services (id, category, slug, title, summary, duration_min, pricing_type, modes, is_active, sort, format, group_mode, capacity, age_min, age_max)
                               VALUES (UUID(), ?, ?, ?, ?, ?, 'quote', ?, 0, ?, ?, ?, ?, ?, ?)")
                    ->execute([$cat['slug'], $slug, $s['title'], $s['summary'] ?? null, $s['duration'] ?? 60, json_encode($s['modes'] ?? ['in_person']), $i + 1,
                        $s['format'] ?? 'appointment', $s['group'] ?? 'individual', $s['capacity'] ?? null, $s['age_min'] ?? null, $s['age_max'] ?? null]);
                $n++;
            }
        }
        $pdo->exec("UPDATE service_categories SET area = 'consultancy' WHERE area IS NULL OR area = ''");
        $pdo->exec("INSERT IGNORE INTO counters (name, value) VALUES ('upgrade:teaching-services', 1)");
        if ($n) $say("teaching services: $n hidden services added (set prices, then make them visible)");
    };
    if (!(int) $pdo->query("SELECT COUNT(*) FROM counters WHERE name = 'upgrade:teaching-services'")->fetchColumn()) $teaching();
    // Phase 4: cities for in-person sessions, the approval and completion workflow, teacher accounts.
    $hadCities = (int) $pdo->query("SELECT COUNT(*) FROM information_schema.tables WHERE table_schema = DATABASE() AND table_name = 'cities'")->fetchColumn();
    $pdo->exec((string) file_get_contents(dirname(__DIR__) . '/database/mysql/cities.sql'));
    $added4 = $addCols('bookings', [
        'city_id' => 'CHAR(36) NULL',                       // in-person: the city chosen (cities.sql)
        'approved_at' => 'DATETIME(6) NULL', 'approved_by' => 'CHAR(36) NULL',
        'teacher_completed_at' => 'DATETIME(6) NULL',       // the assigned teacher or consultant confirmed "Class completed"
        'teacher_completed_by' => 'CHAR(36) NULL', 'completion_note' => 'TEXT NULL',
        'student_confirmed_at' => 'DATETIME(6) NULL',       // the client answered
        'student_response' => 'VARCHAR(10) NULL',           // confirmed | disputed
        'student_note' => 'TEXT NULL',
        'auto_completed_at' => 'DATETIME(6) NULL',          // nobody answered within the set number of days
    ]);
    $added4 += $addCols('booking_settings', [
        'approval_all' => 'TINYINT(1) NOT NULL DEFAULT 1',  // every paid booking waits for the administrator's approval
        'auto_complete_days' => 'INT NOT NULL DEFAULT 30',  // days after the teacher's confirmation before it completes by itself
    ]);
    $addIndex('bookings', 'bookings_completion_idx', '(status, teacher_completed_at)');
    $chk = (int) $pdo->query("SELECT COUNT(*) FROM information_schema.CHECK_CONSTRAINTS WHERE CONSTRAINT_SCHEMA = DATABASE() AND CONSTRAINT_NAME = 'bookings_response_chk'")->fetchColumn();
    if (!$chk) $pdo->exec("ALTER TABLE bookings ADD CONSTRAINT bookings_response_chk CHECK (student_response IS NULL OR student_response IN ('confirmed', 'disputed'))");
    $chk = (int) $pdo->query("SELECT COUNT(*) FROM information_schema.CHECK_CONSTRAINTS WHERE CONSTRAINT_SCHEMA = DATABASE() AND CONSTRAINT_NAME = 'booking_settings_auto_chk'")->fetchColumn();
    if (!$chk) $pdo->exec('ALTER TABLE booking_settings ADD CONSTRAINT booking_settings_auto_chk CHECK (auto_complete_days BETWEEN 1 AND 365)');
    if ($added4 || !$hadCities) $say('database upgraded: cities, booking approval and class completion');
    // Once: the three teaching categories take the names in the master plan (only where still the starter names).
    if (!(int) $pdo->query("SELECT COUNT(*) FROM counters WHERE name = 'upgrade:phase4'")->fetchColumn()) {
        $ren = $pdo->prepare('UPDATE service_categories SET title = ?, sort = ? WHERE slug = ? AND title = ?');
        foreach ([['Hobby Classes', 20, 'hobby-art', 'Hobby Art Classes'], ['Teaching for Kids', 21, 'children-art', 'Children’s Art Classes'], ['Teaching for School Students', 22, 'student-art', 'Student Art Teaching']] as $r) $ren->execute($r);
        $pdo->exec("INSERT INTO counters (name, value) VALUES ('upgrade:phase4', 1)");
    }
    // Phase 5: payment links for quotations, commissions, materials and other services; the email log.
    $hadLinks = (int) $pdo->query("SELECT COUNT(*) FROM information_schema.tables WHERE table_schema = DATABASE() AND table_name = 'payment_links'")->fetchColumn();
    $pdo->exec((string) file_get_contents(dirname(__DIR__) . '/database/mysql/paylinks.sql'));
    $added5 = 0;
    $clause = (string) $pdo->query("SELECT CHECK_CLAUSE FROM information_schema.CHECK_CONSTRAINTS WHERE CONSTRAINT_SCHEMA = DATABASE() AND CONSTRAINT_NAME = 'payments_purpose_chk'")->fetchColumn();
    if (!str_contains($clause, 'link')) {   // a payment on a 'link' (payment_links) is a new purpose; the check is replaced, never loosened otherwise
        if ($clause !== '') $pdo->exec('ALTER TABLE payments DROP CONSTRAINT payments_purpose_chk');
        $pdo->exec("ALTER TABLE payments ADD CONSTRAINT payments_purpose_chk CHECK (purpose IN ('booking', 'order', 'quote', 'course', 'link'))");
        $added5++;
    }
    if ($added5 || !$hadLinks) $say('database upgraded: payment links and the email log');
    // Addendum phase A: fuller registration details, proof that an email address was verified
    // (a code or a link, not automatic confirmation), and collaboration requests.
    $hadCollab = (int) $pdo->query("SELECT COUNT(*) FROM information_schema.tables WHERE table_schema = DATABASE() AND table_name = 'collaboration_requests'")->fetchColumn();
    $pdo->exec((string) file_get_contents(dirname(__DIR__) . '/database/mysql/accounts.sql'));
    $addedA = $addCols('profiles', [
        'first_name' => 'VARCHAR(80) NULL', 'middle_name' => 'VARCHAR(80) NULL', 'last_name' => 'VARCHAR(80) NULL',
        'birth_date' => 'DATE NULL', 'education' => 'VARCHAR(120) NULL', 'discipline' => 'VARCHAR(160) NULL',
    ]);
    $addedA += $addCols('users', ['email_verified_at' => 'DATETIME(6) NULL']);
    if ($addedA || !$hadCollab) $say('database upgraded: registration details, verified email addresses, collaboration requests');
    // Addendum phase C: Book a Teacher (a client may choose the teacher), paid and free demo classes, cash billing
    // that counts only once staff confirm the money was received, multi-day bookings (one group, one payment).
    $addedC2 = $addCols('services', [
        'teacher_choice' => "VARCHAR(10) NOT NULL DEFAULT 'assign'",   // assign (CRDC assigns) | choose (the client must choose) | either
        'demo' => "VARCHAR(10) NOT NULL DEFAULT 'none'",               // none | free | paid
        'demo_price_paise' => 'INT NULL', 'demo_duration_min' => 'INT NULL',
        'demo_limit' => 'INT NOT NULL DEFAULT 1',                      // demo classes per client and service
        'max_sessions' => 'INT NOT NULL DEFAULT 1',                    // times a client may book at once (multi-day booking)
        'cash_allowed' => 'TINYINT(1) NOT NULL DEFAULT 0',             // clients may choose to pay in cash at CRDC
    ]);
    $addedC2 += $addCols('bookings', [
        'booking_type' => "VARCHAR(10) NOT NULL DEFAULT 'regular'",    // regular | demo
        'payment_method' => 'VARCHAR(10) NULL',                         // online | cash | none (older bookings: NULL = online)
        'group_id' => 'CHAR(36) NULL', 'group_seq' => 'INT NULL',       // the sessions of one multi-day booking
        'cash_confirmed_by' => 'CHAR(36) NULL', 'cash_confirmed_at' => 'DATETIME(6) NULL', 'cash_receipt' => 'VARCHAR(120) NULL',
    ]);
    $addCheck('services', 'services_teacher_choice_chk', "teacher_choice IN ('assign', 'choose', 'either')");
    $addCheck('services', 'services_demo_chk', "demo IN ('none', 'free', 'paid') AND (demo_price_paise IS NULL OR demo_price_paise >= 0) AND demo_limit >= 1 AND max_sessions BETWEEN 1 AND 60");
    $addCheck('bookings', 'bookings_type_chk', "booking_type IN ('regular', 'demo')");
    $addCheck('bookings', 'bookings_method_chk', "payment_method IS NULL OR payment_method IN ('online', 'cash', 'none')");
    $addIndex('bookings', 'bookings_group_idx', '(group_id)');
    if ($addedC2) $say('database upgraded: Book a Teacher, demo classes, cash billing and multi-day bookings');
    // Addendum phase D: a GST treatment on every bill line (no blanket "non-GST bill"), HSN/SAC codes approved by an
    // administrator before use, the tax details frozen on each bill, documents kept with bills, bill templates, bill payment links.
    $hadTaxDocs = (int) $pdo->query("SELECT COUNT(*) FROM information_schema.tables WHERE table_schema = DATABASE() AND table_name = 'bill_templates'")->fetchColumn();
    $pdo->exec((string) file_get_contents(dirname(__DIR__) . '/database/mysql/taxdocs.sql'));
    $addedD = $addCols('tax_codes', ['treatment' => "VARCHAR(24) NOT NULL DEFAULT 'taxable'", 'approved_by' => 'CHAR(36) NULL', 'approved_at' => 'DATETIME(6) NULL']);
    $addedD += $addCols('bills', [
        'tax_meta' => 'JSON NULL',                                      // calculation method and treatment wording, frozen at issue
        'template_id' => 'CHAR(36) NULL',
        'payment_status' => "VARCHAR(10) NOT NULL DEFAULT 'unpaid'",    // unpaid | paid (only from a verified payment)
        'paid_paise' => 'INT NOT NULL DEFAULT 0', 'paid_at' => 'DATETIME(6) NULL', 'paylink_id' => 'CHAR(36) NULL',
    ]);
    // Customers can keep their own billing details (an early build had GSTIN unique across every saved customer).
    $addedD += $addCols('bill_customers', ['pan' => 'CHAR(10) NULL AFTER gstin']);   // a customer without a GSTIN can have their PAN on the bill
    $addedD += $addCols('bill_customers', ['user_id' => 'CHAR(36) NULL AFTER ship_to', 'source' => "VARCHAR(10) NOT NULL DEFAULT 'staff' AFTER user_id", 'checked_at' => 'DATETIME(6) NULL AFTER source']);
    if ((int) $pdo->query("SELECT COUNT(*) FROM information_schema.statistics WHERE table_schema = DATABASE() AND table_name = 'bill_customers' AND index_name = 'bill_customers_gstin_uq'")->fetchColumn()) {
        $pdo->exec('ALTER TABLE bill_customers DROP INDEX bill_customers_gstin_uq, ADD KEY bill_customers_gstin_idx (gstin)'); $addedD++;
    }
    if (!(int) $pdo->query("SELECT COUNT(*) FROM information_schema.statistics WHERE table_schema = DATABASE() AND table_name = 'bill_customers' AND index_name = 'bill_customers_user_uq'")->fetchColumn()) {
        $pdo->exec('ALTER TABLE bill_customers ADD UNIQUE KEY bill_customers_user_uq (user_id)'); $addedD++;
    }
    // Addendum phase E, once: Custom Material Development becomes its own menu heading (not under Research) with the
    // Material Catalogue and Request a Material; an administrator's own renames and moves are kept.
    if (!(int) $pdo->query("SELECT COUNT(*) FROM counters WHERE name = 'upgrade:material-catalogue'")->fetchColumn()) {
        $top = $pdo->query("SELECT * FROM site_categories WHERE slug = 'custom-material-development'")->fetch(\PDO::FETCH_ASSOC);
        $list = $pdo->query("SELECT c.*, p.folder AS parent_folder FROM site_categories c LEFT JOIN site_categories p ON p.id = c.parent_id WHERE c.slug = 'custom-material-list'")->fetch(\PDO::FETCH_ASSOC);
        if ($top) {
            if ($top['kind'] === 'page') $pdo->prepare("UPDATE site_categories SET kind = 'heading', href = NULL, admin_href = NULL WHERE id = ?")->execute([$top['id']]);
            if ($list && ($list['parent_folder'] ?? null) === 'research') {
                $pdo->prepare("UPDATE site_categories SET parent_id = ?, sort = 5, href = 'materials.html#catalogue', title = IF(title = 'Custom Material List', 'Material Catalogue', title) WHERE id = ?")->execute([$top['id'], $list['id']]);
            }
            $say('database upgraded: Custom Material Development has its own menu (Material Catalogue, Request a Material)');
        }
        $pdo->exec("INSERT INTO counters (name, value) VALUES ('upgrade:material-catalogue', 1)");
    }
    // Third addendum, once: Custom Material Development is shown as "Material Innovation Studio" (same address and records),
    // Chitrankan Studio gets a menu heading (a draft until its page is published) and the main menu takes the order
    // Institution, Art, Chitrankan Studio, Research, Consultancy and Teaching, Material Innovation Studio, Daily Journal, Learn.
    // Only titles the administrator has not changed are renamed; afterwards Admin > Site structure decides.
    if (!(int) $pdo->query("SELECT COUNT(*) FROM counters WHERE name = 'upgrade:addendum3-menu'")->fetchColumn()) {
        $pdo->exec("UPDATE site_categories SET title = 'Material Innovation Studio' WHERE slug = 'custom-material-development' AND title = 'Custom Material Development'");
        $pdo->prepare("UPDATE site_categories SET nav_note = ? WHERE slug = 'custom-material-development' AND (nav_note IS NULL OR nav_note = '')")->execute(['Custom materials, developed for artistic vision.']);
        if (!(int) $pdo->query("SELECT COUNT(*) FROM site_categories WHERE slug = 'chitrankan-studio'")->fetchColumn()) {
            $b = random_bytes(16); $b[6] = chr((ord($b[6]) & 0x0f) | 0x40); $b[8] = chr((ord($b[8]) & 0x3f) | 0x80);
            $pdo->prepare("INSERT INTO site_categories (id, parent_id, title, slug, kind, sort, in_nav, status, builtin) VALUES (?, NULL, 'Chitrankan Studio', 'chitrankan-studio', 'heading', 25, 1, 'draft', 1)")
                ->execute([vsprintf('%s%s-%s-%s-%s-%s%s%s', str_split(bin2hex($b), 4))]);
        }
        $sort = $pdo->prepare('UPDATE site_categories SET sort = ? WHERE slug = ? AND parent_id IS NULL');
        foreach (['institution', 'art', 'chitrankan-studio', 'research', 'consultancy-and-teaching', 'custom-material-development', 'daily-journal', 'learn'] as $i => $slug) $sort->execute([($i + 1) * 10, $slug]);
        $pdo->exec("INSERT INTO counters (name, value) VALUES ('upgrade:addendum3-menu', 1)");
        $say('database upgraded: menu order of the third addendum, Material Innovation Studio, Chitrankan Studio heading (draft)');
    }
    // Third addendum Phase 9, once: the Chitrankan Studio menu heading opens its own page (still a draft until the
    // administrator publishes it in Admin > Site structure). Only when the heading is unchanged and has no sub-headings.
    if (!(int) $pdo->query("SELECT COUNT(*) FROM counters WHERE name = 'upgrade:addendum3-studio'")->fetchColumn()) {
        $pdo->exec("UPDATE site_categories c SET kind = 'page', href = 'chitrankan-studio.html', admin_href = 'design.html?page=studio'
            WHERE c.slug = 'chitrankan-studio' AND c.kind = 'heading' AND (c.href IS NULL OR c.href = '')
            AND NOT EXISTS (SELECT 1 FROM (SELECT parent_id FROM site_categories) x WHERE x.parent_id = c.id)");
        $pdo->exec("INSERT INTO counters (name, value) VALUES ('upgrade:addendum3-studio', 1)");
        $say('database upgraded: Chitrankan Studio menu heading opens its page (still a draft)');
    }
    // Third addendum: sign-out after inactivity needs the time of each session's last genuine activity.
    if ($addCols('auth_sessions', ['active_at' => 'DATETIME(6) NULL AFTER expires_at'])) $say('database upgraded: sign-out after inactivity (auth_sessions.active_at)');
    // Third addendum Phase 3: Founders' Artwork categories, student work in the gallery, hand-picked homepage slideshows.
    $added3b = $addCols('artwork_categories', ['founders' => 'TINYINT(1) NOT NULL DEFAULT 0 AFTER cover']);
    $chk = (string) $pdo->query("SELECT CHECK_CLAUSE FROM information_schema.CHECK_CONSTRAINTS WHERE CONSTRAINT_SCHEMA = DATABASE() AND CONSTRAINT_NAME = 'gallery_items_source_chk'")->fetchColumn();
    if ($chk !== '' && !str_contains($chk, 'student')) {
        $pdo->exec('ALTER TABLE gallery_items DROP CONSTRAINT gallery_items_source_chk');
        $pdo->exec("ALTER TABLE gallery_items ADD CONSTRAINT gallery_items_source_chk CHECK (source IN ('artwork', 'exhibition', 'commission', 'collaborator', 'gallery', 'student'))");
        $added3b++;
    }
    if (!(int) $pdo->query("SELECT COUNT(*) FROM counters WHERE name = 'upgrade:addendum3-founders'")->fetchColumn()) {
        // The three categories the founder named (2026-12-19). Descriptions are left for CRDC to write.
        $ins = $pdo->prepare("INSERT INTO artwork_categories (id, slug, title, founders, status, sort) VALUES (UUID(), ?, ?, 1, 'published', ?)");
        foreach ([['philosophy-deconstruction', 'Philosophy – Deconstruction'], ['metaphysics-light-absorption-theory', 'Metaphysics – Light Absorption Theory'],
                  ['shadow-theory', 'Shadow Theory – How Past and Present Exist Together']] as $i => [$slug, $title]) {
            $has = $pdo->prepare('SELECT COUNT(*) FROM artwork_categories WHERE slug = ?'); $has->execute([$slug]);
            if (!(int) $has->fetchColumn()) $ins->execute([$slug, $title, $i - 3]);
        }
        // The homepage slideshows start with what the homepage showed until now (the newest four of each); afterwards CRDC picks.
        if (!(int) $pdo->query("SELECT COUNT(*) FROM site_settings WHERE `key` = 'home_showcase'")->fetchColumn()) {
            $students = $pdo->query("SELECT p.id FROM student_posts p JOIN student_profiles s ON s.user_id = p.student_id WHERE p.status = 'published' AND s.status = 'active' ORDER BY p.published_at DESC LIMIT 4")->fetchAll(\PDO::FETCH_COLUMN);
            $artists = $pdo->query("SELECT a.id FROM artworks a JOIN collaborators c ON c.id = a.collaborator_id WHERE a.status = 'published' AND c.status = 'published' AND c.art_public = 1 ORDER BY a.sort, a.created_at DESC LIMIT 4")->fetchAll(\PDO::FETCH_COLUMN);
            $group = fn(array $ids) => ['published' => true, 'interval' => 5, 'transition' => 'fade', 'items' => array_values($ids)];
            $pdo->prepare("INSERT INTO site_settings (`key`, value) VALUES ('home_showcase', ?)")->execute([json_encode(['students' => $group($students), 'artists' => $group($artists)])]);
        }
        $pdo->exec("INSERT INTO counters (name, value) VALUES ('upgrade:addendum3-founders', 1)");
        $added3b++;
    }
    if ($added3b) $say("database upgraded: Founders' Artwork categories, student work in the gallery, homepage slideshows");
    // Addendum phase E: client reviews and ratings (only from completed bookings, shown once approved).
    $hadReviews = (int) $pdo->query("SELECT COUNT(*) FROM information_schema.tables WHERE table_schema = DATABASE() AND table_name = 'reviews'")->fetchColumn();
    $pdo->exec((string) file_get_contents(dirname(__DIR__) . '/database/mysql/reviews.sql'));
    // Addendum Phase F: uploaded fonts (section 16).
    $pdo->exec((string) file_get_contents(dirname(__DIR__) . '/database/mysql/fonts.sql'));
    // Third addendum Phase 4: "Advance" homepage pop-up posts.
    $hadAdvance = (int) $pdo->query("SELECT COUNT(*) FROM information_schema.tables WHERE table_schema = DATABASE() AND table_name = 'advance_posts'")->fetchColumn();
    $pdo->exec((string) file_get_contents(dirname(__DIR__) . '/database/mysql/advance.sql'));
    if (!$hadAdvance) $say('database upgraded: Advance homepage pop-ups');
    // Third addendum Phase 7: Accounts & GST returns (expenses, GSTR-2B lines, income-tax records, return status).
    $hadFinance = (int) $pdo->query("SELECT COUNT(*) FROM information_schema.tables WHERE table_schema = DATABASE() AND table_name = 'expenses'")->fetchColumn();
    $pdo->exec((string) file_get_contents(dirname(__DIR__) . '/database/mysql/finance.sql'));
    if (!$hadFinance) $say('database upgraded: Accounts & GST returns');
    // Design Studio upgrade Phase 1: pages created in the Design Studio.
    $hadPages = (int) $pdo->query("SELECT COUNT(*) FROM information_schema.tables WHERE table_schema = DATABASE() AND table_name = 'site_pages'")->fetchColumn();
    $pdo->exec((string) file_get_contents(dirname(__DIR__) . '/database/mysql/pages.sql'));
    if (!$hadPages) $say('database upgraded: pages created in the Design Studio');
    // Design Studio upgrade Phase 6: working drafts (autosave) and block templates.
    $hadDrafts = (int) $pdo->query("SELECT COUNT(*) FROM information_schema.tables WHERE table_schema = DATABASE() AND table_name = 'design_drafts'")->fetchColumn();
    $hadSaved = (int) $pdo->query("SELECT COUNT(*) FROM information_schema.tables WHERE table_schema = DATABASE() AND table_name = 'design_saved'")->fetchColumn();   // Saved Designs (page drafts, templates and versions)
    $pdo->exec((string) file_get_contents(dirname(__DIR__) . '/database/mysql/designtools.sql'));
    // The passwords the administrator gives staff, and password changes waiting for approval.
    $hadStaffPw = (int) $pdo->query("SELECT COUNT(*) FROM information_schema.tables WHERE table_schema = DATABASE() AND table_name = 'staff_passwords'")->fetchColumn();
    $pdo->exec((string) file_get_contents(dirname(__DIR__) . '/database/mysql/staffpasswords.sql'));
    // Messages between the administrator, staff and collaborators.
    $hadChat = (int) $pdo->query("SELECT COUNT(*) FROM information_schema.tables WHERE table_schema = DATABASE() AND table_name = 'team_chats'")->fetchColumn();
    $pdo->exec((string) file_get_contents(dirname(__DIR__) . '/database/mysql/teamchat.sql'));
    if (!$hadChat) $say('database upgraded: team messages');
    // Students and artist collaborators write to each other: a third kind of conversation.
    if (!(int) $pdo->query("SELECT COUNT(*) FROM information_schema.columns WHERE table_schema = DATABASE() AND table_name = 'team_chats' AND column_name = 'pair_key'")->fetchColumn()) {
        $pdo->exec('ALTER TABLE team_chats DROP CONSTRAINT team_chats_kind_chk');
        $pdo->exec("ALTER TABLE team_chats ADD COLUMN a_id CHAR(36) NULL, ADD COLUMN b_id CHAR(36) NULL, ADD COLUMN pair_key VARCHAR(73) NULL, ADD COLUMN state VARCHAR(10) NOT NULL DEFAULT 'open',
            ADD COLUMN state_at DATETIME(6) NULL, ADD COLUMN reported_at DATETIME(6) NULL,
            ADD UNIQUE KEY team_chats_pair_uq (pair_key), ADD KEY team_chats_a_idx (a_id), ADD KEY team_chats_b_idx (b_id),
            ADD CONSTRAINT team_chats_a_fk FOREIGN KEY (a_id) REFERENCES users(id) ON DELETE CASCADE, ADD CONSTRAINT team_chats_b_fk FOREIGN KEY (b_id) REFERENCES users(id) ON DELETE CASCADE,
            ADD CONSTRAINT team_chats_kind_chk CHECK (kind IN ('direct', 'group', 'pair')),
            ADD CONSTRAINT team_chats_state_chk CHECK (state IN ('open', 'asked', 'accepted', 'declined', 'refused', 'stopped'))");
        $say('database upgraded: messages between students and artist collaborators');
    }
    // Job orders.
    $hadJobs = (int) $pdo->query("SELECT COUNT(*) FROM information_schema.tables WHERE table_schema = DATABASE() AND table_name = 'job_orders'")->fetchColumn();
    $pdo->exec((string) file_get_contents(dirname(__DIR__) . '/database/mysql/jobs.sql'));
    if (!$hadJobs) $say('database upgraded: job orders');
    // Tracing work: reference IDs, submitted versions, approved drafts, what a job order asked for against what was done.
    $hadTrace = (int) $pdo->query("SELECT COUNT(*) FROM information_schema.tables WHERE table_schema = DATABASE() AND table_name = 'approved_drafts'")->fetchColumn();
    $hasCol = fn(string $t, string $c) => (bool) (int) $pdo->query("SELECT COUNT(*) FROM information_schema.columns WHERE table_schema = DATABASE() AND table_name = '$t' AND column_name = '$c'")->fetchColumn();
    if (!$hasCol('team_chats', 'group_no')) {
        $pdo->exec('ALTER TABLE team_chats ADD COLUMN group_no INT UNSIGNED NULL, ADD UNIQUE KEY team_chats_group_uq (group_no)');
        foreach ($pdo->query("SELECT id FROM team_chats WHERE kind = 'group' ORDER BY created_at, id")->fetchAll(\PDO::FETCH_COLUMN) as $i => $g) $pdo->prepare('UPDATE team_chats SET group_no = ? WHERE id = ?')->execute([$i + 1, $g]);
    }
    if (!$hasCol('job_orders', 'group_id')) $pdo->exec('ALTER TABLE job_orders ADD COLUMN group_id CHAR(36) NULL, ADD COLUMN request_id CHAR(36) NULL, ADD KEY job_orders_group_idx (group_id)');
    if (!$hasCol('job_people', 'ask_at')) {
        $pdo->exec('ALTER TABLE job_people ADD COLUMN area VARCHAR(160) NULL, ADD COLUMN task VARCHAR(1000) NULL, ADD COLUMN given_at DATETIME(6) NOT NULL DEFAULT CURRENT_TIMESTAMP(6),
            ADD COLUMN ask_at DATETIME(6) NULL, ADD COLUMN ask_text TEXT NULL, ADD COLUMN ask_until DATE NULL, ADD COLUMN later_until DATE NULL, ADD COLUMN reopened_at DATETIME(6) NULL');
        $pdo->exec('UPDATE job_people p JOIN job_orders j ON j.id = p.job_id SET p.given_at = j.created_at');
    }
    if (!$hasCol('content_revisions', 'no')) {
        $pdo->exec('ALTER TABLE content_revisions ADD COLUMN no BIGINT UNSIGNED NOT NULL AUTO_INCREMENT UNIQUE AFTER id, ADD COLUMN job_id CHAR(36) NULL, ADD COLUMN group_id CHAR(36) NULL, ADD COLUMN request_id CHAR(36) NULL,
            ADD COLUMN extra TEXT NULL, ADD COLUMN round INT UNSIGNED NOT NULL DEFAULT 0, ADD COLUMN opened_at DATETIME(6) NULL, ADD COLUMN opened_by CHAR(36) NULL, ADD KEY content_revisions_job_idx (job_id)');
        $pdo->exec('ALTER TABLE content_revisions DROP CONSTRAINT content_revisions_status_chk');
        $pdo->exec("ALTER TABLE content_revisions ADD CONSTRAINT content_revisions_status_chk CHECK (status IN ('draft', 'pending', 'changes_requested', 'rejected', 'accepted', 'stored', 'approved', 'admin_draft', 'withdrawn', 'discarded'))");
    }
    $pdo->exec((string) file_get_contents(dirname(__DIR__) . '/database/mysql/worktrace.sql'));
    // Review pages, withdrawals, deleted job orders and history entries.
    $hadReview = $hasCol('submission_versions', 'review_key');
    if (!$hadReview) $pdo->exec('ALTER TABLE submission_versions ADD COLUMN review_key CHAR(24) NULL, ADD UNIQUE KEY submission_versions_key_uq (review_key)');
    if (!$hasCol('job_orders', 'deleted_at')) $pdo->exec('ALTER TABLE job_orders ADD COLUMN deleted_at DATETIME(6) NULL, ADD COLUMN deleted_by CHAR(36) NULL, ADD COLUMN deleter_name VARCHAR(200) NULL, ADD COLUMN delete_reason TEXT NULL, ADD COLUMN deleted_status VARCHAR(24) NULL');
    $pdo->exec((string) file_get_contents(dirname(__DIR__) . '/database/mysql/jobreview.sql'));
    if (!$hadReview) $say('database upgraded: review pages, withdrawal requests, deleted job orders, status history');
    // Applications for collaboration: the exact stage, the fuller form, calculated eligibility, documents, history.
    $hadStage = $hasCol('collaboration_requests', 'stage');
    if (!$hadStage) {
        $pdo->exec("ALTER TABLE collaboration_requests ADD COLUMN stage VARCHAR(24) NOT NULL DEFAULT 'new' AFTER status, ADD COLUMN stage_at DATETIME(6) NULL AFTER stage, ADD COLUMN details JSON NULL, ADD COLUMN eligibility JSON NULL,
            ADD COLUMN eligible_confirmed TINYINT(1) NULL, ADD KEY collaboration_requests_stage_idx (stage, created_at)");
        $pdo->exec("UPDATE collaboration_requests SET stage = CASE status WHEN 'more_info' THEN 'info_requested' WHEN 'approved' THEN 'account_created' WHEN 'rejected' THEN 'declined' WHEN 'withdrawn' THEN 'withdrawn' ELSE 'new' END,
            stage_at = COALESCE(decided_at, updated_at), updated_at = updated_at");
    }
    $pdo->exec((string) file_get_contents(dirname(__DIR__) . '/database/mysql/applications.sql'));
    if (!$hadStage) {
        // Requests from before keep what is known about them as the beginning of their history.
        $pdo->exec("INSERT INTO collab_history (request_id, at, actor_id, actor_name, actor_role, event, to_stage, shown) SELECT r.id, r.created_at, r.user_id, COALESCE(NULLIF(p.full_name, ''), p.email, 'Applicant'), 'applicant', 'Application sent', 'new', 1
            FROM collaboration_requests r LEFT JOIN profiles p ON p.id = r.user_id");
        $pdo->exec("INSERT INTO collab_history (request_id, at, actor_id, actor_name, actor_role, event, from_stage, to_stage, note, shown) SELECT r.id, COALESCE(r.decided_at, r.updated_at), r.decided_by, COALESCE(NULLIF(p.full_name, ''), p.email, 'CRDC'), 'administrator',
            CASE r.stage WHEN 'account_created' THEN 'Approved' WHEN 'declined' THEN 'Not accepted' WHEN 'info_requested' THEN 'More information requested' ELSE 'Withdrawn' END, 'new', r.stage, r.reviewer_note, 1
            FROM collaboration_requests r LEFT JOIN profiles p ON p.id = r.decided_by WHERE r.stage <> 'new'");
        $say('database upgraded: collaboration applications with stages, eligibility, documents and history');
    }
    // Accounts the administrator deleted whose orders, bills or submissions must stay readable.
    if (!(int) $pdo->query("SELECT COUNT(*) FROM information_schema.columns WHERE table_schema = DATABASE() AND table_name = 'profiles' AND column_name = 'deleted_at'")->fetchColumn()) {
        $pdo->exec('ALTER TABLE profiles ADD COLUMN deleted_at DATETIME(6) NULL');
        $say('database upgraded: deleted accounts');
    }
    // Interviews, collaborator accounts, and the studio for artists too.
    $hadInt = (int) $pdo->query("SELECT COUNT(*) FROM information_schema.tables WHERE table_schema = DATABASE() AND table_name = 'collab_accounts'")->fetchColumn();
    $pdo->exec((string) file_get_contents(dirname(__DIR__) . '/database/mysql/interviews.sql'));
    $pdo->exec((string) file_get_contents(dirname(__DIR__) . '/database/mysql/collabaccounts.sql'));
    if (!$hasCol('student_profiles', 'kind')) {
        $pdo->exec("ALTER TABLE student_profiles ADD COLUMN kind VARCHAR(10) NOT NULL DEFAULT 'student' AFTER user_id, MODIFY birth_date DATE NULL");
        $pdo->exec("UPDATE student_profiles SET publish_mode = 'approval', updated_at = updated_at WHERE publish_mode = 'direct'");   // nobody publishes their own work any more
        $pdo->exec('ALTER TABLE student_posts ADD COLUMN no BIGINT UNSIGNED NULL AFTER id, ADD COLUMN medium VARCHAR(200) NULL AFTER year, ADD COLUMN materials VARCHAR(1000) NULL AFTER medium, ADD COLUMN concept TEXT NULL AFTER materials,
            ADD COLUMN project VARCHAR(500) NULL AFTER concept, ADD COLUMN files JSON NULL AFTER project, ADD COLUMN approved_at DATETIME(6) NULL AFTER published_at, ADD COLUMN approval VARCHAR(30) NULL AFTER approved_at');
        $pdo->exec('ALTER TABLE student_post_history ADD COLUMN no BIGINT UNSIGNED NULL AFTER id');
        foreach (['student_posts', 'student_post_history'] as $t) {   // numbered in the order in which they were made
            $n = 0;
            $up = $pdo->prepare("UPDATE $t SET no = ?" . ($t === 'student_posts' ? ', updated_at = updated_at' : '') . ' WHERE id = ?');
            foreach ($pdo->query("SELECT id FROM $t ORDER BY created_at, id")->fetchAll(\PDO::FETCH_COLUMN) as $x) $up->execute([++$n, $x]);
            $pdo->exec("ALTER TABLE $t MODIFY no BIGINT UNSIGNED NOT NULL AUTO_INCREMENT, ADD UNIQUE KEY {$t}_no_uq (no)");
        }
        $pdo->exec('ALTER TABLE student_posts DROP CONSTRAINT student_posts_status_chk');
        $pdo->exec("ALTER TABLE student_posts ADD CONSTRAINT student_posts_status_chk CHECK (status IN ('draft', 'submitted', 'changes_requested', 'rejected', 'approved', 'published', 'held', 'hidden', 'archived'))");
        $say('database upgraded: MY STUDIO for student and artist collaborators, post numbers, approval IDs');
    }
    if (!$hadInt) {
        // Students accepted before: their collaborator account and ID, active as they were. Artist collaborators get theirs at first use (Collab::of).
        $n = 0;
        $add = $pdo->prepare("INSERT IGNORE INTO collab_accounts (id, user_id, request_id, kind, code, name, status, created_at, first_in_at, onboarded_at) VALUES (UUID(), ?, ?, 'student', ?, ?, ?, ?, ?, ?)");
        foreach ($pdo->query("SELECT p.id, COALESCE(NULLIF(p.full_name, ''), p.email, 'Student') AS name, s.status, COALESCE(s.created_at, r.decided_at, r.created_at) AS since, r.id AS request FROM profiles p LEFT JOIN student_profiles s ON s.user_id = p.id
                LEFT JOIN collaboration_requests r ON r.id = (SELECT x.id FROM collaboration_requests x WHERE x.user_id = p.id AND x.kind = 'student' AND x.status = 'approved' ORDER BY x.created_at DESC LIMIT 1)
                WHERE p.role = 'customer' AND p.deleted_at IS NULL AND (s.user_id IS NOT NULL OR r.id IS NOT NULL) ORDER BY since")->fetchAll(\PDO::FETCH_ASSOC) as $x) {
            $add->execute([$x['id'], $x['request'], 'CRDC-SCL-' . str_pad((string) ++$n, 4, '0', STR_PAD_LEFT), $x['name'], $x['status'] === 'suspended' ? 'suspended' : 'active', $x['since'], $x['since'], $x['status'] ? $x['since'] : null]);
        }
        $say("database upgraded: interviews, collaborator accounts ($n student collaborator(s) kept)");
    }
    // My Gallery of artist collaborators and students.
    $hadGallery = (int) $pdo->query("SELECT COUNT(*) FROM information_schema.tables WHERE table_schema = DATABASE() AND table_name = 'my_gallery_items'")->fetchColumn();
    $pdo->exec((string) file_get_contents(dirname(__DIR__) . '/database/mysql/mygallery.sql'));
    if (!$hadGallery) $say('database upgraded: My Gallery');
    if (!$hadTrace) {
        // What was submitted before keeps its present state as the first submitted version.
        $pdo->exec("INSERT INTO submission_versions (revision_id, round, base, data, comment, person_id, person_name, submitted_at, decision, decided_by, decider_name, decided_at, feedback)
            SELECT r.id, 1, r.base, r.data, r.author_comment, r.author_id, COALESCE(NULLIF(p.full_name, ''), p.email, 'Someone'), r.submitted_at,
                CASE WHEN r.status IN ('approved', 'rejected', 'changes_requested') THEN r.status END, r.reviewed_by, a.full_name, r.reviewed_at, r.admin_feedback
            FROM content_revisions r LEFT JOIN profiles p ON p.id = r.author_id LEFT JOIN profiles a ON a.id = r.reviewed_by WHERE r.submitted_at IS NOT NULL AND r.round = 0");
        $pdo->exec('UPDATE content_revisions SET round = 1, updated_at = updated_at WHERE submitted_at IS NOT NULL AND round = 0');
        // Everybody on the team, and every student with a job order, gets a reference ID, in the order in which they joined.
        $pdo->exec("INSERT IGNORE INTO person_refs (user_id, prefix) SELECT p.id, CASE WHEN p.role = 'admin' THEN 'ADM' WHEN p.role = 'customer' THEN 'STU' WHEN p.staff_type = 'teacher' THEN 'TCH' WHEN p.staff_type = 'collaborator' THEN 'COL' ELSE 'EMP' END
            FROM profiles p WHERE p.role <> 'customer' OR p.id IN (SELECT user_id FROM student_profiles) OR p.id IN (SELECT user_id FROM job_people) ORDER BY p.created_at, p.id");
        $say('database upgraded: reference IDs, submitted versions, approved drafts, group activity');
    }
    if (!$hadStaffPw) {
        $pdo->exec('UPDATE profiles SET password_change_required = 0');   // nobody is asked to choose their own password at the first sign-in any more
        $say('database upgraded: staff passwords given by the administrator');
    }
    if (!$hadDrafts) $say('database upgraded: Design Studio drafts and templates');
    if (!$hadSaved) $say('database upgraded: Saved Designs of the Design Studio');
    if (!$hadReviews) $say('database upgraded: client reviews and ratings');
    $addCheck('bill_customers', 'bill_customers_source_chk', "source IN ('staff', 'customer') AND (source = 'staff' OR user_id IS NOT NULL)");
    foreach (['services', 'artworks', 'courses'] as $t) $addedD += $addCols($t, ['tax_treatment' => 'VARCHAR(24) NULL']);
    $addedD += $addCols('courses', ['sac' => 'VARCHAR(8) NULL', 'gst_rate' => 'DECIMAL(5,2) NULL']);
    $addedD += $addCols('payment_links', ['tax_treatment' => 'VARCHAR(24) NULL', 'hsn' => 'VARCHAR(8) NULL', 'gst_rate' => 'DECIMAL(5,2) NULL', 'bill_id' => 'CHAR(36) NULL']);
    $addedD += $addCols('bookings', ['tax_treatment' => 'VARCHAR(24) NULL', 'hsn' => 'VARCHAR(8) NULL', 'gst_rate' => 'DECIMAL(5,2) NULL']);
    $addCheck('bills', 'bills_payment_chk', "payment_status IN ('unpaid', 'paid') AND paid_paise >= 0");
    $addCheck('courses', 'courses_tax_chk', "(sac IS NULL OR sac REGEXP '^[0-9]{4,8}$') AND (gst_rate IS NULL OR gst_rate IN (0, 0.25, 3, 5, 18, 40))");
    $addCheck('payment_links', 'payment_links_tax_chk', "(hsn IS NULL OR hsn REGEXP '^[0-9]{4,8}$') AND (gst_rate IS NULL OR gst_rate IN (0, 0.25, 3, 5, 18, 40))");
    $addCheck('bookings', 'bookings_tax_chk', "(hsn IS NULL OR hsn REGEXP '^[0-9]{4,8}$') AND (gst_rate IS NULL OR gst_rate IN (0, 0.25, 3, 5, 18, 40))");
    $addIndex('payment_links', 'payment_links_bill_idx', '(bill_id)');
    if ($addedD || !$hadTaxDocs) $say('database upgraded: GST treatment per bill line, approved HSN/SAC codes, bill documents, bill templates');
    // Once: the starter document types, and what the old "include GST" switches meant, written onto each item.
    if (!(int) $pdo->query("SELECT COUNT(*) FROM counters WHERE name = 'upgrade:phase-d'")->fetchColumn()) {
        foreach ([['PAN card', 'optional', 1, 1, 365], ['GST registration certificate', 'optional', 0, 1, null], ['Purchase order', 'optional', 0, 1, null],
                  ['Work order / agreement', 'optional', 0, 0, null], ['Payment receipt', 'optional', 0, 0, null], ['Other', 'optional', 0, 0, null]] as $n => [$name, $ref, $sens, $onBill, $ret]) {
            $pdo->prepare('INSERT IGNORE INTO document_types (id, name, reference, is_sensitive, allow_on_bill, retention_days, sort) VALUES (UUID(), ?, ?, ?, ?, ?, ?)')
                ->execute([$name, $ref, $sens, $onBill, $ret, $n + 1]);
        }
        $cfg = json_decode((string) $pdo->query("SELECT value FROM site_settings WHERE `key` = 'tax'")->fetchColumn(), true) ?: [];
        $on = fn($k) => filter_var($cfg[$k] ?? false, FILTER_VALIDATE_BOOLEAN);
        // Items that were invoiced with GST keep it, as "GST applicable"; nothing else is classified for the administrator.
        if ($on('gst_consultations')) $pdo->exec("UPDATE services SET tax_treatment = 'taxable' WHERE tax_treatment IS NULL AND gst_rate > 0 AND sac IS NOT NULL");
        if ($on('gst_artworks')) $pdo->exec("UPDATE artworks SET tax_treatment = 'taxable' WHERE tax_treatment IS NULL AND gst_rate > 0 AND hsn IS NOT NULL");
        // Codes listed at 0 % were nil-rated, not "GST applicable at 0 %" (which a bill would refuse). Still unapproved.
        $pdo->exec("UPDATE tax_codes SET treatment = 'nil_rated' WHERE treatment = 'taxable' AND rate = 0 AND approved_at IS NULL");
        $pdo->exec("INSERT INTO counters (name, value) VALUES ('upgrade:phase-d', 1)");
    }
    // Once: a hidden "Book a Teacher" service in each teaching category (Hobby, Kids, School Students), unpriced until CRDC sets it.
    if (!(int) $pdo->query("SELECT COUNT(*) FROM counters WHERE name = 'upgrade:book-a-teacher'")->fetchColumn()) {
        $n = 0;
        foreach ([['hobby-art', 'Hobby', 16, null], ['children-art', 'Kids', 5, 12], ['student-art', 'School Students', 10, 18]] as [$cat, $label, $min, $max]) {
            if (!(int) $pdo->query('SELECT COUNT(*) FROM service_categories WHERE slug = ' . $pdo->quote($cat))->fetchColumn()) continue;
            $slug = $cat . '-book-a-teacher';
            if ((int) $pdo->query('SELECT COUNT(*) FROM services WHERE slug = ' . $pdo->quote($slug))->fetchColumn()) continue;
            $pdo->prepare("INSERT INTO services (id, category, slug, title, summary, duration_min, pricing_type, modes, is_active, sort, format, group_mode, age_min, age_max, teacher_choice, max_sessions)
                           VALUES (UUID(), ?, ?, ?, ?, 60, 'quote', ?, 0, 0, 'appointment', 'individual', ?, ?, 'either', 10)")
                ->execute([$cat, $slug, "Book a Teacher — $label", "Choose a CRDC teacher for one-to-one $label lessons, on one day or several.", json_encode(['in_person', 'online']), $min, $max]);
            $n++;
        }
        $pdo->exec("INSERT INTO counters (name, value) VALUES ('upgrade:book-a-teacher', 1)");
        if ($n) $say("teaching: $n hidden “Book a Teacher” services added (set the fee and teachers, then make them visible)");
    }
    // Once: staff who managed bookings and the calendar may also see consultants and assign them.
    if (!(int) $pdo->query("SELECT COUNT(*) FROM counters WHERE name = 'upgrade:consultant-perms'")->fetchColumn()) {
        $n = 0;
        foreach ($pdo->query("SELECT id, permissions FROM profiles WHERE role NOT IN ('customer','admin') AND permissions IS NOT NULL")->fetchAll(\PDO::FETCH_ASSOC) as $p) {
            $tok = array_values(array_filter(array_map('trim', explode(',', (string) $p['permissions']))));
            $add = [];
            if (array_intersect($tok, ['bookings.view', 'bookings', 'calendar.view'])) $add[] = 'consultants.view';
            if (array_intersect($tok, ['bookings.edit', 'bookings'])) $add[] = 'consultants.assign';
            $new = array_values(array_unique(array_merge($tok, $add)));
            if ($new !== $tok) { $pdo->prepare('UPDATE profiles SET permissions = ? WHERE id = ?')->execute([implode(',', $new), $p['id']]); $n++; }
        }
        $pdo->exec("INSERT INTO counters (name, value) VALUES ('upgrade:consultant-perms', 1)");
        if ($n) $say("permissions upgraded: consultant assignment given to $n staff member(s) who managed bookings");
    }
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
        // The hidden teaching services added above (upgrade:teaching-services) do not count as content.
        $services = (int) $pdo->query("SELECT COUNT(*) FROM services s LEFT JOIN service_categories c ON c.slug = s.category WHERE COALESCE(c.area, 'consultancy') = 'consultancy'")->fetchColumn();
        $users = (int) $pdo->query('SELECT COUNT(*) FROM users')->fetchColumn();
        if ($services === 0 && $users === 0) {
            $pdo->exec((string) file_get_contents(dirname(__DIR__) . '/database/mysql/seed.sql'));
            $say('starter content loaded: ' . (int) $pdo->query('SELECT COUNT(*) FROM services')->fetchColumn() . ' services');
            $convertArtworks();   // the starter artworks are written the older way
            $teaching();          // the starter content emptied the services table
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
