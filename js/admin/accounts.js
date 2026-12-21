// FILE #752 · Accounts & GST returns: overview, expenses and purchase bills, GSTR-2B, sales register, GST summary, income tax, exports, log · see docs/FILE-MAP.md
/* ==========================================================================
   CRDC Admin — Accounts & GST returns (third addendum §3)
   Everything here is prepared for CRDC and its accountant. Nothing is sent
   to the GST portal: returns are filed on gst.gov.in. Every figure is
   calculated on the server (api/lib/Finance.php) and labelled as an estimate.
   - Expenses & purchases: enter, import CSV, attach documents (encrypted),
     review input tax credit (never assumed from the GST on a bill).
   - GSTR-2B: upload the JSON downloaded from the portal; bills are matched.
   - Sales register: issued bills and online invoices with their stored tax.
   - GST summary per month, with the return status the administrator records
     (filed only with the portal's ARN).
   - Income tax: income, expenses, profit estimate on a stated basis, plus
     assets, liabilities, other income and documents for the accountant.
   ========================================================================== */
import { $, $$, esc, money, fmtDate, toast, showError, dialog, confirmDialog } from '../components.js';
import { invoke } from '../database.js';
import { area, setActions } from './shell.js';
import { table, panel } from './ui.js';

const api = (action, body = {}) => invoke('finance', { action, ...body });
const TABS = [['overview', 'Overview'], ['expenses', 'Expenses & purchases'], ['portal', 'GSTR-2B'], ['sales', 'Sales register'], ['gst', 'GST summary'], ['incometax', 'Income tax'], ['exports', 'Exports'], ['log', 'Log']];
const ITC = { none: ['No GST', ''], review: ['Needs review', 'warn'], eligible: ['Credit eligible', 'ok'], ineligible: ['Not eligible', 'sold'] };
const MATCH = { unchecked: 'Not checked', matched: 'In GSTR-2B', differs: 'In GSTR-2B, amounts differ', not_in_2b: 'Not in GSTR-2B', no_gstin: 'No GSTIN' };
const KIND = { asset: 'Asset', liability: 'Liability', income: 'Other income', document: 'Document' };
const METHOD = { cash: 'Cash', upi: 'UPI', bank: 'Bank transfer', card: 'Card', cheque: 'Cheque', other: 'Other' };
const REQ = '<span class="req" aria-hidden="true">*</span><span class="visually-hidden"> (required)</span>';
let S = null;   // settings from the server
const range = { from: '', to: '' };

const rs = (p) => money(p || 0);
const net = (p) => (p < 0 ? `${money(-p)} credit` : money(p));
const badge = (k) => `<span class="badge ${ITC[k]?.[1] || ''}">${esc(ITC[k]?.[0] || k)}</span>`;
const d = (v) => (v ? esc(fmtDate(v, { dateStyle: 'medium' })) : '—');
const toB64 = (file) => new Promise((res, rej) => { const r = new FileReader(); r.onload = () => res(String(r.result).split(',')[1]); r.onerror = rej; r.readAsDataURL(file); });
const toText = (file) => new Promise((res, rej) => { const r = new FileReader(); r.onload = () => res(String(r.result)); r.onerror = rej; r.readAsText(file); });
const rupees = (p) => (p === null || p === undefined || p === '' ? '' : (p / 100).toFixed(2));
const toPaise = (v) => (String(v ?? '').trim() === '' ? '' : Math.round(parseFloat(String(v).replace(/[,₹\s]/g, '')) * 100));

function download({ filename, mime, data }) {
  const bytes = Uint8Array.from(atob(data), (c) => c.charCodeAt(0));
  const u = URL.createObjectURL(new Blob([bytes], { type: mime }));
  const a = document.createElement('a'); a.href = u; a.download = filename; document.body.appendChild(a); a.click(); a.remove();
  setTimeout(() => URL.revokeObjectURL(u), 4000);
}

function fyRange(fy) {
  const y = 2000 + Number(fy.slice(0, 2));
  return { from: `${y}-04-01`, to: `${y + 1}-03-31` };
}

/** The period picker shared by Overview, Expenses and Sales: a financial year or any dates. */
function periodBar() {
  return `<form class="filters-grid card mb-1" data-period>
    <label>Financial year <select name="fy"><option value="">Custom dates</option>${S.fys.map((f) => `<option value="${f}" ${fyRange(f).from === range.from && fyRange(f).to === range.to ? 'selected' : ''}>FY 20${f.slice(0, 2)}-${f.slice(3)}</option>`).join('')}</select></label>
    <label>From <input type="date" name="from" value="${range.from}" required></label>
    <label>To <input type="date" name="to" value="${range.to}" required></label>
    <div><button class="btn small">Show</button></div>
  </form>`;
}
function bindPeriod(root, again) {
  const f = $('[data-period]', root);
  if (!f) return;
  f.fy.onchange = () => { if (f.fy.value) { const r = fyRange(f.fy.value); f.from.value = r.from; f.to.value = r.to; } };
  f.onsubmit = (e) => { e.preventDefault(); range.from = f.from.value; range.to = f.to.value; again().catch(showError); };
}

const tiles = (pairs) => `<div class="tiles">${pairs.map(([k, v, hint]) => `<div class="stat"><span>${esc(k)}</span><strong>${esc(v)}</strong>${hint ? `<small class="muted">${esc(hint)}</small>` : ''}</div>`).join('')}</div>`;

