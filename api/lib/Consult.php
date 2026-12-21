<?php
// FILE #1040 · API: consultants, consultant assignment and its notifications, classes and course sessions · see docs/FILE-MAP.md
declare(strict_types=1);

namespace Crdc;

/**
 * functions/v1/consult (staff only; every action checks its own permission):
 *   overview        booking window and release summary, consultants and their services
 *   eligible        consultants for one booking: offers the service? free at that time? on leave?
 *   assign          set or change a booking's consultant; client, consultant and administrator are told
 *   sessions        group classes, workshops and courses with their sessions and seats taken
 *   series_save     schedule a class / workshop / course (once, weekly, monthly or chosen dates)
 *   series_update   title, seats, consultant, place, notes, open / closed / cancelled
 *   session_add     add one more session to a series
 *   session_cancel  cancel one session (not while clients hold places on it)
 * Consultant profiles, their services and the automatic assignment switch are written by the
 * administrator only (data API, Policy.php).
 */
final class Consult
{
    private static function raise(string $msg, int $status = 400): never
    {
        throw new HttpError($status, $msg, 'P0001');
    }

    private static function need(string ...$perms): void
    {
        Ctx::requireUser();
        foreach ($perms as $p) if (Ctx::can($p)) return;
        self::raise('You do not have permission to do this', 403);
    }

    public static function route(): never
    {
        $b = Http::json();
        Http::send(match ((string) ($b['action'] ?? '')) {
            'overview' => self::overview(),
            'eligible' => self::eligible((string) ($b['booking_id'] ?? '')),
            'assign' => self::assign((string) ($b['booking_id'] ?? ''), is_string($b['consultant_id'] ?? null) && $b['consultant_id'] !== '' ? $b['consultant_id'] : null),
            'sessions' => self::sessions($b),
            'series_save' => self::seriesSave($b),
            'series_update' => self::seriesUpdate($b),
            'session_add' => self::sessionAdd($b),
            'session_cancel' => self::sessionCancel((string) ($b['session_id'] ?? '')),
            default => self::raise('Unknown action'),
        });
    }

    // ------------------------------------------------------------ helpers --
    public static function consultant(?string $id): ?array
    {
        if (!$id || !Db::isUuid($id)) return null;
        $c = Db::one('SELECT * FROM consultants WHERE id = ?', [$id]);
        return $c ? Db::out('consultants', $c) : null;
    }

    /** What a client may see about their consultant. */
    public static function publicConsultant(?string $id): ?array
    {
        $c = self::consultant($id);
        return $c ? ['id' => $c['id'], 'name' => $c['name'], 'title' => $c['title'], 'photo' => $c['photo']] : null;
    }

    private static function localTime(?string $iso, string $fmt): string
    {
        if (!$iso) return '';
        $tz = new \DateTimeZone(Booking::settings()['timezone'] ?: 'Asia/Kolkata');
        return (new \DateTimeImmutable($iso))->setTimezone($tz)->format($fmt);
    }

    // ----------------------------------------------------------- overview --
    private static function overview(): array
    {
        self::need('calendar.view', 'bookings.view', 'consultants.view', 'pricing.view', 'bookings.settings');
        $cfg = Booking::settings();
        $links = Db::all('SELECT consultant_id, service_id FROM consultant_services');
        $by = [];
        foreach ($links as $l) $by[$l['consultant_id']][] = $l['service_id'];
        $staff = Ctx::can('consultants.view') || Ctx::can('bookings.view');
        $list = array_map(function ($r) use ($by, $staff) {
            $c = Db::out('consultants', $r);
            if (!$staff) { unset($c['email'], $c['phone']); }
            $c['service_ids'] = $by[$c['id']] ?? [];
            return $c;
        }, Db::all('SELECT * FROM consultants ORDER BY sort, name'));
        return ['today' => Booking::today($cfg), 'last_open' => Booking::lastOpenDate($cfg), 'visible_until' => Booking::visibleUntil($cfg),
            'release_mode' => $cfg['release_mode'], 'auto_assign' => (bool) $cfg['auto_assign'], 'consultants' => $list];
    }

