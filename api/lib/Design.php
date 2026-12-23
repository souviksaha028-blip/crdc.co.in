<?php
// FILE #1039 · API: Homepage Design Studio (design format, safety checks, locked sections, AI design assistant) · see docs/FILE-MAP.md
declare(strict_types=1);

namespace Crdc;

/**
 * The homepage design lives in site_settings under 'design:home' (publicly readable, like every website section).
 * It is changed the same way as every other website section:
 *   - the administrator saves it directly (versioned by Review::directWrite),
 *   - employees and collaborators save a draft and submit it (functions/v1/drafts); only the administrator publishes.
 * Every write is cleaned by Design::clean() (Review::cleanData for drafts, Hooks for direct writes), so a design can
 * only ever hold known section types, colours, numbers and safe web addresses: never HTML, scripts or CSS text.
 *
 * functions/v1/design
 *   status     is the AI design assistant set up, may this person use it, requests this month and the limit
 *   ai         send the working design and a request ("an elegant art museum homepage in navy and gold") to the AI
 *              (Claude when a Claude key is set, otherwise OpenAI GPT with the same key as the AI Image Assistant);
 *              the answer is a PROPOSED design, cleaned like any other, for preview. Nothing is saved or published.
 *   ai_result  the person applied or discarded the proposal (usage log)
 *   limit      administrator: monthly limit of AI design requests
 *
 * The keys live only in the server settings file (crdc-config.php, outside public_html), either one is enough:
 *   'anthropic' => ['api_key' => 'sk-ant-…', 'model' => 'claude-opus-5-5', 'effort' => 'medium', 'monthly_limit' => 100]
 *   'ai' => ['api_key' => 'sk-…', 'text_model' => 'gpt-6.3-astra', 'text_effort' => '']   (OpenAI; also used for images)
 * With both keys, Claude is used; 'anthropic' => ['provider' => 'openai'] picks GPT instead.
 */
final class Design
{
    public const KEY = 'design:home';
    /**
     * Pages with their own design (Edit Page Design): settings key => page. The Artwork and Gallery pages keep their
     * records exactly as they are: 'hero' (the page's heading) can be restyled and reworded, 'listing' (the artworks or
     * pictures, drawn from the database) can be restyled and moved but never hidden or rewritten.
     */
    public const PAGES = ['design:home' => 'home', 'design:artworks' => 'artworks', 'design:gallery' => 'gallery', 'design:studio' => 'studio'];
    public const PAGE_BUILTIN = ['artworks' => ['hero', 'listing'], 'gallery' => ['hero', 'listing'], 'studio' => ['hero', 'space', 'process', 'motion', 'works', 'people', 'visit']];
    /**
     * Every other public page (Design Studio upgrade, Phase 1): design key 'design:<page>', with its heading ('hero') and
     * its content ('listing': what the page draws from its records and forms, restyled and moved but never hidden or
     * rewritten). Keep in step with js/sitepages.js. Pages the administrator creates are 'design:page:<slug>' (site_pages),
     * with only a heading of their own.
     */
    public const SITE_PAGES = ['about', 'founding-story', 'founder', 'timeline', 'education', 'consultancy', 'conservation', 'materials', 'fellowship',
        'collaborations', 'commissions', 'contact', 'faq', 'privacy', 'exhibitions', 'publications', 'journal', 'research', 'concepts', 'encyclopedia',
        'library', 'interviews', 'collaborators', 'students', 'topic', 'search', 'artwork', 'post', 'concept', 'research-project', 'service', 'collaborator',
        'student', 'student-work', 'guardian', 'booking', 'client-booking', 'cart', 'checkout', 'pay', 'payment-process'];
    public const CUSTOM_PREFIX = 'design:page:';
    /** Builtin sections that always stay visible (the page's records). */
    private const NEVER_HIDDEN = ['listing'];
    /** The homepage sections that exist in index.html, in their order there (the master plan's order since Phase 2). */
    public const BUILTIN = ['opening', 'publications', 'journal', 'collabworks', 'students', 'working', 'papers', 'stats', 'intro', 'vision', 'about', 'works', 'lab', 'consultancy', 'gallery', 'collab', 'commission', 'contact'];
    public const TYPES = ['builtin', 'text', 'image', 'video', 'feed', 'spacer', 'canvas'];
    public const FEEDS = ['artworks', 'artwork_category', 'artwork_series', 'artwork_categories', 'collaborators', 'students', 'journal', 'services', 'workshops', 'research', 'exhibitions', 'classes', 'teaching'];
    private const SURFACES = ['blank', 'color', 'own', 'texture', 'marble', 'ivory', 'parchment', 'dark', 'lapis'];
    private const FONTS = ['serif', 'sans', 'matra'];
    public const THEME_COLORS = ['bg', 'heading', 'text', 'muted', 'accent', 'button_bg', 'button_text', 'button_hover_bg', 'button_hover_text', 'border', 'link_hover',
        'nav_bg', 'nav_text', 'footer_bg', 'footer_text'];
    private const SECTION_COLORS = ['bg', 'heading', 'text', 'muted', 'accent', 'button_bg', 'button_text', 'button_hover_bg', 'button_hover_text', 'border', 'link_hover'];
    private const MAX_SECTIONS = 60;
    /** Free-layout sections: the widths each layout is drawn at (computer, tablet, phone); positions are % of the section. */
    public const REF = ['d' => 1200, 't' => 768, 'm' => 390];
    private const MAX_ELEMENTS = 80;
    private const EL_TYPES = ['text', 'image', 'video', 'slideshow', 'button', 'shape'];
    private const URL = 'https://api.anthropic.com/v1/messages';
    private const OPENAI_URL = 'https://api.openai.com/v1/responses';
    /** OpenAI settings (the 'ai' section of the server settings, shared with the AI Image Assistant). */
    private static array $oa = [];
    private static array $cfg = [];

    // ============================================================ clean ==
    /** A safe design: only known keys and values. Anything unknown is dropped. */
    public static function clean(mixed $d, string $page = 'home'): array
    {
        $d = is_array($d) ? $d : [];
        $builtin = self::builtinOf($page);
        $d = self::upgradeNames($d);
        $screens = self::screens($d['screens'] ?? []);
        self::$screens = array_column($screens, 'id');
        $out = ['v' => 2, 'theme' => self::theme($d['theme'] ?? []), 'lock_theme' => self::bool($d['lock_theme'] ?? false), 'sections' => [], 'palettes' => []];
        $seen = [];
        $builtinSeen = [];
        foreach (is_array($d['sections'] ?? null) ? array_values($d['sections']) : [] as $s) {
            if (count($out['sections']) >= self::MAX_SECTIONS) break;
            $s = self::section($s, $builtin);
            if ($s === null || isset($seen[$s['id']])) continue;
            if ($s['type'] === 'builtin') {
                if (isset($builtinSeen[$s['key']])) continue;
                $builtinSeen[$s['key']] = true;
            }
            $seen[$s['id']] = true;
            $out['sections'][] = $s;
        }
        foreach (is_array($d['palettes'] ?? null) ? array_slice(array_values($d['palettes']), 0, 12) : [] as $p) {
            if (!is_array($p)) continue;
            $cols = array_values(array_filter(array_map([self::class, 'color'], array_slice(is_array($p['colors'] ?? null) ? array_values($p['colors']) : [], 0, 16))));
            if ($cols) $out['palettes'][] = ['name' => self::str($p['name'] ?? '', 60) ?? 'Palette', 'colors' => $cols];
        }
        if ($screens) $out['screens'] = $screens;
        $out['items'] = self::items($d['items'] ?? [], $out['sections']);
        $out['edits'] = self::edits($d['edits'] ?? [], $out['sections'], $page);
        return $out;
    }

    /**
     * Designs saved before Phase 4 of the Design Studio upgrade counted a section's background among its <div>s, so
     * "div:nth-of-type(2)" meant the page's first one. It is no longer counted: those names go down by one (js/blocks.js too).
     */
    private static function upgradeNames(array $d): array
    {
        if (($d['v'] ?? 1) === 2 || !is_array($d['edits'] ?? null) || !is_array($d['sections'] ?? null)) return $d;
        $withBg = [];
        foreach ($d['sections'] as $s) {
            $b = is_array($s) && is_array($s['style'] ?? null) && is_array($s['style']['bg'] ?? null) ? $s['style']['bg'] : [];
            $g = is_array($b['gradient'] ?? null) ? $b['gradient'] : [];
            if (self::url($b['image'] ?? null) || self::url($b['image_mobile'] ?? null) || self::color($b['overlay'] ?? null)
                || (self::color($g['from'] ?? null) && self::color($g['to'] ?? null))) $withBg[(string) ($s['id'] ?? $s['key'] ?? '')] = true;
        }
        foreach ($d['edits'] as &$e) {
            if (!is_array($e) || !is_string($e['sel'] ?? null) || !is_string($e['sec'] ?? null) || !isset($withBg[$e['sec']])) continue;
            $e['sel'] = preg_replace_callback('/^(div(?:\.[a-z0-9_-]+)*):nth-of-type\((\d+)\)/i', fn($m) => (int) $m[2] > 1 ? $m[1] . ':nth-of-type(' . ((int) $m[2] - 1) . ')' : $m[0], $e['sel']);
        }
        return $d;
    }

    /** A design settings key ('design:home', 'design:artworks'…), or false. */
    public static function isKey(string $key): bool
    {
        if (isset(self::PAGES[$key])) return true;
        if (str_starts_with($key, self::CUSTOM_PREFIX)) {
            $slug = substr($key, strlen(self::CUSTOM_PREFIX));
            return Pages::validSlug($slug) && (bool) Db::value("SELECT 1 FROM site_pages WHERE slug = ? AND status <> 'deleted'", [$slug]);
        }
        return str_starts_with($key, 'design:') && in_array(substr($key, 7), self::SITE_PAGES, true);
    }

    /** The page a design key belongs to: home, artworks, gallery, studio, a public page's name, or page:<slug>. */
    public static function pageOf(string $key): string
    {
        if (isset(self::PAGES[$key])) return self::PAGES[$key];
        return str_starts_with($key, 'design:') ? substr($key, 7) : 'home';
    }

    /** The page's own sections. */
    public static function builtinOf(string $page): array
    {
        if ($page === 'home') return self::BUILTIN;
        if (isset(self::PAGE_BUILTIN[$page])) return self::PAGE_BUILTIN[$page];
        if (str_starts_with($page, 'page:')) return ['hero'];
        return ['hero', 'listing'];
    }

