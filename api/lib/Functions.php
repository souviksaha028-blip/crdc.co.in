<?php
// FILE #1016 · API: the 7 server functions (payments, refunds, cancel, emails, forms) · see docs/FILE-MAP.md
declare(strict_types=1);

namespace Crdc;

/** /functions/v1/<name>: the former Supabase Edge Functions, same requests and answers. */
final class Functions
{
    private const KINDS = ['commission', 'material', 'collaboration', 'research_submission', 'fellowship', 'enquiry', 'artwork_enquiry', 'interview', 'conservation'];
    public const KIND_LABEL = [
        'commission' => 'commission request', 'material' => 'custom material request', 'collaboration' => 'collaboration application',
        'research_submission' => 'research submission', 'fellowship' => 'fellowship application', 'enquiry' => 'enquiry',
        'artwork_enquiry' => 'artwork enquiry', 'interview' => 'interview request', 'conservation' => 'conservation and restoration request',
    ];

    public static function route(string $name, array $cfg): never
    {
        if ($name === 'razorpay-webhook') self::webhook();
        if ($name === 'csp-report') Security::cspReport();
        if (Http::method() !== 'POST') throw new HttpError(405, 'Method not allowed');
        match ($name) {
            'payments-create' => self::paymentsCreate($cfg),
            'payments-verify' => self::paymentsVerify(),
            'admin-refund' => self::adminRefund(),
            'booking-cancel' => self::bookingCancel(),
            'notify' => self::notify(),
            'submit-form' => self::submitForm($cfg),
            'staff-manage' => Staff::manage($cfg),
            'team-chat' => TeamChat::route(),
            'jobs' => Jobs::route(),
            'trace' => Trace::route(),
            'account-delete' => AccountDelete::route(),
            'my-access' => Staff::myAccess(),
            'change-password' => Staff::changePassword($cfg),
            'team-reset' => StaffPasswords::reset($cfg),
            'drafts' => Review::drafts(),
            'review' => Review::review(),
            'activity' => Activity::route(),
            'custom-booking' => CustomBooking::staff($cfg),
            'consult' => Consult::route(),
            'booking-link' => CustomBooking::client($cfg),
            'media' => Media::route($cfg),
            'professions' => Collaborators::route(),
            'students' => Students::route(),
            'my-gallery' => MyGallery::route(),
            'bills' => Bills::route($cfg),
            'billdocs' => BillDocs::route(),
            'billtemplates' => BillTemplates::route(),
            'ai' => Ai::route($cfg),
            'design' => Design::route($cfg),
            'structure' => Structure::route(),
            'pages' => Pages::route(),
            'studio' => Studio::route(),
            'stats' => Stats::route(),
            'gallery' => Gallery::route(),
            'commission' => Commission::route(),
            'cities' => Cities::route(),
            'completion' => Completion::route(),
            'invoice' => Invoice::route(),
            'paylinks' => PayLinks::staff(),
            'pay-link' => PayLinks::client(),
            'email-log' => Notify::log(),
            'collab-requests' => Applications::route(),
            'collab-interviews' => Interviews::route($cfg),
            'collab-accounts' => Collab::route($cfg),
            'bookings' => Bookings::route(),
            'reviews' => Reviews::route(),
            'fonts' => Fonts::route(),
            'search' => Search::route(),
            'session' => Sessions::route(),
            'finance' => Finance::route(),
            default => throw new HttpError(404, 'Function not found'),
        };
    }

    private static function clean(mixed $s, int $max = 500): string
    {
        return is_string($s) ? mb_substr(trim($s), 0, $max) : '';
    }

    private static function text(mixed $v, int $max): ?string
    {
        if ($v === null) return null;
        $s = mb_substr(trim(is_scalar($v) ? (string) $v : ''), 0, $max);
        return $s === '' ? null : $s;
    }

