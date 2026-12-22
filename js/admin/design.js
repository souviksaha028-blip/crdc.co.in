// FILE #733 · Homepage Design Studio (live preview, sections, section editor, colours, AI assistant, approval) · see docs/FILE-MAP.md
/* ==========================================================================
   CRDC Admin — Homepage Design Studio

   The real homepage runs in a frame (index.html?design-preview) at desktop,
   tablet or phone width; every change is sent to it at once. Nothing reaches
   the public website until it is published:
     - the administrator publishes directly (each published state is kept in
       the version history, and any version can be restored);
     - employees and collaborators save a draft and submit it; only the
       administrator approves and publishes. Sections the administrator locks
       (and a locked theme) cannot be changed by them; the server checks this.
   Unsaved work is kept in this browser, so a reload loses nothing.
   ========================================================================== */
import { $, $$, esc, url, toast, showError, confirmDialog, dialog } from '../components.js';
import { getSetting, saveSetting, invoke, listArtworkCategories, listArtworkSeries } from '../database.js';
import { ctx, area, setActions } from './shell.js';
import { drafts, review, usesDrafts, openDraft, draftBar, draftButtons, wireDraft, historyPanel, statusPill, logVisit } from './review.js';
import { PAGES, NEVER_HIDDEN, builtinsOf, pageDef, FEEDS, TYPES, SURFACES, defaultDesign, sectionLabel as label0, isColor, safeUrl } from '../design.js';
import { GROUPS, SITE_PAGES, isCustomId } from '../sitepages.js';
import { openColorPicker, contrast } from './colorpicker.js';
import { fontChoices } from '../typography.js';

/**
 * Which page is being designed (?page=…): the homepage, any other public page (js/sitepages.js), or a page created
 * here (page:<address>). Set by render() once a created page's name is known.
 */
const ASKED = new URLSearchParams(location.search).get('page') || 'home';
let PAGE = 'home';
let P = PAGES.home;
let HOME = true;
let KEY = P.key;
let LOCAL = 'crdc-design-work';
const sectionLabel = (s) => label0(s, PAGE);
/** "Homepage section" / "Artwork page section" */
let OWN = `${P.name} section`;
let pageName = P.name.toLowerCase();
function choosePage(id, created) {
  PAGE = id; P = pageDef(id, created); HOME = id === 'home'; KEY = P.key;
  LOCAL = HOME ? 'crdc-design-work' : `crdc-design-work:${PAGE}`;
  OWN = `${P.name} section`; pageName = P.custom ? `page “${P.name}”` : P.name.toLowerCase();
}
/** The address of a page in the studio. */
const studioUrl = (id) => url(`admin/design.html${id === 'home' ? '' : `?page=${encodeURIComponent(id)}`}`);
/** The page frame's address with ?design-preview added. */
const previewSrc = (file) => `${url(file)}${file.includes('?') ? '&' : '?'}design-preview=1`;
const neverHidden = (s) => !HOME && s.type === 'builtin' && NEVER_HIDDEN.includes(s.key);
const DEVICES = { desktop: [1366, 'Desktop'], tablet: [834, 'Tablet'], mobile: [390, 'Mobile'] };
const THEME_COLORS = [['bg', 'Page background'], ['heading', 'Headings'], ['text', 'Body text'], ['muted', 'Quiet text'], ['accent', 'Accent (numbers, small marks)'],
  ['button_bg', 'Button'], ['button_text', 'Button text'], ['button_hover_bg', 'Button on hover'], ['button_hover_text', 'Button text on hover'],
  ['border', 'Borders & lines'], ['link_hover', 'Links on hover'], ['nav_bg', 'Navigation bar'], ['nav_text', 'Navigation text'], ['footer_bg', 'Footer'], ['footer_text', 'Footer text']];
const SECTION_COLORS = THEME_COLORS.slice(0, 11).map(([k, l]) => [k, k === 'bg' ? 'Section background' : l]);
/** Fonts to choose from: the built-in ones and the uploaded ones that are switched on (Fonts & typography). */
let fontManifest = null;
const FONTS = () => [['', 'As designed'], ...fontChoices(fontManifest).map((c) => [c.key, `${c.name}${c.builtin ? '' : ' (uploaded)'}`])];
const POSITIONS = [['center', 'Centre'], ['top', 'Top'], ['bottom', 'Bottom'], ['left', 'Left'], ['right', 'Right'], ['top left', 'Top left'], ['top right', 'Top right'], ['bottom left', 'Bottom left'], ['bottom right', 'Bottom right']];
const EXAMPLES = ['Create an elegant art museum homepage', 'Use dark navy, antique gold and warm ivory', 'Make the homepage feel calm and minimal, with more space between sections',
  'Put the Daily Journal and student work near the top', 'Give the opening a darker, more dramatic look'];

/** The page headings as written in the pages (shown as placeholders). */
const HERO_DEFAULT = {
  artworks: { eyebrow: 'Artworks', title: 'Works that keep the record of their making.', text: 'Original works with certificates of authenticity. Prices on request unless shown.' },
  gallery: { eyebrow: 'Gallery', title: 'Surfaces, close enough to touch.', text: 'Select any image to view it full screen.' },
  studio: { eyebrow: 'Chitrankan Studio', title: 'Inside the studio.', text: 'The space, the process, the surfaces and the people at work.' },
};
/** The heading as the page shows it before any design (read from the preview frame, same site). */
function frameHero() {
  try {
    const doc = $('[data-frame]')?.contentDocument; const hero = doc?.querySelector('.page-hero'); if (!hero) return {};
    const t = (sel) => hero.querySelector(sel)?.dataset.dsOrig ?? hero.querySelector(sel)?.textContent.trim() ?? '';
    return { eyebrow: t('[data-hero-eyebrow]'), title: t('[data-hero-title]'), text: t('[data-hero-lede]') };
  } catch { return {}; }
}
const clone = (v) => JSON.parse(JSON.stringify(v));
const same = (a, b) => JSON.stringify(a) === JSON.stringify(b);
const get = (o, path) => path.split('.').reduce((x, k) => (x == null ? undefined : x[k]), o);
function set(o, path, v) {
  const ks = path.split('.'); let x = o;
  ks.slice(0, -1).forEach((k) => { if (x[k] == null || typeof x[k] !== 'object') x[k] = {}; x = x[k]; });
  const last = ks.at(-1);
  if (v === undefined || v === '' || v === null) delete x[last]; else x[last] = v;
}
/** Uploaded files on this site are kept as /api/… addresses, so a design works on every address of the site. */
const local = (u) => (u && u.startsWith(location.origin + '/') ? u.slice(location.origin.length) : u);
const newId = (type) => `${type}-${Math.random().toString(36).slice(2, 8)}`;

const S = {
  live: null, work: null, rev: null, reviewing: null, selected: null, device: innerWidth <= 600 ? 'mobile' : innerWidth <= 900 ? 'tablet' : 'desktop', tab: 'sections', sub: 'content',
  undo: [], redo: [], removed: [], frameReady: false, proposal: null, showing: 'work', ai: null,
  pages: null, pageFilter: '',
};
const canEdit = () => ctx.isAdmin() || ctx.can('design.edit');
const canMediaHere = () => ctx.isAdmin() || ctx.can('design.media');
const canAi = () => ctx.isAdmin() || (ctx.can('design.ai') && ctx.can('design.edit'));
/** May this person change this section (administrator: always; staff: not when locked)? */
const editable = (s) => canEdit() && !S.reviewing && (ctx.isAdmin() || !s?.locked);
const themeEditable = () => canEdit() && !S.reviewing && (ctx.isAdmin() || !S.work.lock_theme);
const sec = () => S.work.sections.find((s) => s.id === S.selected) || null;

// ================================================================= render --
export async function render() {
  // Created pages (and, for the administrator, the deleted ones): the page panel lists them with the built-in pages.
  S.pages = await invoke('pages', { action: 'list' }).catch(() => ({ pages: [], deleted: [] }));
  if (isCustomId(ASKED)) {
    const mine = S.pages.pages.find((x) => `page:${x.slug}` === ASKED);
    if (!mine) { area().innerHTML = `<p class="notice warn">This page does not exist any more. <a href="${studioUrl('home')}">Open the homepage design</a>.</p>`; return; }
    choosePage(ASKED, mine);
  } else choosePage(pageDef(ASKED) ? ASKED : 'home');
  logVisit(HOME ? 'admin/design.html' : `admin/design.html?page=${PAGE}`, 'design');
  if (!HOME) { document.title = `Edit Page Design: ${P.name} — CRDC`; const h = $('[data-admin-title]'); if (h) h.textContent = `Edit Page Design: ${P.name}`; }
  const [live, fonts] = await Promise.all([getSetting(KEY).catch(() => ({})), getSetting('fonts').catch(() => ({}))]);
  fontManifest = fonts;
  S.live = normal(live?.sections?.length ? live : defaultDesign(PAGE));
  S.work = clone(S.live);

  const revId = new URLSearchParams(location.search).get('revision');
  if (revId) {
    try {
      const r = (await drafts('get', { id: revId })).revision;
      if (r.kind === 'site_settings' && r.target_id === KEY && r.data) {
        if (ctx.isAdmin() && r.author_id !== ctx.profile?.id) S.reviewing = r; else S.rev = r;
        S.work = normal(r.data);
      }
    } catch (err) { showError(err); }
  } else if (usesDrafts()) {
    S.rev = await openDraft('site_settings', KEY).catch(() => null);
    if (S.rev?.data) S.work = normal(S.rev.data);
  }
  if (!S.reviewing) {
    try {
      const keep = JSON.parse(localStorage.getItem(LOCAL) || 'null');
      if (keep?.work && keep.user === ctx.profile?.id && !same(keep.work, S.work)) { S.work = normal(keep.work); S.restoredLocal = true; }
    } catch { /* nothing kept */ }
  }
  S.selected = S.work.sections[0]?.id || null;

  setActions('');
  area().innerHTML = `<div class="studio" data-media-section="design" data-sheet="half">
    <div class="studio-bar">
      <div class="seg" role="group" aria-label="Preview size">${Object.entries(DEVICES).map(([k, [, l]]) => `<button type="button" data-device="${k}" aria-pressed="${k === S.device}">${l}</button>`).join('')}</div>
      <div class="seg" role="group" aria-label="Undo"><button type="button" data-undo title="Undo (Ctrl+Z)">Undo</button><button type="button" data-redo title="Redo (Ctrl+Shift+Z)">Redo</button></div>
      <span class="small muted" data-state></span>
      <span class="studio-grow"></span>
      <a class="btn small ghost studio-exit" href="${url('admin/dashboard.html')}">← Admin</a>
      <button type="button" class="btn small ghost" data-full aria-pressed="false" title="Use the whole screen for the page">Full screen</button>
      <button type="button" class="btn small ghost studio-page" data-show-pages title="Choose another page, or create one">Page: <strong>${esc(P.name)}</strong>${P.custom ? ` <span class="badge ${currentCustom()?.status === 'published' ? 'ok' : 'warn'}">${currentCustom()?.status === 'published' ? 'Published' : 'Draft'}</span>` : ''}</button>
      ${ctx.isAdmin() ? '<button type="button" class="btn small ghost" data-history>Version history</button>' : ''}
      <a class="btn small ghost" href="${url(P.file)}" target="_blank" rel="noopener">Open live ${esc(pageName)} ↗</a>
      <span data-main-actions class="flex"></span>
    </div>
    <div data-banner></div>
    <div class="studio-body">
      <aside class="studio-panel">
        <button type="button" class="studio-sheet-handle" data-sheet-toggle aria-label="Make the panel bigger or smaller"><span></span></button>
        <div class="studio-levels" role="tablist" aria-label="Editing level">${LEVELS.map(([k, l]) => `<button type="button" role="tab" data-level="${k}"><span>${l}</span><small data-level-note="${k}"></small></button>`).join('')}</div>
        <div class="studio-tabs" role="tablist" aria-label="Page settings" data-pagetabs>${PAGE_TABS().map(([k, l]) => `<button type="button" role="tab" data-tab="${k}">${l}</button>`).join('')}</div>
        <div class="studio-pane" data-pane></div>
      </aside>
      <div class="studio-stage" data-stage>
        <div class="ds-scroll" data-scrollbar role="scrollbar" aria-orientation="vertical" aria-label="Scroll the page" aria-valuemin="0" aria-valuemax="100" aria-valuenow="0" tabindex="0">
          <button type="button" class="ds-scroll-step" data-scroll-step="-1" tabindex="-1" aria-label="Scroll up">▲</button>
          <div class="ds-scroll-track" data-scroll-track><div class="ds-scroll-thumb" data-scroll-thumb></div></div>
          <button type="button" class="ds-scroll-step" data-scroll-step="1" tabindex="-1" aria-label="Scroll down">▼</button>
        </div>
        <div class="studio-device" data-devicebox><iframe title="${esc(P.name)} preview" data-frame src="${previewSrc(P.file)}"></iframe></div></div>
    </div></div>`;

  const frame = $('[data-frame]');
  window.addEventListener('message', (e) => {
    if (e.origin !== location.origin || e.source !== frame.contentWindow) return;
    if (e.data?.type === 'crdc-design-ready') { S.frameReady = true; push(); }
    if (e.data?.type === 'crdc-design-select') { S.selected = e.data.id; S.item = null; S.tab = 'edit'; draw(); push(); }
    if (e.data?.type === 'crdc-design-scroll') { SC.top = e.data.top; SC.height = e.data.height; SC.view = e.data.view; if (!SC.drag) thumb(); return; }
    if (e.data?.type?.startsWith('crdc-design-') && e.data.type !== 'crdc-design-ready' && e.data.type !== 'crdc-design-select') onPage(e.data);
  });
  new ResizeObserver(fit).observe($('[data-stage]'));
  scrollbar();
  wire();
  draw();
  fit();
}