    /** A design's name for lists and the activity log. */
    public static function label(string $key): string
    {
        return match ($key) {
            self::KEY => 'Homepage design',
            'design:artworks' => 'Artwork page design',
            'design:gallery' => 'Gallery page design',
            'design:studio' => 'Chitrankan Studio page design',
            default => str_starts_with($key, self::CUSTOM_PREFIX) ? 'Design of the page “' . substr($key, strlen(self::CUSTOM_PREFIX)) . '”' : 'Design of the ' . substr($key, 7) . ' page',
        };
    }

    private static function section(mixed $s, array $builtin = self::BUILTIN): ?array
    {
        if (!is_array($s)) return null;
        $type = (string) ($s['type'] ?? '');
        if (!in_array($type, self::TYPES, true)) return null;
        if ($type === 'builtin') {
            $key = (string) ($s['key'] ?? $s['id'] ?? '');
            if (!in_array($key, $builtin, true)) return null;
            $id = $key;
        } else {
            $id = (string) ($s['id'] ?? '');
            if (!preg_match('/^[a-z][a-z0-9_-]{0,39}$/i', $id) || in_array($id, $builtin, true)) $id = 'c' . bin2hex(random_bytes(4));
        }
        $out = ['id' => $id, 'type' => $type];
        if ($type === 'builtin') $out['key'] = $key;
        if (($l = self::str($s['label'] ?? null, 80)) !== null) $out['label'] = $l;
        $out['hidden'] = self::bool($s['hidden'] ?? false) && !($type === 'builtin' && in_array($key, self::NEVER_HIDDEN, true) && $builtin !== self::BUILTIN);
        $out['locked'] = self::bool($s['locked'] ?? false);
        $content = is_array($s['content'] ?? null) ? $s['content'] : [];
        // A page heading's own wording may be replaced (plain text); every other builtin section keeps its wording.
        $out['content'] = $type === 'builtin' && $key === 'hero' && $builtin !== self::BUILTIN ? self::heroText($content) : self::content($type, $content);
        $out['style'] = self::style(is_array($s['style'] ?? null) ? $s['style'] : []);
        return $out;
    }

    // ------------------------------------------------- edits on the page --
    private const MAX_EDITS = 400;
    /** Style values an element edit may hold: [kind, min, max]. 't' (tablets) and 'm' (phones) hold their own values over 's'. */
    private const EDIT_STYLE = [
        'color' => ['color'], 'bg' => ['color'], 'border' => ['color'], 'font' => ['font'],
        'size' => ['num', 6, 240], 'weight' => ['weight'], 'italic' => ['bool'], 'upper' => ['bool'], 'underline' => ['bool'],
        'align' => ['pick', ['left', 'center', 'right', 'justify']], 'ls' => ['num', -0.1, 1], 'lh' => ['num', 0.7, 3],
        'dx' => ['num', -3000, 3000], 'dy' => ['num', -3000, 3000], 'w' => ['num', 10, 4000], 'h' => ['num', 10, 4000],
        'pad' => ['num', 0, 200], 'radius' => ['num', 0, 500], 'opacity' => ['num', 0, 100], 'hide' => ['bool'],
        // Design Studio upgrade Phase 3: locked in place (the studio will not move or resize it), and its layer when it may overlap others
        'lock' => ['bool'], 'fluid' => ['bool'], 'overlap' => ['bool'], 'z' => ['num', 0, 999],
        // Phase 4: margins, inner space, border, shadow, sizes, how a block arranges its content, and its own colours and fonts
        'mt' => ['num', -500, 500], 'mr' => ['num', -500, 500], 'mb' => ['num', -500, 500], 'ml' => ['num', -500, 500],
        'kb' => ['num', -4000, 4000], 'kr' => ['num', -4000, 4000],   // Phase 7: the space after a resized element, so what stands around it keeps its place
        'pt' => ['num', 0, 500], 'pr' => ['num', 0, 500], 'pb' => ['num', 0, 500], 'pl' => ['num', 0, 500],
        'bw' => ['num', 0, 60], 'bs' => ['pick', ['solid', 'dashed', 'dotted', 'double']], 'shadow' => ['shadow'],
        'wp' => ['num', 5, 100], 'minw' => ['num', 0, 4000], 'maxw' => ['num', 10, 4000], 'minh' => ['num', 0, 4000], 'maxh' => ['num', 10, 4000],
        'lay' => ['pick', ['flex', 'grid']], 'dir' => ['pick', ['row', 'column', 'row-reverse', 'column-reverse']], 'nowrap' => ['bool'],
        'jc' => ['pick', ['start', 'center', 'end', 'space-between', 'space-around', 'space-evenly']], 'ai' => ['pick', ['stretch', 'start', 'center', 'end', 'baseline']],
        'gap' => ['num', 0, 300], 'cols' => ['num', 1, 12], 'rows' => ['num', 1, 12], 'span' => ['num', 1, 12], 'self' => ['pick', ['left', 'center', 'right']],
        // one picture inside its frame: the part in view, its size in %, and how it fits
        'ppos' => ['pos'], 'pzoom' => ['num', 10, 600], 'pfit' => ['pick', ['cover', 'contain']],
        'hc' => ['color'], 'tc' => ['color'], 'hf' => ['font'], 'tf' => ['font'],
    ];
    /** What a whole section's box may hold (style.box). */
    private const SECTION_BOX = ['mt', 'mr', 'mb', 'ml', 'pl', 'pr', 'border', 'bw', 'bs', 'radius', 'shadow', 'opacity', 'overlap', 'z', 'dx', 'dy',
        'maxw', 'minh', 'maxh', 'lay', 'dir', 'nowrap', 'jc', 'ai', 'gap', 'cols', 'rows', 'fluid'];
    /** Shared by every device: the lock, the layer, and a block's colours and fonts for what is inside it. */
    private const EDIT_SHARED = ['fluid', 'lock', 'overlap', 'z', 'hc', 'tc', 'hf', 'tf'];
    /** What a section's box may hold for tablets (box_t) and phones (box_m) alone. */
    private const BOX_SHARED = ['fluid', 'overlap', 'z'];
    /** The screen ranges of the design being cleaned (their ids), besides computers, tablets and phones. */
    private static array $screens = [];

    /**
     * Changes made by clicking an element on the page (Edit Page Design): which element (a CSS selector inside one section,
     * made only of tag names, classes, '>' and :nth-of-type(n), so it can never break out of the style sheet), its look,
     * and for a single element outside the records its own wording or picture.
     */
    private static function edits(mixed $list, array $sections, string $page): array
    {
        if (!is_array($list)) return [];
        $ids = [];
        foreach ($sections as $sec) $ids[$sec['id']] = $sec['type'] === 'builtin' && $sec['key'] === 'listing' && $page !== 'home';
        $out = [];
        foreach (array_slice(array_values($list), 0, self::MAX_EDITS) as $e) {
            if (!is_array($e)) continue;
            $sec = (string) ($e['sec'] ?? '');
            $sel = is_string($e['sel'] ?? null) ? trim(preg_replace('/\s+/', ' ', $e['sel'])) : '';
            if (!array_key_exists($sec, $ids) || !self::selector($sel)) continue;
            $x = ['sec' => $sec, 'sel' => $sel];
            if (($l = self::str($e['label'] ?? null, 80)) !== null) $x['label'] = $l;
            $st = self::editStyle(is_array($e['s'] ?? null) ? $e['s'] : [], array_keys(self::EDIT_STYLE));
            if ($st) $x['s'] = $st;
            $deviceKeys = array_diff(array_keys(self::EDIT_STYLE), self::EDIT_SHARED);
            foreach (['t', 'm'] as $dev) if ($own = self::editStyle(is_array($e[$dev] ?? null) ? $e[$dev] : [], $deviceKeys)) $x[$dev] = $own;
            foreach (self::$screens as $id) if (is_array($e['x'][$id] ?? null) && ($own = self::editStyle($e['x'][$id], $deviceKeys))) $x['x'][$id] = $own;
            if ($b = self::bg(is_array($e['bg'] ?? null) ? $e['bg'] : [])) $x['bg'] = $b;   // the block's own background
            if (!$ids[$sec] && self::bool($e['one'] ?? false)) {   // the records' own wording and pictures are never replaced
                $x['one'] = true;
                if (($t = self::str($e['text'] ?? null, 2000, true)) !== null) $x['text'] = $t;
                if ($v = self::url($e['src'] ?? null)) $x['src'] = $v;
                if (($a = self::str($e['alt'] ?? null, 300)) !== null) $x['alt'] = $a;
            }
            if (count($x) <= 2 + (isset($x['label']) ? 1 : 0)) continue;   // nothing changed
            $out["$sec $sel"] = $x;   // one entry per element: the last one wins
        }
        return array_values($out);
    }

    /** tag, .class, '>', spaces and :nth-of-type(n) only. */
    public static function selector(string $s): bool
    {
        if ($s === '' || strlen($s) > 300 || !preg_match('/^[a-z0-9 .>_:()-]+$/i', $s)) return false;
        $rest = preg_replace('/:nth-of-type\(\d{1,3}\)/', '', $s);
        return !preg_match('/[:()]/', $rest) && !preg_match('/(^|[ >])-?\d/', $rest);
    }

    private static function editStyle(array $s, array $keys): array
    {
        $o = [];
        foreach ($keys as $k) {
            if (!array_key_exists($k, $s)) continue;
            $v = $s[$k]; $rule = self::EDIT_STYLE[$k];
            switch ($rule[0]) {
                case 'color': if ($c = self::color($v)) $o[$k] = $c; break;
                case 'font': if (self::font($v)) $o[$k] = $v; break;
                case 'bool': if (self::bool($v)) $o[$k] = true; elseif ($v === false && in_array($k, ['italic', 'upper', 'underline', 'hide', 'nowrap', 'fluid'], true)) $o[$k] = false; break;
                case 'pick': if (in_array($v, $rule[1], true)) $o[$k] = $v; break;
                case 'pos': if ($p = self::position($v)) $o[$k] = $p; break;
                case 'weight': if (is_numeric($v) && (int) $v >= 100 && (int) $v <= 900) $o[$k] = (int) (round($v / 100) * 100); break;
                case 'shadow': if ($h = self::shadow($v)) $o[$k] = $h; break;
                case 'num': if (is_numeric($v) && is_finite((float) $v)) $o[$k] = round(max($rule[1], min($rule[2], (float) $v)), 2); break;
            }
        }
        return $o;
    }

    private static function shadow(mixed $v): array
    {
        $o = [];
        if (!is_array($v)) return $o;
        foreach (['x' => [-200, 200], 'y' => [-200, 200], 'blur' => [0, 300], 'spread' => [-100, 100]] as $k => [$lo, $hi]) {
            if (isset($v[$k]) && is_numeric($v[$k])) $o[$k] = self::num($v[$k], $lo, $hi, 0);
        }
        if ($c = self::color($v['color'] ?? null)) $o['color'] = $c;
        if (self::bool($v['inset'] ?? false)) $o['inset'] = true;
        return $o;
    }

