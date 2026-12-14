// FILE #517 · Commission & artwork order progress (customer + admin) · see docs/FILE-MAP.md
/* ==========================================================================
   CRDC — Commission & artwork fulfilment (shared by customer and admin)
   Commissions and artwork purchases are paid outside the website: the studio
   adds a payment link and/or bank details, the client uploads the receipt,
   the studio confirms it, and the work moves through these stages.
   ========================================================================== */
import { esc, money } from './components.js';
import { getSetting } from './database.js';

export const STAGE_LABEL = {
  accepted: 'Quotation accepted',
  payment_requested: 'Payment requested',
  payment_review: 'Receipt under review',
  payment_confirmed: 'Payment confirmed',
  in_progress: 'Work in progress',
  drying: 'Drying & waiting period',
  packaging: 'Packaging',
  out_for_delivery: 'Out for delivery',
  delivered: 'Delivered',
};

/** Commissions have a making stage; ready artworks go straight to packing. */
export const isMade = (kind) => kind !== 'artwork_enquiry';
export const stagesFor = (kind) => (isMade(kind)
  ? ['accepted', 'payment_requested', 'payment_review', 'in_progress', 'drying', 'packaging', 'out_for_delivery', 'delivered']
  : ['accepted', 'payment_requested', 'payment_review', 'payment_confirmed', 'packaging', 'out_for_delivery', 'delivered']);
/** Stages staff move a job through by hand once payment is confirmed. */
export const workStagesFor = (kind) => (isMade(kind)
  ? ['in_progress', 'drying', 'packaging', 'out_for_delivery', 'delivered']
  : ['payment_confirmed', 'packaging', 'out_for_delivery', 'delivered']);

export function stepper(kind, stage) {
  const steps = stagesFor(kind);
  const at = steps.indexOf(stage);
  return `<ol class="stage-track" aria-label="Progress">${steps.map((s, i) => `<li class="${i < at ? 'is-done' : i === at ? 'is-current' : ''}" ${i === at ? 'aria-current="step"' : ''}><span>${esc(STAGE_LABEL[s])}</span></li>`).join('')}</ol>`;
}

export const PART_LABEL = { advance: 'Advance', balance: 'Balance', full: 'Full payment' };

/** Money position of a quotation from its confirmed receipts. */
export function paymentSummary(q, receipts = []) {
  const confirmed = receipts.filter((p) => p.quote_id === q.id && p.status === 'confirmed').reduce((n, p) => n + p.amount_paise, 0);
  const pending = receipts.filter((p) => p.quote_id === q.id && p.status === 'submitted').reduce((n, p) => n + p.amount_paise, 0);
  const balance = Math.max(q.total_paise - confirmed, 0);
  const part = q.payment_part || (q.deposit_paise > 0 && confirmed === 0 ? 'advance' : confirmed > 0 ? 'balance' : 'full');
  const requested = part === 'advance' ? Math.max(q.deposit_paise - confirmed, 0) : balance;
  return { confirmed, pending, balance, part, requested };
}

export async function support() {
  const s = await getSetting('support');
  return {
    phone: s.phone || '+91 7558702489',
    emails: [s.email, s.email_alt].filter(Boolean).length ? [s.email, s.email_alt].filter(Boolean) : ['crdcoffice01@gmail.com', 'crdcoffice01@crdc.co.in'],
    note: s.note || '',
  };
}

export const supportHTML = (s) => `<div class="support-box"><p class="eyebrow mb-0">Support</p>
  <p class="small mb-0">Phone / WhatsApp: <a href="tel:${esc(s.phone.replace(/\s+/g, ''))}">${esc(s.phone)}</a><br>
  Email: ${s.emails.map((e) => `<a href="mailto:${esc(e)}">${esc(e)}</a>`).join(' · ')}${s.note ? `<br>${esc(s.note)}` : ''}</p></div>`;

/** Payment instructions as the client sees them. */
export function paymentDetailsHTML(q, sum) {
  return `<div class="pay-box">
    <p class="eyebrow mb-0">${esc(PART_LABEL[sum.part])} requested</p>
    <p class="pay-amount">${money(sum.requested, q.currency)}</p>
    ${q.payment_link ? `<p><a class="btn small" href="${esc(q.payment_link)}" target="_blank" rel="noopener noreferrer">Open payment link</a></p>` : ''}
    ${q.bank_details ? `<p class="small mb-0"><strong>Bank / UPI details</strong></p><pre class="bank">${esc(q.bank_details)}</pre>` : ''}
    ${q.payment_note ? `<p class="small">${esc(q.payment_note)}</p>` : ''}
    <p class="small muted mb-0">Please write <strong>${esc(q.number)}</strong> as the payment reference. After paying, upload the receipt below.</p>
  </div>`;
}
