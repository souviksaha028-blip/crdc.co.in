// FILE #542 · Free-layout homepage sections: drawing elements and their per-device CSS (site and editor) · see docs/FILE-MAP.md
/* ==========================================================================
   CRDC — Free-layout sections (Homepage Design Studio, addendum section 2)

   A section of type 'canvas' holds elements placed anywhere: text, pictures,
   videos, slideshows, buttons and shapes. Each element has a box per device
   in % of the section ({x, y, w, h, z, hide}); the section has a height per
   device in px at that device's layout width (computer 1200, tablet 768,
   phone 390), so the whole layout scales with the screen like a picture:
   text sizes are in container units (cqw) and keep their place.

   Tablet: 'scale' = the computer layout scaled down, 'free' = its own boxes.
   Phone:  'stack' = one readable column in reading order (top to bottom,
           left to right on the computer layout), 'free' = its own boxes.
   So a freehand computer layout never makes the phone homepage unusable.

   Everything is drawn from plain, checked values (escaped text, checked
   colours and addresses); the server cleans every design (api/lib/Design.php).
   ========================================================================== */
import { esc, url } from './components.js';
import { isColor, safeUrl } from './design.js';
import { fontStack } from './typography.js';

export const REF = { d: 1200, t: 768, m: 390 };
export const DEV_LABEL = { d: 'Computer', t: 'Tablet', m: 'Phone' };
export const EL_TYPES = { text: 'Text', image: 'Picture', video: 'Video', slideshow: 'Slideshow', button: 'Button', shape: 'Shape' };
const MQ = { t: '(min-width: 701px) and (max-width: 1024px)', m: '(max-width: 700px)' };
const BUILTIN_FONT = { serif: 'var(--f-serif)', sans: 'var(--f-sans)', matra: 'var(--f-matra)' };
const TRANSFORM = { none: 'none', upper: 'uppercase', lower: 'lowercase', title: 'capitalize' };
const POS = /^(center|top|bottom|left|right|top left|top right|bottom left|bottom right|\d{1,3}(?:\.\d{1,2})?% \d{1,3}(?:\.\d{1,2})?%)$/;

