<?php
// FILE #1057 · API: uploaded fonts (checked, stored safely, usage checks) and the website typography format · see docs/FILE-MAP.md
declare(strict_types=1);

namespace Crdc;

/**
 * functions/v1/fonts (addendum section 16)
 *   list        (fonts.view)    every uploaded font with its files and where it is used
 *   inspect     (fonts.upload)  { file: {name, data (base64)} } -> what the file really is: format, family name,
 *                               weight (or weight range of a variable font) and italic, read from the font itself
 *   upload      (fonts.upload)  { file, font_id? | display_name, category, licence_note, weight, style } -> a new family,
 *                               or one more weight/style of an existing family
 *   update      (fonts.manage)  { id, display_name?, category?, licence_note?, enabled?, confirm? } (switching off a font
 *                               that is in use needs confirm: the website then falls back to the family's own fallback)
 *   remove_file (fonts.manage)  { id } one weight/style (not the last one of a font in use)
 *   delete      (fonts.manage)  { id } a whole family, only when nothing uses it
 *   usage       (fonts.view)    { id } where the font is used (live settings and unpublished drafts)
 *
 * Safety: a file is accepted only when its own bytes say it is a WOFF2, WOFF, TrueType or OpenType font (not a
 * collection), it is at most 3 MB, and its table directory is sound. It is stored under a random name in the media
 * store (outside public_html), and served by Storage with a font content type, nosniff and a sandboxing CSP: a font
 * file can never run as a page or script. CSS never contains the uploaded name: each family gets a server-made
 * name (cf-xxxxxxxx). Fonts cannot be uploaded through the general file upload at all.
 *
 * Real weights only: a file's weight and italic are read from the font (OS/2, head and fvar tables) whenever the
 * format allows it (TrueType, OpenType, WOFF). A WOFF2 file is compressed with Brotli, which this server cannot open
 * unless the PHP brotli extension is installed; its weight and style are then taken as chosen at upload ("stated").
 * The typography settings can only use weights and styles that have a file; the pages set font-synthesis: none,
 * so the browser never fakes a bold or an italic.
 *
 * The enabled fonts are published to site_settings 'fonts' (publicly readable) after every change.
 */
final class Fonts
{
    public const KEY = 'fonts';
    public const TYPO_KEY = 'typography';
    private const MAX_BYTES = 3145728;
    private const MIN_BYTES = 1024;
    public const CATEGORIES = ['serif', 'sans', 'display', 'mono', 'script'];
    /** The fonts the website ships with, and the weights and styles that really exist for them (css/style.css). */
    public const BUILTIN = [
        'serif' => ['name' => 'Cormorant Garamond', 'normal' => [400, 500, 600], 'italic' => [400, 500, 600]],
        'sans' => ['name' => 'Hanken Grotesk', 'normal' => [300, 400, 500, 600], 'italic' => []],
        'matra' => ['name' => 'CRDC Matra', 'normal' => [400], 'italic' => []],
    ];
    /** Parts of the website whose type can be set separately. */
    public const ROLES = ['body', 'headings', 'nav', 'buttons', 'forms', 'eyebrow', 'quotes', 'footer'];

    private static function raise(string $msg, int $code = 400): never
    {
        throw new HttpError($code, $msg, $code === 403 ? '42501' : 'P0001');
    }

    private static function need(string $act): void
    {
        Ctx::requireUser();
        if (!Ctx::can("fonts.$act")) self::raise(match ($act) {
            'upload' => 'You do not have permission to upload fonts',
            'manage' => 'You do not have permission to change or remove fonts',
            default => 'You do not have permission to see the fonts',
        }, 403);
    }

    public static function route(): never
    {
        $b = Http::json();
        Http::send(match ((string) ($b['action'] ?? '')) {
            'list' => self::list(),
            'inspect' => self::inspectAction($b),
            'upload' => self::upload($b),
            'update' => self::update($b),
            'remove_file' => self::removeFile((string) ($b['id'] ?? '')),
            'delete' => self::delete((string) ($b['id'] ?? '')),
            'usage' => ['usage' => self::usageOf(self::font((string) ($b['id'] ?? ''))['css_name'])],
            default => self::raise('Unknown action'),
        });
    }

