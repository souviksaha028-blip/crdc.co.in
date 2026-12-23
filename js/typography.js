// FILE #541 · Website typography: fonts (built-in and uploaded), real weights only, roles, pages, devices · see docs/FILE-MAP.md
/* ==========================================================================
   CRDC — Typography

   Admin → Fonts & typography saves two settings:
     'fonts'       the enabled uploaded fonts (written by the server only):
                   [{ id: 'cf-xxxxxxxx', name, category, files: [{src, format, weight:[min,max], style}] }]
     'typography'  { roles: {body, headings, nav, buttons, forms, eyebrow, quotes, footer},
                     pages: { '<data-page>': { roles } }, presets: [{name, roles}] }
                   each role: { family, weight, italic, size|scale: {d, t, m}, line, spacing, transform }
   This file turns them into CSS for the public pages (and the admin previews).

   Only real faces: a weight or italic is offered (and kept, by the server) only when a font file exists for
   it, and uploaded families get font-synthesis: none, so the browser never fakes a bold or an italic.
   Loading: font-display: swap, the faces in use are preloaded, and the last CSS is kept in this browser and
   written before the page draws, so returning visitors see no jump.
   Every value comes from the server's cleaned settings and is checked again here before it is written.
   ========================================================================== */
import { compared } from './compareframe.js';

/** The fonts the website ships with (css/style.css) and the faces that really exist for each. */
export const BUILTIN_FONTS = {
  serif: { name: 'Cormorant Garamond', css: 'var(--f-serif)', category: 'serif', normal: [400, 500, 600], italic: [400, 500, 600] },
  sans: { name: 'Hanken Grotesk', css: 'var(--f-sans)', category: 'sans', normal: [300, 400, 500, 600], italic: [] },
  matra: { name: 'CRDC Matra', css: 'var(--f-matra)', category: 'display', normal: [400], italic: [] },
};
const FALLBACK = { serif: 'Georgia, "Times New Roman", serif', sans: 'system-ui, -apple-system, "Segoe UI", sans-serif', display: 'Georgia, serif', mono: 'ui-monospace, "SFMono-Regular", Menlo, monospace', script: 'cursive' };

export const ROLES = [
  ['body', 'Body text', 'Paragraphs and everything without its own setting'],
  ['headings', 'Headings', 'Page and section headings (H1 to H4)'],
  ['nav', 'Navigation', 'The menu at the top and the phone menu'],
  ['buttons', 'Buttons', 'Every button and button-like link'],
  ['forms', 'Forms', 'Field labels and what visitors type'],
  ['eyebrow', 'Small headings', 'The small capitals above headings'],
  ['quotes', 'Quotes', 'Quotations'],
  ['footer', 'Footer', 'The bottom of every page'],
];
const SEL = {
  body: '', headings: 'h1, h2, h3, h4', nav: '.site-header .nav-link, .nav-panel a strong, .drawer a',
  buttons: '.btn', forms: 'input, select, textarea, .field > label, .field > .label, legend', eyebrow: '.eyebrow',
  quotes: 'blockquote', footer: '.site-footer, .site-footer p, .site-footer a, .site-footer h4, .site-footer span',
};
const STEP = { h1: 'var(--step-4)', h2: 'var(--step-3)', h3: 'var(--step-2)', h4: 'var(--step-1)' };
const DEVICES = { d: null, t: '(max-width: 1024px)', m: '(max-width: 700px)' };
const CUSTOM = /^cf-[0-9a-f]{8}$/;

export const isFontKey = (k) => typeof k === 'string' && (k in BUILTIN_FONTS || CUSTOM.test(k));
const fontsOf = (manifest) => (Array.isArray(manifest?.fonts) ? manifest.fonts : []);
const custom = (manifest, k) => fontsOf(manifest).find((f) => f.id === k) || null;
const safeSrc = (s) => (typeof s === 'string' && /^api\/storage\/v1\/object\/public\/media\/fonts\/[0-9a-f-]{36}\.(woff2|woff|ttf|otf)$/.test(s) ? s : null);
const FORMAT = { woff2: 'woff2', woff: 'woff', ttf: 'truetype', otf: 'opentype' };

/** Every font a person can choose: [{key, name, category, builtin, enabled}] */
export function fontChoices(manifest) {
  return [...Object.entries(BUILTIN_FONTS).map(([key, f]) => ({ key, name: f.name, category: f.category, builtin: true })),
    ...fontsOf(manifest).map((f) => ({ key: f.id, name: f.name, category: f.category, builtin: false }))];
}

/** The CSS font-family value for a font key (an unknown or switched-off font gives its fallback). */
export function fontStack(key, manifest, category = 'sans') {
  if (BUILTIN_FONTS[key]) return BUILTIN_FONTS[key].css;
  const f = CUSTOM.test(key || '') ? custom(manifest, key) : null;
  if (!f) return null;
  return `"${f.id}", ${FALLBACK[f.category] || FALLBACK[category]}`;
}

