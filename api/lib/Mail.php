<?php
// FILE #1014 · API helper: email (Resend or the Hostinger mailbox), Turnstile bot check · see docs/FILE-MAP.md
declare(strict_types=1);

namespace Crdc;

final class Mail
{
    private static array $cfg = [];
    /** @var array<int, array> emails captured by the 'log' driver (tests) */
    public static array $sent = [];
    /** Why the last delivery failed (for the email log). */
    public static ?string $lastError = null;
    /** What the next email is about (Mail::about), for the email log. */
    private static array $about = [];

    /** Name the event and record behind the following Mail::send calls, e.g. about('booking.approved', 'bookings', $id). */
    public static function about(string $event, ?string $entity = null, ?string $id = null): void
    {
        self::$about = ['event' => $event, 'entity' => $entity, 'id' => $id];
    }

    public static function init(array $cfg): void
    {
        self::$cfg = $cfg;
    }

    public static function adminEmail(): string
    {
        return (string) (self::$cfg['admin_email'] ?? '');
    }

    public static function siteUrl(string $path = ''): string
    {
        return rtrim((string) (self::$cfg['site_url'] ?? ''), '/') . '/' . ltrim($path, '/');
    }

    /**
     * Send a transactional email. Never throws: a failed email is logged and the
     * booking or payment still goes through, as before.
     */
    /** @param array $attachments [['filename' => 'Invoice.pdf', 'content' => bytes, 'type' => 'application/pdf'], ...] */
    public static function send(string|array $to, string $subject, string $html, array $attachments = []): bool
    {
        $about = self::$about;   // stays until the next Mail::about: a client email and the admin's copy share it
        self::$lastError = null;
        $to = array_values(array_filter(array_map('trim', (array) $to), fn($a) => $a !== ''));
        if (!$to) return false;
        $ok = self::deliver($to, $subject, $html, $attachments);
        self::record($to, $subject, $ok, $attachments, $about);
        return $ok;
    }

    /**
     * Every email goes in email_log: who, what, whether it went out and why not. Bodies are not
     * kept (sign-in links and codes); six-digit codes in subjects are masked. Never throws.
     */
    private static function record(array $to, string $subject, bool $ok, array $attachments, array $about): void
    {
        try {
            $driver = (string) ((self::$cfg['mail'] ?? [])['driver'] ?? 'resend');
            $err = $ok ? null : (self::$lastError ?? 'not sent (see the server error log)');
            $status = $ok ? 'sent' : (str_starts_with((string) $err, 'skipped:') ? 'skipped' : 'failed');
            $masked = mb_substr((string) preg_replace('/\b\d{6}\b/', '••••••', $subject), 0, 300);
            foreach ($to as $addr) {
                Db::run('INSERT INTO email_log (recipient, subject, event, entity, entity_id, driver, status, error, attachments) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)',
                    [mb_substr($addr, 0, 255), $masked, $about['event'] ?? null, $about['entity'] ?? null, isset($about['id']) ? mb_substr((string) $about['id'], 0, 64) : null,
                        $driver, $status, $err !== null ? mb_substr($err, 0, 2000) : null, count($attachments)]);
            }
        } catch (\Throwable $e) {
            error_log('[crdc] email log: ' . $e->getMessage());   // e.g. before setup.php made the table
        }
    }

