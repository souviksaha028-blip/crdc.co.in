// FILE #547 · Edit Page Design: click, drag, resize and rewrite elements directly on the page (inside the Design Studio preview) · see docs/FILE-MAP.md
/* ==========================================================================
   CRDC — editing directly on the page

   Runs only inside the Design Studio's preview frame (the real page opened
   with ?design-preview). Nothing here saves anything: every change is sent
   to the studio, which keeps it in the design, previews it, and publishes it
   (or saves a draft) exactly like the rest of the design.

     click          choose a heading, text, picture, button, card…
     drag           move it (the chosen item, or its outline)
     handles        on the sides and corners: wider / narrower (pictures and blocks: also taller); the other side stays
     double-click   rewrite a text in place (Enter or click away to keep it, Esc to cancel)
     arrow keys     nudge by 1 px (Shift: 10 px)
     while moving   guides show when its edges or centre line up with another element or the
                    section (and it snaps there), with the distances to its neighbours in px;
                    equal gaps on both sides are marked "="
     whole blocks   chosen from the "Inside" row in the studio's panel; a drag then moves the whole block,
                    and a click inside it chooses the item there again
     added items    (<ds-item>, js/blocks.js) are chosen, moved, resized, rewritten and locked the same way
     locked items   (a lock badge) can be chosen to see or unlock them, never moved or resized

   two fingers    on the chosen picture (or video, shape…): larger and smaller, its middle follows the fingers
   a picture inside its frame ("Adjust the picture", or a slide chosen in the panel): only that picture is shown and
                  changed; one finger or the mouse moves it, two fingers or the wheel resize it, a tap on a text or
                  button leaves it. See "one picture in its frame" below.

   Scrolling (Design Studio upgrade, Phase 2): inside the preview the page never
   scrolls by itself, so a finger or the mouse on the page only chooses, moves
   and resizes. The studio's scrollbar on the left moves the page (and the mouse
   wheel, two fingers, Page Up / Page Down); the page reports where it is.

   An element is named by a CSS path inside its section, made only of tag names,
   classes, '>' and :nth-of-type(n) (the server accepts nothing else).
   ========================================================================== */
import { $, $$ } from './components.js';
import { ITEM_TYPES } from './blocks.js';
import { placed } from './canvas.js';

const SKIP_CLASS = /^(pe-[a-z-]+|reveal|is-[a-z-]+|has-[a-z-]+|ds-[a-z-]+|dc-[a-z-]+|lazy|loaded|active|open)$/;
const PICKABLE = 'h1, h2, h3, h4, h5, h6, p, blockquote, figcaption, li, img, video, a, button, label, span, small, strong, em, figure, .frame, .btn, .eyebrow, .lede, .work-card, .founders-card, .section-head, .wrap > div, .card, .meta';
/** Parts of the page drawn from records (artworks, gallery, journal…): their look can change, never their wording or pictures. */
const RECORDS = '[data-sec="listing"], [data-ds-feed], .work-card, .founders-card, .work-row, .series-block, .leaf-card, .taxon-card, [data-view] a';

/** Cards drawn from records: nothing can be added inside them (they are drawn again for every record). */
const CARD = '[data-ds-feed], .work-card, .founders-card, .work-row, .series-block, .leaf-card, .taxon-card, [data-view] a';
const isItem = (el) => el?.tagName === 'DS-ITEM';
const itemType = (el) => Object.keys(ITEM_TYPES).find((t) => el.classList.contains(`ds-it-${t}`)) || 'box';
/** The part of an added item that holds its words. */
const wordsOf = (el) => (isItem(el) ? $(':scope > .ds-t, :scope > .btn', el) : el);

let state = null;

/** Where an element stands. A picture resized inside its frame (js/canvas.js placed) is measured by its frame. */
export function rectOf(el) {
  const r = el.getBoundingClientRect(); if (el.tagName !== 'IMG') return r;
  const cs = el.ownerDocument.defaultView.getComputedStyle(el); const z = parseFloat(cs.scale); if (!z || z === 1) return r;
  const [ox, oy] = cs.transformOrigin.split(' ').map(parseFloat);
  return new DOMRect(r.left - ox * (1 - z), r.top - oy * (1 - z), r.width / z, r.height / z);
}