    // ---------------------------------------------------- payments-create --
    private static function paymentsCreate(array $cfg): never
    {
        $user = Ctx::requireUser();
        $b = Http::json();
        $uid = $user['id'];
        $purpose = (string) ($b['purpose'] ?? '');
        $attachments = array_slice(array_values(array_filter(is_array($b['attachments'] ?? null) ? $b['attachments'] : [],
            fn($a) => is_array($a) && is_string($a['path'] ?? null) && str_starts_with($a['path'], $uid . '/') && !str_contains($a['path'], '..'))), 0, 10);

        // The Razorpay account covers educational consultancy only: artworks and
        // commissions are handled as enquiries unless the config allows them.
        $allowed = $cfg['online_payment_purposes'] ?? ['booking', 'course'];
        if (!in_array($purpose, $allowed, true)) {
            throw new HttpError(403, in_array($purpose, ['order', 'quote'], true)
                ? 'Artworks and commissions are not paid online. Please send an enquiry and the studio will contact you.'
                : 'This payment type is not available online.');
        }

        $part = null;
        $currency = 'INR';
        switch ($purpose) {
            case 'booking':
                $starts = is_array($b['starts'] ?? null) ? array_slice(array_values(array_filter($b['starts'], 'is_string')), 0, 60) : [(string) ($b['starts_at'] ?? '')];
                if (empty($b['service_id']) || (!array_filter($starts) && empty($b['session_id']))) throw new HttpError(400, 'Choose a service and a time');
                $rows = Booking::createBooking($uid, (string) $b['service_id'], $starts, ($b['mode'] ?? '') === 'in_person' ? 'in_person' : 'online',
                    self::clean($b['name'] ?? null, 200) ?: (string) $user['email'], (string) $user['email'], self::clean($b['phone'] ?? null, 40),
                    self::clean($b['timezone'] ?? null, 64), self::clean($b['requirement'] ?? null, 5000), $attachments, [
                        'session_id' => is_string($b['session_id'] ?? null) ? $b['session_id'] : null,
                        'pay_option' => ($b['pay_option'] ?? null) === 'full' ? 'full' : 'deposit',
                        'participant' => is_array($b['participant'] ?? null) ? $b['participant'] : null,
                        'city_id' => is_string($b['city_id'] ?? null) ? $b['city_id'] : null,
                        'consultant_id' => is_string($b['consultant_id'] ?? null) ? $b['consultant_id'] : null,
                        'type' => ($b['booking_type'] ?? null) === 'demo' ? 'demo' : 'regular',
                        'pay_method' => ($b['pay_method'] ?? null) === 'cash' ? 'cash' : 'online',
                    ]);
                $bk = $rows[0];
                $amount = array_sum(array_map(fn($r) => (int) $r['amount_paise'], $rows));
                if ($bk['payment_method'] !== 'online') {
                    // Free, or paid in cash at CRDC: nothing to pay online now. The client and CRDC are told what happens next.
                    Bookings::placed($rows);
                    Http::send(['status' => $bk['status'], 'free' => true, 'cash' => $bk['payment_method'] === 'cash', 'amount_paise' => $amount,
                        'booking' => ['id' => $bk['id'], 'code' => $bk['code'], 'status' => $bk['status'], 'starts_at' => $bk['starts_at'], 'payment_method' => $bk['payment_method'],
                            'sessions' => array_map(fn($r) => ['code' => $r['code'], 'starts_at' => $r['starts_at']], $rows), 'consultant' => Consult::publicConsultant($bk['consultant_id'])]]);
                }
                [$currency, $refId, $receipt] = [$bk['currency'], $bk['id'], $bk['code']];
                $description = $bk['service_title'] . ' · ' . $bk['code'] . (count($rows) > 1 ? ' · ' . count($rows) . ' sessions' : '');
                $result = ['booking' => ['id' => $bk['id'], 'code' => $bk['code'], 'hold_expires_at' => $bk['hold_expires_at'], 'sessions' => count($rows)]];
                break;
            case 'order':
                $ids = array_slice(is_array($b['artwork_ids'] ?? null) ? array_values($b['artwork_ids']) : [], 0, 20);
                $a = is_array($b['shipping_address'] ?? null) ? $b['shipping_address'] : [];
                $address = ['country' => 'India'] + Address::clean($a);   // PIN code check; map location only with consent
                $address['email'] = $user['email'];
                if (empty($address['name']) || empty($address['line1']) || empty($address['city']) || empty($address['postcode'])) throw new HttpError(400, 'Please complete the shipping address');
                $o = Booking::createOrderHold($uid, $ids, $address);
                [$amount, $currency, $refId, $receipt] = [(int) $o['total_paise'], $o['currency'], $o['id'], $o['code']];
                $description = 'Artwork order ' . $o['code'];
                $result = ['order' => ['id' => $o['id'], 'code' => $o['code']]];
                break;
            case 'quote':
                $due = Booking::quoteAmountDue($uid, (string) ($b['quote_id'] ?? ''));
                $q = Db::one('SELECT number, currency FROM quotes WHERE id = ?', [$b['quote_id']]);
                [$amount, $part, $currency, $refId, $receipt] = [(int) $due['amount_paise'], $due['part'], $q['currency'], (string) $b['quote_id'], $q['number']];
                $description = 'Quotation ' . $q['number'] . ' — ' . $part;
                $result = ['quote' => ['id' => $refId, 'number' => $q['number'], 'part' => $part]];
                break;
            case 'course':
                $r = Booking::createCourseHold($uid, (string) ($b['course_id'] ?? ''), self::clean($b['name'] ?? null, 200) ?: (string) $user['email'], (string) $user['email'], self::clean($b['phone'] ?? null, 40));
                if ($r['status'] !== 'pending_payment') Http::send(['status' => $r['status'], 'free' => true, 'registration' => ['id' => $r['id'], 'code' => $r['code'], 'status' => $r['status']]]);
                [$amount, $refId, $receipt] = [(int) $r['amount_paise'], $r['id'], $r['code']];
                $description = 'Course registration ' . $r['code'];
                $result = ['registration' => ['id' => $r['id'], 'code' => $r['code']]];
                break;
            default:
                throw new HttpError(400, 'Unknown payment purpose');
        }
        if ($amount <= 0) throw new HttpError(400, 'Nothing to pay');

        try {
            $order = Razorpay::createOrder($amount, $currency, $receipt, ['purpose' => $purpose, 'ref_id' => $refId, 'user_id' => $uid]);
        } catch (\Throwable $e) {
            // Release the hold so the slot / artwork is not blocked by a gateway failure
            if ($purpose === 'booking') Db::run("UPDATE bookings SET status = 'expired' WHERE id = ? OR (group_id IS NOT NULL AND group_id = (SELECT g FROM (SELECT group_id AS g FROM bookings WHERE id = ?) x))", [$refId, $refId]);
            if ($purpose === 'order') {
                Db::run("UPDATE orders SET status = 'expired' WHERE id = ?", [$refId]);
                $ids = array_values(array_filter($b['artwork_ids'] ?? [], [Db::class, 'isUuid']));
                if ($ids) Db::run("UPDATE artworks SET availability = 'available', reserved_until = NULL WHERE id IN (" . implode(',', array_fill(0, count($ids), '?')) . ')', $ids);
            }
            throw $e;
        }
        Ctx::asService(fn() => Store::insert('payments', [
            'user_id' => $uid, 'purpose' => $purpose, 'ref_id' => $refId, 'part' => $part, 'amount_paise' => $amount, 'currency' => $currency, 'razorpay_order_id' => $order['id'],
        ]));
        Http::send($result + [
            'status' => 'awaiting_payment',
            'checkout' => [
                'key' => Razorpay::keyId(), 'order_id' => $order['id'], 'amount' => $amount, 'currency' => $currency, 'name' => 'CRDC', 'description' => $description,
                'prefill' => ['email' => $user['email'], 'name' => self::clean($b['name'] ?? null, 200), 'contact' => self::clean($b['phone'] ?? null, 40)],
            ],
        ]);
    }

