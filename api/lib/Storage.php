<?php
// FILE #1015 · API: file uploads and downloads (Supabase Storage compatible) · see docs/FILE-MAP.md
declare(strict_types=1);

namespace Crdc;

/**
 * /storage/v1: the two buckets the site uses, kept as plain files in a folder
 * OUTSIDE public_html (config storage_dir/<bucket>/<path>). Every file is
 * served through this code, so the access rules below always apply.
 *
 *   media    public read; write needs the content or shop permission   (50 MB)
 *   uploads  private; owners write into <their id>/, visitors into anon/,
 *            staff with the requests permission anywhere; read by the owner
 *            or staff with the requests or bookings permission           (20 MB)
 *   chat     private; the people of a team conversation read and add files  (50 MB)
 */
final class Storage
{
    private const BUCKETS = [
        'media' => ['public' => true, 'limit' => 52428800],
        'uploads' => ['public' => false, 'limit' => 20971520],
        'chat' => ['public' => false, 'limit' => 52428800],   // files in team messages: <conversation>/<file>
        'gallery' => ['public' => false, 'limit' => 52428800],   // My Gallery: <owner>/<file>, pictures only
        'jobs' => ['public' => false, 'limit' => 52428800],   // files in job orders: <who added it>/<file>; others get links from Jobs.php
    ];
    /** Types a browser may show in the page; everything else downloads. */
    private const INLINE = [
        'jpg' => 'image/jpeg', 'jpeg' => 'image/jpeg', 'png' => 'image/png', 'gif' => 'image/gif',
        'webp' => 'image/webp', 'avif' => 'image/avif', 'pdf' => 'application/pdf',
        'mp4' => 'video/mp4', 'webm' => 'video/webm', 'mp3' => 'audio/mpeg', 'm4a' => 'audio/mp4',
        'wav' => 'audio/wav', 'txt' => 'text/plain; charset=utf-8',
        // Fonts (only ever written by functions/v1/fonts, after checking the file): served as fonts, never as a page.
        'woff2' => 'font/woff2', 'woff' => 'font/woff', 'ttf' => 'font/ttf', 'otf' => 'font/otf',
    ];
    private const DOWNLOAD = [
        'svg' => 'image/svg+xml', 'html' => 'text/html', 'htm' => 'text/html', 'zip' => 'application/zip',
        'doc' => 'application/msword', 'docx' => 'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
        'xls' => 'application/vnd.ms-excel', 'xlsx' => 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
        'ppt' => 'application/vnd.ms-powerpoint', 'pptx' => 'application/vnd.openxmlformats-officedocument.presentationml.presentation',
        'csv' => 'text/csv', 'heic' => 'image/heic', 'tif' => 'image/tiff', 'tiff' => 'image/tiff', 'psd' => 'image/vnd.adobe.photoshop',
        'ai' => 'application/postscript', 'eps' => 'application/postscript', 'mov' => 'video/quicktime',
    ];
    private const SIGN_MAX = 7 * 86400;

    private static string $dir = '';
    private static string $secret = '';

    public static function init(array $cfg): void
    {
        self::$dir = rtrim((string) ($cfg['storage_dir'] ?? ''), '/');
        self::$secret = (string) ($cfg['jwt_secret'] ?? '');
    }

