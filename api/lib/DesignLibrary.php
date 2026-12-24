<?php
// FILE #1067 · API: Saved Designs of the Design Studio (page drafts, page templates and published versions in one library) · see docs/FILE-MAP.md
declare(strict_types=1);

namespace Crdc;

/**
 * functions/v1/studio, actions library_* (people who may use the Design Studio; checked in Studio::route)
 *
 * A design in the library is named by its ref:
 *   saved:<id>      a whole page design kept under a name (design_saved): a draft (its maker's only) or a template (everybody
 *                   who designs may use it; its maker and the administrator may change it)
 *   draft:<page>    the person's own autosaved working draft of a page (design_drafts)
 *   rev:<id>        a design saved for approval (content_revisions): one's own, and for the administrator the submitted ones
 *   version:<n>     a published state of a page (content_versions). Never changed here: a name can be given, and it can be
 *                   taken out of the library, but the version history keeps it
 *   live:<page>     the published design of a page that has no version history yet
 *
 *   library                                  -> { designs, deleted } without the designs' data
 *   library_get     { ref, page? }           -> { design }; with page: as it would be on that page (fit)
 *   library_save    { id?, kind, name, page, data, version, force? } -> { design } or { conflict, design }
 *   library_copy    { ref, kind, name }      -> { design }: a new draft or template with the same design
 *   library_rename  { ref, name }, library_delete { ref }, library_restore { ref }
 *   library_apply   { ref, page, how, title?, keep_name? }: how = draft (the person's working draft of that page; a draft
 *                   already there is kept in the library first), live (administrator: published at once, the page before it
 *                   stays in the version history), saved (a new saved draft for that page) or new (administrator: a new page)
 *
 * Reading, opening and previewing never change anything.
 */
final class DesignLibrary
{
    private const MAX_BYTES = 2_000_000;
    private const MAX_SAVED = 1000;
    private const MAX_VERSIONS = 400;
    private const OPEN = ['draft', 'changes_requested', 'withdrawn', 'pending'];

    private static function raise(string $msg, int $status = 400): never
    {
        throw new HttpError($status, $msg, $status === 403 ? '42501' : 'P0001');
    }

    public static function handle(string $action, array $b): array
    {
        return match ($action) {
            'library' => self::list(),
            'library_get' => self::get($b),
            'library_save' => self::save($b),
            'library_copy' => self::copy($b),
            'library_rename' => self::rename($b),
            'library_delete' => self::delete($b),
            'library_restore' => self::restore($b),
            'library_apply' => self::apply($b),
            default => self::raise('Unknown action'),
        };
    }

    private static function mayEdit(): void
    {
        if (!Ctx::isAdmin() && !Ctx::can('design.edit')) self::raise('Changing the design needs “Design Studio: edit” from the administrator', 403);
    }

    private static function adminOnly(string $what): void
    {
        if (!Ctx::isAdmin()) self::raise("Only the administrator can $what", 403);
    }

    private static function key(mixed $page): string
    {
        return Pages::keyOf(is_string($page) ? $page : '') ?? self::raise('Unknown page', 404);
    }

    private static function json(mixed $v): string
    {
        $s = json_encode($v, JSON_UNESCAPED_UNICODE | JSON_UNESCAPED_SLASHES | JSON_THROW_ON_ERROR);
        if (strlen($s) > self::MAX_BYTES) self::raise('This design is too large to save', 413);
        return $s;
    }

    private static function name(mixed $v): string
    {
        $s = mb_substr(trim(preg_replace('/\s+/u', ' ', is_string($v) ? $v : '') ?? ''), 0, 80);
        return $s !== '' ? $s : self::raise('Please give the design a name.');
    }

    private static function kind(mixed $v): string
    {
        return in_array($v, ['draft', 'template'], true) ? $v : self::raise('Unknown kind of design');
    }

    private static function log(string $action, string $ref, ?string $name, array $more = []): void
    {
        Activity::log(['action' => $action, 'section' => 'design', 'entity' => 'design_saved', 'entity_id' => $ref, 'detail' => ['title' => $name] + $more]);
    }

