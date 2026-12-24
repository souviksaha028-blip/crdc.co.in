// FILE #745 · Fill business or customer details from a GST certificate or PAN (read in the browser, checked by a person) · see docs/FILE-MAP.md
/* ==========================================================================
   CRDC — "Fill from a document"
   - The person chooses a PDF, photo or scan of a GST registration certificate
     (or a PAN card). Its text is read in the browser (js/ocr.js, self-hosted
     PDF.js and Tesseract); the file is not uploaded for this.
   - What was found is shown in editable boxes, each with a tick to use it.
     Nothing is filled in until the person ticks "I checked these details".
   - Used for CRDC's own details (Settings > GST & PAN) and for a bill's
     customer (GST & Invoice), which can then be saved for the next bill.
   ========================================================================== */
import { $, $$, esc, dialog, showError } from '../components.js';
import { STATES } from '../hsn.js';

const LABELS = { name: 'Legal name', trade_name: 'Trade name', gstin: 'GSTIN', pan: 'PAN', state: 'State', address: 'Address' };

/**
 * Resolves with the checked values {name, trade_name, gstin, pan, state, address} (only those ticked), or null.
 * want: which keys the caller can use.
 */
export function fillFromDocument({ title = 'Fill from a document', want = Object.keys(LABELS), intro = '' } = {}) {
  return new Promise((resolve) => {
    let found = {};
    import('../ocr.js').catch(() => {});   // start loading the reader early
    dialog({
      title,
      body: `<p class="small">${esc(intro || 'Choose a PDF, photo or scan of the GST registration certificate (or the PAN card). It is read on this device; nothing is uploaded for this.')}</p>
        <div class="field"><label for="pf-file">PDF, photo or scan (PDF, JPG, PNG or WebP)</label><input id="pf-file" type="file" accept="application/pdf,.pdf,image/jpeg,image/png,image/webp" data-pf-file>
          <span class="hint">The PDF downloaded from the GST portal is read best. A locked PDF asks for its password.</span></div>
        <div data-pf-out class="mt-1"></div><div data-pf-msg></div>`,
      actions: [{ label: 'Cancel', value: null, ghost: true }, {
        label: 'Use these details',
        validate: (d) => {
          const say = (m) => { $('[data-pf-msg]', d).innerHTML = `<p class="notice error small" role="alert">${esc(m)}</p>`; return false; };
          if (!$('[data-pf-row]', d)) return say('Choose the document first.');
          if (!$('[data-pf-checked]', d).checked) return say('Tick “I checked these details” after comparing them with the document.');
          if (!$$('[data-pf-row]', d).some((r) => $('[data-pf-use]', r).checked && $('[data-pf-v]', r).value.trim())) return say('Nothing is ticked to use.');
          return true;
        },
        collect: (d) => {
          const out = {};
          $$('[data-pf-row]', d).forEach((r) => { if ($('[data-pf-use]', r).checked) { const v = $('[data-pf-v]', r).value.trim(); if (v) out[r.dataset.pfRow] = r.dataset.pfRow === 'gstin' || r.dataset.pfRow === 'pan' ? v.toUpperCase() : v; } });
          return out;
        },
      }],
    }).then(resolve);
    const d = [...document.querySelectorAll('dialog.modal')].at(-1);
    $('[data-pf-file]', d).addEventListener('change', async (e) => {
      const file = e.target.files?.[0]; const box = $('[data-pf-out]', d);
      if (!file) { box.innerHTML = ''; return; }
      box.innerHTML = '<p class="small"><span>Reading the document on this device…</span> <progress max="1" value="0" data-pf-p></progress></p>';
      try {
        const { readText, readBoth, extractParty } = await import('../ocr.js');
        const got = await readText(file, (p) => { const pr = $('[data-pf-p]', d); if (pr) pr.value = p; });
        const { text, confidence, more } = got; if (e.target.files?.[0] !== file) return;   // another file was chosen meanwhile
        const r = readBoth((t) => extractParty(t, STATES), got);
        found = r.fields;
        const keys = want.filter((k) => k in LABELS);
        const stateSel = (v) => `<select data-pf-v><option value="">—</option>${STATES.map(([c, n]) => `<option value="${esc(n)}" ${n === v ? 'selected' : ''}>${esc(n)} (${c})</option>`).join('')}</select>`;
        box.innerHTML = `${Object.keys(found).length ? `<p class="small">Found ${Object.keys(found).length} detail(s)${confidence ? ` (reading quality ${confidence}%)` : ''}. Check each one against the document and correct it if needed.${more ? ` Only the first ${more} pages were read.` : ''}</p>`
          : '<p class="notice warn small">Nothing could be read reliably. Type the details yourself, or try the original PDF or a sharper, straight photo.</p>'}
          ${r.notes.map((n) => `<p class="notice small">${esc(n)}</p>`).join('')}
          <div class="form-grid">${keys.map((k) => `<div class="field${k === 'address' ? ' full' : ''}" data-pf-row="${k}">
            <label class="check small"><input type="checkbox" data-pf-use ${found[k] ? 'checked' : ''}> ${esc(LABELS[k])}</label>
            ${k === 'state' ? stateSel(found[k] || '') : k === 'address' ? `<textarea data-pf-v rows="2" maxlength="1000" class="${found[k] ? 'ocr-found' : ''}">${esc(found[k] || '')}</textarea>`
              : `<input data-pf-v value="${esc(found[k] || '')}" maxlength="${k === 'gstin' ? 15 : k === 'pan' ? 10 : 200}" class="${found[k] ? 'ocr-found' : ''}" ${k === 'gstin' || k === 'pan' ? 'style="text-transform:uppercase"' : ''}>`}</div>`).join('')}</div>
          <label class="check mt-1"><input type="checkbox" data-pf-checked> I checked these details against the document</label>
          <details class="mt-1"><summary class="small">Text read from the document</summary><pre class="ocr-text">${esc(text.slice(0, 4000))}</pre></details>`;
        d.addEventListener('input', (ev) => { const row = ev.target.closest('[data-pf-row]'); if (row && ev.target.matches('[data-pf-v]')) $('[data-pf-use]', row).checked = !!ev.target.value.trim(); });
      } catch (err) { showError(err, box); }
    });
  });
}
