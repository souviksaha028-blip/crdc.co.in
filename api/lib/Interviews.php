<?php
// FILE #1078 · API: collaboration interviews: dates, interviewers, invitations, assessments, reminders · see docs/FILE-MAP.md
declare(strict_types=1);

namespace Crdc;

/**
 * functions/v1/collab-interviews
 *
 *   administrator   people (who can be an interviewer) · schedule · change · cancel · summary · settings · recordings
 *   interviewer     mine · get (the application without student ID, contact details and date of birth) · assess
 *   applicant       mine
 *   in the room     every other action: InterviewRoom.php
 *
 * An interviewer sees only the interviews they are assigned to and only their own assessment. All assessments
 * together are for the administrator. Ending an interview never accepts or declines anybody.
 */
final class Interviews
{
    public const RECOMMEND = ['strong_yes' => 'Strongly recommended', 'yes' => 'Recommended', 'unsure' => 'Not sure', 'no' => 'Not recommended'];
    private const CRITERIA = ['Artistic quality', 'Technical ability', 'Originality', 'Conceptual understanding', 'Research interest', 'Communication', 'Collaboration potential'];
    private const MAX = 10;   // interviewers in one room, besides the applicant and the administrator

    public static function bad(string $msg, int $status = 400): never
    {
        throw new HttpError($status, $msg, $status === 403 ? '42501' : 'P0001');
    }

    public static function route(array $cfg): never
    {
        Ctx::requireUser();
        $b = Http::json();
        $id = (string) ($b['id'] ?? '');
        $a = (string) ($b['action'] ?? '');
        if (in_array($a, ['people', 'schedule', 'change', 'cancel', 'summary', 'settings', 'save_settings', 'recordings', 'recordings_delete'], true) && !Ctx::isAdmin()) self::bad('Only the administrator can do this', 403);
        Http::send(match ($a) {
            'people' => self::people((string) ($b['request'] ?? '')),
            'schedule' => self::schedule((string) ($b['request'] ?? ''), $b),
            'change' => self::change($id, $b),
            'cancel' => self::cancel($id, self::text($b['reason'] ?? null, 2000)),
            'summary' => self::summary($id, self::text($b['summary'] ?? null, 8000)),
            'settings' => ['settings' => self::settings()],
            'save_settings' => self::saveSettings($b),
            'mine' => self::mine(),
            'count' => ['takes_part' => self::any(), 'waiting' => self::any() ? self::waiting() : 0],
            'get' => self::get($id),
            'assess' => self::assess($id, $b),
            'recordings' => InterviewRoom::recordings($cfg, self::row($id)),
            'recordings_delete' => InterviewRoom::deleteRecordings($cfg, self::row($id)),
            default => InterviewRoom::act($cfg, $a, $id, $b),
        });
    }

    public static function text(mixed $v, int $max): string
    {
        return is_string($v) ? mb_substr(trim($v), 0, $max) : '';
    }

    public static function code(array $i): string
    {
        return 'CRDC-INT-' . str_pad((string) $i['no'], 5, '0', STR_PAD_LEFT);
    }

    public static function row(string $id, bool $lock = false): array
    {
        return (Db::isUuid($id) ? Db::find('collab_interviews', 'id', $id, $lock) : null) ?? self::bad('Interview not found', 404);
    }

    /** "Friday, 2 January 2026, 3:30 PM IST" */
    public static function when(array $i): string
    {
        return (new \DateTimeImmutable((string) $i['starts_at'], new \DateTimeZone('UTC')))->setTimezone(new \DateTimeZone('Asia/Kolkata'))->format('l, j F Y, g:i A') . ' IST';
    }

    // --------------------------------------------------------- settings --
    private static function setting(string $k): mixed
    {
        $v = Db::value('SELECT value FROM collab_settings WHERE name = ?', [$k]);
        return is_string($v) ? json_decode($v, true) : null;
    }

    public static function settings(): array
    {
        $c = self::setting('criteria');
        return ['criteria' => is_array($c) ? array_values($c) : self::CRITERIA, 'recording_days' => (int) (self::setting('recording_days') ?? 90), 'guidelines' => (string) (self::setting('guidelines') ?? Collab::GUIDELINES)];
    }

