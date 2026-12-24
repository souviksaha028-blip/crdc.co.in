// FILE #565 · The interview room: camera test, waiting room, video, portfolio presentation, chat, notes, recording · see docs/FILE-MAP.md
/* ==========================================================================
   CRDC — Interview room
   Who is in the room, what is shown and what is written comes from the CRDC server (api/lib/InterviewRoom.php),
   asked for every few seconds. Picture and sound go through Daily (js/vendor/daily/), inside this page.
   Without the video service the room still works with its presentation and the written conversation.

   Presentation: three ways of looking at a work.
     follow    what the presenter shows, at their page, zoom and place
     own       this person looks around alone; nobody else sees it
     present   everybody who follows sees what this person does
   ========================================================================== */
import { $, $$, esc, showError, toast, dialog, confirmDialog, icon } from './components.js';
import { uploadFiles } from './database.js';
import { api, fileSrc, assessment } from './interviews.js';

const POLL = 2500;
const ROLE = { applicant: 'Applicant', interviewer: 'Interviewer', administrator: 'Administrator' };
const clamp = (v, a, b) => Math.max(a, Math.min(b, v));
const initials = (n) => n.split(/\s+/).filter(Boolean).slice(0, 2).map((x) => x[0]).join('').toUpperCase();
const svg = (p) => `<svg viewBox="0 0 24 24" width="22" height="22" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">${p}</svg>`;
const I = {
  mic: svg('<rect x="9" y="3" width="6" height="11" rx="3"/><path d="M5 11a7 7 0 0 0 14 0M12 18v3"/>'), cam: svg('<rect x="3" y="6" width="12" height="12" rx="2"/><path d="m15 11 6-4v10l-6-4z"/>'), screen: svg('<rect x="3" y="4" width="18" height="12" rx="1"/><path d="M8 20h8M12 13V7m-3 3 3-3 3 3"/>'),
  hand: svg('<path d="M7 12V6.5a1.5 1.5 0 0 1 3 0V11V4.500a1.500 1.500 0 0 1 3 0V11V5.500a1.500 1.500 0 0 1 3 0V13V8.500a1.500 1.500 0 0 1 3 0V15a6 6 0 0 1-6 6h-1.500a6 6 0 0 1-4.800-2.400L4 14.500a1.500 1.500 0 0 1 2.300-1.900z"/>'), full: svg('<path d="M4 9V4h5M20 9V4h-5M4 15v5h5M20 15v5h-5"/>'), gear: svg('<circle cx="12" cy="12" r="3"/><path d="M12 3v3M12 18v3M3 12h3M18 12h3M5.600 5.600l2.200 2.200M16.200 16.200l2.200 2.200M18.400 5.600l-2.200 2.200M7.800 16.200l-2.200 2.200"/>'),
  star: svg('<path d="m12 4 2.500 5.200 5.500.700-4 3.900 1 5.600-5-2.700-5 2.700 1-5.600-4-3.900 5.500-.700z"/>'),
};

