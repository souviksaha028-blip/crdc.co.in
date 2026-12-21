<?php
// FILE #1031 · API: custom client bookings made by CRDC, with a private payment link · see docs/FILE-MAP.md
declare(strict_types=1);

namespace Crdc;

/**
 * Custom bookings: the administrator or an authorised employee prepares a booking for a client
 * (service, time, price, deposit, terms), then sends the client a private link. The client opens it
 * without an account, reviews everything, and confirms & pays, asks for changes or contacts CRDC.
 *
 * They are ordinary rows of the bookings table (kind = 'custom'), so the calendar, the admin bookings
 * list, invoices, refunds and the client's own account all keep working with them.
 *
 *   functions/v1/custom-booking  (staff)   list, get, preview, save, generate_link, send_link, replace_link,
 *                                          extend, revoke_link, cancel, complete, assign
 *   functions/v1/booking-link    (public)  view, request_changes, pay, verify, confirm_free  — by token
 *
 * The link's token is 32 random bytes. Only its SHA-256 is used to find the booking; an encrypted
 * copy lets staff copy the same link again. The public address never contains an id or client details,
 * and the token sits after "#", so it is not sent to the server in page requests or referrers.
 * A booking is marked paid only after the payment is verified with Razorpay on the server
 * (payments-verify style check, or the webhook): never because the browser says so.
 */
final class CustomBooking
{
    /** Statuses in which the private link is out and the client can act. */
    public const LINK_OPEN = ['link_generated', 'link_sent', 'viewed', 'change_requested', 'awaiting_payment', 'partially_paid'];
    /** Statuses in which staff may still change the booking. */
    private const EDITABLE = ['draft', 'link_generated', 'link_sent', 'viewed', 'change_requested', 'awaiting_payment', 'expired'];
    public const CURRENCIES = ['INR', 'USD', 'EUR', 'GBP', 'AUD', 'CAD', 'SGD', 'AED'];
    /** Fields shown to the client: a change to any of them after the link went out is announced to them. */
    private const CLIENT_FIELDS = [
        'title' => 'Title', 'description' => 'Description', 'starts_at' => 'Date and time', 'duration_min' => 'Duration', 'mode' => 'Meeting type',
        'meeting_details' => 'Meeting place or online details', 'meeting_link' => 'Online meeting link', 'special_instructions' => 'Special instructions',
        'amount_paise' => 'Total price', 'deposit_paise' => 'Advance payment', 'currency' => 'Currency', 'payment_terms' => 'Payment terms',
        'payment_deadline' => 'Payment deadline', 'service_title' => 'Service',
    ];

    private static array $cfg = [];

    public static function init(array $cfg): void
    {
        self::$cfg = $cfg;
    }

    private static function deny(string $msg): never
    {
        throw new HttpError(403, $msg, '42501');
    }

    private static function bad(string $msg): never
    {
        throw new HttpError(400, $msg, 'P0001');
    }

    // ============================================================ staff ==
    public static function staff(array $cfg): never
    {
        Ctx::requireUser();
        if (!Ctx::isAdmin() && !Ctx::can('bookings.custom')) self::deny('You do not have permission to create custom bookings');
        $b = Http::json();
        $id = (string) ($b['id'] ?? '');
        Http::send(match ((string) ($b['action'] ?? '')) {
            'list' => self::listMine($b),
            'get' => self::detail($id),
            'preview' => self::publicView(self::load($id), PHP_INT_MAX),   // what the client sees, without marking it viewed
            'save' => self::save($b),
            'generate_link' => self::generateLink($id, false),
            'replace_link' => self::generateLink($id, true),
            'send_link' => self::sendLink($id, (string) ($b['message'] ?? '')),
            'extend' => self::extend($id, (string) ($b['expires_at'] ?? '')),
            'revoke_link' => self::revoke($id),
            'cancel' => self::cancel($id, (string) ($b['reason'] ?? '')),
            'complete' => self::complete($id),
            'assign' => self::assign($id, $b['assigned_to'] ?? null),
            default => throw new HttpError(400, 'Unknown action'),
        });
    }

    /** May the caller see and manage this custom booking? */
    private static function mayManage(array $bk): bool
    {
        if (Ctx::isAdmin() || Ctx::can('bookings.view')) return true;
        return Ctx::can('bookings.custom') && in_array(Ctx::uid(), [$bk['created_by'] ?? null, $bk['assigned_to'] ?? null], true);
    }

    private static function load(string $id, bool $lock = false): array
    {
        $bk = Db::isUuid($id) ? Db::find('bookings', 'id', $id, $lock) : null;
        if (!$bk || $bk['kind'] !== 'custom' || !self::mayManage($bk)) throw new HttpError(404, 'Booking not found');
        return $bk;
    }

    private static function needLinks(): void
    {
        if (!Ctx::isAdmin() && !Ctx::can('bookings.links')) self::deny('You do not have permission to send or change client booking links');
    }

    private static function listMine(array $b): array
    {
        $sql = "SELECT * FROM bookings WHERE kind = 'custom'";
        $p = [];
        if (!Ctx::isAdmin() && !Ctx::can('bookings.view')) { $sql .= ' AND (created_by = ? OR assigned_to = ?)'; $p = [Ctx::uid(), Ctx::uid()]; }
        if (!empty($b['status']) && is_string($b['status'])) { $sql .= ' AND status = ?'; $p[] = $b['status']; }
        $rows = Db::all($sql . ' ORDER BY updated_at DESC LIMIT 300', $p);
        return array_map(fn($r) => self::staffView(Db::out('bookings', $r)), $rows);
    }

    private static function detail(string $id): array
    {
        $bk = self::load($id);
        $pays = array_map(fn($r) => Db::out('payments', $r),
            Db::all("SELECT id, part, amount_paise, currency, status, method, razorpay_payment_id, created_at, paid_at FROM payments WHERE purpose = 'booking' AND ref_id = ? ORDER BY created_at", [$bk['id']]));
        $people = Db::all('SELECT p.id, p.full_name, u.email FROM profiles p JOIN users u ON u.id = p.id WHERE p.id IN (?, ?)', [$bk['created_by'] ?? '', $bk['assigned_to'] ?? '']);
        return ['booking' => self::staffView($bk), 'payments' => $pays, 'people' => $people, 'link' => self::linkUrl($bk)];
    }

