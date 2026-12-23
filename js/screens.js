// FILE #553 · Design Studio screens: settings per screen size, screen sizes the person adds, and sizes that follow the screen · see docs/FILE-MAP.md
/* ==========================================================================
   CRDC — One design on every screen (Design Studio upgrade, Phase 5)

   Every screen width belongs to one of three ranges: phones (up to 700 px), tablets (701 to 1024 px) and
   computers (from 1025 px). A design may add its own ranges inside these (design.screens), for example
   "Small laptop, 1025 to 1280 px".

     s        the computer's settings. The other screens follow them.
     t, m     what tablets and phones have of their own.
     x[id]    what an added screen range has of its own; it follows the range it lies in.

   Fluid: with s.fluid, every size in pixels grows and shrinks with the width of the screen. A number is
   exact at the width it belongs to (ref); in between it is that share of the screen, within limits.
   ========================================================================== */

export const BANDS = { d: [1025, Infinity], t: [701, 1024], m: [1, 700] };
/** The width at which the numbers of a range are exact (the studio's preview uses the same widths). */
export const REF = { d: 1366, t: 834, m: 390 };
/** A computer's sizes followed by a phone: they go on shrinking, more gently, so a large heading fits a small phone. */
const ON_PHONE = { ref: 710, lo: 0.42, hi: 0.6 };
const LIMIT = { d: [0.6, 1.3], t: [0.8, 1.25], m: [0.75, 1.6], x: [0.6, 1.6] };
export const MAX_SCREENS = 8;
export const bandOf = (w) => (w <= 700 ? 'm' : w <= 1024 ? 't' : 'd');

export const mqOf = ([a, b]) => `@media ${[a > 1 ? `(min-width: ${a}px)` : '', b < 9999 ? `(max-width: ${b}px)` : ''].filter(Boolean).join(' and ') || 'all'}`;
export const DEVICE_MQ = { d: mqOf(BANDS.d), t: mqOf(BANDS.t), m: mqOf(BANDS.m) };
/** Rules for one range of widths. dev: "d", "t", "m" or [from, to]. */
export const wrapMq = (dev, rules) => (rules.length ? [`${typeof dev === 'string' ? DEVICE_MQ[dev] : mqOf(dev)} {\n${rules.join('\n')}\n}`] : []);

const own = (o) => (o && typeof o === 'object' && !Array.isArray(o) ? o : {});
/** The screen ranges a design adds: [{ id, name, band, range: [from, to], ref }]. */
export function screensOf(d) {
  const out = [];
  for (const x of Array.isArray(d?.screens) ? d.screens : []) {
    if (!x || !/^x[a-z0-9]{2,10}$/.test(x.id || '') || !Number.isFinite(x.from) || out.some((y) => y.id === x.id) || out.length >= MAX_SCREENS) continue;
    const band = bandOf(x.from); const from = Math.max(1, Math.round(x.from));
    const to = Math.min(BANDS[band][1], Number.isFinite(x.to) ? Math.round(x.to) : Infinity); if (to < from) continue;
    out.push({ id: x.id, name: String(x.name || '').slice(0, 40), band, range: [from, to], ref: to === Infinity ? from : Math.round((from + to) / 2) });
  }
  return out;
}
/** The settings that hold at a width: an added range, or "d", "t", "m". */
export const screenAt = (d, w) => screensOf(d).find((x) => w >= x.range[0] && w <= x.range[1])?.id || bandOf(w);

// ------------------------------------------------------- what is followed --
/** Places and sizes made on a computer that never reach a phone: a phone keeps its own flow unless it gets its own. */
export const WIDE_ONLY = ['dx', 'dy', 'w', 'h', 'ml', 'mr', 'wp', 'minw', 'minh', 'span', 'self', 'kb', 'kr'];
/** One screen's settings over the ones it follows. phone: it follows a computer, so places and sizes are left out. */
function over(base, mine, phone) {
  const o = { ...base }; if (phone) for (const k of WIDE_ONLY) delete o[k];
  if ('w' in mine) delete o.wp; if ('wp' in mine) delete o.w;   // two ways to say the width: the screen's own wins
  if (['w', 'h', 'wp', 'minh'].some((k) => k in mine)) { delete o.kb; delete o.kr; }   // its own size: its own space after it
  if ('mb' in mine) delete o.kb; if ('mr' in mine) delete o.kr;
  if ('self' in mine) { delete o.ml; delete o.mr; } else if ('ml' in mine || 'mr' in mine) delete o.self;
  return { ...o, ...mine };
}
/**
 * What an element (or a section's box) has on every range that differs from the computer's:
 * [{ id, range, phone, style, own, unit: { key: whose unit } }]. e: { s, t, m, x }.
 */
