<?php
// FILE #1007 · API: defaults and the database triggers (guards, notifications, totals) · see docs/FILE-MAP.md
declare(strict_types=1);

namespace Crdc;

/**
 * What the PostgreSQL defaults and triggers did, run on every write: from the
 * data API and from server code alike (Store::insert / Store::update).
 */
final class Hooks
{
    private const CODES = [
        'bookings' => ['code', 'CRDC-B'], 'orders' => ['code', 'CRDC-O'], 'requests' => ['code', 'CRDC-R'],
        'quotes' => ['number', 'CRDC-Q'], 'course_registrations' => ['code', 'CRDC-E'], 'payment_links' => ['code', 'CRDC-L'],
        'collaboration_requests' => ['code', 'CRDC-C'],
    ];

    private const JSON_DEFAULTS = [
        'profiles' => ['address' => '{}'],
        'site_settings' => ['value' => '{}'],
        'entries' => ['gallery' => '[]', 'tags' => '[]', 'data' => '{}'],
        'services' => ['modes' => '["online","in_person"]'],
        'booking_settings' => ['daily_breaks' => '[{"start":"13:00","end":"14:00"}]'],
        'bookings' => ['attachments' => '[]'],
        'artworks' => ['images' => '[]'],
        'collaborators' => ['social' => '[]', 'photos' => '[]', 'videos' => '[]', 'works' => '[]'],
        'artwork_series' => ['photos' => '[]', 'videos' => '[]', 'related_research' => '[]', 'related_artworks' => '[]'],
        'orders' => ['items' => '[]', 'shipping_address' => '{}', 'tracking' => '{}'],
        'requests' => ['data' => '{}', 'attachments' => '[]'],
        'quotes' => ['items' => '[]', 'tax' => '{}'],
        'quote_payments' => ['file' => '{}'],
        'request_updates' => ['images' => '[]'],
        'invoices' => ['billed_to' => '{}', 'items' => '[]', 'tax' => '{}'],
    ];

    private static function raise(string $msg): never
    {
        throw new HttpError(400, $msg, 'P0001');
    }

    /** Column defaults that MySQL cannot express (uuid ids, codes, JSON). */
    public static function defaults(string $table, array $row): array
    {
        $cols = Db::columns($table);
        if (isset($cols['id']) && $cols['id'] === 'string' && empty($row['id'])) $row['id'] = Db::uuid();
        if (isset(self::CODES[$table])) {
            [$col, $prefix] = self::CODES[$table];
            if (empty($row[$col])) $row[$col] = Db::shortCode($prefix);
        }
        foreach (self::JSON_DEFAULTS[$table] ?? [] as $col => $json) {
            if (!array_key_exists($col, $row) || $row[$col] === null) $row[$col] = json_decode($json, true);
        }
        return $row;
    }

