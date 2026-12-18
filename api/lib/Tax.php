<?php
// FILE #1053 · API: GST treatments, approved HSN/SAC codes, per-line GST arithmetic, code suggestions · see docs/FILE-MAP.md
declare(strict_types=1);

namespace Crdc;

/**
 * The tax rules shared by every CRDC bill: manual bills (Bills.php), the invoices made after a payment
 * (Quotes::invoiceTax), quotations, services, artworks, courses, payment links and custom bookings.
 *
 *  - Every line has a GST treatment (tax_treatments): GST applicable, nil-rated, exempt, non-GST,
 *    not a supply, or "supplier not registered". There is no blanket non-GST bill any more.
 *  - While CRDC has no valid GSTIN and state in Settings > Bills, every line is "supplier not registered".
 *  - A line that charges GST, or whose treatment needs a code, must use an HSN/SAC code that an authorised
 *    administrator approved (tax_codes.approved_by/approved_at), at the approved rate. Nothing is guessed:
 *    a code typed by hand, or suggested by Claude, cannot be used until someone approves it.
 *  - The details used (treatment, code, rate, source, verified date, who approved it and when) are frozen
 *    into the bill or invoice when it is issued, so later changes to the code list never alter it.
 *  - GST is worked out per line, or (setting 'calc_mode' = 'total') once per group of lines that share the
 *    same treatment and rate, then shared back over those lines. Mixed rates are never taxed together.
 */
final class Tax
{
    public const RATES = [0.0, 0.25, 3.0, 5.0, 18.0, 40.0];
    public const GSTIN = '/^[0-9]{2}[A-Z]{5}[0-9]{4}[A-Z][1-9A-Z]Z[0-9A-Z]$/';
    public const PORTAL = 'https://services.gst.gov.in/services/searchhsnsac';
    public const RATES_PAGE = 'https://cbic-gst.gov.in/gst-goods-services-rates.html';
    private const URL = 'https://api.anthropic.com/v1/messages';
    private static ?array $treat = null;
    private static array $cfg = [];

    private static function raise(string $msg, int $code = 400): never
    {
        throw new HttpError($code, $msg, $code === 403 ? '42501' : 'P0001');
    }

    /** Who may approve codes, edit treatments, set tax on items and issue GST tax invoices. */
    public static function canTax(): bool
    {
        return Ctx::isAdmin() || Ctx::can('billing.tax');
    }

    public static function settings(): array
    {
        $v = Db::value("SELECT value FROM site_settings WHERE `key` = 'tax'");
        return $v ? (json_decode((string) $v, true) ?: []) : [];
    }

    /** CRDC's GSTIN and state, and whether it can charge GST yet. */
    public static function supplier(): array
    {
        $c = self::settings();
        $gstin = strtoupper(trim((string) ($c['gstin'] ?? '')));
        $state = trim((string) ($c['state'] ?? ''));
        return ['gstin' => $gstin, 'state' => $state, 'registered' => $gstin !== '' && preg_match(self::GSTIN, $gstin) === 1 && isset(Bills::STATES[$state])];
    }

    public static function calcMode(): string
    {
        return (self::settings()['calc_mode'] ?? 'line') === 'total' ? 'total' : 'line';
    }

    /** key => treatment row (active ones unless $all). */
    public static function treatments(bool $all = false): array
    {
        if (self::$treat === null) {
            self::$treat = [];
            foreach (Db::all('SELECT * FROM tax_treatments ORDER BY sort, label') as $r) {
                self::$treat[$r['key']] = ['key' => $r['key'], 'label' => $r['label'], 'charges_gst' => (bool) (int) $r['charges_gst'], 'code_rule' => $r['code_rule'],
                    'note' => $r['note'], 'help' => $r['help'], 'builtin' => (bool) (int) $r['builtin'], 'active' => (bool) (int) $r['active'], 'sort' => (int) $r['sort']];
            }
        }
        return $all ? self::$treat : array_filter(self::$treat, fn($t) => $t['active']);
    }

    public static function treatment(?string $key): ?array
    {
        return $key === null ? null : (self::treatments(true)[$key] ?? null);
    }

    private static function code(mixed $v): string
    {
        return preg_replace('/\s+/', '', (string) ($v ?? '')) ?? '';
    }

