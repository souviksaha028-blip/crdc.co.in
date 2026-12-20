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
        'availability_rules', 'availability_exceptions', 'bookings', 'consultants', 'consultant_services', 'class_series', 'class_sessions', 'artworks', 'artwork_categories', 'artwork_series', 'collaborators', 'professions', 'orders', 'requests', 'quotes',
        'quote_payments', 'request_updates', 'courses', 'course_registrations', 'payments', 'invoices', 'notifications',
        'newsletter_subscribers', 'page_views', 'audit_log', 'content_revisions', 'content_versions', 'advance_posts',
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
        $in = match ($cat) { 'research' => "`collection` = 'research'", 'journal' => "`collection` = 'journal'", default => "`collection` NOT IN ('research','journal')" };
        if (self::p("$cat.$all") || self::p("$cat.edit_all")) return ["$in", []];
        foreach ($own as $o) if (self::p("$cat.$o") && Ctx::uid()) return ["$in AND `author_id` = ?", [Ctx::uid()]];
        return null;
    }

    /** Payments and invoices: staff see those of the sections they work in. */
    private static function byPurpose(): ?array
    {
        $p = [];
        foreach (['order' => 'orders.view', 'booking' => 'bookings.view', 'quote' => 'requests.view', 'course' => 'courses.manage', 'link' => 'paylinks.view'] as $purpose => $perm) {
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
            // Homepage pop-ups: visitors see published posts inside their dates; drafts and expired posts stay with the administrator.
            'advance_posts' => Ctx::isAdmin() ? self::ALL : ["`status` = 'published' AND (`starts_at` IS NULL OR `starts_at` <= UTC_TIMESTAMP(6)) AND (`ends_at` IS NULL OR `ends_at` > UTC_TIMESTAMP(6))", []],
            'profiles' => self::or(self::own('id'), self::when(Ctx::isAdmin() || self::any('customers.view', 'bookings.view'))),
            'site_settings' => self::settingsRead(),
            'entries' => self::or([self::PUBLIC_ENTRY, []], self::entries('content', 'view', 'edit_own', 'create', 'delete'), self::entries('research', 'view', 'edit_own', 'create', 'delete'), self::entries('journal', 'view', 'edit_own', 'create', 'delete_own')),
            'service_categories', 'services' => self::any('pricing.manage', 'pricing.view') ? self::ALL : ['`is_active` = 1', []],
            'booking_settings', 'availability_rules', 'consultant_services' => self::ALL,
            // Personal leave of consultants is for staff; clients see the studio's holidays and blocked dates.
            'availability_exceptions' => self::any('calendar.view', 'bookings.view', 'consultants.view', 'consultants.assign') ? self::ALL : ['`consultant_id` IS NULL', []],
            // Clients see active consultants (name, title, photo, biography); contact details are removed (Access::hidden).
            'consultants' => self::any('consultants.view', 'consultants.assign', 'bookings.view', 'calendar.view', 'pricing.view') ? self::ALL : ['`is_active` = 1', []],
            'class_series' => self::any('pricing.view', 'pricing.sessions', 'bookings.view') ? self::ALL : ["`status` = 'open'", []],
            'class_sessions' => self::any('pricing.view', 'pricing.sessions', 'bookings.view') ? self::ALL : ["`status` = 'scheduled'", []],
            // Clients see their own bookings (not CRDC's unfinished drafts); staff who only make custom bookings see theirs.
            'bookings' => self::or(Ctx::uid() ? ["`user_id` = ? AND `status` <> 'draft'", [Ctx::uid()]] : null, self::when(self::any('bookings.view', 'calendar.view')),
                self::p('bookings.custom') && Ctx::uid() ? ["`kind` = 'custom' AND (`created_by` = ? OR `assigned_to` = ?)", [Ctx::uid(), Ctx::uid()]] : null),
            // A collaborator's artwork is public only while the collaborator is published and "artwork in the artwork section" is on.
            'artworks' => self::any('artworks.view', 'artworks.taxonomy') ? self::ALL
                : ["`status` = 'published' AND (`collaborator_id` IS NULL OR `collaborator_id` IN (SELECT c.id FROM collaborators c WHERE c.status = 'published' AND c.art_public = 1))", []],
            'artwork_categories', 'artwork_series' => self::any('artworks.view', 'artworks.taxonomy') ? self::ALL : ["`status` = 'published'", []],
            'collaborators' => self::p('collaborators.view') ? self::ALL : ["`status` = 'published'", []],
            'professions' => self::p('collaborators.view') ? self::ALL : ['`merged_into` IS NULL', []],
            'orders' => self::or(self::own(), self::when(self::p('orders.view'))),
            'requests' => self::or(self::own(), self::when(self::p('requests.view'))),
            'quotes' => self::p('requests.view') ? self::ALL : (Ctx::uid() ? ["`user_id` = ? AND `status` <> 'draft'", [Ctx::uid()]] : null),
            'quote_payments' => self::or(self::own(), self::when(self::p('requests.view'))),
            'request_updates' => self::p('requests.view') ? self::ALL
                : (Ctx::uid() ? ['EXISTS (SELECT 1 FROM requests r WHERE r.id = request_updates.request_id AND r.user_id = ?)', [Ctx::uid()]] : null),
            'courses' => self::any('courses.manage', 'courses.view') ? self::ALL : ["`status` IN ('published','closed')", []],
            'course_registrations' => self::or(self::own(), self::when(self::any('courses.manage', 'courses.view'))),
            'content_revisions' => Ctx::isAdmin() ? self::ALL : (Ctx::isStaff() ? self::own('author_id') : null),
            'content_versions' => self::when(Ctx::isAdmin()),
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
            'role_permissions', 'advance_posts' => Ctx::isAdmin(),
            'site_settings' => self::settingsWrite((string) ($row['key'] ?? '')),
            // Public website content: employees and collaborators save drafts for approval instead (Review.php).
            'entries', 'service_categories', 'services', 'artworks', 'artwork_categories', 'artwork_series', 'collaborators', 'courses' => Ctx::isAdmin(),
            'availability_rules' => self::p('calendar.settings'),
            'availability_exceptions' => self::p('calendar.add'),
            'consultants', 'consultant_services' => Ctx::isAdmin(),
            'requests' => (($row['user_id'] ?? null) === null || $row['user_id'] === $uid) && !self::captchaRequired(),
            'quotes' => self::p('requests.quote_create'),
            'quote_payments' => $uid !== null && (($row['user_id'] ?? null) === $uid || self::p('requests.receipts')),
            'request_updates' => self::p('requests.status'),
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
            'role_permissions', 'advance_posts' => self::when(Ctx::isAdmin()),
            'profiles' => self::or(self::own('id'), self::when(Ctx::isAdmin())),
            'site_settings' => self::settingsRows(),
            'entries', 'service_categories', 'services', 'artworks', 'artwork_categories', 'artwork_series', 'collaborators', 'courses' => self::when(Ctx::isAdmin()),
            'booking_settings' => self::when(self::p('bookings.settings')),
            'availability_rules' => self::when(self::p('calendar.settings')),
            'availability_exceptions' => self::when(self::p('calendar.edit')),
            'consultants', 'consultant_services' => self::when(Ctx::isAdmin()),
            'bookings' => self::when(self::any('bookings.edit', 'bookings.approve', 'bookings.cancel')),
            'orders' => self::when(self::any('orders.status', 'orders.delivery', 'orders.process', 'orders.cancel')),
            'requests' => self::when(self::p('requests.status')),
            'quotes' => self::when(self::any('requests.quote_edit', 'requests.quote_approve')),
            'quote_payments' => self::when(self::p('requests.receipts')),
            'request_updates' => self::when(self::p('requests.status')),
            'course_registrations' => self::when(self::p('courses.manage')),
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
            'role_permissions', 'advance_posts' => self::when(Ctx::isAdmin()),
            'site_settings' => self::settingsRows(),
            'entries', 'service_categories', 'services', 'artworks', 'artwork_categories', 'artwork_series', 'collaborators', 'courses' => self::when(Ctx::isAdmin()),
            'availability_rules' => self::when(self::p('calendar.settings')),
            'availability_exceptions' => self::when(self::p('calendar.delete')),
            'consultants', 'consultant_services' => self::when(Ctx::isAdmin()),
            'requests' => self::when(self::p('requests.delete')),
            'quotes' => self::when(self::p('requests.quote_edit')),
            'request_updates' => self::when(self::p('requests.status')),
            default => null,
        };
    }

    // ----------------------------------------------------------- helpers --
    /** Settings only the administrator may change: bills, bank & payment details, security. */
    public const ADMIN_SETTINGS = ['tax', 'payment_details', 'security'];

    /** Website settings are changed by the administrator; staff send drafts for approval (Review.php). */
    private static function settingsWrite(string $key): bool
    {
        return Ctx::isAdmin();
    }

    private static function settingsRows(): ?array
    {
        return self::when(Ctx::isAdmin());
    }

    /** Everyone reads the public settings. Bill settings ('tax') only staff who make bills; bank fields are removed (Access::redact). */
    private static function settingsRead(): array
    {
        if (Ctx::isAdmin() || self::any('requests.view', 'orders.view', 'pricing.manage', 'pricing.view', 'web_bills.view', 'web_bills.edit')) return self::ALL;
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
