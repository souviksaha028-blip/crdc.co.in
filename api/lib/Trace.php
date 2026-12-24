<?php
// FILE #1073 · API: tracing work: reference IDs, submitted versions, approved drafts, group activity and work history (functions/v1/trace) · see docs/FILE-MAP.md
declare(strict_types=1);

namespace Crdc;

/**
 * Connects what already exists: the person, the group (a group of Messages), the job order (Jobs.php), the submission
 * (content_revisions, Review.php) and the version that was approved, so that an approved draft can always be followed back
 * to the place it was made in, the person, the group and the job order.
 *
 *   person      CRDC-EMP-0001 (EMP, TCH, COL, STU, ADM), given once          submission  CRDC-SUB-0001
 *   group       CRDC-GRP-001                                                 version     CRDC-VER-00001 (what was sent, each time)
 *   job order   CRDC-JO-0001                                                 draft       CRDC-DRF-0001 (approved work kept as a draft)
 *
 * Nothing here is a second record of what happened: the history of a person or a job order is read from the steps of the
 * submissions, the notes of the job orders, the approved drafts and the activity log.
 *
 * Who sees what: the administrator everything; everybody their own history; within one job order also those who gave it,
 * check it or may see every job order. Everybody else in a job order sees names and progress only.
 */
final class Trace
{
    private const CODES = ['sub' => ['SUB', 4], 'ver' => ['VER', 5], 'drf' => ['DRF', 4], 'grp' => ['GRP', 3]];
    private const MODULE = ['artworks' => 'Artwork Management', 'artwork_series' => 'Artwork Management > Series', 'artwork_categories' => 'Artwork Management > Categories', 'collaborators' => 'Collaboration Management',
        'services' => 'Consultancy & Teaching > Services', 'service_categories' => 'Consultancy & Teaching > Categories', 'courses' => 'Courses', 'import' => 'Settings > Starter content'];
    private const CLOSED = "('accepted', 'stored', 'approved')";

    public static function route(): never
    {
        $me = Ctx::requireUser()['id'];
        if (!Ctx::isStaff() && !Jobs::takesPart()) throw new HttpError(403, 'This is for CRDC staff, collaborators and students');
        $b = Http::json();
        $id = is_scalar($b['id'] ?? null) ? (string) $b['id'] : '';
        $admin = fn(\Closure $f) => Ctx::isAdmin() ? $f() : throw new HttpError(403, 'Only the administrator can open this', '42501');
        Http::send(match ((string) ($b['action'] ?? '')) {
            'options' => self::options($me, $id),
            'person' => self::history($me, $id === '' ? $me : $id, (string) ($b['job'] ?? ''), ($b['deleted'] ?? false) === true),
            'submission' => self::submission($me, $id, (int) ($b['round'] ?? 0)),
            'task' => self::task($me, (int) $id, $b),
            'link' => self::relink($me, $id, $b),
            'people' => $admin(fn() => ['people' => self::people()]),
            'drafts' => $admin(fn() => ['drafts' => self::drafts($b)]),
            'draft' => $admin(fn() => self::draft($id)),
            'draft_restore' => $admin(fn() => self::draftRestore($id, (int) ($b['version'] ?? 0))),
            'draft_remove' => $admin(fn() => self::draftRemove($id, ($b['back'] ?? false) === true, self::text($b['text'] ?? null, 1000))),
            'history_delete' => JobRecord::hide($me, $b),
            'history_restore' => JobRecord::hide($me, $b, true),
            'review_open' => WorkReview::open($me, $id),
            'review_compare' => WorkReview::judge($me, $id, $b),
            'review_comment' => WorkReview::comment($me, $id, $b),
            'review_decide' => WorkReview::decide($me, $id, $b),
            'review_shots' => WorkReview::keepShots($me, $id, $b),
            default => throw new HttpError(400, 'Unknown action'),
        });
    }

    // ==================================================== reference IDs ==
    public static function code(string $kind, int|string|null $no): ?string
    {
        if ($no === null || (int) $no === 0) return null;
        [$p, $n] = self::CODES[$kind];
        return "CRDC-$p-" . str_pad((string) $no, $n, '0', STR_PAD_LEFT);
    }

    /** The person's reference ID; given the first time it is needed, never changed afterwards. */
    public static function personCode(string $user): string
    {
        $r = Db::one('SELECT no, prefix FROM person_refs WHERE user_id = ?', [$user]);
        if (!$r) {
            $p = Db::one('SELECT role, staff_type FROM profiles WHERE id = ?', [$user]);
            $kind = match (true) { ($p['role'] ?? '') === 'admin' => 'ADM', ($p['role'] ?? 'customer') === 'customer' => 'STU', ($p['staff_type'] ?? '') === 'teacher' => 'TCH', ($p['staff_type'] ?? '') === 'collaborator' => 'COL', default => 'EMP' };
            Db::run('INSERT IGNORE INTO person_refs (user_id, prefix) VALUES (?, ?)', [$user, $kind]);
            $r = Db::one('SELECT no, prefix FROM person_refs WHERE user_id = ?', [$user]);
        }
        return 'CRDC-' . $r['prefix'] . '-' . str_pad((string) $r['no'], 4, '0', STR_PAD_LEFT);
    }

    public static function name(?string $user): string
    {
        return $user === null ? '' : (string) (Db::value("SELECT COALESCE(NULLIF(full_name, ''), email) FROM profiles WHERE id = ?", [$user]) ?? '');
    }

    public static function group(?string $id): ?array
    {
        $g = $id === null ? null : Db::one("SELECT id, name, group_no FROM team_chats WHERE id = ? AND kind = 'group'", [$id]);
        return $g ? ['id' => $g['id'], 'name' => (string) $g['name'], 'code' => self::code('grp', $g['group_no'])] : null;
    }

    public static function project(?string $id): ?array
    {
        $r = $id === null ? null : Db::one('SELECT id, code, subject, kind FROM requests WHERE id = ?', [$id]);
        return $r ? ['id' => $r['id'], 'code' => $r['code'], 'title' => mb_substr((string) ($r['subject'] ?: ucfirst(str_replace('_', ' ', (string) $r['kind']))), 0, 120)] : null;
    }

    private static function jobHead(?string $id): ?array
    {
        $j = $id === null ? null : Db::one('SELECT id, no, title FROM job_orders WHERE id = ?', [$id]);
        return $j ? ['id' => $j['id'], 'code' => Jobs::code($j), 'title' => $j['title']] : null;
    }

