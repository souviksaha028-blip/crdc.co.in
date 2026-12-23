// FILE #552 · Design Studio blocks: background layers, borders, shadows, flex/grid, and content added inside any block · see docs/FILE-MAP.md
/* ==========================================================================
   CRDC — Sections and blocks (Design Studio upgrade, Phase 4)

   Used by js/design.js for the website and for the studio's preview.

     background   a section or a block has one main picture (with gradient and overlay) and up to 8 layers
                  on top of it: colour, gradient, picture, texture, video or slideshow. They are drawn in
                  a <ds-bg> element that fills the block and never leaves it.
     box          margins, inner space, border, shadow, minimum and maximum size, flex or grid.
     screens      every one of these may differ by screen size (js/screens.js).
     items        content added inside a section or block: <ds-item class="it-xxxx">. An item is styled,
                  moved, locked and layered exactly like the page's own elements (design.edits).

   <ds-bg> and <ds-item> are their own tag names on purpose: an element is named by :nth-of-type(n), so
   adding a background or an item never changes the name of the page's own elements.

   Every value is checked here and again on the server (api/lib/Design.php): never HTML, scripts or CSS text.
   ========================================================================== */
import { DEVICE_MQ, wrapMq, perScreen, fluidDecl } from './screens.js';
import { $$, esc, url } from './components.js';
import { isColor, safeUrl } from './design.js';
import { elementHTML, placed } from './canvas.js';

