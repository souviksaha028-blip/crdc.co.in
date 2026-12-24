// FILE #518 · HSN/SAC codes, GST and printed bill · see docs/FILE-MAP.md
/* ==========================================================================
   CRDC — HSN / SAC codes, GST and the printed bill
   - A list of the codes CRDC is likely to bill under (art, materials,
     conservation, research and consultancy), with suggested GST rates.
   - A search dropdown (with a ▾ button) for any input with data-hsn.
   - The GST arithmetic shared by the admin quotation builder and the bills
     (the database repeats the same arithmetic for quotation totals).
   - The bill layout: letterhead, bill-to / ship-to / place of supply, items
     with HSN / SAC, amount in words, HSN summary, pay-to with a UPI QR code
     and the signature.
   Suggested rates are a starting point only (GST rates changed on
   22 September 2025): confirm each code and rate with your accountant.
   Any 4–8 digit code can be typed in, not only the ones listed.
   ========================================================================== */
import { esc } from './components.js';

/** [code, description, suggested GST % or null when it must be chosen, note] */
export const HSN = [
  // Works of art
  ['9701', 'Paintings, drawings and pastels executed entirely by hand; collages, mosaics', 5, '12% → 5% from 22 Sep 2025'],
  ['9702', 'Original engravings, prints and lithographs', 5, '12% → 5% from 22 Sep 2025'],
  ['9703', 'Original sculptures and statuary, in metal, stone or any material', 5, '12% → 5% from 22 Sep 2025'],
  ['9705', 'Collections and collectors’ pieces (archaeological, historical, ethnographic)', 5, ''],
  ['9706', 'Antiques of an age exceeding one hundred years', 5, 'Check'],
  ['6802', 'Handcrafted carved stone articles (statues, figures)', 5, 'Handicraft rate; worked slabs and tiles are 18%'],
  ['4420', 'Handcrafted wooden statuettes and ornaments', 5, 'Handicraft rate; check the sub-heading'],
  ['7113', 'Jewellery of precious metal', 3, ''],
  ['4911', 'Printed pictures, posters and photographs (reproductions)', 18, 'Reproductions, not original prints; check'],
  ['4901', 'Printed books, brochures and catalogues', 0, ''],
  ['4820', 'Exercise books, notebooks and drawing books', 0, 'Nil from 22 Sep 2025'],
  ['4414', 'Wooden frames for paintings, photographs and mirrors', null, ''],
  // Materials, colours and chemicals
  ['9609', 'Pencils, crayons, pastels, drawing charcoals and chalks', 0, '12% → nil from 22 Sep 2025'],
  ['9608', 'Pens, markers and felt-tipped pens', null, ''],
  ['9603', 'Brushes (including artists’ paint brushes)', 18, ''],
  ['3213', 'Artists’, students’ and signboard painters’ colours', 18, ''],
  ['3212', 'Pigments dispersed in non-aqueous media; dyes put up for retail sale', null, ''],
  ['3206', 'Other colouring matter; inorganic pigments and preparations', null, ''],
  ['3204', 'Synthetic organic colouring matter and preparations', null, ''],
  ['3203', 'Colouring matter of vegetable or animal origin (natural dyes, indigo)', null, ''],
  ['2530', 'Earth colours and other mineral substances', null, ''],
  ['3208', 'Paints and varnishes, solvent based (oil, resin, enamels, lacquers)', 18, ''],
  ['3209', 'Paints and varnishes, water based (acrylic emulsions)', 18, ''],
  ['3214', 'Putty, fillers, mastics, resin cements and gesso', 18, ''],
  ['3407', 'Modelling pastes and dental wax', null, ''],
  ['3506', 'Prepared glues and adhesives', 18, ''],
  ['3907', 'Epoxy, polyester and other resins in primary forms', 18, ''],
  ['3806', 'Rosin and resin acids', 18, 'Check the sub-heading'],
  ['1301', 'Lac, shellac, natural gums and resins (copal, button lac)', 5, 'Check the sub-heading'],
  ['1521', 'Beeswax and other insect waxes', 18, 'Check'],
  ['2902', 'Xylene, toluene and other cyclic hydrocarbons (solvents)', 18, ''],
  ['2915', 'Acetic acid and similar organic acids', 18, ''],
  ['2808', 'Nitric acid', 5, ''],
  ['2807', 'Sulphuric acid', 5, ''],
  ['3402', 'Surface-active agents and cleaning preparations', 18, ''],
  ['2515', 'Marble and travertine, crude or roughly trimmed (blocks)', 5, 'Blocks 12% → 5%; slabs stay 18%'],
  ['2515', 'Marble and travertine, merely cut (slabs)', 18, 'Slabs 18%; blocks 5%'],
  ['2516', 'Granite blocks', 5, ''],
  ['6802', 'Worked marble and stone slabs, tiles and polished articles', 18, 'Handcrafted carved figures are 5%'],
  ['7108', 'Gold, including gold leaf for gilding', 3, 'Check the sub-heading'],
  ['7106', 'Silver, including silver leaf', 3, 'Check the sub-heading'],
  ['5901', 'Prepared painting canvas; tracing cloth', null, ''],
  ['4802', 'Uncoated drawing and art paper', null, ''],
  ['6805', 'Sandpaper and abrasive cloth', 18, ''],
  ['6804', 'Cutting and grinding discs', 18, ''],
  ['8205', 'Hand tools (chisels, scrapers, spatulas)', 18, ''],
  ['8467', 'Power hand tools (grinders, drills)', 18, ''],
  ['3919', 'Self-adhesive tapes', 18, ''],
  // Services (SAC)
  ['998729', 'Restoration and repair of artworks and other goods', 18, ''],
  ['999641', 'Conservation and management of collections; preservation of historical sites', 18, 'Museum admission is exempt'],
  ['998324', 'Historical restoration architectural services', 18, ''],
  ['998453', 'Operation and preservation of historical archives (including digitisation)', 18, 'Check'],
  ['998111', 'Research and development in natural sciences (materials, pigments, chemistry)', 18, 'Some government-funded research is exempt; check'],
  ['998122', 'Research and development in humanities (art history, heritage)', 18, ''],
  ['998130', 'Interdisciplinary research services', 18, ''],
  ['998346', 'Technical testing and analysis (pigment, material and condition analysis)', 18, ''],
  ['998311', 'Management consulting and management services', 18, ''],
  ['998399', 'Other professional and technical services (art consultancy, condition reports, authentication)', 18, ''],
  ['998391', 'Specialty design services (interior, display and exhibition design)', 18, ''],
  ['998392', 'Design originals', 18, ''],
  ['998381', 'Photography and videography services', 18, ''],
  ['999632', 'Services of authors, sculptors and other artists (not performing artists)', 18, ''],
  ['999293', 'Commercial training and coaching (workshops, courses)', 18, 'Recognised educational institutions may be exempt'],
  ['999294', 'Other education and training services', null, ''],
  ['998596', 'Events, exhibitions, conventions and trade shows organisation', 18, ''],
  ['998361', 'Advertising and promotion services', 18, ''],
  ['998739', 'Installation services of other goods', 18, ''],
  ['997212', 'Renting of studio or commercial space', 18, ''],
  ['998540', 'Packaging services', 18, ''],
  ['998599', 'Other support services (packing, handling)', 18, ''],
  ['996812', 'Courier services', 18, ''],
  ['996511', 'Goods transport by road (goods transport agency)', 5, '5% without input credit; billed with the artwork it takes that rate'],
];
export const GST_RATES = [0, 0.25, 3, 5, 18, 40];
export const UNITS = ['pcs', 'nos', 'set', 'sq ft', 'sq m', 'kg', 'litre', 'metre', 'hrs', 'day', 'job', 'lot', 'trip'];

