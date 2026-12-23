<?php
// FILE #1003 · API helper: MySQL connection, column types, value conversion · see docs/FILE-MAP.md
declare(strict_types=1);

namespace Crdc;

use PDO;

final class Db
{
    private static ?PDO $pdo = null;
    /** @var array<string, array<string, string>> table => column => kind */
    private static ?array $types = null;
    private static int $txDepth = 0;

    public static function connect(array $cfg): void
    {
        $db = $cfg['db'];
        $dsn = sprintf('mysql:host=%s;port=%d;dbname=%s;charset=utf8mb4', $db['host'] ?? '127.0.0.1', (int) ($db['port'] ?? 3306), $db['name']);
        $opts = [
            PDO::ATTR_ERRMODE => PDO::ERRMODE_EXCEPTION,
            PDO::ATTR_DEFAULT_FETCH_MODE => PDO::FETCH_ASSOC,
            PDO::ATTR_EMULATE_PREPARES => false,
            PDO::ATTR_STRINGIFY_FETCHES => false,
            PDO::ATTR_TIMEOUT => 5,
        ];
        // The hosting plan allows only a few new database connections per second. When a page opens many
        // requests at once, the extra ones wait a moment (randomly spread) and try again instead of failing.
        for ($try = 0; ; $try++) {
            try {
                self::$pdo = new PDO($dsn, $db['user'], $db['pass'], $opts);
                break;
            } catch (\PDOException $e) {
                if (!self::isBusy($e) || $try >= 4) {
                    if (self::isBusy($e)) {
                        error_log('[crdc-api] database connection limit reached; asked the browser to retry');
                        throw new HttpError(503, 'The site is busy for a moment. Please try again.', 'db_busy', ['retry_after' => 2]);
                    }
                    throw $e;
                }
                usleep(random_int(150_000, 400_000) * ($try + 1));
            }
        }
        self::$pdo->exec("SET NAMES utf8mb4 COLLATE utf8mb4_unicode_ci, time_zone = '+00:00', "
            . "sql_mode = 'STRICT_ALL_TABLES,NO_ZERO_DATE,NO_ZERO_IN_DATE,ERROR_FOR_DIVISION_BY_ZERO'");
        self::$types = null;
    }

    /** Too many connections (1040), per-user connection limit (1203) or hosting resource limit (1226). */
    private static function isBusy(\PDOException $e): bool
    {
        $code = (int) ($e->errorInfo[1] ?? 0);
        if (!$code && preg_match('/\b(1040|1203|1226)\b/', $e->getMessage(), $m)) $code = (int) $m[1];
        // Hostinger refuses more than 20 new connections in one second before they reach the database: error 2002, "Operation not permitted".
        if (stripos($e->getMessage(), 'Operation not permitted') !== false) return true;
        return in_array($code, [1040, 1203, 1226], true) || stripos($e->getMessage(), 'max_user_connections') !== false
            || stripos($e->getMessage(), 'too many connections') !== false;
    }

    public static function pdo(): PDO
    {
        if (!self::$pdo) throw new HttpError(500, 'Database is not connected');
        return self::$pdo;
    }

    /** Run a statement; returns the PDOStatement. */
    public static function run(string $sql, array $params = []): \PDOStatement
    {
        try {
            $st = self::pdo()->prepare($sql);
            $st->execute(array_values($params) === $params ? $params : $params);
            return $st;
        } catch (\PDOException $e) {
            throw self::translate($e);
        }
    }

    public static function all(string $sql, array $params = []): array
    {
        return self::run($sql, $params)->fetchAll();
    }

    public static function one(string $sql, array $params = []): ?array
    {
        $r = self::run($sql, $params)->fetch();
        return $r === false ? null : $r;
    }

    public static function value(string $sql, array $params = []): mixed
    {
        $r = self::run($sql, $params)->fetchColumn();
        return $r === false ? null : $r;
    }

    /** Run $fn inside a transaction (nested calls join the outer one). */
    public static function tx(callable $fn): mixed
    {
        $pdo = self::pdo();
        if (self::$txDepth > 0) {
            self::$txDepth++;
            try { return $fn(); } finally { self::$txDepth--; }
        }
        $pdo->beginTransaction();
        self::$txDepth = 1;
        try {
            $out = $fn();
            $pdo->commit();
            return $out;
        } catch (\Throwable $e) {
            if ($pdo->inTransaction()) $pdo->rollBack();
            throw $e;
        } finally {
            self::$txDepth = 0;
        }
    }

