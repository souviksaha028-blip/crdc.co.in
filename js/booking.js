// FILE #510 · Booking flow (service → date → time → pay) · see docs/FILE-MAP.md
/* ==========================================================================
   CRDC — Booking flow
   Category → service → online / in person → date → time → details →
   requirement & uploads → price → secure payment → confirmation.

   Availability comes from the database (get_available_dates / _slots).
   The slot is held server-side when payment starts; the database's
   exclusion constraint makes double booking impossible. Confirmation is
   shown ONLY when the server has verified the payment.
   ========================================================================== */
import { $, $$, esc, url, qs, money, fmtDate, fmtTime, fmtDateTime, userTimeZone, notice, configNotice, showError, setBusy, validate, fileDrop, arrowLink, icon } from './components.js';
import { listServiceCategories, listServices, servicePrice, serviceCharge, bookingSettings, bookingCalendar, availableSlots, uploadFiles, invoke } from './database.js';
import { isConfigured, CONFIG } from './config.js';
import { currentProfile, loginUrl, profileComplete, completeNotice } from './session.js';
import { pay } from './payment.js';
import { duration, priceLabel } from './pages/consultancy.js';

const KEY = 'crdc.booking';
const STEPS = ['Service', 'Options', 'Date & time', 'Your details', 'Review & pay'];
const MODE = { online: ['Online', 'Video call — link sent before the session'], in_person: ['In person', 'At the CRDC studio, West Bengal'] };
// Times are shown in India Standard Time unless the visitor chooses another zone (never silently changed).
const isIST = (z) => z === 'Asia/Kolkata' || z === 'Asia/Calcutta';   // some devices still report the old name
const tzName = (z) => (isIST(z) ? 'India Standard Time (IST, UTC+5:30)' : z);
const COMMON_TZ = ['Asia/Kolkata', 'Asia/Dubai', 'Asia/Singapore', 'Asia/Tokyo', 'Europe/London', 'Europe/Paris', 'Europe/Berlin', 'America/New_York', 'America/Chicago', 'America/Los_Angeles', 'Australia/Sydney', 'Africa/Johannesburg', 'UTC'];

let state = { step: 0, service: null, mode: null, date: null, slot: null, tz: 'Asia/Kolkata', month: null, payOption: 'deposit', type: 'regular', teacher: null, picks: [], payMethod: 'online' };
/* Addendum C: a demo class, a teacher the client chose, several dates in one booking, cash at CRDC. */
const isDemo = () => state.type === 'demo' && state.service?.demo && state.service.demo !== 'none';
const multi = () => state.service && !isClass(state.service) && !isDemo() && (state.service.max_sessions || 1) > 1;
const slotOpts = () => ({ consultant: state.teacher || undefined, demo: isDemo() });
const perSession = () => (isDemo() ? (state.service.demo === 'free' ? 0 : state.service.demo_price_paise || 0) : serviceCharge(state.service, state.payOption));
const sessionsCount = () => (isClass(state.service) ? 1 : Math.max(1, state.picks.length));
const total = () => { const p = perSession(); return p == null ? null : p * sessionsCount(); };
let teachers = null;   // { service, choice, list }
const teacherName = () => teachers?.list.find((t) => t.id === state.teacher)?.name || '';
const isClass = (s) => s && s.format && s.format !== 'appointment';
const ages = (s) => s && (s.age_min != null || s.age_max != null);
const ageText = (s) => (s.age_min != null && s.age_max != null ? `ages ${s.age_min}–${s.age_max}` : s.age_min != null ? `age ${s.age_min}+` : `up to age ${s.age_max}`);
const DAY_STATE = { open: 'Open for booking', course: 'A course starts', soon: 'Bookings open soon', full: 'Fully booked', holiday: 'Holiday', closed: 'Closed', blocked: 'Unavailable', unavailable: 'Unavailable', none: 'No class', past: 'Past' };
let services = []; let categories = []; let cfg; let profile = null; let getFiles = () => [];

const save = () => sessionStorage.setItem(KEY, JSON.stringify({ ...state, service: state.service?.slug }));
const restore = () => { try { return JSON.parse(sessionStorage.getItem(KEY) || 'null'); } catch { return null; } };
const view = () => $('[data-view]');

function shell() {
  view().innerHTML = `<section class="section is-ivory section-tight"><div class="wrap booking">
    <ol class="steps" data-steps></ol>
    <div class="booking-grid"><div data-step></div><aside class="summary sticky" data-summary aria-live="polite"></aside></div>
  </div></section>`;
}

function renderSteps() {
  $('[data-steps]').innerHTML = STEPS.map((s, i) => `<li class="${i < state.step ? 'is-done' : i === state.step ? 'is-current' : ''}">${i < state.step ? `<button class="link" data-goto="${i}">${esc(s)}</button>` : esc(s)}</li>`).join('');
}