/** The weights that really exist: { normal: [..], italic: [..] } (a variable font: every 100 in its range). */
export function faces(key, manifest) {
  if (BUILTIN_FONTS[key]) return { normal: [...BUILTIN_FONTS[key].normal], italic: [...BUILTIN_FONTS[key].italic] };
  const f = custom(manifest, key);
  const out = { normal: new Set(), italic: new Set() };
  for (const file of f?.files || []) {
    const [lo, hi] = file.weight || [400, 400];
    if (lo === hi) out[file.style === 'italic' ? 'italic' : 'normal'].add(lo);
    else for (let w = Math.ceil(lo / 100) * 100; w <= hi; w += 100) out[file.style === 'italic' ? 'italic' : 'normal'].add(w);
  }
  return { normal: [...out.normal].sort((a, b) => a - b), italic: [...out.italic].sort((a, b) => a - b) };
}

/** The real weight nearest to the one asked for. */
export function realWeight(key, manifest, italic, w) {
  const list = faces(key, manifest)[italic ? 'italic' : 'normal'];
  if (!list.length) return null;
  return list.reduce((a, b) => (Math.abs(b - w) < Math.abs(a - w) ? b : a));
}

export const weightName = (w) => ({ 100: 'Thin', 200: 'Extra light', 300: 'Light', 400: 'Regular', 500: 'Medium', 600: 'Semi bold', 700: 'Bold', 800: 'Extra bold', 900: 'Black' }[w] || String(w));

/** @font-face rules for the uploaded fonts used (all of them when keys is null). */
export function fontFaceCss(manifest, keys = null) {
  const r = [];
  for (const f of fontsOf(manifest)) {
    if (keys && !keys.has(f.id)) continue;
    if (!CUSTOM.test(f.id)) continue;
    for (const file of f.files || []) {
      const src = safeSrc(file.src); if (!src || !FORMAT[file.format]) continue;
      const [lo, hi] = (file.weight || []).map((n) => Math.max(1, Math.min(1000, Math.round(+n || 400))));
      r.push(`@font-face { font-family: "${f.id}"; src: url("${rootUrl(src)}") format("${FORMAT[file.format]}"); font-weight: ${lo === hi ? lo : `${lo} ${hi}`}; font-style: ${file.style === 'italic' ? 'italic' : 'normal'}; font-display: swap; }`);
    }
  }
  return r.join('\n');
}

/* Absolute, so the cached CSS (written on one page) still finds the files from pages in other folders. */
function rootUrl(p) { const rel = (document.body?.dataset.root || '') + p; try { return new URL(rel, location.href).href; } catch { return rel; } }

const num = (v, lo, hi) => (typeof v === 'number' && Number.isFinite(v) ? Math.min(hi, Math.max(lo, v)) : null);
const TRANSFORM = { none: 'none', upper: 'uppercase', lower: 'lowercase', title: 'capitalize' };

/** CSS declarations of one role that do not depend on the device. */
function roleDecl(role, manifest) {
  const d = [];
  const fam = isFontKey(role.family) ? fontStack(role.family, manifest) : null;
  if (fam) d.push(`font-family: ${fam}`);
  if (fam && !BUILTIN_FONTS[role.family]) d.push('font-synthesis: none');
  const italic = !!role.italic;
  if (role.italic) d.push('font-style: italic');
  const w = num(role.weight, 100, 900);
  if (w !== null) {
    const real = role.family ? realWeight(role.family, manifest, italic, w) : w;
    if (real !== null) d.push(`font-weight: ${real}`);
  }
  const line = num(role.line, 0.8, 3); if (line !== null) d.push(`line-height: ${line}`);
  const sp = num(role.spacing, -0.1, 1); if (sp !== null) d.push(`letter-spacing: ${sp}em`);
  if (TRANSFORM[role.transform]) d.push(`text-transform: ${TRANSFORM[role.transform]}`);
  return d;
}

/** All rules for a set of roles under one scope ("body:not(.admin-body)" or a page). */
function rolesCss(roles, scope, manifest) {
  const r = [];
  const sel = (k) => (SEL[k] ? SEL[k].split(',').map((s) => `${scope} ${s.trim()}`).join(', ') : scope);
  for (const [k] of ROLES) {
    const role = roles?.[k]; if (!role || typeof role !== 'object') continue;
    const decl = roleDecl(role, manifest);
    if (decl.length) r.push(`${sel(k)} { ${decl.join('; ')}; }`);
    for (const [dev, mq] of Object.entries(DEVICES)) {
      const out = [];
      if (k === 'headings') {
        const s = num(role.scale?.[dev], 0.5, 2);
        if (s !== null) for (const [h, step] of Object.entries(STEP)) out.push(`${scope} ${h} { font-size: calc(${step} * ${s}); }`);
      } else {
        const s = num(role.size?.[dev], 8, 120);
        if (s !== null) out.push(`${sel(k)} { font-size: ${s / 16}rem; }`);
      }
      if (out.length) r.push(mq ? `@media ${mq} { ${out.join(' ')} }` : out.join('\n'));
    }
  }
  return r;
}

