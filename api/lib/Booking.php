<?php
// FILE #1010 · API: booking slots, holds, reschedule, cancel; order and course holds · see docs/FILE-MAP.md
declare(strict_types=1);

namespace Crdc;

/**
 * The booking rules from supabase/schema.sql (get_available_slots,
 * create_booking_hold, reschedule_booking, cancel_booking, ...).
 *
 * No double booking: every write that can take a time slot first locks the
 * single booking_settings row (SELECT ... FOR UPDATE), then checks for
 * overlapping active bookings and writes, all in one transaction. Two
 * customers paying at the same instant are therefore handled one after the
 * other, as PostgreSQL's exclusion constraint guaranteed before.
 */
final class Booking
{
    private static function raise(string $msg, string $code = 'P0001'): never
    {
        throw new HttpError(400, $msg, $code);
    }

    public static function settings(bool $lock = false): array
    {
        $r = Db::one('SELECT * FROM booking_settings WHERE id = 1' . ($lock ? ' FOR UPDATE' : ''));
        if (!$r) throw new HttpError(500, 'Booking settings are missing');
        return Db::out('booking_settings', $r);
    }

    /** Every paid booking waits for the administrator's approval (Booking Availability setting), or only the services marked so. */
    public static function needsApproval(array $service, ?array $cfg = null): bool
    {
        $cfg ??= self::settings();
        return !empty($service['requires_approval']) || !empty($cfg['approval_all']);
    }

    /** Release payment holds that have expired (expire_stale_holds). */
    public static function expireStaleHolds(): void
    {
        Db::run("UPDATE bookings SET status = 'expired' WHERE status = 'pending_payment' AND hold_expires_at <= UTC_TIMESTAMP(6)");
        Db::run("UPDATE orders SET status = 'expired' WHERE status = 'pending_payment' AND created_at < UTC_TIMESTAMP(6) - INTERVAL 30 MINUTE");
        Db::run("UPDATE artworks SET availability = 'available', reserved_until = NULL WHERE availability = 'reserved' AND reserved_until IS NOT NULL AND reserved_until <= UTC_TIMESTAMP(6)");
        Db::run("UPDATE course_registrations SET status = 'expired' WHERE status = 'pending_payment' AND hold_expires_at <= UTC_TIMESTAMP(6)");
        CustomBooking::expireLinks();
    }

    /** A custom booking whose private link is out (or partly paid) keeps its time until the link expires. */
    public const CUSTOM_HOLD = "(status IN ('link_generated','link_sent','viewed','change_requested','awaiting_payment') AND (link_expires_at IS NULL OR link_expires_at > UTC_TIMESTAMP(6)) OR status = 'partially_paid')";
    /** SQL for booking_is_active(b) */
    private const ACTIVE = "(status IN ('pending_approval','confirmed') OR (status = 'pending_payment' AND hold_expires_at > UTC_TIMESTAMP(6)) OR " . self::CUSTOM_HOLD . ")";
    /** The statuses PostgreSQL's no-overlap constraint covered, and custom bookings holding their time */
    private const HOLDING = "(status IN ('pending_payment','pending_approval','confirmed') OR " . self::CUSTOM_HOLD . ")";

    // -------------------------------------------------------------- price --
    public static function servicePrice(array $s): ?int
    {
        if ($s['pricing_type'] === 'quote') return null;
        $disc = 1 - ((float) $s['discount_percent']) / 100;
        if ($s['pricing_type'] === 'hourly') {
            $base = $s['special_price_paise'] ?? (($s['hourly_rate_paise'] === null) ? null : $s['hourly_rate_paise'] * $s['duration_min'] / 60.0);
        } else {
            $base = $s['special_price_paise'] ?? $s['price_paise'];
        }
        return $base === null ? null : Quotes::round($base * $disc);
    }

    /** What the client pays online now: the deposit, or the full price ('full' service, or the client's choice). */
    public static function serviceCharge(array $s, string $option = 'deposit'): ?int
    {
        $p = self::servicePrice($s);
        if ($p === null) return null;
        $choice = $s['payment_choice'] ?? 'deposit';
        $pct = $choice === 'full' || ($choice === 'choice' && $option === 'full') ? 100.0 : (float) $s['deposit_percent'];
        return Quotes::round($p * $pct / 100);
    }

    // ======================================================= availability --
    /**
     * How a date works for clients:
     *   visible  - every date up to booking_settings.calendar_months ahead is shown in the calendar;
     *   open     - inside the advance booking window AND released (rolling, weekly, monthly or custom);
     *   holiday / blocked / closed - holidays, blocked dates and days without working hours;
     *   full     - working day whose times (or seats) are all taken;
     *   soon     - after the last open date: shown, but "Bookings open soon".
     * Every rule is applied here, on the server, so a changed URL or API request cannot get around it.
     */

    /** Appointments only: class and course bookings hold seats, not the calendar. */
    private const APPT = '(session_id IS NULL AND series_id IS NULL)';

    private static array $cache = [];

    public static function resetCache(): void
    {
        self::$cache = [];
    }

    private static function tz(array $cfg): \DateTimeZone
    {
        return new \DateTimeZone($cfg['timezone'] ?: 'Asia/Kolkata');
    }

    /** Today's date in the studio's time zone. */
    public static function today(array $cfg): string
    {
        return (new \DateTimeImmutable('now', self::tz($cfg)))->format('Y-m-d');
    }

