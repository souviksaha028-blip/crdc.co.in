// FILE #702 · Admin form/editor toolkit · see docs/FILE-MAP.md
/* ==========================================================================
   CRDC Admin — UI toolkit
   Schema-driven record forms (with nested repeaters), a rich-text editor,
   media pickers that upload to Supabase Storage, and simple tables.
   ========================================================================== */
import { $, $$, esc, url, safeHTML, toast, showError, icon } from '../components.js';
import { signedUrl } from '../database.js';
import { hsnInput, wireHsnPicker } from '../hsn.js';
import { toolbarHTML, writeCommand } from '../editor/writing.js';
import { pickAndUpload, editExisting, canMedia } from '../editor/media.js';

let n = 0;
const get = (o, path) => path.split('.').reduce((v, k) => (v == null ? v : v[k]), o);
function set(o, path, val) {
  const ks = path.split('.'); let cur = o;
  ks.slice(0, -1).forEach((k) => { cur[k] = cur[k] && typeof cur[k] === 'object' ? cur[k] : {}; cur = cur[k]; });
  cur[ks.at(-1)] = val;
}
export const slugify = (s) => String(s || '').toLowerCase().normalize('NFKD').replace(/[̀-ͯ]/g, '').replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '').slice(0, 100);
const toLocalInput = (iso) => { if (!iso) return ''; const d = new Date(iso); return new Date(d.getTime() - d.getTimezoneOffset() * 6e4).toISOString().slice(0, 16); };

/* ------------------------------------------------------- rich text -- */
// The writing tools are shared with the CRDC Creative Editor (js/editor/writing.js).
function richText(id, value) {
  return `<div class="rt" data-rt><div class="rt-bar" role="toolbar">${toolbarHTML()}</div>
    <div class="rt-area prose" contenteditable="true" id="${id}">${safeHTML(value || '')}</div><textarea class="rt-src" hidden></textarea></div>`;
}
/** Which part of the site an upload is for (shown in the Media Library). */
export const sectionOf = (el) => el?.closest?.('[data-media-section]')?.dataset.mediaSection || (document.body.dataset.page || '').replace(/^admin-/, '') || 'admin';
async function rtCommand(rt, cmd, value) {
  const area = $('.rt-area', rt); const src = $('.rt-src', rt);
  if (cmd === 'html') {
    if (src.hidden) { src.value = area.innerHTML; src.hidden = false; area.hidden = true; } else { area.innerHTML = safeHTML(src.value); src.hidden = true; area.hidden = false; }
    return;
  }
  if (cmd === 'expand') {
    const { openWriting } = await import('../editor/writing.js');
    const res = await openWriting({ html: rtValue(rt), label: 'Writing workspace', upload: (accept) => pickAndUpload(accept, { multiple: accept.startsWith('image'), section: sectionOf(rt) }), key: `${location.pathname}|${rt.closest('[data-field]')?.dataset.field || ''}` });
    if (res) { area.innerHTML = safeHTML(res.html); src.hidden = true; area.hidden = false; }
    return;
  }
  try { await writeCommand(area, cmd, { value, upload: (accept) => pickAndUpload(accept, { multiple: accept.startsWith('image'), section: sectionOf(rt) }) }); }
  catch (e) { showError(e); }
}
const rtValue = (rt) => { const src = $('.rt-src', rt); const area = $('.rt-area', rt); return safeHTML(src.hidden ? area.innerHTML : src.value).trim(); };

export function pickFile(accept, multiple = false) {
  return new Promise((resolve) => {
    const i = document.createElement('input'); i.type = 'file'; i.accept = accept || ''; i.multiple = multiple;
    i.onchange = () => resolve(multiple ? [...i.files] : i.files[0]); i.click();
  });
}

/* ---------------------------------------------------------- fields -- */
/**
 * spec: { key, label, type, options, hint, full, required, fields (repeater), placeholder, step }
 * types: text, textarea, number, money, percent, date, datetime, time, select, checkbox, tags, lines,
 *        image, file, images, richtext, color, json, repeater, slug, readonly, hsn (HSN / SAC code with search)
 */
