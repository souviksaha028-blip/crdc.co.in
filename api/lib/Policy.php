<?php
// FILE #1006 · API: who may read and change what (the Supabase row-level security rules) · see docs/FILE-MAP.md
declare(strict_types=1);

namespace Crdc;

/**
 * The same rules as the Row Level Security policies in supabase/schema.sql,
 * enforced on every data request. Each rule returns:
 *   - a row filter as [sql, params]  (select / update / delete), or null = no access
 *   - true / false                   (checks on a new or changed row)
 * Server-side code (Ctx::$service) bypasses these rules, like the service_role key.
 */
final class Policy
{
    private const ALL = ['1=1', []];

    /** Tables the data API serves at all. Login tables and counters are never exposed. */
    public const TABLES = [
        'role_permissions', 'profiles', 'site_settings', 'entries', 'service_categories', 'services', 'booking_settings',
        'availability_rules', 'availability_exceptions', 'bookings', 'artworks', 'orders', 'requests', 'quotes',
        'quote_payments', 'request_updates', 'courses', 'course_registrations', 'payments', 'invoices', 'notifications',
        'newsletter_subscribers', 'page_views', 'audit_log',
    ];

    public static function exposed(string $table): bool
    {
        return in_array($table, self::TABLES, true);
    }

    private static function p(string $perm): bool
    {
        return Ctx::can($perm);
    }

    private static function any(string ...$perms): bool
    {
        foreach ($perms as $p) if (Ctx::can($p)) return true;
        return false;
    }

    private static function own(string $col = 'user_id'): ?array
    {
        return Ctx::uid() ? ["`$col` = ?", [Ctx::uid()]] : null;
    }

    private static function or(?array ...$parts): ?array
    {
        $sql = [];
        $params = [];
        foreach ($parts as $p) {
            if ($p === null) continue;
            if ($p === self::ALL) return self::ALL;
            $sql[] = '(' . $p[0] . ')';
            array_push($params, ...$p[1]);
        }
        return $sql ? [implode(' OR ', $sql), $params] : null;
    }

    private static function when(bool $ok): ?array
    {
        return $ok ? self::ALL : null;
    }

    /** Entries the public may see: published, or scheduled and due. */
    private const PUBLIC_ENTRY = "`status` IN ('published','scheduled') AND COALESCE(`publish_at`, `created_at`) <= UTC_TIMESTAMP(6)";

    /** Entries of one category (content or research) the caller may see or change. */
    private static function entries(string $cat, string $all, string ...$own): ?array
    {
        $in = $cat === 'research' ? "`collection` = 'research'" : "`collection` <> 'research'";
        if (self::p("$cat.$all") || self::p("$cat.edit_all")) return ["$in", []];
        foreach ($own as $o) if (self::p("$cat.$o") && Ctx::uid()) return ["$in AND `author_id` = ?", [Ctx::uid()]];
        return null;
    }

    /** Payments and invoices: staff see those of the sections they work in. */
    private static function byPurpose(): ?array
    {
        $p = [];
        foreach (['order' => 'orders.view', 'booking' => 'bookings.view', 'quote' => 'requests.view', 'course' => 'courses.manage'] as $purpose => $perm) {
            if (self::p($perm)) $p[] = $purpose;
        }
        if (!$p) return null;
        return ['`purpose` IN (' . implode(',', array_fill(0, count($p), '?')) . ')', $p];
    }

