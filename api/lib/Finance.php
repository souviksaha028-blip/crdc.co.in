<?php
// FILE #1062 · API: Accounts & GST returns (expenses, purchase bills, GSTR-2B matching, sales register, GST summary, income-tax records, exports) · see docs/FILE-MAP.md
declare(strict_types=1);

namespace Crdc;

/**
 * functions/v1/finance (third addendum §3). Nothing here talks to the GST portal: returns are filed by CRDC on
 * gst.gov.in (or through a provider CRDC chooses later). This area prepares, reconciles and exports.
 *
 *  - Expenses and purchase bills: entered by hand, imported from CSV, or made from GSTR-2B lines. Input tax
 *    credit is never assumed: every bill with GST starts as "needs review" until someone with the approve
 *    permission marks it eligible or not. Changing the amounts of a reviewed bill sends it back to review.
 *  - Sales: built from what CRDC issued, using the tax stored on each issued bill and invoice (never
 *    recalculated with today's settings). Cancelled bills are listed but not counted.
 *  - Every figure is an estimate for CRDC and its accountant, not a filed return or a tax assessment.
 *  - Permissions (Access 'finance'): view, manage, approve, export. Deleting, and marking a return filed (with
 *    the ARN the portal gave), stay with the administrator. Imports, edits, reviews, exports, file views are logged.
 */
final class Finance
{
    public const CATEGORIES = ['Art materials & supplies', 'Rent', 'Electricity & utilities', 'Internet & phone', 'Salaries & wages', 'Professional fees',
        'Travel & conveyance', 'Printing & stationery', 'Repairs & maintenance', 'Software & subscriptions', 'Shipping & courier', 'Bank & payment charges',
        'Advertising & marketing', 'Exhibition & event costs', 'Equipment & furniture', 'Other'];
    private const METHODS = ['cash', 'upi', 'bank', 'card', 'cheque', 'other'];
    private const GSTIN = '/^[0-9]{2}[A-Z]{5}[0-9]{4}[A-Z][1-9A-Z]Z[0-9A-Z]$/';
    private const RATES = [0.0, 0.1, 0.25, 1.0, 1.5, 3.0, 5.0, 6.0, 7.5, 12.0, 18.0, 28.0, 40.0];
    private const B2CL_LIMIT = 10000000;   // ₹1,00,000 in paise: inter-state invoices to unregistered buyers above this go to B2CL
    private const BASIS = 'Accrual basis: income by the date of each issued bill or invoice, expenses by the supplier’s bill date, all before GST. '
        . 'GST collected is owed to the government and eligible input tax credit is recoverable, so neither is counted as income or expense. '
        . 'GST on bills marked “not eligible” is part of the cost. Equipment bought (capital) is not a running expense: your accountant applies depreciation. '
        . 'This is an estimate for CRDC and its accountant, not a return or a tax assessment.';
    public const ESTIMATE = 'Estimate, not a filed return. File on gst.gov.in (or through your accountant or provider) and check the portal’s own figures.';

    private static function raise(string $msg, int $code = 400): never
    {
        throw new HttpError($code, $msg, $code === 403 ? '42501' : 'P0001');
    }

    public static function route(): never
    {
        $b = Http::json();
        $id = (string) ($b['id'] ?? '');
        Http::send(match ((string) ($b['action'] ?? '')) {
            'settings' => self::settingsOut(),
            'overview' => self::overview($b),
            'expenses' => self::expenses($b),
            'expense_save' => ['expense' => self::expenseSave($b)],
            'expense_delete' => self::expenseDelete($id),
            'expense_itc' => ['expense' => self::expenseItc($b)],
            'expenses_import' => self::expensesImport($b),
            'file_add' => self::fileAdd($b),
            'file_get' => self::fileGet($b),
            'file_delete' => self::fileDelete($b),
            'portal_import' => self::portalImport($b),
            'portal' => self::portalList($b),
            'portal_to_expense' => ['expense' => self::portalToExpense($id)],
            'match' => ['matched' => self::matchAll(true)],
            'sales' => self::salesOut($b),
            'gst' => self::gstSummary($b),
            'return_mark' => self::returnMark($b),
            'records' => self::records($b),
            'record_save' => ['record' => self::recordSave($b)],
            'record_delete' => self::recordDelete($id),
            'export' => self::export($b),
            'log' => self::log($b),
            default => self::raise('Unknown action'),
        });
    }

    /* ------------------------------------------------------------- access -- */
    public static function can(string $a): bool
    {
        return Ctx::isAdmin() || Ctx::can("finance.$a");
    }

    private static function need(string $a): void
    {
        Ctx::requireUser();
        $msg = ['view' => 'You do not have permission to see the accounts', 'manage' => 'You do not have permission to change the accounts',
            'approve' => 'You do not have permission to review input tax credit', 'export' => 'You do not have permission to export the accounts'][$a];
        if (!self::can($a)) self::raise($msg, 403);
    }

    private static function needAdmin(string $msg): void
    {
        Ctx::requireUser();
        if (!Ctx::isAdmin()) self::raise($msg, 403);
    }

    private static function audit(string $action, ?string $entity, ?string $id, ?array $new = null, ?array $old = null): void
    {
        Activity::log(['action' => "finance.$action", 'section' => 'finance', 'entity' => $entity, 'entity_id' => $id, 'new' => $new, 'old' => $old]);
    }

    /* ------------------------------------------------------------ helpers -- */
    private static function today(): string
    {
        return (new \DateTimeImmutable('now', new \DateTimeZone('Asia/Kolkata')))->format('Y-m-d');
    }

    /** "26-27" for a date between 1 April 2026 and 31 March 2027. */
    public static function fy(string $date): string
    {
        $y = (int) substr($date, 0, 4);
        $start = (int) substr($date, 5, 2) >= 4 ? $y : $y - 1;
        return substr((string) $start, -2) . '-' . substr((string) ($start + 1), -2);
    }

    /** [from, to] of a financial year "26-27". */
    private static function fyRange(string $fy): array
    {
        if (!preg_match('/^(\d{2})-(\d{2})$/', $fy, $m) || ((int) $m[1] + 1) % 100 !== (int) $m[2]) self::raise('Choose a financial year like 26-27');
        $y = 2000 + (int) $m[1];
        return ["$y-04-01", ($y + 1) . '-03-31'];
    }

    /** [from, to] for "MMYYYY". */
    private static function periodRange(string $p): array
    {
        if (!preg_match('/^(0[1-9]|1[0-2])(20\d{2})$/', $p, $m)) self::raise('Choose a month (MMYYYY)');
        $from = "$m[2]-$m[1]-01";
        return [$from, (new \DateTimeImmutable($from))->modify('last day of this month')->format('Y-m-d')];
    }

    private static function range(array $b): array
    {
        $from = (string) ($b['from'] ?? '');
        $to = (string) ($b['to'] ?? '');
        if ($from === '' && $to === '') return self::fyRange(self::fy(self::today()));
        foreach ([$from, $to] as $d) if (!preg_match('/^\d{4}-\d{2}-\d{2}$/', $d) || !strtotime($d)) self::raise('Dates must be YYYY-MM-DD');
        if ($to < $from) self::raise('The end date is before the start date');
        return [$from, $to];
    }

    private static function str(mixed $v, int $max): string
    {
        return mb_substr(trim(preg_replace('/\s+/u', ' ', (string) ($v ?? '')) ?? ''), 0, $max);
    }

    /** "1,234.50" or 1234.5 → paise. */
    private static function paise(mixed $v, string $what): int
    {
        if ($v === null || $v === '') return 0;
        if (is_int($v)) return $v;
        $s = str_replace([',', '₹', ' '], '', (string) $v);
        if (!is_numeric($s)) self::raise("$what is not a number");
        $p = (int) round((float) $s * 100);
        if ($p < 0 || $p > 100000000000) self::raise("$what is out of range");
        return $p;
    }

    private static function json(mixed $v): array
    {
        if (is_array($v)) return $v;
        return is_string($v) && $v !== '' ? (json_decode($v, true) ?: []) : [];
    }

    private static function home(): array
    {
        return Tax::supplier();
    }

    private static function stateCode(?string $state): string
    {
        return $state ? (Bills::STATES[$state] ?? '') : '';
    }

    private static function stateOfCode(string $code): ?string
    {
        $s = array_search($code, Bills::STATES, true);
        return $s === false ? null : $s;
    }

    private static function normNo(?string $n): string
    {
        // KAS/0101, kas-101 and KAS 101 are the same bill: letters and digits only, no leading zeros in a number.
        $s = preg_replace('/[^A-Z0-9]/', '', strtoupper((string) $n)) ?? '';
        return preg_replace('/(?<![0-9])0+(?=[0-9])/', '', $s) ?? $s;
    }

    /* ----------------------------------------------------------- settings -- */
    private static function settingsOut(): array
    {
        self::need('view');
        $h = self::home();
        $fys = [];
        $cur = self::fy(self::today());
        $y = 2000 + (int) substr($cur, 0, 2);
        for ($i = 0; $i < 6; $i++) $fys[] = substr((string) ($y - $i), -2) . '-' . substr((string) ($y - $i + 1), -2);
        return ['can' => ['view' => true, 'manage' => self::can('manage'), 'approve' => self::can('approve'), 'export' => self::can('export'), 'admin' => Ctx::isAdmin()],
            'registered' => $h['registered'], 'gstin' => $h['gstin'] ?: null, 'state' => $h['state'] ?: null, 'categories' => self::CATEGORIES, 'methods' => self::METHODS,
            'rates' => self::RATES, 'states' => array_keys(Bills::STATES), 'today' => self::today(), 'fy' => $cur, 'fys' => $fys, 'basis' => self::BASIS, 'estimate' => self::ESTIMATE];
    }

    /* ----------------------------------------------------------- expenses -- */
    private static function expenseOut(array $r): array
    {
        $o = Db::out('expenses', $r);
        foreach (['taxable_paise', 'cgst_paise', 'sgst_paise', 'igst_paise', 'cess_paise', 'total_paise'] as $k) $o[$k] = (int) $o[$k];
        $o['gst_paise'] = $o['cgst_paise'] + $o['sgst_paise'] + $o['igst_paise'];
        $o['reverse_charge'] = (bool) $o['reverse_charge'];
        $o['gst_rate'] = $o['gst_rate'] === null ? null : (float) $o['gst_rate'];
        $o['files'] = array_map(fn($f) => ['path' => $f['path'], 'name' => $f['name'], 'size' => $f['size'] ?? 0, 'type' => $f['type'] ?? ''], self::json($o['files']));
        if ($o['itc_by']) $o['itc_by_name'] = Db::value('SELECT COALESCE(NULLIF(full_name, \'\'), email) FROM profiles WHERE id = ?', [$o['itc_by']]);
        return $o;
    }

