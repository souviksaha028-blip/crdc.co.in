<?php
// FILE #1046 · API: approval and class-completion workflow for consultancy and teaching bookings · see docs/FILE-MAP.md
declare(strict_types=1);

namespace Crdc;

/**
 * The booking workflow (master plan, section 3C), the same for consultancy and teaching:
 *   1. booked and paid                     → status pending_approval ("Payment received – awaiting approval")
 *   2. the administrator approves/rejects  → confirmed / rejected; the client is told (Hooks::afterUpdate → approved())
 *   3. a teacher or consultant is assigned (Consult.php)
 *   4. after the session the assigned teacher confirms "Class completed"   → teacher_completed_at
 *   5. the client confirms it happened (or reports a problem)               → completed / disputed
 *   6. no answer within booking_settings.auto_complete_days (30)           → completed automatically (cron)
 *
 * functions/v1/completion
 *   my_classes  (a signed-in teacher: a consultant linked to their account; or staff with bookings.view)
 *   teacher_complete  { booking_id, note }  the assigned teacher, or staff with bookings.edit
 *   student_confirm   { booking_id, happened: bool, note }  the client who booked
 *   record            { booking_id }  the booking's workflow history (staff with bookings.view, the teacher, the client)
 */
final class Completion
{
    private static function raise(string $msg, int $status = 400): never
    {
        throw new HttpError($status, $msg, 'P0001');
    }

    public static function route(): never
    {
        $b = Http::json();
        Ctx::requireUser();
        Http::send(match ((string) ($b['action'] ?? '')) {
            'my_classes' => self::myClasses($b),
            'teacher_complete' => self::teacherComplete((string) ($b['booking_id'] ?? ''), (string) ($b['note'] ?? '')),
            'student_confirm' => self::studentConfirm((string) ($b['booking_id'] ?? ''), filter_var($b['happened'] ?? null, FILTER_VALIDATE_BOOLEAN, FILTER_NULL_ON_FAILURE), (string) ($b['note'] ?? '')),
            'record' => self::record((string) ($b['booking_id'] ?? '')),
            default => throw new HttpError(400, 'Unknown action'),
        });
    }

    /** The consultant rows linked to this account (a teacher can lead under more than one name). */
    public static function myConsultantIds(?string $uid = null): array
    {
        $uid ??= Ctx::uid();
        if (!$uid) return [];
        return array_column(Db::all('SELECT id FROM consultants WHERE user_id = ? AND is_active = 1', [$uid]), 'id');
    }

    public static function isTeacher(?string $uid = null): bool
    {
        return (bool) self::myConsultantIds($uid);
    }

    private static function booking(string $id, bool $lock = false): array
    {
        $b = Db::isUuid($id) ? Db::find('bookings', 'id', $id, $lock) : null;
        if (!$b) self::raise('Booking not found', 404);
        return $b;
    }

    private static function days(): int
    {
        return max(1, (int) (Booking::settings()['auto_complete_days'] ?? 30));
    }

    /** What the client, the teacher and staff see about one booking's progress. */
    public static function stage(array $b): array
    {
        $days = self::days();
        $due = $b['teacher_completed_at'] ? (new \DateTimeImmutable((string) $b['teacher_completed_at'], new \DateTimeZone('UTC')))->modify("+$days days") : null;
        $label = match (true) {
            $b['status'] === 'pending_payment' => 'Waiting for payment',
            $b['status'] === 'pending_approval' => ($b['payment_status'] === 'paid' ? 'Payment received – awaiting administrative approval' : 'Awaiting administrative approval'),
            $b['status'] === 'rejected' => 'Not approved',
            $b['status'] === 'completed' && $b['auto_completed_at'] => 'Completed (confirmed automatically)',
            $b['status'] === 'completed' => 'Completed',
            $b['status'] === 'confirmed' && $b['student_response'] === 'disputed' => 'Completion questioned – CRDC is looking into it',
            $b['status'] === 'confirmed' && $b['teacher_completed_at'] => 'Teacher confirmed the class – waiting for the client',
            $b['status'] === 'confirmed' && !$b['consultant_id'] => 'Approved – teacher not assigned yet',
            $b['status'] === 'confirmed' => 'Approved – teacher assigned',
            default => ucfirst(str_replace('_', ' ', (string) $b['status'])),
        };
        return ['label' => $label, 'auto_days' => $days, 'auto_on' => $due && !$b['student_confirmed_at'] && $b['status'] === 'confirmed' ? Db::isoOut($due->format('Y-m-d H:i:s.u')) : null];
    }

