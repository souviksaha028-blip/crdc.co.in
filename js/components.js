// FILE #503 · HEADER, MENU, FOOTER (links, footer text), pop-ups, helpers · see docs/FILE-MAP.md
/* ==========================================================================
   CRDC — Shared components and utilities
   Header, navigation, footer, reveal animations, lightbox, toasts, dialogs,
   formatting and safe HTML helpers used by every page.
   ========================================================================== */
import DOMPurify from './vendor/purify.es.mjs';
import { CONFIG, isConfigured } from './config.js';
import { getSetting, getNav, subscribeNewsletter, NotConfiguredError } from './database.js';
import { captchaToken } from './captcha.js';
import { applyCachedTypography, applyTypography, typographyPreview } from './typography.js';

/* ----------------------------------------------------------- basics ----- */
export const $ = (sel, root = document) => root.querySelector(sel);
export const $$ = (sel, root = document) => [...root.querySelectorAll(sel)];
export const root = () => document.body.dataset.root || '';

/** Escape text for safe interpolation into HTML templates. */
export const esc = (v) => String(v ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));

/** Sanitise rich text written in the admin editor before rendering it. */
export const safeHTML = (html) => DOMPurify.sanitize(String(html ?? ''), {
  ADD_TAGS: ['iframe', 'video', 'source', 'figure', 'figcaption'],
  ADD_ATTR: ['allow', 'allowfullscreen', 'frameborder', 'controls', 'poster', 'loading', 'target'],
  FORBID_TAGS: ['style', 'form', 'input', 'script'],
}).replace(/<iframe(?![^>]*src="https:\/\/(www\.youtube(-nocookie)?\.com|player\.vimeo\.com)\/)[^>]*><\/iframe>/g, '');

/** Each public page has its own folder: pages/<name>/<name>.html. A bare page name such as 'about.html'
 *  (menus, saved links, text written in the admin editor) is found there. Keep in step with PUBLIC in tools/build_pages.py. */
const PUBLIC_PAGES = new Set([
  'about', 'artwork', 'artwork-details', 'artworks', 'booking', 'cart',
  'checkout', 'client-booking', 'collaborations', 'collaborator', 'collaborators', 'commissions', 'concept', 'concepts', 'consultancy', 'conservation',
  'contact', 'education', 'encyclopedia', 'exhibitions', 'faq', 'fellowship',
  'founder', 'founding-story', 'gallery', 'interviews', 'journal', 'library',
  'materials', 'payment-process', 'post', 'privacy', 'publications', 'research',
  'research-project', 'service', 'timeline', 'students', 'student', 'student-work', 'guardian', 'pay', 'topic', 'search', 'chitrankan-studio', 'page',
]);
const BARE_PAGE = /^([a-z0-9-]+)\.html(?:[?#]|$)/i;
const isPublicPage = (p) => PUBLIC_PAGES.has(BARE_PAGE.exec(p)?.[1]);
const inPages = (p) => (isPublicPage(p) ? `pages/${BARE_PAGE.exec(p)[1]}/${p}` : p);
/** Point bare page links inside rendered content (e.g. rich text from the database) at their real folder. */
export const fixPageLinks = (el = document) => el.querySelectorAll?.('a[href]').forEach((a) => {
  const h = a.getAttribute('href');
  if (isPublicPage(h) && !a.closest('[contenteditable]')) a.setAttribute('href', url(h));
});
/** Resolve an asset or page path relative to the site root (pages live in subfolders too). */
export const url = (p) => (!p ? '' : /^(https?:|data:|blob:|mailto:|tel:|#|\/)/.test(p) ? p : root() + inPages(p));
/** Smaller variant of a bundled image when one exists (…-sm.jpg). */
export const thumb = (p) => (p && /^assets\/images\/.+\.jpg$/.test(p) && !p.endsWith('-sm.jpg') ? url(p.replace(/\.jpg$/, '-sm.jpg')) : url(p));

export const qs = (k) => new URLSearchParams(location.search).get(k);

export function money(paise, currency = CONFIG.CURRENCY) {
  if (paise == null) return '';
  return new Intl.NumberFormat(CONFIG.LOCALE, { style: 'currency', currency, maximumFractionDigits: paise % 100 ? 2 : 0 }).format(paise / 100);
}
export function fmtDate(d, opts = { dateStyle: 'long' }) {
  if (!d) return '';
  const date = typeof d === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(d) ? new Date(d + 'T00:00:00') : new Date(d);
  return new Intl.DateTimeFormat('en-GB', opts).format(date);
}
/* Times are written the Indian way, 12-hour with AM/PM ("6:30 PM"); a full date and time also names its zone ("… 6:30 PM IST"). */
const ampm = (s) => s.replace(/\b(am|pm)\b/gi, (m) => m.toUpperCase());
export function fmtTime(d, tz) {
  return ampm(new Intl.DateTimeFormat('en-IN', { hour: 'numeric', minute: '2-digit', hour12: true, timeZone: tz }).format(new Date(d)));
}
export function fmtDateTime(d, tz) {
  const t = ampm(new Intl.DateTimeFormat('en-IN', { weekday: 'long', day: 'numeric', month: 'long', year: 'numeric', hour: 'numeric', minute: '2-digit', hour12: true, timeZone: tz }).format(new Date(d)));
  return `${t} ${tzAbbr(tz || userTimeZone(), new Date(d))}`;
}
const tzPart = (z, d, o, l) => { try { return new Intl.DateTimeFormat(l, { timeZone: z, ...o }).formatToParts(d).find((x) => x.type === 'timeZoneName')?.value || ''; } catch { return ''; } };
/** UTC offset of a zone on a date: "UTC+5:30", "UTC+0", "UTC-5". */
export const tzOffset = (z, d = new Date()) => (tzPart(z, d, { timeZoneName: 'shortOffset' }, 'en-GB') || 'GMT').replace(/^GMT/, 'UTC').replace(/^UTC$/, 'UTC+0');
/** Short name of a zone: IST, GMT, EST, GST…; the UTC offset where a zone has no common short name. */
export function tzAbbr(z, d = new Date()) {
  for (const l of ['en-IN', 'en-US']) { const s = tzPart(z, d, { timeZoneName: 'short' }, l); if (s && !/^(GMT|UTC)[+-]/.test(s)) return s === 'GMT' && z === 'UTC' ? 'UTC' : s; }
  return tzOffset(z, d);
}
/** A zone as people read it: "India Standard Time (IST, UTC+5:30) · Kolkata". */
export function zoneLabel(z, d = new Date()) {
  if (z === 'UTC') return 'Coordinated Universal Time (UTC)';
  const long = tzPart(z, d, { timeZoneName: 'long' }, 'en-IN'); const ab = tzAbbr(z, d); const off = tzOffset(z, d);
  return `${long || z} (${ab === off ? off : `${ab}, ${off}`}) · ${z.split('/').pop().replace(/_/g, ' ')}`;
}
export const COMMON_TZ = ['Asia/Kolkata', 'Asia/Dubai', 'Asia/Singapore', 'Asia/Tokyo', 'Europe/London', 'Europe/Paris', 'Europe/Berlin', 'America/New_York', 'America/Chicago', 'America/Los_Angeles', 'Australia/Sydney', 'Africa/Johannesburg', 'UTC'];
/** <option>s for a time zone picker: IST first, then common zones, then every other zone. */
export function tzOptions(selected) {
  if (selected === 'Asia/Calcutta') selected = 'Asia/Kolkata';
  let all = []; try { all = Intl.supportedValuesOf('timeZone'); } catch { /* older browsers: common zones only */ }
  const common = [...new Set([...COMMON_TZ, ...(selected && !COMMON_TZ.includes(selected) ? [selected] : [])])];
  const rest = all.filter((z) => !common.includes(z) && z !== 'Asia/Calcutta');
  const opt = (z) => `<option value="${esc(z)}" ${z === selected ? 'selected' : ''}>${esc(zoneLabel(z))}</option>`;
  return `<optgroup label="Common time zones">${common.map(opt).join('')}</optgroup>${rest.length ? `<optgroup label="All time zones">${rest.map(opt).join('')}</optgroup>` : ''}`;
}
export const userTimeZone = () => Intl.DateTimeFormat().resolvedOptions().timeZone || CONFIG.STUDIO_TIMEZONE;
export const statusLabel = (s) => String(s ?? '').replace(/_/g, ' ');
export function statusBadge(s) {
  const cls = /paid|confirmed|completed|delivered|published|accepted|available|refunded/.test(s) ? 'ok'
    : /cancel|reject|declin|failed|expired|sold/.test(s) ? 'sold' : /pending|new|review|draft|sent|reserved|waitlist|interest/.test(s) ? 'warn' : 'info';
  return `<span class="badge ${cls}">${esc(statusLabel(s))}</span>`;
}

/* ------------------------------------------------------------ icons ----- */
export const icon = {
  arrow: '<svg viewBox="0 0 24 12" aria-hidden="true"><path d="M0 6h22M17 1l5 5-5 5"/></svg>',
  left: '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M15 4l-8 8 8 8"/></svg>',
  right: '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M9 4l8 8-8 8"/></svg>',
  close: '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M5 5l14 14M19 5L5 19"/></svg>',
  menu: '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M3 8h18M3 16h18"/></svg>',
  user: '<svg viewBox="0 0 24 24" aria-hidden="true"><circle cx="12" cy="8" r="4"/><path d="M4 21c1.5-4 4.5-6 8-6s6.5 2 8 6"/></svg>',
  bag: '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M5 8h14l-1 13H6L5 8z"/><path d="M9 8V6a3 3 0 016 0v2"/></svg>',
  search: '<svg viewBox="0 0 24 24" aria-hidden="true"><circle cx="11" cy="11" r="7"/><path d="M20 20l-4-4"/></svg>',
  bell: '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M6 17V11a6 6 0 0112 0v6l2 2H4l2-2z"/><path d="M10 21h4"/></svg>',
};
export const arrowLink = (href, label, cls = '') => `<a class="link-arrow ${cls}" href="${esc(url(href))}">${esc(label)} ${icon.arrow}</a>`;

/* ------------------------------------------------------------ toast ----- */
export function toast(message, type = 'info', ms = 5200) {
  let stack = $('.toast-stack');
  if (!stack) { stack = document.createElement('div'); stack.className = 'toast-stack'; stack.setAttribute('role', 'status'); stack.setAttribute('aria-live', 'polite'); document.body.appendChild(stack); }
  const t = document.createElement('div');
  t.className = `toast ${type}`; t.textContent = message;
  stack.appendChild(t);
  // Above an open window (dialog) too: the browser's top layer.
  if (stack.showPopover) { stack.popover = 'manual'; if (stack.matches(':popover-open')) stack.hidePopover(); stack.showPopover(); }
  setTimeout(() => t.remove(), ms);
}
/** Show an error, with a specific explanation when the backend is not connected. */
export function showError(err, target) {
  console.error(err);
  const msg = err instanceof NotConfiguredError ? err.message : (err?.message || 'Something went wrong. Please try again.');
  if (target) target.innerHTML = notice(err instanceof NotConfiguredError ? 'config' : 'error', err instanceof NotConfiguredError ? 'Backend not connected' : 'Something went wrong', msg);
  else toast(msg, 'error', 8000);
}
export const notice = (type, title, text) => `<div class="notice ${type}" role="${type === 'error' ? 'alert' : 'status'}"><strong>${esc(title)}</strong>${esc(text)}</div>`;
export const configNotice = (what) => notice('config', 'Preview mode', `${what} will work once the CRDC backend (Supabase) is connected. Nothing is processed in preview mode.`);

/* ------------------------------------------------------------ dialog ---- */
export function dialog({ title, body, actions = [{ label: 'Close', value: null }] }) {
  return new Promise((resolve) => {
    const d = document.createElement('dialog');
    d.className = 'modal';
    d.innerHTML = `<div class="modal-head"><h3>${esc(title)}</h3><button class="icon-btn" data-v="__close" aria-label="Close">${icon.close}</button></div>
      <div class="modal-body">${body}</div>
      <div class="modal-foot">${actions.map((a, i) => `<button class="btn ${a.ghost ? 'ghost' : ''} small" data-i="${i}">${esc(a.label)}</button>`).join('')}</div>`;
    document.body.appendChild(d);
    d.addEventListener('click', (e) => {
      const b = e.target.closest('button[data-i], button[data-v]');
      if (!b) return;
      const a = b.dataset.i != null ? actions[+b.dataset.i] : { value: null };
      if (a.validate && !a.validate(d)) return;
      d.close(); d.remove(); resolve(a.collect ? a.collect(d) : a.value);
    });
    d.addEventListener('cancel', () => { d.remove(); resolve(null); });
    d.showModal();
  });
}
export const confirmDialog = (title, text, okLabel = 'Confirm') =>
  dialog({ title, body: `<p>${esc(text)}</p>`, actions: [{ label: 'Cancel', value: false, ghost: true }, { label: okLabel, value: true }] });

/* ---------------------------------------------------------- lightbox ---- */
let lb;
export function openLightbox(items, index = 0) {
  if (!lb) {
    lb = document.createElement('div');
    lb.className = 'lightbox'; lb.setAttribute('role', 'dialog'); lb.setAttribute('aria-modal', 'true'); lb.setAttribute('aria-label', 'Image viewer');
    lb.innerHTML = `<figure><img alt=""></figure><div class="lb-cap"><strong></strong><span></span></div>
      <button class="circle-btn lb-btn lb-prev" aria-label="Previous">${icon.left}</button><button class="circle-btn lb-btn lb-next" aria-label="Next">${icon.right}</button>
      <button class="circle-btn lb-close" aria-label="Close">${icon.close}</button>`;
    document.body.appendChild(lb);
    lb.addEventListener('click', (e) => {
      if (e.target.closest('.lb-prev')) step(-1); else if (e.target.closest('.lb-next')) step(1);
      else if (e.target.closest('.lb-close') || e.target === lb || e.target.tagName === 'FIGURE') close();
    });
    document.addEventListener('keydown', (e) => {
      if (!lb.classList.contains('is-open')) return;
      if (e.key === 'Escape') close(); if (e.key === 'ArrowLeft') step(-1); if (e.key === 'ArrowRight') step(1);
    });
  }
  let i = index; let last = document.activeElement;
  const show = () => {
    const it = items[i];
    $('img', lb).src = url(it.src); $('img', lb).alt = it.title || it.caption || '';
    $('strong', lb).textContent = it.title || ''; $('span', lb).textContent = it.caption || '';
    $$('.lb-btn', lb).forEach((b) => (b.hidden = items.length < 2));
  };
  const step = (d) => { i = (i + d + items.length) % items.length; show(); };
  const close = () => { lb.classList.remove('is-open'); document.body.style.overflow = ''; last?.focus?.(); };
  lb._step = step; show();
  lb.classList.add('is-open'); document.body.style.overflow = 'hidden'; $('.lb-close', lb).focus();
}
/** Make every [data-lightbox] element in a container open the viewer for its group. */
export function bindLightbox(container = document) {
  container.addEventListener('click', (e) => {
    const t = e.target.closest('[data-lightbox]');
    if (!t) return;
    e.preventDefault();
    const group = $$(`[data-lightbox="${t.dataset.lightbox}"]`, container);
    openLightbox(group.map((g) => ({ src: g.dataset.src, title: g.dataset.title, caption: g.dataset.caption })), group.indexOf(t));
  });
}

/* ----------------------------------------------------------- reveal ----- */
let io;
export function reveal(scope = document) {
  if (!('IntersectionObserver' in window)) { $$('.reveal, .reveal-line, .draw-line', scope).forEach((el) => el.classList.add('is-in')); return; }
  io ??= new IntersectionObserver((entries) => entries.forEach((en) => {
    if (en.isIntersecting) { en.target.classList.add('is-in'); io.unobserve(en.target); }
  }), { rootMargin: '0px 0px -8% 0px', threshold: 0.08 });
  $$('.reveal:not(.is-in), .reveal-line:not(.is-in), [data-reveal]:not(.is-in)', scope).forEach((el) => io.observe(el));
}

applyCachedTypography();

/* ------------------------------------------------------ header/footer --- */
const cartCount = () => { try { return JSON.parse(localStorage.getItem('crdc.cart') || '[]').length; } catch { return 0; } };
export const updateCartCount = () => $$('[data-cart-count]').forEach((el) => { const n = cartCount(); el.textContent = n; el.hidden = !n; });

function isCurrent(href) {
  const here = location.pathname.split('/').pop() || 'index.html';
  return href && href.split('?')[0] === here;
}

export async function renderLayout() {
  const [site, nav, footer] = await Promise.all([getSetting('site'), getNav(), getSetting('footer')]);
  const header = $('#site-header');
  const area = document.body.dataset.area || 'public';
  if (header) {
    const navHtml = nav.map((item, i) => item.children ? `
      <div class="nav-item"><button class="nav-link" aria-expanded="false" aria-controls="np-${i}">${esc(item.label)} <span class="caret"></span></button>
        <div class="nav-panel" id="np-${i}">${item.children.map((c) => `<a href="${esc(url(c.href))}" ${isCurrent(c.href) ? 'aria-current="page"' : ''}><strong>${esc(c.label)}</strong><span>${esc(c.note || '')}</span></a>`).join('')}</div></div>`
      : `<div class="nav-item"><a class="nav-link" href="${esc(url(item.href))}" ${isCurrent(item.href) ? 'aria-current="page"' : ''}>${esc(item.label)}</a></div>`).join('');
    header.outerHTML = `
      <a class="skip-link" href="#main">Skip to content</a>
      <header class="site-header" id="site-header">
        <div class="header-inner">
          <a class="brand" href="${url('index.html')}" aria-label="${esc(site.name)} — home">
            <span class="brand-word">CRDC</span><span class="brand-sub">${esc(site.descriptor?.split(' · ').slice(0, 2).join(' · ') || '')}</span>
          </a>
          ${area === 'public' ? `<nav class="nav" aria-label="Main">${navHtml}</nav>` : ''}
          <div class="header-actions">
            ${area !== 'admin' ? `<button type="button" class="icon-btn" data-search-open aria-label="Search" aria-expanded="false" aria-controls="site-search">${icon.search}</button>` : ''}
            ${area !== 'admin' ? `<a class="icon-btn" href="${url('cart.html')}" aria-label="Cart">${icon.bag}<span class="count" data-cart-count hidden>0</span></a>` : ''}
            <a class="icon-btn" href="${url(area === 'admin' ? 'admin/dashboard.html' : area === 'collaborator' ? 'collaborator/dashboard.html' : 'customer/dashboard.html')}" aria-label="Account" data-account>${icon.user}</a>
            ${area === 'public' ? `<a class="btn small gold book-cta" href="${url('booking.html')}">Book a consultation</a>` : ''}
            <button class="icon-btn menu-toggle" aria-label="Open menu" aria-expanded="false" aria-controls="drawer">${icon.menu}</button>
          </div>
        </div>
        ${area !== 'admin' ? `<div class="site-search" id="site-search" hidden>
          <form class="search-bar" role="search" action="${url('search.html')}" method="get">
            <label class="visually-hidden" for="site-search-q">Search CRDC</label>
            <span class="search-bar-icon" aria-hidden="true">${icon.search}</span>
            <input id="site-search-q" name="q" type="search" placeholder="Search artworks, research, collaborators, materials…" maxlength="100" enterkeyhint="search">
            <button class="btn small" type="submit">Search</button>
            <button type="button" class="icon-btn" data-search-close aria-label="Close search">${icon.close}</button>
          </form>
          <div class="sr-quick" data-search-results hidden></div>
        </div>` : ''}
      </header>
      <div class="drawer" id="drawer" aria-hidden="true">
        <button class="icon-btn drawer-close" aria-label="Close menu">${icon.close}</button>
        <form class="drawer-search" role="search" action="${url('search.html')}" method="get"><label class="visually-hidden" for="drawer-q">Search CRDC</label><input id="drawer-q" name="q" type="search" placeholder="Search CRDC" maxlength="100" enterkeyhint="search"><button class="icon-btn" type="submit" aria-label="Search">${icon.search}</button></form>
        ${nav.map((item) => item.children ? `<h4>${esc(item.label)}</h4>${item.children.map((c) => `<a href="${esc(url(c.href))}">${esc(c.label)}</a>`).join('')}` : `<h4>${esc(item.label)}</h4><a href="${esc(url(item.href))}">${esc(item.label)}</a>`).join('')}
        <h4>Account</h4><a href="${url('customer/dashboard.html')}">My account</a><a href="${url('booking.html')}">Book a consultation</a>
      </div>`;
    wireHeader();
  }
  const f = $('#site-footer');
  if (f) {
    const cols = nav.filter((n) => n.children).slice(0, 3);
    f.outerHTML = `
    <footer class="site-footer">
      <div class="wrap">
        <div class="footer-word"><img src="${url('assets/logo/crdc-wordmark-ivory.svg')}" alt="CRDC" width="2490" height="740" loading="lazy"></div>
        <div class="footer-grid">
          <div>
            <p class="footer-dedication">${esc(footer.dedication)}</p>
            <p class="small muted">${esc(footer.note)}</p>
            <form class="footer-news" data-newsletter novalidate>
              <label class="visually-hidden" for="nl-email">Email for the CRDC newsletter</label>
              <input id="nl-email" type="email" name="email" placeholder="Newsletter — your email" required autocomplete="email">
              <input class="hp" tabindex="-1" autocomplete="off" name="website" aria-hidden="true">
              <button class="btn small gold" type="submit">Subscribe</button>
            </form>
          </div>
          ${cols.map((c) => `<div><h4>${esc(c.label)}</h4><ul>${c.children.map((l) => `<li><a href="${esc(url(l.href))}">${esc(l.label)}</a></li>`).join('')}</ul></div>`).join('')}
        </div>
        <div class="footer-bottom">
          <span>© ${new Date().getFullYear()} ${esc(site.name)}${site.expansion ? ' — ' + esc(site.expansion) : ''}. All rights reserved.</span>
          <span><a href="${url('contact.html')}">${esc(site.email)}</a> · ${esc(site.address)}</span>
          <span><a href="${url('faq.html')}">FAQs</a> · <a href="${url('privacy.html')}">Privacy & terms</a> · <a href="${url('payment-process.html')}">Booking & payment</a> · <a href="${url('admin/login.html')}">Staff</a></span>
        </div>
      </div>
    </footer>`;
    const form = $('[data-newsletter]');
    form?.addEventListener('submit', async (e) => {
      e.preventDefault();
      if (form.website.value) return; // honeypot
      if (!form.email.checkValidity()) { toast('Please enter a valid email address.', 'error'); return; }
      try { await subscribeNewsletter(form.email.value.trim(), 'footer', await captchaToken(form)); form.reset(); toast('Thank you — you are subscribed.', 'success'); }
      catch (err) { showError(err); }
    });
  }
  updateCartCount();
  applyTheme();
  if (!typographyPreview()) applyTypography(getSetting);
}

function wireHeader() {
  const header = $('.site-header');
  let lastY = 0;
  const onScroll = () => {
    const y = scrollY; const dark = document.body.dataset.hero === 'dark';
    header.classList.toggle('is-solid', y > 40 || !dark);
    header.classList.toggle('on-dark', dark && y > 40 && y < innerHeight * 0.8);
    header.classList.toggle('is-hidden', y > 400 && y > lastY && !$('.nav-item.is-open'));
    lastY = y;
  };
  addEventListener('scroll', onScroll, { passive: true }); onScroll();
  window.crdcHeaderRefresh = onScroll;

  /* Search: the magnifier (or "/") opens a search box under the header with results as you type
     (js/search.js, loaded the first time it is opened). Enter opens the full results page. */
  const sBtn = $('[data-search-open]'); const sBox = $('#site-search');
  if (sBtn && sBox) {
    const input = $('input', sBox); let wired = null;
    const openSearch = async (open) => {
      sBox.hidden = !open; sBtn.setAttribute('aria-expanded', String(open)); header.classList.toggle('is-searching', open);
      if (!open) { wired?.close(); return; }
      header.classList.remove('is-hidden'); input.focus();
      if (!wired) {
        const { quickSearch, sitePages } = await import('./search.js');
        wired = quickSearch(input, $('[data-search-results]', sBox), { scope: 'site', pages: sitePages, pagesKey: 'pages', pagesLabel: 'Pages' });
        if (input.value.trim()) input.dispatchEvent(new Event('input'));
      }
    };
    sBtn.addEventListener('click', () => openSearch(sBox.hidden));
    $('[data-search-close]', sBox).addEventListener('click', () => { openSearch(false); sBtn.focus(); });
    sBox.addEventListener('keydown', (e) => { if (e.key === 'Escape' && !$('[data-search-results]', sBox).innerHTML) { openSearch(false); sBtn.focus(); } });
    document.addEventListener('keydown', (e) => {
      if (e.key !== '/' || e.ctrlKey || e.metaKey || e.altKey || e.target.closest('input, textarea, select, [contenteditable]')) return;
      e.preventDefault(); openSearch(true);
    });
  }

  /* Keep each menu panel inside the window: a panel centred under the first or last heading
     would otherwise run past the edge (seen on iPad landscape). Measured each time it may open. */
  const fitPanel = (item) => {
    const panel = $('.nav-panel', item); if (!panel) return;
    const pad = 16; const r = item.getBoundingClientRect(); const w = panel.offsetWidth;
    const left = r.left + r.width / 2 - w / 2;
    const shift = Math.max(pad - left, Math.min(0, innerWidth - pad - (left + w)));
    panel.style.setProperty('--nav-shift', `${Math.round(shift)}px`);
  };
  $$('.nav-item').forEach((item) => ['pointerenter', 'focusin'].forEach((ev) => item.addEventListener(ev, () => fitPanel(item))));
  addEventListener('resize', () => $$('.nav-item.is-open').forEach(fitPanel), { passive: true });
  $$('.nav-item > button').forEach((b) => b.addEventListener('click', () => {
    const item = b.parentElement; const open = !item.classList.contains('is-open');
    $$('.nav-item.is-open').forEach((x) => { x.classList.remove('is-open'); $('button', x).setAttribute('aria-expanded', 'false'); });
    if (open) fitPanel(item);
    item.classList.toggle('is-open', open); b.setAttribute('aria-expanded', String(open));
  }));
  document.addEventListener('click', (e) => { if (!e.target.closest('.nav-item')) $$('.nav-item.is-open').forEach((x) => x.classList.remove('is-open')); });
  document.addEventListener('keydown', (e) => { if (e.key === 'Escape') $$('.nav-item.is-open').forEach((x) => x.classList.remove('is-open')); });

  const drawer = $('#drawer'); const toggle = $('.menu-toggle');
  const setDrawer = (open) => { drawer.classList.toggle('is-open', open); drawer.setAttribute('aria-hidden', String(!open)); toggle?.setAttribute('aria-expanded', String(open)); document.body.style.overflow = open ? 'hidden' : ''; if (open) $('a', drawer)?.focus(); };
  toggle?.addEventListener('click', () => setDrawer(true));
  $('.drawer-close')?.addEventListener('click', () => setDrawer(false));
}

/** Admin-chosen colours (Settings → Theme) become CSS variables. */
async function applyTheme() {
  if (!isConfigured()) return;
  const t = await getSetting('theme');
  const map = { midnight: '--midnight', ultramarine: '--ultramarine', ivory: '--ivory', marble: '--marble', parchment: '--parchment', gold: '--gold', charcoal: '--charcoal' };
  for (const [k, v] of Object.entries(map)) if (/^#[0-9a-f]{3,8}$/i.test(t[k] || '')) document.documentElement.style.setProperty(v, t[k]);
}

/* -------------------------------------------------------- form helpers -- */
/** Basic client-side validation with accessible error messages. Returns true if valid. */
export function validate(form) {
  let ok = true;
  $$('.field-error', form).forEach((e) => e.remove());
  $$('input, select, textarea', form).forEach((el) => {
    if (el.classList.contains('hp') || el.type === 'hidden' || el.disabled) return;
    el.removeAttribute('aria-invalid');
    if (!el.checkValidity()) {
      ok = false; el.setAttribute('aria-invalid', 'true');
      const msg = document.createElement('span'); msg.className = 'field-error'; msg.textContent = el.validationMessage;
      (el.closest('.field') || el.parentElement).appendChild(msg);
    }
  });
  if (!ok) $('[aria-invalid="true"]', form)?.focus();
  return ok;
}
export const formData = (form) => Object.fromEntries(new FormData(form).entries());

/** Drag-and-drop file picker bound to an <input type=file>. Returns a getter for the files. */
export function fileDrop(input) {
  const zone = input.closest('.dropzone') || input.parentElement;
  const list = document.createElement('ul'); list.className = 'file-list'; zone.after(list);
  let files = [];
  const render = () => { list.innerHTML = files.map((f, i) => `<li><span>${esc(f.name)} · ${(f.size / 1048576).toFixed(1)} MB</span><button type="button" class="chip" data-rm="${i}">Remove</button></li>`).join(''); };
  const add = (fl) => { files = [...files, ...fl].slice(0, 10); render(); };
  input.addEventListener('change', () => { add(input.files); input.value = ''; });
  zone.addEventListener('dragover', (e) => { e.preventDefault(); zone.classList.add('is-over'); });
  zone.addEventListener('dragleave', () => zone.classList.remove('is-over'));
  zone.addEventListener('drop', (e) => { e.preventDefault(); zone.classList.remove('is-over'); add(e.dataTransfer.files); });
  list.addEventListener('click', (e) => { const b = e.target.closest('[data-rm]'); if (b) { files.splice(+b.dataset.rm, 1); render(); } });
  return () => files;
}

export function setBusy(btn, busy, label) {
  if (!btn) return;
  if (busy) { btn.dataset.label = btn.textContent; btn.textContent = label || 'Please wait…'; btn.classList.add('is-loading'); btn.disabled = true; }
  else { btn.textContent = btn.dataset.label || btn.textContent; btn.classList.remove('is-loading'); btn.disabled = false; }
}
