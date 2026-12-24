<?php
// FILE #1076 · API: My Gallery of artist collaborators and students, and who may use it · see docs/FILE-MAP.md
declare(strict_types=1);

namespace Crdc;

/**
 * functions/v1/my-gallery — a private picture collection inside the account of an artist collaborator or a student.
 *
 *   access              what the signed-in person may use (the menus are built from this)
 *   list / update       their own pictures; title, description, caption
 *   register            record a picture that was uploaded, or a version made in the CRDC image editor
 *   delete              a picture (an original goes with its edited versions)
 *   use                 a copy for their own work: a studio work (students) or a website draft (artists)
 *   people / set        administrator only: switch the gallery and the editor on or off
 *
 * Pictures are private: only their owner opens them. CRDC sees a picture when its owner uses it in work they
 * submit. Ordinary visitors, employees and teachers have no gallery.
 */
final class MyGallery
{
    private const TYPES = ['jpg' => 'image/jpeg', 'jpeg' => 'image/jpeg', 'png' => 'image/png', 'webp' => 'image/webp', 'gif' => 'image/gif'];
    private const LIMIT = 314572800;   // 300 MB for each person
    private const GROUPS = ['artist', 'student'];
    private const ARTIST = "p.role <> 'customer' AND p.role <> 'admin' AND p.staff_type = 'collaborator' AND p.is_active = 1 AND p.deleted_at IS NULL";
    private const STUDENT = "p.role = 'customer' AND p.is_active = 1 AND p.deleted_at IS NULL AND EXISTS (SELECT 1 FROM collab_accounts c WHERE c.user_id = p.id AND c.kind = 'student' AND c.status = 'active') AND NOT EXISTS (SELECT 1 FROM student_profiles s WHERE s.user_id = p.id AND s.status = 'suspended')";

    private static ?array $mine = null;
    private static ?string $mineFor = null;

    private static function bad(string $msg, int $status = 400): never
    {
        throw new HttpError($status, $msg, $status === 403 ? '42501' : 'P0001');
    }

    public static function route(): never
    {
        Ctx::requireUser();
        $b = Http::json();
        $id = (string) ($b['id'] ?? '');
        $action = (string) ($b['action'] ?? '');
        if (in_array($action, ['people', 'set', 'reset'], true) && !Ctx::isAdmin()) self::bad('Only the administrator can do this', 403);
        if (!in_array($action, ['access', 'people', 'set', 'reset'], true) && !self::access()['gallery']) self::bad('My Gallery is not switched on for your account', 403);
        Http::send(match ($action) {
            'access' => self::access(),
            'list' => self::listMine(),
            'register' => self::register($b),
            'update' => self::update($id, $b),
            'delete' => self::delete($id),
            'use' => self::use($id, (string) ($b['for'] ?? '')),
            'people' => self::people(),
            'set' => self::set((string) ($b['who'] ?? ''), $b),
            'reset' => self::reset((string) ($b['who'] ?? '')),
            default => throw new HttpError(400, 'Unknown action'),
        });
    }

    // ------------------------------------------------------------ access --
    /** artist | student | null */
    private static function kind(string $uid): ?string
    {
        if (Db::value('SELECT 1 FROM profiles p WHERE p.id = ? AND ' . self::ARTIST, [$uid])) return 'artist';
        return Db::value('SELECT 1 FROM profiles p WHERE p.id = ? AND ' . self::STUDENT, [$uid]) ? 'student' : null;
    }

    /** What the signed-in person may use: their own setting, else the setting of their group, else on. */
    public static function access(): array
    {
        $uid = Ctx::uid();
        if ($uid === null) return ['kind' => null, 'gallery' => false, 'editor' => false];
        if (self::$mine !== null && self::$mineFor === $uid) return self::$mine;
        $kind = self::kind($uid);
        $set = $kind ? Db::one('SELECT gallery, editor FROM my_gallery_access WHERE who IN (?, ?) ORDER BY who = ? DESC LIMIT 1', [$uid, $kind, $uid]) : null;
        $on = $kind !== null && (!$set || (int) $set['gallery'] === 1);
        self::$mineFor = $uid;
        return self::$mine = ['kind' => $kind, 'gallery' => $on, 'editor' => $on && (!$set || (int) $set['editor'] === 1)];
    }

