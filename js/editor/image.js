// FILE #724 · CRDC Creative Editor: image tools (crop, adjust, background, text, shapes, retouch, canvas, layers, select, clone, carve, AI) · see docs/FILE-MAP.md
/* ==========================================================================
   The "Edit Image" tab. Every change is a setting in the recipe; the
   picture shown is rendered again from the untouched original each time
   (imagepipe.js), so undo, redo, reset and "compare with the original" are
   exact, and the original file is never changed.
   ========================================================================== */
import * as P from './imagepipe.js';
import { autosave } from './editor.js';
import { esc, toast } from '../components.js';
import { invoke } from '../database.js';
import { putFile, media, canMedia, chooseFiles, measure } from './media.js';

const ASPECTS = [['free', 'Free'], ['original', 'Original'], ['1:1', '1:1'], ['4:5', '4:5'], ['3:4', '3:4'], ['2:3', '2:3'], ['3:2', '3:2'], ['4:3', '4:3'], ['16:9', '16:9'], ['9:16', '9:16']];
const BG_MODES = [['original', 'Original'], ['transparent', 'Transparent'], ['color', 'Solid colour'], ['blur', 'Blurred'], ['image', 'Custom image']];
const WM_POS = [['br', 'Bottom right'], ['bl', 'Bottom left'], ['tr', 'Top right'], ['tl', 'Top left'], ['c', 'Centre'], ['tile', 'Repeated']];
const PREVIEW_MAX = 1600;
const ANCHORS = ['tl', 't', 'tr', 'l', 'c', 'r', 'bl', 'b', 'br'];
const AI_IDEAS = ['Remove the background and preserve the sculpture', 'Make the lighting softer and warmer, like a gallery', 'Remove the object in the selected area and fill it naturally',
  'Extend the background naturally to fill the whole canvas', 'Clean up dust and scratches, keep every detail of the artwork'];
