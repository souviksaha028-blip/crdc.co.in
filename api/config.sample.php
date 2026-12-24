<?php
// FILE #1001 · API settings TEMPLATE (no real secrets here) · see docs/FILE-MAP.md
//
// Copy this file to the Hostinger home folder, OUTSIDE public_html, as
//   /home/<user>/domains/<domain>/crdc-config.php
// (two folders above public_html/api/index.php), or set the CRDC_CONFIG
// environment variable to its path. Fill in the real values there only.
// Never commit the filled-in copy, and never put these values in js/.
return [
    // MySQL database from hPanel → Databases. From the site, the host is 127.0.0.1 or localhost.
    'db' => [
        'host' => '127.0.0.1',
        'port' => 3306,
        'name' => 'u000000000_crdc_staging',
        'user' => 'u000000000_crdc',
        'pass' => 'CHANGE-ME',
    ],

    // Signs sign-in tokens and file links. At least 32 random characters:
    //   php -r "echo bin2hex(random_bytes(32)), PHP_EOL;"
    // Changing it signs everyone out.
    'jwt_secret' => 'CHANGE-ME-TO-64-RANDOM-HEX-CHARACTERS',

    // The site address, used in email links and as the only allowed return address.
    'site_url' => 'https://staging.crdc.co.in',
    // Other sites allowed to call the API from a browser (the API itself is on the same site, so
    // this can stay empty; add the GitHub Pages address only if those pages should use this API).
    'allowed_origins' => [],

    'auth' => [
        'autoconfirm' => false,          // true: new accounts can sign in without clicking the email link
        'captcha' => false,              // true: sign-in and sign-up need the Turnstile check
        'password_min_length' => 8,
    ],
    'turnstile_secret' => '',            // Cloudflare Turnstile secret key (server side)
    'forms_captcha' => true,             // false only on a test site that has no Turnstile key

    'mail' => [
        'driver' => 'smtp',              // 'smtp' (a Hostinger mailbox), 'resend', 'mail' (PHP mail()), or 'log' (tests)
        'smtp' => ['host' => 'smtp.hostinger.com', 'port' => 465, 'secure' => 'ssl', 'user' => 'no-reply@crdc.co.in', 'pass' => 'CHANGE-ME'],
        'resend_api_key' => '',
        'from' => 'CRDC <no-reply@crdc.co.in>',
    ],
    'admin_email' => 'studio@crdc.co.in', // receives new requests and payment notices

    'razorpay' => [
        'key_id' => 'rzp_test_xxxxxxxxxxxxxx',   // test keys on staging, live keys only on the live site
        'key_secret' => 'CHANGE-ME',
        'webhook_secret' => 'CHANGE-ME',
    ],
    // What may be paid online: booking, course, order, quote, link (payment links for commissions, materials
    // and other services; consultancy and teaching links go with 'booking'). Add one only once Razorpay covers it.
    'online_payment_purposes' => ['booking', 'course'],

    // AI Image Assistant of the Creative Editor (optional). Without an api_key the panel says "AI not configured".
    // The key is only ever read here on the server; it is never sent to browsers.
    'ai' => [
        'api_key' => '',                 // an OpenAI API key (platform.openai.com > API keys)
        'image_model' => 'gpt-image-2.6-sunburst', // image editing model (gpt-image-2.6-flare is the faster one)
        'quality' => 'medium',           // low, medium, high (higher costs more and takes longer)
        'monthly_limit' => 50,           // requests per month for all staff together (the administrator can change it in the editor)
        'text_model' => 'gpt-6.3-astra', // used by the homepage design assistant when no Claude key is set below
    ],

    // AI design assistant of the Homepage Design Studio (optional). Without an api_key the panel says it is not set up.
    // The key is only ever read here on the server; it is never sent to browsers.
    'anthropic' => [
        'api_key' => '',                 // a Claude API key (platform.claude.com > API keys)
        'model' => 'claude-opus-5-5',    // the Claude model
        'effort' => 'medium',            // low, medium, high: how hard the model thinks (higher is slower and costs more)
        'monthly_limit' => 100,          // design requests per month for all staff together (the administrator can change it in the studio)
        // 'fallbacks' => false,         // on by default: if the model declines for policy reasons, the API retries on another Claude model
    ],

    // Video for the interview room (optional): Daily, paid by use. Without an api_key interviews can be planned, but the video room
    // cannot be opened. Create an account at daily.co, open Developers, copy the API key and put it here, never in a page or a message.
    'daily' => [
        'api_key' => '',
    ],

    // Uploaded files. A folder OUTSIDE public_html, so files are only reachable through the API.
    'storage_dir' => '/home/u000000000/domains/crdc.co.in/crdc-storage',
];
