// FILE #755 · Design Studio: copy, cut, paste and templates of blocks and sections; copying a look · see docs/FILE-MAP.md
/* ==========================================================================
   CRDC Admin — blocks that travel

   A copied block or section is a small design of its own ("pack"): one section,
   the added content that belongs to it and every change made to it, for every
   screen. Pasting gives everything new names, so a copy and its original never
   change each other. The same pack is kept in this browser (copy and paste
   between pages and tabs) or on the server as a template (functions/v1/studio).

   The page's own blocks are drawn from records and settings. A copy of one is
   made of added content: its words, pictures, links, arrangement and look at
   that moment (snapshot), which can then be changed freely.
   ========================================================================== */
import { url } from '../components.js';
import { screensOf, MAX_SCREENS } from '../screens.js';
import { newItemId, itemName } from './blocks.js';

const clone = (v) => JSON.parse(JSON.stringify(v));
const CLIP = 'crdc-design-clip';
const stepOf = (id) => `ds-item.it-${id}`;
const parts = (p) => (p || '').split(' > ').filter(Boolean);

// ----------------------------------------------------------- clipboard --
export function putClip(c) { localStorage.setItem(CLIP, JSON.stringify({ ...c, at: Date.now() })); }
export function getClip() { try { const c = JSON.parse(localStorage.getItem(CLIP) || 'null'); return c && ['block', 'section', 'look'].includes(c.kind) ? c : null; } catch { return null; } }

// ------------------------------------------------------------- packing --
const usedScreens = (work, list) => (work.screens || []).filter((x) => list.some((o) => o?.x?.[x.id]));
/** An added item with everything inside it and every change made to them. */
export function packItem(work, id) {
  const root = work.items.find((x) => x.id === id); if (!root) return null;
  const mine = (p) => parts(p).includes(stepOf(id));
  const cut = (p) => { const a = parts(p); return a.slice(a.indexOf(stepOf(id))).join(' > '); };   // named from the block itself, wherever it stood
  const items = [{ ...clone(root), sec: 't1' }, ...work.items.filter((x) => x.sec === root.sec && mine(x.in)).map((x) => ({ ...clone(x), sec: 't1', in: cut(x.in) }))];
  delete items[0].in; delete items[0].at;
  const edits = work.edits.filter((e) => e.sec === root.sec && mine(e.sel)).map((e) => ({ ...clone(e), sec: 't1', sel: cut(e.sel) }));
  return pack('block', itemName(root), { sections: [{ id: 't1', type: 'text', content: {}, style: {} }], items, edits, screens: usedScreens(work, edits) });
}
/** A section made in the studio, whole. */
export function packSection(work, s, name) {
  const edits = clone(work.edits.filter((e) => e.sec === s.id));
  return pack('section', name, { sections: [{ ...clone(s), locked: false, hidden: false }], items: clone(work.items.filter((x) => x.sec === s.id)), edits, screens: usedScreens(work, [...edits, s.style]) });
}
const pack = (kind, name, d) => ({ kind, name: name.slice(0, 80), data: { v: 2, ...d } });

// ----------------------------------------------------------- unpacking --
/** The pack's own screen ranges on this page: the same range is used again, a free one is added, one that overlaps another is left out. */
function adopt(work, screens) {
  const names = new Map(); let lost = 0;
  for (const x of screens || []) {
    const [p] = screensOf({ screens: [x] }); if (!p) continue;
    const here = screensOf(work); const same = here.find((y) => y.range[0] === p.range[0] && y.range[1] === p.range[1]);
    if (same) { names.set(x.id, same.id); continue; }
    if (here.length >= MAX_SCREENS || here.some((y) => p.range[0] <= y.range[1] && p.range[1] >= y.range[0])) { lost++; continue; }
    const id = here.some((y) => y.id === x.id) ? `x${Math.random().toString(36).slice(2, 8)}` : x.id;
    work.screens = [...(work.screens || []), { ...clone(x), id }].sort((a, b) => a.from - b.from); names.set(x.id, id);
  }
  const fix = (o) => { if (!o?.x) return; const x = {}; for (const [k, v] of Object.entries(o.x)) if (names.has(k)) x[names.get(k)] = v; if (Object.keys(x).length) o.x = x; else delete o.x; };
  return { fix, lost };
}
/** The server writes an empty map as []: a map again, or new settings would be lost. */
function maps(e) { for (const k of ['s', 'm']) if (!e[k] || Array.isArray(e[k])) e[k] = {}; }
const room = (work, n) => (work.items.length + n > 300 ? 'This page has the most added items it can hold (300).' : '');
/** Put a block into a section or block of this page. host: { sec, in? }; base: the name of the section's content part (contentPath).
     Returns { id, lost } or { error }. */