/** GST state codes (first two digits of a GSTIN). */
export const STATES = [
  ['01', 'Jammu and Kashmir'], ['02', 'Himachal Pradesh'], ['03', 'Punjab'], ['04', 'Chandigarh'], ['05', 'Uttarakhand'], ['06', 'Haryana'],
  ['07', 'Delhi'], ['08', 'Rajasthan'], ['09', 'Uttar Pradesh'], ['10', 'Bihar'], ['11', 'Sikkim'], ['12', 'Arunachal Pradesh'], ['13', 'Nagaland'],
  ['14', 'Manipur'], ['15', 'Mizoram'], ['16', 'Tripura'], ['17', 'Meghalaya'], ['18', 'Assam'], ['19', 'West Bengal'], ['20', 'Jharkhand'],
  ['21', 'Odisha'], ['22', 'Chhattisgarh'], ['23', 'Madhya Pradesh'], ['24', 'Gujarat'], ['26', 'Dadra and Nagar Haveli and Daman and Diu'],
  ['27', 'Maharashtra'], ['29', 'Karnataka'], ['30', 'Goa'], ['31', 'Lakshadweep'], ['32', 'Kerala'], ['33', 'Tamil Nadu'], ['34', 'Puducherry'],
  ['35', 'Andaman and Nicobar Islands'], ['36', 'Telangana'], ['37', 'Andhra Pradesh'], ['38', 'Ladakh'], ['97', 'Other Territory'], ['96', 'Outside India (export)'],
];
export const stateCode = (name) => STATES.find(([, n]) => n.toLowerCase() === String(name || '').trim().toLowerCase())?.[0] || '';
export const stateLabel = (name) => (name ? `${name}${stateCode(name) ? ` (${stateCode(name)})` : ''}` : '');
export const hsnInfo = (code) => HSN.find(([c]) => c === String(code || '').trim());
export const isService = (code) => /^99/.test(String(code || ''));

/* ------------------------------------------------------------ arithmetic -- */
const rdiv = (a, b) => { const A = BigInt(a), B = BigInt(b); return Number((2n * A + B) / (2n * B)); }; // round half up, a,b >= 0
const bp = (rate) => Math.round(Number(rate || 0) * 100); // basis points

/**
 * GST breakup. mode: 'none' | 'exclusive' (GST added on top) | 'inclusive' (prices include GST).
 * The discount is shared across lines in proportion to their amounts, before tax.
 * Returns { lines:[{...item, net, taxable, tax, cgst, sgst, igst}], taxable, cgst, sgst, igst, tax, total, inter }
 */