    /** Map MySQL errors to the PostgreSQL / PostgREST codes the site already understands. */
    public static function translate(\PDOException $e): HttpError
    {
        $driver = (int) ($e->errorInfo[1] ?? 0);
        $msg = (string) ($e->errorInfo[2] ?? $e->getMessage());
        // Errors raised on purpose by our own code (SIGNAL) carry a user-safe message.
        if (($e->errorInfo[0] ?? '') === '45000') return new HttpError(400, $msg, 'P0001');
        return match (true) {
            $driver === 1062 => new HttpError(409, 'duplicate key value violates unique constraint: ' . $msg, '23505'),
            in_array($driver, [1451, 1452, 1216, 1217], true) => new HttpError(409, 'violates foreign key constraint', '23503'),
            in_array($driver, [3819, 4025], true) => new HttpError(400, 'violates check constraint: ' . $msg, '23514'),
            in_array($driver, [1048, 1364], true) => new HttpError(400, 'null value violates not-null constraint: ' . $msg, '23502'),
            in_array($driver, [1406], true) => new HttpError(400, 'value too long: ' . $msg, '22001'),
            in_array($driver, [1292, 1366, 3140], true) => new HttpError(400, 'invalid input value: ' . $msg, '22P02'),
            in_array($driver, [1213, 1205], true) => new HttpError(503, 'The server is busy. Please try again.', '40001'),
            default => self::internal($e),
        };
    }

    private static function internal(\PDOException $e): HttpError
    {
        error_log('[crdc] database error: ' . $e->getMessage());
        return new HttpError(500, 'Database error', 'XX000');
    }

    // ------------------------------------------------------------ types --
    /** Column kinds: json, bool, int, float, datetime, date, time, string. */
    public static function types(): array
    {
        if (self::$types !== null) return self::$types;
        $rows = self::all(
            'SELECT TABLE_NAME t, COLUMN_NAME c, DATA_TYPE d, COLUMN_TYPE ct FROM information_schema.COLUMNS WHERE TABLE_SCHEMA = DATABASE() ORDER BY TABLE_NAME, ORDINAL_POSITION'
        );
        $map = [];
        foreach ($rows as $r) {
            $d = strtolower((string) $r['d']);
            $ct = strtolower((string) $r['ct']);
            $kind = match (true) {
                $d === 'json', $d === 'longtext' => 'json',            // MariaDB reports JSON as longtext
                $d === 'tinyint' && str_starts_with($ct, 'tinyint(1)') => 'bool',
                in_array($d, ['tinyint', 'smallint', 'mediumint', 'int', 'bigint'], true) => 'int',
                in_array($d, ['decimal', 'float', 'double'], true) => 'float',
                $d === 'datetime', $d === 'timestamp' => 'datetime',
                $d === 'date' => 'date',
                $d === 'time' => 'time',
                default => 'string',
            };
            $map[$r['t']][$r['c']] = $kind;
        }
        return self::$types = $map;
    }

    public static function columns(string $table): array
    {
        $t = self::types()[$table] ?? null;
        if ($t === null) throw new HttpError(404, "Unknown table $table", 'PGRST205');
        return $t;
    }

    public static function hasColumn(string $table, string $col): bool
    {
        return isset(self::types()[$table][$col]);
    }

    /** Convert a database row to API values (JSON decoded, booleans, ISO times in UTC). */
    public static function out(string $table, array $row): array
    {
        $types = self::types()[$table] ?? [];
        foreach ($row as $k => $v) {
            if ($v === null) continue;
            $row[$k] = match ($types[$k] ?? 'string') {
                'json' => json_decode((string) $v, true),
                'bool' => (bool) (int) $v,
                'int' => (int) $v,
                'float' => (float) $v,
                'datetime' => self::isoOut((string) $v),
                default => $v,
            };
        }
        return $row;
    }

    /** Convert an API value to a database value for one column. */
    public static function in(string $table, string $col, mixed $v): mixed
    {
        if ($v === null) return null;
        $kind = self::types()[$table][$col] ?? 'string';
        return match ($kind) {
            'json' => json_encode($v, JSON_UNESCAPED_UNICODE | JSON_UNESCAPED_SLASHES | JSON_PRESERVE_ZERO_FRACTION),
            'bool' => self::boolIn($v),
            'int' => is_numeric($v) ? (int) $v : throw new HttpError(400, "invalid input syntax for type integer: \"$v\"", '22P02'),
            'float' => is_numeric($v) ? (string) $v : throw new HttpError(400, "invalid input syntax for type numeric: \"$v\"", '22P02'),
            'datetime' => self::utc((string) $v),
            'date' => self::dateIn((string) $v),
            default => is_array($v) ? json_encode($v, JSON_UNESCAPED_UNICODE) : (is_bool($v) ? ($v ? 'true' : 'false') : (string) $v),
        };
    }

    private static function boolIn(mixed $v): int
    {
        if (is_bool($v)) return $v ? 1 : 0;
        $s = strtolower(trim((string) $v));
        if (in_array($s, ['true', 't', '1', 'yes', 'on'], true)) return 1;
        if (in_array($s, ['false', 'f', '0', 'no', 'off'], true)) return 0;
        throw new HttpError(400, "invalid input syntax for type boolean: \"$v\"", '22P02');
    }