/** A design in the shape the studio expects (every section with content and style). */
function normal(d) {
  // The server writes an empty map as [] (PHP): make every map a real object again, or new keys would be lost.
  const obj = (v) => (v && typeof v === 'object' && !Array.isArray(v) ? v : {});
  const o = clone(d || {});
  o.theme = obj(o.theme); o.theme.colors = obj(o.theme.colors); o.palettes = Array.isArray(o.palettes) ? o.palettes : []; o.lock_theme = !!o.lock_theme;
  o.edits = (Array.isArray(o.edits) ? o.edits : []).filter((e) => e && typeof e === 'object').map((e) => ({ ...e, s: obj(e.s), m: obj(e.m) }));
  o.sections = (o.sections || []).map((s) => {
    const x = { hidden: false, locked: false, ...s, content: obj(s.content), style: obj(s.style) };
    if (neverHidden(x)) x.hidden = false;
    if ('bg' in x.style) x.style.bg = obj(x.style.bg);
    if ('colors' in x.style) x.style.colors = obj(x.style.colors);
    return x;
  });
  // The page's own sections that are not in the design yet (new ones) are offered at the end.
  // A built-in section added to the page later goes in after the built-in it follows on the page.
  builtinsOf(PAGE).forEach(([k], i, all) => {
    if (o.sections.some((s) => s.type === 'builtin' && s.key === k)) return;
    const before = all.slice(0, i).map(([x]) => x);
    let at = -1; o.sections.forEach((s, j) => { if (s.type === 'builtin' && before.includes(s.key)) at = j; });
    o.sections.splice(at + 1, 0, { id: k, type: 'builtin', key: k, hidden: false, locked: false, content: {}, style: {} });
  });
  return o;
}

// ------------------------------------------------------------- preview --
function push(scroll = false) {
  const f = $('[data-frame]');
  if (!S.frameReady || !f?.contentWindow) return;
  const d = S.showing === 'proposal' && S.proposal ? S.proposal.design : S.work;
  f.contentWindow.postMessage({ type: 'crdc-design', design: d, selected: S.showing === 'proposal' ? null : S.selected, item: S.item && S.showing !== 'proposal' ? tgt() : null, scroll }, location.origin);
}
function fit() {
  const stage = $('[data-stage]'); const box = $('[data-devicebox]'); if (!stage || !box) return;
  const [w] = DEVICES[S.device];
  const bar = $('[data-scrollbar]')?.offsetWidth || 0;   // the scrollbar on the left
  const k = Math.min(1, (stage.clientWidth - 24 - bar - 10) / w);
  box.style.width = `${w}px`; box.style.height = `${(stage.clientHeight - 24) / k}px`;
  box.style.transform = `scale(${k})`;
  stage.dataset.scale = k.toFixed(2);
  thumb();
}

// ----------------------------------------------------------- scrollbar --
/**
 * The page in the preview never scrolls by touch (a finger there chooses and moves things). This scrollbar on the
 * left moves it: drag the thumb, click or tap the track, the arrows, the mouse wheel anywhere on the page, or the keys
 * (Up, Down, Page Up, Page Down, Home, End) when it has the focus. The page reports its position back (js/pageedit.js).
 */
const SC = { top: 0, height: 1, view: 1, drag: null };
const maxTop = () => Math.max(0, SC.height - SC.view);
function scrollPage(top) {
  SC.top = Math.round(Math.min(maxTop(), Math.max(0, top)));
  $('[data-frame]')?.contentWindow?.postMessage({ type: 'crdc-design-scrollto', top: SC.top }, location.origin);
  thumb();
}
function thumb() {
  const track = $('[data-scroll-track]'); const th = $('[data-scroll-thumb]'); const bar = $('[data-scrollbar]');
  if (!track || !th) return;
  const H = track.clientHeight; const all = Math.max(SC.height, 1);
  const h = Math.max(44, Math.min(H, Math.round(H * (SC.view / all))));
  const y = maxTop() ? Math.round((H - h) * (SC.top / maxTop())) : 0;
  th.style.height = `${h}px`; th.style.transform = `translateY(${y}px)`;
  bar.classList.toggle('is-idle', !maxTop());
  bar.setAttribute('aria-valuenow', String(maxTop() ? Math.round((SC.top / maxTop()) * 100) : 0));
}
function scrollbar() {
  const bar = $('[data-scrollbar]'); const track = $('[data-scroll-track]'); const th = $('[data-scroll-thumb]');
  th.addEventListener('pointerdown', (e) => {
    e.preventDefault(); e.stopPropagation(); th.setPointerCapture(e.pointerId); bar.focus({ preventScroll: true });
    SC.drag = { y: e.clientY, top: SC.top, per: maxTop() / Math.max(1, track.clientHeight - th.offsetHeight) };
    th.classList.add('is-drag');
  });
  th.addEventListener('pointermove', (e) => { if (SC.drag) scrollPage(SC.drag.top + (e.clientY - SC.drag.y) * SC.drag.per); });
  const end = () => { SC.drag = null; th.classList.remove('is-drag'); };
  th.addEventListener('pointerup', end); th.addEventListener('pointercancel', end); th.addEventListener('lostpointercapture', end);
  // the track: the thumb's middle goes where it was pressed
  track.addEventListener('pointerdown', (e) => {
    if (e.target === th) return;
    e.preventDefault(); bar.focus({ preventScroll: true });
    const r = track.getBoundingClientRect(); const h = th.offsetHeight;
    scrollPage(((e.clientY - r.top - h / 2) / Math.max(1, r.height - h)) * maxTop());
  });
  bar.addEventListener('click', (e) => { const st = e.target.closest('[data-scroll-step]'); if (st) scrollPage(SC.top + +st.dataset.scrollStep * SC.view * 0.25); });
  bar.addEventListener('keydown', (e) => {
    const by = { ArrowDown: 60, ArrowUp: -60, PageDown: SC.view * 0.9, PageUp: -SC.view * 0.9, ' ': SC.view * 0.9 }[e.key];
    if (by !== undefined) { e.preventDefault(); scrollPage(SC.top + by); }
    if (e.key === 'Home') { e.preventDefault(); scrollPage(0); }
    if (e.key === 'End') { e.preventDefault(); scrollPage(maxTop()); }
  });
  // the wheel on the scrollbar or the grey space around the page
  $('[data-stage]').addEventListener('wheel', (e) => { if (e.ctrlKey) return; e.preventDefault(); scrollPage(SC.top + (e.deltaMode === 1 ? e.deltaY * 40 : e.deltaY)); }, { passive: false });
  new ResizeObserver(thumb).observe(track);
}

// --------------------------------------------------------------- levels --
/** Three separate levels of settings: the whole page, one section, one element. */
const LEVELS = [['page', 'Page'], ['section', 'Section'], ['element', 'Element']];
const PAGE_TABS = () => [['pages', 'Pages'], ['sections', 'Sections'], ['theme', 'Colours & fonts'], ...(HOME ? [['ai', 'AI assistant']] : [])];
const levelOf = (tab) => (tab === 'edit' ? 'section' : tab === 'item' ? 'element' : 'page');
let lastPageTab = 'sections';
function levels() {
  const lv = levelOf(S.tab);
  if (lv === 'page') lastPageTab = S.tab;
  $$('[data-level]').forEach((b) => b.setAttribute('aria-selected', String(b.dataset.level === lv)));
  const pt = $('[data-pagetabs]'); if (pt) pt.hidden = lv !== 'page';
  const s = sec();
  const note = { page: P.name, section: s ? sectionLabel(s) : 'none chosen', element: S.item ? S.item.kind : 'none chosen' };
  $$('[data-level-note]').forEach((n) => { n.textContent = note[n.dataset.levelNote]; });
}

// -------------------------------------------------------- phone panel --
/** On a phone the panel is a sheet at the bottom: half, tall, or small (only the levels). */
const SHEETS = ['half', 'tall', 'small'];
function sheet(next) {
  const st = $('.studio'); if (!st) return;
  const cur = st.dataset.sheet || 'half';
  st.dataset.sheet = next || SHEETS[(SHEETS.indexOf(cur) + 1) % SHEETS.length];
}


