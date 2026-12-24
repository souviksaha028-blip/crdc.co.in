<?php
// FILE #1081 · API: accounts of student and artist collaborators: creation, IDs, password link, onboarding, dashboard · see docs/FILE-MAP.md
declare(strict_types=1);

namespace Crdc;

/**
 * functions/v1/collab-accounts
 *
 *   administrator   prepare · create (after the final approval) · list · resend (a new password link) · hold · release
 *   collaborator    me (dashboard) · accept (guidelines read: onboarding completed)
 *   no sign-in      setup_check · setup: the password link of the onboarding email, 72 hours, once
 *
 * A collaborator keeps one sign-in account. A student collaborator stays outside the team (no administration area);
 * an artist collaborator becomes a team account of the type "collaborator" with the permissions chosen here.
 * Nothing of this opens before the administrator creates the account.
 */
final class Collab
{
    public const GUIDELINES = "Welcome to CRDC. These guidelines apply to all student and artist collaborators.\n\n1. Your work stays yours. Show only work you made yourself, or name everybody who made it with you.\n2. Everything meant for the CRDC website goes to the administrator for approval first. Approved work is published by CRDC.\n3. If you change published work, the new version is approved again before visitors see it.\n4. Name materials, techniques and sources truthfully. Do not present unfinished research as a result.\n5. Do not share documents, conversations or work of others that you see through CRDC.\n6. Be respectful in messages, comments and interviews.\n7. Keep your password to yourself. CRDC never asks for it.\n8. Write to CRDC through Messages when something is unclear or when you cannot keep a date.";
    public const HOURS = 72;
    private const PREFIX = ['student' => 'CRDC-SCL-', 'artist' => 'CRDC-ACL-'];
    private const NAMES = ['student' => 'Student Collaborator', 'artist' => 'Artist Collaborator'];
    private const LOGIN = ['student' => 'collaborator/student.html', 'artist' => 'collaborator/login.html'];
    public const HOME = 'collaborator/dashboard.html';

    private static function bad(string $msg, int $status = 400): never
    {
        throw new HttpError($status, $msg, $status === 403 ? '42501' : 'P0001');
    }

    public static function route(array $cfg): never
    {
        $b = Http::json();
        $a = (string) ($b['action'] ?? '');
        if ($a === 'setup_check' || $a === 'setup') Http::send(self::setup($cfg, $b, $a === 'setup_check'));
        Ctx::requireUser();
        if (in_array($a, ['prepare', 'create', 'list', 'resend', 'hold', 'release'], true) && !Ctx::isAdmin()) self::bad('Only the administrator can do this', 403);
        $id = (string) ($b['id'] ?? '');
        Http::send(match ($a) {
            'prepare' => self::prepare($id),
            'create' => self::create($id, $b),
            'list' => self::list($b),
            'resend' => self::resend($id),
            'hold' => self::hold($id, true, Interviews::text($b['note'] ?? null, 500)),
            'release' => self::hold($id, false, Interviews::text($b['note'] ?? null, 500)),
            'me' => self::me(),
            'accept' => self::accept(),
            default => self::bad('Unknown action'),
        });
    }

    // ---------------------------------------------------------- who it is --
    /** The present collaborator account of a person, or null. Collaborators from before these accounts get theirs here. */
    public static function of(?string $uid): ?array
    {
        if (!$uid) return null;
        $p = Db::one('SELECT role, staff_type, full_name, email FROM profiles WHERE id = ? AND deleted_at IS NULL', [$uid]);
        if (!$p) return null;
        $kind = $p['role'] === 'customer' ? 'student' : ($p['role'] !== 'admin' && $p['staff_type'] === 'collaborator' ? 'artist' : null);
        if (!$kind) return null;
        $a = self::row($uid, $kind);
        if ($kind === 'artist' && (!$a || $a['status'] === 'closed')) $a = self::open($uid, 'artist', (string) ($p['full_name'] ?: $p['email']), null, null, null, true);
        if (!$a || $a['status'] === 'closed') return null;
        return ['id' => $a['id'], 'code' => $a['code'], 'kind' => $kind, 'kind_label' => self::NAMES[$kind], 'name' => $a['name'], 'status' => $a['status'], 'since' => Db::isoOut((string) $a['created_at']), 'onboarded' => $a['onboarded_at'] !== null];
    }

