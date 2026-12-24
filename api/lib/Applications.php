<?php
// FILE #1077 · API: applications for Student and Artist Collaboration, eligibility, documents, stages, history · see docs/FILE-MAP.md
declare(strict_types=1);

namespace Crdc;

/**
 * functions/v1/collab-requests
 *
 *   applicant   mine · eligibility (checked from today's date, before anything is uploaded) · submit · withdraw
 *   reviewers   list · get · start_review · document (verified / refused) · more_info · confirm (eligibility) · note
 *               (Collaboration Management: "view" reads, "edit" reviews)
 *   administrator only   approve_interview · interview_held · final_review · final_approve · decline, and every
 *               decision that differs from the calculated eligibility (with a reason)
 *
 * stage is the exact place in the process (15 stages and "withdrawn"). status is the older, coarse value that the
 * student studio, My Gallery and the accounts read: it becomes "approved" only with the final approval.
 * Eligibility is calculated; whether documents are real is decided by a person, separately. Nothing in the history
 * is ever changed or removed.
 */
final class Applications
{
    public const STAGES = [
        'new' => 'New', 'in_review' => 'Under Initial Review', 'info_requested' => 'Information Requested', 'info_resubmitted' => 'Information Resubmitted',
        'eligible' => 'Eligible for Student Collaboration', 'ineligible' => 'Ineligible for Student Collaboration', 'interview_approved' => 'Approved for Interview',
        'interview_scheduled' => 'Interview Scheduled', 'interview_completed' => 'Interview Completed', 'final_review' => 'Under Final Review',
        'accepted' => 'Collaboration Accepted', 'declined' => 'Collaboration Declined', 'account_pending' => 'Account Creation Pending',
        'account_created' => 'Account Created', 'onboarded' => 'Onboarding Completed', 'withdrawn' => 'Withdrawn by the applicant',
    ];
    /** Before the interview is approved / until the final decision. */
    private const REVIEW = ['new', 'in_review', 'info_requested', 'info_resubmitted', 'eligible', 'ineligible'];
    private const OPEN = ['new', 'in_review', 'info_requested', 'info_resubmitted', 'eligible', 'ineligible', 'interview_approved', 'interview_scheduled', 'interview_completed', 'final_review'];
    public const KINDS = ['artist' => 'Artist Collaboration', 'student' => 'Student Collaboration'];
    private const LEVELS = ['undergraduate' => 'Undergraduate', 'graduate' => 'Graduate', 'postgraduate' => 'Postgraduate', 'other' => 'Other'];

    private const IMG = ['jpg' => 'image/jpeg', 'jpeg' => 'image/jpeg', 'png' => 'image/png', 'webp' => 'image/webp'];
    private const PDF = ['pdf' => 'application/pdf'];
    private const VIDEO = ['mp4' => 'video/mp4', 'webm' => 'video/webm', 'mov' => 'video/quicktime'];
    /** What each upload field takes: [name, file types, MB for one file, how many]. The form shows these same limits. */
    private static function slots(): array
    {
        return [
            'photo' => ['Passport-size photograph', self::IMG, 5, 1],
            'student_id' => ['Student ID card', self::IMG + self::PDF, 10, 2],
            'completion' => ['Proof of completion', self::IMG + self::PDF, 10, 3],
            'portfolio' => ['Portfolio', self::IMG + self::PDF, 20, 5],
            'work' => ['Work samples', self::IMG + self::PDF + self::VIDEO, 20, 10],
            'extra' => ['Additional documents', self::IMG + self::PDF, 20, 5],
        ];
    }

    /** The written fields: name => [label, longest, 1 = required, for whom]. Emails come from the account. */
    private const FIELDS = [
        'full_name' => ['Full name', 200, 1, 'both'], 'phone' => ['Contact number', 40, 1, 'both'], 'birth_date' => ['Date of birth', 10, 1, 'student'],
        'course' => ['Course or degree name', 200, 1, 'student'], 'level' => ['Degree category', 20, 1, 'student'], 'duration' => ['Total course duration', 6, 1, 'student'],
        'admission_date' => ['Date of admission or course commencement', 10, 1, 'student'], 'study' => ['Current study status', 12, 1, 'student'], 'completion_date' => ['Actual degree completion date', 10, 0, 'student'],
        'college' => ['College name', 200, 1, 'student'], 'university' => ['University name', 200, 1, 'student'], 'university_address' => ['University full address', 500, 1, 'student'],
        'city' => ['City', 120, 1, 'both'], 'country' => ['Country', 80, 1, 'both'],
        'biography' => ['Artist profile or biography', 4000, 1, 'artist'], 'practice' => ['Artistic practice and areas of interest', 2000, 1, 'artist'],
        'interest' => ['Area of interest and proposed contribution', 4000, 1, 'student'], 'statement' => ['Statement', 4000, 1, 'both'],
    ];

    private static function bad(string $msg, int $status = 400): never
    {
        throw new HttpError($status, $msg, $status === 403 ? '42501' : 'P0001');
    }

    public static function route(): never
    {
        $me = Ctx::requireUser();
        $b = Http::json();
        $id = (string) ($b['id'] ?? '');
        $note = mb_substr(trim(is_string($b['note'] ?? null) ? $b['note'] : ''), 0, 4000);
        Http::send(match ((string) ($b['action'] ?? '')) {
            'mine' => self::mine($me['id']),
            'eligibility' => ['eligibility' => self::eligibility(is_array($b['data'] ?? null) ? $b['data'] : [])],
            'submit' => self::submit($me['id'], $b),
            'withdraw' => self::withdraw($me['id'], $id),
            'list' => self::list($b),
            'get' => self::get($id),
            'start_review' => self::startReview($id),
            'document' => self::document($id, (string) ($b['file'] ?? ''), (string) ($b['verdict'] ?? ''), $note),
            'more_info' => self::moreInfo($id, $note),
            'confirm' => self::confirm($id, ($b['eligible'] ?? null) === true, $note),
            'note' => self::addNote($id, $note),
            'approve_interview' => self::approveInterview($id, $note),
            'interview_held' => self::interviewHeld($id, (string) ($b['date'] ?? ''), $note),
            'final_review' => self::finalReview($id),
            'final_approve' => self::finalApprove($id, $note),
            'decline' => self::decline($id, $note),
            default => self::bad('Unknown action'),
        });
    }

    // ------------------------------------------------------- eligibility --
    private static function today(): \DateTimeImmutable
    {
        return new \DateTimeImmutable('today', new \DateTimeZone('Asia/Kolkata'));
    }

    private static function date(mixed $v): ?\DateTimeImmutable
    {
        $v = is_string($v) ? trim($v) : '';
        $d = \DateTimeImmutable::createFromFormat('!Y-m-d', $v, new \DateTimeZone('Asia/Kolkata'));
        return $d && $d->format('Y-m-d') === $v ? $d : null;
    }

    /** The last day that is still inside $months months after $from: 1 January 2026 + 24 months = 31 December 2027. */
    private static function lastDay(\DateTimeImmutable $from, int $months): \DateTimeImmutable
    {
        $first = $from->modify('first day of this month')->modify("+$months months");
        $days = (int) $first->format('t');
        $day = (int) $from->format('j');
        return $day > $days ? $first->setDate((int) $first->format('Y'), (int) $first->format('n'), $days) : $first->setDate((int) $first->format('Y'), (int) $first->format('n'), $day)->modify('-1 day');
    }

