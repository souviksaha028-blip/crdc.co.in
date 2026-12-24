<?php
// FILE #1058 · API: global search for the website and the administration dashboard · see docs/FILE-MAP.md
declare(strict_types=1);

namespace Crdc;

/**
 * functions/v1/search  { q, scope: site|admin, type?, offset? }
 *
 *   scope 'site'   (anyone)  published content only: artworks, collaborators, research, publications, materials,
 *                            journal and other posts, student work and student pages, services, courses and pages.
 *                            A signed-in person also finds their OWN bookings, requests, orders, invoices and bills.
 *   scope 'admin'  (staff)   every group the caller's permissions open, drafts included, linked to the admin screens:
 *                            customers, bookings, requests & commissions, orders, payment links, bills, invoices,
 *                            course registrations, students, artworks, collaborators, content, services, courses;
 *                            staff accounts for the administrator only.
 *
 * Returns { q, groups: [{ key, label, total, items: [{ title, sub, href, image, badge }] }], types: [{ key, label }] }.
 * Without a type each group gives its first 5 results; with a type that one group gives 20 from offset.
 *
 * Addendum section 3: results respect permissions and never expose private customer, student, financial or
 * administrative records to anyone not allowed to see them. Every group decides on the server who may search it,
 * the data-API tables reuse Policy::select (the very rule that decides what the caller may read there), and only a few
 * display fields leave the server: no bank, payment, tax, identity or guardian details, no private notes.
 */
final class Search
{
    private const PER_GROUP = 5;
    private const PER_TYPE = 20;

    private static function raise(string $msg, int $code = 400): never
    {
        throw new HttpError($code, $msg, $code === 403 ? '42501' : 'P0001');
    }

    public static function route(): never
    {
        $b = Http::json();
        Http::send(self::search($b));
    }

    /* -------------------------------------------------------------- query -- */
    /** Words of the query (at most 6), each matched anywhere in any of the group's fields. */
    private static function words(string $q): array
    {
        $w = preg_split('/\s+/u', $q, -1, PREG_SPLIT_NO_EMPTY) ?: [];
        return array_slice(array_values(array_unique(array_map(fn($x) => mb_substr($x, 0, 40), $w))), 0, 6);
    }

    private static function like(string $w): string
    {
        return '%' . strtr($w, ['\\' => '\\\\', '%' => '\\%', '_' => '\\_']) . '%';
    }

    /** A text value read from a JSON column, compared without regard to case on MySQL and MariaDB alike. */
    private static function jx(string $col, string $path): string
    {
        return "CONVERT(JSON_UNQUOTE(JSON_EXTRACT($col, '$path')) USING utf8mb4) COLLATE utf8mb4_unicode_ci";
    }

    public static function search(array $b): array
    {
        $q = trim(preg_replace('/\s+/u', ' ', (string) ($b['q'] ?? '')) ?? '');
        if (mb_strlen($q) < 2) self::raise('Type at least 2 letters to search');
        if (mb_strlen($q) > 100) $q = mb_substr($q, 0, 100);
        $scope = ($b['scope'] ?? 'site') === 'admin' ? 'admin' : 'site';
        if ($scope === 'admin' && !Ctx::isStaff()) self::raise('Only CRDC staff can search the administration records', 403);

        // Visitors who are not signed in share a generous limit per address; it stops scraping, not searching.
        if (!Ctx::uid()) {
            $bucket = 'search:ip:' . (Http::clientIp() ?? '-');
            Auth::throttlePublic($bucket, 240, 300);
            Auth::attemptPublic($bucket, false);
        }

        $type = (string) ($b['type'] ?? '');
        $offset = max(0, min(1000, (int) ($b['offset'] ?? 0)));
        $words = self::words($q);
        $sources = array_filter(self::sources($scope), fn($s) => $s['allowed']);
        $types = array_map(fn($k) => ['key' => $k, 'label' => $sources[$k]['label']], array_keys($sources));
        if ($type !== '' && !isset($sources[$type])) $type = '';

        $groups = [];
        foreach ($sources as $key => $s) {
            if ($type !== '' && $key !== $type) continue;
            $limit = $type !== '' ? self::PER_TYPE : self::PER_GROUP;
            [$rows, $total] = self::run($s, $words, $q, $limit, $type !== '' ? $offset : 0);
            if (!$total) continue;
            $groups[] = ['key' => $key, 'label' => $s['label'], 'total' => $total, 'items' => array_map($s['map'], $rows)];
        }
        return ['q' => $q, 'scope' => $scope, 'type' => $type, 'offset' => $type !== '' ? $offset : 0, 'groups' => $groups, 'types' => $types];
    }

