// FILE #547 · Edit Page Design: click, drag, resize and rewrite elements directly on the page (inside the Design Studio preview) · see docs/FILE-MAP.md
/* ==========================================================================
   CRDC — editing directly on the page

   Runs only inside the Design Studio's preview frame (the real page opened
   with ?design-preview). Nothing here saves anything: every change is sent
   to the studio, which keeps it in the design, previews it, and publishes it
   (or saves a draft) exactly like the rest of the design.

     click          choose a heading, text, picture, button, card…
     drag           move it (the chosen item, or its outline)
     corner handle  make it wider / narrower (pictures: also taller)
     double-click   rewrite a text in place (Enter or click away to keep it, Esc to cancel)
     arrow keys     nudge by 1 px (Shift: 10 px)

   Scrolling (Design Studio upgrade, Phase 2): inside the preview the page never
   scrolls by itself, so a finger or the mouse on the page only chooses, moves
   and resizes. The studio's scrollbar on the left moves the page (and the mouse
   wheel, two fingers, Page Up / Page Down); the page reports where it is.

   An element is named by a CSS path inside its section, made only of tag names,
   classes, '>' and :nth-of-type(n) (the server accepts nothing else).
   ========================================================================== */
import { $, $$ } from './components.js';

const SKIP_CLASS = /^(pe-[a-z-]+|reveal|is-[a-z-]+|has-[a-z-]+|ds-[a-z-]+|dc-[a-z-]+|lazy|loaded|active|open)$/;
const PICKABLE = 'h1, h2, h3, h4, h5, h6, p, blockquote, figcaption, li, img, video, a, button, label, span, small, strong, em, figure, .frame, .btn, .eyebrow, .lede, .work-card, .founders-card, .section-head, .wrap > div, .card, .meta';
/** Parts of the page drawn from records (artworks, gallery, journal…): their look can change, never their wording or pictures. */
const RECORDS = '[data-sec="listing"], [data-ds-feed], .work-card, .founders-card, .work-row, .series-block, .leaf-card, .taxon-card, [data-view] a';

let state = null;

export function start({ post }) {
  state = { post, sel: null, hover: null, drag: null, editing: null };
  const css = document.createElement('style');
  css.textContent = `
    .pe-box { position: absolute; z-index: 2147483000; pointer-events: none; border: 2px solid #2f6fdf; border-radius: 2px; }
    .pe-hover { position: absolute; z-index: 2147482999; pointer-events: none; outline: 1px dashed #2f6fdf; outline-offset: 1px; }
    .pe-tag { position: absolute; left: -2px; top: -22px; background: #2f6fdf; color: #fff; font: 600 11px/1 system-ui, sans-serif; padding: 4px 6px; border-radius: 2px; white-space: nowrap; }
    .pe-box.is-low .pe-tag { top: auto; bottom: -22px; }
    .pe-handle { position: absolute; right: -8px; bottom: -8px; width: 14px; height: 14px; background: #fff; border: 2px solid #2f6fdf; border-radius: 2px; pointer-events: auto; cursor: nwse-resize; touch-action: none; }
    .ds-preview [data-ds] { cursor: default; }
    .ds-preview [data-ds]:hover { outline: none; }
    .ds-preview [data-ds-selected] { outline: 1px dashed rgba(176, 147, 90, .7) !important; outline-offset: -1px; }
    .pe-on { cursor: move !important; touch-action: none; user-select: none; }
    [data-pe-editing] { outline: 2px solid #2f6fdf !important; cursor: text !important; user-select: text !important; }
    html.ds-preview, html.ds-preview body { overflow: hidden !important; overscroll-behavior: none; }
    html.ds-preview body { touch-action: none; -webkit-user-select: none; user-select: none; -webkit-touch-callout: none; }
  `;
  document.head.appendChild(css);
  const box = document.createElement('div'); box.className = 'pe-box'; box.hidden = true;
  box.innerHTML = '<span class="pe-tag"></span><span class="pe-handle" data-pe-handle title="Drag to resize"></span>';
  const hov = document.createElement('div'); hov.className = 'pe-hover'; hov.hidden = true;
  document.body.append(box, hov);
  state.box = box; state.hov = hov;

  document.addEventListener('pointermove', onHover, true);
  document.addEventListener('pointerdown', onDown, true);
  document.addEventListener('pointermove', onMove, true);
  document.addEventListener('pointerup', onUp, true);
  document.addEventListener('pointercancel', onUp, true);
  document.addEventListener('dblclick', onDbl, true);
  document.addEventListener('keydown', onKey, true);
  window.addEventListener('scroll', place, true);
  window.addEventListener('resize', place);
  new ResizeObserver(place).observe(document.body);
  scrolling();
}

