<?php
// FILE #1074 · API: the review page of submitted work: instructions against the work, pictures, comments, decision · see docs/FILE-MAP.md
declare(strict_types=1);

namespace Crdc;

/**
 * Every submitted version has its own review page: CRDC-REV-00001, with an address nobody can guess
 * (admin/review.html#<key>, customer/review.html#<key> for students). The address alone opens nothing: only the
 * administrator, the people who look after the job order (whoever gave it first of all) and the person who did the work
 * can read it, signed in.
 *
 * The comparison is made when the work is submitted: each instruction with what the person reports, and each change the
 * website found by itself. A report is never a result: "done" is only what a reviewer confirmed.
 *
 * Who decides: the administrator; whoever gave the job order, with the permission jobs.approve; the first check
 * (jobs.check) of handed in work. Nobody their own work. Publishing stays with the administrator (Review.php).
 * Reached through functions/v1/trace, actions review_*.
 */
final class WorkReview
{
    private const KINDS = ['done', 'partial', 'not_done', 'extra', 'different'];
    private const SAID = ['done' => 'done', 'partial' => 'partial', 'not' => 'not_done', 'not_done' => 'not_done', 'different' => 'different'];

    // =========================================================== the page ==
    public static function code(int|string $version): string { return 'CRDC-REV-' . str_pad((string) $version, 5, '0', STR_PAD_LEFT); }

    /** The Review Page ID and address of a version (a row with id and review_key). Versions sent before there were review pages get theirs now. */
    public static function pageOf(array $v): array
    {
        $key = $v['review_key'] ?? null;
        if ($key === null) {
            Db::run('UPDATE submission_versions SET review_key = ? WHERE id = ? AND review_key IS NULL', [bin2hex(random_bytes(12)), $v['id']]);
            $key = Db::value('SELECT review_key FROM submission_versions WHERE id = ?', [$v['id']]);
        }
        return ['code' => self::code($v['id']), 'key' => $key];
    }

    /** The page of the version sent last. */
    public static function latest(string $revision): ?array
    {
        $v = Db::one('SELECT id, review_key FROM submission_versions WHERE revision_id = ? ORDER BY round DESC LIMIT 1', [$revision]);
        return $v ? self::pageOf($v) : null;
    }

    /** The address for one person: students have their own account pages. */
    public static function link(string $revision, string $user): string
    {
        $area = Db::value('SELECT role FROM profiles WHERE id = ?', [$user]) === 'customer' ? 'customer' : 'admin';
        return "$area/review.html#" . (self::latest($revision)['key'] ?? '');
    }

    private static function version(string $key): array
    {
        return (preg_match('/^[0-9a-f]{24}$/', $key) ? Db::one('SELECT * FROM submission_versions WHERE review_key = ?', [$key]) : null) ?? throw new HttpError(404, 'This review page was not found');
    }

    /** [version, submission, job order or null], if this person may read the page. The same answer for "not yours" and "does not exist". */
    private static function read(string $me, string $key): array
    {
        $v = self::version($key);
        $r = Db::one('SELECT * FROM content_revisions WHERE id = ?', [$v['revision_id']]);
        $j = $r['job_id'] !== null ? Db::one('SELECT * FROM job_orders WHERE id = ?', [$r['job_id']]) : null;
        $ok = Ctx::isAdmin() || (($j === null || $j['deleted_at'] === null) && ($r['author_id'] === $me || ($j && Jobs::sees($j['id'], $me))));
        if (!$ok) throw new HttpError(404, 'This review page was not found');
        return [$v, $r, $j];
    }

