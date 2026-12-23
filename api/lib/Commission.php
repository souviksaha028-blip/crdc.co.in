<?php
// FILE #1044 · API: the commission portal (private project record, history, public portfolio) · see docs/FILE-MAP.md
declare(strict_types=1);

namespace Crdc;

/**
 * functions/v1/commission — the private record of a commission, kept apart from the public portfolio.
 *   get        (requests.view)    the project record and its full history (request, quotations, payments, stages, updates)
 *   save       (requests.status)  client details, project description, reference pictures (private), finished pictures
 *   portfolio  (administrator, or content.create)  make or refresh a DRAFT portfolio entry (collection 'commissions')
 *              from the finished pictures and a public description. Nothing private is copied: no name, email, phone,
 *              price, reference picture or note. It appears on the website only after it is published in Content.
 *
 * requests.project (JSON, staff only):
 *   { client: {organisation, address, city, notes}, description, reference: [{path, name}], finished: [{src, caption}],
 *     portfolio_id }
 * Reference pictures are private uploads under requests/<request id>/; finished pictures are Media Library pictures.
 */
final class Commission
{
    private static function raise(string $msg, int $status = 400): never
    {
        throw new HttpError($status, $msg, 'P0001');
    }

    public static function route(): never
    {
        $b = Http::json();
        Ctx::requireUser();
        Http::send(match ((string) ($b['action'] ?? '')) {
            'get' => self::get((string) ($b['id'] ?? '')),
            'save' => self::save((string) ($b['id'] ?? ''), $b),
            'portfolio' => self::portfolio((string) ($b['id'] ?? ''), $b),
            default => throw new HttpError(400, 'Unknown action'),
        });
    }

    private static function request(string $id): array
    {
        $r = Db::isUuid($id) ? Db::find('requests', 'id', $id) : null;
        if (!$r) self::raise('Request not found', 404);
        if (!in_array($r['kind'], ['commission', 'conservation'], true)) self::raise('Only commissions and conservation requests have a project record');
        return $r;
    }

    public static function project(array $r): array
    {
        $p = is_array($r['project'] ?? null) ? $r['project'] : (is_string($r['project'] ?? null) ? (json_decode($r['project'], true) ?: []) : []);
        return [
            'client' => array_merge(['organisation' => '', 'address' => '', 'city' => '', 'notes' => ''], is_array($p['client'] ?? null) ? $p['client'] : []),
            'description' => (string) ($p['description'] ?? ''),
            'reference' => is_array($p['reference'] ?? null) ? array_values($p['reference']) : [],
            'finished' => is_array($p['finished'] ?? null) ? array_values($p['finished']) : [],
            'portfolio_id' => $p['portfolio_id'] ?? null,
        ];
    }

    private static function get(string $id): array
    {
        if (!Ctx::isAdmin() && !Ctx::can('requests.view')) self::raise('Not allowed', 403);
        $r = self::request($id);
        $p = self::project($r);
        $portfolio = $p['portfolio_id'] ? Db::one('SELECT id, slug, title, status, updated_at FROM entries WHERE id = ?', [$p['portfolio_id']]) : null;
        return ['project' => $p, 'portfolio' => $portfolio, 'history' => self::history($r),
            'can_save' => Ctx::isAdmin() || Ctx::can('requests.status'), 'can_publish' => Ctx::isAdmin() || Ctx::can('content.create')];
    }

