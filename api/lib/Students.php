<?php
// FILE #1036 · API: Student Community (enrolment, guardian consent, MY STUDIO, publishing modes, moderation, public pages) · see docs/FILE-MAP.md
declare(strict_types=1);

namespace Crdc;

/**
 * functions/v1/students. Student tables are never exposed through the data API: every read and write
 * comes through here, so the age rule, the guardian's consent, the publishing mode and the account
 * status are checked on every request, whatever the browser sends.
 *
 *  Age:   under 13 cannot enrol. 13 to 17: a parent or guardian approves by email first.
 *  Artist collaborators use the same studio: no age, no guardian, no school (student_profiles.kind).
 *  Modes: approval:   work is published after the administrator approves it. Nobody publishes their own work.
 *         restricted: the collaborator keeps work in MY STUDIO but cannot submit it.
 *  Approving, publishing and putting work back on the website are the administrator's.
 *  The publishing mode and suspending an account are administrator-only.
 */
final class Students
{
    public const TERMS_VERSION = '2026-12';
    public const KINDS = ['artwork' => 'Artwork', 'project' => 'Project', 'research' => 'Research', 'writing' => 'Writing', 'process' => 'Process'];
    public const MODES = ['approval', 'restricted'];
    private const MIN_AGE = 13;
    private const ADULT = 18;
    private const EDITABLE = ['draft', 'changes_requested', 'rejected', 'submitted', 'approved', 'published'];

    private static function raise(string $msg, int $code = 400): never
    {
        throw new HttpError($code, $msg, $code === 403 ? '42501' : 'P0001');
    }

    public static function route(): never
    {
        $b = Http::json();
        $a = (string) ($b['action'] ?? '');
        Http::send(match ($a) {
            // visitors
            'public_list' => self::publicList($b),
            'public_post' => self::publicPost((string) ($b['slug'] ?? '')),
            'public_student' => self::publicStudent((string) ($b['slug'] ?? '')),
            'guardian_view' => self::guardianView((string) ($b['token'] ?? '')),
            'guardian_decide' => self::guardianDecide((string) ($b['token'] ?? ''), (string) ($b['decision'] ?? '')),
            // the student
            'me' => self::me(),
            'access' => self::access(),
            'send_code' => self::sendCode(),
            'enrol' => self::enrol($b),
            'resend_guardian' => self::resendGuardian($b),
            'update_profile' => self::updateProfile($b),
            'save_post' => self::savePost($b),
            'submit' => self::submit((string) ($b['id'] ?? '')),
            'withdraw' => self::withdraw((string) ($b['id'] ?? '')),
            'delete_post' => self::deletePost((string) ($b['id'] ?? '')),
            'history' => self::history((string) ($b['id'] ?? '')),
            // CRDC
            'admin_list' => self::adminList($b),
            'admin_posts' => self::adminPosts($b),
            'admin_post' => self::adminPost((string) ($b['id'] ?? '')),
            'moderate' => self::moderate((string) ($b['id'] ?? ''), (string) ($b['decision'] ?? ''), $b['feedback'] ?? null),
            'admin_edit_post' => self::adminEditPost((string) ($b['id'] ?? ''), is_array($b['data'] ?? null) ? $b['data'] : []),
            'admin_delete_post' => self::adminDeletePost((string) ($b['id'] ?? '')),
            'template' => ['template' => self::template(), 'default' => self::DEFAULT_LAYOUT, 'presets' => self::BG_PRESETS],
            'set_template' => self::setTemplate(is_array($b['layout'] ?? null) ? $b['layout'] : []),
            'set_mode' => self::setMode((string) ($b['user_id'] ?? ''), (string) ($b['mode'] ?? '')),
            'suspend' => self::suspend((string) ($b['user_id'] ?? ''), $b['reason'] ?? null),
            'reactivate' => self::reactivate((string) ($b['user_id'] ?? '')),
            'admin_update_profile' => self::adminUpdateProfile((string) ($b['user_id'] ?? ''), is_array($b['data'] ?? null) ? $b['data'] : []),
            default => throw new HttpError(400, 'Unknown action'),
        });
    }

    // ================================================================ helpers ==
    private static function text(mixed $v, int $max, bool $required = false, string $what = 'This field'): ?string
    {
        $s = trim((string) ($v ?? ''));
        $s = (string) preg_replace('/[\x00-\x08\x0B\x0C\x0E-\x1F]/u', '', $s);
        if ($s === '') { if ($required) self::raise("$what is required"); return null; }
        return mb_substr($s, 0, $max);
    }

    private static function url(mixed $v): ?string
    {
        $v = trim((string) ($v ?? ''));
        if ($v === '') return null;
        if (!preg_match('#^https?://[^\s<>"]+$#i', $v)) {
            if (preg_match('#^[a-z0-9.-]+\.[a-z]{2,}(/[^\s<>"]*)?$#i', $v)) return 'https://' . $v;
            self::raise('Links must be web addresses (https://…)');
        }
        return mb_substr($v, 0, 500);
    }

    /** An image a student may use: one they uploaded to their own folder, or a site image. */
    private static function image(mixed $v, string $uid): ?string
    {
        $v = trim((string) ($v ?? ''));
        if ($v === '') return null;
        $path = (string) preg_replace('#^.*?/storage/v1/object/public/media/#', '', $v);
        if (preg_match('#^students/' . preg_quote($uid, '#') . '/[A-Za-z0-9._/-]+\.(jpe?g|png|webp|gif)$#i', $path) && !str_contains($path, '..')) {
            return Storage::publicUrlFor($path);
        }
        self::raise('Use pictures uploaded from your studio');
    }

    private static function list(mixed $v, int $max, int $len): array
    {
        $out = [];
        foreach (is_array($v) ? $v : [] as $x) {
            $x = self::text(is_scalar($x) ? $x : '', $len);
            if ($x !== null && !in_array($x, $out, true)) $out[] = $x;
            if (count($out) >= $max) break;
        }
        return $out;
    }

    /** Work written by students is shown on the public site: keep only simple, safe formatting. */
    public static function cleanHtml(?string $html): ?string
    {
        $html = trim((string) $html);
        if ($html === '') return null;
        if (mb_strlen($html) > 200000) self::raise('The text is too long');
        $allowed = ['p' => [], 'br' => [], 'strong' => [], 'b' => [], 'em' => [], 'i' => [], 'u' => [], 'h2' => [], 'h3' => [], 'h4' => [],
            'blockquote' => [], 'ul' => [], 'ol' => [], 'li' => [], 'a' => ['href'], 'figure' => [], 'figcaption' => [], 'img' => ['src', 'alt']];
        if (!class_exists(\DOMDocument::class)) return '<p>' . nl2br(htmlspecialchars(strip_tags($html), ENT_QUOTES)) . '</p>';
        $doc = new \DOMDocument();
        $prev = libxml_use_internal_errors(true);
        $doc->loadHTML('<?xml encoding="utf-8"?><div id="root">' . $html . '</div>', LIBXML_HTML_NOIMPLIED | LIBXML_HTML_NODEFDTD | LIBXML_NONET);
        libxml_clear_errors(); libxml_use_internal_errors($prev);
        $root = $doc->getElementById('root');
        if (!$root) return null;
        $walk = function (\DOMNode $node) use (&$walk, $allowed): void {
            foreach (iterator_to_array($node->childNodes) as $child) {
                if ($child instanceof \DOMElement) {
                    $tag = strtolower($child->tagName);
                    if (in_array($tag, ['script', 'style', 'iframe', 'object', 'embed', 'form', 'input', 'button', 'textarea', 'select', 'svg', 'math', 'template', 'noscript'], true)) {
                        $node->removeChild($child); continue;
                    }
                    $walk($child);
                    if (!isset($allowed[$tag])) {   // keep the text, drop the tag
                        while ($child->firstChild) $node->insertBefore($child->firstChild, $child);
                        $node->removeChild($child); continue;
                    }
                    foreach (iterator_to_array($child->attributes) as $attr) {
                        $n = strtolower($attr->name); $v = trim($attr->value);
                        $keep = in_array($n, $allowed[$tag], true);
                        if ($keep && $n === 'href') $keep = (bool) preg_match('#^(https?://|mailto:)#i', $v);
                        if ($keep && $n === 'src') $keep = (bool) preg_match('#^(https?://|/|[a-z0-9])[^\s"<>]*$#i', $v) && !preg_match('#^(javascript|data|vbscript):#i', $v);
                        if (!$keep) $child->removeAttribute($attr->name);
                    }
                    if ($tag === 'a') { $child->setAttribute('rel', 'noopener noreferrer nofollow'); $child->setAttribute('target', '_blank'); }
                    if ($tag === 'img' && !$child->hasAttribute('src')) $node->removeChild($child);
                } elseif ($child instanceof \DOMComment) {
                    $node->removeChild($child);
                }
            }
        };
        $walk($root);
        $out = '';
        foreach ($root->childNodes as $c) $out .= $doc->saveHTML($c);
        return trim($out) === '' ? null : trim($out);
    }

