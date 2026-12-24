// FILE #744 · GST & Invoice: documents kept with a bill (upload, read with OCR, review, masked numbers, replace) · see docs/FILE-MAP.md
/* ==========================================================================
   CRDC Admin — documents kept with a bill
   - Choose the document type, upload a PDF or picture, optionally type its
     ID / reference number.
   - PDF files and pictures are read in the browser (js/ocr.js, nothing is sent anywhere
     for this). What was found is shown in a form to check and correct;
     only what the person saves is kept, with their name and the time.
   - Sensitive numbers (PAN…) are masked; "Show" reveals one on purpose and
     is logged on the server. Documents of a type allowed on bills can be
     printed on the bill, masked when sensitive.
   ========================================================================== */
import { $, esc, fmtDate, toast, showError, confirmDialog } from '../components.js';
import { invoke } from '../database.js';
import { panel } from './ui.js';

const api = (action, body = {}) => invoke('billdocs', { action, ...body });
const FIELD_LABELS = { issuer: 'Issued by / name on document', number: 'Document number', date: 'Document date', gstin: 'GSTIN', pan: 'PAN', amount: 'Amount (₹)', address: 'Address', note: 'Note' };
const kb = (n) => (n > 1048576 ? `${(n / 1048576).toFixed(1)} MB` : `${Math.max(1, Math.round(n / 1024))} KB`);
let types = null;

const toBase64 = (file) => new Promise((res, rej) => { const r = new FileReader(); r.onload = () => res(String(r.result).split(',')[1]); r.onerror = rej; r.readAsDataURL(file); });

/** The documents block of a bill. el: where to draw it. onChange: called after a change (to refresh the bill preview). */
export async function documentsSection(el, billId, { onChange } = {}) {
  if (!types) types = (await api('types')).types;
  const draw = async () => {
    const { documents } = await api('list', { bill_id: billId });
    el.innerHTML = `<div class="flex between wrap-gap"><h3 class="form-heading">Documents kept with this bill</h3><button type="button" class="btn small ghost" data-doc-add>Add a document</button></div>
      ${documents.length ? `<ul class="doc-list">${documents.map((d) => `<li class="doc-item">
        <div><strong>${esc(d.type)}</strong>${d.has_reference ? ` · <span class="mono">${esc(d.reference ?? d.reference_masked ?? '')}</span>${d.sensitive ? ` <button type="button" class="link small" data-doc-reveal="${esc(d.id)}">Show</button>` : ''}` : ''}
          <div class="small muted">${d.file ? `${esc(d.file.name)} · ${kb(d.file.size)}` : 'No file'}${d.file_deleted_at ? ` · file deleted ${esc(fmtDate(d.file_deleted_at, { dateStyle: 'medium' }))} (retention)` : d.delete_after ? ` · file kept until ${esc(fmtDate(d.delete_after, { dateStyle: 'medium' }))}` : ''}</div>
          ${d.extracted ? `<div class="small">${Object.entries(d.extracted).map(([k, v]) => `<span class="nw">${esc(FIELD_LABELS[k] || k)}: ${esc(v)}</span>`).join(' · ')}<br><span class="muted">Checked by ${esc(d.reviewed_by || '—')} ${d.reviewed_at ? esc(fmtDate(d.reviewed_at, { dateStyle: 'medium', timeStyle: 'short' })) : ''}</span></div>` : ''}
          ${d.allow_on_bill && d.has_reference ? `<label class="check small"><input type="checkbox" data-doc-show="${esc(d.id)}" ${d.show_on_bill ? 'checked' : ''}> Print the ${d.sensitive ? 'masked ' : ''}number on the bill</label>` : ''}</div>
        <div class="flex">${d.file && !d.file_deleted_at ? `<button type="button" class="btn small ghost" data-doc-open="${esc(d.id)}">Open</button>` : ''}<button type="button" class="btn small ghost" data-doc-edit="${esc(d.id)}">Edit / replace</button><button type="button" class="btn small ghost danger" data-doc-del="${esc(d.id)}">Delete</button></div></li>`).join('')}</ul>`
        : '<p class="small muted">No documents yet. Keep the client’s purchase order, GST certificate or other papers here. Files are encrypted on the server.</p>'}`;
    el._docs = documents;
  };
  el.onclick = async (e) => {
    const t = e.target;
    try {
      if (t.closest('[data-doc-add]')) await docForm(billId, null, async () => { await draw(); onChange?.(); });
      const ed = t.closest('[data-doc-edit]'); if (ed) await docForm(billId, el._docs.find((x) => x.id === ed.dataset.docEdit), async () => { await draw(); onChange?.(); });
      const op = t.closest('[data-doc-open]');
      if (op) {
        const f = await api('file', { id: op.dataset.docOpen });
        const bytes = Uint8Array.from(atob(f.data), (c) => c.charCodeAt(0));
        const u = URL.createObjectURL(new Blob([bytes], { type: f.type }));
        window.open(u, '_blank', 'noopener'); setTimeout(() => URL.revokeObjectURL(u), 60000);
      }
      const rv = t.closest('[data-doc-reveal]');
      if (rv && await confirmDialog('Show the full number?', 'Showing a sensitive number is recorded in the activity log with your name.', 'Show')) {
        const { reference } = await api('reveal', { id: rv.dataset.docReveal });
        rv.previousElementSibling.textContent = reference; rv.remove();
      }
      const del = t.closest('[data-doc-del]');
      if (del && await confirmDialog('Delete this document?', 'The file and its details are removed. This is recorded in the activity log.', 'Delete')) {
        await api('delete', { id: del.dataset.docDel }); toast('Document deleted.', 'success'); await draw(); onChange?.();
      }
    } catch (err) { showError(err); }
  };
  el.onchange = async (e) => {
    const s = e.target.closest('[data-doc-show]'); if (!s) return;
    try { await api('update', { id: s.dataset.docShow, show_on_bill: s.checked }); toast(s.checked ? 'It will be printed on the bill.' : 'Removed from the bill.', 'success'); onChange?.(); } catch (err) { s.checked = !s.checked; showError(err); }
  };
  await draw();
}

