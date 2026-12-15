// FILE #734 · Full colour picker (hue, saturation, brightness, HEX, RGB, HSL, opacity, palettes, recent colours) · see docs/FILE-MAP.md
/* ==========================================================================
   CRDC Admin — Colour picker

   openColorPicker(anchor, value, { palettes, onChange, onSavePalette })
     resolves to the chosen colour ('#rrggbb' or '#rrggbbaa'), '' for
     "no colour", or null when closed without choosing.
   onChange(colour) is called while the person drags, for live preview.
   Recently used colours are kept in this browser (localStorage).
   ========================================================================== */
import { esc } from '../components.js';

const RECENT = 'crdc-recent-colours';
export const recentColours = () => { try { return JSON.parse(localStorage.getItem(RECENT) || '[]').filter((c) => typeof c === 'string').slice(0, 16); } catch { return []; } };
export function rememberColour(c) {
  if (!c) return;
  const list = [c, ...recentColours().filter((x) => x !== c)].slice(0, 16);
  try { localStorage.setItem(RECENT, JSON.stringify(list)); } catch { /* private mode */ }
}

// ------------------------------------------------------------ conversions --
const clamp = (v, lo, hi) => Math.min(hi, Math.max(lo, v));
const hex2 = (n) => Math.round(clamp(n, 0, 255)).toString(16).padStart(2, '0');

/** Any CSS colour this picker writes or the design accepts -> {r,g,b,a} (0-255, a 0-1), or null. */
export function parseColour(s) {
  s = String(s || '').trim().toLowerCase();
  if (s === 'transparent') return { r: 0, g: 0, b: 0, a: 0 };
  let m = /^#([0-9a-f]{3,8})$/.exec(s);
  if (m) {
    let h = m[1];
    if (h.length === 3 || h.length === 4) h = [...h].map((c) => c + c).join('');
    if (h.length !== 6 && h.length !== 8) return null;
    return { r: parseInt(h.slice(0, 2), 16), g: parseInt(h.slice(2, 4), 16), b: parseInt(h.slice(4, 6), 16), a: h.length === 8 ? parseInt(h.slice(6, 8), 16) / 255 : 1 };
  }
  const alpha = (x) => (x === undefined ? 1 : x.endsWith('%') ? parseFloat(x) / 100 : parseFloat(x));
  m = /^rgba?\(\s*([\d.]+)(%?)\s*,\s*([\d.]+)(%?)\s*,\s*([\d.]+)(%?)\s*(?:[,/]\s*([\d.]+%?)\s*)?\)$/.exec(s);
  if (m) { const v = (x, p) => (p ? parseFloat(x) * 2.55 : parseFloat(x)); return { r: v(m[1], m[2]), g: v(m[3], m[4]), b: v(m[5], m[6]), a: clamp(alpha(m[7]), 0, 1) }; }
  m = /^hsla?\(\s*([\d.]+)(?:deg)?\s*,\s*([\d.]+)%\s*,\s*([\d.]+)%\s*(?:[,/]\s*([\d.]+%?)\s*)?\)$/.exec(s);
  if (m) return { ...hslToRgb(+m[1], +m[2], +m[3]), a: clamp(alpha(m[4]), 0, 1) };
  return null;
}
export const toHex = ({ r, g, b, a = 1 }) => `#${hex2(r)}${hex2(g)}${hex2(b)}${a < 1 ? hex2(a * 255) : ''}`;

function rgbToHsv({ r, g, b }) {
  r /= 255; g /= 255; b /= 255;
  const max = Math.max(r, g, b); const min = Math.min(r, g, b); const d = max - min;
  let h = 0;
  if (d) h = max === r ? ((g - b) / d) % 6 : max === g ? (b - r) / d + 2 : (r - g) / d + 4;
  return { h: (h * 60 + 360) % 360, s: max ? d / max : 0, v: max };
}
function hsvToRgb(h, s, v) {
  const f = (n) => { const k = (n + h / 60) % 6; return v - v * s * Math.max(0, Math.min(k, 4 - k, 1)); };
  return { r: f(5) * 255, g: f(3) * 255, b: f(1) * 255 };
}
function rgbToHsl({ r, g, b }) {
  r /= 255; g /= 255; b /= 255;
  const max = Math.max(r, g, b); const min = Math.min(r, g, b); const l = (max + min) / 2; const d = max - min;
  let h = 0; const s = d ? d / (1 - Math.abs(2 * l - 1)) : 0;
  if (d) h = max === r ? ((g - b) / d) % 6 : max === g ? (b - r) / d + 2 : (r - g) / d + 4;
  return { h: Math.round((h * 60 + 360) % 360), s: Math.round(s * 100), l: Math.round(l * 100) };
}
function hslToRgb(h, s, l) {
  s /= 100; l /= 100;
  const k = (n) => (n + h / 30) % 12; const a = s * Math.min(l, 1 - l);
  const f = (n) => l - a * Math.max(-1, Math.min(k(n) - 3, 9 - k(n), 1));
  return { r: f(0) * 255, g: f(8) * 255, b: f(4) * 255 };
}
/** Relative luminance contrast ratio of two colours (WCAG). */
export function contrast(a, b) {
  const L = (c) => { const x = [c.r, c.g, c.b].map((v) => { v /= 255; return v <= 0.03928 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4; }); return 0.2126 * x[0] + 0.7152 * x[1] + 0.0722 * x[2]; };
  const p = parseColour(a); const q = parseColour(b); if (!p || !q) return null;
  const [x, y] = [L(p), L(q)].sort((m, n) => n - m);
  return (x + 0.05) / (y + 0.05);
}

