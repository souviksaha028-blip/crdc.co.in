// FILE #748 · Free-layout editor for homepage sections (drag, resize, align, layers, text, media, links, devices, undo) · see docs/FILE-MAP.md
/* ==========================================================================
   CRDC Admin — Free-layout editor (Homepage Design Studio, addendum section 2)

   Opens over the Design Studio for one 'canvas' section. The section is drawn
   with the same code as the website (js/canvas.js) at the real layout width
   of the chosen device (computer 1200, tablet 768, phone 390) and scaled to
   fit. Elements are moved and resized with a mouse, a pen or one finger
   (pointer events), snap to the edges and centre of the section and of each
   other, and can be nudged with the arrow keys.

   Every change goes back to the studio at once (preview, undo, kept in this
   browser); nothing is published until the studio publishes (administrator)
   or the administrator approves the draft (staff). Deleting asks first, and
   Undo / Redo work for every step. The server cleans everything again.
   ========================================================================== */
import { $, $$, esc, url, toast, showError, confirmDialog, dialog } from '../components.js';
import { getSetting, getNav } from '../database.js';
import { REF, DEV_LABEL, EL_TYPES, canvasHTML, canvasCss, layoutFor, boxOf, readingOrder, startSlides, CHANGES, CHANGE_LIST, changeOf } from '../canvas.js';
import { isColor, safeUrl } from '../design.js';
import { fontChoices, faces, weightName, ensureFonts } from '../typography.js';
import { openColorPicker } from './colorpicker.js';
import { numBox } from '../numbox.js';

const clone = (v) => JSON.parse(JSON.stringify(v));
const r1 = (v) => Math.round(v * 100) / 100;
const SNAP = 0.8;   // % of the section
const newId = () => `e${Math.random().toString(36).slice(2, 8)}`;
const POSITIONS = [['center', 'Centre'], ['top', 'Top'], ['bottom', 'Bottom'], ['left', 'Left'], ['right', 'Right']];
/** Pages a button can go to besides the site structure. */
const PAGES = [['index.html', 'Homepage'], ['about.html', 'About'], ['booking.html', 'Book a consultation'], ['contact.html', 'Contact'], ['artworks.html', 'Artworks'],
  ['journal.html', 'Daily Journal'], ['consultancy.html', 'Consultancy'], ['education.html', 'Education'], ['research.html', 'Research'], ['materials.html', 'Materials'],
  ['exhibitions.html', 'Exhibitions'], ['gallery.html', 'Gallery'], ['collaborators.html', 'Collaborators'], ['publications.html', 'Publications'], ['faq.html', 'FAQs'], ['customer/login.html', 'Client sign-in']];

let E = null;   // the open editor

/**
 * Open the editor for a section. opts: { readonly, canMedia, onChange(content), onClose() }
 */
export async function openCanvasEditor(section, opts = {}) {
  if (E) return;
  await loadCss();
  const manifest = await getSetting('fonts').catch(() => ({}));
  await ensureFonts(new Set((manifest.fonts || []).map((f) => f.id)), getSetting).catch(() => null);
  E = { s: section, c: normalise(clone(section.content || {})), opts, manifest, dev: 'd', sel: [], hist: [], fut: [], guides: [] };
  E.hist.push(JSON.stringify(E.c));
  const el = document.createElement('div');
  el.className = 'dce'; el.setAttribute('role', 'dialog'); el.setAttribute('aria-modal', 'true'); el.setAttribute('aria-label', 'Free-layout editor');
  el.innerHTML = `<div class="dce-bar">
      <strong class="dce-title">${esc(section.label || 'Free layout')}</strong>
      ${opts.readonly ? '<span class="badge warn">Look only</span>' : `<div class="dce-add" role="group" aria-label="Add">
        <button type="button" data-add="text">+ Text</button><button type="button" data-add="heading">+ Heading</button><button type="button" data-add="image">+ Picture</button>
        <button type="button" data-add="video">+ Video</button><button type="button" data-add="slideshow">+ Slideshow</button><button type="button" data-add="button">+ Button</button><button type="button" data-add="shape">+ Shape</button></div>`}
      <div class="seg" role="group" aria-label="Device">${Object.entries(DEV_LABEL).map(([k, l]) => `<button type="button" data-dev="${k}">${l}</button>`).join('')}</div>
      <div class="seg" role="group" aria-label="Undo"><button type="button" data-undo title="Undo (Ctrl+Z)">Undo</button><button type="button" data-redo title="Redo (Ctrl+Shift+Z)">Redo</button></div>
      <span class="studio-grow"></span>
      <button type="button" class="btn small gold" data-done>Done</button></div>
    <div class="dce-tools" data-tools></div>
    <div class="dce-body">
      <div class="dce-stage" data-stage><div class="dce-scale" data-scale><div class="dce-page">
        <section class="section ds-custom ds-canvas dc-editing" data-ds="${esc(section.id)}" data-dce-sec></section>
      </div></div></div>
      <aside class="dce-panel" data-panel></aside>
    </div><style data-dce-css></style>`;
  document.body.appendChild(el);
  document.body.classList.add('dce-open');
  E.root = el;
  wire(el);
  new ResizeObserver(fit).observe($('[data-stage]', el));
  render();
}

function loadCss() {
  if (document.querySelector('link[data-design-css]')) return Promise.resolve();
  return new Promise((res) => {
    const l = document.createElement('link'); l.rel = 'stylesheet'; l.href = url('css/design.css'); l.dataset.designCss = '';
    l.onload = res; l.onerror = res; document.head.appendChild(l);
  });
}

function normalise(c) {
  c.width ||= 'contained'; c.tablet ||= 'scale'; c.mobile ||= 'stack';
  c.h = c.h && typeof c.h === 'object' && !Array.isArray(c.h) ? c.h : {}; c.h.d ||= 600;
  c.elements = Array.isArray(c.elements) ? c.elements : [];
  for (const e of c.elements) { e.box = e.box && typeof e.box === 'object' && !Array.isArray(e.box) ? e.box : {}; e.box.d ||= { x: 10, y: 10, w: 30, h: 15, z: 1 }; }
  return c;
}

// ------------------------------------------------------------------ state --
const ro = () => !!E.opts.readonly;
const L = () => layoutFor(E.c, E.dev);
/** Can elements be moved on the device shown? (tablet "same as computer" and phone "one column" are arranged automatically) */
const free = () => L().mode === 'free' && L().boxDev === E.dev;
const els = () => E.c.elements;
const byId = (id) => els().find((e) => e.id === id);
const selected = () => E.sel.map(byId).filter(Boolean);
/** The box being edited on this device (created from the computer box when the device has its own layout). */
function box(e, create = true) {
  const d = L().boxDev;
  if (!e.box[d] && create) e.box[d] = clone(e.box.d);
  return e.box[d] || e.box.d;
}