/* ------------------------------------------------------------ overview -- */
async function overviewTab(body) {
  const o = await api('overview', range);
  const g = o.gst;
  const c = o.counts;
  const todo = [
    c.itc_review && `${c.itc_review} bill${c.itc_review > 1 ? 's' : ''} with GST need an input tax credit review`,
    c.not_in_2b && `${c.not_in_2b} bill${c.not_in_2b > 1 ? 's are' : ' is'} not in the GSTR-2B files uploaded so far`,
    c.differs && `${c.differs} bill${c.differs > 1 ? 's differ' : ' differs'} from what the supplier reported in GSTR-2B`,
    c.portal_unmatched && `${c.portal_unmatched} GSTR-2B document${c.portal_unmatched > 1 ? 's have' : ' has'} no expense entered yet`,
    c.no_documents && `${c.no_documents} expense${c.no_documents > 1 ? 's have' : ' has'} no supporting document`,
    g.refunds_without_note && `${g.refunds_without_note} online invoice${g.refunds_without_note > 1 ? 's were' : ' was'} refunded: check whether a credit note is needed`,
    g.unclassified && `${g.unclassified} invoice${g.unclassified > 1 ? 's' : ''} had lines without an approved GST treatment`,
  ].filter(Boolean);
  body.innerHTML = `${periodBar()}
    <p class="small muted">${d(o.from)} to ${d(o.to)}</p>
    ${tiles([['Income (before GST)', rs(o.income.total), `${o.income.invoices} bills and invoices`], ['Running expenses', rs(o.expenses.running), `${o.expenses.count} bills`],
      ['Estimated profit / loss', rs(o.profit)], ['Received online', rs(o.income.received_online), 'Razorpay payments'], ['Capital purchases', rs(o.expenses.capital), 'Not in profit']])}
    <h3 class="h5 mt-2">GST</h3>
    ${tiles([['GST collected on sales', rs(g.output.total)], ['GST paid on purchases', rs(g.itc_eligible.total + g.itc_review.total + g.itc_ineligible)],
      ['Input tax credit, eligible', rs(g.itc_eligible.total), 'After review'], ['Credit still to review', rs(g.itc_review.total)], ['Estimated net GST', net(g.net), 'Collected minus eligible credit']])}
    <p class="small muted mt-1">${esc(o.estimate)}</p>
    <div class="admin-cols mt-2">
      <div class="card"><h3 class="h5">Needs attention</h3>${todo.length ? `<ul>${todo.map((t) => `<li>${esc(t)}</li>`).join('')}</ul>` : '<p class="muted">Nothing waiting. Reconciled as far as the uploaded data goes.</p>'}</div>
      <div class="card"><h3 class="h5">Bills not yet paid</h3>${table([
        { label: 'Bill', html: (r) => `<a href="bills.html?tab=bills">${esc(r.number)}</a>` }, { label: 'Customer', key: 'customer' },
        { label: 'Due', html: (r) => `${d(r.due || r.date)}${r.overdue ? ' <span class="badge sold">Overdue</span>' : ''}` }, { label: 'Amount due', cls: 'num', html: (r) => rs(r.due_paise) }],
      o.outstanding, { empty: 'Every issued bill is paid.' })}</div>
    </div>
    <h3 class="h5 mt-2">Month by month</h3>
    ${table([{ label: 'Month', html: (m) => esc(new Date(`${m.month}-01T00:00`).toLocaleString('en-IN', { month: 'long', year: 'numeric' })) },
      { label: 'Income', cls: 'num', html: (m) => rs(m.income) }, { label: 'Expenses', cls: 'num', html: (m) => rs(m.expenses) }, { label: 'Profit / loss', cls: 'num', html: (m) => rs(m.profit) },
      { label: 'GST collected', cls: 'num', html: (m) => rs(m.gst_out) }, { label: 'Eligible credit', cls: 'num', html: (m) => rs(m.itc) }], o.months)}
    <details class="mt-1"><summary class="small">How these figures are worked out</summary><p class="small muted">${esc(o.basis)}</p></details>`;
  bindPeriod(body, () => overviewTab(body));
}

/* ------------------------------------------------------------ expenses -- */
function expenseForm(e = {}) {
  const opt = (list, v) => list.map(([k, l]) => `<option value="${esc(k)}" ${String(v ?? '') === String(k) ? 'selected' : ''}>${esc(l)}</option>`).join('');
  return `<div class="form-grid">
    <div class="field"><label for="x-date">Bill date ${REQ}</label><input id="x-date" name="bill_date" type="date" required max="${S.today}" value="${esc(e.bill_date || S.today)}"></div>
    <div class="field"><label for="x-kind">Type</label><select id="x-kind" name="kind">${opt([['expense', 'Running expense'], ['capital', 'Capital purchase (equipment, furniture)']], e.kind || 'expense')}</select></div>
    <div class="field full"><label for="x-sup">Supplier ${REQ}</label><input id="x-sup" name="supplier_name" required maxlength="200" value="${esc(e.supplier_name || '')}"></div>
    <div class="field"><label for="x-gstin">Supplier GSTIN</label><input id="x-gstin" name="supplier_gstin" maxlength="15" autocapitalize="characters" value="${esc(e.supplier_gstin || '')}"><span class="hint">Needed to claim input tax credit</span></div>
    <div class="field"><label for="x-state">Supplier state</label><select id="x-state" name="supplier_state"><option value="">—</option>${opt(S.states.map((s) => [s, s]), e.supplier_state)}</select></div>
    <div class="field"><label for="x-no">Bill / invoice number</label><input id="x-no" name="invoice_no" maxlength="40" value="${esc(e.invoice_no || '')}"></div>
    <div class="field"><label for="x-cat">Category ${REQ}</label><select id="x-cat" name="category" required><option value="">Choose…</option>${opt(S.categories.map((c) => [c, c]), e.category)}</select></div>
    <div class="field full"><label for="x-desc">What was bought</label><input id="x-desc" name="description" maxlength="1000" value="${esc(e.description || '')}"></div>
    <div class="field"><label for="x-hsn">HSN / SAC on the bill</label><input id="x-hsn" name="hsn" inputmode="numeric" maxlength="8" value="${esc(e.hsn || '')}"></div>
    <div class="field"><label for="x-rate">GST rate on the bill</label><select id="x-rate" name="gst_rate"><option value="">No GST</option>${opt(S.rates.filter((r) => r > 0).map((r) => [r, `${r}%`]), e.gst_rate)}</select></div>
    <div class="field"><label for="x-tax">Amount before GST (₹) ${REQ}</label><input id="x-tax" name="taxable" inputmode="decimal" required value="${rupees(e.taxable_paise)}"></div>
    <div class="field"><label for="x-cgst">CGST (₹)</label><input id="x-cgst" name="cgst" inputmode="decimal" value="${rupees(e.cgst_paise)}"></div>
    <div class="field"><label for="x-sgst">SGST (₹)</label><input id="x-sgst" name="sgst" inputmode="decimal" value="${rupees(e.sgst_paise)}"></div>
    <div class="field"><label for="x-igst">IGST (₹)</label><input id="x-igst" name="igst" inputmode="decimal" value="${rupees(e.igst_paise)}"></div>
    <div class="field"><label for="x-cess">Cess (₹)</label><input id="x-cess" name="cess" inputmode="decimal" value="${rupees(e.cess_paise)}"></div>
    <div class="field"><label for="x-total">Bill total (₹)</label><input id="x-total" name="total" inputmode="decimal" value="${rupees(e.total_paise)}"><span class="hint">Leave the GST boxes empty to split the rate the usual way; type the bill’s own figures if they differ.</span></div>
    <label class="check full"><input type="checkbox" name="reverse_charge" ${e.reverse_charge ? 'checked' : ''}> Reverse charge applies (CRDC pays this GST)</label>
    <div class="field"><label for="x-pay">Payment</label><select id="x-pay" name="payment_status">${opt([['unpaid', 'Not paid'], ['part', 'Partly paid'], ['paid', 'Paid']], e.payment_status || 'unpaid')}</select></div>
    <div class="field"><label for="x-meth">Paid by</label><select id="x-meth" name="payment_method"><option value="">—</option>${opt(S.methods.map((m) => [m, METHOD[m]]), e.payment_method)}</select></div>
    <div class="field"><label for="x-paid">Paid on</label><input id="x-paid" name="paid_on" type="date" value="${esc(e.paid_on || '')}"></div>
    <div class="field full"><label for="x-notes">Notes</label><textarea id="x-notes" name="notes" rows="2" maxlength="1000">${esc(e.notes || '')}</textarea></div>
  </div>
  ${e.id ? `<p class="small muted">Changing the supplier, number, date or amounts of a reviewed bill sends its input tax credit back to review.</p>` : '<p class="small muted">Bills with GST start as “Needs review”: input tax credit is never assumed from the GST on a bill.</p>'}`;
}

