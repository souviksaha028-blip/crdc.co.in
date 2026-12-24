// FILE #504 · All reading/writing of data (Supabase) · see docs/FILE-MAP.md
/* ==========================================================================
   CRDC — Data layer
   --------------------------------------------------------------------------
   All reads and writes go through this module.
   * Configured (js/config.js has Supabase keys): talks to Supabase. Every
     permission is enforced server-side by Row Level Security.
   * Preview mode (no keys): public reads come from js/content.js; every write,
     login, booking or payment throws NotConfiguredError so the UI can explain
     that the backend still needs to be connected. Nothing is ever faked.
   ========================================================================== */
import { CONFIG, isConfigured } from './config.js';
import * as SEED from './content.js';

import { compared, withCompared } from './compareframe.js';

export class NotConfiguredError extends Error {
  constructor(what = 'This feature') {
    super(`${what} needs the CRDC backend, which has not been connected yet. See README → Setup.`);
    this.name = 'NotConfiguredError';
  }
}

/**
 * When the server says it is busy for a moment (503 with Retry-After: too many database connections at once),
 * wait a little — a random share, so a page's many requests do not all come back together — and try again.
 * Safe for every request: the server answers this before it has done anything.
 */
async function busyRetryFetch(input, init) {
  for (let attempt = 0; ; attempt++) {
    const res = await fetch(input, init);
    const wait = res.status === 503 ? Number(res.headers.get('Retry-After')) : 0;
    if (!wait || attempt >= 2 || (init?.body && typeof init.body.getReader === 'function')) return compared ? withCompared(input, init, res) : res;
    await new Promise((r) => setTimeout(r, wait * 1000 * (0.5 + Math.random()) * (attempt + 1)));
  }
}

let clientPromise = null;
/** Lazily load the vendored Supabase client (UMD build sets window.supabase). */
export function supabase() {
  if (!isConfigured()) return Promise.reject(new NotConfiguredError());
  if (!clientPromise) {
    clientPromise = new Promise((resolve, reject) => {
      if (window.supabase?.createClient) return resolve(window.supabase);
      const s = document.createElement('script');
      s.src = new URL('./vendor/supabase.js', import.meta.url).href;
      s.onload = () => resolve(window.supabase);
      s.onerror = () => reject(new Error('Could not load the database client'));
      document.head.appendChild(s);
    }).then((lib) => lib.createClient(CONFIG.SUPABASE_URL, CONFIG.SUPABASE_ANON_KEY, {
      auth: { persistSession: true, autoRefreshToken: true, detectSessionInUrl: true },
      global: { fetch: busyRetryFetch },
    }));
  }
  return clientPromise;
}

/** Unwrap a Supabase response, throwing a readable error. */
export function must({ data, error }) {
  if (error) throw new Error(error.message || 'Request failed');
  return data;
}

const byOrder = (a, b) => (a.sort ?? 0) - (b.sort ?? 0);
const isPublic = (e) => ['published', 'scheduled'].includes(e.status) && (!e.publish_at || new Date(e.publish_at) <= new Date());
const withId = (o) => ({ id: o.id ?? o.slug, ...o });

/* ------------------------------------------------------------- settings -- */
const settingsCache = new Map();
/** Read a settings document (merged over the starter defaults). */
export async function getSetting(key) {
  if (settingsCache.has(key)) return settingsCache.get(key);
  const fallback = SEED.SETTINGS[key] ?? {};
  let value = fallback;
  if (isConfigured()) {
    try {
      const db = await supabase();
      const { data } = await db.from('site_settings').select('value').eq('key', key).maybeSingle();
      if (data?.value) value = Array.isArray(fallback) || Array.isArray(data.value) ? data.value : { ...fallback, ...data.value };
    } catch (e) { console.warn('[crdc] settings fallback for', key, e.message); }
  }
  settingsCache.set(key, value);
  return value;
}

export async function saveSetting(key, value) {
  const db = await supabase();
  const { data: { user } } = await db.auth.getUser();
  must(await db.from('site_settings').upsert({ key, value, updated_at: new Date().toISOString(), updated_by: user?.id }));
  settingsCache.set(key, value);
}