export function gstBreakup({ items = [], discount_paise = 0, mode = 'none', supplyState = '', homeState = '', calc = 'line' }) {
  const sub = items.reduce((s, i) => s + (Number(i.amount_paise ?? i.price_paise) || 0), 0);
  const disc = Math.min(Number(discount_paise) || 0, sub);
  const inter = !!(supplyState && homeState && supplyState.trim().toLowerCase() !== homeState.trim().toLowerCase());
  const out = { lines: [], sub, disc, taxable: 0, cgst: 0, sgst: 0, igst: 0, tax: 0, total: 0, inter };
  const taxOn = (net, r) => {
    if (!r) return [net, 0];
    if (mode === 'inclusive') { const taxable = rdiv(net * 10000, 10000 + bp(r)); return [taxable, net - taxable]; }
    if (mode === 'exclusive') return [net, rdiv(net * bp(r), 10000)];
    return [net, 0];
  };
  for (const it of items) {
    const a = Number(it.amount_paise ?? it.price_paise) || 0;
    const net = sub > 0 ? a - rdiv(disc * a, sub) : a;
    const r = mode === 'none' || it.gst_rate === '' || it.gst_rate == null ? null : Number(it.gst_rate);
    const [taxable, tax] = taxOn(net, r);
    out.lines.push({ ...it, gross: a, rate: r, net, taxable, tax, cgst: inter ? 0 : Math.floor(tax / 2) });
  }
  // calc 'total': GST once per group of lines with the same treatment and rate, shared back over them (as api/lib/Tax.php).
  if (calc === 'total' && mode !== 'none') {
    const groups = {};
    out.lines.forEach((l, i) => { if (l.rate) (groups[`${l.treatment || ''}|${bp(l.rate)}`] ||= []).push(i); });
    const spread = (total, w) => {
      const sum = w.reduce((x, y) => x + y, 0); if (!sum) return w.map(() => 0);
      const q = w.map((x) => Number((BigInt(total) * BigInt(x)) / BigInt(sum))); const rem = w.map((x) => Number((BigInt(total) * BigInt(x)) % BigInt(sum)));
      let left = total - q.reduce((x, y) => x + y, 0);
      [...w.keys()].sort((x, y) => rem[y] - rem[x] || x - y).slice(0, left).forEach((i) => { q[i]++; left--; });
      return q;
    };
    for (const idx of Object.values(groups)) {
      const nets = idx.map((i) => out.lines[i].net);
      const [, tax] = taxOn(nets.reduce((x, y) => x + y, 0), out.lines[idx[0]].rate);
      const t = spread(tax, nets); const cg = spread(inter ? 0 : Math.floor(tax / 2), nets);
      idx.forEach((i, n) => { const l = out.lines[i]; l.tax = t[n]; l.taxable = mode === 'inclusive' ? l.net - t[n] : l.net; l.cgst = inter ? 0 : Math.min(cg[n], t[n]); });
    }
  }
  for (const l of out.lines) {
    l.sgst = inter ? 0 : l.tax - l.cgst; l.igst = inter ? l.tax : 0;
    out.taxable += l.taxable; out.tax += l.tax; out.cgst += l.cgst; out.sgst += l.sgst; out.igst += l.igst;
  }
  out.total = out.taxable + out.tax;
  return out;
}
/** Round a paise amount to the nearest rupee (as the database does for quotations). */
export const roundRupee = (p) => Math.round((Number(p) || 0) / 100) * 100;

/** Indian-style amount in words: "Rupees Fourteen Thousand Nine Hundred Eighty Six Only". */
export function amountInWords(paise) {
  const a = ['', 'One', 'Two', 'Three', 'Four', 'Five', 'Six', 'Seven', 'Eight', 'Nine', 'Ten', 'Eleven', 'Twelve', 'Thirteen', 'Fourteen', 'Fifteen', 'Sixteen', 'Seventeen', 'Eighteen', 'Nineteen'];
  const t = ['', '', 'Twenty', 'Thirty', 'Forty', 'Fifty', 'Sixty', 'Seventy', 'Eighty', 'Ninety'];
  const two = (x) => (x < 20 ? a[x] : t[Math.floor(x / 10)] + (x % 10 ? ' ' + a[x % 10] : ''));
  const three = (x) => (x >= 100 ? a[Math.floor(x / 100)] + ' Hundred' + (x % 100 ? ' ' : '') : '') + (x % 100 ? two(x % 100) : '');
  const words = (n) => {
    let s = ''; const cr = Math.floor(n / 1e7); n %= 1e7; const l = Math.floor(n / 1e5); n %= 1e5; const th = Math.floor(n / 1e3); n %= 1e3;
    if (cr) s += (cr > 999 ? words(cr) : three(cr)) + ' Crore '; if (l) s += two(l) + ' Lakh '; if (th) s += two(th) + ' Thousand '; if (n) s += three(n);
    return s.trim();
  };
  const v = Math.abs(Math.round(Number(paise) || 0)); const r = Math.floor(v / 100); const p = v % 100;
  return `Rupees ${words(r) || 'Zero'}${p ? ' and ' + words(p) + ' Paise' : ''} Only`;
}

