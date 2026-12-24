<?php
// FILE #1071 · API: job orders (functions/v1/jobs) · see docs/FILE-MAP.md
declare(strict_types=1);

namespace Crdc;

/**
 * A job order is work given to one or more people: staff, teachers, collaborators, and students of the student programme.
 *
 * Who may do what (Access.php, category "Job orders"; the administrator always may):
 *   everybody        sees the jobs given to them, answers them and reports on them; no permission needed
 *   jobs.give_…      gives job orders to that kind of people (staff, teachers, collaborators, students)
 *   jobs.change      changes the ones they gave; jobs.cancel cancels them
 *   jobs.check       checks finished work and passes it on; gives nothing and publishes nothing
 *   jobs.approve     decides about the work for job orders they gave (WorkReview.php); never their own work, and publishes nothing
 *   jobs.view        sees every job order
 *   jobs.manage      changes and cancels job orders that others gave
 *
 * Each person has their own progress:
 *   new → accepted → in_progress → done (waits for the first check) → checked (waits for the administrator) → completed
 *   done or checked → returned → done;  done or checked → rejected
 * Nobody turns a job down by themselves. Who cannot do it right now sends a request (ask); whoever may change the job order,
 * or the administrator, answers it: later (a new last day for this person), release (status declined), or keep.
 * Finished work is also a submission (Trace::handIn): the administrator decides it here or in Pending approvals.
 * The final approval is the administrator's, or, with jobs.approve, that of whoever gave the job order. Nobody checks their own work; where nobody else has jobs.check, finished
 * work waits for the administrator directly.
 * Files live in the private "jobs" storage, in the folder of the person who added them; links are made here, for the
 * people of the job only.
 */
final class Jobs
{
    public const OPEN = ['new', 'accepted', 'in_progress', 'returned'];
    /** The person's own steps: from => to. */
    private const OWN = ['accepted' => ['new'], 'in_progress' => ['new', 'accepted', 'returned'], 'done' => ['new', 'accepted', 'in_progress', 'returned']];
    /** The first check (jobs.check), the administrator's decision, and asking somebody again (who may change the job). */
    private const CHECK = ['checked' => ['done'], 'returned' => ['done'], 'rejected' => ['done']];
    private const FINAL = ['completed' => ['done', 'checked'], 'returned' => ['done', 'checked', 'completed'], 'rejected' => ['done', 'checked']];
    /** Whoever gave the job order, with jobs.approve: like the administrator, but what is done is not opened again. */
    private const GIVER = ['completed' => ['done', 'checked'], 'returned' => ['done', 'checked'], 'rejected' => ['done', 'checked']];
    private const AGAIN = ['new' => ['declined', 'rejected']];
    /** Work that was handed in at least once: what somebody with jobs.check sees. */
    private const HANDED_IN = "('done', 'checked', 'returned', 'completed', 'rejected')";
    private const GIVE = ['staff', 'teachers', 'collaborators', 'students'];
    private const SAY = ['accepted' => 'accepted the job', 'in_progress' => 'started the job', 
        'checked' => 'Your work passed the first check and is now with the administrator', 'completed' => 'Job done: your work is approved', 'rejected' => 'Your work was not accepted', 'returned' => 'Please correct your work', 'new' => 'You are asked again'];
    private const PRIORITY = ['low', 'normal', 'high', 'urgent'];

    public static function route(): never
    {
        $me = Ctx::requireUser()['id'];
        if ((Http::json()['action'] ?? '') === 'count') Http::send(['takes_part' => self::takesPart(), 'waiting' => self::waiting($me)]);
        if (!self::takesPart()) throw new HttpError(403, 'Job orders are for CRDC staff, collaborators and students');
        $b = Http::json();
        $id = (string) ($b['id'] ?? '');
        Http::send(match ((string) ($b['action'] ?? '')) {
            'list' => self::list($me, $b),
            'get' => self::get($me, $id),
            'people' => ['people' => $people = self::choices($me), 'groups' => self::groups(array_column($people, 'id')), 'projects' => self::projects()],
            'save' => self::save($me, $id, $b),
            'step' => self::step($me, $id, $b),
            'ask' => self::ask($me, $id, $b),
            'answer' => self::answer($me, $id, $b),
            'note' => self::note($me, $id, $b),
            'cancel' => self::cancel($me, $id),
            'record' => JobRecord::record($me, $id, $b),
            'withdraw' => JobRecord::withdraw($me, $id, $b),
            'withdraw_answer' => JobRecord::decideWithdrawal($me, $id, $b),
            'delete' => JobRecord::delete($me, $id, $b),
            'restore' => JobRecord::restore($me, $id),
            'deleted' => JobRecord::deleted(),
            'access' => self::access(),
            default => throw new HttpError(400, 'Unknown action'),
        });
    }

    // ------------------------------------------------------------- access --
    /** Staff of every kind, an active student, or anybody who still has a job. */
    public static function takesPart(): bool
    {
        $me = Ctx::uid();
        if ($me === null || !Ctx::isActive()) return false;
        return Ctx::isStaff() || (bool) Db::value("SELECT 1 FROM student_profiles WHERE user_id = ? AND status = 'active'", [$me]) || (bool) Db::value('SELECT 1 FROM job_people WHERE user_id = ? LIMIT 1', [$me]);
    }

    /** @param string $what change | cancel */
    public static function may(string $what, array $j, string $me): bool
    {
        return Ctx::isAdmin() || Ctx::can('jobs.manage') || ($j['created_by'] === $me && Ctx::can("jobs.$what"));
    }

    /** Did this person give the job order, and may they approve the work done for it? */
    private static function approves(array $j, string $me): bool
    {
        return ($j['created_by'] ?? null) === $me && Ctx::can('jobs.approve');
    }

    /** The kinds of people this person may give jobs to. */
    private static function gives(): array
    {
        return array_values(array_filter(self::GIVE, fn($k) => Ctx::isAdmin() || Ctx::can("jobs.give_$k")));
    }

    /** Active staff who make the first check, never of their own work. */
    private static function checkers(string $of = ''): array
    {
        return array_column(Db::all("SELECT id FROM profiles c WHERE " . self::CHECKER . ' AND c.id <> ?', [$of]), 'id');
    }
    private const CHECKER = "c.role <> 'customer' AND c.role <> 'admin' AND COALESCE(c.is_active, 1) = 1 AND c.deleted_at IS NULL AND FIND_IN_SET('jobs.check', c.permissions) > 0";

    public static function admins(): array
    {
        return array_column(Db::all("SELECT id FROM profiles WHERE role = 'admin' AND COALESCE(is_active, 1) = 1 AND deleted_at IS NULL"), 'id');
    }

