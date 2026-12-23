<?php
// FILE #1052 · API: Book a Teacher choices, staff bookings for customers (cash or free), cash receipts, booking emails (functions/v1/bookings) · see docs/FILE-MAP.md
declare(strict_types=1);

namespace Crdc;

/**
 * Addendum phase C. The one booking engine stays Booking::createBooking; this class adds:
 *   teachers      - (anyone) the teachers or consultants a client may choose for a service;
 *   staff_slots   - (bookings.create) free times for a staff booking: no minimum notice, a year ahead;
 *   staff_create  - (bookings.create) book one or more sessions for a customer, paid in cash or free;
 *   cash_confirm  - (bookings.cash) record that the cash for a booking was received: only then is it paid,
 *                   with a payment record, an invoice and the confirmation email;
 *   group         - the sessions of a multi-day booking (its customer, or staff who see bookings).
 * Cash is never counted as received by itself: a booking paid in cash stays "unpaid" until someone
 * allowed to do so confirms the amount, which is logged with their name.
 */
final class Bookings
{
    private static function raise(string $msg, int $code = 400): never
    {
        throw new HttpError($code, $msg, 'P0001');
    }

    private static function need(string $perm): string
    {
        $u = Ctx::requireUser();
        if (!Ctx::can($perm)) self::raise('You do not have permission to do this', 403);
        return $u['id'];
    }

    public static function route(): never
    {
        $b = Http::json();
        Http::send(match ((string) ($b['action'] ?? '')) {
            'teachers' => self::teachers((string) ($b['service_id'] ?? '')),
            'staff_slots' => self::staffSlots($b),
            'staff_create' => self::staffCreate($b),
            'cash_confirm' => self::cashConfirm($b),
            'group' => self::group((string) ($b['booking_id'] ?? '')),
            default => self::raise('Unknown action'),
        });
    }

    /** The teachers (or consultants) a client may choose for this service, with what the public may see. */
    public static function teachers(string $serviceId): array
    {
        $s = Booking::service($serviceId);
        if (!$s) self::raise('Service not available');
        $choice = $s['teacher_choice'] ?? 'assign';
        if ($choice === 'assign') return ['choice' => 'assign', 'teachers' => []];
        $rows = Db::all('SELECT c.id, c.name, c.title, c.bio, c.photo FROM consultants c WHERE c.is_active = 1
                         AND (c.id = ? OR EXISTS (SELECT 1 FROM consultant_services cs WHERE cs.consultant_id = c.id AND cs.service_id = ?)) ORDER BY c.sort, c.name',
            [$s['consultant_id'] ?? '', $s['id']]);
        return ['choice' => $choice, 'teachers' => $rows];
    }

    private static function staffSlots(array $b): array
    {
        self::need('bookings.create');
        $date = (string) ($b['date'] ?? '');
        return ['slots' => Booking::availableSlots((string) ($b['service_id'] ?? ''), $date, [
            'staff' => true, 'demo' => ($b['type'] ?? '') === 'demo',
            'consultant_id' => is_string($b['consultant_id'] ?? null) && $b['consultant_id'] !== '' ? $b['consultant_id'] : null,
        ])];
    }

