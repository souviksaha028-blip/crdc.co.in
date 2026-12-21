<?php
// FILE #1004 · API helper: signed login tokens (JWT, HS256) · see docs/FILE-MAP.md
declare(strict_types=1);

namespace Crdc;

final class Jwt
{
    public static function b64(string $s): string
    {
        return rtrim(strtr(base64_encode($s), '+/', '-_'), '=');
    }

    public static function unb64(string $s): string|false
    {
        return base64_decode(strtr($s, '-_', '+/') . str_repeat('=', (4 - strlen($s) % 4) % 4), true);
    }

    public static function sign(array $claims, string $secret): string
    {
        $head = self::b64(json_encode(['alg' => 'HS256', 'typ' => 'JWT']));
        $body = self::b64(json_encode($claims, JSON_UNESCAPED_SLASHES));
        $sig = self::b64(hash_hmac('sha256', "$head.$body", $secret, true));
        return "$head.$body.$sig";
    }

    /** Verified claims, or null when the token is malformed, forged or expired. */
    public static function verify(string $token, string $secret): ?array
    {
        $parts = explode('.', $token);
        if (count($parts) !== 3) return null;
        [$head, $body, $sig] = $parts;
        $h = json_decode((string) self::unb64($head), true);
        if (!is_array($h) || ($h['alg'] ?? '') !== 'HS256') return null;
        $expected = self::b64(hash_hmac('sha256', "$head.$body", $secret, true));
        if (!hash_equals($expected, $sig)) return null;
        $claims = json_decode((string) self::unb64($body), true);
        if (!is_array($claims)) return null;
        if (isset($claims['exp']) && time() >= (int) $claims['exp']) return null;
        return $claims;
    }
}