/* ------------------------------------------------------- search dropdown -- */
// Any <input data-hsn> gets a dropdown of matching codes, opened by typing,
// focusing or the ▾ button. Choosing a code with a suggested rate also sets
// the GST select in the same row or form (.ql-gst, or the gst_rate field of
// an admin form), and fills an empty particulars box in the same row.
const ROWS = HSN.map(([code, desc, rate, note], i) => ({ i, code, desc, rate, note }));
const FILTERS = [['all', 'All'], ['goods', 'Goods'], ['services', 'Services'], ['0', '0%'], ['5', '5%'], ['18', '18%']];
let wired = false; let pop = null; let cur = null; let filt = 'all'; let hi = -1; let hits = [];
const closePop = () => { pop?.remove(); pop = null; cur = null; hi = -1; };
function search(input) {
  const q = input.value.trim().toLowerCase(); const words = q.split(/\s+/).filter(Boolean);
  const kind = input.dataset.hsn; // 'goods' | 'services' | ''
  const exact = /^\d{4,8}$/.test(q) && ROWS.some((r) => r.code === q);
  return ROWS.filter((r) => (kind === 'goods' ? !isService(r.code) : kind === 'services' ? isService(r.code) : true)
    && (filt === 'all' || (filt === 'goods' ? !isService(r.code) : filt === 'services' ? isService(r.code) : String(r.rate) === filt))
    && (!words.length || exact ? (!exact || r.code === q) : words.every((w) => r.code.startsWith(w) || r.desc.toLowerCase().includes(w) || r.note.toLowerCase().includes(w))));
}
function place() {
  if (!pop || !cur) return;
  const r = cur.getBoundingClientRect(); const w = Math.min(470, window.innerWidth - 16);
  const below = window.innerHeight - r.bottom - 12; const above = r.top - 12;
  const up = below < 220 && above > below; const maxH = Math.max(160, Math.min(360, up ? above : below));
  pop.style.width = w + 'px'; pop.style.maxHeight = maxH + 'px';
  pop.style.left = Math.max(8, Math.min(r.left, window.innerWidth - w - 8)) + 'px';
  pop.style.top = (up ? Math.max(8, r.top - Math.min(maxH, pop.scrollHeight) - 4) : r.bottom + 4) + 'px';
}
function paint() {
  if (!cur) return;
  hits = search(cur); hi = Math.min(hi, hits.length - 1);
  const q = cur.value.trim();
  pop.innerHTML = `<div class="hsn-chips">${FILTERS.map(([k, l]) => `<button type="button" data-hsn-f="${k}" aria-pressed="${k === filt}">${l}</button>`).join('')}</div>
    ${hits.length ? hits.map((r, n) => `<button type="button" role="option" class="hsn-o${n === hi ? ' hi' : ''}${r.code === q ? ' on' : ''}" data-hsn-pick="${r.i}">
      <span class="hsn-o-top"><strong>${r.code}</strong>${r.rate != null ? `<span class="slab s${String(r.rate).replace('.', '')}">${r.rate}%</span>` : '<span class="slab">choose %</span>'}</span>
      <span class="hsn-o-desc">${esc(r.desc)}</span>${r.note ? `<small>${esc(r.note)}</small>` : ''}</button>`).join('')
    : `<p class="hsn-empty">${/^\d{4,8}$/.test(q) ? 'Not in this list — the code you typed will be used. Check it on the GST portal.' : 'No match. Type a 4–8 digit code, or search by words: painting, sculpture, pigment, restoration, consulting…'}</p>`}
    <p class="hsn-foot">Suggested rates — confirm with your accountant.</p>`;
  place();
}
function openPop(input) {
  if (cur !== input) { closePop(); cur = input; pop = document.createElement('div'); pop.className = 'hsn-pop'; pop.setAttribute('role', 'listbox'); (input.closest('dialog') || document.body).appendChild(pop); }
  paint();
}
function pick(row) {
  const input = cur; if (!input) return;
  input.value = row.code;
  const scope = input.closest('tr, .qline, [data-scope], form, .hsn-scope');
  const sel = scope?.querySelector('select.ql-gst, [data-field="gst_rate"] select');
  if (sel && row.rate != null && !sel.disabled) sel.value = String(row.rate);
  const label = scope?.querySelector('.ql-label'); if (label && !label.value.trim()) { label.value = row.desc; label.dispatchEvent(new Event('input', { bubbles: true })); }
  input.dispatchEvent(new Event('input', { bubbles: true })); sel?.dispatchEvent(new Event('change', { bubbles: true }));
  input.classList.add('hsn-done'); setTimeout(() => input.classList.remove('hsn-done'), 900);
  closePop();
}
export function wireHsnPicker(root = document) {
  if (wired) return; wired = true;
  root.addEventListener('focusin', (e) => { if (e.target.matches?.('input[data-hsn]')) openPop(e.target); });
  root.addEventListener('input', (e) => { if (e.target.matches?.('input[data-hsn]')) { hi = -1; openPop(e.target); } });
  root.addEventListener('keydown', (e) => {
    if (!pop || e.target !== cur) return;
    if (e.key === 'Escape') { e.preventDefault(); closePop(); return; }
    if (e.key === 'ArrowDown' || e.key === 'ArrowUp') { e.preventDefault(); hi = Math.max(0, Math.min(hits.length - 1, hi + (e.key === 'ArrowDown' ? 1 : -1))); paint(); pop.querySelector('.hsn-o.hi')?.scrollIntoView({ block: 'nearest' }); return; }
    if (e.key === 'Enter' && hi >= 0 && hits[hi]) { e.preventDefault(); pick(hits[hi]); }
  });
  root.addEventListener('mousedown', (e) => { if (e.target.closest('.hsn-pop')) e.preventDefault(); }, true);
  root.addEventListener('click', (e) => {
    const b = e.target.closest('[data-hsn-pick]'); if (b) { pick(ROWS[+b.dataset.hsnPick]); return; }
    const f = e.target.closest('[data-hsn-f]'); if (f) { filt = f.dataset.hsnF; hi = -1; paint(); return; }
    const o = e.target.closest('[data-hsn-open]');
    if (o) { const input = o.parentElement.querySelector('input[data-hsn]'); if (pop && cur === input) closePop(); else { input.focus(); openPop(input); } return; }
    if (!e.target.closest('.hsn-pick, .hsn-pop')) closePop();
  });
  window.addEventListener('resize', place);
  document.addEventListener('scroll', (e) => { if (pop && !pop.contains(e.target)) place(); }, true);
}

