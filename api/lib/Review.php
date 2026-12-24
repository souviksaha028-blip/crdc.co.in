<?php
// FILE #1030 · API: drafts, submissions, administrator approval, version history and restore · see docs/FILE-MAP.md
declare(strict_types=1);

namespace Crdc;

/**
 * Employees and collaborators never change the public website directly.
 *
 *   functions/v1/drafts   (staff)  save a draft, submit it for administrator approval, withdraw, discard, list their own
 *   functions/v1/review   (administrator only)  pending approvals, compare, approve & publish, request corrections,
 *                          accept (approved, nothing published), store (the approved work becomes a draft in the drafts of the
 *                          place it was made in, Trace.php), reject, correct as administrator, version history, restore an earlier version, recover deleted content
 *
 * The data API refuses every staff write to the public content tables (guardDirect), so this is the only way in.
 * Each draft is checked against the person's permissions when it is saved AND when it is submitted.
 * Every published state is kept in content_versions; the administrator's own direct edits are versioned too.
 */
final class Review
{
    /** Tables shown on the public website. */
    public const TABLES = ['entries', 'artworks', 'artwork_categories', 'artwork_series', 'collaborators', 'services', 'service_categories', 'courses', 'site_settings'];
    private const KINDS = [...self::TABLES, 'import'];
    private const OPEN = ['draft', 'changes_requested', 'withdrawn'];
    private const LABELS = ['entries' => 'Content', 'artworks' => 'Artwork', 'artwork_categories' => 'Artwork category', 'artwork_series' => 'Artwork series', 'collaborators' => 'Collaborator', 'services' => 'Service', 'service_categories' => 'Service category',
        'courses' => 'Course', 'site_settings' => 'Website section', 'import' => 'Starter content import'];

    /** Work for a job order the administrator deleted is not shown anywhere until the job order is restored. */
    private const HERE = '(r.job_id IS NULL OR NOT EXISTS (SELECT 1 FROM job_orders d WHERE d.id = r.job_id AND d.deleted_at IS NOT NULL))';

    private static function deny(string $msg): never
    {
        throw new HttpError(403, $msg, '42501');
    }

    // ================================================== data API guard ==
    /** Staff writes to public content through the data API are refused: drafts only. */
    public static function guardDirect(string $table): void
    {
        if (!in_array($table, self::TABLES, true) || Ctx::$service || Ctx::isAdmin() || !Ctx::isStaff()) return;
        self::deny('Changes to the website are saved as drafts and published by the administrator. Use “Save draft” and “Submit for administrator approval”.');
    }

    /** The administrator changed public content directly: keep the version (and the original before the first change). */
    public static function directWrite(string $op, string $table, ?array $old, ?array $new): void
    {
        if (!in_array($table, self::TABLES, true) || Ctx::$service) return;
        $row = $new ?? $old;
        $target = self::targetOf($table, $row);
        if ($target === '') return;
        // Settings are versioned by their value, like live() returns them.
        $val = fn(?array $r) => $r === null ? null : ($table === 'site_settings' ? ($r['value'] ?? null) : $r);
        if ($old !== null) self::ensureOriginal($table, $target, $val($old));
        self::version($table, $target, $op === 'delete' ? $val($old) : $val($new), $op === 'delete' ? 'deleted' : ($op === 'create' ? 'created' : 'edited'), null);
    }

    // ============================================================ staff ==
    public static function drafts(): never
    {
        Ctx::requireUser();
        if (!Ctx::isStaff()) self::deny('Only CRDC staff can save drafts');
        $b = Http::json();
        match ((string) ($b['action'] ?? '')) {
            'mine' => Http::send(self::mine($b)),
            'get' => Http::send(self::getOwn((string) ($b['id'] ?? ''))),
            'save' => Http::send(['revision' => self::save($b)]),
            'submit' => Http::send(['revision' => self::submit((string) ($b['id'] ?? ''), $b['comment'] ?? null, $b)]),
            'withdraw' => Http::send(['revision' => self::ownStep((string) ($b['id'] ?? ''), ['pending'], 'draft', 'draft.withdraw', 'Withdrawn from review')]),
            'discard' => Http::send(['revision' => self::discard((string) ($b['id'] ?? ''))]),
            'recover' => Http::send(['revision' => self::recover((string) ($b['id'] ?? ''))]),
            default => throw new HttpError(400, 'Unknown action'),
        };
    }

    private static function mine(array $b): array
    {
        $sql = "SELECT r.* FROM content_revisions r WHERE author_id = ? AND kind <> 'job' AND " . self::HERE;   // work of a job order is handed in there
        $p = [Ctx::uid()];
        if (isset($b['kind'])) { $sql .= ' AND kind = ?'; $p[] = (string) $b['kind']; }
        if (isset($b['target_id'])) { $sql .= ' AND target_id = ?'; $p[] = (string) $b['target_id']; }
        if (empty($b['all'])) $sql .= " AND status IN ('draft','changes_requested','withdrawn','pending')";
        return array_map(fn($r) => self::out($r), Db::all($sql . ' ORDER BY updated_at DESC LIMIT 200', $p));
    }

    private static function getOwn(string $id): array
    {
        $r = self::find($id);
        if ($r['author_id'] !== Ctx::uid() && !Ctx::isAdmin()) self::deny('This is not your draft');
        if (!Ctx::isAdmin()) self::here($r);
        // Saved as an approved draft: the administrator opens that draft as it is now. What was approved stays in its first version.
        if ($r['status'] === 'stored' && Ctx::isAdmin() && ($d = Trace::current($id))) { $r['data'] = $d['data']; $r['draft_code'] = Trace::code('drf', $d['no']); }
        return ['revision' => $r, 'live' => self::live($r['kind'], $r['target_id'])];
    }