let saveTimer = null;
/** A change: draw, tell the studio, and keep an undo step. */
function commit({ redraw = true, panel = true, now = false } = {}) {
  if (redraw) draw(); else css();
  if (panel) drawPanel();
  E.opts.onChange?.(clone(E.c));
  clearTimeout(saveTimer);
  const step = () => { const snap = JSON.stringify(E.c); if (E.hist.at(-1) !== snap) { E.hist.push(snap); if (E.hist.length > 100) E.hist.shift(); E.fut = []; } bar(); };
  if (now) step(); else saveTimer = setTimeout(step, 350);
}
function undo(dir) {
  clearTimeout(saveTimer);
  const snap = JSON.stringify(E.c); if (E.hist.at(-1) !== snap) E.hist.push(snap);
  if (dir === 'undo') { if (E.hist.length < 2) return; E.fut.push(E.hist.pop()); E.c = JSON.parse(E.hist.at(-1)); } else { if (!E.fut.length) return; const x = E.fut.pop(); E.hist.push(x); E.c = JSON.parse(x); }
  E.sel = E.sel.filter(byId);
  render(); E.opts.onChange?.(clone(E.c));
}

// ----------------------------------------------------------------- drawing --
function render() { draw(); drawPanel(); bar(); fit(); }

function bar() {
  $$('[data-dev]', E.root).forEach((b) => b.setAttribute('aria-pressed', String(b.dataset.dev === E.dev)));
  $('[data-undo]', E.root).disabled = E.hist.length < 2 && JSON.stringify(E.c) === E.hist[0];
  $('[data-redo]', E.root).disabled = !E.fut.length;
  const one = selected().length === 1; const any = selected().length > 0; const can = !ro() && free();
  $('[data-tools]', E.root).innerHTML = ro() ? '' : `
    <div class="dce-group"><span class="small muted">Selected</span>
      <button type="button" data-dup ${any && !ro() ? '' : 'disabled'} title="Duplicate (Ctrl+D)">Duplicate</button>
      <button type="button" data-del ${any && !ro() ? '' : 'disabled'} title="Delete">Delete</button></div>
    <div class="dce-group"><span class="small muted">Align${selected().length > 1 ? ' together' : ' in section'}</span>
      ${[['left', '⇤', 'Left'], ['hcenter', '↔', 'Centre'], ['right', '⇥', 'Right'], ['top', '⤒', 'Top'], ['vcenter', '↕', 'Middle'], ['bottom', '⤓', 'Bottom']].map(([k, i, t]) => `<button type="button" data-align="${k}" title="${t}" aria-label="Align ${t}" ${any && can ? '' : 'disabled'}>${i}</button>`).join('')}</div>
    <div class="dce-group"><span class="small muted">Layer</span>
      ${[['front', 'To front'], ['up', 'Forward'], ['down', 'Backward'], ['back', 'To back']].map(([k, t]) => `<button type="button" data-z="${k}" ${one && can ? '' : 'disabled'}>${t}</button>`).join('')}</div>
    <span class="small muted dce-hint">${free() ? 'Drag to move, drag the corners to resize (Shift keeps the shape), arrow keys nudge.' : E.dev === 't' ? 'Tablets use the computer layout, scaled. Give tablets their own layout in the panel to move things just for tablets.' : 'Phones show one column in reading order. Give phones their own layout in the panel to arrange them freely.'}</span>`;
}

function fit() {
  if (!E) return;
  const stage = $('[data-stage]', E.root); const sc = $('[data-scale]', E.root);
  const w = REF[E.dev];
  const k = Math.min(1, (stage.clientWidth - 40) / w);
  sc.style.width = `${w}px`; sc.style.transform = `scale(${k})`;
  sc.parentElement.style.setProperty('--dce-k', k);
  const page = sc.firstElementChild; sc.style.height = `${page.offsetHeight}px`;
  E.k = k;
}

function css() {
  const sc = '.dce [data-dce-sec]';
  let t = canvasCss(E.c, sc, { device: E.dev, manifest: E.manifest });
  // The section's own colours and background, as on the website.
  const st = E.s.style || {};
  if (isColor(st.colors?.bg)) t += `\n${sc} { background: ${st.colors.bg}; }`;
  if (isColor(st.colors?.text)) t += `\n${sc} { color: ${st.colors.text}; }`;
  if (isColor(st.colors?.heading)) t += `\n${sc} h1, ${sc} h2, ${sc} h3, ${sc} h4 { color: ${st.colors.heading}; }`;
  if (safeUrl(st.bg?.image)) t += `\n${sc} { background-image: url("${url(st.bg.image)}"); background-size: ${['cover', 'contain', 'auto'].includes(st.bg.size) ? st.bg.size : 'cover'}; background-position: center; }`;
  $('[data-dce-css]', E.root).textContent = t;
}

function draw() {
  const sec = $('[data-dce-sec]', E.root);
  const sf = { ivory: 'is-ivory', parchment: 'is-parchment', dark: 'is-dark', lapis: 'is-lapis' }[E.s.style?.surface] || '';
  sec.className = `section ds-custom ds-canvas dc-editing ${sf}`;
  sec.innerHTML = canvasHTML(E.c);
  const dc = $('[data-dc]', sec);
  if (free()) {
    dc.insertAdjacentHTML('beforeend', '<div class="dce-guides" data-guides></div>');
    for (const e of selected()) {
      const b = box(e, false);
      dc.insertAdjacentHTML('beforeend', `<div class="dce-sel ${e.locked ? 'is-locked' : ''}" data-selbox="${esc(e.id)}" style="left:${b.x}%;top:${b.y}%;width:${b.w}%;height:${b.h}%">
        ${selected().length === 1 && !ro() && !e.locked ? ['nw', 'n', 'ne', 'e', 'se', 's', 'sw', 'w'].map((h) => `<span class="dce-h dce-${h}" data-handle="${h}"></span>`).join('') : ''}</div>`);
    }
  } else {
    for (const e of selected()) $(`[data-el="${CSS.escape(e.id)}"]`, sec)?.classList.add('dce-picked');
  }
  if (free()) for (const e of els()) {
    if (!e.locked) continue;
    const b = box(e, false);
    dc.insertAdjacentHTML('beforeend', `<span class="dce-lock" title="Locked" style="left:calc(${b.x + b.w}% - 12px);top:calc(${b.y}% - 10px)">🔒</span>`);
  }
  // Hidden on this device: shown faded in the editor so they can be found.
  for (const e of els()) {
    const hidden = E.dev === 't' && L().boxDev === 'd' ? !!e.box.t?.hide : !!(e.box[L().mode === 'stack' ? 'm' : L().boxDev]?.hide);
    if (hidden) { const n = $(`[data-el="${CSS.escape(e.id)}"]`, sec); if (n) n.classList.add('dce-hidden-here'); }
  }
  css();
  startSlides(sec, { auto: false });
  requestAnimationFrame(fit);
}

function moveSelBoxes() {
  for (const e of selected()) {
    const b = box(e, false); const n = $(`[data-selbox="${CSS.escape(e.id)}"]`, E.root);
    if (n) Object.assign(n.style, { left: `${b.x}%`, top: `${b.y}%`, width: `${b.w}%`, height: `${b.h}%` });
  }
  const g = $('[data-guides]', E.root);
  if (g) g.innerHTML = E.guides.map(([axis, v]) => `<span class="dce-guide is-${axis}" style="${axis === 'x' ? 'left' : 'top'}:${v}%"></span>`).join('');
}

