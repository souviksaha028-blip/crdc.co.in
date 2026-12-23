// FILE #725 · CRDC Creative Editor: video tools (trim, crop, colour, speed, sound, cover, title) · see docs/FILE-MAP.md
/* ==========================================================================
   The "Edit Video" tab. Like the image editor, every change is a setting
   (the recipe); the original file is never changed. When saving, the
   person chooses how the edits are applied:
     · on playback  — the website plays the original with the recipe
                      (instant; trims, crops, colour, speed and title are
                      applied by js/editor/videoplay.js)
     · on the server — a new optimised MP4 is made in the background by
                      ffmpeg, when the hosting has it (Media Library shows
                      the progress)
     · in this browser — a new WebM/MP4 file is recorded here, with progress
   ========================================================================== */
import { autosave } from './editor.js';
import { media } from './media.js';
import { esc } from '../components.js';
import { numBox, showNum } from '../numbox.js';
import { FONTS } from './imagepipe.js';

const ASPECTS = [['original', 'Original'], ['16:9', '16:9'], ['9:16', '9:16'], ['1:1', '1:1'], ['4:5', '4:5'], ['4:3', '4:3'], ['21:9', '21:9']];
const SPEEDS = [0.25, 0.5, 0.75, 1, 1.25, 1.5, 2, 3];
const WIDTHS = [[0, 'Original size'], [1920, '1920 px (Full HD)'], [1280, '1280 px (HD)'], [854, '854 px (small)'], [640, '640 px']];
export const DISPLAY = [['full', 'Full width'], ['contained', 'Contained (whole frame)'], ['cropped', 'Cropped to fill'], ['background', 'Background (silent loop)'], ['poster', 'Cover image, plays on click']];

export function blankVideoRecipe() {
  return { v: 1, start: 0, end: 0, speed: 1, rotate: 0, aspect: 'original', zoom: 1, panX: 0.5, panY: 0.5, crop: null,
    brightness: 0, contrast: 0, saturation: 0, temperature: 0, volume: 1, muted: false, width: 0, title: '', display: 'full', format: 'mp4' };
}
const fmt = (s) => { s = Math.max(0, s || 0); const m = Math.floor(s / 60); return `${m}:${(s - m * 60).toFixed(1).padStart(4, '0')}`; };

/** CSS filter for the colour settings (used by the preview, the browser render and the website player). */
export const cssFilter = (r) => `brightness(${1 + r.brightness / 250}) contrast(${1 + r.contrast / 100}) saturate(${Math.max(0, 1 + r.saturation / 100)})`;
/** Colour laid over the picture (multiply) for the temperature setting. */
export const tempTint = (t) => (!t ? null : t > 0 ? `rgba(255,190,120,${(t / 100 * 0.35).toFixed(3)})` : `rgba(120,170,255,${(-t / 100 * 0.35).toFixed(3)})`);

/** The crop box on the ORIGINAL frame (before rotation), from aspect, zoom and position. */
export function cropFor(r, vw, vh) {
  if (r.aspect === 'original' && (r.zoom || 1) <= 1) return null;
  const rot = r.rotate === 90 || r.rotate === 270;
  let A = r.aspect === 'original' ? vw / vh : (([a, b]) => a / b)(r.aspect.split(':').map(Number));
  if (rot && r.aspect !== 'original') A = 1 / A;
  let cw = vw, ch = vh;
  if (vw / vh > A) cw = vh * A; else ch = vw / A;
  cw /= r.zoom || 1; ch /= r.zoom || 1;
  const w = cw / vw, h = ch / vh;
  return { x: +((1 - w) * r.panX).toFixed(4), y: +((1 - h) * r.panY).toFixed(4), w: +w.toFixed(4), h: +h.toFixed(4) };
}

