<?php
// FILE #1068 · API: staff passwords: the one the administrator gave, changes that wait for approval, resets in each person's own window · see docs/FILE-MAP.md
declare(strict_types=1);

namespace Crdc;

/**
 * Passwords of staff, teachers and artist collaborators ("team accounts").
 *
 *  - The administrator gives the password and tells the person themselves (offer letter, in person). It is never emailed.
 *    It is kept encrypted (AES-256-GCM, key derived from the server secret) so the administrator can look it up again;
 *    every look is recorded in the activity log.
 *  - A person may ask for a password of their own: signed in (My account) or through "Forgot password?". Only the bcrypt
 *    hash of it is kept, and it starts to work when the administrator approves it. Until then the present password stays.
 *    Nobody can see a password a person chose: the given one is erased and the directory shows "Locked".
 *  - Reset links open the person's own window and never sign anyone in by themselves.
 *  - The administrator's own password needs nobody's approval.
 */
final class StaffPasswords
{
    /** The sign-in window of each kind of account, and its "Forgot password?" page. */
    private const LOGIN = ['customer' => 'customer/login.html', 'collab' => 'collaborator/login.html', 'staff' => 'admin/login.html', 'admin' => 'admin/administrator.html'];
    private const RESET = ['customer' => 'customer/reset.html', 'collab' => 'collaborator/reset.html', 'staff' => 'admin/reset.html', 'admin' => 'admin/administrator-reset.html'];

    // ----------------------------------------------------------- windows --
    /** customer | collab | staff | admin (the same rule as windowOf in js/auth.js). */
    public static function windowOf(string $userId): string
    {
        $p = Db::one('SELECT role, staff_type FROM profiles WHERE id = ?', [$userId]);
        return match (true) {
            !$p || $p['role'] === 'customer' => 'customer',
            $p['role'] === 'admin' => 'admin',
            $p['staff_type'] === 'collaborator' => 'collab',
            default => 'staff',
        };
    }

    public static function loginPage(string $userId): string { return self::LOGIN[self::windowOf($userId)]; }
    public static function resetPage(string $userId): string { return self::RESET[self::windowOf($userId)]; }

    /** A page of the account's own window, on the address the request came from (already checked by Auth::safeRedirect). */
    public static function pageUrl(array $cfg, string $page, string $redirect): string
    {
        $base = preg_match('#^(https?://.+?)/(?:customer|collaborator|admin)/[^/]*$#', (string) strtok($redirect, '?#'), $m) ? $m[1] : rtrim((string) $cfg['site_url'], '/');
        return $base . '/' . $page;
    }

    // --------------------------------------------------------- encryption --
    private static function key(array $cfg): string
    {
        $s = (string) ($cfg['jwt_secret'] ?? '');
        if (strlen($s) < 32) throw new HttpError(500, 'Server is not configured');
        return hash('sha256', 'crdc-staff-password|' . $s, true);
    }

    private static function seal(array $cfg, string $userId, string $plain): string
    {
        $iv = random_bytes(12);
        $tag = '';
        $ct = openssl_encrypt($plain, 'aes-256-gcm', self::key($cfg), OPENSSL_RAW_DATA, $iv, $tag, $userId);   // tied to this person's row
        if ($ct === false) throw new HttpError(500, 'Could not keep the password safely');
        return base64_encode($iv . $tag . $ct);
    }

    private static function open(array $cfg, string $userId, string $sealed): ?string
    {
        $raw = (string) base64_decode($sealed, true);
        if (strlen($raw) < 29) return null;
        $pt = openssl_decrypt(substr($raw, 28), 'aes-256-gcm', self::key($cfg), OPENSSL_RAW_DATA, substr($raw, 0, 12), substr($raw, 12, 16), $userId);
        return $pt === false ? null : $pt;
    }

    // -------------------------------------------------------------- state --
    /** For the administrator: is it still the given password, and is a change waiting? Never the password itself. */
    public static function states(): array
    {
        $out = [];
        foreach (Db::all('SELECT user_id, given_enc IS NOT NULL AS given, given_at, pending_id, pending_how, pending_at FROM staff_passwords') as $r) {
            $out[$r['user_id']] = [
                'given' => (bool) $r['given'], 'given_at' => $r['given'] && $r['given_at'] ? Db::isoOut((string) $r['given_at']) : null,
                'pending' => $r['pending_id'] ? ['id' => $r['pending_id'], 'how' => $r['pending_how'], 'at' => Db::isoOut((string) $r['pending_at'])] : null,
            ];
        }
        return $out;
    }

