<?php
// FILE #1051 · API: registration details, claiming bookings after email verification, collaboration requests · see docs/FILE-MAP.md
declare(strict_types=1);

namespace Crdc;

/**
 * Customer accounts beyond signing in.
 *
 *  - Registration details (first, middle and surname, date of birth, phone, education, discipline)
 *    are checked here, for sign-up and for "complete your profile".
 *  - An email address counts as verified only after a code or a link sent to it was used
 *    (users.email_verified_at). Automatic confirmation does not count. Custom bookings, payment
 *    links and requests made by CRDC for that address are linked to the account only then.
 *  - Collaboration requests (functions/v1/collab-requests): a registered customer asks to become an
 *    Artist or a Student Collaborator. Staff with Collaboration Management review them; approving an
 *    artist (administrator only) changes the same account into a collaborator account.
 */
final class Accounts
{
    public const EDUCATION = ['School', 'Diploma or certificate', 'Undergraduate', 'Graduate', 'Postgraduate', 'Doctorate', 'Self-taught', 'Other'];
    private const NAME = '/^[\p{L}\p{M}][\p{L}\p{M} .\'\-]{0,79}$/u';

    private static function bad(string $msg, int $status = 400): never
    {
        throw new HttpError($status, $msg, 'P0001');
    }

    // ============================================================ details ==
    /**
     * Clean and check the registration details. $required: every field must be there (a middle name
     * may be left out only with no_middle_name). Returns the profile columns to store.
     */
    public static function details(array $d, bool $required): array
    {
        $out = [];
        $txt = fn(string $k, int $max) => isset($d[$k]) && is_scalar($d[$k]) ? mb_substr(trim(preg_replace('/\s+/u', ' ', (string) $d[$k])), 0, $max) : '';
        foreach (['first_name' => 'First name', 'middle_name' => 'Middle name', 'last_name' => 'Surname'] as $k => $label) {
            $v = $txt($k, 80);
            if ($v === '') {
                if ($k === 'middle_name' && !empty($d['no_middle_name'])) { $out[$k] = null; continue; }
                if ($required) self::bad($k === 'middle_name' ? 'Enter your middle name, or tick “I have no middle name”' : "Enter your $label");
                continue;
            }
            if (!preg_match(self::NAME, $v)) self::bad("$label may contain letters, spaces, full stops, apostrophes and hyphens only");
            $out[$k] = $v;
        }
        $b = $txt('birth_date', 10);
        if ($b !== '') {
            $t = \DateTimeImmutable::createFromFormat('!Y-m-d', $b);
            if (!$t || $t->format('Y-m-d') !== $b) self::bad('Enter your date of birth as a valid date');
            if ($t > new \DateTimeImmutable('today') || (int) $t->format('Y') < 1900) self::bad('Enter your real date of birth');
            $out['birth_date'] = $b;
        } elseif ($required) self::bad('Enter your date of birth');
        $p = $txt('phone', 40);
        if ($p !== '') {
            if (!preg_match('/^\+?[0-9][0-9 ()\-]{6,24}$/', $p) || strlen(preg_replace('/\D/', '', $p)) < 7) self::bad('Enter a valid contact number, with the country code');
            $out['phone'] = $p;
        } elseif ($required) self::bad('Enter your contact number');
        $e = $txt('education', 120);
        if ($e !== '') $out['education'] = $e; elseif ($required) self::bad('Choose your education');
        $f = $txt('discipline', 160);
        if ($f !== '') $out['discipline'] = $f; elseif ($required) self::bad('Enter your field of education or practice');
        if (isset($out['first_name']) || isset($out['last_name'])) {
            $out['full_name'] = trim(implode(' ', array_filter([$out['first_name'] ?? null, $out['middle_name'] ?? null, $out['last_name'] ?? null])));
        }
        return $out;
    }

    /** True when the account holds every registration detail. */
    public static function complete(array $p): bool
    {
        foreach (['first_name', 'last_name', 'birth_date', 'phone', 'education', 'discipline'] as $k) if (trim((string) ($p[$k] ?? '')) === '') return false;
        return true;
    }

