// FILE #758 · Before and after: the real page twice, side by side, with what changed marked · see docs/FILE-MAP.md
/* ==========================================================================
   CRDC Admin — Before and after

   The administrator sees every submission twice: the page as it is, and the
   page as it would be. Both are the website's own pages, opened in frames and
   given the item to draw (js/compareframe.js); nothing is saved to show them.
   What was taken away is outlined in red on the left, what is new in green on
   the right, and what only looks different in gold on both. "Next change"
   walks through them; the two pages scroll together.
   "Field by field" lists every changed value, before and after.
   ========================================================================== */
import { $, $$, esc, url } from '../components.js';
import { pageDef, defaultDesign, builtinLabel, safeSelector } from '../design.js';
import { screensOf } from '../screens.js';
import { COLLECTIONS } from './content.js';
import { diffView } from './review.js';

const SETTING_PAGES = { 'page:home': 'index.html', 'page:about': 'about.html', 'page:founder': 'founder.html', 'page:story': 'founding-story.html', 'page:fellowship': 'fellowship.html', 'page:privacy': 'privacy.html',
  site: 'contact.html', theme: 'index.html', footer: 'index.html', typography: 'index.html' };
const NEW_ID = '00000000-0000-4000-8000-000000000001';
/* The widths the Design Studio draws its three screens at. */
export const WIDTHS = { desk: 1366, tablet: 834, phone: 390 };
export const SCREEN = { desk: 'Computer', tablet: 'Tablet', phone: 'Phone' };

/** The website page that shows an item, or null when no page does (bill settings, imports). */
export function pageOf(kind, target, row) {
  const slug = encodeURIComponent(row?.slug || 'item');
  switch (kind) {
    case 'entries': return row?.collection === 'journal' ? `post.html?slug=${slug}` : row?.collection === 'posts' ? null : COLLECTIONS[row?.collection]?.view({ ...row, slug: row?.slug || 'item' }) || null;
    case 'artworks': return `artwork.html?slug=${slug}`;
    case 'artwork_series': return `artworks.html?series=${slug}`;
    case 'artwork_categories': return `artworks.html?category=${slug}`;
    case 'collaborators': return `collaborator.html?slug=${slug}`;
    case 'services': return `service.html?slug=${slug}`;
    case 'service_categories': return 'consultancy.html';
    case 'courses': return 'education.html';
    case 'site_settings': return /^design:/.test(target) ? pageDef(target.slice(7))?.file || null : SETTING_PAGES[target] || null;
    default: return null;
  }
}

/** The item as the page must see it: published, with an address. */
function shown(kind, target, row) {
  if (row === null || row === undefined) return null;
  if (kind === 'site_settings') return row;
  const past = !row.publish_at || new Date(row.publish_at) > new Date() ? new Date(Date.now() - 6e4).toISOString() : row.publish_at;
  const r = { ...row, slug: row.slug || 'item' };
  if (['services', 'service_categories'].includes(kind)) r.is_active = true; else r.status = row.status === 'closed' ? 'closed' : 'published';
  if (kind === 'entries') r.publish_at = past;
  return r;
}

/** The website page that shows each side of a change (null: it does not exist on that side, or no page shows it). */
export function filesOf(c) {
  const setting = c.kind === 'site_settings';   // a page exists with its standard look and words before anything is saved for it
  return { before: c.before || setting ? pageOf(c.kind, c.target, c.before) : null, after: c.after || setting ? pageOf(c.kind, c.target, c.after) : null };
}