    // ------------------------------------------------------- before insert --
    public static function beforeInsert(string $table, array $row): array
    {
        $row = self::defaults($table, $row);
        $row = self::checkBooking($table, $row);
        $row = self::checkTax($table, [], $row);
        switch ($table) {
            case 'advance_posts':
                $row = Advance::beforeInsert($row);
                break;
            case 'requests':        // requests_guard
                $n = (int) Db::value('SELECT COUNT(*) FROM requests WHERE email = ? AND created_at > UTC_TIMESTAMP(6) - INTERVAL 1 HOUR', [(string) ($row['email'] ?? '')]);
                if ($n >= 5) self::raise('Too many submissions. Please try again later.');
                if (strlen(json_encode($row['data'] ?? [])) > 20000) self::raise('Submission is too large');
                if (is_array($row['attachments'] ?? null) && count($row['attachments']) > 10) self::raise('Too many attachments');
                if (!Ctx::isStaff()) { $row['status'] = 'new'; $row['admin_notes'] = null; }
                if (!Ctx::$service) unset($row['project']);   // saved only through functions/v1/commission
                // A collaborator's artwork takes enquiries only when the administrator allows it.
                if (($row['kind'] ?? '') === 'artwork_enquiry') {
                    $d = is_array($row['data'] ?? null) ? $row['data'] : (array) ($row['data'] ?? []);
                    $a = is_string($d['artwork'] ?? null) ? Db::one('SELECT collaborator_id FROM artworks WHERE slug = ?', [$d['artwork']]) : null;
                    if ($a && !Artworks::mayEnquire($a)) self::raise('Enquiries are not open for this artwork');
                }
                break;
            case 'quotes':
                $row = Quotes::calc($row);
                break;
            case 'quote_payments':  // quote_payments_guard
                $q = Db::find('quotes', 'id', $row['quote_id'] ?? '');
                if (!$q) self::raise('Quotation not found');
                if (!Ctx::$service && !Ctx::can('requests.receipts')) {
                    $uid = Ctx::uid();
                    if ($q['user_id'] !== $uid) self::raise('Not your quotation');
                    if (!in_array($q['status'], ['accepted', 'deposit_paid'], true)) self::raise('This quotation is not awaiting payment');
                    $n = (int) Db::value('SELECT COUNT(*) FROM quote_payments WHERE user_id = ? AND created_at > UTC_TIMESTAMP(6) - INTERVAL 1 DAY', [$uid]);
                    if ($n >= 10) self::raise('Too many receipts today. Please contact us.');
                    $row['user_id'] = $uid;
                    $row['status'] = 'submitted';
                    $row['admin_note'] = null;
                    $row['reviewed_by'] = null;
                    $row['reviewed_at'] = null;
                    $path = (string) (is_array($row['file'] ?? null) ? ($row['file']['path'] ?? '') : '');
                    if (!str_starts_with($path, $uid . '/')) self::raise('Please attach the payment receipt');
                } else {
                    $row['user_id'] = $row['user_id'] ?? $q['user_id'];
                }
                Db::run("UPDATE requests SET stage = 'payment_review' WHERE id = ? AND COALESCE(stage, 'accepted') IN ('accepted', 'payment_requested')", [$q['request_id']]);
                break;
            case 'request_updates': // request_updates_notify
                $r = Db::find('requests', 'id', $row['request_id'] ?? '');
                if (!$r) self::raise('Request not found');
                $row['created_by'] = Ctx::uid();
                if (($row['stage'] ?? null) === null) $row['stage'] = $r['stage'];
                Notify::requestClient($r, 'request.update', 'New progress update', trim((string) ($row['title'] ?? '')) !== '' ? (string) $row['title'] : 'The studio shared an update on your request.');
                break;
            case 'invoices':
                $row = Quotes::invoiceTax($row);
                break;
            case 'artworks':
                $row = Artworks::beforeWrite(null, $row);
                break;
            case 'collaborators':
                $row = Collaborators::beforeWrite(null, $row);
                break;
            case 'site_settings':
                $row = self::cleanSetting($row);
                break;
        }
        return $row;
    }