    private static function say(\DateTimeImmutable $d): string
    {
        return $d->format('j F Y');
    }

    /**
     * What the dates of a student mean today. The applicant never types the current year or an elapsed time.
     *   result   eligible | ineligible | pending (a person at CRDC has to look) | incomplete
     *   until    last day on which the applicant is eligible (completed degrees)
     *   flags    things in the dates that do not fit together
     */
    public static function eligibility(array $d, ?\DateTimeImmutable $today = null): array
    {
        $today ??= self::today();
        $out = fn(string $r, string $why, ?\DateTimeImmutable $until = null, array $flags = [], ?string $enrolled = null) => ['result' => $r, 'reason' => $why, 'until' => $until?->format('Y-m-d'), 'flags' => $flags, 'enrolled_for' => $enrolled, 'checked_on' => $today->format('Y-m-d')];
        $level = (string) (is_scalar($d['level'] ?? null) ? $d['level'] : '');
        $study = (string) (is_scalar($d['study'] ?? null) ? $d['study'] : '');
        $years = is_numeric($d['duration'] ?? null) ? (float) $d['duration'] : 0.0;
        $start = self::date($d['admission_date'] ?? null);
        $birth = self::date($d['birth_date'] ?? null);
        if (!isset(self::LEVELS[$level]) || !in_array($study, ['studying', 'completed'], true) || $years <= 0 || $years > 12 || !$start) return $out('incomplete', 'Fill in the degree category, the course duration, the admission date and the study status. Your eligibility then appears here.');
        $flags = [];
        if ($start > $today) return $out('ineligible', 'Your course starts on ' . self::say($start) . '. You can apply once it has started.');
        if ($birth && $birth->modify('+14 years') > $start) $flags[] = 'The admission date is before the 14th birthday.';
        $expected = $start->modify('+' . (int) round($years * 12) . ' months');
        $span = static function (\DateTimeImmutable $a, \DateTimeImmutable $b): string {
            $i = $a->diff($b);
            $p = array_filter([$i->y ? $i->y . ' year' . ($i->y === 1 ? '' : 's') : '', $i->m ? $i->m . ' month' . ($i->m === 1 ? '' : 's') : '']);
            return $p ? implode(' and ', $p) : 'less than a month';
        };
        if ($study === 'studying') {
            $for = $span($start, $today);
            if ($expected < $today) {
                $flags[] = 'By its duration, the course would have ended in ' . $expected->format('F Y') . ', but the applicant is still studying.';
                return $out('pending', 'By its duration, your course would have ended in ' . $expected->format('F Y') . '. You can apply. CRDC will check with your documents that you are still enrolled.', null, $flags, $for);
            }
            if ($flags) return $out('pending', 'You can apply. Some dates do not fit together, so CRDC will check them with your documents.', null, $flags, $for);
            return $out('eligible', 'You are currently enrolled, so you can apply. CRDC will check your student documents.', null, [], $for);
        }
        $end = self::date($d['completion_date'] ?? null);
        if (!$end) return $out('incomplete', 'Enter the date on which you completed your degree.');
        if ($end > $today) return $out('incomplete', 'The completion date is in the future. If you are still studying, choose “Currently studying”.');
        if ($end <= $start) return $out('incomplete', 'The completion date must be after the admission date.');
        $for = $span($start, $end);
        if ($end < $expected->modify('-6 months')) $flags[] = 'The degree was completed after ' . $for . ', sooner than the duration of the course.';
        if ($end > $expected->modify('+3 years')) $flags[] = 'The degree was completed more than 3 years after the duration of the course.';
        if ($level === 'other') return $out('pending', 'You can apply. There is no fixed period for this kind of course, so CRDC will decide after checking your documents.', null, $flags, $for);
        $months = $level === 'postgraduate' ? 6 : 24;
        $words = $level === 'postgraduate' ? 'six months after a postgraduate degree' : 'two years after a degree';
        $until = self::lastDay($end, $months);
        if ($until < $today) return $out('ineligible', 'Student Collaboration is open for ' . $words . ' is completed. You completed yours on ' . self::say($end) . ', so you could apply until ' . self::say($until) . '. You are welcome to apply for Artist Collaboration, which has no such limit.', $until, $flags, $for);
        if ($flags) return $out('pending', 'You can apply until ' . self::say($until) . '. Some dates do not fit together, so CRDC will check them with your documents.', $until, $flags, $for);
        return $out('eligible', 'You completed your degree on ' . self::say($end) . '. You are eligible until ' . self::say($until) . '. CRDC will check your documents.', $until, [], $for);
    }

    // --------------------------------------------------------- applicant --
    private static function json(mixed $v): array
    {
        return is_array($v) ? $v : (json_decode((string) $v, true) ?: []);
    }

    private static function name(string $uid): string
    {
        return (string) (Db::value("SELECT COALESCE(NULLIF(full_name, ''), email) FROM profiles WHERE id = ?", [$uid]) ?: 'Someone');
    }

    private static function fileCode(array $f): string
    {
        return ($f['slot'] === 'portfolio' ? 'CRDC-PFL-' : 'CRDC-DOC-') . str_pad((string) $f['no'], 5, '0', STR_PAD_LEFT);
    }

    /** One line of the history. $shown: the applicant reads it too. */
    public static function log(array $r, string $event, ?string $to = null, ?string $note = null, ?string $ref = null, bool $shown = false, string $as = ''): void
    {
        $uid = Ctx::uid();
        if ($uid === null) $as = 'website';   // the cron job
        $role = $as ?: ($uid === $r['user_id'] ? 'applicant' : (Ctx::isAdmin() ? 'administrator' : 'staff'));
        Db::run('INSERT INTO collab_history (request_id, actor_id, actor_name, actor_role, event, from_stage, to_stage, ref, note, shown) VALUES (?,?,?,?,?,?,?,?,?,?)',
            [$r['id'], $role === 'website' ? null : $uid, $role === 'website' ? 'CRDC website' : self::name((string) $uid), $role, $event, $to !== null ? $r['stage'] : null, $to, $ref, $note !== null && $note !== '' ? $note : null, $shown ? 1 : 0]);
    }

    /** Move to another stage, with its history line; the coarse status follows. Returns the new row. */
    public static function move(array $r, string $to, string $event, ?string $note = null, bool $shown = false, array $more = [], string $as = '', ?string $ref = null): array
    {
        $status = match (true) {
            in_array($to, ['accepted', 'account_pending', 'account_created', 'onboarded'], true) => 'approved',
            $to === 'declined' => 'rejected', $to === 'withdrawn' => 'withdrawn', $to === 'info_requested' => 'more_info', default => 'submitted',
        };
        self::log($r, $event, $to, $note, $ref, $shown, $as);
        return Ctx::asService(fn() => Store::update('collaboration_requests', $r['id'], $more + ['stage' => $to, 'stage_at' => Db::now(), 'status' => $status])) ?? $r;
    }

