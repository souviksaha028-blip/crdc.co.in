<?php
// FILE #1075 · API: the record of a job order: statuses, withdrawal, deleting and restoring, complete history · see docs/FILE-MAP.md
declare(strict_types=1);

namespace Crdc;

/**
 * What happened to one job order, from giving it to its end. The steps themselves are taken in Jobs.php and Review.php;
 * here they are put into one list of statuses, every change of which is written down (job_status_log), and read back
 * as the history of the job order. Reached through functions/v1/jobs.
 *
 *   assigned > in_progress > submitted > pending_approval > changes_requested | rejected | approved > saved_draft | finished
 *   withdrawal_requested > withdrawal_approved;  released, cancelled, deleted
 *
 * Deleting is the administrator's alone and never destroys anything: a deleted job order disappears for everybody else and
 * no work can be done for it, and it can be restored. A deleted entry of a history only leaves the normal views.
 */
final class JobRecord
{
    // =========================================================== statuses ==
    /**
     * The status of every person in these job orders, in the words of the list above.
     * @param array<string,array> $jobs id => row  @param array<string,array> $people job id => rows of job_people
     * @return array<string,array<string,string>> job id => user id => status
     */
    public static function stages(array $jobs, array $people): array
    {
        if (!$jobs) return [];
        $in = implode(',', array_fill(0, count($jobs), '?'));
        $ids = array_keys($jobs);
        $subs = $off = $out = [];
        foreach (Db::all("SELECT job_id, author_id, kind, status FROM content_revisions WHERE job_id IN ($in) AND status <> 'discarded' ORDER BY updated_at, no", $ids) as $r) $subs[$r['job_id']][$r['author_id']][$r['kind'] === 'job' ? 'job' : 'work'] = $r['status'];
        foreach (Db::all("SELECT job_id, people, state FROM job_withdrawals WHERE job_id IN ($in) AND state <> 'rejected' ORDER BY id", $ids) as $w) foreach (json_decode((string) $w['people'], true) ?: [] as $u) $off[$w['job_id']][$u] = $w['state'];
        foreach ($jobs as $id => $j) foreach ($people[$id] ?? [] as $p) $out[$id][$p['user_id']] = self::stage($j, $p, $subs[$id][$p['user_id']] ?? [], $off[$id][$p['user_id']] ?? null);
        return $out;
    }

    private static function stage(array $j, array $p, array $sub, ?string $off): string
    {
        if ($j['deleted_at'] !== null) return 'deleted';
        if ($j['cancelled_at'] !== null) return 'cancelled';
        if ($off === 'requested') return 'withdrawal_requested';
        if ($p['status'] === 'declined') return $off === 'approved' ? 'withdrawal_approved' : 'released';
        $work = $sub['work'] ?? null;
        if ($p['status'] === 'completed') return in_array('stored', $sub, true) && $work !== 'approved' ? 'saved_draft' : 'finished';
        if ($p['status'] === 'rejected') return 'rejected';
        if ($p['status'] === 'checked' || ($p['status'] === 'done' && Jobs::straightToAdmin($p['user_id']))) return 'pending_approval';
        if ($p['status'] === 'done') return 'submitted';
        return match ($work) {
            'pending', 'admin_draft' => 'pending_approval', 'changes_requested' => 'changes_requested', 'rejected' => 'rejected', 'accepted' => 'approved',
            'stored' => $p['status'] === 'returned' ? 'changes_requested' : 'saved_draft', 'approved' => $p['status'] === 'returned' ? 'changes_requested' : 'in_progress', 'draft', 'withdrawn' => $p['status'] === 'returned' ? 'changes_requested' : 'in_progress',
            default => ['returned' => 'changes_requested', 'in_progress' => 'in_progress'][$p['status']] ?? 'assigned',
        };
    }