    private static function out(array $b): array
    {
        $c = $b['consultant_id'] ? Consult::publicConsultant($b['consultant_id']) : null;
        $city = $b['city_id'] ? Db::one('SELECT name, venue FROM cities WHERE id = ?', [$b['city_id']]) : null;
        return [
            'id' => $b['id'], 'code' => $b['code'], 'service' => $b['service_title'] ?: $b['title'], 'starts_at' => $b['starts_at'] ? Db::isoOut((string) $b['starts_at']) : null,
            'mode' => $b['mode'], 'city' => $city, 'status' => $b['status'], 'payment_status' => $b['payment_status'],
            'customer_name' => $b['customer_name'], 'participant' => is_string($b['participant'] ?? null) ? json_decode($b['participant'], true) : ($b['participant'] ?? null),
            'teacher' => $c ? $c['name'] : null,
            'approved_at' => self::iso($b['approved_at']), 'teacher_completed_at' => self::iso($b['teacher_completed_at']), 'completion_note' => $b['completion_note'],
            'student_confirmed_at' => self::iso($b['student_confirmed_at']), 'student_response' => $b['student_response'], 'student_note' => $b['student_note'],
            'auto_completed_at' => self::iso($b['auto_completed_at']),
        ] + ['stage' => self::stage($b)];
    }

    private static function iso(mixed $v): ?string
    {
        return $v ? Db::isoOut((string) $v) : null;
    }

    private static function myClasses(array $q): array
    {
        $ids = self::myConsultantIds();
        $staff = Ctx::isAdmin() || Ctx::can('bookings.view');
        if (!$ids && !$staff) self::raise('This page is for teachers and consultants of CRDC', 403);
        if (!$ids) return ['classes' => [], 'is_teacher' => false];
        $in = implode(',', array_fill(0, count($ids), '?'));
        $rows = Db::all("SELECT * FROM bookings WHERE consultant_id IN ($in) AND status IN ('pending_approval', 'confirmed', 'completed') ORDER BY starts_at DESC LIMIT 300", $ids);
        return ['classes' => array_map(fn($b) => self::out($b) + ['can_complete' => self::mayTeacherComplete($b)], $rows), 'is_teacher' => true, 'auto_days' => self::days()];
    }

    private static function mayTeacherComplete(array $b): bool
    {
        return $b['status'] === 'confirmed' && !$b['teacher_completed_at'] && $b['starts_at'] !== null
            && (new \DateTimeImmutable((string) $b['starts_at'], new \DateTimeZone('UTC'))) <= new \DateTimeImmutable('now', new \DateTimeZone('UTC'));
    }