    private static function run(array $s, array $words, string $q, int $limit, int $offset): array
    {
        $where = [$s['where']]; $args = $s['args'];
        foreach ($words as $w) {
            $where[] = '(' . implode(' OR ', array_map(fn($c) => "$c LIKE ?", $s['match'])) . ')';
            foreach ($s['match'] as $_) $args[] = self::like($w);
        }
        $sql = 'FROM ' . $s['from'] . ' WHERE ' . implode(' AND ', array_map(fn($x) => "($x)", $where));
        $total = (int) Db::value("SELECT COUNT(*) $sql", $args);
        if (!$total) return [[], 0];
        $t = $s['title'];
        $rows = Db::all("SELECT {$s['select']} $sql ORDER BY ($t LIKE ?) DESC, ($t LIKE ?) DESC, $t LIMIT $limit OFFSET $offset",
            [...$args, strtr($q, ['\\' => '\\\\', '%' => '\\%', '_' => '\\_']) . '%', self::like($q)]);
        return [$rows, $total];
    }

    /** A Policy rule as SQL (null = the caller may not read the table at all). */
    private static function policy(string $table): ?array
    {
        $p = Policy::select($table);
        return $p ? [$p[0] === '' ? '1=1' : $p[0], $p[1]] : null;
    }

    private static function src(string $label, bool $allowed, string $from, ?array $where, array $match, string $title, string $select, callable $map): array
    {
        return ['label' => $label, 'allowed' => $allowed && $where !== null, 'from' => $from, 'where' => $where[0] ?? '1=0', 'args' => $where[1] ?? [],
            'match' => $match, 'title' => $title, 'select' => $select, 'map' => $map];
    }

    private static function item(?string $title, ?string $sub, string $href, ?string $image = null, ?string $badge = null): array
    {
        $clip = fn($v, $n) => $v === null || $v === '' ? null : mb_substr(trim(strip_tags(html_entity_decode((string) $v, ENT_QUOTES | ENT_HTML5))), 0, $n);
        return ['title' => $clip($title, 140) ?: 'Untitled', 'sub' => $clip($sub, 200), 'href' => $href, 'image' => $image ?: null, 'badge' => $badge];
    }

    private static function lbl(mixed $v): string
    {
        return ucfirst(str_replace('_', ' ', (string) $v));
    }

    private static function money(mixed $paise): string
    {
        return '₹' . number_format(((int) $paise) / 100, 2);
    }

    private static function date(mixed $v): string
    {
        return $v ? substr((string) Db::isoOut((string) $v), 0, 10) : '';
    }

    /* ------------------------------------------------------------ sources -- */
    private static function sources(string $scope): array
    {
        return $scope === 'admin' ? self::adminSources() : self::siteSources();
    }

    /** Where each published entry lives on the website. */
    private const ENTRY_PAGES = ['journal' => 'post.html?slug=', 'research' => 'research-project.html?slug=', 'concepts' => 'concept.html?slug=',
        'faqs' => 'faq.html', 'material_list' => 'materials.html#catalogue'];
    private const ENTRY_LABELS = ['journal' => 'Daily Journal', 'research' => 'Research', 'concepts' => 'Concept', 'publications' => 'Publication',
        'material_list' => 'Material', 'exhibitions' => 'Exhibition', 'encyclopedia' => 'Encyclopedia', 'interviews' => 'Interview', 'library' => 'Library',
        'timeline' => 'Timeline', 'faqs' => 'FAQ', 'gallery' => 'Gallery', 'commissions' => 'Commission', 'posts' => 'Post'];