    /** What staff see: everything except the token columns. */
    private static function staffView(array $bk): array
    {
        $has = !empty($bk['link_token_hash']);
        unset($bk['link_token_hash'], $bk['link_token_enc']);
        $bk['has_link'] = $has;
        $bk['balance_paise'] = max(0, (int) $bk['amount_paise'] - (int) $bk['paid_paise']);
        return $bk;
    }

    // ------------------------------------------------------------ save --
    private static function save(array $b): array
    {
        $out = Db::tx(function () use ($b) {
            $id = (string) ($b['id'] ?? '');
            $old = $id !== '' ? self::load($id, true) : null;
            if ($old && !in_array($old['status'], self::EDITABLE, true)) self::bad('This booking can no longer be changed (' . str_replace('_', ' ', $old['status']) . ').');
            $in = is_array($b['booking'] ?? null) ? $b['booking'] : [];
            $row = self::clean($in, $old);
            $cfg = Booking::settings(true);   // same lock as client bookings: no double booking
            if ($row['starts_at'] !== null) {
                $buffer = (int) $cfg['buffer_min'];
                if ($row['service_id']) $buffer = (int) (Db::value('SELECT COALESCE(buffer_min, ?) FROM services WHERE id = ?', [$buffer, $row['service_id']]) ?? $buffer);
                $start = Db::parseTime($row['starts_at']);
                $row['starts_at'] = Db::utc($start);
                $row['ends_at'] = Db::utc($start->modify('+' . $row['duration_min'] . ' minutes'));
                $row['blocked_until'] = Db::utc($start->modify('+' . ($row['duration_min'] + $buffer) . ' minutes'));
                if (Booking::overlaps($row['starts_at'], $row['blocked_until'], $old['id'] ?? null)) self::bad('SLOT_UNAVAILABLE: Another booking already holds this time. Choose another time.');
            } else {
                $row['ends_at'] = $row['blocked_until'] = null;
                if ($old && $old['status'] !== 'draft' && $old['status'] !== 'expired') self::bad('Choose a date and time: the client already has a link for this booking.');
            }
            if ($old === null) {
                $row += ['kind' => 'custom', 'status' => 'draft', 'payment_status' => 'unpaid', 'created_by' => Ctx::uid(), 'attachments' => [], 'version' => 1];
                $bk = Ctx::asService(fn() => Store::insert('bookings', $row));
                Activity::log(['action' => 'custom_booking.create', 'section' => 'bookings', 'entity' => 'booking', 'entity_id' => $bk['id'], 'status' => 'draft',
                    'new' => ['title' => $bk['title'], 'client' => $bk['customer_email'], 'total' => $bk['amount_paise']]]);
                return [$bk, []];
            }
            $changes = [];
            foreach (self::CLIENT_FIELDS as $k => $label) if (array_key_exists($k, $row) && Store::diff([$k => $old[$k]], [$k => $row[$k]])) $changes[] = $label;
            $linkOut = in_array($old['status'], self::LINK_OPEN, true) && $old['status'] !== 'draft';
            if ($changes && $linkOut) {
                $row['version'] = (int) $old['version'] + 1;
                $log = is_array($old['change_log']) ? $old['change_log'] : [];
                $log[] = ['at' => gmdate('c'), 'version' => $row['version'], 'by' => Ctx::uid(), 'changes' => $changes];
                $row['change_log'] = array_slice($log, -50);
                if ($old['status'] === 'change_requested') $row['status'] = 'link_sent';
            }
            $bk = Ctx::asService(fn() => Store::update('bookings', $old['id'], $row));
            Activity::log(['action' => 'custom_booking.update', 'section' => 'bookings', 'entity' => 'booking', 'entity_id' => $bk['id'], 'status' => $bk['status'],
                'old' => array_intersect_key($old, array_flip(array_keys(self::CLIENT_FIELDS))), 'new' => array_intersect_key($bk, array_flip(array_keys(self::CLIENT_FIELDS)))]);
            return [$bk, $linkOut ? $changes : []];
        });
        [$bk, $changes] = $out;
        // The client already has the link: tell them what changed (they also see it when they open it).
        if ($changes && filter_var($b['notify_client'] ?? true, FILTER_VALIDATE_BOOLEAN) && ($url = self::linkUrl($bk))) {
            Mail::about('custom.updated', 'bookings', $bk['id']);
            Mail::send($bk['customer_email'], 'Your CRDC booking has been updated', '<p>Dear ' . Mail::esc($bk['customer_name']) . ',</p><p>CRDC has updated the details of your booking <strong>'
                . Mail::esc($bk['title']) . '</strong>. Please review the changes before you confirm.</p>' . Mail::rows([['What changed', implode(', ', $changes)]]) . Mail::button($url, 'Review your booking'));
        }
        return ['booking' => self::staffView($bk), 'changes' => $changes, 'link' => self::linkUrl($bk)];
    }