    /** What the applicant reads about the stage of their application. */
    private static function mineOut(array $r): array
    {
        $files = Db::all('SELECT * FROM collab_files WHERE request_id = ? AND replaced_at IS NULL ORDER BY no', [$r['id']]);
        $old = self::json($r['files']);
        return ['id' => $r['id'], 'code' => $r['code'], 'kind' => $r['kind'], 'status' => $r['status'], 'stage' => $r['stage'], 'stage_label' => match ($r['stage']) {
                'new', 'in_review', 'info_resubmitted' => 'Under review', 'info_requested' => 'More information needed', 'eligible' => 'Student documents checked', 'ineligible' => 'Not eligible for Student Collaboration',
                'interview_approved' => 'Shortlisted for an interview', 'declined' => 'Not accepted', 'withdrawn' => 'Withdrawn', 'accepted', 'account_pending' => 'Accepted', default => self::STAGES[$r['stage']] ?? $r['stage'],
            },
            'details' => self::json($r['details'] ?? null), 'statement' => $r['statement'], 'links' => self::json($r['links']), 'reviewer_note' => $r['reviewer_note'], 'eligibility' => self::json($r['eligibility'] ?? null) ?: null,
            'files' => array_map(fn($f) => ['id' => $f['id'], 'slot' => $f['slot'], 'name' => $f['name'], 'size' => (int) $f['size_bytes']], $files), 'older_files' => array_map(fn($f) => (string) ($f['name'] ?? ''), $old),
            'may_withdraw' => in_array($r['stage'], self::OPEN, true), 'may_edit' => $r['stage'] === 'info_requested', 'created_at' => Db::isoOut((string) $r['created_at']), 'stage_at' => $r['stage_at'] ? Db::isoOut((string) $r['stage_at']) : null,
            'history' => array_map(fn($h) => ['at' => Db::isoOut((string) $h['at']), 'event' => $h['event'], 'note' => $h['note']], Db::all('SELECT at, event, note FROM collab_history WHERE request_id = ? AND shown = 1 ORDER BY id', [$r['id']]))];
    }

    private static function mine(string $uid): array
    {
        $p = Db::find('profiles', 'id', $uid) ?? [];
        $slots = [];
        foreach (self::slots() as $k => [$label, $types, $mb, $n]) $slots[$k] = ['label' => $label, 'types' => array_values(array_unique($types)), 'words' => implode(', ', array_map(strtoupper(...), array_values(array_diff(array_keys($types), ['jpeg'])))), 'mb' => $mb, 'max' => $n];
        return ['requests' => array_map(self::mineOut(...), Db::all('SELECT * FROM collaboration_requests WHERE user_id = ? ORDER BY created_at DESC', [$uid])), 'role' => $p['role'] ?? 'customer', 'staff_type' => $p['staff_type'] ?? null,
            'slots' => $slots, 'levels' => self::LEVELS, 'today' => self::today()->format('Y-m-d'), 'email' => $p['email'] ?? '',
            'start' => ['full_name' => $p['full_name'] ?? '', 'phone' => $p['phone'] ?? '', 'birth_date' => $p['birth_date'] ?? '', 'country' => $p['country'] ?? '']];
    }

    /** The written part of the form, cleaned and complete; every missing field is named at once. */
    private static function details(string $kind, array $d): array
    {
        $out = [];
        $wrong = [];
        foreach (self::FIELDS as $k => [$label, $max, $must, $who]) {
            if ($who !== 'both' && $who !== $kind) continue;
            $v = is_scalar($d[$k] ?? null) ? mb_substr(trim((string) $d[$k]), 0, $max) : '';
            if ($v === '') { if ($must) $wrong[$k] = "Enter this: $label"; continue; }
            $out[$k] = $v;
        }
        if (isset($out['phone']) && (!preg_match('/^\+?[0-9][0-9 ()\-]{6,24}$/', $out['phone']) || strlen(preg_replace('/\D/', '', $out['phone'])) < 7)) $wrong['phone'] = 'Enter a valid contact number, with the country code';
        if (isset($out['statement']) && mb_strlen($out['statement']) < 30) $wrong['statement'] = 'Write a little more (at least 30 characters)';
        if ($kind === 'student') {
            $birth = self::date($out['birth_date'] ?? null);
            if (isset($out['birth_date']) && (!$birth || $birth > self::today() || (int) $birth->format('Y') < 1900)) $wrong['birth_date'] = 'Enter your real date of birth';
            elseif ($birth && $birth->modify('+13 years') > self::today()) $wrong['birth_date'] = 'Students must be 13 or older';
            if (isset($out['level']) && !isset(self::LEVELS[$out['level']])) $wrong['level'] = 'Choose one of the categories';
            if (isset($out['study']) && !in_array($out['study'], ['studying', 'completed'], true)) $wrong['study'] = 'Choose one';
            if (isset($out['duration']) && (!is_numeric($out['duration']) || $out['duration'] <= 0 || $out['duration'] > 12)) $wrong['duration'] = 'Enter the length of the course in years, for example 4 or 1.5';
            if (isset($out['admission_date']) && !self::date($out['admission_date'])) $wrong['admission_date'] = 'Enter a valid date';
            if (($out['study'] ?? '') === 'completed') { if (!self::date($out['completion_date'] ?? null)) $wrong['completion_date'] = 'Enter the date on which you completed your degree'; }
            else unset($out['completion_date']);
        }
        if ($wrong) throw new HttpError(400, count($wrong) === 1 ? reset($wrong) : 'Please check these fields: ' . implode(', ', array_map(fn($k) => self::FIELDS[$k][0], array_keys($wrong))), 'P0001');
        return $out;
    }

    private static function links(mixed $v): array
    {
        $links = [];
        foreach (array_slice(is_array($v) ? $v : [], 0, 8) as $l) {
            $u = trim((string) (is_array($l) ? ($l['url'] ?? '') : $l));
            if ($u === '') continue;
            if (!preg_match('#^https?://#i', $u) || !filter_var($u, FILTER_VALIDATE_URL)) self::bad('Links must start with http:// or https://');
            $links[] = ['label' => mb_substr(trim((string) (is_array($l) ? ($l['label'] ?? '') : '')), 0, 80), 'url' => mb_substr($u, 0, 500)];
        }
        return $links;
    }

