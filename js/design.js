// FILE #535 · Homepage Design Studio: draws a homepage design (order, visibility, styles, new sections) · see docs/FILE-MAP.md
/* ==========================================================================
   CRDC — Homepage design renderer

   The published design (site_settings 'design:home', made in Admin → Design
   Studio) is applied on top of the hand-written homepage:
     - the homepage's own sections (data-sec="…") are reordered, hidden and
       restyled, never rewritten: their wording still comes from Settings → Homepage;
     - new text, picture, video, live-content and spacer sections are added;
     - colours, fonts, spacing and backgrounds become CSS scoped to each section.
   Without a published design the homepage stays exactly as it was.

   Everything here is drawn from plain values (escaped text, checked colours
   and addresses): the server cleans every design too (api/lib/Design.php).
   The admin preview calls applyDesign() again on every change, so it can
   always undo what it did before.
   ========================================================================== */
import { $, $$, esc, url, thumb, icon, reveal, fmtDate } from './components.js';
import { placed, canvasHTML, canvasCss, canvasFonts, startSlides, stopSlides } from './canvas.js';
import { fontStack, ensureFonts } from './typography.js';
import { SITE_PAGES, isCustomId } from './sitepages.js';
import { layerZ, hasBg, bgRules, bgElement, putUnder, picShown, ownBg, followsOwn, putSurface, surfaceRules, surfaceWords, boxDecl, wideDecl, arrangeRules, sectionBox, itemsOf, itemOfSel, itemRules, blockDrawer, resetBlocks, upgradeNames } from './blocks.js';
import { screensOf, perScreen, hiddenRanges, wrapMq, mqOf, unitRule, fluidDecl } from './screens.js';

/** The homepage's own sections, in their order in index.html (folio numbers follow the order shown). */
export const BUILTIN = [
  ['opening', 'Opening (hero & slideshow)'], ['publications', 'Publications'], ['journal', 'Daily Journal'], ['collabworks', 'Collaborators’ Artwork'], ['students', 'Student Collaborations (slideshow)'],
  ['working', 'What we are working on'], ['papers', 'Newly launched research papers'], ['stats', 'CRDC in numbers'],
  ['intro', 'The institution'], ['vision', 'Founding vision'], ['about', 'About & philosophy'],
  ['works', 'Featured artworks'], ['lab', 'Research laboratory'], ['consultancy', 'Consultancy'],
  ['gallery', 'Gallery'], ['collab', 'Collaborations'], ['commission', 'Commissions'], ['contact', 'Contact'],
];
/** Other pages with their own design (Edit Page Design): their own sections. Records are never rewritten. */
export const PAGES = {
  home: { key: 'design:home', file: 'index.html', name: 'Homepage', builtin: BUILTIN },
  artworks: { key: 'design:artworks', file: 'artworks.html', name: 'Artwork page',
    builtin: [['hero', 'Page heading'], ['listing', 'Artworks (from the records)']] },
  gallery: { key: 'design:gallery', file: 'gallery.html', name: 'Gallery page',
    builtin: [['hero', 'Page heading'], ['listing', 'Gallery pictures (from the records)']] },
  studio: { key: 'design:studio', file: 'chitrankan-studio.html', name: 'Chitrankan Studio page',
    builtin: [['hero', 'Page heading'], ['space', '01 The studio (pictures)'], ['process', '02 Process (sideways pictures)'], ['motion', '03 In motion (videos)'], ['works', '04 Surfaces & works'], ['people', '05 At work'], ['visit', 'Write to the studio']] },
};
/** Builtin sections that can be moved and restyled but never hidden (the page's records). */
export const NEVER_HIDDEN = ['listing'];
/** What the main part of a page holds, by its group in the page list. */
const LISTING = { lists: 'Items (from the records)', detail: 'The item (from the records)', shop: 'Page content (forms and records)', main: 'Page content' };
/**
 * Any page's design: the four pages above, every other public page (heading + its content), or a page the
 * administrator created (page:<address>, heading only; everything else on it is sections added here).
 * custom: { title } of a created page, when known.
 */
export function pageDef(page = 'home', custom = null) {
  if (PAGES[page]) return PAGES[page];
  if (isCustomId(page)) {
    const slug = page.slice(5);
    return { key: `design:${page}`, file: `page.html?p=${slug}`, name: custom?.title || slug, builtin: [['hero', 'Page heading']], custom: true };
  }
  const p = SITE_PAGES.find(([id]) => id === page);
  if (!p) return null;
  return { key: `design:${page}`, file: p[1], name: p[2], builtin: [['hero', 'Page heading'], ['listing', LISTING[p[3]] || 'Page content']] };
}
export const builtinsOf = (page = 'home') => pageDef(page)?.builtin || BUILTIN;
export const FEEDS = [
  ['artworks', 'Featured artworks'], ['artwork_category', 'One artwork category', 'category'], ['artwork_series', 'One artwork series', 'series'],
  ['artwork_categories', 'All artwork categories'], ['collaborators', 'Collaborator stories'], ['students', 'Student Collaboration'],
  ['journal', 'Daily Journal'], ['services', 'Consultancy services'], ['teaching', 'Art classes (teaching services)'], ['classes', 'Upcoming classes & workshops'], ['workshops', 'Workshops & courses'], ['research', 'Research'], ['exhibitions', 'Exhibitions & events'],
];
export const TYPES = { canvas: 'Free layout', text: 'Text & buttons', image: 'Picture', video: 'Video', feed: 'Live content', spacer: 'Spacer' };
export const SURFACES = [['', 'As designed'], ['blank', 'Blank (no surface)'], ['color', 'Any colour…'], ['own', 'My own texture (upload)…'], ['texture', 'Built-in texture…'], ['marble', 'Marble (light)'], ['ivory', 'Ivory'], ['parchment', 'Parchment'], ['dark', 'Midnight (dark)'], ['lapis', 'Lapis (blue)']];
const SURFACE_CLASS = { blank: '', color: '', own: '', texture: '', marble: '', ivory: 'is-ivory', parchment: 'is-parchment', dark: 'is-dark', lapis: 'is-lapis' };
const FONT = { serif: 'var(--f-serif)', sans: 'var(--f-sans)', matra: 'var(--f-matra)' };
/** A font key as CSS: built-in, or an uploaded font from the published font list. */
const fontCss = (k, manifest) => FONT[k] || (k ? fontStack(k, manifest) : null);
let fontManifest = null;   // the published font list, once a design needs an uploaded font

