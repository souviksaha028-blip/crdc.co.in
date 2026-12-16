<?php
// FILE #1050 · API: notifications by email as well as in the account, and the email log · see docs/FILE-MAP.md
declare(strict_types=1);

namespace Crdc;

/**
 * One place for "tell this person": the in-app notification and the same news by email, from the CRDC
 * no-reply address, in the shared branded layout (Mail.php). Every email, from here or elsewhere, is
 * recorded in email_log (Mail::record): who, which event, sent / failed / skipped, and the error.
 *
 *   functions/v1/email-log  (administrator only)  list with filters and counts
 */
final class Notify
{
    /**
     * In-app notification plus an email to the account's address. $link is a site path (customer/…, admin/…).
     * Never throws: a notice must not undo the change it reports.
     */
    public static function user(?string $userId, string $event, string $title, ?string $body, ?string $link, ?string $entity = null, ?string $entityId = null): void
    {
        if (!$userId) return;
        try {
            Hooks::notify($userId, $title, $body, $link);
            $u = Db::one('SELECT email, full_name FROM profiles WHERE id = ?', [$userId]);
            if (!$u || !$u['email']) return;
            self::email((string) $u['email'], $event, $title, (string) ($u['full_name'] ?? ''), $body, $link, $entity, $entityId);
        } catch (\Throwable $e) {
            error_log('[crdc] notify failed: ' . $e->getMessage());
        }
    }

    /** The standard notice email: greeting, the news, an optional details table and a dashboard button. */
    public static function email(string $to, string $event, string $subject, string $name, ?string $body, ?string $link, ?string $entity = null, ?string $entityId = null, array $rows = []): bool
    {
        Mail::about($event, $entity, $entityId);
        return Mail::send($to, $subject . ' — CRDC', '<p>Dear ' . Mail::esc($name !== '' ? $name : 'friend') . ',</p>'
            . ($body !== null && $body !== '' ? '<p>' . nl2br(Mail::esc($body)) . '</p>' : '')
            . ($rows ? Mail::rows($rows) : '')
            . ($link ? Mail::button(Mail::siteUrl($link), str_starts_with($link, 'admin/') ? 'Open in dashboard' : 'Open your account') : ''));
    }

    /** The administrator's copy of a notice (the admin_email address in config). */
    public static function admin(string $event, string $subject, array $rows, ?string $link, ?string $entity = null, ?string $entityId = null): void
    {
        $to = Mail::adminEmail();
        if ($to === '') return;
        Mail::about($event, $entity, $entityId);
        Mail::send($to, $subject, Mail::rows($rows) . ($link ? Mail::button(Mail::siteUrl($link), 'Open in dashboard') : ''));
    }

    /** A request's client (signed in or not): progress on their commission, material order or other request. */
    public static function requestClient(array $r, string $event, string $title, ?string $body): void
    {
        try {
            if ($r['user_id'] ?? null) Hooks::notify($r['user_id'], $title, $body, 'customer/requests.html');
            if (!empty($r['email'])) self::email((string) $r['email'], $event, $title . ' · ' . $r['code'], (string) ($r['name'] ?? ''), $body, 'customer/requests.html', 'requests', (string) $r['id'],
                [['Reference', $r['code']], ['Subject', $r['subject'] ?? '']]);
        } catch (\Throwable $e) {
            error_log('[crdc] request notice failed: ' . $e->getMessage());
        }
    }

    // ---------------------------------------------------------- email log --
    public static function log(): never
    {
        Ctx::requireUser();
        if (!Ctx::isAdmin()) throw new HttpError(403, 'Only the administrator can read the email log');
        $b = Http::json();
        $where = ['1 = 1'];
        $p = [];
        $status = (string) ($b['status'] ?? '');
        if (in_array($status, ['sent', 'failed', 'skipped'], true)) { $where[] = 'status = ?'; $p[] = $status; }
        $event = trim((string) ($b['event'] ?? ''));
        if ($event !== '') { $where[] = 'event LIKE ?'; $p[] = str_replace(['%', '_'], ['\\%', '\\_'], mb_substr($event, 0, 60)) . '%'; }
        $q = trim((string) ($b['q'] ?? ''));
        if ($q !== '') { $where[] = '(recipient LIKE ? OR subject LIKE ?)'; $like = '%' . str_replace(['%', '_'], ['\\%', '\\_'], mb_substr($q, 0, 100)) . '%'; $p[] = $like; $p[] = $like; }
        $limit = max(1, min(500, (int) ($b['limit'] ?? 200)));
        $rows = Db::all('SELECT id, created_at, recipient, subject, event, entity, entity_id, driver, status, error, attachments FROM email_log WHERE ' . implode(' AND ', $where) . " ORDER BY id DESC LIMIT $limit", $p);
        foreach ($rows as &$r) { $r['id'] = (int) $r['id']; $r['created_at'] = Db::isoOut((string) $r['created_at']); $r['attachments'] = (int) $r['attachments']; }
        unset($r);
        $counts = [];
        foreach (Db::all("SELECT status, COUNT(*) AS n FROM email_log WHERE created_at > UTC_TIMESTAMP(6) - INTERVAL 30 DAY GROUP BY status") as $c) $counts[$c['status']] = (int) $c['n'];
        $events = array_column(Db::all('SELECT DISTINCT event FROM email_log WHERE event IS NOT NULL ORDER BY event LIMIT 200'), 'event');
        Http::send(['emails' => $rows, 'counts' => $counts, 'events' => $events]);
    }
}
