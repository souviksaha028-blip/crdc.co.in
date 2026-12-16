<?php
// FILE #1043 · API: the Gallery, collected from published content (no duplicate uploads) · see docs/FILE-MAP.md
declare(strict_types=1);

namespace Crdc;

/**
 * functions/v1/gallery
 *   list        (anyone)  the public gallery: every picture of published content that may be shown, with CRDC's
 *                         captions, featured first, then CRDC's order, then newest. Filters: category, artist, project.
 *   admin_list  (staff with content.view)  the same with hidden pictures, after collecting new ones (sync)
 *   update      (administrator)  caption, hidden, featured of one picture
 *   order       (administrator)  the order of pictures: { ids: [...] }
 *
 * Where pictures come from (only while that content is public):
 *   artwork       published artworks, public photographs; a collaborator's only with "gallery" on (Artworks::switches)
 *   exhibition    published exhibitions: cover and installation views
 *   commission    the published commission portfolio: cover and pictures
 *   collaborator  published collaborators with "gallery" on: public photographs and selected work
 *   gallery       the gallery's own posts (Admin → Content → Gallery)
 * A picture used in several places is shown once (the first place found keeps it).
 */
final class Gallery
{
    public const CATEGORIES = ['artwork' => 'Artwork', 'exhibition' => 'Exhibitions', 'commission' => 'Commissions', 'collaborator' => 'Collaborations', 'gallery' => 'Studio & process'];

    private static function raise(string $msg, int $status = 400): never
    {
        throw new HttpError($status, $msg, 'P0001');
    }

    public static function route(): never
    {
        $b = Http::json();
        Http::send(match ((string) ($b['action'] ?? 'list')) {
            'list' => self::list($b, false),
            'admin_list' => self::adminList($b),
            'update' => self::update($b),
            'order' => self::order(is_array($b['ids'] ?? null) ? $b['ids'] : []),
            default => throw new HttpError(400, 'Unknown action'),
        });
    }

    private static function hash(string $src): string { return hash('sha256', $src); }
    private static function arr(mixed $v): array { return is_array($v) ? $v : (is_string($v) ? (json_decode($v, true) ?: []) : []); }

