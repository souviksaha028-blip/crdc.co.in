<?php
// FILE #1008 · API: data requests in the PostgREST format the site already sends · see docs/FILE-MAP.md
declare(strict_types=1);

namespace Crdc;

/**
 * Serves /rest/v1/<table> in the same URL format as Supabase (PostgREST), so
 * the site's existing queries keep working unchanged:
 *   select=*,invoices(id,number)   col=eq.x   col=in.(a,b)   col=is.null
 *   col=cs.{tag}   or=(a.is.null,a.lte.2026-01-01)   order=col.desc   limit / offset
 *   Prefer: count=exact, return=representation, resolution=merge-duplicates
 *   Accept: application/vnd.pgrst.object+json  (.single())
 * Every request is limited by Policy (the row-level security rules).
 */
final class Rest
{
    /** Relations the site embeds: [child table, child column, parent table, parent column]. */
    private const FKS = [
        ['quotes', 'request_id', 'requests', 'id'],
        ['quote_payments', 'quote_id', 'quotes', 'id'],
        ['request_updates', 'request_id', 'requests', 'id'],
        ['course_registrations', 'course_id', 'courses', 'id'],
        ['invoices', 'payment_id', 'payments', 'id'],
        ['bookings', 'service_id', 'services', 'id'],
        ['services', 'category', 'service_categories', 'slug'],
        ['artwork_series', 'category_id', 'artwork_categories', 'id'],
        ['artworks', 'series_id', 'artwork_series', 'id'],
        ['artworks', 'category_id', 'artwork_categories', 'id'],
        ['collaborators', 'profession_id', 'professions', 'id'],
    ];

    private const MAX_ROWS = 1000;

    public static function route(string $path): never
    {
        if (str_starts_with($path, 'rpc/')) Rpc::route(substr($path, 4));
        $table = $path;
        if (!preg_match('/^[a-z_]+$/', $table) || !Policy::exposed($table)) {
            throw new HttpError(404, "Could not find the table 'public.$table' in the schema cache", 'PGRST205');
        }
        Db::columns($table);
        match (Http::method()) {
            'GET', 'HEAD' => self::read($table),
            'POST' => self::create($table),
            'PATCH' => self::modify($table),
            'DELETE' => self::remove($table),
            default => throw new HttpError(405, 'Method not allowed'),
        };
    }

    // ================================================================ read ==
    private static function read(string $table): never
    {
        $policy = Policy::select($table);
        $sel = self::parseSelect(Http::param('select') ?? '*', $table);
        [$where, $params] = self::where($table, Http::query());
        $prefer = self::prefer();
        $single = self::wantsSingle();

        [$offset, $limit] = self::paging();
        if ($policy === null) {
            $rows = [];
            $total = 0;
        } else {
            $cond = '(' . $policy[0] . ')' . ($where !== '' ? ' AND ' . $where : '');
            $all = array_merge($policy[1], $params);
            $total = null;
            if (($prefer['count'] ?? '') !== '') $total = (int) Db::value("SELECT COUNT(*) FROM `$table` WHERE $cond", $all);
            $sql = "SELECT * FROM `$table` WHERE $cond" . self::orderBy($table, Http::param('order'))
                . ' LIMIT ' . ($limit ?? self::MAX_ROWS) . ' OFFSET ' . $offset;
            $rows = array_map(fn($r) => Db::out($table, $r), Db::all($sql, $all));
            $rows = self::project($table, $rows, $sel);
        }
        $headers = ['Content-Range' => self::range($offset, count($rows), $total ?? null)];
        if (Http::method() === 'HEAD') Http::send(null, 200, $headers + ['Content-Type' => 'application/json']);
        if ($single) {
            if (count($rows) !== 1) self::singleError(count($rows));
            Http::send($rows[0], 200, $headers);
        }
        Http::send($rows, ($total !== null && $limit !== null && count($rows) < $total) ? 206 : 200, $headers);
    }

    private static function range(int $offset, int $n, ?int $total): string
    {
        $span = $n > 0 ? $offset . '-' . ($offset + $n - 1) : '*';
        return $span . '/' . ($total === null ? '*' : $total);
    }

