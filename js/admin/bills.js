// FILE #732 · GST & Invoice: bills with a GST treatment per line, HSN/SAC codes and approvals, documents, bill designs · see docs/FILE-MAP.md
/* ==========================================================================
   CRDC Admin — GST & Invoice
   - Bills: every line has its own GST treatment (GST applicable, nil-rated,
     exempt, non-GST, not a supply; "supplier not registered" while CRDC has
     no GSTIN). There is no blanket "non-GST bill": the bill is a tax invoice
     when any line charges GST, otherwise a bill of supply (or a bill).
     Drafts can be edited; issuing checks every line's code against the
     approved list, gives the next number and freezes the bill with the tax
     details used. Issued bills can be printed, copied, paid by a secure link
     (its QR code is printed on the bill) or (administrator) cancelled.
   - HSN/SAC codes: CRDC's own list, each with its source, the date it was
     checked and who approved it. Search with a GST portal link and optional
     unverified Claude suggestions (js/taxpick.js).
   - GST treatments, document types and bill designs (js/admin/billdesigner.js).
   Totals shown here are a preview: the server (api/lib/Bills.php, Tax.php) recalculates everything.
   ========================================================================== */
import { $, $$, esc, url, money, fmtDate, toast, showError, dialog, confirmDialog } from '../components.js';
import { invoke } from '../database.js';
import { area } from './shell.js';
import { table, panel } from './ui.js';
import { pinHelperHTML, bindPinHelper } from '../address.js';
import { gstBreakup, UNITS, paintBillQR, idNumberHTML, bindIdNumber, readIdNumber, setIdNumber } from '../hsn.js';
import { billHTML, KIND_LABEL, STATUS_LABEL } from '../bills.js';
import { fitBillLayout } from '../billlayout.js';
import { taxSettings, treatmentSelect, rateSelect, syncTaxRow, findCode, applyCode, codeForm, treatmentLabel } from '../taxpick.js';

const api = (action, body = {}) => invoke('bills', { action, ...body });
const TABS = [['bills', 'Bills'], ['customers', 'Saved customers'], ['codes', 'HSN / SAC codes'], ['treatments', 'GST treatments'], ['doctypes', 'Document types'], ['designs', 'Bill designs'], ['imports', 'Code imports']];
const STATUS_TONE = { draft: 'warn', issued: 'success', cancelled: 'danger' };
const pill = (s) => `<span class="badge ${STATUS_TONE[s] || 'info'}">${esc(STATUS_LABEL[s] || s)}</span>`;
const rupees = (p) => (p == null || p === '' ? '' : String(+(Number(p) / 100).toFixed(2)));
const paise = (v) => Math.round((Number(String(v || '').replace(/[,₹\s]/g, '')) || 0) * 100);
let S = null; // settings from the server: registered, gstin, state, states, rates, treatments, calc_mode, can_*, is_admin, today

function loadBillCss() {
  if ($('link[data-bill-css]')) return;
  const l = document.createElement('link'); l.rel = 'stylesheet'; l.href = url('css/customer.css'); l.dataset.billCss = '';
  document.head.appendChild(l);
}
const stateOptions = (v, blank = 'Choose…') => `<option value="">${esc(blank)}</option>${S.states.map((s) => `<option ${s === v ? 'selected' : ''}>${esc(s)}</option>`).join('')}`;

/* ---------------------------------------------------------------- list -- */
async function billsTab(el) {
  const f = { status: '', kind: '', q: '' };
  const draw = async () => {
    const { bills } = await api('list', f);
    el.innerHTML = `<div class="flex between wrap-gap">
        <div class="flex"><label class="small">Status <select data-f="status"><option value="">All</option>${Object.entries(STATUS_LABEL).map(([k, l]) => `<option value="${k}" ${f.status === k ? 'selected' : ''}>${esc(l)}</option>`).join('')}</select></label>
        <label class="small">Type <select data-f="kind"><option value="">All</option>${Object.entries(KIND_LABEL).map(([k, l]) => `<option value="${k}" ${f.kind === k ? 'selected' : ''}>${esc(l)}</option>`).join('')}</select></label>
        <input type="search" class="search-input" placeholder="Number, customer or email" data-f="q" value="${esc(f.q)}"></div>
        ${S.can_create ? '<button class="btn small" data-new>New bill</button>' : ''}</div>
      <div class="mt-1">${table([
        { label: 'Bill', html: (b) => `<button class="link strong" data-open="${esc(b.id)}">${esc(b.number || 'Draft')}</button><div class="small muted">${esc(KIND_LABEL[b.kind])}</div>` },
        { label: 'Customer', html: (b) => `${esc(b.customer?.name || '—')}${b.customer?.gstin ? `<div class="small muted">GSTIN ${esc(b.customer.gstin)}</div>` : b.customer?.pan ? `<div class="small muted">PAN ${esc(b.customer.pan)}</div>` : ''}` },
        { label: 'Date', html: (b) => esc(fmtDate(b.bill_date, { dateStyle: 'medium' })) },
        { label: 'Total', cls: 'r', html: (b) => money(b.total_paise) },
        { label: 'Status', html: (b) => `${pill(b.status)}${b.status === 'issued' ? ` <span class="badge ${b.payment_status === 'paid' ? 'success' : ''}">${b.payment_status === 'paid' ? 'Paid' : 'Unpaid'}</span>` : ''}` },
      ], bills, { empty: f.status || f.kind || f.q ? 'No bills match.' : 'No bills yet. Start with “New bill”.', rowAttr: (b) => `data-open="${esc(b.id)}" class="row-link"` })}</div>`;
  };
  el.onchange = (e) => { const k = e.target.dataset.f; if (k) { f[k] = e.target.value; draw().catch(showError); } };
  el.onclick = async (e) => {
    try {
      if (e.target.closest('[data-new]')) editor({ status: 'draft', bill_date: S.today, customer: { state: '' }, place_of_supply: '', price_mode: 'exclusive', items: [{ qty: 1 }], discount_paise: 0 }, () => draw().catch(showError));
      const o = e.target.closest('[data-open]'); if (o) await openBill(o.dataset.open, () => draw().catch(showError));
    } catch (err) { showError(err); }
  };
  await draw();
  // Opened from search: show that bill straight away.
  const want = new URLSearchParams(location.search).get('id');
  if (want) openBill(want, () => draw().catch(showError)).catch(showError);
}

/* -------------------------------------------------------------- editor -- */
const lineRow = (i) => `<tr class="bl-line" data-tax="line">
  <td><input class="bl-label" value="${esc(i.label || '')}" placeholder="Description" maxlength="300" aria-label="Description"><textarea class="bl-details" rows="1" placeholder="Details (optional)" maxlength="2000" aria-label="Details">${esc(i.details || '')}</textarea></td>
  <td>${S.registered ? treatmentSelect(i.treatment || '', { cls: 'tx-treat bl-treat' }) : '<span class="small muted">Not registered</span>'}</td>
  <td><span class="bl-code"><input class="tx-code bl-hsn" value="${esc(i.hsn || '')}" inputmode="numeric" maxlength="8" placeholder="HSN/SAC" aria-label="HSN or SAC code"><button type="button" class="hsn-btn" data-find aria-label="Find an approved code">▾</button></span></td>
  <td><input class="bl-qty" type="number" min="0" step="any" value="${esc(i.qty ?? 1)}" aria-label="Quantity"></td>
  <td><input class="bl-unit" list="bl-units" value="${esc(i.unit || '')}" maxlength="20" aria-label="Unit"></td>
  <td><input class="bl-rate" inputmode="decimal" value="${esc(rupees(i.rate_paise))}" placeholder="0.00" aria-label="Rate in rupees"></td>
  <td><input class="bl-disc" type="number" min="0" max="100" step="any" value="${esc(i.discount_percent ? i.discount_percent : '')}" placeholder="0" aria-label="Line discount in percent"></td>
  ${S.registered ? `<td>${rateSelect(i.gst_rate, { cls: 'tx-rate bl-gst' })}</td>` : ''}
  <td class="r bl-amt">—</td><td><button type="button" data-rm aria-label="Remove line" title="Remove line">✕</button></td></tr>`;

