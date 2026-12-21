<?php
// FILE #1026 · Face ID / fingerprint sign-in (passkeys, WebAuthn) for the PHP API · see docs/FILE-MAP.md
//
// Routes under /api/auth/v1/passkey/:
//   POST register/options   (signed in)  challenge for adding a passkey to this account
//   POST register/verify    (signed in)  store the new passkey
//   POST login/options      (anyone)     challenge for signing in
//   POST login/verify       (anyone)     check the signature and start a session
//   GET  list               (signed in)  this account's passkeys
//   POST delete             (signed in)  remove one of this account's passkeys
//
// The face or fingerprint never leaves the device: the phone or computer checks it and then signs
// the challenge with a private key it keeps. The server stores only the public key.
// Passkeys require "user verification" (Face ID, fingerprint or device PIN), so a passkey sign-in
// counts as two steps (the device plus the face/finger) and staff do not get an emailed code.

declare(strict_types=1);

namespace Crdc;

final class Passkey
{
    private const CHALLENGE_SECONDS = 300;

    public static function route(string $path, array $cfg): never
    {
        $m = Http::method();
        match (true) {
            $path === 'register/options' && $m === 'POST' => self::registerOptions($cfg),
            $path === 'register/verify' && $m === 'POST' => self::registerVerify($cfg),
            $path === 'login/options' && $m === 'POST' => self::loginOptions($cfg),
            $path === 'login/verify' && $m === 'POST' => self::loginVerify($cfg),
            $path === 'list' && $m === 'GET' => self::listKeys(),
            $path === 'delete' && $m === 'POST' => self::deleteKey(),
            default => throw new HttpError(404, 'Not found', 'not_found'),
        };
    }

    private static function fail(int $status, string $code, string $msg): never
    {
        throw new HttpError($status, $msg, $code, ['auth' => true]);
    }

    // ------------------------------------------------------------ helpers --
    public static function b64u(string $bin): string
    {
        return rtrim(strtr(base64_encode($bin), '+/', '-_'), '=');
    }

    public static function unb64u(string $s): string
    {
        $bin = base64_decode(strtr($s, '-_', '+/') . str_repeat('=', (4 - strlen($s) % 4) % 4), true);
        if ($bin === false) self::fail(400, 'validation_failed', 'Malformed passkey data');
        return $bin;
    }

    /** The page's origin, if it is this site; its host name is the passkey's "relying party" id. */
    private static function origin(array $cfg): array
    {
        $origin = rtrim(Http::header('Origin'), '/');
        $allowed = array_map(fn ($o) => rtrim((string) $o, '/'), array_merge([$cfg['site_url']], $cfg['allowed_origins'] ?? []));
        if ($origin === '' || !in_array($origin, $allowed, true)) self::fail(400, 'passkey_origin', 'Passkeys only work on the site\'s own address.');
        $host = (string) parse_url($origin, PHP_URL_HOST);
        return [$origin, $host];
    }

    private static function newChallenge(?string $userId, string $kind): string
    {
        $c = random_bytes(32);
        Db::run('DELETE FROM passkey_challenges WHERE expires_at < UTC_TIMESTAMP(6)');
        Db::run('INSERT INTO passkey_challenges (id, challenge_hash, user_id, kind, expires_at) VALUES (?, ?, ?, ?, ?)', [
            Db::uuid(), hash('sha256', $c), $userId, $kind, Db::utc(new \DateTimeImmutable('+' . self::CHALLENGE_SECONDS . ' seconds')),
        ]);
        return self::b64u($c);
    }

    /** Check clientDataJSON and use up its challenge. Returns the decoded client data. */
    private static function checkClientData(array $cfg, string $clientDataJSON, string $type, string $kind, ?string $userId): array
    {
        [$origin] = self::origin($cfg);
        $cd = json_decode($clientDataJSON, true);
        if (!is_array($cd) || ($cd['type'] ?? '') !== $type) self::fail(400, 'passkey_invalid', 'Passkey response was not valid.');
        if (rtrim((string) ($cd['origin'] ?? ''), '/') !== $origin) self::fail(400, 'passkey_origin', 'Passkey was made for another address.');
        $hash = hash('sha256', self::unb64u((string) ($cd['challenge'] ?? '')));
        $row = Db::one('SELECT * FROM passkey_challenges WHERE challenge_hash = ? AND kind = ? AND used_at IS NULL AND expires_at > UTC_TIMESTAMP(6)', [$hash, $kind]);
        if (!$row || ($userId !== null && $row['user_id'] !== $userId)) self::fail(400, 'passkey_expired', 'This passkey request has expired. Please try again.');
        Db::run('UPDATE passkey_challenges SET used_at = UTC_TIMESTAMP(6) WHERE id = ? AND used_at IS NULL', [$row['id']]);
        return $cd;
    }

