<?php
// FILE #1065 · API: pages created in the Design Studio (create, rename, publish, duplicate, delete, restore) · see docs/FILE-MAP.md
declare(strict_types=1);

namespace Crdc;

/**
 * functions/v1/pages
 *   get        (anyone)   one published page by its address: { slug, preview } -> { page }. A page that is not published is
 *                         returned only to people who may design pages, and only for the Design Studio's preview.
 *   list       (design)   every created page (drafts too) and, for the administrator, the deleted ones that can be restored
 *   create     (admin)    { title, description?, slug? } -> a new draft page with an empty design (heading only)
 *   update     (admin)    { id, title?, description?, status? (draft | published) }. The address never changes, so links keep working.
 *   duplicate  (admin)    { from: design id (home, about, page:<slug>…), title } -> a new draft page with a copy of that page's
 *                         published design: the sections added in the Design Studio, the heading's wording, colours and fonts.
 *                         What a built-in page draws from its records (artworks, posts, forms) is not copied.
 *   delete     (admin)    { id } marks the page deleted (visitors get "not found"); refused while a menu entry opens it
 *   restore    (admin)    { id } brings a deleted page back as a draft
 *
 * Built-in pages are never created or deleted here: they are part of the site (js/sitepages.js, Design::SITE_PAGES).
 * Their place in the menu is set in Site structure. Every change goes to the activity log (section 'design').
 */
final class Pages
{
    private static function raise(string $msg, int $status = 400): never
    {
        throw new HttpError($status, $msg, 'P0001');
    }

    public static function route(): never
    {
        $b = Http::json();
        Http::send(match ((string) ($b['action'] ?? '')) {
            'get' => self::get((string) ($b['slug'] ?? ''), (bool) ($b['preview'] ?? false)),
            'list' => self::list(),
            'create' => self::create($b),
            'update' => self::update($b),
            'duplicate' => self::duplicate($b),
            'delete' => self::delete((string) ($b['id'] ?? '')),
            'restore' => self::restore((string) ($b['id'] ?? '')),
            default => self::raise('Unknown action'),
        });
    }

    public static function validSlug(string $s): bool
    {
        return (bool) preg_match('/^[a-z0-9][a-z0-9-]{0,59}$/', $s);
    }

    private static function mayDesign(): bool
    {
        return Ctx::uid() !== null && (Ctx::isAdmin() || Ctx::can('design.view') || Ctx::can('design.edit'));
    }

    private static function adminOnly(): void
    {
        Ctx::requireUser();
        if (!Ctx::isAdmin()) self::raise('Only the administrator can create, rename, publish or delete pages', 403);
    }

    private static function text(mixed $v, int $max): ?string
    {
        if ($v === null) return null;
        $s = mb_substr(trim(preg_replace('/\s+/u', ' ', is_scalar($v) ? (string) $v : '') ?? ''), 0, $max);
        return $s === '' ? null : $s;
    }

    private static function slugify(string $s): string
    {
        $s = strtolower(trim($s));
        $s = preg_replace('/[^a-z0-9]+/', '-', iconv('UTF-8', 'ASCII//TRANSLIT//IGNORE', $s) ?: $s) ?? '';
        return trim(substr(trim($s, '-'), 0, 50), '-');
    }

    /** A free address: the wish, or the wish with -2, -3… Built-in page names are kept free too. */
    private static function freeSlug(string $wish): string
    {
        $base = self::slugify($wish) ?: 'page';
        $slug = $base;
        for ($i = 2; in_array($slug, Design::SITE_PAGES, true) || in_array($slug, ['home', 'index', 'artworks', 'gallery', 'studio', 'chitrankan-studio'], true)
            || Db::value('SELECT 1 FROM site_pages WHERE slug = ?', [$slug]); $i++) $slug = substr($base, 0, 55) . '-' . $i;
        return $slug;
    }

    private static function out(array $r): array
    {
        return ['id' => $r['id'], 'slug' => $r['slug'], 'title' => $r['title'], 'description' => $r['description'], 'status' => $r['status'],
            'copied_from' => $r['copied_from'], 'created_at' => $r['created_at'], 'updated_at' => $r['updated_at'], 'deleted_at' => $r['deleted_at'],
            'href' => 'page.html?p=' . $r['slug'], 'design' => 'page:' . $r['slug']];
    }

