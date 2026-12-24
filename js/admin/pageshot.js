// FILE #762 · Pictures of a page before and after a submission, made in the browser · see docs/FILE-MAP.md
/* ==========================================================================
   CRDC Admin — Before and after pictures

   After somebody submits work, their browser opens the page twice, unseen, as
   it was and as it would be (the frames of js/admin/compare.js), and makes a
   picture of each, whole and at the width of a computer and of a phone. The
   pictures are kept with the submitted version for good, so that a reviewer
   still sees exactly that when the website has long changed. If the person
   closed the page too early, the browser of the first reviewer makes them.

   How: the page is copied with everything it shows (styles, letters, pictures)
   into one SVG picture, and that is drawn on a canvas. No outside service.
   ========================================================================== */
import { uploadFiles } from '../database.js';
import { drawPage, filesOf, quiet, WIDTHS } from './compare.js';
import { trace } from '../worktrace.js';

const OUT = { desk: 1000, tablet: 700, phone: 390 };   // width of the finished picture
const MOST = 15000;                                    // browsers draw no canvas longer than about 16000
const HIDE = 'position:fixed;left:-20000px;top:0;border:0;visibility:visible;pointer-events:none';

const dataUrl = (blob) => new Promise((ok, no) => { const r = new FileReader(); r.onload = () => ok(r.result); r.onerror = no; r.readAsDataURL(blob); });
const seen = new Map();   // address => data URL, shared by the pictures of one submission
const fetched = (u) => { if (!seen.has(u)) seen.set(u, fetch(u).then((r) => (r.ok ? r.blob() : null)).then((b) => (b ? dataUrl(b) : null)).catch(() => null)); return seen.get(u); };

/** A picture or a film still as it stands on the page, no larger than it is shown. Null when the browser may not read it. */
function still(el, w, h) {
  const k = Math.min(1, (Math.max(w, 1) * 1.2) / (el.naturalWidth || el.videoWidth || w)); const cw = Math.max(1, Math.round((el.naturalWidth || el.videoWidth || w) * k)); const ch = Math.max(1, Math.round((el.naturalHeight || el.videoHeight || h) * k));
  try {
    const c = document.createElement('canvas'); c.width = cw; c.height = ch; const x = c.getContext('2d'); x.drawImage(el, 0, 0, cw, ch);
    const clear = /\.(png|webp|svg|gif)(\?|$)|^data:image\/(png|svg|webp)/i.test(el.currentSrc || el.src || ''); return c.toDataURL(clear ? 'image/png' : 'image/jpeg', 0.82);
  } catch { return null; }
}