/** Upload, read, review and save one document (or edit / replace an existing one). */
function docForm(billId, doc, done) {
  return new Promise((resolve) => {
    let file = null; let found = {};
    const typeOpts = types.filter((t) => t.active || t.id === doc?.type_id).map((t) => `<option value="${esc(t.id)}" ${doc?.type_id === t.id ? 'selected' : ''} data-ref="${esc(t.reference)}" data-sens="${t.sensitive ? 1 : 0}">${esc(t.name)}</option>`).join('');
    const ex = doc?.extracted || {};
    const d = panel({
      title: doc ? `Edit ${doc.type}` : 'Add a document',
      body: `<div class="form-grid">
        <div class="field"><label for="dt">Document type *</label><select id="dt" name="type_id">${doc ? '' : '<option value="">Choose…</option>'}${typeOpts}</select></div>
        <div class="field"><label for="dr">Document ID / reference</label><input id="dr" name="reference" maxlength="60" autocomplete="off" placeholder="${doc?.has_reference ? esc(doc.reference ?? doc.reference_masked ?? 'kept — type to replace') : 'Optional'}"><span class="hint" data-ref-hint>Optional.</span></div>
        <div class="field full"><label for="df">${doc ? 'Replace the file (optional)' : 'File *'}</label><input id="df" type="file" accept="application/pdf,image/jpeg,image/png,image/webp" data-docfile><span class="hint">PDF, JPG, PNG or WebP, up to 10 MB. Encrypted on the server.</span></div></div>
        <div data-ocr class="mt-1"></div>
        <h3 class="form-heading">Details on the document</h3>
        <p class="small muted">Check each value against the document. Leave a field empty if it is not needed: keep only what the bill needs.</p>
        <div class="form-grid" data-fields>${Object.entries(FIELD_LABELS).map(([k, l]) => `<div class="field${k === 'address' || k === 'note' ? ' full' : ''}"><label for="dx-${k}">${esc(l)}</label><input id="dx-${k}" name="x_${k}" value="${esc(ex[k] || '')}" ${k === 'date' ? 'type="date"' : ''}></div>`).join('')}</div>
        <label class="check mt-1"><input type="checkbox" name="checked" ${doc?.extracted ? 'checked' : ''}> I checked these details against the document</label>`,
      saveLabel: doc ? 'Save changes' : 'Save document',
      onSave: async (dd) => {
        const v = (n) => dd.querySelector(`[name="${n}"]`).value.trim();
        const extracted = Object.fromEntries(Object.keys(FIELD_LABELS).map((k) => [k, v(`x_${k}`)]).filter(([, x]) => x));
        const anyDetail = Object.keys(extracted).length > 0;
        if (anyDetail && !dd.querySelector('[name=checked]').checked) throw new Error('Tick “I checked these details” after comparing them with the document, or clear the details.');
        if (!v('type_id')) throw new Error('Choose the document type');
        const body = { type_id: v('type_id') };
        if (v('reference')) body.reference = v('reference');
        if (anyDetail || doc?.extracted) body.extracted = anyDetail ? extracted : null;
        if (file) body.file = { name: file.name, type: file.type, data: await toBase64(file) };
        if (doc) await api('update', { id: doc.id, ...body });
        else { if (!file) throw new Error('Choose the file'); await api('upload', { bill_id: billId, ...body }); }
        toast('Document saved.', 'success');
        await done?.();
      },
    });
    const hint = () => { const o = $('[name=type_id]', d).selectedOptions[0]; const r = o?.dataset.ref || 'optional';
      $('[data-ref-hint]', d).textContent = r === 'required' ? 'Required for this type.' : r === 'none' ? 'Not asked for this type.' : `Optional.${o?.dataset.sens === '1' ? ' Masked everywhere, except the last 4 characters.' : ''}`;
      $('[name=reference]', d).disabled = r === 'none'; };
    $('[name=type_id]', d).addEventListener('change', hint); hint();
    $('[data-docfile]', d).addEventListener('change', async (e) => {
      file = e.target.files[0] || null;
      const box = $('[data-ocr]', d); box.innerHTML = '';
      if (!file) return;
      const { canRead, readText, readBoth, extractFields } = await import('../ocr.js');
      if (!canRead(file)) { box.innerHTML = '<p class="small muted">Details are read automatically from PDF, JPG, PNG and WebP files. Type them below for this one.</p>'; return; }
      box.innerHTML = '<p class="small"><span data-ocr-msg>Reading the document in your browser…</span> <progress max="1" value="0" data-ocr-p></progress></p>';
      try {
        const chosen = file; const got = await readText(file, (p) => { const pr = $('[data-ocr-p]', d); if (pr) pr.value = p; });
        const { text, confidence, more } = got; if (file !== chosen) return; const r = readBoth(extractFields, got); found = r.fields;
        const n = Object.keys(found).length;
        for (const [k, val] of Object.entries(found)) { const inp = d.querySelector(`[name="x_${k}"]`); if (inp && !inp.value) { inp.value = val; inp.classList.add('ocr-found'); } }
        if (!$('[name=reference]', d).value) { const ref = found.pan || found.gstin || found.number; if (ref) { $('[name=reference]', d).value = ref; $('[name=reference]', d).classList.add('ocr-found'); } }
        d.querySelector('[name=checked]').checked = false;
        box.innerHTML = `<div class="notice small">${n ? `<p><strong>${n} detail${n > 1 ? 's' : ''} found</strong> (highlighted below${confidence ? `, recognition confidence ${confidence}%` : ''}${more ? `, from the first ${more} pages` : ''}). Check each one against the document and correct it before saving. Nothing is saved until you do.</p>` : '<p>No details could be read. Type them below if they are needed.</p>'}
          ${r.notes.map((x) => `<p class="warn-text">${esc(x)}</p>`).join('')}<details class="mt-05"><summary>Text read from the document</summary><pre class="ocr-text">${esc(text.slice(0, 4000))}</pre></details></div>`;
      } catch (err) { box.innerHTML = `<p class="small warn-text">The document could not be read automatically (${esc(err.message || 'error')}). Type the details below.</p>`; }
    });
    d.addEventListener('close', () => { import('../ocr.js').then((m) => m.stop()).catch(() => {}); resolve(); });
  });
}