/** Draw one frame with the recipe. Returns the size used. */
export function drawFrame(g, video, r, maxSide = 0) {
  const vw = video.videoWidth, vh = video.videoHeight;
  const c = r.crop || { x: 0, y: 0, w: 1, h: 1 };
  const sw = vw * c.w, sh = vh * c.h;
  const rot = r.rotate === 90 || r.rotate === 270;
  let ow = rot ? sh : sw, oh = rot ? sw : sh;
  const lim = maxSide || r.width || 0;
  if (lim && ow > lim) { oh = oh * lim / ow; ow = lim; }
  ow = Math.round(ow / 2) * 2; oh = Math.round(oh / 2) * 2;
  if (g.canvas.width !== ow || g.canvas.height !== oh) { g.canvas.width = ow; g.canvas.height = oh; }
  g.save();
  g.filter = cssFilter(r);
  g.translate(ow / 2, oh / 2); g.rotate(r.rotate * Math.PI / 180);
  const dw = rot ? oh : ow, dh = rot ? ow : oh;
  g.drawImage(video, c.x * vw, c.y * vh, sw, sh, -dw / 2, -dh / 2, dw, dh);
  g.restore();
  const tint = tempTint(r.temperature);
  if (tint) { g.save(); g.globalCompositeOperation = 'multiply'; g.fillStyle = tint; g.fillRect(0, 0, ow, oh); g.restore(); }
  if (r.title) {
    const size = Math.max(14, Math.round(Math.min(ow, oh) * 0.075));
    g.save(); g.font = `400 ${size}px ${FONTS[0][2]}`; g.fillStyle = '#fff'; g.shadowColor = 'rgba(0,0,0,.55)'; g.shadowBlur = size / 3;
    g.textBaseline = 'bottom'; g.fillText(r.title, size * 0.8, oh - size * 0.8, ow - size * 1.6); g.restore();
  }
  return { w: ow, h: oh };
}

let caps = null;
const capabilities = () => (caps ||= media('capabilities').catch(() => ({ server_video: false })));