// ------------------------------------------------------------- changes --
let timer = null;
/** Record a change: preview at once, undo step after a pause, kept in this browser. */
function changed({ redraw = false, scroll = false } = {}) {
  prune();
  clearTimeout(timer);
  timer = setTimeout(() => {
    const snap = JSON.stringify(S.work);
    if (S.undo.at(-1) !== snap) { S.undo.push(snap); if (S.undo.length > 60) S.undo.shift(); S.redo = []; }
    try { localStorage.setItem(LOCAL, JSON.stringify({ user: ctx.profile?.id, work: S.work, at: Date.now() })); } catch { /* full */ }
    state();
  }, 350);
  if (redraw) draw(); else state();
  push(scroll);
}
function undo(dir) {
  const from = dir === 'undo' ? S.undo : S.redo; const to = dir === 'undo' ? S.redo : S.undo;
  if (dir === 'undo' && from.length < 2) return;
  if (dir === 'redo' && !from.length) return;
  if (dir === 'undo') { to.push(from.pop()); S.work = JSON.parse(from.at(-1)); } else { const x = from.pop(); to.push(x); S.work = JSON.parse(x); }
  if (!S.work.sections.some((s) => s.id === S.selected)) S.selected = S.work.sections[0]?.id;
  draw(); push();
}
const dirty = () => !same(S.work, S.rev?.data ? normal(S.rev.data) : S.live);

function state() {
  const el = $('[data-state]'); if (!el) return;
  el.textContent = S.reviewing ? 'Reviewing a submitted design' : dirty() ? (ctx.isAdmin() ? 'Unpublished changes (kept in this browser)' : 'Unsaved changes (kept in this browser)') : ctx.isAdmin() ? `Same as the live ${pageName}` : S.rev ? 'Same as your saved draft' : `Same as the live ${pageName}`;
  $('[data-undo]').disabled = S.undo.length < 2; $('[data-redo]').disabled = !S.redo.length;
}

// ================================================================== draw --
function draw() {
  $$('[data-tab]').forEach((b) => b.setAttribute('aria-selected', String(b.dataset.tab === S.tab)));
  levels();
  $$('[data-device]').forEach((b) => b.setAttribute('aria-pressed', String(b.dataset.device === S.device)));
  const pane = $('[data-pane]');
  pane.innerHTML = S.tab === 'pages' ? pagesPane() : S.tab === 'sections' ? sectionsPane() : S.tab === 'item' ? itemPane() : S.tab === 'edit' ? editPane() : S.tab === 'theme' ? themePane() : aiPane();
  banner(); actions(); state();
  if (!S.undo.length) S.undo.push(JSON.stringify(S.work));
}

// --------------------------------------------------------------- pages --
/** The created page being designed (its record), or null. */
function currentCustom() { return P.custom ? (S.pages?.pages || []).find((x) => `page:${x.slug}` === PAGE) || null : null; }

/** Every page of the website, by group; the one being designed is marked. Created pages can be renamed, published, copied and deleted. */
function pagesPane() {
  const admin = ctx.isAdmin();
  const q = S.pageFilter.trim().toLowerCase();
  const hit = (name, extra = '') => !q || `${name} ${extra}`.toLowerCase().includes(q);
  const row = (id, name, file, extra = '', tools = '') => `<li class="ds-page ${id === PAGE ? 'is-current' : ''}" ${id === PAGE ? 'aria-current="page"' : ''}>
      <a href="${studioUrl(id)}" class="ds-page-link" data-open-page="${esc(id)}"><span>${esc(name)}</span><small class="muted">${esc(file)}</small>${extra}</a>
      ${tools ? `<span class="ds-page-tools">${tools}</span>` : ''}</li>`;
  const copyBtn = (id, name) => (admin ? `<button type="button" class="btn small ghost" data-page-copy="${esc(id)}" data-name="${esc(name)}" title="Make a new page with this page's design">Duplicate</button>` : '');
  const groups = GROUPS.filter(([g]) => g !== 'custom').map(([g, label]) => {
    const items = SITE_PAGES.filter((x) => x[3] === g && hit(x[2], x[1]));
    if (!items.length) return '';
    return `<details class="ds-pages-group" ${q || items.some(([id]) => id === PAGE) || g === 'main' ? 'open' : ''}><summary>${esc(label)} <span class="muted small">(${items.length})</span></summary>
      <ul class="ds-pages">${items.map(([id, file, name]) => row(id, name, file, '', copyBtn(id, name))).join('')}</ul></details>`;
  }).join('');
  const mine = (S.pages?.pages || []).filter((x) => hit(x.title, x.slug));
  const customList = mine.map((x) => row(`page:${x.slug}`, x.title, x.href, ` <span class="badge ${x.status === 'published' ? 'ok' : 'warn'}">${x.status === 'published' ? 'Published' : 'Draft'}</span>`,
    admin ? `<button type="button" class="btn small ghost" data-page-rename="${esc(x.id)}">Rename</button>
      <button type="button" class="btn small ghost" data-page-status="${esc(x.id)}" data-to="${x.status === 'published' ? 'draft' : 'published'}">${x.status === 'published' ? 'Unpublish' : 'Publish'}</button>
      ${copyBtn(`page:${x.slug}`, x.title)}<button type="button" class="btn small ghost danger" data-page-delete="${esc(x.id)}">Delete</button>` : '')).join('');
  const deleted = admin && S.pages?.deleted?.length ? `<details class="ds-pages-group"><summary>Deleted pages <span class="muted small">(${S.pages.deleted.length})</span></summary>
      <ul class="ds-pages">${S.pages.deleted.map((x) => `<li class="ds-page"><span class="ds-page-link"><span>${esc(x.title)}</span><small class="muted">${esc(x.href)}</small></span>
        <span class="ds-page-tools"><button type="button" class="btn small ghost" data-page-restore="${esc(x.id)}">Restore</button></span></li>`).join('')}</ul></details>` : '';
  return `<div class="ds-pages-pane">
    <p class="small muted">Every page of the website. Choose one to design it; changes apply only to that page. Sign-in windows and signed-in visitor & student pages are not listed.</p>
    <div class="flex wrap-gap"><input type="search" data-page-filter placeholder="Find a page" value="${esc(S.pageFilter)}" aria-label="Find a page">
      ${admin ? '<button type="button" class="btn small gold" data-page-new>+ New page</button>' : ''}</div>
    <details class="ds-pages-group" open><summary>Your pages <span class="muted small">(${mine.length})</span></summary>
      ${customList ? `<ul class="ds-pages">${customList}</ul>` : `<p class="small muted">${admin ? 'Pages you create appear here. Each starts as a draft with only a heading; add sections, then publish it and add it to the menu in Site structure.' : 'No pages have been created yet.'}</p>`}</details>
    ${groups}${deleted}</div>`;
}

/** Name (and short description) of a page: a small form. */
async function pageForm(title, page = {}) {
  return dialog({ title, body: `<label class="field"><span>Page name</span><input name="title" maxlength="120" required value="${esc(page.title || '')}"></label>
      <label class="field"><span>Short description (optional, shown under the heading and to search engines)</span><textarea name="description" rows="2" maxlength="300">${esc(page.description || '')}</textarea></label>
      ${page.slug ? `<p class="small muted">Address: ${esc(page.href)} (it stays the same, so links keep working).</p>` : '<p class="small muted">The address is made from the name, e.g. page.html?p=summer-residency.</p>'}`,
    actions: [{ label: 'Cancel', value: null, ghost: true }, { label: 'Save', validate: (d) => d.querySelector('[name=title]').reportValidity(),
      collect: (d) => ({ title: d.querySelector('[name=title]').value.trim(), description: d.querySelector('[name=description]').value.trim() }) }] });
}

async function reloadPages() { S.pages = await invoke('pages', { action: 'list' }); draw(); }

/** Page panel buttons: returns true when the click was one of them. */
async function onPagesClick(t) {
  if (t.closest('[data-show-pages]')) { S.tab = 'pages'; draw(); return true; }
  if (t.closest('[data-page-new]')) {
    const v = await pageForm('New page'); if (!v) return true;
    const r = await invoke('pages', { action: 'create', ...v });
    toast(`“${r.page.title}” was created as a draft. Add sections to it, then publish it.`, 'success');
    location.href = studioUrl(r.page.design); return true;
  }
  const copy = t.closest('[data-page-copy]');
  if (copy) {
    const v = await pageForm(`Duplicate “${copy.dataset.name}”`, { title: `${copy.dataset.name} (copy)` }); if (!v) return true;
    const r = await invoke('pages', { action: 'duplicate', from: copy.dataset.pageCopy, title: v.title });
    if (v.description) await invoke('pages', { action: 'update', id: r.page.id, description: v.description });
    toast(`“${r.page.title}” was created as a draft with a copy of the published design. What a built-in page shows from its records is not copied.`, 'success');
    location.href = studioUrl(r.page.design); return true;
  }
  const ren = t.closest('[data-page-rename]');
  if (ren) {
    const page = S.pages.pages.find((x) => x.id === ren.dataset.pageRename);
    const v = await pageForm(`Rename “${page.title}”`, page); if (!v) return true;
    await invoke('pages', { action: 'update', id: page.id, ...v });
    if (`page:${page.slug}` === PAGE) { location.reload(); return true; }
    await reloadPages(); toast('Saved.', 'success'); return true;
  }
  const st = t.closest('[data-page-status]');
  if (st) {
    const r = await invoke('pages', { action: 'update', id: st.dataset.pageStatus, status: st.dataset.to });
    toast(r.page.status === 'published' ? `“${r.page.title}” is published at ${r.page.href}. Its design is published with the Publish button. To show it in the menu, add it in Site structure.` : `“${r.page.title}” is a draft again: visitors no longer see it.`, 'success');
    if (`page:${r.page.slug}` === PAGE) { location.reload(); return true; }
    await reloadPages(); return true;
  }
  const del = t.closest('[data-page-delete]');
  if (del) {
    const page = S.pages.pages.find((x) => x.id === del.dataset.pageDelete);
    if (!(await confirmDialog(`Delete “${page.title}”?`, 'Visitors will no longer see it. Its design is kept, and you can restore the page from “Deleted pages”.', 'Delete'))) return true;
    await invoke('pages', { action: 'delete', id: page.id });
    toast(`“${page.title}” was deleted.`, 'success');
    if (`page:${page.slug}` === PAGE) { location.href = studioUrl('home'); return true; }
    await reloadPages(); return true;
  }
  const res = t.closest('[data-page-restore]');
  if (res) { const r = await invoke('pages', { action: 'restore', id: res.dataset.pageRestore }); toast(`“${r.page.title}” is back as a draft.`, 'success'); await reloadPages(); return true; }
  return false;
}

function banner() {
  const b = $('[data-banner]');
  const parts = [];
  if (S.reviewing) {
    parts.push(`<div class="draft-bar is-${esc(S.reviewing.status)}">${statusPill(S.reviewing.status)} <span class="small">Submitted by ${esc(S.reviewing.author_name || 'a staff member')}. You are looking at their design; correct it here if needed, then approve and publish, or ask for corrections.</span>
      ${S.reviewing.author_comment ? `<p class="draft-feedback"><strong>Note:</strong> ${esc(S.reviewing.author_comment)}</p>` : ''}</div>`);
  } else if (usesDrafts()) parts.push(draftBar(S.rev));
  if (S.restoredLocal) parts.push('<p class="notice info small">Your unsaved changes from earlier were kept in this browser and are shown. <button type="button" class="link" data-drop-local>Discard them</button></p>');
  if (!canEdit()) parts.push(`<p class="notice info small">You can look at the ${esc(pageName)} design. Changing it needs “Design Studio: edit” from the administrator.</p>`);
  b.innerHTML = parts.join('');
}