    private static function paging(): array
    {
        $offset = Http::param('offset') !== null ? max(0, (int) Http::param('offset')) : 0;
        $limit = Http::param('limit') !== null ? max(0, min(self::MAX_ROWS, (int) Http::param('limit'))) : null;
        $range = Http::header('Range');
        if ($range !== '' && preg_match('/^(\d+)-(\d*)$/', $range, $m)) {
            $offset = (int) $m[1];
            if ($m[2] !== '') $limit = min(self::MAX_ROWS, (int) $m[2] - $offset + 1);
        }
        return [$offset, $limit];
    }

    private static function wantsSingle(): bool
    {
        return str_contains(Http::header('Accept'), 'application/vnd.pgrst.object');
    }

    private static function singleError(int $n): never
    {
        throw new HttpError(406, 'JSON object requested, multiple (or no) rows returned', 'PGRST116',
            ['details' => "The result contains $n rows"]);
    }

    private static function prefer(): array
    {
        $out = [];
        foreach (explode(',', Http::header('Prefer')) as $part) {
            $kv = array_map('trim', explode('=', $part, 2));
            if ($kv[0] !== '') $out[$kv[0]] = $kv[1] ?? '';
        }
        return $out;
    }

    // ============================================================ select ==
    /** "*,invoices(id,number)" -> ['cols' => ['*'] | [...], 'embeds' => [name => sub-select]] */
    private static function parseSelect(string $s, string $table): array
    {
        $cols = [];
        $embeds = [];
        foreach (self::splitTop(str_replace(["\n", "\r", "\t"], '', $s)) as $part) {
            $part = trim($part);
            if ($part === '') continue;
            if (preg_match('/^(?:([a-z_]+):)?([a-z_]+)(?:!inner)?\((.*)\)$/s', $part, $m)) {
                $alias = $m[1] !== '' ? $m[1] : $m[2];
                $embeds[$alias] = ['table' => $m[2], 'select' => self::parseSelect($m[3], $m[2])];
                continue;
            }
            if ($part === '*') { $cols[] = '*'; continue; }
            if (!preg_match('/^(?:([a-z_]+):)?([a-z_]+)(?:::[a-z]+)?$/', $part, $m)) throw new HttpError(400, "Unsupported select: $part", 'PGRST100');
            if (!Db::hasColumn($table, $m[2])) throw new HttpError(400, "column $table.{$m[2]} does not exist", '42703');
            $cols[$m[1] !== '' ? $m[1] : $m[2]] = $m[2];
        }
        if (!$cols && !$embeds) $cols[] = '*';
        return ['cols' => $cols, 'embeds' => $embeds];
    }

    /** Pick the requested columns and attach embedded rows (each limited by its own policy). */
    private static function project(string $table, array $rows, array $sel): array
    {
        foreach ($sel['embeds'] as $alias => $e) {
            $rel = self::relation($table, $e['table']);
            $other = $e['table'];
            $policy = Policy::select($other);
            [$localCol, $remoteCol, $many] = $rel;
            $keys = array_values(array_unique(array_filter(array_column($rows, $localCol), fn($v) => $v !== null)));
            $found = [];
            if ($keys && $policy !== null) {
                $in = implode(',', array_fill(0, count($keys), '?'));
                $sub = Db::all("SELECT * FROM `$other` WHERE ({$policy[0]}) AND `$remoteCol` IN ($in)", array_merge($policy[1], $keys));
                $sub = array_map(fn($r) => Db::out($other, $r), $sub);
                foreach ($sub as $r) $found[(string) $r[$remoteCol]][] = $r;
            }
            foreach ($rows as $i => $row) {
                $list = $found[(string) ($row[$localCol] ?? '')] ?? [];
                $list = self::project($other, $list, $e['select']);
                $rows[$i]['__embed'][$alias] = $many ? $list : ($list[0] ?? null);
            }
        }
        $out = [];
        foreach ($rows as $row) {
            $embed = $row['__embed'] ?? [];
            unset($row['__embed']);
            $row = Access::redact($table, $row);
            if (in_array('*', $sel['cols'], true)) {
                $r = $row;
                foreach ($sel['cols'] as $alias => $col) if ($col !== '*') $r[$alias] = $row[$col] ?? null;
            } else {
                $r = [];
                foreach ($sel['cols'] as $alias => $col) $r[$alias] = $row[$col] ?? null;
            }
            $out[] = $r + $embed;
        }
        return $out;
    }

