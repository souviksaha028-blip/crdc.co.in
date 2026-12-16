// FILE #707 · Requests & quotations · see docs/FILE-MAP.md
/* CRDC Admin — Requests & quotations
   Commission, custom-material, collaboration, fellowship, research and
   general enquiries. Staff review each request and build a quotation by
   hand (materials, labour, research time, quantity, complexity, delivery…).
   Nothing is priced automatically. Sending emails the client, who accepts
   the quotation in their account. Commissions and artworks are then paid
   outside the website: staff add a payment link and/or bank details, check
   the receipt the client uploads, confirm it, and move the work through its
   stages (with progress updates for commissions). */
import { $, $$, esc, url, money, fmtDate, statusBadge, statusLabel, toast, showError, confirmDialog, dialog } from '../components.js';
import { must, invoke, getSetting } from '../database.js';
import { CONFIG } from '../config.js';
import { STAGE_LABEL, stagesFor, isMade, paymentSummary, PART_LABEL } from '../fulfil.js';
import { hsnInput, gstSelect, gstBreakup, STATES, UNITS, wireHsnPicker, cleanCode, GSTIN_RE, roundRupee } from '../hsn.js';
import { ctx, area } from './shell.js';
import { table, panel, signedUrlSafe, formHTML, readForm } from './ui.js';

const KINDS = [['', 'All'], ['commission', 'Commissions'], ['material', 'Materials'], ['collaboration', 'Collaborations'], ['fellowship', 'Fellowship'], ['research_submission', 'Research submissions'], ['artwork_enquiry', 'Artwork enquiries'], ['conservation', 'Conservation & restoration'], ['enquiry', 'Enquiries']];
const STATUSES = ['new', 'reviewing', 'quoted', 'accepted', 'in_progress', 'completed', 'declined', 'closed'];
const LINE_CATS = ['Materials', 'Labour', 'Research & development', 'Testing', 'Complexity', 'Framing / finishing', 'Packing & delivery', 'Installation', 'Travel', 'Other'];
let rows = []; const filter = { kind: new URLSearchParams(location.search).get('kind') || '', status: 'open', q: '' };
let taxCfg = {}; // site_settings 'tax': gstin, pan, state, gst_quotes

async function load() {
  let q = ctx.db.from('requests').select('*, quotes(id,number,status,total_paise)').order('created_at', { ascending: false }).limit(300);
  if (filter.kind) q = q.eq('kind', filter.kind);
  if (filter.status === 'open') q = q.in('status', ['new', 'reviewing', 'quoted', 'accepted', 'in_progress']); else if (filter.status) q = q.eq('status', filter.status);
  rows = must(await q);
}
function draw() {
  const f = rows.filter((r) => !filter.q || `${r.code} ${r.name} ${r.email} ${r.subject}`.toLowerCase().includes(filter.q));
  $('[data-list]').innerHTML = table([
    { label: 'Received', html: (r) => `<button class="link strong" data-open="${r.id}">${esc(fmtDate(r.created_at, { dateStyle: 'medium' }))}</button><div class="small muted">${esc(r.code)}</div>` },
    { label: 'Type', html: (r) => esc(statusLabel(r.kind)) },
    { label: 'Subject', html: (r) => esc(r.subject || '') },
    { label: 'From', html: (r) => `${esc(r.name)}<div class="small muted">${esc(r.email)}</div>` },
    { label: 'Quote', html: (r) => (r.quotes || []).map((q) => `${esc(q.number)} ${statusBadge(q.status)}`).join('<br>') || '—' },
    { label: 'Status', html: (r) => statusBadge(r.stage ? STAGE_LABEL[r.stage] : r.status) },
  ], f, { empty: 'No requests in this view.' });
}

const lineRow = (i = {}) => `<tr class="qline" data-cat="${esc(i.category || '')}">
  <td class="ql-p"><input class="ql-label" value="${esc(i.label || '')}" placeholder="Particular, e.g. Original sculpture in marble" aria-label="Particular" required>
    <textarea class="ql-det" rows="${i.details ? Math.min(6, String(i.details).split('\n').length + 1) : 1}" maxlength="4000" placeholder="Details printed under this line: size, materials used, year… (optional)" aria-label="Line details">${esc(i.details || '')}</textarea></td>
  <td class="ql-h">${hsnInput(i.hsn, { cls: 'ql-hsn' })}</td>
  <td class="ql-q"><input class="ql-qty" type="number" min="0" step="any" value="${esc(i.qty ?? 1)}" aria-label="Quantity"></td>
  <td class="ql-u"><input class="ql-unit" list="ql-units" maxlength="20" value="${esc(i.unit || '')}" placeholder="pcs" aria-label="Unit"></td>
  <td class="ql-r"><input class="ql-rate" type="number" min="0" step="0.01" value="${i.rate_paise != null ? i.rate_paise / 100 : i.amount_paise != null ? i.amount_paise / 100 : ''}" placeholder="Rate ₹" aria-label="Rate in rupees"></td>
  <td class="ql-g">${gstSelect(i.gst_rate)}</td>
  <td class="right ql-amt"></td><td class="ql-x"><button type="button" class="link small" data-ql-rm aria-label="Remove line">×</button></td></tr>`;