    /** The whole job order in one status: what is most in need of somebody comes first. */
    public static function together(array $stages): ?string
    {
        foreach (['deleted', 'cancelled', 'withdrawal_requested', 'pending_approval', 'submitted', 'approved', 'changes_requested', 'in_progress', 'assigned', 'rejected', 'saved_draft', 'finished', 'withdrawal_approved', 'released'] as $s) if (in_array($s, $stages, true)) return $s;
        return null;
    }

    /**
     * Something happened to a person's part: when their status is another one now, that change is written down.
     * $via: statuses passed on the way ("submitted" on the way to "pending approval"). Call it inside the transaction, after the change.
     */
    public static function touch(string $job, string $user, array $via = [], ?string $note = null, ?string $revision = null): void
    {
        $j = Db::one('SELECT * FROM job_orders WHERE id = ?', [$job]);
        $p = $j ? Db::one('SELECT * FROM job_people WHERE job_id = ? AND user_id = ?', [$job, $user]) : null;
        if (!$p) return;
        $old = Db::value('SELECT new_status FROM job_status_log WHERE job_id = ? AND user_id = ? ORDER BY id DESC LIMIT 1', [$job, $user]);
        $now = self::stages([$job => $j], [$job => [$p]])[$job][$user];
        foreach ([...$via, $now] as $s) {
            if ($s === $old) continue;
            self::log($job, $user, $p['name'], $old, $s, $note, $revision);
            $old = $s;
            $note = null;   // told once
        }
    }

    private static function log(string $job, ?string $user, ?string $name, ?string $old, string $new, ?string $note, ?string $revision = null): void
    {
        $me = Ctx::uid();
        Db::run('INSERT INTO job_status_log (job_id, user_id, user_name, old_status, new_status, note, revision_id, by_id, by_name) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)',
            [$job, $user, $name, $old, $new, $note !== null ? mb_substr($note, 0, 2000) : null, $revision, $me, Trace::name($me) ?: null]);
    }

    /** Touch everybody of a job order (it was cancelled, deleted or restored). */
    public static function touchAll(string $job, ?string $note = null): void
    {
        foreach (Db::all('SELECT user_id FROM job_people WHERE job_id = ?', [$job]) as $p) self::touch($job, $p['user_id'], [], $note);
    }

    /** The last person has finished: whoever gave the job order and the administrators hear that all of it is done. After the transaction. */
    public static function allDone(string $job): void
    {
        $j = Db::one('SELECT * FROM job_orders WHERE id = ? AND deleted_at IS NULL', [$job]);
        $s = Db::all("SELECT status FROM job_people WHERE job_id = ? AND status <> 'declined'", [$job]);
        if (!$j || count($s) < 2 || array_filter($s, fn($p) => $p['status'] !== 'completed')) return;
        $g = Trace::group($j['group_id']);
        Jobs::tell([$j['created_by'], ...Jobs::admins()], 'job.all_done', ($g ? "The group {$g['name']} has finished its work" : 'Everybody has finished their work') . ' (' . Jobs::code($j) . ')', $j['title'] . "\n\nAll " . count($s) . ' people have finished their part.', $j, null);
    }

    // ========================================================= withdrawal ==
    public static function withdrawalCode(int|string $id): string { return 'CRDC-WDR-' . str_pad((string) $id, 4, '0', STR_PAD_LEFT); }

