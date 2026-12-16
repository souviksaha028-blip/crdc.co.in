<?php
// FILE #1033 · API: Artwork Management rules (categories & series, status flags, hidden prices, supporting photographs) · see docs/FILE-MAP.md
declare(strict_types=1);

namespace Crdc;

/**
 * Artworks are organised ARTWORK CATEGORY -> ARTWORK SERIES -> ARTWORK.
 *
 *  - Five independent status flags (st_*). The older single columns (availability, price_mode,
 *    category, series) are kept in step automatically so the shop, orders and older pages still work.
 *  - show_price = 0: the price never leaves the server for visitors (removed from every API answer,
 *    and nobody but staff may filter or sort on it, so it cannot be guessed either).
 *  - Supporting photographs: images = [{src, caption, view, public, cover, media_id}]. Photographs not
 *    marked public are removed for visitors.
 *  - Founder's or collaborator's artwork: collaborator_id empty = the founder's. For a collaborator's artwork the
 *    administrator's switches on that collaborator decide, for visitors and on every server path:
 *      art_public    the artwork appears at all (Policy::readRule hides it otherwise)
 *      art_sale      it may be offered for sale (else: no price, not available, no checkout)
 *      art_enquiries visitors may enquire about it (else: no enquiry options; submit-form refuses)
 *      art_gallery   its pictures may appear in the CRDC gallery (Gallery::sync)
 */
final class Artworks
{
    public const FLAGS = ['st_available', 'st_sold_out', 'st_part_of_larger', 'st_enquiry_image', 'st_enquiry_price'];
    /** Columns behind each artwork permission. Everything else (title, texts, category, series) is "edit". */
    public const PRICE = ['price_paise', 'price_mode', 'show_price', 'currency', 'shipping_paise', 'hsn', 'gst_rate'];
    public const IMAGES = ['images'];
    public const DETAILS = ['shipping_info', 'availability', 'reserved_until', 'medium', 'dimensions', 'material', 'edition', 'coa', 'year', 'provenance',
        'st_available', 'st_sold_out', 'st_part_of_larger', 'st_enquiry_image', 'st_enquiry_price'];
    /** Kinds of supporting photograph offered in the admin form (free text is allowed too). */
    public const VIEWS = ['front', 'back', 'side', 'close-up', 'surface', 'material', 'installation', 'interior', 'process', 'detail'];

    private static function raise(string $msg): never
    {
        throw new HttpError(400, $msg, 'P0001');
    }

    /** May the caller see unpublished artworks, hidden prices and private photographs? */
    public static function insider(): bool
    {
        return Ctx::$service || Ctx::isAdmin() || Ctx::can('artworks.view');
    }

    // ------------------------------------------------------------ images --
    /** A clean list of photographs with exactly one cover (a public one when there is one). */
    public static function images(mixed $list): array
    {
        $out = [];
        foreach (is_array($list) ? $list : [] as $im) {
            if (is_string($im)) $im = ['src' => $im];
            if (!is_array($im)) continue;
            $src = trim((string) ($im['src'] ?? ''));
            if ($src === '') continue;
            if (count($out) >= 60) self::raise('An artwork can have at most 60 photographs');
            $out[] = array_filter([
                'src' => mb_substr($src, 0, 1000),
                'caption' => mb_substr(trim((string) ($im['caption'] ?? '')), 0, 500),
                'view' => mb_substr(trim((string) ($im['view'] ?? '')), 0, 60),
                'public' => !array_key_exists('public', $im) || filter_var($im['public'], FILTER_VALIDATE_BOOLEAN),
                'cover' => !empty($im['cover']) && filter_var($im['cover'], FILTER_VALIDATE_BOOLEAN),
                'media_id' => isset($im['media_id']) && Db::isUuid($im['media_id']) ? (string) $im['media_id'] : null,
            ], fn($v) => $v !== null);
        }
        $cover = null;
        foreach ($out as $i => $im) if ($im['cover'] && $im['public'] && $cover === null) $cover = $i;
        if ($cover === null) foreach ($out as $i => $im) if ($im['public']) { $cover = $i; break; }
        if ($cover === null && $out) $cover = 0;
        foreach ($out as $i => &$im) $im['cover'] = $i === $cover;
        unset($im);
        return $out;
    }

    /** The address of the cover photograph (or null). */
    public static function coverSrc(mixed $images): ?string
    {
        $list = self::images($images);
        foreach ($list as $im) if ($im['cover']) return $im['src'];
        return $list[0]['src'] ?? null;
    }

