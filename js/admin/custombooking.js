// FILE #728 · Custom bookings: configure a client's booking, price it, and manage its private payment link · see docs/FILE-MAP.md
/* ==========================================================================
   CRDC Admin — Custom bookings  (admin/custom-booking.html)

   ?new=1  a new booking         ?id=…  one booking         (no query)  the list
   Opened from Bookings → “Create custom booking”.

   The administrator, or an employee given “Create custom bookings”
   (bookings.custom), prepares everything the client needs: who, what, when,
   where, the price with discount, tax and an advance, and the payment terms.
   “Generate client booking link” makes a private link the client opens
   without an account (pages/client-booking/…), to confirm & pay, ask for
   changes or contact CRDC. Sending, extending, replacing and cancelling links
   needs bookings.links. The server (api/lib/CustomBooking.php) checks every
   permission, the price and the time slot again; this page only shows them.
   ========================================================================== */
import { $, $$, esc, url, money, qs, fmtDateTime, toast, showError, confirmDialog, dialog, setBusy } from '../components.js';
import { invoke, listServiceCategories } from '../database.js';
import { ctx, area, setActions } from './shell.js';
import { table, formHTML, readForm, wireForm } from './ui.js';

const TZ = 'Asia/Kolkata';
const api = (action, body = {}) => invoke('custom-booking', { action, ...body });
const CURRENCIES = ['INR', 'USD', 'EUR', 'GBP', 'AUD', 'CAD', 'SGD', 'AED'];
export const STATUS = {
  draft: ['Draft', 'warn'], link_generated: ['Link generated', 'info'], link_sent: ['Link sent', 'info'], viewed: ['Viewed by client', 'info'],
  change_requested: ['Change requested', 'warn'], awaiting_payment: ['Awaiting payment', 'warn'], partially_paid: ['Partially paid', 'warn'],
  confirmed: ['Confirmed', 'ok'], completed: ['Completed', 'ok'], cancelled: ['Cancelled', 'sold'], expired: ['Expired', 'sold'], refunded: ['Refunded', 'sold'],
};
export const badge = (s) => `<span class="badge ${STATUS[s]?.[1] || 'info'}">${esc(STATUS[s]?.[0] || s)}</span>`;
const EDITABLE = ['draft', 'link_generated', 'link_sent', 'viewed', 'change_requested', 'awaiting_payment', 'expired'];
const LINK_OPEN = ['link_generated', 'link_sent', 'viewed', 'change_requested', 'awaiting_payment', 'partially_paid'];
const TABS = [
  ['', 'All', null], ['draft', 'Drafts', ['draft']], ['out', 'With the client', ['link_generated', 'link_sent', 'viewed', 'awaiting_payment']],
  ['change', 'Change requested', ['change_requested']], ['part', 'Partially paid', ['partially_paid']], ['confirmed', 'Confirmed', ['confirmed']],
  ['closed', 'Closed', ['completed', 'cancelled', 'expired', 'refunded']],
];
const mayLinks = () => ctx.can('bookings.links');