// ------------------------------------------------------------- the panel --
const chip = (c, attr) => `<button type="button" class="cp-swatch" style="--c:${esc(c)}" ${attr}="${esc(c)}" title="${esc(c)}" aria-label="${esc(c)}"></button>`;

export function openColorPicker(anchor, value, { palettes = [], onChange, onSavePalette, allowNone = true } = {}) {
  document.querySelector('.cp-pop')?.remove();
  const start = parseColour(value) || { r: 176, g: 147, b: 90, a: 1 };
  let hsv = rgbToHsv(start); let a = start.a;
  const pop = document.createElement('div');
  pop.className = 'cp-pop'; pop.setAttribute('role', 'dialog'); pop.setAttribute('aria-label', 'Colour picker');
  pop.innerHTML = `
    <div class="cp-sv" data-sv tabindex="0" aria-label="Saturation and brightness: use the arrow keys"><span class="cp-dot" data-dot></span></div>
    <label class="cp-row"><span>Hue</span><input type="range" min="0" max="360" step="1" data-hue class="cp-hue"></label>
    <label class="cp-row"><span>Opacity</span><input type="range" min="0" max="100" step="1" data-alpha class="cp-alpha"></label>
    <div class="cp-now"><span class="cp-big" data-big></span>
      <label>HEX <input data-hex maxlength="9" spellcheck="false"></label>
      ${'EyeDropper' in window ? '<button type="button" class="btn small ghost" data-eye title="Pick a colour from the screen">Pick</button>' : ''}</div>
    <div class="cp-nums">
      <label>R <input type="number" min="0" max="255" data-rgb="r"></label><label>G <input type="number" min="0" max="255" data-rgb="g"></label><label>B <input type="number" min="0" max="255" data-rgb="b"></label>
      <label>H <input type="number" min="0" max="360" data-hsl="h"></label><label>S% <input type="number" min="0" max="100" data-hsl="s"></label><label>L% <input type="number" min="0" max="100" data-hsl="l"></label>
      <label>A% <input type="number" min="0" max="100" data-a></label></div>
    <div data-lists></div>
    <div class="cp-foot">${allowNone ? '<button type="button" class="btn small ghost" data-none>No colour</button>' : ''}
      ${onSavePalette ? '<button type="button" class="btn small ghost" data-savepal>Add to palette</button>' : ''}
      <button type="button" class="btn small ghost" data-cancel>Cancel</button><button type="button" class="btn small" data-ok>Use colour</button></div>`;
  document.body.appendChild(pop);
  const q = (s) => pop.querySelector(s);
  const lists = () => {
    const rec = recentColours();
    q('[data-lists]').innerHTML = `${palettes.map((p, i) => `<div class="cp-list"><span class="small muted">${esc(p.name)}</span><div>${p.colors.map((c) => chip(c, 'data-pick')).join('')}</div></div>`).join('')}
      ${rec.length ? `<div class="cp-list"><span class="small muted">Recently used</span><div>${rec.map((c) => chip(c, 'data-pick')).join('')}</div></div>` : ''}`;
  };
  lists();

  const rgb = () => ({ ...hsvToRgb(hsv.h, hsv.s, hsv.v), a });
  const draw = (skip, silent = false) => {
    const c = rgb(); const hex = toHex(c); const hsl = rgbToHsl(c);
    const sv = q('[data-sv]');
    sv.style.setProperty('--h', hsv.h);
    q('[data-dot]').style.left = `${hsv.s * 100}%`; q('[data-dot]').style.top = `${(1 - hsv.v) * 100}%`;
    q('[data-hue]').value = Math.round(hsv.h);
    q('[data-alpha]').value = Math.round(a * 100);
    q('[data-alpha]').style.setProperty('--c', toHex({ ...c, a: 1 }));
    q('[data-big]').style.setProperty('--c', hex);
    if (skip !== 'hex') q('[data-hex]').value = hex;
    if (skip !== 'rgb') for (const k of ['r', 'g', 'b']) q(`[data-rgb=${k}]`).value = Math.round(c[k]);
    if (skip !== 'hsl') for (const k of ['h', 's', 'l']) q(`[data-hsl=${k}]`).value = hsl[k];
    if (skip !== 'a') q('[data-a]').value = Math.round(a * 100);
    if (!silent) onChange?.(hex);
  };
  const set = (c, skip) => { const h = rgbToHsv(c); if (h.s > 0 && h.v > 0) hsv = h; else hsv = { ...h, h: hsv.h }; if (c.a !== undefined) a = c.a; draw(skip); };

  // place next to the anchor, inside the window
  const place = () => {
    const r = anchor.getBoundingClientRect(); const w = pop.offsetWidth; const h = pop.offsetHeight;
    pop.style.left = `${clamp(r.left, 8, innerWidth - w - 8)}px`;
    pop.style.top = `${r.bottom + h + 8 < innerHeight ? r.bottom + 6 : clamp(r.top - h - 6, 8, innerHeight - h - 8)}px`;
  };
  place(); draw(undefined, true);

  const sv = q('[data-sv]');
  const svAt = (e) => { const r = sv.getBoundingClientRect(); hsv = { ...hsv, s: clamp((e.clientX - r.left) / r.width, 0, 1), v: clamp(1 - (e.clientY - r.top) / r.height, 0, 1) }; draw(); };
  sv.addEventListener('pointerdown', (e) => { sv.setPointerCapture(e.pointerId); svAt(e); const mv = (ev) => svAt(ev); sv.addEventListener('pointermove', mv); sv.addEventListener('pointerup', () => sv.removeEventListener('pointermove', mv), { once: true }); });
  sv.addEventListener('keydown', (e) => {
    const d = e.shiftKey ? 0.1 : 0.02;
    const k = { ArrowLeft: ['s', -d], ArrowRight: ['s', d], ArrowUp: ['v', d], ArrowDown: ['v', -d] }[e.key];
    if (k) { e.preventDefault(); hsv = { ...hsv, [k[0]]: clamp(hsv[k[0]] + k[1], 0, 1) }; draw(); }
  });
  q('[data-hue]').addEventListener('input', (e) => { hsv = { ...hsv, h: +e.target.value }; draw(); });
  q('[data-alpha]').addEventListener('input', (e) => { a = +e.target.value / 100; draw(); });
  q('[data-hex]').addEventListener('input', (e) => { const c = parseColour(e.target.value.startsWith('#') ? e.target.value : '#' + e.target.value); if (c) set(c, 'hex'); });
  pop.querySelectorAll('[data-rgb]').forEach((i) => i.addEventListener('input', () => {
    const c = Object.fromEntries(['r', 'g', 'b'].map((k) => [k, clamp(+q(`[data-rgb=${k}]`).value || 0, 0, 255)])); set({ ...c, a }, 'rgb');
  }));
  pop.querySelectorAll('[data-hsl]').forEach((i) => i.addEventListener('input', () => {
    set({ ...hslToRgb(clamp(+q('[data-hsl=h]').value || 0, 0, 360), clamp(+q('[data-hsl=s]').value || 0, 0, 100), clamp(+q('[data-hsl=l]').value || 0, 0, 100)), a }, 'hsl');
  }));
  q('[data-a]').addEventListener('input', (e) => { a = clamp(+e.target.value || 0, 0, 100) / 100; draw('a'); });

  return new Promise((resolve) => {
    const close = (v) => { pop.remove(); document.removeEventListener('pointerdown', outside, true); document.removeEventListener('keydown', esc_, true); if (v) rememberColour(v); resolve(v); };
    const outside = (e) => { if (!pop.contains(e.target) && e.target !== anchor && !anchor.contains(e.target)) close(null); };
    const esc_ = (e) => { if (e.key === 'Escape') { e.stopPropagation(); close(null); } };
    setTimeout(() => document.addEventListener('pointerdown', outside, true));
    document.addEventListener('keydown', esc_, true);
    pop.addEventListener('click', async (e) => {
      const p = e.target.closest('[data-pick]'); if (p) { const c = parseColour(p.dataset.pick); if (c) set(c); return; }
      if (e.target.closest('[data-ok]')) return close(toHex(rgb()));
      if (e.target.closest('[data-cancel]')) return close(null);
      if (e.target.closest('[data-none]')) return close('');
      if (e.target.closest('[data-savepal]')) { onSavePalette(toHex(rgb())); rememberColour(toHex(rgb())); lists(); return; }
      if (e.target.closest('[data-eye]')) {
        try { const r = await new window.EyeDropper().open(); const c = parseColour(r.sRGBHex); if (c) set({ ...c, a }); } catch { /* cancelled */ }
      }
    });
  });
}