    /** May the signed-in person open files of this folder of the private "gallery" storage? (Storage.php) */
    public static function mayRead(string $name): bool
    {
        return Ctx::uid() !== null && explode('/', $name)[0] === Ctx::uid() && self::access()['gallery'];
    }

    /** May they add this file? Pictures only, in their own folder, while there is room. */
    public static function mayUpload(string $name): bool
    {
        return self::mayRead($name) && preg_match('#^[0-9a-f-]{36}/[A-Za-z0-9._-]+\.(jpe?g|png|webp|gif)$#i', $name) === 1 && self::used((string) Ctx::uid()) < self::LIMIT;
    }

    private static function used(string $uid): int
    {
        return (int) Db::value('SELECT COALESCE(SUM(size_bytes), 0) FROM my_gallery_items WHERE user_id = ?', [$uid]);
    }

    // ---------------------------------------------------------- pictures --
    private static function out(array $r): array
    {
        $link = static function (?string $path): ?string {
            $l = $path ? Storage::grant('gallery', $path, 21600) : null;
            return $l ? '/storage/v1' . $l : null;
        };
        return ['id' => $r['id'], 'code' => sprintf('CRDC-PIC-%05d', $r['no']), 'original_id' => $r['original_id'], 'name' => $r['name'], 'title' => $r['title'], 'alt' => $r['alt'], 'caption' => $r['caption'],
            'mime' => $r['mime'], 'size' => (int) $r['size_bytes'], 'width' => $r['width'] === null ? null : (int) $r['width'], 'height' => $r['height'] === null ? null : (int) $r['height'],
            'recipe' => $r['recipe'] ? json_decode((string) $r['recipe'], true) : null, 'created_at' => Db::isoOut((string) $r['created_at']),
            'link' => $link($r['path']), 'thumb' => $link($r['thumb'] ?: $r['path'])];
    }

    private static function mine(string $id): array
    {
        $r = Db::isUuid($id) ? Db::one('SELECT * FROM my_gallery_items WHERE id = ? AND user_id = ?', [$id, Ctx::uid()]) : null;
        return $r ?? self::bad('This picture was not found', 404);
    }

    private static function listMine(): array
    {
        $rows = Db::all('SELECT * FROM my_gallery_items WHERE user_id = ? ORDER BY created_at DESC, no DESC', [Ctx::uid()]);
        return ['items' => array_map(self::out(...), $rows), 'used' => self::used((string) Ctx::uid()), 'limit' => self::LIMIT, 'access' => self::access()];
    }

    private static function text(mixed $v, int $max): ?string
    {
        $v = is_string($v) ? trim($v) : '';
        return $v === '' ? null : mb_substr($v, 0, $max);
    }

    /** The uploaded file, checked by its content and not only by its name. */
    private static function file(mixed $path): array
    {
        $path = is_string($path) ? $path : '';
        if (!self::mayRead($path) || str_contains($path, '..')) self::bad('Unknown file');
        $file = Storage::localPath('gallery', $path);
        if (!is_file($file)) self::bad('The file was not uploaded');
        $i = @getimagesize($file);
        $want = self::TYPES[strtolower(pathinfo($path, PATHINFO_EXTENSION))] ?? '';
        if (!$i || $want === '' || $i['mime'] !== $want) {
            if (!Db::value('SELECT 1 FROM my_gallery_items WHERE path = ? OR thumb = ?', [$path, $path])) @unlink($file);
            self::bad('This file is not a picture that can be opened. Use JPG, PNG, WebP or GIF.');
        }
        return ['path' => $path, 'mime' => $want, 'size' => (int) filesize($file), 'w' => $i[0], 'h' => $i[1]];
    }