    /** Uploaded files of the form, each checked by its content: [{slot, path, name}] → rows for collab_files. */
    private static function newFiles(string $uid, string $kind, mixed $list): array
    {
        $out = [];
        foreach (array_slice(is_array($list) ? $list : [], 0, 30) as $f) {
            $slot = (string) ($f['slot'] ?? '');
            $path = (string) ($f['path'] ?? '');
            $s = self::slots()[$slot] ?? self::bad('Unknown upload field');
            if ($kind === 'artist' && in_array($slot, ['student_id', 'completion'], true)) self::bad('Unknown upload field');
            if (!preg_match('#^' . preg_quote($uid, '#') . '/collab/[A-Za-z0-9._\-]{1,200}$#', $path) || str_contains($path, '..')) self::bad('Attach files through the upload button');
            $file = Storage::localPath('uploads', $path);
            if (!is_file($file)) self::bad('The file “' . ($f['name'] ?? basename($path)) . '” did not arrive. Please add it again.');
            $ext = strtolower(pathinfo($path, PATHINFO_EXTENSION));
            $mime = (string) (new \finfo(FILEINFO_MIME_TYPE))->file($file);
            $want = $s[1][$ext] ?? '';
            if ($want === '' || ($mime !== $want && !($want === 'video/quicktime' && $mime === 'video/mp4') && !($want === 'video/mp4' && $mime === 'video/quicktime'))) self::bad($s[0] . ': “' . ($f['name'] ?? basename($path)) . '” is not a file of the accepted kinds.');
            if (filesize($file) > $s[2] * 1048576) self::bad($s[0] . ': one file may have up to ' . $s[2] . ' MB.');
            $out[] = ['id' => Db::uuid(), 'slot' => $slot, 'path' => $path, 'name' => mb_substr((string) ($f['name'] ?? '') ?: basename($path), 0, 200), 'mime' => $want, 'size_bytes' => (int) filesize($file), 'sha256' => hash_file('sha256', $file)];
        }
        return $out;
    }

    private static function submit(string $uid, array $b): array
    {
        $p = Db::find('profiles', 'id', $uid);
        if (!$p || $p['role'] !== 'customer') self::bad('Applications are for visitor and student accounts. You already have a CRDC staff or collaborator account.', 403);
        $id = (string) ($b['id'] ?? '');
        $old = Db::isUuid($id) ? Db::one('SELECT * FROM collaboration_requests WHERE id = ? AND user_id = ?', [$id, $uid]) : null;
        if ($id !== '' && (!$old || $old['stage'] !== 'info_requested')) self::bad('Only an application that CRDC asked more information about can be changed');
        $kind = $old['kind'] ?? (string) ($b['kind'] ?? '');
        if (!isset(self::KINDS[$kind])) self::bad('Choose Student Collaboration or Artist Collaboration');
        if (!$old) {
            $marks = implode(',', array_fill(0, count(self::OPEN), '?'));
            if (Db::value("SELECT COUNT(*) FROM collaboration_requests WHERE user_id = ? AND kind = ? AND stage IN ($marks)", [$uid, $kind, ...self::OPEN])) self::bad('You already have an open application of this kind. CRDC will answer it first.', 409);
            if ((int) Db::value('SELECT COUNT(*) FROM collaboration_requests WHERE user_id = ? AND created_at > UTC_TIMESTAMP(6) - INTERVAL 1 DAY', [$uid]) >= 3) self::bad('Too many applications today. Please try again tomorrow.', 429);
        }
        $d = self::details($kind, is_array($b['data'] ?? null) ? $b['data'] : []);
        $links = self::links($b['links'] ?? null);
        $e = $kind === 'student' ? self::eligibility($d) : null;
        if ($e && $e['result'] === 'incomplete') self::bad($e['reason']);
        if ($e && $e['result'] === 'ineligible') self::bad($e['reason'], 422);
        $new = self::newFiles($uid, $kind, $b['files'] ?? null);
        $have = $old ? Db::all('SELECT id, slot, no FROM collab_files WHERE request_id = ? AND replaced_at IS NULL', [$old['id']]) : [];
        $drop = array_values(array_filter(is_array($b['remove'] ?? null) ? $b['remove'] : [], fn($x) => is_string($x) && in_array($x, array_column($have, 'id'), true)));
        $count = array_count_values([...array_column(array_filter($have, fn($h) => !in_array($h['id'], $drop, true)), 'slot'), ...array_column($new, 'slot')]);
        foreach (self::slots() as $k => $s) if (($count[$k] ?? 0) > $s[3]) self::bad($s[0] . ': up to ' . $s[3] . ' file' . ($s[3] === 1 ? '' : 's') . '.');
        foreach ($kind === 'student' ? ['photo', 'student_id', 'portfolio'] : ['photo', 'portfolio'] as $k) if (empty($count[$k])) self::bad('Please add this: ' . self::slots()[$k][0]);
        if ($kind === 'artist' && empty($count['work']) && !$links) self::bad('Please add at least one work sample or one link to your work');
        $row = ['statement' => $d['statement'], 'discipline' => mb_substr($kind === 'artist' ? $d['practice'] : $d['course'], 0, 160), 'experience' => $d[$kind === 'artist' ? 'biography' : 'interest'], 'links' => $links,
            'details' => $d, 'eligibility' => $e];
        $r = Db::tx(function () use ($old, $row, $uid, $kind, $new, $drop, $e) {
            if ($old) {
                $r = self::move($old, 'info_resubmitted', 'Information sent again', null, true, $row);
            } else {
                $r = Ctx::asService(fn() => Store::insert('collaboration_requests', $row + ['id' => Db::uuid(), 'user_id' => $uid, 'kind' => $kind, 'status' => 'submitted', 'stage' => 'new', 'stage_at' => Db::now(), 'files' => []]));
                Db::run("INSERT INTO collab_history (request_id, actor_id, actor_name, actor_role, event, to_stage, shown) VALUES (?, ?, ?, 'applicant', 'Application sent', 'new', 1)", [$r['id'], $uid, self::name($uid)]);
            }
            foreach ($new as $f) Db::insertRow('collab_files', $f + ['request_id' => $r['id']]);
            foreach ($drop as $f) Db::run('UPDATE collab_files SET replaced_at = UTC_TIMESTAMP(6) WHERE id = ?', [$f]);
            if ($old && ($new || $drop)) self::log($r, 'Documents changed', null, count($new) . ' added, ' . count($drop) . ' taken out');
            if ($e) self::log($r, 'Eligibility calculated', null, ['eligible' => 'Eligible', 'pending' => 'Pending verification'][$e['result']] . ($e['until'] ? ', until ' . self::say(self::date($e['until'])) : '') . ($e['flags'] ? "\n" . implode("\n", $e['flags']) : ''), null, false, 'website');
            return $r;
        });
        $label = self::KINDS[$kind];
        Notify::user($uid, 'collab.submitted', "Your $label application was received", "Reference {$r['code']}. CRDC will review it and reply by email." . ($e ? "\n\n" . ($e['result'] === 'eligible' ? 'Your dates are within the eligible period. CRDC now checks your documents.' : 'Your eligibility is pending verification. CRDC now checks your documents.') : ''), 'customer/collaborate.html', 'collaboration_requests', $r['id']);
        Notify::approval('collab.submitted.admin', ($old ? 'Updated' : 'New') . " $label request {$r['code']}", [['Name', $d['full_name']], ['Email', $p['email']], ...($e ? [['Course', $d['course']], ['Eligibility', $e['result'] === 'eligible' ? 'Eligible by the dates, documents to check' : 'Pending verification']] : [['City', $d['city'] . ', ' . $d['country']]])], [], 'admin/collab-requests.html#' . $r['id'], 'Open the application', 'collaboration_requests', $r['id']);
        foreach (Db::all("SELECT id FROM profiles WHERE role = 'admin' AND COALESCE(is_active, 1) = 1") as $a) Ctx::asService(fn() => Hooks::notify($a['id'], ($old ? 'Updated' : 'New') . " $label application", $d['full_name'] . ', ' . $r['code'], 'admin/collab-requests.html#' . $r['id']));
        Activity::log(['action' => $old ? 'collab.resubmitted' : 'collab.submitted', 'section' => 'collaborators', 'entity' => 'collaboration_request', 'entity_id' => $r['id'], 'detail' => ['kind' => $kind]]);
        return ['request' => self::mineOut($r)];
    }