    private static function slugFor(string $table, string $text, ?string $except = null): string
    {
        $base = strtolower(trim((string) preg_replace('/[^a-z0-9]+/i', '-', iconv('UTF-8', 'ASCII//TRANSLIT//IGNORE', $text) ?: $text), '-')) ?: 'student';
        $base = substr($base, 0, 120);
        $col = $table === 'student_profiles' ? 'user_id' : 'id';
        $slug = $base;
        for ($i = 2; Db::value("SELECT 1 FROM $table WHERE slug = ?" . ($except ? " AND $col <> ?" : ''), $except ? [$slug, $except] : [$slug]) && $i < 1000; $i++) $slug = "$base-$i";
        return $slug;
    }

    private static function age(?string $birth, ?\DateTimeImmutable $on = null): int
    {
        if ($birth === null) return self::ADULT;   // artist collaborators are not asked
        $on ??= new \DateTimeImmutable('now', new \DateTimeZone('Asia/Kolkata'));
        return (new \DateTimeImmutable($birth))->diff($on)->y;
    }

    private static function json(mixed $v): array
    {
        if (is_array($v)) return $v;
        $d = json_decode((string) ($v ?? '[]'), true);
        return is_array($d) ? $d : [];
    }

    private static function profile(string $uid, bool $lock = false): ?array
    {
        $p = Db::one('SELECT * FROM student_profiles WHERE user_id = ?' . ($lock ? ' FOR UPDATE' : ''), [$uid]);
        if ($p) foreach (['disciplines', 'links'] as $k) $p[$k] = self::json($p[$k]);
        return $p;
    }

    private static function post(string $id, bool $lock = false): ?array
    {
        if (!Db::isUuid($id)) return null;
        $p = Db::one('SELECT * FROM student_posts WHERE id = ?' . ($lock ? ' FOR UPDATE' : ''), [$id]);
        if ($p) foreach (['media', 'tags'] as $k) $p[$k] = self::json($p[$k]);
        if ($p) $p['layout'] = $p['layout'] === null ? null : self::json($p['layout']);
        return $p;
    }

    private static function out(array $p): array
    {
        foreach (['created_at', 'updated_at', 'submitted_at', 'published_at'] as $k) if (!empty($p[$k])) $p[$k] = Db::isoOut($p[$k]);
        if (isset($p['year'])) $p['year'] = $p['year'] === null ? null : (int) $p['year'];
        foreach (['show_institution', 'show_city'] as $k) if (array_key_exists($k, $p)) $p[$k] = (bool) $p[$k];
        if (array_key_exists('files', $p)) $p['files'] = self::json($p['files']);
        if (isset($p['no'])) { $p['code'] = self::code($p['no']); unset($p['no']); }
        return $p;
    }

    /** Post ID and approval ID. */
    private static function code(mixed $no, string $what = 'POST'): string
    {
        return "CRDC-$what-" . str_pad((string) $no, 5, '0', STR_PAD_LEFT);
    }

    /** What anyone may see of a student: never the birth date, email or guardian. */
    private static function publicProfile(array $s): array
    {
        return array_filter([
            'kind' => $s['kind'] ?? 'student', 'slug' => $s['slug'], 'display_name' => $s['display_name'], 'photo' => $s['photo'], 'bio' => $s['bio'],
            'disciplines' => self::json($s['disciplines']), 'links' => self::json($s['links']),
            'institution' => $s['show_institution'] ? $s['institution'] : null, 'programme' => $s['show_institution'] ? $s['programme'] : null,
            'city' => $s['show_city'] ? $s['city'] : null, 'country' => $s['show_city'] ? $s['country'] : null,
        ], fn($v) => $v !== null && $v !== '');
    }

    private static function publicPostRow(array $p): array
    {
        return ['slug' => $p['slug'], 'title' => $p['title'], 'kind' => $p['kind'], 'discipline' => $p['discipline'], 'summary' => $p['summary'],
            'body' => $p['body'], 'cover' => $p['cover'], 'media' => self::json($p['media']), 'tags' => self::json($p['tags']), 'year' => $p['year'] === null ? null : (int) $p['year'],
            'medium' => $p['medium'], 'materials' => $p['materials'], 'concept' => $p['concept'], 'project' => $p['project'], 'files' => self::json($p['files']),
            'published_at' => $p['published_at'] ? Db::isoOut($p['published_at']) : null, 'layout' => self::layoutOf($p)];
    }

    private static function keep(string $postId, string $action, string $status, array $data, ?string $note = null): string
    {
        unset($data['id'], $data['student_id'], $data['moderated_by']);
        Db::run('INSERT INTO student_post_history (id, post_id, action, status, data, note, actor_id) VALUES (?, ?, ?, ?, ?, ?, ?)',
            [$id = Db::uuid(), $postId, $action, $status, json_encode($data, JSON_UNESCAPED_UNICODE | JSON_UNESCAPED_SLASHES), $note === null ? null : mb_substr($note, 0, 1000), Ctx::uid()]);
        return self::code(Db::value('SELECT no FROM student_post_history WHERE id = ?', [$id]), 'APV');
    }

    private static function notifyModerators(string $title, string $body, string $link): void
    {
        $people = Db::all("SELECT id, role, permissions FROM profiles WHERE is_active = 1 AND role NOT IN ('customer')");
        foreach ($people as $p) {
            $ok = $p['role'] === 'admin' || ($p['permissions'] !== null && in_array('students.moderate', Access::parse((string) $p['permissions']), true));
            if ($ok) Ctx::asService(fn() => Hooks::notify($p['id'], $title, $body, $link));
        }
    }

    private static function hash(string $s): string { return hash('sha256', 'crdc-student|' . $s); }