function readExpense(f) {
  const v = (n) => f.elements[n]?.value ?? '';
  return { bill_date: v('bill_date'), kind: v('kind'), supplier_name: v('supplier_name'), supplier_gstin: v('supplier_gstin'), supplier_state: v('supplier_state'), invoice_no: v('invoice_no'),
    category: v('category'), description: v('description'), hsn: v('hsn'), gst_rate: v('gst_rate'), taxable_paise: toPaise(v('taxable')), cgst_paise: toPaise(v('cgst')), sgst_paise: toPaise(v('sgst')),
    igst_paise: toPaise(v('igst')), cess_paise: toPaise(v('cess')), total_paise: toPaise(v('total')), reverse_charge: f.elements.reverse_charge.checked,
    payment_status: v('payment_status'), payment_method: v('payment_method'), paid_on: v('paid_on'), notes: v('notes') };
}

function filesHTML(kind, rec) {
  return `<div class="card mt-1" data-files><h3 class="h6">Supporting documents</h3>
    <p class="small muted">PDF, JPG, PNG or WebP up to 10 MB. Stored encrypted on the server; opening one is logged.</p>
    <ul class="plain">${(rec.files || []).map((f) => `<li class="flex"><button type="button" class="link" data-open="${esc(f.path)}">${esc(f.name)}</button> <span class="small muted">${Math.ceil((f.size || 0) / 1024)} KB</span>
      ${S.can.manage ? `<button type="button" class="btn ghost small" data-rm="${esc(f.path)}" aria-label="Remove ${esc(f.name)}">Remove</button>` : ''}</li>`).join('') || '<li class="muted small">No documents yet.</li>'}</ul>
    ${S.can.manage ? `<label class="btn ghost small mt-1">Attach a document<input type="file" accept="application/pdf,image/jpeg,image/png,image/webp" hidden data-add></label>` : ''}</div>`;
}
function bindFiles(box, kind, rec, onChange) {
  const wrap = $('[data-files]', box);
  if (!wrap) return;
  const redraw = (files) => { rec.files = files; wrap.outerHTML = filesHTML(kind, rec); bindFiles(box, kind, rec, onChange); onChange?.(); };
  $$('[data-open]', wrap).forEach((b) => { b.onclick = async () => { try { const f = await api('file_get', { kind, id: rec.id, path: b.dataset.open }); download({ filename: f.name, mime: f.type, data: f.data }); } catch (e) { showError(e); } }; });
  $$('[data-rm]', wrap).forEach((b) => { b.onclick = async () => { if (!(await confirmDialog('Remove this document?', 'The encrypted file is deleted from the server.', 'Remove'))) return; try { redraw((await api('file_delete', { kind, id: rec.id, path: b.dataset.rm })).files); } catch (e) { showError(e); } }; });
  const add = $('[data-add]', wrap);
  if (add) add.onchange = async () => {
    const file = add.files[0]; if (!file) return;
    if (file.size > 10 * 1024 * 1024) { toast('The file is larger than 10 MB', 'error'); return; }
    try { redraw((await api('file_add', { kind, id: rec.id, file: { name: file.name, type: file.type, data: await toB64(file) } })).files); toast('Document attached', 'success'); } catch (e) { showError(e); }
  };
}

function openExpense(e, reload) {
  const isNew = !e?.id;
  panel({
    title: isNew ? 'Add an expense or purchase bill' : `${e.supplier_name} · ${e.invoice_no || 'no number'}`,
    body: (S.can.manage ? expenseForm(e || {}) : expenseView(e)) + (isNew ? '<p class="small muted">Save first, then attach the bill.</p>' : filesHTML('expense', e)) + (!isNew ? itcHTML(e) : ''),
    saveLabel: isNew ? 'Save expense' : 'Save changes',
    onSave: S.can.manage ? async (box) => {
      const f = $('form', box);
      const saved = (await api('expense_save', { ...readExpense(f), id: e?.id || '' })).expense;
      toast(isNew ? 'Expense saved. You can attach the bill now.' : 'Saved', 'success');
      reload();
      if (isNew) setTimeout(() => openExpense(saved, reload), 50);
    } : null,
    onOpen: (box) => { if (!isNew) { bindFiles(box, 'expense', e, reload); bindItc(box, e, reload); } },
  });
}

function expenseView(e) {
  return `<dl class="kv">${[['Bill date', d(e.bill_date)], ['Supplier', esc(e.supplier_name)], ['GSTIN', esc(e.supplier_gstin || '—')], ['Bill number', esc(e.invoice_no || '—')], ['Category', esc(e.category)],
    ['Amount before GST', rs(e.taxable_paise)], ['GST', `${rs(e.gst_paise)}${e.gst_rate ? ` (${e.gst_rate}%)` : ''}`], ['Total', rs(e.total_paise)], ['GSTR-2B', esc(MATCH[e.match_status])]]
    .map(([k, v]) => `<dt>${k}</dt><dd>${v}</dd>`).join('')}</dl>`;
}

