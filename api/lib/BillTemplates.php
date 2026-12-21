<?php
// FILE #1055 · API: bill layouts from the bill designer (positioned elements on an A4 page, required fields kept) · see docs/FILE-MAP.md
declare(strict_types=1);

namespace Crdc;

/**
 * functions/v1/billtemplates
 *   list | get {id} | save {id?, name, layout} | duplicate {id} | delete {id} | set_default {id}
 *
 * A layout is a list of elements placed on an A4 page (millimetres from the top left). The designer
 * (js/admin/billdesigner.js) moves and resizes them and edits their text style; js/billlayout.js draws
 * a bill with them. The fields an invoice must carry (title, CRDC's details, number and date, the customer,
 * place of supply, the lines, totals, the tax summary, the declaration and the signature) can be moved and
 * restyled but never hidden: the server refuses a layout without them.
 */
final class BillTemplates
{
    public const PAGE = ['w' => 210, 'h' => 297];
    /** key => [label, required, multiple] */
    public const ELEMENTS = [
        'logo' => ['Logo', false, false], 'title' => ['Bill title', true, false], 'seller' => ['CRDC’s name, address, GSTIN', true, false],
        'number_date' => ['Bill number and dates', true, false], 'customer' => ['Bill to / ship to', true, false],
        'supply' => ['Place of supply and tax type', true, false], 'items' => ['Line items', true, false], 'totals' => ['Totals', true, false],
        'words' => ['Amount in words', false, false], 'hsn_summary' => ['Tax summary by HSN/SAC', true, false],
        'payment' => ['Payment details (bank, UPI)', false, false], 'qr' => ['Payment QR code', false, false], 'documents' => ['Document references', false, false],
        'notes' => ['Notes', false, false], 'terms' => ['Terms', false, false], 'declaration' => ['Declaration', true, false],
        'signature' => ['Signature', true, false], 'text' => ['Text box', false, true],
    ];
    public const FONTS = ['default', 'serif', 'sans', 'mono'];
    private const MIN = ['items' => [120, 20], 'totals' => [50, 15], 'hsn_summary' => [100, 10]];

    private static function raise(string $msg, int $code = 400): never
    {
        throw new HttpError($code, $msg, $code === 403 ? '42501' : 'P0001');
    }

    private static function canDesign(): bool
    {
        return Ctx::isAdmin() || Ctx::can('billing.design');
    }

    public static function route(): never
    {
        Ctx::requireUser();
        if (!self::canDesign() && !Ctx::can('billing.view')) self::raise('You do not have permission to view bill designs', 403);
        $b = Http::json();
        $id = (string) ($b['id'] ?? '');
        $write = !in_array((string) ($b['action'] ?? ''), ['list', 'get'], true);
        if ($write && !self::canDesign()) self::raise('You do not have permission to design bills', 403);
        Http::send(match ((string) ($b['action'] ?? '')) {
            'list' => self::list(),
            'get' => ['template' => self::out(self::load($id))],
            'save' => self::save($b),
            'duplicate' => self::duplicate($id),
            'delete' => self::delete($id),
            'set_default' => self::setDefault($id),
            default => self::raise('Unknown action'),
        });
    }

    /** The layout every new installation starts with: close to the bill CRDC already prints. */
    public static function defaultLayout(): array
    {
        $e = fn(string $k, float $x, float $y, float $w, float $h, array $o = []) => ['key' => $k, 'x' => $x, 'y' => $y, 'w' => $w, 'h' => $h, 'size' => $o['size'] ?? 9,
            'align' => $o['align'] ?? 'left', 'bold' => $o['bold'] ?? false, 'font' => $o['font'] ?? 'default', 'text' => $o['text'] ?? '', 'hidden' => false];
        return ['elements' => [
            $e('logo', 12, 12, 22, 22), $e('seller', 37, 12, 105, 30, ['size' => 9]), $e('title', 145, 12, 53, 10, ['size' => 16, 'bold' => true, 'align' => 'right']),
            $e('number_date', 145, 23, 53, 19, ['align' => 'right']), $e('customer', 12, 46, 124, 30), $e('supply', 140, 46, 58, 30),
            $e('items', 12, 80, 186, 70), $e('words', 12, 154, 104, 18), $e('totals', 120, 154, 78, 34), $e('hsn_summary', 12, 192, 186, 24),
            $e('documents', 12, 219, 120, 8, ['size' => 8]), $e('payment', 12, 229, 92, 34), $e('qr', 106, 229, 30, 34), $e('signature', 148, 236, 50, 27, ['align' => 'center']),
            $e('notes', 12, 266, 186, 8, ['size' => 8]), $e('terms', 12, 275, 186, 8, ['size' => 8]), $e('declaration', 12, 284, 186, 7, ['size' => 7.5]),
        ]];
    }