    private static function row(string $id, bool $lock = false): array
    {
        $r = Db::isUuid($id) ? Db::one('SELECT * FROM site_pages WHERE id = ?' . ($lock ? ' FOR UPDATE' : ''), [$id]) : null;
        return $r ?: self::raise('This page no longer exists', 404);
    }

    // --------------------------------------------------------------- read --
    private static function get(string $slug, bool $preview): array
    {
        $slug = strtolower($slug);
        $r = self::validSlug($slug) ? Db::one('SELECT * FROM site_pages WHERE slug = ?', [$slug]) : null;
        if (!$r || $r['status'] === 'deleted') self::raise('Page not found', 404);
        if ($r['status'] !== 'published' && !($preview && self::mayDesign())) self::raise('Page not found', 404);
        return ['page' => ['slug' => $r['slug'], 'title' => $r['title'], 'description' => $r['description'], 'status' => $r['status']]];
    }

    private static function list(): array
    {
        Ctx::requireUser();
        if (!self::mayDesign()) self::raise('You do not have permission to see the pages', 403);
        $rows = Db::all("SELECT * FROM site_pages WHERE status <> 'deleted' ORDER BY title");
        $deleted = Ctx::isAdmin() ? Db::all("SELECT * FROM site_pages WHERE status = 'deleted' ORDER BY deleted_at DESC LIMIT 50") : [];
        return ['pages' => array_map([self::class, 'out'], $rows), 'deleted' => array_map([self::class, 'out'], $deleted), 'is_admin' => Ctx::isAdmin()];
    }

    // -------------------------------------------------------------- write --
    private static function insert(string $title, ?string $desc, string $slug, ?string $from): array
    {
        $id = Db::uuid();
        Db::run("INSERT INTO site_pages (id, slug, title, description, status, copied_from, created_by, updated_by) VALUES (?, ?, ?, ?, 'draft', ?, ?, ?)",
            [$id, $slug, $title, $desc, $from, Ctx::uid(), Ctx::uid()]);
        return Db::one('SELECT * FROM site_pages WHERE id = ?', [$id]);
    }

    /** A new draft page for a saved design (api/lib/DesignLibrary.php); its design is put there by the caller, in the same transaction. */
    public static function make(string $title, string $from): array
    {
        self::adminOnly();
        $title = self::text($title, 120) ?? self::raise('Please give the page a name.');
        $r = self::insert($title, null, self::freeSlug($title), $from);
        Activity::log(['action' => 'page.create', 'section' => 'design', 'entity' => 'site_pages', 'entity_id' => $r['id'], 'new' => ['slug' => $r['slug'], 'title' => $title, 'from' => $from]]);
        return self::out($r);
    }

    private static function create(array $b): array
    {
        self::adminOnly();
        $title = self::text($b['title'] ?? null, 120) ?? self::raise('Please give the page a name.');
        $desc = self::text($b['description'] ?? null, 300);
        $r = Db::tx(fn() => self::insert($title, $desc, self::freeSlug((string) ($b['slug'] ?? '') ?: $title), null));
        Activity::log(['action' => 'page.create', 'section' => 'design', 'entity' => 'site_pages', 'entity_id' => $r['id'], 'new' => ['slug' => $r['slug'], 'title' => $title]]);
        return ['page' => self::out($r)];
    }

    private static function update(array $b): array
    {
        self::adminOnly();
        return Db::tx(function () use ($b) {
            $old = self::row((string) ($b['id'] ?? ''), true);
            if ($old['status'] === 'deleted') self::raise('Restore the page first.');
            $title = array_key_exists('title', $b) ? (self::text($b['title'], 120) ?? self::raise('Please give the page a name.')) : $old['title'];
            $desc = array_key_exists('description', $b) ? self::text($b['description'], 300) : $old['description'];
            $status = array_key_exists('status', $b) ? (string) $b['status'] : $old['status'];
            if (!in_array($status, ['draft', 'published'], true)) self::raise('Unknown status');
            Db::run('UPDATE site_pages SET title = ?, description = ?, status = ?, updated_by = ? WHERE id = ?', [$title, $desc, $status, Ctx::uid(), $old['id']]);
            $new = ['title' => $title, 'description' => $desc, 'status' => $status];
            Activity::log(['action' => $status !== $old['status'] ? ($status === 'published' ? 'page.publish' : 'page.unpublish') : 'page.update', 'section' => 'design',
                'entity' => 'site_pages', 'entity_id' => $old['id'], 'old' => array_intersect_key($old, $new), 'new' => $new, 'status' => $status]);
            return ['page' => self::out(Db::one('SELECT * FROM site_pages WHERE id = ?', [$old['id']]))];
        });
    }