    /** What this person may decide here. */
    private static function may(string $me, array $v, array $r, ?array $j): array
    {
        $admin = Ctx::isAdmin();
        $own = $r['author_id'] === $me;
        $newest = (int) $v['round'] === (int) $r['round'] && (!$j || $j['deleted_at'] === null);
        $giver = $j && $j['created_by'] === $me && Ctx::can('jobs.approve');
        $lead = ($admin || $giver) && !$own;
        $s = $r['status'];
        $plain = $r['kind'] !== 'import' && $r['op'] !== 'delete';
        $first = false;
        if ($newest && $r['kind'] === 'job' && !$own && !$lead && Ctx::can('jobs.check')) $first = Db::value("SELECT status FROM job_people WHERE job_id = ? AND user_id = ?", [$r['target_id'], $r['author_id']]) === 'done';
        $open = in_array($s, ['pending', 'admin_draft'], true);
        return [
            'compare' => !$own && ($lead || $first || ($j && $j['created_by'] === $me)), 'comment' => true,
            'approve' => $newest && $lead && $plain && ($open || ($s === 'changes_requested' && $r['kind'] !== 'job')), 'check' => $first && $open,
            'back' => $newest && (($lead && ($open || $s === 'accepted')) || ($first && $open)), 'reject' => $newest && (($lead && ($open || ($s === 'accepted' && $r['kind'] !== 'job'))) || ($first && $open)),
            'store' => $newest && $lead && $plain && $s === 'accepted', 'publish' => $newest && $admin && !$own && $plain && $r['kind'] !== 'job' && in_array($s, ['pending', 'admin_draft', 'accepted', 'stored'], true),
            'approvals' => $admin,
        ];
    }

    public static function open(string $me, string $key): array
    {
        [$v, $r, $j] = self::read($me, $key);
        if (Ctx::isAdmin() && (int) $v['round'] === (int) $r['round']) $r = Review::opened($r);
        $out = Trace::submission($me, $r['id'], (int) $v['round']);
        $full = Ctx::isAdmin() || ($j && Jobs::sees($j['id'], $me));
        $job = null;
        if ($j) {
            $p = Db::one('SELECT status, area, task FROM job_people WHERE job_id = ? AND user_id = ?', [$j['id'], $r['author_id']]);
            $stage = JobRecord::stages([$j['id'] => $j], [$j['id'] => Db::all('SELECT * FROM job_people WHERE job_id = ? AND user_id = ?', [$j['id'], $r['author_id']])])[$j['id']][$r['author_id']] ?? null;
            $job = ['id' => $j['id'], 'code' => Jobs::code($j), 'title' => $j['title'], 'details' => $j['details'], 'files' => Jobs::links(json_decode((string) $j['files'], true) ?: []), 'by' => $j['creator_name'], 'by_code' => $j['created_by'] ? Trace::personCode($j['created_by']) : null,
                'given_at' => Db::isoOut((string) $j['created_at']), 'due_on' => $j['due_on'], 'area' => $p['area'] ?? null, 'task' => $p['task'] ?? null, 'stage' => $stage, 'deleted' => $j['deleted_at'] !== null,
                // who else sent work for the same job order, so that everybody's part is seen
                'others' => $full ? array_map(fn($x) => ['name' => Trace::name($x['author_id']), 'code' => Trace::personCode($x['author_id']), 'submission' => Trace::code('sub', $x['no']), 'title' => $x['title'], 'state' => Trace::state($x), 'page' => self::latest($x['id'])],
                    Db::all("SELECT id, no, author_id, title, status, opened_at FROM content_revisions WHERE job_id = ? AND id <> ? AND round > 0 AND status <> 'discarded' ORDER BY no", [$j['id'], $r['id']])) : []];
        }
        $rounds = [];
        foreach (Db::all('SELECT id, review_key, round, submitted_at, decision FROM submission_versions WHERE revision_id = ? ORDER BY round DESC', [$r['id']]) as $x) $rounds[] = self::pageOf($x) + ['round' => (int) $x['round'], 'at' => Db::isoOut((string) $x['submitted_at']), 'decision' => $x['decision'], 'here' => $x['id'] === $v['id']];
        return ['page' => self::pageOf($v) + ['version' => Trace::code('ver', $v['id']), 'round' => (int) $v['round'], 'newest' => (int) $v['round'] === (int) $r['round'], 'at' => Db::isoOut((string) $v['submitted_at']), 'comment' => $v['comment'], 'extra' => $v['extra'],
                'decision' => $v['decision'], 'by' => $v['decider_name'], 'decided_at' => $v['decided_at'] ? Db::isoOut((string) $v['decided_at']) : null, 'feedback' => $v['feedback'], 'pages' => $rounds],
            'job' => $job, 'items' => self::items((int) $v['id']), 'shots' => self::shots((int) $v['id']), 'may' => self::may($me, $v, $r, $j), 'mine' => $r['author_id'] === $me,
            'comments' => array_map(fn($c) => ['by' => $c['user_id'] === $me ? 'You' : $c['user_name'], 'text' => $c['body'], 'at' => Db::isoOut((string) $c['created_at'])], Db::all('SELECT * FROM review_comments WHERE version_id = ? ORDER BY id', [$v['id']]))] + $out;
    }

