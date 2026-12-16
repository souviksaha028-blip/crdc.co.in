<?php
// FILE #1041 · API: site structure (main headings, subheadings, website menu, category pages) · see docs/FILE-MAP.md
declare(strict_types=1);

namespace Crdc;

/**
 * functions/v1/structure
 *   nav          (anyone)  the website menu: published main headings and subheadings marked "in menu"
 *   category     (anyone)  one published category by slug, with its heading, sub-categories and SEO text
 *   tree         (staff)   every row, drafts included, with how many posts each holds
 *   save         create or change one row
 *   order        new order of the rows under one parent: { parent_id, ids: [...] }
 *   delete       remove a row the administrator added (never a built-in one, never one with posts or sub-rows)
 *
 * Who may change what (checked here, whatever the screen shows):
 *   - The administrator: everything.
 *   - Staff with "content.categories": add rows as drafts, and change their own drafts.
 *     Publishing, hiding from the menu or changing a published row is the administrator's.
 * Every change is written to the activity log by the functions router.
 */
final class Structure
{
    public const FOLDERS = ['research', 'art', 'institution', 'learn'];
    private const KINDS = ['heading', 'page', 'posts', 'link'];

    private static function raise(string $msg, int $status = 400): never
    {
        throw new HttpError($status, $msg, 'P0001');
    }

    public static function route(): never
    {
        $b = Http::json();
        Http::send(match ((string) ($b['action'] ?? '')) {
            'nav' => self::nav(),
            'category' => self::category((string) ($b['slug'] ?? '')),
            'tree' => self::tree(),
            'save' => self::save(is_array($b['row'] ?? null) ? $b['row'] : []),
            'order' => self::order($b),
            'delete' => self::delete((string) ($b['id'] ?? '')),
            default => self::raise('Unknown action'),
        });
    }

    // ------------------------------------------------------------ helpers --
    private static function rows(bool $publicOnly): array
    {
        $sql = 'SELECT * FROM site_categories' . ($publicOnly ? " WHERE status = 'published'" : '') . ' ORDER BY sort, title';
        return Db::all($sql);
    }

    private static function staffOnly(): void
    {
        Ctx::requireUser();
        if (!Ctx::isStaff()) self::raise('Only CRDC staff can see the site structure', 403);
    }

    private static function mayEdit(): bool
    {
        return Ctx::isAdmin() || Ctx::can('content.categories');
    }

    /** Public link of a row: pages and links keep their own address; post lists open the category page. */
    public static function hrefOf(array $r): ?string
    {
        return match ($r['kind']) {
            'page', 'link' => $r['href'] ?: null,
            'posts' => 'topic.html?c=' . rawurlencode((string) $r['slug']),
            default => $r['href'] ?: null,
        };
    }

    private static function text(mixed $v, int $max): ?string
    {
        if ($v === null) return null;
        $s = mb_substr(trim(is_scalar($v) ? (string) $v : ''), 0, $max);
        return $s === '' ? null : $s;
    }

    private static function slug(string $s): string
    {
        $s = strtolower(trim($s));
        $s = preg_replace('/[^a-z0-9]+/', '-', iconv('UTF-8', 'ASCII//TRANSLIT//IGNORE', $s) ?: $s) ?? '';
        return trim(substr(trim($s, '-'), 0, 80), '-');
    }

    /** A site page (file name, optional ?query / #hash) or a full https:// address. Nothing else. */
    private static function href(?string $h, string $kind): ?string
    {
        if ($h === null) return null;
        if ($kind === 'link') {
            if (!preg_match('~^https://[^\s<>"\']+$~i', $h) && !preg_match('~^[a-z0-9-]+\.html([?#][^\s<>"\']*)?$~i', $h)) self::raise('A link must be a page of this site (e.g. research.html) or start with https://');
            return $h;
        }
        if (!preg_match('~^[a-z0-9-]+\.html([?#][^\s<>"\']*)?$~i', $h)) self::raise('A page must be a page of this site, e.g. research.html');
        return $h;
    }