/** Open one side's page in a frame, which put() places in the document. Resolves with the page's document once it has finished drawing. */
export function drawPage(c, side, file, put) {
  return new Promise((done) => {
    const key = `${side}-${Math.random().toString(36).slice(2)}`;
    const item = (window.crdcCompare ||= {})[key] = { kind: c.kind, target: c.kind === 'site_settings' ? c.target : c.target || NEW_ID, row: shown(c.kind, c.target, c[side]) };
    const f = document.createElement('iframe'); f.title = side === 'before' ? 'The page before the change' : 'The page after the change';
    const [path, hash] = file.split('#'); f.src = `${url(path)}${path.includes('?') ? '&' : '?'}compare=${key}${hash ? `#${hash}` : ''}`;
    put(f);
    let last = ''; let calm = 0; const t0 = Date.now();
    const tick = setInterval(() => {
      if (!f.isConnected) { clearInterval(tick); return done(null); }
      let d = null; try { d = f.contentDocument; } catch { /* not ready */ }
      // Drawn, nothing under way (js/compareframe.js), its stylesheets there; then calm for a second.
      const m = d?.querySelector('#main'); const now = m && d.readyState === 'complete' && item.drawn && !item.busy && [...d.querySelectorAll('link[rel="stylesheet"]')].every((l) => l.sheet) ? `${m.innerText.length}|${m.querySelectorAll('img,video,section').length}|${m.scrollHeight}` : '';
      // Every picture is fetched, also those further down, so that the two pages keep their length while the changes are looked at.
      const pics = now ? [...d.images] : []; pics.forEach((x) => { if (x.loading === 'lazy') x.loading = 'eager'; });
      if (pics.some((x) => !x.complete) && Date.now() - t0 < 12000) { last = ''; calm = 0; return; }
      calm = now && now === last ? calm + 1 : 0; last = now;
      if (calm >= 4 || Date.now() - t0 > 40000) { clearInterval(tick); delete window.crdcCompare[key]; done(m ? d : null); }
    }, 250);
  });
}

/** Links and forms do nothing in here; pictures and texts that slide in are shown at once. */
export function quiet(d) {
  d.addEventListener('click', (e) => { if (e.target.closest('a, button, form, [data-lightbox]')) { e.preventDefault(); e.stopPropagation(); } }, true);
  d.addEventListener('submit', (e) => e.preventDefault(), true);
  const s = d.createElement('style');
  s.textContent = '.reveal,.reveal-line,[data-reveal]{opacity:1!important;transform:none!important;transition:none!important}[data-cmp-mark]{outline:4px solid #c08a1e!important;outline-offset:4px}img[data-cmp-mark],video[data-cmp-mark]{outline-offset:-4px!important}[data-cmp-on]:is(img,video){outline-offset:-7px!important}[data-cmp-mark=add]{outline-color:#1f8a5f!important;background-color:rgba(31,138,95,.14)}[data-cmp-mark=del]{outline-color:#c0392b!important;background-color:rgba(192,57,43,.12)}[data-cmp-on]{outline-width:7px!important}cmp-edge{position:absolute;inset:0;z-index:99;border:6px solid #c08a1e;pointer-events:none}[data-cmp-on]>cmp-edge{border-width:10px}';
  d.head.append(s); d.querySelectorAll('.reveal,.reveal-line,[data-reveal]').forEach((x) => x.classList.add('is-in'));
}

/**
 * The view for one change. c: { kind, target, before, after, names, beforeLabel, afterLabel } (before or after null: it does not exist).
 * Returns { html, count, wire(root) }. preview: only the page as it would be, for whoever is still working on it.
 */