// -------------------------------------------------------------------- panel --
const fld = (label, inner, hint = '') => `<label class="ds-field"><span>${esc(label)}</span>${inner}${hint ? `<small class="muted">${hint}</small>` : ''}</label>`;
const inp = (k, v, attrs = '') => `<input data-f="${k}" value="${esc(v ?? '')}" ${attrs}>`;
const sel = (k, v, opts) => `<select data-f="${k}">${opts.map(([o, l]) => `<option value="${esc(o)}" ${String(v ?? '') === String(o) ? 'selected' : ''}>${esc(l)}</option>`).join('')}</select>`;
const chk = (k, v, label, attrs = '') => `<label class="check small"><input type="checkbox" data-f="${k}" ${v ? 'checked' : ''} ${attrs}> ${esc(label)}</label>`;
const numIn = (k, v, lo, hi, step, label, unit = '') => `<label class="dce-num"><span>${esc(label)}</span><input type="number" data-f="${k}" data-num min="${lo}" max="${hi}" step="${step}" value="${v ?? ''}">${unit ? `<small>${unit}</small>` : ''}</label>`;
const colour = (k, v, label) => `<button type="button" class="cp-field" data-colour="${k}"><span class="cp-chip" style="--c:${esc(isColor(v) ? v : 'transparent')}"></span><span>${esc(label)}</span><code>${esc(v || 'none')}</code></button>`;

function drawPanel() {
  const p = $('[data-panel]', E.root);
  const s = selected();
  p.innerHTML = `<fieldset class="ds-fields" ${ro() ? 'disabled' : ''}>${s.length === 1 ? elementPanel(s[0]) : s.length > 1 ? `<p>${s.length} elements selected. Drag one to move them together, or align them with the buttons above.</p>` : sectionPanel()}</fieldset>${layersPanel()}`;
}

function sectionPanel() {
  const c = E.c; const dev = E.dev;
  const hKey = dev === 'd' ? 'd' : dev === 't' ? (c.tablet === 'free' ? 't' : null) : (c.mobile === 'free' ? 'm' : null);
  return `<h3 class="h6 mb-0">Section</h3><p class="small muted">Click an element to change it. Click empty space to come back here.</p>
    ${fld('Width', sel('width', c.width, [['contained', 'Within the page width'], ['full', 'Full screen width']]))}
    ${hKey ? `<div class="ds-range" data-nb-row><span>Height on ${DEV_LABEL[dev].toLowerCase()}s <small class="muted">at ${REF[hKey]}px wide</small></span><input type="range" min="120" max="3000" step="10" data-f="h.${hKey}" data-num aria-label="Height" value="${c.h[hKey] || c.h.d}">${numBox({ v: c.h[hKey] || c.h.d, unit: 'px', label: 'Height' })}</div>` : ''}
    <div class="ds-group"><p class="eyebrow mb-0">Tablets</p>
      ${sel('tablet', c.tablet, [['scale', 'Same as computers, scaled down'], ['free', 'Their own layout']])}</div>
    <div class="ds-group"><p class="eyebrow mb-0">Phones</p>
      ${sel('mobile', c.mobile, [['stack', 'One column, in reading order (recommended)'], ['free', 'Their own free layout']])}
      <small class="muted">One column keeps every element readable on a small screen. A free phone layout starts as a column you can rearrange.</small></div>`;
}

function elementPanel(e) {
  const b = box(e, false);
  const hideKey = E.dev === 't' && L().boxDev === 'd' ? 't' : L().mode === 'stack' ? 'm' : L().boxDev;
  const hidden = !!e.box[hideKey]?.hide;
  const common = `<h3 class="h6 mb-0">${esc(EL_TYPES[e.type])}</h3>
    ${fld('Name in the layers list', inp('name', e.name, 'maxlength="60" placeholder="Optional"'))}
    <div class="ds-lockrow">${chk('locked', e.locked, 'Lock this element')} <span class="small muted">${e.locked ? '🔒 It cannot be moved or resized until you unlock it.' : 'A locked element stays where it is while you work on the others.'}</span></div>
    ${free() ? `<div class="dce-nums ${e.locked ? 'is-locked' : ''}">${numIn('box.x', r1(b.x), -100, 200, 0.5, 'Left', '%')}${numIn('box.y', r1(b.y), -100, 200, 0.5, 'Top', '%')}${numIn('box.w', r1(b.w), 0.5, 300, 0.5, 'Width', '%')}${numIn('box.h', r1(b.h), 0.2, 300, 0.5, 'Height', '%')}</div>` : ''}
    ${chk('hide', hidden, `Hide on ${DEV_LABEL[E.dev].toLowerCase()}s`)}
    <div class="ds-range" data-nb-row><span>Opacity</span><input type="range" min="0" max="100" step="5" data-f="opacity" data-num aria-label="Opacity" value="${e.opacity ?? 100}">${numBox({ v: e.opacity ?? 100, unit: '%', label: 'Opacity' })}</div>`;
  return common + (({ text: textPanel, image: imagePanel, video: videoPanel, slideshow: slidesPanel, button: buttonPanel, shape: shapePanel })[e.type]?.(e) || '');
}

function fontSelect(k, v) {
  const choices = fontChoices(E.manifest);
  return sel(k, v || '', [['', 'As the website (Typography)'], ...choices.map((c) => [c.key, `${c.name}${c.builtin ? '' : ' (uploaded)'}`]), ...(v && !choices.some((c) => c.key === v) ? [[v, 'A font that is switched off']] : [])]);
}

function textPanel(e) {
  const f = e.font ? faces(e.font, E.manifest) : null;
  const weights = f ? (e.italic ? f.italic : f.normal) : [300, 400, 500, 600, 700];
  const italicOk = !f || f.italic.length > 0;
  const sizeDev = L().mode === 'stack' ? 'm' : L().boxDev;
  return `${fld('Text', `<textarea data-f="text" rows="4" maxlength="4000">${esc(e.text || '')}</textarea>`, 'Plain text; a new line starts a new line.')}
    ${fld('Kind', sel('tag', e.tag || 'p', [['p', 'Paragraph'], ['h1', 'Heading 1 (page title)'], ['h2', 'Heading 2'], ['h3', 'Heading 3'], ['h4', 'Heading 4']]))}
    ${fld('Font', fontSelect('font', e.font))}
    <div class="dce-row">${fld('Weight', sel('weight', e.weight || '', [['', 'Default'], ...weights.map((w) => [w, `${weightName(w)} ${w}`])]))}
      ${numIn(`size.${sizeDev}`, e.size?.[sizeDev] ?? (sizeDev === 'm' ? '' : e.size?.d ?? 18), 6, 400, 1, `Size (${DEV_LABEL[E.dev].toLowerCase()})`, 'px')}</div>
    <div class="flex wrap-gap">${chk('italic', e.italic, italicOk ? 'Italic' : 'Italic (not in this font)', italicOk ? '' : 'disabled')}${chk('underline', e.underline, 'Underline')}</div>
    ${colour('color', e.color, 'Text colour')}${colour('bg', e.bg, 'Background')}
    <div class="dce-row">${fld('Align', sel('align', e.align || 'left', [['left', 'Left'], ['center', 'Centre'], ['right', 'Right'], ['justify', 'Justified']]))}
      ${fld('Vertical', sel('valign', e.valign || 'top', [['top', 'Top'], ['middle', 'Middle'], ['bottom', 'Bottom']]))}</div>
    <div class="dce-row">${numIn('line', e.line ?? '', 0.8, 3, 0.05, 'Line height')}${numIn('spacing', e.spacing ?? '', -0.1, 1, 0.01, 'Letter spacing', 'em')}</div>
    <div class="dce-row">${fld('Case', sel('transform', e.transform || '', [['', 'As typed'], ['upper', 'UPPER CASE'], ['lower', 'lower case'], ['title', 'Title Case']]))}${numIn('pad', e.pad ?? '', 0, 80, 1, 'Inner space', 'px')}</div>
    ${f ? '<p class="small muted">Only the weights and italics this font really has are offered.</p>' : ''}`;
}

