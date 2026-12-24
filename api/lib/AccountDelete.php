<?php
// FILE #1070 · API: the administrator deletes a person's account (functions/v1/account-delete) · see docs/FILE-MAP.md
declare(strict_types=1);

namespace Crdc;

/**
 * Deletes the account of an employee, staff member, teacher, collaborator, student or visitor. Never an administrator's.
 *   preview  what goes and what stays, with real counts
 *   delete   does it (the caller sends confirm: "DELETE")
 *
 * Goes:  sign-in (email, password, passkeys, sessions), personal details, permissions, notifications, unsent drafts,
 *        student profile and work with its pictures, collaboration applications, the direct conversation, the newsletter entry.
 * Stays: orders, bookings, course places, payments, bills, invoices, quotes, requests, reviews, submissions and group messages, job orders.
 *        When there are any, an empty, locked row with only the person's name keeps them readable (profiles.deleted_at).
 * The email address is free again afterwards.
 */
final class AccountDelete
{
    /** table => [column, label, extra condition]: records that stay. */
    private const KEPT = [
        'orders' => ['user_id', 'orders', ''], 'bookings' => ['user_id', 'bookings', ''],
        'course_registrations' => ['user_id', 'course places', ''], 'payments' => ['user_id', 'payments', ''],
        'quote_payments' => ['user_id', 'quotation payments', ''], 'payment_links' => ['user_id', 'payment links', ''],
        'bills' => ['user_id', 'bills', ''], 'invoices' => ['user_id', 'invoices', ''], 'quotes' => ['user_id', 'quotations', ''],
        'requests' => ['user_id', 'requests', ''], 'reviews' => ['user_id', 'reviews (shown without their name)', ''],
        'content_revisions' => ['author_id', 'changes sent for approval', " AND status <> 'draft'"],
        'team_messages' => ['sender_id', 'messages in groups', " AND chat_id IN (SELECT id FROM team_chats WHERE kind = 'group')"],
        'job_people' => ['user_id', 'job orders they were given', ''], 'job_orders' => ['created_by', 'job orders they gave', ''], 'job_notes' => ['user_id', 'notes in job orders', ''],
    ];

    public static function route(): never
    {
        $me = Ctx::requireUser();
        if (!Ctx::isAdmin()) throw new HttpError(403, 'Only the administrator can delete accounts', '42501');
        $b = Http::json();
        $id = (string) ($b['user_id'] ?? '');
        $p = Db::isUuid($id) ? Db::one('SELECT * FROM profiles WHERE id = ? AND deleted_at IS NULL', [$id]) : null;
        if (!$p) throw new HttpError(404, 'This account was not found');
        if ($p['role'] === 'admin' || $id === $me['id']) throw new HttpError(403, "An administrator's account cannot be deleted");
        Http::send(match ((string) ($b['action'] ?? '')) {
            'preview' => self::preview($p),
            'delete' => ($b['confirm'] ?? '') === 'DELETE' ? self::delete($me, $p) : throw new HttpError(400, 'Type DELETE to confirm'),
            default => throw new HttpError(400, 'Unknown action'),
        });
    }

    /** @return array<string,int> label => count of the records that stay */
    private static function kept(string $id): array
    {
        $out = [];
        foreach (self::KEPT as $table => [$col, $label, $and]) {
            $n = (int) Db::value("SELECT COUNT(*) FROM $table WHERE $col = ?$and", [$id]);
            if ($n) $out[$label] = $n;
        }
        return $out;
    }

    private static function preview(array $p): array
    {
        $id = $p['id'];
        $n = fn(string $sql) => (int) Db::value($sql, [$id]);
        $list = fn(array $a) => array_map(fn($k, $v) => ['label' => $k, 'count' => $v], array_keys($a), $a);
        return [
            'name' => $p['full_name'] ?: $p['email'], 'email' => $p['email'],
            'goes' => $list(array_filter([
                'student works' => $n('SELECT COUNT(*) FROM student_posts WHERE student_id = ?'),
                'drafts not sent yet' => $n("SELECT COUNT(*) FROM content_revisions WHERE author_id = ? AND status = 'draft'") + $n('SELECT COUNT(*) FROM design_drafts WHERE user_id = ?')
                    + $n("SELECT COUNT(*) FROM design_saved WHERE created_by = ? AND kind = 'draft' AND deleted_at IS NULL"),
                'collaboration applications' => $n('SELECT COUNT(*) FROM collaboration_requests WHERE user_id = ?'),
                'messages between you two' => $n("SELECT COUNT(*) FROM team_messages WHERE chat_id IN (SELECT id FROM team_chats WHERE kind = 'direct' AND person_id = ?)"),
                'messages with students and artist collaborators, for both sides' => $n("SELECT COUNT(*) FROM team_messages WHERE chat_id IN (SELECT id FROM team_chats WHERE kind = 'pair' AND ? IN (a_id, b_id))"),
            ])),
            'stays' => $list(self::kept($id)),
            'open' => $list(array_filter([
                'coming bookings' => $n("SELECT COUNT(*) FROM bookings WHERE user_id = ? AND starts_at > UTC_TIMESTAMP(6) AND status IN ('pending_payment', 'pending_approval', 'confirmed')"),
                'orders not delivered yet' => $n("SELECT COUNT(*) FROM orders WHERE user_id = ? AND status IN ('paid', 'processing', 'shipped')"),
                'changes waiting for your approval' => $n("SELECT COUNT(*) FROM content_revisions WHERE author_id = ? AND status = 'pending'"),
            ])),
            'consultant' => Db::value('SELECT name FROM consultants WHERE user_id = ?', [$id]) ?: null,
        ];
    }