function quoteEditor(q) {
  return `<div class="quote-builder" data-qb="${q.id || ''}">
    <div class="flex between"><h3 class="mb-0">${q.id ? `Quotation ${esc(q.number)} ${statusBadge(q.status)}` : 'New quotation'}</h3></div>
    <div class="field mt-1"><label>Title</label><input data-q-title value="${esc(q.title || '')}" placeholder="e.g. Marble relief, 24 × 36 in"></div>
    <div class="table-wrap qwrap"><table class="data small mt-1 qtable"><thead><tr><th>Particulars</th><th>HSN / SAC</th><th>Qty</th><th>Unit</th><th>Rate (₹)</th><th>GST</th><th class="right">Amount</th><th></th></tr></thead>
      <tbody>${(q.items?.length ? q.items : [{}]).map(lineRow).join('')}</tbody></table></div>
    <datalist id="ql-units">${UNITS.map((u) => `<option value="${u}">`).join('')}</datalist>
    <button type="button" class="link small" data-ql-add>+ Add line</button>
    <div class="form-grid mt-1">
      <div class="field"><label>Discount (₹)</label><input type="number" min="0" step="0.01" data-q-disc value="${q.discount_paise ? q.discount_paise / 100 : ''}"></div>
      <div class="field"><label>Deposit to begin (%)</label><input type="number" min="0" max="100" step="1" data-q-dep value="${q.total_paise && q.deposit_paise ? Math.round(q.deposit_paise / q.total_paise * 100) : 50}"></div>
      <div class="field"><label>Valid until</label><input type="date" data-q-valid value="${esc(q.valid_until || new Date(Date.now() + 30 * 864e5).toISOString().slice(0, 10))}"></div>
      <div class="field full"><label>Message to the client</label><textarea rows="3" data-q-msg>${esc(q.message || '')}</textarea></div>
    </div>
    <fieldset class="gst-box mt-1"><legend>Client &amp; GST</legend>
      <div class="form-grid">
        <div class="field"><label>GST on this quotation</label><select data-q-gst>
          <option value="none" ${gstMode(q) === 'none' ? 'selected' : ''}>No GST</option>
          <option value="exclusive" ${gstMode(q) === 'exclusive' ? 'selected' : ''}>Add GST to the prices</option></select></div>
        <div class="field"><label>Place of supply</label><select data-q-pos>${STATES.map(([c, n]) => `<option value="${esc(n)}" ${n === (q.place_of_supply || taxCfg.state || '') ? 'selected' : ''}>${esc(n)} (${c})</option>`).join('')}</select>
          <span class="hint">The client's state. Same as yours (${esc(taxCfg.state || 'not set')}) → CGST + SGST; otherwise IGST.</span></div>
        <div class="field"><label>Client GSTIN (business clients)</label><input data-q-bgstin maxlength="15" value="${esc(q.buyer_gstin || '')}" placeholder="Optional" style="text-transform:uppercase"></div>
        <div class="field full"><label>Client billing address (printed under “Bill to”)</label><textarea data-q-baddr rows="2" maxlength="500">${esc(q.buyer_address || '')}</textarea></div>
        <div class="field full"><label>Ship to (only if different from the billing address)</label><textarea data-q-ship rows="2" maxlength="500" placeholder="Name and delivery address">${esc(q.ship_address || '')}</textarea></div>
      </div>
      ${!taxCfg.gstin ? '<p class="notice small mb-0">Your GSTIN is not set. Add it in Settings → GST &amp; PAN so it prints on GST bills.</p>' : ''}
      <p class="small muted mb-0">Type an HSN / SAC code on each line, press ▾ to see the list, or search by words (painting, sculpture, pigment, restoration, consulting…). Picking a code sets its suggested GST rate. Confirm codes and rates with your accountant.</p>
    </fieldset>
    <div class="summary mt-1"><div class="summary-row"><span>Subtotal</span><span data-q-sub></span></div><div class="summary-row"><span>Discount</span><span data-q-dsc></span></div>
      <div data-q-taxrows></div>
      <div class="summary-row total"><span>Total</span><span data-q-tot></span></div><div class="summary-row"><span>Deposit</span><span data-q-dpt></span></div></div>
  </div>`;
}
const gstMode = (q) => q.gst_mode || (q.id ? 'none' : (taxCfg.gst_quotes ? 'exclusive' : 'none'));
function calc(box) {
  let sub = 0; const items = [];
  $$('.qline', box).forEach((tr) => {
    const a = Math.round((Number($('.ql-qty', tr).value) || 0) * (Number($('.ql-rate', tr).value) || 0) * 100);
    $('.ql-amt', tr).textContent = money(a); sub += a;
    items.push({ amount_paise: a, gst_rate: $('.ql-gst', tr).value });
  });
  const disc = Math.min(Math.round((Number($('[data-q-disc]', box).value) || 0) * 100), sub);
  const mode = $('[data-q-gst]', box).value;
  const b = gstBreakup({ items, discount_paise: disc, mode, supplyState: $('[data-q-pos]', box).value, homeState: taxCfg.state || '' });
  const raw = Math.max(sub - disc, 0) + (mode === 'exclusive' ? b.tax : 0);
  const tot = roundRupee(raw); const ro = tot - raw; // the database rounds the total to the rupee the same way
  const dep = Math.round(tot * Math.min(100, Math.max(0, Number($('[data-q-dep]', box).value) || 0)) / 100);
  $$('.ql-gst', box).forEach((sel) => { sel.disabled = mode === 'none'; });
  $('[data-q-sub]', box).textContent = money(sub); $('[data-q-dsc]', box).textContent = disc ? '− ' + money(disc) : '—';
  const row = (l, v) => `<div class="summary-row"><span>${l}</span><span>${money(v)}</span></div>`;
  $('[data-q-taxrows]', box).innerHTML = (mode === 'exclusive' ? row('Taxable value', b.taxable) + (b.inter ? row('IGST', b.igst) : row('CGST', b.cgst) + row('SGST', b.sgst)) : '')
    + (ro ? `<div class="summary-row"><span>Round off</span><span>${ro < 0 ? '− ' : ''}${money(Math.abs(ro))}</span></div>` : '');
  $('[data-q-tot]', box).textContent = money(tot); $('[data-q-dpt]', box).textContent = dep ? money(dep) : 'Full payment';
  return { sub, disc, tot, dep };
}
function readQuote(box) {
  const mode = $('[data-q-gst]', box).value;
  const items = $$('.qline', box).map((tr) => {
    const qty = Number($('.ql-qty', tr).value) || 0; const rate = Math.round((Number($('.ql-rate', tr).value) || 0) * 100);
    const label = $('.ql-label', tr).value.trim(); const g = $('.ql-gst', tr).value;
    const it = { label, qty, rate_paise: rate, amount_paise: Math.round(qty * rate) };
    const det = $('.ql-det', tr).value.trim(); if (det) it.details = det;
    const unit = $('.ql-unit', tr).value.trim(); if (unit) it.unit = unit;
    if (tr.dataset.cat) it.category = tr.dataset.cat;
    const hsn = cleanCode($('.ql-hsn', tr).value, `HSN / SAC code for “${label || 'item'}”`); if (hsn) it.hsn = hsn;
    if (g !== '') it.gst_rate = Number(g);
    return it;
  }).filter((i) => i.label && i.amount_paise > 0);
  if (mode === 'exclusive') {
    const missing = items.filter((i) => i.gst_rate == null || !i.hsn).map((i) => i.label);
    if (missing.length) throw new Error(`Add an HSN / SAC code and GST rate for: ${missing.join(', ')} (or choose “No GST”)`);
  }
  const bg = $('[data-q-bgstin]', box).value.trim().toUpperCase();
  if (bg && !GSTIN_RE.test(bg)) throw new Error('The client GSTIN is not valid (15 characters, e.g. 19ABCDE1234F1Z5)');
  const { disc, dep } = calc(box);
  return { title: $('[data-q-title]', box).value.trim(), items, discount_paise: disc, deposit_paise: dep, valid_until: $('[data-q-valid]', box).value || null, message: $('[data-q-msg]', box).value.trim(),
    gst_mode: mode, place_of_supply: $('[data-q-pos]', box).value || null, buyer_gstin: bg || null, buyer_address: $('[data-q-baddr]', box).value.trim() || null, ship_address: $('[data-q-ship]', box).value.trim() || null };
}