/* -------------------------------------------------------------- entries -- */
/** Published entries of a collection. opts: { category, limit, tag, order } */
/** The website menu, built from Admin → Site structure. Falls back to the older Settings → Navigation
 *  list (and the starter menu) when the structure is not available, e.g. on the GitHub Pages preview. */
let navCache;
export async function getNav() {
  navCache ??= (async () => {
    if (isConfigured()) {
      try {
        const r = await invoke('structure', { action: 'nav' });
        if (Array.isArray(r?.nav) && r.nav.length) return r.nav;
      } catch (e) { console.warn('[crdc] menu from settings:', e.message); }
    }
    return getSetting('nav');
  })();
  return navCache;
}

/** One published category of the site structure, by its web address. */
export async function getCategory(slug) {
  if (!isConfigured()) return null;
  return (await invoke('structure', { action: 'category', slug })).category;
}

/** Published posts of a category the administrator added (entries.category_id). */
export async function listCategoryEntries(categoryId, opts = {}) {
  if (!isConfigured()) return [];
  const db = await supabase();
  let q = db.from('entries').select('*').eq('category_id', categoryId).in('status', ['published', 'scheduled'])
    .or(`publish_at.is.null,publish_at.lte.${new Date().toISOString()}`).order('sort').order('publish_at', { ascending: false });
  if (opts.slug) q = q.eq('slug', opts.slug);
  if (opts.limit) q = q.limit(opts.limit);
  return must(await q);
}

export async function listEntries(collection, opts = {}) {
  if (!isConfigured()) {
    let rows = SEED.ENTRIES.filter((e) => e.collection === collection && isPublic(e)).map(withId);
    if (opts.category) rows = rows.filter((r) => r.category === opts.category);
    rows.sort(opts.order === 'date' ? (a, b) => new Date(b.publish_at ?? 0) - new Date(a.publish_at ?? 0) : byOrder);
    return opts.limit ? rows.slice(0, opts.limit) : rows;
  }
  const db = await supabase();
  let q = db.from('entries').select('*').eq('collection', collection).in('status', ['published', 'scheduled'])
    .or(`publish_at.is.null,publish_at.lte.${new Date().toISOString()}`);
  if (opts.category) q = q.eq('category', opts.category);
  if (opts.tag) q = q.contains('tags', [opts.tag]);
  q = opts.order === 'date' ? q.order('publish_at', { ascending: false }) : q.order('sort').order('publish_at', { ascending: false });
  if (opts.limit) q = q.limit(opts.limit);
  return must(await q);
}

export async function getEntry(collection, slug) {
  if (!isConfigured()) {
    const e = SEED.ENTRIES.find((x) => x.collection === collection && x.slug === slug && isPublic(x));
    return e ? withId(e) : null;
  }
  const db = await supabase();
  return must(await db.from('entries').select('*').eq('collection', collection).eq('slug', slug).maybeSingle());
}

/* ------------------------------------------------------------- artworks -- */
/* Visitors browse ARTWORK CATEGORY → ARTWORK SERIES → ARTWORK. Without a database (GitHub Pages
   preview), categories and series are built from the starter content. */