    // -------------------------------------------------------- write rules --
    /** Before an artwork is stored (data API, approvals and server code alike). */
    public static function beforeWrite(?array $old, array $row): array
    {
        if (array_key_exists('images', $row)) $row['images'] = self::images($row['images']);
        if (array_key_exists('collaborator_id', $row)) {
            $c = $row['collaborator_id'];
            if ($c === '' || $c === null) $row['collaborator_id'] = null;
            elseif (!Db::isUuid((string) $c) || !Db::value('SELECT 1 FROM collaborators WHERE id = ?', [$c])) self::raise('That collaborator does not exist');
        }
        $row = self::taxonomy($old, $row);
        $row = self::syncStatus($old, $row);
        $price = $row['price_paise'] ?? null;
        if ($price !== null && (!is_numeric($price) || (int) $price < 0)) self::raise('The price must be 0 or more');
        if (!empty($row['show_price']) && !((int) ($price ?? 0) > 0)) self::raise('Add a price before choosing to show it to the public');
        return $row;
    }

    /** category_id / series_id are the truth; the old category (slug) and series (title) words follow them. */
    private static function taxonomy(?array $old, array $row): array
    {
        $catId = $row['category_id'] ?? null;
        $serId = $row['series_id'] ?? null;
        // An older page or the starter-content import gave only the words: find (or make) the category and series.
        if (!$catId && trim((string) ($row['category'] ?? '')) !== '' && ($old === null || ($row['category'] ?? null) !== ($old['category'] ?? null))) {
            $catId = self::categoryFor(trim((string) $row['category']));
        }
        if (!$serId && trim((string) ($row['series'] ?? '')) !== '' && ($old === null || ($row['series'] ?? null) !== ($old['series'] ?? null))) {
            $serId = self::seriesFor(trim((string) $row['series']), $catId);
        }
        if ($serId) {
            $s = Db::one('SELECT id, title, category_id FROM artwork_series WHERE id = ?', [$serId]);
            if (!$s) self::raise('That artwork series does not exist');
            if (!$catId) $catId = $s['category_id'];
            elseif ($s['category_id'] && $s['category_id'] !== $catId) self::raise('That series belongs to another category');
            $row['series'] = mb_substr((string) $s['title'], 0, 255);
        } elseif (array_key_exists('series_id', $row)) {
            $row['series'] = null;
        }
        if ($catId) {
            $slug = Db::value('SELECT slug FROM artwork_categories WHERE id = ?', [$catId]);
            if ($slug === null) self::raise('That artwork category does not exist');
            $row['category'] = $slug;
        } elseif (array_key_exists('category_id', $row)) {
            $row['category'] = null;
        }
        if (array_key_exists('category_id', $row) || $catId) $row['category_id'] = $catId ?: null;
        if (array_key_exists('series_id', $row) || $serId) $row['series_id'] = $serId ?: null;
        return $row;
    }

    private static function categoryFor(string $slugOrTitle): string
    {
        $slug = trim((string) preg_replace('/[^a-z0-9]+/', '-', mb_strtolower($slugOrTitle)), '-') ?: 'category';
        $id = Db::value('SELECT id FROM artwork_categories WHERE slug = ? OR LOWER(title) = ?', [$slug, mb_strtolower($slugOrTitle)]);
        if ($id) return (string) $id;
        $id = Db::uuid();
        Db::run("INSERT INTO artwork_categories (id, slug, title, status, sort) VALUES (?, ?, ?, 'published', ?)",
            [$id, mb_substr($slug, 0, 200), mb_substr(ucfirst(str_replace('-', ' ', $slugOrTitle)), 0, 300), (int) Db::value('SELECT COALESCE(MAX(sort), 0) + 1 FROM artwork_categories')]);
        return $id;
    }

    private static function seriesFor(string $title, ?string $catId): string
    {
        $id = Db::value('SELECT id FROM artwork_series WHERE LOWER(title) = ? AND (category_id <=> ?)', [mb_strtolower($title), $catId]);
        if ($id) return (string) $id;
        $base = trim((string) preg_replace('/[^a-z0-9]+/', '-', mb_strtolower($title)), '-') ?: 'series';
        $slug = mb_substr($base, 0, 200);
        for ($i = 2; Db::value('SELECT 1 FROM artwork_series WHERE slug = ?', [$slug]) && $i < 1000; $i++) $slug = mb_substr($base, 0, 190) . '-' . $i;
        $id = Db::uuid();
        Db::run("INSERT INTO artwork_series (id, slug, category_id, title, photos, videos, related_research, related_artworks, status, sort) VALUES (?, ?, ?, ?, '[]', '[]', '[]', '[]', 'published', ?)",
            [$id, $slug, $catId, mb_substr($title, 0, 300), (int) Db::value('SELECT COALESCE(MAX(sort), 0) + 1 FROM artwork_series')]);
        return $id;
    }