    /** [local column, remote column, one-to-many?] */
    private static function relation(string $table, string $other): array
    {
        if (!Policy::exposed($other)) throw new HttpError(400, "Could not find a relationship between '$table' and '$other'", 'PGRST200');
        foreach (self::FKS as [$child, $ccol, $parent, $pcol]) {
            if ($child === $table && $parent === $other) return [$ccol, $pcol, false];
            if ($parent === $table && $child === $other) return [$pcol, $ccol, true];
        }
        throw new HttpError(400, "Could not find a relationship between '$table' and '$other' in the schema cache", 'PGRST200');
    }

    // ============================================================ filters ==
    /** Filters from the query string -> [sql, params] (sql '' when none). */
    private static function where(string $table, array $query): array
    {
        $parts = [];
        $params = [];
        foreach ($query as [$key, $v]) {
            if (in_array($key, ['select', 'order', 'limit', 'offset', 'on_conflict', 'columns'], true)) continue;
            {
                if ($key === 'or' || $key === 'and' || $key === 'not.or' || $key === 'not.and') {
                    $neg = str_starts_with($key, 'not.');
                    [$s, $p] = self::logic($table, $neg ? substr($key, 4) : $key, (string) $v);
                    $parts[] = ($neg ? 'NOT ' : '') . $s;
                } else {
                    [$s, $p] = self::condition($table, $key, (string) $v);
                    $parts[] = $s;
                }
                array_push($params, ...$p);
            }
        }
        return [implode(' AND ', $parts), $params];
    }

    /** or=(a.eq.1,and(b.gt.2,c.is.null)) */
    private static function logic(string $table, string $op, string $v): array
    {
        $v = trim($v);
        if (!str_starts_with($v, '(') || !str_ends_with($v, ')')) throw new HttpError(400, "\"failed to parse logic tree ($v)\"", 'PGRST100');
        $items = self::splitTop(substr($v, 1, -1));
        $sql = [];
        $params = [];
        foreach ($items as $item) {
            $item = trim($item);
            if (preg_match('/^(not\.)?(and|or)(\(.*\))$/s', $item, $m)) {
                [$s, $p] = self::logic($table, $m[2], $m[3]);
                $sql[] = ($m[1] ? 'NOT ' : '') . $s;
            } else {
                $dot = strpos($item, '.');
                if ($dot === false) throw new HttpError(400, "\"failed to parse logic tree ($v)\"", 'PGRST100');
                [$s, $p] = self::condition($table, substr($item, 0, $dot), substr($item, $dot + 1));
                $sql[] = $s;
            }
            array_push($params, ...$p);
        }
        return ['(' . implode($op === 'or' ? ' OR ' : ' AND ', $sql) . ')', $params];
    }