    private static function register(array $b): array
    {
        $f = self::file($b['path'] ?? null);
        if ($had = Db::one('SELECT * FROM my_gallery_items WHERE path = ?', [$f['path']])) return ['item' => self::out($had)];   // sent twice (Retry)
        $t = empty($b['thumb']) ? null : self::file($b['thumb']);
        $orig = null;
        if (!empty($b['original_id'])) {
            if (!self::access()['editor']) self::bad('The image editor is not switched on for your account', 403);
            $orig = self::mine((string) $b['original_id']);
            if ($orig['original_id']) $orig = self::mine((string) $orig['original_id']);   // always the true original
        }
        $size = $f['size'] + ($t['size'] ?? 0);
        if (self::used((string) Ctx::uid()) + $size > self::LIMIT) {
            foreach (array_filter([$f['path'], $t['path'] ?? null]) as $p) @unlink(Storage::localPath('gallery', $p));
            self::bad('Your gallery is full (300 MB). Delete pictures you no longer need first.');
        }
        $recipe = is_array($b['recipe'] ?? null) && $orig ? json_encode($b['recipe'], JSON_UNESCAPED_UNICODE | JSON_UNESCAPED_SLASHES) : null;
        if ($recipe !== null && strlen($recipe) > 4194304) $recipe = null;   // the picture is kept; only going on from this step is not
        $id = Db::uuid();
        Db::run('INSERT INTO my_gallery_items (id, user_id, original_id, path, thumb, name, title, alt, caption, mime, size_bytes, width, height, recipe) VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?,?)', [
            $id, Ctx::uid(), $orig['id'] ?? null, $f['path'], $t['path'] ?? null, self::text($b['name'] ?? null, 300), self::text($b['title'] ?? null, 300), self::text($b['alt'] ?? null, 500),
            self::text($b['caption'] ?? null, 2000), $f['mime'], $size, $f['w'], $f['h'], $recipe]);
        return ['item' => self::out(self::mine($id))];
    }

    private static function update(string $id, array $b): array
    {
        self::mine($id);
        Db::run('UPDATE my_gallery_items SET title = ?, alt = ?, caption = ? WHERE id = ?', [self::text($b['title'] ?? null, 300), self::text($b['alt'] ?? null, 500), self::text($b['caption'] ?? null, 2000), $id]);
        return ['item' => self::out(self::mine($id))];
    }

    private static function delete(string $id): array
    {
        self::mine($id);
        $rows = Db::all('SELECT path, thumb FROM my_gallery_items WHERE id = ? OR original_id = ?', [$id, $id]);
        Db::run('DELETE FROM my_gallery_items WHERE id = ?', [$id]);
        foreach ($rows as $r) foreach (array_filter([$r['path'], $r['thumb']]) as $p) @unlink(Storage::localPath('gallery', $p));
        return ['ok' => true, 'deleted' => count($rows)];
    }

    /**
     * A copy of a picture for the person's own work. The gallery picture stays private and unchanged; the copy is
     * shown to others only once the work that uses it is approved. The same picture is copied only once.
     */
    private static function use(string $id, string $for): array
    {
        $r = self::mine($id);
        $kind = self::access()['kind'];
        $ext = strtolower(pathinfo((string) $r['path'], PATHINFO_EXTENSION));
        if ($for === 'studio') {
            $to = 'students/' . Ctx::uid() . "/gallery-$id.$ext";
            if (!Students::mayUpload($to)) self::bad('Open MY STUDIO first, then add your pictures to a work', 403);
        } elseif ($for === 'draft' && $kind === 'artist' && (Ctx::can('content.create') || Ctx::can('content.edit_own') || Ctx::can('media.upload'))) {
            $to = "originals/my-gallery/$id.$ext";
        } else {
            self::bad('This picture cannot be used here', 403);
        }
        $file = Storage::localPath('media', $to);
        if (!is_file($file)) {
            $dir = dirname($file);
            if (!is_dir($dir) && !@mkdir($dir, 0750, true) && !is_dir($dir)) throw new HttpError(500, 'Could not save the file');
            if (!@copy(Storage::localPath('gallery', (string) $r['path']), $file)) throw new HttpError(500, 'Could not save the file');
            @chmod($file, 0640);
        }
        $url = Storage::publicUrlFor($to);
        $asset = null;
        if ($for === 'draft') {
            $asset = Db::value('SELECT id FROM media_assets WHERE path = ?', [$to]);
            if (!$asset) {
                $asset = Db::uuid();
                Db::run("INSERT INTO media_assets (id, bucket, path, url, kind, mime, size_bytes, width, height, name, title, alt, caption, section, role, uploaded_by) VALUES (?, 'media', ?, ?, 'image', ?, ?, ?, ?, ?, ?, ?, ?, 'my_gallery', 'original', ?)",
                    [$asset, $to, $url, $r['mime'], (int) filesize($file), $r['width'], $r['height'], $r['name'], $r['title'], $r['alt'], $r['caption'], Ctx::uid()]);
                Activity::log(['action' => 'media.upload', 'section' => 'media', 'entity' => 'media', 'entity_id' => $asset, 'detail' => ['path' => $to, 'kind' => 'image', 'role' => 'original', 'for' => 'my_gallery']]);
            }
        }
        return ['url' => $url, 'asset_id' => $asset, 'title' => $r['title'], 'alt' => $r['alt'], 'caption' => $r['caption'], 'width' => $r['width'], 'height' => $r['height']];
    }

