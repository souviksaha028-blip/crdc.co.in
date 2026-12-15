// FILE #532 · Client booking page: review, confirm & pay a custom booking from a private link · see docs/FILE-MAP.md
/* ==========================================================================
   CRDC — Your booking (private link)

   CRDC prepares a booking for a client (admin → Bookings → Create custom
   booking) and sends a private link: pages/client-booking/client-booking.html#t=…
   The token is after "#", so it never reaches the server in page requests or
   referrers; this page sends it only to functions/v1/booking-link.

   No account is needed. The client reviews everything, then
     · Confirm & pay (advance or full amount, later the balance), through
       Razorpay; the booking is confirmed only after the server has checked the
       payment with Razorpay (never because the browser says so);
     · Request changes (CRDC is notified and updates the booking);
     · Contact CRDC.
   viewHTML() is also used by the admin preview (js/admin/custombooking.js).
   ========================================================================== */
import { $, esc, url, money, safeHTML, notice, toast, showError, setBusy, fmtDateTime, fmtDate } from '../components.js';
import { invoke } from '../database.js';
import { isConfigured } from '../config.js';

const STUDIO_TZ = 'Asia/Kolkata';
const view = () => document.querySelector('[data-view]');
const token = () => new URLSearchParams(location.hash.slice(1)).get('t') || '';
const api = (action, body = {}) => invoke('booking-link', { action, token: token(), ...body });
const localTz = () => Intl.DateTimeFormat().resolvedOptions().timeZone || STUDIO_TZ;

const STATUS = {
  link_generated: ['Awaiting your confirmation', 'Please review the details below, then confirm.'],
  link_sent: ['Awaiting your confirmation', 'Please review the details below, then confirm.'],
  viewed: ['Awaiting your confirmation', 'Please review the details below, then confirm.'],
  change_requested: ['Change requested', 'CRDC has your request and will update this booking. You will receive an email when it changes. You can still confirm it as it is.'],
  awaiting_payment: ['Awaiting payment', 'If you have just paid, your booking is confirmed as soon as the bank confirms the payment. Otherwise you can pay below.'],
  partially_paid: ['Advance received', 'Your time is reserved. The balance is due as agreed below.'],
  confirmed: ['Confirmed', 'Thank you. Your booking with CRDC is confirmed.'],
  completed: ['Completed', 'This session has taken place. Thank you.'],
  cancelled: ['Cancelled', 'This booking has been cancelled. Please contact CRDC if you have any question.'],
  expired: ['Link expired', 'This booking link is no longer active and the time is no longer held. Please contact CRDC for a new link.'],
  refunded: ['Refunded', 'This booking was cancelled and your payment refunded.'],
};

const when = (v) => {
  if (!v.starts_at) return '<p>To be confirmed by CRDC.</p>';
  const tz = v.timezone || STUDIO_TZ;
  const mine = localTz();
  return `<p><strong>${esc(fmtDateTime(v.starts_at, tz))}</strong> <span class="muted">(${esc(tz === STUDIO_TZ ? 'India time, IST' : tz)})</span></p>
    ${mine !== tz ? `<p class="small muted">Your time: ${esc(fmtDateTime(v.starts_at, mine))} (${esc(mine)})</p>` : ''}`;
};
const duration = (m) => (m >= 60 ? `${Math.floor(m / 60)} h${m % 60 ? ` ${m % 60} min` : ''}` : `${m} min`);
const row = (k, v, cls = '') => `<div class="summary-row ${cls}"><span class="muted">${esc(k)}</span><span>${v}</span></div>`;

function priceRows(v) {
  const p = v.pricing || {}; const M = (x) => money(x, v.currency);
  const out = [];
  if (p.discount_paise || p.tax_paise) out.push(row('Price', M(p.subtotal_paise)));
  if (p.discount_paise) out.push(row(`Discount${p.discount_type === 'percent' ? ` (${+p.discount_value}%)` : ''}`, '− ' + M(p.discount_paise)));
  if (p.tax_paise) out.push(row(`${p.tax_label || 'Tax'} (${+p.tax_percent}%)`, M(p.tax_paise)));
  out.push(`<div class="summary-row total"><span>Total</span><span>${M(v.total_paise)}</span></div>`);
  if (p.payment_mode === 'deposit' && v.paid_paise === 0) out.push(row('Advance to confirm', M(v.deposit_paise)), row('Balance later', M(v.total_paise - v.deposit_paise)));
  if (v.paid_paise > 0) out.push(row('Paid', M(v.paid_paise)), row('Balance', v.balance_paise ? M(v.balance_paise) : 'Nothing more to pay'));
  return out.join('');
}

