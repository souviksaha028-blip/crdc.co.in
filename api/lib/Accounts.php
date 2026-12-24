<?php
// FILE #1051 · API: registration details, claiming bookings after email verification · see docs/FILE-MAP.md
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
 *  - Applications for Student and Artist Collaboration are in Applications.php.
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
}