    // ------------------------------------------------------------ select --
    public static function select(string $table): ?array
    {
        if (Ctx::$service) return self::ALL;
        return match ($table) {
            'role_permissions', 'audit_log' => self::when(Ctx::isAdmin()),
            'profiles' => self::or(self::own('id'), self::when(Ctx::isAdmin() || self::any('customers.view', 'bookings.view'))),
            'site_settings' => self::settingsRead(),
            'entries' => self::or([self::PUBLIC_ENTRY, []], self::entries('content', 'view', 'edit_own', 'create', 'delete'), self::entries('research', 'view', 'edit_own', 'create', 'delete')),
            'service_categories' => self::p('pricing.manage') ? self::ALL : ['`is_active` = 1', []],
            'services' => self::p('pricing.manage') ? self::ALL : ['`is_active` = 1', []],
            'booking_settings', 'availability_rules', 'availability_exceptions' => self::ALL,
            'bookings' => self::or(self::own(), self::when(self::any('bookings.view', 'calendar.view'))),
            'artworks' => self::p('artworks.view') ? self::ALL : ["`status` = 'published'", []],
            'orders' => self::or(self::own(), self::when(self::p('orders.view'))),
            'requests' => self::or(self::own(), self::when(self::p('requests.view'))),
            'quotes' => self::p('requests.view') ? self::ALL : (Ctx::uid() ? ["`user_id` = ? AND `status` <> 'draft'", [Ctx::uid()]] : null),
            'quote_payments' => self::or(self::own(), self::when(self::p('requests.view'))),
            'request_updates' => self::p('requests.view') ? self::ALL
                : (Ctx::uid() ? ['EXISTS (SELECT 1 FROM requests r WHERE r.id = request_updates.request_id AND r.user_id = ?)', [Ctx::uid()]] : null),
            'courses' => self::p('courses.manage') ? self::ALL : ["`status` IN ('published','closed')", []],
            'course_registrations' => self::or(self::own(), self::when(self::p('courses.manage'))),
            'payments', 'invoices' => self::or(self::own(), self::byPurpose()),
            'notifications' => self::own(),
            'newsletter_subscribers' => self::when(self::p('customers.view')),
            'page_views' => self::when(self::p('analytics.view')),
            default => null,
        };
    }

    // ------------------------------------------------------------ insert --
    /** May the caller add this row (checked after defaults and triggers ran)? Access::checkInsert adds the per-action rules. */
    public static function insert(string $table, array $row): bool
    {
        if (Ctx::$service) return true;
        $uid = Ctx::uid();
        // Visitors who are not signed in may only send forms and newsletter sign-ups.
        if ($uid === null && !in_array($table, ['requests', 'newsletter_subscribers'], true)) return false;
        return match ($table) {
            'role_permissions' => Ctx::isAdmin(),
            'site_settings' => self::settingsWrite((string) ($row['key'] ?? '')),
            'entries' => self::p(Access::entryCat($row) . '.create'),
            'service_categories', 'services' => self::p('pricing.manage'),
            'availability_rules' => self::p('calendar.settings'),
            'availability_exceptions' => self::p('calendar.add'),
            'artworks' => self::p('artworks.create'),
            'requests' => (($row['user_id'] ?? null) === null || $row['user_id'] === $uid) && !self::captchaRequired(),
            'quotes' => self::p('requests.quote_create'),
            'quote_payments' => $uid !== null && (($row['user_id'] ?? null) === $uid || self::p('requests.receipts')),
            'request_updates' => self::p('requests.status'),
            'courses' => self::p('courses.manage'),
            'notifications' => Ctx::isStaff(),
            'newsletter_subscribers' => ($row['unsubscribed_at'] ?? null) === null && !self::captchaRequired(),
            default => false,   // bookings, orders, payments, invoices... are created by the server only
        };
    }

    // ------------------------------------------------------------ update --
    /** Which existing rows the caller may change. Access::checkUpdate then checks each changed column. */
    public static function update(string $table): ?array
    {
        if (Ctx::$service) return self::ALL;
        if (Ctx::uid() === null) return null;
        return match ($table) {
            'role_permissions' => self::when(Ctx::isAdmin()),
            'profiles' => self::or(self::own('id'), self::when(Ctx::isAdmin())),
            'site_settings' => self::settingsRows(),
            // Edit rights, or publish rights on entries they can see (status-only changes are checked in Access).
            'entries' => self::or(self::entries('content', 'edit_all', 'edit_own'), self::entries('research', 'edit_all', 'edit_own'),
                self::any('content.publish', 'content.unpublish') ? self::entries('content', 'view', 'edit_own') : null,
                self::p('research.publish') ? self::entries('research', 'view', 'edit_own') : null),
            'service_categories', 'services' => self::when(self::p('pricing.manage')),
            'booking_settings' => self::when(self::p('bookings.settings')),
            'availability_rules' => self::when(self::p('calendar.settings')),
            'availability_exceptions' => self::when(self::p('calendar.edit')),
            'bookings' => self::when(self::any('bookings.edit', 'bookings.approve', 'bookings.cancel')),
            'artworks' => self::when(self::any('artworks.edit', 'artworks.details', 'artworks.publish')),
            'orders' => self::when(self::any('orders.status', 'orders.delivery', 'orders.process', 'orders.cancel')),
            'requests' => self::when(self::p('requests.status')),
            'quotes' => self::when(self::any('requests.quote_edit', 'requests.quote_approve')),
            'quote_payments' => self::when(self::p('requests.receipts')),
            'request_updates' => self::when(self::p('requests.status')),
            'courses', 'course_registrations' => self::when(self::p('courses.manage')),
            'notifications' => self::own(),
            default => null,
        };
    }