/* ------------------------------------------- payment, receipts, stages -- */
function fulfilmentHTML(r, q, receipts, updates, defaults) {
  const sum = paymentSummary(q, receipts);
  const mine = receipts.filter((p) => p.quote_id === q.id);
  const stages = stagesFor(r.kind);
  const nextPart = sum.confirmed > 0 && sum.confirmed >= q.deposit_paise ? 'balance' : q.deposit_paise > 0 ? 'advance' : 'full';
  return `<section class="fulfil" data-fq="${q.id}">
    <hr class="matra"><h3 class="mb-0">Payment &amp; progress — ${esc(q.number)}</h3>
    <p class="small muted">Total ${money(q.total_paise)} · advance ${money(q.deposit_paise)} · confirmed ${money(sum.confirmed)} · balance ${money(sum.balance)}
      · <a href="${url('customer/quotation.html?id=' + q.id)}" target="_blank">Quotation / bill PDF ↗</a></p>
    ${!r.user_id ? '<p class="notice small">This client has no account yet. Ask them to sign up with ' + esc(r.email) + ' so they can see the payment details, upload receipts and follow progress.</p>' : ''}

    <h4 class="h5 mt-2">1. Payment details for the client</h4>
    ${q.payment_requested_at ? `<p class="small muted">Last sent ${esc(fmtDate(q.payment_requested_at, { dateStyle: 'medium', timeStyle: 'short' }))} (${esc(PART_LABEL[q.payment_part] || '')}).</p>` : ''}
    ${ctx.can('requests.quote_approve') ? `<div class="form-grid">
      <div class="field"><label>Requesting</label><select data-pd-part>${['advance', 'balance', 'full'].map((p) => `<option value="${p}" ${p === nextPart ? 'selected' : ''}>${PART_LABEL[p]}</option>`).join('')}</select></div>
      ${ctx.isAdmin() ? `<div class="field"><label>Payment link (optional)</label><input data-pd-link type="url" value="${esc(q.payment_link || defaults.payment_link || '')}" placeholder="https://…"></div>
      <div class="field full"><label>Bank / UPI details</label><textarea rows="5" data-pd-bank placeholder="Account name&#10;Bank&#10;Account number&#10;IFSC&#10;UPI ID">${esc(q.bank_details || defaults.bank_details || '')}</textarea></div>` : ''}
      <div class="field full"><label>Note to the client (optional)</label><input data-pd-note value="${esc(q.payment_note || '')}"></div>
    </div>
    ${ctx.isAdmin() ? '<p class="small muted">Do not use the Razorpay consultation account\'s payment links here: that account is registered for consultations only.</p>'
      : '<p class="small muted">The client is shown the administrator\'s bank and payment details (Settings → Bank & payment details). Only the administrator can see or change them.</p>'}
    <button type="button" class="btn small" data-pd-send ${q.status === 'paid' ? 'disabled' : ''}>Send payment details</button>
    ${(ctx.isAdmin() || ctx.can('paylinks.create')) && q.status !== 'paid' ? `<p class="small muted mt-1">Or let the client pay online: CRDC emails a private Razorpay payment link for what is due now. The payment is verified on the server and updates this quotation by itself (Payment links).</p>
      <button type="button" class="btn small ghost" data-pl-gen>Generate payment link</button>` : ''}` : '<p class="small muted">Requesting payment needs the “Approve quotes” permission.</p>'}

    <h4 class="h5 mt-2">2. Receipts from the client</h4>
    ${mine.length ? `<table class="data small"><tbody>${mine.map((p) => `<tr>
      <td>${esc(fmtDate(p.created_at, { dateStyle: 'medium', timeStyle: 'short' }))}<div class="muted">${esc(PART_LABEL[p.part])}${p.reference ? ' · Ref ' + esc(p.reference) : ''}${p.note ? ' · ' + esc(p.note) : ''}</div></td>
      <td>${p.file?.path ? `<button type="button" class="link" data-file="${esc(p.file.path)}">View receipt</button>` : ''}</td>
      <td class="right">${money(p.amount_paise)}</td>
      <td class="right">${p.status === 'submitted' && ctx.can('requests.receipts') ? `<button type="button" class="btn small" data-rc-ok="${p.id}">Confirm</button> <button type="button" class="btn small ghost" data-rc-no="${p.id}">Reject</button>` : statusBadge(p.status)}${p.admin_note ? `<div class="muted">${esc(p.admin_note)}</div>` : ''}</td></tr>`).join('')}</tbody></table>`
      : '<p class="small muted">No receipts yet.</p>'}
    <p class="small muted">Check the money has arrived in the bank before confirming. Confirming moves the work to the next stage and tells the client.</p>

    <h4 class="h5 mt-2">3. Stage</h4>
    ${ctx.can('requests.status') ? `<div class="flex"><select data-stage>${stages.map((st) => `<option value="${st}" ${st === r.stage ? 'selected' : ''}>${esc(STAGE_LABEL[st])}</option>`).join('')}</select>
      <button type="button" class="btn small ghost" data-stage-save>Update stage</button></div>` : ''}
    ${r.stage_changed_at ? `<p class="small muted">Current: ${esc(STAGE_LABEL[r.stage] || '—')} since ${esc(fmtDate(r.stage_changed_at, { dateStyle: 'medium' }))}</p>` : ''}

    ${isMade(r.kind) ? `<h4 class="h5 mt-2">4. Progress updates</h4>
    <div class="form-grid">
      <div class="field full"><label>Title</label><input data-up-title maxlength="200" placeholder="e.g. Underpainting finished"></div>
      <div class="field full"><label>What has been done</label><textarea rows="3" data-up-body maxlength="5000"></textarea></div>
      <div class="field full"><label>Photos (optional)</label><input type="file" accept="image/*" multiple data-up-files></div>
    </div>
    ${ctx.can('requests.status') ? `<button type="button" class="btn small" data-up-post ${r.user_id ? '' : 'disabled title="The client needs an account first"'}>Post update</button>` : ''}
    ${updates.length ? `<ul class="plain small mt-1">${updates.map((u) => `<li><strong>${esc(fmtDate(u.created_at, { dateStyle: 'medium' }))}</strong> · ${esc(STAGE_LABEL[u.stage] || '')} — ${esc(u.title || '')}${(u.images || []).length ? ` · ${u.images.map((im) => `<button type="button" class="link" data-file="${esc(im.path)}">photo</button>`).join(' ')}` : ''} ${ctx.can('requests.status') ? `<button type="button" class="link small" data-up-del="${u.id}">Delete</button>` : ''}</li>`).join('')}</ul>` : ''}` : ''}
  </section>`;
}