function actions() {
  const box = $('[data-main-actions]');
  if (S.reviewing) {
    box.innerHTML = `<button type="button" class="btn small ghost" data-rv-changes>Ask for corrections</button><button type="button" class="btn small gold" data-rv-approve>Approve & publish</button>`;
  } else if (!canEdit()) box.innerHTML = '';
  else if (ctx.isAdmin()) box.innerHTML = `<button type="button" class="btn small ghost" data-reset>Back to live</button><button type="button" class="btn small gold" data-publish>Publish</button>`;
  else box.innerHTML = `<div class="flex draft-actions" data-draftbox>${S.rev?.status === 'pending' ? '' : '<button type="button" class="btn small ghost" data-save-draft>Save draft</button>'}${draftButtons(S.rev)}</div>`;
  if (usesDrafts() && !S.reviewing && canEdit()) {
    const save = wireDraft($('[data-draftbox]'), {
      getRev: () => S.rev, setRev: (r) => { S.rev = r; },
      collect: async () => S.work, base: { kind: 'site_settings', op: 'update', target_id: KEY },
      done: async () => { S.rev = await openDraft('site_settings', KEY).catch(() => null); localStorage.removeItem(LOCAL); S.restoredLocal = false; draw(); },
    });
    $('[data-save-draft]')?.addEventListener('click', async () => {
      try { await save(); localStorage.removeItem(LOCAL); S.restoredLocal = false; toast('Draft saved. The website does not change until the administrator approves it.', 'success'); draw(); } catch (err) { showError(err); }
    });
  }
}

// ------------------------------------------------------------ sections --
function sectionsPane() {
  const rows = S.work.sections.map((s, i) => {
    const lockedForMe = s.locked && !ctx.isAdmin();
    return `<li class="ds-row ${s.id === S.selected ? 'is-on' : ''} ${s.hidden ? 'is-hidden' : ''}" data-row="${esc(s.id)}" draggable="${canEdit() && !S.reviewing ? 'true' : 'false'}">
      <span class="ds-grip" aria-hidden="true">⋮⋮</span>
      <button type="button" class="ds-name" data-select="${esc(s.id)}"><strong>${esc(sectionLabel(s))}</strong><span class="small muted">${s.type === 'builtin' ? esc(OWN) : esc(TYPES[s.type])}${s.hidden ? ' · hidden' : ''}${s.locked ? ' · locked' : ''}</span></button>
      <span class="ds-tools">
        ${canEdit() && !S.reviewing ? `<button type="button" class="icon-btn" data-move="-1" ${i === 0 ? 'disabled' : ''} aria-label="Move up" title="Move up">↑</button><button type="button" class="icon-btn" data-move="1" ${i === S.work.sections.length - 1 ? 'disabled' : ''} aria-label="Move down" title="Move down">↓</button>` : ''}
        ${editable(s) && !neverHidden(s) ? `<button type="button" class="icon-btn" data-hide aria-label="${s.hidden ? 'Show' : 'Hide'}" title="${s.hidden ? `Show on the ${esc(pageName)}` : `Hide from the ${esc(pageName)}`}">${s.hidden ? '◌' : '●'}</button>` : ''}
        ${editable(s) && s.type !== 'builtin' ? '<button type="button" class="icon-btn" data-dup aria-label="Duplicate" title="Duplicate">⧉</button><button type="button" class="icon-btn" data-del aria-label="Remove" title="Remove">×</button>' : ''}
        ${ctx.isAdmin() && !S.reviewing ? `<button type="button" class="icon-btn ${s.locked ? 'is-on' : ''}" data-lock aria-label="${s.locked ? 'Unlock' : 'Lock'}" title="${s.locked ? 'Locked: staff cannot change it' : 'Lock so staff cannot change it'}">${s.locked ? '🔒' : '🔓'}</button>` : lockedForMe ? '<span title="Locked by the administrator">🔒</span>' : ''}
      </span></li>`;
  }).join('');
  return `<p class="small muted">Drag to reorder, or use the arrows. Click a section here or in the preview to edit it.</p>
    <ol class="ds-list-rows" data-rows>${rows}</ol>
    ${canEdit() && !S.reviewing ? `<div class="mt-1"><p class="eyebrow mb-0">Add a section</p><div class="flex wrap-gap">${Object.entries(TYPES).map(([k, l]) => `<button type="button" class="btn small ghost" data-add="${k}">+ ${esc(l)}</button>`).join('')}</div></div>` : ''}
    ${S.removed.length ? `<div class="mt-1"><p class="eyebrow mb-0">Removed in this session</p><ul class="plain-list">${S.removed.map((s, i) => `<li class="flex between"><span>${esc(sectionLabel(s))}</span><button type="button" class="btn small ghost" data-restore="${i}">Restore</button></li>`).join('')}</ul></div>` : ''}
    ${canEdit() && !S.reviewing ? (HOME ? '<p class="small muted mt-1">The homepage’s own sections cannot be removed or duplicated; hide them instead. Their wording and pictures are edited in Settings → Homepage.</p>'
    : `<p class="small muted mt-1">The page’s own sections cannot be removed or duplicated. The artworks and pictures always come from their records (Artwork Management, Gallery): prices, artists, series, availability and pictures are never changed here, and that part of the page cannot be hidden.</p>`) : ''}`;
}

// ---------------------------------------------------------------- edit --
const field = (label, inner, hint = '') => `<label class="ds-field"><span>${esc(label)}</span>${inner}${hint ? `<small class="muted">${esc(hint)}</small>` : ''}</label>`;
const input = (k, v, attrs = '') => `<input data-k="${k}" value="${esc(v ?? '')}" ${attrs}>`;
const area_ = (k, v, rows = 4) => `<textarea data-k="${k}" rows="${rows}">${esc(v ?? '')}</textarea>`;
const select = (k, v, opts) => `<select data-k="${k}">${opts.map(([o, l]) => `<option value="${esc(o)}" ${String(v ?? '') === o ? 'selected' : ''}>${esc(l)}</option>`).join('')}</select>`;
const check = (k, v, label) => `<label class="check small"><input type="checkbox" data-k="${k}" data-bool ${v ? 'checked' : ''}> ${esc(label)}</label>`;
function range(k, v, lo, hi, step, unit, label, def = '') {
  const has = typeof v === 'number';
  return `<div class="ds-range"><span>${esc(label)}</span><input type="range" min="${lo}" max="${hi}" step="${step}" value="${has ? v : def === '' ? lo : def}" data-k="${k}" data-num data-unit="${unit}">
    <output>${has ? `${v}${unit}` : 'default'}</output>${has ? `<button type="button" class="link small" data-clear="${k}">default</button>` : ''}</div>`;
}
function colourBtn(k, v, label) {
  return `<button type="button" class="cp-field" data-colour="${k}"><span class="cp-chip" style="--c:${esc(isColor(v) ? v : 'transparent')}"></span><span>${esc(label)}</span><code>${esc(v || 'default')}</code></button>`;
}
function mediaPick(k, v, label, kind = 'image') {
  const ok = canMediaHere();
  return `<div class="ds-media"><span>${esc(label)}</span>
    ${v ? (kind === 'image' ? `<img src="${esc(url(v))}" alt="">` : `<code class="small">${esc(v)}</code>`) : '<span class="small muted">None</span>'}
    ${ok ? `<div class="flex"><button type="button" class="btn small ghost" data-upload="${k}" data-kind="${kind}">${v ? 'Replace' : 'Upload'}${kind === 'image' ? ' & edit' : ''}</button>
      ${v && kind === 'image' ? `<button type="button" class="btn small ghost" data-reedit="${k}">Edit in Creative Editor</button>` : ''}
      ${v ? `<button type="button" class="link small" data-clear="${k}">Remove</button>` : ''}</div>
      <input data-k="${k}" data-url value="${esc(v || '')}" placeholder="${kind === 'video' ? 'or paste a YouTube / Vimeo link or a file address' : 'or paste an image address'}">` : '<small class="muted">Changing pictures needs “Design Studio: pictures and videos”.</small>'}</div>`;
}

function editPane() {
  const s = sec();
  if (!s) return '<p class="muted">Choose a section in the list or the preview.</p>';
  const ro = !editable(s);
  const subs = [['content', 'Content'], ['layout', 'Layout & spacing'], ['background', 'Background'], ['colours', 'Colours']];
  return `<div class="ds-edit ${ro ? 'is-readonly' : ''}"><h2 class="h5 mb-0">${esc(sectionLabel(s))}</h2>
    <p class="small muted">${s.type === 'builtin' ? esc(OWN) : esc(TYPES[s.type])}${s.locked ? ' · locked by the administrator' : ''}</p>
    ${ro && canEdit() && !S.reviewing ? '<p class="notice info small">The administrator locked this section. You can look, but not change it.</p>' : ''}
    <div class="studio-subtabs">${subs.map(([k, l]) => `<button type="button" data-sub="${k}" aria-selected="${S.sub === k}">${l}</button>`).join('')}</div>
    <fieldset ${ro ? 'disabled' : ''} class="ds-fields">${S.sub === 'content' ? contentFields(s) : S.sub === 'layout' ? layoutFields(s) : S.sub === 'background' ? bgFields(s) : colourFields(s.style?.colors || {}, SECTION_COLORS, 'style.colors')}</fieldset></div>`;
}

function buttonsFields(c) {
  const b = c.buttons || [];
  return `<div class="ds-group"><p class="eyebrow mb-0">Buttons</p>${b.map((x, i) => `<div class="ds-btnrow">
      ${input(`content.buttons.${i}.label`, x.label, 'placeholder="Label"')}${input(`content.buttons.${i}.href`, x.href, 'placeholder="Link, e.g. pages/booking/booking.html"')}
      ${select(`content.buttons.${i}.style`, x.style || 'solid', [['solid', 'Solid'], ['ghost', 'Outline'], ['gold', 'Gold']])}<button type="button" class="icon-btn" data-btn-rm="${i}" aria-label="Remove button">×</button></div>`).join('')}
    ${b.length < 4 ? '<button type="button" class="btn small ghost" data-btn-add>+ Button</button>' : ''}</div>`;
}

