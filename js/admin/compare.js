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
import { pageDef } from '../design.js';
import { COLLECTIONS } from './content.js';
import { diffView } from './review.js';

const SETTING_PAGES = { 'page:home': 'index.html', 'page:about': 'about.html', 'page:founder': 'founder.html', 'page:story': 'founding-story.html', 'page:fellowship': 'fellowship.html', 'page:privacy': 'privacy.html',
  site: 'contact.html', theme: 'index.html', footer: 'index.html', typography: 'index.html' };
const NEW_ID = '00000000-0000-4000-8000-000000000001';
const WIDTHS = { desk: 1280, phone: 390 };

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

/**
 * The view for one change. c: { kind, target, before, after, names, beforeLabel, afterLabel } (before or after null: it does not exist).
 * Returns { html, count, wire(root) }.
 */
export function compareView(c) {
  const diff = diffView(c.before, c.after ?? {}, { beforeLabel: 'Before', afterLabel: 'After', names: c.names, gone: c.after === null });
  const setting = c.kind === 'site_settings';   // a page exists with its standard look and words before anything is saved for it
  const files = { before: c.before || setting ? pageOf(c.kind, c.target, c.before) : null, after: c.after || setting ? pageOf(c.kind, c.target, c.after) : null };
  const visual = files.before || files.after;
  const design = c.kind === 'site_settings' && /^design:/.test(c.target || '');
  const pane = (side, title, none) => `<figure class="cmp-pane is-${side}" data-side="${side}"><figcaption><strong>${side === 'before' ? 'Before' : 'After'}</strong> <span>${esc(title)}</span></figcaption>
    <div class="cmp-box" data-box>${files[side] ? '<p class="cmp-note">Loading the page…</p>' : `<p class="cmp-note">${esc(none)}</p>`}</div></figure>`;
  const html = `<section class="cmp" data-cmp data-on="after">
    ${visual ? `<div class="cmp-bar">
      <div class="cmp-set cmp-sides" role="group" aria-label="Which page"><button type="button" data-cmp-side="before">Before</button><button type="button" data-cmp-side="after" class="is-on">After</button></div>
      <div class="cmp-set" role="group" aria-label="Screen"><button type="button" data-cmp-w="desk" class="is-on">Computer</button><button type="button" data-cmp-w="phone">Phone</button></div>
      <div class="cmp-set"><button type="button" data-cmp-go="-1" aria-label="Previous change" disabled>‹</button><span data-cmp-n role="status">Looking for changes…</span><button type="button" data-cmp-go="1" aria-label="Next change" disabled>›</button></div>
      <p class="cmp-key"><i class="is-del"></i>Taken away <i class="is-add"></i>New <i class="is-edit"></i>Looks different</p></div>
    <div class="cmp-panes">${pane('before', c.beforeLabel || 'on the website now', 'Nothing yet. This is something new.')}${pane('after', c.afterLabel || 'as submitted', 'Nothing. It is taken off the website.')}</div>` : ''}
    ${design ? `<details class="cmp-fields"><summary>Every changed setting (${diff.count})</summary>${diff.html}</details>` : `<h3 class="h5 mt-2">${visual ? 'Field by field' : 'Before and after'} (${diff.count})</h3>${diff.html}`}
  </section>`;
  return { html, count: diff.count, wire: (root) => { if (visual) wire($('[data-cmp]', root), c, files, design); } };
}

