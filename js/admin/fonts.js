// FILE #747 · Fonts & typography (font library, uploads, usage checks, site-wide typography with live preview, presets) · see docs/FILE-MAP.md
/* ==========================================================================
   CRDC Admin — Fonts & typography (addendum section 16)

   Font library: the built-in fonts and uploaded ones (WOFF2, WOFF, TTF, OTF;
   each file is checked by the server and stored under a random name). Each
   uploaded font shows its real faces (weights and italics) with a preview,
   can be renamed, switched off or removed; the server checks where it is used.

   Typography: fonts, real weights, italic, size per device (computer, tablet,
   phone), line height, letter spacing and case for body text, headings,
   navigation, buttons, forms, small headings, quotes and the footer, for the
   whole website or one page. The real page runs in a frame and shows every
   change at once. Nothing reaches the website until it is published:
   the administrator publishes (each published state is kept, any can be
   restored); staff save a draft and submit it for approval.
   ========================================================================== */
import { $, $$, esc, url, toast, showError, confirmDialog, dialog } from '../components.js';
import { numBox } from '../numbox.js';
import { getSetting, saveSetting, invoke } from '../database.js';
import { ctx, area, setActions } from './shell.js';
import { drafts, review, usesDrafts, openDraft, draftBar, draftButtons, wireDraft, historyPanel, statusPill, logVisit } from './review.js';
import { BUILTIN_FONTS, ROLES, fontChoices, faces, fontStack, weightName, typographyCss } from '../typography.js';

const KEY = 'typography';
const LOCAL = 'crdc-typo-work';
const DEVICES = { d: [1366, 'Computer'], t: [834, 'Tablet'], m: [390, 'Phone'] };
const PAGES = [['', 'Whole website'], ['home', 'Homepage'], ['about', 'About'], ['artworks', 'Artworks'], ['journal', 'Daily Journal'], ['consultancy', 'Consultancy'],
  ['education', 'Education'], ['research', 'Research'], ['materials', 'Materials'], ['exhibitions', 'Exhibitions'], ['gallery', 'Gallery'], ['collaborators', 'Collaborators'],
  ['publications', 'Publications'], ['founder', 'Founder'], ['faq', 'FAQs'], ['booking', 'Booking'], ['contact', 'Contact']];
const pageFile = (p) => (!p || p === 'home' ? 'index.html' : `${p}.html`);
const SIZE_DEF = { body: 17, nav: 13, buttons: 12, forms: 15, eyebrow: 12, quotes: 22, footer: 14 };
const CATS = [['serif', 'Serif'], ['sans', 'Sans-serif'], ['display', 'Display'], ['mono', 'Monospace'], ['script', 'Script / handwriting']];
const SAMPLE = 'Conservation, material research and the visual arts — 0123456789';

const clone = (v) => JSON.parse(JSON.stringify(v));
const same = (a, b) => JSON.stringify(a) === JSON.stringify(b);
const obj = (v) => (v && typeof v === 'object' && !Array.isArray(v) ? v : {});

const S = { tab: 'library', lib: null, manifest: null, live: null, work: null, rev: null, reviewing: null, page: '', device: 'd', open: 'body', undo: [], redo: [], frameReady: false, sample: SAMPLE };
const canView = () => ctx.isAdmin() || ctx.can('fonts.view');
const canUpload = () => ctx.isAdmin() || ctx.can('fonts.upload');
const canManage = () => ctx.isAdmin() || ctx.can('fonts.manage');
const canTypo = () => (ctx.isAdmin() || ctx.can('fonts.typography')) && !S.reviewing;

function normal(t) {
  const o = clone(obj(t));
  o.v = 1; o.roles = obj(o.roles); o.pages = obj(o.pages); o.presets = Array.isArray(o.presets) ? o.presets : [];
  for (const k of Object.keys(o.pages)) o.pages[k] = { roles: obj(o.pages[k]?.roles) };
  return o;
}

// ================================================================= render --
export async function render() {
  logVisit('admin/fonts.html', 'fonts');
  setActions('');
  if (!canView()) { area().innerHTML = '<p class="notice info">The font library needs “Fonts & Typography” from the administrator.</p>'; return; }
  const [lib, live] = await Promise.all([invoke('fonts', { action: 'list' }), getSetting(KEY).catch(() => ({}))]);
  S.lib = lib; S.manifest = manifestFrom(lib);
  S.live = normal(live); S.work = clone(S.live);
  const revId = new URLSearchParams(location.search).get('revision');
  if (revId) {
    try {
      const r = (await drafts('get', { id: revId })).revision;
      if (r.kind === 'site_settings' && r.target_id === KEY && r.data) {
        if (ctx.isAdmin() && r.author_id !== ctx.profile?.id) S.reviewing = r; else S.rev = r;
        S.work = normal(r.data); S.tab = 'typography';
      }
    } catch (err) { showError(err); }
  } else if (usesDrafts() && (ctx.can('fonts.typography'))) {
    S.rev = await openDraft('site_settings', KEY).catch(() => null);
    if (S.rev?.data) S.work = normal(S.rev.data);
  }
  if (!S.reviewing) {
    try {
      const keep = JSON.parse(localStorage.getItem(LOCAL) || 'null');
      if (keep?.work && keep.user === ctx.profile?.id && !same(normal(keep.work), S.work)) { S.work = normal(keep.work); S.restoredLocal = true; }
    } catch { /* nothing kept */ }
  }
  if (new URLSearchParams(location.search).get('tab') === 'typography') S.tab = 'typography';
  S.undo = [JSON.stringify(S.work)];
  loadFaces();
  area().innerHTML = `<div class="fonts-admin" data-media-section="fonts">
    <div class="studio-tabs fonts-tabs" role="tablist">${[['library', 'Font library'], ['typography', 'Website typography']].map(([k, l]) => `<button type="button" role="tab" data-ftab="${k}">${l}</button>`).join('')}</div>
    <div data-fpane></div></div>`;
  wire();
  draw();
}

