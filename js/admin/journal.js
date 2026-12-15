// FILE #720 · Daily Journal: entries list and block editor (images, videos, text in any order) · see docs/FILE-MAP.md
/* ==========================================================================
   CRDC Admin — Daily Journal

   An entry is a sequence of blocks (text, heading, image, side-by-side,
   gallery, video, embedded video, quote, link) arranged in any order, plus
   its date, intro, category, tags, featured image, contributor and place.

   Permissions (Settings → Roles & permissions → Daily Journal): view, create,
   edit own, edit all, upload images, upload videos, delete own drafts,
   manage categories, submit for approval. Staff never publish: their entry is
   a draft until the administrator approves it (api/lib/Review.php), and a
   preferred publication time they give is used when it is approved.
   Every image and video goes through the CRDC Creative Editor first.
   ========================================================================== */
import { $, $$, esc, url, fmtDate, statusBadge, confirmDialog, dialog, toast, showError, bindLightbox } from '../components.js';
import { must, getSetting, saveSetting } from '../database.js';
import { ctx, area, setActions } from './shell.js';
import { slugify } from './ui.js';
import { drafts, review, usesDrafts, openDraft, revisionFromUrl, draftBar, draftButtons, wireDraft, requestDelete, historyPanel, statusPill } from './review.js';
import { toolbarHTML, writeCommand } from '../editor/writing.js';
import { pickAndUpload, editExisting, canMedia } from '../editor/media.js';
import { blocksHTML, entryBody, entryDay, entryMedia } from '../journal-view.js';
import { enhanceVideos } from '../editor/videoplay.js';

const DEFAULT_CATS = ['Studio notes', 'Experiments', 'Research notes', 'Ideas', 'Memories', 'Travel', 'Institutional developments', 'Artwork progress', 'Announcements'];
const BLOCKS = [
  ['text', 'Text'], ['heading', 'Heading'], ['image', 'Image'], ['pair', 'Side by side'], ['gallery', 'Gallery'],
  ['video', 'Video'], ['embed', 'YouTube / Vimeo'], ['quote', 'Quote'], ['link', 'Link'],
];
const SIZES = [['full', 'Full width'], ['wide', 'Wide'], ['contained', 'Text width']];

const can = (a) => ctx.isAdmin() || ctx.can(`journal.${a}`);
const mayEdit = (r) => can('edit_all') || (can('edit_own') && r.author_id === ctx.profile.id);
const mayImages = () => can('upload_images') || can('upload_videos');
const mayVideos = () => can('upload_videos');
const today = () => new Date(Date.now() - new Date().getTimezoneOffset() * 6e4).toISOString().slice(0, 10);
const toLocal = (iso) => { if (!iso) return ''; const d = new Date(iso); return new Date(d.getTime() - d.getTimezoneOffset() * 6e4).toISOString().slice(0, 16); };

let rows = []; let mine = []; let cats = DEFAULT_CATS;

async function load() {
  let q = ctx.db.from('entries').select('id,slug,title,category,status,publish_at,updated_at,author_id,cover,data,summary,gallery').eq('collection', 'journal');
  if (!can('view') && !can('edit_all')) q = q.eq('author_id', ctx.profile.id);
  rows = must(await q.order('publish_at', { ascending: false, nullsFirst: true }));
  mine = usesDrafts() ? (await drafts('mine', { kind: 'entries' })).filter((r) => r.section === 'journal' || r.data?.collection === 'journal') : [];
  const s = await getSetting('journal').catch(() => ({}));
  cats = Array.isArray(s?.categories) && s.categories.length ? s.categories : DEFAULT_CATS;
}

