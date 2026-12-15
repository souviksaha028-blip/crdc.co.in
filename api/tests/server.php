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
        if (str_contains((string) $body, 'please fail')) return ['status' => 400, 'body' => json_encode(['error' => ['message' => 'Your request was rejected by the safety system.']])];
        $head = "name=\"image\"; filename=\"image.png\"\r\nContent-Type: image/png\r\n\r\n";
        $from = strpos((string) $body, $head) + strlen($head);
        $bd = (string) preg_replace('/^.*boundary=/', '', (string) current(array_filter($headers, fn($h) => str_starts_with($h, 'Content-Type: multipart'))));
        $png = substr((string) $body, $from, strpos((string) $body, "\r\n--$bd", $from) - $from);
        return ['status' => 200, 'body' => json_encode(['data' => [['b64_json' => base64_encode($png)]]])];
    }
    if (str_contains($url, 'turnstile')) {
        parse_str((string) $body, $form);
        return ['status' => 200, 'body' => json_encode(['success' => ($form['response'] ?? '') === 'good-token'])];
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
