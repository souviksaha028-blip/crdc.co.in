<?php
// FILE #1037 · API: GST & Invoice (manual GST tax invoices and non-GST bills, HSN/SAC code table and imports) · see docs/FILE-MAP.md
declare(strict_types=1);

namespace Crdc;

/**
 * functions/v1/bills. Bills and HSN/SAC codes are never exposed through the data API: every read and
 * write comes through here.
 *
 *  - The bill type (GST tax invoice or non-GST bill) is chosen first and never changes.
 *  - Every total is recalculated here from the lines, whatever the browser sends.
 *  - CGST + SGST when the place of supply is CRDC's own state, IGST otherwise.
 *  - Issuing gives the next number in the bill's series for the financial year and freezes the bill:
 *    after that it can only be cancelled (by the administrator), never edited. Its number is kept.
 *  - GST tax invoices can only be issued by the administrator, and only once a GSTIN and state are saved
 *    in Settings > Bills. Until then every bill is a non-GST bill.
 *  - Codes and rates are never invented: each code row says where it came from and when it was verified.
 */
final class Bills
{
    public const RATES = [0.0, 0.25, 3.0, 5.0, 18.0, 40.0];
    public const STATES = ['Jammu and Kashmir' => '01', 'Himachal Pradesh' => '02', 'Punjab' => '03', 'Chandigarh' => '04', 'Uttarakhand' => '05',
        'Haryana' => '06', 'Delhi' => '07', 'Rajasthan' => '08', 'Uttar Pradesh' => '09', 'Bihar' => '10', 'Sikkim' => '11', 'Arunachal Pradesh' => '12',
        'Nagaland' => '13', 'Manipur' => '14', 'Mizoram' => '15', 'Tripura' => '16', 'Meghalaya' => '17', 'Assam' => '18', 'West Bengal' => '19',
        'Jharkhand' => '20', 'Odisha' => '21', 'Chhattisgarh' => '22', 'Madhya Pradesh' => '23', 'Gujarat' => '24',
        'Dadra and Nagar Haveli and Daman and Diu' => '26', 'Maharashtra' => '27', 'Karnataka' => '29', 'Goa' => '30', 'Lakshadweep' => '31',
        'Kerala' => '32', 'Tamil Nadu' => '33', 'Puducherry' => '34', 'Andaman and Nicobar Islands' => '35', 'Telangana' => '36',
        'Andhra Pradesh' => '37', 'Ladakh' => '38', 'Other Territory' => '97', 'Outside India (export)' => '96'];
    private const GSTIN = '/^[0-9]{2}[A-Z]{5}[0-9]{4}[A-Z][1-9A-Z]Z[0-9A-Z]$/';
    private const PAN = '/^[A-Z]{5}[0-9]{4}[A-Z]$/';
    private const MAX_ITEMS = 200;

    private static function raise(string $msg, int $code = 400): never
    {
        throw new HttpError($code, $msg, $code === 403 ? '42501' : 'P0001');
    }

    public static function route(array $cfg = []): never
    {
        $b = Http::json();
        Http::send(match ((string) ($b['action'] ?? '')) {
            'settings' => self::settingsOut(),
            'list' => self::list($b),
            'get' => self::get((string) ($b['id'] ?? '')),
            'save' => self::save($b),
            'delete' => self::delete((string) ($b['id'] ?? '')),
            'duplicate' => self::duplicate((string) ($b['id'] ?? '')),
            'issue' => self::issue((string) ($b['id'] ?? '')),
            'cancel' => self::cancel((string) ($b['id'] ?? ''), (string) ($b['reason'] ?? '')),
            'mine' => self::mine(),
            'codes' => self::codes($b),
            'code_save' => self::codeSave($b),
            'codes_import' => self::codesImport($b),
            'imports' => self::imports(),
            'treatments' => Tax::treatmentsOut(),
            'treatment_save' => Tax::treatmentSave($b),
            'code_approve' => Tax::codeApprove($b),
            'customers' => self::customers($b),
            'customer_save' => ['customer' => self::customerSave($b)],
            'customer_delete' => self::customerDelete((string) ($b['id'] ?? '')),
            'my_details' => ['details' => self::myDetails()],
            'my_details_save' => ['details' => self::myDetailsSave($b)],
            'my_details_delete' => self::myDetailsDelete(),
            'suggest' => Tax::suggest($b, $cfg),
            'pay_link' => self::payLink((string) ($b['id'] ?? '')),
            'record_payment' => self::recordPayment($b),
            default => self::raise('Unknown action'),
        });
    }

    /* ------------------------------------------------------------- access -- */
    private static function need(string $perm, string $msg): void
    {
        Ctx::requireUser();
        if (!Ctx::isAdmin() && !Ctx::can($perm)) self::raise($msg, 403);
    }
    private static function needAdmin(string $msg): void
    {
        Ctx::requireUser();
        if (!Ctx::isAdmin()) self::raise($msg, 403);
    }

    /* ----------------------------------------------------------- settings -- */
    private static function taxCfg(): array
    {
        $v = Db::value("SELECT value FROM site_settings WHERE `key` = 'tax'");
        return $v ? (json_decode((string) $v, true) ?: []) : [];
    }

    /** CRDC's own state and whether it can issue GST tax invoices yet. */
    private static function supplierInfo(): array
    {
        return Tax::supplier();
    }

    private static function settingsOut(): array
    {
        self::need('billing.view', 'You do not have permission to view bills');
        $s = self::supplierInfo();
        return ['registered' => $s['registered'], 'gstin' => $s['gstin'] ?: null, 'state' => $s['state'] ?: null, 'is_admin' => Ctx::isAdmin(),
            'can_create' => Ctx::isAdmin() || Ctx::can('billing.create'), 'can_issue' => Ctx::isAdmin() || Ctx::can('billing.issue'), 'can_tax' => Tax::canTax(),
            'can_docs' => Ctx::isAdmin() || Ctx::can('billing.documents'), 'can_design' => Ctx::isAdmin() || Ctx::can('billing.design'),
            'rates' => self::RATES, 'treatments' => array_values(Tax::treatments(true)), 'calc_mode' => Tax::calcMode(), 'portal' => Tax::PORTAL, 'rates_page' => Tax::RATES_PAGE,
            'online_pay' => PayLinks::onlineAllowed(['quote_id' => null, 'kind' => 'other']), 'states' => array_keys(self::STATES), 'today' => self::today()];
    }

    private static function today(): string
    {
        return (new \DateTimeImmutable('now', new \DateTimeZone('Asia/Kolkata')))->format('Y-m-d');
    }

    /* -------------------------------------------------------------- bills -- */
    private static function out(array $r, bool $full = true): array
    {
        $o = Db::out('bills', $r);
        foreach (['discount_paise', 'taxable_paise', 'cgst_paise', 'sgst_paise', 'igst_paise', 'tax_paise', 'round_off_paise', 'total_paise', 'paid_paise'] as $k) $o[$k] = (int) ($o[$k] ?? 0);
        if (!$full) { unset($o['items'], $o['supplier'], $o['notes'], $o['ship_to']); }
        elseif (!Ctx::isAdmin() && isset($o['supplier'])) $o['supplier'] = Access::stripBank($o['supplier']);
        return $o;
    }

