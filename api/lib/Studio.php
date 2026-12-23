<?php
// FILE #1066 · API: Design Studio working drafts (autosave) and block templates · see docs/FILE-MAP.md
declare(strict_types=1);

namespace Crdc;

/**
 * functions/v1/studio  (people who may use the Design Studio)
 *
 * Working drafts: what a person is designing, saved while they work, so it is there after a reload and on their other
 * devices. A draft is private to that person and never changes the website: publishing (administrator) and submitting
 * for approval (staff, functions/v1/drafts) stay as they are, with their own checks.
 *   draft_get     { page } -> { draft: { data, version, saved_at, stale } | null, live_hash }
 *   draft_save    { page, data, version, base_hash?, force? } -> { version, saved_at }, or { conflict: true, draft } when the
 *                 draft was saved, published or thrown away elsewhere since `version` (nothing is overwritten then)
 *   draft_drop    { page } after publishing, submitting or throwing it away
 *   draft_list    -> the pages on which the person has a draft
 *
 * Templates: blocks and sections kept for use on any page; shared by everyone who designs.
 *   templates, template_get { id }, template_save { name, kind, data }, template_rename { id, name },
 *   template_delete { id }, template_restore { id }   (rename, delete, restore: its maker or the administrator)
 *
 * Saved Designs (library*): whole page drafts, page templates and published versions, see api/lib/DesignLibrary.php.
 *
 * All designs pass through Design::clean(): plain checked values, never HTML, scripts or CSS.
 */
final class Studio
{
    private const MAX_BYTES = 2_000_000;
    private const MAX_TEMPLATES = 200;

    private static function raise(string $msg, int $status = 400): never
    {
        throw new HttpError($status, $msg, $status === 403 ? '42501' : 'P0001');
    }

    public static function route(): never
    {
        Ctx::requireUser();
        if (!Ctx::isAdmin() && !Ctx::can('design.view') && !Ctx::can('design.edit')) self::raise('You do not have permission to use the Design Studio', 403);
        $b = Http::json();
        Http::send(match ((string) ($b['action'] ?? '')) {
            'draft_get' => self::draftGet(self::key($b)),
            'draft_save' => self::draftSave(self::key($b), $b),
            'draft_drop' => self::draftDrop(self::key($b)),
            'draft_list' => self::draftList(),
            'templates' => self::templates(),
            'template_get' => ['template' => self::out(self::template($b), true)],
            'template_save' => self::templateSave($b),
            'template_rename' => self::templateRename($b),
            'template_delete' => self::templateMark($b, true),
            'template_restore' => self::templateMark($b, false),
            default => DesignLibrary::handle((string) ($b['action'] ?? ''), $b),
        });
    }

    private static function mayEdit(): void
    {
        if (!Ctx::isAdmin() && !Ctx::can('design.edit')) self::raise('Changing the design needs “Design Studio: edit” from the administrator', 403);
    }

    private static function key(array $b): string
    {
        $page = is_string($b['page'] ?? null) ? $b['page'] : '';
        return Pages::keyOf($page) ?? self::raise('Unknown page', 404);
    }

    private static function json(mixed $v): string
    {
        $s = json_encode($v, JSON_UNESCAPED_UNICODE | JSON_UNESCAPED_SLASHES | JSON_THROW_ON_ERROR);
        if (strlen($s) > self::MAX_BYTES) self::raise('This design is too large to save', 413);
        return $s;
    }

    // ------------------------------------------------------------- drafts --
    /** The published design's fingerprint: tells whether someone published in the meantime. */
    private static function liveHash(string $key): string
    {
        return hash('sha256', (string) (Db::value('SELECT value FROM site_settings WHERE `key` = ?', [$key]) ?? ''));
    }

    private static function draft(string $key, bool $lock = false): ?array
    {
        return Db::one('SELECT * FROM design_drafts WHERE user_id = ? AND design_key = ?' . ($lock ? ' FOR UPDATE' : ''), [Ctx::uid(), $key]) ?: null;
    }

    private static function draftOut(?array $r, string $key): ?array
    {
        return $r === null ? null : ['data' => json_decode((string) $r['data'], true), 'version' => (int) $r['version'], 'saved_at' => Db::isoOut((string) $r['updated_at']),
            'stale' => $r['base_hash'] !== self::liveHash($key)];
    }

    private static function draftGet(string $key): array
    {
        return ['draft' => self::draftOut(self::draft($key), $key), 'live_hash' => self::liveHash($key)];
    }

    private static function draftSave(string $key, array $b): array
    {
        self::mayEdit();
        if (!is_array($b['data'] ?? null)) self::raise('There is no design to save');
        $data = self::json(Design::clean($b['data'], Design::pageOf($key)));
        $seen = is_numeric($b['version'] ?? null) ? (int) $b['version'] : null;
        $force = ($b['force'] ?? false) === true;
        return Db::tx(function () use ($key, $b, $data, $seen, $force) {
            $old = self::draft($key, true);
            if (!$force && ($old === null ? $seen !== null : $seen !== (int) $old['version'])) return ['conflict' => true, 'draft' => self::draftOut($old, $key)];
            if ($old === null) {
                $base = is_string($b['base_hash'] ?? null) && preg_match('/^[0-9a-f]{64}$/', $b['base_hash']) ? $b['base_hash'] : self::liveHash($key);
                Db::run('INSERT INTO design_drafts (user_id, design_key, data, base_hash) VALUES (?, ?, ?, ?)', [Ctx::uid(), $key, $data, $base]);
            } else Db::run('UPDATE design_drafts SET data = ?, version = version + 1, updated_at = UTC_TIMESTAMP(6) WHERE user_id = ? AND design_key = ?', [$data, Ctx::uid(), $key]);
            $r = self::draft($key);
            return ['version' => (int) $r['version'], 'saved_at' => Db::isoOut((string) $r['updated_at']), 'stale' => $r['base_hash'] !== self::liveHash($key)];
        });
    }