async function open(id) {
  const r = must(await ctx.db.from('requests').select('*').eq('id', id).single());
  const quotes = must(await ctx.db.from('quotes').select('*').eq('request_id', id).order('created_at'));
  const editable = quotes.find((q) => q.status === 'draft');
  const active = [...quotes].reverse().find((q) => ['accepted', 'deposit_paid', 'paid'].includes(q.status));
  const [receipts, updates, defaults] = active ? await Promise.all([
    ctx.db.from('quote_payments').select('*').eq('quote_id', active.id).order('created_at').then(must),
    ctx.db.from('request_updates').select('*').eq('request_id', id).order('created_at', { ascending: false }).then(must),
    getSetting('payment_details'),
  ]) : [[], [], {}];
  const quotable = ['commission', 'material', 'collaboration', 'artwork_enquiry', 'conservation', 'enquiry'].includes(r.kind);
  const hasProject = ['commission', 'conservation'].includes(r.kind) && ctx.can('requests.view');
  const canQuote = quotable && (editable ? ctx.can('requests.quote_edit') : ctx.can('requests.quote_create'));
  const canSend = ctx.can('requests.quote_approve');
  if (canQuote) { taxCfg = await getSetting('tax'); wireHsnPicker(); }
  const d = panel({
    title: `${statusLabel(r.kind)} — ${r.code}`,
    body: `<dl class="specs small"><dt>From</dt><dd>${esc(r.name)} · <a href="mailto:${esc(r.email)}">${esc(r.email)}</a>${r.phone ? ' · ' + esc(r.phone) : ''}${r.user_id ? ' · has account' : ''}</dd>
      <dt>Received</dt><dd>${esc(fmtDate(r.created_at, { dateStyle: 'medium', timeStyle: 'short' }))}</dd><dt>Subject</dt><dd>${esc(r.subject || '')}</dd>
      ${Object.entries(r.data || {}).filter(([, v]) => v !== '' && v != null && !(Array.isArray(v) && !v.length)).map(([k, v]) => `<dt>${esc(statusLabel(k))}</dt><dd>${k === 'colour' ? `<span class="swatch-dot" style="background:${esc(v)}"></span> ` : ''}${esc(Array.isArray(v) ? v.join(', ') : v)}</dd>`).join('')}
      ${(r.attachments || []).length ? `<dt>Files</dt><dd>${r.attachments.map((a) => `<button type="button" class="link" data-file="${esc(a.path)}">${esc(a.name)}</button>`).join(', ')}</dd>` : ''}</dl>
      ${ctx.can('requests.status') ? `<div class="form-grid mt-1"><div class="field"><label>Status</label><select data-r-status>${STATUSES.map((s) => `<option value="${s}" ${s === r.status ? 'selected' : ''}>${statusLabel(s)}</option>`).join('')}</select></div>
        <div class="field full"><label>Internal notes</label><textarea rows="3" data-r-notes>${esc(r.admin_notes || '')}</textarea></div></div>`
        : `<p class="small mt-1">Status: ${statusBadge(r.status)}${r.admin_notes ? ` · ${esc(r.admin_notes)}` : ''}</p>`}
      ${quotes.filter((q) => q.status !== 'draft').map((q) => `<div class="quote"><strong>${esc(q.number)}</strong> ${statusBadge(q.status)} · ${money(q.total_paise)}${q.deposit_paise ? ` (deposit ${money(q.deposit_paise)})` : ''} · sent ${esc(q.sent_at ? fmtDate(q.sent_at, { dateStyle: 'medium' }) : '—')}
        ${['sent'].includes(q.status) && canSend ? `<button type="button" class="link small" data-q-cancel="${q.id}">Withdraw</button>` : ''}</div>`).join('')}
      ${hasProject ? '<section class="project-record" data-project><hr class="matra"><p class="small muted">Loading the project record…</p></section>' : ''}
      ${active ? fulfilmentHTML(r, active, receipts, updates, defaults) : ''}
      ${canQuote ? `<hr class="matra">${editable ? quoteEditor(editable) : quotes.some((q) => ['sent', 'accepted', 'deposit_paid'].includes(q.status)) ? '<button type="button" class="btn small ghost" data-new-quote>Create a revised quotation</button>' : quoteEditor({})}` : ''}
      ${ctx.can('requests.delete') ? '<p class="mt-2"><button type="button" class="link small danger" data-r-del>Delete this request</button></p>' : ''}`,
    saveLabel: 'Save',
    extra: canQuote ? `<button type="button" class="btn small ghost" data-save-draft>Save quote draft</button>${canSend ? '<button type="button" class="btn small gold" data-send>Send quotation</button>' : ''}` : '',
    onSave: async (dd) => {
      if (!ctx.can('requests.status')) return;
      must(await ctx.db.from('requests').update({ status: $('[data-r-status]', dd).value, admin_notes: $('[data-r-notes]', dd).value }).eq('id', r.id));
      toast('Request updated.', 'success'); await load(); draw();
    },
  });
  if (hasProject) { loadProject(d, r); wireRefUpload(d, r); }
  const qb = () => $('.quote-builder', d);
  if (qb()) calc(qb());
  d.addEventListener('input', (e) => { if (e.target.matches('.ql-det')) e.target.rows = Math.min(8, e.target.value.split('\n').length + (e.target.value ? 1 : 0) || 1); if (qb()) calc(qb()); });
  d.addEventListener('change', () => { if (qb()) calc(qb()); });
  const saveQuote = async (send) => {
    const box = qb(); if (!box) return;
    const v = readQuote(box);
    if (!v.items.length) throw new Error('Add at least one priced line');
    const row = { ...v, request_id: r.id, user_id: r.user_id, currency: 'INR' };
    let qid = box.dataset.qb;
    if (qid) must(await ctx.db.from('quotes').update(row).eq('id', qid));
    else { qid = must(await ctx.db.from('quotes').insert({ ...row, status: 'draft' }).select('id').single()).id; box.dataset.qb = qid; }
    if (send) {
      if (!(await confirmDialog('Send this quotation?', `It will be emailed to ${r.email}. The client can then accept it in their account, and you add the payment details here.`, 'Send'))) return;
      must(await ctx.db.from('quotes').update({ status: 'sent' }).eq('id', qid));   // the server also marks the request "quoted"
      await invoke('notify', { type: 'quote', id: qid });
      toast('Quotation sent.', 'success'); d.close(); d.remove(); await load(); draw();
    } else toast('Draft saved.', 'success');
  };
  d.addEventListener('click', async (e) => {
    try {
      const f = e.target.closest('[data-file]'); if (f) { const u = await signedUrlSafe(f.dataset.file); if (u) window.open(u, '_blank', 'noopener'); }
      if (e.target.closest('[data-ql-add]')) { $('tbody', qb()).insertAdjacentHTML('beforeend', lineRow({})); calc(qb()); }
      if (e.target.closest('[data-ql-rm]')) { e.target.closest('tr').remove(); calc(qb()); }
      if (e.target.closest('[data-new-quote]')) { e.target.closest('[data-new-quote]').outerHTML = quoteEditor({}); calc(qb()); }
      if (e.target.closest('[data-save-draft]')) await saveQuote(false);
      if (e.target.closest('[data-send]')) await saveQuote(true);
      if (hasProject) await projectClick(e, d, r);
      if (active) await fulfilmentClick(e, d, r, active);
      if (e.target.closest('[data-r-del]') && await confirmDialog('Delete this request?', `${r.code} and its quotations are removed for good. This cannot be undone.`, 'Delete')) {
        must(await ctx.db.from('requests').delete().eq('id', r.id).select('id')).length || (() => { throw new Error('This request could not be deleted'); })();
        toast('Request deleted.'); d.close(); d.remove(); await load(); draw(); return;
      }
      const qc = e.target.closest('[data-q-cancel]');
      if (qc && await confirmDialog('Withdraw quotation?', 'The client will no longer be able to accept it.', 'Withdraw')) { must(await ctx.db.from('quotes').update({ status: 'cancelled' }).eq('id', qc.dataset.qCancel)); toast('Withdrawn.'); d.close(); d.remove(); open(r.id); }
    } catch (err) { showError(err, $('[data-sp-status]', d)); }
  });
}