/** Markup for a code input with dropdown. */
export const hsnInput = (value = '', { cls = '', kind = '', id = '', placeholder = 'HSN / SAC' } = {}) =>
  `<span class="hsn-pick"><input ${id ? `id="${id}"` : ''} class="${cls}" data-hsn="${kind}" value="${esc(value || '')}" placeholder="${esc(placeholder)}" autocomplete="off" inputmode="search" maxlength="60" aria-label="HSN / SAC code"><button type="button" class="hsn-btn" data-hsn-open aria-label="Show HSN / SAC codes" tabindex="-1">▾</button></span>`;

/** Rate select. */
export const gstSelect = (value, { cls = 'ql-gst', id = '', none = 'No GST' } = {}) =>
  `<select ${id ? `id="${id}"` : ''} class="${cls}" aria-label="GST rate"><option value="">${esc(none)}</option>${GST_RATES.map((r) => `<option value="${r}" ${value !== '' && value != null && Number(value) === r ? 'selected' : ''}>${r}%</option>`).join('')}</select>`;

/** A typed code: digits only, 4–8 long. Returns '' for empty, throws for invalid. */
export function cleanCode(v, label = 'HSN / SAC code') {
  const s = String(v || '').replace(/\s+/g, '');
  if (!s) return '';
  if (!/^\d{4,8}$/.test(s)) throw new Error(`${label} must be 4 to 8 digits (got “${v}”)`);
  return s;
}
export const GSTIN_RE = /^[0-9]{2}[A-Z]{5}[0-9]{4}[A-Z][1-9A-Z]Z[0-9A-Z]$/;
export const PAN_RE = /^[A-Z]{5}[0-9]{4}[A-Z]$/;
export const UPI_RE = /^[a-zA-Z0-9.\-_]{2,256}@[a-zA-Z]{2,64}$/;

/* ------------------------------------------- a customer's GSTIN or PAN -- */
const ID_KINDS = [['gstin', 'GSTIN', 'GST registered'], ['pan', 'PAN', 'no GST number'], ['none', 'No number', '']];
/**
 * The choice "GSTIN, PAN or no number" with the box for the chosen one, for inside a .form-grid. Only the chosen number is used.
 * id: prefix for the element ids; v: { gstin, pan }; legend: the question.
 */