    private static function entryHref(array $r): string
    {
        $c = (string) $r['collection'];
        if ($c !== 'material_list' && !empty($r['cat_slug'])) return 'topic.html?c=' . rawurlencode((string) $r['cat_slug']) . '&p=' . rawurlencode((string) $r['slug']);
        $p = self::ENTRY_PAGES[$c] ?? ($c . '.html');
        return str_ends_with($p, '=') ? $p . rawurlencode((string) $r['slug']) : $p;
    }

    private static function siteSources(): array
    {
        $uid = Ctx::uid();
        $artPublic = "a.status = 'published' AND (a.collaborator_id IS NULL OR a.collaborator_id IN (SELECT c2.id FROM collaborators c2 WHERE c2.status = 'published' AND c2.art_public = 1))";
        $entryPublic = "e.status IN ('published','scheduled') AND COALESCE(e.publish_at, e.created_at) <= UTC_TIMESTAMP(6)";
        $students = "p.status = 'published' AND s.status = 'active'";
        $s = [];

        $s['artworks'] = self::src('Artworks', true, 'artworks a', [$artPublic, []],
            ['a.title', 'a.artist', 'a.medium', 'a.material', 'a.series', 'a.category', 'a.concept', 'a.description', 'a.year'], 'a.title',
            'a.slug, a.title, a.artist, a.year, a.medium, a.images',
            function ($r) {
                $img = Artworks::coverSrc(Artworks::redact(['images' => Artworks::images($r['images'])])['images']);
                return self::item($r['title'], implode(' · ', array_filter([$r['artist'], $r['medium'], $r['year']])), 'artwork.html?slug=' . rawurlencode($r['slug']), $img, 'Artwork');
            });
        $s['collaborators'] = self::src('Collaborators', true, 'collaborators c', ["c.status = 'published'", []],
            ['c.name', 'c.profession', 'c.organisation', 'c.location', 'c.biography', 'c.description'], 'c.name',
            'c.slug, c.name, c.profession, c.organisation, c.location, c.photo',
            fn($r) => self::item($r['name'], implode(' · ', array_filter([$r['profession'], $r['organisation'], $r['location']])), 'collaborator.html?slug=' . rawurlencode($r['slug']), $r['photo'], 'Collaborator'));
        $s['research'] = self::src('Research', true, 'entries e LEFT JOIN site_categories sc ON sc.id = e.category_id', [$entryPublic . " AND e.collection = 'research'", []],
            ['e.title', 'e.subtitle', 'e.summary', 'e.tags', 'e.body'], 'e.title',
            'e.collection, e.slug, e.title, e.subtitle, e.summary, e.cover, sc.slug AS cat_slug',
            fn($r) => self::item($r['title'], $r['subtitle'] ?: $r['summary'], self::entryHref($r), $r['cover'], 'Research'));
        $s['publications'] = self::src('Publications', true, 'entries e LEFT JOIN site_categories sc ON sc.id = e.category_id', [$entryPublic . " AND e.collection = 'publications'", []],
            ['e.title', 'e.subtitle', 'e.summary', 'e.tags', 'e.body'], 'e.title',
            'e.collection, e.slug, e.title, e.subtitle, e.summary, e.cover, sc.slug AS cat_slug',
            fn($r) => self::item($r['title'], $r['subtitle'] ?: $r['summary'], self::entryHref($r), $r['cover'], 'Publication'));
        $s['materials'] = self::src('Materials', true, 'entries e LEFT JOIN site_categories sc ON sc.id = e.category_id', [$entryPublic . " AND e.collection = 'material_list'", []],
            ['e.title', 'e.subtitle', 'e.summary', 'e.tags', 'e.body'], 'e.title',
            'e.collection, e.slug, e.title, e.subtitle, e.summary, e.cover, sc.slug AS cat_slug',
            fn($r) => self::item($r['title'], $r['subtitle'] ?: $r['summary'], 'materials.html#catalogue', $r['cover'], 'Material'));
        $s['posts'] = self::src('Journal & other posts', true, 'entries e LEFT JOIN site_categories sc ON sc.id = e.category_id',
            [$entryPublic . " AND e.collection NOT IN ('research','publications','material_list')", []],
            ['e.title', 'e.subtitle', 'e.summary', 'e.tags', 'e.body'], 'e.title',
            'e.collection, e.slug, e.title, e.subtitle, e.summary, e.cover, sc.slug AS cat_slug, sc.title AS cat_title',
            fn($r) => self::item($r['title'], $r['subtitle'] ?: $r['summary'], self::entryHref($r), $r['cover'], $r['cat_title'] ?: (self::ENTRY_LABELS[$r['collection']] ?? 'Post')));
        $s['student_work'] = self::src('Student work', true, 'student_posts p JOIN student_profiles s ON s.user_id = p.student_id', [$students, []],
            ['p.title', 'p.summary', 'p.discipline', 'p.medium', 'p.kind', 'p.tags', 's.display_name'], 'p.title',
            'p.slug, p.title, p.kind, p.discipline, p.year, p.cover, s.display_name, s.kind AS who',
            fn($r) => self::item($r['title'], implode(' · ', array_filter([$r['display_name'], $r['discipline'] ?: $r['kind'], $r['year']])), 'student-work.html?slug=' . rawurlencode($r['slug']), $r['cover'], $r['who'] === 'artist' ? 'Artist collaborator' : 'Student work'));
        // A student's public page: only what the student chose to show (institution and city each have a switch).
        $s['students'] = self::src('Students', true, 'student_profiles s',
            ["s.status = 'active' AND EXISTS (SELECT 1 FROM student_posts p WHERE p.student_id = s.user_id AND p.status = 'published')", []],
            ['s.display_name', 's.programme', 'CASE WHEN s.show_institution = 1 THEN s.institution END', 'CASE WHEN s.show_city = 1 THEN s.city END'], 's.display_name',
            's.slug, s.display_name, s.kind AS who, s.programme, s.photo, CASE WHEN s.show_institution = 1 THEN s.institution END AS inst, CASE WHEN s.show_city = 1 THEN s.city END AS city',
            fn($r) => self::item($r['display_name'], implode(' · ', array_filter([$r['programme'], $r['inst'], $r['city']])), 'student.html?slug=' . rawurlencode($r['slug']), $r['photo'], $r['who'] === 'artist' ? 'Artist collaborator' : 'Student'));
        $s['services'] = self::src('Services & classes', true, 'services v LEFT JOIN service_categories g ON g.slug = v.category',
            ['v.is_active = 1 AND (g.id IS NULL OR g.is_active = 1)', []],
            ['v.title', 'v.summary', 'v.body', 'g.title'], 'v.title',
            'v.slug, v.title, v.summary, v.image, g.title AS cat',
            fn($r) => self::item($r['title'], $r['cat'] ? $r['cat'] . ' · ' . $r['summary'] : $r['summary'], 'service.html?slug=' . rawurlencode($r['slug']), $r['image'], 'Service'));
        $s['courses'] = self::src('Courses', true, 'courses k', ["k.status IN ('published','closed')", []],
            ['k.title', 'k.category', 'k.summary'], 'k.title',
            'k.slug, k.title, k.category, k.summary, k.image, k.starts_on, k.status',
            fn($r) => self::item($r['title'], implode(' · ', array_filter([$r['category'], $r['starts_on'] ? 'Starts ' . self::date($r['starts_on']) : null])), 'education.html#' . rawurlencode($r['slug']), $r['image'], $r['status'] === 'closed' ? 'Closed' : 'Course'));
        $s['pages'] = self::src('Pages', true, 'site_categories sc', ["sc.status = 'published'", []],
            ['sc.title', 'sc.nav_note', 'sc.description'], 'sc.title',
            'sc.slug, sc.title, sc.nav_note, sc.description, sc.href, sc.collection',
            fn($r) => self::item($r['title'], $r['nav_note'] ?: $r['description'],
                $r['collection'] === 'material_list' ? 'materials.html#catalogue' : ($r['href'] && !preg_match('/^(javascript|data):/i', (string) $r['href']) ? $r['href'] : 'topic.html?c=' . rawurlencode($r['slug'])), null, 'Page'));

        // A signed-in person's own records: theirs only, whatever else their account may do.
        $mine = $uid !== null;
        $s['my_bookings'] = self::src('Your bookings', $mine, 'bookings b', ["b.user_id = ? AND b.status <> 'draft'", [$uid]],
            ['b.code', 'b.service_title'], 'b.service_title', 'b.code, b.service_title, b.starts_at, b.status',
            fn($r) => self::item($r['service_title'], trim($r['code'] . ' · ' . self::date($r['starts_at'])), 'customer/bookings.html', null, self::lbl($r['status'])));
        $s['my_requests'] = self::src('Your requests', $mine, 'requests r', ['r.user_id = ?', [$uid]],
            ['r.code', 'r.subject', 'r.kind'], 'r.subject', 'r.code, r.kind, r.subject, r.status',
            fn($r) => self::item($r['subject'] ?: ucfirst((string) $r['kind']) . ' request', $r['code'], 'customer/requests.html', null, self::lbl($r['status'])));
        $s['my_orders'] = self::src('Your orders', $mine, 'orders o', ["o.user_id = ? AND o.status <> 'expired'", [$uid]],
            ['o.code'], 'o.code', 'o.code, o.status, o.total_paise, o.created_at',
            fn($r) => self::item('Order ' . $r['code'], self::money($r['total_paise']) . ' · ' . self::date($r['created_at']), 'customer/orders.html', null, self::lbl($r['status'])));
        $s['my_invoices'] = self::src('Your invoices', $mine, 'invoices i', ['i.user_id = ?', [$uid]],
            ['i.number', 'i.purpose'], 'i.number', 'i.id, i.number, i.purpose, i.total_paise, i.issued_at',
            fn($r) => self::item('Invoice ' . $r['number'], self::money($r['total_paise']) . ' · ' . self::date($r['issued_at']), 'customer/invoice.html?id=' . rawurlencode($r['id']), null, 'Invoice'));
        $s['my_bills'] = self::src('Your bills', $mine, 'bills x', ["x.user_id = ? AND x.status <> 'draft' AND x.number IS NOT NULL", [$uid]],
            ['x.number'], 'x.number', 'x.id, x.number, x.total_paise, x.bill_date',
            fn($r) => self::item('Bill ' . $r['number'], self::money($r['total_paise']) . ' · ' . self::date($r['bill_date']), 'customer/invoice.html?bill=' . rawurlencode($r['id']), null, 'Bill'));
        return $s;
    }