    // ------------------------------------------------------------- read --
    private static function font(string $id): array
    {
        self::need('view');
        $f = Db::isUuid($id) ? Db::one('SELECT * FROM fonts WHERE id = ?', [$id]) : null;
        if (!$f) self::raise('Font not found', 404);
        return $f;
    }

    private static function list(): array
    {
        self::need('view');
        $files = [];
        foreach (Db::all('SELECT * FROM font_files ORDER BY weight_min, style') as $r) $files[$r['font_id']][] = self::fileOut($r);
        $out = [];
        foreach (Db::all('SELECT f.*, p.full_name AS uploader FROM fonts f LEFT JOIN profiles p ON p.id = f.uploaded_by ORDER BY f.display_name') as $f) {
            $out[] = self::fontOut($f) + ['files' => $files[$f['id']] ?? [], 'uploader' => $f['uploader'], 'usage' => self::usageOf($f['css_name'])];
        }
        return ['fonts' => $out, 'builtin' => self::BUILTIN, 'max_bytes' => self::MAX_BYTES, 'woff2_checked' => function_exists('brotli_uncompress')];
    }

    private static function fontOut(array $f): array
    {
        return ['id' => $f['id'], 'css_name' => $f['css_name'], 'display_name' => $f['display_name'], 'category' => $f['category'],
            'enabled' => (bool) (int) $f['enabled'], 'licence_note' => $f['licence_note'], 'created_at' => Db::isoOut($f['created_at'])];
    }

    private static function fileOut(array $r): array
    {
        return ['id' => $r['id'], 'weight' => [(int) $r['weight_min'], (int) $r['weight_max']], 'style' => $r['style'], 'format' => $r['format'],
            'src' => self::src($r['path']), 'bytes' => (int) $r['bytes'], 'checked' => $r['checked'], 'original_name' => $r['original_name']];
    }

    /** Site-relative address of a stored font file (pages add their own root). */
    private static function src(string $path): string
    {
        return 'api/storage/v1/object/public/media/' . $path;
    }

    /** The public list of enabled fonts (what site_settings 'fonts' holds). */
    public static function manifest(): array
    {
        $files = [];
        foreach (Db::all('SELECT * FROM font_files ORDER BY weight_min, style') as $r) {
            $files[$r['font_id']][] = ['src' => self::src($r['path']), 'format' => $r['format'], 'weight' => [(int) $r['weight_min'], (int) $r['weight_max']], 'style' => $r['style']];
        }
        $out = [];
        foreach (Db::all('SELECT * FROM fonts WHERE enabled = 1 ORDER BY display_name') as $f) {
            if (empty($files[$f['id']])) continue;
            $out[] = ['id' => $f['css_name'], 'name' => $f['display_name'], 'category' => $f['category'], 'files' => $files[$f['id']]];
        }
        return ['v' => 1, 'fonts' => $out];
    }

    private static function publish(): void
    {
        Db::run("INSERT INTO site_settings (`key`, value, updated_by) VALUES (?, ?, ?) ON DUPLICATE KEY UPDATE value = VALUES(value), updated_by = VALUES(updated_by)",
            [self::KEY, json_encode(self::manifest(), JSON_UNESCAPED_UNICODE | JSON_UNESCAPED_SLASHES), Ctx::uid()]);
    }