    /** Every picture that may be shown now, in the order found, without duplicates. */
    public static function collect(): array
    {
        $out = [];
        $add = function (string $source, string $id, mixed $src, string $caption, string $title, string $artist, string $project, ?string $date, string $href) use (&$out) {
            $src = trim((string) $src);
            if ($src === '' || strlen($src) > 1000) return;
            $h = self::hash($src);
            if (isset($out[$h])) return;
            $out[$h] = ['hash' => $h, 'src' => $src, 'source' => $source, 'source_id' => $id, 'category' => self::CATEGORIES[$source],
                'caption' => mb_substr($caption, 0, 500), 'title' => $title, 'artist' => $artist, 'project' => $project, 'date' => $date, 'href' => $href];
        };
        $live = "status IN ('published', 'scheduled') AND (publish_at IS NULL OR publish_at <= NOW(6))";
        // Artworks (founder's, then collaborators' with the gallery switch on).
        $people = [];
        foreach (Db::all("SELECT id, name, slug FROM collaborators WHERE status = 'published'") as $c) $people[$c['id']] = $c;
        foreach (Db::all("SELECT a.id, a.slug, a.title, a.artist, a.series, a.collaborator_id, a.images, a.updated_at FROM artworks a WHERE a.status = 'published' ORDER BY a.sort, a.created_at DESC") as $a) {
            $sw = Artworks::switches($a['collaborator_id']);
            if (!$sw['public'] || !$sw['gallery']) continue;
            $who = $a['collaborator_id'] ? ($people[$a['collaborator_id']]['name'] ?? '') : (string) ($a['artist'] ?? '');
            foreach (Artworks::images(self::arr($a['images'])) as $im) {
                if (!$im['public']) continue;
                $add('artwork', $a['id'], $im['src'], $im['caption'] ?? '', (string) $a['title'], $who, (string) ($a['series'] ?? ''), $a['updated_at'], 'artwork.html?slug=' . rawurlencode($a['slug']));
            }
        }
        // Exhibitions, the commission portfolio and the gallery's own posts.
        foreach (['exhibition' => 'exhibitions', 'commission' => 'commissions', 'gallery' => 'gallery'] as $source => $coll) {
            foreach (Db::all("SELECT id, slug, title, cover, gallery, data, publish_at, created_at FROM entries WHERE collection = ? AND $live ORDER BY publish_at DESC, created_at DESC", [$coll]) as $e) {
                $d = self::arr($e['data']);
                $artists = is_array($d['artists'] ?? null) ? implode(', ', $d['artists']) : (string) ($d['artists'] ?? '');
                $href = $source === 'exhibition' ? 'exhibitions.html#' . $e['slug'] : ($source === 'commission' ? 'commissions.html?p=' . rawurlencode($e['slug']) . '#portfolio' : 'gallery.html');
                $date = $e['publish_at'] ?? $e['created_at'];
                $add($source, $e['id'], $e['cover'], $source === 'gallery' ? (string) $e['title'] : '', (string) $e['title'], $artists, $source === 'gallery' ? '' : (string) $e['title'], $date, $href);
                foreach (self::arr($e['gallery']) as $g) {
                    $src = is_array($g) ? ($g['src'] ?? '') : $g;
                    $add($source, $e['id'], $src, is_array($g) ? (string) ($g['caption'] ?? '') : '', (string) $e['title'], $artists, $source === 'gallery' ? '' : (string) $e['title'], $date, $href);
                }
            }
        }
        // Collaborators with "gallery" on.
        foreach (Db::all("SELECT id, slug, name, photos, works, updated_at FROM collaborators WHERE status = 'published' AND art_gallery = 1 ORDER BY sort, name") as $c) {
            foreach ([...self::arr($c['photos']), ...self::arr($c['works'])] as $p) {
                if (!is_array($p) || (array_key_exists('public', $p) && !$p['public'])) continue;
                $add('collaborator', $c['id'], $p['src'] ?? '', (string) ($p['caption'] ?? ''), (string) $c['name'], (string) $c['name'], (string) $c['name'], $c['updated_at'], 'collaborator.html?slug=' . rawurlencode($c['slug']));
            }
        }
        return $out;
    }

    /** The pictures with CRDC's choices applied, sorted. */
    private static function merged(bool $withHidden): array
    {
        $found = self::collect();
        $saved = [];
        foreach (Db::all('SELECT id, src_hash, caption, hidden, featured, sort FROM gallery_items') as $r) $saved[$r['src_hash']] = $r;
        $items = [];
        foreach ($found as $h => $it) {
            $s = $saved[$h] ?? null;
            if ($s && $s['hidden'] && !$withHidden) continue;
            $items[] = $it + ['id' => $s['id'] ?? null, 'hidden' => (bool) ($s['hidden'] ?? false), 'featured' => (bool) ($s['featured'] ?? false), 'sort' => (int) ($s['sort'] ?? 0),
                'own_caption' => $s['caption'] ?? null, 'shown_caption' => ($s['caption'] ?? '') !== '' ? $s['caption'] : $it['caption']];
        }
        usort($items, fn($a, $b) => [$b['featured'], $a['sort'] === 0 ? PHP_INT_MAX : $a['sort'], (string) $b['date']] <=> [$a['featured'], $b['sort'] === 0 ? PHP_INT_MAX : $b['sort'], (string) $a['date']]);
        return $items;
    }

    private static function filter(array $items, array $b): array
    {
        foreach (['category' => 'source', 'artist' => 'artist', 'project' => 'project'] as $k => $col) {
            $v = is_string($b[$k] ?? null) ? trim($b[$k]) : '';
            if ($v !== '') $items = array_values(array_filter($items, fn($it) => $it[$col] === $v));
        }
        return $items;
    }

    private static function facets(array $items): array
    {
        $uniq = fn(string $k) => array_values(array_unique(array_filter(array_column($items, $k), fn($v) => $v !== '')));
        $cats = array_values(array_unique(array_column($items, 'source')));
        return ['categories' => array_map(fn($c) => ['key' => $c, 'label' => self::CATEGORIES[$c]], $cats), 'artists' => $uniq('artist'), 'projects' => $uniq('project')];
    }