    // ============================================== a submission's links ==
    /** The job orders a person can send work for (their own, still open), with what those ask of them. $revision: what it is linked to now. */
    private static function options(string $me, string $revision): array
    {
        $jobs = Db::all("SELECT j.id, j.no, j.title, j.group_id, j.details FROM job_people p JOIN job_orders j ON j.id = p.job_id WHERE p.user_id = ? AND j.cancelled_at IS NULL AND j.deleted_at IS NULL AND p.status IN ('new', 'accepted', 'in_progress', 'returned', 'done') ORDER BY j.no DESC LIMIT 100", [$me]);
        $out = array_map(fn($j) => ['id' => $j['id'], 'code' => Jobs::code($j), 'title' => $j['title'], 'group' => self::group($j['group_id']), 'asks' => array_map(fn($a) => ['ref' => $a[0], 'text' => $a[1]], WorkReview::instructions($j, $me)),
            'tasks' => array_map(fn($t) => ['id' => (int) $t['id'], 'text' => $t['body']], Db::all('SELECT id, body FROM job_tasks WHERE job_id = ? AND (person_id IS NULL OR person_id = ?) ORDER BY sort, id', [$j['id'], $me]))], $jobs);
        $r = Db::isUuid($revision) ? Db::one('SELECT job_id, extra FROM content_revisions WHERE id = ? AND author_id = ?', [$revision, $me]) : null;
        return ['jobs' => $out, 'now' => $r ? ['job_id' => $r['job_id'], 'extra' => $r['extra'], 'tasks' => self::tasksOf($revision),
            // what they said about each line the last time, and what the reviewer answered
            'said' => Db::all("SELECT i.ref, i.said AS how, i.said_text AS text, i.verdict, i.comment FROM review_items i WHERE i.kind = 'asked' AND i.version_id = (SELECT MAX(id) FROM submission_versions WHERE revision_id = ?)", [$revision])] : null];
    }

    /** @return int[] */
    private static function tasksOf(string $revision): array
    {
        return array_map('intval', array_column(Db::all('SELECT task_id FROM revision_tasks WHERE revision_id = ? ORDER BY task_id', [$revision]), 'task_id'));
    }

    /** Connect a submission with a job order, the lines of it that it answers, and what was changed besides. Only what $b names is changed. */
    public static function link(array $rev, array $b): void
    {
        $job = $rev['job_id'] ?? null;
        if (array_key_exists('job_id', $b)) {
            $job = is_string($b['job_id']) && $b['job_id'] !== '' ? $b['job_id'] : null;
            $j = null;
            if ($job !== null) {
                $j = Db::isUuid($job) ? Db::one('SELECT * FROM job_orders WHERE id = ?', [$job]) : null;
                if (!$j || !(Db::value('SELECT 1 FROM job_people WHERE job_id = ? AND user_id = ?', [$job, $rev['author_id']]) || $j['created_by'] === $rev['author_id'])) throw new HttpError(400, 'Choose a job order that was given to this person');
                if ($j['cancelled_at'] !== null && $job !== ($rev['job_id'] ?? null)) throw new HttpError(409, 'This job order is cancelled');
                if ($j['deleted_at'] !== null) throw new HttpError(409, 'This job order was deleted by the administrator');
            }
            // The group counts only when the person belongs to it.
            $group = $j && $j['group_id'] !== null && Db::value('SELECT 1 FROM team_chat_members WHERE chat_id = ? AND user_id = ? AND member = 1', [$j['group_id'], $rev['author_id']]) ? $j['group_id'] : null;
            Db::run('UPDATE content_revisions SET job_id = ?, group_id = ?, request_id = ?, updated_at = updated_at WHERE id = ?', [$job, $group, $j['request_id'] ?? null, $rev['id']]);
            Db::run('DELETE rt FROM revision_tasks rt JOIN job_tasks t ON t.id = rt.task_id WHERE rt.revision_id = ? AND NOT (t.job_id <=> ?)', [$rev['id'], $job]);
        }
        if (array_key_exists('extra', $b)) Db::run('UPDATE content_revisions SET extra = ?, updated_at = updated_at WHERE id = ?', [self::text($b['extra'], 2000), $rev['id']]);
        if (is_array($b['tasks'] ?? null)) {
            Db::run('DELETE FROM revision_tasks WHERE revision_id = ?', [$rev['id']]);
            foreach (array_unique(array_map('intval', array_filter($b['tasks'], 'is_scalar'))) as $t) {
                if ($job !== null && Db::value('SELECT 1 FROM job_tasks WHERE id = ? AND job_id = ? AND (person_id IS NULL OR person_id = ?)', [$t, $job, $rev['author_id']])) Db::run('INSERT IGNORE INTO revision_tasks (revision_id, task_id) VALUES (?, ?)', [$rev['id'], $t]);
            }
        }
    }

    /** The administrator, or whoever looks after the job order, corrects what a submission was for. */
    private static function relink(string $me, string $id, array $b): array
    {
        $r = Db::isUuid($id) ? Db::one('SELECT * FROM content_revisions WHERE id = ?', [$id]) : null;
        if (!$r) throw new HttpError(404, 'This submission was not found');
        if (!Ctx::isAdmin()) {
            if ($r['job_id'] === null || !Jobs::sees($r['job_id'], $me) || $r['author_id'] === $me) throw new HttpError(403, 'Only the administrator, or the person who gave the job order, can change this');
            $b = array_intersect_key($b, ['tasks' => 1]);
        }
        Db::tx(function () use ($r, $b, $id) {
            self::link($r, array_intersect_key($b, $r['kind'] === 'job' ? ['tasks' => 1] : ['tasks' => 1, 'job_id' => 1]));
            // What was sent already goes to the other job order with it, and is compared with what that one asks.
            Db::run('UPDATE submission_versions v JOIN content_revisions x ON x.id = v.revision_id SET v.job_id = x.job_id, v.group_id = x.group_id, v.request_id = x.request_id WHERE v.revision_id = ?', [$id]);
            WorkReview::again($id);
            $now = Db::value('SELECT job_id FROM content_revisions WHERE id = ?', [$id]);
            foreach (array_unique(array_filter([$r['job_id'], $now])) as $job) JobRecord::touch($job, $r['author_id'], [], null, $id);
        });
        Activity::log(['action' => 'trace.link', 'section' => 'approvals', 'entity' => 'content_revisions', 'entity_id' => $id, 'detail' => ['title' => $r['title'], 'code' => self::code('sub', $r['no'])]]);
        return self::submission($me, $id, 0);
    }

    // =============================================== submitted versions ==
    /** Keep what was just submitted. Called by Review::submit() and for work handed in in a job order, inside their transaction. */
    public static function snapshot(string $revision, mixed $base, array $places, mixed $answers = null): void
    {
        $r = Db::one('SELECT * FROM content_revisions WHERE id = ?', [$revision]);
        $round = (int) $r['round'] + 1;
        Db::run('INSERT INTO submission_versions (revision_id, round, base, data, places, comment, extra, job_id, group_id, request_id, person_id, person_name) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)',
            [$revision, $round, self::json($base), $r['data'], self::json($places), $r['author_comment'], $r['extra'], $r['job_id'], $r['group_id'], $r['request_id'], $r['author_id'], self::name($r['author_id'])]);
        Db::run('UPDATE content_revisions SET round = ?, opened_at = NULL, opened_by = NULL, updated_at = updated_at WHERE id = ?', [$round, $revision]);
        WorkReview::build($revision, $answers);   // its review page: instructions against the work
    }