    /** Validate and normalise the editable fields; computes the price. */
    private static function clean(array $in, ?array $old): array
    {
        $t = fn($k, $max) => array_key_exists($k, $in) ? self::text($in[$k], $max) : ($old[$k] ?? null);
        $row = [
            'customer_name' => $t('customer_name', 200), 'customer_email' => $t('customer_email', 255), 'customer_phone' => $t('customer_phone', 50),
            'client_location' => $t('client_location', 300), 'client_notes' => $t('client_notes', 3000), 'customer_timezone' => $t('customer_timezone', 64),
            'title' => $t('title', 300), 'description' => array_key_exists('description', $in) ? self::html($in['description']) : ($old['description'] ?? null),
            'meeting_details' => $t('meeting_details', 2000), 'meeting_link' => $t('meeting_link', 500), 'special_instructions' => $t('special_instructions', 3000),
            'payment_terms' => $t('payment_terms', 3000), 'admin_notes' => $t('admin_notes', 3000),
        ];
        if (!$row['customer_name']) self::bad('Enter the client’s full name');
        $email = strtolower((string) $row['customer_email']);
        if (!filter_var($email, FILTER_VALIDATE_EMAIL)) self::bad('Enter a valid client email address');
        $row['customer_email'] = $email;
        if (!$row['title']) self::bad('Give the booking a title');
        if ($row['meeting_link'] && !preg_match('#^https://#i', $row['meeting_link'])) self::bad('The online meeting link must start with https://');
        $row['mode'] = (($in['mode'] ?? $old['mode'] ?? 'online') === 'in_person') ? 'in_person' : 'online';

        // Service: optional. When chosen, it must exist; the booking keeps its own title.
        $sid = array_key_exists('service_id', $in) ? ($in['service_id'] ?: null) : ($old['service_id'] ?? null);
        $row['service_id'] = null;
        $row['service_title'] = null;
        if ($sid !== null) {
            $s = Db::isUuid($sid) ? Db::one('SELECT id, title, category, duration_min FROM services WHERE id = ?', [$sid]) : null;
            if (!$s) self::bad('That service no longer exists');
            $row['service_id'] = $s['id'];
            $row['service_title'] = $s['title'];
        }
        $row['category'] = array_key_exists('category', $in) ? self::text($in['category'], 255) : ($old['category'] ?? null);
        $dur = (int) ($in['duration_min'] ?? $old['duration_min'] ?? 60);
        if ($dur < 10 || $dur > 720) self::bad('Duration must be between 10 minutes and 12 hours');
        $row['duration_min'] = $dur;

        $start = array_key_exists('starts_at', $in) ? ($in['starts_at'] ?: null) : ($old['starts_at'] ?? null);
        $row['starts_at'] = $start === null ? null : Db::isoOut(Db::utc((string) $start));
        $deadline = array_key_exists('payment_deadline', $in) ? ($in['payment_deadline'] ?: null) : ($old['payment_deadline'] ?? null);
        $row['payment_deadline'] = $deadline === null ? null : Db::isoOut(Db::utc((string) $deadline));

        // Who the client is: link to their account when one exists with this email (they then see it there too).
        $uid = Accounts::verifiedCustomer((string) $email);   // otherwise linked when they verify the address (Accounts::claim)
        $row['user_id'] = $uid ?: null;

        // GST treatment (set by someone who approves tax details). With one, the tax line follows it:
        // its approved rate when it charges GST, none when it does not. Without one, the old free tax % stays.
        $pin = is_array($in['pricing'] ?? null) ? $in['pricing'] : (array) ($old['pricing'] ?? []);
        $tx = [$old['tax_treatment'] ?? null, $old['hsn'] ?? null, isset($old['gst_rate']) ? (float) $old['gst_rate'] : null];
        if (array_key_exists('tax_treatment', $in)) {
            $want = [trim((string) $in['tax_treatment']) ?: null, trim((string) ($in['hsn'] ?? '')) ?: null, ($in['gst_rate'] ?? '') === '' || $in['gst_rate'] === null ? null : (float) $in['gst_rate']];
            if ($want != $tx) {
                if (!Tax::canTax()) throw new HttpError(403, 'Only someone who approves tax details can set GST on a booking');
                $tx = $want[0] === null ? [null, null, null] : Tax::config($want[0], $want[1], $want[2], 'GST');
            }
        }
        [$row['tax_treatment'], $row['hsn'], $row['gst_rate']] = $tx;
        if ($tx[0] !== null) { $pin['tax_percent'] = $tx[2] ?? 0; $pin['tax_label'] = ($tx[2] ?? 0) > 0 ? 'GST' : null; }
        $pricing = self::price($pin);
        $row['pricing'] = $pricing;
        $row['currency'] = $pricing['currency'];
        $row['amount_paise'] = $pricing['total_paise'];
        $row['deposit_paise'] = $pricing['deposit_paise'];
        if ($old && (int) $old['paid_paise'] > $pricing['total_paise']) self::bad('The new total is less than what the client has already paid');
        return $row;
    }

    /**
     * The price, calculated the same way the booking page shows it (js/admin/custombooking.js).
     * price → minus discount → plus tax = total. Deposit: part of the total paid first.
     */
    public static function price(array $p): array
    {
        $cur = strtoupper((string) ($p['currency'] ?? 'INR'));
        if (!in_array($cur, self::CURRENCIES, true)) self::bad('Choose a supported currency');
        $price = (int) round((float) ($p['price_paise'] ?? 0));
        if ($price < 0 || $price > 100000000000) self::bad('Enter a valid price');
        $dType = ($p['discount_type'] ?? 'none');
        $dVal = (float) ($p['discount_value'] ?? 0);
        if ($dVal < 0) self::bad('A discount cannot be negative');
        $discount = match ($dType) {
            'percent' => $dVal > 100 ? self::bad('A discount cannot be more than 100%') : (int) round($price * $dVal / 100),
            'amount' => min($price, (int) round($dVal)),
            default => 0,
        };
        $taxPct = (float) ($p['tax_percent'] ?? 0);
        if ($taxPct < 0 || $taxPct > 100) self::bad('Enter a valid tax percentage');
        $taxable = $price - $discount;
        $tax = (int) round($taxable * $taxPct / 100);
        $total = $taxable + $tax;
        $mode = ($p['payment_mode'] ?? 'full') === 'deposit' ? 'deposit' : 'full';
        $deposit = $total;
        if ($mode === 'deposit') {
            $v = (float) ($p['deposit_value'] ?? 0);
            $deposit = ($p['deposit_type'] ?? 'percent') === 'amount' ? (int) round($v) : (int) round($total * $v / 100);
            if ($deposit <= 0 || $deposit >= $total) self::bad('The advance payment must be more than zero and less than the total');
        }
        return [
            'currency' => $cur, 'price_paise' => $price, 'discount_type' => in_array($dType, ['percent', 'amount'], true) ? $dType : 'none', 'discount_value' => $dVal,
            'tax_label' => self::text($p['tax_label'] ?? null, 40) ?? ($taxPct > 0 ? 'GST' : null), 'tax_percent' => $taxPct, 'payment_mode' => $mode,
            'deposit_type' => ($p['deposit_type'] ?? 'percent') === 'amount' ? 'amount' : 'percent', 'deposit_value' => (float) ($p['deposit_value'] ?? 0),
            'subtotal_paise' => $price, 'discount_paise' => $discount, 'tax_paise' => $tax, 'total_paise' => $total, 'deposit_paise' => $deposit, 'balance_after_deposit_paise' => $total - $deposit,
        ];
    }

    // ------------------------------------------------------------ links --
    private static function key(): string
    {
        $s = (string) (self::$cfg['jwt_secret'] ?? '');
        if (strlen($s) < 32) throw new HttpError(500, 'Server is not configured');
        return hash('sha256', 'crdc-booking-link|' . $s, true);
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
        if (!$enc) return null;
        $raw = base64_decode($enc, true);
        if ($raw === false || strlen($raw) < 29) return null;
        $pt = openssl_decrypt(substr($raw, 28), 'aes-256-gcm', self::key(), OPENSSL_RAW_DATA, substr($raw, 0, 12), substr($raw, 12, 16));
        return $pt === false ? null : $pt;
    }