    // ------------------------------------------------------------ router --
    public static function route(string $path): never
    {
        if (self::$dir === '') throw new HttpError(500, 'File storage is not set up');
        $m = Http::method();
        $p = explode('/', $path);
        if (($p[0] ?? '') !== 'object') throw new HttpError(404, 'Not found');
        $kind = $p[1] ?? '';

        if ($kind === 'public' && in_array($m, ['GET', 'HEAD'], true)) {
            [$b, $name] = self::target(array_slice($p, 2));
            if (!self::BUCKETS[$b]['public']) throw new HttpError(400, 'Bucket not found');
            self::serve($b, $name);
        }
        if ($kind === 'authenticated' && in_array($m, ['GET', 'HEAD'], true)) {
            [$b, $name] = self::target(array_slice($p, 2));
            self::requireRead($b, $name);
            self::serve($b, $name);
        }
        if ($kind === 'sign') {
            if ($m === 'GET' || $m === 'HEAD') self::serveSigned(array_slice($p, 2));
            if ($m === 'POST' && count($p) === 3) self::signMany($p[2]);
            if ($m === 'POST') self::sign(array_slice($p, 2));
        }
        if ($kind === 'list' && $m === 'POST' && count($p) === 3) self::list($p[2]);
        if ($m === 'DELETE' && count($p) === 2) self::remove($kind);
        if ($m === 'DELETE' && count($p) > 2) {
            [$b, $name] = self::target(array_slice($p, 1));
            self::removeOne($b, $name);
        }
        if (in_array($m, ['POST', 'PUT'], true) && count($p) > 2) self::upload(array_slice($p, 1), $m === 'PUT');
        if (in_array($m, ['GET', 'HEAD'], true) && count($p) > 2) {
            [$b, $name] = self::target(array_slice($p, 1));
            self::requireRead($b, $name);
            self::serve($b, $name);
        }
        throw new HttpError(404, 'Not found');
    }

    // ------------------------------------------------------------- rules --
    private static function canRead(string $b, string $name): bool
    {
        if (Ctx::$service || $b === 'media') return true;
        if ($b === 'chat') return TeamChat::mayUseFiles($name);
        if ($b === 'gallery') return MyGallery::mayRead($name);
        $folder = explode('/', $name)[0];
        if ($b === 'jobs') return Ctx::uid() !== null && $folder === Ctx::uid();
        // Student IDs and other documents of an application: the applicant, and staff who review applications.
        if (preg_match('#^[^/]+/collab/#', $name)) return Ctx::uid() !== null && ($folder === Ctx::uid() || Ctx::can('collaborators.view'));
        return Ctx::uid() !== null && ($folder === Ctx::uid() || self::staffFiles());
    }

    private static function requireRead(string $b, string $name): void
    {
        // Same answer for "not allowed" and "missing", so names cannot be probed.
        if (!self::canRead($b, $name)) throw new HttpError(400, 'Object not found', 'not_found');
    }

    private static function canWrite(string $b, string $name): bool
    {
        if (Ctx::$service) return true;
        if ($b === 'chat') return TeamChat::mayUseFiles($name, true);
        if ($b === 'gallery') return MyGallery::mayUpload($name);
        if ($b === 'jobs') return Ctx::uid() !== null && explode('/', $name)[0] === Ctx::uid() && Jobs::takesPart();
        // Fonts only come in through functions/v1/fonts, which checks each file (Fonts::inspect).
        if ($b === 'media' && self::isFont($name)) return false;
        if ($b === 'media') return self::mediaWriter($name) || Students::mayUpload($name);   // students: pictures in their own folder only
        $folder = explode('/', $name)[0];
        if (Ctx::uid() === null) return $folder === 'anon';
        return $folder === Ctx::uid() || Ctx::can('requests.status');
    }

    /** Overwrite or delete: media writers, or staff with requests in uploads (no anon). */
    private static function canChange(string $b, string $name): bool
    {
        if (Ctx::$service) return true;
        if ($b === 'jobs' || $b === 'gallery') return false;   // gallery pictures are deleted through functions/v1/my-gallery
        if ($b === 'chat') return false;   // taken back only with the message (TeamChat::delete)
        // Replacing or deleting a website file changes the live site at once: administrator only.
        // Original uploads are never overwritten or removed here: only the Media Library deletes them,
        // after checking where they are used (Media::delete).
        if ($b === 'media' && self::isFont($name)) return false;   // removed through functions/v1/fonts, after the usage check
        if ($b === 'media') return Ctx::isAdmin() && !str_starts_with($name, 'originals/');
        if (preg_match('#^[^/]+/collab/#', $name)) return false;   // documents of an application stay with it
        return Ctx::uid() !== null && Ctx::can('requests.status');
    }

