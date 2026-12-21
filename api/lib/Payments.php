<?php
// FILE #1011 · API: confirming payments, invoices, confirmation emails (finalize_payment) · see docs/FILE-MAP.md
declare(strict_types=1);

namespace Crdc;

final class Payments
{
    /**
     * Confirm a verified payment and every record that depends on it.
     * Safe to call twice (the verify endpoint and the webhook can both arrive).
     */
    public static function finalize(string $orderId, string $paymentId, ?string $method): array
    {
        return Ctx::asService(fn() => Db::tx(function () use ($orderId, $paymentId, $method) {
            $p = Db::find('payments', 'razorpay_order_id', $orderId, true);
            if (!$p) throw new HttpError(400, "Unknown payment order $orderId", 'P0001');
            if ($p['status'] === 'paid') return $p;
            $p = Db::updateRow('payments', 'id', $p['id'], [
                'status' => 'paid', 'razorpay_payment_id' => $paymentId, 'method' => $method, 'paid_at' => Db::now(),
            ]);
            $items = [];
            $billed = [];
            switch ($p['purpose']) {
                case 'booking':
                    Booking::settings(true);   // same lock as new holds: no double booking
                    $b = Db::find('bookings', 'id', $p['ref_id'], true);
                    if (!$b) break;
                    if ($b['kind'] === 'custom') {
                        // A private client link (CustomBooking.php): advance, balance or full payment.
                        $b = CustomBooking::applyPayment($b, $p);
                        $part = match ($p['part']) { 'deposit' => ' — advance', 'balance' => ' — balance', default => '' };
                        $items = [['label' => ($b['title'] ?: $b['service_title']) . $part . ($b['starts_at'] ? ' — ' . (new \DateTimeImmutable($b['starts_at']))->setTimezone(new \DateTimeZone('Asia/Kolkata'))->format('d M Y H:i') . ' IST' : ''), 'amount_paise' => $p['amount_paise']]];
                        $billed = ['name' => $b['customer_name'], 'email' => $b['customer_email'], 'phone' => $b['customer_phone']];
                        break;
                    }
                    // A multi-day booking is paid through its first session: every session of the group is confirmed together.
                    $group = $b['group_id'] ? array_map(fn($r) => Db::out('bookings', $r), Db::all('SELECT * FROM bookings WHERE group_id = ? ORDER BY starts_at FOR UPDATE', [$b['group_id']])) : [$b];
                    $approval = Booking::needsApproval(['requires_approval' => (bool) Db::value('SELECT requires_approval FROM services WHERE id = ?', [$b['service_id']])]);
                    $cash = $method === 'cash';
                    foreach ($group as $g) {
                        if (in_array($g['status'], ['pending_payment', 'expired'], true)) {
                            if (Booking::canConfirm($g)) {
                                $g = Db::updateRow('bookings', 'id', $g['id'], ['payment_status' => 'paid', 'status' => $approval ? 'pending_approval' : 'confirmed']);
                            } else {
                                // The hold expired and the slot was taken before payment arrived:
                                // keep the money on record and flag the booking for refund.
                                $g = Db::updateRow('bookings', 'id', $g['id'], [
                                    'payment_status' => 'refund_pending',
                                    'admin_notes' => ($g['admin_notes'] ? $g['admin_notes'] . "\n" : '') . 'Paid after hold expired; slot taken. Refund required.',
                                ]);
                            }
                        } elseif (!in_array($g['status'], ['cancelled', 'rejected'], true) || $cash) {
                            $g = Db::updateRow('bookings', 'id', $g['id'], ['payment_status' => 'paid']);
                        }
                        $when = (new \DateTimeImmutable($g['starts_at']))->setTimezone(new \DateTimeZone('Asia/Kolkata'))->format('d M Y H:i');
                        $items[] = ['label' => $g['service_title'] . ' — ' . $when . ' IST' . ($cash ? ' (paid in cash)' : ''), 'amount_paise' => (int) $g['amount_paise']];
                        if ($g['id'] === $b['id']) $b = $g;
                    }
                    // A refund flag on any session of a group is reported on the first one, which carries the payment.
                    if ($b['group_id'] && $b['payment_status'] !== 'refund_pending' && Db::value("SELECT 1 FROM bookings WHERE group_id = ? AND payment_status = 'refund_pending' LIMIT 1", [$b['group_id']])) {
                        $b = Db::updateRow('bookings', 'id', $b['id'], ['payment_status' => 'refund_pending']);
                    }
                    if (array_sum(array_column($items, 'amount_paise')) !== (int) $p['amount_paise']) $items = [['label' => $b['service_title'] . ' — ' . count($group) . ' sessions', 'amount_paise' => $p['amount_paise']]];
                    $billed = ['name' => $b['customer_name'], 'email' => $b['customer_email'], 'phone' => $b['customer_phone']];
                    Hooks::notify($p['user_id'], $b['status'] === 'pending_approval' ? 'Payment received – awaiting approval' : 'Booking confirmed', $b['service_title'] . ' · ' . $b['code'], 'customer/bookings.html');
                    break;
                case 'order':
                    $o = Db::updateRow('orders', 'id', $p['ref_id'], ['status' => 'paid', 'paid_at' => Db::now()]);
                    if (!$o) break;
                    $ids = array_values(array_filter(array_map(fn($i) => $i['artwork_id'] ?? null, (array) $o['items']), [Db::class, 'isUuid']));
                    if ($ids) Db::run("UPDATE artworks SET availability = 'sold', reserved_until = NULL WHERE id IN (" . implode(',', array_fill(0, count($ids), '?')) . ')', $ids);
                    foreach ((array) $o['items'] as $i) $items[] = ['label' => $i['title'] ?? '', 'amount_paise' => (int) ($i['price_paise'] ?? 0)];
                    if ($o['shipping_paise'] > 0) $items[] = ['label' => 'Shipping', 'amount_paise' => $o['shipping_paise']];
                    $billed = (array) $o['shipping_address'];
                    Hooks::notify($p['user_id'], 'Order received', 'Order ' . $o['code'] . ' is paid.', 'customer/orders.html');
                    break;
                case 'quote':
                    $q = Db::find('quotes', 'id', $p['ref_id'], true);
                    if (!$q) break;
                    Store::update('quotes', $q['id'], ['status' => $p['part'] === 'deposit' ? 'deposit_paid' : 'paid', 'accepted_at' => $q['accepted_at'] ?? Db::isoOut(Db::now())]);
                    Store::update('requests', $q['request_id'], ['status' => 'in_progress']);
                    $items = [['label' => 'Quotation ' . $q['number'] . ' — ' . ($p['part'] ?? 'payment'), 'amount_paise' => $p['amount_paise']]];
                    $r = Db::one('SELECT name, email, phone FROM requests WHERE id = ?', [$q['request_id']]);
                    $billed = $r ?: [];
                    if ($p['user_id']) Hooks::notify($p['user_id'], 'Payment received', 'Thank you — your quotation payment is confirmed.', 'customer/requests.html');
                    break;
                case 'course':
                    Db::run("UPDATE course_registrations SET status = 'confirmed' WHERE id = ?", [$p['ref_id']]);
                    $r = Db::one('SELECT r.name, r.email, r.phone, c.title FROM course_registrations r JOIN courses c ON c.id = r.course_id WHERE r.id = ?', [$p['ref_id']]);
                    if ($r) {
                        $items = [['label' => $r['title'], 'amount_paise' => $p['amount_paise']]];
                        $billed = ['name' => $r['name'], 'email' => $r['email'], 'phone' => $r['phone']];
                    }
                    Hooks::notify($p['user_id'], 'Registration confirmed', 'Your course seat is confirmed.', 'customer/dashboard.html');
                    break;
                case 'link':
                    // A private payment link (PayLinks.php) for a custom service: billed to the client named on it.
                    $l = Db::find('payment_links', 'id', $p['ref_id']);
                    if (!$l) break;
                    $items = [['label' => $l['title'], 'amount_paise' => $p['amount_paise']]];
                    $billed = ['name' => $l['customer_name'], 'email' => $l['customer_email'], 'phone' => $l['customer_phone']];
                    break;
            }
            // A payment on a bill's link settles that bill, which is already the tax document: no second invoice.
            $forBill = $p['purpose'] === 'link' && $p['ref_id'] && Db::value('SELECT bill_id FROM payment_links WHERE id = ?', [$p['ref_id']]);
            // Paid through a payment link (also quotation links): the link is paid and, unless it was for a quotation, waits for approval.
            PayLinks::markPaid($p);
            if (!$forBill) Store::insert('invoices', [
                'number' => self::nextInvoiceNumber(), 'user_id' => $p['user_id'], 'payment_id' => $p['id'], 'purpose' => $p['purpose'],
                'ref_id' => $p['ref_id'], 'billed_to' => $billed ?: new \stdClass(), 'items' => $items, 'total_paise' => $p['amount_paise'], 'currency' => $p['currency'],
            ]);
            self::audit($p['user_id'], 'payment.paid', $p['purpose'], $p['ref_id'], ['order' => $orderId, 'payment' => $paymentId, 'amount' => $p['amount_paise']]);
            return $p;
        }));
    }

