<?php
// FILE #1049 · API: private payment links for quotations, commissions, materials and other services · see docs/FILE-MAP.md
declare(strict_types=1);

namespace Crdc;

/**
 * Payment links (master plan section 5). Staff prepare a link with the client's details, a description and
 * the amount, or one for the part of a quotation that is due. The client gets a private address by email
 * (pages/pay/pay.html#t=<token>), pays through Razorpay Checkout, and the payment counts only after the
 * server has verified it (signature and a fetch from Razorpay here, or the signed webhook). The client is
 * then emailed a confirmation and the invoice, the administrator is told, and the request waits for
 * administrative approval.
 *
 *   functions/v1/paylinks  (staff)   list, get, create, quote_link, send, extend, cancel, decide
 *   functions/v1/pay-link  (public)  view, pay, verify   — by token
 *
 * Links are pending, paid, expired or cancelled. Custom bookings keep their own links (CustomBooking.php);
 * the admin tracker lists both.
 */
final class PayLinks
{
    public const KINDS = ['consultancy' => 'Custom consultancy', 'teaching' => 'Teaching', 'commission' => 'Artwork commission',
        'material' => 'Custom material order', 'quote' => 'Quotation', 'other' => 'Other service'];
    private static array $cfg = [];

    public static function init(array $cfg): void
    {
        self::$cfg = $cfg;
    }

    private static function bad(string $msg, int $status = 400): never
    {
        throw new HttpError($status, $msg, 'P0001');
    }

    private static function need(string $perm): void
    {
        if (!Ctx::isAdmin() && !Ctx::can($perm)) self::bad('You do not have permission to do this', 403);
    }

    // ------------------------------------------------------------ tokens --
    private static function key(): string
    {
        $s = (string) (self::$cfg['jwt_secret'] ?? '');
        if (strlen($s) < 32) throw new HttpError(500, 'Server is not configured');
        return hash('sha256', 'crdc-pay-link|' . $s, true);
    }

    private static function encrypt(string $token): string
    {
        $iv = random_bytes(12);
        $tag = '';
        $ct = openssl_encrypt($token, 'aes-256-gcm', self::key(), OPENSSL_RAW_DATA, $iv, $tag);
        return base64_encode($iv . $tag . $ct);
    }

    private static function decrypt(?string $enc): ?string
    {
        $raw = $enc ? base64_decode($enc, true) : false;
        if ($raw === false || strlen($raw) < 29) return null;
        $pt = openssl_decrypt(substr($raw, 28), 'aes-256-gcm', self::key(), OPENSSL_RAW_DATA, substr($raw, 0, 12), substr($raw, 12, 16));
        return $pt === false ? null : $pt;
    }

    public static function url(array $l): ?string
    {
        $t = self::decrypt($l['token_enc'] ?? null);
        return $t ? Mail::siteUrl('pages/pay/pay.html#t=' . $t) : null;
    }

    // ------------------------------------------------------------- staff --
    public static function staff(): never
    {
        Ctx::requireUser();
        if (!Ctx::isStaff()) self::bad('Not allowed', 403);
        $b = Http::json();
        $id = (string) ($b['id'] ?? '');
        Http::send(match ((string) ($b['action'] ?? 'list')) {
            'list' => self::list($b),
            'get' => self::get($id),
            'create' => self::create($b),
            'quote_link' => self::quoteLink((string) ($b['quote_id'] ?? ''), (string) ($b['message'] ?? ''), filter_var($b['send'] ?? true, FILTER_VALIDATE_BOOLEAN)),
            'send' => self::send($id, (string) ($b['message'] ?? '')),
            'extend' => self::extend($id, (string) ($b['expires_at'] ?? '')),
            'cancel' => self::cancel($id),
            'decide' => self::decide($id, (string) ($b['decision'] ?? ''), (string) ($b['note'] ?? '')),
            default => self::bad('Unknown action'),
        });
    }

    private static function load(string $id, bool $lock = false): array
    {
        $l = Db::isUuid($id) ? Db::find('payment_links', 'id', $id, $lock) : null;
        if (!$l) self::bad('Payment link not found', 404);
        return $l;
    }