    /** Client attachments and receipts: staff who can see requests or bookings. */
    private static function staffFiles(): bool
    {
        return Ctx::can('requests.view') || Ctx::can('bookings.view');
    }

    /**
     * Upload a NEW website image or document: anyone who may add images to a draft. A new file is not
     * shown anywhere until the administrator approves the draft that uses it.
     */
    private static function mediaWriter(string $name = ''): bool
    {
        if (Ctx::isAdmin()) return true;
        // Creative Editor & Media Library: "Upload" is needed for every website file, and video files need a video permission.
        if (!Ctx::can('media.upload')) return false;
        if (in_array(self::ext($name), ['mp4', 'webm', 'mov', 'm4v'], true) && !Ctx::can('media.video') && !Ctx::can('journal.upload_videos')) return false;
        $perms = ['content.media', 'research.create', 'research.edit_own', 'research.edit_all', 'artworks.details', 'pricing.manage', 'courses.manage',
            'journal.upload_images', 'journal.upload_videos', 'media.image', 'media.video'];
        foreach (array_keys(Access::WEB_KEYS) as $c) $perms[] = "$c.media";
        foreach (['web_founder.edit', 'web_privacy.edit'] as $p) $perms[] = $p;   // documents linked from those pages
        foreach ($perms as $p) if (Ctx::can($p)) return true;
        return false;
    }

    /** The file on disk for a bucket path (server code only; the path must already be safe). */
    public static function localPath(string $bucket, string $name): string
    {
        if (self::$dir === '') throw new HttpError(500, 'File storage is not set up');
        return self::file($bucket, self::cleanName($name));
    }

    /** The public address of a website file, as the pages build it (supabase-js getPublicUrl). */
    public static function publicUrlFor(string $name): string
    {
        return Mail::siteUrl('api/storage/v1/object/public/media/' . implode('/', array_map('rawurlencode', explode('/', $name))));
    }

    // ------------------------------------------------------------- paths --
    /** [bucket, name] from path segments, with every segment checked. */
    private static function target(array $parts): array
    {
        $b = array_shift($parts) ?? '';
        if (!isset(self::BUCKETS[$b])) throw new HttpError(400, 'Bucket not found', 'not_found');
        $name = self::cleanName(implode('/', array_map('rawurldecode', $parts)));
        return [$b, $name];
    }

    private static function cleanName(string $name): string
    {
        $name = trim($name, '/');
        if ($name === '' || strlen($name) > 900) throw new HttpError(400, 'Invalid file name', 'InvalidKey');
        foreach (explode('/', $name) as $seg) {
            // No hidden files (.htaccess), no "..", no control or shell characters.
            if ($seg === '' || $seg[0] === '.' || !preg_match('/^[\p{L}\p{N} ._()+,@=-]+$/u', $seg)) {
                throw new HttpError(400, 'Invalid file name', 'InvalidKey');
            }
        }
        return $name;
    }

    private static function file(string $b, string $name): string
    {
        return self::$dir . '/' . $b . '/' . $name;
    }

    private static function isFont(string $name): bool
    {
        return str_starts_with($name, 'fonts/') || in_array(self::ext($name), ['woff2', 'woff', 'ttf', 'otf', 'ttc', 'eot'], true);
    }

    private static function ext(string $name): string
    {
        return strtolower(pathinfo($name, PATHINFO_EXTENSION));
    }

    public static function mime(string $name): string
    {
        $e = self::ext($name);
        return self::INLINE[$e] ?? self::DOWNLOAD[$e] ?? 'application/octet-stream';
    }