/* ------------------------------------------------- commission portal --
   The private project record (staff only): client details, the project description, reference pictures
   (private uploads), pictures of the finished work and the full history. A completed commission can be
   turned into a DRAFT portfolio entry that carries only the finished pictures and a public description. */
const FINISHED = [{ key: 'finished', label: 'Finished artwork pictures (Media Library, may become public)', type: 'images' }];
const projectState = new WeakMap();

async function loadProject(d, r) {
  const box = $('[data-project]', d); if (!box) return;
  try {
    const res = await invoke('commission', { action: 'get', id: r.id });
    projectState.set(d, res);
    const p = res.project; const ro = res.can_save ? '' : 'disabled';
    const pf = res.portfolio;
    box.innerHTML = `<hr class="matra"><h3 class="mb-0">Project record</h3>
      <p class="small muted">Private to CRDC staff. The client and website visitors never see this section.</p>
      <div class="form-grid">
        <div class="field"><label>Organisation / collection</label><input data-pj="organisation" value="${esc(p.client.organisation)}" maxlength="200" ${ro}></div>
        <div class="field"><label>City</label><input data-pj="city" value="${esc(p.client.city)}" maxlength="120" ${ro}></div>
        <div class="field full"><label>Address</label><textarea rows="2" data-pj="address" maxlength="1000" ${ro}>${esc(p.client.address)}</textarea></div>
        <div class="field full"><label>Notes about the client</label><textarea rows="2" data-pj="notes" maxlength="5000" ${ro}>${esc(p.client.notes)}</textarea></div>
        <div class="field full"><label>Project description</label><textarea rows="5" data-pj="description" maxlength="20000" ${ro}>${esc(p.description)}</textarea></div>
      </div>
      <h4 class="h5 mt-1">Reference pictures (private)</h4>
      <ul class="plain small" data-pj-refs>${p.reference.map((f) => refItem(f, res.can_save)).join('') || '<li class="muted" data-none>None yet.</li>'}</ul>
      ${res.can_save ? '<label class="btn small ghost">Add reference pictures<input type="file" accept="image/*,application/pdf" multiple hidden data-pj-addref></label>' : ''}
      <div class="mt-1" data-pj-finished>${formHTML(FINISHED, { finished: p.finished })}</div>
      ${res.can_save ? '<p class="mt-1"><button type="button" class="btn small" data-pj-save>Save project record</button></p>' : ''}
      ${r.kind === 'commission' ? portfolioHTML(r, p, pf, res.can_publish) : ''}
      <details class="mt-2"><summary class="strong">Project history (${res.history.length})</summary>
        <ol class="plain small history-list">${res.history.map((h) => `<li><span class="muted">${esc(fmtDate(h.at, { dateStyle: 'medium', timeStyle: 'short' }))}</span> · ${esc(h.what)}${h.by ? ` <span class="muted">— ${esc(h.by)}</span>` : ''}</li>`).join('')}</ol></details>`;
  } catch (err) { box.innerHTML = `<p class="notice small">${esc(err.message)}</p>`; }
}
const refItem = (f, edit) => `<li data-ref="${esc(f.path)}" data-name="${esc(f.name)}"><button type="button" class="link" data-file="${esc(f.path)}">${esc(f.name)}</button>${edit ? ' <button type="button" class="link small danger" data-pj-rmref>Remove</button>' : ''}</li>`;

