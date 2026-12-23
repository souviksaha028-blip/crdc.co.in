<?php
// FILE #1009 · API: database functions the pages call (.rpc) · see docs/FILE-MAP.md
declare(strict_types=1);

namespace Crdc;

final class Rpc
{
    public static function route(string $name): never
    {
        if (!in_array(Http::method(), ['POST', 'GET'], true)) throw new HttpError(405, 'Method not allowed');
        $a = Http::method() === 'POST' ? Http::json() : array_column(Http::query(), 1, 0);
        $str = fn(string $k) => is_scalar($a[$k] ?? null) ? (string) $a[$k] : '';
        $signedIn = fn() => Ctx::requireUser();
        // Booking page options (addendum C): a teacher the client chose, a demo class.
        $bookOpt = fn() => ['consultant_id' => Db::isUuid($str('p_consultant')) ? $str('p_consultant') : null, 'demo' => $str('p_demo') === 'true' || $str('p_demo') === '1'];

        $result = match ($name) {
            // visitors and signed-in users
            'get_available_slots' => Booking::availableSlots($str('p_service'), $str('p_date'), $bookOpt()),
            'get_available_dates' => Booking::availableDates($str('p_service'), $str('p_from'), $str('p_to')),
            'get_booking_calendar' => Booking::calendar($str('p_service'), $str('p_month'), $bookOpt()),
            'track_view' => self::trackView($str('p_path'), $str('p_ref'), $str('p_visitor')),
            'is_staff' => Ctx::isStaff(),
            'is_admin' => Ctx::isAdmin(),
            'has_perm' => Ctx::can($str('p')),
            'current_role_name' => Ctx::role(),
            'captcha_required' => Policy::captchaRequired(),
            // signed-in users
            'reschedule_booking' => [$signedIn(), Booking::reschedule($str('p_booking'), $str('p_start'))][1],
            'cancel_booking' => [$signedIn(), Booking::cancel($str('p_booking'), isset($a['p_reason']) ? $str('p_reason') : null)][1],
            'respond_quote' => [$signedIn(), self::respondQuote($str('p_quote'), filter_var($a['p_accept'] ?? false, FILTER_VALIDATE_BOOLEAN))][1],
            'claim_requests' => [$signedIn(), self::claimRequests()][1],
            'admin_stats' => [$signedIn(), self::adminStats((int) ($a['p_days'] ?? 30))][1],
            default => throw new HttpError(404, "Could not find the function public.$name in the schema cache", 'PGRST202'),
        };
        if ($result === null) Http::send(null, 204);
        Http::send($result);
    }

    private static function trackView(string $path, string $ref, string $visitor): mixed
    {
        Db::run('INSERT INTO page_views (path, referrer, visitor) VALUES (?, ?, ?)', [
            mb_substr($path, 0, 300) ?: '/', $ref !== '' ? mb_substr($ref, 0, 300) : null, $visitor !== '' ? mb_substr($visitor, 0, 64) : null,
        ]);
        return null;
    }

    /** respond_quote: the client accepts or declines a quotation that was sent to them. */
    private static function respondQuote(string $quoteId, bool $accept): array
    {
        return Db::tx(function () use ($quoteId, $accept) {
            $q = Db::isUuid($quoteId) ? Db::one("SELECT id FROM quotes WHERE id = ? AND user_id = ? AND status = 'sent' FOR UPDATE", [$quoteId, Ctx::uid()]) : null;
            if (!$q) throw new HttpError(400, 'Quotation not available', 'P0001');
            $row = Store::update('quotes', $q['id'], ['status' => $accept ? 'accepted' : 'declined', 'accepted_at' => $accept ? Db::isoOut(Db::now()) : null]);
            $r = Db::find('requests', 'id', $row['request_id'], true);
            if ($r) Store::update('requests', $r['id'], ['status' => $accept ? 'accepted' : 'declined', 'stage' => $accept ? 'accepted' : $r['stage']]);
            return $row;
        });
    }