    /** "Please take me (or our group) off this job order." Nothing changes until it is decided. */
    public static function withdraw(string $me, string $id, array $b): array
    {
        $why = Jobs::text($b['text'] ?? null, 2000, 'The reason') ?? throw new HttpError(400, 'Write why you want to withdraw');
        [$j, $names] = Db::tx(function () use ($me, $id, $why, $b): array {
            $j = Jobs::job($id, $me, true);
            if ($j['cancelled_at'] !== null) throw new HttpError(409, 'This job order is cancelled');
            $all = Db::all('SELECT user_id, name, status FROM job_people WHERE job_id = ? FOR UPDATE', [$id]);
            $mine = array_values(array_filter($all, fn($p) => $p['user_id'] === $me))[0] ?? throw new HttpError(403, 'This job order was not given to you');
            if (!in_array($mine['status'], Jobs::OPEN, true)) throw new HttpError(409, 'There is nothing to withdraw from: your part is not open now');
            $who = [$mine];
            $group = null;
            if (($b['group'] ?? false) === true) {
                $member = fn(string $u) => $j['group_id'] !== null && Db::value('SELECT 1 FROM team_chat_members WHERE chat_id = ? AND user_id = ? AND member = 1', [$j['group_id'], $u]);
                if (!$member($me)) throw new HttpError(403, 'You can ask only for a group you belong to');
                $group = $j['group_id'];
                $who = array_values(array_filter($all, fn($p) => in_array($p['status'], Jobs::OPEN, true) && $member($p['user_id'])));
            }
            $ids = array_column($who, 'user_id');
            foreach (Db::all("SELECT people FROM job_withdrawals WHERE job_id = ? AND state = 'requested'", [$id]) as $w) if (array_intersect($ids, json_decode((string) $w['people'], true) ?: [])) throw new HttpError(409, 'A withdrawal request is already waiting for an answer');
            Db::run('INSERT INTO job_withdrawals (job_id, user_id, user_name, group_id, people, reason) VALUES (?, ?, ?, ?, ?, ?)', [$id, $me, $mine['name'], $group, json_encode($ids), $why]);
            Jobs::write($j, $me, $why, [], 'wd_asked', $group ? Trace::group($group)['name'] ?? null : null);
            foreach ($ids as $u) self::touch($id, $u, [], $why);
            Activity::log(['action' => 'job.withdraw_asked', 'section' => 'jobs', 'entity' => 'job_orders', 'entity_id' => $id, 'detail' => ['title' => $j['title'], 'reason' => $why, 'people' => array_column($who, 'name')]]);
            return [$j, array_column($who, 'name')];
        });
        Jobs::tell([$j['created_by'], ...Jobs::admins()], 'job.withdraw_asked', 'Withdrawal requested: ' . Trace::name($me) . ' (' . Jobs::code($j) . ')', $j['title'] . "\n\n$why" . (count($names) > 1 ? "\n\nFor the whole group: " . implode(', ', $names) . '.' : '') . "\n\nPlease answer the request in the job order.", $j, $me);
        return Jobs::open($me, $id);
    }