function renderSummary() {
  const s = state.service;
  const charge = s ? serviceCharge(s, state.payOption) : null; const price = s ? servicePrice(s) : null;
  $('[data-summary]').innerHTML = `<p class="eyebrow">Your booking</p>
    <div class="summary-row"><span class="muted">Service</span><span>${esc(s?.title || '—')}</span></div>
    <div class="summary-row"><span class="muted">Duration</span><span>${s ? esc(duration(s.duration_min)) : '—'}</span></div>
    <div class="summary-row"><span class="muted">Mode</span><span>${esc(state.mode ? MODE[state.mode][0] + (cityName() ? ' · ' + cityName() : '') : '—')}</span></div>
    ${s?.format === 'course' ? `<div class="summary-row"><span class="muted">Course</span><span>${state.slot?.sessions ? `${state.slot.sessions.length} sessions` : s.sessions_count ? `${s.sessions_count} sessions` : '—'}</span></div>` : ''}
    ${isDemo() ? `<div class="summary-row"><span class="muted">Booking</span><span>Demo class${s.demo === 'free' ? ' (free)' : ''}</span></div>` : ''}
    ${state.picks.length > 1 ? `<div class="summary-row"><span class="muted">Sessions</span><span>${state.picks.map((p) => esc(fmtDateTime(p.starts_at, state.tz))).join('<br>')}</span></div>`
      : `<div class="summary-row"><span class="muted">${s?.format === 'course' ? 'Starts' : 'Date'}</span><span>${state.slot ? esc(fmtDateTime(state.slot.starts_at, state.tz)) : '—'}</span></div>`}
    ${state.slot?.consultant || teacherName() ? `<div class="summary-row"><span class="muted">${isClass(s) || s?.teacher_choice !== 'assign' ? 'Teacher' : 'Consultant'}</span><span>${esc(teacherName() || state.slot.consultant)}</span></div>` : ''}
    ${state.slot && state.tz !== cfg.timezone ? `<div class="summary-row"><span class="muted">Studio time</span><span>${esc(fmtTime(state.slot.starts_at, cfg.timezone))} IST</span></div>` : ''}
    ${s && isDemo() ? `<div class="summary-row"><span class="muted">Fee</span><span>${s.demo === 'free' ? 'Free' : money(s.demo_price_paise)}</span></div>` : s && price != null ? `<div class="summary-row"><span class="muted">Fee</span><span>${priceLabel(s)}${sessionsCount() > 1 ? ` × ${sessionsCount()}` : ''}</span></div>` : ''}
    ${s && !isDemo() && charge != null && charge !== price ? `<div class="summary-row"><span class="muted">Balance later</span><span>${money((price - charge) * sessionsCount())}</span></div>` : ''}
    <div class="summary-row total"><span>${state.payMethod === 'cash' && s?.cash_allowed ? 'Pay in cash at CRDC' : !isDemo() && charge != null && charge !== price ? 'Pay now (advance)' : 'Pay now'}</span><span>${s && total() != null ? money(total()) : '—'}</span></div>
    <p class="small muted">Times in ${esc(tzName(state.tz))}. ${s?.cancel_policy ? esc(s.cancel_policy) : `Cancel up to ${cfg.cancel_hours} h before.`} ${s?.reschedule_policy ? esc(s.reschedule_policy) : isClass(s) ? '' : `Reschedule up to ${cfg.reschedule_hours} h before.`}</p>`;
}

function go(step) { state.step = step; save(); draw(); }

/* ---------------------------------------------------------------- steps -- */
let svcRating = () => '';
function stepService() {
  const cat = state.category || state.service?.category || categories[0]?.slug;
  return `<h2>Choose a service</h2>
    <div class="filters mt-1" role="tablist">${categories.map((c) => `<button class="chip ${c.slug === cat ? 'is-active' : ''}" data-cat="${esc(c.slug)}">${esc(c.title.replace(' Consultancy', ''))}</button>`).join('')}</div>
    <div class="choice-grid wide">${services.filter((s) => s.category === cat).map((s) => `
      <label class="choice"><input type="radio" name="service" value="${esc(s.slug)}" ${state.service?.slug === s.slug ? 'checked' : ''} ${s.pricing_type === 'quote' ? 'disabled' : ''}>
        <span><strong>${esc(s.title)}</strong><small class="d-block" data-svc-rating="${esc(s.id)}" ${svcRating(s.id) ? '' : 'hidden'}>${svcRating(s.id)}</small><small>${s.format === 'course' ? `Course${s.sessions_count ? ` · ${s.sessions_count} sessions of ${esc(duration(s.duration_min))}` : ''}` : esc(duration(s.duration_min))}${s.format === 'class' ? ' · class' : ''}${ages(s) ? ' · ' + ageText(s) : ''} · ${s.pricing_type === 'quote' ? 'By quotation — <a href="' + url('service.html?slug=' + s.slug) + '#enquire">request</a>' : priceLabel(s)}</small><small class="d-block">${esc(s.summary || '')}</small></span></label>`).join('')}</div>
    <div class="flex between mt-2"><span></span><button class="btn" data-next ${state.service ? '' : 'disabled'}>Continue</button></div>`;
}

/* Cities for in-person sessions (api/lib/Cities.php). While CRDC has open cities, an in-person
   session must be in one that offers the service; with none, in person means the studio. */
let cities = null;   // { service, list, any_open }
async function loadCities() {
  const box = $('[data-cities]');
  if (!box || !isConfigured()) return;
  if (state.mode !== 'in_person') { box.innerHTML = ''; return; }
  if (cities?.service !== state.service.id) {
    box.innerHTML = '<p class="small muted">Loading cities…</p>';
    try { const r = await invoke('cities', { action: 'list', service_id: state.service.id }); cities = { service: state.service.id, list: r.cities || [], any_open: !!r.any_open }; }
    catch (err) { showError(err, box); return; }
  }
  if (!cities.any_open) { box.innerHTML = ''; state.city = null; return; }
  if (state.city && !cities.list.some((c) => c.id === state.city)) state.city = null;
  box.innerHTML = cities.list.length ? `<div class="field city-pick"><label for="city">City for the in-person session</label>
      <select id="city" required><option value="">Choose a city…</option>${cities.list.map((c) => `<option value="${esc(c.id)}" ${state.city === c.id ? 'selected' : ''}>${esc(c.name)}${c.state ? ', ' + esc(c.state) : ''}</option>`).join('')}</select>
      ${cities.list.filter((c) => c.note || c.open_from || c.open_until).map((c) => `<p class="small muted mb-0">${esc(c.name)}: ${[c.note, c.open_from ? 'from ' + fmtDate(c.open_from, { dateStyle: 'medium' }) : '', c.open_until ? 'until ' + fmtDate(c.open_until, { dateStyle: 'medium' }) : ''].filter(Boolean).map(esc).join(' · ')}</p>`).join('')}</div>`
    : notice('info', 'Not offered in person right now. ', 'This service is not available in person in any city at the moment. Please choose Online, or contact us.');
}
const cityName = () => (state.mode === 'in_person' && state.city && cities?.list.find((c) => c.id === state.city)?.name) || '';