    /** What staff see. The address is shown only to those who may send it. */
    private static function staffView(array $l): array
    {
        $p = $l['payment_id'] ? Db::one('SELECT razorpay_payment_id, method, status, paid_at FROM payments WHERE id = ?', [$l['payment_id']]) : null;
        $inv = $l['payment_id'] ? Db::one('SELECT id, number FROM invoices WHERE payment_id = ?', [$l['payment_id']]) : null;
        $q = $l['quote_id'] ? Db::one('SELECT q.number, r.code AS request_code, r.id AS request_id FROM quotes q JOIN requests r ON r.id = q.request_id WHERE q.id = ?', [$l['quote_id']]) : null;
        return [
            'id' => $l['id'], 'code' => $l['code'], 'source' => 'link', 'kind' => $l['kind'], 'kind_label' => self::KINDS[$l['kind']] ?? $l['kind'],
            'title' => $l['title'], 'description' => $l['description'], 'part' => $l['part'],
            'customer_name' => $l['customer_name'], 'customer_email' => $l['customer_email'], 'customer_phone' => $l['customer_phone'], 'has_account' => (bool) $l['user_id'],
            'amount_paise' => (int) $l['amount_paise'], 'currency' => $l['currency'], 'status' => self::liveStatus($l), 'approval' => $l['approval'], 'approval_note' => $l['approval_note'],
            'created_at' => $l['created_at'], 'expires_at' => $l['expires_at'], 'sent_at' => $l['sent_at'], 'viewed_at' => $l['viewed_at'],
            'paid_at' => $l['paid_at'], 'cancelled_at' => $l['cancelled_at'], 'decided_at' => $l['decided_at'],
            'payment' => $p ? ['id' => $l['payment_id'], 'reference' => $p['razorpay_payment_id'], 'method' => $p['method'], 'status' => $p['status']] : null,
            'invoice' => $inv, 'quote' => $q,
            'link' => (Ctx::isAdmin() || Ctx::can('paylinks.send')) && $l['status'] === 'pending' ? self::url($l) : null,
            'online' => self::onlineAllowed($l),
        ];
    }

    /**
     * The Razorpay account's scope decides what may be paid online (config online_payment_purposes, as for
     * payments-create): quotation links need 'quote'; consultancy and teaching links go with 'booking'
     * (educational consultancy, like bookings and custom bookings); commissions, materials and other services need 'link'.
     */
    public static function onlineAllowed(array $l): bool
    {
        if ((string) (self::$cfg['razorpay']['key_id'] ?? '') === '') return false;
        $allowed = self::$cfg['online_payment_purposes'] ?? ['booking', 'course'];
        if ($l['quote_id']) return in_array('quote', $allowed, true);
        if (in_array($l['kind'], ['consultancy', 'teaching'], true) && in_array('booking', $allowed, true)) return true;
        return in_array('link', $allowed, true);
    }

    private static function liveStatus(array $l): string
    {
        return $l['status'] === 'pending' && $l['expires_at'] && strtotime((string) $l['expires_at']) <= time() ? 'expired' : $l['status'];
    }