    /** Split authenticator data and check the site hash and the "user present + verified" flags. */
    private static function parseAuthData(string $ad, string $rpId): array
    {
        if (strlen($ad) < 37) self::fail(400, 'passkey_invalid', 'Passkey response was not valid.');
        if (!hash_equals(hash('sha256', $rpId, true), substr($ad, 0, 32))) self::fail(400, 'passkey_origin', 'Passkey was made for another site.');
        $flags = ord($ad[32]);
        if (($flags & 0x01) === 0) self::fail(400, 'passkey_invalid', 'Passkey was used without anyone present.');
        if (($flags & 0x04) === 0) self::fail(400, 'passkey_unverified', 'Your device did not check your face, fingerprint or PIN. Turn on Face ID / Touch ID or a screen lock and try again.');
        return ['flags' => $flags, 'count' => unpack('N', substr($ad, 33, 4))[1], 'rest' => substr($ad, 37)];
    }

    // ------------------------------------------------------- registration --
    private static function registerOptions(array $cfg): never
    {
        $u = Ctx::requireUser();
        if (!Ctx::isAdmin()) self::fail(403, 'not_admin', 'Face ID / fingerprint sign-in is available to the administrator only.');
        [, $rpId] = self::origin($cfg);
        $exclude = array_map(fn ($r) => ['type' => 'public-key', 'id' => $r['credential_id']],
            Db::all('SELECT credential_id FROM passkeys WHERE user_id = ?', [$u['id']]));
        Http::send([
            'challenge' => self::newChallenge($u['id'], 'register'),
            'rp' => ['name' => 'CRDC', 'id' => $rpId],
            'user' => ['id' => self::b64u($u['id']), 'name' => $u['email'], 'displayName' => $u['email']],
            'pubKeyCredParams' => [['type' => 'public-key', 'alg' => -7], ['type' => 'public-key', 'alg' => -257]],
            'authenticatorSelection' => ['residentKey' => 'required', 'requireResidentKey' => true, 'userVerification' => 'required'],
            'attestation' => 'none',
            'excludeCredentials' => $exclude,
            'timeout' => self::CHALLENGE_SECONDS * 1000,
        ]);
    }

    private static function registerVerify(array $cfg): never
    {
        $u = Ctx::requireUser();
        if (!Ctx::isAdmin()) self::fail(403, 'not_admin', 'Face ID / fingerprint sign-in is available to the administrator only.');
        $b = Http::json();
        [, $rpId] = self::origin($cfg);
        self::checkClientData($cfg, self::unb64u((string) ($b['clientDataJSON'] ?? '')), 'webauthn.create', 'register', $u['id']);
        $att = Cbor::decode(self::unb64u((string) ($b['attestationObject'] ?? '')));
        if (!is_array($att) || !isset($att['authData']) || !is_string($att['authData'])) self::fail(400, 'passkey_invalid', 'Passkey response was not valid.');
        $ad = self::parseAuthData($att['authData'], $rpId);
        if (($ad['flags'] & 0x40) === 0 || strlen($ad['rest']) < 18) self::fail(400, 'passkey_invalid', 'Passkey response had no key.');
        $len = unpack('n', substr($ad['rest'], 16, 2))[1];
        $credId = substr($ad['rest'], 18, $len);
        if (strlen($credId) !== $len || $len === 0) self::fail(400, 'passkey_invalid', 'Passkey response was not valid.');
        $cose = Cbor::decode(substr($ad['rest'], 18 + $len), true);
        [$pem, $alg] = self::coseToPem($cose);
        $idB64 = self::b64u($credId);
        if (Db::value('SELECT COUNT(*) FROM passkeys WHERE credential_id = ?', [$idB64])) self::fail(409, 'passkey_exists', 'This passkey is already saved.');
        $name = trim(mb_substr((string) ($b['name'] ?? ''), 0, 60)) ?: 'Passkey';
        $id = Db::uuid();
        Db::run('INSERT INTO passkeys (id, user_id, credential_id, public_key, alg, sign_count, name) VALUES (?, ?, ?, ?, ?, ?, ?)',
            [$id, $u['id'], $idB64, $pem, $alg, $ad['count'], $name]);
        Security::event('passkey.added', 'ok', ['name' => $name], $u['id']);
        Http::send(['id' => $id, 'name' => $name]);
    }

