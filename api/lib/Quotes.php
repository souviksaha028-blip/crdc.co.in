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
        $items = is_array($q['items'] ?? null) ? $q['items'] : [];
        foreach ($items as $it) {
            $hsn = (string) ($it['hsn'] ?? '');
            if ($hsn !== '' && !preg_match('/^[0-9]{4,8}$/', $hsn)) self::raise("HSN / SAC code must be 4 to 8 digits: $hsn");
            $rate = $it['gst_rate'] ?? '';
            if ($rate !== '' && $rate !== null && !self::validRate($rate)) self::raise("GST rate $rate is not a valid rate");
            if (mb_strlen((string) ($it['details'] ?? '')) > 4000) self::raise('Line details are too long (4000 characters at most)');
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
        $status = $q['status'] ?? 'draft';
        if (in_array($status, ['draft', 'sent'], true)) $q['tax'] = (object) self::taxSnapshot();   // fixed once accepted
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
        $on = false;
        $pos = null;
        $items = is_array($inv['items'] ?? null) ? $inv['items'] : [];
        $flag = fn(string $k) => filter_var($cfg[$k] ?? false, FILTER_VALIDATE_BOOLEAN);
        if (($inv['purpose'] ?? '') === 'booking' && $flag('gst_consultations')) {
            $s = Db::one('SELECT sv.sac, sv.gst_rate, sv.id FROM bookings b JOIN services sv ON sv.id = b.service_id WHERE b.id = ?', [$inv['ref_id'] ?? '']);
            if ($s) {
                $on = true;
                foreach ($items as $i => $it) $items[$i] = array_merge($it, self::stripNulls(['hsn' => $s['sac'], 'gst_rate' => $s['gst_rate'] === null ? null : (float) $s['gst_rate']]));
                $pos = $cfg['state'] ?? null;   // services to an unregistered client: the supplier's location
            }
        } elseif (($inv['purpose'] ?? '') === 'order' && $flag('gst_artworks')) {
            $o = Db::find('orders', 'id', $inv['ref_id'] ?? '');
            if ($o) {
                $on = true;
                $first = null;
                $oItems = is_array($o['items']) ? $o['items'] : [];
                foreach ($items as $i => $it) {
                    if ($i < count($oItems)) {
                        $art = Db::one('SELECT hsn, gst_rate FROM artworks WHERE id = ?', [$oItems[$i]['artwork_id'] ?? '']) ?? ['hsn' => null, 'gst_rate' => null];
                        $codes = self::stripNulls(['hsn' => $art['hsn'], 'gst_rate' => $art['gst_rate'] === null ? null : (float) $art['gst_rate']]);
                        if ($i === 0) $first = $codes;
                        $items[$i] = array_merge($it, $codes);
                    } else {   // shipping is taxed with the goods it carries
                        $items[$i] = array_merge($it, $first ?? []);
                    }
                }
                $billedState = is_array($inv['billed_to'] ?? null) ? trim((string) ($inv['billed_to']['state'] ?? '')) : '';
                $pos = $billedState !== '' ? $billedState : ($cfg['state'] ?? null);
            }
        }
        $inv['items'] = $items;
        $tax = self::taxSnapshot() + ['mode' => $on ? 'inclusive' : 'none'];
        if ($pos !== null) $tax['place_of_supply'] = $pos;
        $inv['tax'] = $tax;
        return $inv;
    }

    private static function stripNulls(array $a): array
    {
        return array_filter($a, fn($v) => $v !== null);
    }
}