    /** claim_requests: attach earlier form submissions made with the user's (confirmed) email. */
    private static function claimRequests(): int
    {
        $u = Db::one('SELECT email FROM users WHERE id = ? AND email_confirmed_at IS NOT NULL', [Ctx::uid()]);
        if (!$u || !$u['email']) return 0;
        return Db::tx(function () use ($u) {
            $n = Db::run('UPDATE requests SET user_id = ? WHERE user_id IS NULL AND email = ?', [Ctx::uid(), $u['email']])->rowCount();
            Db::run('UPDATE quotes q JOIN requests r ON q.request_id = r.id SET q.user_id = ? WHERE r.user_id = ? AND q.user_id IS NULL', [Ctx::uid(), Ctx::uid()]);
            return $n;
        });
    }

    /** admin_stats: dashboard numbers for staff with the analytics permission. */
    private static function adminStats(int $days): array
    {
        if (!Ctx::can('analytics.view')) throw new HttpError(400, 'Not permitted', 'P0001');
        $days = max(1, min(3650, $days));
        $since = Db::utc(new \DateTimeImmutable("-$days days"));
        $v = fn(string $sql, array $p = []) => (int) Db::value($sql, $p);
        $list = fn(string $sql, array $p = []) => array_map(fn($r) => ['n' => (int) $r['n']] + $r, Db::all($sql, $p));

        $byKind = [];
        foreach (Db::all('SELECT kind, COUNT(*) n FROM requests WHERE created_at >= ? GROUP BY kind', [$since]) as $r) $byKind[$r['kind']] = (int) $r['n'];

        $views = [];
        foreach (Db::all('SELECT DATE(created_at) d, COUNT(*) n FROM page_views WHERE created_at >= ? GROUP BY DATE(created_at)', [substr($since, 0, 10)]) as $r) $views[$r['d']] = (int) $r['n'];
        $rev = [];
        foreach (Db::all("SELECT DATE(paid_at) d, SUM(amount_paise) n FROM payments WHERE status = 'paid' AND paid_at >= ? GROUP BY DATE(paid_at)", [substr($since, 0, 10)]) as $r) $rev[$r['d']] = (int) $r['n'];
        $daily = [];
        $d = new \DateTimeImmutable(substr($since, 0, 10));
        $today = (new \DateTimeImmutable('now', new \DateTimeZone('UTC')))->format('Y-m-d');
        while ($d->format('Y-m-d') <= $today) {
            $k = $d->format('Y-m-d');
            $daily[] = ['d' => $k, 'views' => $views[$k] ?? 0, 'revenue' => $rev[$k] ?? 0];
            $d = $d->modify('+1 day');
        }

        return [
            'views' => $v('SELECT COUNT(*) FROM page_views WHERE created_at >= ?', [$since]),
            'visitors' => $v('SELECT COUNT(DISTINCT visitor) FROM page_views WHERE created_at >= ?', [$since]),
            'bookings' => $v("SELECT COUNT(*) FROM bookings WHERE created_at >= ? AND status IN ('confirmed','completed','pending_approval')", [$since]),
            'orders' => $v("SELECT COUNT(*) FROM orders WHERE created_at >= ? AND status IN ('paid','processing','shipped','delivered')", [$since]),
            'revenue_paise' => $v("SELECT COALESCE(SUM(amount_paise), 0) FROM payments WHERE status = 'paid' AND paid_at >= ?", [$since]),
            'requests' => $v('SELECT COUNT(*) FROM requests WHERE created_at >= ?', [$since]),
            'customers' => $v("SELECT COUNT(*) FROM profiles WHERE role = 'customer' AND deleted_at IS NULL"),
            'top_pages' => $list('SELECT path, COUNT(*) n FROM page_views WHERE created_at >= ? GROUP BY path ORDER BY n DESC LIMIT 8', [$since]),
            'top_services' => $list("SELECT service_title title, COUNT(*) n FROM bookings WHERE created_at >= ? AND status IN ('confirmed','completed') GROUP BY service_title ORDER BY n DESC LIMIT 6", [$since]),
            'top_artworks' => $list("SELECT SUBSTRING_INDEX(path, 'slug=', -1) slug, COUNT(*) n FROM page_views WHERE created_at >= ? AND path LIKE '%artwork.html?slug=%' GROUP BY slug ORDER BY n DESC LIMIT 6", [$since]),
            'requests_by_kind' => $byKind ?: new \stdClass(),
            'daily' => $daily,
        ];
    }
}