/** The admin list in the shape the website uses (only enabled fonts with files). */
function manifestFrom(lib) {
  return { v: 1, fonts: (lib.fonts || []).filter((f) => f.enabled && f.files.length).map((f) => ({ id: f.css_name, name: f.display_name, category: f.category, files: f.files.map((x) => ({ src: x.src, format: x.format, weight: x.weight, style: x.style })) })) };
}

/** Make every uploaded face available on this admin page for the previews. */
function loadFaces() {
  for (const f of S.lib.fonts || []) {
    for (const file of f.files) {
      const key = `${f.css_name}|${file.id}`;
      if (loadFaces.done.has(key)) continue;
      loadFaces.done.add(key);
      const [lo, hi] = file.weight;
      try {
        const face = new FontFace(f.css_name, `url("${url(file.src)}")`, { weight: lo === hi ? String(lo) : `${lo} ${hi}`, style: file.style });
        document.fonts.add(face); face.load().catch(() => {});
      } catch { /* old browser */ }
    }
  }
}
loadFaces.done = new Set();

function draw() {
  $$('[data-ftab]').forEach((b) => b.setAttribute('aria-selected', String(b.dataset.ftab === S.tab)));
  const pane = $('[data-fpane]');
  if (S.tab === 'library') { pane.innerHTML = libraryPane(); setActions(canUpload() ? '<button type="button" class="btn small gold" data-upload-new>Upload a font</button>' : ''); return; }
  pane.innerHTML = typoShell();
  S.frameReady = false;
  typoDraw();
  setActions('');
}

// ============================================================== library --
const faceList = (key) => { const f = faces(key, S.manifest); return [...f.normal.map((w) => [w, false]), ...f.italic.map((w) => [w, true])]; };
const sampleStyle = (fam, w, it) => `font-family:${esc(fam)};font-weight:${w};font-style:${it ? 'italic' : 'normal'};font-synthesis:none`;

function libraryPane() {
  const built = Object.entries(BUILTIN_FONTS).map(([k, f]) => `<article class="font-card">
      <header class="flex between"><div><h3 class="h5 mb-0" style="font-family:${f.css}">${esc(f.name)}</h3><p class="small muted">Built in · ${esc(CATS.find(([c]) => c === f.category)?.[1] || f.category)}</p></div><span class="badge info">Always available</span></header>
      <ul class="font-faces">${faceList(k).map(([w, it]) => `<li><span class="small muted">${esc(weightName(w))} ${w}${it ? ' italic' : ''}</span><span class="font-sample" style="${sampleStyle(f.css, w, it)}">${esc(S.sample)}</span></li>`).join('')}</ul></article>`).join('');
  const mine = (S.lib.fonts || []).map((f) => {
    const used = f.usage || [];
    return `<article class="font-card ${f.enabled ? '' : 'is-off'}" data-font="${esc(f.id)}">
      <header class="flex between"><div><h3 class="h5 mb-0" style="font-family:'${esc(f.css_name)}', serif">${esc(f.display_name)}</h3>
        <p class="small muted">Uploaded${f.uploader ? ` by ${esc(f.uploader)}` : ''} · ${esc(CATS.find(([c]) => c === f.category)?.[1] || f.category)}${f.licence_note ? ` · ${esc(f.licence_note)}` : ''}</p></div>
        <span class="badge ${f.enabled ? 'success' : 'warn'}">${f.enabled ? 'On' : 'Switched off'}</span></header>
      <ul class="font-faces">${f.files.map((x) => `<li><span class="small muted">${x.weight[0] === x.weight[1] ? `${esc(weightName(x.weight[0]))} ${x.weight[0]}` : `Variable ${x.weight[0]}–${x.weight[1]}`}${x.style === 'italic' ? ' italic' : ''} · ${esc(x.format.toUpperCase())} · ${Math.round(x.bytes / 1024)} KB${x.checked === 'stated' ? ' · <span title="A WOFF2 file is compressed; this server could not open it, so the weight and style are as chosen at upload">weight as chosen</span>' : ''}</span>
          <span class="font-sample" style="${sampleStyle(`'${f.css_name}'`, x.weight[0] === x.weight[1] ? x.weight[0] : 400, x.style === 'italic')}">${esc(S.sample)}</span>
          ${canManage() && f.files.length > 1 ? `<button type="button" class="link small" data-rm-file="${esc(x.id)}">Remove this face</button>` : ''}</li>`).join('')}</ul>
      <p class="small ${used.length ? '' : 'muted'}">${used.length ? `In use: ${used.map((u) => `${esc(u.where)} (${esc(u.state)})`).join('; ')}` : 'Not used anywhere yet.'}</p>
      <div class="flex wrap-gap">
        ${canUpload() ? '<button type="button" class="btn small ghost" data-add-face>+ Add a weight or italic</button>' : ''}
        ${canManage() ? `<button type="button" class="btn small ghost" data-edit-font>Rename / details</button>
          <button type="button" class="btn small ghost" data-toggle-font>${f.enabled ? 'Switch off' : 'Switch on'}</button>
          <button type="button" class="btn small ghost" data-del-font ${used.length ? 'title="In use: choose another font there first"' : ''}>Remove font</button>` : ''}
      </div></article>`;
  }).join('');
  return `<div class="fonts-lib">
    <div class="flex wrap-gap fonts-sample-bar"><label class="ds-field grow"><span>Preview text</span><input data-sample value="${esc(S.sample)}" maxlength="120"></label>
      <label class="ds-field"><span>Size</span><input type="range" min="14" max="64" value="${S.sampleSize || 24}" data-sample-size></label></div>
    <p class="small muted">Fonts can be WOFF2 (best: smallest), WOFF, TTF or OTF, up to 3 MB each. Each weight and italic is its own file (or one variable file); the website only offers the weights and styles that exist, and never fakes bold or italic. Make sure the font’s licence allows use on a website.</p>
    <h2 class="h5 mt-1">Uploaded fonts</h2>
    <div class="font-grid">${mine || '<p class="muted">No fonts uploaded yet.</p>'}</div>
    <h2 class="h5 mt-2">Built-in fonts</h2>
    <div class="font-grid">${built}</div></div>`;
}