    private static function deliver(array $to, string $subject, string $html, array $attachments): bool
    {
        $mail = self::$cfg['mail'] ?? [];
        $driver = $mail['driver'] ?? 'resend';
        $from = $mail['from'] ?? 'CRDC <no-reply@crdc.co.in>';
        $replyTo = self::adminEmail() ?: null;
        $body = self::layout($subject, $html);
        try {
            switch ($driver) {
                case 'log':
                    self::$sent[] = ['to' => $to, 'subject' => $subject, 'html' => $body, 'attachments' => array_map(fn($a) => ['filename' => $a['filename'], 'type' => $a['type'] ?? 'application/octet-stream', 'size' => strlen((string) $a['content'])], $attachments)];
                    return true;
                case 'smtp':   // a mailbox, e.g. no-reply@crdc.co.in on smtp.hostinger.com:465
                    $ok = true;
                    foreach ($to as $addr) $ok = Smtp::send($mail, $from, $addr, $replyTo, $subject, $body, $attachments) && $ok;
                    return $ok;
                case 'mail':   // PHP mail(): sends through the Hostinger mail server
                    [$type, $content] = self::mime($body, $attachments);
                    $headers = ['MIME-Version: 1.0', 'Content-Type: ' . $type, 'From: ' . $from];
                    if (!$attachments) $headers[] = 'Content-Transfer-Encoding: base64';
                    if ($replyTo) $headers[] = 'Reply-To: ' . $replyTo;
                    $ok = true;
                    foreach ($to as $addr) {
                        $ok = mail($addr, '=?UTF-8?B?' . base64_encode($subject) . '?=', $content, implode("\r\n", $headers)) && $ok;
                    }
                    if (!$ok) { error_log('[crdc] mail() failed: ' . $subject); self::$lastError = 'PHP mail() refused the message'; }
                    return $ok;
                default:       // Resend (https://resend.com), as the Supabase functions used
                    $key = (string) ($mail['resend_api_key'] ?? '');
                    if ($key === '') { error_log('[crdc] RESEND key not set; email skipped: ' . $subject); self::$lastError = 'skipped: no email service is configured'; return false; }
                    $res = Net::request('POST', 'https://api.resend.com/emails', ['Authorization: Bearer ' . $key, 'Content-Type: application/json'],
                        json_encode(['from' => $from, 'to' => $to, 'subject' => $subject, 'html' => $body, 'reply_to' => $replyTo]
                            + ($attachments ? ['attachments' => array_map(fn($a) => ['filename' => $a['filename'], 'content' => base64_encode((string) $a['content'])], $attachments)] : [])));
                    if ($res['status'] >= 300) { error_log('[crdc] email failed ' . $res['status'] . ' ' . $res['body']); self::$lastError = 'Resend answered ' . $res['status'] . ': ' . mb_substr((string) $res['body'], 0, 300); }
                    return $res['status'] < 300;
            }
        } catch (\Throwable $e) {
            error_log('[crdc] email error: ' . $e->getMessage());
            self::$lastError = $e->getMessage();
            return false;
        }
    }

    /**
     * The message body: plain base64 HTML, or multipart/mixed when files are attached.
     * Returns [Content-Type header value, encoded body].
     */
    public static function mime(string $html, array $attachments): array
    {
        if (!$attachments) return ['text/html; charset=UTF-8', chunk_split(base64_encode($html), 76, "\r\n")];
        $b = 'crdc-' . bin2hex(random_bytes(10));
        $out = "--$b\r\nContent-Type: text/html; charset=UTF-8\r\nContent-Transfer-Encoding: base64\r\n\r\n" . chunk_split(base64_encode($html), 76, "\r\n");
        foreach ($attachments as $a) {
            $name = preg_replace('/[^A-Za-z0-9._-]+/', '-', (string) $a['filename']);
            $out .= "--$b\r\nContent-Type: " . ($a['type'] ?? 'application/octet-stream') . "; name=\"$name\"\r\nContent-Transfer-Encoding: base64\r\n"
                . "Content-Disposition: attachment; filename=\"$name\"\r\n\r\n" . chunk_split(base64_encode((string) $a['content']), 76, "\r\n");
        }
        return ['multipart/mixed; boundary="' . $b . '"', $out . "--$b--\r\n"];
    }

    public static function esc(mixed $s): string
    {
        return htmlspecialchars((string) ($s ?? ''), ENT_QUOTES | ENT_HTML5, 'UTF-8');
    }

    /** Two-column table of details; empty values are left out. */
    public static function rows(array $pairs): string
    {
        $out = '';
        foreach ($pairs as [$k, $v]) {
            if ($v === null || $v === '') continue;
            $out .= '<tr><td style="padding:8px 0;border-bottom:1px solid #e3dccd;color:#6b6457;font-size:12px;letter-spacing:.12em;text-transform:uppercase;width:38%">'
                . self::esc($k) . '</td><td style="padding:8px 0;border-bottom:1px solid #e3dccd">' . self::esc($v) . '</td></tr>';
        }
        return '<table style="width:100%;border-collapse:collapse;margin:18px 0">' . $out . '</table>';
    }

    public static function button(string $href, string $label): string
    {
        return '<p style="margin:26px 0"><a href="' . self::esc($href) . '" style="background:#0d1530;color:#f1ebdf;padding:13px 22px;text-decoration:none;font-size:12px;letter-spacing:.16em;text-transform:uppercase">'
            . self::esc($label) . '</a></p>';
    }