    // ------------------------------------------------- added content --
    private const MAX_ITEMS = 300;
    public const ITEM_TYPES = ['heading', 'text', 'image', 'gallery', 'slideshow', 'video', 'button', 'link', 'icon', 'shape', 'embed', 'box'];
    private const ICONS = ['brush', 'palette', 'frame', 'camera', 'pencil', 'book', 'leaf', 'flower', 'star', 'heart', 'sun', 'moon', 'eye', 'pin', 'phone', 'mail',
        'calendar', 'clock', 'check', 'arrow', 'quote', 'play', 'lotus', 'alpona', 'flourish'];
    private const SHAPES = ['rect', 'circle', 'pill', 'arch', 'triangle', 'diamond', 'hexagon', 'star', 'line'];
    private const RATIOS = ['16-9', '21-9', '4-3', '1-1', '4-5', '3-4', '9-16'];

    /**
     * Content added inside a section or block (Design Studio upgrade, Phase 4): plain text, checked addresses and numbers.
     * 'in' names the block it was added to, like an edit does; its look and place are ordinary edits of
     * "ds-item.it-<id>". Records are never changed: an item only stands beside them.
     */
    private static function items(mixed $list, array $sections): array
    {
        if (!is_array($list)) return [];
        $secs = array_flip(array_column($sections, 'id'));
        $out = [];
        foreach (array_slice(array_values($list), 0, self::MAX_ITEMS) as $it) {
            if (!is_array($it) || !in_array($it['type'] ?? '', self::ITEM_TYPES, true)) continue;
            $id = is_string($it['id'] ?? null) ? $it['id'] : '';
            $sec = is_string($it['sec'] ?? null) ? $it['sec'] : '';
            $in = is_string($it['in'] ?? null) ? trim(preg_replace('/\s+/', ' ', $it['in'])) : '';
            if (!preg_match('/^[a-z][a-z0-9]{3,15}$/', $id) || isset($out[$id]) || !isset($secs[$sec]) || ($in !== '' && !self::selector($in))) continue;
            $x = ['id' => $id, 'type' => $it['type'], 'sec' => $sec];
            if ($in !== '') $x['in'] = $in;
            if (($it['at'] ?? '') === 'start') $x['at'] = 'start';
            if (is_array($it['free'] ?? null)) $x['free'] = ['x' => self::num($it['free']['x'] ?? 10, -50, 150, 10), 'y' => self::num($it['free']['y'] ?? 10, -50, 150, 10)];
            if (($v = self::str($it['name'] ?? null, 60)) !== null) $x['name'] = $v;
            $out[$id] = $x + self::itemContent($it['type'], $it);
        }
        return array_values($out);
    }

    private static function itemContent(string $type, array $c): array
    {
        $o = [];
        $text = function (string $k, int $max, bool $multi = false) use (&$o, $c) { if (($v = self::str($c[$k] ?? null, $max, $multi)) !== null) $o[$k] = $v; };
        $flags = function (array $defaults) use (&$o, $c) { foreach ($defaults as $k => $def) $o[$k] = array_key_exists($k, $c) ? self::bool($c[$k]) : $def; };
        $href = function () use (&$o, $c) { if ($v = self::href($c['href'] ?? null)) { $o['href'] = $v; if (self::bool($c['new_tab'] ?? false)) $o['new_tab'] = true; } };
        $fit = function () use (&$o, $c) {
            $o['fit'] = self::pick($c['fit'] ?? '', ['cover', 'contain'], 'cover');
            if (in_array($c['ratio'] ?? '', self::RATIOS, true)) $o['ratio'] = $c['ratio'];
        };
        switch ($type) {
            case 'heading': $text('text', 500, true); $o['level'] = self::pick($c['level'] ?? '', ['h2', 'h3', 'h4'], 'h2'); break;
            case 'text': $text('text', 6000, true); break;
            case 'image':
                if ($v = self::url($c['src'] ?? null)) $o['src'] = $v;
                $text('alt', 300); $text('caption', 300); $fit(); $href();
                if ($v = self::position($c['pos'] ?? null)) $o['pos'] = $v;
                if ($v = self::zoom($c['zoom'] ?? null)) $o['zoom'] = $v;
                break;
            case 'gallery':
                $o['slides'] = self::slides($c['slides'] ?? null, 40);
                $o['cols'] = self::num($c['cols'] ?? 3, 1, 6, 3, true); $o['gap'] = self::num($c['gap'] ?? 12, 0, 80, 12, true); $fit();
                foreach (['cols_t', 'cols_m'] as $k) if (isset($c[$k]) && is_numeric($c[$k])) $o[$k] = self::num($c[$k], 1, 6, 2, true);
                break;
            case 'slideshow':
                $o['slides'] = self::slides($c['slides'] ?? null, 20);
                $o['interval'] = self::num($c['interval'] ?? 5, 2, 20, 5, true); self::change($o, $c);
                $flags(['autoplay' => true, 'arrows' => true, 'dots' => true]); $fit();
                break;
            case 'video':
                foreach (['src', 'poster'] as $k) if ($v = self::url($c[$k] ?? null)) $o[$k] = $v;
                $text('title', 200); $flags(['autoplay' => false, 'loop' => false, 'muted' => false, 'controls' => true]); $fit();
                break;
            case 'button': $text('label', 80); $o['style'] = self::pick($c['style'] ?? '', ['solid', 'ghost', 'gold'], 'solid'); $href(); break;
            case 'link': $text('label', 200); $href(); break;
            case 'icon':
                $o['icon'] = self::pick($c['icon'] ?? '', self::ICONS, 'brush'); $text('alt', 200); $href();
                if (isset($c['stroke']) && is_numeric($c['stroke'])) $o['stroke'] = self::num($c['stroke'], 0.5, 4, 1.4);
                break;
            case 'shape': $o['shape'] = self::pick($c['shape'] ?? '', self::SHAPES, 'rect'); if ($v = self::color($c['fill'] ?? null)) $o['fill'] = $v; $href(); break;
            case 'embed': if ($v = self::embed($c['src'] ?? null)) $o['src'] = $v; $text('alt', 200); if (in_array($c['ratio'] ?? '', self::RATIOS, true)) $o['ratio'] = $c['ratio']; break;
        }
        return $o;
    }

    /** Screen ranges the design adds (js/screens.js): each lies inside phones (to 700), tablets (701-1024) or computers. */
    private static function screens(mixed $list): array
    {
        $out = [];
        foreach (is_array($list) ? array_values($list) : [] as $x) {
            if (count($out) >= 8 || !is_array($x) || !is_string($x['id'] ?? null) || !preg_match('/^x[a-z0-9]{2,10}$/', $x['id']) || isset($out[$x['id']]) || !is_numeric($x['from'] ?? null)) continue;
            $from = self::num($x['from'], 1, 6000, 1, true);
            $end = $from <= 700 ? 700 : ($from <= 1024 ? 1024 : 9999);
            $to = is_numeric($x['to'] ?? null) ? self::num($x['to'], 1, $end, $end, true) : $end;
            if ($to < $from) continue;
            $o = ['id' => $x['id'], 'name' => self::str($x['name'] ?? null, 40) ?? 'Screen', 'from' => $from];
            if ($to < 9999) $o['to'] = $to;
            $out[$x['id']] = $o;
        }
        return array_values($out);
    }

    /** How a slideshow changes pictures (js/canvas.js CHANGES), and in how many seconds (none chosen = the style's own). */
    private static function change(array &$o, array $v): void
    {
        $o['transition'] = self::pick($v['transition'] ?? '', ['fade', 'through', 'blur', 'zoom', 'slide', 'slide_up', 'wipe', 'circle', 'none'], 'fade');
        if (isset($v['change']) && is_numeric($v['change'])) $o['change'] = self::num($v['change'], 0.1, 10, 0.9);
    }

    /** Pictures of a slideshow or gallery. */
    private static function slides(mixed $list, int $max): array
    {
        $o = [];
        foreach (is_array($list) ? array_slice(array_values($list), 0, $max) : [] as $sl) {
            if (!is_array($sl) || !($src = self::url($sl['src'] ?? null))) continue;
            $one = ['src' => $src];
            if (($v = self::str($sl['alt'] ?? null, 300)) !== null) $one['alt'] = $v;
            // this picture's own place and size in the frame (moved and resized by hand)
            if ($v = self::position($sl['pos'] ?? null)) $one['pos'] = $v;
            if ($v = self::zoom($sl['zoom'] ?? null)) $one['zoom'] = $v;
            if (in_array($sl['fit'] ?? '', ['cover', 'contain'], true)) $one['fit'] = $sl['fit'];
            $o[] = $one;
        }
        return $o;
    }

    /** Addresses that may be embedded: YouTube, Vimeo, Google Maps and Instagram only (the page draws them in a sealed frame). */
    public static function embed(mixed $v): ?string
    {
        $s = self::url($v);
        if ($s === null) return null;
        foreach (['#^https://(www\.)?(youtube\.com/watch\?v=|youtu\.be/|youtube\.com/shorts/)[\w-]{6,20}#', '#^https://www\.youtube(-nocookie)?\.com/embed/[\w-]{6,20}#',
            '#^https://(www\.)?vimeo\.com/\d{3,15}#', '#^https://player\.vimeo\.com/video/\d{3,15}#',
            '#^https://www\.google\.(com|co\.in)/maps/embed\?pb=[\w!.%:+-]+$#', '#^https://(www|maps)\.google\.(com|co\.in)/maps/.*@-?\d{1,3}\.\d+,-?\d{1,3}\.\d+#',
            '#^https://www\.instagram\.com/(p|reel)/[\w-]{5,20}#'] as $ok) if (preg_match($ok, $s)) return $s;
        return null;
    }

    // --------------------------------------------------- backgrounds --
    private const MAX_LAYERS = 8;
    private const MIXES = ['overlay', 'screen', 'multiply', 'soft-light', 'luminosity'];   // a slideshow over the main picture (js/blocks.js MIXES)
    private const BLENDS = ['normal', 'multiply', 'screen', 'overlay', 'soft-light', 'darken', 'lighten', 'color', 'luminosity'];
    private const TEXTURES = ['grain', 'paper', 'canvas', 'linen', 'lines', 'diagonal', 'grid', 'dots'];
    private const REPEATS = ['no-repeat', 'repeat', 'repeat-x', 'repeat-y'];