    /** Design key of a design id (home, about, page:<slug>…), or null when it is not a page. */
    public static function keyOf(string $from): ?string
    {
        $key = $from === 'home' ? Design::KEY : 'design:' . $from;
        return Design::isKey($key) ? $key : null;
    }

    private static function duplicate(array $b): array
    {
        self::adminOnly();
        $from = (string) ($b['from'] ?? '');
        $key = self::keyOf($from) ?? self::raise('Unknown page to copy');
        $src = str_starts_with($from, 'page:') ? Db::one('SELECT * FROM site_pages WHERE slug = ?', [substr($from, 5)]) : null;
        $title = self::text($b['title'] ?? null, 120) ?? self::raise('Please give the new page a name.');
        $live = json_decode((string) (Db::value('SELECT value FROM site_settings WHERE `key` = ?', [$key]) ?? 'null'), true);
        $r = Db::tx(function () use ($title, $src, $from, $live) {
            $r = self::insert($title, $src['description'] ?? self::text($live['description'] ?? null, 300), self::freeSlug($title), $from);
            if (is_array($live) && $live) {
                // Keep the sections added in the Design Studio and the heading; leave out what the source page draws from its records.
                $live['sections'] = array_values(array_filter(is_array($live['sections'] ?? null) ? $live['sections'] : [],
                    fn($s) => is_array($s) && (($s['type'] ?? '') !== 'builtin' || ($s['key'] ?? '') === 'hero')));
                $d = Design::clean($live, 'page:' . $r['slug']);
                if ($d['sections']) {
                    $newKey = Design::CUSTOM_PREFIX . $r['slug'];
                    $val = json_encode($d, JSON_UNESCAPED_UNICODE | JSON_UNESCAPED_SLASHES);
                    Db::run('INSERT INTO site_settings (`key`, value, updated_by) VALUES (?, ?, ?)', [$newKey, $val, Ctx::uid()]);
                    Review::directWrite('create', 'site_settings', null, ['key' => $newKey, 'value' => $d]);
                }
            }
            return $r;
        });
        Activity::log(['action' => 'page.duplicate', 'section' => 'design', 'entity' => 'site_pages', 'entity_id' => $r['id'], 'new' => ['slug' => $r['slug'], 'title' => $title, 'from' => $from]]);
        return ['page' => self::out($r)];
    }

    private static function delete(string $id): array
    {
        self::adminOnly();
        $r = self::row($id);
        if ($r['status'] === 'deleted') return ['ok' => true];
        $menu = Db::value("SELECT title FROM site_categories WHERE href = ? OR href LIKE ? LIMIT 1", ['page.html?p=' . $r['slug'], 'page.html?p=' . $r['slug'] . '&%']);
        if ($menu) self::raise("The menu entry “{$menu}” opens this page. Remove it or point it elsewhere in Site structure first.");
        Db::run("UPDATE site_pages SET status = 'deleted', deleted_at = UTC_TIMESTAMP(6), updated_by = ? WHERE id = ?", [Ctx::uid(), $r['id']]);
        Activity::log(['action' => 'page.delete', 'section' => 'design', 'entity' => 'site_pages', 'entity_id' => $r['id'], 'old' => ['slug' => $r['slug'], 'title' => $r['title'], 'status' => $r['status']]]);
        return ['ok' => true];
    }

    private static function restore(string $id): array
    {
        self::adminOnly();
        $r = self::row($id);
        if ($r['status'] !== 'deleted') return ['page' => self::out($r)];
        Db::run("UPDATE site_pages SET status = 'draft', deleted_at = NULL, updated_by = ? WHERE id = ?", [Ctx::uid(), $r['id']]);
        Activity::log(['action' => 'page.restore', 'section' => 'design', 'entity' => 'site_pages', 'entity_id' => $r['id'], 'new' => ['slug' => $r['slug'], 'status' => 'draft']]);
        return ['page' => self::out(Db::one('SELECT * FROM site_pages WHERE id = ?', [$r['id']]))];
    }
}
