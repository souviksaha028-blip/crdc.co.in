<?php
// FILE #1000 · API front controller: every /api/... request starts here · see docs/FILE-MAP.md
//
// The site's own backend on Hostinger, replacing Supabase. It answers the same
// requests the Supabase library in js/vendor/supabase.js sends, so the pages
// only need SUPABASE_URL pointed here:
//   /api/rest/v1/...       data (tables and database functions)
//   /api/auth/v1/...       sign in, sign up, sessions, password reset
//   /api/storage/v1/...    file uploads and downloads
//   /api/functions/v1/...  payments, refunds, cancellations, emails, forms
//
// Secrets (database password, Razorpay secret, JWT secret) live in a config
// file OUTSIDE public_html, never in this repository. See config.sample.php.
declare(strict_types=1);

namespace Crdc;

foreach (['Http', 'Db', 'Jwt', 'Mail', 'Auth', 'Access', 'Policy', 'Quotes', 'Hooks', 'Booking', 'Rest', 'Rpc', 'Razorpay', 'Payments', 'Functions', 'Storage', 'Passkey', 'StaffPasswords', 'Staff', 'TeamChat', 'AccountDelete', 'Jobs', 'JobRecord', 'Trace', 'WorkReview', 'Activity', 'Review', 'CustomBooking', 'Media', 'Artworks', 'Collaborators', 'Students', 'MyGallery', 'Bills', 'Ai', 'Design', 'Pages', 'Studio', 'DesignLibrary', 'Consult', 'Structure', 'Stats', 'Gallery', 'Commission', 'Cities', 'Completion', 'Pdf', 'Invoice', 'PayLinks', 'Notify', 'Accounts', 'Applications', 'Daily', 'Interviews', 'InterviewRoom', 'Collab', 'Bookings', 'Tax', 'BillDocs', 'BillTemplates', 'Reviews', 'Fonts', 'Search', 'Sessions', 'Advance', 'Address', 'Finance', 'Security'] as $f) {
    require_once __DIR__ . '/lib/' . $f . '.php';
}

/** Load the server config: CRDC_CONFIG, else crdc-config.php two folders above this file. */
function config(): array
{
    $path = getenv('CRDC_CONFIG') ?: dirname(__DIR__, 2) . '/crdc-config.php';
    if (!is_file($path)) throw new HttpError(500, 'Server is not configured');
    $cfg = require $path;
    if (!is_array($cfg) || strlen((string) ($cfg['jwt_secret'] ?? '')) < 32) throw new HttpError(500, 'Server is not configured');
    return $cfg;
}

/** The area (rest, auth, storage, functions) and the rest of the path. */
function route(): array
{
    $uri = (string) parse_url((string) ($_SERVER['REQUEST_URI'] ?? '/'), PHP_URL_PATH);
    $base = rtrim(str_replace('\\', '/', dirname((string) ($_SERVER['SCRIPT_NAME'] ?? '/api/index.php'))), '/');
    if ($base !== '' && str_starts_with($uri, $base . '/')) $uri = substr($uri, strlen($base));
    if (!preg_match('#^/(rest|auth|storage|functions)/v1(?:/(.*))?$#', $uri, $m)) return ['', ''];
    return [$m[1], $m[2] ?? ''];
}

/** Turn an error into the shape each Supabase service uses, so supabase-js reads it the same. */
function errorBody(string $area, HttpError $e): array
{
    $msg = $e->getMessage();
    return match ($area) {
        'rest' => ['code' => $e->errCode ?? (string) $e->status, 'message' => $msg, 'details' => $e->extra['details'] ?? null, 'hint' => $e->extra['hint'] ?? null],
        'auth' => ['code' => $e->status, 'error_code' => $e->errCode ?? 'unexpected_failure', 'msg' => $msg],
        'storage' => ['statusCode' => (string) $e->status, 'error' => $e->errCode ?? 'Error', 'message' => $msg],
        'functions' => array_filter([
            'error' => preg_replace('/^SLOT_UNAVAILABLE:\s*/', '', $msg),
            'code' => str_starts_with($msg, 'SLOT_UNAVAILABLE') ? 'SLOT_UNAVAILABLE' : (str_starts_with((string) $e->errCode, 'MEDIA_') || str_starts_with((string) $e->errCode, 'captcha_') ? $e->errCode : null),
            'details' => str_starts_with((string) $e->errCode, 'MEDIA_') ? ($e->extra['details'] ?? []) : null,
        ], fn ($v) => $v !== null),
        default => ['error' => $msg],
    };
}

/** Handle one request. Returns the Response to send (the tests call this directly). */
function handle(?array $cfg = null): Response
{
    [$area, $path] = route();
    Activity::reset();
    try {
        $cfg ??= config();
        date_default_timezone_set('UTC');
        Http::cors($cfg);
        if (Http::method() === 'OPTIONS') return new Response(204, null);
        if ($area === '') throw new HttpError(404, 'Not found');

        Db::connect($cfg);
        Mail::init($cfg);
        Razorpay::init($cfg);
        Storage::init($cfg);
        CustomBooking::init($cfg);
        PayLinks::init($cfg);
        BillDocs::init($cfg);
        Auth::identify($cfg);
        Sessions::afterIdentify($area, $path);

        match ($area) {
            'rest' => Rest::route($path),
            'auth' => Auth::route($path, $cfg),
            'storage' => Storage::route($path),
            'functions' => Functions::route($path, $cfg),
        };
    } catch (Response $r) {
        if ($r->status < 400) Activity::flush($area, $path); else Activity::failed($area, $path, new HttpError($r->status, 'Refused'));
        return $r;
    } catch (HttpError $e) {
        Activity::failed($area, $path, $e);
        if ($e->status >= 500) error_log('[crdc-api] ' . $e->status . ' ' . $e->getMessage());
        // Internal details never reach visitors.
        $retry = (int) ($e->extra['retry_after'] ?? 0);
        if ($e->status >= 500 && $e->status !== 502 && !$retry) $e = new HttpError($e->status, 'Something went wrong on our side. Please try again.', $e->errCode);
        $res = new Response($e->status, errorBody($area, $e));
        if ($retry) $res->headers['Retry-After'] = (string) $retry;   // the browser waits and tries again (js/database.js)
        return $res;
    } catch (\Throwable $t) {
        error_log('[crdc-api] ' . get_class($t) . ': ' . $t->getMessage() . ' @ ' . $t->getFile() . ':' . $t->getLine());
        return new Response(500, errorBody($area, new HttpError(500, 'Something went wrong on our side. Please try again.')));
    }
    return new Response(404, errorBody($area, new HttpError(404, 'Not found')));
}

/** Answer the current web request. */
function serve(?array $cfg = null): void
{
    header_remove('X-Powered-By');
    header('X-Content-Type-Options: nosniff');
    header('Referrer-Policy: strict-origin-when-cross-origin');
    $res = handle($cfg);
    // Answers are data, never pages: nothing in them may run or load (file downloads set their own, stricter rules).
    if (!$res instanceof FileResponse && !isset($res->headers['Content-Security-Policy'])) $res->headers['Content-Security-Policy'] = "default-src 'none'; frame-ancestors 'none'";
    // Data answers are never cached; files set their own caching.
    if (!$res instanceof FileResponse && !isset($res->headers['Cache-Control'])) $res->headers['Cache-Control'] = 'no-store';
    $res->emit();
}

// Runs only when this file is the script the web server started (not when cron.php or a test includes it).
if (realpath((string) (get_included_files()[0] ?? '')) === __FILE__) serve();
