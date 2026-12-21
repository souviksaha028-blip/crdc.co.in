// FILE #614 · Chitrankan Studio page: the studio, process, surfaces & works, people at work · see docs/FILE-MAP.md
/* ==========================================================================
   CRDC — Chitrankan Studio  (pages/chitrankan-studio/chitrankan-studio.html)
   Photographs supplied by CRDC (December 2026), cropped, lightly corrected and
   resized into assets/images/studio/ (1600 px + 720 px WebP).
   Only what the photographs show is written here: no history, dates, names or
   claims. Every section is a part of the page that Admin > Design Studio
   ("Edit Page Design: Chitrankan Studio") can move, restyle, hide or rewrite,
   and each picture can be swapped there, without changing this file.
   ========================================================================== */
import { $, esc, url, reveal } from '../components.js';
import { liveDesign } from '../design.js';

const IMG = 'assets/images/studio/';
// [file, width, height, caption]
const P = {
  'studio-corner': [960, 1280, 'A corner of the studio'], 'studio-through-the-grille': [960, 1280, 'The studio, seen through the grille'],
  'brushes-by-the-window': [720, 1280, 'Brushes by the window'], 'studio-floor': [720, 1280, 'The studio floor'],
  'process-oxidised-panel': [946, 1600, 'An oxidised panel in its tray'], 'process-tree-form': [900, 1600, 'A tree form taking shape'],
  'process-relief-mould': [996, 1600, 'A relief in its mould'], 'process-layered-relief': [703, 1600, 'Layers building up on a relief'],
  'process-green-relief': [672, 1600, 'A relief in progress'], 'process-flame': [960, 1280, 'Working a surface with a flame'],
  'process-terrace-night': [1600, 1200, 'Late work on the terrace'], 'process-terrace-bench': [1600, 900, 'The terrace workbench'],
  'process-resin-forms': [1600, 1478, 'Small forms setting'],
  'work-blue-panel': [1600, 900, 'A blue panel'], 'work-backlit-tile': [960, 1280, 'A tile held against the light'],
  'work-metal-sheet': [900, 1600, 'A coloured metal sheet'], 'work-copper-forms': [960, 1280, 'Copper-toned forms'],
  'work-terrace-slab': [900, 1600, 'A slab drying on the terrace'], 'work-standing-relief': [900, 1600, 'A standing relief by the window'],
  'people-drawing': [960, 1280, 'Drawing on a round panel'], 'people-painting-round': [960, 1183, 'Painting a round panel'],
  'people-round-mirror': [960, 1280, 'Working on a round surface'], 'people-detail-work': [960, 1280, 'Detail work'],
  'people-under-the-net': [960, 1280, 'Working under the net'], 'people-floor-work': [960, 1280, 'Work on the floor'],
  'people-terrace-relief': [854, 1280, 'Lifting a relief on the terrace'], 'people-tall-relief': [900, 1600, 'Finishing a tall relief'],
};

/** One picture: small file on the page, the large one in the full-screen viewer. */
function pic(name, group, { cls = '', eager = false, sizes = '(max-width: 700px) 92vw, 33vw' } = {}) {
  const [w, h, cap] = P[name];
  const big = url(`${IMG}${name}.webp`); const small = url(`${IMG}${name}-sm.webp`);
  return `<figure class="st-pic ${cls}" style="--ar:${w}/${h}">
    <a href="${big}" data-lightbox="${group}" data-src="${big}" data-title="${esc(cap)}" aria-label="${esc(cap)}: view full screen">
      <img src="${small}" srcset="${small} 720w, ${big} ${w}w" sizes="${sizes}" width="${w}" height="${h}" alt="${esc(cap)}" ${eager ? '' : 'loading="lazy"'} decoding="async"></a>
    <figcaption>${esc(cap)}</figcaption></figure>`;
}

const MEDIA = 'assets/media/studio/';
// A silent looping clip; nothing downloads until it is close to the screen
const clip = (name, cap, cls = 'tall') => `<figure class="st-film ${cls} reveal">
  <video muted loop playsinline preload="none" poster="${url(`${MEDIA}${name}.webp`)}" data-src="${url(`${MEDIA}${name}.mp4`)}" aria-label="${esc(cap)}"></video>
  <figcaption>${esc(cap)}</figcaption></figure>`;

function films(root) {
  const vids = [...root.querySelectorAll('.st-film video')];
  const still = matchMedia('(prefers-reduced-motion: reduce)').matches;
  const load = (v) => { if (!v.src) { v.src = v.dataset.src; } };
  if (still || !('IntersectionObserver' in window)) {   // no autoplay: show controls instead
    vids.forEach((v) => { v.controls = true; v.preload = 'none'; v.src = v.dataset.src; });
    return;
  }
  const io = new IntersectionObserver((list) => list.forEach(({ target: v, isIntersecting }) => {
    if (isIntersecting) { load(v); v.play().catch(() => { v.controls = true; }); } else if (v.src) v.pause();
  }), { rootMargin: '200px 0px', threshold: 0.25 });
  vids.forEach((v) => io.observe(v));
}

