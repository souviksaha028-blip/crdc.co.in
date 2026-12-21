// FILE #611 · Student post homepage card: renderer, layout editor and the homepage carousel · see docs/FILE-MAP.md
/* ==========================================================================
   CRDC — Student post homepage card

   One student post drawn as a slide: a background (a CRDC colour, a colour
   the student picked, or one of their own pictures), the words on one side
   and the artwork on the other.
     - slideHTML(): the card (homepage carousel, studio preview, admin preview)
     - layoutEditor(): the design controls with a live preview. Students aged
       18 and over use it in My Studio; the administrator uses it to correct a
       post and to set CRDC's template (used for students under 18).
     - carousel(): the homepage "Student Collaborations" slideshow, one post
       every 3 seconds, newest first, swipe and arrows, pauses on hover/focus.
   The server checks every design again (api/lib/Students.php layoutClean).
   ========================================================================== */
import { $, $$, esc, url, thumb } from './components.js';

/** CRDC's backgrounds (the same names as Students::BG_PRESETS) and the text colour that reads on them. */
export const PRESETS = {
  midnight: ['Midnight', 'linear-gradient(135deg,#15171d,#262a33)', 'light'],
  lapis: ['Lapis', 'linear-gradient(135deg,#1c3366,#2c4f8f)', 'light'],
  ivory: ['Ivory', 'linear-gradient(135deg,#f7f2e7,#ece3d0)', 'dark'],
  parchment: ['Parchment', 'linear-gradient(135deg,#eadcc0,#d9c6a0)', 'dark'],
  marble: ['Marble', 'linear-gradient(135deg,#f1f1ef,#d9d9d6 55%,#efefec)', 'dark'],
  ochre: ['Ochre', 'linear-gradient(135deg,#c9932f,#a8741c)', 'dark'],
  terracotta: ['Terracotta', 'linear-gradient(135deg,#a9532f,#7f3a1f)', 'light'],
  graphite: ['Graphite', 'linear-gradient(135deg,#34363b,#1f2024)', 'light'],
};
export const DEFAULT_LAYOUT = { bg: { kind: 'preset', value: 'midnight' }, info: 'left', valign: 'center', text: 'light', fit: 'contain', scale: 90 };
const KINDS = { artwork: 'Artwork', project: 'Project', research: 'Research', writing: 'Writing', process: 'Process' };

let cssP = null;
/** The card's stylesheet (loaded once, wherever a card is shown). */
export function loadCardCss() {
  if (!cssP) cssP = new Promise((res) => {
    const l = document.createElement('link'); l.rel = 'stylesheet'; l.href = new URL('../css/studentcard.css', import.meta.url).href;
    l.onload = res; l.onerror = res; document.head.appendChild(l);
  });
  return cssP;
}

