// FILE #512 · Sign in / register / reset password · see docs/FILE-MAP.md
/* ==========================================================================
   CRDC — Sign in, registration and password reset
   Four windows, each with its own sign-in and "Forgot password?" page:
   customer/ (visitors & students), collaborator/, admin/login + reset (staff),
   admin/administrator + administrator-reset. Passwords go over HTTPS to the
   server, which checks them and decides which window an account belongs to.
   ========================================================================== */
import { $, esc, url, qs, validate, setBusy, notice, showError, configNotice, confirmDialog } from './components.js';
import { supabase, must, getSetting, saveSetting, invoke, listEntries, listArtworks, artCover } from './database.js';
import { isConfigured } from './config.js';
import { captchaToken } from './captcha.js';
import { currentProfile, nextUrl, rememberWindow } from './session.js';
import { passkeysAvailable, signInWithPasskey } from './passkey.js';
import { markSignedIn } from './idle.js';

const view = () => $('[data-view]');
/* Sign-in pages: a sheet of old paper in ink — the founder's own drawing along the bottom, a short welcome and a
   rotating "glimpse" of CRDC on the left (what it is, what it does, research, art, where it is from — from the site's own
   settings and published records; the administrator can replace the lines in Settings > Sign-in pages), the form on the right.
   Every window uses the same sign-in and the server checks the account's role. */
/** Plain text: no tags, one line, cut near n characters at a sentence or a word. */
const short = (t, n = 170) => {
  const s = String(t || '').replace(/<[^>]+>/g, ' ').replace(/&nbsp;/g, ' ').replace(/\s+/g, ' ').trim(); if (s.length <= n) return s;
  const first = s.match(/^.{40,}?[.?!](\s|$)/)?.[0]?.trim(); if (first && first.length <= n) return first;
  const cut = s.lastIndexOf(' ', n - 1);
  return `${s.slice(0, cut > 60 ? cut : n).replace(/[,;:\s—–-]+$/, '')}…`;
};
const IMG = 'assets/images/';
/** The glimpse of the site: settings first (they fall back to the starter texts), then published research, art and journal. */
async function siteSlides() {
  const safe = (p, d = []) => p.catch(() => d);
  const [site, home, about, research, works, journal] = await Promise.all([safe(getSetting('site'), {}), safe(getSetting('page:home'), {}), safe(getSetting('page:about'), {}),
    isConfigured() ? safe(listEntries('research', { limit: 2 })) : [], isConfigured() ? safe(listArtworks({ featured: true, limit: 2 })) : [], isConfigured() ? safe(listEntries('journal', { order: 'date', limit: 1 })) : []]);
  const out = [];
  const add = (o) => { if (o.title || o.text) out.push(o); };
  add({ section: 'What CRDC is', title: site.tagline || '', text: short(about.intro || site.founded_note), image: IMG + 'works/strata-of-becoming.jpg' });
  add({ section: 'What we do', title: site.descriptor || '', text: short(home.intro_text || home.hero_text), image: IMG + 'works/marble-relief-framed.jpg' });
  const r = research.find((x) => x.cover);
  add(r ? { section: `Research${r.category ? ` · ${r.category}` : ''}`, title: r.title, text: short(r.summary), image: r.cover }
    : { section: 'Research', title: home.lab_title || '', text: short(home.lab_text), image: IMG + 'research/discs-apparatus.jpg' });
  const w = works.map((x) => ({ x, image: artCover(x) })).find((y) => y.image);
  if (w) add({ section: `Art${w.x.series ? ` · ${w.x.series.split(' — ')[0]}` : ''}`, title: w.x.title, text: [w.x.year, w.x.medium].filter(Boolean).join(' · '), image: w.image });
  const j = journal.find((x) => x.cover);
  if (j) add({ section: 'Daily Journal', title: j.title, text: short(j.summary || j.excerpt), image: j.cover });
  if (site.address) add({ section: 'Where we are from', title: site.address, text: short(site.founded_note), image: IMG + 'works/leaf-map-on-lal-mati.jpg' });
  return out;
}
const KIND = {
  customer: { tone: 'is-ivory auth-tone-visitor', eyebrow: 'Visitors & students' },
  student: { tone: 'is-ivory auth-tone-visitor', eyebrow: 'Student collaborators' },
  collab: { tone: 'is-ivory auth-tone-collab auth-tone-artist', eyebrow: 'Artist collaborators' },
  staff: { tone: 'is-ivory auth-tone-collab auth-tone-team', eyebrow: 'CRDC team' },
  admin: { tone: 'is-ivory auth-tone-collab auth-tone-team auth-tone-admin', eyebrow: 'Administration' },
};
/** The other sign-in windows, listed at the side of each one. */
const SIDE = {
  customer: [['admin', 'Admin login'], ['student', 'Student collaborator login'], ['collab', 'Artist collaborator login']],
  student: [['customer', 'Visitor & student login'], ['collab', 'Artist collaborator login']],
  collab: [['customer', 'Visitor & student login'], ['admin', 'Admin login']],
  staff: [['admin', 'Administrator login'], ['customer', 'Visitor & student login']],
  admin: [['staff', 'Staff login'], ['customer', 'Visitor & student login']],
};
const card = (title, lede, inner, kind = 'customer') => `
  <section class="auth auth-paper ${KIND[kind].tone}">
    <div class="auth-sheet">
      <header class="auth-top">
        <a class="auth-brand" href="${url('index.html')}"><span class="auth-emblem"><img src="${url('assets/logo/crdc-mark-ivory.svg')}" alt=""></span><img class="auth-word" src="${url('assets/logo/crdc-wordmark-ivory.svg')}" alt="CRDC"></a>
        <span class="auth-full" data-auth-full data-edit="full">Chitrankan Research &amp; Development Centre</span>
        <nav class="auth-nav" aria-label="CRDC"><a href="${url('about.html')}">About</a><a href="${url('research.html')}">Research</a><a href="${url('education.html')}">Programs</a></nav>
      </header>
      <div class="auth-intro">
        <p class="auth-hello" data-edit="hello">A space for<br>research and creation.</p>
        <span class="auth-rule" aria-hidden="true"></span>
        <p class="auth-fields" data-edit="fields">Art <i>·</i> Design <i>·</i> Materials<br>Culture <i>·</i> Experimentation</p>
        <div class="auth-glimpse" aria-label="About CRDC" aria-roledescription="slideshow"><div class="auth-says" data-slides></div><div class="auth-dots" data-dots></div></div>
      </div>
      <div class="auth-panel"><div class="auth-card">
        <p class="eyebrow" data-edit="eyebrow">${esc(KIND[kind].eyebrow)}</p>
        <h1 data-edit="title">${esc(title)}</h1><p class="muted" data-edit="lede" ${lede ? '' : 'hidden'}>${esc(lede || '')}</p>
        ${qs('timeout') === '1' ? notice('info', 'You were signed out. ', 'For your security CRDC signs accounts out after a period without activity. Please sign in again.') : ''}
        ${isConfigured() ? '' : configNotice('Accounts')}
        ${inner}
      </div></div>
      <nav class="auth-side" aria-label="Other sign-in pages">${SIDE[kind].map(([w, label]) => `<a href="${url(WINDOWS[w])}" data-link="${w}" data-edit="link_${w}">${esc(label)}</a>`).join('')}</nav>
      <div class="auth-sketch" aria-hidden="true"></div>
      <p class="auth-foot" data-edit="foot">Estd 2019 <b aria-hidden="true">|</b> India</p>
    </div>
  </section>`;