/* ------------------------------------------------------ looking at a work -- */
/** A picture, a page of a PDF or a video in a box: zoom with wheel, two fingers or buttons, move by dragging. */
function viewer(box, changed) {
  let file = null; let view = { page: 1, zoom: 1, x: .5, y: .5 }; let el = null; let size = [1, 1]; let pages = 1; let doc = null; let task = null; let drawn = 0; let job = 0; let render = null; let timer;
  const W = () => box.clientWidth; const H = () => box.clientHeight; const base = () => Math.min(W() / size[0], H() / size[1]);
  function place() {
    if (!el || el.tagName === 'VIDEO') return;
    const k = base() * view.zoom; const w = size[0] * k; const h = size[1] * k;
    const left = w <= W() ? (W() - w) / 2 : clamp(W() / 2 - view.x * w, W() - w, 0); const top = h <= H() ? (H() - h) / 2 : clamp(H() / 2 - view.y * h, H() - h, 0);
    if (w > W()) view.x = (W() / 2 - left) / w; if (h > H()) view.y = (H() / 2 - top) / h;
    el.style.width = `${size[0]}px`; el.style.height = `${size[1]}px`; el.style.transform = `translate(${left}px, ${top}px) scale(${k})`;
    if (doc) { clearTimeout(timer); timer = setTimeout(sharp, 180); }
  }
  /** A PDF page is drawn again when it is enlarged, so that small print and line work stay sharp. */
  async function sharp(force = false) {
    const want = Math.min(base() * view.zoom * Math.min(devicePixelRatio || 1, 2), 5000 / Math.max(...size)); if (!doc || (!force && want <= drawn * 1.05)) return;
    const mine = ++job; render?.cancel(); const page = await doc.getPage(view.page); if (mine !== job) return;
    const vp = page.getViewport({ scale: want }); const c = document.createElement('canvas'); c.width = vp.width; c.height = vp.height; c.setAttribute('role', 'img'); c.setAttribute('aria-label', `${file.name}, page ${view.page} of ${pages}`);
    render = page.render({ canvas: c, canvasContext: c.getContext('2d'), viewport: vp }); try { await render.promise; } catch { return; } if (mine !== job) return;
    drawn = want; el?.remove(); el = c; box.append(c); place();
  }
  async function open(f, v = {}) {
    const same = file?.id === f?.id; const turned = same && doc && (v.page || 1) !== view.page; view = { page: 1, zoom: 1, x: .5, y: .5, ...v };
    if (same && !turned) { place(); return; }
    if (turned) { const mine = ++job; const page = await doc.getPage(view.page = clamp(view.page, 1, pages)); if (mine !== job) return; const one = page.getViewport({ scale: 1 }); size = [one.width, one.height]; drawn = 0; await sharp(true); return; }
    const mine = ++job; file = f; task?.destroy(); task = doc = null; pages = 1; drawn = 0; el = null; box.innerHTML = ''; if (!f) return;
    box.innerHTML = '<p class="ir-wait">Opening…</p>';
    try {
      if (f.mime.startsWith('image/')) {
        const im = new Image(); im.alt = f.name; im.draggable = false; im.src = fileSrc(f); await im.decode(); if (mine !== job) return; size = [im.naturalWidth, im.naturalHeight]; el = im; box.innerHTML = ''; box.append(im); place();
      } else if (f.mime === 'application/pdf') {
        const { pdfDocument } = await import('./ocr.js'); const bytes = await (await fetch(fileSrc(f))).arrayBuffer(); if (mine !== job) return;
        task = await pdfDocument(bytes); doc = await task.promise; if (mine !== job) return; pages = doc.numPages; view.page = clamp(view.page, 1, pages);
        const one = (await doc.getPage(view.page)).getViewport({ scale: 1 }); size = [one.width, one.height]; box.innerHTML = ''; await sharp(true);
      } else { box.innerHTML = `<video src="${esc(fileSrc(f))}" controls playsinline></video>`; el = $('video', box); }
    } catch (e) { if (mine !== job && !doc) return; console.warn('[crdc] presentation', e?.message); box.innerHTML = '<p class="ir-wait">This file cannot be shown here. It may be locked or damaged.</p>'; }
    changed(false);
  }
  const zoomTo = (z, px = W() / 2, py = H() / 2) => {
    if (!el || el.tagName === 'VIDEO') return; const r = el.getBoundingClientRect(); const b = box.getBoundingClientRect(); const u = (b.left + px - r.left) / r.width; const v = (b.top + py - r.top) / r.height; z = clamp(z, 1, 12);
    const w = size[0] * base() * z; const h = size[1] * base() * z; view.zoom = z; view.x = u + (W() / 2 - px) / w; view.y = v + (H() / 2 - py) / h; place(); changed(true);
  };
  const turn = (n) => { const p = clamp(view.page + n, 1, pages); if (p !== view.page) open(file, { page: p }).then(() => changed(true)); };
  const fingers = new Map(); let pinch = 0;
  box.addEventListener('wheel', (e) => { if (!el || el.tagName === 'VIDEO') return; e.preventDefault(); const b = box.getBoundingClientRect(); zoomTo(view.zoom * Math.exp(-e.deltaY * .0016), e.clientX - b.left, e.clientY - b.top); }, { passive: false });
  box.addEventListener('pointerdown', (e) => { if (e.target.tagName === 'VIDEO' || !el) return; box.setPointerCapture(e.pointerId); fingers.set(e.pointerId, [e.clientX, e.clientY]); pinch = 0; });
  box.addEventListener('pointermove', (e) => {
    const was = fingers.get(e.pointerId); if (!was) return; fingers.set(e.pointerId, [e.clientX, e.clientY]);
    if (fingers.size === 2) { const [a, b] = [...fingers.values()]; const d = Math.hypot(a[0] - b[0], a[1] - b[1]); const r = box.getBoundingClientRect(); if (pinch) zoomTo(view.zoom * d / pinch, (a[0] + b[0]) / 2 - r.left, (a[1] + b[1]) / 2 - r.top); pinch = d; return; }
    if (view.zoom > 1) { const k = base() * view.zoom; view.x = clamp(view.x - (e.clientX - was[0]) / (size[0] * k), 0, 1); view.y = clamp(view.y - (e.clientY - was[1]) / (size[1] * k), 0, 1); place(); changed(true); }
  });
  const up = (e) => { fingers.delete(e.pointerId); pinch = 0; }; box.addEventListener('pointerup', up); box.addEventListener('pointercancel', up);
  box.addEventListener('dblclick', (e) => { const b = box.getBoundingClientRect(); zoomTo(view.zoom > 1 ? 1 : 3, e.clientX - b.left, e.clientY - b.top); });
  const ro = new ResizeObserver(() => place()); ro.observe(box);
  return { open, turn, zoomBy: (k) => zoomTo(view.zoom * k), fit: () => zoomTo(1), get file() { return file; }, get view() { return { ...view }; }, get pages() { return pages; }, get flat() { return !!el && el.tagName !== 'VIDEO'; }, close: () => { job++; ro.disconnect(); task?.destroy(); } };
}
const zoomBar = `<span class="ir-zoom"><button type="button" data-z="out" aria-label="Smaller">−</button><button type="button" data-z="fit" data-zn aria-label="Fit to the screen">100%</button><button type="button" data-z="in" aria-label="Larger">+</button></span>`;
const canFull = !!document.documentElement.requestFullscreen;
const full = (el) => (document.fullscreenElement ? document.exitFullscreen() : el.requestFullscreen()).catch(() => {});

/** The portfolio outside the room (interview page): one large window, next and previous. */
export function showFiles(files, n) {
  const d = document.createElement('dialog'); d.className = 'ir-look'; d.setAttribute('aria-label', 'Portfolio');
  d.innerHTML = `<header><strong data-t></strong><span class="ir-gap"></span><span class="ir-pages"></span>${zoomBar}${canFull ? `<button type="button" data-full aria-label="Full screen">${I.full}</button>` : ''}<button type="button" data-x aria-label="Close">${icon.close}</button></header><div class="ir-canvas"></div>
    <footer><button type="button" class="btn small ghost" data-go="-1">Previous work</button><button type="button" class="btn small ghost" data-go="1">Next work</button></footer>`;
  document.body.append(d); d.showModal(); const v = viewer($('.ir-canvas', d), () => bar());
  const bar = () => { $('[data-t]', d).textContent = files[n].name; $('[data-zn]', d).textContent = `${Math.round(v.view.zoom * 100)}%`; $('.ir-zoom', d).hidden = !v.flat; $('.ir-pages', d).innerHTML = v.pages > 1 ? `<button type="button" data-p="-1" aria-label="Previous page">‹</button> ${v.view.page} / ${v.pages} <button type="button" data-p="1" aria-label="Next page">›</button>` : ''; };
  const go = (k) => { n = (n + k + files.length) % files.length; v.open(files[n]).then(bar); }; go(0);
  d.onclick = (e) => { const b = e.target.closest('button'); if (!b) return; if (b.dataset.z) (b.dataset.z === 'fit' ? v.fit() : v.zoomBy(b.dataset.z === 'in' ? 1.4 : 1 / 1.4)); if (b.dataset.p) v.turn(+b.dataset.p); if (b.dataset.go) go(+b.dataset.go); if ('x' in b.dataset) d.close(); if ('full' in b.dataset) full(d); };
  d.addEventListener('close', () => { v.close(); d.remove(); });
}