    private static function expenses(array $b): array
    {
        self::need('view');
        [$from, $to] = self::range($b);
        $sql = 'SELECT * FROM expenses WHERE bill_date BETWEEN ? AND ?';
        $p = [$from, $to];
        $itc = (string) ($b['itc'] ?? '');
        if (in_array($itc, ['none', 'review', 'eligible', 'ineligible'], true)) { $sql .= ' AND itc_status = ?'; $p[] = $itc; }
        $q = self::str($b['q'] ?? '', 80);
        if ($q !== '') { $sql .= ' AND (supplier_name LIKE ? OR invoice_no LIKE ? OR supplier_gstin LIKE ? OR description LIKE ?)'; array_push($p, "%$q%", "%$q%", "%$q%", "%$q%"); }
        $rows = Db::all($sql . ' ORDER BY bill_date DESC, created_at DESC LIMIT 1000', $p);
        return ['from' => $from, 'to' => $to, 'expenses' => array_map([self::class, 'expenseOut'], $rows)];
    }

    /** Clean one expense from a form or an import row. Returns the columns to store. */
    private static function cleanExpense(array $in, string $at = ''): array
    {
        $pre = $at !== '' ? "$at: " : '';
        $date = self::str($in['bill_date'] ?? '', 10);
        if (preg_match('#^(\d{1,2})[/-](\d{1,2})[/-](\d{4})$#', $date, $m)) $date = sprintf('%04d-%02d-%02d', $m[3], $m[2], $m[1]);   // 15/04/2026
        if (!preg_match('/^\d{4}-\d{2}-\d{2}$/', $date) || !checkdate((int) substr($date, 5, 2), (int) substr($date, 8, 2), (int) substr($date, 0, 4))) self::raise($pre . 'Enter the bill date (YYYY-MM-DD)');
        if ($date > self::today()) self::raise($pre . 'The bill date cannot be in the future');
        $name = self::str($in['supplier_name'] ?? '', 200);
        if ($name === '') self::raise($pre . 'Enter the supplier’s name');
        $gstin = strtoupper(str_replace(' ', '', self::str($in['supplier_gstin'] ?? '', 20)));
        if ($gstin !== '' && !preg_match(self::GSTIN, $gstin)) self::raise($pre . 'The supplier GSTIN is not valid (15 characters, e.g. 19ABCDE1234F1Z5)');
        $state = self::str($in['supplier_state'] ?? '', 60);
        if ($state === '' && $gstin !== '') $state = (string) self::stateOfCode(substr($gstin, 0, 2));
        if ($state !== '' && !isset(Bills::STATES[$state])) self::raise($pre . 'Choose the supplier’s state from the list');
        if ($gstin !== '' && $state !== '' && substr($gstin, 0, 2) !== Bills::STATES[$state]) self::raise($pre . 'The GSTIN starts with ' . substr($gstin, 0, 2) . ', but ' . $state . ' is state code ' . Bills::STATES[$state]);
        $cat = self::str($in['category'] ?? '', 60);
        if (!in_array($cat, self::CATEGORIES, true)) self::raise($pre . 'Choose a category from the list');
        $kind = ($in['kind'] ?? '') === 'capital' ? 'capital' : 'expense';
        $hsn = preg_replace('/\s+/', '', (string) ($in['hsn'] ?? '')) ?? '';
        if ($hsn !== '' && !preg_match('/^[0-9]{4,8}$/', $hsn)) self::raise($pre . 'The HSN / SAC code must be 4 to 8 digits');
        $rate = ($in['gst_rate'] ?? '') === '' || $in['gst_rate'] === null ? null : (float) str_replace('%', '', (string) $in['gst_rate']);
        if ($rate !== null && !in_array($rate, self::RATES, true)) self::raise($pre . "GST rate $rate% is not a GST rate");
        $taxable = self::paise($in['taxable_paise'] ?? $in['taxable'] ?? 0, $pre . 'The amount before GST');
        $heads = [];
        foreach (['cgst', 'sgst', 'igst', 'cess'] as $h) $heads[$h] = self::paise($in[$h . '_paise'] ?? $in[$h] ?? 0, $pre . strtoupper($h));
        $home = self::home();
        $inter = $state !== '' && $home['state'] !== '' && strcasecmp($state, $home['state']) !== 0;
        if ($rate && !$heads['cgst'] && !$heads['sgst'] && !$heads['igst']) {
            // Only the rate was given: split it the usual way (the person can type the bill's exact figures instead).
            $tax = (int) round($taxable * $rate / 100);
            if ($inter) $heads['igst'] = $tax; else { $heads['cgst'] = intdiv($tax, 2); $heads['sgst'] = $tax - $heads['cgst']; }
        }
        if ($heads['igst'] && ($heads['cgst'] || $heads['sgst'])) self::raise($pre . 'A bill has either IGST or CGST + SGST, not both');
        if (abs($heads['cgst'] - $heads['sgst']) > 100) self::raise($pre . 'CGST and SGST should be equal');
        $gst = $heads['cgst'] + $heads['sgst'] + $heads['igst'];
        if ($gst && !$rate) self::raise($pre . 'Choose the GST rate printed on the bill');
        $sum = $taxable + $gst + $heads['cess'];
        $total = ($in['total_paise'] ?? $in['total'] ?? '') === '' ? $sum : self::paise($in['total_paise'] ?? $in['total'], $pre . 'The bill total');
        if (abs($total - $sum) > 100) self::raise($pre . 'The total (' . number_format($total / 100, 2) . ') does not match the amount before GST plus GST (' . number_format($sum / 100, 2) . ')');
        if ($total <= 0) self::raise($pre . 'The bill total must be more than ₹0');
        $pay = (string) ($in['payment_status'] ?? 'unpaid');
        if (!in_array($pay, ['unpaid', 'part', 'paid'], true)) $pay = 'unpaid';
        $method = (string) ($in['payment_method'] ?? '');
        if ($method !== '' && !in_array($method, self::METHODS, true)) self::raise($pre . 'Choose how it was paid from the list');
        $paidOn = self::str($in['paid_on'] ?? '', 10);
        if ($paidOn !== '' && !preg_match('/^\d{4}-\d{2}-\d{2}$/', $paidOn)) self::raise($pre . 'The payment date must be YYYY-MM-DD');
        return ['kind' => $kind, 'bill_date' => $date, 'supplier_name' => $name, 'supplier_gstin' => $gstin ?: null, 'supplier_state' => $state ?: null,
            'invoice_no' => self::str($in['invoice_no'] ?? '', 40) ?: null, 'category' => $cat, 'description' => self::str($in['description'] ?? '', 1000) ?: null,
            'hsn' => $hsn ?: null, 'gst_rate' => $gst ? $rate : null, 'taxable_paise' => $taxable, 'cgst_paise' => $heads['cgst'], 'sgst_paise' => $heads['sgst'],
            'igst_paise' => $heads['igst'], 'cess_paise' => $heads['cess'], 'total_paise' => $total, 'reverse_charge' => !empty($in['reverse_charge']) ? 1 : 0,
            'payment_status' => $pay, 'payment_method' => $method ?: null, 'paid_on' => $paidOn ?: null, 'notes' => self::str($in['notes'] ?? '', 1000) ?: null];
    }

    private const AMOUNT_KEYS = ['supplier_gstin', 'invoice_no', 'bill_date', 'taxable_paise', 'cgst_paise', 'sgst_paise', 'igst_paise', 'cess_paise', 'gst_rate', 'reverse_charge', 'kind'];

    private static function expenseSave(array $b): array
    {
        self::need('manage');
        $row = self::cleanExpense($b);
        $id = (string) ($b['id'] ?? '');
        $gst = $row['cgst_paise'] + $row['sgst_paise'] + $row['igst_paise'];
        return Db::tx(function () use ($row, $id, $gst) {
            if ($id !== '') {
                $old = Db::isUuid($id) ? Db::one('SELECT * FROM expenses WHERE id = ? FOR UPDATE', [$id]) : null;
                if (!$old) self::raise('Expense not found', 404);
                $changed = [];
                foreach (self::AMOUNT_KEYS as $k) if ((string) ($old[$k] ?? '') !== (string) ($row[$k] ?? '')
                    && !(is_numeric($old[$k] ?? null) && is_numeric($row[$k] ?? null) && (float) $old[$k] === (float) $row[$k])) $changed[] = $k;
                if (!$gst) $row += ['itc_status' => 'none', 'itc_by' => null, 'itc_at' => null];
                elseif ($old['itc_status'] === 'none' || ($changed && $old['itc_status'] !== 'review')) {
                    // A reviewed bill whose figures change must be reviewed again.
                    $row += ['itc_status' => 'review', 'itc_by' => null, 'itc_at' => null, 'itc_note' => $old['itc_status'] === 'none' ? null : 'Sent back to review: the bill details changed'];
                }
                if ($changed) $row += ['match_status' => 'unchecked', 'portal_id' => null];
                $row['updated_by'] = Ctx::uid();
                Db::updateRow('expenses', 'id', $id, $row);
                if ($changed) Db::run('UPDATE portal_purchases SET expense_id = NULL WHERE expense_id = ?', [$id]);
                self::audit('expense.edit', 'expenses', $id, ['supplier' => $row['supplier_name'], 'invoice' => $row['invoice_no'], 'total_paise' => $row['total_paise'], 'changed' => $changed ?: null, 'itc' => $row['itc_status'] ?? null],
                    ['total_paise' => (int) $old['total_paise'], 'itc' => $old['itc_status']]);
            } else {
                $id = Db::uuid();
                Db::insertRow('expenses', $row + ['id' => $id, 'itc_status' => $gst ? 'review' : 'none', 'files' => [], 'source' => 'manual', 'created_by' => Ctx::uid(), 'updated_by' => Ctx::uid()]);
                self::audit('expense.add', 'expenses', $id, ['supplier' => $row['supplier_name'], 'invoice' => $row['invoice_no'], 'total_paise' => $row['total_paise']]);
            }
            self::matchOne($id);
            return self::expenseOut(Db::one('SELECT * FROM expenses WHERE id = ?', [$id]));
        });
    }

