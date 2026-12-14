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
        return Ctx::hasPerm($perm);
    }

    private static function any(string ...$perms): bool
    {
        foreach ($perms as $p) if (Ctx::hasPerm($p)) return true;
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

    // ------------------------------------------------------------ select --
    public static function select(string $table): ?array
    {
        if (Ctx::$service) return self::ALL;
        return match ($table) {
            'role_permissions' => self::when(Ctx::isStaff()),
            'profiles' => self::or(self::own('id'), self::when(self::any('customers', 'bookings'))),
            'site_settings' => self::any('settings', 'pricing', 'requests') ? self::ALL : ["`key` <> 'tax'", []],
            'entries' => self::p('content') ? self::ALL
                : (Ctx::level('content') === 'own'
                    ? ["(`author_id` = ? OR (`status` IN ('published','scheduled') AND COALESCE(`publish_at`, `created_at`) <= UTC_TIMESTAMP(6)))", [Ctx::uid()]]
                    : ["`status` IN ('published','scheduled') AND COALESCE(`publish_at`, `created_at`) <= UTC_TIMESTAMP(6)", []]),
            'service_categories' => self::any('pricing', 'content') ? self::ALL : ['`is_active` = 1', []],
            'services' => self::p('pricing') ? self::ALL : ['`is_active` = 1', []],
            'booking_settings', 'availability_rules', 'availability_exceptions' => self::ALL,
            'bookings' => self::or(self::own(), self::when(self::p('bookings'))),
            'artworks' => self::p('shop') ? self::ALL : ["`status` = 'published'", []],
            'orders' => self::or(self::own(), self::when(self::p('shop'))),
            'requests' => self::or(self::own(), self::when(self::p('requests'))),
            'quotes' => self::p('requests') ? self::ALL : (Ctx::uid() ? ["`user_id` = ? AND `status` <> 'draft'", [Ctx::uid()]] : null),
            'quote_payments' => self::or(self::own(), self::when(self::p('requests'))),
            'request_updates' => self::p('requests') ? self::ALL
                : (Ctx::uid() ? ['EXISTS (SELECT 1 FROM requests r WHERE r.id = request_updates.request_id AND r.user_id = ?)', [Ctx::uid()]] : null),
            'courses' => self::p('education') ? self::ALL : ["`status` IN ('published','closed')", []],
            'course_registrations' => self::or(self::own(), self::when(self::p('education'))),
            'payments', 'invoices' => self::or(self::own(), self::when(self::any('shop', 'bookings'))),
            'notifications' => self::own(),
            'newsletter_subscribers' => self::when(self::p('customers')),
            'page_views' => self::when(self::p('analytics')),
            'audit_log' => self::when(Ctx::isAdmin()),
            default => null,
        };
    }

    // ------------------------------------------------------------ insert --
    /** May the caller add this row (checked after defaults and triggers ran)? */
    public static function insert(string $table, array $row): bool
    {
        if (Ctx::$service) return true;
        $uid = Ctx::uid();
        // Visitors who are not signed in may only send forms and newsletter sign-ups.
        if ($uid === null && !in_array($table, ['requests', 'newsletter_subscribers'], true)) return false;
        return match ($table) {
            'role_permissions' => Ctx::isAdmin(),
            'site_settings' => self::settingsWrite((string) ($row['key'] ?? '')),
            'entries' => self::p('content') || (Ctx::level('content') === 'own' && ($row['author_id'] ?? null) === Ctx::uid()),
            'service_categories' => self::any('pricing', 'content'),
            'services' => self::p('pricing'),
            'availability_rules', 'availability_exceptions' => self::p('bookings'),
            'artworks' => self::p('shop'),
            'requests' => (($row['user_id'] ?? null) === null || $row['user_id'] === $uid) && !self::captchaRequired(),
            'quotes' => self::p('requests') && self::p('pricing'),
            'quote_payments' => $uid !== null && (($row['user_id'] ?? null) === $uid || self::p('requests')),
            'request_updates' => self::p('requests'),
            'courses' => self::p('education'),
            'notifications' => Ctx::isStaff(),
            'newsletter_subscribers' => ($row['unsubscribed_at'] ?? null) === null && !self::captchaRequired(),
            default => false,   // bookings, orders, payments, invoices... are created by the server only
        };
    }

    // ------------------------------------------------------------ update --
    /** Which existing rows the caller may change. */
    public static function update(string $table): ?array
    {
        if (Ctx::$service) return self::ALL;
        if (Ctx::uid() === null) return null;
        return match ($table) {
            'role_permissions' => self::when(Ctx::isAdmin()),
            'profiles' => self::or(self::own('id'), self::when(Ctx::isAdmin())),
            'site_settings' => self::settingsRows(),
            'entries' => self::p('content') ? self::ALL : (Ctx::level('content') === 'own' ? ['`author_id` = ?', [Ctx::uid()]] : null),
            'service_categories' => self::when(self::any('pricing', 'content')),
            'services' => self::when(self::p('pricing')),
            'booking_settings', 'availability_rules', 'availability_exceptions', 'bookings' => self::when(self::p('bookings')),
            'artworks', 'orders' => self::when(self::p('shop')),
            'requests', 'quote_payments', 'request_updates' => self::when(self::p('requests')),
            'quotes' => self::when(self::p('requests') && self::p('pricing')),
            'courses', 'course_registrations' => self::when(self::p('education')),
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
            'entries' => self::p('content') ? self::ALL : (Ctx::level('content') === 'own' ? ['`author_id` = ?', [Ctx::uid()]] : null),
            'service_categories' => self::when(self::any('pricing', 'content')),
            'services' => self::when(self::p('pricing')),
            'availability_rules', 'availability_exceptions' => self::when(self::p('bookings')),
            'artworks' => self::when(self::p('shop')),
            'requests' => self::when(Ctx::isAdmin()),
            'quotes' => self::when(self::p('requests') && self::p('pricing')),
            'request_updates' => self::when(self::p('requests')),
            'courses' => self::when(self::p('education')),
            default => null,
        };
    }

    // ----------------------------------------------------------- helpers --
    private static function settingsWrite(string $key): bool
    {
        return self::p('settings') || (self::p('content') && (str_starts_with($key, 'page:') || in_array($key, ['nav', 'footer'], true)));
    }

    private static function settingsRows(): ?array
    {
        if (self::p('settings')) return self::ALL;
        if (self::p('content')) return ["`key` LIKE 'page:%' OR `key` IN ('nav','footer')", []];
        return null;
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