    /** The homepage design is cleaned on every write, the administrator's included (Design.php). */
    /** Booking availability, services and consultants: values the database checks cannot express. */
    private static function checkBooking(string $table, array $r): array
    {
        $time = fn($v) => is_string($v) && preg_match('/^([01]\d|2[0-3]):[0-5]\d(:[0-5]\d)?$/', $v);
        switch ($table) {
            case 'services':
                if (array_key_exists('start_times', $r) && $r['start_times'] !== null) {
                    $t = is_array($r['start_times']) ? array_values(array_unique(array_map(fn($x) => substr((string) $x, 0, 5), $r['start_times']))) : null;
                    if ($t === null || count($t) > 48 || array_filter($t, fn($x) => !$time($x))) self::raise('Start times must be like 10:00, 14:30');
                    sort($t);
                    $r['start_times'] = $t ?: null;
                }
                if (isset($r['age_min'], $r['age_max']) && $r['age_min'] !== null && $r['age_max'] !== null && (int) $r['age_min'] > (int) $r['age_max']) self::raise('The minimum age must not be above the maximum age');
                if (!empty($r['consultant_id']) && !Db::value('SELECT 1 FROM consultants WHERE id = ?', [$r['consultant_id']])) self::raise('Consultant not found');
                if (array_key_exists('consultant_id', $r) && $r['consultant_id'] === '') $r['consultant_id'] = null;
                break;
            case 'availability_rules':
                if (isset($r['start_time'], $r['end_time']) && (!$time($r['start_time']) || !$time($r['end_time']))) self::raise('Times must be like 10:00');
                break;
            case 'availability_exceptions':
                if (!empty($r['end_date']) && isset($r['date']) && (string) $r['end_date'] < (string) $r['date']) self::raise('The end date must not be before the start date');
                if (!empty($r['end_date']) && isset($r['date']) && (new \DateTimeImmutable((string) $r['date']))->diff(new \DateTimeImmutable((string) $r['end_date']))->days > 366) self::raise('A blocked period can be at most a year');
                if (($r['kind'] ?? '') !== 'custom' && (($r['start_time'] ?? null) === null) !== (($r['end_time'] ?? null) === null)) self::raise('A blocked time slot needs a start and an end time');
                if (!empty($r['start_time']) && !empty($r['end_time']) && (string) $r['end_time'] <= (string) $r['start_time']) self::raise('The end time must be after the start time');
                if (!empty($r['consultant_id']) && ($r['kind'] ?? '') === 'custom') self::raise('Extra hours are for the studio or a service; a consultant’s own hours are their weekly hours');
                if (!empty($r['yearly']) && !empty($r['consultant_id'])) self::raise('Yearly dates are for holidays of the whole studio');
                foreach (['consultant_id' => 'consultants', 'service_id' => 'services'] as $c => $t) {
                    if (array_key_exists($c, $r) && $r[$c] === '') $r[$c] = null;
                    if (!empty($r[$c]) && !Db::value("SELECT 1 FROM $t WHERE id = ?", [$r[$c]])) self::raise('Not found: ' . $c);
                }
                break;
            case 'booking_settings':
                if (($r['release_mode'] ?? '') === 'custom' && empty($r['release_until'])) self::raise('Choose the date bookings are open until');
                if (isset($r['timezone'])) { try { new \DateTimeZone((string) $r['timezone']); } catch (\Throwable) { self::raise('Unknown time zone'); } }
                break;
            case 'consultants':
                if (trim((string) ($r['name'] ?? '')) === '') self::raise('Enter the consultant’s name');
                if (!empty($r['email']) && !filter_var($r['email'], FILTER_VALIDATE_EMAIL)) self::raise('Enter a valid email address');
                break;
        }
        return $r;
    }

    private static function cleanSetting(array $row): array
    {
        $key = $row['key'] ?? null;
        $v = $row['value'] ?? [];
        $v = is_string($v) ? json_decode($v, true) : $v;
        if (is_string($key) && Design::isKey($key)) $row['value'] = Design::clean($v, Design::pageOf($key));   // homepage, Artwork and Gallery designs
        elseif ($key === Fonts::TYPO_KEY) $row['value'] = Fonts::cleanTypography($v);   // only real weights and styles
        elseif ($key === Fonts::KEY) $row['value'] = Fonts::manifest();                // the font list is always the server's own
        elseif ($key === Sessions::KEY) $row['value'] = Sessions::clean($v);           // inactivity sign-out: 5 to 480 minutes
        elseif ($key === Sessions::SLIDES) $row['value'] = Sessions::cleanSlides($v);  // sign-in slideshow: the site's own pictures only
        elseif ($key === Sessions::LAYOUT) $row['value'] = Sessions::cleanLayout($v);  // sign-in pages: where the links were dragged
        elseif ($key === Advance::KEY) $row['value'] = Advance::cleanSettings($v);       // homepage pop-ups: timings and frequency
        elseif ($key === Gallery::SHOWCASE) $row['value'] = Gallery::cleanShowcase($v);  // homepage slideshows: ids and timings only
        return $row;
    }

