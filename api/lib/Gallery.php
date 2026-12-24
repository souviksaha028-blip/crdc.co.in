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
 *   showcase    (anyone)  the homepage slideshows CRDC picked (student and artist collaborators' work); administrator: { preview }
 *   showcase_candidates (administrator)  the works that may be picked
 *
 * Where pictures come from (only while that content is public):
 *   artwork       published artworks, public photographs; a collaborator's only with "gallery" on (Artworks::switches)
 *   exhibition    published exhibitions: cover and installation views
 *   commission    the published commission portfolio: cover and pictures
 *   collaborator  published collaborators with "gallery" on: public photographs and selected work
 *   student       published student work (account active, guardian's consent given where needed)
 *   gallery       the gallery's own posts (Admin → Content → Gallery)
 * Each picture also carries a group (founders, collaborators, students, or none) for the main filters.
 * A picture used in several places is shown once (the first place found keeps it).
 */
final class Gallery
{
    public const CATEGORIES = ['artwork' => 'Artwork', 'exhibition' => 'Exhibitions', 'commission' => 'Commissions', 'collaborator' => 'Collaborations', 'student' => 'Student collaborations', 'gallery' => 'Studio & process'];
    /** Whose work a picture shows (the gallery's main filters). Exhibitions, commissions and studio posts are only under "All". */
    public const GROUPS = ['founders' => 'Founders’ Artwork', 'collaborators' => 'Collaborators’ Artwork', 'students' => 'Student Collaborators’ Artwork'];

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
            'showcase' => self::showcase($b),
            'showcase_candidates' => self::showcaseCandidates(),
            default => throw new HttpError(400, 'Unknown action'),
        });
    }

    private static function hash(string $src): string { return hash('sha256', $src); }
    private static function arr(mixed $v): array { return is_array($v) ? $v : (is_string($v) ? (json_decode($v, true) ?: []) : []); }

    /** Every picture that may be shown now, in the order found, without duplicates. */
    public static function collect(): array
    {
        $out = [];
        $add = function (string $source, string $id, mixed $src, string $caption, string $title, string $artist, string $project, ?string $date, string $href, string $group = '') use (&$out) {
            $src = trim((string) $src);
            if ($src === '' || strlen($src) > 1000) return;
            $h = self::hash($src);
            if (isset($out[$h])) return;
            $out[$h] = ['hash' => $h, 'src' => $src, 'source' => $source, 'source_id' => $id, 'category' => self::CATEGORIES[$source],
                'caption' => mb_substr($caption, 0, 500), 'title' => $title, 'artist' => $artist, 'project' => $project, 'date' => $date, 'href' => $href, 'group' => $group];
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
                $add('artwork', $a['id'], $im['src'], $im['caption'] ?? '', (string) $a['title'], $who, (string) ($a['series'] ?? ''), $a['updated_at'], 'artwork.html?slug=' . rawurlencode($a['slug']), $a['collaborator_id'] ? 'collaborators' : 'founders');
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
                $add('collaborator', $c['id'], $p['src'] ?? '', (string) ($p['caption'] ?? ''), (string) $c['name'], (string) $c['name'], (string) $c['name'], $c['updated_at'], 'collaborator.html?slug=' . rawurlencode($c['slug']), 'collaborators');
            }
        }
        // Published studio work of student and artist collaborators: the same rule as the public student pages (Students::publicList).
        foreach (Db::all("SELECT p.id, p.slug, p.title, p.cover, p.media, p.published_at, s.display_name, s.kind AS who FROM student_posts p JOIN student_profiles s ON s.user_id = p.student_id
                WHERE p.status = 'published' AND s.status = 'active' ORDER BY p.published_at DESC") as $p) {
            $href = 'student-work.html?slug=' . rawurlencode($p['slug']);
            [$cat, $group] = $p['who'] === 'artist' ? ['collaborator', 'collaborators'] : ['student', 'students'];
            $add($cat, $p['id'], $p['cover'], '', (string) $p['title'], (string) $p['display_name'], '', $p['published_at'], $href, $group);
            foreach (self::arr($p['media']) as $m) {
                $src = is_array($m) ? ($m['src'] ?? '') : $m;
                if (!is_string($src) || !preg_match('/\.(jpe?g|png|webp|avif|gif)(\?|$)/i', $src)) continue;   // pictures only (no videos or documents)
                $add($cat, $p['id'], $src, is_array($m) ? (string) ($m['caption'] ?? '') : '', (string) $p['title'], (string) $p['display_name'], '', $p['published_at'], $href, $group);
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
        foreach (['group' => 'group', 'category' => 'source', 'artist' => 'artist', 'project' => 'project'] as $k => $col) {
            $v = is_string($b[$k] ?? null) ? trim($b[$k]) : '';
            if ($v !== '') $items = array_values(array_filter($items, fn($it) => $it[$col] === $v));
        }
        return $items;
    }

    private static function facets(array $items): array
    {
        $uniq = fn(string $k) => array_values(array_unique(array_filter(array_column($items, $k), fn($v) => $v !== '')));
        $cats = array_values(array_unique(array_column($items, 'source')));
        return ['groups' => array_values(array_map(fn($k) => ['key' => $k, 'label' => self::GROUPS[$k], 'count' => count(array_filter($items, fn($it) => $it['group'] === $k))], array_keys(self::GROUPS))),
            'categories' => array_map(fn($c) => ['key' => $c, 'label' => self::CATEGORIES[$c]], $cats), 'artists' => $uniq('artist'), 'projects' => $uniq('project')];
    }

    public static function list(array $b, bool $admin): array
    {
        $all = self::merged($admin);
        $items = self::filter($all, $b);
        $limit = max(1, min($admin ? 2000 : 200, (int) ($b['limit'] ?? 120))); $offset = max(0, (int) ($b['offset'] ?? 0));
        $page = array_slice($items, $offset, $limit);
        $pub = fn($it) => ['key' => $it['hash'], 'src' => $it['src'], 'caption' => $it['shown_caption'], 'title' => $it['title'], 'artist' => $it['artist'],
            'project' => $it['project'], 'category' => $it['source'], 'category_label' => $it['category'], 'group' => $it['group'], 'featured' => $it['featured'], 'href' => $it['href']];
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

    // ===================================================== homepage slideshows (third addendum §14) ==
    // site_settings 'home_showcase' = { students: {published, interval, transition, items: [post ids]},
    //                                   artists:  {published, interval, transition, items: [artwork ids]} }
    // CRDC picks a few works for each; nothing is added automatically. Every pick is checked again each
    // time it is shown, so work that is unpublished, held or no longer public drops out by itself.
    public const SHOWCASE = 'home_showcase';
    public const SHOWCASE_MAX = 6;
    private const SHOW_GROUPS = ['students', 'artists'];

    /** The setting as stored: only known keys, real ids, sensible timings (Hooks::cleanSetting). */
    public static function cleanShowcase(mixed $v): array
    {
        $v = is_array($v) ? $v : [];
        $out = [];
        foreach (self::SHOW_GROUPS as $g) {
            $s = is_array($v[$g] ?? null) ? $v[$g] : [];
            $ids = [];
            foreach (is_array($s['items'] ?? null) ? $s['items'] : [] as $id) {
                if (is_string($id) && Db::isUuid($id) && !in_array($id, $ids, true)) $ids[] = $id;
                if (count($ids) >= self::SHOWCASE_MAX) break;
            }
            $out[$g] = ['published' => filter_var($s['published'] ?? false, FILTER_VALIDATE_BOOLEAN),
                'interval' => max(3, min(15, (int) ($s['interval'] ?? 5))),
                'transition' => in_array($s['transition'] ?? '', ['fade', 'slide'], true) ? $s['transition'] : 'fade',
                'items' => $ids];
        }
        return $out;
    }

    /** Works that may be picked: published studio work of students; collaborators' artwork and the published studio work of artists. */
    private static function eligible(string $group, ?array $ids = null): array
    {
        $in = ''; $args = [];
        if ($ids !== null) {
            if (!$ids) return [];
            $in = ' AND p.id IN (' . implode(',', array_fill(0, count($ids), '?')) . ')'; $args = $ids;
        }
        $out = [];
        {   // work from MY STUDIO
            $kind = $group === 'students' ? 'student' : 'artist';
            foreach (Db::all("SELECT p.id, p.slug, p.title, p.kind, p.discipline, p.cover, p.media, p.year, p.published_at, s.display_name FROM student_posts p
                    JOIN student_profiles s ON s.user_id = p.student_id WHERE p.status = 'published' AND s.status = 'active' AND s.kind = '$kind'$in ORDER BY p.published_at DESC LIMIT 300", $args) as $p) {
                $src = trim((string) $p['cover']);
                if ($src === '') foreach (self::arr($p['media']) as $m) { $m = is_array($m) ? ($m['src'] ?? '') : $m; if (is_string($m) && preg_match('/\.(jpe?g|png|webp|avif|gif)(\?|$)/i', $m)) { $src = $m; break; } }
                if ($src === '') continue;
                $out[$p['id']] = ['id' => $p['id'], 'src' => $src, 'title' => (string) $p['title'], 'artist' => (string) $p['display_name'],
                    'meta' => implode(' · ', array_filter([Students::KINDS[$p['kind']] ?? '', (string) ($p['discipline'] ?? ''), $p['year'] ? (string) $p['year'] : ''])),
                    'href' => 'student-work.html?slug=' . rawurlencode($p['slug'])];
            }
        }
        if ($group === 'artists') {
            $in = str_replace('p.id', 'a.id', $in);
            foreach (Db::all("SELECT a.id, a.slug, a.title, a.medium, a.dimensions, a.year, a.images, a.collaborator_id, c.name FROM artworks a JOIN collaborators c ON c.id = a.collaborator_id
                    WHERE a.status = 'published' AND c.status = 'published'$in ORDER BY a.sort, a.created_at DESC LIMIT 300", $args) as $a) {
                if (!Artworks::switches($a['collaborator_id'])['public']) continue;
                $imgs = array_values(array_filter(Artworks::images(self::arr($a['images'])), fn($im) => $im['public']));
                $cover = array_values(array_filter($imgs, fn($im) => $im['cover']))[0] ?? $imgs[0] ?? null;
                if (!$cover) continue;
                $out[$a['id']] = ['id' => $a['id'], 'src' => $cover['src'], 'title' => (string) $a['title'], 'artist' => (string) $a['name'],
                    'meta' => implode(' · ', array_filter([(string) ($a['medium'] ?? ''), (string) ($a['dimensions'] ?? ''), $a['year'] ? (string) $a['year'] : ''])),
                    'href' => 'artwork.html?slug=' . rawurlencode($a['slug'])];
            }
        }
        return $out;
    }

    /** Visitors: the published slideshows with their works, in CRDC's order. The administrator may preview unsaved choices. */
    private static function showcase(array $b): array
    {
        $preview = isset($b['preview']) && is_array($b['preview']);
        if ($preview && !Ctx::isAdmin()) self::raise('Only the administrator previews the slideshows', 403);
        $raw = $preview ? $b['preview'] : json_decode((string) (Db::value('SELECT value FROM site_settings WHERE `key` = ?', [self::SHOWCASE]) ?: '{}'), true);
        $set = self::cleanShowcase($raw);
        $out = [];
        foreach (self::SHOW_GROUPS as $g) {
            $s = $set[$g];
            if (!$s['published'] && !$preview) { $out[$g] = ['published' => false, 'items' => []]; continue; }
            $found = self::eligible($g, $s['items']);
            $out[$g] = ['published' => $s['published'], 'interval' => $s['interval'], 'transition' => $s['transition'],
                'items' => array_values(array_filter(array_map(fn($id) => $found[$id] ?? null, $s['items'])))];
        }
        return $out;
    }

    /** The administrator: what can be picked for each slideshow. */
    private static function showcaseCandidates(): array
    {
        if (!Ctx::isAdmin()) self::raise('Only the administrator chooses the homepage slideshows', 403);
        return ['students' => array_values(self::eligible('students')), 'artists' => array_values(self::eligible('artists')), 'max' => self::SHOWCASE_MAX];
    }
}
