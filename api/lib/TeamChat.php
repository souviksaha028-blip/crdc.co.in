<?php
// FILE #1069 · API: messages between the administrator, staff and artist collaborators (functions/v1/team-chat) · see docs/FILE-MAP.md
declare(strict_types=1);

namespace Crdc;

/**
 * Two kinds of conversation:
 *   direct  one staff member or collaborator with the administrator (every administrator account may read and answer it)
 *   group   a group the administrator makes; its members and the administrators
 * Staff cannot open a conversation with each other outside a group. Files are kept in the private "chat" folder
 * (<conversation>/<file>, see Storage.php) and are readable only by the people of that conversation.
 */
final class TeamChat
{
    private const PAGE = 60;

    public static function route(): never
    {
        $me = Ctx::requireUser()['id'];
        if (!Ctx::isStaff()) throw new HttpError(403, 'Messages are for CRDC staff and collaborators');
        $b = Http::json();
        $chat = (string) ($b['chat'] ?? '');
        Http::send(match ((string) ($b['action'] ?? '')) {
            'list' => self::list($me),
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
    /** The conversation, if this person may read it. The same answer for "not yours" and "does not exist". */
    private static function chat(string $id, string $me): array
    {
        $c = Db::isUuid($id) ? Db::one('SELECT * FROM team_chats WHERE id = ? AND closed_at IS NULL', [$id]) : null;
        $ok = $c && (Ctx::isAdmin() || $c['person_id'] === $me
            || ($c['kind'] === 'group' && Db::value('SELECT 1 FROM team_chat_members WHERE chat_id = ? AND user_id = ? AND member = 1', [$id, $me])));
        if (!$ok) throw new HttpError(404, 'This conversation was not found');
        return $c;
    }

    /** May the caller read or add files in this folder of the "chat" storage? */
    public static function mayUseFiles(string $name): bool
    {
        $me = Ctx::uid();
        if ($me === null || !Ctx::isStaff()) return false;
        try { self::chat(explode('/', $name)[0], $me); return true; } catch (HttpError) { return false; }
    }

    /** Everybody who takes part, administrators included: [id => name]. */
    private static function people(array $c): array
    {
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
            ? Db::all('SELECT * FROM team_chats WHERE closed_at IS NULL')
            : Db::all("SELECT * FROM team_chats WHERE closed_at IS NULL AND (person_id = ? OR (kind = 'group' AND id IN (SELECT chat_id FROM team_chat_members WHERE user_id = ? AND member = 1)))", [$me, $me]);
    }

    /** Messages from others not seen yet, in every conversation of this person (the number in the menu). */
    public static function unread(string $me): int
    {
        $ids = array_column(self::mine($me), 'id');
        if (!$ids) return 0;
        return (int) Db::value('SELECT COUNT(*) FROM team_messages m LEFT JOIN team_chat_members r ON r.chat_id = m.chat_id AND r.user_id = ?
            WHERE m.chat_id IN (' . implode(',', array_fill(0, count($ids), '?')) . ') AND m.deleted_at IS NULL AND m.id > COALESCE(r.last_read, 0) AND NOT (m.sender_id <=> ?)', [$me, ...$ids, $me]);
    }

    private static function list(string $me): array
    {
        if (!Ctx::isAdmin()) self::direct($me, $me);   // staff always have their conversation with the administrator
        $out = [];
        foreach (self::mine($me) as $c) {
            $last = Db::one('SELECT id, sender_id, sender_name, body, files, revision_id, created_at, deleted_at FROM team_messages WHERE chat_id = ? ORDER BY id DESC LIMIT 1', [$c['id']]);
            $unread = (int) Db::value('SELECT COUNT(*) FROM team_messages WHERE chat_id = ? AND deleted_at IS NULL AND NOT (sender_id <=> ?) AND id > COALESCE((SELECT last_read FROM team_chat_members WHERE chat_id = ? AND user_id = ?), 0)', [$c['id'], $me, $c['id'], $me]);
            $out[] = self::head($c, $me) + ['unread' => $unread, 'last' => $last ? [
                'text' => $last['deleted_at'] ? 'Message taken back' : ($last['body'] !== null && $last['body'] !== '' ? mb_substr($last['body'], 0, 120) : ($last['revision_id'] ? 'A change' : 'A file')),
                'by' => $last['sender_id'] === $me ? 'You' : (string) $last['sender_name'], 'at' => Db::isoOut((string) $last['created_at'])] : null];
        }
        usort($out, fn($a, $b) => strcmp($b['last']['at'] ?? '', $a['last']['at'] ?? '') ?: strcasecmp($a['name'], $b['name']));
        $team = !Ctx::isAdmin() ? [] : array_map(fn($p) => ['id' => $p['id'], 'name' => $p['full_name'] ?: $p['email'], 'type' => $p['staff_type'] === 'collaborator' ? 'Collaborator' : ($p['designation'] ?: 'Employee'), 'held' => !(int) ($p['is_active'] ?? 1)],
            Db::all("SELECT id, full_name, email, staff_type, designation, is_active FROM profiles WHERE role NOT IN ('customer', 'admin') ORDER BY full_name"));
        return ['me' => $me, 'chats' => $out, 'team' => $team];
    }

    private static function head(array $c, string $me): array
    {
        $people = self::people($c);
        $names = fn($l) => array_values(array_map(fn($p) => ['id' => $p['id'], 'name' => $p['full_name'] ?: $p['email'], 'admin' => $p['role'] === 'admin'], $l));
        $name = $c['kind'] === 'group' ? (string) $c['name'] : ($c['person_id'] === $me ? 'Administrator' : ($people[$c['person_id']]['full_name'] ?: $people[$c['person_id']]['email']));
        return ['id' => $c['id'], 'kind' => $c['kind'], 'name' => $name, 'person_id' => $c['person_id'], 'people' => $names($people)];
    }

    /** The conversation of a staff member with the administrator; made the first time. */
    private static function direct(string $me, string $person): string
    {
        if (!Ctx::isAdmin()) $person = $me;
        elseif (!Db::isUuid($person) || !Db::value("SELECT 1 FROM profiles WHERE id = ? AND role NOT IN ('customer', 'admin')", [$person])) throw new HttpError(404, 'Choose someone from the staff directory');
        Db::run("INSERT IGNORE INTO team_chats (id, kind, person_id, created_by) VALUES (?, 'direct', ?, ?)", [Db::uuid(), $person, $me]);
        return (string) Db::value('SELECT id FROM team_chats WHERE person_id = ?', [$person]);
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
        return self::head($c, $me) + [
            'messages' => array_map(fn($m) => self::out($m, $me), $rows), 'older' => !$after && count($rows) === self::PAGE,
            'seen' => (int) Db::value('SELECT MAX(last_read) FROM team_chat_members WHERE chat_id = ? AND user_id <> ?', [$id, $me]),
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
        $rev = (string) ($b['about'] ?? '');
        if ($rev !== '') {
            $r = Db::isUuid($rev) ? Db::one('SELECT author_id, status FROM content_revisions WHERE id = ?', [$rev]) : null;
            if (!$r || (!Ctx::isAdmin() && $r['author_id'] !== $me)) throw new HttpError(404, 'That change was not found');
        }
        if ($text === '' && !$files && $rev === '') throw new HttpError(400, 'Write something first');
        if ((int) Db::value('SELECT COUNT(*) FROM team_messages WHERE sender_id = ? AND created_at > UTC_TIMESTAMP(6) - INTERVAL 1 MINUTE', [$me]) >= 30) throw new HttpError(429, 'Too many messages at once. Please wait a moment.');
        $reply = (int) ($b['reply_to'] ?? 0);
        if ($reply && !Db::value('SELECT 1 FROM team_messages WHERE id = ? AND chat_id = ?', [$reply, $id])) $reply = 0;
        $name = (string) (Db::value('SELECT COALESCE(NULLIF(full_name, \'\'), email) FROM profiles WHERE id = ?', [$me]) ?? '');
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
            Ctx::asService(fn() => Notify::user($uid, 'team.message', "Message from $from$where", $say, 'admin/messages.html#' . $c['id'], 'team_chats', $c['id']));
        }
    }

    /** Take back a message of one's own: its words go, and its files are deleted. */
    private static function delete(string $me, int $id): array
    {
        $m = Db::one('SELECT * FROM team_messages WHERE id = ?', [$id]);
        if (!$m || $m['sender_id'] !== $me) throw new HttpError(404, 'That message was not found');
        self::chat($m['chat_id'], $me);
        Db::run("UPDATE team_messages SET body = NULL, files = '[]', revision_id = NULL, deleted_at = UTC_TIMESTAMP(6) WHERE id = ?", [$id]);
        foreach (json_decode((string) $m['files'], true) ?: [] as $f) @unlink(Storage::localPath('chat', (string) $f['path']));
        return ['ok' => true];
    }

    /** Submissions that can be attached: one's own, or for the administrator those of the people in this conversation. */
    private static function changes(string $me, string $id): array
    {
        $c = self::chat($id, $me);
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
                Db::run("INSERT INTO team_chats (id, kind, name, created_by) VALUES (?, 'group', ?, ?)", [$id, $name, $me]);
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
