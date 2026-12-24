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
   Work is saved while it is done: in this browser at once, and as the person's
   own draft on the website a moment later (functions/v1/studio), so it is there
   after a reload and on their other devices. Visitors never see a draft.
   ========================================================================== */
import { $, $$, esc, url, fmtDateTime, toast, showError, confirmDialog, dialog } from '../components.js';
import { getSetting, saveSetting, invoke, listArtworkCategories, listArtworkSeries } from '../database.js';
import { ctx, area, setActions } from './shell.js';
import { drafts, review, usesDrafts, openDraft, draftBar, draftButtons, wireDraft, historyPanel, statusPill, logVisit } from './review.js';
import { PAGES, NEVER_HIDDEN, builtinsOf, pageDef, FEEDS, TYPES, SURFACES, defaultDesign, sectionLabel as label0, isColor, safeUrl } from '../design.js';
import { GROUPS, SITE_PAGES, isCustomId } from '../sitepages.js';
import { openColorPicker, contrast } from './colorpicker.js';
import { fontChoices } from '../typography.js';
import { upgradeNames, boxPerScreen, ownBg, ITEM_TYPES } from '../blocks.js';
import { screensOf, screenAt, bandOf, followedBy, unitAt, BANDS, MAX_SCREENS } from '../screens.js';
import { pictures, find as findOnPage, contentPath, capture, hold } from '../pageedit.js';
import { numBox, showNum } from '../numbox.js';
import { savedDesigns } from './designlibrary.js';
import { putClip, getClip, packItem, packSection, pasteBlock, pasteSection, snapshot, lookOf, wearLook } from './blockkit.js';
import { byHand, setFollow, canMediaHere, field, input, area_, select, check, range, numF, colourBtn, mediaPick, panel, setOpen, box } from './designfields.js';
import { backgroundFields, surfaceFields, sides, borderFields, arrangeFields, limits, addContent, itemList, itemFields, itemPlace, itemName, removeItem, duplicateItem, copySectionParts, readEmbed, adjustBtn, setPicked, onBlockClick, onBlockSelect } from './blocks.js';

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
/** Common screens for the preview: [width, name]. Any other width can be chosen with the slider or typed. */
const COMMON = [[320, 'Small phone'], [360, 'Android phone'], [390, 'Phone'], [430, 'Large phone'], [600, 'Folding phone, open'], [768, 'Small tablet'], [834, 'Tablet'], [1024, 'Tablet, held sideways'],
  [1280, 'Small laptop'], [1366, 'Laptop'], [1536, 'Large laptop'], [1920, 'Desktop'], [2560, 'Very large desktop']];
const WIDTHS = [280, 3840];
const DEVICES = { desktop: [1366, 'Desktop'], tablet: [834, 'Tablet'], mobile: [390, 'Mobile'] };
const THEME_COLORS = [['bg', 'Page background'], ['heading', 'Headings'], ['text', 'Body text'], ['muted', 'Quiet text'], ['accent', 'Accent (numbers, small marks)'],
  ['button_bg', 'Button'], ['button_text', 'Button text'], ['button_hover_bg', 'Button on hover'], ['button_hover_text', 'Button text on hover'],
  ['border', 'Borders & lines'], ['link_hover', 'Links on hover'], ['nav_bg', 'Navigation bar'], ['nav_text', 'Navigation text'], ['footer_bg', 'Footer'], ['footer_text', 'Footer text']];
const SECTION_COLORS = THEME_COLORS.slice(0, 11).map(([k, l]) => [k, k === 'bg' ? 'Section background' : l]);
/** Fonts to choose from: the built-in ones and the uploaded ones that are switched on (Fonts & typography). */
let fontManifest = null;
const FONTS = () => [['', 'As designed'], ...fontChoices(fontManifest).map((c) => [c.key, `${c.name}${c.builtin ? '' : ' (uploaded)'}`])];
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
/** The picture the page itself has in its heading (js/design.js withOwnPic). */
function ownPicture() { try { return $('[data-frame]').contentDocument.querySelector('.page-hero')?.dsOwn || null; } catch { return null; } }
/** Before a background setting of such a heading changes: from now on its own picture follows them (js/blocks.js ownBg). */
function ownFollows(k) {
  if (!/^style\.bg\./.test(k) || sec()?.key !== 'hero' || !ownPicture()) return;
  const bg = ownBg(sec().style.bg); if (typeof bg.own !== 'boolean') sec().style.bg = { ...bg, own: true };
}
/** One of the site's surfaces, or blank, has its own colour: an earlier choice does not cover it. "Any colour" starts with one. */
function surfaceChosen(s) {
  if (s.style.surface === 'color') { if (!s.style.colors?.bg) set(s, 'style.colors.bg', '#ffffff'); } else if (!['own', 'texture'].includes(s.style.surface || '')) { set(s, 'style.colors.bg', undefined); }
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
  live: null, work: null, rev: null, reviewing: null, selected: null, width: innerWidth <= 600 ? 390 : innerWidth <= 900 ? 834 : 1366, every: false, tab: 'sections',
  undo: [], redo: [], removed: [], frameReady: false, proposal: null, showing: 'work', ai: null,
  pages: null, pageFilter: '',
  saved: null,   // one of the Saved Designs is open instead of the page: { ref, id, name, type, mode, opened } (see openSaved)
};
/** The device the previewed width belongs to. */
const device = () => ({ d: 'desktop', t: 'tablet', m: 'mobile' }[bandOf(S.width)]);
const canEdit = () => ctx.isAdmin() || ctx.can('design.edit');
const canAi = () => ctx.isAdmin() || (ctx.can('design.ai') && ctx.can('design.edit'));
/** May this person change this section (administrator: always; staff: not when locked)? */
const editable = (s) => canEdit() && !S.reviewing && (ctx.isAdmin() || !s?.locked);
const themeEditable = () => canEdit() && !S.reviewing && (ctx.isAdmin() || !S.work.lock_theme);
const sec = () => S.work.sections.find((s) => s.id === S.selected) || null;

// ================================================================= render --
/** Small line pictures for the top row. */
const icon = (d) => `<svg viewBox="0 0 24 24" width="20" height="20" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="${d}"/></svg>`;
const ICON = { back: icon('M15 5l-7 7 7 7'), undo: icon('M9 6L4 11l5 5M4 11h10a5 5 0 0 1 0 9h-3'), redo: icon('M15 6l5 5-5 5M20 11H10a5 5 0 0 0 0 9h3'), panel: icon('M4 5h16v14H4zM10 5v14'), more: icon('M5 12h.01M12 12h.01M19 12h.01').replace('1.8', '3'), down: icon('M7 10l5 5 5-5') };
const FULL_KEY = 'crdc-design-window';   // "admin" = keep the admin menu beside the studio; otherwise the studio fills the window
const wantsFull = () => { try { return localStorage.getItem(FULL_KEY) !== 'admin'; } catch { return true; } };
function setFull(on) {
  $('.studio').classList.toggle('is-full', on); document.body.classList.toggle('studio-full', on);
  const b = $('[data-full]'); b.setAttribute('aria-pressed', String(on)); b.textContent = on ? 'Show the admin menu' : 'Use the whole window';
  setTimeout(fit, 50);
}
const closePops = (but = null) => $$('.st-pop[open]').forEach((d) => { if (d !== but) d.open = false; });
/** On a phone the Desktop / Tablet / Mobile buttons move from the top row into the screen menu. */
function placeDevices() {
  const small = matchMedia('(max-width: 700px)'); const seg = $('.studio-dev'); const pop = $('[data-pop="screen"]');
  const put = () => (small.matches ? $('.st-pop-in', pop).prepend(seg) : pop.before(seg));
  put(); small.addEventListener('change', put);
}

export async function render() {
  // Created pages (and, for the administrator, the deleted ones): the page panel lists them with the built-in pages.
  S.pages = await invoke('pages', { action: 'list' }).catch(() => ({ pages: [], deleted: [] }));
  if (isCustomId(ASKED)) {
    const mine = S.pages.pages.find((x) => `page:${x.slug}` === ASKED);
    if (!mine) { area().innerHTML = `<p class="notice warn">This page does not exist any more. <a href="${studioUrl('home')}">Open the homepage design</a>.</p>`; return; }
    choosePage(ASKED, mine);
  } else choosePage(pageDef(ASKED) ? ASKED : 'home');
  const ref = new URLSearchParams(location.search).get('design'); const saved = ref ? await fetchSaved(ref) : null; if (saved === 'moved') return;
  logVisit(HOME ? 'admin/design.html' : `admin/design.html?page=${PAGE}`, 'design');
  if (!HOME) { document.title = `Edit Page Design: ${P.name} — CRDC`; const h = $('[data-admin-title]'); if (h) h.textContent = `Edit Page Design: ${P.name}`; }
  const [live, fonts, mine, list] = await Promise.all([getSetting(KEY).catch(() => ({})), getSetting('fonts').catch(() => ({})),
    canEdit() && !saved ? studio('draft_get', { page: PAGE }).catch(() => null) : null, canEdit() ? studio('draft_list').catch(() => null) : null]);
  fontManifest = fonts;
  S.drafts = new Set((list?.drafts || []).map((x) => x.design));
  S.live = normal(live?.sections?.length ? live : defaultDesign(PAGE));
  S.work = clone(S.live);

  const revId = !saved && new URLSearchParams(location.search).get('revision');
  if (revId) {
    try {
      const r = (await drafts('get', { id: revId })).revision;
      if (r.kind === 'site_settings' && r.target_id === KEY && r.data) {
        if (ctx.isAdmin() && r.author_id !== ctx.profile?.id) S.reviewing = r; else S.rev = r;
        S.work = normal(r.data);
      }
    } catch (err) { showError(err); }
  } else if (usesDrafts() && !saved) {
    S.rev = await openDraft('site_settings', KEY).catch(() => null);
    if (S.rev?.data) S.work = normal(S.rev.data);
  }
  if (saved) openSaved(saved); else if (!S.reviewing) loadWork(mine);
  S.selected = S.work.sections[0]?.id || null;
  const back = restorePlace();
  const want = new URLSearchParams(location.search).get('section'); if (want && S.work.sections.some((s) => s.id === want)) S.selected = want;   // "Open where it was made" (js/worktrace.js)

  setActions('');
  area().innerHTML = `<div class="studio" data-media-section="design" data-sheet="half">
    <div class="studio-bar st-bar">
      <a class="st-ic studio-exit" href="${url('admin/dashboard.html')}" title="Back to the admin panel" aria-label="Back to the admin panel">${ICON.back}</a>
      <div class="studio-where"><button type="button" class="studio-page" data-show-pages>${whereHtml()}</button><small data-state></small></div>
      <div class="seg studio-dev" role="group" aria-label="Preview size">${Object.entries(DEVICES).map(([k, [, l]]) => `<button type="button" data-device="${k}" aria-pressed="${k === device()}">${l}</button>`).join('')}</div>
      <details class="st-pop" data-pop="screen"><summary title="Screen width, and which screens a change is for"><span data-screen-label></span>${ICON.down}</summary><div class="st-pop-in"><div class="ds-screen" data-screenbar></div></div></details>
      <button type="button" class="st-ic" data-undo title="Undo (Ctrl+Z)" aria-label="Undo">${ICON.undo}</button><button type="button" class="st-ic" data-redo title="Redo (Ctrl+Shift+Z)" aria-label="Redo">${ICON.redo}</button>
      <button type="button" class="st-ic studio-side" data-side aria-pressed="false" title="Hide the panel: the page gets all the room" aria-label="Hide the panel">${ICON.panel}</button>
      <details class="st-pop" data-pop="more"><summary class="st-ic" title="More" aria-label="More">${ICON.more}</summary><div class="st-pop-in st-menu">
        <div data-more-actions></div>
        <a class="btn small ghost" href="${url(P.file)}" target="_blank" rel="noopener">Open live ${esc(pageName)} ↗</a>
        ${ctx.isAdmin() && !S.saved ? '<button type="button" class="btn small ghost" data-history>Version history</button>' : ''}
        <button type="button" class="btn small ghost" data-full></button></div></details>
      <span data-main-actions></span>
    </div>
    <div data-banner></div>
    <div class="studio-body">
      <aside class="studio-panel">
        <button type="button" class="studio-sheet-handle" data-sheet-toggle aria-label="Make the panel bigger or smaller"><span></span></button>
        <div class="studio-levels" role="tablist" aria-label="Editing level">${LEVELS.map(([k, l]) => `<button type="button" role="tab" data-level="${k}"><span>${l}</span><small data-level-note="${k}"></small></button>`).join('')}</div>
        <div class="studio-tabs" role="tablist" aria-label="Page settings" data-pagetabs>${PAGE_TABS().map(([k, l]) => `<button type="button" role="tab" data-tab="${k}">${l}</button>`).join('')}</div>
        <div class="studio-pane" data-pane></div>
      </aside>
      <div class="studio-view"><div class="ds-screen" data-screenbar></div><div class="ds-adjbar" data-adjbar role="group" aria-label="Adjust the picture" hidden></div>
      <div class="studio-stage" data-stage>
        <div class="ds-scroll" data-scrollbar role="scrollbar" aria-orientation="vertical" aria-label="Scroll the page" aria-valuemin="0" aria-valuemax="100" aria-valuenow="0" tabindex="0">
          <button type="button" class="ds-scroll-step" data-scroll-step="-1" tabindex="-1" aria-label="Scroll up">▲</button>
          <div class="ds-scroll-track" data-scroll-track><div class="ds-scroll-thumb" data-scroll-thumb></div></div>
          <button type="button" class="ds-scroll-step" data-scroll-step="1" tabindex="-1" aria-label="Scroll down">▼</button>
        </div>
        <div class="studio-device" data-devicebox><iframe title="${esc(P.name)} preview" data-frame src="${previewSrc(P.file)}"></iframe></div></div></div>
    </div></div>`;

  placeDevices(); setFull(wantsFull());
  const frame = $('[data-frame]');
  window.addEventListener('message', (e) => {
    if (e.origin !== location.origin || e.source !== frame.contentWindow) return;
    if (e.data?.type === 'crdc-design-ready') { S.frameReady = true; push(); setTimeout(() => { if (S.tab === 'edit' && ownPicture()) draw(); }, 300); if (back?.item || back?.top) { setTimeout(() => { if (back.item) toPage(back.item); setTimeout(() => { if (back.top) scrollPage(back.top); back.item = back.top = null; }, 350); }, 350); } }
    if (e.data?.type === 'crdc-design-select') { closePops(); S.selected = e.data.id; S.item = null; S.tab = 'edit'; draw(); push(); $('[data-pane]').scrollTop = 0; }
    if (e.data?.type === 'crdc-design-scroll') { SC.top = e.data.top; SC.height = e.data.height; SC.view = e.data.view; if (!SC.drag) thumb(); keepPlace(); return; }
    if (e.data?.type === 'crdc-design-key') { shortcut(e.data.key, e.data.shift); return; }
    if (e.data?.type?.startsWith('crdc-design-') && e.data.type !== 'crdc-design-ready' && e.data.type !== 'crdc-design-select') onPage(e.data);
  });
  new ResizeObserver(fit).observe($('[data-stage]'));
  scrollbar();
  wire();
  draw();
  fit();
}

/** What is being edited, in the top row: a page, or one of the Saved Designs. */
const KIND = { draft: 'Saved draft', template: 'Template', published: 'Published version' };
function whereHtml() {
  if (S.saved) return `<span class="sd-type is-${S.saved.type}">${KIND[S.saved.type]}</span> <strong>${esc(S.saved.name)}</strong>${ICON.down}`;
  return `<span>Page:</span> <strong>${esc(P.name)}</strong>${P.custom ? ` <span class="badge ${currentCustom()?.status === 'published' ? 'ok' : 'warn'}">${currentCustom()?.status === 'published' ? 'Published' : 'Draft'}</span>` : ''}${ICON.down}`;
}
function drawWhere() { const b = $('[data-show-pages]'); if (!b) return; b.innerHTML = whereHtml(); b.title = S.saved ? `Open now: ${KIND[S.saved.type].toLowerCase()} “${S.saved.name}” (${P.name}). Choose another saved design or page.` : 'Choose another page, or create one'; $('.studio').classList.toggle('is-saved', !!S.saved); }

