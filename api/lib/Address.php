<?php
// FILE #1061 · API: postal addresses (known fields only, Indian PIN code check, map location only with consent) · see docs/FILE-MAP.md
declare(strict_types=1);

namespace Crdc;

/**
 * Every saved postal address (a person's profile address, an order's shipping address) goes through Address::clean():
 *   - only known fields, plain text, with sensible lengths;
 *   - an Indian address needs a real-looking PIN code (6 digits, not starting with 0);
 *   - a map location (lat/lng) is kept only when the person ticked "save this map location" (map = true), and is never
 *     shown publicly: profiles and orders are readable by their owner and CRDC staff only (Policy).
 * The PIN code directory used to suggest localities lives in assets/data/pin (tools/build_pins.py); a suggestion is a
 * help for typing, not a verified street address, so every field stays editable.
 */
final class Address
{
    private const FIELDS = ['name' => 120, 'phone' => 40, 'email' => 255, 'line1' => 200, 'line2' => 200, 'locality' => 120, 'city' => 100,
        'district' => 100, 'state' => 100, 'postcode' => 20, 'country' => 80];

    public static function isIndia(?string $country): bool
    {
        $c = strtolower(trim((string) $country));
        return $c === '' || in_array($c, ['india', 'in', 'ind', 'bharat', 'भारत'], true);
    }

    public static function validPin(string $pin): bool
    {
        return (bool) preg_match('/^[1-9][0-9]{5}$/', $pin);
    }

    /** A clean address. $strict: refuse an Indian address whose PIN code is not 6 digits. */
    public static function clean(mixed $a, bool $strict = true): array
    {
        $a = is_string($a) ? (json_decode($a, true) ?: []) : (is_array($a) ? $a : []);
        $out = [];
        foreach (self::FIELDS as $k => $max) {
            $v = $a[$k] ?? null;
            if (!is_scalar($v) || is_bool($v)) continue;
            $v = trim(mb_substr(preg_replace('/\p{C}+/u', ' ', (string) $v), 0, $max));
            if ($v !== '') $out[$k] = $v;
        }
        if (isset($out['postcode']) && self::isIndia($out['country'] ?? null)) {
            $pin = preg_replace('/\s+/', '', $out['postcode']);
            if (!self::validPin($pin)) {
                if ($strict) throw new HttpError(400, 'Please enter a 6-digit Indian PIN code (it cannot start with 0)', '22023');
            } else $out['postcode'] = $pin;
        }
        $lat = $a['lat'] ?? null; $lng = $a['lng'] ?? null;
        $consent = ($a['map'] ?? false) === true || ($a['map'] ?? '') === 'on' || ($a['map'] ?? '') === '1';
        if ($consent && is_numeric($lat) && is_numeric($lng) && abs((float) $lat) <= 90 && abs((float) $lng) <= 180) {
            $out['lat'] = round((float) $lat, 6);
            $out['lng'] = round((float) $lng, 6);
            $out['map'] = true;
        }
        return $out;
    }
}