function itcHTML(e) {
  if (e.itc_status === 'none') return '';
  return `<div class="card mt-1" data-itc><h3 class="h6">Input tax credit</h3>
    <p>${badge(e.itc_status)} ${e.itc_by_name ? `<span class="small muted">by ${esc(e.itc_by_name)}${e.itc_at ? `, ${d(e.itc_at)}` : ''}</span>` : ''}</p>
    ${e.itc_note ? `<p class="small">${esc(e.itc_note)}</p>` : ''}
    <p class="small muted">GSTR-2B: ${esc(MATCH[e.match_status])}. Check the bill, the supplier’s filing and the rules on blocked credit (for example food, personal use) before marking it eligible.</p>
    ${S.can.approve ? `<div class="field"><label for="itc-note">Reason / note</label><input id="itc-note" maxlength="500" data-itc-note></div>
    <div class="flex mt-1"><button type="button" class="btn small" data-itc-set="eligible">Mark eligible</button><button type="button" class="btn ghost small" data-itc-set="ineligible">Not eligible</button>
    ${e.itc_status !== 'review' ? '<button type="button" class="btn ghost small" data-itc-set="review">Back to review</button>' : ''}</div>` : '<p class="small muted">Someone with the “review input tax credit” permission decides this.</p>'}</div>`;
}
function bindItc(box, e, reload) {
  $$('[data-itc-set]', box).forEach((b) => {
    b.onclick = async () => {
      try {
        const x = (await api('expense_itc', { id: e.id, status: b.dataset.itcSet, note: $('[data-itc-note]', box)?.value || '' })).expense;
        Object.assign(e, x);
        $('[data-itc]', box).outerHTML = itcHTML(e);
        bindItc(box, e, reload);
        toast('Input tax credit updated', 'success'); reload();
      } catch (err) { showError(err); }
    };
  });
}

async function expensesTab(body) {
  const fl = expensesTab.filter || { itc: '', q: '' };
  const r = await api('expenses', { ...range, ...fl });
  const rows = r.expenses;
  const tot = (k) => rows.reduce((a, x) => a + (x[k] || 0), 0);
  body.innerHTML = `${periodBar()}
    <form class="filters-grid mb-1" data-ex-filter>
      <label>Search <input name="q" value="${esc(fl.q)}" placeholder="Supplier, number, GSTIN"></label>
      <label>Input tax credit <select name="itc"><option value="">All</option>${Object.entries(ITC).map(([k, [l]]) => `<option value="${k}" ${fl.itc === k ? 'selected' : ''}>${esc(l)}</option>`).join('')}</select></label>
      <div class="flex">${S.can.manage ? '<button type="button" class="btn small" data-add-ex>Add expense</button><button type="button" class="btn ghost small" data-import-ex>Import CSV</button>' : ''}</div>
    </form>
    <p class="small muted">${rows.length} bills · before GST ${rs(tot('taxable_paise'))} · GST ${rs(tot('gst_paise'))} · total ${rs(tot('total_paise'))}</p>
    ${table([
      { label: 'Date', html: (x) => d(x.bill_date) },
      { label: 'Supplier', html: (x) => `<button type="button" class="link" data-ex="${x.id}">${esc(x.supplier_name)}</button><div class="small muted">${esc(x.invoice_no || '')}${x.supplier_gstin ? ` · ${esc(x.supplier_gstin)}` : ''}</div>` },
      { label: 'Category', html: (x) => `${esc(x.category)}${x.kind === 'capital' ? ' <span class="badge info">Capital</span>' : ''}` },
      { label: 'Before GST', cls: 'num', html: (x) => rs(x.taxable_paise) }, { label: 'GST', cls: 'num', html: (x) => rs(x.gst_paise) }, { label: 'Total', cls: 'num', html: (x) => rs(x.total_paise) },
      { label: 'Credit', html: (x) => badge(x.itc_status) }, { label: 'GSTR-2B', html: (x) => `<span class="small">${esc(MATCH[x.match_status])}</span>` },
      { label: 'Docs', html: (x) => (x.files.length ? `${x.files.length}` : '<span class="muted small">none</span>') },
      { label: '', html: (x) => (S.can.admin ? `<button type="button" class="btn ghost small" data-del="${x.id}" aria-label="Delete ${esc(x.supplier_name)} ${esc(x.invoice_no || '')}">Delete</button>` : '') },
    ], rows, { empty: 'No expenses in these dates yet.' })}`;
  const reload = () => expensesTab(body).catch(showError);
  bindPeriod(body, () => expensesTab(body));
  const ff = $('[data-ex-filter]', body);
  ff.onsubmit = (e) => { e.preventDefault(); expensesTab.filter = { itc: ff.itc.value, q: ff.q.value }; reload(); };
  ff.itc.onchange = () => ff.requestSubmit();
  $('[data-add-ex]', body)?.addEventListener('click', () => openExpense(null, reload));
  $('[data-import-ex]', body)?.addEventListener('click', () => importExpenses(reload));
  $$('[data-ex]', body).forEach((b) => { b.onclick = () => openExpense(rows.find((x) => x.id === b.dataset.ex), reload); });
  $$('[data-del]', body).forEach((b) => {
    b.onclick = async () => {
      if (!(await confirmDialog('Delete this expense?', 'It and its documents are removed. The deletion is logged.', 'Delete'))) return;
      try { await api('expense_delete', { id: b.dataset.del }); toast('Deleted', 'success'); reload(); } catch (e) { showError(e); }
    };
  });
}

