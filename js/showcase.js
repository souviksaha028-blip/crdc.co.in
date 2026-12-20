// FILE #545 · Homepage slideshows of hand-picked student and artist collaborators' work · see docs/FILE-MAP.md
/* ==========================================================================
   CRDC — Showcase slideshow
   One slide at a time: the picture on one side, the work's title, maker and
   details on the other. CRDC picks the works, their order, the time on each
   slide and the transition (Admin → Gallery → Homepage slideshows); the
   server checks every work again before it is shown (api/lib/Gallery.php).
   ========================================================================== */
import { $, $$, esc, url, thumb, icon } from './components.js';

/** Draw a slideshow into box. opts: { items, interval (seconds), transition: 'fade' | 'slide', label }. Returns a stop function. */
export function slideshow(box, { items = [], interval = 5, transition = 'fade', label = 'Slideshow' } = {}) {
  if (!box || !items.length) return () => {};
  const reduce = matchMedia('(prefers-reduced-motion: reduce)').matches;
  box.innerHTML = `<div class="showcase is-${transition === 'slide' ? 'slide' : 'fade'}" role="region" aria-roledescription="carousel" aria-label="${esc(label)}">
    <div class="showcase-track">${items.map((it, i) => `<figure class="showcase-slide ${i === 0 ? 'is-on' : ''}" role="group" aria-roledescription="slide" aria-label="${i + 1} of ${items.length}" ${i ? 'aria-hidden="true"' : ''}>
      <a class="showcase-pic frame contain" href="${esc(url(it.href))}" tabindex="${i ? -1 : 0}"><img src="${esc(i < 2 ? url(it.src) : thumb(it.src))}" data-full="${esc(url(it.src))}" alt="${esc([it.title, it.artist].filter(Boolean).join(' by '))}" ${i ? 'loading="lazy"' : ''}></a>
      <figcaption class="showcase-cap">
        ${it.artist ? `<p class="eyebrow mb-0">${esc(it.artist)}</p>` : ''}
        <h3>${esc(it.title)}</h3>
        ${it.meta ? `<p class="small muted">${esc(it.meta)}</p>` : ''}
        <a class="link-arrow small" href="${esc(url(it.href))}" tabindex="${i ? -1 : 0}">See the work ${icon.arrow}</a>
      </figcaption></figure>`).join('')}</div>
    ${items.length > 1 ? `<div class="showcase-nav">
      <button type="button" class="showcase-btn" data-prev aria-label="Previous work">‹</button>
      <div class="showcase-dots">${items.map((it, i) => `<button type="button" class="${i === 0 ? 'is-on' : ''}" data-go="${i}" aria-label="Show ${esc(it.title)}" ${i === 0 ? 'aria-current="true"' : ''}></button>`).join('')}</div>
      <button type="button" class="showcase-btn" data-next aria-label="Next work">›</button>
    </div>` : ''}
  </div>`;
  const root = $('.showcase', box);
  const slides = $$('.showcase-slide', root);
  const dots = $$('[data-go]', root);
  let cur = 0; let timer = null; let paused = false;
  const show = (n) => {
    cur = (n + slides.length) % slides.length;
    slides.forEach((s, i) => {
      const on = i === cur;
      s.classList.toggle('is-on', on); s.toggleAttribute('aria-hidden', !on);
      $$('a', s).forEach((a) => { a.tabIndex = on ? 0 : -1; });
      if (on) { const img = $('img', s); if (img.dataset.full && img.src !== img.dataset.full) img.src = img.dataset.full; }
    });
    dots.forEach((d, i) => { d.classList.toggle('is-on', i === cur); d.toggleAttribute('aria-current', i === cur); });
    root.style.setProperty('--at', cur);
  };
  const tick = () => { clearTimeout(timer); if (!paused && slides.length > 1 && !reduce) timer = setTimeout(() => { show(cur + 1); tick(); }, Math.max(3, interval) * 1000); };
  root.addEventListener('click', (e) => {
    if (e.target.closest('[data-prev]')) { show(cur - 1); tick(); }
    else if (e.target.closest('[data-next]')) { show(cur + 1); tick(); }
    else if (e.target.closest('[data-go]')) { show(Number(e.target.closest('[data-go]').dataset.go)); tick(); }
  });
  const hold = (v) => () => { paused = v; tick(); };
  root.addEventListener('mouseenter', hold(true)); root.addEventListener('mouseleave', hold(false));
  root.addEventListener('focusin', hold(true)); root.addEventListener('focusout', hold(false));
  let x0 = null;
  root.addEventListener('touchstart', (e) => { x0 = e.touches[0].clientX; }, { passive: true });
  root.addEventListener('touchend', (e) => { if (x0 === null) return; const dx = e.changedTouches[0].clientX - x0; x0 = null; if (Math.abs(dx) > 40) { show(cur + (dx < 0 ? 1 : -1)); tick(); } });
  tick();
  return () => clearTimeout(timer);
}