const URLS = /url\(\s*(?:"([^"]*)"|'([^']*)'|([^)"']*))\s*\)/g;
const inline = (css, base, map) => css.replace(URLS, (all, a, b, c) => { const u = a ?? b ?? c ?? ''; if (/^(data:|#)/.test(u)) return all; let full = ''; try { full = new URL(u, base).href; } catch { /* not an address */ } return `url("${map.get(full) || 'data:,'}")`; });
/** Heights measured in screens: in the picture the "screen" is as long as the whole page. */
const screens = (css, h) => css.replace(/(-?\d*\.?\d+)([sld]?vh)\b/g, (_, n) => `${(n * h) / 100}px`);

/** Every rule of the page's stylesheets as [text, address it is relative to]. */
function rules(d) {
  const out = [];
  const walk = (sheet) => {
    let list; try { list = sheet.cssRules; } catch { return; }   // a stylesheet of another website
    for (const r of list) { if (r.styleSheet) walk(r.styleSheet); else out.push([r, sheet.href || d.baseURI]); }
  };
  [...d.styleSheets, ...(d.adoptedStyleSheets || [])].forEach(walk);
  return out;
}

/** Draw a finished page (the document of a frame) into a JPEG file. */
export async function pagePicture(d, screen) {
  const w = d.defaultView; const html = d.documentElement; const W = WIDTHS[screen]; const H = Math.min(Math.ceil(html.scrollHeight), 40000); const vh = w.innerHeight;
  const here = [html, ...html.querySelectorAll('body, body *')]; const copy = html.cloneNode(true); const there = [copy, ...copy.querySelectorAll('body, body *')];
  const need = new Set(); const note = (v) => { for (const m of String(v || '').matchAll(URLS)) { const u = m[1] ?? m[2] ?? m[3]; if (u && !/^(data:|#)/.test(u)) try { need.add(new URL(u, d.baseURI).href); } catch { /* not an address */ } } };
  const swaps = [];
  here.forEach((el, i) => {
    const to = there[i]; if (!to || !el.style) return;
    const s = w.getComputedStyle(el); if (s.display === 'none') { if (el !== html) swaps.push(() => to.remove()); return; }
    note(s.backgroundImage); note(s.maskImage); note(s.borderImageSource); note(s.listStyleImage); note(s.content);
    for (const p of ['::before', '::after']) { const q = w.getComputedStyle(el, p); if (q.content !== 'none') { note(q.backgroundImage); note(q.content); note(q.maskImage); } }
    // A picture stands still at the beginning of every movement: what has moved in already is written down as it is now.
    if (s.animationName !== 'none' || el.getAnimations?.().length) { for (const k of ['opacity', 'transform', 'filter', 'clip-path', 'visibility']) to.style.setProperty(k, s.getPropertyValue(k), 'important'); to.style.setProperty('animation', 'none', 'important'); to.style.setProperty('transition', 'none', 'important'); }
    if (el.matches('img,video,canvas,iframe')) {
      const r = el.getBoundingClientRect(); let src = el.matches('iframe') ? null : el.matches('canvas') ? (() => { try { return el.toDataURL(); } catch { return null; } })() : still(el, r.width, r.height);
      swaps.push(async () => {
        if (!src && el.matches('img') && el.currentSrc) src = await fetched(el.currentSrc);
        if (!src && el.matches('video') && el.poster) src = await fetched(el.poster);
        const x = el.matches('img') ? to : d.createElement('img'); if (x !== to) { for (const a of ['class', 'style', 'id']) if (to.hasAttribute(a)) x.setAttribute(a, to.getAttribute(a)); x.style.cssText += `;width:${s.width};height:${s.height};object-fit:${s.objectFit};display:${s.display}`; to.replaceWith(x); }
        for (const a of ['srcset', 'sizes', 'loading', 'decoding']) x.removeAttribute(a); x.setAttribute('src', src || 'data:,'); if (!src) { x.removeAttribute('alt'); x.style.backgroundColor = '#d8d4ca'; }
      });
    }
    if (el.matches('input,textarea,select')) swaps.push(() => { if (el.matches('textarea')) to.textContent = el.value; else if (el.matches('input')) to.setAttribute('value', el.value); });
    if (el.scrollLeft > 0) swaps.push(() => [...to.children].forEach((c) => { c.style.translate = `${-el.scrollLeft}px 0`; }));   // a row of pictures that was moved along
  });
  const all = rules(d); const used = new Set([...d.fonts].filter((f) => f.status === 'loaded').map((f) => `${f.family.replace(/["']/g, '')}|${f.weight}|${f.style}|${f.unicodeRange}`)); const fonts = [];
  let css = ''; const map = new Map();
  for (const [r, base] of all) {
    if (r.constructor.name === 'CSSFontFaceRule') { const t = r.style; if (used.has(`${t.getPropertyValue('font-family').replace(/["']/g, '')}|${t.getPropertyValue('font-weight') || 'normal'}|${t.getPropertyValue('font-style') || 'normal'}|${t.getPropertyValue('unicode-range') || 'U+0-10FFFF'}`)) fonts.push([r.cssText, base]); } else css += `${inline(r.cssText, base, { get: (u) => (need.has(u) ? `\u0001${u}\u0002` : null) })}\n`;
  }
  for (const [t, base] of fonts) for (const m of t.matchAll(URLS)) { const u = new URL(m[1] ?? m[2] ?? m[3], base).href; map.set(u, await fetched(u)); }
  await Promise.all([...need].map(async (u) => map.set(u, await fetched(u))));
  await Promise.all(swaps.map((f) => f()));
  css = css.replace(/\u0001([^\u0002]*)\u0002/g, (_, u) => map.get(u) || 'data:,');
  copy.querySelectorAll('[style*="url("]').forEach((x) => x.setAttribute('style', inline(x.getAttribute('style'), d.baseURI, map))); copy.querySelectorAll('[style*="vh"]').forEach((x) => x.setAttribute('style', screens(x.getAttribute('style'), vh)));
  copy.querySelectorAll('script,noscript,link,meta,title,base,source,template,head style').forEach((x) => x.remove()); copy.querySelectorAll('*').forEach((x) => [...x.attributes].forEach((a) => { if (/^on/i.test(a.name) || !/^[a-z_][\w.:-]*$/i.test(a.name)) x.removeAttribute(a.name); }));
  const sheet = d.createElement('style'); sheet.textContent = `${fonts.map(([t, base]) => inline(t, base, map)).join('\n')}\n${screens(css, vh)}\nhtml,body{overflow:visible!important}*,*::before,*::after{transition:none!important}`;
  copy.prepend(sheet); copy.setAttribute('xmlns', 'http://www.w3.org/1999/xhtml'); copy.style.cssText += `;display:block;width:${W}px;min-height:${H}px`;
  const k = Math.min(OUT[screen] / W, MOST / H); const cw = Math.round(W * k); const ch = Math.round(H * k);
  const attrs = [...html.attributes].filter((a) => a.name === 'class' || a.name.startsWith('data-')).map((a) => `${a.name}="${a.value.replace(/&/g, '&amp;').replace(/"/g, '&quot;').replace(/</g, '&lt;')}"`).join(' ');
  // eslint-disable-next-line no-control-regex
  const body = new XMLSerializer().serializeToString(copy).replace(/[\u0000-\u0008\u000b\u000c\u000e-\u001f\ufffe\uffff]/g, '');
  const svg = `<svg xmlns="http://www.w3.org/2000/svg" width="${W}" height="${H}" viewBox="0 0 ${W} ${H}" ${attrs} style="font-size:${w.getComputedStyle(html).fontSize}"><foreignObject x="0" y="0" width="${W}" height="${H}">${body}</foreignObject></svg>`;
  const img = new Image(); img.src = `data:image/svg+xml;charset=utf-8,${encodeURIComponent(svg)}`; await img.decode();
  const c = document.createElement('canvas'); c.width = cw; c.height = ch; const x = c.getContext('2d', { alpha: false });
  const paint = () => { x.fillStyle = '#fff'; x.fillRect(0, 0, cw, ch); x.drawImage(img, 0, 0, cw, ch); }; paint();
  if (/^((?!chrome|android).)*safari/i.test(navigator.userAgent)) { await new Promise((r) => setTimeout(r, 400)); paint(); }   // Safari shows the pictures inside only the second time
  if (blank(x, cw, ch)) throw new Error('The picture stayed empty');
  const blob = await new Promise((r) => c.toBlob(r, 'image/jpeg', 0.8)); if (!blob) throw new Error('No picture');
  return { blob, width: cw, height: ch };
}
/** One colour only: the browser did not draw the page. */
function blank(x, w, h) {
  const p = x.getImageData(0, 0, w, Math.min(h, 900)).data; for (let i = 0; i < p.length; i += 404) if (Math.abs(p[i - (i % 4)] - p[0]) + Math.abs(p[i - (i % 4) + 1] - p[1]) + Math.abs(p[i - (i % 4) + 2] - p[2]) > 24) return false; return true;
}

/**
 * Make and keep the pictures of a submitted version. r: the answer of trace review_open. say(text) tells how far it is.
 * Returns the kept pictures; what could not be made is left out.
 */
export async function makePictures(r, say = () => {}) {
  const s = r.submission; if (s.kind === 'job' || s.kind === 'import') return r.shots;
  const c = { kind: s.kind, target: s.target_id, before: s.op === 'create' ? null : r.before, after: s.op === 'delete' ? null : r.after }; const files = filesOf(c);
  const todo = Object.keys(WIDTHS).flatMap((screen) => ['before', 'after'].filter((side) => files[side] && !r.shots.some((x) => x.side === side && x.screen === screen)).map((side) => [screen, side])); if (!todo.length) return r.shots;
  let shots = r.shots; let n = 0; const total = todo.length;
  const one = async ([screen, side]) => {
    const f0 = document.createElement('div'); f0.setAttribute('aria-hidden', 'true'); f0.style.cssText = HIDE; document.body.append(f0);
    try {
      const d = await drawPage(c, side, files[side], (f) => { f.style.cssText = `width:${WIDTHS[screen]}px;height:${{ desk: 860, tablet: 1112, phone: 844 }[screen]}px;border:0`; f.tabIndex = -1; f0.append(f); });
      if (!d) return null;
      quiet(d); await new Promise((ok) => setTimeout(ok, 250)); const p = await pagePicture(d, screen);
      return { side, screen, width: p.width, height: p.height, file: new File([p.blob], `${side}-${screen}.jpg`, { type: 'image/jpeg' }) };
    } catch (e) { console.warn(`No picture of the page (${side}, ${screen}):`, e?.message || e); return null; } finally { f0.remove(); n += 1; say(`Picture ${n} of ${total}`); }
  };
  const { supabase } = await import('../database.js'); const { data: { user } } = await (await supabase()).auth.getUser();
  // Two at a time: before and after of one screen.
  for (let i = 0; i < todo.length; i += 2) {
    const made = (await Promise.all(todo.slice(i, i + 2).map(one))).filter(Boolean); if (!made.length) continue;
    const up = await uploadFiles(made.map((m) => m.file), { bucket: 'jobs', folder: user.id, quiet: true });
    shots = (await trace('review_shots', { id: r.page.key, shots: made.map((m, k) => ({ side: m.side, screen: m.screen, width: m.width, height: m.height, path: up[k].path })) })).shots;
  }
  seen.clear(); return shots;
}
