<?php
// FILE #1045 · API: cities for in-person consultancy and teaching · see docs/FILE-MAP.md
declare(strict_types=1);

namespace Crdc;

/**
 * functions/v1/cities
 *   list    (anyone)        open cities and the services offered in each: { cities: [{id, name, state, note, venue?, services: [ids]}] }
 *                           with service_id: only the cities offering it
 *   admin   (pricing.view)  every city with its services
 *   save    (administrator, or pricing.manage)  { row: {id?, name, state, venue, note, open_from, open_until, is_active, sort}, services: [ids] }
 *   delete  (administrator) a city nobody has booked; otherwise close it instead
 *
 * Rule (Booking::createHold): while at least one city is open, an in-person session must be booked in an open
 * city that offers its service, on a date when that city is open. With no open city at all, in person means
 * the CRDC studio, as before.
 */
final class Cities
{
    private static function raise(string $msg, int $status = 400): never
    {
        throw new HttpError($status, $msg, 'P0001');
    }

    public static function route(): never
    {
        $b = Http::json();
        Http::send(match ((string) ($b['action'] ?? 'list')) {
            'list' => self::list(is_string($b['service_id'] ?? null) ? $b['service_id'] : null),
            'admin' => self::admin(),
            'save' => self::save($b),
            'delete' => self::delete((string) ($b['id'] ?? '')),
            default => throw new HttpError(400, 'Unknown action'),
        });
    }

    private static function servicesOf(array $ids): array
    {
        if (!$ids) return [];
        $in = implode(',', array_fill(0, count($ids), '?'));
        $out = [];
        foreach (Db::all("SELECT city_id, service_id FROM city_services WHERE city_id IN ($in)", $ids) as $r) $out[$r['city_id']][] = $r['service_id'];
        return $out;
    }

    private static function list(?string $serviceId): array
    {
        $today = (new \DateTimeImmutable('now', new \DateTimeZone('Asia/Kolkata')))->format('Y-m-d');
        $rows = Db::all('SELECT id, name, state, note, open_from, open_until FROM cities WHERE is_active = 1 AND (open_until IS NULL OR open_until >= ?) ORDER BY sort, name', [$today]);
        $svc = self::servicesOf(array_column($rows, 'id'));
        $out = [];
        foreach ($rows as $r) {
            $r['services'] = $svc[$r['id']] ?? [];
            if ($serviceId !== null && !in_array($serviceId, $r['services'], true)) continue;
            $out[] = $r;
        }
        return ['cities' => $out, 'any_open' => self::anyOpen()];
    }

    private static function admin(): array
    {
        if (!Ctx::isAdmin() && !Ctx::can('pricing.view') && !Ctx::can('pricing.manage')) self::raise('Not allowed', 403);
        $rows = Db::all('SELECT c.*, (SELECT COUNT(*) FROM bookings b WHERE b.city_id = c.id) AS bookings FROM cities c ORDER BY c.sort, c.name');
        $svc = self::servicesOf(array_column($rows, 'id'));
        foreach ($rows as &$r) { $r['services'] = $svc[$r['id']] ?? []; $r['is_active'] = (bool) $r['is_active']; $r['bookings'] = (int) $r['bookings']; }
        unset($r);
        return ['cities' => $rows, 'can_edit' => Ctx::isAdmin() || Ctx::can('pricing.manage'), 'can_delete' => Ctx::isAdmin()];
    }

    private static function text(mixed $v, int $max): ?string
    {
        $t = mb_substr(trim(is_scalar($v) ? (string) $v : ''), 0, $max);
        return $t === '' ? null : $t;
    }

    private static function date(mixed $v): ?string
    {
        $v = is_string($v) ? trim($v) : '';
        if ($v === '') return null;
        if (!preg_match('/^\d{4}-\d{2}-\d{2}$/', $v)) self::raise('Dates must look like 2027-01-31');
        return $v;
    }