function stepMode() {
  const modes = state.service.modes || ['online'];
  if (!state.mode || !modes.includes(state.mode)) state.mode = modes[0];
  const s = state.service;
  const demo = s.demo && s.demo !== 'none' && !isClass(s);
  const pickT = s.teacher_choice && s.teacher_choice !== 'assign' && !isClass(s);
  return `${demo ? `<h2>Regular session or demo class?</h2>
    <div class="choice-grid"><label class="choice"><input type="radio" name="btype" value="regular" ${!isDemo() ? 'checked' : ''}><span><strong>Regular session</strong><small>${priceLabel(s)}${multi() || (s.max_sessions || 1) > 1 ? ` · up to ${s.max_sessions} dates in one booking` : ''}</small></span></label>
      <label class="choice"><input type="radio" name="btype" value="demo" ${isDemo() ? 'checked' : ''}><span><strong>Demo class</strong><small>${s.demo === 'free' ? 'Free' : money(s.demo_price_paise)} · ${esc(duration(s.demo_duration_min || s.duration_min))}${(s.demo_limit || 1) === 1 ? ' · one per person' : ''}</small></span></label></div>` : ''}
    ${pickT ? `<h2 class="${demo ? 'opt-h' : ''}">${s.teacher_choice === 'choose' ? 'Choose your teacher' : 'Choose a teacher, or let CRDC assign one'}</h2><div data-teachers><p class="small muted">Loading teachers…</p></div>` : ''}
    <h2 class="${demo || pickT ? 'opt-h' : ''}">Online or in person?</h2>
    <div class="choice-grid">${modes.map((m) => `<label class="choice"><input type="radio" name="mode" value="${m}" ${state.mode === m ? 'checked' : ''}><span><strong>${MODE[m][0]}</strong><small>${m === 'in_person' ? 'In a city where CRDC holds sessions, or at the studio' : MODE[m][1]}</small></span></label>`).join('')}</div>
    <div data-cities></div>
    <div class="flex between mt-2"><button class="btn ghost" data-back>Back</button><button class="btn" data-next>Continue</button></div>`;
}

/** The teachers a client may choose for this service (Bookings::teachers): name, title, photo and a short biography. */
async function loadTeachers() {
  const box = $('[data-teachers]'); if (!box) return;
  const s = state.service;
  if (teachers?.service !== s.id) {
    try {
      const r = await invoke('bookings', { action: 'teachers', service_id: s.id }); teachers = { service: s.id, choice: r.choice, list: r.teachers || [] };
      // Ratings only from approved client reviews; a teacher with none shows no stars.
      if (teachers.list.length) { const { loadSummary, ratingLine } = await import('./reviews.js'); const sum = await loadSummary({ consultants: teachers.list.map((t) => t.id) }); teachers.rating = (id) => ratingLine(sum.consultants?.[id], sum.rule, sum.label); }
    } catch (err) { showError(err, box); return; }
  }
  if (state.teacher && !teachers.list.some((t) => t.id === state.teacher)) state.teacher = null;
  const card = (t) => `<label class="choice teacher-card"><input type="radio" name="teacher" value="${esc(t.id)}" ${state.teacher === t.id ? 'checked' : ''}>
    <span>${t.photo ? `<img src="${esc(t.photo)}" alt="" width="56" height="56" loading="lazy">` : ''}<strong>${esc(t.name)}</strong>${t.title ? `<small>${esc(t.title)}</small>` : ''}${teachers.rating?.(t.id) ? `<small class="d-block">${teachers.rating(t.id)}</small>` : ''}${t.bio ? `<small class="d-block muted">${esc(t.bio.length > 160 ? t.bio.slice(0, 157) + '…' : t.bio)}</small>` : ''}</span></label>`;
  box.innerHTML = teachers.list.length ? `<div class="choice-grid wide">${teachers.list.map(card).join('')}
    ${teachers.choice === 'either' ? `<label class="choice"><input type="radio" name="teacher" value="" ${!state.teacher ? 'checked' : ''}><span><strong>Let CRDC assign a teacher</strong><small>Any free teacher for this service</small></span></label>` : ''}</div>`
    : teachers.choice === 'choose' ? notice('info', 'No teachers yet. ', 'No teacher is available for this service at the moment. Please contact us.') : '<p class="small muted">CRDC will assign a teacher.</p>';
}

function tzOptions() {
  let all = COMMON_TZ;
  try { all = [...new Set([state.tz, ...COMMON_TZ, ...Intl.supportedValuesOf('timeZone')])]; } catch { all = [...new Set([state.tz, ...COMMON_TZ])]; }
  return all.map((z) => `<option ${z === state.tz ? 'selected' : ''}>${esc(z)}</option>`).join('');
}