/* ================================================================ list == */
function listView(filter = {}) {
  const pending = new Map(mine.filter((r) => r.target_id).map((r) => [r.target_id, r]));
  const live = (r) => (r.status === 'scheduled' && r.publish_at && new Date(r.publish_at) <= new Date() ? 'published' : r.status);
  const f = rows.filter((r) => (!filter.tab || (filter.tab === 'scheduled' ? live(r) === 'scheduled' : filter.tab === 'published' ? live(r) === 'published' : !['published', 'scheduled'].includes(live(r))))
    && (!filter.cat || r.category === filter.cat) && (!filter.q || `${r.title} ${r.summary || ''}`.toLowerCase().includes(filter.q)));
  $('[data-mine]').innerHTML = mine.length ? `<div class="card mine-drafts"><h3 class="h5">My drafts & submissions</h3>
    <div class="je-cards">${mine.map((r) => `<button class="je-card" data-rev="${r.id}">${r.data?.cover ? `<img src="${esc(url(r.data.cover))}" alt="">` : '<span class="je-noimg">No image</span>'}
      <span><strong>${esc(r.title || r.data?.title || 'Untitled')}</strong><br>${statusPill(r.status)}${r.admin_feedback && r.status === 'changes_requested' ? `<br><small>${esc(r.admin_feedback)}</small>` : ''}
      <small class="muted">${r.op === 'create' ? 'New entry' : r.op === 'delete' ? 'Removal request' : 'Changes to a published entry'} · ${esc(fmtDate(r.updated_at, { dateStyle: 'medium', timeStyle: 'short' }))}</small></span></button>`).join('')}</div></div>` : '';
  $('[data-list]').innerHTML = f.length ? `<div class="je-cards">${f.map((r) => {
    const m = entryMedia(r); const cover = r.cover || m.find((x) => x.kind === 'image')?.src;
    return `<div class="je-card"><button class="je-open" data-edit="${r.id}">${cover ? `<img src="${esc(url(cover))}" alt="">` : '<span class="je-noimg">No image</span>'}</button>
      <span><button class="link strong" data-edit="${r.id}">${esc(r.title)}</button><br>
        <small class="muted">${esc(fmtDate(entryDay(r), { dateStyle: 'medium' }))}${r.category ? ` · ${esc(r.category)}` : ''} · ${m.filter((x) => x.kind === 'image').length} img · ${m.filter((x) => x.kind === 'video').length} video</small><br>
        ${statusBadge(live(r))}${r.status === 'scheduled' && live(r) === 'scheduled' ? ` <small>${esc(fmtDate(r.publish_at, { dateStyle: 'medium', timeStyle: 'short' }))}</small>` : ''}${pending.has(r.id) ? ` ${statusPill(pending.get(r.id).status)}` : ''}
        <span class="je-links">${live(r) === 'published' ? `<a class="small" href="${url('post.html?slug=' + encodeURIComponent(r.slug))}" target="_blank">View</a>` : ''}
          ${ctx.isAdmin() ? `<button class="link small" data-hist="${r.id}">History</button>` : ''}
          ${ctx.isAdmin() ? `<button class="link small danger" data-del="${r.id}">Delete</button>` : r.author_id === ctx.profile.id ? `<button class="link small danger" data-del="${r.id}">Ask to remove</button>` : ''}</span></span></div>`;
  }).join('')}</div>` : '<p class="empty">No entries here yet.</p>';
}