const slugOf = (s) => String(s || '').toLowerCase().normalize('NFKD').replace(/[̀-ͯ]/g, '').replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '');
/** Photographs of an artwork as objects; strings (older rows) become public photographs. */
export const artImages = (a) => (a?.images || []).map((im) => (typeof im === 'string' ? { src: im, public: true } : im)).filter((im) => im?.src && im.public !== false);
/** The cover photograph's address. */
export const artCover = (a) => { const l = artImages(a); return (l.find((i) => i.cover) || l[0])?.src || null; };
/** The flags, with the older columns as a fallback. */
export const artFlags = (a) => ({
  available: a.st_available ?? a.availability === 'available', sold: a.st_sold_out ?? a.availability === 'sold',
  larger: !!a.st_part_of_larger, fullImage: !!a.st_enquiry_image,
  enquirePrice: a.st_enquiry_price ?? a.price_mode === 'on_request',
  showPrice: a.show_price ?? (a.price_mode === 'fixed'),
});
/** What a card shows where the price goes. */
export const artPriceLabel = (a) => {
  const f = artFlags(a);
  if (f.sold) return '<span class="badge sold">Sold Out</span>';
  if (a.for_sale === false) return 'Not for sale';   // a collaborator's work while their "sale" switch is off
  if (f.showPrice && a.price_paise > 0) return null;   // the caller formats the price
  if (f.enquirePrice || !f.showPrice) return 'Enquire for price';
  return '';
};
function seedTaxonomy() {
  const cats = SEED.ARTWORK_CATEGORIES.map((c, i) => ({ id: c.slug, slug: c.slug, title: c.label, status: 'published', sort: i }));
  const series = [];
  for (const a of SEED.ARTWORKS) {
    if (!a.series) continue;
    const id = slugOf(a.series);
    if (!series.some((s) => s.id === id)) series.push({ id, slug: id, title: a.series, category_id: a.category, status: 'published', sort: series.length, photos: [], videos: [], related_research: [], related_artworks: [] });
  }
  return { cats, series };
}
const seedWork = (a) => withId({ ...a, category_id: a.category_id ?? a.category, series_id: a.series_id ?? (a.series ? slugOf(a.series) : null) });

export async function listArtworkCategories() {
  if (!isConfigured()) return seedTaxonomy().cats;
  const db = await supabase();
  return must(await db.from('artwork_categories').select('*').eq('status', 'published').order('sort'));
}
export async function getArtworkCategory(slug) {
  if (!isConfigured()) return seedTaxonomy().cats.find((c) => c.slug === slug) || null;
  const db = await supabase();
  return must(await db.from('artwork_categories').select('*').eq('slug', slug).eq('status', 'published').maybeSingle());
}
export async function listArtworkSeries(opts = {}) {
  if (!isConfigured()) { const l = seedTaxonomy().series; return opts.categoryId ? l.filter((s) => s.category_id === opts.categoryId) : l; }
  const db = await supabase();
  let q = db.from('artwork_series').select('*').eq('status', 'published').order('sort');
  if (opts.categoryId) q = q.eq('category_id', opts.categoryId);
  if (opts.ids) q = q.in('id', opts.ids);
  return must(await q);
}
export async function getArtworkSeries(slug) {
  if (!isConfigured()) return seedTaxonomy().series.find((s) => s.slug === slug) || null;
  const db = await supabase();
  return must(await db.from('artwork_series').select('*').eq('slug', slug).eq('status', 'published').maybeSingle());
}
export async function listArtworks(opts = {}) {
  if (!isConfigured()) {
    let rows = SEED.ARTWORKS.filter((a) => a.status === 'published').map(seedWork);
    if (opts.category) rows = rows.filter((a) => a.category === opts.category);
    if (opts.categoryId) rows = rows.filter((a) => a.category_id === opts.categoryId);
    if (opts.seriesId !== undefined) rows = rows.filter((a) => (a.series_id ?? null) === opts.seriesId);
    if (opts.ids) rows = rows.filter((a) => opts.ids.includes(a.id));
    if (opts.featured) rows = rows.filter((a) => a.featured);
    if (opts.whose === 'collaborators') rows = [];   // preview mode has only the founder's work
    rows.sort(byOrder);
    return opts.limit ? rows.slice(0, opts.limit) : rows;
  }
  const db = await supabase();
  let q = db.from('artworks').select('*').eq('status', 'published').order('sort');
  if (opts.category) q = q.eq('category', opts.category);
  if (opts.categoryId) q = q.eq('category_id', opts.categoryId);
  if (opts.seriesId === null) q = q.is('series_id', null); else if (opts.seriesId) q = q.eq('series_id', opts.seriesId);
  if (opts.ids) q = q.in('id', opts.ids);
  if (opts.featured) q = q.eq('featured', true);
  // Founder's artwork (no collaborator) or collaborators' artwork (only those whose "public" switch is on reach visitors).
  if (opts.whose === 'founder') q = q.is('collaborator_id', null); else if (opts.whose === 'collaborators') q = q.not('collaborator_id', 'is', null);
  if (opts.limit) q = q.limit(opts.limit);
  return must(await q);
}
export async function getArtwork(slug) {
  if (!isConfigured()) { const a = SEED.ARTWORKS.find((x) => x.slug === slug); return a ? seedWork(a) : null; }
  const db = await supabase();
  return must(await db.from('artworks').select('*').eq('slug', slug).maybeSingle());
}
export const artworkCategories = () => SEED.ARTWORK_CATEGORIES;