const num = (v, lo, hi) => (typeof v === 'number' && Number.isFinite(v) ? Math.min(hi, Math.max(lo, v)) : null);
const col = (v) => (isColor(v) ? v.trim() : null);
const pick = (v, ok, def = null) => (ok.includes(v) ? v : def);
const POS = /^(center|top|bottom|left|right|top left|top right|bottom left|bottom right|\d{1,3}(?:\.\d{1,2})?% \d{1,3}(?:\.\d{1,2})?%)$/;
const pos = (v) => (typeof v === 'string' && POS.test(v) ? v : null);
const r2 = (v) => Math.round(v * 100) / 100;
const okHref = (h) => (typeof h === 'string' && (safeUrl(h) || /^(mailto:[^\s"'<>()\\]{3,200}|tel:\+?[0-9 ()-]{3,30}|#[a-z0-9_-]{1,60})$/i.test(h)) ? h : null);
const hrefOut = (h) => (/^(mailto:|tel:|#)/.test(h) ? h : url(h));

// ======================================================== backgrounds ==
export const LAYER_TYPES = { color: 'Colour', gradient: 'Gradient', image: 'Picture', texture: 'Texture', video: 'Video', slideshow: 'Slideshow' };
export const BLENDS = [['normal', 'Normal'], ['multiply', 'Multiply (darker)'], ['screen', 'Screen (lighter)'], ['overlay', 'Overlay'], ['soft-light', 'Soft light'], ['darken', 'Darken'], ['lighten', 'Lighten'], ['color', 'Colour only'], ['luminosity', 'Light only']];
export const TEXTURES = { grain: 'Paper grain', paper: 'Handmade paper', canvas: 'Canvas weave', linen: 'Linen', lines: 'Lines', diagonal: 'Diagonal lines', grid: 'Grid', dots: 'Dots' };
export const REPEATS = [['no-repeat', 'Once'], ['repeat', 'Repeat'], ['repeat-x', 'Repeat across'], ['repeat-y', 'Repeat down']];
export const MAX_LAYERS = 8;

const FILTER_KEYS = [['brightness', 20], ['contrast', 20], ['saturate', 0]];
function filterOf(b) {
  const f = num(b.blur, 0, 30) ? [`blur(${num(b.blur, 0, 30)}px)`] : [];
  for (const [k, lo] of FILTER_KEYS) if (num(b[k], lo, 200) !== null && b[k] !== 100) f.push(`${k}(${num(b[k], lo, 200)}%)`);
  return f.join(' ');
}
/** Fit of a background picture: fill, whole, real size, or its own scale in %. */
/** A background picture made larger or smaller by hand (zoom, in %), from the point its position names. */
const sized = (b) => { const z = num(b.zoom, 10, 600); return z && z !== 100 && b.size !== 'custom' ? ` transform-origin: ${pos(b.pos) || 'center'}; scale: ${r2(z / 100)};` : ''; };
export const bgSize = (b) => (b.size === 'custom' ? `${num(b.scale, 5, 400) ?? 100}% auto` : pick(b.size, ['cover', 'contain', 'auto'], 'cover'));

/** Fine paper noise as a mask, so the texture can take any colour. */
const noise = (freq, octaves, slope) => `url("data:image/svg+xml,${encodeURIComponent(`<svg xmlns="http://www.w3.org/2000/svg" width="240" height="240"><filter id="n"><feTurbulence type="fractalNoise" baseFrequency="${freq}" numOctaves="${octaves}" stitchTiles="stitch"/><feColorMatrix values="0 0 0 0 0 0 0 0 0 0 0 0 0 0 0 ${slope} 0 0 0 ${-slope / 2.4}"/></filter><rect width="240" height="240" filter="url(#n)"/></svg>`)}")`;
function textureDecl(l) {
  const c = col(l.color) || '#0d1530'; const k = (num(l.scale, 25, 400) ?? 100) / 100; const px = (n) => `${r2(n * k)}px`;
  switch (l.texture) {
    case 'paper': case 'grain': {
      const m = l.texture === 'grain' ? noise(0.85, 2, 2.2) : noise('0.035 0.06', 4, 3);
      return `background-color: ${c}; -webkit-mask-image: ${m}; mask-image: ${m}; -webkit-mask-size: ${px(240)}; mask-size: ${px(240)};`;
    }
    case 'canvas': return `background-image: repeating-linear-gradient(0deg, ${c} 0 ${px(1)}, transparent ${px(1)} ${px(4)}), repeating-linear-gradient(90deg, ${c} 0 ${px(1)}, transparent ${px(1)} ${px(4)});`;
    case 'linen': return `background-image: repeating-linear-gradient(45deg, ${c} 0 ${px(0.8)}, transparent ${px(0.8)} ${px(3.4)}), repeating-linear-gradient(-45deg, ${c} 0 ${px(0.8)}, transparent ${px(0.8)} ${px(5)});`;
    case 'diagonal': return `background-image: repeating-linear-gradient(45deg, ${c} 0 ${px(1.2)}, transparent ${px(1.2)} ${px(14)});`;
    case 'grid': return `background-image: linear-gradient(${c} 1px, transparent 1px), linear-gradient(90deg, ${c} 1px, transparent 1px); background-size: ${px(32)} ${px(32)}; background-repeat: repeat;`;
    case 'dots': return `background-image: radial-gradient(${c} ${px(1.3)}, transparent ${px(1.8)}); background-size: ${px(14)} ${px(14)}; background-repeat: repeat;`;
    case 'lines': return `background-image: repeating-linear-gradient(0deg, ${c} 0 ${px(1)}, transparent ${px(1)} ${px(12)});`;
    default: return '';
  }
}
/** A gradient from two or three colours. */
export function gradientCss(g) {
  const from = col(g?.from); const to = col(g?.to); if (!from || !to) return '';
  const mid = col(g.mid) ? `${col(g.mid)}, ` : '';
  return g.kind === 'radial' ? `radial-gradient(circle at ${pos(g.pos) || 'center'}, ${from}, ${mid}${to})` : `linear-gradient(${num(g.angle, 0, 360) ?? 180}deg, ${from}, ${mid}${to})`;
}
/** Is there enough in a layer to draw it? */
export const layerReady = (l) => !!l && !l.hide && ({ color: () => col(l.color), gradient: () => gradientCss(l), image: () => safeUrl(l.src), texture: () => l.texture in TEXTURES, video: () => safeUrl(l.src), slideshow: () => (l.slides || []).some((s) => safeUrl(s?.src)) }[l.type]?.());
const layersOf = (bg) => (Array.isArray(bg?.layers) ? bg.layers.slice(0, MAX_LAYERS) : []);

/**
 * The main picture and a slideshow over it (the homepage's opening, or a slideshow among the layers).
 *   pic_on   false = the picture is kept, but not shown
 *   through  true/false = seen through the slideshow or not; without a value the opening shows it, and a slideshow
 *            layer shows it only when that layer is see-through itself
 *   mix      how the slideshow is laid over the picture. Mixing (not fading) keeps the slideshow at full strength:
 *            where the picture is at 0% or missing, the slideshow looks exactly as it does alone.
 */
export const MIXES = [['overlay', 'Balanced'], ['screen', 'Lighter'], ['multiply', 'Darker'], ['soft-light', 'Gentle'], ['luminosity', 'Only the background picture’s colours']];
const slideLayers = (bg) => layersOf(bg).filter((l) => l.type === 'slideshow' && layerReady(l));
const seeThrough = (l) => !!l.blend || (num(l.opacity, 0, 100) ?? 100) < 100;
export const isThrough = (bg = {}, opening = false) => (typeof bg?.through === 'boolean' ? bg.through : opening || slideLayers(bg).some(seeThrough));
/** Is the main picture drawn? */
export const picShown = (bg = {}, opening = false) => !!(safeUrl(bg?.image) || safeUrl(bg?.image_mobile)) && bg.pic_on !== false && (isThrough(bg, opening) || !(opening || slideLayers(bg).length));
/**
 * A page heading's own picture follows its background settings from the first change made for it in the studio (own: true or false).
 * Designs saved before that could hold a position or fit that had no picture to act on: those are left out, so a published
 * page keeps its look. Layers count without the mark: they lie over the picture.
 */
const PIC_KEYS = ['pos', 'pos_mobile', 'zoom', 'size', 'scale', 'repeat', 'fixed', 'blur', 'brightness', 'contrast', 'saturate', 'opacity'];
export function ownBg(bg = {}) {
  if (typeof bg.own === 'boolean' || bg.image || bg.image_mobile) return bg;
  return Object.fromEntries(Object.entries(bg).filter(([k]) => !PIC_KEYS.includes(k)));
}
export const followsOwn = (bg = {}) => typeof bg.own === 'boolean' || !!(bg.image || bg.image_mobile) || layersOf(bg).length > 0;
const mixOf = (bg) => pick(bg.mix, MIXES.map(([k]) => k), 'overlay');

/** The parts a design could always have: picture, overlay colour, gradient. */
export const hasMainBg = (bg = {}) => !!(safeUrl(bg?.image) || safeUrl(bg?.image_mobile) || col(bg?.overlay) || (bg?.gradient && col(bg.gradient.from) && col(bg.gradient.to)));
export const hasBg = (bg = {}) => hasMainBg(bg) || layersOf(bg).length > 0;

/** CSS of a background; sel is the block that holds the <ds-bg>. opening: the picture lies under the opening's slideshow. */
export function bgRules(sel, bg = {}, { opening = false } = {}) {
  const r = []; const shown = picShown(bg, opening);
  const pic = opening ? `${sel} > .opening-media > .ds-under > .ds-bg-img` : `${sel} > .ds-bg > .ds-bg-img`;
  const img = safeUrl(bg.image); const imgM = safeUrl(bg.image_mobile);
  const filt = filterOf(bg); const blur = num(bg.blur, 0, 30) || 0;
  if (shown) {
    if (opening) r.push(`${sel} > .opening-media > ds-slides { mix-blend-mode: ${mixOf(bg)}; }`);
    r.push(`${pic} { background-image: url("${url(img || imgM)}"); background-position: ${pos(bg.pos) || 'center'}; background-size: ${bgSize(bg)}; background-repeat: ${pick(bg.repeat, REPEATS.map(([k]) => k), 'no-repeat')};${filt ? ` filter: ${filt};` : ''}${num(bg.opacity, 0, 100) !== null ? ` opacity: ${num(bg.opacity, 0, 100) / 100};` : ''}${blur ? ` inset: -${blur * 2}px;` : ''}${bg.fixed ? ' background-attachment: fixed;' : ''}${sized(bg)} }`);
    if (imgM || pos(bg.pos_mobile)) r.push(`@media (max-width: 700px) { ${pic} { ${imgM ? `background-image: url("${url(imgM)}");` : ''}${pos(bg.pos_mobile) ? ` background-position: ${pos(bg.pos_mobile)};${num(bg.zoom, 10, 600) ? ` transform-origin: ${pos(bg.pos_mobile)};` : ''}` : ''} background-attachment: scroll; } }`);
  }
  const ov = col(bg.overlay); const g = gradientCss(bg.gradient);
  if (ov || g) r.push(`${sel} > .ds-bg > .ds-bg-ov { background-image: ${[g, ov ? `linear-gradient(${ov}, ${ov})` : ''].filter(Boolean).join(', ')}; }`);
  layersOf(bg).forEach((l, i) => {
    if (!layerReady(l)) return;
    const s = `${sel} > .ds-bg > .ds-lay-${i}`;
    const d = [];
    if (num(l.opacity, 0, 100) !== null) d.push(`opacity: ${num(l.opacity, 0, 100) / 100};`);
    if (l.blend && l.blend !== 'normal' && BLENDS.some(([k]) => k === l.blend)) d.push(`mix-blend-mode: ${l.blend};`);
    else if (l.type === 'slideshow' && !opening && shown && bg.through === true && !seeThrough(l)) d.push(`mix-blend-mode: ${mixOf(bg)};`);
    if (l.type === 'color') d.push(`background-color: ${col(l.color)};`);
    if (l.type === 'gradient') d.push(`background-image: ${gradientCss(l)};`);
    if (l.type === 'texture') d.push(textureDecl(l));
    if (['image', 'video', 'slideshow'].includes(l.type)) {
      const f = filterOf(l); if (f) d.push(`filter: ${f};`);
      if (num(l.blur, 0, 30)) d.push(`inset: -${num(l.blur, 0, 30) * 2}px;`);
    }
    if (l.type === 'image') d.push(`background-image: url("${url(safeUrl(l.src))}"); background-position: ${pos(l.pos) || 'center'}; background-size: ${bgSize(l)}; background-repeat: ${pick(l.repeat, REPEATS.map(([k]) => k), 'no-repeat')};${l.fixed ? ' background-attachment: fixed;' : ''}${sized(l)}`);
    r.push(`${s} { ${d.join(' ')} }`);
    for (const dev of ['d', 't', 'm']) if (l[`off_${dev}`] === true) r.push(`${DEVICE_MQ[dev]} { ${s} { display: none; } }`);   // a layer may be left out on a device
    if (l.type === 'image' && l.fixed) r.push(`@media (max-width: 700px) { ${s} { background-attachment: scroll; } }`);
    if (['video', 'slideshow'].includes(l.type) && pos(l.pos)) r.push(`${s} video, ${s} img { object-position: ${pos(l.pos)}; }`);
  });
  return r;
}

const YT = /^https:\/\/(?:www\.)?(?:youtube\.com\/watch\?v=|youtu\.be\/|youtube\.com\/shorts\/)([\w-]{6,20})/;
const VM = /^https:\/\/(?:www\.)?vimeo\.com\/(\d{3,15})/;
let keptVideos = new Map();   // in the studio's preview: the same video element is used again, so changing a setting does not restart it
function videoLayer(l, box, preview) {
  const src = safeUrl(l.src); const yt = YT.exec(src); const vm = VM.exec(src);
  if (yt || vm) {
    const e = yt ? `https://www.youtube-nocookie.com/embed/${yt[1]}?autoplay=1&mute=1&loop=1&controls=0&playlist=${yt[1]}` : `https://player.vimeo.com/video/${vm[1]}?background=1&autoplay=1&muted=1&loop=1`;
    box.classList.add('is-embed');
    box.innerHTML = `<iframe src="${esc(e)}" title="Background video" tabindex="-1" loading="lazy" allow="autoplay"></iframe>`;
    return;
  }
  const still = matchMedia('(prefers-reduced-motion: reduce)').matches;   // these visitors see the still picture
  let v = preview ? keptVideos.get(src) : null;
  if (!v || v.isConnected) {
    v = document.createElement('video');
    v.muted = true; v.loop = true; v.playsInline = true; v.autoplay = !still; v.preload = still ? 'metadata' : 'auto';
    v.setAttribute('muted', ''); v.setAttribute('playsinline', ''); v.tabIndex = -1; v.src = url(src);
    if (preview) keptVideos.set(src, v);
  }
  if (safeUrl(l.poster)) v.poster = url(l.poster); else v.removeAttribute('poster');
  box.appendChild(v);
  if (!still) requestAnimationFrame(() => v.play?.().catch(() => { /* the browser waits for a tap */ }));
}
/** The element that draws a background. */
export function bgElement(bg = {}, { preview = false } = {}) {
  const el = document.createElement('ds-bg'); el.className = 'ds-bg'; el.setAttribute('aria-hidden', 'true');
  el.innerHTML = '<div class="ds-bg-img"></div><div class="ds-bg-ov"></div>';
  layersOf(bg).forEach((l, i) => {
    if (!layerReady(l)) return;
    const d = document.createElement('div'); d.className = `ds-lay ds-lay-${i}`;
    if (l.type === 'video') videoLayer(l, d, preview);
    if (l.type === 'slideshow') d.innerHTML = elementHTML({ type: 'slideshow', id: `bg${i}`, slides: l.slides.map((s) => ({ ...s, pos: pos(s?.pos) || pos(l.pos) || undefined })), interval: l.interval, transition: l.transition, change: l.change, autoplay: true, arrows: false, dots: false });
    el.appendChild(d);
  });
  return el;
}
/** The main picture of the homepage's opening, under its slideshow. Only this layer is added or taken away: the slideshow goes on. */
export function putUnder(sec, bg = {}) {
  const box = sec.querySelector(':scope > .opening-media'); if (!box || !picShown(bg, true)) return;
  const el = document.createElement('ds-under'); el.className = 'ds-under'; el.setAttribute('aria-hidden', 'true');
  el.innerHTML = '<div class="ds-bg-img"></div>';
  box.prepend(el);
}
// ============================================================ surface ==
/*
   What a section stands on, under every background layer and picture (style.surface):
     ''        as the page was designed          blank    nothing: the page's own colour shows through
     color     any colour (style.colors.bg)      texture  a built-in texture    own   an uploaded texture
     marble, ivory, parchment, dark, lapis       the site's own surfaces
   style.surf: { src, fit: 'cover' or tiles, size (px, one tile), texture, color, scale, opacity, text: 'light' | 'dark' }
*/
const SITE_SURFACES = { marble: '--marble', ivory: '--ivory', parchment: '--parchment', dark: '--midnight', lapis: '--lapis' };
const surfDrawn = (st = {}) => (st.surface === 'own' && !!safeUrl(st.surf?.src)) || (st.surface === 'texture' && (st.surf?.texture || 'grain') in TEXTURES);
/** Is this colour a dark one (so words on it should be light)? */
export function isDarkColour(c) {
  const h = /^#([0-9a-f]{6})/i.exec(c || '')?.[1]; if (!h) return false;
  const [r, g, b] = [0, 2, 4].map((i) => parseInt(h.slice(i, i + 2), 16));
  return (0.299 * r + 0.587 * g + 0.114 * b) < 130;
}
/** Light words, dark words, or '' = as the surface asks for. */
export function surfaceWords(st = {}) {
  if (!['blank', 'color', 'texture', 'own'].includes(st.surface)) return '';
  if (['light', 'dark'].includes(st.surf?.text)) return st.surf.text;
  return ['color', 'texture'].includes(st.surface) && col(st.colors?.bg) && !st.colors?.text ? (isDarkColour(st.colors.bg) ? 'light' : 'dark') : '';
}
export function surfaceRules(sel, st = {}, { hero = false } = {}) {
  const r = []; const f = st.surf || {};
  if (st.surface === 'blank') r.push(`${sel} { background: none; }`);
  if (hero && SITE_SURFACES[st.surface]) r.push(`${sel} { background-color: var(${SITE_SURFACES[st.surface]}); }`);   // a heading with a picture has a dark ground of its own
  if (surfaceWords(st) === 'dark' && (hero ? f.text === 'dark' : true)) r.push(`${sel} { color: var(--ink); --fg: var(--ink); --muted: var(--ink-soft); --line: rgba(27, 29, 38, .16); --accent: var(--ultramarine); }`);
  // "Page content" can hold several sections with a ground of their own: they stand on the chosen surface too
  if (st.surface && !hero) r.push(`${sel} > section, ${sel} > .section { background: none; color: inherit; --bg: inherit; --fg: inherit; --muted: inherit; --line: inherit; --accent: inherit; }`);
  if (surfDrawn(st)) {
    const op = num(f.opacity, 0, 100); const s = `${sel} > .ds-surf`;
    r.push(st.surface === 'own'
      ? `${s} { background-image: url("${url(safeUrl(f.src))}"); ${f.fit === 'cover' ? 'background-size: cover; background-position: center; background-repeat: no-repeat;' : `background-size: ${num(f.size, 20, 2000) ?? 400}px auto; background-repeat: repeat;`}${op !== null ? ` opacity: ${op / 100};` : ''} }`
      : `${s} { ${textureDecl({ texture: f.texture || 'grain', color: f.color, scale: f.scale })} opacity: ${(op ?? 25) / 100}; }`);
  }
  return r;
}
export function putSurface(sec, st = {}) {
  if (!surfDrawn(st)) return;
  const el = document.createElement('ds-surf'); el.className = 'ds-surf'; el.setAttribute('aria-hidden', 'true');
  sec.prepend(el); sec.classList.add('ds-has-bg');
}
/** Put a background into a block, between its children, so rules for its first and last child still hold. */
function putBg(el, bg, opts) {
  const kids = [...el.children].filter((c) => c.tagName !== 'DS-ITEM');
  const node = bgElement(bg, opts); node.dataset.blk = '';
  if (kids.length > 1) kids[0].after(node); else el.append(node);
  el.classList.add('ds-blk');
  if (getComputedStyle(el).position === 'static') el.classList.add('ds-rel');
}

// ================================================================ box ==
export const FLEX_DIRS = [['row', 'Side by side'], ['column', 'One below the other'], ['row-reverse', 'Side by side, reversed'], ['column-reverse', 'One below the other, reversed']];
const JC = { start: 'flex-start', center: 'center', end: 'flex-end', 'space-between': 'space-between', 'space-around': 'space-around', 'space-evenly': 'space-evenly' };
const AI = { stretch: 'stretch', start: 'flex-start', center: 'center', end: 'flex-end', baseline: 'baseline' };

/** Border, shadow and spacing that hold on every screen size. own: the settings a device has of its own (kept exactly). */
export function boxDecl(s = {}, own = {}) {
  const o = [];
  const bw = num(s.bw, 0, 60); const bs = pick(s.bs, ['solid', 'dashed', 'dotted', 'double']);
  if (col(s.border) || bw !== null || bs) o.push(`border: ${bw ?? 1}px ${bs || 'solid'} ${col(s.border) || 'currentColor'}`);
  for (const [k, p] of [['mt', 'margin-top'], ['mb', 'margin-bottom']]) if (num(s[k], -500, 500) !== null) o.push(`${p}: ${num(s[k], -500, 500)}px`);
  for (const [k, p] of [['pt', 'padding-top'], ['pb', 'padding-bottom']]) if (num(s[k], 0, 500) !== null) o.push(`${p}: ${num(s[k], 0, 500)}px`);
  // side spaces shrink on narrow screens, so a phone keeps room for the words
  for (const [k, p] of [['pl', 'padding-left'], ['pr', 'padding-right']]) if (num(s[k], 0, 500) !== null) o.push(`${p}: ${k in own ? `${num(s[k], 0, 500)}px` : `min(${num(s[k], 0, 500)}px, 12vw)`}`);
  if (num(s.maxw, 10, 4000) !== null) o.push(`max-width: ${num(s.maxw, 10, 4000)}px`);
  if (num(s.maxh, 10, 4000) !== null) o.push(`max-height: ${num(s.maxh, 10, 4000)}px`, 'overflow: hidden');
  const h = s.shadow;
  if (h && typeof h === 'object' && Object.keys(h).length) {
    o.push(`box-shadow: ${h.inset ? 'inset ' : ''}${num(h.x, -200, 200) ?? 0}px ${num(h.y, -200, 200) ?? 8}px ${num(h.blur, 0, 300) ?? 24}px ${num(h.spread, -100, 100) ?? 0}px ${col(h.color) || 'rgba(13, 21, 48, .35)'}`);
  }
  return o;
}
/** Sizes and side margins for computers and tablets only: a phone keeps its own flow. */
export function wideDecl(s = {}) {
  const o = [];
  if (['left', 'center', 'right'].includes(s.self)) o.push(`margin-left: ${s.self === 'left' ? '0' : 'auto'}`, `margin-right: ${s.self === 'right' ? '0' : 'auto'}`, `justify-self: ${{ left: 'start', center: 'center', right: 'end' }[s.self]}`);
  for (const [k, p] of [['ml', 'margin-left'], ['mr', 'margin-right']]) if (num(s[k], -500, 500) !== null) o.push(`${p}: ${num(s[k], -500, 500)}px`);
  for (const [k, p] of [['kb', 'margin-bottom'], ['kr', 'margin-right']]) if (num(s[k], -4000, 4000) !== null) o.push(`${p}: ${num(s[k], -4000, 4000)}px`);   // resized: what stands around it keeps its place
  if (num(s.wp, 5, 100) !== null) o.push(`width: ${num(s.wp, 5, 100)}%`);
  if (num(s.minw, 0, 4000) !== null) o.push(`min-width: ${num(s.minw, 0, 4000)}px`);
  if (num(s.minh, 0, 4000) !== null) o.push(`min-height: ${num(s.minh, 0, 4000)}px`);
  if (num(s.span, 1, 12) !== null) o.push(`grid-column: span ${Math.round(num(s.span, 1, 12))}`);
  return o;
}
/** How a block arranges what is inside it. sel: the block (or the content part of a section); phone: a phone's own settings. */
export function arrangeRules(sel, s = {}, phone = null, unit = {}) {
  const lay = pick(s.lay, ['flex', 'grid']); if (!lay) return [];
  const d = [`display: ${lay}`];
  const gap = num(s.gap, 0, 300);
  d.push(...(s.fluid ? fluidDecl([`gap: ${gap ?? 24}px`], unit) : [`gap: ${gap ?? 24}px`]));
  if (JC[s.jc]) d.push(`justify-content: ${JC[s.jc]}`);
  if (AI[s.ai]) d.push(`align-items: ${AI[s.ai]}`);
  const r = [];
  if (lay === 'flex') {
    const dir = pick(s.dir, FLEX_DIRS.map(([k]) => k), 'row');
    r.push(`${sel} { ${[...d, `flex-direction: ${dir}`, `flex-wrap: ${(phone ? phone.nowrap : s.nowrap) ? 'nowrap' : 'wrap'}`].join('; ')}; }`);
    if (dir.startsWith('row')) r.push(`${sel} > * { min-width: 0; }`, ...(phone ? [] : [`@media (max-width: 700px) { ${sel} { flex-wrap: wrap; } }`]));
  } else {
    if (phone) s = { ...s, cols: phone.cols ?? (phone.lay ? 2 : 1), rows: phone.rows };   // one column, unless the phone has its own
    d.push(`grid-template-columns: repeat(${Math.round(num(s.cols, 1, 12) ?? 2)}, minmax(0, 1fr))`);
    if (num(s.rows, 1, 12) !== null) d.push(`grid-template-rows: repeat(${Math.round(num(s.rows, 1, 12))}, auto)`);
    r.push(`${sel} { ${d.join('; ')}; }`, ...(phone ? [] : [`@media (max-width: 700px) { ${sel} { grid-template-columns: minmax(0, 1fr); grid-template-rows: none; } }`]));
    if (phone && phone.rows === undefined) r.push(`${sel} { grid-template-rows: none; }`);
  }
  r.push(`${sel} > ds-item { margin-top: 0; margin-bottom: 0; }`);
  return r;
}

/** A section's box as an element with settings per screen: { s, t, m, x }. */
export const boxPerScreen = (st = {}) => ({ s: st.box || {}, t: st.box_t, m: st.box_m, x: Object.fromEntries(Object.entries(st.x || {}).map(([id, o]) => [id, o?.box])) });
/** A whole section's box (style.box), and what other screens have of their own. */
export function sectionBox(sel, st = {}, screens = []) {
  const b = st.box || {};
  const f = (list, unit) => (b.fluid ? fluidDecl(list, unit) : list);
  const look = (x, o = {}) => {
    const d = boxDecl(x, o);
    if (num(x.radius, 0, 500) !== null) d.push(`border-radius: ${num(x.radius, 0, 500)}px`, 'overflow: hidden');
    if (num(x.opacity, 0, 100) !== null) d.push(`opacity: ${num(x.opacity, 0, 100) / 100}`);
    return d;
  };
  const wide = (x) => { const d = wideDecl(x); if (b.overlap === true && (num(x.dx, -3000, 3000) !== null || num(x.dy, -3000, 3000) !== null)) d.push(`translate: ${num(x.dx, -3000, 3000) ?? 0}px ${num(x.dy, -3000, 3000) ?? 0}px`); return d; };
  const r = []; const d = f(look(b)); const w = f(wide(b));
  if (b.overlap === true && layerZ(b.z) < 0) r.push('#main { isolation: isolate; }');
  if (b.overlap === true) d.push('position: relative', `z-index: ${layerZ(b.z)}`);
  if (d.length) r.push(`${sel} { ${d.join('; ')}; }`);
  if (w.length) r.push(`@media (min-width: 701px) { ${sel} { ${w.join('; ')}; } }`);
  r.push(...arrangeRules(`${sel} > .wrap`, b));
  for (const v of perScreen(boxPerScreen(st), screens)) {
    const dd = f([...look(v.style, v.own), ...wide(v.style)], v.unit);
    r.push(...wrapMq(v.range, [...(dd.length ? [`${sel} { ${dd.join('; ')}; }`] : []), ...arrangeRules(`${sel} > .wrap`, v.style, v.phone ? v.own : null, v.unit)]));
  }
  return r;
}

// ============================================================== items ==
export const ITEM_TYPES = { heading: 'Heading', text: 'Text', image: 'Picture', gallery: 'Picture gallery', slideshow: 'Slideshow', video: 'Video', button: 'Button', link: 'Link', icon: 'Icon', shape: 'Shape', embed: 'Embed (video, map, Instagram)', box: 'Empty block' };
export const SHAPES = { rect: 'Rectangle', circle: 'Circle', pill: 'Pill', arch: 'Arch', triangle: 'Triangle', diamond: 'Diamond', hexagon: 'Hexagon', star: 'Star', line: 'Line' };
const CLIP = { triangle: 'polygon(50% 0, 100% 100%, 0 100%)', diamond: 'polygon(50% 0, 100% 50%, 50% 100%, 0 50%)', hexagon: 'polygon(25% 0, 75% 0, 100% 50%, 75% 100%, 25% 100%, 0 50%)', star: 'polygon(50% 0, 61% 35%, 98% 35%, 68% 57%, 79% 91%, 50% 70%, 21% 91%, 32% 57%, 2% 35%, 39% 35%)' };
const ROUND = { circle: '50%', pill: '999px', arch: '999px 999px 0 0' };
/** Line drawings (24 × 24), drawn in the item's own colour. The names are the server's list too. */
export const ICONS = {
  brush: ['Brush', 'M14 4l6 6-9 8-5-5zM6 13c-3 0-3 4-5 6 4 2 9 1 10-1'], palette: ['Palette', 'M12 3a9 9 0 100 18c2 0 2-2 1-3s0-3 2-3h3a3 3 0 003-3c0-5-4-9-9-9zM8 8h.01M13 7h.01M6.5 12h.01M17 10h.01'],
  frame: ['Frame', 'M3 4h18v16H3zM7 8h10v8H7z'], camera: ['Camera', 'M3 8h4l2-3h6l2 3h4v11H3zM12 17a4 4 0 100-8 4 4 0 000 8z'], pencil: ['Pencil', 'M4 20l1-5L16 4l4 4L9 19zM13 7l4 4'],
  book: ['Book', 'M12 6c-2-2-6-2-9-1v14c3-1 7-1 9 1 2-2 6-2 9-1V5c-3-1-7-1-9 1zM12 6v14'], leaf: ['Leaf', 'M5 19C4 9 10 4 20 4c0 10-5 16-13 14M4 21c2-6 6-9 10-11'], flower: ['Flower', 'M12 9a3 3 0 100 6 3 3 0 000-6zM12 9c-3-4-1-7 0-7s3 3 0 7zM12 15c3 4 1 7 0 7s-3-3 0-7zM9 12c-4 3-7 1-7 0s3-3 7 0zM15 12c4-3 7-1 7 0s-3 3-7 0z'],
  star: ['Star', 'M12 3l2.7 6 6.3.6-4.8 4.3 1.4 6.4L12 17l-5.6 3.3 1.4-6.4L3 9.6 9.3 9z'], heart: ['Heart', 'M12 20C5 15 3 12 3 8.500a4.500 4.500 0 019-1 4.500 4.500 0 019 1c0 3.500-2 6.500-9 11.500z'], sun: ['Sun', 'M12 8a4 4 0 100 8 4 4 0 000-8zM12 2v3M12 19v3M2 12h3M19 12h3M5 5l2 2M17 17l2 2M19 5l-2 2M7 17l-2 2'],
  moon: ['Moon', 'M20 14A8 8 0 1110 4a7 7 0 0010 10z'], eye: ['Eye', 'M2 12c5-8 15-8 20 0-5 8-15 8-20 0zM12 15a3 3 0 100-6 3 3 0 000 6z'], pin: ['Map pin', 'M12 21c-5-6-7-9-7-12a7 7 0 0114 0c0 3-2 6-7 12zM12 11.500a2.500 2.500 0 100-5 2.500 2.500 0 000 5z'],
  phone: ['Phone', 'M5 3h4l2 5-3 2c1 3 3 5 6 6l2-3 5 2v4c-9 2-18-7-16-16z'], mail: ['Envelope', 'M3 6h18v13H3zM3 7l9 7 9-7'], calendar: ['Calendar', 'M4 6h16v15H4zM4 10h16M8 3v5M16 3v5'], clock: ['Clock', 'M12 3a9 9 0 100 18 9 9 0 000-18zM12 7v5l4 2'],
  check: ['Tick', 'M4 13l5 5L20 6'], arrow: ['Arrow', 'M3 12h18M14 5l7 7-7 7'], quote: ['Quotation mark', 'M9 7c-4 1-5 4-5 6v4h5v-5H6c0-2 1-3 3-3zM19 7c-4 1-5 4-5 6v4h5v-5h-3c0-2 1-3 3-3z'], play: ['Play', 'M7 4l13 8-13 8z'],
  lotus: ['Lotus ornament', 'M12 19c-4-3-4-9 0-14 4 5 4 11 0 14zM12 19C6 19 3 15 3 10c4 0 7 3 9 9zM12 19c6 0 9-4 9-9-4 0-7 3-9 9zM5 21h14'], alpona: ['Alpona ornament', 'M12 2v20M2 12h20M5 5l14 14M19 5L5 19M12 8a4 4 0 100 8 4 4 0 000-8z'], flourish: ['Flourish', 'M2 12c4-6 8-6 8 0s-5 4-4 1M22 12c-4-6-8-6-8 0s5 4 4 1M12 10v4'],
};

/** Addresses that may be embedded, as the address of the frame: YouTube, Vimeo, Google Maps, Instagram. Anything else: null. */
export function embedSrc(u) {
  const s = safeUrl(typeof u === 'string' ? u.trim() : ''); if (!s) return null;
  let m;
  if ((m = YT.exec(s)) || (m = /^https:\/\/www\.youtube(?:-nocookie)?\.com\/embed\/([\w-]{6,20})/.exec(s))) return `https://www.youtube-nocookie.com/embed/${m[1]}`;
  if ((m = VM.exec(s)) || (m = /^https:\/\/player\.vimeo\.com\/video\/(\d{3,15})/.exec(s))) return `https://player.vimeo.com/video/${m[1]}`;
  if ((m = /^https:\/\/www\.google\.(?:com|co\.in)\/maps\/embed\?(pb=[\w!.%:+-]+)$/.exec(s))) return `https://www.google.com/maps/embed?${m[1]}`;
  if ((m = /^https:\/\/(?:www|maps)\.google\.(?:com|co\.in)\/maps\/.*@(-?\d{1,3}\.\d+),(-?\d{1,3}\.\d+)/.exec(s))) return `https://www.google.com/maps?q=${m[1]},${m[2]}&z=15&output=embed`;
  if ((m = /^https:\/\/www\.instagram\.com\/(p|reel)\/([\w-]{5,20})/.exec(s))) return `https://www.instagram.com/${m[1]}/${m[2]}/embed`;
  return null;
}

const link = (it, inner, cls = '') => (okHref(it.href) ? `<a ${cls ? `class="${cls}"` : ''} href="${esc(hrefOut(it.href))}" ${it.new_tab ? 'target="_blank" rel="noopener"' : ''}>${inner}</a>` : inner);
const empty = (t) => `<div class="ds-empty">${esc(t)}</div>`;
function itemHTML(it) {
  switch (it.type) {
    case 'heading': { const h = pick(it.level, ['h2', 'h3', 'h4'], 'h2'); return `<${h} class="ds-t">${esc(it.text || '')}</${h}>`; }
    case 'text': return `<div class="ds-t">${esc(it.text || '')}</div>`;
    case 'image': return safeUrl(it.src) ? `${link(it, `<img src="${esc(url(it.src))}" alt="${esc(it.alt || '')}" loading="lazy">`)}${it.caption ? `<div class="ds-cap small muted">${esc(it.caption)}</div>` : ''}` : empty('Choose a picture');
    case 'gallery': { const p = (it.slides || []).filter((s) => safeUrl(s?.src)); return p.length ? `<div class="ds-gal">${p.map((s) => `<img src="${esc(url(s.src))}" alt="${esc(s.alt || '')}" data-k="${it.slides.indexOf(s)}" style="${placed(s, { clip: true }).join('; ')}" loading="lazy">`).join('')}</div>` : empty('Add pictures'); }
    case 'slideshow': return (it.slides || []).some((s) => safeUrl(s?.src)) ? elementHTML({ ...it, id: it.id }) : empty('Add pictures to the slideshow');
    case 'video': return safeUrl(it.src) ? elementHTML({ ...it, id: it.id }) : empty('Choose a video');
    case 'button': { const cls = `btn ${it.style === 'ghost' ? 'ghost' : it.style === 'gold' ? 'gold' : ''}`.trim(); return okHref(it.href) ? link(it, esc(it.label || ''), cls) : `<span class="${cls}">${esc(it.label || '')}</span>`; }
    case 'link': return okHref(it.href) ? link(it, esc(it.label || ''), 'ds-link ds-t') : `<span class="ds-link ds-t">${esc(it.label || '')}</span>`;
    case 'icon': { const i = ICONS[it.icon] || ICONS.brush; return link(it, `<svg viewBox="0 0 24 24" role="img" aria-label="${esc(it.alt || i[0])}"><path d="${i[1]}"/></svg>`); }
    case 'shape': return link(it, '<span class="ds-shape"></span>');
    case 'embed': { const s = embedSrc(it.src); return s ? `<iframe src="${esc(s)}" title="${esc(it.alt || 'Embedded content')}" loading="lazy" sandbox="allow-scripts allow-same-origin allow-popups allow-presentation" allow="fullscreen; picture-in-picture" allowfullscreen referrerpolicy="strict-origin-when-cross-origin"></iframe>` : empty('Paste an address to embed'); }
    default: return '';
  }
}
/** A picture, video or embed without its file yet is shown only in the studio, so it leaves no gap on the page. */
const itemReady = (it) => (['image', 'video'].includes(it.type) ? !!safeUrl(it.src) : ['gallery', 'slideshow'].includes(it.type) ? (it.slides || []).some((x) => safeUrl(x?.src)) : it.type !== 'embed' || !!embedSrc(it.src));
const RATIO = { '16-9': '16 / 9', '4-3': '4 / 3', '1-1': '1 / 1', '4-5': '4 / 5', '3-4': '3 / 4', '9-16': '9 / 16', '21-9': '21 / 9' };
export const RATIOS = [['', 'As it is'], ['16-9', 'Wide 16:9'], ['21-9', 'Very wide 21:9'], ['4-3', 'Landscape 4:3'], ['1-1', 'Square'], ['4-5', 'Portrait 4:5'], ['3-4', 'Portrait 3:4'], ['9-16', 'Tall 9:16']];

const ITEM_ID = /^[a-z][a-z0-9]{3,15}$/;
export const itemsOf = (d) => (Array.isArray(d?.items) ? d.items : []).filter((it) => it && ITEM_ID.test(it.id || '') && it.type in ITEM_TYPES);
/** The last item named in an edit's path, or null: "div > ds-item.it-abcd" → abcd. */
export const itemOfSel = (sel) => /(?:^|> )ds-item\.it-([a-z][a-z0-9]{3,15})$/.exec(sel || '')?.[1] || null;

/** What an item looks like before anything is changed on it (its own edits win over these). */
export function itemRules(d) {
  const r = [];
  for (const it of itemsOf(d)) {
    const s = `#main ds-item.it-${it.id}`;
    const ratio = RATIO[it.ratio];
    if (it.type === 'shape') {
      const sh = it.shape in SHAPES ? it.shape : 'rect';
      r.push(`${s} { ${sh === 'line' ? 'width: 100%; height: 2px' : 'width: 160px; height: 160px; max-width: 100%'}; }`,
        `${s} .ds-shape { background: ${col(it.fill) || 'var(--accent, #b0935a)'};${CLIP[sh] ? ` clip-path: ${CLIP[sh]};` : ''}${ROUND[sh] ? ` border-radius: ${ROUND[sh]};` : ''} }`);
    }
    if (it.type === 'icon') r.push(`${s} { width: 56px; height: 56px; }`, `${s} svg { stroke-width: ${num(it.stroke, 0.5, 4) ?? 1.4}; }`);
    if (it.type === 'image') r.push(`${s} img { object-fit: ${pick(it.fit, ['cover', 'contain'], 'cover')};${ratio ? ` aspect-ratio: ${ratio};` : ''} ${placed({ pos: it.pos, zoom: it.zoom }, { clip: true }).join('; ')} }`);
    if (it.type === 'gallery') r.push(`${s} .ds-gal { grid-template-columns: repeat(${Math.round(num(it.cols, 1, 6) ?? 3)}, minmax(0, 1fr)); gap: ${num(it.gap, 0, 80) ?? 12}px; }`, `${s} .ds-gal img { aspect-ratio: ${ratio || '1 / 1'}; object-fit: ${pick(it.fit, ['cover', 'contain'], 'cover')}; }`,
      ...['t', 'm'].flatMap((dev) => { const n = num(it[`cols_${dev}`], 1, 6) ?? (dev === 'm' && num(it.cols, 1, 6) !== 1 ? 2 : null); return n === null ? [] : [`${DEVICE_MQ[dev]} { ${s} .ds-gal { grid-template-columns: repeat(${Math.round(n)}, minmax(0, 1fr)); } }`]; }));
    if (['slideshow', 'video', 'embed'].includes(it.type)) r.push(`${s} { width: 100%; aspect-ratio: ${ratio || '16 / 9'}; }`, `${s} img, ${s} video { object-fit: ${pick(it.fit, ['cover', 'contain'], 'cover')}; }`);
    if (it.free && typeof it.free === 'object') r.push(`@media (min-width: 701px) { ${s} { position: absolute !important; left: ${num(it.free.x, -50, 150) ?? 10}%; top: ${num(it.free.y, -50, 150) ?? 10}%; margin: 0; max-width: none; z-index: 1; } }`);
  }
  return r;
}

// =============================================================== page ==
/** Where an item goes: the block it was added to, or the content part of its section. */
function hostOf(main, it, safeSelector) {
  const sec = main.querySelector(`[data-ds="${CSS.escape(it.sec || '')}"]`); if (!sec) return null;
  if (it.in) { if (!safeSelector(it.in)) return null; try { return sec.querySelector(`:scope > ${it.in}`); } catch { return null; } }
  return [...sec.children].filter((c) => c.matches('.wrap')).at(-1) || sec;
}

/**
 * "Enable overlap": the element's layer among what stands around it. 0 is the back: under all of them, also those without
 * a layer (which count as 0 for the browser, so the back has to be below that). Without a number it is 2.
 */
export const layerZ = (z) => { const v = Math.round(num(z, 0, 999) ?? 2); return v || -1; };
const MEDIA = 'img, video, iframe, ds-item';
/** Does this wrapper hold nothing but the element (a picture's frame, link and figure, with a caption at most)? */
const wrapsOnly = (box, el) => (el.matches(MEDIA) ? [...box.querySelectorAll(MEDIA)].every((x) => x === el || el.contains(x)) && !box.querySelector('h1, h2, h3, h4, p, ul, table, form') : box.children.length === 1);
/** Is it drawn as one flat piece, so that nothing inside it can get between the things around it? */
function flat(box) {
  const waits = box.classList.contains('reveal') && !box.classList.contains('is-in'); const was = box.style.transition;
  if (waits) { box.style.transition = 'none'; box.classList.add('is-in'); }   // as it stands once it has come into view
  const c = getComputedStyle(box);
  const yes = [c.transform, c.translate, c.scale, c.rotate, c.filter, c.perspective].some((v) => v && v !== 'none') || +c.opacity < 1 || c.isolation === 'isolate' || c.mixBlendMode !== 'normal' || /transform|opacity|filter/.test(c.willChange) || /paint|layout|strict|content/.test(c.contain) || (c.zIndex !== 'auto' && c.position !== 'static');
  if (waits) { box.classList.remove('is-in'); void box.offsetWidth; box.style.transition = was; }
  return yes;
}
let lifted = [];   // [wrapper, its own style before]
/** An element with its own layer leaves the frame that would cut it off, and a frame drawn as one piece gets the layer too. */
function liftOut(el, e) {
  const sec = el.closest('[data-ds]'); if (!sec) return;
  if (layerZ(e.s.z) < 0) sec.classList.add('ds-blk');   // the back is the back of this section, over its own background
  for (let box = el.parentElement; box && box !== sec && wrapsOnly(box, el); box = box.parentElement) {
    if (lifted.some(([x]) => x === box)) continue;
    const c = getComputedStyle(box); const cuts = /hidden|clip/.test(`${c.overflowX} ${c.overflowY}`); const one = flat(box);
    if (/auto|scroll/.test(`${c.overflowX} ${c.overflowY}`)) return;   // a row that scrolls keeps its pictures
    if (!cuts && !one) continue;
    lifted.push([box, box.getAttribute('style')]);
    if (cuts) { box.style.setProperty('overflow', 'visible', 'important'); box.style.setProperty('background', 'none', 'important'); }
    if (one) { if (c.position === 'static') box.style.position = 'relative'; box.style.setProperty('z-index', String(layerZ(e.s.z)), 'important'); }
  }
}
function putBack() {
  for (const [box, was] of lifted) if (was === null) box.removeAttribute('style'); else box.setAttribute('style', was);
  lifted = [];
}

/**
 * Draws the items and the blocks' backgrounds, and keeps them when the page redraws itself (records load
 * after the page). Call run() after every change to the page; it only adds what is missing.
 */
export function blockDrawer(main, d, { preview = false, safeSelector }) {
  const items = itemsOf(d).filter((it) => preview || itemReady(it)); const nodes = new Map();
  const blocks = (Array.isArray(d.edits) ? d.edits : []).filter((e) => hasBg(e.bg) && safeSelector(e.sel));
  const over = (Array.isArray(d.edits) ? d.edits : []).filter((e) => e.s?.overlap === true && safeSelector(e.sel));
  return {
    any: items.length > 0 || blocks.length > 0,
    over: over.length > 0,
    lift() {
      for (const e of over) { let list = []; try { list = $$(`[data-ds="${CSS.escape(e.sec || '')}"] > ${e.sel}`, main); } catch { /* odd path */ } list.forEach((el) => liftOut(el, e)); }
    },
    run() {
      let added = false;
      for (const it of items) {
        const host = hostOf(main, it, safeSelector); let el = nodes.get(it.id);
        if (!host) { el?.remove(); continue; }
        if (el?.parentElement === host) continue;
        if (!el) {
          el = document.createElement('ds-item'); el.className = `ds-item it-${it.id} ds-it-${it.type}`; el.dataset.dsItem = it.id;
          el.innerHTML = itemHTML(it); nodes.set(it.id, el);
        }
        if (it.at === 'start') {
          const before = [...host.children].filter((c) => c.tagName === 'DS-ITEM' && c.dataset.at === 'start').at(-1);
          el.dataset.at = 'start';
          if (before) before.after(el); else host.prepend(el);
        } else host.append(el);
        if (it.free && getComputedStyle(host).position === 'static') host.classList.add('ds-rel');
        added = true;
      }
      for (const e of blocks) {
        let list = []; try { list = $$(`[data-ds="${CSS.escape(e.sec || '')}"] > ${e.sel}`, main); } catch { /* odd path */ }
        for (const el of list) if (!el.querySelector(':scope > ds-bg') && !el.matches('img, video, iframe, svg')) { putBg(el, e.bg, { preview }); added = true; }
      }
      return added;
    },
  };
}
export function resetBlocks(main) {
  putBack();
  $$('ds-item, ds-under, ds-surf', main).forEach((el) => el.remove());
  $$('.ds-blk, .ds-rel', main).forEach((el) => el.classList.remove('ds-blk', 'ds-rel'));
}

const OLD_SLIDE = /^div\.opening-media(?::nth-of-type\(\d+\))? > figure/;
/**
 * Designs saved before Phase 4 drew a section's background as a <div> at its start, so on such a section
 * "div:nth-of-type(2)" meant the page's first div. The background is no longer counted: those names go down by one.
 */
export function upgradeNames(d) {
  // The opening's slides are now inside <ds-slides>: a picture of it that was chosen before keeps its look.
  if (d?.edits?.some?.((e) => OLD_SLIDE.test(e?.sel))) d = { ...d, edits: d.edits.map((e) => (OLD_SLIDE.test(e?.sel) ? { ...e, sel: e.sel.replace(OLD_SLIDE, 'div.opening-media > ds-slides > figure') } : e)) };
  if (!d || d.v === 2) return d;
  const withBg = new Set((d.sections || []).filter((s) => hasMainBg(s.style?.bg)).map((s) => s.id));
  const edits = (Array.isArray(d.edits) ? d.edits : []).map((e) => (withBg.has(e?.sec) && typeof e.sel === 'string'
    ? { ...e, sel: e.sel.replace(/^(div(?:\.[a-z0-9_-]+)*):nth-of-type\((\d+)\)/i, (m, a, n) => (+n > 1 ? `${a}:nth-of-type(${n - 1})` : m)) } : e));
  return { ...d, v: 2, edits };
}