export async function mount({ d, side, stage, bar, item, key }) {
  const src = item.file ? URL.createObjectURL(item.file) : item.src;
  const video = document.createElement('video');
  video.crossOrigin = 'anonymous'; video.playsInline = true; video.preload = 'auto'; video.src = src;
  await new Promise((res, rej) => { video.onloadeddata = res; video.onerror = () => rej(new Error('This video could not be opened in the editor. MP4 (H.264) and WebM play in every browser.')); });
  const dur = video.duration || 0;
  let r = { ...blankVideoRecipe(), ...(item.recipe || {}) };
  if (!r.end || r.end > dur) r.end = +dur.toFixed(2);
  const fresh = JSON.stringify(r);
  const undo = []; const redo = []; let last = fresh;
  let poster = null; let posterUrl = '';
  const cap = await capabilities();
  let render = cap.server_video ? 'server' : 'none';

  const sideEl = document.createElement('div');
  const stageEl = document.createElement('div'); stageEl.className = 'ce-video';
  const barEl = document.createElement('div'); barEl.style.display = 'contents';
  const sl = (k, label, min, max, step = 1) => `<div class="ce-row" data-nb-row><div class="ce-lab">${label}${numBox({ label, attrs: `data-out="${k}"` })}</div><input type="range" data-k="${k}" min="${min}" max="${max}" step="${step}"></div>`;
  const grp = (id, t, body, open) => `<details class="ce-group" ${open ? 'open' : ''}><summary>${t}</summary><div class="ce-panel">${body}</div></details>`;
  sideEl.innerHTML = `<div data-restore></div>
    ${grp('trim', 'Trim', `<p class="ce-note">Drag the two handles under the video, or play to a moment and set it:</p>
      <div class="ce-chips"><button type="button" class="ce-chip" data-set="start">Start here</button><button type="button" class="ce-chip" data-set="end">End here</button><button type="button" class="ce-chip" data-set="all">Whole video</button></div>
      <div class="ce-two"><label class="ce-row"><span class="ce-label">Start (s)</span><input type="number" step="0.1" min="0" data-k="start"></label><label class="ce-row"><span class="ce-label">End (s)</span><input type="number" step="0.1" min="0" data-k="end"></label></div>`, true)}
    ${grp('frame', 'Crop, rotate & size', `<div class="ce-chips">${ASPECTS.map(([k, l]) => `<button type="button" class="ce-chip" data-aspect="${k}">${l}</button>`).join('')}</div>
      ${sl('zoom', 'Zoom in', 1, 3, 0.05)}${sl('panX', 'Position left ↔ right', 0, 1, 0.01)}${sl('panY', 'Position top ↕ bottom', 0, 1, 0.01)}
      <div class="ce-chips"><button type="button" class="ce-chip" data-rot="-90">↺ Left</button><button type="button" class="ce-chip" data-rot="90">↻ Right</button></div>
      <label class="ce-row"><span class="ce-label">Size of the new file</span><select data-k="width">${WIDTHS.map(([v, l]) => `<option value="${v}">${l}</option>`).join('')}</select></label>`)}
    ${grp('colour', 'Colour', sl('brightness', 'Brightness', -100, 100) + sl('contrast', 'Contrast', -100, 100) + sl('saturation', 'Saturation', -100, 100) + sl('temperature', 'Temperature', -100, 100))}
    ${grp('speed', 'Speed & sound', `<label class="ce-row"><span class="ce-label">Speed</span><select data-k="speed">${SPEEDS.map((s) => `<option value="${s}">${s}×</option>`).join('')}</select></label>
      <label class="ce-check"><input type="checkbox" data-k="muted"> Mute (no sound)</label>${sl('volume', 'Volume', 0, 2, 0.05)}
      <p class="ce-note">Volume above 1 (louder than the original) is applied when a new file is made.</p>`)}
    ${grp('words', 'Title overlay', `<input type="text" data-k="title" maxlength="120" placeholder="Title shown on the video">`)}
    ${grp('cover', 'Thumbnail & cover image', `<div class="ce-chips"><button type="button" class="ce-chip" data-cover="frame">Use the current frame</button><button type="button" class="ce-chip" data-cover="file">Upload a cover image…</button><button type="button" class="ce-chip" data-cover="none">No cover</button></div>
      <img data-cover-prev alt="" hidden style="max-width:100%;border:1px solid rgba(241,235,223,.3)">`)}
    ${grp('show', 'How it shows on the website', `<select data-k="display">${DISPLAY.map(([k, l]) => `<option value="${k}">${l}</option>`).join('')}</select>
      <p class="ce-note">Background videos play silently in a loop behind text; "Cover image" shows the thumbnail until the visitor presses play.</p>`)}
    ${grp('out', 'Saving the edits', `
      <label class="ce-check"><input type="radio" name="ce-render" value="none"> Apply when the video plays (instant)</label>
      <label class="ce-check"><input type="radio" name="ce-render" value="server" ${cap.server_video ? '' : 'disabled'}> Make a new optimised MP4 on the server${cap.server_video ? '' : ' (not available on this hosting)'}</label>
      <label class="ce-check"><input type="radio" name="ce-render" value="browser" ${window.MediaRecorder ? '' : 'disabled'}> Make a new file now, in this browser</label>
      <select data-k="format"><option value="mp4">MP4 (plays everywhere)</option><option value="webm">WebM (smaller)</option></select>
      <p class="ce-note" data-out-note></p>`, true)}`;
  stageEl.innerHTML = `<canvas data-cv></canvas>
    <div class="ce-timeline"><div class="ce-strip" data-strip><div class="ce-dim" data-dim-a></div><div class="ce-dim" data-dim-b></div><div class="ce-sel" data-sel></div><div class="ce-head" data-head></div></div>
      <div class="ce-trim"><input type="range" min="0" max="${dur}" step="0.05" data-trim="start" aria-label="Start"><input type="range" min="0" max="${dur}" step="0.05" data-trim="end" aria-label="End"></div>
      <div class="ce-times"><span data-t-start></span><span data-t-now></span><span data-t-len></span><span data-t-end></span></div></div>`;
  barEl.innerHTML = `<button type="button" class="ce-ib" data-b="play">▶ Play</button><button type="button" class="ce-ib" data-b="back">−1s</button><button type="button" class="ce-ib" data-b="fwd">+1s</button><span class="sep"></span>
    <button type="button" class="ce-ib" data-b="undo">↶ Undo</button><button type="button" class="ce-ib" data-b="redo">↷ Redo</button><button type="button" class="ce-ib" data-b="reset">Reset</button><span class="sep"></span>
    <button type="button" class="ce-ib" data-b="compare" aria-pressed="false">Compare</button><button type="button" class="ce-ib" data-b="full">⛶ Full screen</button>`;
  const $ = (s, el = sideEl) => el.querySelector(s);
  const $$ = (s, el = sideEl) => [...el.querySelectorAll(s)];
  const cv = $('[data-cv]', stageEl); const g = cv.getContext('2d');
  let compare = false;

  function attach() { side.replaceChildren(sideEl); stage.replaceChildren(stageEl); bar.replaceChildren(barEl); paint(); }
  attach();

  const saved = autosave.read(key);
  if (saved?.v && JSON.stringify(saved.v) !== fresh) {
    const box = $('[data-restore]');
    box.innerHTML = `<div class="ce-banner">Unsaved edits of this video from ${esc(new Date(saved.at).toLocaleString())} were found.<div class="ce-chips"><button type="button" class="ce-chip" data-yes>Restore them</button><button type="button" class="ce-chip" data-no>Start again</button></div></div>`;
    box.onclick = (e) => { if (e.target.closest('[data-yes]')) { r = { ...r, ...saved.v }; commit(); } if (e.target.closest('[data-yes],[data-no]')) box.innerHTML = ''; };
  }

  function commit() {
    r.crop = cropFor(r, video.videoWidth, video.videoHeight);
    const now = JSON.stringify(r);
    if (now !== last) { undo.push(last); redo.length = 0; last = now; autosave.write(key, r); }
    sync(); paint();
  }
  function sync() {
    $$('[data-k]').forEach((el) => { const v = r[el.dataset.k]; if (el.type === 'checkbox') el.checked = !!v; else el.value = v; showNum($(`[data-out="${el.dataset.k}"]`), v); });
    $$('[data-aspect]').forEach((b) => b.setAttribute('aria-pressed', String(b.dataset.aspect === r.aspect)));
    $$('[name=ce-render]').forEach((i) => { i.checked = i.value === render; });
    $('[data-k=format]').hidden = render === 'none';
    $('[data-out-note]').textContent = render === 'none' ? 'The original file is used, and the website applies these settings while it plays.'
      : render === 'server' ? 'A new MP4 is made on the server within a few minutes; until then the website applies the settings while playing.'
        : 'The video plays through once while it is recorded; keep this window open until it finishes.';
    video.playbackRate = r.speed; video.muted = r.muted; video.volume = Math.min(1, r.volume);
    $('[data-trim=start]', stageEl).value = r.start; $('[data-trim=end]', stageEl).value = r.end;
    const pct = (t) => `${(t / dur * 100).toFixed(3)}%`;
    Object.assign($('[data-sel]', stageEl).style, { left: pct(r.start), width: `calc(${pct(r.end - r.start)})` });
    Object.assign($('[data-dim-a]', stageEl).style, { left: 0, width: pct(r.start) });
    Object.assign($('[data-dim-b]', stageEl).style, { left: pct(r.end), right: 0 });
    $('[data-t-start]', stageEl).textContent = `Start ${fmt(r.start)}`; $('[data-t-end]', stageEl).textContent = `End ${fmt(r.end)}`;
    $('[data-t-len]', stageEl).textContent = `Length ${fmt((r.end - r.start) / r.speed)}`;
    $('[data-b=undo]', barEl).disabled = !undo.length; $('[data-b=redo]', barEl).disabled = !redo.length;
  }
  function paint() {
    if (compare) {
      const k = Math.min(1, 900 / Math.max(video.videoWidth, video.videoHeight));
      cv.width = video.videoWidth * k; cv.height = video.videoHeight * k; g.drawImage(video, 0, 0, cv.width, cv.height);
    } else drawFrame(g, video, r, 1280);
    $('[data-head]', stageEl).style.left = `${(video.currentTime / dur * 100).toFixed(3)}%`;
    $('[data-t-now]', stageEl).textContent = fmt(video.currentTime);
  }
  let loop = 0;
  const tick = () => {
    if (video.currentTime >= r.end - 0.03) { video.pause(); video.currentTime = r.start; $('[data-b=play]', barEl).textContent = '▶ Play'; }
    paint();
    if (!video.paused) loop = requestAnimationFrame(tick);
  };
  video.addEventListener('seeked', paint);

  // Thumbnails for the timeline
  (async () => {
    const strip = $('[data-strip]', stageEl); const n = 10;
    const v2 = document.createElement('video'); v2.crossOrigin = 'anonymous'; v2.muted = true; v2.preload = 'auto'; v2.src = src;
    await new Promise((res) => { v2.onloadeddata = res; v2.onerror = res; });
    for (let i = 0; i < n && v2.videoWidth; i++) {
      v2.currentTime = dur * (i + 0.5) / n;
      await new Promise((res) => { v2.onseeked = res; setTimeout(res, 1500); });
      const c = document.createElement('canvas'); c.height = 56; c.width = Math.round(56 * v2.videoWidth / v2.videoHeight);
      c.getContext('2d').drawImage(v2, 0, 0, c.width, c.height);
      strip.insertBefore(c, strip.querySelector('[data-dim-a]'));
    }
    v2.removeAttribute('src'); v2.load();
  })();

  sideEl.addEventListener('input', (e) => {
    const k = e.target.dataset.k; if (!k) return;
    r[k] = e.target.type === 'checkbox' ? e.target.checked : ['title', 'display', 'format'].includes(k) ? e.target.value : +e.target.value;
    if (k === 'start' || k === 'end') { r.start = Math.max(0, Math.min(r.start, dur)); r.end = Math.max(r.start + 0.1, Math.min(r.end || dur, dur)); }
    r.crop = cropFor(r, video.videoWidth, video.videoHeight);
    showNum($(`[data-out="${k}"]`), r[k]);
    sync(); paint();
  });
  sideEl.addEventListener('change', (e) => {
    if (e.target.name === 'ce-render') { render = e.target.value; return sync(); }
    if (e.target.dataset.k) commit();
  });
  sideEl.addEventListener('click', async (e) => {
    const t = e.target.closest('button'); if (!t) return;
    const ds = t.dataset;
    if (ds.set) { if (ds.set === 'all') { r.start = 0; r.end = +dur.toFixed(2); } else if (ds.set === 'start') r.start = Math.min(+video.currentTime.toFixed(2), r.end - 0.1); else r.end = Math.max(+video.currentTime.toFixed(2), r.start + 0.1); return commit(); }
    if (ds.aspect) { r.aspect = ds.aspect; if (ds.aspect === 'original') { r.zoom = 1; } return commit(); }
    if (ds.rot) { r.rotate = (((r.rotate + +ds.rot) % 360) + 360) % 360; return commit(); }
    if (ds.cover === 'frame') {
      const c = document.createElement('canvas'); drawFrame(c.getContext('2d'), video, r);
      poster = await new Promise((res) => c.toBlob(res, 'image/jpeg', 0.9)); showPoster();
    }
    if (ds.cover === 'file') {
      const f = await new Promise((res) => { const i = document.createElement('input'); i.type = 'file'; i.accept = 'image/*'; i.onchange = () => res(i.files[0]); i.click(); });
      if (f) { poster = f; showPoster(); }
    }
    if (ds.cover === 'none') { poster = null; showPoster(); }
  });
  function showPoster() {
    const im = $('[data-cover-prev]'); if (posterUrl) URL.revokeObjectURL(posterUrl);
    posterUrl = poster ? URL.createObjectURL(poster) : ''; im.src = posterUrl; im.hidden = !poster;
  }
  stageEl.addEventListener('input', (e) => {
    const k = e.target.dataset.trim; if (!k) return;
    r[k] = +e.target.value;
    if (r.end - r.start < 0.1) { if (k === 'start') r.start = r.end - 0.1; else r.end = r.start + 0.1; }
    video.currentTime = r[k]; sync();
  });
  stageEl.addEventListener('change', (e) => { if (e.target.dataset.trim) commit(); });
  stageEl.querySelector('[data-strip]').addEventListener('click', (e) => {
    const b = e.currentTarget.getBoundingClientRect(); video.currentTime = Math.max(0, Math.min(dur, (e.clientX - b.left) / b.width * dur));
  });
  barEl.addEventListener('click', (e) => {
    const b = e.target.closest('[data-b]')?.dataset.b; if (!b) return;
    if (b === 'play') {
      if (video.paused) { if (video.currentTime < r.start || video.currentTime >= r.end - 0.05) video.currentTime = r.start; video.play(); e.target.textContent = '❚❚ Pause'; loop = requestAnimationFrame(tick); }
      else { video.pause(); e.target.textContent = '▶ Play'; }
    }
    if (b === 'back' || b === 'fwd') video.currentTime = Math.max(0, Math.min(dur, video.currentTime + (b === 'fwd' ? 1 : -1)));
    if (b === 'undo' && undo.length) { redo.push(last); last = undo.pop(); r = JSON.parse(last); autosave.write(key, r); sync(); paint(); }
    if (b === 'redo' && redo.length) { undo.push(last); last = redo.pop(); r = JSON.parse(last); autosave.write(key, r); sync(); paint(); }
    if (b === 'reset') { r = { ...blankVideoRecipe(), end: +dur.toFixed(2) }; poster = null; showPoster(); commit(); }
    if (b === 'compare') { compare = !compare; e.target.setAttribute('aria-pressed', String(compare)); e.target.textContent = compare ? 'Showing original' : 'Compare'; paint(); }
    if (b === 'full') { if (document.fullscreenElement) document.exitFullscreen(); else d.requestFullscreen?.().catch(() => {}); }
  });

  sync(); paint();
  const edited = () => JSON.stringify({ ...r, display: 'full', format: 'mp4' }) !== JSON.stringify({ ...JSON.parse(fresh), display: 'full', format: 'mp4' });

  /** Record the edited video in this browser (real time ÷ speed), with progress. */
  async function recordInBrowser() {
    const types = r.format === 'webm' ? ['video/webm;codecs=vp9,opus', 'video/webm;codecs=vp8,opus', 'video/webm', 'video/mp4'] : ['video/mp4;codecs=avc1.42E01E,mp4a.40.2', 'video/mp4', 'video/webm;codecs=vp9,opus', 'video/webm'];
    const mime = types.find((t) => MediaRecorder.isTypeSupported(t));
    if (!mime) throw new Error('This browser cannot record video. Choose "Apply when the video plays" or use another browser.');
    const v = document.createElement('video'); v.crossOrigin = 'anonymous'; v.playsInline = true; v.src = src; v.preload = 'auto';
    await new Promise((res) => { v.onloadeddata = res; });
    const c = document.createElement('canvas'); const cg = c.getContext('2d');
    v.currentTime = r.start; await new Promise((res) => { v.onseeked = res; });
    drawFrame(cg, v, r);
    const stream = c.captureStream(30);
    let actx = null;
    if (!r.muted) {
      actx = new AudioContext(); const srcNode = actx.createMediaElementSource(v); const gain = actx.createGain(); gain.gain.value = r.volume;
      const dest = actx.createMediaStreamDestination(); srcNode.connect(gain).connect(dest);
      dest.stream.getAudioTracks().forEach((tr) => stream.addTrack(tr));
    }
    const rec = new MediaRecorder(stream, { mimeType: mime, videoBitsPerSecond: 5_000_000 });
    const chunks = []; rec.ondataavailable = (e) => e.data.size && chunks.push(e.data);
    const busy = document.createElement('div'); busy.className = 'ce-busy';
    busy.innerHTML = '<div>Making the edited video… <progress max="100" value="0"></progress></div>'; stage.appendChild(busy);
    const prog = busy.querySelector('progress');
    v.playbackRate = r.speed;
    const done = new Promise((res) => { rec.onstop = res; });
    rec.start(1000); await v.play();
    await new Promise((res) => {
      const step = () => {
        drawFrame(cg, v, r); prog.value = (v.currentTime - r.start) / (r.end - r.start) * 100;
        if (v.currentTime >= r.end || v.ended) { v.pause(); return res(); }
        requestAnimationFrame(step);
      };
      step();
    });
    rec.stop(); await done; actx?.close(); busy.remove();
    return new Blob(chunks, { type: mime.split(';')[0] });
  }

  return {
    dirty: edited,
    hide() { video.pause(); },
    show: attach,
    clearAutosave: () => autosave.clear(key),
    destroy() { cancelAnimationFrame(loop); video.pause(); video.removeAttribute('src'); video.load(); if (posterUrl) URL.revokeObjectURL(posterUrl); },
    async save() {
      video.pause();
      const recipe = { ...r, crop: cropFor(r, video.videoWidth, video.videoHeight) };
      const changed = edited();
      if (!changed && !poster) return { display: r.display, recipe: r.display !== 'full' ? { display: r.display } : null };
      if (changed && render === 'browser') {
        const blob = await recordInBrowser();
        return { recipe, blob, poster, display: r.display, render };
      }
      return { recipe: changed ? recipe : { display: r.display }, poster, display: r.display, render: changed ? render : 'none' };
    },
  };
}