const n = (v, lo, hi, def) => (typeof v === 'number' && Number.isFinite(v) ? Math.min(hi, Math.max(lo, v)) : def);
const col = (v) => (isColor(v) ? v.trim() : null);
const r2 = (v) => Math.round(v * 1000) / 1000;
const okHref = (h) => (typeof h === 'string' && (safeUrl(h) || /^(mailto:[^\s"'<>()\\]{3,200}|tel:\+?[0-9 ()-]{3,30}|#[a-z0-9_-]{1,60})$/i.test(h)) ? h : null);
const hrefOut = (h) => (/^(mailto:|tel:|#)/.test(h) ? h : url(h));

/** A position as two numbers from 0 to 1 (across, down). */
export function posXY(v) {
  const m = /^([\d.]+)% ([\d.]+)%$/.exec(v || ''); if (m) return [Math.min(1, m[1] / 100), Math.min(1, m[2] / 100)];
  const w = POS.test(v || '') ? v : ''; return [/left/.test(w) ? 0 : /right/.test(w) ? 1 : 0.5, /top/.test(w) ? 0 : /bottom/.test(w) ? 1 : 0.5];
}
/**
 * How one picture lies in its frame: the part in view (pos), its size in % (zoom, 100 = as the fit has it) and the fit.
 * It grows from the same point that the position names, so position and size work together like a picture moved by hand.
 * clip: nothing around the picture cuts it off (a single picture), so it cuts itself to its frame.
 */
export function placed({ pos, zoom, fit } = {}, { clip = false, radius = 0 } = {}) {
  const o = []; const z = n(zoom, 10, 600, 100) / 100; const at = POS.test(pos || '') ? pos : null;
  if (['cover', 'contain'].includes(fit)) o.push(`object-fit: ${fit}`);
  if (at) o.push(`object-position: ${at}`);
  if (z === 1) return clip && zoom === 100 ? [...o, 'scale: 1', 'clip-path: none'] : o;   // said to be its usual size: also where a larger screen has another one
  o.push(`transform-origin: ${at || 'center'}`, `scale: ${r2(z)}`, `--dc-z: ${r2(z)}`);
  if (clip && z > 1) { const [x, y] = posXY(at); const k = (1 - 1 / z) * 100; o.push(`clip-path: inset(${[y, 1 - x, 1 - y, x].map((v) => `${r2(v * k)}%`).join(' ')}${radius ? ` round ${r2(radius / z)}px` : ''})`); } else if (clip) o.push('clip-path: none');
  return o;
}

/** The layout a device actually uses: { mode: 'free'|'stack', boxDev, h } */
export function layoutFor(c, dev) {
  if (dev === 'd') return { mode: 'free', boxDev: 'd', h: c.h?.d || 600, ref: REF.d };
  if (dev === 't') return c.tablet === 'free' ? { mode: 'free', boxDev: 't', h: c.h?.t || Math.round((c.h?.d || 600) * 0.64), ref: REF.t } : { mode: 'free', boxDev: 'd', h: c.h?.d || 600, ref: REF.d };
  return c.mobile === 'free' ? { mode: 'free', boxDev: 'm', h: c.h?.m || 800, ref: REF.m } : { mode: 'stack', boxDev: 'd', h: c.h?.d || 600, ref: REF.d };
}

/** The box of an element on a device (falls back to the computer box). */
export const boxOf = (e, dev) => e.box?.[dev] || e.box?.d || { x: 0, y: 0, w: 20, h: 10, z: 1 };

/** Elements in reading order (the order of the phone column). */
export function readingOrder(els) {
  return [...els].sort((a, b) => { const A = boxOf(a, 'd'); const B = boxOf(b, 'd'); return Math.abs(A.y - B.y) > 2 ? A.y - B.y : A.x - B.x; });
}

function videoInner(e) {
  const src = safeUrl(e.src);
  if (!src) return '<div class="dc-empty">Video</div>';
  const yt = /^https:\/\/(?:www\.)?(?:youtube\.com\/watch\?v=|youtu\.be\/|youtube\.com\/shorts\/)([\w-]{6,20})/.exec(src);
  const vm = /^https:\/\/(?:www\.)?vimeo\.com\/(\d{3,15})/.exec(src);
  if (yt || vm) {
    const q = [];
    if (yt) { if (e.autoplay) q.push('autoplay=1', 'mute=1'); if (e.loop) q.push('loop=1', `playlist=${yt[1]}`); if (!e.controls) q.push('controls=0'); }
    else { if (e.autoplay) q.push('autoplay=1', 'muted=1'); if (e.loop) q.push('loop=1'); if (!e.controls) q.push('controls=0'); }
    const s = yt ? `https://www.youtube-nocookie.com/embed/${yt[1]}` : `https://player.vimeo.com/video/${vm[1]}`;
    return `<iframe src="${esc(s + (q.length ? `?${q.join('&')}` : ''))}" title="${esc(e.title || 'Video')}" loading="lazy" allow="autoplay; fullscreen; picture-in-picture" allowfullscreen></iframe>`;
  }
  return `<video src="${esc(url(src))}" ${safeUrl(e.poster) ? `poster="${esc(url(e.poster))}"` : ''} ${e.autoplay ? 'autoplay muted playsinline' : 'playsinline'} ${e.loop ? 'loop' : ''} ${e.muted ? 'muted' : ''} ${e.controls ? 'controls' : ''} preload="metadata" ${e.title ? `aria-label="${esc(e.title)}"` : ''}></video>`;
}

/*
 * How a slideshow changes pictures: [name, seconds it takes if none were chosen, the new picture, the old picture].
 * While they change, the picture with the higher zIndex lies on top. forth is 1, or -1 on the way back (the ‹ arrow).
 */
const FULL = 'calc(100% / var(--dc-z, 1))'; const BACK = 'calc(-100% / var(--dc-z, 1))';   // a picture made larger moves by its frame's width, not its own
const seen = { opacity: 1 }; const gone = { opacity: 0 };
const push2 = (axis) => (forth) => { const [a, b] = forth > 0 ? [FULL, BACK] : [BACK, FULL]; return [[{ ...seen, transform: `translate${axis}(${a})` }, { ...seen, transform: 'none' }], [{ ...seen, transform: 'none' }, { ...seen, transform: `translate${axis}(${b})` }]]; };
const over = (from, to) => [[{ ...seen, zIndex: 1, clipPath: from }, { ...seen, zIndex: 1, clipPath: to }], [seen, seen]];
export const CHANGES = {
  fade: ['Fade', 0.9, () => [[gone, seen], [seen, gone]]],
  through: ['Fade out, then fade in', 1.6, () => [[gone, { ...gone, offset: 0.5 }, seen], [seen, { ...gone, offset: 0.5 }, gone]]],
  blur: ['Soft blur', 1.4, () => [[{ ...gone, filter: 'blur(24px)' }, { ...seen, filter: 'blur(0)' }], [{ ...seen, filter: 'blur(0)' }, { ...gone, filter: 'blur(24px)' }]]],
  zoom: ['Fade with a slow zoom', 1.6, () => [[{ ...gone, transform: 'scale(1.15)' }, { ...seen, transform: 'none' }], [{ ...seen, transform: 'none' }, { ...gone, transform: 'scale(1.08)' }]]],
  slide: ['Slide sideways', 0.7, push2('X')],
  slide_up: ['Slide upwards', 0.7, push2('Y')],
  wipe: ['Uncover from the side', 1, (forth) => over(forth > 0 ? 'inset(0 0 0 100%)' : 'inset(0 100% 0 0)', 'inset(0 0 0 0)')],
  circle: ['Open from the middle', 1.1, () => over('circle(0% at 50% 50%)', 'circle(72% at 50% 50%)')],
  none: ['No effect', 0, null],
};
export const CHANGE_LIST = Object.entries(CHANGES).map(([k, [label]]) => [k, label]);
export const changeOf = (k) => (Object.hasOwn(CHANGES, k) ? k : 'fade');

function slidesInner(e) {
  const slides = (e.slides || []).map((s, k) => ({ ...s, k })).filter((s) => safeUrl(s.src));
  if (!slides.length) return '<div class="dc-empty">Slideshow</div>';
  return `<div class="dc-slides" data-dc-slides data-style="${changeOf(e.transition)}" data-change="${n(e.change, 0.1, 10, CHANGES[changeOf(e.transition)][1])}" data-interval="${n(e.interval, 2, 20, 5)}" data-autoplay="${e.autoplay === false ? '0' : '1'}" role="group" aria-roledescription="slideshow">
    <div class="dc-track">${slides.map((s, i) => `<img src="${esc(url(s.src))}" alt="${esc(s.alt || '')}" data-k="${s.k}" style="${placed(s).join('; ')}" ${i ? 'loading="lazy"' : ''} class="${i ? '' : 'is-on'}">`).join('')}</div>
    ${slides.length > 1 && e.arrows !== false ? '<button type="button" class="dc-prev" aria-label="Previous picture">‹</button><button type="button" class="dc-next" aria-label="Next picture">›</button>' : ''}
    ${slides.length > 1 && e.dots !== false ? `<div class="dc-dots">${slides.map((_, i) => `<button type="button" aria-label="Picture ${i + 1}" ${i ? '' : 'aria-current="true"'}></button>`).join('')}</div>` : ''}</div>`;
}

/** The HTML of one element. */
export function elementHTML(e) {
  let inner = '';
  switch (e.type) {
    case 'text': {
      const tag = ['p', 'h1', 'h2', 'h3', 'h4'].includes(e.tag) ? e.tag : 'p';
      inner = `<${tag} class="dc-txt">${esc(e.text || '').replace(/\n/g, '<br>')}</${tag}>`;
      break;
    }
    case 'image':
      inner = safeUrl(e.src) ? `<img src="${esc(url(e.src))}" alt="${esc(e.alt || '')}" loading="lazy">` : '<div class="dc-empty">Picture</div>';
      if (okHref(e.href) && safeUrl(e.src)) inner = `<a href="${esc(hrefOut(e.href))}" ${e.new_tab ? 'target="_blank" rel="noopener"' : ''}>${inner}</a>`;
      break;
    case 'video': inner = videoInner(e); break;
    case 'slideshow': inner = slidesInner(e); break;
    case 'button': {
      const cls = `btn dc-btn ${e.style === 'ghost' ? 'ghost' : e.style === 'gold' ? 'gold' : ''}`;
      inner = okHref(e.href) ? `<a class="${cls}" href="${esc(hrefOut(e.href))}" ${e.new_tab ? 'target="_blank" rel="noopener"' : ''}>${esc(e.label || '')}</a>` : `<span class="${cls}">${esc(e.label || '')}</span>`;
      break;
    }
    case 'shape':
      inner = okHref(e.href) ? `<a class="dc-shape-link" href="${esc(hrefOut(e.href))}" ${e.new_tab ? 'target="_blank" rel="noopener"' : ''} aria-label="Link"></a>` : '';
      break;
    default: return '';
  }
  return `<div class="dc-el dc-${e.type}" data-el="${esc(e.id)}">${inner}</div>`;
}

/** The inside of a free-layout section. */
export function canvasHTML(c) {
  return `<div class="dc-outer ${c.width === 'full' ? 'is-full' : ''}"><div class="dc" data-dc>${(c.elements || []).map(elementHTML).join('')}</div></div>`;
}

function fontFor(key, manifest) { return BUILTIN_FONT[key] || (key ? fontStack(key, manifest) : null); }

/** Element rules for one device (complete: they do not rely on another device's rules). */
function elementRules(c, dev, sc, manifest) {
  const L = layoutFor(c, dev);
  const r = [];
  if (L.mode === 'stack') {
    r.push(`${sc} .dc-outer { padding: 0 var(--gutter, 1.25rem); }`, `${sc} .dc { aspect-ratio: auto; height: auto; display: flex; flex-direction: column; gap: 1rem; padding: 1.5rem 0; container-type: normal; }`);
    readingOrder(c.elements || []).forEach((e, i) => {
      const b = boxOf(e, 'd'); const m = e.box?.m || {};
      const s = `${sc} [data-el="${e.id}"]`;
      const d = [`position: relative; left: auto; top: auto; width: 100%; height: auto; order: ${i}; z-index: auto`];
      if (m.hide) d.push('display: none');
      const ratio = r2((b.w * REF.d) / Math.max(1, b.h * L.h));
      if (['image', 'video', 'slideshow', 'shape'].includes(e.type)) d.push(`aspect-ratio: ${ratio}`);
      if (e.type === 'button') d.push('width: auto; align-self: flex-start');
      if (e.type === 'text') {
        const px = e.size?.m ?? Math.max(15, Math.round((e.size?.d ?? 18) * 0.62));
        r.push(`${s} .dc-txt { font-size: ${px}px; }`);
      }
      if (e.type === 'button') r.push(`${s} .dc-btn { font-size: ${e.size?.m ?? 12}px; }`);
      r.push(`${s} { ${d.join('; ')}; }`);
    });
    return r;
  }
  r.push(`${sc} .dc { display: block; padding: 0; aspect-ratio: ${L.ref} / ${L.h}; container-type: inline-size; }`);
  for (const e of c.elements || []) {
    const b = boxOf(e, L.boxDev);
    const s = `${sc} [data-el="${e.id}"]`;
    // Tablet using the computer layout can still hide an element just on tablets.
    const hide = dev === 't' && L.boxDev === 'd' && e.box?.t ? e.box.t.hide : b.hide;
    r.push(`${s} { position: absolute; left: ${r2(b.x)}%; top: ${r2(b.y)}%; width: ${r2(b.w)}%; height: ${r2(b.h)}%; z-index: ${n(b.z, 0, 999, 1)}; order: 0; aspect-ratio: auto; display: ${hide ? 'none' : 'flex'}; }`);
    const sizeDev = L.boxDev;
    if (e.type === 'text') {
      const px = e.size?.[sizeDev] ?? e.size?.d ?? 18;
      r.push(`${s} .dc-txt { font-size: ${r2((px / L.ref) * 100)}cqw; }`);
    }
    if (e.type === 'button') r.push(`${s} .dc-btn { font-size: ${r2(((e.size?.[sizeDev] ?? e.size?.d ?? 12) / L.ref) * 100)}cqw; }`);
  }
  return r;
}

/** Rules that are the same on every device (colours, fonts, fit…). */
function baseRules(c, sc, manifest) {
  const r = [];
  for (const e of c.elements || []) {
    const s = `${sc} [data-el="${e.id}"]`;
    const d = [];
    if (typeof e.opacity === 'number' && e.opacity < 100) d.push(`opacity: ${n(e.opacity, 0, 100, 100) / 100}`);
    if (e.type === 'text') {
      const t = [];
      const fam = fontFor(e.font, manifest); if (fam) t.push(`font-family: ${fam}`);
      if (e.font && !BUILTIN_FONT[e.font]) t.push('font-synthesis: none');
      if (e.weight) t.push(`font-weight: ${n(e.weight, 100, 900, 400)}`);
      t.push(`font-style: ${e.italic ? 'italic' : 'normal'}`);
      if (e.underline) t.push('text-decoration: underline');
      if (col(e.color)) t.push(`color: ${col(e.color)}`);
      t.push(`text-align: ${['left', 'center', 'right', 'justify'].includes(e.align) ? e.align : 'left'}`);
      if (typeof e.line === 'number') t.push(`line-height: ${n(e.line, 0.8, 3, 1.3)}`);
      if (typeof e.spacing === 'number') t.push(`letter-spacing: ${n(e.spacing, -0.1, 1, 0)}em`);
      if (TRANSFORM[e.transform]) t.push(`text-transform: ${TRANSFORM[e.transform]}`);
      r.push(`${s} .dc-txt { ${t.join('; ')}; }`);
      d.push(`justify-content: ${{ top: 'flex-start', middle: 'center', bottom: 'flex-end' }[e.valign] || 'flex-start'}`);
      if (col(e.bg)) d.push(`background: ${col(e.bg)}`);
      if (e.pad) d.push(`padding: ${n(e.pad, 0, 80, 0)}px`);
    }
    if (e.type === 'image') {
      r.push(`${s} img { object-fit: ${['cover', 'contain', 'fill'].includes(e.fit) ? e.fit : 'cover'}; object-position: ${POS.test(e.pos || '') ? e.pos : 'center'}; }`);
      if (e.radius) d.push(`border-radius: ${n(e.radius, 0, 50, 0)}%; overflow: hidden`);
    }
    if (e.type === 'video') r.push(`${s} video { object-fit: ${e.fit === 'contain' ? 'contain' : 'cover'}; }`);
    if (e.type === 'slideshow') {
      r.push(`${s} img { object-fit: ${e.fit === 'contain' ? 'contain' : 'cover'}; }`);
      if (e.radius) d.push(`border-radius: ${n(e.radius, 0, 50, 0)}%; overflow: hidden`);
    }
    if (e.type === 'button') {
      const fam = fontFor(e.font, manifest); if (fam) r.push(`${s} .dc-btn { font-family: ${fam}; }`);
    }
    if (e.type === 'shape') {
      if (col(e.fill)) d.push(`background: ${col(e.fill)}`);
      if (col(e.border) && e.border_w) d.push(`border: ${n(e.border_w, 0, 40, 0)}px solid ${col(e.border)}`);
      if (e.radius) d.push(`border-radius: ${n(e.radius, 0, 50, 0)}%`);
    }
    if (d.length) r.push(`${s} { ${d.join('; ')}; }`);
  }
  return r;
}

/**
 * CSS for one free-layout section. sc: the section's selector. device: draw only that device's layout,
 * without media queries (the editor); otherwise the computer layout plus tablet and phone overrides.
 */
export function canvasCss(c, sc, { device = null, manifest = null } = {}) {
  const r = baseRules(c, sc, manifest);
  if (device) return [...r, ...elementRules(c, device, sc, manifest)].join('\n');
  r.push(...elementRules(c, 'd', sc, manifest));
  for (const dev of ['t', 'm']) r.push(`@media ${MQ[dev]} {\n${elementRules(c, dev, sc, manifest).join('\n')}\n}`);
  return r.join('\n');
}

/** Uploaded fonts a free-layout section uses. */
export const canvasFonts = (c) => (c.elements || []).map((e) => e.font).filter((k) => /^cf-[0-9a-f]{8}$/.test(k || ''));

// ----------------------------------------------------------- slideshows --
const timers = new Set();
export function stopSlides() { timers.forEach(clearInterval); timers.clear(); }

/** Start the slideshows inside a box (a page or the editor). Visitors who ask for less motion get no automatic change. */
export function startSlides(root, { auto = true } = {}) {
  const still = matchMedia('(prefers-reduced-motion: reduce)').matches;
  root.querySelectorAll('[data-dc-slides]').forEach((box) => {
    if (box.dataset.started) return; box.dataset.started = '1';
    const imgs = [...box.querySelectorAll('.dc-track img')]; const dots = [...box.querySelectorAll('.dc-dots button')];
    if (imgs.length < 2) return;
    let i = 0;
    const every = (+box.dataset.interval || 5) * 1000; const frames = CHANGES[changeOf(box.dataset.style)][2];
    const show = (k, forth = 1) => {
      const was = imgs.findIndex((im) => im.classList.contains('is-on')); i = (k + imgs.length) % imgs.length; if (i === was) return;
      imgs.forEach((im, j) => { im.getAnimations().forEach((a) => a.cancel()); im.classList.toggle('is-on', j === i); });
      if (frames && !still && imgs[was]) {
        const time = { duration: Math.min((+box.dataset.change || 0.9) * 1000, every), easing: 'ease' }; const [come, go] = frames(forth);
        if (box.dataset.style === 'through') time.easing = 'linear';
        imgs[i].animate(come, time); imgs[was].animate(go, time);
      }
      imgs[(i + 1) % imgs.length].loading = 'eager';   // the next one is there when its turn comes
      dots.forEach((d, j) => (j === i ? d.setAttribute('aria-current', 'true') : d.removeAttribute('aria-current')));
    };
    const now = () => Math.max(0, imgs.findIndex((im) => im.classList.contains('is-on')));   // the studio may have shown another one
    imgs[1].loading = 'eager';
    box.addEventListener('dc-next', () => show(now() + 1));   // the studio's "See the change"
    box.querySelector('.dc-prev')?.addEventListener('click', (ev) => { ev.preventDefault(); show(now() - 1, -1); });
    box.querySelector('.dc-next')?.addEventListener('click', (ev) => { ev.preventDefault(); show(now() + 1); });
    dots.forEach((d, j) => d.addEventListener('click', (ev) => { ev.preventDefault(); show(j, j < now() ? -1 : 1); }));
    if (auto && !still && box.dataset.autoplay !== '0') {
      const t = setInterval(() => { if (!document.hidden && box.isConnected) show(i + 1); else if (!box.isConnected) { clearInterval(t); timers.delete(t); } }, every);
      timers.add(t);
    }
  });
}