    private static function delete(array $me, array $p): array
    {
        $id = $p['id'];
        $chats = array_column(Db::all("SELECT id FROM team_chats WHERE (kind = 'direct' AND person_id = ?) OR (kind = 'pair' AND ? IN (a_id, b_id))", [$id, $id]), 'id');
        $keep = Db::tx(function () use ($id, $p, $chats): bool {
            // Looked at again under a lock: nobody becomes an administrator, or is deleted twice, in between.
            $now = Db::one('SELECT role, deleted_at FROM profiles WHERE id = ? FOR UPDATE', [$id]);
            if (!$now || $now['deleted_at'] !== null) throw new HttpError(404, 'This account was not found');
            if ($now['role'] === 'admin') throw new HttpError(403, "An administrator's account cannot be deleted");
            foreach (['auth_sessions', 'auth_tokens', 'passkeys', 'staff_passwords', 'student_codes', 'student_profiles', 'design_drafts', 'notifications', 'collaboration_requests', 'team_chat_members', 'team_chat_off', 'my_gallery_items', 'collab_accounts'] as $t) {
                Db::run("DELETE FROM $t WHERE user_id = ?", [$id]);
            }
            Db::run("DELETE FROM content_revisions WHERE author_id = ? AND status = 'draft'", [$id]);
            Db::run("DELETE FROM design_saved WHERE created_by = ? AND kind = 'draft'", [$id]);
            foreach ($chats as $c) Db::run('DELETE FROM team_chats WHERE id = ?', [$c]);
            Db::run('DELETE FROM my_gallery_access WHERE who = ?', [$id]);
            Db::run('DELETE FROM media_assets WHERE path LIKE ?', ["students/$id/%"]);
            Db::run('UPDATE reviews SET show_name = 0 WHERE user_id = ?', [$id]);
            Db::run('UPDATE consultants SET user_id = NULL WHERE user_id = ?', [$id]);
            if ((string) $p['email'] !== '') Db::run('DELETE FROM newsletter_subscribers WHERE email = ?', [$p['email']]);
            if (!self::kept($id)) {
                Db::run('UPDATE bill_customers SET user_id = NULL WHERE user_id = ?', [$id]);
                Db::run('DELETE FROM users WHERE id = ?', [$id]);
                return false;
            }
            Db::run("UPDATE users SET email = NULL, password_hash = NULL, user_metadata = '{}', email_confirmed_at = NULL, email_verified_at = NULL, last_sign_in_at = NULL WHERE id = ?", [$id]);
            Db::run("UPDATE profiles SET email = NULL, full_name = ?, phone = NULL, country = NULL, timezone = NULL, address = '{}', role = 'customer', permissions = NULL, designation = NULL,
                staff_type = NULL, is_active = 0, password_change_required = 0, marketing_opt_in = 0, first_name = NULL, middle_name = NULL, last_name = NULL, birth_date = NULL,
                education = NULL, discipline = NULL, deleted_at = UTC_TIMESTAMP(6) WHERE id = ?", [mb_substr(trim((string) $p['full_name']) ?: 'Someone', 0, 180) . ' (deleted account)', $id]);
            return true;
        });
        self::dropFolder('media', "students/$id");
        self::dropFolder('gallery', $id);
        foreach ($chats as $c) self::dropFolder('chat', $c);
        if (!$keep) self::dropFolder('jobs', $id);   // files added to a job order stay with it
        Payments::audit($me['id'], 'account.deleted', 'profile', $id, ['title' => $p['full_name'] ?: $p['email'], 'type' => $p['role'] === 'customer' ? 'visitor' : ($p['staff_type'] ?: $p['role'])]);
        return ['ok' => true, 'records_kept' => $keep];
    }

    /** One person's or one conversation's own folder, files first. */
    private static function dropFolder(string $bucket, string $name): void
    {
        $dir = Storage::localPath($bucket, $name);
        if (!is_dir($dir)) return;
        $all = new \RecursiveIteratorIterator(new \RecursiveDirectoryIterator($dir, \FilesystemIterator::SKIP_DOTS), \RecursiveIteratorIterator::CHILD_FIRST);
        foreach ($all as $f) $f->isDir() && !$f->isLink() ? @rmdir($f->getPathname()) : @unlink($f->getPathname());
        @rmdir($dir);
    }
}
