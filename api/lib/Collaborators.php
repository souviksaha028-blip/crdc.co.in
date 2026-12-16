<?php
// FILE #1035 · API: Collaboration Management (collaborators, automatic profession categories, rename & merge) · see docs/FILE-MAP.md
declare(strict_types=1);

namespace Crdc;

/**
 * Collaborators are public website content: staff save drafts, the administrator publishes (Review.php).
 * The profession typed on a profile becomes its category when the profile is published. "photographer",
 * "Photographers " and "PHOTOGRAPHER" share one category (normKey). Categories can be renamed
 * (collaborators.professions) and merged (administrator only): functions/v1/professions.
 */
final class Collaborators
{
    /** Per-collaborator artwork switches; only the administrator changes them (Access::checkInsert/checkUpdate). */
    public const SWITCHES = ['art_sale', 'art_public', 'art_gallery', 'art_enquiries'];

    public const STATUS = ['active', 'ongoing', 'completed', 'paused', 'past'];

    private static function raise(string $msg, int $code = 400): never
    {
        throw new HttpError($code, $msg, $code === 403 ? '42501' : 'P0001');
    }

    /** "  Applied   Artists." -> "applied artist" (lower case, single spaces, simple singular). */
    public static function normKey(string $name): string
    {
        $s = mb_strtolower(trim($name));
        $s = (string) preg_replace('/[^\p{L}\p{N}]+/u', ' ', $s);
        $s = trim((string) preg_replace('/\s+/', ' ', $s));
        if ($s === '') return '';
        $words = explode(' ', $s);
        $w = array_pop($words);
        if (mb_strlen($w) > 4 && str_ends_with($w, 'ies')) $w = mb_substr($w, 0, -3) . 'y';
        elseif (mb_strlen($w) > 4 && preg_match('/(ss|sh|ch|x)es$/', $w)) $w = mb_substr($w, 0, -2);
        elseif (mb_strlen($w) > 3 && str_ends_with($w, 's') && !preg_match('/(ss|us|is)$/', $w)) $w = mb_substr($w, 0, -1);
        $words[] = $w;
        return mb_substr(implode(' ', $words), 0, 120);
    }

    private static function display(string $name): string
    {
        $s = trim((string) preg_replace('/\s+/', ' ', $name));
        return mb_substr(mb_strtoupper(mb_substr($s, 0, 1)) . mb_substr($s, 1), 0, 120);
    }

    private static function slugFor(string $key): string
    {
        $base = trim((string) preg_replace('/[^a-z0-9]+/', '-', $key), '-') ?: 'profession';
        $slug = $base;
        for ($i = 2; Db::value('SELECT 1 FROM professions WHERE slug = ?', [$slug]) && $i < 1000; $i++) $slug = $base . '-' . $i;
        return $slug;
    }

    /** The category for a typed profession, made when it does not exist yet. */
    public static function professionFor(string $typed): ?string
    {
        $key = self::normKey($typed);
        if ($key === '') return null;
        $found = Db::one('SELECT id, merged_into FROM professions WHERE norm_key = ?', [$key]);
        if ($found) return (string) ($found['merged_into'] ?: $found['id']);
        $id = Db::uuid();
        Db::run('INSERT INTO professions (id, name, norm_key, slug, sort, created_by) VALUES (?, ?, ?, ?, ?, ?)',
            [$id, self::display($typed), $key, self::slugFor($key), (int) Db::value('SELECT COALESCE(MAX(sort), 0) + 1 FROM professions'), Ctx::uid()]);
        Activity::queue(['action' => 'profession.create', 'section' => 'collaborators', 'entity' => 'professions', 'entity_id' => $id, 'new' => ['name' => self::display($typed)]]);
        return $id;
    }

    // ------------------------------------------------------------ writing --
    private static function url(mixed $v, string $what): ?string
    {
        $v = trim((string) ($v ?? ''));
        if ($v === '') return null;
        if (!preg_match('#^https?://[^\s<>"]+$#i', $v)) {
            if (preg_match('#^[a-z0-9.-]+\.[a-z]{2,}(/[^\s<>"]*)?$#i', $v)) return 'https://' . $v;
            self::raise("$what must be a web address (https://…)");
        }
        return mb_substr($v, 0, 500);
    }

