<?php
// FILE #1042 · API: homepage statistics counted from the database (with the administrator's adjustments) · see docs/FILE-MAP.md
declare(strict_types=1);

namespace Crdc;

/**
 * functions/v1/stats   (anyone)
 *   The "CRDC in numbers" section of the homepage. Every number is counted from the database when it is asked
 *   for: nothing is typed in or made up. The administrator (Settings → Homepage statistics, site_settings 'stats')
 *   chooses which numbers are shown, their labels and order, and may add work done before or outside the
 *   website ("add"), for example classes held before the booking system existed. Custom lines show exactly
 *   what the administrator typed. A number that comes to 0 is not shown.
 *
 *   Answer: { title, intro, items: [{ source, label, value }], counts: { source: number } }
 */
final class Stats
{
    /** What the website can count, with the label shown until the administrator changes it. */
    public const SOURCES = [
        'artworks' => 'Artworks',
        'collaborators' => 'Collaborators',
        'students' => 'Student artists',
        'student_works' => 'Student works published',
        'research_ongoing' => 'Research projects under way',
        'research_completed' => 'Research projects completed',
        'publications' => 'Publications',
        'papers' => 'Research papers',
        'classes_held' => 'Classes held',
        'courses' => 'Courses and workshops',
        'consultations' => 'Consultations completed',
    ];
    /** Shown when the administrator has not chosen yet. */
    private const DEFAULT_ITEMS = ['artworks', 'collaborators', 'students', 'research_completed', 'publications', 'classes_held'];

    public static function route(): never
    {
        Http::send(self::public());
    }

    /** Every count, straight from the tables. */
    public static function counts(): array
    {
        $n = fn(string $sql, array $a = []) => (int) Db::value($sql, $a);
        $stage = "JSON_UNQUOTE(JSON_EXTRACT(data, '$.stage'))";
        $live = "status IN ('published', 'scheduled') AND (publish_at IS NULL OR publish_at <= NOW(6))";
        return [
            'artworks' => $n("SELECT COUNT(*) FROM artworks WHERE status = 'published'"),
            'collaborators' => $n("SELECT COUNT(*) FROM collaborators WHERE status = 'published'"),
            'students' => $n("SELECT COUNT(*) FROM student_profiles s WHERE s.status = 'active' AND s.kind = 'student' AND EXISTS (SELECT 1 FROM student_posts p WHERE p.student_id = s.user_id AND p.status = 'published')"),
            'student_works' => $n("SELECT COUNT(*) FROM student_posts p JOIN student_profiles s ON s.user_id = p.student_id WHERE p.status = 'published' AND s.status = 'active' AND s.kind = 'student'"),
            'research_ongoing' => $n("SELECT COUNT(*) FROM entries WHERE collection = 'research' AND $live AND $stage = 'Ongoing'"),
            'research_completed' => $n("SELECT COUNT(*) FROM entries WHERE collection = 'research' AND $live AND $stage IN ('Completed', 'Published')"),
            'publications' => $n("SELECT COUNT(*) FROM entries WHERE collection = 'publications' AND $live"),
            'papers' => $n("SELECT COUNT(*) FROM entries WHERE collection = 'publications' AND $live AND category = 'Paper'"),
            'classes_held' => $n("SELECT COUNT(*) FROM class_sessions WHERE status = 'scheduled' AND ends_at <= NOW(6)"),
            'courses' => $n("SELECT COUNT(*) FROM courses WHERE status IN ('published', 'closed')"),
            'consultations' => $n("SELECT COUNT(*) FROM bookings WHERE status = 'completed'"),
        ];
    }

    /** The administrator's choices, checked (site_settings 'stats'). */
    public static function config(): array
    {
        $raw = Db::value("SELECT value FROM site_settings WHERE `key` = 'stats'");
        $c = is_string($raw) ? json_decode($raw, true) : null;
        $c = is_array($c) ? $c : [];
        $items = [];
        $list = is_array($c['items'] ?? null) ? $c['items'] : array_map(fn($k) => ['source' => $k, 'show' => true], self::DEFAULT_ITEMS);
        foreach (array_slice($list, 0, 24) as $it) {
            if (!is_array($it)) continue;
            $src = (string) ($it['source'] ?? '');
            if ($src !== 'custom' && !isset(self::SOURCES[$src])) continue;
            $label = trim(mb_substr((string) ($it['label'] ?? ''), 0, 80));
            $items[] = ['source' => $src, 'label' => $label !== '' ? $label : (self::SOURCES[$src] ?? ''),
                'add' => max(0, min(1000000, (int) ($it['add'] ?? 0))), 'value' => trim(mb_substr((string) ($it['value'] ?? ''), 0, 40)),
                'show' => !array_key_exists('show', $it) || filter_var($it['show'], FILTER_VALIDATE_BOOLEAN)];
        }
        return ['show' => !array_key_exists('show', $c) || filter_var($c['show'], FILTER_VALIDATE_BOOLEAN),
            'title' => trim(mb_substr((string) ($c['title'] ?? ''), 0, 120)) ?: 'CRDC in numbers',
            'intro' => trim(mb_substr((string) ($c['intro'] ?? ''), 0, 400)), 'items' => $items];
    }

    public static function public(): array
    {
        $c = self::config();
        $counts = self::counts();
        $items = [];
        if ($c['show']) foreach ($c['items'] as $it) {
            if (!$it['show']) continue;
            if ($it['source'] === 'custom') {
                if ($it['value'] === '' || $it['label'] === '') continue;
                $items[] = ['source' => 'custom', 'label' => $it['label'], 'value' => $it['value']];
                continue;
            }
            $v = $counts[$it['source']] + $it['add'];
            if ($v > 0) $items[] = ['source' => $it['source'], 'label' => $it['label'], 'value' => $v];
        }
        return ['title' => $c['title'], 'intro' => $c['intro'], 'items' => $items, 'counts' => $counts, 'sources' => self::SOURCES];
    }
}