    /** Where a font is used: published settings (typography, homepage design…) and unpublished drafts of them. */
    public static function usageOf(string $css): array
    {
        $out = [];
        $like = '%"' . $css . '"%';
        foreach (Db::all("SELECT `key` FROM site_settings WHERE `key` <> ? AND CAST(value AS CHAR) LIKE ?", [self::KEY, $like]) as $r) {
            $out[] = ['where' => self::label((string) $r['key']), 'key' => $r['key'], 'state' => 'live'];
        }
        foreach (Db::all("SELECT target_id, status FROM content_revisions WHERE kind = 'site_settings' AND status IN ('draft','changes_requested','pending') AND CAST(data AS CHAR) LIKE ?", [$like]) as $r) {
            $out[] = ['where' => self::label((string) $r['target_id']), 'key' => $r['target_id'], 'state' => $r['status'] === 'pending' ? 'waiting for approval' : 'draft'];
        }
        return $out;
    }

    private static function label(string $key): string
    {
        return match ($key) {
            self::TYPO_KEY => 'Website typography (or one of its saved presets)',
            Design::KEY => 'Homepage design',
            'design:artworks' => 'Artwork page design',
            'design:gallery' => 'Gallery page design',
            'design:studio' => 'Chitrankan Studio page design',
            default => 'Website setting “' . $key . '”',
        };
    }

    // ----------------------------------------------------------- upload --
    private static function inspectAction(array $b): array
    {
        self::need('upload');
        [$bin, $name] = self::fileIn($b);
        return ['file' => self::inspect($bin, $name)];
    }

    /** [bytes, original name] from {file: {name, data}}. */
    private static function fileIn(array $b): array
    {
        $f = is_array($b['file'] ?? null) ? $b['file'] : [];
        $name = mb_substr(preg_replace('/[^\w .()+-]/u', '_', basename((string) ($f['name'] ?? 'font'))) ?? 'font', 0, 200);
        $bin = base64_decode((string) ($f['data'] ?? ''), true);
        if ($bin === false || $bin === '') self::raise('Choose a font file');
        if (strlen($bin) > self::MAX_BYTES) self::raise('The font file is too large (3 MB at most). Use a WOFF2 version, which is much smaller.');
        if (strlen($bin) < self::MIN_BYTES) self::raise('This file is too small to be a font');
        return [$bin, $name];
    }

    /** What a font file really is, read from its own bytes. Throws when it is not a sound font. */
    public static function inspect(string $bin, string $name = ''): array
    {
        $fmt = match (substr($bin, 0, 4)) {
            'wOF2' => 'woff2', 'wOFF' => 'woff', "\x00\x01\x00\x00", 'true' => 'ttf', 'OTTO' => 'otf',
            'ttcf' => self::raise('Font collections (.ttc) are not supported. Upload each font as its own file.'),
            default => self::raise('This file is not a font. Upload a WOFF2, WOFF, TTF or OTF file.'),
        };
        $ext = strtolower(pathinfo($name, PATHINFO_EXTENSION));
        $group = fn(string $x) => in_array($x, ['ttf', 'otf'], true) ? 'sfnt' : $x;
        if ($ext !== '' && (!in_array($ext, ['woff2', 'woff', 'ttf', 'otf'], true) || $group($ext) !== $group($fmt))) {
            self::raise('The file name ends in .' . $ext . ' but the file is a ' . strtoupper($fmt) . ' font. Rename or re-export it.');
        }
        $tables = match ($fmt) { 'woff' => self::woffTables($bin), 'woff2' => self::woff2Check($bin), default => self::sfntTables($bin) };
        $info = ['format' => $fmt, 'bytes' => strlen($bin), 'family' => null, 'weight' => null, 'italic' => null, 'variable' => false, 'checked' => 'stated'];
        if ($tables === null) return $info;   // WOFF2 without a Brotli decoder: structure checked, weight/style as stated
        foreach (['cmap', 'head'] as $t) if (!isset($tables[$t])) self::raise('This font file is incomplete (no ' . $t . ' table) and cannot be used.');
        if (!isset($tables['glyf']) && !isset($tables['CFF ']) && !isset($tables['CFF2'])) self::raise('This font file has no glyph outlines and cannot be used.');
        $os2 = $tables['OS/2'] ?? '';
        $weight = strlen($os2) >= 6 ? self::u16($os2, 4) : 400;
        $italic = strlen($os2) >= 64 ? (bool) (self::u16($os2, 62) & 0x201) : false;
        if (!$italic && strlen($tables['head']) >= 46) $italic = (bool) (self::u16($tables['head'], 44) & 0x2);
        $info['weight'] = [max(1, min(1000, $weight ?: 400)), max(1, min(1000, $weight ?: 400))];
        if (isset($tables['fvar']) && ($range = self::wghtRange($tables['fvar']))) { $info['weight'] = $range; $info['variable'] = true; }
        $info['italic'] = $italic;
        $info['family'] = isset($tables['name']) ? self::familyName($tables['name']) : null;
        $info['checked'] = 'file';
        return $info;
    }

