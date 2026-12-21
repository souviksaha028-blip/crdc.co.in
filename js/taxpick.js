// FILE #539 · Choosing a GST treatment, HSN/SAC code and rate: approved list, GST portal link, unverified Claude suggestions · see docs/FILE-MAP.md
/* ==========================================================================
   CRDC — the tax picker shared by bills, services, artworks, courses,
   payment links and quotations.
   - findCode(): search CRDC's own HSN/SAC list. Each result shows the
     suggested code, description, rate, GST treatment, source, the date it was
     checked and whether an administrator approved it. Only approved codes
     can be added; someone who approves tax details can approve one here
     after checking it.
   - No reliable match: says so, links to the official GST portal search,
     and (if the server has a Claude key) offers suggestions clearly labelled
     "unverified". A suggestion is never applied: it opens the code form
     pre-filled, to be checked on the portal and approved first.
   - Nothing here decides the law: the server checks everything again.
   ========================================================================== */
import { $, esc, fmtDate, dialog, showError, toast } from './components.js';
import { invoke } from './database.js';
import { panel } from './admin/ui.js';

const api = (action, body = {}) => invoke('bills', { action, ...body });
let S = null;

/** The tax settings: treatments, rates, portal links, permissions (cached). */
export async function taxSettings(force = false) {
  if (!S || force) S = await api('settings');
  return S;
}

export const treatmentLabel = (key) => (S?.treatments || []).find((t) => t.key === key)?.label || key || '';

/** <select> of the GST treatments in use. */
export function treatmentSelect(value = '', { cls = 'tx-treat', name = '', id = '', blank = 'Choose…' } = {}) {
  const list = (S?.treatments || []).filter((t) => t.active && (S.registered ? t.key !== 'unregistered' : true));
  return `<select class="${esc(cls)}" ${name ? `name="${esc(name)}"` : ''} ${id ? `id="${esc(id)}"` : ''} aria-label="GST treatment"><option value="">${esc(blank)}</option>
    ${list.map((t) => `<option value="${esc(t.key)}" ${t.key === value ? 'selected' : ''} data-gst="${t.charges_gst ? 1 : 0}" data-code="${esc(t.code_rule)}">${esc(t.label)}</option>`).join('')}</select>`;
}

export function rateSelect(value, { cls = 'tx-rate', name = '', id = '' } = {}) {
  return `<select class="${esc(cls)}" ${name ? `name="${esc(name)}"` : ''} ${id ? `id="${esc(id)}"` : ''} aria-label="GST rate"><option value="">—</option>
    ${(S?.rates || []).filter((r) => r > 0).map((r) => `<option value="${r}" ${value != null && value !== '' && Number(value) === r ? 'selected' : ''}>${r}%</option>`).join('')}</select>`;
}

/** Turn the rate and code inputs on and off to match the chosen treatment. */
export function syncTaxRow(row) {
  const sel = row.querySelector('.tx-treat'); if (!sel) return;
  const o = sel.selectedOptions[0];
  const charges = o?.dataset.gst === '1'; const codeRule = o?.dataset.code || 'optional';
  const rate = row.querySelector('.tx-rate'); const code = row.querySelector('.tx-code');
  if (rate) { rate.disabled = !charges; if (!charges) rate.value = ''; }
  if (code) { code.disabled = codeRule === 'none'; if (codeRule === 'none') code.value = ''; code.placeholder = codeRule === 'required' ? 'Required' : 'Optional'; }
}

/**
 * A complete tax block for a priced item's form: treatment, code (with search) and rate.
 * v: {tax_treatment, code, gst_rate}. Read it back with readTax(root, prefix).
 */
