# CRDC — website

The website of **CRDC**, an artist-founded institution for visual art, material research, conservation, consultancy, publications and education, founded by Souvik Saha.

> The acronym is kept as **CRDC** everywhere until its official expansion is provided. When it is available, enter it in *Admin → Settings → Site & contact → Expansion* (and in `js/content.js` for preview mode); it then appears in the footer and on invoices.

- **Frontend:** HTML5, CSS3 and vanilla JavaScript (ES modules). No framework, no build step.
- **Backend:** [Supabase](https://supabase.com) — PostgreSQL with Row Level Security, Auth, Storage and Edge Functions.
- **Payments:** Razorpay, verified on the server only.
- **Email:** Resend (transactional email from Edge Functions).
- **Typeface:** *CRDC Matra*, an original display face drawn for CRDC (`tools/build_font.py`), with self-hosted Cormorant Garamond and Hanken Grotesk (SIL Open Font Licence) for text.

> 📁 **Where is which file?** See **[FILE-MAP.md](FILE-MAP.md)** — every file has a number (100s public pages, 200s customer portal, 300s admin portal, 400s design, 500–700s code, 800s pictures, 900s backend) and a "I want to change…" guide.

## Try it now

```bash
python3 -m http.server 8000
```

Open <http://localhost:8000>. Without Supabase keys the site runs in **preview mode**: every public page shows the starter content, and accounts, bookings, payments and the admin dashboard explain that the backend is not configured yet. Nothing is faked: no booking, payment or login ever succeeds in preview mode.

## Documentation

| Guide | What it covers |
| --- | --- |
| [docs/SETUP.md](docs/SETUP.md) | Creating the Supabase project, database, storage, auth and Edge Functions |
| [docs/ADMIN.md](docs/ADMIN.md) | Creating the first administrator, roles, and day-to-day use of the dashboard |
| [docs/PAYMENTS.md](docs/PAYMENTS.md) | Razorpay keys, webhook, test mode, refunds and how verification works |
| [docs/DEPLOY.md](docs/DEPLOY.md) | Hosting on GitHub Pages or any static host, the custom domain, going live |
| [docs/CONFIGURATION-STATUS.md](docs/CONFIGURATION-STATUS.md) | What still needs keys, content or decisions before launch |

## Project structure

```
index.html                         Home page
pages/<name>/<name>.html           Public pages, each in its own folder, e.g. pages/consultancy/
                                   (generated shells, see tools/build_pages.py)
customer/*.html                    Customer account area (login, bookings, orders, requests, invoices…)
admin/*.html                       Administration (separate login, role-based)
css/
  style.css                        Design system: colour, type, layout, components
  home.css, pages.css              Homepage and inner pages
  customer.css, admin.css          Account area and dashboard
  responsive.css                   Breakpoints and print
js/
  config.js                        PUBLIC configuration only (Supabase URL + anon key, Razorpay key id)
  main.js                          Boots every page: header, footer, then the page module
  components.js                    Header, footer, helpers, HTML sanitising, formatting
  database.js                      All data access (Supabase, or starter content in preview mode)
  content.js                       Starter content: services, artworks, research, journal…
  booking.js, payment.js           Booking flow and Razorpay checkout (server-verified)
  auth.js, session.js, customer.js Customer accounts
  formkit.js                       Shared enquiry / commission / material request forms
  pages/*.js                       One module per page group
  admin/*.js                       Dashboard modules (content, bookings, calendar, pricing…)
  vendor/                          supabase-js and DOMPurify (pinned copies)
assets/                            Fonts, logo, images, video
supabase/
  schema.sql                       Tables, RLS policies, slot engine, RPCs, storage buckets
  functions/                       Edge Functions: payments, webhook, cancellation, refunds, email
  tests/                           Database test suite (run.sh) and Edge Function tests
tools/                             Font, logo and page-shell generators (Python)
docs/                              Guides and design previews
```

### Regenerating page shells

Page titles, descriptions and hero text for the static pages live in `tools/build_pages.py`. After editing it:

```bash
python3 tools/build_pages.py
```

This rewrites the HTML shells, `sitemap.xml` and `robots.txt`. Page content itself comes from the database (or `js/content.js` in preview mode) and is edited in the admin dashboard.

## Tests

```bash
supabase/tests/run.sh
```

Runs `schema.sql` twice (it must be re-runnable) and the database test suite against a temporary PostgreSQL 15+ cluster: row-level security, double-booking prevention, slot generation, holds, payments and quotations.

```bash
deno test --allow-env supabase/functions/tests/
```

Checks the Razorpay signature verification used by the payment functions.

## Security notes

- Only public values are in `js/config.js`. The Supabase **service role key**, the Razorpay **key secret** and **webhook secret**, and the Resend key are Edge Function secrets and never appear in the browser.
- Passwords are handled by Supabase Auth (hashed with bcrypt). Card details are entered only in Razorpay's own checkout; this site never sees or stores them.
- Prices are computed on the server. A booking, order or registration is marked paid only after the Razorpay signature is verified **and** the payment is re-fetched from Razorpay and matches the amount, currency and order.
- All user-supplied rich text is sanitised (DOMPurify) before display.
