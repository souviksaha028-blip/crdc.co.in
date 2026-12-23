// FILE #753 · Design Studio: the form fields used by its section and element panels · see docs/FILE-MAP.md
/* data-k="path" is the value a field changes: "style.…", "content.…" (the chosen section), "edit.…" (the chosen
   element) or "item.…" (an added item). js/admin/design.js reads them. */
import { esc, url } from '../components.js';
import { ctx } from './shell.js';
import { isColor } from '../design.js';
import { numBox } from '../numbox.js';

export const canMediaHere = () => ctx.isAdmin() || ctx.can('design.media');

/**
 * What a field shows while it has no value of its own on the chosen screen: the value it follows (js/screens.js).
 * js/admin/design.js sets it before it draws a panel. from: the words for where the value comes from.
 */
let follow = { value: () => undefined, from: '' };
export function setFollow(f) { follow = f || { value: () => undefined, from: '' }; }
const inh = (k) => follow.value(k);
const isScreenKey = (k) => /^edit\.(t|m|x\.\w+)\.|^style\.(box_[tm]\.|x\.|\w+_[tm]$)/.test(k);

export const field = (label, inner, hint = '') => `<label class="ds-field"><span>${esc(label)}</span>${inner}${hint ? `<small class="muted">${esc(hint)}</small>` : ''}</label>`;
export const input = (k, v, attrs = '') => `<input data-k="${k}" value="${esc(v ?? '')}" ${attrs}>`;
export const area_ = (k, v, rows = 4) => `<textarea data-k="${k}" rows="${rows}">${esc(v ?? '')}</textarea>`;
export const select = (k, v, opts) => {
  const f = inh(k); const same = f !== undefined && f !== '' ? opts.find(([o]) => o === String(f)) : null;
  const list = same ? [['', `${same[1]} (${follow.from})`], ...opts.filter(([o]) => o !== '')] : opts;
  return `<select data-k="${k}">${list.map(([o, l]) => `<option value="${esc(o)}" ${String(v ?? '') === o ? 'selected' : ''}>${esc(l)}</option>`).join('')}</select>`;
};
export const check = (k, v, label) => {
  const f = !!inh(k);   // followed as "on": switching it off here has to be kept as "off"
  return `<label class="check small"><input type="checkbox" data-k="${k}" data-bool="${f ? 'follow' : ''}" ${(v ?? f) ? 'checked' : ''}> ${esc(label)}</label>`;
};
/** A switch that is on unless it was turned off (the value kept is false, not empty). */
export const checkOn = (k, v, label) => `<label class="check small"><input type="checkbox" data-k="${k}" data-bool="on" ${v !== false ? 'checked' : ''}> ${esc(label)}</label>`;
export function range(k, v, lo, hi, step, unit, label, def = '') {
  const has = typeof v === 'number'; const f = has ? undefined : inh(k); const at = typeof f === 'number' ? f : def === '' ? lo : def;
  return `<div class="ds-range" data-nb-row><span>${esc(label)}</span><input type="range" aria-label="${esc(label)}" min="${lo}" max="${hi}" step="${step}" value="${has ? v : at}" data-k="${k}" data-num data-unit="${unit}">
    ${numBox({ v: has ? v : '', ph: typeof f === 'number' ? String(f) : 'default', unit, label })}${has ? `<button type="button" class="link small" data-clear="${k}">${isScreenKey(k) ? 'follow' : 'default'}</button>` : ''}</div>`;
}
/** A number box (empty = as the page has it; the grey number is what the page has now). */
export const numF = (k, v, label, hint, lo, hi, now = '—') => `<label class="ds-num"><span>${esc(label)}</span><input type="number" inputmode="numeric" data-k="${k}" data-num min="${lo}" max="${hi}" step="1" value="${v ?? ''}" placeholder="${esc(String(now === '—' ? inh(k) ?? now : now))}">${hint ? `<small class="muted">${esc(hint)}</small>` : ''}</label>`;
export function colourBtn(k, v, label) {
  const f = v ? undefined : inh(k); const c = v || f;
  return `<button type="button" class="cp-field" data-colour="${k}"><span class="cp-chip" style="--c:${esc(isColor(c) ? c : 'transparent')}"></span><span>${esc(label)}</span><code>${esc(v || (f ? follow.from : 'default'))}</code></button>`;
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

/** How a picture is moved and resized with what the person has: fingers or a mouse. */
export const byHand = () => (matchMedia('(any-pointer: coarse)').matches ? 'One finger moves it, two fingers resize it.' : 'Drag it to move it, turn the mouse wheel over it to resize it.');
export const POSITIONS = [['center', 'Centre'], ['top', 'Top'], ['bottom', 'Bottom'], ['left', 'Left'], ['right', 'Right'], ['top left', 'Top left'], ['top right', 'Top right'], ['bottom left', 'Bottom left'], ['bottom right', 'Bottom right']];
/** Which part of a picture is kept in view: a named place, or X and Y sliders. */
export function posField(k, v, label) {
  const named = POSITIONS.some(([p]) => p === v);
  return field(label, select(k, named || !v ? (v || '') : 'custom', [['', 'Centre (default)'], ...POSITIONS.slice(1), ['custom', 'Custom…']]))
    + (v && !named ? `<div class="ds-xy" data-xy="${k}">${[['x', 'Across', parseFloat(v)], ['y', 'Down', parseFloat(v.split(' ')[1])]].map(([a, l, n]) => `<div class="ds-range" data-nb-row><span>${l}</span><input type="range" min="0" max="100" step="0.1" value="${n}" data-${a} aria-label="${esc(label)}: ${l.toLowerCase()}">${numBox({ v: n, unit: '%', label: l })}</div>`).join('')}</div>` : '');
}

/** A slider that always shows its number, also while it has no value of its own (def). */
export const rangeNow = (k, v, lo, hi, step, unit, label, def) => range(k, typeof v === 'number' ? v : def, lo, hi, step, unit, label, def).replace(/<button type="button" class="link small"[^]*?<\/button>/, '');

// ------------------------------------------------- the panel's groups --
/** The ten groups of a section's or an element's panel, in the order the person asked for (block editing, part H). */
export const PANEL = [['layout', 'Layout'], ['background', 'Background'], ['content', 'Content'], ['type', 'Typography'], ['media', 'Images and media'], ['border', 'Borders and shadows'],
  ['opacity', 'Opacity'], ['layers', 'Overlap and layers'], ['responsive', 'Responsive settings'], ['advanced', 'Advanced settings']];
const OPEN_KEY = 'crdc-design-open';
const open = new Set((() => { try { return JSON.parse(localStorage.getItem(OPEN_KEY)) || ['layout', 'content']; } catch { return ['layout', 'content']; } })());
export function setOpen(id, on) { if (on) open.add(id); else open.delete(id); try { localStorage.setItem(OPEN_KEY, JSON.stringify([...open])); } catch { /* full */ } }
/** The groups as folding rows; parts: { layout: html, … }. A group without fields is left out. own: the groups in which the chosen screen has settings of its own. */
export const panel = (parts, own = new Set()) => PANEL.map(([id, title], i) => (parts[id] ? `<details class="ds-acc" data-acc="${id}" ${open.has(id) ? 'open' : ''}><summary><span class="ds-acc-n">${i + 1}</span>${title}${own.has(id) ? '<span class="ds-own" title="This screen has its own settings here">own</span>' : ''}</summary><div class="ds-acc-in">${parts[id]}</div></details>` : '')).join('');
export const box = (title, inner) => `<div class="ds-group"><p class="eyebrow mb-0">${esc(title)}</p>${inner}</div>`;