    /** For the person: is their change still waiting, and how was the last one answered? */
    public static function mine(string $userId): array
    {
        $r = Db::one('SELECT pending_id, pending_at, decided, decided_at FROM staff_passwords WHERE user_id = ?', [$userId]);
        return ['pending_at' => $r && $r['pending_id'] ? Db::isoOut((string) $r['pending_at']) : null,
            'decided' => $r['decided'] ?? null, 'decided_at' => $r && $r['decided_at'] ? Db::isoOut((string) $r['decided_at']) : null];
    }

    /** How many changes wait for the administrator (the number in the menu). */
    public static function waiting(): int
    {
        return (int) Db::value("SELECT COUNT(*) FROM staff_passwords s JOIN profiles p ON p.id = s.user_id WHERE s.pending_id IS NOT NULL AND p.role NOT IN ('customer', 'admin')");
    }

    // ------------------------------------------------- the administrator --
    /** Give a password. The person's earlier one stops working, a waiting change is dropped and every browser is signed out. */
    public static function give(array $cfg, string $userId, string $password, string $by): void
    {
        Auth::checkPassword($cfg, $password, true);
        $sealed = self::seal($cfg, $userId, $password);
        Db::tx(function () use ($userId, $password, $sealed, $by) {
            self::put($userId, password_hash($password, PASSWORD_BCRYPT, ['cost' => 10]));
            Db::run('INSERT INTO staff_passwords (user_id, given_enc, given_at, given_by) VALUES (?, ?, UTC_TIMESTAMP(6), ?)
                     ON DUPLICATE KEY UPDATE given_enc = VALUES(given_enc), given_at = VALUES(given_at), given_by = VALUES(given_by),
                         pending_hash = NULL, pending_how = NULL, pending_id = NULL, pending_at = NULL, decided = NULL, decided_at = NULL', [$userId, $sealed, $by]);
        });
    }

    /** The password the administrator gave, or null once the person has their own. */
    public static function given(array $cfg, string $userId): ?string
    {
        $enc = Db::value('SELECT given_enc FROM staff_passwords WHERE user_id = ?', [$userId]);
        return $enc ? self::open($cfg, $userId, (string) $enc) : null;
    }

    /** Approve or decline the change with this id. */
    public static function decide(string $userId, string $requestId, bool $approve): void
    {
        Db::tx(function () use ($userId, $requestId, $approve) {
            $r = Db::find('staff_passwords', 'user_id', $userId, true);
            if (!$r || !$r['pending_id']) throw new HttpError(409, 'There is no password change waiting for this person any more');
            if (!hash_equals((string) $r['pending_id'], $requestId)) throw new HttpError(409, 'This person has sent a newer password change. Please look at it again.');
            if ($approve) self::put($userId, (string) $r['pending_hash']);
            Db::run('UPDATE staff_passwords SET ' . ($approve ? 'given_enc = NULL, given_at = NULL, given_by = NULL, ' : '')
                . 'pending_hash = NULL, pending_how = NULL, pending_id = NULL, pending_at = NULL, decided = ?, decided_at = UTC_TIMESTAMP(6) WHERE user_id = ?', [$approve ? 'approved' : 'declined', $userId]);
        });
        Notify::user($userId, 'staff.password_' . ($approve ? 'approved' : 'declined'), $approve ? 'Your new password now works' : 'Your new password was not approved',
            $approve ? 'The CRDC administrator approved your password change. Sign in with the new password you chose; the earlier one no longer works.'
                : 'The CRDC administrator did not approve your password change. Your present password stays as it is. Please speak to the administrator.', self::loginPage($userId));
    }

    /** Access was taken away: nothing about the password is kept for a visitor & student account. */
    public static function forget(string $userId): void
    {
        Db::run('DELETE FROM staff_passwords WHERE user_id = ?', [$userId]);
    }

    /** Set the password hash; every browser is signed out and earlier links and codes stop working. */
    private static function put(string $userId, string $hash): void
    {
        Db::run('UPDATE users SET password_hash = ? WHERE id = ?', [$hash, $userId]);
        Db::run('DELETE FROM auth_sessions WHERE user_id = ?', [$userId]);
        Db::run("DELETE FROM auth_tokens WHERE user_id = ? AND purpose IN ('login_otp', 'reset_password')", [$userId]);
    }

    // -------------------------------------------------------- the person --
    /** Keep a new password until the administrator answers. A second request takes the place of the first. */
    public static function request(string $userId, string $password, string $how): void
    {
        Db::run('INSERT INTO staff_passwords (user_id, pending_hash, pending_how, pending_id, pending_at) VALUES (?, ?, ?, ?, UTC_TIMESTAMP(6))
                 ON DUPLICATE KEY UPDATE pending_hash = VALUES(pending_hash), pending_how = VALUES(pending_how), pending_id = VALUES(pending_id), pending_at = VALUES(pending_at), decided = NULL, decided_at = NULL',
            [$userId, password_hash($password, PASSWORD_BCRYPT, ['cost' => 10]), $how, Db::uuid()]);
        Activity::log(['actor' => $userId, 'action' => 'password.requested', 'section' => 'account', 'entity' => 'user', 'entity_id' => $userId, 'detail' => ['how' => $how === 'reset' ? 'forgot password link' : 'signed in']]);
        $p = Db::one('SELECT full_name, email FROM profiles WHERE id = ?', [$userId]);
        $name = (string) ($p['full_name'] ?: $p['email']);
        $why = $how === 'reset' ? 'through “Forgot password?”' : 'in My account';
        foreach (Db::all("SELECT id FROM profiles WHERE role = 'admin' AND COALESCE(is_active, 1) = 1") as $a) {
            Hooks::notify($a['id'], 'Password change waiting for you', "$name chose a new password $why. It works only after you approve it.", 'admin/people.html');
        }
        Notify::approval('staff.password_requested', 'Password change waiting for approval: ' . $name, [['Name', $name], ['Email', (string) $p['email']], ['Asked', $why]], [], 'admin/people.html', 'Open the Staff directory');
        Notify::user($userId, 'staff.password_requested', 'Your password change is waiting for approval',
            'Your new password will work after the CRDC administrator approves it. Until then your present password stays valid. If you did not ask for this, tell the administrator at once.', null);
    }

    /** Take back a change that is still waiting. */
    public static function withdraw(string $userId): bool
    {
        return Db::run('UPDATE staff_passwords SET pending_hash = NULL, pending_how = NULL, pending_id = NULL, pending_at = NULL WHERE user_id = ? AND pending_id IS NOT NULL', [$userId])->rowCount() > 0;
    }

    /**
     * functions/v1/team-reset (no sign-in; the secret link from the email): {token} checks the link, {token, password} uses it.
     * Nobody is signed in by it. Staff: the new password waits for approval. The administrator: it works at once.
     */
    public static function reset(array $cfg): never
    {
        $b = Http::json();
        $bucket = 'team-reset:ip:' . (Http::clientIp() ?? '-');
        Auth::throttlePublic($bucket, 20, 900);
        $t = is_string($b['token'] ?? null) && $b['token'] !== '' ? Db::one("SELECT * FROM auth_tokens WHERE token_hash = ? AND purpose = 'reset_password' AND used_at IS NULL AND expires_at > UTC_TIMESTAMP(6)", [hash('sha256', $b['token'])]) : null;
        $window = $t ? self::windowOf($t['user_id']) : 'customer';
        if (!$t || $window === 'customer' || !Auth::isActiveAccount($t['user_id'])) {
            Auth::attemptPublic($bucket, false);
            throw new HttpError(400, 'That link has expired or was already used. Please ask for a new one.', 'link_expired');
        }
        if (!isset($b['password'])) Http::send(['ok' => true, 'window' => $window]);
        $password = (string) $b['password'];
        Auth::checkPassword($cfg, $password, true);
        if (Db::run('UPDATE auth_tokens SET used_at = UTC_TIMESTAMP(6) WHERE id = ? AND used_at IS NULL', [$t['id']])->rowCount() !== 1) {
            throw new HttpError(400, 'That link has expired or was already used. Please ask for a new one.', 'link_expired');
        }
        if ($window === 'admin') {
            self::put($t['user_id'], password_hash($password, PASSWORD_BCRYPT, ['cost' => 10]));
            Security::event('password.changed', 'ok', ['note' => 'forgot password link; every browser signed out'], $t['user_id']);
            Http::send(['ok' => true, 'pending' => false]);
        }
        self::request($t['user_id'], $password, 'reset');
        Http::send(['ok' => true, 'pending' => true]);
    }
}