/* -------------------------------------------------------- collaborators -- */
/* Collaborators and their profession categories (api/lib/Collaborators.php). Nothing in preview mode. */
export async function listProfessions() {
  if (!isConfigured()) return [];
  return (await invoke('professions', { action: 'list' })).professions || [];
}
export async function listCollaborators(opts = {}) {
  if (!isConfigured()) return [];
  const db = await supabase();
  let q = db.from('collaborators').select('*').eq('status', 'published').order('sort').order('name');
  if (opts.professionId) q = q.eq('profession_id', opts.professionId);
  if (opts.collabStatus) q = q.eq('collab_status', opts.collabStatus);
  if (opts.featured) q = q.eq('featured', true);
  if (opts.limit) q = q.limit(opts.limit);
  return must(await q);
}
export async function getCollaboratorById(id) {
  if (!isConfigured() || !id) return null;
  const db = await supabase();
  return must(await db.from('collaborators').select('id,slug,name').eq('id', id).maybeSingle());
}
export async function getCollaborator(slug) {
  if (!isConfigured()) return null;
  const db = await supabase();
  return must(await db.from('collaborators').select('*').eq('slug', slug).maybeSingle());
}

/* ---------------------------------------------------------- consultancy -- */
export async function listServiceCategories() {
  if (!isConfigured()) return SEED.SERVICE_CATEGORIES.map(withId).sort(byOrder);
  const db = await supabase();
  return must(await db.from('service_categories').select('*').eq('is_active', true).order('sort'));
}
export async function listServices(category) {
  if (!isConfigured()) return SEED.SERVICES.filter((s) => s.is_active && (!category || s.category === category)).map(withId).sort(byOrder);
  const db = await supabase();
  let q = db.from('services').select('*').eq('is_active', true).order('sort');
  if (category) q = q.eq('category', category);
  return must(await q);
}
export async function getService(slug) {
  if (!isConfigured()) { const s = SEED.SERVICES.find((x) => x.slug === slug); return s ? withId(s) : null; }
  const db = await supabase();
  return must(await db.from('services').select('*').eq('slug', slug).maybeSingle());
}
/** Effective price, mirroring public.service_price() in the database */
export function servicePrice(s) {
  if (!s || s.pricing_type === 'quote') return null;
  const base = s.pricing_type === 'hourly' ? (s.special_price_paise ?? (s.hourly_rate_paise ?? 0) * s.duration_min / 60) : (s.special_price_paise ?? s.price_paise);
  if (base == null) return null;
  return Math.round(base * (1 - (Number(s.discount_percent) || 0) / 100));
}
/** What is paid online at booking (mirrors Booking::serviceCharge on the server): the deposit, the full price, or the client's choice. */
export const serviceCharge = (s, option = 'deposit') => {
  const p = servicePrice(s); if (p == null) return null;
  const choice = s.payment_choice || 'deposit';
  const pct = choice === 'full' || (choice === 'choice' && option === 'full') ? 100 : (Number(s.deposit_percent) || 100);
  return Math.round(p * pct / 100);
};

export async function bookingSettings() {
  if (!isConfigured()) return { timezone: CONFIG.STUDIO_TIMEZONE, cancel_hours: 48, reschedule_hours: 24, max_advance_days: 90 };
  const db = await supabase();
  return must(await db.from('booking_settings').select('*').eq('id', 1).single());
}
export async function availableDates(serviceId, from, to) {
  const db = await supabase();
  return must(await db.rpc('get_available_dates', { p_service: serviceId, p_from: from, p_to: to }));
}
/** One month of the booking calendar: every visible date with its state (open, soon, full, holiday, blocked, closed, past). */
/* opts: { consultant: a teacher the client chose, demo: true for a demo class } (addendum C). */
const bookOpts = (o = {}) => ({ ...(o.consultant ? { p_consultant: o.consultant } : {}), ...(o.demo ? { p_demo: true } : {}) });
export async function bookingCalendar(serviceId, month, opts) {
  const db = await supabase();
  return must(await db.rpc('get_booking_calendar', { p_service: serviceId, p_month: month, ...bookOpts(opts) }));
}
export async function availableSlots(serviceId, date, opts) {
  const db = await supabase();
  return must(await db.rpc('get_available_slots', { p_service: serviceId, p_date: date, ...bookOpts(opts) }));
}