    private static function withdraw(string $uid, string $id): array
    {
        $r = Db::isUuid($id) ? Db::one('SELECT * FROM collaboration_requests WHERE id = ? AND user_id = ?', [$id, $uid]) : null;
        if (!$r) self::bad('Application not found', 404);
        if (!in_array($r['stage'], self::OPEN, true)) self::bad('This application has already been decided');
        $r = self::move($r, 'withdrawn', 'Withdrawn by the applicant', null, true);
        Interviews::dropped($r, 'cancelled', 'The applicant withdrew the application.');
        return ['request' => self::mineOut($r)];
    }

    // --------------------------------------------------------- reviewers --
    /** Applications nobody has looked at yet, for the number in the menu; 0 for people who may not see them. */
    public static function waiting(): int
    {
        if (!Ctx::isAdmin() && !Ctx::can('collaborators.view')) return 0;
        return (int) Db::value("SELECT COUNT(*) FROM collaboration_requests WHERE stage IN ('new', 'info_resubmitted')");
    }

    private static function staffOnly(string $action): void
    {
        if (!Ctx::isAdmin() && !Ctx::can("collaborators.$action")) self::bad('You do not have permission to review collaboration applications', 403);
    }

    private static function adminOnly(string $what): void
    {
        if (!Ctx::isAdmin()) self::bad("Only the administrator can $what", 403);
    }

    public static function row(string $id): array
    {
        return (Db::isUuid($id) ? Db::find('collaboration_requests', 'id', $id) : null) ?? self::bad('Application not found', 404);
    }

    private const GROUPS = [
        'new' => ['new', 'info_resubmitted'], 'review' => ['in_review', 'eligible', 'ineligible'], 'waiting' => ['info_requested'], 'interview' => ['interview_approved', 'interview_scheduled'],
        'decision' => ['interview_completed', 'final_review'], 'accepted' => ['accepted', 'account_pending', 'account_created', 'onboarded'], 'declined' => ['declined', 'withdrawn'],
    ];
    /** The sections of the administrator's dashboard. */
    private const SECTIONS = [
        'student' => "r.kind = 'student' AND r.decided_at IS NULL AND r.stage <> 'withdrawn'", 'artist' => "r.kind = 'artist' AND r.decided_at IS NULL AND r.stage <> 'withdrawn'",
        'verify' => "r.kind = 'student' AND r.eligible_confirmed IS NULL AND r.stage IN ('new', 'in_review', 'info_requested', 'info_resubmitted')", 'approved' => "r.stage = 'interview_approved'", 'upcoming' => "r.stage = 'interview_scheduled'",
        'held' => "EXISTS (SELECT 1 FROM collab_interviews i WHERE i.request_id = r.id AND i.status = 'completed')", 'final' => "r.stage IN ('interview_completed', 'final_review')", 'account' => "r.stage IN ('accepted', 'account_pending')",
        'accepted' => "r.stage IN ('accepted', 'account_pending', 'account_created', 'onboarded')", 'declined' => "r.stage IN ('declined', 'withdrawn')",
    ];

    private static function head(array $r): array
    {
        $d = self::json($r['details'] ?? null);
        $e = self::json($r['eligibility'] ?? null);
        $p = Db::one('SELECT email, full_name FROM profiles WHERE id = ?', [$r['user_id']]);
        $i = Db::one("SELECT * FROM collab_interviews WHERE request_id = ? AND status <> 'cancelled' ORDER BY no DESC LIMIT 1", [$r['id']]);
        return ['interview' => $i ? ['id' => $i['id'], 'code' => Interviews::code($i), 'status' => $i['status'], 'starts_at' => Db::isoOut((string) $i['starts_at'])] : null, 'id' => $r['id'], 'code' => $r['code'], 'kind' => $r['kind'], 'stage' => $r['stage'], 'stage_label' => self::STAGES[$r['stage']] ?? $r['stage'], 'status' => $r['status'],
            'person' => ['name' => $d['full_name'] ?? $p['full_name'] ?? '', 'email' => $p['email'] ?? ''], 'discipline' => $r['discipline'], 'eligibility' => $r['kind'] === 'student' ? ($r['eligible_confirmed'] === null ? ($e['result'] ?? null) : ($r['eligible_confirmed'] ? 'confirmed' : 'refused')) : null,
            'eligible_until' => $e['until'] ?? null, 'created_at' => Db::isoOut((string) $r['created_at']), 'stage_at' => $r['stage_at'] ? Db::isoOut((string) $r['stage_at']) : null];
    }

