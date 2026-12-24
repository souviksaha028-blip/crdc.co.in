<?php
// FILE #1059 · API: sign-out after inactivity (checked on the server) and the sign-in page slideshow · see docs/FILE-MAP.md
/* ==========================================================================
   CRDC — Sessions
   Every account (customer, student, collaborator, staff, administrator) is
   signed out after a period without genuine activity: 30 minutes unless the
   administrator chose another time (site_settings 'session').
   - The server keeps the time of the last genuine activity (auth_sessions.active_at).
     A real action (any change sent to the server) or the browser's "still here"
     ping after the person used the page moves it on. Reading, background checks
     and token refreshes do not.
   - When the time has passed, the session row is deleted: the access token and
     the refresh token stop working at once, whatever the browser does.
   - functions/v1/session: status (time left, not counted as activity), ping.
   The sign-in pages' slideshow (site_settings 'login_slides') is cleaned here too.
   ========================================================================== */
declare(strict_types=1);

namespace Crdc;

final class Sessions
{
    public const KEY = 'session';
    public const SLIDES = 'login_slides';
    public const LAYOUT = 'login_layout';
    public const DEFAULT_IDLE = 30;     // minutes
    public const DEFAULT_WARN = 120;    // seconds of warning before the end
    private const TOUCH_EVERY = 30;     // seconds: at most one write per session in this time
    private static ?array $policy = null;

    /** The inactivity rule: ['idle_minutes' => 5…480, 'warn_seconds' => 30…300]. */
    public static function policy(): array
    {
        if (self::$policy !== null) return self::$policy;
        $v = Db::value('SELECT value FROM site_settings WHERE `key` = ?', [self::KEY]);
        return self::$policy = self::clean($v ? json_decode((string) $v, true) : []);
    }

    public static function forget(): void { self::$policy = null; }

    public static function clean(mixed $v): array
    {
        $v = is_array($v) ? $v : [];
        $idle = (int) ($v['idle_minutes'] ?? self::DEFAULT_IDLE);
        $idle = $idle >= 5 && $idle <= 480 ? $idle : self::DEFAULT_IDLE;
        $warn = (int) ($v['warn_seconds'] ?? self::DEFAULT_WARN);
        $warn = max(30, min(300, $warn, intdiv($idle * 60, 2)));
        return ['idle_minutes' => $idle, 'warn_seconds' => $warn];
    }

    public static function idleSeconds(): int { return self::policy()['idle_minutes'] * 60; }

    /** SQL for "seconds since the last genuine activity" of an auth_sessions row (older rows have no active_at yet). */
    public const IDLE_SQL = 'TIMESTAMPDIFF(SECOND, COALESCE(active_at, last_seen_at), UTC_TIMESTAMP(6))';

    /** True (and the session is ended) when the row has been inactive for too long. */
    public static function endIfIdle(array $row): bool
    {
        if ((int) ($row['idle_for'] ?? 0) < self::idleSeconds()) return false;
        Db::run('DELETE FROM auth_sessions WHERE id = ?', [$row['id']]);
        Activity::logFor((string) $row['user_id'], 'logout', 'ok', ['reason' => 'inactivity', 'minutes' => self::policy()['idle_minutes']]);
        return true;
    }

    /** Record genuine activity (written at most every 30 seconds unless forced). */
    public static function touch(string $sid, bool $force = false): void
    {
        if ($sid === '') return;
        Db::run('UPDATE auth_sessions SET active_at = UTC_TIMESTAMP(6) WHERE id = ?' . ($force ? '' : ' AND (active_at IS NULL OR active_at < UTC_TIMESTAMP(6) - INTERVAL ' . self::TOUCH_EVERY . ' SECOND)'), [$sid]);
    }

    /** After the caller is known: a change sent to the server counts as activity; reading, refreshing and status checks do not. */
    public static function afterIdentify(string $area, string $path): void
    {
        if (!Ctx::$user || !Ctx::$sessionId) return;
        $m = $_SERVER['REQUEST_METHOD'] ?? 'GET';
        if (in_array($m, ['GET', 'HEAD', 'OPTIONS'], true)) return;
        if ($area === 'auth' && in_array($path, ['token', 'logout'], true)) return;
        if ($area === 'functions' && $path === 'session') return;   // the session function decides for itself
        self::touch(Ctx::$sessionId);
    }

    /** Cron: end every session that has been inactive for too long. */
    public static function sweep(): int
    {
        return Db::run('DELETE FROM auth_sessions WHERE ' . self::IDLE_SQL . ' >= ?', [self::idleSeconds()])->rowCount();
    }