/* ============================================================= editor == */
function blockBody(b, i) {
  const fig = (it, k, path) => `<div class="je-media">${it?.src ? `<img src="${esc(url(it.src))}" alt="">` : '<span class="je-noimg">No image</span>'}
    <div class="je-media-tools">${mayImages() ? `<button type="button" class="link small" data-pick="${path}">${it?.src ? 'Replace' : 'Choose image'}</button>` : ''}
      ${it?.src && canMedia('image') ? `<button type="button" class="link small" data-edit-img="${path}">Edit in Creative Editor</button>` : ''}${k != null ? `<button type="button" class="link small danger" data-rm-item="${path}">Remove</button>` : ''}</div>
    <input data-f="${path}.caption" value="${esc(it?.caption || '')}" placeholder="Caption"><input data-f="${path}.alt" value="${esc(it?.alt || '')}" placeholder="Description for screen readers (alt text)"></div>`;
  switch (b.type) {
    case 'text': return `<div class="rt-area prose" contenteditable="true" data-text="${i}">${b.html || '<p><br></p>'}</div>
      <button type="button" class="link small" data-workspace="${i}">Open in the writing workspace</button>`;
    case 'heading': return `<div class="je-row"><input class="je-h" data-f="${i}.text" value="${esc(b.text || '')}" placeholder="Heading"><select data-f="${i}.level"><option value="2" ${b.level !== 3 ? 'selected' : ''}>Large</option><option value="3" ${b.level === 3 ? 'selected' : ''}>Small</option></select></div>`;
    case 'image': return `${fig(b, null, i)}<label class="small">Size <select data-f="${i}.size">${SIZES.map(([k, l]) => `<option value="${k}" ${(b.size || 'wide') === k ? 'selected' : ''}>${l}</option>`).join('')}</select></label>`;
    case 'pair': return `<div class="je-pair">${[0, 1].map((k) => fig(b.items?.[k], null, `${i}.items.${k}`)).join('')}</div>`;
    case 'gallery': return `<div class="je-gallery">${(b.items || []).map((it, k) => fig(it, k, `${i}.items.${k}`)).join('')}</div>
      <div class="flex">${mayImages() ? `<button type="button" class="btn small ghost" data-add-gallery="${i}">Add images</button>` : ''}<label class="small">Layout <select data-f="${i}.layout"><option value="grid">Grid</option><option value="masonry" ${b.layout === 'masonry' ? 'selected' : ''}>Mosaic</option><option value="strip" ${b.layout === 'strip' ? 'selected' : ''}>Thumbnail strip</option></select></label></div>`;
    case 'video': return `<div class="je-video">${b.src ? `<figure class="rt-video"${b.display ? ` data-display="${esc(b.display)}"` : ''}><video src="${esc(url(b.src))}" controls preload="metadata" playsinline${b.poster ? ` poster="${esc(url(b.poster))}"` : ''}${b.recipe ? ` data-recipe="${esc(JSON.stringify(b.recipe))}"` : ''}></video></figure>` : '<span class="je-noimg">No video</span>'}
      <div class="je-media-tools">${mayVideos() ? `<button type="button" class="link small" data-pick-video="${i}">${b.src ? 'Replace' : 'Choose video'}</button>` : ''}${b.src && canMedia('video') ? `<button type="button" class="link small" data-edit-video="${i}">Edit in Creative Editor</button>` : ''}</div>
      ${b.recipe ? '<p class="small muted">Edits are applied while it plays (trim, crop, colour, speed, title).</p>' : ''}
      <input data-f="${i}.caption" value="${esc(b.caption || '')}" placeholder="Caption">
      <label class="small">Size <select data-f="${i}.size">${SIZES.map(([k, l]) => `<option value="${k}" ${(b.size || 'wide') === k ? 'selected' : ''}>${l}</option>`).join('')}</select></label></div>`;
    case 'embed': return `<input data-f="${i}.url" value="${esc(b.url || '')}" placeholder="YouTube or Vimeo link"><input data-f="${i}.caption" value="${esc(b.caption || '')}" placeholder="Caption">`;
    case 'quote': return `<textarea data-f="${i}.text" rows="3" placeholder="Quotation">${esc(b.text || '')}</textarea><input data-f="${i}.cite" value="${esc(b.cite || '')}" placeholder="Who said it (optional)">`;
    case 'link': return `<input data-f="${i}.url" value="${esc(b.url || '')}" placeholder="https://… or a page such as research.html"><input data-f="${i}.label" value="${esc(b.label || '')}" placeholder="Link text"><input data-f="${i}.note" value="${esc(b.note || '')}" placeholder="Short note (optional)">`;
    default: return '';
  }
}