/** Font keys used by a typography setting (to load only those faces). */
export function usedFonts(t, extra = []) {
  const keys = new Set(extra.filter((k) => CUSTOM.test(k || '')));
  const walk = (roles) => Object.values(roles || {}).forEach((r) => { if (CUSTOM.test(r?.family || '')) keys.add(r.family); });
  walk(t?.roles);
  Object.values(t?.pages || {}).forEach((p) => walk(p?.roles));
  return keys;
}

/** The whole typography stylesheet. page: only that page's overrides (all pages when omitted). */
export function typographyCss(t, manifest, { page = null } = {}) {
  if (!t || typeof t !== 'object') return '';
  const r = [fontFaceCss(manifest, usedFonts(t))];
  r.push(...rolesCss(t.roles, 'body:not(.admin-body)', manifest));
  for (const [p, v] of Object.entries(t.pages || {})) {
    if (!/^[a-z][a-z0-9-]{0,40}$/.test(p) || (page && p !== page)) continue;
    r.push(...rolesCss(v?.roles, `body[data-page="${p}"]`, manifest));
  }
  return r.filter(Boolean).join('\n');
}

// ------------------------------------------------------------- apply --
const CACHE = 'crdc-typo-css';
const STYLE_ID = 'typo-style';

function writeStyle(css) {
  let el = document.getElementById(STYLE_ID);
  if (!el) { el = document.createElement('style'); el.id = STYLE_ID; document.head.appendChild(el); }
  if (el.textContent !== css) el.textContent = css;
}

/** Early, before anything is fetched: the CSS this browser saw last time (no jump for returning visitors). */
export function applyCachedTypography() {
  if (document.body?.classList.contains('admin-body')) return;
  if (compared) return;
  try { const css = localStorage.getItem(CACHE); if (css) writeStyle(css); } catch { /* storage off */ }
}

function preload(manifest, t) {
  const page = document.body?.dataset.page;
  const want = new Map();
  for (const roles of [t?.roles, t?.pages?.[page]?.roles]) {
    for (const k of ['body', 'headings']) {
      const r = roles?.[k]; if (!r || !CUSTOM.test(r.family || '')) continue;
      want.set(r.family, r);
    }
  }
  for (const [key, r] of want) {
    const f = custom(manifest, key); if (!f) continue;
    const w = r.weight || 400; const st = r.italic ? 'italic' : 'normal';
    const file = (f.files || []).filter((x) => x.style === st && x.format === 'woff2').find((x) => x.weight[0] <= w && w <= x.weight[1]);
    const src = safeSrc(file?.src); if (!src || document.querySelector(`link[data-font-preload="${src}"]`)) continue;
    const l = document.createElement('link'); l.rel = 'preload'; l.as = 'font'; l.type = 'font/woff2'; l.crossOrigin = 'anonymous'; l.href = rootUrl(src); l.dataset.fontPreload = src;
    document.head.appendChild(l);
  }
}

/** Fetch the published typography and apply it (public and customer pages). */
export async function applyTypography(getSetting) {
  if (document.body?.classList.contains('admin-body')) return;
  if (previewing()) return;
  try {
    const [t, manifest] = await Promise.all([getSetting('typography'), getSetting('fonts')]);
    preload(manifest, t);
    const css = typographyCss(t, manifest, { page: document.body?.dataset.page || null });
    writeStyle(css);
    if (compared) return;   // an unapproved look is never remembered (before and after view)
    try { if (css) localStorage.setItem(CACHE, css); else localStorage.removeItem(CACHE); } catch { /* full */ }
  } catch (e) { console.warn('[crdc] typography', e.message); }
}

/** Uploaded fonts used by something else on the page (a homepage design): make sure their faces exist. */
const loaded = new Set();
export async function ensureFonts(keys, getSetting) {
  const want = [...keys].filter((k) => CUSTOM.test(k || '') && !loaded.has(k));
  if (!want.length) return null;
  const manifest = await getSetting('fonts');
  want.forEach((k) => loaded.add(k));
  const css = fontFaceCss(manifest, new Set(want));
  if (css) { const el = document.createElement('style'); el.dataset.fontFaces = want.join(' '); el.textContent = css; document.head.appendChild(el); }
  return manifest;
}

// ------------------------------------------------------------ preview --
/** In Admin → Fonts & typography the page runs in a frame (?typo-preview) and shows the settings being edited. */
function previewing() {
  return new URLSearchParams(location.search).has('typo-preview') && window.parent !== window;
}

export function typographyPreview() {
  if (!previewing()) return false;
  window.addEventListener('message', (e) => {
    if (e.origin !== location.origin || e.source !== window.parent || e.data?.type !== 'crdc-typo') return;
    writeStyle(typographyCss(e.data.typography, e.data.fonts, { page: document.body?.dataset.page || null }));
  });
  // Links and forms stay inside the preview.
  document.addEventListener('click', (e) => { if (e.target.closest('a, button, form')) e.preventDefault(); }, true);
  document.addEventListener('submit', (e) => e.preventDefault(), true);
  window.parent.postMessage({ type: 'crdc-typo-ready', page: document.body?.dataset.page || '' }, location.origin);
  return true;
}