function stepDate() {
  if (!isConfigured()) {
    return `<h2>Choose a date and time</h2>${configNotice('Live availability and booking')}
      <p class="mt-2 small muted">When connected, this step shows a calendar of open dates and the available times for ${esc(state.service.title)}, in your time zone.</p>
      <div class="flex between mt-2"><button class="btn ghost" data-back>Back</button></div>`;
  }
  return `<h2>${isClass(state.service) ? (state.service.format === 'course' ? 'Choose a course start date' : 'Choose a class') : 'Choose a date and time'}</h2>
    <div class="field tz-field"><label for="tz">Show times in</label><select id="tz">${tzOptions()}</select>${!isIST(userTimeZone()) && state.tz === 'Asia/Kolkata' ? `<span class="hint">Times are in India Standard Time (IST). Your device uses ${esc(userTimeZone())}: choose it here to see your local times.</span>` : ''}</div>
    ${multi() ? `<p class="small">You can book up to <strong>${state.service.max_sessions}</strong> sessions at once: choose a date, pick a time, then another date. You pay for all of them together.</p>` : ''}
    <div class="date-time"><div class="cal" data-cal></div><div><h4 data-slot-title>Select a date</h4><div class="slots" data-slots></div>${multi() ? '<div data-picks class="mt-1"></div>' : ''}</div></div>
    <ul class="cal-legend small mt-1" aria-label="Calendar key"><li><span class="cal-key is-open"></span>Open for booking</li><li><span class="cal-key is-soon"></span>Bookings open soon</li>
      <li><span class="cal-key is-full"></span>Fully booked</li><li><span class="cal-key is-holiday"></span>Holiday or closed</li><li><span class="cal-key is-blocked"></span>Unavailable</li></ul>
    <div class="flex between mt-2"><button class="btn ghost" data-back>Back</button><button class="btn" data-next ${state.slot ? '' : 'disabled'}>Continue</button></div>`;
}

function drawPicks() {
  const box = $('[data-picks]'); if (!box) return;
  box.innerHTML = state.picks.length ? `<p class="label mb-0">Your sessions (${state.picks.length} of up to ${state.service.max_sessions})</p><ol class="small picks">${state.picks.map((p, i) => `<li>${esc(fmtDateTime(p.starts_at, state.tz))}${p.consultant ? ` · ${esc(p.consultant)}` : ''} <button type="button" class="link small" data-unpick="${i}">Remove</button></li>`).join('')}</ol>
    <p class="small">Total: <strong>${money(total())}</strong></p>` : '<p class="small muted">No sessions chosen yet.</p>';
}

let calInfo = null;
async function drawCalendar() {
  const cal = $('[data-cal]'); if (!cal) return;
  const today = new Date(new Date().toLocaleString('en-US', { timeZone: cfg.timezone }));
  const m = state.month ? new Date(state.month + '-01T00:00:00') : new Date(today.getFullYear(), today.getMonth(), 1);
  const ym = (d) => `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}`;
  const iso = (d) => `${ym(d)}-${String(d.getDate()).padStart(2, '0')}`;
  state.month = ym(m);
  const first = new Date(m); const last = new Date(m.getFullYear(), m.getMonth() + 1, 0);
  const until = calInfo?.visible_until || iso(new Date(today.getFullYear(), today.getMonth() + 13, 0));
  cal.innerHTML = `<div class="cal-head"><button class="circle-btn" data-month="-1" aria-label="Previous month" ${ym(m) <= ym(today) ? 'disabled' : ''}>${icon.left}</button>
    <h4>${esc(fmtDate(iso(m), { month: 'long', year: 'numeric' }))}</h4><button class="circle-btn" data-month="1" aria-label="Next month" ${iso(last) >= until ? 'disabled' : ''}>${icon.right}</button></div>
    <div class="cal-grid">${['Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat', 'Sun'].map((d) => `<span class="cal-dow">${d}</span>`).join('')}
    ${'<span></span>'.repeat((first.getDay() + 6) % 7)}${Array.from({ length: last.getDate() }, (_, i) => {
      const d = new Date(m.getFullYear(), m.getMonth(), i + 1); const k = iso(d);
      return `<button class="cal-day ${k === iso(today) ? 'is-today' : ''} ${k === state.date ? 'is-selected' : ''}" data-date="${k}" disabled>${i + 1}</button>`;
    }).join('')}</div><p class="small muted mt-1" data-cal-status>Loading availability…</p>`;
  try {
    const c = await bookingCalendar(state.service.id, state.month, slotOpts()); calInfo = c;
    $('[data-month="1"]', cal).disabled = iso(last) >= c.visible_until;
    let open = 0; let soon = 0;
    $$('[data-date]', cal).forEach((b) => {
      const info = c.dates[b.dataset.date]; const st = info?.state || 'none';
      b.classList.add('is-' + st); b.title = [DAY_STATE[st] || '', info?.note || ''].filter(Boolean).join(' · ');
      b.setAttribute('aria-label', `${b.dataset.date}, ${b.title || 'not available'}`);
      if (st === 'open' || st === 'course') { b.disabled = false; b.classList.add('has-slots'); open++; }
      if (st === 'soon') soon++;
    });
    $('[data-cal-status]', cal).textContent = open
      ? `Dates with a gold dot can be booked now (studio calendar, ${cfg.timezone === 'Asia/Kolkata' ? 'IST' : cfg.timezone}). Booking is open until ${fmtDate(c.last_open, { day: 'numeric', month: 'long' })}.`
      : soon ? `Bookings for these dates open soon. Booking is currently open until ${fmtDate(c.last_open, { day: 'numeric', month: 'long' })}.`
        : isClass(state.service) ? 'No classes this month: try the next month.' : 'No open dates this month: try the next month.';
  } catch (e) { $('[data-cal-status]', cal).innerHTML = ''; showError(e, $('[data-cal-status]', cal)); }
  if (state.date) drawSlots();
}