    private static function media(mixed $list, bool $flags): array
    {
        $out = [];
        foreach (is_array($list) ? $list : [] as $m) {
            if (is_string($m)) $m = ['src' => $m];
            if (!is_array($m) || trim((string) ($m['src'] ?? '')) === '') continue;
            if (count($out) >= 60) self::raise('At most 60 items per list');
            $x = ['src' => mb_substr(trim((string) $m['src']), 0, 1000), 'caption' => mb_substr(trim((string) ($m['caption'] ?? '')), 0, 500)];
            if (!empty($m['poster'])) $x['poster'] = mb_substr((string) $m['poster'], 0, 1000);
            if ($flags) {
                $x['public'] = !array_key_exists('public', $m) || filter_var($m['public'], FILTER_VALIDATE_BOOLEAN);
                $x['featured'] = !empty($m['featured']) && filter_var($m['featured'], FILTER_VALIDATE_BOOLEAN) && $x['public'];
            }
            $out[] = $x;
        }
        return $out;
    }

    /** Before a collaborator is stored (data API, approvals and server code alike). */
    public static function beforeWrite(?array $old, array $row): array
    {
        if (trim((string) ($row['name'] ?? '')) === '') self::raise('The collaborator needs a name');
        if (array_key_exists('website', $row)) $row['website'] = self::url($row['website'], 'Website');
        if (array_key_exists('social', $row)) {
            $soc = [];
            foreach (is_array($row['social']) ? $row['social'] : [] as $s) {
                if (!is_array($s) || trim((string) ($s['url'] ?? '')) === '') continue;
                $soc[] = ['label' => mb_substr(trim((string) ($s['label'] ?? '')), 0, 60), 'url' => self::url($s['url'], 'Each social link')];
            }
            $row['social'] = array_slice($soc, 0, 20);
        }
        foreach (['photos' => true, 'videos' => false, 'works' => false] as $k => $flags) if (array_key_exists($k, $row)) $row[$k] = self::media($row[$k], $flags);
        if (isset($row['collab_status']) && !in_array($row['collab_status'], self::STATUS, true)) self::raise('Unknown collaboration status');
        // The typed profession files the collaborator under its category (made automatically).
        $typed = trim((string) ($row['profession'] ?? ''));
        if ($typed === '') {
            if (array_key_exists('profession', $row)) $row['profession_id'] = null;
        } elseif ($old === null || $typed !== trim((string) ($old['profession'] ?? '')) || empty($row['profession_id'])) {
            $row['profession'] = mb_substr(self::display($typed), 0, 120);
            $row['profession_id'] = self::professionFor($typed);
        }
        return $row;
    }

    /** What a visitor may see. */
    public static function redact(array $row): array
    {
        if (Ctx::$service || Ctx::isAdmin() || Ctx::can('collaborators.view')) return $row;
        if (isset($row['photos']) && is_array($row['photos'])) $row['photos'] = array_values(array_filter($row['photos'], fn($p) => !is_array($p) || ($p['public'] ?? true)));
        return $row;
    }

    // ---------------------------------------------- functions/v1/professions --
    public static function route(): never
    {
        $b = Http::json();
        match ((string) ($b['action'] ?? 'list')) {
            'list' => Http::send(self::list()),
            'rename' => Http::send(self::rename((string) ($b['id'] ?? ''), (string) ($b['name'] ?? ''), $b['description'] ?? null)),
            'merge' => Http::send(self::merge((string) ($b['from_id'] ?? ''), (string) ($b['into_id'] ?? ''))),
            default => throw new HttpError(400, 'Unknown action'),
        };
    }

