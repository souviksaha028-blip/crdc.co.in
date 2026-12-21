<?php
// FILE #1056 · API: customer reviews and ratings, moderation, and the "Highly rated" highlight · see docs/FILE-MAP.md
declare(strict_types=1);

namespace Crdc;

/**
 * functions/v1/reviews
 *   summary   (anyone)  { services: [ids], courses: [ids], consultants: [ids] } -> ratings from APPROVED reviews only:
 *                       { services: {id: {count, average, highlight}}, ..., rule }
 *   list      (anyone)  { type: service|course|consultant, id, offset } -> approved reviews, newest first
 *   eligible  (signed in) what the client may review: their completed bookings and their places on courses that have ended
 *   submit    (signed in) { booking_id | registration_id, rating 1-5, body, show_name } -> a new review or an edit of theirs;
 *                       either way it waits for moderation again
 *   withdraw  (signed in) { id } their own review
 *   admin     (reviews.view)      { status, q } every review with its client and booking
 *   moderate  (reviews.moderate)  { id, do: approve|hide|remove|restore|reply, note, reply }
 *   settings  (anyone) / settings_save (administrator) whether reviews are shown and the highlight rule
 *
 * Rules (addendum section 10): only clients with a completed booking (or an ended course place) can write a review,
 * one per booking (one per multi-day group); nothing is shown or counted until approved; averages come only from
 * approved reviews; staff cannot write or change a client's words or rating, only approve, hide, remove or reply.
 * The highlight is computed from those numbers with a published rule; the administrator can only switch it on or off
 * and set the rule (never below 3 reviews or a 4.0 average).
 */
final class Reviews
{
    private const DEFAULTS = ['enabled' => true, 'highlight' => false, 'label' => 'Highly rated', 'min_reviews' => 5, 'min_average' => 4.5];

    private static function raise(string $msg, int $code = 400): never
    {
        throw new HttpError($code, $msg, $code === 403 ? '42501' : 'P0001');
    }

    public static function route(): never
    {
        $b = Http::json();
        Http::send(match ((string) ($b['action'] ?? '')) {
            'summary' => self::summary($b),
            'list' => self::list($b),
            'eligible' => self::eligible(),
            'submit' => ['review' => self::submit($b)],
            'withdraw' => self::withdraw((string) ($b['id'] ?? '')),
            'admin' => self::admin($b),
            'moderate' => ['review' => self::moderate($b)],
            'settings' => ['settings' => self::settings()],
            'settings_save' => ['settings' => self::settingsSave($b)],
            default => self::raise('Unknown action'),
        });
    }

    /* ----------------------------------------------------------- settings -- */
    public static function settings(): array
    {
        $v = json_decode((string) Db::value("SELECT value FROM site_settings WHERE `key` = 'reviews'"), true);
        $s = array_merge(self::DEFAULTS, is_array($v) ? array_intersect_key($v, self::DEFAULTS) : []);
        $s['enabled'] = (bool) $s['enabled']; $s['highlight'] = (bool) $s['highlight'];
        $s['min_reviews'] = max(3, (int) $s['min_reviews']); $s['min_average'] = max(4.0, min(5.0, (float) $s['min_average']));
        $s['label'] = mb_substr(trim((string) $s['label']), 0, 40) ?: self::DEFAULTS['label'];
        $s['rule'] = sprintf('%s: at least %d approved reviews from clients who completed a booking, averaging %s out of 5 or more.',
            $s['label'], $s['min_reviews'], rtrim(rtrim(number_format($s['min_average'], 1), '0'), '.'));
        return $s;
    }

    private static function settingsSave(array $b): array
    {
        Ctx::requireUser();
        if (!Ctx::isAdmin()) self::raise('Only the administrator changes the review settings', 403);
        $in = is_array($b['settings'] ?? null) ? $b['settings'] : [];
        $min = (int) ($in['min_reviews'] ?? 5); $avg = round((float) ($in['min_average'] ?? 4.5), 1);
        if ($min < 3 || $min > 1000) self::raise('The highlight needs at least 3 reviews');
        if ($avg < 4.0 || $avg > 5.0) self::raise('The highlight average must be between 4.0 and 5.0');
        $label = mb_substr(trim((string) ($in['label'] ?? '')), 0, 40);
        $v = ['enabled' => !empty($in['enabled']), 'highlight' => !empty($in['highlight']), 'label' => $label !== '' ? $label : self::DEFAULTS['label'],
            'min_reviews' => $min, 'min_average' => $avg];
        $old = self::settings();
        Db::run('INSERT INTO site_settings (`key`, value, updated_by) VALUES (\'reviews\', ?, ?) ON DUPLICATE KEY UPDATE value = VALUES(value), updated_by = VALUES(updated_by)',
            [json_encode($v), Ctx::uid()]);
        Activity::log(['action' => 'reviews.settings', 'section' => 'reviews', 'entity' => 'site_settings', 'entity_id' => 'reviews',
            'old' => array_diff_key($old, ['rule' => 1]), 'new' => $v]);
        return self::settings();
    }