    /** Check and clean a layout from the designer. */
    public static function clean(mixed $layout): array
    {
        $els = is_array($layout) && is_array($layout['elements'] ?? null) ? $layout['elements'] : null;
        if ($els === null) self::raise('The layout is empty');
        if (count($els) > 40) self::raise('A layout can have at most 40 elements');
        $num = fn($v, float $lo, float $hi) => round(min(max((float) $v, $lo), $hi), 1);
        $out = []; $seen = [];
        foreach ($els as $el) {
            if (!is_array($el)) continue;
            $k = (string) ($el['key'] ?? '');
            $def = self::ELEMENTS[$k] ?? null;
            if (!$def) self::raise("Unknown element “$k”");
            if (!$def[2] && isset($seen[$k])) self::raise("“{$def[0]}” is on the page twice");
            $seen[$k] = true;
            $hidden = !empty($el['hidden']);
            if ($hidden && $def[1]) self::raise("“{$def[0]}” must stay on the bill: it is a required invoice field");
            [$mw, $mh] = self::MIN[$k] ?? [8, 5];
            $w = $num($el['w'] ?? 40, $mw, self::PAGE['w']);
            $h = $num($el['h'] ?? 10, $mh, self::PAGE['h']);
            $x = $num($el['x'] ?? 0, 0, self::PAGE['w'] - $w);
            $y = $num($el['y'] ?? 0, 0, self::PAGE['h'] - $h);
            $out[] = ['key' => $k, 'x' => $x, 'y' => $y, 'w' => $w, 'h' => $h, 'size' => $num($el['size'] ?? 9, 6, 28),
                'align' => in_array($el['align'] ?? '', ['left', 'center', 'right'], true) ? $el['align'] : 'left', 'bold' => !empty($el['bold']),
                'font' => in_array($el['font'] ?? '', self::FONTS, true) ? $el['font'] : 'default',
                'text' => $k === 'text' ? mb_substr(trim((string) ($el['text'] ?? '')), 0, 1000) : '', 'hidden' => $hidden];
        }
        foreach (self::ELEMENTS as $k => [$label, $req]) if ($req && !isset($seen[$k])) self::raise("“{$label}” must stay on the bill: it is a required invoice field");
        return ['elements' => $out];
    }

    private static function out(array $r): array
    {
        $l = is_array($r['layout']) ? $r['layout'] : (json_decode((string) $r['layout'], true) ?: self::defaultLayout());
        return ['id' => $r['id'], 'name' => $r['name'], 'layout' => $l, 'is_default' => (bool) (int) $r['is_default'], 'updated_at' => Db::isoOut((string) $r['updated_at'])];
    }

    private static function load(string $id): array
    {
        $r = Db::isUuid($id) ? Db::one('SELECT * FROM bill_templates WHERE id = ?', [$id]) : null;
        if (!$r) self::raise('Bill design not found', 404);
        return $r;
    }

    private static function list(): array
    {
        return ['templates' => array_map([self::class, 'out'], Db::all('SELECT * FROM bill_templates ORDER BY is_default DESC, name')),
            'elements' => array_map(fn($k, $d) => ['key' => $k, 'label' => $d[0], 'required' => $d[1], 'multiple' => $d[2]], array_keys(self::ELEMENTS), self::ELEMENTS),
            'default_layout' => self::defaultLayout(), 'fonts' => self::FONTS, 'page' => self::PAGE, 'can_design' => self::canDesign()];
    }

    private static function save(array $b): array
    {
        $name = mb_substr(trim((string) ($b['name'] ?? '')), 0, 80);
        if ($name === '') self::raise('Give the design a name');
        $layout = self::clean($b['layout'] ?? null);
        $id = (string) ($b['id'] ?? '');
        if ($id !== '') {
            self::load($id);
            Db::updateRow('bill_templates', 'id', $id, ['name' => $name, 'layout' => $layout, 'updated_by' => Ctx::uid()]);
            Activity::log(['action' => 'bill_template.edit', 'section' => 'billing', 'entity' => 'bill_templates', 'entity_id' => $id, 'new' => ['name' => $name, 'elements' => count($layout['elements'])]]);
        } else {
            $id = Db::uuid();
            $first = !(int) Db::value('SELECT COUNT(*) FROM bill_templates');
            Db::insertRow('bill_templates', ['id' => $id, 'name' => $name, 'layout' => $layout, 'is_default' => $first ? 1 : 0, 'created_by' => Ctx::uid(), 'updated_by' => Ctx::uid()]);
            Activity::log(['action' => 'bill_template.add', 'section' => 'billing', 'entity' => 'bill_templates', 'entity_id' => $id, 'new' => ['name' => $name]]);
        }
        return ['template' => self::out(self::load($id))] + self::list();
    }

    private static function duplicate(string $id): array
    {
        $r = self::out(self::load($id));
        return self::save(['name' => mb_substr($r['name'] . ' (copy)', 0, 80), 'layout' => $r['layout']]);
    }

    private static function delete(string $id): array
    {
        $r = self::load($id);
        if ((int) $r['is_default']) self::raise('Choose another default design before deleting this one', 409);
        Db::run('DELETE FROM bill_templates WHERE id = ?', [$id]);
        Db::run('UPDATE bills SET template_id = NULL WHERE template_id = ? AND status = \'draft\'', [$id]);
        Activity::log(['action' => 'bill_template.delete', 'section' => 'billing', 'entity' => 'bill_templates', 'entity_id' => $id, 'old' => ['name' => $r['name']]]);
        return self::list();
    }

    private static function setDefault(string $id): array
    {
        $r = self::load($id);
        Db::tx(function () use ($id) {
            Db::run('UPDATE bill_templates SET is_default = 0 WHERE is_default = 1');
            Db::run('UPDATE bill_templates SET is_default = 1 WHERE id = ?', [$id]);
        });
        Activity::log(['action' => 'bill_template.default', 'section' => 'billing', 'entity' => 'bill_templates', 'entity_id' => $id, 'new' => ['name' => $r['name']]]);
        return self::list();
    }

    /** The layout a bill uses: its own design, else the default design, else the built-in layout. */
    public static function forBill(?string $id): array
    {
        $r = $id && Db::isUuid($id) ? Db::one('SELECT * FROM bill_templates WHERE id = ?', [$id]) : null;
        $r ??= Db::one('SELECT * FROM bill_templates WHERE is_default = 1 LIMIT 1');
        return $r ? self::out($r) : ['id' => null, 'name' => 'Standard', 'layout' => self::defaultLayout(), 'is_default' => true];
    }
}