// ------------------------------------------------------------ scrolling --
const pts = new Map();   // pointers on the page now: id -> y
/** Scroll the page at once (the site scrolls smoothly elsewhere; here the scrollbar must follow the finger). */
const go = (top) => window.scrollTo({ top: Math.max(0, top), behavior: 'instant' });
/** Where the page is, for the studio's scrollbar. */
function report() {
  const de = document.documentElement;
  state.post({ type: 'crdc-design-scroll', top: Math.round(scrollY), height: Math.max(de.scrollHeight, document.body.scrollHeight), view: innerHeight });
}
function scrolling() {
  let raf = 0;
  const later = () => { if (!raf) raf = requestAnimationFrame(() => { raf = 0; report(); }); };
  window.addEventListener('scroll', later, { passive: true });
  window.addEventListener('resize', later);
  new ResizeObserver(later).observe(document.body);
  // the mouse wheel and the touchpad still scroll (the page itself would not: it cannot scroll by itself in the studio)
  window.addEventListener('wheel', (e) => {
    if (e.ctrlKey) return;   // pinch-zoom on a touchpad: leave it
    e.preventDefault();
    go(scrollY + (e.deltaMode === 1 ? e.deltaY * 40 : e.deltaMode === 2 ? e.deltaY * innerHeight : e.deltaY));
  }, { passive: false });
  // the studio's scrollbar
  window.addEventListener('message', (e) => {
    if (e.origin !== location.origin || e.source !== window.parent) return;
    if (e.data?.type === 'crdc-design-scrollto') go(+e.data.top || 0);
    if (e.data?.type === 'crdc-design-scrollask') report();
  });
  // keys that scroll a page, when nothing is chosen or being typed
  document.addEventListener('keydown', (e) => {
    if (state.editing || e.target.closest?.('input, textarea, select, [contenteditable]')) return;
    const page = innerHeight * 0.9;
    const by = { PageDown: page, PageUp: -page, ' ': e.shiftKey ? -page : page }[e.key];
    if (by !== undefined) { e.preventDefault(); go(scrollY + by); }
    if (e.key === 'Home' && !state.sel) { e.preventDefault(); go(0); }
    if (e.key === 'End' && !state.sel) { e.preventDefault(); go(document.documentElement.scrollHeight); }
  });
  document.addEventListener('pointerdown', (e) => { pts.set(e.pointerId, e.clientY); }, true);
  document.addEventListener('pointermove', (e) => {
    if (!pts.has(e.pointerId)) return;
    // two fingers on the page: scroll it (never a move)
    if (pts.size === 2) go(scrollY + (pts.get(e.pointerId) - e.clientY) / 2);
    pts.set(e.pointerId, e.clientY);
  }, true);
  const gone = (e) => pts.delete(e.pointerId);
  document.addEventListener('pointerup', gone, true);
  document.addEventListener('pointercancel', gone, true);
  report();
}
/** A second finger came down: whatever the first one was dragging goes back. */
function cancelDrag() {
  const d = state.drag; if (!d) return;
  state.drag = null;
  const el = state.sel;
  if (el) { el.style.removeProperty('translate'); el.style.removeProperty('width'); el.style.removeProperty('max-width'); el.style.removeProperty('height'); }
  place();
}

/** After the studio redrew the page: find the chosen element again. */
export function reselect(target) {
  if (!state) return;
  if (state.editing) return;
  state.sel = target ? find(target) : null;
  if (state.sel) state.target = target;
  place();
}

// --------------------------------------------------------------- naming --
const sectionOf = (el) => el.closest('[data-ds]');
function step(el, nth) {
  const cls = [...el.classList].filter((c) => /^[a-z_][a-z0-9_-]*$/i.test(c) && !SKIP_CLASS.test(c)).slice(0, 2);
  let s = el.tagName.toLowerCase() + cls.map((c) => `.${c}`).join('');
  if (nth) {
    const same = [...el.parentElement.children].filter((x) => x.tagName === el.tagName);
    if (same.length > 1) s += `:nth-of-type(${same.indexOf(el) + 1})`;
  }
  return s;
}
function pathOf(el, sec, nth) {
  const parts = [];
  for (let x = el; x && x !== sec; x = x.parentElement) parts.unshift(step(x, nth));
  return parts.join(' > ');
}
function find(t) {
  const sec = $(`[data-ds="${CSS.escape(t.sec)}"]`);
  if (!sec) return null;
  try { return sec.querySelector(`:scope > ${t.sel}`); } catch { return null; }
}
const KIND = (el) => (el.tagName === 'IMG' ? 'Picture' : el.tagName === 'VIDEO' ? 'Video' : /^H[1-6]$/.test(el.tagName) ? 'Heading'
  : el.matches('a.btn, button, .btn') ? 'Button' : el.tagName === 'A' ? 'Link' : el.matches('p, blockquote, figcaption, li, span, small, strong, em, label') ? 'Text'
    : el.matches('.work-card, .founders-card, .card') ? 'Card' : el.tagName === 'FIGURE' || el.matches('.frame') ? 'Picture frame' : 'Block');
