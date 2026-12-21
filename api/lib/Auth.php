<?php
// FILE #1005 · API: logins, sessions, sign-up, password reset (Supabase Auth compatible) · see docs/FILE-MAP.md
declare(strict_types=1);

namespace Crdc;

/** Who is calling: a visitor, a signed-in user, or the server itself. */
final class Ctx
{
    public static ?array $user = null;      // users row (API form)
    public static ?string $sessionId = null;
    public static bool $service = false;     // server-side code acting with full rights
    private static ?string $profileRole = null;
    private static ?array $perms = null;
    private static ?bool $active = null;

    public static function reset(): void
    {
        self::$user = null;
        self::$sessionId = null;
        self::$service = false;
        self::$profileRole = null;
        self::$perms = null;
        self::$active = null;
    }

    public static function uid(): ?string
    {
        return self::$user['id'] ?? null;
    }

    public static function requireUser(): array
    {
        if (!self::$user) throw new HttpError(401, 'Please sign in to continue', '42501');
        return self::$user;
    }

    /** profiles.role of the caller ('anon' when signed out), as current_role_name() */
    public static function role(): string
    {
        if (!self::$user) return 'anon';
        if (self::$profileRole === null) {
            self::$profileRole = (string) (Db::value('SELECT role FROM profiles WHERE id = ?', [self::uid()]) ?? 'anon');
        }
        return self::$profileRole;
    }

    /** Employees and collaborators can be switched off by the administrator (profiles.is_active = 0). */
    public static function isActive(): bool
    {
        if (!self::$user) return false;
        if (self::$active === null) {
            self::$active = (string) (Db::value('SELECT is_active FROM profiles WHERE id = ?', [self::uid()]) ?? '1') !== '0';
        }
        return self::$active;
    }

    public static function isStaff(): bool
    {
        return self::$user !== null && !in_array(self::role(), ['customer', 'anon'], true) && self::isActive();
    }

    public static function isAdmin(): bool
    {
        return self::$user !== null && self::role() === 'admin' && self::isActive();
    }

    /**
     * May the caller do this one action, e.g. can('content.publish')? See Access::CATALOG.
     * The administrator may do everything. Other staff: exactly the actions an administrator ticked
     * for them (profiles.permissions). Read from the database on every request, so a change or a
     * revoked permission applies to the very next request.
     */
    public static function can(string $perm): bool
    {
        if (self::$service) return true;
        if (!self::isStaff()) return false;
        if (self::isAdmin()) return true;
        return in_array($perm, self::perms(), true);
    }

    /** Any action in a category, e.g. canAny('orders'). */
    public static function canAny(string $category): bool
    {
        if (self::isAdmin()) return true;
        foreach (self::perms() as $p) if (str_starts_with($p, $category . '.')) return true;
        return false;
    }

    /** The caller's permission tokens (all of them for the administrator). */
    public static function perms(): array
    {
        if (!self::isStaff()) return [];
        if (self::isAdmin()) return Access::all();
        if (self::$perms === null) {
            $own = Db::value('SELECT permissions FROM profiles WHERE id = ?', [self::uid()]);
            self::$perms = $own !== null ? Access::parse((string) $own) : Access::roleDefaults(self::role());
        }
        return self::$perms;
    }

    /** Run $fn with full rights (what the Supabase service_role key did), then restore. */
    public static function asService(callable $fn): mixed
    {
        $was = self::$service;
        self::$service = true;
        try { return $fn(); } finally { self::$service = $was; }
    }

    public static function forgetRole(): void
    {
        self::$profileRole = null;
        self::$perms = null;
        self::$active = null;
    }
}

final class Auth
{
    private const ACCESS_TTL = 3600;          // 1 hour, like Supabase
    private const SESSION_TTL = 60 * 86400;   // refresh tokens live 60 days of inactivity