    private static function dateIn(string $v): string
    {
        $v = trim($v);
        if (preg_match('/^\d{4}-\d{2}-\d{2}$/', $v)) return $v;
        return self::parseTime($v)->setTimezone(new \DateTimeZone('UTC'))->format('Y-m-d');
    }

    public static function parseTime(string $v): \DateTimeImmutable
    {
        try {
            return new \DateTimeImmutable(trim($v), new \DateTimeZone('UTC'));
        } catch (\Exception) {
            throw new HttpError(400, "invalid input syntax for type timestamp: \"$v\"", '22007');
        }
    }

    /** Any time string -> 'Y-m-d H:i:s.u' in UTC. */
    public static function utc(string|\DateTimeInterface $v): string
    {
        $d = $v instanceof \DateTimeInterface ? \DateTimeImmutable::createFromInterface($v) : self::parseTime($v);
        return $d->setTimezone(new \DateTimeZone('UTC'))->format('Y-m-d H:i:s.u');
    }

    /** Database UTC time -> ISO 8601 with +00:00, as PostgREST returns it. */
    public static function isoOut(string $v): string
    {
        $d = new \DateTimeImmutable($v, new \DateTimeZone('UTC'));
        $frac = rtrim($d->format('u'), '0');
        return $d->format('Y-m-d\TH:i:s') . ($frac !== '' ? '.' . $frac : '') . '+00:00';
    }

    public static function now(): string
    {
        return self::utc(new \DateTimeImmutable('now'));
    }

    // ------------------------------------------------------- generators --
    public static function uuid(): string
    {
        $b = random_bytes(16);
        $b[6] = chr((ord($b[6]) & 0x0f) | 0x40);
        $b[8] = chr((ord($b[8]) & 0x3f) | 0x80);
        $h = bin2hex($b);
        return sprintf('%s-%s-%s-%s-%s', substr($h, 0, 8), substr($h, 8, 4), substr($h, 12, 4), substr($h, 16, 4), substr($h, 20));
    }

    /** CRDC-B-26-1A2B3C4 style codes (year in India time), as public.short_code() did. */
    public static function shortCode(string $prefix): string
    {
        $yy = (new \DateTimeImmutable('now', new \DateTimeZone('Asia/Kolkata')))->format('y');
        return $prefix . '-' . $yy . '-' . strtoupper(substr(bin2hex(random_bytes(5)), 0, 7));
    }

    public static function isUuid(mixed $v): bool
    {
        return is_string($v) && preg_match('/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i', $v) === 1;
    }

    // ------------------------------------------------------ write helpers --
    /** Insert one row (values already in API form); returns the stored row in API form. */
    public static function insertRow(string $table, array $row): array
    {
        $cols = self::columns($table);
        $names = [];
        $vals = [];
        foreach ($row as $k => $v) {
            if (!isset($cols[$k])) throw new HttpError(400, "Could not find the '$k' column of '$table'", 'PGRST204');
            $names[] = '`' . $k . '`';
            $vals[] = self::in($table, $k, $v);
        }
        self::run('INSERT INTO `' . $table . '` (' . implode(',', $names) . ') VALUES (' . implode(',', array_fill(0, count($vals), '?')) . ')', $vals);
        $key = self::primaryKey($table);
        $id = $row[$key] ?? self::pdo()->lastInsertId();
        return self::find($table, $key, $id) ?? $row;
    }

    /** Update one row by primary key with the given changed columns (API form). */
    public static function updateRow(string $table, string $key, mixed $id, array $changes): ?array
    {
        if ($changes) {
            Activity::watch($table, $id, $key);
            $sets = [];
            $vals = [];
            foreach ($changes as $k => $v) {
                if (!self::hasColumn($table, $k)) throw new HttpError(400, "Could not find the '$k' column of '$table'", 'PGRST204');
                $sets[] = '`' . $k . '` = ?';
                $vals[] = self::in($table, $k, $v);
            }
            $vals[] = $id;
            self::run('UPDATE `' . $table . '` SET ' . implode(', ', $sets) . ' WHERE `' . $key . '` = ?', $vals);
        }
        return self::find($table, $key, $id);
    }

    public static function find(string $table, string $key, mixed $id, bool $lock = false): ?array
    {
        $r = self::one('SELECT * FROM `' . $table . '` WHERE `' . $key . '` = ?' . ($lock ? ' FOR UPDATE' : ''), [$id]);
        return $r ? self::out($table, $r) : null;
    }

    public static function primaryKey(string $table): string
    {
        return match ($table) {
            'site_settings' => 'key',
            'counters' => 'name',
            default => 'id',
        };
    }
}