async function editor(b, reload) {
  const reg = S.registered;
  const c = b.customer || {};
  const ship = b.ship_to || {};
  const { templates } = await invoke('billtemplates', { action: 'list' }).catch(() => ({ templates: [] }));
  const body = `<div class="draft-bar">${pill('draft')} <strong data-kind>${esc(KIND_LABEL[b.kind || (reg ? 'gst' : 'non_gst')])}</strong>${b.id ? '' : ' <span class="small muted">· not saved yet</span>'}</div>
    ${reg ? '<p class="small muted">Choose how GST applies on each line. Lines that charge GST or need a code use an HSN/SAC code approved in CRDC’s list, at its approved rate.</p>'
      : '<div class="notice small">CRDC is not registered under GST yet, so every line is “Supplier not registered” and no GST is charged. The bill says so.</div>'}
    <div class="form-grid">
      <div class="field"><label for="bd">Bill date</label><input id="bd" type="date" name="bill_date" value="${esc(b.bill_date || S.today)}" max="${esc(S.today)}"></div>
      <div class="field"><label for="dd">Due date (optional)</label><input id="dd" type="date" name="due_date" value="${esc(b.due_date || '')}"></div>
      <div class="field"><label for="tp">Bill design</label><select id="tp" name="template_id"><option value="">Default design</option>${templates.map((t) => `<option value="${esc(t.id)}" ${b.template_id === t.id ? 'selected' : ''}>${esc(t.name)}${t.is_default ? ' (default)' : ''}</option>`).join('')}</select></div>
    </div>
    <h3 class="form-heading">Bill to</h3>
    <div class="flex wrap-gap bl-cust">
      <div class="field bl-cust-q"><label for="bcq">Saved customer</label><input id="bcq" type="search" data-cust-q placeholder="Search by name, GSTIN, PAN, email or phone" autocomplete="off">
        <div class="code-results bl-cust-r" data-cust-r hidden></div></div>
      <button type="button" class="btn small ghost" data-cust-doc>Fill from GST certificate / PAN…</button>
    </div>
    <div class="form-grid">
      <div class="field"><label for="cn">Name *</label><input id="cn" name="c_name" value="${esc(c.name || '')}" maxlength="200" required></div>
      <div class="field"><label for="ce">Email</label><input id="ce" type="email" name="c_email" value="${esc(c.email || '')}"><span class="hint">If it matches a CRDC account, the issued bill appears in that account. Needed for a payment link.</span></div>
      <div class="field"><label for="cp">Phone</label><input id="cp" name="c_phone" value="${esc(c.phone || '')}" maxlength="40"></div>
      <div class="field"><label for="cs">State</label><select id="cs" name="c_state">${stateOptions(c.state)}</select></div>
      <div class="field full"><label for="ca">Address</label><textarea id="ca" name="c_address" rows="2" maxlength="1000">${esc(c.address || '')}</textarea></div>
      ${idNumberHTML('c', c, { legend: 'Customer’s number printed on the bill', known: !!b.id })}
    </div>
    <label class="check small mt-05"><input type="checkbox" name="save_customer" ${b.id ? '' : 'checked'}> Save this customer for next time (details fill in when you search their name)</label>
    <details class="mt-1" ${ship.address ? 'open' : ''}><summary class="small">Ship to a different address</summary><div class="form-grid mt-1">
      <div class="field"><label for="sn">Name</label><input id="sn" name="s_name" value="${esc(ship.name || '')}"></div>
      <div class="field"><label for="ss">State</label><select id="ss" name="s_state">${stateOptions(ship.state)}</select></div>
      <div class="field full"><label for="sa">Address</label><textarea id="sa" name="s_address" rows="2">${esc(ship.address || '')}</textarea></div></div></details>
    <h3 class="form-heading">Supply</h3>
    <div class="form-grid">
      <div class="field"><label for="pos">Place of supply</label><select id="pos" name="place_of_supply">${stateOptions(b.place_of_supply, reg ? 'Choose…' : 'Not needed')}</select>
        <span class="hint" data-taxline></span></div>
      ${reg ? `<div class="field"><label for="pm">Prices</label><select id="pm" name="price_mode"><option value="exclusive" ${b.price_mode !== 'inclusive' ? 'selected' : ''}>GST added on top of the rates</option><option value="inclusive" ${b.price_mode === 'inclusive' ? 'selected' : ''}>Rates already include GST</option></select>
        <span class="hint">GST is worked out ${S.calc_mode === 'total' ? 'once per group of lines with the same treatment and rate' : 'on each line'} (Settings &gt; Bills).</span></div>` : ''}
    </div>
    <h3 class="form-heading">Lines</h3>
    <div class="table-wrap"><table class="data bl-table"><thead><tr><th>Description</th><th>GST treatment</th><th>HSN / SAC</th><th>Qty</th><th>Unit</th><th>Rate (₹)</th><th title="Discount on this line">Disc. %</th>${reg ? '<th class="bl-g">GST</th>' : ''}<th class="r bl-a">Amount</th><th></th></tr></thead>
      <tbody data-lines>${(b.items?.length ? b.items : [{ qty: 1 }]).map((i) => lineRow(i)).join('')}</tbody></table></div>
    <datalist id="bl-units">${UNITS.map((u) => `<option value="${esc(u)}">`).join('')}</datalist>
    <button type="button" class="btn small ghost mt-1" data-add>Add line</button>
    <div class="form-grid mt-2">
      <div class="field"><label for="disc">Discount (₹, before tax)</label><input id="disc" name="discount" inputmode="decimal" value="${esc(rupees(b.discount_paise) || '')}"></div>
      <div class="field full"><label for="nt">Notes on the bill</label><textarea id="nt" name="notes" rows="2" maxlength="4000">${esc(b.notes || '')}</textarea></div>
    </div>
    <div class="bl-totals" data-totals></div>
    ${S.can_docs ? `<div class="mt-2" data-docs>${b.id ? '' : '<p class="small muted">Save the draft to keep documents (purchase order, GST certificate…) with this bill.</p>'}</div>` : ''}`;

  const canIssue = S.can_tax || S.can_issue;
  const d = panel({
    title: b.id ? 'Edit draft bill' : 'New bill',
    body,
    saveLabel: 'Save draft',
    extra: `${b.id ? '<button type="button" class="btn small ghost danger" data-del>Delete draft</button>' : ''}${b.id ? '<button type="button" class="btn small ghost" data-preview>Preview</button>' : ''}
      ${canIssue ? '<button type="button" class="btn small gold" data-issue>Save & issue</button>' : ''}`,
    onSave: async (dd) => { const r = await api('save', collect(dd)); const first = !b.id; b = r.bill; toast('Draft saved.', 'success'); reload(); if (first && S.can_docs) { docs(); return false; } return true; },
  });
  d.classList.add('wide');
  const docs = async () => { const box = $('[data-docs]', d); if (!box || !b.id) return; const { documentsSection } = await import('./billdocs.js'); await documentsSection(box, b.id); };
  docs().catch(showError);
  const collect = (dd) => {
    const v = (n) => (dd.querySelector(`[name="${n}"]`)?.value || '').trim();
    return {
      id: b.id || undefined, bill_date: v('bill_date'), due_date: v('due_date') || null, template_id: v('template_id') || null,
      customer: { name: v('c_name'), email: v('c_email'), phone: v('c_phone'), state: v('c_state'), address: v('c_address'), ...readIdNumber(dd) },
      ship_to: v('s_address') ? { name: v('s_name'), state: v('s_state'), address: v('s_address') } : null,
      place_of_supply: v('place_of_supply'), price_mode: v('price_mode') || 'exclusive', discount_paise: paise(v('discount')), notes: v('notes'),
      save_customer: !!dd.querySelector('[name=save_customer]')?.checked,
      items: $$('.bl-line', dd).map((tr) => ({
        label: $('.bl-label', tr).value.trim(), details: $('.bl-details', tr).value.trim(), hsn: $('.bl-hsn', tr).value.trim(),
        qty: Number($('.bl-qty', tr).value) || 0, unit: $('.bl-unit', tr).value.trim(), rate_paise: paise($('.bl-rate', tr).value),
        discount_percent: Math.min(100, Math.max(0, Number($('.bl-disc', tr).value) || 0)),
        treatment: reg ? $('.bl-treat', tr).value || null : 'unregistered',
        gst_rate: reg && $('.bl-gst', tr).value !== '' ? Number($('.bl-gst', tr).value) : null,
      })).filter((i) => i.label || i.rate_paise || i.hsn),
    };
  };
  const charges = (key) => (S.treatments.find((t) => t.key === key) || {}).charges_gst;
  const recalc = () => {
    const x = collect(d);
    const lineAmt = (q, r, dp) => { const g = Math.round(q * r); return g - Math.round(g * (dp || 0) / 100); };   // as Bills.php
    const items = x.items.map((i) => ({ ...i, amount_paise: lineAmt(i.qty, i.rate_paise, i.discount_percent), gst_rate: charges(i.treatment) ? i.gst_rate : null }));
    $$('.bl-line', d).forEach((tr) => { const q = Number($('.bl-qty', tr).value) || 0; const r = paise($('.bl-rate', tr).value); $('.bl-amt', tr).textContent = r ? money(lineAmt(q, r, Number($('.bl-disc', tr).value) || 0)) : '—'; });
    const gst = reg && items.some((i) => i.gst_rate);
    $('[data-kind]', d).textContent = KIND_LABEL[gst ? 'gst' : 'non_gst'];
    const g = gstBreakup({ items, discount_paise: x.discount_paise, mode: gst ? x.price_mode : 'none', supplyState: x.place_of_supply, homeState: S.state || '', calc: S.calc_mode });
    const total = Math.round(g.total / 100) * 100;
    const inter = gst && x.place_of_supply && S.state && x.place_of_supply !== S.state;
    $('[data-taxline]', d).textContent = !gst ? '' : !x.place_of_supply ? 'Decides CGST + SGST or IGST.' : inter ? `Outside ${S.state}: IGST.` : `Within ${S.state}: CGST + SGST.`;
    const rows = [['Sub-total', g.sub]];
    if (g.disc) rows.push(['Discount', -g.disc]);
    if (gst) { rows.push(['Taxable value', g.taxable]); if (inter) rows.push(['IGST', g.igst]); else rows.push(['CGST', g.cgst], ['SGST', g.sgst]); }
    if (total !== g.total) rows.push(['Round off', total - g.total]);
    $('[data-totals]', d).innerHTML = `<table class="tb-totals">${rows.map(([l, p]) => `<tr><td>${esc(l)}</td><td class="r">${p < 0 ? '− ' : ''}${money(Math.abs(p))}</td></tr>`).join('')}
      <tr class="grand"><td>Total</td><td class="r">${money(total)}</td></tr></table><p class="small muted">Preview. The server works out the final figures when you save.</p>`;
  };
  // A new bill starts with the customer's state, or CRDC's own state, as the place of supply.
  const cs = $('[name=c_state]', d); const pos = $('[name=place_of_supply]', d);
  if (!b.place_of_supply && reg && S.state) pos.value = S.state;
  cs.addEventListener('change', () => { if (reg && cs.value) pos.value = cs.value; recalc(); });
  $$('.bl-line', d).forEach(syncTaxRow);
  // Saved customers: search, pick to fill "Bill to"; or fill from their GST certificate / PAN (checked by a person).
  let found = []; let ct; bindIdNumber(d);
  const setField = (n, val) => { const el = $(`[name="${n}"]`, d); if (el && val != null) { el.value = val; } };
  const fillCustomer = (x, mark = false) => {
    setField('c_name', x.name); setField('c_email', x.email); setField('c_phone', x.phone); setField('c_address', x.address);
    if (x.gstin || x.pan || !mark) setIdNumber(d, x);
    if (x.state) { setField('c_state', x.state); if (reg) pos.value = x.state; }
    if (x.ship_to?.address) { setField('s_name', x.ship_to.name); setField('s_state', x.ship_to.state); setField('s_address', x.ship_to.address); $('details', d).open = true; }
    if (mark) ['[name="c_name"]', '[name="c_state"]', '[name="c_address"]', '[data-idn-v]:not(:disabled)'].forEach((n) => { const el = $(n, d); if (el?.value) el.classList.add('ocr-found'); });
    recalc();
  };
  const custList = async () => {
    const q = $('[data-cust-q]', d).value.trim(); const box = $('[data-cust-r]', d);
    ({ customers: found } = await api('customers', { q }));
    box.hidden = false;
    box.innerHTML = found.length ? found.map((x, n) => `<button type="button" class="code-o" data-cust-pick="${n}"><span class="code-top"><strong>${esc(x.name)}</strong>${x.gstin || x.pan ? `<span class="badge">${esc(x.gstin || `PAN ${x.pan}`)}</span>` : ''}${x.from_customer ? '<span class="badge">From their account</span>' : ''}</span>
      <small class="muted">${esc([x.state, x.email, x.phone].filter(Boolean).join(' · '))}</small></button>`).join('')
      : `<p class="small muted">${q ? 'No saved customer matches. Fill in the details below; tick “Save this customer” to find them next time.' : 'No saved customers yet.'}</p>`;
  };
  $('[data-cust-q]', d).addEventListener('input', (e) => { e.stopPropagation(); clearTimeout(ct); ct = setTimeout(() => custList().catch(showError), 250); });
  $('[data-cust-q]', d).addEventListener('focus', () => custList().catch(showError));
  d.addEventListener('click', async (e) => {
    const pk = e.target.closest('[data-cust-pick]');
    if (pk) { fillCustomer(found[+pk.dataset.custPick]); $('[data-cust-r]', d).hidden = true; $('[data-cust-q]', d).value = ''; toast('Customer details filled in.', 'success'); return; }
    if (!e.target.closest('.bl-cust-q')) { const r = $('[data-cust-r]', d); if (r) r.hidden = true; }
    if (e.target.closest('[data-cust-doc]')) {
      try {
        const { fillFromDocument } = await import('./partyfill.js');
        const v = await fillFromDocument({ title: 'Fill the customer from a document', want: ['name', 'trade_name', 'gstin', 'pan', 'state', 'address'] });
        if (v) { fillCustomer({ ...v, name: v.name || v.trade_name }, true); toast('Details filled in. Check them before saving.', 'success'); }
      } catch (err) { showError(err); }
    }
  });
  d.addEventListener('input', recalc);
  d.addEventListener('change', (e) => { if (e.target.closest('.tx-treat')) syncTaxRow(e.target.closest('.bl-line')); recalc(); });
  d.addEventListener('click', async (e) => {
    try {
      if (e.target.closest('[data-add]')) { $('[data-lines]', d).insertAdjacentHTML('beforeend', lineRow({ qty: 1 })); syncTaxRow($$('.bl-line', d).at(-1)); $$('.bl-label', d).at(-1).focus(); recalc(); }
      const rm = e.target.closest('[data-rm]'); if (rm) { rm.closest('tr').remove(); if (!$$('.bl-line', d).length) $('[data-lines]', d).insertAdjacentHTML('beforeend', lineRow({ qty: 1 })); recalc(); }
      const fd = e.target.closest('[data-find]');
      if (fd) {
        const tr = fd.closest('tr');
        const c2 = await findCode($('.bl-hsn', tr).value || $('.bl-label', tr).value, reg ? $('.bl-treat', tr).value : '');
        if (c2) { applyCode(tr, c2); if (!reg) { $('.bl-hsn', tr).value = c2.code; } if (!$('.bl-label', tr).value.trim()) $('.bl-label', tr).value = c2.description; recalc(); }
      }
      if (e.target.closest('[data-preview]')) { const r = await api('save', collect(d)); b = r.bill; reload(); const { previewPrint } = await import('./billdesigner.js'); loadBillCss(); previewPrint(billHTML(b, { treatments: S.treatments })); }
      if (e.target.closest('[data-del]') && await confirmDialog('Delete this draft?', 'Drafts have no number yet, so nothing is lost from the bill series.', 'Delete')) {
        await api('delete', { id: b.id }); toast('Draft deleted.', 'success'); d.close(); d.remove(); reload();
      }
      if (e.target.closest('[data-issue]')) {
        const ok = await confirmDialog('Issue this bill?', 'Every line is checked against CRDC’s approved codes. It then gets the next number in its series and is frozen with the tax details used: it can no longer be edited or deleted. Mistakes are fixed by cancelling it and issuing a new one.', 'Issue');
        if (!ok) return;
        const saved = (await api('save', collect(d))).bill; b = saved;
        const r = await api('issue', { id: saved.id });
        toast(`Issued ${r.bill.number}.`, 'success'); d.close(); d.remove(); reload(); viewBill(r.bill, reload);
      }
    } catch (err) { showError(err, $('[data-sp-status]', d)); }
  });
  recalc();
}