    // ---------------------------------------------------- payments-verify --
    private static function paymentsVerify(): never
    {
        $user = Ctx::requireUser();
        $b = Http::json();
        $orderId = (string) ($b['razorpay_order_id'] ?? '');
        $paymentId = (string) ($b['razorpay_payment_id'] ?? '');
        $signature = (string) ($b['razorpay_signature'] ?? '');
        if ($orderId === '' || $paymentId === '' || $signature === '') throw new HttpError(400, 'Incomplete payment response');
        $p = Db::find('payments', 'razorpay_order_id', $orderId);
        if (!$p || $p['user_id'] !== $user['id']) throw new HttpError(404, 'Payment not found');
        if (!Razorpay::verifyCheckoutSignature($orderId, $paymentId, $signature)) {
            Db::run("UPDATE payments SET status = 'failed', raw = ? WHERE id = ? AND status = 'created'", [json_encode(['reason' => 'bad_signature', 'paymentId' => $paymentId]), $p['id']]);
            throw new HttpError(400, 'Payment could not be verified. If money was deducted, it will be refunded automatically by the bank or by CRDC.');
        }
        $rp = Razorpay::fetchPayment($paymentId);
        if (($rp['order_id'] ?? '') !== $orderId || (int) ($rp['amount'] ?? -1) !== (int) $p['amount_paise'] || ($rp['currency'] ?? '') !== $p['currency']) {
            throw new HttpError(400, 'Payment details do not match this order');
        }
        if (($rp['status'] ?? '') === 'authorized') $rp = Razorpay::capturePayment($paymentId, (int) $p['amount_paise'], $p['currency']);
        if (($rp['status'] ?? '') !== 'captured') {
            Http::send(['status' => 'pending', 'message' => 'Your payment is still being processed by the bank. You will receive an email as soon as it is confirmed.'], 202);
        }
        Payments::finalize($orderId, $paymentId, $rp['method'] ?? null);
        Db::run('UPDATE payments SET raw = ? WHERE id = ?', [json_encode($rp, JSON_UNESCAPED_UNICODE), $p['id']]);
        Http::send(Payments::afterPayment($p['id']));
    }