function refresh(lib) {
  S.lib = lib; S.manifest = manifestFrom(lib); loadFaces(); draw();
}

function b64(buf) {
  let s = ''; const bytes = new Uint8Array(buf);
  for (let i = 0; i < bytes.length; i += 0x8000) s += String.fromCharCode.apply(null, bytes.subarray(i, i + 0x8000));
  return btoa(s);
}

/** Upload a new font, or one more face of an existing font (fontId). */
async function uploadDialog(fontId = null) {
  const font = fontId ? S.lib.fonts.find((f) => f.id === fontId) : null;
  const weights = [100, 200, 300, 400, 500, 600, 700, 800, 900];
  let picked = null;   // {name, data, info}
  const p = dialog({
    title: font ? `Add a weight or italic to “${font.display_name}”` : 'Upload a font',
    body: `<div class="field"><label for="ff">Font file (WOFF2, WOFF, TTF or OTF, up to 3 MB)</label><input id="ff" type="file" accept=".woff2,.woff,.ttf,.otf,font/woff2,font/woff,font/ttf,font/otf" data-ffile></div>
      <p class="small" data-finfo></p>
      <p class="font-sample font-preview-box" data-fprev hidden>${esc(S.sample)}</p>
      <div data-fstated hidden class="grid-2">
        <div class="field"><label for="fw">Weight of this file</label><select id="fw" data-fw>${weights.map((w) => `<option value="${w}" ${w === 400 ? 'selected' : ''}>${weightName(w)} (${w})</option>`).join('')}</select></div>
        <div class="field"><label for="fs">Style</label><select id="fs" data-fs><option value="normal">Upright</option><option value="italic">Italic</option></select></div>
        <p class="small muted" style="grid-column:1/-1">A WOFF2 file is compressed, and this server cannot read its weight. Choose the weight and style the font maker gave this file (often in its file name).</p></div>
      ${font ? '' : `<div class="field"><label for="fn">Name shown in the font lists</label><input id="fn" maxlength="80" data-fname></div>
        <div class="field"><label for="fc">Kind of font (sets the fallback while it loads)</label><select id="fc" data-fcat>${CATS.map(([k, l]) => `<option value="${k}">${esc(l)}</option>`).join('')}</select></div>
        <div class="field"><label for="fl">Source and licence (optional)</label><input id="fl" maxlength="300" placeholder="e.g. Google Fonts, SIL Open Font Licence" data-flic></div>`}`,
    actions: [{ label: 'Cancel', value: null, ghost: true }, {
      label: 'Upload',
      validate: (d) => { if (!picked?.info) { $('[data-finfo]', d).textContent = 'Choose a font file first.'; return false; } if (!font && !$('[data-fname]', d).value.trim()) { $('[data-fname]', d).focus(); return false; } return true; },
      collect: (d) => ({ weight: +$('[data-fw]', d).value, style: $('[data-fs]', d).value, display_name: $('[data-fname]', d)?.value.trim(), category: $('[data-fcat]', d)?.value, licence_note: $('[data-flic]', d)?.value.trim() }),
    }],
  });
  const d = $$('dialog.modal').at(-1);
  $('[data-ffile]', d).addEventListener('change', async (e) => {
    const file = e.target.files[0]; picked = null;
    const info = $('[data-finfo]', d); const prev = $('[data-fprev]', d);
    prev.hidden = true; $('[data-fstated]', d).hidden = true;
    if (!file) return;
    if (file.size > (S.lib.max_bytes || 3145728)) { info.textContent = 'This file is larger than 3 MB. Use a WOFF2 version, which is much smaller.'; return; }
    info.textContent = 'Checking the file…';
    try {
      const buf = await file.arrayBuffer();
      const data = b64(buf);
      const r = (await invoke('fonts', { action: 'inspect', file: { name: file.name, data } })).file;
      picked = { name: file.name, data, info: r };
      const face = r.checked === 'file' ? `${r.variable ? `variable weight ${r.weight[0]}–${r.weight[1]}` : `${weightName(r.weight[0])} (${r.weight[0]})`}${r.italic ? ', italic' : ', upright'}` : null;
      info.innerHTML = `${esc(r.format.toUpperCase())} font, ${Math.round(r.bytes / 1024)} KB${r.family ? ` · family “${esc(r.family)}”` : ''}${face ? ` · <strong>${esc(face)}</strong> (read from the file)` : ''}`;
      if (r.checked !== 'file') $('[data-fstated]', d).hidden = false;
      const nameBox = $('[data-fname]', d); if (nameBox && !nameBox.value && r.family) nameBox.value = r.family;
      try {
        const ff = new FontFace('crdc-upload-preview', buf, r.checked === 'file' ? { weight: r.variable ? `${r.weight[0]} ${r.weight[1]}` : String(r.weight[0]), style: r.italic ? 'italic' : 'normal' } : {});
        await ff.load(); document.fonts.add(ff);
        prev.style.fontFamily = 'crdc-upload-preview'; prev.hidden = false;
      } catch { info.insertAdjacentHTML('beforeend', '<br><span class="muted">This browser could not show a preview of the file.</span>'); }
    } catch (err) { info.textContent = err.message; }
  });
  const ans = await p;
  if (!ans || !picked) return;
  const body = { action: 'upload', file: { name: picked.name, data: picked.data } };
  if (font) body.font_id = font.id; else Object.assign(body, { display_name: ans.display_name, category: ans.category, licence_note: ans.licence_note });
  if (picked.info.checked !== 'file') Object.assign(body, { weight: ans.weight, style: ans.style });
  const r = await invoke('fonts', body);
  toast(r.note || 'Font uploaded.', 'success');
  refresh(r);
}