    /** Identify the caller from "Authorization: Bearer <access token>". */
    public static function identify(array $cfg): void
    {
        Ctx::reset();
        $h = Http::header('Authorization');
        if (!preg_match('/^Bearer\s+(.+)$/i', $h, $m)) return;
        $claims = Jwt::verify(trim($m[1]), $cfg['jwt_secret']);
        if (!$claims || ($claims['role'] ?? '') !== 'authenticated' || !Db::isUuid($claims['sub'] ?? null)) return;
        // The session must still exist (signing out ends it everywhere at once).
        $s = Db::one('SELECT id, user_id, ' . Sessions::IDLE_SQL . ' AS idle_for FROM auth_sessions WHERE id = ? AND user_id = ? AND expires_at > UTC_TIMESTAMP(6)', [$claims['session_id'] ?? '', $claims['sub']]);
        if (!$s || Sessions::endIfIdle($s)) return;   // signed out after the inactivity time, on the server
        $u = Db::find('users', 'id', $claims['sub']);
        if (!$u || !self::isActiveAccount($u['id'])) return;   // a deactivated account is treated as signed out
        Ctx::$user = $u;
        Ctx::$sessionId = $s['id'];
    }

    // ------------------------------------------------------------ router --
    public static function route(string $path, array $cfg): never
    {
        $m = Http::method();
        $grant = $_GET['grant_type'] ?? '';
        match (true) {
            $path === 'token' && $m === 'POST' && $grant === 'password' => self::signIn($cfg),
            $path === 'token' && $m === 'POST' && $grant === 'refresh_token' => self::refresh($cfg),
            $path === 'signup' && $m === 'POST' => self::signUp($cfg),
            $path === 'verify' && $m === 'GET' => self::verifyLink($cfg),
            $path === 'verify' && $m === 'POST' => self::verifyCode($cfg),
            $path === 'otp' && $m === 'POST' => self::sendCode($cfg),
            $path === 'recover' && $m === 'POST' => self::recover($cfg),
            $path === 'user' && $m === 'GET' => Http::send(self::userJson(Ctx::requireUser())),
            $path === 'user' && $m === 'PUT' => self::updateUser($cfg),
            $path === 'logout' && $m === 'POST' => self::logout(),
            str_starts_with($path, 'passkey/') || $path === 'passkey' => Passkey::route(substr($path, 8), $cfg),
            $path === 'settings' && $m === 'GET' => Http::send(['external' => ['email' => true], 'disable_signup' => false, 'mailer_autoconfirm' => !empty($cfg['auth']['autoconfirm'])]),
            default => throw new HttpError(404, 'Not found', 'not_found'),
        };
    }

    private static function fail(int $status, string $code, string $msg): never
    {
        throw new HttpError($status, $msg, $code, ['auth' => true]);
    }

    // ----------------------------------------------------------- sign in --
    private static function signIn(array $cfg): never
    {
        $b = Http::json();
        $email = strtolower(trim((string) ($b['email'] ?? '')));
        $password = (string) ($b['password'] ?? '');
        if ($email === '' || $password === '') self::fail(400, 'validation_failed', 'Please enter your email and password');
        self::captcha($cfg, $b);
        self::throttle('login:email:' . $email, 10, 900);
        self::throttle('login:ip:' . (Http::clientIp() ?? '-'), 30, 900);

        $u = Db::one('SELECT * FROM users WHERE email = ?', [$email]);
        $ok = $u && $u['password_hash'] && password_verify($password, (string) $u['password_hash']);
        self::attempt('login:email:' . $email, $ok);
        self::attempt('login:ip:' . (Http::clientIp() ?? '-'), $ok);
        if (!$ok) {
            if ($u) Activity::logFor($u['id'], 'login_failed', 'failed', ['reason' => 'wrong password']);
            Security::loginFailed($u, $email, 'wrong password');
            self::fail(400, 'invalid_credentials', 'Invalid login credentials');
        }
        if (!$u['email_confirmed_at'] && empty($cfg['auth']['autoconfirm'])) self::fail(400, 'email_not_confirmed', 'Email not confirmed');

        // Upgrade old hashes ($2a$ from Supabase, or a weaker cost) on a successful sign-in.
        if (password_needs_rehash((string) $u['password_hash'], PASSWORD_BCRYPT, ['cost' => 10])) {
            Db::run('UPDATE users SET password_hash = ? WHERE id = ?', [password_hash($password, PASSWORD_BCRYPT, ['cost' => 10]), $u['id']]);
        }
        if (!self::isActiveAccount($u['id'])) {
            Activity::logFor($u['id'], 'login_blocked', 'denied', ['reason' => 'account deactivated']);
            self::fail(400, 'user_banned', 'This account has been deactivated. Please contact the CRDC administrator.');
        }
        // Staff accounts sign in in two steps: the right password only sends a code by email.
        if (self::isStaffAccount($u['id'])) {
            self::issueCode($cfg, $u['id'], $email, true);
            self::fail(400, 'mfa_required', 'Password accepted. We have emailed you a 6-digit code to finish signing in.');
        }
        Http::send(self::startSession($cfg, $u['id']));
    }