async function editor(id, rev = null) {
  const staff = usesDrafts();
  const reviewing = !staff && rev;
  let rec = { collection: 'journal', status: 'draft', data: { date: today(), contributor: ctx.profile.full_name || '', blocks: [{ type: 'text', html: '' }] }, tags: [], gallery: [] };
  if (id) rec = must(await ctx.db.from('entries').select('*').eq('id', id).single());
  if (staff && !rev && id) rev = await openDraft('entries', id);
  if (rev?.data) rec = { ...rec, ...structuredClone(rev.data), data: { ...(rec.data || {}), ...(rev.data.data || {}) } };
  rec.data ||= {};
  // Older entries (rich text + gallery) become blocks the first time they are opened.
  if (!rec.data.blocks) rec.data.blocks = [{ type: 'text', html: rec.body || '' }, ...((rec.gallery || []).length ? [{ type: 'gallery', items: rec.gallery.map((g) => (typeof g === 'string' ? { src: g } : g)) }] : [])];
  const blocks = rec.data.blocks;
  const isNew = !id && !rev?.target_id;
  const editable = staff ? (isNew ? can('create') : mayEdit(rec)) && rev?.status !== 'pending' : true;
  const lockCats = staff && !can('categories') && !isNew;
  let current = blocks.length - 1;

  setActions(`<button class="btn small ghost" data-back>← All entries</button>`);
  area().innerHTML = `<div class="je" data-media-section="journal">
    <div class="je-main">
      ${staff ? draftBar(rev) : reviewing ? `<div class="draft-bar">${statusPill(rev.status)} <span class="small">Your corrections are saved as an administrator draft, or published at once with “Approve & publish”.</span></div>` : ''}
      <input class="je-title" data-v="title" value="${esc(rec.title || '')}" placeholder="Title of the day" ${editable ? '' : 'readonly'}>
      <textarea class="je-intro" data-v="summary" rows="2" placeholder="A short introduction" ${editable ? '' : 'readonly'}>${esc(rec.summary || '')}</textarea>
      <div class="rt-bar je-bar" role="toolbar" ${editable ? '' : 'hidden'}>${toolbarHTML({ expand: false })}</div>
      <div class="je-blocks" data-blocks></div>
      <div class="je-add" ${editable ? '' : 'hidden'}><span class="small muted">Add after the selected block:</span>
        ${BLOCKS.filter(([t]) => (['image', 'pair', 'gallery'].includes(t) ? mayImages() : t === 'video' ? mayVideos() : true)).map(([t, l]) => `<button type="button" class="chip" data-add="${t}">+ ${l}</button>`).join('')}</div>
    </div>
    <aside class="je-side">
      <div class="card">
        <label>Date of the entry<input type="date" data-v="data.date" value="${esc(rec.data.date || entryDay(rec) || today())}" ${editable ? '' : 'readonly'}></label>
        <label>Category<select data-v="category" ${editable && !lockCats ? '' : 'disabled'}><option value="">—</option>${[...new Set([...cats, rec.category].filter(Boolean))].map((c) => `<option ${c === rec.category ? 'selected' : ''}>${esc(c)}</option>`).join('')}</select></label>
        <label>Tags<input data-v="tags" value="${esc((rec.tags || []).join(', '))}" placeholder="comma, separated" ${editable && !lockCats ? '' : 'readonly'}></label>
        <label>Author / contributor<input data-v="data.contributor" value="${esc(rec.data.contributor || '')}" ${editable ? '' : 'readonly'}></label>
        <label>Place (optional)<input data-v="data.location" value="${esc(rec.data.location || '')}" placeholder="e.g. Studio, Kolkata" ${editable ? '' : 'readonly'}></label>
        <div class="je-cover"><span class="label">Featured image</span><div data-cover>${rec.cover ? `<img src="${esc(url(rec.cover))}" alt="">` : '<span class="je-noimg">None</span>'}</div>
          ${editable && mayImages() ? '<button type="button" class="link small" data-cover-pick>Choose</button>' : ''}${editable && canMedia('image') ? ' <button type="button" class="link small" data-cover-edit>Edit</button>' : ''}${editable ? ' <button type="button" class="link small" data-cover-rm>Remove</button>' : ''}</div>
        <label>Address on the website<input data-v="slug" value="${esc(rec.slug || '')}" placeholder="made from the title" ${editable ? '' : 'readonly'}></label>
      </div>
      <div class="card">
        <h3 class="h6">Publishing</h3>
        ${staff ? `<p class="small">Status on the website: ${statusBadge(id ? rec.status : 'draft')}</p>
          <label>Preferred publication time (optional)<input type="datetime-local" data-v="data.schedule_at" value="${esc(toLocal(rec.data.schedule_at))}" ${editable ? '' : 'readonly'}></label>
          <p class="small muted">Only the administrator publishes. When your entry is approved it appears at this time (or straight away).</p>`
        : `<label>Status<select data-v="status">${[['draft', 'Draft (not on the website)'], ['scheduled', 'Scheduled'], ['published', 'Published'], ['archived', 'Archived']].map(([k, l]) => `<option value="${k}" ${rec.status === k ? 'selected' : ''}>${l}</option>`).join('')}</select></label>
          <label>Publish at<input type="datetime-local" data-v="publish_at" value="${esc(toLocal(rec.publish_at))}"></label>
          <p class="small muted">Scheduled entries appear automatically at this time.</p>`}
      </div>
      <div class="je-actions">
        <div data-sp-status></div>
        <button type="button" class="btn ghost small" data-preview>Preview</button>
        ${id && rec.status === 'published' ? `<a class="btn ghost small" href="${url('post.html?slug=' + encodeURIComponent(rec.slug))}" target="_blank">View on website</a>` : ''}
        ${!staff && id && !reviewing ? '<button type="button" class="btn ghost small" data-history>Version history</button>' : ''}
        ${editable ? `<button type="button" class="btn small" data-save>${staff ? 'Save draft' : reviewing ? 'Save as admin draft' : 'Save'}</button>` : ''}
        ${staff ? (editable || rev?.status === 'pending' ? draftButtons(rev).replace('data-draft-submit', can('submit') ? 'data-draft-submit' : 'data-draft-submit disabled title="Ask the administrator for the Submit for approval permission"') : '') : ''}
        ${reviewing ? '<button type="button" class="btn small gold" data-approve>Approve & publish</button>' : ''}
      </div>
    </aside></div>`;
  const box = $('.je');
  const drawBlocks = () => {
    $('[data-blocks]', box).innerHTML = blocks.map((b, i) => `<section class="je-block ${i === current ? 'is-current' : ''}" data-i="${i}">
      <header><span class="je-type">${esc(BLOCKS.find(([t]) => t === b.type)?.[1] || b.type)}</span>${editable ? `<span class="je-btools"><button type="button" class="link small" data-up="${i}" ${i ? '' : 'disabled'}>↑</button><button type="button" class="link small" data-down="${i}" ${i < blocks.length - 1 ? '' : 'disabled'}>↓</button><button type="button" class="link small danger" data-rm="${i}">Remove</button></span>` : ''}</header>
      ${blockBody(b, i)}</section>`).join('') || '<p class="empty">Add a block to begin.</p>';
    if (!editable) $$('[data-blocks] input, [data-blocks] textarea, [data-blocks] select', box).forEach((x) => { x.disabled = true; });
    if (!editable) $$('[data-blocks] [contenteditable]', box).forEach((x) => x.setAttribute('contenteditable', 'false'));
    enhanceVideos($('[data-blocks]', box));
  };
  drawBlocks();

  const path = (p) => p.split('.').map((k) => (/^\d+$/.test(k) ? +k : k));
  const setAt = (p, v) => { const ks = path(p); let o = blocks; ks.slice(0, -1).forEach((k, n) => { o[k] ??= typeof ks[n + 1] === 'number' ? [] : {}; o = o[k]; }); o[ks.at(-1)] = v; };
  const getAt = (p) => path(p).reduce((o, k) => (o == null ? o : o[k]), blocks);
  const insert = (b) => { blocks.splice(Math.min(blocks.length, current + 1), 0, b); current = Math.min(blocks.length - 1, current + 1); drawBlocks(); $(`[data-i="${current}"]`, box)?.scrollIntoView({ block: 'center', behavior: 'smooth' }); };
  const asItem = (m) => ({ src: m.url, caption: m.caption || '', alt: m.alt || '', asset: m.asset_id });

  box.addEventListener('focusin', (e) => { const s = e.target.closest('.je-block'); if (s) { current = +s.dataset.i; $$('.je-block', box).forEach((x) => x.classList.toggle('is-current', x === s)); } });
  box.addEventListener('input', (e) => {
    const t = e.target;
    if (t.dataset.text != null) blocks[+t.dataset.text].html = t.innerHTML;
    if (t.dataset.f) setAt(t.dataset.f, t.dataset.f.endsWith('.level') ? +t.value : t.value);
    if (t.dataset.v === 'title') { const s = $('[data-v=slug]', box); if (s && !s.dataset.touched && isNew) s.value = slugify(t.value); }
    if (t.dataset.v === 'slug') t.dataset.touched = '1';
  });
  box.addEventListener('change', async (e) => {
    const t = e.target;
    if (t.dataset.f) setAt(t.dataset.f, t.dataset.f.endsWith('.level') ? +t.value : t.value);
    const sel = t.closest('[data-cmd-select]');
    if (sel) { const ar = $(`[data-text="${current}"]`, box); if (ar) { await writeCommand(ar, sel.dataset.cmdSelect, { value: sel.value }); blocks[current].html = ar.innerHTML; } sel.selectedIndex = 0; }
  });
  const uploader = (accept) => pickAndUpload(accept, { multiple: accept.startsWith('image'), section: 'journal' });

  box.addEventListener('click', async (e) => {
    const b = e.target.closest('button'); if (!b || b.disabled) return;
    const ds = b.dataset;
    try {
      if (ds.cmd) {
        e.preventDefault();
        const ar = $(`[data-text="${current}"]`, box);
        if (!ar) { toast('Click into a text block first.'); return; }
        await writeCommand(ar, ds.cmd, { upload: uploader }); blocks[current].html = ar.innerHTML; return;
      }
      if (ds.add) {
        const t = ds.add;
        if (t === 'image') { const r = await uploader('image/*'); if (r.length === 1) insert({ type: 'image', size: 'wide', ...asItem(r[0]) }); else if (r.length > 1) insert({ type: 'gallery', layout: 'grid', items: r.map(asItem) }); return; }
        if (t === 'pair') { const r = await uploader('image/*'); if (r.length) insert({ type: 'pair', items: r.slice(0, 2).map(asItem) }); return; }
        if (t === 'gallery') { const r = await uploader('image/*'); if (r.length) insert({ type: 'gallery', layout: 'grid', items: r.map(asItem) }); return; }
        if (t === 'video') { const [m] = await pickAndUpload('video/*', { section: 'journal' }); if (m) insert({ type: 'video', size: 'wide', src: m.url, poster: m.poster, recipe: m.recipe, display: m.display, caption: m.caption, asset: m.asset_id }); return; }
        insert(t === 'text' ? { type: 'text', html: '' } : t === 'heading' ? { type: 'heading', text: '', level: 2 } : { type: t });
        return;
      }
      if (ds.up) { const i = +ds.up; [blocks[i - 1], blocks[i]] = [blocks[i], blocks[i - 1]]; current = i - 1; return drawBlocks(); }
      if (ds.down) { const i = +ds.down; [blocks[i + 1], blocks[i]] = [blocks[i], blocks[i + 1]]; current = i + 1; return drawBlocks(); }
      if (ds.rm) { if (blocks[+ds.rm].type !== 'text' || !blocks[+ds.rm].html || await confirmDialog('Remove this block?', 'Its text is removed from the entry.', 'Remove')) { blocks.splice(+ds.rm, 1); current = Math.max(0, Math.min(current, blocks.length - 1)); drawBlocks(); } return; }
      if (ds.pick) { const [m] = await pickAndUpload('image/*', { section: 'journal' }); if (m) { const old = getAt(ds.pick) || {}; setAt(ds.pick, { ...old, ...asItem(m), caption: m.caption || old.caption || '', alt: m.alt || old.alt || '' }); if (/^\d+$/.test(ds.pick)) blocks[+ds.pick].type = 'image'; drawBlocks(); } return; }
      if (ds.editImg) { const it = getAt(ds.editImg); const m = await editExisting(url(it.src), { section: 'journal' }); if (m) { setAt(ds.editImg, { ...it, src: m.url, asset: m.asset_id }); drawBlocks(); } return; }
      if (ds.rmItem) { const ks = path(ds.rmItem); blocks[ks[0]].items.splice(ks[2], 1); return drawBlocks(); }
      if (ds.addGallery) { const r = await uploader('image/*'); blocks[+ds.addGallery].items = [...(blocks[+ds.addGallery].items || []), ...r.map(asItem)]; return drawBlocks(); }
      if (ds.pickVideo) { const [m] = await pickAndUpload('video/*', { section: 'journal' }); if (m) { Object.assign(blocks[+ds.pickVideo], { src: m.url, poster: m.poster, recipe: m.recipe, display: m.display, asset: m.asset_id }); drawBlocks(); } return; }
      if (ds.editVideo) { const v = blocks[+ds.editVideo]; const m = await editExisting(url(v.src), { section: 'journal', kind: 'video', recipe: v.recipe }); if (m) { Object.assign(v, { src: m.url, poster: m.poster || v.poster, recipe: m.recipe, display: m.display || v.display }); drawBlocks(); } return; }
      if (ds.workspace) {
        const { openWriting } = await import('../editor/writing.js');
        const res = await openWriting({ html: blocks[+ds.workspace].html || '', label: 'Daily Journal — writing', upload: uploader, key: `journal|${id || 'new'}|${ds.workspace}` });
        if (res) { blocks[+ds.workspace].html = res.html; drawBlocks(); }
        return;
      }
      if ('coverPick' in ds) { const [m] = await pickAndUpload('image/*', { section: 'journal' }); if (m) { rec.cover = m.url; $('[data-cover]', box).innerHTML = `<img src="${esc(url(m.url))}" alt="">`; } return; }
      if ('coverEdit' in ds) { if (!rec.cover) return; const m = await editExisting(url(rec.cover), { section: 'journal' }); if (m) { rec.cover = m.url; $('[data-cover]', box).innerHTML = `<img src="${esc(url(m.url))}" alt="">`; } return; }
      if ('coverRm' in ds) { rec.cover = null; $('[data-cover]', box).innerHTML = '<span class="je-noimg">None</span>'; return; }
      if ('preview' in ds) return preview(collect(true));
      if ('history' in ds) return historyPanel('entries', id, { title: `History — ${rec.title}`, onRestored: () => editor(id) });
      if ('save' in ds) {
        b.disabled = true;
        try {
          const v = collect();
          if (staff) { const r = await saveDraft(); toast('Draft saved. Submit it when it is ready.', 'success'); history.replaceState(null, '', `?revision=${r.id}`); }
          else if (reviewing) { await review('admin_draft', { id: rev.id, data: v }); toast('Saved as an administrator draft.', 'success'); }
          else {
            v.author_id ??= ctx.profile.id;
            const saved = must(v.id ? await ctx.db.from('entries').update(v).eq('id', v.id).select('id') : await ctx.db.from('entries').insert(v).select('id'));
            if (!saved?.length) throw new Error('Could not save this entry.');
            id = saved[0].id; rec.id = id; history.replaceState(null, '', `?id=${id}`);
            toast(v.status === 'published' ? 'Saved and published.' : 'Saved.', 'success');
          }
        } finally { b.disabled = false; }
        return;
      }
      if ('approve' in ds) {
        await review('approve', { id: rev.id, data: collect() });
        toast('Approved and published.', 'success'); location.href = url('admin/approvals.html');
      }
    } catch (err) { showError(err, $('[data-sp-status]', box)); }
  });

  /** The entry as it will be saved. */
  function collect(loose = false) {
    const val = (k) => $(`[data-v="${k}"]`, box)?.value?.trim() ?? '';
    const v = { ...rec, collection: 'journal', title: val('title'), summary: val('summary') || null, category: val('category') || null,
      tags: val('tags').split(',').map((s) => s.trim()).filter(Boolean), data: { ...rec.data } };
    v.data.date = val('data.date') || today();
    v.data.contributor = val('data.contributor') || null;
    v.data.location = val('data.location') || null;
    // Clean blocks: drop empty ones, keep only what each type uses.
    v.data.blocks = blocks.filter((b) => (b.type === 'text' ? (b.html || '').replace(/<[^>]+>|&nbsp;|\s/g, '') || /<(img|video|iframe|table)/.test(b.html || '') : true))
      .map((b) => ({ ...b, items: b.items ? b.items.filter((it) => it?.src) : undefined }));
    if (!loose) {
      if (!v.title) throw new Error('Give the entry a title.');
      const bad = v.data.blocks.find((b) => ['image', 'video'].includes(b.type) && !b.src);
      if (bad) throw new Error(`A ${bad.type} block has no ${bad.type} yet. Choose one or remove the block.`);
    }
    v.slug = slugify(val('slug') || v.title) || `entry-${Date.now().toString(36)}`;
    v.body = blocksHTML(v.data.blocks);   // the same entry as plain HTML (search, feeds and older pages)
    v.gallery = entryMedia({ data: v.data }).filter((m) => m.kind === 'image').map((m) => ({ src: m.src }));
    if (!v.cover) v.cover = v.gallery[0]?.src || null;
    if (staff) {
      const s = val('data.schedule_at'); v.data.schedule_at = s ? new Date(s).toISOString() : null;
      delete v.status; delete v.publish_at;
    } else {
      v.status = val('status') || 'draft';
      const p = val('publish_at'); v.publish_at = p ? new Date(p).toISOString() : null;
      if (!loose && v.status === 'scheduled' && !v.publish_at) throw new Error('Choose a "Publish at" time for a scheduled entry.');
      if (v.status === 'published' && !v.publish_at) v.publish_at = new Date().toISOString();
    }
    delete v.created_at; delete v.updated_at;
    return v;
  }

  let saveDraft = null;
  if (staff) {
    saveDraft = wireDraft(box, { getRev: () => rev, setRev: (r) => { rev = r; }, collect: () => collect(), base: isNew ? { kind: 'entries', op: 'create' } : { kind: 'entries', target_id: id },
      done: () => { history.replaceState(null, '', location.pathname); render(); } });
  }
  $('[data-back]').onclick = async () => { history.replaceState(null, '', location.pathname); await render(); };
}