async function editFont(f) {
  const ans = await dialog({
    title: `Details of “${f.display_name}”`,
    body: `<div class="field"><label for="en">Name shown in the font lists</label><input id="en" maxlength="80" value="${esc(f.display_name)}" data-en></div>
      <div class="field"><label for="ec">Kind of font</label><select id="ec" data-ec>${CATS.map(([k, l]) => `<option value="${k}" ${k === f.category ? 'selected' : ''}>${esc(l)}</option>`).join('')}</select></div>
      <div class="field"><label for="el">Source and licence</label><input id="el" maxlength="300" value="${esc(f.licence_note || '')}" data-el></div>`,
    actions: [{ label: 'Cancel', value: null, ghost: true }, { label: 'Save', collect: (d) => ({ display_name: $('[data-en]', d).value, category: $('[data-ec]', d).value, licence_note: $('[data-el]', d).value }) }],
  });
  if (!ans) return;
  refresh(await invoke('fonts', { action: 'update', id: f.id, ...ans }));
  toast('Saved.', 'success');
}

async function toggleFont(f) {
  try {
    refresh(await invoke('fonts', { action: 'update', id: f.id, enabled: !f.enabled }));
    toast(f.enabled ? 'Switched off.' : 'Switched on.', 'success');
  } catch (err) {
    if (err.code !== 'FONT_IN_USE' && !/in use/.test(err.message)) throw err;
    if (!(await confirmDialog('Switch off a font that is in use?', err.message, 'Switch off'))) return;
    refresh(await invoke('fonts', { action: 'update', id: f.id, enabled: false, confirm: true }));
    toast('Switched off. Those places now show the fallback font.', 'success');
  }
}

// =========================================================== typography --
function typoShell() {
  return `<div class="studio">
    <div class="studio-bar">
      <label class="small">Set type for <select data-tpage>${PAGES.map(([k, l]) => `<option value="${k}" ${k === S.page ? 'selected' : ''}>${esc(l)}</option>`).join('')}</select></label>
      <div class="seg" role="group" aria-label="Device">${Object.entries(DEVICES).map(([k, [, l]]) => `<button type="button" data-tdev="${k}">${l}</button>`).join('')}</div>
      <div class="seg" role="group" aria-label="Undo"><button type="button" data-tundo>Undo</button><button type="button" data-tredo>Redo</button></div>
      <span class="small muted" data-tstate></span><span class="studio-grow"></span>
      ${ctx.isAdmin() ? '<button type="button" class="btn small ghost" data-thistory>Version history</button>' : ''}
      <span class="flex" data-tactions></span>
    </div>
    <div data-tbanner></div>
    <div class="studio-body">
      <aside class="studio-panel"><div class="studio-pane" data-tpane></div></aside>
      <div class="studio-stage" data-tstage><div class="studio-device" data-tbox><iframe title="Typography preview" data-tframe src="${url(pageFile(S.page))}?typo-preview=1"></iframe></div></div>
    </div></div>`;
}