    // ------------------------------------------------------------ upload --
    private static function upload(array $parts, bool $isUpdate): never
    {
        [$b, $name] = self::target($parts);
        $upsert = $isUpdate || strtolower(Http::header('x-upsert')) === 'true';
        $f = self::file($b, $name);
        $exists = is_file($f);
        if (!self::canWrite($b, $name) || (($exists || $isUpdate) && !self::canChange($b, $name))) {
            throw new HttpError(403, 'new row violates row-level security policy', 'Unauthorized');
        }
        if ($exists && !$upsert) throw new HttpError(409, 'The resource already exists', 'Duplicate');
        if (!$exists && $isUpdate) throw new HttpError(400, 'Object not found', 'not_found');

        $limit = self::BUCKETS[$b]['limit'];
        if ($b === 'media' && in_array(self::ext($name), ['mp4', 'webm', 'mov', 'm4v'], true)) $limit = 157286400;   // videos: 150 MB
        $tmp = null;
        $upload = self::uploadedFile();
        if ($upload !== null) {
            if ($upload['error'] !== UPLOAD_ERR_OK) {
                $big = in_array($upload['error'], [UPLOAD_ERR_INI_SIZE, UPLOAD_ERR_FORM_SIZE], true);
                throw new HttpError($big ? 413 : 400, $big ? 'The object exceeded the maximum allowed size' : 'The upload did not finish', $big ? 'EntityTooLarge' : 'InvalidRequest');
            }
            $size = (int) $upload['size'];
            $src = $upload['tmp_name'];
        } else {
            // PHP ignores a multipart file whose field name is empty, which is how
            // supabase-js sends a Blob or File. The pages therefore send the file's
            // bytes as the body (upload(path, await file.arrayBuffer(), {contentType})).
            if (stripos(Http::header('Content-Type'), 'multipart/') === 0) {
                throw new HttpError(400, 'Send the file bytes as the request body (file.arrayBuffer()), or as a named form field', 'InvalidRequest');
            }
            $body = Http::rawBody();
            $size = strlen($body);
            if ($size === 0) throw new HttpError(400, 'Empty file', 'InvalidRequest');
            $src = null;
        }
        if ($size > $limit) throw new HttpError(413, 'The object exceeded the maximum allowed size', 'EntityTooLarge');

        $dir = dirname($f);
        if (!is_dir($dir) && !@mkdir($dir, 0750, true) && !is_dir($dir)) throw new HttpError(500, 'Could not save the file');
        $tmp = $dir . '/.up-' . bin2hex(random_bytes(6));
        $ok = $src !== null
            ? (is_uploaded_file($src) ? move_uploaded_file($src, $tmp) : copy($src, $tmp))
            : file_put_contents($tmp, $body) === $size;
        if (!$ok || !rename($tmp, $f)) {
            @unlink($tmp);
            throw new HttpError(500, 'Could not save the file');
        }
        @chmod($f, 0640);
        Http::send(['Id' => self::objectId($b, $name), 'Key' => $b . '/' . $name]);
    }

    /** The file from a multipart upload with a named field (supabase-js keeps names when given FormData). */
    private static function uploadedFile(): ?array
    {
        foreach ($_FILES as $f) {
            if (is_array($f) && isset($f['tmp_name']) && !is_array($f['tmp_name'])) return $f;
        }
        return null;
    }

    private static function objectId(string $b, string $name): string
    {
        $h = md5($b . '/' . $name);
        return sprintf('%s-%s-4%s-a%s-%s', substr($h, 0, 8), substr($h, 8, 4), substr($h, 13, 3), substr($h, 17, 3), substr($h, 20, 12));
    }