    /** The background of a section or a block: one main picture with gradient and overlay, and layers drawn on top of it. */
    private static function bg(array $bg): array
    {
        $b = [];
        foreach (['image', 'image_mobile'] as $k) if ($v = self::url($bg[$k] ?? null)) $b[$k] = $v;
        foreach (['pos', 'pos_mobile'] as $k) if ($v = self::position($bg[$k] ?? null)) $b[$k] = $v;
        self::picture($b, $bg);
        // the main picture and a slideshow over it: kept but not shown, seen through the slideshow or not, and how they mix
        foreach (['pic_on', 'through', 'own', 'shade'] as $k) if (is_bool($bg[$k] ?? null)) $b[$k] = $bg[$k];
        if (in_array($bg['mix'] ?? '', self::MIXES, true)) $b['mix'] = $bg['mix'];
        if ($v = self::color($bg['overlay'] ?? null)) $b['overlay'] = $v;
        if ($g = self::gradient($bg['gradient'] ?? null)) $b['gradient'] = $g;
        $layers = [];
        foreach (is_array($bg['layers'] ?? null) ? array_slice(array_values($bg['layers']), 0, self::MAX_LAYERS) : [] as $l) if (is_array($l) && ($x = self::layer($l))) $layers[] = $x;
        if ($layers) $b['layers'] = $layers;
        return $b;
    }

    /** How a background picture is fitted and corrected. */
    private static function picture(array &$b, array $bg): void
    {
        if (isset($bg['size'])) $b['size'] = self::pick($bg['size'], ['cover', 'contain', 'auto', 'custom'], 'cover');
        if (isset($bg['scale']) && is_numeric($bg['scale'])) $b['scale'] = self::num($bg['scale'], 5, 400, 100);
        if ($v = self::zoom($bg['zoom'] ?? null)) $b['zoom'] = $v;
        if (in_array($bg['repeat'] ?? '', self::REPEATS, true)) $b['repeat'] = $bg['repeat'];
        foreach (['blur' => [0, 30], 'brightness' => [20, 200], 'contrast' => [20, 200], 'saturate' => [0, 200], 'opacity' => [0, 100]] as $k => [$lo, $hi]) {
            if (isset($bg[$k]) && is_numeric($bg[$k])) $b[$k] = self::num($bg[$k], $lo, $hi, $lo);
        }
        if (self::bool($bg['fixed'] ?? false)) $b['fixed'] = true;
    }

    private static function gradient(mixed $g): ?array
    {
        if (!is_array($g) || !($from = self::color($g['from'] ?? null)) || !($to = self::color($g['to'] ?? null))) return null;
        $o = ['from' => $from, 'to' => $to, 'angle' => self::num($g['angle'] ?? 180, 0, 360, 180, true)];
        if ($m = self::color($g['mid'] ?? null)) $o['mid'] = $m;
        if (($g['kind'] ?? '') === 'radial') { $o['kind'] = 'radial'; if ($p = self::position($g['pos'] ?? null)) $o['pos'] = $p; }
        return $o;
    }

    /** One background layer. A layer that is not finished yet (no picture chosen) is kept, and drawn once it is. */
    private static function layer(array $l): ?array
    {
        $o = ['type' => (string) ($l['type'] ?? '')];
        switch ($o['type']) {
            case 'color': $o['color'] = self::color($l['color'] ?? null) ?? '#00000000'; break;
            case 'gradient': $g = self::gradient($l); if (!$g) return null; $o += $g; break;
            case 'texture':
                $o['texture'] = self::pick($l['texture'] ?? '', self::TEXTURES, 'grain');
                if ($c = self::color($l['color'] ?? null)) $o['color'] = $c;
                if (isset($l['scale']) && is_numeric($l['scale'])) $o['scale'] = self::num($l['scale'], 25, 400, 100);
                break;
            case 'image': case 'video':
                foreach ($o['type'] === 'video' ? ['src', 'poster'] : ['src'] as $k) if ($v = self::url($l[$k] ?? null)) $o[$k] = $v;
                self::picture($o, $l);
                break;
            case 'slideshow':
                $o['slides'] = self::slides($l['slides'] ?? null, 12);
                $o['interval'] = self::num($l['interval'] ?? 5, 2, 20, 5, true);
                self::change($o, $l);
                self::picture($o, $l);
                break;
            default: return null;
        }
        if (in_array($o['type'], ['image', 'video', 'slideshow'], true) && ($p = self::position($l['pos'] ?? null))) $o['pos'] = $p;
        if (isset($l['opacity']) && is_numeric($l['opacity'])) $o['opacity'] = self::num($l['opacity'], 0, 100, 100);
        if (in_array($l['blend'] ?? '', self::BLENDS, true) && $l['blend'] !== 'normal') $o['blend'] = $l['blend'];
        foreach (['hide', 'off_d', 'off_t', 'off_m'] as $k) if (self::bool($l[$k] ?? false)) $o[$k] = true;   // off_*: left out on computers, tablets or phones
        return $o;
    }

    /** Every picture and video address of a background. */
    private static function bgMedia(mixed $bg): array
    {
        $out = [];
        if (!is_array($bg)) return $out;
        foreach (['image', 'image_mobile'] as $k) if (!empty($bg[$k])) $out[] = $bg[$k];
        foreach ($bg['layers'] ?? [] as $l) $out = [...$out, ...self::contentMedia($l)];
        return $out;
    }
    private static function contentMedia(array $c): array
    {
        $out = [];
        foreach (['src', 'poster'] as $k) if (!empty($c[$k])) $out[] = $c[$k];
        foreach ($c['slides'] ?? [] as $sl) if (!empty($sl['src'])) $out[] = $sl['src'];
        return $out;
    }

    private static function heroText(array $c): array
    {
        $o = [];
        foreach (['eyebrow' => 120, 'title' => 300, 'text' => 1000] as $k => $max) if (($v = self::str($c[$k] ?? null, $max, $k === 'text')) !== null) $o[$k] = $v;
        // the background picture: how tall the heading is, whether the picture is cropped to fill it, which part stays in view
        foreach (['size' => ['normal', 'tall', 'full'], 'fit' => ['cover', 'whole'], 'focus' => ['top', 'center', 'bottom']] as $k => $ok) {
            if (isset($c[$k]) && in_array($c[$k], $ok, true)) $o[$k] = $c[$k];
        }
        return $o;
    }

    private static function content(string $type, array $c): array
    {
        $o = [];
        if ($type === 'builtin' || $type === 'spacer') return $o;
        if ($type === 'canvas') return self::canvas($c);
        foreach (['eyebrow' => 120, 'title' => 300, 'text' => 4000] as $k => $max) if (($v = self::str($c[$k] ?? null, $max, $k === 'text')) !== null) $o[$k] = $v;
        if (in_array($type, ['text', 'image', 'video'], true)) {
            $btns = [];
            foreach (is_array($c['buttons'] ?? null) ? array_slice(array_values($c['buttons']), 0, 4) : [] as $b) {
                if (!is_array($b)) continue;
                $label = self::str($b['label'] ?? null, 80);
                $href = self::href($b['href'] ?? null);
                if ($label === null || $href === null) continue;
                $btns[] = ['label' => $label, 'href' => $href, 'style' => self::pick($b['style'] ?? '', ['solid', 'ghost', 'gold'], 'solid')];
            }
            if ($btns) $o['buttons'] = $btns;
        }
        switch ($type) {
            case 'image':
                if ($v = self::url($c['src'] ?? null)) $o['src'] = $v;
                foreach (['alt' => 300, 'caption' => 300] as $k => $max) if (($v = self::str($c[$k] ?? null, $max)) !== null) $o[$k] = $v;
                $o['layout'] = self::pick($c['layout'] ?? '', ['full', 'wide', 'left', 'right'], 'left');
                break;
            case 'video':
                if ($v = self::url($c['src'] ?? null)) $o['src'] = $v;
                if ($v = self::url($c['poster'] ?? null)) $o['poster'] = $v;
                $o['autoplay'] = self::bool($c['autoplay'] ?? false);
                break;
            case 'feed':
                $o['source'] = self::pick($c['source'] ?? '', self::FEEDS, 'artworks');
                if (is_string($c['ref'] ?? null) && preg_match('/^[a-z0-9][a-z0-9-]{0,99}$/', $c['ref'])) $o['ref'] = $c['ref'];
                $o['limit'] = self::num($c['limit'] ?? 4, 1, 12, 4, true);
                $o['layout'] = self::pick($c['layout'] ?? '', ['grid', 'rail', 'list'], 'grid');
                if (($v = self::str($c['link_label'] ?? null, 80)) !== null) $o['link_label'] = $v;
                break;
        }
        if ($type === 'text') $o['size'] = self::pick($c['size'] ?? '', ['normal', 'large', 'display'], 'normal');
        return $o;
    }

    /** The section's own surface: an uploaded or built-in texture, and light or dark words on it (js/blocks.js). */
    private static function surf(array $f): array
    {
        $o = [];
        if ($v = self::url($f['src'] ?? null)) $o['src'] = $v;
        if (($f['fit'] ?? '') === 'cover') $o['fit'] = 'cover';
        if (in_array($f['texture'] ?? '', self::TEXTURES, true)) $o['texture'] = $f['texture'];
        if ($c = self::color($f['color'] ?? null)) $o['color'] = $c;
        foreach (['size' => [20, 2000], 'scale' => [25, 400], 'opacity' => [0, 100]] as $k => [$lo, $hi]) if (isset($f[$k]) && is_numeric($f[$k])) $o[$k] = self::num($f[$k], $lo, $hi, $lo);
        if (in_array($f['text'] ?? '', ['light', 'dark'], true)) $o['text'] = $f['text'];
        return $o;
    }