async function drawSlots() {
  const box = $('[data-slots]'); if (!box) return;
  $('[data-slot-title]').textContent = fmtDate(state.date, { weekday: 'long', day: 'numeric', month: 'long' });
  box.innerHTML = '<p class="small muted">Loading times…</p>';
  try {
    const slots = await availableSlots(state.service.id, state.date, slotOpts());
    const dayLocal = (t) => fmtDate(t, { day: 'numeric', month: 'short', timeZone: state.tz });
    const studioDay = fmtDate(state.date, { day: 'numeric', month: 'short' });
    state.slots = slots;
    box.innerHTML = slots.length ? slots.map((s, i) => {
      const cls = s.session_id != null; const off = cls && !s.bookable;
      const extra = cls ? `<small class="d-block">${s.seats_left > 0 ? `${s.seats_left} of ${s.capacity} seats left` : 'Full'}${s.sessions ? ` · ${s.sessions.length} sessions` : ''}</small>${s.title && s.title !== state.service.title ? `<small class="d-block">${esc(s.title)}</small>` : ''}` : '';
      const chosen = multi() ? state.picks.some((p) => p.starts_at === s.starts_at) : state.slot?.starts_at === s.starts_at;
      return `<button class="slot ${chosen ? 'is-selected' : ''}" data-slot="${i}" ${off ? 'disabled' : ''} aria-pressed="${chosen}">
        ${esc(fmtTime(s.starts_at, state.tz))}${dayLocal(s.starts_at) !== studioDay ? `<small class="d-block">${esc(dayLocal(s.starts_at))}</small>` : ''}${extra}${s.consultant ? `<small class="d-block">${esc(s.consultant)}</small>` : ''}</button>`;
    }).join('') : `<p class="small muted">${isClass(state.service) ? 'No class on this date.' : 'No times left on this date.'}</p>`;
    const sel = slots.find((x) => x.starts_at === state.slot?.starts_at);
    if (sel?.sessions) box.insertAdjacentHTML('beforeend', courseDates(sel));
    drawPicks();
  } catch (e) { showError(e, box); }
}
const courseDates = (s) => `<div class="small mt-1" data-course-dates><strong>All sessions</strong><ol>${s.sessions.map((t) => `<li>${esc(fmtDateTime(t, state.tz))}</li>`).join('')}</ol></div>`;

function stepDetails() {
  if (!isConfigured()) return configNotice('Booking');
  if (!profile) {
    return `<h2>Sign in to continue</h2><p>Your bookings, payments and invoices are kept in your CRDC account, where you can also reschedule or cancel.</p>
      <div class="flex mt-2"><a class="btn" href="${loginUrl()}">Sign in</a><a class="btn ghost" href="${url('customer/register.html')}?next=${encodeURIComponent(location.pathname + location.search)}">Create an account</a></div>
      <div class="flex between mt-2"><button class="btn ghost" data-back>Back</button></div>`;
  }
  if (!profileComplete(profile)) return `<h2>Your details</h2>${completeNotice('book')}<div class="flex between mt-2"><button class="btn ghost" data-back>Back</button></div>`;
  const d = state.details || {};
  return `<h2>Your details</h2>
    <form class="form form-grid" data-details novalidate>
      <div class="field"><label for="bn">Full name *</label><input id="bn" name="name" required value="${esc(d.name || profile.full_name || '')}" autocomplete="name"></div>
      <div class="field"><label for="be">Email</label><input id="be" value="${esc(profile.email)}" readonly><span class="hint">Confirmation is sent here.</span></div>
      <div class="field"><label for="bp">Phone (with country code) *</label><input id="bp" name="phone" type="tel" required value="${esc(d.phone || profile.phone || '')}" autocomplete="tel"></div>
      ${ages(state.service) ? `<div class="field"><label for="pn">Name of the person attending *</label><input id="pn" name="p_name" required value="${esc(d.p_name || '')}"></div>
      <div class="field"><label for="pa">Their age *</label><input id="pa" name="p_age" type="number" min="${state.service.age_min ?? 1}" max="${state.service.age_max ?? 120}" required value="${esc(d.p_age || '')}"><span class="hint">This class is for ${esc(ageText(state.service))}.</span></div>` : ''}
      <div class="field full"><label for="br">${isClass(state.service) ? 'Anything the teacher should know?' : 'What would you like to discuss? *'}</label><textarea id="br" name="requirement" rows="${isClass(state.service) ? 3 : 6}" ${isClass(state.service) ? '' : 'required'} maxlength="5000">${esc(d.requirement || '')}</textarea><span class="hint">${isClass(state.service) ? 'Experience, materials, access needs (optional).' : 'Your work, questions and goals. The more context, the more useful the session.'}</span></div>
      <div class="field full"><span class="label">Images or documents (optional)</span><label class="dropzone"><input type="file" name="files" multiple hidden accept="image/*,.pdf,.doc,.docx"><span>Drop files or <u>browse</u> — up to ${CONFIG.MAX_UPLOAD_MB} MB each.</span></label></div>
    </form>
    <div class="flex between mt-2"><button class="btn ghost" data-back>Back</button><button class="btn" data-next>Review</button></div>`;
}

