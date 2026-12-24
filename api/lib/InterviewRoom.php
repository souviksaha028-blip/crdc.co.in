<?php
// FILE #1079 · API: the interview room: waiting room, people, chat, portfolio presentation, consent, recording, end · see docs/FILE-MAP.md
declare(strict_types=1);

namespace Crdc;

/**
 * The room is kept here on the server: who waits, who is in, what is shown, what was written. The page asks for the
 * state every few seconds. Video goes through Daily (Daily.php), and its pass is given only to somebody who is in.
 *
 *   everybody in it   enter · state · files · say · hand · show · consent · video · leave
 *   applicant         item_add (more work, during the interview)
 *   interviewers      mark (private: important, note)
 *   hosts             admit · hold · remove · record_ask · record_start · record_stop · end
 */
final class InterviewRoom
{
    private const HERE = 20;   // seconds without a sign after which somebody counts as gone

    public static function act(array $cfg, string $a, string $id, array $b): array
    {
        $i = Interviews::row($id);
        $role = Interviews::role($i) ?? Interviews::bad('Interview not found', 404);
        $me = (string) Ctx::uid();
        $team = $role !== 'applicant';
        $p = Db::one('SELECT * FROM collab_room_people WHERE interview_id = ? AND user_id = ?', [$id, $me]);
        if ($a === 'enter') return self::enter($cfg, $i, $role, $p);
        if ($a === 'state') return self::state($cfg, $i, $role, $p, (int) ($b['since'] ?? 0));
        if ($a === 'mark' && $team) return self::mark($i, $me, $b);   // notes can also be written before and after
        if ($a === 'leave') {
            if ($p && $p['state'] !== 'removed') Db::run("UPDATE collab_room_people SET state = 'left', hand_at = NULL, consent = NULL WHERE interview_id = ? AND user_id = ?", [$id, $me]);
            return ['ok' => true];
        }
        if ($a === 'files' && $team) return ['files' => self::files($i)];
        if (!in_array($i['status'], ['scheduled', 'live'], true)) Interviews::bad('This interview has ended', 409);
        if (!$p || $p['state'] !== 'in') Interviews::bad('Please wait until the host lets you in', 403);
        if (in_array($a, ['admit', 'hold', 'remove', 'record_ask', 'record_start', 'record_stop', 'end'], true) && !Interviews::host($i)) Interviews::bad('Only a host of this interview can do this', 403);
        switch ($a) {
            case 'files': return ['files' => self::files($i)];
            case 'say': self::say($i, $me, $p['name'], Interviews::text($b['body'] ?? null, 2000), $team && !empty($b['team'])); break;
            case 'hand':
                $who = $me;
                if (Db::isUuid($b['user'] ?? null) && $b['user'] !== $me) { if (!Interviews::host($i) || !empty($b['on'])) Interviews::bad('Only a host can lower a hand', 403); $who = $b['user']; }
                Db::run('UPDATE collab_room_people SET hand_at = ' . (!empty($b['on']) ? 'COALESCE(hand_at, UTC_TIMESTAMP(6))' : 'NULL') . ' WHERE interview_id = ? AND user_id = ?', [$id, $who]);
                break;
            case 'show': self::show($i, $me, $b); break;
            case 'item_add': if ($team) Interviews::bad('Only the applicant adds work'); return ['files' => self::add($i, $me, $b)];
            case 'consent': self::consent($cfg, $i, $p, !empty($b['yes'])); break;
            case 'video': return self::video($cfg, $i, $p, $role);
            case 'admit': case 'hold': case 'remove': self::door($cfg, $i, $a, (string) ($b['user'] ?? '')); break;
            case 'record_ask':
                if (!Daily::ready($cfg)) Interviews::bad('Recording needs the video service');
                if ($i['rec'] !== 'off') Interviews::bad('Recording was already asked for');
                if (!$i['room']) Interviews::bad('Start the video first');
                Daily::allowRecording($cfg, (string) $i['room']);
                Db::run('UPDATE collab_room_people SET consent = NULL WHERE interview_id = ?', [$id]);
                Db::run('UPDATE collab_room_people SET consent = 1 WHERE interview_id = ? AND user_id = ?', [$id, $me]);
                Db::run("UPDATE collab_interviews SET rec = 'asking' WHERE id = ?", [$id]);
                self::line($i, $p['name'] . ' asked to record this interview. It is recorded only if everybody agrees.');
                break;
            case 'record_start': self::recordStart($cfg, $i, $p); break;
            case 'record_stop': self::recordStop($cfg, $i, 'The recording was stopped.'); break;
            case 'end': return self::finish($cfg, $i, $me);
            default: Interviews::bad('Unknown action');
        }
        return self::state($cfg, Interviews::row($id), $role, Db::one('SELECT * FROM collab_room_people WHERE interview_id = ? AND user_id = ?', [$id, $me]), (int) ($b['since'] ?? 0));
    }

