<?php
// FILE #1048 · API: invoice PDF (download, and the copy attached to the invoice email) · see docs/FILE-MAP.md
declare(strict_types=1);

namespace Crdc;

/**
 * functions/v1/invoice
 *   pdf { id }  → { filename, pdf (base64) }  the invoice's owner, the administrator,
 *                 or staff who can see that section's payments (as Policy 'invoices')
 * Invoice::pdf($row) builds the same document for the email sent after payment.
 */
final class Invoice
{
    private const SECTION = ['order' => 'orders.view', 'booking' => 'bookings.view', 'quote' => 'requests.view', 'course' => 'courses.manage', 'link' => 'paylinks.view'];

    public static function route(): never
    {
        $b = Http::json();
        Http::send(match ((string) ($b['action'] ?? 'pdf')) {
            'pdf' => self::download((string) ($b['id'] ?? '')),
            default => throw new HttpError(400, 'Unknown action'),
        });
    }

    private static function download(string $id): array
    {
        $uid = Ctx::uid();
        if (!$uid) throw new HttpError(401, 'Please sign in.');
        if (!Db::isUuid($id)) throw new HttpError(400, 'Invoice not found');
        $inv = Db::find('invoices', 'id', $id);
        if (!$inv) throw new HttpError(404, 'Invoice not found');
        $perm = self::SECTION[$inv['purpose']] ?? null;
        if ($inv['user_id'] !== $uid && !Ctx::isAdmin() && !($perm && Ctx::can($perm))) throw new HttpError(404, 'Invoice not found');
        return ['filename' => self::filename($inv), 'pdf' => base64_encode(self::pdf($inv))];
    }

    public static function filename(array $inv): string
    {
        return 'Invoice-' . preg_replace('/[^A-Za-z0-9-]+/', '-', (string) $inv['number']) . '.pdf';
    }

    private static function arr(mixed $v): array
    {
        if (is_array($v)) return $v;
        if (is_string($v) && $v !== '') return json_decode($v, true) ?: [];
        return [];
    }

    private static function rs(int $paise): string
    {
        $s = Mail::rupees($paise);
        return str_replace('₹', 'Rs. ', $s);
    }

    /** "Rupees Fourteen Thousand ... Only" (as js/hsn.js amountInWords). */
    public static function words(int $paise): string
    {
        $a = ['', 'One', 'Two', 'Three', 'Four', 'Five', 'Six', 'Seven', 'Eight', 'Nine', 'Ten', 'Eleven', 'Twelve', 'Thirteen', 'Fourteen', 'Fifteen', 'Sixteen', 'Seventeen', 'Eighteen', 'Nineteen'];
        $t = ['', '', 'Twenty', 'Thirty', 'Forty', 'Fifty', 'Sixty', 'Seventy', 'Eighty', 'Ninety'];
        $two = fn(int $x) => $x < 20 ? $a[$x] : $t[intdiv($x, 10)] . ($x % 10 ? ' ' . $a[$x % 10] : '');
        $three = fn(int $x) => ($x >= 100 ? $a[intdiv($x, 100)] . ' Hundred' . ($x % 100 ? ' ' : '') : '') . ($x % 100 ? $two($x % 100) : '');
        $words = function (int $n) use (&$words, $two, $three): string {
            $s = '';
            $cr = intdiv($n, 10000000); $n %= 10000000; $l = intdiv($n, 100000); $n %= 100000; $th = intdiv($n, 1000); $n %= 1000;
            if ($cr) $s .= ($cr > 999 ? $words($cr) : $three($cr)) . ' Crore ';
            if ($l) $s .= $two($l) . ' Lakh ';
            if ($th) $s .= $two($th) . ' Thousand ';
            if ($n) $s .= $three($n);
            return trim($s);
        };
        $v = abs($paise);
        $r = intdiv($v, 100); $p = $v % 100;
        return 'Rupees ' . ($words($r) ?: 'Zero') . ($p ? ' and ' . $words($p) . ' Paise' : '') . ' Only';
    }