const MAX_CANVAS = 12000;
const month = () => new Date().toISOString().slice(0, 7);
const safeName = (n) => String(n || 'image').toLowerCase().replace(/[^a-z0-9._-]+/g, '-').replace(/^-+/, '').slice(-60) || 'image';
const toB64 = (blob) => new Promise((res, rej) => { const f = new FileReader(); f.onload = () => res(String(f.result).split(',')[1]); f.onerror = rej; f.readAsDataURL(blob); });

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
  const assets = new Map();      // other pictures the recipe uses (image layers, replaced areas)
  const tools = { brush: 3, feather: 0, fill: '#ffffff', csize: 3, csoft: 50, copac: 100, aligned: true, depth: 50, csoftc: 40, angle: 135, cmode: 'engrave', anchor: 'c', cvunit: 'px' };
  let sel = null;                // the selection: a shape in 0..1 of the canvas (not part of the recipe)
  let selTool = 'rect';
  let draft = null;              // a selection or clone stroke being drawn
  let layerSel = -1;             // selected image layer
  let cloneSrc = null;           // clone source point, 0..1 of the canvas
  let cloneOffset = null;        // aligned clone: source - target, in 0..1 of the picture
  let carvePreview = null;       // carve settings shown before they are applied
  let ai = null;                 // AI Image Assistant status
  let aiResult = null;
  let bgImage = null;
  const undo = []; const redo = [];
  let last = JSON.stringify(r);
  let mode = 'view';           // view | crop | retouch | select | clone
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
    ${group('canvas', 'Canvas size & extension', `
      <div class="ce-three"><input type="number" min="1" data-cvw placeholder="Width"><span>×</span><input type="number" min="1" data-cvh placeholder="Height"></div>
      <div class="ce-two"><select data-k="_cvunit"><option value="px">Pixels</option><option value="pct">Percent of the picture</option></select>
        <label class="ce-check"><input type="checkbox" data-cvlock checked> Keep proportions</label></div>
      <p class="ce-sub">Where the picture sits</p>
      <div class="ce-anchor">${ANCHORS.map((a) => `<button type="button" data-anchor="${a}" aria-label="${a}"></button>`).join('')}</div>
      <div class="ce-chips"><button type="button" class="ce-chip" data-cv-apply>Apply canvas size</button></div>
      <p class="ce-sub">Extend</p>
      <div class="ce-chips"><button type="button" class="ce-chip" data-extend="all">+10% all round</button><button type="button" class="ce-chip" data-extend="w">+20% wider</button>
        <button type="button" class="ce-chip" data-extend="h">+20% taller</button><button type="button" class="ce-chip" data-extend="square">Square</button><button type="button" class="ce-chip" data-extend="reset">Fit to picture</button></div>
      <p class="ce-sub">Canvas background</p>${swatches('canvas.bg')}
      <div class="ce-chips"><button type="button" class="ce-chip" data-cvbg="transparent">Transparent</button></div>
      ${slider('baseOpacity', 'Picture opacity', 0, 100, 1, '%')}
      <p class="ce-note" data-cvsize></p>`)}
    ${group('imglayers', 'Layers', `
      <div class="ce-chips"><button type="button" class="ce-chip" data-addimg="file">+ Image from this computer</button><button type="button" class="ce-chip" data-addimg="library">+ From the Media Library</button></div>
      <ul class="ce-layers" data-layer-list></ul>
      <div data-img-props></div>
      <p class="ce-note">Click a layer on the picture to select it and drag to move it; drag the gold corner to resize.</p>`)}
    ${group('select', 'Select & cut', `
      <div class="ce-chips"><button type="button" class="ce-chip" data-seltool="rect">▭ Rectangle</button><button type="button" class="ce-chip" data-seltool="free">✎ Freehand</button><button type="button" class="ce-chip" data-seltool="poly">⬠ Polygon</button></div>
      <p class="ce-note" data-selnote></p>
      ${slider('_feather', 'Edge softness', 0, 100)}
      <div class="ce-chips" data-selacts>
        <button type="button" class="ce-chip" data-selact="cut">Cut & move</button><button type="button" class="ce-chip" data-selact="copy">Copy to new layer</button>
        <button type="button" class="ce-chip" data-selact="dup">Duplicate</button><button type="button" class="ce-chip" data-selact="erase">Remove (transparent)</button>
        <button type="button" class="ce-chip" data-selact="fill">Fill with colour</button><button type="button" class="ce-chip" data-selact="image">Replace with image…</button>
        <button type="button" class="ce-chip" data-selact="mask">Keep only this area</button><button type="button" class="ce-chip" data-selact="clear">Clear selection</button></div>
      <p class="ce-sub">Fill colour</p>${swatches('_fill')}`)}
    ${group('clone', 'Clone', `
      <div class="ce-chips"><button type="button" class="ce-chip" data-clone>Clone brush</button><button type="button" class="ce-chip" data-clone-src>Pick source point</button></div>
      ${slider('_csize', 'Brush size', 0.5, 15, 0.5)}${slider('_csoft', 'Softness', 0, 100)}${slider('_copac', 'Opacity', 5, 100, 1, '%')}
      <label class="ce-check"><input type="checkbox" data-k="_aligned"> Aligned (the source moves with the brush)</label>
      <div class="ce-chips"><button type="button" class="ce-chip" data-clone-undo>Remove last stroke</button></div>
      <p class="ce-note" data-clonenote>Alt-click (or “Pick source point”) where to copy from, then paint over the area to cover.</p>`)}
    ${group('carve', 'Carve', `
      <div class="ce-chips"><button type="button" class="ce-chip" data-cmode="engrave">Engraved</button><button type="button" class="ce-chip" data-cmode="emboss">Raised</button><button type="button" class="ce-chip" data-cmode="cutout">Cut-out</button></div>
      ${slider('_depth', 'Depth', 5, 100)}${slider('_csoftc', 'Edge softness', 0, 100)}${slider('_angle', 'Light comes from', 0, 359, 1, '°')}
      <div class="ce-chips"><button type="button" class="ce-chip" data-carve="preview">Preview</button><button type="button" class="ce-chip" data-carve="apply">Apply</button><button type="button" class="ce-chip" data-carve="cancel">Cancel preview</button></div>
      <p class="ce-note" data-carvenote>Select an area first (Select & cut), then preview the effect before applying it.</p>`)}
    ${group('ai', 'AI Image Assistant', '<div data-ai><p class="ce-note">Open this panel to check whether AI is available.</p></div>')}
  `;
  stageEl.innerHTML = '<div class="ce-canvas-wrap" data-wrap><canvas data-cv></canvas><svg class="ce-ov" data-ov aria-hidden="true"></svg><div class="ce-crop" data-crop hidden><span class="ce-h" data-h="nw"></span><span class="ce-h" data-h="ne"></span><span class="ce-h" data-h="sw"></span><span class="ce-h" data-h="se"></span></div></div>';
  barEl.innerHTML = `
    <button type="button" class="ce-ib" data-b="undo" title="Undo (Ctrl+Z)">↶ Undo</button><button type="button" class="ce-ib" data-b="redo" title="Redo (Ctrl+Shift+Z)">↷ Redo</button>
    <button type="button" class="ce-ib" data-b="reset" title="Back to the original">Reset</button><span class="sep"></span>
    <button type="button" class="ce-ib" data-b="compare" aria-pressed="false" title="Original and edited side by side">Compare</button><span class="sep"></span>
    <button type="button" class="ce-ib" data-b="zout" title="Zoom out">−</button><span class="ce-zoom" data-zoom>Fit</span><button type="button" class="ce-ib" data-b="zin" title="Zoom in">+</button>
    <button type="button" class="ce-ib" data-b="fit">Fit</button><button type="button" class="ce-ib" data-b="z100">100%</button><span class="sep"></span>
    <button type="button" class="ce-ib" data-b="full" title="Full screen">⛶ Full screen</button>`;

  const $ = (s, el = sideEl) => el.querySelector(s);
  const $$ = (s, el = sideEl) => [...el.querySelectorAll(s)];
  const cv = $('[data-cv]', stageEl); const wrap = $('[data-wrap]', stageEl); const cropEl = $('[data-crop]', stageEl); const ov = $('[data-ov]', stageEl);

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
    sync(); schedule(); loadAssets();
  }
  function restore(json) {
    r = JSON.parse(json); last = json; selected = Math.min(selected, r.overlays.length - 1); layerSel = Math.min(layerSel, r.layers.length - 1);
    autosave.write(key, r); sync(); schedule(); loadAssets();
  }
  /** Load pictures used by layers or replaced areas, then draw again. */
  function loadAssets() {
    const missing = P.assetsOf(r).filter((u) => !assets.has(u));
    if (missing.length) P.preload(r, assets).then(() => { schedule(); if (P.assetsOf(r).some((u) => assets.get(u) === null)) toast('A picture used by a layer could not be loaded. It is shown as an empty frame.', 'error'); });
  }

  /** Put the recipe values into the controls. */
  const val = (k) => (k.startsWith('_') ? tools[k.slice(1)] : get(r, k));
  function sync() {
    $$('[data-k]').forEach((el) => {
      const v = val(el.dataset.k);
      if (el.type === 'checkbox') el.checked = !!v; else if (v != null) el.value = v;
      const o = $(`[data-out="${CSS.escape(el.dataset.k)}"]`); if (o) o.textContent = `${v}${el.dataset.unit || ''}`;
    });
    $$('[data-aspect]').forEach((b) => b.setAttribute('aria-pressed', String(b.dataset.aspect === r.aspect)));
    $$('[data-filter]').forEach((b) => b.setAttribute('aria-pressed', String(b.dataset.filter === r.effects.filter)));
    $$('[data-bg]').forEach((b) => b.setAttribute('aria-pressed', String(b.dataset.bg === r.background.mode)));
    $$('[data-sw]').forEach((b) => b.setAttribute('aria-pressed', String(val(b.dataset.sw) === b.dataset.c)));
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
    syncTools();
  }

  /* --------------------------------------------------------- render -- */
  function schedule(fast = false) { quick = quick || fast; if (raf) return; raf = requestAnimationFrame(draw); }
  function draw() {
    raf = 0;
    const max = quick ? 900 : PREVIEW_MAX; quick = false;
    let out;
    if (mode === 'crop') out = P.render(base, { ...r, crop: null }, { maxSide: max, stage: 'geometry' });
    else out = P.render(base, carvePreview ? { ...r, ops: [...r.ops, carvePreview] } : r, { maxSide: max, bgImage, selected, assets, origin: img });
    if (aiCompare && aiResult) {
      stage.classList.remove('zoomed');
      stageEl.innerHTML = `<div class="ce-compare"><figure><img src="${esc(aiResult.before)}" alt=""><figcaption>Now</figcaption></figure><figure><img src="${esc(aiResult.url)}" alt=""><figcaption>AI result (not applied yet)</figcaption></figure></div>`;
      return;
    }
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
    drawOv();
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

  /* ------------------------------------------- pointer on the picture -- */
  const ptr = (e) => { const b = cv.getBoundingClientRect(); return { x: (e.clientX - b.left) / b.width, y: (e.clientY - b.top) / b.height }; };
  const R = () => P.baseRect(img, r);                                         // the picture on the canvas, 0..1
  const toBase = (p) => { const b = R(); return { x: (p.x - b.x) / b.w, y: (p.y - b.y) / b.h }; };
  const WHOLE = { x: 0, y: 0, w: 1, h: 1 };
  let move = null;
  cv.addEventListener('pointerdown', (e) => {
    if (mode === 'crop') return;
    const p = ptr(e);
    if (mode === 'retouch') { const q = toBase(p); r.retouch.push({ x: +q.x.toFixed(4), y: +q.y.toFixed(4), r: tools.brush / 100 }); commit(); return; }
    if (mode === 'select') return selectDown(e, p);
    if (mode === 'clone' || mode === 'clonesrc') return cloneDown(e, p);
    const g = cv.getContext('2d');
    let hit = -1;
    for (let i = r.overlays.length - 1; i >= 0; i--) {
      const b = P.overlayBox(g, cv.width, cv.height, r.overlays[i]);
      const px = p.x * cv.width, py = p.y * cv.height;
      if (px >= b.x - 6 && px <= b.x + b.w + 6 && py >= b.y - 6 && py <= b.y + b.h + 6) { hit = i; break; }
    }
    if (hit >= 0) {
      selected = hit; layerSel = -1; sync(); schedule();
      cv.setPointerCapture(e.pointerId); const o = r.overlays[hit]; move = { kind: 'overlay', p, ox: o.x, oy: o.y };
      return;
    }
    selected = -1;
    let li = -1;
    for (let i = r.layers.length - 1; i >= 0; i--) {
      const l = r.layers[i];
      if (!l.hidden && P.hitLayer(l, p.x, p.y, cv.width, cv.height)) { li = i; break; }
    }
    layerSel = li; sync(); schedule();
    if (li >= 0 && !r.layers[li].locked) { cv.setPointerCapture(e.pointerId); move = { kind: 'layer', p, ox: r.layers[li].x, oy: r.layers[li].y }; }
  });
  cv.addEventListener('pointermove', (e) => {
    const p = ptr(e);
    if (mode === 'clone') brushAt = p;
    if (draft) return draftMove(p);
    if (mode === 'clone') return drawOv();
    if (!move) return;
    const o = move.kind === 'overlay' ? r.overlays[selected] : r.layers[layerSel];
    if (!o) return;
    o.x = +(move.ox + p.x - move.p.x).toFixed(4); o.y = +(move.oy + p.y - move.p.y).toFixed(4); schedule(true);
  });
  const up = () => { if (draft) return draftUp(); if (move) { move = null; commit(); } };
  cv.addEventListener('pointerup', up);
  cv.addEventListener('pointerleave', () => { brushAt = null; if (mode === 'clone') drawOv(); });
  cv.addEventListener('dblclick', () => { if (mode === 'select' && selTool === 'poly' && draft) finishPoly(); });

  /* ----------------------------------------------------- selections -- */
  function selectDown(e, p) {
    if (selTool === 'poly') {
      if (!draft) { draft = { kind: 'poly', pts: [[p.x, p.y]], hover: p }; return drawOv(); }
      const [fx, fy] = draft.pts[0];
      const near = Math.hypot((p.x - fx) * cv.width, (p.y - fy) * cv.height) < 12 * (cv.width / cv.getBoundingClientRect().width);
      if (near && draft.pts.length > 2) return finishPoly();
      draft.pts.push([p.x, p.y]); return drawOv();
    }
    cv.setPointerCapture(e.pointerId);
    draft = selTool === 'rect' ? { kind: 'rect', a: p, b: p } : { kind: 'free', pts: [[p.x, p.y]] };
    drawOv();
  }
  function draftMove(p) {
    if (draft.kind === 'rect') draft.b = p;
    else if (draft.kind === 'free') { const l = draft.pts.at(-1); if (Math.hypot((p.x - l[0]) * cv.width, (p.y - l[1]) * cv.height) > 3) draft.pts.push([p.x, p.y]); }
    else if (draft.kind === 'poly') draft.hover = p;
    else if (draft.kind === 'clone') return cloneMove(p);
    else if (draft.kind === 'resize') return resizeMove(p);
    drawOv();
  }
  function draftUp() {
    if (draft.kind === 'rect') {
      const { a, b } = draft; draft = null;
      const s = { type: 'rect', x: Math.min(a.x, b.x), y: Math.min(a.y, b.y), w: Math.abs(b.x - a.x), h: Math.abs(b.y - a.y) };
      sel = s.w * cv.width > 3 && s.h * cv.height > 3 ? round(s) : null;
    } else if (draft.kind === 'free') {
      const pts = draft.pts; draft = null;
      sel = pts.length > 2 ? round({ type: 'poly', pts }) : null;
    } else if (draft.kind === 'clone') { draft = null; return commit(); }
    else if (draft.kind === 'resize') { draft = null; return commit(); }
    else return;
    sync(); drawOv();
  }
  function finishPoly() { const pts = draft.pts; draft = null; sel = pts.length > 2 ? round({ type: 'poly', pts }) : null; sync(); drawOv(); }
  const round = (s) => (s.type === 'rect' ? { type: 'rect', x: +s.x.toFixed(5), y: +s.y.toFixed(5), w: +s.w.toFixed(5), h: +s.h.toFixed(5) } : { type: 'poly', pts: s.pts.map(([x, y]) => [+x.toFixed(5), +y.toFixed(5)]) });
  const selOnPicture = () => P.mapShape(sel, WHOLE, R());

  /** Selection actions: pieces become layers; removed, filled, replaced and masked areas become steps of the recipe. */
  async function selAction(a) {
    if (a === 'clear') { sel = null; draft = null; sync(); return drawOv(); }
    if (!sel) return toast('Select an area first: choose Rectangle, Freehand or Polygon and draw on the picture.', 'error');
    const shape = selOnPicture(); const feather = tools.feather;
    const box = P.shapeBox(sel);
    const piece = (name, dx = 0) => { r.layers.push({ type: 'clip', name, shape, at: r.ops.length, x: box.x + dx, y: box.y + dx, w: box.w, h: box.h, rotate: 0, opacity: 100 }); layerSel = r.layers.length - 1; };
    if (a === 'copy') piece('Copied area');
    if (a === 'dup') piece('Duplicate', 0.03);
    if (a === 'cut') { piece('Cut area'); r.ops.push({ type: 'erase', shape, feather }); toast('The area is now a layer: drag it to move it.'); }
    if (a === 'erase') r.ops.push({ type: 'erase', shape, feather });
    if (a === 'fill') r.ops.push({ type: 'erase', shape, feather, fill: tools.fill });
    if (a === 'mask') r.ops.push({ type: 'mask', shape, feather });
    if (a === 'image') {
      const url = await pickImage(); if (!url) return;
      r.ops.push({ type: 'replace', shape, feather, src: url });
    }
    if (['copy', 'dup', 'cut'].includes(a)) { sel = null; setMode('view'); }
    commit();
  }

  /* ---------------------------------------------------------- clone -- */
  let brushAt = null;
  function cloneDown(e, p) {
    if (mode === 'clonesrc' || e.altKey) { cloneSrc = p; cloneOffset = null; mode = 'clone'; sync(); return drawOv(); }
    if (!cloneSrc) return toast('First Alt-click (or use “Pick source point”) where to copy from.', 'error');
    const q = toBase(p);
    if (!(tools.aligned && cloneOffset)) { const s = toBase(cloneSrc); cloneOffset = { dx: +(s.x - q.x).toFixed(5), dy: +(s.y - q.y).toFixed(5) }; }
    cv.setPointerCapture(e.pointerId);
    r.ops.push({ type: 'clone', ...cloneOffset, size: tools.csize, soft: tools.csoft, opacity: tools.copac, pts: [[+q.x.toFixed(5), +q.y.toFixed(5)]] });
    draft = { kind: 'clone', start: p };
    schedule(true);
  }
  function cloneMove(p) {
    const op = r.ops.at(-1); const q = toBase(p); const l = op.pts.at(-1);
    if (Math.hypot(q.x - l[0], q.y - l[1]) > 0.002) { op.pts.push([+q.x.toFixed(5), +q.y.toFixed(5)]); schedule(true); }
    drawOv();
  }

  /* ---------------------------------------------- layer resize handle -- */
  function resizeMove(p) {
    const l = r.layers[layerSel]; if (!l) return;
    const cx = (l.x + l.w / 2) * cv.width, cy = (l.y + l.h / 2) * cv.height;
    const d = Math.hypot(p.x * cv.width - cx, p.y * cv.height - cy);
    const k = Math.max(0.02, d / draft.d0);
    const w = draft.w0 * k, h = draft.h0 * k;
    l.x = +(draft.cx - w / 2).toFixed(4); l.y = +(draft.cy - h / 2).toFixed(4); l.w = +w.toFixed(4); l.h = +h.toFixed(4);
    schedule(true);
  }
  ov.addEventListener('pointerdown', (e) => {
    if (!e.target.closest('[data-rs]')) return;
    e.preventDefault(); e.stopPropagation();
    const l = r.layers[layerSel]; if (!l || l.locked) return;
    const cx = (l.x + l.w / 2), cy = (l.y + l.h / 2);
    const p = ptr(e);
    draft = { kind: 'resize', cx, cy, w0: l.w, h0: l.h, d0: Math.max(1, Math.hypot((p.x - cx) * cv.width, (p.y - cy) * cv.height)) };
    ov.setPointerCapture(e.pointerId);
  });
  ov.addEventListener('pointermove', (e) => { if (draft?.kind === 'resize') draftMove(ptr(e)); });
  ov.addEventListener('pointerup', () => { if (draft?.kind === 'resize') draftUp(); });

  /* ------------------------------------------ outlines over the picture -- */
  function drawOv() {
    const W = cv.width, H = cv.height;
    ov.setAttribute('viewBox', `0 0 ${W} ${H}`);
    ov.classList.toggle('previewing', !!carvePreview);
    const k = W / (cv.getBoundingClientRect().width || W);   // one screen pixel, in canvas pixels
    const pts = (a) => a.map(([x, y]) => `${(x * W).toFixed(1)},${(y * H).toFixed(1)}`).join(' ');
    const ants = (tag, attrs) => `<${tag} ${attrs} class="ce-ants-a" stroke-width="${k * 1.5}"/><${tag} ${attrs} class="ce-ants-b" stroke-width="${k * 1.5}" stroke-dasharray="${k * 5} ${k * 4}"/>`;
    const shapeSvg = (s) => (s.type === 'rect' ? ants('rect', `x="${s.x * W}" y="${s.y * H}" width="${s.w * W}" height="${s.h * H}"`) : ants('polygon', `points="${pts(s.pts)}"`));
    let h = '';
    if (mode !== 'crop') {
      if (sel) h += shapeSvg(sel);
      if (draft?.kind === 'rect') { const { a, b } = draft; h += shapeSvg({ type: 'rect', x: Math.min(a.x, b.x), y: Math.min(a.y, b.y), w: Math.abs(b.x - a.x), h: Math.abs(b.y - a.y) }); }
      if (draft?.kind === 'free') h += ants('polyline', `points="${pts(draft.pts)}"`);
      if (draft?.kind === 'poly') {
        h += ants('polyline', `points="${pts([...draft.pts, [draft.hover.x, draft.hover.y]])}"`);
        h += draft.pts.map(([x, y], i) => `<circle cx="${x * W}" cy="${y * H}" r="${k * (i ? 3 : 5)}" class="ce-pt"/>`).join('');
      }
      const l = r.layers[layerSel];
      if (l && !l.hidden) {
        const c = P.layerCorners(l, W, H);
        h += `<polygon points="${c.map(([x, y]) => `${x.toFixed(1)},${y.toFixed(1)}`).join(' ')}" class="ce-lbox" stroke-width="${k * 1.5}" stroke-dasharray="${k * 6} ${k * 4}"/>`;
        if (!l.locked) h += `<rect data-rs x="${c[2][0] - k * 9}" y="${c[2][1] - k * 9}" width="${k * 18}" height="${k * 18}" class="ce-rs" stroke-width="${k * 2}"/>`;
      }
      if (cloneSrc && (mode === 'clone' || mode === 'clonesrc')) {
        const x = cloneSrc.x * W, y = cloneSrc.y * H, s = 9 * k;
        h += `<g class="ce-src" stroke-width="${k * 1.5}"><circle cx="${x}" cy="${y}" r="${s}"/><line x1="${x - s * 1.6}" y1="${y}" x2="${x + s * 1.6}" y2="${y}"/><line x1="${x}" y1="${y - s * 1.6}" x2="${x}" y2="${y + s * 1.6}"/></g>`;
      }
      if (mode === 'clone' && brushAt) {
        const b = R(); const rad = tools.csize / 100 * Math.max(b.w * W, b.h * H);
        h += `<circle cx="${brushAt.x * W}" cy="${brushAt.y * H}" r="${rad}" class="ce-brush" stroke-width="${k * 1.5}"/>`;
      }
    }
    ov.innerHTML = h;
  }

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

  /* ------------------------------------------------ tool panels state -- */
  const lname = (l) => l.name || (l.type === 'clip' ? 'Piece of the picture' : 'Image');
  function setMode(m) {
    if (mode === 'crop') leaveCrop(false);
    mode = mode === m ? 'view' : m; draft = null;
    sync(); drawOv();
  }
  function syncTools() {
    $$('[data-seltool]').forEach((b) => b.setAttribute('aria-pressed', String(mode === 'select' && b.dataset.seltool === selTool)));
    $('[data-selnote]').textContent = mode === 'select'
      ? { rect: 'Drag over the area to select it.', free: 'Hold down and draw around the area.', poly: 'Click to add corners; click the first corner, double-click or press Enter to close. Esc cancels.' }[selTool]
      : sel ? 'An area is selected. Choose what to do with it below, or use it for Carve or the AI Image Assistant.' : 'Choose a tool, then draw on the picture.';
    $$('[data-selact]').forEach((b) => { b.disabled = !sel; });
    $('[data-clone]').setAttribute('aria-pressed', String(mode === 'clone'));
    $('[data-clone-src]').setAttribute('aria-pressed', String(mode === 'clonesrc'));
    $('[data-clone-undo]').disabled = r.ops.at(-1)?.type !== 'clone';
    $('[data-clonenote]').textContent = mode === 'clonesrc' ? 'Click the point to copy from.' : cloneSrc ? 'Paint over the area to cover. Alt-click to choose another source point.' : 'Alt-click (or “Pick source point”) where to copy from, then paint over the area to cover.';
    $$('[data-cmode]').forEach((b) => b.setAttribute('aria-pressed', String(b.dataset.cmode === tools.cmode)));
    $('[data-carve=preview]').setAttribute('aria-pressed', String(!!carvePreview));
    $('[data-carve=preview]').disabled = !sel; $('[data-carve=apply]').disabled = !sel; $('[data-carve=cancel]').disabled = !carvePreview;
    $('[data-carvenote]').textContent = sel ? (carvePreview ? 'Previewing: change the settings, then Apply (or Cancel preview).' : 'Preview the effect on the selected area, then apply it.') : 'Select an area first (Select & cut), then preview the effect before applying it.';
    const C = P.canvasSize(img, r), B = P.baseSize(img, r);
    const act = document.activeElement;
    if (!act?.matches?.('[data-cvw],[data-cvh]')) {
      const pct = tools.cvunit === 'pct';
      $('[data-cvw]').value = pct ? Math.round(C.w / B.w * 100) : C.w; $('[data-cvh]').value = pct ? Math.round(C.h / B.h * 100) : C.h;
    }
    $$('[data-anchor]').forEach((b) => b.setAttribute('aria-pressed', String(b.dataset.anchor === tools.anchor)));
    $('[data-cvbg]').setAttribute('aria-pressed', String(r.canvas?.bg === 'transparent'));
    $('[data-cvsize]').textContent = r.canvas ? `Canvas ${C.w} × ${C.h}px · picture ${B.w} × ${B.h}px, placed at ${r.canvas.x}, ${r.canvas.y}` : `The canvas is the picture itself (${B.w} × ${B.h}px).`;
    const area = $('[data-ai-area]'); if (area && ai?.configured && ai?.allowed) { area.disabled = !sel; if (!sel) area.checked = false; }
    layerList(); imgProps();
    cv.style.cursor = ['select', 'clone', 'clonesrc', 'retouch'].includes(mode) ? 'crosshair' : '';
  }

  /* --------------------------------------------------------- canvas -- */
  function ensureCanvas() { if (!r.canvas) { const B = P.baseSize(img, r); r.canvas = { w: B.w, h: B.h, x: 0, y: 0, bg: '#ffffff' }; } }
  /** Keep layers and text where they are on the picture when the canvas changes. */
  function remap(old, ox, oy, w, h, x, y) {
    const mx = (v) => +((v * old.w + x - ox) / w).toFixed(5), my = (v) => +((v * old.h + y - oy) / h).toFixed(5);
    r.layers.forEach((l) => { l.x = mx(l.x); l.y = my(l.y); l.w = +(l.w * old.w / w).toFixed(5); l.h = +(l.h * old.h / h).toFixed(5); });
    r.overlays.forEach((o) => { o.x = mx(o.x); o.y = my(o.y); if (o.w != null) { o.w = o.w * old.w / w; o.h = o.h * old.h / h; } });
    if (sel) sel = null;
  }
  function setCanvas(w, h, anchor = tools.anchor) {
    const B = P.baseSize(img, r); const old = P.canvasSize(img, r);
    w = Math.max(16, Math.min(MAX_CANVAS, Math.round(w))); h = Math.max(16, Math.min(MAX_CANVAS, Math.round(h)));
    const ax = anchor.includes('l') ? 0 : anchor.includes('r') ? 1 : 0.5, ay = anchor.includes('t') ? 0 : anchor.includes('b') ? 1 : 0.5;
    const x = Math.round((w - B.w) * ax), y = Math.round((h - B.h) * ay);
    remap(old, r.canvas?.x || 0, r.canvas?.y || 0, w, h, x, y);
    r.canvas = { w, h, x, y, bg: r.canvas?.bg ?? '#ffffff' };
    commit();
  }
  function fitCanvas() {
    if (!r.canvas) return;
    const B = P.baseSize(img, r); remap(P.canvasSize(img, r), r.canvas.x, r.canvas.y, B.w, B.h, 0, 0);
    r.canvas = null; commit();
  }
  function cvLink(el) {
    if (!$('[data-cvlock]').checked) return;
    const C = P.canvasSize(img, r), B = P.baseSize(img, r); const pct = tools.cvunit === 'pct';
    const v = +el.value || 0;
    const pw = C.w / B.w, ph = C.h / B.h;   // current canvas size as a share of the picture
    if (el.matches('[data-cvw]')) $('[data-cvh]').value = Math.round(pct ? v * ph / pw : v * C.h / C.w);
    else $('[data-cvw]').value = Math.round(pct ? v * pw / ph : v * C.w / C.h);
  }
  function applyCanvasInputs() {
    const B = P.baseSize(img, r); const pct = tools.cvunit === 'pct';
    let w = +$('[data-cvw]').value, h = +$('[data-cvh]').value;
    if (!(w > 0 && h > 0)) return toast('Enter a width and a height.', 'error');
    if (pct) { w = B.w * w / 100; h = B.h * h / 100; }
    setCanvas(w, h);
  }

  /* --------------------------------------------------------- layers -- */
  function layerList() {
    const ul = $('[data-layer-list]');
    ul.innerHTML = r.layers.map((l, i) => i).reverse().map((i) => {
      const l = r.layers[i];
      return `<li aria-selected="${i === layerSel}" class="${l.hidden ? 'is-hidden' : ''}"><button type="button" class="ce-lname" data-lsel="${i}">${esc(lname(l))}</button>
        <button type="button" class="ce-lb" data-lvis="${i}">${l.hidden ? 'Show' : 'Hide'}</button><button type="button" class="ce-lb" data-llock="${i}">${l.locked ? 'Unlock' : 'Lock'}</button></li>`;
    }).join('') + '<li class="ce-lbase"><span>Picture (the original file is kept)</span></li>';
  }
  function imgProps() {
    const box = $('[data-img-props]'); const l = r.layers[layerSel];
    if (!l) { box.innerHTML = ''; box.dataset.for = ''; return; }
    const L = `layers.${layerSel}`;
    if (box.dataset.for !== `${layerSel}:${l.src || l.at}` || !box.contains(document.activeElement)) {
      box.dataset.for = `${layerSel}:${l.src || l.at}`;
      box.innerHTML = `<p class="ce-sub">Selected layer${l.locked ? ' (locked)' : ''}</p>
        <input type="text" data-k="${L}.name" maxlength="80" placeholder="Layer name">
        ${slider(`${L}.opacity`, 'Opacity', 0, 100, 1, '%')}
        <div class="ce-row"><label>Size (% of canvas width)<output data-lsize-out></output></label><input type="range" data-lsize min="2" max="300" step="1"></div>
        ${slider(`${L}.rotate`, 'Rotate', -180, 180, 1, '°')}
        <p class="ce-sub">Align on the canvas</p>
        <div class="ce-chips">${[['l', 'Left'], ['ch', 'Centre'], ['r', 'Right'], ['t', 'Top'], ['cv', 'Middle'], ['b', 'Bottom']].map(([k, t]) => `<button type="button" class="ce-chip" data-lalign="${k}">${t}</button>`).join('')}</div>
        <p class="ce-sub">Order</p>
        <div class="ce-chips"><button type="button" class="ce-chip" data-lorder="front">To front</button><button type="button" class="ce-chip" data-lorder="up">Forward</button><button type="button" class="ce-chip" data-lorder="down">Backward</button><button type="button" class="ce-chip" data-lorder="back">To back</button></div>
        <div class="ce-chips"><button type="button" class="ce-chip" data-ldo="flip">Flip</button><button type="button" class="ce-chip" data-ldo="fit">Fit to canvas</button><button type="button" class="ce-chip" data-ldo="dup">Duplicate</button>
          <button type="button" class="ce-chip" data-ldo="lock">${l.locked ? 'Unlock' : 'Lock'}</button><button type="button" class="ce-chip" data-ldo="del">Delete layer</button></div>`;
    }
    $$('[data-k]', box).forEach((el) => {
      const v = get(r, el.dataset.k);
      if (el !== document.activeElement) el.value = v ?? (el.type === 'range' ? 0 : '');
      const out = $(`[data-out="${CSS.escape(el.dataset.k)}"]`, box); if (out) out.textContent = `${v ?? 0}${el.dataset.unit || ''}`;
    });
    $('[data-lsize]', box).value = Math.round(l.w * 100); $('[data-lsize-out]', box).textContent = `${Math.round(l.w * 100)}%`;
  }
  function layerSize(pct) {
    const l = r.layers[layerSel]; if (!l || l.locked) return;
    const k = (pct / 100) / l.w; const cx = l.x + l.w / 2, cy = l.y + l.h / 2;
    l.w = +(l.w * k).toFixed(5); l.h = +(l.h * k).toFixed(5); l.x = +(cx - l.w / 2).toFixed(5); l.y = +(cy - l.h / 2).toFixed(5);
    $('[data-lsize-out]').textContent = `${Math.round(pct)}%`; schedule(true);
  }
  function layerDo(what, v) {
    const i = layerSel; const l = r.layers[i]; if (!l) return;
    if (what === 'align') {
      if (v === 'l') l.x = 0; if (v === 'ch') l.x = (1 - l.w) / 2; if (v === 'r') l.x = 1 - l.w;
      if (v === 't') l.y = 0; if (v === 'cv') l.y = (1 - l.h) / 2; if (v === 'b') l.y = 1 - l.h;
    }
    if (what === 'order') {
      const to = { front: r.layers.length - 1, back: 0, up: Math.min(r.layers.length - 1, i + 1), down: Math.max(0, i - 1) }[v];
      r.layers.splice(i, 1); r.layers.splice(to, 0, l); layerSel = to;
    }
    if (what === 'flip') l.flipH = !l.flipH;
    if (what === 'lock') l.locked = !l.locked;
    if (what === 'dup') { r.layers.splice(i + 1, 0, { ...structuredClone(l), x: l.x + 0.03, y: l.y + 0.03, name: `${lname(l)} (copy)`, locked: false }); layerSel = i + 1; }
    if (what === 'del') { r.layers.splice(i, 1); layerSel = -1; }
    if (what === 'fit') {
      const C = P.canvasSize(img, r); const a = (l.w * C.w) / (l.h * C.h);
      if (a > C.w / C.h) { l.w = 1; l.h = (C.w / a) / C.h; } else { l.h = 1; l.w = (C.h * a) / C.w; }
      l.x = (1 - l.w) / 2; l.y = (1 - l.h) / 2; l.rotate = 0;
    }
    $('[data-img-props]').dataset.for = '';
    commit();
  }
  async function addImageLayer(src) {
    if (!src) return;
    await P.preload({ layers: [{ type: 'image', src }], ops: [] }, assets);
    const pic = assets.get(src); if (!pic) return toast('This picture could not be opened.', 'error');
    const C = P.canvasSize(img, r);
    let w = 0.5, h = w * (pic.height / pic.width) * (C.w / C.h);
    if (h > 0.9) { w *= 0.9 / h; h = 0.9; }
    r.layers.push({ type: 'image', src, name: (pic.src.split('/').pop() || 'Image').replace(/^[a-z0-9]+-[a-z0-9]{5}-/, '').slice(0, 60), x: (1 - w) / 2, y: (1 - h) / 2, w, h, rotate: 0, opacity: 100 });
    layerSel = r.layers.length - 1; selected = -1; commit();
  }

  /* ------------------------------------- pictures for layers & areas -- */
  function busyBox(text) { const b = document.createElement('div'); b.className = 'ce-busy'; b.textContent = text; stage.appendChild(b); return b; }
  async function uploadImageFile() {
    if (!canMedia('upload')) { toast('You do not have permission to upload pictures. Ask the administrator for “Upload” in Creative Editor & Media Library.', 'error'); return null; }
    const [f] = await chooseFiles('image/*'); if (!f) return null;
    if (!f.type.startsWith('image/')) { toast('Choose a picture file.', 'error'); return null; }
    const busy = busyBox('Uploading the picture…');
    try {
      const path = `originals/${month()}/${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 7)}-${safeName(f.name)}`;
      const url = await putFile(path, f);
      await media('register', { path, url, role: 'original', section: 'editor', name: f.name, ...(await measure(f, 'image')) });
      return url;
    } catch (err) { toast(err.message, 'error'); return null; } finally { busy.remove(); }
  }
  async function libraryImage() {
    if (!canMedia('library')) return uploadImageFile();
    let list = [];
    try { list = (await media('list', { kind: 'image', limit: 120 })).assets || []; } catch (err) { toast(err.message, 'error'); }
    const choice = await new Promise((resolve) => {
      const dl = document.createElement('dialog'); dl.className = 'ce-libpick';
      dl.innerHTML = `<header><strong>Choose a picture</strong><button type="button" data-up>Upload from this computer</button><button type="button" data-x aria-label="Close">✕</button></header>
        <div class="ce-libgrid">${list.map((a) => `<button type="button" data-url="${esc(a.url)}" title="${esc(a.title || a.name || '')}"><img src="${esc(a.url)}" alt="" loading="lazy"><span>${esc(a.title || a.name || '')}</span></button>`).join('') || '<p class="ce-note">No pictures in the Media Library yet.</p>'}</div>`;
      d.appendChild(dl);
      const done = (v) => { dl.close(); dl.remove(); resolve(v); };
      dl.addEventListener('click', (e) => { const b = e.target.closest('button'); if (!b) return; if ('x' in b.dataset) done(null); if ('up' in b.dataset) done('upload'); if (b.dataset.url) done(b.dataset.url); });
      dl.addEventListener('cancel', (e) => { e.preventDefault(); done(null); });
      dl.showModal();
    });
    return choice === 'upload' ? uploadImageFile() : choice;
  }
  const pickImage = () => libraryImage();

  /* ---------------------------------------------------------- carve -- */
  const carveOp = () => ({ type: 'carve', shape: selOnPicture(), mode: tools.cmode, depth: tools.depth, soft: tools.csoftc, angle: tools.angle });

  /* ------------------------------------------------ AI Image Assistant -- */
  let aiCompare = false;
  async function aiLoad() {
    try { ai = await invoke('ai', { action: 'status' }); } catch (err) { ai = { error: err.code === 403 ? 'Only CRDC staff can use the AI Image Assistant.' : err.message }; }
    aiPanel();
  }
  function aiPanel() {
    const box = $('[data-ai]'); if (!ai) return;
    if (ai.error) { box.innerHTML = `<p class="ce-note warn">${esc(ai.error)}</p>`; return; }
    const off = !ai.configured
      ? `<div class="ce-banner ce-banner-in"><strong>AI not configured</strong>${ai.admin ? 'To switch it on, add an image AI key (OpenAI) to the server settings file. The key stays on the server and is never sent to browsers.' : 'Ask the administrator to set it up.'}</div>`
      : !ai.allowed ? '<div class="ce-banner ce-banner-in">You do not have permission to use the AI Image Assistant. Ask the administrator for “AI Image Assistant” in Creative Editor & Media Library.</div>' : '';
    const dis = off ? 'disabled' : '';
    box.innerHTML = `${off}<div data-ai-result></div>
      <p class="ce-note">Describe the change. The AI works on the picture as it looks now; you see the result first, and it is only added (as a new layer) if you choose “Apply”. The original file is always kept.</p>
      <textarea data-ai-prompt rows="3" maxlength="4000" placeholder="e.g. Remove the background and preserve the sculpture" ${dis}></textarea>
      <div class="ce-chips ce-ideas">${AI_IDEAS.map((t, i) => `<button type="button" class="ce-chip" data-ai-idea="${i}" ${dis}>${esc(t)}</button>`).join('')}</div>
      <label class="ce-check"><input type="checkbox" data-ai-area ${sel && !off ? '' : 'disabled'}> Only change the selected area</label>
      <div class="ce-chips"><button type="button" class="ce-chip ce-go" data-ai-go ${dis}>Generate preview</button></div>
      <p class="ce-note" data-ai-usage></p>
      ${ai.admin && ai.configured ? '<div class="ce-two"><input type="number" min="0" max="100000" data-ai-limit><button type="button" class="ce-chip" data-ai-setlimit>Save monthly limit</button></div>' : ''}`;
    const lim = $('[data-ai-limit]'); if (lim) lim.value = ai.limit;
    aiResultBox();
  }
  function aiResultBox() {
    const u = $('[data-ai-usage]'); if (u) u.textContent = ai?.configured ? `${ai.used} of ${ai.limit} AI requests used this month · model ${ai.model}` : '';
    const box = $('[data-ai-result]'); if (!box) return;
    box.innerHTML = aiResult ? `<div class="ce-banner ce-banner-in"><strong>Preview ready</strong>Compare the result with the picture on the right, then choose.
      <div class="ce-chips"><button type="button" class="ce-chip ce-go" data-ai-apply>Apply as a new layer</button><button type="button" class="ce-chip" data-ai-view>${aiCompare ? 'Back to the picture' : 'Show the comparison'}</button><button type="button" class="ce-chip" data-ai-discard>Discard</button></div></div>` : '';
  }
  async function aiGo() {
    const prompt = $('[data-ai-prompt]').value.trim();
    if (prompt.length < 3) return toast('Describe the change first.', 'error');
    if (aiResult) await aiDiscard();
    const area = $('[data-ai-area]')?.checked && sel;
    const busy = busyBox('Asking the AI… this can take up to a minute');
    try {
      await P.preload(r, assets);
      const out = P.render(img, r, { maxSide: 1536, bgImage, assets });
      const blob = await P.toBlob(out, true);
      let mask = null;
      if (area) {   // transparent where the AI may change the picture
        const m = P.canvas(out.width, out.height); const g = m.getContext('2d');
        g.fillStyle = '#000'; g.fillRect(0, 0, m.width, m.height); g.globalCompositeOperation = 'destination-out'; P.shapePath(g, sel, m.width, m.height); g.fill();
        mask = await toB64(await P.toBlob(m, true));
      }
      const res = await invoke('ai', { action: 'edit', prompt, image: await toB64(blob), mask });
      aiResult = { ...res, prompt, before: URL.createObjectURL(blob) };
      ai.used = res.used; ai.limit = res.limit;
      aiCompare = true; aiResultBox(); schedule();
      $('[data-ai-result]')?.scrollIntoView({ block: 'nearest', behavior: 'smooth' });
    } catch (err) {
      toast(err.message, 'error');
      if (err.errorCode === 'AI_NOT_CONFIGURED') aiLoad();
    } finally { busy.remove(); }
  }
  async function aiApply() {
    const res = aiResult; if (!res) return;
    await P.preload({ layers: [{ type: 'image', src: res.url }], ops: [] }, assets);
    r.layers.push({ type: 'image', src: res.url, name: `AI: ${res.prompt.slice(0, 50)}`, x: 0, y: 0, w: 1, h: 1, rotate: 0, opacity: 100, ai: res.job_id });
    layerSel = r.layers.length - 1; selected = -1;
    invoke('ai', { action: 'applied', job_id: res.job_id }).catch(() => {});
    aiResult = null; aiCompare = false; stageEl.replaceChildren(wrap); aiResultBox(); commit();
    toast('Added as a new layer. Hide or delete it in Layers at any time; the original is unchanged.');
  }
  async function aiDiscard() {
    const res = aiResult; if (!res) return;
    aiResult = null; aiCompare = false; stageEl.replaceChildren(wrap); aiResultBox(); schedule();
    try { await invoke('ai', { action: 'discard', job_id: res.job_id }); } catch { /* the file stays in the library */ }
  }
  sideEl.addEventListener('toggle', (e) => { if (e.target.dataset?.g === 'ai' && e.target.open && !ai) aiLoad(); }, true);

  /* ---------------------------------------------------------- inputs -- */
  sideEl.addEventListener('input', (e) => {
    if (e.target.matches('[data-lsize]')) return layerSize(+e.target.value);
    if (e.target.matches('[data-cvw],[data-cvh]')) return cvLink(e.target);
    const k = e.target.dataset.k; if (!k) return;
    const v = e.target.type === 'checkbox' ? e.target.checked : e.target.type === 'range' || e.target.type === 'number' ? +e.target.value : e.target.value;
    if (k.startsWith('_')) {   // tool settings: not part of the picture until used
      tools[k.slice(1)] = v;
      const o = sideEl.querySelector(`[data-out="${CSS.escape(k)}"]`); if (o) o.textContent = `${v}${e.target.dataset.unit || ''}`;
      if (carvePreview) { carvePreview = carveOp(); schedule(true); }
      if (k === '_cvunit' || k === '_fill') sync();
      return drawOv();
    }
    if (k.startsWith('canvas.')) ensureCanvas();
    put(r, k, v);
    const o = sideEl.querySelector(`[data-out="${CSS.escape(k)}"]`); if (o) o.textContent = `${v}${e.target.dataset.unit || ''}`;
    schedule(e.target.type === 'range');
  });
  sideEl.addEventListener('change', (e) => {
    if (e.target.dataset.k?.startsWith('_') || e.target.matches('[data-cvw],[data-cvh],[data-cvlock],[data-ai-area],[data-ai-prompt],[data-ai-limit]')) return;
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
    if (ds.seltool) { if (mode === 'select' && selTool === ds.seltool) return setMode('select'); selTool = ds.seltool; draft = null; if (mode !== 'select') setMode('select'); else { sync(); drawOv(); } return; }
    if (ds.selact) return selAction(ds.selact);
    if ('clone' in ds) return setMode('clone');
    if ('cloneSrc' in ds) { if (mode === 'crop') leaveCrop(false); mode = mode === 'clonesrc' ? 'clone' : 'clonesrc'; sync(); return drawOv(); }
    if ('cloneUndo' in ds) { if (r.ops.at(-1)?.type === 'clone') { r.ops.pop(); commit(); } return; }
    if (ds.cmode) { tools.cmode = ds.cmode; if (carvePreview) carvePreview = carveOp(); sync(); return schedule(); }
    if (ds.carve === 'preview') { if (!sel) return toast('Select an area first.', 'error'); carvePreview = carvePreview ? null : carveOp(); sync(); return schedule(); }
    if (ds.carve === 'apply') { if (!sel) return toast('Select an area first.', 'error'); r.ops.push(carveOp()); carvePreview = null; return commit(); }
    if (ds.carve === 'cancel') { carvePreview = null; sync(); return schedule(); }
    if (ds.anchor) { tools.anchor = ds.anchor; if (r.canvas) { const C = P.canvasSize(img, r); return setCanvas(C.w, C.h); } return sync(); }
    if ('cvApply' in ds) return applyCanvasInputs();
    if (ds.extend) {
      const C = P.canvasSize(img, r);
      if (ds.extend === 'reset') return fitCanvas();
      if (ds.extend === 'all') return setCanvas(C.w * 1.2, C.h * 1.2, 'c');
      if (ds.extend === 'w') return setCanvas(C.w * 1.2, C.h);
      if (ds.extend === 'h') return setCanvas(C.w, C.h * 1.2);
      if (ds.extend === 'square') { const m = Math.max(C.w, C.h); return setCanvas(m, m, 'c'); }
    }
    if (ds.cvbg) { ensureCanvas(); r.canvas.bg = ds.cvbg; return commit(); }
    if (ds.addimg) { const url = ds.addimg === 'library' ? await libraryImage() : await uploadImageFile(); return addImageLayer(url); }
    if (ds.lsel) { layerSel = +ds.lsel; selected = -1; sync(); return schedule(); }
    if (ds.lvis) { const l = r.layers[+ds.lvis]; l.hidden = !l.hidden; return commit(); }
    if (ds.llock) { const l = r.layers[+ds.llock]; l.locked = !l.locked; $('[data-img-props]').dataset.for = ''; return commit(); }
    if (ds.lalign) return layerDo('align', ds.lalign);
    if (ds.lorder) return layerDo('order', ds.lorder);
    if (ds.ldo) return layerDo(ds.ldo);
    if (ds.aiIdea) { $('[data-ai-prompt]').value = AI_IDEAS[+ds.aiIdea]; return; }
    if ('aiGo' in ds) return aiGo();
    if ('aiApply' in ds) return aiApply();
    if ('aiDiscard' in ds) return aiDiscard();
    if ('aiView' in ds) { aiCompare = !aiCompare; if (!aiCompare) stageEl.replaceChildren(wrap); aiResultBox(); return schedule(); }
    if ('aiSetlimit' in ds) {
      try { ai = { ...ai, ...(await invoke('ai', { action: 'limit', limit: +$('[data-ai-limit]').value })) }; toast('Monthly AI limit saved.'); aiResultBox(); } catch (err) { toast(err.message, 'error'); }
      return;
    }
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
    if (ds.sw?.startsWith('_')) { tools[ds.sw.slice(1)] = ds.c; return sync(); }
    if (ds.sw?.startsWith('canvas.')) ensureCanvas();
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
    if ('retouch' in ds) return setMode('retouch');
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
    if (b === 'reset') { if (mode === 'crop') leaveCrop(false); r = P.blankRecipe(); bgImage = null; selected = -1; layerSel = -1; sel = null; carvePreview = null; mode = 'view'; commit(); }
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
    else if ((e.key === 'Delete' || e.key === 'Backspace') && layerSel >= 0 && !r.layers[layerSel]?.locked) { e.preventDefault(); layerDo('del'); }
    if (e.key === 'Enter' && mode === 'crop') leaveCrop(true);
    if (e.key === 'Enter' && draft?.kind === 'poly') finishPoly();
    if (e.key === 'Escape' && (draft || sel || ['select', 'clone', 'clonesrc', 'retouch'].includes(mode))) {
      e.preventDefault();
      if (draft) draft = null; else if (sel) sel = null; else mode = 'view';
      sync(); drawOv();
    }
  };
  document.addEventListener('keydown', keys);

  sync(); schedule(); loadAssets();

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
        await P.preload(r, assets);
        if (P.assetsOf(r).some((u) => !assets.get(u))) throw new Error('A picture used by a layer could not be loaded. Delete that layer (Layers panel) and save again.');
        const out = P.render(img, r, { bgImage, assets });
        const blob = await P.toBlob(out, P.needsAlpha(r), 0.92);
        return { recipe: structuredClone(r), blob, width: out.width, height: out.height };
      } finally { busy.remove(); }
    },
  };
}