    private static function list(array $b): array
    {
        self::need('billing.view', 'You do not have permission to view bills');
        $w = ['1 = 1'];
        $p = [];
        $st = (string) ($b['status'] ?? '');
        if (in_array($st, ['draft', 'issued', 'cancelled'], true)) { $w[] = 'status = ?'; $p[] = $st; }
        $k = (string) ($b['kind'] ?? '');
        if (in_array($k, ['gst', 'non_gst'], true)) { $w[] = 'kind = ?'; $p[] = $k; }
        $q = trim((string) ($b['q'] ?? ''));
        if ($q !== '') {
            $w[] = '(number LIKE ? OR JSON_UNQUOTE(JSON_EXTRACT(customer, \'$.name\')) LIKE ? OR JSON_UNQUOTE(JSON_EXTRACT(customer, \'$.email\')) LIKE ?)';
            array_push($p, "%$q%", "%$q%", "%$q%");
        }
        $rows = Db::all('SELECT * FROM bills WHERE ' . implode(' AND ', $w) . " ORDER BY (status = 'draft') DESC, COALESCE(issued_at, updated_at) DESC LIMIT 300", $p);
        return ['bills' => array_map(fn($r) => self::out($r, false), $rows)];
    }

    private static function get(string $id): array
    {
        Ctx::requireUser();
        $r = Db::one('SELECT * FROM bills WHERE id = ?', [$id]);
        $staff = Ctx::isAdmin() || Ctx::can('billing.view');
        // A customer sees their own issued (or cancelled) bills; drafts stay with CRDC.
        if (!$r || (!$staff && ($r['user_id'] !== Ctx::uid() || $r['status'] === 'draft'))) self::raise('Bill not found', 404);
        $o = self::out($r);
        if (!$staff) unset($o['created_by'], $o['updated_by'], $o['issued_by'], $o['cancelled_by']);
        // Drafts show CRDC's current bill details; issued bills keep the details frozen at issue.
        if ($o['status'] === 'draft') $o['supplier'] = self::supplierSnapshot($o['kind']);
        if (!Ctx::isAdmin() && isset($o['supplier'])) $o['supplier'] = Access::stripBank($o['supplier']);
        // Document references printed on the bill (masked when sensitive): live on drafts, frozen once issued.
        $o['documents'] = $o['status'] === 'draft' ? BillDocs::forBill($id) : ($o['tax_meta']['documents'] ?? []);
        $o['template'] = $o['status'] !== 'draft' && !empty($o['tax_meta']['layout']) ? $o['tax_meta']['layout'] : BillTemplates::forBill($o['template_id'] ?? null);
        // How to pay an issued, unpaid bill: the pending payment link (its QR code goes on the bill).
        $o['pay'] = null;
        if ($o['status'] === 'issued' && $o['payment_status'] !== 'paid') {
            $l = Db::one("SELECT * FROM payment_links WHERE bill_id = ? AND status = 'pending' AND (expires_at IS NULL OR expires_at > UTC_TIMESTAMP(6)) ORDER BY created_at DESC LIMIT 1", [$id]);
            if ($l) $o['pay'] = ['url' => PayLinks::url($l), 'amount_paise' => (int) $l['amount_paise'], 'code' => $l['code'], 'expires_at' => Db::isoOut((string) $l['expires_at'])];
        }
        if ($staff) $o['history'] = array_map(fn($h) => ['action' => $h['action'], 'by' => $h['actor_name'] ?: $h['actor_email'], 'at' => Db::isoOut((string) $h['created_at'])],
            Db::all("SELECT action, actor_name, actor_email, created_at FROM audit_log WHERE entity = 'bills' AND entity_id = ? ORDER BY created_at, id", [$id]));
        return ['bill' => $o];
    }

    private static function supplierSnapshot(string $kind): array
    {
        $s = Quotes::taxSnapshot();
        $info = self::supplierInfo();
        $s['title'] = $kind === 'gst' ? 'Tax Invoice' : ($info['registered'] ? 'Bill of Supply' : 'Bill');
        $s['registered'] = $info['registered'];
        if ($kind === 'non_gst' && !$info['registered']) $s['declaration'] = 'Not registered under GST. No GST is charged on this bill.';
        return $s;
    }

    private static function mine(): array
    {
        $u = Ctx::requireUser();
        $rows = Db::all("SELECT * FROM bills WHERE user_id = ? AND status <> 'draft' ORDER BY issued_at DESC LIMIT 100", [$u['id'] ?? Ctx::uid()]);
        return ['bills' => array_map(function ($r) {
            $o = self::out($r, false);
            return array_intersect_key($o, array_flip(['id', 'number', 'kind', 'status', 'bill_date', 'total_paise', 'issued_at', 'cancelled_at']));
        }, $rows)];
    }

