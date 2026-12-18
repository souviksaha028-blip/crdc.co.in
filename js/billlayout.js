// FILE #537 · A bill drawn with a bill design: positioned elements on an A4 page, QR code for payment · see docs/FILE-MAP.md
/* ==========================================================================
   CRDC — bill layout renderer
   - layoutBillHTML(data, layout): the bill as an A4 page (210 × 297 mm) with
     each element where the bill designer placed it (millimetres).
   - The same section builders are used by the designer's preview, the admin
     bill view, the customer's bill page and print / PDF (browser print).
   - fitBillLayout(root): when the line items (or another box) need more room
     than their box, everything below moves down and the page grows, so
     nothing overlaps. Long bills continue on a second printed page.
   - Totals come from the server; the arithmetic shown is the shared one in
     js/hsn.js gstBreakup (line or total-level GST, per treatment and rate).
   ========================================================================== */
import { esc } from './components.js';
import { gstBreakup, amountInWords, partyHTML, stateLabel, UPI_RE } from './hsn.js';

const amt = (p) => (Number(p || 0) / 100).toLocaleString('en-IN', { minimumFractionDigits: 2, maximumFractionDigits: 2 });
const rs = (p) => `₹ ${amt(p)}`;
const pct = (r) => `${Number(r)}%`;
const nl = (s) => esc(s || '').replace(/\n/g, '<br>');
const dmy = (d) => { const x = d ? new Date(d) : new Date(); return isNaN(x) ? '' : x.toLocaleDateString('en-GB'); };
/* Styles for the A4 layout, loaded once by whichever page draws a bill. */
let cssReady = null;
/** Loads css/billlayout.css once; resolves when its rules apply (measure the page only after that). */
export function billCss() {
  if (cssReady) return cssReady;
  if (typeof document === 'undefined') return (cssReady = Promise.resolve());
  const href = new URL('../css/billlayout.css', import.meta.url).href;
  const have = [...document.querySelectorAll('link[rel=stylesheet]')].find((l) => l.href === href);
  if (have && have.sheet) return (cssReady = Promise.resolve());
  const l = have || Object.assign(document.createElement('link'), { rel: 'stylesheet', href });
  cssReady = new Promise((ok) => { l.addEventListener('load', ok, { once: true }); l.addEventListener('error', ok, { once: true }); });
  if (!have) document.head.append(l);
  return cssReady;
}

export const FONTS = { default: 'inherit', serif: 'Georgia, "Times New Roman", serif', sans: 'system-ui, "Segoe UI", Arial, sans-serif', mono: 'ui-monospace, Menlo, Consolas, monospace' };

/** Sample data for the designer's preview: clearly marked, never saved. */
export const SAMPLE = {
  seller: { legal_name: 'CRDC (sample)', tagline: 'Creative Research • Conservation • Innovation', address: 'Studio address, City 700001', phone: '+91 00000 00000', email: 'office@example.com', gstin: '19AAAAA0000A1Z5', state: 'West Bengal', account_name: 'CRDC', bank_name: 'Bank', account_no: '000000000000', ifsc: 'BANK0000000', upi: 'crdc@bank', signatory: 'Authorised signatory' },
  title: 'Tax Invoice', number: 'TI/26-27/00000', date: new Date().toISOString().slice(0, 10), due: '', billTo: { name: 'Sample client', address: 'Client address', state: 'West Bengal', email: 'client@example.com' },
  placeOfSupply: 'West Bengal', mode: 'exclusive', homeState: 'West Bengal',
  items: [{ label: 'Painting conservation — survey and report', hsn: '998346', qty: 1, rate_paise: 1500000, amount_paise: 1500000, gst_rate: 18, treatment: 'taxable' },
    { label: 'Exhibition catalogue (printed book)', hsn: '4901', qty: 2, rate_paise: 50000, amount_paise: 100000, gst_rate: null, treatment: 'exempt', treatment_label: 'Exempt' }],
  total: 1870000, notes: 'Thank you for supporting original art.', terms: 'Payment due within 15 days.', declaration: 'Exempt supply: line 2.',
  documents: [{ label: 'Purchase order', value: 'PO-4500012' }, { label: 'PAN card', value: '••••••234F' }], pay: { url: 'https://example.com/pay', amount: 1870000 },
};