function contentFields(s) {
  const c = s.content || {};
  const label = field('Name in this list', input('label', s.label, 'placeholder="Optional"'));
  const words = field('Small heading', input('content.eyebrow', c.eyebrow)) + field('Heading', input('content.title', c.title)) + field('Text', area_('content.text', c.text, 5), 'Plain text. A blank line starts a new paragraph.');
  switch (s.type) {
    case 'builtin':
      if (!HOME && s.key === 'hero') {
        const d = HERO_DEFAULT[PAGE] || frameHero();
        return `${label}<p class="small">The heading at the top of the page. Leave a box empty to keep the wording shown in grey.</p>`
          + field('Small heading', input('content.eyebrow', c.eyebrow, `placeholder="${esc(d.eyebrow || '')}" maxlength="120"`))
          + field('Heading', input('content.title', c.title, `placeholder="${esc(d.title || '')}" maxlength="300"`))
          + field('Text', area_('content.text', c.text, 3).replace('<textarea', `<textarea placeholder="${esc(d.text || '')}" maxlength="1000"`), 'Plain text.')
          + `<p class="eyebrow mb-0 mt-1">Background picture</p>`
          + field('Height', select('content.size', c.size || 'normal', [['normal', 'Normal'], ['tall', 'Taller'], ['full', 'Full screen']]))
          + field('Picture', select('content.fit', c.fit || 'cover', [['cover', 'Fill the space (edges may be cut)'], ['whole', 'Show the whole picture']]))
          + field('Keep in view', select('content.focus', c.focus || '', [['', 'As the page sets it'], ['top', 'Top (faces, heads)'], ['center', 'Middle'], ['bottom', 'Bottom']]), 'Which part of the picture stays visible when the edges are cut.');
      }
      if (!HOME && !['artworks', 'gallery', 'studio'].includes(PAGE)) return `${label}<p class="small">${P.custom ? 'This page has only a heading of its own: everything else on it is the sections you add here.' : `What the ${esc(P.name)} page shows below its heading (its text, forms and records). Here you set its place, spacing, background, colours and fonts; you can also click any part of it in the preview to restyle it. Its wording comes from the page’s records and settings.`}</p>`;
      if (!HOME && PAGE === 'studio') return `${label}<p class="small">One part of the Chitrankan Studio page, with the studio photographs. Here you set its place, spacing, background, colours and fonts.</p>`;
      if (!HOME) return `${label}<p class="small">The ${PAGE === 'artworks' ? 'Founders’ Artwork categories, series and works' : 'gallery pictures and their filters'}, drawn from the records. Here you set its place, spacing, background, colours and fonts. What it shows is edited in ${PAGE === 'artworks' ? `<a href="${url('admin/artworks.html')}">Artwork Management</a>` : `<a href="${url('admin/gallery.html')}">Gallery</a>`}.</p>`;
      return `${label}<p class="small">This is one of the homepage’s own sections. Its wording and pictures are edited in ${ctx.isAdmin() || ctx.can('web_home.edit') ? `<a href="${url('admin/settings.html')}">Settings → Homepage</a>` : 'Settings → Homepage'}; here you set its place, spacing, background and colours.</p>`;
    case 'text':
      return label + words + field('Text size', select('content.size', c.size || 'normal', [['normal', 'Normal'], ['large', 'Large'], ['display', 'Display (very large heading)']])) + buttonsFields(c);
    case 'image':
      return label + mediaPick('content.src', c.src, 'Picture') + field('Description for screen readers', input('content.alt', c.alt)) + field('Caption', input('content.caption', c.caption))
        + field('Layout', select('content.layout', c.layout || 'left', [['left', 'Picture left, text right'], ['right', 'Text left, picture right'], ['wide', 'Wide picture under the text'], ['full', 'Full width picture']])) + words + buttonsFields(c);
    case 'video':
      return label + mediaPick('content.src', c.src, 'Video', 'video') + mediaPick('content.poster', c.poster, 'Cover picture (before playing)') + check('content.autoplay', c.autoplay, 'Play automatically without sound, on a loop') + words + buttonsFields(c);
    case 'feed': {
      const f = FEEDS.find(([k]) => k === (c.source || 'artworks'));
      return label + field('Show', select('content.source', c.source || 'artworks', FEEDS.map(([k, l]) => [k, l])))
        + (f?.[2] ? field(f[2] === 'category' ? 'Category' : 'Series', `<select data-k="content.ref" data-refs="${f[2]}"><option value="">Loading…</option></select>`) : '')
        + range('content.limit', c.limit ?? 4, 1, 12, 1, '', 'How many', 4)
        + field('Arrangement', select('content.layout', c.layout || 'grid', [['grid', 'Grid'], ['rail', 'Sliding row'], ['list', 'List']]))
        + words + field('Link text', input('content.link_label', c.link_label, 'placeholder="See all"'))
        + '<p class="small muted">Shows what is published on the website now, and updates by itself.</p>';
    }
    case 'spacer': return `${label}<p class="small muted">Empty space. Set its height in Layout & spacing.</p>`;
    case 'canvas': {
      const n = (c.elements || []).length;
      return `${label}<p class="small">A free layout: ${n} element${n === 1 ? '' : 's'} placed by hand. Tablets: ${c.tablet === 'free' ? 'their own layout' : 'the computer layout, scaled'}. Phones: ${c.mobile === 'free' ? 'their own layout' : 'one column in reading order'}.</p>
        <button type="button" class="btn small" data-canvas-open>${editable(s) ? 'Open the free-layout editor' : 'Look at the layout'}</button>
        <p class="small muted mt-1">Drag, resize and align text, pictures, videos, slideshows, buttons and shapes, for computers, tablets and phones separately.</p>`;
    }
    default: return label;
  }
}

function layoutFields(s) {
  const st = s.style || {};
  return field('Surface', select('style.surface', st.surface || '', SURFACES))
    + `<div class="ds-group"><p class="eyebrow mb-0">Spacing on computers</p>${range('style.pad_top', st.pad_top, 0, 20, 0.5, 'rem', 'Above', 6)}${range('style.pad_bottom', st.pad_bottom, 0, 20, 0.5, 'rem', 'Below', 6)}</div>`
    + `<div class="ds-group"><p class="eyebrow mb-0">Spacing on phones</p>${range('style.pad_top_m', st.pad_top_m, 0, 20, 0.5, 'rem', 'Above', 4)}${range('style.pad_bottom_m', st.pad_bottom_m, 0, 20, 0.5, 'rem', 'Below', 4)}</div>`
    + range('style.min_height', st.min_height, 0, 100, 5, 'vh', 'Minimum height (% of the screen)', 0)
    + field('Alignment', select('style.align', st.align || '', [['', 'As designed'], ['left', 'Left'], ['center', 'Centre'], ['right', 'Right']]))
    + field('Width', select('style.width', st.width || '', [['', 'Normal'], ['narrow', 'Narrow'], ['wide', 'Wide'], ['full', 'Full width']]))
    + check('style.hide_mobile', st.hide_mobile, 'Hide on phones') + check('style.hide_desktop', st.hide_desktop, 'Hide on computers and tablets')
    + `<div class="ds-group"><p class="eyebrow mb-0">Fonts in this section</p>${field('Headings', select('style.heading_font', st.heading_font || '', FONTS()))}${field('Text', select('style.body_font', st.body_font || '', FONTS()))}
      <small class="muted">Upload fonts and set the whole website's type in <a href="${url('admin/fonts.html')}">Fonts &amp; typography</a>.</small></div>`;
}

function bgFields(s) {
  const b = s.style?.bg || {}; const g = b.gradient || null;
  const posSel = (k, v) => select(k, POSITIONS.some(([p]) => p === v) || !v ? (v || '') : 'custom', [['', 'Centre (default)'], ...POSITIONS.slice(1), ['custom', 'Custom…']]);
  const custom = (k, v) => (v && !POSITIONS.some(([p]) => p === v) ? `<div class="ds-xy" data-xy="${k}">X <input type="range" min="0" max="100" value="${parseInt(v, 10)}" data-x> Y <input type="range" min="0" max="100" value="${parseInt(v.split(' ')[1], 10)}" data-y></div>` : '');
  return `${mediaPick('style.bg.image', b.image, 'Background picture (computers)')}
    ${mediaPick('style.bg.image_mobile', b.image_mobile, 'Background picture for phones (optional)')}
    <p class="small muted">Uploading opens the Creative Editor first, for cropping and corrections. The original file is always kept.</p>
    ${field('Position', posSel('style.bg.pos', b.pos))}${custom('style.bg.pos', b.pos)}
    ${field('Position on phones', posSel('style.bg.pos_mobile', b.pos_mobile))}${custom('style.bg.pos_mobile', b.pos_mobile)}
    ${field('Fit', select('style.bg.size', b.size || 'cover', [['cover', 'Fill the section'], ['contain', 'Show the whole picture'], ['auto', 'Actual size']]))}
    ${range('style.bg.blur', b.blur, 0, 30, 1, 'px', 'Blur', 0)}${range('style.bg.brightness', b.brightness, 20, 200, 5, '%', 'Brightness', 100)}
    ${range('style.bg.contrast', b.contrast, 20, 200, 5, '%', 'Contrast', 100)}${range('style.bg.saturate', b.saturate, 0, 200, 5, '%', 'Colour intensity', 100)}
    ${range('style.bg.opacity', b.opacity, 0, 100, 5, '%', 'Picture opacity', 100)}
    ${check('style.bg.fixed', b.fixed, 'Picture stays still while the page scrolls (computers)')}
    <div class="ds-group"><p class="eyebrow mb-0">Overlay</p>${colourBtn('style.bg.overlay', b.overlay, 'Overlay colour (use opacity to let the picture through)')}</div>
    <div class="ds-group"><p class="eyebrow mb-0">Gradient overlay</p>
      ${g ? `${colourBtn('style.bg.gradient.from', g.from, 'From')}${colourBtn('style.bg.gradient.to', g.to, 'To')}${range('style.bg.gradient.angle', g.angle ?? 180, 0, 360, 5, '°', 'Direction', 180)}
        <div class="ds-grad" style="background:linear-gradient(${g.angle ?? 180}deg, ${esc(g.from)}, ${esc(g.to)})"></div><button type="button" class="link small" data-clear="style.bg.gradient">Remove gradient</button>`
        : '<button type="button" class="btn small ghost" data-gradient>+ Add a gradient</button>'}</div>`;
}

function colourFields(c, list, base) {
  return `<p class="small muted">Empty colours keep the page’s own design.</p><div class="cp-fields">${list.map(([k, l]) => colourBtn(`${base}.${k}`, c[k], l)).join('')}</div>${contrastNotes(c)}`;
}
function contrastNotes(c) {
  const notes = [];
  if (c.bg && c.text) { const r = contrast(c.bg, c.text); if (r && r < 4.5) notes.push(`Body text on the background: contrast ${r.toFixed(1)}:1 (aim for 4.5:1 or more).`); }
  if (c.bg && c.heading) { const r = contrast(c.bg, c.heading); if (r && r < 3) notes.push(`Headings on the background: contrast ${r.toFixed(1)}:1 (aim for 3:1 or more).`); }
  if (c.button_bg && c.button_text) { const r = contrast(c.button_bg, c.button_text); if (r && r < 4.5) notes.push(`Button text: contrast ${r.toFixed(1)}:1 (aim for 4.5:1 or more).`); }
  return notes.length ? `<p class="notice warn small">${notes.map(esc).join('<br>')}</p>` : '';
}

// --------------------------------------------------------------- theme --
function themePane() {
  const t = S.work.theme; const ro = !themeEditable();
  return `<div class="${ro ? 'is-readonly' : ''}">${ro && canEdit() && !S.reviewing ? '<p class="notice info small">The administrator locked the colours and fonts.</p>' : ''}
    <fieldset ${ro ? 'disabled' : ''} class="ds-fields">
    <p class="small muted">These apply to the whole ${esc(pageName)}. A section’s own colours (Edit section → Colours) win over these.</p>
    <div class="cp-fields">${THEME_COLORS.map(([k, l]) => colourBtn(`theme.colors.${k}`, t.colors?.[k], l)).join('')}</div>${contrastNotes(t.colors || {})}
    ${field('Heading font', `<select data-tk="heading_font">${FONTS().map(([o, l]) => `<option value="${o}" ${(t.heading_font || '') === o ? 'selected' : ''}>${esc(l)}</option>`).join('')}</select>`)}
    ${field('Body font', `<select data-tk="body_font">${FONTS().map(([o, l]) => `<option value="${o}" ${(t.body_font || '') === o ? 'selected' : ''}>${esc(l)}</option>`).join('')}</select>`)}
    <div class="ds-range"><span>Text size</span><input type="range" min="0.8" max="1.3" step="0.05" value="${t.scale ?? 1}" data-tk="scale"><output>${Math.round((t.scale ?? 1) * 100)}%</output></div>
    <div class="ds-group"><p class="eyebrow mb-0">Saved palettes</p>
      ${S.work.palettes.map((p, i) => `<div class="cp-list"><span class="small">${esc(p.name)} <button type="button" class="link small" data-pal-rm="${i}">remove</button></span><div>${p.colors.map((c, j) => `<button type="button" class="cp-swatch" style="--c:${esc(c)}" data-pal-colour="${i}.${j}" title="${esc(c)} (click to remove)"></button>`).join('')}</div></div>`).join('') || '<p class="small muted">None yet. In any colour picker, “Add to palette” saves a colour here.</p>'}
      <button type="button" class="btn small ghost" data-pal-new>+ New palette</button></div>
    </fieldset>
    ${ctx.isAdmin() && !S.reviewing ? `<label class="check small mt-1"><input type="checkbox" data-lock-theme ${S.work.lock_theme ? 'checked' : ''}> Lock colours and fonts (staff cannot change them)</label>` : ''}</div>`;
}

