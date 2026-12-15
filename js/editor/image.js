// FILE #724 · CRDC Creative Editor: image tools (crop, adjust, background, text, shapes, retouch) · see docs/FILE-MAP.md
/* ==========================================================================
   The "Edit Image" tab. Every change is a setting in the recipe; the
   picture shown is rendered again from the untouched original each time
   (imagepipe.js), so undo, redo, reset and "compare with the original" are
   exact, and the original file is never changed.
   ========================================================================== */
import * as P from './imagepipe.js';
import { autosave } from './editor.js';
import { esc } from '../components.js';

const ASPECTS = [['free', 'Free'], ['original', 'Original'], ['1:1', '1:1'], ['4:5', '4:5'], ['3:4', '3:4'], ['2:3', '2:3'], ['3:2', '3:2'], ['4:3', '4:3'], ['16:9', '16:9'], ['9:16', '9:16']];
const BG_MODES = [['original', 'Original'], ['transparent', 'Transparent'], ['color', 'Solid colour'], ['blur', 'Blurred'], ['image', 'Custom image']];
const WM_POS = [['br', 'Bottom right'], ['bl', 'Bottom left'], ['tr', 'Top right'], ['tl', 'Top left'], ['c', 'Centre'], ['tile', 'Repeated']];
const PREVIEW_MAX = 1600;

const get = (o, p) => p.split('.').reduce((v, k) => (v == null ? v : v[k]), o);
function put(o, p, v) { const ks = p.split('.'); let c = o; ks.slice(0, -1).forEach((k) => { c = c[k]; }); c[ks.at(-1)] = v; }
function merge(base, saved) {
  const out = structuredClone(base);
  for (const [k, v] of Object.entries(saved || {})) out[k] = v && typeof v === 'object' && !Array.isArray(v) && base[k] && typeof base[k] === 'object' ? { ...base[k], ...v } : v;
  return out;
}
const slider = (k, label, min, max, step = 1, unit = '') => `<div class="ce-row"><label>${esc(label)}<output data-out="${k}"></output></label>
  <input type="range" data-k="${k}" min="${min}" max="${max}" step="${step}" data-unit="${unit}"></div>`;
const swatches = (k) => `<div class="ce-swatches">${P.SWATCHES.map((c) => `<button type="button" class="ce-sw" data-sw="${k}" data-c="${c}" style="background:${c}" aria-label="${c}"></button>`).join('')}<input type="color" data-k="${k}"></div>`;
const group = (id, title, body, open = false) => `<details class="ce-group" data-g="${id}" ${open ? 'open' : ''}><summary>${esc(title)}</summary><div class="ce-panel">${body}</div></details>`;

function scaled(img, max) {
  const f = Math.min(1, max / Math.max(img.naturalWidth || img.width, img.naturalHeight || img.height));
  if (f >= 1) return img;
  const c = P.canvas((img.naturalWidth || img.width) * f, (img.naturalHeight || img.height) * f);
  const g = c.getContext('2d'); g.imageSmoothingQuality = 'high'; g.drawImage(img, 0, 0, c.width, c.height);
  return c;
}