    private static function refresh(array $cfg): never
    {
        $b = Http::json();
        $token = (string) ($b['refresh_token'] ?? '');
        if ($token === '') self::fail(400, 'validation_failed', 'Missing refresh token');
        $hash = hash('sha256', $token);
        $s = Db::one('SELECT *, ' . Sessions::IDLE_SQL . ' AS idle_for FROM auth_sessions WHERE token_hash = ? AND expires_at > UTC_TIMESTAMP(6)', [$hash]);
        if (!$s || Sessions::endIfIdle($s)) self::fail(400, 'refresh_token_not_found', 'Invalid Refresh Token: Refresh Token Not Found');
        if (!self::isActiveAccount($s['user_id'])) self::fail(400, 'user_banned', 'This account has been deactivated. Please contact the CRDC administrator.');
        $new = self::randomToken();
        Db::run('UPDATE auth_sessions SET token_hash = ?, last_seen_at = UTC_TIMESTAMP(6), expires_at = ? WHERE id = ?',
            [hash('sha256', $new), Db::utc(new \DateTimeImmutable('+' . self::SESSION_TTL . ' seconds')), $s['id']]);
        Http::send(self::sessionJson($cfg, $s['user_id'], $s['id'], $new));
    }

    /** Create a session row and return the Supabase-shaped session object. */
    public static function startSession(array $cfg, string $userId): array
    {
        if (!self::isActiveAccount($userId)) self::fail(400, 'user_banned', 'This account has been deactivated. Please contact the CRDC administrator.');
        $refresh = self::randomToken();
        $sid = Db::uuid();
        Db::run('INSERT INTO auth_sessions (id, user_id, token_hash, user_agent, ip, expires_at, active_at) VALUES (?, ?, ?, ?, ?, ?, UTC_TIMESTAMP(6))', [
            $sid, $userId, hash('sha256', $refresh), substr(Http::header('User-Agent'), 0, 255), Http::clientIp(),
            Db::utc(new \DateTimeImmutable('+' . self::SESSION_TTL . ' seconds')),
        ]);
        Db::run('UPDATE users SET last_sign_in_at = UTC_TIMESTAMP(6) WHERE id = ?', [$userId]);
        Activity::logFor($userId, 'login');
        return self::sessionJson($cfg, $userId, $sid, $refresh);
    }

    private static function sessionJson(array $cfg, string $userId, string $sid, string $refresh): array
    {
        $u = Db::find('users', 'id', $userId);
        $exp = time() + self::ACCESS_TTL;
        $access = Jwt::sign([
            'aud' => 'authenticated', 'role' => 'authenticated', 'sub' => $userId, 'email' => $u['email'],
            'session_id' => $sid, 'iat' => time(), 'exp' => $exp, 'iss' => rtrim($cfg['site_url'], '/') . '/api/auth/v1',
        ], $cfg['jwt_secret']);
        return [
            'access_token' => $access, 'token_type' => 'bearer', 'expires_in' => self::ACCESS_TTL, 'expires_at' => $exp,
            'refresh_token' => $refresh, 'user' => self::userJson($u),
        ];
    }

    public static function userJson(array $u): array
    {
        $meta = $u['user_metadata'] ?? [];
        return [
            'id' => $u['id'], 'aud' => 'authenticated', 'role' => 'authenticated', 'email' => $u['email'],
            'email_confirmed_at' => $u['email_confirmed_at'], 'confirmed_at' => $u['email_confirmed_at'], 'phone' => '',
            'last_sign_in_at' => $u['last_sign_in_at'], 'app_metadata' => ['provider' => 'email', 'providers' => ['email']],
            'user_metadata' => is_array($meta) && $meta ? $meta : new \stdClass(), 'identities' => [],
            'created_at' => $u['created_at'], 'updated_at' => $u['updated_at'], 'is_anonymous' => false,
        ];
    }