    /* ------------------------------------------------------------- public -- */
    private const TYPES = ['services' => 'service_id', 'courses' => 'course_id', 'consultants' => 'consultant_id'];

    private static function summary(array $b): array
    {
        $s = self::settings();
        $out = ['rule' => $s['highlight'] ? $s['rule'] : null, 'label' => $s['label']];
        foreach (self::TYPES as $key => $col) {
            $ids = array_values(array_filter(array_slice(is_array($b[$key] ?? null) ? $b[$key] : [], 0, 200), fn($x) => is_string($x) && Db::isUuid($x)));
            $out[$key] = (object) [];
            if (!$s['enabled'] || !$ids) continue;
            $in = implode(',', array_fill(0, count($ids), '?'));
            $m = [];
            foreach (Db::all("SELECT $col AS id, COUNT(*) AS n, AVG(rating) AS a FROM reviews WHERE status = 'approved' AND $col IN ($in) GROUP BY $col", $ids) as $r) {
                $avg = round((float) $r['a'], 1);
                $m[$r['id']] = ['count' => (int) $r['n'], 'average' => $avg,
                    'highlight' => $s['highlight'] && (int) $r['n'] >= $s['min_reviews'] && $avg >= $s['min_average']];
            }
            $out[$key] = (object) $m;
        }
        return $out;
    }

    private static function publicOut(array $r): array
    {
        return ['id' => $r['id'], 'rating' => (int) $r['rating'], 'body' => $r['body'] ?? '', 'name' => $r['show_name'] ? $r['display_name'] : 'A CRDC client',
            'context' => $r['context'], 'date' => Db::isoOut((string) $r['created_at']), 'reply' => $r['reply'] ?? null, 'verified' => true];
    }

    private static function list(array $b): array
    {
        $col = ['service' => 'service_id', 'course' => 'course_id', 'consultant' => 'consultant_id'][(string) ($b['type'] ?? '')] ?? null;
        $id = (string) ($b['id'] ?? '');
        if (!$col || !Db::isUuid($id)) self::raise('Choose what to list reviews for');
        if (!self::settings()['enabled']) return ['reviews' => [], 'total' => 0];
        $off = max(0, min(10000, (int) ($b['offset'] ?? 0)));
        $rows = Db::all("SELECT * FROM reviews WHERE status = 'approved' AND $col = ? ORDER BY created_at DESC LIMIT 20 OFFSET $off", [$id]);
        $total = (int) Db::value("SELECT COUNT(*) FROM reviews WHERE status = 'approved' AND $col = ?", [$id]);
        return ['reviews' => array_map([self::class, 'publicOut'], $rows), 'total' => $total];
    }

    /* ------------------------------------------------------------- client -- */
    private static function mineOut(array $r): array
    {
        return ['id' => $r['id'], 'rating' => (int) $r['rating'], 'body' => $r['body'] ?? '', 'show_name' => (bool) $r['show_name'], 'status' => $r['status'],
            'reply' => $r['reply'] ?? null, 'created_at' => Db::isoOut((string) $r['created_at'])];
    }