    // ------------------------------------------------------- before update --
    /** $new is the full row after the change; returns it, possibly adjusted. */
    /** GST treatment, HSN/SAC code and rate on services, artworks and courses: only an approved code, at its approved rate. */
    public const TAX_COLS = ['services' => 'sac', 'artworks' => 'hsn', 'courses' => 'sac'];
    private static function checkTax(string $table, array $old, array $new): array
    {
        $code = self::TAX_COLS[$table] ?? null;
        if (!$code) return $new;
        $cols = ['tax_treatment', $code, 'gst_rate'];
        $was = array_intersect_key($old, array_flip($cols));
        $now = array_intersect_key($new, array_flip($cols));
        if (!Store::diff($was, $now) || ($new['tax_treatment'] ?? null) === null) return $new;
        [$new['tax_treatment'], $new[$code], $new['gst_rate']] = Tax::config($new['tax_treatment'], $new[$code] ?? null, $new['gst_rate'] ?? null, 'GST');
        return $new;
    }

    public static function beforeUpdate(string $table, array $old, array $new): array
    {
        $new = self::checkBooking($table, $new);
        $new = self::checkTax($table, $old, $new);
        switch ($table) {
            case 'advance_posts':
                $new = Advance::beforeUpdate($old, $new);
                break;
            case 'artworks':
                $new = Artworks::beforeWrite($old, $new);
                break;
            case 'collaborators':
                $new = Collaborators::beforeWrite($old, $new);
                break;
            case 'site_settings':
                $new = self::cleanSetting($new);
                break;
            case 'profiles':        // profiles_guard
                if (!Ctx::$service && array_key_exists('address', $new) && Store::diff(['a' => $old['address'] ?? null], ['a' => $new['address']])) {
                    $new['address'] = Address::clean($new['address']);   // known fields, PIN code check, map location only with consent
                }
                $det = ['first_name', 'middle_name', 'last_name', 'birth_date', 'phone', 'education', 'discipline'];
                if (!Ctx::$service && Store::diff(array_intersect_key($old, array_flip($det)), array_intersect_key($new, array_flip($det)))) {
                    $chk = Accounts::details(array_intersect_key($new, array_flip($det)) + ['no_middle_name' => true], false);
                    $new = array_merge($new, $chk);
                    foreach ($det as $k) if (!array_key_exists($k, $chk) && trim((string) ($new[$k] ?? '')) === '') $new[$k] = null;
                }
                if (($new['role'] ?? null) !== ($old['role'] ?? null) && !Ctx::$service && !Ctx::isAdmin()) {
                    self::raise('Only an administrator can change roles');
                }
                foreach (['permissions', 'designation', 'staff_type', 'is_active', 'password_change_required', 'deleted_at'] as $col) {
                    if (Store::diff([$col => $old[$col] ?? null], [$col => $new[$col] ?? null]) && !Ctx::$service && !Ctx::isAdmin()) self::raise('Only an administrator can change staff details');
                }
                if (($old['role'] ?? null) === 'admin' && Store::diff(['a' => (bool) ($old['is_active'] ?? true)], ['a' => (bool) ($new['is_active'] ?? true)])) self::raise('The administrator account cannot be deactivated');
                break;
            case 'requests':        // requests_stage_notify
                if (($new['stage'] ?? null) !== ($old['stage'] ?? null)) {
                    $new['stage_changed_at'] = Db::isoOut(Db::now());
                    if ($new['stage'] === 'delivered') $new['status'] = 'completed';
                    if (in_array($new['stage'], ['in_progress', 'drying', 'packaging', 'out_for_delivery', 'delivered'], true)) {
                        // The client hears by email too, signed in or not (master plan 4: commission status changes).
                        Notify::requestClient($new, 'request.stage', self::stageLabel($new['stage']), 'Your ' . (Functions::KIND_LABEL[$new['kind']] ?? 'request') . ' is now at this stage: ' . self::stageLabel($new['stage']) . '.');
                    }
                } elseif (($new['status'] ?? null) !== ($old['status'] ?? null) && in_array($new['status'], ['declined', 'completed'], true)) {
                    Notify::requestClient($new, 'request.' . $new['status'], $new['status'] === 'declined' ? 'Update on your request' : 'Your request is complete',
                        $new['status'] === 'declined' ? 'Thank you for writing to CRDC. Unfortunately we cannot take on this request. You are welcome to write to us again.' : 'Thank you. Your request with CRDC is now complete.');
                }
                break;
            case 'quotes':
                // Bank and payment details come only from the administrator: when other staff request a payment,
                // the administrator's saved details (Settings > Bank & payment details) are used.
                if (!Ctx::$service && !Ctx::isAdmin()) {
                    if (($new['payment_requested_at'] ?? null) !== ($old['payment_requested_at'] ?? null) && ($new['payment_requested_at'] ?? null) !== null) {
                        $pd = json_decode((string) (Db::value("SELECT value FROM site_settings WHERE `key` = 'payment_details'") ?? '{}'), true) ?: [];
                        $new['bank_details'] = trim((string) ($pd['bank_details'] ?? '')) ?: ($old['bank_details'] ?? null);
                        $new['payment_link'] = trim((string) ($pd['payment_link'] ?? '')) ?: ($old['payment_link'] ?? null);
                        if (!$new['bank_details'] && !$new['payment_link']) self::raise('The administrator has not saved bank or payment details yet');
                    } else {
                        $new['bank_details'] = $old['bank_details'] ?? null;
                        $new['payment_link'] = $old['payment_link'] ?? null;
                    }
                }
                $new = Quotes::calc($new);
                break;
            case 'quote_payments':  // quote_payments_review
                if ($new['status'] === $old['status']) break;
                if ($old['status'] !== 'submitted') self::raise('This receipt has already been reviewed');
                $new['reviewed_by'] = Ctx::uid();
                $new['reviewed_at'] = Db::isoOut(Db::now());
                $q = Db::find('quotes', 'id', $new['quote_id']);
                $r = Db::find('requests', 'id', $q['request_id']);
                if ($new['status'] === 'confirmed') {
                    $paid = (int) Db::value("SELECT COALESCE(SUM(amount_paise), 0) FROM quote_payments WHERE quote_id = ? AND status = 'confirmed' AND id <> ?", [$q['id'], $new['id']]) + (int) $new['amount_paise'];
                    $status = $paid >= $q['total_paise'] ? 'paid' : ($paid >= $q['deposit_paise'] ? 'deposit_paid' : $q['status']);
                    if ($status !== $q['status']) Store::update('quotes', $q['id'], ['status' => $status]);
                    if (in_array($r['stage'] ?? 'accepted', ['accepted', 'payment_requested', 'payment_review'], true)) {
                        Store::update('requests', $r['id'], ['status' => 'in_progress', 'stage' => $r['kind'] === 'commission' ? 'in_progress' : 'payment_confirmed']);
                    }
                    self::notify($new['user_id'], 'Payment confirmed', 'We have received ' . Mail::rupees((int) $new['amount_paise']) . ' for ' . $q['number'] . '. Thank you.', 'customer/requests.html');
                } elseif ($new['status'] === 'rejected') {
                    $others = (int) Db::value("SELECT COUNT(*) FROM quote_payments WHERE quote_id = ? AND status = 'submitted' AND id <> ?", [$q['id'], $new['id']]);
                    if (($r['stage'] ?? null) === 'payment_review' && $others === 0) Store::update('requests', $r['id'], ['stage' => 'payment_requested']);
                    $note = trim((string) ($new['admin_note'] ?? ''));
                    self::notify($new['user_id'], 'Receipt could not be confirmed', $note !== '' ? $note : 'Please check the payment and upload the receipt again, or contact us.', 'customer/requests.html');
                }
                break;
        }
        return $new;
    }