/* ---------------------------------------------------------- view bill -- */
async function openBill(id, reload) {
  const { bill } = await api('get', { id });
  if (bill.status === 'draft' && S.can_create) return editor(bill, reload);
  viewBill(bill, reload);
}

function viewBill(b, reload) {
  loadBillCss();
  const canPay = (S.can_tax || S.can_issue) && b.status === 'issued' && b.payment_status !== 'paid';
  const d = panel({
    title: `${KIND_LABEL[b.kind]} ${b.number || '(draft)'}`,
    body: `<div class="draft-bar">${pill(b.status)} ${b.status === 'issued' ? `<span class="badge ${b.payment_status === 'paid' ? 'success' : ''}">${b.payment_status === 'paid' ? 'Paid' : 'Unpaid'}</span>` : ''} <span class="small">${b.issued_at ? `Issued ${esc(fmtDate(b.issued_at, { dateStyle: 'medium', timeStyle: 'short' }))}` : ''}${b.cancelled_at ? ` · cancelled ${esc(fmtDate(b.cancelled_at, { dateStyle: 'medium' }))}` : ''}</span></div>
      ${b.status === 'issued' ? '<p class="small muted">Issued bills are frozen with the tax details, design and document references they were issued with. To correct one, cancel it and issue a new bill.</p>' : ''}
      ${b.pay ? `<p class="small">Payment link ${esc(b.pay.code)} for ${money(b.pay.amount_paise)}${b.pay.expires_at ? `, open until ${esc(fmtDate(b.pay.expires_at, { dateStyle: 'medium' }))}` : ''}. Its QR code is printed on the bill; the bill is marked paid only when the payment is verified.</p>` : ''}
      ${canPay && !S.online_pay ? '<p class="small muted">Online payment for bills needs “link” in the server’s online payment purposes. Until then the bill’s QR code is a UPI request to CRDC’s UPI ID.</p>' : ''}
      <div class="invoice bill-preview" data-bill>${billHTML(b, { treatments: S.treatments })}</div>
      ${tagged(b)}
      ${S.can_docs ? '<div class="mt-2" data-docs></div>' : ''}
      ${b.history?.length ? `<h3 class="form-heading">History</h3><ol class="plain small">${b.history.map((h) => `<li><strong>${esc(h.action.replace('bill.', '').replace(/_/g, ' '))}</strong> · ${esc(h.by || '')} · <span class="muted">${esc(fmtDate(h.at, { dateStyle: 'medium', timeStyle: 'short' }))}</span></li>`).join('')}</ol>` : ''}`,
    extra: `${b.status !== 'draft' ? `<a class="btn small" href="${url('customer/invoice.html?bill=' + b.id)}" target="_blank">Print / PDF ↗</a>` : ''}
      ${canPay && S.online_pay ? `<button type="button" class="btn small ghost" data-paylink>${b.pay ? 'Renew payment link' : 'Payment link + QR'}</button>` : ''}
      ${canPay ? '<button type="button" class="btn small ghost" data-record>Record payment received</button>' : ''}
      ${S.can_create ? '<button type="button" class="btn small ghost" data-copy>Make a copy</button>' : ''}
      ${S.is_admin && b.status === 'issued' ? '<button type="button" class="btn small ghost danger" data-cancel>Cancel bill</button>' : ''}`,
  });
  d.classList.add('wide');
  const paint = () => { paintBillQR(d); fitBillLayout(d); };
  requestAnimationFrame(paint);
  $$('.sp-foot .btn[data-close]', d).forEach((x) => { x.textContent = 'Close'; });
  const refresh = async () => { const { bill } = await api('get', { id: b.id }); d.close(); d.remove(); viewBill(bill, reload); };
  if (S.can_docs) import('./billdocs.js').then(({ documentsSection }) => documentsSection($('[data-docs]', d), b.id)).catch(showError);
  d.addEventListener('click', async (e) => {
    try {
      if (e.target.closest('[data-copy]')) { const r = await api('duplicate', { id: b.id }); toast('Copied to a new draft.', 'success'); d.close(); d.remove(); reload(); editor(r.bill, reload); }
      if (e.target.closest('[data-paylink]')) { await api('pay_link', { id: b.id }); toast('Payment link ready. Its QR code is on the bill.', 'success'); reload(); await refresh(); }
      if (e.target.closest('[data-record]')) {
        const due = b.total_paise - (b.paid_paise || 0);
        const v = await dialog({ title: `Record payment on ${b.number}`, body: `<p class="small">Only when the money is in CRDC’s account (or in hand). This is recorded with your name.</p>
            <div class="form-grid"><div class="field"><label for="pm1">How it was paid</label><select id="pm1" data-m><option value="bank">Bank transfer</option><option value="upi">UPI</option><option value="cheque">Cheque</option><option value="cash">Cash</option></select></div>
            <div class="field"><label for="pm2">Amount received (₹)</label><input id="pm2" data-a value="${esc(rupees(due))}" inputmode="decimal"></div>
            <div class="field full"><label for="pm3">Reference (UTR, UPI reference, cheque number)</label><input id="pm3" data-r maxlength="120"></div></div>`,
          actions: [{ label: 'Cancel', value: null, ghost: true }, { label: 'Record payment', collect: (x) => ({ method: $('[data-m]', x).value, amount_paise: paise($('[data-a]', x).value), reference: $('[data-r]', x).value.trim() }) }] });
        if (!v) return;
        await api('record_payment', { id: b.id, ...v }); toast('Payment recorded. The bill is paid.', 'success'); reload(); await refresh();
      }
      if (e.target.closest('[data-cancel]')) {
        const v = await dialog({ title: `Cancel ${b.number}?`, body: '<p>The bill keeps its number and stays in the records, marked cancelled. This cannot be undone.</p><div class="field"><label for="cr">Reason *</label><input id="cr" data-cr maxlength="500"></div>',
          actions: [{ label: 'Keep it', value: null, ghost: true }, { label: 'Cancel bill', collect: (x) => ({ reason: $('[data-cr]', x).value.trim() }) }] });
        if (!v) return;
        await api('cancel', { id: b.id, reason: v.reason }); toast('Bill cancelled.', 'success'); d.close(); d.remove(); reload();
      }
    } catch (err) { showError(err, $('[data-sp-status]', d)); }
  });
}