    private static function teacherComplete(string $id, string $note): array
    {
        return Db::tx(function () use ($id, $note) {
            $b = self::booking($id, true);
            $mine = $b['consultant_id'] && in_array($b['consultant_id'], self::myConsultantIds(), true);
            if (!$mine && !Ctx::isAdmin() && !Ctx::can('bookings.edit')) self::raise('Only the teacher assigned to this booking can confirm it', 403);
            if ($b['status'] === 'pending_approval') self::raise('This booking has not been approved yet');
            if ($b['status'] !== 'confirmed') self::raise('This booking is ' . str_replace('_', ' ', (string) $b['status']) . '.');
            if ($b['teacher_completed_at']) self::raise('The class is already confirmed as completed');
            if (!$b['starts_at'] || new \DateTimeImmutable((string) $b['starts_at'], new \DateTimeZone('UTC')) > new \DateTimeImmutable('now', new \DateTimeZone('UTC'))) self::raise('A class can be confirmed once it has started');
            $note = mb_substr(trim($note), 0, 2000);
            Activity::watch('bookings', $b['id']);
            Db::run('UPDATE bookings SET teacher_completed_at = UTC_TIMESTAMP(6), teacher_completed_by = ?, completion_note = ? WHERE id = ?', [Ctx::uid(), $note !== '' ? $note : null, $b['id']]);
            $b = Db::find('bookings', 'id', $b['id']);
            $days = self::days();
            Activity::log(['action' => 'booking.teacher_completed', 'section' => 'bookings', 'entity' => 'bookings', 'entity_id' => $b['id'], 'detail' => ['by' => $mine ? 'teacher' : 'staff']]);
            Ctx::asService(function () use ($b, $days) {
                if ($b['user_id']) Hooks::notify($b['user_id'], 'Did your class take place?', ($b['service_title'] ?: $b['title']) . ' · ' . $b['code'] . ': please confirm.', 'customer/bookings.html#' . $b['code']);
                Mail::about('class.completed', 'bookings', $b['id']);
                Mail::send($b['customer_email'], 'Please confirm your session took place — ' . $b['code'], '<p>Dear ' . Mail::esc($b['customer_name']) . ',</p><p>Your teacher has confirmed that this session was completed. Please let us know whether it took place as planned.</p>'
                    . Mail::rows([['Booking', $b['code']], ['Service', $b['service_title'] ?: $b['title']], ['Date', Mail::istTime($b['starts_at'] ? Db::isoOut((string) $b['starts_at']) : null)]])
                    . '<p>If we do not hear from you within ' . $days . ' days, the session will be marked as completed automatically.</p>'
                    . Mail::button(Mail::siteUrl('customer/bookings.html'), 'Confirm or report a problem'));
            });
            return ['ok' => true, 'booking' => self::out($b)];
        });
    }

    private static function studentConfirm(string $id, ?bool $happened, string $note): array
    {
        if ($happened === null) self::raise('Say whether the session took place');
        return Db::tx(function () use ($id, $happened, $note) {
            $b = self::booking($id, true);
            if (!$b['user_id'] || $b['user_id'] !== Ctx::uid()) self::raise('Only the person who booked can confirm this', 403);
            if (!$b['teacher_completed_at']) self::raise('Your teacher has not confirmed this session yet');
            if ($b['student_response'] === 'confirmed' || $b['status'] === 'completed') self::raise('This session is already completed');
            $note = mb_substr(trim($note), 0, 2000);
            if (!$happened && $note === '') self::raise('Tell us briefly what happened, so CRDC can look into it');
            if ($happened) {
                Db::run("UPDATE bookings SET status = 'completed', student_confirmed_at = UTC_TIMESTAMP(6), student_response = 'confirmed', student_note = ? WHERE id = ?", [$note !== '' ? $note : null, $b['id']]);
            } else {
                Db::run("UPDATE bookings SET student_confirmed_at = UTC_TIMESTAMP(6), student_response = 'disputed', student_note = ? WHERE id = ?", [$note, $b['id']]);
            }
            $b = Db::find('bookings', 'id', $b['id']);
            Activity::log(['action' => $happened ? 'booking.student_confirmed' : 'booking.student_disputed', 'section' => 'bookings', 'entity' => 'bookings', 'entity_id' => $b['id']]);
            Ctx::asService(function () use ($b, $happened, $note) {
                $admin = Mail::adminEmail();
                Mail::about('class.disputed', 'bookings', $b['id']);
                if (!$happened && $admin) Mail::send($admin, 'Session questioned by the client: ' . $b['code'], '<p>The client says this session did not take place as planned.</p>'
                    . Mail::rows([['Booking', $b['code']], ['Service', $b['service_title'] ?: $b['title']], ['Client', $b['customer_name'] . ' <' . $b['customer_email'] . '>'], ['What they said', $note]]));
                $c = $b['consultant_id'] ? Consult::consultant($b['consultant_id']) : null;
                if ($c && $c['user_id']) Hooks::notify($c['user_id'], $happened ? 'Client confirmed the class' : 'Client questioned the class', $b['code'], 'admin/classes.html');
            });
            return ['ok' => true, 'booking' => self::out($b)];
        });
    }