    private static function list(array $b): array
    {
        self::staffOnly('view');
        $w = ['1=1'];
        $p = [];
        $str = fn(string $k) => is_string($b[$k] ?? null) ? trim($b[$k]) : '';
        $in = function (array $stages) use (&$w, &$p): void { $w[] = 'r.stage IN (' . implode(',', array_fill(0, count($stages), '?')) . ')'; array_push($p, ...$stages); };
        if (isset(self::GROUPS[$str('group')])) $in(self::GROUPS[$str('group')]);
        if (isset(self::SECTIONS[$str('section')])) $w[] = '(' . self::SECTIONS[$str('section')] . ')';
        if (isset(self::STAGES[$str('stage')])) $in([$str('stage')]);
        $iv = [];
        if (self::date($str('interview_from'))) { $iv[] = 'i.starts_at >= ?'; $p[] = Db::utc(self::date($str('interview_from'))); }
        if (self::date($str('interview_to'))) { $iv[] = 'i.starts_at < ?'; $p[] = Db::utc(self::date($str('interview_to'))->modify('+1 day')); }
        if (Db::isUuid($str('interviewer'))) { $iv[] = 'EXISTS (SELECT 1 FROM collab_interviewers v WHERE v.interview_id = i.id AND v.user_id = ? AND v.removed_at IS NULL)'; $p[] = $str('interviewer'); }
        if ($iv) $w[] = "EXISTS (SELECT 1 FROM collab_interviews i WHERE i.request_id = r.id AND i.status <> 'cancelled' AND " . implode(' AND ', $iv) . ')';
        match ($str('decision')) { 'accepted' => $w[] = '(' . self::SECTIONS['accepted'] . ')', 'declined' => $w[] = "r.stage = 'declined'", 'open' => $w[] = "r.decided_at IS NULL AND r.stage <> 'withdrawn'", default => null };
        if (isset(self::KINDS[$str('kind')])) { $w[] = 'r.kind = ?'; $p[] = $str('kind'); }
        if (self::date($str('from'))) { $w[] = 'r.created_at >= ?'; $p[] = Db::utc(self::date($str('from'))); }
        if (self::date($str('to'))) { $w[] = 'r.created_at < ?'; $p[] = Db::utc(self::date($str('to'))->modify('+1 day')); }
        if ($str('q') !== '') {
            $q = '%' . addcslashes(mb_substr($str('q'), 0, 100), '%_\\') . '%';
            $w[] = "(r.code LIKE ? OR a.email LIKE ? OR a.full_name LIKE ? OR JSON_UNQUOTE(JSON_EXTRACT(r.details, '$.full_name')) LIKE ?)";
            array_push($p, $q, $q, $q, $q);
        }
        match ($str('eligibility')) {
            'confirmed' => $w[] = 'r.eligible_confirmed = 1', 'refused' => $w[] = 'r.eligible_confirmed = 0',
            'eligible', 'pending' => (function () use (&$w, &$p, $str): void { $w[] = "r.eligible_confirmed IS NULL AND JSON_UNQUOTE(JSON_EXTRACT(r.eligibility, '$.result')) = ?"; $p[] = $str('eligibility'); })(),
            default => null,
        };
        $rows = Db::all('SELECT r.* FROM collaboration_requests r LEFT JOIN profiles a ON a.id = r.user_id WHERE ' . implode(' AND ', $w) . " ORDER BY r.stage IN ('new', 'info_resubmitted') DESC, r.created_at DESC LIMIT 500", $p);
        $counts = array_fill_keys(array_keys(self::GROUPS), 0);
        foreach (Db::all('SELECT stage, COUNT(*) n FROM collaboration_requests GROUP BY stage') as $c) foreach (self::GROUPS as $g => $s) if (in_array($c['stage'], $s, true)) $counts[$g] += (int) $c['n'];
        $sections = Db::one('SELECT ' . implode(', ', array_map(fn($k, $q) => "COALESCE(SUM($q), 0) AS `$k`", array_keys(self::SECTIONS), self::SECTIONS)) . ' FROM collaboration_requests r');
        $extra = Ctx::isAdmin() ? ['students' => "SELECT COUNT(*) FROM collab_accounts c JOIN profiles p ON p.id = c.user_id WHERE c.kind = 'student' AND c.status = 'active' AND p.role = 'customer'", 'artists' => "SELECT COUNT(*) FROM profiles WHERE role NOT IN ('customer', 'admin') AND staff_type = 'collaborator' AND COALESCE(is_active, 1) = 1 AND deleted_at IS NULL", 'posts' => "SELECT COUNT(*) FROM student_posts WHERE status = 'submitted'"] : [];
        $sections = array_map('intval', $sections + array_map(fn($q) => Db::value($q), $extra));
        return ['requests' => array_map(self::head(...), $rows), 'sections' => $sections, 'interviewers' => Db::all('SELECT DISTINCT user_id AS id, name FROM collab_interviewers WHERE removed_at IS NULL ORDER BY name LIMIT 500'), 'counts' => $counts, 'stages' => self::STAGES, 'can_review' => Ctx::isAdmin() || Ctx::can('collaborators.edit'), 'is_admin' => Ctx::isAdmin()];
    }

    public static function person(array $r): string
    {
        return (string) (self::json($r['details'] ?? null)['full_name'] ?? '') ?: self::name((string) $r['user_id']);
    }

    /** A link to a private file for somebody whose right to see it was checked; it works for one hour. */
    public static function fileUrl(string $path): ?string
    {
        $u = Storage::grant('uploads', $path, 3600);
        return $u ? '/storage/v1' . $u : null;
    }

    private static function label(string $slot): string
    {
        return $slot === 'room' ? 'Added in the interview' : self::slots()[$slot][0];
    }

    public static function fileOut(array $f): array
    {
        return ['id' => $f['id'], 'code' => self::fileCode($f), 'slot' => $f['slot'], 'label' => self::label($f['slot']), 'name' => $f['name'], 'mime' => $f['mime'], 'size' => (int) $f['size_bytes'], 'url' => self::fileUrl((string) $f['path'])];
    }

    /** What an interviewer reads about an application: no student ID, contact details, date of birth or internal history. */
    public static function forInterviewer(array $r): array
    {
        $d = self::json($r['details'] ?? null);
        $show = ['course', 'level', 'college', 'university', 'city', 'country', 'biography', 'practice', 'interest', 'statement'];
        $facts = [];
        foreach ($show as $k) if (!empty($d[$k])) $facts[] = ['label' => self::FIELDS[$k][0], 'text' => $k === 'level' ? (self::LEVELS[$d[$k]] ?? $d[$k]) : $d[$k], 'long' => in_array($k, ['biography', 'practice', 'interest', 'statement'], true)];
        if (!$d) $facts = array_values(array_filter([['label' => 'Statement', 'text' => $r['statement'], 'long' => true], ['label' => 'Experience', 'text' => $r['experience'], 'long' => true]], fn($x) => $x['text']));
        return ['code' => $r['code'], 'kind' => $r['kind'], 'person' => self::person($r), 'facts' => $facts, 'links' => self::json($r['links']),
            'files' => array_map(self::fileOut(...), Db::all("SELECT * FROM collab_files WHERE request_id = ? AND slot IN ('portfolio', 'work', 'room') AND replaced_at IS NULL ORDER BY FIELD(slot, 'portfolio', 'work', 'room'), no", [$r['id']]))];
    }

    /** More work the applicant adds while the interview is running. */
    public static function roomFile(array $r, string $uid, array $f): void
    {
        [$x] = self::newFiles($uid, $r['kind'], [['slot' => 'work', 'path' => $f['path'] ?? '', 'name' => $f['name'] ?? '']]) ?: self::bad('Choose a file');
        $f = Db::insertRow('collab_files', ['slot' => 'room', 'request_id' => $r['id']] + $x);
        self::log($r, 'Work added during the interview', null, $f['name'], self::fileCode($f));
    }