    /** The client's private address, or null when no link is active. */
    private static function linkUrl(array $bk): ?string
    {
        if (empty($bk['link_token_enc']) || !in_array($bk['status'], [...self::LINK_OPEN, 'confirmed', 'completed', 'expired'], true)) return null;
        $tok = self::decrypt($bk['link_token_enc']);
        return $tok ? Mail::siteUrl('pages/client-booking/client-booking.html#t=' . $tok) : null;
    }

    private static function generateLink(string $id, bool $replace): array
    {
        if ($replace) self::needLinks();
        $bk = Db::tx(function () use ($id, $replace) {
            $bk = self::load($id, true);
            if (!in_array($bk['status'], ['draft', 'expired', ...self::LINK_OPEN], true)) self::bad('A link cannot be made for a booking that is ' . str_replace('_', ' ', $bk['status']));
            if (!empty($bk['link_token_hash']) && !$replace && $bk['status'] !== 'expired') return $bk;   // already has one: same link
            if ($bk['starts_at'] === null) self::bad('Choose the date and time before making the client link');
            if (Booking::overlaps(Db::utc($bk['starts_at']), Db::utc($bk['blocked_until']), $bk['id'])) self::bad('SLOT_UNAVAILABLE: Another booking now holds this time. Choose another time first.');
            $token = rtrim(strtr(base64_encode(random_bytes(32)), '+/', '-_'), '=');
            $expires = self::defaultExpiry($bk);
            $status = in_array($bk['status'], ['draft', 'expired'], true) ? 'link_generated' : $bk['status'];
            $row = Ctx::asService(fn() => Store::update('bookings', $bk['id'], [
                'link_token_hash' => hash('sha256', $token), 'link_token_enc' => self::encrypt($token), 'link_created_at' => Db::isoOut(Db::now()),
                'link_expires_at' => $expires, 'status' => $status, 'link_viewed_at' => $replace ? null : $bk['link_viewed_at'],
            ]));
            Activity::log(['action' => $replace ? 'custom_booking.link_replace' : 'custom_booking.link', 'section' => 'bookings', 'entity' => 'booking', 'entity_id' => $bk['id'],
                'status' => $status, 'detail' => ['expires' => $expires, 'old_link_disabled' => $replace]]);
            return $row;
        });
        return ['booking' => self::staffView($bk), 'link' => self::linkUrl($bk)];
    }

    /** Links last until the payment deadline, else 14 days, and never beyond the session itself. */
    private static function defaultExpiry(array $bk): string
    {
        $t = $bk['payment_deadline'] ? strtotime($bk['payment_deadline']) : time() + 14 * 86400;
        if ($bk['starts_at']) $t = min($t, strtotime($bk['starts_at']));
        if ($t <= time()) $t = time() + 86400;
        return Db::isoOut(gmdate('Y-m-d H:i:s', $t));
    }

    private static function sendLink(string $id, string $message): array
    {
        self::needLinks();
        $bk = self::load($id);
        if (empty($bk['link_token_hash'])) $bk = Db::find('bookings', 'id', self::generateLink($id, false)['booking']['id']);
        if (!in_array($bk['status'], self::LINK_OPEN, true)) self::bad('This booking has no active link');
        $url = self::linkUrl($bk);
        $P = fn($v) => Mail::rupees((int) $v, $bk['currency']);
        Mail::about('custom.link', 'bookings', $bk['id']);
        $ok = Mail::send($bk['customer_email'], 'Your booking with CRDC — ' . $bk['title'], '<p>Dear ' . Mail::esc($bk['customer_name']) . ',</p>'
            . ($message !== '' ? '<p>' . nl2br(Mail::esc(mb_substr($message, 0, 2000))) . '</p>' : '<p>CRDC has prepared a booking for you. Please review the details and confirm.</p>')
            . Mail::rows([['Booking', $bk['title']], ['Date & time (IST)', Mail::istTime($bk['starts_at'])], ['Duration', $bk['duration_min'] . ' minutes'],
                ['Total', $P($bk['amount_paise'])], ['Due now', $P(self::dueNow($bk))], ['Link valid until', Mail::istTime($bk['link_expires_at'])]])
            . Mail::button((string) $url, 'Review & confirm') . '<p style="font-size:13px;color:#6b6457">This link is private to you. Please do not share it.</p>'
            . ($bk['user_id'] ? '' : Accounts::inviteHtml((string) $bk['customer_email'])));
        if (!$ok) throw new HttpError(502, 'The email could not be sent. Copy the link and send it another way.');
        $first = empty($bk['link_sent_at']);
        $bk = Ctx::asService(fn() => Store::update('bookings', $bk['id'], ['link_sent_at' => Db::isoOut(Db::now())] + ($bk['status'] === 'link_generated' ? ['status' => 'link_sent'] : [])));
        Activity::log(['action' => $first ? 'custom_booking.send' : 'custom_booking.resend', 'section' => 'bookings', 'entity' => 'booking', 'entity_id' => $bk['id'], 'status' => $bk['status'], 'detail' => ['to' => $bk['customer_email']]]);
        return ['booking' => self::staffView($bk), 'link' => $url, 'sent' => true];
    }

    private static function extend(string $id, string $until): array
    {
        self::needLinks();
        $bk = Db::tx(function () use ($id, $until) {
            $bk = self::load($id, true);
            if (empty($bk['link_token_hash']) || !in_array($bk['status'], [...self::LINK_OPEN, 'expired'], true)) self::bad('This booking has no link to extend');
            $t = Db::parseTime($until);
            if ($t->getTimestamp() <= time()) self::bad('Choose a time in the future');
            if ($bk['starts_at'] && $t->getTimestamp() > strtotime($bk['starts_at'])) self::bad('The link cannot stay open after the session has started');
            if ($bk['status'] === 'expired' && Booking::overlaps(Db::utc($bk['starts_at']), Db::utc($bk['blocked_until']), $bk['id'])) self::bad('SLOT_UNAVAILABLE: Another booking took this time while the link was expired. Change the time first.');
            $changes = ['link_expires_at' => Db::isoOut(Db::utc($t))];
            if ($bk['status'] === 'expired') $changes['status'] = $bk['link_viewed_at'] ? 'viewed' : ($bk['link_sent_at'] ? 'link_sent' : 'link_generated');
            $row = Ctx::asService(fn() => Store::update('bookings', $bk['id'], $changes));
            Activity::log(['action' => 'custom_booking.extend', 'section' => 'bookings', 'entity' => 'booking', 'entity_id' => $bk['id'], 'old' => ['expires' => $bk['link_expires_at']], 'new' => ['expires' => $row['link_expires_at']]]);
            return $row;
        });
        return ['booking' => self::staffView($bk), 'link' => self::linkUrl($bk)];
    }

