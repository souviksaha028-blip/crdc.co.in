// FILE #729 · Plays edited videos on the website with their Creative Editor settings · see docs/FILE-MAP.md
/* ==========================================================================
   A video edited in the CRDC Creative Editor but not (yet) made into a new
   file carries its settings in data-recipe. enhanceVideos() applies them
   while it plays: trim (start/end), crop and aspect, rotation, colour,
   temperature, speed, volume/mute and the title. data-display chooses how it
   shows: full, contained, cropped, background (silent loop) or poster.
   Used by the public pages (Daily Journal, posts) and by the admin previews.
   ========================================================================== */
const esc = (s) => String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const cssFilter = (r) => `brightness(${1 + (r.brightness || 0) / 250}) contrast(${1 + (r.contrast || 0) / 100}) saturate(${Math.max(0, 1 + (r.saturation || 0) / 100)})`;
const tint = (t) => (!t ? '' : t > 0 ? `rgba(255,190,120,${(t / 100 * 0.35).toFixed(3)})` : `rgba(120,170,255,${(-t / 100 * 0.35).toFixed(3)})`);

/** HTML for a video with optional settings (Daily Journal blocks, rich text). */
export function videoHTML({ src, poster = '', recipe = null, display = '', caption = '', cls = '' }) {
  return `<figure class="rt-video ${esc(cls)}"${display ? ` data-display="${esc(display)}"` : ''}><video src="${esc(src)}" controls preload="metadata" playsinline${poster ? ` poster="${esc(poster)}"` : ''}${recipe ? ` data-recipe="${esc(JSON.stringify(recipe))}"` : ''}></video>${caption ? `<figcaption>${esc(caption)}</figcaption>` : ''}</figure>`;
}

function parse(v) { try { return JSON.parse(v || 'null'); } catch { return null; } }

function upgrade(video) {
  if (video.dataset.vp) return;
  video.dataset.vp = '1';
  const r = parse(video.dataset.recipe) || {};
  const display = video.closest('[data-display]')?.dataset.display || r.display || 'full';
  const edited = ['start', 'end', 'rotate', 'brightness', 'contrast', 'saturation', 'temperature', 'title', 'crop'].some((k) => r[k]) || (r.speed && r.speed !== 1) || r.muted || (r.volume != null && r.volume !== 1);
  if (!edited && display === 'full') return;

  const box = document.createElement('div'); box.className = `vp vp-${display}`;
  const inner = document.createElement('div'); inner.className = 'vp-in';
  video.replaceWith(box); box.appendChild(inner); inner.appendChild(video);
  if (r.temperature) { const t = document.createElement('div'); t.className = 'vp-tint'; t.style.background = tint(r.temperature); box.appendChild(t); }
  if (r.title) { const t = document.createElement('div'); t.className = 'vp-title'; t.textContent = r.title; box.appendChild(t); }
  video.style.filter = cssFilter(r);
  const background = display === 'background';
  if (background) { Object.assign(video, { muted: true, loop: !r.end, autoplay: true }); video.removeAttribute('controls'); video.setAttribute('muted', ''); }
  else { video.muted = !!r.muted; video.volume = Math.min(1, r.volume ?? 1); }

  const layout = () => {
    const vw = video.videoWidth || 16, vh = video.videoHeight || 9;
    const c = r.crop || { x: 0, y: 0, w: 1, h: 1 };
    const rot = r.rotate === 90 || r.rotate === 270;
    const cw = vw * c.w, ch = vh * c.h;
    const outW = rot ? ch : cw, outH = rot ? cw : ch;
    box.style.aspectRatio = display === 'cropped' ? '16 / 9' : `${outW} / ${outH}`;
    box.style.setProperty('--ar', display === 'cropped' ? 16 / 9 : outW / outH);
    const custom = r.crop || r.rotate;
    if (!custom) { inner.style.cssText = 'position:absolute;inset:0'; return; }
    box.classList.add('vp-crop');
    // The inner frame is the cropped picture before rotation; it is rotated around its centre.
    const w = rot ? outH / outW * 100 : 100;
    inner.style.cssText = `position:absolute;left:50%;top:50%;width:${w}%;aspect-ratio:${cw} / ${ch};transform:translate(-50%,-50%) rotate(${r.rotate || 0}deg);overflow:hidden`;
    Object.assign(video.style, { width: `${100 / c.w}%`, height: `${100 / c.h}%`, left: `${-c.x / c.w * 100}%`, top: `${-c.y / c.h * 100}%`, objectFit: 'fill' });
    if (!background) video.removeAttribute('controls');
  };
  const start = r.start || 0;
  const end = r.end || 0;
  video.addEventListener('loadedmetadata', () => { layout(); if (start) video.currentTime = start; }, { once: true });
  if (video.readyState >= 1) { layout(); if (start) video.currentTime = start; }
  video.addEventListener('play', () => { video.playbackRate = r.speed || 1; box.classList.add('playing'); });
  video.addEventListener('pause', () => box.classList.remove('playing'));
  video.addEventListener('timeupdate', () => {
    if (end && video.currentTime >= end) { if (background) video.currentTime = start; else { video.pause(); video.currentTime = start; } }
    if (video.currentTime < start - 0.3) video.currentTime = start;
  });
  // Cropped or rotated videos have no native controls (they would be cut off): click to play or pause.
  if (!video.hasAttribute('controls') && !background) {
    box.classList.add('vp-poster');
    box.addEventListener('click', () => (video.paused ? video.play() : video.pause()));
  }
}

/** Apply the settings of every edited video inside root. */
export function enhanceVideos(root = document) {
  root.querySelectorAll('video[data-recipe], [data-display] video').forEach(upgrade);
}