    private static function style(array $s): array
    {
        $o = [];
        if (in_array($s['surface'] ?? '', self::SURFACES, true)) $o['surface'] = $s['surface'];
        if ($x = self::surf(is_array($s['surf'] ?? null) ? $s['surf'] : [])) $o['surf'] = $x;
        $cols = self::colors($s['colors'] ?? [], self::SECTION_COLORS);
        if ($cols) $o['colors'] = $cols;
        if ($b = self::bg(is_array($s['bg'] ?? null) ? $s['bg'] : [])) $o['bg'] = $b;
        if ($x = self::editStyle(is_array($s['box'] ?? null) ? $s['box'] : [], self::SECTION_BOX)) $o['box'] = $x;
        foreach (['box_t', 'box_m'] as $k) if ($x = self::editStyle(is_array($s[$k] ?? null) ? $s[$k] : [], array_diff(self::SECTION_BOX, self::BOX_SHARED))) $o[$k] = $x;
        foreach (['pad_top', 'pad_bottom', 'pad_top_t', 'pad_bottom_t', 'pad_top_m', 'pad_bottom_m'] as $k) if (isset($s[$k]) && is_numeric($s[$k])) $o[$k] = self::num($s[$k], 0, 20, 0);
        foreach (['min_height', 'min_height_t', 'min_height_m'] as $k) if (isset($s[$k]) && is_numeric($s[$k])) $o[$k] = self::num($s[$k], 0, 100, 0, true);
        foreach (['align', 'align_t', 'align_m'] as $k) if (in_array($s[$k] ?? '', ['left', 'center', 'right'], true)) $o[$k] = $s[$k];
        if (in_array($s['width'] ?? '', ['narrow', 'normal', 'wide', 'full'], true)) $o['width'] = $s['width'];
        foreach (['hide_mobile', 'hide_tablet', 'hide_computer', 'hide_desktop'] as $k) if (self::bool($s[$k] ?? false)) $o[$k] = true;
        foreach (self::$screens as $id) {   // what an added screen range has of its own
            $v = is_array($s['x'][$id] ?? null) ? $s['x'][$id] : []; $x = [];
            foreach (['pad_top' => 20, 'pad_bottom' => 20, 'min_height' => 100] as $k => $hi) if (isset($v[$k]) && is_numeric($v[$k])) $x[$k] = self::num($v[$k], 0, $hi, 0);
            if (in_array($v['align'] ?? '', ['left', 'center', 'right'], true)) $x['align'] = $v['align'];
            if (is_bool($v['hide'] ?? null)) $x['hide'] = $v['hide'];
            if ($b = self::editStyle(is_array($v['box'] ?? null) ? $v['box'] : [], array_diff(self::SECTION_BOX, self::BOX_SHARED))) $x['box'] = $b;
            if ($x) $o['x'][$id] = $x;
        }
        foreach (['heading_font', 'body_font'] as $k) if (self::font($s[$k] ?? null)) $o[$k] = $s[$k];   // this section only
        return $o;
    }

    private static function theme(mixed $t): array
    {
        $t = is_array($t) ? $t : [];
        $o = ['colors' => self::colors($t['colors'] ?? [], self::THEME_COLORS)];
        foreach (['heading_font', 'body_font'] as $k) if (self::font($t[$k] ?? null)) $o[$k] = $t[$k];
        if (isset($t['scale']) && is_numeric($t['scale'])) $o['scale'] = self::num($t['scale'], 0.8, 1.3, 1);
        return $o;
    }

    private static function colors(mixed $c, array $keys): array
    {
        $o = [];
        if (!is_array($c)) return $o;
        foreach ($keys as $k) if ($v = self::color($c[$k] ?? null)) $o[$k] = $v;
        return $o;
    }

    /** #hex, rgb()/rgba(), hsl()/hsla() or transparent. */
    public static function color(mixed $v): ?string
    {
        if (!is_string($v)) return null;
        $v = strtolower(trim($v));
        $n = '\s*\d{1,3}(?:\.\d+)?';
        $a = '(?:\s*[,\/]\s*(?:0|1|0?\.\d+|\d{1,3}%))?';
        if ($v === 'transparent' || preg_match('/^#(?:[0-9a-f]{3,4}|[0-9a-f]{6}|[0-9a-f]{8})$/', $v)
            || preg_match("/^rgba?\\($n%?\\s*,$n%?\\s*,$n%?$a\\s*\\)$/", $v)
            || preg_match("/^hsla?\\($n(?:deg)?\\s*,$n%\\s*,$n%$a\\s*\\)$/", $v)) return $v;
        return null;
    }

    /** A picture or video address: https://…, /path or a relative path inside the site. Nothing that could break out of CSS or HTML. */
    public static function url(mixed $v): ?string
    {
        if (!is_string($v)) return null;
        $s = trim($v);
        if ($s === '' || strlen($s) > 1000 || preg_match('/[\s"\'()<>\\\\`{};]/', $s)) return null;
        if (preg_match('#^https://[a-z0-9.-]+(:\d+)?(/|$)#i', $s)) return $s;
        if (preg_match('#^/(?!/)#', $s) || preg_match('#^[a-z0-9_][a-z0-9_./%@~+=&?-]*$#i', $s) && !str_contains(strtok($s, '?') ?: '', ':') && !str_contains($s, '..')) return $s;
        return null;
    }

    /** A button link: like url(), plus mailto:, tel: and #anchors. */
    private static function href(mixed $v): ?string
    {
        if (!is_string($v)) return null;
        $s = trim($v);
        if (preg_match('/^(mailto:[^\s"\'<>()\\\\]{3,200}|tel:\+?[0-9 ()-]{3,30}|#[a-z0-9_-]{1,60})$/i', $s)) return $s;
        return self::url($s);
    }

    /** The size of a picture in its frame, in %; 100 (as the fit has it) is not kept. */
    private static function zoom(mixed $v): float|int|null
    {
        if (!is_numeric($v) || !is_finite((float) $v)) return null;
        $z = round(max(10, min(600, (float) $v)), 1);
        return $z == 100 ? null : ($z == (int) $z ? (int) $z : $z);
    }

    private static function position(mixed $v): ?string
    {
        if (!is_string($v)) return null;
        $v = strtolower(trim($v));
        if (in_array($v, ['center', 'top', 'bottom', 'left', 'right', 'top left', 'top right', 'bottom left', 'bottom right'], true)) return $v;
        return preg_match('/^(100|\d{1,2}(\.\d{1,2})?)% (100|\d{1,2}(\.\d{1,2})?)%$/', $v) ? $v : null;
    }

    private static function str(mixed $v, int $max, bool $multi = false): ?string
    {
        if ($v === null || !is_scalar($v) || is_bool($v)) return null;
        $s = (string) $v;
        $s = $multi ? preg_replace('/[^\P{C}\n]/u', '', str_replace("\r", '', $s)) : preg_replace('/\p{C}/u', ' ', $s);
        $s = trim(mb_substr((string) $s, 0, $max));
        return $s === '' ? null : $s;
    }

    private static function num(mixed $v, float $lo, float $hi, float $def, bool $int = false): float|int
    {
        $n = is_numeric($v) ? (float) $v : $def;
        $n = max($lo, min($hi, $n));
        return $int ? (int) round($n) : round($n, 2);
    }

    private static function pick(mixed $v, array $allowed, string $def): string
    {
        return in_array($v, $allowed, true) ? $v : $def;
    }

    private static function bool(mixed $v): bool
    {
        return $v === true || $v === 1 || $v === '1' || $v === 'true';
    }

    /** A font key: a built-in one or an uploaded family (cf-xxxxxxxx). */
    private static function font(mixed $v): bool
    {
        return in_array($v, self::FONTS, true) || Fonts::isFontKey($v);
    }

    // ------------------------------------------------- free layout --
    /**
     * A free-layout section: elements placed anywhere, each with a box per device in % of the section
     * ({x, y, w, h, z, hide}); the computer box is required, the tablet and phone ones optional
     * (tablet 'scale' = the computer layout scaled, phone 'stack' = one column in reading order).
     */
    private static function canvas(array $c): array
    {
        $o = ['width' => self::pick($c['width'] ?? '', ['contained', 'full'], 'contained'),
            'tablet' => self::pick($c['tablet'] ?? '', ['scale', 'free'], 'scale'),
            'mobile' => self::pick($c['mobile'] ?? '', ['stack', 'free'], 'stack'), 'h' => []];
        foreach (self::REF as $dev => $w) {
            $h = $c['h'][$dev] ?? null;
            if (is_numeric($h)) $o['h'][$dev] = self::num($h, 60, 6000, 600, true);
        }
        $o['h']['d'] ??= 600;
        $o['elements'] = [];
        $ids = [];
        $faces = null;
        foreach (is_array($c['elements'] ?? null) ? array_values($c['elements']) : [] as $e) {
            if (count($o['elements']) >= self::MAX_ELEMENTS) break;
            if (!is_array($e) || !in_array($e['type'] ?? '', self::EL_TYPES, true)) continue;
            $id = is_string($e['id'] ?? null) && preg_match('/^[a-z][a-z0-9_-]{0,23}$/i', $e['id']) && !isset($ids[$e['id']]) ? $e['id'] : 'e' . bin2hex(random_bytes(4));
            $ids[$id] = true;
            $x = ['id' => $id, 'type' => $e['type']];
            if (($n = self::str($e['name'] ?? null, 60)) !== null) $x['name'] = $n;
            $box = [];
            foreach (array_keys(self::REF) as $dev) {
                $b = $e['box'][$dev] ?? null;
                if (!is_array($b)) continue;
                $box[$dev] = ['x' => self::num($b['x'] ?? 0, -100, 200, 0), 'y' => self::num($b['y'] ?? 0, -100, 200, 0),
                    'w' => self::num($b['w'] ?? 20, 0.5, 300, 20), 'h' => self::num($b['h'] ?? 10, 0.2, 300, 10), 'z' => self::num($b['z'] ?? 1, 0, 999, 1, true)];
                if (self::bool($b['hide'] ?? false)) $box[$dev]['hide'] = true;
            }
            if (!isset($box['d'])) continue;
            $x['box'] = $box;
            if (isset($e['opacity']) && is_numeric($e['opacity']) && (float) $e['opacity'] < 100) $x['opacity'] = self::num($e['opacity'], 0, 100, 100, true);
            if (self::bool($e['locked'] ?? false)) $x['locked'] = true;   // cannot be moved or resized in the editor
            switch ($e['type']) {
                case 'text':
                    if (($t = self::str($e['text'] ?? null, 4000, true)) === null) continue 2;
                    $x['text'] = $t;
                    $x['tag'] = self::pick($e['tag'] ?? '', ['p', 'h1', 'h2', 'h3', 'h4'], 'p');
                    if (self::font($e['font'] ?? null)) $x['font'] = $e['font'];
                    $italic = self::bool($e['italic'] ?? false);
                    if (isset($e['weight']) && is_numeric($e['weight'])) {
                        $w = max(100, min(900, (int) round((float) $e['weight'] / 100) * 100));
                        if (isset($x['font'])) {
                            $faces ??= self::faces();
                            if ($italic && ($faces[$x['font']]['italic'] ?? null) === []) $italic = false;
                            $w = Fonts::realWeight($faces, $x['font'], $italic ? 'italic' : 'normal', $w) ?? $w;
                        }
                        $x['weight'] = $w;
                    }
                    if ($italic) $x['italic'] = true;
                    if (self::bool($e['underline'] ?? false)) $x['underline'] = true;
                    self::sizes($x, $e['size'] ?? null, 6, 400);
                    foreach (['color', 'bg'] as $k) if ($v = self::color($e[$k] ?? null)) $x[$k] = $v;
                    $x['align'] = self::pick($e['align'] ?? '', ['left', 'center', 'right', 'justify'], 'left');
                    $x['valign'] = self::pick($e['valign'] ?? '', ['top', 'middle', 'bottom'], 'top');
                    if (isset($e['line']) && is_numeric($e['line'])) $x['line'] = self::num($e['line'], 0.8, 3, 1.3);
                    if (isset($e['spacing']) && is_numeric($e['spacing'])) $x['spacing'] = self::num($e['spacing'], -0.1, 1, 0);
                    if (in_array($e['transform'] ?? '', ['none', 'upper', 'lower', 'title'], true)) $x['transform'] = $e['transform'];
                    if (isset($e['pad']) && is_numeric($e['pad'])) $x['pad'] = self::num($e['pad'], 0, 80, 0, true);
                    break;
                case 'image':
                    if ($v = self::url($e['src'] ?? null)) $x['src'] = $v;
                    if (($v = self::str($e['alt'] ?? null, 300)) !== null) $x['alt'] = $v;
                    $x['fit'] = self::pick($e['fit'] ?? '', ['cover', 'contain', 'fill'], 'cover');
                    if ($v = self::position($e['pos'] ?? null)) $x['pos'] = $v;
                    if (isset($e['radius']) && is_numeric($e['radius'])) $x['radius'] = self::num($e['radius'], 0, 50, 0, true);
                    if ($v = self::href($e['href'] ?? null)) { $x['href'] = $v; if (self::bool($e['new_tab'] ?? false)) $x['new_tab'] = true; }
                    break;
                case 'video':
                    if ($v = self::url($e['src'] ?? null)) $x['src'] = $v;
                    if ($v = self::url($e['poster'] ?? null)) $x['poster'] = $v;
                    foreach (['autoplay', 'loop', 'muted', 'controls'] as $k) $x[$k] = self::bool($e[$k] ?? ($k === 'controls'));
                    if ($x['autoplay']) $x['muted'] = true;   // browsers only start a video by themselves without sound
                    if (!$x['autoplay'] && !$x['controls']) $x['controls'] = true;   // a video must be playable
                    $x['fit'] = self::pick($e['fit'] ?? '', ['cover', 'contain'], 'cover');
                    if (($v = self::str($e['title'] ?? null, 200)) !== null) $x['title'] = $v;
                    break;
                case 'slideshow':
                    $x['slides'] = self::slides($e['slides'] ?? null, 12);
                    $x['interval'] = self::num($e['interval'] ?? 5, 2, 20, 5, true);
                    self::change($x, $e);
                    $x['fit'] = self::pick($e['fit'] ?? '', ['cover', 'contain'], 'cover');
                    foreach (['autoplay' => true, 'arrows' => true, 'dots' => true] as $k => $def) $x[$k] = array_key_exists($k, $e) ? self::bool($e[$k]) : $def;
                    if (isset($e['radius']) && is_numeric($e['radius'])) $x['radius'] = self::num($e['radius'], 0, 50, 0, true);
                    break;
                case 'button':
                    $label = self::str($e['label'] ?? null, 80);
                    $href = self::href($e['href'] ?? null);
                    if ($label === null) continue 2;
                    $x['label'] = $label;
                    if ($href !== null) $x['href'] = $href;
                    $x['style'] = self::pick($e['style'] ?? '', ['solid', 'ghost', 'gold'], 'solid');
                    if (self::bool($e['new_tab'] ?? false)) $x['new_tab'] = true;
                    self::sizes($x, $e['size'] ?? null, 8, 60);
                    if (self::font($e['font'] ?? null)) $x['font'] = $e['font'];
                    break;
                case 'shape':
                    foreach (['fill', 'border'] as $k) if ($v = self::color($e[$k] ?? null)) $x[$k] = $v;
                    if (isset($e['border_w']) && is_numeric($e['border_w'])) $x['border_w'] = self::num($e['border_w'], 0, 40, 0, true);
                    if (isset($e['radius']) && is_numeric($e['radius'])) $x['radius'] = self::num($e['radius'], 0, 50, 0, true);
                    if ($v = self::href($e['href'] ?? null)) { $x['href'] = $v; if (self::bool($e['new_tab'] ?? false)) $x['new_tab'] = true; }
                    break;
            }
            $o['elements'][] = $x;
        }
        return $o;
    }