export function compareView(c) {
  const diff = diffView(c.before, c.after ?? {}, { beforeLabel: 'Before', afterLabel: 'After', names: c.names, gone: c.after === null });
  const files = filesOf(c); if (c.preview) files.before = null;
  const visual = files.before || files.after;
  const design = c.kind === 'site_settings' && /^design:/.test(c.target || '');
  const pane = (side, title, none) => `<figure class="cmp-pane is-${side}" data-side="${side}"><figcaption><strong>${side === 'before' ? 'Before' : 'After'}</strong> <span>${esc(title)}</span></figcaption>
    <div class="cmp-box" data-box>${files[side] ? '<p class="cmp-note">Loading the page…</p>' : `<p class="cmp-note">${esc(none)}</p>`}</div></figure>`;
  if (c.preview) return { count: 0, html: `<section class="cmp" data-cmp data-on="after">${visual ? `<div class="cmp-bar"><div class="cmp-set" role="group" aria-label="Screen">${Object.entries(SCREEN).map(([k, l]) => `<button type="button" data-cmp-w="${k}">${l}</button>`).join('')}</div><span class="small muted" data-cmp-n role="status"></span></div>
    <div class="cmp-panes is-one">${pane('after', 'as it would look')}</div>` : `<p class="notice">This has no page of its own on the website. These are the values you filled in:</p>${diffView({}, c.after ?? {}, { beforeLabel: 'Before', afterLabel: 'Filled in', names: c.names }).html}`}</section>`, wire: (root) => { if (visual) wire($('[data-cmp]', root), c, files, false); } };
  const html = `<section class="cmp" data-cmp data-on="after">
    ${visual ? `<div class="cmp-bar">
      <div class="cmp-set cmp-sides" role="group" aria-label="Which page"><button type="button" data-cmp-side="before">Before</button><button type="button" data-cmp-side="after" class="is-on">After</button></div>
      <div class="cmp-set" role="group" aria-label="Screen">${Object.entries(SCREEN).map(([k, l]) => `<button type="button" data-cmp-w="${k}">${l}</button>`).join('')}</div>
      <div class="cmp-set"><button type="button" data-cmp-go="-1" aria-label="Previous change" disabled>‹</button><span data-cmp-n role="status">Looking for changes…</span><button type="button" data-cmp-go="1" aria-label="Next change" disabled>›</button></div>
      <p class="cmp-what" data-cmp-what hidden></p>
      <p class="cmp-key"><i class="is-del"></i>Taken away <i class="is-add"></i>New <i class="is-edit"></i>Looks different</p></div>
    <div class="cmp-panes">${pane('before', c.beforeLabel || 'on the website now', 'Nothing yet. This is something new.')}${pane('after', c.afterLabel || 'as submitted', 'Nothing. It is taken off the website.')}</div>` : ''}
    ${design ? `<details class="cmp-fields"><summary>Every changed setting (${diff.count})</summary>${diff.html}</details>` : `<h3 class="h5 mt-2">${visual ? 'Field by field' : 'Before and after'} (${diff.count})</h3>${diff.html}`}
  </section>`;
  return { html, count: diff.count, wire: (root) => { if (visual) wire($('[data-cmp]', root), c, files, design); } };
}

