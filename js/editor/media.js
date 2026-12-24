// FILE #727 · Creative Editor: uploads through the editor into the Media Library, and choosing from it · see docs/FILE-MAP.md
/* ==========================================================================
   Every image or video uploaded in the administration goes through here:

     1. the CRDC Creative Editor opens first (lazy-loaded), so the file can be
        cropped, corrected, trimmed and described before it is used;
     2. the ORIGINAL is uploaded to media/originals/YYYY-MM/… and is never
        changed again;
     3. an edited version, when there is one, is saved as a separate file in
        media/edited/YYYY-MM/… with the recipe of what was done;
     4. both are registered in the Media Library (functions/v1/media), which
        records who uploaded them, for which section, and where they are used.

   Every upload field in the administration offers two ways (pickAndUpload):
   "Upload a new file" or "Choose from the Media Library" (a file already
   there is used as it is, without uploading it again). Progress, errors and
   Retry are shown by js/uploads.js.

   Nothing reaches the public website here: the file is only placed in the
   draft being edited, and the administrator approves the draft.
   ========================================================================== */
import { CONFIG } from '../config.js';
import { supabase, invoke } from '../database.js';
import { ctx } from '../admin/shell.js';
import { esc, toast } from '../components.js';
import { sendFile, trayLine, withRetry } from '../uploads.js';

export const MAX_IMAGE_MB = CONFIG.MAX_UPLOAD_MB;
export const MAX_VIDEO_MB = 150;
const VIDEO_EXT = /\.(mp4|webm|mov|m4v)$/i;

/** May the signed-in person use a Creative Editor tool (image, video, writing, library, upload, delete, export…)? */
export const canMedia = (a) => (host ? !!host.can(a) : ctx.isAdmin() || ctx.can(`media.${a}`));
/**
 * My Gallery (js/mygallery.js) opens the same editor on a person's private pictures: while a host is set, it decides
 * what may be used, and takes and gives the pictures instead of the Media Library.
 *   { can(action), upload(file, onProgress) → source, pick() → source or null }
 */
let host = null;
export const setMediaHost = (h) => { host = h; };
export const mediaHost = () => host;
export const mayUploadVideo = () => ctx.isAdmin() || ctx.can('media.video') || ctx.can('journal.upload_videos');

export const kindOf = (f) => (f.type?.startsWith('video/') || VIDEO_EXT.test(f.name || '') ? 'video' : f.type?.startsWith('image/') ? 'image' : 'document');
const month = () => new Date().toISOString().slice(0, 7);
const stamp = () => `${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 7)}`;
const safe = (n) => String(n || 'file').toLowerCase().replace(/[^a-z0-9._-]+/g, '-').replace(/^-+/, '').slice(-80) || 'file';
const extFor = (mime) => ({ 'image/png': 'png', 'image/jpeg': 'jpg', 'image/webp': 'webp', 'video/webm': 'webm', 'video/mp4': 'mp4' }[mime] || 'bin');

/* --------------------------------------------------------- upload tray -- */
const trayItem = (name) => trayLine(name);
let cssP;
export function loadEditorCss() {
  if (!cssP) cssP = new Promise((res) => {
    const l = document.createElement('link'); l.rel = 'stylesheet'; l.href = new URL('../../css/editor.css', import.meta.url).href;
    l.onload = res; l.onerror = res; document.head.appendChild(l);
  });
  return cssP;
}

/* -------------------------------------------------------------- upload -- */
/** Upload one file to the website files (bucket media) with progress; resolves to its public address. */
export async function putFile(path, blob, onProgress) {
  const db = await supabase();
  const { data: { session } } = await db.auth.getSession();
  if (!session) throw new Error('Please sign in again');
  try { await sendFile({ bucket: CONFIG.MEDIA_BUCKET, path, blob, token: session.access_token, onProgress }); }
  catch (err) {
    if (err.status === 403) err.message = 'You do not have permission to upload this file. Ask the administrator for the "Upload" (and video) permission in Creative Editor & Media Library.';
    throw err;
  }
  return db.storage.from(CONFIG.MEDIA_BUCKET).getPublicUrl(path).data.publicUrl;
}

export const media = (action, body = {}) => invoke('media', { action, ...body });