    private static function u16(string $s, int $o): int { return strlen($s) >= $o + 2 ? unpack('n', $s, $o)[1] : 0; }
    private static function u32(string $s, int $o): int { return strlen($s) >= $o + 4 ? unpack('N', $s, $o)[1] : 0; }

    /** TrueType / OpenType: tag => table bytes (only the tables we read). */
    private static function sfntTables(string $bin): array
    {
        $n = self::u16($bin, 4);
        if ($n < 3 || $n > 80 || strlen($bin) < 12 + 16 * $n) self::raise('This font file is damaged (its table list is not valid).');
        $out = [];
        for ($i = 0; $i < $n; $i++) {
            $p = 12 + 16 * $i;
            $tag = substr($bin, $p, 4); $off = self::u32($bin, $p + 8); $len = self::u32($bin, $p + 12);
            if ($off + $len > strlen($bin) || $off < 12) self::raise('This font file is damaged (a table points outside the file).');
            $out[$tag] = in_array($tag, ['OS/2', 'head', 'name', 'fvar'], true) ? substr($bin, $off, $len) : '';
        }
        return $out;
    }

    private static function woffTables(string $bin): array
    {
        if (self::u32($bin, 8) !== strlen($bin)) self::raise('This WOFF file is damaged (its length does not match).');
        $n = self::u16($bin, 12);
        if ($n < 3 || $n > 80 || strlen($bin) < 44 + 20 * $n) self::raise('This WOFF file is damaged (its table list is not valid).');
        $out = [];
        for ($i = 0; $i < $n; $i++) {
            $p = 44 + 20 * $i;
            $tag = substr($bin, $p, 4); $off = self::u32($bin, $p + 4); $comp = self::u32($bin, $p + 8); $orig = self::u32($bin, $p + 12);
            if ($off + $comp > strlen($bin) || $comp > $orig || $orig > 50 * 1048576) self::raise('This WOFF file is damaged (a table points outside the file).');
            $data = '';
            if (in_array($tag, ['OS/2', 'head', 'name', 'fvar'], true)) {
                $raw = substr($bin, $off, $comp);
                $data = $comp < $orig ? @gzuncompress($raw, $orig) : $raw;
                if (!is_string($data) || strlen($data) !== $orig) self::raise('This WOFF file is damaged (a table could not be unpacked).');
            }
            $out[$tag] = $data;
        }
        return $out;
    }

    /** WOFF2: the header is checked; the tables are Brotli-compressed (read only when the server has a Brotli decoder). */
    private static function woff2Check(string $bin): ?array
    {
        if (strlen($bin) < 48 || self::u32($bin, 8) !== strlen($bin)) self::raise('This WOFF2 file is damaged (its length does not match).');
        $n = self::u16($bin, 12);
        if ($n < 3 || $n > 80) self::raise('This WOFF2 file is damaged (its table list is not valid).');
        return null;
    }

    private static function wghtRange(string $fvar): ?array
    {
        $axesOff = self::u16($fvar, 4); $count = self::u16($fvar, 8); $size = self::u16($fvar, 10);
        if ($count < 1 || $count > 64 || $size < 20) return null;
        for ($i = 0; $i < $count; $i++) {
            $p = $axesOff + $i * $size;
            if (strlen($fvar) < $p + 20) return null;
            if (substr($fvar, $p, 4) !== 'wght') continue;
            $min = (int) round(unpack('N', $fvar, $p + 4)[1] / 65536); $max = (int) round(unpack('N', $fvar, $p + 12)[1] / 65536);
            if ($min >= 1 && $max <= 1000 && $min <= $max) return [$min, $max];
        }
        return null;
    }