    /** What the signed-in client can review, with their review where they wrote one. */
    private static function eligible(): array
    {
        $uid = Ctx::requireUser()['id'];
        $items = [];
        $bk = Db::all("SELECT b.id, b.service_title, b.title, b.starts_at, b.mode, b.group_id, b.consultant_id, c.name AS consultant FROM bookings b
            LEFT JOIN consultants c ON c.id = b.consultant_id
            WHERE b.user_id = ? AND b.status = 'completed' AND (b.group_id IS NULL OR b.group_seq IS NULL OR b.group_seq = 1) ORDER BY b.starts_at DESC LIMIT 100", [$uid]);
        foreach ($bk as $r) {
            $rev = self::reviewFor('booking', $r);
            $items[] = ['kind' => 'booking', 'id' => $r['id'], 'title' => $r['service_title'] ?: ($r['title'] ?: 'Session'), 'date' => Db::isoOut((string) $r['starts_at']),
                'teacher' => $r['consultant'], 'review' => $rev ? self::mineOut($rev) : null];
        }
        $cr = Db::all("SELECT r.id, c.title, c.starts_on, c.ends_on FROM course_registrations r JOIN courses c ON c.id = r.course_id
            WHERE r.user_id = ? AND r.status = 'confirmed' AND COALESCE(c.ends_on, c.starts_on) IS NOT NULL AND COALESCE(c.ends_on, c.starts_on) < CURDATE() ORDER BY c.starts_on DESC LIMIT 50", [$uid]);
        foreach ($cr as $r) {
            $rev = Db::one('SELECT * FROM reviews WHERE registration_id = ?', [$r['id']]);
            $items[] = ['kind' => 'course', 'id' => $r['id'], 'title' => $r['title'], 'date' => $r['ends_on'] ?: $r['starts_on'], 'teacher' => null, 'review' => $rev ? self::mineOut($rev) : null];
        }
        return ['items' => $items, 'enabled' => self::settings()['enabled']];
    }

    /** A booking's review: for a multi-day booking, the one review of the whole group. */
    private static function reviewFor(string $kind, array $bk): ?array
    {
        if ($bk['group_id'] ?? null) return Db::one('SELECT r.* FROM reviews r JOIN bookings b ON b.id = r.booking_id WHERE b.group_id = ? LIMIT 1', [$bk['group_id']]);
        return Db::one('SELECT * FROM reviews WHERE booking_id = ?', [$bk['id']]);
    }

    private static function submit(array $b): array
    {
        $u = Ctx::requireUser(); $uid = $u['id'];
        if (!self::settings()['enabled']) self::raise('Reviews are not open at the moment', 409);
        $rating = (int) ($b['rating'] ?? 0);
        if ($rating < 1 || $rating > 5) self::raise('Choose a rating from 1 to 5 stars');
        $body = trim(preg_replace('/[^\P{C}\n]+/u', '', (string) ($b['body'] ?? '')));
        if (mb_strlen($body) > 2000) self::raise('Please keep the review under 2,000 characters');
        $p = Db::one('SELECT first_name, last_name, full_name FROM profiles WHERE id = ?', [$uid]) ?: [];
        $first = trim((string) ($p['first_name'] ?? '')) ?: trim(explode(' ', (string) ($p['full_name'] ?? ''))[0]);
        $last = trim((string) ($p['last_name'] ?? ''));
        $display = mb_substr(trim($first . ($last !== '' ? ' ' . mb_substr($last, 0, 1) . '.' : '')), 0, 80) ?: 'A CRDC client';
        $fields = ['rating' => $rating, 'body' => $body !== '' ? $body : null, 'show_name' => empty($b['show_name']) && array_key_exists('show_name', $b) ? 0 : 1, 'display_name' => $display];

        return Db::tx(function () use ($b, $uid, $fields) {
            if (is_string($b['booking_id'] ?? null) && Db::isUuid($b['booking_id'])) {
                $bk = Db::one('SELECT b.*, s.title AS svc FROM bookings b LEFT JOIN services s ON s.id = b.service_id WHERE b.id = ? FOR UPDATE', [$b['booking_id']]);
                // Only the client's own completed booking: never a pending, cancelled or someone else's one.
                if (!$bk || $bk['user_id'] !== $uid) self::raise('Booking not found', 404);
                if ($bk['status'] !== 'completed') self::raise('You can review a session once it is completed', 409);
                $old = self::reviewFor('booking', $bk);
                $subject = ['booking_id' => $old['booking_id'] ?? $bk['id'], 'service_id' => $bk['service_id'], 'consultant_id' => $bk['consultant_id'],
                    'context' => mb_substr(implode(' · ', array_filter([$bk['service_title'] ?: ($bk['svc'] ?: $bk['title']), $bk['mode'] === 'online' ? 'Online' : ($bk['mode'] ? 'In person' : null),
                        ($bk['booking_type'] ?? '') === 'demo' ? 'Demo class' : null])), 0, 200)];
            } elseif (is_string($b['registration_id'] ?? null) && Db::isUuid($b['registration_id'])) {
                $r = Db::one('SELECT r.*, c.title, c.starts_on, c.ends_on FROM course_registrations r JOIN courses c ON c.id = r.course_id WHERE r.id = ? FOR UPDATE', [$b['registration_id']]);
                if (!$r || $r['user_id'] !== $uid) self::raise('Course place not found', 404);
                $end = $r['ends_on'] ?: $r['starts_on'];
                if ($r['status'] !== 'confirmed' || !$end || $end >= date('Y-m-d')) self::raise('You can review a course once it has ended', 409);
                $old = Db::one('SELECT * FROM reviews WHERE registration_id = ?', [$r['id']]);
                $subject = ['registration_id' => $r['id'], 'course_id' => $r['course_id'], 'context' => mb_substr('Course · ' . $r['title'], 0, 200)];
            } else {
                self::raise('Choose the booking or course to review');
            }
            if ($old) {
                if ($old['user_id'] !== $uid) self::raise('Booking not found', 404);
                if ($old['status'] === 'removed') self::raise('This review was removed by CRDC and cannot be changed. Please contact us if you think this is a mistake.', 409);
                // An edit is moderated again before it shows.
                Db::updateRow('reviews', 'id', $old['id'], $fields + ['status' => 'pending', 'moderated_by' => null, 'moderated_at' => null]);
                $id = $old['id'];
                Activity::log(['action' => 'review.edit', 'section' => 'reviews', 'entity' => 'reviews', 'entity_id' => $id, 'old' => ['rating' => (int) $old['rating'], 'status' => $old['status']], 'new' => ['rating' => $fields['rating']]]);
            } else {
                $id = Db::uuid();
                Db::insertRow('reviews', $fields + $subject + ['id' => $id, 'user_id' => $uid, 'status' => 'pending']);
                Activity::log(['action' => 'review.add', 'section' => 'reviews', 'entity' => 'reviews', 'entity_id' => $id, 'new' => ['rating' => $fields['rating'], 'context' => $subject['context']]]);
            }
            foreach (self::moderators() as $m) {
                Hooks::notify($m, ($old ? 'Review changed' : 'New review') . ': ' . $fields['rating'] . ' / 5', $subject['context'] . '. It shows on the website once approved.', 'admin/reviews.html');
            }
            return self::mineOut(Db::one('SELECT * FROM reviews WHERE id = ?', [$id]));
        });
    }

    /** The administrator and active staff allowed to moderate reviews. */
    private static function moderators(): array
    {
        $ids = array_column(Db::all("SELECT id FROM profiles WHERE role = 'admin' AND is_active = 1"), 'id');
        foreach (Db::all("SELECT id, role, permissions FROM profiles WHERE role NOT IN ('admin', 'customer') AND is_active = 1") as $p) {
            $perms = $p['permissions'] !== null ? Access::parse((string) $p['permissions']) : Access::roleDefaults((string) $p['role']);
            if (in_array('reviews.moderate', $perms, true)) $ids[] = $p['id'];
        }
        return array_values(array_unique($ids));
    }

    private static function withdraw(string $id): array
    {
        $uid = Ctx::requireUser()['id'];
        $r = Db::isUuid($id) ? Db::one('SELECT * FROM reviews WHERE id = ?', [$id]) : null;
        if (!$r || $r['user_id'] !== $uid) self::raise('Review not found', 404);
        if ($r['status'] === 'removed') self::raise('This review was removed by CRDC', 409);
        Db::run('DELETE FROM reviews WHERE id = ?', [$id]);
        Activity::log(['action' => 'review.withdraw', 'section' => 'reviews', 'entity' => 'reviews', 'entity_id' => $id, 'old' => ['rating' => (int) $r['rating'], 'status' => $r['status']]]);
        return ['ok' => true];
    }

    /* -------------------------------------------------------------- staff -- */
    private static function need(string $perm, string $msg): void
    {
        Ctx::requireUser();
        if (!Ctx::isAdmin() && !Ctx::can($perm) && !($perm === 'reviews.view' && Ctx::can('reviews.moderate'))) self::raise($msg, 403);
    }

    private static function admin(array $b): array
    {
        self::need('reviews.view', 'You do not have permission to see reviews');
        $st = (string) ($b['status'] ?? 'pending');
        $w = []; $p = [];
        if (in_array($st, ['pending', 'approved', 'hidden', 'removed'], true)) { $w[] = 'r.status = ?'; $p[] = $st; }
        $q = mb_substr(trim((string) ($b['q'] ?? '')), 0, 100);
        if ($q !== '') { $w[] = '(r.body LIKE ? OR r.context LIKE ? OR r.display_name LIKE ? OR u.email LIKE ?)'; $l = '%' . addcslashes($q, '%_\\') . '%'; array_push($p, $l, $l, $l, $l); }
        $rows = Db::all('SELECT r.*, u.email, c.name AS consultant, b.code AS booking_code, b.starts_at FROM reviews r JOIN users u ON u.id = r.user_id
            LEFT JOIN consultants c ON c.id = r.consultant_id LEFT JOIN bookings b ON b.id = r.booking_id'
            . ($w ? ' WHERE ' . implode(' AND ', $w) : '') . ' ORDER BY r.created_at DESC LIMIT 200', $p);
        $counts = [];
        foreach (Db::all('SELECT status, COUNT(*) AS n FROM reviews GROUP BY status') as $c) $counts[$c['status']] = (int) $c['n'];
        return ['reviews' => array_map(fn($r) => self::publicOut($r) + ['status' => $r['status'], 'show_name' => (bool) $r['show_name'], 'real_name' => $r['display_name'],
            'email' => $r['email'], 'teacher' => $r['consultant'], 'booking_code' => $r['booking_code'], 'session_at' => $r['starts_at'] ? Db::isoOut((string) $r['starts_at']) : null,
            'note' => $r['moderation_note'], 'moderated_at' => $r['moderated_at'] ? Db::isoOut((string) $r['moderated_at']) : null], $rows),
            'counts' => $counts, 'can_moderate' => Ctx::isAdmin() || Ctx::can('reviews.moderate'), 'is_admin' => Ctx::isAdmin(), 'settings' => self::settings()];
    }

    private static function moderate(array $b): array
    {
        self::need('reviews.moderate', 'You do not have permission to moderate reviews');
        $id = (string) ($b['id'] ?? '');
        $map = ['approve' => 'approved', 'hide' => 'hidden', 'remove' => 'removed', 'restore' => 'pending', 'reply' => null];
        $do = (string) ($b['do'] ?? '');
        $to = array_key_exists($do, $map) ? $map[$do] : false;
        if ($to === false) self::raise('Choose approve, hide, remove, restore or reply');
        $note = mb_substr(trim((string) ($b['note'] ?? '')), 0, 500);
        if (in_array($to, ['hidden', 'removed'], true) && $note === '') self::raise('Add a short note on why (kept for the record, not shown publicly)');
        return Db::tx(function () use ($id, $to, $note, $b) {
            $r = Db::isUuid($id) ? Db::one('SELECT * FROM reviews WHERE id = ? FOR UPDATE', [$id]) : null;
            if (!$r) self::raise('Review not found', 404);
            if ($to === null) {
                // CRDC's public reply: the client's words and rating are never changed by staff.
                $reply = mb_substr(trim((string) ($b['reply'] ?? '')), 0, 1000);
                Db::updateRow('reviews', 'id', $id, ['reply' => $reply !== '' ? $reply : null]);
                Activity::log(['action' => 'review.reply', 'section' => 'reviews', 'entity' => 'reviews', 'entity_id' => $id, 'old' => ['reply' => $r['reply']], 'new' => ['reply' => $reply]]);
            } else {
                Db::updateRow('reviews', 'id', $id, ['status' => $to, 'moderated_by' => Ctx::uid(), 'moderated_at' => Db::now(), 'moderation_note' => $note !== '' ? $note : $r['moderation_note']]);
                Activity::log(['action' => 'review.' . $b['do'], 'section' => 'reviews', 'entity' => 'reviews', 'entity_id' => $id,
                    'old' => ['status' => $r['status']], 'new' => ['status' => $to, 'note' => $note]]);
                if ($to === 'approved' && $r['status'] !== 'approved') Hooks::notify($r['user_id'], 'Your review is published', 'Thank you. Your review of ' . $r['context'] . ' now shows on the CRDC website.', 'customer/bookings.html#reviews');
            }
            $row = Db::one('SELECT r.*, u.email FROM reviews r JOIN users u ON u.id = r.user_id WHERE r.id = ?', [$id]);
            return self::publicOut($row) + ['status' => $row['status'], 'note' => $row['moderation_note']];
        });
    }
}