export function taxFieldsHTML(v = {}, prefix = 'tx') {
  return `<div class="form-grid tx-row" data-tax="${esc(prefix)}">
    <div class="field"><label for="${prefix}-t">GST treatment</label>${treatmentSelect(v.tax_treatment || '', { id: `${prefix}-t`, blank: 'Not classified yet' })}
      <span class="hint">Set by someone who approves tax details. Clients never change it.</span></div>
    <div class="field"><label for="${prefix}-c">HSN / SAC code</label><span class="bl-code"><input id="${prefix}-c" class="tx-code" value="${esc(v.code || '')}" inputmode="numeric" maxlength="8"><button type="button" class="hsn-btn" data-tx-find aria-label="Find an approved code">▾</button></span>
      <span class="hint">Only codes approved in GST &amp; Invoice can be used.</span></div>
    <div class="field"><label for="${prefix}-r">GST rate</label>${rateSelect(v.gst_rate, { id: `${prefix}-r` })}</div></div>`;
}

export function readTax(root, prefix = 'tx') {
  const r = root.querySelector(`[data-tax="${prefix}"]`); if (!r) return {};
  const t = r.querySelector('.tx-treat').value;
  return { tax_treatment: t || null, code: r.querySelector('.tx-code').value.trim() || null, gst_rate: r.querySelector('.tx-rate').value === '' ? null : Number(r.querySelector('.tx-rate').value) };
}

/** Wire the tax blocks inside root: treatment changes, ▾ search. */
export function wireTax(root) {
  root.querySelectorAll('[data-tax]').forEach(syncTaxRow);
  root.addEventListener('change', (e) => { if (e.target.closest('.tx-treat')) syncTaxRow(e.target.closest('[data-tax]')); });
  root.addEventListener('click', async (e) => {
    const b = e.target.closest('[data-tx-find]'); if (!b) return;
    const row = b.closest('[data-tax]');
    const c = await findCode(row.querySelector('.tx-code').value, row.querySelector('.tx-treat').value);
    if (c) applyCode(row, c);
  });
}

/** Put a chosen approved code into a row (treatment, code, rate). */
export function applyCode(row, c) {
  const t = row.querySelector('.tx-treat'); if (t && c.treatment) t.value = c.treatment;
  syncTaxRow(row);
  const code = row.querySelector('.tx-code'); if (code) code.value = c.code;
  const rate = row.querySelector('.tx-rate'); if (rate && c.rate != null && Number(c.rate) > 0) rate.value = String(Number(c.rate));
  row.dispatchEvent(new Event('change', { bubbles: true }));
}

const codeCard = (c, n, canApprove) => `<div class="code-o${c.approved ? '' : ' unapproved'}">
  <span class="code-top"><strong>${esc(c.code)}</strong><span class="badge ${c.kind === 'sac' ? 'info' : ''}">${c.kind.toUpperCase()}</span>
    <span class="badge">${esc(treatmentLabel(c.treatment))}</span>${c.rate != null && c.treatment === 'taxable' ? `<span class="badge">${c.rate}% GST</span>` : c.treatment === 'taxable' ? '<span class="badge warn">rate chosen per bill</span>' : ''}
    ${c.approved ? '<span class="badge success">Approved</span>' : '<span class="badge warn">Needs approval</span>'}</span>
  <span class="code-desc">${esc(c.description)}</span>${c.note ? `<small>${esc(c.note)}</small>` : ''}
  <small class="muted">Source: ${esc(c.source)} · ${c.verified_on ? `checked ${esc(fmtDate(c.verified_on, { dateStyle: 'medium' }))}` : '<span class="warn-text">not checked yet</span>'}${c.approved ? ` · approved by ${esc(c.approved_by || 'an administrator')} ${esc(fmtDate(c.approved_at, { dateStyle: 'medium' }))}` : ''}</small>
  <span class="flex mt-05">${c.approved ? `<button type="button" class="btn small" data-pick="${n}">Add to bill</button>` : canApprove ? `<button type="button" class="btn small ghost" data-review="${n}">Review and approve…</button>` : '<span class="small muted">An administrator must approve it before it can be used.</span>'}</span></div>`;

/**
 * Search dialog. Resolves with the chosen approved code {code, treatment, rate, description…} or null.
 * q0: what to search for at first (a code or the line's description); t0: the line's treatment.
 */