    private static function expenseDelete(string $id): array
    {
        self::needAdmin('Only the administrator can delete an expense');
        $old = Db::isUuid($id) ? Db::one('SELECT * FROM expenses WHERE id = ?', [$id]) : null;
        if (!$old) self::raise('Expense not found', 404);
        Db::tx(function () use ($id) {
            Db::run('UPDATE portal_purchases SET expense_id = NULL WHERE expense_id = ?', [$id]);
            Db::run('DELETE FROM expenses WHERE id = ?', [$id]);
        });
        foreach (self::json($old['files']) as $f) BillDocs::dropFile($f);
        self::audit('expense.delete', 'expenses', $id, null, ['supplier' => $old['supplier_name'], 'invoice' => $old['invoice_no'], 'date' => $old['bill_date'], 'total_paise' => (int) $old['total_paise'], 'itc' => $old['itc_status']]);
        return ['ok' => true];
    }

    /** The input tax credit decision for one bill, by someone allowed to approve it. */
    private static function expenseItc(array $b): array
    {
        self::need('approve');
        $id = (string) ($b['id'] ?? '');
        $status = (string) ($b['status'] ?? '');
        if (!in_array($status, ['review', 'eligible', 'ineligible'], true)) self::raise('Choose eligible, not eligible or needs review');
        $note = self::str($b['note'] ?? '', 500);
        if ($status === 'ineligible' && $note === '') self::raise('Say why the credit is not eligible (for example: blocked credit, personal use, supplier did not file)');
        return Db::tx(function () use ($id, $status, $note) {
            $r = Db::isUuid($id) ? Db::one('SELECT * FROM expenses WHERE id = ? FOR UPDATE', [$id]) : null;
            if (!$r) self::raise('Expense not found', 404);
            if ($r['itc_status'] === 'none') self::raise('This bill has no GST, so there is no credit to review');
            if ($status === 'eligible' && !$r['supplier_gstin']) self::raise('Credit needs the supplier’s GSTIN on the bill. Add it first.');
            Db::updateRow('expenses', 'id', $id, ['itc_status' => $status, 'itc_note' => $note ?: null, 'itc_by' => $status === 'review' ? null : Ctx::uid(), 'itc_at' => $status === 'review' ? null : Db::now()]);
            self::audit('itc.' . $status, 'expenses', $id, ['status' => $status, 'note' => $note ?: null, 'gst_paise' => (int) $r['cgst_paise'] + (int) $r['sgst_paise'] + (int) $r['igst_paise'], 'match' => $r['match_status']], ['status' => $r['itc_status']]);
            return self::expenseOut(Db::one('SELECT * FROM expenses WHERE id = ?', [$id]));
        });
    }

    /* ------------------------------------------------------- CSV import -- */
    /** Header names accepted in the CSV (lower case, spaces as _). */
    private const CSV_COLS = ['bill_date' => ['date', 'bill_date', 'invoice_date'], 'supplier_name' => ['supplier', 'supplier_name', 'vendor'], 'supplier_gstin' => ['supplier_gstin', 'gstin'],
        'supplier_state' => ['supplier_state', 'state'], 'invoice_no' => ['invoice_no', 'invoice_number', 'bill_no', 'reference'], 'category' => ['category'], 'description' => ['description', 'details'],
        'hsn' => ['hsn', 'sac', 'hsn_sac'], 'gst_rate' => ['gst_rate', 'rate'], 'taxable' => ['amount_before_gst', 'taxable_value', 'taxable', 'amount'], 'cgst' => ['cgst'], 'sgst' => ['sgst'],
        'igst' => ['igst'], 'cess' => ['cess'], 'total' => ['total', 'bill_total'], 'payment_status' => ['payment_status', 'paid'], 'payment_method' => ['payment_method', 'method'],
        'paid_on' => ['paid_on', 'payment_date'], 'kind' => ['kind', 'type'], 'notes' => ['notes']];

    private static function expensesImport(array $b): array
    {
        self::need('manage');
        $csv = (string) ($b['csv'] ?? '');
        if ($csv === '' || strlen($csv) > 2000000) self::raise('Choose a CSV file (up to 2 MB)');
        $csv = preg_replace('/^\xEF\xBB\xBF/', '', $csv) ?? $csv;
        $fh = fopen('php://temp', 'r+');
        fwrite($fh, $csv);
        rewind($fh);
        $head = fgetcsv($fh, 0, ',', '"', '');
        if (!$head) self::raise('The file is empty');
        $map = [];
        foreach ($head as $i => $h) {
            $k = trim(preg_replace('/[^a-z0-9]+/', '_', strtolower((string) $h)) ?? '', '_');
            foreach (self::CSV_COLS as $col => $names) if (in_array($k, $names, true) && !isset($map[$col])) $map[$col] = $i;
        }
        foreach (['bill_date', 'supplier_name', 'category'] as $need) if (!isset($map[$need])) self::raise('The CSV needs a “' . $need . '” column. Download the template to see the columns.');
        $rows = [];
        $errors = [];
        $line = 1;
        while (($cells = fgetcsv($fh, 0, ',', '"', '')) !== false) {
            $line++;
            if (count(array_filter($cells, fn($c) => trim((string) $c) !== '')) === 0) continue;
            if (count($rows) + count($errors) >= 500) { $errors[] = ['line' => $line, 'error' => 'Only 500 rows can be imported at once']; break; }
            $in = [];
            foreach ($map as $col => $i) $in[$col] = $cells[$i] ?? '';
            $in['payment_status'] = match (strtolower(trim((string) ($in['payment_status'] ?? '')))) { 'paid', 'yes', 'y' => 'paid', 'part', 'partly paid', 'partial' => 'part', default => 'unpaid' };
            $in['payment_method'] = strtolower(trim((string) ($in['payment_method'] ?? '')));
            $in['kind'] = strtolower(trim((string) ($in['kind'] ?? ''))) === 'capital' ? 'capital' : 'expense';
            try {
                $r = self::cleanExpense($in, "Line $line");
                $dup = $r['invoice_no'] ? Db::value('SELECT id FROM expenses WHERE supplier_name = ? AND invoice_no = ? AND bill_date = ?', [$r['supplier_name'], $r['invoice_no'], $r['bill_date']]) : null;
                if ($dup) { $errors[] = ['line' => $line, 'error' => "Line $line: already entered ({$r['supplier_name']}, {$r['invoice_no']})"]; continue; }
                $rows[] = ['line' => $line] + $r;
            } catch (HttpError $e) { $errors[] = ['line' => $line, 'error' => $e->getMessage()]; }
        }
        fclose($fh);
        $preview = array_map(fn($r) => ['line' => $r['line'], 'bill_date' => $r['bill_date'], 'supplier_name' => $r['supplier_name'], 'invoice_no' => $r['invoice_no'], 'category' => $r['category'],
            'taxable_paise' => $r['taxable_paise'], 'gst_paise' => $r['cgst_paise'] + $r['sgst_paise'] + $r['igst_paise'], 'total_paise' => $r['total_paise']], $rows);
        if (!empty($b['dry_run'])) return ['ok' => count($rows), 'errors' => $errors, 'rows' => $preview];
        if ($errors) self::raise('Fix the lines with problems first (' . count($errors) . '), then import again');
        if (!$rows) self::raise('There is nothing to import');
        $name = self::str($b['file_name'] ?? 'expenses.csv', 60);
        Db::tx(function () use ($rows) {
            foreach ($rows as $r) {
                unset($r['line']);
                $gst = $r['cgst_paise'] + $r['sgst_paise'] + $r['igst_paise'];
                Db::insertRow('expenses', $r + ['id' => $id = Db::uuid(), 'itc_status' => $gst ? 'review' : 'none', 'files' => [], 'source' => 'import', 'created_by' => Ctx::uid(), 'updated_by' => Ctx::uid()]);
                self::matchOne($id);
            }
        });
        self::audit('expenses.import', 'expenses', null, ['file' => $name, 'rows' => count($rows), 'total_paise' => array_sum(array_column($rows, 'total_paise'))]);
        return ['imported' => count($rows)];
    }

    /* -------------------------------------------------------------- files -- */
    private static function owner(array $b, bool $lock = false): array
    {
        $kind = (string) ($b['kind'] ?? 'expense');
        $table = ['expense' => 'expenses', 'record' => 'finance_records'][$kind] ?? self::raise('Unknown record type');
        $id = (string) ($b['id'] ?? '');
        $r = Db::isUuid($id) ? Db::one("SELECT id, files FROM $table WHERE id = ?" . ($lock ? ' FOR UPDATE' : ''), [$id]) : null;
        if (!$r) self::raise('Record not found', 404);
        return [$table, $r, self::json($r['files'])];
    }

    private static function fileAdd(array $b): array
    {
        self::need('manage');
        if (!is_array($b['file'] ?? null)) self::raise('Choose the file');
        return Db::tx(function () use ($b) {
            [$table, $r, $files] = self::owner($b, true);
            if (count($files) >= 10) self::raise('At most 10 documents can be kept with one record');
            $f = BillDocs::saveFile('finance/' . $r['id'], $b['file']);
            $files[] = $f;
            Db::updateRow($table, 'id', $r['id'], ['files' => $files, 'updated_by' => Ctx::uid()]);
            self::audit('file.add', $table, $r['id'], ['file' => $f['name'], 'size' => $f['size']]);
            return ['files' => array_map(fn($x) => ['path' => $x['path'], 'name' => $x['name'], 'size' => $x['size'] ?? 0, 'type' => $x['type'] ?? ''], $files)];
        });
    }

    private static function fileGet(array $b): array
    {
        self::need('view');
        [$table, $r, $files] = self::owner($b);
        foreach ($files as $f) {
            if ($f['path'] !== (string) ($b['path'] ?? '')) continue;
            $data = BillDocs::readFile($f);
            if ($data === null) self::raise('The file could not be opened', 500);
            self::audit('file.view', $table, $r['id'], ['file' => $f['name']]);
            return ['name' => $f['name'], 'type' => $f['type'], 'data' => base64_encode($data)];
        }
        self::raise('File not found', 404);
    }