    // ------------------------------------------------------------- serve --
    private static function serve(string $b, string $name, bool $forceDownload = false): never
    {
        $f = self::file($b, $name);
        if (!is_file($f)) throw new HttpError(400, 'Object not found', 'not_found');
        $mime = self::mime($name);
        $inline = !$forceDownload && isset(self::INLINE[self::ext($name)]) && Http::param('download') === null;
        // ?download=<name> saves the file under that name, as Supabase does; without a name, under its own.
        $as = mb_substr(preg_replace('/[\x00-\x1f\x7f"\\\\\/]+/u', '', (string) (Http::param('download') ?? '')) ?? '', 0, 150);
        $as = $as !== '' ? $as : str_replace(['"', '\\'], '', basename($name));
        $etag = '"' . md5($name . filemtime($f) . filesize($f)) . '"';
        $headers = [
            'Content-Type' => $inline ? $mime : 'application/octet-stream',
            'Content-Length' => (string) filesize($f),
            'ETag' => $etag,
            'Last-Modified' => gmdate('D, d M Y H:i:s', (int) filemtime($f)) . ' GMT',
            'Cache-Control' => self::BUCKETS[$b]['public'] ? 'public, max-age=3600' : 'private, max-age=600',
            // Files come from the public. Never let one run as part of this site.
            'X-Content-Type-Options' => 'nosniff',
            'Content-Security-Policy' => "default-src 'none'; img-src 'self'; media-src 'self'; style-src 'unsafe-inline'; sandbox",
            'Content-Disposition' => ($inline ? 'inline' : 'attachment') . '; filename="' . preg_replace('/[^\x20-\x7e]/', '_', $as) . '"; filename*=UTF-8\'\'' . rawurlencode($as),
        ];
        if (Http::header('If-None-Match') === $etag) throw new Response(304, null, $headers);
        if (Http::method() === 'HEAD') throw new Response(200, null, $headers);
        throw new FileResponse($f, $headers);
    }

    // ------------------------------------------------------------- signs --
    /** A short-lived link to one private file, for a server route that has already checked who may see it. Relative to /storage/v1. */
    public static function grant(string $b, string $name, int $sec = 600): ?string
    {
        try { $name = self::cleanName($name); } catch (HttpError) { return null; }
        return is_file(self::file($b, $name)) ? self::signFor($b, $name, $sec) : null;
    }

    private static function signFor(string $b, string $name, mixed $expiresIn): string
    {
        $sec = max(1, min(self::SIGN_MAX, (int) $expiresIn));
        $token = Jwt::sign(['purpose' => 'storage', 'url' => $b . '/' . $name, 'iat' => time(), 'exp' => time() + $sec], self::$secret);
        return '/object/sign/' . $b . '/' . $name . '?token=' . $token;
    }

    private static function sign(array $parts): never
    {
        [$b, $name] = self::target($parts);
        self::requireRead($b, $name);
        if (!is_file(self::file($b, $name))) throw new HttpError(400, 'Object not found', 'not_found');
        Http::send(['signedURL' => self::signFor($b, $name, Http::json()['expiresIn'] ?? 60)]);
    }

    private static function signMany(string $bucket): never
    {
        [$b] = self::target([$bucket, 'x']);
        $body = Http::json();
        $out = [];
        foreach ((array) ($body['paths'] ?? []) as $raw) {
            try {
                $name = self::cleanName((string) $raw);
                $ok = self::canRead($b, $name) && is_file(self::file($b, $name));
            } catch (HttpError) {
                $ok = false;
                $name = (string) $raw;
            }
            $out[] = $ok
                ? ['path' => $name, 'signedURL' => self::signFor($b, $name, $body['expiresIn'] ?? 60), 'error' => null]
                : ['path' => $name, 'signedURL' => null, 'error' => 'Either the object does not exist or you do not have access to it'];
        }
        Http::send($out);
    }

    private static function serveSigned(array $parts): never
    {
        [$b, $name] = self::target($parts);
        $claims = Jwt::verify((string) Http::param('token'), self::$secret);
        if (!$claims || ($claims['purpose'] ?? '') !== 'storage' || ($claims['url'] ?? '') !== $b . '/' . $name) {
            throw new HttpError(400, 'Invalid or expired link', 'InvalidJWT');
        }
        self::serve($b, $name);
    }