    /** Create or update the caller's own draft. */
    private static function save(array $b): array
    {
        return Db::tx(function () use ($b) {
            $me = Ctx::uid();
            $rev = null;
            if (!empty($b['id'])) {
                $rev = self::find((string) $b['id'], true);
                if ($rev['author_id'] !== $me) self::deny('This is not your draft');
                self::here($rev);
                if (!in_array($rev['status'], self::OPEN, true)) self::deny($rev['status'] === 'pending'
                    ? 'This draft is waiting for the administrator. Withdraw it first to make changes.' : 'This submission is closed. Start a new draft.');
                $kind = $rev['kind'];
                if ($kind === 'job') self::deny('Hand this work in from the job order');
                $target = $rev['target_id'];
                $op = $rev['op'];
            } else {
                $kind = (string) ($b['kind'] ?? '');
                if (!in_array($kind, self::KINDS, true)) throw new HttpError(400, 'Unknown kind of content');
                $op = (string) ($b['op'] ?? ($kind === 'import' ? 'import' : (isset($b['target_id']) ? 'update' : 'create')));
                if (!in_array($op, ['create', 'update', 'delete', 'import'], true) || ($op === 'import') !== ($kind === 'import')) throw new HttpError(400, 'Unknown change');
                $target = $op === 'create' || $op === 'import' ? null : (string) ($b['target_id'] ?? '');
                if ($target === '' && $op !== 'create' && $op !== 'import') throw new HttpError(400, 'Which item is this draft for?');
                // One open draft per person per item: continue it.
                if ($target !== null) {
                    $open = Db::one("SELECT id, status FROM content_revisions r WHERE author_id = ? AND kind = ? AND target_id = ? AND status IN ('draft','changes_requested','withdrawn','pending') AND " . self::HERE . " ORDER BY updated_at DESC LIMIT 1 FOR UPDATE", [$me, $kind, $target]);
                    if ($open && $open['status'] === 'pending') self::deny('You already submitted changes to this item. Withdraw that submission first to make more changes.');
                    if ($open) $rev = self::find($open['id'], true);
                }
            }
            $live = $target !== null ? self::live($kind, $target) : null;
            if ($op !== 'create' && $op !== 'import' && $live === null && $kind !== 'site_settings') throw new HttpError(404, 'This item no longer exists');
            $data = $op === 'delete' ? null : self::cleanData($kind, $target, $b['data'] ?? ($rev['data'] ?? null), $live);
            self::check($kind, $op, $target, $live, $data);
            $title = self::titleOf($kind, $target, $data ?? $live);
            $comment = array_key_exists('comment', $b) ? self::text($b['comment'], 2000) : ($rev['author_comment'] ?? null);
            if ($rev) {
                Db::run('UPDATE content_revisions SET data = ?, title = ?, author_comment = ?, status = ?, history = ? WHERE id = ?', [
                    self::enc($data), $title, $comment, 'draft', self::enc(self::step($rev, 'draft', 'Saved')), $rev['id']]);
                $id = $rev['id'];
            } else {
                $id = Db::uuid();
                Db::run('INSERT INTO content_revisions (id, kind, target_id, section, op, title, base, data, status, author_id, author_comment, history) VALUES (?,?,?,?,?,?,?,?,?,?,?,?)', [
                    $id, $kind, $target, self::sectionFor($kind, $target, $data ?? $live), $op, $title, self::enc(self::forStaff($kind, $target, $live)),
                    self::enc($data), 'draft', $me, $comment, self::enc(self::step(null, 'draft', 'Draft started'))]);
            }
            Trace::link(self::find($id), array_intersect_key($b, ['job_id' => 1, 'tasks' => 1, 'extra' => 1]));
            $out = self::find($id);
            self::touch($out);
            Activity::log(['action' => $rev ? 'draft.update' : 'draft.create', 'section' => $out['section'], 'entity' => $kind, 'entity_id' => $target ?? $id,
                'status' => 'draft', 'new' => self::changesOf($live, $data), 'detail' => ['revision' => $id, 'title' => $title, 'op' => $op]]);
            return $out;
        });
    }

    private static function submit(string $id, mixed $comment, array $b): array
    {
        $out = Db::tx(function () use ($id, $comment, $b) {
            $rev = self::find($id, true);
            if ($rev['author_id'] !== Ctx::uid()) self::deny('This is not your draft');
            if ($rev['kind'] === 'job') self::deny('Hand this work in from the job order');
            self::here($rev);
            if (!in_array($rev['status'], self::OPEN, true)) self::deny($rev['status'] === 'pending' ? 'Already waiting for the administrator' : 'This submission is closed');
            // Permissions may have changed since the draft was saved: check again.
            $live = $rev['target_id'] !== null ? self::live($rev['kind'], $rev['target_id']) : null;
            self::check($rev['kind'], $rev['op'], $rev['target_id'], $live, $rev['data']);
            if ($rev['section'] === 'journal' && $rev['kind'] === 'entries' && $rev['op'] !== 'delete' && !Ctx::isAdmin() && !Ctx::can('journal.submit')) {
                self::deny('You can save Daily Journal drafts, but you do not have permission to submit them. Ask the administrator.');
            }
            $c = $comment !== null ? self::text($comment, 2000) : $rev['author_comment'];
            Db::run("UPDATE content_revisions SET status = 'pending', submitted_at = UTC_TIMESTAMP(6), author_comment = ?, history = ? WHERE id = ?",
                [$c, self::enc(self::step($rev, 'pending', 'Submitted for administrator approval' . ($c ? ': ' . $c : ''))), $id]);
            $answers = $b['answers'] ?? null;
            if (is_array($answers)) $b['tasks'] = array_values(array_unique([...array_map(fn($t) => is_scalar($t) ? (int) $t : 0, is_array($b['tasks'] ?? null) ? $b['tasks'] : []), ...WorkReview::answered($answers)]));
            Trace::link($rev, array_intersect_key($b, ['job_id' => 1, 'tasks' => 1, 'extra' => 1]));
            $was = $live ?? $rev['base'];
            Trace::snapshot($id, self::forStaff($rev['kind'], $rev['target_id'], $was), self::places($rev, $was), $answers);   // the version as it was sent, beside what was there before
            $out = self::find($id);
            self::touch($out, ['submitted'], $c);
            return $out;
        });
        Activity::log(['action' => 'draft.submit', 'section' => $out['section'], 'entity' => $out['kind'], 'entity_id' => $out['target_id'] ?? $out['id'],
            'status' => 'pending', 'detail' => ['revision' => $out['id'], 'title' => $out['title'], 'op' => $out['op']]]);
        $who = Db::value('SELECT full_name FROM profiles WHERE id = ?', [Ctx::uid()]) ?: 'A team member';
        $t = Trace::of($out);
        $page = WorkReview::latest($out['id']);
        $from = ($out['round'] > 1 ? 'Sent again after changes' : ($t['group'] ? 'Group submission, ' . $t['group']['code'] : 'Waiting for your approval'));
        $body = "$who ({$t['person']['code']}) submitted {$t['code']} for approval" . ($t['job'] ? ' for ' . $t['job']['code'] : '') . ". Review page: {$page['code']}.";
        foreach (Db::all("SELECT id FROM profiles WHERE role = 'admin' AND is_active = 1") as $a) {
            Ctx::asService(fn() => Hooks::notify($a['id'], "$from: " . ($out['title'] ?? 'a change'), $body, 'admin/review.html#' . $page['key']));
        }
        // Whoever gave the job order follows the work too, and decides about it when the administrator allows that (jobs.approve).
        $giver = $t['job'] ? Db::value("SELECT j.created_by FROM job_orders j JOIN profiles p ON p.id = j.created_by WHERE j.id = ? AND p.role <> 'admin' AND p.is_active = 1", [$t['job']['id']]) : null;
        if ($giver !== null && $giver !== Ctx::uid()) Ctx::asService(fn() => Notify::user($giver, 'review.submitted', "$from: " . ($out['title'] ?? 'a change'), $body, WorkReview::link($out['id'], $giver), 'content_revisions', $out['id']));
        Ctx::asService(fn() => Hooks::notify(Ctx::uid(), 'Submitted for approval: ' . ($out['title'] ?? 'your change'), "Your submission {$t['code']} was sent for review. Its review page is {$page['code']}.", 'admin/review.html#' . $page['key']));
        TeamChat::submitted($out);   // also in Messages, in their conversation with the administrator
        $changes = $out['op'] === 'update' && !Design::isKey((string) $out['target_id']) ? self::fieldChanges($out['base'], $out['data']) : [];
        Notify::approval('review.submitted', 'Waiting for your approval: ' . ($out['title'] ?? 'a change'), [
            ['Submission', $t['code']], ['Review page', $page['code']], ['Submitted by', "$who ({$t['person']['code']})"], ['Group', $t['group'] ? $t['group']['code'] . ', ' . $t['group']['name'] : ''], ['Job order', $t['job'] ? $t['job']['code'] . ', ' . $t['job']['title'] : ''], ['Place', str_replace(' > ', ' › ', $t['place'])], ['Section', Access::CATALOG[$out['section']][0] ?? $out['section']],
            ['Request', ['create' => 'Something new', 'update' => 'Changes', 'delete' => 'Delete this item', 'import' => 'Import starter content'][$out['op']] ?? $out['op']],
            ['Their note', $out['author_comment'] ?? ''], ['Changed without being asked', $out['extra'] ?? '']], $changes, 'admin/review.html#' . $page['key'], 'Open the review page', 'content_revisions', $out['id']);
        return $out + ['code' => $t['code'], 'review' => $page];
    }