    /** The administrator, or whoever may change this job order, answers the request. */
    public static function decideWithdrawal(string $me, string $id, array $b): array
    {
        $yes = match ($b['how'] ?? null) { 'approve' => true, 'reject' => false, default => throw new HttpError(400, 'Choose an answer') };
        $say = Jobs::text($b['text'] ?? null, 2000, 'The comment');
        if (!$yes && $say === null) throw new HttpError(400, 'Write why the request is not accepted');
        [$j, $ids] = Db::tx(function () use ($me, $id, $b, $yes, $say): array {
            $j = Jobs::job($id, $me, true);
            $w = Db::one("SELECT * FROM job_withdrawals WHERE id = ? AND job_id = ? AND state = 'requested' FOR UPDATE", [(int) ($b['request'] ?? 0), $id]) ?? throw new HttpError(409, 'This request was already answered');
            $ids = json_decode((string) $w['people'], true) ?: [];
            if (!Jobs::may('change', $j, $me) || (!Ctx::isAdmin() && in_array($me, $ids, true))) throw new HttpError(403, 'The person who gave the job order, or the administrator, answers this');
            Db::run('UPDATE job_withdrawals SET state = ?, decided_by = ?, decider_name = ?, decided_at = UTC_TIMESTAMP(6), comment = ? WHERE id = ?', [$yes ? 'approved' : 'rejected', $me, Trace::name($me), $say, $w['id']]);
            foreach ($ids as $u) {
                $p = Db::one('SELECT name, status FROM job_people WHERE job_id = ? AND user_id = ? FOR UPDATE', [$id, $u]);
                if (!$p) continue;
                // What somebody finished in the meantime stays finished.
                if ($yes && in_array($p['status'], Jobs::OPEN, true)) Db::run("UPDATE job_people SET status = 'declined', status_at = UTC_TIMESTAMP(6), ask_at = NULL, ask_text = NULL, ask_until = NULL WHERE job_id = ? AND user_id = ?", [$id, $u]);
                Jobs::write($j, $me, $say, [], $yes ? 'wd_yes' : 'wd_no', $p['name']);
                self::touch($id, $u, $yes ? [] : ['withdrawal_rejected'], $say);
            }
            Activity::log(['action' => $yes ? 'job.withdraw_approved' : 'job.withdraw_rejected', 'section' => 'jobs', 'entity' => 'job_orders', 'entity_id' => $id, 'detail' => ['title' => $j['title'], 'person' => $w['user_name'], 'comment' => $say]]);
            return [$j, $ids];
        });
        Jobs::tell($ids, $yes ? 'job.withdraw_approved' : 'job.withdraw_rejected', ($yes ? 'Withdrawal approved' : 'Withdrawal not approved') . ' (' . Jobs::code($j) . ')', $j['title'] . ($yes ? "\nYou do not need to do this job any more." : "\nThe job order stays yours.") . ($say !== null ? "\n\n$say" : ''), $j, $me);
        return Jobs::open($me, $id);
    }

    public static function withdrawals(string $job, string $me, bool $full): array
    {
        $out = [];
        foreach (Db::all('SELECT * FROM job_withdrawals WHERE job_id = ? ORDER BY id DESC', [$job]) as $w) {
            $ids = json_decode((string) $w['people'], true) ?: [];
            if (!$full && !in_array($me, $ids, true)) continue;
            $out[] = ['id' => (int) $w['id'], 'code' => self::withdrawalCode($w['id']), 'person' => ['id' => $w['user_id'], 'name' => $w['user_name'], 'code' => $w['user_id'] ? Trace::personCode($w['user_id']) : null], 'group' => Trace::group($w['group_id']), 'people' => $ids,
                'reason' => $w['reason'], 'state' => $w['state'], 'at' => Db::isoOut((string) $w['asked_at']), 'by' => $w['decider_name'], 'decided_at' => $w['decided_at'] ? Db::isoOut((string) $w['decided_at']) : null, 'comment' => $w['comment']];
        }
        return $out;
    }

    // ============================================== deleting and restoring ==
    private static function admin(): void
    {
        if (!Ctx::isAdmin()) throw new HttpError(403, 'Only the administrator can do this', '42501');
    }

    /** The job order leaves every account. Nothing is destroyed: its record, submissions and histories stay with the administrator. */
    public static function delete(string $me, string $id, array $b): array
    {
        self::admin();
        $why = Jobs::text($b['text'] ?? null, 2000, 'The reason');
        [$j, $who] = Db::tx(function () use ($me, $id, $why): array {
            $j = Jobs::job($id, $me, true);
            $people = Db::all('SELECT * FROM job_people WHERE job_id = ?', [$id]);
            $was = self::together(self::stages([$id => $j], [$id => $people])[$id] ?? []) ?? 'assigned';
            Db::run('UPDATE job_orders SET deleted_at = UTC_TIMESTAMP(6), deleted_by = ?, deleter_name = ?, delete_reason = ?, deleted_status = ? WHERE id = ?', [$me, Trace::name($me), $why, $was, $id]);
            self::log($id, null, null, $was, 'deleted', $why);
            self::touchAll($id, $why);
            Activity::log(['action' => 'job.delete', 'section' => 'jobs', 'entity' => 'job_orders', 'entity_id' => $id, 'detail' => ['title' => $j['title'], 'code' => Jobs::code($j), 'reason' => $why, 'people' => array_column($people, 'name')], 'old' => ['progress' => $was], 'new' => ['progress' => 'deleted']]);
            return [$j, array_column($people, 'user_id')];
        });
        Jobs::tell($who, 'job.deleted', 'Job order ' . Jobs::code($j) . ' was deleted', $j['title'] . "\nIt is no longer in your account, and there is nothing more to do for it.", $j, $me, false);
        Jobs::tell(array_diff([$j['created_by']], $who), 'job.deleted', 'Job order ' . Jobs::code($j) . ' was deleted by the administrator', $j['title'] . ($why !== null ? "\n\n$why" : ''), $j, $me, false);
        return self::deleted();
    }