    /**
     * Check and clean the editable part of a bill and work out every total.
     * Each line has its own GST treatment (Tax.php). The bill type follows from the lines: a tax invoice when any
     * line charges GST, otherwise a bill of supply (or, while CRDC is not registered, a bill).
     * $strict (issuing): every line must be fully classified.
     */
    private static function compute(array $in, bool $strict = false): array
    {
        $sup = Tax::supplier();
        $reg = $sup['registered'];
        $str = fn($v, int $max) => mb_substr(trim((string) ($v ?? '')), 0, $max);
        $c = is_array($in['customer'] ?? null) ? $in['customer'] : [];
        $cust = ['name' => $str($c['name'] ?? '', 200), 'email' => strtolower($str($c['email'] ?? '', 255)), 'phone' => $str($c['phone'] ?? '', 40),
            'address' => $str($c['address'] ?? '', 1000), 'state' => $str($c['state'] ?? '', 60), 'gstin' => strtoupper(str_replace(' ', '', $str($c['gstin'] ?? '', 20))),
            'pan' => strtoupper(preg_replace('/\s+/', '', $str($c['pan'] ?? '', 20)))];
        if ($cust['email'] !== '' && !filter_var($cust['email'], FILTER_VALIDATE_EMAIL)) self::raise('The customer email is not valid');
        if ($cust['state'] !== '' && !isset(self::STATES[$cust['state']])) self::raise('Choose the customer’s state from the list');
        if ($cust['gstin'] !== '') {
            if (!preg_match(self::GSTIN, $cust['gstin'])) self::raise('The customer GSTIN is not valid (15 characters, e.g. 19ABCDE1234F1Z5)');
            if ($cust['state'] !== '' && substr($cust['gstin'], 0, 2) !== self::STATES[$cust['state']]) self::raise('The customer GSTIN starts with ' . substr($cust['gstin'], 0, 2) . ', but ' . $cust['state'] . ' is state code ' . self::STATES[$cust['state']]);
        }
        // One number is printed on the bill: the GSTIN, or the PAN of a customer without one (a GSTIN already contains the PAN).
        if ($cust['pan'] !== '') {
            if (!preg_match(self::PAN, $cust['pan'])) self::raise('The customer PAN is not valid (10 characters, e.g. ABCDE1234F)');
            if ($cust['gstin'] !== '') {
                if (substr($cust['gstin'], 2, 10) !== $cust['pan']) self::raise('The PAN does not match characters 3–12 of the GSTIN');
                $cust['pan'] = '';
            }
        }
        $ship = null;
        if (is_array($in['ship_to'] ?? null) && trim((string) ($in['ship_to']['address'] ?? '')) !== '') {
            $ship = ['name' => $str($in['ship_to']['name'] ?? '', 200), 'address' => $str($in['ship_to']['address'], 1000), 'state' => $str($in['ship_to']['state'] ?? '', 60)];
            if ($ship['state'] !== '' && !isset(self::STATES[$ship['state']])) self::raise('Choose the shipping state from the list');
        }
        $pos = $str($in['place_of_supply'] ?? '', 60);
        if ($pos !== '' && !isset(self::STATES[$pos])) self::raise('Choose the place of supply from the list');
        $mode = ($in['price_mode'] ?? 'exclusive') === 'inclusive' ? 'inclusive' : 'exclusive';

        $rawItems = is_array($in['items'] ?? null) ? array_values($in['items']) : [];
        if (count($rawItems) > self::MAX_ITEMS) self::raise('A bill can have at most ' . self::MAX_ITEMS . ' lines');
        $items = [];
        foreach ($rawItems as $n => $it) {
            if (!is_array($it)) continue;
            $line = $n + 1;
            $label = $str($it['label'] ?? '', 300);
            $qty = round((float) ($it['qty'] ?? 1), 3);
            $rate = (int) round((float) ($it['rate_paise'] ?? 0));
            $dp = round((float) ($it['discount_percent'] ?? 0), 2);
            $hsn = preg_replace('/\s+/', '', (string) ($it['hsn'] ?? ''));
            if ($label === '' && $rate === 0 && $hsn === '') continue;   // an empty row
            if ($label === '') self::raise("Line $line needs a description");
            if ($qty <= 0 || $qty > 1000000) self::raise("Line $line: the quantity must be more than 0");
            if ($rate < 0 || $rate > 100000000000) self::raise("Line $line: the rate is not valid");
            if ($dp < 0 || $dp > 100) self::raise("Line $line: the discount must be between 0 and 100%");
            $t = Tax::lineTax($it, $reg, "Line $line", $strict);
            // A line discount (percent) lowers the line amount; a bill-level discount is then shared over the lines.
            $gross = (int) round($qty * $rate);
            $items[] = ['label' => $label, 'details' => $str($it['details'] ?? '', 2000), 'hsn' => $t['hsn'], 'qty' => $qty, 'unit' => $str($it['unit'] ?? '', 20),
                'rate_paise' => $rate, 'treatment' => $t['treatment'], 'gst_rate' => $t['gst_rate'], 'discount_percent' => $dp, 'gross_paise' => $gross,
                'amount_paise' => $gross - (int) round($gross * $dp / 100)];
        }
        $gst = $reg && (bool) array_filter($items, fn($i) => $i['gst_rate'] !== null && (Tax::treatment($i['treatment'])['charges_gst'] ?? false));
        $kind = $gst ? 'gst' : 'non_gst';
        $home = $sup['state'];
        $inter = $gst && $pos !== '' && $home !== '' && strcasecmp($pos, $home) !== 0;
        $calc = Tax::calcMode();
        $r = Tax::compute(array_map(fn($i) => ['amount_paise' => $i['amount_paise'], 'gst_rate' => $gst ? $i['gst_rate'] : null, 'treatment' => $i['treatment']], $items),
            (int) ($in['discount_paise'] ?? 0), $mode, $inter, $calc);
        foreach ($items as $i => $it) $items[$i] += ['taxable_paise' => $r['lines'][$i]['taxable'], 'tax_paise' => $r['lines'][$i]['tax']];
        $raw = $r['taxable'] + $r['tax'];
        $total = intdiv($raw + 50, 100) * 100;   // to the nearest rupee
        $due = $str($in['due_date'] ?? '', 10);
        $date = $str($in['bill_date'] ?? '', 10) ?: self::today();
        foreach (['bill_date' => $date, 'due_date' => $due] as $d) {
            if ($d !== '' && !preg_match('/^\d{4}-\d{2}-\d{2}$/', $d)) self::raise('Dates must be YYYY-MM-DD');
        }
        if ($due !== '' && $due < $date) self::raise('The due date is before the bill date');
        $tpl = (string) ($in['template_id'] ?? '');
        if ($tpl !== '' && !Db::value('SELECT 1 FROM bill_templates WHERE id = ?', [$tpl])) $tpl = '';
        return ['kind' => $kind, 'customer' => $cust, 'ship_to' => $ship, 'place_of_supply' => $pos !== '' ? $pos : null, 'price_mode' => $mode, 'items' => $items,
            'discount_paise' => $r['discount'], 'taxable_paise' => $r['taxable'], 'cgst_paise' => $r['cgst'], 'sgst_paise' => $r['sgst'], 'igst_paise' => $r['igst'],
            'tax_paise' => $r['tax'], 'round_off_paise' => $total - $raw, 'total_paise' => $total, 'notes' => $str($in['notes'] ?? '', 4000) ?: null,
            'bill_date' => $date, 'due_date' => $due !== '' ? $due : null, 'template_id' => $tpl !== '' ? $tpl : null, 'tax_meta' => ['calc' => $calc]];
    }

    private static function userFor(string $email): ?string
    {
        if ($email === '') return null;
        $id = Db::value('SELECT id FROM users WHERE LOWER(email) = ? LIMIT 1', [$email]);
        return $id ? (string) $id : null;
    }

    private static function save(array $b): array
    {
        self::need('billing.create', 'You do not have permission to prepare bills');
        $id = (string) ($b['id'] ?? '');
        return Db::tx(function () use ($b, $id) {
            if ($id !== '') {
                $old = Db::find('bills', 'id', $id, true);
                if (!$old) self::raise('Bill not found', 404);
                if ($old['status'] !== 'draft') self::raise('This bill is issued and can no longer be changed. Cancel it or make a copy instead.', 409);
            }
            $row = self::compute($b);
            $kind = $row['kind'];
            $row['user_id'] = self::userFor($row['customer']['email']);
            $row['updated_by'] = Ctx::uid();
            if ($id === '') {
                $row += ['id' => Db::uuid(), 'status' => 'draft', 'created_by' => Ctx::uid()];
                $new = Db::insertRow('bills', $row);
                Activity::log(['action' => 'bill.create', 'section' => 'billing', 'entity' => 'bills', 'entity_id' => $new['id'], 'status' => 'draft',
                    'new' => ['kind' => $kind, 'customer' => $row['customer']['name'], 'total_paise' => $row['total_paise']]]);
            } else {
                $new = Db::updateRow('bills', 'id', $id, $row);
                Activity::log(['action' => 'bill.edit', 'section' => 'billing', 'entity' => 'bills', 'entity_id' => $id, 'status' => 'draft',
                    'old' => ['customer' => $old['customer']['name'] ?? '', 'total_paise' => $old['total_paise']], 'new' => ['customer' => $row['customer']['name'], 'total_paise' => $row['total_paise']]]);
            }
            // "Save this customer for next time": kept in the saved customers list, matched by GSTIN, email or name.
            if (!empty($b['save_customer']) && $row['customer']['name'] !== '') self::remember($row['customer'], $row['ship_to'] ?? null);
            return self::get($new['id']);
        });
    }