function contactHTML(c = {}) {
  const wa = c.whatsapp ? String(c.whatsapp).replace(/[^\d]/g, '') : '';
  return `<div class="cb-contact">
    ${c.email ? `<a class="btn small ghost" href="mailto:${esc(c.email)}">Email ${esc(c.email)}</a>` : ''}
    ${c.phone ? `<a class="btn small ghost" href="tel:${esc(String(c.phone).replace(/\s/g, ''))}">Call ${esc(c.phone)}</a>` : ''}
    ${wa ? `<a class="btn small ghost" href="https://wa.me/${esc(wa)}" target="_blank" rel="noopener">WhatsApp</a>` : ''}
    <a class="btn small ghost" href="${esc(url('contact.html'))}">Contact page</a></div>`;
}

/** The booking as the client sees it. preview = shown to staff in the admin (no buttons work). */
export function viewHTML(v, { preview = false } = {}) {
  const [label, text] = STATUS[v.status] || [v.status, ''];
  const open = ['link_generated', 'link_sent', 'viewed', 'change_requested', 'awaiting_payment', 'partially_paid'].includes(v.status);
  const done = ['confirmed', 'completed'].includes(v.status);
  const M = (x) => money(x, v.currency);
  const deposit = v.pricing?.payment_mode === 'deposit' && v.paid_paise === 0;
  let actions = '';
  if (open && v.total_paise === 0) actions = '<button class="btn full-w" data-free>Confirm booking</button>';
  else if (open && v.can_pay) {
    actions = deposit
      ? `<button class="btn full-w" data-pay>Confirm & pay advance ${M(v.due_now_paise)}</button><button class="btn ghost full-w mt-1" data-pay-full>Pay the full amount ${M(v.total_paise)}</button>`
      : `<button class="btn full-w" data-pay>${v.paid_paise > 0 ? 'Pay the balance' : 'Confirm & pay'} ${M(v.due_now_paise)}</button>`;
    if (!v.payments_online) actions = notice('info', 'Online payment is not open yet', 'Please contact CRDC to complete this booking.');
  } else if (open && v.past_deadline) actions = notice('error', 'Payment deadline passed', 'Please contact CRDC to keep this booking.');
  return `
  <header class="page-hero cb-hero"><div class="wrap">
    <p class="eyebrow">${preview ? 'Preview · as the client sees it' : 'Your booking with CRDC'}</p>
    <h1>${esc(v.title)}</h1>
    <p class="lede">${v.service ? esc(v.service) + ' · ' : ''}${esc(duration(v.duration_min))} · ${v.mode === 'online' ? 'Online' : 'In person'}</p>
  </div></header>
  <section class="section is-ivory"><div class="wrap split-wide split top">
    <div>
      <div class="cb-status cb-${esc(v.status)}"><strong>${esc(label)}</strong><span>${esc(text)}</span>
        ${v.reference ? `<span class="cb-ref">Booking reference <b>${esc(v.reference)}</b></span>` : ''}</div>
      ${(v.updates || []).length ? notice('info', 'CRDC updated this booking', `Changed since you last opened it: ${[...new Set(v.updates.flatMap((u) => u.changes))].join(', ')}. Please review before confirming.`) : ''}
      <p class="small muted mt-1">Prepared for ${esc(v.client?.name || '')}${v.client?.email ? ` · ${esc(v.client.email)}` : ''}</p>
      <div class="prose cb-body">
        <h2 class="h4">When</h2>${when(v)}
        <p>${esc(duration(v.duration_min))}${v.ends_at ? ` · until ${esc(new Intl.DateTimeFormat('en-GB', { hour: '2-digit', minute: '2-digit', timeZone: v.timezone || STUDIO_TZ }).format(new Date(v.ends_at)))}` : ''}</p>
        <h2 class="h4">Where</h2>
        <p>${v.mode === 'online' ? 'Online, by video call.' : 'In person.'}</p>
        ${v.meeting_details ? `<p>${esc(v.meeting_details).replace(/\n/g, '<br>')}</p>` : ''}
        ${v.meeting_link ? `<p><a href="${esc(v.meeting_link)}" target="_blank" rel="noopener">Join the online meeting</a></p>` : v.mode === 'online' && !done ? '<p class="small muted">The meeting link appears here and in your confirmation email once the booking is confirmed.</p>' : ''}
        ${v.description ? `<h2 class="h4">About this session</h2>${safeHTML(v.description)}` : ''}
        ${v.special_instructions ? `<h2 class="h4">Special instructions</h2><p>${esc(v.special_instructions).replace(/\n/g, '<br>')}</p>` : ''}
        ${v.payment_terms ? `<h2 class="h4">Payment terms</h2><p>${esc(v.payment_terms).replace(/\n/g, '<br>')}</p>` : ''}
        <h2 class="h4">Cancellation & rescheduling</h2>
        ${v.policy?.text ? `<p>${esc(v.policy.text).replace(/\n/g, '<br>')}</p>` : ''}
        <ul>${v.policy?.cancel_hours ? `<li>Cancellations up to ${+v.policy.cancel_hours} hours before the session are refunded in full.</li>` : ''}
          ${v.policy?.reschedule_hours ? `<li>The time can be moved up to ${+v.policy.reschedule_hours} hours before the session, subject to availability.</li>` : ''}
          <li>To cancel or change anything, use “Request changes” or contact CRDC.</li></ul>
      </div>
      ${open && !preview ? `<div class="cb-changes card mt-2" data-changes-box hidden>
        <h2 class="h5">What would you like to change?</h2>
        <p class="small muted">For example another date or time, the meeting type, or something in the description. CRDC will reply and update the booking.</p>
        <textarea rows="4" maxlength="2000" data-change-text aria-label="Your request"></textarea>
        <div class="flex mt-1"><button class="btn small" data-send-change>Send request</button><button class="btn small ghost" data-close-change>Cancel</button></div></div>` : ''}
      <div class="mt-2" data-contact-box ${preview ? '' : 'hidden'}><h2 class="h5">Contact CRDC</h2>${contactHTML(v.contact)}</div>
    </div>
    <aside class="summary sticky">
      <p class="eyebrow">Payment</p>
      ${priceRows(v)}
      ${v.payment_deadline && open && v.paid_paise === 0 ? row('Pay by', esc(fmtDate(v.payment_deadline, { dateStyle: 'medium' }))) : ''}
      ${v.link_expires_at && open ? `<p class="small muted mt-1">This link is valid until ${esc(fmtDateTime(v.link_expires_at, v.timezone || STUDIO_TZ))} (IST).</p>` : ''}
      <div class="mt-1" data-actions>${actions}</div>
      <div data-pay-status class="small mt-1" role="status"></div>
      ${open ? '<button class="btn ghost full-w mt-1" data-request>Request changes</button>' : ''}
      ${done && v.starts_at ? '<button class="btn ghost full-w mt-1" data-ics>Add to my calendar</button>' : ''}
      <button class="btn ghost full-w mt-1" data-contact>Contact CRDC</button>
      <p class="small muted mt-1">Payments are processed securely by Razorpay. CRDC never sees your card or bank details.</p>
    </aside>
  </div></section>`;
}

