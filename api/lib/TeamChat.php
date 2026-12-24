<?php
// FILE #1069 · API: messages between the administrator, staff, artist collaborators and students (functions/v1/team-chat) · see docs/FILE-MAP.md
declare(strict_types=1);

namespace Crdc;

/**
 * Three kinds of conversation:
 *   direct  one staff member or collaborator with the administrator (every administrator account may read and answer it)
 *   group   a group the administrator makes; its members and the administrators
 *   pair    two students, two artist collaborators, or a student and an artist collaborator. A student asks the artist
 *           first: asked > the artist accepts > the administrator approves > open. Both people are told that the
 *           administrator can read every conversation, may write in it, and can stop it.
 * Other staff cannot open a conversation with each other outside a group. Files are kept in the private "chat" folder
 * (<conversation>/<file>, see Storage.php) and are readable only by the people of that conversation.
 */
final class TeamChat
{
    private const PAGE = 60;

    public static function route(): never
    {
        $me = Ctx::requireUser()['id'];
        $b = Http::json();
        if (($b['action'] ?? '') === 'count') Http::send(['takes_part' => self::takesPart(), 'unread' => self::takesPart() ? self::unread($me) : 0]);
        if (!self::takesPart()) throw new HttpError(403, 'Messages are for CRDC staff, collaborators and students');
        $chat = (string) ($b['chat'] ?? '');
        Http::send(match ((string) ($b['action'] ?? '')) {
            'list' => self::list($me, (string) ($b['box'] ?? '')),
            'find' => self::find($me, $b),
            'write' => self::pair($me, $b),
            'decide' => self::decide($me, $chat, $b),
            'report' => self::report($me, $chat),
            'access' => self::access(),
            'allow' => self::allow($b),
            'open' => self::open($me, $chat, $b),
            'start' => ['chat' => self::direct($me, (string) ($b['person'] ?? ''))],
            'send' => self::send($me, $chat, $b),
            'delete' => self::delete($me, (int) ($b['id'] ?? 0)),
            'changes' => self::changes($me, $chat),
            'group_save' => self::groupSave($me, $chat, $b),
            'group_close' => self::groupClose($chat),
            default => throw new HttpError(400, 'Unknown action'),
        });
    }

    // ------------------------------------------------------------- access --
    private const STUDENT = "p.role = 'customer' AND COALESCE(p.is_active, 1) = 1 AND p.deleted_at IS NULL AND EXISTS (SELECT 1 FROM student_profiles s WHERE s.user_id = p.id AND s.status = 'active')";
    private const ARTIST = "p.role NOT IN ('customer', 'admin') AND p.staff_type = 'collaborator' AND COALESCE(p.is_active, 1) = 1 AND p.deleted_at IS NULL";

    public static function takesPart(): bool
    {
        return Ctx::uid() !== null && Ctx::isActive() && (Ctx::isStaff() || self::type((string) Ctx::uid()) === 'student');
    }

    /** student | artist | null: who can write to other students and artist collaborators. */
    private static function type(string $id): ?string
    {
        if (Db::value('SELECT 1 FROM profiles p WHERE p.id = ? AND ' . self::STUDENT, [$id])) return 'student';
        return Db::value('SELECT 1 FROM profiles p WHERE p.id = ? AND ' . self::ARTIST, [$id]) ? 'artist' : null;
    }

    /** Did the administrator suspend this person's messages? They can still read, and staff can still write to the administrator. */
    private static function off(string $id): bool
    {
        return (bool) Db::value('SELECT 1 FROM team_chat_off WHERE user_id = ?', [$id]);
    }