    /** What was decided about the version submitted last. Publishing something that was approved before leaves that approval as it is. */
    public static function decided(string $revision, string $decision, ?string $feedback): void
    {
        $by = Ctx::uid();
        Db::run("UPDATE submission_versions v JOIN content_revisions r ON r.id = v.revision_id AND r.round = v.round SET v.decision = ?, v.decided_by = ?, v.decider_name = ?, v.decided_at = UTC_TIMESTAMP(6), v.feedback = ?
            WHERE v.revision_id = ? AND NOT (? = 'approved' AND COALESCE(v.decision, '') = 'accepted')", [$decision, $by, self::name($by), $feedback, $revision, $decision]);
    }

    /** The step a person sees: the submission's status, with "the administrator has it open" told apart from "sent". */
    public static function state(array $r): string
    {
        return $r['status'] === 'pending' && ($r['opened_at'] ?? null) !== null ? 'review' : (string) $r['status'];
    }

    /** Where the work was made, in words. */
    public static function place(string $kind, ?string $target, string $section, mixed $data, array $places): string
    {
        $label = Access::CATALOG[$section][0] ?? ucfirst(str_replace('_', ' ', $section));
        $out = match (true) {
            $kind === 'job' => 'Job orders > ' . (self::jobHead($target)['code'] ?? ''),
            $kind === 'site_settings' && Design::isKey((string) $target) => 'Design Studio > Page designs > ' . self::page((string) $target),
            $kind === 'site_settings' => 'Settings > ' . $label,
            $kind === 'entries' => $label . (is_array($data) && !empty($data['collection']) && $section === 'content' ? ' > ' . ucfirst(str_replace('_', ' ', (string) $data['collection'])) : ''),
            default => self::MODULE[$kind] ?? $label,
        };
        $title = is_array($data) && $kind !== 'site_settings' && $kind !== 'job' ? (string) ($data['title'] ?? $data['name'] ?? '') : '';
        if ($title !== '') $out .= ' > ' . $title;
        $parts = array_column(array_filter($places, fn($p) => ($p['id'] ?? '') !== ''), 'label');
        if ($parts && $kind !== 'job') $out .= ' > ' . implode(', ', array_slice($parts, 0, 4)) . (count($parts) > 4 ? ' and ' . (count($parts) - 4) . ' more' : '');
        return mb_substr($out, 0, 400);
    }

    private static function page(string $key): string
    {
        $p = Design::pageOf($key);
        if (str_starts_with($p, 'page:')) return (string) (Db::value('SELECT title FROM site_pages WHERE slug = ?', [substr($p, 5)]) ?? substr($p, 5));
        return $p === 'home' ? 'Home page' : ucfirst(str_replace('-', ' ', $p));
    }

    /** The sections of a page design that differ: [{id, label}]. What belongs to the whole page comes with an empty id. */
    public static function designPlaces(mixed $base, mixed $data): array
    {
        $tidy = function (mixed $v) use (&$tidy): mixed {
            if (!is_array($v)) return $v;
            $o = array_filter(array_map($tidy, $v), fn($x) => $x !== null && $x !== '' && $x !== [] && $x !== false);
            if (!array_is_list($v)) ksort($o);
            return $o;
        };
        $split = function (mixed $d) use ($tidy): array {
            $d = is_array($d) ? $d : [];
            $out = [];
            $at = [];
            foreach (is_array($d['sections'] ?? null) ? $d['sections'] : [] as $s) {
                $id = (string) ($s['id'] ?? '');
                $c = is_array($s['content'] ?? null) ? $s['content'] : [];
                $name = trim(strip_tags((string) (($s['type'] ?? '') === 'builtin' ? ($s['key'] ?? $id) : ($s['name'] ?? $c['title'] ?? $s['type'] ?? $id))));
                $out[$id] = ['label' => ucfirst(str_replace(['_', '-'], ' ', mb_substr($name ?: 'Section', 0, 60))) . ' section', 'own' => ($s['type'] ?? '') === 'builtin', 'is' => $tidy(array_diff_key($s, ['id' => 1, 'type' => 1, 'key' => 1])), 'items' => []];
                $at[] = $id;
            }
            foreach (['items', 'edits'] as $k) foreach (is_array($d[$k] ?? null) ? $d[$k] : [] as $x) if (isset($out[$s = (string) ($x['sec'] ?? '')])) $out[$s]['items'][] = $tidy($x);
            return [$out, $at, $tidy(['theme' => $d['theme'] ?? null, 'screens' => $d['screens'] ?? null])];
        };
        [$a, $orderA, $themeA] = $split($base);
        [$b, $orderB, $themeB] = $split($data);
        $out = [];
        foreach ($b as $id => $s) {
            $was = $a[$id] ?? null;
            if ($was === null ? !$s['own'] || $s['is'] || $s['items'] : json_encode([$was['is'], $was['items']]) !== json_encode([$s['is'], $s['items']])) $out[] = ['id' => (string) $id, 'label' => $s['label'] . ($was === null && !$s['own'] ? ' (new)' : '')];
        }
        foreach ($a as $id => $s) if (!isset($b[$id])) $out[] = ['id' => '', 'label' => $s['label'] . ' (taken away)'];
        if (json_encode($themeA) !== json_encode($themeB)) $out[] = ['id' => '', 'label' => 'Colours and fonts of the page'];
        $both = fn($x, $y) => array_values(array_intersect($x, $y));
        if ($both($orderA, $orderB) !== $both($orderB, $orderA)) $out[] = ['id' => '', 'label' => 'Order of the sections'];
        return array_slice($out, 0, 40);
    }

    /** Everything a submission is connected with (for the administrator's review screen and the history). */
    public static function of(array $r): array
    {
        $rounds = array_map(fn($v) => ['id' => (int) $v['id'], 'code' => self::code('ver', $v['id']), 'round' => (int) $v['round'], 'at' => Db::isoOut((string) $v['submitted_at']), 'comment' => $v['comment'], 'extra' => $v['extra'],
            'places' => json_decode((string) $v['places'], true) ?: [], 'decision' => $v['decision'], 'by' => $v['decider_name'], 'decided_at' => $v['decided_at'] ? Db::isoOut((string) $v['decided_at']) : null, 'feedback' => $v['feedback']],
            Db::all('SELECT id, round, places, comment, extra, submitted_at, decision, decider_name, decided_at, feedback FROM submission_versions WHERE revision_id = ? ORDER BY round DESC', [$r['id']]));
        $places = $rounds[0]['places'] ?? [];
        $data = is_string($r['data'] ?? null) ? json_decode($r['data'], true) : ($r['data'] ?? null);
        $tasks = self::tasksOf($r['id']);
        return [
            'code' => self::code('sub', $r['no']), 'state' => self::state($r), 'person' => ['id' => $r['author_id'], 'name' => self::name($r['author_id']), 'code' => self::personCode($r['author_id'])],
            'group' => self::group($r['group_id']), 'job' => self::jobHead($r['job_id']), 'project' => self::project($r['request_id']), 'extra' => $r['extra'],
            'place' => self::place($r['kind'], $r['target_id'], (string) $r['section'], $data, $places), 'places' => $places, 'rounds' => $rounds,
            'asked' => $r['job_id'] === null ? [] : array_map(fn($t) => ['id' => (int) $t['id'], 'text' => $t['body'], 'on' => in_array((int) $t['id'], $tasks, true)], Db::all('SELECT id, body FROM job_tasks WHERE job_id = ? AND (person_id IS NULL OR person_id = ?) ORDER BY sort, id', [$r['job_id'], $r['author_id']])),
            'drafts' => array_map(self::draftOut(...), Db::all('SELECT * FROM approved_drafts WHERE revision_id = ? ORDER BY no DESC', [$r['id']])),
        ];
    }

    /** One submission with one of its versions: for its author, the administrator, and those who look after its job order. */
    public static function submission(string $me, string $id, int $round): array
    {
        $r = Db::isUuid($id) ? Db::one('SELECT * FROM content_revisions WHERE id = ?', [$id]) : null;
        if (!$r || (!Ctx::isAdmin() && Jobs::gone($r['job_id'])) || !(Ctx::isAdmin() || $r['author_id'] === $me || ($r['job_id'] !== null && $r['status'] !== 'draft' && Jobs::sees($r['job_id'], $me)))) throw new HttpError(404, 'This submission was not found');
        $v = Db::one('SELECT * FROM submission_versions WHERE revision_id = ?' . ($round ? ' AND round = ' . $round : '') . ' ORDER BY round DESC LIMIT 1', [$id]);
        $base = json_decode((string) ($v['base'] ?? 'null'), true);
        $data = $v ? json_decode((string) ($v['data'] ?? 'null'), true) : json_decode((string) ($r['data'] ?? 'null'), true);
        if ($r['kind'] === 'job' && is_array($data)) $data['files'] = Jobs::links($data['files'] ?? []);
        elseif ($r['kind'] !== 'site_settings' && is_array($base) && is_array($data)) $data += $base;
        return ['submission' => ['id' => $r['id'], 'kind' => $r['kind'], 'target_id' => $r['target_id'], 'section' => $r['section'], 'op' => $r['op'], 'title' => $r['title'], 'status' => $r['status'], 'comment' => $r['author_comment'], 'feedback' => $r['admin_feedback'],
                'collection' => is_array($data) ? ($data['collection'] ?? $base['collection'] ?? null) : null, 'mine' => $r['author_id'] === $me, 'round' => $v ? (int) $v['round'] : 0, 'page' => $v ? WorkReview::pageOf($v) : null] + self::of($r),
            'before' => $base, 'after' => $data, 'names' => Activity::names([$base, $data]), 'history' => json_decode((string) $r['history'], true) ?: []];
    }

    // =================================================== approved drafts ==
    /** Save approved work as a draft of the place it was made in. Version 1 is what was approved. Inside Review's transaction. */
    public static function store(array $rev, mixed $data, ?string $note): array
    {
        $v = Db::one('SELECT id, places, decided_by, decider_name, decided_at FROM submission_versions WHERE revision_id = ? ORDER BY round DESC LIMIT 1', [$rev['id']]);
        $places = json_decode((string) ($v['places'] ?? '[]'), true) ?: [];
        $by = $v['decided_by'] ?? Ctx::uid();
        $group = self::group($rev['group_id']);
        $job = self::jobHead($rev['job_id']);
        // Opened again and approved once more: the same draft, one version further.
        if ($d = self::current($rev['id'])) {
            Db::run('UPDATE approved_drafts SET version_id = ?, title = ?, place = ?, places = ?, description = ?, extra = ?, group_id = ?, group_code = ?, group_name = ?, job_id = ?, job_code = ?, job_title = ?, approved_by = ?, approver_name = ?, approver_code = ?, approved_at = ? WHERE id = ?',
                [$v['id'] ?? null, $rev['title'], self::place($rev['kind'], $rev['target_id'], (string) $rev['section'], $data, $places), self::json($places), $rev['author_comment'], $rev['extra'], $group['id'] ?? null, $group['code'] ?? null, $group['name'] ?? null, $job['id'] ?? null, $job['code'] ?? null, $job['title'] ?? null,
                    $by, self::name($by), self::personCode($by), $v['decided_at'] ?? Db::now(), $d['id']]);
            self::changed($d, $data, 'Approved again', true);
            if ($d['saved_id']) DesignLibrary::replace($d['saved_id'], $data);
            return self::draftOut(self::draftRow($d['id']));
        }
        $id = Db::uuid();
        Db::run('INSERT INTO approved_drafts (id, revision_id, submission_no, version_id, kind, target_id, section, op, title, place, places, description, extra, person_id, person_name, person_code, group_id, group_code, group_name,
                job_id, job_code, job_title, request_id, project_code, approved_by, approver_name, approver_code, approved_at) VALUES (' . implode(',', array_fill(0, 28, '?')) . ')',
            [$id, $rev['id'], $rev['no'], $v['id'] ?? null, $rev['kind'], $rev['target_id'], $rev['section'], $rev['op'], $rev['title'], self::place($rev['kind'], $rev['target_id'], (string) $rev['section'], $data, $places), self::json($places), $rev['author_comment'], $rev['extra'],
                $rev['author_id'], self::name($rev['author_id']), self::personCode($rev['author_id']), $group['id'] ?? null, $group['code'] ?? null, $group['name'] ?? null, $job['id'] ?? null, $job['code'] ?? null, $job['title'] ?? null,
                $rev['request_id'], self::project($rev['request_id'])['code'] ?? null, $by, self::name($by), self::personCode($by), $v['decided_at'] ?? Db::now()]);
        $d = Db::one('SELECT * FROM approved_drafts WHERE id = ?', [$id]);
        if ($rev['kind'] === 'site_settings' && Design::isKey((string) $rev['target_id'])) {
            $saved = DesignLibrary::keep(mb_substr(self::code('drf', $d['no']) . ' ' . self::page((string) $rev['target_id']), 0, 80), (string) $rev['target_id'], $data);
            Db::run('UPDATE approved_drafts SET saved_id = ? WHERE id = ?', [$saved, $id]);
        }
        self::version($id, 1, $data, $note ?? 'As approved');
        return self::draftOut(Db::one('SELECT * FROM approved_drafts WHERE id = ?', [$id]));
    }