    /** Payment links, and the custom bookings' own client links, in one list. */
    private static function list(array $b): array
    {
        self::need('paylinks.view');
        $rows = array_map([self::class, 'staffView'], array_map(fn($r) => Db::out('payment_links', $r), Db::all('SELECT * FROM payment_links ORDER BY created_at DESC LIMIT 500')));
        if (Ctx::isAdmin() || Ctx::can('bookings.custom') || Ctx::can('bookings.view')) {
            foreach (Db::all("SELECT id, code, title, customer_name, customer_email, amount_paise, paid_paise, currency, status, payment_status, link_created_at, link_sent_at, link_viewed_at, link_expires_at, confirmed_at, created_at
                              FROM bookings WHERE kind = 'custom' AND link_token_hash IS NOT NULL ORDER BY created_at DESC LIMIT 300") as $r) {
                $st = match (true) {
                    in_array($r['status'], ['cancelled', 'refunded'], true) => 'cancelled',
                    $r['status'] === 'expired' => 'expired',
                    in_array($r['status'], ['confirmed', 'completed'], true) || (int) $r['paid_paise'] >= (int) $r['amount_paise'] && (int) $r['amount_paise'] > 0 => 'paid',
                    default => ($r['link_expires_at'] && strtotime((string) $r['link_expires_at'] . ' UTC') <= time() ? 'expired' : 'pending'),
                };
                $rows[] = ['id' => $r['id'], 'code' => $r['code'], 'source' => 'custom_booking', 'kind' => 'custom_booking', 'kind_label' => 'Custom booking', 'title' => $r['title'],
                    'customer_name' => $r['customer_name'], 'customer_email' => $r['customer_email'], 'amount_paise' => (int) $r['amount_paise'], 'paid_paise' => (int) $r['paid_paise'],
                    'currency' => $r['currency'], 'status' => $st, 'booking_status' => $r['status'], 'approval' => null,
                    'created_at' => Db::isoOut((string) ($r['link_created_at'] ?? $r['created_at'])), 'sent_at' => $r['link_sent_at'] ? Db::isoOut((string) $r['link_sent_at']) : null,
                    'paid_at' => $r['confirmed_at'] ? Db::isoOut((string) $r['confirmed_at']) : null, 'expires_at' => $r['link_expires_at'] ? Db::isoOut((string) $r['link_expires_at']) : null];
            }
        }
        usort($rows, fn($a, $z) => strcmp((string) $z['created_at'], (string) $a['created_at']));
        $want = (string) ($b['status'] ?? '');
        $counts = array_count_values(array_column($rows, 'status'));
        $awaiting = count(array_filter($rows, fn($r) => ($r['approval'] ?? null) === 'awaiting'));
        if ($want === 'awaiting') $rows = array_values(array_filter($rows, fn($r) => ($r['approval'] ?? null) === 'awaiting'));
        elseif ($want !== '') $rows = array_values(array_filter($rows, fn($r) => $r['status'] === $want));
        return ['links' => $rows, 'counts' => $counts + ['awaiting' => $awaiting], 'kinds' => self::KINDS,
            'can' => ['create' => Ctx::isAdmin() || Ctx::can('paylinks.create'), 'send' => Ctx::isAdmin() || Ctx::can('paylinks.send'),
                'approve' => Ctx::isAdmin() || Ctx::can('paylinks.approve'), 'refund' => Ctx::isAdmin()]];
    }

    private static function get(string $id): array
    {
        self::need('paylinks.view');
        return ['link' => self::staffView(self::load($id))];
    }

    private static function text(mixed $v, int $max): ?string
    {
        $t = mb_substr(trim(is_scalar($v) ? (string) $v : ''), 0, $max);
        return $t === '' ? null : $t;
    }

    private static function expiry(mixed $v): string
    {
        $v = is_string($v) ? trim($v) : '';
        $t = $v !== '' ? strtotime($v . (preg_match('/^\d{4}-\d{2}-\d{2}$/', $v) ? ' 23:59:59 Asia/Kolkata' : '')) : time() + 14 * 86400;
        if ($t === false) self::bad('Choose a valid expiry date');
        if ($t <= time()) self::bad('The expiry date must be in the future');
        if ($t > time() + 180 * 86400) self::bad('A link can stay open for at most 180 days');
        return gmdate('Y-m-d H:i:s', $t);
    }

    private static function insert(array $row): array
    {
        $token = rtrim(strtr(base64_encode(random_bytes(32)), '+/', '-_'), '=');
        $email = strtolower((string) $row['customer_email']);
        $uid = Accounts::verifiedCustomer($email);   // otherwise linked when they verify the address (Accounts::claim)
        $row = Hooks::beforeInsert('payment_links', $row + ['id' => Db::uuid(), 'token_hash' => hash('sha256', $token), 'token_enc' => self::encrypt($token),
            'user_id' => $row['user_id'] ?? ($uid ?: null), 'status' => 'pending', 'created_by' => Ctx::uid()]);
        Db::run('INSERT INTO payment_links (id, code, kind, quote_id, part, user_id, customer_name, customer_email, customer_phone, title, description, amount_paise, currency, token_hash, token_enc, status, expires_at, created_by, bill_id, tax_treatment, hsn, gst_rate)
                 VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)',
            [$row['id'], $row['code'], $row['kind'], $row['quote_id'] ?? null, $row['part'] ?? null, $row['user_id'], $row['customer_name'], $email, $row['customer_phone'] ?? null,
                $row['title'], $row['description'] ?? null, $row['amount_paise'], $row['currency'], $row['token_hash'], $row['token_enc'], 'pending', $row['expires_at'], $row['created_by'],
                $row['bill_id'] ?? null, $row['tax_treatment'] ?? null, $row['hsn'] ?? null, $row['gst_rate'] ?? null]);
        $l = Db::find('payment_links', 'id', $row['id']);
        Activity::log(['action' => 'paylink.create', 'section' => 'paylinks', 'entity' => 'payment_links', 'entity_id' => $l['id'],
            'detail' => ['code' => $l['code'], 'kind' => $l['kind'], 'amount' => $l['amount_paise'], 'to' => $email]]);
        return $l;
    }