export function pasteBlock(work, p, host, { base: within = '', keepPlace = false } = {}) {
  const d = clone(p.data); const root = d.items?.[0]; if (!root) return { error: 'There is nothing to paste.' };
  const full = room(work, d.items.length); if (full) return { error: full };
  const names = new Map(d.items.map((x) => [stepOf(x.id), newItemId()]));
  const ids = new Map(d.items.map((x) => [x.id, names.get(stepOf(x.id))]));
  const base = parts(host.in || within);
  const re = (path) => [...base, ...parts(path).map((s) => (names.has(s) ? stepOf(names.get(s)) : s))].join(' > ');
  const { fix, lost } = adopt(work, d.screens);
  d.items.forEach((x, i) => { x.id = ids.get(x.id); x.sec = host.sec; if (i) x.in = re(x.in); else { if (host.in) x.in = host.in; } });
  for (const e of d.edits || []) {
    maps(e); const isRoot = e.sel === stepOf(root0(p)); e.sec = host.sec; e.sel = re(e.sel); fix(e);
    if (isRoot) { delete e.s?.lock; if (!keepPlace) for (const o of [e.s, e.t, e.m, ...Object.values(e.x || {})]) if (o) { delete o.dx; delete o.dy; delete o.kb; delete o.kr; } }   // it starts in line at its new place
  }
  work.items.push(...d.items); work.edits.push(...(d.edits || []));
  return { id: d.items[0].id, lost };
}
const root0 = (p) => p.data.items[0].id;
/** Put a section after another one. Returns { id, lost } or { error }. */
export function pasteSection(work, p, after) {
  const d = clone(p.data); const s = d.sections?.[0]; if (!s) return { error: 'There is nothing to paste.' };
  if (work.sections.length >= 60) return { error: 'This page has the most sections it can hold (60).' };
  const full = room(work, d.items?.length || 0); if (full) return { error: full };
  const names = new Map((d.items || []).map((x) => [stepOf(x.id), newItemId()]));
  const re = (path) => parts(path).map((q) => (names.has(q) ? stepOf(names.get(q)) : q)).join(' > ');
  const { fix, lost } = adopt(work, d.screens);
  const id = `${s.type}-${Math.random().toString(36).slice(2, 8)}`;
  Object.assign(s, { id, locked: false, hidden: false, content: s.content && !Array.isArray(s.content) ? s.content : {}, style: s.style && !Array.isArray(s.style) ? s.style : {} }); fix(s.style);
  for (const x of d.items || []) { x.id = names.get(stepOf(x.id)); x.sec = id; if (x.in) x.in = re(x.in); }
  for (const e of d.edits || []) { maps(e); e.sec = id; e.sel = re(e.sel); fix(e); }
  const at = work.sections.findIndex((x) => x.id === after);
  work.sections.splice(at < 0 ? work.sections.length : at + 1, 0, s); work.items.push(...(d.items || [])); work.edits.push(...(d.edits || []));
  return { id, lost };
}

// ---------------------------------------------------------------- look --
const PLACE = ['dx', 'dy', 'w', 'h', 'kb', 'kr', 'lock', 'overlap', 'z', 'hide'];
/** The look of an element ({ s, t, m, x, bg }) or a section (its style), without its place, for pasting on others of any kind. */
export function lookOf(work, src, kind) {
  const o = clone(src || {}); const l = kind === 'section' ? o : { s: o.s || {}, t: o.t, m: o.m, x: o.x, bg: o.bg };
  if (kind !== 'section') for (const y of [l.s, l.t, l.m, ...Object.values(l.x || {})]) if (y) for (const k of PLACE) delete y[k];
  return { kind: 'look', of: kind, look: l, screens: usedScreens(work, [l]) };
}
export function wearLook(work, clip, to) {
  const l = clone(clip.look); const { fix, lost } = adopt(work, clip.screens); fix(l);
  if (clip.of === 'section') { for (const k of Object.keys(to)) delete to[k]; Object.assign(to, l); return { lost }; }
  const keep = (o) => Object.fromEntries(PLACE.filter((k) => o?.[k] !== undefined).map((k) => [k, o[k]]));
  const x = { ...Object.fromEntries(Object.entries(to.x || {}).map(([k, v]) => [k, keep(v)])) };
  for (const [k, v] of Object.entries(l.x || {})) x[k] = { ...v, ...x[k] };
  to.s = { ...l.s, ...keep(to.s) }; to.t = { ...l.t, ...keep(to.t) }; to.m = { ...l.m, ...keep(to.m) }; to.x = x;
  if (l.bg) to.bg = l.bg; else delete to.bg;
  return { lost };
}