    // ============================================================= verify ==
    /**
     * The person just proved they own the address (code or link). Record it and link what CRDC made
     * for that address before the account existed or was verified. Never throws.
     */
    public static function verified(string $uid): void
    {
        try {
            Db::run('UPDATE users SET email_verified_at = COALESCE(email_verified_at, UTC_TIMESTAMP(6)) WHERE id = ?', [$uid]);
            self::claim($uid);
        } catch (\Throwable $e) {
            error_log('[crdc] claim failed: ' . $e->getMessage());
        }
    }

    /** Link custom bookings, payment links and requests for the verified address to this customer. */
    public static function claim(string $uid): int
    {
        $u = Db::one("SELECT u.email, u.email_verified_at, p.role FROM users u JOIN profiles p ON p.id = u.id WHERE u.id = ?", [$uid]);
        if (!$u || !$u['email_verified_at'] || $u['role'] !== 'customer') return 0;
        $email = strtolower((string) $u['email']);
        $n = Db::run("UPDATE bookings SET user_id = ? WHERE user_id IS NULL AND (kind = 'custom' OR created_by IS NOT NULL) AND LOWER(customer_email) = ?", [$uid, $email])->rowCount();
        $n += Db::run('UPDATE payment_links SET user_id = ? WHERE user_id IS NULL AND LOWER(customer_email) = ?', [$uid, $email])->rowCount();
        $n += Db::run('UPDATE requests SET user_id = ? WHERE user_id IS NULL AND LOWER(email) = ?', [$uid, $email])->rowCount();
        $n += Db::run('UPDATE quotes q JOIN requests r ON r.id = q.request_id SET q.user_id = ? WHERE q.user_id IS NULL AND r.user_id = ?', [$uid, $uid])->rowCount();
        if ($n) Activity::log(['actor' => $uid, 'action' => 'account.claimed', 'section' => 'account', 'entity' => 'user', 'entity_id' => $uid, 'detail' => ['records' => $n]]);
        return $n;
    }

    /** The customer account for an address, only when that address was verified. */
    public static function verifiedCustomer(string $email): ?string
    {
        $id = Db::value("SELECT u.id FROM users u JOIN profiles p ON p.id = u.id WHERE LOWER(u.email) = ? AND p.role = 'customer' AND u.email_verified_at IS NOT NULL", [strtolower($email)]);
        return $id ? (string) $id : null;
    }

    /** The paragraph added to CRDC's emails for someone whose verified account cannot see the item yet. */
    public static function inviteHtml(string $email): string
    {
        if (self::verifiedCustomer($email)) return '';
        $href = Mail::siteUrl('customer/login.html?invite=1&email=' . rawurlencode($email));
        return '<p>You can also keep this in a CRDC account. Sign in with a one-time code sent to this email address. '
            . 'Once you have entered the code, it will appear in your account with your quotations, payments and invoices.</p>'
            . Mail::button($href, 'Open your CRDC account');
    }

    // ============================================== collaboration requests ==
    public static function route(): never
    {
        $me = Ctx::requireUser();
        $b = Http::json();
        $a = (string) ($b['action'] ?? '');
        Http::send(match ($a) {
            'mine' => self::mine($me['id']),
            'submit' => self::submit($me['id'], $b),
            'withdraw' => self::withdraw($me['id'], (string) ($b['id'] ?? '')),
            'list' => self::list($b),
            'get' => self::get((string) ($b['id'] ?? '')),
            'decide' => self::decide((string) ($b['id'] ?? ''), (string) ($b['decision'] ?? ''), (string) ($b['note'] ?? '')),
            default => self::bad('Unknown action'),
        });
    }