    private static function fileDelete(array $b): array
    {
        self::need('manage');
        return Db::tx(function () use ($b) {
            [$table, $r, $files] = self::owner($b, true);
            $keep = [];
            $gone = null;
            foreach ($files as $f) { if ($f['path'] === (string) ($b['path'] ?? '')) $gone = $f; else $keep[] = $f; }
            if (!$gone) self::raise('File not found', 404);
            Db::updateRow($table, 'id', $r['id'], ['files' => $keep, 'updated_by' => Ctx::uid()]);
            BillDocs::dropFile($gone);
            self::audit('file.delete', $table, $r['id'], null, ['file' => $gone['name']]);
            return ['files' => array_map(fn($x) => ['path' => $x['path'], 'name' => $x['name'], 'size' => $x['size'] ?? 0, 'type' => $x['type'] ?? ''], $keep)];
        });
    }

    /* ------------------------------------------------- GSTR-2B (portal) -- */
    /**
     * The GSTR-2B JSON downloaded from gst.gov.in (Returns > GSTR-2B > Download JSON). Only B2B invoices and
     * B2B credit/debit notes are read: they carry the supplier, number, date, values and whether the portal shows
     * the credit as available. Nothing is sent anywhere.
     */
    private static function portalImport(array $b): array
    {
        self::need('manage');
        $raw = (string) ($b['json'] ?? '');
        if ($raw === '' || strlen($raw) > 8000000) self::raise('Choose the GSTR-2B JSON file (up to 8 MB)');
        $j = json_decode($raw, true);
        if (!is_array($j)) self::raise('This is not a JSON file. Download “GSTR-2B” as JSON from the GST portal.');
        $d = is_array($j['data'] ?? null) ? $j['data'] : $j;
        $docs = $d['docdata'] ?? null;
        $period = (string) ($d['rtnprd'] ?? '');
        if (!is_array($docs) || !preg_match('/^(0[1-9]|1[0-2])20\d{2}$/', $period)) self::raise('This does not look like a GSTR-2B file (no return period or document data)');
        $home = self::home();
        if ($home['gstin'] !== '' && !empty($d['gstin']) && strtoupper((string) $d['gstin']) !== $home['gstin']) self::raise('This GSTR-2B is for GSTIN ' . $d['gstin'] . ', not CRDC’s ' . $home['gstin']);
        $lines = [];
        $toDate = function (?string $v): ?string { return $v && preg_match('/^(\d{2})-(\d{2})-(\d{4})$/', $v, $m) ? "$m[3]-$m[2]-$m[1]" : null; };
        $sum = function (array $items): array {
            $t = ['taxable_paise' => 0, 'igst_paise' => 0, 'cgst_paise' => 0, 'sgst_paise' => 0, 'cess_paise' => 0];
            foreach ($items as $it) foreach (['taxable_paise' => 'txval', 'igst_paise' => 'igst', 'cgst_paise' => 'cgst', 'sgst_paise' => 'sgst', 'cess_paise' => 'cess'] as $k => $src) $t[$k] += (int) round(((float) ($it[$src] ?? 0)) * 100);
            return $t;
        };
        foreach (['b2b' => 'inv', 'cdnr' => 'nt'] as $sec => $list) {
            foreach ((array) ($docs[$sec] ?? []) as $sup) {
                $ctin = strtoupper((string) ($sup['ctin'] ?? ''));
                if (!preg_match(self::GSTIN, $ctin)) continue;
                foreach ((array) ($sup[$list] ?? []) as $doc) {
                    $no = self::str($doc[$sec === 'b2b' ? 'inum' : 'ntnum'] ?? '', 40);
                    if ($no === '') continue;
                    $t = $sum((array) ($doc['items'] ?? []));
                    $lines[] = ['period' => $period, 'section' => $sec, 'doc_type' => $sec === 'b2b' ? 'INV' : (strtoupper((string) ($doc['typ'] ?? 'C')) === 'D' ? 'D' : 'C'),
                        'supplier_gstin' => $ctin, 'supplier_name' => self::str($sup['trdnm'] ?? '', 200) ?: null, 'doc_no' => $no, 'doc_date' => $toDate($doc['dt'] ?? null),
                        'pos' => preg_match('/^\d{2}$/', (string) ($doc['pos'] ?? '')) ? (string) $doc['pos'] : null, 'reverse_charge' => strtoupper((string) ($doc['rev'] ?? 'N')) === 'Y' ? 1 : 0,
                        'total_paise' => (int) round(((float) ($doc['val'] ?? 0)) * 100), 'itc_available' => self::str($doc['itcavl'] ?? '', 3) ?: null,
                        'reason' => self::str($doc['rsn'] ?? '', 200) ?: null] + $t;
                }
            }
        }
        if (!$lines) self::raise('No B2B invoices or credit/debit notes were found in this file');
        if (!empty($b['dry_run'])) return ['period' => $period, 'documents' => count($lines), 'suppliers' => count(array_unique(array_column($lines, 'supplier_gstin'))),
            'taxable_paise' => array_sum(array_column($lines, 'taxable_paise')), 'gst_paise' => array_sum(array_map(fn($l) => $l['igst_paise'] + $l['cgst_paise'] + $l['sgst_paise'], $lines))];
        $ref = self::str($b['file_name'] ?? 'gstr2b.json', 40) . ' · ' . gmdate('Y-m-d H:i');
        $added = 0; $same = 0;
        Db::tx(function () use ($lines, $ref, &$added, &$same) {
            foreach ($lines as $l) {
                $ex = Db::value('SELECT id FROM portal_purchases WHERE period = ? AND supplier_gstin = ? AND doc_type = ? AND doc_no = ?', [$l['period'], $l['supplier_gstin'], $l['doc_type'], $l['doc_no']]);
                if ($ex) { Db::updateRow('portal_purchases', 'id', $ex, $l + ['import_ref' => $ref]); $same++; }
                else { Db::insertRow('portal_purchases', $l + ['id' => Db::uuid(), 'import_ref' => $ref, 'created_by' => Ctx::uid()]); $added++; }
            }
        });
        $matched = self::matchAll(false);
        self::audit('gstr2b.import', 'portal_purchases', null, ['period' => $period, 'file' => $ref, 'new' => $added, 'updated' => $same, 'matched' => $matched]);
        return ['period' => $period, 'added' => $added, 'updated' => $same, 'matched' => $matched];
    }

    private static function portalOut(array $r): array
    {
        $o = Db::out('portal_purchases', $r);
        foreach (['taxable_paise', 'cgst_paise', 'sgst_paise', 'igst_paise', 'cess_paise', 'total_paise'] as $k) $o[$k] = (int) $o[$k];
        $o['gst_paise'] = $o['cgst_paise'] + $o['sgst_paise'] + $o['igst_paise'];
        $o['reverse_charge'] = (bool) $o['reverse_charge'];
        return $o;
    }

    private static function portalList(array $b): array
    {
        self::need('view');
        $periods = array_column(Db::all('SELECT period, COUNT(*) n FROM portal_purchases GROUP BY period ORDER BY SUBSTR(period, 3, 4) DESC, SUBSTR(period, 1, 2) DESC'), 'n', 'period');
        $p = (string) ($b['period'] ?? '');
        if ($p === '' && $periods) $p = (string) array_key_first($periods);
        $rows = $p !== '' ? Db::all('SELECT * FROM portal_purchases WHERE period = ? ORDER BY supplier_name, doc_date', [$p]) : [];
        return ['periods' => array_map(fn($k, $n) => ['period' => (string) $k, 'count' => (int) $n], array_keys($periods), $periods), 'period' => $p ?: null, 'lines' => array_map([self::class, 'portalOut'], $rows)];
    }

    /** An expense entered from a GSTR-2B line (the supplier's own figures), still needing a category check and ITC review. */
    private static function portalToExpense(string $id): array
    {
        self::need('manage');
        return Db::tx(function () use ($id) {
            $l = Db::isUuid($id) ? Db::one('SELECT * FROM portal_purchases WHERE id = ? FOR UPDATE', [$id]) : null;
            if (!$l) self::raise('Portal line not found', 404);
            if ($l['expense_id']) self::raise('This document is already matched to an expense', 409);
            if ($l['doc_type'] !== 'INV') self::raise('Credit and debit notes are adjusted against the original bill; add them by hand');
            $tax = (int) $l['igst_paise'] + (int) $l['cgst_paise'] + (int) $l['sgst_paise'];
            $rate = (int) $l['taxable_paise'] > 0 ? round($tax * 100 / (int) $l['taxable_paise'], 2) : null;
            $near = null;
            foreach (self::RATES as $r) if ($rate !== null && abs($r - $rate) < 0.3) $near = $r;
            $eid = Db::uuid();
            Db::insertRow('expenses', ['id' => $eid, 'bill_date' => $l['doc_date'] ?: self::today(), 'supplier_name' => $l['supplier_name'] ?: $l['supplier_gstin'], 'supplier_gstin' => $l['supplier_gstin'],
                'supplier_state' => self::stateOfCode(substr($l['supplier_gstin'], 0, 2)), 'invoice_no' => $l['doc_no'], 'category' => 'Other', 'gst_rate' => $tax ? $near : null,
                'taxable_paise' => (int) $l['taxable_paise'], 'cgst_paise' => (int) $l['cgst_paise'], 'sgst_paise' => (int) $l['sgst_paise'], 'igst_paise' => (int) $l['igst_paise'],
                'cess_paise' => (int) $l['cess_paise'], 'total_paise' => max((int) $l['total_paise'], 1), 'reverse_charge' => (int) $l['reverse_charge'],
                'itc_status' => $tax ? 'review' : 'none', 'match_status' => 'matched', 'portal_id' => $l['id'], 'source' => 'portal', 'files' => [],
                'notes' => 'Entered from GSTR-2B ' . $l['period'] . '. Check the category and attach the bill.', 'created_by' => Ctx::uid(), 'updated_by' => Ctx::uid()]);
            Db::run('UPDATE portal_purchases SET expense_id = ? WHERE id = ?', [$eid, $id]);
            self::audit('expense.from_2b', 'expenses', $eid, ['supplier' => $l['supplier_gstin'], 'invoice' => $l['doc_no'], 'period' => $l['period']]);
            return self::expenseOut(Db::one('SELECT * FROM expenses WHERE id = ?', [$eid]));
        });
    }

