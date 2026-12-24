<?php
// FILE #1020 · API test server: index.php with a fake Razorpay and fake Turnstile · see docs/FILE-MAP.md
// Used only by api/tests/run.sh (php -S ... api/tests/server.php). Never deployed (.htaccess blocks tests/).
declare(strict_types=1);

namespace Crdc;

if (PHP_SAPI !== 'cli-server') { http_response_code(404); exit; }

$_SERVER['SCRIPT_NAME'] = '/api/index.php';
require dirname(__DIR__) . '/index.php';

$cfg = require getenv('CRDC_CONFIG');
$state = $cfg['test_state_file'];

// Fake Razorpay: orders are remembered in a file; a payment "pay_<order suffix>" is authorized for the order amount.
Net::$fake = function (string $method, string $url, array $headers, ?string $body) use ($state): array {
    $db = is_file($state) ? json_decode((string) file_get_contents($state), true) : ['orders' => [], 'refunds' => 0];
    $save = function () use (&$db, $state) { file_put_contents($state, json_encode($db)); };
    $b = $body ? (json_decode($body, true) ?? []) : [];
    if (str_contains($url, '/images/edits')) {   // fake image AI: answers with the picture it was sent
        if (!in_array('Authorization: Bearer sk-test', $headers, true)) return ['status' => 401, 'body' => json_encode(['error' => ['message' => 'bad key']])];
        if (str_contains((string) $body, 'no credit please')) return ['status' => 429, 'body' => json_encode(['error' => ['message' => 'You have no credits remaining. Add credits to continue using the API.', 'code' => 'credit_balance_exhausted']])];
        if (str_contains((string) $body, 'please fail')) return ['status' => 400, 'body' => json_encode(['error' => ['message' => 'Your request was rejected by the safety system.']])];
        $head = "name=\"image\"; filename=\"image.png\"\r\nContent-Type: image/png\r\n\r\n";
        $from = strpos((string) $body, $head) + strlen($head);
        $bd = (string) preg_replace('/^.*boundary=/', '', (string) current(array_filter($headers, fn($h) => str_starts_with($h, 'Content-Type: multipart'))));
        $png = substr((string) $body, $from, strpos((string) $body, "\r\n--$bd", $from) - $from);
        return ['status' => 200, 'body' => json_encode(['data' => [['b64_json' => base64_encode($png)]]])];
    }
    if (str_contains($url, 'api.anthropic.com/v1/messages')) {   // fake Claude: proposes a design, and tries a few things it must not do
        if (!in_array('x-api-key: sk-ant-test', $headers, true) || !in_array('anthropic-version: 2026-10-21', $headers, true)) return ['status' => 401, 'body' => json_encode(['type' => 'error', 'error' => ['type' => 'authentication_error', 'message' => 'bad key']])];
        if (($b['model'] ?? '') !== 'claude-opus-5-5' || ($b['output_config']['format']['type'] ?? '') !== 'json_schema' || ($b['fallbacks'] ?? '') !== 'default') return ['status' => 400, 'body' => json_encode(['type' => 'error', 'error' => ['message' => 'unexpected request']])];
        $msg = (string) ($b['messages'][0]['content'] ?? '');
        if (str_contains($msg, 'please refuse')) return ['status' => 200, 'body' => json_encode(['content' => [], 'stop_reason' => 'refusal'])];
        preg_match('/Current homepage design:\n(.*?)\n\nRequest from/s', $msg, $m);
        $d = json_decode($m[1] ?? '{}', true) ?: [];
        $d['theme']['colors'] = ['bg' => '#f6f1e7', 'heading' => '#101a3a', 'button_bg' => '#9c7c3c', 'text' => 'url(evil)'];
        $d['theme']['heading_font'] = 'serif';
        foreach ($d['sections'] as &$s) { $s['style']['pad_top'] = 8; $s['locked'] = false; }
        unset($s);
        $d['sections'] = array_values(array_filter($d['sections'], fn($s) => ($s['key'] ?? '') !== 'works'));   // "deletes" a homepage section
        array_unshift($d['sections'], ['id' => 'ai-intro', 'type' => 'text', 'content' => ['eyebrow' => 'Welcome', 'title' => 'An elegant museum of materials', 'size' => 'display']],
            ['id' => 'ai-pic', 'type' => 'image', 'content' => ['src' => 'https://images.example.com/invented.jpg', 'title' => 'Invented picture']],
            ['id' => 'ai-html', 'type' => 'html', 'content' => ['html' => '<script>alert(1)</script>']]);
        $text = json_encode(['summary' => 'An elegant, museum-like homepage in ivory, navy and gold.', 'design_json' => json_encode($d)]);
        return ['status' => 200, 'body' => json_encode(['content' => [['type' => 'thinking', 'thinking' => ''], ['type' => 'text', 'text' => $text]], 'stop_reason' => 'end_turn'])];
    }
    if (str_contains($url, 'api.openai.com/v1/responses')) {   // fake GPT: proposes a design (same tricks as the fake Claude)
        if (!in_array('Authorization: Bearer sk-test', $headers, true)) return ['status' => 401, 'body' => json_encode(['error' => ['message' => 'bad key']])];
        $fmt = $b['text']['format'] ?? [];
        if (($b['model'] ?? '') !== 'gpt-6.3-astra' || ($fmt['type'] ?? '') !== 'json_schema' || ($fmt['strict'] ?? false) !== true || ($b['input'][0]['role'] ?? '') !== 'system') return ['status' => 400, 'body' => json_encode(['error' => ['message' => 'unexpected request']])];
        $msg = (string) ($b['input'][1]['content'] ?? '');
        if (str_contains($msg, 'please refuse')) return ['status' => 200, 'body' => json_encode(['status' => 'completed', 'output' => [['type' => 'message', 'content' => [['type' => 'refusal', 'refusal' => 'I can’t help with that.']]]]])];
        preg_match('/Current homepage design:\n(.*?)\n\nRequest from/s', $msg, $m);
        $d = json_decode($m[1] ?? '{}', true) ?: [];
        $d['theme']['colors'] = ['bg' => '#0d1530', 'heading' => '#f6f1e7', 'text' => 'expression(evil)'];
        $d['sections'] = array_values(array_filter($d['sections'], fn($s) => ($s['key'] ?? '') !== 'works'));
        array_unshift($d['sections'], ['id' => 'gpt-intro', 'type' => 'text', 'content' => ['title' => 'A quiet museum of materials']],
            ['id' => 'gpt-pic', 'type' => 'image', 'content' => ['src' => 'https://images.example.com/gpt.jpg']]);
        $text = json_encode(['summary' => 'A darker, calmer homepage proposed by GPT.', 'design_json' => json_encode($d)]);
        return ['status' => 200, 'body' => json_encode(['status' => 'completed', 'output' => [['type' => 'reasoning', 'summary' => []], ['type' => 'message', 'content' => [['type' => 'output_text', 'text' => $text]]]]])];
    }
    if (str_starts_with($url, 'https://api.daily.co/v1/')) {   // fake Daily: rooms, passes and recordings of the interview room
        if (!in_array('Authorization: Bearer test-key', $headers, true)) return ['status' => 401, 'body' => '{"error":"authentication-error"}'];
        $path = (string) parse_url($url, PHP_URL_PATH);
        parse_str((string) parse_url($url, PHP_URL_QUERY), $q);
        $ok = fn(array $o = []) => ['status' => 200, 'body' => json_encode((object) $o)];
        $db['daily_log'][] = [$method, substr($path, 3), $b];
        $db['daily'] ??= [];
        $r = $ok();
        if (empty($db['daily_paid']) && preg_match('#^POST /v1/rooms(/|$)#', "$method $path") && isset($b['properties']['enable_recording'])) $r = ['status' => 400, 'body' => '{"error":"invalid-request-error","info":"property \'enable_recording\' cannot be set to that value with your current plan"}'];
        elseif ("$method $path" === 'POST /v1/rooms') $r = ($b['privacy'] ?? '') === 'private' && ($b['properties']['exp'] ?? 0) > time() ? $ok(['name' => $b['name'], 'url' => 'https://crdc.daily.co/' . $b['name']]) : ['status' => 400, 'body' => '{"info":"not private"}'];
        elseif ($path === '/v1/meeting-tokens') $r = $ok(['token' => 'tok-' . $b['properties']['user_id'] . (($b['properties']['is_owner'] ?? false) ? '-owner' : '')]);
        elseif (preg_match('#^/v1/rooms/([\w-]+)/recordings/start$#', $path, $m)) $db['daily'][] = ['id' => 'rec' . bin2hex(random_bytes(4)), 'room_name' => $m[1], 'start_ts' => time(), 'status' => 'finished', 'duration' => 65];
        elseif ("$method $path" === 'GET /v1/recordings') { $l = array_values(array_filter($db['daily'], fn($x) => $x['room_name'] === ($q['room_name'] ?? ''))); $r = $ok(['total_count' => count($l), 'data' => $l]); }
        elseif (str_ends_with($path, '/access-link')) $r = $ok(['download_link' => 'https://example.com/interview.mp4', 'expires' => time() + 3600]);
        elseif ($method === 'DELETE') $db['daily'] = array_values(array_filter($db['daily'], fn($x) => $x['id'] !== basename($path)));
        $save();
        return $r;
    }
    if (str_contains($url, 'turnstile')) {
        parse_str((string) $body, $form);
        $r = (string) ($form['response'] ?? '');
        return ['status' => 200, 'body' => json_encode($r === 'good-token' ? ['success' => true] : ['success' => false, 'error-codes' => [$r === 'used-token' ? 'timeout-or-duplicate' : 'invalid-input-response']])];
    }
    if ($method === 'POST' && str_ends_with($url, '/orders')) {
        $id = 'order_' . bin2hex(random_bytes(7));
        $db['orders'][$id] = ['amount' => $b['amount'], 'currency' => $b['currency']];
        $save();
        return ['status' => 200, 'body' => json_encode(['id' => $id, 'amount' => $b['amount'], 'currency' => $b['currency'], 'status' => 'created'])];
    }
    if (preg_match('#/payments/pay_([a-f0-9]+)(/capture|/refund)?$#', $url, $m)) {
        $oid = 'order_' . $m[1];
        $o = $db['orders'][$oid] ?? null;
        if (!$o) return ['status' => 404, 'body' => json_encode(['error' => ['description' => 'not found']])];
        if (($m[2] ?? '') === '/refund') {
            $db['refunds']++;
            $save();
            return ['status' => 200, 'body' => json_encode(['id' => 'rfnd_' . $db['refunds'], 'amount' => $b['amount'] ?? $o['amount'], 'status' => 'processed'])];
        }
        $status = ($m[2] ?? '') === '/capture' ? 'captured' : 'authorized';
        return ['status' => 200, 'body' => json_encode(['id' => 'pay_' . $m[1], 'order_id' => $oid, 'amount' => $o['amount'], 'currency' => $o['currency'], 'status' => $status, 'method' => 'upi'])];
    }
    return ['status' => 500, 'body' => json_encode(['error' => ['description' => "unexpected fake call $method $url"]])];
};

serve($cfg);