    private static function version(string $draft, int $n, mixed $data, ?string $note): void
    {
        $me = Ctx::uid();
        Db::run('INSERT INTO approved_draft_versions (draft_id, version, data, note, by_id, by_name) VALUES (?, ?, ?, ?, ?, ?)', [$draft, $n, self::json($data), $note, $me, self::name($me)]);
        Db::run('UPDATE approved_drafts SET version = ? WHERE id = ?', [$n, $draft]);
    }

    /**
     * The draft was changed. Each change is a new version; what one person saves within ten minutes (the studio saves by
     * itself while they work) is one version. Version 1 is never touched.
     */
    public static function changed(array $d, mixed $data, ?string $note = null, bool $new = false): void
    {
        $last = Db::one('SELECT version, by_id, data, note, created_at > UTC_TIMESTAMP(6) - INTERVAL 10 MINUTE AS fresh FROM approved_draft_versions WHERE draft_id = ? ORDER BY version DESC LIMIT 1', [$d['id']]);
        if (json_decode((string) $last['data'], true) == $data && !$new) return;
        if (!$new && (int) $last['version'] > 1 && $last['by_id'] === Ctx::uid() && $last['fresh'] && $last['note'] === null) Db::run('UPDATE approved_draft_versions SET data = ?, updated_at = UTC_TIMESTAMP(6) WHERE draft_id = ? AND version = ?', [self::json($data), $d['id'], $last['version']]);
        else self::version($d['id'], (int) $last['version'] + 1, $data, $note);
    }

    /** The approved draft of a submission that is still a draft, with its newest content. */
    public static function current(string $revision): ?array
    {
        $d = Db::one("SELECT * FROM approved_drafts WHERE revision_id = ? AND state = 'draft' ORDER BY no DESC LIMIT 1", [$revision]);
        return $d ? $d + ['data' => json_decode((string) Db::value('SELECT data FROM approved_draft_versions WHERE draft_id = ? AND version = ?', [$d['id'], $d['version']]), true)] : null;
    }