    /* --------------------------------------------------- saved customers -- */
    private static function custOut(array $r): array
    {
        return ['id' => $r['id'], 'name' => $r['name'], 'email' => $r['email'] ?? '', 'phone' => $r['phone'] ?? '', 'state' => $r['state'] ?? '', 'address' => $r['address'] ?? '',
            'gstin' => $r['gstin'] ?? '', 'pan' => $r['pan'] ?? '', 'ship_to' => $r['ship_to'] ? (is_array($r['ship_to']) ? $r['ship_to'] : json_decode((string) $r['ship_to'], true)) : null,
            'last_used_at' => $r['last_used_at'] ? Db::isoOut((string) $r['last_used_at']) : null,
            // Kept by the customer in their own account: staff use them on bills, only the customer changes them.
            'from_customer' => ($r['source'] ?? 'staff') === 'customer', 'checked_at' => !empty($r['checked_at']) ? Db::isoOut((string) $r['checked_at']) : null,
            'updated_at' => !empty($r['updated_at']) ? Db::isoOut((string) $r['updated_at']) : null];
    }

    /** Saved customers, most recently used first; q matches name, GSTIN, PAN, email or phone. */
    private static function customers(array $b): array
    {
        self::need('billing.create', 'You do not have permission to see saved customers');
        $q = mb_substr(trim((string) ($b['q'] ?? '')), 0, 100);
        $w = '1 = 1'; $p = [];
        if ($q !== '') { $w = '(name LIKE ? OR gstin LIKE ? OR pan LIKE ? OR email LIKE ? OR phone LIKE ?)'; $like = '%' . addcslashes($q, '%_\\') . '%'; $p = [$like, strtoupper($like), strtoupper($like), strtolower($like), $like]; }
        if (($b['source'] ?? '') === 'customer') $w .= " AND source = 'customer'";
        // Details customers saved themselves come first until they are used on a bill.
        return ['customers' => array_map([self::class, 'custOut'], Db::all("SELECT * FROM bill_customers WHERE $w ORDER BY (source = 'customer' AND last_used_at IS NULL) DESC, last_used_at IS NULL, last_used_at DESC, updated_at DESC, name LIMIT 30", $p))];
    }

    /** Checks a customer the same way a bill does (GSTIN, PAN, state code, email). */
    private static function cleanCustomer(array $c): array
    {
        $row = self::compute(['customer' => $c, 'ship_to' => $c['ship_to'] ?? null, 'items' => []]);
        $cust = $row['customer'];
        if ($cust['name'] === '') self::raise('Add the customer’s name');
        return ['name' => $cust['name'], 'email' => $cust['email'] ?: null, 'phone' => $cust['phone'] ?: null, 'state' => $cust['state'] ?: null,
            'address' => $cust['address'] ?: null, 'gstin' => $cust['gstin'] ?: null, 'pan' => $cust['pan'] ?: null, 'ship_to' => $row['ship_to'] ?? null];
    }

    private static function customerSave(array $b): array
    {
        self::need('billing.create', 'You do not have permission to save customers');
        $row = self::cleanCustomer(is_array($b['customer'] ?? null) ? $b['customer'] : []);
        $id = (string) ($b['id'] ?? '');
        return Db::tx(function () use ($row, $id) {
            if ($id !== '') {
                $old = Db::isUuid($id) ? Db::one('SELECT * FROM bill_customers WHERE id = ? FOR UPDATE', [$id]) : null;
                if (!$old) self::raise('Customer not found', 404);
                if ($old['source'] === 'customer') self::raise('The customer keeps these details in their own account. Ask them to update them, or type changes on the bill itself.', 409);
                if ($row['gstin'] && Db::value("SELECT id FROM bill_customers WHERE gstin = ? AND id <> ? AND source = 'staff'", [$row['gstin'], $id])) self::raise('Another saved customer has this GSTIN');
                if ($row['pan'] && Db::value("SELECT id FROM bill_customers WHERE pan = ? AND id <> ? AND source = 'staff'", [$row['pan'], $id])) self::raise('Another saved customer has this PAN');
                Db::updateRow('bill_customers', 'id', $id, $row + ['updated_by' => Ctx::uid()]);
                Activity::log(['action' => 'bill_customer.edit', 'section' => 'billing', 'entity' => 'bill_customers', 'entity_id' => $id, 'old' => ['name' => $old['name'], 'gstin' => $old['gstin']], 'new' => ['name' => $row['name'], 'gstin' => $row['gstin']]]);
                return self::custOut(Db::one('SELECT * FROM bill_customers WHERE id = ?', [$id]));
            }
            return self::remember($row, $row['ship_to'], false);
        });
    }

    /** Add or update a saved customer from a bill's details; returns it. */
    private static function remember(array $c, ?array $ship, bool $used = true): array
    {
        $row = ['name' => $c['name'], 'email' => ($c['email'] ?? '') ?: null, 'phone' => ($c['phone'] ?? '') ?: null, 'state' => ($c['state'] ?? '') ?: null,
            'address' => ($c['address'] ?? '') ?: null, 'gstin' => ($c['gstin'] ?? '') ?: null, 'pan' => ($c['pan'] ?? '') ?: null, 'ship_to' => $ship, 'updated_by' => Ctx::uid()];
        if ($used) $row['last_used_at'] = Db::now();
        if ($used) {
            // A bill using a customer's own details unchanged marks them as used (so they stop showing as new); nothing is copied.
            $mine = Db::one("SELECT * FROM bill_customers WHERE source = 'customer' AND name = ? AND (gstin <=> ?) AND (pan <=> ?) AND (email <=> ?) AND (state <=> ?) AND (address <=> ?) LIMIT 1",
                [$row['name'], $row['gstin'], $row['pan'], $row['email'], $row['state'], $row['address']]);
            if ($mine) { Db::run('UPDATE bill_customers SET last_used_at = ? WHERE id = ?', [Db::now(), $mine['id']]); return self::custOut(Db::one('SELECT * FROM bill_customers WHERE id = ?', [$mine['id']])); }
        }
        // Otherwise only staff entries: details a customer keeps in their own account are never changed from a bill.
        $old = $row['gstin'] ? Db::one("SELECT * FROM bill_customers WHERE gstin = ? AND source = 'staff' FOR UPDATE", [$row['gstin']]) : null;
        $old ??= $row['pan'] ? Db::one("SELECT * FROM bill_customers WHERE pan = ? AND source = 'staff' FOR UPDATE", [$row['pan']]) : null;
        $old ??= $row['email'] ? Db::one("SELECT * FROM bill_customers WHERE email = ? AND (gstin IS NULL OR gstin = ?) AND (pan IS NULL OR pan = ? OR pan = ?) AND source = 'staff' ORDER BY updated_at DESC LIMIT 1 FOR UPDATE", [$row['email'], (string) $row['gstin'], (string) $row['pan'], substr((string) $row['gstin'], 2, 10)]) : null;
        $old ??= Db::one("SELECT * FROM bill_customers WHERE name = ? AND gstin IS NULL AND (pan IS NULL OR pan = ?) AND email IS NULL AND source = 'staff' LIMIT 1 FOR UPDATE", [$row['name'], substr((string) $row['gstin'], 2, 10)]);
        if ($old) {
            Db::updateRow('bill_customers', 'id', $old['id'], $row);
            $id = $old['id'];
        } else {
            $id = Db::uuid();
            Db::insertRow('bill_customers', $row + ['id' => $id, 'created_by' => Ctx::uid()]);
            Activity::log(['action' => 'bill_customer.add', 'section' => 'billing', 'entity' => 'bill_customers', 'entity_id' => $id, 'new' => ['name' => $row['name'], 'gstin' => $row['gstin']]]);
        }
        return self::custOut(Db::one('SELECT * FROM bill_customers WHERE id = ?', [$id]));
    }