/** A design with every value checked (unknown values fall back to CRDC's default). */
export function cleanLayout(l) {
  const d = DEFAULT_LAYOUT; l = l && typeof l === 'object' ? l : {};
  const bg = l.bg && typeof l.bg === 'object' ? l.bg : {};
  let kind = ['preset', 'color', 'image'].includes(bg.kind) ? bg.kind : 'preset';
  let value = String(bg.value || '');
  if (kind === 'preset' && !PRESETS[value]) value = 'midnight';
  if (kind === 'color' && !/^#[0-9a-f]{6}$/i.test(value)) { kind = 'preset'; value = 'midnight'; }
  if (kind === 'image' && (!value || /[\s"'()<>\\`]/.test(value))) { kind = 'preset'; value = 'midnight'; }
  const pick = (k, ok) => (ok.includes(l[k]) ? l[k] : d[k]);
  const scale = Math.max(50, Math.min(100, Number.isFinite(+l.scale) ? Math.round(+l.scale) : d.scale));
  return { bg: { kind, value }, info: pick('info', ['left', 'right']), valign: pick('valign', ['top', 'center', 'bottom']), text: pick('text', ['light', 'dark']), fit: pick('fit', ['contain', 'cover']), scale };
}

function bgStyle(l) {
  if (l.bg.kind === 'color') return `background:${l.bg.value}`;
  if (l.bg.kind === 'image') return `background:#222 url("${url(l.bg.value)}") center/cover no-repeat`;
  return `background:${PRESETS[l.bg.value][1]}`;
}

/**
 * One post as a homepage card. post: { title, kind, discipline, summary, cover, media, student: { display_name } }.
 * opts.href: where the card links (none: a plain preview); opts.name: the student's name when post.student is missing.
 */
export function slideHTML(post, layout, { href = '', name = '', label = 'Student collaboration', tabindex = null } = {}) {
  const l = cleanLayout(layout);
  const img = post.cover || post.media?.[0]?.src || '';
  const who = post.student?.display_name || name;
  const meta = [label, KINDS[post.kind] || '', post.discipline || ''].filter(Boolean).join(' · ');
  const tag = href ? 'a' : 'div';
  return `<${tag} class="sc sc-info-${l.info} sc-v-${l.valign} sc-text-${l.text} sc-bg-${l.bg.kind}" ${href ? `href="${esc(href)}"` : ''} ${tabindex !== null ? `tabindex="${tabindex}"` : ''} style="--sc-scale:${l.scale}%">
    <div class="sc-bg" style='${bgStyle(l).replace(/'/g, '&#39;')}' aria-hidden="true"></div>
    <div class="sc-art">${img ? `<img src="${esc(thumb(img))}" alt="${esc(post.title || '')}" style="object-fit:${l.fit}" loading="lazy" draggable="false">` : '<span class="sc-noimg">Choose a cover picture</span>'}</div>
    <div class="sc-info"><p class="sc-meta">${esc(meta)}</p><h3 class="sc-title">${esc(post.title || 'Title of the work')}</h3>
      ${who ? `<p class="sc-by">by ${esc(who)}</p>` : ''}${post.summary ? `<p class="sc-sum">${esc(post.summary)}</p>` : ''}
      ${href ? '<span class="sc-more">View the student’s page <span aria-hidden="true">→</span></span>' : ''}</div></${tag}>`;
}

/* ------------------------------------------------------------ editor --- */
const seg = (name, cur, opts) => `<div class="sc-seg" role="radiogroup">${opts.map(([v, l]) => `<button type="button" role="radio" aria-checked="${v === cur}" data-set="${name}" data-v="${v}" class="${v === cur ? 'is-on' : ''}">${esc(l)}</button>`).join('')}</div>`;

/**
 * Design controls with a live preview, drawn into el.
 *   layout: the design to start from; template: CRDC's template (for "Use CRDC's design");
 *   getPost(): the post as it is now (title, cover…), read on every redraw;
 *   images(): pictures that may be the background; upload(): async, returns a picture address or null.
 * Returns { get(), refresh() }.
 */
export function layoutEditor(el, { layout, template = DEFAULT_LAYOUT, getPost, name = '', images = () => [], upload = null, onChange = () => {} }) {
  loadCardCss();
  let l = cleanLayout(layout || template);
  const draw = () => {
    const pics = [...new Set(images().filter(Boolean))];
    el.innerHTML = `<div class="sc-editor">
      <div class="sc-preview">${slideHTML(getPost(), l, { name })}</div>
      <div class="sc-controls">
        <div class="sc-row"><span class="label">Background</span>${seg('bgkind', l.bg.kind, [['preset', 'CRDC colours'], ['color', 'My colour'], ['image', 'A picture']])}</div>
        ${l.bg.kind === 'preset' ? `<div class="sc-swatches">${Object.entries(PRESETS).map(([k, [lab, g]]) => `<button type="button" class="sc-swatch ${l.bg.value === k ? 'is-on' : ''}" data-preset="${k}" style="background:${g}" title="${esc(lab)}" aria-label="${esc(lab)}" aria-pressed="${l.bg.value === k}"></button>`).join('')}</div>` : ''}
        ${l.bg.kind === 'color' ? `<label class="sc-row small">Colour <input type="color" data-color value="${esc(l.bg.value)}"></label>` : ''}
        ${l.bg.kind === 'image' ? `<div class="sc-pics">${pics.map((p) => `<button type="button" class="sc-pic ${l.bg.value === p ? 'is-on' : ''}" data-pic="${esc(p)}" aria-pressed="${l.bg.value === p}"><img src="${esc(thumb(p))}" alt=""></button>`).join('') || '<span class="small muted">Add a cover or more pictures to the work first.</span>'}
          ${upload ? '<button type="button" class="btn small ghost" data-upload>Upload a picture</button>' : ''}</div>` : ''}
        <div class="sc-row"><span class="label">Words on the</span>${seg('info', l.info, [['left', 'Left'], ['right', 'Right']])}</div>
        <div class="sc-row"><span class="label">Words placed</span>${seg('valign', l.valign, [['top', 'Top'], ['center', 'Middle'], ['bottom', 'Bottom']])}</div>
        <div class="sc-row"><span class="label">Text colour</span>${seg('text', l.text, [['light', 'Light'], ['dark', 'Dark']])}</div>
        <div class="sc-row"><span class="label">Artwork</span>${seg('fit', l.fit, [['contain', 'Show all of it'], ['cover', 'Fill the space']])}</div>
        <label class="sc-row"><span class="label">Artwork size</span><input type="range" min="50" max="100" step="5" value="${l.scale}" data-scale aria-label="Artwork size"><span class="small" data-scale-v>${l.scale}%</span></label>
        <button type="button" class="link small" data-template>Use CRDC’s design</button>
      </div></div>`;
  };
  const changed = () => { draw(); onChange(l); };
  el.addEventListener('click', async (e) => {
    const b = e.target.closest('button'); if (!b || !el.contains(b)) return;
    if (b.dataset.set === 'bgkind') {
      const k = b.dataset.v; if (k === l.bg.kind) return;
      if (k === 'preset') l.bg = { kind: 'preset', value: 'midnight' };
      if (k === 'color') l.bg = { kind: 'color', value: '#3b2f2a' };
      if (k === 'image') { const p = images().filter(Boolean)[0]; l.bg = p ? { kind: 'image', value: p } : { kind: 'image', value: '' }; }
      if (l.bg.kind === 'image' && !l.bg.value) { draw(); $$('[data-set="bgkind"]', el).forEach((x) => { x.classList.toggle('is-on', x.dataset.v === 'image'); }); return; }
      return changed();
    }
    if (b.dataset.set) { l[b.dataset.set] = b.dataset.v; return changed(); }
    if (b.dataset.preset) { l.bg = { kind: 'preset', value: b.dataset.preset }; l.text = PRESETS[b.dataset.preset][2]; return changed(); }
    if (b.dataset.pic) { l.bg = { kind: 'image', value: b.dataset.pic }; l.text = 'light'; return changed(); }
    if (b.hasAttribute('data-template')) { l = cleanLayout(template); return changed(); }
    if (b.hasAttribute('data-upload') && upload) {
      const u = await upload(); if (u) { l.bg = { kind: 'image', value: u }; l.text = 'light'; changed(); }
    }
  });
  el.addEventListener('input', (e) => {
    if (e.target.matches('[data-color]')) { l.bg = { kind: 'color', value: e.target.value }; $('.sc-preview', el).innerHTML = slideHTML(getPost(), l, { name }); onChange(l); }
    if (e.target.matches('[data-scale]')) { l.scale = +e.target.value; $('[data-scale-v]', el).textContent = l.scale + '%'; $('.sc-preview', el).innerHTML = slideHTML(getPost(), l, { name }); onChange(l); }
  });
  draw();
  return {
    get: () => (l.bg.kind === 'image' && !l.bg.value ? { ...l, bg: { kind: 'preset', value: 'midnight' } } : { ...l, bg: { ...l.bg } }),
    refresh: () => { const p = $('.sc-preview', el); if (p) p.innerHTML = slideHTML(getPost(), l, { name }); },
  };
}

/** A card shown as a picture of how the post will look (no controls). */
export function previewHTML(post, layout, name = '') {
  loadCardCss();
  return `<div class="sc-preview">${slideHTML(post, layout, { name })}</div>`;
}

/* ---------------------------------------------------------- carousel --- */
const SECONDS = 3;

/**
 * The homepage slideshow. posts: from students public_list (newest first, each with .layout and .student).
 * Returns a stop() function.
 */
export function carousel(box, posts) {
  loadCardCss();
  if (!posts.length) return () => {};
  const reduce = matchMedia('(prefers-reduced-motion: reduce)').matches;
  box.innerHTML = `<div class="scc" aria-roledescription="carousel" aria-label="Student collaborations">
      <div class="scc-viewport"><div class="scc-track" aria-live="off">${posts.map((p, i) => `<div class="scc-slide ${i ? '' : 'is-on'}" role="group" aria-roledescription="slide" aria-label="${i + 1} of ${posts.length}" ${i ? 'aria-hidden="true"' : ''}>
        ${slideHTML(p, p.layout, { href: url('student.html?slug=' + encodeURIComponent(p.student?.slug || '')), tabindex: i ? -1 : null })}</div>`).join('')}</div></div>
      ${posts.length > 1 ? `<div class="scc-bar">
        <button type="button" class="circle-btn" data-prev aria-label="Previous post"><svg viewBox="0 0 24 24"><path d="M15 4l-8 8 8 8"/></svg></button>
        <div class="scc-dots">${posts.map((p, i) => `<button type="button" class="scc-dot ${i ? '' : 'is-on'}" data-go="${i}" aria-label="Show post ${i + 1}: ${esc(p.title)}"${i ? '' : ' aria-current="true"'}><span></span></button>`).join('')}</div>
        <button type="button" class="circle-btn" data-next aria-label="Next post"><svg viewBox="0 0 24 24"><path d="M9 4l8 8-8 8"/></svg></button>
        <button type="button" class="scc-play" data-play aria-label="${reduce ? 'Play slideshow' : 'Pause slideshow'}">${reduce ? '▶' : '❚❚'}</button></div>` : ''}</div>`;
  if (posts.length < 2) return () => {};
  const root = $('.scc', box);
  const slides = $$('.scc-slide', box); const dots = $$('.scc-dot', box);
  let i = 0; let timer = null; let playing = !reduce; let hover = false; let focus = false;
  const show = (n) => {
    i = (n + slides.length) % slides.length;
    slides.forEach((s, k) => {
      const on = k === i; s.classList.toggle('is-on', on);
      if (on) s.removeAttribute('aria-hidden'); else s.setAttribute('aria-hidden', 'true');
      const a = $('a', s); if (a) { if (on) a.removeAttribute('tabindex'); else a.tabIndex = -1; }
    });
    dots.forEach((d, k) => { d.classList.toggle('is-on', k === i); if (k === i) d.setAttribute('aria-current', 'true'); else d.removeAttribute('aria-current'); });
    root.style.setProperty('--scc-run', '0');
    void root.offsetWidth;   // restart the progress bar on the current dot
    root.style.setProperty('--scc-run', running() ? '1' : '0');
  };
  const running = () => playing && !hover && !focus && !document.hidden;
  const tick = () => {
    clearTimeout(timer);
    root.classList.toggle('is-paused', !running());
    if (running()) { root.style.setProperty('--scc-run', '1'); timer = setTimeout(() => { show(i + 1); tick(); }, SECONDS * 1000); }
  };
  root.style.setProperty('--scc-secs', SECONDS + 's');
  root.addEventListener('click', (e) => {
    if (e.target.closest('[data-prev]')) { show(i - 1); tick(); }
    else if (e.target.closest('[data-next]')) { show(i + 1); tick(); }
    else if (e.target.closest('[data-go]')) { show(+e.target.closest('[data-go]').dataset.go); tick(); }
    else if (e.target.closest('[data-play]')) {
      playing = !playing; const b = $('[data-play]', root);
      b.textContent = playing ? '❚❚' : '▶'; b.setAttribute('aria-label', playing ? 'Pause slideshow' : 'Play slideshow'); tick();
    }
  });
  const vp = $('.scc-viewport', root);
  vp.addEventListener('mouseenter', () => { hover = true; tick(); });
  vp.addEventListener('mouseleave', () => { hover = false; show(i); tick(); });
  root.addEventListener('focusin', () => { focus = true; tick(); });
  root.addEventListener('focusout', (e) => { if (!root.contains(e.relatedTarget)) { focus = false; tick(); } });
  root.addEventListener('keydown', (e) => {
    if (e.key === 'ArrowLeft') { show(i - 1); tick(); }
    if (e.key === 'ArrowRight') { show(i + 1); tick(); }
  });
  // Swipe (touch, pen or mouse drag); a swipe does not open the post.
  let x0 = null; let y0 = 0; let swiped = false;
  vp.addEventListener('pointerdown', (e) => { x0 = e.clientX; y0 = e.clientY; swiped = false; });
  vp.addEventListener('pointerup', (e) => {
    if (x0 === null) return;
    const dx = e.clientX - x0; const dy = e.clientY - y0; x0 = null;
    if (Math.abs(dx) > 40 && Math.abs(dx) > Math.abs(dy)) { swiped = true; show(i + (dx < 0 ? 1 : -1)); tick(); }
  });
  vp.addEventListener('pointercancel', () => { x0 = null; });
  vp.addEventListener('click', (e) => { if (swiped) { e.preventDefault(); swiped = false; } }, true);
  document.addEventListener('visibilitychange', tick);
  tick();
  return () => { clearTimeout(timer); document.removeEventListener('visibilitychange', tick); };
}
