<?php
// FILE #1013 · API helper: Razorpay (orders, payments, refunds, signatures) · see docs/FILE-MAP.md
declare(strict_types=1);

namespace Crdc;

/** Razorpay REST calls. The key secret stays on the server. */
final class Razorpay
{
    private const API = 'https://api.razorpay.com/v1';
    private static array $cfg = [];

    public static function init(array $cfg): void
    {
        self::$cfg = $cfg['razorpay'] ?? [];
    }

    public static function keyId(): string
    {
        $k = (string) (self::$cfg['key_id'] ?? '');
        if ($k === '') throw new HttpError(500, 'Server is not configured: missing Razorpay key');
        return $k;
    }

    private static function secret(string $name): string
    {
        $v = (string) (self::$cfg[$name] ?? '');
        if ($v === '') throw new HttpError(500, "Server is not configured: missing Razorpay $name");
        return $v;
    }

    private static function call(string $method, string $path, ?array $body = null): array
    {
        $res = Net::request($method, self::API . $path, [
            'Authorization: Basic ' . base64_encode(self::keyId() . ':' . self::secret('key_secret')),
            'Content-Type: application/json',
        ], $body === null ? null : json_encode($body === [] ? new \stdClass() : $body));
        $data = json_decode($res['body'], true) ?: [];
        if ($res['status'] < 200 || $res['status'] >= 300) {
            throw new HttpError(502, 'Payment gateway error: ' . ($data['error']['description'] ?? ('HTTP ' . $res['status'])));
        }
        return $data;
    }

    public static function createOrder(int $amount, string $currency, string $receipt, array $notes): array
    {
        return self::call('POST', '/orders', ['amount' => $amount, 'currency' => $currency, 'receipt' => substr($receipt, 0, 40), 'notes' => $notes]);
    }

    public static function fetchPayment(string $id): array
    {
        return self::call('GET', '/payments/' . rawurlencode($id));
    }

    public static function capturePayment(string $id, int $amount, string $currency): array
    {
        return self::call('POST', '/payments/' . rawurlencode($id) . '/capture', ['amount' => $amount, 'currency' => $currency]);
    }

    public static function refundPayment(string $id, ?int $amount = null): array
    {
        return self::call('POST', '/payments/' . rawurlencode($id) . '/refund', $amount ? ['amount' => $amount] : []);
    }

    public static function verifyCheckoutSignature(string $orderId, string $paymentId, string $signature): bool
    {
        return hash_equals(hash_hmac('sha256', "$orderId|$paymentId", self::secret('key_secret')), $signature);
    }

    public static function verifyWebhookSignature(string $rawBody, string $signature): bool
    {
        return hash_equals(hash_hmac('sha256', $rawBody, self::secret('webhook_secret')), $signature);
    }
}