    private static function layout(string $title, string $body): string
    {
        return '<!doctype html><html><body style="margin:0;background:#f1ebdf;font-family:Georgia,serif;color:#1b1d26">'
            . '<div style="max-width:600px;margin:0 auto;padding:32px 24px">'
            . '<div style="border-top:6px solid #0d1530;padding-top:18px;font-size:28px;letter-spacing:.06em">CRDC</div>'
            . '<div style="font-size:11px;letter-spacing:.22em;text-transform:uppercase;color:#6b6457;margin-bottom:28px">Art · Material Research · Conservation · Learning</div>'
            . '<h1 style="font-weight:400;font-size:26px;margin:0 0 16px">' . self::esc($title) . '</h1>'
            . '<div style="font-family:Arial,sans-serif;font-size:15px;line-height:1.65">' . $body . '</div>'
            . '<p style="margin-top:40px;font-size:12px;color:#6b6457;font-family:Arial,sans-serif">This is an automated message from CRDC. Reply to this email if you need help.</p>'
            . '</div></body></html>';
    }

    // ------------------------------------------------ formatting helpers --
    public static function rupees(?int $paise, string $currency = 'INR'): string
    {
        $v = ($paise ?? 0) / 100;
        $sym = $currency === 'INR' ? '₹' : $currency . ' ';
        // Indian digit grouping: 12,34,567.00
        $neg = $v < 0;
        $s = number_format(abs($v), 2, '.', '');
        [$int, $dec] = explode('.', $s);
        if (strlen($int) > 3) {
            $last3 = substr($int, -3);
            $rest = substr($int, 0, -3);
            $int = preg_replace('/\B(?=(\d{2})+(?!\d))/', ',', $rest) . ',' . $last3;
        }
        return ($neg ? '-' : '') . $sym . $int . '.' . $dec;
    }

    /** "Monday, 5 January 2027 at 10:00 am" in the given time zone. */
    public static function istTime(?string $iso, string $tz = 'Asia/Kolkata'): string
    {
        if (!$iso) return '';
        try {
            $d = (new \DateTimeImmutable($iso))->setTimezone(new \DateTimeZone($tz));
        } catch (\Exception) {
            return (string) $iso;
        }
        return $d->format('l, j F Y \a\t g:i a');
    }
}

/**
 * Minimal SMTP client: one message per connection, AUTH LOGIN, SSL (465) or STARTTLS (587).
 * Settings: mail.smtp = [host, port, secure ('ssl'|'tls'|'none'), user, pass]
 */
final class Smtp
{
    public static function send(array $mail, string $from, string $to, ?string $replyTo, string $subject, string $html, array $attachments = []): bool
    {
        $c = $mail['smtp'] ?? [];
        $host = (string) ($c['host'] ?? 'smtp.hostinger.com');
        $port = (int) ($c['port'] ?? 465);
        $secure = (string) ($c['secure'] ?? 'ssl');
        $fromAddr = preg_match('/<([^>]+)>/', $from, $m) ? $m[1] : $from;
        if (!filter_var($to, FILTER_VALIDATE_EMAIL)) { Mail::$lastError = 'not a valid email address'; return false; }
        $errno = 0; $errstr = '';
        $sock = @stream_socket_client(($secure === 'ssl' ? 'ssl://' : 'tcp://') . $host . ':' . $port, $errno, $errstr, 15);
        if (!$sock) { error_log("[crdc] smtp connect failed: $errstr"); Mail::$lastError = "could not reach the mail server: $errstr"; return false; }
        stream_set_timeout($sock, 20);
        $read = function () use ($sock): string {
            $out = '';
            while (($line = fgets($sock, 1024)) !== false) { $out .= $line; if (strlen($line) < 4 || $line[3] === ' ') break; }
            return $out;
        };
        $cmd = function (string $line, array $want) use ($sock, $read): string {
            if ($line !== '') fwrite($sock, $line . "\r\n");
            $r = $read();
            if (!in_array((int) substr($r, 0, 3), $want, true)) throw new \RuntimeException('smtp: ' . trim(explode("\n", $r)[0]));
            return $r;
        };
        try {
            $cmd('', [220]);
            $ehlo = 'EHLO ' . (gethostname() ?: 'crdc');
            $cmd($ehlo, [250]);
            if ($secure === 'tls') {
                $cmd('STARTTLS', [220]);
                if (!stream_socket_enable_crypto($sock, true, STREAM_CRYPTO_METHOD_TLS_CLIENT)) throw new \RuntimeException('smtp: STARTTLS failed');
                $cmd($ehlo, [250]);
            }
            if (($c['user'] ?? '') !== '') {
                $cmd('AUTH LOGIN', [334]);
                $cmd(base64_encode((string) $c['user']), [334]);
                $cmd(base64_encode((string) ($c['pass'] ?? '')), [235]);
            }
            $cmd('MAIL FROM:<' . $fromAddr . '>', [250]);
            $cmd('RCPT TO:<' . $to . '>', [250, 251]);
            $cmd('DATA', [354]);
            $headers = [
                'Date: ' . gmdate('D, d M Y H:i:s') . ' +0000',
                'From: ' . $from, 'To: <' . $to . '>',
                'Subject: =?UTF-8?B?' . base64_encode($subject) . '?=',
                'Message-ID: <' . bin2hex(random_bytes(12)) . '@' . (explode('@', $fromAddr)[1] ?? 'crdc.co.in') . '>',
                'MIME-Version: 1.0',
            ];
            [$type, $content] = Mail::mime($html, $attachments);
            $headers[] = 'Content-Type: ' . $type;
            if (!$attachments) $headers[] = 'Content-Transfer-Encoding: base64';
            if ($replyTo) $headers[] = 'Reply-To: ' . $replyTo;
            $data = implode("\r\n", $headers) . "\r\n\r\n" . $content;
            $cmd($data . '.', [250]);
            $cmd('QUIT', [221, 250]);
            return true;
        } catch (\Throwable $e) {
            error_log('[crdc] email failed: ' . $e->getMessage());
            Mail::$lastError = $e->getMessage();
            return false;
        } finally {
            fclose($sock);
        }
    }
}