    // ----------------------------------------------------------- sign up --
    private static function signUp(array $cfg): never
    {
        $b = Http::json();
        $email = strtolower(trim((string) ($b['email'] ?? '')));
        $password = (string) ($b['password'] ?? '');
        $data = is_array($b['data'] ?? null) ? $b['data'] : [];
        if (!filter_var($email, FILTER_VALIDATE_EMAIL) || strlen($email) > 255) self::fail(400, 'email_address_invalid', 'Please enter a valid email address');
        $min = (int) ($cfg['auth']['password_min_length'] ?? 8);
        if (mb_strlen($password) < $min) self::fail(422, 'weak_password', "Password should be at least $min characters.");
        if (strlen($password) > 72) self::fail(422, 'weak_password', 'Password should be at most 72 characters.');
        self::captcha($cfg, $b);
        self::throttle('signup:ip:' . (Http::clientIp() ?? '-'), 10, 3600);
        self::attempt('signup:ip:' . (Http::clientIp() ?? '-'), false);

        $meta = [];
        foreach (['full_name' => 200, 'phone' => 40] as $k => $max) {
            if (isset($data[$k]) && is_scalar($data[$k])) $meta[$k] = mb_substr(trim((string) $data[$k]), 0, $max);
        }
        // Registration details (name parts, date of birth, phone, education, discipline): checked here.
        $details = Accounts::details($data, ($cfg['auth']['require_details'] ?? true) !== false);
        if (isset($details['full_name'])) $meta['full_name'] = $details['full_name'];
        if (isset($details['phone'])) $meta['phone'] = $details['phone'];
        $redirect = self::safeRedirect($cfg, $_GET['redirect_to'] ?? null);
        $auto = !empty($cfg['auth']['autoconfirm']);

        $existing = Db::one('SELECT * FROM users WHERE email = ?', [$email]);
        if ($existing) {
            // Same answer as for a new address, so nobody can find out who has an account.
            if (!$existing['email_confirmed_at']) self::sendLink($cfg, $existing['id'], $email, 'confirm_email', $redirect);
            Http::send(self::obfuscatedUser($email, $meta));
        }

        $id = Db::uuid();
        Db::tx(function () use ($id, $email, $password, $meta, $auto, $details) {
            Db::run('INSERT INTO users (id, email, password_hash, user_metadata, email_confirmed_at) VALUES (?, ?, ?, ?, ?)', [
                $id, $email, password_hash($password, PASSWORD_BCRYPT, ['cost' => 10]),
                json_encode((object) $meta, JSON_UNESCAPED_UNICODE), $auto ? Db::now() : null,
            ]);
            // handle_new_user(): every account gets a profile
            Db::run('INSERT INTO profiles (id, email, full_name, phone, address, first_name, middle_name, last_name, birth_date, education, discipline) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)', [
                $id, $email, $meta['full_name'] ?? null, $meta['phone'] ?? null, '{}', $details['first_name'] ?? null, $details['middle_name'] ?? null,
                $details['last_name'] ?? null, $details['birth_date'] ?? null, $details['education'] ?? null, $details['discipline'] ?? null,
            ]);
        });
        if ($auto) Http::send(self::startSession($cfg, $id));
        self::sendLink($cfg, $id, $email, 'confirm_email', $redirect);
        Http::send(self::obfuscatedUser($email, $meta, $id));
    }

    private static function obfuscatedUser(string $email, array $meta, ?string $id = null): array
    {
        $now = Db::isoOut(Db::now());
        return [
            'id' => $id ?? Db::uuid(), 'aud' => 'authenticated', 'role' => 'authenticated', 'email' => $email, 'phone' => '',
            'confirmation_sent_at' => $now, 'app_metadata' => ['provider' => 'email', 'providers' => ['email']],
            'user_metadata' => $meta ?: new \stdClass(), 'identities' => [], 'created_at' => $now, 'updated_at' => $now, 'is_anonymous' => false,
        ];
    }

    /** Email a new staff member: a link to set their password (or a note if they already have one). */
    public static function sendStaffInvite(array $cfg, string $userId, string $email, bool $needsPassword): void
    {
        $site = rtrim($cfg['site_url'], '/');
        if (!$needsPassword) {
            Mail::about('staff.access');
            Mail::send($email, 'You now have CRDC staff access', '<p>An administrator has given you access to the CRDC administration area.</p>'
                . Mail::button($site . '/admin/login.html', 'Open staff sign in') . '<p>Sign in with your usual password and the code we email you.</p>');
            return;
        }
        $token = self::randomToken();
        Db::run('INSERT INTO auth_tokens (id, user_id, purpose, token_hash, expires_at) VALUES (?, ?, ?, ?, ?)', [
            Db::uuid(), $userId, 'reset_password', hash('sha256', $token), Db::utc(new \DateTimeImmutable('+72 hours')),
        ]);
        $link = $site . '/api/auth/v1/verify?' . http_build_query(['token' => $token, 'type' => 'recovery', 'redirect_to' => $site . '/customer/reset.html']);
        Mail::about('staff.invite');
        Mail::send($email, 'Set up your CRDC staff account', '<p>An administrator has added you as CRDC staff. Choose a password to finish setting up your account. The link works for 3 days.</p>'
            . Mail::button($link, 'Choose my password') . '<p>Afterwards, sign in at ' . htmlspecialchars($site) . '/admin/login.html with your password and the code we email you.</p>');
    }