    /** Lines with GST worked out as the printed invoice does (prices include GST when tax mode is 'inclusive'). */
    public static function breakup(array $items, array $tax): array
    {
        $mode = (string) ($tax['mode'] ?? 'none');
        $gst = $mode !== 'none' && !empty($tax['gstin']);
        $home = strtolower(trim((string) ($tax['state'] ?? '')));
        $pos = strtolower(trim((string) ($tax['place_of_supply'] ?? '')));
        $inter = $gst && $home !== '' && $pos !== '' && $home !== $pos;
        $lines = [];
        foreach (array_values($items) as $it) {
            $rate = $gst && isset($it['gst_rate']) && $it['gst_rate'] !== '' && $it['gst_rate'] !== null ? (float) $it['gst_rate'] : null;
            $lines[] = ['amount_paise' => (int) ($it['amount_paise'] ?? $it['price_paise'] ?? 0), 'gst_rate' => $rate, 'treatment' => $it['treatment'] ?? null];
        }
        $r = Tax::compute($lines, 0, $mode === 'exclusive' ? 'exclusive' : 'inclusive', $inter, ($tax['calc'] ?? 'line') === 'total' ? 'total' : 'line');
        $out = ['lines' => [], 'taxable' => $r['taxable'], 'cgst' => $r['cgst'], 'sgst' => $r['sgst'], 'igst' => $r['igst'], 'tax' => $r['tax'], 'total' => 0, 'gst' => $gst, 'inter' => $inter];
        foreach (array_values($items) as $i => $it) {
            $c = $r['lines'][$i];
            $label = (string) ($it['tax_ref']['label'] ?? (isset($it['treatment']) ? (Tax::treatment($it['treatment'])['label'] ?? '') : ''));
            $out['lines'][] = ['label' => (string) ($it['label'] ?? $it['title'] ?? ''), 'hsn' => (string) ($it['hsn'] ?? ''), 'rate' => $lines[$i]['gst_rate'], 'amount' => $lines[$i]['amount_paise'],
                'taxable' => $c['taxable'], 'tax' => $c['tax'], 'cgst' => $c['cgst'], 'sgst' => $c['sgst'], 'igst' => $c['igst'], 'treatment' => $label];
            $out['total'] += $mode === 'exclusive' ? $c['taxable'] + $c['tax'] : $lines[$i]['amount_paise'];
        }
        return $out;
    }

    /** What the invoice is for, in words, and the payment that settled it. */
    private static function context(array $inv): array
    {
        $ctx = ['service' => '', 'ref' => '', 'payment' => '', 'method' => '', 'paid_at' => $inv['issued_at']];
        if ($inv['payment_id']) {
            $p = Db::one('SELECT razorpay_payment_id, method, paid_at FROM payments WHERE id = ?', [$inv['payment_id']]);
            if ($p) { $ctx['payment'] = (string) ($p['razorpay_payment_id'] ?? ''); $ctx['method'] = (string) ($p['method'] ?? ''); if ($p['paid_at']) $ctx['paid_at'] = $p['paid_at']; }
        }
        if ($inv['purpose'] === 'booking') {
            $b = Db::one('SELECT code, service_title, title, starts_at, mode FROM bookings WHERE id = ?', [$inv['ref_id'] ?? '']);
            if ($b) { $ctx['ref'] = 'Booking ' . $b['code']; $ctx['service'] = trim(($b['service_title'] ?: $b['title'] ?: '') . ($b['starts_at'] ? ' · ' . Mail::istTime(Db::isoOut((string) $b['starts_at'])) . ' IST' : '') . ($b['mode'] ? ' · ' . ($b['mode'] === 'online' ? 'Online' : 'In person') : '')); }
        } elseif ($inv['purpose'] === 'order') {
            $c = Db::value('SELECT code FROM orders WHERE id = ?', [$inv['ref_id'] ?? '']);
            if ($c) $ctx['ref'] = 'Order ' . $c;
        } elseif ($inv['purpose'] === 'quote') {
            $c = Db::value('SELECT number FROM quotes WHERE id = ?', [$inv['ref_id'] ?? '']);
            if ($c) $ctx['ref'] = 'Quotation ' . $c;
        } elseif ($inv['purpose'] === 'link') {
            $c = Db::value('SELECT code FROM payment_links WHERE id = ?', [$inv['ref_id'] ?? '']);
            if ($c) $ctx['ref'] = 'Payment link ' . $c;
        } elseif ($inv['purpose'] === 'course') {
            $c = Db::value('SELECT code FROM course_registrations WHERE id = ?', [$inv['ref_id'] ?? '']);
            if ($c) $ctx['ref'] = 'Registration ' . $c;
        }
        return $ctx;
    }

    private static function date(mixed $v): string
    {
        try { return (new \DateTimeImmutable((string) $v, new \DateTimeZone('UTC')))->setTimezone(new \DateTimeZone('Asia/Kolkata'))->format('d M Y'); }
        catch (\Throwable) { return ''; }
    }