/** How the entry will look on the website. */
function preview(v) {
  const body = `<div class="journal-preview"><p class="eyebrow">${esc([v.category, fmtDate(v.data.date, { dateStyle: 'full' }), v.data.location].filter(Boolean).join(' · '))}</p>
    <h1>${esc(v.title || 'Untitled')}</h1>${v.summary ? `<p class="lede">${esc(v.summary)}</p>` : ''}${v.cover ? `<img class="journal-preview-cover" src="${esc(url(v.cover))}" alt="">` : ''}
    ${v.data.contributor ? `<p class="journal-byline">By ${esc(v.data.contributor)}</p>` : ''}${entryBody(v)}</div>`;
  const p = dialog({ title: 'Preview — Daily Journal', body, actions: [{ label: 'Close', value: null }] });
  const d = document.querySelector('dialog.modal:last-of-type'); d?.classList.add('modal-wide'); if (d) { bindLightbox(d); enhanceVideos(d); }
  return p;
}

/** Daily Journal categories (administrator, or staff with "Manage categories" — then as a draft for approval). */
async function categories() {
  const list = await dialog({
    title: 'Daily Journal categories', body: `<p class="small muted">One per line. They appear as filters on the Daily Journal page.</p><textarea rows="12" data-cats style="width:100%">${esc(cats.join('\n'))}</textarea>`,
    actions: [{ label: 'Cancel', value: null, ghost: true }, { label: ctx.isAdmin() ? 'Save' : 'Submit for approval', collect: (d) => $('[data-cats]', d).value.split('\n').map((s) => s.trim()).filter(Boolean) }],
  });
  if (!list) return;
  const value = { ...(await getSetting('journal').catch(() => ({}))), categories: [...new Set(list)] };
  if (ctx.isAdmin()) { await saveSetting('journal', value); cats = value.categories; toast('Categories saved.', 'success'); return; }
  const r = (await drafts('save', { kind: 'site_settings', target_id: 'journal', data: value })).revision;
  await drafts('submit', { id: r.id });
  toast('Sent to the administrator for approval.', 'success');
}

