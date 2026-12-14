# Setting up the backend

The site works as a static website on its own (preview mode). Accounts, bookings, payments, the shop, requests and the admin dashboard need a Supabase project. Allow about an hour.

You will need:

- A Supabase account (the free plan is enough to start).
- The [Supabase CLI](https://supabase.com/docs/guides/cli) on your computer, for deploying Edge Functions.
- A Razorpay account (see [PAYMENTS.md](PAYMENTS.md)) and a Resend account for email (optional at first).

---

## 1. Create the Supabase project

1. In the Supabase dashboard choose **New project**. Pick the region closest to your visitors (for India: *Mumbai, ap-south-1*).
2. Save the database password somewhere safe (a password manager). It is not needed by the website.
3. When the project is ready, open **Project Settings → API** and note:
   - **Project URL**, for example `https://abcdefgh.supabase.co`
   - **anon public** key
   - **service_role** key: secret. Never put it in the website files.

## 2. Create the database

1. Open **SQL Editor → New query**.
2. Paste the whole of `supabase/schema.sql` and press **Run**.

This creates every table, the security policies, the booking slot engine, the payment and quotation functions, and two storage buckets:

| Bucket | Public | Used for |
| --- | --- | --- |
| `media` | yes | Images, video and documents published on the site (uploaded from the admin) |
| `uploads` | no | Customer files: reference images, documents. Each customer only sees their own folder. |

The script is safe to run again after an update; it does not delete data.

## 3. Configure authentication

In **Authentication → URL Configuration**:

- **Site URL**: `https://crdc.co.in` (or your address)
- **Redirect URLs**: add
  - `https://crdc.co.in/customer/login.html`
  - `https://crdc.co.in/customer/reset.html`
  - `http://localhost:8000/**` while testing locally

In **Authentication → Providers → Email**, keep **Confirm email** on.

In **Authentication → Emails → SMTP Settings**, connect a real mail sender before launch. Supabase's built-in sender is rate-limited and only for testing. Resend provides SMTP details under *Settings → SMTP*.

Optional: under **Authentication → Emails → Templates**, edit the wording of the confirmation and password-reset emails.

## 4. Connect the website

Edit `js/config.js`:

```js
SUPABASE_URL: 'https://abcdefgh.supabase.co',
SUPABASE_ANON_KEY: 'eyJhbGciOi…',      // the anon public key
RAZORPAY_KEY_ID: 'rzp_test_…',         // public key id only, see PAYMENTS.md
```

The anon key is designed to be public. What it can read and write is limited by the Row Level Security policies in `schema.sql`.

## 5. Deploy the Edge Functions

The Edge Functions do everything that needs a secret: creating Razorpay orders, verifying payments, refunds, cancellations and email.

```bash
supabase login
```

```bash
supabase link --project-ref abcdefgh
```

Set the secrets (replace each value):

```bash
supabase secrets set \
  RAZORPAY_KEY_ID=rzp_test_xxx \
  RAZORPAY_KEY_SECRET=xxx \
  RAZORPAY_WEBHOOK_SECRET=choose-a-long-random-string \
  RESEND_API_KEY=re_xxx \
  EMAIL_FROM="CRDC <bookings@crdc.co.in>" \
  ADMIN_EMAIL=studio@crdc.co.in \
  SITE_URL=https://crdc.co.in \
  ALLOWED_ORIGINS=https://crdc.co.in,https://www.crdc.co.in
```

| Secret | Purpose |
| --- | --- |
| `RAZORPAY_KEY_ID`, `RAZORPAY_KEY_SECRET` | Razorpay API keys (Dashboard → Account & Settings → API Keys) |
| `RAZORPAY_WEBHOOK_SECRET` | The secret you type when creating the Razorpay webhook |
| `RESEND_API_KEY` | Resend API key. Without it, functions still work but emails are skipped (logged as a warning). |
| `EMAIL_FROM` | Sender. The domain must be verified in Resend. |
| `ADMIN_EMAIL` | Where new bookings, orders and requests are announced |
| `SITE_URL` | Used to build links in emails |
| `ALLOWED_ORIGINS` | Comma-separated list of sites allowed to call the functions. Add `http://localhost:8000` while testing. |

`SUPABASE_URL`, `SUPABASE_ANON_KEY` and `SUPABASE_SERVICE_ROLE_KEY` are provided to Edge Functions automatically.

Deploy:

```bash
supabase functions deploy payments-create
```

```bash
supabase functions deploy payments-verify
```

```bash
supabase functions deploy booking-cancel
```

```bash
supabase functions deploy admin-refund
```

```bash
supabase functions deploy razorpay-webhook --no-verify-jwt
```

```bash
supabase functions deploy notify --no-verify-jwt
```

```bash
supabase functions deploy submit-form --no-verify-jwt
```

`razorpay-webhook` is called by Razorpay and authenticates with its HMAC signature instead of a login. `notify` accepts the "request received" email from visitors who are not logged in; every other kind of notification it sends checks the caller's role. `submit-form` is used by visitors who are not logged in and checks a Cloudflare Turnstile token instead. The same settings are recorded in `supabase/config.toml`.

| Function | Called by | Does |
| --- | --- | --- |
| `payments-create` | Logged-in customer | Prices the booking, order, quotation or course on the server, holds the slot or artwork, creates the Razorpay order |
| `payments-verify` | Logged-in customer after checkout | Verifies the signature, re-fetches the payment from Razorpay, then confirms and emails |
| `razorpay-webhook` | Razorpay | Backup confirmation if the browser closed before verifying; records failures and refunds |
| `booking-cancel` | Customer | Cancels inside the allowed window and starts the refund (automatic or for approval, per settings) |
| `admin-refund` | Admin with bookings or shop permission | Full or partial refund through Razorpay |
| `notify` | Site and admin | Request received, quotation sent, booking and order updates, reschedules |
| `submit-form` | Visitors (when bot protection is on) | Verifies the Turnstile token with Cloudflare, then stores the form or newsletter sign-up |

## 6. Create the first administrator

See [ADMIN.md](ADMIN.md#first-administrator).

## 7. Load the starter content

Sign in to `/admin/login.html`, open **Settings → Import starter content** and press **Import**. This copies the services, artworks, research projects, journal posts, timeline, encyclopedia, FAQs and page texts from `js/content.js` into the database, so they can be edited. Existing records are never overwritten, so it is safe to press again.

## 8. Turn on bot protection (CAPTCHA)

Forms (enquiries, commissions, materials, collaborations, the newsletter) and sign-up, sign-in and password reset can be protected by **Cloudflare Turnstile**. It is free, and most visitors see nothing: the check runs when the form is sent and only asks for a click if Cloudflare is unsure. Every token is verified on the server, never only in the browser.

Do the steps in this order. Doing step 4 before steps 1–3 would block every form.

1. **Cloudflare:** sign in at dash.cloudflare.com → Turnstile → *Add widget*. Add the hostnames `crdc.co.in` and `www.crdc.co.in`, mode *Managed*. Copy the **site key** (public) and the **secret key** (private).
2. **Edge Function secret:** add `TURNSTILE_SECRET_KEY` with the secret key (Supabase → Edge Functions → Secrets). The `submit-form` function uses it.
3. **Website:** put the site key in `js/config.js` → `TURNSTILE_SITE_KEY`. From now on every form sends a token.
4. **Enforce it:**
   - Supabase → Authentication → Attack Protection → *Enable CAPTCHA protection*, provider **Turnstile**, paste the **secret key**. Sign-up, sign-in and reset now require a valid token.
   - Block direct form inserts, so the only way in is through the verified function (SQL editor):

     ```sql
     insert into public.site_settings (key, value) values ('security', '{"captcha_required": true}')
     on conflict (key) do update set value = excluded.value;
     ```

To switch the form check off again, set `captcha_required` to `false` (or delete the row), and clear `TURNSTILE_SITE_KEY`.

The database's own spam limit (5 submissions per email per hour, size limits) and the hidden honeypot field stay active either way.

## 9. Check

- Register a customer account with a real address, confirm the email, sign in.
- Book a consultation in Razorpay **test mode** and pay with a test card. The booking appears in *My account → Bookings* and in *Admin → Bookings*, and the confirmation email arrives.
- Submit a commission request; it appears in *Admin → Requests & quotes*. Send a quotation and accept it from the customer account.

## Backups

The free Supabase plan has no point-in-time recovery. Download a backup regularly from **Database → Backups**, or with:

```bash
supabase db dump --linked -f backup.sql
```

Uploaded files live in Storage; download important ones from **Storage** as well.
