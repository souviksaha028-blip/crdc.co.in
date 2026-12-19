<?php
// FILE #1038 · API: AI Image Assistant of the Creative Editor (real image-editing AI, usage log, monthly limit) · see docs/FILE-MAP.md
declare(strict_types=1);

namespace Crdc;

/**
 * functions/v1/ai — the AI Image Assistant.
 *
 *   status    is the AI set up, which model, how many requests this month and the limit
 *   edit      send the picture being edited (and, optionally, a mask of the selected area) with the
 *             person's instruction to the image AI; the answer is saved as a NEW file in the Media
 *             Library (originals/YYYY-MM/ai-…png) and returned for preview. Nothing else changes:
 *             the original upload is never touched, and the editor only adds the result as a layer
 *             when the person chooses "Apply".
 *   applied   the person used the result (kept in the library)
 *   discard   the person did not want it: the generated file is deleted again (if unused)
 *   limit     administrator: change the monthly limit
 *   history   administrator: the latest requests, who made them and what they asked
 *
 * The API key lives only in the server settings file (crdc-config.php, outside public_html):
 *   'ai' => ['api_key' => 'sk-…', 'image_model' => 'gpt-image-2.6-sunburst', 'quality' => 'medium', 'monthly_limit' => 50]
 * Without a key every call answers "not configured" and nothing is sent anywhere.
 */
final class Ai
{
    private const URL = 'https://api.openai.com/v1/images/edits';
    private const MAX_BYTES = 12 * 1024 * 1024;
    private static array $cfg = [];

    public static function route(array $cfg): never
    {
        self::$cfg = is_array($cfg['ai'] ?? null) ? $cfg['ai'] : [];
        Ctx::requireUser();
        if (!Ctx::isStaff()) throw new HttpError(403, 'Only CRDC staff can use the AI Image Assistant', '42501');
        $b = Http::json();
        Http::send(match ((string) ($b['action'] ?? '')) {
            'status' => self::status(),
            'edit' => self::edit($b),
            'applied' => self::mark((string) ($b['job_id'] ?? ''), 'applied'),
            'discard' => self::discard((string) ($b['job_id'] ?? '')),
            'limit' => self::setLimit($b['limit'] ?? null),
            'history' => self::history(),
            default => throw new HttpError(400, 'Unknown action'),
        });
    }

    // ------------------------------------------------------------ state --
    private static function allowed(): bool
    {
        return Ctx::isAdmin() || (Ctx::can('media.ai') && Ctx::can('media.image'));
    }

    private static function configured(): bool
    {
        return trim((string) (self::$cfg['api_key'] ?? '')) !== '';
    }

    private static function model(): string
    {
        $m = trim((string) (self::$cfg['image_model'] ?? ''));
        return preg_match('/^[a-z0-9][a-z0-9._-]{1,58}$/i', $m) ? $m : 'gpt-image-2.6-sunburst';
    }

    private static function limit(): int
    {
        $set = Db::value("SELECT value FROM counters WHERE name = 'ai:monthly_limit'");
        if ($set !== null && $set !== false) return (int) $set;
        return max(0, (int) (self::$cfg['monthly_limit'] ?? 50));
    }

    /** Requests this calendar month (India time) that reached the AI service. Failed requests are not counted. */
    private static function used(): int
    {
        $start = (new \DateTimeImmutable('first day of this month 00:00', new \DateTimeZone('Asia/Kolkata')))->setTimezone(new \DateTimeZone('UTC'))->format('Y-m-d H:i:s');
        return (int) Db::value("SELECT COUNT(*) FROM ai_jobs WHERE kind = 'image_edit' AND created_at >= ? AND status <> 'error'", [$start]);
    }

    private static function status(): array
    {
        return [
            'configured' => self::configured(), 'allowed' => self::allowed(), 'admin' => Ctx::isAdmin(),
            'provider' => 'openai', 'model' => self::configured() ? self::model() : null,
            'used' => self::used(), 'limit' => self::limit(),
        ];
    }

