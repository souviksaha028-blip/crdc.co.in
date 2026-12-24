# CRDC website security notes (third addendum, Phase 8)

## What protects the site
- **Sign-in:** staff and administrators sign in in two steps (password, then a 6-digit code by email); the administrator can add Face ID / fingerprint (passkeys). Limits: 10 wrong passwords per address and 30 per internet address in 15 minutes, code checks 5 per address, reset links 10 per hour, sign-ups 10 per hour. Turnstile bot check on sign-in and forms.
- **Sessions:** ended on the server after the inactivity time; a password change signs out every other browser.
- **Staff passwords:** the administrator gives each staff member, teacher or artist collaborator a password in person or with the offer letter; it is never emailed. The given password is kept encrypted (AES-256-GCM, key derived from the server secret) so the administrator can look it up, and every look is in the activity log. A password the person chooses (My account or "Forgot password?") is kept only as a bcrypt hash, works after the administrator approves it, and can be seen by nobody. A reset link opens the person's own window and never signs a team account in. "Hold account" signs the person out everywhere and blocks sign-in and resets.
- **Before and after:** every submission is shown to the administrator as the real page before and after, and every change staff make without approval (bookings, requests, orders…) keeps its old and new values in the activity log. Each submission is emailed to the active administrators.
- **Team messages:** a direct conversation can be read only by that person and the administrators, a group only by its members and the administrators. Files are in the private `chat` storage, reached by links that expire after a day, and anything that is not a picture, video, audio or PDF is only downloaded, never opened by the website. Staff cannot start conversations with each other.
- **Messages between students and artist collaborators:** students write to students and artist collaborators to artist collaborators. A student can only ask an artist: nothing can be written until the artist accepts and the administrator approves. The administrator can read every conversation, remove a message, stop a conversation, and suspend one person’s messages; both people are told on the screen that the administrator can read. Email addresses and birth dates are never shown to the other person, and only the administrator sees who is under 18. Either person can ask the administrator to look; the other one is not told.
- **Job orders:** a job order is seen by the people in it, the one who gave it, the administrator, staff with “See every job order”, and those who check work once it is handed in. Giving (for each kind of people), changing, cancelling and checking are separate permissions. Finished work is checked first by somebody with the check permission; the final approval is the administrator’s, or that of the person who gave the job order when they have the separate permission “Approve … the work for the job orders they gave” (off unless ticked). Nothing here publishes on the website. Nobody can check their own work, and administrators and ordinary visitors cannot be given one. Files are in the private `jobs` storage and are reached only by links made for the people of that job.
- **Approval, drafts and tracing:** only the administrator publishes and opens all approved drafts; approving and saving as a draft is the administrator’s, or the job giver’s with the permission above; nobody approves their own work. Approving and saving as a draft change nothing on the website. Every submitted version is kept as it was sent. An approved draft keeps the names and reference IDs of the person, group, job order, submission and approving administrator, also when one of these is renamed or deleted later. A person sees their own history; a colleague in the same job order sees who works on what, not what they submitted. Nobody refuses a job order directly: they send a request, and the giver or the administrator answers it.
- **Review pages:** every submitted version has its own page with a random address (24 characters). The address alone opens nothing: it needs a signed-in account and is refused (404) to everybody but the administrator, those who look after the job order and the person who did the work. Nobody checks or approves their own work, and an earlier version cannot be decided. A line counts as completed only when a reviewer confirmed it. Pictures and files are in the private `jobs` storage.
- **Deleting:** a deleted job order disappears for everybody but the administrator, who alone deletes, inspects and restores it; its work, decisions and review pages are kept. “Delete history” takes lines out of view and is the administrator’s alone; the records, the reason and who did it stay, and it can be undone. Work that waits for a decision cannot be taken out.
- **Delete account:** administrator only, never an administrator's account, and the word DELETE must be typed. Sign-in, personal details, student work and the direct conversation go; orders, bookings, bills, payments, submissions, job orders and group messages stay, held by an empty locked row with only the name (`profiles.deleted_at`). Database backups made earlier still contain the account.
- **Permissions:** checked on the server for every request (Policy.php, Access.php), not only by hiding buttons.
- **Files:** tax and finance documents are encrypted on disk (BillDocs); every download is served with a sandboxed Content-Security-Policy.
- **Database:** remote MySQL access is off (no remote connections listed in hPanel); only the website on the same server connects. When the plan's connection limit is reached, the API waits briefly and retries, then asks the browser to retry (503 + Retry-After), and js/database.js does so.

## Security headers (.htaccess)
| Header | Value / purpose |
|---|---|
| Content-Security-Policy (enforced) | no plugins, no `<base>` tricks, no framing by other sites, forms post only here and to Razorpay |
| Content-Security-Policy-Report-Only | the full list of allowed sources (scripts only from this site, Razorpay and Cloudflare Turnstile; no inline scripts). Anything outside it is reported to the security log, not blocked |
| Permissions-Policy | location for this site only; camera, microphone and screen sharing only on the interview pages; USB and others off |
| X-Frame-Options, X-Content-Type-Options, Referrer-Policy, Cross-Origin-Opener-Policy | framing, type sniffing, referrer leaks, pop-up isolation |
| API answers | `Content-Security-Policy: default-src 'none'; frame-ancestors 'none'`, `Cache-Control: no-store` |

**Moving the full policy to enforced:** once Admin > Activity log > Security events shows no "Page content outside the allowed list" entries in normal use (including a real Razorpay payment and a Turnstile check), copy the Report-Only value into the enforced header (keep `report-uri`).

**HSTS (Strict-Transport-Security):** add only after HTTPS works on the address that visitors use and Force HTTPS is on, starting with a short max-age (e.g. 300) and raising it later. Not added yet.

## Security event log
Admin > Activity log > Section "Security events": failed sign-ins (visitors and addresses without an account, email masked as `ab***@domain`), lock-outs (administrators also get a panel notification when a staff account is locked), password changes and reset requests, sign-out everywhere, passkey added / removed / refused, refused form checks, blocked-content reports. Never stored: passwords, codes, tokens, full addresses of people without an account, query strings.

## Backups
- `php api/backup.php` writes `backups/crdc-<date>.sql` next to the settings file (outside public_html).
- `php api/maillog.php 20` prints the newest lines of the email log with shortened addresses; it changes nothing.
- `php api/restore-check.php` loads the newest backup into a **scratch** database (settings file: `'restore_test' => ['name' => …, 'user' => …, 'pass' => …]`), compares every table (rows + checksum) with live, then drops the scratch tables again. It refuses to run against the live database.

## Needs the owner's approval (never done automatically)
- SSL for a subdomain at GoDaddy DNS (a DNS record), Force HTTPS, HSTS, CDN or firewall changes.
- Creating the scratch database on Hostinger for the restore test.
- Connecting any third-party security service.