    // ===================================================== the comparison ==
    /** What the job order asks of one person: its lines, or else the lines of its details, and their own part. [[ref, text]] */
    public static function instructions(array $job, string $person): array
    {
        $out = array_map(fn($t) => ['t' . $t['id'], (string) $t['body']], Db::all('SELECT id, body FROM job_tasks WHERE job_id = ? AND (person_id IS NULL OR person_id = ?) ORDER BY sort, id', [$job['id'], $person]));
        if (!$out) {
            $lines = array_values(array_filter(array_map(fn($l) => trim((string) preg_replace('/^\s*(?:[-*•–]|\d{1,2}[.)])\s+/u', '', $l)), preg_split('/\R+/u', (string) $job['details']) ?: []), fn($l) => $l !== ''));
            if (!$lines) $lines = [(string) $job['title']];
            foreach (array_slice($lines, 0, 40) as $i => $l) $out[] = ["d$i", mb_substr($l, 0, 1000)];
        }
        $task = trim((string) (Db::value('SELECT task FROM job_people WHERE job_id = ? AND user_id = ?', [$job['id'], $person]) ?? ''));
        if ($task !== '' && !in_array($task, array_column($out, 1), true)) $out[] = ['part', $task];
        return $out;
    }

    /** The answers given with a submission: ref => [how, words]. Lines ticked in the older way count as reported done. */
    private static function answers(mixed $given, array $ticked): array
    {
        $out = [];
        foreach ($ticked as $t) $out["t$t"] = ['done', null];
        foreach (is_array($given) ? $given : [] as $a) {
            if (!is_array($a) || !is_string($a['ref'] ?? null) || !preg_match('/^(t\d{1,12}|d\d{1,3}|part)$/', $a['ref'])) continue;
            $how = self::SAID[is_string($a['how'] ?? null) ? $a['how'] : ''] ?? null;
            $out[$a['ref']] = [$how, self::text($a['text'] ?? null, 2000)];
        }
        return $out;
    }

    /** Which lines (numbers) these answers say something was done for. */
    public static function answered(mixed $given): array
    {
        $out = [];
        foreach (self::answers($given, []) as $ref => [$how]) if ($ref[0] === 't' && in_array($how, ['done', 'partial', 'different'], true)) $out[] = (int) substr($ref, 1);
        return $out;
    }

    /** Make the comparison of the version just sent. Inside the transaction of the submission. */
    public static function build(string $revision, mixed $given): void
    {
        $v = Db::one('SELECT * FROM submission_versions WHERE revision_id = ? ORDER BY round DESC LIMIT 1', [$revision]);
        self::pageOf($v);
        $j = $v['job_id'] !== null ? Db::one('SELECT * FROM job_orders WHERE id = ?', [$v['job_id']]) : null;
        $ticked = array_map('intval', array_column(Db::all('SELECT task_id FROM revision_tasks WHERE revision_id = ?', [$revision]), 'task_id'));
        $said = self::answers($given, $ticked);
        $asked = $j ? self::instructions($j, $v['person_id']) : [];
        $n = 0;
        $put = fn(string $kind, ?string $ref, ?string $to, bool $match, string $body, ?string $how, ?string $words) => Db::run('INSERT INTO review_items (version_id, kind, ref, answers, matched, sort, body, said, said_text) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)', [$v['id'], $kind, $ref, $to, $match ? 1 : 0, $n++, mb_substr($body, 0, 4000), $how, $words]);
        foreach ($asked as [$ref, $text]) $put('asked', $ref, null, false, $text, $said[$ref][0] ?? null, $said[$ref][1] ?? null);
        $worked = array_values(array_filter($asked, fn($a) => in_array($said[$a[0]][0] ?? null, ['done', 'partial', 'different'], true)));
        foreach (json_decode((string) $v['places'], true) ?: [] as $p) {
            $to = $worked ? self::match((string) $p['label'], $worked) : null;
            $put('change', null, $to, $to !== null, (string) $p['label'], null, null);
        }
        foreach (array_slice(array_filter(array_map('trim', preg_split('/\R+/u', (string) $v['extra']) ?: [])), 0, 30) as $x) $put('change', null, null, false, $x, 'extra', null);
    }