/** The tax details each line was issued with (the audit trail). */
function tagged(b) {
  if (b.status === 'draft') return '';
  const rows = (b.items || []).filter((i) => i.tax_ref);
  if (!rows.length) return '';
  return `<details class="mt-1"><summary class="small">Tax details used for each line</summary><div class="table-wrap"><table class="data small"><thead><tr><th>#</th><th>Treatment</th><th>Code</th><th>Rate</th><th>Source</th><th>Checked</th><th>Approved</th></tr></thead><tbody>
    ${b.items.map((i, n) => `<tr><td>${n + 1}</td><td>${esc(i.tax_ref?.label || '—')}</td><td>${esc(i.hsn || '—')}</td><td>${i.gst_rate != null ? `${i.gst_rate}%` : '—'}</td><td>${esc(i.tax_ref?.source || '—')}</td>
      <td>${i.tax_ref?.verified_on ? esc(fmtDate(i.tax_ref.verified_on, { dateStyle: 'medium' })) : '—'}</td><td>${i.tax_ref?.approved_by ? `${esc(i.tax_ref.approved_by)}, ${esc(fmtDate(i.tax_ref.approved_at, { dateStyle: 'medium' }))}` : '—'}</td></tr>`).join('')}</tbody></table></div>
    <p class="small muted">Calculated ${b.tax_meta?.calc === 'total' ? 'per group of lines with the same treatment and rate' : 'line by line'}${b.tax_meta?.issued_by ? `; issued by ${esc(b.tax_meta.issued_by)}` : ''}.</p></details>`;
}