function payLabel() {
  const t = total();
  if (!t) return 'Confirm booking';
  return state.payMethod === 'cash' && state.service.cash_allowed ? 'Book and pay in cash at CRDC' : `Pay ${money(t)} securely`;
}
function stepReview() {
  const s = state.service; const price = servicePrice(s);
  const choice = !isDemo() && s.payment_choice === 'choice' && serviceCharge(s, 'deposit') !== price;
  const n = sessionsCount();
  if (!s.cash_allowed || !total()) state.payMethod = 'online';
  return `<h2>Review and pay</h2>
    <dl class="specs mt-1"><dt>Service</dt><dd>${esc(s.title)}${isDemo() ? ' — demo class' : ''}</dd><dt>${s.format === 'course' ? 'Starts' : n > 1 ? `${n} sessions` : 'When'}</dt><dd>${(n > 1 ? state.picks.map((p) => p.starts_at) : [state.slot.starts_at]).map((t) => esc(fmtDateTime(t, state.tz))).join('<br>')} <span class="muted">(${esc(tzName(state.tz))})</span></dd>
      ${teacherName() ? `<dt>Teacher</dt><dd>${esc(teacherName())}</dd>` : ''}
      ${state.slot.sessions ? `<dt>Sessions</dt><dd>${state.slot.sessions.map((t) => esc(fmtDateTime(t, state.tz))).join('<br>')}</dd>` : ''}
      ${state.slot.consultant && !teacherName() ? `<dt>${isClass(s) ? 'Teacher' : 'Consultant'}</dt><dd>${esc(state.slot.consultant)}</dd>` : ''}
      ${state.details.p_name ? `<dt>Attending</dt><dd>${esc(state.details.p_name)}, age ${esc(state.details.p_age)}</dd>` : ''}
      <dt>Mode</dt><dd>${MODE[state.mode][0]}${cityName() ? ' · ' + esc(cityName()) : ''}</dd><dt>Name</dt><dd>${esc(state.details.name)}</dd><dt>Phone</dt><dd>${esc(state.details.phone)}</dd>
      <dt>${isClass(s) ? 'Notes' : 'Requirement'}</dt><dd>${esc(state.details.requirement || '—')}</dd>${s.cancel_policy ? `<dt>Cancellation</dt><dd>${esc(s.cancel_policy)}</dd>` : ''}${s.reschedule_policy ? `<dt>Rescheduling</dt><dd>${esc(s.reschedule_policy)}</dd>` : ''}<dt>Files</dt><dd>${getFiles().map((f) => esc(f.name)).join(', ') || '—'}</dd></dl>
    ${choice ? `<fieldset class="choice-grid mt-2"><legend class="label">How would you like to pay?</legend>
      <label class="choice"><input type="radio" name="pay_option" value="deposit" ${state.payOption !== 'full' ? 'checked' : ''}><span><strong>Advance ${money(serviceCharge(s, 'deposit') * n)}</strong><small>Balance ${money((price - serviceCharge(s, 'deposit')) * n)} later</small></span></label>
      <label class="choice"><input type="radio" name="pay_option" value="full" ${state.payOption === 'full' ? 'checked' : ''}><span><strong>Full payment ${money(price * n)}</strong><small>Nothing more to pay</small></span></label></fieldset>` : ''}
    ${s.cash_allowed && total() ? `<fieldset class="choice-grid mt-2"><legend class="label">Payment method</legend>
      <label class="choice"><input type="radio" name="pay_method" value="online" ${state.payMethod !== 'cash' ? 'checked' : ''}><span><strong>Pay online now</strong><small>UPI, cards, net banking and wallets</small></span></label>
      <label class="choice"><input type="radio" name="pay_method" value="cash" ${state.payMethod === 'cash' ? 'checked' : ''}><span><strong>Pay in cash at CRDC</strong><small>Your booking waits for CRDC’s approval. It is marked paid, and your invoice sent, when CRDC receives the cash.</small></span></label></fieldset>` : ''}
    <div class="booking-terms mt-2"><p class="label mb-0">How your booking works</p><ol class="small">
      <li>After payment your booking shows <strong>Payment received – awaiting administrative approval</strong>. You receive your invoice and a confirmation email.</li>
      <li>CRDC approves or declines it and emails you. If it cannot be approved, your payment is refunded in full.</li>
      <li>CRDC assigns your ${isClass(s) ? 'teacher' : 'consultant'}; you can see who it is in your account.</li>
      <li>After the session the ${isClass(s) ? 'teacher' : 'consultant'} confirms it was completed, and we ask you to confirm it took place (or tell us about a problem).</li>
      <li>If you do not answer within ${esc(cfg.auto_complete_days || 30)} days of that request, the session is marked as completed automatically.</li></ol></div>
    <label class="check mt-2"><input type="checkbox" data-agree> I agree to this process and the <a href="${url('privacy.html')}#terms" target="_blank">booking, cancellation and refund terms</a>.</label>
    <div data-pay-status class="mt-1" aria-live="polite"></div>
    <div class="flex between mt-2"><button class="btn ghost" data-back>Back</button><button class="btn gold" data-pay>${esc(payLabel())}</button></div>
    ${total() && state.payMethod !== 'cash' ? `<p class="small muted mt-1">Payments by Razorpay — UPI, cards, net banking and wallets. Your time${n > 1 ? 's are' : ' is'} held for ${cfg.hold_minutes || 15} minutes while you pay.</p>` : ''}`;
}