/** The roles being edited: the whole website, or the chosen page (created only when something is set). */
const roles = (create = false) => (!S.page ? S.work.roles : create ? (S.work.pages[S.page] ||= { roles: {} }).roles : S.work.pages[S.page]?.roles || {});

function typoDraw() {
  $$('[data-tdev]').forEach((b) => b.setAttribute('aria-pressed', String(b.dataset.tdev === S.device)));
  $('[data-tpane]').innerHTML = rolesPane();
  typoBanner(); typoActions(); tstate(); fit();
}

function typoBanner() {
  const b = $('[data-tbanner]'); if (!b) return;
  const parts = [];
  if (S.reviewing) parts.push(`<div class="draft-bar is-${esc(S.reviewing.status)}">${statusPill(S.reviewing.status)} <span class="small">Submitted by ${esc(S.reviewing.author_name || 'a staff member')}. Correct it here if needed, then approve and publish, or ask for corrections.</span>${S.reviewing.author_comment ? `<p class="draft-feedback"><strong>Note:</strong> ${esc(S.reviewing.author_comment)}</p>` : ''}</div>`);
  else if (usesDrafts() && ctx.can('fonts.typography')) parts.push(draftBar(S.rev));
  if (S.restoredLocal) parts.push('<p class="notice info small">Your unsaved changes from earlier were kept in this browser and are shown. <button type="button" class="link" data-tdrop>Discard them</button></p>');
  if (!canTypo() && !S.reviewing) parts.push('<p class="notice info small">You can look at the typography. Changing it needs “Fonts & Typography: change the website typography” from the administrator.</p>');
  b.innerHTML = parts.join('');
}

function typoActions() {
  const box = $('[data-tactions]'); if (!box) return;
  if (S.reviewing) box.innerHTML = '<button type="button" class="btn small ghost" data-trv-changes>Ask for corrections</button><button type="button" class="btn small gold" data-trv-approve>Approve & publish</button>';
  else if (!canTypo()) box.innerHTML = '';
  else if (ctx.isAdmin()) box.innerHTML = '<button type="button" class="btn small ghost" data-treset>Back to live</button><button type="button" class="btn small gold" data-tpublish>Publish</button>';
  else {
    box.innerHTML = `<div class="flex draft-actions" data-tdraftbox>${S.rev?.status === 'pending' ? '' : '<button type="button" class="btn small ghost" data-tsave>Save draft</button>'}${draftButtons(S.rev)}</div>`;
    const save = wireDraft($('[data-tdraftbox]'), {
      getRev: () => S.rev, setRev: (r) => { S.rev = r; }, collect: async () => S.work, base: { kind: 'site_settings', op: 'update', target_id: KEY },
      done: async () => { S.rev = await openDraft('site_settings', KEY).catch(() => null); localStorage.removeItem(LOCAL); S.restoredLocal = false; typoDraw(); },
    });
    $('[data-tsave]')?.addEventListener('click', async () => {
      try { await save(); localStorage.removeItem(LOCAL); S.restoredLocal = false; toast('Draft saved. The website does not change until the administrator approves it.', 'success'); typoDraw(); } catch (err) { showError(err); }
    });
  }
}

const dirty = () => !same(S.work, S.rev?.data ? normal(S.rev.data) : S.live);
function tstate() {
  const el = $('[data-tstate]'); if (!el) return;
  el.textContent = S.reviewing ? 'Reviewing a submitted change' : dirty() ? (ctx.isAdmin() ? 'Unpublished changes (kept in this browser)' : 'Unsaved changes (kept in this browser)') : 'Same as the live website';
  $('[data-tundo]').disabled = S.undo.length < 2; $('[data-tredo]').disabled = !S.redo.length;
}

function fit() {
  const stage = $('[data-tstage]'); const box = $('[data-tbox]'); if (!stage || !box) return;
  const [w] = DEVICES[S.device];
  const pad = getComputedStyle(stage); const px = (side) => parseFloat(pad[`padding${side}`]) || 0;
  const k = Math.min(1, (stage.clientWidth - px('Left') - px('Right')) / w);
  box.style.width = `${w}px`; box.style.height = `${(stage.clientHeight - px('Top') - px('Bottom')) / k}px`; box.style.transform = `scale(${k})`;
  stage.dataset.scale = k.toFixed(2);
}

function push() {
  const f = $('[data-tframe]'); if (!S.frameReady || !f?.contentWindow) return;
  f.contentWindow.postMessage({ type: 'crdc-typo', typography: S.work, fonts: S.manifest }, location.origin);
}