    /** Switch the link off; the booking goes back to draft (the time is released). */
    private static function revoke(string $id): array
    {
        self::needLinks();
        $bk = Db::tx(function () use ($id) {
            $bk = self::load($id, true);
            if ((int) $bk['paid_paise'] > 0) self::bad('The client has already paid part of this booking. Cancel it instead.');
            $row = Ctx::asService(fn() => Store::update('bookings', $bk['id'], ['link_token_hash' => null, 'link_token_enc' => null, 'link_expires_at' => null, 'status' => 'draft']));
            Activity::log(['action' => 'custom_booking.link_cancel', 'section' => 'bookings', 'entity' => 'booking', 'entity_id' => $bk['id'], 'status' => 'draft']);
            return $row;
        });
        return ['booking' => self::staffView($bk), 'link' => null];
    }

    private static function cancel(string $id, string $reason): array
    {
        if (!Ctx::isAdmin() && !Ctx::can('bookings.cancel') && !Ctx::can('bookings.links')) self::deny('You do not have permission to cancel bookings');
        $bk = Db::tx(function () use ($id, $reason) {
            $bk = self::load($id, true);
            if (in_array($bk['status'], ['cancelled', 'completed', 'refunded'], true)) self::bad('This booking is already ' . $bk['status']);
            $row = Ctx::asService(fn() => Store::update('bookings', $bk['id'], [
                'status' => 'cancelled', 'cancelled_at' => Db::isoOut(Db::now()), 'cancel_reason' => self::text($reason, 1000), 'link_token_hash' => null, 'link_token_enc' => null,
                'payment_status' => (int) $bk['paid_paise'] > 0 ? 'refund_pending' : $bk['payment_status'],
            ]));
            Activity::log(['action' => 'custom_booking.cancel', 'section' => 'bookings', 'entity' => 'booking', 'entity_id' => $bk['id'], 'status' => 'cancelled', 'detail' => ['reason' => $reason, 'paid' => $bk['paid_paise']]]);
            return $row;
        });
        if (in_array($bk['status'], ['cancelled'], true) && !empty($bk['link_sent_at'])) {
            Mail::about('custom.cancelled', 'bookings', $bk['id']);
            Mail::send($bk['customer_email'], 'Booking cancelled — ' . $bk['title'], '<p>Dear ' . Mail::esc($bk['customer_name']) . ',</p><p>CRDC has cancelled this booking.'
                . ((int) $bk['paid_paise'] > 0 ? ' The amount you paid will be refunded to your original payment method.' : '') . '</p>' . Mail::rows([['Booking', $bk['title']], ['Reason', $reason]]));
        }
        return ['booking' => self::staffView($bk)];
    }

    private static function complete(string $id): array
    {
        if (!Ctx::isAdmin() && !Ctx::can('bookings.edit')) self::deny('You do not have permission to mark bookings completed');
        $bk = self::load($id);
        if ($bk['status'] !== 'confirmed') self::bad('Only confirmed bookings can be marked completed');
        $bk = Ctx::asService(fn() => Store::update('bookings', $bk['id'], ['status' => 'completed']));
        Activity::log(['action' => 'custom_booking.complete', 'section' => 'bookings', 'entity' => 'booking', 'entity_id' => $bk['id'], 'status' => 'completed']);
        return ['booking' => self::staffView($bk)];
    }

    private static function assign(string $id, mixed $to): array
    {
        if (!Ctx::isAdmin()) self::deny('Only the administrator assigns bookings');
        $bk = self::load($id);
        if ($to !== null && (!Db::isUuid($to) || !Db::value("SELECT 1 FROM profiles WHERE id = ? AND role <> 'customer'", [$to]))) self::bad('Choose a team member');
        $bk = Ctx::asService(fn() => Store::update('bookings', $bk['id'], ['assigned_to' => $to]));
        Activity::log(['action' => 'custom_booking.assign', 'section' => 'bookings', 'entity' => 'booking', 'entity_id' => $bk['id'], 'detail' => ['assigned_to' => $to]]);
        if ($to) Ctx::asService(fn() => Hooks::notify($to, 'Booking assigned to you', $bk['title'] . ' · ' . $bk['customer_name'], 'admin/bookings.html?custom=' . $bk['id']));
        return ['booking' => self::staffView($bk)];
    }

    /** What the client pays next: the advance first (when chosen), then the balance. */
    public static function dueNow(array $bk): int
    {
        $total = (int) $bk['amount_paise'];
        $paid = (int) $bk['paid_paise'];
        if ($paid >= $total) return 0;
        if ($paid === 0 && ($bk['pricing']['payment_mode'] ?? 'full') === 'deposit') return (int) $bk['deposit_paise'];
        return $total - $paid;
    }

    // =========================================================== client ==
    /** Find the booking for a link token, or answer as if it did not exist. */
    private static function byToken(string $token, bool $lock = false): array
    {
        $ip = Http::clientIp() ?? '?';
        $bucket = 'blink:ip:' . $ip;
        if ((int) Db::value('SELECT COUNT(*) FROM login_attempts WHERE bucket = ? AND succeeded = 0 AND created_at > UTC_TIMESTAMP(6) - INTERVAL 15 MINUTE', [$bucket]) >= 30) {
            throw new HttpError(429, 'Too many attempts. Please wait a few minutes and try again.');
        }
        $bk = preg_match('/^[A-Za-z0-9_-]{40,64}$/', $token) ? Db::one('SELECT * FROM bookings WHERE link_token_hash = ?' . ($lock ? ' FOR UPDATE' : ''), [hash('sha256', $token)]) : null;
        if (!$bk) {
            Db::run('INSERT INTO login_attempts (bucket, succeeded) VALUES (?, 0)', [$bucket]);
            throw new HttpError(404, 'This booking link is not valid. It may have been replaced by a newer link: please use the latest email from CRDC, or contact us.');
        }
        return Db::out('bookings', $bk);
    }

    private static function expiredNow(array $bk): bool
    {
        return in_array($bk['status'], self::LINK_OPEN, true) && $bk['status'] !== 'partially_paid' && $bk['link_expires_at'] && strtotime($bk['link_expires_at']) <= time();
    }

