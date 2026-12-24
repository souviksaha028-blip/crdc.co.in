<?php
// FILE #1029 · API: activity log and audit history of everything staff do · see docs/FILE-MAP.md
declare(strict_types=1);

namespace Crdc;

/**
 * Activity log & audit history (table audit_log), for the administrator.
 *
 * Records what every employee, collaborator and the administrator does in the administration panel:
 * sign-ins and sign-outs, pages opened, every change (with the old and new values), drafts, submissions,
 * approvals, uploads, and every refused or failed attempt. Rows are written only by the server: the data
 * API refuses every insert, change or deletion of audit_log, also for the administrator, so nobody can
 * alter or remove the history. Only the administrator can read it.
 */
final class Activity
{
    /** Changes made inside a transaction wait here until the request succeeds (then flush()). */
    private static array $queue = [];
    /** True once this request wrote its own, more specific entry. */
    private static bool $done = false;
    private static ?array $me = null;
    /** Rows as they were before this request changed them. */
    private static array $watched = [];
    /** Never copied into the history: identity documents, payments and sign-in data. */
    private const UNWATCHED = ['bill_documents', 'payments', 'users', 'staff_passwords', 'audit_log', 'notifications'];
    private const HIDDEN = '/(_hash|_enc|_tail|password.*|token.*|secret.*|change_log|client_messages)$|^(updated_at|updated_by|blocked_until|assigned_at|assigned_by|version|layout)$/';

    public static function reset(): void
    {
        self::$queue = [];
        self::$done = false;
        self::$me = null;
        self::$watched = [];
    }

    /**
     * Keep a row as it is before staff change it, so the entry can show what was there and what it became.
     * Called by Db::updateRow, and by hand before a plain UPDATE.
     */
    public static function watch(string $table, mixed $id, ?string $key = null): void
    {
        if (!is_scalar($id) || isset(self::$watched["$table|$id"]) || count(self::$watched) >= 40 || in_array($table, self::UNWATCHED, true) || Ctx::uid() === null) return;
        try {
            if (!in_array(self::who(Ctx::uid())['type'], ['administrator', 'employee', 'collaborator'], true)) return;
            $key ??= Db::primaryKey($table);
            $row = Db::find($table, $key, $id);
            if ($row) self::$watched["$table|$id"] = ['table' => $table, 'key' => $key, 'id' => (string) $id, 'row' => $row];
        } catch (\Throwable $t) {
            error_log('[crdc-api] activity watch: ' . $t->getMessage());
        }
    }

    /** What changed in a watched row since watch(): [old, new], without secrets and bookkeeping. */
    private static function seen(array $w): array
    {
        $now = Db::find($w['table'], $w['key'], $w['id']);
        if (!$now) return [[], []];
        $new = array_filter(Store::diff($w['row'], $now), fn($k) => !preg_match(self::HIDDEN, (string) $k), ARRAY_FILTER_USE_KEY);
        return [array_intersect_key($w['row'], $new), $new];
    }

    /** Is the caller someone whose work is recorded (administrator, employee, collaborator)? */
    public static function tracked(): bool
    {
        if (Ctx::$service || Ctx::uid() === null) return false;
        try { return !in_array(Ctx::role(), ['customer', 'anon'], true); } catch (\Throwable) { return false; }
    }

    /** Name, email and account type of a person, copied into each row so the history stays readable. */
    private static function who(?string $userId): array
    {
        if ($userId === null) return ['id' => null, 'name' => null, 'email' => null, 'type' => 'system'];
        if (self::$me !== null && self::$me['id'] === $userId) return self::$me;
        $p = Db::one('SELECT p.full_name, p.role, p.staff_type, u.email FROM users u LEFT JOIN profiles p ON p.id = u.id WHERE u.id = ?', [$userId]);
        $type = match (true) {
            !$p => 'unknown',
            ($p['role'] ?? '') === 'admin' => 'administrator',
            in_array($p['role'] ?? 'customer', ['customer', 'anon'], true) => 'customer',
            ($p['staff_type'] ?? '') === 'collaborator' => 'collaborator',
            default => 'employee',
        };
        $w = ['id' => $userId, 'name' => $p['full_name'] ?? null, 'email' => $p['email'] ?? null, 'type' => $type];
        if ($userId === Ctx::uid()) self::$me = $w;
        return $w;
    }

