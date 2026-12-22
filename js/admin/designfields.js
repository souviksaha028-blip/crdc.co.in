// FILE #753 · Design Studio: the form fields used by its section and element panels · see docs/FILE-MAP.md
/* data-k="path" is the value a field changes: "style.…", "content.…" (the chosen section), "edit.…" (the chosen
   element) or "item.…" (an added item). js/admin/design.js reads them. */
import { esc, url } from '../components.js';
import { ctx } from './shell.js';
import { isColor } from '../design.js';

export const canMediaHere = () => ctx.isAdmin() || ctx.can('design.media');

export const field = (label, inner, hint = '') => `<label class="ds-field"><span>${esc(label)}</span>${inner}${hint ? `<small class="muted">${esc(hint)}</small>` : ''}</label>`;
export const input = (k, v, attrs = '') => `<input data-k="${k}" value="${esc(v ?? '')}" ${attrs}>`;
export const area_ = (k, v, rows = 4) => `<textarea data-k="${k}" rows="${rows}">${esc(v ?? '')}</textarea>`;
export const select = (k, v, opts) => `<select data-k="${k}">${opts.map(([o, l]) => `<option value="${esc(o)}" ${String(v ?? '') === o ? 'selected' : ''}>${esc(l)}</option>`).join('')}</select>`;
export const check = (k, v, label) => `<label class="check small"><input type="checkbox" data-k="${k}" data-bool ${v ? 'checked' : ''}> ${esc(label)}</label>`;
/** A switch that is on unless it was turned off (the value kept is false, not empty). */
export const checkOn = (k, v, label) => `<label class="check small"><input type="checkbox" data-k="${k}" data-bool="on" ${v !== false ? 'checked' : ''}> ${esc(label)}</label>`;
export function range(k, v, lo, hi, step, unit, label, def = '') {
  const has = typeof v === 'number';
  return `<div class="ds-range"><span>${esc(label)}</span><input type="range" aria-label="${esc(label)}" min="${lo}" max="${hi}" step="${step}" value="${has ? v : def === '' ? lo : def}" data-k="${k}" data-num data-unit="${unit}">
    <output>${has ? `${v}${unit}` : 'default'}</output>${has ? `<button type="button" class="link small" data-clear="${k}">default</button>` : ''}</div>`;
}
/** A number box (empty = as the page has it; the grey number is what the page has now). */
export const numF = (k, v, label, hint, lo, hi, now = '—') => `<label class="ds-num"><span>${esc(label)}</span><input type="number" inputmode="numeric" data-k="${k}" data-num min="${lo}" max="${hi}" step="1" value="${v ?? ''}" placeholder="${esc(String(now))}">${hint ? `<small class="muted">${esc(hint)}</small>` : ''}</label>`;
export function colourBtn(k, v, label) {
  return `<button type="button" class="cp-field" data-colour="${k}"><span class="cp-chip" style="--c:${esc(isColor(v) ? v : 'transparent')}"></span><span>${esc(label)}</span><code>${esc(v || 'default')}</code></button>`;
}
export function mediaPick(k, v, label, kind = 'image') {
  const ok = canMediaHere();
  return `<div class="ds-media"><span>${esc(label)}</span>
    ${v ? (kind === 'image' ? `<img src="${esc(url(v))}" alt="">` : `<code class="small">${esc(v)}</code>`) : '<span class="small muted">None</span>'}
    ${ok ? `<div class="flex"><button type="button" class="btn small ghost" data-upload="${k}" data-kind="${kind}">${v ? 'Replace' : 'Upload'}${kind === 'image' ? ' & edit' : ''}</button>
      ${v && kind === 'image' ? `<button type="button" class="btn small ghost" data-reedit="${k}">Edit in Creative Editor</button>` : ''}
      ${v ? `<button type="button" class="link small" data-clear="${k}">Remove</button>` : ''}</div>
      <input data-k="${k}" data-url value="${esc(v || '')}" placeholder="${kind === 'video' ? 'or paste a YouTube / Vimeo link or a file address' : 'or paste an image address'}">` : '<small class="muted">Changing pictures needs “Design Studio: pictures and videos”.</small>'}</div>`;
}

export const POSITIONS = [['center', 'Centre'], ['top', 'Top'], ['bottom', 'Bottom'], ['left', 'Left'], ['right', 'Right'], ['top left', 'Top left'], ['top right', 'Top right'], ['bottom left', 'Bottom left'], ['bottom right', 'Bottom right']];
/** Which part of a picture is kept in view: a named place, or X and Y sliders. */
export function posField(k, v, label) {
  const named = POSITIONS.some(([p]) => p === v);
  return field(label, select(k, named || !v ? (v || '') : 'custom', [['', 'Centre (default)'], ...POSITIONS.slice(1), ['custom', 'Custom…']]))
    + (v && !named ? `<div class="ds-xy" data-xy="${k}">X <input type="range" min="0" max="100" value="${parseInt(v, 10)}" data-x aria-label="${esc(label)}: across"> Y <input type="range" min="0" max="100" value="${parseInt(v.split(' ')[1], 10)}" data-y aria-label="${esc(label)}: down"></div>` : '');
}

// ------------------------------------------------- the panel's groups --
/** The ten groups of a section's or an element's panel, in the order the person asked for (block editing, part H). */
export const PANEL = [['layout', 'Layout'], ['background', 'Background'], ['content', 'Content'], ['type', 'Typography'], ['media', 'Images and media'], ['border', 'Borders and shadows'],
  ['opacity', 'Opacity'], ['layers', 'Overlap and layers'], ['responsive', 'Responsive settings'], ['advanced', 'Advanced settings']];
const OPEN_KEY = 'crdc-design-open';
const open = new Set((() => { try { return JSON.parse(localStorage.getItem(OPEN_KEY)) || ['layout', 'content']; } catch { return ['layout', 'content']; } })());
export function setOpen(id, on) { if (on) open.add(id); else open.delete(id); try { localStorage.setItem(OPEN_KEY, JSON.stringify([...open])); } catch { /* full */ } }
/** The groups as folding rows; parts: { layout: html, … }. A group without fields is left out. */
export const panel = (parts) => PANEL.map(([id, title], i) => (parts[id] ? `<details class="ds-acc" data-acc="${id}" ${open.has(id) ? 'open' : ''}><summary><span class="ds-acc-n">${i + 1}</span>${title}</summary><div class="ds-acc-in">${parts[id]}</div></details>` : '')).join('');
export const box = (title, inner) => `<div class="ds-group"><p class="eyebrow mb-0">${esc(title)}</p>${inner}</div>`;