    public static function client(array $cfg): never
    {
        $b = Http::json();
        $token = (string) ($b['token'] ?? '');
        match ((string) ($b['action'] ?? '')) {
            'view' => Http::send(self::clientView($token)),
            'request_changes' => Http::send(self::requestChanges($token, (string) ($b['message'] ?? ''))),
            'pay' => Http::send(self::pay($token, filter_var($b['full'] ?? false, FILTER_VALIDATE_BOOLEAN))),
            'verify' => Http::send(self::verify($token, $b)),
            'confirm_free' => Http::send(self::confirmFree($token)),
            default => throw new HttpError(400, 'Unknown action'),
        };
    }

    private static function clientView(string $token): array
    {
        $bk = Db::tx(function () use ($token) {
            $bk = self::byToken($token, true);
            if (self::expiredNow($bk)) return Ctx::asService(fn() => Store::update('bookings', $bk['id'], ['status' => 'expired']));
            $ch = [];
            if (in_array($bk['status'], ['link_generated', 'link_sent'], true)) $ch['status'] = 'viewed';
            if (!$bk['link_viewed_at']) $ch['link_viewed_at'] = Db::isoOut(Db::now());
            $bk['_seen'] = (int) $bk['client_version'];
            if ((int) $bk['client_version'] !== (int) $bk['version']) $ch['client_version'] = (int) $bk['version'];
            if ($ch) {
                $seen = $bk['_seen'];
                $bk = Ctx::asService(fn() => Store::update('bookings', $bk['id'], $ch));
                $bk['_seen'] = $seen;
                if (isset($ch['status'])) Activity::log(['actor' => null, 'action' => 'custom_booking.viewed', 'section' => 'bookings', 'entity' => 'booking', 'entity_id' => $bk['id'], 'status' => 'viewed']);
            }
            return $bk;
        });
        return self::publicView($bk, (int) ($bk['_seen'] ?? $bk['client_version']));
    }

    /** Only what the client needs: no ids, no notes, no staff names. */
    private static function publicView(array $bk, int $seenVersion): array
    {
        $s = Booking::settings();
        $site = json_decode((string) (Db::value("SELECT value FROM site_settings WHERE `key` = 'site'") ?? '{}'), true) ?: [];
        $policy = json_decode((string) (Db::value("SELECT value FROM site_settings WHERE `key` = 'booking_policy'") ?? 'null'), true);
        $updates = [];
        foreach ((array) ($bk['change_log'] ?? []) as $c) if ((int) ($c['version'] ?? 0) > $seenVersion && $seenVersion > 0) $updates[] = ['at' => $c['at'], 'changes' => $c['changes']];
        $paid = (int) $bk['paid_paise'];
        $confirmed = in_array($bk['status'], ['confirmed', 'completed'], true);
        return [
            'status' => $bk['status'],
            'reference' => $confirmed || $paid > 0 ? $bk['code'] : null,
            'title' => $bk['title'], 'service' => $bk['service_title'], 'description' => $bk['description'],
            'client' => ['name' => $bk['customer_name'], 'email' => $bk['customer_email']],
            'starts_at' => $bk['starts_at'], 'ends_at' => $bk['ends_at'], 'duration_min' => $bk['duration_min'], 'timezone' => $s['timezone'],
            'mode' => $bk['mode'], 'meeting_details' => $bk['meeting_details'], 'meeting_link' => $confirmed ? $bk['meeting_link'] : null,
            'special_instructions' => $bk['special_instructions'],
            'currency' => $bk['currency'], 'pricing' => array_intersect_key((array) $bk['pricing'], array_flip(['subtotal_paise', 'discount_paise', 'discount_type', 'discount_value', 'tax_label', 'tax_percent', 'tax_paise', 'total_paise', 'payment_mode'])),
            'total_paise' => (int) $bk['amount_paise'], 'deposit_paise' => (int) $bk['deposit_paise'], 'paid_paise' => $paid,
            'balance_paise' => max(0, (int) $bk['amount_paise'] - $paid), 'due_now_paise' => in_array($bk['status'], self::LINK_OPEN, true) ? self::dueNow($bk) : 0,
            'payment_terms' => $bk['payment_terms'], 'payment_deadline' => $bk['payment_deadline'], 'link_expires_at' => $bk['link_expires_at'],
            'policy' => [
                'cancel_hours' => (int) $s['cancel_hours'], 'reschedule_hours' => (int) $s['reschedule_hours'],
                'text' => is_array($policy) ? ($policy['text'] ?? null) : (is_string($policy) ? $policy : null),
            ],
            'updates' => $updates,
            'change_requested' => $bk['status'] === 'change_requested',
            'contact' => ['email' => $site['email'] ?? Mail::adminEmail(), 'phone' => $site['phone'] ?? null, 'whatsapp' => $site['whatsapp'] ?? null],
            'can_pay' => in_array($bk['status'], self::LINK_OPEN, true) && self::dueNow($bk) > 0 && !self::pastDeadline($bk),
            'past_deadline' => self::pastDeadline($bk),
            'payments_online' => (string) (self::$cfg['razorpay']['key_id'] ?? '') !== '',
        ];
    }

    private static function pastDeadline(array $bk): bool
    {
        return $bk['payment_deadline'] && strtotime($bk['payment_deadline']) < time() && (int) $bk['paid_paise'] === 0;
    }

    private static function requestChanges(string $token, string $message): array
    {
        $msg = self::text($message, 2000);
        if ($msg === null) self::bad('Tell CRDC what you would like to change');
        $bk = Db::tx(function () use ($token, $msg) {
            $bk = self::byToken($token, true);
            if (!in_array($bk['status'], self::LINK_OPEN, true) || self::expiredNow($bk)) self::bad('This booking can no longer be changed online. Please contact CRDC.');
            $list = is_array($bk['client_messages']) ? $bk['client_messages'] : [];
            if (count(array_filter($list, fn($m) => strtotime($m['at'] ?? '') > time() - 86400)) >= 5) self::bad('You have sent several requests today. CRDC will reply soon.');
            $list[] = ['at' => gmdate('c'), 'message' => $msg];
            $row = Ctx::asService(fn() => Store::update('bookings', $bk['id'], ['client_messages' => array_slice($list, -30)] + ($bk['status'] !== 'partially_paid' ? ['status' => 'change_requested'] : [])));
            Activity::log(['actor' => null, 'action' => 'custom_booking.change_request', 'section' => 'bookings', 'entity' => 'booking', 'entity_id' => $bk['id'], 'status' => $row['status'], 'detail' => ['message' => $msg]]);
            return $row;
        });
        self::tellStaff($bk, 'Change requested: ' . $bk['title'], $bk['customer_name'] . ': ' . mb_substr($msg, 0, 300));
        Mail::about('custom.changes', 'bookings', $bk['id']);
        if (Mail::adminEmail()) Mail::send(Mail::adminEmail(), 'Client asked for changes — ' . $bk['title'], Mail::rows([['Client', $bk['customer_name'] . ' <' . $bk['customer_email'] . '>'], ['Booking', $bk['title']], ['When', Mail::istTime($bk['starts_at'])], ['Request', $msg]])
            . Mail::button(Mail::siteUrl('admin/bookings.html?custom=' . $bk['id']), 'Open the booking'));
        return self::publicView($bk, (int) $bk['version']);
    }

