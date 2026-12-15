<?php
// FILE #1032 · API: Media Library and the CRDC Creative Editor (originals, edited versions, usage, video jobs) · see docs/FILE-MAP.md
declare(strict_types=1);

namespace Crdc;

/**
 * functions/v1/media — one place for every image, video and document of the website.
 *
 *   register   record an upload (an original, or an edited version made in the Creative Editor)
 *   list/get   the Media Library: search, filters, versions, where each file is used
 *   update     title, alternative text, caption
 *   archive / restore      hide unused media from the library (nothing is deleted)
 *   delete     administrator only, after checking every place the file is used
 *   replace    administrator only: use another version everywhere the old one appears
 *   render / job           video edits rendered on the server (api/cron.php runs them with ffmpeg)
 *
 * Originals are never overwritten. Files in originals/ can only be removed by delete() here (never
 * through the storage API), and edited versions are always new files that point to their original.
 * New files appear on the website only through content that the administrator approves.
 */
final class Media
{
    private const KINDS = ['image', 'video', 'audio', 'document'];
    private const VIDEO_EXT = ['mp4', 'webm', 'mov', 'm4v'];
    private const IMAGE_EXT = ['jpg', 'jpeg', 'png', 'webp', 'gif', 'avif', 'svg'];

    /** Where website content keeps file addresses: table => columns searched for usage. */
    private const USED_IN = [
        'entries' => ['cover', 'gallery', 'body', 'data'], 'artworks' => ['images', 'description', 'concept'], 'services' => ['image', 'body'],
        'service_categories' => ['image', 'body'], 'courses' => ['image', 'body'], 'site_settings' => ['value'],
    ];

    private static array $cfg = [];

    private static function deny(string $msg): never
    {
        throw new HttpError(403, $msg, '42501');
    }

    private static function bad(string $msg): never
    {
        throw new HttpError(400, $msg, 'P0001');
    }

    public static function route(array $cfg): never
    {
        self::$cfg = $cfg;
        Ctx::requireUser();
        if (!Ctx::isStaff()) self::deny('Only CRDC staff can use the Media Library');
        $b = Http::json();
        $id = (string) ($b['id'] ?? '');
        Http::send(match ((string) ($b['action'] ?? '')) {
            'register' => self::register($b),
            'list' => self::listAll($b),
            'get' => self::detail($id),
            'update' => self::update($id, $b),
            'archive' => self::setStatus($id, 'archived', !empty($b['force'])),
            'restore' => self::setStatus($id, 'active', false),
            'delete' => self::delete($id, !empty($b['force'])),
            'replace' => self::replace($id, (string) ($b['with_id'] ?? '')),
            'render' => self::queue($id, is_array($b['recipe'] ?? null) ? $b['recipe'] : []),
            'job' => self::job((string) ($b['job_id'] ?? '')),
            'lookup' => self::lookup(is_array($b['urls'] ?? null) ? $b['urls'] : []),
            'capabilities' => ['server_video' => self::ffmpeg() !== null, 'max_upload_mb' => 50, 'max_video_mb' => 150],
            default => throw new HttpError(400, 'Unknown action'),
        });
    }

    // ------------------------------------------------------- permissions --
    private static function can(string $a): bool
    {
        return Ctx::isAdmin() || Ctx::can("media.$a");
    }

    /** May the caller make a new edited version of this asset? The original itself is never changed. */
    private static function mayEdit(array $a): bool
    {
        if (Ctx::isAdmin() || Ctx::can('media.edit_all')) return true;
        if (($a['uploaded_by'] ?? null) === Ctx::uid() && Ctx::can('media.edit_own')) return true;
        return ($a['role'] ?? '') === 'original' && Ctx::can('media.edit_original');
    }