let timer = null;
function changed(redraw = false) {
  clearTimeout(timer);
  timer = setTimeout(() => {
    const snap = JSON.stringify(S.work);
    if (S.undo.at(-1) !== snap) { S.undo.push(snap); if (S.undo.length > 80) S.undo.shift(); S.redo = []; }
    try { localStorage.setItem(LOCAL, JSON.stringify({ user: ctx.profile?.id, work: S.work, at: Date.now() })); } catch { /* full */ }
    tstate();
  }, 300);
  if (redraw) $('[data-tpane]').innerHTML = rolesPane();
  tstate(); push();
}
function undo(dir) {
  if (dir === 'undo' && S.undo.length < 2) return;
  if (dir === 'redo' && !S.redo.length) return;
  if (dir === 'undo') { S.redo.push(S.undo.pop()); S.work = JSON.parse(S.undo.at(-1)); } else { const x = S.redo.pop(); S.undo.push(x); S.work = JSON.parse(x); }
  typoDraw(); push();
}

function famLabel(key) { return fontChoices(S.manifest).find((c) => c.key === key)?.name || 'A font that is switched off'; }

function rolesPane() {
  const rs = roles(); const dev = DEVICES[S.device][1].toLowerCase();
  const choices = fontChoices(S.manifest);
  const ro = canTypo() ? '' : 'disabled';
  const rows = ROLES.map(([k, label, hint]) => {
    const r = rs[k] || {};
    const fam = r.family || '';
    const fc = fam ? faces(fam, S.manifest) : null;
    const italicOk = !fam || fc.italic.length > 0;
    const wlist = fam ? (r.italic ? fc.italic : fc.normal) : [100, 200, 300, 400, 500, 600, 700, 800, 900];
    const sz = k === 'headings' ? r.scale?.[S.device] : r.size?.[S.device];
    const set = Object.keys(r).length;
    return `<details class="typo-role" data-role="${k}" ${S.open === k ? 'open' : ''}>
      <summary><strong>${esc(label)}</strong> <span class="small muted">${set ? esc([fam ? famLabel(fam) : '', r.weight ? weightName(r.weight) : '', r.italic ? 'italic' : ''].filter(Boolean).join(' · ') || 'changed') : 'as designed'}</span></summary>
      <fieldset class="ds-fields" ${ro}><p class="small muted">${esc(hint)}${S.page ? ` · only on ${esc(PAGES.find(([p]) => p === S.page)?.[1])}` : ''}</p>
      <label class="ds-field"><span>Font</span><select data-r="family"><option value="">As designed</option>${choices.map((c) => `<option value="${esc(c.key)}" ${c.key === fam ? 'selected' : ''}>${esc(c.name)}${c.builtin ? '' : ' (uploaded)'}</option>`).join('')}${fam && !choices.some((c) => c.key === fam) ? `<option value="${esc(fam)}" selected>A font that is switched off</option>` : ''}</select></label>
      ${fam ? `<p class="font-sample small-sample" style="font-family:${esc(fontStack(fam, S.manifest) || 'inherit')};font-weight:${r.weight || 400};font-style:${r.italic ? 'italic' : 'normal'};font-synthesis:none">${esc(S.sample)}</p>` : ''}
      <label class="ds-field"><span>Weight</span><select data-r="weight"><option value="">As designed</option>${wlist.map((w) => `<option value="${w}" ${+r.weight === w ? 'selected' : ''}>${weightName(w)} (${w})</option>`).join('')}</select>
        ${fam ? `<small class="muted">Only the weights this font really has.</small>` : ''}</label>
      <label class="check small"><input type="checkbox" data-r="italic" ${r.italic ? 'checked' : ''} ${italicOk ? '' : 'disabled'}> Italic${italicOk ? '' : ' (this font has no italic)'}</label>
      ${k === 'headings'
        ? range('scale', sz, 0.5, 2, 0.05, '×', `Size on ${dev}`, 1)
        : range('size', sz, 8, k === 'quotes' ? 80 : 48, 1, 'px', `Size on ${dev}`, SIZE_DEF[k])}
      ${range('line', r.line, 0.8, 3, 0.05, '', 'Line height', k === 'headings' ? 1.1 : 1.6)}
      ${range('spacing', r.spacing, -0.1, 0.5, 0.005, 'em', 'Letter spacing', 0)}
      <label class="ds-field"><span>Case</span><select data-r="transform">${[['', 'As designed'], ['none', 'As typed'], ['upper', 'UPPER CASE'], ['lower', 'lower case'], ['title', 'Title Case']].map(([v, l]) => `<option value="${v}" ${(r.transform || '') === v ? 'selected' : ''}>${l}</option>`).join('')}</select></label>
      ${set ? '<button type="button" class="link small" data-rclear>Back to as designed</button>' : ''}
      </fieldset></details>`;
  }).join('');
  return `<p class="small muted">Change one part of the website at a time. Sizes are set for the device chosen above; a size set on a computer is used everywhere until you set the tablet or phone size.</p>
    ${rows}
    <div class="ds-group mt-1"><p class="eyebrow mb-0">Presets</p>
      ${S.work.presets.map((p, i) => `<div class="flex between"><span>${esc(p.name)}</span><span>${canTypo() ? `<button type="button" class="link small" data-papply="${i}">Use</button> · <button type="button" class="link small" data-prm="${i}">Remove</button>` : ''}</span></div>`).join('') || '<p class="small muted">None yet.</p>'}
      ${canTypo() ? '<button type="button" class="btn small ghost" data-psave>Save the whole-website settings as a preset</button>' : ''}
      <p class="small muted">A preset keeps the whole-website type settings, so you can switch between looks. Presets are published with the typography.</p></div>`;
}