    private static function rate(mixed $v): ?float
    {
        if ($v === null || $v === '') return null;
        return (float) str_replace('%', '', (string) $v);
    }

    /**
     * Clean one line's tax fields: ['treatment', 'hsn', 'gst_rate'] (gst_rate is null unless the line charges GST).
     * $strict (issuing, or saving a priced item): everything the treatment needs must be there.
     */
    public static function lineTax(array $it, bool $registered, string $at, bool $strict): array
    {
        $hsn = self::code($it['hsn'] ?? $it['sac'] ?? '');
        if ($hsn !== '' && !preg_match('/^[0-9]{4,8}$/', $hsn)) self::raise("$at: the HSN / SAC code must be 4 to 8 digits");
        $rate = self::rate($it['gst_rate'] ?? null);
        if ($rate !== null && !in_array($rate, self::RATES, true)) self::raise("$at: $rate% is not a GST rate");
        if (!$registered) return ['treatment' => 'unregistered', 'hsn' => $hsn, 'gst_rate' => null];
        $key = trim((string) ($it['treatment'] ?? $it['tax_treatment'] ?? ''));
        if ($key === '') {
            if ($strict) self::raise("$at: choose how GST applies (GST applicable, exempt, nil-rated…)");
            return ['treatment' => null, 'hsn' => $hsn, 'gst_rate' => $rate];
        }
        $t = self::treatment($key);
        if (!$t || !$t['active']) self::raise("$at: “$key” is not a GST treatment in use");
        if ($key === 'unregistered') self::raise("$at: CRDC is registered under GST, so “Supplier not registered” cannot be used");
        if ($t['code_rule'] === 'none') $hsn = '';
        if ($strict && $t['code_rule'] === 'required' && $hsn === '') self::raise("$at: add the HSN / SAC code (needed for “{$t['label']}”)");
        if ($t['charges_gst']) {
            if ($strict && ($rate === null || $rate <= 0)) self::raise("$at: choose the GST rate");
            if ($rate !== null && $rate <= 0) $rate = null;
        } else $rate = null;
        return ['treatment' => $key, 'hsn' => $hsn, 'gst_rate' => $rate];
    }