    /** The submission answers something else than was said: compare it once more, unless somebody checked it already. */
    public static function again(string $revision): void
    {
        $v = Db::one('SELECT id FROM submission_versions WHERE revision_id = ? ORDER BY round DESC LIMIT 1', [$revision]);
        if (!$v || Db::value('SELECT 1 FROM review_items WHERE version_id = ? AND by_id IS NOT NULL LIMIT 1', [$v['id']])) return;
        $said = Db::all("SELECT ref, said AS how, said_text AS text FROM review_items WHERE version_id = ? AND kind = 'asked' AND ref NOT LIKE 't%'", [$v['id']]);
        Db::run('DELETE FROM review_items WHERE version_id = ?', [$v['id']]);
        self::build($revision, $said);
    }

    /** The instruction a change belongs to, by its words; when only one was worked on, that one. A suggestion for the reviewer, shown as such. */
    private static function match(string $label, array $asked): ?string
    {
        if (count($asked) === 1) return $asked[0][0];
        $words = fn(string $t) => array_values(array_unique(array_filter(array_map(fn($w) => preg_replace('/(ing|ed|es|s)$/u', '', $w), preg_split('/[^\p{L}\p{N}]+/u', mb_strtolower($t)) ?: []), fn($w) => mb_strlen((string) $w) > 2 && !in_array($w, ['the', 'and', 'for', 'section', 'new', 'page', 'with', 'data', 'field', 'order'], true))));
        $mine = $words($label);
        $best = null;
        $most = 0;
        $tie = false;
        foreach ($asked as [$ref, $text]) {
            $n = count(array_intersect($mine, $words($text)));
            if ($n > $most) { $best = $ref; $most = $n; $tie = false; } elseif ($n === $most && $n > 0) $tie = true;
        }
        return $tie ? null : $best;
    }

    private static function items(int $version): array
    {
        return array_map(fn($i) => ['id' => (int) $i['id'], 'kind' => $i['kind'], 'ref' => $i['ref'], 'answers' => $i['answers'], 'matched' => (bool) $i['matched'], 'text' => $i['body'], 'said' => $i['said'], 'said_text' => $i['said_text'], 'verdict' => $i['verdict'], 'comment' => $i['comment'],
            'by' => $i['by_name'], 'at' => $i['checked_at'] ? Db::isoOut((string) $i['checked_at']) : null], Db::all('SELECT * FROM review_items WHERE version_id = ? ORDER BY kind, sort, id', [$version]));
    }