function mediaRow(k, v, label, kind) {
  const can = E.opts.canMedia;
  return `<div class="ds-media"><span>${esc(label)}</span>${v ? (kind === 'image' ? `<img src="${esc(url(v))}" alt="">` : `<code class="small">${esc(v)}</code>`) : '<span class="small muted">None yet</span>'}
    ${can ? `<div class="flex"><button type="button" class="btn small ghost" data-pick="${k}" data-kind="${kind}">${v ? 'Replace' : 'Choose'}…</button>${v ? `<button type="button" class="link small" data-unset="${k}">Remove</button>` : ''}</div>
      <input data-f="${k}" data-url value="${esc(v || '')}" placeholder="${kind === 'video' ? 'or paste a YouTube / Vimeo link' : 'or paste an image address'}">` : '<small class="muted">Changing pictures needs “Homepage Design Studio: pictures and videos”.</small>'}</div>`;
}

function imagePanel(e) {
  return `${mediaRow('src', e.src, 'Picture', 'image')}${fld('Description for screen readers', inp('alt', e.alt, 'maxlength="300"'))}
    ${fld('Fit', sel('fit', e.fit || 'cover', [['cover', 'Fill the box (crop)'], ['contain', 'Show the whole picture'], ['fill', 'Stretch']]))}
    ${fld('Crop focus', sel('pos', e.pos || 'center', POSITIONS))}
    ${numIn('radius', e.radius ?? '', 0, 50, 1, 'Rounded corners', '%')}
    ${linkRow(e, 'Link (optional)')}`;
}

function videoPanel(e) {
  return `${mediaRow('src', e.src, 'Video', 'video')}${mediaRow('poster', e.poster, 'Cover picture', 'image')}
    ${fld('Title (for screen readers)', inp('title', e.title, 'maxlength="200"'))}
    <div class="flex wrap-gap">${chk('autoplay', e.autoplay, 'Play by itself (without sound)')}${chk('loop', e.loop, 'Loop')}${chk('muted', e.muted || e.autoplay, 'No sound', e.autoplay ? 'disabled' : '')}${chk('controls', e.controls !== false, 'Show controls')}</div>
    ${fld('Fit', sel('fit', e.fit || 'cover', [['cover', 'Fill the box'], ['contain', 'Show the whole video']]))}`;
}

function slidesPanel(e) {
  const sl = e.slides || [];
  return `<div class="ds-group"><p class="eyebrow mb-0">Pictures (${sl.length} of 12)</p>
      ${sl.map((x, i) => `<div class="dce-slide"><img src="${esc(url(x.src))}" alt=""><input data-slide-alt="${i}" value="${esc(x.alt || '')}" placeholder="Description" maxlength="300">
        <span><button type="button" class="icon-btn" data-slide-mv="${i}:-1" ${i ? '' : 'disabled'} aria-label="Earlier">↑</button><button type="button" class="icon-btn" data-slide-mv="${i}:1" ${i < sl.length - 1 ? '' : 'disabled'} aria-label="Later">↓</button><button type="button" class="icon-btn" data-slide-rm="${i}" aria-label="Remove">×</button></span></div>`).join('')}
      ${E.opts.canMedia && sl.length < 12 ? '<button type="button" class="btn small ghost" data-slides-add>+ Add pictures…</button>' : ''}</div>
    <div class="dce-row">${numIn('interval', e.interval ?? 5, 2, 20, 1, 'Seconds each')}${numIn('change', e.change ?? CHANGES[changeOf(e.transition)][1], 0.1, 10, 0.1, 'Seconds the change takes')}</div>
    ${fld('How the pictures change', sel('transition', changeOf(e.transition), CHANGE_LIST))}
    <div class="flex wrap-gap">${chk('autoplay', e.autoplay !== false, 'Change by itself')}${chk('arrows', e.arrows !== false, 'Arrows')}${chk('dots', e.dots !== false, 'Dots')}</div>
    ${fld('Fit', sel('fit', e.fit || 'cover', [['cover', 'Fill the box'], ['contain', 'Show whole pictures']]))}${numIn('radius', e.radius ?? '', 0, 50, 1, 'Rounded corners', '%')}`;
}

function buttonPanel(e) {
  const sizeDev = L().mode === 'stack' ? 'm' : L().boxDev;
  return `${fld('Label', inp('label', e.label, 'maxlength="80"'))}${linkRow(e, 'Goes to')}
    ${fld('Style', sel('style', e.style || 'solid', [['solid', 'Solid'], ['ghost', 'Outline'], ['gold', 'Gold']]))}
    <div class="dce-row">${numIn(`size.${sizeDev}`, e.size?.[sizeDev] ?? '', 8, 60, 1, 'Text size', 'px')}${fld('Font', fontSelect('font', e.font))}</div>`;
}

function shapePanel(e) {
  return `${colour('fill', e.fill, 'Fill')}${colour('border', e.border, 'Border')}
    <div class="dce-row">${numIn('border_w', e.border_w ?? '', 0, 40, 1, 'Border width', 'px')}${numIn('radius', e.radius ?? '', 0, 50, 1, 'Rounded', '%')}</div>
    ${linkRow(e, 'Link (optional)')}`;
}

function linkRow(e, label) {
  return `<div class="ds-group"><p class="eyebrow mb-0">${esc(label)}</p>
    <p class="small">${e.href ? `<code>${esc(e.href)}</code> <a href="${esc(/^(mailto:|tel:|#)/.test(e.href) ? e.href : url(e.href))}" target="_blank" rel="noopener" class="link small">Preview ↗</a>` : '<span class="muted">None</span>'}</p>
    <div class="flex"><button type="button" class="btn small ghost" data-link>Choose a page or link…</button>${e.href && e.type !== 'button' ? '<button type="button" class="link small" data-unset="href">Remove link</button>' : ''}</div>
    ${e.href ? chk('new_tab', e.new_tab, 'Open in a new tab') : ''}</div>`;
}