export function fieldHTML(f, values) {
  const id = `af${++n}`; const v = get(values, f.key);
  const req = f.required ? 'required' : '';
  const lab = `<label for="${id}">${esc(f.label)}${f.required ? ' *' : ''}</label>`;
  const hint = f.hint ? `<span class="hint">${esc(f.hint)}</span>` : '';
  const wrap = (inner, cls = '') => `<div class="field ${f.full ? 'full' : ''} ${cls}" data-field="${esc(f.key)}" data-type="${f.type || 'text'}">${inner}${hint}</div>`;
  const opts = (f.options || []).map((o) => (Array.isArray(o) ? o : [o, o]));
  switch (f.type) {
    case 'textarea': return wrap(`${lab}<textarea id="${id}" rows="${f.rows || 4}" ${req}>${esc(v ?? '')}</textarea>`);
    case 'richtext': return wrap(`${lab}${richText(id, v)}`, 'full');
    case 'number': case 'percent': return wrap(`${lab}<input id="${id}" type="number" step="${f.step || 'any'}" value="${esc(v ?? '')}" ${req}>`);
    case 'money': return wrap(`${lab}<div class="money-in"><span>₹</span><input id="${id}" type="number" step="0.01" min="0" value="${v == null ? '' : (v / 100)}" ${req}></div>`);
    case 'date': return wrap(`${lab}<input id="${id}" type="date" value="${esc(v ? String(v).slice(0, 10) : '')}" ${req}>`);
    case 'datetime': return wrap(`${lab}<input id="${id}" type="datetime-local" value="${esc(toLocalInput(v))}" ${req}>`);
    case 'time': return wrap(`${lab}<input id="${id}" type="time" value="${esc(v ? String(v).slice(0, 5) : '')}" ${req}>`);
    case 'select': return wrap(`${lab}<select id="${id}" ${req}>${f.required ? '' : '<option value="">—</option>'}${opts.map(([o, l]) => `<option value="${esc(o)}" ${String(v ?? '') === String(o) ? 'selected' : ''}>${esc(l)}</option>`).join('')}</select>`);
    case 'multi': return wrap(`<span class="label">${esc(f.label)}</span><div class="checks">${opts.map(([o, l]) => `<label class="check"><input type="checkbox" value="${esc(o)}" ${(v || []).includes(o) ? 'checked' : ''}> ${esc(l)}</label>`).join('')}</div>`, 'full');
    case 'checkbox': return wrap(`<label class="check"><input id="${id}" type="checkbox" ${v ? 'checked' : ''}> ${esc(f.label)}</label>`);
    case 'tags': return wrap(`${lab}<input id="${id}" value="${esc((v || []).join(', '))}" placeholder="comma, separated">`);
    case 'lines': return wrap(`${lab}<textarea id="${id}" rows="${f.rows || 4}" placeholder="One per line">${esc((v || []).join('\n'))}</textarea>`, 'full');
    case 'color': return wrap(`${lab}<div class="color-pair"><input id="${id}" type="color" value="${esc(v || '#26367a')}"><output>${esc(v || '')}</output></div>`);
    case 'json': return wrap(`${lab}<textarea id="${id}" rows="${f.rows || 8}" class="mono">${esc(JSON.stringify(v ?? f.empty ?? {}, null, 2))}</textarea>`, 'full');
    case 'image': case 'file': return wrap(`${lab}<div class="media-in"><input id="${id}" value="${esc(v || '')}" placeholder="${f.type === 'image' ? 'assets/images/… or uploaded URL' : 'Document URL'}">
      <button type="button" class="btn small ghost" data-upload="${f.type === 'image' ? 'image/*' : ''}">Upload</button>${f.type === 'image' ? `<button type="button" class="btn small ghost" data-edit-media ${v ? '' : 'hidden'}>Edit</button><img class="media-prev" src="${esc(v ? url(v) : '')}" alt="" ${v ? '' : 'hidden'}>` : ''}</div>`, f.full ? 'full' : '');
    case 'video': return wrap(`${lab}<div class="media-in"><input id="${id}" value="${esc(v || '')}" placeholder="Uploaded video URL"><button type="button" class="btn small ghost" data-upload="video/*">Upload</button></div>`, f.full ? 'full' : '');
    case 'images': return wrap(`<span class="label">${esc(f.label)}</span>${f.gallery ? '<p class="hint mb-05">Drag to reorder. Every photograph opens in the CRDC Creative Editor; the original upload is always kept.</p>' : ''}<div class="img-list ${f.gallery ? 'gallery-list' : ''}" data-images ${f.gallery ? `data-gallery="${f.gallery === 'feature' ? 'feature' : 'views'}"` : ''}>${(v || []).map((it) => imgItem(typeof it === 'string' ? { src: it } : it, f.captions !== false, f.gallery)).join('')}</div>
      <button type="button" class="btn small ghost mt-1" data-add-images="${f.captions !== false ? 1 : 0}">Add ${f.gallery ? 'photographs' : 'images'}</button>`, 'full');
    case 'repeater': return wrap(`<span class="label">${esc(f.label)}</span><div class="rep" data-rep>${(v || []).map((it) => repItem(f, it)).join('')}</div>
      <button type="button" class="btn small ghost" data-rep-add>Add ${esc(f.item || 'item')}</button><template>${repItem(f, {})}</template>`, 'full');
    case 'hsn': wireHsnPicker(); return wrap(`${lab}${hsnInput(v, { id, kind: f.kind || '' })}`);
    case 'tax': return `<div class="field full" data-field="${esc(f.key)}" data-type="tax" data-code-key="${esc(f.codeKey)}" id="${id}">${taxSlot(id, values, f)}</div>`;
    case 'readonly': return wrap(`<span class="label">${esc(f.label)}</span><div class="ro">${roValue(f, v)}</div>`);
    default: return wrap(`${lab}<input id="${id}" type="${f.type === 'slug' ? 'text' : f.type || 'text'}" value="${esc(v ?? '')}" ${req} ${f.placeholder ? `placeholder="${esc(f.placeholder)}"` : ''} ${f.list ? `list="${esc(f.list)}"` : ''} ${f.type === 'slug' ? 'pattern="[a-z0-9][a-z0-9-]*"' : ''}>`);
  }
}
/**
 * GST block of a priced item (type 'tax'): treatment, approved HSN/SAC code (column f.codeKey) and rate.
 * Only someone who approves tax details can change it (the server checks again); others see it read-only.
 * The tax settings load once; the block fills in when they arrive.
 */