    // -------------------------------------------------------- after update --
    public static function afterUpdate(string $table, array $old, array $new): void
    {
        if ($table === 'profiles') {   // deactivated or no longer staff: signed out everywhere at once
            $on = fn($v) => !in_array($v, [false, 0, '0', 'false'], true);
            $off = !$on($new['is_active'] ?? true) && $on($old['is_active'] ?? true);
            if ($off) Db::run('DELETE FROM auth_sessions WHERE user_id = ?', [$new['id']]);
        }
        if ($table === 'bookings') Completion::decided($old, $new);   // approved or rejected: the client is told
        if ($table === 'quotes' && ($new['status'] ?? null) === 'sent' && ($old['status'] ?? null) === 'draft') {
            Db::run("UPDATE requests SET status = 'quoted' WHERE id = ? AND status IN ('new', 'reviewing', 'quoted')", [$new['request_id']]);
        }
        if ($table === 'quotes') {   // quotes_payment_requested
            if (($new['payment_requested_at'] ?? null) !== ($old['payment_requested_at'] ?? null) && $new['payment_requested_at'] !== null) {
                Db::run("UPDATE requests SET stage = 'payment_requested' WHERE id = ? AND COALESCE(stage, 'accepted') IN ('accepted', 'payment_review', 'payment_requested')", [$new['request_id']]);
                if ($new['user_id']) {
                    $part = match ($new['payment_part'] ?? null) { 'balance' => 'balance', 'full' => 'full payment', default => 'advance' };
                    self::notify($new['user_id'], 'Payment details added', $new['number'] . ': ' . $part . ' payment details are ready in your account.', 'customer/requests.html');
                }
            }
        }
    }