    public static function list(array $b, bool $admin): array
    {
        $all = self::merged($admin);
        $items = self::filter($all, $b);
        $limit = max(1, min($admin ? 2000 : 200, (int) ($b['limit'] ?? 120))); $offset = max(0, (int) ($b['offset'] ?? 0));
        $page = array_slice($items, $offset, $limit);
        $pub = fn($it) => ['key' => $it['hash'], 'src' => $it['src'], 'caption' => $it['shown_caption'], 'title' => $it['title'], 'artist' => $it['artist'],
            'project' => $it['project'], 'category' => $it['source'], 'category_label' => $it['category'], 'featured' => $it['featured'], 'href' => $it['href']];
        return ['items' => array_map($admin ? fn($it) => $pub($it) + ['hidden' => $it['hidden'], 'own_caption' => $it['own_caption'], 'source_caption' => $it['caption']] : $pub, $page),
            'total' => count($items), 'facets' => self::facets($all)];
    }

    /** Staff: the gallery with hidden pictures; new pictures are recorded so CRDC's order and choices can be kept. */
    private static function adminList(array $b): array
    {
        if (!Ctx::isAdmin() && !Ctx::can('content.view')) self::raise('Not allowed', 403);
        self::sync();
        return self::list($b, true) + ['can_edit' => Ctx::isAdmin()];
    }

    /** Record pictures found for the first time (the picture stays where it is: only its address is kept). */
    public static function sync(): int
    {
        $n = 0;
        $have = array_flip(array_column(Db::all('SELECT src_hash FROM gallery_items'), 'src_hash'));
        foreach (self::collect() as $h => $it) {
            if (isset($have[$h])) continue;
            Db::run('INSERT IGNORE INTO gallery_items (id, source, source_id, src, src_hash) VALUES (?, ?, ?, ?, ?)', [Db::uuid(), $it['source'], $it['source_id'], $it['src'], $h]);
            $n++;
        }
        return $n;
    }

    private static function item(string $key): array
    {
        self::sync();
        $r = preg_match('/^[a-f0-9]{64}$/', $key) ? Db::one('SELECT * FROM gallery_items WHERE src_hash = ?', [$key]) : null;
        if (!$r) self::raise('That picture is not in the gallery', 404);
        return $r;
    }

    private static function update(array $b): array
    {
        if (!Ctx::isAdmin()) self::raise('Only the administrator changes the gallery', 403);
        $r = self::item((string) ($b['key'] ?? ''));
        $ch = [];
        if (array_key_exists('caption', $b)) { $c = trim(mb_substr((string) ($b['caption'] ?? ''), 0, 500)); $ch['caption'] = $c === '' ? null : $c; }
        foreach (['hidden', 'featured'] as $k) if (array_key_exists($k, $b)) $ch[$k] = filter_var($b[$k], FILTER_VALIDATE_BOOLEAN) ? 1 : 0;
        if (!$ch) self::raise('Nothing to change');
        Db::updateRow('gallery_items', 'id', $r['id'], $ch);
        Activity::log(['action' => 'gallery.update', 'section' => 'gallery', 'entity' => 'gallery_items', 'entity_id' => $r['id'],
            'old' => array_intersect_key($r, $ch), 'new' => $ch]);
        return ['ok' => true];
    }

    private static function order(array $keys): array
    {
        if (!Ctx::isAdmin()) self::raise('Only the administrator changes the gallery', 403);
        self::sync();
        $keys = array_values(array_unique(array_filter($keys, fn($k) => is_string($k) && preg_match('/^[a-f0-9]{64}$/', $k))));
        if (!$keys || count($keys) > 2000) self::raise('Send the pictures in their new order');
        Db::tx(function () use ($keys) {
            Db::run('UPDATE gallery_items SET sort = 0');
            foreach ($keys as $i => $k) Db::run('UPDATE gallery_items SET sort = ? WHERE src_hash = ?', [$i + 1, $k]);
        });
        Activity::log(['action' => 'gallery.order', 'section' => 'gallery', 'entity' => 'gallery_items', 'entity_id' => 'order', 'new' => ['count' => count($keys)]]);
        return ['ok' => true];
    }
}