    /** Match one expense with the GSTR-2B lines: same supplier GSTIN and bill number. */
    private static function matchOne(string $id): void
    {
        $e = Db::one('SELECT * FROM expenses WHERE id = ?', [$id]);
        if (!$e) return;
        if (!$e['supplier_gstin']) { Db::run("UPDATE expenses SET match_status = 'no_gstin', portal_id = NULL WHERE id = ?", [$id]); return; }
        $want = self::normNo($e['invoice_no']);
        $hit = null;
        if ($want !== '') foreach (Db::all("SELECT * FROM portal_purchases WHERE supplier_gstin = ? AND doc_type = 'INV' AND (expense_id IS NULL OR expense_id = ?)", [$e['supplier_gstin'], $id]) as $l) {
            if (self::normNo($l['doc_no']) === $want) { $hit = $l; break; }
        }
        if ($hit) {
            $tax = fn($r) => (int) $r['igst_paise'] + (int) $r['cgst_paise'] + (int) $r['sgst_paise'];
            $same = abs((int) $hit['taxable_paise'] - (int) $e['taxable_paise']) <= 100 && abs($tax($hit) - $tax($e)) <= 100;
            Db::run('UPDATE portal_purchases SET expense_id = NULL WHERE expense_id = ? AND id <> ?', [$id, $hit['id']]);
            Db::run('UPDATE portal_purchases SET expense_id = ? WHERE id = ?', [$id, $hit['id']]);
            Db::run('UPDATE expenses SET match_status = ?, portal_id = ? WHERE id = ?', [$same ? 'matched' : 'differs', $hit['id'], $id]);
            return;
        }
        // Not in any GSTR-2B uploaded so far: only said when a GSTR-2B covering that month or later is here.
        $latest = Db::value("SELECT MAX(CONCAT(SUBSTR(period, 3, 4), SUBSTR(period, 1, 2))) FROM portal_purchases");
        $status = $latest && str_replace('-', '', substr((string) $e['bill_date'], 0, 7)) <= $latest ? 'not_in_2b' : 'unchecked';
        Db::run('UPDATE expenses SET match_status = ?, portal_id = NULL WHERE id = ?', [$status, $id]);
    }

    private static function matchAll(bool $asked): int
    {
        if ($asked) self::need('manage');
        foreach (Db::all('SELECT id FROM expenses ORDER BY bill_date') as $r) self::matchOne($r['id']);
        $n = (int) Db::value("SELECT COUNT(*) FROM expenses WHERE match_status = 'matched'");
        if ($asked) self::audit('gstr2b.match', 'expenses', null, ['matched' => $n]);
        return $n;
    }

    /* -------------------------------------------------------------- sales -- */
    /** IST date of a UTC database time. */
    private static function istDate(string $utc): string
    {
        return (new \DateTimeImmutable($utc, new \DateTimeZone('UTC')))->setTimezone(new \DateTimeZone('Asia/Kolkata'))->format('Y-m-d');
    }

    /**
     * Every bill and invoice CRDC issued between two dates, with the tax stored on it. Cancelled bills are kept
     * (status 'cancelled', not counted). An online invoice whose payment was refunded is marked: it needs a credit note.
     */
    public static function sales(string $from, string $to): array
    {
        $home = self::home();
        $homeCode = self::stateCode($home['state']);
        $rows = [];
        $nonGst = fn(?string $t) => $t !== null && !(Tax::treatment($t)['charges_gst'] ?? false);
        foreach (Db::all("SELECT * FROM bills WHERE status IN ('issued', 'cancelled') AND bill_date BETWEEN ? AND ? ORDER BY bill_date, number", [$from, $to]) as $r) {
            $c = self::json($r['customer']);
            $items = self::json($r['items']);
            $pos = $r['place_of_supply'] ?: ($c['state'] ?? '') ?: $home['state'];
            $inter = (int) $r['igst_paise'] > 0 || ($r['kind'] === 'gst' && $pos && $home['state'] && strcasecmp($pos, $home['state']) !== 0);
            $lines = [];
            foreach ($items as $i) {
                $tax = (int) ($i['tax_paise'] ?? 0);
                $cg = $inter ? 0 : intdiv($tax, 2);
                $lines[] = ['hsn' => (string) ($i['hsn'] ?? ''), 'desc' => (string) ($i['label'] ?? ''), 'qty' => (float) ($i['qty'] ?? 1), 'unit' => (string) ($i['unit'] ?? ''),
                    'rate' => $i['gst_rate'] === null ? null : (float) $i['gst_rate'], 'treatment' => $i['treatment'] ?? null, 'taxable' => (int) ($i['taxable_paise'] ?? $i['amount_paise'] ?? 0),
                    'cgst' => $cg, 'sgst' => $inter ? 0 : $tax - $cg, 'igst' => $inter ? $tax : 0];
            }
            $rows[] = ['source' => 'bill', 'id' => $r['id'], 'number' => $r['number'], 'date' => $r['bill_date'], 'kind' => $r['kind'], 'customer' => (string) ($c['name'] ?? ''),
                'gstin' => ($c['gstin'] ?? '') ?: null, 'pos' => $pos ?: null, 'type' => !empty($c['gstin']) ? 'B2B' : 'B2C', 'status' => $r['status'],
                'taxable' => (int) $r['taxable_paise'], 'cgst' => (int) $r['cgst_paise'], 'sgst' => (int) $r['sgst_paise'], 'igst' => (int) $r['igst_paise'],
                'tax' => (int) $r['tax_paise'], 'total' => (int) $r['total_paise'], 'exempt' => array_sum(array_map(fn($l) => $nonGst($l['treatment']) ? $l['taxable'] : 0, $lines)),
                'paid' => ($r['payment_status'] ?? '') === 'paid', 'refunded' => false, 'unclassified' => false, 'lines' => $lines];
        }
        // Online invoices (bookings, orders, courses, payment links): in IST dates, so look one day either side in UTC.
        $lo = (new \DateTimeImmutable($from . ' 00:00:00', new \DateTimeZone('Asia/Kolkata')))->setTimezone(new \DateTimeZone('UTC'))->format('Y-m-d H:i:s');
        $hi = (new \DateTimeImmutable($to . ' 23:59:59.999999', new \DateTimeZone('Asia/Kolkata')))->setTimezone(new \DateTimeZone('UTC'))->format('Y-m-d H:i:s.u');
        foreach (Db::all('SELECT i.*, p.status AS pay_status FROM invoices i LEFT JOIN payments p ON p.id = i.payment_id WHERE i.issued_at BETWEEN ? AND ? ORDER BY i.issued_at', [$lo, $hi]) as $r) {
            $t = self::json($r['tax']);
            $items = self::json($r['items']);
            $billed = self::json($r['billed_to']);
            $reg = !empty($t['registered']);
            $pos = (string) ($t['place_of_supply'] ?? '') ?: $home['state'];
            $inter = $reg && $pos && $home['state'] && strcasecmp($pos, $home['state']) !== 0;
            $mode = ($t['mode'] ?? 'none') === 'inclusive' ? 'inclusive' : 'exclusive';
            $calc = Tax::compute(array_map(fn($i) => ['amount_paise' => (int) ($i['amount_paise'] ?? 0), 'gst_rate' => ($t['mode'] ?? 'none') === 'inclusive' ? ($i['gst_rate'] ?? null) : null,
                'treatment' => $i['treatment'] ?? null], $items), 0, $mode, $inter, (string) ($t['calc'] ?? 'line'));
            $lines = [];
            foreach ($items as $n => $i) {
                $l = $calc['lines'][$n];
                $lines[] = ['hsn' => (string) ($i['hsn'] ?? ''), 'desc' => (string) ($i['label'] ?? ''), 'qty' => 1.0, 'unit' => '', 'rate' => isset($i['gst_rate']) ? (float) $i['gst_rate'] : null,
                    'treatment' => $i['treatment'] ?? null, 'taxable' => $l['taxable'], 'cgst' => $l['cgst'], 'sgst' => $l['sgst'], 'igst' => $l['igst']];
            }
            $refunded = in_array($r['pay_status'], ['refunded', 'refund_pending'], true);
            $rows[] = ['source' => 'invoice', 'id' => $r['id'], 'number' => $r['number'], 'date' => self::istDate($r['issued_at']), 'kind' => $calc['tax'] > 0 ? 'gst' : 'non_gst',
                'customer' => (string) ($billed['name'] ?? ''), 'gstin' => null, 'pos' => $pos ?: null, 'type' => 'B2C', 'status' => $refunded ? 'refunded' : 'issued',
                'taxable' => $calc['taxable'], 'cgst' => $calc['cgst'], 'sgst' => $calc['sgst'], 'igst' => $calc['igst'], 'tax' => $calc['tax'], 'total' => (int) $r['total_paise'],
                'exempt' => array_sum(array_map(fn($l) => $nonGst($l['treatment']) ? $l['taxable'] : 0, $lines)), 'paid' => true, 'refunded' => $refunded,
                'unclassified' => !empty($t['unclassified']), 'purpose' => $r['purpose'], 'lines' => $lines];
        }
        usort($rows, fn($a, $b) => [$a['date'], $a['number']] <=> [$b['date'], $b['number']]);
        return $rows;
    }

    private static function salesOut(array $b): array
    {
        self::need('view');
        [$from, $to] = self::range($b);
        $rows = self::sales($from, $to);
        foreach ($rows as &$r) unset($r['lines']);
        return ['from' => $from, 'to' => $to, 'sales' => $rows];
    }