    private static function create(array $b): array
    {
        self::need('paylinks.create');
        $kind = (string) ($b['kind'] ?? 'other');
        if (!isset(self::KINDS[$kind]) || $kind === 'quote') self::bad('Choose what the payment is for');
        $email = self::text($b['customer_email'] ?? '', 255);
        if (!$email || !filter_var($email, FILTER_VALIDATE_EMAIL)) self::bad('Enter the client’s email address');
        $amount = filter_var($b['amount_paise'] ?? null, FILTER_VALIDATE_INT);
        if ($amount === false || $amount < 100) self::bad('Enter an amount of at least ₹1');
        if ($amount > 100000000) self::bad('The amount is too large for one payment link');
        $currency = strtoupper((string) ($b['currency'] ?? 'INR'));
        if (!in_array($currency, CustomBooking::CURRENCIES, true)) self::bad('Choose a supported currency');
        // GST treatment for the invoice made after payment: set by someone who may approve tax details.
        $tax = [null, null, null];
        if (trim((string) ($b['tax_treatment'] ?? '')) !== '') {
            if (!Tax::canTax()) self::bad('Only an administrator who approves tax details can set GST on a payment link', 403);
            $tax = Tax::config($b['tax_treatment'], $b['hsn'] ?? null, $b['gst_rate'] ?? null, 'GST');
        }
        $l = Db::tx(fn() => self::insert([
            'tax_treatment' => $tax[0], 'hsn' => $tax[1], 'gst_rate' => $tax[2],
            'kind' => $kind, 'customer_name' => self::text($b['customer_name'] ?? '', 200) ?? self::bad('Enter the client’s name'), 'customer_email' => $email,
            'customer_phone' => self::text($b['customer_phone'] ?? '', 50), 'title' => self::text($b['title'] ?? '', 300) ?? self::bad('Describe what the payment is for'),
            'description' => self::text($b['description'] ?? '', 4000), 'amount_paise' => $amount, 'currency' => $currency, 'expires_at' => self::expiry($b['expires_at'] ?? ''),
        ]));
        $out = ['link' => self::staffView($l)];
        if (filter_var($b['send'] ?? false, FILTER_VALIDATE_BOOLEAN)) $out = self::send($l['id'], (string) ($b['message'] ?? ''));
        return $out;
    }

    /** A link for what is due now on a quotation (advance, balance or full), sent to the client of the request. */
    private static function quoteLink(string $quoteId, string $message, bool $send): array
    {
        self::need('paylinks.create');
        if (!Ctx::isAdmin() && !Ctx::can('requests.quote_approve')) self::bad('Requesting payment on a quotation needs “Approve quotes”', 403);
        $l = Db::tx(function () use ($quoteId) {
            $q = Db::isUuid($quoteId) ? Db::one('SELECT * FROM quotes WHERE id = ? FOR UPDATE', [$quoteId]) : null;
            if (!$q) self::bad('Quotation not found', 404);
            if ($q['status'] === 'draft') self::bad('Send the quotation to the client before asking for payment');
            $due = Booking::quoteDue(Db::out('quotes', $q));
            $old = Db::one("SELECT * FROM payment_links WHERE quote_id = ? AND part = ? AND status = 'pending' AND (expires_at IS NULL OR expires_at > UTC_TIMESTAMP(6))", [$q['id'], $due['part']]);
            if ($old && (int) $old['amount_paise'] === (int) $due['amount_paise']) return Db::out('payment_links', $old);   // the same request: the same link
            if ($old) Db::run("UPDATE payment_links SET status = 'cancelled', cancelled_at = UTC_TIMESTAMP(6) WHERE id = ?", [$old['id']]);
            $r = Db::one('SELECT kind, name, email, phone, user_id FROM requests WHERE id = ?', [$q['request_id']]);
            $part = ['deposit' => 'advance', 'balance' => 'balance', 'full' => 'payment'][$due['part']];
            $l = self::insert([
                'kind' => 'quote', 'quote_id' => $q['id'], 'part' => $due['part'], 'user_id' => $q['user_id'] ?? $r['user_id'] ?? null,
                'customer_name' => $r['name'] ?? 'Client', 'customer_email' => $r['email'] ?? '', 'customer_phone' => $r['phone'] ?? null,
                'title' => 'Quotation ' . $q['number'] . ' — ' . $part . ($q['title'] ? ' · ' . $q['title'] : ''), 'description' => $q['message'],
                'amount_paise' => (int) $due['amount_paise'], 'currency' => $q['currency'],
                'expires_at' => self::expiry($q['valid_until'] && $q['valid_until'] >= gmdate('Y-m-d') ? $q['valid_until'] : ''),
            ]);
            // The client's account shows the request for payment as before (quotes.payment_link).
            Ctx::asService(fn() => Store::update('quotes', $q['id'], ['payment_link' => self::url($l), 'payment_part' => $due['part'] === 'deposit' ? 'advance' : $due['part'], 'payment_requested_at' => Db::isoOut(Db::now())]));
            return $l;
        });
        return $send ? self::send($l['id'], $message) : ['link' => self::staffView($l)];
    }