    /** One filter: column + "op.value" or "not.op.value". */
    private static function condition(string $table, string $col, string $expr): array
    {
        if (!preg_match('/^[a-z_]+$/', $col) || !Db::hasColumn($table, $col)) {
            throw new HttpError(400, "column $table.$col does not exist", '42703');
        }
        if (Access::hidden($table, $col)) throw new HttpError(403, "You do not have permission to search by $col", '42501');
        $neg = false;
        if (str_starts_with($expr, 'not.')) { $neg = true; $expr = substr($expr, 4); }
        $dot = strpos($expr, '.');
        if ($dot === false) throw new HttpError(400, "\"failed to parse filter ($expr)\"", 'PGRST100');
        $op = substr($expr, 0, $dot);
        $val = substr($expr, $dot + 1);
        $c = "`$col`";
        $kind = Db::types()[$table][$col];
        $one = fn(string $v) => Db::in($table, $col, self::unquote($v));
        [$sql, $params] = match ($op) {
            'eq' => ["$c = ?", [$one($val)]],
            'neq' => ["$c <> ?", [$one($val)]],
            'gt' => ["$c > ?", [$one($val)]],
            'gte' => ["$c >= ?", [$one($val)]],
            'lt' => ["$c < ?", [$one($val)]],
            'lte' => ["$c <= ?", [$one($val)]],
            'like' => ["$c LIKE ?", [str_replace('*', '%', self::unquote($val))]],
            'ilike' => ["LOWER($c) LIKE LOWER(?)", [str_replace('*', '%', self::unquote($val))]],
            'is' => match (strtolower($val)) {
                'null' => ["$c IS NULL", []],
                'true' => ["$c = 1", []],
                'false' => ["$c = 0", []],
                default => throw new HttpError(400, "\"failed to parse filter (is.$val)\"", 'PGRST100'),
            },
            'in' => self::inList($c, $val, $one),
            'cs' => $kind === 'json' ? ["JSON_CONTAINS($c, ?)", [self::jsonArg($val)]] : throw new HttpError(400, 'cs only works on lists', 'PGRST100'),
            'cd' => $kind === 'json' ? ["JSON_CONTAINS(?, $c)", [self::jsonArg($val)]] : throw new HttpError(400, 'cd only works on lists', 'PGRST100'),
            'ov' => $kind === 'json' ? ["JSON_OVERLAPS($c, ?)", [self::jsonArg($val)]] : throw new HttpError(400, 'ov only works on lists', 'PGRST100'),
            default => throw new HttpError(400, "\"failed to parse filter ($op)\"", 'PGRST100'),
        };
        return [$neg ? "NOT ($sql)" : $sql, $params];
    }

    private static function inList(string $c, string $val, callable $one): array
    {
        $val = trim($val);
        if (!str_starts_with($val, '(') || !str_ends_with($val, ')')) throw new HttpError(400, "\"failed to parse filter (in.$val)\"", 'PGRST100');
        $items = self::splitTop(substr($val, 1, -1));
        if (count($items) === 1 && trim($items[0]) === '') return ['1=0', []];
        if (count($items) > 1000) throw new HttpError(400, 'Too many values in list', 'PGRST100');
        return ["$c IN (" . implode(',', array_fill(0, count($items), '?')) . ')', array_map($one, $items)];
    }

    /** {a,b} (Postgres list) or a JSON value -> JSON text */
    private static function jsonArg(string $v): string
    {
        $v = trim($v);
        if (str_starts_with($v, '{') && !str_contains($v, ':')) {
            $inner = substr($v, 1, -1);
            $items = $inner === '' ? [] : array_map([self::class, 'unquote'], self::splitTop($inner));
            return json_encode(array_values($items), JSON_UNESCAPED_UNICODE);
        }
        $d = json_decode($v, true);
        if ($d === null && $v !== 'null') throw new HttpError(400, 'invalid JSON in filter', '22P02');
        return json_encode($d, JSON_UNESCAPED_UNICODE);
    }

    private static function unquote(string $v): string
    {
        $v = trim($v);
        if (strlen($v) >= 2 && $v[0] === '"' && str_ends_with($v, '"')) return stripcslashes(substr($v, 1, -1));
        return $v;
    }

    /** Split on top-level commas (not inside parentheses, braces or quotes). */
    private static function splitTop(string $s): array
    {
        $out = [];
        $depth = 0;
        $quote = false;
        $cur = '';
        $len = strlen($s);
        for ($i = 0; $i < $len; $i++) {
            $ch = $s[$i];
            if ($quote) {
                $cur .= $ch;
                if ($ch === '\\' && $i + 1 < $len) { $cur .= $s[++$i]; continue; }
                if ($ch === '"') $quote = false;
                continue;
            }
            if ($ch === '"') { $quote = true; $cur .= $ch; continue; }
            if ($ch === '(' || $ch === '{') $depth++;
            if ($ch === ')' || $ch === '}') $depth--;
            if ($ch === ',' && $depth === 0) { $out[] = $cur; $cur = ''; continue; }
            $cur .= $ch;
        }
        $out[] = $cur;
        return $out;
    }