    /** Everything that happened to this request, newest first. */
    public static function history(array $r): array
    {
        $out = [['at' => $r['created_at'], 'what' => 'Request received', 'by' => $r['name']]];
        $quotes = Db::all('SELECT id, number, status, total_paise, created_at, sent_at, accepted_at FROM quotes WHERE request_id = ?', [$r['id']]);
        foreach ($quotes as $q) {
            $out[] = ['at' => $q['created_at'], 'what' => 'Quotation ' . $q['number'] . ' drafted (' . Mail::rupees((int) $q['total_paise']) . ')', 'by' => ''];
            if ($q['sent_at']) $out[] = ['at' => $q['sent_at'], 'what' => 'Quotation ' . $q['number'] . ' sent to the client', 'by' => ''];
            if ($q['accepted_at']) $out[] = ['at' => $q['accepted_at'], 'what' => 'Quotation ' . $q['number'] . ' accepted', 'by' => $r['name']];
        }
        $qids = array_column($quotes, 'id');
        if ($qids) {
            $in = implode(',', array_fill(0, count($qids), '?'));
            foreach (Db::all("SELECT amount_paise, part, status, created_at FROM quote_payments WHERE quote_id IN ($in)", $qids) as $p) {
                $out[] = ['at' => $p['created_at'], 'what' => 'Payment receipt (' . $p['part'] . ', ' . Mail::rupees((int) $p['amount_paise']) . '): ' . $p['status'], 'by' => ''];
            }
        }
        foreach (Db::all('SELECT title, stage, created_at FROM request_updates WHERE request_id = ?', [$r['id']]) as $u) {
            $out[] = ['at' => $u['created_at'], 'what' => 'Progress update' . ($u['title'] ? ': ' . $u['title'] : ''), 'by' => ''];
        }
        $ids = array_merge([$r['id']], $qids);
        $in = implode(',', array_fill(0, count($ids), '?'));
        foreach (Db::all("SELECT action, actor_name, new_value, created_at FROM audit_log WHERE entity_id IN ($in) AND outcome = 'ok' ORDER BY created_at DESC LIMIT 200", $ids) as $a) {
            $nv = json_decode((string) ($a['new_value'] ?? ''), true);
            $extra = is_array($nv) ? implode(', ', array_map(fn($k, $v) => $k . ': ' . (is_scalar($v) ? (string) $v : '…'), array_keys(array_intersect_key($nv, array_flip(['status', 'stage']))), array_intersect_key($nv, array_flip(['status', 'stage'])))) : '';
            $out[] = ['at' => $a['created_at'], 'what' => $a['action'] . ($extra !== '' ? ' (' . $extra . ')' : ''), 'by' => (string) ($a['actor_name'] ?? '')];
        }
        usort($out, fn($a, $b) => strcmp((string) $b['at'], (string) $a['at']));
        return array_map(fn($e) => ['at' => Db::isoOut((string) $e['at'])] + $e, $out);
    }

    private static function text(mixed $v, int $max): string
    {
        return mb_substr(trim(is_scalar($v) ? (string) $v : ''), 0, $max);
    }

    private static function save(string $id, array $b): array
    {
        if (!Ctx::isAdmin() && !Ctx::can('requests.status')) self::raise('You do not have permission to update requests', 403);
        $r = self::request($id);
        $old = self::project($r);
        $c = is_array($b['client'] ?? null) ? $b['client'] : [];
        $ref = [];
        foreach (is_array($b['reference'] ?? null) ? $b['reference'] : [] as $f) {
            $path = is_array($f) ? (string) ($f['path'] ?? '') : '';
            if (!str_starts_with($path, 'requests/' . $r['id'] . '/') || str_contains($path, '..') || strlen($path) > 300) self::raise('Reference pictures are kept in this request\'s private folder');
            $ref[] = ['path' => $path, 'name' => self::text($f['name'] ?? basename($path), 200)];
        }
        $fin = [];
        foreach (is_array($b['finished'] ?? null) ? $b['finished'] : [] as $f) {
            $src = is_array($f) ? trim((string) ($f['src'] ?? '')) : (is_string($f) ? trim($f) : '');
            if ($src === '') continue;
            if (strlen($src) > 1000 || !preg_match('#^(https?://|/|assets/|media/|storage/)#i', $src)) self::raise('A finished picture must come from the Media Library');
            $fin[] = ['src' => $src, 'caption' => self::text(is_array($f) ? ($f['caption'] ?? '') : '', 500)];
        }
        if (count($ref) > 40 || count($fin) > 60) self::raise('Too many pictures');
        $new = [
            'client' => ['organisation' => self::text($c['organisation'] ?? '', 200), 'address' => self::text($c['address'] ?? '', 1000), 'city' => self::text($c['city'] ?? '', 120), 'notes' => self::text($c['notes'] ?? '', 5000)],
            'description' => self::text($b['description'] ?? '', 20000),
            'reference' => $ref, 'finished' => $fin, 'portfolio_id' => $old['portfolio_id'],
        ];
        Activity::watch('requests', $r['id']);
        Db::run('UPDATE requests SET project = ? WHERE id = ?', [json_encode($new, JSON_UNESCAPED_UNICODE | JSON_UNESCAPED_SLASHES), $r['id']]);
        Activity::log(['action' => 'commission.save', 'section' => 'requests', 'entity' => 'requests', 'entity_id' => $r['id'],
            'detail' => ['reference' => count($ref), 'finished' => count($fin), 'description' => $new['description'] !== '']]);
        return ['ok' => true, 'project' => $new];
    }