export async function mount({ d, side, stage, bar, item, key }) {
  const img = await P.loadImage(item.file || item.src);
  const base = scaled(img, PREVIEW_MAX);
  const fullW = img.naturalWidth, fullH = img.naturalHeight;
  let r = item.recipe ? merge(P.blankRecipe(), item.recipe) : P.blankRecipe();
  let bgImage = null;
  const undo = []; const redo = [];
  let last = JSON.stringify(r);
  let mode = 'view';           // view | crop | retouch
  let selected = -1;
  let zoom = 0;                // 0 = fit
  let compare = false;
  let cropBox = null;          // working crop {x,y,w,h} on the rotated image, in crop mode
  let raf = 0; let quick = false;
  let pendingSize = null;

  /* ------------------------------------------------------------ DOM -- */
  const sideEl = document.createElement('div');
  const stageEl = document.createElement('div'); stageEl.style.display = 'contents';
  const barEl = document.createElement('div'); barEl.style.display = 'contents';
  sideEl.innerHTML = `
    <div data-restore></div>
    ${group('crop', 'Crop, rotate & size', `
      <div class="ce-chips" data-aspects>${ASPECTS.map(([k, l]) => `<button type="button" class="ce-chip" data-aspect="${k}">${l}</button>`).join('')}</div>
      <div class="ce-three"><input type="number" min="1" data-cw placeholder="Width"><span>×</span><input type="number" min="1" data-ch placeholder="Height"></div>
      <button type="button" class="ce-chip" data-custom-aspect>Use these proportions</button>
      <div class="ce-chips"><button type="button" class="ce-chip" data-crop-mode>Crop…</button><button type="button" class="ce-chip" data-crop-apply hidden>Apply crop</button><button type="button" class="ce-chip" data-crop-reset>Remove crop</button></div>
      <p class="ce-sub">Rotate & flip</p>
      <div class="ce-chips"><button type="button" class="ce-chip" data-rot="-90">↺ Left</button><button type="button" class="ce-chip" data-rot="90">↻ Right</button>
        <button type="button" class="ce-chip" data-flip="flipH">⇋ Flip horizontal</button><button type="button" class="ce-chip" data-flip="flipV">⇵ Flip vertical</button></div>
      ${slider('straighten', 'Straighten', -45, 45, 0.5, '°')}
      <p class="ce-sub">Final size (pixels)</p>
      <div class="ce-three"><input type="number" min="16" max="8000" data-rw placeholder="Width"><span>×</span><input type="number" min="16" max="8000" data-rh placeholder="Height"></div>
      <label class="ce-check"><input type="checkbox" data-rlock checked> Keep proportions</label>
      <p class="ce-note" data-size></p>`, true)}
    ${group('light', 'Light & colour', P.ADJUST.map(([k, l]) => slider(`adjust.${k}`, l, -100, 100)).join(''))}
    ${group('effects', 'Effects & filters', `
      <div class="ce-chips">${P.FILTERS.map(([k, l]) => `<button type="button" class="ce-chip" data-filter="${k}">${l}</button>`).join('')}</div>
      ${slider('effects.blur', 'Blur whole image', 0, 100)}${slider('effects.vignette', 'Vignette', 0, 100)}
      <label class="ce-check"><input type="checkbox" data-k="effects.grayscale"> Greyscale</label>
      <label class="ce-check"><input type="checkbox" data-k="effects.bw"> Black & white (high contrast)</label>`)}
    ${group('bg', 'Background', `
      <div class="ce-chips">${BG_MODES.map(([k, l]) => `<button type="button" class="ce-chip" data-bg="${k}">${l}</button>`).join('')}</div>
      <div data-bg-color><p class="ce-sub">Colour</p>${swatches('background.color')}</div>
      <div data-bg-blur>${slider('background.blur', 'Background blur', 2, 60)}</div>
      <div data-bg-image><button type="button" class="ce-chip" data-bg-pick>Choose background image…</button></div>
      <div data-bg-mask>${slider('background.tolerance', 'Background detection', 4, 60)}${slider('background.feather', 'Edge softness', 0, 10)}</div>
      <p class="ce-note">The background is found from the colour around the edges, so this works best when the subject stands on a plain or even background (studio photos, documents, objects on a table).</p>`)}
    ${group('layers', 'Text & shapes', `
      <div class="ce-chips"><button type="button" class="ce-chip" data-add="text">+ Text</button><button type="button" class="ce-chip" data-add="rect">+ Rectangle</button>
        <button type="button" class="ce-chip" data-add="ellipse">+ Ellipse</button><button type="button" class="ce-chip" data-add="line">+ Line</button></div>
      <div data-layer-props></div>
      <p class="ce-note">Click an item on the picture to select it, then drag to move it.</p>`)}
    ${group('frame', 'Border, watermark & opacity', `
      ${slider('border.width', 'Border', 0, 15, 0.5, '%')}${swatches('border.color')}
      <p class="ce-sub">Watermark</p>
      <input type="text" data-k="watermark.text" maxlength="80" placeholder="e.g. © CRDC">
      <select data-k="watermark.position">${WM_POS.map(([k, l]) => `<option value="${k}">${l}</option>`).join('')}</select>
      ${slider('watermark.opacity', 'Watermark opacity', 5, 100)}${slider('watermark.size', 'Watermark size', 1, 15, 0.5)}
      <p class="ce-sub">Whole image</p>${slider('opacity', 'Opacity', 5, 100, 1, '%')}`)}
    ${group('retouch', 'Basic retouch', `
      <button type="button" class="ce-chip" data-retouch>Spot-heal brush</button>
      ${slider('_brush', 'Brush size', 1, 12, 0.5)}
      <div class="ce-chips"><button type="button" class="ce-chip" data-retouch-undo>Remove last spot</button><button type="button" class="ce-chip" data-retouch-clear>Clear all</button></div>
      <p class="ce-note">Click small marks, dust or spots to blend them into their surroundings.</p>`)}
  `;
  stageEl.innerHTML = '<div class="ce-canvas-wrap" data-wrap><canvas data-cv></canvas><div class="ce-crop" data-crop hidden><span class="ce-h" data-h="nw"></span><span class="ce-h" data-h="ne"></span><span class="ce-h" data-h="sw"></span><span class="ce-h" data-h="se"></span></div></div>';
  barEl.innerHTML = `
    <button type="button" class="ce-ib" data-b="undo" title="Undo (Ctrl+Z)">↶ Undo</button><button type="button" class="ce-ib" data-b="redo" title="Redo (Ctrl+Shift+Z)">↷ Redo</button>
    <button type="button" class="ce-ib" data-b="reset" title="Back to the original">Reset</button><span class="sep"></span>
    <button type="button" class="ce-ib" data-b="compare" aria-pressed="false" title="Original and edited side by side">Compare</button><span class="sep"></span>
    <button type="button" class="ce-ib" data-b="zout" title="Zoom out">−</button><span class="ce-zoom" data-zoom>Fit</span><button type="button" class="ce-ib" data-b="zin" title="Zoom in">+</button>
    <button type="button" class="ce-ib" data-b="fit">Fit</button><button type="button" class="ce-ib" data-b="z100">100%</button><span class="sep"></span>
    <button type="button" class="ce-ib" data-b="full" title="Full screen">⛶ Full screen</button>`;

  const $ = (s, el = sideEl) => el.querySelector(s);
  const $$ = (s, el = sideEl) => [...el.querySelectorAll(s)];
  const cv = $('[data-cv]', stageEl); const wrap = $('[data-wrap]', stageEl); const cropEl = $('[data-crop]', stageEl);
  let brush = 3;

  function attach() { side.replaceChildren(sideEl); stage.replaceChildren(stageEl); bar.replaceChildren(barEl); schedule(); }
  attach();

  /* ---------------------------------------------------- restore draft -- */
  const saved = autosave.read(key);
  if (saved?.v && JSON.stringify(saved.v) !== last && P.isEdited(saved.v)) {
    const box = $('[data-restore]');
    box.innerHTML = `<div class="ce-banner">Unsaved edits of this file from ${esc(new Date(saved.at).toLocaleString())} were found.<div class="ce-chips"><button type="button" class="ce-chip" data-restore-yes>Restore them</button><button type="button" class="ce-chip" data-restore-no>Start again</button></div></div>`;
    box.onclick = (e) => {
      if (e.target.closest('[data-restore-yes]')) { r = merge(P.blankRecipe(), saved.v); commit(); sync(); }
      if (e.target.closest('[data-restore-yes],[data-restore-no]')) box.innerHTML = '';
    };
  }

  /* -------------------------------------------------- state & history -- */
  function commit() {
    const now = JSON.stringify(r);
    if (now === last) return;
    undo.push(last); redo.length = 0; last = now;
    autosave.write(key, r);
    sync(); schedule();
  }
  function restore(json) { r = JSON.parse(json); last = json; selected = Math.min(selected, r.overlays.length - 1); autosave.write(key, r); sync(); schedule(); }

  /** Put the recipe values into the controls. */
  function sync() {
    $$('[data-k]').forEach((el) => {
      const v = get(r, el.dataset.k);
      if (el.type === 'checkbox') el.checked = !!v; else if (v != null) el.value = v;
      const o = $(`[data-out="${CSS.escape(el.dataset.k)}"]`); if (o) o.textContent = `${v}${el.dataset.unit || ''}`;
    });
    $('[data-k="_brush"]').value = brush; $('[data-out="_brush"]').textContent = brush;
    $$('[data-aspect]').forEach((b) => b.setAttribute('aria-pressed', String(b.dataset.aspect === r.aspect)));
    $$('[data-filter]').forEach((b) => b.setAttribute('aria-pressed', String(b.dataset.filter === r.effects.filter)));
    $$('[data-bg]').forEach((b) => b.setAttribute('aria-pressed', String(b.dataset.bg === r.background.mode)));
    $$('[data-sw]').forEach((b) => b.setAttribute('aria-pressed', String(get(r, b.dataset.sw) === b.dataset.c)));
    $('[data-bg-color]').hidden = r.background.mode !== 'color';
    $('[data-bg-blur]').hidden = r.background.mode !== 'blur';
    $('[data-bg-image]').hidden = r.background.mode !== 'image';
    $('[data-bg-mask]').hidden = r.background.mode === 'original';
    $('[data-crop-mode]').setAttribute('aria-pressed', String(mode === 'crop'));
    $('[data-crop-apply]').hidden = mode !== 'crop';
    $('[data-retouch]').setAttribute('aria-pressed', String(mode === 'retouch'));
    const cs = P.croppedSize(img, r);
    $('[data-rw]').value = r.resize?.w || ''; $('[data-rh]').value = r.resize?.h || '';
    $('[data-rw]').placeholder = cs.w; $('[data-rh]').placeholder = cs.h;
    $('[data-size]').textContent = `Original ${fullW} × ${fullH}px · after crop ${cs.w} × ${cs.h}px${r.resize ? ` · saved at ${r.resize.w} × ${r.resize.h}px` : ''}`;
    $('[data-b=undo]', barEl).disabled = !undo.length; $('[data-b=redo]', barEl).disabled = !redo.length;
    layerProps();
  }

  /* --------------------------------------------------------- render -- */
  function schedule(fast = false) { quick = quick || fast; if (raf) return; raf = requestAnimationFrame(draw); }
  function draw() {
    raf = 0;
    const max = quick ? 900 : PREVIEW_MAX; quick = false;
    let out;
    if (mode === 'crop') out = P.render(base, { ...r, crop: null }, { maxSide: max, stage: 'geometry' });
    else out = P.render(base, r, { maxSide: max, bgImage, selected });
    if (compare && mode !== 'crop') {
      stage.classList.remove('zoomed');
      stageEl.innerHTML = '<div class="ce-compare"><figure><canvas data-a></canvas><figcaption>Original</figcaption></figure><figure><canvas data-b></canvas><figcaption>Edited</figcaption></figure></div>';
      const a = $('[data-a]', stageEl), b = $('[data-b]', stageEl);
      a.width = base.width; a.height = base.height; a.getContext('2d').drawImage(base, 0, 0);
      b.width = out.width; b.height = out.height; b.getContext('2d').drawImage(out, 0, 0);
      return;
    }
    if (!stageEl.contains(wrap)) stageEl.replaceChildren(wrap);
    cv.width = out.width; cv.height = out.height;
    cv.getContext('2d').drawImage(out, 0, 0);
    applyZoom();
    if (mode === 'crop') placeCrop();
  }
  function applyZoom() {
    stage.classList.toggle('zoomed', zoom > 0);
    if (zoom > 0) { cv.style.width = `${Math.round(cv.width * zoom)}px`; cv.style.height = 'auto'; } else { cv.style.width = ''; cv.style.height = ''; }
    $('[data-zoom]', barEl).textContent = zoom ? `${Math.round(zoom * 100 * (P.croppedSize(base, r).w / P.croppedSize(img, r).w))}%` : 'Fit';
  }

  /* ----------------------------------------------------------- crop -- */
  function aspectRatio() {
    if (r.aspect === 'free') return 0;
    const g = P.render(base, { ...r, crop: null }, { maxSide: 200, stage: 'geometry' });
    if (r.aspect === 'original') return 0;
    const [a, b] = r.aspect.split(':').map(Number);
    return a && b ? (a / b) / (g.width / g.height) : 0;   // ratio in normalised units
  }
  function fitAspect(box) {
    const k = aspectRatio(); if (!k) return box;
    let { x, y, w, h } = box;
    if (w / h > k) { const nw = h * k; x += (w - nw) / 2; w = nw; } else { const nh = w / k; y += (h - nh) / 2; h = nh; }
    return { x, y, w, h };
  }
  function enterCrop() {
    mode = 'crop'; selected = -1;
    cropBox = fitAspect(r.crop ? { ...r.crop } : { x: 0.05, y: 0.05, w: 0.9, h: 0.9 });
    cropEl.hidden = false; sync(); schedule();
  }
  function leaveCrop(apply) {
    if (apply && cropBox) { r.crop = cropBox.w > 0.995 && cropBox.h > 0.995 ? null : cropBox; r.resize = null; }
    mode = 'view'; cropBox = null; cropEl.hidden = true;
    if (apply) commit(); else { sync(); schedule(); }
  }
  function placeCrop() {
    const b = cropBox; if (!b) return;
    Object.assign(cropEl.style, { left: `${b.x * 100}%`, top: `${b.y * 100}%`, width: `${b.w * 100}%`, height: `${b.h * 100}%` });
  }
  let drag = null;
  cropEl.addEventListener('pointerdown', (e) => {
    e.preventDefault(); cropEl.setPointerCapture(e.pointerId);
    drag = { h: e.target.dataset.h || 'move', x: e.clientX, y: e.clientY, box: { ...cropBox }, rect: cv.getBoundingClientRect() };
  });
  cropEl.addEventListener('pointermove', (e) => {
    if (!drag) return;
    const dx = (e.clientX - drag.x) / drag.rect.width, dy = (e.clientY - drag.y) / drag.rect.height;
    let { x, y, w, h } = drag.box;
    const k = aspectRatio();
    if (drag.h === 'move') { x = Math.min(1 - w, Math.max(0, x + dx)); y = Math.min(1 - h, Math.max(0, y + dy)); }
    else {
      const west = drag.h.includes('w'), north = drag.h.includes('n');
      let nw = Math.max(0.03, west ? w - dx : w + dx); let nh = Math.max(0.03, north ? h - dy : h + dy);
      if (k) { if (Math.abs(dx) > Math.abs(dy)) nh = nw / k; else nw = nh * k; }
      nw = Math.min(nw, west ? x + w : 1 - x); nh = Math.min(nh, north ? y + h : 1 - y);
      if (k) { if (nw / nh > k) nw = nh * k; else nh = nw / k; }
      if (west) x = x + w - nw; if (north) y = y + h - nh;
      w = nw; h = nh;
    }
    cropBox = { x, y, w, h }; placeCrop();
  });
  cropEl.addEventListener('pointerup', () => { drag = null; });

  /* ------------------------------------------------- layers on canvas -- */
  const ptr = (e) => { const b = cv.getBoundingClientRect(); return { x: (e.clientX - b.left) / b.width, y: (e.clientY - b.top) / b.height }; };
  let move = null;
  cv.addEventListener('pointerdown', (e) => {
    if (mode === 'crop') return;
    const p = ptr(e);
    if (mode === 'retouch') { r.retouch.push({ x: +p.x.toFixed(4), y: +p.y.toFixed(4), r: brush / 100 }); commit(); return; }
    const g = cv.getContext('2d');
    let hit = -1;
    for (let i = r.overlays.length - 1; i >= 0; i--) {
      const b = P.overlayBox(g, cv.width, cv.height, r.overlays[i]);
      const px = p.x * cv.width, py = p.y * cv.height;
      if (px >= b.x - 6 && px <= b.x + b.w + 6 && py >= b.y - 6 && py <= b.y + b.h + 6) { hit = i; break; }
    }
    selected = hit; sync(); schedule();
    if (hit >= 0) { cv.setPointerCapture(e.pointerId); const o = r.overlays[hit]; move = { p, ox: o.x, oy: o.y }; }
  });
  cv.addEventListener('pointermove', (e) => {
    if (!move || selected < 0) return;
    const p = ptr(e); const o = r.overlays[selected];
    o.x = +(move.ox + p.x - move.p.x).toFixed(4); o.y = +(move.oy + p.y - move.p.y).toFixed(4); schedule(true);
  });
  cv.addEventListener('pointerup', () => { if (move) { move = null; commit(); } });

  function layerProps() {
    const box = $('[data-layer-props]');
    const o = r.overlays[selected];
    if (!o) { box.innerHTML = r.overlays.length ? '<p class="ce-note">Nothing selected.</p>' : ''; return; }
    if (box.dataset.for === `${selected}:${o.type}` && box.contains(document.activeElement)) return;   // keep focus while typing
    box.dataset.for = `${selected}:${o.type}`;
    const L = `overlays.${selected}`;
    box.innerHTML = (o.type === 'text' ? `
      <p class="ce-sub">Text</p><textarea data-k="${L}.text" rows="2">${esc(o.text)}</textarea>
      <select data-k="${L}.font">${P.FONTS.map(([k, l]) => `<option value="${k}">${l}</option>`).join('')}</select>
      ${slider(`${L}.size`, 'Size', 1, 30, 0.5)}
      <div class="ce-two"><select data-k="${L}.weight"><option value="300">Light</option><option value="400">Regular</option><option value="600">Bold</option></select>
        <select data-k="${L}.align"><option value="left">Left</option><option value="center">Centre</option><option value="right">Right</option></select></div>
      <label class="ce-check"><input type="checkbox" data-k="${L}.italic"> Italic</label>
      <p class="ce-sub">Colour</p>${swatches(`${L}.color`)}
      <label class="ce-check"><input type="checkbox" data-textbg ${o.bg ? 'checked' : ''}> Background band</label>` : `
      <p class="ce-sub">Line colour</p>${swatches(`${L}.color`)}
      ${slider(`${L}.stroke`, 'Line width', 0, 5, 0.1)}
      ${o.type !== 'line' ? `<label class="ce-check"><input type="checkbox" data-fill ${o.fill ? 'checked' : ''}> Filled</label>` : ''}`)
      + `${slider(`${L}.opacity`, 'Opacity', 5, 100)}
      <div class="ce-chips"><button type="button" class="ce-chip" data-layer="up">Bring forward</button><button type="button" class="ce-chip" data-layer="down">Send back</button><button type="button" class="ce-chip" data-layer="del">Delete</button></div>`;
    $$('[data-k]', box).forEach((el) => {
      const v = get(r, el.dataset.k);
      if (el.type === 'checkbox') el.checked = !!v; else if (v != null) el.value = v;
      const out = $(`[data-out="${CSS.escape(el.dataset.k)}"]`, box); if (out) out.textContent = v;
    });
    $$('[data-sw]', box).forEach((b) => b.setAttribute('aria-pressed', String(get(r, b.dataset.sw) === b.dataset.c)));
  }

  /* ---------------------------------------------------------- inputs -- */
  sideEl.addEventListener('input', (e) => {
    const k = e.target.dataset.k; if (!k) return;
    if (k === '_brush') { brush = +e.target.value; $('[data-out="_brush"]').textContent = brush; return; }
    const v = e.target.type === 'checkbox' ? e.target.checked : e.target.type === 'range' || e.target.type === 'number' ? +e.target.value : e.target.value;
    put(r, k, v);
    const o = sideEl.querySelector(`[data-out="${CSS.escape(k)}"]`); if (o) o.textContent = `${v}${e.target.dataset.unit || ''}`;
    schedule(e.target.type === 'range');
  });
  sideEl.addEventListener('change', (e) => {
    if (e.target.dataset.k === '_brush') return;
    if (e.target.matches('[data-rw],[data-rh]')) {
      const cs = P.croppedSize(img, r); const lock = $('[data-rlock]').checked;
      let w = +$('[data-rw]').value || 0, h = +$('[data-rh]').value || 0;
      if (lock && e.target.matches('[data-rw]') && w) h = Math.round(w * cs.h / cs.w);
      if (lock && e.target.matches('[data-rh]') && h) w = Math.round(h * cs.w / cs.h);
      r.resize = w && h ? { w: Math.min(8000, w), h: Math.min(8000, h) } : null;
    }
    if (e.target.matches('[data-textbg]')) r.overlays[selected].bg = e.target.checked ? 'rgba(13,21,48,.65)' : null;
    if (e.target.matches('[data-fill]')) r.overlays[selected].fill = e.target.checked ? (r.overlays[selected].color || '#ffffff') : null;
    commit();
  });
  sideEl.addEventListener('click', async (e) => {
    const t = e.target.closest('button'); if (!t) return;
    const ds = t.dataset;
    if (ds.aspect) {
      r.aspect = ds.aspect;
      if (mode !== 'crop') enterCrop(); else { cropBox = fitAspect(cropBox); sync(); placeCrop(); }
      return;
    }
    if ('customAspect' in ds) {
      const w = +$('[data-cw]').value, h = +$('[data-ch]').value;
      if (w > 0 && h > 0) { r.aspect = `${w}:${h}`; if (mode !== 'crop') enterCrop(); else { cropBox = fitAspect(cropBox); placeCrop(); } r.resize = null; pendingSize = { w, h }; }
      return;
    }
    if ('cropMode' in ds) return mode === 'crop' ? leaveCrop(false) : enterCrop();
    if ('cropApply' in ds) { leaveCrop(true); if (pendingSize) { r.resize = { ...pendingSize }; pendingSize = null; commit(); } return; }
    if ('cropReset' in ds) { if (mode === 'crop') leaveCrop(false); r.crop = null; r.aspect = 'free'; r.resize = null; return commit(); }
    if (ds.rot) { r.rotate = (((r.rotate + +ds.rot) % 360) + 360) % 360; r.crop = null; r.resize = null; return commit(); }
    if (ds.flip) { r[ds.flip] = !r[ds.flip]; return commit(); }
    if (ds.filter) { r.effects.filter = ds.filter; return commit(); }
    if (ds.bg) { r.background.mode = ds.bg; if (ds.bg === 'image' && !bgImage) await pickBg(); return commit(); }
    if ('bgPick' in ds) { await pickBg(); return commit(); }
    if (ds.sw) { put(r, ds.sw, ds.c); if (/overlays\.\d+\.color$/.test(ds.sw) && r.overlays[selected]?.fill) r.overlays[selected].fill = ds.c; return commit(); }
    if (ds.add) {
      const o = ds.add === 'text'
        ? { type: 'text', text: 'Your text', x: 0.5, y: 0.5, size: 6, font: 'display', color: '#ffffff', weight: 400, align: 'center', opacity: 100 }
        : { type: ds.add, x: 0.3, y: 0.3, w: 0.4, h: ds.add === 'line' ? 0 : 0.3, color: '#b0935a', stroke: 0.6, fill: null, opacity: 100 };
      r.overlays.push(o); selected = r.overlays.length - 1; if (mode !== 'view') leaveCrop(false);
      return commit();
    }
    if (ds.layer && selected >= 0) {
      const o = r.overlays[selected];
      if (ds.layer === 'del') { r.overlays.splice(selected, 1); selected = -1; }
      if (ds.layer === 'up' && selected < r.overlays.length - 1) { r.overlays.splice(selected, 1); r.overlays.splice(++selected, 0, o); }
      if (ds.layer === 'down' && selected > 0) { r.overlays.splice(selected, 1); r.overlays.splice(--selected, 0, o); }
      $('[data-layer-props]').dataset.for = '';
      return commit();
    }
    if ('retouch' in ds) { if (mode === 'crop') leaveCrop(false); mode = mode === 'retouch' ? 'view' : 'retouch'; cv.style.cursor = mode === 'retouch' ? 'crosshair' : ''; return sync(); }
    if ('retouchUndo' in ds) { r.retouch.pop(); return commit(); }
    if ('retouchClear' in ds) { r.retouch = []; return commit(); }
  });

  async function pickBg() {
    const f = await new Promise((res) => { const i = document.createElement('input'); i.type = 'file'; i.accept = 'image/*'; i.onchange = () => res(i.files[0]); i.click(); });
    if (!f) return;
    bgImage = await P.loadImage(f); r.background.image = f.name;
  }

  /* ------------------------------------------------------ bottom bar -- */
  barEl.addEventListener('click', (e) => {
    const b = e.target.closest('[data-b]')?.dataset.b; if (!b) return;
    if (b === 'undo' && undo.length) { redo.push(last); restore(undo.pop()); }
    if (b === 'redo' && redo.length) { undo.push(last); restore(redo.pop()); }
    if (b === 'reset') { if (mode === 'crop') leaveCrop(false); r = P.blankRecipe(); bgImage = null; selected = -1; commit(); }
    if (b === 'compare') { compare = !compare; e.target.setAttribute('aria-pressed', String(compare)); if (!compare) stageEl.replaceChildren(wrap); schedule(); }
    if (b === 'zin' || b === 'zout' || b === 'z100' || b === 'fit') {
      const fitScale = cv.getBoundingClientRect().width / cv.width || 1;
      const cur = zoom || fitScale;
      zoom = b === 'fit' ? 0 : b === 'z100' ? (P.croppedSize(img, r).w / cv.width) : Math.min(8, Math.max(0.1, cur * (b === 'zin' ? 1.25 : 0.8)));
      applyZoom();
    }
    if (b === 'full') { if (document.fullscreenElement) document.exitFullscreen(); else d.requestFullscreen?.().catch(() => {}); }
  });
  const keys = (e) => {
    if (!d.open || !stage.contains(stageEl) || e.target.closest('input, textarea, select')) return;
    if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'z') { e.preventDefault(); $(`[data-b=${e.shiftKey ? 'redo' : 'undo'}]`, barEl).click(); }
    if ((e.key === 'Delete' || e.key === 'Backspace') && selected >= 0) { e.preventDefault(); r.overlays.splice(selected, 1); selected = -1; commit(); }
    if (e.key === 'Enter' && mode === 'crop') leaveCrop(true);
  };
  document.addEventListener('keydown', keys);

  sync(); schedule();

  return {
    dirty: () => P.isEdited(r),
    hide() { /* the writing tab replaced the panels; they are kept here */ },
    show: attach,
    clearAutosave: () => autosave.clear(key),
    destroy() { document.removeEventListener('keydown', keys); if (document.fullscreenElement) document.exitFullscreen().catch(() => {}); },
    async save() {
      if (mode === 'crop') leaveCrop(true);
      if (!P.isEdited(r)) return { edited: false };
      const busy = document.createElement('div'); busy.className = 'ce-busy'; busy.textContent = 'Preparing the edited image…';
      stage.appendChild(busy);
      await new Promise((res) => setTimeout(res, 30));
      try {
        const out = P.render(img, r, { bgImage });
        const blob = await P.toBlob(out, P.needsAlpha(r), 0.92);
        return { recipe: structuredClone(r), blob, width: out.width, height: out.height };
      } finally { busy.remove(); }
    },
  };
}