export function perScreen(e, screens = []) {
  const s = own(e.s); const out = []; const has = (o) => Object.keys(o).some((k) => k !== 'hide');
  const real = (x) => { for (const k of ['kb', 'kr']) if (!(k in x.style)) delete x.unit[k]; return x; };   // left out by the screen's own size
  const units = (...list) => Object.assign({}, ...list.map(([id, o]) => Object.fromEntries(Object.keys(o).map((k) => [k, id]))));
  for (const dev of ['t', 'm']) { const o = own(e[dev]); if (has(o)) out.push(real({ id: dev, range: dev, phone: dev === 'm', style: over(s, o, dev === 'm'), own: o, unit: units(['d', s], [dev, o]) })); }
  for (const x of screens) {
    const o = own(e.x?.[x.id]); if (!has(o)) continue;
    const mid = x.band === 'd' ? {} : own(e[x.band]);
    out.push(real({ id: x.id, range: x.range, phone: x.band === 'm', style: over(over(s, mid, x.band === 'm'), o, false), own: { ...mid, ...o }, unit: units(['d', s], [x.band, mid], [x.id, o]) }));
  }
  return out;
}
/** What one screen follows (shown in the studio as "same as …"): the settings without its own. */
export function followedBy(e, id, screens = []) {
  const s = own(e?.s); if (id === 'd') return {};
  if (id === 't') return s;
  if (id === 'm') return over(s, {}, true);
  const x = screens.find((y) => y.id === id); if (!x) return s;
  return x.band === 'd' ? s : over(s, own(e?.[x.band]), x.band === 'm');
}

// ------------------------------------------------------------- hidden --
/** The widths on which something is hidden: a list of [from, to]. */
export function hiddenRanges(e, screens = []) {
  const base = !!e.s?.hide; const flag = { d: base, t: e.t?.hide ?? base, m: e.m?.hide ?? base };
  const edges = new Set([1, 701, 1025]);
  for (const x of screens) { edges.add(x.range[0]); if (x.range[1] < 9999) edges.add(x.range[1] + 1); }
  const cut = [...edges].sort((a, b) => a - b); const out = [];
  cut.forEach((a, i) => {
    const to = i + 1 < cut.length ? cut[i + 1] - 1 : Infinity;
    const x = screens.find((y) => a >= y.range[0] && a <= y.range[1]);
    const off = (x && typeof e.x?.[x.id]?.hide === 'boolean') ? e.x[x.id].hide : flag[bandOf(a)];
    if (!off) return;
    if (out.length && out.at(-1)[1] === a - 1) out.at(-1)[1] = to; else out.push([a, to]);
  });
  return out;
}

// -------------------------------------------------------------- fluid --
const limitOf = (id) => LIMIT[id] || LIMIT.x;
/** How many real pixels one design pixel of a range is, at a screen width. */
export function unitAt(id, width, screens = []) {
  if (id === 'd' && bandOf(width) === 'm') return Math.min(ON_PHONE.hi, Math.max(ON_PHONE.lo, width / ON_PHONE.ref));
  const ref = REF[id] || screens.find((x) => x.id === id)?.ref || REF.d; const [lo, hi] = limitOf(id);
  return Math.min(hi, Math.max(lo, width / ref));
}
/** The units as CSS variables. */
export const unitRule = (screens = []) => `#main { ${[...Object.entries(REF), ...screens.map((x) => [x.id, x.ref])].map(([id, ref]) => `--du-${id}: clamp(${limitOf(id)[0]}px, calc(100vw / ${ref}), ${limitOf(id)[1]}px)`).join('; ')}; }
${DEVICE_MQ.m} { #main { --du-d: clamp(${ON_PHONE.lo}px, calc(100vw / ${ON_PHONE.ref}), ${ON_PHONE.hi}px); } }`;
const KEYS = { 'font-size': ['size'], translate: ['dx', 'dy'], width: ['w'], height: ['h'], padding: ['pad'], 'margin-top': ['mt'], 'margin-right': ['kr', 'mr'], 'margin-bottom': ['kb', 'mb'], 'margin-left': ['ml'],
  'padding-top': ['pt'], 'padding-right': ['pr'], 'padding-bottom': ['pb'], 'padding-left': ['pl'], 'min-width': ['minw'], 'max-width': ['maxw'], 'min-height': ['minh'], 'max-height': ['maxh'], 'border-radius': ['radius'], gap: ['gap'] };
/** Turns "margin-top: 40px" into a size that follows the screen. unit: whose unit each setting has. Small text keeps its size, so it stays readable. */
export function fluidDecl(list, unit = {}) {
  return list.map((d) => {
    const i = d.indexOf(':'); const p = d.slice(0, i); const ks = KEYS[p]; if (!ks || !d.includes('px')) return d;
    let n = 0;
    return `${p}:${d.slice(i + 1).replace(/(-?\d+(?:\.\d+)?)px/g, (m, v) => {
      const u = (p.startsWith('margin-') ? unit[ks.find((k) => unit[k])] : unit[ks[Math.min(n++, ks.length - 1)]]) || 'd'; v = +v;
      if (!v) return '0px';
      if (p === 'font-size') return v <= 18 ? m : `max(18px, calc(var(--du-${u}) * ${v}))`;
      return `calc(var(--du-${u}) * ${v})`;
    })}`;
  });
}