    private static function out(array $r, bool $staff): array
    {
        $o = [
            'id' => $r['id'], 'code' => $r['code'], 'kind' => $r['kind'], 'status' => $r['status'], 'statement' => $r['statement'],
            'discipline' => $r['discipline'], 'experience' => $r['experience'],
            'links' => is_array($r['links']) ? $r['links'] : (json_decode((string) $r['links'], true) ?: []),
            'files' => is_array($r['files']) ? $r['files'] : (json_decode((string) $r['files'], true) ?: []),
            'reviewer_note' => $r['reviewer_note'], 'decided_at' => $r['decided_at'] ? Db::isoOut((string) $r['decided_at']) : null,
            'created_at' => Db::isoOut((string) $r['created_at']), 'updated_at' => Db::isoOut((string) $r['updated_at']),
        ];
        if ($staff) {
            $p = Db::one('SELECT email, full_name, first_name, middle_name, last_name, birth_date, phone, education, discipline, role, staff_type, created_at FROM profiles WHERE id = ?', [$r['user_id']]);
            $o['person'] = $p ? ['email' => $p['email'], 'name' => $p['full_name'], 'phone' => $p['phone'], 'education' => $p['education'], 'discipline' => $p['discipline'],
                'age' => $p['birth_date'] ? (new \DateTimeImmutable((string) $p['birth_date']))->diff(new \DateTimeImmutable('today'))->y : null,
                'role' => $p['role'], 'staff_type' => $p['staff_type'], 'member_since' => Db::isoOut((string) $p['created_at'])] : null;
            $o['decided_by'] = $r['decided_by'] ? Db::value('SELECT COALESCE(full_name, email) FROM profiles WHERE id = ?', [$r['decided_by']]) : null;
        }
        return $o;
    }

    private static function mine(string $uid): array
    {
        $p = Db::find('profiles', 'id', $uid);
        return ['requests' => array_map(fn($r) => self::out($r, false), Db::all('SELECT * FROM collaboration_requests WHERE user_id = ? ORDER BY created_at DESC', [$uid])),
            'complete' => self::complete($p ?? []), 'role' => $p['role'] ?? 'customer', 'staff_type' => $p['staff_type'] ?? null];
    }

    private static function submit(string $uid, array $b): array
    {
        $p = Db::find('profiles', 'id', $uid);
        if (!$p || $p['role'] !== 'customer') self::bad('Collaboration requests are for registered customers. You already have a CRDC staff or collaborator account.', 403);
        if (!self::complete($p)) self::bad('Please complete your profile first (Profile & documents): name, date of birth, contact number, education and discipline.');
        $kind = (string) ($b['kind'] ?? '');
        if (!in_array($kind, ['artist', 'student'], true)) self::bad('Choose Artist Collaboration or Student Collaboration');
        $id = (string) ($b['id'] ?? '');
        $old = $id !== '' ? Db::one('SELECT * FROM collaboration_requests WHERE id = ? AND user_id = ?', [$id, $uid]) : null;
        if ($id !== '' && (!$old || $old['status'] !== 'more_info')) self::bad('Only a request that CRDC asked more information about can be changed');
        if (!$old && Db::value("SELECT COUNT(*) FROM collaboration_requests WHERE user_id = ? AND kind = ? AND status IN ('submitted', 'more_info')", [$uid, $kind])) {
            self::bad('You already have an open request of this kind. CRDC will reply to it first.');
        }
        if (!$old && (int) Db::value('SELECT COUNT(*) FROM collaboration_requests WHERE user_id = ? AND created_at > UTC_TIMESTAMP(6) - INTERVAL 1 DAY', [$uid]) >= 3) self::bad('Too many requests today. Please try again tomorrow.');
        $statement = mb_substr(trim((string) ($b['statement'] ?? '')), 0, 4000);
        if (mb_strlen($statement) < 30) self::bad('Tell CRDC a little more about what you would like to do (at least 30 characters)');
        $links = [];
        foreach (array_slice(is_array($b['links'] ?? null) ? $b['links'] : [], 0, 8) as $l) {
            $u = trim((string) (is_array($l) ? ($l['url'] ?? '') : $l));
            if ($u === '') continue;
            if (!preg_match('#^https?://#i', $u) || !filter_var($u, FILTER_VALIDATE_URL)) self::bad('Links must start with http:// or https://');
            $links[] = ['label' => mb_substr(trim((string) (is_array($l) ? ($l['label'] ?? '') : '')), 0, 80), 'url' => mb_substr($u, 0, 500)];
        }
        $files = [];
        foreach (array_slice(is_array($b['files'] ?? null) ? $b['files'] : [], 0, 10) as $f) {
            $path = (string) (is_array($f) ? ($f['path'] ?? '') : $f);
            // Only files in this person's own folder of the private uploads bucket.
            if (!preg_match('#^' . preg_quote($uid, '#') . '/[A-Za-z0-9._/\-]{1,200}$#', $path) || str_contains($path, '..')) self::bad('Attach files through the upload button');
            $files[] = ['path' => $path, 'name' => mb_substr((string) (is_array($f) ? ($f['name'] ?? basename($path)) : basename($path)), 0, 160)];
        }
        $row = ['statement' => $statement, 'discipline' => mb_substr(trim((string) ($b['discipline'] ?? $p['discipline'] ?? '')), 0, 160) ?: null,
            'experience' => mb_substr(trim((string) ($b['experience'] ?? '')), 0, 4000) ?: null, 'links' => $links, 'files' => $files];
        if ($old) {
            $r = Ctx::asService(fn() => Store::update('collaboration_requests', $old['id'], $row + ['status' => 'submitted']));
        } else {
            $r = Ctx::asService(fn() => Store::insert('collaboration_requests', $row + ['id' => Db::uuid(), 'user_id' => $uid, 'kind' => $kind, 'status' => 'submitted']));
        }
        $label = $kind === 'artist' ? 'Artist Collaboration' : 'Student Collaboration';
        Notify::user($uid, 'collab.submitted', "Your $label request was received", "Reference {$r['code']}. CRDC will review it and reply by email.", 'customer/collaborate.html', 'collaboration_requests', $r['id']);
        // To every administrator's own address and the second address they chose, like everything that waits for a decision.
        Notify::approval('collab.submitted.admin', ($old ? 'Updated' : 'New') . " $label request {$r['code']}", [['Name', $p['full_name']], ['Email', $p['email']], ['Discipline', $row['discipline'] ?? '']], [], 'admin/collab-requests.html#' . $r['id'], 'Open the request', 'collaboration_requests', $r['id']);
        Activity::log(['action' => $old ? 'collab.resubmitted' : 'collab.submitted', 'section' => 'collaborators', 'entity' => 'collaboration_request', 'entity_id' => $r['id'], 'detail' => ['kind' => $kind]]);
        return ['request' => self::out($r, false)];
    }

