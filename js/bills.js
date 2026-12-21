// FILE #534 · GST & Invoice: draws a bill made in GST & Invoice (with its bill design) for screen and print · see docs/FILE-MAP.md
/* ==========================================================================
   One renderer for bills made in GST & Invoice, used by the admin screen and
   the customer's account. Totals come from the server (functions/v1/bills).
   The page follows the bill's design (js/billlayout.js); issued bills keep
   the design, tax details and document references they were issued with.
   ========================================================================== */
import { esc, url } from './components.js';
import { billDocHTML } from './hsn.js';
import { layoutBillHTML } from './billlayout.js';

export const KIND_LABEL = { gst: 'Tax invoice', non_gst: 'Bill of supply / bill' };
export const STATUS_LABEL = { draft: 'Draft', issued: 'Issued', cancelled: 'Cancelled' };

/** The bill's data in the shape the layout renderer takes. treatments: [{key, label, note}] for drafts. */
export function billData(b, { site = {}, sup = null, treatments = [] } = {}) {
  const s = b.supplier || {};
  const gst = b.kind === 'gst';
  const tmap = Object.fromEntries((treatments || []).map((t) => [t.key, t]));
  const items = (b.items || []).map((i) => ({ ...i, treatment_label: i.tax_ref?.label || tmap[i.treatment]?.label || '' }));
  // Wording each treatment needs on the bill, with the lines it applies to ("Exempt supply: line 2").
  const notes = {};
  items.forEach((i, n) => {
    const note = i.tax_ref?.note ?? tmap[i.treatment]?.note;
    if (note && i.treatment !== 'unregistered') (notes[note] ||= []).push(n + 1);
  });
  const decl = [s.declaration, ...Object.entries(notes).map(([t, ls]) => `${t}: line${ls.length > 1 ? 's' : ''} ${ls.join(', ')}.`),
    b.status === 'cancelled' && b.cancel_reason ? `Cancelled: ${b.cancel_reason}` : '', 'This is a computer-generated document.'].filter(Boolean).join('\n');
  const meta = [];
  if (b.status === 'cancelled') meta.push('CANCELLED');
  const paid = b.payment_status === 'paid' ? `Paid in full${b.paid_at ? ` on ${new Date(b.paid_at).toLocaleDateString('en-GB')}` : ''}. Thank you.` : '';
  return {
    seller: s, site, sup, logo: url('assets/logo/crdc-seal-midnight.svg'), title: s.title || (gst ? 'Tax Invoice' : 'Bill'), number: b.number || '', date: b.bill_date, due: b.due_date || '', meta,
    billTo: b.customer || {}, shipTo: b.ship_to || null, placeOfSupply: b.place_of_supply || '', mode: gst ? b.price_mode : 'none', homeState: s.state || '',
    items, discount_paise: b.discount_paise || 0, total: b.total_paise, calc: b.tax_meta?.calc || 'line', notes: b.notes || '', terms: s.terms || '', declaration: decl,
    documents: b.documents || [], pay: b.pay ? { url: b.pay.url, amount: b.pay.amount_paise } : null, paid, paidNote: paid,
    stamp: b.status === 'draft' ? 'Draft · not issued' : b.status === 'cancelled' ? 'Cancelled' : '', registered: s.registered,
  };
}

/** HTML for a bill. site and sup are the website settings and support contacts (fallbacks for the letterhead). */
export function billHTML(b, opts = {}) {
  const d = billData(b, opts);
  if (b.template?.layout) return `<div class="bill-sheet ${esc(b.status)}">${layoutBillHTML(d, b.template.layout)}</div>`;
  // Older bills without a design: the standard layout.
  const doc = billDocHTML({ seller: d.seller, site: d.site, sup: d.sup, logo: d.logo, title: d.title, number: d.number, date: d.date, meta: d.meta, billTo: d.billTo, shipTo: d.shipTo,
    placeOfSupply: d.placeOfSupply, mode: d.mode, homeState: d.homeState, items: d.items, discount_paise: d.discount_paise, total: d.total, notes: [d.declaration, d.notes].filter(Boolean).join('\n\n') });
  const stamp = d.stamp ? `<div class="bill-stamp${b.status === 'cancelled' ? ' cancel' : ''}" aria-hidden="true">${esc(d.stamp)}</div>` : '';
  return `<div class="bill-sheet ${esc(b.status)}">${stamp}${doc}</div>`;
}