const head = (n, eyebrow, title, line = '') => `<div class="st-head reveal"><p class="eyebrow"><span class="folio-n">${n}</span>${esc(eyebrow)}</p>
  <h2>${esc(title)}</h2>${line ? `<p class="muted">${esc(line)}</p>` : ''}<span class="st-rule" aria-hidden="true"></span></div>`;

function sections() {
  return [
    // The space: an asymmetric mosaic
    `<section class="section st-space is-ivory" data-sec="space"><div class="wrap">
      ${head('01', 'The space', 'The studio', 'Tables, tall windows, the terrace, and work leaning against the walls.')}
      <div class="st-mosaic">
        ${pic('studio-corner', 'space', { cls: 'm-a', sizes: '(max-width: 700px) 92vw, 45vw' })}
        ${pic('studio-through-the-grille', 'space', { cls: 'm-b' })}
        ${pic('brushes-by-the-window', 'space', { cls: 'm-c' })}
        ${pic('process-terrace-bench', 'space', { cls: 'm-d', sizes: '(max-width: 700px) 92vw, 55vw' })}
      </div></div></section>`,
    // The process: a dark band with a sideways rail of tall pictures
    `<section class="section st-process is-dark" data-sec="process"><div class="wrap">
      ${head('02', 'Process', 'How the surfaces are made', 'Moulds, layers, oxides and heat.')}</div>
      <div class="st-rail" tabindex="0" aria-label="Process photographs, scroll sideways">
        ${['process-tree-form', 'process-oxidised-panel', 'process-relief-mould', 'process-layered-relief', 'process-green-relief', 'process-flame', 'process-resin-forms', 'process-terrace-night']
          .map((n, i) => `<div class="st-rail-item"><span class="st-num" aria-hidden="true">${String(i + 1).padStart(2, '0')}</span>${pic(n, 'process', { sizes: '(max-width: 700px) 78vw, 28vw' })}</div>`).join('')}
      </div>
      <div class="wrap st-rail-hint muted small" aria-hidden="true">Scroll sideways →</div></section>`,
    // In motion: short silent clips that play only while on screen
    `<section class="section st-motion is-dark" data-sec="motion"><div class="wrap">
      ${head('03', 'In motion', 'Fire, water and heat', 'Short clips from the studio, without sound.')}
      <div class="st-films">
        ${clip('video-fire-night', 'Torch on a relief panel, at night', 'wide')}
        ${clip('video-flame-panel', 'Flame across a large panel')}
        ${clip('video-heat-pen', 'Working a surface with a heat tool')}
        ${clip('video-washing-slab', 'Washing down a cast slab')}
        ${clip('video-resin-surface', 'Close on a wet surface')}
      </div></div></section>`,
    // Surfaces and works: a parchment masonry
    `<section class="section st-works is-parchment" data-sec="works"><div class="wrap">
      ${head('04', 'Surfaces & works', 'What comes out of the studio')}
      <div class="st-masonry">
        ${['work-blue-panel', 'work-standing-relief', 'work-backlit-tile', 'work-copper-forms', 'work-metal-sheet', 'work-terrace-slab'].map((n) => pic(n, 'works', { sizes: '(max-width: 700px) 92vw, 30vw' })).join('')}
      </div></div></section>`,
    // People at work: a staggered grid
    `<section class="section st-people is-ivory" data-sec="people"><div class="wrap">
      ${head('05', 'At work', 'Hands on the work')}
      <p class="st-credit reveal">In these photographs and clips: Anuja, studio owner and collaborator; Souvik Saha, founder of CRDC; Nihar Motghre, studio assistant, BFA student at Sir JJ School of Art, Mumbai.</p>
      <div class="st-stagger">
        ${['people-drawing', 'people-painting-round', 'people-under-the-net', 'people-terrace-relief', 'people-round-mirror', 'people-floor-work', 'people-detail-work', 'people-tall-relief']
          .map((n) => pic(n, 'people', { sizes: '(max-width: 700px) 46vw, 23vw' })).join('')}
      </div></div></section>`,
    // Write to the studio
    `<section class="section section-tight st-visit is-lapis" data-sec="visit"><div class="wrap st-visit-in reveal">
      <div><p class="eyebrow">Chitrankan Studio</p><h2>Write to the studio.</h2></div>
      <a class="btn gold" href="${url('contact.html')}">Contact CRDC</a></div></section>`,
  ].join('');
}

export async function render() {
  const main = $('#main');
  const view = $('[data-view]', main);
  view.insertAdjacentHTML('beforebegin', sections());
  view.remove();   // the page has no records list: every part is one of the sections above
  reveal(main);
  films(main);
  liveDesign('studio');
}