// ------------------------------------------------------- saved designs --
/*
 * One of the Saved Designs can be open in the studio instead of a page (?design=<ref>, js/admin/designlibrary.js). What is
 * changed then goes to that design and never to the page. S.saved.mode says how:
 *   auto  one's own saved draft: saved by itself, like the draft of a page
 *   ask   a template: kept in this browser until "Save template"
 *   copy  something that may not change (a published version, somebody else's template): the first change makes a new saved draft
 */
async function fetchSaved(ref) {
  try {
    const d = (await studio('library_get', { ref })).design;
    if (d.page !== PAGE) { location.replace(designUrl(d)); return 'moved'; }
    return d;
  } catch (err) { showError(err); history.replaceState(null, '', studioUrl(PAGE)); return null; }
}
const designUrl = (d) => { if (d.status === 'autosaved') return studioUrl(d.page); const u = new URL(studioUrl(d.page), location.href); if (d.ref.startsWith('rev:')) u.searchParams.set('revision', d.ref.slice(4)); else u.searchParams.set('design', d.ref); return u.href; };
function adoptSaved(d) {
  const mode = !d.ref.startsWith('saved:') || !d.may_change ? 'copy' : d.type === 'template' ? 'ask' : 'auto';
  S.saved = { ref: d.ref, id: d.ref.slice(6), name: d.name || (d.type === 'published' && d.updated_at ? `${P.name}, ${when(d.updated_at)}` : P.name), type: d.type, mode, opened: S.saved?.opened };
  LOCAL = `crdc-design-work:${d.ref}`; SV.ver = d.version ?? null; SV.at = d.updated_at || null; SV.stale = false;
}
const when = (d) => new Date(d).toLocaleString([], { day: 'numeric', month: 'short', year: 'numeric', hour: 'numeric', minute: '2-digit' });
/** Show a saved design exactly as it was saved, or with what this browser could not save yet. */
function openSaved(d) {
  adoptSaved(d); S.live = normal(d.data); S.work = clone(S.live); S.saved.opened = clone(S.live); SV.state = 'saved';
  let keep = null; try { keep = JSON.parse(localStorage.getItem(LOCAL) || 'null'); } catch { /* nothing kept */ }
  if (!keep?.work || keep.synced || keep.user !== ctx.profile?.id || same(normal(keep.work), S.work)) return forgetLocal();
  if (keep.ver === SV.ver) { S.work = normal(keep.work); queueSave(1500); } else S.other = { work: keep.work, at: keep.at };
}
/** Save the open design into itself (a new one when it may not change). Returns true when it is there. */
async function saveSaved({ force = false } = {}) {
  clearTimeout(SV.timer); if (!canEdit()) return true; if (SV.busy) await SV.busy;
  if (S.conflict && !force) return false; if (!dirty()) { SV.state = 'saved'; state(); return true; }
  const work = clone(S.work); const o = S.saved; SV.state = 'saving'; state();
  SV.busy = (async () => {
    try {
      const r = await studio('library_save', o.mode === 'copy' ? { kind: 'draft', name: `${o.name} (changed)`.slice(0, 80), page: PAGE, data: work } : { id: o.id, data: work, version: SV.ver, force });
      if (r.conflict) { S.conflict = { draft: { data: r.design.data, version: r.design.version, saved_at: r.design.updated_at } }; SV.state = 'conflict'; banner(); return false; }
      if (o.mode === 'copy') {
        forgetLocal(); adoptSaved(r.design); history.replaceState(null, '', designUrl(r.design)); drawWhere(); LIB.stale();
        toast(`Your changes are kept as the new saved draft “${r.design.name}”. “${o.name}” itself stays as it was.`, 'success');
      }
      S.live = work; SV.ver = r.design.version; SV.at = r.design.updated_at; S.conflict = null;
      if (same(work, S.work)) { SV.state = 'saved'; forgetLocal(); } else { SV.state = 'waiting'; keepLocal(); queueSave(); }
      if (force) banner(); actions();
      return true;
    } catch (err) {
      SV.state = 'error'; SV.error = err.message; clearTimeout(SV.timer); if (err.code !== 404 && err.code !== 403) SV.timer = setTimeout(() => saveSaved(), 15000); return false;
    } finally { state(); }
  })();
  const ok = await SV.busy; SV.busy = null; return ok;
}
/** Before a design is used, previewed or copied: what is open and not saved yet goes in first. */
async function flush(ref) {
  if (S.reviewing || !dirty() || ref !== openRef()) return true;
  if (S.saved?.mode === 'ask' && !(await confirmDialog(`Save the template “${S.saved.name}” first?`, 'It has changes that are not saved in it yet.', 'Save the template'))) return false;
  if (S.saved ? await saveSaved() : await saveDraft()) return true;
  toast(S.conflict ? 'First choose which version to keep.' : `Not saved: ${SV.error}`); return false;
}
const openRef = () => (S.saved ? S.saved.ref : S.reviewing ? `rev:${S.reviewing.id}` : S.rev && SV.ver === null && !dirty() ? `rev:${S.rev.id}` : `draft:${PAGE}`);
/** Leave without the browser's question: what was open is gone or saved. */
const go = (href) => { clearTimeout(SV.timer); SV.leaving = true; if (new URL(href, location.href).href === location.href) location.reload(); else location.href = href; };
let lib = null;
const LIB = {
  get: () => (lib ||= savedDesigns({
    studio, askName, page: () => PAGE, pages: () => S.pages?.pages || [], canEdit: () => canEdit(), isAdmin: () => ctx.isAdmin(), openRef, flush,
    settle: async () => { if (!dirty() || !savesDrafts() || await saveDraft()) return true; toast(S.conflict ? 'First choose which draft to keep.' : `Your open draft could not be saved, so nothing was changed: ${SV.error}`); return false; },
    open: (d) => leave(designUrl(d)),
    current: () => ({ name: S.saved ? S.saved.name : P.name, data: S.work }),
    renamed: (ref, name) => { if (S.saved?.ref === ref) { S.saved.name = name; drawWhere(); } },
    removed: async (ref) => {
      if (ref !== openRef() && !(ref === `draft:${PAGE}` && !S.saved)) return;
      clearTimeout(SV.timer); if (SV.busy) await SV.busy; clearTimeout(SV.timer); forgetLocal(); S.drafts?.delete(PAGE); go(studioUrl(PAGE));
    },
    applied: async ({ page, how }) => {
      if (how === 'draft' || how === 'new') { if (S.saved?.mode === 'ask' && dirty()) keepLocal(); return go(studioUrl(page)); }
      if (how === 'live' && page === PAGE && !S.saved) go(studioUrl(page));
    },
  })),
  mounted: () => S.tab === 'library' && !!$('[data-pane] > .sd'),
  stale: () => { if (LIB.mounted()) LIB.get().refresh(); },
};