    private static function send(string $id, string $message): array
    {
        self::need('paylinks.send');
        $l = self::load($id);
        if (self::liveStatus($l) !== 'pending') self::bad('Only a pending link can be sent');
        $url = self::url($l);
        Mail::about('paylink.sent', 'payment_links', $l['id']);
        $ok = Mail::send($l['customer_email'], 'Payment request from CRDC — ' . $l['title'], '<p>Dear ' . Mail::esc($l['customer_name']) . ',</p>'
            . ($message !== '' ? '<p>' . nl2br(Mail::esc(mb_substr($message, 0, 2000))) . '</p>' : '<p>Please use the secure link below to pay CRDC.</p>')
            . Mail::rows([['For', $l['title']], ['Reference', $l['code']], ['Amount', Mail::rupees((int) $l['amount_paise'], $l['currency'])], ['Pay by', $l['expires_at'] ? Mail::istTime($l['expires_at']) . ' IST' : '']])
            . ($l['description'] ? '<p>' . nl2br(Mail::esc($l['description'])) . '</p>' : '')
            . Mail::button((string) $url, 'Review and pay securely')
            . '<p style="font-size:13px;color:#6b6457">Payments are processed by Razorpay. This link is private to you; please do not share it. After payment you receive a confirmation and your invoice, and CRDC approves the request before work begins.</p>'
            . ($l['user_id'] ? '' : Accounts::inviteHtml((string) $l['customer_email'])));
        if (!$ok) self::bad('The email could not be sent (see Email log). Copy the link and send it another way.', 502);
        $first = !$l['sent_at'];
        Db::run('UPDATE payment_links SET sent_at = UTC_TIMESTAMP(6) WHERE id = ?', [$l['id']]);
        Activity::log(['action' => $first ? 'paylink.send' : 'paylink.resend', 'section' => 'paylinks', 'entity' => 'payment_links', 'entity_id' => $l['id'], 'detail' => ['to' => $l['customer_email']]]);
        return ['link' => self::staffView(self::load($id)), 'sent' => true];
    }

    private static function extend(string $id, string $until): array
    {
        self::need('paylinks.send');
        $l = self::load($id);
        if (!in_array($l['status'], ['pending', 'expired'], true)) self::bad('Only an open or expired link can be extended');
        $exp = self::expiry($until);
        Activity::watch('payment_links', $l['id']);
        Db::run("UPDATE payment_links SET expires_at = ?, status = 'pending' WHERE id = ?", [$exp, $l['id']]);
        Activity::log(['action' => 'paylink.extend', 'section' => 'paylinks', 'entity' => 'payment_links', 'entity_id' => $l['id'], 'detail' => ['until' => $exp]]);
        return ['link' => self::staffView(self::load($id))];
    }

    private static function cancel(string $id): array
    {
        self::need('paylinks.send');
        $l = Db::tx(function () use ($id) {
            $l = self::load($id, true);
            if ($l['status'] === 'paid') self::bad('This link is already paid. Refund the payment instead.');
            if ($l['status'] === 'cancelled') return $l;
            Activity::watch('payment_links', $l['id']);
            Db::run("UPDATE payment_links SET status = 'cancelled', cancelled_at = UTC_TIMESTAMP(6) WHERE id = ?", [$l['id']]);
            if ($l['quote_id']) Db::run('UPDATE quotes SET payment_link = NULL WHERE id = ? AND payment_link = ?', [$l['quote_id'], (string) self::url($l)]);
            return self::load($id);
        });
        Activity::log(['action' => 'paylink.cancel', 'section' => 'paylinks', 'entity' => 'payment_links', 'entity_id' => $l['id']]);
        return ['link' => self::staffView($l)];
    }

    /** After payment: the administrator (or staff with paylinks.approve) approves or rejects; the client is told. */
    private static function decide(string $id, string $decision, string $note): array
    {
        self::need('paylinks.approve');
        if (!in_array($decision, ['approved', 'rejected'], true)) self::bad('Choose approve or reject');
        $note = mb_substr(trim($note), 0, 2000);
        if ($decision === 'rejected' && $note === '') self::bad('Give the client a short reason');
        $l = Db::tx(function () use ($id, $decision, $note) {
            $l = self::load($id, true);
            if ($l['status'] !== 'paid' || $l['approval'] !== 'awaiting') self::bad('Only a paid link waiting for approval can be decided');
            Activity::watch('payment_links', $l['id']);
            Db::run('UPDATE payment_links SET approval = ?, approval_note = ?, decided_at = UTC_TIMESTAMP(6), decided_by = ? WHERE id = ?', [$decision, $note !== '' ? $note : null, Ctx::uid(), $l['id']]);
            return self::load($id);
        });
        Activity::log(['action' => 'paylink.' . $decision, 'section' => 'paylinks', 'entity' => 'payment_links', 'entity_id' => $l['id'], 'detail' => ['note' => $note]]);
        $ok = $decision === 'approved';
        Mail::about('paylink.' . $decision, 'payment_links', $l['id']);
        Mail::send($l['customer_email'], ($ok ? 'Approved — ' : 'Not approved — ') . $l['title'], '<p>Dear ' . Mail::esc($l['customer_name']) . ',</p><p>'
            . ($ok ? 'CRDC has approved your request. We will now proceed and keep you informed.' : 'We are sorry: CRDC could not approve this request. Your payment will be refunded in full to the original payment method.') . '</p>'
            . ($note !== '' ? '<p>' . nl2br(Mail::esc($note)) . '</p>' : '')
            . Mail::rows([['Reference', $l['code']], ['For', $l['title']], ['Amount paid', Mail::rupees((int) $l['amount_paise'], $l['currency'])]]));
        if ($l['user_id']) Ctx::asService(fn() => Hooks::notify($l['user_id'], $ok ? 'Request approved' : 'Request not approved', $l['title'], 'customer/dashboard.html'));
        return ['link' => self::staffView($l)];
    }