/** The next scheduled class sessions that can be booked (homepage block): one per class, soonest first. */
export async function listUpcomingClasses(limit = 4) {
  if (!isConfigured()) return [];
  const db = await supabase();
  const sessions = must(await db.from('class_sessions').select('id,series_id,service_id,starts_at').eq('status', 'scheduled').gt('starts_at', new Date().toISOString()).order('starts_at').limit(60));
  if (!sessions.length) return [];
  const [series, services] = await Promise.all([
    db.from('class_series').select('id,title,status,booking').in('id', [...new Set(sessions.map((s) => s.series_id))]).then(must),
    db.from('services').select('id,slug,title,image,is_active').in('id', [...new Set(sessions.map((s) => s.service_id))]).then(must),
  ]);
  const out = []; const seen = new Set();
  for (const s of sessions) {
    const x = series.find((r) => r.id === s.series_id); const v = services.find((r) => r.id === s.service_id);
    if (!x || !v || x.status !== 'open' || !v.is_active || seen.has(x.id)) continue;
    seen.add(x.id);
    const slots = await availableSlots(v.id, new Date(s.starts_at).toLocaleDateString('en-CA', { timeZone: CONFIG.STUDIO_TIMEZONE || 'Asia/Kolkata' })).catch(() => []);
    const me = slots.find((z) => z.session_id === s.id);
    if (x.booking === 'series' && !me) continue;   // only a course's first session is bookable
    out.push({ slug: v.slug, title: x.title || v.title, image: v.image, starts_at: s.starts_at, date: new Date(s.starts_at).toLocaleDateString('en-CA', { timeZone: CONFIG.STUDIO_TIMEZONE || 'Asia/Kolkata' }), seats_left: me ? me.seats_left : 0 });
    if (out.length >= limit) break;
  }
  return out;
}

/* -------------------------------------------------------------- courses -- */
export async function listCourses() {
  if (!isConfigured()) return SEED.COURSES.map(withId);
  const db = await supabase();
  return must(await db.from('courses').select('*').in('status', ['published', 'closed']).order('sort').order('starts_on'));
}

/* ------------------------------------------------- submissions & uploads -- */
/**
 * Upload files to the private uploads bucket. Signed-in users write into
 * their own folder; visitors into anon/ (write-only). Returns [{path,name,size,type}].
 */
export async function uploadFiles(files, { bucket = CONFIG.UPLOADS_BUCKET, folder: dir = null, quiet = false } = {}) {
  if (!files?.length) return [];
  const db = await supabase();
  const { data: { user } } = await db.auth.getUser();
  const folder = dir || (bucket === CONFIG.MEDIA_BUCKET ? new Date().toISOString().slice(0, 7) : (user ? user.id : 'anon'));
  for (const f of files) if (f.size > CONFIG.MAX_UPLOAD_MB * 1024 * 1024) throw new Error(`${f.name} is larger than ${CONFIG.MAX_UPLOAD_MB} MB`);
  // Each file gets a line in the Uploads box: its name, the real percentage sent, "Uploaded ✓", or the error with Retry.
  const { sendFile, trayLine, withRetry } = await import('./uploads.js');
  const { data: { session } } = await db.auth.getSession();
  const out = [];
  for (const f of files) {
    const safe = f.name.toLowerCase().replace(/[^a-z0-9._-]+/g, '-').slice(-80);
    const path = `${folder}/${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 7)}-${safe}`;
    if (quiet) {   // pictures the website makes by itself: no line in the Uploads box, one more try by itself
      const go = () => sendFile({ bucket, path, blob: f, token: session?.access_token }); await go().catch(go);
    } else {
      const line = trayLine(f.name);
      await withRetry(line, () => sendFile({ bucket, path, blob: f, token: session?.access_token, onProgress: (p) => line.progress(p, 'Uploading', p) }));
      line.done('Upload complete ✓');
    }
    out.push({ path, name: f.name, size: f.size, type: f.type, url: bucket === CONFIG.MEDIA_BUCKET ? db.storage.from(bucket).getPublicUrl(path).data.publicUrl : undefined });
  }
  return out;
}
/** Time-limited link to a private upload (staff or owner only, enforced by storage RLS) */
export async function signedUrl(path, seconds = 600) {
  const db = await supabase();
  return must(await db.storage.from(CONFIG.UPLOADS_BUCKET).createSignedUrl(path, seconds)).signedUrl;
}