export function idNumberHTML(id, v = {}, { legend = 'Number printed on the bill', known = false } = {}) {
  const kind = v.gstin ? 'gstin' : v.pan ? 'pan' : known ? 'none' : 'gstin';
  return `<div class="full id-number" data-idn><fieldset class="id-kinds"><legend>${esc(legend)}</legend>${ID_KINDS.map(([k, l, h]) => `<label class="check"><input type="radio" name="${id}-kind" value="${k}" data-idn-kind ${k === kind ? 'checked' : ''}> <span>${l}${h ? ` <span class="muted small">(${h})</span>` : ''}</span></label>`).join('')}</fieldset>
    ${[['gstin', 'GSTIN', 15, '19ABCDE1234F1Z5'], ['pan', 'PAN', 10, 'ABCDE1234F']].map(([k, l, n, ex]) => `<div class="field" data-idn-box="${k}" ${k === kind ? '' : 'hidden'}><label for="${id}-${k}">${l}</label><input id="${id}-${k}" data-idn-v="${k}" value="${esc(v[k] || '')}" maxlength="${n}" autocomplete="off" autocapitalize="characters" spellcheck="false" style="text-transform:uppercase" ${k === kind ? '' : 'disabled'}><span class="hint">${n} characters, e.g. ${ex}</span></div>`).join('')}</div>`;
}
const idClean = (x) => String(x || '').toUpperCase().replace(/\s+/g, '');
/** { gstin, pan }: the chosen number, the other one empty. */
export function readIdNumber(root) {
  const k = root.querySelector('[data-idn-kind]:checked')?.value;
  return { gstin: '', pan: '', ...(k && k !== 'none' ? { [k]: idClean(root.querySelector(`[data-idn-v="${k}"]`).value) } : {}) };
}
/** Put a number in and choose its kind; without any number the choice becomes "No number". */
export function setIdNumber(root, v = {}) {
  const k = v.gstin ? 'gstin' : v.pan ? 'pan' : 'none';
  root.querySelectorAll('[data-idn-v]').forEach((i) => { i.value = i.dataset.idnV === k ? v[k] : ''; });
  root.querySelectorAll('[data-idn-kind]').forEach((r) => { r.checked = r.value === k; });
  syncIdNumber(root);
}
function syncIdNumber(root) {
  const k = root.querySelector('[data-idn-kind]:checked')?.value;
  root.querySelectorAll('[data-idn-box]').forEach((x) => { const on = x.dataset.idnBox === k; x.hidden = !on; x.querySelector('input').disabled = !on; });
}
/** Call once per form. required: the chosen number must be filled in (choose "No number" to leave it out). */
export function bindIdNumber(root, { required = false } = {}) {
  const check = (i) => {
    const x = idClean(i.value); const g = i.dataset.idnV === 'gstin';
    i.setCustomValidity(!x ? (required ? `Type the ${g ? 'GSTIN' : 'PAN'}, or choose “No number”.` : '')
      : (g ? GSTIN_RE : PAN_RE).test(x) ? '' : g ? 'A GSTIN has 15 characters, e.g. 19ABCDE1234F1Z5.' : 'A PAN has 10 characters, e.g. ABCDE1234F.');
  };
  const inputs = [...root.querySelectorAll('[data-idn-v]')];
  const sync = () => { syncIdNumber(root); inputs.forEach(check); };
  root.addEventListener('change', (e) => {
    if (e.target.matches?.('[data-idn-kind]')) { sync(); root.querySelector('[data-idn-v]:not(:disabled)')?.focus(); }
    // A PAN typed in the GSTIN box moves to the PAN choice.
    else if (e.target.matches?.('[data-idn-v="gstin"]') && PAN_RE.test(idClean(e.target.value))) { setIdNumber(root, { pan: idClean(e.target.value) }); inputs.forEach(check); }
  });
  inputs.forEach((i) => i.addEventListener('input', () => { check(i); i.removeAttribute('aria-invalid'); i.closest('.field').querySelector('.field-error')?.remove(); }));
  sync();
  return { recheck: () => inputs.forEach(check) };
}

/* ------------------------------------------------------------ the bill -- */
const amt = (p) => (Number(p || 0) / 100).toLocaleString('en-IN', { minimumFractionDigits: 2, maximumFractionDigits: 2 });
const rs = (p) => `₹ ${amt(p)}`;
const pct = (r) => `${Number(r)}%`;
const nl = (s) => esc(s || '').replace(/\n/g, '<br>');
const dmy = (d) => { const x = d ? new Date(d) : new Date(); return isNaN(x) ? '' : x.toLocaleDateString('en-GB'); };

/** A party block: name, address, state with code, GSTIN (or PAN), phone, email. */
export function partyHTML(p = {}) {
  return `<p class="tb-pname">${esc(p.name || '')}</p><p>${[p.address ? nl(p.address) : '', p.state ? `${esc(p.state)}${stateCode(p.state) ? ` (State code ${stateCode(p.state)})` : ''}` : '',
    p.gstin ? `GSTIN: ${esc(p.gstin)}` : p.pan ? `PAN: ${esc(p.pan)}` : '', p.phone ? esc(p.phone) : '', p.email ? esc(p.email) : ''].filter(Boolean).join('<br>')}</p>`;
}

/**
 * The full bill, laid out like CRDC's tax invoice.
 * seller: the tax details snapshot (legal_name, tagline, subline, address, phone, email, gstin, pan, udyam,
 *         state, logo, signature, signatory, signatory_title, upi, account_name, bank_name, account_no, ifsc, branch)
 * site, sup: website settings and support contacts, used where the snapshot is empty.
 * mode: 'none' | 'exclusive' | 'inclusive'. total: the authoritative total; round off = total − (taxable + GST).
 * after: HTML placed after the totals (advance, receipts, balance). pay: { amount, bankText, link, note, ref } or null.
 */