    // ------------------------------------------------- links in emails --
    private static function sendLink(array $cfg, string $userId, string $email, string $purpose, string $redirect): void
    {
        // At most one email of each kind per minute per account.
        $recent = Db::value('SELECT COUNT(*) FROM auth_tokens WHERE user_id = ? AND purpose = ? AND created_at > UTC_TIMESTAMP(6) - INTERVAL 60 SECOND', [$userId, $purpose]);
        if ((int) $recent > 0) return;
        $token = self::randomToken();
        $hours = $purpose === 'confirm_email' ? 24 : 1;
        Db::run('INSERT INTO auth_tokens (id, user_id, purpose, token_hash, expires_at) VALUES (?, ?, ?, ?, ?)', [
            Db::uuid(), $userId, $purpose, hash('sha256', $token), Db::utc(new \DateTimeImmutable("+$hours hours")),
        ]);
        $type = $purpose === 'confirm_email' ? 'signup' : 'recovery';
        $link = rtrim($cfg['site_url'], '/') . '/api/auth/v1/verify?' . http_build_query(['token' => $token, 'type' => $type, 'redirect_to' => $redirect]);
        if ($purpose === 'confirm_email') {
            Mail::about('account.confirm');
            Mail::send($email, 'Confirm your CRDC account', '<p>Thank you for creating a CRDC account. Please confirm your email address to finish.</p>'
                . Mail::button($link, 'Confirm email') . '<p>If you did not sign up, you can ignore this email.</p>');
        } else {
            Mail::about('account.reset');
            Mail::send($email, 'Reset your CRDC password', '<p>We received a request to reset your password. The link works for one hour.</p>'
                . Mail::button($link, 'Choose a new password') . '<p>If you did not ask for this, you can ignore this email.</p>');
        }
    }

    /** The link in a confirmation or reset email: sign the user in and return to the site. */
    private static function verifyLink(array $cfg): never
    {
        $type = (string) ($_GET['type'] ?? '');
        $redirect = self::safeRedirect($cfg, $_GET['redirect_to'] ?? null);
        $purpose = match ($type) { 'signup', 'email', 'invite' => 'confirm_email', 'recovery' => 'reset_password', default => null };
        $row = $purpose ? Db::one('SELECT * FROM auth_tokens WHERE token_hash = ? AND purpose = ?', [hash('sha256', (string) ($_GET['token'] ?? '')), $purpose]) : null;
        $valid = $row && $row['used_at'] === null && strtotime($row['expires_at'] . ' UTC') > time();
        if (!$valid) {
            Http::send(null, 303, ['Location' => $redirect . '#' . http_build_query([
                'error' => 'access_denied', 'error_code' => 'otp_expired', 'error_description' => 'Email link is invalid or has expired',
            ], '', '&', PHP_QUERY_RFC3986)]);
        }
        Db::run('UPDATE auth_tokens SET used_at = UTC_TIMESTAMP(6) WHERE id = ?', [$row['id']]);
        Db::run('UPDATE users SET email_confirmed_at = COALESCE(email_confirmed_at, UTC_TIMESTAMP(6)) WHERE id = ?', [$row['user_id']]);
        Accounts::verified($row['user_id']);   // the link proves the address: link what CRDC made for it
        $s = self::startSession($cfg, $row['user_id']);
        Http::send(null, 303, ['Location' => $redirect . '#' . http_build_query([
            'access_token' => $s['access_token'], 'expires_at' => $s['expires_at'], 'expires_in' => $s['expires_in'],
            'refresh_token' => $s['refresh_token'], 'token_type' => 'bearer', 'type' => $type === 'recovery' ? 'recovery' : 'signup',
        ], '', '&', PHP_QUERY_RFC3986)]);
    }

    // ------------------------------------------- one-time sign-in codes --
    private const OTP_MINUTES = 10;