/* Artist collaborator window: the links to the other windows sit level with the Sign in button. */
function alignSide() {
  const side = $('.auth-side'); const card = $('.auth-card'); if (!side || !card) return;
  const place = () => {
    const btn = [...card.querySelectorAll('form:not([hidden]) button[type=submit]')][0]; const box = side.offsetParent; if (!btn || !box) return;
    const top = btn.getBoundingClientRect().top + btn.offsetHeight / 2 - box.getBoundingClientRect().top;
    side.style.setProperty('--side-y', `${Math.round(top)}px`);
  };
  place(); new ResizeObserver(place).observe(card); addEventListener('resize', place);
}

/* "Arrange" (?arrange=1, the administrator only): drag the links to the other windows, change the writing and the background.
   Saved in site_settings 'login_layout' per window: link places in % of the page (screens wider than 900 px; phones keep
   them under the card), text {key: words} and bg (a site or Media Library picture). The server cleans it (Sessions::cleanLayout). */
const WIDE = '(min-width: 901px)';
const LINK_KEYS = (p) => Object.keys(p || {}).filter((k) => k !== 'text' && k !== 'bg');
function setLinks(p) {
  const nav = $('.auth-side'); if (!nav) return;
  const links = [...nav.querySelectorAll('[data-link]')];
  if (p?.collab && !p.student) p = { ...p, student: { x: p.collab.x, y: Math.min(100, p.collab.y + 7) } };   // places saved before this link existed
  const on = !!p && links.every((a) => p[a.dataset.link]) && matchMedia(WIDE).matches;
  nav.classList.toggle('is-free', on);
  links.forEach((a) => { const q = on ? p[a.dataset.link] : null; a.style.left = q ? `${q.x}%` : ''; a.style.top = q ? `${q.y}%` : ''; });
}
/** Words as typed → page markup: line breaks kept; the dots and the bar in the two decorated lines keep their look. */
function wordsHTML(key, t) {
  let h = esc(t).replace(/\n/g, '<br>');
  if (key === 'fields') h = h.replace(/ · /g, ' <i>·</i> ');
  if (key === 'foot') h = h.replace(/ \| /g, ' <b aria-hidden="true">|</b> ');
  return h;
}
/** The words in an element as typed: its text, with line breaks (not the capitals that styling shows). */
function wordsOf(el) {
  let t = '';
  const walk = (n) => n.childNodes.forEach((c) => { if (c.nodeType === 3) t += c.nodeValue; else if (c.nodeName === 'BR') t += '\n'; else if (c.nodeName === 'DIV' || c.nodeName === 'P') { if (t && !t.endsWith('\n')) t += '\n'; walk(c); } else walk(c); });
  walk(el);
  return t.replace(/\u00a0/g, ' ').replace(/[ \t]+/g, ' ').replace(/ *\n */g, '\n').trim();
}
function setWords(text) {
  for (const el of document.querySelectorAll('.auth-paper [data-edit]')) {
    const t = text?.[el.dataset.edit]; if (!t) continue;
    el.innerHTML = wordsHTML(el.dataset.edit, t); el.hidden = false;
    if (el.dataset.edit === 'full') el.dataset.own = '1';
  }
}
function setBackground(bg) {
  const sheet = $('.auth-sheet'); if (!sheet) return;
  sheet.classList.toggle('has-own-bg', !!bg);
  const src = bg && new URL(/^(https?:)?\//.test(bg) ? bg : url(bg), location.href).href;   // site pictures are kept as site paths
  if (src) sheet.style.setProperty('--auth-bg', `url("${src.replace(/["\\\s]/g, '')}")`); else sheet.style.removeProperty('--auth-bg');
}
async function applyLayout(kind, words = true) {
  let saved = {};
  try { saved = isConfigured() ? (await getSetting('login_layout')) || {} : {}; } catch { /* the usual page */ }
  const p = saved[kind]; if (!p) return;
  if (words) setWords(p.text);   // the writing was made for the sign-in form
  setBackground(p.bg);
  if (LINK_KEYS(p).length) { setLinks(p); addEventListener('resize', () => { if (!document.body.classList.contains('auth-arranging')) setLinks(p); }); }
}

async function arrange(kind) {
  const nav = $('.auth-side'); const sheet = $('.auth-sheet'); if (!nav || !sheet) return;
  const saved = { ...(((await getSetting('login_layout')) || {})[kind] || {}) };
  document.body.classList.add('auth-arranging');
  const bar = document.createElement('div'); bar.className = 'auth-arrange-bar'; bar.setAttribute('role', 'region'); bar.setAttribute('aria-label', 'Arrange this sign-in page');
  bar.innerHTML = `<div class="auth-arrange-tabs" role="group" aria-label="What to change">
      <button type="button" class="btn small" data-a-mode="move" aria-pressed="true">Move the links</button>
      <button type="button" class="btn small ghost" data-a-mode="words" aria-pressed="false">Change the writing</button>
      <button type="button" class="btn small ghost" data-a-bg>Change the background…</button>
      <button type="button" class="btn small ghost" data-a-bg-off ${saved.bg ? '' : 'hidden'}>Usual background</button>
      <button type="button" class="auth-arrange-min" data-a-min aria-expanded="true" title="Make this bar small to see the whole page">Hide ▴</button></div>
    <p data-a-help></p>
    <div class="auth-arrange-do"><button type="button" class="btn small" data-a-save>Save</button><button type="button" class="btn small ghost" data-a-reset>Reset this page</button>
    <a class="btn small ghost" href="${location.pathname}">Done</a><span class="small" data-a-status aria-live="polite"></span></div>`;
  document.body.append(bar);
  const say = (t) => { $('[data-a-status]', bar).textContent = t; };
  $('[data-a-min]', bar).onclick = (e) => { const min = bar.classList.toggle('is-min'); e.currentTarget.textContent = min ? 'Arrange ▾' : 'Hide ▴'; e.currentTarget.setAttribute('aria-expanded', String(!min)); };
  const HELP = { move: 'Drag the links to the other sign-in pages where you want them (or select one and use the arrow keys). Phones keep them under the sign-in box.',
    words: 'Click any writing on the page (the name, the welcome, the title, the links, the line at the bottom) and type. Press Save when done.' };
  const links = [...nav.querySelectorAll('[data-link]')];
  const edits = [...document.querySelectorAll('.auth-paper [data-edit]')];
  const first = Object.fromEntries(edits.map((el) => [el.dataset.edit, wordsOf(el)]));
  const wide = matchMedia(WIDE).matches;
  const cur = {}; let moved = LINK_KEYS(saved).length > 0; let bg = saved.bg || '';
  if (wide) {
    const r0 = sheet.getBoundingClientRect();
    links.forEach((a) => { const r = a.getBoundingClientRect(); cur[a.dataset.link] = { x: (r.left - r0.left) / r0.width * 100, y: (r.top - r0.top) / r0.height * 100 }; });
    setLinks(cur);
  }
  let mode = 'move';
  const setMode = (m) => {
    mode = m; $('[data-a-help]', bar).textContent = HELP[m] + (m === 'move' && !wide ? ' On this narrow screen the links cannot be moved: use a computer or a tablet held sideways.' : '');
    bar.querySelectorAll('[data-a-mode]').forEach((b) => { const on = b.dataset.aMode === m; b.setAttribute('aria-pressed', String(on)); b.classList.toggle('ghost', !on); });
    document.body.classList.toggle('auth-arrange-words', m === 'words');
    edits.forEach((el) => { if (m === 'words') { el.setAttribute('contenteditable', 'plaintext-only'); el.hidden = false; } else el.removeAttribute('contenteditable'); });
  };
  bar.querySelectorAll('[data-a-mode]').forEach((b) => { b.onclick = () => setMode(b.dataset.aMode); });
  edits.forEach((el) => el.addEventListener('input', () => say('Not saved yet.')));
  const fix = (a, x, y) => {
    const box = sheet.getBoundingClientRect(); const r = a.getBoundingClientRect();
    const mx = 100 - r.width / box.width * 100; const my = 100 - r.height / box.height * 100;
    cur[a.dataset.link] = { x: Math.round(Math.max(0, Math.min(mx, x)) * 100) / 100, y: Math.round(Math.max(0, Math.min(my, y)) * 100) / 100 };
    a.style.left = `${cur[a.dataset.link].x}%`; a.style.top = `${cur[a.dataset.link].y}%`; moved = true; say('Not saved yet.');
  };
  links.forEach((a) => {
    a.setAttribute('aria-roledescription', 'movable link'); a.title = 'Drag to move';
    a.addEventListener('click', (e) => e.preventDefault());
    a.addEventListener('pointerdown', (e) => {
      if (mode !== 'move' || !wide) return;
      e.preventDefault(); a.setPointerCapture(e.pointerId); a.classList.add('is-moving');
      const box = sheet.getBoundingClientRect(); const r = a.getBoundingClientRect(); const dx = e.clientX - r.left; const dy = e.clientY - r.top;
      const move = (m) => fix(a, (m.clientX - dx - box.left) / box.width * 100, (m.clientY - dy - box.top) / box.height * 100);
      const up = () => { a.classList.remove('is-moving'); a.removeEventListener('pointermove', move); a.removeEventListener('pointerup', up); a.removeEventListener('pointercancel', up); };
      a.addEventListener('pointermove', move); a.addEventListener('pointerup', up); a.addEventListener('pointercancel', up);
    });
    a.addEventListener('keydown', (e) => {
      if (mode !== 'move' || !wide) return;
      const d = { ArrowLeft: [-1, 0], ArrowRight: [1, 0], ArrowUp: [0, -1], ArrowDown: [0, 1] }[e.key]; if (!d) return;
      e.preventDefault(); const k = e.shiftKey ? 2 : 0.25; const p = cur[a.dataset.link]; fix(a, p.x + d[0] * k, p.y + d[1] * k);
    });
  });
  // Background: upload a picture or choose one from the Media Library (the same chooser as the rest of the administration)
  $('[data-a-bg]', bar).onclick = async (e) => {
    const b = e.currentTarget; setBusy(b, true);
    try {
      const [{ ctx }, { pickAndUpload }] = await Promise.all([import('./admin/shell.js'), import('./editor/media.js')]);
      if (!ctx.access) { ctx.db = await supabase(); const { data, error } = await ctx.db.functions.invoke('my-access', { body: {} }); if (error) throw error; ctx.access = data; ctx.perms = new Set(data.permissions || []); }
      const [pic] = await pickAndUpload('image/*', { section: 'sign-in' });
      if (pic?.url) { bg = pic.url; setBackground(bg); $('[data-a-bg-off]', bar).hidden = false; say('Not saved yet.'); }
    } catch (err) { say(`Could not change the background: ${err.message || err}`); }
    finally { setBusy(b, false); }
  };
  $('[data-a-bg-off]', bar).onclick = (e) => { bg = ''; setBackground(''); e.currentTarget.hidden = true; say('Not saved yet.'); };
  const store = async (b, change) => {
    setBusy(b, true);
    try { const all = { ...((await getSetting('login_layout')) || {}) }; change(all); await saveSetting('login_layout', all); return true; }
    catch (err) { say(`Could not save: ${err.message || err}`); return false; }
    finally { setBusy(b, false); }
  };
  $('[data-a-save]', bar).onclick = async (e) => {
    const text = { ...(saved.text || {}) };
    edits.forEach((el) => { const t = wordsOf(el); const k = el.dataset.edit; if (t !== first[k] || text[k]) { if (t) text[k] = t; else delete text[k]; } });
    const win = { ...(moved ? cur : {}), ...(Object.keys(text).length ? { text } : {}), ...(bg ? { bg } : {}) };
    if (await store(e.currentTarget, (all) => { if (Object.keys(win).length) all[kind] = win; else delete all[kind]; })) say('Saved. Everyone sees this page like this now.');
  };
  $('[data-a-reset]', bar).onclick = async (e) => {
    if (!(await confirmDialog('Reset this page?', 'The links, the writing and the background go back to the design.', 'Reset'))) return;
    if (await store(e.currentTarget, (all) => { delete all[kind]; })) { say('Back to the design.'); setTimeout(() => location.reload(), 600); }
  };
  setMode('move');
}

async function slideshow() {
  const box = $('[data-slides]'); if (!box) return;
  let cfg = null;
  try { cfg = isConfigured() ? await getSetting('login_slides') : null; } catch { /* the site's own lines */ }
  getSetting('site').then((site) => { const f = $('[data-auth-full]'); if (f && !f.dataset.own && site?.expansion) f.textContent = site.expansion; }).catch(() => {});
  const slides = (cfg?.slides?.length ? cfg.slides : await siteSlides().catch(() => [])).filter((s) => s.title || s.text);
  if (!slides.length) return;
  box.innerHTML = slides.map((s, i) => `<div class="auth-say ${i ? '' : 'is-on'}" ${i ? 'aria-hidden="true"' : ''}>
    ${s.section ? `<p class="auth-say-section">${esc(s.section)}</p>` : ''}${s.title ? `<p class="auth-say-title">${esc(s.title)}</p>` : ''}${s.text ? `<p class="auth-say-text">${esc(s.text)}</p>` : ''}</div>`).join('');
  const dots = $('[data-dots]');
  if (slides.length < 2) return;
  dots.innerHTML = slides.map((s, i) => `<button type="button" aria-label="Show line ${i + 1} of ${slides.length}${s.section ? `: ${esc(s.section)}` : ''}" ${i ? '' : 'aria-current="true"'} data-dot="${i}"></button>`).join('');
  const says = [...box.children]; let at = 0; let t;
  const show = (n) => {
    says[at].classList.remove('is-on'); says[at].setAttribute('aria-hidden', 'true'); dots.children[at].removeAttribute('aria-current');
    at = (n + says.length) % says.length;
    says[at].classList.add('is-on'); says[at].removeAttribute('aria-hidden'); dots.children[at].setAttribute('aria-current', 'true');
  };
  const run = () => { clearInterval(t); if (!matchMedia('(prefers-reduced-motion: reduce)').matches) t = setInterval(() => { if (!document.hidden) show(at + 1); }, (cfg?.interval || 7) * 1000); };
  dots.onclick = (e) => { const d = e.target.closest('[data-dot]'); if (d) { show(Number(d.dataset.dot)); run(); } };
  run();
}

const pw = (name, label, ac) => `<div class="field"><label for="${name}">${label}</label>
  <div class="pw"><input id="${name}" name="${name}" type="password" required minlength="10" autocomplete="${ac}"><button type="button" class="link small" data-show>Show</button></div></div>`;

function wireShow() {
  view().addEventListener('click', (e) => {
    const b = e.target.closest('[data-show]'); if (!b) return;
    const i = b.previousElementSibling; i.type = i.type === 'password' ? 'text' : 'password'; b.textContent = i.type === 'password' ? 'Show' : 'Hide';
  });
}

/* ---------------------------------------------------------------- login -- */
const WINDOWS = { customer: 'customer/login.html', student: 'collaborator/student.html', collab: 'collaborator/login.html', staff: 'admin/login.html', admin: 'admin/administrator.html' };
/** Which sign-in window an account belongs to (the same accounts and checks everywhere; only the door differs). */
const RESETS = { customer: 'customer/reset.html', student: 'customer/reset.html?student=1', collab: 'collaborator/reset.html', staff: 'admin/reset.html', admin: 'admin/administrator-reset.html' };
const windowOf = (p) => (!p || p.role === 'customer' ? 'customer' : p.role === 'admin' ? 'admin' : p.staff_type === 'collaborator' ? 'collab' : 'staff');

/** The same, with student collaborators told apart from visitors: only the server knows them. */
async function belongsTo(p) {
  const w = windowOf(p); if (w !== 'customer') return w;
  try { const a = await invoke('students', { action: 'access' }); return a.studio ? 'student' : a.suspended ? 'suspended' : 'customer'; } catch { return 'customer'; }
}
/** Collaborators may type their ID (CRDC-SCL-…, CRDC-ACL-…) in the place of the email address. */
const WITH_ID = ['student', 'collab'];
const idField = (kind, id = 'email', cls = 'auth-ic auth-ic-mail') => (WITH_ID.includes(kind) ? `<div class="field ${cls}"><label for="${id}">User ID or email address</label><input id="${id}" name="email" type="text" required autocomplete="username" autocapitalize="none" spellcheck="false" placeholder="User ID or email address"></div>`
  : `<div class="field ${cls}"><label for="${id}">Email address</label><input id="${id}" name="email" type="email" required autocomplete="email" placeholder="Email address"></div>`);

/** A wrong-window message carries a link to the right window. */
const fail = (err, status) => (err?.html ? (status.innerHTML = `<div class="notice error" role="alert"><strong>Another sign-in page. </strong>${err.html}</div>`) : showError(err, status));

/** Where an account goes after signing in: the page it came from, else its own dashboard or studio. */
async function homeFor(p) {
  const w = windowOf(p);
  if (w === 'collab') return nextUrl(url('collaborator/dashboard.html'));   // artist collaborators: their own dashboard
  if (w !== 'customer') return nextUrl(url('admin/dashboard.html'));   // staff, administrator
  return nextUrl(url((await belongsTo(p)) === 'student' ? 'collaborator/dashboard.html' : 'customer/dashboard.html'));   // student collaborators: theirs
}

async function login(kind) {
  // kind: 'customer' (visitors and students), 'student' (student collaborators), 'collab' (artist collaborators), 'staff' (employees) or 'admin' (the administrator)
  const student = kind === 'student'; const admin = kind !== 'customer' && !student; const collab = kind === 'collab';
  const invite = kind === 'customer' && qs('invite') === '1';
  view().innerHTML = card(collab ? 'Artist collaboration sign in' : student ? 'Student collaborator sign in' : kind === 'staff' ? 'Staff sign in' : kind === 'admin' ? 'Administrator sign in' : invite ? 'Open your CRDC account' : 'Sign in — please visit our world.',
    collab ? 'For CRDC’s artist collaborators: your studio, posts, artwork submissions and the sections you were given.' : student ? 'For students CRDC has accepted as collaborators: your dashboard, MY STUDIO, posts and approvals.' : kind === 'staff' ? 'For CRDC employees and assistants.' : kind === 'admin' ? 'Restricted to the CRDC administrator.'
      : invite ? 'CRDC has prepared something for you. Enter your email address to receive a one-time code; once you enter it, your booking, quotation or payment appears in your account.' : '', `
    <form class="form" novalidate data-login>
      ${idField(kind)}
      ${pw('password', 'Password', 'current-password').replace('minlength="10"', 'placeholder="Password"').replace('class="field"', 'class="field auth-ic auth-ic-lock"')}
      <div class="auth-row small"><label class="auth-remember"><input type="checkbox" name="remember" data-remember> Remember me</label><a href="${url(RESETS[kind])}">Forgot password?</a></div>
      ${admin || student ? '' : `<p class="auth-create"><a href="${url('customer/register.html')}${location.search}">Create an account.</a></p>`}
      <div class="field" data-mfa-field hidden><label for="mfa_code">6-digit code from the email</label><input id="mfa_code" name="mfa_code" inputmode="numeric" autocomplete="one-time-code" pattern="[0-9]{6}" maxlength="6"></div>
      <div data-status aria-live="polite"></div>
      <div class="auth-actions">
        <button class="btn" type="submit" ${isConfigured() ? '' : 'disabled'}>Sign in</button>
        ${admin ? '' : `<button class="btn ghost" type="button" data-use-code ${isConfigured() ? '' : 'disabled'}>Email me a code</button>`}
      </div>
      ${passkeysAvailable() ? `<button class="btn ghost full-w mt-1" type="button" data-passkey ${isConfigured() ? '' : 'disabled'}>Sign in with Face ID / fingerprint</button>` : ''}
      ${collab ? `<p class="small muted">Collaborators sign in with their password and a code we email to them. New here? Send an <a href="${url('customer/collaborate.html')}">Artist Collaboration request</a> from your visitor &amp; student account. <a href="${url('customer/login.html')}">Back to the visitor &amp; student sign-in</a></p>`
        : student ? `<p class="small muted">Not a collaborator yet? Send a <a href="${url('customer/collaborate.html')}">Student Collaboration request</a> from your visitor &amp; student account.</p>`
        : kind === 'staff' ? `<p class="small muted">Staff sign in with their password and a code we email to them. The administrator uses the <a href="${url(WINDOWS.admin)}">administrator sign-in</a>.</p>`
        : kind === 'admin' ? `<p class="small muted">The administrator signs in with a password and a code we email. CRDC employees use the <a href="${url(WINDOWS.staff)}">staff sign-in</a>.</p>` : ''}

    </form>
    <form class="form" novalidate data-otp hidden>
      ${idField(kind, 'otp_email')}
      <div class="field" data-code-field hidden><label for="otp_code">6-digit code from the email</label><input id="otp_code" name="code" inputmode="numeric" autocomplete="one-time-code" pattern="[0-9]{6}" maxlength="6"></div>
      <div data-status aria-live="polite"></div>
      <button class="btn full-w" type="submit" ${isConfigured() ? '' : 'disabled'}>Email me a code</button>
      <p class="small"><a href="#" data-use-password>Sign in with a password instead</a></p>
    </form>`, kind);
  wireShow();
  slideshow();
  if (collab) alignSide();
  if (!isConfigured()) return;
  const already = await currentProfile();
  if (qs('arrange') === '1' && already?.role === 'admin') { await applyLayout(kind); await arrange(kind); return; }   // the administrator arranges the page
  applyLayout(kind);
  if (already && !admin) { location.replace(await homeFor(already)); return; }
  const form = $('[data-login]');
  const otp = $('[data-otp]');
  const swap = (toCode) => { form.hidden = toCode; otp.hidden = !toCode; (toCode ? otp.email : form.email).value = (toCode ? form.email : otp.email).value; (toCode ? otp.email : form.email).focus(); };
  $('[data-use-code]', form)?.addEventListener('click', (e) => { e.preventDefault(); swap(true); });
  $('[data-use-password]', otp).addEventListener('click', (e) => { e.preventDefault(); swap(false); });
  if (invite) {   // from an email CRDC sent: sign in with a code sent to that address
    swap(true); if (qs('email')) otp.email.value = qs('email').slice(0, 255);
  }
  const afterSignIn = async (db) => {
    const profile = await currentProfile();
    const belongs = await belongsTo(profile);
    // A student collaborator who signs in at the visitors' window is taken to their own dashboard.
    if (belongs !== kind && !(kind === 'customer' && ['student', 'suspended'].includes(belongs))) {   // each window is for its own accounts
      await db.auth.signOut({ scope: 'local' });
      if (belongs === 'suspended') throw new Error('Your collaborator account is suspended. Please write to CRDC.');
      const where = { customer: ['the visitor & student sign-in', WINDOWS.customer], student: ['the student collaborator sign-in', WINDOWS.student], collab: ['the artist collaborator sign-in', WINDOWS.collab], staff: ['the staff sign-in', WINDOWS.staff], admin: ['the administrator sign-in', WINDOWS.admin] }[belongs];
      const e = new Error(belongs === 'customer' && student ? 'This is a visitor & student account, not a student collaborator account.' : belongs === 'customer' && admin ? 'This account does not have CRDC team access.' : `This account signs in through ${where[0]}.`);
      e.html = `${esc(e.message)} <a href="${url(where[1])}">Open ${esc(where[0])}</a>`;
      throw e;
    }
    rememberWindow(WINDOWS[kind]);   // after a sign-out this browser goes back to the same window
    markSignedIn(!!$('[data-remember]')?.checked);   // this browser session only, unless "Remember me" (js/idle.js)
    if (windowOf(profile) === 'customer') await db.rpc('claim_requests'); // link earlier form submissions made with this email
    location.replace(await homeFor(profile));
  };
  $('[data-passkey]', form)?.addEventListener('click', async (e) => {
    const btn = e.currentTarget; const status = $('[data-status]', form);
    setBusy(btn, true, 'Waiting for Face ID / fingerprint…');
    try {
      const db = await supabase();
      await signInWithPasskey(db);
      await afterSignIn(db);
    } catch (err) { fail(err, status); setBusy(btn, false); }
  });
  otp.addEventListener('submit', async (e) => {
    e.preventDefault();
    const codeField = $('[data-code-field]', otp);
    const sending = codeField.hidden;
    otp.code.required = !sending;
    if (!validate(otp)) return;
    const btn = $('button[type=submit]', otp); const status = $('[data-status]', otp);
    setBusy(btn, true, sending ? 'Sending…' : 'Signing in…');
    try {
      const db = await supabase();
      const email = otp.email.value.trim();
      if (sending) {
        const { error } = await db.auth.signInWithOtp({ email, options: { shouldCreateUser: kind === 'customer', captchaToken: await captchaToken(otp) } });
        if (error) throw new Error(/rate|many/i.test(error.message) ? 'Too many codes requested. Please wait a few minutes.' : error.message);
        codeField.hidden = false; otp.email.readOnly = true;
        status.innerHTML = notice('success', 'Check your email. ', `If ${email} can sign in, a 6-digit code is on its way. It works for 10 minutes.`);
        setBusy(btn, false); btn.textContent = 'Sign in'; otp.code.focus();
        return;
      }
      const { error } = await db.auth.verifyOtp({ email, token: otp.code.value.trim(), type: 'email' });
      if (error) throw new Error(/expired|invalid/i.test(error.message) ? 'That code is wrong or has expired. Check the email, or ask for a new code.' : error.message);
      await afterSignIn(db);
    } catch (err) { fail(err, status); setBusy(btn, false); if (!codeField.hidden) btn.textContent = 'Sign in'; }
  });
  form.addEventListener('submit', async (e) => {
    e.preventDefault();
    if (!validate(form)) return;
    const btn = $('button[type=submit]', form); const status = $('[data-status]', form);
    const mfa = $('[data-mfa-field]', form);
    setBusy(btn, true, 'Signing in…');
    try {
      const db = await supabase();
      const email = form.email.value.trim();
      if (!mfa.hidden) {
        // Second step for staff: the code emailed after the password was accepted
        const { error } = await db.auth.verifyOtp({ email, token: form.mfa_code.value.trim(), type: 'email' });
        if (error) throw new Error(/expired|invalid/i.test(error.message) ? 'That code is wrong or has expired. Sign in with your password again for a new code.' : error.message);
        await afterSignIn(db);
        return;
      }
      const { error } = await db.auth.signInWithPassword({ email, password: form.password.value, options: { captchaToken: await captchaToken(form) } });
      if (error?.code === 'mfa_required') {
        mfa.hidden = false; form.mfa_code.required = true; form.email.readOnly = true; form.password.readOnly = true;
        status.innerHTML = notice('success', 'Check your email. ', 'Password accepted. Enter the 6-digit code we just emailed you. It works for 10 minutes.');
        setBusy(btn, false); btn.textContent = 'Confirm code'; form.mfa_code.focus();
        return;
      }
      if (error) throw new Error(/invalid/i.test(error.message) ? 'Email or password is incorrect.' : /confirm/i.test(error.message) ? 'Please confirm your email address first — check your inbox.' : error.message);
      await afterSignIn(db);
    } catch (err) { fail(err, status); setBusy(btn, false); if (!mfa.hidden) btn.textContent = 'Confirm code'; }
  });
}

/* ------------------------------------------------------------- register -- */
/* Registration details, also used by "Complete your profile" (js/customer.js). The server checks them again (api/lib/Accounts.php). */
export const EDUCATION = ['School', 'Diploma or certificate', 'Undergraduate', 'Graduate', 'Postgraduate', 'Doctorate', 'Self-taught', 'Other'];
export function detailsFields(p = {}) {
  const v = (k) => esc(p[k] || '');
  const today = new Date().toISOString().slice(0, 10);
  return `<div class="field"><label for="first_name">First name</label><input id="first_name" name="first_name" required autocomplete="given-name" maxlength="80" value="${v('first_name')}"></div>
      <div class="field"><label for="middle_name">Middle name</label><input id="middle_name" name="middle_name" autocomplete="additional-name" maxlength="80" value="${v('middle_name')}">
        <label class="check small mt-0"><input type="checkbox" name="no_middle_name" ${p.first_name && !p.middle_name ? 'checked' : ''}> I have no middle name</label></div>
      <div class="field"><label for="last_name">Surname</label><input id="last_name" name="last_name" required autocomplete="family-name" maxlength="80" value="${v('last_name')}"></div>
      <div class="field"><label for="birth_date">Date of birth</label><input id="birth_date" name="birth_date" type="date" required autocomplete="bday" min="1900-01-01" max="${today}" value="${v('birth_date')}"></div>
      <div class="field"><label for="phone">Contact number (with country code)</label><input id="phone" name="phone" type="tel" required autocomplete="tel" placeholder="+91 98xxxxxxxx" pattern="\\+?[0-9][0-9 \\(\\)\\-]{6,24}" value="${v('phone')}"></div>
      <div class="field"><label for="education">Education</label><select id="education" name="education" required><option value="">Choose…</option>${EDUCATION.map((e) => `<option ${p.education === e ? 'selected' : ''}>${esc(e)}</option>`).join('')}${p.education && !EDUCATION.includes(p.education) ? `<option selected>${v('education')}</option>` : ''}</select></div>
      <div class="field"><label for="discipline">Field of education or practice</label><input id="discipline" name="discipline" required maxlength="160" placeholder="e.g. Painting, Architecture, Chemistry" value="${v('discipline')}"></div>
      <p class="small muted">Your date of birth, contact number and education stay private: they are never shown on the website.</p>`;
}
export function checkDetails(form) {
  const none = form.no_middle_name?.checked;
  form.middle_name.required = !none;
  form.middle_name.setCustomValidity(!none && !form.middle_name.value.trim() ? 'Enter your middle name, or tick “I have no middle name”' : '');
}
export const readDetails = (form) => ({
  first_name: form.first_name.value.trim(), middle_name: form.no_middle_name?.checked ? '' : form.middle_name.value.trim(), no_middle_name: !!form.no_middle_name?.checked,
  last_name: form.last_name.value.trim(), birth_date: form.birth_date.value, phone: form.phone.value.trim(), education: form.education.value, discipline: form.discipline.value.trim(),
  full_name: [form.first_name.value, form.no_middle_name?.checked ? '' : form.middle_name.value, form.last_name.value].map((x) => x.trim()).filter(Boolean).join(' '),
});

async function register() {
  view().innerHTML = card('Create an account', 'Keep your bookings, artwork orders, commissions and invoices in one place.', `
    <form class="form" novalidate data-register>
      ${detailsFields({})}
      <div class="field"><label for="email">Email address</label><input id="email" name="email" type="email" required autocomplete="email"></div>
      ${pw('password', 'Password (at least 10 characters)', 'new-password')}
      ${pw('password2', 'Repeat password', 'new-password')}
      <label class="check"><input type="checkbox" name="terms" required> I accept the <a href="${url('privacy.html')}" target="_blank">privacy policy and terms</a>.</label>
      <label class="check"><input type="checkbox" name="marketing"> Send me the CRDC newsletter.</label>
      <div data-status aria-live="polite"></div>
      <button class="btn full-w" type="submit" ${isConfigured() ? '' : 'disabled'}>Create account</button>
      <p class="small">Already registered? <a href="${url('customer/login.html')}${location.search}">Sign in</a></p>
    </form>`);
  wireShow();
  const form = $('[data-register]');
  form.addEventListener('submit', async (e) => {
    e.preventDefault();
    form.password2.setCustomValidity(form.password.value === form.password2.value ? '' : 'Passwords do not match');
    checkDetails(form);
    if (!validate(form)) return;
    const btn = $('button[type=submit]', form); const status = $('[data-status]', form);
    setBusy(btn, true, 'Creating account…');
    try {
      const db = await supabase();
      const next = nextUrl(url('customer/dashboard.html'));
      const { data, error } = await db.auth.signUp({
        email: form.email.value.trim(), password: form.password.value,
        options: { captchaToken: await captchaToken(form), data: readDetails(form), emailRedirectTo: new URL(url('customer/login.html') + '?next=' + encodeURIComponent(next), location.href).href },
      });
      if (error) throw new Error(error.message);
      if (data.session) {
        if (form.marketing.checked) await db.from('profiles').update({ marketing_opt_in: true }).eq('id', data.user.id);
        location.replace(next);
      } else {
        form.innerHTML = notice('success', 'Check your email. ', `We have sent a confirmation link to ${form.email.value.trim()}. Open it to activate your account, then sign in.`);
      }
    } catch (err) { fail(err, status); setBusy(btn, false); }
  });
}

/* ---------------------------------------------------------------- reset -- */
async function reset() {
  // The reset link signs the person in and lands here. The database client may already have
  // read and cleared the address (#...type=recovery), so a signed-in visitor also gets the form.
  const linkError = /error_code=|error=access_denied/.test(location.hash);
  let recovery = /type=recovery/.test(location.hash) || /type=recovery/.test(location.search);
  if (!recovery && isConfigured()) {
    try { const db = await supabase(); recovery = !!(await db.auth.getSession()).data?.session; } catch { /* stay on the request form */ }
  }
  const who = qs('student') === '1' ? 'student' : 'customer';
  view().innerHTML = card(recovery ? 'Choose a new password' : 'Reset your password', recovery ? '' : 'We will email you a secure link to choose a new password.', recovery ? `
    <form class="form" novalidate data-newpw>${pw('password', 'New password (at least 10 characters)', 'new-password')}${pw('password2', 'Repeat password', 'new-password')}
      <div data-status aria-live="polite"></div><button class="btn full-w" type="submit">Save password</button></form>` : `
    <form class="form" novalidate data-request>
      ${idField(who, 'email', '')}
      <div data-status aria-live="polite"></div><button class="btn full-w" type="submit" ${isConfigured() ? '' : 'disabled'}>Send reset link</button>
      <p class="small"><a href="${url(WINDOWS[who])}">Back to sign in</a></p></form>`, who);
  wireShow();
  if (linkError && !recovery) $('[data-request] [data-status]').innerHTML = notice('error', 'That link has expired or was already used. ', 'Ask for a new one below.');
  const req = $('[data-request]');
  req?.addEventListener('submit', async (e) => {
    e.preventDefault(); if (!validate(req)) return;
    const btn = $('button[type=submit]', req); setBusy(btn, true, 'Sending…');
    try {
      const db = await supabase();
      const { error } = await db.auth.resetPasswordForEmail(req.email.value.trim(), { redirectTo: new URL(url('customer/reset.html'), location.href).href, captchaToken: await captchaToken(req) });
      if (error) throw new Error(error.message);
      // Same message whether or not the address exists (no account enumeration)
      req.innerHTML = notice('success', 'Email sent. ', 'If an account exists for that address, a reset link is on its way. The link expires after one hour.');
    } catch (err) { showError(err, $('[data-status]', req)); setBusy(btn, false); }
  });
  const np = $('[data-newpw]');
  np?.addEventListener('submit', async (e) => {
    e.preventDefault();
    np.password2.setCustomValidity(np.password.value === np.password2.value ? '' : 'Passwords do not match');
    if (!validate(np)) return;
    const btn = $('button[type=submit]', np); setBusy(btn, true, 'Saving…');
    try {
      const db = await supabase();
      must(await db.auth.updateUser({ password: np.password.value }));
      const me = await currentProfile();
      const staff = me && me.role !== 'customer'; const collaborator = ['student', 'collab'].includes(await belongsTo(me));
      np.innerHTML = notice('success', 'Password updated. ', 'You are signed in.') + `<p class="mt-1"><a class="btn" href="${url(collaborator ? 'collaborator/dashboard.html' : staff ? 'admin/dashboard.html' : 'customer/dashboard.html')}">${collaborator ? 'Open my dashboard' : staff ? 'Open the administration area' : 'Go to my account'}</a></p>`;
    } catch (err) { showError(err, $('[data-status]', np)); setBusy(btn, false); }
  });
}

/* Staff, artist collaborators and the administrator, each in their own window. The link in the email (#t=…) only opens
   this form; it signs nobody in. A staff member's or collaborator's new password works once the administrator approves it. */
async function teamReset(kind) {
  const needsApproval = kind !== 'admin';
  const token = new URLSearchParams(location.hash.slice(1)).get('t');
  let expired = false;
  if (token && isConfigured()) {
    history.replaceState(null, '', location.pathname);   // the secret does not stay in the address or the history
    try { await invoke('team-reset', { token }); } catch (err) { expired = err.message || 'That link does not work.'; }
  }
  const choose = token && !expired;
  view().innerHTML = card(choose ? 'Choose a new password' : 'Reset your password',
    choose ? (needsApproval ? 'It will work after the CRDC administrator approves it. Until then your present password stays valid.' : '')
      : `We will email you a secure link to choose a new password.${needsApproval ? ' The administrator approves it before it works.' : ''}`, choose ? `
    <form class="form" novalidate data-newpw>${pw('password', 'New password (at least 10 characters)', 'new-password')}${pw('password2', 'Repeat password', 'new-password')}
      <div data-status aria-live="polite"></div><button class="btn full-w" type="submit">${needsApproval ? 'Send for approval' : 'Save password'}</button></form>` : `
    <form class="form" novalidate data-request>
      ${idField(kind)}
      <div data-status aria-live="polite"></div><button class="btn full-w" type="submit" ${isConfigured() ? '' : 'disabled'}>Send reset link</button>
      <p class="small"><a href="${url(WINDOWS[kind])}">Back to sign in</a></p></form>`, kind);
  wireShow();
  slideshow();
  if (kind === 'collab') alignSide();
  applyLayout(kind, false);
  const back = `<p class="mt-1"><a class="btn" href="${url(WINDOWS[kind])}">Go to sign in</a></p>`;
  if (expired) $('[data-status]').innerHTML = notice('error', '', expired);
  const req = $('[data-request]');
  req?.addEventListener('submit', async (e) => {
    e.preventDefault(); if (!validate(req)) return;
    const btn = $('button[type=submit]', req); setBusy(btn, true, 'Sending…');
    try {
      const db = await supabase();
      const { error } = await db.auth.resetPasswordForEmail(req.email.value.trim(), { redirectTo: new URL(url(RESETS[kind]), location.href).href, captchaToken: await captchaToken(req) });
      if (error) throw new Error(error.message);
      req.innerHTML = notice('success', 'Email sent. ', 'If an account exists for that address, a reset link is on its way. The link expires after one hour.') + back;
    } catch (err) { showError(err, $('[data-status]', req)); setBusy(btn, false); }
  });
  const np = $('[data-newpw]');
  np?.addEventListener('submit', async (e) => {
    e.preventDefault();
    np.password2.setCustomValidity(np.password.value === np.password2.value ? '' : 'Passwords do not match');
    if (!validate(np)) return;
    const btn = $('button[type=submit]', np); setBusy(btn, true, 'Saving…');
    try {
      const r = await invoke('team-reset', { token, password: np.password.value });
      np.innerHTML = (r.pending ? notice('success', 'Sent for approval. ', 'The administrator has been told. We email you when your new password works; until then use your present one.')
        : notice('success', 'Password updated. ', 'Sign in with your new password.')) + back;
    } catch (err) { showError(err, $('[data-status]', np)); setBusy(btn, false); }
  });
}

/* The password link of the onboarding email (#t=…): works once, for 72 hours. Nobody is signed in by it. */
async function setup() {
  const token = new URLSearchParams(location.hash.slice(1)).get('t') || ''; let who = null; let wrong = '';
  history.replaceState(null, '', location.pathname);   // the link does not stay in the address bar
  if (isConfigured()) try { who = await invoke('collab-accounts', { action: 'setup_check', token }); } catch (err) { wrong = err.message; }
  const kind = who?.kind === 'artist' ? 'collab' : 'student';
  view().innerHTML = card(who ? `Welcome, ${who.name.split(' ')[0]}` : 'This link does not work', who ? `Choose the password of your ${who.kind === 'artist' ? 'Artist' : 'Student'} Collaborator account.` : '', who ? `
    <form class="form" novalidate data-setup><p>Your User ID is <strong>${esc(who.code)}</strong>. Please keep it.</p><input type="text" name="username" value="${esc(who.code)}" autocomplete="username" hidden>
      ${pw('password', 'New password (at least 10 characters)', 'new-password')}${pw('password2', 'Repeat password', 'new-password')}
      <div data-status aria-live="polite"></div><button class="btn full-w" type="submit">Save password</button></form>`
    : `${notice('error', '', wrong || 'Open the link from your email again.')}<p class="mt-1"><a class="btn" href="${url(RESETS.student)}">Ask for a new link by email</a></p><p class="small"><a href="${url(WINDOWS.student)}">Student collaborator sign-in</a> · <a href="${url(WINDOWS.collab)}">Artist collaborator sign-in</a></p>`, kind);
  wireShow(); slideshow(); if (kind === 'collab') alignSide(); applyLayout(kind, false);
  const f = $('[data-setup]');
  f?.addEventListener('submit', async (e) => {
    e.preventDefault(); f.password2.setCustomValidity(f.password.value === f.password2.value ? '' : 'Passwords do not match'); if (!validate(f)) return;
    const btn = $('button[type=submit]', f); setBusy(btn, true, 'Saving…');
    try { await invoke('collab-accounts', { action: 'setup', token, password: f.password.value }); try { const db = await supabase(); await db.auth.signOut({ scope: 'local' }); } catch { /* nobody was signed in */ }
      f.innerHTML = notice('success', 'Password saved. ', `Sign in with ${who.code} or your email address.`) + `<p class="mt-1"><a class="btn" href="${url(WINDOWS[kind])}">Go to sign in</a></p>`; } catch (err) { showError(err, $('[data-status]', f)); setBusy(btn, false); }
  });
}

export async function render(page) {
  if (page === 'collaborator-setup') return setup();
  if (page === 'customer-register') return register();
  if (page === 'customer-reset') return reset();
  if (page.endsWith('-reset')) return teamReset(page === 'staff-reset' ? 'staff' : page === 'administrator-reset' ? 'admin' : 'collab');
  return login(page === 'admin-login' ? 'staff' : page === 'administrator-login' ? 'admin' : page === 'collaborator-login' ? 'collab' : page === 'student-login' ? 'student' : 'customer');
}