    // ------------------------------------------------------------ client --
    public static function client(): never
    {
        $b = Http::json();
        $token = (string) ($b['token'] ?? '');
        Http::send(match ((string) ($b['action'] ?? '')) {
            'view' => self::clientView($token),
            'pay' => self::pay($token),
            'verify' => self::verify($token, $b),
            default => self::bad('Unknown action'),
        });
    }

    private static function byToken(string $token, bool $lock = false): array
    {
        $bucket = 'plink:ip:' . (Http::clientIp() ?? '?');
        if ((int) Db::value('SELECT COUNT(*) FROM login_attempts WHERE bucket = ? AND succeeded = 0 AND created_at > UTC_TIMESTAMP(6) - INTERVAL 15 MINUTE', [$bucket]) >= 30) {
            throw new HttpError(429, 'Too many attempts. Please wait a few minutes and try again.');
        }
        $l = preg_match('/^[A-Za-z0-9_-]{40,64}$/', $token) ? Db::one('SELECT * FROM payment_links WHERE token_hash = ?' . ($lock ? ' FOR UPDATE' : ''), [hash('sha256', $token)]) : null;
        if (!$l) {
            Db::run('INSERT INTO login_attempts (bucket, succeeded) VALUES (?, 0)', [$bucket]);
            throw new HttpError(404, 'This payment link is not valid. Please use the latest email from CRDC, or contact us.');
        }
        return Db::out('payment_links', $l);
    }

    /** Only what the client needs: no ids, no staff, no notes. */
    private static function publicView(array $l): array
    {
        $inv = $l['payment_id'] && $l['user_id'] ? Db::value('SELECT id FROM invoices WHERE payment_id = ?', [$l['payment_id']]) : null;
        $site = json_decode((string) (Db::value("SELECT value FROM site_settings WHERE `key` = 'site'") ?? '{}'), true) ?: [];
        return ['code' => $l['code'], 'title' => $l['title'], 'description' => $l['description'], 'kind' => self::KINDS[$l['kind']] ?? '',
            'customer_name' => $l['customer_name'], 'amount_paise' => (int) $l['amount_paise'], 'currency' => $l['currency'], 'status' => self::liveStatus($l),
            'approval' => $l['approval'], 'expires_at' => $l['expires_at'], 'paid_at' => $l['paid_at'], 'invoice_url' => $inv ? Mail::siteUrl('customer/invoice.html?id=' . $inv) : null,
            'payments_online' => self::onlineAllowed($l),
            'contact' => ['email' => $site['email'] ?? Mail::adminEmail(), 'phone' => $site['phone'] ?? null, 'whatsapp' => $site['whatsapp'] ?? null]];
    }

    private static function clientView(string $token): array
    {
        $l = self::byToken($token);
        if (!$l['viewed_at']) Db::run('UPDATE payment_links SET viewed_at = UTC_TIMESTAMP(6) WHERE id = ?', [$l['id']]);
        return ['link' => self::publicView($l)];
    }

    private static function pay(string $token): array
    {
        $l = Db::tx(function () use ($token) {
            $l = self::byToken($token, true);
            $st = self::liveStatus($l);
            if ($st === 'paid') self::bad('This link is already paid. Thank you.');
            if ($st === 'expired') self::bad('This payment link has expired. Please contact CRDC for a new one.');
            if ($st !== 'pending') self::bad('This payment link was cancelled. Please contact CRDC.');
            if (!self::onlineAllowed($l)) self::bad('Online payment is not open for this yet. Please contact CRDC to pay.', 403);
            if ($l['quote_id']) {   // the quotation must still be waiting for this part
                $q = Db::one('SELECT * FROM quotes WHERE id = ?', [$l['quote_id']]);
                $due = $q ? (function () use ($q) { try { return Booking::quoteDue(Db::out('quotes', $q)); } catch (\Throwable) { return null; } })() : null;
                if (!$due || $due['part'] !== $l['part'] || (int) $due['amount_paise'] !== (int) $l['amount_paise']) self::bad('This quotation has changed. Please contact CRDC for an up-to-date link.');
            }
            return $l;
        });
        $quote = $l['quote_id'] !== null;
        $order = Razorpay::createOrder((int) $l['amount_paise'], $l['currency'], $l['code'], ['purpose' => $quote ? 'quote' : 'link', 'ref_id' => $quote ? $l['quote_id'] : $l['id'], 'link' => $l['code']]);
        Ctx::asService(fn() => Store::insert('payments', [
            'user_id' => $l['user_id'], 'purpose' => $quote ? 'quote' : 'link', 'ref_id' => $quote ? $l['quote_id'] : $l['id'], 'part' => $quote ? $l['part'] : null,
            'amount_paise' => (int) $l['amount_paise'], 'currency' => $l['currency'], 'razorpay_order_id' => $order['id'],
        ]));
        Db::run('UPDATE payment_links SET order_id = ? WHERE id = ?', [$order['id'], $l['id']]);
        return ['checkout' => ['key' => Razorpay::keyId(), 'order_id' => $order['id'], 'amount' => (int) $l['amount_paise'], 'currency' => $l['currency'], 'name' => 'CRDC',
            'description' => mb_substr($l['title'], 0, 200), 'prefill' => ['email' => $l['customer_email'], 'name' => $l['customer_name'], 'contact' => (string) $l['customer_phone']]]];
    }