/* ---------------------------------------------------------- the room -- */
export async function interviewRoom({ id, interview, data, done }) {
  const applicant = interview.role === 'applicant'; const team = !applicant;
  const d = document.createElement('dialog'); d.className = 'ir'; d.setAttribute('aria-label', `Interview ${interview.code}`); document.body.append(d); d.showModal(); document.documentElement.classList.add('ir-open');
  const media = { mic: true, cam: true, micId: '', camId: '', outId: '', vol: 1 }; let local = null;   // the camera test before entering
  let st = null; let call = null; let video = ''; let closed = false; let timer; let last = 0; let msgs = []; let tab = applicant ? 'files' : 'people'; let unread = 0; let files = []; let filesKey = '';
  let mode = 'follow'; let sentAt = 0; let sendT; let v = null; let quality = 'good'; let lost = 0; let active = ''; let prefer = ''; let sound = new Map(); let joined = 0;
  d.addEventListener('cancel', (e) => e.preventDefault());   // Escape never throws anybody out of an interview

  const stopLocal = () => { local?.getTracks().forEach((t) => t.stop()); local = null; };
  async function hangUp() { const c = call; call = null; if (c) { try { await c.leave(); } catch { /* already gone */ } try { await c.destroy(); } catch { /* same */ } } sound.forEach((a) => a.remove()); sound = new Map(); }
  async function shut(tell = true) {
    if (closed) return; closed = true; clearTimeout(timer); stopLocal(); v?.close(); await hangUp(); if (document.fullscreenElement) document.exitFullscreen().catch(() => {});
    if (tell) await api('leave', { id }).catch(() => {}); d.close(); d.remove(); document.documentElement.classList.remove('ir-open'); removeEventListener('beforeunload', warn); done?.();
  }
  const warn = (e) => { if (call) e.preventDefault(); };
  addEventListener('beforeunload', warn);

  /* --- camera and microphone test --- */
  async function lobby() {
    d.innerHTML = `<section class="ir-lobby"><h2>Camera and microphone</h2><div class="ir-preview"><video autoplay playsinline muted></video><p data-no hidden></p></div>
      <div class="ir-level" aria-hidden="true"><span></span></div>
      <div class="ir-switches"><button type="button" class="btn small ghost" data-m="mic" aria-pressed="true">Microphone on</button><button type="button" class="btn small ghost" data-m="cam" aria-pressed="true">Camera on</button></div>
      <div class="ir-devices"></div><p class="small">${team ? '' : 'Your interview is private. It is recorded only if everybody, including you, agrees first.'}</p>
      <div class="ir-switches"><button type="button" class="btn small ghost" data-back>Back</button><button type="button" class="btn small" data-in>${applicant ? 'Go to the waiting room' : 'Enter the room'}</button></div></section>`;
    let audio; let raf; const no = $('[data-no]', d); const bar = $('.ir-level span', d); const pic = $('.ir-preview video', d);
    const meter = () => { cancelAnimationFrame(raf); audio?.close(); audio = null; const t = local?.getAudioTracks()[0]; if (!t || !media.mic) { bar.style.width = 0; return; }
      try { audio = new AudioContext(); const an = audio.createAnalyser(); an.fftSize = 512; audio.createMediaStreamSource(new MediaStream([t])).connect(an); const buf = new Uint8Array(an.fftSize); const tick = () => { an.getByteTimeDomainData(buf); bar.style.width = `${clamp(Math.max(...buf) - 128, 0, 60) / .6}%`; raf = requestAnimationFrame(tick); }; tick(); } catch { /* only the level bar */ } };
    let gone = false;   // left while the browser was still opening the camera: it must not stay on
    const start = async () => {
      stopLocal(); let why = '';
      if (!navigator.mediaDevices?.getUserMedia) why = 'This browser cannot use a camera here. You can still see the portfolio and write.';
      else for (const want of [[true, true], [false, true], [true, false]]) {   // a device that is missing or refused does not take the other one along
        try { local = await navigator.mediaDevices.getUserMedia({ video: want[0] && media.cam && { ...(media.camId ? { deviceId: { exact: media.camId } } : {}), width: { ideal: 1280 }, height: { ideal: 720 } }, audio: want[1] && media.mic && (media.micId ? { deviceId: { exact: media.micId } } : true) }); if (!want[0]) media.cam = false; if (!want[1]) media.mic = false; why = ''; break; } catch (e) {
          if (!media.cam && !media.mic) break; why = e.name === 'NotAllowedError' ? 'The browser does not allow the camera or microphone. Allow them in the address bar for this website, then switch them on again.' : 'No camera or microphone was found, or another program is using it.'; }
      }
      if (gone) { stopLocal(); return; }
      if (!local && why) { media.cam = false; media.mic = false; }
      pic.srcObject = local; pic.hidden = !local?.getVideoTracks().length; no.textContent = why || 'The camera is off.'; no.hidden = !pic.hidden && !why;
      $$('[data-m]', d).forEach((b) => { const on = media[b.dataset.m]; b.setAttribute('aria-pressed', on); b.textContent = `${b.dataset.m === 'mic' ? 'Microphone' : 'Camera'} ${on ? 'on' : 'off'}`; });
      $('.ir-devices', d).innerHTML = await devicesHTML(); meter();
    };
    d.onchange = (e) => { const k = e.target.dataset.dev; if (k) { media[k] = e.target.value; if (k !== 'outId') start(); } };
    d.onclick = (e) => { gone ||= !!e.target.closest('[data-back], [data-in]'); const m = e.target.closest('[data-m]'); if (m) { media[m.dataset.m] = !media[m.dataset.m]; start(); } if (e.target.closest('[data-back]')) { cancelAnimationFrame(raf); audio?.close(); shut(false); } if (e.target.closest('[data-in]')) { cancelAnimationFrame(raf); audio?.close(); stopLocal(); enter(); } };
    await start();
  }
  async function devicesHTML() {
    let l = []; try { l = await navigator.mediaDevices.enumerateDevices(); } catch { /* none */ }
    const one = (kind, key, label) => { const x = l.filter((y) => y.kind === kind && y.deviceId && y.label); return x.length > (kind === 'audiooutput' ? 0 : 1) ? `<label class="field"><span>${label}</span><select data-dev="${key}">${x.map((y) => `<option value="${esc(y.deviceId)}" ${media[key] === y.deviceId ? 'selected' : ''}>${esc(y.label)}</option>`).join('')}</select></label>` : ''; };
    return one('audioinput', 'micId', 'Microphone') + one('videoinput', 'camId', 'Camera') + ('setSinkId' in HTMLMediaElement.prototype ? one('audiooutput', 'outId', 'Speaker') : '');
  }

  /* --- entering, and the state of the room --- */
  async function enter() {
    d.onchange = null; d.innerHTML = '<p class="ir-wait">Entering…</p>';
    try { st = await api('enter', { id }); } catch (e) { showError(e); shut(false); return; }
    draw(); poll();
  }
  function poll() {
    clearTimeout(timer);
    timer = setTimeout(async () => {
      try { await took(await api('state', { id, since: last })); lost = 0; } catch (e) { if (closed) return; lost++; if (e.code === 404) { toast('You no longer take part in this interview.', 'error'); shut(false); return; } }
      if (!closed) { status(); poll(); }
    }, POLL);
  }
  async function act(action, body = {}) { try { await took(await api(action, { id, since: last, ...body })); return true; } catch (e) { if (!closed) showError(e, $('[data-room-error]', d)); return false; } }
  async function took(s) {
    if (closed) return; const before = st; st = s;
    if (s.status === 'completed' || s.status === 'cancelled') { await hangUp(); ended(); return; }
    if ((before?.me?.state === 'in') !== (s.me?.state === 'in') || before?.me?.state !== s.me?.state) { if (s.me?.state !== 'in') await hangUp(); draw(); return; }
    if (s.me?.state === 'in') update(); else waiting();
  }
  const isIn = () => st?.me?.state === 'in';
  function draw() { if (isIn()) room(); else waiting(); }
  function waiting() {
    const out = st?.me?.state === 'removed';
    d.innerHTML = `<section class="ir-lobby"><h2>${out ? 'The host took you out of the room' : 'Waiting room'}</h2><p>${out ? 'You can ask to come in again.' : st?.host_here ? 'The host is here and will let you in.' : 'The host has not arrived yet. Please stay on this page.'}</p><p class="small muted">${esc(interview.when)}</p>${out ? '' : '<div class="ir-dots" aria-hidden="true"><i></i><i></i><i></i></div>'}
      <div class="ir-switches">${out ? '<button type="button" class="btn small" data-again>Ask to come in</button>' : ''}<button type="button" class="btn small ghost" data-back>Leave</button></div></section>`;
    d.onclick = (e) => { if (e.target.closest('[data-back]')) shut(); if (e.target.closest('[data-again]')) { clearTimeout(timer); enter(); } };
  }
  function ended() {
    clearTimeout(timer); v?.close(); v = null;
    d.innerHTML = `<section class="ir-lobby"><h2>The interview has ended</h2><p>${applicant ? 'Thank you. CRDC makes its decision now and writes to you.' : 'Please finish your assessment on the interview page.'}</p><div class="ir-switches"><button type="button" class="btn small" data-back>${team ? 'Go to the assessment' : 'Close'}</button></div></section>`;
    d.onclick = (e) => { if (e.target.closest('[data-back]')) shut(false); };
  }

  /* --- the room itself --- */
  const TABS = () => [['people', 'People'], ['chat', 'Chat'], ['files', 'Portfolio'], ...(team ? [['notes', 'Notes'], ['assess', 'Assessment']] : [])];
  function room() {
    d.innerHTML = `<header class="ir-top"><div><strong>${esc(applicant ? 'Interview with CRDC' : interview.person)}</strong><span class="small">${esc(interview.code)} <span data-clock></span></span></div><span class="ir-rec" data-rec hidden>Recording</span><span class="ir-gap"></span><span class="ir-net" data-net></span>${canFull ? `<button type="button" data-full aria-label="Full screen" title="Full screen">${I.full}</button>` : ''}</header>
      <div data-room-error class="ir-error"></div><div data-ask></div>
      <div class="ir-main"><section class="ir-stage"><div class="ir-pick" data-pick hidden></div>
          <div class="ir-show" data-show hidden><div class="ir-bar"><span class="ir-title" data-title></span><span class="ir-pages" data-pages></span>${zoomBar}<span class="ir-work"><button type="button" data-w="-1">Previous work</button><button type="button" data-w="1">Next work</button></span><span class="ir-gap"></span><button type="button" data-mode></button><button type="button" data-hide aria-label="Close the work">${icon.close}</button></div><div class="ir-canvas"></div></div>
          <div class="ir-screen" data-screen hidden><video autoplay playsinline muted></video><p class="small" data-screen-by></p></div>
          <div class="ir-tiles" data-tiles></div></section>
        <aside class="ir-side" data-side><nav role="tablist">${TABS().map(([k, l]) => `<button type="button" role="tab" data-tab="${k}">${l}<span class="nav-count" data-n="${k}" hidden></span></button>`).join('')}<button type="button" class="ir-side-x" data-side-x aria-label="Close the panel">${icon.close}</button></nav><div class="ir-panel" data-panel></div></aside></div>
      <footer class="ir-foot"><button type="button" data-c="mic">${I.mic}<span></span></button><button type="button" data-c="cam">${I.cam}<span></span></button>${navigator.mediaDevices?.getDisplayMedia ? `<button type="button" data-c="screen">${I.screen}<span>Share screen</span></button>` : ''}<button type="button" data-c="hand">${I.hand}<span>Raise hand</span></button><button type="button" data-c="gear">${I.gear}<span>Sound</span></button><button type="button" class="ir-open-side" data-side-open>Panel</button>
        ${st.host ? '<button type="button" data-c="rec"><span>Record</span></button>' : ''}<span class="ir-gap"></span><button type="button" class="ir-leave" data-c="leave"><span>Leave</span></button>${st.host ? '<button type="button" class="ir-end" data-c="end"><span>End interview</span></button>' : ''}</footer>`;
    v = viewer($('.ir-canvas', d), touched); d.onclick = click; d.onkeydown = keys; msgs = []; last = 0; filesKey = ''; joined = Date.now(); panel(); update(); startVideo();
  }
  const keys = (e) => { if (/^(input|textarea|select)$/i.test(e.target.tagName) || $('[data-show]', d)?.hidden) return; const k = { ArrowRight: 1, PageDown: 1, ArrowLeft: -1, PageUp: -1 }[e.key]; if (k) { e.preventDefault(); if (v.pages > 1) v.turn(k); else work(k); } };

  function update() {
    if (!$('[data-tiles]', d)) return;
    const fresh = (st.messages || []).filter((m) => m.id > last); if (fresh.length) { last = Math.max(...fresh.map((m) => m.id)); msgs.push(...fresh); if (tab !== 'chat' || !sideSeen()) unread += fresh.filter((m) => m.user && m.user !== st.me.id && Date.parse(m.at) > joined - 3e3).length; if (tab === 'chat') chat(); }
    if (st.files_key !== filesKey) { filesKey = st.files_key; api('files', { id }).then((r) => { files = r.files; if (tab === 'files' || tab === 'notes') panel(); follow(); }).catch(() => { filesKey = ''; }); } else follow();
    if (tab === 'people') people(); ask(); tiles(); status(); badges();
    const mine = $('[data-c=hand]', d); mine.setAttribute('aria-pressed', st.me.hand); $('span', mine).textContent = st.me.hand ? 'Lower hand' : 'Raise hand';
    const rec = $('[data-c=rec]', d); if (rec) { rec.hidden = !st.video; $('span', rec).textContent = { off: 'Record', asking: 'Cancel recording', on: 'Stop recording' }[st.rec]; }
    $('[data-rec]', d).hidden = st.rec !== 'on';
  }
  const sideSeen = () => getComputedStyle($('[data-side]', d)).display !== 'none';
  function badges() {
    const n = { people: st.people.filter((p) => p.state === 'waiting' || (p.hand && p.id !== st.me.id)).length, chat: tab === 'chat' && sideSeen() ? 0 : unread }; if (!n.chat) unread = 0;
    $$('[data-n]', d).forEach((b) => { b.textContent = n[b.dataset.n] || ''; b.hidden = !n[b.dataset.n]; }); const o = $('[data-side-open]', d); const sum = n.people + n.chat; o.textContent = sum ? `Panel (${sum})` : 'Panel';
  }
  function status() {
    const el = $('[data-net]', d); if (!el) return; const bad = lost > 1;
    el.textContent = bad ? 'Connection lost, trying again' : video === 'none' ? 'No video service' : video === 'joining' ? 'Connecting the video' : video === 'failed' ? 'Video not connected' : { good: 'Good connection', warning: 'Weak connection', bad: 'Very weak connection', lost: 'Video interrupted, reconnecting' }[quality] || 'Connected';
    el.dataset.q = bad || video === 'failed' ? 'bad' : video === 'on' ? quality : 'warning';
    const s = st?.started_at ? Math.max(0, Math.floor((Date.now() - Date.parse(st.started_at)) / 1000)) : null; $('[data-clock]', d).textContent = s === null ? '' : `· ${Math.floor(s / 60)} min`;
    for (const [k, on, a, b] of [['mic', call ? call.localAudio() : media.mic, 'Mute', 'Unmute'], ['cam', call ? call.localVideo() : media.cam, 'Stop camera', 'Start camera']]) { const x = $(`[data-c=${k}]`, d); x.classList.toggle('is-off', !on); $('span', x).textContent = on ? a : b; x.disabled = !call; }
    const s2 = $('[data-c=screen]', d); if (s2) { const on = !!call?.participants().local?.tracks.screenVideo && !['off', 'blocked'].includes(call.participants().local.tracks.screenVideo.state); s2.setAttribute('aria-pressed', on); $('span', s2).textContent = on ? 'Stop sharing' : 'Share screen'; s2.disabled = !call; }
  }

  /* --- questions about recording --- */
  function ask() {
    const box = $('[data-ask]', d); const need = st.rec !== 'off' && st.me.consent === null; const inside = st.people.filter((p) => p.state === 'in'); const open = inside.filter((p) => !p.consent).map((p) => p.name);
    const key = `${st.rec}|${need}|${st.host}|${open.join()}`; if (box.dataset.key === key) return; box.dataset.key = key;
    box.innerHTML = need ? `<div class="ir-ask" role="alertdialog" aria-label="Recording"><p><strong>${st.rec === 'on' ? 'This interview is being recorded.' : 'CRDC would like to record this interview.'}</strong> Picture, sound and shared screens are recorded. Only the CRDC administrator can open the recording, and it is deleted after ${st.rec_days} days. It is your choice; saying no has no effect on the interview.</p><div class="flex"><button type="button" class="btn small" data-yes>I agree</button><button type="button" class="btn small ghost" data-no>I do not agree</button></div></div>`
      : st.rec === 'asking' ? `<div class="ir-ask"><p>${open.length ? `Waiting for an answer from ${esc(open.join(', '))}.` : 'Everybody agreed to the recording.'}</p>${st.host ? `<button type="button" class="btn small" data-rec-go ${open.length ? 'disabled' : ''}>Start recording</button>` : ''}</div>` : '';
  }

  /* --- video --- */
  async function startVideo() {
    if (st.rec === 'on' && st.me.consent === null) { video = 'joining'; status(); return; }   // answers first; the answer starts the video
    video = 'joining'; status(); let r;
    try { r = await api('video', { id }); } catch (e) { video = 'failed'; status(); videoTrouble(e.message); return; }
    if (!r.ready) { video = 'none'; status(); $('[data-room-error]', d).innerHTML = `<p class="ir-note">Video and sound are not connected yet.${team ? ' The administrator adds the key of the video service to the server settings.' : ''} The portfolio and the written conversation work.</p>`; return; }
    try {
      const { default: Daily } = await import('./vendor/daily/daily-esm.js'); if (closed || !isIn()) return;
      const c = Daily.createCallObject({ dailyConfig: { avoidEval: true }, ...(media.micId ? { audioSource: media.micId } : {}), ...(media.camId ? { videoSource: media.camId } : {}) }); call = c;
      const redraw = () => { if (call === c) { tiles(); status(); } };
      for (const ev of ['participant-joined', 'participant-updated', 'participant-left', 'joined-meeting', 'track-started', 'track-stopped']) c.on(ev, redraw);
      c.on('active-speaker-change', (e) => { active = e?.activeSpeaker?.peerId || ''; redraw(); });
      c.on('network-quality-change', (e) => { quality = e?.networkState || e?.threshold || 'good'; if (quality === 'low') quality = 'warning'; if (quality === 'very-low') quality = 'bad'; status(); });
      c.on('network-connection', (e) => { quality = e?.event === 'interrupted' ? 'lost' : 'good'; status(); });
      c.on('camera-error', () => { media.cam = false; videoTrouble('The camera or microphone could not be used. Allow them in the browser for this website and check that no other program uses them.', false); });
      c.on('nonfatal-error', (e) => { if (/screen/i.test(e?.type || '')) toast('Screen sharing did not start. Allow it in the browser or in the system settings.', 'error'); });
      c.on('error', async () => { if (call !== c) return; await hangUp(); video = 'failed'; if (isIn()) { status(); videoTrouble('The video was interrupted.'); } });
      await c.join({ url: r.url, token: r.token, startVideoOff: !media.cam, startAudioOff: !media.mic }); if (call !== c) return;
      video = 'on'; quality = 'good'; $('[data-room-error]', d).innerHTML = ''; redraw();
    } catch (e) { console.warn('[crdc] video', e?.message || e?.errorMsg || e); await hangUp(); video = 'failed'; if (!closed && isIn()) { status(); videoTrouble('The video could not be connected. Check your internet connection.'); } }
  }
  function videoTrouble(text, again = true) { const b = $('[data-room-error]', d); if (b) { b.innerHTML = `<p class="ir-note">${esc(text)} ${again ? '<button type="button" class="btn small ghost" data-video>Connect the video again</button>' : ''}</p>`; } }

  const same = (el, t) => { const now = el.srcObject?.getTracks()[0]; if (now !== t) { el.srcObject = t ? new MediaStream([t]) : null; if (t) el.play?.().catch(() => { if (el.tagName === 'AUDIO') videoTrouble('The browser holds back the sound. Press “Sound” and then “Play the sound”.', false); }); } };
  const track = (p, k) => { const t = p?.tracks?.[k]; return t && (t.state === 'playable' || (p.local && t.state !== 'off')) ? t.persistentTrack || t.track || null : null; };
  function tiles() {
    const box = $('[data-tiles]', d); if (!box || !st.people) return; const ps = call ? Object.values(call.participants()) : []; const by = new Map(ps.map((p) => [p.user_id, p]));
    const list = st.people.filter((p) => p.state === 'in'); const have = new Map($$('.ir-tile', box).map((t) => [t.dataset.id, t]));
    list.forEach((p, n) => {
      let t = have.get(p.id); have.delete(p.id);
      if (!t) { t = document.createElement('figure'); t.className = 'ir-tile'; t.dataset.id = p.id; t.innerHTML = `<span class="ir-face">${esc(initials(p.name))}</span><video autoplay playsinline muted hidden></video><figcaption><span></span><small></small><i></i></figcaption>`; }
      if (box.children[n] !== t) box.insertBefore(t, box.children[n] || null);
      const q = by.get(p.id); const cam = track(q, 'video'); const pic = $('video', t); same(pic, cam); pic.hidden = !cam; pic.classList.toggle('is-me', p.id === st.me.id); $('.ir-face', t).hidden = !!cam;
      $('figcaption span', t).textContent = p.name + (p.id === st.me.id ? ' (you)' : ''); $('figcaption small', t).textContent = ROLE[p.role]; $('figcaption i', t).textContent = [p.hand ? 'Hand raised' : '', q && !track(q, 'audio') ? 'Muted' : ''].filter(Boolean).join(' · ');
      t.classList.toggle('is-speaking', !!q && q.session_id === active); t.classList.toggle('has-hand', !!p.hand);
    });
    have.forEach((t) => t.remove()); box.dataset.count = list.length;
    // Sound of everybody else, whatever is on the stage.
    const want = new Map(ps.filter((p) => !p.local).flatMap((p) => ['audio', 'screenAudio'].map((k) => [`${p.session_id}-${k}`, track(p, k)]).filter(([, t]) => t)));
    sound.forEach((a, k) => { if (!want.has(k)) { a.remove(); sound.delete(k); } });
    want.forEach((t, k) => { let a = sound.get(k); if (!a) { a = document.createElement('audio'); a.autoplay = true; d.append(a); sound.set(k, a); if (media.outId) a.setSinkId?.(media.outId).catch(() => {}); } a.volume = media.vol; same(a, t); });
    // A shared screen and a work can both be there: the newest is shown, and both can be chosen.
    const sharer = ps.find((p) => track(p, 'screenVideo')); const scr = $('[data-screen]', d); const work = !!v?.file; const both = work && sharer;
    if (!sharer && prefer === 'screen') prefer = ''; if (sharer && scr.dataset.by !== sharer.session_id) prefer = 'screen'; scr.dataset.by = sharer?.session_id || '';
    const showScreen = sharer && (!work || prefer === 'screen'); same($('video', scr), sharer ? track(sharer, 'screenVideo') : null); scr.hidden = !showScreen; if (sharer) $('[data-screen-by]', scr).textContent = sharer.local ? 'You are sharing your screen.' : `${sharer.user_name || 'Somebody'} shares the screen.`;
    $('[data-show]', d).hidden = !work || showScreen; box.classList.toggle('is-strip', work || !!sharer);
    const pick = $('[data-pick]', d); pick.hidden = !both; if (both) pick.innerHTML = `<button type="button" data-prefer="screen" aria-pressed="${!!showScreen}">Shared screen</button><button type="button" data-prefer="work" aria-pressed="${!showScreen}">Portfolio</button>`;
  }

  /* --- presenting a work --- */
  const works = () => files.filter((f) => !f.general);
  function follow() {
    const s = st.show; const mine = s?.by === st.me.id;
    if (mode === 'present' && (!s || !mine) && Date.now() - sentAt > 4000) { mode = 'follow'; if (s) toast('Somebody else is presenting now.'); }
    if (mode === 'follow') { const f = s && works().find((x) => x.id === s.file); if (f && !mine) { v.open(f, { page: s.page, zoom: s.zoom, x: s.x, y: s.y }).then(bar); if (s.at !== follow.at) { if (follow.file !== s.file) prefer = 'work'; follow.at = s.at; follow.file = s.file; } } else if (!s && v.file) v.open(null); else if (mine && f && !v.file) { mode = 'present'; v.open(f, s).then(bar); } }
    bar();
  }
  function touched(byHand) { if (byHand && mode === 'follow') mode = 'own'; if (byHand && mode === 'present') share(); bar(); }
  function share() { clearTimeout(sendT); sendT = setTimeout(async () => { if (mode !== 'present' || !v?.file) return; sentAt = Date.now(); await act('show', { file: v.file.id, ...v.view }); }, 350); }
  function openWork(f, present) { prefer = 'work'; mode = present ? 'present' : 'own'; sentAt = Date.now(); v.open(f).then(() => { bar(); tiles(); }); if (present) share(); tiles(); if (matchMedia('(max-width: 900px)').matches) $('[data-side]', d).classList.remove('is-open'); }
  function work(k) { const l = works(); if (!l.length) return; const n = l.findIndex((f) => f.id === v.file?.id); if (mode === 'follow') mode = 'own'; v.open(l[(n + k + l.length) % l.length]).then(bar); if (mode === 'present') share(); }
  function bar() {
    if (!v || !$('[data-show]', d)) return; const f = v.file; if (f) {
      const by = st.show && st.show.by !== st.me.id ? st.people?.find((p) => p.id === st.show.by)?.name : '';
      $('[data-title]', d).textContent = f.name; $('[data-pages]', d).innerHTML = v.pages > 1 ? `<button type="button" data-p="-1" aria-label="Previous page">‹</button> ${v.view.page} / ${v.pages} <button type="button" data-p="1" aria-label="Next page">›</button>` : ''; $('.ir-show [data-zn]', d).textContent = `${Math.round(v.view.zoom * 100)}%`; $('.ir-show .ir-zoom', d).hidden = !v.flat; $('.ir-work', d).hidden = works().length < 2;
      const b = $('[data-mode]', d); b.textContent = mode === 'present' ? 'Stop presenting' : mode === 'own' && by ? `Follow ${by}` : mode === 'follow' && by ? `${by} presents` : 'Present to everybody'; b.disabled = mode === 'follow' && !!by; b.classList.toggle('is-on', mode === 'present'); $('[data-hide]', d).hidden = mode === 'follow' && !!by;
    }
    tiles();
  }

  /* --- the panel --- */
  function panel() {
    $$('[data-tab]', d).forEach((b) => b.setAttribute('aria-selected', b.dataset.tab === tab)); const box = $('[data-panel]', d); box.onscroll = null; box.innerHTML = '';
    if (tab === 'people') people();
    if (tab === 'chat') { box.innerHTML = `<div class="ir-chat" data-chat aria-live="polite"></div><form class="ir-say">${team ? '<label class="small"><input type="checkbox" name="team"> Only to the interviewers</label>' : ''}<textarea name="body" rows="2" maxlength="2000" placeholder="Write a message or a question" aria-label="Message"></textarea><button class="btn small">Send</button></form>`; chat(); const f = $('form', box);
      f.onsubmit = async (e) => { e.preventDefault(); const text = f.body.value.trim(); if (!text) return; f.body.value = ''; if (!(await act('say', { body: text, team: !!f.team?.checked }))) f.body.value = text; }; f.body.onkeydown = (e) => { if (e.key === 'Enter' && !e.shiftKey) { e.preventDefault(); f.requestSubmit(); } }; }
    if (tab === 'files') {
      const l = works(); box.innerHTML = `${applicant ? '<label class="btn small ghost ir-add">Add work<input type="file" multiple accept="image/jpeg,image/png,image/webp,application/pdf,video/mp4,video/webm,video/quicktime" data-add></label><p class="small">Pictures, PDFs and short videos, up to 20 MB each. They stay with your application.</p>' : ''}
        ${l.map((f) => `<article class="ir-file"><button type="button" class="ir-thumb" data-look="${esc(f.id)}" aria-label="Open ${esc(f.name)}">${f.mime.startsWith('image/') ? `<img src="${esc(fileSrc(f))}" alt="" loading="lazy">` : `<span>${f.mime === 'application/pdf' ? 'PDF' : 'Video'}</span>`}</button><div><strong>${esc(f.name)}</strong><span class="small">${esc(f.label)}</span><span class="flex"><button type="button" class="chip" data-look="${esc(f.id)}">${applicant ? 'Open' : 'Look at it alone'}</button><button type="button" class="chip" data-present="${esc(f.id)}">Present</button>${team ? `<button type="button" class="chip ir-star" data-mark="${esc(f.id)}" aria-pressed="${!!f.marked}">${I.star} Important</button>` : ''}</span></div></article>`).join('') || '<p class="small">No works yet.</p>'}`;
    }
    if (tab === 'notes') box.innerHTML = `<p class="small">Only you see these notes. They are saved while you type.</p>${files.map((f) => `<div class="field"><label for="n-${esc(f.id)}">${f.general ? 'General notes' : `${f.marked ? 'Important: ' : ''}${esc(f.name)}`}</label><textarea id="n-${esc(f.id)}" rows="${f.general ? 6 : 2}" maxlength="8000" data-note="${esc(f.id)}">${esc(f.note || '')}</textarea></div>`).reverse().join('')}`;
    if (tab === 'assess') { box.innerHTML = '<div class="ir-paper"></div>'; assessment($('.ir-paper', box), id, data); }
    badges();
  }
  function chat() { const c = $('[data-chat]', d); if (!c) return; const end = c.scrollHeight - c.scrollTop - c.clientHeight < 60 || !c.children.length; c.innerHTML = msgs.map((m) => `<p class="${m.user ? (m.user === st.me.id ? 'is-me' : '') : 'is-line'} ${m.team ? 'is-team' : ''}">${m.user ? `<strong>${esc(m.name)}${m.team ? ', only interviewers' : ''}</strong>` : ''}<span>${esc(m.body)}</span></p>`).join('') || '<p class="is-line">No messages yet.</p>'; if (end) c.scrollTop = c.scrollHeight; }
  function people() {
    const box = $('[data-panel]', d); const key = JSON.stringify([st.people.map((p) => [p.id, p.state, p.hand, p.host]), st.host]); if (box.dataset.key === key && box.children.length) return; box.dataset.key = key;
    const row = (p) => `<li><span class="ir-face">${esc(initials(p.name))}</span><div><strong>${esc(p.name)}${p.id === st.me.id ? ' (you)' : ''}</strong><span class="small">${ROLE[p.role]}${p.host && p.role !== 'administrator' ? ', host' : ''}${p.hand ? ' · hand raised' : ''}</span>
        ${st.host && p.id !== st.me.id ? `<span class="flex">${p.state === 'waiting' ? `<button type="button" class="chip is-main" data-p-act="admit" data-u="${esc(p.id)}">Let in</button><button type="button" class="chip" data-p-act="remove" data-u="${esc(p.id)}">Refuse</button>` : `${p.hand ? `<button type="button" class="chip" data-p-act="hand" data-u="${esc(p.id)}">Lower hand</button>` : ''}${call ? `<button type="button" class="chip" data-p-act="mute" data-u="${esc(p.id)}">Mute</button>` : ''}${p.role === 'administrator' ? '' : `<button type="button" class="chip" data-p-act="hold" data-u="${esc(p.id)}">To the waiting room</button><button type="button" class="chip" data-p-act="remove" data-u="${esc(p.id)}">Remove</button>`}`}</span>` : ''}</div></li>`;
    const w = st.people.filter((p) => p.state === 'waiting'); const i = st.people.filter((p) => p.state === 'in').sort((a, b) => (a.hand || '9').localeCompare(b.hand || '9'));
    box.innerHTML = `${w.length ? `<h3>In the waiting room</h3><ul class="ir-people">${w.map(row).join('')}</ul>` : ''}<h3>In the room (${i.length})</h3><ul class="ir-people">${i.map(row).join('')}</ul>`;
  }
  let noteT = {};
  d.addEventListener('input', (e) => { const n = e.target.dataset?.note; if (!n) return; const f = files.find((x) => x.id === n); f.note = e.target.value; clearTimeout(noteT[n]); noteT[n] = setTimeout(() => api('mark', { id, file: n, marked: !!f.marked, note: f.note }).catch(showError), 600); });
  d.addEventListener('change', async (e) => {
    if (!('add' in (e.target.dataset || {}))) return; const pick = [...e.target.files]; e.target.value = ''; const { data: { user } } = await (await (await import('./database.js')).supabase()).auth.getUser();
    for (const f of pick) try { const [u] = await uploadFiles([f], { folder: `${user.id}/collab` }); files = (await api('item_add', { id, path: u.path, name: f.name })).files; if (tab === 'files') panel(); } catch (x) { showError(x, $('[data-room-error]', d)); }
  });

  async function click(e) {
    const b = e.target.closest('button'); if (!b) return; const x = b.dataset;
    if (x.tab) { tab = x.tab; panel(); } if ('sideOpen' in x) { $('[data-side]', d).classList.toggle('is-open'); badges(); } if ('sideX' in x) $('[data-side]', d).classList.remove('is-open'); if ('full' in x) full(d);
    if (x.prefer) { prefer = x.prefer; tiles(); } if (x.z) (x.z === 'fit' ? v.fit() : v.zoomBy(x.z === 'in' ? 1.4 : 1 / 1.4)); if (x.p) v.turn(+x.p); if (x.w) work(+x.w);
    if (x.look) openWork(files.find((f) => f.id === x.look), false); if (x.present) openWork(files.find((f) => f.id === x.present), true);
    if (x.mark) { const f = files.find((y) => y.id === x.mark); f.marked = !f.marked; b.setAttribute('aria-pressed', f.marked); api('mark', { id, file: f.id, marked: f.marked, note: f.note }).catch(showError); }
    if ('mode' in x) { if (mode === 'present') { mode = 'own'; bar(); await act('show', { file: '' }); } else if (mode === 'own' && st.show && st.show.by !== st.me.id) { mode = 'follow'; follow(); } else { mode = 'present'; sentAt = Date.now(); share(); bar(); } }
    if ('hide' in x) { const was = mode; mode = 'own'; v.open(null); tiles(); if (was === 'present') await act('show', { file: '' }); mode = st.show && st.show.by !== st.me.id ? 'own' : 'follow'; if (mode === 'own' && st.show) toast('You no longer see the presentation. Open the work again in “Portfolio”.'); }
    if ('video' in x) { await hangUp(); startVideo(); }
    if ('yes' in x || 'no' in x) { const first = st.rec === 'on' && !call; if ('no' in x && first && !(await confirmDialog('Not be recorded?', 'The recording then stops for everybody.', 'Stop the recording'))) return; if (await act('consent', { yes: 'yes' in x }) && first) startVideo(); }
    if ('recGo' in x) act('record_start');
    if (x.pAct === 'mute') { const p = Object.values(call.participants()).find((y) => y.user_id === x.u); if (p) call.updateParticipant(p.session_id, { setAudio: false }); toast('Muted. They can unmute themselves.'); }
    if (x.pAct === 'hand') act('hand', { on: false, user: x.u });
    if (['admit', 'hold'].includes(x.pAct)) act(x.pAct, { user: x.u });
    if (x.pAct === 'remove' && await confirmDialog('Take this person out?', 'They can ask to come in again, and a host decides.', 'Take out')) act('remove', { user: x.u });
    const c = x.c; if (!c) return;
    if (c === 'mic') { media.mic = !call.localAudio(); await call.setLocalAudio(media.mic); setTimeout(status, 300); }
    if (c === 'cam') { media.cam = !call.localVideo(); await call.setLocalVideo(media.cam); setTimeout(status, 300); }
    if (c === 'screen') { if (b.getAttribute('aria-pressed') === 'true') call.stopScreenShare(); else call.startScreenShare({ displayMediaOptions: { video: true, audio: true } }); }
    if (c === 'hand') act('hand', { on: !st.me.hand });
    if (c === 'gear') soundWindow();
    if (c === 'rec') { if (st.rec === 'off') { if (await confirmDialog('Record this interview?', `Everybody in the room is asked first. The recording is kept for ${st.rec_days} days and only the administrator can open it. The video service charges for recorded minutes.`, 'Ask everybody')) act('record_ask'); } else act('record_stop'); }
    if (c === 'leave' && await confirmDialog('Leave the interview?', 'You can come back while it is running.', 'Leave')) shut();
    if (c === 'end' && await confirmDialog('End the interview for everybody?', 'The room closes. This does not accept or decline the applicant.', 'End interview')) act('end');
  }
  async function soundWindow() {
    const html = await devicesHTML(); const p = dialog({ title: 'Sound and camera', body: `<div class="ir-devices">${html}</div><label class="field"><span>Volume of the others</span><input type="range" min="0" max="1" step=".05" value="${media.vol}" data-vol></label><p><button type="button" class="btn small ghost" data-play>Play the sound</button></p>` });
    const w = $$('dialog.modal').at(-1); w.onchange = async (e) => { const k = e.target.dataset.dev; if (!k) return; media[k] = e.target.value; try { if (k === 'outId') sound.forEach((a) => a.setSinkId?.(media.outId)); else await call?.setInputDevicesAsync(k === 'micId' ? { audioDeviceId: media.micId } : { videoDeviceId: media.camId }); } catch (x) { showError(x); } };
    w.addEventListener('input', (e) => { if ('vol' in e.target.dataset) { media.vol = +e.target.value; sound.forEach((a) => { a.volume = media.vol; }); } }); $('[data-play]', w).onclick = () => { sound.forEach((a) => a.play().catch(() => {})); $('[data-room-error]', d).innerHTML = ''; }; await p;
  }
  await lobby();
}