    /** Notify the person who made the booking, the one it is assigned to, and the administrators (in the admin area). */
    private static function tellStaff(array $bk, string $title, string $body): void
    {
        $ids = array_column(Db::all("SELECT id FROM profiles WHERE role = 'admin' AND is_active = 1"), 'id');
        foreach ([$bk['created_by'] ?? null, $bk['assigned_to'] ?? null] as $x) if ($x) $ids[] = $x;
        foreach (array_unique($ids) as $id) Ctx::asService(fn() => Hooks::notify($id, $title, $body, 'admin/bookings.html?custom=' . $bk['id']));
    }

    private static function pay(string $token, bool $full): array
    {
        [$bk, $amount, $part] = Db::tx(function () use ($token, $full) {
            Booking::settings(true);
            $bk = self::byToken($token, true);
            if (self::expiredNow($bk)) self::bad('This booking link has expired. Please contact CRDC for a new one.');
            if (!in_array($bk['status'], self::LINK_OPEN, true)) self::bad('This booking is not awaiting payment.');
            if (self::pastDeadline($bk)) self::bad('The payment deadline has passed. Please contact CRDC.');
            if ($bk['starts_at'] && strtotime($bk['starts_at']) <= time()) self::bad('This session has already started. Please contact CRDC.');
            if (Booking::overlaps(Db::utc($bk['starts_at']), Db::utc($bk['blocked_until']), $bk['id'])) self::bad('This time is no longer available. Please contact CRDC.');
            $paid = (int) $bk['paid_paise'];
            $total = (int) $bk['amount_paise'];
            $due = self::dueNow($bk);
            if ($due <= 0) self::bad('Nothing is due on this booking.');
            $part = $paid > 0 ? 'balance' : (($bk['pricing']['payment_mode'] ?? 'full') === 'deposit' && !$full ? 'deposit' : 'full');
            $amount = $part === 'full' ? $total - $paid : $due;
            if ($bk['status'] !== 'partially_paid') $bk = Ctx::asService(fn() => Store::update('bookings', $bk['id'], ['status' => 'awaiting_payment']));
            return [$bk, $amount, $part];
        });
        $order = Razorpay::createOrder($amount, $bk['currency'], $bk['code'], ['purpose' => 'booking', 'ref_id' => $bk['id'], 'part' => $part]);
        Ctx::asService(fn() => Store::insert('payments', [
            'user_id' => $bk['user_id'], 'purpose' => 'booking', 'ref_id' => $bk['id'], 'part' => $part, 'amount_paise' => $amount, 'currency' => $bk['currency'], 'razorpay_order_id' => $order['id'],
        ]));
        return ['status' => 'awaiting_payment', 'part' => $part, 'checkout' => [
            'key' => Razorpay::keyId(), 'order_id' => $order['id'], 'amount' => $amount, 'currency' => $bk['currency'], 'name' => 'CRDC',
            'description' => mb_substr($bk['title'], 0, 200) . ($part === 'deposit' ? ' — advance' : ($part === 'balance' ? ' — balance' : '')),
            'prefill' => ['email' => $bk['customer_email'], 'name' => $bk['customer_name'], 'contact' => (string) $bk['customer_phone']],
        ]];
    }

    /** Check the payment with Razorpay on the server, exactly as payments-verify does, then confirm. */
    private static function verify(string $token, array $b): array
    {
        $bk = self::byToken($token);
        $orderId = (string) ($b['razorpay_order_id'] ?? '');
        $paymentId = (string) ($b['razorpay_payment_id'] ?? '');
        $signature = (string) ($b['razorpay_signature'] ?? '');
        if ($orderId === '' || $paymentId === '' || $signature === '') self::bad('Incomplete payment response');
        $p = Db::find('payments', 'razorpay_order_id', $orderId);
        if (!$p || $p['purpose'] !== 'booking' || $p['ref_id'] !== $bk['id']) throw new HttpError(404, 'Payment not found');
        if (!Razorpay::verifyCheckoutSignature($orderId, $paymentId, $signature)) {
            Db::run("UPDATE payments SET status = 'failed', raw = ? WHERE id = ? AND status = 'created'", [json_encode(['reason' => 'bad_signature', 'paymentId' => $paymentId]), $p['id']]);
            self::bad('Payment could not be verified. If money was deducted, it will be refunded automatically by the bank or by CRDC.');
        }
        $rp = Razorpay::fetchPayment($paymentId);
        if (($rp['order_id'] ?? '') !== $orderId || (int) ($rp['amount'] ?? -1) !== (int) $p['amount_paise'] || ($rp['currency'] ?? '') !== $p['currency']) self::bad('Payment details do not match this booking');
        if (($rp['status'] ?? '') === 'authorized') $rp = Razorpay::capturePayment($paymentId, (int) $p['amount_paise'], $p['currency']);
        if (($rp['status'] ?? '') !== 'captured') return ['status' => 'pending', 'message' => 'Your payment is still being processed by the bank. You will receive an email as soon as it is confirmed.'];
        Payments::finalize($orderId, $paymentId, $rp['method'] ?? null);
        Db::run('UPDATE payments SET raw = ? WHERE id = ?', [json_encode($rp, JSON_UNESCAPED_UNICODE), $p['id']]);
        Payments::afterPayment($p['id']);
        $fresh = Db::find('bookings', 'id', $bk['id']);
        return ['status' => 'paid', 'booking' => self::publicView($fresh, (int) $fresh['version'])];
    }

