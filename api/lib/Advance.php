<?php
// FILE #1060 · API: "Advance" homepage pop-up posts and their timing (third addendum §1) · see docs/FILE-MAP.md
declare(strict_types=1);

namespace Crdc;

/**
 * Advance: promotional / featured posts that pop up on the homepage only.
 *   advance_posts (data API): the administrator adds, edits, orders, publishes and deletes them. Visitors read only
 *   published posts inside their start and end dates (Policy). Every row is cleaned here before it is saved.
 *   site_settings 'advance': when they appear and how often (cleaned by Advance::cleanSettings):
 *     enabled         on/off for the whole feature
 *     first_delay     seconds after the homepage opens before the first pop-up (default 10)
 *     interval        seconds between one pop-up and the next (default 120)
 *     per_visit       at most this many pop-ups in one visit (default 3)
 *     repeat          after a visitor closes a post, when they may see it again: visit, day (default), week, never
 */
final class Advance
{
    public const KEY = 'advance';
    public const DEFAULTS = ['enabled' => true, 'first_delay' => 10, 'interval' => 120, 'per_visit' => 3, 'repeat' => 'day'];
    public const REPEAT = ['visit', 'day', 'week', 'never'];

    private static function raise(string $msg): never
    {
        throw new HttpError(400, $msg, 'P0001');
    }

    public static function cleanSettings(mixed $v): array
    {
        $v = is_array($v) ? $v : [];
        $int = fn(string $k, int $min, int $max) => max($min, min($max, (int) ($v[$k] ?? self::DEFAULTS[$k])));
        return [
            'enabled' => array_key_exists('enabled', $v) ? filter_var($v['enabled'], FILTER_VALIDATE_BOOLEAN) : true,
            'first_delay' => $int('first_delay', 0, 600),
            'interval' => $int('interval', 20, 3600),
            'per_visit' => $int('per_visit', 1, 10),
            'repeat' => in_array($v['repeat'] ?? '', self::REPEAT, true) ? $v['repeat'] : self::DEFAULTS['repeat'],
        ];
    }

    /** A picture of this site: assets/images/…, or a file of the media library. */
    public static function safeImage(string $u): bool
    {
        if ($u === '' || strlen($u) > 1000 || str_contains($u, '..') || preg_match('/[\s"\'<>\\\\]/', $u)) return false;
        return (bool) preg_match('#^(assets/images/|media/|/?api/storage/v1/object/public/media/|https?://[A-Za-z0-9.:\-]+/api/storage/v1/object/public/media/)[A-Za-z0-9._/\-]+\.(jpe?g|png|webp|avif|gif)$#i', $u);
    }

    /** A link: a page of this site (relative or starting with /), a section (#…), or an https/http address. Never javascript: or data:. */
    public static function safeLink(string $u): bool
    {
        if ($u === '' || strlen($u) > 1000 || preg_match('/[\s"\'<>\\\\]/', $u)) return false;
        if (preg_match('#^https?://[A-Za-z0-9.\-]+(:\d+)?(/|$|\?|\#)#i', $u)) return true;
        if (preg_match('#^[a-z][a-z0-9+.\-]*:#i', $u) || str_starts_with($u, '//')) return false;   // any other scheme
        return (bool) preg_match('#^[A-Za-z0-9/._\-?=&%\#]+$#', $u);
    }

    /** Clean one post before it is written (insert or the changed row). */
    public static function cleanPost(array $row): array
    {
        $text = fn($v, int $max) => trim(mb_substr(preg_replace('/[\x00-\x08\x0B\x0C\x0E-\x1F\x7F]/u', '', str_replace("\r", '', (string) ($v ?? ''))), 0, $max));
        if (array_key_exists('title', $row)) {
            $row['title'] = $text($row['title'], 160);
            if ($row['title'] === '') self::raise('Give the pop-up a title');
        }
        if (array_key_exists('body', $row)) { $b = preg_replace("/\n{3,}/", "\n\n", $text($row['body'], 2000)); $row['body'] = $b === '' ? null : $b; }
        foreach (['image_alt' => 300, 'link_label' => 80] as $k => $max) if (array_key_exists($k, $row)) { $t = $text($row[$k], $max); $row[$k] = $t === '' ? null : $t; }
        if (array_key_exists('image', $row)) {
            $u = trim((string) ($row['image'] ?? ''));
            if ($u !== '' && !self::safeImage($u)) self::raise('Choose the picture from the Media Library or the site’s own pictures');
            $row['image'] = $u === '' ? null : $u;
        }
        if (array_key_exists('link_url', $row)) {
            $u = trim((string) ($row['link_url'] ?? ''));
            if ($u !== '' && !self::safeLink($u)) self::raise('The link must be a page of this website or an address starting with https://');
            $row['link_url'] = $u === '' ? null : $u;
        }
        if (array_key_exists('priority', $row)) $row['priority'] = max(-100000, min(100000, (int) $row['priority']));
        return $row;
    }

    public static function beforeInsert(array $row): array
    {
        if (!array_key_exists('title', $row)) self::raise('Give the pop-up a title');
        $row = self::cleanPost($row);
        $row['created_by'] = Ctx::uid();
        return $row;
    }

    public static function beforeUpdate(array $old, array $new): array
    {
        $changed = array_filter($new, fn($v, $k) => !array_key_exists($k, $old) || $old[$k] !== $v, ARRAY_FILTER_USE_BOTH);
        $new = array_merge($new, self::cleanPost($changed));
        $new['created_by'] = $old['created_by'] ?? null;
        return $new;
    }
}
