// FILE #727 · Creative Editor: uploads through the editor into the Media Library · see docs/FILE-MAP.md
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

   Nothing reaches the public website here: the file is only placed in the
   draft being edited, and the administrator approves the draft.
   ========================================================================== */
import { CONFIG } from '../config.js';
import { supabase, invoke } from '../database.js';
import { ctx } from '../admin/shell.js';
import { esc, toast } from '../components.js';

export const MAX_IMAGE_MB = CONFIG.MAX_UPLOAD_MB;
export const MAX_VIDEO_MB = 150;
const VIDEO_EXT = /\.(mp4|webm|mov|m4v)$/i;

/** May the signed-in person use a Creative Editor tool (image, video, writing, library, upload, delete, export…)? */
export const canMedia = (a) => ctx.isAdmin() || ctx.can(`media.${a}`);
export const mayUploadVideo = () => ctx.isAdmin() || ctx.can('media.video') || ctx.can('journal.upload_videos');

export const kindOf = (f) => (f.type?.startsWith('video/') || VIDEO_EXT.test(f.name || '') ? 'video' : f.type?.startsWith('image/') ? 'image' : 'document');
const month = () => new Date().toISOString().slice(0, 7);
const stamp = () => `${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 7)}`;
const safe = (n) => String(n || 'file').toLowerCase().replace(/[^a-z0-9._-]+/g, '-').replace(/^-+/, '').slice(-80) || 'file';
const extFor = (mime) => ({ 'image/png': 'png', 'image/jpeg': 'jpg', 'image/webp': 'webp', 'video/webm': 'webm', 'video/mp4': 'mp4' }[mime] || 'bin');

/* --------------------------------------------------------- upload tray -- */
let tray;
function trayItem(name) {
  if (!tray || !document.body.contains(tray)) {
    tray = document.createElement('section'); tray.className = 'up-tray'; tray.setAttribute('aria-live', 'polite');
    tray.innerHTML = '<header><span>Uploads</span><button type="button" aria-label="Close">✕</button></header><div></div>';
    tray.querySelector('button').onclick = () => tray.remove();
    document.body.appendChild(tray);
    loadEditorCss();
  }
  const el = document.createElement('div'); el.className = 'up-item';
  el.innerHTML = `<span>${esc(name)}</span><progress max="100" value="0"></progress><small>Waiting…</small>`;
  tray.lastElementChild.appendChild(el);
  return {
    // p: the whole job (bar); pct: the real upload percentage of the file being sent now (from the browser's upload events).
    progress: (p, note, pct) => { el.querySelector('progress').value = p; el.querySelector('small').textContent = note ? (pct == null ? note : `${note} – ${Math.round(pct)}%`) : `${Math.round(p)}%`; },
    done: (note = 'Upload complete ✓ Saved in the Media Library') => { el.classList.add('done'); el.querySelector('progress').value = 100; el.querySelector('small').textContent = note; setTimeout(() => { el.remove(); if (tray && !tray.lastElementChild.children.length) tray.remove(); }, 4000); },
    fail: (msg) => { el.classList.add('err'); el.querySelector('small').textContent = msg; },
  };
}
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
  const target = `${CONFIG.SUPABASE_URL}/storage/v1/object/${CONFIG.MEDIA_BUCKET}/${path.split('/').map(encodeURIComponent).join('/')}`;
  await new Promise((resolve, reject) => {
    const x = new XMLHttpRequest();
    x.open('POST', target);
    x.setRequestHeader('Authorization', `Bearer ${session.access_token}`);
    x.setRequestHeader('apikey', CONFIG.SUPABASE_ANON_KEY);
    x.setRequestHeader('x-upsert', 'false');
    x.setRequestHeader('Content-Type', blob.type || 'application/octet-stream');
    x.upload.onprogress = (e) => e.lengthComputable && onProgress?.(e.loaded / e.total * 100);
    x.onload = () => {
      if (x.status >= 200 && x.status < 300) return resolve();
      let m = `Upload failed (${x.status})`;
      try { const j = JSON.parse(x.responseText); m = j.message || j.error || m; } catch { /* keep */ }
      if (x.status === 403) m = 'You do not have permission to upload this file. Ask the administrator for the "Upload" (and video) permission in Creative Editor & Media Library.';
      reject(new Error(m));
    };
    x.onerror = () => reject(new Error('The upload was interrupted. Check the connection and try again.'));
    x.send(blob);
  });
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
      const original = await saveOriginal(it.file, it.kind, section, meta, line);
      let edited = null; let poster = null;
      if (d.blob) edited = await saveDerivative(d.blob, original, 'edited', section, d.recipe, meta, line, d.poster ? 50 : 60);
      if (d.poster) poster = await saveDerivative(d.poster, original, 'poster', section, null, meta, line, 80);
      if (it.kind === 'video' && d.render === 'server' && d.recipe) {
        media('render', { id: original.id, recipe: d.recipe }).then(() => toast('The edited video is being prepared on the server. It appears in the Media Library when ready.')).catch(() => {});
      }
      line.done(edited ? 'Upload complete ✓ Original and edited version saved' : 'Upload complete ✓ Saved in the Media Library');
      out.push(result(original, edited, poster, d, it.kind));
    } catch (e) { line.fail(e.message); throw e; }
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

/** Pick and upload in one go (the upload buttons of every admin form). */
export async function pickAndUpload(accept, { multiple = false, section = '' } = {}) {
  const files = await chooseFiles(accept, multiple);
  return files.length ? uploadMedia(files, { section }) : [];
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
    const edited = d.blob ? await saveDerivative(d.blob, original, 'edited', section, d.recipe, meta, line, 0) : null;
    const poster = d.poster ? await saveDerivative(d.poster, original, 'poster', section, null, meta, line, 50) : null;
    if (original.kind === 'video' && d.render === 'server' && d.recipe) media('render', { id: original.id, recipe: d.recipe }).catch(() => {});
    line.done('Upload complete ✓ New edited version saved; the original is unchanged');
    return result(original, edited, poster, d, original.kind);
  } catch (e) { line.fail(e.message); throw e; }
}