    /** A booking with nothing to pay: the client's confirmation is enough. */
    private static function confirmFree(string $token): array
    {
        $bk = Db::tx(function () use ($token) {
            Booking::settings(true);
            $bk = self::byToken($token, true);
            if ((int) $bk['amount_paise'] !== 0) self::bad('This booking needs payment to be confirmed.');
            if (!in_array($bk['status'], self::LINK_OPEN, true) || self::expiredNow($bk)) self::bad('This booking cannot be confirmed now. Please contact CRDC.');
            if (Booking::overlaps(Db::utc($bk['starts_at']), Db::utc($bk['blocked_until']), $bk['id'])) self::bad('This time is no longer available. Please contact CRDC.');
            return Ctx::asService(fn() => Store::update('bookings', $bk['id'], ['status' => 'confirmed', 'payment_status' => 'not_required', 'confirmed_at' => Db::isoOut(Db::now())]));
        });
        self::confirmedMessages($bk, null);
        return ['status' => 'confirmed', 'booking' => self::publicView($bk, (int) $bk['version'])];
    }

    // ===================================================== after payment ==
    /** Called by Payments::finalize (inside its transaction) for a verified payment on a custom booking. */
    public static function applyPayment(array $bk, array $p): array
    {
        $amount = (int) $p['amount_paise'];
        if (in_array($bk['status'], ['cancelled', 'refunded'], true) || !Booking::canConfirm($bk)) {
            return Db::updateRow('bookings', 'id', $bk['id'], ['payment_status' => 'refund_pending', 'paid_paise' => (int) $bk['paid_paise'] + $amount,
                'admin_notes' => trim(($bk['admin_notes'] ?? '') . "\nPayment arrived but the booking was cancelled or its time was taken. Refund required.")]);
        }
        $paid = (int) $bk['paid_paise'] + $amount;
        $full = $paid >= (int) $bk['amount_paise'];
        return Db::updateRow('bookings', 'id', $bk['id'], [
            'paid_paise' => $paid, 'payment_status' => $full ? 'paid' : 'partially_paid',
            'status' => $full ? 'confirmed' : 'partially_paid',
            'confirmed_at' => $full ? ($bk['confirmed_at'] ?? Db::now()) : $bk['confirmed_at'],
        ]);
    }

    /** Emails and notifications once a custom booking is paid (Payments::afterPayment), sent once per payment. */
    public static function confirmedMessages(array $bk, ?array $p, ?string $invoice = null): void
    {
        $P = fn($v) => Mail::rupees((int) $v, $bk['currency']);
        $full = in_array($bk['status'], ['confirmed', 'completed'], true);
        $balance = max(0, (int) $bk['amount_paise'] - (int) $bk['paid_paise']);
        $url = self::linkUrl($bk);
        Mail::about('custom.paid', 'bookings', $bk['id']);
        Mail::send($bk['customer_email'], $full ? 'Your booking is confirmed — ' . $bk['code'] : 'Advance received — ' . $bk['title'],
            '<p>Dear ' . Mail::esc($bk['customer_name']) . ',</p><p>' . ($full ? 'Thank you. Your booking with CRDC is confirmed.' : 'Thank you. Your advance payment is received and your time is reserved. The balance is due as agreed.') . '</p>'
            . Mail::rows([['Booking reference', $bk['code']], ['Booking', $bk['title']], ['Date & time (IST)', Mail::istTime($bk['starts_at'])], ['Duration', $bk['duration_min'] . ' minutes'],
                ['Meeting', $bk['mode'] === 'online' ? 'Online' . ($full && $bk['meeting_link'] ? ': ' . $bk['meeting_link'] : '') : ($bk['meeting_details'] ?: 'In person')],
                ['Paid now', $p ? $P($p['amount_paise']) : 'No payment needed'], ['Total paid', $P($bk['paid_paise'])], ['Balance', $balance ? $P($balance) : 'Nothing more to pay'], ['Invoice', $invoice]])
            . ($url ? Mail::button($url, 'View your booking') : ''));
        $what = ($full ? 'Confirmed: ' : 'Advance paid: ') . $bk['title'];
        $body = $bk['customer_name'] . ' · ' . Mail::istTime($bk['starts_at']) . ($p ? ' · ' . $P($p['amount_paise']) : '');
        self::tellStaff($bk, $what, $body);
        if (Mail::adminEmail()) Mail::send(Mail::adminEmail(), $what . ' (' . $bk['code'] . ')', Mail::rows([['Client', $bk['customer_name'] . ' <' . $bk['customer_email'] . '>'],
            ['When', Mail::istTime($bk['starts_at'])], ['Paid', $p ? $P($p['amount_paise']) : '—'], ['Total paid', $P($bk['paid_paise'])], ['Balance', $P($balance)]])
            . Mail::button(Mail::siteUrl('admin/bookings.html?custom=' . $bk['id']), 'Open the booking'));
        foreach ([$bk['created_by'] ?? null, $bk['assigned_to'] ?? null] as $sid) {
            if (!$sid) continue;
            $em = Db::value("SELECT u.email FROM users u JOIN profiles p ON p.id = u.id WHERE u.id = ? AND p.role <> 'admin' AND p.is_active = 1", [$sid]);
            if ($em && $em !== Mail::adminEmail()) Mail::send((string) $em, $what, Mail::rows([['Client', $bk['customer_name']], ['When', Mail::istTime($bk['starts_at'])], ['Total paid', $P($bk['paid_paise'])]]));
        }
        if ($bk['user_id']) Ctx::asService(fn() => Hooks::notify($bk['user_id'], $full ? 'Booking confirmed' : 'Advance received', $bk['title'] . ' · ' . $bk['code'], 'customer/bookings.html'));
    }

    /** Links past their expiry free their time (cron). */
    public static function expireLinks(): void
    {
        Db::run("UPDATE bookings SET status = 'expired' WHERE kind = 'custom' AND status IN ('link_generated','link_sent','viewed','change_requested','awaiting_payment') AND link_expires_at IS NOT NULL AND link_expires_at <= UTC_TIMESTAMP(6)");
    }

    // ---------------------------------------------------------- helpers --
    private static function text(mixed $v, int $max): ?string
    {
        if ($v === null || !is_scalar($v)) return null;
        $s = mb_substr(trim((string) $v), 0, $max);
        return $s === '' ? null : $s;
    }

    /** Rich text from the writing editor: kept as written; the pages sanitise it before showing it (DOMPurify). */
    private static function html(mixed $v): ?string
    {
        $s = self::text($v, 60000);
        if ($s === null) return null;
        // Remove the obviously dangerous parts on the server as well.
        $s = preg_replace('#<(script|style|iframe|object|embed|form)\b[^>]*>.*?</\1>#is', '', $s);
        return preg_replace('#\son\w+\s*=\s*("[^"]*"|\'[^\']*\'|[^\s>]+)#i', '', (string) $s);
    }
}