    /** Every category with how many published collaborators it has (staff also see drafts). */
    private static function list(): array
    {
        $staff = Ctx::isAdmin() || Ctx::can('collaborators.view');
        $rows = Db::all('SELECT p.id, p.name, p.slug, p.description, p.sort,
                   SUM(c.status = \'published\') AS published, COUNT(c.id) AS total
            FROM professions p LEFT JOIN collaborators c ON c.profession_id = p.id
            WHERE p.merged_into IS NULL
            GROUP BY p.id, p.name, p.slug, p.description, p.sort ORDER BY p.sort, p.name');
        $out = [];
        foreach ($rows as $r) {
            $n = (int) $r['published'];
            if (!$staff && $n === 0) continue;   // visitors see categories that have someone in them
            $o = ['id' => $r['id'], 'name' => $r['name'], 'slug' => $r['slug'], 'description' => $r['description'], 'count' => $n];
            if ($staff) $o['total'] = (int) $r['total'];
            $out[] = $o;
        }
        return ['professions' => $out];
    }

    private static function rename(string $id, string $name, mixed $description): array
    {
        Ctx::requireUser();
        if (!Ctx::isAdmin() && !Ctx::can('collaborators.professions')) self::raise('You do not have permission to rename profession categories', 403);
        return Db::tx(function () use ($id, $name, $description) {
            $p = Db::one('SELECT * FROM professions WHERE id = ? AND merged_into IS NULL FOR UPDATE', [$id]);
            if (!$p) self::raise('That category no longer exists', 404);
            $key = self::normKey($name);
            if ($key === '') self::raise('Give the category a name');
            $other = Db::one('SELECT id, name, merged_into FROM professions WHERE norm_key = ? AND id <> ?', [$key, $id]);
            if ($other && $other['merged_into'] === $id) { Db::run('DELETE FROM professions WHERE id = ?', [$other['id']]); $other = null; }   // its own old name
            if ($other) self::raise("“{$other['name']}” already exists. Merge the two categories instead.", 409);
            $new = ['name' => self::display($name), 'norm_key' => $key, 'slug' => $key === $p['norm_key'] ? $p['slug'] : self::slugFor($key),
                'description' => $description === null ? $p['description'] : mb_substr(trim((string) $description), 0, 2000)];
            Db::run('UPDATE professions SET name = ?, norm_key = ?, slug = ?, description = ? WHERE id = ?', [$new['name'], $new['norm_key'], $new['slug'], $new['description'], $id]);
            // The old name stays as an alias, so typing it again still files people here.
            if ($key !== $p['norm_key']) Db::run('INSERT INTO professions (id, name, norm_key, slug, sort, merged_into, created_by) VALUES (?, ?, ?, ?, ?, ?, ?)',
                [Db::uuid(), $p['name'], $p['norm_key'], $p['slug'], (int) $p['sort'], $id, Ctx::uid()]);
            Activity::queue(['action' => 'profession.rename', 'section' => 'collaborators', 'entity' => 'professions', 'entity_id' => $id,
                'old' => ['name' => $p['name'], 'description' => $p['description']], 'new' => ['name' => $new['name'], 'description' => $new['description']]]);
            return ['profession' => ['id' => $id] + $new];
        });
    }

    private static function merge(string $from, string $into): array
    {
        Ctx::requireUser();
        if (!Ctx::isAdmin()) self::raise('Only the administrator can merge profession categories', 403);
        if ($from === $into) self::raise('Choose two different categories');
        return Db::tx(function () use ($from, $into) {
            $a = Db::one('SELECT * FROM professions WHERE id = ? AND merged_into IS NULL FOR UPDATE', [$from]);
            $b = Db::one('SELECT * FROM professions WHERE id = ? AND merged_into IS NULL FOR UPDATE', [$into]);
            if (!$a || !$b) self::raise('That category no longer exists', 404);
            $moved = Db::run('UPDATE collaborators SET profession_id = ?, profession = ? WHERE profession_id = ?', [$into, $b['name'], $from])->rowCount();
            // The merged category stays as an alias: typing its name again files people under the kept one.
            Db::run('UPDATE professions SET merged_into = ? WHERE id = ? OR merged_into = ?', [$into, $from, $from]);
            Activity::queue(['action' => 'profession.merge', 'section' => 'collaborators', 'entity' => 'professions', 'entity_id' => $into,
                'old' => ['merged' => $a['name']], 'new' => ['into' => $b['name'], 'collaborators_moved' => $moved]]);
            return ['moved' => $moved, 'into' => ['id' => $b['id'], 'name' => $b['name']]];
        });
    }
}