/** HTML for each kind of element. d: the bill data; b: gstBreakup of its lines. */
function sections(d, b) {
  const s = d.seller || {};
  const name = s.legal_name || d.site?.name || 'CRDC';
  const gst = d.mode !== 'none' && b.lines.some((l) => l.rate);
  const phone = s.phone || d.sup?.phone || ''; const emails = s.email ? [s.email] : (d.sup?.emails || []);
  const grand = d.total ?? b.total; const round = grand - b.total;
  const codes = gst || d.items.some((i) => i.hsn);
  const disc = b.lines.some((l) => Number(l.discount_percent) > 0);
  const tl = (l) => l.treatment_label || (l.tax_ref && l.tax_ref.label) || '';
  const out = {};
  out.logo = s.logo || d.logo ? `<img class="bl-logo" src="${esc(s.logo || d.logo)}" alt="">` : '';
  out.title = `<h1 class="bl-title">${esc(d.title || 'Invoice')}</h1>`;
  out.seller = `<p class="bl-name">${esc(name)}</p>${s.tagline ? `<p class="bl-tag">${esc(s.tagline)}</p>` : ''}${s.subline ? `<p class="bl-tag">${esc(s.subline)}</p>` : ''}
    <p>${[s.address ? nl(s.address) : '', [phone, ...emails].filter(Boolean).map(esc).join(' · '),
      [s.gstin ? `GSTIN: ${esc(s.gstin)}` : '', s.pan ? `PAN: ${esc(s.pan)}` : '', s.udyam ? `Udyam: ${esc(s.udyam)}` : ''].filter(Boolean).join(' &ensp;')].filter(Boolean).join('<br>')}</p>`;
  out.number_date = `${d.number ? `<p>No. <strong>${esc(d.number)}</strong></p>` : '<p class="bl-muted">Number given when issued</p>'}<p>Date: ${esc(dmy(d.date))}</p>${d.due ? `<p>Due: ${esc(dmy(d.due))}</p>` : ''}${(d.meta || []).map((m) => `<p>${esc(m)}</p>`).join('')}`;
  const ship = d.shipTo && (d.shipTo.address || d.shipTo.name);
  out.customer = `<div class="bl-cols"><div><p class="bl-label">Bill to</p>${partyHTML(d.billTo || {})}</div>
    <div><p class="bl-label">Ship to</p>${ship ? partyHTML({ name: d.shipTo.name || d.billTo?.name, address: d.shipTo.address, state: d.shipTo.state }) : '<p class="bl-muted">Same as billing address</p>'}</div></div>`;
  out.supply = `<p class="bl-label">Place of supply</p><p>${d.placeOfSupply ? esc(stateLabel(d.placeOfSupply)) : '—'}${gst ? `<br>${b.inter ? 'Tax: IGST' : 'Tax: CGST + SGST'}<br>Reverse charge: No` : ''}</p>`;
  const th = `<tr><th class="c">#</th><th>Particulars</th>${codes ? '<th>HSN/SAC</th>' : ''}<th class="r">Qty</th><th class="r">Rate</th>${disc ? '<th class="r">Disc.</th>' : ''}${gst ? '<th class="r">Taxable</th><th class="r">GST</th><th class="r">GST amt</th>' : ''}<th class="r">Amount</th></tr>`;
  out.items = `<table class="bl-items"><thead>${th}</thead><tbody>${b.lines.map((l, n) => {
    const qty = Number(l.qty) > 0 ? Number(l.qty) : 1; const dp = Number(l.discount_percent) || 0;
    const rate = d.mode === 'inclusive' ? Math.round(l.taxable / qty / (dp < 100 ? 1 - dp / 100 : 1)) : (l.rate_paise ?? Math.round(l.gross / qty));
    const label = tl(l);
    return `<tr><td class="c">${n + 1}</td><td><span class="bl-item">${esc(l.label || l.title || '')}</span>${l.details ? `<span class="bl-det">${nl(l.details)}</span>` : ''}${!l.rate && label && label !== 'Supplier not registered' ? `<span class="bl-det">GST: ${esc(label)}</span>` : ''}</td>
      ${codes ? `<td>${esc(l.hsn || '—')}</td>` : ''}<td class="r">${esc(String(+qty.toFixed(3)))}${l.unit ? ` ${esc(l.unit)}` : ''}</td><td class="r">${amt(rate)}</td>${disc ? `<td class="r">${dp ? pct(dp) : '—'}</td>` : ''}
      ${gst ? `<td class="r">${amt(l.taxable)}</td><td class="r">${l.rate ? pct(l.rate) : esc(label ? label.split(' ')[0] : '—')}</td><td class="r">${amt(l.tax)}</td>` : ''}<td class="r">${amt(gst ? l.taxable + l.tax : l.gross)}</td></tr>`;
  }).join('')}</tbody></table>`;
  const T = [];
  if (b.disc) T.push(['Sub-total', rs(b.sub)], ['Discount', '− ' + rs(b.disc)]);
  if (gst) {
    T.push([d.mode === 'inclusive' ? 'Taxable value (prices include GST)' : 'Taxable value', rs(b.taxable)]);
    if (b.inter) T.push(['IGST', rs(b.igst)]); else T.push(['CGST', rs(b.cgst)], ['SGST', rs(b.sgst)]);
  } else if (!b.disc) T.push(['Sub-total', rs(b.total)]);
  if (round) T.push(['Round off', (round < 0 ? '− ' : '') + rs(Math.abs(round))]);
  out.totals = `<table class="bl-totals"><tbody>${T.map(([l, v]) => `<tr><td>${esc(l)}</td><td class="r">${v}</td></tr>`).join('')}<tr class="grand"><td>Total</td><td class="r">${rs(grand)}</td></tr></tbody></table>${d.paidNote ? `<p class="bl-paid">${esc(d.paidNote)}</p>` : ''}`;
  out.words = `<p class="bl-label">Amount in words</p><p>${esc(amountInWords(grand))}</p>`;
  if (gst) {
    const g = {};
    for (const l of b.lines) if (l.rate) { const k = `${l.hsn || '—'}|${l.rate}`; (g[k] ||= { hsn: l.hsn || '—', rate: l.rate, taxable: 0, cgst: 0, sgst: 0, igst: 0, tax: 0 }); for (const f of ['taxable', 'cgst', 'sgst', 'igst', 'tax']) g[k][f] += l[f]; }
    const half = (r) => pct(r / 2);
    out.hsn_summary = `<table class="bl-hsn"><thead><tr><th>HSN/SAC</th><th class="r">Taxable value</th>${b.inter ? '<th class="r">IGST %</th><th class="r">IGST</th>' : '<th class="r">CGST %</th><th class="r">CGST</th><th class="r">SGST %</th><th class="r">SGST</th>'}<th class="r">Total tax</th></tr></thead>
      <tbody>${Object.values(g).map((x) => `<tr><td>${esc(x.hsn)}</td><td class="r">${rs(x.taxable)}</td>${b.inter ? `<td class="r">${pct(x.rate)}</td><td class="r">${rs(x.igst)}</td>` : `<td class="r">${half(x.rate)}</td><td class="r">${rs(x.cgst)}</td><td class="r">${half(x.rate)}</td><td class="r">${rs(x.sgst)}</td>`}<td class="r">${rs(x.tax)}</td></tr>`).join('')}</tbody></table>`;
  } else out.hsn_summary = `<p class="bl-muted">${d.registered === false ? 'No GST is charged: CRDC is not registered under GST.' : 'No GST is charged on this bill.'}</p>`;
  const bank = [s.account_name && `Account name: ${esc(s.account_name)}`, s.bank_name && `Bank: ${esc(s.bank_name)}`, s.account_no && `A/c no.: ${esc(s.account_no)}`,
    s.ifsc && `IFSC: ${esc(s.ifsc)}`, s.branch && `Branch: ${esc(s.branch)}`, s.upi && `UPI: ${esc(s.upi)}`].filter(Boolean).join('<br>');
  out.payment = d.paid ? `<p class="bl-label">Payment</p><p>${esc(d.paid)}</p>` : bank || d.pay?.url ? `<p class="bl-label">Pay to</p><p>${bank || '—'}</p>${d.pay?.url ? `<p class="bl-small">Pay online: <a href="${esc(d.pay.url)}">secure payment link</a></p>` : ''}` : '';
  // The QR code: the bill's own secure payment link when there is one; otherwise a UPI request for the exact amount to CRDC's UPI ID.
  // Neither carries anything secret or about the customer.
  const due = d.pay?.amount ?? (d.paid ? 0 : grand);
  const upi = !d.paid && s.upi && UPI_RE.test(s.upi) && due > 0
    ? `upi://pay?pa=${encodeURIComponent(s.upi)}&pn=${encodeURIComponent(name.slice(0, 50))}&am=${(due / 100).toFixed(2)}&cu=INR${d.number ? `&tn=${encodeURIComponent(d.number)}` : ''}` : '';
  const qrText = d.paid ? '' : d.pay?.url || upi;
  out.qr = qrText ? `<div class="bl-qr"><div class="bl-qr-img" data-upi-qr="${esc(qrText)}" role="img" aria-label="QR code to pay ${esc(rs(due))}"></div>
    <span>${d.pay?.url ? `Scan to pay ${esc(rs(due))} securely online` : `Scan with any UPI app to pay ${esc(rs(due))}`}</span>${!d.pay?.url ? '<span class="bl-muted">UPI payments are confirmed by CRDC on receipt.</span>' : ''}</div>` : '';
  out.documents = (d.documents || []).length ? `<p>${d.documents.map((x) => `<span class="nw">${esc(x.label)}: ${esc(x.value)}</span>`).join(' &ensp; ')}</p>` : '';
  out.notes = d.notes ? `<p class="bl-label">Notes</p><p>${nl(d.notes)}</p>` : '';
  out.terms = d.terms ? `<p class="bl-label">Terms</p><p>${nl(d.terms)}</p>` : '';
  out.declaration = `<p>${nl(d.declaration || 'This is a computer-generated document.')}</p>`;
  out.signature = `<p>For ${esc(name)}</p>${s.signature ? `<img src="${esc(s.signature)}" alt="Signature" class="bl-sig">` : '<div class="bl-sig-space"></div>'}<p class="bl-sig-line"><strong>${esc(s.signatory || 'Authorised signatory')}</strong>${s.signatory_title ? `<br>${esc(s.signatory_title)}` : ''}</p>`;
  return out;
}