function layersPanel() {
  const list = [...els()].sort((a, b) => (box(b, false).z ?? 1) - (box(a, false).z ?? 1));
  const order = L().mode === 'stack' ? readingOrder(els()) : list;
  return `<div class="ds-group dce-layers"><p class="eyebrow mb-0">${L().mode === 'stack' ? 'Reading order on phones' : 'Layers (top first)'}</p>
    <ol>${order.map((e) => `<li class="${E.sel.includes(e.id) ? 'is-on' : ''}"><button type="button" data-layer="${esc(e.id)}">${esc(e.name || label(e))}</button><small class="muted">${esc(EL_TYPES[e.type])}</small></li>`).join('') || '<li class="muted small">Nothing yet. Add text, pictures and more with the buttons at the top.</li>'}</ol>
    ${L().mode === 'stack' ? '<small class="muted">The order follows the computer layout: top to bottom, then left to right.</small>' : ''}</div>`;
}
const label = (e) => (e.type === 'text' ? (e.text || '').slice(0, 40) : e.type === 'button' ? e.label : EL_TYPES[e.type]);

// ---------------------------------------------------------------- changes --
function setPath(o, path, v) {
  const ks = path.split('.'); let x = o;
  ks.slice(0, -1).forEach((k) => { if (x[k] == null || typeof x[k] !== 'object') x[k] = {}; x = x[k]; });
  if (v === undefined || v === '' || v === null) delete x[ks.at(-1)]; else x[ks.at(-1)] = v;
}

function setField(k, v) {
  const e = selected()[0];
  if (!e) {   // section settings
    if (k === 'tablet' && v === 'free' && E.c.tablet !== 'free') return tabletOwn();
    if (k === 'mobile' && v === 'free' && E.c.mobile !== 'free') return phoneOwn();
    setPath(E.c, k, v); return commit();
  }
  if (k.startsWith('box.')) { const b = box(e); b[k.slice(4)] = v ?? b[k.slice(4)]; return commit({ panel: false }); }
  if (k === 'hide') {
    const key = E.dev === 't' && L().boxDev === 'd' ? 't' : L().mode === 'stack' ? 'm' : L().boxDev;
    e.box[key] ||= clone(e.box.d); if (v) e.box[key].hide = true; else delete e.box[key].hide;
    return commit();
  }
  setPath(e, k, v);
  if (e.type === 'text' && e.font && (k === 'font' || k === 'italic')) {
    const f = faces(e.font, E.manifest);
    if (e.italic && !f.italic.length) delete e.italic;
    const list = e.italic ? f.italic : f.normal;
    if (e.weight && list.length && !list.includes(+e.weight)) e.weight = list.reduce((a, b) => (Math.abs(b - e.weight) < Math.abs(a - e.weight) ? b : a));
  }
  if (e.type === 'video' && k === 'autoplay' && v) e.muted = true;
  commit({ panel: ['font', 'italic', 'href', 'src', 'autoplay', 'tag', 'locked'].includes(k), redraw: k === 'locked' ? true : undefined });
}

/** Tablets get their own layout: start from the computer layout. */
function tabletOwn() {
  // The same look as the scaled computer layout: same proportions, sizes scaled to the 768px tablet width.
  const k = REF.t / REF.d;
  E.c.tablet = 'free'; E.c.h.t ||= Math.round(E.c.h.d * k);
  for (const e of els()) { const hide = e.box.t?.hide; e.box.t = clone(e.box.d); if (hide) e.box.t.hide = true; else delete e.box.t.hide; if (e.size?.d && !e.size.t) e.size.t = Math.max(6, Math.round(e.size.d * k)); }
  toast('Tablets now have their own layout, starting from the computer one.');
  commit({ now: true });
}

/** Phones get their own free layout: start from the readable column. */
function phoneOwn() {
  E.c.mobile = 'free';
  const W = REF.m; let y = 24;
  const boxes = [];
  for (const e of readingOrder(els())) {
    const d = e.box.d; const wPx = (d.w / 100) * REF.d; const hPx = (d.h / 100) * E.c.h.d;
    const w = W * 0.88;
    let h;
    if (['image', 'video', 'slideshow', 'shape'].includes(e.type)) h = w * (hPx / Math.max(1, wPx));
    else if (e.type === 'button') h = 48;
    else { const sz = e.size?.m ?? Math.max(15, Math.round((e.size?.d ?? 18) * 0.62)); if (e.type === 'text') { e.size = { ...(e.size || {}), m: sz }; } const lines = Math.max(1, Math.ceil(((e.text || '').length * sz * 0.5) / w) + ((e.text || '').match(/\n/g) || []).length); h = lines * sz * 1.4 + 8; }
    boxes.push([e, y, h, e.type === 'button' ? Math.min(w, 220) : w]);
    if (!e.box.m?.hide) y += h + 16;
  }
  const H = Math.max(200, Math.round(y + 24));
  E.c.h.m = H;
  for (const [e, top, h, w] of boxes) { const hide = e.box.m?.hide; e.box.m = { x: r1(((W - W * 0.88) / 2 / W) * 100), y: r1((top / H) * 100), w: r1((w / W) * 100), h: r1((h / H) * 100), z: e.box.d.z ?? 1 }; if (hide) e.box.m.hide = true; }
  toast('Phones now have their own layout, starting as one column.');
  commit({ now: true });
}

function addElement(kind) {
  const zTop = Math.max(0, ...els().map((e) => box(e, false).z ?? 1)) + 1;
  const base = { text: { type: 'text', text: 'Write your text here.', tag: 'p', size: { d: 20 } }, heading: { type: 'text', text: 'A new heading', tag: 'h2', size: { d: 56 } },
    image: { type: 'image', fit: 'cover' }, video: { type: 'video', controls: true }, slideshow: { type: 'slideshow', slides: [], interval: 5, autoplay: true, arrows: true, dots: true },
    button: { type: 'button', label: 'Find out more', href: 'about.html', style: 'solid', size: { d: 13 } }, shape: { type: 'shape', fill: '#b0935a33' } }[kind];
  const dims = { text: [40, 14], heading: [55, 18], image: [30, 45], video: [40, 40], slideshow: [40, 45], button: [18, 9], shape: [20, 25] }[kind];
  // Placed in the middle, a little lower each time so new elements do not cover each other.
  const off = (els().length % 6) * 3;
  const b = { x: r1(50 - dims[0] / 2 + off), y: r1(Math.min(80, 30 + off)), w: dims[0], h: dims[1], z: zTop };
  const e = { id: newId(), ...base, box: { d: clone(b) } };
  if (free() && E.dev !== 'd') e.box[E.dev] = clone(b);
  if (E.c.tablet === 'free') e.box.t ||= clone(b);
  if (E.c.mobile === 'free') e.box.m ||= { x: 6, y: 5, w: 88, h: 12, z: zTop };
  if (els().length >= 80) return toast('80 elements at most in one section.');
  els().push(e); E.sel = [e.id];
  commit({ now: true });
  if (['image', 'video'].includes(kind) && E.opts.canMedia) pickMedia('src', kind === 'video' ? 'video' : 'image').catch(showError);
  if (kind === 'slideshow' && E.opts.canMedia) addSlides().catch(showError);
}

async function deleteSelected() {
  const s = selected(); if (!s.length || ro()) return;
  if (!(await confirmDialog(s.length > 1 ? `Delete ${s.length} elements?` : `Delete this ${EL_TYPES[s[0].type].toLowerCase()}?`, 'You can bring it back with Undo.', 'Delete'))) return;
  E.c.elements = els().filter((e) => !E.sel.includes(e.id)); E.sel = [];
  commit({ now: true });
}