    // -------------------------------------------------------- assignment --
    private static function booking(string $id, bool $lock = false): array
    {
        $b = Db::isUuid($id) ? Db::find('bookings', 'id', $id, $lock) : null;
        if (!$b) self::raise('Booking not found', 404);
        return $b;
    }

    /** Why a consultant cannot take this booking now (null: they can). */
    private static function conflict(array $c, array $b): ?string
    {
        if (!$c['is_active']) return 'Not active';
        if (!$b['starts_at']) return null;
        $cfg = Booking::settings();
        $tz = new \DateTimeZone($cfg['timezone'] ?: 'Asia/Kolkata');
        $start = new \DateTimeImmutable($b['starts_at']);
        $end = new \DateTimeImmutable($b['ends_at'] ?? $b['starts_at']);
        $date = $start->setTimezone($tz)->format('Y-m-d');
        foreach (Booking::exceptionsOn($date) as $x) {
            if ($x['consultant_id'] !== $c['id'] || $x['kind'] === 'custom') continue;
            if ($x['start_time'] === null) return 'On leave that day' . ($x['note'] ? ' (' . $x['note'] . ')' : '');
            $bs = new \DateTimeImmutable($date . ' ' . $x['start_time'], $tz);
            $be = new \DateTimeImmutable($date . ' ' . $x['end_time'], $tz);
            if ($start < $be && $end > $bs) return 'Away at that time';
        }
        $until = Db::utc($b['blocked_until'] ?? $b['ends_at'] ?? $b['starts_at']);
        $busy = Db::value("SELECT code FROM bookings WHERE consultant_id = ? AND id <> ? AND session_id IS NULL AND series_id IS NULL
            AND (status IN ('pending_approval','confirmed','partially_paid') OR (status = 'pending_payment' AND hold_expires_at > UTC_TIMESTAMP(6)))
            AND starts_at < ? AND blocked_until > ? LIMIT 1", [$c['id'], $b['id'], $until, Db::utc($b['starts_at'])]);
        if ($busy) return 'Has booking ' . $busy . ' at that time';
        $class = Db::value("SELECT 1 FROM class_sessions WHERE status = 'scheduled' AND consultant_id = ? AND starts_at < ? AND ends_at > ? LIMIT 1", [$c['id'], $until, Db::utc($b['starts_at'])]);
        if ($class && $b['session_id'] === null && $b['series_id'] === null) return 'Teaching a class at that time';
        return null;
    }

    private static function eligible(string $bookingId): array
    {
        self::need('consultants.assign', 'consultants.view');
        $b = self::booking($bookingId);
        $offers = $b['service_id'] ? array_column(Db::all('SELECT consultant_id FROM consultant_services WHERE service_id = ?', [$b['service_id']]), 'consultant_id') : [];
        $out = [];
        foreach (Db::all('SELECT * FROM consultants ORDER BY is_active DESC, sort, name') as $r) {
            $c = Db::out('consultants', $r);
            $why = self::conflict($c, $b);
            $out[] = ['id' => $c['id'], 'name' => $c['name'], 'title' => $c['title'], 'is_active' => $c['is_active'], 'offers_service' => in_array($c['id'], $offers, true),
                'available' => $why === null, 'reason' => $why, 'current' => $c['id'] === $b['consultant_id']];
        }
        return ['booking' => ['id' => $b['id'], 'code' => $b['code'], 'service' => $b['service_title'] ?: $b['title'], 'starts_at' => $b['starts_at'], 'consultant_id' => $b['consultant_id']],
            'consultants' => $out];
    }

    /** Set, change or remove the consultant of a booking. Manual assignment may pick anyone who is free at that time. */
    private static function assign(string $bookingId, ?string $consultantId): array
    {
        self::need('consultants.assign');
        $res = Db::tx(function () use ($bookingId, $consultantId) {
            Booking::settings(true);   // the same lock as new bookings: no double booking of a consultant
            $b = self::booking($bookingId, true);
            if (in_array($b['status'], ['cancelled', 'expired', 'rejected', 'refunded'], true)) self::raise('This booking is ' . $b['status'] . '.');
            if ($consultantId === $b['consultant_id']) return [$b, $b['consultant_id'], false];
            if ($consultantId !== null) {
                $c = self::consultant($consultantId);
                if (!$c) self::raise('Consultant not found');
                if ($why = self::conflict($c, $b)) self::raise($c['name'] . ': ' . $why . '. Choose another consultant or move the booking first.', 409);
            }
            $old = $b['consultant_id'];
            $row = Db::updateRow('bookings', 'id', $b['id'], ['consultant_id' => $consultantId, 'assigned_at' => $consultantId ? Db::now() : null, 'assigned_by' => $consultantId ? Ctx::uid() : null]);
            $names = array_column(Db::all('SELECT id, name FROM consultants WHERE id IN (?, ?)', [$old ?? '', $consultantId ?? '']), 'name', 'id');
            Activity::log(['action' => $old ? ($consultantId ? 'reassign' : 'unassign') : 'assign', 'section' => 'consultants', 'entity' => 'bookings', 'entity_id' => $b['id'],
                'old' => ['consultant' => $old ? ($names[$old] ?? $old) : null], 'new' => ['consultant' => $consultantId ? ($names[$consultantId] ?? $consultantId) : null],
                'detail' => ['title' => $b['code'], 'service' => $b['service_title'] ?: $b['title']]]);
            return [$row, $old, true];
        });
        [$row, $old, $changed] = $res;
        $sent = $changed && $row['consultant_id'] ? self::notifyAssigned($row, $old, false) : [];
        if ($changed && !$row['consultant_id'] && $old) self::tellOldConsultant($row, $old);
        return ['booking' => ['id' => $row['id'], 'code' => $row['code'], 'consultant_id' => $row['consultant_id'], 'assigned_at' => $row['assigned_at']], 'notified' => $sent];
    }

    /**
     * Tell everyone about a (new) consultant: the client (email and their account; not again when the
     * booking confirmation already named them), the consultant, the administrator and a replaced consultant.
     * SMS / WhatsApp are sent only when a provider is set up (none is yet).
     */
    public static function notifyAssigned(array $b, ?string $oldId, bool $withConfirmation): array
    {
        return Ctx::asService(function () use ($b, $oldId, $withConfirmation) {
            $c = self::consultant($b['consultant_id']);
            if (!$c) return [];
            $sent = [];
            $service = $b['service_title'] ?: (string) $b['title'];
            $date = self::localTime($b['starts_at'], 'l, j F Y');
            $time = self::localTime($b['starts_at'], 'g:i a') . ($b['starts_at'] ? ' (' . (Booking::settings()['timezone'] ?: 'Asia/Kolkata') . ')' : '');
            $rows = [['Consultant', $c['name'] . ($c['title'] ? ' — ' . $c['title'] : '')], ['Service', $service], ['Date', $date], ['Time', $time], ['Your booking reference', $b['code']]];
            if (!$withConfirmation) {
                $changed = $oldId !== null;
                $subject = $changed ? 'Your CRDC consultant has changed' : 'Your CRDC consultation has been assigned';
                Mail::about('booking.assigned', 'bookings', $b['id']);
                if (Mail::send($b['customer_email'], $subject, '<p>Dear ' . Mail::esc($b['customer_name']) . ',</p><p>'
                    . ($changed ? 'The consultant for your CRDC booking has changed.' : 'Your CRDC consultation has been assigned.') . '</p>'
                    . Mail::rows($rows) . Mail::button(Mail::siteUrl('customer/bookings.html'), 'View booking'))) $sent[] = 'client';
                if ($b['user_id']) Hooks::notify($b['user_id'], $subject, $c['name'] . ' · ' . $service . ' · ' . $b['code'], 'customer/bookings.html');
            }
            $detail = Mail::rows([['Booking', $b['code']], ['Service', $service], ['Date', $date], ['Time', $time],
                ['Mode', $b['mode'] === 'online' ? 'Online' : 'In person'], ['Client', $b['customer_name'] . ' <' . $b['customer_email'] . '> ' . ($b['customer_phone'] ?? '')],
                ['Attending', is_array($b['participant'] ?? null) ? ($b['participant']['name'] ?? '') . ' (age ' . ($b['participant']['age'] ?? '?') . ')' : ''],
                ['Requirement', $b['requirement'] ?? ''], ['Payment', str_replace('_', ' ', (string) $b['payment_status'])]]);
            if ($c['email'] && Mail::send($c['email'], 'New CRDC booking assigned to you: ' . $b['code'], '<p>Dear ' . Mail::esc($c['name']) . ',</p><p>A booking has been assigned to you.</p>' . $detail)) $sent[] = 'consultant';
            if ($c['user_id']) Hooks::notify($c['user_id'], 'Booking assigned to you', $service . ' · ' . $b['code'], 'admin/bookings.html?id=' . $b['id']);
            $admin = Mail::adminEmail();
            if ($admin && Mail::send($admin, 'Consultant ' . ($oldId ? 'changed' : 'assigned') . ': ' . $b['code'], '<p>' . Mail::esc($c['name']) . ' now leads this booking.</p>' . $detail)) $sent[] = 'administrator';
            if ($oldId) self::tellOldConsultant($b, $oldId);
            Activity::log(['actor' => Ctx::uid(), 'action' => 'email.assignment', 'section' => 'consultants', 'entity' => 'bookings', 'entity_id' => $b['id'], 'detail' => ['sent' => $sent]]);
            return $sent;
        });
    }

    private static function tellOldConsultant(array $b, string $oldId): void
    {
        $o = self::consultant($oldId);
        Mail::about('booking.unassigned', 'bookings', $b['id']);
        if ($o && $o['email']) Mail::send($o['email'], 'Booking ' . $b['code'] . ' is no longer assigned to you', '<p>Dear ' . Mail::esc($o['name']) . ',</p><p>Booking '
            . Mail::esc($b['code']) . ' (' . Mail::esc($b['service_title'] ?: $b['title']) . ', ' . Mail::esc(self::localTime($b['starts_at'], 'j M Y g:i a')) . ') has been given to another consultant.</p>');
    }

    // ------------------------------------------------- classes & courses --
    private static function sessions(array $b): array
    {
        self::need('pricing.view', 'pricing.sessions', 'bookings.view');
        $where = 's.status <> ?';
        $args = ['__'];
        if (!empty($b['service_id']) && Db::isUuid((string) $b['service_id'])) { $where .= ' AND s.service_id = ?'; $args[] = $b['service_id']; }
        if (empty($b['include_past'])) { $where .= " AND EXISTS (SELECT 1 FROM class_sessions y WHERE y.series_id = s.id AND y.ends_at > UTC_TIMESTAMP(6))"; }
        $series = Db::all("SELECT s.*, v.title AS service_title, v.format, v.duration_min FROM class_series s JOIN services v ON v.id = s.service_id WHERE $where ORDER BY s.created_at DESC LIMIT 200", $args);
        $out = [];
        foreach ($series as $r) {
            $x = Db::out('class_series', $r);
            $x['service_title'] = $r['service_title'];
            $x['format'] = $r['format'];
            $sess = array_map(fn($s) => Db::out('class_sessions', $s), Db::all('SELECT * FROM class_sessions WHERE series_id = ? ORDER BY starts_at', [$x['id']]));
            foreach ($sess as &$s) $s['taken'] = $x['booking'] === 'series' ? null : Booking::seatsTaken($s['id'], $x['id']);
            unset($s);
            $x['sessions'] = $sess;
            $x['taken'] = $x['booking'] === 'series' ? Booking::seatsTaken(null, $x['id']) : null;
            $out[] = $x;
        }
        return ['series' => $out];
    }

    /** Session start times in UTC for a new series. */
    private static function plan(array $b, array $cfg): array
    {
        $tz = new \DateTimeZone($cfg['timezone'] ?: 'Asia/Kolkata');
        $time = (string) ($b['time'] ?? '');
        if (!preg_match('/^([01]\d|2[0-3]):[0-5]\d$/', $time)) self::raise('Choose a start time');
        $rec = in_array($b['recurrence'] ?? '', ['once', 'weekly', 'monthly', 'custom'], true) ? $b['recurrence'] : 'weekly';
        $dates = [];
        if ($rec === 'custom') {
            foreach (is_array($b['dates'] ?? null) ? $b['dates'] : [] as $d) if (is_string($d) && preg_match('/^\d{4}-\d{2}-\d{2}$/', $d)) $dates[] = $d;
            $dates = array_values(array_unique($dates));
            sort($dates);
        } else {
            $first = (string) ($b['first_date'] ?? '');
            if (!preg_match('/^\d{4}-\d{2}-\d{2}$/', $first)) self::raise('Choose the first date');
            $count = $rec === 'once' ? 1 : max(1, min(60, (int) ($b['count'] ?? 1)));
            $d0 = new \DateTimeImmutable($first);
            for ($i = 0; $i < $count; $i++) $dates[] = ($rec === 'monthly' ? $d0->modify("+$i months") : $d0->modify('+' . (7 * $i) . ' days'))->format('Y-m-d');
        }
        if (!$dates) self::raise('Choose at least one date');
        if (count($dates) > 60) self::raise('At most 60 sessions at a time');
        $today = Booking::today($cfg);
        foreach ($dates as $d) if ($d < $today) self::raise('Sessions cannot be in the past (' . $d . ')');
        return [$rec, array_map(fn($d) => new \DateTimeImmutable("$d $time:00", $tz), $dates)];
    }

    /** Is the consultant already busy (appointments or another class) during one of these sessions? */
    private static function consultantClash(string $cid, array $starts, int $dur, ?string $exceptSeries = null): ?string
    {
        foreach ($starts as $st) {
            $a = Db::utc($st);
            $z = Db::utc($st->modify("+$dur minutes"));
            $hit = Db::value("SELECT code FROM bookings WHERE consultant_id = ? AND session_id IS NULL AND series_id IS NULL
                AND (status IN ('pending_approval','confirmed','partially_paid') OR (status = 'pending_payment' AND hold_expires_at > UTC_TIMESTAMP(6)))
                AND starts_at < ? AND blocked_until > ? LIMIT 1", [$cid, $z, $a]);
            if (!$hit) $hit = Db::value("SELECT 'another class' FROM class_sessions WHERE consultant_id = ? AND status = 'scheduled' AND starts_at < ? AND ends_at > ?"
                . ($exceptSeries ? ' AND series_id <> ?' : '') . ' LIMIT 1', array_merge([$cid, $z, $a], $exceptSeries ? [$exceptSeries] : []));
            if ($hit) return $st->format('j M Y g:i a') . ' (' . $hit . ')';
        }
        return null;
    }

    private static function seriesSave(array $b): array
    {
        self::need('pricing.sessions');
        $s = Booking::service((string) ($b['service_id'] ?? ''), false);
        if (!$s) self::raise('Choose a service');
        if ($s['format'] === 'appointment') self::raise('This service is booked by appointment. Set its booking type to “Class” or “Course” first (Consultancy & Teaching Services).');
        $cfg = Booking::settings();
        [$rec, $starts] = self::plan($b, $cfg);
        $cap = (int) ($b['capacity'] ?? ($s['capacity'] ?? 0));
        if ($cap < 1 || $cap > 500) self::raise('Seats must be between 1 and 500');
        $cid = is_string($b['consultant_id'] ?? null) && $b['consultant_id'] !== '' ? $b['consultant_id'] : null;
        if ($cid && !self::consultant($cid)) self::raise('Consultant not found');
        $dur = (int) $s['duration_min'];
        if ($cid && ($clash = self::consultantClash($cid, $starts, $dur))) self::raise('The consultant is busy on ' . $clash . '.', 409);
        $mode = ($b['mode'] ?? '') === 'online' ? 'online' : 'in_person';
        return Db::tx(function () use ($b, $s, $rec, $starts, $cap, $cid, $dur, $mode) {
            $id = Db::uuid();
            Db::insertRow('class_series', ['id' => $id, 'service_id' => $s['id'], 'title' => mb_substr(trim((string) ($b['title'] ?? '')), 0, 300) ?: $s['title'],
                'recurrence' => $rec, 'booking' => $s['format'] === 'course' ? 'series' : 'session', 'consultant_id' => $cid, 'capacity' => $cap, 'mode' => $mode,
                'location' => mb_substr((string) ($b['location'] ?? ''), 0, 500) ?: null, 'notes' => mb_substr((string) ($b['notes'] ?? ''), 0, 2000) ?: null,
                'status' => 'open', 'created_by' => Ctx::uid()]);
            foreach ($starts as $i => $st) {
                Db::insertRow('class_sessions', ['id' => Db::uuid(), 'series_id' => $id, 'service_id' => $s['id'], 'seq' => $i + 1,
                    'starts_at' => Db::utc($st), 'ends_at' => Db::utc($st->modify("+$dur minutes")), 'consultant_id' => $cid]);
            }
            $row = Db::find('class_series', 'id', $id);
            Activity::log(['action' => 'create', 'section' => 'pricing', 'entity' => 'class_series', 'entity_id' => $id, 'new' => $row + ['sessions' => count($starts)],
                'detail' => ['title' => $row['title']]]);
            return ['series' => $row, 'sessions' => count($starts)];
        });
    }

    private static function seriesUpdate(array $b): array
    {
        self::need('pricing.sessions');
        return Db::tx(function () use ($b) {
            $x = Db::isUuid((string) ($b['id'] ?? '')) ? Db::find('class_series', 'id', (string) $b['id'], true) : null;
            if (!$x) self::raise('Class not found', 404);
            $ch = [];
            if (isset($b['title'])) $ch['title'] = mb_substr(trim((string) $b['title']), 0, 300) ?: $x['title'];
            if (isset($b['location'])) $ch['location'] = mb_substr((string) $b['location'], 0, 500) ?: null;
            if (isset($b['notes'])) $ch['notes'] = mb_substr((string) $b['notes'], 0, 2000) ?: null;
            if (isset($b['capacity'])) {
                $cap = (int) $b['capacity'];
                if ($cap < 1 || $cap > 500) self::raise('Seats must be between 1 and 500');
                $max = $x['booking'] === 'series' ? Booking::seatsTaken(null, $x['id'])
                    : (int) max(array_map(fn($r) => Booking::seatsTaken($r['id'], $x['id']), Db::all('SELECT id FROM class_sessions WHERE series_id = ?', [$x['id']])) ?: [0]);
                if ($cap < $max) self::raise("$max seat(s) are already booked; seats cannot go below that.");
                $ch['capacity'] = $cap;
            }
            if (array_key_exists('consultant_id', $b)) {
                $cid = is_string($b['consultant_id']) && $b['consultant_id'] !== '' ? $b['consultant_id'] : null;
                if ($cid !== $x['consultant_id']) {
                    if ($cid && !self::consultant($cid)) self::raise('Consultant not found');
                    $starts = array_map(fn($r) => new \DateTimeImmutable($r['starts_at'], new \DateTimeZone('UTC')),
                        Db::all("SELECT starts_at FROM class_sessions WHERE series_id = ? AND status = 'scheduled' AND starts_at > UTC_TIMESTAMP(6)", [$x['id']]));
                    $dur = (int) Db::value('SELECT duration_min FROM services WHERE id = ?', [$x['service_id']]);
                    if ($cid && ($clash = self::consultantClash($cid, $starts, $dur, $x['id']))) self::raise('The consultant is busy on ' . $clash . '.', 409);
                    $ch['consultant_id'] = $cid;
                    Db::run('UPDATE class_sessions SET consultant_id = ? WHERE series_id = ? AND starts_at > UTC_TIMESTAMP(6)', [$cid, $x['id']]);
                    Db::run("UPDATE bookings SET consultant_id = ?, assigned_at = ?, assigned_by = ? WHERE series_id = ? AND starts_at > UTC_TIMESTAMP(6) AND status IN ('pending_payment','pending_approval','confirmed')",
                        [$cid, $cid ? Db::now() : null, $cid ? Ctx::uid() : null, $x['id']]);
                }
            }
            if (isset($b['status'])) {
                if (!in_array($b['status'], ['open', 'closed', 'cancelled'], true)) self::raise('Unknown status');
                if ($b['status'] === 'cancelled' && Booking::seatsTaken(null, $x['id']) > 0 && $x['booking'] === 'series') self::raise('Clients hold places on this course. Cancel or refund their bookings first.');
                if ($b['status'] === 'cancelled' && $x['booking'] === 'session' && (int) Db::value("SELECT COUNT(*) FROM bookings WHERE series_id = ? AND status IN ('pending_payment','pending_approval','confirmed')", [$x['id']])) {
                    self::raise('Clients hold places in this class. Cancel or refund their bookings first.');
                }
                $ch['status'] = $b['status'];
            }
            $row = Db::updateRow('class_series', 'id', $x['id'], $ch);
            Activity::log(['action' => 'update', 'section' => 'pricing', 'entity' => 'class_series', 'entity_id' => $x['id'], 'old' => array_intersect_key($x, $ch), 'new' => $ch,
                'detail' => ['title' => $row['title']]]);
            return ['series' => $row];
        });
    }

    private static function sessionAdd(array $b): array
    {
        self::need('pricing.sessions');
        $x = Db::isUuid((string) ($b['series_id'] ?? '')) ? Db::find('class_series', 'id', (string) $b['series_id']) : null;
        if (!$x) self::raise('Class not found', 404);
        $s = Booking::service($x['service_id'], false);
        [, $starts] = self::plan(['recurrence' => 'once', 'first_date' => $b['date'] ?? '', 'time' => $b['time'] ?? ''], Booking::settings());
        $dur = (int) $s['duration_min'];
        if ($x['consultant_id'] && ($clash = self::consultantClash($x['consultant_id'], $starts, $dur))) self::raise('The consultant is busy on ' . $clash . '.', 409);
        $seq = (int) Db::value('SELECT COALESCE(MAX(seq), 0) + 1 FROM class_sessions WHERE series_id = ?', [$x['id']]);
        $row = Db::insertRow('class_sessions', ['id' => Db::uuid(), 'series_id' => $x['id'], 'service_id' => $x['service_id'], 'seq' => $seq,
            'starts_at' => Db::utc($starts[0]), 'ends_at' => Db::utc($starts[0]->modify("+$dur minutes")), 'consultant_id' => $x['consultant_id']]);
        Activity::log(['action' => 'create', 'section' => 'pricing', 'entity' => 'class_sessions', 'entity_id' => $row['id'], 'new' => $row, 'detail' => ['title' => $x['title']]]);
        return ['session' => $row];
    }

    private static function sessionCancel(string $id): array
    {
        self::need('pricing.sessions');
        return Db::tx(function () use ($id) {
            $s = Db::isUuid($id) ? Db::find('class_sessions', 'id', $id, true) : null;
            if (!$s) self::raise('Session not found', 404);
            if ($s['status'] === 'cancelled') return ['session' => $s];
            $held = (int) Db::value("SELECT COUNT(*) FROM bookings WHERE session_id = ? AND status IN ('pending_payment','pending_approval','confirmed')", [$id]);
            if ($held) self::raise("$held client(s) hold a place on this session. Cancel or refund their bookings first.");
            $row = Db::updateRow('class_sessions', 'id', $id, ['status' => 'cancelled']);
            Activity::log(['action' => 'cancel', 'section' => 'pricing', 'entity' => 'class_sessions', 'entity_id' => $id, 'old' => ['status' => 'scheduled'], 'new' => ['status' => 'cancelled']]);
            return ['session' => $row];
        });
    }
}