    /* ----------------------------------------------------------- summary -- */
    /** Totals for a date range: what the overview, the GST summary and the accountant's report share. */
    private static function totals(string $from, string $to): array
    {
        $sales = self::sales($from, $to);
        $live = array_filter($sales, fn($s) => $s['status'] !== 'cancelled');
        $sum = fn(array $rows, string $k) => array_sum(array_column($rows, $k));
        $refunds = array_filter($live, fn($s) => $s['refunded']);
        $out = ['cgst' => $sum($live, 'cgst'), 'sgst' => $sum($live, 'sgst'), 'igst' => $sum($live, 'igst')];
        $ex = Db::all('SELECT * FROM expenses WHERE bill_date BETWEEN ? AND ?', [$from, $to]);
        $gstOf = fn($e) => (int) $e['cgst_paise'] + (int) $e['sgst_paise'] + (int) $e['igst_paise'];
        $by = fn(string $st) => array_values(array_filter($ex, fn($e) => $e['itc_status'] === $st));
        $heads = fn(array $rows) => ['cgst' => array_sum(array_map(fn($e) => (int) $e['cgst_paise'], $rows)), 'sgst' => array_sum(array_map(fn($e) => (int) $e['sgst_paise'], $rows)),
            'igst' => array_sum(array_map(fn($e) => (int) $e['igst_paise'], $rows))];
        $running = array_filter($ex, fn($e) => $e['kind'] === 'expense');
        $capital = array_filter($ex, fn($e) => $e['kind'] === 'capital');
        // Cost = amount before GST + cess + GST that cannot be claimed; GST still under review is shown apart.
        $cost = fn(array $rows) => array_sum(array_map(fn($e) => (int) $e['taxable_paise'] + (int) $e['cess_paise'] + ($e['itc_status'] === 'ineligible' ? $gstOf($e) : 0), $rows));
        $income = $sum($live, 'taxable') - $sum($refunds, 'taxable');
        $expense = $cost($running);
        $received = (int) Db::value("SELECT COALESCE(SUM(amount_paise), 0) FROM payments WHERE status IN ('paid', 'refund_pending', 'refunded') AND paid_at BETWEEN ? AND ?",
            [(new \DateTimeImmutable($from . ' 00:00', new \DateTimeZone('Asia/Kolkata')))->setTimezone(new \DateTimeZone('UTC'))->format('Y-m-d H:i:s'),
             (new \DateTimeImmutable($to . ' 23:59:59', new \DateTimeZone('Asia/Kolkata')))->setTimezone(new \DateTimeZone('UTC'))->format('Y-m-d H:i:s')]);
        $refunded = (int) Db::value("SELECT COALESCE(SUM(amount_paise), 0) FROM payments WHERE status = 'refunded' AND paid_at BETWEEN ? AND ?", [$from . ' 00:00', $to . ' 23:59:59']);
        $eligible = $heads($by('eligible'));
        return ['from' => $from, 'to' => $to, 'sales' => $sales,
            'income' => ['sales_taxable' => $sum($live, 'taxable'), 'refunds' => $sum($refunds, 'taxable'), 'total' => $income, 'invoices' => count($live), 'cancelled' => count($sales) - count($live),
                'received_online' => $received, 'refunded_online' => $refunded],
            'expenses' => ['running' => $expense, 'capital' => $cost($capital), 'count' => count($ex), 'unpaid' => count(array_filter($ex, fn($e) => $e['payment_status'] !== 'paid')),
                'gst_under_review' => array_sum(array_map($gstOf, $by('review')))],
            'profit' => $income - $expense,
            'gst' => ['output' => $out + ['total' => array_sum($out)], 'itc_eligible' => $eligible + ['total' => array_sum($eligible)],
                'itc_review' => $heads($by('review')) + ['total' => array_sum($heads($by('review')))], 'itc_ineligible' => array_sum(array_map($gstOf, $by('ineligible'))),
                'reverse_charge' => array_sum(array_map($gstOf, array_filter($ex, fn($e) => (int) $e['reverse_charge']))),
                'net' => array_sum($out) - array_sum($eligible), 'refunds_without_note' => count($refunds), 'unclassified' => count(array_filter($live, fn($s) => $s['unclassified']))],
            'counts' => ['itc_review' => count($by('review')), 'not_in_2b' => count(array_filter($ex, fn($e) => $e['match_status'] === 'not_in_2b')),
                'differs' => count(array_filter($ex, fn($e) => $e['match_status'] === 'differs')), 'no_documents' => count(array_filter($ex, fn($e) => !self::json($e['files']))),
                'portal_unmatched' => (int) Db::value("SELECT COUNT(*) FROM portal_purchases WHERE expense_id IS NULL AND doc_type = 'INV'")]];
    }

    private static function overview(array $b): array
    {
        self::need('view');
        [$from, $to] = self::range($b);
        $t = self::totals($from, $to);
        unset($t['sales']);
        $out = [];
        foreach (Db::all("SELECT id, number, bill_date, due_date, customer, total_paise, paid_paise FROM bills WHERE status = 'issued' AND payment_status <> 'paid' ORDER BY COALESCE(due_date, bill_date) LIMIT 50") as $r) {
            $c = self::json($r['customer']);
            $out[] = ['id' => $r['id'], 'number' => $r['number'], 'date' => $r['bill_date'], 'due' => $r['due_date'], 'customer' => (string) ($c['name'] ?? ''), 'due_paise' => (int) $r['total_paise'] - (int) $r['paid_paise'],
                'overdue' => $r['due_date'] && $r['due_date'] < self::today()];
        }
        $months = [];
        $d = new \DateTimeImmutable(substr($from, 0, 7) . '-01');
        $end = substr($to, 0, 7);
        for ($i = 0; $i < 24 && $d->format('Y-m') <= $end; $i++, $d = $d->modify('+1 month')) {
            $mf = max($from, $d->format('Y-m-01'));
            $mt = min($to, $d->format('Y-m-t'));
            $m = self::totals($mf, $mt);
            $months[] = ['month' => $d->format('Y-m'), 'income' => $m['income']['total'], 'expenses' => $m['expenses']['running'], 'profit' => $m['profit'], 'gst_out' => $m['gst']['output']['total'], 'itc' => $m['gst']['itc_eligible']['total']];
        }
        return $t + ['outstanding' => $out, 'months' => $months, 'basis' => self::BASIS, 'estimate' => self::ESTIMATE];
    }