    public static function restore(string $me, string $id): array
    {
        self::admin();
        [$j, $who] = Db::tx(function () use ($id): array {
            $j = Db::isUuid($id) ? Db::one('SELECT * FROM job_orders WHERE id = ? AND deleted_at IS NOT NULL FOR UPDATE', [$id]) : null;
            if (!$j) throw new HttpError(409, 'This job order is not deleted');
            Db::run('UPDATE job_orders SET deleted_at = NULL, deleted_by = NULL, deleter_name = NULL, delete_reason = NULL, deleted_status = NULL WHERE id = ?', [$id]);
            self::log($id, null, null, 'deleted', 'restored', $j['deleted_status'] !== null ? 'Status before it was deleted: ' . str_replace('_', ' ', (string) $j['deleted_status']) : null);
            self::touchAll($id, 'The job order was restored');
            Activity::log(['action' => 'job.restore', 'section' => 'jobs', 'entity' => 'job_orders', 'entity_id' => $id, 'detail' => ['title' => $j['title'], 'code' => Jobs::code($j)], 'old' => ['progress' => 'deleted'], 'new' => ['progress' => $j['deleted_status']]]);
            return [['deleted_at' => null] + $j, array_column(Db::all('SELECT user_id FROM job_people WHERE job_id = ?', [$id]), 'user_id')];
        });
        Jobs::tell([...$who, $j['created_by']], 'job.restored', 'Job order ' . Jobs::code($j) . ' is back', $j['title'] . "\nThe administrator restored it. It goes on where it stood.", $j, $me);
        return Jobs::open($me, $id);
    }

    /** "Deleted job orders": everything the administrator may need to look into them. */
    public static function deleted(): array
    {
        self::admin();
        $out = [];
        foreach (Db::all('SELECT * FROM job_orders WHERE deleted_at IS NOT NULL ORDER BY deleted_at DESC LIMIT 300') as $j) {
            $out[] = ['id' => $j['id'], 'code' => Jobs::code($j), 'title' => $j['title'], 'details' => mb_substr((string) $j['details'], 0, 1000), 'group' => Trace::group($j['group_id']), 'by' => $j['creator_name']] + self::deletion($j)
                + ['people' => array_map(fn($p) => ['id' => $p['user_id'], 'name' => $p['name'], 'code' => Trace::personCode($p['user_id'])], Db::all('SELECT user_id, name FROM job_people WHERE job_id = ? ORDER BY name', [$j['id']])),
                    'submissions' => array_map(fn($r) => ['id' => $r['id'], 'code' => Trace::code('sub', $r['no']), 'title' => $r['title'], 'status' => $r['status']], Db::all("SELECT id, no, title, status FROM content_revisions WHERE job_id = ? AND status <> 'discarded' ORDER BY no", [$j['id']]))];
        }
        return ['deleted' => $out];
    }

    public static function deletion(array $j): array
    {
        return ['deleted_at' => Db::isoOut((string) $j['deleted_at']), 'deleted_by' => ['name' => $j['deleter_name'], 'code' => $j['deleted_by'] ? Trace::personCode($j['deleted_by']) : null], 'reason' => $j['delete_reason'], 'was' => $j['deleted_status']];
    }

