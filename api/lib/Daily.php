<?php
// FILE #1080 · API: Daily (daily.co), the video service behind the interview room · see docs/FILE-MAP.md
declare(strict_types=1);

namespace Crdc;

/**
 * Video, sound, screen sharing and recording of the interview room run through Daily, paid by use. Everything else in
 * the room (waiting room, people, chat, portfolio, consent) is CRDC's own and works without it.
 * The key is read only here, from the settings file: 'daily' => ['api_key' => '…']. Browsers get a private room address
 * and a personal pass that can only be used for a few minutes, and only after the host let the person in.
 */
final class Daily
{
    private const API = 'https://api.daily.co/v1';
    private const PLAN = 'DAILY_PLAN';   // Daily answered: not part of the account's plan

    public static function ready(array $cfg): bool
    {
        return trim((string) ($cfg['daily']['api_key'] ?? '')) !== '';
    }

    private static function call(array $cfg, string $method, string $path, ?array $body = null): array
    {
        $r = Net::request($method, rtrim((string) ($cfg['daily']['api'] ?? self::API), '/') . $path, ['Authorization: Bearer ' . trim((string) $cfg['daily']['api_key']), 'Content-Type: application/json'],
            $body === null ? null : json_encode($body, JSON_UNESCAPED_UNICODE | JSON_UNESCAPED_SLASHES), 15);
        $out = json_decode($r['body'], true);
        $out = is_array($out) ? $out : [];
        if ($r['status'] >= 300) {
            error_log('[crdc] daily ' . $method . ' ' . $path . ': ' . $r['status'] . ' ' . mb_substr((string) ($out['info'] ?? $out['error'] ?? ''), 0, 200));
            if ($r['status'] === 400 && str_contains((string) ($out['info'] ?? ''), 'current plan')) throw new HttpError(409, 'The present Daily plan does not include this', self::PLAN);
            throw new HttpError(502, $r['status'] === 401 ? 'The video service refused the key in the server settings' : 'The video service did not answer as expected. Please try again.', 'P0001');
        }
        return $out;
    }

    /** A private room that nobody enters without a pass. @return array{name:string,url:string} */
    public static function room(array $cfg, int $until): array
    {
        $make = fn(array $more) => self::call($cfg, 'POST', '/rooms', ['name' => 'crdc-' . bin2hex(random_bytes(12)), 'privacy' => 'private', 'properties' => $more + [
            'exp' => $until, 'eject_at_room_exp' => true, 'max_participants' => 14, 'enable_screenshare' => true, 'enable_chat' => false, 'enable_prejoin_ui' => false, 'enable_knocking' => false]]);
        try {
            $r = $make(['enable_recording' => 'cloud']);
        } catch (HttpError $e) {   // a free Daily account has no recording: the interview still gets its video
            if ($e->errCode !== self::PLAN) throw $e;
            $r = $make([]);
        }
        if (empty($r['name']) || empty($r['url'])) throw new HttpError(502, 'The video service did not answer as expected. Please try again.', 'P0001');
        return ['name' => (string) $r['name'], 'url' => (string) $r['url']];
    }

    public static function pass(array $cfg, string $room, string $user, string $name, bool $host): string
    {
        $r = self::call($cfg, 'POST', '/meeting-tokens', ['properties' => ['room_name' => $room, 'user_id' => $user, 'user_name' => $name, 'is_owner' => $host, 'exp' => time() + 180]]);
        return (string) ($r['token'] ?? throw new HttpError(502, 'The video service did not answer as expected. Please try again.', 'P0001'));
    }

    public static function eject(array $cfg, string $room, string $user): void
    {
        self::call($cfg, 'POST', "/rooms/$room/eject", ['user_ids' => [$user]]);
    }

    /** Everybody still in the room is put out, and nobody can come back. */
    public static function close(array $cfg, string $room): void
    {
        self::call($cfg, 'POST', "/rooms/$room", ['properties' => ['exp' => time() + 5, 'eject_at_room_exp' => true]]);
    }

    /** Asked before anybody is asked to agree: is recording part of the Daily plan? */
    public static function allowRecording(array $cfg, string $room): void
    {
        try {
            self::call($cfg, 'POST', "/rooms/$room", ['properties' => ['enable_recording' => 'cloud']]);
        } catch (HttpError $e) {
            throw $e->errCode === self::PLAN ? new HttpError(409, 'Recording is not part of the present Daily plan. The administrator can add it in the Daily account under Billing. The interview goes on without recording.', 'P0001') : $e;
        }
    }

    public static function record(array $cfg, string $room, bool $on): void
    {
        self::call($cfg, 'POST', "/rooms/$room/recordings/" . ($on ? 'start' : 'stop'), $on ? ['type' => 'cloud'] : []);
    }

    public static function recordings(array $cfg, string $room): array
    {
        return self::call($cfg, 'GET', '/recordings?limit=100&room_name=' . rawurlencode($room))['data'] ?? [];
    }

    public static function recordingLink(array $cfg, string $id): ?string
    {
        return self::call($cfg, 'GET', '/recordings/' . rawurlencode($id) . '/access-link?valid_for_secs=3600')['download_link'] ?? null;
    }

    public static function deleteRecording(array $cfg, string $id): void
    {
        self::call($cfg, 'DELETE', '/recordings/' . rawurlencode($id));
    }
}