function importExpenses(reload) {
  let csv = ''; let name = '';
  const p = panel({
    title: 'Import expenses from a CSV file',
    body: `<p class="small">Use the template: one row per bill, dates as YYYY-MM-DD (or DD/MM/YYYY), amounts in rupees. Rows already entered (same supplier, number and date) are skipped.</p>
      <p><button type="button" class="btn ghost small" data-tpl>Download the template</button></p>
      <div class="field"><label for="imp-file">CSV file ${REQ}</label><input id="imp-file" type="file" accept=".csv,text/csv" data-file></div>
      <div data-preview class="mt-1"></div>`,
    saveLabel: 'Import',
    onSave: async () => {
      if (!csv) throw new Error('Choose the CSV file first');
      const r = await api('expenses_import', { csv, file_name: name });
      toast(`${r.imported} expenses imported`, 'success'); reload();
    },
  });
  $('[data-tpl]', p).onclick = async () => { try { download(await api('export', { what: 'expenses_template' })); } catch (e) { showError(e); } };
  $('[data-file]', p).onchange = async (ev) => {
    const f = ev.target.files[0]; if (!f) return;
    name = f.name; csv = await toText(f);
    const box = $('[data-preview]', p);
    try {
      const r = await api('expenses_import', { csv, file_name: name, dry_run: true });
      box.innerHTML = `<p><strong>${r.ok}</strong> rows ready${r.errors.length ? `, <strong class="text-danger">${r.errors.length}</strong> with problems (fix them in the file and choose it again)` : ''}.</p>
        ${r.errors.length ? `<ul class="small" role="alert">${r.errors.map((x) => `<li>${esc(x.error)}</li>`).join('')}</ul>` : ''}
        ${table([{ label: 'Line', key: 'line' }, { label: 'Date', key: 'bill_date' }, { label: 'Supplier', key: 'supplier_name' }, { label: 'Number', key: 'invoice_no' }, { label: 'Total', cls: 'num', html: (x) => rs(x.total_paise) }], r.rows.slice(0, 50))}`;
    } catch (e) { box.innerHTML = ''; showError(e, box); }
  };
}

/* ------------------------------------------------------------- GSTR-2B -- */
async function portalTab(body) {
  const r = await api('portal', { period: portalTab.period || '' });
  body.innerHTML = `<div class="card mb-1"><h3 class="h5">Upload GSTR-2B</h3>
      <p class="small">On gst.gov.in: Returns Dashboard › choose the period › GSTR-2B › <em>Download JSON</em>. Upload that file here. It is only read: B2B invoices and credit/debit notes are kept and matched with the bills entered under Expenses (same supplier GSTIN and bill number). Nothing is sent to the portal.</p>
      ${S.can.manage ? `<div class="flex"><label class="btn small">Choose the JSON file<input type="file" accept=".json,application/json" hidden data-2b></label>
        <button type="button" class="btn ghost small" data-rematch>Match again</button></div><div data-2b-out class="mt-1"></div>` : ''}</div>
    ${r.periods.length ? `<form class="filters-grid mb-1"><label>Period <select data-per>${r.periods.map((p) => `<option value="${p.period}" ${p.period === r.period ? 'selected' : ''}>${p.period.slice(0, 2)}/${p.period.slice(2)} (${p.count})</option>`).join('')}</select></label></form>` : ''}
    ${table([
      { label: 'Supplier', html: (l) => `${esc(l.supplier_name || '')}<div class="small muted">${esc(l.supplier_gstin)}</div>` },
      { label: 'Document', html: (l) => `${esc(l.doc_type === 'INV' ? 'Invoice' : l.doc_type === 'C' ? 'Credit note' : 'Debit note')} ${esc(l.doc_no)}<div class="small muted">${d(l.doc_date)}</div>` },
      { label: 'Before GST', cls: 'num', html: (l) => rs(l.taxable_paise) }, { label: 'GST', cls: 'num', html: (l) => rs(l.gst_paise) },
      { label: 'Credit on portal', html: (l) => esc(l.itc_available === 'N' ? `Not available${l.reason ? ` (${l.reason})` : ''}` : l.itc_available === 'Y' ? 'Available' : l.itc_available || '—') },
      { label: 'Expense', html: (l) => (l.expense_id ? '<span class="badge ok">Matched</span>' : (S.can.manage && l.doc_type === 'INV' ? `<button type="button" class="btn ghost small" data-mk="${l.id}">Add as expense</button>` : '<span class="small muted">Not entered</span>')) },
    ], r.lines, { empty: 'No GSTR-2B uploaded yet.' })}`;
  const reload = () => portalTab(body).catch(showError);
  $('[data-per]', body)?.addEventListener('change', (e) => { portalTab.period = e.target.value; reload(); });
  $('[data-rematch]', body)?.addEventListener('click', async () => { try { const m = await api('match'); toast(`${m.matched} bills matched`, 'success'); reload(); } catch (e) { showError(e); } });
  $$('[data-mk]', body).forEach((b) => { b.onclick = async () => { try { await api('portal_to_expense', { id: b.dataset.mk }); toast('Added under Expenses. Check its category and attach the bill.', 'success'); reload(); } catch (e) { showError(e); } }; });
  const inp = $('[data-2b]', body);
  if (inp) inp.onchange = async () => {
    const f = inp.files[0]; if (!f) return;
    const out = $('[data-2b-out]', body);
    try {
      const json = await toText(f);
      const pre = await api('portal_import', { json, file_name: f.name, dry_run: true });
      out.innerHTML = `<p>Period <strong>${esc(pre.period.slice(0, 2))}/${esc(pre.period.slice(2))}</strong>: ${pre.documents} documents from ${pre.suppliers} suppliers, ${rs(pre.taxable_paise)} before GST, ${rs(pre.gst_paise)} GST.</p>
        <button type="button" class="btn small" data-go>Keep these and match</button>`;
      $('[data-go]', out).onclick = async () => {
        try { const r2 = await api('portal_import', { json, file_name: f.name }); toast(`${r2.added} new, ${r2.updated} updated. ${r2.matched} bills matched.`, 'success'); portalTab.period = r2.period; reload(); } catch (e) { showError(e, out); }
      };
    } catch (e) { out.innerHTML = ''; showError(e, out); }
  };
}

