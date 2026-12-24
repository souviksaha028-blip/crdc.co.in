// FILE #724 · CRDC Creative Editor: image tools (crop, adjust, background, text, shapes, canvas, layers, masks, blur brush, gestures, select, AI) · see docs/FILE-MAP.md
/* ==========================================================================
   The "Edit Image" tab. Every change is a setting in the recipe; the
   picture shown is rendered again from the untouched original each time
   (imagepipe.js), so undo, redo, reset and "compare with the original" are
   exact, and the original file is never changed.

   Phase 6: the picture is a layer like any other. The Layers panel on the
   right lists every layer (picture, images, pieces, merged groups, text and
   shapes); each has its own opacity, mask, invert and blur brush strokes,
   and every brush or colour change applies only to the selected layer.
   Touch: one finger moves a layer, two fingers zoom and pan; a pen draws
   while the palm is ignored. The canvas can be resized freely by dragging.
   ========================================================================== */
import * as P from './imagepipe.js';
import { autosave } from './editor.js';
import { esc, toast, dialog } from '../components.js';
import { invoke } from '../database.js';
import { numBox, showNum } from '../numbox.js';
import { putFile, media, canMedia, chooseFiles, measure, chooseFromLibrary, mediaHost } from './media.js';

const ASPECTS = [['free', 'Free'], ['original', 'Original'], ['1:1', '1:1'], ['4:5', '4:5'], ['3:4', '3:4'], ['2:3', '2:3'], ['3:2', '3:2'], ['4:3', '4:3'], ['16:9', '16:9'], ['9:16', '9:16']];
const BG_MODES = [['original', 'Original'], ['transparent', 'Transparent'], ['color', 'Solid colour'], ['blur', 'Blurred'], ['image', 'Custom image']];
const WM_POS = [['br', 'Bottom right'], ['bl', 'Bottom left'], ['tr', 'Top right'], ['tl', 'Top left'], ['c', 'Centre'], ['tile', 'Repeated']];
const PREVIEW_MAX = 1600;
const ANCHORS = ['tl', 't', 'tr', 'l', 'c', 'r', 'bl', 'b', 'br'];
const AI_IDEAS = ['Remove the background and preserve the sculpture', 'Make the lighting softer and warmer, like a gallery', 'Remove the object in the selected area and fill it naturally',
  'Extend the background naturally to fill the whole canvas', 'Clean up dust and scratches, keep every detail of the artwork'];
const MAX_CANVAS = 12000;
const SEL_TOOLS = [['rect', '▭ Rectangle'], ['ellipse', '◯ Ellipse'], ['free', '✎ Freehand'], ['poly', '⬠ Polygon'], ['octagon', 'Octagon'], ['triangle', '△ Triangle'], ['hexagon', '⬡ Hexagon'], ['star', '☆ Star']];
const HANDLES = { nw: [-1, -1], n: [0, -1], ne: [1, -1], e: [1, 0], se: [1, 1], s: [0, 1], sw: [-1, 1], w: [-1, 0] };
const month = () => new Date().toISOString().slice(0, 7);
const safeName = (n) => String(n || 'image').toLowerCase().replace(/[^a-z0-9._-]+/g, '-').replace(/^-+/, '').slice(-60) || 'image';
const toB64 = (blob) => new Promise((res, rej) => { const f = new FileReader(); f.onload = () => res(String(f.result).split(',')[1]); f.onerror = rej; f.readAsDataURL(blob); });