    private static function draftDrop(string $key): array
    {
        self::mayEdit();
        DesignLibrary::forgetDraft($key);
        return ['ok' => true, 'live_hash' => self::liveHash($key)];
    }

    private static function draftList(): array
    {
        return ['drafts' => array_map(fn($r) => ['design' => substr($r['design_key'], 7), 'saved_at' => Db::isoOut((string) $r['updated_at'])],
            Db::all('SELECT design_key, updated_at FROM design_drafts WHERE user_id = ? ORDER BY updated_at DESC', [Ctx::uid()]))];
    }

    // ---------------------------------------------------------- templates --
    private static function template(array $b, bool $deletedToo = false): array
    {
        $id = (string) ($b['id'] ?? '');
        $r = Db::isUuid($id) ? Db::one('SELECT * FROM design_templates WHERE id = ?' . ($deletedToo ? '' : ' AND deleted_at IS NULL'), [$id]) : null;
        return $r ?: self::raise('This template no longer exists', 404);
    }

    private static function mine(array $r): bool
    {
        return Ctx::isAdmin() || ($r['created_by'] === Ctx::uid() && Ctx::can('design.edit'));
    }

    private static function out(array $r, bool $full = false): array
    {
        $d = json_decode((string) $r['data'], true) ?: [];
        return ['id' => $r['id'], 'name' => $r['name'], 'kind' => $r['kind'], 'updated_at' => Db::isoOut((string) $r['updated_at']), 'may_change' => self::mine($r),
            'types' => array_values(array_unique(array_column($d['items'] ?? [], 'type'))), 'section' => $r['kind'] === 'section' ? ($d['sections'][0]['type'] ?? null) : null] + ($full ? ['data' => $d] : []);
    }

    private static function templates(): array
    {
        $rows = Db::all('SELECT * FROM design_templates ORDER BY name, created_at');
        $live = array_values(array_filter($rows, fn($r) => $r['deleted_at'] === null));
        $gone = array_values(array_filter($rows, fn($r) => $r['deleted_at'] !== null && self::mine($r)));
        return ['templates' => array_map(fn($r) => self::out($r), $live), 'deleted' => array_map(fn($r) => self::out($r), array_slice($gone, 0, 50))];
    }

    private static function name(array $b): string
    {
        $s = mb_substr(trim(preg_replace('/\s+/u', ' ', is_string($b['name'] ?? null) ? $b['name'] : '') ?? ''), 0, 80);
        return $s !== '' ? $s : self::raise('Please give the template a name.');
    }

    private static function log(string $action, array $r): void
    {
        Activity::log(['action' => $action, 'section' => 'design', 'entity' => 'design_templates', 'entity_id' => $r['id'], 'detail' => ['title' => $r['name'], 'type' => $r['kind']]]);
    }

    private static function templateSave(array $b): array
    {
        self::mayEdit();
        $name = self::name($b);
        $kind = in_array($b['kind'] ?? '', ['block', 'section'], true) ? $b['kind'] : self::raise('Unknown kind of template');
        // One section with what belongs to it: a page's own sections (drawn from records and settings) are not templates.
        $d = Design::clean(is_array($b['data'] ?? null) ? $b['data'] : [], 'page:template');
        if (count($d['sections']) !== 1 || $d['sections'][0]['type'] === 'builtin' || ($kind === 'block' && !$d['items'])) self::raise('There is nothing in this template to save');
        $d['sections'][0]['locked'] = false;
        $d = array_intersect_key($d, array_flip(['v', 'screens', 'sections', 'items', 'edits']));
        if ((int) Db::value('SELECT COUNT(*) FROM design_templates WHERE deleted_at IS NULL') >= self::MAX_TEMPLATES) self::raise('There are already ' . self::MAX_TEMPLATES . ' templates. Delete one first.');
        $id = Db::uuid();
        Db::run('INSERT INTO design_templates (id, name, kind, data, created_by) VALUES (?, ?, ?, ?, ?)', [$id, $name, $kind, self::json($d), Ctx::uid()]);
        $r = self::template(['id' => $id]);
        self::log('template.create', $r);
        return ['template' => self::out($r)];
    }

    private static function changeable(array $b, bool $deletedToo = false): array
    {
        $r = self::template($b, $deletedToo);
        if (!self::mine($r)) self::raise('Only the person who saved this template or the administrator can change it', 403);
        return $r;
    }

    private static function templateRename(array $b): array
    {
        $r = self::changeable($b);
        Db::run('UPDATE design_templates SET name = ? WHERE id = ?', [self::name($b), $r['id']]);
        $r = self::template($b);
        self::log('template.rename', $r);
        return ['template' => self::out($r)];
    }

    private static function templateMark(array $b, bool $gone): array
    {
        $r = self::changeable($b, true);
        Db::run('UPDATE design_templates SET deleted_at = ' . ($gone ? 'UTC_TIMESTAMP(6)' : 'NULL') . ' WHERE id = ?', [$r['id']]);
        self::log($gone ? 'template.delete' : 'template.restore', $r);
        return ['ok' => true];
    }
}
