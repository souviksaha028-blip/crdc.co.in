// FILE #604 · Consultancy & service pages · see docs/FILE-MAP.md
/* ==========================================================================
   CRDC — Consultancy: category overview and individual service pages
   Prices, durations, modes and availability are managed in
   Admin → Services & pricing and Admin → Calendar.
   ========================================================================== */
import { $, esc, url, thumb, qs, money, safeHTML, arrowLink, reveal, icon, notice, fmtDate } from '../components.js';
import { listServiceCategories, listServices, getService, servicePrice, availableDates, bookingSettings } from '../database.js';
import { isConfigured } from '../config.js';
import { formHTML, bindRequestForm, contactFields } from '../formkit.js';

const view = () => $('[data-view]');
const MODE = { online: 'Online', in_person: 'In person' };

export function duration(min) {
  if (min < 60) return `${min} min`;
  const h = Math.floor(min / 60); const m = min % 60;
  return `${h} hr${h > 1 ? 's' : ''}${m ? ` ${m} min` : ''}`;
}

/** Human price label, mirroring the server's pricing rules */
export function priceLabel(s) {
  if (s.pricing_type === 'quote') return 'By quotation';
  const p = servicePrice(s);
  const base = s.pricing_type === 'hourly' ? (s.hourly_rate_paise ?? 0) * s.duration_min / 60 : s.price_paise;
  const was = (s.special_price_paise != null || Number(s.discount_percent) > 0) && base && base !== p ? `<s class="muted">${money(base)}</s> ` : '';
  const rate = s.pricing_type === 'hourly' ? ` <span class="muted small">(${money(s.hourly_rate_paise)}/hr)</span>` : '';
  return `${was}${money(p)}${rate}`;
}
const depositNote = (s) => (Number(s.deposit_percent) < 100 && s.pricing_type !== 'quote' ? `${Number(s.deposit_percent)}% paid online to reserve` : '');

function serviceCard(s) {
  return `<article class="svc-card reveal">
    <h3><a href="${url('service.html?slug=' + encodeURIComponent(s.slug))}">${esc(s.title)}</a></h3>
    <p class="svc-rating" data-rating-svc="${esc(s.id)}" hidden></p>
    <p>${esc(s.summary || '')}</p>
    <dl class="svc-meta"><div><dt>${s.format === 'course' ? 'Course' : 'Duration'}</dt><dd>${s.format === 'course' && s.sessions_count ? `${s.sessions_count} × ` : ''}${esc(duration(s.duration_min))}</dd></div>${s.age_min != null || s.age_max != null ? `<div><dt>Ages</dt><dd>${s.age_min ?? ''}${s.age_max != null ? '–' + s.age_max : '+'}</dd></div>` : ''}${s.format && s.format !== 'appointment' && s.capacity ? `<div><dt>Group</dt><dd>up to ${s.capacity}</dd></div>` : ''}<div><dt>Fee</dt><dd>${priceLabel(s)}</dd></div><div><dt>Mode</dt><dd>${(s.modes || []).map((m) => MODE[m]).join(' · ')}</dd></div></dl>
    <div class="flex between mt-1">${arrowLink('service.html?slug=' + encodeURIComponent(s.slug), 'Details')}
      ${s.pricing_type === 'quote' ? `<a class="btn small ghost" href="${url('service.html?slug=' + encodeURIComponent(s.slug))}#enquire">Request a quotation</a>` : `<a class="btn small" href="${url('booking.html?service=' + encodeURIComponent(s.slug))}">Book</a>`}</div>
  </article>`;
}

/* Consultancy and Teaching: one page, two halves (?area=consultancy | teaching; none = both). */
const AREAS = [['', 'All'], ['consultancy', 'Consultancy'], ['teaching', 'Teaching']];
const inArea = (c, area) => !area || (area === 'teaching' ? c.area === 'teaching' : c.area !== 'teaching');
const HERO = {
  consultancy: ['Consultancy', 'Expert counsel, from the studio and the laboratory.', 'Online or in person. Choose a service to see its duration, price and availability.'],
  teaching: ['Teaching', 'Hobby classes, teaching for kids and for school students.', 'Classes and workshops led by CRDC artists. Choose a class to see its sessions, fees and seats.'],
};