    public static function bySaved(string $saved): ?array
    {
        return Db::one('SELECT * FROM approved_drafts WHERE saved_id = ?', [$saved]);
    }

    /** @return array<string,array> saved design id => what its card says about where it comes from */
    public static function savedMap(): array
    {
        $out = [];
        foreach (Db::all("SELECT * FROM approved_drafts WHERE saved_id IS NOT NULL") as $d) $out[$d['saved_id']] = self::draftOut($d);
        return $out;
    }

    public static function published(string $revision, mixed $data = null): void
    {
        // Opened again and then published at once: the draft keeps what was published as its last version.
        if ($data !== null && ($d = self::current($revision)) && $d['data'] != $data) self::changed($d, $data, 'As published', true);
        Db::run("UPDATE approved_drafts SET state = 'published', published_at = UTC_TIMESTAMP(6) WHERE revision_id = ? AND state = 'draft'", [$revision]);
    }

    private static function draftOut(array $d): array
    {
        $iso = fn($x) => $x === null ? null : Db::isoOut((string) $x);
        return ['id' => $d['id'], 'code' => self::code('drf', $d['no']), 'revision_id' => $d['revision_id'], 'submission' => self::code('sub', $d['submission_no']), 'approved_version' => self::code('ver', $d['version_id']), 'kind' => $d['kind'], 'target_id' => $d['target_id'],
            'section' => $d['section'], 'op' => $d['op'], 'title' => $d['title'], 'place' => $d['place'], 'places' => json_decode((string) $d['places'], true) ?: [], 'saved_id' => $d['saved_id'], 'version' => (int) $d['version'], 'description' => $d['description'], 'extra' => $d['extra'],
            'person' => ['id' => $d['person_id'], 'name' => $d['person_name'], 'code' => $d['person_code']], 'group' => $d['group_id'] ? ['id' => $d['group_id'], 'code' => $d['group_code'], 'name' => $d['group_name']] : null,
            'job' => $d['job_id'] ? ['id' => $d['job_id'], 'code' => $d['job_code'], 'title' => $d['job_title']] : null, 'project' => $d['project_code'] ? ['id' => $d['request_id'], 'code' => $d['project_code']] : null,
            'approver' => ['id' => $d['approved_by'], 'name' => $d['approver_name'], 'code' => $d['approver_code']], 'approved_at' => $iso($d['approved_at']), 'created_at' => $iso($d['created_at']), 'updated_at' => $iso($d['updated_at']),
            'state' => $d['state'], 'published_at' => $iso($d['published_at']), 'reopened' => $d['state'] === 'draft' && Db::value('SELECT status FROM content_revisions WHERE id = ?', [$d['revision_id']]) !== 'stored']
            + ($d['kind'] === 'entries' ? ['collection' => Db::value("SELECT JSON_UNQUOTE(JSON_EXTRACT(COALESCE(data, base), '$.collection')) FROM content_revisions WHERE id = ?", [$d['revision_id']])] : []);
    }

    /** The approved drafts of one place (kinds, section, job) or all of them. */
    private static function drafts(array $b): array
    {
        $sql = 'SELECT * FROM approved_drafts WHERE 1 = 1';
        $p = [];
        $states = array_values(array_intersect((array) ($b['state'] ?? ['draft']), ['draft', 'published', 'removed'])) ?: ['draft'];
        $in = function (string $col, array $v) use (&$sql, &$p) { $sql .= " AND $col IN (" . implode(',', array_fill(0, count($v), '?')) . ')'; array_push($p, ...$v); };
        $in('state', $states);
        foreach (['kind' => 'kinds', 'section' => 'sections'] as $col => $k) if ($v = array_values(array_filter((array) ($b[$k] ?? []), 'is_string'))) $in($col, $v);
        if (!empty($b['job'])) $in('job_id', [(string) $b['job']]);
        if (($b['settings'] ?? null) === true) $sql .= " AND target_id NOT LIKE 'design:%' AND target_id <> 'typography'";
        if (!empty($b['target'])) $in('target_id', [(string) $b['target']]);
        return array_map(self::draftOut(...), Db::all($sql . ' ORDER BY no DESC LIMIT 300', $p));
    }

    private static function draftRow(string $id): array
    {
        return (Db::isUuid($id) ? Db::one('SELECT * FROM approved_drafts WHERE id = ?', [$id]) : null) ?? throw new HttpError(404, 'This draft was not found');
    }

    private static function draft(string $id): array
    {
        $d = self::draftRow($id);
        $base = json_decode((string) (Db::value('SELECT base FROM submission_versions WHERE id = ?', [$d['version_id']]) ?? 'null'), true);
        $versions = array_map(function ($v) use ($d) {
            $data = json_decode((string) $v['data'], true);
            if ($d['kind'] === 'job' && is_array($data)) $data['files'] = Jobs::links($data['files'] ?? []);
            return ['version' => (int) $v['version'], 'note' => $v['note'], 'by' => $v['by_name'], 'at' => Db::isoOut((string) $v['updated_at']), 'data' => $data];
        }, Db::all('SELECT * FROM approved_draft_versions WHERE draft_id = ? ORDER BY version DESC', [$id]));
        return ['draft' => self::draftOut($d), 'versions' => $versions, 'before' => $base, 'names' => Activity::names([$base, $versions])];
    }

    /** Go back to an earlier version of a draft: it becomes the newest one, the versions in between stay. */
    private static function draftRestore(string $id, int $version): array
    {
        Db::tx(function () use ($id, $version) {
            $d = self::draftRow($id);
            if ($d['state'] !== 'draft') throw new HttpError(409, 'This draft is no longer open');
            $v = Db::one('SELECT data FROM approved_draft_versions WHERE draft_id = ? AND version = ?', [$id, $version]) ?? throw new HttpError(404, 'This version was not found');
            $data = json_decode((string) $v['data'], true);
            self::changed($d, $data, "Back to version $version", true);
            if ($d['saved_id']) DesignLibrary::replace($d['saved_id'], $data);
        });
        $d = self::draftRow($id);
        Activity::log(['action' => 'trace.draft_restore', 'section' => $d['section'], 'entity' => $d['kind'], 'entity_id' => $d['target_id'] ?? $d['revision_id'], 'detail' => ['title' => $d['title'], 'code' => self::code('drf', $d['no']), 'version' => $version]]);
        return self::draft($id);
    }

    /** Delete one approved draft, or bring it back. Only this draft: its submission, its job order and every version stay. */
    private static function draftRemove(string $id, bool $back, ?string $why): array
    {
        $d = self::draftRow($id);
        if ($d['state'] !== ($back ? 'removed' : 'draft')) throw new HttpError(409, 'This was already changed');
        Db::tx(function () use ($d, $back) {
            Db::run('UPDATE approved_drafts SET state = ? WHERE id = ?', [$back ? 'draft' : 'removed', $d['id']]);
            if ($d['saved_id']) Db::run('UPDATE design_saved SET deleted_at = ' . ($back ? 'NULL' : 'UTC_TIMESTAMP(6)') . ', updated_at = updated_at WHERE id = ?', [$d['saved_id']]);
        });
        Activity::log(['action' => $back ? 'trace.draft_back' : 'trace.draft_remove', 'section' => $d['section'], 'entity' => $d['kind'], 'entity_id' => $d['target_id'] ?? $d['revision_id'], 'detail' => array_filter(['title' => $d['title'], 'code' => self::code('drf', $d['no']), 'person' => $d['person_name'], 'job' => $d['job_code'], 'reason' => $why])]);
        return ['draft' => self::draftOut(self::draftRow($id))];
    }