    private static function otpHash(array $cfg, string $email, string $code, bool $afterPassword = false): string
    {
        return hash_hmac('sha256', $email . '|' . $code . ($afterPassword ? '|after-password' : ''), (string) $cfg['jwt_secret']);
    }

    /** POST /otp (signInWithOtp): email a 6-digit code. Same answer whether or not the address has an account. */
    private static function sendCode(array $cfg): never
    {
        $b = Http::json();
        $email = strtolower(trim((string) ($b['email'] ?? '')));
        if (!filter_var($email, FILTER_VALIDATE_EMAIL) || strlen($email) > 255) self::fail(400, 'email_address_invalid', 'Please enter a valid email address');
        self::captcha($cfg, $b);
        self::throttle('otp-send:ip:' . (Http::clientIp() ?? '-'), 20, 3600);
        self::throttle('otp-send:email:' . $email, 5, 900);
        self::attempt('otp-send:ip:' . (Http::clientIp() ?? '-'), false);
        self::attempt('otp-send:email:' . $email, false);

        $u = Db::one('SELECT id FROM users WHERE email = ?', [$email]);
        if (!$u && ($b['create_user'] ?? true) !== false) {
            $meta = [];
            $data = is_array($b['data'] ?? null) ? $b['data'] : [];
            foreach (['full_name' => 200, 'phone' => 40] as $k => $max) {
                if (isset($data[$k]) && is_scalar($data[$k])) $meta[$k] = mb_substr(trim((string) $data[$k]), 0, $max);
            }
            $id = Db::uuid();
            Db::tx(function () use ($id, $email, $meta) {
                Db::run('INSERT INTO users (id, email, password_hash, user_metadata) VALUES (?, ?, NULL, ?)', [$id, $email, json_encode((object) $meta, JSON_UNESCAPED_UNICODE)]);
                Db::run('INSERT INTO profiles (id, email, full_name, phone, address) VALUES (?, ?, ?, ?, ?)', [$id, $email, $meta['full_name'] ?? null, $meta['phone'] ?? null, '{}']);
            });
            $u = ['id' => $id];
        }
        // Staff accounts need their password first, so a code alone never signs them in.
        if ($u && !self::isStaffAccount($u['id'])) self::issueCode($cfg, $u['id'], $email, false);
        Http::send(new \stdClass());
    }

    /** Staff (any role other than customer) use two-step sign-in. */
    /** False only for an employee or collaborator the administrator has deactivated. */
    public static function isActiveAccount(string $userId): bool
    {
        return (string) (Db::value('SELECT is_active FROM profiles WHERE id = ?', [$userId]) ?? '1') !== '0';
    }

    private static function isStaffAccount(string $userId): bool
    {
        $role = Db::value('SELECT role FROM profiles WHERE id = ?', [$userId]);
        return $role !== null && $role !== 'customer';
    }

    /** Email a 6-digit code. $afterPassword marks the second step of a staff sign-in. */
    private static function issueCode(array $cfg, string $userId, string $email, bool $afterPassword): void
    {
        // One new code per minute; a new code replaces the earlier ones.
        $recent = (int) Db::value("SELECT COUNT(*) FROM auth_tokens WHERE user_id = ? AND purpose = 'login_otp' AND created_at > UTC_TIMESTAMP(6) - INTERVAL 60 SECOND", [$userId]);
        if ($recent > 0) return;
        $code = str_pad((string) random_int(0, 999999), 6, '0', STR_PAD_LEFT);
        Db::run("UPDATE auth_tokens SET used_at = UTC_TIMESTAMP(6) WHERE user_id = ? AND purpose = 'login_otp' AND used_at IS NULL", [$userId]);
        Db::run('INSERT INTO auth_tokens (id, user_id, purpose, token_hash, expires_at) VALUES (?, ?, ?, ?, ?)', [
            Db::uuid(), $userId, 'login_otp', self::otpHash($cfg, $email, $code, $afterPassword), Db::utc(new \DateTimeImmutable('+' . self::OTP_MINUTES . ' minutes')),
        ]);
        Mail::about('account.code');
        Mail::send($email, 'Your CRDC sign-in code: ' . $code,
            '<p>' . ($afterPassword ? 'Your password was entered correctly. Use this code to finish signing in to CRDC.' : 'Use this code to sign in to CRDC.')
            . ' It works once, for ' . self::OTP_MINUTES . ' minutes.</p>'
            . '<p style="font-size:28px;letter-spacing:6px;font-weight:bold;margin:20px 0">' . $code . '</p>'
            . '<p>' . ($afterPassword ? 'If this was not you, someone knows your password: change it now and tell the studio.' : 'If you did not ask for this code, you can ignore this email.') . ' Never share the code with anyone.</p>');
    }