function wire(root, c, files, design) {
  const S = { w: matchMedia('(max-width: 700px)').matches ? 'phone' : 'desk', at: -1, stops: [], run: 0, frames: {} };
  const styles = design || ['theme', 'typography'].includes(c.target);
  const box = (side) => $(`[data-side="${side}"] [data-box]`, root);
  const say = (t) => { $('[data-cmp-n]', root).textContent = t; };
  const fit = () => { for (const [side, f] of Object.entries(S.frames)) { const b = box(side); const k = Math.min(1, b.clientWidth / WIDTHS[S.w]); if (!b.clientWidth) continue; f.style.width = `${WIDTHS[S.w]}px`; f.style.height = `${Math.ceil(b.clientHeight / k)}px`; f.style.transform = `scale(${k})`; f.style.left = `${Math.max(0, (b.clientWidth - WIDTHS[S.w] * k) / 2)}px`; } };

  /** Open one side's page; resolves with its document once the page has finished drawing. */
  const open = (side) => new Promise((done) => {
    const key = `${side}-${Math.random().toString(36).slice(2)}`;
    (window.crdcCompare ||= {})[key] = { kind: c.kind, target: c.kind === 'site_settings' ? c.target : c.target || NEW_ID, row: shown(c.kind, c.target, c[side]) };
    const f = document.createElement('iframe'); f.title = side === 'before' ? 'The page before the change' : 'The page after the change';
    const [path, hash] = files[side].split('#'); f.src = `${url(path)}${path.includes('?') ? '&' : '?'}compare=${key}${hash ? `#${hash}` : ''}`;
    box(side).replaceChildren(f); S.frames[side] = f; fit();
    let last = ''; let calm = 0; const t0 = Date.now();
    const tick = setInterval(() => {
      if (!f.isConnected) { clearInterval(tick); return done(null); }
      let d = null; try { d = f.contentDocument; } catch { /* not ready */ }
      const m = d?.querySelector('#main'); const now = m && d.readyState === 'complete' ? `${m.innerText.length}|${m.querySelectorAll('img,video,section').length}|${m.scrollHeight}` : '';
      calm = now && now === last ? calm + 1 : 0; last = now;
      if (calm >= 4 || Date.now() - t0 > 15000) { clearInterval(tick); delete window.crdcCompare[key]; done(m ? d : null); }
    }, 250);
  });

  async function draw() {
    const run = ++S.run; S.at = -1; S.stops = []; S.frames = {}; say('Looking for changes…'); $$('[data-cmp-go]', root).forEach((b) => (b.disabled = true));
    $$('[data-cmp-w]', root).forEach((b) => b.classList.toggle('is-on', b.dataset.cmpW === S.w));
    const [a, b] = await Promise.all(['before', 'after'].map((s) => (files[s] ? open(s) : null)));
    if (run !== S.run || !root.isConnected) return;
    for (const d of [a, b]) if (d) quiet(d);
    if (a && b) S.stops = mark(a, b, styles);
    follow(a, b);
    if (S.stops.length) { $$('[data-cmp-go]', root).forEach((x) => (x.disabled = false)); go(1, false); } else say(a && b ? 'No difference to see on this page' : a || b ? (a ? 'It will be taken away' : 'All of this is new') : 'The page could not be shown');
  }
  /** Links and forms do nothing in here; pictures and texts that slide in are shown at once. */
  function quiet(d) {
    d.addEventListener('click', (e) => { if (e.target.closest('a, button, form, [data-lightbox]')) { e.preventDefault(); e.stopPropagation(); } }, true);
    d.addEventListener('submit', (e) => e.preventDefault(), true);
    const s = d.createElement('style');
    s.textContent = '.reveal,.reveal-line,[data-reveal]{opacity:1!important;transform:none!important;transition:none!important}[data-cmp-mark]{outline:4px solid #c08a1e!important;outline-offset:4px}[data-cmp-mark=add]{outline-color:#1f8a5f!important;background-color:rgba(31,138,95,.14)}[data-cmp-mark=del]{outline-color:#c0392b!important;background-color:rgba(192,57,43,.12)}[data-cmp-on]{outline-width:7px!important}';
    d.head.append(s); d.querySelectorAll('.reveal,.reveal-line,[data-reveal]').forEach((x) => x.classList.add('is-in'));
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
  }
  root.addEventListener('click', (e) => {
    const g = e.target.closest('[data-cmp-go]'); if (g) return go(+g.dataset.cmpGo);
    const w = e.target.closest('[data-cmp-w]'); if (w && w.dataset.cmpW !== S.w) { S.w = w.dataset.cmpW; return draw(); }
    const s = e.target.closest('[data-cmp-side]');
    if (s) { root.dataset.on = s.dataset.cmpSide; $$('[data-cmp-side]', root).forEach((x) => x.classList.toggle('is-on', x === s)); fit(); }
  });
  const eye = new ResizeObserver(() => (root.isConnected ? fit() : eye.disconnect())); eye.observe(root);
  draw();
}

// ------------------------------------------------------- finding what changed --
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

/** Outline what differs. Returns the stops for "Next change": [[element before, element after], …] in page order. */
function mark(a, b, styles) {
  const A = parts(a); const B = parts(b); const byKey = new Map();
  for (const p of A) { if (!byKey.has(p.key)) byKey.set(p.key, []); byKey.get(p.key).push(p); }
  const pairs = []; const added = [];
  for (const p of B) { const m = byKey.get(p.key)?.shift(); if (m) pairs.push([m, p]); else added.push(p); }
  const removed = [...byKey.values()].flat();
  const set = (p, how) => { if (!p.block || how === 'edit') p.el.dataset.cmpMark = how; };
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
    stops.push([m?.el || before?.[0].el || null, p.el]);
  }
  for (const x of del) if (!used.has(x)) { const near = pairs.filter(([y]) => !y.block && place(y, A) < place(x, A)).at(-1); stops.push([x.el, near?.[1].el || null]); }
  if (styles) {
    const wa = a.defaultView; const wb = b.defaultView;
    const px = (v) => String(v).replace(/(-?[\d.]+)px/g, (_, n) => `${Math.round(n)}px`).replace(/https?:\/\/[^/)"]+/g, '');
    let looks = pairs.filter(([x, y]) => { const s = wa.getComputedStyle(x.el); const t = wb.getComputedStyle(y.el); return x.look.some((k) => px(s[k]) !== px(t[k])); });
    // A block's own look first; then only the texts whose look changed by themselves.
    if (looks.length > 40) looks = looks.filter(([x]) => x.block).concat(looks.filter(([x]) => !x.block).slice(0, 12));
    // Blocks that stand in another order.
    const ia = pairs.filter(([x]) => x.block); const orderB = [...ia].sort((p, q) => place(p[1], B) - place(q[1], B)); const orderA = [...ia].sort((p, q) => place(p[0], A) - place(q[0], A));
    orderA.forEach((p, i) => { if (orderB[i] !== p && !looks.includes(p)) looks.push(p); });
    for (const [x, y] of looks) { if (x.el.dataset.cmpMark || y.el.dataset.cmpMark) continue; set(x, 'edit'); set(y, 'edit'); stops.push([x.el, y.el]); }
    for (const p of added) if (p.block && !p.el.querySelector('[data-cmp-mark]')) { p.el.dataset.cmpMark = 'add'; stops.push([null, p.el]); }
    for (const p of removed) if (p.block && !p.el.querySelector('[data-cmp-mark]')) { p.el.dataset.cmpMark = 'del'; stops.push([p.el, null]); }
  }
  const top = ([x, y]) => { const el = y || x; return el.getBoundingClientRect().top + el.ownerDocument.defaultView.scrollY; };
  return stops.sort((p, q) => top(p) - top(q));
}