    private static function saveSettings(array $b): array
    {
        $set = function (string $k, mixed $v): void {
            Db::run('INSERT INTO collab_settings (name, value, updated_by) VALUES (?, ?, ?) ON DUPLICATE KEY UPDATE value = VALUES(value), updated_by = VALUES(updated_by)', [$k, json_encode($v, JSON_UNESCAPED_UNICODE | JSON_UNESCAPED_SLASHES), Ctx::uid()]);
        };
        if (is_array($b['criteria'] ?? null)) {
            $c = array_values(array_unique(array_filter(array_map(fn($x) => self::text($x, 60), $b['criteria']))));
            if (count($c) > 15) self::bad('Up to 15 criteria');
            $set('criteria', $c);   // none at all: interviewers write without scores
        }
        if (isset($b['recording_days'])) {
            $n = (int) $b['recording_days'];
            if ($n < 1 || $n > 365) self::bad('Recordings are kept between 1 and 365 days');
            $set('recording_days', $n);
        }
        if (is_string($b['guidelines'] ?? null)) {
            if (self::text($b['guidelines'], 8000) === '') self::bad('Write the guidelines');
            $set('guidelines', self::text($b['guidelines'], 8000));
        }
        Activity::log(['action' => 'collab.settings', 'section' => 'collaborators', 'entity' => 'collab_settings']);
        return ['settings' => self::settings()];
    }