    /** POST /verify (verifyOtp with type 'email'): check the code and start a session. */
    private static function verifyCode(array $cfg): never
    {
        $b = Http::json();
        $type = (string) ($b['type'] ?? '');
        if (!in_array($type, ['email', 'magiclink', 'signup'], true)) self::fail(400, 'validation_failed', 'Unsupported verification type');
        $email = strtolower(trim((string) ($b['email'] ?? '')));
        $code = preg_replace('/\D/', '', (string) ($b['token'] ?? ''));
        if ($email === '' || strlen($code) !== 6) self::fail(400, 'validation_failed', 'Please enter the 6-digit code from the email');
        self::throttle('otp-verify:email:' . $email, 5, 900);
        self::throttle('otp-verify:ip:' . (Http::clientIp() ?? '-'), 30, 900);

        $u = Db::one('SELECT id FROM users WHERE email = ?', [$email]);
        $row = $u ? Db::one("SELECT * FROM auth_tokens WHERE user_id = ? AND purpose = 'login_otp' AND used_at IS NULL AND expires_at > UTC_TIMESTAMP(6) ORDER BY created_at DESC LIMIT 1", [$u['id']]) : null;
        // A staff account only accepts a code sent after its password was checked.
        $ok = $row && hash_equals((string) $row['token_hash'], self::otpHash($cfg, $email, $code, self::isStaffAccount($u['id'])));
        self::attempt('otp-verify:email:' . $email, $ok);
        self::attempt('otp-verify:ip:' . (Http::clientIp() ?? '-'), $ok);
        if (!$ok) {
            if ($u) Activity::logFor($u['id'], 'login_failed', 'failed', ['reason' => 'wrong or expired code']);
            Security::loginFailed($u, $email, 'wrong or expired code');
            self::fail(403, 'otp_expired', 'Token has expired or is invalid');
        }

        Db::run('UPDATE auth_tokens SET used_at = UTC_TIMESTAMP(6) WHERE id = ?', [$row['id']]);
        Db::run('UPDATE users SET email_confirmed_at = COALESCE(email_confirmed_at, UTC_TIMESTAMP(6)) WHERE id = ?', [$u['id']]);
        Accounts::verified($u['id']);   // the code proves the address: link what CRDC made for it
        Http::send(self::startSession($cfg, $u['id']));
    }

    private static function recover(array $cfg): never
    {
        $b = Http::json();
        $email = strtolower(trim((string) ($b['email'] ?? '')));
        self::captcha($cfg, $b);
        self::throttle('recover:ip:' . (Http::clientIp() ?? '-'), 10, 3600);
        self::attempt('recover:ip:' . (Http::clientIp() ?? '-'), false);
        $u = $email !== '' ? Db::one('SELECT id, email FROM users WHERE email = ?', [$email]) : null;
        if ($u) self::sendLink($cfg, $u['id'], $u['email'], 'reset_password', self::safeRedirect($cfg, $_GET['redirect_to'] ?? null));
        if ($email !== '') Security::event('password.reset_requested', 'ok', ['email' => Security::maskEmail($email), 'account' => $u ? 'yes' : 'no account'], $u['id'] ?? null);
        Http::send(new \stdClass());   // same answer whether or not the address exists
    }