    /** Turn the device's COSE public key into PEM for openssl. ES256 (P-256) and RS256 are accepted. */
    public static function coseToPem(mixed $k): array
    {
        if (!is_array($k)) self::fail(400, 'passkey_invalid', 'Passkey key was not valid.');
        $kty = $k[1] ?? null; $alg = $k[3] ?? null;
        if ($kty === 2 && $alg === -7 && ($k[-1] ?? null) === 1 && strlen((string) ($k[-2] ?? '')) === 32 && strlen((string) ($k[-3] ?? '')) === 32) {
            $der = hex2bin('3059301306072a8648ce3d020106082a8648ce3d030107034200') . "\x04" . $k[-2] . $k[-3];
        } elseif ($kty === 3 && $alg === -257 && is_string($k[-1] ?? null) && is_string($k[-2] ?? null)) {
            $int = fn (string $v) => self::der(0x02, (ord($v[0]) & 0x80) ? "\x00" . $v : $v);
            $rsa = self::der(0x30, $int($k[-1]) . $int($k[-2]));
            $der = self::der(0x30, hex2bin('300d06092a864886f70d0101010500') . self::der(0x03, "\x00" . $rsa));
        } else {
            self::fail(400, 'passkey_unsupported', 'This kind of passkey is not supported.');
        }
        $pem = "-----BEGIN PUBLIC KEY-----\n" . chunk_split(base64_encode($der), 64, "\n") . "-----END PUBLIC KEY-----\n";
        if (!openssl_pkey_get_public($pem)) self::fail(400, 'passkey_invalid', 'Passkey key was not valid.');
        return [$pem, $alg];
    }

    private static function der(int $tag, string $body): string
    {
        $n = strlen($body);
        if ($n < 0x80) return chr($tag) . chr($n) . $body;
        $len = ltrim(pack('N', $n), "\x00");
        return chr($tag) . chr(0x80 | strlen($len)) . $len . $body;
    }

    // ------------------------------------------------------------ sign in --
    private static function loginOptions(array $cfg): never
    {
        [, $rpId] = self::origin($cfg);
        Http::send([
            'challenge' => self::newChallenge(null, 'login'),
            'rpId' => $rpId,
            'userVerification' => 'required',
            'allowCredentials' => [],
            'timeout' => self::CHALLENGE_SECONDS * 1000,
        ]);
    }

    private static function loginVerify(array $cfg): never
    {
        $b = Http::json();
        $ip = 'passkey:ip:' . (Http::clientIp() ?? '-');
        Auth::throttlePublic($ip, 20, 900);
        [, $rpId] = self::origin($cfg);
        $key = Db::one('SELECT * FROM passkeys WHERE credential_id = ?', [(string) ($b['id'] ?? '')]);
        $clientData = self::unb64u((string) ($b['clientDataJSON'] ?? ''));
        $authData = self::unb64u((string) ($b['authenticatorData'] ?? ''));
        $sig = self::unb64u((string) ($b['signature'] ?? ''));
        if (!$key) { Auth::attemptPublic($ip, false); self::fail(400, 'passkey_unknown', 'This passkey is not linked to an account here. Sign in with your password, then add it in Settings.'); }
        self::checkClientData($cfg, $clientData, 'webauthn.get', 'login', null);
        $ad = self::parseAuthData($authData, $rpId);
        $ok = openssl_verify($authData . hash('sha256', $clientData, true), $sig, $key['public_key'], OPENSSL_ALGO_SHA256) === 1;
        if (!$ok) { Auth::attemptPublic($ip, false); Security::event('passkey.failed', 'failed', ['reason' => 'signature did not match'], $key['user_id']); self::fail(400, 'passkey_invalid', 'Passkey check failed.'); }
        if ($ad['count'] > 0 && $ad['count'] <= (int) $key['sign_count']) { Auth::attemptPublic($ip, false); Security::event('passkey.failed', 'denied', ['reason' => 'looks copied (counter went back)', 'name' => $key['name']], $key['user_id']); self::fail(400, 'passkey_cloned', 'This passkey looks copied and was refused.'); }
        Auth::attemptPublic($ip, true);
        if (Db::value('SELECT role FROM profiles WHERE id = ?', [$key['user_id']]) !== 'admin') {
            self::fail(400, 'not_admin', 'Face ID / fingerprint sign-in is available to the administrator only. Sign in with your password.');
        }
        Db::run('UPDATE passkeys SET sign_count = ?, last_used_at = UTC_TIMESTAMP(6) WHERE id = ?', [$ad['count'], $key['id']]);
        Http::send(Auth::startSession($cfg, $key['user_id']));
    }