// ------------------------------------------------------------------ AI --
function aiPane() {
  const a = S.ai;
  if (!a) { loadAi(); return '<p class="muted">Loading…</p>'; }
  if (!a.configured) return `<p class="notice info">The AI design assistant is not set up yet.${ctx.isAdmin() ? ' Add a Claude or OpenAI API key to the server settings file (crdc-config.php, outside public_html): <code>\'anthropic\' => [\'api_key\' => \'sk-ant-…\']</code> or <code>\'ai\' => [\'api_key\' => \'sk-…\']</code>. The key stays on the server; it is never sent to browsers.' : ' The administrator needs to add a Claude or OpenAI API key to the server settings.'}</p>`;
  if (!canAi()) return '<p class="notice info">Using the AI design assistant needs “AI design assistant” in Design Studio, from the administrator.</p>';
  const p = S.proposal;
  return `<p class="small muted">Describe the homepage you want. The assistant (${esc(a.model)}) proposes layout, colours, fonts, backgrounds and spacing. You see it in the preview first; nothing changes until you apply it${ctx.isAdmin() ? ' and publish' : ', save it and the administrator approves it'}.</p>
    ${p ? `<div class="ds-proposal"><p class="eyebrow mb-0">Proposal</p><p>${esc(p.summary)}</p>
      <div class="seg" role="group" aria-label="Compare"><button type="button" data-show="proposal" aria-pressed="${S.showing === 'proposal'}">Proposal</button><button type="button" data-show="work" aria-pressed="${S.showing === 'work'}">Current</button></div>
      <div class="flex mt-1"><button type="button" class="btn small ghost" data-ai-discard>Discard</button><button type="button" class="btn small gold" data-ai-apply>Apply to my design</button></div>
      <p class="small muted">Check new headings and texts before publishing: the assistant writes general wording and never adds pictures of its own.</p></div>` : ''}
    <label class="ds-field"><span>Your request</span><textarea data-ai-prompt rows="4" maxlength="2000" placeholder="e.g. Create an elegant art museum homepage">${esc(S.aiPrompt || '')}</textarea></label>
    <div class="flex wrap-gap">${EXAMPLES.map((x) => `<button type="button" class="chip" data-ai-ex>${esc(x)}</button>`).join('')}</div>
    <div class="flex mt-1"><button type="button" class="btn small" data-ai-go>Suggest a design</button><span class="small muted" data-ai-status>${a.used} of ${a.limit} requests used this month</span></div>
    ${ctx.isAdmin() ? `<p class="small mt-1">Monthly limit for all staff: <input type="number" min="0" max="100000" value="${a.limit}" data-ai-limit style="width:6rem"> <button type="button" class="link small" data-ai-limit-save>Save</button></p>` : ''}`;
}
async function loadAi() {
  try { S.ai = await invoke('design', { action: 'status' }); } catch (err) { S.ai = { configured: false }; showError(err); }
  if (S.tab === 'ai') draw();
}

// ================================================================== wire --
function wire() {
  const root = $('.studio');
  root.addEventListener('click', async (e) => {
    const t = e.target;
    try {
      const tab = t.closest('[data-tab]'); if (tab) { S.tab = tab.dataset.tab; return draw(); }
      const lv = t.closest('[data-level]'); if (lv) { S.tab = lv.dataset.level === 'section' ? 'edit' : lv.dataset.level === 'element' ? 'item' : lastPageTab; if ($('.studio').dataset.sheet === 'small') sheet('half'); return draw(); }
      if (t.closest("[data-sheet-toggle]")) return sheet();
      if (await onPagesClick(t)) return;
      const dev = t.closest('[data-device]'); if (dev) { S.device = dev.dataset.device; draw(); fit(); return; }
      if (t.closest('[data-undo]')) return undo('undo');
      if (t.closest('[data-redo]')) return undo('redo');
      if (t.closest('[data-history]')) return historyPanel('site_settings', KEY, { title: `${P.name} design: version history`, onRestored: () => location.reload() });
      if (t.closest('[data-drop-local]')) { localStorage.removeItem(LOCAL); location.reload(); return; }
      const sub = t.closest('[data-sub]'); if (sub) { S.sub = sub.dataset.sub; return draw(); }
      const full = t.closest('[data-full]');
      if (full) { const on = !$('.studio').classList.contains('is-full'); $('.studio').classList.toggle('is-full', on); document.body.classList.toggle('studio-full', on); full.setAttribute('aria-pressed', String(on)); full.textContent = on ? 'Exit full screen' : 'Full screen'; return setTimeout(fit, 50); }
      const scope = t.closest('[data-scope]'); if (scope) { S.allLike = scope.dataset.scope === 'all'; draw(); return push(); }
      const lyr = t.closest('[data-layer]'); if (lyr) { if (itemEditable()) layer(lyr.dataset.layer); return; }
      if (t.closest('[data-item-hide]')) { if (itemEditable()) { const e = curEdit(true); e[devKey()].hide = true; changed({ redraw: true }); } return; }
      if (t.closest('[data-item-home]')) { const e = curEdit(); if (e) { delete e[devKey()].dx; delete e[devKey()].dy; } return changed({ redraw: true }); }
      if (t.closest('[data-item-reset]')) { const e = curEdit(); if (e) S.work.edits.splice(S.work.edits.indexOf(e), 1); return changed({ redraw: true }); }
      const selb = t.closest('[data-select]'); if (selb) { S.selected = selb.dataset.select; S.tab = 'edit'; draw(); return push(true); }
      const row = t.closest('[data-row]');
      if (row) {
        const i = S.work.sections.findIndex((s) => s.id === row.dataset.row); const s = S.work.sections[i];
        const mv = t.closest('[data-move]');
        if (mv) { const j = i + +mv.dataset.move; if (j < 0 || j >= S.work.sections.length) return; S.work.sections.splice(j, 0, S.work.sections.splice(i, 1)[0]); S.selected = s.id; return changed({ redraw: true, scroll: true }); }
        if (t.closest('[data-hide]')) { if (neverHidden(s)) return; s.hidden = !s.hidden; return changed({ redraw: true }); }
        if (t.closest('[data-lock]')) { s.locked = !s.locked; return changed({ redraw: true }); }
        if (t.closest('[data-dup]')) { const c = clone(s); c.id = newId(s.type); c.locked = false; c.label = `${sectionLabel(s)} (copy)`; S.work.sections.splice(i + 1, 0, c); S.selected = c.id; return changed({ redraw: true, scroll: true }); }
        if (t.closest('[data-del]')) {
          if (!(await confirmDialog('Remove this section?', 'You can restore it from “Removed in this session”, or with Undo.', 'Remove'))) return;
          S.removed.push(S.work.sections.splice(i, 1)[0]); if (S.selected === s.id) S.selected = S.work.sections[Math.max(0, i - 1)]?.id; return changed({ redraw: true });
        }
      }
      const add = t.closest('[data-add]');
      if (add) {
        const type = add.dataset.add;
        const content = { text: { title: 'A new heading', text: 'Write the text here.' }, image: { layout: 'left', title: 'A new heading' }, video: { title: 'A new video' }, feed: { source: 'artworks', limit: 4, layout: 'grid', title: 'Featured artworks' }, spacer: {},
          canvas: { width: 'contained', tablet: 'scale', mobile: 'stack', h: { d: 560 }, elements: [
            { id: 'e1', type: 'text', tag: 'h2', text: 'A new heading', size: { d: 56 }, box: { d: { x: 8, y: 18, w: 55, h: 20, z: 1 } } },
            { id: 'e2', type: 'text', tag: 'p', text: 'Write the text here. Drag anything to move it, and drag its corners to resize it.', size: { d: 20 }, box: { d: { x: 8, y: 42, w: 45, h: 22, z: 2 } } },
            { id: 'e3', type: 'button', label: 'Find out more', href: 'about.html', style: 'solid', size: { d: 13 }, box: { d: { x: 8, y: 70, w: 18, h: 9, z: 3 } } },
            { id: 'e4', type: 'shape', fill: '#b0935a33', radius: 2, box: { d: { x: 62, y: 12, w: 30, h: 76, z: 0 } } }] } }[type];
        const s = { id: newId(type), type, hidden: false, locked: false, content, style: type === 'spacer' ? { min_height: 10 } : {} };
        const at = S.work.sections.findIndex((x) => x.id === S.selected);
        S.work.sections.splice(at < 0 ? S.work.sections.length : at + 1, 0, s);
        S.selected = s.id; S.tab = 'edit'; S.sub = 'content';
        return changed({ redraw: true, scroll: true });
      }
      const rs = t.closest('[data-restore]'); if (rs) { const s = S.removed.splice(+rs.dataset.restore, 1)[0]; S.work.sections.push(s); S.selected = s.id; return changed({ redraw: true, scroll: true }); }
      // ----- section editor
      const clr = t.closest('[data-clear]'); if (clr) { set(target(clr.dataset.clear), path(clr.dataset.clear), undefined); return changed({ redraw: true }); }
      if (t.closest('[data-gradient]')) { set(sec(), 'style.bg.gradient', { from: '#0d153000', to: '#0d1530cc', angle: 180 }); return changed({ redraw: true }); }
      if (t.closest('[data-btn-add]')) { const c = sec().content; c.buttons = [...(c.buttons || []), { label: 'Read more', href: 'pages/about/about.html', style: 'solid' }]; return changed({ redraw: true }); }
      const brm = t.closest('[data-btn-rm]'); if (brm) { sec().content.buttons.splice(+brm.dataset.btnRm, 1); return changed({ redraw: true }); }
      if (t.closest('[data-canvas-open]')) {
        const s = sec(); const { openCanvasEditor } = await import('./canvas.js');
        return openCanvasEditor(s, { readonly: !editable(s), canMedia: canMediaHere(),
          onChange: (c) => { const cur = S.work.sections.find((x) => x.id === s.id); if (cur) { cur.content = c; changed(); } },
          onClose: () => draw() });
      }
      const up = t.closest('[data-upload]'); if (up) return upload(up.dataset.upload, up.dataset.kind);
      const re = t.closest('[data-reedit]'); if (re) return reedit(re.dataset.reedit);
      const cb = t.closest('[data-colour]'); if (cb) return pickColour(cb);
      // ----- theme
      if (t.closest('[data-pal-new]')) { S.work.palettes.push({ name: `Palette ${S.work.palettes.length + 1}`, colors: [] }); return changed({ redraw: true }); }
      const prm = t.closest('[data-pal-rm]'); if (prm) { S.work.palettes.splice(+prm.dataset.palRm, 1); return changed({ redraw: true }); }
      const pc = t.closest('[data-pal-colour]'); if (pc && themeEditable()) { const [i, j] = pc.dataset.palColour.split('.').map(Number); S.work.palettes[i].colors.splice(j, 1); return changed({ redraw: true }); }
      // ----- AI
      const ex = t.closest('[data-ai-ex]'); if (ex) { const ta = $('[data-ai-prompt]'); ta.value = ta.value ? `${ta.value}. ${ex.textContent}` : ex.textContent; S.aiPrompt = ta.value; return; }
      if (t.closest('[data-ai-go]')) return aiGo();
      const show = t.closest('[data-show]'); if (show) { S.showing = show.dataset.show; draw(); return push(); }
      if (t.closest('[data-ai-apply]')) return aiDone('applied');
      if (t.closest('[data-ai-discard]')) return aiDone('discarded');
      if (t.closest('[data-ai-limit-save]')) { S.ai = { ...S.ai, ...(await invoke('design', { action: 'limit', limit: +$('[data-ai-limit]').value })) }; toast('Monthly limit saved.', 'success'); return draw(); }
      // ----- save / publish / review
      if (t.closest('[data-publish]')) return publish();
      if (t.closest('[data-reset]')) {
        if (!dirty()) return toast('Nothing to undo: this is the live design.');
        if (!(await confirmDialog(`Go back to the live ${pageName} design?`, 'Your unpublished changes are thrown away.', 'Go back'))) return;
        S.work = clone(S.live); localStorage.removeItem(LOCAL); S.restoredLocal = false; return changed({ redraw: true });
      }
      if (t.closest('[data-rv-approve]')) {
        if (!(await confirmDialog('Approve and publish this design?', `The ${pageName} changes for every visitor. The current design stays in the version history.`, 'Approve & publish'))) return;
        await review('approve', { id: S.reviewing.id, data: S.work });
        toast('Approved and published.', 'success'); location.href = url('admin/approvals.html'); return;
      }
      if (t.closest('[data-rv-changes]')) {
        const ans = await dialog({ title: 'Ask for corrections', body: '<div class="field"><label for="fb">What should be changed?</label><textarea id="fb" rows="4" data-fb></textarea></div>',
          actions: [{ label: 'Cancel', value: null, ghost: true }, { label: 'Send', collect: (d) => ({ fb: d.querySelector('[data-fb]').value.trim() }) }] });
        if (!ans) return;
        await review('changes', { id: S.reviewing.id, feedback: ans.fb });
        toast('Sent back for corrections.', 'success'); location.href = url('admin/approvals.html');
      }
    } catch (err) { showError(err); }
  });

  root.addEventListener('input', (e) => {
    const el = e.target;
    if (el.matches('[data-ai-prompt]')) { S.aiPrompt = el.value; return; }
    if (el.matches('[data-page-filter]')) { S.pageFilter = el.value; draw(); const f = $('[data-page-filter]'); f.focus(); f.setSelectionRange(f.value.length, f.value.length); return; }
    const xy = el.closest('[data-xy]');
    if (xy) { set(sec(), path(xy.dataset.xy), `${$('[data-x]', xy).value}% ${$('[data-y]', xy).value}%`); return changed(); }
    if (el.dataset.tk) {
      const v = el.dataset.tk === 'scale' ? +el.value : el.value || undefined;
      if (v === undefined) delete S.work.theme[el.dataset.tk]; else S.work.theme[el.dataset.tk] = v;
      if (el.type === 'range') el.nextElementSibling.textContent = `${Math.round(v * 100)}%`;
      return changed();
    }
    const k = el.dataset.k; if (!k) return;
    let v;
    if (el.dataset.bool !== undefined) v = el.checked || undefined;
    else if (el.dataset.num !== undefined) { v = el.value === '' ? undefined : +el.value; const o = el.nextElementSibling; if (o?.tagName === 'OUTPUT') o.textContent = `${v ?? ''}${el.dataset.unit || ''}`; }
    else if (el.dataset.url !== undefined) { v = el.value.trim() || undefined; if (v && !safeUrl(v)) { el.setCustomValidity('Use an https:// address or a path inside the website'); el.reportValidity(); return; } el.setCustomValidity(''); v = local(v); }
    else v = el.value === '' ? undefined : el.value;
    if (k === 'edit.s.weight' && v !== undefined) v = +v;
    if (k.endsWith('.pos') || k.endsWith('.pos_mobile')) { if (v === 'custom') v = '50% 50%'; set(target(k), path(k), v); return changed({ redraw: true }); }
    set(target(k), path(k), v);
    if (k === 'content.source') { delete sec().content.ref; return changed({ redraw: true }); }
    if (el.tagName === 'SELECT' || el.type === 'checkbox') return changed({ redraw: k === 'style.surface' ? false : el.type !== 'checkbox' || ['edit.s.lock', 'edit.s.overlap'].includes(k) });
    changed();
  });
  root.addEventListener('change', (e) => {
    if (e.target.matches('[data-lock-theme]')) { S.work.lock_theme = e.target.checked; changed(); }
    if (e.target.dataset.num !== undefined) draw();   // show the "default" link and units
  });
  document.addEventListener('keydown', (e) => {
    if (!(e.ctrlKey || e.metaKey) || e.key.toLowerCase() !== 'z' || e.target.closest('input, textarea')) return;
    e.preventDefault(); undo(e.shiftKey ? 'redo' : 'undo');
  });
  window.addEventListener('beforeunload', (e) => { if (dirty() && !S.reviewing && canEdit()) { e.preventDefault(); e.returnValue = ''; } });

  // Drag and drop in the section list
  let dragId = null;
  root.addEventListener('dragstart', (e) => { const r = e.target.closest('[data-row]'); if (!r) return; dragId = r.dataset.row; r.classList.add('is-drag'); e.dataTransfer.effectAllowed = 'move'; e.dataTransfer.setData('text/plain', dragId); });
  root.addEventListener('dragover', (e) => {
    const over = e.target.closest('[data-row]'); if (!dragId || !over || over.dataset.row === dragId) return;
    e.preventDefault();
    const list = S.work.sections; const from = list.findIndex((s) => s.id === dragId); let to = list.findIndex((s) => s.id === over.dataset.row);
    const r = over.getBoundingClientRect(); if (e.clientY > r.top + r.height / 2 && to < from) to++; else if (e.clientY < r.top + r.height / 2 && to > from) to--;
    if (from === to) return;
    list.splice(to, 0, list.splice(from, 1)[0]);
    const el = $(`[data-row="${CSS.escape(dragId)}"]`); const ref = $$('[data-row]')[to];
    if (el && ref && el !== ref) (to > from ? ref.after(el) : ref.before(el));
    push();
  });
  root.addEventListener('dragend', () => { if (dragId) { S.selected = dragId; dragId = null; changed({ redraw: true }); } });

  // Feed: fill the category / series choices
  new MutationObserver(() => fillRefs()).observe($('[data-pane]'), { childList: true });
}