export async function findCode(q0 = '', t0 = '') {
  await taxSettings();
  return new Promise((resolve) => {
    let done = false;
    const finish = (v) => { if (!done) { done = true; resolve(v); } };
    dialog({
      title: 'Find an HSN / SAC code',
      body: `<div class="flex wrap-gap"><input type="search" class="search-input" data-cq placeholder="Material, product, service, code or keyword" value="${esc(q0)}">
        <select data-ck aria-label="Goods or services"><option value="">Goods and services</option><option value="hsn">Goods (HSN)</option><option value="sac">Services (SAC)</option></select></div>
        <div class="code-results mt-1" data-cr><p class="muted small">Searching…</p></div>
        <div class="notice small mt-1" data-more><p>Not the right code? Check the official list on the
          <a href="${esc(S.portal)}" target="_blank" rel="noopener">GST portal (Search HSN/SAC)</a> or the <a href="${esc(S.rates_page)}" target="_blank" rel="noopener">CBIC GST rates</a>,
          then ${S.can_tax ? 'add it to CRDC’s list with the source and date you checked, and approve it.' : 'ask an administrator to add and approve it.'}</p>
          <p class="mt-05"><button type="button" class="btn small ghost" data-suggest>Ask Claude for possible codes</button> <span class="small muted">Unverified suggestions only. They are never added to a bill.</span></p>
          <div data-sg></div></div>`,
      actions: [{ label: 'Close', value: null, ghost: true }],
    }).then(() => finish(null));
    const dlg = [...document.querySelectorAll('dialog.modal')].at(-1);
    let codes = [];
    const draw = async () => {
      const q = $('[data-cq]', dlg).value.trim();
      ({ codes } = await api('codes', { q, kind: $('[data-ck]', dlg).value }));
      const exact = t0 ? codes.filter((c) => c.treatment === t0) : codes;
      const list = exact.length ? exact : codes;
      $('[data-cr]', dlg).innerHTML = list.length ? list.map((c) => codeCard(c, codes.indexOf(c), S.can_tax)).join('')
        : `<p class="small"><strong>No reliable match in CRDC’s approved list${q ? ` for “${esc(q)}”` : ''}.</strong> Nothing is guessed: use the GST portal link below to find the right code.</p>`;
    };
    const close = () => { dlg.close(); dlg.remove(); };
    let t;
    dlg.addEventListener('input', (e) => { if (e.target.matches('[data-cq]')) { clearTimeout(t); t = setTimeout(() => draw().catch(showError), 250); } });
    dlg.addEventListener('change', (e) => { if (e.target.matches('[data-ck]')) draw().catch(showError); });
    dlg.addEventListener('click', async (e) => {
      try {
        const p = e.target.closest('[data-pick]'); if (p) { finish(codes[+p.dataset.pick]); close(); return; }
        const r = e.target.closest('[data-review]');
        if (r) { const saved = await codeForm(codes[+r.dataset.review]); if (saved?.approved) { finish(saved); close(); } else await draw(); return; }
        const fill = e.target.closest('[data-fill]');
        if (fill) { const sg = dlg._sg[+fill.dataset.fill]; const saved = await codeForm({ code: sg.code, description: sg.description, rate: sg.rate, treatment: sg.treatment, source: '', note: '' }, true); if (saved?.approved) { finish(saved); close(); } else await draw(); return; }
        if (e.target.closest('[data-suggest]')) {
          const q = $('[data-cq]', dlg).value.trim();
          const box = $('[data-sg]', dlg); box.innerHTML = '<p class="small muted">Asking Claude…</p>';
          const res = await api('suggest', { q });
          dlg._sg = res.suggestions;
          box.innerHTML = `<div class="notice warn small mt-05"><p><strong>Unverified suggestions from Claude.</strong> They may be wrong or out of date. Check each one on the GST portal before use.${res.caution ? ` ${esc(res.caution)}` : ''}</p></div>
            ${res.suggestions.length ? res.suggestions.map((s, n) => `<div class="code-o unapproved"><span class="code-top"><strong>${esc(s.code)}</strong><span class="badge warn">Unverified</span><span class="badge">${esc(treatmentLabel(s.treatment))}</span>${s.rate != null ? `<span class="badge">${s.rate}%?</span>` : ''}${s.in_list ? '<span class="badge success">In CRDC’s list</span>' : ''}</span>
              <span class="code-desc">${esc(s.description)}</span><small>${esc(s.why)}</small><small class="muted">Source: ${esc(res.source)}</small>
              ${S.can_tax ? `<span class="flex mt-05"><button type="button" class="btn small ghost" data-fill="${n}">Check and add to CRDC’s list…</button></span>` : ''}</div>`).join('') : '<p class="small">Claude had no suggestion. Use the GST portal.</p>'}`;
        }
      } catch (err) { showError(err, $('[data-sg]', dlg)); }
    });
    draw().catch(showError);
  });
}