    private static function updateUser(array $cfg): never
    {
        $u = Ctx::requireUser();
        $b = Http::json();
        if (isset($b['email']) && strtolower((string) $b['email']) !== strtolower((string) $u['email'])) {
            self::fail(422, 'email_change_not_supported', 'To change your email address, please contact CRDC.');
        }
        if (isset($b['data']) && is_array($b['data'])) {
            $meta = is_array($u['user_metadata'] ?? null) ? $u['user_metadata'] : [];
            foreach (['full_name' => 200, 'phone' => 40] as $k => $max) {
                if (isset($b['data'][$k]) && is_scalar($b['data'][$k])) $meta[$k] = mb_substr(trim((string) $b['data'][$k]), 0, $max);
            }
            Db::run('UPDATE users SET user_metadata = ? WHERE id = ?', [json_encode((object) $meta, JSON_UNESCAPED_UNICODE), $u['id']]);
        }
        if (isset($b['password'])) {
            $p = (string) $b['password'];
            self::checkPassword($cfg, $p, self::isStaffAccount($u['id']));
            Db::run('UPDATE users SET password_hash = ? WHERE id = ?', [password_hash($p, PASSWORD_BCRYPT, ['cost' => 10]), $u['id']]);
            Db::run('UPDATE profiles SET password_change_required = 0 WHERE id = ?', [$u['id']]);
            // Sign out every other browser after a password change.
            Db::run('DELETE FROM auth_sessions WHERE user_id = ? AND id <> ?', [$u['id'], Ctx::$sessionId]);
            Security::event('password.changed', 'ok', ['note' => 'other browsers signed out'], $u['id']);
        }
        Http::send(self::userJson(Db::find('users', 'id', $u['id'])));
    }

    /** Password rules: staff accounts need at least 10 characters. Only the hash is ever stored. */
    public static function checkPassword(array $cfg, string $p, bool $staff): void
    {
        $min = max($staff ? 10 : 0, (int) ($cfg['auth']['password_min_length'] ?? 8));
        if (mb_strlen($p) < $min) self::fail(422, 'weak_password', "Password should be at least $min characters.");
        if (strlen($p) > 72) self::fail(422, 'weak_password', 'Password should be at most 72 characters.');
    }

    private static function logout(): never
    {
        $u = Ctx::$user;
        if ($u) {
            Activity::logFor($u['id'], 'logout');
            $scope = $_GET['scope'] ?? 'global';
            if ($scope === 'local') Db::run('DELETE FROM auth_sessions WHERE id = ?', [Ctx::$sessionId]);
            elseif ($scope === 'others') Db::run('DELETE FROM auth_sessions WHERE user_id = ? AND id <> ?', [$u['id'], Ctx::$sessionId]);
            else Db::run('DELETE FROM auth_sessions WHERE user_id = ?', [$u['id']]);
            if ($scope !== 'local') Security::event('sessions.ended', 'ok', ['scope' => $scope === 'others' ? 'other browsers' : 'every browser'], $u['id']);
        }
        Http::send(null, 204);
    }

    // ----------------------------------------------------------- helpers --
    public static function randomToken(): string
    {
        return Jwt::b64(random_bytes(32));
    }

    /** Only send people back to our own site. */
    public static function safeRedirect(array $cfg, ?string $to): string
    {
        $site = rtrim($cfg['site_url'], '/');
        if (!is_string($to) || $to === '') return $site . '/';
        $allowed = array_merge([$site], $cfg['allowed_origins'] ?? []);
        foreach ($allowed as $o) {
            $o = rtrim((string) $o, '/');
            if ($to === $o || str_starts_with($to, $o . '/') || str_starts_with($to, $o . '?')) return $to;
        }
        return $site . '/';
    }

    private static function throttle(string $bucket, int $max, int $seconds): void
    {
        $n = (int) Db::value('SELECT COUNT(*) FROM login_attempts WHERE bucket = ? AND succeeded = 0 AND created_at > UTC_TIMESTAMP(6) - INTERVAL ? SECOND', [$bucket, $seconds]);
        if ($n >= $max) {
            Security::limited($bucket, $max, $seconds);
            self::fail(429, 'over_request_rate_limit', 'Too many attempts. Please wait a few minutes and try again.');
        }
    }

    public static function throttlePublic(string $bucket, int $max, int $seconds): void { self::throttle($bucket, $max, $seconds); }
    public static function attemptPublic(string $bucket, bool $ok): void { self::attempt($bucket, $ok); }

    private static function attempt(string $bucket, bool $ok): void
    {
        Db::run('INSERT INTO login_attempts (bucket, succeeded) VALUES (?, ?)', [substr($bucket, 0, 255), $ok ? 1 : 0]);
    }

    /** When the site turns on the bot check, sign-in, sign-up and reset need a Turnstile token. */
    private static function captcha(array $cfg, array $body): void
    {
        if (empty($cfg['auth']['captcha']) || empty($cfg['turnstile_secret'])) return;
        $token = (string) ($body['gotrue_meta_security']['captcha_token'] ?? '');
        if (!Turnstile::verify($cfg, $token)) self::fail(400, 'captcha_failed', 'The security check failed or expired. Please try again.');
    }
}