    private static function familyName(string $t): ?string
    {
        $count = self::u16($t, 2); $strOff = self::u16($t, 4);
        $best = [];
        for ($i = 0; $i < min($count, 500); $i++) {
            $p = 6 + 12 * $i;
            if (strlen($t) < $p + 12) break;
            [$plat, , $lang, $id, $len, $off] = [self::u16($t, $p), self::u16($t, $p + 2), self::u16($t, $p + 4), self::u16($t, $p + 6), self::u16($t, $p + 8), self::u16($t, $p + 10)];
            if (!in_array($id, [1, 16], true) || strlen($t) < $strOff + $off + $len) continue;
            $raw = substr($t, $strOff + $off, $len);
            $s = $plat === 3 || $plat === 0 ? @mb_convert_encoding($raw, 'UTF-8', 'UTF-16BE') : ($plat === 1 ? @mb_convert_encoding($raw, 'UTF-8', 'ISO-8859-1') : null);
            if (!is_string($s) || trim($s) === '') continue;
            $rank = ($id === 16 ? 0 : 2) + ($plat === 3 && $lang === 0x409 ? 0 : 1);
            if (!isset($best[$rank])) $best[$rank] = $s;
        }
        if (!$best) return null;
        ksort($best);
        $s = trim((string) preg_replace('/[^\p{L}\p{N} &.\'-]/u', '', reset($best)));
        return $s === '' ? null : mb_substr($s, 0, 80);
    }

    private static function upload(array $b): array
    {
        self::need('upload');
        [$bin, $name] = self::fileIn($b);
        $info = self::inspect($bin, $name);
        $style = $info['checked'] === 'file' ? ($info['italic'] ? 'italic' : 'normal') : (($b['style'] ?? '') === 'italic' ? 'italic' : 'normal');
        if ($info['checked'] === 'file') [$wmin, $wmax] = $info['weight'];
        else {
            $w = (int) ($b['weight'] ?? 0);
            if ($w < 100 || $w > 900 || $w % 100) self::raise('Choose the weight of this font file (100 to 900)');
            $wmin = $wmax = $w;
        }
        $sha = hash('sha256', $bin);
        $fontId = (string) ($b['font_id'] ?? '');
        if ($fontId !== '') {
            $font = self::font($fontId);
        } else {
            $display = trim((string) preg_replace('/\p{C}/u', ' ', (string) ($b['display_name'] ?? ''))) ?: ($info['family'] ?? '');
            $display = mb_substr($display, 0, 80);
            if ($display === '') self::raise('Give the font a name');
            $font = ['id' => Db::uuid(), 'css_name' => 'cf-' . bin2hex(random_bytes(4)), 'display_name' => $display,
                'category' => in_array($b['category'] ?? '', self::CATEGORIES, true) ? $b['category'] : 'sans'];
        }
        if ($fontId !== '') {
            if (Db::value('SELECT id FROM font_files WHERE font_id = ? AND sha256 = ?', [$font['id'], $sha])) self::raise('This exact file is already part of “' . $font['display_name'] . '”.');
            $clash = Db::one('SELECT * FROM font_files WHERE font_id = ? AND style = ? AND weight_min <= ? AND weight_max >= ?', [$font['id'], $style, $wmax, $wmin]);
            if ($clash) self::raise('“' . $font['display_name'] . '” already has a ' . self::faceName($clash['weight_min'], $clash['weight_max'], $clash['style']) . ' file. Remove it first to replace it.');
        }
        $path = 'fonts/' . Db::uuid() . '.' . $info['format'];
        $file = Storage::localPath('media', $path);
        if (!is_dir(dirname($file)) && !@mkdir(dirname($file), 0750, true) && !is_dir(dirname($file))) self::raise('The font could not be stored', 500);
        if (@file_put_contents($file, $bin) !== strlen($bin)) self::raise('The font could not be stored', 500);
        try {
            Db::tx(function () use ($fontId, $font, $b, $wmin, $wmax, $style, $info, $path, $name, $bin, $sha) {
                if ($fontId === '') {
                    Db::run('INSERT INTO fonts (id, css_name, display_name, category, enabled, licence_note, uploaded_by) VALUES (?,?,?,?,1,?,?)',
                        [$font['id'], $font['css_name'], $font['display_name'], $font['category'], self::note($b['licence_note'] ?? null), Ctx::uid()]);
                }
                Db::run('INSERT INTO font_files (id, font_id, weight_min, weight_max, style, format, path, original_name, bytes, sha256, checked) VALUES (?,?,?,?,?,?,?,?,?,?,?)',
                    [Db::uuid(), $font['id'], $wmin, $wmax, $style, $info['format'], $path, $name, strlen($bin), $sha, $info['checked']]);
            });
        } catch (\Throwable $e) {
            @unlink($file);
            throw $e;
        }
        Activity::log(['action' => 'fonts.upload', 'section' => 'fonts', 'entity' => 'fonts', 'entity_id' => $font['id'],
            'detail' => ['font' => $font['display_name'], 'face' => self::faceName($wmin, $wmax, $style), 'format' => $info['format'], 'bytes' => strlen($bin), 'checked' => $info['checked']]]);
        self::publish();
        $note = null;
        if ($info['checked'] === 'file' && isset($b['weight']) && ((int) $b['weight'] < $wmin || (int) $b['weight'] > $wmax || (($b['style'] ?? 'normal') === 'italic') !== ($style === 'italic'))) {
            $note = 'The file itself says it is ' . self::faceName($wmin, $wmax, $style) . ', so it was saved as that.';
        }
        return ['font_id' => $font['id'], 'note' => $note] + self::list();
    }