    private static function withdraw(string $uid, string $id): array
    {
        $r = Db::one('SELECT * FROM collaboration_requests WHERE id = ? AND user_id = ?', [$id, $uid]);
        if (!$r) self::bad('Request not found', 404);
        if (!in_array($r['status'], ['submitted', 'more_info'], true)) self::bad('This request has already been decided');
        $r = Ctx::asService(fn() => Store::update('collaboration_requests', $id, ['status' => 'withdrawn']));
        return ['request' => self::out($r, false)];
    }

    /** New collaboration requests nobody has answered yet, for the number in the menu; 0 for people who may not see them. */
    public static function waiting(): int
    {
        if (!Ctx::isAdmin() && !Ctx::can('collaborators.view')) return 0;
        return (int) Db::value("SELECT COUNT(*) FROM collaboration_requests WHERE status = 'submitted'");
    }

    private static function staffOnly(string $action): void
    {
        if (!Ctx::isAdmin() && !Ctx::can("collaborators.$action")) self::bad('You do not have permission to review collaboration requests', 403);
    }

    private static function list(array $b): array
    {
        self::staffOnly('view');
        $st = (string) ($b['status'] ?? '');
        $w = []; $p = [];
        if (in_array($st, ['submitted', 'more_info', 'approved', 'rejected', 'withdrawn'], true)) { $w[] = 'r.status = ?'; $p[] = $st; }
        if (in_array($b['kind'] ?? '', ['artist', 'student'], true)) { $w[] = 'r.kind = ?'; $p[] = $b['kind']; }
        $rows = Db::all('SELECT r.* FROM collaboration_requests r' . ($w ? ' WHERE ' . implode(' AND ', $w) : '') . ' ORDER BY r.status IN (\'submitted\', \'more_info\') DESC, r.created_at DESC LIMIT 500', $p);
        $counts = [];
        foreach (Db::all('SELECT status, COUNT(*) n FROM collaboration_requests GROUP BY status') as $c) $counts[$c['status']] = (int) $c['n'];
        return ['requests' => array_map(fn($r) => self::out($r, true), $rows), 'counts' => $counts, 'can_decide' => Ctx::isAdmin() || Ctx::can('collaborators.edit'), 'is_admin' => Ctx::isAdmin()];
    }

    private static function get(string $id): array
    {
        self::staffOnly('view');
        $r = Db::isUuid($id) ? Db::find('collaboration_requests', 'id', $id) : null;
        if (!$r) self::bad('Request not found', 404);
        $o = self::out($r, true);
        // Reviewers see the applicant's attachments through links made for this request only.
        foreach ($o['files'] as &$f) { $u = Storage::grant('uploads', (string) $f['path'], 900); $f['url'] = $u ? '/storage/v1' . $u : null; }
        unset($f);
        return ['request' => $o];
    }