export function start({ post }) {
  state = { post, sel: null, hover: null, drag: null, editing: null, block: false };
  const css = document.createElement('style');
  css.textContent = `
    .pe-box { position: absolute; z-index: 2147483000; pointer-events: none; border: 2px solid #2f6fdf; border-radius: 2px; }
    .pe-hover { position: absolute; z-index: 2147482999; pointer-events: none; outline: 1px dashed #2f6fdf; outline-offset: 1px; }
    .pe-tag { position: absolute; left: -2px; top: -22px; background: #2f6fdf; color: #fff; font: 600 11px/1 system-ui, sans-serif; padding: 4px 6px; border-radius: 2px; white-space: nowrap; }
    .pe-box.is-low .pe-tag { top: auto; bottom: -22px; }
    .pe-handle { position: absolute; left: calc(var(--x) * 50% + 50%); top: calc(var(--y) * 50% + 50%); width: 14px; height: 14px; margin: -7px 0 0 -7px; box-sizing: border-box; background: #fff; border: 2px solid #2f6fdf; border-radius: 2px; pointer-events: auto; touch-action: none; }
    .pe-handle::after { content: ''; position: absolute; inset: -4px; }
    @media (pointer: coarse) { .pe-handle { width: 18px; height: 18px; margin: -9px 0 0 -9px; } .pe-handle::after { inset: -11px; } }
    .pe-box:not(.is-tall) .pe-handle.is-tall, .pe-box.is-thin .pe-handle.is-side, .pe-box.is-short .pe-handle.is-mid { display: none; }
    .ds-preview [data-ds] { cursor: default; }
    .ds-preview [data-ds]:hover { outline: none; }
    .ds-preview [data-ds-selected] { outline: 1px dashed rgba(176, 147, 90, .7) !important; outline-offset: -1px; }
    .pe-on { cursor: move !important; touch-action: none; user-select: none; }
    [data-pe-editing] { outline: 2px solid #2f6fdf !important; cursor: text !important; user-select: text !important; }
    html.ds-preview, html.ds-preview body { overflow: hidden !important; overscroll-behavior: none; }
    .pe-guide { position: absolute; z-index: 2147483001; pointer-events: none; background: #e0337e; }
    .pe-guide.is-x { width: 1px; } .pe-guide.is-y { height: 1px; }
    .pe-dist { position: absolute; z-index: 2147483001; pointer-events: none; background: #f08a24; }
    .pe-dist.is-x { height: 1px; } .pe-dist.is-y { width: 1px; }
    .pe-dist b { position: absolute; left: 50%; top: 50%; transform: translate(-50%, -50%); background: #f08a24; color: #fff; font: 600 10px/1 system-ui, sans-serif; padding: 3px 4px; border-radius: 3px; white-space: nowrap; }
    .pe-dist.is-eq, .pe-dist.is-eq b { background: #1f9d6b; }
    .pe-lockbadge { position: absolute; z-index: 2147482998; pointer-events: none; width: 20px; height: 20px; border-radius: 50%; background: #b5791f; color: #fff; font: 12px/20px system-ui, sans-serif; text-align: center; box-shadow: 0 1px 4px rgba(0,0,0,.35); }
    .pe-box.is-locked { border-color: #b5791f; } .pe-box.is-locked .pe-tag { background: #b5791f; } .pe-box.is-locked .pe-handle { display: none; }
    html.ds-preview [data-pe-locked] { outline: 1px dashed rgba(181, 121, 31, .8); outline-offset: 2px; }
    .pe-adj { position: absolute; z-index: 2147483002; box-sizing: border-box; border: 3px solid #1f9d6b; box-shadow: 0 0 0 1px #fff, inset 0 0 0 1px #fff; cursor: grab; touch-action: none; }
    .pe-adj.is-held { cursor: grabbing; }
    html.ds-preview body { touch-action: none; -webkit-user-select: none; user-select: none; -webkit-touch-callout: none; }
  `;
  document.head.appendChild(css);
  const box = document.createElement('div'); box.className = 'pe-box'; box.hidden = true;
  box.innerHTML = '<span class="pe-tag"></span>' + HANDLES.map(([x, y, c]) => `<span class="pe-handle ${y && !(x > 0 && y > 0) ? 'is-tall' : ''} ${x < 0 || y < 0 ? 'is-side' : ''} ${!x || !y ? 'is-mid' : ''}" style="--x:${x};--y:${y};cursor:${c}-resize" data-pe-handle="${x},${y}" title="Drag to resize"></span>`).join('');
  const hov = document.createElement('div'); hov.className = 'pe-hover'; hov.hidden = true;
  const marks = document.createElement('div'); marks.className = 'pe-marks';   // guides, distances and lock badges
  const adj = document.createElement('div'); adj.className = 'pe-adj'; adj.hidden = true;
  document.body.append(box, hov, marks, adj);
  state.adj = adj;
  state.box = box; state.hov = hov; state.marks = marks;

  document.addEventListener('pointermove', onHover, true);
  document.addEventListener('pointerdown', onDown, true);
  document.addEventListener('pointermove', onMove, true);
  document.addEventListener('pointerup', onUp, true);
  document.addEventListener('pointercancel', onUp, true);
  document.addEventListener('dblclick', onDbl, true);
  window.addEventListener('message', onChoose);
  document.addEventListener('keydown', onKey, true);
  window.addEventListener('scroll', place, true);
  window.addEventListener('resize', () => { if (A && !A.live) measure(); place(); });
  new ResizeObserver(place).observe(document.body);
  scrolling();
}