function wire(root, c, files, design) {
  const S = { w: matchMedia('(max-width: 700px)').matches ? 'phone' : 'desk', at: -1, stops: [], run: 0, frames: {}, chosen: false };
  const touched = design ? designChanges(c.before, c.after, c.target.slice(7)) : [];
  const styles = design || ['theme', 'typography'].includes(c.target);
  const box = (side) => $(`[data-side="${side}"] [data-box]`, root);
  const say = (t) => { $('[data-cmp-n]', root).textContent = t; };
  const fit = () => { for (const [side, f] of Object.entries(S.frames)) { const b = box(side); const k = Math.min(1, b.clientWidth / WIDTHS[S.w]); if (!b.clientWidth) continue; f.style.width = `${WIDTHS[S.w]}px`; f.style.height = `${Math.ceil(b.clientHeight / k)}px`; f.style.transform = `scale(${k})`; f.style.left = `${Math.max(0, (b.clientWidth - WIDTHS[S.w] * k) / 2)}px`; } };

  const open = (side) => drawPage(c, side, files[side], (f) => { box(side).replaceChildren(f); S.frames[side] = f; fit(); });

  async function draw() {
    const run = ++S.run; S.at = -1; S.stops = []; S.frames = {}; say(c.preview ? 'Loading…' : 'Looking for changes…'); if (!c.preview) $('[data-cmp-what]', root).hidden = true; $$('[data-cmp-go]', root).forEach((b) => (b.disabled = true));
    $$('[data-cmp-w]', root).forEach((b) => b.classList.toggle('is-on', b.dataset.cmpW === S.w));
    const [a, b] = await Promise.all(['before', 'after'].map((s) => (files[s] ? open(s) : null)));
    if (run !== S.run || !root.isConnected) return;
    for (const d of [a, b]) if (d) quiet(d);
    if (c.preview) return say(b ? '' : 'The page could not be shown');
    if (a && b) S.stops = mark(a, b, styles, touched, S.w);
    follow(a, b);
    // Changed only for another screen (a phone, for example): show that one.
    const other = a && b && !S.stops.length && !S.chosen && Object.keys(WIDTHS).find((w) => w !== S.w && touched.some((t) => t.on.includes(w)));
    if (other) { S.chosen = true; S.w = other; return draw(); }
    if (S.stops.length) { $$('[data-cmp-go]', root).forEach((x) => (x.disabled = false)); go(1, false); } else say(a && b ? 'No difference to see on this page' : a || b ? (a ? 'It will be taken away' : 'All of this is new') : 'The page could not be shown');
  }
  let lead = null; let leadTimer = 0;
  /** The two pages scroll together, by how far down each is. */
  function follow(a, b) {
    if (!a || !b) return;
    for (const [me, other] of [[a, b], [b, a]]) me.defaultView.addEventListener('scroll', () => {
      if (lead && lead !== me) return;
      lead = me; clearTimeout(leadTimer); leadTimer = setTimeout(() => { lead = null; }, 160);
      const p = me.documentElement; const o = other.documentElement; const run = p.scrollHeight - p.clientHeight;
      other.defaultView.scrollTo({ top: run > 0 ? (p.scrollTop / run) * (o.scrollHeight - o.clientHeight) : 0, behavior: 'instant' });
    }, { passive: true });
  }
  const bring = (el) => { if (!el) return; const w = el.ownerDocument.defaultView; const r = el.getBoundingClientRect(); w.scrollTo({ top: w.scrollY + r.top - Math.max(40, (w.innerHeight - r.height) / 2), behavior: 'instant' }); };
  function go(step) {
    const n = S.stops.length; if (!n) return;
    S.stops[S.at]?.forEach((x) => x?.removeAttribute('data-cmp-on'));
    S.at = (S.at + step + n) % n;
    lead = 'both'; clearTimeout(leadTimer); leadTimer = setTimeout(() => { lead = null; }, 250);
    S.stops[S.at].forEach((x) => { x?.setAttribute('data-cmp-on', ''); bring(x); });
    say(`Change ${S.at + 1} of ${n}`);
    const what = $('[data-cmp-what]', root); what.textContent = S.stops[S.at].what || ''; what.hidden = !what.textContent;
  }
  root.addEventListener('click', (e) => {
    const g = e.target.closest('[data-cmp-go]'); if (g) return go(+g.dataset.cmpGo);
    const w = e.target.closest('[data-cmp-w]'); if (w && w.dataset.cmpW !== S.w) { S.w = w.dataset.cmpW; S.chosen = true; return draw(); }
    const s = e.target.closest('[data-cmp-side]');
    if (s) { root.dataset.on = s.dataset.cmpSide; $$('[data-cmp-side]', root).forEach((x) => x.classList.toggle('is-on', x === s)); fit(); }
  });
  const eye = new ResizeObserver(() => (root.isConnected ? fit() : eye.disconnect())); eye.observe(root);
  draw();
}

// ------------------------------------------------------- finding what changed --
const same = (x, y) => JSON.stringify(sorted(x)) === JSON.stringify(sorted(y));
/** The same settings in another order are no change; an empty list and nothing at all are the same. */
function sorted(v) {
  if (Array.isArray(v)) return v.length ? v.map(sorted) : null;
  if (!v || typeof v !== 'object') return v ?? null;
  const o = Object.fromEntries(Object.keys(v).sort().map((k) => [k, sorted(v[k])]).filter(([, x]) => x !== null)); return Object.keys(o).length ? o : null;
}
const differs = (x = {}, y = {}) => [...new Set([...Object.keys(x || {}), ...Object.keys(y || {})])].filter((k) => !same(x?.[k], y?.[k]));
const PLACE = ['dx', 'dy', 'mt', 'mb', 'ml', 'mr', 'self', 'span', 'z', 'overlap']; const SIZE = ['w', 'h', 'wp', 'minw', 'minh', 'maxw', 'pzoom', 'pad', 'pt', 'pb', 'pl', 'pr'];
const QUIET = ['lock', 'one', 'sec', 'sel'];   // how the studio works, nothing visitors see
const words = (list) => [...new Set(list)].join(', ');