    // --------------------------------------------------- razorpay-webhook --
    private static function webhook(): never
    {
        if (Http::method() !== 'POST') Http::send('Method not allowed', 405, ['Content-Type' => 'text/plain']);
        $raw = Http::rawBody();
        if (!Razorpay::verifyWebhookSignature($raw, Http::header('X-Razorpay-Signature'))) Http::send('Invalid signature', 401, ['Content-Type' => 'text/plain']);
        $event = json_decode($raw, true) ?: [];
        $pay = $event['payload']['payment']['entity'] ?? null;
        $type = $event['event'] ?? '';
        try {
            if (in_array($type, ['payment.captured', 'order.paid'], true) && !empty($pay['order_id'])) {
                $p = Db::find('payments', 'razorpay_order_id', $pay['order_id']);
                if (!$p) Http::send('Unknown order', 200, ['Content-Type' => 'text/plain']);
                if ((int) ($pay['amount'] ?? -1) !== (int) $p['amount_paise']) {
                    error_log('[crdc] webhook amount mismatch ' . $pay['order_id']);
                    Http::send('Amount mismatch', 200, ['Content-Type' => 'text/plain']);
                }
                Payments::finalize($pay['order_id'], (string) $pay['id'], $pay['method'] ?? null);
                Payments::afterPayment($p['id']);
            } elseif ($type === 'payment.failed' && !empty($pay['order_id'])) {
                Db::run("UPDATE payments SET status = 'failed', raw = ? WHERE razorpay_order_id = ? AND status = 'created'", [json_encode($pay, JSON_UNESCAPED_UNICODE), $pay['order_id']]);
            } elseif ($type === 'refund.processed' && !empty($event['payload']['refund']['entity']['payment_id'])) {
                Db::run("UPDATE payments SET status = 'refunded' WHERE razorpay_payment_id = ?", [$event['payload']['refund']['entity']['payment_id']]);
            }
        } catch (Response $r) {
            throw $r;
        } catch (\Throwable $e) {
            error_log('[crdc] webhook error: ' . $e->getMessage());
            Http::send('error', 500, ['Content-Type' => 'text/plain']);   // Razorpay retries on 5xx
        }
        Http::send('ok', 200, ['Content-Type' => 'text/plain']);
    }

