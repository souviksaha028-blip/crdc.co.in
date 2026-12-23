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
 *   jobs.view        sees every job order
 *   jobs.manage      changes and cancels job orders that others gave
 *
 * Each person has their own progress:
 *   new → accepted → in_progress → done (waits for the first check) → checked (waits for the administrator) → completed
 *   done or checked → returned → done;  done or checked → rejected;  new → declined
 * The final approval is the administrator's alone. Nobody checks their own work; where nobody else has jobs.check, finished
 * work waits for the administrator directly.
 * Files live in the private "jobs" storage, in the folder of the person who added them; links are made here, for the
 * people of the job only.
 */
final class Jobs
{
    private const OPEN = ['new', 'accepted', 'in_progress', 'returned'];
    /** The person's own steps: from => to. */
    private const OWN = ['accepted' => ['new'], 'declined' => ['new', 'accepted'], 'in_progress' => ['new', 'accepted', 'returned'], 'done' => ['new', 'accepted', 'in_progress', 'returned']];
    /** The first check (jobs.check), the administrator's decision, and asking somebody again (who may change the job). */
    private const CHECK = ['checked' => ['done'], 'returned' => ['done'], 'rejected' => ['done']];
    private const FINAL = ['completed' => ['done', 'checked'], 'returned' => ['done', 'checked', 'completed'], 'rejected' => ['done', 'checked']];
    private const AGAIN = ['new' => ['declined', 'rejected']];
    /** Work that was handed in at least once: what somebody with jobs.check sees. */
    private const HANDED_IN = "('done', 'checked', 'returned', 'completed', 'rejected')";
    private const GIVE = ['staff', 'teachers', 'collaborators', 'students'];
    private const SAY = ['accepted' => 'accepted the job', 'declined' => 'cannot take the job', 'in_progress' => 'started the job', 'done' => 'finished the job, please check it',
        'checked' => 'Your work passed the first check and is now with the administrator', 'completed' => 'Your work is approved', 'rejected' => 'Your work was not accepted', 'returned' => 'Please correct your work', 'new' => 'You are asked again'];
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
            'people' => ['people' => self::choices($me)],
            'save' => self::save($me, $id, $b),
            'step' => self::step($me, $id, $b),
            'note' => self::note($me, $id, $b),
            'cancel' => self::cancel($me, $id),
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
    private static function may(string $what, array $j, string $me): bool
    {
        return Ctx::isAdmin() || Ctx::can('jobs.manage') || ($j['created_by'] === $me && Ctx::can("jobs.$what"));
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

    private static function admins(): array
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
    private static function job(string $id, string $me, bool $lock = false): array
    {
        $j = Db::isUuid($id) ? Db::one('SELECT * FROM job_orders WHERE id = ?' . ($lock ? ' FOR UPDATE' : ''), [$id]) : null;
        $ok = $j && (Ctx::isAdmin() || Ctx::can('jobs.view') || Ctx::can('jobs.manage') || $j['created_by'] === $me
            || (Ctx::can('jobs.check') && Db::value('SELECT 1 FROM job_people WHERE job_id = ? AND user_id <> ? AND status IN ' . self::HANDED_IN . ' LIMIT 1', [$id, $me]))
            || Db::value('SELECT 1 FROM job_people WHERE job_id = ? AND user_id = ?', [$id, $me]));
        if (!$ok) throw new HttpError(404, 'This job order was not found');
        return $j;
    }

    /** What waits for this person: jobs to answer or correct, and work of others to check (the number in the menu). */
    public static function waiting(string $me): int
    {
        $n = (int) Db::value("SELECT COUNT(*) FROM job_people p JOIN job_orders j ON j.id = p.job_id WHERE p.user_id = ? AND p.status IN ('new', 'returned') AND j.cancelled_at IS NULL", [$me]);
        if (Ctx::isAdmin()) {
            $n += (int) Db::value("SELECT COUNT(*) FROM job_people p JOIN job_orders j ON j.id = p.job_id WHERE j.cancelled_at IS NULL AND (p.status = 'checked'
                OR (p.status = 'done' AND NOT EXISTS (SELECT 1 FROM profiles c WHERE c.id <> p.user_id AND " . self::CHECKER . ')))');
        } elseif (Ctx::can('jobs.check')) {
            $n += (int) Db::value("SELECT COUNT(*) FROM job_people p JOIN job_orders j ON j.id = p.job_id WHERE p.status = 'done' AND p.user_id <> ? AND j.cancelled_at IS NULL", [$me]);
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
            'mine' => ['SELECT j.* FROM job_orders j JOIN job_people x ON x.job_id = j.id WHERE x.user_id = ?', [$me]],
            'given' => ['SELECT j.* FROM job_orders j WHERE j.created_by = ?', [$me]],
            'check' => ['SELECT j.* FROM job_orders j WHERE EXISTS (SELECT 1 FROM job_people x WHERE x.job_id = j.id AND x.user_id <> ? AND x.status IN ' . self::HANDED_IN . ')', [$me]],
            default => ['SELECT j.* FROM job_orders j', []],
        };
        $jobs = Db::all($sql . ' ORDER BY j.no DESC LIMIT 500', $p);
        $people = self::peopleOf(array_column($jobs, 'id'));
        return [
            'jobs' => array_map(fn($j) => self::head($j, $people[$j['id']] ?? [], $me), $jobs), 'which' => $which, 'today' => self::today(),
            'may' => ['give' => $give, 'check' => $check, 'access' => Ctx::isAdmin(), 'all' => $see, 'mine' => !Ctx::isAdmin()],
        ];
    }

    /** @return array<string,array> job id => its people */
    private static function peopleOf(array $ids): array
    {
        $out = [];
        if ($ids) foreach (Db::all('SELECT * FROM job_people WHERE job_id IN (' . implode(',', array_fill(0, count($ids), '?')) . ') ORDER BY name', $ids) as $r) $out[$r['job_id']][] = $r;
        return $out;
    }

    private static function head(array $j, array $people, string $me): array
    {
        $mine = null;
        foreach ($people as $p) if ($p['user_id'] === $me) $mine = self::shown($p);
        return [
            'id' => $j['id'], 'code' => self::code($j), 'title' => $j['title'], 'priority' => $j['priority'], 'due_on' => $j['due_on'], 'place' => $j['place'],
            'by' => $j['created_by'] === $me ? 'You' : (string) $j['creator_name'], 'created_at' => Db::isoOut((string) $j['created_at']), 'cancelled' => $j['cancelled_at'] !== null,
            'state' => self::state($j, $people), 'mine' => $mine,
            'people' => array_map(fn($p) => ['id' => $p['user_id'], 'name' => $p['name'], 'status' => self::shown($p), 'me' => $p['user_id'] === $me, 'seen' => $p['seen_at'] !== null, 'at' => Db::isoOut((string) $p['status_at'])], $people),
        ];
    }

    public static function code(array $j): string { return 'JO-' . str_pad((string) $j['no'], 4, '0', STR_PAD_LEFT); }

    private static function today(): string { return (new \DateTimeImmutable('now', new \DateTimeZone('Asia/Kolkata')))->format('Y-m-d'); }

    /** Finished work that nobody but the administrator can check is shown as waiting for the administrator. */
    private static function shown(array $p): string
    {
        static $all = null;
        $all ??= self::checkers();
        return $p['status'] === 'done' && !array_diff($all, [$p['user_id']]) ? 'to_admin' : $p['status'];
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
        $j = self::job($id, $me);
        Db::run('UPDATE job_people SET seen_at = UTC_TIMESTAMP(6) WHERE job_id = ? AND user_id = ? AND seen_at IS NULL', [$id, $me]);
        $people = self::peopleOf([$id])[$id] ?? [];
        return ['job' => self::head($j, $people, $me) + [
            'details' => $j['details'], 'files' => self::links($j['files']), 'change' => self::may('change', $j, $me), 'cancel' => self::may('cancel', $j, $me), 'check' => Ctx::isAdmin() ? 'final' : (Ctx::can('jobs.check') ? 'first' : null),
            'notes' => array_map(fn($n) => ['by' => $n['user_id'] === $me ? 'You' : $n['user_name'], 'about' => $n['about'], 'status' => $n['status'], 'text' => (string) $n['body'],
                'files' => self::links($n['files']), 'at' => Db::isoOut((string) $n['created_at'])], Db::all('SELECT * FROM job_notes WHERE job_id = ? ORDER BY id', [$id])),
        ], 'today' => self::today()];
    }

    private static function links(?string $files): array
    {
        return array_map(fn($f) => ['path' => $f['path'], 'name' => $f['name'], 'size' => $f['size'], 'type' => explode(';', Storage::mime((string) $f['path']))[0], 'url' => Storage::grant('jobs', (string) $f['path'], 86400)],
            json_decode((string) $files, true) ?: []);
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
            $out[$path] = ['path' => $path, 'name' => mb_substr($name ?: basename($path), 0, 200), 'size' => (int) filesize(Storage::localPath('jobs', $path))];
        }
        if (count($out) > 20) throw new HttpError(400, 'Add up to 20 files');
        return array_values($out);
    }

    private static function text(mixed $v, int $max, string $what): ?string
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
        $tell = Db::tx(function () use ($me, &$id, $new, $row, $want, $b): array {
            $j = $new ? null : self::job($id, $me, true);
            if ($j && !self::may('change', $j, $me)) throw new HttpError(403, 'You cannot change this job order');
            if ($j && $j['cancelled_at'] !== null) throw new HttpError(409, 'This job order is cancelled');
            if (($due = $row['due_on']) !== null && $due < self::today() && $due !== ($j['due_on'] ?? null)) throw new HttpError(400, 'The date is already over');
            $files = self::files($me, $b['files'] ?? [], json_decode((string) ($j['files'] ?? '[]'), true) ?: []);
            $row['files'] = json_encode($files, JSON_UNESCAPED_UNICODE | JSON_UNESCAPED_SLASHES);
            $have = $j ? array_column(Db::all('SELECT user_id, name, status FROM job_people WHERE job_id = ?', [$id]), null, 'user_id') : [];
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
            $show = fn(array $r, array $who) => array_diff_key($r, ['files' => 1]) + ['files' => array_column(json_decode((string) $r['files'], true) ?: [], 'name'), 'people' => array_values($who)];
            $before = $j ? $show(array_intersect_key($j, $row), array_column($have, 'name')) : null;
            $after = $show($row, array_map(fn($u) => $have[$u]['name'] ?? $names[$u], $want));
            $changed = $before ? array_keys(array_filter($after, fn($v, $k) => $v !== $before[$k], ARRAY_FILTER_USE_BOTH)) : [];
            if (!$j || $changed) {
                Activity::log(['action' => $new ? 'job.give' : 'job.update', 'section' => 'jobs', 'entity' => 'job_orders', 'entity_id' => $id, 'detail' => ['title' => $row['title']],
                    'old' => $before ? array_intersect_key($before, array_flip($changed)) : null, 'new' => $before ? array_intersect_key($after, array_flip($changed)) : $after]);
            }
            $stay = array_diff(array_keys(array_filter($have, fn($p) => in_array($p['status'], self::OPEN, true))), $gone);
            return ['add' => $add, 'gone' => $gone, 'changed' => array_diff($changed, ['people']) ? $stay : []];
        });
        $j = Db::one('SELECT * FROM job_orders WHERE id = ?', [$id]);
        $about = $j['title'] . ($j['due_on'] ? "\nTo be finished by " . self::day($j['due_on']) . '.' : '') . ($j['priority'] === 'urgent' ? "\nThis is urgent." : '');
        self::tell($tell['add'], 'job.given', 'Job order ' . self::code($j) . ' for you', "$about\n" . ($j['details'] !== null ? "\n" . mb_substr($j['details'], 0, 600) . "\n" : '') . "\nGiven by " . $j['creator_name'] . '.', $j, $me);
        self::tell($tell['changed'], 'job.changed', 'Job order ' . self::code($j) . ' was changed', $about, $j, $me);
        self::tell($tell['gone'], 'job.withdrawn', 'Job order ' . self::code($j) . ' is no longer yours', $j['title'] . "\nYou do not need to do this job any more.", $j, $me, false);
        return self::get($me, $id);
    }

    /** One step in one person's progress: their own, or the check of their work. */
    private static function step(string $me, string $id, array $b): array
    {
        $to = is_string($b['to'] ?? null) ? $b['to'] : '';
        $who = is_string($b['person'] ?? null) && $b['person'] !== '' ? $b['person'] : $me;
        $own = $who === $me;
        $steps = $own ? self::OWN : (Ctx::isAdmin() ? self::FINAL : (Ctx::can('jobs.check') ? self::CHECK : [])) + self::AGAIN;
        $from = $steps[$to] ?? throw new HttpError(403, $own ? 'Nobody checks their own work' : ($to === 'completed' ? 'Only the administrator gives the final approval' : 'You cannot check this work'));
        $text = self::text($b['text'] ?? null, 5000, 'The note');
        if ($text === null && in_array($to, ['declined', 'returned', 'rejected'], true)) throw new HttpError(400, ['declined' => 'Write why you cannot take the job', 'returned' => 'Write what needs to be corrected', 'rejected' => 'Write why the work is not accepted'][$to]);
        $j = Db::tx(function () use ($me, $id, $to, $who, $own, $from, $text, $b): array {
            $j = self::job($id, $me, true);
            if ($j['cancelled_at'] !== null) throw new HttpError(409, 'This job order is cancelled');
            if ($to === 'new' && !self::may('change', $j, $me)) throw new HttpError(403, 'You cannot change this job order');
            $p = Db::one('SELECT * FROM job_people WHERE job_id = ? AND user_id = ? FOR UPDATE', [$id, $who]) ?? throw new HttpError(404, 'This person is not in this job order');
            if (!in_array($p['status'], $from, true)) throw new HttpError(409, 'This was already changed. Please open the job order again.');
            Db::run('UPDATE job_people SET status = ?, status_at = UTC_TIMESTAMP(6) WHERE job_id = ? AND user_id = ?', [$to, $id, $who]);
            self::write($j, $me, $text, self::files($me, $b['files'] ?? []), $to, $own ? null : $p['name']);
            Activity::log(['action' => 'job.' . $to, 'section' => 'jobs', 'entity' => 'job_orders', 'entity_id' => $id, 'detail' => array_filter(['title' => $j['title'], 'person' => $own ? null : $p['name']]),
                'old' => ['progress' => $p['status']], 'new' => ['progress' => $to]]);
            return $j;
        });
        $code = self::code($j);
        $body = $j['title'] . ($text !== null ? "\n\n" . mb_substr($text, 0, 600) : '');
        if ($own) {
            $next = $to === 'done' ? (self::checkers($me) ?: self::admins()) : [];
            self::tell($next, 'job.done', self::myName($me) . ' ' . self::SAY['done'] . " ($code)", $body, $j, $me);
            self::tell(array_diff([$j['created_by']], $next), "job.$to", self::myName($me) . ' ' . ($to === 'done' ? 'finished the job' : self::SAY[$to]) . " ($code)", $body, $j, $me);
        } else {
            self::tell([$who], "job.$to", self::SAY[$to] . " ($code)", $body, $j, $me);
            $name = (string) Db::value('SELECT name FROM job_people WHERE job_id = ? AND user_id = ?', [$id, $who]);
            if ($to === 'checked') self::tell(self::admins(), 'job.final', "Final approval: the work of $name ($code)", $j['title'] . "\nChecked and passed on by " . self::myName($me) . '.' . ($text !== null ? "\n\n" . mb_substr($text, 0, 600) : ''), $j, $me);
            // the one who gave the job, and the one who passed the work on, hear the decision
            $say = ['completed' => 'is approved', 'returned' => 'needs corrections', 'rejected' => 'was not accepted'][$to] ?? null;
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

    private static function write(array $j, string $me, ?string $text, array $files, ?string $status = null, ?string $about = null): void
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
        self::tell($to, 'job.cancelled', 'Job order ' . self::code($j) . ' is cancelled', $j['title'] . "\nYou do not need to do this job any more.", $j, $me);
        return self::get($me, $id);
    }

    // ------------------------------------------------------------ notices --
    private static function day(string $d): string { return (new \DateTimeImmutable($d))->format('j F Y'); }

    /** A notice in the account and an email. Students open their own account, staff the administration. */
    private static function tell(array $to, string $event, string $title, string $body, array $j, ?string $me, bool $link = true): void
    {
        foreach (array_unique(array_filter($to)) as $u) {
            if ($u === $me) continue;
            $area = Db::value('SELECT role FROM profiles WHERE id = ?', [$u]) === 'customer' ? 'customer' : 'admin';
            Ctx::asService(fn() => Notify::user($u, $event, $title, $body, $link ? "$area/jobs.html#" . $j['id'] : null, 'job_orders', $j['id']));
        }
    }

    /** Housekeeping (api/cron.php): one reminder on the day before the last day, to everybody who has not finished. */
    public static function remind(): int
    {
        $rows = Db::all("SELECT p.user_id, j.* FROM job_people p JOIN job_orders j ON j.id = p.job_id JOIN profiles u ON u.id = p.user_id
            WHERE j.cancelled_at IS NULL AND j.due_on BETWEEN ? AND ? + INTERVAL 1 DAY AND p.status IN ('new', 'accepted', 'in_progress', 'returned') AND NOT (p.reminded_on <=> j.due_on)
              AND j.created_at < UTC_TIMESTAMP(6) - INTERVAL 6 HOUR AND COALESCE(u.is_active, 1) = 1 LIMIT 200", [self::today(), self::today()]);
        foreach ($rows as $r) {
            Db::run('UPDATE job_people SET reminded_on = ? WHERE job_id = ? AND user_id = ?', [$r['due_on'], $r['id'], $r['user_id']]);
            self::tell([$r['user_id']], 'job.reminder', 'Job order ' . self::code($r) . ' is due ' . ($r['due_on'] === self::today() ? 'today' : 'tomorrow'), $r['title'] . "\nTo be finished by " . self::day($r['due_on']) . '.', $r, null);
        }
        return count($rows);
    }
}