function taxSlot(id, values, f) {
  const v = { tax_treatment: get(values, 'tax_treatment'), code: get(values, f.codeKey), gst_rate: get(values, 'gst_rate') };
  import('../taxpick.js').then(async (T) => {
    const S = await T.taxSettings();
    requestAnimationFrame(() => { const host = document.getElementById(id); if (!host) return; host.innerHTML = taxBlock(T, S, v, id, f); if (S.can_tax) T.wireTax(host); });
  }).catch(showError);
  return '<p class="small muted">Loading GST details…</p>';
}
function taxBlock(T, S, v, id, f) {
  const head = `<h3 class="form-heading">GST on this item</h3>`;
  if (!S.can_tax) {
    const r = v.tax_treatment ? `${T.treatmentLabel(v.tax_treatment)}${v.code ? ` · ${v.code}` : ''}${v.gst_rate != null && v.gst_rate !== '' ? ` · ${v.gst_rate}%` : ''}` : 'Not classified yet';
    return `${head}<div class="ro" data-tax-ro>${esc(r)}</div><span class="hint">Set by someone who approves tax details.${f.hint ? ' ' + esc(f.hint) : ''}</span>`;
  }
  return `${head}${T.taxFieldsHTML(v, id)}${f.hint ? `<span class="hint">${esc(f.hint)}</span>` : ''}`;
}

/** A value shown read-only (fields this person may not change). */
function roValue(f, v) {
  if (v == null || v === '') return '—';
  if (typeof v === 'boolean') return v ? 'Yes' : 'No';
  if (f.gallery && Array.isArray(v)) return `<div class="img-list gallery-list">${v.map((it) => `<div class="img-item"><img src="${esc(url(it.src || it))}" alt=""><div class="small">${esc([it.caption, it.public === false ? 'private' : '', it.cover ? 'cover' : '', it.featured ? 'featured' : ''].filter(Boolean).join(' · '))}</div></div>`).join('')}</div>`;
  if (f.money && typeof v === 'number') return esc('₹' + (v / 100).toLocaleString('en-IN'));
  if (Array.isArray(f.options)) { const o = f.options.find((x) => String(Array.isArray(x) ? x[0] : x) === String(v)); if (o) return esc(Array.isArray(o) ? o[1] : o); }
  if (typeof v === 'object') return esc(JSON.stringify(v));
  return esc(v);
}
/** Kinds of supporting photograph (artworks). */
export const PHOTO_VIEWS = [['', 'View…'], ['front', 'Front view'], ['back', 'Back view'], ['side', 'Side view'], ['close-up', 'Close-up'], ['surface', 'Surface detail'],
  ['material', 'Material detail'], ['installation', 'Installation'], ['interior', 'In an interior'], ['process', 'Making process'], ['detail', 'Detail']];