    private static function customerDelete(string $id): array
    {
        self::need('billing.create', 'You do not have permission to remove saved customers');
        $r = Db::isUuid($id) ? Db::one('SELECT * FROM bill_customers WHERE id = ?', [$id]) : null;
        if (!$r) self::raise('Customer not found', 404);
        if ($r['source'] === 'customer') self::raise('The customer keeps these details in their own account; only they can remove them.', 409);
        Db::run('DELETE FROM bill_customers WHERE id = ?', [$id]);   // bills keep their own copy of the details
        Activity::log(['action' => 'bill_customer.delete', 'section' => 'billing', 'entity' => 'bill_customers', 'entity_id' => $id, 'old' => ['name' => $r['name'], 'gstin' => $r['gstin']]]);
        return ['ok' => true];
    }

    /* ------------------------------------- a customer's own billing details -- */
    /** The signed-in person's own billing details (from their account), or null. */
    private static function myDetails(): ?array
    {
        Ctx::requireUser();
        $r = Db::one("SELECT * FROM bill_customers WHERE user_id = ? AND source = 'customer'", [Ctx::uid()]);
        return $r ? self::custOut($r) : null;
    }

    /**
     * Save the signed-in person's own billing details (name, GSTIN or PAN, state, address, contact). Checked like a bill's
     * customer. Only their own row is ever touched; CRDC staff see it in Saved customers and pick it on bills.
     */
    private static function myDetailsSave(array $b): array
    {
        $u = Ctx::requireUser();
        $in = is_array($b['details'] ?? null) ? $b['details'] : [];
        $in['email'] = trim((string) ($in['email'] ?? '')) !== '' ? $in['email'] : ($u['email'] ?? '');
        unset($in['ship_to']);
        $row = self::cleanCustomer($in);
        unset($row['ship_to']);
        $checked = !empty($b['checked']);
        return Db::tx(function () use ($row, $checked) {
            $uid = Ctx::uid();
            $old = Db::one('SELECT * FROM bill_customers WHERE user_id = ? FOR UPDATE', [$uid]);
            $row += ['source' => 'customer', 'updated_by' => $uid];
            // Ticked "I checked these details against my document": kept until the GSTIN, PAN, name or address change without it.
            if ($checked) $row['checked_at'] = Db::now();
            elseif ($old && ($old['gstin'] !== $row['gstin'] || $old['pan'] !== $row['pan'] || $old['name'] !== $row['name'] || $old['address'] !== $row['address'])) $row['checked_at'] = null;
            if ($old) {
                Db::updateRow('bill_customers', 'id', $old['id'], $row + ['last_used_at' => null]);
                $id = $old['id'];
                Activity::log(['action' => 'bill_customer.self_edit', 'section' => 'billing', 'entity' => 'bill_customers', 'entity_id' => $id,
                    'old' => ['name' => $old['name'], 'gstin' => $old['gstin'], 'state' => $old['state']], 'new' => ['name' => $row['name'], 'gstin' => $row['gstin'], 'state' => $row['state']]]);
            } else {
                $id = Db::uuid();
                Db::insertRow('bill_customers', $row + ['id' => $id, 'user_id' => $uid, 'created_by' => $uid]);
                Activity::log(['action' => 'bill_customer.self_add', 'section' => 'billing', 'entity' => 'bill_customers', 'entity_id' => $id, 'new' => ['name' => $row['name'], 'gstin' => $row['gstin'], 'state' => $row['state']]]);
            }
            // The administrator gets a notice in their CRDC account (not an email) so the details can be checked before billing.
            if (!$old || $old['gstin'] !== $row['gstin'] || $old['pan'] !== $row['pan'] || $old['name'] !== $row['name'] || $old['address'] !== $row['address'] || $old['state'] !== $row['state']) {
                foreach (Db::all("SELECT id FROM profiles WHERE role = 'admin' AND is_active = 1 AND id <> ?", [$uid]) as $a) {
                    Hooks::notify($a['id'], ($old ? 'Billing details changed: ' : 'New billing details: ') . $row['name'], 'Saved by the customer from their account' . ($row['gstin'] ? ' (GSTIN ' . $row['gstin'] . ')' : ($row['pan'] ? ' (with a PAN)' : '')) . '. Check them before billing.', 'admin/bills.html?tab=customers');
                }
            }
            return self::custOut(Db::one('SELECT * FROM bill_customers WHERE id = ?', [$id]));
        });
    }

    private static function myDetailsDelete(): array
    {
        Ctx::requireUser();
        $r = Db::one("SELECT * FROM bill_customers WHERE user_id = ? AND source = 'customer'", [Ctx::uid()]);
        if ($r) {
            Db::run('DELETE FROM bill_customers WHERE id = ?', [$r['id']]);   // issued bills keep their own copy
            Activity::log(['action' => 'bill_customer.self_delete', 'section' => 'billing', 'entity' => 'bill_customers', 'entity_id' => $r['id'], 'old' => ['name' => $r['name'], 'gstin' => $r['gstin']]]);
        }
        return ['ok' => true];
    }

    private static function delete(string $id): array
    {
        self::need('billing.create', 'You do not have permission to delete draft bills');
        $r = Db::find('bills', 'id', $id);
        if (!$r) self::raise('Bill not found', 404);
        if ($r['status'] !== 'draft') self::raise('Issued bills are never deleted. Cancel it instead.', 409);
        Db::run("DELETE FROM bills WHERE id = ? AND status = 'draft'", [$id]);
        Activity::log(['action' => 'bill.delete_draft', 'section' => 'billing', 'entity' => 'bills', 'entity_id' => $id, 'old' => ['customer' => $r['customer']['name'] ?? '', 'total_paise' => $r['total_paise']]]);
        return ['ok' => true];
    }

    private static function duplicate(string $id): array
    {
        self::need('billing.create', 'You do not have permission to prepare bills');
        $r = Db::find('bills', 'id', $id);
        if (!$r) self::raise('Bill not found', 404);
        // The copy is a new draft: its lines are checked again against today's approved codes when it is issued.
        $items = array_map(fn($i) => array_diff_key((array) $i, ['tax_ref' => 1]), (array) $r['items']);
        $copy = ['customer' => $r['customer'], 'ship_to' => $r['ship_to'], 'place_of_supply' => $r['place_of_supply'], 'price_mode' => $r['price_mode'],
            'items' => $items, 'discount_paise' => $r['discount_paise'], 'notes' => $r['notes'], 'bill_date' => self::today(), 'template_id' => $r['template_id'] ?? null];
        return self::save($copy);
    }