/** Minimal HTTPS client (cURL). */
final class Net
{
    /** @var null|callable test hook: fn(method, url, headers, body) => ['status'=>, 'body'=>] */
    public static $fake = null;

    public static function request(string $method, string $url, array $headers = [], ?string $body = null, int $timeout = 20): array
    {
        if (self::$fake) return (self::$fake)($method, $url, $headers, $body);
        $ch = curl_init($url);
        curl_setopt_array($ch, [
            CURLOPT_CUSTOMREQUEST => $method, CURLOPT_RETURNTRANSFER => true, CURLOPT_HTTPHEADER => $headers,
            CURLOPT_TIMEOUT => $timeout, CURLOPT_CONNECTTIMEOUT => 10, CURLOPT_FOLLOWLOCATION => false,
        ]);
        if ($body !== null) curl_setopt($ch, CURLOPT_POSTFIELDS, $body);
        $out = curl_exec($ch);
        $status = (int) curl_getinfo($ch, CURLINFO_RESPONSE_CODE);
        $err = curl_error($ch);
        curl_close($ch);
        if ($out === false) throw new HttpError(502, 'Network error: ' . $err);
        return ['status' => $status, 'body' => (string) $out];
    }
}

/** Cloudflare Turnstile: the bot check on public forms. */
final class Turnstile
{
    /** Cloudflare's error codes from the last failed check, e.g. ['timeout-or-duplicate'] or ['invalid-input-secret']. */
    public static array $lastErrors = [];

    public static function verify(array $cfg, string $token): bool
    {
        self::$lastErrors = [];
        if ($token === '') { self::$lastErrors = ['missing-input-response']; return false; }
        if ((string) ($cfg['turnstile_secret'] ?? '') === '') { self::$lastErrors = ['missing-input-secret']; error_log('[crdc] turnstile_secret is not set in config.php'); return false; }
        try {
            $res = Net::request('POST', 'https://challenges.cloudflare.com/turnstile/v0/siteverify', ['Content-Type: application/x-www-form-urlencoded'],
                http_build_query(['secret' => $cfg['turnstile_secret'], 'response' => $token]));
        } catch (\Throwable $e) {
            self::$lastErrors = ['siteverify-unreachable'];
            error_log('[crdc] turnstile siteverify failed: ' . $e->getMessage());
            return false;
        }
        $out = json_decode((string) $res['body'], true);
        if (empty($out['success'])) {
            self::$lastErrors = array_values(array_filter((array) ($out['error-codes'] ?? ['no-answer']), 'is_string'));
            error_log('[crdc] turnstile rejected ' . json_encode(self::$lastErrors));
        }
        return !empty($out['success']);
    }

    /** A message for the visitor: a setup problem on CRDC's side says so; a spent or expired token asks to retry. */
    public static function message(): string
    {
        $e = self::$lastErrors;
        if (array_intersect($e, ['missing-input-secret', 'invalid-input-secret', 'siteverify-unreachable'])) {
            return 'The security check could not be confirmed by the CRDC server (' . implode(', ', $e) . '). Your message was not sent; please try again later or email CRDC.';
        }
        return 'The security check failed or expired' . ($e ? ' (' . implode(', ', $e) . ')' : '') . '. Please try again.';
    }
}