/** Width/height (and duration) of a picture or video file, for the library. */
export function measure(blob, kind) {
  return new Promise((resolve) => {
    const u = URL.createObjectURL(blob);
    const done = (v) => { URL.revokeObjectURL(u); resolve(v); };
    if (kind === 'image') { const i = new Image(); i.onload = () => done({ width: i.naturalWidth, height: i.naturalHeight }); i.onerror = () => done({}); i.src = u; }
    else if (kind === 'video') { const v = document.createElement('video'); v.preload = 'metadata'; v.muted = true; v.onloadedmetadata = () => done({ width: v.videoWidth, height: v.videoHeight, duration: v.duration }); v.onerror = () => done({}); v.src = u; }
    else done({});
  });
}

async function saveOriginal(file, kind, section, meta, line) {
  const path = `originals/${month()}/${stamp()}-${safe(file.name)}`;
  const url = await putFile(path, file, (p) => line.progress(p * (meta.hasEdit ? 0.6 : 0.95), `Uploading original ${kind}`, p));
  line.progress(meta.hasEdit ? 60 : 95, 'Original uploaded ✓ Adding it to the Media Library…');
  const size = await measure(file, kind);
  const { asset } = await media('register', { path, url, role: 'original', section, name: file.name, title: meta.title, alt: meta.alt, caption: meta.caption, ...size });
  return asset;
}
async function saveDerivative(blob, original, role, section, recipe, meta, line, from = 60) {
  const base = safe((original.name || 'image').replace(/\.[a-z0-9]+$/i, ''));
  const path = `edited/${month()}/${stamp()}-${base}${role === 'edited' ? '' : '-' + role}.${extFor(blob.type)}`;
  const what = role === 'poster' ? 'Uploading cover image' : blob.type.startsWith('video/') ? 'Uploading edited video' : 'Uploading edited image';
  const url = await putFile(path, blob, (p) => line.progress(from + p * (95 - from) / 100, what, p));
  line.progress(95, 'Uploaded ✓ Adding it to the Media Library…');
  const size = await measure(blob, blob.type.startsWith('video/') ? 'video' : 'image');
  const { asset } = await media('register', { path, url, role, section, original_id: original.id, parent_id: meta.parent_id || original.id, recipe, name: original.name, title: meta.title, alt: meta.alt, caption: meta.caption, ...size });
  return asset;
}

function checkFile(f) {
  const kind = kindOf(f);
  if (!canMedia('upload')) throw new Error('You do not have permission to upload media. Ask the administrator for "Upload" in Creative Editor & Media Library.');
  if (kind === 'video' && !mayUploadVideo()) throw new Error('You do not have permission to upload videos.');
  const max = kind === 'video' ? MAX_VIDEO_MB : MAX_IMAGE_MB;
  if (f.size > max * 1024 * 1024) throw new Error(`${f.name} is larger than ${max} MB`);
  return kind;
}

/**
 * Upload files through the Creative Editor.
 *   files    File[] chosen by the person
 *   section  where they will be used (journal, content, research, artworks, …) — shown in the Media Library
 *   editor   false to skip the editor (documents, or a person without editing permission)
 * Resolves to [{ url, kind, asset_id, original_id, original_url, edited, recipe, poster, display, caption, alt, title, width, height }]
 * — an empty list when the person cancels: then NOTHING was uploaded.
 */
export async function uploadMedia(files, { section = '', editor = true } = {}) {
  files = [...(files || [])].filter(Boolean);
  if (!files.length) return [];
  files.forEach(checkFile);
  const items = files.map((file) => ({ file, kind: kindOf(file), name: file.name }));
  const editable = items.filter((it) => (it.kind === 'image' && canMedia('image')) || (it.kind === 'video' && canMedia('video')));
  let decisions = items.map(() => ({ edited: false }));
  if (editor && editable.length) {
    const { openMediaEditor } = await import('./editor.js');
    const res = await openMediaEditor(items, { section });
    if (!res) return [];   // cancelled before anything was saved
    decisions = res;
  }
  const out = [];
  for (let i = 0; i < items.length; i++) {
    const it = items[i]; const d = decisions[i] || {};
    const line = trayItem(it.name);
    try {
      const meta = { title: d.title, alt: d.alt, caption: d.caption, hasEdit: !!(d.blob || d.poster) };
      const original = await withRetry(line, () => saveOriginal(it.file, it.kind, section, meta, line));
      let edited = null; let poster = null;
      if (d.blob) edited = await withRetry(line, () => saveDerivative(d.blob, original, 'edited', section, d.recipe, meta, line, d.poster ? 50 : 60));
      if (d.poster) poster = await withRetry(line, () => saveDerivative(d.poster, original, 'poster', section, null, meta, line, 80));
      if (it.kind === 'video' && d.render === 'server' && d.recipe) {
        media('render', { id: original.id, recipe: d.recipe }).then(() => toast('The edited video is being prepared on the server. It appears in the Media Library when ready.')).catch(() => {});
      }
      line.done(edited ? 'Upload complete ✓ Original and edited version saved' : 'Upload complete ✓ Saved in the Media Library');
      out.push(result(original, edited, poster, d, it.kind));
    } catch (e) { if (!e.cancelled) line.fail(e.message); throw e; }
  }
  return out;
}