    /** Checked with Razorpay on the server (signature, then the payment itself); never because the browser says so. */
    private static function verify(string $token, array $b): array
    {
        $l = self::byToken($token);
        $orderId = (string) ($b['razorpay_order_id'] ?? '');
        $paymentId = (string) ($b['razorpay_payment_id'] ?? '');
        $signature = (string) ($b['razorpay_signature'] ?? '');
        if ($orderId === '' || $paymentId === '' || $signature === '') self::bad('Incomplete payment response');
        $p = Db::find('payments', 'razorpay_order_id', $orderId);
        $ref = $l['quote_id'] ?? $l['id'];
        if (!$p || $p['ref_id'] !== $ref || !in_array($p['purpose'], ['link', 'quote'], true)) self::bad('Payment not found', 404);
        if (!Razorpay::verifyCheckoutSignature($orderId, $paymentId, $signature)) {
            Db::run("UPDATE payments SET status = 'failed', raw = ? WHERE id = ? AND status = 'created'", [json_encode(['reason' => 'bad_signature', 'paymentId' => $paymentId]), $p['id']]);
            self::bad('Payment could not be verified. If money was deducted, it will be refunded automatically by the bank or by CRDC.');
        }
        $rp = Razorpay::fetchPayment($paymentId);
        if (($rp['order_id'] ?? '') !== $orderId || (int) ($rp['amount'] ?? -1) !== (int) $p['amount_paise'] || ($rp['currency'] ?? '') !== $p['currency']) self::bad('Payment details do not match this link');
        if (($rp['status'] ?? '') === 'authorized') $rp = Razorpay::capturePayment($paymentId, (int) $p['amount_paise'], $p['currency']);
        if (($rp['status'] ?? '') !== 'captured') return ['status' => 'pending'];
        Payments::finalize($orderId, $paymentId, $rp['method'] ?? null);
        Db::run('UPDATE payments SET raw = ? WHERE id = ?', [json_encode($rp, JSON_UNESCAPED_UNICODE), $p['id']]);
        Payments::afterPayment($p['id']);
        return ['status' => 'paid', 'link' => self::publicView(self::byToken($token))];
    }

    // ----------------------------------------------------- after payment --
    /** Payments::finalize (inside its transaction): the link this order was opened from is paid and waits for approval. */
    public static function markPaid(array $p): ?array
    {
        if (!$p['razorpay_order_id']) return null;
        $l = Db::one('SELECT * FROM payment_links WHERE order_id = ? FOR UPDATE', [$p['razorpay_order_id']]);
        if (!$l || $l['status'] === 'paid') return $l ? Db::out('payment_links', $l) : null;
        // A quotation or bill link needs no second approval: CRDC prepared and sent the quotation or bill itself.
        Db::run('UPDATE payment_links SET status = \'paid\', paid_at = UTC_TIMESTAMP(6), payment_id = ?, approval = ? WHERE id = ?', [$p['id'], $l['quote_id'] || $l['bill_id'] ? null : 'awaiting', $l['id']]);
        if ($l['bill_id']) Bills::paidOnline($l['bill_id'], $p);
        return Db::find('payment_links', 'id', $l['id']);
    }