    /** Staff book for a customer, with or without an account. Online payment goes through a custom booking's private link instead. */
    private static function staffCreate(array $b): array
    {
        $uid = self::need('bookings.create');
        $email = strtolower(trim((string) ($b['email'] ?? '')));
        $name = trim(mb_substr((string) ($b['name'] ?? ''), 0, 200));
        if ($name === '') self::raise('Enter the customer’s name.');
        if (!filter_var($email, FILTER_VALIDATE_EMAIL)) self::raise('Enter the customer’s email address.');
        $phone = trim(mb_substr((string) ($b['phone'] ?? ''), 0, 40));
        $amount = isset($b['amount_paise']) && $b['amount_paise'] !== '' && $b['amount_paise'] !== null ? $b['amount_paise'] : null;
        $rows = Booking::createBooking(Accounts::verifiedCustomer($email), (string) ($b['service_id'] ?? ''),
            is_array($b['starts'] ?? null) ? array_slice(array_values(array_filter($b['starts'], 'is_string')), 0, 60) : [],
            ($b['mode'] ?? '') === 'in_person' ? 'in_person' : 'online', $name, $email, $phone, 'Asia/Kolkata',
            trim(mb_substr((string) ($b['requirement'] ?? ''), 0, 5000)), [], [
                'staff' => true, 'created_by' => $uid,
                'session_id' => is_string($b['session_id'] ?? null) ? $b['session_id'] : null,
                'participant' => is_array($b['participant'] ?? null) ? $b['participant'] : null,
                'consultant_id' => is_string($b['consultant_id'] ?? null) && $b['consultant_id'] !== '' ? $b['consultant_id'] : null,
                'type' => ($b['type'] ?? '') === 'demo' ? 'demo' : 'regular',
                'pay_method' => in_array($b['pay_method'] ?? '', ['none', 'cash', 'online'], true) ? $b['pay_method'] : 'cash',
                'amount_paise' => $amount,
                'city_id' => is_string($b['city_id'] ?? null) ? $b['city_id'] : null,
            ]);
        Activity::log(['actor' => $uid, 'action' => 'booking.staff_created', 'section' => 'bookings', 'entity' => 'bookings', 'entity_id' => $rows[0]['id'],
            'detail' => ['codes' => array_column($rows, 'code'), 'payment' => $rows[0]['payment_method'], 'amount' => array_sum(array_column($rows, 'amount_paise'))]]);
        if (($b['notify'] ?? true) !== false) self::placed($rows);
        return ['bookings' => array_map(fn($r) => ['id' => $r['id'], 'code' => $r['code'], 'starts_at' => $r['starts_at'], 'status' => $r['status']], $rows)];
    }

    /** Every session of a booking's group (or the booking alone), in time order. */
    public static function sessions(array $bk): array
    {
        if (empty($bk['group_id'])) return [$bk];
        return array_map(fn($r) => Db::out('bookings', $r), Db::all('SELECT * FROM bookings WHERE group_id = ? ORDER BY starts_at', [$bk['group_id']]));
    }

    private static function group(string $id): array
    {
        $u = Ctx::requireUser();
        $bk = Db::isUuid($id) ? Db::find('bookings', 'id', $id) : null;
        if (!$bk || ($bk['user_id'] !== $u['id'] && !Ctx::can('bookings.view'))) self::raise('Booking not found', 404);
        return ['sessions' => array_map(fn($r) => ['id' => $r['id'], 'code' => $r['code'], 'starts_at' => $r['starts_at'], 'status' => $r['status'],
            'payment_status' => $r['payment_status'], 'amount_paise' => (int) $r['amount_paise']], self::sessions($bk))];
    }

    /**
     * Record cash received for a booking (all of its sessions). The amount must be typed and must match
     * what is due, so a click alone never marks money as received.
     */
    private static function cashConfirm(array $b): array
    {
        $uid = self::need('bookings.cash');
        $id = (string) ($b['booking_id'] ?? '');
        $amount = filter_var($b['amount_paise'] ?? null, FILTER_VALIDATE_INT);
        $note = trim(mb_substr((string) ($b['receipt'] ?? ''), 0, 120));
        $payId = Db::tx(function () use ($id, $amount, $note, $uid) {
            $bk = Db::isUuid($id) ? Db::find('bookings', 'id', $id, true) : null;
            if (!$bk) self::raise('Booking not found', 404);
            if ($bk['payment_method'] !== 'cash') self::raise('This booking is not paid in cash.');
            $all = self::sessions($bk);
            $open = array_values(array_filter($all, fn($r) => !in_array($r['status'], ['cancelled', 'rejected', 'expired'], true)));
            if (!$open) self::raise('Every session of this booking was cancelled.');
            if (array_filter($open, fn($r) => $r['payment_status'] !== 'unpaid')) self::raise('The cash for this booking was already recorded.');
            $due = array_sum(array_map(fn($r) => (int) $r['amount_paise'], $open));
            if ($amount === false || $amount !== $due) self::raise('Type the amount received: it must be ' . Mail::rupees($due) . ', the amount due.');
            $lead = $open[0];
            $order = 'cash_' . bin2hex(random_bytes(10));
            Ctx::asService(fn() => Store::insert('payments', [
                'user_id' => $lead['user_id'], 'purpose' => 'booking', 'ref_id' => $lead['id'], 'amount_paise' => $due, 'currency' => $lead['currency'], 'razorpay_order_id' => $order,
                'raw' => ['cash' => true, 'received_by' => $uid, 'receipt' => $note],
            ]));
            // Only the sessions still open are paid: cancelled ones stay as they are.
            Activity::watch('bookings', $lead['id']);
            Db::run('UPDATE bookings SET cash_confirmed_by = ?, cash_confirmed_at = UTC_TIMESTAMP(6), cash_receipt = ? WHERE id IN (' . implode(',', array_fill(0, count($open), '?')) . ')',
                array_merge([$uid, $note !== '' ? $note : null], array_column($open, 'id')));
            $p = Payments::finalize($order, 'cashrcpt_' . bin2hex(random_bytes(10)), 'cash');
            Activity::log(['actor' => $uid, 'action' => 'payment.cash_received', 'section' => 'bookings', 'entity' => 'bookings', 'entity_id' => $lead['id'],
                'detail' => ['amount' => $due, 'receipt' => $note, 'codes' => array_column($open, 'code')]]);
            return $p['id'];
        });
        $res = Payments::afterPayment($payId);
        return ['paid' => true, 'invoice' => $res['invoice'] ?? null];
    }