    // ----------------------------------------------------- administrator --
    private static function people(): array
    {
        $set = [];
        foreach (Db::all('SELECT who, gallery, editor FROM my_gallery_access') as $r) $set[$r['who']] = ['gallery' => (int) $r['gallery'] === 1, 'editor' => (int) $r['editor'] === 1];
        $groups = [];
        foreach (self::GROUPS as $g) $groups[$g] = $set[$g] ?? ['gallery' => true, 'editor' => true];
        $out = [];
        foreach (['artist' => self::ARTIST, 'student' => self::STUDENT] as $kind => $where) {
            foreach (Db::all("SELECT p.id, p.full_name, p.email, (SELECT COUNT(*) FROM my_gallery_items i WHERE i.user_id = p.id) AS pictures,
                    (SELECT COALESCE(SUM(size_bytes), 0) FROM my_gallery_items i WHERE i.user_id = p.id) AS size FROM profiles p WHERE $where ORDER BY p.full_name, p.email") as $p) {
                $out[] = ['id' => $p['id'], 'name' => $p['full_name'] ?: $p['email'], 'email' => $p['email'], 'kind' => $kind, 'pictures' => (int) $p['pictures'], 'size' => (int) $p['size'],
                    'own' => isset($set[$p['id']])] + ($set[$p['id']] ?? $groups[$kind]);
            }
        }
        return ['groups' => $groups, 'people' => $out, 'limit' => self::LIMIT];
    }

    /** Name for the activity log; refuses anybody who is neither an artist collaborator nor a student. */
    private static function whoName(string $who): string
    {
        if (in_array($who, self::GROUPS, true)) return $who === 'artist' ? 'All artist collaborators' : 'All students';
        if (!Db::isUuid($who) || !self::kind($who)) self::bad('Only artist collaborators and students can have a gallery', 404);
        return (string) (Db::value('SELECT COALESCE(NULLIF(full_name, \'\'), email) FROM profiles WHERE id = ?', [$who]) ?? '');
    }

    private static function set(string $who, array $b): array
    {
        self::whoName($who);
        if (!is_bool($b['gallery'] ?? null) || !is_bool($b['editor'] ?? null)) self::bad('Choose on or off');
        self::choose($who, $b['gallery'], $b['editor']);
        return self::people();
    }

    public static function choose(string $who, bool $gallery, bool $editor): void
    {
        $name = self::whoName($who);
        $g = $gallery ? 1 : 0;
        $e = $g && $editor ? 1 : 0;   // the editor is a part of the gallery
        Db::run('INSERT INTO my_gallery_access (who, gallery, editor, updated_by) VALUES (?,?,?,?) ON DUPLICATE KEY UPDATE gallery = VALUES(gallery), editor = VALUES(editor), updated_by = VALUES(updated_by)', [$who, $g, $e, Ctx::uid()]);
        Payments::audit(Ctx::uid(), 'staff.gallery_access', 'profile', Db::isUuid($who) ? $who : null, ['title' => $name, 'gallery' => $g ? 'on' : 'off', 'editor' => $e ? 'on' : 'off']);
    }

    /** Back to the setting of the whole group. */
    private static function reset(string $who): array
    {
        $name = self::whoName($who);
        if (!Db::isUuid($who)) self::bad('Choose a person');
        Db::run('DELETE FROM my_gallery_access WHERE who = ?', [$who]);
        Payments::audit(Ctx::uid(), 'staff.gallery_access', 'profile', $who, ['title' => $name, 'gallery' => 'group setting', 'editor' => 'group setting']);
        return self::people();
    }
}
