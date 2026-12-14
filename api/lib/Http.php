<?php
// FILE #1002 · API helper: requests, JSON responses, errors, CORS · see docs/FILE-MAP.md
declare(strict_types=1);

namespace Crdc;

/** An error with an HTTP status and a message that is safe to show to visitors. */
class HttpError extends \RuntimeException
{
    public function __construct(public int $status, string $message, public ?string $errCode = null, public array $extra = [])
    {
        parent::__construct($message);
    }
}

final class Http
{
    private static ?string $rawBody = null;

    public static function method(): string
    {
        return strtoupper($_SERVER['REQUEST_METHOD'] ?? 'GET');
    }

    public static function header(string $name): string
    {
        $key = 'HTTP_' . strtoupper(str_replace('-', '_', $name));
        if (isset($_SERVER[$key])) return (string) $_SERVER[$key];
        if (strcasecmp($name, 'Content-Type') === 0) return (string) ($_SERVER['CONTENT_TYPE'] ?? '');
        if (strcasecmp($name, 'Authorization') === 0) {
            // Some Apache/LiteSpeed setups only pass it through REDIRECT_
            return (string) ($_SERVER['REDIRECT_HTTP_AUTHORIZATION'] ?? '');
        }
        return '';
    }

    public static function rawBody(): string
    {
        if (self::$rawBody === null) self::$rawBody = (string) file_get_contents('php://input');
        return self::$rawBody;
    }

    /** Test hook: replace the request body. */
    public static function setRawBody(?string $body): void
    {
        self::$rawBody = $body;
    }

    /** The JSON request body (object or array); [] when empty. */
    public static function json(): array
    {
        $raw = self::rawBody();
        if ($raw === '') return [];
        $data = json_decode($raw, true);
        if (!is_array($data)) throw new HttpError(400, 'The request body is not valid JSON');
        return $data;
    }

    /**
     * The query string as [key, value] pairs, in order. PHP's $_GET cannot be used
     * for data requests: it drops repeated keys (starts_at=gte.x&starts_at=lt.y).
     */
    public static function query(): array
    {
        $out = [];
        $qs = (string) ($_SERVER['QUERY_STRING'] ?? '');
        if ($qs === '') return $out;
        foreach (explode('&', $qs) as $pair) {
            if ($pair === '') continue;
            $kv = explode('=', $pair, 2);
            $out[] = [rawurldecode(str_replace('+', ' ', $kv[0])), rawurldecode(str_replace('+', ' ', $kv[1] ?? ''))];
        }
        return $out;
    }

    /** First value of a query parameter. */
    public static function param(string $name): ?string
    {
        foreach (self::query() as [$k, $v]) if ($k === $name) return $v;
        return null;
    }

    public static function clientIp(): ?string
    {
        $ip = $_SERVER['REMOTE_ADDR'] ?? '';
        return $ip !== '' ? $ip : null;
    }

    /** CORS: only origins listed in the config may call the API from another site. */
    public static function cors(array $config): void
    {
        $origin = self::header('Origin');
        if ($origin === '') return;
        $allowed = $config['allowed_origins'] ?? [];
        if (in_array($origin, $allowed, true)) {
            header('Access-Control-Allow-Origin: ' . $origin);
            header('Access-Control-Allow-Credentials: true');
            header('Vary: Origin');
            header('Access-Control-Allow-Headers: authorization, x-client-info, apikey, content-type, prefer, accept, accept-profile, content-profile, range, x-upsert, x-supabase-api-version, cache-control');
            header('Access-Control-Allow-Methods: GET, HEAD, POST, PATCH, PUT, DELETE, OPTIONS');
            header('Access-Control-Expose-Headers: content-range, content-location, x-supabase-api-version');
            header('Access-Control-Max-Age: 600');
        }
    }

    public static function send(mixed $body, int $status = 200, array $headers = []): never
    {
        throw new Response($status, $body, $headers);
    }
}

/** Thrown to finish a request; caught once by the front controller (keeps code testable). */
class Response extends \Exception
{
    public function __construct(public int $status, public mixed $body, public array $headers = [])
    {
        parent::__construct('response');
    }

    public function emit(): void
    {
        http_response_code($this->status);
        $hasType = false;
        foreach ($this->headers as $k => $v) {
            if (strcasecmp((string) $k, 'Content-Type') === 0) $hasType = true;
            header($k . ': ' . $v);
        }
        if ($this->body === null || $this->status === 204) return;
        if (is_string($this->body) && $hasType) { echo $this->body; return; }
        if (!$hasType) header('Content-Type: application/json; charset=utf-8');
        echo json_encode($this->body, JSON_UNESCAPED_UNICODE | JSON_UNESCAPED_SLASHES | JSON_PRESERVE_ZERO_FRACTION);
    }
}