    // -------------------------------------------------------------- list --
    private static function list(string $bucket): never
    {
        [$b] = self::target([$bucket, 'x']);
        $body = Http::json();
        $prefix = trim((string) ($body['prefix'] ?? ''), '/');
        if ($prefix !== '') $prefix = self::cleanName($prefix);
        // Listing a private folder needs the same right as reading files in it.
        if ($prefix === '' ? !(Ctx::$service || $b === 'media' || ($b === 'uploads' && self::staffFiles())) : !self::canRead($b, $prefix . '/x')) {
            Http::send([]);
        }
        $dir = self::$dir . '/' . $b . ($prefix !== '' ? '/' . $prefix : '');
        $search = mb_strtolower((string) ($body['search'] ?? ''));
        $items = [];
        foreach (is_dir($dir) ? (scandir($dir) ?: []) : [] as $entry) {
            if ($entry === '' || $entry[0] === '.') continue;
            if ($search !== '' && !str_contains(mb_strtolower($entry), $search)) continue;
            $full = $dir . '/' . $entry;
            if (is_dir($full)) {
                $items[] = ['name' => $entry, 'id' => null, 'updated_at' => null, 'created_at' => null, 'last_accessed_at' => null, 'metadata' => null];
                continue;
            }
            $t = gmdate('Y-m-d\TH:i:s', (int) filemtime($full)) . '.000Z';
            $items[] = [
                'name' => $entry, 'id' => self::objectId($b, ($prefix !== '' ? $prefix . '/' : '') . $entry),
                'updated_at' => $t, 'created_at' => $t, 'last_accessed_at' => $t,
                'metadata' => ['size' => filesize($full), 'mimetype' => self::mime($entry), 'cacheControl' => 'max-age=3600',
                    'lastModified' => $t, 'contentLength' => filesize($full), 'httpStatusCode' => 200, 'eTag' => '"' . md5($entry . filemtime($full)) . '"'],
            ];
        }
        $col = in_array($body['sortBy']['column'] ?? 'name', ['name', 'created_at', 'updated_at', 'last_accessed_at'], true) ? ($body['sortBy']['column'] ?? 'name') : 'name';
        $desc = strtolower((string) ($body['sortBy']['order'] ?? 'asc')) === 'desc';
        usort($items, function ($x, $y) use ($col, $desc) {
            // Folders first, like Supabase
            if (($x['id'] === null) !== ($y['id'] === null)) return $x['id'] === null ? -1 : 1;
            $c = strcmp((string) $x[$col], (string) $y[$col]) ?: strcmp($x['name'], $y['name']);
            return $desc ? -$c : $c;
        });
        $limit = max(1, min(1000, (int) ($body['limit'] ?? 100)));
        $offset = max(0, (int) ($body['offset'] ?? 0));
        Http::send(array_values(array_slice($items, $offset, $limit)));
    }

    // ------------------------------------------------------------ delete --
    private static function remove(string $bucket): never
    {
        [$b] = self::target([$bucket, 'x']);
        $out = [];
        foreach ((array) (Http::json()['prefixes'] ?? []) as $raw) {
            try { $name = self::cleanName((string) $raw); } catch (HttpError) { continue; }
            if (!self::canChange($b, $name)) continue;   // like RLS: silently skipped
            $f = self::file($b, $name);
            if (is_file($f) && @unlink($f)) $out[] = ['bucket_id' => $b, 'name' => $name, 'id' => self::objectId($b, $name)];
        }
        Http::send($out);
    }

    private static function removeOne(string $b, string $name): never
    {
        $f = self::file($b, $name);
        if (!self::canChange($b, $name) || !is_file($f)) throw new HttpError(400, 'Object not found', 'not_found');
        if (!@unlink($f)) throw new HttpError(500, 'Could not delete the file');
        Http::send(['message' => 'Successfully deleted']);
    }
}

/** A response whose body is a file on disk, streamed by the front controller. */
final class FileResponse extends Response
{
    public function __construct(public string $path, array $headers)
    {
        parent::__construct(200, null, $headers);
    }

    public function emit(): void
    {
        http_response_code(200);
        foreach ($this->headers as $k => $v) header($k . ': ' . $v);
        if (ob_get_level()) ob_end_clean();
        readfile($this->path);
    }
}