const galleryBits = (it, mode) => (mode === 'feature' ? `<div class="img-meta"><label class="check small"><input type="checkbox" class="img-public" ${it.public === false ? '' : 'checked'}> Public</label>
  <label class="check small"><input type="checkbox" class="img-featured" ${it.featured ? 'checked' : ''}> Feature on homepage</label></div>` : `<div class="img-meta"><select class="img-view" aria-label="Kind of photograph">${PHOTO_VIEWS.map(([k, l]) => `<option value="${k}" ${String(it.view || '') === k ? 'selected' : ''}>${esc(l)}</option>`).join('')}</select>
  <label class="check small"><input type="checkbox" class="img-public" ${it.public === false ? '' : 'checked'}> Public</label>
  <label class="check small"><input type="radio" class="img-cover" name="cover-${n}" ${it.cover ? 'checked' : ''}> Cover</label></div>`);
const imgItem = (it, captions, gallery = false) => `<div class="img-item ${gallery ? 'is-gallery' : ''}" draggable="true"><img src="${esc(url(it.src))}" alt=""><input type="hidden" value="${esc(it.src)}"><button type="button" class="img-edit" data-edit-media title="Open in the Creative Editor">Edit</button>
  ${captions ? `<input class="cap" value="${esc(it.caption || '')}" placeholder="Caption">` : ''}${gallery ? galleryBits(it, gallery) : ''}<button type="button" class="icon-btn" data-rm-img aria-label="Remove">${icon.close}</button></div>`;
const repItem = (f, it) => `<div class="rep-item" data-scope><div class="form-grid">${f.fields.map((sf) => fieldHTML(sf, it)).join('')}</div>
  <div class="rep-tools"><button type="button" class="link small" data-rep-up>↑</button><button type="button" class="link small" data-rep-down>↓</button><button type="button" class="link small" data-rep-rm>Remove</button></div></div>`;

export const formHTML = (fields, values = {}) => `<div class="form-grid" data-scope>${fields.map((f) => (f.section ? `<h3 class="form-heading full">${esc(f.section)}</h3>` : fieldHTML(f, values))).join('')}</div>`;

/** Read values back. Only fields belonging to this scope (not nested repeaters). */
export function readForm(scope, fields, base = {}) {
  const out = structuredClone(base);
  for (const f of fields) {
    if (f.section || f.type === 'readonly') continue;
    const el = $$(`[data-field="${CSS.escape(f.key)}"]`, scope).find((x) => x.closest('[data-scope]') === scope);
    if (!el) continue;
    if (f.type === 'tax') {
      // Read only when the block is editable (someone who approves tax details) and has loaded.
      const row = $('[data-tax]', el); if (!row) continue;
      const t = row.querySelector('.tx-treat').value || null; const code = row.querySelector('.tx-code').value.trim() || null; const rate = row.querySelector('.tx-rate').value;
      set(out, 'tax_treatment', t); set(out, f.codeKey, code); set(out, 'gst_rate', rate === '' ? null : Number(rate));
      continue;
    }
    const input = $('input, textarea, select', el);
    let v;
    switch (f.type) {
      case 'number': case 'percent': v = input.value === '' ? null : Number(input.value); break;
      case 'money': v = input.value === '' ? null : Math.round(Number(input.value) * 100); break;
      case 'checkbox': v = input.checked; break;
      case 'multi': v = $$('input:checked', el).map((c) => c.value); break;
      case 'tags': v = input.value.split(',').map((s) => s.trim()).filter(Boolean); break;
      case 'lines': v = input.value.split('\n').map((s) => s.trim()).filter(Boolean); break;
      case 'datetime': v = input.value ? new Date(input.value).toISOString() : null; break;
      case 'date': case 'time': case 'select': v = input.value || null; break;
      case 'richtext': v = rtValue($('[data-rt]', el)); break;
      case 'json': try { v = JSON.parse(input.value || 'null'); } catch { throw new Error(`${f.label}: invalid JSON`); } break;
      case 'images': v = $$('.img-item', el).map((it) => {
        const src = $('input[type=hidden]', it).value; const cap = $('.cap', it);
        if (f.gallery === 'feature') return { src, caption: cap ? cap.value.trim() : '', public: $('.img-public', it).checked, featured: $('.img-featured', it).checked && $('.img-public', it).checked };
        if (f.gallery) return { src, caption: cap ? cap.value.trim() : '', view: $('.img-view', it).value, public: $('.img-public', it).checked, cover: $('.img-cover', it).checked };
        return cap ? { src, caption: cap.value } : src;
      }); break;
      case 'repeater': v = $$('.rep-item', $('[data-rep]', el)).map((it) => readForm(it, f.fields)); break;
      default: v = input.value.trim(); if (f.type === 'slug') v = slugify(v); if (v === '' && f.nullable !== false) v = f.emptyString ? '' : (f.required ? '' : null);
    }
    set(out, f.key, v);
  }
  return out;
}