/* ------------------------------------------------------- confirmation -- */
function confirmation(result) {
  const b = result.booking || {}; sessionStorage.removeItem(KEY);
  const ok = result.status === 'paid' && ['confirmed', 'pending_approval'].includes(b.status);
  const free = result.free && ['confirmed', 'pending_approval'].includes(result.status);
  const cash = !!result.cash; const sessions = b.sessions || [];
  let html;
  if (ok || free) {
    const approved = (b.status || result.status) === 'confirmed';
    html = `<div class="confirm reveal is-in"><img class="seal" src="${url('assets/logo/crdc-seal-midnight.svg')}" alt="" width="84">
      <p class="eyebrow">${approved ? 'Booking confirmed' : free ? 'Booking received – awaiting approval' : 'Payment received – awaiting administrative approval'}</p>
      <h2>${approved ? 'Thank you. Your booking is confirmed.' : 'Thank you. Your booking is with CRDC for approval.'}</h2>
      ${cash ? notice('info', 'Pay in cash at CRDC. ', `Please bring ${money(result.amount_paise)}. Your booking is marked paid, and your invoice emailed, when CRDC receives the cash.`) : ''}
      <dl class="specs mt-2"><dt>Booking ID</dt><dd><strong>${esc(b.code)}</strong></dd><dt>Service</dt><dd>${esc(b.service || state.service.title)}</dd>
      ${sessions.length > 1 ? `<dt>Sessions</dt><dd>${sessions.map((x) => `${esc(fmtDateTime(x.starts_at, state.tz))} · ${esc(x.code)}`).join('<br>')}</dd>` : b.starts_at ? `<dt>When</dt><dd>${esc(fmtDateTime(b.starts_at, state.tz))} (${esc(tzName(state.tz))})</dd>` : ''}
      ${b.consultant?.name ? `<dt>${isClass(state.service) ? 'Teacher' : 'Consultant'}</dt><dd>${esc(b.consultant.name)}${b.consultant.title ? ` <span class="muted">· ${esc(b.consultant.title)}</span>` : ''}</dd>` : ''}
      ${result.invoice ? `<dt>Invoice</dt><dd>${esc(result.invoice)}</dd>` : ''}</dl>
      <p class="mt-2">${free ? 'A confirmation email is on its way.' : 'A confirmation email and your invoice (PDF) are on their way.'} ${approved ? '' : 'We will email you as soon as CRDC approves the booking. '}You can follow its progress, reschedule or cancel from your account.</p>
      <div class="flex mt-2"><a class="btn" href="${url('customer/bookings.html')}">My bookings</a>${arrowLink('consultancy.html', 'Back to consultancy')}</div></div>`;
  } else if (result.status === 'pending') {
    html = `<div class="confirm">${notice('info', 'Payment processing. ', 'Your bank has not yet confirmed the payment. Your booking is NOT confirmed yet: you will receive an email as soon as it is, and it will appear in your account. If the bank declines, the time is released and nothing is charged.')}
      <p class="mt-2"><a class="btn ghost" href="${url('customer/bookings.html')}">Check my bookings</a></p></div>`;
  } else if (/refund/.test(result.status)) {
    html = `<div class="confirm">${notice('error', 'This time was taken while you were paying. ', 'Your booking could not be completed and your payment is being refunded in full to the original method. Please choose another time.')}
      <p class="mt-2"><a class="btn" href="${url('booking.html?service=' + encodeURIComponent(state.service.slug))}">Choose another time</a></p></div>`;
  } else {
    html = `<div class="confirm">${notice('error', 'Not confirmed. ', 'We could not confirm this booking. If you were charged, the amount will be refunded automatically; please contact us with your payment reference.')}</div>`;
  }
  view().innerHTML = `<section class="section is-ivory"><div class="wrap wrap-narrow">${html}</div></section>`;
  scrollTo({ top: 0 });
}

/* ------------------------------------------------------------- actions -- */
async function payNow(btn) {
  const status = $('[data-pay-status]');
  if (!$('[data-agree]').checked) { status.innerHTML = notice('error', 'Please accept the terms ', 'to continue.'); return; }
  setBusy(btn, true, 'Starting payment…');
  try {
    const attachments = await uploadFiles(getFiles());
    const result = await pay({
      purpose: 'booking', service_id: state.service.id, starts_at: state.slot.starts_at, session_id: state.slot.session_id || undefined, mode: state.mode,
      starts: multi() && state.picks.length ? state.picks.map((p) => p.starts_at) : undefined,
      consultant_id: state.teacher || undefined, booking_type: isDemo() ? 'demo' : undefined, pay_method: state.payMethod === 'cash' && state.service.cash_allowed && total() ? 'cash' : undefined,
      city_id: state.mode === 'in_person' && state.city ? state.city : undefined,
      pay_option: state.payOption, participant: state.details.p_name ? { name: state.details.p_name, age: Number(state.details.p_age) } : undefined,
      name: state.details.name, phone: state.details.phone, timezone: state.tz, requirement: state.details.requirement,
      attachments: attachments.map((a) => ({ path: a.path, name: a.name, size: a.size, type: a.type })),
    }, { onStatus: (m) => { status.innerHTML = `<p class="small muted">${esc(m)}</p>`; } });
    confirmation(result);
  } catch (err) {
    setBusy(btn, false);
    if (err.cancelled) { status.innerHTML = notice('info', 'Payment not completed. ', err.message); return; }
    if (/full|ages? /i.test(err.message) && !/SLOT_UNAVAILABLE/.test(err.message)) { showError(err, status); return; }
    if (/SLOT_UNAVAILABLE|no longer available/i.test(err.message)) {
      state.slot = null; state.picks = []; status.innerHTML = notice('error', 'That time has just been taken. ', err.message.replace(/^SLOT_UNAVAILABLE:\s*/, '') || 'Please choose another time.');
      setTimeout(() => go(2), 1800); return;
    }
    showError(err, status);
  }
}