function portfolioHTML(r, p, pf, canPublish) {
  const done = ['completed', 'closed'].includes(r.status) || r.stage === 'delivered';
  if (pf && pf.status !== 'draft') return `<h4 class="h5 mt-2">Public portfolio</h4><p class="small">In the portfolio: <a href="content.html?c=commissions">${esc(pf.title)}</a> ${statusBadge(pf.status)}</p>`;
  return `<h4 class="h5 mt-2">Public portfolio</h4>
    <p class="small muted">Only the finished pictures and what you write below are copied. Never the client's name, contact details, price, reference pictures or notes. It stays a draft until it is published in Content → Commission Portfolio.</p>
    ${pf ? `<p class="small">Draft: <a href="content.html?c=commissions">${esc(pf.title)}</a> ${statusBadge(pf.status)}</p>` : ''}
    ${!done ? '<p class="small muted">Available once the commission is completed or delivered.</p>' : !canPublish ? '<p class="small muted">Adding to the portfolio needs the “Create content” permission.</p>' : `<div class="form-grid">
      <div class="field full"><label>Title on the website</label><input data-pf="title" maxlength="200" value="${esc(pf?.title || r.subject || '')}"></div>
      <div class="field full"><label>Public description</label><textarea rows="2" data-pf="summary" maxlength="1000"></textarea></div>
      <div class="field"><label>Medium</label><input data-pf="medium" maxlength="200"></div><div class="field"><label>Size</label><input data-pf="size" maxlength="120"></div>
      <div class="field"><label>Year</label><input data-pf="year" maxlength="10" value="${esc(String(r.created_at || '').slice(0, 4))}"></div>
      <div class="field"><label>Credit (optional)</label><input data-pf="credit" maxlength="200" placeholder="e.g. Private collection, Kolkata"></div></div>
      <button type="button" class="btn small ghost" data-pf-make>${pf ? 'Update portfolio draft' : 'Make portfolio draft'}</button>`}`;
}