    /** The invoice as PDF bytes. Uses only what the invoice row and site settings hold. */
    public static function pdf(array $inv): string
    {
        $tax = self::arr($inv['tax']);
        $bt = self::arr($inv['billed_to']);
        $items = self::arr($inv['items']);
        $sum = array_sum(array_map(fn($i) => (int) ($i['amount_paise'] ?? $i['price_paise'] ?? 0), $items));
        if ($sum < (int) $inv['total_paise']) $items[] = ['label' => 'Shipping, packing & insurance', 'amount_paise' => (int) $inv['total_paise'] - $sum] + array_intersect_key($items[0] ?? [], ['hsn' => 1, 'gst_rate' => 1]);
        $b = self::breakup($items, $tax);
        $site = json_decode((string) (Db::value("SELECT value FROM site_settings WHERE `key` = 'site'") ?? '{}'), true) ?: [];
        $ctx = self::context($inv);

        $ink = [0.05, 0.08, 0.19];
        $muted = [0.38, 0.4, 0.46];
        $pdf = new Pdf();
        $L = 48; $R = Pdf::W - 48; $y = 56;

        // Seller
        $name = (string) ($tax['legal_name'] ?? $site['name'] ?? 'CRDC');
        $pdf->text($L, $y, $name, 16, true, 'L', $ink);
        $title = $b['gst'] ? 'TAX INVOICE' : (!empty($tax['registered']) ? 'BILL OF SUPPLY' : 'INVOICE');
        $pdf->text($R, $y, $title, 16, true, 'R', $ink);
        $y += 16;
        $sy = $y;
        foreach (array_filter([(string) ($tax['tagline'] ?? ''), (string) ($tax['address'] ?? $site['address'] ?? ''),
            implode(' · ', array_filter([(string) ($tax['phone'] ?? ''), (string) ($tax['email'] ?? '')])),
            implode('   ', array_filter([isset($tax['gstin']) ? 'GSTIN: ' . $tax['gstin'] : '', isset($tax['pan']) ? 'PAN: ' . $tax['pan'] : '', isset($tax['udyam']) ? 'Udyam: ' . $tax['udyam'] : '']))]) as $l) {
            $sy = $pdf->para($L, $sy, $l, 300, 9, false, 1.35, $muted);
        }
        $ry = $y;
        foreach ([['Invoice no.', (string) $inv['number']], ['Date', self::date($inv['issued_at'])], ['Reference', $ctx['ref']]] as [$k, $v]) {
            if ($v === '') continue;
            $pdf->text($R - 120, $ry, $k, 9, false, 'R', $muted);
            $pdf->text($R, $ry, $v, 9, true, 'R', $ink);
            $ry += 13;
        }
        $y = max($sy, $ry) + 10;
        $pdf->line($L, $y, $R, $y, [0.05, 0.08, 0.19], 1);
        $y += 18;

        // Customer
        $pdf->text($L, $y, 'BILL TO', 8, true, 'L', $muted);
        if ($b['gst']) $pdf->text(330, $y, 'PLACE OF SUPPLY', 8, true, 'L', $muted);
        $y += 13;
        $addr = $bt['address'] ?? $bt;
        $addrText = is_string($addr) ? $addr : implode(', ', array_filter([$addr['line1'] ?? '', $addr['line2'] ?? '', $addr['city'] ?? '', $addr['state'] ?? '', $addr['postcode'] ?? '', $addr['country'] ?? ''], fn($v) => is_string($v) && $v !== ''));
        $cy = $y;
        if (!empty($bt['name'])) { $pdf->text($L, $cy, (string) $bt['name'], 10, true, 'L', $ink); $cy += 13; }
        foreach (array_filter([$addrText, (string) ($bt['email'] ?? ''), (string) ($bt['phone'] ?? '')]) as $l) $cy = $pdf->para($L, $cy, $l, 260, 9, false, 1.35, $ink);
        if ($b['gst']) {
            $pdf->text(330, $y, (string) ($tax['place_of_supply'] ?? ''), 10, false, 'L', $ink);
            $pdf->text(330, $y + 13, $b['inter'] ? 'Tax: IGST' : 'Tax: CGST + SGST', 9, false, 'L', $muted);
            $pdf->text(330, $y + 26, 'Reverse charge: No', 9, false, 'L', $muted);
            $cy = max($cy, $y + 39);
        }
        $y = $cy + 14;

        // Items
        $cols = $b['gst']
            ? [['#', $L + 4, 'L'], ['Description', $L + 24, 'L'], ['HSN/SAC', 300, 'L'], ['Taxable', 400, 'R'], ['GST', 445, 'R'], ['GST amt', 495, 'R'], ['Amount', $R - 4, 'R']]
            : [['#', $L + 4, 'L'], ['Description', $L + 24, 'L'], ['Amount', $R - 4, 'R']];
        $pdf->box($L, $y - 12, $R - $L, 18, [0.93, 0.92, 0.88]);
        foreach ($cols as [$h, $x, $al]) $pdf->text($x, $y, $h, 8.5, true, $al, $ink);
        $y += 16;
        $descW = $b['gst'] ? 300 - ($L + 24) - 8 : $R - 140 - ($L + 24);
        foreach ($b['lines'] as $n => $l) {
            if ($y > Pdf::H - 160) { $pdf->addPage(); $y = 60; }
            $pdf->text($L + 4, $y, (string) ($n + 1), 9, false, 'L', $ink);
            $ly = $pdf->para($L + 24, $y, $l['label'] ?: '—', $descW, 9, false, 1.35, $ink);
            if ($l['rate'] === null && $l['treatment'] !== '' && $l['treatment'] !== 'Supplier not registered') $ly = $pdf->para($L + 24, $ly + 1, 'GST: ' . $l['treatment'], $descW, 7.5, false, 1.3, $muted);
            if ($b['gst']) {
                $pdf->text(300, $y, $l['hsn'] ?: '—', 9, false, 'L', $ink);
                $pdf->text(400, $y, self::rs($l['taxable']), 9, false, 'R', $ink);
                $pdf->text(445, $y, $l['rate'] === null ? '—' : rtrim(rtrim(number_format($l['rate'], 2), '0'), '.') . '%', 9, false, 'R', $ink);
                $pdf->text(495, $y, self::rs($l['tax']), 9, false, 'R', $ink);
            }
            $pdf->text($R - 4, $y, self::rs($l['amount']), 9, false, 'R', $ink);
            $y = max($ly, $y + 12) + 4;
            $pdf->line($L, $y - 9, $R, $y - 9);
        }
        $y += 6;

        // Totals
        $T = [];
        if ($b['gst']) {
            $T[] = ['Taxable value (prices include GST)', self::rs($b['taxable'])];
            if ($b['inter']) $T[] = ['IGST', self::rs($b['igst'])];
            else { $T[] = ['CGST', self::rs($b['cgst'])]; $T[] = ['SGST', self::rs($b['sgst'])]; }
        } else {
            $T[] = ['Sub-total', self::rs($b['total'])];
            $T[] = ['Tax', 'Not applicable'];
        }
        $round = (int) $inv['total_paise'] - $b['total'];
        if ($round) $T[] = ['Round off', self::rs($round)];
        $ty = $y;
        foreach ($T as [$k, $v]) { $pdf->text($R - 110, $ty, $k, 9, false, 'R', $muted); $pdf->text($R - 4, $ty, $v, 9, false, 'R', $ink); $ty += 14; }
        $pdf->box($R - 260, $ty - 10, 260, 20, [0.05, 0.08, 0.19]);
        $pdf->text($R - 110, $ty + 4, 'Total paid', 10, true, 'R', [1, 1, 1]);
        $pdf->text($R - 4, $ty + 4, self::rs((int) $inv['total_paise']), 10, true, 'R', [1, 1, 1]);
        $wy = $pdf->para($L, $y, 'Amount in words', 180, 8, true, 1.35, $muted);
        $pdf->para($L, $wy, self::words((int) $inv['total_paise']), 180, 9, false, 1.35, $ink);
        $y = max($ty + 30, $wy + 40);

        // Payment
        $pdf->text($L, $y, 'PAYMENT', 8, true, 'L', $muted);
        $y += 13;
        foreach (array_filter([
            'Paid in full online on ' . self::date($ctx['paid_at']) . ($ctx['method'] ? ' (' . $ctx['method'] . ')' : '') . '.',
            $ctx['payment'] !== '' ? 'Payment reference: ' . $ctx['payment'] : '',
            $ctx['service'] !== '' ? 'For: ' . $ctx['service'] : '',
        ]) as $l) $y = $pdf->para($L, $y, $l, $R - $L, 9, false, 1.35, $ink);
        if (!empty($tax['declaration'])) { $y += 8; $y = $pdf->para($L, $y + 4, (string) $tax['declaration'], $R - $L, 8.5, false, 1.35, $muted); }
        if (!empty($tax['terms'])) { $y += 8; $pdf->text($L, $y, 'TERMS', 8, true, 'L', $muted); $y = $pdf->para($L, $y + 13, (string) $tax['terms'], $R - $L, 8.5, false, 1.35, $muted); }

        $pdf->line($L, Pdf::H - 52, $R, Pdf::H - 52);
        $pdf->text(Pdf::W / 2, Pdf::H - 38, 'This is a computer-generated invoice and needs no signature.', 8, false, 'C', $muted);
        return $pdf->output($title . ' ' . $inv['number']);
    }
}