    // -------------------------------------------------------- admin-refund --
    /** Refunds move money: the administrator only. */
    private static function adminRefund(): never
    {
        $user = Ctx::requireUser();
        if (!Ctx::isAdmin()) throw new HttpError(403, 'Only the administrator can issue refunds');   // before any lookup: says nothing about which payments exist
        $b = Http::json();
        $p = Db::isUuid($b['payment_id'] ?? null) ? Db::find('payments', 'id', $b['payment_id']) : null;
        if (!$p) throw new HttpError(404, 'Payment not found');
        if (!in_array($p['status'], ['paid', 'refund_pending'], true)) throw new HttpError(400, 'Only paid payments can be refunded');
        $amount = !empty($b['amount_paise']) ? min((int) $b['amount_paise'], (int) $p['amount_paise']) : null;
        // Cash is returned by hand: the refund is recorded here, nothing goes through Razorpay.
        if ($p['method'] !== 'cash') Razorpay::refundPayment((string) $p['razorpay_payment_id'], $amount);
        Db::run("UPDATE payments SET status = 'refunded' WHERE id = ?", [$p['id']]);
        if ($p['purpose'] === 'booking') {
            $bk = Db::find('bookings', 'id', $p['ref_id']);
            if ($bk && $bk['kind'] === 'custom') {
                // Custom bookings can be paid in parts: what is left after this refund decides the status.
                $left = max(0, (int) $bk['paid_paise'] - ($amount ?? (int) $p['amount_paise']));
                Db::run('UPDATE bookings SET paid_paise = ?, payment_status = ?, status = ? WHERE id = ?', [$left, $left > 0 ? 'partially_paid' : 'refunded',
                    $left > 0 ? $bk['status'] : 'refunded', $bk['id']]);
            } else {
                Db::run("UPDATE bookings SET payment_status = 'refunded' WHERE id = ?", [$p['ref_id']]);
            }
        }
        if ($p['purpose'] === 'order') Db::run("UPDATE orders SET status = 'refunded' WHERE id = ?", [$p['ref_id']]);
        Payments::audit($user['id'], 'payment.refund', $p['purpose'], $p['ref_id'], ['amount' => $amount ?? $p['amount_paise']]);
        if ($p['purpose'] === 'link') Db::run("UPDATE payment_links SET approval = IF(approval = 'awaiting', 'rejected', approval) WHERE id = ?", [$p['ref_id']]);
        $email = $p['user_id'] ? Db::value('SELECT email FROM profiles WHERE id = ?', [$p['user_id']]) : null;
        if (!$email && $p['purpose'] === 'link') $email = Db::value('SELECT customer_email FROM payment_links WHERE id = ?', [$p['ref_id']]);
        Mail::about('payment.refund', 'payments', $p['id']);
        if ($email) Mail::send((string) $email, 'Your refund has been issued', '<p>A refund of <strong>' . Mail::rupees($amount ?? (int) $p['amount_paise'])
            . '</strong> has been issued to your original payment method. Banks usually take 5–7 working days to show it.</p>');
        Http::send(['status' => 'refunded']);
    }