async function overview() {
  const area = ['consultancy', 'teaching'].includes(qs('area')) ? qs('area') : '';
  const [allCats, services] = await Promise.all([listServiceCategories(), listServices()]);
  const cats = allCats.filter((c) => inArea(c, area));
  if (HERO[area]) {
    const [e, t, l] = HERO[area];
    $('[data-hero-eyebrow]').textContent = `Consultancy and Teaching · ${e}`; $('[data-hero-title]').textContent = t; $('[data-hero-lede]').textContent = l;
    document.title = `${e} — CRDC`;
  }
  view().innerHTML = `
    <nav class="section-tight is-parchment cat-index"><div class="wrap filters">${AREAS.map(([k, l]) => `<a class="chip ${k === area ? 'is-active' : ''}" href="${url('consultancy.html' + (k ? '?area=' + k : ''))}" ${k === area ? 'aria-current="page"' : ''}>${l}</a>`).join('')}<span class="muted small" aria-hidden="true" style="align-self:center">·</span>${cats.map((c) => `<a class="chip" href="#${esc(c.slug)}">${esc(c.title)}</a>`).join('')}</div></nav>
    ${cats.map((c, i) => `
    <section class="section ${i % 2 ? 'is-parchment' : 'is-ivory'} folio" id="${esc(c.slug)}" data-folio="FOLIO ${String(i + 1).padStart(2, '0')}">
      <div class="wrap">
        <div class="section-head"><div><p class="eyebrow"><span class="folio-n">${String(i + 1).padStart(2, '0')}</span> ${!c.area || c.area === 'consultancy' ? 'Consultancy' : c.area === 'other' ? 'Services' : 'Teaching'}</p><h2 class="reveal">${esc(c.title)}</h2></div>
          <div class="flex" style="align-items:flex-start;gap:1.6rem">${c.image ? `<img class="cat-thumb" src="${esc(thumb(c.image))}" alt="" loading="lazy">` : ''}<p>${esc(c.summary || '')}</p></div></div>
        <div class="grid grid-3">${services.filter((s) => s.category === c.slug).map(serviceCard).join('') || '<p class="empty">Services will be listed soon.</p>'}</div>
      </div>
    </section>`).join('')}
    <section class="section is-dark"><div class="wrap band"><h2>Not sure which to choose?</h2>
      <div class="flex"><a class="btn gold" href="${url('contact.html')}">Ask us</a> ${arrowLink('faq.html', 'How consultations work')}</div></div></section>`;
  paintRatings(services);
}

/** Star ratings on the service cards, from approved client reviews only (nothing when there are none). */
async function paintRatings(services) {
  if (!isConfigured() || !services.length) return;
  const { loadSummary, ratingLine } = await import('../reviews.js');
  const sum = await loadSummary({ services: services.map((s) => s.id) });
  document.querySelectorAll('[data-rating-svc]').forEach((el) => { const h = ratingLine(sum.services?.[el.dataset.ratingSvc], sum.rule, sum.label); if (h) { el.innerHTML = h; el.hidden = false; } });
}