    private static function gstSummary(array $b): array
    {
        self::need('view');
        $p = (string) ($b['period'] ?? '');
        if ($p === '') { $d = new \DateTimeImmutable(self::today()); $p = $d->modify('first day of last month')->format('mY'); }
        [$from, $to] = self::periodRange($p);
        $t = self::totals($from, $to);
        $portal = Db::one("SELECT COUNT(*) n, COALESCE(SUM(CASE WHEN itc_available IN ('Y', 'T') OR itc_available IS NULL THEN igst_paise + cgst_paise + sgst_paise ELSE 0 END), 0) avail,
            COALESCE(SUM(CASE WHEN itc_available = 'N' THEN igst_paise + cgst_paise + sgst_paise ELSE 0 END), 0) notavail FROM portal_purchases WHERE period = ? AND doc_type = 'INV'", [$p]);
        $returns = [];
        foreach (Db::all('SELECT r.*, (SELECT COALESCE(NULLIF(pr.full_name, \'\'), pr.email) FROM profiles pr WHERE pr.id = r.filed_by) AS filed_name FROM gst_returns r WHERE period = ?', [$p]) as $r) $returns[$r['form']] = Db::out('gst_returns', $r) + ['filed_name' => $r['filed_name']];
        unset($t['sales']);
        return ['period' => $p, 'from' => $from, 'to' => $to, 'registered' => self::home()['registered'], 'totals' => $t,
            'portal' => ['documents' => (int) $portal['n'], 'itc_available' => (int) $portal['avail'], 'itc_not_available' => (int) $portal['notavail']],
            'returns' => $returns, 'estimate' => self::ESTIMATE];
    }

    /**
     * The administrator records what happened on the portal: a return is "filed" only with the ARN the portal gave.
     * This never contacts the portal.
     */
    private static function returnMark(array $b): array
    {
        self::needAdmin('Only the administrator records a return as filed');
        $form = (string) ($b['form'] ?? '');
        if (!in_array($form, ['GSTR-1', 'GSTR-3B'], true)) self::raise('Choose GSTR-1 or GSTR-3B');
        $p = (string) ($b['period'] ?? '');
        self::periodRange($p);
        $status = (string) ($b['status'] ?? '');
        if (!in_array($status, ['prepared', 'filed'], true)) self::raise('Unknown status');
        $arn = strtoupper(str_replace(' ', '', self::str($b['arn'] ?? '', 30)));
        $on = self::str($b['filed_on'] ?? '', 10);
        if ($status === 'filed') {
            if (!preg_match('/^[A-Z]{2}[0-9A-Z]{10,16}$/', $arn)) self::raise('Enter the ARN the GST portal showed after filing (e.g. AA190426123456X)');
            if (!preg_match('/^\d{4}-\d{2}-\d{2}$/', $on) || $on > self::today()) self::raise('Enter the date it was filed');
        }
        $ex = Db::one('SELECT * FROM gst_returns WHERE form = ? AND period = ?', [$form, $p]);
        $set = ['status' => $status, 'arn' => $status === 'filed' ? $arn : null, 'filed_on' => $status === 'filed' ? $on : null, 'note' => self::str($b['note'] ?? '', 500) ?: null,
            'filed_by' => $status === 'filed' ? Ctx::uid() : null];
        if ($ex) Db::updateRow('gst_returns', 'id', $ex['id'], $set);
        else Db::insertRow('gst_returns', $set + ['id' => Db::uuid(), 'form' => $form, 'period' => $p]);
        self::audit('return.' . $status, 'gst_returns', "$form $p", ['arn' => $set['arn'], 'filed_on' => $set['filed_on'], 'note' => $set['note']], $ex ? ['status' => $ex['status'], 'arn' => $ex['arn']] : null);
        return ['ok' => true];
    }

    /* ------------------------------------------------ income-tax records -- */
    private static function recordOut(array $r): array
    {
        $o = Db::out('finance_records', $r);
        $o['amount_paise'] = $o['amount_paise'] === null ? null : (int) $o['amount_paise'];
        $o['files'] = array_map(fn($f) => ['path' => $f['path'], 'name' => $f['name'], 'size' => $f['size'] ?? 0, 'type' => $f['type'] ?? ''], self::json($o['files']));
        return $o;
    }

    private static function records(array $b): array
    {
        self::need('view');
        $fy = (string) ($b['fy'] ?? '') ?: self::fy(self::today());
        [$from, $to] = self::fyRange($fy);
        $t = self::totals($from, $to);
        $cats = [];
        foreach (Db::all("SELECT category, kind, SUM(taxable_paise + cess_paise + CASE WHEN itc_status = 'ineligible' THEN cgst_paise + sgst_paise + igst_paise ELSE 0 END) amt, COUNT(*) n
            FROM expenses WHERE bill_date BETWEEN ? AND ? GROUP BY category, kind ORDER BY kind, category", [$from, $to]) as $r) $cats[] = ['category' => $r['category'], 'kind' => $r['kind'], 'amount_paise' => (int) $r['amt'], 'count' => (int) $r['n']];
        unset($t['sales']);
        return ['fy' => $fy, 'from' => $from, 'to' => $to, 'totals' => $t, 'categories' => $cats, 'basis' => self::BASIS,
            'records' => array_map([self::class, 'recordOut'], Db::all('SELECT * FROM finance_records WHERE fy = ? ORDER BY kind, record_date', [$fy]))];
    }

    private static function recordSave(array $b): array
    {
        self::need('manage');
        $kind = (string) ($b['kind'] ?? '');
        if (!in_array($kind, ['asset', 'liability', 'income', 'document'], true)) self::raise('Choose what kind of record this is');
        $date = self::str($b['record_date'] ?? '', 10);
        if (!preg_match('/^\d{4}-\d{2}-\d{2}$/', $date)) self::raise('Enter the date (YYYY-MM-DD)');
        $title = self::str($b['title'] ?? '', 200);
        if ($title === '') self::raise('Enter a title');
        $amt = ($b['amount_paise'] ?? '') === '' || $b['amount_paise'] === null ? null : self::paise($b['amount_paise'], 'The amount');
        if ($kind !== 'document' && $amt === null) self::raise('Enter the amount');
        $row = ['kind' => $kind, 'record_date' => $date, 'fy' => self::fy($date), 'title' => $title, 'amount_paise' => $amt, 'notes' => self::str($b['notes'] ?? '', 2000) ?: null, 'updated_by' => Ctx::uid()];
        $id = (string) ($b['id'] ?? '');
        if ($id !== '') {
            $old = Db::isUuid($id) ? Db::one('SELECT * FROM finance_records WHERE id = ?', [$id]) : null;
            if (!$old) self::raise('Record not found', 404);
            Db::updateRow('finance_records', 'id', $id, $row);
            self::audit('record.edit', 'finance_records', $id, ['kind' => $kind, 'title' => $title, 'amount_paise' => $amt], ['title' => $old['title'], 'amount_paise' => $old['amount_paise'] === null ? null : (int) $old['amount_paise']]);
        } else {
            $id = Db::uuid();
            Db::insertRow('finance_records', $row + ['id' => $id, 'files' => [], 'created_by' => Ctx::uid()]);
            self::audit('record.add', 'finance_records', $id, ['kind' => $kind, 'title' => $title, 'amount_paise' => $amt]);
        }
        return self::recordOut(Db::one('SELECT * FROM finance_records WHERE id = ?', [$id]));
    }

    private static function recordDelete(string $id): array
    {
        self::needAdmin('Only the administrator can delete a record');
        $old = Db::isUuid($id) ? Db::one('SELECT * FROM finance_records WHERE id = ?', [$id]) : null;
        if (!$old) self::raise('Record not found', 404);
        Db::run('DELETE FROM finance_records WHERE id = ?', [$id]);
        foreach (self::json($old['files']) as $f) BillDocs::dropFile($f);
        self::audit('record.delete', 'finance_records', $id, null, ['kind' => $old['kind'], 'title' => $old['title'], 'amount_paise' => $old['amount_paise'] === null ? null : (int) $old['amount_paise']]);
        return ['ok' => true];
    }

    /* ------------------------------------------------------------ exports -- */
    private static function csv(array $head, array $rows): string
    {
        $fh = fopen('php://temp', 'r+');
        fwrite($fh, "\xEF\xBB\xBF");   // Excel reads UTF-8 (₹, names) correctly
        fputcsv($fh, $head, ',', '"', '');
        foreach ($rows as $r) fputcsv($fh, array_map(fn($v) => is_string($v) && !is_numeric($v) && preg_match('/^[=+\-@]/', $v) ? "'" . $v : $v, $r), ',', '"', '');   // no spreadsheet formulas
        rewind($fh);
        $s = stream_get_contents($fh);
        fclose($fh);
        return (string) $s;
    }

    private static function rs(int $p): string
    {
        return number_format($p / 100, 2, '.', '');
    }

    private static function export(array $b): array
    {
        self::need('export');
        $what = (string) ($b['what'] ?? '');
        $file = null;
        switch ($what) {
            case 'sales':
                [$from, $to] = self::range($b);
                $rows = [];
                foreach (self::sales($from, $to) as $s) $rows[] = [$s['date'], $s['number'], $s['source'] === 'bill' ? 'Bill' : 'Online invoice', $s['status'], $s['type'], $s['customer'], $s['gstin'] ?? '',
                    $s['pos'] ?? '', implode(' ', array_unique(array_filter(array_column($s['lines'], 'hsn')))), implode(' ', array_unique(array_map(fn($r) => $r . '%', array_filter(array_column($s['lines'], 'rate'), fn($r) => $r !== null)))),
                    self::rs($s['taxable']), self::rs($s['exempt']), self::rs($s['cgst']), self::rs($s['sgst']), self::rs($s['igst']), self::rs($s['total']), $s['refunded'] ? 'Payment refunded: a credit note may be needed' : ''];
                $file = ["CRDC-sales-register-$from-to-$to.csv", self::csv(['Date', 'Number', 'Source', 'Status', 'B2B/B2C', 'Customer', 'Customer GSTIN', 'Place of supply', 'HSN/SAC', 'GST rates',
                    'Taxable value', 'Of which nil/exempt/non-GST', 'CGST', 'SGST', 'IGST', 'Invoice total', 'Note'], $rows)];
                break;
            case 'purchases':
                [$from, $to] = self::range($b);
                $rows = [];
                foreach (Db::all('SELECT * FROM expenses WHERE bill_date BETWEEN ? AND ? ORDER BY bill_date', [$from, $to]) as $e) $rows[] = [$e['bill_date'], $e['supplier_name'], $e['supplier_gstin'], $e['supplier_state'],
                    $e['invoice_no'], $e['kind'] === 'capital' ? 'Capital' : 'Expense', $e['category'], $e['description'], $e['hsn'], $e['gst_rate'] === null ? '' : (float) $e['gst_rate'] . '%',
                    self::rs((int) $e['taxable_paise']), self::rs((int) $e['cgst_paise']), self::rs((int) $e['sgst_paise']), self::rs((int) $e['igst_paise']), self::rs((int) $e['cess_paise']),
                    self::rs((int) $e['total_paise']), (int) $e['reverse_charge'] ? 'Yes' : 'No', ['none' => 'No GST', 'review' => 'Needs review', 'eligible' => 'Eligible', 'ineligible' => 'Not eligible'][$e['itc_status']],
                    $e['itc_note'], ['unchecked' => 'Not checked', 'matched' => 'In GSTR-2B', 'differs' => 'In GSTR-2B, amounts differ', 'not_in_2b' => 'Not in GSTR-2B', 'no_gstin' => 'No GSTIN'][$e['match_status']],
                    $e['payment_status'], $e['payment_method'], $e['paid_on'], count(self::json($e['files']))];
                $file = ["CRDC-purchase-register-$from-to-$to.csv", self::csv(['Bill date', 'Supplier', 'Supplier GSTIN', 'Supplier state', 'Bill number', 'Type', 'Category', 'Description', 'HSN/SAC', 'GST rate',
                    'Amount before GST', 'CGST', 'SGST', 'IGST', 'Cess', 'Bill total', 'Reverse charge', 'Input tax credit', 'ITC note', 'GSTR-2B', 'Payment', 'Paid by', 'Paid on', 'Documents'], $rows)];
                break;
            case 'gst':
                $s = self::gstSummary($b);
                $g = $s['totals']['gst'];
                $rows = [['Output tax on sales', self::rs($g['output']['cgst']), self::rs($g['output']['sgst']), self::rs($g['output']['igst']), self::rs($g['output']['total'])],
                    ['Input tax credit marked eligible', self::rs($g['itc_eligible']['cgst']), self::rs($g['itc_eligible']['sgst']), self::rs($g['itc_eligible']['igst']), self::rs($g['itc_eligible']['total'])],
                    ['Input tax credit still under review', self::rs($g['itc_review']['cgst']), self::rs($g['itc_review']['sgst']), self::rs($g['itc_review']['igst']), self::rs($g['itc_review']['total'])],
                    ['GST on bills marked not eligible', '', '', '', self::rs($g['itc_ineligible'])], ['GST on reverse-charge bills (check: payable in cash)', '', '', '', self::rs($g['reverse_charge'])],
                    ['Estimated net (output minus eligible credit)', '', '', '', self::rs($g['net'])], ['ITC shown as available in GSTR-2B for this period', '', '', '', self::rs($s['portal']['itc_available'])],
                    [], [self::ESTIMATE]];
                $file = ["CRDC-GST-summary-{$s['period']}.csv", self::csv(['GST summary ' . $s['period'], 'CGST', 'SGST', 'IGST', 'Total'], $rows)];
                break;
            case 'accountant':
                $fy = (string) ($b['fy'] ?? '') ?: self::fy(self::today());
                $r = self::records(['fy' => $fy]);
                $t = $r['totals'];
                $rows = [['Basis', self::BASIS], [], ['Income (sales before GST)', self::rs($t['income']['sales_taxable'])], ['Less refunds', self::rs($t['income']['refunds'])], ['Income', self::rs($t['income']['total'])],
                    ['Running expenses', self::rs($t['expenses']['running'])], ['Estimated profit / loss', self::rs($t['profit'])], ['Capital purchases (not in profit)', self::rs($t['expenses']['capital'])],
                    ['Received online (Razorpay)', self::rs($t['income']['received_online'])], [], ['Expenses by category', '']];
                foreach ($r['categories'] as $c) $rows[] = [($c['kind'] === 'capital' ? 'Capital: ' : '') . $c['category'], self::rs($c['amount_paise']), $c['count'] . ' bills'];
                $rows[] = [];
                $rows[] = ['Other records', 'Amount', 'Date', 'Kind', 'Notes', 'Documents'];
                foreach ($r['records'] as $x) $rows[] = [$x['title'], $x['amount_paise'] === null ? '' : self::rs($x['amount_paise']), $x['record_date'], $x['kind'], $x['notes'], count($x['files'])];
                $file = ["CRDC-accounts-FY$fy.csv", self::csv(['CRDC accounts for FY 20' . substr($fy, 0, 2) . '-' . substr($fy, 3), 'Amount (₹)'], $rows)];
                break;
            case 'expenses_template':
                $file = ['CRDC-expenses-template.csv', self::csv(['date', 'supplier', 'gstin', 'state', 'invoice_no', 'category', 'description', 'hsn', 'gst_rate', 'amount_before_gst', 'cgst', 'sgst', 'igst', 'cess', 'total', 'payment_status', 'payment_method', 'paid_on', 'kind', 'notes'],
                    [['2026-04-15', 'Example Art Supplies', '19ABCDE1234F1Z5', 'West Bengal', 'INV-101', self::CATEGORIES[0], 'Canvas and paint', '3213', '18', '1000.00', '90.00', '90.00', '0', '0', '1180.00', 'paid', 'upi', '2026-04-15', 'expense', 'Delete this example row']])];
                break;
            case 'gstr1':
                $g = self::gstr1((string) ($b['period'] ?? ''));
                if (!empty($b['check'])) return ['issues' => $g['issues'], 'counts' => $g['counts']];
                $file = ['GSTR1_' . $g['json']['gstin'] . '_' . $g['json']['fp'] . '.json', json_encode($g['json'], JSON_UNESCAPED_SLASHES | JSON_PRESERVE_ZERO_FRACTION)];
                $ex = Db::one("SELECT * FROM gst_returns WHERE form = 'GSTR-1' AND period = ?", [$g['json']['fp']]);
                if (!$ex) Db::insertRow('gst_returns', ['id' => Db::uuid(), 'form' => 'GSTR-1', 'period' => $g['json']['fp'], 'status' => 'exported', 'exported_at' => Db::now(), 'exported_by' => Ctx::uid()]);
                elseif ($ex['status'] !== 'filed') Db::updateRow('gst_returns', 'id', $ex['id'], ['status' => 'exported', 'exported_at' => Db::now(), 'exported_by' => Ctx::uid()]);
                else Db::updateRow('gst_returns', 'id', $ex['id'], ['exported_at' => Db::now(), 'exported_by' => Ctx::uid()]);
                break;
            default:
                self::raise('Unknown export');
        }
        self::audit('export.' . $what, null, null, ['file' => $file[0], 'from' => $b['from'] ?? null, 'to' => $b['to'] ?? null, 'period' => $b['period'] ?? null, 'fy' => $b['fy'] ?? null]);
        return ['filename' => $file[0], 'mime' => str_ends_with($file[0], '.json') ? 'application/json' : 'text/csv', 'data' => base64_encode($file[1])];
    }

    /** UQC for HSN summary: services (SAC 99…) use NA with no quantity. */
    private static function uqc(string $hsn, string $unit): string
    {
        if (str_starts_with($hsn, '99')) return 'NA';
        return ['pcs' => 'PCS', 'nos' => 'NOS', 'set' => 'SET', 'sq ft' => 'SQF', 'sq m' => 'SQM', 'kg' => 'KGS', 'litre' => 'LTR', 'metre' => 'MTR'][strtolower(trim($unit))] ?? 'OTH';
    }

    /**
     * The GSTR-1 file for one month, in the layout the GST Returns Offline Tool imports (B2B, B2CL, B2CS, nil/exempt,
     * HSN summary split B2B/B2C, documents issued). Built only from issued documents and their stored tax.
     * It is a draft to open in the Offline Tool and check: nothing is uploaded from here.
     */
    private static function gstr1(string $p): array
    {
        [$from, $to] = self::periodRange($p);
        $home = self::home();
        if (!$home['registered']) self::raise('CRDC’s GSTIN and state are not saved in Settings > Bills, so there is no GSTR-1 to prepare');
        $homeCode = self::stateCode($home['state']);
        $r2 = fn(int $paise) => round($paise / 100, 2);
        $sales = self::sales($from, $to);
        $issues = [];
        $b2b = []; $b2cl = []; $b2cs = []; $nil = []; $hsn = ['B2B' => [], 'B2C' => []];
        $docs = [];
        foreach ($sales as $s) {
            // Documents issued: every number in each series, cancelled ones counted.
            $series = preg_replace('/\d+$/', '', (string) $s['number']);
            $docs[$series][] = $s;
            if ($s['status'] === 'cancelled') continue;
            if ($s['refunded']) $issues[] = "{$s['number']}: the payment was refunded. If a credit note was issued, report it in GSTR-1 (CDNR/CDNUR) on the portal.";
            if ($s['unclassified']) $issues[] = "{$s['number']}: some lines had no approved GST treatment when the invoice was made. Check it before filing.";
            $pos = self::stateCode($s['pos']) ?: $homeCode;
            $inter = $pos !== $homeCode;
            $items = []; $n = 0;
            foreach ($s['lines'] as $l) {
                $taxed = $l['rate'] !== null && ($Tr = Tax::treatment($l['treatment'])) && $Tr['charges_gst'];
                if (!$taxed) {
                    $ty = ($inter ? 'INTR' : 'INTRA') . ($s['type'] === 'B2B' ? 'B2B' : 'B2C');
                    $nil[$ty] ??= ['sply_ty' => $ty, 'expt_amt' => 0, 'nil_amt' => 0, 'ngsup_amt' => 0];
                    $k = match ($l['treatment']) { 'nil_rated' => 'nil_amt', 'exempt' => 'expt_amt', default => 'ngsup_amt' };
                    $nil[$ty][$k] += $l['taxable'];
                    continue;
                }
                $items[] = ['num' => ++$n, 'itm_det' => ['txval' => $r2($l['taxable']), 'rt' => $l['rate'], 'iamt' => $r2($l['igst']), 'camt' => $r2($l['cgst']), 'samt' => $r2($l['sgst']), 'csamt' => 0]];
                if ($l['hsn'] === '') $issues[] = "{$s['number']}: a line has no HSN/SAC code.";
                $key = $l['hsn'] . '|' . $l['rate'] . '|' . self::uqc($l['hsn'], $l['unit']);
                $h = &$hsn[$s['type']];
                $h[$key] ??= ['hsn_sc' => $l['hsn'], 'desc' => mb_substr($l['desc'], 0, 30), 'uqc' => self::uqc($l['hsn'], $l['unit']), 'qty' => 0, 'rt' => $l['rate'], 'txval' => 0, 'iamt' => 0, 'camt' => 0, 'samt' => 0, 'csamt' => 0];
                $h[$key]['qty'] += self::uqc($l['hsn'], $l['unit']) === 'NA' ? 0 : $l['qty'];
                foreach (['txval' => 'taxable', 'iamt' => 'igst', 'camt' => 'cgst', 'samt' => 'sgst'] as $to2 => $from2) $h[$key][$to2] += $l[$from2];
                unset($h);
                if ($s['type'] === 'B2C' && !($inter && $s['total'] > self::B2CL_LIMIT)) {
                    $k = ($inter ? 'INTER' : 'INTRA') . "|$pos|{$l['rate']}";
                    $b2cs[$k] ??= ['sply_ty' => $inter ? 'INTER' : 'INTRA', 'pos' => $pos, 'typ' => 'OE', 'rt' => $l['rate'], 'txval' => 0, 'iamt' => 0, 'camt' => 0, 'samt' => 0, 'csamt' => 0];
                    foreach (['txval' => 'taxable', 'iamt' => 'igst', 'camt' => 'cgst', 'samt' => 'sgst'] as $to2 => $from2) $b2cs[$k][$to2] += $l[$from2];
                }
            }
            if (!$items) continue;
            $idt = substr($s['date'], 8, 2) . '-' . substr($s['date'], 5, 2) . '-' . substr($s['date'], 0, 4);
            if ($s['type'] === 'B2B') {
                $b2b[$s['gstin']][] = ['inum' => $s['number'], 'idt' => $idt, 'val' => $r2($s['total']), 'pos' => $pos, 'rchrg' => 'N', 'inv_typ' => 'R', 'itms' => $items];
            } elseif ($inter && $s['total'] > self::B2CL_LIMIT) {
                $b2cl[$pos][] = ['inum' => $s['number'], 'idt' => $idt, 'val' => $r2($s['total']), 'itms' => $items];
            }
        }
        $money = function (array $r) use ($r2): array { foreach (['txval', 'iamt', 'camt', 'samt', 'csamt', 'expt_amt', 'nil_amt', 'ngsup_amt'] as $k) if (isset($r[$k])) $r[$k] = $r2((int) $r[$k]); return $r; };
        $hsnList = function (array $rows) use ($money): array { $out = []; $i = 0; foreach ($rows as $r) { $r = $money($r); $r['qty'] = round((float) $r['qty'], 2); $out[] = ['num' => ++$i] + $r; } return $out; };
        $docDet = [];
        $i = 0;
        foreach ($docs as $series => $list) {
            $nums = array_column($list, 'number');
            sort($nums);
            $cancel = count(array_filter($list, fn($s) => $s['status'] === 'cancelled'));
            $docDet[] = ['num' => ++$i, 'from' => $nums[0], 'to' => end($nums), 'totnum' => count($list), 'cancel' => $cancel, 'net_issue' => count($list) - $cancel];
        }
        $json = ['gstin' => $home['gstin'], 'fp' => $p, 'version' => 'GST3.2.4', 'hash' => 'hash'];
        if ($b2b) $json['b2b'] = array_map(fn($ctin, $inv) => ['ctin' => $ctin, 'inv' => $inv], array_keys($b2b), $b2b);
        if ($b2cl) $json['b2cl'] = array_map(fn($pos, $inv) => ['pos' => (string) $pos, 'inv' => $inv], array_keys($b2cl), $b2cl);
        if ($b2cs) $json['b2cs'] = array_values(array_map($money, $b2cs));
        if ($nil) $json['nil'] = ['inv' => array_values(array_map($money, $nil))];
        if ($hsn['B2B'] || $hsn['B2C']) $json['hsn'] = array_filter(['hsn_b2b' => $hsnList($hsn['B2B']), 'hsn_b2c' => $hsnList($hsn['B2C'])]);
        if ($docDet) $json['doc_issue'] = ['doc_det' => [['doc_num' => 1, 'doc_typ' => 'Invoices for outward supply', 'docs' => $docDet]]];
        $counts = ['b2b' => array_sum(array_map('count', $b2b)), 'b2cl' => array_sum(array_map('count', $b2cl)), 'b2cs' => count($b2cs), 'documents' => count($sales)];
        return ['json' => $json, 'issues' => $issues, 'counts' => $counts];
    }

    /* ------------------------------------------------------------- log -- */
    private static function log(array $b): array
    {
        self::needAdmin('Only the administrator can see the accounts log');
        $rows = Db::all("SELECT created_at, action, actor_name, actor_email, entity, entity_id, new_value, old_value, outcome FROM audit_log WHERE section = 'finance' ORDER BY created_at DESC LIMIT 300");
        return ['log' => array_map(fn($r) => ['at' => Db::isoOut($r['created_at']), 'action' => $r['action'], 'by' => $r['actor_name'] ?: $r['actor_email'], 'entity' => $r['entity'], 'entity_id' => $r['entity_id'],
            'new' => $r['new_value'] ? json_decode($r['new_value'], true) : null, 'old' => $r['old_value'] ? json_decode($r['old_value'], true) : null, 'outcome' => $r['outcome']], $rows)];
    }
}