/* ------------------------------------------------------------- HSN/SAC -- */
async function codesTab(el) {
  const f = { q: '', kind: '', approval: '' };
  const draw = async () => {
    let { codes } = await api('codes', { ...f, all: S.can_tax ? 1 : 0 });
    if (f.approval) codes = codes.filter((c) => (f.approval === 'yes') === c.approved);
    const pending = codes.filter((c) => !c.approved).length;
    el.innerHTML = `<div class="flex between wrap-gap"><div class="flex wrap-gap"><input type="search" class="search-input" placeholder="Material, service, code or keyword" data-f="q" value="${esc(f.q)}">
        <select data-f="kind" aria-label="Goods or services"><option value="">Goods and services</option><option value="hsn" ${f.kind === 'hsn' ? 'selected' : ''}>Goods (HSN)</option><option value="sac" ${f.kind === 'sac' ? 'selected' : ''}>Services (SAC)</option></select>
        <select data-f="approval" aria-label="Approval"><option value="">Approved and not</option><option value="yes" ${f.approval === 'yes' ? 'selected' : ''}>Approved</option><option value="no" ${f.approval === 'no' ? 'selected' : ''}>Needs approval</option></select></div>
        <div class="flex wrap-gap"><a class="btn small ghost" href="${esc(S.portal)}" target="_blank" rel="noopener">GST portal: Search HSN/SAC ↗</a>${S.can_tax ? '<button class="btn small ghost" data-find>Search and suggest…</button><button class="btn small" data-add>Add code</button>' : ''}${S.is_admin ? '<button class="btn small ghost" data-import>Import CSV</button>' : ''}</div></div>
      ${pending ? `<p class="notice warn small mt-1">${pending} of these codes are not approved yet and cannot be used on bills. ${S.can_tax ? 'Check each against the GST portal, set the source and date, then approve it.' : 'An administrator must approve them.'}</p>` : ''}
      ${S.can_tax && pending ? '<p class="small"><button class="btn small ghost" data-approve-sel>Approve the ticked codes</button> <span class="muted">Only codes with a checked date can be approved.</span></p>' : ''}
      <div class="mt-1">${table([
        ...(S.can_tax ? [{ label: '', html: (c) => (c.approved ? '' : `<input type="checkbox" data-tick="${esc(c.id)}" aria-label="Tick ${esc(c.code)}" ${c.verified_on ? '' : 'disabled'}>`) }] : []),
        { label: 'Code', html: (c) => `${S.can_tax ? `<button class="link strong" data-edit="${esc(c.id)}">${esc(c.code)}</button>` : `<strong>${esc(c.code)}</strong>`}<div class="small muted">${c.kind.toUpperCase()}${c.active ? '' : ' · not used'}</div>` },
        { label: 'Description', html: (c) => `${esc(c.description)}${c.note ? `<div class="small muted">${esc(c.note)}</div>` : ''}` },
        { label: 'Treatment', html: (c) => esc(treatmentLabel(c.treatment)) },
        { label: 'GST', html: (c) => (c.treatment !== 'taxable' ? '—' : c.rate == null ? '<span class="muted">per bill</span>' : `${c.rate}%`) },
        { label: 'Source / checked', html: (c) => `<span class="small">${esc(c.source)}</span><div class="small">${c.verified_on ? esc(fmtDate(c.verified_on, { dateStyle: 'medium' })) : '<span class="badge warn">Not checked</span>'}</div>` },
        { label: 'Approval', html: (c) => (c.approved ? `<span class="badge success">Approved</span><div class="small muted">${esc(c.approved_by || '')} ${esc(fmtDate(c.approved_at, { dateStyle: 'medium' }))}</div>` : '<span class="badge warn">Needs approval</span>') },
      ], codes, { empty: 'No codes match. Search the GST portal, then add the code with its source.' })}</div>`;
    el._codes = codes;
  };
  let t;
  el.oninput = (e) => { const k = e.target.dataset.f; if (k === 'q') { f.q = e.target.value; clearTimeout(t); t = setTimeout(() => draw().then(() => { const i = $('[data-f=q]', el); i.focus(); i.setSelectionRange(i.value.length, i.value.length); }).catch(showError), 300); } };
  el.onchange = (e) => { const k = e.target.dataset.f; if (k === 'kind' || k === 'approval') { f[k] = e.target.value; draw().catch(showError); } };
  el.onclick = async (e) => {
    try {
      if (e.target.closest('[data-add]')) { await codeForm({}); await draw(); }
      if (e.target.closest('[data-find]')) { await findCode(f.q); await draw(); }
      const ed = e.target.closest('[data-edit]'); if (ed) { await codeForm(el._codes.find((c) => c.id === ed.dataset.edit)); await draw(); }
      if (e.target.closest('[data-import]')) importCodes(() => draw().catch(showError));
      if (e.target.closest('[data-approve-sel]')) {
        const ids = $$('[data-tick]:checked', el).map((x) => x.dataset.tick);
        if (!ids.length) { toast('Tick the codes you checked first.'); return; }
        if (!(await confirmDialog(`Approve ${ids.length} code${ids.length > 1 ? 's' : ''}?`, 'You confirm each code, treatment and rate was checked against its source on the date shown. Your name is recorded with the approval.', 'Approve'))) return;
        const r = await api('code_approve', { ids }); toast(`${r.changed} approved.`, 'success'); await draw();
      }
    } catch (err) { showError(err); }
  };
  await draw();
}

