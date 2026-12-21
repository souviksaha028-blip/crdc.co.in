// FILE #613 · Pay page: a private CRDC payment link (quotations, commissions, materials, other services) · see docs/FILE-MAP.md
/* ==========================================================================
   CRDC — Payment link

   Staff prepare a payment link (admin → Payment links, or "Generate payment
   link" on a quotation) and CRDC emails it: pages/pay/pay.html#t=…
   The token is after "#", so it never reaches the server in page requests or
   referrers; this page sends it only to functions/v1/pay-link.

   No account is needed. The client sees what the payment is for and pays
   through Razorpay. The payment counts only after the server has checked it
   with Razorpay (signature and the payment itself), never because the
   browser came back. Paid links then wait for CRDC's approval.
   ========================================================================== */
import { $, esc, url, money, notice, toast, showError, setBusy, fmtDateTime } from '../components.js';
import { invoke } from '../database.js';
import { isConfigured } from '../config.js';

const TZ = 'Asia/Kolkata';
const view = () => document.querySelector('[data-view]');
const token = () => new URLSearchParams(location.hash.slice(1)).get('t') || '';
const api = (action, body = {}) => invoke('pay-link', { action, token: token(), ...body });
const row = (k, v, cls = '') => `<div class="summary-row ${cls}"><span class="muted">${esc(k)}</span><span>${v}</span></div>`;

const STATUS = {
  pending: ['Awaiting payment', 'Please review the details, then pay securely below.'],
  paid: ['Payment received', 'Thank you. Your payment is verified.'],
  expired: ['Link expired', 'This payment link is no longer active. Please contact CRDC for a new one.'],
  cancelled: ['Link cancelled', 'This payment link was withdrawn by CRDC. Please contact us if you have any question.'],
};
const APPROVAL = {
  awaiting: 'Payment received – awaiting administrative approval. CRDC will write to you when it is approved; if it cannot be approved, your payment is refunded in full.',
  approved: 'Approved. CRDC will be in touch about the next steps.',
  rejected: 'CRDC could not take this on. Your payment is being refunded in full to the original payment method.',
};

function contactHTML(c = {}) {
  const wa = c.whatsapp ? String(c.whatsapp).replace(/[^\d]/g, '') : '';
  return `<div class="cb-contact">
    ${c.email ? `<a class="btn small ghost" href="mailto:${esc(c.email)}">Email ${esc(c.email)}</a>` : ''}
    ${c.phone ? `<a class="btn small ghost" href="tel:${esc(String(c.phone).replace(/\s/g, ''))}">Call ${esc(c.phone)}</a>` : ''}
    ${wa ? `<a class="btn small ghost" href="https://wa.me/${esc(wa)}" target="_blank" rel="noopener">WhatsApp</a>` : ''}
    <a class="btn small ghost" href="${esc(url('contact.html'))}">Contact page</a></div>`;
}