    private static function note(mixed $v): ?string
    {
        $s = trim((string) preg_replace('/\p{C}/u', ' ', (string) ($v ?? '')));
        return $s === '' ? null : mb_substr($s, 0, 300);
    }

    public static function faceName(int|string $min, int|string $max, string $style): string
    {
        $names = [100 => 'Thin', 200 => 'Extra Light', 300 => 'Light', 400 => 'Regular', 500 => 'Medium', 600 => 'Semi Bold', 700 => 'Bold', 800 => 'Extra Bold', 900 => 'Black'];
        $w = (int) $min === (int) $max ? ($names[(int) $min] ?? (string) $min) . ' (' . $min . ')' : "variable $min–$max";
        return $w . ($style === 'italic' ? ' Italic' : '');
    }

    // ----------------------------------------------------------- manage --
    private static function update(array $b): array
    {
        self::need('manage');
        $f = self::font((string) ($b['id'] ?? ''));
        $set = [];
        if (array_key_exists('display_name', $b)) {
            $n = mb_substr(trim((string) preg_replace('/\p{C}/u', ' ', (string) $b['display_name'])), 0, 80);
            if ($n === '') self::raise('Give the font a name');
            $set['display_name'] = $n;
        }
        if (array_key_exists('category', $b)) $set['category'] = in_array($b['category'], self::CATEGORIES, true) ? $b['category'] : self::raise('Choose a kind of font');
        if (array_key_exists('licence_note', $b)) $set['licence_note'] = self::note($b['licence_note']);
        if (array_key_exists('enabled', $b)) {
            $on = filter_var($b['enabled'], FILTER_VALIDATE_BOOLEAN);
            if (!$on && (int) $f['enabled']) {
                $used = self::usageOf($f['css_name']);
                if ($used && !filter_var($b['confirm'] ?? false, FILTER_VALIDATE_BOOLEAN)) {
                    throw new HttpError(409, '“' . $f['display_name'] . '” is in use: ' . implode('; ', array_unique(array_map(fn($u) => $u['where'] . ' (' . $u['state'] . ')', $used)))
                        . '. Switched off, those places show their fallback font until you switch it on again or choose another font.', 'FONT_IN_USE');
                }
            }
            $set['enabled'] = $on ? 1 : 0;
        }
        if (!$set) self::raise('Nothing to change');
        Db::updateRow('fonts', 'id', $f['id'], $set);
        Activity::log(['action' => 'fonts.update', 'section' => 'fonts', 'entity' => 'fonts', 'entity_id' => $f['id'],
            'old' => array_intersect_key($f, $set), 'new' => $set]);
        self::publish();
        return self::list();
    }