async function projectClick(e, d, r) {
  const box = $('[data-project]', d); if (!box) return;
  const reload = () => loadProject(d, r);
  const rm = e.target.closest('[data-pj-rmref]'); if (rm) { rm.closest('li').remove(); return; }
  if (e.target.closest('[data-pj-save]')) {
    const v = (k) => $(`[data-pj="${k}"]`, box).value;
    const fin = readForm($('[data-pj-finished] [data-scope]', box), FINISHED).finished || [];
    await invoke('commission', { action: 'save', id: r.id, description: v('description'),
      client: { organisation: v('organisation'), city: v('city'), address: v('address'), notes: v('notes') },
      reference: $$('[data-ref]', box).map((li) => ({ path: li.dataset.ref, name: li.dataset.name })),
      finished: fin.map((f) => (typeof f === 'string' ? { src: f } : f)) });
    toast('Project record saved.', 'success'); return reload();
  }
  if (e.target.closest('[data-pf-make]')) {
    const v = (k) => $(`[data-pf="${k}"]`, box).value;
    await invoke('commission', { action: 'portfolio', id: r.id, title: v('title'), summary: v('summary'), medium: v('medium'), size: v('size'), year: v('year'), credit: v('credit') });
    toast('Portfolio draft ready. Publish it in Content → Commission Portfolio.', 'success'); return reload();
  }
}

/** Reference pictures go to this request's private folder. */
function wireRefUpload(d, r) {
  d.addEventListener('change', async (e) => {
    const inp = e.target.closest('[data-pj-addref]'); if (!inp) return;
    const list = $('[data-pj-refs]', d);
    try {
      for (const f of [...inp.files]) {
        if (f.size > CONFIG.MAX_UPLOAD_MB * 1048576) throw new Error(`${f.name} is larger than ${CONFIG.MAX_UPLOAD_MB} MB`);
        const path = `requests/${r.id}/ref-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 7)}-${f.name.toLowerCase().replace(/[^a-z0-9._-]+/g, '-').slice(-60)}`;
        must(await ctx.db.storage.from(CONFIG.UPLOADS_BUCKET).upload(path, await f.arrayBuffer(), { contentType: f.type || 'application/octet-stream', upsert: false }));
        $('[data-none]', list)?.remove();
        list.insertAdjacentHTML('beforeend', refItem({ path, name: f.name }, true));
      }
      toast('Added. Save the project record to keep them.');
    } catch (err) { showError(err, $('[data-sp-status]', d)); }
    inp.value = '';
  });
}

