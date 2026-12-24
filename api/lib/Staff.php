<?php
// FILE #1028 · API: employees and collaborators (administrator only), own password, own access · see docs/FILE-MAP.md
declare(strict_types=1);

namespace Crdc;

/**
 * functions/v1/staff-manage   administrator only: list, create, update, deactivate / reactivate, remove access
 * functions/v1/my-access      anyone signed in: what they may do (the admin sidebar is built from this)
 * functions/v1/change-password  anyone signed in: change their OWN password (current password required).
 *                               Staff and collaborators: the new one works after the administrator approves it.
 *
 * Passwords are hashed with password_hash() (bcrypt) and never emailed. The one password the administrator can look
 * up is the one they gave themselves (StaffPasswords.php).
 */
final class Staff
{
    /** Account types the Super Administrator gives staff (master plan section 12). What each may do still comes from their permissions. */
    public const TYPES = ['administrator', 'employee', 'staff', 'assistant', 'collaborator', 'teacher'];

    private static function adminOnly(): array
    {
        $u = Ctx::requireUser();
        if (!Ctx::isAdmin()) throw new HttpError(403, 'Only the administrator can manage roles and permissions', '42501');
        return $u;
    }

    private static function text(mixed $v, int $max): ?string
    {
        if ($v === null || !is_scalar($v)) return null;
        $s = mb_substr(trim((string) $v), 0, $max);
        return $s === '' ? null : $s;
    }

    // ------------------------------------------------------------ router --
    public static function manage(array $cfg): never
    {
        $me = self::adminOnly();
        $b = Http::json();
        match ((string) ($b['action'] ?? '')) {
            'catalog' => Http::send(self::catalog()),
            'list' => Http::send(self::people()),
            'directory' => Http::send(self::directory()),
            'history' => Http::send(self::history((string) ($b['user_id'] ?? ''))),
            'create' => self::create($cfg, $me, $b),
            'update' => self::update($me, $b),
            'set_active' => self::setActive($me, $b),
            'password_show' => self::showPassword($cfg, $me, $b),
            'password_set' => self::setPassword($cfg, $me, $b),
            'password_decide' => self::decidePassword($me, $b),
            'remove' => self::remove($me, $b),
            default => throw new HttpError(400, 'Unknown action'),
        };
    }

    /** The categories and actions, as the admin screens show them. */
    public static function catalog(): array
    {
        $out = [];
        foreach (Access::CATALOG as $key => [$label, $about, $actions, $group]) {
            $out[] = ['key' => $key, 'label' => $label, 'about' => $about, 'group' => $group, 'setting' => Access::WEB_KEYS[$key] ?? null,
                'actions' => array_map(fn($a, $l) => ['key' => "$key.$a", 'label' => $l, 'level' => Access::level("$key.$a")], array_keys($actions), $actions)];
        }
        return $out;
    }