const elStyle = (e) => `left:${e.x}mm;top:${e.y}mm;width:${e.w}mm;min-height:${e.h}mm;font-size:${e.size}pt;text-align:${e.align};font-weight:${e.bold ? 700 : 400};font-family:${FONTS[e.font] || 'inherit'}`;

/**
 * The bill on an A4 page. d: { seller, site, sup, logo, title, number, date, due, meta, billTo, shipTo, placeOfSupply, mode,
 * homeState, items, discount_paise, total, calc, notes, terms, declaration, documents, pay, paid, paidNote, stamp, registered }.
 * opts.editing: every element gets its key and a handle class (the designer adds the handles).
 */
export function layoutBillHTML(d, layout, opts = {}) {
  billCss();
  const items = (d.items || []).map((i) => ({ ...i }));
  const b = gstBreakup({ items, discount_paise: d.discount_paise || 0, mode: d.mode || 'none', supplyState: d.placeOfSupply || '', homeState: d.homeState || d.seller?.state || '', calc: d.calc || 'line' });
  const sec = sections({ ...d, items }, b);
  const els = (layout?.elements || []).filter((e) => !e.hidden || opts.editing);
  const body = els.map((e, n) => {
    const html = e.key === 'text' ? `<p>${nl(e.text)}</p>` : sec[e.key] ?? '';
    if (!html && !opts.editing) return '';
    return `<div class="bl-el bl-${esc(e.key)}${e.hidden ? ' bl-hidden' : ''}" data-el="${n}" data-key="${esc(e.key)}" style="${elStyle(e)}">${html || `<p class="bl-muted">${esc(opts.labels?.[e.key] || e.key)} (nothing to show on this bill)</p>`}</div>`;
  }).join('');
  return `<div class="bl-sheet"><article class="bl-page${opts.editing ? ' editing' : ''}">${d.stamp ? `<div class="bill-stamp${d.stamp === 'Cancelled' ? ' cancel' : ''}" aria-hidden="true">${esc(d.stamp)}</div>` : ''}${body}</article></div>`;
}

/** Make room: an element whose content is taller than its box pushes the elements below it down. */
export function fitBillLayout(root = document) {
  // Measure only once the layout styles apply; the call returns a promise for callers that wait.
  return billCss().then(() => fitNow(root));
}
function fitNow(root) {
  for (const page of root.querySelectorAll('.bl-page')) {
    const els = [...page.querySelectorAll('.bl-el')].map((el) => ({ el, top: el.offsetTop, h: el.offsetHeight, box: parseFloat(getComputedStyle(el).minHeight) || 0 }));
    els.sort((a, b) => a.top - b.top);
    for (const a of els) {
      const extra = a.el.scrollHeight - a.box;
      if (extra <= 1) continue;
      const bottom = a.top + a.box;
      for (const o of els) if (o !== a && o.top >= bottom - 1) { o.top += extra; o.el.style.top = `${o.top}px`; }
    }
    const end = Math.max(...els.map((o) => o.el.offsetTop + o.el.offsetHeight), 0);
    page.style.minHeight = `${Math.max(end + 12, page.offsetWidth * 297 / 210)}px`;
  }
}