    /** Issue: check everything, give the next number in the series and freeze the bill. */
    private static function issue(string $id): array
    {
        Ctx::requireUser();
        return Db::tx(function () use ($id) {
            $r = Db::find('bills', 'id', $id, true);
            if (!$r) self::raise('Bill not found', 404);
            if ($r['status'] !== 'draft') self::raise('This bill is already issued', 409);
            // Recalculate with today's settings (the home state decides CGST + SGST or IGST), every line fully classified.
            $row = self::compute($r, true);
            $gst = $row['kind'] === 'gst';
            $sup = self::supplierInfo();
            if ($sup['registered'] && !Tax::canTax()) {
                // Classification needs an authorised administrator's review: staff may issue a registered bill only
                // when it charges no GST and every line uses codes that were already approved (checked below).
                if ($gst) self::raise('Only an administrator who approves tax details can issue a GST tax invoice', 403);
            }
            if (!Tax::canTax() && !Ctx::can('billing.issue')) self::raise('You do not have permission to issue bills', 403);
            if ($row['customer']['name'] === '') self::raise('Add the customer’s name');
            if (!$row['items']) self::raise('Add at least one line');
            if ($row['total_paise'] <= 0) self::raise('The bill total must be more than ₹0');
            if ($gst && !$row['place_of_supply']) self::raise('Choose the place of supply');
            // Freeze the tax details each line was billed with: treatment, code, rate, source, verification and approval.
            foreach ($row['items'] as $n => $i) $row['items'][$n]['tax_ref'] = Tax::ref($i, 'Line ' . ($n + 1));
            $treat = [];
            foreach ($row['items'] as $i) if ($i['treatment'] && ($t = Tax::treatment($i['treatment']))) $treat[$i['treatment']] = ['label' => $t['label'], 'note' => $t['note'], 'charges_gst' => $t['charges_gst']];
            $row['tax_meta'] = ['calc' => $row['tax_meta']['calc'], 'mode' => $row['price_mode'], 'registered' => $sup['registered'], 'treatments' => $treat,
                'documents' => BillDocs::forBill($id), 'layout' => BillTemplates::forBill($row['template_id']),
                'issued_by' => Ctx::$user['email'] ?? null, 'checked_at' => Db::isoOut(Db::now())];
            $today = self::today();
            if ($row['bill_date'] > $today) self::raise('The bill date cannot be in the future');
            $series = $gst ? 'TI' : 'BL';
            $fy = self::fy($row['bill_date']);
            $last = Db::value("SELECT MAX(bill_date) FROM bills WHERE kind = ? AND status <> 'draft' AND number LIKE ?", [$row['kind'], "$series/$fy/%"]);
            if ($last && $row['bill_date'] < $last) self::raise("Bills are numbered in date order. The last $series bill this year is dated $last, so this one cannot be dated earlier.");
            $name = "bill:$series:$fy";
            Db::run('INSERT IGNORE INTO counters (name, value) VALUES (?, 0)', [$name]);
            Db::run('UPDATE counters SET value = LAST_INSERT_ID(value + 1) WHERE name = ?', [$name]);
            $n = (int) Db::value('SELECT LAST_INSERT_ID()');
            $number = "$series/$fy/" . str_pad((string) $n, 5, '0', STR_PAD_LEFT);
            $row += ['number' => $number, 'status' => 'issued', 'supplier' => self::supplierSnapshot($row['kind']), 'issued_by' => Ctx::uid(), 'issued_at' => Db::now(),
                'user_id' => self::userFor($row['customer']['email'])];
            Db::updateRow('bills', 'id', $id, $row);
            Activity::log(['action' => 'bill.issue', 'section' => 'billing', 'entity' => 'bills', 'entity_id' => $id, 'status' => 'issued',
                'new' => ['number' => $number, 'kind' => $row['kind'], 'customer' => $row['customer']['name'], 'total_paise' => $row['total_paise'],
                    'lines' => array_map(fn($i) => [$i['treatment'], $i['hsn'], $i['gst_rate']], $row['items'])]]);
            if ($row['user_id']) Hooks::notify($row['user_id'], ($gst ? 'Tax invoice ' : 'Bill ') . $number, 'A new bill from CRDC is in your account.', 'customer/invoice.html?bill=' . $id);
            return self::get($id);
        });
    }

    /** "26-27" for 1 April 2026 to 31 March 2027. */
    private static function fy(string $date): string
    {
        $y = (int) substr($date, 0, 4);
        $m = (int) substr($date, 5, 2);
        $start = $m >= 4 ? $y : $y - 1;
        return substr((string) $start, -2) . '-' . substr((string) ($start + 1), -2);
    }

    private static function cancel(string $id, string $reason): array
    {
        self::needAdmin('Only the administrator can cancel an issued bill');
        $reason = mb_substr(trim($reason), 0, 500);
        if ($reason === '') self::raise('Give a reason for cancelling');
        return Db::tx(function () use ($id, $reason) {
            $r = Db::find('bills', 'id', $id, true);
            if (!$r) self::raise('Bill not found', 404);
            if ($r['status'] !== 'issued') self::raise($r['status'] === 'draft' ? 'Drafts are deleted, not cancelled' : 'This bill is already cancelled', 409);
            Db::updateRow('bills', 'id', $id, ['status' => 'cancelled', 'cancelled_by' => Ctx::uid(), 'cancelled_at' => Db::now(), 'cancel_reason' => $reason]);
            Activity::log(['action' => 'bill.cancel', 'section' => 'billing', 'entity' => 'bills', 'entity_id' => $id, 'status' => 'cancelled',
                'old' => ['status' => 'issued'], 'new' => ['status' => 'cancelled', 'number' => $r['number'], 'reason' => $reason]]);
            return self::get($id);
        });
    }

    /* ------------------------------------------------------------ payment -- */
    /**
     * A private payment link for what is still due on an issued bill. Its address goes into the QR code printed
     * on the bill. The bill becomes paid only when Razorpay's payment is verified on the server (PayLinks::markPaid).
     */
    private static function payLink(string $id): array
    {
        Ctx::requireUser();
        if (!Tax::canTax() && !Ctx::can('billing.issue')) self::raise('You do not have permission to request payment on bills', 403);
        $r = Db::find('bills', 'id', $id);
        if (!$r) self::raise('Bill not found', 404);
        if ($r['status'] !== 'issued') self::raise('Only an issued bill can be paid', 409);
        if ($r['payment_status'] === 'paid') self::raise('This bill is already paid', 409);
        $l = PayLinks::forBill($r);
        Activity::log(['action' => 'bill.pay_link', 'section' => 'billing', 'entity' => 'bills', 'entity_id' => $id, 'new' => ['link' => $l['code'], 'amount_paise' => (int) $l['amount_paise']]]);
        return self::get($id);
    }