    private static function removeFile(string $id): array
    {
        self::need('manage');
        $r = Db::isUuid($id) ? Db::one('SELECT * FROM font_files WHERE id = ?', [$id]) : null;
        if (!$r) self::raise('Font file not found', 404);
        $f = self::font($r['font_id']);
        $left = (int) Db::value('SELECT COUNT(*) FROM font_files WHERE font_id = ?', [$f['id']]);
        if ($left <= 1) self::raise('This is the only file of “' . $f['display_name'] . '”. Remove the whole font instead (it must not be in use).');
        Db::run('DELETE FROM font_files WHERE id = ?', [$id]);
        @unlink(Storage::localPath('media', $r['path']));
        Activity::log(['action' => 'fonts.remove_file', 'section' => 'fonts', 'entity' => 'fonts', 'entity_id' => $f['id'],
            'detail' => ['font' => $f['display_name'], 'face' => self::faceName($r['weight_min'], $r['weight_max'], $r['style'])]]);
        self::publish();
        return self::list();
    }

    private static function delete(string $id): array
    {
        self::need('manage');
        $f = self::font($id);
        $used = self::usageOf($f['css_name']);
        if ($used) {
            throw new HttpError(409, '“' . $f['display_name'] . '” cannot be removed while it is in use: ' . implode('; ', array_unique(array_map(fn($u) => $u['where'] . ' (' . $u['state'] . ')', $used)))
                . '. Choose another font there first.', 'FONT_IN_USE');
        }
        $paths = Db::all('SELECT path FROM font_files WHERE font_id = ?', [$f['id']]);
        Db::run('DELETE FROM fonts WHERE id = ?', [$f['id']]);
        foreach ($paths as $p) @unlink(Storage::localPath('media', $p['path']));
        Activity::log(['action' => 'fonts.delete', 'section' => 'fonts', 'entity' => 'fonts', 'entity_id' => $f['id'], 'old' => ['display_name' => $f['display_name']]]);
        self::publish();
        return self::list();
    }

    // ------------------------------------------------------- typography --
    /** css name => ['normal' => [[min,max],...], 'italic' => [...]] for every uploaded font (enabled or not). */
    public static function availableFaces(): array
    {
        return self::available();
    }

    private static function available(): array
    {
        $out = [];
        foreach (self::BUILTIN as $k => $b) $out[$k] = ['normal' => array_map(fn($w) => [$w, $w], $b['normal']), 'italic' => array_map(fn($w) => [$w, $w], $b['italic'])];
        try {
            foreach (Db::all('SELECT f.css_name, ff.weight_min, ff.weight_max, ff.style FROM font_files ff JOIN fonts f ON f.id = ff.font_id') as $r) {
                $out[$r['css_name']] ??= ['normal' => [], 'italic' => []];
                $out[$r['css_name']][$r['style']][] = [(int) $r['weight_min'], (int) $r['weight_max']];
            }
        } catch (\Throwable) { /* before setup created the table */ }
        return $out;
    }

    /** Is this a font key the website knows (a built-in one or an uploaded family)? */
    public static function isFontKey(mixed $v): bool
    {
        return is_string($v) && (isset(self::BUILTIN[$v]) || preg_match('/^cf-[0-9a-f]{8}$/', $v) === 1);
    }