/** Only plain text (no links or pictures inside) can be rewritten. */
const plainText = (el) => !el.matches('img, video') && [...el.children].every((c) => c.tagName === 'BR') && el.textContent.trim() !== '';

/** Everything the studio needs to show the chosen element. */
function describe(el) {
  const sec = sectionOf(el);
  const all = pathOf(el, sec, false); const one = pathOf(el, sec, true);
  let count = 1; try { count = sec.querySelectorAll(`:scope > ${all}`).length; } catch { /* odd path */ }
  const record = !!el.closest(RECORDS);
  const cs = getComputedStyle(el); const r = el.getBoundingClientRect();
  return {
    sec: sec.dataset.ds, all, one, count, record, kind: KIND(el),
    canText: !record && plainText(el), canPic: !record && el.tagName === 'IMG',
    text: el.textContent.trim().slice(0, 2000), src: el.getAttribute('src') || '', alt: el.getAttribute('alt') || '',
    style: { color: cs.color, bg: cs.backgroundColor, size: Math.round(parseFloat(cs.fontSize)), weight: +cs.fontWeight || 400, align: cs.textAlign, w: Math.round(r.width), h: Math.round(r.height) },
    phone: innerWidth <= 700,
  };
}

// ------------------------------------------------------------- pointers --
/** Would a click here choose an element (rather than the whole section)? */
export const picks = (t) => !!(state && pickable(t));
function pickable(t) {
  if (!(t instanceof Element) || t.closest('.pe-box, .site-header, .site-footer, dialog, .ds-bg, [data-pe-editing]')) return null;
  const sec = sectionOf(t); if (!sec) return null;
  const el = t.closest(PICKABLE);
  return el && sec.contains(el) && el !== sec ? el : t === sec ? null : t;
}
function onHover(e) {
  if (state.drag || state.editing) return;
  const el = pickable(e.target);
  state.hover = el && el !== state.sel ? el : null;
  place();
}
function onDown(e) {
  if (state.editing) { if (e.target.closest('[data-pe-editing]')) return; finishText(true); }
  if (e.button > 0) return;
  if (e.pointerType === 'touch' && pts.size >= 1 && !pts.has(e.pointerId)) { cancelDrag(); e.preventDefault(); return; }   // two fingers: scrolling
  if (e.target.closest('[data-pe-handle]') && state.sel) {
    e.preventDefault(); e.stopPropagation();
    const r = state.sel.getBoundingClientRect();
    state.drag = { mode: 'size', x: e.clientX, y: e.clientY, w: r.width, h: r.height, id: e.pointerId };
    return;
  }
  const el = pickable(e.target);
  if (!el) return;
  e.preventDefault(); e.stopPropagation();
  if (el !== state.sel) {
    state.sel = el; const d = describe(el);
    state.target = { sec: d.sec, sel: d.record && d.count > 1 ? d.all : d.one };
    state.post({ type: 'crdc-design-pick', item: d });
    place();
  }
  state.drag = { mode: 'move', x: e.clientX, y: e.clientY, moved: false, id: e.pointerId, base: [cur('dx'), cur('dy')] };
}
function onMove(e) {
  const d = state.drag; if (!d || e.pointerId !== d.id) return;
  const dx = e.clientX - d.x; const dy = e.clientY - d.y;
  if (pts.size > 1) return cancelDrag();
  if (d.mode === 'move') {
    if (!d.moved && Math.abs(dx) + Math.abs(dy) < (e.pointerType === 'touch' ? 10 : 4)) return;
    d.moved = true; d.dx = dx; d.dy = dy;
    state.sel.style.setProperty('translate', `${d.base[0] + dx}px ${d.base[1] + dy}px`);
  } else {
    d.moved = true; d.nw = Math.max(10, Math.round(d.w + dx)); d.nh = Math.max(10, Math.round(d.h + dy));
    state.sel.style.width = `${d.nw}px`; state.sel.style.maxWidth = 'none';
    if (state.sel.tagName === 'IMG' || state.sel.tagName === 'VIDEO') state.sel.style.height = `${d.nh}px`;
  }
  place();
}
/** The element's current move, as the design has it (read from its style). */
function cur(axis) {
  const t = getComputedStyle(state.sel).translate;
  if (!t || t === 'none') return 0;
  const [x, y] = t.split(' ').map((v) => parseFloat(v) || 0);
  return axis === 'dx' ? x : (y || 0);
}
function onUp(e) {
  const d = state.drag; if (!d || e.pointerId !== d.id) return;
  state.drag = null;
  if (!d.moved) return;
  const el = state.sel;
  if (d.mode === 'move') state.post({ type: 'crdc-design-move', dx: Math.round(d.base[0] + d.dx), dy: Math.round(d.base[1] + d.dy) });
  else state.post({ type: 'crdc-design-size', w: d.nw, h: el.tagName === 'IMG' || el.tagName === 'VIDEO' ? d.nh : undefined });
  // The studio sends the design back; until then keep what was dragged.
  setTimeout(() => { el.style.removeProperty('translate'); el.style.removeProperty('width'); el.style.removeProperty('max-width'); el.style.removeProperty('height'); place(); }, 600);
}
function onDbl(e) {
  const el = state.sel;
  if (!el || !el.contains(e.target)) return;
  const d = describe(el);
  if (!d.canText) { state.post({ type: 'crdc-design-note', text: d.record ? 'This text comes from the records: edit it in its own record. Its look can be changed here.' : 'This item holds links or pictures: choose the text inside it to rewrite it.' }); return; }
  e.preventDefault();
  state.editing = { el, before: el.textContent };
  el.dataset.peEditing = '';
  el.setAttribute('contenteditable', 'plaintext-only');
  el.focus();
  const r = document.createRange(); r.selectNodeContents(el); const s = getSelection(); s.removeAllRanges(); s.addRange(r);
}
function finishText(keep) {
  const ed = state.editing; if (!ed) return;
  state.editing = null;
  const { el } = ed;
  el.removeAttribute('contenteditable'); delete el.dataset.peEditing;
  const text = el.innerText.replace(/\n{3,}/g, '\n\n').trim();
  if (!keep || !text) { el.textContent = ed.before; return; }
  if (text !== ed.before.trim()) state.post({ type: 'crdc-design-text', text });
}
function onKey(e) {
  if (state.editing) {
    if (e.key === 'Escape') { e.preventDefault(); finishText(false); }
    else if (e.key === 'Enter' && !e.shiftKey) { e.preventDefault(); finishText(true); }
    return;
  }
  if (!state.sel || e.target.closest('input, textarea, select')) return;
  const a = { ArrowLeft: [-1, 0], ArrowRight: [1, 0], ArrowUp: [0, -1], ArrowDown: [0, 1] }[e.key];
  if (a) {
    e.preventDefault(); const k = e.shiftKey ? 10 : 1;
    state.post({ type: 'crdc-design-move', dx: Math.round(cur('dx') + a[0] * k), dy: Math.round(cur('dy') + a[1] * k) });
  }
  if (e.key === 'Escape') { state.sel = null; state.post({ type: 'crdc-design-pick', item: null }); place(); }
  if (e.key === 'Delete' || e.key === 'Backspace') { e.preventDefault(); state.post({ type: 'crdc-design-hide' }); }
}

// ---------------------------------------------------------------- boxes --
function place() {
  if (!state) return;
  const { box, hov } = state;
  const put = (b, el) => {
    if (!el || !el.isConnected) { b.hidden = true; return; }
    const r = el.getBoundingClientRect();
    b.hidden = false;
    Object.assign(b.style, { left: `${r.left + scrollX}px`, top: `${r.top + scrollY}px`, width: `${r.width}px`, height: `${r.height}px` });
    return r;
  };
  const r = put(box, state.sel);
  if (r) {
    box.classList.toggle('is-low', r.top < 30);
    $('.pe-tag', box).textContent = `${KIND(state.sel)} · ${Math.round(r.width)} × ${Math.round(r.height)}`;
    $$('.pe-on').forEach((x) => x !== state.sel && x.classList.remove('pe-on'));
    state.sel.classList.add('pe-on');
  }
  put(hov, state.hover);
}