    // ==================================================== the whole record ==
    /** The histories of one job order. Whoever does not look after it sees only what concerns themselves. */
    public static function record(string $me, string $id, array $b): array
    {
        $j = Jobs::job($id, $me, false, true);
        $full = Jobs::sees($id, $me);
        $gone = Ctx::isAdmin() && ($b['deleted'] ?? false) === true;   // also the entries deleted from the history
        $people = Db::all('SELECT user_id, name, area, task FROM job_people WHERE job_id = ? ORDER BY name', [$id]);
        $work = [];
        foreach ($people as $p) if ($full || $p['user_id'] === $me) {
            $who = ['id' => $p['user_id'], 'name' => $p['name'], 'code' => Trace::personCode($p['user_id']), 'area' => $p['area'], 'task' => $p['task']];
            foreach (Trace::events($p['user_id'], $id, false, $gone) as $e) $work[] = $e + ['who' => $who];
        }
        usort($work, fn($a, $c) => strcmp((string) $c['at'], (string) $a['at']));
        $mine = $full ? '' : ' AND person_id = ?';
        $arg = $full ? [$id] : [$id, $me];
        $iso = fn(?string $x) => $x === null ? null : Db::isoOut($x);
        $ref = [];
        foreach (Db::all('SELECT id, no, kind, title, status, opened_at FROM content_revisions WHERE job_id = ?', [$id]) as $r) $ref[$r['id']] = $r;
        $versions = array_values(array_filter(Db::all("SELECT id, revision_id, round, places, comment, extra, group_id, person_id, person_name, submitted_at, decision, decided_by, decider_name, decided_at, feedback, review_key FROM submission_versions WHERE job_id = ?$mine ORDER BY id DESC", $arg), fn($v) => isset($ref[$v['revision_id']])));
        $newest = [];
        foreach ($versions as $v) $newest[$v['revision_id']] = max($newest[$v['revision_id']] ?? 0, (int) $v['round']);
        $subs = array_map(fn($v) => ['id' => $v['revision_id'], 'code' => Trace::code('sub', $ref[$v['revision_id']]['no']), 'version' => Trace::code('ver', $v['id']), 'round' => (int) $v['round'], 'kind' => $ref[$v['revision_id']]['kind'], 'title' => $ref[$v['revision_id']]['title'],
            'page' => WorkReview::pageOf($v), 'who' => ['id' => $v['person_id'], 'name' => $v['person_name'], 'code' => Trace::personCode($v['person_id'])], 'at' => $iso($v['submitted_at']), 'comment' => $v['comment'], 'extra' => $v['extra'], 'changes' => array_column(json_decode((string) $v['places'], true) ?: [], 'label'),
            'state' => $v['decision'] ?? ((int) $v['round'] === $newest[$v['revision_id']] ? Trace::state($ref[$v['revision_id']]) : 'replaced')], $versions);
        $approvals = [];
        foreach ($versions as $v) if ($v['decision'] !== null && $v['decision'] !== 'withdrawn') $approvals[] = ['code' => 'CRDC-APR-' . str_pad((string) $v['id'], 5, '0', STR_PAD_LEFT), 'what' => $v['decision'], 'by' => $v['decider_name'], 'by_code' => $v['decided_by'] ? Trace::personCode($v['decided_by']) : null, 'at' => $iso($v['decided_at']), 'text' => $v['feedback'],
            'who' => $v['person_name'], 'title' => $ref[$v['revision_id']]['title'], 'submission' => Trace::code('sub', $ref[$v['revision_id']]['no']), 'version' => Trace::code('ver', $v['id']), 'page' => WorkReview::pageOf($v)];
        $names = array_column($people, 'name', 'user_id');
        foreach (Db::all("SELECT user_id, user_name, about, body, created_at FROM job_notes WHERE job_id = ? AND status = 'checked'", [$id]) as $n) if ($full || $n['about'] === ($names[$me] ?? null)) $approvals[] = ['code' => null, 'what' => 'checked', 'by' => $n['user_name'], 'by_code' => $n['user_id'] ? Trace::personCode($n['user_id']) : null, 'at' => $iso($n['created_at']), 'text' => $n['body'], 'who' => $n['about'], 'title' => $j['title'], 'submission' => null, 'version' => null, 'page' => null];
        usort($approvals, fn($a, $c) => strcmp((string) $c['at'], (string) $a['at']));
        return ['work' => $work, 'drafts' => self::drafts($j, $me, $full, $gone), 'submissions' => $subs, 'approvals' => $approvals,
            'statuses' => array_map(fn($s) => ['code' => 'CRDC-HIS-' . str_pad((string) $s['id'], 5, '0', STR_PAD_LEFT), 'who' => $s['user_name'], 'old' => $s['old_status'], 'new' => $s['new_status'], 'by' => $s['by_name'], 'note' => $s['note'], 'at' => $iso($s['created_at'])],
                Db::all('SELECT * FROM job_status_log WHERE job_id = ?' . ($full ? '' : ' AND (user_id = ? OR user_id IS NULL)') . ' ORDER BY id DESC LIMIT 500', $arg)),
            'withdrawals' => self::withdrawals($id, $me, $full), 'full' => $full, 'admin' => Ctx::isAdmin()];
    }