    /** A saved design was deleted or brought back in the studio's library. */
    public static function savedGone(string $saved, bool $gone): void
    {
        Db::run('UPDATE approved_drafts SET state = ? WHERE saved_id = ? AND state = ?', [$gone ? 'removed' : 'draft', $saved, $gone ? 'draft' : 'removed']);
    }

    // ================================================ work in a job order ==
    /** Finished work of a job order is a submission like any other: one per person and job order, a new version each time it is handed in. */
    public static function handIn(array $job, string $person, ?string $text, array $files, mixed $answers = null, ?string $extra = null): void
    {
        $title = mb_substr(Jobs::code($job) . ': ' . $job['title'], 0, 300);
        $data = self::json(['text' => (string) $text, 'files' => $files]);
        $r = Db::one("SELECT * FROM content_revisions WHERE kind = 'job' AND target_id = ? AND author_id = ? AND status <> 'stored' ORDER BY no DESC LIMIT 1 FOR UPDATE", [$job['id'], $person]);
        $id = $r['id'] ?? Db::uuid();
        $step = self::json(self::step($r, 'pending', 'Handed in' . ($text !== null ? ': ' . $text : '')));
        if ($r) Db::run("UPDATE content_revisions SET title = ?, data = ?, author_comment = ?, status = 'pending', submitted_at = UTC_TIMESTAMP(6), history = ? WHERE id = ?", [$title, $data, $text, $step, $id]);
        else Db::run("INSERT INTO content_revisions (id, kind, target_id, section, op, title, data, status, author_id, author_comment, submitted_at, history) VALUES (?, 'job', ?, 'jobs', 'update', ?, ?, 'pending', ?, ?, UTC_TIMESTAMP(6), ?)", [$id, $job['id'], $title, $data, $person, $text, $step]);
        self::link(['id' => $id, 'author_id' => $person, 'job_id' => null], ['job_id' => $job['id'],
            'tasks' => array_unique([...array_column(Db::all('SELECT id FROM job_tasks WHERE job_id = ? AND done_at IS NOT NULL AND (person_id = ? OR done_by = ?)', [$job['id'], $person, $person]), 'id'), ...WorkReview::answered($answers)]), 'extra' => $extra]);
        self::snapshot($id, null, [], $answers);
    }

    /** The decision taken in the job order, on the submission that belongs to it. */
    public static function jobStep(string $job, string $person, string $to, ?string $text): void
    {
        $r = Db::one("SELECT * FROM content_revisions WHERE kind = 'job' AND target_id = ? AND author_id = ? ORDER BY no DESC LIMIT 1 FOR UPDATE", [$job, $person]);
        if (!$r) return;
        [$status, $note] = ['checked' => [null, 'Passed the first check'], 'returned' => ['changes_requested', 'Changes requested'], 'rejected' => ['rejected', 'Rejected'], 'completed' => ['accepted', 'Approved']][$to] ?? [null, null];
        if ($note === null || $r['status'] === $status) return;
        $was = $r['status'];
        $h = self::json(self::step($r, $status ?? 'checked', $note . ($text !== null ? ': ' . $text : '')));
        if ($status === null) { Db::run('UPDATE content_revisions SET history = ? WHERE id = ?', [$h, $r['id']]); return; }
        Db::run('UPDATE content_revisions SET status = ?, admin_feedback = ?, reviewed_by = ?, reviewed_at = UTC_TIMESTAMP(6), history = ? WHERE id = ?', [$status, $text, Ctx::uid(), $h, $r['id']]);
        if (!in_array($was, ['accepted', 'stored'], true)) self::decided($r['id'], $status, $text);   // opened again: the approval of that version stays on record
    }

    private static function step(?array $r, string $status, string $note): array
    {
        $h = json_decode((string) ($r['history'] ?? '[]'), true) ?: [];
        $h[] = ['at' => gmdate('c'), 'by' => Ctx::uid(), 'status' => $status, 'note' => mb_substr($note, 0, 500)];
        return array_slice($h, -100);
    }

    /** One line of what the job order asks for is done, or not after all. */
    private static function task(string $me, int $id, array $b): array
    {
        $t = Db::one('SELECT * FROM job_tasks WHERE id = ?', [$id]) ?? throw new HttpError(404, 'This was not found');
        $in = Db::value("SELECT 1 FROM job_people WHERE job_id = ? AND user_id = ? AND status IN ('new', 'accepted', 'in_progress', 'returned')", [$t['job_id'], $me]);
        if (!Jobs::sees($t['job_id'], $me, true) && !($in && ($t['person_id'] === null || $t['person_id'] === $me))) throw new HttpError(403, 'This part belongs to somebody else');
        $done = ($b['done'] ?? false) === true;
        Db::run('UPDATE job_tasks SET done_at = ' . ($done ? 'UTC_TIMESTAMP(6)' : 'NULL') . ', done_by = ?, done_name = ? WHERE id = ?', [$done ? $me : null, $done ? self::name($me) : null, $id]);
        Activity::log(['action' => $done ? 'job.task_done' : 'job.task_open', 'section' => 'jobs', 'entity' => 'job_orders', 'entity_id' => $t['job_id'], 'detail' => ['title' => $t['body']]]);
        return Jobs::open($me, $t['job_id']);
    }

