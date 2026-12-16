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
    private const MAX_ITEMS = 200;

    private static function raise(string $msg, int $code = 400): never
    {
        throw new HttpError($code, $msg, $code === 403 ? '42501' : 'P0001');
    }

    public static function route(): never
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
        $c = self::taxCfg();
        $gstin = strtoupper(trim((string) ($c['gstin'] ?? '')));
        $state = trim((string) ($c['state'] ?? ''));
        return ['gstin' => $gstin, 'state' => $state, 'registered' => $gstin !== '' && preg_match(self::GSTIN, $gstin) === 1 && isset(self::STATES[$state])];
    }

    private static function settingsOut(): array
    {
        self::need('billing.view', 'You do not have permission to view bills');
        $s = self::supplierInfo();
        return ['registered' => $s['registered'], 'gstin' => $s['gstin'] ?: null, 'state' => $s['state'] ?: null, 'is_admin' => Ctx::isAdmin(),
            'can_create' => Ctx::isAdmin() || Ctx::can('billing.create'), 'can_issue' => Ctx::isAdmin() || Ctx::can('billing.issue'), 'rates' => self::RATES,
            'states' => array_keys(self::STATES), 'today' => self::today()];
    }

    private static function today(): string
    {
        return (new \DateTimeImmutable('now', new \DateTimeZone('Asia/Kolkata')))->format('Y-m-d');
    }

    /* -------------------------------------------------------------- bills -- */
    private static function out(array $r, bool $full = true): array
    {
        $o = Db::out('bills', $r);
        foreach (['discount_paise', 'taxable_paise', 'cgst_paise', 'sgst_paise', 'igst_paise', 'tax_paise', 'round_off_paise', 'total_paise'] as $k) $o[$k] = (int) $o[$k];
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

    /** Check and clean the editable part of a bill and work out every total. */
    private static function compute(array $in, string $kind): array
    {
        $gst = $kind === 'gst';
        $str = fn($v, int $max) => mb_substr(trim((string) ($v ?? '')), 0, $max);
        $c = is_array($in['customer'] ?? null) ? $in['customer'] : [];
        $cust = ['name' => $str($c['name'] ?? '', 200), 'email' => strtolower($str($c['email'] ?? '', 255)), 'phone' => $str($c['phone'] ?? '', 40),
            'address' => $str($c['address'] ?? '', 1000), 'state' => $str($c['state'] ?? '', 60), 'gstin' => strtoupper(str_replace(' ', '', $str($c['gstin'] ?? '', 20)))];
        if ($cust['email'] !== '' && !filter_var($cust['email'], FILTER_VALIDATE_EMAIL)) self::raise('The customer email is not valid');
        if ($cust['state'] !== '' && !isset(self::STATES[$cust['state']])) self::raise('Choose the customer’s state from the list');
        if ($cust['gstin'] !== '') {
            if (!preg_match(self::GSTIN, $cust['gstin'])) self::raise('The customer GSTIN is not valid (15 characters, e.g. 19ABCDE1234F1Z5)');
            if ($cust['state'] !== '' && substr($cust['gstin'], 0, 2) !== self::STATES[$cust['state']]) self::raise('The customer GSTIN starts with ' . substr($cust['gstin'], 0, 2) . ', but ' . $cust['state'] . ' is state code ' . self::STATES[$cust['state']]);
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
            if ($hsn !== '' && !preg_match('/^[0-9]{4,8}$/', $hsn)) self::raise("Line $line: the HSN / SAC code must be 4 to 8 digits");
            $g = null;
            if ($gst) {
                $gr = $it['gst_rate'] ?? null;
                if ($gr === null || $gr === '') $g = null;
                elseif (!in_array((float) $gr, self::RATES, true)) self::raise("Line $line: $gr% is not a GST rate");
                else $g = (float) $gr;
            }
            $items[] = ['label' => $label, 'details' => $str($it['details'] ?? '', 2000), 'hsn' => $hsn, 'qty' => $qty, 'unit' => $str($it['unit'] ?? '', 20),
                'rate_paise' => $rate, 'gst_rate' => $g];
            // A line discount (percent) lowers the line amount; a bill-level discount is then shared over the lines.
            $gross = (int) round($qty * $rate);
            $items[array_key_last($items)] += ['discount_percent' => $dp, 'gross_paise' => $gross, 'amount_paise' => $gross - (int) round($gross * $dp / 100)];
        }

        // Same arithmetic as js/hsn.js gstBreakup: discount shared in proportion, half-up rounding, CGST = floor(half).
        $rdiv = fn(int $a, int $b) => intdiv(2 * $a + $b, 2 * $b);
        $sub = array_sum(array_map(fn($i) => $i['amount_paise'], $items));
        $disc = min(max((int) ($in['discount_paise'] ?? 0), 0), $sub);
        $home = self::supplierInfo()['state'];
        $inter = $gst && $pos !== '' && $home !== '' && strcasecmp($pos, $home) !== 0;
        $t = ['taxable' => 0, 'cgst' => 0, 'sgst' => 0, 'igst' => 0, 'tax' => 0];
        foreach ($items as $i) {
            $a = $i['amount_paise'];
            $net = $sub > 0 ? $a - $rdiv($disc * $a, $sub) : $a;
            $bp = (int) round(($i['gst_rate'] ?? 0) * 100);
            $taxable = $net; $tax = 0;
            if ($gst && $bp > 0) {
                if ($mode === 'exclusive') $tax = $rdiv($net * $bp, 10000);
                else { $taxable = $rdiv($net * 10000, 10000 + $bp); $tax = $net - $taxable; }
            }
            $cg = $inter ? 0 : intdiv($tax, 2);
            $t['taxable'] += $taxable; $t['tax'] += $tax; $t['cgst'] += $cg; $t['sgst'] += $inter ? 0 : $tax - $cg; $t['igst'] += $inter ? $tax : 0;
        }
        $raw = $t['taxable'] + $t['tax'];
        $total = intdiv($raw + 50, 100) * 100;   // to the nearest rupee
        $due = $str($in['due_date'] ?? '', 10);
        $date = $str($in['bill_date'] ?? '', 10) ?: self::today();
        foreach (['bill_date' => $date, 'due_date' => $due] as $k => $d) {
            if ($d !== '' && !preg_match('/^\d{4}-\d{2}-\d{2}$/', $d)) self::raise('Dates must be YYYY-MM-DD');
        }
        if ($due !== '' && $due < $date) self::raise('The due date is before the bill date');
        return ['customer' => $cust, 'ship_to' => $ship, 'place_of_supply' => $pos !== '' ? $pos : null, 'price_mode' => $mode, 'items' => $items,
            'discount_paise' => $disc, 'taxable_paise' => $t['taxable'], 'cgst_paise' => $t['cgst'], 'sgst_paise' => $t['sgst'], 'igst_paise' => $t['igst'],
            'tax_paise' => $t['tax'], 'round_off_paise' => $total - $raw, 'total_paise' => $total, 'notes' => $str($in['notes'] ?? '', 4000) ?: null,
            'bill_date' => $date, 'due_date' => $due !== '' ? $due : null];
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
                $kind = $old['kind'];
            } else {
                $kind = (string) ($b['kind'] ?? '');
                if (!in_array($kind, ['gst', 'non_gst'], true)) self::raise('Choose the bill type first: GST tax invoice or non-GST bill');
            }
            $row = self::compute($b, $kind);
            $row['user_id'] = self::userFor($row['customer']['email']);
            $row['updated_by'] = Ctx::uid();
            if ($id === '') {
                $row += ['id' => Db::uuid(), 'kind' => $kind, 'status' => 'draft', 'created_by' => Ctx::uid()];
                $new = Db::insertRow('bills', $row);
                Activity::log(['action' => 'bill.create', 'section' => 'billing', 'entity' => 'bills', 'entity_id' => $new['id'], 'status' => 'draft',
                    'new' => ['kind' => $kind, 'customer' => $row['customer']['name'], 'total_paise' => $row['total_paise']]]);
            } else {
                $new = Db::updateRow('bills', 'id', $id, $row);
                Activity::log(['action' => 'bill.edit', 'section' => 'billing', 'entity' => 'bills', 'entity_id' => $id, 'status' => 'draft',
                    'old' => ['customer' => $old['customer']['name'] ?? '', 'total_paise' => $old['total_paise']], 'new' => ['customer' => $row['customer']['name'], 'total_paise' => $row['total_paise']]]);
            }
            return self::get($new['id']);
        });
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
        $copy = ['kind' => $r['kind'], 'customer' => $r['customer'], 'ship_to' => $r['ship_to'], 'place_of_supply' => $r['place_of_supply'], 'price_mode' => $r['price_mode'],
            'items' => $r['items'], 'discount_paise' => $r['discount_paise'], 'notes' => $r['notes'], 'bill_date' => self::today()];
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
            $gst = $r['kind'] === 'gst';
            if ($gst && !Ctx::isAdmin()) self::raise('Only the administrator can issue GST tax invoices', 403);
            if (!$gst && !Ctx::isAdmin() && !Ctx::can('billing.issue')) self::raise('You do not have permission to issue bills', 403);
            $sup = self::supplierInfo();
            if ($gst && !$sup['registered']) self::raise('Add CRDC’s GSTIN and state in Settings > Bills before issuing a GST tax invoice', 409);
            // Recalculate with today's settings (the home state decides CGST + SGST or IGST).
            $row = self::compute($r, $r['kind']);
            if ($row['customer']['name'] === '') self::raise('Add the customer’s name');
            if (!$row['items']) self::raise('Add at least one line');
            if ($row['total_paise'] <= 0) self::raise('The bill total must be more than ₹0');
            if ($gst) {
                if (!$row['place_of_supply']) self::raise('Choose the place of supply');
                foreach ($row['items'] as $n => $i) {
                    if ($i['hsn'] === '') self::raise('Line ' . ($n + 1) . ' needs an HSN / SAC code');
                    if ($i['gst_rate'] === null) self::raise('Line ' . ($n + 1) . ' needs a GST rate (0% is allowed)');
                }
            }
            $today = self::today();
            if ($row['bill_date'] > $today) self::raise('The bill date cannot be in the future');
            $series = $gst ? 'TI' : 'BL';
            $fy = self::fy($row['bill_date']);
            $last = Db::value("SELECT MAX(bill_date) FROM bills WHERE kind = ? AND status <> 'draft' AND number LIKE ?", [$r['kind'], "$series/$fy/%"]);
            if ($last && $row['bill_date'] < $last) self::raise("Bills are numbered in date order. The last $series bill this year is dated $last, so this one cannot be dated earlier.");
            $name = "bill:$series:$fy";
            Db::run('INSERT IGNORE INTO counters (name, value) VALUES (?, 0)', [$name]);
            Db::run('UPDATE counters SET value = LAST_INSERT_ID(value + 1) WHERE name = ?', [$name]);
            $n = (int) Db::value('SELECT LAST_INSERT_ID()');
            $number = "$series/$fy/" . str_pad((string) $n, 5, '0', STR_PAD_LEFT);
            $row += ['number' => $number, 'status' => 'issued', 'supplier' => self::supplierSnapshot($r['kind']), 'issued_by' => Ctx::uid(), 'issued_at' => Db::now(),
                'user_id' => self::userFor($row['customer']['email'])];
            Db::updateRow('bills', 'id', $id, $row);
            Activity::log(['action' => 'bill.issue', 'section' => 'billing', 'entity' => 'bills', 'entity_id' => $id, 'status' => 'issued',
                'new' => ['number' => $number, 'kind' => $r['kind'], 'customer' => $row['customer']['name'], 'total_paise' => $row['total_paise']]]);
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

    /* -------------------------------------------------------- HSN / SAC -- */
    private static function codeOut(array $r): array
    {
        return ['id' => $r['id'], 'code' => $r['code'], 'kind' => $r['kind'], 'description' => $r['description'], 'rate' => $r['rate'] === null ? null : (float) $r['rate'],
            'note' => $r['note'], 'source' => $r['source'], 'verified_on' => $r['verified_on'], 'active' => (bool) (int) $r['active'], 'updated_at' => Db::isoOut((string) $r['updated_at'])];
    }

    private static function codes(array $b): array
    {
        Ctx::requireUser();
        if (!Ctx::isAdmin() && !Ctx::can('billing.view') && !Ctx::can('billing.create')) self::raise('You do not have permission to view HSN / SAC codes', 403);
        $w = [Ctx::isAdmin() && !empty($b['all']) ? '1 = 1' : 'active = 1'];
        $p = [];
        $k = (string) ($b['kind'] ?? '');
        if (in_array($k, ['hsn', 'sac'], true)) { $w[] = 'kind = ?'; $p[] = $k; }
        $q = trim((string) ($b['q'] ?? ''));
        if ($q !== '') {
            if (preg_match('/^\d+$/', $q)) { $w[] = 'code LIKE ?'; $p[] = $q . '%'; }
            else foreach (array_slice(preg_split('/\s+/', $q) ?: [], 0, 5) as $word) { $w[] = '(description LIKE ? OR note LIKE ?)'; array_push($p, "%$word%", "%$word%"); }
        }
        $rows = Db::all('SELECT * FROM tax_codes WHERE ' . implode(' AND ', $w) . ' ORDER BY rate IS NULL, rate, code LIMIT 500', $p);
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
        return ['code' => $code, 'kind' => str_starts_with($code, '99') ? 'sac' : 'hsn', 'description' => $desc, 'rate' => $rate,
            'note' => mb_substr(trim((string) ($c['note'] ?? '')), 0, 300) ?: null, 'verified_on' => $v !== '' ? $v : null];
    }

    private static function codeSave(array $b): array
    {
        self::needAdmin('Only the administrator can change HSN / SAC codes');
        $row = self::cleanCode($b);
        $row['source'] = mb_substr(trim((string) ($b['source'] ?? '')), 0, 200) ?: 'Entered by hand';
        $row['active'] = !isset($b['active']) || $b['active'] ? 1 : 0;
        $row['updated_by'] = Ctx::uid();
        $id = (string) ($b['id'] ?? '');
        if ($id !== '') {
            $old = Db::one('SELECT * FROM tax_codes WHERE id = ?', [$id]);
            if (!$old) self::raise('Code not found', 404);
            Db::updateRow('tax_codes', 'id', $id, $row);
            Activity::log(['action' => 'tax_code.edit', 'section' => 'billing', 'entity' => 'tax_codes', 'entity_id' => $id,
                'old' => ['code' => $old['code'], 'rate' => $old['rate'], 'description' => $old['description'], 'verified_on' => $old['verified_on'], 'active' => (int) $old['active']],
                'new' => ['code' => $row['code'], 'rate' => $row['rate'], 'description' => $row['description'], 'verified_on' => $row['verified_on'], 'active' => $row['active']]]);
        } else {
            $id = Db::uuid();
            Db::insertRow('tax_codes', $row + ['id' => $id]);
            Activity::log(['action' => 'tax_code.add', 'section' => 'billing', 'entity' => 'tax_codes', 'entity_id' => $id, 'new' => ['code' => $row['code'], 'rate' => $row['rate'], 'description' => $row['description']]]);
        }
        return ['code' => self::codeOut(Db::one('SELECT * FROM tax_codes WHERE id = ?', [$id]))];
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
        foreach ($rows as $n => $raw) {
            try {
                $c = self::cleanCode(is_array($raw) ? $raw : [], $n + 1);
            } catch (HttpError $e) {
                $plan['skipped'][] = ['row' => $n + 1, 'reason' => $e->getMessage()];
                continue;
            }
            if ($verified !== '' && $c['verified_on'] === null) $c['verified_on'] = $verified;
            $same = $existing[$c['code']] ?? [];
            $match = count($same) === 1 ? $same[0] : (array_values(array_filter($same, fn($r) => mb_strtolower($r['description']) === mb_strtolower($c['description'])))[0] ?? null);
            if (!$match) { $plan['add'][] = $c; continue; }
            $changes = [];
            foreach (['description', 'rate', 'note', 'verified_on'] as $k) {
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
                $set = array_map(fn($ch) => $ch['to'], $u['changes']) + ['source' => $source, 'updated_by' => Ctx::uid()];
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