    /** Every draft made for a job order: the ones people work on, and approved work kept as a draft. */
    private static function drafts(array $j, string $me, bool $full, bool $gone): array
    {
        $iso = fn(?string $x) => $x === null ? null : Db::isoOut($x);
        $hidden = self::hidden();
        $out = [];
        $put = function (array $d) use (&$out, $hidden, $gone) { $h = $hidden[$d['key']] ?? null; if ($h === null || $gone) $out[] = $d + ($h ? ['hidden' => $h] : []); };
        foreach (Db::all("SELECT * FROM content_revisions WHERE job_id = ? AND kind <> 'job'" . ($full ? '' : ' AND author_id = ?') . ' ORDER BY no DESC', $full ? [$j['id']] : [$j['id'], $me]) as $r) {
            $data = json_decode((string) ($r['data'] ?? 'null'), true);
            $put(['key' => 'r:' . $r['id'], 'type' => 'work', 'id' => $r['id'], 'code' => Trace::code('sub', $r['no']), 'title' => $r['title'], 'who' => ['id' => $r['author_id'], 'name' => Trace::name($r['author_id']), 'code' => Trace::personCode($r['author_id'])], 'group' => Trace::group($r['group_id']),
                'place' => Trace::place($r['kind'], $r['target_id'], (string) $r['section'], $data, []), 'state' => Trace::state($r), 'version' => (int) $r['round'], 'created_at' => $iso($r['created_at']), 'updated_at' => $iso($r['updated_at']),
                'may_delete' => $r['author_id'] === $me && ($r['section'] !== 'journal' || Ctx::isAdmin() || Ctx::can('journal.delete_own')) && in_array($r['status'], ['draft', 'withdrawn', 'changes_requested'], true) && $j['deleted_at'] === null, 'may_back' => $r['author_id'] === $me && $r['status'] === 'discarded' && $j['deleted_at'] === null, 'locked' => in_array($r['status'], ['pending', 'admin_draft'], true)]);
        }
        foreach (Db::all('SELECT * FROM approved_drafts WHERE job_id = ?' . ($full ? '' : ' AND person_id = ?') . ' ORDER BY no DESC', $full ? [$j['id']] : [$j['id'], $me]) as $d) {
            $put(['key' => 'd:' . $d['id'], 'type' => 'approved', 'id' => $d['id'], 'revision_id' => $d['revision_id'], 'code' => Trace::code('drf', $d['no']), 'title' => $d['title'], 'who' => ['id' => $d['person_id'], 'name' => $d['person_name'], 'code' => $d['person_code']], 'group' => $d['group_id'] ? ['name' => $d['group_name'], 'code' => $d['group_code']] : null,
                'place' => $d['place'], 'state' => ['draft' => 'stored', 'published' => 'approved', 'removed' => 'discarded'][$d['state']], 'version' => (int) $d['version'], 'created_at' => $iso($d['created_at']), 'updated_at' => $iso($d['updated_at']),
                'may_delete' => Ctx::isAdmin() && $d['state'] === 'draft', 'may_back' => Ctx::isAdmin() && $d['state'] === 'removed', 'locked' => false]);
        }
        return $out;
    }