    /** The last date clients may book: the advance booking window, cut by the release rule. */
    public static function lastOpenDate(array $cfg, ?array $s = null): string
    {
        $tz = self::tz($cfg);
        $today = new \DateTimeImmutable(self::today($cfg), $tz);
        $window = (int) ($s['window_days'] ?? 0) ?: (int) $cfg['max_advance_days'];
        $last = $today->modify("+$window days");
        $end = match ($cfg['release_mode'] ?? 'rolling') {
            // The current week (to Sunday) is open; the following week opens on the release weekday.
            'weekly' => $today->modify('+' . (7 - (int) $today->format('N') + ((int) $today->format('N') >= (int) ($cfg['release_weekday'] ?? 5) ? 7 : 0)) . ' days'),
            // The current month is open; the following month opens on the release day of the month.
            'monthly' => (int) $today->format('j') >= (int) ($cfg['release_monthday'] ?? 25) ? $today->modify('last day of next month') : $today->modify('last day of this month'),
            // Open up to a date the administrator chose.
            'custom' => !empty($cfg['release_until']) ? new \DateTimeImmutable((string) $cfg['release_until'], $tz) : $today->modify('-1 day'),
            default => $last,
        };
        return min($last, $end)->format('Y-m-d');
    }

    /** The last date the calendar shows. */
    public static function visibleUntil(array $cfg): string
    {
        $months = max(1, min(24, (int) ($cfg['calendar_months'] ?? 12)));
        return (new \DateTimeImmutable(self::today($cfg), self::tz($cfg)))->modify("last day of +$months months")->format('Y-m-d');
    }

    public static function service(string $id, bool $active = true): ?array
    {
        if (!Db::isUuid($id)) return null;
        $s = Db::one('SELECT * FROM services WHERE id = ?' . ($active ? ' AND is_active = 1' : ''), [$id]);
        return $s ? Db::out('services', $s) : null;
    }

    /** Weekly hours of one scope on one weekday, or null when that scope has no weekly hours at all. */
    private static function rules(?string $serviceId, ?string $consultantId, int $weekday): ?array
    {
        $k = 'rules|' . $serviceId . '|' . $consultantId;
        if (!isset(self::$cache[$k])) {
            self::$cache[$k] = Db::all('SELECT weekday, start_time, end_time FROM availability_rules WHERE is_active = 1 AND service_id <=> ? AND consultant_id <=> ? ORDER BY start_time',
                [$serviceId, $consultantId]);
        }
        $all = self::$cache[$k];
        if (!$all) return null;
        return array_values(array_map(fn($r) => [(string) $r['start_time'], (string) $r['end_time']], array_filter($all, fn($r) => (int) $r['weekday'] === $weekday)));
    }

    /** Every holiday, blocked date, leave and custom-hours entry that covers this date (yearly ones too). */
    public static function exceptionsOn(string $date): array
    {
        $k = 'exc|' . $date;
        if (isset(self::$cache[$k])) return self::$cache[$k];
        $rows = Db::all('SELECT * FROM availability_exceptions WHERE yearly = 1 OR (date <= ? AND COALESCE(end_date, date) >= ?)', [$date, $date]);
        $md = substr($date, 5);
        $out = [];
        foreach ($rows as $r) {
            $from = (string) $r['date'];
            $to = (string) ($r['end_date'] ?: $r['date']);
            if ((int) $r['yearly'] && !($from <= $date && $to >= $date)) {
                [$a, $b] = [substr($from, 5), substr($to, 5)];
                $hit = $a <= $b ? ($md >= $a && $md <= $b) : ($md >= $a || $md <= $b);   // a range over New Year wraps
                if (!$hit || $from > $date) continue;                                    // a yearly holiday starts in its first year
            }
            $out[] = $r;
        }
        return self::$cache[$k] = $out;
    }

    /** Studio-wide (or this service's) holiday or blocked day: ['holiday'|'blocked', note] or null. */
    public static function dayClosure(?array $s, string $date): ?array
    {
        foreach (self::exceptionsOn($date) as $x) {
            if ($x['consultant_id'] !== null || $x['start_time'] !== null || !in_array($x['kind'], ['holiday', 'blocked'], true)) continue;
            if ($x['service_id'] !== null && ($s === null || $x['service_id'] !== $s['id'])) continue;
            return [$x['kind'], (string) ($x['note'] ?? '')];
        }
        return null;
    }

    /** Working windows of a service on a date: custom hours, else the service's own hours, else the studio's. */
    private static function windows(array $s, string $date): array
    {
        $custom = [];
        foreach (self::exceptionsOn($date) as $x) {
            if ($x['kind'] !== 'custom' || $x['consultant_id'] !== null) continue;
            if ($x['service_id'] !== null && $x['service_id'] !== $s['id']) continue;
            $custom[$x['service_id'] === null ? 'studio' : 'service'][] = [(string) $x['start_time'], (string) $x['end_time']];
        }
        if ($custom) return $custom['service'] ?? $custom['studio'];
        $wd = (int) (new \DateTimeImmutable($date))->format('w');
        return self::rules($s['id'], null, $wd) ?? self::rules(null, null, $wd) ?? [];
    }