function range(k, v, lo, hi, step, unit, label, def) {
  const has = typeof v === 'number';
  return `<div class="ds-range" data-nb-row><span>${esc(label)}</span><input type="range" min="${lo}" max="${hi}" step="${step}" value="${has ? v : def}" data-r="${k}" data-num ${has ? '' : 'data-unset'}>
    ${numBox({ v: has ? v : '', ph: 'default', unit, label })}${has ? `<button type="button" class="link small" data-rdef="${k}">default</button>` : ''}</div>`;
}

function setRole(roleKey, k, v) {
  const rs = roles(true); const r = (rs[roleKey] ||= {});
  if (k === 'size' || k === 'scale') {
    const m = obj(r[k]); if (v === undefined) delete m[S.device]; else m[S.device] = v;
    if (Object.keys(m).length) r[k] = m; else delete r[k];
  } else if (v === undefined || v === '' || v === false) delete r[k]; else r[k] = v;
  // Keep only real faces: a new font or italic choice moves the weight to the nearest real one.
  if (r.family && (k === 'family' || k === 'italic')) {
    const f = faces(r.family, S.manifest);
    if (r.italic && !f.italic.length) delete r.italic;
    const list = r.italic ? f.italic : f.normal;
    if (r.weight && list.length && !list.includes(r.weight)) r.weight = list.reduce((a, b) => (Math.abs(b - r.weight) < Math.abs(a - r.weight) ? b : a));
  }
  if (!Object.keys(r).length) delete rs[roleKey];
  if (S.page && !Object.keys(rs).length) delete S.work.pages[S.page];
}