/* --------------------------------------------------------------- sales -- */
async function salesTab(body) {
  const r = await api('sales', range);
  const live = r.sales.filter((s) => s.status !== 'cancelled');
  const tot = (k) => live.reduce((a, x) => a + (x[k] || 0), 0);
  body.innerHTML = `${periodBar()}
    <p class="small">Every bill and online invoice CRDC issued, with the tax stored on it when it was issued (settings changed later never alter it). Cancelled bills are listed but not counted.</p>
    <p class="small muted">${live.length} counted · taxable ${rs(tot('taxable'))} · CGST ${rs(tot('cgst'))} · SGST ${rs(tot('sgst'))} · IGST ${rs(tot('igst'))} · total ${rs(tot('total'))}</p>
    ${table([
      { label: 'Date', html: (s) => d(s.date) },
      { label: 'Number', html: (s) => `${esc(s.number)}<div class="small muted">${s.source === 'bill' ? 'Bill' : 'Online invoice'}</div>` },
      { label: 'Customer', html: (s) => `${esc(s.customer || '—')}<div class="small muted">${esc(s.type)}${s.gstin ? ` · ${esc(s.gstin)}` : ''}${s.pos ? ` · ${esc(s.pos)}` : ''}</div>` },
      { label: 'Taxable', cls: 'num', html: (s) => rs(s.taxable) }, { label: 'CGST', cls: 'num', html: (s) => rs(s.cgst) }, { label: 'SGST', cls: 'num', html: (s) => rs(s.sgst) },
      { label: 'IGST', cls: 'num', html: (s) => rs(s.igst) }, { label: 'Total', cls: 'num', html: (s) => rs(s.total) },
      { label: 'Status', html: (s) => (s.status === 'cancelled' ? '<span class="badge sold">Cancelled</span>' : s.refunded ? '<span class="badge warn">Refunded</span><div class="small muted">Credit note may be needed</div>'
        : `<span class="badge ok">Issued</span>${s.unclassified ? '<div class="small muted">Tax check needed</div>' : ''}`) },
    ], r.sales, { empty: 'Nothing issued in these dates.' })}`;
  bindPeriod(body, () => salesTab(body));
}

/* ----------------------------------------------------------------- GST -- */
async function gstTab(body) {
  const r = await api('gst', { period: gstTab.period || '' });
  gstTab.period = r.period;
  const g = r.totals.gst;
  const row = (label, o) => `<tr><th scope="row">${esc(label)}</th><td class="num">${rs(o.cgst)}</td><td class="num">${rs(o.sgst)}</td><td class="num">${rs(o.igst)}</td><td class="num"><strong>${rs(o.total)}</strong></td></tr>`;
  const month = `${r.period.slice(2)}-${r.period.slice(0, 2)}`;
  const ret = (form) => {
    const x = r.returns[form];
    if (!x) return '<span class="badge">Not prepared</span>';
    if (x.status === 'filed') return `<span class="badge ok">Filed</span> <span class="small">ARN ${esc(x.arn)}, ${d(x.filed_on)}${x.filed_name ? `, recorded by ${esc(x.filed_name)}` : ''}</span>`;
    return x.status === 'exported' ? `<span class="badge info">File downloaded</span> <span class="small muted">${d(x.exported_at)}</span>` : '<span class="badge warn">Prepared</span>';
  };
  body.innerHTML = `<form class="filters-grid card mb-1" data-month><label>Month <input type="month" name="m" value="${month}" max="${S.today.slice(0, 7)}"></label><div><button class="btn small">Show</button></div></form>
    <div class="notice info" role="status">${esc(r.estimate)}</div>
    ${r.registered ? '' : '<p class="notice warn">CRDC’s GSTIN is not saved in Settings > Bills, so no GST is charged on sales and there is no GSTR-1 to prepare.</p>'}
    <div class="table-wrap mt-1"><table class="data admin-table"><thead><tr><th>${esc(d(r.from))} – ${esc(d(r.to))}</th><th class="num">CGST</th><th class="num">SGST</th><th class="num">IGST</th><th class="num">Total</th></tr></thead><tbody>
      ${row('GST collected on sales (output tax)', g.output)}
      ${row('Input tax credit marked eligible', g.itc_eligible)}
      ${row('Input tax credit still to review', g.itc_review)}
      <tr><th scope="row">GST on bills marked not eligible (a cost)</th><td></td><td></td><td></td><td class="num">${rs(g.itc_ineligible)}</td></tr>
      <tr><th scope="row">GST on reverse-charge bills (paid by CRDC, in cash)</th><td></td><td></td><td></td><td class="num">${rs(g.reverse_charge)}</td></tr>
      <tr><th scope="row">Estimated net GST (collected minus eligible credit)</th><td></td><td></td><td></td><td class="num"><strong>${net(g.net)}</strong></td></tr>
    </tbody></table></div>
    <p class="small muted">The portal applies credit across IGST, CGST and SGST in a set order, and any credit carried from earlier months. Check GSTR-3B on the portal before paying.</p>
    <div class="admin-cols mt-1">
      <div class="card"><h3 class="h6">GSTR-2B for this month</h3><p>${r.portal.documents ? `${r.portal.documents} supplier invoices. Credit shown as available: <strong>${rs(r.portal.itc_available)}</strong>${r.portal.itc_not_available ? `; not available: ${rs(r.portal.itc_not_available)}` : ''}.` : 'Not uploaded yet (see the GSTR-2B tab).'}</p></div>
      <div class="card"><h3 class="h6">Returns</h3>
        <p>GSTR-1: ${ret('GSTR-1')}</p><p>GSTR-3B: ${ret('GSTR-3B')}</p>
        <div class="flex">${S.can.export && r.registered ? '<button type="button" class="btn small" data-g1>Download GSTR-1 file</button>' : ''}${S.can.export ? '<button type="button" class="btn ghost small" data-gcsv>Summary (CSV)</button>' : ''}
        ${S.can.admin ? '<button type="button" class="btn ghost small" data-mark>Record filing…</button>' : ''}</div>
        <p class="small muted mt-1">The GSTR-1 file is for the GST Returns Offline Tool: open it there, check every table, then upload and file on gst.gov.in with your OTP / DSC. The website never uploads or files a return.</p>
      </div>
    </div>`;
  const reload = () => gstTab(body).catch(showError);
  $('[data-month]', body).onsubmit = (e) => { e.preventDefault(); const v = e.target.m.value; if (v) { gstTab.period = v.slice(5, 7) + v.slice(0, 4); reload(); } };
  $('[data-gcsv]', body)?.addEventListener('click', async () => { try { download(await api('export', { what: 'gst', period: r.period })); } catch (e) { showError(e); } });
  $('[data-g1]', body)?.addEventListener('click', async () => {
    try {
      const chk = await api('export', { what: 'gstr1', period: r.period, check: true });
      const ok = await dialog({ title: `GSTR-1 for ${r.period.slice(0, 2)}/${r.period.slice(2)}`,
        body: `<p>${chk.counts.documents} documents · B2B invoices ${chk.counts.b2b} · B2C large ${chk.counts.b2cl} · B2C summary rows ${chk.counts.b2cs}.</p>
          ${chk.issues.length ? `<p><strong>Check before filing:</strong></p><ul>${chk.issues.map((i) => `<li>${esc(i)}</li>`).join('')}</ul>` : '<p>No problems found in CRDC’s data.</p>'}
          <p class="small muted">Downloading does not file anything. The download is logged.</p>`,
        actions: [{ label: 'Cancel', value: false }, { label: 'Download', value: true }] });
      if (!ok) return;
      download(await api('export', { what: 'gstr1', period: r.period })); reload();
    } catch (e) { showError(e); }
  });
  $('[data-mark]', body)?.addEventListener('click', () => {
    panel({
      title: 'Record a return filed on the GST portal',
      body: `<p class="small">Only record a return as filed after the portal confirmed it and gave an ARN. This is CRDC’s own note: nothing is sent to the portal.</p>
        <div class="form-grid">
          <div class="field"><label for="rf-form">Return</label><select id="rf-form" name="form"><option>GSTR-1</option><option>GSTR-3B</option></select></div>
          <div class="field"><label for="rf-status">Status</label><select id="rf-status" name="status"><option value="filed">Filed on the portal</option><option value="prepared">Not filed yet (undo)</option></select></div>
          <div class="field"><label for="rf-arn">ARN from the portal ${REQ}</label><input id="rf-arn" name="arn" maxlength="30" autocapitalize="characters"></div>
          <div class="field"><label for="rf-on">Filed on ${REQ}</label><input id="rf-on" name="filed_on" type="date" max="${S.today}"></div>
          <div class="field full"><label for="rf-note">Note</label><input id="rf-note" name="note" maxlength="500"></div>
        </div>`,
      saveLabel: 'Record',
      onSave: async (box) => {
        const f = $('form', box);
        await api('return_mark', { period: r.period, form: f.form.value, status: f.status.value, arn: f.arn.value, filed_on: f.filed_on.value, note: f.note.value });
        toast('Recorded', 'success'); reload();
      },
    });
  });
}