    /** Text sizes per device, in px at that device's layout width. */
    private static function sizes(array &$x, mixed $s, int $lo, int $hi): void
    {
        if (!is_array($s)) return;
        $o = [];
        foreach (array_keys(self::REF) as $dev) if (isset($s[$dev]) && is_numeric($s[$dev])) $o[$dev] = self::num($s[$dev], $lo, $hi, 16);
        if ($o) $x['size'] = $o;
    }

    private static ?array $facesCache = null;
    private static function faces(): array
    {
        return self::$facesCache ??= Fonts::availableFaces();
    }

    /** Every picture and video address used by a design. */
    public static function mediaOf(array $d): array
    {
        $out = [];
        foreach ($d['sections'] ?? [] as $s) {
            $out = [...$out, ...self::bgMedia($s['style']['bg'] ?? null), ...self::contentMedia($s['style']['surf'] ?? [])];
            foreach (['src', 'poster'] as $k) if (!empty($s['content'][$k])) $out[] = $s['content'][$k];
            foreach ($s['content']['elements'] ?? [] as $e) {
                foreach (['src', 'poster'] as $k) if (!empty($e[$k])) $out[] = $e[$k];
                foreach ($e['slides'] ?? [] as $sl) if (!empty($sl['src'])) $out[] = $sl['src'];
            }
        }
        foreach ($d['edits'] ?? [] as $e) { if (!empty($e['src'])) $out[] = $e['src']; $out = [...$out, ...self::bgMedia($e['bg'] ?? null)]; }
        foreach ($d['items'] ?? [] as $it) $out = [...$out, ...self::contentMedia($it)];
        $out = array_values(array_unique($out));
        sort($out);
        return $out;
    }

    /** JSON with object keys sorted, to compare two values whatever order their keys are in. */
    private static function canon(mixed $v): string
    {
        $sort = function ($x) use (&$sort) {
            if (!is_array($x)) return $x;
            if (!array_is_list($x)) ksort($x);
            return array_map($sort, $x);
        };
        return json_encode($sort($v), JSON_UNESCAPED_UNICODE);
    }

    // ================================================ staff permission ==
    /**
     * A draft by an employee or collaborator: locked sections (and a locked theme) stay exactly as published;
     * pictures and videos only change with "design.media".
     */
    public static function staffCheck(mixed $live, array $data, string $page = 'home'): void
    {
        $live = self::clean($live, $page);
        $data = self::clean($data, $page);   // the same shape and key order on both sides (MySQL reorders JSON keys)
        $byId = [];
        foreach ($data['sections'] as $s) $byId[$s['id']] = $s;
        $liveIds = [];
        foreach ($live['sections'] as $s) {
            $liveIds[$s['id']] = $s;
            if (!$s['locked']) continue;
            $mine = $byId[$s['id']] ?? null;
            $name = $s['label'] ?? ($s['type'] === 'builtin' ? $s['key'] : 'a section');
            if ($mine === null) throw new HttpError(403, "“{$name}” is locked by the administrator and cannot be removed", '42501');
            if (self::canon($mine) !== self::canon($s)) throw new HttpError(403, "“{$name}” is locked by the administrator and cannot be changed", '42501');
        }
        // what was changed on the page and what was added inside the section
        $editsOf = function (array $d, string $id) { return array_values(array_filter([...$d['edits'], ...$d['items']], fn($e) => $e['sec'] === $id)); };
        foreach ($live['sections'] as $s) {
            if ($s['locked'] && self::canon($editsOf($data, $s['id'])) !== self::canon($editsOf($live, $s['id']))) {
                $name = $s['label'] ?? ($s['type'] === 'builtin' ? $s['key'] : 'a section');
                throw new HttpError(403, "“{$name}” is locked by the administrator and cannot be changed", '42501');
            }
        }
        foreach ($data['sections'] as $s) {
            if ($s['locked'] && !($liveIds[$s['id']]['locked'] ?? false)) throw new HttpError(403, 'Only the administrator can lock sections', '42501');
        }
        if ($data['lock_theme'] !== $live['lock_theme']) throw new HttpError(403, 'Only the administrator can lock or unlock the colours and fonts', '42501');
        if ($live['lock_theme'] && (self::canon($data['theme']) !== self::canon($live['theme']) || self::canon($data['palettes']) !== self::canon($live['palettes']))) {
            throw new HttpError(403, 'The colours and fonts are locked by the administrator', '42501');
        }
        if (!Ctx::can('design.media') && self::mediaOf($data) !== self::mediaOf($live)) {
            throw new HttpError(403, 'You do not have permission to change pictures and videos in this page design', '42501');
        }
    }

    // ============================================================ route ==
    public static function route(array $cfg): never
    {
        self::$cfg = is_array($cfg['anthropic'] ?? null) ? $cfg['anthropic'] : [];
        self::$oa = is_array($cfg['ai'] ?? null) ? $cfg['ai'] : [];
        Ctx::requireUser();
        if (!Ctx::isStaff()) throw new HttpError(403, 'Only CRDC staff can use the Homepage Design Studio', '42501');
        $b = Http::json();
        Http::send(match ((string) ($b['action'] ?? '')) {
            'status' => self::status(),
            'ai' => self::ai($b),
            'ai_result' => self::aiResult((string) ($b['job_id'] ?? ''), (string) ($b['status'] ?? '')),
            'limit' => self::setLimit($b['limit'] ?? null),
            default => throw new HttpError(400, 'Unknown action'),
        });
    }

    private static function allowed(): bool
    {
        return Ctx::isAdmin() || (Ctx::can('design.ai') && Ctx::can('design.edit'));
    }

    /** Which AI writes designs: 'anthropic' (Claude), 'openai' (GPT) or null when no key is set. */
    private static function provider(): ?string
    {
        $claude = trim((string) (self::$cfg['api_key'] ?? '')) !== '';
        $gpt = trim((string) (self::$oa['api_key'] ?? '')) !== '';
        if ($gpt && (!$claude || (self::$cfg['provider'] ?? '') === 'openai')) return 'openai';
        return $claude ? 'anthropic' : null;
    }

    private static function configured(): bool
    {
        return self::provider() !== null;
    }

    private static function model(): string
    {
        if (self::provider() === 'openai') {
            $m = trim((string) (self::$oa['text_model'] ?? ''));
            return preg_match('/^(gpt|o)[a-z0-9.-]{1,60}$/', $m) ? $m : 'gpt-6.3-astra';
        }
        $m = trim((string) (self::$cfg['model'] ?? ''));
        return preg_match('/^claude-[a-z0-9.-]{1,60}$/', $m) ? $m : 'claude-opus-5-5';
    }

    private static function limit(): int
    {
        $set = Db::value("SELECT value FROM counters WHERE name = 'ai:design_monthly_limit'");
        if ($set !== null && $set !== false) return (int) $set;
        return max(0, (int) (self::$cfg['monthly_limit'] ?? 100));
    }