/**
 * What a submitted page design changes, taken from its own settings: [{ sec, sel (null: the section itself), what, on: screens it shows on }].
 * Moves of a few pixels, backgrounds and settings for one screen only are found this way too.
 */
function designChanges(before, after, page) {
  const A = before?.sections?.length ? before : defaultDesign(page); const B = after?.sections?.length ? after : defaultDesign(page);
  const ALL = Object.keys(WIDTHS); const out = [];
  const bands = new Map([...screensOf(A), ...screensOf(B)].map((x) => [x.id, { d: 'desk', t: 'tablet', m: 'phone' }[x.band]]));
  const secs = (d) => new Map(d.sections.map((x) => [x.id, x])); const sa = secs(A); const sb = secs(B);
  const name = (id) => { const x = sb.get(id) || sa.get(id); return x ? x.label || (x.type === 'builtin' ? builtinLabel(x.key, page) : x.content?.title) || 'Section' : 'Section'; };
  for (const [id, y] of sb) {
    const x = sa.get(id); if (!x) continue;   // a new section is marked as new
    const what = []; const on = new Set(); const add = (w, screens = ALL) => { what.push(w); screens.forEach((k) => on.add(k)); };
    if (!same(x.content, y.content)) add('content');
    if (!!x.hidden !== !!y.hidden) add(y.hidden ? 'hidden' : 'shown again');
    for (const k of differs(x.style, y.style)) {
      const dev = /_(m|t)$/.exec(k)?.[1] || { hide_mobile: 'm', hide_tablet: 't' }[k];
      const w = /^(colors|surface|bg)/.test(k) ? 'background and colours' : /^hide/.test(k) ? 'shown on other screens' : /font/.test(k) ? 'lettering' : /^(pad|min_height|width)/.test(k) ? 'size and space' : 'look';
      if (k === 'x') for (const i of differs(x.style?.x, y.style?.x)) add('its own look on one screen', [bands.get(i) || 'desk']);
      else add(w, dev ? [dev === 'm' ? 'phone' : 'tablet'] : k === 'hide_computer' ? ['desk'] : ALL);
    }
    if (on.size) out.push({ sec: id, key: y.key, sel: null, what: `${name(id)}: ${words(what)}`, on: [...on] });
  }
  const edits = (d) => new Map((d.edits || []).map((e) => [`${e.sec}|${e.sel}`, e])); const ea = edits(A); const eb = edits(B);
  for (const id of new Set([...ea.keys(), ...eb.keys()])) {
    const x = ea.get(id) || {}; const y = eb.get(id) || {}; const what = []; const on = new Set();
    const look = (keys, screens) => { for (const k of keys) { if (QUIET.includes(k)) continue; what.push(PLACE.includes(k) ? 'moved' : SIZE.includes(k) ? 'size' : k === 'hide' ? 'hidden or shown' : 'look'); screens.forEach((n) => on.add(n)); } };
    if (!same(x.text, y.text)) { what.push('words'); ALL.forEach((n) => on.add(n)); }
    if (!same(x.src, y.src)) { what.push('another picture'); ALL.forEach((n) => on.add(n)); }
    if (!same(x.bg, y.bg)) { what.push('background'); ALL.forEach((n) => on.add(n)); }
    const s = differs(x.s, y.s); look(s.filter((k) => ['dx', 'dy', 'w', 'h'].includes(k)), ['desk', 'tablet']); look(s.filter((k) => !['dx', 'dy', 'w', 'h'].includes(k)), ALL);
    look(differs(x.t, y.t), ['tablet']); look(differs(x.m, y.m), ['phone']);
    for (const i of differs(x.x, y.x)) look(differs(x.x?.[i], y.x?.[i]), [bands.get(i) || 'desk']);
    const [sec, sel] = [(y.sec || x.sec), (y.sel || x.sel)];
    if (on.size && safeSelector(sel)) out.push({ sec, key: (sb.get(sec) || sa.get(sec))?.key, sel, what: `${name(sec)}: ${words(what)}`, on: [...on] });
  }
  return out;
}
const TEXTS = 'h1,h2,h3,h4,h5,h6,p,li,blockquote,figcaption,td,th,dt,dd,summary,label,a,span,strong,em,div,small,button';
const LOOK = ['color', 'fontSize', 'fontFamily', 'fontWeight', 'textAlign', 'opacity', 'letterSpacing', 'textTransform'];
const BLOCK_LOOK = ['minHeight', 'backgroundColor', 'backgroundImage', 'paddingTop', 'paddingBottom', 'borderTopWidth', 'borderRadius', 'display'];
const own = (el) => [...el.childNodes].filter((n) => n.nodeType === 3).map((n) => n.data).join(' ').replace(/\s+/g, ' ').trim();
const clean = (u) => String(u || '').replace(/^https?:\/\/[^/]+/, '').replace(/[?&]compare=[^&#]+/, '');
const seen = (el) => el.getClientRects().length > 0;

/** Every text, picture and block of a page, in order, with a key that says what it is. */
function parts(d) {
  const main = d.querySelector('#main'); const out = []; const scope = [main, ...d.querySelectorAll('body > footer, .site-footer')].filter(Boolean);
  for (const s of new Set(scope)) {
    for (const el of s.querySelectorAll(`${TEXTS},img,video,iframe`)) {
      if (!seen(el) || el.closest('ds-bg')) continue;
      if (el.matches('img,video,iframe')) { const src = clean(el.getAttribute('src') || el.querySelector('source')?.getAttribute('src')); if (src) out.push({ el, key: `media|${src}`, look: LOOK_MEDIA }); continue; }
      const t = own(el); if (t) out.push({ el, key: `text|${t}`, look: LOOK });
    }
  }
  if (main) [...main.children].forEach((el, i) => { if (seen(el)) out.push({ el, key: `block|${el.dataset.sec || el.dataset.ds || el.id || i}`, look: BLOCK_LOOK, block: true }); });
  return out;
}
const LOOK_MEDIA = ['objectFit', 'objectPosition', 'opacity', 'borderRadius', 'filter', 'transform'];

/** A frame inside a whole section, over its backgrounds: an outline would lie under the next section. */
function edge(el) {
  if (el.querySelector(':scope > cmp-edge')) return;
  if (el.ownerDocument.defaultView.getComputedStyle(el).position === 'static') el.style.position = 'relative';
  el.append(el.ownerDocument.createElement('cmp-edge'));
}

/** Outline what differs. Returns the stops for "Next change": [[element before, element after], …] in page order. */
function mark(a, b, styles, touched = [], screen = 'desk') {
  const A = parts(a); const B = parts(b); const byKey = new Map();
  for (const p of A) { if (!byKey.has(p.key)) byKey.set(p.key, []); byKey.get(p.key).push(p); }
  const pairs = []; const added = [];
  for (const p of B) { const m = byKey.get(p.key)?.shift(); if (m) pairs.push([m, p]); else added.push(p); }
  const removed = [...byKey.values()].flat();
  const set = (p, how) => { if (!p.block || how === 'edit') p.el.dataset.cmpMark = how; };
  const stop = (x, y, what) => stops.push(Object.assign([x, y], { what }));
  const stops = [];
  // An outer text and the texts inside it change together: one mark is enough.
  const outer = (list) => list.filter((p) => !p.block && !list.some((q) => q !== p && !q.block && q.el !== p.el && q.el.contains(p.el)));
  const add = outer(added); const del = outer(removed); add.forEach((p) => set(p, 'add')); del.forEach((p) => set(p, 'del'));
  // The changed text that stood in the same place belongs to the same stop.
  const place = (p, list) => list.indexOf(p); const used = new Set();
  for (const p of add) {
    const before = pairs.filter(([, y]) => !y.block && place(y, B) < place(p, B)).at(-1);
    const from = before ? place(before[0], A) : -1;
    const m = del.find((x) => !used.has(x) && place(x, A) > from && x.el.tagName === p.el.tagName && !pairs.some(([x2]) => !x2.block && place(x2, A) > from && place(x2, A) < place(x, A)));
    if (m) used.add(m);
    stop(m?.el || before?.[0].el || null, p.el, m ? 'Changed' : 'New');
  }
  for (const x of del) if (!used.has(x)) { const near = pairs.filter(([y]) => !y.block && place(y, A) < place(x, A)).at(-1); stop(x.el, near?.[1].el || null, 'Taken away'); }
  // A page design says itself what it changes: each element and section is marked where it stands.
  for (const t of touched) {
    if (!t.on.includes(screen)) continue;
    const find = (d) => {
      const s = d.querySelector(`#main [data-ds="${CSS.escape(t.sec)}"]`) || (t.key && d.querySelector(`#main > [data-sec="${CSS.escape(t.key)}"]`)); if (!s || !t.sel) return s;
      try { return s.querySelector(`:scope > ${t.sel}`); } catch { return null; }
    };
    const [x, y] = [a, b].map(find).map((el) => (el && seen(el) ? el : null)); if (!x && !y) continue;
    const known = stops.find(([p, q]) => (y && q === y) || (x && p === x)); if (known) { known.what = t.what; continue; }
    if (t.sel) for (const el of [x, y]) if (el) el.dataset.cmpMark ||= 'edit';
    if (!t.sel) for (const el of [x, y]) if (el) edge(el);
    stop(x, y, t.what);
  }
  if (styles) {
    const wa = a.defaultView; const wb = b.defaultView;
    const px = (v) => String(v).replace(/(-?[\d.]+)px/g, (_, n) => `${Math.round(n)}px`).replace(/https?:\/\/[^/)"]+/g, '');
    let looks = pairs.filter(([x, y]) => { const s = wa.getComputedStyle(x.el); const t = wb.getComputedStyle(y.el); return x.look.some((k) => px(s[k]) !== px(t[k])); });
    // A block's own look first; then only the texts whose look changed by themselves.
    if (looks.length > 40) looks = looks.filter(([x]) => x.block).concat(looks.filter(([x]) => !x.block).slice(0, 12));
    // Blocks that stand in another order.
    const ia = pairs.filter(([x]) => x.block); const orderB = [...ia].sort((p, q) => place(p[1], B) - place(q[1], B)); const orderA = [...ia].sort((p, q) => place(p[0], A) - place(q[0], A));
    orderA.forEach((p, i) => { if (orderB[i] !== p && !looks.includes(p)) looks.push(p); });
    for (const [x, y] of looks) { if (x.el.dataset.cmpMark || y.el.dataset.cmpMark || stops.some(([p, q]) => p === x.el || q === y.el)) continue; if (touched.length && !x.block && stops.some((p) => p[1]?.contains(y.el) && p[1] !== y.el)) continue; if (x.block) { edge(x.el); edge(y.el); } else { set(x, 'edit'); set(y, 'edit'); } stop(x.el, y.el, x.block ? 'This section looks different or stands in another place' : 'Looks different'); }
    for (const p of added) if (p.block && !p.el.querySelector('[data-cmp-mark]')) { p.el.dataset.cmpMark = 'add'; stop(null, p.el, 'A new section'); }
    for (const p of removed) if (p.block && !p.el.querySelector('[data-cmp-mark]')) { p.el.dataset.cmpMark = 'del'; stop(p.el, null, 'This section is taken away'); }
  }
  const top = ([x, y]) => { const el = y || x; return el.getBoundingClientRect().top + el.ownerDocument.defaultView.scrollY; };
  return stops.sort((p, q) => top(p) - top(q));
}