function result(original, edited, poster, d, kind) {
  const use = edited || original;
  return {
    url: use.url, kind, asset_id: use.id, original_id: original.id, original_url: original.url, edited: !!edited,
    recipe: kind === 'video' && !edited ? (d.recipe || null) : null,   // video edits not rendered yet are applied when the video plays
    poster: poster?.url || null, display: d.display || null, caption: d.caption || '', alt: d.alt || '', title: d.title || '',
    width: use.width, height: use.height,
  };
}

/** Choose files with the system picker. */
export function chooseFiles(accept, multiple = false) {
  return new Promise((resolve) => {
    const i = document.createElement('input'); i.type = 'file'; i.accept = accept || ''; i.multiple = multiple;
    i.onchange = () => resolve([...i.files]); i.click();
  });
}

/**
 * The upload buttons of every admin form: "Upload a new file" or "Choose from the Media Library".
 * Resolves to the same list either way (see uploadMedia); a file chosen from the library is used without uploading it again.
 */
export async function pickAndUpload(accept, { multiple = false, section = '' } = {}) {
  let how = 'upload';
  const own = !!ctx.access?.my_gallery?.gallery && /^image\//.test(accept || '');   // an artist collaborator's own pictures
  if (canMedia('library') || own) how = await askSource(accept, multiple, own);
  if (how === 'gallery') {
    const { pickFromGallery } = await import('../mygallery.js');
    return (await pickFromGallery('draft', { multiple })).map((r) => ({ url: r.url, kind: 'image', asset_id: r.asset_id, original_id: r.asset_id, original_url: null, edited: false, recipe: null,
      poster: null, display: null, caption: r.caption || '', alt: r.alt || '', title: r.title || '', width: r.width, height: r.height, from_library: true }));
  }
  if (how === 'library') {
    const picked = await chooseFromLibrary({ accept, multiple });
    if (picked !== 'upload') return picked || [];
  }
  if (how === null) return [];
  const files = await chooseFiles(accept, multiple);
  return files.length ? uploadMedia(files, { section }) : [];
}