    private static function record(string $id): array
    {
        $b = self::booking($id);
        $ok = Ctx::isAdmin() || Ctx::can('bookings.view') || $b['user_id'] === Ctx::uid() || ($b['consultant_id'] && in_array($b['consultant_id'], self::myConsultantIds(), true));
        if (!$ok) self::raise('Not allowed', 403);
        return ['booking' => self::out($b)];
    }

    /** Hooks::afterUpdate: the administrator approved or rejected a paid booking. */
    public static function decided(array $old, array $new): void
    {
        if (($old['status'] ?? null) !== 'pending_approval' || !in_array($new['status'] ?? null, ['confirmed', 'rejected'], true)) return;
        $approved = $new['status'] === 'confirmed';
        if ($approved) Db::run('UPDATE bookings SET approved_at = UTC_TIMESTAMP(6), approved_by = ? WHERE id = ?', [Ctx::uid(), $new['id']]);
        Ctx::asService(function () use ($new, $approved) {
            $svc = $new['service_title'] ?: (string) ($new['title'] ?? '');
            if ($new['user_id']) Hooks::notify($new['user_id'], $approved ? 'Booking approved' : 'Booking not approved', $svc . ' · ' . $new['code'], 'customer/bookings.html');
            Mail::about('booking.decided', 'bookings', $new['id']);
            Mail::send($new['customer_email'], ($approved ? 'Your booking is approved — ' : 'Your booking could not be approved — ') . $new['code'],
                '<p>Dear ' . Mail::esc($new['customer_name']) . ',</p><p>' . ($approved
                    ? 'CRDC has approved your booking. ' . ($new['consultant_id'] ? 'Your teacher is assigned.' : 'We will let you know who will lead it.')
                    : 'We are sorry: CRDC could not approve this booking. Any payment you made will be refunded to the original payment method.') . '</p>'
                . Mail::rows([['Booking', $new['code']], ['Service', $svc], ['Date & time (IST)', Mail::istTime($new['starts_at'] ? Db::isoOut((string) $new['starts_at']) : null)]])
                . Mail::button(Mail::siteUrl('customer/bookings.html'), 'View booking'));
        });
    }

    /** cron.php: sessions the teacher confirmed and the client did not answer within the set days. */
    public static function autoComplete(): int
    {
        $days = self::days();
        $rows = Db::all("SELECT * FROM bookings WHERE status = 'confirmed' AND teacher_completed_at IS NOT NULL AND student_response IS NULL
                         AND teacher_completed_at <= UTC_TIMESTAMP(6) - INTERVAL $days DAY LIMIT 200");
        foreach ($rows as $b) {
            Db::run("UPDATE bookings SET status = 'completed', auto_completed_at = UTC_TIMESTAMP(6) WHERE id = ? AND status = 'confirmed' AND student_response IS NULL", [$b['id']]);
            Activity::log(['actor' => null, 'action' => 'booking.auto_completed', 'section' => 'bookings', 'entity' => 'bookings', 'entity_id' => $b['id'], 'detail' => ['days' => $days]]);
            if ($b['user_id']) Hooks::notify($b['user_id'], 'Session marked as completed', ($b['service_title'] ?: $b['title']) . ' · ' . $b['code'], 'customer/bookings.html');
        }
        return count($rows);
    }
}