function bind() {
  const root = view();
  root.onclick = async (e) => {
    const t = e.target;
    const goto = t.closest('[data-goto]'); if (goto) return go(+goto.dataset.goto);
    if (t.closest('[data-cat]')) { state.category = t.closest('[data-cat]').dataset.cat; draw(); return; }
    if (t.closest('[data-back]')) return go(state.step - 1);
    if (t.closest('[data-month]')) { const [y, m] = state.month.split('-').map(Number); const d = new Date(y, m - 1 + Number(t.closest('[data-month]').dataset.month), 1); state.month = `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}`; drawCalendar(); return; }
    const day = t.closest('[data-date]'); if (day && !day.disabled) { state.date = day.dataset.date; state.slot = null; $$('.cal-day').forEach((x) => x.classList.toggle('is-selected', x === day)); $('[data-next]').disabled = true; renderSummary(); drawSlots(); return; }
    const slot = t.closest('[data-slot]');
    if (slot && !slot.disabled) {
      const x = state.slots[Number(slot.dataset.slot)];
      if (multi()) {
        const i = state.picks.findIndex((p) => p.starts_at === x.starts_at);
        if (i >= 0) state.picks.splice(i, 1);
        else if (state.picks.length >= state.service.max_sessions) { toastPicks(); return; }
        else state.picks.push({ starts_at: x.starts_at, ends_at: x.ends_at, consultant: x.consultant });
        state.picks.sort((a, z) => a.starts_at.localeCompare(z.starts_at));
        state.slot = state.picks[0] ? { ...state.picks[0] } : null;
        slot.classList.toggle('is-selected', i < 0); slot.setAttribute('aria-pressed', String(i < 0));
        $('[data-next]').disabled = !state.picks.length; save(); renderSummary(); drawPicks(); return;
      }
      state.picks = [{ starts_at: x.starts_at, ends_at: x.ends_at, consultant: x.consultant }];
      state.slot = { starts_at: x.starts_at, ends_at: x.ends_at, session_id: x.session_id, consultant: x.consultant, sessions: x.sessions };
      $$('.slot').forEach((y) => y.classList.toggle('is-selected', y === slot)); $('[data-course-dates]')?.remove(); if (x.sessions) $('[data-slots]').insertAdjacentHTML('beforeend', courseDates(x));
      $('[data-next]').disabled = false; save(); renderSummary(); return;
    }
    if (t.closest('[data-pay]')) return payNow(t.closest('[data-pay]'));
    const un = t.closest('[data-unpick]');
    if (un) { state.picks.splice(Number(un.dataset.unpick), 1); state.slot = state.picks[0] ? { ...state.picks[0] } : null; $('[data-next]').disabled = !state.picks.length; save(); renderSummary(); drawSlots(); return; }
    if (t.closest('[data-next]')) {
      if (state.step === 1 && state.service.teacher_choice === 'choose' && !isClass(state.service) && !state.teacher) {
        const box = $('[data-teachers]');
        if (box && !$('.notice.is-error, .notice', box)) box.insertAdjacentHTML('beforeend', notice('error', 'Choose a teacher ', 'to see their free times.'));
        return;
      }
      if (state.step === 1 && state.mode === 'in_person' && cities?.any_open && !state.city) {
        const box = $('[data-cities]');
        if (box && !$('.notice', box)) box.insertAdjacentHTML('beforeend', notice('error', 'Choose a city ', 'for the in-person session.'));
        return;
      }
      if (state.step === 3) {
        const f = $('[data-details]'); if (!validate(f)) return;
        state.details = Object.fromEntries(new FormData(f).entries()); delete state.details.files;
      }
      go(state.step + 1);
    }
  };
  root.onchange = (e) => {
    if (e.target.name === 'service') { state.service = services.find((s) => s.slug === e.target.value); state.slot = null; state.picks = []; state.date = null; calInfo = null; state.payOption = 'deposit'; state.type = 'regular'; state.teacher = null; state.payMethod = 'online'; save(); $('[data-next]').disabled = false; renderSummary(); }
    if (e.target.name === 'btype') { state.type = e.target.value; state.slot = null; state.picks = []; calInfo = null; save(); renderSummary(); }
    if (e.target.name === 'teacher') { state.teacher = e.target.value || null; state.slot = null; state.picks = []; calInfo = null; $('[data-teachers] .notice')?.remove(); save(); renderSummary(); }
    if (e.target.name === 'pay_method') { state.payMethod = e.target.value; save(); renderSummary(); const btn = $('[data-pay]'); if (btn) btn.textContent = payLabel(); }
    if (e.target.name === 'mode') { state.mode = e.target.value; save(); renderSummary(); loadCities(); }
    if (e.target.id === 'city') { state.city = e.target.value || null; save(); renderSummary(); }
    if (e.target.name === 'pay_option') { state.payOption = e.target.value; save(); renderSummary(); const btn = $('[data-pay]'); if (btn) btn.textContent = payLabel(); }
    if (e.target.id === 'tz') { state.tz = e.target.value; save(); renderSummary(); drawSlots(); }
  };
}

function toastPicks() {
  const box = $('[data-picks]'); if (box) box.insertAdjacentHTML('afterbegin', notice('info', 'That is the most for one booking. ', `Remove a session to choose another (up to ${state.service.max_sessions}).`));
}

function draw() {
  renderSteps(); renderSummary();
  const box = $('[data-step]');
  box.innerHTML = [stepService, stepMode, stepDate, stepDetails, stepReview][state.step]();
  renderSummary();   // a step may set defaults (such as the mode) while it is drawn
  if (state.step === 2 && isConfigured()) drawCalendar();
  if (state.step === 1) { loadCities(); loadTeachers(); }
  if (state.step === 3) { const fi = $('input[type=file]', box); if (fi) getFiles = fileDrop(fi); }
  // Keep the step in view when moving between steps, but not on first load.
  if (drawn) $('[data-step]').scrollIntoView({ block: 'nearest' });
  drawn = true;
}
let drawn = false;

export async function render() {
  [categories, services, cfg] = await Promise.all([listServiceCategories(), listServices(), bookingSettings()]);
  // Star ratings under each service in "Choose a service" (approved client reviews only); drawn again once loaded.
  import('./reviews.js').then(async ({ loadSummary, ratingLine }) => {
    const sum = await loadSummary({ services: services.map((x) => x.id) });
    svcRating = (id) => ratingLine(sum.services?.[id], sum.rule, sum.label);
    if (state.step === 0 || !state.step) document.querySelectorAll('[data-svc-rating]').forEach((el) => { const h = svcRating(el.dataset.svcRating); if (h) { el.innerHTML = h; el.hidden = false; } });
  }).catch((e) => console.warn(e));
  cfg = { hold_minutes: 15, ...cfg };
  profile = await currentProfile().catch(() => null);
  const saved = restore();
  const want = qs('service') || saved?.service;
  if (saved && saved.service === want) state = { ...state, ...saved, service: null };
  state.service = services.find((s) => s.slug === want && s.pricing_type !== 'quote') || null;
  if (qs('date')) state.date = qs('date');
  if (!state.service) state.step = 0;
  else if (state.step === 0 && qs('service')) state.step = 1;
  if (!Array.isArray(state.picks)) state.picks = [];
  if (state.step > 2 && !state.slot) state.step = 2;
  if (state.step > 3 && !state.details) state.step = 3;
  if (state.date) state.month = state.date.slice(0, 7);
  shell(); bind(); draw();
}