    private static function adminSources(): array
    {
        $can = fn(string ...$p) => Ctx::isAdmin() || array_reduce($p, fn($c, $x) => $c || Ctx::can($x), false);
        $s = [];

        $s['customers'] = self::src('Customers', $can('customers.view'), 'profiles u', ["u.role = 'customer' AND u.deleted_at IS NULL", []],
            ['u.full_name', 'u.email', 'u.phone', 'u.first_name', 'u.last_name'], 'COALESCE(u.full_name, u.email)',
            'u.id, u.full_name, u.email, u.created_at',
            fn($r) => self::item($r['full_name'] ?: $r['email'], $r['email'], 'admin/customers.html?id=' . rawurlencode($r['id']), null, 'Customer'));
        $s['staff'] = self::src('Staff', Ctx::isAdmin(), 'profiles u', ["u.role <> 'customer'", []],
            ['u.full_name', 'u.email', 'u.designation', 'u.staff_type'], 'COALESCE(u.full_name, u.email)',
            'u.full_name, u.email, u.designation, u.role, u.is_active',
            fn($r) => self::item($r['full_name'] ?: $r['email'], implode(' · ', array_filter([$r['designation'] ?: $r['role'], $r['email']])), 'admin/people.html', null, (string) $r['is_active'] === '0' ? 'Switched off' : 'Staff'));
        $bk = self::policy('bookings');
        $s['bookings'] = self::src('Bookings', $bk !== null && $can('bookings.view', 'calendar.view', 'bookings.custom'), 'bookings', $bk,
            ['code', 'customer_name', 'customer_email', 'customer_phone', 'service_title'], 'service_title',
            'id, code, kind, customer_name, service_title, starts_at, status',
            fn($r) => self::item(trim(($r['customer_name'] ?: 'Client') . ' — ' . $r['service_title']), trim($r['code'] . ' · ' . self::date($r['starts_at'])),
                ($r['kind'] === 'custom' ? 'admin/custom-booking.html?id=' : 'admin/bookings.html?id=') . rawurlencode($r['id']), null, self::lbl($r['status'])));
        $s['requests'] = self::src('Requests & commissions', $can('requests.view'), 'requests', ['1=1', []],
            ['code', 'name', 'email', 'phone', 'subject', 'kind'], 'COALESCE(subject, name)',
            'id, code, kind, name, subject, status, created_at',
            fn($r) => self::item(($r['subject'] ?: ucfirst((string) $r['kind']) . ' request'), trim(($r['name'] ?? '') . ' · ' . $r['code'] . ' · ' . ucfirst((string) $r['kind'])), 'admin/requests.html?id=' . rawurlencode($r['id']), null, self::lbl($r['status'])));
        $s['orders'] = self::src('Orders', $can('orders.view'), 'orders o LEFT JOIN profiles u ON u.id = o.user_id', ["o.status <> 'expired'", []],
            ['o.code', 'u.full_name', 'u.email'], 'o.code',
            'o.id, o.code, o.status, o.total_paise, o.created_at, u.full_name',
            fn($r) => self::item('Order ' . $r['code'], implode(' · ', array_filter([$r['full_name'], self::money($r['total_paise']), self::date($r['created_at'])])), 'admin/orders.html?id=' . rawurlencode($r['id']), null, self::lbl($r['status'])));
        $s['paylinks'] = self::src('Payment links', $can('paylinks.view'), 'payment_links', ['1=1', []],
            ['code', 'customer_name', 'customer_email', 'title'], 'title',
            'code, title, customer_name, amount_paise, status',
            fn($r) => self::item($r['title'], implode(' · ', array_filter([$r['customer_name'], $r['code'], self::money($r['amount_paise'])])), 'admin/paylinks.html', null, self::lbl($r['status'])));
        $s['bills'] = self::src('Bills', $can('billing.view'), 'bills', ['1=1', []],
            ['number', self::jx('customer', '$.name'), self::jx('customer', '$.email'), self::jx('customer', '$.gstin')], 'COALESCE(number, ' . self::jx('customer', '$.name') . ')',
            'id, number, kind, status, bill_date, total_paise, ' . self::jx('customer', '$.name') . ' AS cname',
            fn($r) => self::item(($r['number'] ? 'Bill ' . $r['number'] : 'Draft bill') . ($r['cname'] ? ' — ' . $r['cname'] : ''), implode(' · ', array_filter([$r['kind'] === 'gst' ? 'GST' : 'Non-GST', self::money($r['total_paise']), self::date($r['bill_date'])])), 'admin/bills.html?id=' . rawurlencode($r['id']), null, self::lbl($r['status'])));
        $inv = self::policy('invoices');
        $s['invoices'] = self::src('Invoices', $inv !== null && $can('orders.view', 'bookings.view', 'requests.view', 'courses.manage', 'paylinks.view'), 'invoices', $inv,
            ['number', self::jx('billed_to', '$.name'), self::jx('billed_to', '$.email')], 'number',
            'id, number, purpose, total_paise, issued_at, ' . self::jx('billed_to', '$.name') . ' AS bname',
            fn($r) => self::item('Invoice ' . $r['number'] . ($r['bname'] ? ' — ' . $r['bname'] : ''), implode(' · ', [ucfirst((string) $r['purpose']), self::money($r['total_paise']), self::date($r['issued_at'])]), 'customer/invoice.html?id=' . rawurlencode($r['id']), null, 'Invoice'));
        $s['registrations'] = self::src('Course registrations', $can('courses.view', 'courses.manage'), 'course_registrations g LEFT JOIN courses k ON k.id = g.course_id', ['1=1', []],
            ['g.code', 'g.name', 'g.email', 'k.title'], 'g.name', 'g.code, g.name, g.status, k.title',
            fn($r) => self::item(trim(($r['name'] ?: 'Registration') . ' — ' . ($r['title'] ?? '')), $r['code'], 'admin/courses.html', null, self::lbl($r['status'])));
        $s['students'] = self::src('Students', $can('students.view'), 'student_profiles s LEFT JOIN profiles u ON u.id = s.user_id', ['1=1', []],
            ['s.display_name', 's.institution', 's.programme', 's.city', 'u.email'], 's.display_name',
            's.display_name, s.institution, s.programme, s.status',
            fn($r) => self::item($r['display_name'], implode(' · ', array_filter([$r['programme'], $r['institution']])), 'admin/students.html?tab=students&q=' . rawurlencode((string) $r['display_name']), null, self::lbl($r['status'])));
        $s['student_work'] = self::src('Student work', $can('students.view'), 'student_posts p JOIN student_profiles s ON s.user_id = p.student_id', ['1=1', []],
            ['p.title', 'p.summary', 'p.discipline', 'p.tags', 's.display_name'], 'p.title',
            'p.id, p.title, p.status, p.cover, s.display_name',
            fn($r) => self::item($r['title'], $r['display_name'], 'admin/students.html?id=' . rawurlencode($r['id']), $r['cover'], self::lbl($r['status'])));
        $s['artworks'] = self::src('Artworks', Ctx::canAny('artworks'), 'artworks', self::policy('artworks'),
            ['title', 'artist', 'medium', 'series', 'category', 'year'], 'title',
            'id, title, artist, year, status',
            fn($r) => self::item($r['title'], implode(' · ', array_filter([$r['artist'], $r['year']])), 'admin/artworks.html?open=' . rawurlencode($r['id']), null, self::lbl($r['status'])));
        $s['collaborators'] = self::src('Collaborators', Ctx::canAny('collaborators'), 'collaborators', self::policy('collaborators'),
            ['name', 'profession', 'organisation', 'location'], 'name',
            'id, name, profession, organisation, photo, status',
            fn($r) => self::item($r['name'], implode(' · ', array_filter([$r['profession'], $r['organisation']])), 'admin/collaborators.html?open=' . rawurlencode($r['id']), $r['photo'], self::lbl($r['status'])));
        $en = self::policy('entries');
        $s['content'] = self::src('Research, journal & content', Ctx::canAny('content') || Ctx::canAny('research') || Ctx::canAny('journal'), 'entries', $en,
            ['title', 'subtitle', 'summary', 'tags'], 'title',
            'id, collection, title, status, category_id',
            function ($r) {
                $c = (string) $r['collection'];
                $href = match (true) {
                    $c === 'research' => 'admin/research.html?id=',
                    $c === 'journal' => 'admin/journal.html?id=',
                    !empty($r['category_id']) => 'admin/content.html?cat=' . rawurlencode((string) $r['category_id']) . '&id=',
                    default => 'admin/content.html?c=' . rawurlencode($c) . '&id=',
                };
                return self::item($r['title'], self::ENTRY_LABELS[$c] ?? ucfirst(str_replace('_', ' ', $c)), $href . rawurlencode($r['id']), null, self::lbl($r['status']));
            });
        $s['services'] = self::src('Services & classes', Ctx::canAny('pricing'), 'services', self::policy('services'),
            ['title', 'summary'], 'title', 'title, summary, is_active',
            fn($r) => self::item($r['title'], $r['summary'], 'admin/pricing.html', null, (string) $r['is_active'] === '1' ? 'Active' : 'Hidden'));
        $s['courses'] = self::src('Courses', Ctx::canAny('courses'), 'courses', self::policy('courses'),
            ['title', 'category', 'summary'], 'title', 'id, title, category, starts_on, status',
            fn($r) => self::item($r['title'], implode(' · ', array_filter([$r['category'], self::date($r['starts_on'])])), 'admin/courses.html?open=' . rawurlencode($r['id']), null, self::lbl($r['status'])));
        return $s;
    }
}