    // ------------------------------------------------------------- the door --
    private static function enter(array $cfg, array $i, string $role, ?array $p): array
    {
        if (!Interviews::open($i, $role)) Interviews::bad(match ($i['status']) {
            'completed' => 'This interview has ended', 'cancelled' => 'This interview was cancelled', default => 'The room is not open yet. It opens ' . ($role === 'applicant' ? 'half an hour' : 'an hour') . ' before the interview.' }, 409);
        $me = (string) Ctx::uid();
        // The team walks in; the applicant waits for the host. Somebody the host sent out has to ask again.
        $state = $role === 'applicant' ? ($p && $p['first_in'] && in_array($p['state'], ['in', 'left'], true) && $i['status'] === 'live' ? 'in' : 'waiting') : ($p && $p['state'] === 'removed' && !Interviews::host($i) ? 'waiting' : 'in');
        Db::run('INSERT INTO collab_room_people (interview_id, user_id, name, role, state, first_in) VALUES (?, ?, ?, ?, ?, ' . ($state === 'in' ? 'UTC_TIMESTAMP(6)' : 'NULL') . ')
            ON DUPLICATE KEY UPDATE name = VALUES(name), role = VALUES(role), state = VALUES(state), first_in = COALESCE(first_in, VALUES(first_in)), seen_at = UTC_TIMESTAMP(6)', [$i['id'], $me, $role === 'applicant' ? Applications::person(Applications::row($i['request_id'])) : Trace::name($me), $role, $state]);
        if ($role === 'applicant' && $state === 'waiting' && (!$p || strtotime($p['seen_at'] . ' UTC') < time() - 600)) {
            foreach (Db::all('SELECT user_id FROM collab_interviewers WHERE interview_id = ? AND host = 1 AND removed_at IS NULL', [$i['id']]) as $h) if (!self::here($i['id'], $h['user_id'])) Ctx::asService(fn() => Hooks::notify($h['user_id'], 'The applicant is waiting for the interview', Interviews::code($i), (Db::value('SELECT role FROM profiles WHERE id = ?', [$h['user_id']]) === 'customer' ? 'customer' : 'admin') . '/interviews.html?id=' . $i['id']));
        }
        return self::state($cfg, $i, $role, Db::one('SELECT * FROM collab_room_people WHERE interview_id = ? AND user_id = ?', [$i['id'], $me]), 0);
    }

    private static function here(string $id, string $user): bool
    {
        return (bool) Db::value("SELECT 1 FROM collab_room_people WHERE interview_id = ? AND user_id = ? AND state = 'in' AND seen_at > UTC_TIMESTAMP(6) - INTERVAL " . self::HERE . ' SECOND', [$id, $user]);
    }

    private static function door(array $cfg, array $i, string $a, string $user): void
    {
        $x = Db::isUuid($user) ? Db::one('SELECT * FROM collab_room_people WHERE interview_id = ? AND user_id = ?', [$i['id'], $user]) : null;
        if (!$x) Interviews::bad('This person is not here');
        if ($x['role'] === 'administrator' || $user === Ctx::uid()) Interviews::bad('This is not possible for this person');
        $to = ['admit' => 'in', 'hold' => 'waiting', 'remove' => 'removed'][$a];
        Db::run("UPDATE collab_room_people SET state = ?, hand_at = NULL, consent = NULL, first_in = IF(? = 'in', COALESCE(first_in, UTC_TIMESTAMP(6)), first_in) WHERE interview_id = ? AND user_id = ?", [$to, $to, $i['id'], $user]);
        if ($a === 'admit' && $x['role'] === 'applicant' && $i['status'] === 'scheduled') {
            Db::run("UPDATE collab_interviews SET status = 'live', started_at = UTC_TIMESTAMP(6) WHERE id = ? AND status = 'scheduled'", [$i['id']]);
            Applications::log(Applications::row($i['request_id']), 'Interview started', null, null, Interviews::code($i));
        }
        self::line($i, $x['name'] . ['admit' => ' came in.', 'hold' => ' went back to the waiting room.', 'remove' => ' was taken out of the room.'][$a]);
        if ($a !== 'admit' && $i['room']) self::quietly(fn() => Daily::eject($cfg, (string) $i['room'], $user));
    }

    /** The video service is told too, but its trouble never undoes what the room itself decided. */
    private static function quietly(callable $fn): void
    {
        try { $fn(); } catch (\Throwable $e) { error_log('[crdc] interview room: ' . $e->getMessage()); }
    }

    // ------------------------------------------------------------ the state --
    private static function state(array $cfg, array $i, string $role, ?array $p, int $since): array
    {
        $in = $p && $p['state'] === 'in';
        $out = ['status' => $i['status'], 'role' => $role, 'me' => $p ? ['id' => $p['user_id'], 'name' => $p['name'], 'state' => $p['state'], 'hand' => $p['hand_at'] !== null, 'consent' => $p['consent'] === null ? null : (bool) $p['consent']] : null,
            'host' => $role !== 'applicant' && Interviews::host($i), 'started_at' => $i['started_at'] ? Db::isoOut((string) $i['started_at']) : null, 'now' => gmdate('c')];
        if (!$p || !in_array($i['status'], ['scheduled', 'live'], true)) return $out;
        $gap = time() - strtotime($p['seen_at'] . ' UTC');
        Db::run('UPDATE collab_room_people SET seen_at = UTC_TIMESTAMP(6), seconds = seconds + ? WHERE interview_id = ? AND user_id = ?', [$in && $i['status'] === 'live' && $gap > 0 && $gap <= self::HERE ? $gap : 0, $i['id'], $p['user_id']]);
        $hosts = array_column(Db::all('SELECT user_id FROM collab_interviewers WHERE interview_id = ? AND host = 1 AND removed_at IS NULL', [$i['id']]), 'user_id');
        $people = Db::all('SELECT *, seen_at > UTC_TIMESTAMP(6) - INTERVAL ' . self::HERE . " SECOND AS here FROM collab_room_people WHERE interview_id = ? ORDER BY FIELD(role, 'applicant', 'administrator', 'interviewer'), first_in, user_id", [$i['id']]);
        if (!$in) {
            $out['host_here'] = (bool) array_filter($people, fn($x) => $x['here'] && $x['state'] === 'in' && ($x['role'] === 'administrator' || in_array($x['user_id'], $hosts, true)));
            return $out;
        }
        $out['people'] = array_values(array_map(fn($x) => ['id' => $x['user_id'], 'name' => $x['name'], 'role' => $x['role'], 'host' => $x['role'] === 'administrator' || in_array($x['user_id'], $hosts, true), 'state' => $x['state'],
            'hand' => $x['hand_at'] ? Db::isoOut((string) $x['hand_at']) : null, 'consent' => $x['consent'] === null ? null : (bool) $x['consent']], array_filter($people, fn($x) => $x['here'] && ($x['state'] === 'in' || ($x['state'] === 'waiting' && $role !== 'applicant')))));
        $out['messages'] = array_map(fn($m) => ['id' => (int) $m['id'], 'user' => $m['user_id'], 'name' => $m['name'], 'team' => (bool) $m['team'], 'body' => $m['body'], 'at' => Db::isoOut((string) $m['at'])],
            array_reverse(Db::all('SELECT * FROM collab_room_messages WHERE interview_id = ? AND id > ?' . ($role === 'applicant' ? ' AND team = 0' : '') . ' ORDER BY id DESC LIMIT 200', [$i['id'], $since])));
        $out['show'] = is_string($i['show_state']) ? json_decode($i['show_state'], true) : $i['show_state'];
        $out['rec'] = $i['rec'];
        $out['rec_days'] = Interviews::settings()['recording_days'];
        $out['files_key'] = (string) Db::value("SELECT CONCAT(COUNT(*), '-', COALESCE(MAX(no), 0)) FROM collab_files WHERE request_id = ? AND slot IN ('portfolio', 'work', 'room') AND replaced_at IS NULL", [$i['request_id']]);
        $out['video'] = Daily::ready($cfg);
        return $out;
    }

    // ------------------------------------------------- portfolio and notes --
    private static function files(array $i): array
    {
        $team = Interviews::role($i) !== 'applicant';
        $notes = $team ? array_column(Db::all('SELECT * FROM collab_room_notes WHERE interview_id = ? AND user_id = ?', [$i['id'], Ctx::uid()]), null, 'file_id') : [];
        $out = array_map(fn($f) => Applications::fileOut($f) + ($team ? ['marked' => (bool) ($notes[$f['id']]['marked'] ?? false), 'note' => $notes[$f['id']]['note'] ?? ''] : []),
            Db::all("SELECT * FROM collab_files WHERE request_id = ? AND slot IN ('portfolio', 'work', 'room') AND replaced_at IS NULL ORDER BY FIELD(slot, 'portfolio', 'work', 'room'), no", [$i['request_id']]));
        if ($team) $out[] = ['id' => $i['id'], 'general' => true, 'note' => $notes[$i['id']]['note'] ?? ''];
        return $out;
    }

    private static function mark(array $i, string $me, array $b): array
    {
        $f = (string) ($b['file'] ?? '');
        if ($f !== $i['id'] && !(Db::isUuid($f) && Db::value('SELECT 1 FROM collab_files WHERE id = ? AND request_id = ?', [$f, $i['request_id']]))) Interviews::bad('File not found', 404);
        Db::run('INSERT INTO collab_room_notes (interview_id, user_id, file_id, marked, note) VALUES (?, ?, ?, ?, ?) ON DUPLICATE KEY UPDATE marked = VALUES(marked), note = VALUES(note)', [$i['id'], $me, $f, !empty($b['marked']) ? 1 : 0, Interviews::text($b['note'] ?? null, 8000) ?: null]);
        return ['ok' => true];
    }

    /** What everybody sees in the presentation: the file, its page, the zoom and the place in it. */
    private static function show(array $i, string $me, array $b): void
    {
        $f = (string) ($b['file'] ?? '');
        if ($f !== '' && !(Db::isUuid($f) && Db::value("SELECT 1 FROM collab_files WHERE id = ? AND request_id = ? AND slot IN ('portfolio', 'work', 'room') AND replaced_at IS NULL", [$f, $i['request_id']]))) Interviews::bad('File not found', 404);
        $n = fn(string $k, float $min, float $max, float $or) => is_numeric($b[$k] ?? null) ? max($min, min($max, (float) $b[$k])) : $or;
        Db::run('UPDATE collab_interviews SET show_state = ? WHERE id = ?', [$f === '' ? null : json_encode(['file' => $f, 'page' => (int) $n('page', 1, 2000, 1), 'zoom' => round($n('zoom', 1, 12, 1), 3), 'x' => round($n('x', 0, 1, .5), 4), 'y' => round($n('y', 0, 1, .5), 4), 'by' => $me, 'at' => (int) (microtime(true) * 1000)]), $i['id']]);
    }

    private static function add(array $i, string $me, array $b): array
    {
        if ((int) Db::value("SELECT COUNT(*) FROM collab_files WHERE request_id = ? AND slot = 'room' AND replaced_at IS NULL", [$i['request_id']]) >= 20) Interviews::bad('Up to 20 files can be added during an interview');
        $r = Applications::row($i['request_id']);
        Applications::roomFile($r, $me, $b);
        self::line($i, Applications::person($r) . ' added “' . Interviews::text($b['name'] ?? null, 200) . '” to the portfolio.');
        return self::files($i);
    }

    // ----------------------------------------------------------------- chat --
    private static function say(array $i, string $me, string $name, string $body, bool $team): void
    {
        if ($body === '') Interviews::bad('Write something first');
        if ((int) Db::value('SELECT COUNT(*) FROM collab_room_messages WHERE interview_id = ? AND user_id = ? AND at > UTC_TIMESTAMP(6) - INTERVAL 1 MINUTE', [$i['id'], $me]) >= 40) Interviews::bad('Too many messages. Please wait a moment.', 429);
        Db::run('INSERT INTO collab_room_messages (interview_id, user_id, name, team, body) VALUES (?, ?, ?, ?, ?)', [$i['id'], $me, $name, $team ? 1 : 0, $body]);
    }

    private static function line(array $i, string $body): void
    {
        Db::run('INSERT INTO collab_room_messages (interview_id, name, body) VALUES (?, ?, ?)', [$i['id'], 'CRDC', $body]);
    }

    // --------------------------------------------------- video and recording --
    private static function video(array $cfg, array $i, array $p, string $role): array
    {
        if (!Daily::ready($cfg)) return ['ready' => false];
        if ($i['rec'] === 'on' && $p['consent'] === null) Interviews::bad('This interview is being recorded. Please answer first whether you agree.', 409);
        if (!$i['room']) {
            $i = Db::tx(function () use ($cfg, $i) {   // two people at once: the second waits and gets the same room
                $x = Interviews::row($i['id'], true);
                if (!$x['room']) {
                    $r = Daily::room($cfg, max(time(), strtotime($x['starts_at'] . ' UTC')) + ((int) $x['minutes'] + 360) * 60);
                    Db::run('UPDATE collab_interviews SET room = ?, room_url = ? WHERE id = ?', [$r['name'], $r['url'], $x['id']]);
                }
                return Interviews::row($i['id']);
            });
        }
        $name = $p['name'] . ($role === 'applicant' ? ' (applicant)' : '');
        return ['ready' => true, 'url' => $i['room_url'], 'token' => Daily::pass($cfg, (string) $i['room'], $p['user_id'], $name, Interviews::host($i))];
    }

    private static function consent(array $cfg, array $i, array $p, bool $yes): void
    {
        if ($i['rec'] === 'off') return;
        Db::run('UPDATE collab_room_people SET consent = ? WHERE interview_id = ? AND user_id = ?', [$yes ? 1 : 0, $i['id'], $p['user_id']]);
        self::line($i, $p['name'] . ($yes ? ' agreed to the recording.' : ' did not agree to the recording.'));
        if (!$yes) self::recordStop($cfg, $i, $i['rec'] === 'on' ? 'The recording was stopped.' : 'This interview is not recorded.');
    }

    private static function recordStart(array $cfg, array $i, array $p): void
    {
        if ($i['rec'] !== 'asking') Interviews::bad('Ask everybody first');
        if (!$i['room']) Interviews::bad('Start the video first');
        $open = Db::one("SELECT name FROM collab_room_people WHERE interview_id = ? AND state = 'in' AND COALESCE(consent, 0) = 0 AND seen_at > UTC_TIMESTAMP(6) - INTERVAL " . self::HERE . ' SECOND LIMIT 1', [$i['id']]);
        if ($open) Interviews::bad($open['name'] . ' has not agreed yet', 409);
        Daily::record($cfg, (string) $i['room'], true);
        Db::run("UPDATE collab_interviews SET rec = 'on', rec_used = 1 WHERE id = ?", [$i['id']]);
        self::line($i, 'The recording has started. Everybody agreed.');
        $yes = implode(', ', array_column(Db::all('SELECT name FROM collab_room_people WHERE interview_id = ? AND consent = 1', [$i['id']]), 'name'));
        Applications::log(Applications::row($i['request_id']), 'Interview recording started', null, "Agreed: $yes", Interviews::code($i));
    }

    private static function recordStop(array $cfg, array $i, string $say): void
    {
        if ($i['rec'] === 'off') return;
        if ($i['rec'] === 'on') {
            self::quietly(fn() => Daily::record($cfg, (string) $i['room'], false));
            Applications::log(Applications::row($i['request_id']), 'Interview recording stopped', null, null, Interviews::code($i));
        }
        Db::run("UPDATE collab_interviews SET rec = 'off' WHERE id = ?", [$i['id']]);
        self::line($i, $say);
    }

    /** For the administrator only, with links that work for one hour. */
    public static function recordings(array $cfg, array $i): array
    {
        if (!$i['rec_used'] || $i['rec_gone_at'] || !$i['room'] || !Daily::ready($cfg)) return ['recordings' => []];
        $out = [];
        foreach (Daily::recordings($cfg, (string) $i['room']) as $r) {
            $done = ($r['status'] ?? '') === 'finished';
            $out[] = ['id' => (string) $r['id'], 'at' => isset($r['start_ts']) ? gmdate('c', (int) $r['start_ts']) : null, 'seconds' => (int) ($r['duration'] ?? 0), 'ready' => $done, 'url' => $done ? Daily::recordingLink($cfg, (string) $r['id']) : null];
        }
        return ['recordings' => $out, 'until' => $i['ended_at'] ? gmdate('c', strtotime($i['ended_at'] . ' UTC') + Interviews::settings()['recording_days'] * 86400) : null];
    }

    public static function deleteRecordings(array $cfg, array $i): array
    {
        if (!$i['rec_used'] || $i['rec_gone_at'] || !$i['room']) Interviews::bad('There is no recording');
        foreach (Daily::recordings($cfg, (string) $i['room']) as $r) Daily::deleteRecording($cfg, (string) $r['id']);
        Db::run('UPDATE collab_interviews SET rec_gone_at = UTC_TIMESTAMP(6) WHERE id = ?', [$i['id']]);
        Applications::log(Applications::row($i['request_id']), 'Interview recording deleted', null, null, Interviews::code($i), false, Ctx::uid() ? '' : 'website');
        return ['ok' => true];
    }

    // -------------------------------------------------------------- the end --
    private static function finish(array $cfg, array $i, ?string $by): array
    {
        if ($i['status'] !== 'live') Interviews::bad('The applicant has not been in the room yet. An interview that does not take place is rescheduled or cancelled by the administrator.', 409);
        self::recordStop($cfg, $i, 'The recording was stopped.');
        $r = Applications::row($i['request_id']);
        // Left open by mistake: it ended when the last person was there.
        $end = $by ? Db::now() : (string) Db::value('SELECT MAX(seen_at) FROM collab_room_people WHERE interview_id = ?', [$i['id']]);
        $done = Db::run("UPDATE collab_interviews SET status = 'completed', ended_at = ?, ended_by = ?, show_state = NULL WHERE id = ? AND status = 'live'", [$end, $by, $i['id']])->rowCount();
        if (!$done) return ['status' => 'completed'];
        Db::run("UPDATE collab_room_people SET state = 'left', hand_at = NULL WHERE interview_id = ? AND state IN ('in', 'waiting')", [$i['id']]);
        if ($i['room']) self::quietly(fn() => Daily::close($cfg, (string) $i['room']));
        $min = max(1, (int) round((strtotime($end . ' UTC') - strtotime($i['started_at'] . ' UTC')) / 60));
        $who = implode(', ', array_column(Db::all("SELECT name FROM collab_room_people WHERE interview_id = ? AND first_in IS NOT NULL AND role <> 'applicant'", [$i['id']]), 'name'));
        $note = "Lasted $min minute" . ($min === 1 ? '' : 's') . ". Interviewers: $who.";
        if ($r['stage'] === 'interview_scheduled') Applications::move($r, 'interview_completed', 'Interview completed', $note, false, [], $by ? '' : 'website', Interviews::code($i));
        Applications::tell($r, 'interview_completed', 'interview completed', 'Thank you for your interview. CRDC will now make its final decision and write to you.');
        $open = Db::all('SELECT v.user_id FROM collab_interviewers v WHERE v.interview_id = ? AND v.removed_at IS NULL AND NOT EXISTS (SELECT 1 FROM collab_assessments a WHERE a.interview_id = v.interview_id AND a.user_id = v.user_id AND a.submitted_at IS NOT NULL)', [$i['id']]);
        foreach ($open as $v) Notify::user($v['user_id'], 'collab.assess', 'Please submit your assessment: ' . Applications::person($r), 'The interview ' . Interviews::code($i) . ' has ended. Your assessment is read only by the administrator.', (Db::value('SELECT role FROM profiles WHERE id = ?', [$v['user_id']]) === 'customer' ? 'customer' : 'admin') . '/interviews.html?id=' . $i['id'], 'collab_interviews', $i['id']);
        foreach (Interviews::admins() as $x) Ctx::asService(fn() => Hooks::notify($x, 'Interview completed: ' . Applications::person($r), $note, 'admin/collab-requests.html#' . $r['id']));
        Notify::approval('collab.interview_completed.admin', 'Interview completed: ' . Applications::person($r), [['Interview', Interviews::code($i)], ['Application', $r['code']], ['Lasted', "$min minutes"], ['Interviewers', $who]], [], 'admin/collab-requests.html#' . $r['id'], 'Read the assessments', 'collab_interviews', $i['id']);
        return ['status' => 'completed'];
    }

    /** Cron: rooms left open, and recordings at the end of their time. */
    public static function sweep(array $cfg): string
    {
        $n = $m = 0;
        foreach (Db::all("SELECT * FROM collab_interviews i WHERE status = 'live' AND NOT EXISTS (SELECT 1 FROM collab_room_people p WHERE p.interview_id = i.id AND p.seen_at > UTC_TIMESTAMP(6) - INTERVAL 45 MINUTE)") as $i) { self::finish($cfg, $i, null); $n++; }
        if (Daily::ready($cfg)) {
            $days = Interviews::settings()['recording_days'];
            foreach (Db::all('SELECT * FROM collab_interviews WHERE rec_used = 1 AND rec_gone_at IS NULL AND ended_at < UTC_TIMESTAMP(6) - INTERVAL ? DAY LIMIT 20', [$days]) as $i) self::quietly(function () use ($cfg, $i, &$m) { self::deleteRecordings($cfg, $i); $m++; });
        }
        return trim(($n ? "ended $n interview(s) left open " : '') . ($m ? "deleted the recordings of $m interview(s)" : ''));
    }
}