// ================================================================== wire --
function wire() {
  const root = $('.fonts-admin');
  window.addEventListener('message', (e) => {
    const f = $('[data-tframe]');
    if (e.origin !== location.origin || !f || e.source !== f.contentWindow) return;
    if (e.data?.type === 'crdc-typo-ready') { S.frameReady = true; push(); }
  });
  window.addEventListener('resize', fit);
  root.addEventListener('click', async (e) => {
    const t = e.target;
    try {
      const tab = t.closest('[data-ftab]');
      if (tab) { S.tab = tab.dataset.ftab; if (S.tab === 'library') { S.lib = await invoke('fonts', { action: 'list' }); S.manifest = manifestFrom(S.lib); loadFaces(); } return draw(); }
      // ---- library
      const card = t.closest('[data-font]'); const f = card ? S.lib.fonts.find((x) => x.id === card.dataset.font) : null;
      if (t.closest('[data-add-face]') && f) return uploadDialog(f.id);
      if (t.closest('[data-edit-font]') && f) return editFont(f);
      if (t.closest('[data-toggle-font]') && f) return toggleFont(f);
      if (t.closest('[data-del-font]') && f) {
        if (!(await confirmDialog(`Remove “${f.display_name}”?`, 'Its files are deleted. Fonts in use cannot be removed: the server checks the typography, the homepage design and unpublished drafts first.', 'Remove'))) return;
        refresh(await invoke('fonts', { action: 'delete', id: f.id })); return toast('Font removed.', 'success');
      }
      const rmf = t.closest('[data-rm-file]');
      if (rmf) {
        if (!(await confirmDialog('Remove this weight or style?', 'Places that use it show the nearest weight the font still has.', 'Remove'))) return;
        refresh(await invoke('fonts', { action: 'remove_file', id: rmf.dataset.rmFile })); return toast('Removed.', 'success');
      }
      // ---- typography
      const dev = t.closest('[data-tdev]'); if (dev) { S.device = dev.dataset.tdev; return typoDraw(); }
      if (t.closest('[data-tundo]')) return undo('undo');
      if (t.closest('[data-tredo]')) return undo('redo');
      if (t.closest('[data-thistory]')) return historyPanel('site_settings', KEY, { title: 'Typography: version history', onRestored: () => location.reload() });
      if (t.closest('[data-tdrop]')) { localStorage.removeItem(LOCAL); location.reload(); return; }
      const role = t.closest('[data-role]');
      if (role && t.closest('summary')) { S.open = role.open ? null : role.dataset.role; return; }
      if (role && t.closest('[data-rclear]')) {
        if (!(await confirmDialog('Put this back as designed?', 'Its font, weight, sizes and spacing go back to the website’s own design. You can undo this.', 'Put back'))) return;
        delete roles()[role.dataset.role]; if (S.page && !Object.keys(roles()).length) delete S.work.pages[S.page]; return changed(true);
      }
      const rdef = t.closest('[data-rdef]'); if (rdef && role) { setRole(role.dataset.role, rdef.dataset.rdef, undefined); return changed(true); }
      if (t.closest('[data-psave]')) {
        const ans = await dialog({ title: 'Save as a preset', body: '<div class="field"><label for="pn">Name</label><input id="pn" maxlength="60" data-pn></div>',
          actions: [{ label: 'Cancel', value: null, ghost: true }, { label: 'Save', validate: (d) => !!$('[data-pn]', d).value.trim(), collect: (d) => $('[data-pn]', d).value.trim() }] });
        if (!ans) return;
        if (S.work.presets.length >= 20) return toast('20 presets at most. Remove one first.');
        S.work.presets.push({ name: ans, roles: clone(S.work.roles) }); return changed(true);
      }
      const pa = t.closest('[data-papply]');
      if (pa) {
        const p = S.work.presets[+pa.dataset.papply];
        if (!(await confirmDialog(`Use the preset “${p.name}”?`, 'The whole-website type settings are replaced by the preset (page settings stay). You can undo this, and nothing is published until you publish.', 'Use preset'))) return;
        S.work.roles = clone(p.roles || {}); return changed(true);
      }
      const prm = t.closest('[data-prm]');
      if (prm) { if (!(await confirmDialog('Remove this preset?', 'You can undo this until you leave the page.', 'Remove'))) return; S.work.presets.splice(+prm.dataset.prm, 1); return changed(true); }
      if (t.closest('[data-tpublish]')) {
        if (!dirty()) return toast('Nothing to publish: this is already the live typography.');
        if (!(await confirmDialog('Publish this typography?', 'Every page of the website changes at once. The current settings stay in the version history, so you can restore them.', 'Publish'))) return;
        await saveSetting(KEY, S.work);
        S.live = normal(await getSettingFresh());
        S.work = clone(S.live); localStorage.removeItem(LOCAL); S.restoredLocal = false;
        toast('Published.', 'success'); return typoDraw();
      }
      if (t.closest('[data-treset]')) {
        if (!dirty()) return toast('This is already the live typography.');
        if (!(await confirmDialog('Go back to the live typography?', 'Your unpublished changes are thrown away.', 'Go back'))) return;
        S.work = clone(S.live); localStorage.removeItem(LOCAL); S.restoredLocal = false; changed(); return typoDraw();
      }
      if (t.closest('[data-trv-approve]')) {
        if (!(await confirmDialog('Approve and publish this typography?', 'Every page changes for every visitor. The current settings stay in the version history.', 'Approve & publish'))) return;
        await review('approve', { id: S.reviewing.id, data: S.work });
        toast('Approved and published.', 'success'); location.href = url('admin/approvals.html'); return;
      }
      if (t.closest('[data-trv-changes]')) {
        const ans = await dialog({ title: 'Ask for corrections', body: '<div class="field"><label for="fb">What should be changed?</label><textarea id="fb" rows="4" data-fb></textarea></div>',
          actions: [{ label: 'Cancel', value: null, ghost: true }, { label: 'Send', collect: (d) => ({ fb: d.querySelector('[data-fb]').value.trim() }) }] });
        if (!ans) return;
        await review('changes', { id: S.reviewing.id, feedback: ans.fb });
        toast('Sent back for corrections.', 'success'); location.href = url('admin/approvals.html');
      }
    } catch (err) { showError(err); }
  });
  root.addEventListener('click', (e) => { if (e.target.closest('[data-upload-new]')) uploadDialog().catch(showError); });
  document.addEventListener('click', (e) => { if (e.target.closest('[data-upload-new]') && !root.contains(e.target)) uploadDialog().catch(showError); });
  root.addEventListener('input', (e) => {
    const el = e.target;
    if (el.matches('[data-sample]')) { S.sample = el.value || SAMPLE; $$('.font-sample', root).forEach((x) => { x.textContent = S.sample; }); return; }
    if (el.matches('[data-sample-size]')) { S.sampleSize = +el.value; root.style.setProperty('--font-sample-size', `${el.value}px`); return; }
    const role = el.closest('[data-role]'); const k = el.dataset.r; if (!role || !k || !canTypo()) return;
    let v;
    if (el.type === 'checkbox') v = el.checked || undefined;
    else if (el.dataset.num !== undefined) { v = +el.value; el.removeAttribute('data-unset'); }
    else if (k === 'weight') v = el.value ? +el.value : undefined;
    else v = el.value || undefined;
    setRole(role.dataset.role, k, v);
    changed(el.tagName === 'SELECT' || el.type === 'checkbox');
  });
  root.addEventListener('change', (e) => {
    if (e.target.matches('[data-tpage]')) { S.page = e.target.value; draw(); return; }
    if (e.target.dataset.num !== undefined && e.target.closest('[data-role]')) $('[data-tpane]').innerHTML = rolesPane();
  });
  document.addEventListener('keydown', (e) => {
    if (S.tab !== 'typography' || !(e.ctrlKey || e.metaKey) || e.key.toLowerCase() !== 'z' || e.target.closest('input, textarea')) return;
    e.preventDefault(); undo(e.shiftKey ? 'redo' : 'undo');
  });
  window.addEventListener('beforeunload', (e) => { if (S.work && dirty() && canTypo()) { e.preventDefault(); e.returnValue = ''; } });
}

/** The published value as the server cleaned it (weights moved to real ones). */
async function getSettingFresh() {
  const { supabase } = await import('../database.js');
  const db = await supabase();
  const { data } = await db.from('site_settings').select('value').eq('key', KEY).maybeSingle();
  return data?.value || {};
}

export { typographyCss };