function html(l) {
  const [label, text] = STATUS[l.status] || [l.status, ''];
  const M = (x) => money(x, l.currency);
  let actions = '';
  if (l.status === 'pending') {
    actions = l.payments_online
      ? `<button class="btn full-w" data-pay>Pay ${M(l.amount_paise)}</button>`
      : notice('info', 'Online payment is not open yet', 'Please contact CRDC to complete this payment.');
  }
  return `
  <header class="page-hero cb-hero"><div class="wrap">
    <p class="eyebrow">Payment to CRDC${l.kind ? ` · ${esc(l.kind)}` : ''}</p>
    <h1>${esc(l.title)}</h1>
    <p class="lede">Prepared for ${esc(l.customer_name)}</p>
  </div></header>
  <section class="section is-ivory"><div class="wrap split-wide split top">
    <div>
      <div class="cb-status cb-${l.status === 'paid' ? 'confirmed' : l.status === 'pending' ? 'link_sent' : 'cancelled'}"><strong>${esc(label)}</strong><span>${esc(text)}</span>
        <span class="cb-ref">Reference <b>${esc(l.code)}</b></span></div>
      ${l.status === 'paid' && APPROVAL[l.approval] ? notice(l.approval === 'rejected' ? 'error' : 'info', l.approval === 'awaiting' ? 'Next step' : 'Status', APPROVAL[l.approval]) : ''}
      ${l.description ? `<div class="prose cb-body"><h2 class="h4">Details</h2><p>${esc(l.description).replace(/\n/g, '<br>')}</p></div>` : ''}
      <div class="mt-2" data-contact-box hidden><h2 class="h5">Contact CRDC</h2>${contactHTML(l.contact)}</div>
    </div>
    <aside class="summary sticky">
      <p class="eyebrow">Payment</p>
      <div class="summary-row total"><span>${l.status === 'paid' ? 'Paid' : 'Amount'}</span><span>${M(l.amount_paise)}</span></div>
      ${l.paid_at ? row('Paid on', esc(fmtDateTime(l.paid_at, TZ)) + ' IST') : ''}
      ${l.expires_at && l.status === 'pending' ? `<p class="small muted mt-1">This link is valid until ${esc(fmtDateTime(l.expires_at, TZ))} (IST).</p>` : ''}
      <div class="mt-1" data-actions>${actions}</div>
      <div data-pay-status class="small mt-1" role="status"></div>
      ${l.invoice_url ? `<a class="btn ghost full-w mt-1" href="${esc(l.invoice_url)}">View invoice</a>` : ''}
      <button class="btn ghost full-w mt-1" data-contact>Contact CRDC</button>
      <p class="small muted mt-1">Payments are processed securely by Razorpay. CRDC never sees your card or bank details. ${l.status === 'paid' ? 'Your invoice has been emailed to you.' : ''}</p>
    </aside>
  </div></section>`;
}

function show(l) { view().innerHTML = html(l); }

async function payNow(btn) {
  const status = $('[data-pay-status]');
  const say = (m) => { status.textContent = m; };
  setBusy(btn, true, 'Preparing…');
  try {
    say('Preparing secure payment…');
    const r = await api('pay');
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
    if (res.status === 'paid' && res.link) { show(res.link); toast('Payment received and verified. Thank you.', 'success'); window.scrollTo({ top: 0, behavior: 'smooth' }); return; }
    say('Your payment is still being processed by the bank. You will receive an email as soon as it is confirmed. You do not need to pay again.');
  } catch (err) {
    if (err.cancelled) say('Payment was not completed. Nothing has been charged.');
    else { say(''); showError(err); }
  }
  setBusy(btn, false);
}

function onClick(e) {
  const t = e.target;
  if (t.closest('[data-pay]')) return payNow(t.closest('[data-pay]'));
  if (t.closest('[data-contact]')) { const c = $('[data-contact-box]'); c.hidden = false; c.scrollIntoView({ behavior: 'smooth', block: 'center' }); }
}

export async function render() {
  const v = view();
  document.body.dataset.hero = ''; window.crdcHeaderRefresh?.();
  if (!token()) {
    v.innerHTML = `<section class="page-hero"><div class="wrap"><h1>Payment link incomplete</h1><p class="lede">Please open the full link from CRDC’s email. If it still does not work, contact us.</p><p class="mt-2"><a class="btn" href="${esc(url('contact.html'))}">Contact CRDC</a></p></div></section>`;
    return;
  }
  if (!isConfigured()) { v.innerHTML = `<section class="section"><div class="wrap">${notice('config', 'Preview mode', 'Payment links work once the CRDC backend is connected.')}</div></section>`; return; }
  v.innerHTML = '<section class="page-hero"><div class="wrap"><p class="muted">Loading…</p></div></section>';
  try { show((await api('view')).link); }
  catch (err) {
    v.innerHTML = `<section class="page-hero"><div class="wrap"><h1>This link cannot be opened</h1><p class="lede">${esc(err.message)}</p><p class="mt-2"><a class="btn" href="${esc(url('contact.html'))}">Contact CRDC</a></p></div></section>`;
    return;
  }
  v.addEventListener('click', onClick);
  window.addEventListener('hashchange', () => location.reload());
}