// ------------------------------------------------------------ scrolling --
const pts = new Map();   // pointers on the page now: id -> [x, y]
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
    if (A && e.target === state.adj) { e.preventDefault(); return wheelPic(e); }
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
  document.addEventListener('pointerdown', (e) => { pts.set(e.pointerId, [e.clientX, e.clientY]); }, true);
  document.addEventListener('pointermove', (e) => {
    if (!pts.has(e.pointerId)) return;
    // two fingers on the page: scroll it (never a move)
    if (pts.size === 2 && !state.pinch && !A?.on.size) go(scrollY + (pts.get(e.pointerId)[1] - e.clientY) / 2);
    pts.set(e.pointerId, [e.clientX, e.clientY]);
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
  clearGuides();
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

/** Choose an element from the studio's panel: a block around the chosen one, a picture of the section, or an added item. */
function choose(el, block) {
  if (!el) return;
  if (state.editing) finishText(true);
  state.sel = el; state.hover = null; state.block = block;
  const d = describe(el);
  state.target = { sec: d.sec, sel: d.record && d.count > 1 ? d.all : d.one };
  state.post({ type: 'crdc-design-pick', item: d });
  const r = rectOf(el);
  if (r.bottom < 40 || r.top > innerHeight - 40) go(scrollY + r.top - innerHeight / 3);
  place();
}
export function chooseItem(id) { if (state) choose($(`ds-item.it-${CSS.escape(id)}`), false); }
function onChoose(e) {
  if (e.origin !== location.origin || e.source !== window.parent || e.data?.type !== 'crdc-design-choose') return;
  const m = e.data;
  if (m.pic) return A && resizePic(m.pic);
  if (m.play) {
    const el = picOf(m.play)?.el; const box = el?.closest('[data-dc-slides]') || el?.querySelector('[data-dc-slides]'); if (!box) return;
    const r = box.getBoundingClientRect(); if (r.bottom < 90 || r.top > innerHeight - 90) go(scrollY + r.top - 40);
    return box.dispatchEvent(new Event('dc-next'));
  }
  if (m.item) return chooseItem(m.item);
  if (Number.isInteger(m.img)) return choose(pictures(m.sec)[m.img], false);
  if (m.sel) choose(find(m), true);
}
/** The pictures and videos of a section that can be chosen (not its background). */
export const pictures = (sec, doc = document) => [...doc.querySelectorAll(`[data-ds="${CSS.escape(sec)}"] :is(img, video)`)].filter((x) => !x.closest('ds-bg, [hidden], .ds-own-off > .hero-img')).map((x) => x.closest('ds-item') || x).filter((x, i, a) => a.indexOf(x) === i);

// --------------------------------------------------------------- naming --
const sectionOf = (el) => el.closest('[data-ds]');
function step(el, nth) {
  if (isItem(el)) return `ds-item.it-${el.dataset.dsItem}`;   // an added item has its own name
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
/** The name of a section's content part, where js/blocks.js draws what is added to the section itself ('' = the section). */
export function contentPath(id, doc) {
  const sec = doc.querySelector(`[data-ds="${CSS.escape(id)}"]`); const wrap = sec && [...sec.children].filter((c) => c.matches('.wrap')).at(-1);
  return wrap ? pathOf(wrap, sec, true) : '';
}
/** The element a name points at. doc: the studio looks into the preview from outside. */
export function find(t, doc = document) {
  const sec = doc.querySelector(`[data-ds="${CSS.escape(t.sec)}"]`);
  if (!sec) return null;
  try { return sec.querySelector(`:scope > ${t.sel}`); } catch { return null; }
}
const KIND = (el) => (isItem(el) ? ITEM_TYPES[itemType(el)].replace(/ \(.*/, '') : el.tagName === 'IMG' ? 'Picture' : el.tagName === 'VIDEO' ? 'Video' : /^H[1-6]$/.test(el.tagName) ? 'Heading'
  : el.matches('a.btn, button, .btn') ? 'Button' : el.tagName === 'A' ? 'Link' : el.matches('p, blockquote, figcaption, li, span, small, strong, em, label') ? 'Text'
    : el.matches('.work-card, .founders-card, .card') ? 'Card' : el.tagName === 'FIGURE' || el.matches('.frame') ? 'Picture frame' : 'Block');
/** Only plain text (no links or pictures inside) can be rewritten. */
const plainText = (el) => !isItem(el) && !el.matches('img, video') && [...el.children].every((c) => c.tagName === 'BR') && el.textContent.trim() !== '';

/** Everything the studio needs to show the chosen element. */
function describe(el) {
  const sec = sectionOf(el);
  const all = pathOf(el, sec, false); const one = pathOf(el, sec, true);
  let count = 1; try { count = sec.querySelectorAll(`:scope > ${all}`).length; } catch { /* odd path */ }
  const item = isItem(el) ? el.dataset.dsItem : null;
  const record = !item && !!el.closest(RECORDS);
  // a block: holds other things, so it can have its own background, arrangement and added content
  const holds = item ? itemType(el) === 'box' : !el.matches('img, video, iframe, svg, input, textarea, select, button, a.btn') && [...el.children].some((c) => !['BR', 'B', 'I', 'EM', 'STRONG', 'SPAN', 'A', 'SMALL', 'DS-BG'].includes(c.tagName));
  const parents = [];
  for (let x = el.parentElement; x && x !== sec; x = x.parentElement) if (!x.matches('.dc-outer, .dc')) parents.unshift({ sel: pathOf(x, sec, true), kind: KIND(x) });
  const px = (v) => Math.round(parseFloat(v) || 0);
  const cs = getComputedStyle(el); const r = rectOf(el);
  return {
    sec: sec.dataset.ds, all, one, count, record, kind: KIND(el),
    canText: !record && plainText(el), canPic: !record && el.tagName === 'IMG',
    text: el.textContent.trim().slice(0, 2000), src: el.getAttribute('src') || '', alt: el.getAttribute('alt') || '',
    style: { color: cs.color, bg: cs.backgroundColor, size: Math.round(parseFloat(cs.fontSize)), weight: +cs.fontWeight || 400, align: cs.textAlign, w: Math.round(r.width), h: Math.round(r.height) },
    phone: innerWidth <= 700,
    item, holds, parents, card: !item && !!el.closest(CARD), canvas: !!el.closest('.ds-canvas'),
    now: { mt: px(cs.marginTop), mr: px(cs.marginRight), mb: px(cs.marginBottom), ml: px(cs.marginLeft), pt: px(cs.paddingTop), pr: px(cs.paddingRight), pb: px(cs.paddingBottom), pl: px(cs.paddingLeft) },
  };
}

// ------------------------------------------------------------- pointers --
/** Would a click here choose an element (rather than the whole section)? */
export const picks = (t) => !!(state && pickable(t));
function pickable(t) {
  if (!(t instanceof Element) || t.closest('.pe-box, .pe-adj, .site-header, .site-footer, dialog, .ds-bg, [data-pe-editing]')) return null;
  const sec = sectionOf(t); if (!sec) return null;
  const it = t.closest('ds-item'); if (it) return it;   // an added item is one thing (an empty block is itself)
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
  if (A && e.target === state.adj) return holdPic(e);
  if (e.pointerType === 'touch' && pts.size >= 1 && !pts.has(e.pointerId)) {   // two fingers: on the chosen picture they resize it, anywhere else they scroll
    cancelDrag(); e.preventDefault(); startPinch(e); return;
  }
  if (e.target.closest('[data-pe-handle]') && state.sel && !locked(state.sel)) {
    e.preventDefault(); e.stopPropagation();
    const r = rectOf(state.sel);
    const [hx, hy] = e.target.closest('[data-pe-handle]').dataset.peHandle.split(',').map(Number);
    state.drag = { mode: 'size', x: e.clientX, y: e.clientY, w: r.width, h: r.height, id: e.pointerId, side: { x: hx, y: tall(state.sel) ? hy : 0 }, cap: capture(state.sel), from: [r.left, r.top], base: [cur('dx'), cur('dy')], dx: 0, dy: 0, ...snapInfo(state.sel) };
    return;
  }
  const el = pickable(e.target);
  if (!el) return;
  e.preventDefault(); e.stopPropagation();
  // a whole block is chosen, or one that lies over or under others: drag it there, or click to choose what the click was on
  if (state.sel && state.sel !== el && (state.block ? state.sel.contains(el) : overlaps(state.sel) && within(state.sel, e))) {
    state.drag = { mode: 'move', x: e.clientX, y: e.clientY, moved: false, id: e.pointerId, base: [cur('dx'), cur('dy')], inside: el, still: locked(state.sel), ...snapInfo(state.sel) };
    return;
  }
  if (el !== state.sel) {
    state.block = false;
    state.sel = el; const d = describe(el);
    state.target = { sec: d.sec, sel: d.record && d.count > 1 ? d.all : d.one };
    state.post({ type: 'crdc-design-pick', item: d });
    place();
  }
  if (locked(el)) return;   // chosen (to see or unlock it), never moved
  state.drag = { mode: 'move', x: e.clientX, y: e.clientY, moved: false, id: e.pointerId, base: [cur('dx'), cur('dy')], ...snapInfo(el) };
}
const within = (el, e) => { const r = rectOf(el); return e.clientX >= r.left && e.clientX <= r.right && e.clientY >= r.top && e.clientY <= r.bottom; };
const overlaps = (el) => { const cs = getComputedStyle(el); return cs.zIndex !== 'auto' || (!!cs.translate && cs.translate !== 'none'); };
function onMove(e) {
  if (A?.on.has(e.pointerId)) return movePic(e);
  if (state.pinch) return movePinch(e);
  const d = state.drag; if (!d || e.pointerId !== d.id) return;
  const dx = e.clientX - d.x; const dy = e.clientY - d.y;
  if (pts.size > 1) return cancelDrag();
  if (d.mode === 'move') {
    if (d.still || (!d.moved && Math.abs(dx) + Math.abs(dy) < (e.pointerType === 'touch' ? 10 : 4))) return;
    d.moved = true;
    const g = guides(d, dx, dy, null);
    d.dx = dx + g.ax; d.dy = dy + g.ay;
    state.sel.style.setProperty('translate', `${d.base[0] + d.dx}px ${d.base[1] + d.dy}px`);
  } else {
    d.moved = true;
    const g = guides(d, dx, dy, d.side); const st = state.sel.style;
    if (d.side.x) { d.nw = Math.max(10, Math.round(d.w + d.side.x * (dx + g.ax))); st.width = `${d.nw}px`; st.maxWidth = 'none'; }
    if (d.side.y) { d.nh = Math.max(10, Math.round(d.h + d.side.y * (dy + g.ay))); st.height = `${d.nh}px`; }
    stay(d);
  }
  place();
}
/** While resizing: the opposite side stays where it was, also when the page centres the element. */
function stay(d) {
  const st = state.sel.style; st.setProperty('translate', `${d.base[0]}px ${d.base[1]}px`); const r = rectOf(state.sel);
  d.dx = Math.round(d.from[0] + (d.side.x < 0 ? d.w - r.width : 0) - r.left); d.dy = Math.round(d.from[1] + (d.side.y < 0 ? d.h - r.height : 0) - r.top);
  if (d.dx || d.dy) st.setProperty('translate', `${d.base[0] + d.dx}px ${d.base[1] + d.dy}px`);
}
/** Resizing changes the height too: pictures, videos, shapes and the like (a block gets it as its smallest height). */
const tall = (el) => el.tagName === 'IMG' || el.tagName === 'VIDEO' || (isItem(el) && !['heading', 'text', 'link', 'button'].includes(itemType(el)));
/** The element's current move, as the design has it (read from its style). */
function cur(axis) {
  const t = getComputedStyle(state.sel).translate;
  if (!t || t === 'none') return 0;
  const [x, y] = t.split(' ').map((v) => parseFloat(v) || 0);
  return axis === 'dx' ? x : (y || 0);
}
function onUp(e) {
  if (A?.on.has(e.pointerId)) return dropPic(e);
  if (state.pinch) return endPinch(e);
  const d = state.drag; if (!d || e.pointerId !== d.id) return;
  state.drag = null;
  clearGuides();
  if (!d.moved) { if (d.inside) choose(d.inside, false); return; }
  const el = state.sel;
  if (d.mode === 'move') state.post({ type: 'crdc-design-move', dx: Math.round(d.base[0] + d.dx), dy: Math.round(d.base[1] + d.dy) });
  else {
    el.style.setProperty('translate', `${d.base[0]}px ${d.base[1]}px`);
    const keep = hold(el, d.cap); stay(d);   // first the space around it, then its own place in it
    state.post({ type: 'crdc-design-size', w: d.nw, h: d.nh, keep, ...(d.dx || d.dy ? { dx: Math.round(d.base[0] + d.dx), dy: Math.round(d.base[1] + d.dy) } : {}) });
  }
  // The studio sends the design back; until then keep what was dragged.
  setTimeout(() => { el.style.removeProperty('translate'); el.style.removeProperty('width'); el.style.removeProperty('max-width'); el.style.removeProperty('height'); place(); }, 600);
}
/** Two fingers on the chosen picture: larger and smaller in its own proportions; its middle follows the fingers. */
function startPinch(e) {
  const el = state.sel; const [first] = pts; if (!el || locked(el) || !tall(el) || pts.size !== 1) return;
  const r = rectOf(el); const at = [first[1], [e.clientX, e.clientY]];
  if (!at.every(([x, y]) => x >= r.left && x <= r.right && y >= r.top && y <= r.bottom)) return;
  state.pinch = { p: new Map([[first[0], at[0]], [e.pointerId, at[1]]]), s: span2(at), w: r.width, h: r.height, c: [r.left + r.width / 2, r.top + r.height / 2], base: [cur('dx'), cur('dy')], cap: capture(el), dx: 0, dy: 0 };
}
/** Two points: how far apart they are and their middle. */
const span2 = ([a, b]) => ({ d: Math.max(20, Math.hypot(a[0] - b[0], a[1] - b[1])), x: (a[0] + b[0]) / 2, y: (a[1] + b[1]) / 2 });
function movePinch(e) {
  const d = state.pinch; if (!d.p.has(e.pointerId)) return;
  d.p.set(e.pointerId, [e.clientX, e.clientY]);
  const now = span2([...d.p.values()]); const k = Math.max(24 / Math.min(d.w, d.h), Math.min(4000 / Math.max(d.w, d.h), now.d / d.s.d));
  d.nw = Math.round(d.w * k); d.nh = Math.round(d.h * k); d.to = [d.c[0] + now.x - d.s.x, d.c[1] + now.y - d.s.y];
  const st = state.sel.style; st.width = `${d.nw}px`; st.maxWidth = 'none'; st.height = `${d.nh}px`;
  centre(d); place();
}
/** The middle of the element goes where the fingers have it. */
function centre(d) {
  const st = state.sel.style; st.setProperty('translate', `${d.base[0]}px ${d.base[1]}px`); const r = rectOf(state.sel);
  d.dx = Math.round(d.to[0] - r.left - r.width / 2); d.dy = Math.round(d.to[1] - r.top - r.height / 2);
  st.setProperty('translate', `${d.base[0] + d.dx}px ${d.base[1] + d.dy}px`);
}
function endPinch(e) {
  const d = state.pinch; if (!d.p.has(e.pointerId)) return;
  state.pinch = null; const el = state.sel; if (!d.nw || !el) return;
  el.style.setProperty('translate', `${d.base[0]}px ${d.base[1]}px`);
  const keep = hold(el, d.cap); centre(d);
  state.post({ type: 'crdc-design-size', w: d.nw, h: d.nh, keep, dx: Math.round(d.base[0] + d.dx), dy: Math.round(d.base[1] + d.dy) });
  setTimeout(() => { for (const x of ['translate', 'width', 'max-width', 'height']) el.style.removeProperty(x); place(); }, 600);
}
function onDbl(e) {
  let el = state.sel; if (A) return;
  if (!el || !el.contains(e.target)) return;
  const d = describe(el);
  if (d.item && wordsOf(el)) el = wordsOf(el);
  else if (d.item) { state.post({ type: 'crdc-design-note', text: 'Change this item in the panel, under Content.' }); return; }
  else if (!d.canText) { state.post({ type: 'crdc-design-note', text: d.record ? 'This text comes from the records: edit it in its own record. Its look can be changed here.' : 'This item holds links or pictures: choose the text inside it to rewrite it.' }); return; }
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
  if (A && !e.ctrlKey && !e.metaKey && picKey(e)) return;
  if ((e.ctrlKey || e.metaKey) && !e.altKey && ['z', 'y', 's', 'c', 'x', 'v', 'd'].includes(e.key.toLowerCase()) && !e.target.closest?.('input, textarea, select')) {   // undo, save, copy… belong to the studio
    e.preventDefault(); state.post({ type: 'crdc-design-key', key: e.key.toLowerCase(), shift: e.shiftKey }); return;
  }
  if (!state.sel || e.target.closest('input, textarea, select')) return;
  if (locked(state.sel) && /^Arrow|^Delete$|^Backspace$/.test(e.key)) { e.preventDefault(); state.post({ type: 'crdc-design-note', text: 'This item is locked. Unlock it in its settings to move, resize or hide it.' }); return; }
  const a = { ArrowLeft: [-1, 0], ArrowRight: [1, 0], ArrowUp: [0, -1], ArrowDown: [0, 1] }[e.key];
  if (a) {
    e.preventDefault(); const k = e.shiftKey ? 10 : 1;
    state.post({ type: 'crdc-design-move', dx: Math.round(cur('dx') + a[0] * k), dy: Math.round(cur('dy') + a[1] * k) });
  }
  if (e.key === 'Escape') { state.sel = null; state.post({ type: 'crdc-design-pick', item: null }); place(); }
  if (e.key === 'Delete' || e.key === 'Backspace') { e.preventDefault(); state.post({ type: 'crdc-design-hide' }); }
}

// ------------------------------------------- one picture in its frame --
/*
 * The studio says which picture (a slide, a background picture, a picture on the page); until it says otherwise only
 * that picture is shown and changed, and the frame around it stays. A: { t: which one, el, bg: drawn as a CSS
 * background, clip, g: its size and place now, on: fingers down }.
 */
let A = null;
const TEXTS = 'h1, h2, h3, h4, h5, h6, p, blockquote, li, label, a, button, video, ds-item';
const PROPS = ['object-fit', 'object-position', 'background-size', 'background-position', 'background-attachment', 'transform-origin', 'scale', 'clip-path', 'transition', 'transform'];
function picOf(t) {
  const sec = document.querySelector(`[data-ds="${CSS.escape(t.sec)}"]`); if (!sec) return null;
  const host = t.sel ? find(t) : sec; if (!host) return null;
  if (t.what === 'pic') return { el: host, clip: true };
  if (t.what === 'item') {
    const it = $(`ds-item.it-${CSS.escape(t.id)}`, sec); if (!it) return null;
    return Number.isInteger(t.slide) ? { el: $(`img[data-k="${t.slide}"]`, it), clip: !!$('.ds-gal', it) } : { el: $('img', it), clip: true };
  }
  if (t.what === 'main') return { el: $(':scope > .opening-media > .ds-under > .ds-bg-img', host) || $(':scope > .ds-bg > .ds-bg-img', host), bg: true };
  const lay = $(`:scope > .ds-bg > .ds-lay-${t.i}`, host);
  return Number.isInteger(t.slide) ? { el: lay && $(`img[data-k="${t.slide}"]`, lay) } : { el: lay, bg: true };
}
/** The studio's word on which picture is adjusted (also after every redraw), or null. */
export function adjust(t) {
  if (!state) return;
  const before = A; const same = before && t && JSON.stringify(before.t) === JSON.stringify(t);
  const live = same && !!before.g && (before.live || before.on.size > 0);   // a redraw in the middle of a movement
  if (before?.el && !live) PROPS.forEach((p) => !before.kept?.[p] && before.el.style.removeProperty(p));
  const p = t && picOf(t);
  if (!p?.el) { A = null; state.adj.hidden = true; return; }
  A = { t, clip: false, bg: false, ...p, on: same ? before.on : new Map(), moved: same && before.moved, at0: before?.at0, from: before?.from, p0: before?.p0, g: live ? before.g : null, live, timer: same ? before.timer : 0 };
  A.kept = Object.fromEntries(PROPS.map((k) => [k, A.el.style.getPropertyValue(k)]).filter(([, v]) => v));   // what the page itself wrote on it
  showSlide(A.el);
  if (A.clip) for (const [k, v] of [['transition', 'none'], ['transform', 'none']]) A.el.style.setProperty(k, v, 'important');   // no hover zoom under the fingers
  if (live) draw(); else measure(!same);
  if (!same) {
    state.hover = null; const r = frameRect();
    if (r.bottom < 90 || r.top > innerHeight - 90) go(scrollY + r.top - 20);
  }
  placePic();
}
/** A slide is shown at once, and the others are not. */
function showSlide(img) {
  const track = img.closest('.dc-track'); if (!track) return;
  const all = $$('img', track); all.forEach((x) => { x.getAnimations().forEach((a) => a.cancel()); x.classList.toggle('is-on', x === img); }); img.loading = 'eager';
  $$('.dc-dots button', track.parentElement).forEach((b, i) => (all[i] === img ? b.setAttribute('aria-current', 'true') : b.removeAttribute('aria-current')));
}
const frameRect = () => { const { el } = A; const bg = el.closest('.ds-bg, .ds-under'); return bg ? bg.getBoundingClientRect() : rectOf(el); };
const pair = (v) => { const m = /^([-\d.]+)% ([-\d.]+)%/.exec(v || ''); return m ? [m[1] / 100, m[2] / 100] : [0.5, 0.5]; };
/** The picture's own size, then how large it is drawn and where it lies in its frame. */
async function measure(first) {
  const a = A; const { el } = a; const cs = getComputedStyle(el);
  let nat = el;
  if (a.bg) { const u = /url\("?(.+?)"?\)/.exec(cs.backgroundImage)?.[1]; if (!u) return; nat = new Image(); nat.src = u; }
  if (!nat.complete || !nat.naturalWidth) await nat.decode().catch(() => { /* a picture that does not load stays as it is */ });
  if (A !== a || !nat.naturalWidth || !el.isConnected) return;
  const W = a.bg ? el.offsetWidth : el.clientWidth; const H = a.bg ? el.offsetHeight : el.clientHeight; if (!W || !H) return;
  const nW = nat.naturalWidth; const nH = nat.naturalHeight; const cover = Math.max(W / nW, H / nH); const whole = Math.min(W / nW, H / nH);
  const z = parseFloat(cs.scale) || 1; const fit = a.bg ? cs.backgroundSize : cs.objectFit; const part = /^([\d.]+)%( auto)?$/.exec(fit);
  const s = z * (part ? (W * part[1]) / 100 / nW : fit === 'contain' || fit === 'scale-down' ? whole : fit === 'auto' || fit === 'none' ? 1 : cover);
  const [px, py] = pair(a.bg ? cs.backgroundPosition : cs.objectPosition);
  a.g = { W, H, nW, nH, cover, whole, s, x: px * (W - nW * s), y: py * (H - nH * s), px, py, tiled: a.bg && !/^no-repeat/.test(cs.backgroundRepeat), sized: false };
  tell(first);
}
/** Draw it as the fingers have it. Kept inside: a picture larger than its frame always covers it, a smaller one stays in it. */
function draw() {
  const { g, el, bg, clip } = A; const set = (k, v) => el.style.setProperty(k, v, 'important');
  const inside = (v, room) => (Math.abs(room) < 1 ? null : Math.min(Math.max(v, Math.min(0, room)), Math.max(0, room)));
  const rx = g.W - g.nW * g.s; const ry = g.H - g.nH * g.s; const x = inside(g.x, rx); const y = inside(g.y, ry);
  if (x !== null) g.px = x / rx; if (y !== null) g.py = y / ry;
  const at = (v) => Math.round(v * 10000) / 100; g.pos = `${at(g.px)}% ${at(g.py)}%`;
  set('transition', 'none');
  if (bg) { set('background-position', g.pos); set('background-attachment', 'scroll'); } else set('object-position', g.pos);
  set('transform-origin', g.pos);
  if (!g.sized) { if (clip) placed({ pos: g.pos, zoom: 100 * (parseFloat(getComputedStyle(el).scale) || 1) }, { clip }).filter((d) => d.startsWith('clip-path')).forEach((d) => set('clip-path', d.slice(11))); return; }
  if (g.tiled) { set('background-size', `${(g.nW * g.s * 100) / g.W}% auto`); set('scale', '1'); return; }
  g.fit = g.s >= g.cover * 0.999 ? 'cover' : 'contain'; g.zoom = Math.round((g.s / (g.fit === 'cover' ? g.cover : g.whole)) * 1000) / 10;
  set(bg ? 'background-size' : 'object-fit', g.fit); set('scale', String(g.zoom / 100));
  if (clip) set('clip-path', placed({ pos: g.pos, zoom: g.zoom }, { clip }).find((d) => d.startsWith('clip-path'))?.slice(11) || 'none');
}
/** The size in the studio's bar: 100% just fills the frame. */
const tell = (first = false) => A?.g && state.post({ type: 'crdc-design-pic-now', size: Math.round((A.g.s / A.g.cover) * 100), stuck: A.stuck || '', first });
function send() {
  const { g } = A; A.live = false; clearTimeout(A.timer);
  state.post({ type: 'crdc-design-pic', pos: g.pos, ...(g.sized ? (g.tiled ? { scale: Math.round((g.nW * g.s * 100) / g.W) } : { fit: g.fit, zoom: g.zoom }) : {}) });
}
/** Resize around a point of the frame that stays where it is. */
function sizeTo(s, fx, fy, from = A.g) {
  const { g } = A;
  s = g.tiled ? Math.min((4 * g.W) / g.nW, Math.max((0.05 * g.W) / g.nW, s)) : Math.min(g.cover * 6, Math.max(g.whole * 0.1, s)); const k = s / from.s;
  [g.x, g.y] = [fx - (fx - from.x) * k, fy - (fy - from.y) * k]; g.s = s; g.sized = true;
}
/** Where the picture lies now (after it was kept inside its frame), for the next movement. */
const settle = () => { const { g } = A; g.x = g.px * (g.W - g.nW * g.s); g.y = g.py * (g.H - g.nH * g.s); return { x: g.x, y: g.y, s: g.s }; };
const inFrame = (x, y) => { const r = frameRect(); return [x - r.left, y - r.top]; };
function holdPic(e) {
  e.preventDefault(); e.stopPropagation(); if (!A.g || A.on.size >= 2) return;
  A.on.set(e.pointerId, [e.clientX, e.clientY]); try { state.adj.setPointerCapture(e.pointerId); } catch { /* the finger is gone already */ }
  if (A.on.size === 1) { A.moved = false; A.at0 = [e.clientX, e.clientY]; } else A.moved = true;
  A.from = settle(); A.p0 = [...A.on.values()].map((p) => [...p]); state.adj.classList.add('is-held');
}
function movePic(e) {
  A.on.set(e.pointerId, [e.clientX, e.clientY]); const p = [...A.on.values()]; const { g } = A; if (!g) return;
  if (!A.moved && Math.hypot(e.clientX - A.at0[0], e.clientY - A.at0[1]) < (e.pointerType === 'touch' ? 8 : 3)) return;
  A.moved = true; A.live = true;
  if (p.length === 2) {
    const a = span2(A.p0); const b = span2(p); const [fx, fy] = inFrame(a.x, a.y);
    sizeTo((A.from.s * b.d) / a.d, fx, fy, A.from); g.x += b.x - a.x; g.y += b.y - a.y;
  } else {
    const dx = p[0][0] - A.p0[0][0]; const dy = p[0][1] - A.p0[0][1];
    g.x = A.from.x + dx; g.y = A.from.y + dy;
    const room = Math.abs(dx) > Math.abs(dy) ? [g.W - g.nW * g.s, 'sideways'] : [g.H - g.nH * g.s, 'up or down']; A.stuck = Math.abs(room[0]) < 2 ? room[1] : '';
  }
  draw(); tell();
}
function dropPic(e) {
  A.on.delete(e.pointerId);
  if (A.on.size) { A.from = settle(); A.p0 = [...A.on.values()].map((p) => [...p]); return; }   // one finger left: it goes on moving the picture
  state.adj.classList.remove('is-held');
  if (A.moved) { if (A.live) send(); return; }
  // a tap: on a text, a button or an added item it chooses that one instead
  const under = document.elementsFromPoint(e.clientX, e.clientY).find((x) => x !== state.adj && x !== A.el && x.closest(TEXTS) && pickable(x));
  if (under) { const el = pickable(under.closest(TEXTS)); state.post({ type: 'crdc-design-pic-end' }); adjust(null); choose(el, false); }
}
const later = () => { A.live = true; clearTimeout(A.timer); A.timer = setTimeout(() => A?.live && !A.on.size && send(), 350); };
function wheelPic(e) {
  if (!A.g || A.on.size) return; settle();
  const dy = e.deltaMode === 1 ? e.deltaY * 40 : e.deltaY; const [fx, fy] = inFrame(e.clientX, e.clientY);
  sizeTo(A.g.s * Math.exp(-Math.max(-200, Math.min(200, dy)) * (e.ctrlKey ? 0.01 : 0.0012)), fx, fy); draw(); tell(); later();
}
/** The studio's + and − buttons. */
function resizePic(k) { if (!A.g) return; settle(); sizeTo(A.g.s * k, A.g.W / 2, A.g.H / 2); draw(); tell(); later(); }
function picKey(e) {
  const by = { ArrowLeft: [-1, 0], ArrowRight: [1, 0], ArrowUp: [0, -1], ArrowDown: [0, 1] }[e.key];
  if (by && A.g) { e.preventDefault(); settle(); const k = e.shiftKey ? 20 : 4; A.g.x += by[0] * k; A.g.y += by[1] * k; draw(); later(); return true; }
  if (['+', '=', '-'].includes(e.key)) { e.preventDefault(); resizePic(e.key === '-' ? 1 / 1.1 : 1.1); return true; }
  if (e.key === 'Escape') { e.preventDefault(); state.post({ type: 'crdc-design-pic-end' }); adjust(null); place(); return true; }
  return ['Delete', 'Backspace'].includes(e.key);
}
function placePic() {
  const { adj } = state; if (!A?.el.isConnected) { adj.hidden = true; return; }
  const r = frameRect(); adj.hidden = false;
  Object.assign(adj.style, { left: `${r.left + scrollX}px`, top: `${r.top + scrollY}px`, width: `${r.width}px`, height: `${r.height}px` });
}

// --------------------------------------------------------------- locks --
const locked = (el) => !!el?.hasAttribute?.('data-pe-locked');
/** A small lock on every locked element (redrawn with the boxes). */
function badges() {
  const m = state.marks; if (!m) return;
  $$('.pe-lockbadge', m).forEach((b) => b.remove());
  for (const el of $$('[data-pe-locked]')) {
    const r = el.getBoundingClientRect(); if (!r.width && !r.height) continue;
    m.insertAdjacentHTML('beforeend', `<span class="pe-lockbadge" title="Locked" style="left:${r.right + scrollX - 12}px;top:${r.top + scrollY - 10}px">🔒</span>`);
  }
}

// -------------------------------------------------------------- guides --
/** How near counts as lined up: 6 px on the screen, whatever the preview's scale. */
const snapPx = () => { try { const w = window.frameElement?.getBoundingClientRect().width; return w ? Math.max(3, Math.min(30, 6 * (innerWidth / w))) : 6; } catch { return 6; } };
const docRect = (el) => { const r = rectOf(el); return { l: r.left + scrollX, t: r.top + scrollY, r: r.right + scrollX, b: r.bottom + scrollY }; };
/**
 * When a drag starts: where the element is, and the edges and centres it can line up with: the other elements in
 * its section that can be chosen (not the ones inside it or around it) and the section itself.
 */
/*
 * Changing the size of one element must not move the others: where they stand is noted before (capture), and after the
 * change the space after the element is set so that they stand there again (hold). The studio uses both too, for
 * sizes that are typed.
 */
const boxOf = (x) => { const w = x.ownerDocument.defaultView; const r = rectOf(x); return [r.left + w.scrollX, r.top + w.scrollY, r.width, r.height]; };
export function capture(el) {
  const sec = el.closest('[data-ds]'); const w = el.ownerDocument.defaultView; el.style.transition = 'none';
  const others = sec ? [...sec.querySelectorAll('*')].filter((x) => !x.contains(el) && !el.contains(x) && !x.closest('ds-bg, svg') && x.getClientRects().length).slice(0, 400) : [];
  return { size: boxOf(el), mb: parseFloat(w.getComputedStyle(el).marginBottom) || 0, mr: parseFloat(w.getComputedStyle(el).marginRight) || 0, others: others.map((x) => [x, boxOf(x)]), sec, h: sec ? boxOf(sec)[3] : 0 };
}
export function hold(el, cap) {
  const st = el.style; const was = [st.marginBottom, st.marginRight]; st.transition = 'none';
  const off = (i) => { let v = 0; for (const [x, r] of cap.others) { const d = boxOf(x)[i] - r[i]; if (Math.abs(d) > Math.abs(v)) v = d; } if (i && cap.sec) { const d = boxOf(cap.sec)[3] - cap.h; if (Math.abs(d) > Math.abs(v)) v = d; } return v; };
  const fix = (i, prop, m) => {
    let best = Math.abs(off(i)); if (best < 0.6) return null;
    let out = null; const tryIt = (v) => { st.setProperty(prop, `${v}px`, 'important'); const o = Math.abs(off(i)); if (o < best) { best = o; out = v; } };
    tryIt(m - (boxOf(el)[2 + i] - cap.size[2 + i]));
    // margins that run into each other, or content lined up at the bottom or in the middle: a little more or less
    for (let n = 0; n < 3 && best >= 0.6; n++) { const from = out ?? m; const by = best; for (const k of [1, -1, 2, -2]) if (best >= 0.6) tryIt(from + k * by); }
    if (out === null) st.removeProperty(prop); else st.setProperty(prop, `${out}px`, 'important');
    return out;
  };
  const kr = fix(0, 'margin-right', cap.mr); const kb = fix(1, 'margin-bottom', cap.mb);
  setTimeout(() => { [st.marginBottom, st.marginRight] = was; st.removeProperty('transition'); }, 600);   // by then the design has it
  return { kb, kr, mb: cap.mb, mr: cap.mr };
}
/** Resize handles: [across, down, cursor]. */
const HANDLES = [[-1, -1, 'nwse'], [0, -1, 'ns'], [1, -1, 'nesw'], [-1, 0, 'ew'], [1, 0, 'ew'], [-1, 1, 'nesw'], [0, 1, 'ns'], [1, 1, 'nwse']];
function snapInfo(el) {
  const sec = sectionOf(el);
  const others = [];
  if (sec) {
    for (const x of sec.querySelectorAll(PICKABLE)) {
      if (others.length >= 200) break;
      if (x === el || x.contains(el) || el.contains(x) || x.closest('.pe-box, [hidden]')) continue;
      const r = rectOf(x);
      if (r.width < 4 || r.height < 4) continue;
      others.push(docRect(x));
    }
  }
  return { r0: docRect(el), sec: sec ? docRect(sec) : null, others };
}
/** Line up: the nearest match within SNAP px on each axis. side: while resizing, which edges move ({ x, y }: -1 left/top, 1 right/bottom, 0 none). Returns the correction and draws the guides and distances. */
function guides(d, dx, dy, side) {
  const SNAP = d.snap ??= snapPx();
  const at = (a, n) => (!side || side[a] === n ? 1 : 0);
  const r = { l: d.r0.l + dx * at('x', -1), t: d.r0.t + dy * at('y', -1), r: d.r0.r + dx * at('x', 1), b: d.r0.b + dy * at('y', 1) };
  const all = d.sec ? [d.sec, ...d.others] : d.others;
  const mine = (a, b, s) => (!side ? [[a, 0], [(a + b) / 2, 1], [b, 2]] : s ? [[s < 0 ? a : b, 0]] : []);   // when resizing only the dragged edges move
  let best = { x: null, y: null };
  for (const o of all) {
    for (const [v, w] of mine(r.l, r.r, side?.x)) for (const t of [o.l, (o.l + o.r) / 2, o.r]) {
      const diff = t - v; if (Math.abs(diff) <= SNAP && (!best.x || Math.abs(diff) < Math.abs(best.x.diff))) best.x = { diff, at: t, o, w };
    }
    for (const [v, w] of mine(r.t, r.b, side?.y)) for (const t of [o.t, (o.t + o.b) / 2, o.b]) {
      const diff = t - v; if (Math.abs(diff) <= SNAP && (!best.y || Math.abs(diff) < Math.abs(best.y.diff))) best.y = { diff, at: t, o, w };
    }
  }
  const ax = best.x ? best.x.diff : 0; const ay = best.y ? best.y.diff : 0;
  const f = { l: r.l + ax * at('x', -1), r: r.r + ax * at('x', 1), t: r.t + ay * at('y', -1), b: r.b + ay * at('y', 1) };
  const out = [];
  if (best.x) { const o = best.x.o; const t = Math.min(o.t, f.t); out.push(`<span class="pe-guide is-x" style="left:${best.x.at}px;top:${t}px;height:${Math.max(o.b, f.b) - t}px"></span>`); }
  if (best.y) { const o = best.y.o; const l = Math.min(o.l, f.l); out.push(`<span class="pe-guide is-y" style="top:${best.y.at}px;left:${l}px;width:${Math.max(o.r, f.r) - l}px"></span>`); }
  // distances to the nearest neighbour on each side (that shares some height or width with it)
  const near = { left: null, right: null, up: null, down: null };
  for (const o of d.others) {
    const sameRow = o.b > f.t && o.t < f.b; const sameCol = o.r > f.l && o.l < f.r;
    if (sameRow && o.r <= f.l && (!near.left || f.l - o.r < near.left.g)) near.left = { g: f.l - o.r, o };
    if (sameRow && o.l >= f.r && (!near.right || o.l - f.r < near.right.g)) near.right = { g: o.l - f.r, o };
    if (sameCol && o.b <= f.t && (!near.up || f.t - o.b < near.up.g)) near.up = { g: f.t - o.b, o };
    if (sameCol && o.t >= f.b && (!near.down || o.t - f.b < near.down.g)) near.down = { g: o.t - f.b, o };
  }
  const eqX = near.left && near.right && Math.abs(near.left.g - near.right.g) <= 2;
  const eqY = near.up && near.down && Math.abs(near.up.g - near.down.g) <= 2;
  const label = (g, eq) => `<b>${eq ? '= ' : ''}${Math.round(g)} px</b>`;
  const mid = (a, b) => (Math.max(a.t, b.t) + Math.min(a.b, b.b)) / 2;
  const cen = (a, b) => (Math.max(a.l, b.l) + Math.min(a.r, b.r)) / 2;
  if (near.left && near.left.g < 800) out.push(`<span class="pe-dist is-x ${eqX ? 'is-eq' : ''}" style="left:${near.left.o.r}px;width:${near.left.g}px;top:${mid(f, near.left.o)}px">${label(near.left.g, eqX)}</span>`);
  if (near.right && near.right.g < 800) out.push(`<span class="pe-dist is-x ${eqX ? 'is-eq' : ''}" style="left:${f.r}px;width:${near.right.g}px;top:${mid(f, near.right.o)}px">${label(near.right.g, eqX)}</span>`);
  if (near.up && near.up.g < 800) out.push(`<span class="pe-dist is-y ${eqY ? 'is-eq' : ''}" style="top:${near.up.o.b}px;height:${near.up.g}px;left:${cen(f, near.up.o)}px">${label(near.up.g, eqY)}</span>`);
  if (near.down && near.down.g < 800) out.push(`<span class="pe-dist is-y ${eqY ? 'is-eq' : ''}" style="top:${f.b}px;height:${near.down.g}px;left:${cen(f, near.down.o)}px">${label(near.down.g, eqY)}</span>`);
  clearGuides();
  state.marks.insertAdjacentHTML('beforeend', out.join(''));
  return { ax, ay };
}
function clearGuides() { $$('.pe-guide, .pe-dist', state.marks).forEach((x) => x.remove()); }

// ---------------------------------------------------------------- boxes --
function place() {
  if (!state) return;
  const { box, hov } = state;
  const put = (b, el) => {
    if (!el || !el.isConnected) { b.hidden = true; return; }
    const r = rectOf(el);
    b.hidden = false;
    Object.assign(b.style, { left: `${r.left + scrollX}px`, top: `${r.top + scrollY}px`, width: `${r.width}px`, height: `${r.height}px` });
    return r;
  };
  const r = put(box, state.sel);
  box.classList.toggle('is-locked', !!state.sel && locked(state.sel));
  badges();
  if (r) {
    box.classList.toggle('is-low', r.top < 30); box.classList.toggle('is-tall', tall(state.sel)); box.classList.toggle('is-thin', r.width < 56 || r.height < 24); box.classList.toggle('is-short', r.width < 90 || (tall(state.sel) && r.height < 90));
    $('.pe-tag', box).textContent = `${KIND(state.sel)} · ${Math.round(r.width)} × ${Math.round(r.height)}`;
    $$('.pe-on').forEach((x) => x !== state.sel && x.classList.remove('pe-on'));
    state.sel.classList.add('pe-on');
  }
  put(hov, A ? null : state.hover);
  if (A) box.hidden = true;
  placePic();
}
