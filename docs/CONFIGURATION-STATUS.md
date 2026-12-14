# Configuration status

What is built, what needs keys or accounts, and what needs content or decisions from CRDC before launch.

## Needs configuration (built, waiting for accounts and keys)

| Item | Status | What to do |
| --- | --- | --- |
| **Supabase** (database, accounts, storage, dashboard) | Not connected. The site runs in preview mode. | Create the project and run `schema.sql`: [SETUP.md](SETUP.md) |
| **Edge Functions** | Written, type-checked, and the Razorpay signature checks are unit-tested. Not yet deployed or run against live Supabase and Razorpay. | Deploy and set secrets: [SETUP.md §5](SETUP.md#5-deploy-the-edge-functions), then run the test payment in [PAYMENTS.md](PAYMENTS.md#4-test) |
| **Razorpay** | Checkout, server verification, webhook and refunds built. No keys. | [PAYMENTS.md](PAYMENTS.md) |
| **Email (Resend)** | Booking, order, quotation, request, cancellation and reschedule emails built. Without a key they are skipped, not faked. | Resend account, verify domain, `RESEND_API_KEY` and `EMAIL_FROM` secrets |
| **Auth emails** (sign-up confirmation, password reset) | Use Supabase's test sender until SMTP is set | Supabase → Authentication → SMTP |
| **Bot protection (Cloudflare Turnstile)** | Built for every public form and for sign-up/sign-in/reset, verified on the server. Off until keys are added. | [SETUP.md §8](SETUP.md#8-turn-on-bot-protection-captcha) |
| **Domain** | `crdc.co.in` assumed in `sitemap/sitemap.xml`, `robots/robots.txt` and the docs | [DEPLOY.md](DEPLOY.md#custom-domain-crdccoin) |

## Needs content or decisions from CRDC

- **Expansion of "CRDC".** Not invented anywhere. Enter it in *Admin → Settings → Site & contact → Expansion* when ready.
- **Prices.** All consultation and course prices in the starter content are **placeholders** (consultations ₹2,000–₹5,000 per session). Review every one in *Admin → Services & pricing* and *Courses* before taking payments.
- **Artwork prices.** All works are seeded as *Price on request*. Set prices and *fixed price* mode for works to sell online, and shipping charges per work.
- **Contact details.** `contact@crdc.co.in` is a placeholder; phone and social links are empty. *Admin → Settings → Site & contact*.
- **GSTIN and tax treatment** for invoices, if registered ([PAYMENTS.md](PAYMENTS.md#gst)).
- **Privacy & terms.** A general starter text is provided, including cancellation and refund terms and a statement that each original artwork comes with a certificate of authenticity. Have it reviewed, remove anything CRDC does not offer, and adjust the cancellation windows to match (*Admin → Calendar → Booking rules*).
- **Working hours and holidays.** `schema.sql` starts with Monday–Saturday, 10:00–18:00 IST; confirm these and add holidays in *Admin → Calendar*.
- **Founder portrait.** No portrait photograph was supplied; the founder page uses works instead. Add one in *Admin → Settings → Founder*.
- **Course dates.** Courses say "Dates to be announced" and collect expressions of interest until dates are set.
- **Interviews, publications, fellowship call.** The pages are built; interviews start empty, and the fellowship page says the first call will be announced.
- **Research.** Starter research entries are drawn from the supplied documentation. Review each finding's label (hypothesis / observation / verified conclusion).

## Not included (possible later additions)

- **Video meetings.** Meeting links (Google Meet, Zoom) are added by hand per booking in *Admin → Bookings*; there is no automatic meeting creation.
- **Calendar sync.** Bookings are not pushed to Google Calendar or Outlook.
- **Newsletter sending.** Subscribers are collected (with consent) and can be exported as CSV for a mailing service; the site does not send newsletters itself.
- **Shipping rates.** Shipping is a fixed charge set per artwork, not calculated by courier or destination.
- **Analytics.** First-party page-view counts only (shown in the dashboard). No cookies or third-party tracker: an anonymous random visitor ID is kept in the browser's local storage, and visitors with Do Not Track on are not counted. Add a privacy-respecting analytics service if more detail is needed.
- **Multiple currencies.** Payments are in INR. International cards work through Razorpay if enabled on the account.
- **Languages.** The site is in English only.

## Design previews

`docs/preview/home-opening.png` and `docs/preview/home-full.jpg` are screenshots of the homepage design for reference.