/* ------------------------------------------------------------ time (IST) -- */
function istParts(iso) {
  if (!iso) return { date: '', time: '' };
  const p = Object.fromEntries(new Intl.DateTimeFormat('en-CA', { timeZone: TZ, year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit', hourCycle: 'h23' })
    .formatToParts(new Date(iso)).map((x) => [x.type, x.value]));
  return { date: `${p.year}-${p.month}-${p.day}`, time: `${p.hour}:${p.minute}` };
}
const fromIst = (date, time = '00:00') => (date ? new Date(`${date}T${time || '00:00'}:00+05:30`).toISOString() : null);
const when = (iso) => (iso ? `${fmtDateTime(iso, TZ)} IST` : '—');

/* --------------------------------------------------------------- price -- */
/** Same calculation as CustomBooking::price on the server (amounts in paise). */
export function price(p) {
  const r = Math.round;
  const pr = Math.max(0, r(p.price_paise || 0));
  const dv = +p.discount_value || 0;
  const discount = p.discount_type === 'percent' ? r(pr * Math.min(dv, 100) / 100) : p.discount_type === 'amount' ? Math.min(pr, r(dv)) : 0;
  const tax = r((pr - discount) * (+p.tax_percent || 0) / 100);
  const total = pr - discount + tax;
  let deposit = total;
  if (p.payment_mode === 'deposit') deposit = p.deposit_type === 'amount' ? r(+p.deposit_value || 0) : r(total * (+p.deposit_value || 0) / 100);
  return { subtotal: pr, discount, tax, total, deposit, balance: total - deposit, depositOk: p.payment_mode !== 'deposit' || (deposit > 0 && deposit < total) };
}

/* ================================================================ list == */
let rows = [];
async function listView() {
  setActions(ctx.can('bookings.custom') ? `<a class="btn small gold" href="${url('admin/custom-booking.html')}?new=1">Create custom booking</a>` : '');
  let tab = '';
  area().innerHTML = `<p class="muted">Bookings prepared by CRDC for a client, with a private link to confirm and pay. <a href="${url('admin/bookings.html')}">All bookings</a></p>
    <div class="flex between mt-1"><div class="filters mb-0">${TABS.map(([k, l]) => `<button class="chip ${k === tab ? 'is-active' : ''}" data-tab="${k}">${esc(l)}</button>`).join('')}</div>
    <input type="search" class="search-input" placeholder="Search client, title, reference" data-q></div><div data-list class="mt-1"><p class="muted">Loading…</p></div>`;
  rows = await api('list');
  const draw = () => {
    const q = $('[data-q]').value.trim().toLowerCase();
    const st = TABS.find(([k]) => k === tab)[2];
    const f = rows.filter((r) => (!st || st.includes(r.status)) && (!q || `${r.code} ${r.customer_name} ${r.customer_email} ${r.title}`.toLowerCase().includes(q)));
    $('[data-list]').innerHTML = table([
      { label: 'Client', html: (r) => `<a class="strong" href="${url('admin/custom-booking.html')}?id=${r.id}">${esc(r.customer_name)}</a><div class="small muted">${esc(r.customer_email)}</div>` },
      { label: 'Booking', html: (r) => `${esc(r.title)}<div class="small muted">${esc(r.code)}${r.service_title ? ' · ' + esc(r.service_title) : ''}</div>` },
      { label: 'When (IST)', html: (r) => (r.starts_at ? esc(fmtDateTime(r.starts_at, TZ)) : '<span class="muted">Not set</span>') },
      { label: 'Total', html: (r) => `${money(r.amount_paise, r.currency)}${r.paid_paise ? `<div class="small muted">paid ${money(r.paid_paise, r.currency)}</div>` : ''}` },
      { label: 'Status', html: (r) => `${badge(r.status)}${r.payment_status === 'refund_pending' ? ' <span class="badge sold">refund due</span>' : ''}` },
    ], f, { empty: 'No custom bookings in this view.' });
  };
  draw();
  area().addEventListener('click', (e) => {
    const t = e.target.closest('[data-tab]'); if (!t) return;
    tab = t.dataset.tab; $$('[data-tab]').forEach((x) => x.classList.toggle('is-active', x === t)); draw();
  });
  $('[data-q]').oninput = draw;
}

/* ============================================================== editor == */
let bk = null; let link = null; let services = []; let cats = [];

const clientFields = [
  { section: 'Client' },
  { key: 'customer_name', label: 'Full name', required: true },
  { key: 'customer_email', label: 'Email', type: 'email', required: true },
  { key: 'customer_phone', label: 'Phone', type: 'tel' },
  { key: 'client_location', label: 'Client location (city, country)' },
  { key: 'client_notes', label: 'Additional information about the client', type: 'textarea', full: true, rows: 3, hint: 'Only CRDC sees this.' },
];
const sessionFields = () => [
  { section: 'Service & session' },
  { key: 'category', label: 'Service category', type: 'select', options: cats.map((c) => [c.slug, c.title]) },
  { key: 'service_id', label: 'Service', type: 'select', options: services.map((s) => [s.id, s.title]), hint: 'Optional. Choosing one fills in its usual duration and price.' },
  { key: 'title', label: 'Booking title shown to the client', required: true, full: true },
  { key: 'description', label: 'Personalised description', type: 'richtext' },
  { key: 'date', label: 'Date', type: 'date' },
  { key: 'time', label: 'Time (IST)', type: 'time' },
  { key: 'duration_min', label: 'Duration (minutes)', type: 'number', step: 5 },
  { key: 'mode', label: 'Meeting type', type: 'select', required: true, options: [['online', 'Online'], ['in_person', 'In person']] },
  { key: 'meeting_details', label: 'Location or online meeting details', type: 'textarea', full: true, rows: 2, hint: 'Shown to the client before they confirm.' },
  { key: 'meeting_link', label: 'Online meeting link (https://…)', type: 'url', full: true, hint: 'Shown to the client only once the booking is confirmed.' },
  { key: 'special_instructions', label: 'Special instructions for the client', type: 'textarea', full: true, rows: 3 },
];
const noteFields = [{ section: 'Internal' }, { key: 'admin_notes', label: 'Internal notes (never shown to the client)', type: 'textarea', full: true, rows: 3 }];

function pricingHTML(p = {}) {
  const cur = p.currency || 'INR';
  const amt = (type, v) => (type === 'amount' ? (v || 0) / 100 : v ?? '');
  const sel = (name, opts, v) => `<select data-p="${name}">${opts.map(([o, l]) => `<option value="${o}" ${String(v) === o ? 'selected' : ''}>${esc(l)}</option>`).join('')}</select>`;
  return `<h3 class="form-heading">Price & payment</h3>
  <div class="cbk-price" data-pricing>
    <label>Currency ${sel('currency', CURRENCIES.map((c) => [c, c]), cur)}</label>
    <label>Price <input type="number" min="0" step="0.01" data-p="price" value="${p.price_paise != null ? p.price_paise / 100 : ''}"></label>
    <label>Discount ${sel('discount_type', [['none', 'No discount'], ['percent', 'Percentage'], ['amount', 'Fixed amount']], p.discount_type || 'none')}</label>
    <label data-show="discount">Discount value <input type="number" min="0" step="0.01" data-p="discount_value" value="${amt(p.discount_type, p.discount_value)}"></label>
    <label>Tax name <input data-p="tax_label" value="${esc(p.tax_label || 'GST')}" maxlength="40"></label>
    <label>Tax % <input type="number" min="0" max="100" step="0.01" data-p="tax_percent" value="${p.tax_percent ?? 0}"></label>
    <label>Payment ${sel('payment_mode', [['full', 'Full payment'], ['deposit', 'Advance (deposit) first']], p.payment_mode || 'full')}</label>
    <label data-show="deposit">Advance as ${sel('deposit_type', [['percent', 'Percentage of total'], ['amount', 'Fixed amount']], p.deposit_type || 'percent')}</label>
    <label data-show="deposit">Advance value <input type="number" min="0" step="0.01" data-p="deposit_value" value="${amt(p.deposit_type, p.deposit_value ?? 50)}"></label>
    <div class="cbk-total" data-total></div>
  </div>`;
}
function readPricing() {
  const box = $('[data-pricing]'); const v = (k) => $(`[data-p="${k}"]`, box).value;
  const toP = (x) => Math.round((+x || 0) * 100);
  const dType = v('discount_type'); const depType = v('deposit_type');
  return {
    currency: v('currency'), price_paise: toP(v('price')), discount_type: dType, discount_value: dType === 'amount' ? toP(v('discount_value')) : +v('discount_value') || 0,
    tax_label: v('tax_label').trim() || null, tax_percent: +v('tax_percent') || 0, payment_mode: v('payment_mode'),
    deposit_type: depType, deposit_value: depType === 'amount' ? toP(v('deposit_value')) : +v('deposit_value') || 0,
  };
}
function drawTotal() {
  const box = $('[data-pricing]'); if (!box) return;
  const p = readPricing(); const c = price(p); const M = (x) => money(x, p.currency);
  $$('[data-show="discount"]', box).forEach((x) => { x.hidden = p.discount_type === 'none'; });
  $$('[data-show="deposit"]', box).forEach((x) => { x.hidden = p.payment_mode !== 'deposit'; });
  $('[data-total]', box).innerHTML = `<div><span>Price</span><span>${M(c.subtotal)}</span></div>
    ${c.discount ? `<div><span>Discount</span><span>− ${M(c.discount)}</span></div>` : ''}
    ${c.tax ? `<div><span>${esc(p.tax_label || 'Tax')} ${+p.tax_percent}%</span><span>${M(c.tax)}</span></div>` : ''}
    <div class="strong"><span>Final amount</span><span>${M(c.total)}</span></div>
    ${p.payment_mode === 'deposit' ? `<div><span>Advance to confirm</span><span>${M(c.deposit)}</span></div><div><span>Remaining balance</span><span>${M(c.balance)}</span></div>
      ${c.depositOk ? '' : '<p class="small error-text">The advance must be more than zero and less than the total.</p>'}` : ''}`;
}

function values(b) {
  const { date, time } = istParts(b.starts_at);
  return { ...b, date, time, duration_min: b.duration_min ?? 60, mode: b.mode || 'online' };
}

function formView() {
  const b = bk || {};
  const editable = !bk || EDITABLE.includes(bk.status);
  const dl = b.payment_deadline ? istParts(b.payment_deadline).date : '';
  area().innerHTML = `<div class="cbk" data-media-section="bookings">
    <div class="cbk-main">
      ${bk && !editable ? '<p class="notice info">This booking can no longer be changed. You can still manage its link, payments and status on the right.</p>' : ''}
      ${bk?.status === 'change_requested' ? `<p class="notice warn"><strong>The client asked for changes.</strong> ${esc((bk.client_messages || []).slice(-1)[0]?.message || '')}</p>` : ''}
      <fieldset class="cbk-form" data-form ${editable ? '' : 'disabled'}>
        ${formHTML(clientFields, b)}
        ${formHTML(sessionFields(), values(b))}
        ${pricingHTML(b.pricing || {})}
        <div class="cbk-tax" data-cbk-tax></div>
        <div class="form-grid" data-scope>
          <div class="field full" data-field="payment_terms"><label for="cbk-terms">Payment terms</label><textarea id="cbk-terms" rows="3">${esc(b.payment_terms || '')}</textarea>
            <span class="hint">For example when the balance is due and how refunds work. Shown to the client.</span></div>
          <div class="field" data-field="payment_deadline"><label for="cbk-dl">Payment deadline</label><input id="cbk-dl" type="date" value="${esc(dl)}"><span class="hint">The link closes after this day if nothing is paid.</span></div>
        </div>
        ${formHTML(noteFields, b)}
      </fieldset>
    </div>
    <aside class="cbk-side" data-side>${sideHTML()}</aside>
  </div>`;
  wireForm(area());
  drawTotal();
  taxBlock(b).catch(showError);
  const box = $('[data-pricing]');
  box.addEventListener('input', drawTotal); box.addEventListener('change', drawTotal);
  $('[data-field="category"] select').addEventListener('change', (e) => filterServices(e.target.value));
  $('[data-field="service_id"] select').addEventListener('change', (e) => applyService(e.target.value));
  filterServices($('[data-field="category"] select').value, true);
  setActions(`${bk ? '<button class="btn small ghost" data-preview>Preview as client</button>' : ''}
    ${editable ? `${bk && LINK_OPEN.includes(bk.status) ? '<label class="check small"><input type="checkbox" data-notify checked> Email the client about changes</label>' : ''}
      <button class="btn small ghost" data-save>Save as draft</button>${!bk?.has_link ? '<button class="btn small gold" data-save-link>Save & generate client link</button>' : '<button class="btn small gold" data-save>Save changes</button>'}` : ''}`);
}

function filterServices(cat, keep) {
  const sel = $('[data-field="service_id"] select'); const cur = keep ? (bk?.service_id || '') : sel.value;
  const list = services.filter((s) => !cat || s.category === cat);
  sel.innerHTML = `<option value="">— No standard service —</option>${list.map((s) => `<option value="${s.id}" ${s.id === cur ? 'selected' : ''}>${esc(s.title)}</option>`).join('')}`;
}
function applyService(id) {
  const s = services.find((x) => x.id === id); if (!s) return;
  const set = (k, v, force) => { const i = $(`[data-field="${k}"] input, [data-field="${k}"] select`); if (i && (force || !i.value)) i.value = v; };
  set('title', s.title); set('duration_min', s.duration_min, true);
  const cat = $('[data-field="category"] select'); if (!cat.value && s.category) { cat.value = s.category; }
  const pr = $('[data-p="price"]');
  const base = s.special_price_paise ?? s.price_paise ?? (s.pricing_type === 'hourly' && s.hourly_rate_paise ? Math.round(s.hourly_rate_paise * s.duration_min / 60) : null);
  if (!pr.value && base != null) pr.value = base / 100;
  const tr = $('[data-tax="cbt"]');
  if (tr && s.tax_treatment && !$('.tx-treat', tr).value) { T.applyCode(tr, { treatment: s.tax_treatment, code: s.sac || '', rate: s.gst_rate }); syncTaxPct(); }
  else if (s.gst_rate != null && !s.tax_treatment && !+$('[data-p="tax_percent"]').value) $('[data-p="tax_percent"]').value = +s.gst_rate;
  if (+s.deposit_percent < 100) { $('[data-p="payment_mode"]').value = 'deposit'; $('[data-p="deposit_type"]').value = 'percent'; $('[data-p="deposit_value"]').value = +s.deposit_percent; }
  const modes = s.modes || []; if (modes.length === 1) $('[data-field="mode"] select').value = modes[0];
  drawTotal();
}

/* GST on this booking: an approved treatment, code and rate set by someone who approves tax details.
   With a treatment chosen, the tax line follows it (its rate, or none) and the free tax % is locked. */
let T = null;
async function taxBlock(b) {
  T = await import('../taxpick.js'); const S = await T.taxSettings();
  const host = $('[data-cbk-tax]'); if (!host) return;
  const v = { tax_treatment: b.tax_treatment, code: b.hsn, gst_rate: b.gst_rate };
  if (S.can_tax) { host.innerHTML = `<h3 class="form-heading">GST on this booking</h3>${T.taxFieldsHTML(v, 'cbt')}<span class="hint">With a treatment chosen, the tax line uses its rate. Clients never change it.</span>`; T.wireTax(host); }
  else host.innerHTML = `<h3 class="form-heading">GST on this booking</h3><p class="small">${esc(v.tax_treatment ? [T.treatmentLabel(v.tax_treatment), v.code, v.gst_rate != null ? `${v.gst_rate}%` : ''].filter(Boolean).join(' · ') : 'Not classified: the service’s GST is used on the invoice.')}</p>`;
  host.addEventListener('change', syncTaxPct); syncTaxPct();
}
function syncTaxPct() {
  const t = T && $('[data-tax="cbt"]') ? T.readTax(document, 'cbt') : null;
  const pct = $('[data-p="tax_percent"]'); const lab = $('[data-p="tax_label"]'); if (!pct) return;
  const locked = !!t?.tax_treatment;
  pct.disabled = locked; lab.disabled = locked;
  if (locked) { pct.value = t.gst_rate ?? 0; lab.value = 'GST'; }
  drawTotal();
}

function readAll() {
  const scopes = $$('[data-form] > .form-grid[data-scope]');
  const v = Object.assign({}, readForm(scopes[0], clientFields), readForm(scopes[1], sessionFields()), readForm(scopes[3], noteFields));
  const booking = {
    customer_name: v.customer_name, customer_email: v.customer_email, customer_phone: v.customer_phone, client_location: v.client_location, client_notes: v.client_notes,
    category: v.category, service_id: v.service_id, title: v.title, description: v.description || null,
    starts_at: v.date ? fromIst(v.date, v.time || '10:00') : null, duration_min: v.duration_min || 60, mode: v.mode || 'online',
    meeting_details: v.meeting_details, meeting_link: v.meeting_link, special_instructions: v.special_instructions, admin_notes: v.admin_notes,
    payment_terms: $('#cbk-terms').value.trim() || null, payment_deadline: $('#cbk-dl').value ? fromIst($('#cbk-dl').value, '23:59') : null,
    pricing: readPricing(),
  };
  if ($('[data-tax="cbt"]')) { const t = T.readTax(document, 'cbt'); booking.tax_treatment = t.tax_treatment; booking.hsn = t.code; booking.gst_rate = t.gst_rate; }
  if (v.date && !v.time) throw new Error('Choose the time as well as the date.');
  if (!price(booking.pricing).depositOk) throw new Error('The advance must be more than zero and less than the total.');
  return booking;
}

async function save({ quiet } = {}) {
  const booking = readAll();
  const r = await api('save', { id: bk?.id, booking, notify_client: $('[data-notify]') ? $('[data-notify]').checked : true });
  const isNew = !bk;
  bk = r.booking; link = r.link; dirty = false;
  if (isNew) { history.replaceState(null, '', `${location.pathname}?id=${bk.id}`); document.querySelector('[data-admin-title]').textContent = `Custom booking — ${bk.customer_name}`; }
  if (!quiet) toast(r.changes?.length ? `Saved. The client was told about: ${r.changes.join(', ')}.` : 'Saved.', 'success');
  return r;
}

/* ---------------------------------------------------------- side panel -- */
function sideHTML() {
  if (!bk) return `<div class="card"><h3>New custom booking</h3><p class="small muted">Fill in the details, then save it as a draft or generate the client’s private link straight away. Nothing is sent to the client until you send the link.</p></div>`;
  const M = (x) => money(x, bk.currency);
  const open = LINK_OPEN.includes(bk.status);
  const msgs = bk.client_messages || []; const log = bk.change_log || [];
  return `
  <div class="card"><h3>Status</h3>
    <p>${badge(bk.status)} ${bk.payment_status === 'refund_pending' ? '<span class="badge sold">refund due</span>' : ''}</p>
    <dl class="specs small"><dt>Reference</dt><dd>${esc(bk.code)}</dd><dt>When</dt><dd>${esc(when(bk.starts_at))}</dd>
      <dt>Total</dt><dd>${M(bk.amount_paise)}</dd><dt>Paid</dt><dd>${M(bk.paid_paise)}</dd><dt>Balance</dt><dd>${M(bk.balance_paise)}</dd>
      ${bk.version > 1 ? `<dt>Version</dt><dd>${bk.version}${bk.client_version && bk.client_version < bk.version ? ' (client has not seen the latest)' : ''}</dd>` : ''}</dl>
    <div data-assign></div>
  </div>
  <div class="card"><h3>Client booking link</h3>
    ${link ? `<div class="cbk-link"><input readonly value="${esc(link)}" data-link aria-label="Client link"><button class="btn small" data-copy>Copy</button></div>
      <dl class="specs small"><dt>Made</dt><dd>${esc(when(bk.link_created_at))}</dd><dt>Expires</dt><dd>${esc(when(bk.link_expires_at))}</dd>
        <dt>Sent</dt><dd>${bk.link_sent_at ? esc(when(bk.link_sent_at)) : 'Not yet'}</dd><dt>Opened</dt><dd>${bk.link_viewed_at ? esc(when(bk.link_viewed_at)) : 'Not yet'}</dd></dl>
      ${open || bk.status === 'expired' ? `<div class="cbk-btns">
        ${open && mayLinks() ? `<button class="btn small gold" data-send>${bk.link_sent_at ? 'Resend to client' : 'Email to client'}</button>` : ''}
        ${mayLinks() ? '<button class="btn small ghost" data-extend>Extend expiry</button>' : ''}
        ${mayLinks() ? '<button class="btn small ghost" data-replace>Replace link</button>' : ''}
        ${mayLinks() && !bk.paid_paise ? '<button class="btn small ghost" data-revoke>Cancel link</button>' : ''}</div>` : ''}
      ${!mayLinks() ? '<p class="small muted">Ask the administrator for “Send & manage client links” to email or change this link. You can copy it.</p>' : ''}`
    : ['draft', 'expired'].includes(bk.status) ? `<p class="small muted">No link yet. The client can open the link without an account. It holds the time slot until it expires.</p>
      <button class="btn small gold" data-generate>Generate client booking link</button>`
    : '<p class="small muted">No active link.</p>'}
  </div>
  <div class="card" data-payments><h3>Payments</h3><p class="small muted">Loading…</p></div>
  ${msgs.length ? `<div class="card"><h3>Client requests</h3>${msgs.slice().reverse().map((m) => `<div class="cbk-msg"><small class="muted">${esc(when(m.at))}</small><p>${esc(m.message)}</p></div>`).join('')}</div>` : ''}
  ${log.length ? `<div class="card"><h3>Changes after the link was sent</h3>${log.slice().reverse().map((c) => `<p class="small"><span class="muted">${esc(when(c.at))} · v${c.version}</span><br>${esc((c.changes || []).join(', '))}</p>`).join('')}</div>` : ''}
  <div class="card"><h3>Booking</h3><div class="cbk-btns">
    ${bk.status === 'confirmed' && ctx.can('bookings.edit') ? '<button class="btn small" data-complete>Mark completed</button>' : ''}
    ${!['cancelled', 'completed', 'refunded'].includes(bk.status) && (ctx.can('bookings.cancel') || mayLinks()) ? '<button class="btn small ghost" data-cancel>Cancel booking</button>' : ''}
    ${ctx.isAdmin() ? `<a class="btn small ghost" href="${url('admin/activity.html')}?entity=${bk.id}">History</a>` : ''}</div>
    ${bk.cancel_reason ? `<p class="small mt-1"><span class="muted">Cancel reason:</span> ${esc(bk.cancel_reason)}</p>` : ''}</div>`;
}

async function loadSide() {
  $('[data-side]').innerHTML = sideHTML();
  if (!bk) return;
  const d = await api('get', { id: bk.id }).catch(() => null);
  if (!d) return;
  const pays = d.payments || [];
  const P = $('[data-payments]');
  if (P) P.innerHTML = `<h3>Payments</h3>${pays.length ? pays.map((p) => `<p class="small"><strong>${money(p.amount_paise, p.currency)}</strong> · ${esc(p.part || 'full')} · ${esc(p.status)}<br><span class="muted">${esc(when(p.paid_at || p.created_at))}${p.method ? ' · ' + esc(p.method) : ''}</span></p>`).join('')
    : '<p class="small muted">No payment yet.</p>'}${ctx.isAdmin() && pays.some((p) => p.status === 'paid') ? `<p class="small"><a href="${url('admin/bookings.html')}?id=${bk.id}">Refunds are made from Bookings</a></p>` : ''}`;
  const people = Object.fromEntries((d.people || []).map((p) => [p.id, p.full_name || p.email]));
  const A = $('[data-assign]');
  if (ctx.isAdmin()) {
    const staff = await invoke('staff-manage', { action: 'list' }).catch(() => []);
    A.innerHTML = `<label class="small">Responsible team member <select data-assign-to><option value="">— Nobody —</option>${staff.filter((s) => s.is_active).map((s) => `<option value="${s.id}" ${s.id === bk.assigned_to ? 'selected' : ''}>${esc(s.full_name || s.email)}${s.is_admin ? ' (administrator)' : ''}</option>`).join('')}</select></label>
      ${bk.created_by ? `<p class="small muted">Created by ${esc(people[bk.created_by] || 'a team member')}</p>` : ''}`;
  } else {
    A.innerHTML = `${bk.created_by ? `<p class="small muted">Created by ${esc(people[bk.created_by] || 'a team member')}</p>` : ''}${bk.assigned_to ? `<p class="small muted">Responsible: ${esc(people[bk.assigned_to] || 'a team member')}</p>` : ''}`;
  }
}

async function refresh(r) { if (r) { bk = r.booking; if ('link' in r) link = r.link; } formView(); await loadSide(); }

async function onClick(e) {
  const t = e.target;
  const btn = t.closest('button');
  try {
    if (t.closest('[data-save]')) { setBusy(btn, true, 'Saving…'); await save(); return refresh(); }
    if (t.closest('[data-save-link]')) {
      setBusy(btn, true, 'Saving…'); await save({ quiet: true });
      if (!bk.starts_at) { toast('Saved as a draft. Choose the date and time to make the client link.', 'error'); return refresh(); }
      const r = await api('generate_link', { id: bk.id }); toast('Saved. The client link is ready: copy it or email it to the client.', 'success'); return refresh(r);
    }
    if (t.closest('[data-generate]')) {
      setBusy(btn, true, 'Making link…');
      if (EDITABLE.includes(bk.status)) await save({ quiet: true });
      const r = await api('generate_link', { id: bk.id }); toast('The client link is ready.', 'success'); return refresh(r);
    }
    if (t.closest('[data-copy]')) { await navigator.clipboard.writeText(link).catch(() => { $('[data-link]').select(); document.execCommand('copy'); }); return toast('Link copied. It is private to this client.', 'success'); }
    if (t.closest('[data-send]')) {
      const msg = await dialog({ title: `Email the link to ${bk.customer_name}`, body: `<p class="small muted">To ${esc(bk.customer_email)}. The email shows the booking, the total, what is due now and the link.</p>
        <label class="field"><span class="label">Personal message (optional)</span><textarea rows="4" data-msg maxlength="2000"></textarea></label>`,
      actions: [{ label: 'Cancel', value: null, ghost: true }, { label: 'Send email', collect: (d) => ({ message: $('[data-msg]', d).value.trim() }) }] });
      if (!msg) return;
      const r = await api('send_link', { id: bk.id, message: msg.message }); toast(`Sent to ${bk.customer_email}.`, 'success'); return refresh(r);
    }
    if (t.closest('[data-extend]')) {
      const cur = istParts(bk.link_expires_at && new Date(bk.link_expires_at) > new Date() ? bk.link_expires_at : new Date(Date.now() + 7 * 864e5).toISOString());
      const v = await dialog({ title: 'Extend the link', body: `<p class="small muted">The link and the time slot stay held until then. It cannot stay open after the session starts.</p>
        <div class="flex"><label>Date <input type="date" data-d value="${cur.date}"></label><label>Time (IST) <input type="time" data-t value="${cur.time}"></label></div>`,
      actions: [{ label: 'Cancel', value: null, ghost: true }, { label: 'Extend', collect: (d) => fromIst($('[data-d]', d).value, $('[data-t]', d).value) }] });
      if (!v) return;
      const r = await api('extend', { id: bk.id, expires_at: v }); toast('Link extended.', 'success'); return refresh(r);
    }
    if (t.closest('[data-replace]')) {
      if (!(await confirmDialog('Replace the link?', 'The current link stops working at once and a new one is made. Send the new link to the client.', 'Replace link'))) return;
      const r = await api('replace_link', { id: bk.id }); toast('New link made. The old one no longer works.', 'success'); return refresh(r);
    }
    if (t.closest('[data-revoke]')) {
      if (!(await confirmDialog('Cancel the link?', 'The client can no longer open it, the time slot is released and the booking goes back to draft.', 'Cancel link'))) return;
      const r = await api('revoke_link', { id: bk.id }); toast('Link cancelled.', 'success'); return refresh(r);
    }
    if (t.closest('[data-cancel]')) {
      const v = await dialog({ title: 'Cancel this booking?', body: `<p class="small muted">${bk.paid_paise ? `The client has paid ${money(bk.paid_paise, bk.currency)}. The booking is marked “refund due”; the administrator refunds it from Bookings.` : 'The link stops working and the time is released.'}${bk.link_sent_at ? ' The client is emailed.' : ''}</p>
        <label class="field"><span class="label">Reason (sent to the client)</span><textarea rows="3" data-r maxlength="1000"></textarea></label>`,
      actions: [{ label: 'Keep it', value: null, ghost: true }, { label: 'Cancel booking', collect: (d) => ({ reason: $('[data-r]', d).value.trim() }) }] });
      if (!v) return;
      const r = await api('cancel', { id: bk.id, reason: v.reason }); toast('Booking cancelled.', 'success'); return refresh(r);
    }
    if (t.closest('[data-complete]')) { const r = await api('complete', { id: bk.id }); toast('Marked completed.', 'success'); return refresh(r); }
    if (t.closest('[data-preview]')) {
      const [v, { viewHTML }] = await Promise.all([api('preview', { id: bk.id }), import('../pages/clientbooking.js')]);
      dialog({ title: 'Preview: the client’s page', body: `<div class="cb-preview">${viewHTML(v, { preview: true })}</div>` });
      document.querySelector('dialog.modal:last-of-type')?.classList.add('modal-wide');
      return;
    }
  } catch (err) {
    showError(err);
    if (btn) setBusy(btn, false);
  }
}

async function editor(id) {
  [services, cats] = await Promise.all([
    ctx.db.from('services').select('id,title,category,duration_min,pricing_type,price_paise,special_price_paise,hourly_rate_paise,deposit_percent,currency,modes,gst_rate,tax_treatment,sac').order('sort').then((r) => r.data || []),
    listServiceCategories().catch(() => []),
  ]);
  if (!cats.length) cats = [...new Set(services.map((s) => s.category).filter(Boolean))].map((c) => ({ slug: c, title: c }));
  if (id) { const d = await api('get', { id }); bk = d.booking; link = d.link; }
  document.querySelector('[data-admin-title]').textContent = bk ? `Custom booking — ${bk.customer_name}` : 'Create custom booking';
  formView(); await loadSide();
  // The page and the top bar share one listener.
  document.querySelector('.admin-body-main').addEventListener('click', onClick);
  document.querySelector('.admin-body-main').addEventListener('change', async (e) => {
    const a = e.target.closest('[data-assign-to]'); if (!a) return;
    try { const r = await api('assign', { id: bk.id, assigned_to: a.value || null }); bk = r.booking; toast(a.value ? 'Assigned. They have been notified.' : 'Unassigned.', 'success'); } catch (err) { showError(err); }
  });
  window.addEventListener('beforeunload', (e) => { if (dirty) { e.preventDefault(); e.returnValue = ''; } });
  area().addEventListener('input', () => { dirty = true; });
}
let dirty = false;

export async function render() {
  const id = qs('id');
  if (!ctx.can('bookings.custom')) { area().innerHTML = `<p class="notice error">Custom bookings need the “Custom bookings” permission. Ask the administrator to give you access in Settings → Roles & permissions.</p><p><a href="${url('admin/bookings.html')}">All bookings</a></p>`; return; }
  if (!id && !qs('new')) return listView();
  if (!id && !ctx.can('bookings.custom')) { area().innerHTML = '<p class="notice error">You do not have permission to create custom bookings.</p>'; return; }
  return editor(id);
}
