<?php
// FILE #1047 · API: a small PDF writer (A4 pages, Helvetica text, lines, boxes) for invoices · see docs/FILE-MAP.md
declare(strict_types=1);

namespace Crdc;

/**
 * Enough of PDF 1.4 to print an invoice without a library: the standard
 * Helvetica fonts (no embedding), text in Windows-1252, lines and filled boxes.
 * Coordinates are points from the TOP-left corner of an A4 page (595 x 842).
 * The rupee sign is not in the standard fonts, so amounts print as "Rs.".
 */
final class Pdf
{
    public const W = 595.28;
    public const H = 841.89;

    private array $pages = [];
    private string $cur = '';

    private const HELV = [278,278,355,556,556,889,667,191,333,333,389,584,278,333,278,278,556,556,556,556,556,556,556,556,556,556,278,278,584,584,584,556,1015,667,667,722,722,667,611,778,722,278,500,667,556,833,722,778,667,778,722,667,611,722,667,944,667,667,611,278,278,278,469,556,333,556,556,500,556,556,278,556,556,222,222,500,222,833,556,556,556,556,333,500,278,556,500,722,500,500,500,334,260,334,584];
    private const BOLD = [278,333,474,556,556,889,722,238,333,333,389,584,278,333,278,278,556,556,556,556,556,556,556,556,556,556,333,333,584,584,584,611,975,722,722,722,722,667,611,778,722,278,556,722,611,833,722,778,667,778,722,667,611,722,667,944,667,667,611,333,278,333,584,556,333,556,611,556,611,556,333,611,611,278,278,556,278,889,611,611,611,611,389,556,333,611,556,778,556,556,500,389,280,389,584];

    public function __construct()
    {
        $this->addPage();
    }

    public function addPage(): void
    {
        if ($this->cur !== '') $this->pages[] = $this->cur;
        $this->cur = "0.2 w\n";
    }

    /** UTF-8 to the font's Windows-1252; characters it lacks become close ASCII. */
    public static function enc(string $s): string
    {
        $s = str_replace(['₹', "\u{00A0}", "\u{2009}", "\u{202F}"], ['Rs.', ' ', ' ', ' '], $s);
        $out = @iconv('UTF-8', 'Windows-1252//TRANSLIT//IGNORE', $s);
        return $out === false ? preg_replace('/[^\x20-\x7E]/', '?', $s) : $out;
    }

    public static function width(string $s, float $size, bool $bold = false): float
    {
        $w = 0;
        $t = $bold ? self::BOLD : self::HELV;
        foreach (str_split(self::enc($s)) as $ch) {
            $o = ord($ch);
            $w += ($o >= 32 && $o <= 126) ? $t[$o - 32] : 556;
        }
        return $w * $size / 1000;
    }

    private static function esc(string $s): string
    {
        return str_replace(['\\', '(', ')', "\r", "\n"], ['\\\\', '\\(', '\\)', '', ' '], self::enc($s));
    }

    private static function n(float $v): string
    {
        return rtrim(rtrim(number_format($v, 2, '.', ''), '0'), '.');
    }

    /** $align: L, R (x is the right edge) or C (x is the centre). */
    public function text(float $x, float $y, string $s, float $size = 10, bool $bold = false, string $align = 'L', array $rgb = [0, 0, 0]): void
    {
        if ($s === '') return;
        if ($align === 'R') $x -= self::width($s, $size, $bold);
        elseif ($align === 'C') $x -= self::width($s, $size, $bold) / 2;
        $this->cur .= sprintf("BT %s %s %s rg /%s %s Tf %s %s Td (%s) Tj ET\n", self::n($rgb[0]), self::n($rgb[1]), self::n($rgb[2]),
            $bold ? 'F2' : 'F1', self::n($size), self::n($x), self::n(self::H - $y), self::esc($s));
    }