    /**
     * Money received outside Razorpay (bank transfer, UPI to CRDC's account, cash) counts only when an authorised
     * person confirms it here, with a reference. Logged with who confirmed it.
     */
    private static function recordPayment(array $b): array
    {
        Ctx::requireUser();
        if (!Tax::canTax() && !Ctx::can('billing.issue')) self::raise('You do not have permission to record payments on bills', 403);
        $id = (string) ($b['id'] ?? '');
        $ref = mb_substr(trim((string) ($b['reference'] ?? '')), 0, 120);
        $method = in_array($b['method'] ?? '', ['bank', 'upi', 'cash', 'cheque'], true) ? $b['method'] : '';
        if ($method === '') self::raise('Choose how the money was received');
        if ($ref === '' && $method !== 'cash') self::raise('Enter the transaction reference (UTR, UPI reference or cheque number)');
        return Db::tx(function () use ($id, $ref, $method, $b) {
            $r = Db::find('bills', 'id', $id, true);
            if (!$r) self::raise('Bill not found', 404);
            if ($r['status'] !== 'issued') self::raise('Only an issued bill can be paid', 409);
            if ($r['payment_status'] === 'paid') self::raise('This bill is already paid', 409);
            $due = (int) $r['total_paise'] - (int) $r['paid_paise'];
            if ((int) ($b['amount_paise'] ?? 0) !== $due) self::raise('Enter the full amount due: ' . Mail::rupees($due));
            Db::updateRow('bills', 'id', $id, ['payment_status' => 'paid', 'paid_paise' => (int) $r['total_paise'], 'paid_at' => Db::now()]);
            Db::run("UPDATE payment_links SET status = 'cancelled', cancelled_at = UTC_TIMESTAMP(6) WHERE bill_id = ? AND status = 'pending'", [$id]);
            Activity::log(['action' => 'bill.payment_recorded', 'section' => 'billing', 'entity' => 'bills', 'entity_id' => $id, 'status' => 'paid',
                'new' => ['number' => $r['number'], 'amount_paise' => $due, 'method' => $method, 'reference' => $ref]]);
            return self::get($id);
        });
    }

    /** PayLinks::markPaid, inside the payment transaction: a verified online payment on a bill's link. */
    public static function paidOnline(string $billId, array $p): void
    {
        $r = Db::find('bills', 'id', $billId, true);
        if (!$r || $r['payment_status'] === 'paid') return;
        $paid = (int) $r['paid_paise'] + (int) $p['amount_paise'];
        Db::updateRow('bills', 'id', $billId, ['paid_paise' => $paid, 'payment_status' => $paid >= (int) $r['total_paise'] ? 'paid' : 'unpaid', 'paid_at' => Db::now()]);
        Ctx::asService(fn() => Activity::log(['action' => 'bill.paid_online', 'section' => 'billing', 'entity' => 'bills', 'entity_id' => $billId, 'status' => 'paid',
            'new' => ['number' => $r['number'], 'amount_paise' => (int) $p['amount_paise'], 'payment' => $p['razorpay_payment_id'] ?? null]]));
    }

    /* -------------------------------------------------------- HSN / SAC -- */
    private static function codeOut(array $r): array
    {
        return ['id' => $r['id'], 'code' => $r['code'], 'kind' => $r['kind'], 'description' => $r['description'], 'rate' => $r['rate'] === null ? null : (float) $r['rate'],
            'treatment' => $r['treatment'] ?? 'taxable', 'note' => $r['note'], 'source' => $r['source'], 'verified_on' => $r['verified_on'], 'active' => (bool) (int) $r['active'],
            'approved' => !empty($r['approved_at']), 'approved_at' => empty($r['approved_at']) ? null : Db::isoOut((string) $r['approved_at']), 'approved_by' => $r['approver'] ?? null,
            'updated_at' => Db::isoOut((string) $r['updated_at'])];
    }
    private const CODE_SQL = 'SELECT c.*, COALESCE(p.full_name, u.email) AS approver FROM tax_codes c LEFT JOIN users u ON u.id = c.approved_by LEFT JOIN profiles p ON p.id = c.approved_by';

    private static function codes(array $b): array
    {
        Ctx::requireUser();
        if (!Ctx::isAdmin() && !Ctx::can('billing.view') && !Ctx::can('billing.create')) self::raise('You do not have permission to view HSN / SAC codes', 403);
        $p = [];
        $w = [Tax::canTax() && !empty($b['all']) ? '1 = 1' : 'c.active = 1'];
        if (!empty($b['approved'])) $w[] = 'c.approved_at IS NOT NULL';
        if (in_array($b['treatment'] ?? '', array_keys(Tax::treatments(true)), true)) { $w[] = 'c.treatment = ?'; $p[] = $b['treatment']; }
        $k = (string) ($b['kind'] ?? '');
        if (in_array($k, ['hsn', 'sac'], true)) { $w[] = 'c.kind = ?'; $p[] = $k; }
        $q = trim((string) ($b['q'] ?? ''));
        if ($q !== '') {
            if (preg_match('/^\d+$/', $q)) { $w[] = 'c.code LIKE ?'; $p[] = $q . '%'; }
            else foreach (array_slice(preg_split('/\s+/', $q) ?: [], 0, 5) as $word) { $w[] = '(c.description LIKE ? OR c.note LIKE ?)'; array_push($p, "%$word%", "%$word%"); }
        }
        $rows = Db::all(self::CODE_SQL . ' WHERE ' . implode(' AND ', $w) . ' ORDER BY c.approved_at IS NULL, c.rate IS NULL, c.rate, c.code LIMIT 500', $p);
        return ['codes' => array_map([self::class, 'codeOut'], $rows)];
    }

    private static function cleanCode(array $c, int $line = 0): array
    {
        $at = $line ? "Row $line: " : '';
        $code = preg_replace('/\s+/', '', (string) ($c['code'] ?? ''));
        if (!preg_match('/^[0-9]{4,8}$/', $code)) self::raise($at . 'the code must be 4 to 8 digits');
        $desc = mb_substr(trim((string) ($c['description'] ?? '')), 0, 500);
        if ($desc === '') self::raise($at . 'add a description');
        $rate = $c['rate'] ?? null;
        if ($rate === '' || $rate === null) $rate = null;
        else {
            $rate = (float) str_replace('%', '', (string) $rate);
            if (!in_array($rate, self::RATES, true)) self::raise($at . "$rate% is not a GST rate");
        }
        $v = trim((string) ($c['verified_on'] ?? ''));
        if ($v !== '' && !preg_match('/^\d{4}-\d{2}-\d{2}$/', $v)) self::raise($at . 'the verified date must be YYYY-MM-DD');
        $treat = trim((string) ($c['treatment'] ?? '')) ?: 'taxable';
        $t = Tax::treatment($treat);
        if (!$t || $treat === 'unregistered' || $t['code_rule'] === 'none') self::raise($at . "“$treat” is not a treatment that uses HSN / SAC codes");
        if (!$t['charges_gst']) $rate = $treat === 'nil_rated' ? 0.0 : null;
        elseif ($rate !== null && $rate <= 0) self::raise($at . 'a 0% code is “Nil-rated”, not “GST applicable”');
        return ['code' => $code, 'kind' => str_starts_with($code, '99') ? 'sac' : 'hsn', 'description' => $desc, 'rate' => $rate, 'treatment' => $treat,
            'note' => mb_substr(trim((string) ($c['note'] ?? '')), 0, 300) ?: null, 'verified_on' => $v !== '' ? $v : null];
    }