    // ------------------------------------------------------ booking-cancel --
    private static function bookingCancel(): never
    {
        Ctx::requireUser();
        $body = Http::json();
        $b = Booking::cancel((string) ($body['booking_id'] ?? ''), mb_substr((string) ($body['reason'] ?? ''), 0, 1000));
        $refund = 'none';
        if ($b['payment_status'] === 'refund_pending') {
            $auto = (bool) Db::value('SELECT auto_refund FROM booking_settings WHERE id = 1');
            $p = Db::one("SELECT * FROM payments WHERE purpose = 'booking' AND ref_id = ? AND status = 'paid' LIMIT 1", [$b['id']]);
            if ($auto && $p) {
                Razorpay::refundPayment((string) $p['razorpay_payment_id']);
                Db::run("UPDATE payments SET status = 'refunded' WHERE id = ?", [$p['id']]);
                Db::run("UPDATE bookings SET payment_status = 'refunded' WHERE id = ?", [$b['id']]);
                $refund = 'refunded';
            } else {
                $refund = 'pending';
            }
        }
        Mail::send($b['customer_email'], 'Booking ' . $b['code'] . ' cancelled', '<p>Dear ' . Mail::esc($b['customer_name']) . ',</p><p>Your booking has been cancelled.</p>'
            . Mail::rows([['Booking', $b['code']], ['Service', $b['service_title']], ['Was scheduled', Mail::istTime($b['starts_at'])],
                ['Refund', $refund === 'refunded' ? Mail::rupees((int) $b['amount_paise']) . ' refunded to your original payment method' : ($refund === 'pending' ? 'Your refund will be processed by CRDC within 5–7 working days' : 'No payment was taken')]]));
        if (Mail::adminEmail()) Mail::send(Mail::adminEmail(), 'Booking cancelled ' . $b['code'], Mail::rows([['Client', $b['customer_email']], ['When', Mail::istTime($b['starts_at'])], ['Reason', $b['cancel_reason']], ['Refund', $refund]]));
        Http::send(['booking' => ['id' => $b['id'], 'code' => $b['code'], 'status' => $b['status']], 'refund' => $refund]);
    }