/** Wire uploads, repeaters, image lists, rich text and slug auto-fill inside a container. */
export function wireForm(box) {
  box.addEventListener('click', async (e) => {
    const t = e.target;
    const cmd = t.closest('[data-cmd]'); if (cmd) { e.preventDefault(); return rtCommand(cmd.closest('[data-rt]'), cmd.dataset.cmd); }
    const up = t.closest('[data-upload]');
    if (up) {
      const accept = up.dataset.upload;
      try {
        up.disabled = true;
        // Images open the Creative Editor first; documents are uploaded as they are.
        const res = await pickAndUpload(accept || '', { section: sectionOf(up) });   // upload new, or choose from the Media Library
        const r = res[0];
        if (r) {
          const inp = up.parentElement.querySelector('input'); inp.value = r.url;
          const p = up.parentElement.querySelector('.media-prev'); if (p) { p.src = r.url; p.hidden = false; }
          const ed = up.parentElement.querySelector('[data-edit-media]'); if (ed) ed.hidden = false;
          inp.dispatchEvent(new Event('input', { bubbles: true }));
        }
      } catch (err) { showError(err); }
      up.disabled = false; return;
    }
    const edit = t.closest('[data-edit-media]');
    if (edit) {
      e.preventDefault();
      const holder = edit.closest('.img-item') || edit.parentElement;
      const inp = holder.querySelector('input[type=hidden]') || holder.querySelector('input');
      if (!inp?.value) return;
      try {
        if (!canMedia('image')) throw new Error('You do not have permission to use the image editor.');
        const r = await editExisting(url(inp.value), { section: sectionOf(edit) });
        if (r) { inp.value = r.url; const im = holder.querySelector('img'); if (im) { im.src = r.url; im.hidden = false; } inp.dispatchEvent(new Event('input', { bubbles: true })); }
      } catch (err) { showError(err); }
      return;
    }
    const addImg = t.closest('[data-add-images]');
    if (addImg) {
      try {
        const res = await pickAndUpload('image/*', { multiple: true, section: sectionOf(addImg) });
        const list = $('[data-images]', addImg.parentElement); const gal = list.dataset.gallery === 'feature' ? 'feature' : list.hasAttribute('data-gallery');
        list.insertAdjacentHTML('beforeend', res.map((r) => imgItem({ src: r.url, caption: r.caption, public: true }, addImg.dataset.addImages === '1', gal)).join(''));
        if (gal === true) { const radios = $$('.img-cover', list); radios.forEach((x) => { x.name = radios[0].name; }); if (!radios.some((x) => x.checked) && radios[0]) radios[0].checked = true; }
      } catch (err) { showError(err); }
      return;
    }
    if (t.closest('[data-rm-img]')) return t.closest('.img-item').remove();
    const add = t.closest('[data-rep-add]');
    if (add) { const fld = add.closest('[data-field]'); const tpl = $(':scope > template', fld); $(':scope > [data-rep]', fld).insertAdjacentHTML('beforeend', tpl.innerHTML.replace(/id="af\d+"/g, () => `id="af${++n}"`).replace(/for="af\d+"/g, () => `for="af${n}"`)); return; }
    const item = t.closest('.rep-item');
    if (item && t.closest('[data-rep-rm]')) return item.remove();
    if (item && t.closest('[data-rep-up]') && item.previousElementSibling) return item.previousElementSibling.before(item);
    if (item && t.closest('[data-rep-down]') && item.nextElementSibling) return item.nextElementSibling.after(item);
  });
  box.addEventListener('change', (e) => {
    const sel = e.target.closest('[data-cmd-select]');
    if (sel) { rtCommand(sel.closest('[data-rt]'), sel.dataset.cmdSelect, sel.value); sel.selectedIndex = 0; }
  });
  box.addEventListener('input', (e) => {
    if (e.target.type === 'color') { const o = e.target.parentElement.querySelector('output'); if (o) o.textContent = e.target.value; }
    if (e.target.closest('[data-field="title"], [data-field="name"]')) {
      const slug = $('[data-field="slug"] input', box);
      if (slug && !slug.dataset.touched) slug.value = slugify(e.target.value);
    }
    if (e.target.closest('[data-field="slug"]')) e.target.dataset.touched = '1';
  });
  // Reorder images by drag and drop
  let drag;
  box.addEventListener('dragstart', (e) => { drag = e.target.closest('.img-item'); });
  box.addEventListener('dragover', (e) => { const over = e.target.closest('.img-item'); if (drag && over && over !== drag && over.parentElement === drag.parentElement) { e.preventDefault(); over.before(drag); } });
  $$('[data-field="slug"] input', box).forEach((i) => { if (i.value) i.dataset.touched = '1'; });
}