    /** The reviewer's word on one line: which of the five kinds it is, the instruction a change belongs to, a comment. */
    public static function judge(string $me, string $key, array $b): array
    {
        [$v, $r, $j] = self::read($me, $key);
        if (!self::may($me, $v, $r, $j)['compare']) throw new HttpError(403, 'Only the administrator, or the person who gave the job order, checks this');
        $by = [$me, Trace::name($me)];
        if (($b['all'] ?? false) === true) {   // everything as it was reported; what nobody reported stays open
            Db::run('UPDATE review_items SET verdict = said, by_id = ?, by_name = ?, checked_at = UTC_TIMESTAMP(6) WHERE version_id = ? AND verdict IS NULL AND said IS NOT NULL', [...$by, $v['id']]);
        } elseif (($b['add'] ?? '') !== '') {   // something the website did not find by itself
            $text = self::text($b['add'], 2000) ?? throw new HttpError(400, 'Write what was changed');
            $kind = in_array($b['verdict'] ?? null, ['extra', 'different'], true) ? $b['verdict'] : 'extra';
            Db::run("INSERT INTO review_items (version_id, kind, sort, body, verdict, by_id, by_name, checked_at) VALUES (?, 'change', 1000, ?, ?, ?, ?, UTC_TIMESTAMP(6))", [$v['id'], $text, $kind, ...$by]);
        } else {
            $i = Db::one('SELECT * FROM review_items WHERE id = ? AND version_id = ?', [(int) ($b['item'] ?? 0), $v['id']]) ?? throw new HttpError(404, 'This line was not found');
            $set = ['by_id = ?', 'by_name = ?', 'checked_at = UTC_TIMESTAMP(6)'];
            $p = $by;
            if (array_key_exists('verdict', $b)) {
                $ok = $i['kind'] === 'asked' ? ['done', 'partial', 'not_done', 'different'] : ['extra', 'different'];
                if ($b['verdict'] !== null && !in_array($b['verdict'], $ok, true)) throw new HttpError(400, 'Choose one of the kinds');
                $set[] = 'verdict = ?'; $p[] = $b['verdict'];
            }
            if (array_key_exists('answers', $b) && $i['kind'] === 'change') {
                $to = is_string($b['answers']) && $b['answers'] !== '' ? $b['answers'] : null;
                if ($to !== null && !Db::value("SELECT 1 FROM review_items WHERE version_id = ? AND kind = 'asked' AND ref = ?", [$v['id'], $to])) throw new HttpError(400, 'Choose an instruction of this job order');
                array_push($set, 'answers = ?', 'matched = 0'); $p[] = $to;
            }
            if (array_key_exists('comment', $b)) { $set[] = 'comment = ?'; $p[] = self::text($b['comment'], 2000); }
            Db::run('UPDATE review_items SET ' . implode(', ', $set) . ' WHERE id = ?', [...$p, $i['id']]);
        }
        Activity::log(['action' => 'review.compare', 'section' => 'jobs', 'entity' => 'content_revisions', 'entity_id' => $r['id'], 'detail' => ['title' => $r['title'], 'code' => self::code($v['id'])]]);
        return ['items' => self::items((int) $v['id'])];
    }