/**
 * Add or edit a code (someone who approves tax details). With approve ticked, it is saved and approved in one step:
 * the person confirms they checked it against the source named, on the date given.
 */
export function codeForm(c = {}, fromSuggestion = false) {
  const today = new Date().toISOString().slice(0, 10);
  return new Promise((resolve) => {
    let saved = null;
    const d = panel({
      title: c.id ? `Code ${c.code}` : 'Add an HSN / SAC code to CRDC’s list',
      body: `${fromSuggestion ? '<p class="notice warn small">Filled in from an unverified suggestion. Check every field on the GST portal before approving.</p>' : ''}
        <div class="form-grid">
        <div class="field"><label for="k1">Code *</label><input id="k1" name="code" value="${esc(c.code || '')}" inputmode="numeric" maxlength="8" required><span class="hint">4–8 digits. Codes starting with 99 are services (SAC).</span></div>
        <div class="field"><label for="k0">GST treatment *</label>${treatmentSelect(c.treatment || 'taxable', { id: 'k0', name: 'treatment', blank: 'Choose…' })}</div>
        <div class="field"><label for="k2">GST rate</label><select id="k2" name="rate"><option value="">Choose on each bill</option>${(S.rates || []).filter((r) => r > 0).map((r) => `<option value="${r}" ${c.rate != null && Number(c.rate) === r ? 'selected' : ''}>${r}%</option>`).join('')}</select><span class="hint">Only for “GST applicable”.</span></div>
        <div class="field full"><label for="k3">Description *</label><textarea id="k3" name="description" rows="2" maxlength="500" required>${esc(c.description || '')}</textarea></div>
        <div class="field full"><label for="k4">Note</label><input id="k4" name="note" value="${esc(c.note || '')}" maxlength="300"></div>
        <div class="field"><label for="k5">Source *</label><input id="k5" name="source" value="${esc(fromSuggestion ? '' : c.source || '')}" maxlength="200" placeholder="e.g. GST portal Search HSN/SAC; CBIC notification no."></div>
        <div class="field"><label for="k6">Checked on *</label><input id="k6" type="date" name="verified_on" value="${esc(c.verified_on || (fromSuggestion ? today : ''))}" max="${today}"></div>
        <label class="check full"><input type="checkbox" name="active" ${c.active === false ? '' : 'checked'}> Offer this code on bills</label>
        <label class="check full"><input type="checkbox" name="approve" ${c.approved ? 'checked' : ''}> I checked this code, treatment and rate against the source above, and approve it for CRDC’s bills</label></div>
        <p class="small muted">Changing a code removes its approval until it is approved again. Bills already issued keep the details they were issued with.</p>`,
      onSave: async (dd) => {
        const v = (n) => dd.querySelector(`[name="${n}"]`).value.trim();
        const r = await api('code_save', { id: c.id, code: v('code'), treatment: v('treatment'), rate: v('rate'), description: v('description'), note: v('note'), source: v('source'),
          verified_on: v('verified_on'), active: dd.querySelector('[name=active]').checked, approve: dd.querySelector('[name=approve]').checked });
        saved = r.code;
        toast(r.code.approved ? 'Code saved and approved.' : 'Code saved. It needs approval before use.', 'success');
      },
    });
    d.addEventListener('close', () => resolve(saved));
  });
}