    /**
     * The flags and the older availability / price_mode columns, kept in step:
     *  - a change to the flags or show_price sets availability and price_mode;
     *  - a change to availability alone (an order reserving or selling the work) sets the flags.
     */
    private static function syncStatus(?array $old, array $row): array
    {
        // On a new row, columns not given take the table's defaults.
        $def = ['st_available' => true, 'st_sold_out' => false, 'st_part_of_larger' => false, 'st_enquiry_image' => false, 'st_enquiry_price' => false, 'show_price' => false];
        $cur = fn(string $k) => array_key_exists($k, $row) ? $row[$k] : ($old === null ? ($def[$k] ?? null) : ($old[$k] ?? null));
        $flagsChanged = false;
        foreach ([...self::FLAGS, 'show_price', 'price_paise'] as $k) {
            if (array_key_exists($k, $row) && ($old === null || Store::diff([$k => $old[$k] ?? null], [$k => $row[$k]]))) $flagsChanged = true;
        }
        $availChanged = array_key_exists('availability', $row) && ($old === null || ($row['availability'] ?? null) !== ($old['availability'] ?? null));
        if ($old === null && !array_key_exists('show_price', $row) && array_key_exists('price_mode', $row)) {
            // An insert written the older way (starter-content import): derive the flags from it.
            $row['show_price'] = $row['price_mode'] === 'fixed' && (int) ($row['price_paise'] ?? 0) > 0;
            $row['st_enquiry_price'] = $row['price_mode'] === 'on_request';
            $flagsChanged = false;
            $availChanged = true;
        }
        if ($availChanged && !$flagsChanged) {
            $a = (string) $cur('availability');
            $row['st_sold_out'] = $a === 'sold';
            $row['st_available'] = $a === 'available';
            return $row;
        }
        if (!$flagsChanged && $old !== null) return $row;
        $sold = (bool) $cur('st_sold_out');
        $avail = (bool) $cur('st_available');
        if ($sold) $avail = false;
        $row['st_sold_out'] = $sold;
        $row['st_available'] = $avail;
        $was = (string) ($old['availability'] ?? 'available');
        $row['availability'] = $sold ? 'sold' : ($avail ? ($was === 'reserved' ? 'reserved' : 'available') : ($was === 'reserved' ? 'reserved' : 'not_for_sale'));
        if ($row['availability'] !== 'reserved') $row['reserved_until'] = null;
        $row['price_mode'] = $cur('show_price') && (int) ($cur('price_paise') ?? 0) > 0 ? 'fixed' : ($cur('st_enquiry_price') ? 'on_request' : 'contact');
        return $row;
    }

    // ------------------------------------------------- collaborator switches --
    private static array $switches = [];
    /** The administrator's four switches for one collaborator (all off when the collaborator is not published). */
    public static function switches(?string $collaboratorId): array
    {
        if (!$collaboratorId) return ['sale' => true, 'public' => true, 'gallery' => true, 'enquiries' => true];   // the founder's artwork
        if (!isset(self::$switches[$collaboratorId])) {
            $c = Db::one('SELECT status, art_sale, art_public, art_gallery, art_enquiries FROM collaborators WHERE id = ?', [$collaboratorId]);
            $live = $c && $c['status'] === 'published';
            self::$switches[$collaboratorId] = ['sale' => $live && (bool) $c['art_sale'], 'public' => $live && (bool) $c['art_public'],
                'gallery' => $live && (bool) $c['art_gallery'], 'enquiries' => $live && (bool) $c['art_enquiries']];
        }
        return self::$switches[$collaboratorId];
    }

    /** May this artwork be bought (orders) / enquired about (forms)? Checked on the server whatever the page shows. */
    public static function maySell(array $a): bool { return self::switches($a['collaborator_id'] ?? null)['sale']; }
    public static function mayEnquire(array $a): bool { return self::switches($a['collaborator_id'] ?? null)['enquiries']; }

    // ---------------------------------------------------------- reading --
    /** What a visitor may see of an artwork row. */
    public static function redact(array $row): array
    {
        if (self::insider()) return $row;
        if (!empty($row['collaborator_id'])) {
            $sw = self::switches((string) $row['collaborator_id']);
            if (!$sw['sale']) {
                $row['show_price'] = false;
                foreach (['st_available' => false, 'availability' => 'not_for_sale', 'price_mode' => 'contact', 'st_enquiry_price' => false] as $k => $v) if (array_key_exists($k, $row)) $row[$k] = $v;
            }
            if (!$sw['enquiries']) foreach (['st_enquiry_image', 'st_enquiry_price'] as $k) if (array_key_exists($k, $row)) $row[$k] = false;
            $row['for_sale'] = $sw['sale']; $row['enquiries'] = $sw['enquiries'];
        }
        if (array_key_exists('show_price', $row) ? !$row['show_price'] : true) {
            foreach (['price_paise', 'gst_rate', 'hsn'] as $k) if (array_key_exists($k, $row)) $row[$k] = null;
        }
        if (isset($row['images']) && is_array($row['images'])) {
            $row['images'] = array_values(array_filter($row['images'], fn($im) => !is_array($im) || !array_key_exists('public', $im) || $im['public']));
        }
        return $row;
    }

    /** Columns visitors may not filter or sort on (they would reveal a hidden price). */
    public static function hiddenColumn(string $col): bool
    {
        return !self::insider() && in_array($col, ['price_paise', 'gst_rate', 'hsn', 'images'], true);
    }
}
