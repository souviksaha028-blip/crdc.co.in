<?php
// FILE #1012 · API: quotation totals, GST and bill details (quotes_calc, invoices_tax) · see docs/FILE-MAP.md
declare(strict_types=1);

namespace Crdc;

final class Quotes
{
    public const GST_RATES = [0, 0.25, 3, 5, 18, 40];

    private static function raise(string $msg): never
    {
        throw new HttpError(400, $msg, 'P0001');
    }

    private static function validRate(mixed $r): bool
    {
        if (!is_numeric($r)) return false;
        foreach (self::GST_RATES as $ok) if (abs((float) $r - $ok) < 1e-9) return true;
        return false;
    }

    /** Bill details fixed onto quotations and invoices when they are issued (tax_snapshot()). */
    public static function taxSnapshot(): array
    {
        $v = Db::value("SELECT value FROM site_settings WHERE `key` = 'tax'");
        $cfg = $v ? (json_decode((string) $v, true) ?: []) : [];
        $out = [];
        foreach (['gstin', 'pan', 'legal_name', 'state', 'tagline', 'subline', 'address', 'phone', 'email', 'udyam', 'logo',
                     'signature', 'signatory', 'signatory_title', 'upi', 'account_name', 'bank_name', 'account_no', 'ifsc', 'branch', 'terms'] as $k) {
            if (isset($cfg[$k]) && is_string($cfg[$k]) && trim($cfg[$k]) !== '') $out[$k] = $cfg[$k];
        }
        return $out;
    }

    private static function taxSettings(): array
    {
        $v = Db::value("SELECT value FROM site_settings WHERE `key` = 'tax'");
        return $v ? (json_decode((string) $v, true) ?: []) : [];
    }

    /** Recalculate a quotation's totals from its lines (quotes_calc trigger). Works on the API-form row. */
    public static function calc(array $q): array
    {
        $items = is_array($q['items'] ?? null) ? array_values($q['items']) : [];
        $status = $q['status'] ?? 'draft';
        $open = in_array($status, ['draft', 'sent'], true);   // lines are checked while the quotation can still change
        foreach ($items as $n => $it) {
            $hsn = (string) ($it['hsn'] ?? '');
            if ($hsn !== '' && !preg_match('/^[0-9]{4,8}$/', $hsn)) self::raise("HSN / SAC code must be 4 to 8 digits: $hsn");
            $rate = $it['gst_rate'] ?? '';
            if ($rate !== '' && $rate !== null && !self::validRate($rate)) self::raise("GST rate $rate is not a valid rate");
            if (mb_strlen((string) ($it['details'] ?? '')) > 4000) self::raise('Line details are too long (4000 characters at most)');
            // Each line has its own GST treatment: only lines whose treatment charges GST carry a rate,
            // and a code must be one approved in CRDC's list (never one rate for mixed items).
            $t = trim((string) ($it['treatment'] ?? ''));
            if ($t === '') continue;
            $tr = Tax::treatment($t);
            if (!$tr) self::raise("Unknown GST treatment on “" . ($it['label'] ?? 'a line') . "”");
            if ($open) {
                [, $code, $r] = Tax::config($t, $hsn !== '' ? $hsn : null, $rate === '' ? null : $rate, 'GST on “' . ($it['label'] ?? 'a line') . '”');
                $items[$n]['hsn'] = $code; $items[$n]['gst_rate'] = $r;
                if ($code === null) unset($items[$n]['hsn']);
                if ($r === null) unset($items[$n]['gst_rate']);
            } elseif (!$tr['charges_gst']) unset($items[$n]['gst_rate']);
        }
        $q['items'] = $items;
        // Lines with a treatment decide whether GST is added (older quotations keep their own setting).
        if (array_filter($items, fn($i) => trim((string) ($i['treatment'] ?? '')) !== '')) {
            $q['gst_mode'] = Tax::supplier()['registered'] && array_filter($items, fn($i) => ($i['gst_rate'] ?? null) !== null && (float) $i['gst_rate'] > 0) ? 'exclusive' : 'none';
        }
        $gstin = strtoupper(trim((string) ($q['buyer_gstin'] ?? '')));
        if ($gstin !== '' && !preg_match('/^[0-9]{2}[A-Z]{5}[0-9]{4}[A-Z][1-9A-Z]Z[0-9A-Z]$/', $gstin)) self::raise('The client GSTIN is not valid');
        $q['buyer_gstin'] = $gstin !== '' ? $gstin : null;
        $ship = trim((string) ($q['ship_address'] ?? ''));
        $q['ship_address'] = $ship !== '' ? $ship : null;

        $sub = 0;
        foreach ($items as $it) $sub += (int) ($it['amount_paise'] ?? 0);
        $discount = (int) ($q['discount_paise'] ?? 0);
        $disc = min(max($discount, 0), $sub);
        $tax = 0;
        if (($q['gst_mode'] ?? 'none') === 'exclusive' && $sub > 0) {
            foreach ($items as $it) {
                $a = (int) ($it['amount_paise'] ?? 0);
                $net = $a - self::round($disc * $a / $sub);
                $r = (float) (($it['gst_rate'] ?? '') === '' ? 0 : ($it['gst_rate'] ?? 0));
                $tax += self::round($net * $r / 100);
            }
        }
        $q['subtotal_paise'] = $sub;
        $q['tax_paise'] = $tax;
        $raw = max($sub - $discount, 0) + $tax;
        $q['total_paise'] = self::round($raw / 100) * 100;     // to the nearest rupee
        $q['round_off_paise'] = $q['total_paise'] - $raw;
        if ((int) ($q['deposit_paise'] ?? 0) > $q['total_paise']) $q['deposit_paise'] = $q['total_paise'];
        if ($open) $q['tax'] = (object) self::taxSnapshot();   // fixed once accepted
        if ($status === 'sent' && empty($q['sent_at'])) $q['sent_at'] = Db::now();
        return $q;
    }