    // ---------------------------------------------------------------- nav --
    /** The menu in the same shape the site used before: [{label, href?, note?, children?}]. */
    private static function nav(): array
    {
        $rows = self::rows(true);
        $kids = [];
        foreach ($rows as $r) if ($r['parent_id']) $kids[$r['parent_id']][] = $r;
        $out = [];
        foreach ($rows as $r) {
            if ($r['parent_id'] || !(int) $r['in_nav']) continue;
            $children = [];
            foreach ($kids[$r['id']] ?? [] as $c) {
                if (!(int) $c['in_nav'] || !($h = self::hrefOf($c))) continue;
                $children[] = ['label' => $c['title'], 'href' => $h, 'note' => $c['nav_note'] ?? ''];
            }
            $own = self::hrefOf($r);
            if ($children) $out[] = ['label' => $r['title'], 'children' => $children];
            elseif ($own) $out[] = ['label' => $r['title'], 'href' => $own];
        }
        return ['nav' => $out, 'source' => 'structure'];
    }

    // ----------------------------------------------------------- category --
    private static function category(string $slug): array
    {
        $r = $slug !== '' ? Db::one("SELECT * FROM site_categories WHERE slug = ? AND status = 'published'", [$slug]) : null;
        if (!$r) self::raise('This page could not be found', 404);
        $parent = $r['parent_id'] ? Db::one("SELECT id, title, slug, kind, href FROM site_categories WHERE id = ? AND status = 'published'", [$r['parent_id']]) : null;
        $children = Db::all("SELECT id, title, slug, kind, href, nav_note, description FROM site_categories WHERE parent_id = ? AND status = 'published' ORDER BY sort, title", [$r['id']]);
        $pub = fn(array $x) => ['id' => $x['id'], 'title' => $x['title'], 'slug' => $x['slug'], 'kind' => $x['kind'], 'href' => self::hrefOf($x), 'note' => $x['nav_note'] ?? null, 'description' => $x['description'] ?? null];
        return ['category' => [
            'id' => $r['id'], 'title' => $r['title'], 'slug' => $r['slug'], 'kind' => $r['kind'], 'description' => $r['description'],
            'collection' => $r['collection'], 'href' => self::hrefOf($r),
            'seo_title' => $r['seo_title'] ?: $r['title'], 'seo_description' => $r['seo_description'] ?: $r['nav_note'],
            'parent' => $parent ? $pub($parent) : null, 'children' => array_map($pub, $children),
        ]];
    }

    // --------------------------------------------------------------- tree --
    private static function tree(): array
    {
        self::staffOnly();
        $counts = [];
        foreach (Db::all('SELECT category_id, COUNT(*) n FROM entries WHERE category_id IS NOT NULL GROUP BY category_id') as $c) $counts[$c['category_id']] = (int) $c['n'];
        foreach (Db::all('SELECT collection, COUNT(*) n FROM entries GROUP BY collection') as $c) $counts['c:' . $c['collection']] = (int) $c['n'];
        $rows = array_map(function ($r) use ($counts) {
            $r = Db::out('site_categories', $r);
            $r['posts'] = $r['collection'] ? ($counts['c:' . $r['collection']] ?? 0) : ($counts[$r['id']] ?? 0);
            $r['public_href'] = self::hrefOf($r);
            return $r;
        }, self::rows(false));
        return ['rows' => $rows, 'can_edit' => self::mayEdit(), 'is_admin' => Ctx::isAdmin()];
    }