    /** For the administrator: every team member and what they may do with job orders. Changed through staff-manage. */
    private static function access(): array
    {
        if (!Ctx::isAdmin()) throw new HttpError(403, 'Only the administrator decides who can give job orders');
        $people = array_map(fn($p) => ['id' => $p['id'], 'name' => $p['full_name'] ?: $p['email'], 'type' => $p['staff_type'] ?: 'employee', 'active' => (bool) ($p['is_active'] ?? 1),
            'actions' => array_values(array_filter($p['permissions'] !== null ? Access::parse((string) $p['permissions']) : Access::roleDefaults((string) $p['role']), fn($t) => str_starts_with($t, 'jobs.')))],
            Db::all("SELECT id, full_name, email, role, staff_type, is_active, permissions FROM profiles WHERE role NOT IN ('admin', 'customer') AND deleted_at IS NULL ORDER BY COALESCE(NULLIF(full_name, ''), email)"));
        $actions = [];
        foreach (Access::CATALOG['jobs'][2] as $k => $label) $actions[] = ['key' => "jobs.$k", 'label' => $label];
        return ['people' => $people, 'actions' => $actions];
    }

    /** The job order, if this person may read it. The same answer for "not yours" and "does not exist". */
    public static function job(string $id, string $me, bool $lock = false, bool $gone = false): array
    {
        $j = Db::isUuid($id) ? Db::one('SELECT * FROM job_orders WHERE id = ?' . ($lock ? ' FOR UPDATE' : ''), [$id]) : null;
        $ok = $j && (Ctx::isAdmin() || Ctx::can('jobs.view') || Ctx::can('jobs.manage') || $j['created_by'] === $me
            || (Ctx::can('jobs.check') && Db::value('SELECT 1 FROM job_people WHERE job_id = ? AND user_id <> ? AND status IN ' . self::HANDED_IN . ' LIMIT 1', [$id, $me]))
            || Db::value('SELECT 1 FROM job_people WHERE job_id = ? AND user_id = ?', [$id, $me]));
        if (!$ok || ($j['deleted_at'] !== null && !Ctx::isAdmin())) throw new HttpError(404, 'This job order was not found');
        if ($j['deleted_at'] !== null && !$gone) throw new HttpError(409, 'This job order is deleted. Restore it first.');
        return $j;
    }

    /** Does this person look after the job order (gave it, may see, check or manage it)? $change: may they change it? */
    public static function sees(string $id, string $me, bool $change = false): bool
    {
        $j = Db::isUuid($id) ? Db::one('SELECT * FROM job_orders WHERE id = ?', [$id]) : null;
        if (!$j || ($j['deleted_at'] !== null && !Ctx::isAdmin())) return false;
        if ($change) return self::may('change', $j, $me);
        return Ctx::isAdmin() || $j['created_by'] === $me || Ctx::can('jobs.view') || Ctx::can('jobs.manage')
            || (Ctx::can('jobs.check') && (bool) Db::value('SELECT 1 FROM job_people WHERE job_id = ? AND user_id <> ? AND status IN ' . self::HANDED_IN . ' LIMIT 1', [$id, $me]));
    }

    /** Was this job order deleted by the administrator? No work can be done for it then. */
    public static function gone(?string $id): bool
    {
        return $id !== null && (bool) Db::value('SELECT 1 FROM job_orders WHERE id = ? AND deleted_at IS NOT NULL', [$id]);
    }

    /** Finished work of this person goes to the administrator directly: nobody else can check it. */
    public static function straightToAdmin(string $user): bool { return !array_diff(self::$checkers ??= self::checkers(), [$user]); }
    private static ?array $checkers = null;

    public static function brief(string $id): ?array
    {
        $j = Db::one('SELECT id, no, title FROM job_orders WHERE id = ?', [$id]);
        return $j ? ['id' => $j['id'], 'code' => self::code($j), 'title' => $j['title']] : null;
    }

    /** The job order as this person sees it, for other parts of the API that changed something in it. */
    public static function open(string $me, string $id): array { return self::get($me, $id); }

    /** The administrator decided in Pending approvals about work that was handed in here. */
    public static function decide(array $rev, string $to, ?string $text): void
    {
        self::step((string) Ctx::uid(), (string) $rev['target_id'], ['to' => $to, 'person' => $rev['author_id'], 'text' => $text]);
    }

    /**
     * Work for a job order was published or saved as a draft: that person's part of the job is done, unless something else
     * they sent for it is still being decided or corrected. Inside Review's transaction; returns what to tell afterwards.
     */
    public static function finish(array $rev, string $how): ?callable
    {
        if ($rev['kind'] === 'job' || ($rev['job_id'] ?? null) === null) return null;
        $me = (string) Ctx::uid();
        $j = Db::one('SELECT * FROM job_orders WHERE id = ? AND cancelled_at IS NULL AND deleted_at IS NULL FOR UPDATE', [$rev['job_id']]);
        $p = $j ? Db::one("SELECT * FROM job_people WHERE job_id = ? AND user_id = ? AND status IN ('new', 'accepted', 'in_progress', 'returned', 'done', 'checked') FOR UPDATE", [$j['id'], $rev['author_id']]) : null;
        if (!$p) return null;
        if (Db::value("SELECT 1 FROM content_revisions WHERE job_id = ? AND author_id = ? AND id <> ? AND kind <> 'job' AND (status IN ('pending', 'admin_draft', 'accepted', 'changes_requested') OR (status = 'draft' AND round > 0)) LIMIT 1", [$j['id'], $rev['author_id'], $rev['id']])) return null;
        Db::run("UPDATE job_people SET status = 'completed', status_at = UTC_TIMESTAMP(6), ask_at = NULL, ask_text = NULL, ask_until = NULL, reopened_at = NULL WHERE job_id = ? AND user_id = ?", [$j['id'], $rev['author_id']]);
        self::write($j, $me, "$how: " . $rev['title'], [], 'completed', $p['name']);
        if (in_array($p['status'], ['done', 'checked', 'returned'], true)) Trace::jobStep($j['id'], $rev['author_id'], 'completed', null);
        Activity::log(['action' => 'job.completed', 'section' => 'jobs', 'entity' => 'job_orders', 'entity_id' => $j['id'], 'detail' => ['title' => $j['title'], 'person' => $p['name']], 'old' => ['progress' => $p['status']], 'new' => ['progress' => 'completed']]);
        return function () use ($j, $p, $rev, $how, $me) {
            $code = self::code($j);
            JobRecord::allDone($j['id']);
            self::tell([$rev['author_id']], 'job.completed', self::SAY['completed'] . " ($code)", $j['title'] . "\n\n$how: " . $rev['title'], $j, $me);
            self::tell(array_diff([$j['created_by']], [$rev['author_id']]), 'job.completed', "The job of {$p['name']} is done ($code)", $j['title'] . "\n\n$how: " . $rev['title'], $j, $me);
        };
    }

    /** An approved draft was opened again for more work: so is that person's part of the job order. */
    public static function reopened(string $job, string $person, string $text): void
    {
        if (Db::value("SELECT 1 FROM job_people p JOIN job_orders j ON j.id = p.job_id WHERE p.job_id = ? AND p.user_id = ? AND p.status = 'completed' AND j.cancelled_at IS NULL AND j.deleted_at IS NULL", [$job, $person])) self::step((string) Ctx::uid(), $job, ['to' => 'returned', 'person' => $person, 'text' => $text]);
    }

