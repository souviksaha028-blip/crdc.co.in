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

    public static function serviceCharge(array $s): ?int
    {
        $p = self::servicePrice($s);
        return $p === null ? null : Quotes::round($p * ((float) $s['deposit_percent']) / 100);
    }

    // -------------------------------------------------------------- slots --
    /** Free slots for one service on one date (studio time zone): [['starts_at'=>iso,'ends_at'=>iso], ...] */
    public static function availableSlots(string $serviceId, string $date): array
    {
        if (!Db::isUuid($serviceId) || !preg_match('/^\d{4}-\d{2}-\d{2}$/', $date)) return [];
        $s = Db::one('SELECT * FROM services WHERE id = ? AND is_active = 1', [$serviceId]);
        if (!$s) return [];
        $s = Db::out('services', $s);
        $cfg = self::settings();
        $tz = new \DateTimeZone($cfg['timezone']);
        $utc = new \DateTimeZone('UTC');
        $dur = (int) $s['duration_min'];
        $buffer = (int) ($s['buffer_min'] ?? $cfg['buffer_min']);
        $step = max(5, (int) $cfg['slot_interval_min']);
        $cap = min((int) $cfg['max_per_day'], (int) ($s['max_per_day'] ?? $cfg['max_per_day']));

        $today = (new \DateTimeImmutable('now', $tz))->format('Y-m-d');
        $last = (new \DateTimeImmutable($today, $tz))->modify('+' . (int) $cfg['max_advance_days'] . ' days')->format('Y-m-d');
        if ($date < $today || $date > $last) return [];
        if (Db::value("SELECT 1 FROM availability_exceptions WHERE date = ? AND kind IN ('blocked','holiday') LIMIT 1", [$date])) return [];

        $dayStart = new \DateTimeImmutable($date . ' 00:00:00', $tz);
        $dayEnd = $dayStart->modify('+1 day');
        $taken = (int) Db::value('SELECT COUNT(*) FROM bookings WHERE starts_at >= ? AND starts_at < ? AND ' . self::ACTIVE, [Db::utc($dayStart), Db::utc($dayEnd)]);
        if ($taken >= $cap) return [];

        $custom = Db::all("SELECT start_time, end_time FROM availability_exceptions WHERE date = ? AND kind = 'custom'", [$date]);
        $windows = $custom ?: Db::all('SELECT start_time, end_time FROM availability_rules WHERE is_active = 1 AND weekday = ?', [(int) $dayStart->format('w')]);
        usort($windows, fn($a, $b) => strcmp((string) $a['start_time'], (string) $b['start_time']));

        // Active bookings that could touch this day (one query, checked in memory)
        $busy = Db::all('SELECT starts_at, blocked_until FROM bookings WHERE ' . self::ACTIVE . ' AND starts_at < ? AND blocked_until > ?',
            [Db::utc($dayEnd->modify('+1 day')), Db::utc($dayStart->modify('-1 day'))]);
        $busy = array_map(fn($b) => [new \DateTimeImmutable($b['starts_at'], $utc), new \DateTimeImmutable($b['blocked_until'], $utc)], $busy);
        $breaks = is_array($cfg['daily_breaks']) ? $cfg['daily_breaks'] : [];
        $earliest = (new \DateTimeImmutable('now', $utc))->modify('+' . (int) $cfg['min_notice_hours'] . ' hours');

        $out = [];
        foreach ($windows as $w) {
            $t = new \DateTimeImmutable($date . ' ' . $w['start_time'], $tz);
            $wEnd = new \DateTimeImmutable($date . ' ' . $w['end_time'], $tz);
            while ($t->modify("+$dur minutes") <= $wEnd) {
                $tEnd = $t->modify("+$dur minutes");
                $st = $t->setTimezone($utc);
                $en = $tEnd->setTimezone($utc);
                $ok = $st >= $earliest;
                foreach ($breaks as $br) {
                    if (!$ok) break;
                    if (empty($br['start']) || empty($br['end'])) continue;
                    $bs = new \DateTimeImmutable($date . ' ' . $br['start'], $tz);
                    $be = new \DateTimeImmutable($date . ' ' . $br['end'], $tz);
                    if ($t < $be && $tEnd > $bs) $ok = false;
                }
                if ($ok) {
                    $enBuf = $en->modify("+$buffer minutes");
                    foreach ($busy as [$bs, $bu]) {
                        if ($bs < $enBuf && $bu > $st) { $ok = false; break; }
                    }
                }
                if ($ok) $out[] = ['starts_at' => Db::isoOut($st->format('Y-m-d H:i:s.u')), 'ends_at' => Db::isoOut($en->format('Y-m-d H:i:s.u'))];
                $t = $t->modify("+$step minutes");
            }
        }
        return $out;
    }

    /** Dates in [from, to] (at most 63 days) that have at least one free slot. */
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

    private static function slotIsFree(string $serviceId, \DateTimeImmutable $start, array $cfg): bool
    {
        $local = $start->setTimezone(new \DateTimeZone($cfg['timezone']))->format('Y-m-d');
        $want = Db::utc($start);
        foreach (self::availableSlots($serviceId, $local) as $slot) {
            if (Db::utc($slot['starts_at']) === $want) return true;
        }
        return false;
    }

    /** Would [start, blockedUntil) overlap another booking that holds its time? */
    public static function overlaps(string $start, string $blockedUntil, ?string $exceptId = null): bool
    {
        return (bool) Db::value('SELECT 1 FROM bookings WHERE ' . self::HOLDING . ' AND starts_at < ? AND blocked_until > ?' . ($exceptId ? ' AND id <> ?' : '') . ' LIMIT 1',
            array_merge([$blockedUntil, $start], $exceptId ? [$exceptId] : []));
    }

    // -------------------------------------------------------------- holds --
    /** create_booking_hold: reserve a slot for payment. */
    public static function createHold(string $userId, string $serviceId, string $start, string $mode, string $name, string $email,
                                      string $phone, string $tz, string $requirement, array $attachments): array
    {
        return Db::tx(function () use ($userId, $serviceId, $start, $mode, $name, $email, $phone, $tz, $requirement, $attachments) {
            $cfg = self::settings(true);
            self::expireStaleHolds();
            $s = Db::isUuid($serviceId) ? Db::one('SELECT * FROM services WHERE id = ? AND is_active = 1', [$serviceId]) : null;
            if (!$s) self::raise('Service not available');
            $s = Db::out('services', $s);
            if ($s['pricing_type'] === 'quote') self::raise('This service is priced by quotation. Please send an enquiry.');
            if (!in_array($mode, (array) $s['modes'], true)) self::raise('This service is not offered ' . str_replace('_', '-', $mode));
            $when = Db::parseTime($start);
            if (!self::slotIsFree($s['id'], $when, $cfg)) self::raise('SLOT_UNAVAILABLE: This time is no longer available. Please choose another slot.');
            $amount = self::serviceCharge($s);
            if ($amount === null) self::raise('This service has no price set. Please send an enquiry.');
            $buffer = (int) ($s['buffer_min'] ?? $cfg['buffer_min']);
            $startsAt = Db::utc($when);
            $blocked = Db::utc($when->modify('+' . ((int) $s['duration_min'] + $buffer) . ' minutes'));
            if (self::overlaps($startsAt, $blocked)) self::raise('SLOT_UNAVAILABLE: This time was just taken. Please choose another slot.');
            return Store::insert('bookings', [
                'user_id' => $userId, 'service_id' => $s['id'], 'service_title' => $s['title'], 'mode' => $mode,
                'starts_at' => $startsAt, 'ends_at' => Db::utc($when->modify('+' . (int) $s['duration_min'] . ' minutes')), 'blocked_until' => $blocked,
                'customer_name' => mb_substr($name, 0, 200), 'customer_email' => mb_substr($email, 0, 200), 'customer_phone' => mb_substr($phone, 0, 40) ?: null,
                'customer_timezone' => mb_substr($tz, 0, 64) ?: null, 'requirement' => mb_substr($requirement, 0, 5000) ?: null, 'attachments' => array_values($attachments),
                'amount_paise' => $amount, 'currency' => $s['currency'],
                'status' => $amount > 0 ? 'pending_payment' : ($s['requires_approval'] ? 'pending_approval' : 'confirmed'),
                'payment_status' => $amount > 0 ? 'unpaid' : 'not_required',
                'hold_expires_at' => Db::utc(new \DateTimeImmutable('+' . (int) $cfg['hold_minutes'] . ' minutes')),
            ]);
        });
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
            $ok = array_filter($arts, fn($a) => $a['status'] === 'published' && $a['price_mode'] === 'fixed' && $a['availability'] === 'available');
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
        $q = Db::out('quotes', $q);
        $today = (new \DateTimeImmutable('now', new \DateTimeZone('UTC')))->format('Y-m-d');
        if ($q['valid_until'] !== null && $q['valid_until'] < $today && in_array($q['status'], ['sent', 'accepted'], true)) self::raise('This quotation has expired');
        if (in_array($q['status'], ['sent', 'accepted'], true) && $q['deposit_paise'] > 0 && $q['deposit_paise'] < $q['total_paise']) return ['amount_paise' => $q['deposit_paise'], 'part' => 'deposit'];
        if (in_array($q['status'], ['sent', 'accepted'], true)) return ['amount_paise' => $q['total_paise'], 'part' => 'full'];
        if ($q['status'] === 'deposit_paid') return ['amount_paise' => $q['total_paise'] - $q['deposit_paise'], 'part' => 'balance'];
        self::raise('Nothing is due on this quotation');
    }

    // ------------------------------------------------- customer changes --
    /** reschedule_booking: the customer (within the policy window) or staff moves a booking. */
    public static function reschedule(string $bookingId, string $start): array
    {
        $uid = Ctx::requireUser()['id'];
        $staff = Ctx::can('bookings.reschedule');
        return Db::tx(function () use ($bookingId, $start, $uid, $staff) {
            $cfg = self::settings(true);
            $b = Db::isUuid($bookingId) ? Db::find('bookings', 'id', $bookingId, true) : null;
            if (!$b || ($b['user_id'] !== $uid && !$staff)) self::raise('Booking not found');
            if (!in_array($b['status'], ['confirmed', 'pending_approval'], true)) self::raise('Only confirmed bookings can be rescheduled');
            if (!$staff && strtotime($b['starts_at']) < time() + (int) $cfg['reschedule_hours'] * 3600) {
                self::raise('Bookings can be rescheduled up to ' . $cfg['reschedule_hours'] . ' hours before the session');
            }
            $s = Db::out('services', Db::one('SELECT * FROM services WHERE id = ?', [$b['service_id']]));
            // Free our own slot while we check the new one (rolled back if it fails)
            Db::run("UPDATE bookings SET status = 'expired' WHERE id = ?", [$b['id']]);
            $when = Db::parseTime($start);
            if (!self::slotIsFree($b['service_id'], $when, $cfg)) self::raise('SLOT_UNAVAILABLE: That time is not available');
            $buffer = (int) ($s['buffer_min'] ?? $cfg['buffer_min']);
            $row = Db::updateRow('bookings', 'id', $b['id'], [
                'status' => $b['status'], 'rescheduled_from' => $b['starts_at'], 'starts_at' => Db::utc($when),
                'ends_at' => Db::utc($when->modify('+' . (int) $s['duration_min'] . ' minutes')),
                'blocked_until' => Db::utc($when->modify('+' . ((int) $s['duration_min'] + $buffer) . ' minutes')),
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

    /** Used by payment confirmation: may this booking take its time now? */
    public static function canConfirm(array $b): bool
    {
        return !self::overlaps(Db::utc($b['starts_at']), Db::utc($b['blocked_until']), $b['id']);
    }
}