    /** Throw away one's own draft. Daily Journal drafts need "Delete their own drafts". */
    public static function discard(string $id): array
    {
        $r = self::find($id);
        if ($r['section'] === 'journal' && !Ctx::isAdmin() && !Ctx::can('journal.delete_own')) self::deny('You do not have permission to delete Daily Journal drafts');
        return self::ownStep($id, self::OPEN, 'discarded', 'draft.discard', 'Draft discarded');
    }

    /** Bring back an own draft that was deleted. */
    private static function recover(string $id): array
    {
        $r = self::find($id);
        if ($r['status'] === 'discarded' && $r['target_id'] !== null && Db::value("SELECT 1 FROM content_revisions WHERE author_id = ? AND kind = ? AND target_id = ? AND status IN ('draft', 'changes_requested', 'withdrawn', 'pending')", [$r['author_id'], $r['kind'], $r['target_id']])) throw new HttpError(409, 'You already have a newer draft of this item. Finish or delete that one first.');
        return self::ownStep($id, ['discarded'], 'draft', 'draft.recover', 'Deleted draft brought back');
    }

    private static function here(array $r): void
    {
        if (Jobs::gone($r['job_id'] ?? null)) throw new HttpError(409, 'The administrator deleted the job order of this work. Nothing can be done for it now.');
    }

    /** The status of the person's part in the job order this work is for, when it changed. Inside the transaction. */
    private static function touch(array $rev, array $via = [], ?string $note = null): void
    {
        if (($rev['job_id'] ?? null) !== null) JobRecord::touch($rev['job_id'], $rev['author_id'], $via, $note, $rev['id']);
    }

    /** Withdraw or discard one of the caller's own drafts. */
    private static function ownStep(string $id, array $from, string $to, string $action, string $note): array
    {
        $out = Db::tx(function () use ($id, $from, $to, $note) {
            $rev = self::find($id, true);
            if ($rev['author_id'] !== Ctx::uid()) self::deny('This is not your draft');
            if ($rev['kind'] === 'job') self::deny('This work belongs to a job order');
            self::here($rev);
            if (!in_array($rev['status'], $from, true)) self::deny('This draft cannot be changed now');
            if ($rev['status'] === 'pending') Trace::decided($id, 'withdrawn', null);
            Db::run('UPDATE content_revisions SET status = ?, history = ? WHERE id = ?', [$to, self::enc(self::step($rev, $to, $note)), $id]);
            $out = self::find($id);
            self::touch($out, [], $note);
            return $out;
        });
        Activity::log(['action' => $action, 'section' => $out['section'], 'entity' => $out['kind'], 'entity_id' => $out['target_id'] ?? $out['id'],
            'status' => $to, 'detail' => ['revision' => $out['id'], 'title' => $out['title'], 'code' => Trace::code('sub', $out['no'])]]);
        return $out;
    }

    // ==================================================== administrator ==
    public static function review(): never
    {
        Ctx::requireUser();
        if (!Ctx::isAdmin()) self::deny('Only the administrator can review, approve and publish');
        $b = Http::json();
        $id = (string) ($b['id'] ?? '');
        match ((string) ($b['action'] ?? '')) {
            'list' => Http::send(self::listAll($b)),
            'direct' => Http::send(Activity::direct($b)),
            'count' => Http::send(['pending' => (int) Db::value("SELECT COUNT(*) FROM content_revisions r WHERE status = 'pending' AND " . self::HERE)]),
            'get' => Http::send(self::detail($id)),
            'approve' => Http::send(['revision' => self::approve($id, $b)]),
            'changes' => Http::send(['revision' => self::decide($id, 'changes_requested', $b['feedback'] ?? null, 'review.changes', 'Changes requested')]),
            'reject' => Http::send(['revision' => self::decide($id, 'rejected', $b['feedback'] ?? null, 'review.reject', 'Rejected')]),
            'accept' => Http::send(['revision' => self::accept($id, $b['feedback'] ?? null)]),
            'store' => Http::send(['revision' => self::store($id, $b)]),
            'reopen' => Http::send(['revision' => self::reopen($id, $b['feedback'] ?? null)]),
            'admin_draft' => Http::send(['revision' => self::adminDraft($id, $b)]),
            'versions' => Http::send(self::versions((string) ($b['kind'] ?? ''), (string) ($b['target_id'] ?? ''))),
            'deleted' => Http::send(self::deleted()),
            'restore' => Http::send(self::restore((int) ($b['version_id'] ?? 0))),
            default => throw new HttpError(400, 'Unknown action'),
        };
    }

    private static function listAll(array $b): array
    {
        $sql = 'SELECT r.*, p.full_name AS author_name, u.email AS author_email, p.staff_type AS author_type, p.role AS author_role
                FROM content_revisions r LEFT JOIN profiles p ON p.id = r.author_id LEFT JOIN users u ON u.id = r.author_id WHERE ' . self::HERE;
        $p = [];
        $statuses = array_values(array_filter((array) ($b['status'] ?? ['pending', 'admin_draft', 'changes_requested']), 'is_string'));
        if ($statuses && !in_array('all', $statuses, true)) { $sql .= ' AND r.status IN (' . implode(',', array_fill(0, count($statuses), '?')) . ')'; array_push($p, ...$statuses); }
        else $sql .= " AND r.status <> 'draft'";   // unsent drafts are the author's own work in progress
        if (!empty($b['section'])) { $sql .= ' AND r.section = ?'; $p[] = (string) $b['section']; }
        if (!empty($b['author'])) { $sql .= ' AND r.author_id = ?'; $p[] = (string) $b['author']; }
        $rows = Db::all($sql . ' ORDER BY COALESCE(r.submitted_at, r.updated_at) DESC LIMIT 300', $p);
        $codes = ['g' => [], 'j' => []];
        foreach ($rows as $r) { if ($r['group_id']) $codes['g'][$r['group_id']] ??= Trace::group($r['group_id']); if ($r['job_id']) $codes['j'][$r['job_id']] ??= Jobs::brief($r['job_id']); }
        return array_map(function ($r) use ($codes) {
            $o = self::out($r);
            $o['changed'] = $r['op'] === 'update' && !Design::isKey((string) $r['target_id']) ? array_column(self::fieldChanges($o['base'], $o['data']), 'label') : [];
            unset($o['base'], $o['data']);
            foreach (['author_name', 'author_email', 'author_type', 'author_role'] as $k) $o[$k] = $r[$k];
            return $o + ['code' => Trace::code('sub', $r['no']), 'state' => Trace::state($r), 'author_code' => Trace::personCode($r['author_id']), 'group' => $codes['g'][$r['group_id'] ?? ''] ?? null, 'job' => $codes['j'][$r['job_id'] ?? ''] ?? null,
                'page' => (int) $r['round'] ? WorkReview::latest($r['id']) : null, 'draft_code' => $r['status'] === 'stored' ? Trace::code('drf', Trace::current($r['id'])['no'] ?? null) : null];
        }, $rows);
    }

    /** The administrator looks at waiting work: "Under administrator review" from now on. */
    public static function opened(array $r): array
    {
        if ($r['status'] !== 'pending' || $r['opened_at'] !== null) return $r;
        $r = self::find($r['id']);
        Db::run('UPDATE content_revisions SET opened_at = UTC_TIMESTAMP(6), opened_by = ?, history = ?, updated_at = updated_at WHERE id = ?', [Ctx::uid(), self::enc(self::step($r, 'review', 'Opened by the administrator')), $r['id']]);
        return self::find($r['id']);
    }

