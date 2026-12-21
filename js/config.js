// FILE #501 · SETTINGS: Supabase URL & key, Razorpay key, currency, time zone · see docs/FILE-MAP.md
/* ==========================================================================
   CRDC — Public configuration
   --------------------------------------------------------------------------
   Only PUBLIC values belong here. They are visible to every visitor.
   * SUPABASE_ANON_KEY is designed to be public: all data access is
     enforced by Row Level Security policies in supabase/schema.sql.
   * RAZORPAY_KEY_ID is the public key id. The key SECRET must only ever be
     set as a Supabase Edge Function secret (see docs/PAYMENTS.md).
   Leave the values empty to run the site in "preview" mode: public pages
   show the starter content, and every account, booking and payment
   feature explains that the backend is not yet configured.
   ========================================================================== */

// On Hostinger (test.crdc.co.in, its www. form, or hPanel's preview address) the backend is
// the site's own PHP API in /api (same address, same requests as Supabase).
// GitHub Pages and local previews keep using Supabase until the switch-over.
const HOST = globalThis.location?.hostname || '';
const ON_HOSTINGER = HOST !== '' && !HOST.endsWith('github.io') && !['localhost', '127.0.0.1'].includes(HOST);

export const CONFIG = {
  SUPABASE_URL: ON_HOSTINGER ? `${globalThis.location.origin}/api` : 'https://uqnfkazvvkdewbgftnig.supabase.co',
  SUPABASE_ANON_KEY: ON_HOSTINGER ? 'php-api' : 'eyJhbGciOiJIUzI1NiIsInR5cCI6IkpXVCJ9.eyJpc3MiOiJzdXBhYmFzZSIsInJlZiI6InVxbmZrYXp2dmtkZXdiZ2Z0bmlnIiwicm9sZSI6ImFub24iLCJpYXQiOjE3OTY5NTk5ODAsImV4cCI6MjExMjUzNTk4MH0.JvSf0COft0CA2Xg_8cDKUJOviDwikPO8Dsgm15Sv-Fg', // public anon key (safe: RLS enforces access)
  RAZORPAY_KEY_ID: 'rzp_test_UAFUdCv3GcQoRS',       // e.g. 'rzp_live_xxxxxxxx' (public key id only). Empty = payment buttons stay disabled.
  TURNSTILE_SITE_KEY: ON_HOSTINGER ? '0x4AAAAAAGvhORlYg7WU-_OG' : '', // Cloudflare Turnstile SITE key (public) — bot check on forms, sign-up and sign-in. GitHub Pages: off until Supabase has the matching secret.

  SITE_NAME: 'CRDC',
  STUDIO_TIMEZONE: 'Asia/Kolkata',
  CURRENCY: 'INR',
  LOCALE: 'en-IN',

  // Storage buckets created by supabase/schema.sql
  MEDIA_BUCKET: 'media',       // public images, video, documents published on the site
  UPLOADS_BUCKET: 'uploads',   // private customer uploads (references, documents)
  MAX_UPLOAD_MB: 20,
};

export const isConfigured = () => Boolean(CONFIG.SUPABASE_URL && CONFIG.SUPABASE_ANON_KEY);
export const paymentsConfigured = () => isConfigured() && Boolean(CONFIG.RAZORPAY_KEY_ID);