    /** Everyone who is not a customer, with their permissions. */
    private static function people(): array
    {
        $rows = Db::all("SELECT p.id, p.email, p.full_name, p.role, p.permissions, p.designation, p.staff_type, p.is_active,
                p.created_at, u.last_sign_in_at FROM profiles p JOIN users u ON u.id = p.id WHERE p.role <> 'customer' ORDER BY p.role = 'admin' DESC, p.full_name, p.email");
        $pw = StaffPasswords::states();
        return array_map(fn($r) => self::person($r, $pw), $rows);
    }

    /**
     * The staff directory: real counts from the accounts and role assignments, nothing typed in.
     * Consultants are counted from Consultants; students from student profiles (MY STUDIO).
     */
    private static function directory(): array
    {
        $people = self::people();
        $by = fn(string $t) => count(array_filter($people, fn($p) => !$p['is_admin'] && $p['staff_type'] === $t));
        $counts = [
            'total' => count($people),
            'active' => count(array_filter($people, fn($p) => $p['is_active'])),
            'administrators' => count(array_filter($people, fn($p) => $p['is_admin'] || $p['staff_type'] === 'administrator')),
            'employees' => $by('employee'), 'staff' => $by('staff'), 'assistants' => $by('assistant'),
            'teachers' => $by('teacher'), 'collaborators' => $by('collaborator'),
            'consultants' => (int) Db::value('SELECT COUNT(*) FROM consultants WHERE is_active = 1'),
            'students' => (int) Db::value('SELECT COUNT(*) FROM student_profiles'),
        ];
        $teach = [];
        foreach (Db::all('SELECT user_id, name FROM consultants WHERE user_id IS NOT NULL') as $c) $teach[$c['user_id']] = $c['name'];
        foreach ($people as &$p) {
            $p['consultant'] = $teach[$p['id']] ?? null;
            $p['categories'] = [];
            foreach (Access::CATALOG as $key => [$label, , $actions]) {
                $mine = array_values(array_filter($p['permissions'], fn($t) => str_starts_with($t, $key . '.')));
                if ($mine) $p['categories'][] = ['key' => $key, 'label' => $label, 'count' => count($mine), 'of' => count($actions), 'actions' => $mine];
            }
        }
        unset($p);
        return ['counts' => $counts, 'people' => $people];
    }

    /** Who changed this person's account and permissions, and when (from the activity log). */
    private static function history(string $id): array
    {
        if (!Db::isUuid($id)) throw new HttpError(404, 'Person not found');
        $rows = Db::all("SELECT action, actor_name, actor_email, detail, created_at FROM audit_log WHERE entity_id = ? AND (action LIKE 'staff.%' OR action LIKE 'collab.%') ORDER BY id DESC LIMIT 200", [$id]);
        return ['history' => array_map(fn($r) => ['action' => $r['action'], 'by' => $r['actor_name'] ?: $r['actor_email'], 'at' => Db::isoOut((string) $r['created_at']),
            'detail' => is_array($r['detail']) ? $r['detail'] : (json_decode((string) $r['detail'], true) ?: null)], $rows)];
    }

    private static function person(array $r, array $passwords): array
    {
        $admin = $r['role'] === 'admin';
        return [
            'id' => $r['id'], 'email' => $r['email'], 'full_name' => $r['full_name'], 'role' => $r['role'],
            'designation' => $r['designation'], 'staff_type' => $r['staff_type'] ?: ($admin ? null : 'employee'),
            'is_active' => (string) $r['is_active'] !== '0', 'is_admin' => $admin,
            'permissions' => $admin ? Access::all() : ($r['permissions'] !== null ? Access::parse((string) $r['permissions']) : Access::roleDefaults((string) $r['role'])),
            'last_sign_in_at' => $r['last_sign_in_at'] ? Db::isoOut((string) $r['last_sign_in_at']) : null,
            'created_at' => Db::isoOut((string) $r['created_at']),
            // given: still the password the administrator gave. Otherwise it is the person's own, which nobody can see.
            'password' => $admin ? null : ($passwords[$r['id']] ?? ['given' => false, 'given_at' => null, 'pending' => null]),
        ];
    }

    private static function target(array $b): array
    {
        $id = (string) ($b['user_id'] ?? '');
        $p = Db::isUuid($id) ? Db::find('profiles', 'id', $id) : null;
        if (!$p || $p['role'] === 'customer') throw new HttpError(404, 'Person not found');
        if ($p['role'] === 'admin') throw new HttpError(400, 'The administrator always has full access and cannot be changed here');
        return $p;
    }

    private static function one(string $id): array
    {
        $r = Db::one('SELECT p.*, u.last_sign_in_at FROM profiles p JOIN users u ON u.id = p.id WHERE p.id = ?', [$id]);
        return self::person($r, StaffPasswords::states());
    }

    // ------------------------------------------------------------ create --
    private static function create(array $cfg, array $me, array $b): never
    {
        $email = strtolower(trim((string) ($b['email'] ?? '')));
        if (!filter_var($email, FILTER_VALIDATE_EMAIL) || strlen($email) > 255) throw new HttpError(400, 'Please enter a valid email address');
        $name = self::text($b['full_name'] ?? null, 200);
        if ($name === null) throw new HttpError(400, 'Please enter their full name');
        $designation = self::text($b['designation'] ?? null, 120);
        $type = in_array($b['staff_type'] ?? null, self::TYPES, true) ? $b['staff_type'] : throw new HttpError(400, 'Choose the account type');
        $perms = Access::clean($b['permissions'] ?? []);
        $password = isset($b['password']) && $b['password'] !== '' ? (string) $b['password'] : null;
        if ($password !== null) {
            if (($b['password_confirm'] ?? null) !== null && (string) $b['password_confirm'] !== $password) throw new HttpError(400, 'The two passwords do not match');
            Auth::checkPassword($cfg, $password, true);
        }

        $u = Db::one('SELECT * FROM users WHERE email = ?', [$email]);
        $created = false;
        if ($u) {
            $p = Db::find('profiles', 'id', $u['id']);
            if ($p && $p['role'] === 'admin') throw new HttpError(400, 'This email belongs to the administrator');
            if ($p && $p['role'] !== 'customer') throw new HttpError(400, 'This person is already on the team. Use Edit permissions instead.');
            // An existing CRDC account keeps its own password, so nobody's password is replaced by accident.
            if ($password !== null && $u['password_hash']) throw new HttpError(400, 'This email already has a CRDC account with its own password. Leave the password empty to give them access. You can give them a new password afterwards.');
            if ($password === null && !$u['password_hash']) throw new HttpError(400, 'This email has a CRDC account without a password. Please set the password you will give them (at least 10 characters)');
        } else {
            if ($password === null) throw new HttpError(400, 'Please set the password you will give them (at least 10 characters)');
            $id = Db::uuid();
            Db::tx(function () use ($id, $email, $name, $password) {
                Db::run('INSERT INTO users (id, email, password_hash, user_metadata, email_confirmed_at) VALUES (?, ?, ?, ?, UTC_TIMESTAMP(6))',
                    [$id, $email, password_hash($password, PASSWORD_BCRYPT, ['cost' => 10]), json_encode(['full_name' => $name], JSON_UNESCAPED_UNICODE)]);
                Db::run('INSERT INTO profiles (id, email, full_name, address) VALUES (?, ?, ?, ?)', [$id, $email, $name, '{}']);
            });
            $u = Db::find('users', 'id', $id);
            $created = true;
        }
        Db::run("UPDATE profiles SET role = 'staff', permissions = ?, designation = ?, staff_type = ?, full_name = COALESCE(?, full_name), is_active = 1, password_change_required = 0 WHERE id = ?",
            [implode(',', $perms), $designation, $type, $name, $u['id']]);
        if ($password !== null) {
            StaffPasswords::give($cfg, $u['id'], $password, $me['id']);
            Db::run('UPDATE users SET email_confirmed_at = COALESCE(email_confirmed_at, UTC_TIMESTAMP(6)) WHERE id = ?', [$u['id']]);
        } else {
            StaffPasswords::forget($u['id']);   // their own password
        }
        Payments::audit($me['id'], 'staff.create', 'profile', $u['id'], ['email' => $email, 'type' => $type, 'permissions' => $perms, 'new_account' => $created]);
        self::welcome($u['id'], $email, $name, $type, $password !== null);
        Http::send(['person' => self::one($u['id']), 'created' => $created]);
    }

    /** Email the new person where to sign in. The password itself is never emailed: the administrator gives it to them in person or with their offer letter. */
    private static function welcome(string $userId, string $email, string $name, string $type, bool $given): void
    {
        $role = $type === 'collaborator' ? 'a collaborator' : 'an employee';
        Mail::about('staff.account');
        Mail::send($email, 'Your CRDC administration account', '<p>Dear ' . Mail::esc($name) . ',</p><p>The CRDC administrator has added you as ' . $role
            . '. Sign in with this email address (' . Mail::esc($email) . ')'
            . ($given ? ' and the password the administrator gives you in person or with your offer letter. We never send passwords by email.' : ' and your existing CRDC password.')
            . '</p>' . Mail::button(Mail::siteUrl(StaffPasswords::loginPage($userId)), 'Open my sign-in page')
            . '<p>Each sign-in also asks for a code we email you. You can choose another password in My account or with “Forgot password?” on your sign-in page; it works after the administrator approves it.</p>');
    }

    // ------------------------------------------------------------ update --
    private static function update(array $me, array $b): never
    {
        $p = self::target($b);
        $set = [];
        if (array_key_exists('full_name', $b)) $set['full_name'] = self::text($b['full_name'], 200) ?? throw new HttpError(400, 'Name cannot be empty');
        if (array_key_exists('designation', $b)) $set['designation'] = self::text($b['designation'], 120);
        if (array_key_exists('staff_type', $b)) $set['staff_type'] = in_array($b['staff_type'], self::TYPES, true) ? $b['staff_type'] : throw new HttpError(400, 'Choose the account type');
        $before = $p['permissions'] !== null ? Access::parse((string) $p['permissions']) : Access::roleDefaults((string) $p['role']);
        if (array_key_exists('permissions', $b)) {
            $set['permissions'] = implode(',', Access::clean($b['permissions']));
        } elseif (isset($b['category'])) {
            // Save one category's page: replace that category's actions, keep the rest.
            $cat = (string) $b['category'];
            if (!isset(Access::CATALOG[$cat])) throw new HttpError(400, 'Unknown category');
            $keep = array_filter($before, fn($t) => !str_starts_with($t, $cat . '.'));
            $mine = array_filter(Access::clean($b['actions'] ?? []), fn($t) => str_starts_with($t, $cat . '.'));
            $set['permissions'] = implode(',', Access::clean(array_merge($keep, $mine)));
        }
        if (!$set) throw new HttpError(400, 'Nothing to change');
        Ctx::asService(fn() => Store::update('profiles', $p['id'], $set));
        $after = isset($set['permissions']) ? Access::parse($set['permissions']) : $before;
        Payments::audit($me['id'], 'staff.update', 'profile', $p['id'], array_filter([
            'granted' => array_values(array_diff($after, $before)), 'revoked' => array_values(array_diff($before, $after)),
            'details' => array_values(array_diff(array_keys($set), ['permissions'])),
        ]));
        Http::send(['person' => self::one($p['id'])]);
    }

    private static function setActive(array $me, array $b): never
    {
        $p = self::target($b);
        $on = filter_var($b['active'] ?? false, FILTER_VALIDATE_BOOLEAN);
        Ctx::asService(fn() => Store::update('profiles', $p['id'], ['is_active' => $on]));   // deactivating also signs them out everywhere (Hooks)
        Payments::audit($me['id'], $on ? 'staff.reactivate' : 'staff.deactivate', 'profile', $p['id']);
        Http::send(['person' => self::one($p['id'])]);
    }

    /** Take away all administration access: they keep a normal customer account. */
    private static function remove(array $me, array $b): never
    {
        $p = self::target($b);
        Ctx::asService(fn() => Store::update('profiles', $p['id'], ['role' => 'customer', 'permissions' => null, 'is_active' => true, 'password_change_required' => false]));
        Db::run('DELETE FROM auth_sessions WHERE user_id = ?', [$p['id']]);
        Db::run('DELETE FROM passkeys WHERE user_id = ?', [$p['id']]);
        StaffPasswords::forget($p['id']);
        Payments::audit($me['id'], 'staff.remove', 'profile', $p['id']);
        Http::send(['ok' => true]);
    }

    // --------------------------------------------------------- passwords --
    /** The password the administrator gave this person. Each look is recorded; a password the person chose cannot be shown. */
    private static function showPassword(array $cfg, array $me, array $b): never
    {
        $p = self::target($b);
        $given = StaffPasswords::given($cfg, $p['id']);
        if ($given === null) throw new HttpError(409, 'This password is locked: the person chose it, or it was set before CRDC kept given passwords. You can give them a new one.');
        Payments::audit($me['id'], 'staff.password_seen', 'profile', $p['id']);
        Http::send(['password' => $given]);
    }

    private static function setPassword(array $cfg, array $me, array $b): never
    {
        $p = self::target($b);
        StaffPasswords::give($cfg, $p['id'], (string) ($b['password'] ?? ''), $me['id']);
        Payments::audit($me['id'], 'staff.password_given', 'profile', $p['id']);
        Notify::user($p['id'], 'staff.password_given', 'You have a new CRDC password',
            'The CRDC administrator has set a new password for your account and will give it to you in person. The earlier one no longer works.', StaffPasswords::loginPage($p['id']));
        Http::send(['person' => self::one($p['id'])]);
    }

    private static function decidePassword(array $me, array $b): never
    {
        $p = self::target($b);
        $yes = filter_var($b['approve'] ?? false, FILTER_VALIDATE_BOOLEAN);
        StaffPasswords::decide($p['id'], (string) ($b['request_id'] ?? ''), $yes);
        Payments::audit($me['id'], $yes ? 'staff.password_approved' : 'staff.password_declined', 'profile', $p['id']);
        Http::send(['person' => self::one($p['id'])]);
    }

    // --------------------------------------------------------- own access --
    /** What the signed-in person may do. Built by the server, so the sidebar can never show more than the server allows. */
    public static function myAccess(): never
    {
        $u = Ctx::requireUser();
        $p = Db::find('profiles', 'id', $u['id']);
        Http::send([
            'is_staff' => Ctx::isStaff(), 'is_admin' => Ctx::isAdmin(), 'role' => $p['role'] ?? 'customer',
            'staff_type' => $p['staff_type'] ?? null, 'designation' => $p['designation'] ?? null,
            'is_teacher' => Completion::isTeacher($u['id']),   // linked to a consultant: sees My classes
            'password' => Ctx::isStaff() && !Ctx::isAdmin() ? StaffPasswords::mine($u['id']) : null,
            'password_requests' => Ctx::isAdmin() ? StaffPasswords::waiting() : 0,
            'jobs' => Ctx::isStaff() ? Jobs::waiting($u['id']) : 0,
            'collab_requests' => Applications::waiting(),
            'interviews' => Interviews::any() ? Interviews::waiting() : null,   // null: takes no part in interviews
            'collab' => Collab::of($u['id']),   // artist collaborators: their collaborator ID
            'messages' => TeamChat::takesPart() ? TeamChat::unread($u['id']) : 0,
            'my_gallery' => MyGallery::access(),   // artist collaborators: their own pictures and the image editor
            'permissions' => Ctx::perms(),
            'catalog' => Ctx::isStaff() ? self::catalog() : [],
        ]);
    }

    /** Change your own password. Only ever the caller's own account; the current password is required. */
    public static function changePassword(array $cfg): never
    {
        $u = Ctx::requireUser();
        $b = Http::json();
        $approval = Ctx::isStaff() && !Ctx::isAdmin();
        if ($approval && ($b['action'] ?? null) === 'withdraw') {
            if (StaffPasswords::withdraw($u['id'])) Payments::audit($u['id'], 'password.withdrawn', 'user', $u['id']);
            Http::send(['ok' => true]);
        }
        $ip = 'pwchange:' . $u['id'];
        Auth::throttlePublic($ip, 10, 900);
        $current = (string) ($b['current_password'] ?? '');
        $new = (string) ($b['new_password'] ?? '');
        $row = Db::find('users', 'id', $u['id']);
        $ok = $row['password_hash'] && password_verify($current, (string) $row['password_hash']);
        Auth::attemptPublic($ip, $ok);
        if (!$ok) throw new HttpError(400, 'Your current password is not correct');
        if ($new === $current) throw new HttpError(400, 'Choose a new password that is different from the current one');
        Auth::checkPassword($cfg, $new, Ctx::isStaff());
        if ($approval) {
            StaffPasswords::request($u['id'], $new, 'change');
            Http::send(['ok' => true, 'pending' => true]);
        }
        Db::run('UPDATE users SET password_hash = ? WHERE id = ?', [password_hash($new, PASSWORD_BCRYPT, ['cost' => 10]), $u['id']]);
        StaffPasswords::forget($u['id']);
        Db::run('DELETE FROM auth_sessions WHERE user_id = ? AND id <> ?', [$u['id'], Ctx::$sessionId]);   // other browsers are signed out
        Payments::audit($u['id'], 'password.change', 'user', $u['id']);
        Security::event('password.changed', 'ok', ['note' => 'other browsers signed out'], $u['id']);
        Http::send(['ok' => true]);
    }
}