/* ---------------------------------------------------------- treatments -- */
/* ------------------------------------------------- saved customers -- */
async function customersTab(el) {
  if (!S.can_create) { el.innerHTML = '<p class="muted">Saved customers are for people who prepare bills.</p>'; return; }
  let q = '';
  const draw = async () => {
    const { customers } = await api('customers', { q });
    el.innerHTML = `<div class="flex between wrap-gap"><p class="small muted">Customers saved from bills (or from their GST certificate / PAN), and details customers saved in their own account. Search a name on a new bill and their details fill in. Bills already made keep their own copy.</p>
        <div class="flex"><input type="search" class="search-input" data-cq placeholder="Name, GSTIN, PAN, email or phone" value="${esc(q)}"><button class="btn small" data-c-new>Add customer</button></div></div>
      ${table([{ label: 'Customer', html: (c) => `<button class="link strong" data-c-edit="${esc(c.id)}">${esc(c.name)}</button><div class="small muted">${esc([c.email, c.phone].filter(Boolean).join(' · '))}</div>` },
        { label: 'Saved by', html: (c) => (c.from_customer ? `<span class="badge${c.last_used_at ? ' info' : ' warn'}">The customer${c.last_used_at ? '' : ' · new'}</span>${c.checked_at ? '<div class="small muted">Checked against their document</div>' : ''}` : '<span class="small muted">CRDC</span>') },
        { label: 'GSTIN or PAN', html: (c) => (c.gstin ? esc(c.gstin) : c.pan ? `PAN ${esc(c.pan)}` : '—') }, { label: 'State', html: (c) => esc(c.state || '—') },
        { label: 'Last billed', html: (c) => (c.last_used_at ? esc(fmtDate(c.last_used_at, { dateStyle: 'medium' })) : '—') }], customers, { empty: 'No saved customers yet. Tick “Save this customer” on a bill, or add one here.' })}`;
    el._list = customers;
  };
  // Details a customer keeps in their own account: shown here and used on bills; only the customer changes them.
  const view = (c) => dialog({
    title: c.name,
    body: `<p class="small muted">Saved by the customer from their CRDC account${c.updated_at ? ` on ${esc(fmtDate(c.updated_at, { dateStyle: 'medium' }))}` : ''}. ${c.checked_at ? 'They ticked that they checked these against their GST certificate or PAN.' : 'Not confirmed against a document.'} Check the GSTIN or PAN before issuing a tax invoice.</p>
      <dl class="specs small">${[c.pan ? ['PAN', c.pan] : ['GSTIN', c.gstin], ['State', c.state], ['Address', c.address], ['Email', c.email], ['Phone', c.phone]].map(([k, v]) => `<dt>${k}</dt><dd>${esc(v || '—')}</dd>`).join('')}</dl>
      <p class="small mt-1">To use these details, search this customer on a new bill. Only the customer can change or remove them.</p>`,
    actions: [{ label: 'Close', value: null }],
  });
  const form = (c = {}) => {
    if (c.from_customer) { view(c); return; }
    panel({
      title: c.id ? c.name : 'Add a customer',
      body: `<p class="small"><button type="button" class="btn small ghost" data-c-doc>Fill from GST certificate / PAN…</button></p>
        <div class="form-grid">
        <div class="field"><label for="k1">Name *</label><input id="k1" name="name" value="${esc(c.name || '')}" maxlength="200" required></div>
        <div class="field"><label for="k2">Email</label><input id="k2" type="email" name="email" value="${esc(c.email || '')}"></div>
        <div class="field"><label for="k3">Phone</label><input id="k3" name="phone" value="${esc(c.phone || '')}" maxlength="40"></div>
        <div class="field"><label for="k4">State</label><select id="k4" name="state">${stateOptions(c.state)}</select></div>
        ${idNumberHTML('k', c, { known: !!c.id })}
        <div class="field full"><label for="k6">Address</label><textarea id="k6" name="address" rows="2" maxlength="1000">${esc(c.address || '')}</textarea></div>${pinHelperHTML('k')}</div>
        ${c.id ? '<p class="mt-1"><button type="button" class="btn small ghost danger" data-c-del>Remove from saved customers</button></p>' : ''}`,
      saveLabel: 'Save customer',
      onSave: async (dd) => {
        const v = (n) => dd.querySelector(`[name="${n}"]`).value.trim();
        await api('customer_save', { id: c.id, customer: { name: v('name'), email: v('email'), phone: v('phone'), state: v('state'), ...readIdNumber(dd), address: v('address') } });
        toast('Customer saved.', 'success'); await draw(); return true;
      },
      onOpen: (dd) => { bindIdNumber(dd); bindPinHelper(dd, { state: () => dd.querySelector('[name="state"]'), address: () => dd.querySelector('[name="address"]') }); },
    }).addEventListener('click', async (e) => {
      const dd = e.currentTarget;
      try {
        if (e.target.closest('[data-c-doc]')) {
          const { fillFromDocument } = await import('./partyfill.js');
          const v = await fillFromDocument({ title: 'Fill the customer from a document', want: ['name', 'trade_name', 'gstin', 'pan', 'state', 'address'] });
          if (v && (v.gstin || v.pan)) setIdNumber(dd, v);
          if (v) { for (const [k, val] of Object.entries({ name: v.name || v.trade_name, state: v.state, address: v.address })) { const i = dd.querySelector(`[name="${k}"]`); if (i && val) { i.value = val; i.classList.add('ocr-found'); } } }
        }
        if (e.target.closest('[data-c-del]') && await confirmDialog('Remove this saved customer?', 'Bills already made keep their details. Only the saved entry is removed.', 'Remove')) {
          await api('customer_delete', { id: c.id }); dd.close(); dd.remove(); toast('Removed.', 'success'); await draw();
        }
      } catch (err) { showError(err, $('[data-sp-status]', dd)); }
    });
  };
  let t;
  el.addEventListener('input', (e) => { if (e.target.matches('[data-cq]')) { q = e.target.value.trim(); clearTimeout(t); t = setTimeout(() => draw().then(() => { const i = $('[data-cq]', el); i.focus(); i.setSelectionRange(q.length, q.length); }).catch(showError), 300); } });
  el.addEventListener('click', (e) => {
    if (e.target.closest('[data-c-new]')) form();
    const ed = e.target.closest('[data-c-edit]'); if (ed) form(el._list.find((x) => x.id === ed.dataset.cEdit));
  });
  await draw();
}

