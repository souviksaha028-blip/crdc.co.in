// FILE #732 · GST & Invoice: GST tax invoices, non-GST bills, HSN/SAC codes and code imports · see docs/FILE-MAP.md
/* ==========================================================================
   CRDC Admin — GST & Invoice
   - Bills: the type is chosen first (GST tax invoice or non-GST bill) and never changes.
     Drafts can be edited; issuing gives the next number and freezes the bill. Issued bills
     can be printed, copied or (administrator) cancelled, never edited or deleted.
   - HSN/SAC codes: grouped by rate, each with where it came from and when it was verified.
     The administrator adds or edits codes and imports a CSV (preview first, then confirm).
   Totals shown here are a preview: the server (api/lib/Bills.php) recalculates everything.
   ========================================================================== */
import { $, $$, esc, url, money, fmtDate, toast, showError, dialog, confirmDialog } from '../components.js';
import { invoke } from '../database.js';
import { ctx, area } from './shell.js';
import { table, panel } from './ui.js';
import { gstBreakup, UNITS } from '../hsn.js';
import { billHTML, KIND_LABEL, STATUS_LABEL } from '../bills.js';

const api = (action, body = {}) => invoke('bills', { action, ...body });
const TABS = [['bills', 'Bills'], ['codes', 'HSN / SAC codes'], ['imports', 'Code imports']];
const STATUS_TONE = { draft: 'warn', issued: 'success', cancelled: 'danger' };
const pill = (s) => `<span class="badge ${STATUS_TONE[s] || 'info'}">${esc(STATUS_LABEL[s] || s)}</span>`;
const rupees = (p) => (p == null || p === '' ? '' : String(+(Number(p) / 100).toFixed(2)));
const paise = (v) => Math.round((Number(String(v || '').replace(/[,₹\s]/g, '')) || 0) * 100);
let S = null; // settings from the server: registered, gstin, state, states, rates, can_create, can_issue, is_admin, today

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
        { label: 'Customer', html: (b) => `${esc(b.customer?.name || '—')}${b.customer?.gstin ? `<div class="small muted">GSTIN ${esc(b.customer.gstin)}</div>` : ''}` },
        { label: 'Date', html: (b) => esc(fmtDate(b.bill_date, { dateStyle: 'medium' })) },
        { label: 'Total', cls: 'r', html: (b) => money(b.total_paise) },
        { label: 'Status', html: (b) => pill(b.status) },
      ], bills, { empty: f.status || f.kind || f.q ? 'No bills match.' : 'No bills yet. Start with “New bill”.', rowAttr: (b) => `data-open="${esc(b.id)}" class="row-link"` })}</div>`;
  };
  el.onchange = (e) => { const k = e.target.dataset.f; if (k) { f[k] = e.target.value; draw().catch(showError); } };
  el.onclick = async (e) => {
    try {
      if (e.target.closest('[data-new]')) await newBill(() => draw().catch(showError));
      const o = e.target.closest('[data-open]'); if (o) await openBill(o.dataset.open, () => draw().catch(showError));
    } catch (err) { showError(err); }
  };
  await draw();
}

/** Step 1: the bill type, chosen before anything else. */
async function newBill(reload) {
  const kind = await dialog({
    title: 'New bill: taxable or non-taxable?',
    body: `<div class="bill-kinds">
      <label class="bill-kind"><input type="radio" name="bk" value="gst" ${S.registered ? 'checked' : ''}><strong>Taxable bill <span class="small muted">(GST tax invoice)</span></strong>
        <span>HSN/SAC and GST rate on every line; CGST + SGST or IGST from the place of supply.</span>
        ${S.registered ? `<span class="small muted">CRDC GSTIN ${esc(S.gstin)} · ${esc(S.state)}</span>` : '<span class="small warn-text">CRDC’s GSTIN is not saved yet: you can prepare a draft, but it can only be issued once the GSTIN is added in Settings &gt; Bills.</span>'}</label>
      <label class="bill-kind"><input type="radio" name="bk" value="non_gst" ${S.registered ? '' : 'checked'}><strong>Non-taxable bill <span class="small muted">(no GST)</span></strong>
        <span>No GST is charged. ${S.registered ? 'Printed as a “Bill of Supply”.' : 'Printed as a “Bill” that says CRDC is not registered under GST.'}</span></label></div>
      <p class="small muted">The type cannot be changed later. To switch, make a new bill.</p>`,
    actions: [{ label: 'Cancel', value: null, ghost: true }, { label: 'Continue', collect: (d) => $('input[name=bk]:checked', d)?.value || null }],
  });
  if (!kind) return;
  editor({ kind, status: 'draft', bill_date: S.today, customer: { state: '' }, place_of_supply: '', price_mode: 'exclusive', items: [{ qty: 1 }], discount_paise: 0 }, reload);
}

/* -------------------------------------------------------------- editor -- */
const lineRow = (i, gst) => `<tr class="bl-line">
  <td><input class="bl-label" value="${esc(i.label || '')}" placeholder="Description" maxlength="300" aria-label="Description"><textarea class="bl-details" rows="1" placeholder="Details (optional)" maxlength="2000" aria-label="Details">${esc(i.details || '')}</textarea></td>
  <td><span class="bl-code"><input class="bl-hsn" value="${esc(i.hsn || '')}" inputmode="numeric" maxlength="8" placeholder="${gst ? 'HSN/SAC' : 'optional'}" aria-label="HSN or SAC code"><button type="button" class="hsn-btn" data-find aria-label="Find a code">▾</button></span></td>
  <td><input class="bl-qty" type="number" min="0" step="any" value="${esc(i.qty ?? 1)}" aria-label="Quantity"></td>
  <td><input class="bl-unit" list="bl-units" value="${esc(i.unit || '')}" maxlength="20" aria-label="Unit"></td>
  <td><input class="bl-rate" inputmode="decimal" value="${esc(rupees(i.rate_paise))}" placeholder="0.00" aria-label="Rate in rupees"></td>
  <td><input class="bl-disc" type="number" min="0" max="100" step="any" value="${esc(i.discount_percent ? i.discount_percent : '')}" placeholder="0" aria-label="Line discount in percent"></td>
  ${gst ? `<td><select class="bl-gst" aria-label="GST rate"><option value="">—</option>${S.rates.map((r) => `<option value="${r}" ${i.gst_rate != null && Number(i.gst_rate) === r ? 'selected' : ''}>${r}%</option>`).join('')}</select></td>` : ''}
  <td class="r bl-amt">—</td><td><button type="button" data-rm aria-label="Remove line" title="Remove line">✕</button></td></tr>`;

function editor(b, reload) {
  const gst = b.kind === 'gst';
  const c = b.customer || {};
  const ship = b.ship_to || {};
  const body = `<div class="draft-bar">${pill('draft')} <strong>${esc(KIND_LABEL[b.kind])}</strong>${b.id ? '' : ' <span class="small muted">· not saved yet</span>'}</div>
    ${gst && !S.registered ? '<div class="notice warn">CRDC’s GSTIN is not saved yet. This draft can be saved now and issued once the GSTIN and state are in Settings &gt; Bills.</div>' : ''}
    <div class="form-grid">
      <div class="field"><label for="bd">Bill date</label><input id="bd" type="date" name="bill_date" value="${esc(b.bill_date || S.today)}" max="${esc(S.today)}"></div>
      <div class="field"><label for="dd">Due date (optional)</label><input id="dd" type="date" name="due_date" value="${esc(b.due_date || '')}"></div>
    </div>
    <h3 class="form-heading">Bill to</h3>
    <div class="form-grid">
      <div class="field"><label for="cn">Name *</label><input id="cn" name="c_name" value="${esc(c.name || '')}" maxlength="200" required></div>
      <div class="field"><label for="ce">Email</label><input id="ce" type="email" name="c_email" value="${esc(c.email || '')}"><span class="hint">If it matches a CRDC account, the issued bill appears in that account.</span></div>
      <div class="field"><label for="cp">Phone</label><input id="cp" name="c_phone" value="${esc(c.phone || '')}" maxlength="40"></div>
      <div class="field"><label for="cs">State</label><select id="cs" name="c_state">${stateOptions(c.state)}</select></div>
      <div class="field full"><label for="ca">Address</label><textarea id="ca" name="c_address" rows="2" maxlength="1000">${esc(c.address || '')}</textarea></div>
      ${gst ? `<div class="field"><label for="cg">Customer GSTIN (business customers)</label><input id="cg" name="c_gstin" value="${esc(c.gstin || '')}" maxlength="15" style="text-transform:uppercase"></div>` : ''}
    </div>
    <details class="mt-1" ${ship.address ? 'open' : ''}><summary class="small">Ship to a different address</summary><div class="form-grid mt-1">
      <div class="field"><label for="sn">Name</label><input id="sn" name="s_name" value="${esc(ship.name || '')}"></div>
      <div class="field"><label for="ss">State</label><select id="ss" name="s_state">${stateOptions(ship.state)}</select></div>
      <div class="field full"><label for="sa">Address</label><textarea id="sa" name="s_address" rows="2">${esc(ship.address || '')}</textarea></div></div></details>
    <h3 class="form-heading">Supply</h3>
    <div class="form-grid">
      <div class="field"><label for="pos">Place of supply${gst ? ' *' : ''}</label><select id="pos" name="place_of_supply">${stateOptions(b.place_of_supply, gst ? 'Choose…' : 'Not needed')}</select>
        <span class="hint" data-taxline></span></div>
      ${gst ? `<div class="field"><label for="pm">Prices</label><select id="pm" name="price_mode"><option value="exclusive" ${b.price_mode !== 'inclusive' ? 'selected' : ''}>GST added on top of the rates</option><option value="inclusive" ${b.price_mode === 'inclusive' ? 'selected' : ''}>Rates already include GST</option></select></div>` : ''}
    </div>
    <h3 class="form-heading">Lines</h3>
    <div class="table-wrap"><table class="data bl-table"><thead><tr><th>Description</th><th>HSN / SAC</th><th>Qty</th><th>Unit</th><th>Rate (₹)</th><th title="Discount on this line">Disc. %</th>${gst ? '<th class="bl-g">GST</th>' : ''}<th class="r bl-a">Amount</th><th></th></tr></thead>
      <tbody data-lines>${(b.items?.length ? b.items : [{ qty: 1 }]).map((i) => lineRow(i, gst)).join('')}</tbody></table></div>
    <datalist id="bl-units">${UNITS.map((u) => `<option value="${esc(u)}">`).join('')}</datalist>
    <button type="button" class="btn small ghost mt-1" data-add>Add line</button>
    <div class="form-grid mt-2">
      <div class="field"><label for="disc">Discount (₹, before tax)</label><input id="disc" name="discount" inputmode="decimal" value="${esc(rupees(b.discount_paise) || '')}"></div>
      <div class="field full"><label for="nt">Notes on the bill</label><textarea id="nt" name="notes" rows="2" maxlength="4000">${esc(b.notes || '')}</textarea></div>
    </div>
    <div class="bl-totals" data-totals></div>`;

  const d = panel({
    title: b.id ? 'Edit draft bill' : `New ${KIND_LABEL[b.kind].toLowerCase()}`,
    body,
    saveLabel: 'Save draft',
    extra: `${b.id ? '<button type="button" class="btn small ghost danger" data-del>Delete draft</button>' : ''}
      ${(gst ? S.is_admin : S.can_issue) ? '<button type="button" class="btn small gold" data-issue>Save & issue</button>' : ''}`,
    onSave: async (dd) => { const r = await api('save', collect(dd)); b = r.bill; toast('Draft saved.', 'success'); reload(); return true; },
  });
  d.classList.add('wide');
  const collect = (dd) => {
    const v = (n) => (dd.querySelector(`[name="${n}"]`)?.value || '').trim();
    return {
      id: b.id || undefined, kind: b.kind, bill_date: v('bill_date'), due_date: v('due_date') || null,
      customer: { name: v('c_name'), email: v('c_email'), phone: v('c_phone'), state: v('c_state'), address: v('c_address'), gstin: v('c_gstin').toUpperCase() },
      ship_to: v('s_address') ? { name: v('s_name'), state: v('s_state'), address: v('s_address') } : null,
      place_of_supply: v('place_of_supply'), price_mode: v('price_mode') || 'exclusive', discount_paise: paise(v('discount')), notes: v('notes'),
      items: $$('.bl-line', dd).map((tr) => ({
        label: $('.bl-label', tr).value.trim(), details: $('.bl-details', tr).value.trim(), hsn: $('.bl-hsn', tr).value.trim(),
        qty: Number($('.bl-qty', tr).value) || 0, unit: $('.bl-unit', tr).value.trim(), rate_paise: paise($('.bl-rate', tr).value),
        discount_percent: Math.min(100, Math.max(0, Number($('.bl-disc', tr).value) || 0)),
        gst_rate: gst && $('.bl-gst', tr).value !== '' ? Number($('.bl-gst', tr).value) : null,
      })).filter((i) => i.label || i.rate_paise || i.hsn),
    };
  };
  const recalc = () => {
    const x = collect(d);
    const lineAmt = (q, r, dp) => { const g = Math.round(q * r); return g - Math.round(g * (dp || 0) / 100); };   // as Bills.php
    const items = x.items.map((i) => ({ ...i, amount_paise: lineAmt(i.qty, i.rate_paise, i.discount_percent) }));
    $$('.bl-line', d).forEach((tr) => { const q = Number($('.bl-qty', tr).value) || 0; const r = paise($('.bl-rate', tr).value); $('.bl-amt', tr).textContent = r ? money(lineAmt(q, r, Number($('.bl-disc', tr).value) || 0)) : '—'; });
    const g = gstBreakup({ items, discount_paise: x.discount_paise, mode: gst ? x.price_mode : 'none', supplyState: x.place_of_supply, homeState: S.state || '' });
    const total = Math.round(g.total / 100) * 100;
    const inter = gst && x.place_of_supply && S.state && x.place_of_supply !== S.state;
    $('[data-taxline]', d).textContent = !gst ? '' : !x.place_of_supply ? 'Decides CGST + SGST or IGST.' : !S.state ? 'Set CRDC’s state in Settings > Bills.' : inter ? `Outside ${S.state}: IGST.` : `Within ${S.state}: CGST + SGST.`;
    const rows = [['Sub-total', g.sub]];
    if (g.disc) rows.push(['Discount', -g.disc]);
    if (gst) { rows.push(['Taxable value', g.taxable]); if (inter) rows.push(['IGST', g.igst]); else rows.push(['CGST', g.cgst], ['SGST', g.sgst]); }
    if (total !== g.total) rows.push(['Round off', total - g.total]);
    $('[data-totals]', d).innerHTML = `<table class="tb-totals">${rows.map(([l, p]) => `<tr><td>${esc(l)}</td><td class="r">${p < 0 ? '− ' : ''}${money(Math.abs(p))}</td></tr>`).join('')}
      <tr class="grand"><td>Total</td><td class="r">${money(total)}</td></tr></table><p class="small muted">Preview. The server works out the final figures when you save.</p>`;
  };
  // A new bill starts with the customer's state, or CRDC's own state, as the place of supply.
  const cs = $('[name=c_state]', d); const pos = $('[name=place_of_supply]', d);
  if (!b.place_of_supply && gst && S.state) pos.value = S.state;
  cs.addEventListener('change', () => { if (gst && cs.value) pos.value = cs.value; recalc(); });
  d.addEventListener('input', recalc);
  d.addEventListener('change', recalc);
  d.addEventListener('click', async (e) => {
    try {
      if (e.target.closest('[data-add]')) { $('[data-lines]', d).insertAdjacentHTML('beforeend', lineRow({ qty: 1 }, gst)); $$('.bl-label', d).at(-1).focus(); recalc(); }
      const rm = e.target.closest('[data-rm]'); if (rm) { rm.closest('tr').remove(); if (!$$('.bl-line', d).length) $('[data-lines]', d).insertAdjacentHTML('beforeend', lineRow({ qty: 1 }, gst)); recalc(); }
      const fd = e.target.closest('[data-find]'); if (fd) { const tr = fd.closest('tr'); const c2 = await findCode($('.bl-hsn', tr).value || $('.bl-label', tr).value); if (c2) {
        $('.bl-hsn', tr).value = c2.code; if (gst && c2.rate != null) $('.bl-gst', tr).value = String(c2.rate); if (!$('.bl-label', tr).value.trim()) $('.bl-label', tr).value = c2.description; recalc(); } }
      if (e.target.closest('[data-del]') && await confirmDialog('Delete this draft?', 'Drafts have no number yet, so nothing is lost from the bill series.', 'Delete')) {
        await api('delete', { id: b.id }); toast('Draft deleted.', 'success'); d.close(); d.remove(); reload();
      }
      if (e.target.closest('[data-issue]')) {
        const ok = await confirmDialog(`Issue this ${KIND_LABEL[b.kind].toLowerCase()}?`, 'It gets the next number in the series and can no longer be edited or deleted. Mistakes are fixed by cancelling it and issuing a new one.', 'Issue');
        if (!ok) return;
        const saved = (await api('save', collect(d))).bill;
        const r = await api('issue', { id: saved.id });
        toast(`Issued ${r.bill.number}.`, 'success'); d.close(); d.remove(); reload(); viewBill(r.bill, reload);
      }
    } catch (err) { showError(err, $('[data-sp-status]', d)); }
  });
  recalc();
}

/** Search the code table: results grouped by rate, each with its source and verified date. */
async function findCode(q0 = '') {
  return new Promise((resolve) => {
    let done = false;
    const finish = (v) => { if (!done) { done = true; resolve(v); } };
    dialog({
      title: 'Find an HSN / SAC code',
      body: `<div class="flex"><input type="search" class="search-input" data-cq placeholder="Code or words: painting, restoration, pigment…" value="${esc(/^\d+$/.test(q0) ? q0 : '')}">
        <select data-ck aria-label="Goods or services"><option value="">Goods and services</option><option value="hsn">Goods (HSN)</option><option value="sac">Services (SAC)</option></select></div>
        <div class="code-results mt-1" data-cr><p class="muted small">Loading…</p></div>
        <p class="small muted mt-1">Rates are only as good as their source. Check the verified date, and confirm with your accountant.</p>`,
      actions: [{ label: 'Close', value: null, ghost: true }],
    }).then(() => finish(null));
    const dlg = [...document.querySelectorAll('dialog.modal')].at(-1);
    let codes = [];
    const draw = async () => {
      ({ codes } = await api('codes', { q: $('[data-cq]', dlg).value, kind: $('[data-ck]', dlg).value }));
      const groups = {};
      codes.forEach((c, n) => { (groups[c.rate == null ? 'choose' : c.rate] ||= []).push([c, n]); });
      $('[data-cr]', dlg).innerHTML = codes.length ? Object.entries(groups).map(([r, list]) => `<h4 class="code-group">${r === 'choose' ? 'Rate to choose on the bill' : `${r}% GST`}</h4>
        ${list.map(([c, n]) => `<button type="button" class="code-o" data-pick="${n}"><span class="code-top"><strong>${esc(c.code)}</strong><span class="badge ${c.kind === 'sac' ? 'info' : ''}">${c.kind.toUpperCase()}</span></span>
          <span class="code-desc">${esc(c.description)}</span>${c.note ? `<small>${esc(c.note)}</small>` : ''}
          <small class="muted">${esc(c.source)} · ${c.verified_on ? `verified ${esc(fmtDate(c.verified_on, { dateStyle: 'medium' }))}` : '<span class="warn-text">not yet verified</span>'}</small></button>`).join('')}`).join('')
        : '<p class="muted small">No code matches. You can type any 4–8 digit code on the line yourself; check it on the GST portal.</p>';
    };
    let t;
    dlg.addEventListener('input', () => { clearTimeout(t); t = setTimeout(() => draw().catch(showError), 250); });
    dlg.addEventListener('change', () => draw().catch(showError));
    dlg.addEventListener('click', (e) => { const p = e.target.closest('[data-pick]'); if (p) { finish(codes[+p.dataset.pick]); dlg.close(); dlg.remove(); } });
    draw().catch(showError);
  });
}

/* ---------------------------------------------------------- view bill -- */
async function openBill(id, reload) {
  const { bill } = await api('get', { id });
  if (bill.status === 'draft' && S.can_create) return editor(bill, reload);
  viewBill(bill, reload);
}

function viewBill(b, reload) {
  loadBillCss();
  const d = panel({
    title: `${KIND_LABEL[b.kind]} ${b.number || '(draft)'}`,
    body: `<div class="draft-bar">${pill(b.status)} <span class="small">${b.issued_at ? `Issued ${esc(fmtDate(b.issued_at, { dateStyle: 'medium', timeStyle: 'short' }))}` : ''}${b.cancelled_at ? ` · cancelled ${esc(fmtDate(b.cancelled_at, { dateStyle: 'medium' }))}` : ''}</span></div>
      ${b.status === 'issued' ? '<p class="small muted">Issued bills are frozen: they cannot be edited or deleted. To correct one, cancel it and issue a new bill.</p>' : ''}
      <div class="invoice bill-preview">${billHTML(b)}</div>
      ${b.history?.length ? `<h3 class="form-heading">History</h3><ol class="plain small">${b.history.map((h) => `<li><strong>${esc(h.action.replace('bill.', '').replace('_', ' '))}</strong> · ${esc(h.by || '')} · <span class="muted">${esc(fmtDate(h.at, { dateStyle: 'medium', timeStyle: 'short' }))}</span></li>`).join('')}</ol>` : ''}`,
    extra: `${b.status !== 'draft' ? `<a class="btn small" href="${url('customer/invoice.html?bill=' + b.id)}" target="_blank">Print / PDF ↗</a>` : ''}
      ${S.can_create ? '<button type="button" class="btn small ghost" data-copy>Make a copy</button>' : ''}
      ${S.is_admin && b.status === 'issued' ? '<button type="button" class="btn small ghost danger" data-cancel>Cancel bill</button>' : ''}`,
  });
  d.classList.add('wide');
  $$('.sp-foot .btn[data-close]', d).forEach((x) => { x.textContent = 'Close'; });
  d.addEventListener('click', async (e) => {
    try {
      if (e.target.closest('[data-copy]')) { const r = await api('duplicate', { id: b.id }); toast('Copied to a new draft.', 'success'); d.close(); d.remove(); reload(); editor(r.bill, reload); }
      if (e.target.closest('[data-cancel]')) {
        const v = await dialog({ title: `Cancel ${b.number}?`, body: '<p>The bill keeps its number and stays in the records, marked cancelled. This cannot be undone.</p><div class="field"><label for="cr">Reason *</label><input id="cr" data-cr maxlength="500"></div>',
          actions: [{ label: 'Keep it', value: null, ghost: true }, { label: 'Cancel bill', collect: (x) => ({ reason: $('[data-cr]', x).value.trim() }) }] });
        if (!v) return;
        await api('cancel', { id: b.id, reason: v.reason }); toast('Bill cancelled.', 'success'); d.close(); d.remove(); reload();
      }
    } catch (err) { showError(err, $('[data-sp-status]', d)); }
  });
}

/* --------------------------------------------------------------- codes -- */
async function codesTab(el) {
  const f = { q: '', kind: '' };
  const draw = async () => {
    const { codes } = await api('codes', { ...f, all: S.is_admin ? 1 : 0 });
    const unverified = codes.filter((c) => !c.verified_on).length;
    el.innerHTML = `<div class="flex between wrap-gap"><div class="flex"><input type="search" class="search-input" placeholder="Code or words" data-f="q" value="${esc(f.q)}">
        <select data-f="kind" aria-label="Goods or services"><option value="">Goods and services</option><option value="hsn" ${f.kind === 'hsn' ? 'selected' : ''}>Goods (HSN)</option><option value="sac" ${f.kind === 'sac' ? 'selected' : ''}>Services (SAC)</option></select></div>
        ${S.is_admin ? '<div class="flex"><button class="btn small ghost" data-import>Import CSV</button><button class="btn small" data-add>Add code</button></div>' : ''}</div>
      ${unverified ? `<p class="notice warn small mt-1">${unverified} of these codes have no verified date yet. Their rates are suggestions: confirm them with your accountant${S.is_admin ? ', then open each code and set the date' : ''}.</p>` : ''}
      <div class="mt-1">${table([
        { label: 'Code', html: (c) => `${S.is_admin ? `<button class="link strong" data-edit="${esc(c.id)}">${esc(c.code)}</button>` : `<strong>${esc(c.code)}</strong>`}<div class="small muted">${c.kind.toUpperCase()}${c.active ? '' : ' · not used'}</div>` },
        { label: 'Description', html: (c) => `${esc(c.description)}${c.note ? `<div class="small muted">${esc(c.note)}</div>` : ''}` },
        { label: 'GST', html: (c) => (c.rate == null ? '<span class="muted">choose</span>' : `${c.rate}%`) },
        { label: 'Source', html: (c) => `<span class="small">${esc(c.source)}</span>` },
        { label: 'Verified', html: (c) => (c.verified_on ? esc(fmtDate(c.verified_on, { dateStyle: 'medium' })) : '<span class="badge warn">Not yet</span>') },
      ], codes, { empty: 'No codes match.' })}</div>`;
    el._codes = codes;
  };
  let t;
  el.oninput = (e) => { const k = e.target.dataset.f; if (k === 'q') { f.q = e.target.value; clearTimeout(t); t = setTimeout(() => draw().then(() => { const i = $('[data-f=q]', el); i.focus(); i.setSelectionRange(i.value.length, i.value.length); }).catch(showError), 300); } };
  el.onchange = (e) => { if (e.target.dataset.f === 'kind') { f.kind = e.target.value; draw().catch(showError); } };
  el.onclick = (e) => {
    if (e.target.closest('[data-add]')) codePanel({}, () => draw().catch(showError));
    const ed = e.target.closest('[data-edit]'); if (ed) codePanel(el._codes.find((c) => c.id === ed.dataset.edit), () => draw().catch(showError));
    if (e.target.closest('[data-import]')) importCodes(() => draw().catch(showError));
  };
  await draw();
}

function codePanel(c, reload) {
  panel({
    title: c.id ? `Code ${c.code}` : 'Add an HSN / SAC code',
    body: `<div class="form-grid">
      <div class="field"><label for="k1">Code *</label><input id="k1" name="code" value="${esc(c.code || '')}" inputmode="numeric" maxlength="8" required><span class="hint">4–8 digits. Codes starting with 99 are services (SAC).</span></div>
      <div class="field"><label for="k2">GST rate</label><select id="k2" name="rate"><option value="">Choose on each bill</option>${S.rates.map((r) => `<option value="${r}" ${c.rate != null && Number(c.rate) === r ? 'selected' : ''}>${r}%</option>`).join('')}</select></div>
      <div class="field full"><label for="k3">Description *</label><textarea id="k3" name="description" rows="2" maxlength="500" required>${esc(c.description || '')}</textarea></div>
      <div class="field full"><label for="k4">Note</label><input id="k4" name="note" value="${esc(c.note || '')}" maxlength="300"></div>
      <div class="field"><label for="k5">Source</label><input id="k5" name="source" value="${esc(c.source || '')}" maxlength="200" placeholder="e.g. CBIC rate notification, accountant"></div>
      <div class="field"><label for="k6">Verified on</label><input id="k6" type="date" name="verified_on" value="${esc(c.verified_on || '')}"><span class="hint">The date you or your accountant confirmed this rate.</span></div>
      <label class="check full"><input type="checkbox" name="active" ${c.active === false ? '' : 'checked'}> Offer this code on bills</label></div>`,
    onSave: async (d) => {
      const v = (n) => d.querySelector(`[name="${n}"]`).value.trim();
      await api('code_save', { id: c.id, code: v('code'), rate: v('rate'), description: v('description'), note: v('note'), source: v('source'), verified_on: v('verified_on'), active: d.querySelector('[name=active]').checked });
      toast('Code saved.', 'success'); reload();
    },
  });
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
  const ci = { code: col('hsn', 'sac', 'code'), description: col('description', 'desc'), rate: col('rate', 'gst'), note: col('note', 'remark'), verified_on: col('verified') };
  if (ci.code < 0 || ci.description < 0) throw new Error('The first row must name the columns: at least “code” and “description” (and optionally “rate”, “note”, “verified_on”).');
  return clean.slice(1).map((r) => Object.fromEntries(Object.entries(ci).filter(([, i]) => i >= 0).map(([k, i]) => [k, (r[i] || '').trim()])));
}

function importCodes(reload) {
  let rows = null; let fileName = '';
  const d = panel({
    title: 'Import HSN / SAC codes from a CSV file',
    body: `<p class="small">Use a CSV with a header row: <code>code, description, rate, note</code>. For example, the HSN list from the GST portal saved as CSV, or a sheet from your accountant.
        Nothing is saved until you check the preview and confirm. Existing codes are matched by code (and description when a code is listed more than once).</p>
      <div class="field"><label for="f1">CSV file *</label><input id="f1" type="file" accept=".csv,text/csv" data-file></div>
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
        ${p.skipped.length ? `<h4>Skipped rows</h4><ul class="small">${p.skipped.slice(0, 40).map((x) => `<li>${esc(x.reason)}</li>`).join('')}</ul>` : ''}
        ${s.added || s.updated ? '<button type="button" class="btn small gold" data-apply>Confirm and import</button>' : '<p class="small muted">Nothing to change.</p>'}`;
      return false;
    },
  });
  $('[data-file]', d).addEventListener('change', async (e) => {
    const file = e.target.files[0]; if (!file) return;
    fileName = file.name; $('[data-prev]', d).innerHTML = '';
    try { rows = parseCsv(await file.text()); toast(`${rows.length} rows read.`); } catch (err) { rows = null; showError(err, $('[data-sp-status]', d)); }
  });
  d.addEventListener('click', async (e) => {
    if (!e.target.closest('[data-apply]')) return;
    try {
      const r = await api('codes_import', { rows, source: $('[data-src]', d).value.trim(), verified_on: $('[data-ver]', d).value, file_name: fileName, apply: true });
      toast(`Imported: ${r.summary.added} new, ${r.summary.updated} changed.`, 'success'); d.close(); d.remove(); reload();
    } catch (err) { showError(err, $('[data-sp-status]', d)); }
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
  S = await api('settings');
  const want = new URLSearchParams(location.search).get('tab') || 'bills';
  const tab = TABS.some(([k]) => k === want) ? want : 'bills';
  root.innerHTML = `<nav class="admin-tabs" aria-label="GST & Invoice">${TABS.map(([k, l]) => `<a href="?tab=${k}" data-tab="${k}" class="${k === tab ? 'is-active' : ''}">${esc(l)}</a>`).join('')}</nav>
    <p class="small muted">${S.registered ? `CRDC GSTIN <strong>${esc(S.gstin)}</strong> · ${esc(S.state)}. GST tax invoices are issued by the administrator.`
      : `CRDC’s GSTIN is not saved yet${S.state ? ` (state: ${esc(S.state)})` : ''}, so only non-GST bills can be issued. ${S.is_admin ? `Add it in <a href="${url('admin/settings.html#bills')}">Settings &gt; Bills</a> when it arrives.` : ''}`}</p>
    <div data-tab-body></div>`;
  $$('[data-tab]', root).forEach((a) => { a.onclick = (e) => { e.preventDefault(); history.replaceState(null, '', `?tab=${a.dataset.tab}`); render().catch(showError); }; });
  const body = $('[data-tab-body]', root);
  if (tab === 'codes') await codesTab(body);
  else if (tab === 'imports') await importsTab(body);
  else await billsTab(body);
}