export async function render() {
  const params = new URLSearchParams(location.search);
  await load();
  // Opened from Pending approvals / "My drafts" (?revision=), or a direct link (?id= / ?new).
  const fromUrl = await revisionFromUrl();
  if (fromUrl && fromUrl.kind === 'entries') return editor(fromUrl.op === 'create' ? null : fromUrl.target_id, fromUrl);
  if (params.get('id')) return editor(params.get('id'));
  if (params.has('new') && can('create')) return editor(null);

  setActions(`${can('categories') ? '<button class="btn small ghost" data-cats>Categories</button>' : ''}${can('create') ? '<button class="btn small" data-new>New entry</button>' : ''}`);
  area().innerHTML = `<p class="muted">A visual diary of the studio: photographs, films and notes arranged freely. ${usesDrafts() ? 'Your entries are published after the administrator approves them.' : ''}</p>
    <div class="filters mt-1" data-tabs><button class="chip is-active" data-tab="">All</button><button class="chip" data-tab="published">Published</button><button class="chip" data-tab="scheduled">Scheduled</button><button class="chip" data-tab="draft">Drafts & archived</button></div>
    <div class="flex between mt-1"><input type="search" placeholder="Search entries" data-q class="search-input"><select data-cat><option value="">All categories</option>${cats.map((c) => `<option>${esc(c)}</option>`).join('')}</select></div>
    <div data-mine class="mt-1"></div><div data-list class="mt-1"></div>`;
  const state = { tab: '', q: '', cat: '' };
  const draw = () => listView(state);
  draw();
  $('[data-q]').oninput = (e) => { state.q = e.target.value.trim().toLowerCase(); draw(); };
  $('[data-cat]').onchange = (e) => { state.cat = e.target.value; draw(); };
  document.querySelector('[data-new]')?.addEventListener('click', () => { history.replaceState(null, '', '?new'); editor(null).catch(showError); });
  document.querySelector('[data-cats]')?.addEventListener('click', () => categories().catch(showError));
  area().onclick = async (e) => {
    const t = e.target.closest('[data-tab]'); if (t) { state.tab = t.dataset.tab; $$('[data-tab]').forEach((x) => x.classList.toggle('is-active', x === t)); return draw(); }
    const ed = e.target.closest('[data-edit]'); if (ed) { history.replaceState(null, '', `?id=${ed.dataset.edit}`); return editor(ed.dataset.edit).catch(showError); }
    const rv = e.target.closest('[data-rev]'); if (rv) { const r = mine.find((x) => x.id === rv.dataset.rev); history.replaceState(null, '', `?revision=${r.id}`); return editor(r.op === 'create' ? null : r.target_id, r).catch(showError); }
    const hi = e.target.closest('[data-hist]'); if (hi) return historyPanel('entries', hi.dataset.hist, { onRestored: async () => { await load(); draw(); } }).catch(showError);
    const del = e.target.closest('[data-del]');
    if (del && usesDrafts()) {
      try { if (await requestDelete('entries', del.dataset.del, rows.find((r) => r.id === del.dataset.del)?.title || 'this entry')) { await load(); draw(); } } catch (err) { showError(err); }
      return;
    }
    if (del && await confirmDialog('Delete this entry?', 'It is removed from the website. You can recover it later from Pending approvals → Deleted content.', 'Delete')) {
      try { must(await ctx.db.from('entries').delete().eq('id', del.dataset.del)); toast('Deleted.'); await load(); draw(); } catch (err) { showError(err); }
    }
  };
}