    private static function used(): int
    {
        $start = (new \DateTimeImmutable('first day of this month 00:00', new \DateTimeZone('Asia/Kolkata')))->setTimezone(new \DateTimeZone('UTC'))->format('Y-m-d H:i:s');
        return (int) Db::value("SELECT COUNT(*) FROM ai_jobs WHERE kind = 'design' AND created_at >= ? AND status <> 'error'", [$start]);
    }

    private static function status(): array
    {
        return ['configured' => self::configured(), 'allowed' => self::allowed(), 'admin' => Ctx::isAdmin(), 'provider' => self::provider(),
            'model' => self::configured() ? self::model() : null, 'used' => self::used(), 'limit' => self::limit()];
    }

    private static function setLimit(mixed $v): array
    {
        if (!Ctx::isAdmin()) throw new HttpError(403, 'Only the administrator can change the AI limit', '42501');
        if (!is_numeric($v) || (int) $v < 0 || (int) $v > 100000) throw new HttpError(400, 'Enter a number of requests per month (0 turns the AI design assistant off)', 'P0001');
        $old = self::limit();
        Db::run("INSERT INTO counters (name, value) VALUES ('ai:design_monthly_limit', ?) ON DUPLICATE KEY UPDATE value = VALUES(value)", [(int) $v]);
        Activity::log(['action' => 'design.ai_limit', 'section' => 'design', 'entity' => 'settings', 'entity_id' => 'design-ai', 'old' => ['monthly_limit' => $old], 'new' => ['monthly_limit' => (int) $v]]);
        return self::status();
    }

    private static function aiResult(string $id, string $status): array
    {
        if (!in_array($status, ['applied', 'discarded'], true)) throw new HttpError(400, 'Applied or discarded?');
        $j = Db::isUuid($id) ? Db::one("SELECT * FROM ai_jobs WHERE id = ? AND kind = 'design'", [$id]) : null;
        if (!$j) throw new HttpError(404, 'AI request not found');
        if ($j['user_id'] !== Ctx::uid() && !Ctx::isAdmin()) throw new HttpError(403, 'This is another person’s AI request', '42501');
        if ($j['status'] === 'ok') Db::run('UPDATE ai_jobs SET status = ? WHERE id = ?', [$status, $id]);
        Activity::log(['action' => 'design.ai_' . $status, 'section' => 'design', 'entity' => 'ai_jobs', 'entity_id' => $id, 'detail' => ['prompt' => mb_substr((string) $j['prompt'], 0, 300)]]);
        return ['ok' => true];
    }

    // --------------------------------------------------- AI assistant --
    private static function ai(array $b): array
    {
        if (!self::allowed()) throw new HttpError(403, 'You do not have permission to use the AI design assistant. Ask the administrator for "AI design assistant" in Homepage Design Studio.', '42501');
        if (!self::configured()) throw new HttpError(503, 'The AI design assistant is not set up yet. The administrator needs to add a Claude or OpenAI API key to the server settings.', 'AI_NOT_CONFIGURED');
        $prompt = trim((string) ($b['prompt'] ?? ''));
        if (mb_strlen($prompt) < 3) throw new HttpError(400, 'Describe the design you want', 'P0001');
        if (mb_strlen($prompt) > 2000) throw new HttpError(400, 'The request is too long (2,000 characters at most)', 'P0001');
        $current = self::clean($b['design'] ?? []);
        if (!$current['sections']) $current['sections'] = array_map(fn($k) => self::section(['type' => 'builtin', 'key' => $k]), self::BUILTIN);

        $jobId = Db::uuid();
        $model = self::model();
        $provider = (string) self::provider();
        Db::tx(function () use ($jobId, $model, $prompt, $provider) {
            Db::run("INSERT IGNORE INTO counters (name, value) VALUES ('ai:lock', 0)");
            Db::run("SELECT value FROM counters WHERE name = 'ai:lock' FOR UPDATE");
            $limit = self::limit();
            if (self::used() >= $limit) throw new HttpError(429, "The monthly limit of AI design requests ($limit) has been reached. The administrator can raise it.", 'AI_LIMIT');
            Db::run("INSERT INTO ai_jobs (id, user_id, kind, provider, model, prompt, status) VALUES (?,?,'design',?,?,?,'ok')", [$jobId, Ctx::uid(), $provider, $model, $prompt]);
        });
        $t0 = microtime(true);
        try {
            [$summary, $proposal] = $provider === 'openai' ? self::callOpenAi($model, $prompt, $current) : self::callClaude($model, $prompt, $current);
        } catch (HttpError $e) {
            Db::run("UPDATE ai_jobs SET status = 'error', error = ?, seconds = ? WHERE id = ?", [mb_substr($e->getMessage(), 0, 500), round(microtime(true) - $t0, 1), $jobId]);
            Activity::log(['action' => 'design.ai', 'section' => 'design', 'entity' => 'ai_jobs', 'entity_id' => $jobId, 'outcome' => 'failed', 'detail' => ['prompt' => mb_substr($prompt, 0, 300), 'error' => $e->getMessage()]]);
            throw $e;
        }
        $design = self::keepWhatAiMayNotChange($current, self::clean($proposal));
        $design = self::clean([...$design, "screens" => $current["screens"] ?? [], "edits" => $current["edits"] ?? [], "items" => $current["items"] ?? []]);   // edits made on the page and added content stay as they are
        Db::run('UPDATE ai_jobs SET seconds = ? WHERE id = ?', [round(microtime(true) - $t0, 1), $jobId]);
        Activity::log(['action' => 'design.ai', 'section' => 'design', 'entity' => 'ai_jobs', 'entity_id' => $jobId, 'detail' => ['prompt' => mb_substr($prompt, 0, 300), 'model' => $model, 'provider' => $provider]]);
        return ['job_id' => $jobId, 'summary' => $summary, 'design' => $design, 'model' => $model, 'used' => self::used(), 'limit' => self::limit()];
    }

    /**
     * The AI proposes; these rules always hold: the homepage's own sections are never deleted (only moved or hidden),
     * pictures and videos are never invented (only addresses already in the design), locked sections and a locked
     * theme stay exactly as they are, and lock settings are the administrator's.
     */
    private static function keepWhatAiMayNotChange(array $current, array $p): array
    {
        $known = array_flip(self::mediaOf($current));
        $cur = [];
        foreach ($current['sections'] as $s) $cur[$s['id']] = $s;
        $out = [];
        $have = [];
        foreach ($p['sections'] as $s) {
            if (isset($cur[$s['id']]) && $cur[$s['id']]['locked']) $s = $cur[$s['id']];
            elseif (!isset($cur[$s['id']]) && $s['type'] === 'builtin' && isset($have[$s['id']])) continue;
            else {
                $s['locked'] = false;
                foreach (['image', 'image_mobile'] as $k) if (isset($s['style']['bg'][$k]) && !isset($known[$s['style']['bg'][$k]])) unset($s['style']['bg'][$k]);
                if (isset($s['style']['surf']['src']) && !isset($known[$s['style']['surf']['src']])) unset($s['style']['surf']['src']);
                foreach (['src', 'poster'] as $k) if (isset($s['content'][$k]) && !isset($known[$s['content'][$k]])) unset($s['content'][$k]);
                // A free-layout section is arranged by hand: the assistant may move, hide or restyle it, never change what is in it.
                if ($s['type'] === 'canvas') $s['content'] = isset($cur[$s['id']]) ? $cur[$s['id']]['content'] : self::canvas([]);
                // Background layers and the section's box (margins, border, shadow, arrangement) are set by hand: kept as they are.
                unset($s['style']['bg']['layers']);
                foreach (['box', 'box_t', 'box_m', 'x'] as $k) { unset($s['style'][$k]); if (isset($cur[$s['id']]['style'][$k])) $s['style'][$k] = $cur[$s['id']]['style'][$k]; }
                if (isset($cur[$s['id']]['style']['bg']['layers'])) $s['style']['bg']['layers'] = $cur[$s['id']]['style']['bg']['layers'];
                if (isset($s['style']['bg']) && !$s['style']['bg']) unset($s['style']['bg']);
            }
            $have[$s['id']] = true;
            $out[] = $s;
        }
        foreach ($current['sections'] as $s) if (!isset($have[$s['id']]) && ($s['type'] === 'builtin' || $s['locked'])) $out[] = $s['type'] === 'builtin' && !$s['locked'] ? ['hidden' => true] + $s : $s;
        // Locked sections keep their place.
        $p['sections'] = $out;
        $p['lock_theme'] = $current['lock_theme'];
        if ($current['lock_theme']) { $p['theme'] = $current['theme']; $p['palettes'] = $current['palettes']; }
        elseif (!$p['palettes']) $p['palettes'] = $current['palettes'];
        return $p;
    }