    /**
     * Write one entry now.
     * $e: action, section, entity, entity_id, old, new, status, outcome (ok|denied|failed), detail, actor (user id; default: the caller)
     */
    public static function log(array $e): void
    {
        try {
            if (self::$watched && !preg_match('/^(draft|review|version)\./', (string) $e['action'])) {
                foreach (self::$watched as $k => $x) {
                    if ($x['id'] !== (string) ($e['entity_id'] ?? '')) continue;
                    unset(self::$watched[$k]);
                    [$old, $new] = self::seen($x);
                    if ($new) { $e['old'] = ($e['old'] ?? []) + $old; $e['new'] = ($e['new'] ?? []) + $new; }
                }
            }
            $w = self::who(array_key_exists('actor', $e) ? $e['actor'] : Ctx::uid());
            Db::run('INSERT INTO audit_log (actor, action, entity, entity_id, detail, actor_name, actor_email, actor_type, section, old_value, new_value, status, outcome, ip)
                     VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)', [
                $w['id'], mb_substr((string) $e['action'], 0, 100), $e['entity'] ?? null, isset($e['entity_id']) ? mb_substr((string) $e['entity_id'], 0, 100) : null,
                self::json($e['detail'] ?? null), $w['name'], $w['email'], $w['type'], $e['section'] ?? null,
                self::json(self::compact($e['old'] ?? null)), self::json(self::compact($e['new'] ?? null)),
                $e['status'] ?? null, $e['outcome'] ?? 'ok', Http::clientIp(),
            ]);
            self::$done = true;
        } catch (\Throwable $t) {
            error_log('[crdc-api] activity log: ' . $t->getMessage());   // never break the request because of the log
        }
    }

    /** Write an entry about someone who is not signed in yet (sign-in attempts). */
    public static function logFor(string $userId, string $action, string $outcome = 'ok', ?array $detail = null): void
    {
        if (!self::isStaffAccount($userId)) return;
        self::log(['actor' => $userId, 'action' => $action, 'section' => 'account', 'entity' => 'user', 'entity_id' => $userId, 'outcome' => $outcome, 'detail' => $detail]);
    }

    private static function isStaffAccount(string $userId): bool
    {
        $role = Db::value('SELECT role FROM profiles WHERE id = ?', [$userId]);
        return $role !== null && !in_array($role, ['customer', 'anon'], true);
    }

    /** Remember a change made inside a transaction; written by flush() once the request succeeds. */
    public static function queue(array $e): void
    {
        if (!self::tracked()) return;
        self::$queue[] = $e;
        self::$done = true;
    }

    /** The request succeeded: write what it changed. Called from index.php for every answer below 400. */
    public static function flush(string $area, string $path): void
    {
        $q = self::$queue;
        self::$queue = [];
        foreach ($q as $e) self::log($e);
        if (self::$done || !self::tracked()) return;
        $m = Http::method();
        if ($area === 'storage' && in_array($m, ['POST', 'PUT', 'DELETE'], true)) {
            self::log(['action' => $m === 'DELETE' ? 'file.remove' : 'upload', 'section' => 'files', 'entity' => 'file', 'entity_id' => self::filePath($path)]);
        } elseif ($area === 'functions' && $m === 'POST' && !in_array($path, ['account-delete', 'jobs', 'trace', 'my-access', 'drafts', 'review', 'activity', 'studio', 'team-chat'], true)) {   // these write their own entries (saving a draft while working is not one)
            $b = Http::json();
            $x = reset(self::$watched) ?: null;   // the row it changed: shown with its values before and after
            self::log(['action' => 'function', 'section' => self::functionSection($path), 'entity' => $path, 'entity_id' => $x['id'] ?? null,
                'detail' => array_filter(['title' => $x['row']['code'] ?? $x['row']['title'] ?? $x['row']['name'] ?? null, 'action' => is_string($b['action'] ?? null) ? $b['action'] : null, 'type' => is_string($b['type'] ?? null) ? $b['type'] : null])]);
        }
    }

    /** The request was refused or failed: drop the queued changes (they were rolled back) and record the attempt. */
    public static function failed(string $area, string $path, HttpError $e): void
    {
        self::$queue = [];
        if (!self::tracked() || $area === 'auth') return;
        $m = Http::method();
        $denied = in_array($e->status, [401, 403], true);
        if (!$denied && $m === 'GET') return;   // a failed read is not an action
        if (!$denied && $e->status >= 500) return;
        $section = self::sectionOfPath($area, $path);
        $b = $area === 'functions' ? Http::json() : [];
        if ($area === 'functions' && in_array($path, ['drafts', 'review'], true)) {
            // A refused draft: the section it was for (e.g. web_about), not just "drafts".
            $kind = (string) ($b['kind'] ?? '');
            if ($kind === 'site_settings') $section = Access::settingCat((string) ($b['target_id'] ?? '')) ?? 'settings';
            elseif ($kind === 'import') $section = 'web_import';
            elseif ($kind !== '') $section = self::sectionOf($kind, is_array($b['data'] ?? null) ? $b['data'] : []);
            elseif (!empty($b['id']) && Db::isUuid((string) $b['id'])) $section = (string) (Db::value('SELECT section FROM content_revisions WHERE id = ?', [(string) $b['id']]) ?? $path);
            else $section = 'approvals';
        }
        self::log([
            'action' => $denied ? 'denied' : 'failed', 'outcome' => $denied ? 'denied' : 'failed',
            'section' => $section, 'entity' => $area === 'rest' ? explode('/', $path)[0] : $path,
            'detail' => array_filter(['method' => $m, 'path' => "$area/$path", 'message' => mb_substr($e->getMessage(), 0, 300),
                'action' => is_string($b['action'] ?? null) ? $b['action'] : null, 'target' => is_scalar($b['target_id'] ?? null) ? (string) $b['target_id'] : null]),
        ]);
    }

    // ------------------------------------------------------- data API --
    /** One row written through the data API (Rest.php). */
    public static function rowChange(string $op, string $table, ?array $old, ?array $new): void
    {
        if (!self::tracked() || in_array($table, ['notifications', 'page_views'], true)) return;
        $row = $new ?? $old ?? [];
        $key = Db::primaryKey($table);
        $diffOld = null;
        $diffNew = null;
        if ($op === 'update' && $old !== null && $new !== null) {
            $ch = Store::diff($old, $new);
            unset($ch['updated_at']);
            if (!$ch) return;
            $diffNew = $ch;
            $diffOld = array_intersect_key($old, $ch);
        } elseif ($op === 'create') {
            $diffNew = $new;
        } else {
            $diffOld = $old;
        }
        $action = $op;
        if ($table === 'artworks' && $op === 'update' && array_intersect(['price_paise', 'price_mode', 'shipping_paise'], array_keys($diffNew ?? []))) $action = 'price_change';
        self::queue(['action' => $action, 'section' => self::sectionOf($table, $row), 'entity' => $table, 'entity_id' => (string) ($row[$key] ?? ''),
            'old' => $diffOld, 'new' => $diffNew, 'detail' => array_filter(['title' => $row['title'] ?? $row['name'] ?? $row['code'] ?? null])]);
    }

    /** Which part of the panel a table belongs to (used for filtering the history). */
    public static function sectionOf(string $table, array $row = []): string
    {
        return match ($table) {
            'entries' => Access::entryCat($row),
            'site_settings' => Access::settingCat((string) ($row['key'] ?? '')) ?? 'settings',
            'artworks', 'artwork_categories', 'artwork_series' => 'artworks',
            'collaborators', 'professions' => 'collaborators',
            'student_profiles', 'student_posts' => 'students',
            'bills', 'tax_codes', 'tax_code_imports' => 'billing',
            'expenses', 'portal_purchases', 'finance_records', 'gst_returns' => 'finance',
            'services', 'service_categories', 'class_series', 'class_sessions' => 'pricing',
            'consultants', 'consultant_services' => 'consultants',
            'courses', 'course_registrations' => 'courses',
            'bookings', 'booking_settings' => 'bookings',
            'availability_rules', 'availability_exceptions' => 'calendar',
            'orders' => 'orders',
            'requests', 'quotes', 'quote_payments', 'request_updates' => 'requests',
            'profiles', 'role_permissions' => 'staff',
            'content_revisions', 'content_versions' => 'approvals',
            'audit_log' => 'activity',
            'job_orders', 'history' => 'jobs',
            default => $table,
        };
    }

    private static function sectionOfPath(string $area, string $path): string
    {
        return match ($area) {
            'rest' => self::sectionOf(explode('/', $path)[0]),
            'storage' => 'files',
            'functions' => self::functionSection($path),
            default => $area,
        };
    }

    private static function functionSection(string $name): string
    {
        return match ($name) {
            'staff-manage' => 'staff',
            'change-password' => 'account',
            'admin-refund', 'booking-cancel', 'booking-reschedule' => 'bookings',
            'consult' => 'consultants',
            'notify' => 'notifications',
            default => $name,
        };
    }

    private static function filePath(string $path): string
    {
        return mb_substr(preg_replace('#^object/(sign/|public/|authenticated/)?#', '', $path), 0, 100);
    }

    // ---------------------------------------------------------- values --
    /** Keep the log readable: long texts are shortened, embedded images replaced. */
    private static function compact(mixed $v, int $depth = 0): mixed
    {
        if (is_string($v)) {
            if (str_starts_with($v, 'data:')) return '[image]';
            return mb_strlen($v) > 1500 ? mb_substr($v, 0, 1500) . '…' : $v;
        }
        if (is_array($v)) {
            if ($depth > 6) return '…';
            $out = [];
            foreach ($v as $k => $x) {
                if (in_array($k, ['password', 'password_hash', 'token_hash', 'password_confirm'], true)) continue;
                $out[$k] = self::compact($x, $depth + 1);
            }
            return $out;
        }
        return $v;
    }

    private static function json(mixed $v): ?string
    {
        if ($v === null || $v === []) return null;
        $s = json_encode($v, JSON_UNESCAPED_UNICODE | JSON_INVALID_UTF8_SUBSTITUTE);
        if ($s !== false && strlen($s) > 60000) $s = json_encode(['note' => 'too large to keep in full', 'size' => strlen($s)]);
        return $s === false ? null : $s;
    }

    // ------------------------------------------ before and after (administrator) --
    /** What employees and collaborators changed themselves, without needing an approval: newest first, with the values before and after. */
    public static function direct(array $b): array
    {
        $sql = "SELECT * FROM audit_log WHERE actor_type IN ('employee','collaborator') AND outcome = 'ok' AND (old_value IS NOT NULL OR new_value IS NOT NULL)
                AND action NOT LIKE 'draft.%' AND action NOT LIKE '%password%' AND action NOT LIKE 'login%'";
        $p = [];
        if (!empty($b['section'])) { $sql .= ' AND section = ?'; $p[] = (string) $b['section']; }
        if (!empty($b['author'])) { $sql .= ' AND actor = ?'; $p[] = (string) $b['author']; }
        if (!empty($b['before'])) { $sql .= ' AND id < ?'; $p[] = (int) $b['before']; }
        $rows = array_map(fn($r) => Db::out('audit_log', $r), Db::all($sql . ' ORDER BY id DESC LIMIT 40', $p));
        return ['rows' => $rows, 'names' => self::names($rows)];
    }

    /** The names behind the ids inside some values: { id: name }, so a comparison never shows a bare id. */
    public static function names(mixed $values): array
    {
        preg_match_all('/"([0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12})"/', (string) json_encode($values), $m);
        $ids = array_slice(array_values(array_unique($m[1])), 0, 300);
        if (!$ids) return [];
        $in = implode(',', array_fill(0, count($ids), '?'));
        $out = [];
        foreach (['profiles' => 'full_name', 'consultants' => 'name', 'collaborators' => 'name', 'professions' => 'name', 'services' => 'title', 'artworks' => 'title',
            'artwork_categories' => 'title', 'artwork_series' => 'title', 'entries' => 'title', 'site_categories' => 'title', 'cities' => 'name'] as $table => $col) {
            if (!Db::hasColumn($table, $col)) continue;
            foreach (Db::all("SELECT id, `$col` AS n FROM `$table` WHERE id IN ($in)", $ids) as $r) if ((string) $r['n'] !== '') $out[$r['id']] = $r['n'];
        }
        return $out;
    }

    // --------------------------------------------------- page visits --
    /** functions/v1/activity: { action: 'visit', page, section } from the admin screens. */
    public static function route(): never
    {
        Ctx::requireUser();
        $b = Http::json();
        if (($b['action'] ?? '') !== 'visit') throw new HttpError(400, 'Unknown action');
        if (self::tracked()) {
            $page = mb_substr(preg_replace('/[^\w\-:#.\/ ]/u', '', (string) ($b['page'] ?? '')), 0, 100);
            $section = mb_substr(preg_replace('/[^\w\-:]/', '', (string) ($b['section'] ?? '')), 0, 40);
            self::log(['action' => 'visit', 'section' => $section ?: null, 'entity' => 'page', 'entity_id' => $page]);
        }
        Http::send(['ok' => true]);
    }
}