    /**
     * What is known about the lines of a job order, from the newest version of each submission: the reviewer's word, or, once
     * the work was approved without going through its lines, what was reported and approved with it.
     * @return array<int,string> line => done, partial, not_done or different
     */
    public static function verdicts(string $job): array
    {
        $out = [];
        foreach (Db::all("SELECT i.ref, COALESCE(i.verdict, i.said) AS v FROM review_items i JOIN submission_versions v ON v.id = i.version_id JOIN content_revisions r ON r.id = v.revision_id AND r.round = v.round
                WHERE v.job_id = ? AND i.kind = 'asked' AND i.ref LIKE 't%' AND r.status NOT IN ('discarded', 'withdrawn', 'rejected') AND (i.verdict IS NOT NULL OR (i.said IS NOT NULL AND r.status IN ('accepted', 'stored', 'approved'))) ORDER BY v.id, i.id", [$job]) as $i) {
            $n = (int) substr((string) $i['ref'], 1);
            if ($i['v'] !== 'not_done' || !isset($out[$n])) $out[$n] = $i['v'];   // one of several people did not do it: what somebody else did counts
        }
        return $out;
    }

    // =========================================================== pictures ==
    private static function shots(int $version): array
    {
        return array_map(fn($s) => ['side' => $s['side'], 'screen' => $s['screen'], 'width' => (int) $s['width'], 'height' => (int) $s['height'], 'at' => Db::isoOut((string) $s['created_at']), 'url' => Storage::grant('jobs', (string) $s['path'], 86400)], Db::all('SELECT * FROM submission_shots WHERE version_id = ?', [$version]));
    }

    /** Pictures of the page before and after, made by the browser of whoever submitted it, or of the first reviewer. One of each, kept for good. */
    public static function keepShots(string $me, string $key, array $b): array
    {
        [$v, $r] = self::read($me, $key);
        foreach (array_slice(is_array($b['shots'] ?? null) ? $b['shots'] : [], 0, 6) as $s) {
            $path = is_array($s) && is_string($s['path'] ?? null) ? $s['path'] : '';
            if (!in_array($s['side'] ?? null, ['before', 'after'], true) || !in_array($s['screen'] ?? null, ['desk', 'tablet', 'phone'], true)) throw new HttpError(400, 'Unknown picture');
            if (!str_starts_with($path, $me . '/') || Storage::grant('jobs', $path, 60) === null || !preg_match('#^image/(jpeg|png|webp)#', Storage::mime($path))) throw new HttpError(400, 'A picture did not arrive');
            Db::run('INSERT IGNORE INTO submission_shots (version_id, side, screen, path, width, height, made_by) VALUES (?, ?, ?, ?, ?, ?, ?)', [$v['id'], $s['side'], $s['screen'], $path, min(20000, max(1, (int) ($s['width'] ?? 1))), min(40000, max(1, (int) ($s['height'] ?? 1))), $me]);
        }
        return ['shots' => self::shots((int) $v['id'])];
    }

    // ============================================= comments and decisions ==
    public static function comment(string $me, string $key, array $b): array
    {
        [$v, $r, $j] = self::read($me, $key);
        $text = self::text($b['text'] ?? null, 4000) ?? throw new HttpError(400, 'Write something first');
        if ((int) Db::value('SELECT COUNT(*) FROM review_comments WHERE user_id = ? AND created_at > UTC_TIMESTAMP(6) - INTERVAL 1 MINUTE', [$me]) >= 20) throw new HttpError(429, 'Too many comments at once. Please wait a moment.');
        Db::run('INSERT INTO review_comments (version_id, user_id, user_name, body) VALUES (?, ?, ?, ?)', [$v['id'], $me, Trace::name($me), $text]);
        $to = $r['author_id'] === $me ? [$j['created_by'] ?? null, ...Jobs::admins()] : [$r['author_id']];
        self::tell($to, 'review.comment', Trace::name($me) . ' commented on ' . self::code($v['id']), $r['title'] . "\n\n" . mb_substr($text, 0, 600), $r, $me);
        return self::open($me, $key);
    }

    public static function decide(string $me, string $key, array $b): array
    {
        [$v, $r, $j] = self::read($me, $key);
        $how = is_string($b['how'] ?? null) ? $b['how'] : '';
        $may = self::may($me, $v, $r, $j);
        $need = ['approve' => 'approve', 'check' => 'check', 'changes' => 'back', 'reject' => 'reject', 'store' => 'store', 'publish' => 'publish'][$how] ?? throw new HttpError(400, 'Unknown decision');
        if (!$may[$need]) throw new HttpError(403, $r['author_id'] === $me ? 'Nobody approves their own work' : ((int) $v['round'] !== (int) $r['round'] ? 'A newer version was sent. Decide about that one.' : 'You cannot decide this now'));
        $text = self::text($b['text'] ?? null, 4000);
        if ($r['kind'] === 'job' && $how !== 'store') Jobs::decide($r, ['approve' => 'completed', 'check' => 'checked', 'changes' => 'returned', 'reject' => 'rejected'][$how], $text);
        else Review::decideFor($how, $r['id'], $text);
        // Somebody else than the administrator approved: they hear of it, because only they can publish.
        if (!Ctx::isAdmin() && $how === 'approve') self::tell(Jobs::admins(), 'review.approved_by_giver', Trace::name($me) . ' approved the work of ' . $v['person_name'], $r['title'] . ($r['kind'] === 'job' ? '' : "\nNothing is published yet. You decide whether it goes on the website."), $r, $me);
        return self::open($me, $key);
    }

    private static function tell(array $to, string $event, string $title, string $body, array $r, string $me): void
    {
        foreach (array_unique(array_filter($to)) as $u) if ($u !== $me) Ctx::asService(fn() => Notify::user($u, $event, $title, $body, self::link($r['id'], $u), 'content_revisions', $r['id']));
    }

    private static function text(mixed $v, int $max): ?string
    {
        $s = is_scalar($v) ? mb_substr(trim((string) $v), 0, $max) : '';
        return $s === '' ? null : $s;
    }
}