    /** Words wrapped to $maxW; returns the lines. */
    public static function wrap(string $s, float $maxW, float $size, bool $bold = false): array
    {
        $lines = [];
        foreach (preg_split('/\r?\n/', $s) as $para) {
            $line = '';
            foreach (preg_split('/\s+/', trim($para)) as $word) {
                $try = $line === '' ? $word : $line . ' ' . $word;
                if ($line !== '' && self::width($try, $size, $bold) > $maxW) { $lines[] = $line; $line = $word; }
                else $line = $try;
            }
            $lines[] = $line;
        }
        return $lines;
    }

    /** Wrapped text; returns the y below the last line. */
    public function para(float $x, float $y, string $s, float $maxW, float $size = 10, bool $bold = false, float $lead = 1.35, array $rgb = [0, 0, 0]): float
    {
        foreach (self::wrap($s, $maxW, $size, $bold) as $line) {
            $this->text($x, $y, $line, $size, $bold, 'L', $rgb);
            $y += $size * $lead;
        }
        return $y;
    }

    public function line(float $x1, float $y1, float $x2, float $y2, array $rgb = [0.75, 0.75, 0.75], float $w = 0.6): void
    {
        $this->cur .= sprintf("%s %s %s RG %s w %s %s m %s %s l S\n", self::n($rgb[0]), self::n($rgb[1]), self::n($rgb[2]), self::n($w),
            self::n($x1), self::n(self::H - $y1), self::n($x2), self::n(self::H - $y2));
    }

    public function box(float $x, float $y, float $w, float $h, array $rgb): void
    {
        $this->cur .= sprintf("%s %s %s rg %s %s %s %s re f\n", self::n($rgb[0]), self::n($rgb[1]), self::n($rgb[2]),
            self::n($x), self::n(self::H - $y - $h), self::n($w), self::n($h));
    }

    public function output(string $title = ''): string
    {
        $pages = array_merge($this->pages, [$this->cur]);
        $objs = [];
        $objs[1] = '<< /Type /Catalog /Pages 2 0 R >>';
        $kids = [];
        $next = 5;
        $bodies = [];
        foreach ($pages as $content) {
            $pageId = $next++;
            $contentId = $next++;
            $kids[] = "$pageId 0 R";
            $bodies[$pageId] = '<< /Type /Page /Parent 2 0 R /MediaBox [0 0 ' . self::n(self::W) . ' ' . self::n(self::H) . '] /Resources << /Font << /F1 3 0 R /F2 4 0 R >> >> /Contents ' . $contentId . ' 0 R >>';
            $z = function_exists('gzcompress') ? gzcompress($content) : null;
            $bodies[$contentId] = $z !== null
                ? '<< /Length ' . strlen($z) . " /Filter /FlateDecode >>\nstream\n" . $z . "\nendstream"
                : '<< /Length ' . strlen($content) . " >>\nstream\n" . $content . "\nendstream";
        }
        $objs[2] = '<< /Type /Pages /Kids [' . implode(' ', $kids) . '] /Count ' . count($kids) . ' >>';
        $objs[3] = '<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica /Encoding /WinAnsiEncoding >>';
        $objs[4] = '<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica-Bold /Encoding /WinAnsiEncoding >>';
        $objs += $bodies;
        $infoId = $next;
        $objs[$infoId] = '<< /Title (' . self::esc($title) . ') /Producer (CRDC) /CreationDate (D:' . gmdate('YmdHis') . 'Z) >>';
        ksort($objs);
        $out = "%PDF-1.4\n%\xE2\xE3\xCF\xD3\n";
        $offsets = [];
        foreach ($objs as $id => $body) {
            $offsets[$id] = strlen($out);
            $out .= "$id 0 obj\n$body\nendobj\n";
        }
        $xref = strlen($out);
        $out .= 'xref' . "\n0 " . ($infoId + 1) . "\n0000000000 65535 f \n";
        for ($i = 1; $i <= $infoId; $i++) $out .= sprintf("%010d 00000 n \n", $offsets[$i]);
        $out .= 'trailer' . "\n<< /Size " . ($infoId + 1) . " /Root 1 0 R /Info $infoId 0 R >>\nstartxref\n$xref\n%%EOF\n";
        return $out;
    }
}