const kindFor = (accept) => (/^image\//.test(accept || '') ? 'image' : /^video\//.test(accept || '') ? 'video' : '');
const KIND_WORD = { image: 'picture', video: 'video', '': 'file' };

/** Small question: upload a new file, or choose one already in the Media Library? Resolves 'upload', 'library' or null. */
function askSource(accept, multiple, own = false) {
  return loadUploadCss().then(() => new Promise((resolve) => {
    const w = KIND_WORD[kindFor(accept)] + (multiple ? 's' : '');
    const dl = document.createElement('dialog'); dl.className = 'ml-src';
    dl.innerHTML = `<p>Add ${w}</p><div>
      ${canMedia('upload') || !own ? '<button type="button" data-src="upload">⤒ Upload a new file<small>From this computer, tablet or phone</small></button>' : ''}
      ${own ? '<button type="button" data-src="gallery">▣ My Gallery<small>Your own pictures, with the changes you made in the image editor</small></button>' : ''}
      ${canMedia('library') ? '<button type="button" data-src="library">▦ Choose from the Media Library<small>Use a file that is already uploaded, without uploading it again</small></button>' : ''}
      <button type="button" data-src="cancel">Cancel</button></div>`;
    (([...document.querySelectorAll('dialog[open]')].pop()) || document.body).appendChild(dl);
    const done = (v) => { dl.close(); dl.remove(); resolve(v); };
    dl.addEventListener('click', (e) => { const b = e.target.closest('[data-src]'); if (b) done(b.dataset.src === 'cancel' ? null : b.dataset.src); });
    dl.addEventListener('cancel', (e) => { e.preventDefault(); done(null); });
    dl.showModal();
  }));
}
function loadUploadCss() {
  if (!loadUploadCss.p) loadUploadCss.p = new Promise((res) => {
    const l = document.createElement('link'); l.rel = 'stylesheet'; l.href = new URL('../../css/uploads.css', import.meta.url).href;
    l.onload = res; l.onerror = res; document.head.appendChild(l);
  });
  return loadUploadCss.p;
}

/**
 * Choose files already in the Media Library: previews, search, filters by type and section.
 *   accept    'image/*', 'video/*' or '' (any file)
 * Resolves to a list shaped like uploadMedia's result, null when closed, or 'upload' when the person
 * prefers to upload a new file instead. Only people with "Media Library" permission see the library (checked by the server too).
 */
export async function chooseFromLibrary({ accept = '', multiple = false } = {}) {
  if (!canMedia('library')) throw new Error('You do not have permission to open the Media Library.');
  await loadUploadCss();
  const fixed = kindFor(accept);
  return new Promise((resolve) => {
    const dl = document.createElement('dialog'); dl.className = 'ml-pick';
    dl.innerHTML = `<header><strong>Choose from the Media Library</strong><button type="button" data-ml="upload">⤒ Upload a new file instead</button><button type="button" data-ml="close" aria-label="Close">✕</button></header>
      <div class="ml-filters"><input type="search" data-mlq placeholder="Search by name, title, caption…" aria-label="Search the Media Library">
        <select data-mlkind aria-label="Type" ${fixed ? 'disabled' : ''}><option value="">All types</option><option value="image">Pictures</option><option value="video">Videos</option><option value="document">Documents</option><option value="audio">Audio</option></select>
        <select data-mlsec aria-label="Section"><option value="">All sections</option></select>
        <select data-mlver aria-label="Versions"><option value="">Originals and edited versions</option><option value="original">Originals only</option></select></div>
      <div class="ml-grid" data-mlgrid><p class="ml-empty">Loading…</p></div>
      <footer><span data-mlcount></span><button type="button" data-ml="close">Cancel</button><button type="button" class="ml-go" data-ml="use" disabled>Use ${multiple ? 'selected files' : 'this file'}</button></footer>`;
    (([...document.querySelectorAll('dialog[open]')].pop()) || document.body).appendChild(dl);
    const $ = (q) => dl.querySelector(q);
    if (fixed) $('[data-mlkind]').value = fixed;
    let list = []; const chosen = new Map(); let timer = 0; let seq = 0;
    const done = (v) => { dl.close(); dl.remove(); resolve(v); };
    const tile = (a) => {
      const ext = (a.path || a.name || '').split('.').pop().slice(0, 5);
      const pic = a.kind === 'image' ? `<img class="ml-thumb" src="${esc(a.url)}" alt="" loading="lazy">`
        : a.kind === 'video' ? `<video class="ml-thumb" src="${esc(a.url)}#t=0.5" muted preload="metadata" playsinline></video>`
          : `<span class="ml-thumb">${esc(ext || a.kind)}</span>`;
      const role = a.role && a.role !== 'original' ? a.role : 'original';
      return `<button type="button" data-id="${esc(a.id)}" aria-pressed="${chosen.has(a.id)}" title="${esc(a.title || a.name || '')}">${pic}<span>${esc(a.title || a.name || ext)}</span><small>${esc(role)}${a.section ? ` · ${esc(a.section)}` : ''}${a.width ? ` · ${a.width}×${a.height}` : ''}</small></button>`;
    };
    const paint = () => {
      const shown = $('[data-mlver]').value === 'original' ? list.filter((a) => !a.original_id) : list;
      $('[data-mlgrid]').innerHTML = shown.map(tile).join('') || '<p class="ml-empty">Nothing matches. Change the search or filters, or upload a new file.</p>';
      $('[data-mlcount]').textContent = `${shown.length} file${shown.length === 1 ? '' : 's'}${chosen.size ? ` · ${chosen.size} selected` : ''}`;
      $('[data-ml=use]').disabled = !chosen.size;
    };
    const load = async () => {
      const my = ++seq;
      try {
        const res = await media('list', { kind: $('[data-mlkind]').value || undefined, q: $('[data-mlq]').value.trim() || undefined, section: $('[data-mlsec]').value || undefined, all_versions: true, limit: 300 });
        if (my !== seq) return;
        list = res.assets || [];
        const sec = $('[data-mlsec]'); if (sec.options.length === 1) (res.sections || []).forEach((x) => sec.add(new Option(x, x)));
        paint();
      } catch (err) { $('[data-mlgrid]').innerHTML = `<p class="ml-empty">${esc(err.message)}</p>`; }
    };
    const use = () => done([...chosen.values()].map((a) => ({
      url: a.url, kind: a.kind, asset_id: a.id, original_id: a.original_id || a.id, original_url: null, edited: a.role === 'edited', recipe: null,
      poster: null, display: null, caption: a.caption || '', alt: a.alt || '', title: a.title || '', width: a.width, height: a.height, from_library: true,
    })));
    dl.addEventListener('click', (e) => {
      const b = e.target.closest('button'); if (!b) return;
      if (b.dataset.ml === 'close') return done(null);
      if (b.dataset.ml === 'upload') return done('upload');
      if (b.dataset.ml === 'use') return use();
      const a = list.find((x) => x.id === b.dataset.id); if (!a) return;
      if (chosen.has(a.id)) chosen.delete(a.id); else { if (!multiple) chosen.clear(); chosen.set(a.id, a); }
      dl.querySelectorAll('.ml-grid [data-id]').forEach((t) => t.setAttribute('aria-pressed', String(chosen.has(t.dataset.id))));   // keep the tiles (double-click = use)
      $('[data-mlcount]').textContent = $('[data-mlcount]').textContent.replace(/ · \d+ selected$/, '') + (chosen.size ? ` · ${chosen.size} selected` : '');
      $('[data-ml=use]').disabled = !chosen.size;
    });
    dl.addEventListener('dblclick', (e) => { const b = e.target.closest('[data-id]'); if (b && !multiple) { const a = list.find((x) => x.id === b.dataset.id); if (a) { chosen.clear(); chosen.set(a.id, a); use(); } } });
    dl.addEventListener('input', (e) => { if (e.target.matches('[data-mlq]')) { clearTimeout(timer); timer = setTimeout(load, 250); } });
    dl.addEventListener('change', (e) => { if (e.target.matches('[data-mlkind],[data-mlsec]')) load(); if (e.target.matches('[data-mlver]')) paint(); });
    dl.addEventListener('cancel', (e) => { e.preventDefault(); done(null); });
    dl.showModal(); $('[data-mlq]').focus();
    load();
  });
}

/* ------------------------------------------------ edit something in use -- */
const storagePath = (u) => {
  const m = /\/storage\/v1\/object\/public\/media\/([^?#]+)/.exec(String(u || ''));
  return m ? decodeURIComponent(m[1]) : null;
};

/**
 * Open the Creative Editor on an image or video that is already used in a form.
 * The original stays exactly as it is; a new edited version is created and returned.
 * Starts again from the true original with the earlier recipe, so edits never pile up.
 */
export async function editExisting(src, { section = '', kind = 'image', recipe = null } = {}) {
  if (!canMedia(kind === 'video' ? 'video' : 'image')) throw new Error(`You do not have permission to use the ${kind} editor.`);
  let asset = null; let original = null; let startRecipe = recipe;
  const path = storagePath(src);
  if (path && /^(originals|edited|\d{4}-\d{2})\//.test(path)) {
    asset = (await media('register', { path, url: src, section })).asset;
    if (asset.original_id) {
      const det = await media('get', { id: asset.original_id });
      original = det.asset;
      if (asset.recipe && !startRecipe && asset.role === 'edited') startRecipe = asset.recipe;
    } else original = asset;
  } else {
    // A file that is part of the website itself (assets/…): keep it, and put a copy in the library as the original.
    const blob = await fetch(src).then((r) => { if (!r.ok) throw new Error('This file could not be opened'); return r.blob(); });
    const file = new File([blob], src.split('/').pop().split('?')[0] || 'image', { type: blob.type });
    const res = await uploadMedia([file], { section, editor: true });
    return res[0] || null;
  }
  const { openMediaEditor } = await import('./editor.js');
  const res = await openMediaEditor([{ src: original.url, kind: original.kind, name: original.name || 'media', recipe: startRecipe, title: asset.title, alt: asset.alt, caption: asset.caption }], { section });
  const d = res?.[0];
  if (!d) return null;
  if (!d.blob && !d.poster && !(kind === 'video' && d.recipe)) return null;   // nothing changed
  const line = trayItem(original.name || 'media');
  try {
    const meta = { title: d.title, alt: d.alt, caption: d.caption, parent_id: asset.id };
    const edited = d.blob ? await withRetry(line, () => saveDerivative(d.blob, original, 'edited', section, d.recipe, meta, line, 0)) : null;
    const poster = d.poster ? await withRetry(line, () => saveDerivative(d.poster, original, 'poster', section, null, meta, line, 50)) : null;
    if (original.kind === 'video' && d.render === 'server' && d.recipe) media('render', { id: original.id, recipe: d.recipe }).catch(() => {});
    line.done('Upload complete ✓ New edited version saved; the original is unchanged');
    return result(original, edited, poster, d, original.kind);
  } catch (e) { if (!e.cancelled) line.fail(e.message); throw e; }
}