    // --------------------------------------------------------------- save --
    private static function save(array $in): array
    {
        Ctx::requireUser();
        if (!self::mayEdit()) self::raise('You do not have permission to change the site structure', 403);
        $admin = Ctx::isAdmin();
        return Db::tx(function () use ($in, $admin) {
            $id = is_string($in['id'] ?? null) && Db::isUuid($in['id']) ? $in['id'] : null;
            $old = $id ? Db::one('SELECT * FROM site_categories WHERE id = ? FOR UPDATE', [$id]) : null;
            if ($id && !$old) self::raise('This category no longer exists', 404);
            if ($old && !$admin && ($old['status'] !== 'draft' || $old['created_by'] !== Ctx::uid())) self::raise('Only the administrator can change a published category. You can add new ones as drafts.', 403);

            $title = self::text($in['title'] ?? ($old['title'] ?? null), 120) ?? self::raise('Please give the category a name.');
            $kind = (string) ($in['kind'] ?? ($old['kind'] ?? 'posts'));
            if (!in_array($kind, self::KINDS, true)) self::raise('Unknown category type');
            if ($old && (int) $old['builtin'] && $kind !== $old['kind']) self::raise('The type of a built-in category cannot change.');

            $parent = array_key_exists('parent_id', $in) ? (is_string($in['parent_id']) && $in['parent_id'] !== '' ? $in['parent_id'] : null) : ($old['parent_id'] ?? null);
            if ($old && $old['folder'] && $parent !== null) self::raise('The four main folders stay at the top level.');
            if ($parent !== null) {
                $p = Db::isUuid($parent) ? Db::one('SELECT id, parent_id FROM site_categories WHERE id = ?', [$parent]) : null;
                if (!$p) self::raise('The heading it goes under no longer exists.');
                // never under itself or one of its own sub-categories
                for ($walk = $p, $n = 0; $walk && $n < 20; $n++) {
                    if ($old && $walk['id'] === $old['id']) self::raise('A category cannot go under itself or one of its own sub-categories.');
                    $walk = $walk['parent_id'] ? Db::one('SELECT id, parent_id FROM site_categories WHERE id = ?', [$walk['parent_id']]) : null;
                }
            }
            if ($parent === null && $kind === 'posts' && !$old) $kind = 'heading';   // a new main heading starts as a heading

            $slug = self::slug((string) ($in['slug'] ?? '') ?: $title);
            if ($slug === '') self::raise('Please give the category a web address (letters and numbers).');
            if ($old && (int) $old['builtin']) $slug = $old['slug'];                   // built-in addresses are linked from other pages
            $base = $slug;
            for ($i = 2; Db::value('SELECT 1 FROM site_categories WHERE slug = ? AND id <> ?', [$slug, $id ?? '']); $i++) $slug = substr($base, 0, 76) . '-' . $i;

            $href = $kind === 'page' || $kind === 'link' ? self::href(self::text($in['href'] ?? ($old['href'] ?? null), 300), $kind) : null;
            if ($kind === 'link' && !$href) self::raise('Please give the address this link opens.');
            if ($kind === 'page' && !$href) self::raise('Please choose the page this opens.');

            $status = (string) ($in['status'] ?? ($old['status'] ?? 'draft'));
            if (!in_array($status, ['draft', 'published'], true)) $status = 'draft';
            if (!$admin) $status = 'draft';
            $inNav = (int) (array_key_exists('in_nav', $in) ? (bool) $in['in_nav'] : ($old ? (bool) $old['in_nav'] : true));

            $row = [
                'parent_id' => $parent, 'title' => $title, 'slug' => $slug, 'kind' => $kind, 'href' => $href,
                'nav_note' => self::text($in['nav_note'] ?? ($old['nav_note'] ?? null), 160),
                'description' => self::text($in['description'] ?? ($old['description'] ?? null), 4000),
                'in_nav' => $inNav, 'status' => $status,
                'seo_title' => self::text($in['seo_title'] ?? ($old['seo_title'] ?? null), 160),
                'seo_description' => self::text($in['seo_description'] ?? ($old['seo_description'] ?? null), 300),
            ];
            if ($old) {
                $sets = implode(', ', array_map(fn($k) => "`$k` = ?", array_keys($row)));
                Db::run("UPDATE site_categories SET $sets WHERE id = ?", [...array_values($row), $id]);
            } else {
                $id = Db::uuid();
                $sort = (int) Db::value('SELECT COALESCE(MAX(sort), 0) + 10 FROM site_categories WHERE ' . ($parent ? 'parent_id = ?' : 'parent_id IS NULL'), $parent ? [$parent] : []);
                Db::run('INSERT INTO site_categories (id, parent_id, title, slug, kind, href, nav_note, description, in_nav, status, seo_title, seo_description, sort, created_by)
                         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)', [$id, $parent, $title, $slug, $kind, $href, $row['nav_note'], $row['description'], $inNav, $status,
                    $row['seo_title'], $row['seo_description'], $sort, Ctx::uid()]);
            }
            Activity::log(['action' => $old ? 'structure.update' : 'structure.create', 'section' => 'structure', 'entity' => 'site_categories', 'entity_id' => $id,
                'old' => $old ? array_intersect_key($old, $row) : null, 'new' => $row, 'status' => $status]);
            return ['row' => Db::out('site_categories', Db::one('SELECT * FROM site_categories WHERE id = ?', [$id]))];
        });
    }

    // -------------------------------------------------------------- order --
    private static function order(array $b): array
    {
        Ctx::requireUser();
        if (!Ctx::isAdmin()) self::raise('Only the administrator can reorder the site structure', 403);
        $parent = is_string($b['parent_id'] ?? null) && $b['parent_id'] !== '' ? $b['parent_id'] : null;
        $ids = array_values(array_filter(is_array($b['ids'] ?? null) ? $b['ids'] : [], fn($x) => is_string($x) && Db::isUuid($x)));
        $current = array_column(Db::all('SELECT id FROM site_categories WHERE ' . ($parent ? 'parent_id = ?' : 'parent_id IS NULL'), $parent ? [$parent] : []), 'id');
        if (count($ids) !== count($current) || array_diff($current, $ids)) self::raise('The list changed meanwhile. Please reload and try again.', 409);
        Db::tx(function () use ($ids) { foreach ($ids as $i => $id) Db::run('UPDATE site_categories SET sort = ? WHERE id = ?', [($i + 1) * 10, $id]); });
        Activity::log(['action' => 'structure.order', 'section' => 'structure', 'entity' => 'site_categories', 'entity_id' => $parent ?? 'top', 'new' => ['order' => $ids]]);
        return ['ok' => true];
    }

    // ------------------------------------------------------------- delete --
    private static function delete(string $id): array
    {
        Ctx::requireUser();
        $r = Db::isUuid($id) ? Db::one('SELECT * FROM site_categories WHERE id = ?', [$id]) : null;
        if (!$r) self::raise('This category no longer exists', 404);
        $ownDraft = $r['status'] === 'draft' && $r['created_by'] === Ctx::uid() && Ctx::can('content.categories');
        if (!Ctx::isAdmin() && !$ownDraft) self::raise('Only the administrator can delete this category', 403);
        if ((int) $r['builtin']) self::raise('Built-in categories cannot be deleted. You can hide them from the menu or unpublish them instead.');
        if (Db::value('SELECT 1 FROM site_categories WHERE parent_id = ? LIMIT 1', [$id])) self::raise('Move or delete its sub-categories first.');
        $n = (int) Db::value('SELECT COUNT(*) FROM entries WHERE category_id = ?', [$id]);
        if ($n) self::raise("It still holds $n post(s). Move them to another category first.");
        Db::run('DELETE FROM site_categories WHERE id = ?', [$id]);
        Activity::log(['action' => 'structure.delete', 'section' => 'structure', 'entity' => 'site_categories', 'entity_id' => $id, 'old' => $r]);
        return ['ok' => true];
    }

    // ------------------------------------------------------------- set-up --
    /**
     * Fill site_categories from database/mysql/structure_seed.php: only rows that are missing (matched
     * by slug), so a renamed or moved row is left as the administrator set it. Existing posts of the
     * built-in content types keep their type; posts are tied to a category by entries.category_id
     * only for categories the administrator adds. The names follow the CRDC master plan (2026-12);
     * the older Settings → Navigation list is kept only as a fallback. Returns the number of rows added.
     */
    public static function seed(\PDO $pdo): int
    {
        $uuid = function (): string { $b = random_bytes(16); $b[6] = chr((ord($b[6]) & 0x0f) | 0x40); $b[8] = chr((ord($b[8]) & 0x3f) | 0x80); return vsprintf('%s%s-%s-%s-%s-%s%s%s', str_split(bin2hex($b), 4)); };
        $find = $pdo->prepare('SELECT id FROM site_categories WHERE slug = ?');
        $ins = $pdo->prepare('INSERT INTO site_categories (id, parent_id, folder, title, slug, nav_note, kind, href, collection, admin_href, sort, in_nav, status, builtin)
                              VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 1, \'published\', 1)');
        $n = 0;
        foreach (require dirname(__DIR__, 2) . '/database/mysql/structure_seed.php' as $i => $top) {
            $find->execute([$top['slug']]);
            $topId = $find->fetchColumn();
            if (!$topId) {
                $topId = $uuid();
                $kind = empty($top['children']) ? 'page' : 'heading';
                $ins->execute([$topId, null, $top['folder'] ?? null, $top['title'], $top['slug'], null, $kind, $top['href'] ?? null, null, $top['admin'] ?? null, ($i + 1) * 10]);
                $n++;
            }
            foreach ($top['children'] as $j => [$slug, $title, $kind, $href, $coll, $admin, $note]) {
                $find->execute([$slug]);
                if ($find->fetchColumn()) continue;
                $ins->execute([$uuid(), $topId, null, $title, $slug, $note ?: null, $kind, $href, $coll, $admin, ($j + 1) * 10]);
                $n++;
            }
        }
        return $n;
    }
}