// ------------------------------------------------------------ snapshot --
const hex = (c) => {
  const m = /^rgba?\(([\d.]+), ([\d.]+), ([\d.]+)(?:, ([\d.]+))?\)$/.exec(c || ''); if (!m || m[4] === '0') return null;
  const h = (n) => Math.round(+n).toString(16).padStart(2, '0'); return `#${h(m[1])}${h(m[2])}${h(m[3])}${m[4] !== undefined && +m[4] < 1 ? h(+m[4] * 255) : ''}`;
};
const siteRoot = () => new URL(url('index.html'), location.href).href.replace(/index\.html$/, '');
/** An address as designs keep it: relative to the website, so it works on every address of the site. */
function address(u, media = false) {
  if (!u) return undefined;
  const r = siteRoot(); const o = new URL(u, r);
  if (o.origin === location.origin) { const p = o.href.startsWith(r) ? o.href.slice(r.length) : o.pathname + o.search; return media || !/^admin\//.test(p) ? p : undefined; }
  return /^(https|mailto|tel):$/.test(o.protocol) ? u : undefined;
}
const BLOCKY = 'DIV,SECTION,ARTICLE,HEADER,FOOTER,ASIDE,MAIN,UL,OL,DL,FIGURE,FORM,TABLE,NAV,H1,H2,H3,H4,H5,H6,P,BLOCKQUOTE,IMG,PICTURE,VIDEO,DS-ITEM'.split(',');
/**
 * One of the page's own elements as added content. el: the element in the preview. Returns a pack, or null when
 * there is nothing that can be copied (a form, a map…). limited: more than 40 parts, the rest is left out.
 */
export function snapshot(work, el, name) {
  const win = el.ownerDocument.defaultView; const items = []; const edits = []; let limited = false;
  const px = (v) => Math.round(parseFloat(v) || 0);
  const add = (into, x, s) => {
    if (items.length >= 40) { limited = true; return null; }
    const id = newItemId(); const it = { id, sec: 't1', ...x }; if (into) it.in = into; items.push(it);
    const path = into ? `${into} > ${stepOf(id)}` : stepOf(id);
    const real = Object.fromEntries(Object.entries(s || {}).filter(([, v]) => v !== undefined && v !== null && v !== ''));
    if (Object.keys(real).length) edits.push({ sec: 't1', sel: path, one: true, s: { fluid: true, ...real } });
    return path;
  };
  const text = (e, type, words, into) => {
    const c = win.getComputedStyle(e); const size = parseFloat(c.fontSize);
    const align = ['center', 'right', 'justify'].includes(c.textAlign) ? c.textAlign : undefined;
    const ls = parseFloat(c.letterSpacing) / size; const lh = parseFloat(c.lineHeight) / size;
    add(into, type === 'heading' ? { type, text: words.slice(0, 500), level: { H1: 'h2', H2: 'h2', H3: 'h3' }[e.tagName] || 'h4' } : { type, text: words.slice(0, 6000) },
      { size: Math.round(size), weight: Math.round((+c.fontWeight || 400) / 100) * 100, color: hex(c.color), align, italic: c.fontStyle === 'italic' || undefined, upper: c.textTransform === 'uppercase' || undefined,
        ls: Math.abs(ls) > 0.005 ? Math.max(-0.1, Math.min(0.5, +ls.toFixed(2))) : undefined, lh: lh ? Math.max(0.8, Math.min(3, +lh.toFixed(2))) : undefined, mt: 0, mb: px(c.marginBottom) || undefined });
  };
  const walk = (e, into) => {
    if (['SCRIPT', 'STYLE', 'DS-BG', 'BR', 'SVG', 'svg', 'INPUT', 'SELECT', 'TEXTAREA', 'IFRAME', 'TEMPLATE'].includes(e.tagName)) return;
    const c = win.getComputedStyle(e); if (c.display === 'none' || c.visibility === 'hidden') return;
    if (e.tagName === 'DS-ITEM') {   // something added before: copied as it is
      const p = packItem(work, e.dataset.dsItem); if (!p) return; if (items.length + p.data.items.length > 40) { limited = true; return; }
      const names = new Map(p.data.items.map((x) => [stepOf(x.id), newItemId()])); const re = (q) => [...parts(into), ...parts(q).map((s) => (names.has(s) ? stepOf(names.get(s)) : s))].join(' > ');
      p.data.items.forEach((x, i) => items.push({ ...x, id: names.get(stepOf(x.id)), ...(i ? { in: re(x.in) } : into ? { in: into } : {}) })); p.data.edits.forEach((x) => edits.push({ ...x, sel: re(x.sel) })); return;
    }
    if (e.tagName === 'IMG') { const src = address(e.currentSrc || e.src, true); if (src) add(into, { type: 'image', src, alt: e.alt || undefined, fit: c.objectFit === 'contain' ? 'contain' : 'cover' }, { radius: px(c.borderTopLeftRadius) || undefined }); return; }
    if (e.tagName === 'VIDEO') { const src = address(e.currentSrc || e.src, true); if (src) add(into, { type: 'video', src, poster: address(e.poster, true), controls: e.controls }); return; }
    const words = (e.innerText || '').trim(); const kids = [...e.children].some((x) => BLOCKY.includes(x.tagName) || x.querySelector('img, video, h1, h2, h3, h4, p'));
    if (e.matches('a.btn, .btn') && words) { add(into, { type: 'button', label: words.slice(0, 80), href: address(e.getAttribute('href') && e.href) || undefined, style: e.classList.contains('gold') ? 'gold' : e.classList.contains('ghost') ? 'ghost' : 'solid' }); return; }
    if (e.tagName === 'BUTTON') return;
    if (e.tagName === 'A' && !kids) { if (words) add(into, { type: 'link', label: words.slice(0, 200), href: address(e.href) }); return; }
    if (/^H[1-6]$/.test(e.tagName)) { if (words) text(e, 'heading', words, into); return; }
    if (!kids) { if (words) text(e, 'text', words, into); return; }
    // a block: its arrangement and look, then what it holds
    const grid = /grid$/.test(c.display); const flex = /flex$/.test(c.display); const cols = grid ? c.gridTemplateColumns.split(' ').filter((x) => /px$/.test(x)).length : 0;
    const bw = px(c.borderTopWidth); const look = { lay: grid ? 'grid' : flex ? 'flex' : undefined, cols: grid ? Math.min(12, Math.max(1, cols)) : undefined, dir: flex && c.flexDirection !== 'row' ? c.flexDirection : undefined,
      gap: grid || flex ? Math.min(200, px(c.columnGap)) : undefined, bg: hex(c.backgroundColor), pt: px(c.paddingTop) || undefined, pr: px(c.paddingRight) || undefined, pb: px(c.paddingBottom) || undefined, pl: px(c.paddingLeft) || undefined,
      radius: px(c.borderTopLeftRadius) || undefined, border: bw ? hex(c.borderTopColor) : undefined, bw: bw || undefined };
    const inside = [...e.children]; const plain = !look.lay && !look.bg && !look.border && !look.pt && !look.pl;
    if (into && plain && inside.length === 1) { walk(inside[0], into); return; }   // a wrapper without a look of its own
    const p = add(into, { type: 'box' }, look); if (p) inside.forEach((x) => walk(x, p));
  };
  walk(el, '');
  // Light words on a dark section: the copy takes the dark colour along, or it could not be read elsewhere.
  if (items[0]?.type === 'box') {
    let look = edits.find((e) => e.sel === stepOf(items[0].id)); let bg = null;
    for (let x = el; x && !bg; x = x.parentElement) bg = hex(win.getComputedStyle(x).backgroundColor);
    const dark = bg && [1, 3, 5].reduce((n, i, j) => n + parseInt(bg.slice(i, i + 2), 16) * [0.3, 0.59, 0.11][j], 0) < 110;
    if (dark && !look?.s.bg) {
      if (!look) edits.unshift(look = { sec: 't1', sel: stepOf(items[0].id), one: true, s: { fluid: true } });
      Object.assign(look.s, { bg: bg.slice(0, 7), pt: look.s.pt || 32, pb: look.s.pb || 32, pl: look.s.pl || 32, pr: look.s.pr || 32 });
    }
  }
  if (!items.length || (items.length === 1 && items[0].type === 'box')) return null;
  return { ...pack('block', name, { sections: [{ id: 't1', type: 'text', content: {}, style: {} }], items, edits, screens: [] }), limited };
}