    /** What waits for this person: jobs to answer or correct, and work of others to check (the number in the menu). */
    public static function waiting(string $me): int
    {
        $n = (int) Db::value("SELECT COUNT(*) FROM job_people p JOIN job_orders j ON j.id = p.job_id WHERE p.user_id = ? AND p.status IN ('new', 'returned') AND j.cancelled_at IS NULL AND j.deleted_at IS NULL", [$me]);
        // withdrawal requests this person can answer
        $n += (int) Db::value("SELECT COUNT(*) FROM job_withdrawals w JOIN job_orders j ON j.id = w.job_id WHERE w.state = 'requested' AND j.cancelled_at IS NULL AND j.deleted_at IS NULL AND COALESCE(w.user_id, '') <> ? AND (? = 1 OR (? = 1 AND j.created_by = ?))", [$me, Ctx::isAdmin() || Ctx::can('jobs.manage') ? 1 : 0, Ctx::can('jobs.change') ? 1 : 0, $me]);
        // requests of people who cannot do it right now
        $n += (int) Db::value('SELECT COUNT(*) FROM job_people p JOIN job_orders j ON j.id = p.job_id WHERE j.cancelled_at IS NULL AND j.deleted_at IS NULL AND p.ask_at IS NOT NULL AND p.user_id <> ? AND (? = 1 OR (? = 1 AND j.created_by = ?))',
            [$me, Ctx::isAdmin() || Ctx::can('jobs.manage') ? 1 : 0, Ctx::can('jobs.change') ? 1 : 0, $me]);
        if (Ctx::isAdmin()) {
            $n += (int) Db::value("SELECT COUNT(*) FROM job_people p JOIN job_orders j ON j.id = p.job_id WHERE j.cancelled_at IS NULL AND j.deleted_at IS NULL AND (p.status = 'checked'
                OR (p.status = 'done' AND NOT EXISTS (SELECT 1 FROM profiles c WHERE c.id <> p.user_id AND " . self::CHECKER . ')))');
        } elseif (Ctx::can('jobs.check')) {
            $n += (int) Db::value("SELECT COUNT(*) FROM job_people p JOIN job_orders j ON j.id = p.job_id WHERE p.status = 'done' AND p.user_id <> ? AND j.cancelled_at IS NULL AND j.deleted_at IS NULL", [$me]);
        }
        return $n;
    }

    // --------------------------------------------------------------- read --
    private static function list(string $me, array $b): array
    {
        $see = Ctx::isAdmin() || Ctx::can('jobs.view') || Ctx::can('jobs.manage');
        $give = (bool) self::gives();
        $check = Ctx::isAdmin() || Ctx::can('jobs.check');
        $which = (string) ($b['which'] ?? '');
        if (!in_array($which, ['mine', 'given', 'check', 'all'], true)) $which = $see ? 'all' : ($check ? 'check' : ($give ? 'given' : 'mine'));
        if ($which === 'all' && !$see) throw new HttpError(403, 'You can see only your own job orders');
        if ($which === 'check' && !$check) throw new HttpError(403, 'You need the permission to check work');
        [$sql, $p] = match ($which) {
            'mine' => ['SELECT j.* FROM job_orders j JOIN job_people x ON x.job_id = j.id WHERE x.user_id = ? AND j.deleted_at IS NULL', [$me]],
            'given' => ['SELECT j.* FROM job_orders j WHERE j.created_by = ? AND j.deleted_at IS NULL', [$me]],
            'check' => ['SELECT j.* FROM job_orders j WHERE j.deleted_at IS NULL AND EXISTS (SELECT 1 FROM job_people x WHERE x.job_id = j.id AND x.user_id <> ? AND x.status IN ' . self::HANDED_IN . ')', [$me]],
            default => ['SELECT j.* FROM job_orders j WHERE j.deleted_at IS NULL', []],
        };
        $jobs = Db::all($sql . ' ORDER BY j.no DESC LIMIT 500', $p);
        $people = self::peopleOf(array_column($jobs, 'id'));
        $stages = JobRecord::stages(array_column($jobs, null, 'id'), $people);
        return [
            'jobs' => array_map(fn($j) => self::head($j, $people[$j['id']] ?? [], $me, $stages[$j['id']] ?? []), $jobs), 'which' => $which, 'today' => self::today(),
            'may' => ['give' => $give, 'check' => $check, 'access' => Ctx::isAdmin(), 'all' => $see, 'mine' => !Ctx::isAdmin(), 'deleted' => Ctx::isAdmin()],
        ];
    }

    /** @return array<string,array> job id => its people */
    private static function peopleOf(array $ids): array
    {
        $out = [];
        if ($ids) foreach (Db::all('SELECT * FROM job_people WHERE job_id IN (' . implode(',', array_fill(0, count($ids), '?')) . ') ORDER BY name', $ids) as $r) $out[$r['job_id']][] = $r;
        return $out;
    }

    private static function head(array $j, array $people, string $me, array $stages): array
    {
        $mine = null;
        $later = null;
        foreach ($people as $p) if ($p['user_id'] === $me) { $mine = self::shown($p); $later = $p['later_until']; }
        return [
            'id' => $j['id'], 'code' => self::code($j), 'title' => $j['title'], 'priority' => $j['priority'], 'due_on' => $j['due_on'], 'place' => $j['place'],
            'by' => $j['created_by'] === $me ? 'You' : (string) $j['creator_name'], 'created_at' => Db::isoOut((string) $j['created_at']), 'cancelled' => $j['cancelled_at'] !== null,
            'state' => self::state($j, $people), 'stage' => JobRecord::together($stages), 'mine' => $mine, 'my_due' => $later, 'group' => Trace::group($j['group_id']),
            'people' => array_map(fn($p) => ['id' => $p['user_id'], 'name' => $p['name'], 'status' => self::shown($p), 'stage' => $stages[$p['user_id']] ?? null, 'me' => $p['user_id'] === $me, 'seen' => $p['seen_at'] !== null, 'at' => Db::isoOut((string) $p['status_at']),
                'area' => $p['area'], 'later' => $p['later_until'], 'ask' => $p['ask_at'] !== null, 'released' => $p['status'] === 'declined', 'reopened' => $p['reopened_at'] !== null], $people),
        ];
    }

    public static function code(array $j): string { return 'CRDC-JO-' . str_pad((string) $j['no'], 4, '0', STR_PAD_LEFT); }

    private static function today(): string { return (new \DateTimeImmutable('now', new \DateTimeZone('Asia/Kolkata')))->format('Y-m-d'); }

    /** Finished work that nobody but the administrator can check is shown as waiting for the administrator. */
    private static function shown(array $p): string
    {
        return $p['status'] === 'done' && self::straightToAdmin($p['user_id']) ? 'to_admin' : $p['status'];
    }

    /** The whole job in one word, from everybody's progress: final | check | open | completed | rejected | declined | cancelled. */
    private static function state(array $j, array $people): string
    {
        if ($j['cancelled_at'] !== null) return 'cancelled';
        $s = array_map(self::shown(...), $people);
        if (array_intersect($s, ['checked', 'to_admin'])) return 'final';
        if (in_array('done', $s, true)) return 'check';
        if (array_intersect($s, self::OPEN)) return 'open';
        return in_array('completed', $s, true) ? 'completed' : (in_array('rejected', $s, true) ? 'rejected' : 'declined');
    }

    private static function get(string $me, string $id): array
    {
        $j = self::job($id, $me, false, true);
        Db::run('UPDATE job_people SET seen_at = UTC_TIMESTAMP(6) WHERE job_id = ? AND user_id = ? AND seen_at IS NULL', [$id, $me]);
        $people = self::peopleOf([$id])[$id] ?? [];
        $full = self::sees($id, $me);
        $head = self::head($j, $people, $me, JobRecord::stages([$id => $j], [$id => $people])[$id] ?? []);
        $live = $j['deleted_at'] === null;
        $mine = in_array($me, array_column($people, 'user_id'), true);
        foreach ($people as $i => $p) {   // the reference ID, the person's own part, and what they asked (for those who answer it, and themselves)
            $head['people'][$i] += ['code' => Trace::personCode($p['user_id']), 'task' => $p['task']];
            if ($p['ask_at'] !== null && ($full || $p['user_id'] === $me)) $head['people'][$i]['asked'] = ['text' => $p['ask_text'], 'until' => $p['ask_until'], 'at' => Db::isoOut((string) $p['ask_at'])];
        }
        return ['job' => $head + ['project' => Trace::project($j['request_id']), 'work' => Trace::job($j, $people, $me, $full),
            'details' => $j['details'], 'files' => self::links(json_decode((string) $j['files'], true) ?: []), 'change' => $live && self::may('change', $j, $me), 'cancel' => $live && self::may('cancel', $j, $me), 'delete' => $live && Ctx::isAdmin(), 'deleted' => $live ? null : JobRecord::deletion($j),
            'asks' => $mine ? array_map(fn($a) => ['ref' => $a[0], 'text' => $a[1]], WorkReview::instructions($j, $me)) : [], 'in_group' => $mine && $j['group_id'] !== null && (bool) Db::value('SELECT 1 FROM team_chat_members WHERE chat_id = ? AND user_id = ? AND member = 1', [$j['group_id'], $me]),
            'withdrawals' => array_values(array_filter(JobRecord::withdrawals($id, $me, $full), fn($w) => $w['state'] === 'requested')), 'check' => !$live ? null : (Ctx::isAdmin() || self::approves($j, $me) ? 'final' : (Ctx::can('jobs.check') ? 'first' : null)),
            'notes' => array_map(fn($n) => ['by' => $n['user_id'] === $me ? 'You' : $n['user_name'], 'about' => $n['about'], 'status' => $n['status'], 'text' => (string) $n['body'],
                'files' => self::links(json_decode((string) $n['files'], true) ?: []), 'at' => Db::isoOut((string) $n['created_at'])], Db::all('SELECT * FROM job_notes WHERE job_id = ? ORDER BY id', [$id])),
        ], 'today' => self::today()];
    }

    /** Files with an address that works for a day, for people who may see them. */
    public static function links(array $files): array
    {
        return array_map(fn($f) => ['path' => $f['path'], 'name' => $f['name'], 'size' => $f['size'], 'type' => explode(';', Storage::mime((string) $f['path']))[0], 'url' => Storage::grant('jobs', (string) $f['path'], 86400)] + (isset($f['side']) ? ['side' => $f['side']] : []), $files);
    }

    /** Everybody this person can give a job order to. */
    private static function choices(string $me): array
    {
        $kinds = self::gives();
        if (!$kinds && !Ctx::can('jobs.manage') && !Ctx::can('jobs.change')) throw new HttpError(403, 'You need the permission to give job orders');
        $out = [];
        foreach (Db::all("SELECT p.id, p.full_name, p.email, p.role, p.staff_type, p.designation, s.display_name FROM profiles p LEFT JOIN student_profiles s ON s.user_id = p.id AND s.status = 'active'
                WHERE p.role <> 'admin' AND COALESCE(p.is_active, 1) = 1 AND p.deleted_at IS NULL AND p.id <> ? AND (p.role <> 'customer' OR s.user_id IS NOT NULL) ORDER BY COALESCE(NULLIF(p.full_name, ''), s.display_name, p.email)", [$me]) as $p) {
            $student = $p['role'] === 'customer';
            if (!in_array($student ? 'students' : match ($p['staff_type']) { 'teacher' => 'teachers', 'collaborator' => 'collaborators', default => 'staff' }, $kinds, true)) continue;
            $out[] = ['id' => $p['id'], 'name' => $p['full_name'] ?: ($p['display_name'] ?: $p['email']), 'type' => $student ? 'student' : ($p['staff_type'] ?: 'employee'), 'about' => $student ? null : $p['designation']];
        }
        return $out;
    }

    /** The groups of Messages, with those of their members this person can give a job order to. */
    private static function groups(array $can): array
    {
        $out = [];
        foreach (Db::all("SELECT c.id, c.name, m.user_id FROM team_chats c JOIN team_chat_members m ON m.chat_id = c.id AND m.member = 1 WHERE c.kind = 'group' AND c.closed_at IS NULL ORDER BY c.group_no") as $r) {
            $out[$r['id']] ??= Trace::group($r['id']) + ['people' => []];
            if (in_array($r['user_id'], $can, true)) $out[$r['id']]['people'][] = $r['user_id'];
        }
        return array_values(array_filter($out, fn($g) => $g['people']));
    }

    /** Commissions and other requests a job order can belong to: only for people who may open them. */
    private static function projects(): array
    {
        if (!Ctx::isAdmin() && !Ctx::can('requests.view')) return [];
        return array_map(fn($r) => Trace::project($r['id']), Db::all("SELECT id FROM requests WHERE status NOT IN ('declined', 'closed') AND kind IN ('commission', 'material', 'collaboration', 'research_submission', 'fellowship', 'conservation') ORDER BY created_at DESC LIMIT 200"));
    }

    // -------------------------------------------------------------- write --
    /** Files just added by the caller, or already in this job order. */
    private static function files(string $me, mixed $list, array $had = []): array
    {
        $old = array_column($had, null, 'path');
        $out = [];
        foreach (is_array($list) ? $list : [] as $f) {
            $path = is_array($f) && is_string($f['path'] ?? null) ? $f['path'] : '';
            if (isset($old[$path])) { $out[$path] = $old[$path]; continue; }
            if (!str_starts_with($path, $me . '/') || Storage::grant('jobs', $path, 60) === null) throw new HttpError(400, 'A file did not arrive. Please add it again.');
            $name = is_scalar($f['name'] ?? null) ? trim((string) $f['name']) : '';
            $out[$path] = ['path' => $path, 'name' => mb_substr($name ?: basename($path), 0, 200), 'size' => (int) filesize(Storage::localPath('jobs', $path))] + (in_array($f['side'] ?? null, ['before', 'after'], true) ? ['side' => $f['side']] : []);
        }
        if (count($out) > 20) throw new HttpError(400, 'Add up to 20 files');
        return array_values($out);
    }

    public static function text(mixed $v, int $max, string $what): ?string
    {
        $s = is_scalar($v) ? trim((string) $v) : '';
        if (mb_strlen($s) > $max) throw new HttpError(400, "$what can have up to " . number_format($max) . ' characters');
        return $s === '' ? null : $s;
    }

    private static function myName(string $me): string
    {
        return (string) (Db::value("SELECT COALESCE(NULLIF(full_name, ''), email) FROM profiles WHERE id = ?", [$me]) ?? '');
    }

    /** Give a new job order, or change one. */
    private static function save(string $me, string $id, array $b): array
    {
        $new = $id === '';
        if ($new && !self::gives()) throw new HttpError(403, 'You need the permission to give job orders');
        $title = self::text($b['title'] ?? null, 160, 'The title') ?? throw new HttpError(400, 'Write what the job is');
        $priority = in_array($b['priority'] ?? null, self::PRIORITY, true) ? $b['priority'] : 'normal';
        $due = self::text($b['due_on'] ?? null, 10, 'The date');
        if ($due !== null && (!preg_match('/^(\d{4})-(\d\d)-(\d\d)$/', $due, $m) || !checkdate((int) $m[2], (int) $m[3], (int) $m[1]))) throw new HttpError(400, 'Choose a real date');
        $row = ['title' => $title, 'details' => self::text($b['details'] ?? null, 10000, 'The details'), 'place' => self::text($b['place'] ?? null, 160, 'The place'), 'priority' => $priority, 'due_on' => $due];
        $want = array_values(array_unique(array_filter(is_array($b['people'] ?? null) ? $b['people'] : [], fn($x) => is_string($x) && Db::isUuid($x))));
        if (!$want) throw new HttpError(400, 'Choose at least one person');
        if (count($want) > 100) throw new HttpError(400, 'Choose up to 100 people');
        $parts = [];   // each person's programme or work area, and their own part
        foreach (is_array($b['parts'] ?? null) ? $b['parts'] : [] as $u => $x) if (is_array($x)) $parts[$u] = ['area' => self::text($x['area'] ?? null, 160, 'The work area'), 'task' => self::text($x['task'] ?? null, 1000, 'The task')];
        $asks = [];    // what the job order asks for, line by line
        foreach (is_array($b['tasks'] ?? null) ? $b['tasks'] : [] as $x) if (is_array($x) && ($t = self::text($x['text'] ?? null, 500, 'Each line')) !== null) $asks[] = ['id' => (int) ($x['id'] ?? 0), 'text' => $t, 'person' => in_array($x['person'] ?? null, $want, true) ? $x['person'] : null];
        if (count($asks) > 60) throw new HttpError(400, 'Write up to 60 lines');
        $tell = Db::tx(function () use ($me, &$id, $new, $row, $want, $b, $parts, $asks): array {
            $j = $new ? null : self::job($id, $me, true);
            if ($j && !self::may('change', $j, $me)) throw new HttpError(403, 'You cannot change this job order');
            if ($j && $j['cancelled_at'] !== null) throw new HttpError(409, 'This job order is cancelled');
            if (($due = $row['due_on']) !== null && $due < self::today() && $due !== ($j['due_on'] ?? null)) throw new HttpError(400, 'The date is already over');
            $files = self::files($me, $b['files'] ?? [], json_decode((string) ($j['files'] ?? '[]'), true) ?: []);
            $row['files'] = json_encode($files, JSON_UNESCAPED_UNICODE | JSON_UNESCAPED_SLASHES);
            $group = self::linked($b, 'group_id', $j, fn($x) => Db::value("SELECT 1 FROM team_chats WHERE id = ? AND kind = 'group' AND closed_at IS NULL", [$x]), 'This group does not exist any more');
            $project = self::linked($b, 'request_id', $j, fn($x) => (Ctx::isAdmin() || Ctx::can('requests.view')) && Db::value('SELECT 1 FROM requests WHERE id = ?', [$x]), 'This project was not found');
            $have = $j ? array_column(Db::all('SELECT user_id, name, status, area, task FROM job_people WHERE job_id = ?', [$id]), null, 'user_id') : [];
            $hadAsks = $j ? Db::all('SELECT id, body, person_id FROM job_tasks WHERE job_id = ? ORDER BY sort, id', [$id]) : [];
            $names = array_column(self::choices($me), 'name', 'id');
            $add = array_values(array_diff($want, array_keys($have)));
            foreach ($add as $u) if (!isset($names[$u])) throw new HttpError(400, $new || Ctx::isAdmin() ? 'You cannot give a job order to one of these people' : 'You cannot add one of these people');
            $gone = array_diff(array_keys($have), $want);
            foreach ($gone as $u) if (in_array($have[$u]['status'], ['done', 'checked', 'completed', 'rejected'], true)) throw new HttpError(409, $have[$u]['name'] . ' has already done this job and stays in it');
            if ($new) {
                $id = Db::uuid();
                Db::run('INSERT INTO job_orders (title, details, place, priority, due_on, files, id, created_by, creator_name) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)', [...array_values($row), $id, $me, self::myName($me)]);
            } else {
                Db::run('UPDATE job_orders SET title = ?, details = ?, place = ?, priority = ?, due_on = ?, files = ? WHERE id = ?', [...array_values($row), $id]);
            }
            foreach ($add as $u) Db::run('INSERT INTO job_people (job_id, user_id, name) VALUES (?, ?, ?)', [$id, $u, $names[$u]]);
            foreach ($gone as $u) Db::run('DELETE FROM job_people WHERE job_id = ? AND user_id = ?', [$id, $u]);
            foreach ($add as $u) JobRecord::touch($id, $u);
            Db::run('UPDATE job_orders SET group_id = ?, request_id = ? WHERE id = ?', [$group, $project, $id]);
            $newPart = [];
            foreach ($want as $u) if (isset($parts[$u]) && ($parts[$u]['area'] !== ($have[$u]['area'] ?? null) || $parts[$u]['task'] !== ($have[$u]['task'] ?? null))) {
                Db::run('UPDATE job_people SET area = ?, task = ? WHERE job_id = ? AND user_id = ?', [$parts[$u]['area'], $parts[$u]['task'], $id, $u]);
                if (isset($have[$u])) $newPart[] = $u;
            }
            $old = array_column($hadAsks, null, 'id');
            if (array_key_exists('tasks', $b)) {   // a line that stays keeps its ID, and with it what was done for it
                $stay = array_filter(array_column($asks, 'id'), fn($x) => isset($old[$x]));
                foreach (array_diff(array_keys($old), $stay) as $x) Db::run('DELETE FROM job_tasks WHERE id = ?', [$x]);
                foreach ($asks as $n => $a) {
                    if (isset($old[$a['id']])) { Db::run('UPDATE job_tasks SET body = ?, person_id = ?, sort = ? WHERE id = ?', [$a['text'], $a['person'], $n, $a['id']]); unset($old[$a['id']]); }
                    else Db::run('INSERT INTO job_tasks (job_id, body, person_id, sort) VALUES (?, ?, ?, ?)', [$id, $a['text'], $a['person'], $n]);
                }
            }
            $show = fn(array $r, array $who) => array_diff_key($r, ['files' => 1]) + ['files' => array_column(json_decode((string) $r['files'], true) ?: [], 'name'), 'people' => array_values($who)];
            $part = fn(array $p, string $n) => ($p['area'] ?? null) || ($p['task'] ?? null) ? $n . ': ' . implode('. ', array_filter([$p['area'] ?? null, $p['task'] ?? null])) : null;
            $rest = fn(?string $g, ?string $q, array $w, array $l) => ['group' => Trace::group($g)['name'] ?? null, 'project' => Trace::project($q)['code'] ?? null, 'work' => array_values(array_filter($w)), 'asked' => $l];
            $before = $j ? $show(array_intersect_key($j, $row), array_column($have, 'name')) + $rest($j['group_id'], $j['request_id'], array_map(fn($p) => $part($p, $p['name']), array_values($have)), array_column($hadAsks, 'body')) : null;
            $after = $show($row, array_map(fn($u) => $have[$u]['name'] ?? $names[$u], $want)) + $rest($group, $project,
                array_map(fn($u) => $part($parts[$u] ?? $have[$u] ?? [], $have[$u]['name'] ?? $names[$u]), $want), array_key_exists('tasks', $b) ? array_column($asks, 'text') : array_column($hadAsks, 'body'));
            if ($before) foreach (['people', 'work'] as $k) { sort($before[$k]); sort($after[$k]); }
            $changed = $before ? array_keys(array_filter($after, fn($v, $k) => $v !== $before[$k], ARRAY_FILTER_USE_BOTH)) : [];
            if (!$j || $changed) {
                Activity::log(['action' => $new ? 'job.give' : 'job.update', 'section' => 'jobs', 'entity' => 'job_orders', 'entity_id' => $id, 'detail' => ['title' => $row['title']],
                    'old' => $before ? array_intersect_key($before, array_flip($changed)) : null, 'new' => $before ? array_intersect_key($after, array_flip($changed)) : $after]);
            }
            $stay = array_diff(array_keys(array_filter($have, fn($p) => in_array($p['status'], self::OPEN, true))), $gone);
            return ['add' => $add, 'gone' => $gone, 'changed' => array_diff($changed, ['people', 'work', 'group', 'project']) ? $stay : array_values(array_intersect($stay, $newPart)), 'admins' => $j && $changed ? $changed : []];
        });
        $j = Db::one('SELECT * FROM job_orders WHERE id = ?', [$id]);
        $about = $j['title'] . ($j['due_on'] ? "\nTo be finished by " . self::day($j['due_on']) . '.' : '') . ($j['priority'] === 'urgent' ? "\nThis is urgent." : '');
        self::tell($tell['add'], 'job.given', 'Job order ' . self::code($j) . ' for you', "$about\n" . ($j['details'] !== null ? "\n" . mb_substr($j['details'], 0, 600) . "\n" : '') . "\nGiven by " . $j['creator_name'] . '.', $j, $me);
        self::tell($tell['changed'], 'job.changed', 'Job order ' . self::code($j) . ' was changed', $about, $j, $me);
        // Somebody else changed an active job order: the administrators hear of it.
        if ($tell['admins']) self::tell(self::admins(), 'job.updated', self::myName($me) . ' changed ' . self::code($j), $j['title'] . "\nChanged: " . implode(', ', array_map(fn($k) => ['due_on' => 'last day', 'work' => 'work areas and tasks', 'asked' => 'what has to be done'][$k] ?? $k, $tell['admins'])) . '.', $j, $me);
        self::tell($tell['gone'], 'job.withdrawn', 'Job order ' . self::code($j) . ' is no longer yours', $j['title'] . "\nYou do not need to do this job any more.", $j, $me, false);
        return self::get($me, $id);
    }

    /** A linked record named in the form: kept when it is not named, emptied, or changed to one this person may use. */
    private static function linked(array $b, string $key, ?array $j, \Closure $ok, string $say): ?string
    {
        $was = $j[$key] ?? null;
        if (!array_key_exists($key, $b)) return $was;
        $x = is_string($b[$key]) && $b[$key] !== '' ? $b[$key] : null;
        if ($x !== null && $x !== $was && !(Db::isUuid($x) && $ok($x))) throw new HttpError(400, $say);
        return $x;
    }

    private static function date(mixed $v, bool $need): ?string
    {
        $s = is_string($v) ? trim($v) : '';
        if ($s === '' && !$need) return null;
        if (!preg_match('/^(\d{4})-(\d\d)-(\d\d)$/', $s, $m) || !checkdate((int) $m[2], (int) $m[3], (int) $m[1])) throw new HttpError(400, 'Choose a real date');
        if ($s < self::today()) throw new HttpError(400, 'The date is already over');
        return $s;
    }

    /** "I cannot do it right now": a request, with the reason. The job stays theirs until it is answered. */
    private static function ask(string $me, string $id, array $b): array
    {
        $text = self::text($b['text'] ?? null, 2000, 'The reason') ?? throw new HttpError(400, 'Write why you cannot do it right now');
        $until = self::date($b['until'] ?? null, false);
        $j = Db::tx(function () use ($me, $id, $text, $until): array {
            $j = self::job($id, $me, true);
            if ($j['cancelled_at'] !== null) throw new HttpError(409, 'This job order is cancelled');
            $p = Db::one('SELECT * FROM job_people WHERE job_id = ? AND user_id = ? FOR UPDATE', [$id, $me]) ?? throw new HttpError(403, 'This job order was not given to you');
            if (!in_array($p['status'], self::OPEN, true)) throw new HttpError(409, 'There is nothing to do for you in this job order now');
            if ($p['ask_at'] !== null) throw new HttpError(409, 'Your request is already waiting for an answer');
            Db::run('UPDATE job_people SET ask_at = UTC_TIMESTAMP(6), ask_text = ?, ask_until = ? WHERE job_id = ? AND user_id = ?', [$text, $until, $id, $me]);
            self::write($j, $me, $text . ($until !== null ? "\nPossible by " . self::day($until) . '.' : ''), [], 'asked');
            Activity::log(['action' => 'job.asked', 'section' => 'jobs', 'entity' => 'job_orders', 'entity_id' => $id, 'detail' => ['title' => $j['title'], 'reason' => $text, 'until' => $until]]);
            return $j;
        });
        self::tell(array_merge([$j['created_by']], self::admins()), 'job.asked', self::myName($me) . ' cannot do the job right now (' . self::code($j) . ')', $j['title'] . "\n\n$text" . ($until !== null ? "\nPossible by " . self::day($until) . '.' : '') . "\n\nPlease answer the request in the job order.", $j, $me);
        return self::get($me, $id);
    }

    /** The answer to such a request: later (with a new last day), release (off the job), or keep (please do it as planned). */
    private static function answer(string $me, string $id, array $b): array
    {
        $who = is_string($b['person'] ?? null) ? $b['person'] : '';
        $how = is_string($b['how'] ?? null) ? $b['how'] : '';
        if (!in_array($how, ['later', 'release', 'keep'], true)) throw new HttpError(400, 'Choose an answer');
        $text = self::text($b['text'] ?? null, 2000, 'The note');
        $until = $how === 'later' ? self::date($b['until'] ?? null, true) : null;
        $j = Db::tx(function () use ($me, $id, $who, $how, $text, $until): array {
            $j = self::job($id, $me, true);
            if ($j['cancelled_at'] !== null) throw new HttpError(409, 'This job order is cancelled');
            if ($who === $me || !self::may('change', $j, $me)) throw new HttpError(403, 'The person who gave the job order, or the administrator, answers this');
            $p = Db::one('SELECT * FROM job_people WHERE job_id = ? AND user_id = ? FOR UPDATE', [$id, $who]) ?? throw new HttpError(404, 'This person is not in this job order');
            if ($p['ask_at'] === null) throw new HttpError(409, 'This request was already answered');
            Db::run('UPDATE job_people SET ask_at = NULL, ask_text = NULL, ask_until = NULL' . ($how === 'later' ? ', later_until = ?, reminded_on = NULL' : ($how === 'release' ? ", status = 'declined', status_at = UTC_TIMESTAMP(6)" : '')) . ' WHERE job_id = ? AND user_id = ?',
                $how === 'later' ? [$until, $id, $who] : [$id, $who]);
            self::write($j, $me, trim(($until !== null ? 'New last day: ' . self::day($until) . ".\n" : '') . (string) $text) ?: null, [], ['later' => 'later', 'release' => 'released', 'keep' => 'kept'][$how], $p['name']);
            JobRecord::touch($id, $who, [], $text);
            Activity::log(['action' => "job.answer_$how", 'section' => 'jobs', 'entity' => 'job_orders', 'entity_id' => $id, 'detail' => ['title' => $j['title'], 'person' => $p['name'], 'until' => $until]]);
            return $j;
        });
        $say = ['later' => 'You can do it later', 'release' => 'You do not need to do it', 'keep' => 'Please do the job as planned'][$how];
        self::tell([$who], "job.answer_$how", "$say (" . self::code($j) . ')', $j['title'] . ($until !== null ? "\nYour new last day is " . self::day($until) . '.' : '') . ($text !== null ? "\n\n$text" : ''), $j, $me);
        return self::get($me, $id);
    }

    /** One step in one person's progress: their own, or the check of their work. */
    private static function step(string $me, string $id, array $b): array
    {
        $to = is_string($b['to'] ?? null) ? $b['to'] : '';
        $who = is_string($b['person'] ?? null) && $b['person'] !== '' ? $b['person'] : $me;
        $own = $who === $me;
        $giver = !$own && Ctx::can('jobs.approve') && self::approves(Db::one('SELECT * FROM job_orders WHERE id = ?', [$id]) ?? [], $me);
        $steps = $own ? self::OWN : (Ctx::isAdmin() ? self::FINAL : ($giver ? self::GIVER : (Ctx::can('jobs.check') ? self::CHECK : []))) + self::AGAIN;
        if ($own && $to === 'declined') throw new HttpError(403, 'Send a request that you cannot do it right now. It is then decided for you.');
        $from = $steps[$to] ?? throw new HttpError(403, $own ? 'Nobody checks their own work' : ($to === 'completed' ? 'Only the administrator gives the final approval' : 'You cannot check this work'));
        $text = self::text($b['text'] ?? null, 5000, 'The note');
        if ($text === null && in_array($to, ['returned', 'rejected'], true)) throw new HttpError(400, ['returned' => 'Write what needs to be corrected', 'rejected' => 'Write why the work is not accepted'][$to]);
        $again = false;
        $j = Db::tx(function () use ($me, $id, $to, $who, $own, $from, $text, $b, &$again): array {
            $j = self::job($id, $me, true);
            if ($j['cancelled_at'] !== null) throw new HttpError(409, 'This job order is cancelled');
            if ($to === 'new' && !self::may('change', $j, $me)) throw new HttpError(403, 'You cannot change this job order');
            $p = Db::one('SELECT * FROM job_people WHERE job_id = ? AND user_id = ? FOR UPDATE', [$id, $who]) ?? throw new HttpError(404, 'This person is not in this job order');
            if (!in_array($p['status'], $from, true)) throw new HttpError(409, 'This was already changed. Please open the job order again.');
            $again = $to === 'returned' && $p['status'] === 'completed';   // done, and now opened again
            Db::run('UPDATE job_people SET status = ?, status_at = UTC_TIMESTAMP(6), ask_at = NULL, ask_text = NULL, ask_until = NULL' . ($again ? ', reopened_at = UTC_TIMESTAMP(6), reminded_on = NULL' : (in_array($to, ['completed', 'rejected'], true) ? ', reopened_at = NULL' : '')) . ' WHERE job_id = ? AND user_id = ?', [$to, $id, $who]);
            $files = self::files($me, $b['files'] ?? []);
            self::write($j, $me, $text, $files, $again ? 'reopened' : $to, $own ? null : $p['name']);
            if ($again) foreach (array_filter((array) ($b['drafts'] ?? []), 'is_string') as $r) Review::reopenWork($r, (string) $text, $id, $who);
            if ($own && $to === 'done') Trace::handIn($j, $me, $text, $files, $b['answers'] ?? null, self::text($b['extra'] ?? null, 2000, 'The note')); elseif (!$own) Trace::jobStep($id, $who, $to, $text);
            JobRecord::touch($id, $who, $to === 'done' ? ['submitted'] : ($to === 'completed' ? ['approved'] : []), $text);
            Activity::log(['action' => $again ? 'job.reopened' : 'job.' . $to, 'section' => 'jobs', 'entity' => 'job_orders', 'entity_id' => $id, 'detail' => array_filter(['title' => $j['title'], 'person' => $own ? null : $p['name']]),
                'old' => ['progress' => $p['status']], 'new' => ['progress' => $to]]);
            return $j;
        });
        $code = self::code($j);
        if ($to === 'completed') JobRecord::allDone($id);
        $body = $j['title'] . ($text !== null ? "\n\n" . mb_substr($text, 0, 600) : '');
        if ($own) {
            // Handed in: whoever decides gets the review page, and so does the person themselves.
            $sent = $to === 'done' ? Db::value("SELECT id FROM content_revisions WHERE kind = 'job' AND target_id = ? AND author_id = ? ORDER BY no DESC LIMIT 1", [$id, $me]) : null;
            $next = $to === 'done' ? (self::checkers($me) ?: self::admins()) : [];
            if ($sent !== null) {
                $page = WorkReview::latest($sent)['code'];
                $again = (int) Db::value('SELECT round FROM content_revisions WHERE id = ?', [$sent]) > 1;
                foreach (array_unique([...$next, $j['created_by']]) as $u) self::tell([$u], 'job.done', self::myName($me) . ($again ? ' sent corrected work, please check it' : ' submitted work, please check it') . " ($code)", $body . "\n\nReview page: $page", $j, $me, WorkReview::link($sent, (string) $u));
                self::tell([$me], 'job.sent', "Your work is submitted for review ($code)", $j['title'] . "\n\nReview page: $page", $j, null, WorkReview::link($sent, $me));
            }
            if ($to !== 'done') self::tell([$j['created_by']], "job.$to", self::myName($me) . ' ' . self::SAY[$to] . " ($code)", $body, $j, $me);
        } else {
            self::tell([$who], $again ? 'job.reopened' : "job.$to", ($again ? 'The job is open again' : self::SAY[$to]) . " ($code)", $body, $j, $me);
            $name = (string) Db::value('SELECT name FROM job_people WHERE job_id = ? AND user_id = ?', [$id, $who]);
            if ($to === 'checked') self::tell(self::admins(), 'job.final', "Final approval: the work of $name ($code)", $j['title'] . "\nChecked and passed on by " . self::myName($me) . '.' . ($text !== null ? "\n\n" . mb_substr($text, 0, 600) : ''), $j, $me);
            // the one who gave the job, and the one who passed the work on, hear the decision
            $say = ['completed' => 'is approved: the job is done', 'returned' => $again ? 'is opened again' : 'needs corrections', 'rejected' => 'was not accepted'][$to] ?? null;
            $passed = Ctx::isAdmin() ? Db::value("SELECT user_id FROM job_notes WHERE job_id = ? AND status = 'checked' AND about = ? ORDER BY id DESC LIMIT 1", [$id, $name]) : null;
            if ($say) self::tell(array_diff([$j['created_by'], $passed], [$who]), "job.$to", "The work of $name $say ($code)", $body, $j, $me);
        }
        return self::get($me, $id);
    }

    private static function note(string $me, string $id, array $b): array
    {
        $j = self::job($id, $me);
        $in = Db::value('SELECT 1 FROM job_people WHERE job_id = ? AND user_id = ?', [$id, $me]);
        if (!$in && !self::may('change', $j, $me) && !Ctx::can('jobs.check')) throw new HttpError(403, 'Only the people of this job can write here');
        $text = self::text($b['text'] ?? null, 5000, 'The note');
        $files = self::files($me, $b['files'] ?? []);
        if ($text === null && !$files) throw new HttpError(400, 'Write something first');
        if ((int) Db::value('SELECT COUNT(*) FROM job_notes WHERE user_id = ? AND created_at > UTC_TIMESTAMP(6) - INTERVAL 1 MINUTE', [$me]) >= 20) throw new HttpError(429, 'Too many notes at once. Please wait a moment.');
        self::write($j, $me, $text, $files);
        $to = $in ? [$j['created_by']] : array_column(Db::all("SELECT user_id FROM job_people WHERE job_id = ? AND status NOT IN ('completed', 'rejected', 'declined')", [$id]), 'user_id');
        self::tell($to, 'job.note', self::myName($me) . ' wrote about ' . self::code($j), $j['title'] . "\n\n" . ($text !== null ? mb_substr($text, 0, 600) : 'Added ' . count($files) . (count($files) === 1 ? ' file.' : ' files.')), $j, $me);
        return self::get($me, $id);
    }

    public static function write(array $j, string $me, ?string $text, array $files, ?string $status = null, ?string $about = null): void
    {
        Db::run('INSERT INTO job_notes (job_id, user_id, user_name, about, status, body, files) VALUES (?, ?, ?, ?, ?, ?, ?)',
            [$j['id'], $me, self::myName($me), $about, $status, $text, json_encode($files, JSON_UNESCAPED_UNICODE | JSON_UNESCAPED_SLASHES)]);
    }

    private static function cancel(string $me, string $id): array
    {
        $j = self::job($id, $me);
        if (!self::may('cancel', $j, $me)) throw new HttpError(403, 'You cannot cancel this job order');
        if (!Db::run('UPDATE job_orders SET cancelled_at = UTC_TIMESTAMP(6) WHERE id = ? AND cancelled_at IS NULL', [$id])->rowCount()) throw new HttpError(409, 'This job order is already cancelled');
        Activity::log(['action' => 'job.cancel', 'section' => 'jobs', 'entity' => 'job_orders', 'entity_id' => $id, 'detail' => ['title' => $j['title']], 'old' => ['progress' => 'open'], 'new' => ['progress' => 'cancelled']]);
        $to = array_column(Db::all("SELECT user_id FROM job_people WHERE job_id = ? AND status NOT IN ('completed', 'rejected', 'declined')", [$id]), 'user_id');
        JobRecord::touchAll($id);
        self::tell($to, 'job.cancelled', 'Job order ' . self::code($j) . ' is cancelled', $j['title'] . "\nYou do not need to do this job any more.", $j, $me);
        return self::get($me, $id);
    }

    // ------------------------------------------------------------ notices --
    private static function day(string $d): string { return (new \DateTimeImmutable($d))->format('j F Y'); }

    /** A notice in the account and an email. Students open their own account, staff the administration. */
    public static function tell(array $to, string $event, string $title, string $body, array $j, ?string $me, bool|string $link = true): void
    {
        foreach (array_unique(array_filter($to)) as $u) {
            if ($u === $me) continue;
            $area = Db::value('SELECT role FROM profiles WHERE id = ?', [$u]) === 'customer' ? 'customer' : 'admin';
            Ctx::asService(fn() => Notify::user($u, $event, $title, $body, is_string($link) ? $link : ($link ? "$area/jobs.html#" . $j['id'] : null), 'job_orders', $j['id']));
        }
    }

    /** Housekeeping (api/cron.php): one reminder on the day before the last day, to everybody who has not finished. */
    public static function remind(): int
    {
        $rows = Db::all("SELECT p.user_id, j.*, COALESCE(p.later_until, j.due_on) AS due_on FROM job_people p JOIN job_orders j ON j.id = p.job_id JOIN profiles u ON u.id = p.user_id
            WHERE j.cancelled_at IS NULL AND j.deleted_at IS NULL AND p.ask_at IS NULL AND COALESCE(p.later_until, j.due_on) BETWEEN ? AND ? + INTERVAL 1 DAY AND p.status IN ('new', 'accepted', 'in_progress', 'returned') AND NOT (p.reminded_on <=> COALESCE(p.later_until, j.due_on))
              AND j.created_at < UTC_TIMESTAMP(6) - INTERVAL 6 HOUR AND COALESCE(u.is_active, 1) = 1 LIMIT 200", [self::today(), self::today()]);
        foreach ($rows as $r) {
            Db::run('UPDATE job_people SET reminded_on = ? WHERE job_id = ? AND user_id = ?', [$r['due_on'], $r['id'], $r['user_id']]);
            self::tell([$r['user_id']], 'job.reminder', 'Job order ' . self::code($r) . ' is due ' . ($r['due_on'] === self::today() ? 'today' : 'tomorrow'), $r['title'] . "\nTo be finished by " . self::day($r['due_on']) . '.', $r, null);
        }
        return count($rows);
    }
}