/* ------------------------------------------------------- calendar file -- */
function icsFile(v) {
  const z = (d) => new Date(d).toISOString().replace(/[-:]/g, '').replace(/\.\d{3}/, '');
  const t = (s) => String(s || '').replace(/[\\;,]/g, (c) => '\\' + c).replace(/\n/g, '\\n');
  const end = v.ends_at || new Date(new Date(v.starts_at).getTime() + v.duration_min * 6e4).toISOString();
  const lines = ['BEGIN:VCALENDAR', 'VERSION:2.0', 'PRODID:-//CRDC//Booking//EN', 'BEGIN:VEVENT', `UID:${v.reference || z(v.starts_at)}@crdc.co.in`, `DTSTAMP:${z(new Date())}`,
    `DTSTART:${z(v.starts_at)}`, `DTEND:${z(end)}`, `SUMMARY:${t('CRDC — ' + v.title)}`,
    `LOCATION:${t(v.mode === 'online' ? (v.meeting_link || 'Online') : (v.meeting_details || 'CRDC'))}`,
    `DESCRIPTION:${t(`Booking reference ${v.reference || ''}${v.meeting_link ? '\nJoin: ' + v.meeting_link : ''}`)}`, 'END:VEVENT', 'END:VCALENDAR'];
  const a = document.createElement('a');
  a.href = URL.createObjectURL(new Blob([lines.join('\r\n')], { type: 'text/calendar' }));
  a.download = `crdc-${v.reference || 'booking'}.ics`; a.click();
  setTimeout(() => URL.revokeObjectURL(a.href), 2000);
}