    // ------------------------------------------------------------- edit --
    private static function edit(array $b): array
    {
        if (!self::allowed()) throw new HttpError(403, 'You do not have permission to use the AI Image Assistant. Ask the administrator for "AI Image Assistant" in Creative Editor & Media Library.', '42501');
        if (!self::configured()) throw new HttpError(503, 'AI is not configured yet. The administrator needs to add an image AI key to the server settings.', 'AI_NOT_CONFIGURED');
        $prompt = trim((string) ($b['prompt'] ?? ''));
        if (mb_strlen($prompt) < 3) throw new HttpError(400, 'Describe the change you want', 'P0001');
        if (mb_strlen($prompt) > 4000) throw new HttpError(400, 'The instruction is too long (4,000 characters at most)', 'P0001');
        $image = self::png($b['image'] ?? null, 'picture');
        $mask = isset($b['mask']) && $b['mask'] !== null && $b['mask'] !== '' ? self::png($b['mask'], 'selection') : null;
        if ($mask && ($mask['w'] !== $image['w'] || $mask['h'] !== $image['h'])) throw new HttpError(400, 'The selection does not match the picture', 'P0001');

        // The limit is checked and the request recorded inside one lock, so two people cannot both take the last one.
        $jobId = Db::uuid();
        $model = self::model();
        Db::tx(function () use ($jobId, $model, $prompt, $mask) {
            Db::run("INSERT IGNORE INTO counters (name, value) VALUES ('ai:lock', 0)");
            Db::run("SELECT value FROM counters WHERE name = 'ai:lock' FOR UPDATE");
            $limit = self::limit();
            if (self::used() >= $limit) throw new HttpError(429, "The monthly AI limit ($limit requests) has been reached. The administrator can raise it.", 'AI_LIMIT');
            Db::run("INSERT INTO ai_jobs (id, user_id, provider, model, prompt, masked, status) VALUES (?,?,?,?,?,?, 'ok')",
                [$jobId, Ctx::uid(), 'openai', $model, $prompt, $mask ? 1 : 0]);
        });

        $t0 = microtime(true);
        try {
            $png = self::callOpenAi($model, $prompt, $image, $mask);
        } catch (HttpError $e) {
            Db::run("UPDATE ai_jobs SET status = 'error', error = ?, seconds = ? WHERE id = ?", [mb_substr($e->getMessage(), 0, 500), round(microtime(true) - $t0, 1), $jobId]);
            Activity::log(['action' => 'ai.image_edit', 'section' => 'media', 'entity' => 'ai_jobs', 'entity_id' => $jobId, 'outcome' => 'failed', 'detail' => ['prompt' => mb_substr($prompt, 0, 300), 'error' => $e->getMessage()]]);
            throw $e;
        }
        $info = @getimagesizefromstring($png);
        if (!$info) {
            Db::run("UPDATE ai_jobs SET status = 'error', error = 'unreadable image' WHERE id = ?", [$jobId]);
            throw new HttpError(502, 'The AI service answered with an image that could not be read. Please try again.');
        }

        // Save the answer as a new file in the Media Library. The picture that was sent is not stored.
        $rel = 'originals/' . gmdate('Y-m') . '/ai-' . base_convert((string) time(), 10, 36) . '-' . bin2hex(random_bytes(3)) . '.png';
        $file = Storage::localPath('media', $rel);
        $dir = dirname($file);
        if (!is_dir($dir) && !@mkdir($dir, 0750, true) && !is_dir($dir)) throw new HttpError(500, 'Could not save the AI result');
        if (file_put_contents($file, $png) !== strlen($png)) throw new HttpError(500, 'Could not save the AI result');
        @chmod($file, 0640);
        $assetId = Db::uuid();
        $name = 'AI · ' . mb_substr($prompt, 0, 80);
        Db::run("INSERT INTO media_assets (id, bucket, path, url, kind, mime, size_bytes, width, height, name, title, section, recipe, role, uploaded_by)
                 VALUES (?, 'media', ?, ?, 'image', 'image/png', ?, ?, ?, ?, ?, 'ai', ?, 'original', ?)", [
            $assetId, $rel, Storage::publicUrlFor($rel), strlen($png), $info[0], $info[1], $name, $name,
            json_encode(['ai' => ['job' => $jobId, 'provider' => 'openai', 'model' => $model, 'prompt' => $prompt, 'masked' => (bool) $mask]], JSON_UNESCAPED_UNICODE | JSON_UNESCAPED_SLASHES), Ctx::uid(),
        ]);
        Db::run('UPDATE ai_jobs SET result_id = ?, width = ?, height = ?, seconds = ? WHERE id = ?', [$assetId, $info[0], $info[1], round(microtime(true) - $t0, 1), $jobId]);
        Activity::log(['action' => 'ai.image_edit', 'section' => 'media', 'entity' => 'ai_jobs', 'entity_id' => $jobId,
            'detail' => ['prompt' => mb_substr($prompt, 0, 300), 'model' => $model, 'masked' => (bool) $mask, 'asset' => $assetId]]);
        return [
            'job_id' => $jobId, 'asset_id' => $assetId, 'url' => Storage::publicUrlFor($rel), 'width' => $info[0], 'height' => $info[1],
            'model' => $model, 'used' => self::used(), 'limit' => self::limit(),
        ];
    }

    /** A PNG sent by the editor as base64 (or a data: address). Returns bytes and size. */
    private static function png(mixed $v, string $what): array
    {
        if (!is_string($v) || $v === '') throw new HttpError(400, "The $what is missing", 'P0001');
        if (str_starts_with($v, 'data:')) $v = substr($v, (int) strpos($v, ',') + 1);
        $bytes = base64_decode($v, true);
        if ($bytes === false || strlen($bytes) > self::MAX_BYTES) throw new HttpError(400, "The $what is too large or not readable", 'P0001');
        $info = @getimagesizefromstring($bytes);
        if (!$info || $info[2] !== IMAGETYPE_PNG) throw new HttpError(400, "The $what must be a PNG image", 'P0001');
        if ($info[0] < 16 || $info[1] < 16 || $info[0] > 4096 || $info[1] > 4096) throw new HttpError(400, "The $what has an unsupported size", 'P0001');
        return ['bytes' => $bytes, 'w' => $info[0], 'h' => $info[1]];
    }

    /** Output size: same proportions as the picture (GPT Image 2 accepts any size in steps of 16), else "auto". */
    private static function size(string $model, int $w, int $h): string
    {
        if (!str_starts_with($model, 'gpt-image-2')) return 'auto';
        $max = max(512, min(2048, (int) (self::$cfg['max_side'] ?? 1536)));
        $ratio = max(1 / 3, min(3, $w / $h));
        if ($ratio >= 1) { $W = $max; $H = $max / $ratio; } else { $H = $max; $W = $max * $ratio; }
        $r16 = fn(float $x) => max(256, (int) (round($x / 16) * 16));
        $W = $r16($W); $H = $r16($H);
        return $W . 'x' . $H;
    }

    private static function callOpenAi(string $model, string $prompt, array $image, ?array $mask): string
    {
        $boundary = '----crdc' . bin2hex(random_bytes(8));
        $fields = ['model' => $model, 'prompt' => $prompt, 'n' => '1', 'size' => self::size($model, $image['w'], $image['h'])];
        $q = (string) (self::$cfg['quality'] ?? 'medium');
        if (in_array($q, ['low', 'medium', 'high', 'auto'], true)) $fields['quality'] = $q;
        $body = '';
        foreach ($fields as $k => $v) $body .= "--$boundary\r\nContent-Disposition: form-data; name=\"$k\"\r\n\r\n$v\r\n";
        $body .= "--$boundary\r\nContent-Disposition: form-data; name=\"image\"; filename=\"image.png\"\r\nContent-Type: image/png\r\n\r\n" . $image['bytes'] . "\r\n";
        if ($mask) $body .= "--$boundary\r\nContent-Disposition: form-data; name=\"mask\"; filename=\"mask.png\"\r\nContent-Type: image/png\r\n\r\n" . $mask['bytes'] . "\r\n";
        $body .= "--$boundary--\r\n";
        @set_time_limit(240);
        $res = Net::request('POST', (string) (self::$cfg['base_url'] ?? self::URL), [
            'Authorization: Bearer ' . trim((string) self::$cfg['api_key']),
            "Content-Type: multipart/form-data; boundary=$boundary",
        ], $body, 200);
        $out = json_decode($res['body'], true);
        if ($res['status'] < 200 || $res['status'] >= 300) {
            $msg = is_array($out) ? (string) ($out['error']['message'] ?? '') : '';
            error_log('[crdc] AI image edit failed: HTTP ' . $res['status'] . ' ' . mb_substr($msg ?: $res['body'], 0, 300));
            $nice = match (true) {
                $res['status'] === 401 => 'The AI key in the server settings was refused. The administrator needs to check it.',
                $res['status'] === 403 && str_contains($msg, 'verif') => 'OpenAI asks for your organisation to be verified before it allows image editing (OpenAI Settings > Organization > Verify).',
                $res['status'] === 403 && str_contains($msg, 'does not have access to model') => 'Your OpenAI account cannot use the image model yet. Add credit in OpenAI Billing, or allow the model under the project’s Limits.',
                $res['status'] === 403 => 'OpenAI refused the request: ' . mb_substr($msg !== '' ? $msg : 'access denied', 0, 300),
                $res['status'] === 429 && (str_contains($msg, 'credit') || str_contains($msg, 'quota') || str_contains($msg, 'billing')) => 'The AI account has no credit left. The administrator needs to add credit (OpenAI or Claude billing page), then try again.',
                $res['status'] === 429 => 'The AI service is busy or the account has no credit left. Try again later.',
                $res['status'] === 400 && $msg !== '' => 'The AI service could not do this: ' . mb_substr($msg, 0, 300),
                default => 'The AI service did not answer correctly (' . $res['status'] . '). Try again in a moment.',
            };
            throw new HttpError(502, $nice, 'AI_FAILED');
        }
        $b64 = is_array($out) ? ($out['data'][0]['b64_json'] ?? null) : null;
        $png = is_string($b64) ? base64_decode($b64, true) : false;
        if ($png === false || $png === '') throw new HttpError(502, 'The AI service did not return a picture. Try again, or describe the change differently.', 'AI_FAILED');
        return $png;
    }

    // -------------------------------------------------- after a preview --
    private static function job(string $id): array
    {
        $j = Db::isUuid($id) ? Db::one('SELECT * FROM ai_jobs WHERE id = ?', [$id]) : null;
        if (!$j) throw new HttpError(404, 'AI request not found');
        if ($j['user_id'] !== Ctx::uid() && !Ctx::isAdmin()) throw new HttpError(403, 'This is another person’s AI request', '42501');
        return $j;
    }

    private static function mark(string $id, string $status): array
    {
        $j = self::job($id);
        if ($j['status'] === 'ok') Db::run('UPDATE ai_jobs SET status = ? WHERE id = ?', [$status, $id]);
        return ['ok' => true];
    }

    private static function discard(string $id): array
    {
        $j = self::job($id);
        if ($j['status'] !== 'ok') return ['ok' => true];
        $deleted = false;
        $a = $j['result_id'] ? Db::one('SELECT * FROM media_assets WHERE id = ?', [$j['result_id']]) : null;
        if ($a && !Media::usage($a['path']) && !Db::value('SELECT 1 FROM media_assets WHERE original_id = ? OR parent_id = ? LIMIT 1', [$a['id'], $a['id']])) {
            @unlink(Storage::localPath('media', $a['path']));
            Db::run('DELETE FROM media_assets WHERE id = ?', [$a['id']]);
            $deleted = true;
        }
        Db::run("UPDATE ai_jobs SET status = 'discarded', result_id = ? WHERE id = ?", [$deleted ? null : $j['result_id'], $id]);
        return ['ok' => true, 'deleted' => $deleted];
    }

    // ---------------------------------------------------- administrator --
    private static function setLimit(mixed $v): array
    {
        if (!Ctx::isAdmin()) throw new HttpError(403, 'Only the administrator can change the AI limit', '42501');
        if (!is_numeric($v) || (int) $v < 0 || (int) $v > 100000) throw new HttpError(400, 'Enter a number of requests per month (0 turns the AI off)', 'P0001');
        $old = self::limit();
        Db::run("INSERT INTO counters (name, value) VALUES ('ai:monthly_limit', ?) ON DUPLICATE KEY UPDATE value = VALUES(value)", [(int) $v]);
        Activity::log(['action' => 'ai.limit', 'section' => 'media', 'entity' => 'settings', 'entity_id' => 'ai', 'old' => ['monthly_limit' => $old], 'new' => ['monthly_limit' => (int) $v]]);
        return self::status();
    }

    private static function history(): array
    {
        if (!Ctx::isAdmin()) throw new HttpError(403, 'Only the administrator can see every AI request', '42501');
        $rows = Db::all('SELECT j.id, j.kind, j.model, j.prompt, j.masked, j.status, j.error, j.result_id, j.seconds, j.created_at, p.full_name, p.email
                         FROM ai_jobs j LEFT JOIN profiles p ON p.id = j.user_id ORDER BY j.created_at DESC LIMIT 100');
        return ['jobs' => array_map(fn($r) => ['created_at' => Db::isoOut($r['created_at']), 'masked' => (bool) $r['masked']] + $r, $rows)] + self::status();
    }
}