    // ------------------------------------------------------- scheduling --
    /** Active team members, artist collaborators, teachers and accepted student collaborators; never the applicant. */
    private static function people(string $request): array
    {
        $not = Db::isUuid($request) ? (string) Db::value('SELECT user_id FROM collaboration_requests WHERE id = ?', [$request]) : '';
        $rows = Db::all("SELECT p.id, COALESCE(NULLIF(p.full_name, ''), p.email) AS name, p.role, p.staff_type, p.designation FROM profiles p WHERE COALESCE(p.is_active, 1) = 1 AND p.deleted_at IS NULL AND p.id <> ?
            AND (p.role <> 'customer' OR EXISTS (SELECT 1 FROM collab_accounts c WHERE c.user_id = p.id AND c.kind = 'student' AND c.status = 'active')) ORDER BY name LIMIT 1000", [$not]);
        return ['people' => array_map(fn($p) => ['id' => $p['id'], 'name' => $p['name'], 'type' => self::typeName($p), 'designation' => $p['designation']], $rows), 'max' => self::MAX];
    }

    private static function typeName(array $p): string
    {
        return match (true) { $p['role'] === 'admin' => 'Administrator', $p['role'] === 'customer' => 'Student collaborator', $p['staff_type'] === 'collaborator' => 'Artist collaborator', $p['staff_type'] === 'teacher' => 'Teacher', default => ucfirst((string) ($p['staff_type'] ?: 'employee')) };
    }

    /** The form of the administrator, checked: time (typed in IST), duration, texts, interviewers with one host at least. */
    private static function form(array $b, array $r, ?string $self = null): array
    {
        $t = \DateTimeImmutable::createFromFormat('!Y-m-d H:i', self::text($b['date'] ?? null, 10) . ' ' . self::text($b['time'] ?? null, 5), new \DateTimeZone('Asia/Kolkata'));
        if (!$t || $t->format('Y-m-d') !== ($b['date'] ?? '')) self::bad('Enter the date and time of the interview');
        if ($t < new \DateTimeImmutable('-2 minutes')) self::bad('This time has already passed. Choose a later one.');
        if ($t > new \DateTimeImmutable('+1 year')) self::bad('Choose a date within one year');
        $min = (int) ($b['minutes'] ?? 0);
        if ($min < 10 || $min > 240) self::bad('The duration is between 10 and 240 minutes');
        $pick = [];
        foreach (array_slice(is_array($b['interviewers'] ?? null) ? $b['interviewers'] : [], 0, 30) as $p) if (Db::isUuid($p['id'] ?? null)) $pick[$p['id']] = !empty($p['host']);
        if (!$pick) self::bad('Choose at least one interviewer');
        if (count($pick) > self::MAX) self::bad('Up to ' . self::MAX . ' interviewers');
        $known = array_column(self::people($r['id'])['people'], 'name', 'id');
        if (array_diff_key($pick, $known)) self::bad('One of the interviewers cannot be chosen. Please choose again.');
        if (!in_array(true, $pick, true)) $pick[array_key_first($pick)] = true;
        $from = Db::utc($t);
        $to = Db::utc($t->modify("+$min minutes"));
        $marks = implode(',', array_fill(0, count($pick), '?'));
        $busy = Db::one("SELECT v.name, i.no FROM collab_interviewers v JOIN collab_interviews i ON i.id = v.interview_id WHERE v.user_id IN ($marks) AND v.removed_at IS NULL AND i.status IN ('scheduled', 'live') AND i.id <> ?
            AND i.starts_at < ? AND i.starts_at + INTERVAL i.minutes MINUTE > ? LIMIT 1", [...array_keys($pick), (string) $self, $to, $from]);
        if ($busy) self::bad($busy['name'] . ' already has the interview ' . self::code($busy) . ' at this time', 409);
        return [['starts_at' => $from, 'minutes' => $min, 'instructions' => self::text($b['instructions'] ?? null, 4000) ?: null, 'internal_note' => self::text($b['internal_note'] ?? null, 4000) ?: null], $pick, $known];
    }

    private static function assign(string $interview, array $pick, array $names): void
    {
        foreach ($pick as $u => $host) Db::run('INSERT INTO collab_interviewers (id, interview_id, user_id, name, host) VALUES (?, ?, ?, ?, ?) ON DUPLICATE KEY UPDATE host = VALUES(host), name = VALUES(name), removed_at = NULL', [Db::uuid(), $interview, $u, $names[$u], $host ? 1 : 0]);
        $marks = implode(',', array_fill(0, count($pick), '?'));
        Db::run("UPDATE collab_interviewers SET removed_at = UTC_TIMESTAMP(6) WHERE interview_id = ? AND removed_at IS NULL AND user_id NOT IN ($marks)", [$interview, ...array_keys($pick)]);
    }

    /** @return array<string,string> user => name of those assigned now */
    private static function assigned(string $interview): array
    {
        return array_column(Db::all('SELECT user_id, name FROM collab_interviewers WHERE interview_id = ? AND removed_at IS NULL ORDER BY host DESC, no', [$interview]), 'name', 'user_id');
    }

    /** Where this person opens the interview: team accounts in the administration, others in their own account. */
    private static function link(string $user, string $id): string
    {
        return (Db::value('SELECT role FROM profiles WHERE id = ?', [$user]) === 'customer' ? 'customer' : 'admin') . '/interviews.html?id=' . $id;
    }

    private static function tellInterviewers(array $users, array $i, array $r, string $event, string $title, string $body): void
    {
        foreach ($users as $u) Notify::user($u, "collab.$event", $title, $body, self::link($u, $i['id']), 'collab_interviews', $i['id']);
    }

    private static function schedule(string $request, array $b): array
    {
        $r = Applications::row($request);
        if ($r['stage'] !== 'interview_approved') self::bad($r['stage'] === 'interview_scheduled' ? 'The interview is already scheduled' : 'Approve the application for interview first', 409);
        [$row, $pick, $names] = self::form($b, $r);
        $i = Db::tx(function () use ($r, $row, $pick, $names) {
            if (Db::value("SELECT 1 FROM collab_interviews WHERE request_id = ? AND status IN ('scheduled', 'live') FOR UPDATE", [$r['id']])) self::bad('The interview is already scheduled', 409);
            $id = Db::uuid();
            Db::insertRow('collab_interviews', $row + ['id' => $id, 'request_id' => $r['id'], 'created_by' => Ctx::uid(), 'told_day' => strtotime($row['starts_at'] . ' UTC') < time() + 90000 ? 1 : 0]);
            self::assign($id, $pick, $names);
            $i = self::row($id);
            Applications::move($r, 'interview_scheduled', 'Interview scheduled for ' . self::when($i), null, true, [], '', self::code($i));
            Applications::log($r, 'Interviewers assigned', null, implode(', ', array_map(fn($u) => $names[$u] . ($pick[$u] ? ' (host)' : ''), array_keys($pick))), self::code($i));
            return $i;
        });
        Applications::tell($r, 'interview_scheduled', 'your interview is on ' . self::when($i), self::forApplicant($i), 'customer/interviews.html?id=' . $i['id']);
        self::tellInterviewers(array_keys($pick), $i, $r, 'interview_assigned', 'You are an interviewer: ' . Applications::person($r) . ', ' . self::when($i), self::forInterviewer($i, $r));
        Applications::audit($r, 'interview_scheduled', ['interview' => self::code($i), 'when' => self::when($i)]);
        return Applications::get($r['id']);
    }

    private static function forApplicant(array $i): string
    {
        return 'Your interview with CRDC takes place on ' . self::when($i) . ', for about ' . $i['minutes'] . " minutes. Reference: " . self::code($i) . ".\n\nIt takes place on the CRDC website. Open the interview page from your account a few minutes earlier, with a camera, a microphone and a good internet connection. You can show your portfolio there."
            . ($i['instructions'] ? "\n\n" . $i['instructions'] : '');
    }

    private static function forInterviewer(array $i, array $r): string
    {
        return 'CRDC asked you to take part in the interview of ' . Applications::person($r) . ' (' . Applications::KINDS[$r['kind']] . ') on ' . self::when($i) . ', for about ' . $i['minutes'] . ' minutes. Reference: ' . self::code($i) . ".\n\nThe portfolio, the interview room and your assessment are on the interview page in your account."
            . ($i['instructions'] ? "\n\nInstructions: " . $i['instructions'] : '') . ($i['internal_note'] ? "\n\nInternal note: " . $i['internal_note'] : '');
    }

    /** Another time, other interviewers or other texts. Everybody concerned is told what changed for them. */
    private static function change(string $id, array $b): array
    {
        $i = self::row($id);
        if ($i['status'] !== 'scheduled') self::bad('Only an interview that has not started can be changed', 409);
        $r = Applications::row($i['request_id']);
        [$row, $pick, $names] = self::form($b, $r, $id);
        $before = self::assigned($id);
        $moved = strtotime($row['starts_at'] . ' UTC') !== strtotime($i['starts_at'] . ' UTC') || $row['minutes'] !== (int) $i['minutes'];
        $new = Db::tx(function () use ($i, $r, $row, $pick, $names, $moved, $before) {
            if ($moved) $row += ['moved' => $i['moved'] + 1, 'told_day' => strtotime($row['starts_at'] . ' UTC') < time() + 90000 ? 1 : 0, 'told_hour' => 0];
            Db::updateRow('collab_interviews', 'id', $i['id'], $row);
            self::assign($i['id'], $pick, $names);
            $n = self::row($i['id']);
            if ($moved) Applications::log($r, 'Interview rescheduled to ' . self::when($n), null, 'Before: ' . self::when($i) . ', ' . $i['minutes'] . ' minutes', self::code($n), true);
            if (array_diff_key($pick, $before) || array_diff_key($before, $pick)) Applications::log($r, 'Interviewers changed', null, implode(', ', self::assigned($i['id'])), self::code($n));
            elseif (!$moved) Applications::log($r, 'Interview details changed', null, null, self::code($n));
            return $n;
        });
        if ($moved) Applications::tell($r, 'interview_rescheduled', 'new interview time, ' . self::when($new), "The time of your interview has changed. The earlier time no longer applies.\n\n" . self::forApplicant($new), 'customer/interviews.html?id=' . $id);
        elseif (($row['instructions'] ?? '') !== ($i['instructions'] ?? '')) Applications::tell($r, 'interview_changed', 'new instructions for your interview', self::forApplicant($new), 'customer/interviews.html?id=' . $id);
        self::tellInterviewers(array_keys(array_diff_key($pick, $before)), $new, $r, 'interview_assigned', 'You are an interviewer: ' . Applications::person($r) . ', ' . self::when($new), self::forInterviewer($new, $r));
        if ($moved) self::tellInterviewers(array_keys(array_intersect_key($pick, $before)), $new, $r, 'interview_rescheduled', 'New interview time: ' . Applications::person($r) . ', ' . self::when($new), self::forInterviewer($new, $r));
        foreach (array_keys(array_diff_key($before, $pick)) as $u) Notify::user($u, 'collab.interview_unassigned', 'You no longer take part in the interview ' . self::code($new), 'The interview of ' . Applications::person($r) . ' on ' . self::when($i) . ' takes place without you.', null, 'collab_interviews', $id);
        Applications::audit($r, 'interview_changed', ['interview' => self::code($new), 'when' => self::when($new)]);
        return Applications::get($r['id']);
    }

    private static function cancel(string $id, string $why): array
    {
        $i = self::row($id);
        if ($i['status'] !== 'scheduled') self::bad('Only an interview that has not started can be cancelled', 409);
        if ($why === '') self::bad('Write the reason; the applicant and the interviewers read it');
        $r = Applications::row($i['request_id']);
        Db::tx(function () use ($i, $r, $why) {
            Db::updateRow('collab_interviews', 'id', $i['id'], ['status' => 'cancelled', 'cancel_reason' => $why, 'ended_at' => Db::now(), 'ended_by' => Ctx::uid()]);
            if ($r['stage'] === 'interview_scheduled') Applications::move($r, 'interview_approved', 'Interview cancelled', $why, true, [], '', self::code($i));
        });
        Applications::tell($r, 'interview_cancelled', 'your interview on ' . self::when($i) . ' is cancelled', "$why\n\nYou are still shortlisted. CRDC will send you a new date.");
        self::tellInterviewers(array_keys(self::assigned($id)), $i, $r, 'interview_cancelled', 'Interview cancelled: ' . Applications::person($r) . ', ' . self::when($i), $why);
        Applications::audit($r, 'interview_cancelled', ['interview' => self::code($i), 'reason' => $why]);
        return Applications::get($r['id']);
    }

    /** The application was withdrawn or declined, or its interview was held elsewhere: a planned interview ends with it. */
    public static function dropped(array $r, string $status, string $why): void
    {
        foreach (Db::all("SELECT * FROM collab_interviews WHERE request_id = ? AND status IN ('scheduled', 'live')", [$r['id']]) as $i) {
            Db::updateRow('collab_interviews', 'id', $i['id'], ['status' => $status, 'cancel_reason' => $status === 'cancelled' ? $why : null, 'ended_at' => Db::now(), 'ended_by' => Ctx::uid()]);
            Applications::log($r, $status === 'cancelled' ? 'Interview cancelled' : 'Interview held outside the website', null, $why, self::code($i));
            if ($status === 'cancelled') self::tellInterviewers(array_keys(self::assigned($i['id'])), $i, $r, 'interview_cancelled', 'Interview cancelled: ' . Applications::person($r) . ', ' . self::when($i), $why);
        }
    }

    // -------------------------------------------------------- what people see --
    /** applicant | interviewer | administrator | null */
    public static function role(array $i): ?string
    {
        $me = (string) Ctx::uid();
        if (Ctx::isAdmin()) return 'administrator';
        if (Db::value('SELECT 1 FROM collaboration_requests WHERE id = ? AND user_id = ?', [$i['request_id'], $me])) return 'applicant';
        return Db::value('SELECT 1 FROM collab_interviewers WHERE interview_id = ? AND user_id = ? AND removed_at IS NULL', [$i['id'], $me]) && Ctx::isActive() ? 'interviewer' : null;
    }

    public static function host(array $i): bool
    {
        return Ctx::isAdmin() || (bool) Db::value('SELECT 1 FROM collab_interviewers WHERE interview_id = ? AND user_id = ? AND host = 1 AND removed_at IS NULL', [$i['id'], Ctx::uid()]);
    }

    /** The room opens an hour before for the team, and half an hour before for the applicant. */
    public static function open(array $i, string $role): bool
    {
        return $i['status'] === 'live' || ($i['status'] === 'scheduled' && strtotime($i['starts_at'] . ' UTC') - ($role === 'applicant' ? 1800 : 3600) <= time());
    }

    private static function head(array $i, string $role): array
    {
        $r = Applications::row($i['request_id']);
        $photo = $role === 'applicant' ? null : Db::value("SELECT path FROM collab_files WHERE request_id = ? AND slot = 'photo' AND replaced_at IS NULL ORDER BY no DESC LIMIT 1", [$r['id']]);
        return ['id' => $i['id'], 'code' => self::code($i), 'application' => $r['code'], 'kind' => $r['kind'], 'person' => Applications::person($r), 'photo' => $photo ? Applications::fileUrl((string) $photo) : null, 'starts_at' => Db::isoOut((string) $i['starts_at']), 'minutes' => (int) $i['minutes'], 'when' => self::when($i),
            'instructions' => $i['instructions'], 'status' => $i['status'], 'cancel_reason' => $i['cancel_reason'], 'role' => $role, 'host' => $role !== 'applicant' && self::host($i), 'open' => self::open($i, $role), 'opens_at' => Db::isoOut(gmdate('Y-m-d H:i:s', strtotime($i['starts_at'] . ' UTC') - ($role === 'applicant' ? 1800 : 3600))),
            'started_at' => $i['started_at'] ? Db::isoOut((string) $i['started_at']) : null, 'ended_at' => $i['ended_at'] ? Db::isoOut((string) $i['ended_at']) : null, 'lasted' => self::lasted($i),
            'interviewers' => array_map(fn($v) => ['name' => $v['name'], 'host' => (bool) $v['host']] + ($role === 'applicant' ? [] : ['id' => $v['user_id'], 'code' => 'CRDC-IVR-' . str_pad((string) $v['no'], 5, '0', STR_PAD_LEFT)]), Db::all('SELECT * FROM collab_interviewers WHERE interview_id = ? AND removed_at IS NULL ORDER BY host DESC, no', [$i['id']]))]
            + ($role === 'applicant' ? [] : ['internal_note' => $i['internal_note'], 'assessed' => (bool) Db::value('SELECT 1 FROM collab_assessments WHERE interview_id = ? AND user_id = ? AND submitted_at IS NOT NULL', [$i['id'], Ctx::uid()])]);
    }

    private static function lasted(array $i): ?int
    {
        return $i['started_at'] && $i['ended_at'] ? max(1, (int) round((strtotime((string) $i['ended_at']) - strtotime((string) $i['started_at'])) / 60)) : null;
    }

    private static function mine(): array
    {
        $me = (string) Ctx::uid();
        $rows = Db::all("SELECT i.* FROM collab_interviews i WHERE i.id IN (SELECT interview_id FROM collab_interviewers WHERE user_id = ? AND removed_at IS NULL) OR i.request_id IN (SELECT id FROM collaboration_requests WHERE user_id = ?)" . (Ctx::isAdmin() ? ' OR 1 = 1' : '')
            . " ORDER BY FIELD(i.status, 'live', 'scheduled', 'completed', 'cancelled'), CASE WHEN i.status IN ('live', 'scheduled') THEN i.starts_at END, i.starts_at DESC LIMIT 300", [$me, $me]);
        return ['interviews' => array_map(fn($i) => self::head($i, self::role($i) ?? 'interviewer'), $rows), 'is_admin' => Ctx::isAdmin()];
    }

    /** Interviews that still wait for this person: coming ones, and held ones without their assessment. */
    public static function waiting(): int
    {
        return (int) Db::value("SELECT COUNT(*) FROM collab_interviewers v JOIN collab_interviews i ON i.id = v.interview_id JOIN collaboration_requests r ON r.id = i.request_id WHERE v.user_id = ? AND v.removed_at IS NULL
            AND (i.status IN ('scheduled', 'live') OR (i.status = 'completed' AND r.stage IN ('interview_completed', 'final_review') AND NOT EXISTS (SELECT 1 FROM collab_assessments a WHERE a.interview_id = i.id AND a.user_id = v.user_id AND a.submitted_at IS NOT NULL)))", [Ctx::uid()]);
    }

    /** Does this person take part in any interview (menu)? */
    public static function any(): bool
    {
        return Ctx::isAdmin() || Db::value('SELECT 1 FROM collab_interviewers WHERE user_id = ? AND removed_at IS NULL LIMIT 1', [Ctx::uid()])
            || Db::value('SELECT 1 FROM collab_interviews i JOIN collaboration_requests r ON r.id = i.request_id WHERE r.user_id = ? LIMIT 1', [Ctx::uid()]);
    }

    private static function get(string $id): array
    {
        $i = self::row($id);
        $role = self::role($i) ?? self::bad('Interview not found', 404);   // the same answer as for one that does not exist
        $out = ['interview' => self::head($i, $role)];
        if ($role === 'applicant') return $out;
        $r = Applications::row($i['request_id']);
        $out['application'] = Applications::forInterviewer($r);
        $own = Db::one('SELECT * FROM collab_assessments WHERE interview_id = ? AND user_id = ?', [$id, Ctx::uid()]);
        $out['assessment'] = $own ? self::assessmentOut($own) : null;
        $out['criteria'] = self::settings()['criteria'];
        $out['recommend'] = self::RECOMMEND;
        $out['may_assess'] = self::mayAssess($i, $r);
        return $out;
    }

    // ------------------------------------------------------ assessments --
    private static function assessmentOut(array $a): array
    {
        return ['code' => 'CRDC-ASM-' . str_pad((string) $a['no'], 5, '0', STR_PAD_LEFT), 'user' => $a['user_id'], 'name' => $a['name'], 'scores' => (object) (json_decode((string) $a['scores'], true) ?: []), 'criteria' => json_decode((string) $a['criteria'], true) ?: [], 'recommendation' => $a['recommendation'],
            'recommendation_label' => self::RECOMMEND[$a['recommendation']] ?? null, 'comments' => $a['comments'], 'submitted_at' => $a['submitted_at'] ? Db::isoOut((string) $a['submitted_at']) : null, 'updated_at' => Db::isoOut((string) $a['updated_at'])];
    }

    /** From the moment the room is open until the administrator has decided. */
    private static function mayAssess(array $i, array $r): bool
    {
        return $i['status'] !== 'cancelled' && (self::open($i, 'interviewer') || $i['status'] === 'completed') && in_array($r['stage'], ['interview_scheduled', 'interview_completed', 'final_review'], true);
    }

    private static function assess(string $id, array $b): array
    {
        $i = self::row($id);
        $role = self::role($i);
        if ($role !== 'interviewer' && $role !== 'administrator') self::bad('Interview not found', 404);
        $r = Applications::row($i['request_id']);
        if (!self::mayAssess($i, $r)) self::bad($i['status'] === 'scheduled' ? 'The assessment opens with the interview' : 'The application has been decided. Assessments are closed.', 409);
        $criteria = self::settings()['criteria'];
        $scores = [];
        foreach ($criteria as $c) {
            $v = $b['scores'][$c] ?? null;
            if ($v === null || $v === '') continue;
            if (!in_array((int) $v, [1, 2, 3, 4, 5], true)) self::bad('Scores go from 1 to 5');
            $scores[$c] = (int) $v;
        }
        $rec = isset(self::RECOMMEND[$b['recommendation'] ?? '']) ? $b['recommendation'] : null;
        $send = !empty($b['submit']);
        if ($send && !$rec) self::bad('Choose your overall recommendation');
        $me = (string) Ctx::uid();
        $old = Db::one('SELECT * FROM collab_assessments WHERE interview_id = ? AND user_id = ?', [$id, $me]);
        if ($old && $old['submitted_at'] && !$send) self::bad('Your assessment was already submitted. Submit it again to change it.');
        $row = ['scores' => json_encode((object) $scores, JSON_UNESCAPED_UNICODE), 'criteria' => json_encode($criteria, JSON_UNESCAPED_UNICODE), 'recommendation' => $rec, 'comments' => self::text($b['comments'] ?? null, 8000) ?: null, 'name' => Trace::name($me)] + ($send ? ['submitted_at' => Db::now()] : []);
        if ($old) Db::run('UPDATE collab_assessments SET ' . implode(', ', array_map(fn($k) => "$k = ?", array_keys($row))) . ' WHERE id = ?', [...array_values($row), $old['id']]);
        else Db::run('INSERT INTO collab_assessments (id, interview_id, user_id, ' . implode(', ', array_keys($row)) . ') VALUES (?, ?, ?' . str_repeat(', ?', count($row)) . ')', [Db::uuid(), $id, $me, ...array_values($row)]);
        $a = self::assessmentOut(Db::one('SELECT * FROM collab_assessments WHERE interview_id = ? AND user_id = ?', [$id, $me]));
        if ($send) {
            Applications::log($r, $old && $old['submitted_at'] ? 'Interview assessment changed' : 'Interview assessment submitted', null, null, $a['code'], false, Ctx::isAdmin() ? '' : 'interviewer');
            if (!Ctx::isAdmin()) foreach (self::admins() as $x) Ctx::asService(fn() => Hooks::notify($x, 'Assessment submitted: ' . Applications::person($r), $a['name'] . ', ' . self::code($i), 'admin/collab-requests.html#' . $r['id']));
            Applications::audit($r, 'assessment', ['interview' => self::code($i), 'assessment' => $a['code']]);
        }
        return ['assessment' => $a];
    }

    /** @return string[] */
    public static function admins(): array
    {
        return array_column(Db::all("SELECT id FROM profiles WHERE role = 'admin' AND COALESCE(is_active, 1) = 1"), 'id');
    }

    // --------------------------------------------- for the administrator's window --
    /** Every interview of an application, with the assessments and what happened in the room. */
    public static function ofRequest(string $request): array
    {
        $admin = Ctx::isAdmin();
        return array_map(function ($i) use ($admin) {
            $o = self::head($i, $admin ? 'administrator' : 'interviewer');
            $o['rec_used'] = $admin && $i['rec_used'] && !$i['rec_gone_at'];
            $o['summary'] = $admin ? $i['summary'] : null;
            $o['attended'] = array_map(fn($p) => ['name' => $p['name'], 'role' => $p['role'], 'minutes' => (int) ceil($p['seconds'] / 60)], Db::all("SELECT * FROM collab_room_people WHERE interview_id = ? AND first_in IS NOT NULL ORDER BY FIELD(role, 'applicant', 'interviewer', 'administrator'), first_in", [$i['id']]));
            $o['assessments'] = $admin ? array_map(self::assessmentOut(...), Db::all('SELECT * FROM collab_assessments WHERE interview_id = ? AND submitted_at IS NOT NULL ORDER BY no', [$i['id']])) : [];
            $o['marks'] = $admin ? array_map(fn($n) => ['name' => Trace::name($n['user_id']), 'file' => $n['file'], 'marked' => (bool) $n['marked'], 'note' => $n['note']],
                Db::all('SELECT n.*, f.name AS file FROM collab_room_notes n LEFT JOIN collab_files f ON f.id = n.file_id WHERE n.interview_id = ? AND (n.marked = 1 OR n.note IS NOT NULL) ORDER BY n.updated_at', [$i['id']])) : [];
            return $o;
        }, Db::all('SELECT * FROM collab_interviews WHERE request_id = ? ORDER BY no DESC', [$request]));
    }

    private static function summary(string $id, string $text): array
    {
        $i = self::row($id);
        if ($i['status'] !== 'completed') self::bad('The summary comes after the interview', 409);
        $r = Applications::row($i['request_id']);
        Db::updateRow('collab_interviews', 'id', $id, ['summary' => $text ?: null, 'summary_at' => Db::now()]);
        Applications::log($r, 'Interview summary written', null, null, self::code($i));
        return Applications::get($r['id']);
    }

    // ------------------------------------------------------- reminders --
    /** Run by the cron job: a day before and an hour before, to the applicant and the interviewers. */
    public static function remind(): int
    {
        $n = 0;
        foreach ([['told_day', 'INTERVAL 1 DAY', 'tomorrow'], ['told_hour', 'INTERVAL 1 HOUR', 'soon']] as [$col, $in, $word]) {
            foreach (Db::all("SELECT * FROM collab_interviews WHERE status = 'scheduled' AND $col = 0 AND starts_at > UTC_TIMESTAMP(6) AND starts_at <= UTC_TIMESTAMP(6) + $in") as $i) {
                // Marked first, so that a slow mail server never sends the same reminder twice.
                if (!Db::run("UPDATE collab_interviews SET told_day = 1, $col = 1 WHERE id = ? AND $col = 0", [$i['id']])->rowCount()) continue;
                $r = Applications::row($i['request_id']);
                $title = 'Reminder: interview ' . ($word === 'soon' ? 'within the hour' : 'within a day') . ', ' . self::when($i);
                Applications::tell($r, 'interview_reminder', 'interview reminder, ' . self::when($i), self::forApplicant($i), 'customer/interviews.html?id=' . $i['id']);
                self::tellInterviewers(array_keys(self::assigned($i['id'])), $i, $r, 'interview_reminder', $title, self::forInterviewer($i, $r));
                $n++;
            }
        }
        return $n;
    }
}