    /** order=a.desc.nullslast,b  (PostgreSQL null ordering kept: nulls last when ascending) */
    private static function orderBy(string $table, ?string $order): string
    {
        if ($order === null || trim($order) === '') return '';
        $parts = [];
        foreach (explode(',', $order) as $item) {
            $bits = explode('.', trim($item));
            $col = $bits[0];
            if (!Db::hasColumn($table, $col)) throw new HttpError(400, "column $table.$col does not exist", '42703');
            if (Access::hidden($table, $col)) throw new HttpError(403, "You do not have permission to sort by $col", '42501');
            $desc = in_array('desc', $bits, true);
            $nullsFirst = in_array('nullsfirst', $bits, true) ? true : (in_array('nullslast', $bits, true) ? false : $desc);
            $parts[] = "(`$col` IS NULL) " . ($nullsFirst ? 'DESC' : 'ASC');
            $parts[] = "`$col` " . ($desc ? 'DESC' : 'ASC');
        }
        return ' ORDER BY ' . implode(', ', $parts);
    }

    // ============================================================ writes ==
    private static function create(string $table): never
    {
        Review::guardDirect($table);
        $body = Http::json();
        $rows = array_is_list($body) ? $body : [$body];
        if (!$rows) Http::send([], 201);
        $prefer = self::prefer();
        $merge = ($prefer['resolution'] ?? '') === 'merge-duplicates';
        $ignore = ($prefer['resolution'] ?? '') === 'ignore-duplicates';
        $conflict = Http::param('on_conflict') !== null ? array_map('trim', explode(',', Http::param('on_conflict'))) : [Db::primaryKey($table)];
        $only = Http::param('columns') !== null ? array_map(fn($c) => trim($c, " \"'"), explode(',', Http::param('columns'))) : null;

        $ids = Db::tx(function () use ($table, $rows, $merge, $ignore, $conflict, $only) {
            $ids = [];
            foreach ($rows as $row) {
                if (!is_array($row) || array_is_list($row) && $row) throw new HttpError(400, 'Each row must be a JSON object', 'PGRST102');
                if ($only !== null) $row = array_intersect_key($row, array_flip($only));
                foreach (array_keys($row) as $k) {
                    if (!Db::hasColumn($table, (string) $k)) throw new HttpError(400, "Could not find the '$k' column of '$table' in the schema cache", 'PGRST204');
                }
                if ($merge || $ignore) {
                    $existing = self::findByColumns($table, $conflict, $row);
                    if ($existing) {
                        if ($ignore) continue;
                        $ids[] = self::updateOne($table, $existing, $row);
                        continue;
                    }
                }
                $row = Hooks::beforeInsert($table, $row);
                if (!Policy::insert($table, $row)) self::rlsError($table);
                Access::checkInsert($table, $row);
                $stored = Db::insertRow($table, $row);
                $out = $stored;
                Review::directWrite('create', $table, null, $out);
                Activity::rowChange('create', $table, null, $out);
                $ids[] = $stored[Db::primaryKey($table)] ?? null;
            }
            return $ids;
        });
        self::respondWrite($table, $ids, 201);
    }

    private static function findByColumns(string $table, array $cols, array $row): ?array
    {
        $sql = [];
        $params = [];
        foreach ($cols as $c) {
            if (!Db::hasColumn($table, $c) || !array_key_exists($c, $row)) return null;
            $sql[] = "`$c` = ?";
            $params[] = Db::in($table, $c, $row[$c]);
        }
        $r = Db::one("SELECT * FROM `$table` WHERE " . implode(' AND ', $sql) . ' FOR UPDATE', $params);
        return $r ? Db::out($table, $r) : null;
    }

    private static function modify(string $table): never
    {
        Review::guardDirect($table);
        $changes = Http::json();
        if (array_is_list($changes) && $changes) throw new HttpError(400, 'Updates take one JSON object', 'PGRST102');
        foreach (array_keys($changes) as $k) {
            if (!Db::hasColumn($table, (string) $k)) throw new HttpError(400, "Could not find the '$k' column of '$table' in the schema cache", 'PGRST204');
        }
        $policy = Policy::update($table);
        [$where, $params] = self::where($table, Http::query());
        $ids = [];
        if ($policy !== null) {
            $ids = Db::tx(function () use ($table, $policy, $where, $params, $changes) {
                $cond = '(' . $policy[0] . ')' . ($where !== '' ? ' AND ' . $where : '');
                $targets = Db::all("SELECT * FROM `$table` WHERE $cond FOR UPDATE", array_merge($policy[1], $params));
                $ids = [];
                foreach ($targets as $t) $ids[] = self::updateOne($table, Db::out($table, $t), $changes);
                return $ids;
            });
        }
        self::respondWrite($table, $ids, 200);
    }