/* ----------------------------------------------------------- income tax -- */
async function incomeTab(body) {
  const fy = incomeTab.fy || S.fy;
  const r = await api('records', { fy });
  const t = r.totals;
  body.innerHTML = `<form class="filters-grid card mb-1" data-fy><label>Financial year <select name="fy">${S.fys.map((f) => `<option value="${f}" ${f === fy ? 'selected' : ''}>FY 20${f.slice(0, 2)}-${f.slice(3)}</option>`).join('')}</select></label></form>
    <div class="notice info" role="status"><strong>For your accountant.</strong> These are working figures, not an income-tax return or assessment.</div>
    ${tiles([['Income (before GST)', rs(t.income.total)], ['Running expenses', rs(t.expenses.running)], ['Estimated profit / loss', rs(t.profit)], ['Capital purchases', rs(t.expenses.capital)], ['Received online', rs(t.income.received_online)]])}
    <details class="mt-1"><summary class="small">Basis</summary><p class="small muted">${esc(r.basis)}</p></details>
    <div class="admin-cols mt-2">
      <div class="card"><h3 class="h6">Expenses by category</h3>${table([{ label: 'Category', html: (c) => `${esc(c.category)}${c.kind === 'capital' ? ' <span class="badge info">Capital</span>' : ''}` }, { label: 'Bills', key: 'count' }, { label: 'Amount', cls: 'num', html: (c) => rs(c.amount_paise) }], r.categories, { empty: 'No expenses this year.' })}</div>
      <div class="card"><h3 class="h6">Assets, liabilities, other income and documents</h3>
        <p class="small muted">Bank balances, loans, equipment, interest, TDS certificates, Form 26AS, bank statements… with their documents (encrypted).</p>
        ${S.can.manage ? '<button type="button" class="btn small mb-1" data-add-rec>Add a record</button>' : ''}
        ${table([{ label: 'Kind', html: (x) => esc(KIND[x.kind]) }, { label: 'Title', html: (x) => `<button type="button" class="link" data-rec="${x.id}">${esc(x.title)}</button><div class="small muted">${d(x.record_date)}</div>` },
          { label: 'Amount', cls: 'num', html: (x) => (x.amount_paise === null ? '—' : rs(x.amount_paise)) }, { label: 'Docs', html: (x) => String(x.files.length) },
          { label: '', html: (x) => (S.can.admin ? `<button type="button" class="btn ghost small" data-rdel="${x.id}" aria-label="Delete ${esc(x.title)}">Delete</button>` : '') }], r.records, { empty: 'Nothing recorded for this year yet.' })}
      </div>
    </div>
    ${S.can.export ? '<p class="mt-1"><button type="button" class="btn ghost small" data-acc>Download the accountant report (CSV)</button></p>' : ''}`;
  const reload = () => incomeTab(body).catch(showError);
  $('[data-fy]', body).fy.onchange = (e) => { incomeTab.fy = e.target.value; reload(); };
  $('[data-acc]', body)?.addEventListener('click', async () => { try { download(await api('export', { what: 'accountant', fy })); } catch (e) { showError(e); } });
  const open = (x) => {
    const isNew = !x;
    x = x || {};
    panel({
      title: isNew ? 'Add a record' : x.title,
      body: `<div class="form-grid">
        <div class="field"><label for="r-kind">Kind ${REQ}</label><select id="r-kind" name="kind" ${S.can.manage ? '' : 'disabled'}>${Object.entries(KIND).map(([k, l]) => `<option value="${k}" ${x.kind === k ? 'selected' : ''}>${esc(l)}</option>`).join('')}</select></div>
        <div class="field"><label for="r-date">Date ${REQ}</label><input id="r-date" name="record_date" type="date" required value="${esc(x.record_date || S.today)}"></div>
        <div class="field full"><label for="r-title">Title ${REQ}</label><input id="r-title" name="title" required maxlength="200" value="${esc(x.title || '')}"></div>
        <div class="field"><label for="r-amt">Amount (₹)</label><input id="r-amt" name="amount" inputmode="decimal" value="${rupees(x.amount_paise)}"><span class="hint">Required except for documents</span></div>
        <div class="field full"><label for="r-notes">Notes</label><textarea id="r-notes" name="notes" rows="3" maxlength="2000">${esc(x.notes || '')}</textarea></div>
      </div>${isNew ? '<p class="small muted">Save first, then attach documents.</p>' : filesHTML('record', x)}`,
      onSave: S.can.manage ? async (box) => {
        const f = $('form', box);
        const saved = (await api('record_save', { id: x.id || '', kind: f.kind.value, record_date: f.record_date.value, title: f.title.value, amount_paise: toPaise(f.amount.value), notes: f.notes.value })).record;
        toast('Saved', 'success'); reload();
        if (isNew) setTimeout(() => open(saved), 50);
      } : null,
      onOpen: (box) => { if (!isNew) bindFiles(box, 'record', x, reload); },
    });
  };
  $('[data-add-rec]', body)?.addEventListener('click', () => open(null));
  $$('[data-rec]', body).forEach((b) => { b.onclick = () => open(r.records.find((x) => x.id === b.dataset.rec)); });
  $$('[data-rdel]', body).forEach((b) => { b.onclick = async () => { if (!(await confirmDialog('Delete this record?', 'It and its documents are removed. The deletion is logged.', 'Delete'))) return; try { await api('record_delete', { id: b.dataset.rdel }); reload(); } catch (e) { showError(e); } }; });
}