    private static function codeSave(array $b): array
    {
        Ctx::requireUser();
        if (!Tax::canTax()) self::raise('Only an administrator who approves tax details can change HSN / SAC codes', 403);
        $row = self::cleanCode($b);
        $row['source'] = mb_substr(trim((string) ($b['source'] ?? '')), 0, 200) ?: 'Entered by hand';
        $row['active'] = !isset($b['active']) || $b['active'] ? 1 : 0;
        $row['updated_by'] = Ctx::uid();
        $id = (string) ($b['id'] ?? '');
        if ($id !== '') {
            $old = Db::one('SELECT * FROM tax_codes WHERE id = ?', [$id]);
            if (!$old) self::raise('Code not found', 404);
            // A change to what the code means needs a fresh approval; bills already issued keep their frozen copy.
            $same = $old['code'] === $row['code'] && $old['treatment'] === $row['treatment'] && ($old['rate'] === null ? null : (float) $old['rate']) === $row['rate']
                && $old['description'] === $row['description'] && $old['verified_on'] === $row['verified_on'] && $old['source'] === $row['source'];
            if (!$same) { $row['approved_by'] = null; $row['approved_at'] = null; }
            Db::updateRow('tax_codes', 'id', $id, $row);
            Activity::log(['action' => 'tax_code.edit', 'section' => 'billing', 'entity' => 'tax_codes', 'entity_id' => $id,
                'old' => ['code' => $old['code'], 'rate' => $old['rate'], 'description' => $old['description'], 'verified_on' => $old['verified_on'], 'active' => (int) $old['active']],
                'new' => ['code' => $row['code'], 'rate' => $row['rate'], 'description' => $row['description'], 'verified_on' => $row['verified_on'], 'active' => $row['active']]]);
        } else {
            $id = Db::uuid();
            Db::insertRow('tax_codes', $row + ['id' => $id]);
            Activity::log(['action' => 'tax_code.add', 'section' => 'billing', 'entity' => 'tax_codes', 'entity_id' => $id, 'new' => ['code' => $row['code'], 'rate' => $row['rate'], 'description' => $row['description']]]);
        }
        if (!empty($b['approve'])) Tax::codeApprove(['ids' => [$id]]);
        return ['code' => self::codeOut(Db::one(self::CODE_SQL . ' WHERE c.id = ?', [$id]))];
    }

    /**
     * CSV import in two steps: apply=false shows what would change (nothing is saved), apply=true saves it.
     * A row matches an existing code by code, and by description when the code is listed more than once.
     */
    private static function codesImport(array $b): array
    {
        self::needAdmin('Only the administrator can import HSN / SAC codes');
        $rows = is_array($b['rows'] ?? null) ? array_values($b['rows']) : [];
        if (!$rows) self::raise('The file has no rows');
        if (count($rows) > 5000) self::raise('Import at most 5,000 rows at a time');
        $source = mb_substr(trim((string) ($b['source'] ?? '')), 0, 200);
        if ($source === '') self::raise('Say where these codes and rates come from (for example “GST portal HSN list, downloaded 15 Dec 2026”)');
        $verified = trim((string) ($b['verified_on'] ?? ''));
        if ($verified !== '' && !preg_match('/^\d{4}-\d{2}-\d{2}$/', $verified)) self::raise('The verified date must be YYYY-MM-DD');
        $apply = !empty($b['apply']);
        $plan = ['add' => [], 'update' => [], 'unchanged' => 0, 'skipped' => []];
        $existing = [];
        foreach (Db::all('SELECT * FROM tax_codes') as $r) $existing[$r['code']][] = $r;
        $seen = [];   // the same code and description twice in one file is imported once
        foreach ($rows as $n => $raw) {
            try {
                $c = self::cleanCode(is_array($raw) ? $raw : [], $n + 1);
            } catch (HttpError $e) {
                $plan['skipped'][] = ['row' => $n + 1, 'reason' => $e->getMessage()];
                continue;
            }
            $key = $c['code'] . '|' . mb_strtolower($c['description']);
            if (isset($seen[$key])) { $plan['skipped'][] = ['row' => $n + 1, 'reason' => 'Repeats row ' . ($seen[$key] + 1) . ' of this file (code ' . $c['code'] . ')']; continue; }
            $seen[$key] = $n + 1;
            if ($verified !== '' && $c['verified_on'] === null) $c['verified_on'] = $verified;
            $same = $existing[$c['code']] ?? [];
            $match = count($same) === 1 ? $same[0] : (array_values(array_filter($same, fn($r) => mb_strtolower($r['description']) === mb_strtolower($c['description'])))[0] ?? null);
            if (!$match) { $plan['add'][] = $c; continue; }
            $changes = [];
            foreach (['description', 'rate', 'note', 'verified_on', 'treatment'] as $k) {
                $old = $match[$k] === null ? null : ($k === 'rate' ? (float) $match[$k] : (string) $match[$k]);
                if ($c[$k] !== null && $c[$k] !== $old) $changes[$k] = ['from' => $old, 'to' => $c[$k]];
            }
            if ($changes) $plan['update'][] = ['id' => $match['id'], 'code' => $c['code'], 'changes' => $changes];
            else $plan['unchanged']++;
        }
        $summary = ['added' => count($plan['add']), 'updated' => count($plan['update']), 'unchanged' => $plan['unchanged'], 'skipped' => count($plan['skipped'])];
        if (!$apply) return ['preview' => true, 'summary' => $summary, 'add' => array_slice($plan['add'], 0, 200), 'update' => array_slice($plan['update'], 0, 200), 'skipped' => array_slice($plan['skipped'], 0, 200)];
        Db::tx(function () use ($plan, $source, $summary, $b, $verified) {
            foreach ($plan['add'] as $c) Db::insertRow('tax_codes', $c + ['id' => Db::uuid(), 'source' => $source, 'updated_by' => Ctx::uid()]);
            foreach ($plan['update'] as $u) {
                $set = array_map(fn($ch) => $ch['to'], $u['changes']) + ['source' => $source, 'updated_by' => Ctx::uid(), 'approved_by' => null, 'approved_at' => null];
                Db::updateRow('tax_codes', 'id', $u['id'], $set);
            }
            $id = Db::uuid();
            Db::insertRow('tax_code_imports', ['id' => $id, 'file_name' => mb_substr((string) ($b['file_name'] ?? ''), 0, 255) ?: null, 'source' => $source,
                'verified_on' => $verified !== '' ? $verified : null, 'added' => $summary['added'], 'updated' => $summary['updated'], 'unchanged' => $summary['unchanged'],
                'skipped' => $summary['skipped'], 'imported_by' => Ctx::uid()]);
            Activity::log(['action' => 'tax_code.import', 'section' => 'billing', 'entity' => 'tax_code_imports', 'entity_id' => $id, 'new' => $summary + ['source' => $source]]);
        });
        return ['preview' => false, 'summary' => $summary];
    }

    private static function imports(): array
    {
        self::need('billing.view', 'You do not have permission to view bills');
        return ['imports' => array_map(fn($r) => ['file_name' => $r['file_name'], 'source' => $r['source'], 'verified_on' => $r['verified_on'], 'added' => (int) $r['added'],
            'updated' => (int) $r['updated'], 'unchanged' => (int) $r['unchanged'], 'skipped' => (int) $r['skipped'], 'by' => $r['by_name'], 'at' => Db::isoOut((string) $r['created_at'])],
            Db::all('SELECT i.*, COALESCE(p.full_name, u.email) AS by_name FROM tax_code_imports i LEFT JOIN users u ON u.id = i.imported_by LEFT JOIN profiles p ON p.id = i.imported_by ORDER BY i.created_at DESC LIMIT 50'))];
    }
}