async function treatmentsTab(el) {
  const draw = async () => {
    const { treatments, can_edit } = await api('treatments');
    S.treatments = treatments;
    el.innerHTML = `<p class="small muted">How GST applies to a bill line. Built-in treatments keep how they work; their names and printed wording can be changed. ${can_edit ? 'Add another only on verified advice (for example from your accountant).' : ''}</p>
      ${can_edit ? '<p><button class="btn small" data-t-add>Add a treatment</button></p>' : ''}
      <div class="table-wrap"><table class="data"><thead><tr><th>Treatment</th><th>Charges GST</th><th>HSN / SAC code</th><th>Printed on the bill</th><th>In use</th></tr></thead><tbody>
      ${treatments.map((t) => `<tr><td>${can_edit ? `<button class="link strong" data-t="${esc(t.key)}">${esc(t.label)}</button>` : `<strong>${esc(t.label)}</strong>`}<div class="small muted">${esc(t.help || '')}</div></td>
        <td>${t.charges_gst ? 'Yes' : 'No'}</td><td>${esc(t.code_rule)}</td><td class="small">${esc(t.note || '—')}</td><td>${t.active ? 'Yes' : 'No'}</td></tr>`).join('')}</tbody></table></div>`;
    el._t = treatments;
  };
  el.onclick = (e) => {
    const a = e.target.closest('[data-t-add]'); const o = e.target.closest('[data-t]');
    if (!a && !o) return;
    const t = o ? el._t.find((x) => x.key === o.dataset.t) : { active: true, code_rule: 'optional', sort: 50 };
    panel({
      title: t.key ? t.label : 'Add a GST treatment',
      body: `<div class="form-grid">${t.key ? '' : '<div class="field"><label for="t0">Short name *</label><input id="t0" name="key" maxlength="24" pattern="[a-z][a-z0-9_]{1,23}" placeholder="e.g. reverse_charge"></div>'}
        <div class="field"><label for="t1">Name *</label><input id="t1" name="label" value="${esc(t.label || '')}" maxlength="80"></div>
        ${t.builtin ? '' : `<label class="check full"><input type="checkbox" name="charges_gst" ${t.charges_gst ? 'checked' : ''}> GST is charged at the line’s rate</label>
          <div class="field"><label for="t2">HSN / SAC code</label><select id="t2" name="code_rule">${['required', 'optional', 'none'].map((r) => `<option ${t.code_rule === r ? 'selected' : ''}>${r}</option>`).join('')}</select></div>`}
        <div class="field full"><label for="t3">Wording printed on the bill</label><input id="t3" name="note" value="${esc(t.note || '')}" maxlength="300"></div>
        <div class="field full"><label for="t4">Help for staff</label><input id="t4" name="help" value="${esc(t.help || '')}" maxlength="500"></div>
        <div class="field"><label for="t5">Order</label><input id="t5" type="number" name="sort" value="${esc(t.sort ?? 50)}"></div>
        <label class="check full"><input type="checkbox" name="active" ${t.active ? 'checked' : ''}> In use</label></div>`,
      onSave: async (d) => {
        const v = (n) => d.querySelector(`[name="${n}"]`);
        await api('treatment_save', { key: t.key || v('key').value.trim(), label: v('label').value, note: v('note').value, help: v('help').value, sort: v('sort').value,
          active: v('active').checked, charges_gst: v('charges_gst')?.checked, code_rule: v('code_rule')?.value });
        toast('Saved.', 'success'); await draw();
      },
    });
  };
  await draw();
}

/** A small CSV reader: quoted fields, commas and new lines inside quotes, a header row. */
function parseCsv(text) {
  const rows = []; let row = []; let cell = ''; let q = false;
  for (let i = 0; i < text.length; i++) {
    const ch = text[i];
    if (q) { if (ch === '"') { if (text[i + 1] === '"') { cell += '"'; i++; } else q = false; } else cell += ch; continue; }
    if (ch === '"') q = true; else if (ch === ',') { row.push(cell); cell = ''; } else if (ch === '\n' || ch === '\r') { if (ch === '\r' && text[i + 1] === '\n') i++; row.push(cell); rows.push(row); row = []; cell = ''; } else cell += ch;
  }
  if (cell || row.length) { row.push(cell); rows.push(row); }
  const clean = rows.filter((r) => r.some((x) => x.trim()));
  if (!clean.length) return [];
  const head = clean[0].map((h) => h.trim().toLowerCase());
  const col = (...names) => head.findIndex((h) => names.some((n) => h === n || h.includes(n)));
  const ci = { code: col('hsn', 'sac', 'code'), description: col('description', 'desc'), rate: col('rate', 'gst'), note: col('note', 'remark'), verified_on: col('verified'), treatment: col('treatment') };
  if (ci.code < 0 || ci.description < 0) throw new Error('The first row must name the columns: at least “code” and “description” (and optionally “rate”, “note”, “verified_on”).');
  return clean.slice(1).map((r) => Object.fromEntries(Object.entries(ci).filter(([, i]) => i >= 0).map(([k, i]) => [k, (r[i] || '').trim()])));
}