    /** Administrator: everybody who can write to others, and whether they may. */
    private static function access(): array
    {
        if (!Ctx::isAdmin()) throw new HttpError(403, 'Only the administrator decides who can write messages');
        return ['people' => array_map(fn($p) => ['id' => $p['id'], 'name' => $p['display_name'] ?: ($p['full_name'] ?: $p['email']), 'type' => $p['role'] === 'customer' ? 'student' : ($p['staff_type'] === 'collaborator' ? 'artist' : 'staff'), 'off' => $p['off_at'] !== null],
            Db::all("SELECT p.id, p.full_name, p.email, p.role, p.staff_type, s.display_name, o.off_at FROM profiles p LEFT JOIN student_profiles s ON s.user_id = p.id AND s.status = 'active' AND p.role = 'customer'
                LEFT JOIN team_chat_off o ON o.user_id = p.id WHERE p.role <> 'admin' AND p.deleted_at IS NULL AND COALESCE(p.is_active, 1) = 1 AND (p.role <> 'customer' OR s.user_id IS NOT NULL)
                ORDER BY COALESCE(s.display_name, NULLIF(p.full_name, ''), p.email)"))];
    }

    private static function allow(array $b): array
    {
        $people = array_column(self::access()['people'], null, 'id');
        $p = $people[is_string($b['person'] ?? null) ? $b['person'] : ''] ?? throw new HttpError(404, 'This person was not found');
        if (!is_bool($b['on'] ?? null)) throw new HttpError(400, 'Choose available or suspended');
        $done = $b['on'] ? Db::run('DELETE FROM team_chat_off WHERE user_id = ?', [$p['id']])->rowCount() : Db::run('INSERT IGNORE INTO team_chat_off (user_id) VALUES (?)', [$p['id']])->rowCount();
        if ($done) {
            Activity::log(['action' => $b['on'] ? 'message.on' : 'message.off', 'section' => 'messages', 'entity' => 'profiles', 'entity_id' => $p['id'], 'detail' => ['title' => $p['name']]]);
            self::notice($p['id'], $b['on'] ? 'message.on' : 'message.off', $b['on'] ? 'You can write messages again' : 'Your messages are suspended',
                $b['on'] ? 'The administrator made your messages available again.' : 'The administrator suspended your messages. You can still read them.' . ($p['type'] === 'student' ? '' : ' You can still write to the administrator.'), '');
        }
        return self::access();
    }

    /** The name others see. Students by the name of their student page; an email address is never shown to another member. */
    private static function name(array $p, bool $safe = true): string
    {
        $n = $p['role'] === 'customer' ? (string) Db::value('SELECT display_name FROM student_profiles WHERE user_id = ?', [$p['id']]) : '';
        return $n ?: ((string) $p['full_name'] ?: ($safe ? ($p['role'] === 'admin' ? 'Administrator' : 'Artist collaborator') : (string) $p['email']));
    }

    /** The conversation, if this person may read it. The same answer for "not yours" and "does not exist". */
    private static function chat(string $id, string $me): array
    {
        $c = Db::isUuid($id) ? Db::one('SELECT * FROM team_chats WHERE id = ? AND closed_at IS NULL', [$id]) : null;
        $ok = $c && (Ctx::isAdmin() || $c['person_id'] === $me || ($c['kind'] === 'pair' && in_array($me, [$c['a_id'], $c['b_id']], true))
            || ($c['kind'] === 'group' && Db::value('SELECT 1 FROM team_chat_members WHERE chat_id = ? AND user_id = ? AND member = 1', [$id, $me])));
        if (!$ok) throw new HttpError(404, 'This conversation was not found');
        return $c;
    }

    /** May the caller read or add files in this folder of the "chat" storage? */
    public static function mayUseFiles(string $name, bool $add = false): bool
    {
        $me = Ctx::uid();
        if ($me === null || !self::takesPart()) return false;
        try { $c = self::chat(explode('/', $name)[0], $me); return !$add || self::mayWrite($c, $me); } catch (HttpError) { return false; }
    }

    /** Not while suspended. In a pair: only while it is open, and while the other one still takes part. */
    private static function mayWrite(array $c, string $me): bool
    {
        if ($c['kind'] === 'direct' || (Ctx::isAdmin() && $c['kind'] === 'group')) return true;
        if ($c['kind'] === 'group') return !self::off($me);
        return $c['state'] === 'open' && (Ctx::isAdmin() || (!self::off($c['a_id']) && !self::off($c['b_id']) && self::type($me) !== null && self::type($c['a_id'] === $me ? $c['b_id'] : $c['a_id']) !== null));
    }

    /** Everybody who takes part, administrators included: [id => name]. In a pair only the two (the administrator looks in when needed). */
    private static function people(array $c): array
    {
        if ($c['kind'] === 'pair') return array_column(Db::all('SELECT id, full_name, email, role FROM profiles WHERE id IN (?, ?)', [$c['a_id'], $c['b_id']]), null, 'id');
        $rows = $c['kind'] === 'direct'
            ? Db::all("SELECT id, full_name, email, role FROM profiles WHERE id = ? OR (role = 'admin' AND COALESCE(is_active, 1) = 1)", [$c['person_id']])
            : Db::all("SELECT p.id, p.full_name, p.email, p.role FROM profiles p WHERE (p.role = 'admin' AND COALESCE(p.is_active, 1) = 1)
                       OR p.id IN (SELECT user_id FROM team_chat_members WHERE chat_id = ? AND member = 1)", [$c['id']]);
        return array_column($rows, null, 'id');
    }

    // --------------------------------------------------------------- list --
    private static function mine(string $me): array
    {
        return Ctx::isAdmin()
            ? Db::all("SELECT * FROM team_chats WHERE closed_at IS NULL AND kind <> 'pair'")
            : Db::all("SELECT * FROM team_chats WHERE closed_at IS NULL AND (person_id = ? OR (kind = 'pair' AND ? IN (a_id, b_id)) OR (kind = 'group' AND id IN (SELECT chat_id FROM team_chat_members WHERE user_id = ? AND member = 1)))", [$me, $me, $me]);
    }

    /** Messages from others not seen yet, in every conversation of this person (the number in the menu). */
    public static function unread(string $me): int
    {
        $ids = array_column(self::mine($me), 'id');
        $wait = Ctx::isAdmin() ? self::waiting() : 0;
        if (!$ids) return $wait;
        return $wait + (int) Db::value('SELECT COUNT(*) FROM team_messages m LEFT JOIN team_chat_members r ON r.chat_id = m.chat_id AND r.user_id = ?
            WHERE m.chat_id IN (' . implode(',', array_fill(0, count($ids), '?')) . ') AND m.deleted_at IS NULL AND m.id > COALESCE(r.last_read, 0) AND NOT (m.sender_id <=> ?)', [$me, ...$ids, $me]);
    }

    /** For the administrator: conversations to approve, and reported ones. */
    private static function waiting(): int
    {
        return (int) Db::value("SELECT COUNT(*) FROM team_chats WHERE kind = 'pair' AND (state = 'accepted' OR reported_at IS NOT NULL)");
    }

    /** $box, administrator only: '' their own conversations | 'pairs' those between students and artist collaborators. */
    private static function list(string $me, string $box): array
    {
        if (Ctx::isStaff() && !Ctx::isAdmin()) self::direct($me, $me);   // staff always have their conversation with the administrator
        $out = [];
        $pairs = $box === 'pairs' && Ctx::isAdmin();
        $rows = $pairs ? Db::all("SELECT c.* FROM team_chats c WHERE c.kind = 'pair' ORDER BY (c.state = 'accepted' OR c.reported_at IS NOT NULL) DESC, COALESCE((SELECT MAX(m.id) FROM team_messages m WHERE m.chat_id = c.id), 0) DESC LIMIT 300") : self::mine($me);
        foreach ($rows as $c) {
            $last = Db::one('SELECT id, sender_id, sender_name, body, files, revision_id, created_at, deleted_at FROM team_messages WHERE chat_id = ? ORDER BY id DESC LIMIT 1', [$c['id']]);
            $unread = (int) Db::value('SELECT COUNT(*) FROM team_messages WHERE chat_id = ? AND deleted_at IS NULL AND NOT (sender_id <=> ?) AND id > COALESCE((SELECT last_read FROM team_chat_members WHERE chat_id = ? AND user_id = ?), 0)', [$c['id'], $me, $c['id'], $me]);
            $out[] = self::head($c, $me) + ['unread' => $unread, 'last' => $last ? [
                'text' => $last['deleted_at'] ? 'Message taken back' : ($last['body'] !== null && $last['body'] !== '' ? mb_substr($last['body'], 0, 120) : ($last['revision_id'] ? 'A change' : 'A file')),
                'by' => $last['sender_id'] === $me ? 'You' : (string) $last['sender_name'], 'at' => Db::isoOut((string) $last['created_at'])] : null];
        }
        $first = fn($c) => (int) ($pairs && ($c['state'] === 'accepted' || !empty($c['reported'])));
        usort($out, fn($a, $b) => $first($b) <=> $first($a) ?: strcmp($b['last']['at'] ?? '', $a['last']['at'] ?? '') ?: strcasecmp($a['name'], $b['name']));
        $team = !Ctx::isAdmin() ? [] : array_map(fn($p) => ['id' => $p['id'], 'name' => $p['full_name'] ?: $p['email'], 'type' => $p['staff_type'] === 'collaborator' ? 'Collaborator' : ($p['designation'] ?: 'Employee'), 'held' => !(int) ($p['is_active'] ?? 1)],
            Db::all("SELECT id, full_name, email, staff_type, designation, is_active FROM profiles WHERE role NOT IN ('customer', 'admin') ORDER BY full_name"));
        return ['me' => $me, 'chats' => $out, 'team' => $team, 'type' => self::type($me), 'off' => self::off($me), 'waiting' => Ctx::isAdmin() ? self::waiting() : 0];
    }

    private static function head(array $c, string $me): array
    {
        $people = self::people($c);
        if ($c['kind'] === 'pair') return self::headPair($c, $people, $me);
        $names = fn($l) => array_values(array_map(fn($p) => ['id' => $p['id'], 'name' => $p['full_name'] ?: $p['email'], 'admin' => $p['role'] === 'admin'], $l));
        $name = $c['kind'] === 'group' ? (string) $c['name'] : ($c['person_id'] === $me ? 'Administrator' : ($people[$c['person_id']]['full_name'] ?: $people[$c['person_id']]['email']));
        return ['id' => $c['id'], 'kind' => $c['kind'], 'name' => $name, 'person_id' => $c['person_id'], 'people' => $names($people), 'write' => self::mayWrite($c, $me)];
    }

    private static function headPair(array $c, array $people, string $me): array
    {
        $in = in_array($me, [$c['a_id'], $c['b_id']], true);
        $who = [];
        foreach ([$c['a_id'], $c['b_id']] as $id) {
            $p = $people[$id];
            $s = $p['role'] === 'customer' ? Db::one('SELECT slug, birth_date FROM student_profiles WHERE user_id = ?', [$id]) : null;
            $who[] = ['id' => $id, 'name' => self::name($p), 'type' => $s ? 'student' : 'artist', 'admin' => false, 'slug' => $s['slug'] ?? null]
                + (Ctx::isAdmin() && $s ? ['minor' => (string) $s['birth_date'] > (new \DateTimeImmutable('-18 years'))->format('Y-m-d')] : []);
        }
        $others = $in ? array_values(array_filter($who, fn($p) => $p['id'] !== $me)) : $who;
        return ['id' => $c['id'], 'kind' => 'pair', 'name' => implode(' and ', array_column($others, 'name')), 'person_id' => null, 'people' => $who, 'state' => $c['state'], 'state_at' => Db::isoOut($c['state_at']),
            'asked_by_me' => $c['a_id'] === $me, 'write' => self::mayWrite($c, $me), 'answer' => $c['state'] === 'asked' && $c['b_id'] === $me, 'reported' => Ctx::isAdmin() && $c['reported_at'] !== null];
    }

    // -------------------------------------- students and artist collaborators --
    /** The people this person can write to. A student finds students and artists, an artist finds artists. */
    private static function find(string $me, array $b): array
    {
        $type = self::type($me);
        if ($type === null || self::off($me)) return ['students' => [], 'artists' => []];
        $q = is_scalar($b['q'] ?? '') ? mb_substr(trim((string) ($b['q'] ?? '')), 0, 80) : '';
        $like = '%' . addcslashes($q, '%_\\') . '%';
        $have = [];
        foreach (Db::all("SELECT id, a_id, b_id, state FROM team_chats WHERE kind = 'pair' AND ? IN (a_id, b_id)", [$me]) as $c) $have[$c['a_id'] === $me ? $c['b_id'] : $c['a_id']] = ['chat' => $c['id'], 'state' => $c['state']];
        $out = fn(array $l) => array_map(fn($p) => $p + ($have[$p['id']] ?? []), $l);
        $students = $type !== 'student' ? [] : Db::all('SELECT p.id, s.display_name AS name, s.slug, s.disciplines FROM profiles p JOIN student_profiles s ON s.user_id = p.id
            WHERE ' . self::STUDENT . ' AND p.id NOT IN (SELECT user_id FROM team_chat_off) AND p.id <> ? AND s.display_name LIKE ? ORDER BY s.display_name LIMIT 40', [$me, $like]);
        foreach ($students as &$s) { $s['about'] = implode(', ', array_slice(json_decode((string) $s['disciplines'], true) ?: [], 0, 3)); unset($s['disciplines']); }
        unset($s);
        $artists = Db::all("SELECT p.id, p.full_name AS name, p.designation AS about FROM profiles p WHERE " . self::ARTIST . " AND p.id NOT IN (SELECT user_id FROM team_chat_off) AND p.id <> ? AND COALESCE(p.full_name, '') <> '' AND p.full_name LIKE ? ORDER BY p.full_name LIMIT 40", [$me, $like]);
        return ['students' => $out($students), 'artists' => $out($artists)];
    }

    /** Start a conversation with a student or an artist collaborator; a student's first words to an artist are a request. */
    private static function pair(string $me, array $b): array
    {
        $to = is_string($b['person'] ?? null) && Db::isUuid($b['person']) ? $b['person'] : '';
        $mine = self::type($me);
        $theirs = $to !== '' && $to !== $me ? self::type($to) : null;
        if ($mine === null || $theirs === null || ($mine === 'artist' && $theirs === 'student')) throw new HttpError(404, 'You cannot write to this person');
        if (self::off($me)) throw new HttpError(403, 'The administrator suspended your messages');
        if (self::off($to)) throw new HttpError(403, 'This person cannot get messages now');
        $ask = $mine !== $theirs;
        $key = strcmp($me, $to) < 0 ? "$me:$to" : "$to:$me";
        $text = trim(is_scalar($b['text'] ?? '') ? (string) ($b['text'] ?? '') : '');
        if ($ask && ($text === '' || mb_strlen($text) > 1000)) throw new HttpError(400, 'Write a few words about yourself and why you want to write, up to 1,000 characters');
        $id = Db::tx(function () use ($me, $to, $ask, $key, $text): string {
            Db::one('SELECT id FROM profiles WHERE id = ? FOR UPDATE', [$me]);   // one start at a time for each person
            $c = Db::one('SELECT * FROM team_chats WHERE pair_key = ? FOR UPDATE', [$key]);
            if ($c && (!$ask || in_array($c['state'], ['open', 'asked', 'accepted'], true))) return $c['id'];
            if ($c && $c['state'] !== 'declined') throw new HttpError(403, 'The administrator closed this conversation');
            if ($c && (string) $c['state_at'] > gmdate('Y-m-d H:i:s', time() - 7 * 86400)) throw new HttpError(429, 'You can ask again a week after the answer');
            if ((int) Db::value("SELECT COUNT(*) FROM team_chats WHERE kind = 'pair' AND a_id = ? AND " . ($ask ? "state IN ('asked', 'accepted')" : 'created_at > UTC_TIMESTAMP(6) - INTERVAL 1 DAY'), [$me]) >= ($ask ? 5 : 30)) {
                throw new HttpError(429, $ask ? 'Five requests are waiting already. Please wait for an answer.' : 'You started many conversations today. Please try again tomorrow.');
            }
            $id = $c['id'] ?? Db::uuid();
            if ($c) Db::run("UPDATE team_chats SET state = 'asked', state_at = UTC_TIMESTAMP(6) WHERE id = ?", [$id]);
            else Db::run("INSERT INTO team_chats (id, kind, created_by, a_id, b_id, pair_key, state, state_at) VALUES (?, 'pair', ?, ?, ?, ?, ?, UTC_TIMESTAMP(6))", [$id, $me, $me, $to, $key, $ask ? 'asked' : 'open']);
            if ($ask) Db::run("INSERT INTO team_messages (chat_id, sender_id, sender_name, body, files) VALUES (?, ?, ?, ?, '[]')", [$id, $me, self::nameOf($me), $text]);
            return $id;
        });
        $c = self::chat($id, $me);
        if ($c['state'] === 'asked' && $c['a_id'] === $me && $text !== '') {
            self::notice($to, 'message.request', self::nameOf($me) . ' would like to write to you', "$text\n\nLook at the student's work and answer the request. If you accept, the administrator approves it before you two can write.", $id);
        }
        return ['chat' => $id];
    }

    private static function nameOf(string $id): string
    {
        $p = Db::one('SELECT id, full_name, email, role FROM profiles WHERE id = ?', [$id]);
        return $p ? self::name($p) : '';
    }

    /** The artist answers a request; the administrator approves, refuses, stops or opens a conversation, or settles a report. */
    private static function decide(string $me, string $id, array $b): array
    {
        $to = is_string($b['to'] ?? null) ? $b['to'] : '';
        [$was, $c] = Db::tx(function () use ($me, $id, $to): array {
            $c = self::chat($id, $me);
            if ($c['kind'] !== 'pair') throw new HttpError(400, 'This is not such a conversation');
            $c = Db::one('SELECT * FROM team_chats WHERE id = ? FOR UPDATE', [$id]);
            if ($to === 'settled' && Ctx::isAdmin()) { Db::run('UPDATE team_chats SET reported_at = NULL WHERE id = ?', [$id]); return [$c['state'], ['state' => $c['state']] + $c]; }
            if (!Ctx::isAdmin() && self::off($me)) throw new HttpError(403, 'The administrator suspended your messages');
            $steps = Ctx::isAdmin() ? ['open' => ['accepted', 'stopped', 'refused'], 'refused' => ['asked', 'accepted'], 'stopped' => ['open']] : ($c['b_id'] === $me ? ['accepted' => ['asked'], 'declined' => ['asked']] : []);
            if (!isset($steps[$to])) throw new HttpError(403, Ctx::isAdmin() ? 'Unknown step' : 'You cannot decide this');
            if (!in_array($c['state'], $steps[$to], true)) throw new HttpError(409, 'This was already changed. Please open it again.');
            Db::run('UPDATE team_chats SET state = ?, state_at = UTC_TIMESTAMP(6)' . (Ctx::isAdmin() ? ', reported_at = NULL' : '') . ' WHERE id = ?', [$to, $id]);
            return [$c['state'], ['state' => $to] + $c];
        });
        [$a, $z] = [self::nameOf($c['a_id']), self::nameOf($c['b_id'])];
        Activity::log(['action' => 'message.' . $to, 'section' => 'messages', 'entity' => 'team_chats', 'entity_id' => $id, 'detail' => ['title' => "$a and $z"], 'old' => ['state' => $was], 'new' => ['state' => $c['state']]]);
        if ($to === 'accepted') {
            self::notice($c['a_id'], 'message.accepted', "$z accepted your request", 'The administrator approves it next. You are told when you can write.', $id);
            foreach (self::admins() as $u) self::notice($u, 'message.approve', "Approve a conversation: $a and $z", "$a (student) asked to write to $z (artist collaborator), and $z accepted. They can write to each other after you approve.", $id);
        } elseif ($to === 'declined') {
            self::notice($c['a_id'], 'message.declined', "$z cannot take your request now", 'You can ask again after a week, or write to another artist collaborator.', $id);
        } elseif ($to !== 'settled') {
            [$t, $s] = ['open' => [$was === 'accepted' ? 'You can write to each other now' : 'Your conversation is open again', 'The administrator approved your conversation with %s.'], 'refused' => ['Your conversation was not approved', 'The administrator did not approve a conversation with %s.'],
                'stopped' => ['A conversation was stopped', 'The administrator stopped your conversation with %s. You can still read it, but nobody can write in it.']][$to];
            foreach ([[$c['a_id'], $z], [$c['b_id'], $a]] as [$u, $with]) self::notice($u, 'message.' . $to, $t, sprintf($s, $with), $id);
        }
        return self::open($me, $id, ['away' => true]);
    }

    /** One of the two asks the administrator to look at the conversation. */
    private static function report(string $me, string $id): array
    {
        $c = self::chat($id, $me);
        if ($c['kind'] !== 'pair' || Ctx::isAdmin()) throw new HttpError(400, 'This is not such a conversation');
        if (Db::run('UPDATE team_chats SET reported_at = UTC_TIMESTAMP(6) WHERE id = ? AND reported_at IS NULL', [$id])->rowCount()) {
            $other = self::nameOf($c['a_id'] === $me ? $c['b_id'] : $c['a_id']);
            Activity::log(['action' => 'message.report', 'section' => 'messages', 'entity' => 'team_chats', 'entity_id' => $id, 'detail' => ['title' => self::nameOf($me) . ' about ' . $other]]);
            foreach (self::admins() as $u) self::notice($u, 'message.report', self::nameOf($me) . ' asks you to look at a conversation', "It is the conversation with $other. You can read it, stop it, or mark it as settled.", $id);
        }
        return ['ok' => true];
    }

    private static function admins(): array
    {
        return array_column(Db::all("SELECT id FROM profiles WHERE role = 'admin' AND COALESCE(is_active, 1) = 1 AND deleted_at IS NULL"), 'id');
    }

    /** A notice in the account and an email, with a link to the conversation in that person's own area. */
    private static function notice(string $to, string $event, string $title, string $body, string $chat): void
    {
        $area = Db::value('SELECT role FROM profiles WHERE id = ?', [$to]) === 'customer' ? 'customer' : 'admin';
        Ctx::asService(fn() => Notify::user($to, $event, $title, $body, "$area/messages.html" . ($chat !== '' ? "#$chat" : ''), 'team_chats', $chat !== '' ? $chat : null));
    }

    /** The newest published works of the student who asks, for the artist and the administrator. */
    private static function works(string $student): array
    {
        return Db::all("SELECT slug, title, cover FROM student_posts WHERE student_id = ? AND status = 'published' ORDER BY published_at DESC LIMIT 6", [$student]);
    }

    /** The conversation of a staff member with the administrator; made the first time. */
    private static function direct(string $me, string $person): string
    {
        if (!Ctx::isAdmin()) $person = $me;
        elseif (!Db::isUuid($person) || !Db::value("SELECT 1 FROM profiles WHERE id = ? AND role NOT IN ('customer', 'admin')", [$person])) throw new HttpError(404, 'Choose someone from the staff directory');
        Db::run("INSERT IGNORE INTO team_chats (id, kind, person_id, created_by) VALUES (?, 'direct', ?, ?)", [Db::uuid(), $person, $me]);
        return (string) Db::value('SELECT id FROM team_chats WHERE person_id = ?', [$person]);
    }

    /**
     * A staff member submitted a change: it also stands in their conversation with the administrator, with the change attached,
     * and counts as an unread message there. Review::submit() sends the email and the notice, so none are sent here.
     * Never throws: a message must not undo the submission.
     */
    public static function submitted(array $rev): void
    {
        try {
            $me = (string) Ctx::uid();
            if (Ctx::isAdmin() || !Ctx::isStaff()) return;
            $chat = self::direct($me, $me);
            $what = ['create' => 'something new', 'delete' => 'a request to delete this item', 'import' => 'the starter content'][$rev['op']] ?? 'changes';
            $note = trim((string) ($rev['author_comment'] ?? ''));
            $text = 'I submitted ' . $what . ' for your approval: ' . ($rev['title'] ?? 'a change') . ($note !== '' ? "\n\n" . mb_substr($note, 0, 2000) : '');
            Db::run('INSERT INTO team_messages (chat_id, sender_id, sender_name, body, files, revision_id) VALUES (?, ?, ?, ?, ?, ?)', [$chat, $me, self::nameOf($me), $text, '[]', $rev['id']]);
        } catch (\Throwable $e) {
            error_log('[crdc] submission message: ' . $e->getMessage());
        }
    }

    // ----------------------------------------------------------- messages --
    /** The newest messages, the ones after {after}, or the ones before {before}. Opening marks them as seen. */
    private static function open(string $me, string $id, array $b): array
    {
        $c = self::chat($id, $me);
        $after = (int) ($b['after'] ?? 0);
        $before = (int) ($b['before'] ?? 0);
        $rows = $after ? Db::all('SELECT * FROM team_messages WHERE chat_id = ? AND id > ? ORDER BY id LIMIT 200', [$id, $after])
            : array_reverse(Db::all('SELECT * FROM team_messages WHERE chat_id = ?' . ($before ? ' AND id < ' . $before : '') . ' ORDER BY id DESC LIMIT ' . self::PAGE, [$id]));
        if (!$before) {
            // Reading up to the newest message this answer carries; a conversation in a hidden tab is not being read.
            $upTo = $rows ? (int) end($rows)['id'] : $after;
            if (empty($b['away'])) Db::run('INSERT INTO team_chat_members (chat_id, user_id, member, last_read, seen_at) VALUES (?, ?, 0, ?, UTC_TIMESTAMP(6))
                ON DUPLICATE KEY UPDATE last_read = GREATEST(last_read, VALUES(last_read)), seen_at = VALUES(seen_at)', [$id, $me, $upTo]);
        }
        return self::head($c, $me) + ($c['kind'] === 'pair' && in_array($c['state'], ['asked', 'accepted'], true) && $c['a_id'] !== $me ? ['works' => self::works($c['a_id'])] : []) + [
            'messages' => array_map(fn($m) => self::out($m, $me), $rows), 'older' => !$after && count($rows) === self::PAGE,
            'seen' => (int) ($c['kind'] === 'pair' ? Db::value('SELECT MAX(last_read) FROM team_chat_members WHERE chat_id = ? AND user_id <> ? AND user_id IN (?, ?)', [$id, $me, $c['a_id'], $c['b_id']])
                : Db::value('SELECT MAX(last_read) FROM team_chat_members WHERE chat_id = ? AND user_id <> ?', [$id, $me])),
            'gone' => array_map('intval', array_column(Db::all('SELECT id FROM team_messages WHERE chat_id = ? AND deleted_at > UTC_TIMESTAMP(6) - INTERVAL 1 DAY', [$id]), 'id')),
        ];
    }

    private static function out(array $m, string $me): array
    {
        $about = $m['revision_id'] ? Db::one('SELECT id, title, status, op FROM content_revisions WHERE id = ?', [$m['revision_id']]) : null;
        $re = $m['reply_to'] ? Db::one('SELECT id, sender_name, body, deleted_at FROM team_messages WHERE id = ? AND chat_id = ?', [$m['reply_to'], $m['chat_id']]) : null;
        $files = [];
        foreach (json_decode((string) $m['files'], true) ?: [] as $f) {
            $link = Storage::grant('chat', (string) $f['path'], 86400);
            $files[] = ['name' => $f['name'], 'size' => $f['size'], 'type' => explode(';', Storage::mime((string) $f['path']))[0], 'url' => $link];
        }
        return ['id' => (int) $m['id'], 'mine' => $m['sender_id'] === $me, 'by' => (string) $m['sender_name'], 'at' => Db::isoOut((string) $m['created_at']), 'deleted' => $m['deleted_at'] !== null,
            'text' => (string) $m['body'], 'files' => $files, 'about' => $about, 'reply' => $re ? ['id' => (int) $re['id'], 'by' => $re['sender_name'], 'text' => $re['deleted_at'] ? 'Message taken back' : (mb_substr((string) $re['body'], 0, 140) ?: 'A file')] : null];
    }

    private static function send(string $me, string $id, array $b): array
    {
        $c = self::chat($id, $me);
        if (!self::mayWrite($c, $me)) throw new HttpError(403, self::off($me) ? 'The administrator suspended your messages' : ($c['state'] === 'open' ? 'This person cannot get messages now' : 'You cannot write in this conversation now'));
        $text = trim((string) (is_scalar($b['text'] ?? '') ? $b['text'] ?? '' : ''));
        if (mb_strlen($text) > 5000) throw new HttpError(400, 'A message can have up to 5,000 characters');
        $files = [];
        foreach (is_array($b['files'] ?? null) ? array_slice($b['files'], 0, 11) : [] as $f) {
            $path = is_array($f) ? (string) ($f['path'] ?? '') : '';
            // Only a file that was really added to this conversation.
            if (!str_starts_with($path, $id . '/') || Storage::grant('chat', $path, 60) === null) throw new HttpError(400, 'A file did not arrive. Please add it again.');
            $files[] = ['path' => $path, 'name' => mb_substr(trim((string) ($f['name'] ?? '')) ?: basename($path), 0, 200), 'size' => (int) filesize(Storage::localPath('chat', $path))];
        }
        if (count($files) > 10) throw new HttpError(400, 'Add up to 10 files to one message');
        $rev = $c['kind'] === 'pair' ? '' : (string) ($b['about'] ?? '');   // submissions are between staff and the administrator
        if ($rev !== '') {
            $r = Db::isUuid($rev) ? Db::one('SELECT author_id, status FROM content_revisions WHERE id = ?', [$rev]) : null;
            if (!$r || (!Ctx::isAdmin() && $r['author_id'] !== $me)) throw new HttpError(404, 'That change was not found');
        }
        if ($text === '' && !$files && $rev === '') throw new HttpError(400, 'Write something first');
        if ((int) Db::value('SELECT COUNT(*) FROM team_messages WHERE sender_id = ? AND created_at > UTC_TIMESTAMP(6) - INTERVAL 1 MINUTE', [$me]) >= 30) throw new HttpError(429, 'Too many messages at once. Please wait a moment.');
        $reply = (int) ($b['reply_to'] ?? 0);
        if ($reply && !Db::value('SELECT 1 FROM team_messages WHERE id = ? AND chat_id = ?', [$reply, $id])) $reply = 0;
        $name = $c['kind'] === 'pair' ? self::nameOf($me) . (Ctx::isAdmin() ? ' (administrator)' : '') : (string) (Db::value('SELECT COALESCE(NULLIF(full_name, \'\'), email) FROM profiles WHERE id = ?', [$me]) ?? '');
        $prev = (int) Db::value('SELECT MAX(id) FROM team_messages WHERE chat_id = ? AND NOT (sender_id <=> ?)', [$id, $me]);
        Db::run('INSERT INTO team_messages (chat_id, sender_id, sender_name, body, files, revision_id, reply_to) VALUES (?, ?, ?, ?, ?, ?, ?)',
            [$id, $me, $name, $text !== '' ? $text : null, json_encode($files, JSON_UNESCAPED_UNICODE | JSON_UNESCAPED_SLASHES), $rev ?: null, $reply ?: null]);
        $mid = (int) Db::pdo()->lastInsertId();
        self::tell($c, $me, $name, $text, $files, $mid);
        return ['message' => self::out(Db::one('SELECT * FROM team_messages WHERE id = ?', [$mid]), $me)];
    }

    /**
     * Tell the others: a notice in the account and an email, once until they have read the conversation,
     * and not at all to someone who has it open right now.
     */
    private static function tell(array $c, string $me, string $from, string $text, array $files, int $mid): void
    {
        $where = $c['kind'] === 'group' ? ' in “' . $c['name'] . '”' : '';
        $say = $text !== '' ? mb_substr($text, 0, 600) : ($files ? 'Sent ' . (count($files) === 1 ? 'a file: ' . $files[0]['name'] : count($files) . ' files') : 'Sent a change to look at');
        $marks = array_column(Db::all('SELECT user_id, last_read, seen_at > UTC_TIMESTAMP(6) - INTERVAL 25 SECOND AS here FROM team_chat_members WHERE chat_id = ?', [$c['id']]), null, 'user_id');
        foreach (self::people($c) as $uid => $p) {
            if ($uid === $me) continue;
            $r = $marks[$uid] ?? null;
            if ($r && (int) $r['here']) continue;
            // Something is already waiting for them here: they have been told.
            if (Db::value('SELECT 1 FROM team_messages WHERE chat_id = ? AND id < ? AND id > ? AND deleted_at IS NULL AND NOT (sender_id <=> ?) LIMIT 1', [$c['id'], $mid, (int) ($r['last_read'] ?? 0), $uid])) continue;
            self::notice($uid, 'team.message', "Message from $from$where", $say, $c['id']);
        }
    }

    /** Take back a message of one's own, or as the administrator any message between students and artists: its words go, and its files are deleted. */
    private static function delete(string $me, int $id): array
    {
        $m = Db::one('SELECT * FROM team_messages WHERE id = ?', [$id]);
        if (!$m || $m['deleted_at'] !== null) throw new HttpError(404, 'That message was not found');
        $c = self::chat($m['chat_id'], $me);
        if ($m['sender_id'] !== $me && !($c['kind'] === 'pair' && Ctx::isAdmin())) throw new HttpError(404, 'That message was not found');
        if ($m['sender_id'] !== $me) Activity::log(['action' => 'message.removed', 'section' => 'messages', 'entity' => 'team_chats', 'entity_id' => $c['id'], 'detail' => ['title' => 'A message from ' . $m['sender_name']]]);
        Db::run("UPDATE team_messages SET body = NULL, files = '[]', revision_id = NULL, deleted_at = UTC_TIMESTAMP(6) WHERE id = ?", [$id]);
        foreach (json_decode((string) $m['files'], true) ?: [] as $f) @unlink(Storage::localPath('chat', (string) $f['path']));
        return ['ok' => true];
    }

    /** Submissions that can be attached: one's own, or for the administrator those of the people in this conversation. */
    private static function changes(string $me, string $id): array
    {
        $c = self::chat($id, $me);
        if ($c['kind'] === 'pair') return ['changes' => []];
        $who = Ctx::isAdmin() ? array_values(array_diff(array_keys(self::people($c)), [$me])) : [$me];
        if (!$who) return ['changes' => []];
        $rows = Db::all('SELECT r.id, r.title, r.op, r.status, r.updated_at, p.full_name AS author FROM content_revisions r LEFT JOIN profiles p ON p.id = r.author_id
            WHERE r.author_id IN (' . implode(',', array_fill(0, count($who), '?')) . ") AND r.status <> 'discarded'" . (Ctx::isAdmin() ? " AND r.status <> 'draft'" : '') . ' ORDER BY r.updated_at DESC LIMIT 40', $who);
        return ['changes' => array_map(fn($r) => ['updated_at' => Db::isoOut((string) $r['updated_at'])] + $r, $rows)];
    }

    // ------------------------------------------------------------- groups --
    private static function groupSave(string $me, string $id, array $b): array
    {
        if (!Ctx::isAdmin()) throw new HttpError(403, 'Only the administrator makes and changes groups');
        $name = mb_substr(trim((string) ($b['name'] ?? '')), 0, 120);
        if ($name === '') throw new HttpError(400, 'Give the group a name');
        $want = array_values(array_unique(array_filter((array) ($b['members'] ?? []), fn($x) => is_string($x) && Db::isUuid($x))));
        $ok = $want ? array_column(Db::all('SELECT id FROM profiles WHERE role NOT IN (\'customer\', \'admin\') AND id IN (' . implode(',', array_fill(0, count($want), '?')) . ')', $want), 'id') : [];
        if (!$ok) throw new HttpError(400, 'Choose at least one person');
        return Db::tx(function () use ($me, $id, $name, $ok) {
            if ($id === '') {
                $id = Db::uuid();
                Db::run("INSERT INTO team_chats (id, kind, name, created_by, group_no) SELECT ?, 'group', ?, ?, COALESCE(MAX(group_no), 0) + 1 FROM team_chats", [$id, $name, $me]);   // CRDC-GRP-001, also used by job orders
            } else {
                if (self::chat($id, $me)['kind'] !== 'group') throw new HttpError(400, 'This is not a group');
                Db::run('UPDATE team_chats SET name = ? WHERE id = ?', [$name, $id]);
            }
            Db::run('UPDATE team_chat_members SET member = 0 WHERE chat_id = ?', [$id]);
            // Someone added later starts with what is said from now on as "new", not the whole history.
            $newest = (int) Db::value('SELECT MAX(id) FROM team_messages WHERE chat_id = ?', [$id]);
            foreach ($ok as $u) Db::run('INSERT INTO team_chat_members (chat_id, user_id, member, last_read) VALUES (?, ?, 1, ?) ON DUPLICATE KEY UPDATE member = 1', [$id, $u, $newest]);
            Activity::queue(['action' => 'message.group', 'section' => 'messages', 'entity' => 'team_chats', 'entity_id' => $id, 'detail' => ['title' => $name, 'people' => count($ok)]]);
            return ['chat' => $id];
        });
    }

    private static function groupClose(string $id): array
    {
        if (!Ctx::isAdmin()) throw new HttpError(403, 'Only the administrator ends a group');
        $c = Db::isUuid($id) ? Db::one("SELECT * FROM team_chats WHERE id = ? AND kind = 'group'", [$id]) : null;
        if (!$c) throw new HttpError(404, 'That group was not found');
        Db::run('UPDATE team_chats SET closed_at = UTC_TIMESTAMP(6) WHERE id = ?', [$id]);
        Activity::log(['action' => 'message.group_closed', 'section' => 'messages', 'entity' => 'team_chats', 'entity_id' => $id, 'detail' => ['title' => $c['name']]]);
        return ['ok' => true];
    }
}