    /** PostgreSQL round(): halves away from zero. */
    public static function round(float $v): int
    {
        return (int) ($v < 0 ? -floor(-$v + 0.5) : floor($v + 0.5));
    }

    /** invoices_tax trigger: add HSN/SAC codes, rates and bill details to a new invoice. */
    public static function invoiceTax(array $inv): array
    {
        $cfg = self::taxSettings();
        $sup = Tax::supplier();
        $reg = $sup['registered'];
        $items = is_array($inv['items'] ?? null) ? array_values($inv['items']) : [];
        $flag = fn(string $k) => filter_var($cfg[$k] ?? false, FILTER_VALIDATE_BOOLEAN);
        // What each priced thing was set to: [treatment, code, rate]. Items saved before treatments existed, with
        // the old "invoices include GST" switch on and a rate set, count as "GST applicable".
        $src = function (?array $r, string $codeCol, string $legacy) use ($flag): array {
            if (!$r) return [null, null, null];
            $rate = $r['gst_rate'] === null ? null : (float) $r['gst_rate'];
            $t = $r['tax_treatment'] ?? null;
            if ($t === null && $flag($legacy) && $rate > 0 && $r[$codeCol]) $t = 'taxable';
            return [$t, $r[$codeCol] ?? null, $rate];
        };
        $per = [];   // per line: [treatment, code, rate]
        $pos = $sup['state'] ?: null;   // services to an unregistered client: the supplier's location
        $purpose = (string) ($inv['purpose'] ?? '');
        if ($purpose === 'booking') {
            $b = Db::one('SELECT b.kind, b.tax_treatment, b.hsn, b.gst_rate, b.service_id FROM bookings b WHERE b.id = ?', [$inv['ref_id'] ?? '']);
            $one = $b && $b['kind'] === 'custom' && $b['tax_treatment'] ? [$b['tax_treatment'], $b['hsn'], $b['gst_rate'] === null ? null : (float) $b['gst_rate']]
                : $src($b ? Db::one('SELECT tax_treatment, sac, gst_rate FROM services WHERE id = ?', [$b['service_id'] ?? '']) : null, 'sac', 'gst_consultations');
            foreach ($items as $i => $_) $per[$i] = $one;
        } elseif ($purpose === 'order') {
            $o = Db::find('orders', 'id', $inv['ref_id'] ?? '');
            $oItems = $o && is_array($o['items']) ? array_values($o['items']) : [];
            $first = [null, null, null];
            foreach ($items as $i => $_) {
                if ($i < count($oItems)) {
                    $per[$i] = $src(Db::one('SELECT tax_treatment, hsn, gst_rate FROM artworks WHERE id = ?', [$oItems[$i]['artwork_id'] ?? '']), 'hsn', 'gst_artworks');
                    if ($i === 0) $first = $per[$i];
                } else $per[$i] = $first;   // shipping is taxed with the goods it carries
            }
            $billedState = is_array($inv['billed_to'] ?? null) ? trim((string) ($inv['billed_to']['state'] ?? '')) : '';
            if ($billedState !== '') $pos = $billedState;
        } elseif ($purpose === 'course') {
            $c = Db::one('SELECT c.tax_treatment, c.sac, c.gst_rate FROM course_registrations r JOIN courses c ON c.id = r.course_id WHERE r.id = ?', [$inv['ref_id'] ?? '']);
            foreach ($items as $i => $_) $per[$i] = $src($c, 'sac', '-');
        } elseif ($purpose === 'link') {
            $l = Db::one('SELECT tax_treatment, hsn, gst_rate FROM payment_links WHERE id = ?', [$inv['ref_id'] ?? '']);
            foreach ($items as $i => $_) $per[$i] = $l ? [$l['tax_treatment'], $l['hsn'], $l['gst_rate'] === null ? null : (float) $l['gst_rate']] : [null, null, null];
        } elseif ($purpose === 'quote' && count($items) === 1) {
            // A payment on a quotation is shared over the quotation's lines in proportion to their value, one invoice
            // line per treatment and rate, so mixed lines are never taxed at one rate.
            $q = Db::find('quotes', 'id', $inv['ref_id'] ?? '');
            $qItems = $q && is_array($q['items']) ? array_values($q['items']) : [];
            if ($q && $q['place_of_supply']) $pos = $q['place_of_supply'];
            $groups = [];
            foreach ($qItems as $qi) {
                $k = ($qi['treatment'] ?? '') . '|' . ($qi['hsn'] ?? '') . '|' . ($qi['gst_rate'] ?? '');
                $amt = (int) ($qi['amount_paise'] ?? 0);
                $rate = ($qi['gst_rate'] ?? '') === '' ? null : (float) $qi['gst_rate'];
                $withTax = $amt + (($q['gst_mode'] ?? 'none') === 'exclusive' && $rate ? (int) round($amt * $rate / 100) : 0);
                $groups[$k] ??= ['t' => [$qi['treatment'] ?? null, ($qi['hsn'] ?? '') ?: null, $rate], 'w' => 0];
                $groups[$k]['w'] += max($withTax, 0);
            }
            if (count($groups) > 1 && array_sum(array_column($groups, 'w')) > 0) {
                $total = (int) ($items[0]['amount_paise'] ?? 0);
                $sum = array_sum(array_column($groups, 'w'));
                $left = $total; $n = 0; $new = [];
                foreach ($groups as $g) {
                    $n++;
                    $part = $n === count($groups) ? $left : (int) round($total * $g['w'] / $sum);
                    $left -= $part;
                    $new[] = ['label' => $items[0]['label'] . ($g['t'][1] ? ' (HSN/SAC ' . $g['t'][1] . ')' : ''), 'amount_paise' => $part];
                    $per[count($new) - 1] = $g['t'];
                }
                $items = $new;
            } elseif ($groups) foreach ($items as $i => $_) $per[$i] = array_values($groups)[0]['t'];
        }
        $flagged = [];
        $charges = false;
        foreach ($items as $i => $it) {
            [$t, $code, $rate] = $per[$i] ?? [null, null, null];
            if (!$reg) { $items[$i] = array_merge($it, ['treatment' => 'unregistered', 'gst_rate' => null] + ($code ? ['hsn' => $code] : [])); continue; }
            if ($t === null || !Tax::treatment($t)) { $items[$i] = array_merge($it, ['treatment' => null, 'gst_rate' => null]); $flagged[] = $it['label'] ?? ''; continue; }
            $tr = Tax::treatment($t);
            $line = ['treatment' => $t, 'hsn' => (string) ($code ?? ''), 'gst_rate' => $tr['charges_gst'] ? $rate : null];
            try { $ref = Tax::ref($line, 'Invoice line'); }
            catch (HttpError) { $ref = ['treatment' => $t, 'label' => $tr['label'], 'note' => $tr['note'], 'unapproved' => true]; $flagged[] = $it['label'] ?? ''; }
            if ($tr['charges_gst'] && $rate) $charges = true;
            $items[$i] = array_merge($it, self::stripNulls(['hsn' => $code]), ['treatment' => $t, 'gst_rate' => $line['gst_rate'], 'tax_ref' => $ref]);
        }
        $inv['items'] = $items;
        $tax = self::taxSnapshot() + ['mode' => $charges ? 'inclusive' : 'none', 'calc' => Tax::calcMode(), 'registered' => $reg];
        if (!$reg) $tax['declaration'] = 'CRDC is not registered under GST. No GST is charged.';
        if ($pos !== null) $tax['place_of_supply'] = $pos;
        if ($flagged) {
            $tax['unclassified'] = count($flagged);
            // The invoice is made (the client has paid), but CRDC must look at the classification.
            Notify::admin('invoice.tax_check', 'Invoice needs a tax check', [['Lines', implode('; ', array_slice($flagged, 0, 5))],
                ['Why', 'No approved GST treatment / HSN-SAC code was set for what was paid for.']], 'admin/bills.html');
        }
        $inv['tax'] = $tax;
        return $inv;
    }

    private static function stripNulls(array $a): array
    {
        return array_filter($a, fn($v) => $v !== null);
    }
}