    // -------------------------------------------------------------- list --
    /** The marks (own name, taken out of the library) of what is not kept in design_saved: ref => row. */
    private static function marks(): array
    {
        $o = [];
        foreach (Db::all('SELECT * FROM design_marks WHERE ref NOT LIKE ? OR ref LIKE ?', ['draft:%', 'draft:' . Ctx::uid() . ':%']) as $r) $o[$r['ref']] = $r;
        return $o;
    }

    /** The name under which a ref is marked: a working draft belongs to one person. */
    private static function markOf(string $ref): string
    {
        return str_starts_with($ref, 'draft:') ? 'draft:' . Ctx::uid() . ':' . substr($ref, 6) : $ref;
    }

    private static function mineSaved(array $r): bool
    {
        return $r['kind'] === 'draft' ? (Ctx::isAdmin() && self::approved((string) $r['id'])) || ($r['created_by'] === Ctx::uid() && (Ctx::isAdmin() || Ctx::can('design.edit')))
            : Ctx::isAdmin() || ($r['created_by'] === Ctx::uid() && Ctx::can('design.edit'));
    }

    /** Staff work the administrator approved and saved as a draft (Trace.php): it belongs to every administrator. */
    private static function approved(string $id): bool
    {
        self::$traced ??= Ctx::isAdmin() ? Trace::savedMap() : [];
        return isset(self::$traced[$id]);
    }
    private static ?array $traced = null;

    /** Keep an approved design under a name, and put other content into one. Called by Review through Trace. */
    public static function keep(string $name, string $key, mixed $data): string
    {
        self::$traced = null;
        return self::insert('draft', $name, $key, $data)['row']['id'];
    }
    public static function replace(string $id, mixed $data): void
    {
        Db::run('UPDATE design_saved SET data = ?, version = version + 1, updated_at = UTC_TIMESTAMP(6) WHERE id = ?', [self::json($data), $id]);
    }

    private static function savedOut(array $r): array
    {
        $from = self::approved((string) $r['id']) ? ['trace' => self::$traced[$r['id']]] : [];
        return ['ref' => 'saved:' . $r['id'], 'type' => $r['kind'], 'name' => $r['name'], 'page' => Design::pageOf($r['design_key']), 'status' => 'saved',
            'version' => (int) $r['version'], 'created_at' => Db::isoOut((string) $r['created_at']), 'updated_at' => Db::isoOut((string) $r['updated_at']),
            'by' => $r['by_name'] ?? null, 'may_change' => self::mineSaved($r), 'may_delete' => self::mineSaved($r)] + $from;
    }