/* ---------------------------------------------------------- tables -- */
export function table(cols, rows, { empty = 'Nothing here yet.', rowAttr } = {}) {
  if (!rows.length) return `<p class="empty">${esc(empty)}</p>`;
  return `<div class="table-wrap"><table class="data admin-table"><thead><tr>${cols.map((c) => `<th class="${c.cls || ''}">${esc(c.label)}</th>`).join('')}</tr></thead>
    <tbody>${rows.map((r) => `<tr ${rowAttr ? rowAttr(r) : ''}>${cols.map((c) => `<td class="${c.cls || ''}">${c.html ? c.html(r) : esc(get(r, c.key) ?? '')}</td>`).join('')}</tr>`).join('')}</tbody></table></div>`;
}

/** Side panel editor. Returns a promise for the saved values (or null). */
export function panel({ title, body, onSave, saveLabel = 'Save', extra = '', onOpen }) {
  const d = document.createElement('dialog'); d.className = 'side-panel';
  d.innerHTML = `<form method="dialog" novalidate><header class="sp-head"><h2>${esc(title)}</h2><button type="button" class="icon-btn" data-close aria-label="Close">${icon.close}</button></header>
    <div class="sp-body">${body}</div><footer class="sp-foot"><div data-sp-status></div><div class="flex">${extra}<button type="button" class="btn ghost small" data-close>Cancel</button>${onSave ? `<button type="submit" class="btn small">${esc(saveLabel)}</button>` : ''}</div></footer></form>`;
  document.body.appendChild(d);
  wireForm(d);
  const close = () => { d.close(); d.remove(); };
  d.addEventListener('click', (e) => { if (e.target.closest('[data-close]')) close(); });
  d.addEventListener('cancel', () => d.remove());
  $('form', d).addEventListener('submit', async (e) => {
    e.preventDefault();
    const btn = $('button[type=submit]', d); btn.disabled = true; btn.textContent = 'Saving…';
    try { const ok = await onSave(d); if (ok !== false) close(); }
    catch (err) { showError(err, $('[data-sp-status]', d)); }
    btn.disabled = false; btn.textContent = saveLabel;
  });
  d.showModal(); onOpen?.(d);
  return d;
}

/** Open a private upload (customer file) with a short-lived signed link. */
export async function signedUrlSafe(path) {
  try { return await signedUrl(path, 300); } catch (e) { showError(e); return null; }
}