async function service() {
  const s = await getService(qs('slug'));
  if (!s) {
    view().innerHTML = `<section class="page-hero"><div class="wrap"><h1>Service not found.</h1><p class="mt-2">${arrowLink('consultancy.html', 'All consultancy services')}</p></div></section>`;
    document.body.dataset.hero = ''; window.crdcHeaderRefresh?.(); return;
  }
  document.title = `${s.title} — CRDC Consultancy`;
  const cats = await listServiceCategories();
  const cat = cats.find((c) => c.slug === s.category);
  const image = s.image || cat?.image?.replace('-sm.jpg', '.jpg');
  document.body.dataset.hero = image ? 'dark' : ''; window.crdcHeaderRefresh?.();
  const quote = s.pricing_type === 'quote';
  view().innerHTML = `
    <header class="page-hero ${image ? 'has-image' : ''}">${image ? `<div class="hero-img"><img src="${esc(url(image))}" alt=""></div>` : ''}
      <div class="wrap"><nav class="breadcrumbs"><a href="${url('consultancy.html')}">Consultancy</a><span>/</span><a href="${url('consultancy.html#' + (cat?.slug || ''))}">${esc(cat?.title || '')}</a></nav>
      <h1 class="reveal">${esc(s.title)}</h1><p class="lede reveal">${esc(s.summary || '')}</p><p data-rating-svc="${esc(s.id)}" hidden></p></div></header>
    <section class="section is-ivory"><div class="wrap split-wide split top">
      <div class="prose">${s.body ? safeHTML(s.body) : `<p>${esc(s.summary || '')}</p><p>Sessions are tailored to your work. Share images, questions or documents when booking so the time can be prepared in advance.</p>`}
        <h3>What to expect</h3><ul><li>A focused ${esc(duration(s.duration_min))} session, ${(s.modes || []).map((m) => MODE[m].toLowerCase()).join(' or ')}.</li><li>Online sessions take place by video call; the link is sent before the session.</li><li>${s.requires_approval ? 'Bookings for this service are reviewed and approved by CRDC.' : 'Confirmation by email as soon as payment is verified.'}</li></ul>
      </div>
      <aside class="summary sticky">
        <p class="eyebrow">Session</p>
        <div class="summary-row"><span class="muted">Duration</span><span>${esc(duration(s.duration_min))}</span></div>
        <div class="summary-row"><span class="muted">Mode</span><span>${(s.modes || []).map((m) => MODE[m]).join(' · ')}</span></div>
        <div class="summary-row"><span class="muted">Booking</span><span>${s.requires_approval ? 'Approval required' : 'Instant confirmation'}</span></div>
        ${depositNote(s) ? `<div class="summary-row"><span class="muted">Deposit</span><span>${esc(depositNote(s))}</span></div>` : ''}
        <div class="summary-row total"><span>Fee</span><span>${priceLabel(s)}</span></div>
        <div data-availability class="mt-1"></div>
        ${quote ? `<a class="btn full-w mt-1" href="#enquire">Request a quotation</a>` : `<a class="btn full-w mt-1" href="${url('booking.html?service=' + encodeURIComponent(s.slug))}">Book this consultation</a>`}
        <p class="small muted mt-1">Prices in Indian Rupees, inclusive of applicable taxes unless stated. International clients pay in INR; your bank converts the amount.</p>
      </aside>
    </div></section>
    <section class="section is-parchment" data-reviews-sec hidden><div class="wrap wrap-narrow" data-reviews-box></div></section>
    ${quote ? `<section class="section is-parchment" id="enquire"><div class="wrap wrap-narrow"><h2>Request a quotation</h2><div data-form class="mt-2"></div></div></section>` : ''}`;

  if (isConfigured()) {
    paintRatings([s]);
    import('../reviews.js').then(({ reviewsSection }) => reviewsSection($('[data-reviews-box]'), 'service', s.id)).then(() => { if ($('[data-reviews-box]').innerHTML) $('[data-reviews-sec]').hidden = false; });
  }
  if (quote) {
    $('[data-form]').innerHTML = formHTML([...contactFields(), { name: 'message', label: 'Describe what you need', type: 'textarea', required: true, full: true, rows: 6 }, { name: 'files', label: 'Documents or images', type: 'file' }], { submit: 'Send request' });
    bindRequestForm($('[data-form] form'), 'enquiry', (v) => ({ subject: `Quotation: ${s.title}`, data: { service: s.slug, message: v.message } }));
    return;
  }
  const box = $('[data-availability]');
  if (!isConfigured()) { box.innerHTML = '<p class="small muted">Live availability appears here once the booking backend is connected.</p>'; return; }
  try {
    const cfg = await bookingSettings();
    const from = new Date(); const to = new Date(Date.now() + 30 * 864e5);
    const dates = await availableDates(s.id, from.toISOString().slice(0, 10), to.toISOString().slice(0, 10));
    box.innerHTML = dates.length ? `<p class="small muted">Next available (${esc(cfg.timezone)}):</p><div class="filters">${dates.slice(0, 6).map((d) => `<a class="chip" href="${url(`booking.html?service=${encodeURIComponent(s.slug)}&date=${d}`)}">${esc(fmtDate(d, { weekday: 'short', day: 'numeric', month: 'short' }))}</a>`).join('')}</div>`
      : notice('info', 'Fully booked', 'No dates are open in the next 30 days. Please check again soon or contact us.');
  } catch (e) { box.innerHTML = ''; console.warn(e); }
}

export async function render(page) {
  if (page === 'service') await service(); else await overview();
  reveal();
  if (location.hash) document.getElementById(location.hash.slice(1))?.scrollIntoView();
}