/** A design in the shape the studio expects (every section with content and style). */
function normal(d) {
  // The server writes an empty map as [] (PHP): make every map a real object again, or new keys would be lost.
  const obj = (v) => (v && typeof v === 'object' && !Array.isArray(v) ? v : {});
  const o = upgradeNames(clone(d || {}));
  o.v = 2;
  o.items = Array.isArray(o.items) ? o.items : [];
  o.theme = obj(o.theme); o.theme.colors = obj(o.theme.colors); o.palettes = Array.isArray(o.palettes) ? o.palettes : []; o.lock_theme = !!o.lock_theme;
  o.edits = (Array.isArray(o.edits) ? o.edits : []).filter((e) => e && typeof e === 'object').map((e) => ({ ...e, s: obj(e.s), m: obj(e.m), ...(e.t ? { t: obj(e.t) } : {}), ...(e.x ? { x: Object.fromEntries(Object.entries(obj(e.x)).map(([k, v]) => [k, obj(v)])) } : {}) }));
  if (!Array.isArray(o.screens) || !o.screens.length) delete o.screens;
  o.sections = (o.sections || []).map((s) => {
    const x = { hidden: false, locked: false, ...s, content: obj(s.content), style: obj(s.style) };
    if (neverHidden(x)) x.hidden = false;
    if ('bg' in x.style) x.style.bg = obj(x.style.bg);
    if ('colors' in x.style) x.style.colors = obj(x.style.colors);
    for (const k of ['box', 'box_t', 'box_m', 'x']) if (k in x.style) x.style[k] = obj(x.style[k]);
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
function push(scroll = false, choose = null) {
  const f = $('[data-frame]');
  if (!S.frameReady || !f?.contentWindow) return;
  const d = S.showing === 'proposal' && S.proposal ? S.proposal.design : S.work;
  f.contentWindow.postMessage({ type: 'crdc-design', design: d, selected: S.showing === 'proposal' ? null : S.selected, item: S.item && S.showing !== 'proposal' ? tgt() : null, scroll, choose, adjust: adjTarget() }, location.origin);
  adjBar();
}
function fit() {
  const stage = $('[data-stage]'); const box = $('[data-devicebox]'); if (!stage || !box) return;
  const w = S.width;
  const pad = getComputedStyle(stage); const px = (side) => parseFloat(pad[`padding${side}`]) || 0;
  const k = Math.min(1, (stage.clientWidth - px('Left') - px('Right')) / w);
  box.style.width = `${w}px`; box.style.height = `${(stage.clientHeight - px('Top') - px('Bottom')) / k}px`;
  box.style.transform = `scale(${k})`;
  stage.dataset.scale = k.toFixed(2);
  thumb();
}

// ------------------------------------------------------------- screens --
/*
 * The page can be looked at in any width. The width decides which settings the panel shows: a screen range the person
 * added, or phones, tablets, computers. "Every screen" writes what all of them follow instead (the computer's settings).
 */
const scr = () => screenAt(S.work, S.width);
const myScreens = () => screensOf(S.work);
const BAND_NAME = { d: 'computers', t: 'tablets', m: 'phones' };
const span = ([a, b]) => (b === Infinity ? `from ${a} px` : a <= 1 ? `up to ${b} px` : `${a} to ${b} px`);
const screenName = (id) => BAND_NAME[id] || `“${myScreens().find((x) => x.id === id)?.name || 'Screen'}”`;
const rangeOf = (id) => BANDS[id] || myScreens().find((x) => x.id === id)?.range || BANDS.d;
/** Where changes go: "s" (all screens follow it), "t", "m", or an added range's id. */
const devKey = () => { const id = scr(); return id === 'd' || S.every ? 's' : id; };
/** Places and sizes made for computers never reach phones, so on a phone they are always the phone's own. */
const placeKey = () => (S.every && bandOf(S.width) === 'm' ? scr() : devKey());
const keyPath = (k) => (['s', 't', 'm'].includes(k) ? k : `x.${k}`);
const ownPart = (e, k) => get(e || {}, keyPath(k)) || {};
/** The path of a section's own setting on the chosen screen. */
const secKey = (name, k = devKey()) => (k === 's' ? `style.${name}` : k === 't' || k === 'm' ? `style.${name}_${k}` : `style.x.${k}.${name}`);
/** The screen whose settings apply where the chosen one has none, in words. */
function followName() {
  const id = scr(); if (id === 't' || id === 'm' || id === 'd') return 'as on computers';
  const b = bandOf(S.width); return b === 'd' ? 'as on computers' : `as on ${BAND_NAME[b]}`;
}
/** The value a field follows while the chosen screen has none of its own (setFollow in js/admin/designfields.js). */
function followed(k) {
  let m = /^edit\.(?:x\.)?(\w+)\.(.+)$/.exec(k); let of = null;
  if (m) { if (m[1] === 's' || k.startsWith('edit.bg')) return undefined; of = curEdit(); } else if ((m = /^style\.(?:box_([tm])|x\.(\w+)\.box)\.(.+)$/.exec(k))) { m = [m[0], m[1] || m[2], m[3]]; of = boxPerScreen(sec()?.style); }
  if (m) {
    if (!of) return undefined;
    const band = m[1] === 'm' || myScreens().find((x) => x.id === m[1])?.band === 'm';
    if (band && ['cols', 'rows', 'nowrap'].includes(m[2])) return (m[1] === 'm' ? undefined : of.m?.[m[2]]) ?? (m[2] === 'cols' ? 1 : undefined);   // a phone has its own arrangement
    return get(followedBy(of, m[1], myScreens()), m[2]);
  }
  if ((m = /^style\.(pad_top|pad_bottom|min_height|align)_[tm]$/.exec(k))) return sec()?.style?.[m[1]];
  if ((m = /^style\.x\.(\w+)\.(\w+)$/.exec(k))) { const st = sec()?.style || {}; return st[`${m[2]}_${bandOf(S.width)}`] ?? st[m[2]]; }
  return undefined;
}

function screenBar() {
  const bar = $('[data-screenbar]'); if (!bar) return;
  const id = scr(); const x = myScreens().find((y) => y.id === id);
  if (!bar.childElementCount) {
    bar.innerHTML = `<div class="ds-screen-row"><label class="ds-screen-w"><span>Width</span><input type="range" min="${WIDTHS[0]}" max="${WIDTHS[1]}" step="1" data-width aria-label="Screen width of the preview"></label>
        <label class="ds-screen-n"><input type="number" inputmode="numeric" min="${WIDTHS[0]}" max="${WIDTHS[1]}" data-width-no aria-label="Screen width in pixels"><span>px</span></label>
        <select data-width-common aria-label="Common screens"></select></div>
      <div class="ds-screen-row" data-screen-scope></div>`;
  }
  $('[data-width]', bar).value = S.width; $('[data-width-no]', bar).value = S.width;
  const all = S.every && id !== 'd'; $('[data-screen-label]').innerHTML = `<b>${S.width} px</b><small>${id === 'd' ? 'for computers' : all ? 'for every screen' : `only ${esc(x ? x.name : BAND_NAME[id])}`}</small>`;
  const mine = myScreens();
  $('[data-width-common]', bar).innerHTML = `<option value="">${COMMON.some(([w]) => w === S.width) ? '' : `${S.width} px`}</option>${mine.length ? `<optgroup label="Your screen sizes">${mine.map((y) => `<option value="${y.ref}">${esc(y.name)} (${span(y.range)})</option>`).join('')}</optgroup>` : ''}<optgroup label="Common screens">${COMMON.map(([w, n]) => `<option value="${w}" ${w === S.width ? 'selected' : ''}>${n} · ${w} px</option>`).join('')}</optgroup>`;
  const only = id === 'd' ? '<span class="small">Changes here are for <strong>computers</strong>. Tablets and phones follow them until they get their own.</span>'
    : `<div class="seg" role="group" aria-label="Which screens a change is for"><button type="button" data-every="0" aria-pressed="${!S.every}">Only ${esc(x ? x.name : BAND_NAME[id])}</button><button type="button" data-every="1" aria-pressed="${S.every}">Every screen</button></div>`;
  $('[data-screen-scope]', bar).innerHTML = `${only}<span class="small muted">${span(rangeOf(id))}</span>${canEdit() && !S.reviewing ? (x ? '<button type="button" class="link small" data-screen-edit>Change this range</button><button type="button" class="link small" data-screen-del>Remove it</button>'
    : `<button type="button" class="btn small ghost" data-screen-new ${mine.length >= MAX_SCREENS ? 'disabled' : ''}>+ Own settings around ${S.width} px</button>`) : ''}`;
}
/** Show the page in another width. */
let widthTimer = null;
function setWidth(w, { now = true } = {}) {
  w = Math.round(Math.min(WIDTHS[1], Math.max(WIDTHS[0], +w || 1366))); const was = scr();
  S.width = w; fit();
  clearTimeout(widthTimer);
  if (now || scr() !== was) draw(); else { screenBar(); widthTimer = setTimeout(draw, 250); }   // the numbers in the panel follow once the slider rests
}
/** The range offered around a width: between common borders, and never over another range. */
function suggestRange(w) {
  const edges = [1, 361, 431, 701, 821, 1025, 1281, 1601, 2201, Infinity];
  const i = edges.findIndex((e, j) => w >= e && w < edges[j + 1]);
  let from = edges[i]; let to = edges[i + 1] === Infinity ? Infinity : edges[i + 1] - 1;
  for (const x of myScreens()) { if (x.range[1] < w) from = Math.max(from, x.range[1] + 1); if (x.range[0] > w) to = Math.min(to, x.range[0] - 1); }
  return [from, to];
}
async function screenDialog(x = null) {
  const [from, to] = x ? x.range : suggestRange(S.width);
  const read = (d) => ({ name: $('[data-sn]', d).value.trim().slice(0, 40), from: Math.round(+$('[data-sf]', d).value) || 1, to: $('[data-st]', d).value.trim() === '' ? Infinity : Math.round(+$('[data-st]', d).value) });
  const wrong = (v) => {
    if (!(v.from >= 1) || !(v.to >= v.from)) return 'The first width has to be smaller than the second one.';
    if (v.to > BANDS[bandOf(v.from)][1]) return `One range stays within phones (up to 700 px), tablets (701 to 1024 px) or computers (from 1025 px). This one starts among ${BAND_NAME[bandOf(v.from)]}, so it can go up to ${BANDS[bandOf(v.from)][1]} px. For the rest, add a second range.`;
    const o = myScreens().find((y) => y.id !== x?.id && v.from <= y.range[1] && v.to >= y.range[0]);
    return o ? `This overlaps “${o.name}” (${span(o.range)}).` : '';
  };
  return dialog({ title: x ? 'Change this screen size' : 'Own settings for a screen size',
    body: `<p class="small">On screens in this range the page can have its own sizes, places, spacing, colours and visibility. Everything you do not change follows ${esc(BAND_NAME[bandOf(from)])}.</p>
      <div class="field"><label for="sn">Name</label><input id="sn" data-sn maxlength="40" value="${esc(x?.name || COMMON.filter(([w]) => w >= from && w <= to).at(-1)?.[1] || `Screen ${S.width} px`)}"></div>
      <div class="ds-sides"><div class="field"><label for="sf">From (px)</label><input id="sf" type="number" inputmode="numeric" min="1" max="6000" data-sf value="${from}"></div>
      <div class="field"><label for="st">Up to (px)</label><input id="st" type="number" inputmode="numeric" min="1" max="6000" data-st value="${to === Infinity ? '' : to}" placeholder="no limit"></div></div><p class="notice warn small" data-serr role="alert" hidden></p>`,
    actions: [{ label: 'Cancel', value: null, ghost: true }, { label: x ? 'Change' : 'Add it', validate: (d) => { const m = wrong(read(d)); const p = $('[data-serr]', d); p.textContent = m; p.hidden = !m; return !m; }, collect: read }] });
}
/** Everything that has settings per screen on this page: [the element's change or the section's style as { s, t, m, x }]. */
function forgetScreen(id) {
  S.work.screens = (S.work.screens || []).filter((x) => x.id !== id); if (!S.work.screens.length) delete S.work.screens;
  for (const o of [...S.work.edits, ...S.work.sections.map((s) => s.style)]) if (o?.x) { delete o.x[id]; if (!Object.keys(o.x).length) delete o.x; }
}
async function onScreenClick(t) {
  const ev = t.closest('[data-every]'); if (ev) { S.every = ev.dataset.every === '1'; draw(); return true; }
  const go = t.closest('[data-go-screen]'); if (go) { const id = go.dataset.goScreen; S.every = false; setWidth(myScreens().find((x) => x.id === id)?.ref || { d: 1366, t: 834, m: 390 }[id]); return true; }
  if (t.closest('[data-screen-new]')) {
    if (!canEdit()) return true;
    const v = await screenDialog(); if (!v) return true;
    const id = `x${Math.random().toString(36).slice(2, 8)}`;
    S.work.screens = [...(S.work.screens || []), { id, name: v.name || 'Screen', from: v.from, ...(v.to === Infinity ? {} : { to: v.to }) }].sort((a, b) => a.from - b.from);
    S.every = false; if (scr() !== id) S.width = Math.max(WIDTHS[0], myScreens().find((x) => x.id === id).ref);
    fit(); changed({ redraw: true }); toast(`“${v.name || 'Screen'}” added. What you change now is only for this screen size.`); return true;
  }
  const cur = () => myScreens().find((x) => x.id === scr());
  if (t.closest('[data-screen-edit]')) {
    const x = cur(); const v = x && await screenDialog(x); if (!v) return true;
    const o = S.work.screens.find((y) => y.id === x.id); o.name = v.name || o.name; o.from = v.from; if (v.to === Infinity) delete o.to; else o.to = v.to;
    S.work.screens.sort((a, b) => a.from - b.from); if (scr() !== x.id) S.width = Math.max(WIDTHS[0], cur()?.ref || myScreens().find((y) => y.id === x.id).ref);
    fit(); changed({ redraw: true }); return true;
  }
  if (t.closest('[data-screen-del]')) {
    const x = cur(); if (!x || !(await confirmDialog(`Remove “${x.name}”?`, `Its own settings on this page are cleared; it follows ${BAND_NAME[x.band]} again. You can undo this.`, 'Remove'))) return true;
    forgetScreen(x.id); changed({ redraw: true }); return true;
  }
  const f = t.closest('[data-follow]'); if (f) { if (blockEditable()) { clearOwn(f.dataset.follow); changed({ redraw: true }); } return true; }
  const c = t.closest('[data-copy-own]'); if (c) { if (blockEditable()) { copyOwn(c.dataset.copyOwn, c.dataset.to); changed({ redraw: true }); toast('Copied.'); } return true; }
  return false;
}

/** What the chosen item or section has of its own on one screen, as a list of path + value. */
const SEC_OWN = ['pad_top', 'pad_bottom', 'min_height', 'align', 'box'];
function ownKeys(id) {
  if (S.tab === 'item') return Object.keys(ownPart(curEdit(), id));
  const st = { style: sec()?.style || {} }; const out = [];
  for (const n of SEC_OWN) { const v = get(st, secKey(n, id)); if (v === undefined) continue; if (n === 'box') out.push(...Object.keys(v)); else out.push(n); }
  if (id === 't' ? st.style.hide_tablet || st.style.hide_desktop : id === 'm' ? st.style.hide_mobile : st.style.x?.[id]?.hide !== undefined) out.push('hide');
  return out;
}
function clearOwn(id) {
  const e = S.tab === 'item' ? curEdit() : sec().style; if (!e) return;
  if (S.tab === 'item') { if (id === 'm') e.m = {}; else set(e, keyPath(id), undefined); return; }
  if (id === 't' || id === 'm') { for (const n of SEC_OWN) delete e[`${n}_${id}`]; const v = shown(); v[id] = v.d; putShown(v); } else if (e.x) delete e.x[id];
}
function copyOwn(from, to) {
  if (S.tab === 'item') { const e = curEdit(true); set(e, keyPath(to), { ...ownPart(e, to), ...clone(ownPart(e, from)) }); return; }
  const o = { style: sec().style }; for (const n of SEC_OWN) { const v = get(o, secKey(n, from)); if (v !== undefined) set(o, secKey(n, to), clone(v)); }
}
/** On which screens the chosen item or section is shown: { d, t, m, x… }. */
function shown() {
  const v = {}; const st = sec()?.style || {};
  const f = S.tab === 'item' ? curEdit() || {} : { s: { hide: st.hide_computer || st.hide_desktop }, t: { hide: !!(st.hide_tablet || st.hide_desktop) }, m: { hide: !!st.hide_mobile }, x: st.x };
  v.d = !f.s?.hide; v.t = !(f.t?.hide ?? !v.d); v.m = !(f.m?.hide ?? !v.d);
  for (const x of myScreens()) v[x.id] = !(f.x?.[x.id]?.hide ?? !v[x.band]);
  return v;
}
function putShown(v) {
  const item = S.tab === 'item'; const e = item ? curEdit(true) : (sec().style ||= {});
  const flag = (o, k, on) => { if (on) o[k] = true; else delete o[k]; };
  if (item) { flag(e.s, 'hide', !v.d); for (const k of ['t', 'm']) set(e, `${k}.hide`, v[k] === v.d ? undefined : !v[k]); } else { delete e.hide_desktop; flag(e, 'hide_computer', !v.d); flag(e, 'hide_tablet', !v.t); flag(e, 'hide_mobile', !v.m); }
  for (const x of myScreens()) set(e, `x.${x.id}.hide`, v[x.id] === v[x.band] ? undefined : !v[x.id]);
}
/** The group "Responsive settings" of an item or a section. */
function responsiveFields(can = true) {
  const list = [['d', 'Computers', BANDS.d], ['t', 'Tablets', BANDS.t], ['m', 'Phones', BANDS.m], ...myScreens().map((x) => [x.id, x.name, x.range])];
  const v = shown(); const e = S.tab === 'item' ? curEdit() : null; const fluid = S.tab === 'item' ? (e ? !!e.s.fluid : true) : (sec().style?.box ? !!sec().style.box.fluid : true);
  const rows = list.map(([id, n, r]) => {
    const c = id === 'd' ? 0 : ownKeys(id).length;
    return `<li class="ds-scr ${id === scr() ? 'is-on' : ''}"><button type="button" class="ds-name" data-go-screen="${id}"><strong>${esc(n)}</strong><span class="small muted">${span(r)} · ${id === 'd' ? 'followed by the others' : c ? `${c} own setting${c > 1 ? 's' : ''}` : `follows ${BAND_NAME[BANDS[id] ? 'd' : bandOf(r[0])]}`}</span></button>
      ${can ? `<label class="check small"><input type="checkbox" data-vis="${id}" ${v[id] ? 'checked' : ''}> Show</label>` : ''}
      ${c ? `<button type="button" class="link small" data-follow="${id}" title="Clear this screen's own settings">Clear own</button>` : ''}</li>`;
  }).join('');
  return `<label class="check small"><input type="checkbox" data-k="${S.tab === 'item' ? 'edit.s' : 'style.box'}.fluid" data-bool="on" ${fluid ? 'checked' : ''}> Sizes adjust smoothly to every screen</label>
    <p class="small muted mb-0">${fluid ? 'Text, spaces, positions and sizes grow and shrink with the width of the screen, between the screens too. Small text stays readable.' : 'Sizes in pixels stay the same on every screen.'}</p>
    ${box('Screens', `<ol class="ds-layers">${rows}</ol><p class="small muted mb-0">Choose a screen to change its own settings. What is set on phones, tablets or your own sizes never changes the computer’s layout.</p>`)}
    <div class="flex wrap-gap">${ownKeys('t').length ? '<button type="button" class="btn small ghost" data-copy-own="t" data-to="m">Copy tablet settings to phones</button>' : ''}${ownKeys('m').length ? '<button type="button" class="btn small ghost" data-copy-own="m" data-to="t">Copy phone settings to tablets</button>' : ''}</div>`;
}
/** The groups of the panel in which the chosen screen has something of its own. */
const GROUP_KEYS = { layout: 'dx dy w h wp self pad pt pr pb pl mt mr mb ml minw maxw minh maxh lay dir nowrap jc ai gap cols rows span pad_top pad_bottom min_height', type: 'color font size weight italic upper underline align ls lh', border: 'border bw bs radius shadow', opacity: 'opacity', background: 'bg', responsive: 'hide' };
function ownGroups() {
  const k = devKey(); if (k === 's') return new Set();
  const mine = ownKeys(k); return new Set(Object.keys(GROUP_KEYS).filter((g) => GROUP_KEYS[g].split(' ').some((x) => mine.includes(x) && !(S.tab === 'edit' && x === 'align' && g === 'layout'))));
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
const PAGE_TABS = () => [['pages', 'Pages'], ['library', 'Saved designs'], ['sections', 'Sections'], ['templates', 'Blocks'], ['theme', 'Colours & fonts'], ...(HOME ? [['ai', 'AI assistant']] : [])];
const levelOf = (tab) => (tab === 'edit' ? 'section' : tab === 'item' ? 'element' : 'page');
let lastPageTab = 'sections';
function levels() {
  const lv = levelOf(S.tab);
  if (lv === 'page') lastPageTab = S.tab;
  $$('[data-level]').forEach((b) => b.setAttribute('aria-selected', String(b.dataset.level === lv)));
  const pt = $('[data-pagetabs]'); if (pt) pt.hidden = lv !== 'page';
  const s = sec();
  const note = { page: S.saved ? S.saved.name : P.name, section: s ? sectionLabel(s) : 'none chosen', element: S.item ? S.item.kind : 'none chosen' };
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
/*
 * Where work is kept: at once in this browser, and a moment later as the person's draft on the website. Every saved
 * draft has a number. A save names the number it started from, so a draft changed on another device is never overwritten
 * without asking (S.conflict).
 */
const studio = (action, body = {}) => invoke('studio', { action, ...body });
const SV = { ver: null, base: null, at: null, timer: null, busy: null, state: '', stale: false };
const savesDrafts = () => canEdit() && !S.reviewing && S.saved?.mode !== 'ask' && !(usesDrafts() && S.rev?.status === 'pending');
const clock = (d) => { const t = new Date(d); return t.toDateString() === new Date().toDateString() ? t.toLocaleTimeString([], { hour: 'numeric', minute: '2-digit' }) : fmtDateTime(d); };
function keepLocal(synced = false) { try { localStorage.setItem(LOCAL, JSON.stringify({ user: ctx.profile?.id, work: S.work, at: Date.now(), ver: SV.ver, base: SV.base, synced })); } catch { /* full */ } }
function forgetLocal() { try { localStorage.removeItem(LOCAL); sessionStorage.removeItem(`${LOCAL}:undo`); } catch { /* private mode */ } S.restored = null; S.other = null; }
/** Which work to go on with: the draft on the website, or what this browser has and could not save yet. */
function loadWork(mine) {
  const d = mine?.draft || null; let keep = null;
  try { keep = JSON.parse(localStorage.getItem(LOCAL) || 'null'); } catch { /* nothing kept */ }
  if (keep && (!keep.work || keep.user !== ctx.profile?.id)) keep = null;
  SV.base = mine?.live_hash || null; SV.ver = d?.version ?? null; SV.at = d?.saved_at || null; SV.stale = !!d?.stale; if (d) SV.state = 'saved';
  if (new URLSearchParams(location.search).get('revision')) return;
  const unsaved = keep && !keep.synced;
  if (d && !(keep && keep.ver === d.version)) {
    const start = clone(S.work); S.work = normal(d.data);
    if (unsaved && !same(normal(keep.work), S.work)) S.other = { work: keep.work, at: keep.at };
    if (!same(start, S.work)) S.restored = d.saved_at;
  } else if (keep && (d || unsaved || !mine)) {   // this browser has the newest work
    const w = normal(keep.work); if (!d && keep.base) SV.base = keep.base;
    if (!same(w, S.work)) { S.work = w; S.restored = unsaved ? keep.at : d?.saved_at || keep.at; if (unsaved || !d) queueSave(1500); }
  }
  else if (keep) forgetLocal();   // published or thrown away on another device
  try {
    const u = JSON.parse(sessionStorage.getItem(`${LOCAL}:undo`) || 'null');
    if (u?.undo?.length && same(normal(JSON.parse(u.undo.at(-1))), S.work)) { S.undo = u.undo; S.redo = u.redo || []; }
  } catch { /* no history kept */ }
}
function keepUndo() { for (const n of [30, 8]) try { sessionStorage.setItem(`${LOCAL}:undo`, JSON.stringify({ undo: S.undo.slice(-n), redo: S.redo.slice(-n) })); return; } catch { /* full: fewer steps */ } }
function queueSave(ms = 2500) { if (!savesDrafts() || S.conflict) return; if (SV.state !== 'saving') SV.state = 'waiting'; clearTimeout(SV.timer); SV.timer = setTimeout(() => saveDraft(), ms); }
/** Save the draft on the website now. Returns true when it is there (or there is nothing to save). */
async function saveDraft({ force = false } = {}) {
  if (S.saved) return S.saved.mode === 'ask' && !force ? true : saveSaved({ force });
  clearTimeout(SV.timer); if (!savesDrafts()) return true;
  if (SV.busy) await SV.busy;
  if (S.conflict && !force) return false;
  if (!dirty() && SV.ver === null) { SV.state = ''; forgetLocal(); state(); return true; }
  const work = clone(S.work); const nothing = !dirty();
  SV.state = 'saving'; state();
  SV.busy = (async () => {
    try {
      const r = nothing ? await studio('draft_drop', { page: PAGE }) : await studio('draft_save', { page: PAGE, data: work, version: SV.ver, base_hash: SV.base, force });
      if (r.conflict) { S.conflict = { draft: r.draft }; SV.state = 'conflict'; banner(); return false; }
      if (nothing) { SV.ver = null; SV.at = null; SV.state = ''; SV.base = r.live_hash; S.drafts?.delete(PAGE); if (same(work, S.work)) forgetLocal(); return true; }
      const was = SV.stale; SV.ver = r.version; SV.at = r.saved_at; SV.stale = r.stale; S.drafts?.add(PAGE); S.conflict = null;
      if (same(work, S.work)) { SV.state = 'saved'; keepLocal(true); } else { SV.state = 'waiting'; keepLocal(); queueSave(); }
      if (was !== r.stale || force) banner();
      return true;
    } catch (err) {
      SV.state = 'error'; SV.error = err.message; clearTimeout(SV.timer); SV.timer = setTimeout(() => saveDraft(), 15000); return false;   // tried again by itself
    } finally { state(); }
  })();
  const ok = await SV.busy; SV.busy = null; return ok;
}
/** After publishing, submitting or throwing it away: the draft is gone. */
async function dropDraft() {
  clearTimeout(SV.timer); if (SV.busy) await SV.busy; clearTimeout(SV.timer);
  try { SV.base = (await studio('draft_drop', { page: PAGE })).live_hash; } catch { /* it stays until the next visit */ }
  SV.ver = null; SV.at = null; SV.state = ''; SV.stale = false; S.conflict = null; S.drafts?.delete(PAGE); forgetLocal();
}
/** Save first, then leave for another page of the studio. */
async function leave(href) { if (dirty() && savesDrafts()) await saveDraft(); else if (dirty() && S.saved) keepLocal(); SV.leaving = SV.state !== 'error' && SV.state !== 'conflict'; location.href = href; }
/** Where the person was (section, item, width, place on the page), for after a reload. */
let placeTimer = null;
function keepPlace() {
  clearTimeout(placeTimer);
  placeTimer = setTimeout(() => { try { localStorage.setItem(`${LOCAL}:place`, JSON.stringify({ user: ctx.profile?.id, sec: S.selected, tab: S.tab, width: S.width, item: S.item ? { sec: S.item.sec, sel: S.item.one } : null, top: SC.top, at: Date.now() })); } catch { /* full */ } }, 400);
}
function restorePlace() {
  try {
    const p = JSON.parse(localStorage.getItem(`${LOCAL}:place`) || 'null'); if (!p || p.user !== ctx.profile?.id || Date.now() - p.at > 864e5) return null;
    if (S.work.sections.some((x) => x.id === p.sec)) S.selected = p.sec;
    if (['pages', 'library', 'sections', 'theme', 'templates', 'edit', 'item'].includes(p.tab)) S.tab = p.tab; if (p.width >= WIDTHS[0] && p.width <= WIDTHS[1]) S.width = p.width;
    return { item: p.item, top: p.top };
  } catch { return null; }
}
/** The whole website with the drafts of this person (js/draftpreview.js), in its own tab. */
async function previewSite() {
  if (S.saved && !(await flush(S.saved.ref))) return;
  const w = window.open('', 'crdc-preview');   // opened at once: a browser refuses windows that open later
  if (!w) { toast('The browser blocked the preview tab. Allow pop-ups for this website, then try again.'); return; }
  if (!S.reviewing && dirty() && savesDrafts() && !(await saveDraft())) { w.close(); toast(S.conflict ? 'First choose which draft to keep.' : `The draft could not be saved, so there is nothing new to preview: ${SV.error}`); return; }
  const f = url(P.file); w.location.href = `${f}${f.includes('?') ? '&' : '?'}draft-preview=${S.saved ? encodeURIComponent(`${S.saved.ref}@${PAGE}`) : S.reviewing ? S.reviewing.id : 1}`;
}
/** Record a change: preview at once, undo step after a pause, kept in this browser. */
function changed({ redraw = false, scroll = false, choose = null } = {}) {
  prune();
  clearTimeout(timer);
  timer = setTimeout(() => {
    const snap = JSON.stringify(S.work);
    if (S.undo.at(-1) !== snap) { S.undo.push(snap); if (S.undo.length > 60) S.undo.shift(); S.redo = []; }
    keepLocal(); keepUndo(); queueSave();
    state();
  }, 350);
  if (redraw) draw(); else state();
  push(scroll, choose);
}
function undo(dir) {
  const from = dir === 'undo' ? S.undo : S.redo; const to = dir === 'undo' ? S.redo : S.undo;
  if (dir === 'undo' && from.length < 2) return;
  if (dir === 'redo' && !from.length) return;
  if (dir === 'undo') { to.push(from.pop()); S.work = JSON.parse(from.at(-1)); } else { const x = from.pop(); to.push(x); S.work = JSON.parse(x); }
  if (!S.work.sections.some((s) => s.id === S.selected)) S.selected = S.work.sections[0]?.id;
  keepLocal(); keepUndo(); queueSave(); draw(); fit(); push();
}
const dirty = () => !same(S.work, S.rev?.data ? normal(S.rev.data) : S.live);

function savedState(changedNow) {
  const of = matchMedia('(max-width: 700px)').matches ? KIND[S.saved.type] : P.name;   // on a phone the kind stands here, the name needs the row above
  if (!canEdit()) return `${of} · only to look at`;
  if (!changedNow) return S.saved.mode === 'copy' ? `${of} · a change makes a new draft` : `${of} · saved ${clock(SV.at)}`;
  return S.saved.mode === 'ask' ? matchMedia('(max-width: 700px)').matches ? 'Template · not saved yet' : 'Changes not saved in the template yet (kept in this browser)' : SV.state === 'waiting' ? 'Saving soon…' : 'Not saved yet';
}
function state() {
  const el = $('[data-state]'); if (!el) return;
  const changedNow = dirty();
  const sv = S.saved;
  el.textContent = S.reviewing ? 'Reviewing a submitted design'
    : SV.state === 'conflict' ? `Not saved: this ${sv ? 'design' : 'draft'} was changed on another device`
      : SV.state === 'error' ? 'Not saved on the website yet (kept in this browser). Trying again…'
        : SV.state === 'saving' ? `Saving the ${sv?.type === 'template' ? 'template' : 'draft'}…` : sv ? savedState(changedNow) : SV.state === 'waiting' && changedNow ? 'Saving soon…'
          : changedNow ? (SV.at ? `Draft saved ${clock(SV.at)} · not published` : 'Not published') : S.rev && !ctx.isAdmin() ? 'Same as your saved draft' : `Same as the live ${pageName}`;
  if (sv?.mode === 'ask' && canEdit() && changedNow !== !!$('[data-main-actions] [data-save-now]')) actions();   // "Save template" while there is something to save
  el.classList.toggle('is-bad', SV.state === 'conflict' || SV.state === 'error');
  $('[data-undo]').disabled = S.undo.length < 2; $('[data-redo]').disabled = !S.redo.length;
}

// ================================================================== draw --
function draw() {
  setPicked(adjusting()?.k);
  $$('[data-tab]').forEach((b) => b.setAttribute('aria-selected', String(b.dataset.tab === S.tab)));
  levels();
  $$('[data-device]').forEach((b) => b.setAttribute('aria-pressed', String(b.dataset.device === device())));
  screenBar(); setFollow({ value: followed, from: followName() });
  const pane = $('[data-pane]'); drawWhere();
  if (S.tab === 'library') { if (LIB.mounted()) LIB.get().redraw(); else LIB.get().mount(pane); } else pane.innerHTML = S.tab === 'pages' ? pagesPane() : S.tab === 'sections' ? sectionsPane() : S.tab === 'item' ? itemPane() : S.tab === 'edit' ? editPane() : S.tab === 'theme' ? themePane() : S.tab === 'templates' ? templatesPane() : aiPane();
  banner(); actions(); state(); keepPlace();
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
      <a href="${studioUrl(id)}" class="ds-page-link" data-open-page="${esc(id)}"><span>${esc(name)}</span><small class="muted">${esc(file)}</small>${extra}${S.drafts?.has(id) ? ' <span class="badge info">Your draft</span>' : ''}</a>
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
  if (t.closest('[data-show-pages]')) { S.tab = S.saved ? 'library' : 'pages'; if ($('.studio').dataset.sheet === 'small') sheet('half'); draw(); return true; }
  if (t.closest('[data-page-new]')) {
    const v = await pageForm('New page'); if (!v) return true;
    const r = await invoke('pages', { action: 'create', ...v });
    toast(`“${r.page.title}” was created as a draft. Add sections to it, then publish it.`, 'success');
    await leave(studioUrl(r.page.design)); return true;
  }
  const copy = t.closest('[data-page-copy]');
  if (copy) {
    const v = await pageForm(`Duplicate “${copy.dataset.name}”`, { title: `${copy.dataset.name} (copy)` }); if (!v) return true;
    const r = await invoke('pages', { action: 'duplicate', from: copy.dataset.pageCopy, title: v.title });
    if (v.description) await invoke('pages', { action: 'update', id: r.page.id, description: v.description });
    toast(`“${r.page.title}” was created as a draft with a copy of the published design. What a built-in page shows from its records is not copied.`, 'success');
    await leave(studioUrl(r.page.design)); return true;
  }
  const ren = t.closest('[data-page-rename]');
  if (ren) {
    const page = S.pages.pages.find((x) => x.id === ren.dataset.pageRename);
    const v = await pageForm(`Rename “${page.title}”`, page); if (!v) return true;
    await invoke('pages', { action: 'update', id: page.id, ...v });
    if (`page:${page.slug}` === PAGE) { await leave(location.href); return true; }
    await reloadPages(); toast('Saved.', 'success'); return true;
  }
  const st = t.closest('[data-page-status]');
  if (st) {
    const r = await invoke('pages', { action: 'update', id: st.dataset.pageStatus, status: st.dataset.to });
    toast(r.page.status === 'published' ? `“${r.page.title}” is published at ${r.page.href}. Its design is published with the Publish button. To show it in the menu, add it in Site structure.` : `“${r.page.title}” is a draft again: visitors no longer see it.`, 'success');
    if (`page:${r.page.slug}` === PAGE) { await leave(location.href); return true; }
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

/** The menu of an open saved design. */
async function onSavedClick(a) {
  const l = LIB.get(); const d = { ref: S.saved.ref, name: S.saved.name, page: PAGE, type: S.saved.type, status: 'saved', updated_at: SV.at || '', version: SV.ver };
  if (a === 'use') return l.use(d);
  if (a === 'rename') return l.act('rename', d);
  if (a.startsWith('keep-')) return l.keep(a.slice(5));
  if (a === 'close') return leave(studioUrl(PAGE));
  if (a === 'back') { if (same(S.work, S.saved.opened)) return toast('It is as it was when you opened it.'); if (!(await confirmDialog('Go back to how it was when you opened it?', 'Your changes since then are taken back. Undo brings them back while this page stays open.', 'Go back'))) return; S.work = clone(S.saved.opened); S.item = null; return changed({ redraw: true }); }
}

function banner() {
  const b = $('[data-banner]');
  const parts = [];
  if (S.reviewing) {
    parts.push(`<div class="draft-bar is-${esc(S.reviewing.status)}">${statusPill(S.reviewing.status)} <span class="small">Submitted by ${esc(S.reviewing.author_name || 'a staff member')}. You are looking at their design; correct it here if needed, then approve and publish, or <button type="button" class="link" data-rv-changes>ask for corrections</button>.</span>
      ${S.reviewing.author_comment ? `<p class="draft-feedback"><strong>Note:</strong> ${esc(S.reviewing.author_comment)}</p>` : ''}</div>`);
  } else if (usesDrafts() && !S.saved) parts.push(draftBar(S.rev));
  if (S.conflict) parts.push(`<div class="notice warn small" role="alert"><p>${S.conflict.draft ? `This ${S.saved?.type === 'template' ? 'template' : 'draft'} was also changed somewhere else, ${esc(clock(S.conflict.draft.saved_at))} (another device or tab). Nothing has been overwritten.` : 'This draft was published or thrown away somewhere else (another device or tab), while changes were made here.'} Which one do you want to keep?</p>
    <div class="flex wrap-gap"><button type="button" class="btn small" data-keep-mine>Keep what I see here</button><button type="button" class="btn small ghost" data-take-other>${S.conflict.draft ? 'Use the other one' : 'Use the published page'}</button></div></div>`);
  if (S.other) parts.push(`<p class="notice warn small">This browser also has changes from ${esc(clock(S.other.at))} that were never saved to your draft. <button type="button" class="link" data-use-local>Use those instead</button> <button type="button" class="link" data-forget-local>Throw them away</button></p>`);
  if (SV.stale && !S.reviewing) parts.push('<p class="notice warn small">This page was published again after you started this draft; publishing replaces that version (it stays in the version history).</p>');
  if (!canEdit()) parts.push(`<p class="notice info small">You can look at the ${esc(pageName)} design. Changing it needs “Design Studio: edit” from the administrator.</p>`);
  b.innerHTML = parts.join('');
}

const PREVIEW_BTN = '<button type="button" class="btn small ghost" data-preview-site title="See the whole website with your changes, before anyone else does">Preview website ↗</button>';
function actions() {
  const box = $('[data-main-actions]'); const more = $('[data-more-actions]');   // the main button stays in the top row, the others are in its menu
  if (S.reviewing) {
    box.innerHTML = '<button type="button" class="btn small gold" data-rv-approve>Approve<span class="st-wide"> & publish</span></button>'; more.innerHTML = PREVIEW_BTN;
  } else if (S.saved) {
    const ask = S.saved.mode === 'ask'; const b = (k, l, t = '') => `<button type="button" class="btn small ghost" data-sv="${k}" title="${t}">${l}</button>`;
    box.innerHTML = !canEdit() ? '' : ask && dirty() ? '<button type="button" class="btn small gold" data-save-now><span class="st-wide">Save template</span><span class="st-narrow">Save</span></button>' : `<button type="button" class="btn small gold" data-sv="use" title="Put this design on a page: as a draft, on the website, or as a new page"><span class="st-wide">Use on a page…</span><span class="st-narrow">Use…</span></button>`;
    more.innerHTML = `<button type="button" class="btn small ghost" data-preview-site>Preview this design ↗</button>${canEdit() ? `${ask && dirty() ? b('use', 'Use on a page…') : ''}${b('keep-draft', 'Save as a new draft')}${b('keep-template', 'Save as a template')}${S.saved.mode === 'copy' ? '' : b('rename', 'Rename')}${b('back', 'Back to how it was when opened')}` : ''}${b('close', `Close it and open the ${esc(P.name)} page`)}`;
  } else if (!canEdit()) box.innerHTML = more.innerHTML = '';
  else if (ctx.isAdmin()) {
    box.innerHTML = '<button type="button" class="btn small gold" data-publish>Publish</button>';
    more.innerHTML = `${PREVIEW_BTN}<button type="button" class="btn small ghost" data-save-now title="Save the draft now (Ctrl+S). It is also saved by itself while you work.">Save draft</button><button type="button" class="btn small ghost" data-reset title="Throw the draft away and go back to the published page">Back to live</button>`;
  } else {
    box.innerHTML = `<button type="button" class="btn small gold" data-more-open>${S.rev?.status === 'pending' ? 'Submitted' : '<span class="st-wide">Save &amp; submit for review…</span><span class="st-narrow">Submit…</span>'}</button>`;
    more.innerHTML = `<div class="draft-actions" data-draftbox>${PREVIEW_BTN}${S.rev?.status === 'pending' ? '' : '<button type="button" class="btn small ghost" data-save-draft>Save draft</button>'}${draftButtons(S.rev, { preview: false })}${S.restored && !S.conflict ? '<button type="button" class="btn small ghost" data-drop-local>Throw my changes away</button>' : ''}</div>`;
  }
  if (usesDrafts() && !S.reviewing && canEdit() && !S.saved) {
    const save = wireDraft($('[data-draftbox]'), {
      getRev: () => S.rev, setRev: (r) => { S.rev = r; },
      collect: async () => S.work, base: { kind: 'site_settings', op: 'update', target_id: KEY },
      done: async () => { S.rev = await openDraft('site_settings', KEY).catch(() => null); await dropDraft(); draw(); },
    });
    $('[data-save-draft]')?.addEventListener('click', async () => {
      try { await save(); await dropDraft(); toast('Draft saved. The website does not change until the administrator approves it.', 'success'); draw(); } catch (err) { showError(err); }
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
function editPane() {
  const s = sec();
  if (!s) return '<p class="muted">Choose a section in the list or the preview.</p>';
  const ro = !editable(s);
  const st = s.style || {}; const b = st.box || {}; const colors = st.colors || {};
  const B = secKey('box'); const o = get(s, B) || {}; const other = devKey() !== 's';
  const added = S.work.items.filter((x) => x.sec === s.id);
  const canvas = s.type === 'canvas';
  const parts = {
    layout: layoutFields(s) + (canvas ? '' : arrangeFields(B, o, other ? followedBox() : {})) + limits(B, o, true),
    background: backgroundFields('style.bg', s.key === 'hero' && ownPicture() ? ownBg(st.bg) : st.bg || {}, surfaceFields(st, SURFACES), { opening: HOME && s.key === 'opening', own: s.key === 'hero' ? ownPicture() : null }),
    content: contentFields(s) + (canvas || ro ? '' : addContent('Goes into this section.') + templateAdd()) + (ro ? '' : itemList(added)),
    type: `<div class="cp-fields">${SECTION_COLORS.filter(([k]) => k !== 'bg').map(([k, l]) => colourBtn(`style.colors.${k}`, colors[k], l)).join('')}</div>${contrastNotes(colors)}
      ${field('Headings', select('style.heading_font', st.heading_font || '', FONTS()))}${field('Text', select('style.body_font', st.body_font || '', FONTS()))}
      ${field('Alignment', select(secKey('align'), get(s, secKey('align')) || '', [['', 'As designed'], ['left', 'Left'], ['center', 'Centre'], ['right', 'Right']]))}
      <small class="muted">Empty colours and fonts keep the page’s own design. Upload fonts and set the whole website's type in <a href="${url('admin/fonts.html')}">Fonts &amp; typography</a>.</small>`,
    media: sectionPictures(s),
    border: borderFields(B, o, other && !!followed(`${B}.shadow`)),
    opacity: range(`${B}.opacity`, o.opacity, 0, 100, 1, '%', 'Whole section', 100) + '<p class="small muted mb-0">The background picture and each layer have their own opacity in Background.</p>',
    layers: sectionLayers(b, B, o),
    responsive: responsiveFields(!neverHidden(s)),
    advanced: field('Name in the section list', input('label', s.label, 'placeholder="Optional" maxlength="80"'))
      + (ctx.isAdmin() && !S.reviewing ? `<label class="check small"><input type="checkbox" data-sec-lock ${s.locked ? 'checked' : ''}> Lock this section (staff cannot change it)</label>` : '')
      + `<div class="flex wrap-gap">${s.type === 'builtin' ? '' : '<button type="button" class="btn small ghost" data-sec-dup>Duplicate section</button>'}<button type="button" class="btn small ghost" data-sec-reset>Back to its original look</button></div>
        <p class="small muted mb-0">“Original look” clears this section’s layout, background, colours, borders and spacing. What you changed on single items, and what you added, stays.</p>`,
  };
  return `<div class="ds-edit ${ro ? 'is-readonly' : ''}"><h2 class="h5 mb-0">${esc(sectionLabel(s))}</h2>
    <p class="small muted">${s.type === 'builtin' ? esc(OWN) : esc(TYPES[s.type])}${s.locked ? ' · locked by the administrator' : ''}. Changes here apply only to this section.</p>
    ${kitRow()}
    ${screenNote()}
    ${ro && canEdit() && !S.reviewing ? '<p class="notice info small">The administrator locked this section. You can look, but not change it.</p>' : ''}
    <fieldset ${ro ? 'disabled' : ''} class="ds-panel">${panel(parts, ownGroups())}</fieldset></div>`;
}

/** The pictures and videos the section shows now: click one to choose it on the page. */
function sectionPictures(s) {
  let list = []; try { list = pictures(s.id, $('[data-frame]').contentDocument); } catch { /* the page is still loading */ }
  if (!list.length) return '<p class="small muted mb-0">No pictures or videos in this section yet. Add a picture, gallery, slideshow or video in Content, or put one behind everything in Background.</p>';
  return `<p class="small muted mb-0">Choose a picture to replace it, resize it or change how it is cropped.</p><div class="ds-pics">${list.slice(0, 60).map((el, i) => {
    const img = el.matches('img') ? el : el.querySelector('img'); const src = img?.currentSrc || img?.src || '';
    return `<button type="button" data-pic="${i}" title="${esc(img?.alt || `Picture ${i + 1}`)}">${src ? `<img src="${esc(src)}" alt="${esc(img.alt || `Picture ${i + 1}`)}" loading="lazy">` : '<span>Video</span>'}</button>`;
  }).join('')}</div>`;
}
/** A whole section over or under the sections next to it. */
function sectionLayers(b, B, o) {
  const z = b.z ?? 2;
  return `${check('style.box.overlap', b.overlap, 'Enable overlap')}
    ${b.overlap ? `<p class="small mb-0">Layer <strong data-layer-no>${z}</strong> ${z ? '· higher layers are drawn on top.' : '· the back: under the sections around it.'}</p>${layerButtons(z)}
      ${box('Move over its neighbours', `<div class="ds-sides">${numF(`${B}.dx`, o.dx, 'Across', 'px', -3000, 3000)}${numF(`${B}.dy`, o.dy, 'Down', 'px', -3000, 3000)}</div><p class="small muted mb-0">Only this section moves. The others keep their places.</p>`)}`
    : '<p class="small muted mb-0">Turn on to let this section lie over or under the sections next to it. To change the order of sections, drag them in Page → Sections.</p>'}`;
}
const layerButtons = (z) => `<div class="seg" role="group" aria-label="Layer"><button type="button" data-layer="up" title="Bring forward">Overlap up</button><button type="button" data-layer="down" title="Send backward" ${z <= 0 ? 'disabled' : ''}>Overlap down</button></div>
      <div class="seg" role="group" aria-label="Layer order"><button type="button" data-layer="front">Bring to front</button><button type="button" data-layer="back" ${z <= 0 ? 'disabled' : ''}>Send to back</button></div>`;

function buttonsFields(c) {
  const b = c.buttons || [];
  return `<div class="ds-group"><p class="eyebrow mb-0">Buttons</p>${b.map((x, i) => `<div class="ds-btnrow">
      ${input(`content.buttons.${i}.label`, x.label, 'placeholder="Label"')}${input(`content.buttons.${i}.href`, x.href, 'placeholder="Link, e.g. pages/booking/booking.html"')}
      ${select(`content.buttons.${i}.style`, x.style || 'solid', [['solid', 'Solid'], ['ghost', 'Outline'], ['gold', 'Gold']])}<button type="button" class="icon-btn" data-btn-rm="${i}" aria-label="Remove button">×</button></div>`).join('')}
    ${b.length < 4 ? '<button type="button" class="btn small ghost" data-btn-add>+ Button</button>' : ''}</div>`;
}

function contentFields(s) {
  const c = s.content || {};
  const label = '';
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
    case 'spacer': return `${label}<p class="small muted">Empty space. Set its height in Layout.</p>`;
    case 'canvas': {
      const n = (c.elements || []).length;
      return `${label}<p class="small">A free layout: ${n} element${n === 1 ? '' : 's'} placed by hand. Tablets: ${c.tablet === 'free' ? 'their own layout' : 'the computer layout, scaled'}. Phones: ${c.mobile === 'free' ? 'their own layout' : 'one column in reading order'}.</p>
        <button type="button" class="btn small" data-canvas-open>${editable(s) ? 'Open the free-layout editor' : 'Look at the layout'}</button>
        <p class="small muted mt-1">Drag, resize and align text, pictures, videos, slideshows, buttons and shapes, for computers, tablets and phones separately.</p>`;
    }
    default: return label;
  }
}

/** What the chosen screen follows in the section's box, without what a phone arranges by itself. */
const followedBox = () => ({ ...followedBy(boxPerScreen(sec()?.style), scr(), myScreens()), cols: undefined, rows: undefined });
/** Which screens the panel is changing now (nothing to say on a computer). */
function screenNote() {
  const id = scr(); if (id === 'd') return '';
  const n = ownKeys(id).length;
  if (!S.every) return `<p class="notice info small">Only for ${esc(screenName(id))} (${span(rangeOf(id))}). Fields without a value of their own show what they follow. Wording, pictures, background layers, overlap and lock are the same on every screen.</p>`;
  return `<p class="notice info small">For every screen.${n ? ` ${n === 1 ? 'One setting' : `${n} settings`} that ${esc(screenName(id))} already ${n === 1 ? 'has' : 'have'} of their own stay as they are.` : ''}</p>`;
}
function layoutFields(s) {
  const st = s.style || {}; const B = secKey('box'); const b = get(s, B) || {};
  const f = (n, ...a) => range(secKey(n), get(s, secKey(n)), ...a);
  return box('Space inside', `${f('pad_top', 0, 20, 0.5, 'rem', 'Above', 6)}${f('pad_bottom', 0, 20, 0.5, 'rem', 'Below', 6)}
      <div class="ds-sides">${numF(`${B}.pl`, b.pl, 'Left', 'px', 0, 500)}${numF(`${B}.pr`, b.pr, 'Right', 'px', 0, 500)}</div>`)
    + sides(B, 'm', b, 'Space outside (px)')
    + f('min_height', 0, 100, 5, 'vh', 'Minimum height (% of the screen)', 0)
    + (s.type === 'canvas' ? '' : field('Width of the content', select('style.width', st.width || '', [['', 'Normal'], ['narrow', 'Narrow'], ['wide', 'Wide'], ['full', 'Full width']])));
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
    <div class="ds-range" data-nb-row><span>Text size</span><input type="range" min="0.8" max="1.3" step="0.05" value="${t.scale ?? 1}" data-tk="scale" aria-label="Text size">${numBox({ v: t.scale ?? 1, unit: '%', label: 'Text size', mul: 100 })}</div>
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
  // The two menus of the top row close when something in them was chosen, or on a tap elsewhere (also on the page itself).
  document.addEventListener('pointerdown', (e) => closePops(e.target.closest?.('.st-pop')));
  window.addEventListener('blur', () => { if (document.activeElement?.matches?.('[data-frame]')) closePops(); });
  root.addEventListener('keydown', (e) => { if (e.key === 'Escape') closePops(); });
  root.addEventListener('click', async (e) => {
    const t = e.target;
    if (t.closest('.st-menu button, .st-menu a')) closePops();
    try {
      const tab = t.closest('[data-tab]'); if (tab) { S.tab = tab.dataset.tab; return draw(); }
      const lv = t.closest('[data-level]'); if (lv) { S.tab = lv.dataset.level === 'section' ? 'edit' : lv.dataset.level === 'element' ? 'item' : lastPageTab; if ($('.studio').dataset.sheet === 'small') sheet('half'); return draw(); }
      if (t.closest("[data-sheet-toggle]")) return sheet();
      if (await onPagesClick(t)) return;
      const sv = t.closest('[data-sv]'); if (sv) return onSavedClick(sv.dataset.sv);
      const dev = t.closest('[data-device]'); if (dev) { closePops(); [S.width] = DEVICES[dev.dataset.device]; draw(); fit(); return; }
      if (await onScreenClick(t)) return;
      if (t.closest('[data-undo]')) return undo('undo');
      if (t.closest('[data-redo]')) return undo('redo');
      if (t.closest('[data-history]')) return historyPanel('site_settings', KEY, { title: `${P.name} design: version history`, onRestored: () => location.reload() });
      if (t.closest('[data-drop-local]')) { if (await confirmDialog('Throw this draft away?', `The ${pageName} goes back to ${S.rev?.data ? 'the draft you saved for approval' : 'the published design'}. This cannot be undone.`, 'Throw away')) { await dropDraft(); SV.leaving = true; location.reload(); } return; }
      if (t.closest('[data-save-now]')) return saveNow();
      if (t.closest('[data-preview-site]')) return previewSite();
      if (t.closest('[data-keep-mine]')) { if (await saveDraft({ force: true })) toast('Kept. The draft on the website is now what you see here.', 'success'); return; }
      if (t.closest('[data-take-other]')) { const d = S.conflict.draft; S.conflict = null; SV.ver = d?.version ?? null; SV.at = d?.saved_at || null; if (!d) { forgetLocal(); SV.leaving = true; location.reload(); return; } S.work = normal(d.data); if (S.saved) S.live = clone(S.work); SV.state = 'saved'; S.undo.push(JSON.stringify(S.work)); keepLocal(true); S.item = null; draw(); return push(); }
      if (t.closest('[data-use-local]')) { S.work = normal(S.other.work); S.other = null; return changed({ redraw: true }); }
      if (t.closest('[data-forget-local]')) { S.other = null; keepLocal(true); return banner(); }
      const go = t.closest('a[data-open-page], a.studio-exit'); if (go && !e.ctrlKey && !e.metaKey && !e.shiftKey) { e.preventDefault(); return leave(go.href); }
      if (await onKitClick(t)) return;
      if (t.closest('[data-more-open]')) { closePops(); $('[data-pop="more"]').open = true; return; }
      const side = t.closest('[data-side]'); if (side) { const off = $('.studio').classList.toggle('no-panel'); side.setAttribute('aria-pressed', String(off)); side.title = off ? 'Show the panel' : 'Hide the panel: the page gets all the room'; side.setAttribute('aria-label', off ? 'Show the panel' : 'Hide the panel'); return fit(); }
      const full = t.closest('[data-full]');
      if (full) { const on = !$('.studio').classList.contains('is-full'); try { localStorage.setItem(FULL_KEY, on ? 'full' : 'admin'); } catch { /* private mode */ } return setFull(on); }
      const scope = t.closest('[data-scope]'); if (scope) { S.allLike = scope.dataset.scope === 'all'; draw(); return push(); }
      const lyr = t.closest('[data-layer]'); if (lyr) { if (S.tab === 'edit' ? editable(sec()) : itemEditable()) layer(lyr.dataset.layer); return; }
      const par = t.closest('[data-parent]'); if (par) { toPage({ sec: S.item.sec, sel: S.item.parents[+par.dataset.parent].sel }); return; }
      const pic = t.closest('[data-pic]'); if (pic) { toPage({ sec: S.selected, img: +pic.dataset.pic }); return; }
      if (t.closest('[data-to-section]')) { S.tab = 'edit'; draw(); return push(); }
      if (t.closest('[data-item-del]')) { if (curItem() && itemEditable()) dropItem(S.item.item); return; }
      if (t.closest('[data-sec-dup]')) return duplicateSection(sec());
      if (t.closest('[data-sec-reset]')) { if (editable(sec()) && await confirmDialog('Go back to this section’s original look?', 'Its layout, background, colours, borders and spacing are cleared. You can undo this.', 'Clear')) { sec().style = {}; changed({ redraw: true }); } return; }
      const ab = t.closest('[data-adjust]'); if (ab) { if (adjusting()?.k === ab.dataset.adjust) return adjustEnd(); return blockEditable() ? adjustStart(ab.dataset.adjust) : toast('This section cannot be changed.'); }
      const pl = t.closest('[data-play]'); if (pl) return playChange(pl.dataset.play);
      const as = t.closest('[data-adj]'); if (as) return adjustBar(as.dataset.adj);
      if (S.adjust && t.closest('[data-lay], [data-lay-add], [data-slide], [data-item-act]')) { S.adjust = null; }   // the list changes: the picture has another place in it
      if (t.closest('[data-lay], [data-lay-add], [data-slide], [data-shadow], [data-gradient], [data-icon], [data-add-item], [data-item-act]')) { if (blockEditable() && await onBlockClick(t, blockApi)) return; }
      if (t.closest('[data-item-hide]')) { if (itemEditable()) { hideItem(); changed({ redraw: true }); } return; }
      if (t.closest('[data-item-home]')) { const e = curEdit(); if (e) { for (const x of ['dx', 'dy']) set(e, `${keyPath(placeKey())}.${x}`, undefined); } return changed({ redraw: true }); }
      if (t.closest('[data-item-reset]')) { const e = curEdit(); if (e) S.work.edits.splice(S.work.edits.indexOf(e), 1); return changed({ redraw: true }); }
      const selb = t.closest('[data-select]'); if (selb) { S.selected = selb.dataset.select; S.item = null; S.tab = 'edit'; draw(); return push(true); }
      const row = t.closest('[data-row]');
      if (row) {
        const i = S.work.sections.findIndex((s) => s.id === row.dataset.row); const s = S.work.sections[i];
        const mv = t.closest('[data-move]');
        if (mv) { const j = i + +mv.dataset.move; if (j < 0 || j >= S.work.sections.length) return; S.work.sections.splice(j, 0, S.work.sections.splice(i, 1)[0]); S.selected = s.id; return changed({ redraw: true, scroll: true }); }
        if (t.closest('[data-hide]')) { if (neverHidden(s)) return; s.hidden = !s.hidden; return changed({ redraw: true }); }
        if (t.closest('[data-lock]')) { s.locked = !s.locked; return changed({ redraw: true }); }
        if (t.closest('[data-dup]')) return duplicateSection(s);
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
        S.selected = s.id; S.item = null; S.tab = 'edit'; setOpen('content', true);
        return changed({ redraw: true, scroll: true });
      }
      const rs = t.closest('[data-restore]'); if (rs) { const s = S.removed.splice(+rs.dataset.restore, 1)[0]; S.work.sections.push(s); S.selected = s.id; return changed({ redraw: true, scroll: true }); }
      // ----- section editor
      const clr = t.closest('[data-clear]'); if (clr) { ownFollows(clr.dataset.clear); set(target(clr.dataset.clear), path(clr.dataset.clear), undefined); if (clr.dataset.clear === 'style.bg.image' && ownPicture()) set(sec(), 'style.bg.own', false); return changed({ redraw: true }); }
      const op = t.closest('[data-own-pic]'); if (op) { ownFollows('style.bg.own'); set(sec(), 'style.bg.image', undefined); set(sec(), 'style.bg.own', op.dataset.ownPic === 'on'); return changed({ redraw: true }); }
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
        if (!(await confirmDialog(`Go back to the live ${pageName} design?`, 'Your draft is thrown away. Undo brings the changes back while this page stays open.', 'Go back'))) return;
        S.work = clone(S.live); await dropDraft(); return changed({ redraw: true });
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
    if (xy) { ownFollows(xy.dataset.xy); set(target(xy.dataset.xy), path(xy.dataset.xy), `${$('[data-x]', xy).value}% ${$('[data-y]', xy).value}%`); return changed(); }
    if (el.dataset.tk) {
      const v = el.dataset.tk === 'scale' ? +el.value : el.value || undefined;
      if (v === undefined) delete S.work.theme[el.dataset.tk]; else S.work.theme[el.dataset.tk] = v;
      return changed();
    }
    if (el.dataset.width !== undefined) return setWidth(el.value, { now: false });
    if (el.dataset.widthNo !== undefined || el.dataset.widthCommon !== undefined) return;   // on change, below
    if (el.dataset.vis) { const v = shown(); const id = el.dataset.vis; const was = { ...v }; v[id] = el.checked; myScreens().forEach((x) => { if (x.band === id && was[x.id] === was[id]) v[x.id] = el.checked; }); putShown(v); return changed({ redraw: true }); }
    if (onBlockSelect(el, blockApi)) return;
    const k = el.dataset.k; if (!k) return;
    ownFollows(k);
    let v;
    if (el.dataset.bool === 'on') v = el.checked;
    else if (el.dataset.bool === 'follow') v = el.checked ? undefined : false;
    else if (el.dataset.bool !== undefined) v = el.checked || undefined;
    else if (el.dataset.num !== undefined) { v = el.value === '' ? undefined : +el.value; }
    else if (el.dataset.url !== undefined) { v = el.value.trim() || undefined; if (v && !safeUrl(v)) { el.setCustomValidity('Use an https:// address or a path inside the website'); el.reportValidity(); return; } el.setCustomValidity(''); v = local(v); }
    else if (el.dataset.embed !== undefined) { const r = readEmbed(el.value); el.setCustomValidity(r.error || ''); if (r.error) { el.reportValidity(); return; } v = r.v; if (v && v !== el.value) el.value = v; }
    else v = el.value === '' ? undefined : el.value;
    if (/^edit\..*\.weight$/.test(k) && v !== undefined) v = +v;
    if (k.endsWith('.pos') || k.endsWith('.pos_mobile')) { if (v === 'custom') v = '50% 50%'; set(target(k), path(k), v); return changed({ redraw: true }); }
    if (/^style\.(box|x\.)/.test(k) && !k.endsWith('.fluid')) newBox();
    set(target(k), path(k), v);
    if (k === 'style.surface') surfaceChosen(sec());
    if (SIZES.test(k)) keepOthers(k.slice(5, k.lastIndexOf('.')));
    else if (/^edit\..*\.m[br]$/.test(k)) set(target(k), path(k).replace(/m([br])$/, 'k$1'), undefined);   // a margin of the person's own
    if (k === 'content.source') { delete sec().content.ref; return changed({ redraw: true }); }
    if (/\.(transition|change)$/.test(k)) playChange(k.replace(/\.\w+$/, ''), 900);   // the page shows at once what was chosen
    if (el.tagName === 'SELECT' || el.type === 'checkbox') return changed({ redraw: el.type !== 'checkbox' || /\.(lock|overlap|fluid|new_tab|through|pic_on|shade)$/.test(k) });
    changed();
  });
  root.addEventListener('change', (e) => {
    if (e.target.matches('[data-adj-size]')) { const n = +e.target.value; e.target.blur(); if (n > 0 && S.adjSize?.size) adjustBar(n); else adjBar(); return; }
    if (e.target.matches('[data-width-no], [data-width-common]')) { if (e.target.value) setWidth(e.target.value); return; }
    if (e.target.matches('[data-width]')) return setWidth(e.target.value);
    if (e.target.matches('[data-sec-lock]')) { sec().locked = e.target.checked; changed({ redraw: true }); return; }
    if (e.target.matches('[data-lock-theme]')) { S.work.lock_theme = e.target.checked; changed(); }
    if (e.target.dataset.num !== undefined || (e.target.dataset.url !== undefined && e.target.checkValidity())) draw();   // show the "default" link and units, or what belongs to a pasted picture
  });
  root.addEventListener('toggle', (e) => { const g = e.target.closest?.('[data-acc]'); if (g && e.target === g) setOpen(g.dataset.acc, g.open); }, true);
  document.addEventListener('keydown', (e) => {
    if (!(e.ctrlKey || e.metaKey) || e.altKey || document.querySelector('dialog[open], .dce')) return;
    const k = e.key.toLowerCase(); if (k !== 's' && (e.target.closest('input, textarea, select, [contenteditable]') || (['c', 'x'].includes(k) && String(getSelection())))) return;   // the browser's own copy and undo in a field
    if (['z', 'y', 's', 'c', 'x', 'v', 'd'].includes(k)) { e.preventDefault(); shortcut(k, e.shiftKey); }
  });
  window.addEventListener('beforeunload', (e) => { if (!SV.leaving && dirty() && !S.reviewing && canEdit() && SV.state !== 'saved') { keepLocal(); e.preventDefault(); e.returnValue = ''; } });
  document.addEventListener('visibilitychange', () => { if (document.visibilityState === 'hidden' && dirty() && ['waiting', 'error'].includes(SV.state)) saveDraft(); });   // another app on a phone: save now
  window.addEventListener('online', () => { if (SV.state === 'error') saveDraft(); });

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
const target = (k) => (k.startsWith('edit.') ? { edit: curEdit(true) } : k.startsWith('item.') ? { item: curItem() } : k.startsWith('theme.') || k.startsWith('palettes') ? S.work : sec());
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
  if (!e && create) { e = { sec: t.sec, sel: t.sel, s: { fluid: true }, m: {} }; if (t.one) e.one = true; S.work.edits.push(e); }
  return e;
}
/** A new size leaves the other elements where they are (js/pageedit.js, hold): the space after the element makes up for it. */
const SIZES = /^edit\..*\.(w|h|wp|minw|maxw|minh|maxh|pad|p[trbl]|bw)$/;
let holding = null;
function keepOthers(at) {
  if ((at === 's' && bandOf(S.width) === 'm') || (S.allLike && S.item?.count > 1)) return;
  const doc = $('[data-frame]').contentDocument; const el = findOnPage({ sec: S.item.sec, sel: S.item.one }, doc); if (!el) return;
  if (holding && holding.el !== el) return;
  holding ||= { el, cap: capture(el) }; clearTimeout(holding.timer);
  const e = curEdit(true); const width = S.width; const { cap } = holding;
  holding.timer = setTimeout(() => { holding = null; if (S.width !== width || !el.isConnected) return; putKept(e, at, hold(el, cap)); changed(); }, 160);
}
function putKept(e, at, r) {
  if (!r) return; const u = e.s.fluid ? unitAt(at === 's' ? 'd' : at.replace('x.', ''), S.width, myScreens()) : 1; const o = get(e, at) || {};
  const sized = ['w', 'h', 'wp', 'minw', 'maxw', 'minh', 'maxh', 'pad', 'pt', 'pr', 'pb', 'pl', 'bw'].some((k) => o[k] !== undefined);
  for (const [k, m] of [['kb', 'mb'], ['kr', 'mr']]) {
    if (!sized) set(e, `${at}.${k}`, undefined);
    else if (r[k] !== null) set(e, `${at}.${k}`, Math.round(r[k] / u * 100) / 100);
    else if (at !== 's' && o[k] === undefined && e.s[k] !== undefined) set(e, `${at}.${k}`, Math.round(r[m] / u * 100) / 100);
  }
}
/** A section's box set for the first time adjusts to the screen; older ones stay as they were made. */
function newBox() { const st = sec()?.style; if (st && !st.box) st.box = { fluid: true }; }
/** The added item that is chosen, or null. */
const curItem = () => (S.item?.item ? S.work.items.find((x) => x.id === S.item.item) || null : null);
/** Ask the page to choose something: { sec, sel } a block, { sec, img } a picture, { item } an added item. */
/*
 * One picture adjusted on the page: S.adjust = { k, ctx }. k is where the picture is in the design (a slide, a background
 * picture or layer, an added picture, or "edit": a picture of the page itself). It ends with Done, or when something
 * else is chosen (ctx).
 */
const adjCtx = () => `${S.tab}|${S.selected}|${S.item ? `${S.item.sec} ${S.item.one} ${S.allLike}` : ''}`;
function adjusting() {
  if (S.adjust && (S.adjust.ctx !== adjCtx() || S.showing === 'proposal' || !(S.adjust.k === 'edit' ? S.item : S.adjust.k === 'item' ? curItem() : S.adjust.k === 'style.bg' ? true : blockApi.value(S.adjust.k)))) S.adjust = null;
  return S.adjust;
}
/** The same picture, as the page finds it (js/pageedit.js picOf). */
function adjTarget() {
  const a = adjusting(); return a ? targetOf(a.k) : null;
}
function targetOf(k) {
  const slide = /\.slides\.(\d+)$/.exec(k); const more = slide ? { slide: +slide[1] } : {};
  if (k === 'edit') return { ...tgt(), what: 'pic' };
  if (k.startsWith('item')) return { sec: S.item.sec, what: 'item', id: S.item.item, ...more };
  const at = k.startsWith('edit.') ? tgt() : { sec: S.selected }; const lay = /\.layers\.(\d+)/.exec(k);
  return lay ? { ...at, what: 'layer', i: +lay[1], ...more } : { ...at, what: 'main' };
}
/** The slideshow at k changes to its next picture once, on the page. */
let playTimer = null;
function playChange(k, wait = 0) {
  clearTimeout(playTimer);
  playTimer = setTimeout(() => { if (S.adjust) { S.adjust = null; draw(); push(); adjBar(); return playChange(k, 400); } toPage({ play: targetOf(k) }); }, wait);
}
/** The names under which its place and size are kept. */
function adjKeys() {
  const { k } = S.adjust;
  if (k === 'edit') { const at = `edit.${keyPath(placeKey())}`; return { pos: `${at}.ppos`, zoom: `${at}.pzoom`, fit: `${at}.pfit` }; }
  const b = blockApi.value(k) || {}; const bg = /\.bg(\.layers\.\d+)?$/.test(k);
  return { pos: `${k}.${bg && S.width <= 700 && (b.pos_mobile || b.image_mobile) ? 'pos_mobile' : 'pos'}`, zoom: `${k}.zoom`, fit: `${k}.${bg ? 'size' : 'fit'}`, ...(bg ? { scale: `${k}.scale` } : {}) };
}
function adjustStart(k) {
  S.adjust = { k, ctx: adjCtx() }; S.adjSize = null;
  if (k === 'style.bg') { const had = JSON.stringify(sec().style.bg); ownFollows('style.bg.pos'); if (JSON.stringify(sec().style.bg) !== had) changed(); }   // the page's own heading picture becomes the one that is adjusted
  // on a phone the panel makes room for the page: the bar has everything needed, and Done brings the panel back
  if (innerWidth <= 600) sheet('small'); else if ($('.studio').dataset.sheet === 'tall') sheet('half');
  draw(); push(); fit();
  // where the panel stands above the page (a tablet held sideways), the page comes into view, and Done goes back to the panel
  const r = $('[data-stage]').getBoundingClientRect(); const seen = Math.min(innerHeight, r.bottom) - Math.max(0, r.top);
  if (seen < r.height * 0.6) { S.adjFrom = scrollY; $('[data-stage]').scrollIntoView({ block: 'center', behavior: 'instant' }); }
}
function adjustEnd() {
  S.adjust = null; S.adjSize = null; draw(); push(); adjClosed();
  if (S.adjFrom != null) { window.scrollTo({ top: S.adjFrom, behavior: 'instant' }); S.adjFrom = null; }
}
function adjClosed() { if (innerWidth <= 600 && $('.studio').dataset.sheet === 'small') sheet('half'); fit(); }
function adjustBar(what) {
  if (!adjusting()) return;
  if (what === 'prev' || what === 'next') {   // the picture before or after this one in the same list
    const [, list, i] = /^(.*\.slides)\.(\d+)$/.exec(S.adjust.k); const n = blockApi.value(list).length;
    return adjustStart(`${list}.${(+i + (what === 'next' ? 1 : n - 1)) % n}`);
  }
  if (what === 'done') return adjustEnd();
  if (what === 'reset') { const n = adjKeys(); for (const x of Object.values(n)) set(target(x), x, undefined); return changed({ redraw: true }); }
  toPage({ pic: what > 0 ? what / S.adjSize.size : what === 'more' ? 1.1 : 1 / 1.1 });
}
/** The bar over the page while a picture is adjusted. */
function adjBar() {
  const bar = $('[data-adjbar]'); if (!bar) return;
  const a = adjusting(); if (bar.hidden === !!a) { bar.hidden = !a; setTimeout(fit); } if (!a) { bar.innerHTML = ''; return; }
  const n = /^(.*)\.(\d+)$/.exec(/\.slides\./.test(a.k) ? a.k : ''); const all = n ? blockApi.value(n[1])?.length || 1 : 1; const { size, stuck } = S.adjSize || {};
  if (!bar.firstChild || !!$('[data-adj=next]', bar) !== all > 1) bar.innerHTML = `<p><strong data-adj-name></strong> <span data-adj-tip></span></p>
    <div>${all > 1 ? '<button type="button" data-adj="prev" aria-label="Picture before">‹</button><button type="button" data-adj="next" aria-label="Next picture">›</button><span class="ds-adj-gap"></span>' : ''}<button type="button" data-adj="less" aria-label="Smaller">−</button><input type="number" inputmode="numeric" enterkeyhint="done" data-adj-size aria-label="Size of the picture, in percent"><i>%</i><button type="button" data-adj="more" aria-label="Larger">+</button>
      <button type="button" data-adj="reset">Reset</button><button type="button" class="is-main" data-adj="done">Done</button></div>`;
  $('[data-adj-name]', bar).textContent = n ? `Picture ${+n[2] + 1} of ${all}` : 'Picture';
  $('[data-adj-tip]', bar).textContent = stuck ? `It already fills its frame ${stuck}: make it larger to move it that way.` : byHand();
  showNum($('[data-adj-size]', bar), size || '');
}
const toPage = (m) => $('[data-frame]')?.contentWindow?.postMessage({ type: 'crdc-design-choose', ...m }, location.origin);
function dropItem(id) {
  removeItem(S.work, id); if (S.item?.item === id) { S.item = null; S.tab = 'edit'; }
  changed({ redraw: true }); toast('Removed. Undo brings it back.');
}
function duplicateSection(s) {
  if (!editable(s) || s.type === 'builtin') return;
  const c = clone(s); c.id = newId(s.type); c.locked = false; c.label = `${sectionLabel(s)} (copy)`.slice(0, 80);
  S.work.sections.splice(S.work.sections.indexOf(s) + 1, 0, c); copySectionParts(S.work, s.id, c.id);
  S.selected = c.id; changed({ redraw: true, scroll: true });
}
// ------------------------------------- copy, cut, paste, templates --
async function saveNow() {
  if (S.saved) { if (!dirty()) return toast('Nothing to save: the design is as it was saved.'); if (await saveSaved()) toast(`“${S.saved.name}” is saved. No page changed.`, 'success'); else if (!S.conflict) toast(`Not saved: ${SV.error}. Your work is kept in this browser.`); return; }
  if (usesDrafts()) { $('[data-save-draft]')?.click(); return; }
  if (!dirty()) { toast(`Nothing to save: this is the live ${pageName}.`); return; }
  if (await saveDraft()) toast('Draft saved. Visitors do not see it until you publish.', 'success'); else if (!S.conflict) toast(`Not saved: ${SV.error}. Your work is kept in this browser.`);
}
function shortcut(k, shift) {
  if (k === 'z') return undo(shift ? 'redo' : 'undo');
  if (k === 'y') return undo('redo');
  if (k === 's') return saveNow();
  const act = { c: 'copy', x: 'cut', v: 'paste', d: 'dup' }[k]; if (act) kit(act);
}
/** What is chosen, as a pack that can travel. */
function packChosen() {
  if (S.tab === 'item' && S.item) {
    if (curItem()) return packItem(S.work, S.item.item);
    const el = findOnPage({ sec: S.item.sec, sel: S.item.one }, $('[data-frame]').contentDocument); if (!el) return null;
    return snapshot(S.work, el, S.item.kind);
  }
  const s = sec(); return s && s.type !== 'builtin' ? packSection(S.work, s, sectionLabel(s)) : null;
}
const NO_PACK = () => (S.tab === 'item' ? 'There is nothing in this item that can be copied (forms and maps belong to their page).' : 'The page’s own sections cannot be copied whole. Choose a block inside it and copy that, or copy the section’s look.');
const LOST = ' Settings for a screen size that overlaps one of this page were left out.';
const basePath = (id) => contentPath(id, $('[data-frame]').contentDocument);
function paste(p, { keepPlace = false } = {}) {
  if (p.kind === 'section') {
    if (!canEdit() || S.reviewing) return;
    const r = pasteSection(S.work, p, S.selected); if (r.error) return toast(r.error);
    S.selected = r.id; S.item = null; S.tab = 'edit'; changed({ redraw: true, scroll: true }); toast(`“${p.name}” was added after the section you had chosen.${r.lost ? LOST : ''}`, 'success'); return;
  }
  if (!blockEditable()) return toast('This section cannot be changed. Choose another place first.');
  const host = blockApi.host(); if (!host) return;
  if (sec()?.type === 'canvas') return toast('A free-layout section has its own editor. Choose another section to paste into.');
  const r = pasteBlock(S.work, p, host, { keepPlace, base: basePath(host.sec) }); if (r.error) return toast(r.error);
  changed({ choose: r.id }); toast(`“${p.name}” was added here.${r.lost ? LOST : ''}`, 'success');
}
async function kit(act) {
  const item = S.tab === 'item' && S.item; const can = blockEditable() && (item || S.tab === 'edit' || S.tab === 'sections');
  if (act === 'paste') { const c = getClip(); if (!c) return toast('Nothing has been copied yet. Choose a block or a section, then Copy.'); if (c.kind === 'look') return kit('wear'); return paste(c); }
  if (act === 'look') { const e = item ? curEdit() : sec()?.style; if (!e || !Object.keys(e).length) return toast('It has no look of its own yet: nothing was changed on it.'); putClip({ ...lookOf(S.work, e, item ? 'item' : 'section'), name: 'look' }); toast('Look copied. Choose another item or section, also on another page, then “Paste look”.', 'success'); return draw(); }
  if (act === 'wear') {
    const c = getClip(); if (c?.kind !== 'look') return toast('No look has been copied yet.'); if (!can) return;
    if (c.of !== (item ? 'item' : 'section')) return toast(c.of === 'item' ? 'This look belongs to an item: choose an item or a block.' : 'This look belongs to a section: choose a section.');
    const r = wearLook(S.work, c, item ? curEdit(true) : (sec().style ||= {})); changed({ redraw: true }); toast(`Look pasted.${r.lost ? LOST : ''}`, 'success'); return;
  }
  const p = packChosen(); if (!p) return toast(NO_PACK());
  if (act === 'copy' || act === 'cut') {
    if (act === 'cut' && (!can || (item ? !curItem() || curEdit()?.s.lock : sec().type === 'builtin'))) return toast('The page’s own items cannot be cut. Copy it, then hide the original.');
    try { putClip(p); } catch { return toast('This block is too large to copy in this browser. Save it as a template instead.'); }
    if (act === 'cut') { if (item) { removeItem(S.work, S.item.item); S.item = null; S.tab = 'edit'; } else cutSection(sec()); changed({ redraw: true }); } else draw();
    toast(`${act === 'cut' ? 'Cut' : 'Copied'}. Choose a section or block, on this page or another one, then Paste.${p.limited ? ' It was very large: only its first 40 parts were copied.' : ''}`, 'success'); return;
  }
  if (act === 'dup') {
    if (!can) return; if (!item) return duplicateSection(sec());
    if (curItem()) return changed({ choose: duplicateItem(S.work, S.item.item) });
    const par = S.item.parents.at(-1)?.sel; const r = pasteBlock(S.work, p, { sec: S.item.sec, ...(par ? { in: par } : {}) }, { base: basePath(S.item.sec) }); if (r.error) return toast(r.error);
    changed({ choose: r.id }); toast('A copy was added at the end of the block around it. It has its own words and pictures, and no longer follows the page’s records.', 'success'); return;
  }
  if (act === 'template') {
    if (!canEdit()) return;
    const name = await askName('Save as a template', p.name, 'It is kept with its content, background and settings for every screen, and can be used on any page. Everyone who designs can use it.', 'Save'); if (!name) return;
    await studio('template_save', { name, kind: p.kind, data: p.data }); S.templates = null; toast(`“${name}” is saved. You find it under Page, Blocks, and in “Add content”.`, 'success'); draw();
  }
}
function cutSection(s) { S.work.sections.splice(S.work.sections.indexOf(s), 1); S.work.items = S.work.items.filter((x) => x.sec !== s.id); S.work.edits = S.work.edits.filter((x) => x.sec !== s.id); S.selected = S.work.sections[0]?.id; }
const askName = (title, value, text, ok) => dialog({ title, body: `<p class="small">${esc(text)}</p><div class="field"><label for="tn">Name</label><input id="tn" data-tn maxlength="80" value="${esc(value)}"></div>`,
  actions: [{ label: 'Cancel', value: null, ghost: true }, { label: ok, validate: (d) => !!$('[data-tn]', d).value.trim() || ($('[data-tn]', d).focus(), false), collect: (d) => $('[data-tn]', d).value.trim() }] });
/** The row of buttons in the section and element panels. */
function kitRow() {
  const c = getClip(); const item = S.tab === 'item'; const can = blockEditable(); const own = item ? !!curItem() : sec()?.type !== 'builtin'; const look = c?.kind === 'look';
  const b = (a, l, t, cls = '') => `<button type="button" class="btn small ghost ${cls}" data-kit="${a}" title="${t}">${l}</button>`;
  return `<div class="ds-kit" role="group" aria-label="Copy and paste">${item || own ? b('copy', 'Copy', 'Copy (Ctrl+C), also for another page') : ''}${own && can ? b('cut', 'Cut', 'Cut (Ctrl+X)') : ''}
    ${can && c && !look ? b('paste', `Paste “${esc(c.name.slice(0, 18))}”`, c.kind === 'section' ? 'Add the copied section after this one (Ctrl+V)' : 'Add the copied block here (Ctrl+V)', 'is-ready') : ''}
    ${can && (item || own) ? b('dup', 'Duplicate', 'Duplicate (Ctrl+D)') : ''}${canEdit() && !S.reviewing && (item || own) ? b('template', 'Save as template', 'Keep it for any page') : ''}
    ${b('look', 'Copy look', 'Only its colours, sizes, spaces and background')}${can && look && c.of === (item ? 'item' : 'section') ? b('wear', 'Paste look', 'Give it the copied look', 'is-ready') : ''}</div>`;
}
// ---- templates
async function loadTemplates() { try { S.templates = await studio('templates'); } catch (err) { S.templates = { templates: [], deleted: [], error: err.message }; } draw(); }
const WHAT = (x) => (x.kind === 'section' ? `Section · ${TYPES[x.section] || 'Section'}` : `Block · ${[...new Set(x.types)].filter((t) => t !== 'box').map((t) => ITEM_NAMES[t] || t).slice(0, 4).join(', ') || 'Empty block'}`);
const ITEM_NAMES = Object.fromEntries(Object.entries(ITEM_TYPES).map(([k, v]) => [k, v.replace(/ \(.*/, '')]));
function templatesPane() {
  if (!S.templates) { loadTemplates(); return '<p class="muted">Loading…</p>'; }
  const { templates: l, deleted, error } = S.templates; const can = canEdit() && !S.reviewing;
  const s = sec(); const into = s ? sectionLabel(s) : '';
  return `<p class="small muted">Blocks and sections you saved for use on any page. A template is a copy: changing a page never changes the template, and deleting a template never changes a page.</p>
    ${error ? `<p class="notice warn small">${esc(error)}</p>` : ''}
    ${l.length ? `<p class="small">A block goes into ${S.item && S.item.sec === S.selected ? `the block you chose in “${esc(into)}”` : `“${esc(into)}”`}, a section goes after it. To put it somewhere else, click there first.</p>
    <ol class="ds-layers">${l.map((x) => `<li class="ds-layer ds-tpl"><div><strong>${esc(x.name)}</strong><span class="small muted">${esc(WHAT(x))}</span></div>
      <div class="flex wrap-gap">${can ? `<button type="button" class="btn small" data-tpl-use="${x.id}">Add to this page</button>` : ''}${can && x.may_change ? `<button type="button" class="link small" data-tpl-name="${x.id}">Rename</button><button type="button" class="link small" data-tpl-del="${x.id}">Delete</button>` : ''}</div></li>`).join('')}</ol>`
    : '<p class="notice info small">No templates yet. Choose a block or a section on the page, then “Save as template”.</p>'}
    ${deleted?.length ? `<details class="ds-more"><summary>Deleted templates (${deleted.length})</summary><ul class="plain-list">${deleted.map((x) => `<li class="flex between"><span>${esc(x.name)}</span><button type="button" class="link small" data-tpl-back="${x.id}">Restore</button></li>`).join('')}</ul></details>` : ''}`;
}
/** Templates of blocks, offered with the other content that can be added. */
function templateAdd() {
  if (!S.templates) { loadTemplates(); return ''; }
  const l = S.templates.templates.filter((x) => x.kind === 'block'); if (!l.length) return '';
  return box('From your templates', `<div class="ds-add">${l.slice(0, 12).map((x) => `<button type="button" class="btn small ghost" data-tpl-use="${x.id}">+ ${esc(x.name)}</button>`).join('')}</div>`);
}
async function onKitClick(t) {
  const k = t.closest('[data-kit]'); if (k) { await kit(k.dataset.kit); return true; }
  const use = t.closest('[data-tpl-use]'); if (use) { const x = (await studio('template_get', { id: use.dataset.tplUse })).template; if (S.tab === 'templates' && x.kind === 'block') S.tab = S.item && S.item.sec === S.selected ? 'item' : 'edit'; paste(x); return true; }
  const by = (id) => S.templates.templates.find((x) => x.id === id);
  const nm = t.closest('[data-tpl-name]'); if (nm) { const x = by(nm.dataset.tplName); const v = await askName(`Rename “${x.name}”`, x.name, 'Pages that already use it do not change.', 'Rename'); if (v) { await studio('template_rename', { id: x.id, name: v }); await loadTemplates(); } return true; }
  const dl = t.closest('[data-tpl-del]'); if (dl) { const x = by(dl.dataset.tplDel); if (await confirmDialog(`Delete the template “${x.name}”?`, 'Pages that use it do not change. You can restore it from “Deleted templates”.', 'Delete')) { await studio('template_delete', { id: x.id }); await loadTemplates(); } return true; }
  const bk = t.closest('[data-tpl-back]'); if (bk) { await studio('template_restore', { id: bk.dataset.tplBack }); await loadTemplates(); return true; }
  return false;
}
/** What js/admin/blocks.js needs from the studio. */
const blockEditable = () => (S.tab === 'item' ? itemEditable() : editable(sec()));
const blockApi = {
  work: () => S.work, item: curItem, draw: () => draw(), changed: (o) => changed(o), choose: (id) => toPage({ item: id }), remove: (id) => dropItem(id),
  value: (k) => (k.startsWith('edit.') && !curEdit() ? undefined : get(target(k), k)), put: (k, v) => { if (/^style\.(box|x\.)/.test(k)) newBox(); set(target(k), k, v); },
  /** Where new content goes: the chosen block, the block around the chosen item, or the section. */
  host: () => {
    const it = S.item;
    if (S.tab !== 'item' || !it) return { sec: S.selected };
    if (it.card) { toast('This card is drawn from a record, so nothing can be added inside it. Choose a block around it.'); return null; }
    const sel = it.holds ? it.one : it.parents.at(-1)?.sel;
    return { sec: it.sec, ...(sel ? { in: sel } : {}) };
  },
  pickPictures: async () => {
    const { pickAndUpload } = await import('../editor/media.js');
    return (await pickAndUpload('image/*', { multiple: true, section: 'design' })).map((r) => ({ src: local(r.url), ...(r.alt ? { alt: r.alt } : {}) }));
  },
};
/** Hide the chosen item: on the chosen screen only, or everywhere. */
function hideItem() {
  const v = shown(); const id = devKey();
  if (id === 's') for (const k of Object.keys(v)) v[k] = false; else { v[id] = false; for (const x of myScreens()) if (x.band === id) v[x.id] = false; }
  putShown(v);
}
const itemEditable = () => S.item && editable(S.work.sections.find((x) => x.id === S.item.sec));
function prune() {
  const has = (o) => !!o && Object.keys(o).length > 0; const real = (o) => !!o && Object.keys(o).some((k) => k !== 'fluid');
  const boxes = (st) => [st?.box, st?.box_t, st?.box_m, ...Object.values(st?.x || {}).map((v) => v.box)];
  for (const o of [...(S.work.edits || []).flatMap((e) => [e.s, e.t, e.m, ...Object.values(e.x || {})]), ...S.work.sections.flatMap((s) => boxes(s.style))]) if (o?.shadow && !has(o.shadow)) delete o.shadow;
  const tidy = (o) => { if (o.x) { for (const [k, v] of Object.entries(o.x)) { if (v.box && !has(v.box)) delete v.box; if (!has(v)) delete o.x[k]; } if (!has(o.x)) delete o.x; } };
  for (const e of S.work.edits || []) { if (e.bg && !has(e.bg)) delete e.bg; if (e.t && !has(e.t)) delete e.t; tidy(e); }
  for (const { style: st } of S.work.sections) { if (!st) continue; for (const k of ['box_t', 'box_m']) if (st[k] && !has(st[k])) delete st[k]; tidy(st); if (st.box && !real(st.box) && st.box.fluid !== false && !boxes(st).slice(1).some(has)) delete st.box; }
  S.work.edits = (S.work.edits || []).filter((e) => e.bg || real(e.s) || e.s?.fluid === false || has(e.m) || e.t || e.x || typeof e.text === 'string' || e.src);
}
/** A message from the page in the preview: an element was chosen, dragged, resized or rewritten. */
function onPage(m) {
  if (m.type === 'crdc-design-pick') {
    S.item = m.item; S.allLike = false;   // a change belongs to the chosen item alone, unless "All like it" is chosen
    if (m.item) { S.selected = m.item.sec; S.tab = 'item'; }
    draw(); $('[data-pane]').scrollTop = 0; return;
  }
  if (m.type === 'crdc-design-note') return toast(m.text);
  if (m.type === 'crdc-design-pic-now') { S.adjSize = m; return adjBar(); }
  if (m.type === 'crdc-design-pic-end') { if (S.adjust) { S.adjust = null; S.adjFrom = null; draw(); adjBar(); adjClosed(); } return; }
  if (m.type === 'crdc-design-pic') {
    if (!adjusting() || !blockEditable()) return push();
    const n = adjKeys(); const put = (k, v) => k && set(target(k), k, v);
    ownFollows(n.pos); put(n.pos, m.pos);
    if (m.scale) { put(n.fit, 'custom'); put(n.scale, m.scale); put(n.zoom, undefined); }
    // a picture of the page keeps 100% too: a screen of its own may differ from the larger ones
    if (m.fit) { put(n.fit, m.fit); put(n.zoom, m.zoom === 100 && S.adjust.k !== 'edit' ? undefined : m.zoom); }
    return changed({ redraw: true });
  }
  if (!S.item) return;
  if (!itemEditable()) { toast(canEdit() ? 'The administrator locked this section.' : 'You can look, but changing the design needs permission.'); return push(); }
  const it = curItem();
  if (it && m.type === 'crdc-design-text') { it['label' in it || ['button', 'link'].includes(it.type) ? 'label' : 'text'] = m.text; return changed({ redraw: true }); }
  if (it && m.type === 'crdc-design-hide' && devKey() === 's') return dropItem(it.id);   // on one screen it is only hidden there
  const e = curEdit(true); const at = keyPath(placeKey()); const put = (n, v) => set(e, `${at}.${n}`, v);
  // the page speaks in pixels of the previewed screen; what adjusts to the screen is kept in the pixels of its own screen
  const u = e.s.fluid ? unitAt(at === 's' ? 'd' : placeKey(), S.width, myScreens()) : 1; const px = (v) => Math.round(v / u);
  if (m.type === 'crdc-design-move') { put('dx', px(m.dx) || (at === 's' ? undefined : 0)); put('dy', px(m.dy) || (at === 's' ? undefined : 0)); }
  if (m.type === 'crdc-design-size') { if (m.dx !== undefined) { put('dx', px(m.dx) || (at === 's' ? undefined : 0)); put('dy', px(m.dy) || (at === 's' ? undefined : 0)); } if (m.w) put('w', px(m.w)); if (m.h) put(it?.type === 'box' ? 'minh' : 'h', px(m.h)); putKept(e, at, m.keep); }
  if (m.type === 'crdc-design-text') { if (S.allLike && S.item.count > 1) return toast('Choose “Only this one” to rewrite a single text.'); e.text = m.text; e.one = true; }
  if (m.type === 'crdc-design-hide') hideItem();
  changed({ redraw: S.tab === 'item' });
}

function itemPane() {
  const it = S.item;
  if (!it) return '<p class="small muted">Click any heading, text, picture, button or card on the page to choose it. Then drag it to move it, drag its handles to resize it, or double-click a text to rewrite it.</p>';
  const s = S.work.sections.find((x) => x.id === it.sec);
  const e = curEdit(false) || { s: {}, m: {} };
  const ro = !itemEditable();
  const B = `edit.${keyPath(devKey())}`; const o = ownPart(e, devKey()); const other = devKey() !== 's';   // other: a screen with its own settings is being changed
  const k = (x) => `${B}.${x}`; const v = (x) => o[x];
  const P0 = `edit.${keyPath(placeKey())}`; const p = ownPart(e, placeKey()); const where = placeKey() === 's' ? '' : ` on ${screenName(placeKey())}`;
  const follows = other ? { ...followedBy(e, scr(), myScreens()), cols: undefined, rows: undefined } : {};
  const single = it.count === 1 || !S.allLike;
  const added = curItem();
  const scope = it.count > 1 ? `<div class="seg mt-05" role="group" aria-label="Which items"><button type="button" data-scope="one" aria-pressed="${!S.allLike}">Only this one</button><button type="button" data-scope="all" aria-pressed="${S.allLike}">All ${it.count} like it</button></div>
    ${it.record && !S.allLike ? '<p class="small muted">Records change over time: “only this one” follows its place in the list.</p>' : ''}` : '';
  // Section › Block › Block: the blocks around it, to choose a whole block
  const trail = `<nav class="ds-trail" aria-label="Inside"><span class="small muted">Inside</span> <button type="button" data-to-section>${esc(s ? sectionLabel(s) : 'Section')}</button>${it.parents.map((x, i) => `<span aria-hidden="true">›</span><button type="button" data-parent="${i}" title="Choose this whole block">${esc(x.kind)}</button>`).join('')}<span aria-hidden="true">›</span><strong>${esc(it.kind)}</strong></nav>`;
  const words = added ? itemFields(added) : single && it.canText ? field('Text', area_('edit.text', e.text ?? it.text, 3), 'Or double-click the text on the page. Plain text.') : it.record ? '<p class="small muted mb-0">The wording and pictures come from the records; their look can be changed here.</p>' : '';
  const pic = single && it.canPic ? mediaPick('edit.src', e.src || '', 'Picture') + field('Description for screen readers', input('edit.alt', e.alt ?? it.alt)) : '';
  const weights = [['', 'As designed'], ...[100, 200, 300, 400, 500, 600, 700, 800, 900].map((w) => [String(w), String(w)])];
  const kids = it.holds && !it.canvas ? S.work.items.filter((x) => x.sec === it.sec && (x.in || '') === it.one) : [];
  const sized = range(k('size'), v('size'), 6, 120, 1, 'px', 'Text size', it.style.size)
    + field('Alignment', select(k('align'), v('align') || '', [['', 'As designed'], ['left', 'Left'], ['center', 'Centre'], ['right', 'Right'], ['justify', 'Justified']]));
  const place = `<fieldset class="ds-group ds-fields" ${e.s.lock ? 'disabled' : ''}><p class="eyebrow mb-0">Position & size${esc(where)}</p>
      <div class="ds-xywh">${numF(`${P0}.dx`, p.dx, 'X', 'px across from its place', -3000, 3000)}${numF(`${P0}.dy`, p.dy, 'Y', 'px down from its place', -3000, 3000)}
        ${numF(`${P0}.w`, p.w, 'Width', `px (now ${it.style.w})`, 10, 4000)}${numF(`${P0}.h`, p.h, 'Height', `px (now ${it.style.h})`, 10, 4000)}</div>
      <p class="small muted">${p.dx || p.dy ? `Moved ${p.dx || 0} px across, ${p.dy || 0} px down. <button type="button" class="link small" data-item-home>Back to its place</button>` : 'Drag it on the page, use the arrow keys, or type the numbers. Only this item moves: the others keep their places.'}</p>
      ${range(`${P0}.wp`, p.wp, 5, 100, 1, '%', 'Width as a share of its block', 100)}${field('Place across its block', select(`${P0}.self`, p.self || '', [['', 'As designed'], ['left', 'Left'], ['center', 'Centre'], ['right', 'Right']]))}</fieldset>`;
  const parts = {
    layout: place + (added && !other ? itemPlace(added) : '') + sides(B, 'p', o, 'Space inside (px)', it.now) + sides(B, 'm', o, 'Space outside (px)', it.now)
      + (it.holds && !it.canvas ? arrangeFields(B, o, follows) : '') + limits(B, o),
    background: it.holds ? backgroundFields('edit.bg', e.bg || {}, colourBtn(k('bg'), v('bg'), 'Background colour'))
      : `${colourBtn(k('bg'), v('bg'), 'Background colour')}<p class="small muted mb-0">Pictures, gradients, textures and videos can be put behind a block: choose the block around this in “Inside” above.</p>`,
    content: words + (ro || it.canvas ? '' : it.card ? '<p class="small muted mb-0">Drawn from a record: content can be added to the block around it.</p>'
      : addContent(it.holds ? 'Goes into this block.' : 'Goes into the block around this item.') + templateAdd() + itemList(kids)),
    type: `${it.holds ? `<div class="cp-fields">${colourBtn('edit.s.hc', e.s.hc, 'Headings in this block')}${colourBtn('edit.s.tc', e.s.tc, 'Text in this block')}</div>${field('Heading font', select('edit.s.hf', e.s.hf || '', FONTS()))}${field('Text font', select('edit.s.tf', e.s.tf || '', FONTS()))}`
      : `<div class="cp-fields">${colourBtn(k('color'), v('color'), added?.type === 'icon' ? 'Icon colour' : 'Text colour')}</div>${field('Font', select(k('font'), v('font') || '', FONTS()))}`}
      ${sized}${field('Weight', select(k('weight'), v('weight') ? String(v('weight')) : '', weights))}
      ${check(k('italic'), v('italic'), 'Italic')}${check(k('upper'), v('upper'), 'Capitals')}${check(k('underline'), v('underline'), 'Underline')}
      ${range(k('ls'), v('ls'), -0.1, 0.5, 0.01, 'em', 'Letter spacing', 0)}${range(k('lh'), v('lh'), 0.8, 3, 0.05, '', 'Line height', 1.4)}`,
    media: pic,
    border: borderFields(B, o, other && !!follows.shadow),
    opacity: range(k('opacity'), v('opacity'), 0, 100, 1, '%', 'Opacity', 100),
    layers: layerFields(e),
    responsive: responsiveFields(),
    advanced: curEdit(false) ? '<div><button type="button" class="btn small ghost" data-item-reset>Undo all changes to this item, on every screen</button></div>' : '',
  };
  const drop = ro || e.s.lock ? '' : other ? `<button type="button" class="btn small ghost danger" data-item-hide>Hide on ${esc(screenName(devKey()))}</button>` : added ? '<button type="button" class="btn small ghost danger" data-item-del>Delete</button>' : '<button type="button" class="btn small ghost danger" data-item-hide>Delete from the page</button>';
  return `<div class="ds-edit ${ro ? 'is-readonly' : ''}"><h2 class="h5 mb-0">${esc(added ? itemName(added) : it.kind)}</h2>
    ${trail}${kitRow()}${it.count > 1 ? `<p class="small muted mb-0">${it.count} like it in this section</p>` : ''}${scope}
    ${ro && canEdit() ? '<p class="notice info small">The administrator locked this section.</p>' : ''}
    ${screenNote()}
    <fieldset ${ro ? 'disabled' : ''} class="ds-panel">
    <div class="ds-lockrow">${check('edit.s.lock', e.s.lock, 'Lock this item')} <span class="small muted">${e.s.lock ? '🔒 Locked: it cannot be moved, resized or hidden until you unlock it.' : 'A locked item stays exactly where it is while you work on the others.'}</span></div>
    ${added?.type === 'image' && added.src ? adjustBtn('item', 'Move or resize the picture inside its frame') : !added && it.kind === 'Picture' ? adjustBtn('edit', 'Move or resize the picture inside its frame') : ''}
    ${panel(parts, ownGroups())}
    </fieldset>
    <div class="flex wrap-gap mt-1">${drop}</div>
    ${added ? '' : '<p class="small muted">The page’s own items come from its records and settings, so they are hidden rather than truly deleted, and can always be brought back. A copy of one becomes your own content, with its own words and pictures.</p>'}</div>`;
}

/** Overlap and layers: off by default; when on, the item has its own layer number. */
function layerFields(e) {
  const on = !!e.s.overlap;
  const z = e.s.z ?? 2;
  return `${check('edit.s.overlap', on, 'Enable overlap')}
    ${on ? `<p class="small mb-0">Layer <strong data-layer-no>${z}</strong> ${z ? '· it lies over what is around it. Drag it over another picture.' : '· the back: it lies under everything around it.'}</p>${layerButtons(z)}`
    : '<p class="small muted mb-0">Turn on to let this item sit over or under the items around it, and choose its layer.</p>'}`;
}
/** Overlap up / down, to front / to back: only the chosen item's layer changes. */
function layer(how) {
  const whole = S.tab === 'edit' ? sec() : null;   // a section among the sections, or an element among its section's elements
  if (whole) { whole.style ||= {}; whole.style.box ||= { fluid: true }; }
  const e = whole ? null : curEdit(true); const o = whole ? whole.style.box : e?.s; if (!o) return;
  o.overlap = true;
  const z = o.z ?? 2;
  const inSec = whole ? S.work.sections.filter((x) => x !== whole && x.style?.box?.overlap).map((x) => x.style.box.z ?? 2) : S.work.edits.filter((x) => x !== e && x.sec === e.sec && x.s?.overlap).map((x) => x.s.z ?? 2);
  const top = Math.max(2, ...inSec);
  // one step passes the next one that has a layer; with none left below, the back (0) goes under everything
  const above = inSec.filter((v) => v >= z); const below = inSec.filter((v) => v <= z && v > 0);
  o.z = how === 'up' ? Math.min(999, (z > 0 && above.length ? Math.min(...above) : z) + 1) : how === 'down' ? (below.length ? Math.max(0, Math.max(...below) - 1) : 0) : how === 'front' ? Math.min(999, top + 1) : 0;
  changed({ redraw: true });
}

// ------------------------------------------------------------- colours --
async function pickColour(btn) {
  const k = btn.dataset.colour;
  const isTheme = k.startsWith('theme.');
  if (isTheme ? !themeEditable() : !editable(sec())) return;
  if (/^style\.(box|x\.)/.test(k)) newBox();
  ownFollows(k);
  const obj = target(k);
  const before = get(obj, k);
  const picked = await openColorPicker(btn, before ?? followed(k), {
    palettes: S.work.palettes.filter((p) => p.colors.length),
    onChange: (c) => { set(obj, k, c); push(); },
    onSavePalette: themeEditable() ? (c) => { if (!S.work.palettes.length) S.work.palettes.push({ name: 'Palette 1', colors: [] }); const p = S.work.palettes.at(-1); if (!p.colors.includes(c) && p.colors.length < 16) p.colors.push(c); } : null,
  });
  if (picked === null) set(obj, k, before); else set(obj, k, picked || undefined);
  if (picked && k === 'style.colors.bg' && !['own', 'texture'].includes(obj.style.surface)) obj.style.surface = 'color';
  changed({ redraw: true });
}

// --------------------------------------------------------------- media --
async function upload(k, kind) {
  const { pickAndUpload } = await import('../editor/media.js');
  const res = await pickAndUpload(kind === 'video' ? 'video/*' : 'image/*', { section: 'design' });
  const r = res[0]; if (!r) return;
  ownFollows(k);
  set(target(k), k, local(r.url));
  if (k === 'style.surf.src' && !get(sec(), 'style.surf.text') && await isDarkPicture(r.url)) set(sec(), 'style.surf.text', 'light');
  if (kind === 'image' && k === 'content.src' && r.alt && !sec().content.alt) sec().content.alt = r.alt;
  if (kind === 'video' && r.poster && k.endsWith('src')) { const at = k.slice(0, -3); const o = target(k); if (!get(o, `${at}poster`)) set(o, `${at}poster`, local(r.poster)); }
  if (kind === 'image' && k === 'item.src' && r.alt && !curItem().alt) curItem().alt = r.alt;
  changed({ redraw: true });
}
/** Is a picture dark on the whole? Then words on it start light (the person can change it). */
async function isDarkPicture(src) {
  try {
    const im = new Image(); im.src = url(src); await im.decode();
    const c = document.createElement('canvas'); c.width = c.height = 16; const x = c.getContext('2d'); x.drawImage(im, 0, 0, 16, 16);
    const d = x.getImageData(0, 0, 16, 16).data; let sum = 0; for (let i = 0; i < d.length; i += 4) sum += 0.299 * d[i] + 0.587 * d[i + 1] + 0.114 * d[i + 2];
    return sum / 256 < 130;
  } catch { return false; }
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
  clearTimeout(SV.timer); if (SV.busy) await SV.busy;
  await saveSetting(KEY, S.work);
  S.live = clone(S.work);
  await dropDraft();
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