    private static function row(string $uid, string $kind): ?array
    {
        return Db::one('SELECT * FROM collab_accounts WHERE user_id = ? AND kind = ?', [$uid, $kind]);
    }

    /** An active student collaborator: MY STUDIO, My Gallery, job orders and messages depend on it. */
    public static function student(?string $uid): bool
    {
        return $uid && Db::value("SELECT 1 FROM collab_accounts c JOIN profiles p ON p.id = c.user_id WHERE c.user_id = ? AND c.kind = 'student' AND c.status = 'active' AND p.role = 'customer' AND COALESCE(p.is_active, 1) = 1
            AND NOT EXISTS (SELECT 1 FROM student_profiles s WHERE s.user_id = c.user_id AND s.status = 'suspended')", [$uid]);
    }

    /** User ID typed on a sign-in page: the email address of that account, or null. */
    public static function emailFor(string $typed): ?string
    {
        $c = strtoupper(trim($typed));
        return preg_match('/^CRDC-(SCL|ACL)-[A-Z0-9-]{1,16}$/', $c) ? (Db::value("SELECT u.email FROM collab_accounts c JOIN users u ON u.id = c.user_id WHERE c.code = ? AND c.status <> 'closed'", [$c]) ?: null) : null;
    }

    public static function signedIn(string $uid): void
    {
        $a = Db::one("SELECT a.* FROM collab_accounts a JOIN profiles p ON p.id = a.user_id WHERE a.user_id = ? AND a.status = 'active' AND a.first_in_at IS NULL AND a.kind = IF(p.role = 'customer', 'student', 'artist')", [$uid]);
        if (!$a) return;
        Db::run('UPDATE collab_accounts SET first_in_at = UTC_TIMESTAMP(6) WHERE id = ?', [$a['id']]);
        if ($a['request_id'] && ($r = Db::find('collaboration_requests', 'id', $a['request_id']))) Applications::log($r, 'First sign-in as a collaborator', null, null, $a['code'], true, 'website');
    }

    // ----------------------------------------------------------- creation --
    private static function next(string $kind): string
    {
        $p = self::PREFIX[$kind];
        $n = 1 + (int) Db::value('SELECT COALESCE(MAX(CAST(SUBSTRING(code, ?) AS UNSIGNED)), 0) FROM collab_accounts WHERE code REGEXP ?', [strlen($p) + 1, "^$p" . '[0-9]+$']);
        return $p . str_pad((string) $n, 4, '0', STR_PAD_LEFT);
    }

    /** The one place that makes these rows. $old: somebody who already worked here; no email, no onboarding. */
    public static function open(string $uid, string $kind, string $name, ?string $request, ?string $code, ?string $by, bool $old = false): array
    {
        $had = self::row($uid, $kind);
        for ($i = 0; ; $i++) {
            $c = $code ?? $had['code'] ?? self::next($kind);
            try {
                if ($had) Db::run("UPDATE collab_accounts SET code = ?, name = ?, status = 'active', status_note = NULL, request_id = COALESCE(?, request_id), created_by = COALESCE(?, created_by) WHERE id = ?", [$c, $name, $request, $by, $had['id']]);
                else Db::run('INSERT INTO collab_accounts (id, user_id, request_id, kind, code, name, created_by, first_in_at, onboarded_at) VALUES (?, ?, ?, ?, ?, ?, ?, ' . ($old ? 'UTC_TIMESTAMP(6), UTC_TIMESTAMP(6)' : 'NULL, NULL') . ')', [Db::uuid(), $uid, $request, $kind, $c, mb_substr($name, 0, 200), $by]);
                break;
            } catch (HttpError $e) {   // two at the same moment: the next number
                if ($x = self::row($uid, $kind)) if (!$had) return $x;
                if ($code !== null || $i > 4) self::bad('This ID is already in use. Choose another one.', 409);
            }
        }
        return self::row($uid, $kind) ?? self::bad('The account could not be created', 500);
    }

    private static function pending(string $id): array
    {
        $r = Applications::row($id);
        if ($r['stage'] !== 'account_pending') self::bad(in_array($r['stage'], ['account_created', 'onboarded'], true) ? 'The account was already created' : 'The final approval comes first', 409);
        return $r;
    }

    private static function prepare(string $id): array
    {
        $r = self::pending($id);
        $p = Db::one('SELECT email, role, staff_type, permissions FROM profiles WHERE id = ?', [$r['user_id']]) ?? self::bad('The account of the applicant was deleted', 404);
        $have = self::row($r['user_id'], $r['kind']);
        return ['name' => Applications::person($r), 'email' => $p['email'], 'kind' => $r['kind'], 'role' => self::NAMES[$r['kind']], 'code' => $have['code'] ?? self::next($r['kind']), 'prefix' => self::PREFIX[$r['kind']], 'hours' => self::HOURS,
            'catalog' => $r['kind'] === 'artist' ? Staff::catalog() : [], 'permissions' => $p['role'] !== 'customer' && $p['permissions'] ? Access::parse((string) $p['permissions']) : ['content.create', 'content.edit_own']];
    }

    private static function create(string $id, array $b): array
    {
        $r = self::pending($id);
        $kind = $r['kind'];
        $uid = (string) $r['user_id'];
        $name = Interviews::text($b['name'] ?? null, 200);
        if ($name === '') self::bad('Confirm the full name');
        $p = Db::find('profiles', 'id', $uid) ?? self::bad('The account of the applicant was deleted', 404);
        if (strtolower(Interviews::text($b['email'] ?? null, 255)) !== strtolower((string) $p['email'])) self::bad('Confirm the email address of the applicant’s account: ' . $p['email']);
        $code = strtoupper(Interviews::text($b['code'] ?? null, 30));
        if (!preg_match('/^' . self::PREFIX[$kind] . '[A-Z0-9][A-Z0-9-]{1,15}$/', $code)) self::bad('The ID starts with ' . self::PREFIX[$kind] . ' followed by 2 to 16 letters or digits');
        if (Db::value('SELECT 1 FROM collab_accounts WHERE code = ? AND user_id <> ?', [$code, $uid])) self::bad('This ID is already in use. Choose another one.', 409);
        if ($p['role'] === 'admin') self::bad('This is an administrator account');
        $perms = $kind === 'artist' ? Access::clean($b['permissions'] ?? []) : [];
        $token = Auth::randomToken();
        $a = Db::tx(function () use ($r, $kind, $uid, $name, $code, $p, $perms, $token) {
            $a = self::open($uid, $kind, $name, $r['id'], $code, Ctx::uid());
            Db::run('UPDATE collab_accounts SET setup_hash = ?, setup_until = UTC_TIMESTAMP(6) + INTERVAL ' . self::HOURS . ' HOUR, setup_used_at = NULL WHERE id = ?', [hash('sha256', $token), $a['id']]);
            if ($kind === 'artist') {
                // The same account, the same id and history: only its role changes.
                Ctx::asService(fn() => Store::update('profiles', $uid, ['role' => 'staff', 'staff_type' => 'collaborator', 'permissions' => implode(',', $perms), 'designation' => $p['designation'] ?: 'Artist collaborator', 'is_active' => 1]));
                Db::run("UPDATE student_profiles SET kind = 'artist' WHERE user_id = ?", [$uid]);
                Db::run("UPDATE collab_accounts SET status = 'closed', status_note = 'Became an artist collaborator' WHERE user_id = ? AND kind = 'student'", [$uid]);
            } elseif ($p['role'] !== 'customer') self::bad('This person already has a CRDC team account', 409);
            Db::run('DELETE FROM auth_sessions WHERE user_id = ?', [$uid]);   // signs in again, through the new window
            Applications::move(Applications::row($r['id']), 'account_created', self::NAMES[$kind] . ' account created and activated', null, true, [], '', $code);
            return self::row($uid, $kind);
        });
        foreach (['gallery', 'editor'] as $k) $g[$k] = ($b[$k] ?? true) !== false;
        if (!$g['gallery'] || !$g['editor']) MyGallery::choose($uid, $g['gallery'], $g['editor']);
        if ($kind === 'artist') Activity::log(['action' => 'staff.role_changed', 'section' => 'staff', 'entity' => 'profile', 'entity_id' => $uid, 'detail' => ['from' => $p['role'], 'to' => 'collaborator', 'permissions' => implode(',', $perms), 'request' => $r['code']]]);
        Applications::audit($r, 'account_created', ['account' => $code, 'user' => $p['email']]);
        $sent = self::welcome($a, (string) $p['email'], $token);
        return Applications::get($r['id']) + ['email_sent' => $sent];
    }

    /** The onboarding email. Whether the mail server took it is kept and shown to the administrator. */
    private static function welcome(array $a, string $email, string $token): bool
    {
        $k = self::NAMES[$a['kind']];
        $e = Mail::esc(...);
        Hooks::notify($a['user_id'], 'Your ' . $k . ' account is ready', 'Your User ID is ' . $a['code'] . '. Your dashboard and MY STUDIO are open.', self::HOME);
        Mail::about('collab.welcome', 'collab_accounts', $a['id']);
        $ok = Mail::send($email, 'Welcome to CRDC: your ' . $k . ' account', '<p>Dear ' . $e($a['name']) . ',</p>'
            . '<p>Congratulations. Chitrankan Research &amp; Development Centre has accepted your ' . ($a['kind'] === 'student' ? 'Student' : 'Artist') . ' Collaboration and created your account.</p>'
            . Mail::rows([['Category', $a['kind'] === 'student' ? 'Student Collaboration' : 'Artist Collaboration'], ['User ID', $a['code']], ['Registered email address', $email]])
            . '<p><strong>1. Choose your password.</strong> The link works once, for ' . self::HOURS . ' hours. CRDC never sends passwords by email.</p>'
            . Mail::button(Mail::siteUrl('collaborator/setup.html') . '#t=' . $token, 'Choose my password')
            . '<p><strong>2. Sign in</strong> with your User ID or your email address on the ' . $e($k) . ' sign-in page: <a href="' . $e(Mail::siteUrl(self::LOGIN[$a['kind']])) . '">' . $e(Mail::siteUrl(self::LOGIN[$a['kind']])) . '</a>.'
            . ($a['kind'] === 'artist' ? ' We also email you a 6-digit code each time.' : '') . '</p>'
            . '<p><strong>3. Open MY STUDIO</strong> on your dashboard. There you prepare posts about your work, save them as private drafts, look at the preview and submit them. The administrator approves every post before it appears on the website.</p>'
            . '<p><strong>Basic guidelines.</strong> Show only your own work and name everybody who made it with you. Do not share what you see of others. The full guidelines are on your dashboard.</p>'
            . '<p>If the link has expired, use “Forgot password?” on the sign-in page or write to CRDC.</p>');
        Db::run('UPDATE collab_accounts SET welcome_ok = ?, welcome_at = UTC_TIMESTAMP(6) WHERE id = ?', [$ok ? 1 : 0, $a['id']]);
        if ($a['request_id'] && ($r = Db::find('collaboration_requests', 'id', $a['request_id']))) Applications::log($r, $ok ? 'Welcome email sent' : 'Welcome email could not be sent', null, null, $a['code'], $ok, 'website');
        return $ok;
    }

    private static function account(string $id): array
    {
        return (Db::isUuid($id) ? Db::find('collab_accounts', 'id', $id) : null) ?? self::bad('Account not found', 404);
    }

    private static function resend(string $id): array
    {
        $a = self::account($id);
        if ($a['status'] !== 'active') self::bad('This account is not active', 409);
        $token = Auth::randomToken();
        Db::run('UPDATE collab_accounts SET setup_hash = ?, setup_until = UTC_TIMESTAMP(6) + INTERVAL ' . self::HOURS . ' HOUR, setup_used_at = NULL WHERE id = ?', [hash('sha256', $token), $id]);   // the earlier link stops working
        $ok = self::welcome($a, (string) Db::value('SELECT email FROM users WHERE id = ?', [$a['user_id']]), $token);
        Activity::log(['action' => 'collab.welcome_again', 'section' => 'collaborators', 'entity' => 'collab_accounts', 'entity_id' => $id, 'detail' => ['reference' => $a['code']]]);
        return ['email_sent' => $ok];
    }

    /** The password link. It proves the address, sets the password once and ends every earlier session; it signs nobody in. */
    private static function setup(array $cfg, array $b, bool $check): array
    {
        $bucket = 'collab-setup:ip:' . (Http::clientIp() ?? '-');
        Auth::throttlePublic($bucket, 20, 900);
        $t = is_string($b['token'] ?? null) ? $b['token'] : '';
        $a = $t !== '' ? Db::one("SELECT * FROM collab_accounts WHERE setup_hash = ? AND setup_used_at IS NULL AND setup_until > UTC_TIMESTAMP(6) AND status = 'active'", [hash('sha256', $t)]) : null;
        if (!$a || !Auth::isActiveAccount($a['user_id'])) {
            Auth::attemptPublic($bucket, false);
            throw new HttpError(400, 'This link has expired or was already used. Use “Forgot password?” on your sign-in page, or ask CRDC for a new link.', 'link_expired');
        }
        $out = ['kind' => $a['kind'], 'name' => $a['name'], 'code' => $a['code'], 'login' => self::LOGIN[$a['kind']]];
        if ($check) return $out;
        $new = (string) ($b['password'] ?? '');
        Auth::checkPassword($cfg, $new, true);
        if (Db::run('UPDATE collab_accounts SET setup_used_at = UTC_TIMESTAMP(6) WHERE id = ? AND setup_used_at IS NULL', [$a['id']])->rowCount() !== 1) self::bad('This link was already used');
        Db::run('UPDATE users SET password_hash = ?, email_confirmed_at = COALESCE(email_confirmed_at, UTC_TIMESTAMP(6)) WHERE id = ?', [password_hash($new, PASSWORD_BCRYPT, ['cost' => 10]), $a['user_id']]);
        Db::run('DELETE FROM auth_sessions WHERE user_id = ?', [$a['user_id']]);
        StaffPasswords::forget($a['user_id']);
        Security::event('password.changed', 'ok', ['note' => 'onboarding link'], $a['user_id']);
        return $out + ['ok' => true];
    }

    // ------------------------------------------------------ administrator --
    private static function list(array $b): array
    {
        $kind = isset(self::NAMES[$b['kind'] ?? '']) ? $b['kind'] : null;
        $q = '%' . addcslashes(Interviews::text($b['q'] ?? null, 100), '%_\\') . '%';
        // Artist collaborators the administrator added directly get their ID the first time they are listed.
        foreach (Db::all("SELECT p.id FROM profiles p LEFT JOIN collab_accounts c ON c.user_id = p.id AND c.kind = 'artist' AND c.status <> 'closed' WHERE p.role NOT IN ('customer', 'admin') AND p.staff_type = 'collaborator' AND p.deleted_at IS NULL AND c.id IS NULL") as $p) self::of($p['id']);
        $rows = Db::all("SELECT c.*, p.email, p.is_active, r.code AS application, u.last_sign_in_at, (SELECT COUNT(*) FROM student_posts s WHERE s.student_id = c.user_id AND s.status = 'published') AS published,
                (SELECT COUNT(*) FROM student_posts s WHERE s.student_id = c.user_id AND s.status = 'submitted') AS waiting FROM collab_accounts c JOIN profiles p ON p.id = c.user_id JOIN users u ON u.id = c.user_id LEFT JOIN collaboration_requests r ON r.id = c.request_id
            WHERE c.status <> 'closed' AND p.role = IF(c.kind = 'student', 'customer', p.role) AND (c.kind = 'student' OR (p.role NOT IN ('customer', 'admin') AND p.staff_type = 'collaborator')) AND (? IS NULL OR c.kind = ?) AND (c.name LIKE ? OR c.code LIKE ? OR p.email LIKE ?) ORDER BY c.created_at DESC LIMIT 500", [$kind, $kind, $q, $q, $q]);
        $t = fn($v) => $v ? Db::isoOut((string) $v) : null;
        return ['accounts' => array_map(fn($a) => ['id' => $a['id'], 'user' => $a['user_id'], 'kind' => $a['kind'], 'code' => $a['code'], 'name' => $a['name'], 'email' => $a['email'], 'status' => (string) $a['is_active'] === '0' ? 'suspended' : $a['status'], 'note' => $a['status_note'], 'request' => $a['request_id'], 'application' => $a['application'],
            'created_at' => $t($a['created_at']), 'welcome_ok' => $a['welcome_ok'] === null ? null : (bool) $a['welcome_ok'], 'welcome_at' => $t($a['welcome_at']), 'password_set' => $a['setup_used_at'] !== null, 'first_in_at' => $t($a['first_in_at']), 'onboarded_at' => $t($a['onboarded_at']), 'last_in' => $t($a['last_sign_in_at']), 'published' => (int) $a['published'], 'waiting' => (int) $a['waiting']], $rows)];
    }

    /** Suspend an account, or open it again. Nothing is deleted; the application keeps its history. */
    private static function hold(string $id, bool $on, string $note): array
    {
        $a = self::account($id);
        if ($a['status'] === 'closed') self::bad('This account is closed', 409);
        if ($on && $note === '') self::bad('Write the reason');
        Db::tx(function () use ($a, $on, $note) {
            Db::run('UPDATE collab_accounts SET status = ?, status_note = ? WHERE id = ?', [$on ? 'suspended' : 'active', $note ?: null, $a['id']]);
            if ($a['kind'] === 'artist') Ctx::asService(fn() => Store::update('profiles', $a['user_id'], ['is_active' => $on ? 0 : 1]));
            Students::hold($a['user_id'], $on, $note);
            Db::run('DELETE FROM auth_sessions WHERE user_id = ?', [$a['user_id']]);
            if ($a['request_id'] && ($r = Db::find('collaboration_requests', 'id', $a['request_id']))) Applications::log($r, $on ? 'Collaborator account suspended' : 'Collaborator account active again', null, $note, $a['code']);
        });
        Activity::log(['action' => $on ? 'collab.suspended' : 'collab.active_again', 'section' => 'collaborators', 'entity' => 'collab_accounts', 'entity_id' => $id, 'detail' => ['reference' => $a['code'], 'reason' => $note]]);
        Notify::user($a['user_id'], 'collab.account', $on ? 'Your collaborator account is suspended' : 'Your collaborator account is active again', $note !== '' ? $note : ($on ? null : 'You can sign in again.'), $on ? null : self::HOME);
        return ['ok' => true];
    }

    // ------------------------------------------------------- collaborator --
    private static function me(): array
    {
        $a = self::of(Ctx::uid()) ?? self::bad('This page is for CRDC collaborators', 403);
        if ($a['status'] !== 'active') self::bad('Your collaborator account is suspended. Please write to CRDC.', 403);
        $uid = (string) Ctx::uid();
        $r = Db::one("SELECT * FROM collaboration_requests WHERE user_id = ? AND kind = ? AND status = 'approved' ORDER BY decided_at DESC LIMIT 1", [$uid, $a['kind']]);
        return ['account' => $a, 'email' => Ctx::requireUser()['email'], 'guidelines' => Interviews::settings()['guidelines'], 'application' => $r ? ['code' => $r['code'], 'history' => array_map(fn($h) => ['at' => Db::isoOut((string) $h['at']), 'event' => $h['event'], 'note' => $h['note'], 'ref' => $h['ref']], Db::all('SELECT * FROM collab_history WHERE request_id = ? AND shown = 1 ORDER BY id', [$r['id']]))] : null,
            'gallery' => MyGallery::access()['gallery'], 'jobs' => Jobs::takesPart() ? Jobs::waiting($uid) : null, 'messages' => TeamChat::takesPart() ? TeamChat::unread($uid) : null, 'interviews' => Interviews::any() ? Interviews::waiting() : null, 'staff' => Ctx::isStaff()];
    }

    /** "I have read the guidelines": the last step of the onboarding. */
    private static function accept(): array
    {
        $a = self::of(Ctx::uid()) ?? self::bad('This page is for CRDC collaborators', 403);
        if (Db::run('UPDATE collab_accounts SET onboarded_at = UTC_TIMESTAMP(6) WHERE id = ? AND onboarded_at IS NULL', [$a['id']])->rowCount()) {
            $r = Db::one("SELECT r.* FROM collaboration_requests r JOIN collab_accounts c ON c.request_id = r.id WHERE c.id = ? AND r.stage = 'account_created'", [$a['id']]);
            if ($r) Applications::move($r, 'onboarded', 'Onboarding completed', 'The guidelines were read and accepted.', true, [], '', $a['code']);
            foreach (Interviews::admins() as $x) Ctx::asService(fn() => Hooks::notify($x, 'Onboarding completed: ' . $a['name'], $a['kind_label'] . ', ' . $a['code'], $r ? 'admin/collab-requests.html#' . $r['id'] : null));
        }
        return self::me();
    }
}