    private static function decide(string $id, string $decision, string $note): array
    {
        self::staffOnly('edit');
        $r = Db::isUuid($id) ? Db::find('collaboration_requests', 'id', $id) : null;
        if (!$r) self::bad('Request not found', 404);
        if (!in_array($r['status'], ['submitted', 'more_info'], true)) self::bad('This request has already been decided');
        if (!in_array($decision, ['approve', 'reject', 'more_info'], true)) self::bad('Choose approve, reject or ask for more information');
        $note = mb_substr(trim($note), 0, 2000);
        if (in_array($decision, ['reject', 'more_info'], true) && $note === '') self::bad($decision === 'reject' ? 'Give the reason the applicant will read' : 'Say what information you need');
        // Changing an account into a collaborator account is the administrator's decision.
        if ($decision === 'approve' && $r['kind'] === 'artist' && !Ctx::isAdmin()) self::bad('Only the administrator approves an Artist Collaboration, because it changes the account', 403);
        $p = Db::find('profiles', 'id', $r['user_id']);
        $status = ['approve' => 'approved', 'reject' => 'rejected', 'more_info' => 'more_info'][$decision];
        $label = $r['kind'] === 'artist' ? 'Artist Collaboration' : 'Student Collaboration';
        $row = Db::tx(function () use ($r, $p, $status, $note, $decision) {
            $row = Ctx::asService(fn() => Store::update('collaboration_requests', $r['id'], ['status' => $status, 'reviewer_note' => $note !== '' ? $note : null,
                'decided_by' => $decision === 'more_info' ? null : Ctx::uid(), 'decided_at' => $decision === 'more_info' ? null : Db::now()]));
            if ($decision === 'approve' && $r['kind'] === 'artist' && $p && $p['role'] === 'customer') {
                // The same account, the same id, password and history: only its role changes.
                Ctx::asService(fn() => Store::update('profiles', $p['id'], ['role' => 'staff', 'staff_type' => 'collaborator',
                    'permissions' => 'content.create,content.edit_own', 'designation' => 'Artist collaborator']));
                Db::run('DELETE FROM auth_sessions WHERE user_id = ?', [$p['id']]);   // signs in again as a collaborator
            }
            return $row;
        });
        $body = match ($status) {
            'approved' => $r['kind'] === 'artist'
                ? "Welcome. Your account is now a CRDC collaborator account, with the same email address and history.\nSign in on the collaborator page. Collaborator accounts sign in with a password and a code sent to your email. If you have not set a password yet, use “Forgot password” there first."
                : "Your Student Collaboration request was approved. Open MY STUDIO in your account to start your student profile and submit your work.",
            'rejected' => "CRDC could not accept this request at this time.\n\n" . $note,
            default => "CRDC needs a little more information before deciding:\n\n" . $note . "\n\nOpen your account to update the request.",
        };
        $link = $status === 'approved' ? ($r['kind'] === 'artist' ? 'collaborator/login.html' : 'customer/studio.html') : 'customer/collaborate.html';
        Notify::user($r['user_id'], 'collab.' . $status, "$label request {$r['code']}: " . ['approved' => 'approved', 'rejected' => 'not accepted', 'more_info' => 'more information needed'][$status], $body, $link, 'collaboration_requests', $r['id']);
        Activity::log(['action' => 'collab.' . $decision, 'section' => 'collaborators', 'entity' => 'collaboration_request', 'entity_id' => $r['id'],
            'detail' => ['kind' => $r['kind'], 'user' => $p['email'] ?? null, 'role_changed' => $decision === 'approve' && $r['kind'] === 'artist']]);
        if ($decision === 'approve' && $r['kind'] === 'artist' && $p && $p['role'] === 'customer') {
            Activity::log(['action' => 'staff.role_changed', 'section' => 'staff', 'entity' => 'profile', 'entity_id' => $p['id'],
                'detail' => ['from' => 'customer', 'to' => 'collaborator', 'permissions' => 'content.create,content.edit_own', 'request' => $r['code']]]);
        }
        return ['request' => self::out($row, true)];
    }
}