/** The object a data-k path belongs to ("theme.…" on the design, everything else on the chosen section). */
const target = (k) => (k.startsWith('edit.') ? { edit: curEdit(true) } : k.startsWith('theme.') || k.startsWith('palettes') ? S.work : sec());
const path = (k) => k;

async function fillRefs() {
  const sel = $('[data-refs]'); if (!sel || sel.dataset.filled) return;
  sel.dataset.filled = '1';
  try {
    const list = sel.dataset.refs === 'category' ? await listArtworkCategories() : await listArtworkSeries();
    const cur = sec()?.content?.ref || '';
    sel.innerHTML = `<option value="">Choose…</option>${list.map((x) => `<option value="${esc(x.slug)}" ${x.slug === cur ? 'selected' : ''}>${esc(x.title || x.name || x.slug)}</option>`).join('')}`;
  } catch (err) { sel.innerHTML = `<option value="">${esc(err.message)}</option>`; }
}

// ------------------------------------------------- editing on the page --
/** The chosen element as the design names it: this one only, or every element like it. */
function tgt() {
  const it = S.item; if (!it) return null;
  const one = it.count === 1 || !S.allLike;
  return { sec: it.sec, sel: it.count === 1 ? it.all : one ? it.one : it.all, one };
}
function curEdit(create = false) {
  const t = tgt(); if (!t) return null;
  let e = S.work.edits.find((x) => x.sec === t.sec && x.sel === t.sel);
  if (!e && create) { e = { sec: t.sec, sel: t.sel, s: {}, m: {} }; if (t.one) e.one = true; S.work.edits.push(e); }
  return e;
}
/** Phones get their own place, size and visibility. */
const devKey = () => (S.device === 'mobile' ? 'm' : 's');
const itemEditable = () => S.item && editable(S.work.sections.find((x) => x.id === S.item.sec));
function prune() {
  S.work.edits = (S.work.edits || []).filter((e) => Object.keys(e.s || {}).length || Object.keys(e.m || {}).length || typeof e.text === 'string' || e.src);
}
/** A message from the page in the preview: an element was chosen, dragged, resized or rewritten. */
function onPage(m) {
  if (m.type === 'crdc-design-pick') {
    S.item = m.item; S.allLike = !!(m.item?.record && m.item.count > 1);
    if (m.item) { S.selected = m.item.sec; S.tab = 'item'; }
    draw(); $('[data-pane]').scrollTop = 0; return;
  }
  if (m.type === 'crdc-design-note') return toast(m.text);
  if (!S.item) return;
  if (!itemEditable()) { toast(canEdit() ? 'The administrator locked this section.' : 'You can look, but changing the design needs permission.'); return push(); }
  const e = curEdit(true); const k = devKey();
  if (m.type === 'crdc-design-move') { e[k].dx = m.dx; e[k].dy = m.dy; if (!m.dx) delete e[k].dx; if (!m.dy) delete e[k].dy; }
  if (m.type === 'crdc-design-size') { e[k].w = m.w; if (m.h) e[k].h = m.h; }
  if (m.type === 'crdc-design-text') { if (S.allLike && S.item.count > 1) return toast('Choose “Only this one” to rewrite a single text.'); e.text = m.text; e.one = true; }
  if (m.type === 'crdc-design-hide') e[k].hide = true;
  changed({ redraw: S.tab === 'item' });
}