    // ============================================================== visitors ==
    private static function publicList(array $b): array
    {
        $where = ["p.status = 'published'", "s.status = 'active'"]; $args = [];
        if (!empty($b['kind']) && isset(self::KINDS[$b['kind']])) { $where[] = 'p.kind = ?'; $args[] = $b['kind']; }
        if (!empty($b['discipline']) && is_string($b['discipline'])) { $where[] = 'p.discipline = ?'; $args[] = mb_substr($b['discipline'], 0, 120); }
        if (!empty($b['institution']) && is_string($b['institution'])) { $where[] = 's.show_institution = 1 AND s.institution = ?'; $args[] = mb_substr($b['institution'], 0, 200); }
        if (!empty($b['year']) && is_numeric($b['year'])) { $where[] = 'p.year = ?'; $args[] = (int) $b['year']; }
        if (in_array($b['who'] ?? null, ['student', 'artist'], true)) { $where[] = 's.kind = ?'; $args[] = $b['who']; }
        if (!empty($b['student']) && is_string($b['student'])) { $where[] = 's.slug = ?'; $args[] = mb_substr($b['student'], 0, 140); }
        if (!empty($b['q']) && is_string($b['q'])) { $q = '%' . addcslashes(mb_substr(trim($b['q']), 0, 80), '%_\\') . '%'; $where[] = '(p.title LIKE ? OR p.summary LIKE ? OR s.display_name LIKE ?)'; array_push($args, $q, $q, $q); }
        $limit = max(1, min(60, (int) ($b['limit'] ?? 24))); $offset = max(0, (int) ($b['offset'] ?? 0));
        $sql = 'FROM student_posts p JOIN student_profiles s ON s.user_id = p.student_id WHERE ' . implode(' AND ', $where);
        $rows = Db::all("SELECT p.*, s.kind AS s_kind, s.slug AS s_slug, s.display_name, s.photo, s.bio, s.disciplines, s.links, s.institution, s.programme, s.city, s.country, s.show_institution, s.show_city
            $sql ORDER BY p.published_at DESC LIMIT $limit OFFSET $offset", $args);
        $total = (int) Db::value("SELECT COUNT(*) $sql", $args);
        $posts = array_map(function ($r) {
            $o = self::publicPostRow($r); unset($o['body']);
            $o['student'] = self::publicProfile(['slug' => $r['s_slug'], 'kind' => $r['s_kind']] + $r);
            return $o;
        }, $rows);
        // Filter choices from what is published (institutions only where the student shows them).
        $base = "FROM student_posts p JOIN student_profiles s ON s.user_id = p.student_id WHERE p.status = 'published' AND s.status = 'active'";
        return ['posts' => $posts, 'total' => $total, 'filters' => [
            'who' => array_column(Db::all("SELECT DISTINCT s.kind $base"), 'kind'),
            'kinds' => array_column(Db::all("SELECT DISTINCT p.kind $base ORDER BY p.kind"), 'kind'),
            'disciplines' => array_values(array_filter(array_column(Db::all("SELECT DISTINCT p.discipline $base AND p.discipline IS NOT NULL ORDER BY p.discipline"), 'discipline'))),
            'institutions' => array_values(array_filter(array_column(Db::all("SELECT DISTINCT s.institution $base AND s.show_institution = 1 AND s.institution IS NOT NULL ORDER BY s.institution"), 'institution'))),
            'years' => array_map('intval', array_column(Db::all("SELECT DISTINCT p.year $base AND p.year IS NOT NULL ORDER BY p.year DESC"), 'year')),
        ]];
    }

    private static function publicPost(string $slug): array
    {
        $r = Db::one("SELECT p.*, s.kind AS s_kind, s.slug AS s_slug, s.display_name, s.photo, s.bio, s.disciplines, s.links, s.institution, s.programme, s.city, s.country, s.show_institution, s.show_city
            FROM student_posts p JOIN student_profiles s ON s.user_id = p.student_id WHERE p.slug = ? AND p.status = 'published' AND s.status = 'active'", [mb_substr($slug, 0, 160)]);
        if (!$r) self::raise('This work is not available', 404);
        return ['post' => self::publicPostRow($r) + ['student' => self::publicProfile(['slug' => $r['s_slug'], 'kind' => $r['s_kind']] + $r)]];
    }

    private static function publicStudent(string $slug): array
    {
        $s = Db::one("SELECT * FROM student_profiles WHERE slug = ? AND status = 'active'", [mb_substr($slug, 0, 140)]);
        if (!$s) self::raise('This student page is not available', 404);
        $posts = array_map(function ($p) { $o = self::publicPostRow($p); unset($o['body']); return $o; },
            Db::all("SELECT * FROM student_posts WHERE student_id = ? AND status = 'published' ORDER BY published_at DESC", [$s['user_id']]));
        return ['student' => self::publicProfile($s), 'posts' => $posts];
    }

    // ============================================================== guardian ==
    private static function consentRow(string $token, bool $lock = false): array
    {
        Auth::throttlePublic('guardian:ip:' . (Http::clientIp() ?? '-'), 20, 900);
        $row = preg_match('/^[A-Za-z0-9_-]{40,64}$/', $token)
            ? Db::one("SELECT * FROM student_codes WHERE code_hash = ? AND purpose = 'guardian'" . ($lock ? ' FOR UPDATE' : ''), [self::hash($token)]) : null;
        if (!$row) { Auth::attemptPublic('guardian:ip:' . (Http::clientIp() ?? '-'), false); self::raise('This link is not valid. Ask the student to send a new one.', 404); }
        return $row;
    }

    private static function guardianView(string $token): array
    {
        $c = self::consentRow($token);
        $s = self::profile($c['user_id']);
        if (!$s) self::raise('This link is not valid.', 404);
        $expired = strtotime($c['expires_at'] . ' UTC') < time();
        return ['student' => ['display_name' => $s['display_name'], 'institution' => $s['institution'], 'programme' => $s['programme'], 'age' => self::age($s['birth_date'])],
            'guardian_name' => $s['guardian_name'], 'status' => $expired && $c['status'] === 'pending' ? 'expired' : $c['status'], 'terms_version' => self::TERMS_VERSION];
    }

    private static function guardianDecide(string $token, string $decision): array
    {
        if (!in_array($decision, ['approve', 'decline'], true)) self::raise('Choose approve or decline');
        $out = Db::tx(function () use ($token, $decision) {
            $c = self::consentRow($token, true);
            if ($c['status'] !== 'pending') self::raise($c['status'] === 'replaced' ? 'A newer link was sent. Please use the latest email.' : 'You have already answered. Thank you.', 409);
            if (strtotime($c['expires_at'] . ' UTC') < time()) self::raise('This link has expired. Ask the student to send a new one.', 410);
            $s = self::profile($c['user_id'], true);
            if (!$s || $s['status'] !== 'pending_guardian') self::raise('This request is no longer waiting for an answer.', 409);
            $status = $decision === 'approve' ? 'approved' : 'declined';
            Db::run('UPDATE student_codes SET status = ?, decided_at = UTC_TIMESTAMP(6), decided_ip = ? WHERE id = ?', [$status, Http::clientIp(), $c['id']]);
            if ($decision === 'approve') Db::run("UPDATE student_profiles SET status = 'active' WHERE user_id = ?", [$s['user_id']]);
            return ['status' => $status, 'student' => $s];
        });
        $s = $out['student'];
        Activity::log(['actor' => null, 'action' => 'student.guardian_' . $out['status'], 'section' => 'students', 'entity' => 'student_profiles', 'entity_id' => $s['user_id'],
            'detail' => ['student' => $s['display_name'], 'guardian' => $s['guardian_email']]]);
        $email = Db::value('SELECT email FROM users WHERE id = ?', [$s['user_id']]);
        if ($email) {
            $ok = $out['status'] === 'approved';
            Mail::about('student.guardian');
            Mail::send($email, $ok ? 'Your CRDC student studio is open' : 'Your guardian did not approve your CRDC student account',
                $ok ? '<p>Your parent or guardian approved your account. You can now use MY STUDIO.</p>' . Mail::button(Mail::siteUrl(Collab::HOME . '#posts'), 'Open MY STUDIO')
                    : '<p>Your parent or guardian did not approve your student account, so it stays closed. If this was a mistake, send a new request from MY STUDIO.</p>');
        }
        return ['status' => $out['status']];
    }

    private static function sendGuardianLink(array $s, string $studentEmail): void
    {
        $token = rtrim(strtr(base64_encode(random_bytes(32)), '+/', '-_'), '=');
        Db::run("UPDATE student_codes SET status = 'replaced' WHERE user_id = ? AND purpose = 'guardian' AND status = 'pending'", [$s['user_id']]);
        Db::run("INSERT INTO student_codes (id, user_id, purpose, code_hash, email, expires_at) VALUES (?, ?, 'guardian', ?, ?, UTC_TIMESTAMP(6) + INTERVAL 14 DAY)",
            [Db::uuid(), $s['user_id'], self::hash($token), $s['guardian_email']]);
        $link = Mail::siteUrl('pages/guardian/guardian.html') . '#t=' . rawurlencode($token);
        Mail::about('student.guardian');
        Mail::send($s['guardian_email'], 'Please approve ' . $s['display_name'] . '’s CRDC student account',
            '<p>Dear ' . Mail::esc($s['guardian_name'] ?: 'parent or guardian') . ',</p>'
            . '<p><strong>' . Mail::esc($s['display_name']) . '</strong> (' . Mail::esc($studentEmail) . ') asked to open a student account at CRDC, an institution for visual art, material research and conservation. '
            . 'Because they are under 18, their account stays closed until you approve it.</p>'
            . '<p>With an account they can keep their work in a private studio and, when CRDC allows it, show it on the CRDC website under their chosen name. '
            . 'Their date of birth and email are never shown publicly, and their city and school stay hidden unless changed later.</p>'
            . Mail::button($link, 'Review and answer') . '<p style="font-size:13px;color:#6b6457">The link works for 14 days. If you do not know this student, you can ignore this email.</p>');
    }

    // =============================================================== student ==
    private static function me(): array
    {
        Ctx::requireUser();
        $s = self::profile(Ctx::uid());
        if (!$s) return ['student' => null, 'terms_version' => self::TERMS_VERSION, 'kinds' => self::KINDS, 'can_enrol' => self::kindOf() !== null, 'kind' => self::kindOf(), 'staff' => Ctx::isStaff(), 'needs_code' => self::needsCode(),
            'start' => self::kindOf() ? self::start() : null];
        $posts = array_map(function ($p) { $p['media'] = self::json($p['media']); $p['tags'] = self::json($p['tags']); $p['layout'] = $p['layout'] === null ? null : self::json($p['layout']); return self::out($p); },
            Db::all('SELECT * FROM student_posts WHERE student_id = ? ORDER BY updated_at DESC', [Ctx::uid()]));
        $s['age'] = self::age($s['birth_date']); $s['minor'] = $s['age'] < self::ADULT;
        $pending = $s['status'] === 'pending_guardian' ? Db::one("SELECT status, created_at, expires_at FROM student_codes WHERE user_id = ? AND purpose = 'guardian' ORDER BY created_at DESC LIMIT 1", [Ctx::uid()]) : null;
        return ['student' => self::out($s), 'posts' => $posts, 'guardian_request' => $pending ? self::out($pending) : null, 'terms_version' => self::TERMS_VERSION, 'kinds' => self::KINDS,
            'kind' => $s['kind'], 'can_design' => self::canDesign($s), 'template' => self::template(), 'presets' => self::BG_PRESETS];
    }

    /** student | artist | null: only an active collaborator account has a studio. */
    private static function kindOf(): ?string
    {
        $a = Collab::of(Ctx::uid());
        return $a && $a['status'] === 'active' ? $a['kind'] : null;
    }

    /** The link of the onboarding email proved the address, and artist collaborators get a code at every sign-in. */
    private static function needsCode(): bool
    {
        return self::kindOf() === 'student' && !Db::value("SELECT 1 FROM collab_accounts WHERE user_id = ? AND kind = 'student' AND setup_used_at IS NOT NULL", [Ctx::uid()]);
    }

    /** What the accepted application already says, so that nobody types it twice. */
    private static function start(): array
    {
        $a = Collab::of(Ctx::uid());
        $d = self::json(Db::value("SELECT details FROM collaboration_requests WHERE user_id = ? AND kind = ? AND status = 'approved' ORDER BY decided_at DESC LIMIT 1", [Ctx::uid(), $a['kind']]) ?: null);
        return ['display_name' => $a['name'], 'birth_date' => $d['birth_date'] ?? null, 'institution' => $d['college'] ?? null, 'programme' => $d['course'] ?? null, 'city' => $d['city'] ?? null, 'country' => $d['country'] ?? null, 'bio' => $d['biography'] ?? null];
    }

    private static function mustBeApproved(): void
    {
        if (!self::kindOf()) self::raise('MY STUDIO is for student collaborators and artist collaborators. It opens when CRDC has accepted your application and created your collaborator account.', 403);
    }

    /** Whether the account menu shows MY STUDIO: an approved student, or a student who already has a studio. */
    private static function access(): array
    {
        Ctx::requireUser();
        return ['studio' => self::kindOf() !== null, 'kind' => self::kindOf(), 'suspended' => (Collab::of(Ctx::uid())['status'] ?? '') === 'suspended'];
    }

    private static function sendCode(): array
    {
        $u = Ctx::requireUser();
        self::mustBeApproved();
        if (self::profile(Ctx::uid())) self::raise('You are already enrolled', 409);
        Auth::throttlePublic('student-code:' . Ctx::uid(), 5, 3600);
        Auth::attemptPublic('student-code:' . Ctx::uid(), false);   // counts towards the limit
        $code = (string) random_int(100000, 999999);
        Db::run("UPDATE student_codes SET status = 'replaced' WHERE user_id = ? AND purpose = 'email' AND status = 'pending'", [Ctx::uid()]);
        Db::run("INSERT INTO student_codes (id, user_id, purpose, code_hash, email, expires_at) VALUES (?, ?, 'email', ?, ?, UTC_TIMESTAMP(6) + INTERVAL 30 MINUTE)",
            [Db::uuid(), Ctx::uid(), self::hash(Ctx::uid() . '|' . $code), $u['email']]);
        Mail::about('student.code');
        Mail::send($u['email'], 'Your CRDC student verification code: ' . $code,
            '<p>Enter this code in MY STUDIO to confirm your email address:</p><p style="font-size:30px;letter-spacing:.3em;font-family:Georgia,serif">' . $code . '</p><p>It works for 30 minutes.</p>');
        return ['sent' => true];
    }

    private static function enrol(array $b): array
    {
        $u = Ctx::requireUser();
        self::mustBeApproved();
        $artist = self::kindOf() === 'artist';
        $needsCode = self::needsCode();
        foreach (['accept_terms' => 'the student terms', 'accept_privacy' => 'the privacy policy', 'accept_licence' => 'the licence to show your work'] as $k => $what) {
            if (($b[$k] ?? false) !== true) self::raise("Please accept $what");
        }
        $name = self::text($b['display_name'] ?? null, 120, true, 'Your name');
        $birth = (string) ($b['birth_date'] ?? '');
        $d = \DateTimeImmutable::createFromFormat('!Y-m-d', $birth);
        if ($artist) $birth = null;
        elseif (!$d || $d->format('Y-m-d') !== $birth || $d > new \DateTimeImmutable('today') || (int) $d->format('Y') < 1900) self::raise('Enter your date of birth');
        $age = self::age($birth);
        if ($age < self::MIN_AGE) self::raise('Students must be 13 or older to open an account.', 403);
        $minor = $age < self::ADULT;
        $gEmail = null; $gName = null;
        if ($minor) {
            $gName = self::text($b['guardian_name'] ?? null, 120, true, 'Your parent or guardian’s name');
            $gEmail = strtolower(trim((string) ($b['guardian_email'] ?? '')));
            if (!filter_var($gEmail, FILTER_VALIDATE_EMAIL)) self::raise('Enter your parent or guardian’s email address');
            if ($gEmail === strtolower((string) $u['email'])) self::raise('Your parent or guardian needs their own email address, not yours');
        }
        $code = preg_replace('/\D/', '', (string) ($b['code'] ?? ''));
        $out = Db::tx(function () use ($u, $b, $name, $birth, $minor, $gEmail, $gName, $code, $artist, $needsCode) {
            if (self::profile(Ctx::uid(), true)) self::raise('You are already enrolled', 409);
            $c = !$needsCode ? null : Db::one("SELECT * FROM student_codes WHERE user_id = ? AND purpose = 'email' AND status = 'pending' ORDER BY created_at DESC LIMIT 1 FOR UPDATE", [Ctx::uid()]);
            if ($needsCode && (!$c || strtotime($c['expires_at'] . ' UTC') < time())) self::raise('Your code has expired. Send a new one.');
            if ($c && (int) $c['attempts'] >= 5) self::raise('Too many wrong codes. Send a new one.', 429);
            if ($c && !hash_equals($c['code_hash'], self::hash(Ctx::uid() . '|' . $code))) {
                Db::run('UPDATE student_codes SET attempts = attempts + 1 WHERE id = ?', [$c['id']]);
                self::raise('That code is not right. Check the email and try again.');
            }
            if ($c) Db::run("UPDATE student_codes SET status = 'used', decided_at = UTC_TIMESTAMP(6) WHERE id = ?", [$c['id']]);
            $row = [
                'user_id' => Ctx::uid(), 'slug' => self::slugFor('student_profiles', $name), 'display_name' => $name, 'birth_date' => $birth,
                'institution' => self::text($b['institution'] ?? null, 200), 'programme' => self::text($b['programme'] ?? null, 200),
                'city' => self::text($b['city'] ?? null, 120), 'country' => self::text($b['country'] ?? null, 80),
                'show_institution' => $minor ? 0 : 1, 'show_city' => $minor ? 0 : 1,
                'status' => $minor ? 'pending_guardian' : 'active', 'publish_mode' => 'approval',
                'guardian_name' => $gName, 'guardian_email' => $gEmail, 'terms_version' => self::TERMS_VERSION,
            ];
            Db::run('INSERT INTO student_profiles (user_id, slug, display_name, birth_date, institution, programme, city, country, disciplines, links, show_institution, show_city, status, publish_mode,
                       guardian_name, guardian_email, terms_version, terms_accepted_at, email_verified_at)
                     VALUES (?, ?, ?, ?, ?, ?, ?, ?, \'[]\', \'[]\', ?, ?, ?, ?, ?, ?, ?, UTC_TIMESTAMP(6), UTC_TIMESTAMP(6))', [
                $row['user_id'], $row['slug'], $row['display_name'], $row['birth_date'], $row['institution'], $row['programme'], $row['city'], $row['country'],
                $row['show_institution'], $row['show_city'], $row['status'], $row['publish_mode'], $row['guardian_name'], $row['guardian_email'], $row['terms_version']]);
            Db::run('UPDATE student_profiles SET kind = ?, bio = ? WHERE user_id = ?', [$artist ? 'artist' : 'student', self::text($b['bio'] ?? null, 2000), Ctx::uid()]);
            if ($minor) self::sendGuardianLink($row, (string) $u['email']);
            return $row;
        });
        Activity::log(['action' => 'student.enrol', 'section' => 'students', 'entity' => 'student_profiles', 'entity_id' => Ctx::uid(), 'status' => $out['status'],
            'detail' => ['student' => $name, 'minor' => $minor, 'terms' => self::TERMS_VERSION]]);
        self::notifyModerators(($artist ? 'New artist studio: ' : 'New student: ') . $name, $minor ? 'Waiting for a parent or guardian to approve.' : 'Their studio is open.', 'admin/students.html');
        return self::me();
    }

    private static function resendGuardian(array $b): array
    {
        $u = Ctx::requireUser();
        Auth::throttlePublic('student-guardian:' . Ctx::uid(), 3, 3600);
        Auth::attemptPublic('student-guardian:' . Ctx::uid(), false);
        $s = self::profile(Ctx::uid());
        if (!$s || $s['status'] !== 'pending_guardian') self::raise('Your account is not waiting for a guardian', 409);
        if (!empty($b['guardian_email'])) {
            $g = strtolower(trim((string) $b['guardian_email']));
            if (!filter_var($g, FILTER_VALIDATE_EMAIL) || $g === strtolower((string) $u['email'])) self::raise('Enter your parent or guardian’s own email address');
            $name = self::text($b['guardian_name'] ?? $s['guardian_name'], 120, true, 'Your parent or guardian’s name');
            Db::run('UPDATE student_profiles SET guardian_email = ?, guardian_name = ? WHERE user_id = ?', [$g, $name, Ctx::uid()]);
            $s['guardian_email'] = $g; $s['guardian_name'] = $name;
        }
        self::sendGuardianLink($s, (string) $u['email']);
        Activity::log(['action' => 'student.guardian_resend', 'section' => 'students', 'entity' => 'student_profiles', 'entity_id' => Ctx::uid()]);
        return self::me();
    }

    /** The signed-in student, checked to be allowed to work in the studio. */
    private static function student(bool $mustBeActive = true): array
    {
        Ctx::requireUser();
        $s = self::profile(Ctx::uid());
        if (!$s) self::raise('Open your studio first', 403);
        if (!self::kindOf()) self::raise('Your collaborator account is not active. Contact CRDC if you have questions.', 403);
        if ($s['status'] === 'suspended') self::raise('Your collaborator account is suspended. Contact CRDC if you have questions.', 403);
        if ($mustBeActive && $s['status'] !== 'active') self::raise('Your parent or guardian needs to approve your account first', 403);
        return $s;
    }

    private static function updateProfile(array $b): array
    {
        $s = self::student(false);
        $ch = [];
        if (array_key_exists('display_name', $b)) $ch['display_name'] = self::text($b['display_name'], 120, true, 'Your name');
        foreach (['institution' => 200, 'programme' => 200, 'city' => 120, 'country' => 80] as $k => $n) if (array_key_exists($k, $b)) $ch[$k] = self::text($b[$k], $n);
        if (array_key_exists('bio', $b)) $ch['bio'] = self::text($b['bio'], 2000);
        if (array_key_exists('photo', $b)) $ch['photo'] = self::image($b['photo'], Ctx::uid());
        if (array_key_exists('disciplines', $b)) $ch['disciplines'] = self::list($b['disciplines'], 10, 60);
        if (array_key_exists('links', $b)) {
            $links = [];
            foreach (is_array($b['links']) ? $b['links'] : [] as $l) {
                if (!is_array($l) || trim((string) ($l['url'] ?? '')) === '') continue;
                $links[] = ['label' => self::text($l['label'] ?? 'Link', 40) ?? 'Link', 'url' => self::url($l['url'])];
                if (count($links) >= 8) break;
            }
            $ch['links'] = $links;
        }
        // Showing a school or city publicly: adults decide; for students under 18 only the administrator can switch it on.
        $minor = self::age($s['birth_date']) < self::ADULT;
        foreach (['show_institution', 'show_city'] as $k) if (array_key_exists($k, $b)) {
            $on = (bool) filter_var($b[$k], FILTER_VALIDATE_BOOLEAN);
            if ($on && $minor && !$s[$k]) self::raise('Students under 18 keep their school and city private. CRDC can change this with your guardian’s agreement.', 403);
            $ch[$k] = $on ? 1 : 0;
        }
        if ($ch) {
            Db::updateRow('student_profiles', 'user_id', Ctx::uid(), $ch);
            Activity::log(['action' => 'student.profile', 'section' => 'students', 'entity' => 'student_profiles', 'entity_id' => Ctx::uid(), 'new' => array_keys($ch)]);
        }
        return self::me();
    }

    // ------------------------------------------------- homepage post design --
    /** Backgrounds every student may pick (drawn by js/studentcard.js). */
    public const BG_PRESETS = ['midnight', 'lapis', 'ivory', 'parchment', 'marble', 'ochre', 'terracotta', 'graphite'];
    /** The design CRDC gives every post until it is changed (and always, for students under 18). */
    public const DEFAULT_LAYOUT = ['bg' => ['kind' => 'preset', 'value' => 'midnight'], 'info' => 'left', 'valign' => 'center', 'text' => 'light', 'fit' => 'contain', 'scale' => 90];

    /** The administrator's template (Admin → Student Community → Homepage template). */
    public static function template(): array
    {
        $raw = Db::value("SELECT value FROM site_settings WHERE `key` = 'student_template'");
        $t = is_string($raw) ? json_decode($raw, true) : null;
        try { return is_array($t) ? self::layoutClean($t, null, true) : self::DEFAULT_LAYOUT; }
        catch (\Throwable) { return self::DEFAULT_LAYOUT; }
    }

    /**
     * Check a homepage post design. $uid: the student whose pictures may be used as a background
     * ($admin = true: any picture in the media library or the site's own images).
     */
    private static function layoutClean(array $l, ?string $uid, bool $admin = false): array
    {
        $bg = is_array($l['bg'] ?? null) ? $l['bg'] : [];
        $kind = in_array($bg['kind'] ?? '', ['preset', 'color', 'image'], true) ? $bg['kind'] : 'preset';
        $value = (string) ($bg['value'] ?? '');
        if ($kind === 'preset' && !in_array($value, self::BG_PRESETS, true)) $value = 'midnight';
        if ($kind === 'color' && !preg_match('/^#[0-9a-f]{6}$/i', $value)) self::raise('Choose a background colour');
        if ($kind === 'image') {
            if ($admin) {
                $path = (string) preg_replace('#^.*?/storage/v1/object/public/media/#', '', $value);
                if (preg_match('#^assets/images/[A-Za-z0-9._/-]+\.(jpe?g|png|webp)$#i', $value) && !str_contains($value, '..')) $value = $value;
                elseif (preg_match('#^[A-Za-z0-9._/-]+\.(jpe?g|png|webp|gif)$#i', $path) && !str_contains($path, '..')) $value = Storage::publicUrlFor($path);
                else self::raise('Choose a background picture from the media library');
            } else {
                $value = (string) self::image($value, (string) $uid);
                if ($value === '') self::raise('Choose a background picture');
            }
        }
        $pick = fn(string $k, array $ok) => in_array($l[$k] ?? null, $ok, true) ? $l[$k] : self::DEFAULT_LAYOUT[$k];
        $scale = (int) ($l['scale'] ?? 90);
        return ['bg' => ['kind' => $kind, 'value' => $value], 'info' => $pick('info', ['left', 'right']), 'valign' => $pick('valign', ['top', 'center', 'bottom']),
            'text' => $pick('text', ['light', 'dark']), 'fit' => $pick('fit', ['contain', 'cover']), 'scale' => max(50, min(100, $scale))];
    }

    /** The design shown on the website: the post's own (or CRDC's correction), else the template. */
    private static function layoutOf(array $p): array
    {
        $l = is_array($p['layout'] ?? null) ? $p['layout'] : self::json($p['layout'] ?? null);
        return $l ? $l + self::DEFAULT_LAYOUT : self::template();
    }

    /** Students aged 18 and over design their own post; younger students get CRDC's template. */
    private static function canDesign(array $s): bool
    {
        return self::age($s['birth_date']) >= self::ADULT;
    }

    private static function postFields(array $d, string $uid, ?array $old, ?bool $design = false): array
    {
        $row = [];
        if ($old === null || array_key_exists('title', $d)) $row['title'] = self::text($d['title'] ?? null, 200, true, 'A title');
        if (array_key_exists('kind', $d)) { if (!isset(self::KINDS[$d['kind']])) self::raise('Choose a kind of work'); $row['kind'] = $d['kind']; }
        if (array_key_exists('discipline', $d)) $row['discipline'] = self::text($d['discipline'], 120);
        if (array_key_exists('summary', $d)) $row['summary'] = self::text($d['summary'], 500);
        if (array_key_exists('body', $d)) $row['body'] = self::cleanHtml(is_string($d['body']) ? $d['body'] : null);
        if (array_key_exists('cover', $d)) $row['cover'] = self::image($d['cover'], $uid);
        if (array_key_exists('media', $d)) {
            $m = [];
            foreach (is_array($d['media']) ? $d['media'] : [] as $x) {
                if (is_string($x)) $x = ['src' => $x];
                if (!is_array($x) || empty($x['src'])) continue;
                $m[] = ['src' => self::image($x['src'], $uid), 'caption' => self::text($x['caption'] ?? null, 300) ?? ''];
                if (count($m) > 30) self::raise('At most 30 pictures per work');
            }
            $row['media'] = $m;
        }
        foreach (['medium' => 200, 'materials' => 1000, 'concept' => 5000, 'project' => 500] as $k => $n) if (array_key_exists($k, $d)) $row[$k] = self::text($d[$k], $n);
        if (array_key_exists('files', $d)) {
            $row['files'] = [];
            foreach (is_array($d['files']) ? $d['files'] : [] as $x) {
                if (is_array($x) && !empty($x['src'])) $row['files'][] = self::file($x, $uid);
                if (count($row['files']) > 8) self::raise('At most 8 videos and documents per work');
            }
        }
        if (array_key_exists('tags', $d)) $row['tags'] = self::list($d['tags'], 12, 40);
        // Homepage post design. $design: true = the student may design it (18+), false = not (under 18:
        // anything sent is ignored, CRDC's template is used), null = CRDC staff correcting it.
        if (array_key_exists('layout', $d) && $design !== false) {
            $row['layout'] = is_array($d['layout']) ? self::layoutClean($d['layout'], $uid, $design === null) : null;
        }
        if (array_key_exists('year', $d)) {
            $y = $d['year'] === null || $d['year'] === '' ? null : (int) $d['year'];
            if ($y !== null && ($y < 1950 || $y > (int) date('Y') + 1)) self::raise('Enter a year like ' . date('Y'));
            $row['year'] = $y;
        }
        return $row;
    }

    /** A video or a PDF of this person's own folder, checked by its content. */
    private static function file(array $x, string $uid): array
    {
        $path = (string) preg_replace('#^.*?/storage/v1/object/public/media/#', '', (string) $x['src']);
        if (!preg_match('#^students/' . preg_quote($uid, '#') . '/[A-Za-z0-9._-]+\.(pdf|mp4|webm|mov)$#i', $path, $m)) self::raise('Use files uploaded from your studio');
        $f = Storage::localPath('media', $path);
        $mime = is_file($f) ? (string) (new \finfo(FILEINFO_MIME_TYPE))->file($f) : '';
        $kind = strtolower($m[1]) === 'pdf' ? 'pdf' : 'video';
        if ($kind === 'pdf' ? $mime !== 'application/pdf' : !str_starts_with($mime, 'video/')) self::raise('“' . (self::text($x['name'] ?? null, 200) ?? 'This file') . '” is not a PDF or a video that can be opened');
        return ['src' => Storage::publicUrlFor($path), 'name' => self::text($x['name'] ?? null, 200) ?? basename($path), 'caption' => self::text($x['caption'] ?? null, 300) ?? '', 'kind' => $kind, 'size' => (int) filesize($f)];
    }

    private static function savePost(array $b): array
    {
        $s = self::student(false);   // students waiting for their guardian can already prepare drafts
        $d = is_array($b['data'] ?? null) ? $b['data'] : $b;
        $id = (string) ($b['id'] ?? '');
        $out = Db::tx(function () use ($s, $d, $id) {
            if ($id === '') {
                $n = (int) Db::value('SELECT COUNT(*) FROM student_posts WHERE student_id = ?', [Ctx::uid()]);
                if ($n >= 200) self::raise('You have reached 200 works. Delete old drafts first.');
                $row = self::postFields($d, Ctx::uid(), null, self::canDesign($s)) + ['kind' => 'artwork', 'media' => [], 'tags' => [], 'files' => []];
                $row += ['id' => Db::uuid(), 'student_id' => Ctx::uid(), 'slug' => self::slugFor('student_posts', $s['display_name'] . ' ' . $row['title']), 'status' => 'draft'];
                Db::insertRow('student_posts', $row);
                $p = self::post($row['id']);
                self::keep($p['id'], 'create', 'draft', $p);
                return ['post' => $p, 'note' => null];
            }
            $p = self::post($id, true);
            if (!$p || $p['student_id'] !== Ctx::uid()) self::raise('That work was not found', 404);
            if (!in_array($p['status'], self::EDITABLE, true)) self::raise('CRDC has ' . ($p['status'] === 'archived' ? 'archived' : 'put on hold') . ' this work, so it cannot be changed now. Contact CRDC if you have questions.', 409);
            $ch = self::postFields($d, Ctx::uid(), $p, self::canDesign($s));
            $note = null;
            // Changing published work: it goes back to draft until the administrator approves it again.
            if ($p['status'] === 'approved') { $ch['status'] = 'draft'; $note = 'The changed version needs approval again.'; }
            if ($p['status'] === 'published') { $ch['status'] = 'draft'; $note = 'Taken off the website until it is approved again.'; }
            if ($p['status'] === 'submitted') { $ch['status'] = 'draft'; $note = 'Changed after submitting: submit it again when it is ready.'; }
            if ($ch) Db::updateRow('student_posts', 'id', $id, $ch);
            $p = self::post($id);
            self::keep($id, 'edit', $p['status'], $p, $note);
            return ['post' => $p, 'note' => $note];
        });
        Activity::log(['action' => $id === '' ? 'student.post_create' : 'student.post_edit', 'section' => 'students', 'entity' => 'student_posts', 'entity_id' => $out['post']['id'],
            'status' => $out['post']['status'], 'detail' => ['title' => $out['post']['title']]]);
        return ['post' => self::out($out['post']), 'note' => $out['note']];
    }

    private static function submit(string $id): array
    {
        $s = self::student(true);
        if ($s['publish_mode'] === 'restricted') self::raise('Your account is restricted: you can keep work in MY STUDIO, but not publish it. Contact CRDC if you have questions.', 403);
        $out = Db::tx(function () use ($s, $id) {
            $p = self::post($id, true);
            if (!$p || $p['student_id'] !== Ctx::uid()) self::raise('That work was not found', 404);
            if (!in_array($p['status'], ['draft', 'changes_requested', 'rejected'], true)) self::raise('This work is already ' . ($p['status'] === 'submitted' ? 'waiting for approval' : $p['status']), 409);
            if (!$p['cover'] && !$p['media'] && !$p['body'] && !$p['summary'] && !self::json($p['files'])) self::raise('Add a picture or some text before submitting');
            Db::run("UPDATE student_posts SET status = 'submitted', submitted_at = UTC_TIMESTAMP(6), admin_feedback = NULL WHERE id = ?", [$id]);
            $p = self::post($id);
            self::keep($id, 'submit', 'submitted', $p);
            return $p;
        });
        Activity::log(['action' => 'student.submit', 'section' => 'students', 'entity' => 'student_posts', 'entity_id' => $id,
            'status' => $out['status'], 'detail' => ['title' => $out['title'], 'mode' => $s['publish_mode']]]);
        $who = $s['kind'] === 'artist' ? 'Artist collaborator' : 'Student collaborator';
        self::notifyModerators($who . ', work to review: ' . $out['title'], $s['display_name'] . ' submitted work for approval.', 'admin/students.html?tab=review');
        Notify::approval('student.submitted', 'Work waiting for your approval: ' . $out['title'], [[$who, $s['display_name']], ['Work', $out['title']], ['Post ID', self::code($out['no'])]], [], 'admin/students.html?tab=review', 'Open the work', 'student_posts', $id);
        Ctx::asService(fn() => Hooks::notify(Ctx::uid(), 'Submitted for approval: “' . $out['title'] . '”', self::code($out['no']) . '. CRDC will review it and write to you.', Collab::HOME . '#posts'));
        return ['post' => self::out($out)];
    }

    private static function withdraw(string $id): array
    {
        self::student(false);
        $out = Db::tx(function () use ($id) {
            $p = self::post($id, true);
            if (!$p || $p['student_id'] !== Ctx::uid()) self::raise('That work was not found', 404);
            if (!in_array($p['status'], ['submitted', 'approved', 'published'], true)) self::raise('Only submitted, approved or published work can be withdrawn', 409);
            Db::run("UPDATE student_posts SET status = 'draft' WHERE id = ?", [$id]);
            $p = self::post($id);
            self::keep($id, 'withdraw', 'draft', $p);
            return $p;
        });
        Activity::log(['action' => 'student.withdraw', 'section' => 'students', 'entity' => 'student_posts', 'entity_id' => $id, 'detail' => ['title' => $out['title']]]);
        return ['post' => self::out($out)];
    }

    private static function deletePost(string $id): array
    {
        self::student(false);
        $p = self::post($id);
        if (!$p || $p['student_id'] !== Ctx::uid()) self::raise('That work was not found', 404);
        if (in_array($p['status'], ['held', 'archived'], true)) self::raise('CRDC is keeping this work for now. Contact CRDC to have it removed.', 409);
        Db::run('DELETE FROM student_posts WHERE id = ?', [$id]);
        Activity::log(['action' => 'student.post_delete', 'section' => 'students', 'entity' => 'student_posts', 'entity_id' => $id, 'old' => ['title' => $p['title'], 'status' => $p['status']]]);
        return ['deleted' => true];
    }

    private static function history(string $id): array
    {
        Ctx::requireUser();
        $p = self::post($id);
        $staff = Ctx::can('students.view');
        if (!$p || ($p['student_id'] !== Ctx::uid() && !$staff)) self::raise('That work was not found', 404);
        $rows = Db::all('SELECT h.no, h.action, h.status, h.data, h.note, h.created_at, h.actor_id, pr.full_name FROM student_post_history h LEFT JOIN profiles pr ON pr.id = h.actor_id
            WHERE h.post_id = ? ORDER BY h.created_at DESC LIMIT 200', [$id]);
        return ['history' => array_map(fn($r) => ['code' => self::code($r['no'], 'APV'), 'action' => $r['action'], 'status' => $r['status'], 'note' => $r['note'], 'at' => Db::isoOut($r['created_at']),
            'by' => $r['actor_id'] === $p['student_id'] ? ($staff ? ($r['full_name'] ?: 'Collaborator') : 'You') : ($r['actor_id'] ? ($staff ? ($r['full_name'] ?: 'CRDC') : 'CRDC') : 'Guardian / system'),
            'data' => self::json($r['data'])], $rows)];
    }

    // ================================================================== CRDC ==
    private static function needs(string $perm): void
    {
        Ctx::requireUser();
        if (!Ctx::can($perm)) self::raise('You do not have permission to do this', 403);
    }

    private static function adminOnly(string $what): void
    {
        Ctx::requireUser();
        if (!Ctx::isAdmin()) self::raise("Only the administrator can $what", 403);
    }

    private static function staffView(array $s): array
    {
        $age = self::age($s['birth_date']);
        $o = ['user_id' => $s['user_id'], 'kind' => $s['kind'], 'slug' => $s['slug'], 'display_name' => $s['display_name'], 'institution' => $s['institution'], 'programme' => $s['programme'],
            'city' => $s['city'], 'country' => $s['country'], 'bio' => $s['bio'], 'photo' => $s['photo'], 'disciplines' => self::json($s['disciplines']), 'links' => self::json($s['links']),
            'show_institution' => (bool) $s['show_institution'], 'show_city' => (bool) $s['show_city'], 'status' => $s['status'], 'publish_mode' => $s['publish_mode'],
            'age_group' => $s['birth_date'] === null ? null : ($age < self::ADULT ? '13–17' : '18+'), 'terms_version' => $s['terms_version'], 'suspended_reason' => $s['suspended_reason'],
            'created_at' => Db::isoOut($s['created_at'])];
        // Personal details of students (and of minors' guardians) are for the administrator only.
        if (Ctx::isAdmin()) $o += ['email' => $s['email'] ?? null, 'age' => $s['birth_date'] === null ? null : $age, 'guardian_name' => $s['guardian_name'], 'guardian_email' => $s['guardian_email']];
        foreach (['published', 'submitted', 'total'] as $k) if (isset($s[$k])) $o["posts_$k"] = (int) $s[$k];
        return $o;
    }

    private static function adminList(array $b): array
    {
        self::needs('students.view');
        $where = ['1 = 1']; $args = [];
        if (!empty($b['status']) && in_array($b['status'], ['pending_guardian', 'active', 'suspended'], true)) { $where[] = 's.status = ?'; $args[] = $b['status']; }
        if (!empty($b['mode']) && in_array($b['mode'], self::MODES, true)) { $where[] = 's.publish_mode = ?'; $args[] = $b['mode']; }
        if (!empty($b['q']) && is_string($b['q'])) { $q = '%' . addcslashes(mb_substr(trim($b['q']), 0, 80), '%_\\') . '%'; $where[] = '(s.display_name LIKE ? OR s.institution LIKE ? OR u.email LIKE ?)'; array_push($args, $q, $q, $q); }
        $rows = Db::all('SELECT s.*, u.email, SUM(p.status = \'published\') AS published, SUM(p.status = \'submitted\') AS submitted, COUNT(p.id) AS total
            FROM student_profiles s JOIN users u ON u.id = s.user_id LEFT JOIN student_posts p ON p.student_id = s.user_id
            WHERE ' . implode(' AND ', $where) . ' GROUP BY s.user_id ORDER BY s.created_at DESC LIMIT 500', $args);
        return ['students' => array_map([self::class, 'staffView'], $rows), 'is_admin' => Ctx::isAdmin()];
    }

    private static function adminPosts(array $b): array
    {
        self::needs('students.view');
        $where = ["p.status <> 'draft'"]; $args = [];   // drafts stay private to the student
        if (!empty($b['status']) && is_string($b['status'])) { $where[] = 'p.status = ?'; $args[] = $b['status']; }
        if (in_array($b['who'] ?? null, ['student', 'artist'], true)) { $where[] = 's.kind = ?'; $args[] = $b['who']; }
        if (!empty($b['student_id']) && Db::isUuid($b['student_id'])) { $where[] = 'p.student_id = ?'; $args[] = $b['student_id']; }
        $rows = Db::all('SELECT p.id, p.no, p.slug, p.title, p.kind, s.kind AS who, p.discipline, p.summary, p.cover, p.status, p.admin_feedback, p.submitted_at, p.published_at, p.updated_at,
                s.display_name, s.slug AS student_slug, s.user_id AS student_id, s.publish_mode, s.status AS student_status
            FROM student_posts p JOIN student_profiles s ON s.user_id = p.student_id WHERE ' . implode(' AND ', $where) . ' ORDER BY COALESCE(p.submitted_at, p.updated_at) DESC LIMIT 500', $args);
        return ['posts' => array_map([self::class, 'out'], $rows)];
    }

    private static function adminPost(string $id): array
    {
        self::needs('students.view');
        $p = self::post($id);
        if (!$p || $p['status'] === 'draft') self::raise('That work was not found', 404);
        $s = Db::one('SELECT s.*, u.email FROM student_profiles s JOIN users u ON u.id = s.user_id WHERE s.user_id = ?', [$p['student_id']]);
        return ['post' => self::out($p), 'student' => self::staffView($s), 'card' => self::layoutOf($p), 'template' => self::template(), 'presets' => self::BG_PRESETS] + self::history($id);
    }

    private const DECISIONS = [
        // decision => [permission, from statuses, to status]
        // null: the administrator only. Staff who moderate can comment, ask for changes and reject.
        'approve' => [null, ['submitted', 'changes_requested', 'rejected'], 'published'],
        'approve_draft' => [null, ['submitted', 'changes_requested', 'rejected'], 'approved'],
        'publish' => [null, ['approved'], 'published'],
        'unpublish' => [null, ['published'], 'approved'],
        'comment' => ['students.moderate', ['submitted', 'changes_requested', 'rejected', 'approved', 'published', 'held', 'hidden'], ''],
        'request_changes' => ['students.moderate', ['submitted', 'approved', 'published'], 'changes_requested'],
        'reject' => ['students.moderate', ['submitted', 'changes_requested'], 'rejected'],
        'hide' => ['students.hide', ['published', 'held'], 'hidden'],
        'hold' => ['students.hide', ['published', 'submitted', 'hidden'], 'held'],
        'archive' => ['students.hide', ['published', 'hidden', 'held', 'rejected'], 'archived'],
        'restore' => [null, ['hidden', 'held', 'archived'], 'published'],
    ];

    private static function moderate(string $id, string $decision, mixed $feedback): array
    {
        $rule = self::DECISIONS[$decision] ?? self::raise('Unknown decision');
        if ($rule[0] === null) self::adminOnly('approve and publish work');
        else self::needs($rule[0]);
        $fb = self::text($feedback, 1000);
        if (in_array($decision, ['request_changes', 'reject', 'comment'], true) && $fb === null) self::raise($decision === 'comment' ? 'Write the comment first' : 'Tell them what to change or why');
        $out = Db::tx(function () use ($id, $decision, $rule, $fb) {
            $p = self::post($id, true);
            if (!$p || $p['status'] === 'draft') self::raise('That work was not found', 404);
            if (!in_array($p['status'], $rule[1], true)) self::raise("This work is {$p['status']}: it cannot be changed that way", 409);
            $to = $rule[2] ?: $p['status'];
            if ($decision === 'request_changes' && $p['status'] === 'published' && !Ctx::isAdmin()) self::raise('Only the administrator can take work off the website for changes. You can put it on hold if you have that permission.', 403);
            $pub = $decision === 'approve' || $decision === 'publish' || ($to === 'published' && !$p['published_at']) ? ', published_at = UTC_TIMESTAMP(6)' : '';
            Db::run("UPDATE student_posts SET status = ?, admin_feedback = ?, moderated_by = ?$pub WHERE id = ?", [$to, $fb, Ctx::uid(), $id]);
            $p2 = self::post($id);
            $code = self::keep($id, $decision, $to, $p2, $fb);
            if (in_array($decision, ['approve', 'approve_draft'], true)) Db::run('UPDATE student_posts SET approved_at = UTC_TIMESTAMP(6), approval = ? WHERE id = ?', [$code, $id]);
            return ['old' => $p, 'new' => self::post($id), 'code' => $code];
        });
        $p = $out['new'];
        Activity::log(['action' => 'student.' . $decision, 'section' => 'students', 'entity' => 'student_posts', 'entity_id' => $id,
            'old' => ['status' => $out['old']['status']], 'new' => ['status' => $p['status']], 'status' => $p['status'], 'detail' => ['title' => $p['title'], 'feedback' => $fb, 'reference' => $out['code']]]);
        $label = ['approve' => 'is approved and now published', 'approve_draft' => 'is approved. CRDC will publish it later', 'publish' => 'is now published', 'unpublish' => 'was taken off the website for now', 'comment' => 'has a comment from CRDC', 'request_changes' => 'needs some changes', 'reject' => 'was not approved', 'hide' => 'was hidden from the website',
            'hold' => 'was put on hold', 'archive' => 'was archived', 'restore' => 'is back on the website'][$decision];
        Ctx::asService(fn() => Hooks::notify($p['student_id'], '“' . $p['title'] . '” ' . $label, $fb, Collab::HOME . '#posts'));
        $email = Db::value('SELECT email FROM users WHERE id = ?', [$p['student_id']]);
        Mail::about('student.post');
        if ($email) Mail::send($email, 'Your work “' . $p['title'] . '” ' . $label,
            '<p>Your work <strong>' . Mail::esc($p['title']) . '</strong> ' . Mail::esc($label) . '.</p>' . ($fb ? '<p><em>' . nl2br(Mail::esc($fb)) . '</em></p>' : '')
            . '<p>Reference: ' . $out['code'] . ', ' . self::code($p['no']) . '</p>' . Mail::button(Mail::siteUrl(Collab::HOME . '#posts'), 'Open MY STUDIO'));
        return ['post' => self::out($p)];
    }

    private static function adminEditPost(string $id, array $data): array
    {
        self::adminOnly('edit student work');
        $out = Db::tx(function () use ($id, $data) {
            $p = self::post($id, true);
            if (!$p) self::raise('That work was not found', 404);
            $ch = self::postFields($data, $p['student_id'], $p, null);
            if ($ch) Db::updateRow('student_posts', 'id', $id, $ch);
            $p2 = self::post($id);
            self::keep($id, 'admin_edit', $p2['status'], $p2, self::text($data['note'] ?? null, 500));
            return ['old' => $p, 'new' => $p2, 'changed' => array_keys($ch)];
        });
        Activity::log(['action' => 'student.admin_edit', 'section' => 'students', 'entity' => 'student_posts', 'entity_id' => $id,
            'old' => array_intersect_key($out['old'], array_flip($out['changed'])), 'new' => array_intersect_key($out['new'], array_flip($out['changed'])), 'detail' => ['title' => $out['new']['title']]]);
        return ['post' => self::out($out['new'])];
    }

    /** The design every student under 18 gets (and every post nobody designed). Administrator only. */
    private static function setTemplate(array $layout): array
    {
        self::adminOnly('change the student post template');
        $old = self::template();
        $t = self::layoutClean($layout, null, true);
        Db::run("INSERT INTO site_settings (`key`, value) VALUES ('student_template', ?) ON DUPLICATE KEY UPDATE value = VALUES(value)", [json_encode($t, JSON_UNESCAPED_SLASHES)]);
        Activity::log(['action' => 'student.template', 'section' => 'students', 'entity' => 'site_settings', 'entity_id' => 'student_template', 'old' => $old, 'new' => $t]);
        return ['template' => $t];
    }

    private static function adminDeletePost(string $id): array
    {
        self::needs('students.delete');
        $p = self::post($id);
        if (!$p) self::raise('That work was not found', 404);
        Db::run('DELETE FROM student_posts WHERE id = ?', [$id]);
        Activity::log(['action' => 'student.admin_delete', 'section' => 'students', 'entity' => 'student_posts', 'entity_id' => $id, 'old' => ['title' => $p['title'], 'status' => $p['status'], 'student' => $p['student_id']]]);
        return ['deleted' => true];
    }

    private static function changeStudent(string $uid, array $ch, string $action, array $detail = []): array
    {
        $s = Db::isUuid($uid) ? self::profile($uid) : null;
        if (!$s) self::raise('That student was not found', 404);
        Db::updateRow('student_profiles', 'user_id', $uid, $ch);
        $after = self::profile($uid);
        Activity::log(['action' => $action, 'section' => 'students', 'entity' => 'student_profiles', 'entity_id' => $uid,
            'old' => array_intersect_key($s, $ch), 'new' => array_intersect_key($after, $ch), 'detail' => ['student' => $s['display_name']] + $detail]);
        return ['student' => self::staffView($after + ['email' => Db::value('SELECT email FROM users WHERE id = ?', [$uid])])];
    }

    private static function setMode(string $uid, string $mode): array
    {
        self::adminOnly('change a student’s publishing mode');
        if (!in_array($mode, self::MODES, true)) self::raise('Choose approval or restricted');
        return self::changeStudent($uid, ['publish_mode' => $mode], 'student.mode');
    }

    /** The collaborator account was suspended or opened again (Collab.php): the studio follows. */
    public static function hold(string $uid, bool $on, string $why): void
    {
        if ($on) Db::run("UPDATE student_profiles SET status = 'suspended', suspended_reason = ?, suspended_at = UTC_TIMESTAMP(6) WHERE user_id = ? AND status <> 'suspended'", [$why, $uid]);
        elseif (($s = self::profile($uid)) && $s['status'] === 'suspended') self::reactivate($uid);
    }

    private static function suspend(string $uid, mixed $reason): array
    {
        self::adminOnly('suspend student accounts');
        $out = self::changeStudent($uid, ['status' => 'suspended', 'suspended_reason' => self::text($reason, 500), 'suspended_at' => Db::now()], 'student.suspend');
        Ctx::asService(fn() => Hooks::notify($uid, 'Your student account was suspended', self::text($reason, 500), Collab::HOME . '#posts'));
        return $out;
    }

    private static function reactivate(string $uid): array
    {
        self::adminOnly('reactivate student accounts');
        $s = Db::isUuid($uid) ? self::profile($uid) : null;
        if (!$s) self::raise('That student was not found', 404);
        if ($s['status'] !== 'suspended') self::raise('This account is not suspended', 409);
        // A student under 18 whose guardian never approved goes back to waiting for the guardian.
        $approved = (bool) Db::value("SELECT 1 FROM student_codes WHERE user_id = ? AND purpose = 'guardian' AND status = 'approved' LIMIT 1", [$uid]);
        $to = self::age($s['birth_date']) < self::ADULT && $s['guardian_email'] && !$approved ? 'pending_guardian' : 'active';
        return self::changeStudent($uid, ['status' => $to, 'suspended_reason' => null, 'suspended_at' => null], 'student.reactivate');
    }

    private static function adminUpdateProfile(string $uid, array $d): array
    {
        self::adminOnly('edit student profiles');
        $ch = [];
        if (array_key_exists('display_name', $d)) $ch['display_name'] = self::text($d['display_name'], 120, true, 'The name');
        foreach (['institution' => 200, 'programme' => 200, 'city' => 120, 'country' => 80] as $k => $n) if (array_key_exists($k, $d)) $ch[$k] = self::text($d[$k], $n);
        if (array_key_exists('bio', $d)) $ch['bio'] = self::text($d['bio'], 2000);
        foreach (['show_institution', 'show_city'] as $k) if (array_key_exists($k, $d)) $ch[$k] = filter_var($d[$k], FILTER_VALIDATE_BOOLEAN) ? 1 : 0;
        if (!$ch) self::raise('Nothing to change');
        return self::changeStudent($uid, $ch, 'student.admin_profile');
    }

    /** May the signed-in person upload this file into their own student folder? (Storage.php) */
    public static function mayUpload(string $name): bool
    {
        $uid = Ctx::uid();
        if (!$uid || !preg_match('#^students/' . preg_quote($uid, '#') . '/[A-Za-z0-9._-]+\.(jpe?g|png|webp|gif|pdf|mp4|webm|mov)$#i', $name)) return false;
        $st = Db::value('SELECT status FROM student_profiles WHERE user_id = ?', [$uid]);
        return ($st === 'active' || $st === 'pending_guardian') && self::kindOf() !== null;
    }
}
