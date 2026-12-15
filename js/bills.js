// FILE #534 · GST & Invoice: draws a manual bill (GST tax invoice or non-GST bill) for print · see docs/FILE-MAP.md
/* ==========================================================================
   One renderer for bills made in GST & Invoice, used by the admin screen and
   the customer's account. Totals come from the server (functions/v1/bills);
   the layout is the shared bill in js/hsn.js.
   ========================================================================== */
import { esc, url } from './components.js';
import { billDocHTML } from './hsn.js';

export const KIND_LABEL = { gst: 'Taxable bill (GST)', non_gst: 'Non-taxable bill' };
export const STATUS_LABEL = { draft: 'Draft', issued: 'Issued', cancelled: 'Cancelled' };

/** HTML for a bill. site and sup are the website settings and support contacts (fallbacks for the letterhead). */
export function billHTML(b, { site = {}, sup = null } = {}) {
  const s = b.supplier || {};
  const gst = b.kind === 'gst';
  const title = s.title || (gst ? 'Tax Invoice' : 'Bill');
  const meta = [];
  if (b.due_date) meta.push(`Due: ${new Date(b.due_date).toLocaleDateString('en-GB')}`);
  if (b.status === 'cancelled') meta.push('CANCELLED');
  const notes = [s.declaration, b.notes, b.status === 'cancelled' && b.cancel_reason ? `Cancelled: ${b.cancel_reason}` : ''].filter(Boolean).join('\n\n');
  const doc = billDocHTML({
    seller: s, site, sup, logo: url('assets/logo/crdc-seal-midnight.svg'), title, number: b.number || '', date: b.bill_date, meta,
    billTo: b.customer || {}, shipTo: b.ship_to || null, placeOfSupply: b.place_of_supply || '', mode: gst ? b.price_mode : 'none', homeState: s.state || '',
    items: (b.items || []).map((i) => ({ ...i })), discount_paise: b.discount_paise || 0, total: b.total_paise, notes,
  });
  const stamp = b.status === 'draft' ? '<div class="bill-stamp" aria-hidden="true">Draft · not issued</div>' : b.status === 'cancelled' ? '<div class="bill-stamp cancel" aria-hidden="true">Cancelled</div>' : '';
  return `<div class="bill-sheet ${esc(b.status)}">${stamp}${doc}</div>`;
}