    /** functions/v1/session */
    public static function route(): never
    {
        $b = Http::json();
        $a = (string) ($b['action'] ?? 'status');
        if ($a === 'policy') Http::send(self::policy());   // public: the browser needs it before anyone signs in
        if (!Ctx::$user || !Ctx::$sessionId) throw new HttpError(401, 'Your session has ended. Please sign in again.');
        if ($a === 'ping') self::touch(Ctx::$sessionId, true);
        elseif ($a !== 'status') throw new HttpError(400, 'Unknown action');
        $idleFor = (int) Db::value('SELECT ' . self::IDLE_SQL . ' FROM auth_sessions WHERE id = ?', [Ctx::$sessionId]);
        $p = self::policy();
        Http::send($p + ['remaining_seconds' => max(0, $p['idle_minutes'] * 60 - $idleFor)]);
    }

    /* ------------------------------------------------- sign-in slideshow -- */
    /** site_settings 'login_slides': {interval 4–20 s, slides [{image, title, text}] up to 12}. Pictures: the site's own files or the media library. */
    public static function cleanSlides(mixed $v): array
    {
        $v = is_array($v) ? $v : [];
        $iv = (int) ($v['interval'] ?? 7);
        $out = ['interval' => $iv >= 4 && $iv <= 20 ? $iv : 7, 'slides' => []];
        foreach (array_slice(is_array($v['slides'] ?? null) ? array_values($v['slides']) : [], 0, 12) as $s) {
            if (!is_array($s)) continue;
            $img = trim((string) ($s['image'] ?? ''));
            if (!self::safeImage($img)) continue;
            $t = fn($k, $n) => mb_substr(trim((string) preg_replace('/\p{C}/u', ' ', (string) ($s[$k] ?? ''))), 0, $n);
            $out['slides'][] = ['image' => $img, 'section' => $t('section', 60), 'title' => $t('title', 90), 'text' => $t('text', 260), 'alt' => $t('alt', 160)];
        }
        return $out;
    }

    /** site_settings 'login_layout': where the administrator dragged the links to the other sign-in windows.
        {window: {link: {x, y}, text: {key: words}, bg}}, x and y in % of the page (0–100); only these windows, their own links,
        the listed writing (plain text) and a site or Media Library picture as background. */
    public const WORDS = ['full' => 80, 'hello' => 120, 'fields' => 160, 'eyebrow' => 60, 'title' => 90, 'lede' => 300, 'foot' => 80];
    public const LINKS = ['customer' => ['admin', 'student', 'collab'], 'student' => ['customer', 'collab'], 'collab' => ['customer', 'admin'], 'staff' => ['admin', 'customer'], 'admin' => ['staff', 'customer']];
    public static function cleanLayout(mixed $v): array|object
    {
        $out = [];
        foreach (self::LINKS as $w => $links) {
            $win = is_array($v) && is_array($v[$w] ?? null) ? $v[$w] : null;
            if (!$win) continue;
            // The link to the student collaborators' window is newer than some saved places: it goes under its neighbour.
            if ($w === 'customer' && !isset($win['student']) && is_numeric($win['collab']['x'] ?? null) && is_numeric($win['collab']['y'] ?? null)) $win['student'] = ['x' => $win['collab']['x'], 'y' => (float) $win['collab']['y'] + 7];
            $placed = [];
            foreach ($links as $l) {
                $p = $win[$l] ?? null;
                if (!is_array($p) || !is_numeric($p['x'] ?? null) || !is_numeric($p['y'] ?? null)) continue;
                $placed[$l] = ['x' => round(max(0, min(100, (float) $p['x'])), 2), 'y' => round(max(0, min(100, (float) $p['y'])), 2)];
            }
            if (count($placed) === count($links)) $out[$w] = $placed;   // all of a window's links, or none
            // The writing: plain words only (shown as text), line breaks kept
            $lim = self::WORDS; foreach ($links as $l) $lim['link_' . $l] = 40;
            $text = [];
            foreach ($lim as $k => $n) {
                $t = $win['text'][$k] ?? null;
                if (!is_string($t)) continue;
                $t = preg_replace('/\n{3,}/', "\n\n", (string) preg_replace('/[^\P{C}\n]/u', ' ', str_replace("\r", '', $t)));
                $t = trim(mb_substr($t, 0, $n));
                if ($t !== '') $text[$k] = $t;
            }
            if ($text) $out[$w]['text'] = $text;
            $bg = is_string($win['bg'] ?? null) ? trim($win['bg']) : '';
            if ($bg !== '' && self::safeImage($bg)) $out[$w]['bg'] = $bg;
        }
        return $out ?: (object) [];
    }

    private static function safeImage(string $u): bool
    {
        if ($u === '' || strlen($u) > 500 || str_contains($u, '..') || preg_match('/[\s"\'<>\\\\]/', $u)) return false;
        // The site's own pictures, or a public media-library file
        return (bool) preg_match('#^(assets/images/[A-Za-z0-9._/\-]+|/?api/storage/v1/object/public/media/[A-Za-z0-9._/\-]+|https?://[A-Za-z0-9.:\-]+/api/storage/v1/object/public/media/[A-Za-z0-9._/\-]+)\.(jpe?g|png|webp|avif)$#i', $u);
    }
}