    /** Other applications that look like the same person or use the same student ID: told to the reviewer, never decided by itself. */
    private static function doubles(array $r, array $d): array
    {
        $out = [];
        foreach (Db::all("SELECT DISTINCT r.id, r.code FROM collab_files f JOIN collab_files g ON g.sha256 = f.sha256 AND g.slot = 'student_id' AND g.request_id <> f.request_id JOIN collaboration_requests r ON r.id = g.request_id
                WHERE f.request_id = ? AND f.slot = 'student_id' AND r.user_id <> ?", [$r['id'], $r['user_id']]) as $x) $out[] = ['id' => $x['id'], 'code' => $x['code'], 'why' => 'The same student ID file was sent by another account.'];
        $phone = preg_replace('/\D/', '', (string) ($d['phone'] ?? ''));
        foreach (strlen($phone) >= 7 ? Db::all("SELECT id, code, details FROM collaboration_requests WHERE user_id <> ? AND JSON_EXTRACT(details, '$.phone') IS NOT NULL ORDER BY created_at DESC LIMIT 1000", [$r['user_id']]) : [] as $x) {
            if (substr(preg_replace('/\D/', '', (string) (self::json($x['details'])['phone'] ?? '')), -10) === substr($phone, -10) && !in_array($x['id'], array_column($out, 'id'), true)) $out[] = ['id' => $x['id'], 'code' => $x['code'], 'why' => 'The same contact number was used by another account.'];
        }
        foreach (Db::all('SELECT id, code, stage, kind FROM collaboration_requests WHERE user_id = ? AND id <> ? ORDER BY created_at DESC', [$r['user_id'], $r['id']]) as $x) $out[] = ['id' => $x['id'], 'code' => $x['code'], 'why' => 'Another application of the same person (' . self::KINDS[$x['kind']] . ', ' . self::STAGES[$x['stage']] . ').'];
        return $out;
    }

    public static function get(string $id): array
    {
        self::staffOnly('view');
        $r = self::row($id);
        $d = self::json($r['details'] ?? null);
        $p = Db::one('SELECT email, full_name, birth_date, phone, education, discipline, role, staff_type, created_at FROM profiles WHERE id = ?', [$r['user_id']]) ?? [];
        $files = array_map(fn($f) => self::fileOut($f) + [
            'verdict' => $f['verdict'], 'verdict_note' => $f['verdict_note'], 'checked_by' => $f['checked_name'], 'checked_at' => $f['checked_at'] ? Db::isoOut((string) $f['checked_at']) : null, 'replaced' => $f['replaced_at'] !== null],
            Db::all('SELECT * FROM collab_files WHERE request_id = ? ORDER BY replaced_at IS NOT NULL, no', [$id]));
        foreach (self::json($r['files']) as $i => $f) {   // applications sent before the documents had their own fields
            $ext = strtolower(pathinfo((string) ($f['path'] ?? ''), PATHINFO_EXTENSION));
            $files[] = ['id' => null, 'code' => '', 'slot' => 'older', 'label' => 'Attachment', 'name' => $f['name'] ?? 'File', 'mime' => (self::IMG + self::PDF + self::VIDEO)[$ext] ?? '', 'size' => 0, 'url' => self::fileUrl((string) ($f['path'] ?? '')), 'verdict' => null, 'verdict_note' => null, 'checked_by' => null, 'checked_at' => null, 'replaced' => false];
        }
        $edit = Ctx::isAdmin() || Ctx::can('collaborators.edit');
        $s = $r['stage'];
        $student = $r['kind'] === 'student';
        return ['request' => self::head($r) + [
            'details' => $d, 'labels' => array_map(fn($f) => $f[0], self::FIELDS), 'levels' => self::LEVELS, 'statement' => $r['statement'], 'experience' => $d ? null : $r['experience'], 'links' => self::json($r['links']), 'files' => $files,
            'account' => ['email' => $p['email'] ?? '', 'phone' => $p['phone'] ?? '', 'role' => $p['role'] ?? '', 'staff_type' => $p['staff_type'] ?? null, 'since' => isset($p['created_at']) ? Db::isoOut((string) $p['created_at']) : null, 'education' => $p['education'] ?? '', 'code' => Db::value('SELECT 1 FROM person_refs WHERE user_id = ?', [$r['user_id']]) ? Trace::personCode($r['user_id']) : null],
            'calculated' => self::json($r['eligibility'] ?? null) ?: null, 'now' => $student && $d ? self::eligibility($d) : null, 'confirmed' => $r['eligible_confirmed'] === null ? null : (bool) $r['eligible_confirmed'], 'doubles' => self::doubles($r, $d), 'reviewer_note' => $r['reviewer_note'],
            'history' => array_map(fn($h) => ['at' => Db::isoOut((string) $h['at']), 'by' => $h['actor_name'], 'role' => $h['actor_role'], 'event' => $h['event'], 'from' => $h['from_stage'] ? self::STAGES[$h['from_stage']] ?? null : null, 'to' => $h['to_stage'] ? self::STAGES[$h['to_stage']] ?? null : null, 'ref' => $h['ref'], 'note' => $h['note']],
                Db::all('SELECT * FROM collab_history WHERE request_id = ? ORDER BY id DESC', [$id])),
            'interviews' => Interviews::ofRequest($id), 'collaborator' => Db::one('SELECT id, code, status, welcome_ok, welcome_at, setup_used_at IS NOT NULL AS password_set, first_in_at, onboarded_at FROM collab_accounts WHERE request_id = ?', [$id]), 'is_admin' => Ctx::isAdmin(),
            'may' => [
                'start_review' => $edit && in_array($s, ['new', 'info_resubmitted'], true), 'document' => $edit && in_array($s, self::OPEN, true), 'note' => $edit,
                'more_info' => $edit && in_array($s, self::REVIEW, true) && $s !== 'info_requested', 'confirm' => $edit && $student && in_array($s, self::REVIEW, true),
                'approve_interview' => Ctx::isAdmin() && ($student ? $s === 'eligible' : in_array($s, ['new', 'in_review', 'info_resubmitted'], true)),
                'schedule' => Ctx::isAdmin() && $s === 'interview_approved', 'interview_held' => Ctx::isAdmin() && in_array($s, ['interview_approved', 'interview_scheduled'], true), 'final_review' => Ctx::isAdmin() && $s === 'interview_completed',
                'final_approve' => Ctx::isAdmin() && in_array($s, ['interview_completed', 'final_review'], true), 'decline' => Ctx::isAdmin() && in_array($s, self::OPEN, true), 'create_account' => Ctx::isAdmin() && $s === 'account_pending',
            ]]];
    }

    /** Any first action of a reviewer on a new application moves it to "Under Initial Review". */
    private static function touched(array $r): array
    {
        return in_array($r['stage'], ['new', 'info_resubmitted'], true) ? self::move($r, 'in_review', 'Review started') : $r;
    }

    private static function open(string $id, array $stages, string $why): array
    {
        $r = self::row($id);
        if (!in_array($r['stage'], $stages, true)) self::bad($why, 409);
        return $r;
    }

    public static function audit(array $r, string $action, array $detail = []): void
    {
        Activity::log(['action' => "collab.$action", 'section' => 'collaborators', 'entity' => 'collaboration_request', 'entity_id' => $r['id'], 'detail' => ['kind' => $r['kind'], 'reference' => $r['code']] + $detail]);
    }

    public static function tell(array $r, string $event, string $title, string $body, string $link = 'customer/collaborate.html'): void
    {
        Notify::user($r['user_id'], "collab.$event", self::KINDS[$r['kind']] . " application {$r['code']}: $title", $body, $link, 'collaboration_requests', $r['id']);
    }

    private static function startReview(string $id): array
    {
        self::staffOnly('edit');
        self::touched(self::open($id, ['new', 'info_resubmitted'], 'This application is already being reviewed'));
        return self::get($id);
    }

    private static function document(string $id, string $file, string $verdict, string $note): array
    {
        self::staffOnly('edit');
        $r = self::open($id, self::OPEN, 'This application has already been decided');
        $f = Db::isUuid($file) ? Db::one('SELECT * FROM collab_files WHERE id = ? AND request_id = ? AND replaced_at IS NULL', [$file, $id]) : null;
        if (!$f) self::bad('Document not found', 404);
        if (!in_array($verdict, ['verified', 'refused', ''], true)) self::bad('Choose verified or not accepted');
        if ($verdict === 'refused' && $note === '') self::bad('Write why this document is not accepted');
        $r = self::touched($r);
        Db::run('UPDATE collab_files SET verdict = ?, verdict_note = ?, checked_by = ?, checked_name = ?, checked_at = ? WHERE id = ?',
            [$verdict ?: null, $note !== '' ? mb_substr($note, 0, 500) : null, $verdict ? Ctx::uid() : null, $verdict ? self::name((string) Ctx::uid()) : null, $verdict ? Db::now() : null, $file]);
        self::log($r, self::label($f['slot']) . ['verified' => ' verified', 'refused' => ' not accepted', '' => ': check taken back'][$verdict], null, $note, self::fileCode($f));
        return self::get($id);
    }

    private static function moreInfo(string $id, string $note): array
    {
        self::staffOnly('edit');
        $r = self::open($id, array_values(array_diff(self::REVIEW, ['info_requested'])), 'More information can be asked for before the interview is approved');
        if ($note === '') self::bad('Write what information or document you need');
        $r = self::move($r, 'info_requested', 'More information requested', $note, true, ['reviewer_note' => $note, 'eligible_confirmed' => null]);
        self::tell($r, 'more_info', 'more information needed', "CRDC needs a little more information before deciding:\n\n$note\n\nOpen your account to update your application.");
        self::audit($r, 'more_info');
        return self::get($id);
    }

    /** A person's decision on the eligibility of a student, after looking at the documents. */
    private static function confirm(string $id, bool $yes, string $reason): array
    {
        self::staffOnly('edit');
        $r = self::open($id, self::REVIEW, 'Eligibility is decided before the interview is approved');
        if ($r['kind'] !== 'student') self::bad('Artist Collaboration has no eligibility rules');
        $d = self::json($r['details'] ?? null);
        $now = $d ? self::eligibility($d, new \DateTimeImmutable(Db::isoOut((string) $r['created_at']))) : null;   // as it was on the day of the application
        $differs = $yes ? ($now['result'] ?? '') !== 'eligible' : ($now['result'] ?? '') === 'eligible';
        if ($yes && $d && !Db::value("SELECT 1 FROM collab_files WHERE request_id = ? AND slot = 'student_id' AND replaced_at IS NULL AND verdict = 'verified'", [$id])) self::bad('Check the student ID card first and mark it as verified');
        if ($differs && !Ctx::isAdmin()) self::bad('This differs from the calculated eligibility. Only the administrator can decide it.', 403);
        if (($differs || !$yes) && $reason === '') self::bad($yes ? 'This differs from the calculated eligibility. Write the reason; it is kept in the history.' : 'Write the reason; the applicant reads it.');
        if ($yes === ($r['stage'] === 'eligible') && in_array($r['stage'], ['eligible', 'ineligible'], true)) self::bad('This was already decided so');
        $r = self::move($r, $yes ? 'eligible' : 'ineligible', ($yes ? 'Eligibility confirmed' : 'Not eligible') . ($differs ? ' (differs from the calculation)' : ''), $reason, false, ['eligible_confirmed' => $yes ? 1 : 0]);
        self::tell($r, $yes ? 'eligible' : 'ineligible', $yes ? 'your student documents were checked' : 'not eligible for Student Collaboration', $yes ? 'CRDC checked your documents and confirmed that you are eligible for Student Collaboration. The next step is the decision about an interview.' : "CRDC checked your application. You are not eligible for Student Collaboration at this time.\n\n$reason");
        self::audit($r, $yes ? 'eligible' : 'ineligible', ['override' => $differs, 'reason' => $reason]);
        return self::get($id);
    }

    private static function addNote(string $id, string $note): array
    {
        self::staffOnly('edit');
        $r = self::row($id);
        if ($note === '') self::bad('Write the note first');
        self::log($r, 'Internal note', null, $note);
        return self::get($id);
    }

    // ----------------------------------------------------- administrator --
    private static function approveInterview(string $id, string $note): array
    {
        self::adminOnly('approve an application for interview');
        $r = self::row($id);
        if ($r['kind'] === 'student' && $r['stage'] !== 'eligible') self::bad('Confirm the student’s eligibility first, after checking the documents', 409);
        if ($r['kind'] === 'artist' && !in_array($r['stage'], ['new', 'in_review', 'info_resubmitted'], true)) self::bad('This application cannot be approved for interview now', 409);
        $r = self::move(self::touched($r), 'interview_approved', 'Approved for interview', $note, true);
        self::tell($r, 'interview_approved', 'you are shortlisted for an interview', "Congratulations. CRDC has shortlisted your application for an interview.\n\nYou will receive the date and time separately. This is not yet the final decision." . ($note !== '' ? "\n\n$note" : ''));
        self::audit($r, 'interview_approved');
        return self::get($id);
    }

    /** An interview that took place outside the website, such as at CRDC or by phone. */
    private static function interviewHeld(string $id, string $date, string $note): array
    {
        self::adminOnly('record an interview');
        $r = self::open($id, ['interview_approved', 'interview_scheduled'], 'Approve the application for interview first');
        $on = self::date($date);
        if (!$on || $on > self::today() || $on < self::today()->modify('-1 year')) self::bad('Enter the date on which the interview took place');
        if ($note === '') self::bad('Write who held the interview and how it went; only CRDC reads it');
        Interviews::dropped($r, 'completed', 'Held on ' . self::say($on));
        $r = self::move($r, 'interview_completed', 'Interview held on ' . self::say($on), $note);
        self::tell($r, 'interview_completed', 'interview completed', 'Thank you for your interview on ' . self::say($on) . '. CRDC will now make its final decision and write to you.');
        self::audit($r, 'interview_completed', ['date' => $date]);
        return self::get($id);
    }

    private static function finalReview(string $id): array
    {
        self::adminOnly('start the final review');
        self::move(self::open($id, ['interview_completed'], 'The interview comes first'), 'final_review', 'Final review started');
        return self::get($id);
    }

    private static function finalApprove(string $id, string $note): array
    {
        self::adminOnly('give the final approval');
        $r = self::open($id, ['interview_completed', 'final_review'], 'The final approval comes after the interview');
        $r = Db::tx(function () use ($r, $note) {
            $r = self::move($r, 'accepted', 'Collaboration accepted', $note, true, ['reviewer_note' => $note !== '' ? $note : null, 'decided_by' => Ctx::uid(), 'decided_at' => Db::now()]);
            return self::move($r, 'account_pending', 'Account creation pending', null, false, [], 'website');
        });
        self::tell($r, 'approved', 'accepted', "Congratulations. CRDC has accepted your collaboration.\n\nYour collaborator account is being prepared. You will receive a separate email with your User ID and a link to choose your password." . ($note !== '' ? "\n\n$note" : ''));
        self::audit($r, 'approve');
        return self::get($id);
    }

    private static function decline(string $id, string $note): array
    {
        self::adminOnly('decline an application');
        $r = self::open($id, self::OPEN, 'This application has already been decided');
        if ($note === '') self::bad('Give the reason the applicant will read');
        $r = self::move($r, 'declined', 'Collaboration declined', $note, true, ['reviewer_note' => $note, 'decided_by' => Ctx::uid(), 'decided_at' => Db::now()]);
        Interviews::dropped($r, 'cancelled', 'The application was declined.');
        self::tell($r, 'rejected', 'not accepted', "CRDC could not accept this application at this time.\n\n$note");
        self::audit($r, 'reject');
        return self::get($id);
    }
}