    /** A draft portfolio entry with only what may be public. Published from Admin → Content → Commission Portfolio. */
    private static function portfolio(string $id, array $b): array
    {
        if (!Ctx::isAdmin() && !Ctx::can('content.create')) self::raise('You do not have permission to add to the portfolio', 403);
        $r = self::request($id);
        if ($r['kind'] !== 'commission') self::raise('Only commissions go in the commission portfolio');
        $p = self::project($r);
        if (!in_array($r['status'], ['completed', 'closed'], true) && ($r['stage'] ?? null) !== 'delivered') self::raise('Only completed commissions go in the portfolio');
        if (!$p['finished']) self::raise('Add pictures of the finished work first');
        $title = self::text($b['title'] ?? '', 200);
        if ($title === '') self::raise('Give the work a title for the portfolio');
        $summary = self::text($b['summary'] ?? '', 1000);
        $data = ['year' => self::text($b['year'] ?? substr((string) $r['created_at'], 0, 4), 10), 'medium' => self::text($b['medium'] ?? '', 200),
            'size' => self::text($b['size'] ?? '', 120), 'credit' => self::text($b['credit'] ?? '', 200)];
        $body = $p['description'] !== '' ? '<p>' . nl2br(htmlspecialchars($p['description'], ENT_QUOTES), false) . '</p>' : null;
        $cover = $p['finished'][0]['src'];
        $gallery = array_slice($p['finished'], 1);
        $existing = $p['portfolio_id'] ? Db::one('SELECT id, status FROM entries WHERE id = ?', [$p['portfolio_id']]) : null;
        if ($existing && $existing['status'] !== 'draft') self::raise('This work is already in the portfolio. Change it in Content → Commission Portfolio.', 409);
        if ($existing) {
            Db::run('UPDATE entries SET title = ?, summary = ?, body = ?, cover = ?, gallery = ?, data = ? WHERE id = ?',
                [$title, $summary, $body, $cover, json_encode($gallery, JSON_UNESCAPED_SLASHES | JSON_UNESCAPED_UNICODE), json_encode($data, JSON_UNESCAPED_UNICODE), $existing['id']]);
            $eid = $existing['id'];
        } else {
            $base = trim((string) preg_replace('/[^a-z0-9]+/', '-', strtolower($title)), '-') ?: 'commission';
            $slug = substr($base, 0, 100); $n = 2;
            while (Db::value("SELECT 1 FROM entries WHERE collection = 'commissions' AND slug = ?", [$slug])) $slug = substr($base, 0, 95) . '-' . $n++;
            $eid = Db::uuid();
            Db::run("INSERT INTO entries (id, collection, slug, title, summary, body, cover, gallery, tags, data, status, author_id) VALUES (?, 'commissions', ?, ?, ?, ?, ?, ?, '[]', ?, 'draft', ?)",
                [$eid, $slug, $title, $summary, $body, $cover, json_encode($gallery, JSON_UNESCAPED_SLASHES | JSON_UNESCAPED_UNICODE), json_encode($data, JSON_UNESCAPED_UNICODE), Ctx::uid()]);
            $p['portfolio_id'] = $eid;
            Db::run('UPDATE requests SET project = ? WHERE id = ?', [json_encode($p, JSON_UNESCAPED_UNICODE | JSON_UNESCAPED_SLASHES), $r['id']]);
        }
        Activity::log(['action' => 'commission.portfolio', 'section' => 'requests', 'entity' => 'requests', 'entity_id' => $r['id'], 'new' => ['entry' => $eid, 'title' => $title]]);
        return ['ok' => true, 'id' => $eid];
    }
}