    /** CRDC/2026-27/00001: Indian financial year (April to March), counter shared by all invoices. */
    public static function nextInvoiceNumber(): string
    {
        Db::run("UPDATE counters SET value = LAST_INSERT_ID(value + 1) WHERE name = 'invoice'");
        $n = (int) Db::value('SELECT LAST_INSERT_ID()');
        $now = new \DateTimeImmutable('now', new \DateTimeZone('UTC'));
        $y = (int) $now->format('Y');
        $fy = (int) $now->format('n') >= 4 ? $y . '-' . substr((string) ($y + 1), -2) : ($y - 1) . '-' . substr((string) $y, -2);
        return 'CRDC/' . $fy . '/' . str_pad((string) $n, 5, '0', STR_PAD_LEFT);
    }

    public static function audit(?string $actor, string $action, ?string $entity, ?string $entityId, ?array $detail = null): void
    {
        // One history for everything (see Activity.php): who, their name and account type, and the section.
        $section = match (explode('.', $action)[0]) { 'staff' => 'staff', 'password' => 'account', 'payment', 'email' => in_array($entity, ['booking', 'order', 'quote', 'course', 'link'], true) ? ($entity === 'booking' ? 'bookings' : ($entity === 'order' ? 'orders' : ($entity === 'quote' ? 'requests' : ($entity === 'link' ? 'paylinks' : 'courses')))) : 'payments', default => null };
        Activity::log(['actor' => $actor, 'action' => $action, 'section' => $section, 'entity' => $entity, 'entity_id' => $entityId, 'detail' => $detail]);
    }