    private static function list(): array
    {
        $me = Ctx::uid();
        $admin = Ctx::isAdmin();
        $edit = $admin || Ctx::can('design.edit');
        $marks = self::marks();
        $all = [];
        $gone = [];
        foreach (Db::all('SELECT s.id, s.name, s.kind, s.design_key, s.version, s.created_by, s.deleted_at, s.created_at, s.updated_at, p.full_name AS by_name
                          FROM design_saved s LEFT JOIN profiles p ON p.id = s.created_by WHERE s.kind = ? OR s.created_by = ? OR (? = 1 AND s.id IN (SELECT saved_id FROM approved_drafts WHERE saved_id IS NOT NULL)) ORDER BY s.updated_at DESC', ['template', $me, $admin ? 1 : 0]) as $r) {
            if ($r['deleted_at'] === null) $all[] = self::savedOut($r);
            elseif (self::mineSaved($r)) $gone[] = self::savedOut($r);
        }
        foreach (Db::all('SELECT design_key, version, created_at, updated_at FROM design_drafts WHERE user_id = ?', [$me]) as $r) {
            $page = Design::pageOf($r['design_key']);
            $all[] = ['ref' => 'draft:' . $page, 'type' => 'draft', 'name' => $marks[self::markOf('draft:' . $page)]['name'] ?? null, 'page' => $page, 'status' => 'autosaved', 'version' => (int) $r['version'],
                'created_at' => Db::isoOut((string) $r['created_at']), 'updated_at' => Db::isoOut((string) $r['updated_at']), 'by' => null, 'may_change' => $edit, 'may_delete' => $edit];
        }
        // Designs saved or submitted for approval: one's own, and for the administrator those that wait for a decision.
        foreach (Db::all("SELECT r.id, r.target_id, r.status, r.author_id, r.created_at, r.updated_at, p.full_name AS by_name FROM content_revisions r LEFT JOIN profiles p ON p.id = r.author_id
                          WHERE r.kind = 'site_settings' AND r.target_id LIKE 'design:%' AND ((r.author_id = ? AND r.status IN ('draft','changes_requested','withdrawn','pending')) OR (? = 1 AND r.status = 'pending'))
                          ORDER BY r.updated_at DESC LIMIT 200", [$me, $admin ? 1 : 0]) as $r) {
            $own = $r['author_id'] === $me;
            $all[] = ['ref' => 'rev:' . $r['id'], 'type' => 'draft', 'name' => $marks['rev:' . $r['id']]['name'] ?? null, 'page' => Design::pageOf($r['target_id']), 'status' => $r['status'], 'version' => null,
                'created_at' => Db::isoOut((string) $r['created_at']), 'updated_at' => Db::isoOut((string) $r['updated_at']), 'by' => $r['by_name'], 'may_change' => $own, 'may_delete' => $own && $r['status'] !== 'pending'];
        }
        $seen = [];
        foreach (Db::all("SELECT v.id, v.target_id, v.action, v.created_at, p.full_name AS by_name FROM content_versions v LEFT JOIN profiles p ON p.id = v.actor_id
                          WHERE v.kind = 'site_settings' AND v.target_id LIKE 'design:%' ORDER BY v.id DESC LIMIT " . self::MAX_VERSIONS) as $r) {
            $first = !isset($seen[$r['target_id']]);
            $seen[$r['target_id']] = true;
            if ($r['action'] === 'deleted') continue;   // the design was taken away: what was there is the version before
            $ref = 'version:' . $r['id'];
            $at = Db::isoOut((string) $r['created_at']);
            $v = ['ref' => $ref, 'type' => 'published', 'name' => $marks[$ref]['name'] ?? null, 'page' => Design::pageOf($r['target_id']), 'status' => $first ? 'live' : 'earlier', 'version' => (int) $r['id'],
                'created_at' => $at, 'updated_at' => $at, 'by' => $r['by_name'], 'may_change' => $admin, 'may_delete' => $admin && !$first];
            if (!$first && ($marks[$ref]['deleted_at'] ?? null) !== null) { if ($admin) $gone[] = $v; } else $all[] = $v;
        }
        // Published before the version history existed, and never changed since.
        foreach (Db::all("SELECT s.`key`, s.updated_at FROM site_settings s WHERE s.`key` LIKE 'design:%' AND NOT EXISTS (SELECT 1 FROM content_versions v WHERE v.kind = 'site_settings' AND v.target_id = s.`key`)") as $r) {
            $at = Db::isoOut((string) $r['updated_at']);
            $all[] = ['ref' => 'live:' . Design::pageOf($r['key']), 'type' => 'published', 'name' => null, 'page' => Design::pageOf($r['key']), 'status' => 'live', 'version' => null, 'created_at' => $at, 'updated_at' => $at,
                'by' => null, 'may_change' => false, 'may_delete' => false];
        }
        // Created pages: their names, also of deleted ones (their designs can still be used elsewhere).
        $pages = [];
        foreach (Db::all('SELECT slug, title, status FROM site_pages') as $r) $pages['page:' . $r['slug']] = $r;
        $fill = function (array $x) use ($pages) {
            if (str_starts_with($x['page'], 'page:')) { $p = $pages[$x['page']] ?? null; $x['page_name'] = $p['title'] ?? substr($x['page'], 5); $x['page_gone'] = !$p || $p['status'] === 'deleted'; }
            return $x;
        };
        return ['designs' => array_map($fill, $all), 'deleted' => array_map($fill, array_slice($gone, 0, 100)), 'is_admin' => $admin, 'may_edit' => $edit];
    }

    // -------------------------------------------------------------- read --
    /** One design by its ref, with its data, after checking that the person may see it. */
    private static function find(mixed $ref, bool $deletedToo = false): array
    {
        $ref = is_string($ref) ? $ref : '';
        [$t, $id] = explode(':', $ref, 2) + ['', ''];
        $gone = fn() => self::raise('This design no longer exists', 404);
        $marked = fn() => Db::value('SELECT name FROM design_marks WHERE ref = ?', [self::markOf($ref)]);
        if ($t === 'saved') {
            $r = Db::isUuid($id) ? Db::one('SELECT * FROM design_saved WHERE id = ?' . ($deletedToo ? '' : ' AND deleted_at IS NULL'), [$id]) : null;
            if (!$r || ($r['kind'] === 'draft' && $r['created_by'] !== Ctx::uid() && !self::approved($id))) $gone();
            return self::savedOut($r) + ['key' => $r['design_key'], 'data' => json_decode((string) $r['data'], true), 'row' => $r];
        }
        if ($t === 'draft') {
            $key = $id === 'home' ? Design::KEY : 'design:' . $id;   // also of a page deleted since
            $r = Db::one('SELECT * FROM design_drafts WHERE user_id = ? AND design_key = ?', [Ctx::uid(), $key]) ?: $gone();
            return ['ref' => $ref, 'type' => 'draft', 'status' => 'autosaved', 'name' => $marked(), 'page' => $id, 'version' => (int) $r['version'], 'key' => $key, 'data' => json_decode((string) $r['data'], true)];
        }
        if ($t === 'rev') {
            $r = Db::isUuid($id) ? Db::one("SELECT * FROM content_revisions WHERE id = ? AND kind = 'site_settings' AND target_id LIKE 'design:%'", [$id]) : null;
            if (!$r || !in_array($r['status'], self::OPEN, true) || ($r['author_id'] !== Ctx::uid() && !(Ctx::isAdmin() && $r['status'] === 'pending'))) $gone();
            return ['ref' => $ref, 'type' => 'draft', 'status' => $r['status'], 'name' => $marked(), 'page' => Design::pageOf($r['target_id']), 'version' => null, 'key' => $r['target_id'], 'data' => json_decode((string) $r['data'], true), 'author' => $r['author_id']];
        }
        if ($t === 'version') {
            $r = ctype_digit($id) ? Db::one("SELECT * FROM content_versions WHERE id = ? AND kind = 'site_settings' AND target_id LIKE 'design:%' AND action <> 'deleted'", [(int) $id]) : null;
            if (!$r) $gone();
            $newest = (int) Db::value("SELECT MAX(id) FROM content_versions WHERE kind = 'site_settings' AND target_id = ?", [$r['target_id']]) === (int) $id;
            return ['ref' => $ref, 'type' => 'published', 'status' => $newest ? 'live' : 'earlier', 'name' => $marked(), 'page' => Design::pageOf($r['target_id']), 'version' => (int) $id, 'key' => $r['target_id'],
                'data' => json_decode((string) $r['data'], true), 'updated_at' => Db::isoOut((string) $r['created_at'])];
        }
        if ($t === 'live') {
            $key = $id === 'home' ? Design::KEY : 'design:' . $id;
            if (!str_starts_with($key, 'design:')) $gone();
            return ['ref' => $ref, 'type' => 'published', 'status' => 'live', 'name' => null, 'page' => $id, 'version' => null, 'key' => $key, 'data' => self::live($key) ?? $gone()];
        }
        $gone();
    }

    private static function live(string $key): ?array
    {
        $v = json_decode((string) (Db::value('SELECT value FROM site_settings WHERE `key` = ?', [$key]) ?? 'null'), true);
        return is_array($v) && $v ? $v : null;
    }

    private static function out(array $d): array
    {
        unset($d['row'], $d['key'], $d['author']);
        if (is_array($d['data'] ?? null)) unset($d['data']['_restored_from']);
        if (str_starts_with($d['page'], 'page:')) $d['page_name'] = Db::value('SELECT title FROM site_pages WHERE slug = ?', [substr($d['page'], 5)]) ?? substr($d['page'], 5);
        return $d;
    }

    private static function get(array $b): array
    {
        $d = self::find($b['ref'] ?? '');
        if (isset($b['page'])) {
            $key = self::key($b['page']);
            [$d['data'], $d['left_out']] = self::fit($d, $key);
            $d['for'] = Design::pageOf($key);
        }
        return ['design' => self::out($d)];
    }

    // --------------------------------------------------------------- fit --
    /**
     * The design as it would be on a page: [data, what could not be taken along]. On its own page it stays exactly as it is.
     * On another page the colours, fonts, screen sizes, the added sections with everything in them and the heading's look
     * go along. What that page draws itself (its heading's words, artworks, forms, lists) stays that page's own: the
     * design's added sections are arranged around it.
     */
    private static function fit(array $d, string $key): array
    {
        $page = Design::pageOf($key);
        $src = is_array($d['data']) ? $d['data'] : [];
        unset($src['_restored_from']);
        if ($d['key'] === $key) return [Design::clean($src, $page), 0];
        $live = self::live($key) ?? [];
        $list = fn(mixed $v) => array_values(array_filter(is_array($v) ? $v : [], 'is_array'));
        $own = [];
        foreach ($list($live['sections'] ?? null) as $s) if (($s['type'] ?? '') === 'builtin') $own[(string) ($s['key'] ?? $s['id'] ?? '')] = $s;
        $there = Design::builtinOf($page);
        // the page's own sections in the order in which that page has them now; ones it does not mention yet go in their usual place
        $order = array_values(array_filter(array_keys($own), fn($k) => in_array($k, $there, true)));
        foreach ($there as $i => $k) if (!in_array($k, $order, true)) {
            $at = -1;
            foreach ($order as $j => $o) if (in_array($o, array_slice($there, 0, $i), true)) $at = $j;
            array_splice($order, $at + 1, 0, [$k]);
        }
        $has = fn(array $s) => ($s['type'] ?? '') === 'builtin' ? (string) ($s['key'] ?? $s['id'] ?? '') : null;
        $from = $list($src['sections'] ?? null);
        $shared = array_values(array_intersect($order, array_filter(array_map($has, $from))));
        $rest = array_values(array_diff($order, $shared));
        $put = function (string $k, ?array $like) use ($own) {
            $s = ($own[$k] ?? []) + ['id' => $k, 'type' => 'builtin', 'key' => $k, 'hidden' => false, 'locked' => false, 'content' => []];
            if ($like !== null) {
                $s['style'] = $like['style'] ?? [];
                if ($k === 'hero') {   // the design's height and picture; the page's own words
                    $c = is_array($like['content'] ?? null) ? $like['content'] : [];
                    $s['content'] = array_diff_key($c, ['eyebrow' => 1, 'title' => 1, 'text' => 1]) + array_intersect_key(is_array($s['content']) ? $s['content'] : [], ['eyebrow' => 1, 'title' => 1, 'text' => 1]);
                }
            }
            return $s;
        };
        $sections = [];
        $gone = [];
        foreach ($from as $s) {
            $k = $has($s);
            if ($k === null) $sections[] = $s;
            elseif (in_array($k, $shared, true)) $sections[] = $put($k, $s);
            else { $gone[$k] = true; if ($rest) $sections[] = $put(array_shift($rest), null); }   // this page's own content takes the place of the other page's
        }
        foreach ($rest as $k) {   // still to place: after the section it follows on this page
            $before = array_slice($order, 0, (int) array_search($k, $order, true));
            $at = -1;
            foreach ($sections as $j => $s) if (in_array($has($s), $before, true)) $at = $j;
            array_splice($sections, $at + 1, 0, [$put($k, null)]);
        }
        // Changes inside a section go with it when the section is the design's own, or the heading (alike on every page but the homepage).
        $added = array_flip(array_map(fn($s) => (string) ($s['id'] ?? ''), array_filter($from, fn($s) => $has($s) === null)));
        if (in_array('hero', $shared, true)) $added['hero'] = true;
        $lost = count($gone);
        $keep = function (string $what) use ($src, $live, $list, $added, $own, &$lost) {
            $o = [];
            foreach ($list($src[$what] ?? null) as $x) { if (isset($added[(string) ($x['sec'] ?? '')])) $o[] = $x; else $lost++; }
            foreach ($list($live[$what] ?? null) as $x) { $sec = (string) ($x['sec'] ?? ''); if (isset($own[$sec]) && $sec !== 'hero') $o[] = $x; elseif ($sec === 'hero' && !isset($added['hero'])) $o[] = $x; }
            return $o;
        };
        $edits = array_map(function ($e) { if (($e['sec'] ?? '') === 'hero') { unset($e['text'], $e['alt'], $e['src']); } return $e; }, $keep('edits'));
        $out = ['v' => 2, 'theme' => $src['theme'] ?? [], 'palettes' => $src['palettes'] ?? [], 'lock_theme' => $live['lock_theme'] ?? false, 'sections' => $sections, 'items' => $keep('items'), 'edits' => $edits];
        if (!empty($src['screens'])) $out['screens'] = $src['screens'];
        return [Design::clean($out, $page), $lost];
    }

    // ------------------------------------------------------------- write --
    private static function insert(string $kind, string $name, string $key, mixed $data, bool $deleted = false): array
    {
        if ((int) Db::value('SELECT COUNT(*) FROM design_saved WHERE deleted_at IS NULL') >= self::MAX_SAVED) self::raise('There are already ' . self::MAX_SAVED . ' saved designs. Delete some first.');
        $id = Db::uuid();
        if (is_array($data)) unset($data['_restored_from']);
        Db::run('INSERT INTO design_saved (id, name, kind, design_key, data, created_by, deleted_at) VALUES (?, ?, ?, ?, ?, ?, ' . ($deleted ? 'UTC_TIMESTAMP(6)' : 'NULL') . ')', [$id, $name, $kind, $key, self::json($data), Ctx::uid()]);
        return self::find('saved:' . $id, true);
    }

    private static function save(array $b): array
    {
        self::mayEdit();
        if (!is_array($b['data'] ?? null)) self::raise('There is no design to save');
        if (empty($b['id'])) {
            $key = self::key($b['page'] ?? '');
            $d = self::insert(self::kind($b['kind'] ?? 'draft'), self::name($b['name'] ?? null), $key, Design::clean($b['data'], Design::pageOf($key)));
            self::log('design.save', $d['ref'], $d['name'], ['type' => $d['type']]);
            unset($d['data']);
            return ['design' => self::out($d)];
        }
        return Db::tx(function () use ($b) {
            $r = Db::isUuid((string) $b['id']) ? Db::one('SELECT * FROM design_saved WHERE id = ? AND deleted_at IS NULL FOR UPDATE', [(string) $b['id']]) : null;
            if (!$r || ($r['kind'] === 'draft' && $r['created_by'] !== Ctx::uid() && !self::approved((string) $r['id']))) self::raise('This design no longer exists', 404);
            if (!self::mineSaved($r)) self::raise('Only the person who saved this template or the administrator can change it', 403);
            if (($b['force'] ?? false) !== true && (int) ($b['version'] ?? 0) !== (int) $r['version']) return ['conflict' => true, 'design' => self::out(self::find('saved:' . $r['id']))];
            Db::run('UPDATE design_saved SET data = ?, version = version + 1, updated_at = UTC_TIMESTAMP(6) WHERE id = ?', [self::json(Design::clean($b['data'], Design::pageOf($r['design_key']))), $r['id']]);
            $d = self::find('saved:' . $r['id']);
            if (self::approved((string) $r['id'])) Trace::changed(Trace::bySaved($r['id']), $d['data']);   // every change of an approved draft is kept as a version
            unset($d['data']);
            return ['design' => self::out($d)];
        });
    }

    private static function copy(array $b): array
    {
        self::mayEdit();
        $from = self::find($b['ref'] ?? '');
        $d = self::insert(self::kind($b['kind'] ?? 'draft'), self::name($b['name'] ?? null), $from['key'], $from['data']);
        self::log('design.copy', $d['ref'], $d['name'], ['type' => $d['type'], 'from' => $from['ref']]);
        unset($d['data']);
        return ['design' => self::out($d)];
    }

    /** May the person name this design, or take it out of the library? */
    private static function changeable(array $d): void
    {
        self::mayEdit();
        if (isset($d['row'])) { if (!self::mineSaved($d['row'])) self::raise('Only the person who saved this template or the administrator can change it', 403); return; }
        if (str_starts_with($d['ref'], 'version:')) self::adminOnly('change published versions in the library');
        if (str_starts_with($d['ref'], 'rev:') && $d['author'] !== Ctx::uid()) self::raise('This is not your draft', 403);
        if (str_starts_with($d['ref'], 'live:')) self::raise('This is the page as it is now. Change it in the Design Studio.');
    }

    private static function rename(array $b): array
    {
        $d = self::find($b['ref'] ?? '');
        self::changeable($d);
        $name = self::name($b['name'] ?? null);
        // a new name is not a change of the design: its date stays
        if (isset($d['row'])) Db::run('UPDATE design_saved SET name = ?, updated_at = updated_at WHERE id = ?', [$name, $d['row']['id']]);
        else Db::run('INSERT INTO design_marks (ref, name) VALUES (?, ?) ON DUPLICATE KEY UPDATE name = VALUES(name)', [self::markOf($d['ref']), $name]);
        self::log('design.rename', $d['ref'], $name, ['before' => $d['name']]);
        return ['ok' => true, 'name' => $name];
    }

    private static function delete(array $b): array
    {
        $d = self::find($b['ref'] ?? '');
        self::changeable($d);
        $name = $d['name'] ?? mb_substr(Design::label($d['key']), 0, 80);
        $back = Db::tx(function () use ($d, $name) {
            if (isset($d['row'])) { Db::run('UPDATE design_saved SET deleted_at = UTC_TIMESTAMP(6), updated_at = updated_at WHERE id = ?', [$d['row']['id']]); Trace::savedGone($d['row']['id'], true); return $d['ref']; }
            if (str_starts_with($d['ref'], 'version:')) {
                if ($d['status'] === 'live') self::raise('This is what visitors see now. Publish another design first.');
                Db::run('INSERT INTO design_marks (ref, deleted_at) VALUES (?, UTC_TIMESTAMP(6)) ON DUPLICATE KEY UPDATE deleted_at = VALUES(deleted_at)', [$d['ref']]);
                return $d['ref'];
            }
            // A working draft, or one saved for approval: a copy stays among the deleted designs, so it can be brought back.
            $kept = self::insert('draft', $name, $d['key'], $d['data'], true);
            if (str_starts_with($d['ref'], 'draft:')) self::forgetDraft($d['key']); else Review::discard(substr($d['ref'], 4));
            return $kept['ref'];
        });
        self::log('design.delete', $d['ref'], $name);
        return ['ok' => true, 'restore' => $back];
    }

    /** The person's working draft of a page is gone, and the name it had. */
    public static function forgetDraft(string $key): void
    {
        Db::run('DELETE FROM design_drafts WHERE user_id = ? AND design_key = ?', [Ctx::uid(), $key]);
        Db::run('DELETE FROM design_marks WHERE ref = ?', ['draft:' . Ctx::uid() . ':' . Design::pageOf($key)]);
    }

    private static function restore(array $b): array
    {
        $d = self::find($b['ref'] ?? '', true);
        self::changeable($d);
        if (isset($d['row'])) { Db::run('UPDATE design_saved SET deleted_at = NULL, updated_at = updated_at WHERE id = ?', [$d['row']['id']]); Trace::savedGone($d['row']['id'], false); }
        else Db::run('UPDATE design_marks SET deleted_at = NULL WHERE ref = ?', [self::markOf($d['ref'])]);
        self::log('design.restore', $d['ref'], $d['name']);
        return ['ok' => true];
    }

    // ------------------------------------------------------------- apply --
    private static function apply(array $b): array
    {
        self::mayEdit();
        $d = self::find($b['ref'] ?? '');
        $how = (string) ($b['how'] ?? '');
        $label = $d['name'] ?? Design::label($d['key']);
        if ($how === 'new') {
            self::adminOnly('create pages');
            $page = Db::tx(function () use ($b, $d) {
                $page = Pages::make((string) ($b['title'] ?? ''), $d['page']);
                $key = Pages::keyOf($page['design']);
                [$data] = self::fit($d, $key);
                self::put($key, $data);
                return $page;
            });
            self::log('design.apply', $d['ref'], $label, ['page' => $page['design'], 'how' => $how]);
            return ['page' => $page['design'], 'title' => $page['title']];
        }
        $key = self::key($b['page'] ?? '');
        $page = Design::pageOf($key);
        $out = ['page' => $page];
        if ($how === 'live') {
            self::adminOnly('publish a design');
            Db::tx(function () use ($d, $key) {
                [$data] = self::fit($d, $key);
                self::put($key, $data);
                $from = isset($d['row']) && $d['key'] === $key ? Trace::bySaved($d['row']['id']) : null;   // an approved draft went to its own page: its submission is published
                if ($from && $from['state'] === 'draft') { Trace::published($from['revision_id']); Review::markPublished($from['revision_id'], (int) Db::value("SELECT MAX(id) FROM content_versions WHERE kind = 'site_settings' AND target_id = ?", [$key])); }
            });
        } elseif ($how === 'saved') {
            [$data] = self::fit($d, $key);
            $n = self::insert('draft', self::name($b['title'] ?? null), $key, $data);
            unset($n['data']);
            $out['design'] = self::out($n);
        } elseif ($how === 'draft') {
            if (Db::value("SELECT 1 FROM content_revisions WHERE author_id = ? AND kind = 'site_settings' AND target_id = ? AND status = 'pending'", [Ctx::uid(), $key])) self::raise('You submitted a design for this page and it is waiting for the administrator. Withdraw it first, or keep this one as a new saved draft.');
            $out['kept'] = Db::tx(function () use ($b, $d, $key) {
                [$data] = self::fit($d, $key);
                $old = Db::one('SELECT * FROM design_drafts WHERE user_id = ? AND design_key = ? FOR UPDATE', [Ctx::uid(), $key]);
                $base = hash('sha256', (string) (Db::value('SELECT value FROM site_settings WHERE `key` = ?', [$key]) ?? ''));
                if (!$old) { Db::run('INSERT INTO design_drafts (user_id, design_key, data, base_hash) VALUES (?, ?, ?, ?)', [Ctx::uid(), $key, self::json($data), $base]); return null; }
                $keep = $d['ref'] === 'draft:' . $d['page'] && $d['key'] === $key ? null : self::insert('draft', self::name(($b['keep_name'] ?? '') ?: 'Draft before ' . ($d['name'] ?? 'another design')), $key, json_decode((string) $old['data'], true));
                Db::run('UPDATE design_drafts SET data = ?, base_hash = ?, version = version + 1, updated_at = UTC_TIMESTAMP(6) WHERE user_id = ? AND design_key = ?', [self::json($data), $base, Ctx::uid(), $key]);
                Db::run('DELETE FROM design_marks WHERE ref = ?', ['draft:' . Ctx::uid() . ':' . Design::pageOf($key)]);
                return $keep['name'] ?? null;
            });
        } else self::raise('Where should this design go?');
        self::log('design.apply', $d['ref'], $label, ['page' => $page, 'how' => $how]);
        return $out;
    }

    /** Publish: the same as publishing in the studio, with the page before it kept in the version history. */
    private static function put(string $key, array $data): void
    {
        $old = Db::one('SELECT value FROM site_settings WHERE `key` = ? FOR UPDATE', [$key]);
        Db::run('INSERT INTO site_settings (`key`, value, updated_by) VALUES (?, ?, ?) ON DUPLICATE KEY UPDATE value = VALUES(value), updated_by = VALUES(updated_by), updated_at = UTC_TIMESTAMP(6)', [$key, self::json($data), Ctx::uid()]);
        Review::directWrite($old ? 'update' : 'create', 'site_settings', $old ? ['key' => $key, 'value' => json_decode((string) $old['value'], true)] : null, ['key' => $key, 'value' => $data]);
    }
}