    /** A decision taken on the review page. Who may take it was checked there (WorkReview::decide). */
    public static function decideFor(string $how, string $id, ?string $text): void
    {
        match ($how) {
            'approve' => self::accept($id, $text), 'changes' => self::decide($id, 'changes_requested', $text, 'review.changes', 'Changes requested'), 'reject' => self::decide($id, 'rejected', $text, 'review.reject', 'Rejected'),
            'store' => self::store($id, []), 'publish' => self::approve($id, ['feedback' => $text]),
        };
    }

    private static function detail(string $id): array
    {
        $r = self::opened(self::find($id));
        if ($r['kind'] === 'job' && is_array($r['data'])) $r['data']['files'] = Jobs::links($r['data']['files'] ?? []);
        $a = Db::one('SELECT p.full_name, p.staff_type, p.role, p.designation, u.email FROM users u LEFT JOIN profiles p ON p.id = u.id WHERE u.id = ?', [$r['author_id']]);
        $live = $r['target_id'] !== null ? self::live($r['kind'], $r['target_id']) : null;
        $others = $r['target_id'] !== null ? array_map(fn($x) => array_diff_key(self::out($x), ['base' => 1]),
            Db::all("SELECT * FROM content_revisions WHERE kind = ? AND target_id = ? AND id <> ? AND status <> 'draft' ORDER BY created_at DESC LIMIT 30", [$r['kind'], $r['target_id'], $id])) : [];
        [$before, $after] = self::sides($r, $live);
        $reviewer = $r['reviewed_by'] ? Db::value('SELECT full_name FROM profiles WHERE id = ?', [$r['reviewed_by']]) : null;
        return [
            'revision' => $r, 'live' => $live, 'before' => $before, 'after' => $after, 'names' => Activity::names([$before, $after]),
            // The live version changed after the draft was started (someone else published in between).
            'stale' => $r['op'] === 'update' && $r['base'] !== null && $live !== null && Store::diff(self::strip($r['base']), self::strip(self::forStaff($r['kind'], $r['target_id'], $live) ?? [])) !== [],
            'author' => ['name' => $a['full_name'] ?? null, 'email' => $a['email'] ?? null, 'type' => ($a['role'] ?? '') === 'admin' ? 'administrator' : ($a['staff_type'] ?? 'employee'), 'designation' => $a['designation'] ?? null],
            'reviewer' => $reviewer, 'page' => (int) $r['round'] ? WorkReview::latest($id) : null, 'previous' => $others, 'trace' => Trace::of($r),
            'versions' => $r['target_id'] !== null ? self::versions($r['kind'], $r['target_id']) : [],
        ];
    }

    /**
     * The whole item before and after this submission (null: it does not exist on that side).
     * Waiting work is compared with the website now; published work with the version it replaced, so the comparison stays true later.
     */
    private static function sides(array $r, mixed $live): array
    {
        if ($r['kind'] === 'import' || $r['kind'] === 'job') return [null, null];
        $before = $r['op'] === 'create' ? null : (in_array($r['status'], ['pending', 'admin_draft', 'changes_requested', 'accepted', 'stored'], true) ? ($live ?? $r['base']) : ($r['base'] ?? $live));
        $after = $r['data'];
        if ($r['status'] === 'approved' && $r['published_version_id']) {
            $v = Db::one('SELECT * FROM content_versions WHERE id = ?', [$r['published_version_id']]);
            $old = Db::one('SELECT * FROM content_versions WHERE kind = ? AND target_id = ? AND id < ? ORDER BY id DESC LIMIT 1', [$r['kind'], (string) $r['target_id'], $r['published_version_id']]);
            if ($r['op'] !== 'create' && $old) $before = self::vout($old)['data'];
            if ($v && $r['op'] !== 'delete') $after = self::vout($v)['data'];
        }
        if ($r['op'] === 'delete') return [$before, null];
        if ($r['kind'] !== 'site_settings' && is_array($after)) $after = $after + (is_array($before) ? $before : []);
        return [$before, $after];
    }

    /** The fields a change touches, in plain words: [{label, before, after}]. Fields the draft does not carry are unchanged. */
    private static function fieldChanges(mixed $base, mixed $data): array
    {
        $a = self::flatten($base);
        $out = [];
        foreach (self::flatten($data) as $k => $v) {
            $was = $a[$k] ?? '';
            if ($was === $v) continue;
            $label = preg_replace('/^data (?=.)/', '', trim(preg_replace('/[._\s]+/', ' ', preg_replace_callback('/\.(\d+)(?=\.|$)/', fn($m) => ' ' . ((int) $m[1] + 1), $k))));
            $out[] = ['label' => ucfirst($label), 'before' => $was, 'after' => $v];
        }
        return $out;
    }

    private static function flatten(mixed $v, string $at = ''): array
    {
        if (is_array($v)) {
            $out = [];
            foreach ($v as $k => $x) if (!in_array($k, ['id', 'created_at', 'updated_at', 'author_id'], true)) $out += self::flatten($x, $at === '' ? (string) $k : "$at.$k");
            return $out;
        }
        if (is_bool($v)) $v = $v ? 'Yes' : 'No';
        elseif (is_int($v) && str_ends_with($at, '_paise')) $v = '₹' . number_format($v / 100, 2);
        $s = trim(html_entity_decode(strip_tags(preg_replace('#<(br|/p|/li|/h\d)[^>]*>#i', ' ', (string) $v)), ENT_QUOTES | ENT_HTML5));
        return [preg_replace('/_paise$/', '', $at) => $s];
    }

    /** Approve & publish: the only way staff work reaches the public website. */
    private static function approve(string $id, array $b): array
    {
        $tell = null;
        $out = Db::tx(function () use ($id, $b, &$tell) {
            $rev = self::find($id, true);
            if ($rev['kind'] === 'job') self::deny('Work of a job order is approved, not published');
            if (!in_array($rev['status'], ['pending', 'admin_draft', 'changes_requested', 'accepted', 'stored'], true)) self::deny('Only submitted work can be approved');
            $data = $rev['data'];
            if ($rev['status'] === 'stored' && $rev['op'] !== 'delete' && ($d = Trace::current($id))) $data = $d['data'];   // the approved draft as it is now
            if (array_key_exists('data', $b) && $rev['op'] !== 'delete') {
                $live = $rev['target_id'] !== null ? self::live($rev['kind'], $rev['target_id']) : null;
                $data = self::cleanData($rev['kind'], $rev['target_id'], $b['data'], $live, true);   // the administrator corrected it before publishing
            }
            [$target, $versionId] = self::publish($rev, $data);
            Trace::decided($id, 'approved', null);
            Trace::published($id, $data);
            $tell = Jobs::finish($rev, 'Published on the website');
            $note = self::text($b['feedback'] ?? null, 2000);
            Db::run("UPDATE content_revisions SET status = 'approved', data = ?, target_id = ?, reviewed_by = ?, reviewed_at = UTC_TIMESTAMP(6), published_version_id = ?, admin_feedback = COALESCE(?, admin_feedback), history = ? WHERE id = ?",
                [self::enc($data), $target, Ctx::uid(), $versionId, $note, self::enc(self::step($rev, 'approved', 'Approved & published' . ($note ? ': ' . $note : ''))), $id]);
            $out = self::find($id);
            self::touch($out, ['approved'], $note);
            return $out;
        });
        Activity::log(['action' => 'review.approve', 'section' => $out['section'], 'entity' => $out['kind'], 'entity_id' => $out['target_id'] ?? $out['id'],
            'status' => 'approved', 'detail' => ['revision' => $out['id'], 'title' => $out['title'], 'op' => $out['op'], 'author' => $out['author_id'], 'version' => $out['published_version_id']]]);
        Ctx::asService(fn() => Notify::user($out['author_id'], 'review.approved', 'Approved and published: ' . ($out['title'] ?? 'your change'), $out['admin_feedback'], self::link($out), 'content_revisions', $out['id']));
        if ($tell) $tell();
        return $out + ['job_done' => $tell !== null];
    }