function duplicate() {
  const s = selected(); if (!s.length || ro()) return;
  if (els().length + s.length > 80) return toast('80 elements at most in one section.');
  const copies = s.map((e) => { const c = clone(e); c.id = newId(); delete c.locked; for (const d of Object.keys(c.box)) { c.box[d].x = r1(c.box[d].x + 2); c.box[d].y = r1(c.box[d].y + 2); } return c; });
  els().push(...copies); E.sel = copies.map((c) => c.id);
  commit({ now: true });
}

function align(how) {
  const s = selected().filter((e) => !e.locked); if (!s.length || !free()) return;
  const bs = s.map((e) => box(e));
  const bounds = s.length > 1 ? { l: Math.min(...bs.map((b) => b.x)), t: Math.min(...bs.map((b) => b.y)), r: Math.max(...bs.map((b) => b.x + b.w)), b: Math.max(...bs.map((b) => b.y + b.h)) } : { l: 0, t: 0, r: 100, b: 100 };
  for (const b of bs) {
    if (how === 'left') b.x = bounds.l; if (how === 'right') b.x = r1(bounds.r - b.w); if (how === 'hcenter') b.x = r1((bounds.l + bounds.r) / 2 - b.w / 2);
    if (how === 'top') b.y = bounds.t; if (how === 'bottom') b.y = r1(bounds.b - b.h); if (how === 'vcenter') b.y = r1((bounds.t + bounds.b) / 2 - b.h / 2);
  }
  commit({ now: true });
}

function zOrder(how) {
  const e = selected()[0]; if (!e || !free()) return;
  const order = [...els()].sort((a, b) => (box(a).z ?? 1) - (box(b).z ?? 1));
  const i = order.indexOf(e); order.splice(i, 1);
  const j = how === 'front' ? order.length : how === 'back' ? 0 : how === 'up' ? Math.min(order.length, i + 1) : Math.max(0, i - 1);
  order.splice(j, 0, e);
  order.forEach((x, k) => { box(x).z = k + 1; });
  commit({ now: true });
}

// ------------------------------------------------------------------ media --
async function pickMedia(k, kind) {
  const e = selected()[0]; if (!e) return;
  const { pickAndUpload } = await import('../editor/media.js');
  const res = await pickAndUpload(kind === 'video' ? 'video/*' : 'image/*', { section: 'design' });
  const r = res[0]; if (!r) return;
  const local = (u) => (u && u.startsWith(location.origin + '/') ? u.slice(location.origin.length) : u);
  e[k] = local(r.url);
  if (kind === 'image' && k === 'src' && r.alt && !e.alt) e.alt = r.alt;
  if (kind === 'video' && r.poster && !e.poster) e.poster = local(r.poster);
  commit({ now: true });
}

async function addSlides() {
  const e = selected()[0]; if (!e) return;
  const { pickAndUpload } = await import('../editor/media.js');
  const res = await pickAndUpload('image/*', { section: 'design', multiple: true });
  const local = (u) => (u && u.startsWith(location.origin + '/') ? u.slice(location.origin.length) : u);
  e.slides = [...(e.slides || []), ...res.map((r) => ({ src: local(r.url), ...(r.alt ? { alt: r.alt } : {}) }))].slice(0, 12);
  commit({ now: true });
}

// ------------------------------------------------------------------- links --
/** Choose where a button or picture goes: the website's own pages as a tree, or a checked outside link. */
async function chooseLink(current) {
  const nav = await getNav().catch(() => []);
  const tree = `<ul class="dce-tree"><li><strong>Main pages</strong><ul>${PAGES.map(([h, l]) => `<li><button type="button" data-href="${esc(h)}" class="${h === current ? 'is-on' : ''}">${esc(l)}</button><small class="muted">${esc(h)}</small></li>`).join('')}</ul></li>
    ${(nav || []).map((n) => `<li>${n.href ? `<button type="button" data-href="${esc(n.href)}" class="${n.href === current ? 'is-on' : ''}"><strong>${esc(n.label)}</strong></button>` : `<strong>${esc(n.label)}</strong>`}
      ${n.children?.length ? `<ul>${n.children.map((c) => `<li><button type="button" data-href="${esc(c.href)}" class="${c.href === current ? 'is-on' : ''}">${esc(c.label)}</button><small class="muted">${esc(c.href)}</small></li>`).join('')}</ul>` : ''}</li>`).join('')}</ul>`;
  let picked = current || '';
  const p = dialog({
    title: 'Where should it go?',
    body: `<p class="small muted">Choose a page of the website from its structure, or type an outside address.</p>
      <div class="dce-tree-box">${tree}</div>
      <div class="field mt-1"><label for="lk">Or an outside link (https://…), an email (mailto:…) or a phone number (tel:…)</label><input id="lk" data-lk value="${esc(/^(https:|mailto:|tel:)/.test(current || '') ? current : '')}" placeholder="https://example.org/page"></div>
      <p class="small" data-lkmsg></p><p class="small">Chosen: <code data-lkcur>${esc(picked || 'nothing yet')}</code> <a data-lkprev target="_blank" rel="noopener" class="link small" ${picked ? `href="${esc(/^(mailto:|tel:)/.test(picked) ? picked : url(picked))}"` : 'hidden'}>Preview ↗</a></p>`,
    actions: [{ label: 'Cancel', value: null, ghost: true }, { label: 'Use this link', validate: (d) => { if (!picked) { $('[data-lkmsg]', d).textContent = 'Choose a page or type a link first.'; return false; } return true; }, collect: () => picked }],
  });
  const d = $$('dialog.modal').at(-1);
  const show = () => { $('[data-lkcur]', d).textContent = picked || 'nothing yet'; const a = $('[data-lkprev]', d); a.hidden = !picked; if (picked) a.href = /^(mailto:|tel:)/.test(picked) ? picked : url(picked); };
  d.addEventListener('click', (ev) => { const b = ev.target.closest('[data-href]'); if (!b) return; picked = b.dataset.href; $$('[data-href]', d).forEach((x) => x.classList.toggle('is-on', x === b)); $('[data-lk]', d).value = ''; $('[data-lkmsg]', d).textContent = ''; show(); });
  $('[data-lk]', d).addEventListener('input', (ev) => {
    const v = ev.target.value.trim(); const msg = $('[data-lkmsg]', d);
    if (!v) { msg.textContent = ''; return; }
    const ok = checkLink(v);
    msg.textContent = ok === true ? 'This link looks right. Use Preview to check the page opens.' : ok;
    msg.className = `small ${ok === true ? '' : 'field-error'}`;
    if (ok === true) { picked = v; $$('[data-href]', d).forEach((x) => x.classList.remove('is-on')); show(); }
  });
  return p;
}

