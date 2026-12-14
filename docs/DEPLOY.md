# Hosting and deployment

The website is plain static files: any web host can serve it. The dynamic parts (accounts, bookings, payments, the dashboard) run on Supabase, so the host needs no server-side code, database or PHP.

## Option A — GitHub Pages (already set up)

The repository contains `.github/workflows/static.yml`. Every push to the **main** branch publishes the site.

1. On GitHub, open the repository → **Settings → Pages**. Under *Build and deployment* choose **Source: GitHub Actions**.
2. Merge the work into `main`. The *Deploy static content to Pages* action runs and the site appears at `https://<owner>.github.io/<repository>/`.

### Custom domain (crdc.co.in)

1. **Settings → Pages → Custom domain**: enter `crdc.co.in` and save.
2. At your domain registrar, add DNS records:

   | Type | Name | Value |
   | --- | --- | --- |
   | A | @ | 185.199.108.153 |
   | A | @ | 185.199.109.153 |
   | A | @ | 185.199.110.153 |
   | A | @ | 185.199.111.153 |
   | CNAME | www | `<owner>.github.io` |

   (Check the current addresses in GitHub's *Managing a custom domain for your GitHub Pages site* guide.)
3. When the domain check passes, tick **Enforce HTTPS**.
4. Update the Supabase **Site URL** and **Redirect URLs** ([SETUP.md](SETUP.md#3-configure-authentication)) and the `SITE_URL` and `ALLOWED_ORIGINS` secrets to the final address.

The custom 404 page (`404/404.html`) uses links from the site root, so it is designed for the custom domain. Every other page uses relative links and also works under `github.io/<repository>/`.

## Option B — any other host

Upload every file and folder **except** `.git`, `.github`, `supabase`, `tools` and `docs` (they are not needed by visitors, though nothing in them is secret). This works on Netlify, Cloudflare Pages, Vercel (as a static site), or shared hosting such as Hostinger via the file manager or FTP into `public_html`.

Configure the host to serve `404/404.html` for missing pages (`.htaccess` already does this on Apache/Hostinger; GitHub Pages only uses a `404.html` at the top, so it shows its own default page) if it does not do so by default.

## Before going live — checklist

- [ ] Supabase project created, `schema.sql` run, Edge Functions deployed with secrets ([SETUP.md](SETUP.md))
- [ ] `js/config.js` has the Supabase URL, anon key and **live** Razorpay key id
- [ ] Razorpay live keys and live webhook configured ([PAYMENTS.md](PAYMENTS.md)), one real payment made and refunded
- [ ] Custom SMTP set in Supabase Auth; Resend domain verified; `EMAIL_FROM` uses that domain
- [ ] First administrator created; starter content imported; prices, services, working hours and holidays checked
- [ ] Contact email, phone and address set in *Admin → Settings → Site & contact*
- [ ] Privacy & terms reviewed (*Admin → Settings → Privacy & terms*)
- [ ] `SITE` in `tools/build_pages.py` matches the domain (used by `sitemap/sitemap.xml`); run `python3 tools/build_pages.py` if changed
- [ ] Sitemap submitted in Google Search Console: `https://crdc.co.in/sitemap/sitemap.xml`

## Updating the site

- **Content, prices, availability, artworks, page texts**: in the admin dashboard. No deployment needed.
- **Code or design**: edit files, commit, and push or merge to `main`.
- **Database changes**: run the updated `supabase/schema.sql` in the SQL editor (it is safe to re-run).
- **Edge Function changes**: `supabase functions deploy <name>`.

## Caching

Browsers cache CSS and JavaScript. After a design or code change, visitors may need a hard refresh. GitHub Pages caches for about ten minutes, so changes appear shortly after a deployment.