    /** Consultants who may take this service: [fixed one] / [the automatic pool] / null (unassigned: the whole studio). */
    public static function pool(array $s, array $cfg): ?array
    {
        if (!empty($s['consultant_id'])) {
            $c = Db::one('SELECT * FROM consultants WHERE id = ? AND is_active = 1', [$s['consultant_id']]);
            if ($c) return [Db::out('consultants', $c)];
        }
        if (!empty($cfg['auto_assign'])) {
            $rows = Db::all('SELECT c.* FROM consultants c JOIN consultant_services cs ON cs.consultant_id = c.id
                             WHERE cs.service_id = ? AND c.is_active = 1 AND c.auto_assign = 1 ORDER BY c.sort, c.name', [$s['id']]);
            if ($rows) return array_map(fn($r) => Db::out('consultants', $r), $rows);
        }
        return null;
    }

    /** Is a consultant away (leave, blocked) for any part of [from, to) on this date? */
    private static function onLeave(string $consultantId, string $date, ?\DateTimeImmutable $from = null, ?\DateTimeImmutable $to = null, ?\DateTimeZone $tz = null): bool
    {
        foreach (self::exceptionsOn($date) as $x) {
            if ($x['consultant_id'] !== $consultantId || $x['kind'] === 'custom') continue;
            if ($x['start_time'] === null || $from === null) return true;
            $bs = new \DateTimeImmutable($date . ' ' . $x['start_time'], $tz);
            $be = new \DateTimeImmutable($date . ' ' . $x['end_time'], $tz);
            if ($from < $be && $to > $bs) return true;
        }
        return false;
    }

    private static function inWindows(array $wins, string $date, \DateTimeImmutable $t, \DateTimeImmutable $tEnd, \DateTimeZone $tz): bool
    {
        foreach ($wins as [$a, $b]) {
            if ($t >= new \DateTimeImmutable("$date $a", $tz) && $tEnd <= new \DateTimeImmutable("$date $b", $tz)) return true;
        }
        return false;
    }

    /**
     * Appointment times on one date: [['start' => utc, 'end' => utc, 'free' => [consultant ids] | null], ...].
     * $ignoreBookings: the times the day would have with no bookings at all (tells "full" from "unavailable").
     */
    public static function daySlots(array $s, string $date, array $cfg, bool $ignoreBookings = false): array
    {
        $tz = self::tz($cfg);
        $utc = new \DateTimeZone('UTC');
        $today = self::today($cfg);
        if ($date < $today || $date > self::lastOpenDate($cfg, $s)) return [];
        if (self::dayClosure($s, $date)) return [];
        $wins = self::windows($s, $date);
        if (!$wins) return [];

        $dur = (int) $s['duration_min'];
        $buffer = (int) ($s['buffer_min'] ?? $cfg['buffer_min']);
        $step = max(5, (int) $cfg['slot_interval_min']);
        $dayStart = new \DateTimeImmutable($date . ' 00:00:00', $tz);
        $dayEnd = $dayStart->modify('+1 day');
        $range = [Db::utc($dayStart), Db::utc($dayEnd)];
        $pool = self::pool($s, $cfg);

        if (!$ignoreBookings) {
            $taken = (int) Db::value('SELECT COUNT(*) FROM bookings WHERE starts_at >= ? AND starts_at < ? AND ' . self::APPT . ' AND ' . self::ACTIVE, $range);
            if ($taken >= (int) $cfg['max_per_day']) return [];
            if ($s['max_per_day'] !== null) {
                $mine = (int) Db::value('SELECT COUNT(*) FROM bookings WHERE service_id = ? AND starts_at >= ? AND starts_at < ? AND ' . self::APPT . ' AND ' . self::ACTIVE, [$s['id'], ...$range]);
                if ($mine >= (int) $s['max_per_day']) return [];
            }
        }
        // Bookings and classes that could touch this day (one query each, checked in memory)
        $near = [Db::utc($dayEnd->modify('+1 day')), Db::utc($dayStart->modify('-1 day'))];
        $busy = $ignoreBookings ? [] : array_map(fn($b) => [new \DateTimeImmutable($b['starts_at'], $utc), new \DateTimeImmutable($b['blocked_until'], $utc), $b['consultant_id']],
            Db::all('SELECT starts_at, blocked_until, consultant_id FROM bookings WHERE ' . self::APPT . ' AND ' . self::ACTIVE . ' AND starts_at < ? AND blocked_until > ?', $near));
        $classes = [];
        $perDay = [];
        $cWins = [];
        if ($pool !== null) {
            foreach ($pool as $c) {
                $cWins[$c['id']] = self::rules(null, $c['id'], (int) $dayStart->format('w'));
                if (!$ignoreBookings) $perDay[$c['id']] = (int) Db::value('SELECT COUNT(*) FROM bookings WHERE consultant_id = ? AND starts_at >= ? AND starts_at < ? AND ' . self::APPT . ' AND ' . self::ACTIVE, [$c['id'], ...$range]);
            }
            if (!$ignoreBookings) {
                $classes = array_map(fn($r) => [new \DateTimeImmutable($r['starts_at'], $utc), new \DateTimeImmutable($r['ends_at'], $utc), $r['consultant_id']],
                    Db::all("SELECT starts_at, ends_at, consultant_id FROM class_sessions WHERE status = 'scheduled' AND consultant_id IS NOT NULL AND starts_at < ? AND ends_at > ?", $near));
            }
        }
        $breaks = is_array($cfg['daily_breaks']) ? $cfg['daily_breaks'] : [];
        $blocks = array_values(array_filter(self::exceptionsOn($date), fn($x) => $x['consultant_id'] === null && $x['start_time'] !== null && $x['kind'] !== 'custom'
            && ($x['service_id'] === null || $x['service_id'] === $s['id'])));
        $notice = (int) ($s['min_notice_hours'] ?? $cfg['min_notice_hours']);
        $earliest = (new \DateTimeImmutable('now', $utc))->modify("+$notice hours");

        // Candidate start times: the service's fixed start times, or every interval inside each window.
        $starts = [];
        $fixed = is_array($s['start_times'] ?? null) ? array_filter($s['start_times'], fn($t) => is_string($t) && preg_match('/^\d{2}:\d{2}$/', $t)) : [];
        if ($fixed) {
            foreach ($fixed as $t) $starts[] = new \DateTimeImmutable("$date $t:00", $tz);
        } else {
            foreach ($wins as [$a, $b]) {
                $wb = new \DateTimeImmutable("$date $b", $tz);
                for ($t = new \DateTimeImmutable("$date $a", $tz); $t->modify("+$dur minutes") <= $wb; $t = $t->modify("+$step minutes")) $starts[] = $t;
            }
        }
        usort($starts, fn($a, $b) => $a <=> $b);

        $out = [];
        $seen = [];
        foreach ($starts as $t) {
            $tEnd = $t->modify("+$dur minutes");
            $key = $t->format('c');
            if (isset($seen[$key]) || !self::inWindows($wins, $date, $t, $tEnd, $tz)) continue;
            $seen[$key] = true;
            $st = $t->setTimezone($utc);
            $en = $tEnd->setTimezone($utc);
            if ($st < $earliest) continue;
            $ok = true;
            foreach ($breaks as $br) {
                if (empty($br['start']) || empty($br['end'])) continue;
                if ($t < new \DateTimeImmutable("$date {$br['end']}", $tz) && $tEnd > new \DateTimeImmutable("$date {$br['start']}", $tz)) { $ok = false; break; }
            }
            foreach ($blocks as $x) {
                if (!$ok) break;
                if ($t < new \DateTimeImmutable("$date {$x['end_time']}", $tz) && $tEnd > new \DateTimeImmutable("$date {$x['start_time']}", $tz)) $ok = false;
            }
            if (!$ok) continue;
            $enBuf = $en->modify("+$buffer minutes");
            if ($pool === null) {
                // Unassigned: one appointment at a time for the whole studio.
                foreach ($busy as [$bs, $bu]) if ($bs < $enBuf && $bu > $st) { $ok = false; break; }
                if ($ok) $out[] = ['start' => $st, 'end' => $en, 'free' => null];
                continue;
            }
            $free = [];
            foreach ($pool as $c) {
                if ($cWins[$c['id']] !== null && !self::inWindows($cWins[$c['id']], $date, $t, $tEnd, $tz)) continue;
                if (self::onLeave($c['id'], $date, $t, $tEnd, $tz)) continue;
                if (!$ignoreBookings && $c['max_per_day'] !== null && $perDay[$c['id']] >= (int) $c['max_per_day']) continue;
                $clash = false;
                foreach ($busy as [$bs, $bu, $bc]) if (($bc === null || $bc === $c['id']) && $bs < $enBuf && $bu > $st) { $clash = true; break; }
                foreach ($classes as [$cs, $ce, $cc]) if (!$clash && $cc === $c['id'] && $cs < $enBuf && $ce > $st->modify("-$buffer minutes")) $clash = true;
                if (!$clash) $free[] = $c['id'];
            }
            if ($free) $out[] = ['start' => $st, 'end' => $en, 'free' => $free];
        }
        return $out;
    }

    /** Free appointment times (or class sessions) for one service on one date, for the booking page. */
    public static function availableSlots(string $serviceId, string $date): array
    {
        if (!preg_match('/^\d{4}-\d{2}-\d{2}$/', $date)) return [];
        $s = self::service($serviceId);
        if (!$s) return [];
        $cfg = self::settings();
        if ($s['format'] !== 'appointment') return self::classSessions($s, $date, $cfg);
        $names = self::consultantNames();
        return array_map(function ($x) use ($s, $names) {
            $o = ['starts_at' => Db::isoOut($x['start']->format('Y-m-d H:i:s.u')), 'ends_at' => Db::isoOut($x['end']->format('Y-m-d H:i:s.u'))];
            if (!empty($s['consultant_id']) && $x['free']) $o['consultant'] = $names[$x['free'][0]] ?? null;   // a fixed consultant is shown
            return $o;
        }, self::daySlots($s, $date, $cfg));
    }

    private static function consultantNames(): array
    {
        return self::$cache['names'] ??= array_column(Db::all('SELECT id, name FROM consultants'), 'name', 'id');
    }

    /** Dates in [from, to] (at most 63 days) that have at least one free time. */
    public static function availableDates(string $serviceId, string $from, string $to): array
    {
        if (!preg_match('/^\d{4}-\d{2}-\d{2}$/', $from) || !preg_match('/^\d{4}-\d{2}-\d{2}$/', $to)) return [];
        $d = new \DateTimeImmutable($from);
        $end = min($to, $d->modify('+62 days')->format('Y-m-d'));
        $out = [];
        while ($d->format('Y-m-d') <= $end) {
            if (self::availableSlots($serviceId, $d->format('Y-m-d'))) $out[] = $d->format('Y-m-d');
            $d = $d->modify('+1 day');
        }
        return $out;
    }

    // ------------------------------------------------------ the calendar --
    /** One month of the booking calendar with the state of every date (see the top of this section). */
    public static function calendar(string $serviceId, string $month): array
    {
        $s = self::service($serviceId);
        if (!$s || !preg_match('/^\d{4}-(0[1-9]|1[0-2])$/', $month)) throw new HttpError(400, 'Choose a service and a month', 'P0001');
        $cfg = self::settings();
        $today = self::today($cfg);
        $last = self::lastOpenDate($cfg, $s);
        $visible = self::visibleUntil($cfg);
        $first = new \DateTimeImmutable("$month-01");
        $days = (int) $first->format('t');
        $out = ['month' => $month, 'today' => $today, 'last_open' => $last, 'visible_until' => $visible, 'release_mode' => $cfg['release_mode'] ?? 'rolling',
            'format' => $s['format'], 'dates' => []];
        $sessions = [];
        if ($s['format'] !== 'appointment') {
            $tz = self::tz($cfg);
            $from = Db::utc(new \DateTimeImmutable("$month-01 00:00:00", $tz));
            $to = Db::utc((new \DateTimeImmutable("$month-01 00:00:00", $tz))->modify('+1 month'));
            foreach (self::sessionRows($s['id'], $from, $to) as $r) {
                $local = (new \DateTimeImmutable($r['starts_at'], new \DateTimeZone('UTC')))->setTimezone($tz)->format('Y-m-d');
                $sessions[$local][] = $r;
            }
        }
        for ($i = 0; $i < $days; $i++) {
            $date = $first->modify("+$i days")->format('Y-m-d');
            if ($date > $visible) break;
            $out['dates'][$date] = $date < $today ? ['state' => 'past'] : self::dateState($s, $date, $cfg, $last, $sessions[$date] ?? []);
        }
        return $out;
    }

    private static function dateState(array $s, string $date, array $cfg, string $last, array $sessions): array
    {
        if ($s['format'] !== 'appointment') {
            if (!$sessions) return ['state' => 'none'];
            $first = array_filter($sessions, fn($r) => $r['booking'] === 'session' || (int) $r['first_seq'] === (int) $r['seq']);
            if (!$first) return ['state' => 'course'];                     // a later session of a course
            if ($date > $last) return ['state' => 'soon'];
            $open = array_filter($first, fn($r) => $r['seats_left'] > 0);
            return $open ? ['state' => 'open', 'count' => count($open)] : ['state' => 'full'];
        }
        if ($c = self::dayClosure($s, $date)) return ['state' => $c[0], 'note' => $c[1]];
        if (!self::windows($s, $date)) return ['state' => 'closed'];
        if ($date > $last) return ['state' => 'soon'];
        $n = count(self::daySlots($s, $date, $cfg));
        if ($n) return ['state' => 'open', 'count' => $n];
        return ['state' => self::daySlots($s, $date, $cfg, true) ? 'full' : 'unavailable'];
    }

    // ----------------------------------------------------------- classes --
    /** Scheduled sessions of a service in [from, to) with seats left (open series only). */
    private static function sessionRows(string $serviceId, string $from, string $to): array
    {
        $rows = Db::all("SELECT x.*, s.booking, s.capacity, s.title AS series_title, s.mode, s.location,
                                (SELECT MIN(y.seq) FROM class_sessions y WHERE y.series_id = x.series_id AND y.status = 'scheduled') AS first_seq,
                                (SELECT COUNT(*) FROM class_sessions y WHERE y.series_id = x.series_id AND y.status = 'scheduled') AS sessions
                         FROM class_sessions x JOIN class_series s ON s.id = x.series_id
                         WHERE x.service_id = ? AND x.status = 'scheduled' AND s.status = 'open' AND x.starts_at >= ? AND x.starts_at < ?
                         ORDER BY x.starts_at", [$serviceId, $from, $to]);
        foreach ($rows as &$r) $r['seats_left'] = max(0, (int) $r['capacity'] - self::seatsTaken($r['booking'] === 'series' ? null : $r['id'], $r['series_id']));
        return $rows;
    }

    /** Seats held by active bookings: of one session, or of the whole course. */
    public static function seatsTaken(?string $sessionId, string $seriesId, ?string $exceptId = null): int
    {
        $sql = 'SELECT COALESCE(SUM(seats), 0) FROM bookings WHERE ' . ($sessionId ? 'session_id = ?' : 'series_id = ?') . ' AND ' . self::ACTIVE . ($exceptId ? ' AND id <> ?' : '');
        return (int) Db::value($sql, array_merge([$sessionId ?: $seriesId], $exceptId ? [$exceptId] : []));
    }

    /** Sessions on one date for the booking page: each with its seats left and whether it can be booked now. */
    public static function classSessions(array $s, string $date, array $cfg): array
    {
        $tz = self::tz($cfg);
        $from = new \DateTimeImmutable("$date 00:00:00", $tz);
        $last = self::lastOpenDate($cfg, $s);
        $notice = (int) ($s['min_notice_hours'] ?? $cfg['min_notice_hours']);
        $earliest = (new \DateTimeImmutable('now', new \DateTimeZone('UTC')))->modify("+$notice hours");
        $names = self::consultantNames();
        $out = [];
        foreach (self::sessionRows($s['id'], Db::utc($from), Db::utc($from->modify('+1 day'))) as $r) {
            $course = $r['booking'] === 'series';
            if ($course && (int) $r['first_seq'] !== (int) $r['seq']) continue;
            $o = ['session_id' => $r['id'], 'series_id' => $r['series_id'], 'starts_at' => Db::isoOut((string) $r['starts_at']), 'ends_at' => Db::isoOut((string) $r['ends_at']),
                'seats_left' => $r['seats_left'], 'capacity' => (int) $r['capacity'], 'booking' => $r['booking'], 'title' => $r['series_title'], 'mode' => $r['mode'],
                'consultant' => $r['consultant_id'] ? ($names[$r['consultant_id']] ?? null) : null,
                'bookable' => $r['seats_left'] > 0 && $date <= $last && new \DateTimeImmutable((string) $r['starts_at'], new \DateTimeZone('UTC')) >= $earliest];
            if ($course) {
                $o['sessions'] = array_map(fn($x) => Db::isoOut((string) $x['starts_at']),
                    Db::all("SELECT starts_at FROM class_sessions WHERE series_id = ? AND status = 'scheduled' ORDER BY starts_at", [$r['series_id']]));
            }
            $out[] = $o;
        }
        return $out;
    }

    /** Would [start, blockedUntil) overlap a booking that holds its time? With a consultant: only theirs, unassigned ones and their classes. */
    public static function overlaps(string $start, string $blockedUntil, ?string $exceptId = null, ?string $consultantId = null): bool
    {
        $mine = $consultantId ? ' AND (consultant_id = ? OR consultant_id IS NULL)' : '';
        $hit = (bool) Db::value('SELECT 1 FROM bookings WHERE ' . self::HOLDING . ' AND ' . self::APPT . ' AND starts_at < ? AND blocked_until > ?' . ($exceptId ? ' AND id <> ?' : '') . $mine . ' LIMIT 1',
            array_merge([$blockedUntil, $start], $exceptId ? [$exceptId] : [], $consultantId ? [$consultantId] : []));
        if ($hit || !$consultantId) return $hit;
        return (bool) Db::value("SELECT 1 FROM class_sessions WHERE status = 'scheduled' AND consultant_id = ? AND starts_at < ? AND ends_at > ? LIMIT 1", [$consultantId, $blockedUntil, $start]);
    }

    /** Of the consultants free at a time, the one with the fewest appointments that day (then the list order). */
    private static function pickConsultant(array $free, \DateTimeImmutable $start, array $cfg): ?string
    {
        if (!$free) return null;
        $tz = self::tz($cfg);
        $day = new \DateTimeImmutable($start->setTimezone($tz)->format('Y-m-d') . ' 00:00:00', $tz);
        $best = null;
        $min = PHP_INT_MAX;
        foreach ($free as $id) {
            $n = (int) Db::value('SELECT COUNT(*) FROM bookings WHERE consultant_id = ? AND starts_at >= ? AND starts_at < ? AND ' . self::ACTIVE, [$id, Db::utc($day), Db::utc($day->modify('+1 day'))]);
            if ($n < $min) { $min = $n; $best = $id; }
        }
        return $best;
    }

    // -------------------------------------------------------------- holds --
    /**
     * create_booking_hold: reserve an appointment time, a class session or a course place for payment.
     * $opt: session_id (classes and courses), pay_option ('deposit' | 'full'), participant ['name', 'age'].
     */
    public static function createHold(string $userId, string $serviceId, string $start, string $mode, string $name, string $email,
                                      string $phone, string $tz, string $requirement, array $attachments, array $opt = []): array
    {
        return Db::tx(function () use ($userId, $serviceId, $start, $mode, $name, $email, $phone, $tz, $requirement, $attachments, $opt) {
            $cfg = self::settings(true);
            self::expireStaleHolds();
            self::resetCache();
            $s = self::service($serviceId);
            if (!$s) self::raise('Service not available');
            if ($s['pricing_type'] === 'quote') self::raise('This service is priced by quotation. Please send an enquiry.');
            $pay = ($opt['pay_option'] ?? null) === 'full' ? 'full' : 'deposit';
            $amount = self::serviceCharge($s, $pay);
            if ($amount === null) self::raise('This service has no price set. Please send an enquiry.');

            // Age requirement (children's and other age-limited classes): who will attend, and their age.
            $participant = null;
            if ($s['age_min'] !== null || $s['age_max'] !== null) {
                $p = is_array($opt['participant'] ?? null) ? $opt['participant'] : [];
                $pName = trim(mb_substr((string) ($p['name'] ?? ''), 0, 120));
                $age = filter_var($p['age'] ?? null, FILTER_VALIDATE_INT);
                if ($pName === '' || $age === false) self::raise('Please give the name and age of the person attending.');
                if (($s['age_min'] !== null && $age < $s['age_min']) || ($s['age_max'] !== null && $age > $s['age_max'])) {
                    self::raise('This class is for ages ' . ($s['age_min'] ?? 0) . ($s['age_max'] !== null ? '–' . $s['age_max'] : '+') . '.');
                }
                $participant = ['name' => $pName, 'age' => $age];
            }
            $row = [
                'user_id' => $userId, 'service_id' => $s['id'], 'service_title' => $s['title'],
                'customer_name' => mb_substr($name, 0, 200), 'customer_email' => mb_substr($email, 0, 200), 'customer_phone' => mb_substr($phone, 0, 40) ?: null,
                'customer_timezone' => mb_substr($tz, 0, 64) ?: null, 'requirement' => mb_substr($requirement, 0, 5000) ?: null, 'attachments' => array_values($attachments),
                'amount_paise' => $amount, 'currency' => $s['currency'], 'participant' => $participant, 'pay_option' => $s['payment_choice'] === 'choice' ? $pay : null,
                'status' => $amount > 0 ? 'pending_payment' : (self::needsApproval($s, $cfg) ? 'pending_approval' : 'confirmed'),
                'payment_status' => $amount > 0 ? 'unpaid' : 'not_required',
                'hold_expires_at' => Db::utc(new \DateTimeImmutable('+' . (int) $cfg['hold_minutes'] . ' minutes')),
            ];

            if ($s['format'] !== 'appointment') {
                // A class session or a whole course: seats, not calendar time.
                $sid = (string) ($opt['session_id'] ?? '');
                $x = Db::isUuid($sid) ? Db::one('SELECT * FROM class_sessions WHERE id = ? AND service_id = ?', [$sid, $s['id']]) : null;
                if (!$x) self::raise('Choose a class date');
                $series = Db::one('SELECT * FROM class_series WHERE id = ? FOR UPDATE', [$x['series_id']]);
                if (!$series || $series['status'] !== 'open' || $x['status'] !== 'scheduled') self::raise('SLOT_UNAVAILABLE: This class is no longer open for booking.');
                $course = $series['booking'] === 'series';
                if ($course && (int) $x['seq'] !== (int) Db::value("SELECT MIN(seq) FROM class_sessions WHERE series_id = ? AND status = 'scheduled'", [$series['id']])) {
                    self::raise('Courses are booked from their first session.');
                }
                $when = new \DateTimeImmutable((string) $x['starts_at'], new \DateTimeZone('UTC'));
                $notice = (int) ($s['min_notice_hours'] ?? $cfg['min_notice_hours']);
                if ($when < (new \DateTimeImmutable('now'))->modify("+$notice hours")) self::raise('SLOT_UNAVAILABLE: This class starts too soon to book online.');
                if ($when->setTimezone(self::tz($cfg))->format('Y-m-d') > self::lastOpenDate($cfg, $s)) self::raise('SLOT_UNAVAILABLE: Bookings for this date open soon.');
                if (self::seatsTaken($course ? null : $x['id'], $series['id']) + 1 > (int) $series['capacity']) self::raise('SLOT_UNAVAILABLE: This class is full.');
                return Store::insert('bookings', $row + [
                    'mode' => $series['mode'], 'session_id' => $course ? null : $x['id'], 'series_id' => $series['id'], 'seats' => 1,
                    'starts_at' => Db::utc((string) $x['starts_at']), 'ends_at' => Db::utc((string) $x['ends_at']), 'blocked_until' => Db::utc((string) $x['ends_at']),
                    'consultant_id' => $series['consultant_id'], 'assigned_at' => $series['consultant_id'] ? Db::now() : null,
                ]);
            }

            if (!in_array($mode, (array) $s['modes'], true)) self::raise('This service is not offered ' . str_replace('_', '-', $mode));
            $when = Db::parseTime($start);
            // In person: an open city that offers this service on that date (Cities.php), when CRDC has cities.
            if ($mode === 'in_person') {
                $city = Cities::forBooking($s['id'], is_string($opt['city_id'] ?? null) ? $opt['city_id'] : null, $when->setTimezone(self::tz($cfg))->format('Y-m-d'));
                if ($city) $row['city_id'] = $city['id'];
            }
            $slot = self::findSlot($s, $when, $cfg);
            if (!$slot) self::raise('SLOT_UNAVAILABLE: This time is no longer available. Please choose another slot.');
            $consultant = $slot['free'] !== null ? self::pickConsultant($slot['free'], $when, $cfg) : null;
            $buffer = (int) ($s['buffer_min'] ?? $cfg['buffer_min']);
            $startsAt = Db::utc($when);
            $blocked = Db::utc($when->modify('+' . ((int) $s['duration_min'] + $buffer) . ' minutes'));
            if (self::overlaps($startsAt, $blocked, null, $consultant)) self::raise('SLOT_UNAVAILABLE: This time was just taken. Please choose another slot.');
            return Store::insert('bookings', $row + [
                'mode' => $mode, 'starts_at' => $startsAt, 'ends_at' => Db::utc($when->modify('+' . (int) $s['duration_min'] . ' minutes')), 'blocked_until' => $blocked,
                'consultant_id' => $consultant, 'assigned_at' => $consultant ? Db::now() : null,
            ]);
        });
    }

    /** The free slot that starts exactly at $when, or null. */
    private static function findSlot(array $s, \DateTimeImmutable $when, array $cfg): ?array
    {
        $local = $when->setTimezone(self::tz($cfg))->format('Y-m-d');
        $want = Db::utc($when);
        foreach (self::daySlots($s, $local, $cfg) as $slot) if (Db::utc($slot['start']) === $want) return $slot;
        return null;
    }

    /** create_order_hold: reserve artworks for checkout. */
    public static function createOrderHold(string $userId, array $artworkIds, array $address): array
    {
        return Db::tx(function () use ($userId, $artworkIds, $address) {
            self::expireStaleHolds();
            $ids = array_values(array_unique(array_filter($artworkIds, [Db::class, 'isUuid'])));
            if (!$artworkIds) self::raise('Your cart is empty');
            if (count($ids) !== count($artworkIds)) self::raise('One or more artworks are no longer available for purchase');
            $in = implode(',', array_fill(0, count($ids), '?'));
            $arts = array_map(fn($r) => Db::out('artworks', $r), Db::all("SELECT * FROM artworks WHERE id IN ($in) ORDER BY title FOR UPDATE", $ids));
            $ok = array_filter($arts, fn($a) => $a['status'] === 'published' && $a['price_mode'] === 'fixed' && $a['availability'] === 'available' && Artworks::maySell($a));
            if (count($ok) !== count($ids)) self::raise('One or more artworks are no longer available for purchase');
            $items = [];
            $sub = 0;
            $ship = 0;
            foreach ($arts as $a) {
                $items[] = ['artwork_id' => $a['id'], 'title' => $a['title'], 'slug' => $a['slug'], 'price_paise' => $a['price_paise'], 'image' => Artworks::coverSrc($a['images'] ?? [])];
                $sub += (int) $a['price_paise'];
                $ship += (int) $a['shipping_paise'];
            }
            Db::run("UPDATE artworks SET availability = 'reserved', reserved_until = UTC_TIMESTAMP(6) + INTERVAL 30 MINUTE WHERE id IN ($in)", $ids);
            return Store::insert('orders', [
                'user_id' => $userId, 'items' => $items, 'subtotal_paise' => $sub, 'shipping_paise' => $ship, 'total_paise' => $sub + $ship,
                'shipping_address' => $address ?: new \stdClass(),
            ]);
        });
    }

    /** create_course_hold: interest without payment, a waitlist place, or a paid seat hold. */
    public static function createCourseHold(string $userId, string $courseId, string $name, string $email, string $phone): array
    {
        return Db::tx(function () use ($userId, $courseId, $name, $email, $phone) {
            self::expireStaleHolds();
            $c = Db::isUuid($courseId) ? Db::one("SELECT * FROM courses WHERE id = ? AND status = 'published' FOR UPDATE", [$courseId]) : null;
            if (!$c) self::raise('Course not open for registration');
            $c = Db::out('courses', $c);
            if (Db::value("SELECT 1 FROM course_registrations WHERE course_id = ? AND user_id = ? AND status IN ('interest','pending_payment','confirmed','waitlist') LIMIT 1", [$c['id'], $userId])) {
                self::raise('You are already registered for this course');
            }
            $used = (int) Db::value("SELECT COUNT(*) FROM course_registrations WHERE course_id = ? AND status IN ('pending_payment','confirmed')", [$c['id']]);
            $st = ((int) $c['fee_paise'] === 0 || $c['starts_on'] === null) ? 'interest'
                : (($c['seats'] !== null && $used >= (int) $c['seats']) ? 'waitlist' : 'pending_payment');
            return Store::insert('course_registrations', [
                'course_id' => $c['id'], 'user_id' => $userId, 'name' => $name, 'email' => $email, 'phone' => $phone !== '' ? $phone : null, 'status' => $st,
                'amount_paise' => $st === 'pending_payment' ? (int) $c['fee_paise'] : 0,
                'hold_expires_at' => $st === 'pending_payment' ? Db::utc(new \DateTimeImmutable('+20 minutes')) : null,
            ]);
        });
    }

    /** quote_amount_due: what the client pays now on a quotation, and which part. */
    public static function quoteAmountDue(string $userId, string $quoteId): array
    {
        $q = Db::isUuid($quoteId) ? Db::one('SELECT * FROM quotes WHERE id = ? AND user_id = ?', [$quoteId, $userId]) : null;
        if (!$q) self::raise('Quotation not found');
        return self::quoteDue(Db::out('quotes', $q));
    }

    /** What is due now on a quotation (deposit, full or balance), or an error when nothing is. */
    public static function quoteDue(array $q): array
    {
        $today = (new \DateTimeImmutable('now', new \DateTimeZone('UTC')))->format('Y-m-d');
        if ($q['valid_until'] !== null && $q['valid_until'] < $today && in_array($q['status'], ['sent', 'accepted'], true)) self::raise('This quotation has expired');
        if (in_array($q['status'], ['sent', 'accepted'], true) && $q['deposit_paise'] > 0 && $q['deposit_paise'] < $q['total_paise']) return ['amount_paise' => $q['deposit_paise'], 'part' => 'deposit'];
        if (in_array($q['status'], ['sent', 'accepted'], true)) return ['amount_paise' => $q['total_paise'], 'part' => 'full'];
        if ($q['status'] === 'deposit_paid') return ['amount_paise' => $q['total_paise'] - $q['deposit_paise'], 'part' => 'balance'];
        self::raise('Nothing is due on this quotation');
    }

    // ------------------------------------------------- customer changes --
    /** reschedule_booking: the customer (within the policy window) or staff moves an appointment. */
    public static function reschedule(string $bookingId, string $start): array
    {
        $uid = Ctx::requireUser()['id'];
        $staff = Ctx::can('bookings.reschedule');
        return Db::tx(function () use ($bookingId, $start, $uid, $staff) {
            $cfg = self::settings(true);
            self::resetCache();
            $b = Db::isUuid($bookingId) ? Db::find('bookings', 'id', $bookingId, true) : null;
            if (!$b || ($b['user_id'] !== $uid && !$staff)) self::raise('Booking not found');
            if (!in_array($b['status'], ['confirmed', 'pending_approval'], true)) self::raise('Only confirmed bookings can be rescheduled');
            if ($b['session_id'] !== null || $b['series_id'] !== null) self::raise('Class and course places cannot be moved. Please contact CRDC.');
            if (!$staff && strtotime($b['starts_at']) < time() + (int) $cfg['reschedule_hours'] * 3600) {
                self::raise('Bookings can be rescheduled up to ' . $cfg['reschedule_hours'] . ' hours before the session');
            }
            $s = self::service((string) $b['service_id'], false);
            if (!$s) self::raise('Booking not found');
            // Free our own slot while we check the new one (rolled back if it fails)
            Db::run("UPDATE bookings SET status = 'expired' WHERE id = ?", [$b['id']]);
            $when = Db::parseTime($start);
            $slot = self::findSlot($s, $when, $cfg);
            if (!$slot) self::raise('SLOT_UNAVAILABLE: That time is not available');
            // Keep the consultant when they are free then. One chosen automatically may be replaced by another free one;
            // one a person assigned stays, so the client must pick a time when they are free.
            $consultant = $b['consultant_id'];
            if ($slot['free'] !== null && !in_array($consultant, $slot['free'], true)) {
                if (!$consultant || $b['assigned_by'] === null) $consultant = self::pickConsultant($slot['free'], $when, $cfg);
                else self::raise('SLOT_UNAVAILABLE: Your consultant is not available at that time. Please choose another time.');
            }
            $buffer = (int) ($s['buffer_min'] ?? $cfg['buffer_min']);
            $blocked = Db::utc($when->modify('+' . ((int) $s['duration_min'] + $buffer) . ' minutes'));
            if ($consultant && self::overlaps(Db::utc($when), $blocked, $b['id'], $consultant)) self::raise('SLOT_UNAVAILABLE: Your consultant is not available at that time. Please choose another time.');
            $row = Db::updateRow('bookings', 'id', $b['id'], [
                'status' => $b['status'], 'rescheduled_from' => $b['starts_at'], 'starts_at' => Db::utc($when),
                'ends_at' => Db::utc($when->modify('+' . (int) $s['duration_min'] . ' minutes')), 'blocked_until' => $blocked,
                'consultant_id' => $consultant, 'assigned_at' => $consultant !== $b['consultant_id'] ? Db::now() : $b['assigned_at'],
            ]);
            Hooks::notify($row['user_id'], 'Booking rescheduled', $row['service_title'] . ' · ' . $row['code'], 'customer/bookings.html');
            return $row;
        });
    }

    /** cancel_booking: the customer (within the policy window) or staff cancels; refunds follow. */
    public static function cancel(string $bookingId, ?string $reason): array
    {
        $uid = Ctx::requireUser()['id'];
        $staff = Ctx::can('bookings.cancel');
        return Db::tx(function () use ($bookingId, $reason, $uid, $staff) {
            $b = Db::isUuid($bookingId) ? Db::find('bookings', 'id', $bookingId, true) : null;
            if (!$b || ($b['user_id'] !== $uid && !$staff)) self::raise('Booking not found');
            if (!in_array($b['status'], ['pending_payment', 'confirmed', 'pending_approval'], true)) self::raise('This booking cannot be cancelled');
            $cfg = self::settings();
            if (!$staff && $b['status'] !== 'pending_payment' && strtotime($b['starts_at']) < time() + (int) $cfg['cancel_hours'] * 3600) {
                self::raise('Bookings can be cancelled up to ' . $cfg['cancel_hours'] . ' hours before the session. Please contact us.');
            }
            return Db::updateRow('bookings', 'id', $b['id'], [
                'status' => 'cancelled', 'cancelled_at' => Db::now(), 'cancel_reason' => $reason !== null ? mb_substr($reason, 0, 1000) : null,
                'payment_status' => $b['payment_status'] === 'paid' ? 'refund_pending' : $b['payment_status'],
            ]);
        });
    }

    /** Used by payment confirmation: may this booking take its time (or its seat) now? */
    public static function canConfirm(array $b): bool
    {
        if ($b['series_id'] !== null) {
            $cap = (int) Db::value('SELECT capacity FROM class_series WHERE id = ? FOR UPDATE', [$b['series_id']]);
            return self::seatsTaken($b['session_id'], $b['series_id'], $b['id']) + (int) ($b['seats'] ?? 1) <= $cap;
        }
        return !self::overlaps(Db::utc($b['starts_at']), Db::utc($b['blocked_until']), $b['id'], $b['consultant_id'] ?? null);
    }
}