    // -------------------------------------------------------------- notify --
    private static function notify(): never
    {
        $b = Http::json();
        $type = (string) ($b['type'] ?? '');
        $id = Db::isUuid($b['id'] ?? null) ? (string) $b['id'] : '';
        $need = function (string ...$perms) { Ctx::requireUser(); foreach ($perms as $p) if (Ctx::can($p)) return; throw new HttpError(403, 'You do not have permission for this action'); };
        $R = fn($v, $c = 'INR') => Mail::rupees((int) $v, $c);
        $admin = Mail::adminEmail();

        Ctx::asService(function () use ($type, $id, $need, $R, $admin) {
            switch ($type) {
                case 'request':
                    Mail::about('request', 'requests', $id);   // anyone; only once, and only for a fresh submission
                    $r = $id ? Db::find('requests', 'id', $id) : null;
                    if (!$r) throw new HttpError(404, 'Not found');
                    if (!empty($r['data']['notified']) || time() - strtotime($r['created_at']) > 15 * 60) Http::send(['skipped' => true]);
                    $data = is_array($r['data']) ? $r['data'] : [];
                    Db::run('UPDATE requests SET data = ? WHERE id = ?', [json_encode(['notified' => true] + $data, JSON_UNESCAPED_UNICODE), $r['id']]);
                    $label = self::KIND_LABEL[$r['kind']] ?? 'request';
                    Mail::send($r['email'], "We received your $label — {$r['code']}", '<p>Dear ' . Mail::esc($r['name']) . ",</p><p>Thank you for writing to CRDC. Your $label has been received and will be reviewed carefully. We usually reply within a few working days.</p>"
                        . Mail::rows([['Reference', $r['code']], ['Subject', $r['subject']]]) . '<p>To follow its progress and receive quotations, create an account or sign in with this email address.</p>'
                        . Mail::button(Mail::siteUrl('customer/login.html'), 'Your CRDC account'));
                    if ($admin) {
                        $detail = [];
                        foreach ($data as $k => $v) if ($k !== 'notified') $detail[] = [str_replace('_', ' ', (string) $k), is_array($v) ? implode(', ', array_map('strval', array_filter($v, 'is_scalar'))) : (string) $v];
                        Mail::send($admin, "New $label: {$r['code']}", Mail::rows(array_merge([['From', "{$r['name']} <{$r['email']}> " . ($r['phone'] ?? '')], ['Subject', $r['subject']]], $detail,
                            [['Attachments', (string) count((array) $r['attachments'])]])) . Mail::button(Mail::siteUrl('admin/requests.html'), 'Open in dashboard'));
                    }
                    break;
                case 'quote':
                    Mail::about('quote', 'quotes', $id);
                    Ctx::$service = false; $need('requests.quote_approve'); Ctx::$service = true;
                    $q = $id ? Db::find('quotes', 'id', $id) : null;
                    if (!$q) throw new HttpError(404, 'Not found');
                    $r = Db::find('requests', 'id', $q['request_id']);
                    if ($q['status'] === 'draft') $q = Store::update('quotes', $q['id'], ['status' => 'sent']);
                    $items = array_map(fn($i) => [$i['label'] ?? '', $R($i['amount_paise'] ?? 0, $q['currency'])], (array) $q['items']);
                    Mail::send($r['email'], 'Your quotation from CRDC — ' . $q['number'], '<p>Dear ' . Mail::esc($r['name']) . ',</p>' . ($q['message'] ? '<p>' . Mail::esc($q['message']) . '</p>' : '')
                        . Mail::rows(array_merge([['Quotation', $q['number']], ['For', $r['code']]], $items, [['Discount', $q['discount_paise'] ? $R($q['discount_paise'], $q['currency']) : ''],
                            ['Total', $R($q['total_paise'], $q['currency'])], ['Deposit to begin', $q['deposit_paise'] ? $R($q['deposit_paise'], $q['currency']) : 'Full payment'], ['Valid until', $q['valid_until']]]))
                        . '<p>Sign in with this email address to review and accept the quotation. The payment details will then appear in your account.</p>' . Mail::button(Mail::siteUrl('customer/requests.html'), 'Review & accept'));
                    if ($q['user_id']) Hooks::notify($q['user_id'], 'New quotation', $q['number'] . ' · ' . $R($q['total_paise'], $q['currency']), 'customer/requests.html');
                    break;
                case 'booking_update':
                    Mail::about('booking.update', 'bookings', $id);
                    Ctx::$service = false; $need('bookings.edit', 'bookings.approve', 'bookings.cancel'); Ctx::$service = true;
                    $bk = $id ? Db::find('bookings', 'id', $id) : null;
                    if (!$bk) throw new HttpError(404, 'Not found');
                    $msg = match ($bk['status']) {
                        'confirmed' => 'Your session is confirmed.', 'rejected' => 'Unfortunately CRDC cannot take this session. Your payment will be refunded in full.',
                        'completed' => 'Thank you for your session with CRDC.', default => 'Your booking status is now: ' . preg_replace('/_/', ' ', $bk['status'], 1) . '.',
                    };
                    Mail::send($bk['customer_email'], 'Booking ' . $bk['code'] . ' — update', '<p>Dear ' . Mail::esc($bk['customer_name']) . '</p><p>' . $msg . '</p>'
                        . Mail::rows([['Service', $bk['service_title']], ['When (IST)', Mail::istTime($bk['starts_at'])], ['Meeting link', $bk['meeting_link']]]) . Mail::button(Mail::siteUrl('customer/bookings.html'), 'View booking'));
                    Hooks::notify($bk['user_id'], 'Booking update', $bk['code'] . ': ' . $bk['status'], 'customer/bookings.html');
                    break;
                case 'booking_rescheduled':
                    Mail::about('booking.rescheduled', 'bookings', $id);
                    Ctx::$service = false; $user = Ctx::requireUser(); $staff = Ctx::can('bookings.reschedule'); Ctx::$service = true;
                    $bk = $id ? Db::find('bookings', 'id', $id) : null;
                    if (!$bk || ($bk['user_id'] !== $user['id'] && !$staff) || !$bk['rescheduled_from']) throw new HttpError(404, 'Not found');
                    Mail::send($bk['customer_email'], 'Booking ' . $bk['code'] . ' rescheduled', Mail::rows([['Service', $bk['service_title']], ['New time (IST)', Mail::istTime($bk['starts_at'])], ['Previous time', Mail::istTime($bk['rescheduled_from'])]]));
                    if ($admin) Mail::send($admin, 'Rescheduled ' . $bk['code'], Mail::rows([['Client', $bk['customer_email']], ['New time', Mail::istTime($bk['starts_at'])], ['Previous', Mail::istTime($bk['rescheduled_from'])]]));
                    break;
                case 'order_update':
                    Mail::about('order.update', 'orders', $id);
                    Ctx::$service = false; $need('orders.process', 'orders.status', 'orders.delivery', 'orders.cancel'); Ctx::$service = true;
                    $o = $id ? Db::find('orders', 'id', $id) : null;
                    if (!$o) throw new HttpError(404, 'Not found');
                    $email = Db::value('SELECT email FROM profiles WHERE id = ?', [$o['user_id']]);
                    $t = is_array($o['tracking']) ? $o['tracking'] : [];
                    if ($email) Mail::send((string) $email, 'Order ' . $o['code'] . ' — ' . $o['status'], Mail::rows([['Order', $o['code']], ['Status', $o['status']], ['Carrier', $t['carrier'] ?? null],
                        ['Tracking number', $t['number'] ?? null], ['Tracking link', $t['url'] ?? null]]) . Mail::button(Mail::siteUrl('customer/orders.html'), 'Track order'));
                    Hooks::notify($o['user_id'], 'Order update', $o['code'] . ': ' . $o['status'], 'customer/orders.html');
                    break;
                default:
                    throw new HttpError(400, 'Unknown notification type');
            }
        });
        Http::send(['ok' => true]);
    }