    // ---------------------------------------------------------- register --
    private static function register(array $b): array
    {
        if (!self::can('upload')) self::deny('You do not have permission to upload media');
        $path = trim((string) ($b['path'] ?? ''), '/');
        if ($path === '' || str_contains($path, '..') || !preg_match('#^(originals|edited|\d{4}-\d{2})/#', $path)) self::bad('Unknown file');
        $file = Storage::localPath('media', $path);
        if (!is_file($file)) self::bad('The file was not uploaded');
        if (Db::value('SELECT 1 FROM media_assets WHERE path = ?', [$path])) return ['asset' => self::out(Db::one('SELECT * FROM media_assets WHERE path = ?', [$path]))];
        $ext = strtolower(pathinfo($path, PATHINFO_EXTENSION));
        $kind = in_array($ext, self::IMAGE_EXT, true) ? 'image' : (in_array($ext, self::VIDEO_EXT, true) ? 'video' : (in_array($ext, ['mp3', 'm4a', 'wav'], true) ? 'audio' : 'document'));
        $role = in_array($b['role'] ?? '', ['original', 'edited', 'poster', 'thumbnail'], true) ? $b['role'] : 'original';
        $orig = null;
        $parent = null;
        if ($role !== 'original') {
            $orig = Db::isUuid($b['original_id'] ?? null) ? Db::one('SELECT * FROM media_assets WHERE id = ?', [$b['original_id']]) : null;
            if (!$orig) self::bad('The original of this edited version was not found');
            if ($orig['original_id']) $orig = Db::one('SELECT * FROM media_assets WHERE id = ?', [$orig['original_id']]) ?? $orig;   // always point at the true original
            $parent = Db::isUuid($b['parent_id'] ?? null) ? Db::one('SELECT * FROM media_assets WHERE id = ?', [$b['parent_id']]) : $orig;
            $tool = $orig['kind'] === 'video' && $role === 'edited' ? 'video' : 'image';
            if (!self::can($tool)) self::deny('You do not have permission to use the ' . $tool . ' editor');
            if (!self::mayEdit($parent ?? $orig) && !self::mayEdit($orig)) self::deny('You do not have permission to edit this media');
            if ($role === 'edited' && !str_starts_with($path, 'edited/')) self::bad('Edited versions are saved as new files');
        } elseif (str_starts_with($path, 'edited/')) {
            self::bad('Originals are saved in the originals folder');
        }
        if ($kind === 'video' && $role === 'original' && !Ctx::isAdmin() && !Ctx::can('media.video') && !Ctx::can('journal.upload_videos')) self::deny('You do not have permission to upload videos');
        $id = Db::uuid();
        $section = preg_replace('/[^a-z0-9_]/', '', (string) ($b['section'] ?? '')) ?: null;
        Db::run('INSERT INTO media_assets (id, bucket, path, url, kind, mime, size_bytes, width, height, duration_s, name, title, alt, caption, section, original_id, parent_id, recipe, role, uploaded_by)
                 VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)', [
            $id, 'media', $path, self::text($b['url'] ?? null, 2000), $kind, Storage::mime($path), filesize($file),
            self::int($b['width'] ?? null), self::int($b['height'] ?? null), is_numeric($b['duration'] ?? null) ? round((float) $b['duration'], 2) : null,
            self::text($b['name'] ?? null, 300), self::text($b['title'] ?? null, 300), self::text($b['alt'] ?? null, 500), self::text($b['caption'] ?? null, 2000),
            $section ? substr($section, 0, 40) : ($orig['section'] ?? null), $orig['id'] ?? null, $parent['id'] ?? null,
            is_array($b['recipe'] ?? null) ? json_encode($b['recipe'], JSON_UNESCAPED_UNICODE | JSON_UNESCAPED_SLASHES) : null, $role, Ctx::uid(),
        ]);
        Activity::log(['action' => $role === 'original' ? 'media.upload' : 'media.edit', 'section' => 'media', 'entity' => 'media', 'entity_id' => $id,
            'detail' => ['path' => $path, 'kind' => $kind, 'role' => $role, 'original' => $orig['id'] ?? null, 'for' => $section]]);
        return ['asset' => self::out(Db::one('SELECT * FROM media_assets WHERE id = ?', [$id]))];
    }

    // -------------------------------------------------------------- list --
    private static function listAll(array $b): array
    {
        if (!self::can('library')) self::deny('You do not have permission to open the Media Library');
        $sql = 'SELECT a.*, p.full_name AS uploader_name, (SELECT COUNT(*) FROM media_assets d WHERE d.original_id = a.id) AS versions
                FROM media_assets a LEFT JOIN profiles p ON p.id = a.uploaded_by WHERE 1=1';
        $p = [];
        $status = in_array($b['status'] ?? 'active', ['active', 'archived'], true) ? ($b['status'] ?? 'active') : 'active';
        $sql .= ' AND a.status = ?'; $p[] = $status;
        if (empty($b['all_versions'])) $sql .= ' AND a.original_id IS NULL';
        if (in_array($b['kind'] ?? '', self::KINDS, true)) { $sql .= ' AND a.kind = ?'; $p[] = $b['kind']; }
        if (!empty($b['q']) && is_string($b['q'])) {
            $sql .= ' AND (a.name LIKE ? OR a.title LIKE ? OR a.alt LIKE ? OR a.caption LIKE ? OR a.path LIKE ?)';
            $q = '%' . addcslashes(mb_substr($b['q'], 0, 100), '%_\\') . '%';
            array_push($p, $q, $q, $q, $q, $q);
        }
        if (Db::isUuid($b['uploader'] ?? null)) { $sql .= ' AND a.uploaded_by = ?'; $p[] = $b['uploader']; }
        if (!empty($b['section']) && is_string($b['section'])) { $sql .= ' AND a.section = ?'; $p[] = $b['section']; }
        if (!empty($b['from']) && preg_match('/^\d{4}-\d{2}-\d{2}$/', (string) $b['from'])) { $sql .= ' AND a.created_at >= ?'; $p[] = $b['from'] . ' 00:00:00'; }
        if (!empty($b['to']) && preg_match('/^\d{4}-\d{2}-\d{2}$/', (string) $b['to'])) { $sql .= ' AND a.created_at < ? + INTERVAL 1 DAY'; $p[] = $b['to'] . ' 00:00:00'; }
        if (!Ctx::isAdmin() && !Ctx::can('media.edit_all') && !empty($b['mine'])) { $sql .= ' AND a.uploaded_by = ?'; $p[] = Ctx::uid(); }
        $limit = max(1, min(500, (int) ($b['limit'] ?? 200)));
        $rows = Db::all($sql . ' ORDER BY a.created_at DESC LIMIT ' . $limit, $p);
        $people = Db::all("SELECT DISTINCT p.id, p.full_name FROM media_assets a JOIN profiles p ON p.id = a.uploaded_by");
        $sections = array_column(Db::all('SELECT DISTINCT section FROM media_assets WHERE section IS NOT NULL ORDER BY section'), 'section');
        return ['assets' => array_map(fn($r) => self::out($r) + ['uploader_name' => $r['uploader_name'], 'versions' => (int) $r['versions']], $rows), 'uploaders' => $people, 'sections' => $sections];
    }

    /**
     * The library records behind website addresses (approvals: show each edited file beside its original).
     * Returns [url => {asset, original}] for the addresses that are library files.
     */
    private static function lookup(array $urls): array
    {
        if (!self::can('library') && !self::can('upload') && !Ctx::isAdmin()) self::deny('You do not have permission to open the Media Library');
        $out = [];
        foreach (array_slice($urls, 0, 100) as $u) {
            if (!is_string($u) || !preg_match('#/storage/v1/object/public/media/([^?\#]+)#', $u, $m)) continue;
            $path = rawurldecode($m[1]);
            $a = Db::one('SELECT a.*, p.full_name AS uploader_name FROM media_assets a LEFT JOIN profiles p ON p.id = a.uploaded_by WHERE a.path = ?', [$path]);
            if (!$a) continue;
            $o = $a['original_id'] ? Db::one('SELECT * FROM media_assets WHERE id = ?', [$a['original_id']]) : null;
            $out[$u] = ['asset' => self::out($a) + ['uploader_name' => $a['uploader_name']], 'original' => $o ? self::out($o) : null];
        }
        return ['items' => $out];
    }

    private static function detail(string $id): array
    {
        if (!self::can('library') && !self::can('upload')) self::deny('You do not have permission to open the Media Library');
        $a = self::find($id);
        $origId = $a['original_id'] ?? $a['id'];
        $versions = Db::all('SELECT a.*, p.full_name AS uploader_name FROM media_assets a LEFT JOIN profiles p ON p.id = a.uploaded_by WHERE a.id = ? OR a.original_id = ? ORDER BY a.created_at', [$origId, $origId]);
        $jobs = array_map(fn($j) => Db::out('media_jobs', $j), Db::all('SELECT * FROM media_jobs WHERE asset_id = ? ORDER BY created_at DESC LIMIT 10', [$origId]));
        return [
            'asset' => $a + ['uploader_name' => Db::value('SELECT full_name FROM profiles WHERE id = ?', [$a['uploaded_by']])],
            'versions' => array_map(fn($r) => self::out($r) + ['uploader_name' => $r['uploader_name'], 'usage' => self::usage($r['path'])], $versions),
            'usage' => self::usage($a['path']), 'jobs' => $jobs,
            'can' => ['edit' => self::mayEdit($a) && self::can($a['kind'] === 'video' ? 'video' : 'image'), 'delete' => Ctx::isAdmin(), 'archive' => self::can('delete'), 'replace' => Ctx::isAdmin(), 'export' => self::can('export')],
        ];
    }

    /**
     * Every place a file is used: published website content, and drafts waiting for approval.
     * Worked out from the content each time, so it is never out of date.
     */
    public static function usage(string $path): array
    {
        $needles = ['media/' . $path];
        if (str_contains($path, '/')) $needles[] = 'media\\/' . str_replace('/', '\\/', $path);   // JSON written with escaped slashes
        $out = [];
        foreach (self::USED_IN as $table => $cols) {
            $where = [];
            $p = [];
            foreach ($cols as $c) foreach ($needles as $n) { $where[] = "CAST(`$c` AS CHAR) LIKE ? ESCAPE '|'"; $p[] = '%' . self::like($n) . '%'; }
            $key = $table === 'site_settings' ? '`key`' : 'id';
            $label = match ($table) { 'site_settings' => '`key`', default => 'title' };
            $extra = $table === 'entries' ? ', collection, status, slug' : ($table === 'artworks' || $table === 'courses' ? ', status, slug' : '');
            foreach (Db::all("SELECT $key AS id, $label AS title$extra FROM `$table` WHERE " . implode(' OR ', $where) . ' LIMIT 50', $p) as $r) {
                $out[] = ['table' => $table, 'id' => (string) $r['id'], 'title' => (string) $r['title'], 'collection' => $r['collection'] ?? null, 'status' => $r['status'] ?? 'live',
                    'public' => $table === 'site_settings' || in_array($r['status'] ?? 'published', ['published', 'scheduled'], true), 'draft' => false];
            }
        }
        $where = [];
        $p = [];
        foreach ($needles as $n) { $where[] = "CAST(data AS CHAR) LIKE ? ESCAPE '|'"; $p[] = '%' . self::like($n) . '%'; }
        foreach (Db::all("SELECT id, kind, title, status FROM content_revisions WHERE status IN ('draft','pending','changes_requested','admin_draft','withdrawn') AND (" . implode(' OR ', $where) . ') LIMIT 50', $p) as $r) {
            $out[] = ['table' => 'content_revisions', 'id' => $r['id'], 'title' => (string) $r['title'], 'status' => $r['status'], 'kind' => $r['kind'], 'public' => false, 'draft' => true];
        }
        return $out;
    }

    private static function like(string $s): string
    {
        return str_replace(['|', '%', '_'], ['||', '|%', '|_'], $s);
    }

    // ------------------------------------------------------------ change --
    private static function update(string $id, array $b): array
    {
        $a = self::find($id);
        if (!(Ctx::isAdmin() || Ctx::can('media.edit_all') || ($a['uploaded_by'] === Ctx::uid() && (Ctx::can('media.upload') || Ctx::can('media.edit_own'))))) self::deny('You can only describe media you uploaded');
        $ch = [];
        foreach (['title' => 300, 'alt' => 500, 'caption' => 2000] as $k => $max) if (array_key_exists($k, $b)) $ch[$k] = self::text($b[$k], $max);
        if ($ch) {
            Db::run('UPDATE media_assets SET ' . implode(', ', array_map(fn($k) => "$k = ?", array_keys($ch))) . ' WHERE id = ?', [...array_values($ch), $id]);
            Activity::log(['action' => 'media.describe', 'section' => 'media', 'entity' => 'media', 'entity_id' => $id, 'old' => array_intersect_key($a, $ch), 'new' => $ch]);
        }
        return ['asset' => self::find($id)];
    }

    /** Archive: hidden from the library, the file stays. Media used on the website is only archived by the administrator, with force. */
    private static function setStatus(string $id, string $status, bool $force): array
    {
        if (!self::can('delete')) self::deny('You do not have permission to archive media');
        $a = self::find($id);
        if (!Ctx::isAdmin() && $a['uploaded_by'] !== Ctx::uid() && !Ctx::can('media.edit_all')) self::deny('You can only archive media you uploaded');
        if ($status === 'archived') {
            $used = array_values(array_filter(self::usage($a['path']), fn($u) => !$u['draft']));
            if ($used && !(Ctx::isAdmin() && $force)) {
                throw new HttpError(409, 'This file is used on the website (' . count($used) . ' place' . (count($used) === 1 ? '' : 's') . '). ' . (Ctx::isAdmin() ? 'Archive anyway to hide it from the library: the website keeps showing it.' : 'Only the administrator can archive it.'), 'MEDIA_IN_USE', ['details' => $used]);
            }
        }
        Db::run('UPDATE media_assets SET status = ? WHERE id = ?', [$status, $id]);
        Activity::log(['action' => 'media.' . ($status === 'archived' ? 'archive' : 'restore'), 'section' => 'media', 'entity' => 'media', 'entity_id' => $id, 'status' => $status, 'detail' => ['path' => $a['path']]]);
        return ['asset' => self::find($id)];
    }

    /** Delete the file for good (administrator). Refused while it is used, unless the administrator confirms. */
    private static function delete(string $id, bool $force): array
    {
        if (!Ctx::isAdmin()) self::deny('Only the administrator can delete media files');
        $a = self::find($id);
        $used = self::usage($a['path']);
        if ($used && !$force) throw new HttpError(409, 'This file is used in ' . count($used) . ' place(s). Deleting it would break them.', 'MEDIA_IN_USE', ['details' => $used]);
        $kids = (int) Db::value('SELECT COUNT(*) FROM media_assets WHERE original_id = ?', [$id]);
        if ($kids && !$force) throw new HttpError(409, "This original has $kids edited version(s). They would lose their original.", 'MEDIA_HAS_VERSIONS', ['details' => []]);
        $file = Storage::localPath('media', $a['path']);
        if (is_file($file) && !@unlink($file)) throw new HttpError(500, 'Could not delete the file');
        Db::run('DELETE FROM media_assets WHERE id = ?', [$id]);
        Activity::log(['action' => 'media.delete', 'section' => 'media', 'entity' => 'media', 'entity_id' => $id, 'old' => ['path' => $a['path'], 'used_in' => count($used)], 'detail' => ['forced' => $force]]);
        return ['deleted' => true, 'was_used_in' => $used];
    }

    /**
     * Use another file wherever this one appears on the website (administrator only). Each changed
     * item gets a new version in its history, so the change can be undone from there.
     */
    private static function replace(string $id, string $withId): array
    {
        if (!Ctx::isAdmin()) self::deny('Only the administrator can replace media on the website');
        $a = self::find($id);
        $b = self::find($withId);
        if ($a['kind'] !== $b['kind']) self::bad('Replace an image with an image, and a video with a video');
        $from = Storage::publicUrlFor($a['path']);
        $to = Storage::publicUrlFor($b['path']);
        $changed = [];
        foreach (self::usage($a['path']) as $u) {
            if ($u['draft']) continue;
            $table = $u['table'];
            $key = Db::primaryKey($table);
            $old = Db::find($table, $key, $u['id']);
            if (!$old) continue;
            $new = self::swap($old, $a['path'], $b['path']);
            $diff = Store::diff($old, $new);
            unset($diff['updated_at']);
            if (!$diff) continue;
            $row = Store::update($table, $u['id'], $diff);
            Review::directWrite('update', $table, $old, $row);
            $changed[] = ['table' => $table, 'id' => $u['id'], 'title' => $u['title']];
        }
        Activity::log(['action' => 'media.replace', 'section' => 'media', 'entity' => 'media', 'entity_id' => $id, 'old' => ['url' => $from], 'new' => ['url' => $to], 'detail' => ['items' => $changed]]);
        return ['replaced' => $changed];
    }

    /** Replace a path inside every string of a row (JSON included). */
    private static function swap(mixed $v, string $from, string $to): mixed
    {
        if (is_string($v)) return str_replace('media/' . $from, 'media/' . $to, $v);
        if (is_array($v)) { foreach ($v as $k => $x) $v[$k] = self::swap($x, $from, $to); return $v; }
        return $v;
    }

    // ------------------------------------------------------------ video --
    private static function queue(string $id, array $recipe): array
    {
        if (!self::can('video')) self::deny('You do not have permission to use the video editor');
        $a = self::find($id);
        if ($a['kind'] !== 'video') self::bad('Only videos are rendered on the server');
        $orig = $a['original_id'] ? self::find($a['original_id']) : $a;
        if (!self::mayEdit($a) && !self::mayEdit($orig)) self::deny('You do not have permission to edit this media');
        $jid = Db::uuid();
        $ff = self::ffmpeg();
        Db::run('INSERT INTO media_jobs (id, asset_id, recipe, status, message, requested_by) VALUES (?,?,?,?,?,?)', [
            $jid, $orig['id'], json_encode(self::cleanRecipe($recipe)), $ff ? 'queued' : 'unsupported',
            $ff ? 'Waiting for the server (starts within 5 minutes)' : 'This server cannot render video. The edits are kept and applied when the video plays, or render it in the browser.', Ctx::uid()]);
        Activity::log(['action' => 'media.render', 'section' => 'media', 'entity' => 'media', 'entity_id' => $orig['id'], 'detail' => ['job' => $jid]]);
        return ['job' => self::job($jid)['job']];
    }

    private static function job(string $jid): array
    {
        $j = Db::isUuid($jid) ? Db::one('SELECT * FROM media_jobs WHERE id = ?', [$jid]) : null;
        if (!$j) throw new HttpError(404, 'Job not found');
        $j = Db::out('media_jobs', $j);
        $res = $j['result_id'] ? Db::one('SELECT * FROM media_assets WHERE id = ?', [$j['result_id']]) : null;
        return ['job' => $j + ['result' => $res ? self::out($res) : null]];
    }

    /** Only known edit settings, as numbers. */
    private static function cleanRecipe(array $r): array
    {
        $n = fn($k, $min, $max, $def) => is_numeric($r[$k] ?? null) ? max($min, min($max, (float) $r[$k])) : $def;
        $crop = is_array($r['crop'] ?? null) ? array_map(fn($v) => max(0, min(1, (float) $v)), array_intersect_key($r['crop'], array_flip(['x', 'y', 'w', 'h']))) : null;
        return [
            'start' => $n('start', 0, 86400, 0), 'end' => $n('end', 0, 86400, 0), 'speed' => $n('speed', 0.25, 4, 1), 'rotate' => in_array((int) ($r['rotate'] ?? 0), [0, 90, 180, 270], true) ? (int) $r['rotate'] : 0,
            'brightness' => $n('brightness', -100, 100, 0), 'contrast' => $n('contrast', -100, 100, 0), 'saturation' => $n('saturation', -100, 100, 0), 'temperature' => $n('temperature', -100, 100, 0),
            'volume' => $n('volume', 0, 2, 1), 'muted' => !empty($r['muted']), 'width' => (int) $n('width', 0, 3840, 0), 'crop' => $crop && count($crop) === 4 ? $crop : null,
            'title' => self::text($r['title'] ?? null, 120),
        ];
    }

    /** The ffmpeg program, when this server has one and may run it. */
    public static function ffmpeg(): ?string
    {
        static $found = false;
        if ($found !== false) return $found;
        $found = null;
        if (!function_exists('proc_open') || in_array('proc_open', array_map('trim', explode(',', (string) ini_get('disable_functions'))), true)) return null;
        foreach ([self::$cfg['ffmpeg'] ?? null, '/usr/bin/ffmpeg', '/usr/local/bin/ffmpeg', '/opt/ffmpeg/ffmpeg'] as $c) {
            if ($c && @is_executable($c)) return $found = $c;
        }
        return null;
    }

    /** Run queued video jobs (cron). Returns a short report. */
    public static function runJobs(int $seconds): string
    {
        $t0 = time();
        $done = [];
        while (time() - $t0 < $seconds) {
            $j = Db::one("SELECT * FROM media_jobs WHERE status = 'queued' ORDER BY created_at LIMIT 1");
            if (!$j) break;
            $ff = self::ffmpeg();
            if (!$ff) { Db::run("UPDATE media_jobs SET status = 'unsupported', message = 'This server cannot render video.' WHERE id = ?", [$j['id']]); continue; }
            if (Db::run("UPDATE media_jobs SET status = 'running', progress = 1, message = 'Rendering' WHERE id = ? AND status = 'queued'", [$j['id']])->rowCount() !== 1) continue;
            try {
                $resId = self::render($ff, Db::out('media_jobs', $j));
                Db::run("UPDATE media_jobs SET status = 'done', progress = 100, result_id = ?, message = 'Finished' WHERE id = ?", [$resId, $j['id']]);
                $done[] = 'video job ' . $j['id'] . ' done';
            } catch (\Throwable $e) {
                Db::run("UPDATE media_jobs SET status = 'failed', message = ? WHERE id = ?", [mb_substr($e->getMessage(), 0, 500), $j['id']]);
                $done[] = 'video job ' . $j['id'] . ' failed';
            }
        }
        return implode("\n", $done);
    }

    private static function render(string $ff, array $job): string
    {
        $a = Db::one('SELECT * FROM media_assets WHERE id = ?', [$job['asset_id']]);
        if (!$a) throw new \RuntimeException('The original video is gone');
        $src = Storage::localPath('media', $a['path']);
        $r = self::cleanRecipe((array) $job['recipe']);
        $name = preg_replace('/\.[a-z0-9]+$/i', '', basename($a['path']));
        $rel = 'edited/' . gmdate('Y-m') . '/' . substr($name, 0, 60) . '-render-' . substr(bin2hex(random_bytes(4)), 0, 6) . '.mp4';
        $out = Storage::localPath('media', $rel);
        if (!is_dir(dirname($out))) mkdir(dirname($out), 0750, true);

        $vf = [];
        if ($r['crop']) $vf[] = sprintf('crop=iw*%.4f:ih*%.4f:iw*%.4f:ih*%.4f', $r['crop']['w'], $r['crop']['h'], $r['crop']['x'], $r['crop']['y']);
        if ($r['rotate'] === 90) $vf[] = 'transpose=1';
        if ($r['rotate'] === 180) $vf[] = 'transpose=1,transpose=1';
        if ($r['rotate'] === 270) $vf[] = 'transpose=2';
        if ($r['brightness'] || $r['contrast'] || $r['saturation']) {
            $vf[] = sprintf('eq=brightness=%.3f:contrast=%.3f:saturation=%.3f', $r['brightness'] / 250, 1 + $r['contrast'] / 100, max(0, 1 + $r['saturation'] / 100));
        }
        if ($r['temperature']) {
            $t = $r['temperature'] / 100 * 0.12;
            $vf[] = sprintf('colorchannelmixer=rr=%.3f:bb=%.3f', 1 + $t, 1 - $t);
        }
        if ($r['width'] > 0) $vf[] = 'scale=' . $r['width'] . ':-2';
        if ($r['speed'] != 1) $vf[] = sprintf('setpts=PTS/%.3f', $r['speed']);
        $vf[] = 'format=yuv420p';
        $af = [];
        if ($r['speed'] != 1) { $s = $r['speed']; while ($s > 2) { $af[] = 'atempo=2'; $s /= 2; } while ($s < 0.5) { $af[] = 'atempo=0.5'; $s /= 0.5; } $af[] = sprintf('atempo=%.3f', $s); }
        if ($r['volume'] != 1) $af[] = sprintf('volume=%.2f', $r['volume']);

        $cmd = [$ff, '-hide_banner', '-nostdin', '-y'];
        if ($r['start'] > 0) array_push($cmd, '-ss', (string) $r['start']);
        if ($r['end'] > $r['start']) array_push($cmd, '-to', (string) $r['end']);
        array_push($cmd, '-i', $src, '-vf', implode(',', $vf), '-c:v', 'libx264', '-preset', 'veryfast', '-crf', '23', '-movflags', '+faststart');
        if ($r['muted']) $cmd[] = '-an';
        else { if ($af) array_push($cmd, '-af', implode(',', $af)); array_push($cmd, '-c:a', 'aac', '-b:a', '128k'); }
        array_push($cmd, '-progress', 'pipe:1', $out);

        $len = ($r['end'] > $r['start'] ? $r['end'] - $r['start'] : max(1, (float) ($a['duration_s'] ?? 0) - $r['start'])) / max(0.25, $r['speed']);
        $proc = proc_open($cmd, [1 => ['pipe', 'w'], 2 => ['pipe', 'w']], $pipes);
        if (!is_resource($proc)) throw new \RuntimeException('Could not start ffmpeg');
        $err = '';
        stream_set_blocking($pipes[2], false);
        while (($line = fgets($pipes[1])) !== false) {
            if (preg_match('/^out_time_(?:ms|us)=(\d+)/', $line, $m) && $len > 0) {
                $pct = (int) min(99, max(1, ((int) $m[1] / 1e6) / $len * 100));
                Db::run('UPDATE media_jobs SET progress = ? WHERE id = ?', [$pct, $job['id']]);
            }
            $err .= (string) stream_get_contents($pipes[2]);
        }
        $err .= (string) stream_get_contents($pipes[2]);
        fclose($pipes[1]);
        fclose($pipes[2]);
        $code = proc_close($proc);
        if ($code !== 0 || !is_file($out)) { @unlink($out); throw new \RuntimeException('ffmpeg failed: ' . mb_substr(trim($err), -300)); }
        @chmod($out, 0640);
        $id = Db::uuid();
        Db::run("INSERT INTO media_assets (id, bucket, path, url, kind, mime, size_bytes, name, section, original_id, parent_id, recipe, role, uploaded_by) VALUES (?,?,?,?,?,?,?,?,?,?,?,?,'render',?)", [
            $id, 'media', $rel, Storage::publicUrlFor($rel), 'video', 'video/mp4', filesize($out), $a['name'], $a['section'], $a['id'], $a['id'], json_encode($r), $job['requested_by']]);
        return $id;
    }

    // ---------------------------------------------------------- helpers --
    private static function find(string $id): array
    {
        $a = Db::isUuid($id) ? Db::one('SELECT * FROM media_assets WHERE id = ?', [$id]) : null;
        if (!$a) throw new HttpError(404, 'Media not found');
        return self::out($a);
    }

    private static function out(array $r): array
    {
        $o = Db::out('media_assets', array_intersect_key($r, Db::columns('media_assets')));
        $o['url'] = $o['url'] ?: Storage::publicUrlFor($o['path']);
        return $o;
    }

    private static function text(mixed $v, int $max): ?string
    {
        if ($v === null || !is_scalar($v)) return null;
        $s = mb_substr(trim((string) $v), 0, $max);
        return $s === '' ? null : $s;
    }

    private static function int(mixed $v): ?int
    {
        return is_numeric($v) ? max(0, min(100000, (int) $v)) : null;
    }
}