export function billDocHTML({ seller = {}, site = {}, sup = null, logo = '', title = 'Invoice', number = '', date = null, meta = [],
  billTo = {}, shipTo = null, placeOfSupply = '', mode = 'none', homeState = '', items = [], discount_paise = 0, total = null,
  after = '', pay = null, notes = '', paidNote = '', calc = 'line' }) {
  const s = seller || {};
  const name = s.legal_name || site.name || 'CRDC';
  const phone = s.phone || sup?.phone || ''; const emails = s.email ? [s.email] : (sup?.emails || []);
  const b = gstBreakup({ items, discount_paise, mode, supplyState: placeOfSupply, homeState: homeState || s.state || '', calc });
  const gst = mode !== 'none';
  const codes = gst || items.some((i) => i.hsn);
  const grand = total ?? b.total; const round = grand - b.total;
  const ids = [s.gstin ? `<span class="nw">GSTIN: ${esc(s.gstin)}</span>` : '', s.pan ? `<span class="nw">PAN: ${esc(s.pan)}</span>` : '', s.udyam ? `<span class="nw">Udyam: ${esc(s.udyam)}</span>` : ''].filter(Boolean).join(' &ensp;');

  const head = `<header class="tb-head">
    <div class="tb-brand">${logo || s.logo ? `<img class="tb-logo" src="${esc(s.logo || logo)}" alt="">` : ''}<div>
      <h2 class="tb-name">${esc(name)}</h2>${s.tagline ? `<p class="tb-tag">${esc(s.tagline)}</p>` : ''}${s.subline ? `<p class="tb-sub">${esc(s.subline)}</p>` : ''}
      <p class="tb-addr">${[s.address ? nl(s.address) : '', [phone, ...emails].filter(Boolean).map(esc).join(' · '), ids].filter(Boolean).join('<br>')}</p></div></div>
    <div class="tb-doc"><h1>${esc(title)}</h1>${number ? `<p>No. ${esc(number)}</p>` : ''}<p>Date: ${esc(dmy(date))}</p>${meta.map((m) => `<p>${esc(m)}</p>`).join('')}</div>
  </header>`;

  const taxLine = !gst ? '' : b.inter ? 'Tax: IGST' : 'Tax: CGST + SGST';
  const parties = `<section class="tb-parties">
    <div><p class="tb-label">Bill to (billing address)</p>${partyHTML(billTo)}</div>
    <div><p class="tb-label">Ship to (shipping address)</p>${shipTo && (shipTo.address || shipTo.name) ? partyHTML({ name: shipTo.name || billTo.name, address: shipTo.address, state: shipTo.state, phone: shipTo.phone }) : `${partyHTML({ name: billTo.name, address: billTo.address, state: billTo.state })}<p class="tb-muted">(Same as billing address)</p>`}</div>
    <div><p class="tb-label">Place of supply</p><p>${placeOfSupply ? esc(stateLabel(placeOfSupply)) : '—'}${taxLine ? `<br>${taxLine}` : ''}${gst ? '<br>Reverse charge: No' : ''}</p></div>
  </section>`;

  const disc = b.lines.some((l) => Number(l.discount_percent) > 0);   // a per-line discount column only when used
  const th = `<tr><th class="c-n">#</th><th>Particulars</th>${codes ? '<th>HSN/SAC</th>' : ''}<th class="r">Qty</th><th class="r">Rate</th>${disc ? '<th class="r">Disc.</th>' : ''}${gst ? '<th class="r">Taxable value</th><th class="r">GST</th><th class="r">GST amt</th>' : ''}<th class="r">Amount</th></tr>`;
  const rows = b.lines.map((l, n) => {
    const qty = Number(l.qty) > 0 ? Number(l.qty) : 1;
    const dp = Number(l.discount_percent) || 0;
    const rate = mode === 'inclusive' ? Math.round(l.taxable / qty / (dp < 100 ? 1 - dp / 100 : 1)) : (l.rate_paise ?? Math.round(l.gross / qty));
    const label = l.label || l.title || l.description || '';
    return `<tr><td class="c-n">${n + 1}</td><td class="c-p"><span class="tb-item">${esc(label)}</span>${l.details ? `<span class="tb-det">${nl(l.details)}</span>` : ''}</td>
      ${codes ? `<td>${esc(l.hsn || '—')}</td>` : ''}<td class="r">${esc(String(+qty.toFixed(3)))}${l.unit ? `<br><span class="tb-muted">${esc(l.unit)}</span>` : ''}</td>
      <td class="r">${amt(rate)}</td>${disc ? `<td class="r">${dp ? pct(dp) : '—'}</td>` : ''}${gst ? `<td class="r">${amt(l.taxable)}</td><td class="r">${l.rate != null ? pct(l.rate) : esc((l.treatment_label || '—').split(' ')[0])}</td><td class="r">${amt(l.tax)}</td>` : ''}
      <td class="r">${amt(gst ? l.taxable + l.tax : l.gross)}</td></tr>`;
  }).join('');
  const table = `<div class="tb-wrap"><table class="tb-items"><thead>${th}</thead><tbody>${rows}</tbody></table></div>`;

  const T = [];
  if (b.disc) T.push(['Sub-total', rs(b.sub)], ['Discount', '− ' + rs(b.disc)]);
  if (gst) {
    T.push([mode === 'inclusive' ? 'Taxable value (prices include GST)' : 'Taxable value', rs(b.taxable)]);
    if (b.inter) T.push(['IGST', rs(b.igst)]); else T.push(['CGST', rs(b.cgst)], ['SGST', rs(b.sgst)]);
  } else if (!b.disc) T.push(['Sub-total', rs(b.total)]);
  if (round) T.push(['Round off', (round < 0 ? '− ' : '') + rs(Math.abs(round))]);
  const sums = `<section class="tb-sum"><div class="tb-words"><p class="tb-label">Amount in words</p><p>${esc(amountInWords(grand))}</p>${paidNote ? `<p class="tb-paid">${esc(paidNote)}</p>` : ''}</div>
    <table class="tb-totals"><tbody>${T.map(([l, v]) => `<tr><td>${esc(l)}</td><td class="r">${v}</td></tr>`).join('')}<tr class="grand"><td>Total</td><td class="r">${rs(grand)}</td></tr></tbody></table></section>`;

  let hsnSum = '';
  if (gst) {
    const g = {};
    for (const l of b.lines) { const k = `${l.hsn || '—'}|${l.rate ?? ''}`; (g[k] ||= { hsn: l.hsn || '—', rate: l.rate, taxable: 0, cgst: 0, sgst: 0, igst: 0, tax: 0 }); for (const f of ['taxable', 'cgst', 'sgst', 'igst', 'tax']) g[k][f] += l[f]; }
    const half = (r) => (r == null ? '—' : pct(r / 2));
    hsnSum = `<div class="tb-wrap"><table class="tb-hsn"><thead><tr><th>HSN/SAC</th><th class="r">Taxable value</th>${b.inter ? '<th class="r">IGST %</th><th class="r">IGST</th>' : '<th class="r">CGST %</th><th class="r">CGST</th><th class="r">SGST %</th><th class="r">SGST</th>'}<th class="r">Total tax</th></tr></thead>
      <tbody>${Object.values(g).map((x) => `<tr><td>${esc(x.hsn)}</td><td class="r">${rs(x.taxable)}</td>${b.inter ? `<td class="r">${x.rate == null ? '—' : pct(x.rate)}</td><td class="r">${rs(x.igst)}</td>` : `<td class="r">${half(x.rate)}</td><td class="r">${rs(x.cgst)}</td><td class="r">${half(x.rate)}</td><td class="r">${rs(x.sgst)}</td>`}<td class="r">${rs(x.tax)}</td></tr>`).join('')}</tbody></table></div>`;
  }

  // Pay to: the bank details sent with the payment request, else the saved account
  let payHTML = '';
  if (pay) {
    const bankLines = pay.bankText ? nl(pay.bankText)
      : [s.account_name && `Account name: ${esc(s.account_name)}`, s.bank_name && `Bank: ${esc(s.bank_name)}`, s.account_no && `A/c no.: ${esc(s.account_no)}`,
        s.ifsc && `IFSC: ${esc(s.ifsc)}`, s.branch && `Branch: ${esc(s.branch)}`, s.upi && `UPI: ${esc(s.upi)}`].filter(Boolean).join('<br>');
    const upi = s.upi && UPI_RE.test(s.upi) && pay.amount > 0
      ? `upi://pay?pa=${encodeURIComponent(s.upi)}&pn=${encodeURIComponent(name.slice(0, 50))}&am=${(pay.amount / 100).toFixed(2)}&cu=INR${pay.ref ? `&tn=${encodeURIComponent(pay.ref)}` : ''}` : '';
    payHTML = `<p class="tb-label">Pay to</p><p>${bankLines || '—'}</p>
      ${pay.link ? `<p>Payment link: <a href="${esc(pay.link)}">${esc(pay.link)}</a></p>` : ''}${pay.note ? `<p>${nl(pay.note)}</p>` : ''}
      ${upi ? `<div class="tb-qr"><div class="tb-qr-img" data-upi-qr="${esc(upi)}" role="img" aria-label="UPI QR code to pay ${esc(rs(pay.amount))}"></div><span>Scan to pay ${esc(rs(pay.amount))}</span></div>` : ''}`;
  }
  const foot = `<section class="tb-foot">
    <div class="tb-pay">${payHTML}${notes ? `<p class="tb-label">Notes</p><p>${nl(notes)}</p>` : ''}</div>
    <div class="tb-sign"><p>For ${esc(name)}</p>${s.signature ? `<img src="${esc(s.signature)}" alt="Signature">` : '<div class="tb-sign-space"></div>'}
      <hr><strong>${esc(s.signatory || 'Authorised signatory')}</strong>${s.signatory_title ? `<span>${esc(s.signatory_title)}</span>` : ''}</div>
  </section>`;
  return `<article class="taxbill">${head}${parties}${table}${sums}${hsnSum}${after}${foot}<p class="tb-cg">This is a computer-generated document.</p></article>`;
}

/** Draw the UPI QR codes in a bill (the QR library loads only when needed). */
export async function paintBillQR(root = document) {
  const boxes = [...root.querySelectorAll('[data-upi-qr]')]; if (!boxes.length) return;
  try {
    const { renderSVG } = await import('./vendor-qr.js');
    for (const el of boxes) el.innerHTML = renderSVG(el.dataset.upiQr, { border: 1, ecc: 'M' });
  } catch { boxes.forEach((el) => el.closest('.tb-qr')?.remove()); }
}