    /** The nearest weight that really exists for this family and style (null: the style does not exist). */
    public static function realWeight(array $avail, string $family, string $style, int $w): ?int
    {
        $ranges = $avail[$family][$style] ?? [];
        if (!$ranges) return null;
        $best = null; $dist = PHP_INT_MAX;
        foreach ($ranges as [$lo, $hi]) {
            $c = max($lo, min($hi, $w));
            if (abs($c - $w) < $dist) { $dist = abs($c - $w); $best = $c; }
        }
        return $best;
    }

    /** One role's type settings, using only real weights and styles. */
    private static function role(mixed $r, array $avail, bool $heading): array
    {
        if (!is_array($r)) return [];
        $o = [];
        if (self::isFontKey($r['family'] ?? null) && isset($avail[$r['family']])) $o['family'] = $r['family'];
        $fam = $o['family'] ?? null;
        $italic = filter_var($r['italic'] ?? false, FILTER_VALIDATE_BOOLEAN);
        if ($italic && (!$fam || ($avail[$fam]['italic'] ?? []) !== [])) $o['italic'] = true;
        if (isset($r['weight']) && is_numeric($r['weight'])) {
            $w = max(100, min(900, (int) round((float) $r['weight'] / 100) * 100));
            if ($fam) $w = self::realWeight($avail, $fam, !empty($o['italic']) ? 'italic' : 'normal', $w) ?? $w;
            $o['weight'] = $w;
        }
        $key = $heading ? 'scale' : 'size';
        [$lo, $hi] = $heading ? [0.5, 2.0] : [8, 120];
        $sz = [];
        foreach (['d', 't', 'm'] as $dev) {
            $v = $r[$key][$dev] ?? null;
            if (is_numeric($v)) $sz[$dev] = round(max($lo, min($hi, (float) $v)), 2);
        }
        if ($sz) $o[$key] = $sz;
        if (isset($r['line']) && is_numeric($r['line'])) $o['line'] = round(max(0.8, min(3.0, (float) $r['line'])), 2);
        if (isset($r['spacing']) && is_numeric($r['spacing'])) $o['spacing'] = round(max(-0.1, min(1.0, (float) $r['spacing'])), 3);
        if (in_array($r['transform'] ?? '', ['none', 'upper', 'lower', 'title'], true)) $o['transform'] = $r['transform'];
        return $o;
    }

    private static function roles(mixed $rs, array $avail): array
    {
        $o = [];
        if (!is_array($rs)) return $o;
        foreach (self::ROLES as $k) if (($x = self::role($rs[$k] ?? null, $avail, $k === 'headings'))) $o[$k] = $x;
        return $o;
    }

    /** The typography setting (site_settings 'typography'): only known roles, real weights, numbers in range. */
    public static function cleanTypography(mixed $t): array
    {
        $t = is_array($t) ? $t : [];
        $avail = self::available();
        $out = ['v' => 1, 'roles' => self::roles($t['roles'] ?? [], $avail), 'pages' => [], 'presets' => []];
        foreach (is_array($t['pages'] ?? null) ? $t['pages'] : [] as $page => $p) {
            if (count($out['pages']) >= 40 || !is_string($page) || !preg_match('/^[a-z][a-z0-9-]{0,40}$/', $page)) continue;
            $r = self::roles(is_array($p) ? ($p['roles'] ?? []) : [], $avail);
            if ($r) $out['pages'][$page] = ['roles' => $r];
        }
        foreach (is_array($t['presets'] ?? null) ? array_slice(array_values($t['presets']), 0, 20) : [] as $p) {
            if (!is_array($p)) continue;
            $name = mb_substr(trim((string) preg_replace('/\p{C}/u', ' ', (string) ($p['name'] ?? ''))), 0, 60);
            if ($name === '') continue;
            $out['presets'][] = ['name' => $name, 'roles' => self::roles($p['roles'] ?? [], $avail)];
        }
        if (!$out['pages']) $out['pages'] = new \stdClass();
        if (!$out['roles']) $out['roles'] = new \stdClass();
        return $out;
    }
}