/* -------------------------------------------------------------- exports -- */
async function exportsTab(body) {
  if (!S.can.export) { body.innerHTML = '<p class="muted">You do not have permission to export the accounts.</p>'; return; }
  body.innerHTML = `${periodBar()}
    <div class="admin-cols">
      <div class="card"><h3 class="h6">Registers (CSV, opens in Excel)</h3>
        <p><button type="button" class="btn small" data-x="sales">Sales register</button> <button type="button" class="btn small" data-x="purchases">Purchase register</button></p>
        <p class="small muted">For the dates above. Every download is logged.</p></div>
      <div class="card"><h3 class="h6">GST</h3><p class="small">The monthly summary and the GSTR-1 file are on the <a href="?tab=gst" data-go-gst>GST summary</a> tab.</p>
        <p class="small muted">Purchase data comes in from the portal as GSTR-2B (see that tab).</p></div>
      <div class="card"><h3 class="h6">Accountant report</h3><p class="small">Income, expenses by category, profit estimate with its basis, assets, liabilities and other records, for one financial year.</p>
        <p><select data-fy-x aria-label="Financial year">${S.fys.map((f) => `<option value="${f}">FY 20${f.slice(0, 2)}-${f.slice(3)}</option>`).join('')}</select> <button type="button" class="btn small" data-acc-x>Download</button></p></div>
    </div>`;
  bindPeriod(body, () => exportsTab(body));
  $$('[data-x]', body).forEach((b) => { b.onclick = async () => { try { download(await api('export', { what: b.dataset.x, ...range })); } catch (e) { showError(e); } }; });
  $('[data-acc-x]', body).onclick = async () => { try { download(await api('export', { what: 'accountant', fy: $('[data-fy-x]', body).value })); } catch (e) { showError(e); } };
}

/* ------------------------------------------------------------------ log -- */
async function logTab(body) {
  if (!S.can.admin) { body.innerHTML = '<p class="muted">Only the administrator can see the accounts log.</p>'; return; }
  const r = await api('log');
  const what = (a) => ({ 'finance.expense.add': 'Expense added', 'finance.expense.edit': 'Expense changed', 'finance.expense.delete': 'Expense deleted', 'finance.expenses.import': 'Expenses imported',
    'finance.expense.from_2b': 'Expense from GSTR-2B', 'finance.itc.eligible': 'Credit marked eligible', 'finance.itc.ineligible': 'Credit marked not eligible', 'finance.itc.review': 'Credit back to review',
    'finance.gstr2b.import': 'GSTR-2B uploaded', 'finance.gstr2b.match': 'Matched again', 'finance.file.add': 'Document attached', 'finance.file.view': 'Document opened', 'finance.file.delete': 'Document removed',
    'finance.return.filed': 'Return recorded as filed', 'finance.return.prepared': 'Return set back to not filed', 'finance.record.add': 'Record added', 'finance.record.edit': 'Record changed', 'finance.record.delete': 'Record deleted',
    function: 'Opened / looked up' }[a] || (a.startsWith('finance.export.') ? `Downloaded: ${a.slice(15)}` : a));
  body.innerHTML = `<p class="small muted">Who looked at, changed, imported, reviewed or downloaded anything in Accounts (latest 300). The full history is in the Activity log.</p>
    ${table([{ label: 'When', html: (x) => esc(fmtDate(x.at, { dateStyle: 'medium', timeStyle: 'short' })) }, { label: 'Who', html: (x) => esc(x.by || '—') }, { label: 'What', html: (x) => esc(what(x.action)) },
      { label: 'Details', html: (x) => `<span class="small">${esc(JSON.stringify(x.new || x.old || '') .slice(0, 220))}</span>` }], r.log, { empty: 'Nothing logged yet.' })}`;
}

/* --------------------------------------------------------------- render -- */
export async function render() {
  setActions('');
  const root = area();
  S = await api('settings');
  if (!range.from) Object.assign(range, fyRange(S.fy));
  const want = new URLSearchParams(location.search).get('tab') || 'overview';
  const tabs = TABS.filter(([k]) => k !== 'log' || S.can.admin);
  const tab = tabs.some(([k]) => k === want) ? want : 'overview';
  root.innerHTML = `<nav class="admin-tabs" aria-label="Accounts">${tabs.map(([k, l]) => `<a href="?tab=${k}" data-tab="${k}" class="${k === tab ? 'is-active' : ''}" ${k === tab ? 'aria-current="page"' : ''}>${esc(l)}</a>`).join('')}</nav>
    <p class="small muted">${S.registered ? `CRDC GSTIN <strong>${esc(S.gstin)}</strong> · ${esc(S.state)}.` : 'CRDC’s GSTIN is not saved yet, so no GST is charged on sales.'} Nothing in this section is ever sent to the GST portal.</p>
    <div data-tab-body></div>`;
  $$('[data-tab]', root).forEach((a) => { a.onclick = (e) => { e.preventDefault(); history.replaceState(null, '', `?tab=${a.dataset.tab}`); render().catch(showError); }; });
  const body = $('[data-tab-body]', root);
  body.addEventListener('click', (e) => { if (e.target.closest('[data-go-gst]')) { e.preventDefault(); history.replaceState(null, '', '?tab=gst'); render().catch(showError); } });
  const fn = { overview: overviewTab, expenses: expensesTab, portal: portalTab, sales: salesTab, gst: gstTab, incometax: incomeTab, exports: exportsTab, log: logTab }[tab];
  await fn(body);
}