    /** Apply changes to one locked row: triggers, policy check, write. Returns its key. */
    private static function updateOne(string $table, array $old, array $changes): mixed
    {
        $key = Db::primaryKey($table);
        if (Policy::update($table) === null || !self::visible($table, Policy::update($table), $old[$key] ?? null, $key)) self::rlsError($table);
        $new = Hooks::beforeUpdate($table, $old, array_merge($old, $changes));
        if (!Policy::updateCheck($table, $new)) self::rlsError($table);
        Access::checkUpdate($table, $old, $new);
        $row = Db::updateRow($table, $key, $old[$key], Store::diff($old, $new));
        Hooks::afterUpdate($table, $old, $row ?? $new);
        Review::directWrite('update', $table, $old, $row ?? $new);
        Activity::rowChange('update', $table, $old, $row ?? $new);
        return $new[$key] ?? $old[$key];
    }

    private static function visible(string $table, array $policy, mixed $id, string $key): bool
    {
        if ($policy[0] === '1=1') return true;
        return (bool) Db::value("SELECT 1 FROM `$table` WHERE ({$policy[0]}) AND `$key` = ?", array_merge($policy[1], [$id]));
    }

    private static function remove(string $table): never
    {
        Review::guardDirect($table);
        $policy = Policy::delete($table);
        [$where, $params] = self::where($table, Http::query());
        if ($where === '') throw new HttpError(400, 'DELETE requires a WHERE clause', '21000');
        $before = [];
        if ($policy !== null) {
            $before = Db::tx(function () use ($table, $policy, $where, $params) {
                $cond = '(' . $policy[0] . ') AND ' . $where;
                $all = array_merge($policy[1], $params);
                $rows = array_map(fn($r) => Db::out($table, $r), Db::all("SELECT * FROM `$table` WHERE $cond FOR UPDATE", $all));
                if ($rows) Db::run("DELETE FROM `$table` WHERE $cond", $all);
                foreach ($rows as $r) { Review::directWrite('delete', $table, $r, null); Activity::rowChange('delete', $table, $r, null); }
                return $rows;
            });
        }
        $prefer = self::prefer();
        if (($prefer['return'] ?? 'minimal') !== 'representation') Http::send(null, 204);
        $sel = self::parseSelect(Http::param('select') ?? '*', $table);
        Http::send(self::project($table, $before, $sel), 200);
    }

    /** After a write: nothing (return=minimal) or the rows as the caller may see them. */
    private static function respondWrite(string $table, array $ids, int $status): never
    {
        $prefer = self::prefer();
        if (($prefer['return'] ?? 'minimal') !== 'representation') Http::send(null, $status === 201 ? 201 : 204);
        $ids = array_values(array_filter($ids, fn($v) => $v !== null));
        $rows = [];
        $policy = Policy::select($table);
        if ($ids && $policy !== null) {
            $key = Db::primaryKey($table);
            $in = implode(',', array_fill(0, count($ids), '?'));
            $found = Db::all("SELECT * FROM `$table` WHERE ({$policy[0]}) AND `$key` IN ($in)", array_merge($policy[1], $ids));
            $byId = [];
            foreach ($found as $r) $byId[(string) $r[$key]] = Db::out($table, $r);
            foreach ($ids as $id) if (isset($byId[(string) $id])) $rows[] = $byId[(string) $id];
            if (count($rows) < count($ids)) self::rlsError($table);
        }
        $rows = self::project($table, $rows, self::parseSelect(Http::param('select') ?? '*', $table));
        if (self::wantsSingle()) {
            if (count($rows) !== 1) self::singleError(count($rows));
            Http::send($rows[0], $status);
        }
        Http::send($rows, $status);
    }

    private static function rlsError(string $table): never
    {
        throw new HttpError(Ctx::uid() ? 403 : 401, "new row violates row-level security policy for table \"$table\"", '42501');
    }
}