    // ============================================ deleted history entries ==
    /** @return array<string,array> entry => who deleted it, when and why */
    public static function hidden(): array
    {
        static $all = null;
        if ($all === null) foreach (Db::all('SELECT * FROM history_deleted') as $h) $all[$h['entry']] = ['by' => $h['by_name'], 'at' => Db::isoOut((string) $h['deleted_at']), 'reason' => $h['reason']];
        return $all ??= [];
    }

    /** The administrator deletes entries from the histories, one or many. The records themselves are kept, and the entries can be brought back. */
    public static function hide(string $me, array $b, bool $back = false): array
    {
        self::admin();
        $list = array_slice(is_array($b['entries'] ?? null) ? $b['entries'] : [], 0, 500);
        $why = Jobs::text($b['text'] ?? null, 500, 'The reason');
        $n = Db::tx(function () use ($me, $list, $why, $back): int {
            $n = 0;
            $told = [];
            foreach ($list as $x) {
                $key = is_array($x) ? (string) ($x['key'] ?? '') : (string) $x;
                if (!preg_match('/^([gnhard]):[0-9a-f:-]{1,90}$/', $key, $m)) throw new HttpError(400, 'This entry was not found');
                $id = explode(':', $key)[1];
                if ($back) { $done = Db::run('DELETE FROM history_deleted WHERE entry = ?', [$key])->rowCount(); if ($done) $told[] = $key; $n += $done; continue; }
                $job = match ($m[1]) {
                    'g' => Db::one('SELECT id AS job_id FROM job_orders WHERE id = ?', [$id]), 'n' => Db::one('SELECT job_id FROM job_notes WHERE id = ?', [$id]), 'a' => Db::one('SELECT NULL AS job_id FROM audit_log WHERE id = ?', [$id]),
                    'd' => Db::one('SELECT job_id, state AS status FROM approved_drafts WHERE id = ?', [$id]), default => Db::one('SELECT job_id, status FROM content_revisions WHERE id = ?', [$id]),
                } ?? throw new HttpError(404, 'This entry was not found');
                if (in_array($job['status'] ?? '', ['pending', 'admin_draft'], true)) throw new HttpError(409, 'Work that still waits for a decision stays in the history. Decide about it first.');
                $label = Jobs::text(is_array($x) ? ($x['label'] ?? null) : null, 1000, 'The entry') ?? $key;
                $done = Db::run('INSERT IGNORE INTO history_deleted (entry, job_id, label, reason, by_id, by_name) VALUES (?, ?, ?, ?, ?, ?)', [$key, $job['job_id'], mb_substr($label, 0, 300), $why, $me, Trace::name($me)])->rowCount();
                if ($done) $told[] = mb_substr($label, 0, 160);
                $n += $done;
            }
            if ($n) Activity::log(['action' => $back ? 'history.restore' : 'history.delete', 'section' => 'jobs', 'entity' => 'history', 'entity_id' => null, 'detail' => ['title' => $n . ($n === 1 ? ' entry' : ' entries'), 'entries' => $told, 'reason' => $why]]);
            return $n;
        });
        return ['count' => $n];
    }
}