const get = (o, p) => p.split('.').reduce((v, k) => (v == null ? v : v[k]), o);
function put(o, p, v) { const ks = p.split('.'); let c = o; ks.slice(0, -1).forEach((k) => { if (c[k] == null) c[k] = {}; c = c[k]; }); c[ks.at(-1)] = v; }
function merge(base, saved) {
  const out = structuredClone(base);
  for (const [k, v] of Object.entries(saved || {})) out[k] = v && typeof v === 'object' && !Array.isArray(v) && base[k] && typeof base[k] === 'object' ? { ...base[k], ...v } : v;
  return out;
}
const slider = (k, label, min, max, step = 1, unit = '') => `<div class="ce-row" data-nb-row><div class="ce-lab">${esc(label)}${numBox({ unit, label, attrs: `data-out="${k}"` })}</div>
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

export async function mount({ d, side, rside, stage, bar, item, key }) {
  const img = await P.loadImage(item.file || item.src);
  const base = scaled(img, PREVIEW_MAX);
  const fullW = img.naturalWidth, fullH = img.naturalHeight;
  let r = item.recipe ? merge(P.blankRecipe(), item.recipe) : P.blankRecipe();
  const assets = new Map();      // other pictures the recipe uses (image layers, replaced areas)
  const tools = { feather: 0, fill: '#ffffff', anchor: 'c', cvunit: 'px',
    bsize: 4, bstrength: 50, bradius: 30, bsoft: 60, bfeather: 20, bopac: 100,   // blur brush
    msize: 5, msoft: 50, mopac: 100,                                           // mask brush
    esize: 3, esoft: 30, eopac: 100,                                            // eraser
    psize: 2, psoft: 20, popac: 100, pcolor: '#0d1530' };                       // paint brush
  let sel = null;                // the selection: a shape in 0..1 of the canvas (not part of the recipe)
  let selBase = null;            // the selection as last applied: Cancel goes back to it
  let selTool = 'rect';
  let draft = null;              // a selection, brush stroke or handle drag in progress
  let layerSel = -1;             // selected layer (index in r.layers; the picture is a layer too)
  let editMask = false;          // brushes and Invert work on the selected layer's mask instead of the layer
  let cvFrame = null;            // canvas resize mode: the new canvas, in 0..1 of the current one
  const info = {};               // pieces of the picture from the last drawing (for thumbnails)
  let ai = null;                 // AI Image Assistant status
  let aiResult = null;
  let bgImage = null;
  const undo = []; const redo = [];
  let last = JSON.stringify(r);
  let mode = 'view';           // view | crop | select | paint | erase | blur | maskhide | maskreveal | canvas
  let selected = -1;
  let zoom = 0;                // 0 = fit
  let compare = false;
  let cropBox = null;          // working crop {x,y,w,h} on the rotated image, in crop mode
  let raf = 0; let quick = false;
  let pendingSize = null;
  let lastB = null;            // picture size at the last commit (to keep its scale when crop or rotation change it)
  ensureBase(); last = JSON.stringify(r);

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
      <p class="ce-note" data-size></p>
      <p class="ce-sub">Whole image: size & resolution</p>
      <div class="ce-chips"><button type="button" class="ce-chip ce-go" data-imgsize>Image size & DPI…</button></div>
      <p class="ce-note" data-outsize></p>`, true)}
    ${group('light', 'Light & colour', `<p class="ce-note ce-for" data-fxfor></p>${P.ADJUST.map(([k, l]) => slider(`adjust.${k}`, l, -100, 100)).join('')}`)}
    ${group('effects', 'Effects & filters', `<p class="ce-note ce-for" data-fxfor></p>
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
      <p class="ce-note">Background, crop and rotation change the picture layer. The background is found from the colour around the edges, so this works best when the subject stands on a plain or even background (studio photos, documents, objects on a table).</p>`)}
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
    ${group('canvas', 'Canvas size & extension', `
      <div class="ce-chips"><button type="button" class="ce-chip ce-go" data-cvfree>⤢ Resize canvas by dragging…</button></div>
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
      <p class="ce-note" data-cvsize></p>`)}
    ${group('select', 'Select & cut', `
      <p class="ce-note ce-for" data-selfor></p>
      <div class="ce-chips">${SEL_TOOLS.map(([k, l]) => `<button type="button" class="ce-chip" data-seltool="${k}">${l}</button>`).join('')}</div>
      <p class="ce-note" data-selnote></p>
      <div class="ce-chips"><button type="button" class="ce-chip ce-go" data-selact="apply">✓ Apply</button><button type="button" class="ce-chip" data-selact="cancel">Cancel</button>
        <button type="button" class="ce-chip" data-selact="clear">Deselect</button><button type="button" class="ce-chip" data-selact="save">Save selection</button></div>
      ${slider('_feather', 'Edge softness', 0, 100)}
      <p class="ce-sub">On the selected layer, inside the selection</p>
      <div class="ce-chips" data-selacts>
        <button type="button" class="ce-chip" data-selact="cut" title="Ctrl+X">✂ Cut</button><button type="button" class="ce-chip" data-selact="cutlayer">Cut to new layer</button>
        <button type="button" class="ce-chip" data-selact="copy">Copy to new layer</button><button type="button" class="ce-chip" data-selact="fill">Fill with colour</button>
        <button type="button" class="ce-chip" data-selact="keep">Keep only this area</button><button type="button" class="ce-chip" data-selact="image">Place image in selection…</button></div>
      <p class="ce-sub">Fill colour</p>${swatches('_fill')}
      <div data-saved-sels></div>
      <p class="ce-note">While an area is selected, the paint brush, eraser, blur brush and mask brushes change only the inside of it, and only on the selected layer. Drag inside the selection to move it, its handles to resize it and its corner points to reshape it.</p>`)}
    ${group('brush', 'Paint, eraser, blur & mask', `
      <div class="ce-chips"><button type="button" class="ce-chip" data-brush="paint">✎ Paint</button><button type="button" class="ce-chip" data-brush="erase">⌫ Eraser</button>
        <button type="button" class="ce-chip" data-brush="blur">◌ Blur brush</button><button type="button" class="ce-chip" data-brush="maskhide">Mask: hide</button><button type="button" class="ce-chip" data-brush="maskreveal">Mask: reveal</button></div>
      <p class="ce-note ce-for" data-brushnote></p>
      <div data-bset="paint">${slider('_psize', 'Brush size', 0.2, 40, 0.2, '%')}${slider('_psoft', 'Softness (0 = hard edge)', 0, 100)}${slider('_popac', 'Opacity', 5, 100, 1, '%')}
        <p class="ce-sub">Colour</p>${swatches('_pcolor')}</div>
      <div data-bset="erase">${slider('_esize', 'Eraser size', 0.2, 40, 0.2, '%')}${slider('_esoft', 'Softness (0 = hard edge)', 0, 100)}${slider('_eopac', 'Strength (opacity)', 5, 100, 1, '%')}</div>
      <div data-bset="blur">${slider('_bsize', 'Brush size', 0.5, 40, 0.5, '%')}${slider('_bstrength', 'Blur strength', 0, 100)}${slider('_bradius', 'Blur radius', 1, 100)}
        ${slider('_bsoft', 'Softness', 0, 100)}${slider('_bfeather', 'Hardness ↔ feather', 0, 100)}${slider('_bopac', 'Opacity', 5, 100, 1, '%')}</div>
      <div data-bset="mask">${slider('_msize', 'Brush size', 0.5, 40, 0.5, '%')}${slider('_msoft', 'Softness', 0, 100)}${slider('_mopac', 'Opacity', 5, 100, 1, '%')}</div>
      <div class="ce-chips"><button type="button" class="ce-chip" data-bundo>Remove last change</button><button type="button" class="ce-chip" data-bclear>Clear these changes</button></div>
      <p class="ce-note">Paint with a finger, a mouse or a pen (Apple Pencil and other styluses). Only the selected layer changes, or its mask when “Edit mask” is on in the Layers panel. Two fingers zoom and pan without painting. Undo (Ctrl+Z) and Redo work for every stroke.</p>`)}
    ${mediaHost() ? '' : group('ai', 'AI Image Assistant', '<div data-ai><p class="ce-note">Open this panel to check whether AI is available.</p></div>')}
  `;
  stageEl.innerHTML = '<div class="ce-canvas-wrap" data-wrap><div class="ce-cvback" data-cvback hidden></div><canvas data-cv></canvas><svg class="ce-ov" data-ov aria-hidden="true"></svg><div class="ce-crop" data-crop hidden><span class="ce-h" data-h="nw"></span><span class="ce-h" data-h="ne"></span><span class="ce-h" data-h="sw"></span><span class="ce-h" data-h="se"></span></div>'
    + `<div class="ce-cvframe" data-cvframe hidden>${Object.keys(HANDLES).map((h) => `<span class="ce-ch" data-ch="${h}"></span>`).join('')}<b class="ce-cvsize" data-cvread></b></div></div>`
    + '<div class="ce-cvbar" data-cvbar hidden><span data-cvinfo></span><button type="button" class="ce-ib" data-cvact="cancel">Cancel</button><button type="button" class="ce-ib" data-cvact="reset">Reset</button><button type="button" class="ce-ib ce-ok" data-cvact="done">✓ Done</button></div>';
  barEl.innerHTML = `
    <button type="button" class="ce-ib" data-b="undo" title="Undo (Ctrl+Z)">↶ Undo</button><button type="button" class="ce-ib" data-b="redo" title="Redo (Ctrl+Shift+Z)">↷ Redo</button>
    <button type="button" class="ce-ib" data-b="reset" title="Back to the original">Reset</button><span class="sep"></span>
    <button type="button" class="ce-ib" data-b="compare" aria-pressed="false" title="Original and edited side by side">Compare</button><span class="sep"></span>
    <button type="button" class="ce-ib" data-b="zout" title="Zoom out">−</button><span class="ce-zoom" data-zoom>Fit</span><button type="button" class="ce-ib" data-b="zin" title="Zoom in">+</button>
    <button type="button" class="ce-ib" data-b="fit">Fit</button><button type="button" class="ce-ib" data-b="z100">100%</button><span class="sep"></span>
    <button type="button" class="ce-ib" data-b="canvas" title="Drag the edges of the canvas">⤢ Canvas</button>
    <button type="button" class="ce-ib" data-b="full" title="Full screen">⛶ Full screen</button>
    <button type="button" class="ce-ib ce-only-small" data-b="layers" aria-pressed="false">☰ Layers</button>`;
  const rsideEl = document.createElement('div'); rsideEl.className = 'ce-lpanel';
  rsideEl.innerHTML = `
    <div class="ce-rhead"><strong>Layers</strong><span data-lcount></span></div>
    <div class="ce-chips ce-radd"><button type="button" class="ce-chip" data-addimg="file">+ Image</button><button type="button" class="ce-chip" data-addimg="library">${mediaHost() ? '+ My Gallery' : '+ Library'}</button>
      <button type="button" class="ce-chip" data-addempty>+ Empty layer</button>
      <button type="button" class="ce-chip" data-add="text">+ Text</button><button type="button" class="ce-chip" data-add="rect">+ Shape</button></div>
    <p class="ce-active" data-active></p>
    <ul class="ce-llist" data-llist></ul>
    <div class="ce-lctl" data-lctl></div>`;

  const $ = (s, el = sideEl) => el.querySelector(s);
  const $$ = (s, el = sideEl) => [...el.querySelectorAll(s)];
  const cv = $('[data-cv]', stageEl); const wrap = $('[data-wrap]', stageEl); const cropEl = $('[data-crop]', stageEl); const ov = $('[data-ov]', stageEl);
  const frameEl = $('[data-cvframe]', stageEl); const cvbar = $('[data-cvbar]', stageEl); const cvback = $('[data-cvback]', stageEl);

  function attach() {
    side.replaceChildren(sideEl); stage.replaceChildren(stageEl); bar.replaceChildren(barEl);
    if (rside) { rside.replaceChildren(rsideEl); d.classList.add('ce-has-r'); }
    stage.classList.add('ce-img'); schedule();
  }
  function detach() { d.classList.remove('ce-has-r', 'ce-show-layers'); stage.classList.remove('ce-img', 'cvmode'); }
  attach();

  /* ---------------------------------------------------- restore draft -- */
  const saved = autosave.read(key);
  if (saved?.v && JSON.stringify(saved.v) !== last && P.isEdited(saved.v)) {
    const box = $('[data-restore]');
    box.innerHTML = `<div class="ce-banner">Unsaved edits of this file from ${esc(new Date(saved.at).toLocaleString())} were found.<div class="ce-chips"><button type="button" class="ce-chip" data-restore-yes>Restore them</button><button type="button" class="ce-chip" data-restore-no>Start again</button></div></div>`;
    box.onclick = (e) => {
      if (e.target.closest('[data-restore-yes]')) { r = merge(P.blankRecipe(), saved.v); ensureBase(); layerSel = -1; selected = -1; commit(); sync(); }
      if (e.target.closest('[data-restore-yes],[data-restore-no]')) box.innerHTML = '';
    };
  }

  /* -------------------------------------------------- state & history -- */
  /** The picture as a layer (recipes made before Phase 6 place it with canvas x, y and baseOpacity). */
  function ensureBase() {
    if (P.findBase(r.layers)) return;
    const C = P.canvasSize(img, r), B = P.baseSize(img, r);
    r.layers.unshift({ type: 'base', name: 'Picture', x: r.canvas ? +(r.canvas.x / C.w).toFixed(5) : 0, y: r.canvas ? +(r.canvas.y / C.h).toFixed(5) : 0,
      w: r.canvas ? +(B.w / C.w).toFixed(5) : 1, h: r.canvas ? +(B.h / C.h).toFixed(5) : 1, rotate: 0, opacity: r.baseOpacity ?? 100 });
    r.baseOpacity = 100;
    if (layerSel >= 0) layerSel++;
  }
  /** Crop, rotation or pixel size changed the picture: keep its scale on a canvas. */
  function keepBaseScale() {
    const B = P.baseSize(img, r);
    if (lastB && r.canvas && (B.w !== lastB.w || B.h !== lastB.h)) {
      const l = r.layers.find((x) => x.type === 'base');
      if (l) {
        const cx = l.x + l.w / 2, cy = l.y + l.h / 2;
        l.w = +(l.w * B.w / lastB.w).toFixed(5); l.h = +(l.h * B.h / lastB.h).toFixed(5);
        l.x = +(cx - l.w / 2).toFixed(5); l.y = +(cy - l.h / 2).toFixed(5);
      }
    }
    lastB = B;
  }
  function commit() {
    keepBaseScale();
    const now = JSON.stringify(r);
    if (now === last) return;
    undo.push(last); redo.length = 0; last = now;
    autosave.write(key, r);
    sync(); schedule(); loadAssets();
  }
  function restore(json) {
    r = JSON.parse(json); last = json; selected = Math.min(selected, r.overlays.length - 1); layerSel = Math.min(layerSel, r.layers.length - 1); lastB = P.baseSize(img, r);
    autosave.write(key, r); sync(); schedule(); loadAssets();
  }
  /** Load pictures used by layers or replaced areas, then draw again. */
  function loadAssets() {
    const missing = P.assetsOf(r).filter((u) => !assets.has(u));
    if (missing.length) P.preload(r, assets).then(() => { schedule(); if (P.assetsOf(r).some((u) => assets.get(u) === null)) toast('A picture used by a layer could not be loaded. It is shown as an empty frame.', 'error'); });
  }

  /** Put the recipe values into the controls. */
  /** Light & colour and Effects change the selected layer; with no layer (or the picture) selected, the picture. */
  const fxLayer = () => { const l = r.layers[layerSel]; return l && l !== P.findBase(r.layers)?.layer ? l : null; };
  const fxPath = (k) => (fxLayer() && /^(adjust|effects)\./.test(k) ? `layers.${layerSel}.${k}` : k);
  const FX0 = { 'effects.filter': 'none', 'effects.grayscale': false, 'effects.bw': false };
  const val = (k) => (k.startsWith('_') ? tools[k.slice(1)] : get(r, fxPath(k)) ?? (/^(adjust|effects)\./.test(k) ? (k in FX0 ? FX0[k] : 0) : undefined));
  function sync() {
    $$('[data-k]').forEach((el) => {
      const v = val(el.dataset.k);
      if (el.type === 'checkbox') el.checked = !!v; else if (v != null) el.value = v;
      showNum($(`[data-out="${CSS.escape(el.dataset.k)}"]`), v);
    });
    $$('[data-aspect]').forEach((b) => b.setAttribute('aria-pressed', String(b.dataset.aspect === r.aspect)));
    $$('[data-filter]').forEach((b) => b.setAttribute('aria-pressed', String(b.dataset.filter === val('effects.filter'))));
    const fl = fxLayer();
    $$('[data-fxfor]').forEach((el) => { el.textContent = `Changes apply to: ${fl ? lname(fl) : 'the picture'}${fl ? '' : ' (select a layer in the Layers panel to change only that layer)'}`; });
    $$('[data-bg]').forEach((b) => b.setAttribute('aria-pressed', String(b.dataset.bg === r.background.mode)));
    $$('[data-sw]').forEach((b) => b.setAttribute('aria-pressed', String(val(b.dataset.sw) === b.dataset.c)));
    $('[data-bg-color]').hidden = r.background.mode !== 'color';
    $('[data-bg-blur]').hidden = r.background.mode !== 'blur';
    $('[data-bg-image]').hidden = r.background.mode !== 'image';
    $('[data-bg-mask]').hidden = r.background.mode === 'original';
    $('[data-crop-mode]').setAttribute('aria-pressed', String(mode === 'crop'));
    $('[data-crop-apply]').hidden = mode !== 'crop';
    const cs = P.croppedSize(img, r);
    $('[data-rw]').value = r.resize?.w || ''; $('[data-rh]').value = r.resize?.h || '';
    $('[data-rw]').placeholder = cs.w; $('[data-rh]').placeholder = cs.h;
    $('[data-size]').textContent = `Original ${fullW} × ${fullH}px · after crop ${cs.w} × ${cs.h}px${r.resize ? ` · saved at ${r.resize.w} × ${r.resize.h}px` : ''}`;
    { const o = outSize(); $('[data-outsize]').textContent = `Saved as ${o.w} × ${o.h}px at ${o.dpi} DPI (${(o.w / o.dpi * 2.54).toFixed(1)} × ${(o.h / o.dpi * 2.54).toFixed(1)} cm when printed)${r.output?.w ? ` · resampled: ${(P.RESAMPLE.find((m) => m[0] === r.output.method) || P.RESAMPLE[0])[1]}` : ''}`; }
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
    else out = P.render(base, r, { maxSide: max, bgImage, selected, assets, origin: img, info });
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
    if (mode === 'canvas') placeFrame();
    drawOv(); thumbs();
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
  const WHOLE = { x: 0, y: 0, w: 1, h: 1 };
  const isPaint = () => ['paint', 'erase', 'blur', 'maskhide', 'maskreveal'].includes(mode);
  let move = null;
  /** A point on the canvas (0..1) in the layer's own box (0..1), undoing its rotation and flips. */
  function toLocal(l, p) {
    const W = cv.width, H = cv.height, a = (l.rotate || 0) * Math.PI / 180;
    const dx = p.x * W - (l.x + l.w / 2) * W, dy = p.y * H - (l.y + l.h / 2) * H;
    const ux = dx * Math.cos(a) + dy * Math.sin(a), uy = -dx * Math.sin(a) + dy * Math.cos(a);
    let x = ux / (l.w * W) + 0.5, y = uy / (l.h * H) + 0.5;
    if (l.flipH) x = 1 - x; if (l.flipV) y = 1 - y;
    return [+x.toFixed(5), +y.toFixed(5)];
  }
  function hitAt(p) {
    const g = cv.getContext('2d');
    for (let i = r.overlays.length - 1; i >= 0; i--) {
      if (r.overlays[i].hidden) continue;
      const b = P.overlayBox(g, cv.width, cv.height, r.overlays[i]);
      const px = p.x * cv.width, py = p.y * cv.height;
      if (px >= b.x - 6 && px <= b.x + b.w + 6 && py >= b.y - 6 && py <= b.y + b.h + 6) return { o: i };
    }
    for (let i = r.layers.length - 1; i >= 0; i--) {
      const l = r.layers[i];
      if (!l.hidden && l.type !== 'paint' && P.hitLayer(l, p.x, p.y, cv.width, cv.height)) return { l: i };
    }
    return {};
  }

  /* Gestures. One pointer: draw, move a layer, drag a handle, or pan when zoomed. Two touch points: pinch to zoom
     and pan (any stroke in progress is undone). While a pen is in use, touches never draw (palm rejection). */
  const pointers = new Map();
  let gesture = null; let penAt = 0; let spaceDown = false;
  const fitScale = () => (cv.getBoundingClientRect().width / cv.width) || 1;
  function cancelAction() {
    if (draft?.kind === 'poly') return;
    if (draft?.s0) { sel = draft.s0; draft = null; sync(); return drawOv(); }
    if (draft || move) { r = JSON.parse(last); draft = null; move = null; sync(); schedule(); }
  }
  function zoomAround(z, cx, cy) {
    const before = cv.getBoundingClientRect(); const s0 = before.width / cv.width || 1;
    const u = { x: (cx - before.left) / s0, y: (cy - before.top) / s0 };
    zoom = Math.min(8, Math.max(0.05, z)); applyZoom();
    const after = cv.getBoundingClientRect(); const s1 = after.width / cv.width || 1;
    stage.scrollLeft += after.left + u.x * s1 - cx; stage.scrollTop += after.top + u.y * s1 - cy;
  }
  function onDown(e) {
    if (!stage.contains(stageEl) || compare || aiCompare || !stageEl.contains(wrap)) return;
    if (e.target.closest('.ce-crop, .ce-cvframe, .ce-cvbar, .ce-busy, .ce-compare')) return;
    if (e.pointerType === 'pen') penAt = Date.now();
    pointers.set(e.pointerId, { x: e.clientX, y: e.clientY, type: e.pointerType });
    try { stage.setPointerCapture(e.pointerId); } catch { /* pointer already gone */ }
    const touches = [...pointers.values()].filter((q) => q.type === 'touch');
    if (touches.length >= 2) {
      cancelAction();
      const [a, b] = touches; const mid = { x: (a.x + b.x) / 2, y: (a.y + b.y) / 2 };
      const rect = cv.getBoundingClientRect(); const s0 = rect.width / cv.width || 1;
      gesture = { kind: 'pinch', d0: Math.max(10, Math.hypot(a.x - b.x, a.y - b.y)), z0: zoom || fitScale(), u: { x: (mid.x - rect.left) / s0, y: (mid.y - rect.top) / s0 } };
      return;
    }
    if (pointers.size > 1 || gesture) return;
    if (e.pointerType === 'touch' && isPaint() && Date.now() - penAt < 15000) { gesture = { kind: 'ignore' }; return; }
    if (e.button === 1 || (e.button === 0 && spaceDown)) { gesture = { kind: 'pan', x: e.clientX, y: e.clientY }; return; }
    if (e.button > 0) return;
    e.preventDefault();
    startAction(e);
  }
  function onMove(e) {
    const q = pointers.get(e.pointerId);
    if (q) { q.x = e.clientX; q.y = e.clientY; }
    if (gesture?.kind === 'pinch') {
      const t = [...pointers.values()].filter((v) => v.type === 'touch'); if (t.length < 2) return;
      const [a, b] = t; const mid = { x: (a.x + b.x) / 2, y: (a.y + b.y) / 2 };
      zoom = Math.min(8, Math.max(0.05, gesture.z0 * Math.hypot(a.x - b.x, a.y - b.y) / gesture.d0)); applyZoom();
      const rect = cv.getBoundingClientRect(); const s1 = rect.width / cv.width || 1;
      stage.scrollLeft += rect.left + gesture.u.x * s1 - mid.x; stage.scrollTop += rect.top + gesture.u.y * s1 - mid.y;
      return;
    }
    if (gesture?.kind === 'pan') { stage.scrollLeft -= e.clientX - gesture.x; stage.scrollTop -= e.clientY - gesture.y; gesture.x = e.clientX; gesture.y = e.clientY; return; }
    if (gesture) return;
    if (!stageEl.contains(wrap) || mode === 'crop' || mode === 'canvas') return;
    const p = ptr(e);
    if (isPaint()) { brushAt = p; if (!draft) return drawOv(); }
    if (draft) return draftMove(p);
    if (!move) return;
    const o = move.kind === 'overlay' ? r.overlays[selected] : r.layers[layerSel];
    if (!o) return;
    o.x = +(move.ox + p.x - move.p.x).toFixed(4); o.y = +(move.oy + p.y - move.p.y).toFixed(4); schedule(true);
  }
  function onUp(e) {
    pointers.delete(e.pointerId);
    if (gesture) { if (!pointers.size) gesture = null; return; }
    if (draft && draft.kind !== 'poly') return draftUp();
    if (move) { move = null; commit(); }
  }
  function startAction(e) {
    if (mode === 'crop' || mode === 'canvas') return;
    const p = ptr(e);
    const hd = e.target.closest?.('[data-hd]');
    if (hd) return startHandle(hd.dataset.hd);
    if (mode === 'select') return selectDown(e, p);
    if (isPaint()) return paintDown(p);
    let hit = hitAt(p);
    const cur = r.layers[layerSel];   // an empty layer chosen in the panel is moved by dragging anywhere on it
    if (hit.o == null && cur?.type === 'paint' && !cur.hidden && P.hitLayer(cur, p.x, p.y, cv.width, cv.height)) hit = { l: layerSel };
    if (hit.o != null) {
      selected = hit.o; layerSel = -1; editMask = false; sync(); schedule();
      const o = r.overlays[hit.o]; move = { kind: 'overlay', p, ox: o.x, oy: o.y };
      return;
    }
    selected = -1;
    if (hit.l !== layerSel) editMask = false;
    layerSel = hit.l ?? -1; sync(); schedule();
    const l = r.layers[layerSel];
    if (l && !l.locked) {
      if (l.type === 'base' || P.findBase([l])) ensureCanvas();
      move = { kind: 'layer', p, ox: l.x, oy: l.y };
    } else if (!l && zoom) gesture = { kind: 'pan', x: e.clientX, y: e.clientY };
  }
  stage.addEventListener('pointerdown', onDown);
  stage.addEventListener('pointermove', onMove);
  stage.addEventListener('pointerup', onUp);
  stage.addEventListener('pointercancel', onUp);
  const onLeave = (e) => { if (e.pointerType !== 'touch' && !draft) { brushAt = null; if (isPaint()) drawOv(); } };
  stage.addEventListener('pointerleave', onLeave);
  const onWheel = (e) => {
    if (!stage.contains(stageEl) || !(e.ctrlKey || e.metaKey) || !stageEl.contains(wrap)) return;
    e.preventDefault();   // Ctrl + wheel (and trackpad pinch): zoom around the pointer
    zoomAround((zoom || fitScale()) * Math.exp(-e.deltaY / 300), e.clientX, e.clientY);
  };
  stage.addEventListener('wheel', onWheel, { passive: false });
  cv.addEventListener('dblclick', () => { if (mode === 'select' && selTool === 'poly' && draft) finishPoly(); });
  const spaceKeys = (e) => { if (e.code === 'Space' && !e.target.closest?.('input, textarea, select, button')) { spaceDown = e.type === 'keydown'; if (spaceDown) e.preventDefault(); } };
  document.addEventListener('keydown', spaceKeys); document.addEventListener('keyup', spaceKeys);

  /* ------------------------------------------------ brushes on a layer -- */
  let brushAt = null;
  function paintTarget() {
    if (layerSel < 0) { const b = r.layers.findIndex((l) => l.type === 'base'); if (b >= 0) { layerSel = b; editMask = false; } }
    return r.layers[layerSel] || null;
  }
  /** The selection's outline in the layer's own box (0..1), so a stroke or cut stays inside it on that layer. */
  const selPoints = (x) => (x.type === 'rect' ? (({ x: a, y: b, w, h }) => [[a, b], [a + w, b], [a + w, b + h], [a, b + h]])(P.shapeBox(x)) : x.pts);
  const localSel = (l) => ({ pts: selPoints(sel).map(([x, y]) => toLocal(l, { x, y })) });
  function paintDown(p) {
    const l = paintTarget();
    if (!l) return toast('Select a layer to paint on in the Layers panel.', 'error');
    if (l.hidden) return toast('This layer is hidden. Show it before painting on it.', 'error');
    if (l.locked) return toast('This layer is locked. Unlock it in the Layers panel to paint on it.', 'error');
    const q = toLocal(l, p); const ls = sel ? localSel(l) : null;
    let s;
    if (mode === 'paint' || mode === 'erase') {
      editMask = false;
      s = mode === 'paint' ? { op: 'paint', color: tools.pcolor, size: tools.psize, soft: tools.psoft, opacity: tools.popac, pts: [q] }
        : { op: 'erase', size: tools.esize, soft: tools.esoft, opacity: tools.eopac, pts: [q] };
      if (ls) s.sel = ls;
      (l.edits ||= []).push(s);
    } else if (mode === 'blur') {
      const b = { size: tools.bsize, strength: tools.bstrength, radius: tools.bradius, soft: tools.bsoft, feather: tools.bfeather, opacity: tools.bopac, pts: [q] };
      if (ls) b.sel = ls;
      if (editMask && l.mask) l.mask.strokes.push(s = { mode: 'blur', ...b }); else (l.edits ||= []).push(s = { op: 'blur', ...b });
    } else {
      if (!l.mask) l.mask = { strokes: [], invert: false };
      editMask = true;
      s = { mode: mode === 'maskhide' ? 'hide' : 'reveal', size: tools.msize, soft: tools.msoft, opacity: tools.mopac, pts: [q] };
      if (ls) s.sel = ls;
      l.mask.strokes.push(s);
    }
    draft = { kind: 'paint', l, s };
    sync(); schedule(true);
  }
  function paintMove(p) {
    const { l, s } = draft;
    const q = toLocal(l, p); const z = s.pts.at(-1);
    const W = l.w * cv.width, H = l.h * cv.height;
    if (Math.hypot((q[0] - z[0]) * W, (q[1] - z[1]) * H) > Math.max(1.5, (s.size / 100) * Math.max(W, H) / 6)) { s.pts.push(q); schedule(true); }
    drawOv();
  }
  /** Changes the brush panel works on now: the mask's strokes, or the layer's own changes (older blur strokes included). */
  function strokeList() {
    const l = r.layers[layerSel]; if (!l) return null;
    return editMask && l.mask ? l.mask.strokes : l.edits?.length ? l.edits : l.blurs || null;
  }

  /* ------------------------------------------------ handles on a layer -- */
  function startHandle(h) {
    const l = r.layers[layerSel]; if (!l || l.locked || !HANDLES[h]) return;
    if (l.type === 'base' || P.findBase([l])) ensureCanvas();
    draft = { kind: 'handle', hx: HANDLES[h][0], hy: HANDLES[h][1], l0: { ...l } };
  }
  /** Corners resize in proportion; edges stretch one side. The opposite side stays where it is (rotation included). */
  function handleMove(p) {
    const l = r.layers[layerSel]; if (!l) return;
    const W = cv.width, H = cv.height, l0 = draft.l0, { hx, hy } = draft;
    const w0 = l0.w * W, h0 = l0.h * H, cx = (l0.x + l0.w / 2) * W, cy = (l0.y + l0.h / 2) * H, a = (l0.rotate || 0) * Math.PI / 180;
    const dx = p.x * W - cx, dy = p.y * H - cy;
    const ux = dx * Math.cos(a) + dy * Math.sin(a), uy = -dx * Math.sin(a) + dy * Math.cos(a);
    const ax = -hx * w0 / 2, ay = -hy * h0 / 2;
    let nw = w0, nh = h0;
    if (hx && hy) { const k = Math.max(0.02, ((ux - ax) * hx * w0 + (uy - ay) * hy * h0) / (w0 * w0 + h0 * h0)); nw = w0 * k; nh = h0 * k; }
    else if (hx) nw = Math.max(4, hx * (ux - ax)); else nh = Math.max(4, hy * (uy - ay));
    const lx = hx ? ax + hx * nw / 2 : 0, ly = hy ? ay + hy * nh / 2 : 0;
    const ncx = cx + lx * Math.cos(a) - ly * Math.sin(a), ncy = cy + lx * Math.sin(a) + ly * Math.cos(a);
    l.w = +(nw / W).toFixed(5); l.h = +(nh / H).toFixed(5); l.x = +((ncx - nw / 2) / W).toFixed(5); l.y = +((ncy - nh / 2) / H).toFixed(5);
    schedule(true); drawOv();
  }

  /* ----------------------------------------------------- selections -- */
  /** A shape drawn by dragging a box: rectangle, ellipse, octagon, triangle, hexagon or star (in 0..1 of the canvas). */
  function boxShape(tool, b) {
    if (tool === 'rect') return { type: 'rect', ...b };
    const { x, y, w, h } = b; const cx = x + w / 2, cy = y + h / 2;
    const ring = (n, start, radii = [1]) => Array.from({ length: n }, (_, i) => { const a = start + i * 2 * Math.PI / n; const k = radii[i % radii.length]; return [cx + Math.cos(a) * w / 2 * k, cy + Math.sin(a) * h / 2 * k]; });
    const c = 0.2929;
    const pts = tool === 'ellipse' ? ring(72, 0)
      : tool === 'octagon' ? [[x + w * c, y], [x + w * (1 - c), y], [x + w, y + h * c], [x + w, y + h * (1 - c)], [x + w * (1 - c), y + h], [x + w * c, y + h], [x, y + h * (1 - c)], [x, y + h * c]]
        : tool === 'triangle' ? [[cx, y], [x + w, y + h], [x, y + h]]
          : tool === 'hexagon' ? [[x + w * 0.25, y], [x + w * 0.75, y], [x + w, cy], [x + w * 0.75, y + h], [x + w * 0.25, y + h], [x, cy]]
            : ring(10, -Math.PI / 2, [1, 0.45]);
    return { type: 'poly', kind: tool, pts };
  }
  const boxOf = (a, b) => ({ x: Math.min(a.x, b.x), y: Math.min(a.y, b.y), w: Math.abs(b.x - a.x), h: Math.abs(b.y - a.y) });
  function inSel(p) {
    const g = cv.getContext('2d'); P.shapePath(g, sel, cv.width, cv.height);
    return g.isPointInPath(p.x * cv.width, p.y * cv.height);
  }
  /** The selection moved from box b0 into box nb (resize with the handles). */
  function fitShape(s0, b0, nb) {
    if (s0.type === 'rect') return { type: 'rect', ...nb };
    const fx = (v) => nb.x + (v - b0.x) / (b0.w || 1e-6) * nb.w, fy = (v) => nb.y + (v - b0.y) / (b0.h || 1e-6) * nb.h;
    return { ...s0, pts: s0.pts.map(([x, y]) => [fx(x), fy(y)]) };
  }
  const reshapeable = () => sel?.type === 'poly' && !['free', 'ellipse'].includes(sel.kind) && sel.pts.length <= 40;
  function selectDown(e, p) {
    const sh = e.target.closest?.('[data-sh]'); const sv = e.target.closest?.('[data-sv]');
    if (sel && !draft && sv) { draft = { kind: 'selpt', i: +sv.dataset.sv, s0: structuredClone(sel) }; return; }
    if (sel && !draft && sh) { draft = { kind: 'selbox', h: HANDLES[sh.dataset.sh], b0: P.shapeBox(sel), s0: structuredClone(sel) }; return; }
    if (sel && !draft && inSel(p)) { draft = { kind: 'selmove', p0: p, s0: structuredClone(sel) }; return; }
    if (selTool === 'poly') {
      if (!draft) { draft = { kind: 'poly', pts: [[p.x, p.y]], hover: p }; return drawOv(); }
      const [fx, fy] = draft.pts[0];
      const near = Math.hypot((p.x - fx) * cv.width, (p.y - fy) * cv.height) < 12 * (cv.width / cv.getBoundingClientRect().width);
      if (near && draft.pts.length > 2) return finishPoly();
      draft.pts.push([p.x, p.y]); return drawOv();
    }
    draft = selTool === 'free' ? { kind: 'free', pts: [[p.x, p.y]] } : { kind: 'box', tool: selTool, a: p, b: p };
    drawOv();
  }
  function draftMove(p) {
    if (draft.kind === 'box') draft.b = p;
    else if (draft.kind === 'free') { const l = draft.pts.at(-1); if (Math.hypot((p.x - l[0]) * cv.width, (p.y - l[1]) * cv.height) > 3) draft.pts.push([p.x, p.y]); }
    else if (draft.kind === 'poly') draft.hover = p;
    else if (draft.kind === 'selmove') {
      const dx = p.x - draft.p0.x, dy = p.y - draft.p0.y; const s0 = draft.s0;
      sel = s0.type === 'rect' ? { ...s0, x: s0.x + dx, y: s0.y + dy } : { ...s0, pts: s0.pts.map(([x, y]) => [x + dx, y + dy]) };
    } else if (draft.kind === 'selbox') {
      const b = draft.b0; const [hx, hy] = draft.h;
      let x0 = b.x, y0 = b.y, x1 = b.x + b.w, y1 = b.y + b.h;
      if (hx < 0) x0 = p.x; if (hx > 0) x1 = p.x; if (hy < 0) y0 = p.y; if (hy > 0) y1 = p.y;
      sel = fitShape(draft.s0, b, { x: Math.min(x0, x1), y: Math.min(y0, y1), w: Math.max(0.002, Math.abs(x1 - x0)), h: Math.max(0.002, Math.abs(y1 - y0)) });
    } else if (draft.kind === 'selpt') { sel = { ...sel, pts: sel.pts.map((q, i) => (i === draft.i ? [p.x, p.y] : q)) }; }
    else if (draft.kind === 'paint') return paintMove(p);
    else if (draft.kind === 'handle') return handleMove(p);
    drawOv();
  }
  function draftUp() {
    if (draft.kind === 'box') {
      const b = boxOf(draft.a, draft.b); const tool = draft.tool; draft = null;
      sel = b.w * cv.width > 3 && b.h * cv.height > 3 ? round(boxShape(tool, b)) : sel;
    } else if (draft.kind === 'free') {
      const pts = draft.pts; draft = null;
      if (pts.length > 2) sel = round({ type: 'poly', kind: 'free', pts });
    } else if (['selmove', 'selbox', 'selpt'].includes(draft.kind)) { draft = null; sel = round(sel); }
    else if (draft.kind === 'paint' || draft.kind === 'handle') { draft = null; return commit(); }
    else return;
    sync(); drawOv();
  }
  function finishPoly() { const pts = draft.pts; draft = null; if (pts.length > 2) sel = round({ type: 'poly', kind: 'poly', pts }); sync(); drawOv(); }
  const r5 = (v) => +v.toFixed(5);
  const round = (s) => (s.type === 'rect' ? { type: 'rect', x: r5(s.x), y: r5(s.y), w: r5(s.w), h: r5(s.h) } : { type: 'poly', ...(s.kind ? { kind: s.kind } : {}), pts: s.pts.map(([x, y]) => [r5(x), r5(y)]) });
  const selOnPicture = () => P.mapShape(sel, WHOLE, R());
  const selPending = () => !!sel && JSON.stringify(sel) !== JSON.stringify(selBase);

  /**
   * Selection actions. Each one changes only the selected layer, inside the selection, as one of that layer's own
   * edits (so it moves with the layer, and Undo takes it back). Pieces become new layers just above it.
   */
  async function selAction(a) {
    if (a === 'clear') { sel = null; selBase = null; draft = null; sync(); return drawOv(); }
    if (a === 'cancel') { sel = selBase ? structuredClone(selBase) : null; draft = null; sync(); return drawOv(); }
    if (!sel) return toast('Select an area first: choose a shape and draw on the picture.', 'error');
    if (a === 'apply') { selBase = structuredClone(sel); sync(); return drawOv(); }
    if (a === 'save') {
      const list = (r.selections ||= []);
      list.push({ name: `Selection ${list.length + 1}`, shape: structuredClone(sel) }); selBase = structuredClone(sel);
      toast('Selection saved with this picture. Load it again from Select & cut at any time.');
      return commit();
    }
    if (selected >= 0) return toast('Text and shapes are changed in “Text & shapes”. Select a picture layer in the Layers panel.', 'error');
    const l = paintTarget();
    if (!l) return toast('Select a layer in the Layers panel first.', 'error');
    if (l.locked) return toast('This layer is locked. Unlock it in the Layers panel first.', 'error');
    if (l.hidden) return toast('This layer is hidden. Show it first.', 'error');
    if (['cutlayer', 'copy', 'image'].includes(a) && full()) return;
    const feather = tools.feather; const ls = localSel(l);
    if (a === 'cut') (l.edits ||= []).push({ op: 'clear', sel: ls, feather });
    if (a === 'fill') (l.edits ||= []).push({ op: 'fill', sel: ls, color: tools.fill, feather });
    if (a === 'keep') (l.edits ||= []).push({ op: 'keep', sel: ls, feather });
    if (a === 'cutlayer' || a === 'copy') {
      const piece = structuredClone(l);
      Object.assign(piece, { name: `${lname(l)}: ${a === 'copy' ? 'copied area' : 'cut area'}`, locked: false, hidden: false });
      (piece.edits ||= []).push({ op: 'keep', sel: ls, feather });
      if (a === 'cutlayer') (l.edits ||= []).push({ op: 'clear', sel: ls, feather });
      const i = r.layers.indexOf(l); r.layers.splice(i + 1, 0, piece); layerSel = i + 1; editMask = false;
      if (P.findBase([piece])) ensureCanvas();
      toast(a === 'copy' ? 'The area is now a new layer above. Drag it to move it.' : 'Cut. The area is now a new layer above: drag it to move it.');
    }
    if (a === 'image') {
      const url = await pickImage(); if (!url) return;
      await P.preload({ layers: [{ type: 'image', src: url }], ops: [] }, assets);
      const pic = assets.get(url); if (!pic) return toast('This picture could not be opened.', 'error');
      const b = P.shapeBox(sel); const W = cv.width, H = cv.height; const ar = pic.width / pic.height;
      let w = b.w, h = (w * W / ar) / H; if (h < b.h) { h = b.h; w = (h * H * ar) / W; }
      const n = { type: 'image', src: url, name: 'Image in selection', x: b.x + (b.w - w) / 2, y: b.y + (b.h - h) / 2, w, h, rotate: 0, opacity: 100 };
      const i = r.layers.indexOf(l); r.layers.splice(i + 1, 0, n); layerSel = i + 1; editMask = false;
      n.edits = [{ op: 'keep', sel: localSel(n), feather }];
    }
    commit();
  }

  /* ------------------------------------------ outlines over the picture -- */
  const coarse = matchMedia('(pointer: coarse)').matches;
  function drawOv() {
    const W = cv.width, H = cv.height;
    ov.setAttribute('viewBox', `0 0 ${W} ${H}`);
    const k = W / (cv.getBoundingClientRect().width || W);   // one screen pixel, in canvas pixels
    const pts = (a) => a.map(([x, y]) => `${(x * W).toFixed(1)},${(y * H).toFixed(1)}`).join(' ');
    const ants = (tag, attrs) => `<${tag} ${attrs} class="ce-ants-a" stroke-width="${k * 1.5}"/><${tag} ${attrs} class="ce-ants-b" stroke-width="${k * 1.5}" stroke-dasharray="${k * 5} ${k * 4}"/>`;
    const shapeSvg = (s) => (s.type === 'rect' ? ants('rect', `x="${s.x * W}" y="${s.y * H}" width="${s.w * W}" height="${s.h * H}"`) : ants('polygon', `points="${pts(s.pts)}"`));
    let h = '';
    if (mode !== 'crop' && mode !== 'canvas') {
      if (sel) h += shapeSvg(sel);
      if (draft?.kind === 'box') h += shapeSvg(boxShape(draft.tool, boxOf(draft.a, draft.b)));
      if (sel && mode === 'select' && (!draft || /^sel/.test(draft.kind))) {   // handles to move, resize and reshape the selection
        const b = P.shapeBox(sel); const z = (coarse ? 11 : 6) * k;
        const at = { nw: [b.x, b.y], n: [b.x + b.w / 2, b.y], ne: [b.x + b.w, b.y], e: [b.x + b.w, b.y + b.h / 2], se: [b.x + b.w, b.y + b.h], s: [b.x + b.w / 2, b.y + b.h], sw: [b.x, b.y + b.h], w: [b.x, b.y + b.h / 2] };
        h += `<rect x="${b.x * W}" y="${b.y * H}" width="${b.w * W}" height="${b.h * H}" class="ce-selbox" stroke-width="${k}"/>`;
        h += Object.entries(at).map(([n, [x, y]]) => `<rect data-sh="${n}" x="${x * W - z}" y="${y * H - z}" width="${z * 2}" height="${z * 2}" class="ce-rs ce-sh" stroke-width="${k * 2}"/>`).join('');
        if (reshapeable()) h += sel.pts.map(([x, y], i) => `<circle data-sv="${i}" cx="${x * W}" cy="${y * H}" r="${z * 0.9}" class="ce-pt ce-sv" stroke-width="${k * 1.5}"/>`).join('');
      }
      if (draft?.kind === 'free') h += ants('polyline', `points="${pts(draft.pts)}"`);
      if (draft?.kind === 'poly') {
        h += ants('polyline', `points="${pts([...draft.pts, [draft.hover.x, draft.hover.y]])}"`);
        h += draft.pts.map(([x, y], i) => `<circle cx="${x * W}" cy="${y * H}" r="${k * (i ? 3 : 5)}" class="ce-pt"/>`).join('');
      }
      const l = r.layers[layerSel];
      if (l && !l.hidden) {
        const c = P.layerCorners(l, W, H);
        h += `<polygon points="${c.map(([x, y]) => `${x.toFixed(1)},${y.toFixed(1)}`).join(' ')}" class="ce-lbox${editMask ? ' is-mask' : ''}" stroke-width="${k * 1.5}" stroke-dasharray="${k * 6} ${k * 4}"/>`;
        if (!l.locked && !isPaint() && mode !== 'select' && !draft?.kind?.match(/paint/)) {
          const mid = (a, b) => [(a[0] + b[0]) / 2, (a[1] + b[1]) / 2];
          const at = { nw: c[0], ne: c[1], se: c[2], sw: c[3], n: mid(c[0], c[1]), e: mid(c[1], c[2]), s: mid(c[2], c[3]), w: mid(c[3], c[0]) };
          const big = (coarse ? 13 : 8) * k, small = (coarse ? 11 : 6) * k;
          h += Object.entries(at).map(([n, [x, y]]) => { const z = n.length === 2 ? big : small; return `<rect data-hd="${n}" x="${x - z}" y="${y - z}" width="${z * 2}" height="${z * 2}" rx="${n.length === 2 ? 0 : z}" class="ce-rs" stroke-width="${k * 2}"/>`; }).join('');
        }
      }
      if (isPaint() && brushAt) {
        const t = r.layers[layerSel] || r.layers.find((x) => x.type === 'base');
        const size = { blur: tools.bsize, paint: tools.psize, erase: tools.esize }[mode] ?? tools.msize;
        const rad = t ? size / 100 * Math.max(t.w * W, t.h * H) : 10 * k;
        h += `<circle cx="${brushAt.x * W}" cy="${brushAt.y * H}" r="${rad}" class="ce-brush ${mode}" stroke-width="${k * 1.5}"/>`;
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
      showNum($(`[data-out="${CSS.escape(el.dataset.k)}"]`, box), v);
    });
    $$('[data-sw]', box).forEach((b) => b.setAttribute('aria-pressed', String(get(r, b.dataset.sw) === b.dataset.c)));
  }

  /* ------------------------------------------------ tool panels state -- */
  const lname = (l) => l.name || { base: 'Picture', clip: 'Piece of the picture', group: 'Merged layer', paint: 'Empty layer' }[l.type] || 'Image';
  const oname = (o) => o.name || (o.type === 'text' ? String(o.text || 'Text').split('\n')[0].slice(0, 40) : { rect: 'Rectangle', ellipse: 'Ellipse', line: 'Line' }[o.type] || 'Shape');
  function setMode(m) {
    if (mode === 'crop') leaveCrop(false);
    if (mode === 'canvas') leaveCanvasMode(false);
    mode = mode === m ? 'view' : m; draft = null;
    if (!isPaint()) brushAt = null;
    sync(); drawOv();
  }
  function syncTools() {
    $$('[data-seltool]').forEach((b) => b.setAttribute('aria-pressed', String(mode === 'select' && b.dataset.seltool === selTool)));
    const tl = r.layers[layerSel] || (selected < 0 ? r.layers.find((x) => x.type === 'base') : null);
    const target = selected >= 0 ? 'a text or shape (choose a picture layer in the Layers panel)' : tl ? `“${lname(tl)}”` : 'no layer';
    $('[data-selfor]').textContent = `Works on: ${target}${sel ? ' · inside the selection' : ''}`;
    $('[data-selnote]').textContent = mode === 'select'
      ? (sel ? 'Drag inside the selection to move it; use the handles to resize it. Apply keeps it; Cancel goes back. Drag outside it to start a new one. '
        : '') + ({ free: 'Hold down and draw around the area.', poly: 'Click to add corners; click the first corner, double-click or press Enter to close. Esc cancels.' }[selTool] || 'Drag over the area to select it.')
      : sel ? 'An area is selected. Choose what to do with it below, or use the brushes and eraser inside it.' : 'Choose a shape, then draw on the picture.';
    $$('[data-selacts] [data-selact], [data-selact=save], [data-selact=clear]').forEach((b) => { b.disabled = !sel; });
    $('[data-selact=apply]').disabled = !selPending(); $('[data-selact=cancel]').disabled = !selPending() && !draft;
    const saved = r.selections || [];
    $('[data-saved-sels]').innerHTML = saved.length ? `<p class="ce-sub">Saved selections</p><div class="ce-chips">${saved.map((x, i) => `<span class="ce-savedsel"><button type="button" class="ce-chip" data-loadsel="${i}">${esc(x.name)}</button><button type="button" class="ce-chip" data-delsel="${i}" aria-label="Delete ${esc(x.name)}">×</button></span>`).join('')}</div>` : '';
    $$('[data-brush]').forEach((b) => b.setAttribute('aria-pressed', String(mode === b.dataset.brush)));
    const masking = mode === 'maskhide' || mode === 'maskreveal';
    const set = masking ? 'mask' : mode === 'erase' ? 'erase' : mode === 'paint' ? 'paint' : 'blur';
    $$('[data-bset]').forEach((x) => { x.hidden = x.dataset.bset !== set; });
    $$('[data-sw="_pcolor"]').forEach((b) => b.setAttribute('aria-pressed', String(b.dataset.c === tools.pcolor)));
    const pl = r.layers[layerSel];
    const what = { paint: 'Painting on', erase: 'Erasing on', blur: 'Blurring on', maskhide: 'Hiding with the mask of', maskreveal: 'Revealing with the mask of' }[mode];
    $('[data-brushnote]').textContent = isPaint()
      ? `${what}: ${pl ? `“${lname(pl)}”` : 'the picture'}${pl && mode === 'blur' && editMask && pl.mask ? ' (its mask)' : ''}${sel ? ' · only inside the selection' : ''}. Other layers do not change.`
      : 'Choose a tool, then paint on the picture. Select the layer to change in the Layers panel first.';
    $('[data-bundo]').disabled = !strokeList()?.length; $('[data-bclear]').disabled = !strokeList()?.length && !r.layers[layerSel]?.blurs?.length;
    $('[data-active]', rsideEl).innerHTML = pl ? `Active layer: <strong>${esc(lname(pl))}</strong>${editMask && pl.mask ? ' · editing its mask' : ''}` : r.overlays[selected] ? `Active: <strong>${esc(oname(r.overlays[selected]))}</strong>` : 'No layer selected: tools work on the picture.';
    const C = P.canvasSize(img, r), B = P.baseSize(img, r);
    const act = document.activeElement;
    if (!act?.matches?.('[data-cvw],[data-cvh]')) {
      const pct = tools.cvunit === 'pct';
      $('[data-cvw]').value = pct ? Math.round(C.w / B.w * 100) : C.w; $('[data-cvh]').value = pct ? Math.round(C.h / B.h * 100) : C.h;
    }
    $$('[data-anchor]').forEach((b) => b.setAttribute('aria-pressed', String(b.dataset.anchor === tools.anchor)));
    $('[data-cvbg]').setAttribute('aria-pressed', String(r.canvas?.bg === 'transparent'));
    $('[data-cvsize]').textContent = r.canvas ? `Canvas ${C.w} × ${C.h}px · picture ${B.w} × ${B.h}px` : `The canvas is the picture itself (${B.w} × ${B.h}px).`;
    $('[data-b=canvas]', barEl).setAttribute('aria-pressed', String(mode === 'canvas'));
    const area = $('[data-ai-area]'); if (area && ai?.configured && ai?.allowed) { area.disabled = !sel; if (!sel) area.checked = false; }
    layerList(); layerCtl();
    cv.style.cursor = mode === 'select' || isPaint() ? 'crosshair' : '';
  }

  /* --------------------------------------------------------- canvas -- */
  function ensureCanvas() { if (!r.canvas) { const B = P.baseSize(img, r); r.canvas = { w: B.w, h: B.h, x: 0, y: 0, bg: '#ffffff' }; } }
  /**
   * New canvas of w × h pixels whose top-left corner is at dx, dy (pixels of the current canvas; may be negative).
   * Every layer and text keeps its place and size on the page.
   */
  function reframe(dx, dy, w, h) {
    const old = P.canvasSize(img, r);
    w = Math.max(16, Math.min(MAX_CANVAS, Math.round(w))); h = Math.max(16, Math.min(MAX_CANVAS, Math.round(h)));
    const mx = (v) => +((v * old.w - dx) / w).toFixed(5), my = (v) => +((v * old.h - dy) / h).toFixed(5);
    r.layers.forEach((l) => { l.x = mx(l.x); l.y = my(l.y); l.w = +(l.w * old.w / w).toFixed(5); l.h = +(l.h * old.h / h).toFixed(5); });
    r.overlays.forEach((o) => { o.x = mx(o.x); o.y = my(o.y); if (o.w != null) { o.w = o.w * old.w / w; o.h = o.h * old.h / h; } });
    const b = P.findBase(r.layers)?.rect || WHOLE;
    r.canvas = { w, h, x: Math.round(b.x * w), y: Math.round(b.y * h), bg: r.canvas?.bg ?? '#ffffff' };
    sel = null;
  }
  const basePx = () => { const C = P.canvasSize(img, r); const b = P.findBase(r.layers)?.rect || WHOLE; return { x: b.x * C.w, y: b.y * C.h, w: b.w * C.w, h: b.h * C.h }; };
  function setCanvas(w, h, anchor = tools.anchor) {
    const b = basePx();
    w = Math.max(16, Math.min(MAX_CANVAS, Math.round(w))); h = Math.max(16, Math.min(MAX_CANVAS, Math.round(h)));
    const ax = anchor.includes('l') ? 0 : anchor.includes('r') ? 1 : 0.5, ay = anchor.includes('t') ? 0 : anchor.includes('b') ? 1 : 0.5;
    reframe(b.x - (w - b.w) * ax, b.y - (h - b.h) * ay, w, h);
    commit();
  }
  function fitCanvas() {
    if (!r.canvas) return;
    const b = basePx(); const B = P.baseSize(img, r);
    reframe(b.x, b.y, b.w, b.h);
    const l = r.layers.find((x) => x.type === 'base');
    if (l && Math.round(b.w) === B.w && Math.round(b.h) === B.h && !l.rotate) { Object.assign(l, { x: 0, y: 0, w: 1, h: 1 }); r.canvas = null; }
    commit();
  }

  /* Canvas resize mode: drag the frame's edges and corners outwards (to extend) or inwards (to trim), or drag inside it to move it. */
  function enterCanvasMode() {
    if (mode === 'crop') leaveCrop(false);
    mode = 'canvas'; draft = null; zoom = 0; cvFrame = { x: 0, y: 0, w: 1, h: 1 };
    stage.classList.add('cvmode'); frameEl.hidden = false; cvbar.hidden = false; cvback.hidden = false;
    sync(); schedule();
  }
  function leaveCanvasMode(apply) {
    const f = cvFrame; mode = 'view'; cvFrame = null; fdrag = null;
    stage.classList.remove('cvmode'); frameEl.hidden = true; cvbar.hidden = true; cvback.hidden = true;
    const C = P.canvasSize(img, r);
    if (apply && f && (Math.abs(f.x) * C.w >= 0.5 || Math.abs(f.y) * C.h >= 0.5 || Math.abs(f.w - 1) * C.w >= 0.5 || Math.abs(f.h - 1) * C.h >= 0.5)) {
      ensureCanvas(); reframe(f.x * C.w, f.y * C.h, f.w * C.w, f.h * C.h); return commit();
    }
    sync(); schedule();
  }
  function placeFrame() {
    const f = cvFrame; if (!f) return;
    const box = { left: `${f.x * 100}%`, top: `${f.y * 100}%`, width: `${f.w * 100}%`, height: `${f.h * 100}%` };
    Object.assign(frameEl.style, box); Object.assign(cvback.style, box);
    const bg = r.canvas?.bg ?? '#ffffff';
    cvback.classList.toggle('is-clear', bg === 'transparent'); cvback.style.backgroundColor = bg === 'transparent' ? '' : bg;
    const C = P.canvasSize(img, r);
    const w = Math.round(f.w * C.w), h = Math.round(f.h * C.h);
    $('[data-cvread]', stageEl).textContent = `${w} × ${h} px`;
    $('[data-cvinfo]', stageEl).textContent = `Canvas ${w} × ${h}px · ${P.countLayers(r.layers) + r.overlays.length} layers kept in place`;
  }
  let fdrag = null;
  frameEl.addEventListener('pointerdown', (e) => {
    e.preventDefault(); e.stopPropagation();
    try { frameEl.setPointerCapture(e.pointerId); } catch { /* gone */ }
    fdrag = { h: e.target.dataset.ch || 'move', x: e.clientX, y: e.clientY, f: { ...cvFrame }, rect: cv.getBoundingClientRect() };
  });
  frameEl.addEventListener('pointermove', (e) => {
    if (!fdrag || !cvFrame) return;
    const C = P.canvasSize(img, r); const rc = fdrag.rect;
    const dx = (e.clientX - fdrag.x) / rc.width, dy = (e.clientY - fdrag.y) / rc.height;
    let L = fdrag.f.x, T = fdrag.f.y, Rr = fdrag.f.x + fdrag.f.w, B = fdrag.f.y + fdrag.f.h;
    const snap = (v, size) => { for (const t of [0, 1, 0.5]) if (Math.abs(v - t) * size < 8) return t; return v; };   // guides: the old edges and centre
    if (fdrag.h === 'move') { const w = Rr - L, h = B - T; L = snap(L + dx, rc.width); T = snap(T + dy, rc.height); Rr = L + w; B = T + h; }
    else {
      const [hx, hy] = HANDLES[fdrag.h];
      if (hx < 0) L = snap(L + dx, rc.width); if (hx > 0) Rr = snap(Rr + dx, rc.width);
      if (hy < 0) T = snap(T + dy, rc.height); if (hy > 0) B = snap(B + dy, rc.height);
      const minW = 16 / C.w, minH = 16 / C.h, maxW = MAX_CANVAS / C.w, maxH = MAX_CANVAS / C.h;
      if (Rr - L < minW) { if (hx < 0) L = Rr - minW; else Rr = L + minW; }
      if (B - T < minH) { if (hy < 0) T = B - minH; else B = T + minH; }
      if (Rr - L > maxW) { if (hx < 0) L = Rr - maxW; else Rr = L + maxW; }
      if (B - T > maxH) { if (hy < 0) T = B - maxH; else B = T + maxH; }
    }
    cvFrame = { x: L, y: T, w: Rr - L, h: B - T }; placeFrame();
  });
  frameEl.addEventListener('pointerup', () => { fdrag = null; });
  cvbar.addEventListener('click', (e) => {
    const a = e.target.closest('[data-cvact]')?.dataset.cvact; if (!a) return;
    if (a === 'cancel') leaveCanvasMode(false);
    if (a === 'reset') { cvFrame = { x: 0, y: 0, w: 1, h: 1 }; placeFrame(); }
    if (a === 'done') leaveCanvasMode(true);
  });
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

  /* ---------------------------------------------------- Layers panel -- */
  const full = () => {
    if (P.countLayers(r.layers) + r.overlays.length < P.MAX_LAYERS) return false;
    toast(`A picture can have up to ${P.MAX_LAYERS} layers. Merge or delete some first.`, 'error'); return true;
  };
  /** The picture itself (or a merged layer holding it) is hidden, not deleted. Copies and cut pieces of it can be deleted. */
  const protectedLayer = (l) => { const f = P.findBase(r.layers); return !!f && (l === f.layer || (l.type === 'group' && P.findBase([l])?.layer === f.layer)); };
  function layerList() {
    const ul = $('[data-llist]', rsideEl);
    const rows = [];
    for (let i = r.overlays.length - 1; i >= 0; i--) {
      const o = r.overlays[i];
      rows.push(`<li data-row="o:${i}" aria-selected="${i === selected}" class="${o.hidden ? 'is-hidden' : ''}">
        <span class="ce-grip" data-drag title="Drag to change the order" aria-hidden="true">⋮⋮</span>
        <span class="ce-thumb ce-glyph">${o.type === 'text' ? 'T' : o.type === 'ellipse' ? '◯' : o.type === 'line' ? '╱' : '▭'}</span>
        <button type="button" class="ce-lname" data-pick="o:${i}">${esc(oname(o))}<small>${o.type === 'text' ? 'Text' : 'Shape'}</small></button>
        <button type="button" class="ce-eye" data-eye="o:${i}" aria-pressed="${!o.hidden}" title="${o.hidden ? 'Show' : 'Hide'}" aria-label="${o.hidden ? 'Show' : 'Hide'} ${esc(oname(o))}">${o.hidden ? '○' : '●'}</button></li>`);
    }
    for (let i = r.layers.length - 1; i >= 0; i--) {
      const l = r.layers[i];
      const sub = l.type === 'base' ? 'The picture · original kept' : l.type === 'group' ? `${P.countLayers(l.children)} layers merged` : l.type === 'clip' ? 'Piece of the picture' : l.type === 'paint' ? 'Empty layer · your painting' : 'Image';
      const marks = [l.mask ? `<button type="button" class="ce-mk" data-mk="${i}" aria-pressed="${i === layerSel && editMask}" title="Edit this layer's mask">Mask</button>` : '',
        l.blurs?.length ? '<span class="ce-tag" title="Blur brush strokes">Blur</span>' : '', l.edits?.length ? `<span class="ce-tag" title="Painting, erasing, cuts and fills on this layer">${l.edits.length}</span>` : '', l.invert ? '<span class="ce-tag">Inv</span>' : '', l.locked ? '<span class="ce-tag" title="Locked">Lock</span>' : ''].join('');
      rows.push(`<li data-row="l:${i}" aria-selected="${i === layerSel}" class="${l.hidden ? 'is-hidden' : ''}">
        <span class="ce-grip" data-drag title="Drag to change the order" aria-hidden="true">⋮⋮</span>
        <canvas class="ce-thumb" width="40" height="40" data-thumb="${i}"></canvas>
        <button type="button" class="ce-lname" data-pick="l:${i}">${esc(lname(l))}<small>${sub}</small></button>${marks}
        <button type="button" class="ce-eye" data-eye="l:${i}" aria-pressed="${!l.hidden}" title="${l.hidden ? 'Show' : 'Hide'}" aria-label="${l.hidden ? 'Show' : 'Hide'} ${esc(lname(l))}">${l.hidden ? '○' : '●'}</button></li>`);
    }
    ul.innerHTML = rows.join('');
    $('[data-lcount]', rsideEl).textContent = `${P.countLayers(r.layers) + r.overlays.length} of ${P.MAX_LAYERS}`;
    thumbs();
  }
  function thumbs() {
    $$('[data-thumb]', rsideEl).forEach((c) => {
      const l = r.layers[+c.dataset.thumb]; if (!l) return;
      const g = c.getContext('2d'); g.clearRect(0, 0, 40, 40);
      const src = (x, w, h) => (x.type === 'base' ? base : x.type === 'image' ? assets.get(x.src) : x.type === 'clip' ? info.clips?.get(x) : x.type === 'paint' ? P.paintedCanvas(x, Math.max(8, w * 2), Math.max(8, h * 2), assets) : null);
      const paint = (x, px, py, w, h) => {
        if (x.hidden) return;
        if (x.type === 'group') return x.children.forEach((ch) => paint(ch, px + ch.x * w, py + ch.y * h, ch.w * w, ch.h * h));
        const s0 = src(x, w, h); if (!s0) return;
        g.save(); g.globalAlpha = (x.opacity ?? 100) / 100; g.translate(px + w / 2, py + h / 2); g.rotate((x.rotate || 0) * Math.PI / 180);
        g.scale(x.flipH ? -1 : 1, x.flipV ? -1 : 1); if (x.invert) g.filter = 'invert(1)'; g.drawImage(s0, -w / 2, -h / 2, w, h); g.restore();
      };
      const aw = Math.abs(l.w * cv.width) || 1, ah = Math.abs(l.h * cv.height) || 1, k = 36 / Math.max(aw, ah);
      paint({ ...l, rotate: 0 }, 20 - aw * k / 2, 20 - ah * k / 2, aw * k, ah * k);
    });
  }
  /** Controls for the selected layer (or text/shape) under the list. */
  function layerCtl() {
    const box = $('[data-lctl]', rsideEl);
    const l = r.layers[layerSel]; const o = r.overlays[selected];
    if (!l && !o) { box.dataset.for = ''; box.innerHTML = '<p class="ce-note">Tap a layer to select it. Drag ⋮⋮ to change the order; ● shows or hides a layer.</p>'; return; }
    const keyFor = l ? `l:${layerSel}:${l.type}:${!!l.mask}:${editMask}:${!!l.locked}:${!!l.invert}:${!!l.mask?.invert}:${r.layers.length}` : `o:${selected}:${o.type}:${r.overlays.length}`;
    if (box.dataset.for !== keyFor || !box.contains(document.activeElement)) {
      box.dataset.for = keyFor;
      if (l) {
        const L = `layers.${layerSel}`; const inv = editMask && l.mask ? !!l.mask.invert : !!l.invert;
        box.innerHTML = `<p class="ce-sub">Selected layer${l.locked ? ' · locked' : ''}</p>
          <input type="text" data-k="${L}.name" maxlength="80" placeholder="${esc(lname(l))}" aria-label="Layer name">
          ${slider(`${L}.opacity`, 'Opacity', 0, 100, 1, '%')}
          <p class="ce-sub">Mask</p>
          <div class="ce-chips">${!l.mask ? '<button type="button" class="ce-chip" data-lact="mask-add">Add mask</button>'
            : `<button type="button" class="ce-chip" data-lact="edit-layer" aria-pressed="${!editMask}">Edit layer</button><button type="button" class="ce-chip" data-lact="edit-mask" aria-pressed="${editMask}">Edit mask</button><button type="button" class="ce-chip" data-lact="mask-del">Delete mask</button>`}</div>
          <div class="ce-chips">
            <button type="button" class="ce-chip" data-lact="invert" aria-pressed="${inv}" title="${editMask && l.mask ? 'Swap what the mask shows and hides' : 'Negative: white becomes black and every tone is inverted'}">Invert ${editMask && l.mask ? 'mask' : 'colours'}</button>
            <button type="button" class="ce-chip" data-lact="merge" ${layerSel === 0 ? 'disabled' : ''} title="Combine with the layer just below">Merge down</button>
            ${l.type === 'group' ? '<button type="button" class="ce-chip" data-lact="split" title="Undo the merge">Separate</button>' : ''}</div>
          ${l.type !== 'group' ? `<div class="ce-chips"><button type="button" class="ce-chip${l.type === 'paint' ? ' ce-go' : ''}" data-placeimg>Place image on this layer…</button></div>` : ''}
          <div class="ce-chips">
            <button type="button" class="ce-chip" data-ldo="dup">Duplicate</button>
            <button type="button" class="ce-chip" data-ldo="del" ${protectedLayer(l) ? 'disabled title="The picture itself can be hidden (●) but not deleted"' : ''}>Delete</button>
            <button type="button" class="ce-chip" data-ldo="lock">${l.locked ? 'Unlock' : 'Lock'}</button>
            <button type="button" class="ce-chip" data-lorder="up" ${layerSel >= r.layers.length - 1 ? 'disabled' : ''} aria-label="Move up">↑ Up</button>
            <button type="button" class="ce-chip" data-lorder="down" ${layerSel === 0 ? 'disabled' : ''} aria-label="Move down">↓ Down</button></div>
          <details class="ce-more"><summary>Position, size & rotation</summary><div class="ce-panel">
            <div class="ce-row" data-nb-row><div class="ce-lab">Size (of the canvas width)${numBox({ unit: '%', label: 'Size', attrs: 'data-lsize-out' })}</div><input type="range" data-lsize min="2" max="300" step="1"></div>
            ${slider(`${L}.rotate`, 'Rotate', -180, 180, 1, '°')}
            <div class="ce-chips">${[['l', 'Left'], ['ch', 'Centre'], ['r', 'Right'], ['t', 'Top'], ['cv', 'Middle'], ['b', 'Bottom']].map(([k, t]) => `<button type="button" class="ce-chip" data-lalign="${k}">${t}</button>`).join('')}</div>
            <div class="ce-chips"><button type="button" class="ce-chip" data-ldo="flip">Flip</button><button type="button" class="ce-chip" data-ldo="fit">Fit to canvas</button>
              <button type="button" class="ce-chip" data-lorder="front">To front</button><button type="button" class="ce-chip" data-lorder="back">To back</button></div>
            <p class="ce-note">Drag the layer on the picture to move it. Corner handles resize it in proportion; side handles stretch it.</p></div></details>`;
      } else {
        const L = `overlays.${selected}`;
        box.innerHTML = `<p class="ce-sub">Selected ${o.type === 'text' ? 'text' : 'shape'}</p>
          <input type="text" data-k="${L}.name" maxlength="80" placeholder="${esc(oname(o))}" aria-label="Layer name">
          ${slider(`${L}.opacity`, 'Opacity', 5, 100, 1, '%')}
          <div class="ce-chips"><button type="button" class="ce-chip" data-oact="style">Edit ${o.type === 'text' ? 'text & font' : 'colours'}…</button>
            <button type="button" class="ce-chip" data-oact="dup">Duplicate</button><button type="button" class="ce-chip" data-layer="del">Delete</button>
            <button type="button" class="ce-chip" data-layer="up" ${selected >= r.overlays.length - 1 ? 'disabled' : ''}>↑ Up</button><button type="button" class="ce-chip" data-layer="down" ${selected === 0 ? 'disabled' : ''}>↓ Down</button></div>
          <p class="ce-note">Text and shapes stay above the picture layers. Masks, Invert and Merge are for picture layers.</p>`;
      }
    }
    $$('[data-k]', box).forEach((el) => {
      const v = get(r, el.dataset.k);
      if (el !== document.activeElement) el.value = v ?? (el.type === 'range' ? 100 : '');
      showNum(el.closest('.ce-row')?.querySelector('[data-out]'), v ?? 100);
    });
    if (l) { $('[data-lsize]', box).value = Math.round(l.w * 100); showNum($('[data-lsize-out]', box), Math.round(l.w * 100)); }
  }
  function layerSize(pct) {
    const l = r.layers[layerSel]; if (!l || l.locked) return;
    if (protectedLayer(l)) ensureCanvas();
    const k = (pct / 100) / l.w; const cx = l.x + l.w / 2, cy = l.y + l.h / 2;
    l.w = +(l.w * k).toFixed(5); l.h = +(l.h * k).toFixed(5); l.x = +(cx - l.w / 2).toFixed(5); l.y = +(cy - l.h / 2).toFixed(5);
    showNum($('[data-lsize-out]', rsideEl), Math.round(pct)); schedule(true);
  }
  function layerDo(what, v) {
    const i = layerSel; const l = r.layers[i]; if (!l) return;
    if (['align', 'flip', 'fit'].includes(what) && l.locked) return toast('This layer is locked.', 'error');
    if (['align', 'flip', 'fit'].includes(what) && protectedLayer(l)) ensureCanvas();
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
    if (what === 'dup') {
      if (full()) return;
      r.layers.splice(i + 1, 0, { ...structuredClone(l), x: l.x + 0.03, y: l.y + 0.03, name: `${lname(l)} (copy)`, locked: false });
      layerSel = i + 1; if (protectedLayer(l)) ensureCanvas();
    }
    if (what === 'del') {
      if (protectedLayer(l)) return toast('The picture itself cannot be deleted. Hide it with ● instead.', 'error');
      r.layers.splice(i, 1); layerSel = -1; editMask = false;
    }
    if (what === 'fit') {
      const C = P.canvasSize(img, r); const a = (l.w * C.w) / (l.h * C.h);
      if (a > C.w / C.h) { l.w = 1; l.h = (C.w / a) / C.h; } else { l.h = 1; l.w = (C.h * a) / C.w; }
      l.x = (1 - l.w) / 2; l.y = (1 - l.h) / 2; l.rotate = 0;
    }
    $('[data-lctl]', rsideEl).dataset.for = '';
    commit();
  }
  /** Mask, invert, merge and separate on the selected layer. */
  function layerAct(a) {
    const i = layerSel; const l = r.layers[i]; if (!l) return;
    if (l.locked && a !== 'edit-layer' && a !== 'edit-mask') return toast('This layer is locked. Unlock it first.', 'error');
    if (a === 'mask-add') { l.mask = { strokes: [], invert: false }; editMask = true; if (!isPaint() || mode === 'blur') setMode('maskhide'); openGroup('brush'); toast('Mask added. Paint with “Mask: hide” to hide parts of this layer, “Mask: reveal” to bring them back.'); }
    if (a === 'mask-del') { delete l.mask; editMask = false; }
    if (a === 'edit-layer') { editMask = false; return sync(); }
    if (a === 'edit-mask') { editMask = true; return sync(); }
    if (a === 'invert') { if (editMask && l.mask) l.mask.invert = !l.mask.invert; else l.invert = !l.invert; }
    if (a === 'merge') {
      if (i < 1) return;
      const below = r.layers[i - 1];
      if (below.locked) return toast('The layer below is locked. Unlock it first.', 'error');
      const g = P.groupOf([below, l], cv.width, cv.height);
      r.layers.splice(i - 1, 2, g); layerSel = i - 1; editMask = false;
      toast('Merged into one layer. Opacity, masks, Invert and the blur brush now change the merged layer; “Separate” undoes it.');
    }
    if (a === 'split') {
      if (l.type !== 'group') return;
      if (P.layerFx(l) || (l.opacity ?? 100) !== 100 || l.rotate || l.flipH || l.flipV) return toast('This merged layer has its own changes (opacity, mask, blur, invert, rotation or flip). Undo them first, or keep it merged.', 'error');
      const parts = l.children.map((c) => ({ ...c, x: +(l.x + c.x * l.w).toFixed(5), y: +(l.y + c.y * l.h).toFixed(5), w: +(c.w * l.w).toFixed(5), h: +(c.h * l.h).toFixed(5) }));
      r.layers.splice(i, 1, ...parts); layerSel = i + parts.length - 1;
    }
    $('[data-lctl]', rsideEl).dataset.for = '';
    commit();
  }
  function openGroup(id) { const g = $(`[data-g="${id}"]`); if (g) { g.open = true; g.scrollIntoView({ block: 'nearest', behavior: 'smooth' }); } if (d.classList.contains('ce-show-layers')) toggleLayers(false); }
  function toggleLayers(on = !d.classList.contains('ce-show-layers')) { d.classList.toggle('ce-show-layers', on); $('[data-b=layers]', barEl).setAttribute('aria-pressed', String(on)); }
  /** Drag ⋮⋮ to reorder rows (mouse, touch or pen). Text and shapes stay above the picture layers. */
  let rowDrag = null;
  rsideEl.addEventListener('pointerdown', (e) => {
    const grip = e.target.closest('[data-drag]'); if (!grip) return;
    e.preventDefault(); const li = grip.closest('[data-row]');
    try { grip.setPointerCapture(e.pointerId); } catch { /* gone */ }
    const [kind, i] = li.dataset.row.split(':'); rowDrag = { kind, i: +i, li, over: null }; li.classList.add('is-drag');
  });
  rsideEl.addEventListener('pointermove', (e) => {
    if (!rowDrag) return;
    const el = document.elementFromPoint(e.clientX, e.clientY)?.closest?.('[data-row]');
    $$('.is-drop', rsideEl).forEach((x) => x.classList.remove('is-drop'));
    rowDrag.over = el && el !== rowDrag.li && el.dataset.row.startsWith(`${rowDrag.kind}:`) ? el : null;
    rowDrag.over?.classList.add('is-drop');
  });
  const rowDrop = () => {
    if (!rowDrag) return;
    const { kind, i, over } = rowDrag; rowDrag = null;
    $$('.is-drag, .is-drop', rsideEl).forEach((x) => x.classList.remove('is-drag', 'is-drop'));
    if (!over) return;
    const to = +over.dataset.row.split(':')[1]; const arr = kind === 'l' ? r.layers : r.overlays;
    const [it] = arr.splice(i, 1); arr.splice(to, 0, it);
    if (kind === 'l') { layerSel = to; selected = -1; } else { selected = to; layerSel = -1; }
    $('[data-lctl]', rsideEl).dataset.for = ''; commit();
  };
  rsideEl.addEventListener('pointerup', rowDrop); rsideEl.addEventListener('pointercancel', rowDrop);
  /** The size the image is saved at: the document, or what Image size chose (scaled when the document changed since). */
  function outSize() {
    const t = P.outputSize(r, P.canvasSize(img, r));
    return { w: t.w, h: t.h, dpi: r.output?.dpi || 72 };
  }
  /** Image size window: pixels, percent, inches, centimetres or millimetres; resolution (DPI); resampling. */
  async function imageSizeDialog() {
    const N = P.canvasSize(img, r); const cur = outSize();
    const st = { w: cur.w, h: cur.h, dpi: cur.dpi, unit: 'px', link: true, resample: true, method: r.output?.method || 'auto', noise: r.output?.noise ?? 0 };
    const FIT = [['', 'Custom'], ['orig', 'Original size'], ['ig', 'Square post 1080 × 1080 px'], ['hd', 'HD 1920 × 1080 px'], ['4k', '4K 3840 × 2160 px'],
      ['a4', 'A4 at 300 DPI'], ['a3', 'A3 at 300 DPI'], ['4x6', '4 × 6 in at 300 DPI'], ['8x10', '8 × 10 in at 300 DPI']];
    const PRE = { ig: [1080, 1080, 72], hd: [1920, 1080, 72], '4k': [3840, 2160, 72], a4: [2480, 3508, 300], a3: [3508, 4961, 300], '4x6': [1200, 1800, 300], '8x10': [2400, 3000, 300] };
    const per = { px: 1, pct: 0, in: 1, cm: 2.54, mm: 25.4 };
    const toU = (px, side) => (st.unit === 'px' ? px : st.unit === 'pct' ? px / N[side] * 100 : px / st.dpi * per[st.unit]);
    const fromU = (v, side) => (st.unit === 'px' ? v : st.unit === 'pct' ? v / 100 * N[side] : v / per[st.unit] * st.dpi);
    const fmt = (v) => (st.unit === 'px' ? String(Math.round(v)) : String(+v.toFixed(2)));
    const body = `<form class="ce-isz" novalidate>
      <p class="small muted">Now ${N.w} × ${N.h} px · ${(N.w * N.h / 1e6).toFixed(1)} megapixels</p>
      <label>Fit to <select data-fit>${FIT.map(([k, l]) => `<option value="${k}">${esc(l)}</option>`).join('')}</select></label>
      <div class="ce-isz-grid">
        <label>Width <input type="number" step="any" min="0.01" data-iw></label>
        <button type="button" class="ce-isz-link" data-ilink aria-pressed="true" title="Keep proportions">🔗</button>
        <label>Height <input type="number" step="any" min="0.01" data-ih></label>
        <label class="ce-isz-unit">Unit <select data-iu><option value="px">Pixels</option><option value="pct">Percent</option><option value="in">Inches</option><option value="cm">Centimetres</option><option value="mm">Millimetres</option></select></label>
      </div>
      <label>Resolution <span class="ce-isz-row"><input type="number" step="any" min="1" max="2400" data-idpi> <select data-idu><option value="in">Pixels / inch (DPI)</option><option value="cm">Pixels / centimetre</option></select></span></label>
      <label class="ce-check"><input type="checkbox" data-irs checked> Resample (change the number of pixels)</label>
      <label data-im>Method <select data-imethod>${P.RESAMPLE.map(([k, l]) => `<option value="${k}">${esc(l)}</option>`).join('')}</select></label>
      <label data-inz>Reduce noise <span class="ce-isz-row"><input type="range" min="0" max="100" data-inoise> <output data-inoise-out></output></span></label>
      <p class="small" data-iread aria-live="polite"></p>
      <p class="small muted">Without Resample the pixels stay the same and only the print size and DPI change. The DPI is written into the saved JPEG or PNG.</p></form>`;
    const pr = dialog({ title: 'Image size & resolution', body, actions: [{ label: 'Cancel', value: null, ghost: true }, { label: 'Reset to original', value: 'reset', ghost: true }, { label: 'OK', value: 'ok' }] });
    const box = [...document.querySelectorAll('dialog.modal')].at(-1);
    const q = (x) => box.querySelector(x);
    const dpiU = () => (q('[data-idu]').value === 'cm' ? 1 / 2.54 : 1);
    const clampPx = () => { const k = Math.min(1, MAX_CANVAS / Math.max(st.w, st.h)); st.w = Math.max(1, st.w * k); st.h = Math.max(1, st.h * k); };
    const paint = (skip) => {
      if (skip !== 'w') q('[data-iw]').value = fmt(toU(st.w, 'w')); if (skip !== 'h') q('[data-ih]').value = fmt(toU(st.h, 'h'));
      if (skip !== 'dpi') q('[data-idpi]').value = +(st.dpi * dpiU()).toFixed(2);
      q('[data-ilink]').setAttribute('aria-pressed', String(st.link));
      q('[data-im]').hidden = !st.resample; q('[data-inz]').hidden = !st.resample || !['details', 'auto'].includes(st.method);
      q('[data-inoise]').value = st.noise; q('[data-inoise-out]').textContent = `${st.noise}%`; q('[data-imethod]').value = st.method;
      const W = Math.round(st.w), H = Math.round(st.h);
      q('[data-iread]').innerHTML = `Result: <strong>${W} × ${H} px</strong> · ${(W * H / 1e6).toFixed(1)} MP · ${Math.round(st.dpi)} DPI · prints at ${(W / st.dpi * 2.54).toFixed(1)} × ${(H / st.dpi * 2.54).toFixed(1)} cm (${(W / st.dpi).toFixed(2)} × ${(H / st.dpi).toFixed(2)} in)`;
    };
    box.addEventListener('input', (e) => {
      const t = e.target;
      if (t.matches('[data-iw],[data-ih]')) {
        const side = t.matches('[data-iw]') ? 'w' : 'h'; const o = side === 'w' ? 'h' : 'w'; const v = +t.value; if (!(v > 0)) return;
        q('[data-fit]').value = '';
        if (st.resample) { st[side] = fromU(v, side); if (st.link) st[o] = st[side] * N[o] / N[side]; clampPx(); }
        else if (['in', 'cm', 'mm'].includes(st.unit)) st.dpi = Math.max(1, st[side] / (v / per[st.unit]));   // the same pixels on a different print size
        return paint(side);
      }
      if (t.matches('[data-idpi]')) {
        const v = +t.value / dpiU(); if (!(v > 0)) return;
        if (st.resample && ['in', 'cm', 'mm'].includes(st.unit)) { st.w *= v / st.dpi; st.h *= v / st.dpi; clampPx(); }
        st.dpi = v; return paint('dpi');
      }
      if (t.matches('[data-inoise]')) { st.noise = +t.value; return paint(); }
    });
    box.addEventListener('change', (e) => {
      const t = e.target;
      if (t.matches('[data-iu]')) { st.unit = t.value; q('[data-iw]').disabled = q('[data-ih]').disabled = !st.resample && ['px', 'pct'].includes(st.unit); paint(); }
      if (t.matches('[data-idu]')) paint();
      if (t.matches('[data-imethod]')) { st.method = t.value; paint(); }
      if (t.matches('[data-irs]')) {
        st.resample = t.checked;
        if (!st.resample) { st.w = cur.w; st.h = cur.h; }   // only DPI and print size change
        q('[data-iw]').disabled = q('[data-ih]').disabled = !st.resample && ['px', 'pct'].includes(st.unit); paint();
      }
      if (t.matches('[data-fit]') && t.value) {
        if (t.value === 'orig') { st.w = N.w; st.h = N.h; st.dpi = r.output?.dpi || 72; }
        else { const [fw, fh, d] = PRE[t.value]; const k = Math.min(fw / N.w, fh / N.h); st.w = N.w * k; st.h = N.h * k; st.dpi = d; }
        st.resample = true; q('[data-irs]').checked = true; q('[data-iw]').disabled = q('[data-ih]').disabled = false; paint();
      }
    });
    box.addEventListener('click', (e) => { if (e.target.closest('[data-ilink]')) { st.link = !st.link; if (st.link) st.h = st.w * N.h / N.w; paint(); } });
    paint();
    const v = await pr;
    if (v === 'reset') { delete r.output; return commit(); }
    if (v !== 'ok') return;
    const W = Math.round(st.w), H = Math.round(st.h);
    r.output = W === N.w && H === N.h ? { dpi: Math.round(st.dpi) } : { w: W, h: H, from: { w: N.w, h: N.h }, dpi: Math.round(st.dpi), method: st.method, noise: st.noise };
    commit(); toast(`Saved size: ${W} × ${H} px at ${Math.round(st.dpi)} DPI.`);
  }
  /** Put a picture onto the selected layer itself (an empty layer, or any picture layer); inside the selection when there is one. */
  async function placeOnLayer() {
    const l = r.layers[layerSel];
    if (!l || l.type === 'group') return toast('Select an empty layer (or a picture layer) in the Layers panel first.', 'error');
    if (l.locked) return toast('This layer is locked. Unlock it first.', 'error');
    const url = await libraryImage(); if (!url) return;
    await P.preload({ layers: [{ type: 'image', src: url }], ops: [] }, assets);
    const pic = assets.get(url); if (!pic) return toast('This picture could not be opened.', 'error');
    const W = Math.abs(l.w) * cv.width, H = Math.abs(l.h) * cv.height; const ar = pic.width / pic.height;
    let b; let ls = null;
    if (sel) {
      ls = localSel(l); const xs = ls.pts.map((q) => q[0]), ys = ls.pts.map((q) => q[1]);
      const sb = { x: Math.min(...xs), y: Math.min(...ys), w: Math.max(...xs) - Math.min(...xs), h: Math.max(...ys) - Math.min(...ys) };
      let w = sb.w, h = (w * W / ar) / H; if (h < sb.h) { h = sb.h; w = (h * H * ar) / W; }
      b = { x: sb.x + (sb.w - w) / 2, y: sb.y + (sb.h - h) / 2, w, h };
    } else {
      let w = 0.6, h = (w * W / ar) / H; if (h > 0.9) { w *= 0.9 / h; h = 0.9; }
      b = { x: (1 - w) / 2, y: (1 - h) / 2, w, h };
    }
    (l.edits ||= []).push({ op: 'image', src: url, x: +b.x.toFixed(5), y: +b.y.toFixed(5), w: +b.w.toFixed(5), h: +b.h.toFixed(5), ...(ls ? { sel: ls } : {}) });
    commit();
    toast('The picture is now part of this layer. Paint, erase or cut on it like the rest of the layer; move the layer to move it.');
  }
  function addEmptyLayer() {
    if (full()) return;
    const n = r.layers.filter((x) => x.type === 'paint').length + 1;
    const at = layerSel >= 0 ? layerSel + 1 : r.layers.length;
    r.layers.splice(at, 0, { type: 'paint', name: `Layer ${n}`, x: 0, y: 0, w: 1, h: 1, rotate: 0, opacity: 100, edits: [] });
    layerSel = at; selected = -1; editMask = false; commit();
    if (mode !== 'paint' && mode !== 'erase') setMode('paint');
    openGroup('brush');
    toast('Empty layer added. Paint on it, fill a selection on it, or place an image in a selection.');
  }
  async function addImageLayer(src) {
    if (!src || full()) return;
    await P.preload({ layers: [{ type: 'image', src }], ops: [] }, assets);
    const pic = assets.get(src); if (!pic) return toast('This picture could not be opened.', 'error');
    const C = P.canvasSize(img, r);
    let w = 0.5, h = w * (pic.height / pic.width) * (C.w / C.h);
    if (h > 0.9) { w *= 0.9 / h; h = 0.9; }
    r.layers.push({ type: 'image', src, name: (pic.src.split(/[?#]/)[0].split('/').pop() || 'Image').replace(/^[a-z0-9]+-[a-z0-9]{5}-/, '').slice(0, 60), x: (1 - w) / 2, y: (1 - h) / 2, w, h, rotate: 0, opacity: 100 });
    layerSel = r.layers.length - 1; selected = -1; editMask = false; commit();
  }

  /* ------------------------------------- pictures for layers & areas -- */
  function busyBox(text) { const b = document.createElement('div'); b.className = 'ce-busy'; b.textContent = text; stage.appendChild(b); return b; }
  async function uploadImageFile() {
    if (!canMedia('upload')) { toast('You do not have permission to upload pictures. Ask the administrator for “Upload” in Creative Editor & Media Library.', 'error'); return null; }
    const [f] = await chooseFiles('image/*'); if (!f) return null;
    if (!f.type.startsWith('image/')) { toast('Choose a picture file.', 'error'); return null; }
    const busy = busyBox('Uploading image – 0%');
    try {
      if (mediaHost()) return await mediaHost().upload(f, (p) => { busy.textContent = `Uploading image – ${Math.round(p)}%`; });
      const path = `originals/${month()}/${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 7)}-${safeName(f.name)}`;
      const url = await putFile(path, f, (p) => { busy.textContent = `Uploading image – ${Math.round(p)}%`; });
      busy.textContent = 'Upload complete ✓ Adding to the Media Library…';
      await media('register', { path, url, role: 'original', section: 'editor', name: f.name, ...(await measure(f, 'image')) });
      return url;
    } catch (err) { toast(err.message, 'error'); return null; } finally { busy.remove(); }
  }
  async function libraryImage(ask = true) {
    if (mediaHost()) {
      const from = !ask ? 'gallery' : await dialog({ title: 'Add a picture', body: '<p>Choose a picture you already have in My Gallery, or add a new one.</p>', actions: [{ label: 'Upload a new picture', value: 'upload', ghost: true }, { label: 'My Gallery', value: 'gallery' }] });
      if (from === 'upload') return uploadImageFile();
      try { return from ? await mediaHost().pick() : null; } catch (err) { toast(err.message, 'error'); return null; }
    }
    if (!canMedia('library')) return uploadImageFile();
    let picked;
    try { picked = await chooseFromLibrary({ accept: 'image/*' }); } catch (err) { toast(err.message, 'error'); return null; }
    return picked === 'upload' ? uploadImageFile() : picked?.[0]?.url || null;
  }
  const pickImage = () => libraryImage();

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
      // Keep the reason in the panel as well: a toast is easy to miss on a tablet.
      const box = $('[data-ai-result]'); if (box) box.innerHTML = `<p class="ce-note warn" role="alert">${esc(err.message || 'The AI request failed.')}</p>`;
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
  // Check AI availability when the panel opens. Listened on the panel itself and on its heading too:
  // some tablet browsers do not pass the panel's "toggle" event on to the side bar.
  let aiLoading = false;
  const aiOpen = () => { const g = $('[data-g="ai"]'); if (!g?.open || ai || aiLoading) return; aiLoading = true; $('[data-ai]').innerHTML = '<p class="ce-note">Checking whether AI is available…</p>'; aiLoad().finally(() => { aiLoading = false; }); };
  sideEl.addEventListener('toggle', (e) => { if (e.target.dataset?.g === 'ai') aiOpen(); }, true);
  $('[data-g="ai"]')?.addEventListener('toggle', aiOpen);
  $('[data-g="ai"] > summary')?.addEventListener('click', () => setTimeout(aiOpen, 0));

  /* ---------------------------------------------------------- inputs -- */
  const onInput = (e) => {
    if (e.target.matches('[data-lsize]')) return layerSize(+e.target.value);
    if (e.target.matches('[data-cvw],[data-cvh]')) return cvLink(e.target);
    const k = e.target.dataset.k; if (!k) return;
    const v = e.target.type === 'checkbox' ? e.target.checked : e.target.type === 'range' || e.target.type === 'number' ? +e.target.value : e.target.value;
    if (k.startsWith('_')) {   // tool settings: not part of the picture until used
      tools[k.slice(1)] = v;
      const o = e.target.closest('.ce-row')?.querySelector('output'); if (o) o.textContent = `${v}${e.target.dataset.unit || ''}`;
      if (k === '_cvunit' || k === '_fill') sync();
      return drawOv();
    }
    if (k.startsWith('canvas.')) ensureCanvas();
    put(r, fxPath(k), v);
    const o = e.target.closest('.ce-row')?.querySelector('output'); if (o) o.textContent = `${v}${e.target.dataset.unit || ''}`;
    if (/\.name$/.test(k)) return;   // renamed: shown in the list when the change is kept
    schedule(e.target.type === 'range');
  };
  const onChange = (e) => {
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
    if (e.target.matches('[data-lsize]')) { $('[data-lctl]', rsideEl).dataset.for = ''; }
    commit();
  };
  const onClick = async (e) => {
    const t = e.target.closest('button'); if (!t) return;
    const ds = t.dataset;
    if (ds.brush) {
      const b = ds.brush;
      if (b === 'maskhide' || b === 'maskreveal') { const l = paintTarget(); if (l && !l.mask && !l.locked) { l.mask = { strokes: [], invert: false }; commit(); } editMask = true; }
      if (b === 'paint' || b === 'erase') editMask = false;
      return setMode(b);
    }
    if ('bundo' in ds) { const list = strokeList(); if (list?.length) { list.pop(); commit(); } return; }
    if ('bclear' in ds) {
      const l = r.layers[layerSel]; if (!l) return;
      if (editMask && l.mask) l.mask.strokes.length = 0; else { delete l.edits; delete l.blurs; }
      return commit();
    }
    if ('addempty' in ds) return addEmptyLayer();
    if ('placeimg' in ds) return placeOnLayer();
    if ('imgsize' in ds) return imageSizeDialog();
    if (ds.loadsel) { const x = r.selections?.[+ds.loadsel]; if (x) { sel = structuredClone(x.shape); selBase = structuredClone(x.shape); if (mode !== 'select') setMode('select'); else { sync(); drawOv(); } } return; }
    if (ds.delsel) { r.selections?.splice(+ds.delsel, 1); return commit(); }
    if ('cvfree' in ds) return mode === 'canvas' ? leaveCanvasMode(false) : enterCanvasMode();
    if (ds.pick) {
      const [kind, i] = ds.pick.split(':');
      if (kind === 'l') { if (layerSel !== +i) editMask = false; layerSel = +i; selected = -1; } else { selected = +i; layerSel = -1; editMask = false; }
      sync(); return schedule();
    }
    if (ds.eye) { const [kind, i] = ds.eye.split(':'); const x = (kind === 'l' ? r.layers : r.overlays)[+i]; if (x) { x.hidden = !x.hidden; commit(); } return; }
    if (ds.mk) { const i = +ds.mk; editMask = layerSel === i ? !editMask : true; layerSel = i; selected = -1; sync(); return schedule(); }
    if (ds.lact) return layerAct(ds.lact);
    if (ds.oact === 'style') return openGroup('layers');
    if (ds.oact === 'dup' && selected >= 0) { if (full()) return; const o = structuredClone(r.overlays[selected]); o.x += 0.03; o.y += 0.03; r.overlays.splice(selected + 1, 0, o); selected++; return commit(); }
    if (ds.seltool) { if (mode === 'select' && selTool === ds.seltool) return setMode('select'); selTool = ds.seltool; draft = null; if (mode !== 'select') setMode('select'); else { sync(); drawOv(); } return; }
    if (ds.selact) return selAction(ds.selact);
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
    if (ds.addimg) { const url = ds.addimg === 'library' ? await libraryImage(false) : await uploadImageFile(); return addImageLayer(url); }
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
    if (ds.filter) { put(r, fxPath('effects.filter'), ds.filter); return commit(); }
    if (ds.bg) { r.background.mode = ds.bg; if (ds.bg === 'image' && !bgImage) await pickBg(); return commit(); }
    if ('bgPick' in ds) { await pickBg(); return commit(); }
    if (ds.sw?.startsWith('_')) { tools[ds.sw.slice(1)] = ds.c; $$(`[data-sw="${ds.sw}"]`).forEach((b) => b.setAttribute('aria-pressed', String(b.dataset.c === ds.c))); return sync(); }
    if (ds.sw?.startsWith('canvas.')) ensureCanvas();
    if (ds.sw) { put(r, ds.sw, ds.c); if (/overlays\.\d+\.color$/.test(ds.sw) && r.overlays[selected]?.fill) r.overlays[selected].fill = ds.c; return commit(); }
    if (ds.add) {
      if (full()) return;
      const o = ds.add === 'text'
        ? { type: 'text', text: 'Your text', x: 0.5, y: 0.5, size: 6, font: 'display', color: '#ffffff', weight: 400, align: 'center', opacity: 100 }
        : { type: ds.add, x: 0.3, y: 0.3, w: 0.4, h: ds.add === 'line' ? 0 : 0.3, color: '#b0935a', stroke: 0.6, fill: null, opacity: 100 };
      r.overlays.push(o); selected = r.overlays.length - 1; layerSel = -1; if (mode === 'crop') leaveCrop(false);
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
  };
  [sideEl, rsideEl].forEach((el) => { el.addEventListener('input', onInput); el.addEventListener('change', onChange); el.addEventListener('click', onClick); });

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
    if (b === 'reset') { if (mode === 'crop') leaveCrop(false); if (mode === 'canvas') leaveCanvasMode(false); r = P.blankRecipe(); ensureBase(); bgImage = null; selected = -1; layerSel = -1; editMask = false; sel = null; selBase = null; mode = 'view'; lastB = null; commit(); }
    if (b === 'layers') toggleLayers();
    if (b === 'canvas') { if (mode === 'canvas') leaveCanvasMode(false); else enterCanvasMode(); }
    if (b === 'compare') { compare = !compare; e.target.setAttribute('aria-pressed', String(compare)); if (!compare) stageEl.replaceChildren(wrap); schedule(); }
    if (b === 'zin' || b === 'zout' || b === 'z100' || b === 'fit') {
      const cur = zoom || fitScale();
      zoom = b === 'fit' ? 0 : b === 'z100' ? (P.croppedSize(img, r).w / cv.width) : Math.min(8, Math.max(0.1, cur * (b === 'zin' ? 1.25 : 0.8)));
      applyZoom();
    }
    if (b === 'full') { if (document.fullscreenElement) document.exitFullscreen(); else d.requestFullscreen?.().catch(() => {}); }
  });
  const keys = (e) => {
    if (!d.open || !stage.contains(stageEl) || e.target.closest('input, textarea, select')) return;
    if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'z') { e.preventDefault(); $(`[data-b=${e.shiftKey ? 'redo' : 'undo'}]`, barEl).click(); }
    if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'x' && sel) { e.preventDefault(); return selAction('cut'); }
    if ((e.key === 'Delete' || e.key === 'Backspace') && sel && selected < 0) { e.preventDefault(); return selAction('cut'); }   // with a selection, Delete cuts it
    if ((e.key === 'Delete' || e.key === 'Backspace') && selected >= 0) { e.preventDefault(); r.overlays.splice(selected, 1); selected = -1; commit(); }
    else if ((e.key === 'Delete' || e.key === 'Backspace') && layerSel >= 0 && !r.layers[layerSel]?.locked) { e.preventDefault(); layerDo('del'); }
    if (e.key === 'Enter' && mode === 'crop') leaveCrop(true);
    if (e.key === 'Enter' && mode === 'canvas') leaveCanvasMode(true);
    if (e.key === 'Escape' && mode === 'canvas') { e.preventDefault(); return leaveCanvasMode(false); }
    if (e.key === 'Enter' && draft?.kind === 'poly') finishPoly();
    else if (e.key === 'Enter' && mode === 'select' && selPending()) selAction('apply');
    if (e.key === 'Escape' && (draft || sel || mode === 'select' || isPaint())) {
      e.preventDefault();
      if (draft?.s0) sel = draft.s0;
      if (draft) draft = null; else if (selPending()) sel = selBase ? structuredClone(selBase) : null; else if (sel) { sel = null; selBase = null; } else mode = 'view';
      sync(); drawOv();
    }
  };
  document.addEventListener('keydown', keys);

  sync(); schedule(); loadAssets();

  return {
    dirty: () => P.isEdited(r),
    hide() { detach(); /* the writing tab replaced the panels; they are kept here */ },
    show: attach,
    clearAutosave: () => autosave.clear(key),
    destroy() {
      document.removeEventListener('keydown', keys); document.removeEventListener('keydown', spaceKeys); document.removeEventListener('keyup', spaceKeys);
      stage.removeEventListener('pointerdown', onDown); stage.removeEventListener('pointermove', onMove); stage.removeEventListener('pointerup', onUp);
      stage.removeEventListener('pointercancel', onUp); stage.removeEventListener('wheel', onWheel); stage.removeEventListener('pointerleave', onLeave);
      detach(); if (rside) rside.replaceChildren();
      if (document.fullscreenElement) document.exitFullscreen().catch(() => {});
    },
    async save() {
      if (mode === 'crop') leaveCrop(true);
      if (mode === 'canvas') leaveCanvasMode(true);
      if (!P.isEdited(r)) return { edited: false };
      const busy = document.createElement('div'); busy.className = 'ce-busy'; busy.textContent = 'Preparing the edited image…';
      stage.appendChild(busy);
      await new Promise((res) => setTimeout(res, 30));
      try {
        await P.preload(r, assets);
        if (P.assetsOf(r).some((u) => !assets.get(u))) throw new Error('A picture used by a layer could not be loaded. Delete that layer (Layers panel) and save again.');
        const out = P.render(img, r, { bgImage, assets });
        const blob = await P.toBlob(out, P.needsAlpha(r), 0.92, r.output?.dpi || 0);
        return { recipe: structuredClone(r), blob, width: out.width, height: out.height };
      } finally { busy.remove(); }
    },
  };
}