    /** Is the changed row still allowed (the policy's WITH CHECK)? */
    public static function updateCheck(string $table, array $row): bool
    {
        if (Ctx::$service) return true;
        return match ($table) {
            'profiles' => ($row['id'] ?? null) === Ctx::uid() || Ctx::isAdmin(),
            'site_settings' => self::settingsWrite((string) ($row['key'] ?? '')),
            'notifications' => ($row['user_id'] ?? null) === Ctx::uid(),
            default => self::update($table) !== null,
        };
    }

    // ------------------------------------------------------------ delete --
    public static function delete(string $table): ?array
    {
        if (Ctx::$service) return self::ALL;
        if (Ctx::uid() === null) return null;
        return match ($table) {
            'role_permissions' => self::when(Ctx::isAdmin()),
            'site_settings' => self::settingsRows(),
            'entries' => self::or(self::p('content.delete') ? self::entries('content', 'edit_all', 'edit_own') : null,
                self::p('research.delete') ? self::entries('research', 'edit_all', 'edit_own') : null),
            'service_categories', 'services' => self::when(self::p('pricing.manage')),
            'availability_rules' => self::when(self::p('calendar.settings')),
            'availability_exceptions' => self::when(self::p('calendar.delete')),
            'artworks' => self::when(self::p('artworks.delete')),
            'requests' => self::when(self::p('requests.delete')),
            'quotes' => self::when(self::p('requests.quote_edit')),
            'request_updates' => self::when(self::p('requests.status')),
            'courses' => self::when(self::p('courses.manage')),
            default => null,
        };
    }

    // ----------------------------------------------------------- helpers --
    /** Settings only the administrator may change: bills, bank & payment details, security. */
    public const ADMIN_SETTINGS = ['tax', 'payment_details', 'security'];

    private static function settingsWrite(string $key): bool
    {
        if (Ctx::isAdmin()) return true;
        if (in_array($key, self::ADMIN_SETTINGS, true)) return false;
        if (str_starts_with($key, 'page:') || in_array($key, ['nav', 'footer'], true)) return self::any('content.pages', 'website.edit');
        return self::p('website.edit');
    }

    private static function settingsRows(): ?array
    {
        if (Ctx::isAdmin()) return self::ALL;
        $admin = "`key` NOT IN ('" . implode("','", self::ADMIN_SETTINGS) . "')";
        if (self::p('website.edit')) return [$admin, []];
        if (self::p('content.pages')) return ["`key` LIKE 'page:%' OR `key` IN ('nav','footer')", []];
        return null;
    }

    /** Everyone reads the public settings. Bill settings ('tax') only staff who make bills; bank fields are removed (Access::redact). */
    private static function settingsRead(): array
    {
        if (Ctx::isAdmin() || self::any('requests.view', 'orders.view', 'pricing.manage', 'website.edit')) return self::ALL;
        return ["`key` <> 'tax'", []];
    }

    /** site_settings 'security'.captcha_required: forms must then go through submit-form. */
    public static function captchaRequired(): bool
    {
        $v = Db::value("SELECT value FROM site_settings WHERE `key` = 'security'");
        if (!$v) return false;
        $j = json_decode((string) $v, true);
        return filter_var($j['captcha_required'] ?? false, FILTER_VALIDATE_BOOLEAN);
    }
}