/** Submit a form (commission, material, collaboration, enquiry...).
 *  captcha_token: from captchaToken(form) when bot protection is on, or captcha: () => captchaToken(form) to ask after the uploads. */
export async function submitRequest(kind, { name, email, phone, subject, data, files, captcha_token, captcha }) {
  if (!isConfigured()) throw new NotConfiguredError('Sending this form');
  const db = await supabase();
  const { data: { user } } = await db.auth.getUser();
  const attachments = await uploadFiles(files);
  // captcha: a function that asks Cloudflare for a token. It runs only now, after the (possibly slow) uploads of
  // reference pictures, so the single-use token is fresh when the server checks it.
  if (captcha) captcha_token = await captcha();
  let id;
  if (captcha_token !== undefined) {
    // Bot protection on: the server checks the token before storing anything.
    const send = (t) => invoke('submit-form', { type: 'request', captcha_token: t, kind, name, email, phone, subject, data, attachments });
    try { ({ id } = await send(captcha_token)); }
    catch (err) {
      // A token that expired or was already used (Cloudflare "timeout-or-duplicate"): nothing was stored, so ask once more.
      if (!captcha || err.errorCode !== 'captcha_failed' || !/timeout-or-duplicate/.test(err.message)) throw err;
      ({ id } = await send(await captcha()));
    }
  } else {
    // Insert without reading back: visitors may create requests but not read them (RLS).
    id = crypto.randomUUID();
    must(await db.from('requests').insert({ id, kind, name, email, phone, subject, data, attachments, user_id: user?.id ?? null }));
  }
  // Confirmation emails (non-blocking: the request is already safely stored)
  invoke('notify', { type: 'request', id }).catch((e) => console.warn('[crdc] notify', e.message));
  return { id };
}

export async function subscribeNewsletter(email, source = 'footer', captcha_token) {
  if (!isConfigured()) throw new NotConfiguredError('Newsletter sign-up');
  if (captcha_token !== undefined) { await invoke('submit-form', { type: 'newsletter', captcha_token, email, source }); return; }
  const db = await supabase();
  const { error } = await db.from('newsletter_subscribers').insert({ email, source });
  if (error && !/duplicate|unique/i.test(error.message)) throw new Error(error.message);
}

/** Call an Edge Function with the user's session. */
export async function invoke(fn, body) {
  const db = await supabase();
  const { data, error } = await db.functions.invoke(fn, { body });
  if (error) {
    let message = error.message;
    let j = null;
    try { j = await error.context?.json?.(); if (j?.error) message = j.error; } catch { /* keep message */ }
    const err = new Error(message); err.code = error.context?.status; err.errorCode = j?.code; err.details = j?.details; throw err;
  }
  return data;
}

/** Privacy-friendly page view (no cookies, random per-browser id). */
export async function trackView() {
  if (!isConfigured() || compared || navigator.doNotTrack === '1') return;
  try {
    let v = localStorage.getItem('crdc.v');
    if (!v) { v = Math.random().toString(36).slice(2) + Date.now().toString(36); localStorage.setItem('crdc.v', v); }
    const db = await supabase();
    await db.rpc('track_view', { p_path: location.pathname.replace(/^.*\/(?=[^/]*\/?[^/]*$)/, '/') + location.search, p_ref: document.referrer ? new URL(document.referrer).host : '', p_visitor: v });
  } catch { /* analytics must never break the page */ }
}

export { SEED };