export const builtinLabel = (k, page = 'home') => builtinsOf(page).find(([x]) => x === k)?.[1] || k;
export const sectionLabel = (s, page = 'home') => s.label || (s.type === 'builtin' ? builtinLabel(s.key, page) : s.content?.title || TYPES[s.type] || s.type);

/** The homepage as it is today: every section in its original order, no changes. */
export function defaultDesign(page = 'home') {
  return { v: 2, theme: { colors: {} }, lock_theme: false, palettes: [], edits: [], items: [],
    sections: builtinsOf(page).map(([k]) => ({ id: k, type: 'builtin', key: k, hidden: false, locked: false, content: {}, style: {} })) };
}

/** A design worth applying (a published one with sections). */
export const hasDesign = (d) => !!(d && Array.isArray(d.sections) && d.sections.length);

// --------------------------------------------------------- value checks --
const COLOR = /^(transparent|#(?:[0-9a-f]{3,4}|[0-9a-f]{6}|[0-9a-f]{8})|rgba?\(\s*[\d.]+%?\s*,\s*[\d.]+%?\s*,\s*[\d.]+%?\s*(?:[,/]\s*[\d.]+%?\s*)?\)|hsla?\(\s*[\d.]+(?:deg)?\s*,\s*[\d.]+%\s*,\s*[\d.]+%\s*(?:[,/]\s*[\d.]+%?\s*)?\))$/i;
export const isColor = (v) => typeof v === 'string' && COLOR.test(v.trim());
const col = (v) => (isColor(v) ? v.trim() : null);
/** Addresses that are safe inside CSS url("…") and HTML attributes (the server allows the same). */
export const safeUrl = (v) => (typeof v === 'string' && v && v.length <= 1000 && !/[\s"'()<>\\`{};]/.test(v) && (/^https:\/\/[a-z0-9.-]+(:\d+)?(\/|$)/i.test(v) || (/^\/(?!\/)/.test(v)) || (/^[a-z0-9_][a-z0-9_./%@~+=&?-]*$/i.test(v) && !v.split('?')[0].includes(':') && !v.includes('..'))) ? v : null);
const num = (v, lo, hi) => (typeof v === 'number' && Number.isFinite(v) ? Math.min(hi, Math.max(lo, v)) : null);
const POS = /^(center|top|bottom|left|right|top left|top right|bottom left|bottom right|\d{1,3}(?:\.\d{1,2})?% \d{1,3}(?:\.\d{1,2})?%)$/;
const pos = (v) => (typeof v === 'string' && POS.test(v) ? v : null);

// --------------------------------------------------------------- styles --
/** Colour rules for one scope (the whole page or one section). */
function colorRules(scope, c = {}) {
  const r = [];
  const add = (sel, decl) => r.push(`${sel.split(',').map((s) => `${scope} ${s.trim()}`.trim()).join(', ')} { ${decl} }`);
  if (col(c.bg)) r.push(`${scope} { background-color: ${col(c.bg)}; background-image: none; --bg: ${col(c.bg)}; }`);
  if (col(c.heading)) add('h1, h2, h3, h4, blockquote', `color: ${col(c.heading)}`);
  if (col(c.text)) { r.push(`${scope} { color: ${col(c.text)}; --fg: ${col(c.text)}; }`); add('p, li, dd, dt', `color: ${col(c.text)}`); }
  if (col(c.muted)) r.push(`${scope} { --muted: ${col(c.muted)}; }`);
  if (col(c.accent)) r.push(`${scope} { --accent: ${col(c.accent)}; }`);
  if (col(c.border)) r.push(`${scope} { --line: ${col(c.border)}; }`);
  if (col(c.button_bg) || col(c.button_text)) add('.btn', `${col(c.button_bg) ? `--b: ${col(c.button_bg)}; background: ${col(c.button_bg)}; border-color: ${col(c.button_bg)};` : ''}${col(c.button_text) ? ` color: ${col(c.button_text)};` : ''}`);
  if (col(c.button_hover_bg) || col(c.button_hover_text)) add('.btn:hover', `${col(c.button_hover_bg) ? `background: ${col(c.button_hover_bg)}; border-color: ${col(c.button_hover_bg)};` : ''}${col(c.button_hover_text) ? ` color: ${col(c.button_hover_text)};` : ''}`);
  if (col(c.link_hover)) add('a:not(.btn):hover', `color: ${col(c.link_hover)}`);
  return r;
}

/** On which screens a section is hidden, in the form hiddenRanges() reads. (hide_desktop: computers and tablets, from older designs.) */
export const sectionHide = (st = {}) => ({ s: { hide: !!(st.hide_desktop || st.hide_computer) }, t: { hide: !!(st.hide_desktop || st.hide_tablet) }, m: { hide: !!st.hide_mobile }, x: st.x });

/** All CSS for a design. */
export function designCss(d, manifest = fontManifest) {
  d = upgradeNames(d);
  const r = [];
  const t = d.theme || {};
  const c = t.colors || {};
  const screens = screensOf(d);
  if ([...(d.edits || []).map((e) => e?.s), ...(d.sections || []).map((x) => x.style?.box)].some((x) => x?.fluid)) r.push(unitRule(screens));
  r.push(...colorRules('#main', { ...c, bg: null }));
  if (col(c.bg)) r.push(`body { background-color: ${col(c.bg)}; } #main > .section:not(.is-ivory):not(.is-parchment):not(.is-dark):not(.is-lapis) { background-color: ${col(c.bg)}; }`);
  if (col(c.nav_bg)) r.push(`.site-header.is-solid, .site-header.is-solid.on-dark { background: ${col(c.nav_bg)}; }`);
  if (col(c.nav_text)) r.push(`.site-header.is-solid, .site-header.is-solid.on-dark { color: ${col(c.nav_text)}; }`);
  if (col(c.footer_bg)) r.push(`.site-footer { background: ${col(c.footer_bg)}; }`);
  if (col(c.footer_text)) r.push(`.site-footer, .site-footer a, .site-footer p, .site-footer h2, .site-footer h3 { color: ${col(c.footer_text)}; }`);
  if (fontCss(t.heading_font, manifest)) r.push(`#main h1, #main h2, #main h3, #main h4, #main blockquote { font-family: ${fontCss(t.heading_font, manifest)}; }`);
  if (fontCss(t.body_font, manifest)) r.push(`#main { font-family: ${fontCss(t.body_font, manifest)}; }`);
  if (num(t.scale, 0.8, 1.3) && t.scale !== 1) r.push(`#main { font-size: ${t.scale * 100}%; }`);
  for (const s of d.sections || []) {
    const st = s.style || {};
    const sel = `#main [data-ds="${s.id}"]`;
    r.push(...surfaceRules(sel, st, { hero: s.key === 'hero' }));
    r.push(...colorRules(sel, st.surface === 'blank' ? { ...st.colors, bg: null } : st.colors));
    r.push(...bgRules(sel, st.bg, { opening: s.key === 'opening' }));
    if (['hero', 'opening'].includes(s.key) && st.bg?.shade === false) r.push(`${sel}::${s.key === 'hero' ? 'after' : 'before'} { display: none; }`);
    r.push(...sectionBox(sel, st, screens));
    if (fontCss(st.heading_font, manifest)) r.push(`${sel} h1, ${sel} h2, ${sel} h3, ${sel} h4, ${sel} blockquote { font-family: ${fontCss(st.heading_font, manifest)}; }`);
    if (fontCss(st.body_font, manifest)) r.push(`${sel} { font-family: ${fontCss(st.body_font, manifest)}; }`);
    if (s.type === 'canvas') r.push(canvasCss(s.content || {}, sel, { manifest }));
    const decl = [];
    if (num(st.pad_top, 0, 20) !== null) decl.push(`padding-top: ${st.pad_top}rem`);
    if (num(st.pad_bottom, 0, 20) !== null) decl.push(`padding-bottom: ${st.pad_bottom}rem`);
    if (num(st.min_height, 0, 100)) decl.push(`min-height: ${st.min_height}vh`);
    if (['left', 'center', 'right'].includes(st.align)) decl.push(`text-align: ${st.align}`);
    if (decl.length) r.push(`${sel} { ${decl.join('; ')}; }`);
    if (st.align === 'center') r.push(`${sel} .flex, ${sel} .ds-btns { justify-content: center; } ${sel} .section-head h2, ${sel} .ds-text > * { margin-left: auto; margin-right: auto; }`);
    if (st.align === 'right') r.push(`${sel} .flex, ${sel} .ds-btns { justify-content: flex-end; } ${sel} .ds-text > * { margin-left: auto; }`);
    const w = { narrow: '860px', normal: null, wide: '1600px', full: 'none' }[st.width];
    if (w) r.push(`${sel} .wrap { max-width: ${w === 'none' ? 'none' : `calc(${w} + 2 * var(--gutter))`}; }`);
    // every screen may have its own spacing, height and alignment
    const mine = (dev) => ({ pad_top: st[`pad_top_${dev}`], pad_bottom: st[`pad_bottom_${dev}`], min_height: st[`min_height_${dev}`], align: st[`align_${dev}`] });
    for (const [range, v] of [['t', mine('t')], ['m', mine('m')], ...screens.map((x) => [x.range, st.x?.[x.id] || {}])]) {
      const o = [];
      if (num(v.pad_top, 0, 20) !== null) o.push(`padding-top: ${v.pad_top}rem`);
      if (num(v.pad_bottom, 0, 20) !== null) o.push(`padding-bottom: ${v.pad_bottom}rem`);
      if (num(v.min_height, 0, 100) !== null) o.push(`min-height: ${v.min_height}vh`);
      const a = ['left', 'center', 'right'].includes(v.align) ? v.align : null; if (a) o.push(`text-align: ${a}`);
      const rules = o.length ? [`${sel} { ${o.join('; ')}; }`] : [];
      if (a) rules.push(`${sel} .flex, ${sel} .ds-btns { justify-content: ${{ left: 'flex-start', center: 'center', right: 'flex-end' }[a]}; } ${sel} .section-head h2, ${sel} .ds-text > * { margin-left: ${a === 'left' ? '0' : 'auto'}; margin-right: ${a === 'center' ? 'auto' : '0'}; }`);
      r.push(...wrapMq(range, rules));
    }
    for (const x of hiddenRanges(sectionHide(st), screens)) r.push(`${mqOf(x)} { ${sel} { display: none !important; } }`);
  }
  r.push(...itemRules(d), ...editsCss(d, manifest, screens));
  // a picture made larger inside its frame, or laid over the edge of the page, must not make the page wider than the screen
  if (/"p?zoom":|"overlap":true/.test(JSON.stringify([d.items, d.edits]))) r.push('#main { overflow-x: clip; }');
  return r.join('\n');
}

// ------------------------------------------------- edits on the page --
/** Same rule as the server (Design::selector): tag names, classes, '>', spaces and :nth-of-type(n) only. */
export const safeSelector = (s) => typeof s === 'string' && s.length <= 300 && /^[a-z0-9 .>_:()-]+$/i.test(s)
  && !/[:()]/.test(s.replace(/:nth-of-type\(\d{1,3}\)/g, '')) && !/(^|[ >])-?\d/.test(s.replace(/:nth-of-type\(\d{1,3}\)/g, ''));
const SAFE_ID = /^[a-z][a-z0-9_-]{0,39}$/i;
function editDecl(s = {}, manifest, own = {}) {
  const o = [];
  const n = (k, lo, hi) => num(s[k], lo, hi);
  if (col(s.color)) o.push(`color: ${col(s.color)}`);
  if (col(s.bg)) o.push(`background-color: ${col(s.bg)}`);
  if (fontCss(s.font, manifest)) o.push(`font-family: ${fontCss(s.font, manifest)}`);
  if (n('size', 6, 240) !== null) o.push(`font-size: ${s.size}px`);
  if (n('weight', 100, 900) !== null) o.push(`font-weight: ${Math.round(s.weight / 100) * 100}`);
  if (typeof s.italic === 'boolean') o.push(`font-style: ${s.italic ? 'italic' : 'normal'}`);
  if (typeof s.upper === 'boolean') o.push(`text-transform: ${s.upper ? 'uppercase' : 'none'}`);
  if (typeof s.underline === 'boolean') o.push(`text-decoration: ${s.underline ? 'underline' : 'none'}`);
  if (['left', 'center', 'right', 'justify'].includes(s.align)) o.push(`text-align: ${s.align}`);
  if (n('ls', -0.1, 1) !== null) o.push(`letter-spacing: ${s.ls}em`);
  if (n('lh', 0.7, 3) !== null) o.push(`line-height: ${s.lh}`);
  const layer = s.overlap === true ? layerZ(s.z) : null;   // its own layer (Enable overlap)
  if (n('dx', -3000, 3000) !== null || n('dy', -3000, 3000) !== null) o.push(`translate: ${n('dx', -3000, 3000) ?? 0}px ${n('dy', -3000, 3000) ?? 0}px`, 'position: relative', `z-index: ${layer ?? 2}`);
  else if (layer !== null) o.push('position: relative', `z-index: ${layer}`);
  if (n('w', 10, 4000) !== null) o.push(`width: ${s.w}px`, 'max-width: none');
  if (n('h', 10, 4000) !== null) o.push(`height: ${s.h}px`, `object-fit: ${s.pfit === 'contain' ? 'contain' : 'cover'}`);
  if (n('pad', 0, 200) !== null) o.push(`padding: ${s.pad}px`);
  o.push(...boxDecl(s, own));   // border, shadow, margins and inner space of each side
  if (n('radius', 0, 500) !== null) o.push(`border-radius: ${s.radius}px`, 'overflow: hidden');
  if (n('opacity', 0, 100) !== null) o.push(`opacity: ${s.opacity / 100}`);
  o.push(...placed({ pos: s.ppos, zoom: s.pzoom, fit: s.pfit }, { clip: true, radius: n('radius', 0, 500) || 0 }));   // a picture moved or resized inside its frame
  return o;
}
const BUTTON_LOOK = ['color', 'bg', 'border', 'bw', 'bs', 'font', 'size', 'weight', 'italic', 'upper', 'underline', 'ls', 'lh', 'pad', 'pt', 'pr', 'pb', 'pl', 'radius', 'shadow'];
/** The rules of one element for its look: s are the settings, own the ones a device has of its own. */
function lookRules(sel, s, item, manifest, own = {}, unit = {}) {
  const r = []; const rest = { ...s };
  const f = (list) => (s.fluid ? fluidDecl(list, unit) : list);
  if (item?.type === 'button') {   // an added button: its look belongs to the button itself, its place to the item around it
    const look = {}; for (const k of BUTTON_LOOK) if (k in rest) { look[k] = rest[k]; delete rest[k]; }
    const bd = f(editDecl(look, manifest, own)); if (bd.length) r.push(`${sel} > .btn { ${bd.join('; ')}; }`);
  }
  const dd = f(editDecl(rest, manifest, own));
  if (dd.length) r.push(`${sel} { ${dd.join('; ')}; }`);
  if (item) {   // the words inside an added item follow what is set on the item, not the section's own rules
    const keep = [['color', 'color'], ['font', 'font-family'], ['size', 'font-size'], ['weight', 'font-weight'], ['italic', 'font-style'], ['ls', 'letter-spacing'], ['lh', 'line-height'], ['align', 'text-align']].filter(([k]) => k in rest).map(([, x]) => `${x}: inherit`);
    if (keep.length) r.push(`${sel} > .ds-t { ${keep.join('; ')}; }`);
  }
  return r;
}
function editsCss(d, manifest, screens) {
  const r = [];
  const items = new Map(itemsOf(d).map((it) => [it.id, it]));
  for (const e of Array.isArray(d.edits) ? d.edits : []) {
    if (!SAFE_ID.test(e.sec || '') || !safeSelector(e.sel)) continue;
    const sel = `#main [data-ds="${e.sec}"] > ${e.sel}`;
    // Moves and box sizes made on a computer stay on computers and tablets; tablets (e.t) and phones (e.m) may have their own.
    const { dx, dy, w, h, ...rest } = e.s || {};
    const item = items.get(itemOfSel(e.sel));
    r.push(...lookRules(sel, rest, item, manifest));
    if (e.bg) r.push(...bgRules(sel, e.bg));
    r.push(...arrangeRules(sel, e.s));
    // a block's own colours and fonts for everything inside it
    if (col(e.s?.hc)) r.push(`${sel} :is(h1, h2, h3, h4, h5, h6, blockquote) { color: ${col(e.s.hc)}; }`);
    if (col(e.s?.tc)) r.push(`${sel} { color: ${col(e.s.tc)}; --muted: ${col(e.s.tc)}; } ${sel} :is(p, li, dd, dt, figcaption, .ds-it-text > .ds-t) { color: ${col(e.s.tc)}; }`);
    if (fontCss(e.s?.hf, manifest)) r.push(`${sel} :is(h1, h2, h3, h4, h5, h6, blockquote) { font-family: ${fontCss(e.s.hf, manifest)}; }`);
    if (fontCss(e.s?.tf, manifest)) r.push(`${sel}, ${sel} :is(p, li, dd, dt, figcaption, .ds-it-text > .ds-t) { font-family: ${fontCss(e.s.tf, manifest)}; }`);
    const layer = { overlap: e.s?.overlap, z: e.s?.z };   // the layer holds on every screen size
    let place = [...editDecl({ dx, dy, w, h, ...(h ? { pfit: rest.pfit } : {}), ...layer }, manifest), ...wideDecl(e.s)]; if (e.s?.fluid) place = fluidDecl(place);
    if (place.length) r.push(`@media (min-width: 701px) { ${sel} { ${place.join('; ')}; } }`);
    if (typeof e.text === 'string' && e.text.includes('\n')) r.push(`${sel} { white-space: pre-line; }`);
    for (const v of perScreen(e, screens)) {
      let wide = wideDecl(v.style); if (v.style.fluid) wide = fluidDecl(wide, v.unit);
      r.push(...wrapMq(v.range, [...lookRules(sel, v.style, item, manifest, v.own, v.unit), ...(wide.length ? [`${sel} { ${wide.join('; ')}; }`] : []), ...arrangeRules(sel, v.style, v.phone ? v.own : null, v.unit)]));
    }
    for (const x of hiddenRanges(e, screens)) r.push(...wrapMq(x, [`html:not(.ds-preview) ${sel} { display: none !important; } html.ds-preview ${sel} { opacity: .3; outline: 1px dashed #9a3e2d; }`]));
  }
  return r;
}

/** Wording and pictures replaced on the page (single elements outside the records). Kept up when the page redraws itself. */
let edited = new Map();   // element -> { text, src, alt, mine }
let watcher = null;
function applyWords(d, main, preview = false) {
  const blocks = blockDrawer(main, d, { preview, safeSelector });   // added content and block backgrounds
  const locks = preview ? (Array.isArray(d?.edits) ? d.edits : []).filter((e) => e.s?.lock && SAFE_ID.test(e.sec || '') && safeSelector(e.sel)) : [];
  const list = (Array.isArray(d?.edits) ? d.edits : []).filter((e) => e.one && (typeof e.text === 'string' || e.src) && SAFE_ID.test(e.sec || '') && safeSelector(e.sel));
  watcher?.disconnect();
  if (!list.length && !blocks.any && !locks.length && !blocks.over) return;
  const run = () => {
    watcher?.disconnect();
    if (blocks.run()) startSlides(main, { auto: !preview });
    blocks.lift();
    // In the Design Studio: elements locked in place (the editor will not move or resize them).
    for (const e of locks) try { $$(`[data-ds="${e.sec}"] > ${e.sel}`, main).forEach((el) => { el.dataset.peLocked = ''; }); } catch { /* odd selector */ }
    for (const e of list) {
      let el; try { el = main.querySelector(`[data-ds="${e.sec}"] > ${e.sel}`); } catch { continue; }
      if (!el || el.closest('[data-sec="listing"], [data-ds-feed]')) continue;
      let o = edited.get(el);
      if (!o) { o = { text: el.textContent, src: el.getAttribute('src'), srcset: el.getAttribute('srcset'), alt: el.getAttribute('alt') }; edited.set(el, o); }
      if (typeof e.text === 'string' && [...el.children].every((c) => c.tagName === 'BR')) {
        if (el.textContent !== e.text) { if (el.textContent !== o.mine) o.text = el.textContent; el.textContent = e.text; }
        o.mine = e.text;
      }
      if (e.src && el.tagName === 'IMG' && safeUrl(e.src)) {
        el.removeAttribute('srcset'); el.setAttribute('src', url(e.src)); if (typeof e.alt === 'string') el.setAttribute('alt', e.alt);
      }
    }
    watcher?.observe(main, { childList: true, subtree: true, characterData: true });
  };
  watcher = new MutationObserver(() => requestAnimationFrame(run));
  run();
}
function resetWords() {
  watcher?.disconnect();
  for (const [el, o] of edited) {
    if (o.mine !== undefined && el.textContent === o.mine) el.textContent = o.text;
    if (o.src !== null && el.getAttribute('src') !== o.src) { el.setAttribute('src', o.src); if (o.srcset) el.setAttribute('srcset', o.srcset); }
    if (o.alt !== null) el.setAttribute('alt', o.alt);
  }
  edited = new Map();
}

// ------------------------------------------------------ custom sections --
const paras = (t) => String(t || '').split(/\n{2,}/).map((p) => `<p>${esc(p).replace(/\n/g, '<br>')}</p>`).join('');
const btnHTML = (b) => (b?.length ? `<div class="flex mt-2 ds-btns reveal">${b.map((x) => (safeUrl(x.href) || /^(mailto:|tel:|#)/.test(x.href || '')
  ? `<a class="btn ${x.style === 'ghost' ? 'ghost' : x.style === 'gold' ? 'gold' : ''}" href="${esc(/^(mailto:|tel:|#)/.test(x.href) ? x.href : url(x.href))}">${esc(x.label)}</a>` : '')).join('')}</div>` : '');
const head = (c, link = '') => (c.eyebrow || c.title || c.text || link ? `<div class="section-head ds-head">
    <div>${c.eyebrow ? `<p class="eyebrow reveal">${esc(c.eyebrow)}</p>` : ''}${c.title ? `<h2 class="reveal">${esc(c.title)}</h2>` : ''}</div>
    <div>${c.text ? `<div class="muted ds-body">${paras(c.text)}</div>` : ''}${link}</div></div>` : '');

function videoHTML(c) {
  const src = safeUrl(c.src);
  if (!src) return '<div class="ds-empty">Choose a video</div>';
  const yt = /^https:\/\/(?:www\.)?(?:youtube\.com\/watch\?v=|youtu\.be\/|youtube\.com\/shorts\/)([\w-]{6,20})/.exec(src);
  const vm = /^https:\/\/(?:www\.)?vimeo\.com\/(\d{3,15})/.exec(src);
  if (yt || vm) {
    const e = yt ? `https://www.youtube-nocookie.com/embed/${yt[1]}${c.autoplay ? `?autoplay=1&mute=1&loop=1&playlist=${yt[1]}` : ''}` : `https://player.vimeo.com/video/${vm[1]}${c.autoplay ? '?autoplay=1&muted=1&loop=1' : ''}`;
    return `<div class="frame ratio-16x9"><iframe src="${esc(e)}" title="${esc(c.title || 'Video')}" loading="lazy" allow="autoplay; fullscreen; picture-in-picture" allowfullscreen></iframe></div>`;
  }
  return `<div class="frame ratio-16x9"><video src="${esc(url(src))}" ${safeUrl(c.poster) ? `poster="${esc(url(c.poster))}"` : ''} ${c.autoplay ? 'autoplay muted loop playsinline' : 'controls playsinline'} preload="metadata"></video></div>`;
}

function customHTML(s) {
  const c = s.content || {};
  switch (s.type) {
    case 'text':
      return `<div class="wrap"><div class="ds-text ds-size-${esc(c.size || 'normal')}">
        ${c.eyebrow ? `<p class="eyebrow reveal">${esc(c.eyebrow)}</p>` : ''}${c.title ? `<h2 class="reveal">${esc(c.title)}</h2>` : ''}
        ${c.text ? `<div class="ds-body reveal">${paras(c.text)}</div>` : ''}${btnHTML(c.buttons)}</div></div>`;
    case 'image': {
      const img = safeUrl(c.src) ? `<figure class="ds-figure reveal"><img src="${esc(thumb(c.src))}" alt="${esc(c.alt || '')}" loading="lazy">${c.caption ? `<figcaption class="small muted">${esc(c.caption)}</figcaption>` : ''}</figure>` : '<div class="ds-empty">Choose a picture</div>';
      const words = `<div class="ds-text">${c.eyebrow ? `<p class="eyebrow reveal">${esc(c.eyebrow)}</p>` : ''}${c.title ? `<h2 class="reveal">${esc(c.title)}</h2>` : ''}${c.text ? `<div class="ds-body reveal">${paras(c.text)}</div>` : ''}${btnHTML(c.buttons)}</div>`;
      const hasWords = c.eyebrow || c.title || c.text || c.buttons?.length;
      if (c.layout === 'full') return `<div class="ds-full">${img}</div>${hasWords ? `<div class="wrap mt-2">${words}</div>` : ''}`;
      if (c.layout === 'wide' || !hasWords) return `<div class="wrap">${hasWords ? words : ''}<div class="${hasWords ? 'mt-2' : ''}">${img}</div></div>`;
      return `<div class="wrap split ${c.layout === 'right' ? 'ds-flip' : ''}">${img}${words}</div>`;
    }
    case 'video':
      return `<div class="wrap">${head(c)}<div class="reveal">${videoHTML(c)}</div>${btnHTML(c.buttons)}</div>`;
    case 'feed': {
      const f = FEEDS.find(([k]) => k === c.source) || FEEDS[0];
      const link = LINKS[f[0]]?.(c.ref);
      const more = link ? `<a class="link-arrow" href="${esc(url(link))}">${esc(c.link_label || 'See all')} ${icon.arrow}</a>` : '';
      const cls = c.layout === 'rail' ? 'rail ds-rail' : c.layout === 'list' ? 'grid grid-3 ds-list' : `grid grid-${Math.min(4, Math.max(2, c.limit || 4))} ds-grid`;
      return `<div class="wrap">${head(c, more)}</div><div class="${c.layout === 'rail' ? '' : 'wrap'}"><div class="${cls}" data-ds-feed><p class="muted small">Loading…</p></div></div>`;
    }
    case 'spacer':
      return '<div class="ds-spacer" aria-hidden="true"></div>';
    case 'canvas':
      return canvasHTML(c);
    default: return '';
  }
}

// ------------------------------------------------------ live content --
const LINKS = {
  artworks: () => 'artworks.html', artwork_category: (r) => (r ? `artworks.html?category=${encodeURIComponent(r)}` : 'artworks.html'),
  artwork_series: (r) => (r ? `artworks.html?series=${encodeURIComponent(r)}` : 'artworks.html'), artwork_categories: () => 'artworks.html',
  collaborators: () => 'collaborators.html', students: () => 'students.html', journal: () => 'journal.html', services: () => 'consultancy.html',
  workshops: () => 'education.html', research: () => 'research.html', exhibitions: () => 'exhibitions.html',
};
const tile = (href, img, title, meta) => `<a class="work-card" href="${esc(url(href))}">
  <div class="frame ratio-4x5">${img ? `<img src="${esc(thumb(img))}" alt="" loading="lazy">` : `<span class="collab-initial" aria-hidden="true">${esc(String(title || '?').slice(0, 1))}</span>`}</div>
  <h3>${esc(title)}</h3>${meta ? `<div class="meta">${esc(meta)}</div>` : ''}</a>`;

const cache = new Map();
/** The cards of a live-content section (cached while the page is open). */
export function feedCards(c) {
  const key = `${c.source}|${c.ref || ''}|${c.limit || 4}`;
  if (!cache.has(key)) cache.set(key, loadFeed(c).catch((e) => { cache.delete(key); throw e; }));
  return cache.get(key);
}

async function loadFeed(c) {
  const db = await import('./database.js');
  const n = Math.min(12, Math.max(1, c.limit || 4));
  const home = () => import('./pages/home.js');
  switch (c.source) {
    case 'artworks': {
      let list = await db.listArtworks({ featured: true, limit: n });
      if (!list.length) list = await db.listArtworks({ limit: n });
      const { workCard } = await home(); return list.map(workCard);
    }
    case 'artwork_category': case 'artwork_series': {
      const tax = c.source === 'artwork_category' ? await db.listArtworkCategories() : await db.listArtworkSeries();
      const t = tax.find((x) => x.slug === c.ref) || (c.ref ? null : tax[0]);
      if (!t) return [];
      const list = await db.listArtworks(c.source === 'artwork_category' ? { categoryId: t.id, limit: n } : { seriesId: t.id, limit: n });
      const { workCard } = await home(); return list.map(workCard);
    }
    case 'artwork_categories':
      return (await db.listArtworkCategories()).slice(0, n).map((x) => tile(`artworks.html?category=${encodeURIComponent(x.slug)}`, x.cover || x.image, x.title || x.name, x.summary || ''));
    case 'collaborators': {
      const [people, profs, mod] = await Promise.all([db.listCollaborators({ featured: true, limit: n }), db.listProfessions().catch(() => []), import('./pages/collaborators.js')]);
      return people.map((p) => mod.collaboratorCard(p, profs.find((x) => x.id === p.profession_id)?.name));
    }
    case 'students': {
      const [r, mod] = await Promise.all([db.invoke('students', { action: 'public_list', limit: n }), import('./pages/students.js')]);
      return (r.posts || []).slice(0, n).map(mod.studentCard);
    }
    case 'journal': {
      const [list, jv] = await Promise.all([db.listEntries('journal', { order: 'date', limit: n }), import('./journal-view.js')]);
      return list.map((p) => jv.diaryCard(p, url('post.html?slug=' + encodeURIComponent(p.slug))));
    }
    case 'services':
      return (await db.listServiceCategories()).slice(0, n).map((x) => tile(`consultancy.html#${x.slug}`, x.image, x.title, x.summary));
    case 'teaching': {
      const cats = (await db.listServiceCategories()).filter((x) => x.area && x.area !== 'consultancy' && x.area !== 'other');
      return cats.slice(0, n).map((x) => tile(`consultancy.html#${x.slug}`, x.image, x.title, x.summary));
    }
    case 'classes':
      return (await db.listUpcomingClasses(n)).map((x) => tile(`booking.html?service=${encodeURIComponent(x.slug)}&date=${x.date}`, x.image, x.title,
        [fmtDate(x.starts_at, { weekday: 'short', day: 'numeric', month: 'short' }), x.seats_left > 0 ? `${x.seats_left} seats left` : 'Full'].join(' · ')));
    case 'workshops':
      return (await db.listCourses()).slice(0, n).map((x) => tile(`education.html#${x.slug}`, x.image, x.title, [x.category, x.starts_on ? fmtDate(x.starts_on) : ''].filter(Boolean).join(' · ')));
    case 'research': case 'exhibitions': {
      const [list, { leafCard }] = await Promise.all([db.listEntries(c.source, { limit: n }), home()]);
      const page = c.source === 'research' ? (e) => `research-project.html?slug=${encodeURIComponent(e.slug)}` : (e) => `exhibitions.html#${e.slug}`;
      return list.map((e) => leafCard({ ...e, publish_at: c.source === 'exhibitions' ? e.publish_at : null }, url(page(e))));
    }
    default: return [];
  }
}

// -------------------------------------------------------------- apply --
let saved = null;   // the page as it was before the first applyDesign(): order, classes, hero

function snapshot(main) {
  if (saved) return;
  saved = { order: [...main.children], classes: new Map([...main.children].map((el) => [el, el.className])), hero: document.body.dataset.hero,
    words: new Map($$('[data-hero-eyebrow], [data-hero-title], [data-hero-lede]', main).map((el) => [el, el.textContent])) };
  saved.words.forEach((t, el) => { el.dataset.dsOrig = t.trim(); });   // the editor shows the page's own wording as the hint
}

/** Uploaded fonts a design uses (theme, sections, free-layout elements). */
export function usedFontKeys(d) {
  const k = [d.theme?.heading_font, d.theme?.body_font];
  for (const s of d.sections || []) { k.push(s.style?.heading_font, s.style?.body_font); if (s.type === 'canvas') k.push(...canvasFonts(s.content || {})); }
  for (const e of Array.isArray(d.edits) ? d.edits : []) k.push(e.s?.font, e.s?.hf, e.s?.tf);
  return [...new Set(k.filter((x) => /^cf-[0-9a-f]{8}$/.test(x || '')))];
}

/**
 * A page heading with a picture of its own: as soon as its background has settings, that picture is its main picture. It then lies
 * under the layers, like a picture chosen in the studio, and follows the same settings. own: false = taken away.
 * Returns the background as it is drawn. el.dsOwn tells the studio about the page's own picture.
 */
function withOwnPic(el, bg, d, id) {
  const img = $(':scope > .hero-img img', el); if (!img) return bg;
  const cs = getComputedStyle(img); const swapped = (d.edits || []).find((e) => e.sec === id && e.src && /hero-img > img$/.test(e.sel || ''))?.src;
  const own = { src: swapped || img.getAttribute('src').replace(/^(\.\.\/)+/, ''), opacity: Math.round(cs.opacity * 100), pos: cs.objectPosition, size: cs.objectFit === 'contain' ? 'contain' : 'cover' };
  el.dsOwn = own;
  if (!followsOwn(bg)) return bg;
  bg = ownBg(bg);
  const out = { ...bg, image: safeUrl(bg.image) || (bg.own === false ? undefined : own.src), opacity: bg.opacity ?? own.opacity, pos: bg.pos || own.pos.replace(/(\d+)\.\d+%/g, '$1%'), size: bg.size || own.size, through: bg.through ?? true };
  el.classList.add('ds-own-off');
  // nothing left to look at: an ordinary heading, as pages without a picture have it
  if (!picShown(out) && !(bg.layers || []).some((l) => !l.hide && ['image', 'video', 'slideshow'].includes(l.type))) el.classList.remove('has-image');
  return out;
}
/** Put the sections in this order. One that already stands in its place is not moved, so what plays in it (the opening's slideshow) goes on. */
function inOrder(main, list) {
  let at = main.firstElementChild;
  for (const el of list) { if (el === at) at = at.nextElementSibling; else main.insertBefore(el, at); }
}
/** Undo everything applyDesign() did. order: false leaves the sections where they are (applyDesign puts them in order). */
export function resetDesign(main = $('#main'), { order = true } = {}) {
  if (!saved) return;
  resetWords();
  stopSlides();
  resetBlocks(main);
  $$('[data-ds-custom]', main).forEach((el) => el.remove());
  $$('.ds-bg', main).forEach((el) => el.remove());
  for (const el of saved.order) {
    el.className = saved.classes.get(el) ?? el.className;
    delete el.dataset.heroSize; delete el.dataset.heroFit; delete el.dataset.heroFocus;
    if (el.hasAttribute('data-ds-hidden')) { el.hidden = false; el.removeAttribute('data-ds-hidden'); }
    el.removeAttribute('data-ds'); el.removeAttribute('data-ds-selected');
  }
  if (order) inOrder(main, saved.order);
  document.body.dataset.hero = saved.hero ?? '';
  for (const [el, t] of saved.words) { el.textContent = t; el.hidden = false; }
  $('#ds-style')?.remove();
  $$('[data-pe-locked]', main).forEach((el) => el.removeAttribute('data-pe-locked'));
}

/** A page heading's own wording, when the design replaces it (plain text). */
function heroWords(el, c) {
  for (const [k, sel] of [['eyebrow', '[data-hero-eyebrow]'], ['title', '[data-hero-title]'], ['text', '[data-hero-lede]']]) {
    const box = $(sel, el);
    if (box && typeof c[k] === 'string') box.textContent = c[k];
  }
  // background picture: height, fill or whole picture, part kept in view
  const pick = (v, ok) => (ok.includes(v) ? v : null);
  const set = (k, v) => { if (v) el.dataset[k] = v; else delete el.dataset[k]; };
  set('heroSize', pick(c.size, ['tall', 'full']));
  set('heroFit', pick(c.fit, ['whole']));
  set('heroFocus', pick(c.focus, ['top', 'center', 'bottom']));
}

/**
 * Apply a design to the homepage. { preview: true } shows hidden sections faded (Design Studio preview)
 * and an empty-state for sections that still need a picture.
 */
export function applyDesign(d, { main = $('#main'), preview = false, selected = null } = {}) {
  if (!main) return;
  snapshot(main);
  resetDesign(main, { order: !hasDesign(d) });
  if (!hasDesign(d)) return;
  d = upgradeNames(d);
  const byKey = new Map(saved.order.filter((el) => el.dataset.sec).map((el) => [el.dataset.sec, el]));
  const placed = new Set();   // the sections in the design's order
  const feeds = [];
  const drawn = [];
  for (let s of d.sections) {
    let el;
    if (s.type === 'builtin') {
      el = byKey.get(s.key);
      if (!el || placed.has(el)) continue;
      const sf = s.style?.surface;
      if (sf !== undefined && sf in SURFACE_CLASS) { el.classList.remove('is-ivory', 'is-parchment', 'is-dark', 'is-lapis'); if (SURFACE_CLASS[sf]) el.classList.add(SURFACE_CLASS[sf]); }
      if (s.key === 'hero') heroWords(el, s.content || {});
    } else {
      el = document.createElement('section');
      el.className = `section ds-custom ds-${s.type} ${SURFACE_CLASS[s.style?.surface] || ''}`.trim();
      el.dataset.dsCustom = '';
      el.innerHTML = customHTML(s);
      if (s.type === 'feed') feeds.push([el, s.content || {}]);
    }
    el.dataset.ds = s.id;
    if (surfaceWords(s.style) === 'light') el.classList.add('is-dark');   // light words; the colour itself comes from the surface
    if (s.key === 'hero') { const bg = withOwnPic(el, s.style?.bg, d, s.id); if (bg !== s.style?.bg) s = { ...s, style: { ...s.style, bg } }; }
    drawn.push(s);
    if (s.hidden && !(s.type === 'builtin' && NEVER_HIDDEN.includes(s.key) && el.dataset.sec === 'listing')) { el.dataset.dsHidden = ''; if (!preview) el.hidden = true; }
    if (hasBg(s.style?.bg)) { el.classList.add('ds-has-bg'); el.prepend(bgElement(s.style.bg, { preview })); if (s.key === 'opening') putUnder(el, s.style.bg); }
    putSurface(el, s.style);
    if (el.classList.contains('ds-has-bg') && getComputedStyle(el).position === 'static' && el.isConnected) el.classList.add('ds-rel');   // the background fills this section, however long it is
    if (selected && s.id === selected) el.dataset.dsSelected = '';
    placed.add(el);
  }
  d = { ...d, sections: drawn };
  // Sections the design does not mention (added to the page later) go back next to the section they followed.
  const list = [...placed];
  saved.order.forEach((el, i) => { if (!placed.has(el)) list.splice(i ? list.indexOf(saved.order[i - 1]) + 1 : 0, 0, el); });
  inOrder(main, list);
  // The see-through header belongs to the opening screen: when it is hidden or moved, use the solid header.
  const first = [...main.children].find((el) => !el.hidden && !el.hasAttribute('data-ds-hidden'));
  document.body.dataset.hero = first?.dataset.sec === 'opening' ? (saved.hero ?? '') : '';
  window.crdcHeaderRefresh?.();
  const style = document.createElement('style'); style.id = 'ds-style'; style.textContent = designCss(d);
  document.head.appendChild(style);
  applyWords(d, main, preview);
  startSlides(main, { auto: !preview });
  // Uploaded fonts in the design: load their faces, then write the CSS again with them.
  const keys = usedFontKeys(d);
  if (keys.length && keys.some((k) => !fontManifest?.fonts?.some((f) => f.id === k))) {
    import('./database.js').then(({ getSetting }) => ensureFonts(keys, getSetting)).then((m) => {
      if (m) fontManifest = m;
      if (style.isConnected) style.textContent = designCss(d);
    }).catch((e) => console.warn('[crdc] design fonts', e.message));
  }
  for (const [el, c] of feeds) {
    feedCards(c).then((cards) => {
      const box = $('[data-ds-feed]', el); if (!box) return;
      box.innerHTML = cards.length ? cards.join('') : `<p class="empty">${preview ? 'Nothing published here yet.' : ''}</p>`;
      reveal(el);
    }).catch((e) => { const box = $('[data-ds-feed]', el); if (box) box.innerHTML = preview ? `<p class="small muted">Could not load: ${esc(e.message)}</p>` : ''; });
  }
  reveal(main);
}

/** The stylesheet of designs. The homepage has it in its own code; every other page gets it only when it has a design. */
let cssReady = null;
function designCssFile() {
  if ($('link[href*="css/design.css"]')) return cssReady || Promise.resolve();
  cssReady = new Promise((done) => {
    const l = document.createElement('link'); l.rel = 'stylesheet'; l.href = url('css/design.css'); l.onload = l.onerror = () => done();
    document.head.appendChild(l);
  });
  return cssReady;
}

/** Is this tab a preview of drafts (Design Studio → Preview website)? */
export const draftTab = () => { try { return window.parent === window && (new URLSearchParams(location.search).has('draft-preview') || !!sessionStorage.getItem('crdc-draft-preview')); } catch { return false; } };

/**
 * Draw a page's published design (homepage, Artwork page, Gallery page). Inside the design editor's preview
 * (the page opened with ?design-preview in the editor's frame) the editor sends the design being edited instead.
 * `after` runs after every change (the homepage renumbers its folios).
 */
export function liveDesign(page = 'home', { after = () => {} } = {}) {
  const main = $('#main');
  const def = pageDef(page);
  if (!main || !def) return;
  if (page !== 'home') {
    // The page's own parts: its heading and the records drawn from the database.
    const hero = $(':scope > .page-hero', main); if (hero) hero.dataset.sec = 'hero';
    const list = def.custom ? null : $(':scope > [data-view]', main) || $(':scope > section:not([data-sec])', main); if (list && !list.dataset.sec) list.dataset.sec = 'listing';
    const err = $(':scope > [data-page-error]', main); if (err && list) list.before(err);
  }
  const preview = new URLSearchParams(location.search).has('design-preview') && window.parent !== window;
  if (!preview) {
    // Preview Website (js/draftpreview.js): this tab shows the designer's own unpublished draft instead
    const drafts = draftTab() ? import('./draftpreview.js').then((m) => m.draftDesign(page, def.key)) : Promise.resolve(null);
    drafts.then((d) => d || import('./database.js').then(({ getSetting }) => getSetting(def.key)))
      .then(async (d) => { if (hasDesign(d)) await designCssFile(); applyDesign(d); after(); }).catch((e) => console.warn('[crdc] design', e.message));
    return;
  }
  document.documentElement.classList.add('ds-preview');
  designCssFile();
  let current = null;
  const post = (m) => window.parent.postMessage(m, location.origin);
  // Editing directly on the page: choose, drag, resize and rewrite elements (js/pageedit.js).
  // A small picture of a design (js/admin/designlibrary.js) is only drawn.
  const editing = new URLSearchParams(location.search).has('design-thumb') ? new Promise(() => {}) : import('./pageedit.js').then((m) => { m.start({ post }); return m; });
  window.addEventListener('message', (e) => {
    if (e.origin !== location.origin || e.source !== window.parent || e.data?.type !== 'crdc-design') return;
    current = e.data.design;
    applyDesign(current, { preview: true, selected: e.data.selected || null });
    after();
    editing.then((m) => { m.adjust(e.data.adjust || null); requestAnimationFrame(() => { m.reselect(e.data.item || null); if (e.data.choose) m.chooseItem(e.data.choose); }); });
    if (e.data.scroll) document.querySelector(`[data-ds="${CSS.escape(e.data.selected || '')}"]`)?.scrollIntoView({ behavior: 'smooth', block: 'start' });
  });
  // Choosing a section (outside any element) selects it in the editor; links do not leave the preview.
  document.addEventListener('click', (e) => {
    const sec = e.target.closest('[data-ds]');
    if (e.target.closest('a, button, form')) e.preventDefault();
    if (e.target.closest('[data-lightbox]')) e.stopPropagation();   // a picture is chosen here, not opened full screen over the page
    editing.then((m) => { if (sec && current && !m.picks(e.target)) post({ type: 'crdc-design-select', id: sec.dataset.ds }); });
  }, true);
  document.addEventListener('submit', (e) => e.preventDefault(), true);
  post({ type: 'crdc-design-ready' });
}