    private static function decide(string $id, string $status, mixed $feedback, string $action, string $note): array
    {
        $fb = self::text($feedback, 4000);
        if ($status === 'changes_requested' && $fb === null) throw new HttpError(400, 'Write what needs to be corrected');
        $rev = self::find($id);
        if ($rev['kind'] === 'job') { Jobs::decide($rev, $status === 'rejected' ? 'rejected' : 'returned', $fb); return self::find($id); }
        $out = Db::tx(function () use ($id, $status, $fb, $note) {
            $rev = self::find($id, true);
            if (!in_array($rev['status'], ['pending', 'admin_draft', 'changes_requested', 'accepted'], true)) self::deny('This submission is not waiting for review');
            Trace::decided($id, $status, $fb);
            Db::run('UPDATE content_revisions SET status = ?, admin_feedback = ?, reviewed_by = ?, reviewed_at = UTC_TIMESTAMP(6), history = ? WHERE id = ?',
                [$status, $fb, Ctx::uid(), self::enc(self::step($rev, $status, $note . ($fb ? ': ' . $fb : ''))), $id]);
            $out = self::find($id);
            self::touch($out, [], $fb);
            return $out;
        });
        Activity::log(['action' => $action, 'section' => $out['section'], 'entity' => $out['kind'], 'entity_id' => $out['target_id'] ?? $out['id'],
            'status' => $status, 'detail' => ['revision' => $out['id'], 'title' => $out['title'], 'feedback' => $fb, 'author' => $out['author_id']]]);
        $title = $status === 'rejected' ? 'Not approved: ' : 'Changes requested: ';
        Ctx::asService(fn() => Notify::user($out['author_id'], 'review.' . $status, $title . ($out['title'] ?? 'your change'), $fb, self::link($out), 'content_revisions', $out['id']));
        return $out;
    }

    /** Where a person reads what happened with their submission. */
    private static function link(array $r): string { return WorkReview::link($r['id'], $r['author_id']); }

    /** Approve the work. Nothing is published and no draft is made: what happens with it is a separate decision. */
    private static function accept(string $id, mixed $feedback): array
    {
        $fb = self::text($feedback, 4000);
        $rev = self::find($id);
        if ($rev['kind'] === 'job') { Jobs::decide($rev, 'completed', $fb); return self::find($id); }
        if ($rev['op'] === 'delete' || $rev['kind'] === 'import') throw new HttpError(400, 'This request can only be carried out or rejected');
        $out = Db::tx(function () use ($id, $fb) {
            $rev = self::find($id, true);
            if (!in_array($rev['status'], ['pending', 'admin_draft', 'changes_requested'], true)) self::deny('This submission is not waiting for review');
            Db::run("UPDATE content_revisions SET status = 'accepted', admin_feedback = COALESCE(?, admin_feedback), reviewed_by = ?, reviewed_at = UTC_TIMESTAMP(6), history = ? WHERE id = ?",
                [$fb, Ctx::uid(), self::enc(self::step($rev, 'accepted', 'Approved' . ($fb ? ': ' . $fb : ''))), $id]);
            Trace::decided($id, 'accepted', $fb);
            $out = self::find($id);
            self::touch($out, [], $fb);
            return $out;
        });
        Activity::log(['action' => 'review.accept', 'section' => $out['section'], 'entity' => $out['kind'], 'entity_id' => $out['target_id'] ?? $out['id'], 'status' => 'accepted', 'detail' => ['revision' => $out['id'], 'title' => $out['title'], 'author' => $out['author_id']]]);
        Ctx::asService(fn() => Notify::user($out['author_id'], 'review.accepted', 'Approved: ' . ($out['title'] ?? 'your change'), trim(($fb ?? '') . "\nYour work is approved. The administrator decides when it is used."), self::link($out), 'content_revisions', $out['id']));
        return $out;
    }

    /** Save approved work as a draft, in the drafts of the place it was made in; a draft that exists gets a new version. */
    private static function store(string $id, array $b): array
    {
        $new = false;
        $draft = null;
        $tell = null;
        $out = Db::tx(function () use ($id, $b, &$new, &$draft, &$tell) {
            $rev = self::find($id, true);
            if (!in_array($rev['status'], ['accepted', 'stored'], true)) self::deny('Approve the work first. Then it can be saved as a draft.');
            $given = array_key_exists('data', $b) && $rev['kind'] !== 'job';
            $data = $given ? self::cleanData($rev['kind'], $rev['target_id'], $b['data'], $rev['target_id'] !== null ? self::live($rev['kind'], $rev['target_id']) : null, true) : $rev['data'];
            if ($rev['status'] === 'stored') {
                if (!$given) throw new HttpError(409, 'This work is already saved as a draft');
                $d = Trace::current($id) ?? throw new HttpError(409, 'This draft was removed');
                Trace::changed($d, $data);
                if ($d['saved_id']) DesignLibrary::replace($d['saved_id'], $data);
                return $rev;
            }
            $new = true;
            $draft = Trace::store($rev, $rev['data'], null);
            if ($given && ($d = Trace::current($id))) { Trace::changed($d, $data); if ($d['saved_id']) DesignLibrary::replace($d['saved_id'], $data); }
            Db::run("UPDATE content_revisions SET status = 'stored', history = ? WHERE id = ?", [self::enc(self::step($rev, 'stored', 'Saved as a draft: ' . $draft['code'])), $id]);
            $tell = Jobs::finish($rev, 'Approved and saved as a draft, ' . $draft['code']);
            $out = self::find($id);
            self::touch($out, [], $draft['code']);
            return $out;
        });
        if ($new) {
            Activity::log(['action' => 'review.store', 'section' => $out['section'], 'entity' => $out['kind'], 'entity_id' => $out['target_id'] ?? $out['id'], 'status' => 'stored', 'detail' => ['revision' => $out['id'], 'title' => $out['title'], 'code' => $draft['code'], 'author' => $out['author_id']]]);
            Ctx::asService(fn() => Notify::user($out['author_id'], 'review.stored', 'Saved as a draft: ' . ($out['title'] ?? 'your change'), "Your approved work is kept as {$draft['code']} in " . str_replace(' > ', ' › ', $draft['place']) . '.', self::link($out), 'content_revisions', $out['id']));
            if ($tell) $tell();
        }
        return $out + ['draft' => $draft, 'job_done' => $tell !== null];
    }

    /** Open approved work again: the draft stays where it is, and the person goes on from its newest version. Their job order is open again too. */
    private static function reopen(string $id, mixed $feedback): array
    {
        $fb = self::text($feedback, 4000) ?? throw new HttpError(400, 'Write what still has to be done');
        $out = Db::tx(function () use ($id, $fb) {
            $rev = self::reopenWork($id, $fb);
            if ($rev['job_id'] !== null) Jobs::reopened($rev['job_id'], $rev['author_id'], $fb);
            self::touch($rev, [], $fb);
            return $rev;
        });
        Ctx::asService(fn() => Notify::user($out['author_id'], 'review.reopened', 'Opened again: ' . ($out['title'] ?? 'your work'), $fb, self::link($out), 'content_revisions', $out['id']));
        return $out;
    }

