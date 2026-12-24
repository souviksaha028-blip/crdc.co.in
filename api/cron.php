<?php
// FILE #1017 · API housekeeping, run by a Hostinger cron job (not from the web) · see docs/FILE-MAP.md
//
// hPanel → Advanced → Cron Jobs, every 5 minutes:
//   /usr/bin/php /home/<user>/domains/<domain>/public_html/api/cron.php
// Releases expired payment holds, expires old payment links, completes classes the client did not confirm in time,
// and removes old sign-in attempts and ended sessions.
declare(strict_types=1);

namespace Crdc;

if (PHP_SAPI !== 'cli') {
    http_response_code(404);
    exit;
}

require __DIR__ . '/index.php';

try {
    $cfg = config();
    date_default_timezone_set('UTC');
    Db::connect($cfg);
    Mail::init($cfg);
    Storage::init($cfg);
    CustomBooking::init($cfg);
    PayLinks::init($cfg);
    BillDocs::init($cfg);
    Ctx::asService(function () {
        Db::tx(fn () => Booking::expireStaleHolds());
        Db::run('DELETE FROM login_attempts WHERE created_at < UTC_TIMESTAMP(6) - INTERVAL 1 DAY');
        Db::run('DELETE FROM auth_sessions WHERE expires_at < UTC_TIMESTAMP(6)');
        Sessions::sweep();   // and every session inactive for longer than the sign-out time
        Db::run('DELETE FROM auth_tokens WHERE expires_at < UTC_TIMESTAMP(6) - INTERVAL 1 DAY');
        // Classes the teacher marked completed and the client did not answer within the set days (30).
        $n = Completion::autoComplete();
        if ($n) echo "auto-completed $n booking(s)", PHP_EOL;
        // Payment links past their date stop accepting payments.
        $n = PayLinks::expire();
        if ($n) echo "expired $n payment link(s)", PHP_EOL;
        // Files kept with bills past their document type's retention period.
        $n = BillDocs::purge();
        if ($n) echo "deleted $n bill document file(s) at the end of their retention period", PHP_EOL;
        // Job orders: a reminder the day before the last day.
        $n = Jobs::remind();
        if ($n) echo "sent $n job order reminder(s)", PHP_EOL;
    });
    $n = Interviews::remind();
    if ($n) echo "sent reminders for $n interview(s)", PHP_EOL;
    $done = InterviewRoom::sweep($cfg);
    if ($done !== '') echo $done, PHP_EOL;
    // Video edits waiting for the server (Creative Editor), one at a time, for at most ~4 minutes.
    $jobs = Media::runJobs(240);
    if ($jobs !== '') echo $jobs, PHP_EOL;
    echo 'ok ', gmdate('c'), PHP_EOL;
} catch (\Throwable $e) {
    fwrite(STDERR, 'cron failed: ' . $e->getMessage() . PHP_EOL);
    exit(1);
}
