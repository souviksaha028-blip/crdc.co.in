<?php
// FILE #1050 · API: notifications by email as well as in the account, and the email log · see docs/FILE-MAP.md
declare(strict_types=1);

namespace Crdc;

/**
 * One place for "tell this person": the in-app notification and the same news by email, from the CRDC
 * no-reply address, in the shared branded layout (Mail.php). Every email, from here or elsewhere, is
 * recorded in email_log (Mail::record): who, which event, sent / failed / skipped, and the error.
 *
 *   functions/v1/email-log  (administrator only)  list with filters and counts; action "copy" sets the second address for approval emails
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

    /**
     * Something waits for the administrator's approval: an email to every administrator's own address, to the second
     * address they chose (Email log page) and to admin_email.
     * $changes: [{label, before, after}] shown side by side; $button: the words on the button.
     */
    public static function approval(string $event, string $subject, array $rows, array $changes, string $link, string $button, ?string $entity = null, ?string $entityId = null): void
    {
        try {
            $to = array_column(Db::all("SELECT u.email FROM users u JOIN profiles p ON p.id = u.id WHERE p.role = 'admin' AND COALESCE(p.is_active, 1) = 1"), 'email');
            array_push($to, ...self::copies(), ...[Mail::adminEmail()]);
            $html = Mail::rows($rows) . self::sideBySide($changes) . Mail::button(Mail::siteUrl($link), $button);
            foreach (array_unique(array_filter(array_map(fn($x) => strtolower(trim((string) $x)), $to))) as $x) {
                Mail::about($event, $entity, $entityId);
                Mail::send($x, $subject, $html);
            }
        } catch (\Throwable $e) {
            error_log('[crdc] approval notice failed: ' . $e->getMessage());
        }
    }

    /** The second addresses of the active administrators. */
    private static function copies(): array
    {
        try {
            return array_column(Db::all("SELECT c.email FROM notice_copies c JOIN profiles p ON p.id = c.user_id WHERE p.role = 'admin' AND COALESCE(p.is_active, 1) = 1"), 'email');
        } catch (\Throwable) { return []; }   // before setup.php made the table: the first addresses still get theirs
    }

    /** Set or take away the caller's second address. Both addresses are told, so that a wrong or foreign one is noticed. */
    private static function copy(string $email): never
    {
        $me = (string) Ctx::uid();
        $email = strtolower(trim($email));
        $own = strtolower((string) Db::value('SELECT email FROM users WHERE id = ?', [$me]));
        $was = Db::value('SELECT email FROM notice_copies WHERE user_id = ?', [$me]);
        if ($email !== '' && (!filter_var($email, FILTER_VALIDATE_EMAIL) || strlen($email) > 255)) throw new HttpError(400, 'Please enter a valid email address');
        if ($email !== '' && $email === $own) throw new HttpError(400, 'This is your account’s own address. It gets these emails already.');
        if ($email === '') Db::run('DELETE FROM notice_copies WHERE user_id = ?', [$me]);
        else Db::run('INSERT INTO notice_copies (user_id, email) VALUES (?, ?) ON DUPLICATE KEY UPDATE email = VALUES(email)', [$me, $email]);
        $sent = null;
        if ($email !== (string) $was) {
            Activity::log(['action' => 'notice.copy', 'section' => 'settings', 'entity' => 'notice_copies', 'entity_id' => $me, 'detail' => ['title' => $email === '' ? 'Second address for approval emails taken away' : 'Second address for approval emails set']]);
            $link = 'admin/emails.html';
            if ($email !== '') $sent = self::email($email, 'notice.copy', 'Approval emails will also come here', '', "This address was added to the CRDC administration. From now on it also gets an email whenever something waits for the administrator's approval.", $link);
            self::email($own, 'notice.copy', $email === '' ? 'Approval emails no longer go to a second address' : 'Approval emails now also go to a second address', '',
                ($email === '' ? 'They come only to this address again.' : "The second address is $email.") . ' If you did not change this, please change your password and check the Email log page.', $link);
        }
        Http::send(['own' => $own, 'copy' => $email, 'sent' => $sent]);
    }

    private static function sideBySide(array $changes): string
    {
        if (!$changes) return '';
        $cell = fn($s, $bg) => '<td style="padding:8px;border:1px solid #e3dccd;background:' . $bg . ';vertical-align:top;width:50%">' . ($s === '' ? '<i>(empty)</i>' : Mail::esc(mb_strlen($s) > 220 ? mb_substr($s, 0, 220) . '…' : $s)) . '</td>';
        $out = '<tr><th style="text-align:left;padding:6px 8px">Before</th><th style="text-align:left;padding:6px 8px">After</th></tr>';
        foreach (array_slice($changes, 0, 8) as $c) {
            $out .= '<tr><td colspan="2" style="padding:10px 0 4px;font-weight:bold">' . Mail::esc($c['label']) . '</td></tr><tr>' . $cell($c['before'], '#f8ecea') . $cell($c['after'], '#eaf2ee') . '</tr>';
        }
        $more = count($changes) - 8;
        return '<table style="width:100%;border-collapse:collapse;margin:18px 0;table-layout:fixed;word-wrap:break-word">' . $out . '</table>' . ($more > 0 ? "<p>And $more more.</p>" : '');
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
        if (($b['action'] ?? '') === 'copy') self::copy((string) (is_scalar($b['email'] ?? '') ? $b['email'] ?? '' : ''));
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
        Http::send(['emails' => $rows, 'counts' => $counts, 'events' => $events,
            'own' => (string) Db::value('SELECT email FROM users WHERE id = ?', [Ctx::uid()]), 'copy' => (string) Db::value('SELECT email FROM notice_copies WHERE user_id = ?', [Ctx::uid()])]);
    }
}