    /**
     * The group activity of a job order: a line per person, and what was asked against what was done.
     * $full: this person looks after the job order; otherwise only their own work is shown in detail.
     */
    public static function job(array $j, array $people, string $me, bool $full): array
    {
        $subs = [];
        foreach (Db::all("SELECT id, no, kind, target_id, section, title, status, author_id, opened_at, submitted_at, reviewed_by, reviewed_at, updated_at, extra, round, op FROM content_revisions WHERE job_id = ? AND status <> 'discarded' ORDER BY updated_at DESC, no DESC", [$j['id']]) as $r) {
            if (!$full && $r['author_id'] !== $me) continue;
            $v = Db::one('SELECT places, decision, decider_name, decided_at FROM submission_versions WHERE revision_id = ? ORDER BY round DESC LIMIT 1', [$r['id']]);
            $draft = Db::one('SELECT id, no, place FROM approved_drafts WHERE revision_id = ? ORDER BY no DESC LIMIT 1', [$r['id']]);
            $subs[$r['id']] = ['id' => $r['id'], 'code' => self::code('sub', $r['no']), 'kind' => $r['kind'], 'title' => $r['title'], 'who' => $r['author_id'], 'state' => self::state($r), 'at' => Db::isoOut((string) ($r['submitted_at'] ?? $r['updated_at'])), 'changed_at' => Db::isoOut((string) $r['updated_at']),
                'changes' => array_column(json_decode((string) ($v['places'] ?? '[]'), true) ?: [], 'label'), 'extra' => $r['extra'], 'round' => (int) $r['round'], 'page' => (int) $r['round'] ? WorkReview::latest($r['id']) : null, 'tasks' => self::tasksOf($r['id']), 'by' => $v['decider_name'] ?? null, 'decided_at' => isset($v['decided_at']) ? Db::isoOut((string) $v['decided_at']) : null,
                'draft' => $draft ? ['id' => $draft['id'], 'code' => self::code('drf', $draft['no'])] : null];
        }
        $last = [];
        foreach (Db::all('SELECT user_id, MAX(created_at) AS at FROM job_notes WHERE job_id = ? GROUP BY user_id', [$j['id']]) as $n) $last[(string) $n['user_id']] = Db::isoOut((string) $n['at']);
        $rows = array_map(function ($p) use ($subs, $last, $me, $full) {
            $mine = array_values(array_filter($subs, fn($s) => $s['who'] === $p['user_id']));
            $at = max($last[$p['user_id']] ?? '', $mine[0]['changed_at'] ?? '', '');
            return ['id' => $p['user_id'], 'submissions' => $mine, 'last_at' => $at ?: null, 'open' => $full || $p['user_id'] === $me];
        }, $people);
        $done = fn(array $s) => in_array($s['state'], ['accepted', 'stored', 'approved'], true);
        $names = array_column($people, 'name', 'user_id');
        $open = (bool) array_filter($people, fn($p) => $p['user_id'] === $me && in_array($p['status'] ?? '', ['new', 'accepted', 'in_progress', 'returned'], true));   // released or finished: nothing to tick any more
        $verdicts = WorkReview::verdicts($j['id']);
        $tasks = [];
        foreach (Db::all('SELECT * FROM job_tasks WHERE job_id = ? ORDER BY sort, id', [$j['id']]) as $t) {
            $by = array_values(array_filter($subs, fn($s) => in_array((int) $t['id'], $s['tasks'], true) && !in_array($s['state'], ['rejected', 'withdrawn'], true)));
            // Ticked by the person who did it is a report; done is what somebody who looks after the job order, or an approval, confirmed.
            $sure = $t['done_at'] !== null && ($t['done_by'] === $j['created_by'] || !isset($names[$t['done_by']]));
            $state = match ($verdicts[(int) $t['id']] ?? null) { 'done' => 'done', 'partial' => 'partial', 'not_done' => 'open', 'different' => 'different', default => $sure || array_filter($by, $done) ? 'done' : ($by || $t['done_at'] !== null ? 'working' : 'open') };
            $tasks[] = ['id' => (int) $t['id'], 'text' => $t['body'], 'person' => $t['person_id'] ? ['id' => $t['person_id'], 'name' => $names[$t['person_id']] ?? ''] : null, 'state' => $state, 'ticked' => $t['done_at'] !== null, 'by' => $t['done_name'], 'at' => $t['done_at'] ? Db::isoOut((string) $t['done_at']) : null,
                'submissions' => array_column($by, 'id'), 'may' => $full || ($open && ($t['person_id'] === null || $t['person_id'] === $me))];
        }
        // Not asked for: a change that answers no line of the job order, and what the person says they changed besides.
        $extra = array_values(array_filter($subs, fn($s) => !in_array($s['state'], ['rejected', 'withdrawn', 'draft'], true) && (trim((string) $s['extra']) !== '' || ($tasks && !$s['tasks'] && $s['kind'] !== 'job'))));
        return ['rows' => $rows, 'tasks' => $tasks, 'extra' => array_map(fn($s) => ['id' => $s['id'], 'all' => !$s['tasks'] && $s['kind'] !== 'job'], $extra), 'full' => $full,
            'drafts' => $full && Ctx::isAdmin() ? array_map(self::draftOut(...), Db::all("SELECT * FROM approved_drafts WHERE job_id = ? AND state <> 'removed' ORDER BY no DESC", [$j['id']])) : []];
    }