    private const SYSTEM = <<<'TXT'
You are the design assistant of the CRDC website's Homepage Design Studio. CRDC is an artist-founded institution in West Bengal, India, for visual art, material research, conservation and education (founder: artist and researcher Souvik Saha). Its house style is quiet, museum-like and editorial: serif headings (Cormorant Garamond), a clean sans-serif body (Hanken Grotesk), generous space, natural materials (marble, pigment, paper), deep blues and antique gold on warm ivory.

You receive the current homepage design as JSON and a request from a staff member. Reply with a revised design that fulfils the request, plus a short summary for the staff member. Your design is only a PROPOSAL: a person previews it and decides; the administrator approves before anything is published.

The design format:
{"theme": {"colors": {...}, "heading_font": "serif|sans|matra", "body_font": "serif|sans|matra", "scale": 0.8-1.3},
 "palettes": [{"name": "...", "colors": ["#hex", ...]}],
 "sections": [ ...in page order... ]}
Theme colour keys (all optional): bg, heading, text, muted, accent, button_bg, button_text, button_hover_bg, button_hover_text, border, link_hover, nav_bg, nav_text, footer_bg, footer_text. Colours are "#rrggbb", "#rrggbbaa", "rgba(r,g,b,a)" or "hsl(h,s%,l%)".
A section: {"id", "type", "key" (builtin only), "label", "hidden": bool, "content": {...}, "style": {...}}
 - type "builtin": one of the homepage's own sections; key and id are the same and must never change: opening (hero with slideshow), intro (the institution, pillars), vision (founding vision quote), about (about + philosophy), works (featured artworks rail), lab (research laboratory), consultancy (consultancy services), journal (Daily Journal), gallery, collab (collaborations and our collaborators), commission (commissioned artworks), publications, contact (contact form). Their wording is edited elsewhere; you may reorder, hide/show and restyle them. Never remove them: hide instead.
 - type "text": content {eyebrow, title, text, size: normal|large|display, buttons: [{label, href, style: solid|ghost|gold}]}
 - type "image": content {src, alt, caption, eyebrow, title, text, layout: full|wide|left|right, buttons}
 - type "video": content {src, poster, eyebrow, title, text, autoplay: bool, buttons}
 - type "feed": live content from the website. content {source, ref, limit 1-12, layout: grid|rail|list, eyebrow, title, text, link_label}. source is one of: artworks (featured artworks), artwork_category (ref = category slug), artwork_series (ref = series slug), artwork_categories (all categories), collaborators (featured collaborator stories), students (Student Collaboration work), journal (Daily Journal), services (consultancy services), workshops (courses and workshops), research (research projects), exhibitions (exhibitions and events).
 - type "spacer": empty space; use style.min_height.
 - type "canvas": a free-layout section arranged by hand in the studio. Keep its content exactly as it is; you may move, hide or restyle the section itself. Do not create new ones.
 - New sections need a new unique id: a letter followed by letters, digits, - or _ (e.g. "ai-intro-2").
Section style (all optional): {"surface": blank|color (any colour, in colors.bg)|marble|ivory|parchment|dark|lapis, "colors": {bg, heading, text, muted, accent, button_bg, button_text, button_hover_bg, button_hover_text, border, link_hover}, "bg": {image, image_mobile, pos, pos_mobile, size: cover|contain|auto, blur 0-30, brightness 20-200, contrast 20-200, saturate 0-200, opacity 0-100, overlay: colour, gradient: {from, to, angle}, fixed: bool; in the opening the picture lies under the slideshow: through: bool (seen through the slideshow, default true), mix: overlay (default)|screen|multiply|soft-light|luminosity}, "pad_top"/"pad_bottom"/"pad_top_m"/"pad_bottom_m": rem 0-20 (the _m values are for phones), "min_height": vh 0-100, "align": left|center|right, "width": narrow|normal|wide|full, "hide_mobile": bool, "hide_desktop": bool}
   A section may also have "bg.layers" and "box", and the design may have "edits" and "items": they are set by hand in the studio and are always kept, so leave them out of your answer.

Rules:
- Keep every section id that you keep unchanged. Keep sections marked "locked": true exactly as they are and where they are.
- Never invent picture or video addresses. Use only addresses already in the design; for new pictures, say in the summary which section needs one so the person can upload it.
- Plain text only: no HTML, Markdown or emoji in any text. Do not invent facts, names, dates, prices or claims about CRDC; new headings and short texts must stay general, and the summary should say that the person should check them.
- Good contrast: text and buttons must stay readable on their backgrounds (aim for WCAG AA).
- Design for desktop and phones: use pad_*_m and image_mobile where they help.
- Return the whole design (every section you keep, in order), not only the changes.

Answer with JSON: {"summary": "2-6 short sentences for the staff member: what you changed and why, and anything they need to do", "design_json": "the complete design as a JSON string"}.
TXT;

    private const SCHEMA = [
        'type' => 'object', 'additionalProperties' => false, 'required' => ['summary', 'design_json'],
        'properties' => ['summary' => ['type' => 'string'], 'design_json' => ['type' => 'string']],
    ];

    private static function userMessage(array $current, string $prompt): string
    {
        return "Current homepage design:\n" . json_encode($current, JSON_UNESCAPED_UNICODE | JSON_UNESCAPED_SLASHES)
            . "\n\nRequest from " . (Ctx::isAdmin() ? 'the administrator' : 'a staff member') . ":\n" . $prompt;
    }

    /** Read the {"summary", "design_json"} answer. Returns [summary, design array]. */
    private static function readAnswer(string $text): array
    {
        $j = json_decode($text, true);
        $design = is_array($j) && is_string($j['design_json'] ?? null) ? json_decode($j['design_json'], true) : null;
        if (!is_array($design) || !is_array($design['sections'] ?? null)) throw new HttpError(502, 'The AI answer could not be read. Please try again.', 'AI_FAILED');
        $summary = self::str($j['summary'] ?? '', 2000, true) ?? 'Here is a proposed design.';
        return [$summary, $design];
    }

    /** Ask OpenAI GPT (Responses API, structured output) for a design. Returns [summary, design array]. */
    private static function callOpenAi(string $model, string $prompt, array $current): array
    {
        $body = [
            'model' => $model,
            'max_output_tokens' => 16000,
            'store' => false,
            'input' => [['role' => 'system', 'content' => self::SYSTEM], ['role' => 'user', 'content' => self::userMessage($current, $prompt)]],
            'text' => ['format' => ['type' => 'json_schema', 'name' => 'homepage_design', 'strict' => true, 'schema' => self::SCHEMA]],
        ];
        $effort = (string) (self::$oa['text_effort'] ?? '');
        if (in_array($effort, ['minimal', 'low', 'medium', 'high'], true)) $body['reasoning'] = ['effort' => $effort];
        $headers = ['Authorization: Bearer ' . trim((string) self::$oa['api_key']), 'Content-Type: application/json'];
        @set_time_limit(240);
        $res = Net::request('POST', (string) (self::$oa['text_base_url'] ?? self::OPENAI_URL), $headers, json_encode($body, JSON_UNESCAPED_UNICODE | JSON_UNESCAPED_SLASHES), 200);
        $out = json_decode($res['body'], true);
        if ($res['status'] < 200 || $res['status'] >= 300) {
            $msg = is_array($out) ? (string) ($out['error']['message'] ?? '') : '';
            error_log('[crdc] AI design (OpenAI) failed: HTTP ' . $res['status'] . ' ' . mb_substr($msg ?: $res['body'], 0, 300));
            throw new HttpError(502, match (true) {
                $res['status'] === 401 => 'The OpenAI API key in the server settings was refused. The administrator needs to check it.',
                $res['status'] === 403 && str_contains($msg, 'does not have access to model') => 'Your OpenAI account cannot use the model ' . $model . ' yet. Add credit in OpenAI Billing, or allow the model under the project’s Limits, or choose another model in the server settings (text_model).',
                $res['status'] === 403 => 'OpenAI refused the request: ' . mb_substr($msg !== '' ? $msg : 'access denied', 0, 300),
                $res['status'] === 429 && (str_contains($msg, 'credit') || str_contains($msg, 'quota') || str_contains($msg, 'billing')) => 'The AI account has no credit left. The administrator needs to add credit (OpenAI or Claude billing page), then try again.',
                $res['status'] === 429 => 'The AI service is busy or the account has no credit left. Try again later.',
                $res['status'] === 400 && $msg !== '' => 'The AI service could not do this: ' . mb_substr($msg, 0, 300),
                default => 'The AI service did not answer correctly (' . $res['status'] . '). Try again in a moment.',
            }, 'AI_FAILED');
        }
        if (is_array($out) && ($out['status'] ?? '') === 'incomplete') {
            if (($out['incomplete_details']['reason'] ?? '') === 'max_output_tokens') throw new HttpError(502, 'The AI answer was too long. Try a smaller change.', 'AI_FAILED');
            throw new HttpError(422, 'The AI declined this request. Try describing the design differently.', 'AI_REFUSED');
        }
        $text = '';
        foreach (is_array($out['output'] ?? null) ? $out['output'] : [] as $item) {
            if (($item['type'] ?? '') !== 'message') continue;
            foreach (is_array($item['content'] ?? null) ? $item['content'] : [] as $part) {
                if (($part['type'] ?? '') === 'refusal') throw new HttpError(422, 'The AI declined this request. Try describing the design differently.', 'AI_REFUSED');
                if (($part['type'] ?? '') === 'output_text') $text .= (string) ($part['text'] ?? '');
            }
        }
        return self::readAnswer($text);
    }

    /** Ask Claude for a design. Returns [summary, design array]. */
    private static function callClaude(string $model, string $prompt, array $current): array
    {
        $effort = in_array(self::$cfg['effort'] ?? '', ['low', 'medium', 'high', 'xhigh', 'max'], true) ? self::$cfg['effort'] : 'medium';
        $body = [
            'model' => $model,
            'max_tokens' => 16000,
            'system' => self::SYSTEM,
            'output_config' => [
                'effort' => $effort,
                'format' => ['type' => 'json_schema', 'schema' => self::SCHEMA],
            ],
            'messages' => [['role' => 'user', 'content' => self::userMessage($current, $prompt)]],
        ];
        $headers = ['x-api-key: ' . trim((string) self::$cfg['api_key']), 'anthropic-version: 2026-10-21', 'content-type: application/json'];
        // If the model declines for policy reasons, the API itself retries on a fallback model (set 'fallbacks' => false to turn off).
        if ((self::$cfg['fallbacks'] ?? true) !== false) { $body['fallbacks'] = 'default'; $headers[] = 'anthropic-beta: server-side-fallback-2026-07-01'; }
        @set_time_limit(240);
        $res = Net::request('POST', (string) (self::$cfg['base_url'] ?? self::URL), $headers, json_encode($body, JSON_UNESCAPED_UNICODE | JSON_UNESCAPED_SLASHES), 200);
        $out = json_decode($res['body'], true);
        if ($res['status'] < 200 || $res['status'] >= 300) {
            $msg = is_array($out) ? (string) ($out['error']['message'] ?? '') : '';
            error_log('[crdc] AI design failed: HTTP ' . $res['status'] . ' ' . mb_substr($msg ?: $res['body'], 0, 300));
            throw new HttpError(502, match (true) {
                $res['status'] === 401 || $res['status'] === 403 => 'The Claude API key in the server settings was refused. The administrator needs to check it.',
                $res['status'] === 429 && (str_contains($msg, 'credit') || str_contains($msg, 'quota') || str_contains($msg, 'billing')) => 'The AI account has no credit left. The administrator needs to add credit (OpenAI or Claude billing page), then try again.',
                $res['status'] === 429 || $res['status'] === 529 => 'The AI service is busy or the account has no credit left. Try again later.',
                $res['status'] === 400 && $msg !== '' => 'The AI service could not do this: ' . mb_substr($msg, 0, 300),
                default => 'The AI service did not answer correctly (' . $res['status'] . '). Try again in a moment.',
            }, 'AI_FAILED');
        }
        $stop = is_array($out) ? ($out['stop_reason'] ?? '') : '';
        if ($stop === 'refusal') throw new HttpError(422, 'The AI declined this request. Try describing the design differently.', 'AI_REFUSED');
        if ($stop === 'max_tokens') throw new HttpError(502, 'The AI answer was too long. Try a smaller change.', 'AI_FAILED');
        $text = '';
        foreach (is_array($out['content'] ?? null) ? $out['content'] : [] as $blk) if (($blk['type'] ?? '') === 'text') $text .= (string) ($blk['text'] ?? '');
        return self::readAnswer($text);
    }
}