    public static function notify(?string $userId, string $title, ?string $body, ?string $link): void
    {
        // A booking made by staff for someone without an account has nobody to notify in the app (they get email).
        if ($userId === null || $userId === '') return;
        Db::insertRow('notifications', ['id' => Db::uuid(), 'user_id' => $userId, 'title' => $title, 'body' => $body, 'link' => $link]);
    }

    public static function stageLabel(?string $s): string
    {
        return match ($s) {
            'accepted' => 'Quotation accepted', 'payment_requested' => 'Payment requested', 'payment_review' => 'Receipt under review',
            'payment_confirmed' => 'Payment confirmed', 'in_progress' => 'Work in progress', 'drying' => 'Drying & waiting period',
            'packaging' => 'Packaging', 'out_for_delivery' => 'Out for delivery', 'delivered' => 'Delivered', default => (string) ($s ?? ''),
        };
    }
}

/** Writes from server code: run the same defaults and triggers as data-API writes. */
final class Store
{
    public static function insert(string $table, array $row): array
    {
        $row = Hooks::beforeInsert($table, $row);
        return Db::insertRow($table, $row);
    }

    /** Update one row by primary key; returns the new row. */
    public static function update(string $table, string $id, array $changes, bool $lock = true): ?array
    {
        $key = Db::primaryKey($table);
        $old = Db::find($table, $key, $id, $lock);
        if (!$old) return null;
        $new = Hooks::beforeUpdate($table, $old, array_merge($old, $changes));
        $diff = self::diff($old, $new);
        $row = Db::updateRow($table, $key, $id, $diff);
        Hooks::afterUpdate($table, $old, $row);
        return $row;
    }

    /** Columns whose value differs (compared in API form). */
    public static function diff(array $old, array $new): array
    {
        $out = [];
        foreach ($new as $k => $v) {
            if (!array_key_exists($k, $old) || self::norm($old[$k]) !== self::norm($v)) $out[$k] = $v;
        }
        return $out;
    }

    private static function norm(mixed $v): string
    {
        if (is_string($v) && preg_match('/^\d{4}-\d{2}-\d{2}[T ]\d{2}:\d{2}/', $v)) {
            try { return 't:' . Db::utc($v); } catch (\Throwable) { return 's:' . $v; }
        }
        return json_encode($v, JSON_UNESCAPED_UNICODE | JSON_PRESERVE_ZERO_FRACTION);
    }
}