async function fulfilmentClick(e, d, r, q) {
  const reopen = async () => { d.close(); d.remove(); await load(); draw(); open(r.id); };
  if (e.target.closest('[data-pl-gen]')) {
    if (!(await confirmDialog('Generate a payment link?', `CRDC emails ${r.email} a private link to pay what is due now on ${q.number} through Razorpay. Make sure your Razorpay account is approved for this kind of service.`, 'Generate and email'))) return;
    const res = await invoke('paylinks', { action: 'quote_link', quote_id: q.id, send: true, message: $('[data-pd-note]', d)?.value.trim() || '' });
    toast(`Payment link ${res.link.code} emailed to the client.`, 'success'); return reopen();
  }
  if (e.target.closest('[data-pd-send]')) {
    const admin = ctx.isAdmin();
    const link = admin ? $('[data-pd-link]', d).value.trim() : ''; const bank = admin ? $('[data-pd-bank]', d).value.trim() : '';
    if (admin && !link && !bank) throw new Error('Add a payment link or bank details');
    if (link && !/^https:\/\//.test(link)) throw new Error('The payment link must start with https://');
    if (/razorpay/i.test(link) && !(await confirmDialog('Razorpay link?', 'Your Razorpay account is registered for consultations only. Using it for artworks or commissions may break that agreement. Send anyway?', 'Send anyway'))) return;
    if (!(await confirmDialog('Send payment details?', 'The client will see them in their account and can download the quotation and payment request as a PDF.', 'Send'))) return;
    must(await ctx.db.from('quotes').update({ ...(admin ? { payment_link: link || null, bank_details: bank || null } : {}), payment_note: $('[data-pd-note]', d).value.trim() || null,
      payment_part: $('[data-pd-part]', d).value, payment_requested_at: new Date().toISOString() }).eq('id', q.id));
    toast('Payment details sent to the client.', 'success'); return reopen();
  }
  const ok = e.target.closest('[data-rc-ok]');
  if (ok) {
    if (!(await confirmDialog('Confirm this payment?', 'Only confirm once the money has arrived in your account. The client will be told it is confirmed.', 'Confirm payment'))) return;
    must(await ctx.db.from('quote_payments').update({ status: 'confirmed' }).eq('id', ok.dataset.rcOk));
    toast('Payment confirmed.', 'success'); return reopen();
  }
  const no = e.target.closest('[data-rc-no]');
  if (no) {
    const v = await dialog({ title: 'Reject this receipt?', body: '<div class="field"><label for="rj">Reason shown to the client</label><textarea id="rj" rows="3">The payment has not arrived in our account yet. Please check and upload the correct receipt.</textarea></div>',
      actions: [{ label: 'Cancel', value: null, ghost: true }, { label: 'Reject', collect: (dd) => ({ note: $('#rj', dd).value.trim() }) }] });
    if (!v) return;
    must(await ctx.db.from('quote_payments').update({ status: 'rejected', admin_note: v.note || null }).eq('id', no.dataset.rcNo));
    toast('Receipt rejected. The client has been told.'); return reopen();
  }
  if (e.target.closest('[data-stage-save]')) {
    const st = $('[data-stage]', d).value;
    if (st === r.stage) return;
    must(await ctx.db.from('requests').update({ stage: st }).eq('id', r.id));
    toast(`Stage updated: ${STAGE_LABEL[st]}`, 'success'); return reopen();
  }
  if (e.target.closest('[data-up-post]')) {
    const title = $('[data-up-title]', d).value.trim(); const body = $('[data-up-body]', d).value.trim(); const files = [...$('[data-up-files]', d).files];
    if (!title && !body && !files.length) throw new Error('Write something or add a photo');
    const btn = e.target.closest('[data-up-post]'); btn.disabled = true; btn.textContent = 'Posting…';
    try {
      const images = [];
      for (const f of files) {
        if (f.size > CONFIG.MAX_UPLOAD_MB * 1048576) throw new Error(`${f.name} is larger than ${CONFIG.MAX_UPLOAD_MB} MB`);
        const path = `${r.user_id}/progress/${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 7)}-${f.name.toLowerCase().replace(/[^a-z0-9._-]+/g, '-').slice(-60)}`;
        must(await ctx.db.storage.from(CONFIG.UPLOADS_BUCKET).upload(path, await f.arrayBuffer(), { contentType: f.type || 'application/octet-stream', upsert: false }));
        images.push({ path, name: f.name });
      }
      must(await ctx.db.from('request_updates').insert({ request_id: r.id, title: title || null, body: body || null, images }));
    } finally { btn.disabled = false; btn.textContent = 'Post update'; }
    toast('Update posted. The client has been notified.', 'success'); return reopen();
  }
  const del = e.target.closest('[data-up-del]');
  if (del && await confirmDialog('Delete this update?', 'The client will no longer see it.', 'Delete')) {
    must(await ctx.db.from('request_updates').delete().eq('id', del.dataset.upDel)); return reopen();
  }
}

export async function render() {
  area().innerHTML = `<div class="filters">${KINDS.map(([k, l]) => `<button class="chip ${k === filter.kind ? 'is-active' : ''}" data-k="${k}">${l}</button>`).join('')}</div>
    <div class="flex between"><select data-s><option value="open">Open</option>${STATUSES.map((s) => `<option value="${s}">${statusLabel(s)}</option>`).join('')}<option value="">All</option></select>
    <input type="search" class="search-input" placeholder="Search" data-q></div><div data-list class="mt-1"></div>`;
  await load(); draw();
  area().addEventListener('click', async (e) => {
    const k = e.target.closest('[data-k]'); if (k) { filter.kind = k.dataset.k; $$('[data-k]').forEach((x) => x.classList.toggle('is-active', x === k)); await load(); draw(); }
    const o = e.target.closest('[data-open]'); if (o) open(o.dataset.open);
  });
  $('[data-s]').onchange = async (e) => { filter.status = e.target.value; await load(); draw(); };
  $('[data-q]').oninput = (e) => { filter.q = e.target.value.trim().toLowerCase(); draw(); };
}