    /** The approved code row that covers this line, or null. */
    public static function approved(string $code, string $treatment, ?float $rate): ?array
    {
        $t = self::treatment($treatment);
        foreach (Db::all('SELECT c.*, COALESCE(p.full_name, u.email) AS approver FROM tax_codes c LEFT JOIN users u ON u.id = c.approved_by LEFT JOIN profiles p ON p.id = c.approved_by
                          WHERE c.code = ? AND c.active = 1 AND c.approved_at IS NOT NULL ORDER BY c.approved_at DESC', [$code]) as $r) {
            if ($r['treatment'] !== $treatment) continue;
            if ($t && $t['charges_gst'] && $r['rate'] !== null && (float) $r['rate'] !== $rate) continue;
            return $r;
        }
        return null;
    }

    /**
     * Check a cleaned line against the approved code list and return the details to freeze with it.
     * Raises when a code the line needs has not been approved (at that rate).
     */
    public static function ref(array $line, string $at): ?array
    {
        $key = $line['treatment'] ?? null;
        if ($key === null) return null;
        $t = self::treatment($key) ?? ['label' => $key, 'note' => null, 'code_rule' => 'optional', 'charges_gst' => false];
        $out = ['treatment' => $key, 'label' => $t['label'], 'note' => $t['note']];
        $hsn = (string) ($line['hsn'] ?? '');
        if ($key === 'unregistered' || $t['code_rule'] === 'none' || ($hsn === '' && $t['code_rule'] !== 'required')) return $out;
        $row = self::approved($hsn, $key, $line['gst_rate'] ?? null);
        if (!$row) {
            $other = Db::one('SELECT treatment, rate, approved_at FROM tax_codes WHERE code = ? AND active = 1 ORDER BY approved_at IS NULL, approved_at DESC LIMIT 1', [$hsn]);
            $what = $t['charges_gst'] ? "$hsn at " . (float) ($line['gst_rate'] ?? 0) . '%' : "$hsn ({$t['label']})";
            self::raise("$at: HSN / SAC $what is not approved in CRDC’s code list" . ($other && $other['approved_at']
                ? ' (it is approved as ' . (self::treatment($other['treatment'])['label'] ?? $other['treatment']) . ($other['rate'] !== null ? ' at ' . (float) $other['rate'] . '%' : '') . ')'
                : '') . '. An administrator must review and approve it in GST & Invoice > HSN / SAC codes first.', 409);
        }
        return $out + ['code_id' => $row['id'], 'code' => $row['code'], 'description' => $row['description'], 'source' => $row['source'], 'verified_on' => $row['verified_on'],
            'approved_by' => $row['approver'], 'approved_at' => Db::isoOut((string) $row['approved_at'])];
    }

    /**
     * Tax on a priced item (service, artwork, course, payment link, custom booking) set by an authorised person.
     * Returns [treatment, code, rate] ready to store. An empty treatment means "not classified yet".
     */
    public static function config(mixed $treatment, mixed $code, mixed $rate, string $what): array
    {
        $line = ['treatment' => $treatment === null ? '' : (string) $treatment, 'hsn' => $code, 'gst_rate' => $rate];
        // Classification is kept even while CRDC is not registered, ready for the day it is.
        $c = self::lineTax($line, true, $what, trim((string) $treatment) !== '');
        if ($c['treatment'] === null) return [null, $c['hsn'] !== '' ? $c['hsn'] : null, $c['gst_rate']];
        self::ref($c, $what);
        return [$c['treatment'], $c['hsn'] !== '' ? $c['hsn'] : null, $c['gst_rate']];
    }

    /* --------------------------------------------------------------- arithmetic -- */
    private static function rdiv(int $a, int $b): int
    {
        return $b === 0 ? 0 : intdiv(2 * $a + $b, 2 * $b);   // round half up, a, b >= 0
    }

    /** floor(a*b/c) and the remainder, exact while a*b fits in an integer. */
    private static function share(int $a, int $b, int $c): array
    {
        if ($c === 0) return [0, 0];
        if ($a === 0 || $b <= intdiv(PHP_INT_MAX, max($a, 1))) { $p = $a * $b; return [intdiv($p, $c), $p % $c]; }
        $f = $a * ($b / $c);
        return [(int) floor($f), (int) round(($f - floor($f)) * $c)];
    }

    /** Split $total over $weights in proportion (largest remainder; ties go to the earlier line). */
    private static function spread(int $total, array $weights): array
    {
        $sum = array_sum($weights);
        $out = []; $rem = [];
        foreach ($weights as $i => $w) { [$q, $r] = self::share($total, $w, $sum); $out[$i] = $q; $rem[$i] = $r; }
        $left = $total - array_sum($out);
        if ($left > 0) {
            $order = array_keys($rem);
            usort($order, fn($x, $y) => $rem[$y] <=> $rem[$x] ?: $x <=> $y);
            foreach (array_slice($order, 0, $left) as $i) $out[$i]++;
        }
        return $out;
    }

    /**
     * GST on lines. Each line: amount_paise (after its own discount) and gst_rate (null = no GST).
     * The bill discount is shared over the lines in proportion before tax. Same arithmetic as js/hsn.js gstBreakup.
     * Returns ['lines' => [[net, taxable, tax, cgst, sgst, igst]...], 'taxable', 'cgst', 'sgst', 'igst', 'tax'].
     */
    public static function compute(array $lines, int $discount, string $mode, bool $inter, string $calc = 'line'): array
    {
        $sub = array_sum(array_map(fn($l) => (int) $l['amount_paise'], $lines));
        $disc = min(max($discount, 0), $sub);
        $res = [];
        foreach ($lines as $i => $l) {
            $a = (int) $l['amount_paise'];
            $net = $sub > 0 ? $a - self::rdiv($disc * $a, $sub) : $a;
            $res[$i] = ['net' => $net, 'taxable' => $net, 'tax' => 0, 'cgst' => 0, 'sgst' => 0, 'igst' => 0, 'bp' => (int) round(((float) ($l['gst_rate'] ?? 0)) * 100)];
        }
        $taxOn = function (int $net, int $bp) use ($mode): array {
            if ($bp <= 0) return [$net, 0];
            if ($mode === 'inclusive') { $taxable = self::rdiv($net * 10000, 10000 + $bp); return [$taxable, $net - $taxable]; }
            return [$net, self::rdiv($net * $bp, 10000)];
        };
        if ($calc === 'total') {
            $groups = [];
            foreach ($res as $i => $r) if ($r['bp'] > 0) $groups[($lines[$i]['treatment'] ?? '') . '|' . $r['bp']][] = $i;
            foreach ($groups as $idx) {
                $bp = $res[$idx[0]]['bp'];
                $nets = array_map(fn($i) => $res[$i]['net'], $idx);
                [, $tax] = $taxOn(array_sum($nets), $bp);
                $taxes = self::spread($tax, $nets);
                $cg = self::spread($inter ? 0 : intdiv($tax, 2), $nets);
                foreach ($idx as $n => $i) {
                    $t = $taxes[$n];
                    $res[$i]['tax'] = $t;
                    $res[$i]['taxable'] = $mode === 'inclusive' ? $res[$i]['net'] - $t : $res[$i]['net'];
                    $res[$i]['cgst'] = $inter ? 0 : min($cg[$n], $t);
                }
            }
        } else {
            foreach ($res as $i => $r) { [$res[$i]['taxable'], $res[$i]['tax']] = $taxOn($r['net'], $r['bp']); $res[$i]['cgst'] = $inter ? 0 : intdiv($res[$i]['tax'], 2); }
        }
        $tot = ['lines' => [], 'taxable' => 0, 'cgst' => 0, 'sgst' => 0, 'igst' => 0, 'tax' => 0, 'discount' => $disc, 'sub' => $sub];
        foreach ($res as $i => $r) {
            $r['sgst'] = $inter ? 0 : $r['tax'] - $r['cgst'];
            $r['igst'] = $inter ? $r['tax'] : 0;
            unset($r['bp']);
            $tot['lines'][$i] = $r;
            foreach (['taxable', 'cgst', 'sgst', 'igst', 'tax'] as $k) $tot[$k] += $r[$k];
        }
        return $tot;
    }

    /* ------------------------------------------------------- administration -- */
    public static function treatmentsOut(): array
    {
        Ctx::requireUser();
        return ['treatments' => array_values(self::treatments(true)), 'can_edit' => self::canTax()];
    }

    public static function treatmentSave(array $b): array
    {
        Ctx::requireUser();
        if (!self::canTax()) self::raise('Only an administrator who approves tax details can change GST treatments', 403);
        $key = strtolower(trim((string) ($b['key'] ?? '')));
        $old = self::treatment($key);
        $label = mb_substr(trim((string) ($b['label'] ?? '')), 0, 80);
        if ($label === '') self::raise('Give the treatment a name');
        $row = ['label' => $label, 'note' => mb_substr(trim((string) ($b['note'] ?? '')), 0, 300) ?: null, 'help' => mb_substr(trim((string) ($b['help'] ?? '')), 0, 500) ?: null,
            'active' => !isset($b['active']) || $b['active'] ? 1 : 0, 'sort' => (int) ($b['sort'] ?? ($old['sort'] ?? 50)), 'updated_by' => Ctx::uid()];
        if ($old) {
            // Built-in treatments keep how they work; only their wording, order and use can change.
            if (!$old['builtin']) {
                $row['charges_gst'] = !empty($b['charges_gst']) ? 1 : 0;
                $row['code_rule'] = in_array($b['code_rule'] ?? '', ['required', 'optional', 'none'], true) ? $b['code_rule'] : 'optional';
            }
            if ($key === 'taxable' && !$row['active']) self::raise('“GST applicable” cannot be switched off');
            Db::updateRow('tax_treatments', 'key', $key, $row);
            Activity::log(['action' => 'tax_treatment.edit', 'section' => 'billing', 'entity' => 'tax_treatments', 'entity_id' => $key, 'old' => array_intersect_key($old, $row), 'new' => $row]);
        } else {
            if (!preg_match('/^[a-z][a-z0-9_]{1,23}$/', $key)) self::raise('The short name must be 2–24 lowercase letters, digits or _');
            $row += ['key' => $key, 'charges_gst' => !empty($b['charges_gst']) ? 1 : 0, 'builtin' => 0,
                'code_rule' => in_array($b['code_rule'] ?? '', ['required', 'optional', 'none'], true) ? $b['code_rule'] : 'optional'];
            Db::insertRow('tax_treatments', $row);
            Activity::log(['action' => 'tax_treatment.add', 'section' => 'billing', 'entity' => 'tax_treatments', 'entity_id' => $key, 'new' => $row]);
        }
        self::$treat = null;
        return self::treatmentsOut();
    }

    /** Approve (or withdraw approval of) HSN/SAC code rows after checking them against the official source. */
    public static function codeApprove(array $b): array
    {
        Ctx::requireUser();
        if (!self::canTax()) self::raise('Only an administrator who approves tax details can approve HSN / SAC codes', 403);
        $ids = array_values(array_filter(array_map('strval', is_array($b['ids'] ?? null) ? $b['ids'] : []), [Db::class, 'isUuid']));
        if (!$ids || count($ids) > 500) self::raise('Choose the codes to approve');
        $approve = !isset($b['approve']) || $b['approve'];
        $n = 0;
        Db::tx(function () use ($ids, $approve, &$n) {
            foreach ($ids as $id) {
                $r = Db::one('SELECT * FROM tax_codes WHERE id = ? FOR UPDATE', [$id]);
                if (!$r) continue;
                if ($approve) {
                    if (!$r['verified_on']) self::raise("Code {$r['code']}: add the date it was checked against the official source before approving it");
                    if (!self::treatment($r['treatment'])) self::raise("Code {$r['code']}: choose its GST treatment first");
                    if (self::treatment($r['treatment'])['charges_gst'] && $r['rate'] !== null && (float) $r['rate'] <= 0) self::raise("Code {$r['code']}: a 0% rate is “Nil-rated”, not “GST applicable”");
                    Db::updateRow('tax_codes', 'id', $id, ['approved_by' => Ctx::uid(), 'approved_at' => Db::now()]);
                } else Db::updateRow('tax_codes', 'id', $id, ['approved_by' => null, 'approved_at' => null]);
                Activity::log(['action' => $approve ? 'tax_code.approve' : 'tax_code.unapprove', 'section' => 'billing', 'entity' => 'tax_codes', 'entity_id' => $id,
                    'new' => ['code' => $r['code'], 'treatment' => $r['treatment'], 'rate' => $r['rate'], 'source' => $r['source'], 'verified_on' => $r['verified_on']]]);
                $n++;
            }
        });
        return ['changed' => $n];
    }

    /* ------------------------------------------------------ Claude suggestion -- */
    public static function suggestStatus(array $cfg): array
    {
        self::$cfg = is_array($cfg['anthropic'] ?? null) ? $cfg['anthropic'] : [];
        return ['configured' => trim((string) (self::$cfg['api_key'] ?? '')) !== '', 'portal' => self::PORTAL, 'rates_page' => self::RATES_PAGE];
    }

    /**
     * Ask Claude which HSN/SAC codes might fit a description. The answer is labelled as an unverified
     * suggestion: it is never saved or applied, and nothing can be billed with it until an administrator
     * checks it on the GST portal, enters it in the code list with the source and date, and approves it.
     */
    public static function suggest(array $b, array $cfg): array
    {
        Ctx::requireUser();
        if (!Ctx::isAdmin() && !Ctx::can('billing.create') && !self::canTax()) self::raise('You do not have permission to look up HSN / SAC codes', 403);
        $st = self::suggestStatus($cfg);
        if (!$st['configured']) throw new HttpError(503, 'Claude is not set up on this server yet (the administrator adds a Claude API key to the server settings). Search the GST portal instead.', 'AI_NOT_CONFIGURED');
        $q = mb_substr(trim((string) ($b['q'] ?? '')), 0, 300);
        if (mb_strlen($q) < 3) self::raise('Describe the goods or service in a few words');
        $month = 'ai:hsn:' . gmdate('Y-m');
        $limit = max(1, (int) (self::$cfg['hsn_monthly_limit'] ?? 200));
        $used = (int) (Db::value('SELECT value FROM counters WHERE name = ?', [$month]) ?? 0);
        if ($used >= $limit) self::raise("This month’s limit of $limit code suggestions is used up. Search the GST portal instead.", 429);
        Db::run('INSERT INTO counters (name, value) VALUES (?, 1) ON DUPLICATE KEY UPDATE value = value + 1', [$month]);
        $model = (string) (self::$cfg['model'] ?? 'claude-opus-5-5');
        if (!preg_match('/^claude-[a-z0-9.-]{1,60}$/', $model)) $model = 'claude-opus-5-5';
        $system = 'You help an Indian art, conservation and research studio find possible HSN (goods) or SAC (services) codes for GST. '
            . 'List up to 4 candidate codes that could apply to the description, most likely first. For each, give the code (4-8 digits), the official-style description, '
            . 'the GST rate you believe applies (or null if it depends on details), the treatment (taxable, nil_rated, exempt or non_gst) and one sentence on what decides it. '
            . 'GST rates in India changed on 22 September 2025; say when you are unsure. Never present a guess as certain. These suggestions are checked by a person on the GST portal before use.';
        $schema = ['type' => 'object', 'additionalProperties' => false, 'required' => ['candidates', 'caution'], 'properties' => [
            'caution' => ['type' => 'string'],
            'candidates' => ['type' => 'array', 'items' => ['type' => 'object', 'additionalProperties' => false, 'required' => ['code', 'description', 'rate', 'treatment', 'why'], 'properties' => [
                'code' => ['type' => 'string'], 'description' => ['type' => 'string'], 'rate' => ['type' => ['number', 'null']],
                'treatment' => ['type' => 'string', 'enum' => ['taxable', 'nil_rated', 'exempt', 'non_gst']], 'why' => ['type' => 'string']]]]]];
        $body = ['model' => $model, 'max_tokens' => 2000, 'system' => $system,
            'output_config' => ['effort' => 'low', 'format' => ['type' => 'json_schema', 'schema' => $schema]],
            'messages' => [['role' => 'user', 'content' => 'Goods or service: ' . $q]]];
        $headers = ['x-api-key: ' . trim((string) self::$cfg['api_key']), 'anthropic-version: 2026-10-21', 'content-type: application/json'];
        @set_time_limit(120);
        $res = Net::request('POST', (string) (self::$cfg['base_url'] ?? self::URL), $headers, json_encode($body, JSON_UNESCAPED_UNICODE | JSON_UNESCAPED_SLASHES), 90);
        $out = json_decode($res['body'], true);
        if ($res['status'] < 200 || $res['status'] >= 300) {
            error_log('[crdc] HSN suggestion failed: HTTP ' . $res['status']);
            throw new HttpError(502, 'Claude did not answer (' . $res['status'] . '). Search the GST portal instead.', 'AI_FAILED');
        }
        $text = '';
        foreach (is_array($out['content'] ?? null) ? $out['content'] : [] as $blk) if (($blk['type'] ?? '') === 'text') $text .= (string) ($blk['text'] ?? '');
        $j = json_decode($text, true);
        $list = [];
        foreach (is_array($j['candidates'] ?? null) ? array_slice($j['candidates'], 0, 4) : [] as $c) {
            $code = self::code($c['code'] ?? '');
            if (!preg_match('/^[0-9]{4,8}$/', $code)) continue;   // never pass on something that is not a code
            $r = isset($c['rate']) && is_numeric($c['rate']) && in_array((float) $c['rate'], self::RATES, true) ? (float) $c['rate'] : null;
            $approved = Db::one('SELECT id, rate, treatment FROM tax_codes WHERE code = ? AND active = 1 AND approved_at IS NOT NULL LIMIT 1', [$code]);
            $list[] = ['code' => $code, 'description' => mb_substr((string) ($c['description'] ?? ''), 0, 300), 'rate' => $r,
                'treatment' => in_array($c['treatment'] ?? '', ['taxable', 'nil_rated', 'exempt', 'non_gst'], true) ? $c['treatment'] : 'taxable',
                'why' => mb_substr((string) ($c['why'] ?? ''), 0, 400), 'in_list' => (bool) $approved];
        }
        Activity::log(['action' => 'tax_code.suggest', 'section' => 'billing', 'entity' => 'tax_codes', 'new' => ['query' => $q, 'candidates' => count($list)]]);
        return ['suggestions' => $list, 'caution' => mb_substr((string) ($j['caution'] ?? ''), 0, 500), 'status' => 'unverified',
            'source' => "Claude ($model), " . gmdate('Y-m-d') . ' — unverified suggestion', 'portal' => self::PORTAL];
    }
}