function importCodes(reload) {
  let rows = null; let fileName = '';
  const d = panel({
    title: 'Import HSN / SAC codes from a CSV file',
    body: `<p class="small">Use a CSV with a header row: <code>code, description, rate, treatment, note</code> (treatment: taxable, nil_rated, exempt or non_gst; taxable when empty). For example, the HSN list from the GST portal saved as CSV, or a sheet from your accountant.
        Nothing is saved until you check the preview and confirm. Existing codes are matched by code (and description when a code is listed more than once). Imported or changed codes need approval before they can be used on bills.</p>
      <div class="field"><label for="f1">CSV file <span class="req" aria-hidden="true">*</span><span class="visually-hidden">(required)</span></label><input id="f1" type="file" accept=".csv,text/csv,text/plain,application/vnd.ms-excel" data-csvfile>
        <span class="hint" data-csvinfo>CSV only, up to 2 MB and 5,000 rows.</span></div>
      <div class="form-grid"><div class="field"><label for="f2">Source *</label><input id="f2" data-src maxlength="200" placeholder="e.g. GST portal HSN list, downloaded 15 Dec 2026"></div>
        <div class="field"><label for="f3">Rates verified on</label><input id="f3" type="date" data-ver><span class="hint">Leave empty if the rates still need checking.</span></div></div>
      <div data-prev></div>`,
    saveLabel: 'Check the file',
    onSave: async (dd) => {
      if (!rows) throw new Error('Choose a CSV file first');
      const body = { rows, source: $('[data-src]', dd).value.trim(), verified_on: $('[data-ver]', dd).value, file_name: fileName };
      const p = await api('codes_import', body);
      const s = p.summary;
      $('[data-prev]', dd).innerHTML = `<h3 class="form-heading">Preview</h3><p><strong>${s.added}</strong> new · <strong>${s.updated}</strong> changed · ${s.unchanged} unchanged · ${s.skipped} skipped</p>
        ${p.update.length ? `<h4>Changes</h4><ul class="small">${p.update.slice(0, 60).map((u) => `<li><strong>${esc(u.code)}</strong>: ${Object.entries(u.changes).map(([k, ch]) => `${esc(k)} ${esc(String(ch.from ?? '—'))} → ${esc(String(ch.to))}`).join('; ')}</li>`).join('')}</ul>` : ''}
        ${p.add.length ? `<h4>New codes</h4><ul class="small">${p.add.slice(0, 60).map((c) => `<li><strong>${esc(c.code)}</strong> ${esc(c.description)} ${c.rate != null ? `· ${c.rate}%` : ''}</li>`).join('')}</ul>` : ''}
        ${p.skipped.length ? `<h4>Skipped rows</h4><ul class="small">${p.skipped.slice(0, 40).map((x) => `<li>Row ${x.row + 1}: ${esc(x.reason)}</li>`).join('')}${p.skipped.length > 40 ? `<li>…and ${p.skipped.length - 40} more</li>` : ''}</ul>` : ''}
        ${s.added || s.updated ? '<button type="button" class="btn small gold" data-apply>Confirm and import</button>' : '<p class="small muted">Nothing to change.</p>'}`;
      return false;
    },
  });
  $('[data-csvfile]', d).addEventListener('change', async (e) => {
    const file = e.target.files[0]; const info = $('[data-csvinfo]', d);
    rows = null; fileName = ''; $('[data-prev]', d).innerHTML = '';
    if (!file) { info.textContent = 'CSV only, up to 2 MB and 5,000 rows.'; return; }
    const kb = Math.max(1, Math.round(file.size / 1024));
    try {
      if (!/\.csv$/i.test(file.name) && !/csv|text\/plain/i.test(file.type)) throw new Error(`“${file.name}” is not a CSV file. Save the sheet as CSV (comma separated) and choose it again.`);
      if (file.size > 2 * 1024 * 1024) throw new Error(`“${file.name}” is ${Math.round(kb / 1024 * 10) / 10} MB; the limit is 2 MB. Split it into smaller files.`);
      const text = await file.text();
      rows = parseCsv(text); fileName = file.name;
      if (!rows.length) throw new Error('The file has a header row but no codes under it.');
      if (rows.length > 5000) throw new Error(`The file has ${rows.length.toLocaleString('en-IN')} rows; import at most 5,000 at a time.`);
      const cols = Object.keys(rows[0]);
      info.innerHTML = `<strong>${esc(file.name)}</strong> · ${kb} KB · ${rows.length.toLocaleString('en-IN')} rows · columns found: ${cols.map((c) => esc(c)).join(', ')}`;
      $('[data-prev]', d).innerHTML = `<h3 class="form-heading">First rows</h3><div class="table-wrap"><table class="data admin-table small"><thead><tr><th>Row</th>${cols.map((c) => `<th>${esc(c)}</th>`).join('')}</tr></thead>
        <tbody>${rows.slice(0, 5).map((r, i) => `<tr><td>${i + 2}</td>${cols.map((c) => `<td>${esc(r[c] || '')}</td>`).join('')}</tr>`).join('')}</tbody></table></div>
        <p class="small muted">Press “Check the file” to see what would be added or changed. Nothing is saved yet.</p>`;
      $('[data-sp-status]', d).textContent = '';
    } catch (err) { rows = null; fileName = ''; e.target.value = ''; info.textContent = 'CSV only, up to 2 MB and 5,000 rows.'; showError(err, $('[data-sp-status]', d)); }
  });
  d.addEventListener('click', async (e) => {
    const go = e.target.closest('[data-apply]'); if (!go) return;
    if (go.disabled) return;
    go.disabled = true; go.textContent = 'Importing…';   // one tap, one import
    try {
      const r = await api('codes_import', { rows, source: $('[data-src]', d).value.trim(), verified_on: $('[data-ver]', d).value, file_name: fileName, apply: true });
      toast(`Imported: ${r.summary.added} new, ${r.summary.updated} changed.`, 'success'); d.close(); d.remove(); reload();
    } catch (err) { go.disabled = false; go.textContent = 'Confirm and import'; showError(err, $('[data-sp-status]', d)); }
  });
}

async function importsTab(el) {
  const { imports } = await api('imports');
  el.innerHTML = table([
    { label: 'When', html: (i) => esc(fmtDate(i.at, { dateStyle: 'medium', timeStyle: 'short' })) },
    { label: 'File & source', html: (i) => `${esc(i.file_name || '—')}<div class="small muted">${esc(i.source)}</div>` },
    { label: 'Result', html: (i) => `${i.added} new · ${i.updated} changed · ${i.unchanged} unchanged${i.skipped ? ` · ${i.skipped} skipped` : ''}` },
    { label: 'Verified', html: (i) => esc(i.verified_on ? fmtDate(i.verified_on, { dateStyle: 'medium' }) : '—') },
    { label: 'By', html: (i) => esc(i.by || '') },
  ], imports, { empty: 'No imports yet. The starter list came with the website.' });
}

/* -------------------------------------------------------------- render -- */
export async function render() {
  const root = area();
  S = await taxSettings(true);
  const want = new URLSearchParams(location.search).get('tab') || 'bills';
  const tab = TABS.some(([k]) => k === want) ? want : 'bills';
  root.innerHTML = `<nav class="admin-tabs" aria-label="GST & Invoice">${TABS.map(([k, l]) => `<a href="?tab=${k}" data-tab="${k}" class="${k === tab ? 'is-active' : ''}">${esc(l)}</a>`).join('')}</nav>
    <p class="small muted">${S.registered ? `CRDC GSTIN <strong>${esc(S.gstin)}</strong> · ${esc(S.state)}. GST tax invoices are issued by someone who approves tax details.`
      : `CRDC’s GSTIN is not saved yet${S.state ? ` (state: ${esc(S.state)})` : ''}, so every bill line is “Supplier not registered” and no GST is charged. ${S.is_admin ? `Add the GSTIN in <a href="${url('admin/settings.html#bills')}">Settings &gt; Bills</a> when it arrives.` : ''}`}</p>
    <div data-tab-body></div>`;
  $$('[data-tab]', root).forEach((a) => { a.onclick = (e) => { e.preventDefault(); history.replaceState(null, '', `?tab=${a.dataset.tab}`); render().catch(showError); }; });
  const body = $('[data-tab-body]', root);
  if (tab === 'codes') await codesTab(body);
  else if (tab === 'customers') await customersTab(body);
  else if (tab === 'imports') await importsTab(body);
  else if (tab === 'treatments') await treatmentsTab(body);
  else if (tab === 'doctypes') { loadBillCss(); const { docTypesTab } = await import('./billdocs.js'); await docTypesTab(body, S.is_admin); }
  else if (tab === 'designs') { loadBillCss(); const { designerTab } = await import('./billdesigner.js'); await designerTab(body); }
  else await billsTab(body);
}