/* ----------------------------------------------------------------- page -- */
let current = null;

function show(v) {
  current = v;
  view().innerHTML = viewHTML(v);
}

async function payNow(full, btn) {
  const status = $('[data-pay-status]');
  const say = (m) => { status.textContent = m; };
  setBusy(btn, true, 'Preparing…');
  try {
    say('Preparing secure payment…');
    const r = await api('pay', { full });
    const { openCheckout } = await import('../payment.js');
    const res = await openCheckout(r.checkout, async (resp) => {
      say('Verifying your payment with CRDC…');
      for (let i = 0; i < 6; i++) {
        const out = await api('verify', { razorpay_order_id: resp.razorpay_order_id, razorpay_payment_id: resp.razorpay_payment_id, razorpay_signature: resp.razorpay_signature });
        if (out.status !== 'pending') return out;
        say('Your bank is still confirming the payment…');
        await new Promise((ok) => setTimeout(ok, 4000));
      }
      return { status: 'pending' };
    }, { onStatus: say });
    if (res.status === 'paid') { show(res.booking); toast(res.booking.status === 'confirmed' ? 'Payment received. Your booking is confirmed.' : 'Advance received. Your time is reserved.', 'success'); window.scrollTo({ top: 0, behavior: 'smooth' }); return; }
    say('Your payment is still being processed by the bank. You will receive an email as soon as it is confirmed. You do not need to pay again.');
  } catch (err) {
    if (err.cancelled) say(err.message.replace(/; your selection is held.*$/, '.'));
    else { say(''); showError(err); }
  }
  setBusy(btn, false);
}

async function onClick(e) {
  const t = e.target;
  if (t.closest('[data-pay]')) return payNow(false, t.closest('[data-pay]'));
  if (t.closest('[data-pay-full]')) return payNow(true, t.closest('[data-pay-full]'));
  if (t.closest('[data-free]')) {
    const b = t.closest('[data-free]'); setBusy(b, true, 'Confirming…');
    try { const r = await api('confirm_free'); show(r.booking); toast('Your booking is confirmed.', 'success'); } catch (err) { showError(err); setBusy(b, false); }
    return;
  }
  if (t.closest('[data-request]')) { const box = $('[data-changes-box]'); box.hidden = false; box.scrollIntoView({ behavior: 'smooth', block: 'center' }); $('[data-change-text]').focus(); return; }
  if (t.closest('[data-close-change]')) { $('[data-changes-box]').hidden = true; return; }
  if (t.closest('[data-send-change]')) {
    const b = t.closest('[data-send-change]'); const msg = $('[data-change-text]').value.trim();
    if (!msg) { $('[data-change-text]').focus(); return toast('Write what you would like to change.', 'error'); }
    setBusy(b, true, 'Sending…');
    try { show(await api('request_changes', { message: msg })); toast('Your request has been sent to CRDC.', 'success'); } catch (err) { showError(err); setBusy(b, false); }
    return;
  }
  if (t.closest('[data-contact]')) { const c = $('[data-contact-box]'); c.hidden = false; c.scrollIntoView({ behavior: 'smooth', block: 'center' }); return; }
  if (t.closest('[data-ics]') && current) icsFile(current);
}

export async function render() {
  const v = view();
  document.body.dataset.hero = ''; window.crdcHeaderRefresh?.();
  if (!token()) {
    v.innerHTML = `<section class="page-hero"><div class="wrap"><h1>Booking link incomplete</h1><p class="lede">Please open the full link from CRDC’s email. If it still does not work, contact us.</p><p class="mt-2"><a class="btn" href="${esc(url('contact.html'))}">Contact CRDC</a></p></div></section>`;
    return;
  }
  if (!isConfigured()) { v.innerHTML = `<section class="section"><div class="wrap">${notice('config', 'Preview mode', 'Booking links work once the CRDC backend is connected.')}</div></section>`; return; }
  v.innerHTML = '<section class="page-hero"><div class="wrap"><p class="muted">Loading your booking…</p></div></section>';
  try { show(await api('view')); }
  catch (err) {
    v.innerHTML = `<section class="page-hero"><div class="wrap"><h1>This link cannot be opened</h1><p class="lede">${esc(err.message)}</p><p class="mt-2"><a class="btn" href="${esc(url('contact.html'))}">Contact CRDC</a></p></div></section>`;
    return;
  }
  v.addEventListener('click', onClick);
  // The address keeps the private token: replace it in the history only so a refresh still works.
  window.addEventListener('hashchange', () => location.reload());
}