    /** The submission behind an approved draft is with its author again. Also used by the job order ($job, $person: it has to belong to them). */
    public static function reopenWork(string $id, string $fb, ?string $job = null, ?string $person = null): array
    {
        if (!Ctx::isAdmin()) self::deny('Only the administrator opens approved work again');
        $rev = self::find($id, true);
        $d = Trace::current($id);
        if ($rev['status'] !== 'stored' || !$d || ($job !== null && ($rev['job_id'] !== $job || $rev['author_id'] !== $person))) throw new HttpError(409, 'Only work that is saved as a draft can be opened again');
        if ($rev['target_id'] !== null && $rev['kind'] !== 'job' && Db::value("SELECT 1 FROM content_revisions WHERE author_id = ? AND kind = ? AND target_id = ? AND id <> ? AND status IN ('draft', 'changes_requested', 'withdrawn', 'pending')", [$rev['author_id'], $rev['kind'], $rev['target_id'], $id])) throw new HttpError(409, 'This person already works on another change of the same item. Decide about that one first.');
        Db::run("UPDATE content_revisions SET status = 'changes_requested', data = ?, admin_feedback = ?, reviewed_by = ?, reviewed_at = UTC_TIMESTAMP(6), history = ? WHERE id = ?",
            [self::enc($d['data']), $fb, Ctx::uid(), self::enc(self::step($rev, 'changes_requested', 'Opened again: ' . $fb)), $id]);
        Activity::log(['action' => 'review.reopen', 'section' => $rev['section'], 'entity' => $rev['kind'], 'entity_id' => $rev['target_id'] ?? $id, 'status' => 'changes_requested', 'detail' => ['revision' => $id, 'title' => $rev['title'], 'feedback' => $fb, 'author' => $rev['author_id']]]);
        return self::find($id);
    }

    /** What a submission touches: the sections of a page design, or the fields of a record. */
    private static function places(array $rev, mixed $was): array
    {
        if ($rev['op'] === 'delete') return [['id' => '', 'label' => 'The whole item (asked to delete it)']];
        if ($rev['kind'] === 'site_settings' && Design::isKey((string) $rev['target_id'])) return Trace::designPlaces($was, $rev['data']);
        if ($was === null || $rev['op'] !== 'update') return [];
        return array_map(fn($c) => ['id' => 'field', 'label' => $c['label']], array_slice(self::fieldChanges($was, $rev['data']), 0, 40));
    }

    /** The administrator corrects a submission that is still being looked at. Once approved, the same button saves the draft. */
    private static function adminDraft(string $id, array $b): array
    {
        $rev = self::find($id);
        if ($rev['kind'] === 'job') self::deny('Work of a job order is not changed here');
        if (in_array($rev['status'], ['accepted', 'stored'], true)) return self::store($id, $b);
        $out = Db::tx(function () use ($id, $b) {
            $rev = self::find($id, true);
            if (!in_array($rev['status'], ['pending', 'admin_draft', 'changes_requested'], true)) self::deny('This submission is not waiting for review');
            $data = $rev['data'];
            if (array_key_exists('data', $b) && $rev['op'] !== 'delete') {
                $live = $rev['target_id'] !== null ? self::live($rev['kind'], $rev['target_id']) : null;
                $data = self::cleanData($rev['kind'], $rev['target_id'], $b['data'], $live, true);
            }
            Db::run("UPDATE content_revisions SET status = 'admin_draft', data = ?, reviewed_by = ?, reviewed_at = UTC_TIMESTAMP(6), history = ? WHERE id = ?",
                [self::enc($data), Ctx::uid(), self::enc(self::step($rev, 'admin_draft', 'Saved as administrator draft')), $id]);
            $out = self::find($id);
            self::touch($out);
            return $out;
        });
        Activity::log(['action' => 'review.admin_draft', 'section' => $out['section'], 'entity' => $out['kind'], 'entity_id' => $out['target_id'] ?? $out['id'],
            'status' => 'admin_draft', 'detail' => ['revision' => $out['id'], 'title' => $out['title']]]);
        return $out;
    }

    // ---------------------------------------------------------- publish --
    /** Apply a draft to the live tables. Returns [target id, version id]. */
    private static function publish(array $rev, mixed $data): array
    {
        $kind = $rev['kind'];
        $op = $rev['op'];
        if ($kind === 'import') return [null, null];   // the administrator's browser runs the import, then approves
        return Ctx::asService(function () use ($kind, $op, $rev, $data) {
            $target = $rev['target_id'];
            $live = $target !== null ? self::live($kind, $target) : null;
            if ($op === 'delete') {
                if ($live === null) throw new HttpError(409, 'This item was already deleted');
                self::ensureOriginal($kind, $target, $live);
                self::deleteRow($kind, $target);
                return [$target, self::version($kind, $target, $live, 'deleted', $rev['id'])];
            }
            if ($kind === 'site_settings') {
                $value = $data;
                if ($target === 'tax') $value = self::keepBank(is_array($value) ? $value : [], is_array($live) ? $live : []);
                if ($live !== null) self::ensureOriginal($kind, $target, $live);
                self::putSetting($target, $value);
                return [$target, self::version($kind, $target, self::live($kind, $target), 'published', $rev['id'])];
            }
            $row = is_array($data) ? $data : [];
            if (in_array($kind, ['entries', 'artworks', 'artwork_categories', 'artwork_series', 'collaborators', 'courses'], true) && !in_array($row['status'] ?? '', ['published', 'scheduled', 'closed'], true)) $row['status'] = 'published';
            // A requested publication date (Daily Journal "Schedule publication"): published automatically then.
            $when = $kind === 'entries' && is_array($row['data'] ?? null) ? ($row['data']['schedule_at'] ?? null) : null;
            if ($when && ($row['status'] ?? '') === 'published' && strtotime((string) $when) > time()) { $row['status'] = 'scheduled'; $row['publish_at'] = Db::isoOut(Db::utc((string) $when)); }
            if ($kind === 'entries' && ($row['status'] ?? '') === 'published' && empty($row['publish_at'])) $row['publish_at'] = Db::now();
            if ($op === 'create' || $live === null) {
                if ($kind === 'entries') $row['author_id'] = $rev['author_id'];
                $row['id'] = $target ?? Db::uuid();
                // Two people may have chosen the same web address while drafting: keep both, the later one gets -2, -3…
                if (in_array($kind, ['entries', 'artworks', 'artwork_categories', 'artwork_series', 'collaborators', 'courses', 'services', 'service_categories'], true) && !empty($row['slug']) && is_string($row['slug'])) {
                    $base = $row['slug'];
                    $taken = fn($s) => $kind === 'entries'
                        ? Db::value('SELECT 1 FROM entries WHERE collection = ? AND slug = ?', [(string) ($row['collection'] ?? ''), $s])
                        : Db::value("SELECT 1 FROM `$kind` WHERE slug = ?", [$s]);
                    for ($i = 2; $taken($row['slug']) && $i < 100; $i++) $row['slug'] = mb_substr($base, 0, 90) . '-' . $i;
                }
                $stored = Store::insert($kind, $row);
                $target = (string) $stored['id'];
                return [$target, self::version($kind, $target, self::live($kind, $target), 'published', $rev['id'])];
            }
            self::ensureOriginal($kind, $target, $live);
            Store::update($kind, $target, $row);
            return [$target, self::version($kind, $target, self::live($kind, $target), 'published', $rev['id'])];
        });
    }

