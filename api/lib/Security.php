<?php
// FILE #1063 · API: security event log (sign-in failures, lock-outs, password and passkey changes, blocked page content) · see docs/FILE-MAP.md
declare(strict_types=1);

namespace Crdc;

/**
 * Security events, written to the same tamper-proof history as the activity log (audit_log, section 'security'),
 * so only the administrator can read them and nobody can change or delete them.
 *
 * Never stored: passwords, codes, tokens, session ids, full email addresses of people without an account,
 * or request bodies. An email address is kept only masked (so***@gmail.com), and each bucket (an email or an
 * internet address) is recorded at most once per window, so an attack cannot fill the log.
 */
final class Security
{
    /** One event. $userId: the account it is about (null when the address has no account). */
    public static function event(string $action, string $outcome = 'ok', array $detail = [], ?string $userId = null): void
    {
        Activity::log(['actor' => $userId, 'action' => $action, 'section' => 'security', 'entity' => 'security',
            'entity_id' => $userId, 'outcome' => $outcome, 'detail' => array_filter($detail, fn ($v) => $v !== null && $v !== '')]);
    }

    /** so***@gmail.com — enough to recognise, not enough to collect addresses from the log. */
    public static function maskEmail(?string $email): ?string
    {
        $email = strtolower(trim((string) $email));
        if ($email === '' || !str_contains($email, '@')) return null;
        [$name, $domain] = explode('@', $email, 2);
        return mb_substr($name, 0, 2) . '***@' . mb_substr($domain, 0, 80);
    }

    /** What a throttle bucket is about, without the email address itself. */
    private static function bucketInfo(string $bucket): array
    {
        $parts = explode(':', $bucket);
        $what = $parts[0] ?? 'request';
        $kind = $parts[1] ?? '';
        $value = implode(':', array_slice($parts, 2));
        if ($kind === 'email') return [$what, ['email' => self::maskEmail($value)]];
        if ($kind === 'ip') return [$what, []];   // the row already carries the internet address
        return [$what, []];
    }

    /**
     * A limit was reached (Auth throttle). Recorded once per bucket per 15 minutes; when it is a staff
     * account's sign-in, the administrators are told in the panel.
     */
    public static function limited(string $bucket, int $max, int $seconds): void
    {
        try {
            $key = 'limit:' . substr(hash('sha256', $bucket), 0, 32);
            $seen = (int) Db::value("SELECT COUNT(*) FROM audit_log WHERE section = 'security' AND action = 'rate_limited' AND entity = 'security'
                AND JSON_UNQUOTE(JSON_EXTRACT(detail, '$.key')) = ? AND created_at > UTC_TIMESTAMP(6) - INTERVAL 15 MINUTE", [$key]);
            if ($seen) return;
            [$what, $extra] = self::bucketInfo($bucket);
            $userId = null;
            if (isset($extra['email']) && ($email = self::bucketEmail($bucket)) !== null) {
                $userId = Db::value('SELECT id FROM users WHERE email = ?', [$email]);
            }
            self::event('rate_limited', 'denied', ['key' => $key, 'what' => $what, 'limit' => "$max in " . intdiv($seconds, 60) . ' min'] + $extra, $userId ? (string) $userId : null);
            if ($userId && in_array($what, ['login', 'otp-verify'], true) && self::isStaff((string) $userId)) {
                $who = Db::one('SELECT full_name, email FROM profiles WHERE id = ?', [$userId]);
                foreach (Db::all("SELECT id FROM profiles WHERE role = 'admin' AND COALESCE(is_active, 1) = 1") as $a) {
                    Hooks::notify($a['id'], 'Sign-in locked for 15 minutes', ($who['full_name'] ?? '') . ' (' . self::maskEmail($who['email'] ?? '') . '): too many wrong attempts. If this was not them, review the security log.', 'admin/activity.html?section=security');
                }
            }
        } catch (\Throwable $t) {
            error_log('[crdc-api] security log: ' . $t->getMessage());
        }
    }

    private static function bucketEmail(string $bucket): ?string
    {
        $parts = explode(':', $bucket, 3);
        return ($parts[1] ?? '') === 'email' && isset($parts[2]) ? $parts[2] : null;
    }

    private static function isStaff(string $userId): bool
    {
        $role = Db::value('SELECT role FROM profiles WHERE id = ?', [$userId]);
        return $role !== null && !in_array($role, ['customer', 'anon'], true);
    }

    /**
     * A failed sign-in. Staff accounts are already recorded by Activity (section 'account');
     * this records visitors & students and addresses without an account, masked.
     */
    public static function loginFailed(?array $user, string $email, string $reason): void
    {
        if ($user && self::isStaff((string) $user['id'])) return;
        self::event('login_failed', 'failed', ['reason' => $reason, 'email' => self::maskEmail($email), 'account' => $user ? 'visitor & student' : 'no account'], $user['id'] ?? null);
    }

    // ---------------------------------------------------- blocked content --
    /**
     * functions/v1/csp-report: the browser tells us it blocked something the Content-Security-Policy does not allow.
     * Kept: the directive, the blocked host (not the full address) and the page path. Once per kind per day.
     */
    public static function cspReport(): never
    {
        Auth::throttlePublic('csp:ip:' . (Http::clientIp() ?? '-'), 60, 3600);
        Auth::attemptPublic('csp:ip:' . (Http::clientIp() ?? '-'), false);
        $raw = Http::rawBody();
        $b = $raw !== '' ? json_decode(substr($raw, 0, 20000), true) : null;
        $reports = [];
        if (is_array($b) && isset($b['csp-report']) && is_array($b['csp-report'])) $reports[] = $b['csp-report'];       // report-uri format
        elseif (is_array($b) && array_is_list($b)) foreach (array_slice($b, 0, 10) as $r) if (is_array($r['body'] ?? null)) $reports[] = $r['body'];   // Reporting API
        foreach ($reports as $r) {
            $dir = self::clip($r['effective-directive'] ?? $r['effectiveDirective'] ?? $r['violated-directive'] ?? '', 60);
            $blocked = (string) ($r['blocked-uri'] ?? $r['blockedURL'] ?? '');
            $host = preg_match('#^https?://#i', $blocked) ? (string) parse_url($blocked, PHP_URL_HOST) : self::clip($blocked, 40);   // inline, eval, data, blob…
            $page = (string) parse_url((string) ($r['document-uri'] ?? $r['documentURL'] ?? ''), PHP_URL_PATH);
            $mode = ($r['disposition'] ?? '') === 'enforce' ? 'blocked' : 'would block';
            if ($dir === '') continue;
            $key = 'csp:' . substr(hash('sha256', "$dir|$host|$page|$mode"), 0, 32);
            $seen = (int) Db::value("SELECT COUNT(*) FROM audit_log WHERE section = 'security' AND action = 'csp' AND JSON_UNQUOTE(JSON_EXTRACT(detail, '$.key')) = ?
                AND created_at > UTC_TIMESTAMP(6) - INTERVAL 1 DAY", [$key]);
            if ($seen) continue;
            self::event('csp', $mode === 'blocked' ? 'denied' : 'ok', ['key' => $key, 'directive' => $dir, 'blocked' => self::clip($host, 120), 'page' => self::clip($page, 200), 'mode' => $mode]);
        }
        Http::send(null, 204);
    }

    private static function clip(mixed $v, int $n): string
    {
        return mb_substr(preg_replace('/[^\w\-.:\/ \']/u', '', is_scalar($v) ? (string) $v : ''), 0, $n);
    }
}