    private static function save(array $b): array
    {
        if (!Ctx::isAdmin() && !Ctx::can('pricing.manage')) self::raise('You do not have permission to manage cities', 403);
        $r = is_array($b['row'] ?? null) ? $b['row'] : [];
        $id = is_string($r['id'] ?? null) && Db::isUuid($r['id']) ? $r['id'] : null;
        $old = $id ? Db::find('cities', 'id', $id) : null;
        if ($id && !$old) self::raise('City not found', 404);
        $row = [
            'name' => self::text($r['name'] ?? '', 120) ?? self::raise('Enter the city’s name'),
            'state' => self::text($r['state'] ?? '', 120), 'venue' => self::text($r['venue'] ?? '', 300), 'note' => self::text($r['note'] ?? '', 500),
            'open_from' => self::date($r['open_from'] ?? null), 'open_until' => self::date($r['open_until'] ?? null),
            'is_active' => filter_var($r['is_active'] ?? true, FILTER_VALIDATE_BOOLEAN) ? 1 : 0, 'sort' => (int) ($r['sort'] ?? 0),
        ];
        if ($row['open_from'] && $row['open_until'] && $row['open_until'] < $row['open_from']) self::raise('The closing date is before the opening date');
        $services = array_values(array_unique(array_filter(is_array($b['services'] ?? null) ? $b['services'] : [], fn($x) => is_string($x) && Db::isUuid($x))));
        if ($services) {
            $in = implode(',', array_fill(0, count($services), '?'));
            $known = array_column(Db::all("SELECT id FROM services WHERE id IN ($in) AND JSON_CONTAINS(modes, '\"in_person\"')", $services), 'id');
            if (count($known) !== count($services)) self::raise('Choose services that are offered in person');
        }
        $dup = Db::value('SELECT id FROM cities WHERE name = ? AND (state <=> ?) AND id <> ?', [$row['name'], $row['state'], $id ?? '']);
        if ($dup) self::raise('This city is already on the list');
        Db::tx(function () use (&$id, $row, $services) {
            if ($id) Db::updateRow('cities', 'id', $id, $row);
            else { $id = Db::uuid(); Db::run('INSERT INTO cities (id, name, state, venue, note, open_from, open_until, is_active, sort) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)',
                [$id, $row['name'], $row['state'], $row['venue'], $row['note'], $row['open_from'], $row['open_until'], $row['is_active'], $row['sort']]); }
            Db::run('DELETE FROM city_services WHERE city_id = ?', [$id]);
            foreach ($services as $s) Db::run('INSERT INTO city_services (city_id, service_id) VALUES (?, ?)', [$id, $s]);
        });
        Activity::log(['action' => $old ? 'city.update' : 'city.create', 'section' => 'pricing', 'entity' => 'cities', 'entity_id' => $id,
            'old' => $old ? array_intersect_key($old, $row) : null, 'new' => $row + ['services' => count($services)]]);
        return ['ok' => true, 'id' => $id];
    }

    private static function delete(string $id): array
    {
        if (!Ctx::isAdmin()) self::raise('Only the administrator deletes cities', 403);
        $c = Db::isUuid($id) ? Db::find('cities', 'id', $id) : null;
        if (!$c) self::raise('City not found', 404);
        if ((int) Db::value('SELECT COUNT(*) FROM bookings WHERE city_id = ?', [$id])) self::raise('Bookings were made in this city, so it is kept for the record. Close it instead.');
        Db::run('DELETE FROM cities WHERE id = ?', [$id]);
        Activity::log(['action' => 'city.delete', 'section' => 'pricing', 'entity' => 'cities', 'entity_id' => $id, 'old' => $c]);
        return ['ok' => true];
    }

    public static function anyOpen(): bool
    {
        return (bool) Db::value('SELECT 1 FROM cities WHERE is_active = 1 LIMIT 1');
    }

    /**
     * The city for an in-person booking of $serviceId on $localDate (Y-m-d), or null when CRDC has no open city
     * (in person then means the studio). Refuses a city that is closed, not open that day, or does not offer the service.
     */
    public static function forBooking(string $serviceId, ?string $cityId, string $localDate): ?array
    {
        if (!self::anyOpen()) return null;
        if (!$cityId || !Db::isUuid($cityId)) self::raise('Choose the city for this in-person session.');
        $c = Db::one('SELECT c.* FROM cities c JOIN city_services cs ON cs.city_id = c.id AND cs.service_id = ? WHERE c.id = ? AND c.is_active = 1', [$serviceId, $cityId]);
        if (!$c) self::raise('SLOT_UNAVAILABLE: This service is not offered in person in that city.');
        if (($c['open_from'] && $localDate < $c['open_from']) || ($c['open_until'] && $localDate > $c['open_until'])) self::raise('SLOT_UNAVAILABLE: In-person sessions in ' . $c['name'] . ' are not open on that date.');
        return $c;
    }
}