    // --------------------------------------------------------- submit-form --
    private static function submitForm(array $cfg): never
    {
        $b = Http::json();
        // forms_captcha => false only on a test site without a Turnstile key
        if (($cfg['forms_captcha'] ?? true) && !Turnstile::verify($cfg, (string) ($b['captcha_token'] ?? ''))) {
            if (($b['captcha_token'] ?? '') === '') throw new HttpError(400, 'Please complete the security check.', 'captcha_required');
            Activity::log(['action' => 'form.captcha_failed', 'section' => 'requests', 'entity' => 'submit-form', 'outcome' => 'denied',
                'detail' => ['type' => (string) ($b['type'] ?? ''), 'kind' => (string) ($b['kind'] ?? ''), 'cloudflare' => Turnstile::$lastErrors]]);
            throw new HttpError(403, Turnstile::message(), 'captcha_failed');
        }
        $type = (string) ($b['type'] ?? '');
        if ($type === 'newsletter') {
            $email = self::text($b['email'] ?? null, 320);
            if (!$email) throw new HttpError(400, 'Please enter your email address.');
            try {
                Ctx::asService(fn() => Store::insert('newsletter_subscribers', ['email' => $email, 'source' => self::text($b['source'] ?? null, 60)]));
            } catch (HttpError $e) {
                if ($e->errCode !== '23505') throw $e;   // already subscribed is fine
            }
            Http::send(['ok' => true]);
        }
        if ($type === 'request') {
            if (!in_array($b['kind'] ?? null, self::KINDS, true)) throw new HttpError(400, 'Unknown form');
            $user = Ctx::$user;
            $folder = $user ? $user['id'] : 'anon';
            $att = [];
            foreach (array_slice(is_array($b['attachments'] ?? null) ? $b['attachments'] : [], 0, 10) as $a) {
                if (!is_array($a) || !is_string($a['path'] ?? null) || !str_starts_with($a['path'], $folder . '/') || str_contains($a['path'], '..')) continue;
                $att[] = ['path' => $a['path'], 'name' => self::text($a['name'] ?? null, 200), 'size' => (int) ($a['size'] ?? 0), 'type' => self::text($a['type'] ?? null, 100)];
            }
            $data = is_array($b['data'] ?? null) && !array_is_list($b['data']) ? $b['data'] : new \stdClass();
            $id = Db::uuid();
            Ctx::asService(fn() => Store::insert('requests', [
                'id' => $id, 'kind' => $b['kind'], 'user_id' => $user['id'] ?? null, 'name' => self::text($b['name'] ?? null, 200), 'email' => self::text($b['email'] ?? null, 320),
                'phone' => self::text($b['phone'] ?? null, 40), 'subject' => self::text($b['subject'] ?? null, 300), 'data' => $data, 'attachments' => $att,
            ]));
            Http::send(['id' => $id]);
        }
        throw new HttpError(400, 'Unknown submission type');
    }
}