function itemPane() {
  const it = S.item;
  if (!it) return '<p class="small muted">Click any heading, text, picture, button or card on the page to choose it. Then drag it to move it, drag its corner to resize it, or double-click a text to rewrite it.</p>';
  const s = S.work.sections.find((x) => x.id === it.sec);
  const e = curEdit(false) || { s: {}, m: {} };
  const ro = !itemEditable();
  const phone = S.device === 'mobile';
  const k = (x) => `edit.${phone ? 'm' : 's'}.${x}`;
  const v = (x) => (phone ? e.m : e.s)?.[x];
  const single = it.count === 1 || !S.allLike;
  const scope = it.count > 1 ? `<div class="seg mt-05" role="group" aria-label="Which items"><button type="button" data-scope="one" aria-pressed="${!S.allLike}">Only this one</button><button type="button" data-scope="all" aria-pressed="${S.allLike}">All ${it.count} like it</button></div>
    ${it.record && !S.allLike ? '<p class="small muted">Records change over time: “only this one” follows its place in the list.</p>' : ''}` : '';
  const words = single && it.canText ? field('Text', area_('edit.text', e.text ?? it.text, 3), 'Or double-click the text on the page. Plain text.') : it.record ? '<p class="small muted">The wording and pictures come from the records; their look can be changed here.</p>' : '';
  const pic = single && it.canPic ? mediaPick('edit.src', e.src || '', 'Picture') + field('Description for screen readers', input('edit.alt', e.alt ?? it.alt)) : '';
  const weights = [['', 'As designed'], ...[100, 200, 300, 400, 500, 600, 700, 800, 900].map((w) => [String(w), String(w)])];
  const look = phone ? `<p class="notice info small">Phone layout: place, size and visibility here apply to phones only. Colours and fonts are shared with computers.</p>`
    : `<div class="ds-group"><p class="eyebrow mb-0">Colours</p><div class="cp-fields">${colourBtn('edit.s.color', e.s.color, 'Text colour')}${colourBtn('edit.s.bg', e.s.bg, 'Background')}${colourBtn('edit.s.border', e.s.border, 'Border line')}</div></div>
      <div class="ds-group"><p class="eyebrow mb-0">Font</p>${field('Font', select('edit.s.font', e.s.font || '', FONTS()))}
        ${field('Weight', select('edit.s.weight', e.s.weight ? String(e.s.weight) : '', weights))}
        ${check('edit.s.italic', e.s.italic, 'Italic')}${check('edit.s.upper', e.s.upper, 'Capitals')}${check('edit.s.underline', e.s.underline, 'Underline')}
        ${range('edit.s.ls', e.s.ls, -0.1, 0.5, 0.01, 'em', 'Letter spacing', 0)}${range('edit.s.lh', e.s.lh, 0.8, 3, 0.05, '', 'Line height', 1.4)}</div>
      <div class="ds-group"><p class="eyebrow mb-0">Box</p>${range('edit.s.pad', e.s.pad, 0, 120, 1, 'px', 'Inner space', 0)}${range('edit.s.radius', e.s.radius, 0, 200, 1, 'px', 'Rounded corners', 0)}</div>`;
  return `<div class="ds-edit ${ro ? 'is-readonly' : ''}"><h2 class="h5 mb-0">${esc(it.kind)}</h2>
    <p class="small muted">In “${esc(sectionLabel(s || { type: 'text', id: it.sec }))}”${it.count > 1 ? ` · ${it.count} like it on the page` : ''}</p>${scope}
    ${ro && canEdit() ? '<p class="notice info small">The administrator locked this section.</p>' : ''}
    <fieldset ${ro ? 'disabled' : ''} class="ds-fields">
    <div class="ds-lockrow">${check('edit.s.lock', e.s.lock, 'Lock this item')} <span class="small muted">${e.s.lock ? '🔒 Locked: it cannot be moved, resized or hidden until you unlock it.' : 'A locked item stays exactly where it is while you work on the others.'}</span></div>
    ${words}${pic}
    <fieldset class="ds-group ds-fields" ${e.s.lock ? 'disabled' : ''}><p class="eyebrow mb-0">Position & size${phone ? ' on phones' : ''}</p>
      <div class="ds-xywh">${numF(k('dx'), v('dx'), 'X', 'px across from its place', -3000, 3000)}${numF(k('dy'), v('dy'), 'Y', 'px down from its place', -3000, 3000)}
        ${numF(k('w'), v('w'), 'Width', `px (now ${it.style.w})`, 10, 4000)}${numF(k('h'), v('h'), 'Height', `px (now ${it.style.h})`, 10, 4000)}</div>
      <p class="small muted">${v('dx') || v('dy') ? `Moved ${v('dx') || 0} px across, ${v('dy') || 0} px down. <button type="button" class="link small" data-item-home>Back to its place</button>` : 'Drag it on the page, use the arrow keys, or type the numbers. Only this item moves: the others keep their places.'}</p>
      ${range(k('size'), v('size'), 6, 120, 1, 'px', 'Text size', it.style.size)}
      ${field('Alignment', select(k('align'), v('align') || '', [['', 'As designed'], ['left', 'Left'], ['center', 'Centre'], ['right', 'Right'], ['justify', 'Justified']]))}
      ${check(k('hide'), v('hide'), phone ? 'Hide on phones (delete from phones)' : 'Hide it (delete it from the page; untick to bring it back)')}</fieldset>
    ${layerFields(e)}
    ${look}
    </fieldset>
    <div class="flex wrap-gap mt-1">${!ro && !e.s.lock ? '<button type="button" class="btn small ghost danger" data-item-hide>Delete from the page</button>' : ''}
      ${!ro && curEdit(false) ? '<button type="button" class="btn small ghost" data-item-reset>Undo all changes to this item</button>' : ''}</div>
    <p class="small muted">To repeat an item, add a Free layout or Text section: everything in those can be duplicated. The page’s own items come from its records and settings, so they are hidden rather than truly deleted, and can always be brought back.</p></div>`;
}

/** A number box (empty = as the page has it). */
const numF = (k, v, label, hint, lo, hi) => `<label class="ds-num"><span>${esc(label)}</span><input type="number" inputmode="numeric" data-k="${k}" data-num min="${lo}" max="${hi}" step="1" value="${v ?? ''}" placeholder="—"><small class="muted">${esc(hint)}</small></label>`;
/** Overlap and layers: off by default; when on, the item has its own layer number. */
function layerFields(e) {
  const on = !!e.s.overlap;
  const z = e.s.z ?? 2;
  return `<div class="ds-group"><p class="eyebrow mb-0">Overlap & layers</p>
    ${check('edit.s.overlap', on, 'Enable overlap')}
    ${on ? `<p class="small">Layer <strong data-layer-no>${z}</strong> · higher layers are drawn on top. Only this item changes.</p>
      <div class="seg" role="group" aria-label="Layer"><button type="button" data-layer="up">Overlap up</button><button type="button" data-layer="down" ${z <= 0 ? 'disabled' : ''}>Overlap down</button></div>
      <div class="seg mt-05" role="group" aria-label="Layer order"><button type="button" data-layer="front">Bring to front</button><button type="button" data-layer="back" ${z <= 0 ? 'disabled' : ''}>Send to back</button></div>`
    : '<p class="small muted">Turn on to let this item sit over or under the items around it, and choose its layer.</p>'}
    ${range('edit.s.opacity', e.s.opacity, 0, 100, 1, '%', 'Opacity', 100)}</div>`;
}
/** Overlap up / down, to front / to back: only the chosen item's layer changes. */
function layer(how) {
  const e = curEdit(true); if (!e) return;
  e.s.overlap = true;
  const z = e.s.z ?? 2;
  const inSec = S.work.edits.filter((x) => x !== e && x.sec === e.sec && x.s?.overlap).map((x) => x.s.z ?? 2);
  const top = Math.max(2, ...inSec);
  e.s.z = how === 'up' ? Math.min(999, z + 1) : how === 'down' ? Math.max(0, z - 1) : how === 'front' ? Math.min(999, top + 1) : 0;
  changed({ redraw: true });
}

// ------------------------------------------------------------- colours --
async function pickColour(btn) {
  const k = btn.dataset.colour;
  const isTheme = k.startsWith('theme.');
  if (isTheme ? !themeEditable() : !editable(sec())) return;
  const obj = target(k);
  const before = get(obj, k);
  const picked = await openColorPicker(btn, before, {
    palettes: S.work.palettes.filter((p) => p.colors.length),
    onChange: (c) => { set(obj, k, c); push(); },
    onSavePalette: themeEditable() ? (c) => { if (!S.work.palettes.length) S.work.palettes.push({ name: 'Palette 1', colors: [] }); const p = S.work.palettes.at(-1); if (!p.colors.includes(c) && p.colors.length < 16) p.colors.push(c); } : null,
  });
  if (picked === null) set(obj, k, before); else set(obj, k, picked || undefined);
  changed({ redraw: true });
}

// --------------------------------------------------------------- media --
async function upload(k, kind) {
  const { pickAndUpload } = await import('../editor/media.js');
  const res = await pickAndUpload(kind === 'video' ? 'video/*' : 'image/*', { section: 'design' });
  const r = res[0]; if (!r) return;
  set(target(k), k, local(r.url));
  if (kind === 'image' && k === 'content.src' && r.alt && !sec().content.alt) sec().content.alt = r.alt;
  if (kind === 'video' && r.poster && !sec().content.poster) sec().content.poster = local(r.poster);
  changed({ redraw: true });
}
async function reedit(k) {
  const { editExisting } = await import('../editor/media.js');
  const r = await editExisting(url(get(target(k), k)), { section: 'design' });
  if (r?.url) { set(target(k), k, local(r.url)); changed({ redraw: true }); }
}

// -------------------------------------------------------------- publish --
async function publish() {
  if (!dirty()) return toast('Nothing to publish: this is already the live design.');
  if (!(await confirmDialog(`Publish this ${pageName} design?`, 'Every visitor sees it at once. The current design stays in the version history, so you can restore it.', 'Publish'))) return;
  await saveSetting(KEY, S.work);
  S.live = clone(S.work);
  localStorage.removeItem(LOCAL); S.restoredLocal = false;
  toast(`Published. The ${pageName} now shows this design.`, 'success');
  draw();
}

// ------------------------------------------------------------------ AI --
async function aiGo() {
  const prompt = ($('[data-ai-prompt]')?.value || '').trim();
  if (prompt.length < 3) return toast('Describe the design you want first.');
  const btn = $('[data-ai-go]'); const st = $('[data-ai-status]');
  btn.disabled = true; btn.textContent = 'Designing…';
  st.textContent = 'The assistant is working. This can take up to a minute or two.';
  try {
    const r = await invoke('design', { action: 'ai', prompt, design: S.work });
    S.proposal = { ...r, design: normal(r.design) };
    S.ai = { ...S.ai, used: r.used, limit: r.limit };
    S.showing = 'proposal';
    draw(); push();
  } catch (err) {
    btn.disabled = false; btn.textContent = 'Suggest a design';
    st.textContent = err.message;
    showError(err);
  }
}
async function aiDone(status) {
  const p = S.proposal; if (!p) return;
  invoke('design', { action: 'ai_result', job_id: p.job_id, status }).catch(() => {});
  if (status === 'applied') {
    // Staff keep the administrator's locked sections exactly as they are.
    const locked = new Map(S.work.sections.filter((s) => s.locked).map((s) => [s.id, s]));
    S.work = normal({ ...p.design, sections: p.design.sections.map((s) => locked.get(s.id) || s), lock_theme: S.work.lock_theme, ...(S.work.lock_theme && !ctx.isAdmin() ? { theme: S.work.theme, palettes: S.work.palettes } : {}) });
    toast(ctx.isAdmin() ? 'Applied. Check it, then publish.' : 'Applied. Check it, then save and submit it for approval.', 'success');
  }
  S.proposal = null; S.showing = 'work';
  if (!S.work.sections.some((s) => s.id === S.selected)) S.selected = S.work.sections[0]?.id;
  changed({ redraw: true });
}