    /**
     * Send the confirmation email for a paid payment exactly once, and refund
     * automatically when a late payment could not be honoured (confirm.ts).
     */
    public static function afterPayment(string $paymentId): ?array
    {
        return Ctx::asService(function () use ($paymentId) {
            $p = Db::find('payments', 'id', $paymentId);
            if (!$p || $p['status'] !== 'paid') return null;
            $inv = Db::value('SELECT number FROM invoices WHERE payment_id = ?', [$p['id']]);
            $result = ['status' => 'paid', 'purpose' => $p['purpose'], 'ref_id' => $p['ref_id'], 'invoice' => $inv];
            $done = (bool) Db::value("SELECT 1 FROM audit_log WHERE action = 'email.payment' AND entity_id = ? LIMIT 1", [$p['id']]);
            $admin = Mail::adminEmail();
            $R = fn($v) => Mail::rupees((int) $v);
            Mail::about('payment.received', $p['purpose'], $p['ref_id']);

            if ($p['purpose'] === 'booking') {
                $b = Db::find('bookings', 'id', $p['ref_id']);
                if (!$b) return $result;
                if ($b['kind'] === 'custom') {
                    $result['booking'] = ['code' => $b['code'], 'status' => $b['status'], 'starts_at' => $b['starts_at'], 'service' => $b['title'], 'payment_status' => $b['payment_status']];
                    if ($b['payment_status'] === 'refund_pending') {
                        // Paid after the booking was cancelled or its time was taken: return this payment.
                        try {
                            Razorpay::refundPayment((string) $p['razorpay_payment_id']);
                            Db::run("UPDATE payments SET status = 'refunded' WHERE id = ?", [$p['id']]);
                            Db::run('UPDATE bookings SET paid_paise = GREATEST(0, paid_paise - ?) WHERE id = ?', [(int) $p['amount_paise'], $b['id']]);
                            $result['status'] = 'refunded';
                        } catch (\Throwable $e) {
                            error_log('[crdc] automatic refund failed: ' . $e->getMessage());
                            $result['status'] = 'refund_pending';
                        }
                    } elseif (!$done) {
                        CustomBooking::confirmedMessages($b, $p, $inv ?: null);
                    }
                    if (!$done && $result['status'] === 'paid') self::sendInvoice($p);
                    if (!$done) self::audit($p['user_id'], 'email.payment', 'booking', $p['id']);
                    return $result;
                }
                $result['booking'] = ['code' => $b['code'], 'status' => $b['status'], 'starts_at' => $b['starts_at'], 'service' => $b['service_title'], 'payment_status' => $b['payment_status'],
                    'consultant' => Consult::publicConsultant($b['consultant_id'])];
                if ($b['payment_status'] === 'refund_pending') {
                    try {
                        Razorpay::refundPayment((string) $p['razorpay_payment_id']);
                        Db::run("UPDATE payments SET status = 'refunded' WHERE id = ?", [$p['id']]);
                        Db::run("UPDATE bookings SET payment_status = 'refunded' WHERE id = ?", [$b['id']]);
                        $result['status'] = 'refunded';
                    } catch (\Throwable $e) {
                        error_log('[crdc] automatic refund failed: ' . $e->getMessage());
                        $result['status'] = 'refund_pending';
                    }
                    if (!$done) Mail::send($b['customer_email'], 'Your payment is being refunded',
                        '<p>Dear ' . Mail::esc($b['customer_name']) . ',</p><p>Your payment arrived after the reserved time had been released, and the slot was booked by someone else. Your payment of <strong>'
                        . $R($p['amount_paise']) . '</strong> is being refunded in full to the original payment method.</p>' . Mail::button(Mail::siteUrl('booking.html'), 'Choose another time'));
                } elseif (!$done) {
                    $when = Mail::istTime($b['starts_at']);
                    $local = $b['customer_timezone'] && $b['customer_timezone'] !== 'Asia/Kolkata' ? Mail::istTime($b['starts_at'], $b['customer_timezone']) . ' (' . $b['customer_timezone'] . ')' : '';
                    $pending = $b['status'] === 'pending_approval';
                    $c = Consult::publicConsultant($b['consultant_id']);
                    $course = $b['group_id']
                        ? implode(', ', array_map(fn($r) => Mail::istTime(Db::isoOut((string) $r['starts_at'])), Db::all("SELECT starts_at FROM bookings WHERE group_id = ? AND status NOT IN ('cancelled','expired','rejected') ORDER BY starts_at", [$b['group_id']])))
                        : ($b['series_id'] && !$b['session_id']
                        ? implode(', ', array_map(fn($r) => Mail::istTime(Db::isoOut((string) $r['starts_at'])), Db::all("SELECT starts_at FROM class_sessions WHERE series_id = ? AND status = 'scheduled' ORDER BY starts_at", [$b['series_id']])))
                        : '');
                    $who = is_array($b['participant']) ? ($b['participant']['name'] ?? '') . ' (age ' . ($b['participant']['age'] ?? '?') . ')' : '';
                    $svc = $b['service_id'] ? Booking::service((string) $b['service_id'], false) : null;
                    $full = $svc ? Booking::servicePrice($svc) : null;
                    $balance = $full !== null && ($b['booking_type'] ?? 'regular') === 'regular' && (int) $b['amount_paise'] < $full;
                    Mail::send($b['customer_email'], $pending ? 'Payment received – awaiting administrative approval · ' . $b['code'] : 'Your booking is confirmed · ' . $b['code'],
                        '<p>Dear ' . Mail::esc($b['customer_name']) . ',</p><p>' . ($pending ? 'Thank you. Your booking and payment are received. Status: <strong>Payment received – awaiting administrative approval</strong>. CRDC will review the session and write to you when it is approved; if it cannot be approved, your payment is refunded in full.' : 'Thank you. Your booking is confirmed.') . '</p>'
                        . Mail::rows([['Booking ID', $b['code']], ['Service', $b['service_title']], ['Date & time (IST)', $when], ['All sessions', $course], ['Your local time', $local],
                            ['Consultant', $c ? $c['name'] : ''], ['Attending', $who],
                            ['Mode', $b['mode'] === 'online' ? 'Online (video link will be sent)' : 'In person'], ['Amount paid', $R($p['amount_paise']) . ($balance ? ' (advance)' : '') . ($p['method'] === 'cash' ? ' — in cash' : '')], ['Invoice', $inv]])
                        . Mail::button(Mail::siteUrl('customer/bookings.html'), 'Manage booking'));
                    if ($admin) Mail::send($admin, 'New booking ' . $b['code'], Mail::rows([['Service', $b['service_title']], ['When', $when], ['Consultant', $c ? $c['name'] : 'Not assigned yet'],
                        ['Client', $b['customer_name'] . ' <' . $b['customer_email'] . '> ' . ($b['customer_phone'] ?? '')], ['Attending', $who], ['Mode', $b['mode']], ['Requirement', $b['requirement']], ['Status', $b['status']]]));
                    if ($b['consultant_id'] && in_array($b['status'], ['confirmed', 'pending_approval'], true)) Consult::notifyAssigned($b, null, true);
                }
            } elseif ($p['purpose'] === 'order') {
                $o = Db::find('orders', 'id', $p['ref_id']);
                if (!$o) return $result;
                $result['order'] = ['code' => $o['code'], 'status' => $o['status']];
                if (!$done) {
                    $u = Db::one('SELECT email, full_name FROM profiles WHERE id = ?', [$p['user_id']]);
                    if ($u && $u['email']) {
                        $list = array_map(fn($i) => [$i['title'] ?? '', $R($i['price_paise'] ?? 0)], (array) $o['items']);
                        Mail::send($u['email'], 'Order ' . $o['code'] . ' received', '<p>Dear ' . Mail::esc($u['full_name'] ?? '') . ',</p><p>Thank you for acquiring work from CRDC. Your payment is confirmed; we will contact you about packing and shipping.</p>'
                            . Mail::rows(array_merge([['Order', $o['code']]], $list, [['Shipping', $R($o['shipping_paise'])], ['Total', $R($o['total_paise'])], ['Invoice', $inv]]))
                            . Mail::button(Mail::siteUrl('customer/orders.html'), 'Track order'));
                        if ($admin) Mail::send($admin, 'New artwork order ' . $o['code'], Mail::rows(array_merge([['Buyer', $u['email']]], $list, [['Total', $R($o['total_paise'])]])));
                    }
                }
            } elseif ($p['purpose'] === 'quote') {
                $q = Db::one('SELECT q.number, q.status, r.name, r.email, r.code FROM quotes q JOIN requests r ON r.id = q.request_id WHERE q.id = ?', [$p['ref_id']]);
                if (!$q) return $result;
                $result['quote'] = ['number' => $q['number'], 'status' => $q['status']];
                if (!$done) {
                    Mail::send($q['email'], 'Payment received — ' . $q['number'], '<p>Dear ' . Mail::esc($q['name']) . ',</p><p>Your ' . ($p['part'] === 'deposit' ? 'deposit' : 'payment')
                        . ' of <strong>' . $R($p['amount_paise']) . '</strong> for quotation ' . Mail::esc($q['number']) . ' is confirmed. Work on your project can now proceed.</p>'
                        . Mail::button(Mail::siteUrl('customer/requests.html'), 'View project'));
                    if ($admin) Mail::send($admin, 'Quotation payment ' . $q['number'], Mail::rows([['Client', $q['email']], ['Part', $p['part']], ['Amount', $R($p['amount_paise'])]]));
                }
            } elseif ($p['purpose'] === 'link') {
                $l = Db::find('payment_links', 'id', $p['ref_id']);
                if (!$l) return $result;
                $result['link'] = ['code' => $l['code'], 'status' => $l['status'], 'approval' => $l['approval']];
                if (!$done) PayLinks::confirmed($p);
            } elseif ($p['purpose'] === 'course') {
                $reg = Db::one('SELECT r.code, r.name, r.email, r.status, c.title, c.schedule, c.starts_on FROM course_registrations r JOIN courses c ON c.id = r.course_id WHERE r.id = ?', [$p['ref_id']]);
                if (!$reg) return $result;
                $result['registration'] = ['code' => $reg['code'], 'status' => $reg['status']];
                if (!$done) {
                    Mail::send($reg['email'], 'Registration confirmed — ' . $reg['title'], '<p>Dear ' . Mail::esc($reg['name']) . ',</p><p>Your place is confirmed.</p>'
                        . Mail::rows([['Registration', $reg['code']], ['Course', $reg['title']], ['Starts', $reg['starts_on']], ['Schedule', $reg['schedule']], ['Paid', $R($p['amount_paise'])]]));
                    if ($admin) Mail::send($admin, 'Course registration ' . $reg['code'], Mail::rows([['Course', $reg['title']], ['Student', $reg['name'] . ' <' . $reg['email'] . '>']]));
                }
            }
            if (!$done && $result['status'] === 'paid') self::sendInvoice($p);
            if (!$done) self::audit($p['user_id'], 'email.payment', $p['purpose'], $p['id']);
            return $result;
        });
    }