/* --------------------------------------------------------- document types -- */
export async function docTypesTab(el, isAdmin) {
  const draw = async () => {
    ({ types } = await api('types'));
    el.innerHTML = `<div class="flex between wrap-gap"><p class="small muted">The kinds of document that can be kept with a bill. ${isAdmin ? '' : 'Only the administrator can change them.'}</p>${isAdmin ? '<button class="btn small" data-dt-add>Add a type</button>' : ''}</div>
      <div class="table-wrap mt-1"><table class="data"><thead><tr><th>Type</th><th>ID / number</th><th>Sensitive</th><th>On bills</th><th>Keep file</th><th>In use</th></tr></thead><tbody>
      ${types.map((t) => `<tr${isAdmin ? ` data-dt="${esc(t.id)}" class="row-link"` : ''}><td>${isAdmin ? `<button class="link strong" data-dt="${esc(t.id)}">${esc(t.name)}</button>` : esc(t.name)}</td><td>${esc(t.reference)}</td><td>${t.sensitive ? 'Masked' : '—'}</td><td>${t.allow_on_bill ? 'May be printed' : '—'}</td><td>${t.retention_days ? `${t.retention_days} days` : 'Kept'}</td><td>${t.active ? 'Yes' : 'No'}</td></tr>`).join('')}</tbody></table></div>`;
  };
  el.onclick = (e) => {
    if (!isAdmin) return;
    const a = e.target.closest('[data-dt-add]'); const o = e.target.closest('[data-dt]');
    if (!a && !o) return;
    const t = o ? types.find((x) => x.id === o.dataset.dt) : { reference: 'optional', active: true, sort: 50 };
    panel({
      title: t.id ? t.name : 'Add a document type',
      body: `<div class="form-grid"><div class="field"><label for="n1">Name *</label><input id="n1" name="name" value="${esc(t.name || '')}" maxlength="80" required></div>
        <div class="field"><label for="n2">Document ID / number</label><select id="n2" name="reference">${['optional', 'required', 'none'].map((r) => `<option ${t.reference === r ? 'selected' : ''}>${r}</option>`).join('')}</select><span class="hint">Make it required only where a verified process needs it.</span></div>
        <div class="field"><label for="n3">Delete the file after (days)</label><input id="n3" name="retention_days" type="number" min="1" max="3650" value="${esc(t.retention_days ?? '')}"><span class="hint">Empty: keep it. The record stays; only the file goes.</span></div>
        <div class="field"><label for="n4">Order</label><input id="n4" name="sort" type="number" value="${esc(t.sort ?? 50)}"></div>
        <label class="check full"><input type="checkbox" name="sensitive" ${t.sensitive ? 'checked' : ''}> Sensitive identity number: mask it everywhere (only the last 4 characters show)</label>
        <label class="check full"><input type="checkbox" name="allow_on_bill" ${t.allow_on_bill ? 'checked' : ''}> Its number may be printed on a bill when staff choose to (masked if sensitive)</label>
        <label class="check full"><input type="checkbox" name="active" ${t.active ? 'checked' : ''}> In use</label></div>`,
      onSave: async (d) => {
        const v = (n) => d.querySelector(`[name="${n}"]`);
        await api('type_save', { id: t.id, name: v('name').value, reference: v('reference').value, retention_days: v('retention_days').value, sort: v('sort').value,
          sensitive: v('sensitive').checked, allow_on_bill: v('allow_on_bill').checked, active: v('active').checked });
        toast('Saved.', 'success'); await draw();
      },
    });
  };
  await draw();
}