    /** Payments::afterPayment, once: the client's confirmation (the invoice follows separately) and the administrator's notice. */
    public static function confirmed(array $p): array
    {
        $l = Db::find('payment_links', 'payment_id', $p['id']);
        if (!$l) return [];
        if ($l['bill_id']) {
            // A bill is its own invoice: the client gets a receipt for it.
            $num = (string) Db::value('SELECT number FROM bills WHERE id = ?', [$l['bill_id']]);
            Mail::about('bill.paid', 'bills', $l['bill_id']);
            Mail::send($l['customer_email'], 'Payment received · bill ' . $num, '<p>Dear ' . Mail::esc($l['customer_name']) . ',</p><p>Thank you. Your payment for bill ' . Mail::esc($num) . ' is received and verified.</p>'
                . Mail::rows([['Bill', $num], ['Amount paid', Mail::rupees((int) $p['amount_paise'], $p['currency'])], ['Payment reference', $p['razorpay_payment_id'] ?? '']]));
            $admin = Mail::adminEmail();
            if ($admin) { Mail::about('bill.paid.admin', 'bills', $l['bill_id']); Mail::send($admin, 'Bill ' . $num . ' paid online', Mail::rows([['Client', $l['customer_name'] . ' <' . $l['customer_email'] . '>'], ['Amount', Mail::rupees((int) $p['amount_paise'], $p['currency'])], ['Payment reference', $p['razorpay_payment_id'] ?? '']])); }
            if ($l['user_id']) Hooks::notify($l['user_id'], 'Payment received', 'Bill ' . $num . ' is paid.', 'customer/invoice.html?bill=' . $l['bill_id']);
            return ['code' => $l['code'], 'title' => $l['title'], 'approval' => null, 'bill' => $num];
        }
        Mail::about('paylink.paid', 'payment_links', $l['id']);
        Mail::send($l['customer_email'], 'Payment received – awaiting administrative approval · ' . $l['code'], '<p>Dear ' . Mail::esc($l['customer_name']) . ',</p>'
            . '<p>Thank you. Your payment is received and verified. CRDC will now review your request and write to you when it is approved; if it cannot be approved, your payment is refunded in full. Your invoice follows in a separate email.</p>'
            . Mail::rows([['Reference', $l['code']], ['For', $l['title']], ['Amount paid', Mail::rupees((int) $p['amount_paise'], $p['currency'])], ['Payment reference', $p['razorpay_payment_id'] ?? '']]));
        $admin = Mail::adminEmail();
        if ($admin) {
            Mail::about('paylink.paid.admin', 'payment_links', $l['id']);
            Mail::send($admin, 'Payment received on link ' . $l['code'] . ' — approval needed', Mail::rows([['For', $l['title']], ['Client', $l['customer_name'] . ' <' . $l['customer_email'] . '>'],
                ['Amount', Mail::rupees((int) $p['amount_paise'], $p['currency'])], ['Payment reference', $p['razorpay_payment_id'] ?? '']]) . Mail::button(Mail::siteUrl('admin/paylinks.html'), 'Open payment links'));
        }
        if ($l['user_id']) Hooks::notify($l['user_id'], 'Payment received – awaiting approval', $l['title'], 'customer/dashboard.html');
        return ['code' => $l['code'], 'title' => $l['title'], 'approval' => $l['approval']];
    }

    /** Bills.php: the link for what is still due on an issued bill (the same pending link while the amount is the same). */
    public static function forBill(array $bill): array
    {
        return Db::tx(function () use ($bill) {
            $due = (int) $bill['total_paise'] - (int) $bill['paid_paise'];
            if ($due < 100) self::bad('Nothing is due on this bill');
            $old = Db::one("SELECT * FROM payment_links WHERE bill_id = ? AND status = 'pending' AND (expires_at IS NULL OR expires_at > UTC_TIMESTAMP(6)) FOR UPDATE", [$bill['id']]);
            if ($old && (int) $old['amount_paise'] === $due) return $old;
            if ($old) Db::run("UPDATE payment_links SET status = 'cancelled', cancelled_at = UTC_TIMESTAMP(6) WHERE id = ?", [$old['id']]);
            $c = is_array($bill['customer']) ? $bill['customer'] : (json_decode((string) $bill['customer'], true) ?: []);
            if (empty($c['email'])) self::bad('Add the customer’s email to the bill first: the payment link is private to them', 409);
            $exp = $bill['due_date'] && $bill['due_date'] > gmdate('Y-m-d') ? $bill['due_date'] : gmdate('Y-m-d', time() + 30 * 86400);
            $l = self::insert(['kind' => 'other', 'bill_id' => $bill['id'], 'user_id' => $bill['user_id'] ?? null, 'customer_name' => $c['name'] ?: 'Client', 'customer_email' => $c['email'],
                'customer_phone' => $c['phone'] ?? null, 'title' => 'Bill ' . $bill['number'], 'amount_paise' => $due, 'currency' => 'INR', 'expires_at' => self::expiry($exp)]);
            Db::updateRow('bills', 'id', $bill['id'], ['paylink_id' => $l['id']]);
            return $l;
        });
    }

    /** cron.php: pending links past their date become expired. */
    public static function expire(): int
    {
        return Db::run("UPDATE payment_links SET status = 'expired' WHERE status = 'pending' AND expires_at IS NOT NULL AND expires_at <= UTC_TIMESTAMP(6)")->rowCount();
    }
}