/** An outside link: https with a real host name, mailto: with an address, tel: with digits. True or a message. */
export function checkLink(v) {
  if (/^mailto:/i.test(v)) return /^mailto:[^\s@"'<>()\\]+@[^\s@"'<>()\\]+\.[a-z]{2,}$/i.test(v) ? true : 'Write the email address like mailto:name@example.org';
  if (/^tel:/i.test(v)) return /^tel:\+?[0-9 ()-]{6,30}$/.test(v) ? true : 'Write the phone number like tel:+91 98765 43210';
  if (!/^https:\/\//i.test(v)) return /^http:\/\//i.test(v) ? 'Use the secure address (https://).' : 'An outside link starts with https://';
  try {
    const u = new URL(v);
    if (!/^[a-z0-9.-]+\.[a-z]{2,}$/i.test(u.hostname) || u.username || u.password || u.port) return 'This is not a valid web address.';
    if (!safeUrl(v)) return 'This address has characters that cannot be used (spaces, quotes or brackets).';
    return true;
  } catch { return 'This is not a valid web address.'; }
}

// --------------------------------------------------------------- pointer --
function wire(root) {
  root.addEventListener('click', async (ev) => {
    const t = ev.target;
    try {
      if (t.closest('[data-done]')) return close();
      const dv = t.closest('[data-dev]'); if (dv) { E.dev = dv.dataset.dev; return render(); }
      if (t.closest('[data-undo]')) return undo('undo');
      if (t.closest('[data-redo]')) return undo('redo');
      if (ro()) { const ly = t.closest('[data-layer]'); if (ly) { E.sel = [ly.dataset.layer]; render(); } return; }
      const add = t.closest('[data-add]'); if (add) return addElement(add.dataset.add);
      if (t.closest('[data-dup]')) return duplicate();
      if (t.closest('[data-del]')) return deleteSelected();
      const al = t.closest('[data-align]'); if (al) return align(al.dataset.align);
      const z = t.closest('[data-z]'); if (z) return zOrder(z.dataset.z);
      const ly = t.closest('[data-layer]'); if (ly) { E.sel = ev.shiftKey ? toggle(E.sel, ly.dataset.layer) : [ly.dataset.layer]; return render(); }
      const pk = t.closest('[data-pick]'); if (pk) return pickMedia(pk.dataset.pick, pk.dataset.kind);
      const un = t.closest('[data-unset]'); if (un) { const e = selected()[0]; delete e[un.dataset.unset]; if (un.dataset.unset === 'href') delete e.new_tab; return commit({ now: true }); }
      if (t.closest('[data-slides-add]')) return addSlides();
      const srm = t.closest('[data-slide-rm]'); if (srm) { selected()[0].slides.splice(+srm.dataset.slideRm, 1); return commit({ now: true }); }
      const smv = t.closest('[data-slide-mv]'); if (smv) { const [i, d] = smv.dataset.slideMv.split(':').map(Number); const sl = selected()[0].slides; sl.splice(i + d, 0, sl.splice(i, 1)[0]); return commit({ now: true }); }
      if (t.closest('[data-link]')) { const e = selected()[0]; const h = await chooseLink(e.href); if (h) { e.href = h; commit({ now: true }); } return; }
      const cb = t.closest('[data-colour]');
      if (cb) {
        const e = selected()[0]; const k = cb.dataset.colour; const before = e[k];
        const picked = await openColorPicker(cb, before, { onChange: (c) => { e[k] = c; css(); } });
        if (picked === null) { if (before === undefined) delete e[k]; else e[k] = before; } else if (picked) e[k] = picked; else delete e[k];
        return commit({ now: true });
      }
    } catch (err) { showError(err); }
  });
  root.addEventListener('input', (ev) => {
    const el = ev.target; if (ro()) return;
    const sa = el.dataset.slideAlt; if (sa !== undefined) { selected()[0].slides[+sa].alt = el.value || undefined; if (!el.value) delete selected()[0].slides[+sa].alt; return commit({ redraw: false, panel: false }); }
    const k = el.dataset.f; if (!k) return;
    let v;
    if (el.type === 'checkbox') v = el.checked || undefined;
    else if (el.dataset.num !== undefined) { v = el.value === '' ? undefined : +el.value; }
    else if (el.dataset.url !== undefined) { v = el.value.trim() || undefined; if (v && !safeUrl(v)) { el.setCustomValidity('Use an https:// address or a path inside the website'); el.reportValidity(); return; } el.setCustomValidity(''); }
    else if (k === 'weight') v = el.value ? +el.value : undefined;
    else v = el.value === '' ? undefined : el.value;
    if (k === 'text' && !v) v = ' ';
    setField(k, v);
  });
  root.addEventListener('change', (ev) => { if (ev.target.tagName === 'SELECT' || ev.target.type === 'checkbox') drawPanel(); });

  // Moving and resizing (mouse, pen or one finger); two fingers on a chosen element make it larger or smaller.
  const stage = $('[data-stage]', root);
  let drag = null;
  const pts = new Map();
  const gap = () => { const [a, b] = [...pts.values()]; return Math.hypot(a.x - b.x, a.y - b.y) || 1; };
  stage.addEventListener('pointerdown', (ev) => {
    if (ev.pointerType === 'touch') pts.set(ev.pointerId, { x: ev.clientX, y: ev.clientY });
    if (pts.size === 2 && E.sel.length === 1 && !ro() && free() && !selected()[0]?.locked && $('[data-dc]', root)) {
      ev.preventDefault();
      const rect = $('[data-dc]', root).getBoundingClientRect();
      drag = { pinch: true, d0: gap(), rect, start: selected().map((e) => [e, { ...box(e) }]), moved: false };
      try { stage.setPointerCapture(ev.pointerId); } catch { /* the finger already lifted */ }
      return;
    }
    if (ev.button > 0) return;
    if (!$('[data-dc]', root)) return;
    const h = ev.target.closest('[data-handle]');
    const node = ev.target.closest('[data-el], [data-selbox]');
    const id = node ? (node.dataset.el || node.dataset.selbox) : null;
    if (!id) { if (!ev.shiftKey) { E.sel = []; render(); } return; }
    if (!h) {
      if (ev.shiftKey) { E.sel = toggle(E.sel, id); render(); return; }
      if (!E.sel.includes(id)) { E.sel = [id]; render(); }
    }
    if (ro() || !free()) return;
    if (selected().some((e) => e.locked)) { ev.preventDefault(); return; }   // locked: chosen, never moved
    ev.preventDefault();
    const rect = $('[data-dc]', root).getBoundingClientRect();   // after any redraw above
    if (!rect.width || !rect.height) return;
    drag = { x: ev.clientX, y: ev.clientY, rect, handle: h?.dataset.handle || null, start: selected().map((e) => [e, { ...box(e) }]), moved: false, keep: ev.shiftKey };
    stage.setPointerCapture(ev.pointerId);
  });
  stage.addEventListener('pointermove', (ev) => {
    if (pts.has(ev.pointerId)) pts.set(ev.pointerId, { x: ev.clientX, y: ev.clientY });
    if (drag?.pinch) {
      if (pts.size < 2) return;
      const k = Math.min(5, Math.max(0.2, gap() / drag.d0));
      for (const [e, b0] of drag.start) {
        const w = Math.max(1, b0.w * k); const h = Math.max(0.5, b0.h * k);
        Object.assign(box(e), { x: r1(b0.x + (b0.w - w) / 2), y: r1(b0.y + (b0.h - h) / 2), w: r1(w), h: r1(h) });
      }
      drag.moved = true; css(); moveSelBoxes();
      return;
    }
    if (!drag) return;
    const dx = ((ev.clientX - drag.x) / drag.rect.width) * 100; const dy = ((ev.clientY - drag.y) / drag.rect.height) * 100;
    if (!drag.moved && Math.abs(ev.clientX - drag.x) + Math.abs(ev.clientY - drag.y) < 3) return;
    drag.moved = true;
    if (drag.handle) resize(drag, dx, dy, ev.shiftKey); else move(drag, dx, dy);
    css(); moveSelBoxes();
  });
  const end = (ev) => {
    pts.delete(ev.pointerId);
    if (drag?.pinch && pts.size >= 2) return;
    if (!drag) return; const moved = drag.moved; drag = null; E.guides = []; moveSelBoxes(); if (moved) commit({ now: true }); };
  stage.addEventListener('pointerup', end); stage.addEventListener('pointercancel', end);
  stage.addEventListener('dblclick', (ev) => { const n = ev.target.closest('[data-el]'); if (!n) return; E.sel = [n.dataset.el]; render(); $('[data-f="text"], [data-f="label"]', root)?.focus(); });

  E.key = (ev) => {
    if (!E) return;
    const inField = ev.target.closest('input, textarea, select, [contenteditable]');
    const mod = ev.ctrlKey || ev.metaKey;
    if (mod && ev.key.toLowerCase() === 'z' && !inField) { ev.preventDefault(); ev.stopPropagation(); return undo(ev.shiftKey ? 'redo' : 'undo'); }
    if (mod && ev.key.toLowerCase() === 'y' && !inField) { ev.preventDefault(); ev.stopPropagation(); return undo('redo'); }
    if (inField || document.querySelector('dialog[open]')) return;
    if (ev.key === 'Escape') { ev.stopPropagation(); if (E.sel.length) { E.sel = []; render(); } return; }
    if (ro()) return;
    if (mod && ev.key.toLowerCase() === 'd') { ev.preventDefault(); return duplicate(); }
    if ((ev.key === 'Delete' || ev.key === 'Backspace') && E.sel.length) { ev.preventDefault(); deleteSelected(); return; }
    const arrows = { ArrowLeft: [-1, 0], ArrowRight: [1, 0], ArrowUp: [0, -1], ArrowDown: [0, 1] }[ev.key];
    if (arrows && E.sel.length && free()) {
      ev.preventDefault();
      const st = ev.shiftKey ? 2 : 0.25;
      for (const e of selected()) { if (e.locked) continue; const b = box(e); b.x = r1(b.x + arrows[0] * st); b.y = r1(b.y + arrows[1] * st); }
      css(); moveSelBoxes(); commit({ redraw: false });
    }
  };
  window.addEventListener('keydown', E.key, true);
  E.resize = () => fit();
  window.addEventListener('resize', E.resize);
}

const toggle = (list, id) => (list.includes(id) ? list.filter((x) => x !== id) : [...list, id]);

/** Snap targets: section edges and centre, and the other elements' edges and centres. */
function targets(skip) {
  const xs = [0, 50, 100]; const ys = [0, 50, 100];
  for (const e of els()) {
    if (skip.has(e.id)) continue;
    const b = box(e, false); if (b.hide) continue;
    xs.push(b.x, b.x + b.w / 2, b.x + b.w); ys.push(b.y, b.y + b.h / 2, b.y + b.h);
  }
  return { xs, ys };
}
function snap(vals, cands) {
  let best = null;
  for (const v of vals) for (const c of cands) { const d = c - v; if (Math.abs(d) <= SNAP && (!best || Math.abs(d) < Math.abs(best[0]))) best = [d, c]; }
  return best;
}

function move(drag, dx, dy) {
  const skip = new Set(drag.start.map(([e]) => e.id));
  const { xs, ys } = targets(skip);
  // The group's bounding box decides the snapping.
  const l = Math.min(...drag.start.map(([, b]) => b.x)) + dx; const t = Math.min(...drag.start.map(([, b]) => b.y)) + dy;
  const r = Math.max(...drag.start.map(([, b]) => b.x + b.w)) + dx; const btm = Math.max(...drag.start.map(([, b]) => b.y + b.h)) + dy;
  const sx = snap([l, (l + r) / 2, r], xs); const sy = snap([t, (t + btm) / 2, btm], ys);
  E.guides = [...(sx ? [['x', sx[1]]] : []), ...(sy ? [['y', sy[1]]] : [])];
  for (const [e, b0] of drag.start) { const b = box(e); b.x = r1(b0.x + dx + (sx?.[0] || 0)); b.y = r1(b0.y + dy + (sy?.[0] || 0)); }
}

function resize(drag, dx, dy, keep) {
  const [e, b0] = drag.start[0]; const b = box(e); const h = drag.handle;
  let { x, y, w, h: hh } = b0;
  if (h.includes('e')) w = b0.w + dx;
  if (h.includes('s')) hh = b0.h + dy;
  if (h.includes('w')) { x = b0.x + dx; w = b0.w - dx; }
  if (h.includes('n')) { y = b0.y + dy; hh = b0.h - dy; }
  if (keep && h.length === 2) {   // keep the shape: follow the larger change
    const ratio = b0.h / b0.w; const rect = drag.rect; const pxRatio = (b0.h * rect.height) / (b0.w * rect.width);
    if (Math.abs(w - b0.w) * rect.width > Math.abs(hh - b0.h) * rect.height) { const nh = (w * rect.width * pxRatio) / rect.height; if (h.includes('n')) y = b0.y + b0.h - nh; hh = nh; } else { const nw = (hh * rect.height) / pxRatio / rect.width; if (h.includes('w')) x = b0.x + b0.w - nw; w = nw; }
    void ratio;
  }
  const { xs, ys } = targets(new Set([e.id]));
  E.guides = [];
  if (h.includes('e')) { const s = snap([x + w], xs); if (s) { w += s[0]; E.guides.push(['x', s[1]]); } }
  if (h.includes('w')) { const s = snap([x], xs); if (s) { x += s[0]; w -= s[0]; E.guides.push(['x', s[1]]); } }
  if (h.includes('s')) { const s = snap([y + hh], ys); if (s) { hh += s[0]; E.guides.push(['y', s[1]]); } }
  if (h.includes('n')) { const s = snap([y], ys); if (s) { y += s[0]; hh -= s[0]; E.guides.push(['y', s[1]]); } }
  if (w < 1) { if (h.includes('w')) x -= 1 - w; w = 1; }
  if (hh < 0.5) { if (h.includes('n')) y -= 0.5 - hh; hh = 0.5; }
  Object.assign(b, { x: r1(x), y: r1(y), w: r1(w), h: r1(hh) });
}

function close() {
  clearTimeout(saveTimer);
  E.opts.onChange?.(clone(E.c));
  window.removeEventListener('keydown', E.key, true);
  window.removeEventListener('resize', E.resize);
  E.root.remove();
  document.body.classList.remove('dce-open');
  const done = E.opts.onClose; E = null;
  done?.();
}