    /**
     * Tell the client and CRDC about a booking that needs no online payment: free (a free demo class, or a
     * staff booking at no charge) or paid in cash at CRDC. Never throws.
     */
    public static function placed(array $rows): void
    {
        try {
            Ctx::asService(function () use ($rows) {
                $b = $rows[0];
                $cash = $b['payment_method'] === 'cash';
                $total = array_sum(array_map(fn($r) => (int) $r['amount_paise'], $rows));
                $pending = $b['status'] === 'pending_approval';
                $c = Consult::publicConsultant($b['consultant_id']);
                $times = implode('<br>', array_map(fn($r) => Mail::esc(Mail::istTime($r['starts_at'])) . (count($rows) > 1 ? ' · ' . Mail::esc($r['code']) : ''), $rows));
                $subject = ($pending ? 'Booking received – awaiting approval' : 'Your booking is confirmed') . ' · ' . $b['code'];
                $what = $cash
                    ? 'Please pay <strong>' . Mail::rupees($total) . '</strong> in cash at CRDC. Your payment is recorded, and your invoice sent, when CRDC receives it.'
                    : 'There is nothing to pay for this booking.';
                Mail::about('booking.placed', 'bookings', $b['id']);
                Mail::send($b['customer_email'], $subject, '<p>Dear ' . Mail::esc($b['customer_name']) . ',</p><p>'
                    . ($pending ? 'Thank you. Your booking is received and waits for CRDC’s approval. We will write to you when it is approved.' : 'Thank you. Your booking is confirmed.')
                    . ' ' . $what . '</p>'
                    . Mail::rows([['Booking ID', $b['code']], ['Service', $b['service_title']], ['Teacher / consultant', $c ? $c['name'] : 'CRDC will assign one'],
                        ['Mode', $b['mode'] === 'online' ? 'Online (video link will be sent)' : 'In person'], ['Payment', $cash ? Mail::rupees($total) . ' in cash, not yet received' : 'Not required']])
                    . '<p><strong>' . (count($rows) > 1 ? 'Sessions' : 'Date & time') . ' (IST)</strong><br>' . $times . '</p>'
                    . ($b['user_id'] ? Mail::button(Mail::siteUrl('customer/bookings.html'), 'Manage booking') : Accounts::inviteHtml((string) $b['customer_email'])));
                if ($b['user_id']) Hooks::notify($b['user_id'], $pending ? 'Booking received – awaiting approval' : 'Booking confirmed', $b['service_title'] . ' · ' . $b['code'], 'customer/bookings.html');
                $admin = Mail::adminEmail();
                if ($admin) Mail::send($admin, 'New booking ' . $b['code'] . ($cash ? ' (cash)' : ' (no payment)'), Mail::rows([['Service', $b['service_title']], ['Sessions', count($rows)],
                    ['First', Mail::istTime($b['starts_at'])], ['Client', $b['customer_name'] . ' <' . $b['customer_email'] . '>'], ['Payment', $cash ? Mail::rupees($total) . ' in cash — confirm it in Bookings when received' : 'Not required'],
                    ['Status', str_replace('_', ' ', (string) $b['status'])]]));
                if ($b['consultant_id'] && in_array($b['status'], ['confirmed', 'pending_approval'], true)) Consult::notifyAssigned($b, null, true);
            });
        } catch (\Throwable $e) {
            error_log('[crdc] booking email failed: ' . $e->getMessage());
        }
    }
}