    // --------------------------------------------------------- versions --
    private static function versions(string $kind, string $target): array
    {
        if ($kind === '' || $target === '') throw new HttpError(400, 'Which item?');
        $rows = Db::all('SELECT v.*, p.full_name AS actor_name FROM content_versions v LEFT JOIN profiles p ON p.id = v.actor_id WHERE v.kind = ? AND v.target_id = ? ORDER BY v.id DESC LIMIT 100', [$kind, $target]);
        return array_map(fn($r) => self::vout($r), $rows);
    }

    /** Content deleted from the administration panel that can still be recovered. */
    private static function deleted(): array
    {
        $rows = Db::all("SELECT v.*, p.full_name AS actor_name FROM content_versions v LEFT JOIN profiles p ON p.id = v.actor_id
                         WHERE v.action = 'deleted' AND v.id = (SELECT MAX(x.id) FROM content_versions x WHERE x.kind = v.kind AND x.target_id = v.target_id)
                         ORDER BY v.id DESC LIMIT 200");
        return array_values(array_filter(array_map(fn($r) => self::vout($r), $rows), fn($v) => self::live($v['kind'], $v['target_id']) === null));
    }

    /** Put an earlier version back on the live website (administrator only). */
    private static function restore(int $versionId): array
    {
        $out = Db::tx(function () use ($versionId) {
            $v = Db::one('SELECT * FROM content_versions WHERE id = ? FOR UPDATE', [$versionId]);
            if (!$v) throw new HttpError(404, 'Version not found');
            $v = self::vout($v);
            if ($v['data'] === null) throw new HttpError(400, 'This version has no content to restore');
            return Ctx::asService(function () use ($v) {
                $kind = $v['kind'];
                $target = $v['target_id'];
                $live = self::live($kind, $target);
                if ($live !== null) self::ensureOriginal($kind, $target, $live);
                if ($kind === 'site_settings') {
                    self::putSetting($target, $v['data']);
                } else {
                    $row = self::strip($v['data']);
                    if ($live === null) { $row['id'] = $target; Store::insert($kind, $row); }
                    else Store::update($kind, $target, $row);
                }
                $new = self::version($kind, $target, self::live($kind, $target), 'restored', null, $v['id']);
                return ['version_id' => $new, 'kind' => $kind, 'target_id' => $target, 'title' => $v['title'], 'section' => $v['section'], 'from' => $v['id'], 'was_deleted' => $live === null];
            });
        });
        Activity::log(['action' => 'version.restore', 'section' => $out['section'], 'entity' => $out['kind'], 'entity_id' => $out['target_id'],
            'detail' => ['title' => $out['title'], 'restored_version' => $out['from'], 'recovered' => $out['was_deleted']]]);
        return $out;
    }

    /** Record a version. $note: the version it was restored from. */
    private static function version(string $kind, string $target, mixed $data, string $action, ?string $revisionId, ?int $from = null): int
    {
        $title = self::titleOf($kind, $target, $data);
        Db::run('INSERT INTO content_versions (kind, target_id, section, title, data, action, revision_id, actor_id) VALUES (?,?,?,?,?,?,?,?)', [
            $kind, $target, self::sectionFor($kind, $target, $data), $title, self::enc($from !== null && is_array($data) ? $data + ['_restored_from' => $from] : $data),
            $action, $revisionId, Ctx::uid()]);
        return (int) Db::pdo()->lastInsertId();
    }

    /** Before the first recorded change, keep what was there (content made before version history existed). */
    private static function ensureOriginal(string $kind, string $target, mixed $live): void
    {
        if (Db::value('SELECT 1 FROM content_versions WHERE kind = ? AND target_id = ? LIMIT 1', [$kind, $target])) return;
        Db::run("INSERT INTO content_versions (kind, target_id, section, title, data, action, actor_id) VALUES (?,?,?,?,?,'original',NULL)", [
            $kind, $target, self::sectionFor($kind, $target, $live), self::titleOf($kind, $target, $live), self::enc($live)]);
    }

    // ===================================================== permissions ==
    /** May the caller propose this change? The same per-action rules as a direct write, without publishing. */
    private static function check(string $kind, string $op, ?string $target, mixed $live, mixed $data): void
    {
        if (Ctx::isAdmin()) return;
        $row = is_array($data) ? $data : [];
        switch ($kind) {
            case 'entries':
                $c = Access::entryCat($live ?? $row);
                if ($op === 'create') {
                    Access::checkInsert('entries', ['status' => 'draft'] + $row + ['author_id' => Ctx::uid()]);
                } elseif ($op === 'delete') {
                    if (!Ctx::can(Access::deletePerm($c)) || !Access::canEditEntry($live)) self::deny('You do not have permission to delete this');
                    if ($c === 'journal' && ($live['author_id'] ?? null) !== Ctx::uid()) self::deny('You can only ask to remove your own journal entries');
                } else {
                    if (!Access::canEditEntry($live)) self::deny('You do not have permission to edit this');
                    Access::checkUpdate('entries', $live, array_merge($live, $row, ['status' => $live['status'], 'publish_at' => $live['publish_at'] ?? null, 'author_id' => $live['author_id'] ?? null]));
                }
                return;
            case 'artworks':
                if ($op === 'create') {
                    if (!Ctx::can('artworks.create')) self::deny('You do not have permission to add artworks');
                    Access::checkInsert('artworks', ['status' => 'draft'] + $row);
                } elseif ($op === 'delete') {
                    if (!Ctx::can('artworks.delete')) self::deny('You do not have permission to delete artworks');
                } else {
                    Access::checkUpdate('artworks', $live, array_merge($live, $row, ['status' => $live['status'], 'featured' => $live['featured'] ?? false, 'sort' => $live['sort'] ?? 0]));
                }
                return;
            case 'collaborators':
                if ($op === 'create') Access::checkInsert('collaborators', ['status' => 'draft'] + $row);
                elseif ($op === 'delete') { if (!Ctx::can('collaborators.delete')) self::deny('You do not have permission to delete collaborators'); }
                else Access::checkUpdate('collaborators', $live, array_merge($live, $row, ['status' => $live['status'], 'featured' => $live['featured'] ?? false, 'sort' => $live['sort'] ?? 0]));
                return;
            case 'artwork_categories':
            case 'artwork_series':
                if (!Ctx::can('artworks.taxonomy')) self::deny('You do not have permission to manage artwork categories and series');
                return;
            case 'services':
            case 'service_categories':
                if (!Ctx::can('pricing.manage')) self::deny('You do not have permission to edit services and prices');
                return;
            case 'courses':
                if (!Ctx::can('courses.manage')) self::deny('You do not have permission to edit courses');
                return;
            case 'import':
                if (!Ctx::can('web_import.run')) self::deny('You do not have permission to import starter content');
                return;
            case 'site_settings':
                $guard = Access::settingGuard((string) $target);
                if ($guard === null) self::deny('Only the administrator can change this setting');
                [$cat, $act] = $guard;
                if ($op !== 'update') self::deny('Website sections can only be edited');
                if (!Ctx::can("$cat.$act")) self::deny('You do not have permission to edit ' . Access::CATALOG[$cat][0] . ($act === 'categories' ? ' categories' : ''));
                if (isset(Access::CATALOG[$cat][2]['media']) && !Ctx::can("$cat.media") && self::files($live) !== self::files($data)) {
                    self::deny('You do not have permission to change images in ' . Access::CATALOG[$cat][0]);
                }
                if (Design::isKey((string) $target)) Design::staffCheck($live, is_array($data) ? $data : [], Design::pageOf((string) $target));   // locked sections, locked theme
                return;
        }
        self::deny('Unknown content');
    }

    /** Image and file references inside a settings value (to see whether a draft changes them). */
    private static function files(mixed $v, string $k = ''): array
    {
        $out = [];
        if (is_array($v)) { foreach ($v as $kk => $x) array_push($out, ...self::files($x, is_string($kk) ? $kk : $k)); return $out; }
        if (is_string($v) && $v !== '' && (preg_match('/(image|portrait|logo|cover|poster|file|photo|hero)/i', $k) || preg_match('/\.(jpe?g|png|webp|svg|gif|pdf)(\?|$)/i', $v))) $out[] = $v;
        sort($out);
        return $out;
    }

    // ============================================================ data ==
    /** The current live row (or settings value) of an item; null when it does not exist. */
    private static function live(string $kind, ?string $target): mixed
    {
        if ($target === null || $kind === 'import') return null;
        if ($kind === 'site_settings') {
            $v = Db::value('SELECT value FROM site_settings WHERE `key` = ?', [$target]);
            return $v === null ? null : json_decode((string) $v, true);
        }
        return Db::find($kind, 'id', $target);
    }

    /** What a non-administrator may see of a live item (bank details removed from the bills settings). */
    private static function forStaff(string $kind, ?string $target, mixed $live): mixed
    {
        if ($kind === 'site_settings' && $target === 'tax' && is_array($live)) foreach (Access::BANK_KEYS as $k) unset($live[$k]);
        return $live;
    }

    /** Only known columns; never ids, timestamps or (for staff) publishing columns. */
    private static function cleanData(string $kind, ?string $target, mixed $data, mixed $live, bool $admin = false): mixed
    {
        if ($kind === 'import') return ['settings' => filter_var(is_array($data) ? ($data['settings'] ?? true) : true, FILTER_VALIDATE_BOOLEAN)];
        if ($kind === 'site_settings') {
            if (!is_array($data)) throw new HttpError(400, 'The section content is missing');
            if ($target === 'tax') foreach (Access::BANK_KEYS as $k) unset($data[$k]);   // bank account, UPI and signature stay administrator-only
            if (Design::isKey((string) $target)) return Design::clean($data, Design::pageOf((string) $target));   // only known section types, colours and safe addresses
            if ($target === Fonts::TYPO_KEY) return Fonts::cleanTypography($data);   // only real weights and styles
            return $data;
        }
        if (!is_array($data) || array_is_list($data)) throw new HttpError(400, 'The draft content is missing');
        $out = [];
        foreach ($data as $k => $v) {
            if (!is_string($k) || !Db::hasColumn($kind, $k) || in_array($k, ['id', 'created_at', 'updated_at'], true)) continue;
            $out[$k] = $v;
        }
        if (!$admin) {
            // Staff never decide publishing; the administrator does when approving.
            foreach (['status', 'publish_at', 'featured', 'sort', 'author_id', 'founders'] as $k) unset($out[$k]);
            if ($kind === 'services' || $kind === 'service_categories') unset($out['is_active']);
        }
        if ($live === null && $kind === 'entries' && empty($out['collection'])) throw new HttpError(400, 'Which collection is this for?');
        return $out;
    }

    private static function putSetting(string $key, mixed $value): void
    {
        Db::run('INSERT INTO site_settings (`key`, value, updated_by) VALUES (?, ?, ?) ON DUPLICATE KEY UPDATE value = VALUES(value), updated_by = VALUES(updated_by), updated_at = UTC_TIMESTAMP(6)',
            [$key, self::enc($value ?? new \stdClass()), Ctx::uid()]);
    }

    private static function keepBank(array $value, array $live): array
    {
        foreach (Access::BANK_KEYS as $k) { unset($value[$k]); if (array_key_exists($k, $live)) $value[$k] = $live[$k]; }
        return $value;
    }

    private static function deleteRow(string $kind, string $target): void
    {
        if ($kind === 'site_settings') Db::run('DELETE FROM site_settings WHERE `key` = ?', [$target]);
        else Db::run("DELETE FROM `$kind` WHERE id = ?", [$target]);
    }

    private static function targetOf(string $table, ?array $row): string
    {
        return (string) ($row[$table === 'site_settings' ? 'key' : 'id'] ?? '');
    }

    private static function sectionFor(string $kind, ?string $target, mixed $row): string
    {
        return match ($kind) {
            'site_settings' => Access::settingCat((string) $target) ?? 'settings',
            'import' => 'web_import',
            default => Activity::sectionOf($kind, is_array($row) ? $row : []),
        };
    }

    private static function titleOf(string $kind, ?string $target, mixed $row): string
    {
        if ($kind === 'site_settings' && Design::isKey((string) $target)) return 'Page design: ' . ucfirst(str_replace(['page:', '-'], ['', ' '], Design::pageOf((string) $target)));
        if ($kind === 'site_settings') { $c = Access::settingCat((string) $target); return $c ? Access::CATALOG[$c][0] : (string) $target; }
        if ($kind === 'import') return self::LABELS['import'];
        $t = is_array($row) ? ($row['title'] ?? $row['name'] ?? null) : null;
        return mb_substr((string) ($t ?: self::LABELS[$kind] ?? $kind), 0, 300);
    }

    /** Only what the draft changes, for the activity log. */
    private static function changesOf(mixed $live, mixed $data): mixed
    {
        if (!is_array($live) || !is_array($data)) return $data;
        $ch = Store::diff($live, $data);
        return $ch ?: null;
    }

    private static function strip(mixed $row): array
    {
        if (!is_array($row)) return [];
        unset($row['created_at'], $row['updated_at'], $row['_restored_from']);
        return $row;
    }

    private static function step(?array $rev, string $status, string $note): array
    {
        $h = is_array($rev['history'] ?? null) ? $rev['history'] : [];
        $h[] = ['at' => gmdate('c'), 'by' => Ctx::uid(), 'status' => $status, 'note' => mb_substr($note, 0, 500)];
        return array_slice($h, -100);
    }

    private static function find(string $id, bool $lock = false): array
    {
        $r = Db::isUuid($id) ? Db::one('SELECT * FROM content_revisions WHERE id = ?' . ($lock ? ' FOR UPDATE' : ''), [$id]) : null;
        if (!$r) throw new HttpError(404, 'Draft not found');
        return self::out($r);
    }

    public static function markPublished(string $id, int $version): void
    {
        $rev = self::find($id, true);
        Db::run("UPDATE content_revisions SET status = 'approved', published_version_id = ?, history = ? WHERE id = ?", [$version, self::enc(self::step($rev, 'approved', 'The draft was published')), $id]);
        $tell = Jobs::finish($rev, 'Published on the website');
        self::touch(self::find($id), ['approved']);
        if ($tell) $tell();
    }

    private static function out(array $r): array
    {
        $r = Db::out('content_revisions', array_intersect_key($r, Db::columns('content_revisions')));
        return $r;
    }

    private static function vout(array $r): array
    {
        $name = $r['actor_name'] ?? null;
        $o = Db::out('content_versions', array_intersect_key($r, Db::columns('content_versions')));
        $o['actor_name'] = $name;
        return $o;
    }

    private static function enc(mixed $v): ?string
    {
        return $v === null ? null : json_encode($v, JSON_UNESCAPED_UNICODE | JSON_PRESERVE_ZERO_FRACTION);
    }

    private static function text(mixed $v, int $max): ?string
    {
        if ($v === null || !is_scalar($v)) return null;
        $s = mb_substr(trim((string) $v), 0, $max);
        return $s === '' ? null : $s;
    }
}