    /** The invoice in its own email, with the PDF attached (master plan 3D). Never throws. */
    public static function sendInvoice(array $p): bool
    {
        try {
            $inv = Db::find('invoices', 'payment_id', $p['id']);
            if (!$inv) return false;
            $bt = is_array($inv['billed_to']) ? $inv['billed_to'] : [];
            $to = (string) ($bt['email'] ?? '');
            if ($to === '' && $p['user_id']) $to = (string) (Db::value('SELECT email FROM profiles WHERE id = ?', [$p['user_id']]) ?? '');
            if ($to === '') return false;
            $name = (string) ($bt['name'] ?? '');
            Mail::about('invoice', 'invoices', $inv['id']);
            return Mail::send($to, 'Invoice ' . $inv['number'] . ' — CRDC',
                '<p>Dear ' . Mail::esc($name !== '' ? $name : 'client') . ',</p><p>Thank you for your payment. Your invoice is attached as a PDF.</p>'
                . Mail::rows([['Invoice', $inv['number']], ['Amount paid', Mail::rupees((int) $inv['total_paise'])], ['Payment reference', $p['razorpay_payment_id'] ?? '']])
                . ($p['user_id'] ? Mail::button(Mail::siteUrl('customer/invoice.html?id=' . $inv['id']), 'View invoice online') : ''),
                [['filename' => Invoice::filename($inv), 'content' => Invoice::pdf($inv), 'type' => 'application/pdf']]);
        } catch (\Throwable $e) {
            error_log('[crdc] invoice email failed: ' . $e->getMessage());
            return false;
        }
    }
}