    // ===================================================== work history ==
    private static function people(): array
    {
        $out = [];
        foreach (Db::all("SELECT p.id, p.full_name, p.email, p.role, p.staff_type, p.designation, p.is_active, p.deleted_at, r.no,
                (SELECT COUNT(*) FROM job_people x JOIN job_orders j ON j.id = x.job_id WHERE x.user_id = p.id AND j.cancelled_at IS NULL AND j.deleted_at IS NULL AND x.status IN ('new', 'accepted', 'in_progress', 'returned', 'done', 'checked')) AS jobs,
                (SELECT COUNT(*) FROM content_revisions c WHERE c.author_id = p.id AND c.status IN ('pending', 'admin_draft')) AS waiting,
                (SELECT COUNT(*) FROM content_revisions c WHERE c.author_id = p.id AND c.status IN " . self::CLOSED . ") AS approved,
                (SELECT MAX(a.created_at) FROM audit_log a WHERE a.actor = p.id) AS last_at
            FROM profiles p LEFT JOIN person_refs r ON r.user_id = p.id WHERE p.role <> 'customer' OR r.no IS NOT NULL ORDER BY COALESCE(NULLIF(p.full_name, ''), p.email)") as $p) {
            $out[] = ['id' => $p['id'], 'name' => $p['full_name'] ?: $p['email'], 'code' => self::personCode($p['id']), 'type' => $p['role'] === 'admin' ? 'administrator' : ($p['role'] === 'customer' ? 'student' : ($p['staff_type'] ?: 'employee')), 'about' => $p['designation'],
                'active' => (bool) ($p['is_active'] ?? 1) && $p['deleted_at'] === null, 'jobs' => (int) $p['jobs'], 'waiting' => (int) $p['waiting'], 'approved' => (int) $p['approved'], 'last_at' => $p['last_at'] ? Db::isoOut((string) $p['last_at']) : null, 'groups' => self::groupsOf($p['id'])];
        }
        return $out;
    }

    private static function groupsOf(string $user): array
    {
        return array_map(fn($g) => ['id' => $g['id'], 'name' => (string) $g['name'], 'code' => self::code('grp', $g['group_no'])],
            Db::all("SELECT c.id, c.name, c.group_no FROM team_chat_members m JOIN team_chats c ON c.id = m.chat_id WHERE m.user_id = ? AND m.member = 1 AND c.kind = 'group' AND c.closed_at IS NULL ORDER BY c.group_no", [$user]));
    }

    /**
     * What one person did, oldest record first: [{key, at, what, title, ...}]; only within one job order when $job is given.
     * $log: also other lines of the activity log. $gone: with the entries the administrator deleted from the history (marked).
     */
    public static function events(string $who, string $job, bool $log, bool $gone = false): array
    {
        $in = $job !== '' ? ' AND j.id = ?' : (Ctx::isAdmin() ? '' : ' AND j.deleted_at IS NULL');
        $arg = $job !== '' ? [$who, $job] : [$who];
        $hidden = JobRecord::hidden();
        $ev = [];
        $add = function (string $key, ?string $at, string $what, string $title, array $more = []) use (&$ev) { if ($at !== null && $at !== '') $ev[] = ['key' => $key, 'at' => $at, 'what' => $what, 'title' => $title] + $more; };
        foreach (Db::all("SELECT j.id, j.no, j.title, j.creator_name, p.area, p.task, p.given_at, p.name FROM job_people p JOIN job_orders j ON j.id = p.job_id WHERE p.user_id = ?$in ORDER BY j.no DESC LIMIT 200", $arg) as $j) {
            $ref = ['job' => ['id' => $j['id'], 'code' => Jobs::code($j)]];
            $add("g:{$j['id']}:$who", Db::isoOut((string) $j['given_at']), 'job.given', $j['title'], $ref + ['by' => $j['creator_name'], 'text' => trim(($j['area'] ? $j['area'] . '. ' : '') . (string) $j['task'])]);
            foreach (array_reverse(Db::all('SELECT * FROM job_notes WHERE job_id = ? AND ((user_id = ? AND about IS NULL) OR about = ?) ORDER BY id DESC LIMIT 100', [$j['id'], $who, $j['name']])) as $n) {
                if (in_array($n['status'], ['done', 'checked', 'returned', 'rejected'], true) && Db::value("SELECT 1 FROM content_revisions WHERE kind = 'job' AND target_id = ? AND author_id = ?", [$j['id'], $who])) continue;   // told by the submission below
                $add('n:' . $n['id'], Db::isoOut((string) $n['created_at']), 'job.' . ($n['status'] ?? 'note'), $j['title'], $ref + ['by' => $n['user_id'] === $who ? null : $n['user_name'], 'text' => (string) $n['body'], 'files' => count(json_decode((string) $n['files'], true) ?: [])]);
            }
        }
        $names = [];
        $who2 = function (?string $id) use (&$names, $who) { return $id === null || $id === $who ? null : ($names[$id] ??= self::name($id)); };
        foreach (Db::all('SELECT id, no, kind, target_id, section, title, status, opened_at, history, job_id, author_id, op FROM content_revisions WHERE author_id = ?' . ($job !== '' ? ' AND job_id = ?' : '') . ' ORDER BY updated_at DESC LIMIT 200', $arg) as $r) {
            if (!Ctx::isAdmin() && Jobs::gone($r['job_id'])) continue;
            $rounds = Db::all('SELECT id, review_key, places FROM submission_versions WHERE revision_id = ? ORDER BY round', [$r['id']]);
            $draft = Db::value('SELECT no FROM approved_drafts WHERE revision_id = ? ORDER BY no DESC LIMIT 1', [$r['id']]);
            $ref = ['submission' => ['id' => $r['id'], 'code' => self::code('sub', $r['no']), 'state' => self::state($r)], 'section' => $r['section'], 'job' => $r['job_id'] ? array_diff_key(self::jobHead($r['job_id']) ?? [], ['title' => 1]) : null, 'draft' => self::code('drf', $draft), 'locked' => in_array($r['status'], ['pending', 'admin_draft'], true)];
            $n = 0;
            $prev = null;
            foreach (json_decode((string) $r['history'], true) ?: [] as $h) {
                $s = (string) ($h['status'] ?? '');
                $sent = $s === 'pending';
                if ($s === 'draft' && $prev === 'draft') { $ev[count($ev) - 1]['at'] = Db::isoOut(Db::utc((string) $h['at'])); $ev[count($ev) - 1]['times'] = ($ev[count($ev) - 1]['times'] ?? 1) + 1; continue; }   // saved again and again: one line
                $prev = $s;
                if ($sent) $n++;
                $v = $rounds[$n - 1] ?? null;   // the version this step is about
                $text = preg_replace('/^[^:]*:\s*/', '', str_contains((string) ($h['note'] ?? ''), ':') ? (string) $h['note'] : '');
                $add('h:' . $r['id'] . ':' . substr(md5($h['at'] . $s), 0, 10), Db::isoOut(Db::utc((string) $h['at'])), 'sub.' . $s, (string) $r['title'], $ref + ['by' => $who2($h['by'] ?? null), 'text' => $text, 'page' => $v ? WorkReview::pageOf($v) : null] + ($sent ? ['changes' => array_column(json_decode((string) ($v['places'] ?? '[]'), true) ?: [], 'label')] : []));
            }
        }
        if ($log) {
            foreach (Db::all("SELECT id, action, entity, entity_id, detail, section, created_at FROM audit_log WHERE actor = ? AND outcome = 'ok' AND action NOT LIKE 'draft.%' AND action NOT LIKE 'job.%' AND action NOT LIKE '%password%'
                    AND action NOT LIKE 'review.%' AND action NOT IN ('page.visit', 'visit', 'files.upload') AND (old_value IS NOT NULL OR new_value IS NOT NULL OR action LIKE 'trace.%' OR action LIKE 'design.%') ORDER BY id DESC LIMIT 200", [$who]) as $a) {
                $d = json_decode((string) $a['detail'], true) ?: [];
                $add('a:' . $a['id'], Db::isoOut((string) $a['created_at']), 'log', (string) ($d['title'] ?? $d['name'] ?? ''), ['action' => $a['action'], 'entity' => $a['entity'], 'section' => $a['section']]);
            }
        }
        $out = [];
        foreach (array_reverse($ev) as $e) {   // steps of the same second keep their order, the later one first
            $h = $hidden[$e['key']] ?? null;
            if ($h === null) $out[] = $e; elseif ($gone) $out[] = $e + ['hidden' => $h];
        }
        usort($out, fn($a, $b) => strcmp((string) $b['at'], (string) $a['at']));
        return $out;
    }

    private static function history(string $me, string $who, string $job, bool $gone): array
    {
        $p = Db::isUuid($who) ? Db::one('SELECT id, full_name, email, role, staff_type, designation FROM profiles WHERE id = ?', [$who]) : null;
        $all = Ctx::isAdmin() || $who === $me;
        if (!$p || !($all || ($job !== '' && Jobs::sees($job, $me) && Db::value('SELECT 1 FROM job_people WHERE job_id = ? AND user_id = ?', [$job, $who])))) throw new HttpError(404, 'This history was not found');
        if ($job !== '' && !Ctx::isAdmin() && Jobs::gone($job)) throw new HttpError(404, 'This history was not found');
        $jobs = Db::all('SELECT j.id, j.no, j.title, j.cancelled_at, j.deleted_at, p.status, p.area, p.task FROM job_people p JOIN job_orders j ON j.id = p.job_id WHERE p.user_id = ?' . ($job !== '' ? ' AND j.id = ?' : ' AND j.deleted_at IS NULL') . ' ORDER BY j.no DESC LIMIT 200', $job !== '' ? [$who, $job] : [$who]);
        return ['person' => ['id' => $who, 'name' => $p['full_name'] ?: $p['email'], 'code' => self::personCode($who), 'type' => $p['role'] === 'admin' ? 'administrator' : ($p['role'] === 'customer' ? 'student' : ($p['staff_type'] ?: 'employee')), 'about' => $p['designation'], 'groups' => self::groupsOf($who)],
            'jobs' => array_map(fn($j) => ['id' => $j['id'], 'code' => Jobs::code($j), 'title' => $j['title'], 'area' => $j['area'], 'task' => $j['task'], 'status' => $j['cancelled_at'] !== null ? 'cancelled' : $j['status']], $jobs),
            'events' => array_slice(self::events($who, $job, $all && $job === '', $gone && Ctx::isAdmin()), 0, 400), 'mine' => $who === $me, 'admin' => Ctx::isAdmin()];
    }

    // ------------------------------------------------------------ helpers --
    private static function text(mixed $v, int $max): ?string
    {
        $s = is_scalar($v) ? mb_substr(trim((string) $v), 0, $max) : '';
        return $s === '' ? null : $s;
    }

    private static function json(mixed $v): ?string
    {
        return $v === null ? null : json_encode($v, JSON_UNESCAPED_UNICODE | JSON_UNESCAPED_SLASHES | JSON_PRESERVE_ZERO_FRACTION);
    }
}