    // ------------------------------------------------------- manage keys --
    private static function listKeys(): never
    {
        $u = Ctx::requireUser();
        Http::send(Db::all('SELECT id, name, created_at, last_used_at FROM passkeys WHERE user_id = ? ORDER BY created_at', [$u['id']]));
    }

    private static function deleteKey(): never
    {
        $u = Ctx::requireUser();
        $b = Http::json();
        $n = Db::run('DELETE FROM passkeys WHERE id = ? AND user_id = ?', [(string) ($b['id'] ?? ''), $u['id']])->rowCount();
        if ($n) Security::event('passkey.removed', 'ok', [], $u['id']);
        Http::send(['ok' => true]);
    }
}

/** Minimal CBOR decoder for WebAuthn data (integers, byte/text strings, arrays, maps, simple values). */
final class Cbor
{
    public static function decode(string $data, bool $allowTrailing = false): mixed
    {
        $pos = 0;
        $v = self::item($data, $pos, 0);
        if (!$allowTrailing && $pos !== strlen($data)) throw new HttpError(400, 'Malformed passkey data', 'passkey_invalid');
        return $v;
    }

    private static function item(string $d, int &$p, int $depth): mixed
    {
        if ($depth > 16 || $p >= strlen($d)) throw new HttpError(400, 'Malformed passkey data', 'passkey_invalid');
        $ib = ord($d[$p++]); $mt = $ib >> 5; $ai = $ib & 0x1f;
        if ($mt === 7) {
            return match ($ai) { 20 => false, 21 => true, 22, 23 => null,
                default => throw new HttpError(400, 'Malformed passkey data', 'passkey_invalid') };
        }
        $n = self::len($d, $p, $ai);
        switch ($mt) {
            case 0: return $n;
            case 1: return -1 - $n;
            case 2: case 3:
                if ($p + $n > strlen($d)) throw new HttpError(400, 'Malformed passkey data', 'passkey_invalid');
                $s = substr($d, $p, $n); $p += $n; return $s;
            case 4: $a = []; for ($i = 0; $i < $n; $i++) $a[] = self::item($d, $p, $depth + 1); return $a;
            case 5:
                $m = [];
                for ($i = 0; $i < $n; $i++) { $k = self::item($d, $p, $depth + 1); $m[is_int($k) || is_string($k) ? $k : ''] = self::item($d, $p, $depth + 1); }
                return $m;
            default: throw new HttpError(400, 'Malformed passkey data', 'passkey_invalid');
        }
    }

    private static function len(string $d, int &$p, int $ai): int
    {
        if ($ai < 24) return $ai;
        $bytes = match ($ai) { 24 => 1, 25 => 2, 26 => 4, 27 => 8, default => throw new HttpError(400, 'Malformed passkey data', 'passkey_invalid') };
        if ($p + $bytes > strlen($d)) throw new HttpError(400, 'Malformed passkey data', 'passkey_invalid');
        $v = 0; for ($i = 0; $i < $bytes; $i++) $v = ($v << 8) | ord($d[$p + $i]);
        $p += $bytes;
        if ($v < 0) throw new HttpError(400, 'Malformed passkey data', 'passkey_invalid');
        return $v;
    }
}
