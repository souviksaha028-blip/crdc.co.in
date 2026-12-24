// FILE #562 · My Gallery: private pictures of artist collaborators and students, with the CRDC image editor · see docs/FILE-MAP.md
/* ==========================================================================
   CRDC — My Gallery
     students             customer/gallery.html
     artist collaborators admin/my-gallery.html
   The administrator decides who has the gallery and who has the image editor
   (admin/gallery-access.html); the server checks both again on every request
   (api/lib/MyGallery.php).

   Pictures are private. The original is never changed: the editor (js/editor/)
   saves a new version beside it, and an edited version can be opened again and
   goes on from where it was. To use a picture in a work, pickFromGallery()
   makes a copy for that work; the picture in the gallery stays private.
   ========================================================================== */
import { $, esc, url, fmtDate, toast, showError, dialog, confirmDialog } from './components.js';
import { supabase, invoke } from './database.js';
import { CONFIG } from './config.js';
import { sendFile, trayLine, withRetry } from './uploads.js';

const BUCKET = 'gallery';
const TYPES = { 'image/jpeg': 'jpg', 'image/png': 'png', 'image/webp': 'webp', 'image/gif': 'gif' };
const SCHEME = 'crdc-gallery:';   // how a picture used as a layer is remembered in an edited version: its links change, its id does not
const THUMB = 480;
export const galleryApi = (action, body = {}) => invoke('my-gallery', { action, ...body });
export const mb = (n) => (n >= 1073741824 ? `${(n / 1073741824).toFixed(2)} GB` : n < 1048576 ? `${Math.ceil(n / 1024)} KB` : `${(n / 1048576).toFixed(n < 10485760 ? 1 : 0)} MB`);

let cssP;
function loadCss() {
  if (!cssP) cssP = new Promise((res) => {
    const l = document.createElement('link'); l.rel = 'stylesheet'; l.href = new URL('../css/mygallery.css', import.meta.url).href;
    l.onload = res; l.onerror = res; document.head.appendChild(l);
  });
  return cssP;
}
const src = (link) => (link ? CONFIG.SUPABASE_URL + link : '');
const nameOf = (i) => i.title || i.name || 'Picture';

/* ------------------------------------------------------------- upload -- */
const chooseFiles = (multiple) => new Promise((res) => {
  const i = document.createElement('input'); i.type = 'file'; i.accept = Object.keys(TYPES).join(','); i.multiple = multiple; i.onchange = () => res([...i.files]); i.click();
});

/** A small picture for the grid, so that opening the gallery on a phone does not load every original. */
async function small(blob) {
  const u = URL.createObjectURL(blob);
  try {
    const im = new Image(); im.src = u; await im.decode();
    const k = Math.min(1, THUMB / Math.max(im.naturalWidth, im.naturalHeight));
    if (k === 1) return null;
    const c = document.createElement('canvas'); c.width = Math.max(1, Math.round(im.naturalWidth * k)); c.height = Math.max(1, Math.round(im.naturalHeight * k));
    const g = c.getContext('2d'); g.fillStyle = '#fff'; g.fillRect(0, 0, c.width, c.height); g.drawImage(im, 0, 0, c.width, c.height);
    return await new Promise((res) => c.toBlob(res, 'image/jpeg', 0.82));
  } catch { return null; } finally { URL.revokeObjectURL(u); }
}

/** Send one picture and record it. onProgress gives the real percentage. */
async function send(blob, meta, onProgress) {
  const db = await supabase();
  const { data: { session } } = await db.auth.getSession();
  if (!session) throw new Error('Please sign in again');
  const base = `${session.user.id}/${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 8)}`;
  const put = async (path, b, p) => {
    try { await sendFile({ bucket: BUCKET, path, blob: b, token: session.access_token, onProgress: p }); }
    catch (err) { if (err.status === 403) err.message = 'This picture could not be added. Your gallery may be full, or it was switched off for your account.'; throw err; }
  };
  const path = `${base}.${TYPES[blob.type] || 'jpg'}`;
  await put(path, blob, onProgress);
  const t = await small(blob); let thumb = null;
  if (t) { thumb = `${base}-s.jpg`; await put(thumb, t); }
  return (await galleryApi('register', { path, thumb, ...meta })).item;
}

/** Add pictures from the device. Resolves to the pictures that were added. */
async function addFiles(files) {
  const out = [];
  for (const f of files) {
    if (!TYPES[f.type]) { toast(`${f.name}: only JPG, PNG, WebP or GIF pictures can be added.`, 'error'); continue; }
    if (f.size > CONFIG.MAX_UPLOAD_MB * 1048576) { toast(`${f.name} is larger than ${CONFIG.MAX_UPLOAD_MB} MB.`, 'error'); continue; }
    const line = trayLine(f.name);
    try {
      out.push(await withRetry(line, () => send(f, { name: f.name }, (p) => line.progress(p, 'Uploading', p))));
      line.done('Added to My Gallery ✓');
    } catch (err) { if (!err.cancelled) line.fail(err.message); }
  }
  return out;
}

/* ------------------------------------------------------------- editor -- */
/** Open the CRDC image editor on a picture or an earlier edited version. Resolves to the new version, or null. */
async function edit(item, all) {
  const original = item.original_id ? all.find((x) => x.id === item.original_id) : item;
  if (!original) throw new Error('The original of this picture was not found.');
  const [m, P, { openMediaEditor }] = await Promise.all([import('./editor/media.js'), import('./editor/imagepipe.js'), import('./editor/editor.js')]);
  const links = new Map(all.map((x) => [x.id, x.link]));
  const remember = (i) => { links.set(i.id, i.link); all.push(i); return SCHEME + i.id; };
  P.setSourceResolver((s) => (s.startsWith(SCHEME) ? src(links.get(s.slice(SCHEME.length))) : s));
  m.setMediaHost({
    can: (a) => ['image', 'upload', 'library'].includes(a),
    upload: async (file, onProgress) => {
      if (!TYPES[file.type]) throw new Error('Only JPG, PNG, WebP or GIF pictures can be added.');
      if (file.size > CONFIG.MAX_UPLOAD_MB * 1048576) throw new Error(`This picture is larger than ${CONFIG.MAX_UPLOAD_MB} MB.`);
      return remember(await send(file, { name: file.name }, onProgress));
    },
    pick: async () => { const [p] = await choose({ multiple: false }); if (!p) return null; if (!links.has(p.id)) all.push(p); links.set(p.id, p.link); return SCHEME + p.id; },
  });
  try {
    const res = await openMediaEditor([{ src: src(original.link), key: SCHEME + original.id, kind: 'image', name: original.name || 'Picture', recipe: item.recipe || null, title: item.title, alt: item.alt, caption: item.caption }], { section: 'my_gallery' });
    const d = res?.[0];
    if (!d) return null;
    const words = { title: d.title, alt: d.alt, caption: d.caption };
    if (!d.blob) {   // only the words were changed
      if (['title', 'alt', 'caption'].some((k) => (d[k] || '') !== (item[k] || ''))) await galleryApi('update', { id: item.id, ...words });
      return null;
    }
    const line = trayLine(original.name || 'Picture');
    try {
      const made = await withRetry(line, () => send(d.blob, { name: original.name, original_id: original.id, recipe: d.recipe, ...words }, (p) => line.progress(p, 'Saving the edited picture', p)));
      line.done('New version saved ✓ The original is unchanged');
      return made;
    } catch (err) { if (!err.cancelled) line.fail(err.message); throw err; }
  } finally { m.setMediaHost(null); P.setSourceResolver(null); }
}

/* --------------------------------------------------------------- page -- */
let box; let data; let how;

/**
 * Draw the gallery.
 *   use   what the owner can do with a picture: { label, run(item) } (a button in the picture's window), or null
 *   hint  one line on how pictures are used in their work
 */
export async function myGallery(el, { use = null, hint = '' } = {}) {
  box = el; how = { use, hint };
  await loadCss();
  await load();
  box.onclick = async (e) => {
    try {
      if (e.target.closest('[data-g-add]')) { const f = await chooseFiles(true); if (f.length) { await addFiles(f); await load(); } return; }
      const o = e.target.closest('[data-g-open]'); if (o) await open(o.dataset.gOpen);
    } catch (err) { showError(err); }
  };
}

async function load() { data = await galleryApi('list'); draw(); }
const versions = (id) => data.items.filter((x) => x.original_id === id);
const originals = () => data.items.filter((x) => !x.original_id);

function draw() {
  const list = originals(); const pct = Math.min(100, (data.used / data.limit) * 100);
  box.innerHTML = `<div class="mg-top"><div><p class="muted small mb-0">Only you can see these pictures. ${esc(how.hint)}</p></div><button type="button" class="btn small" data-g-add>Add pictures</button></div>
    <div class="mg-room small muted"><span class="mg-bar"><i style="width:${pct.toFixed(1)}%"></i></span>${esc(mb(data.used))} of ${esc(mb(data.limit))} used</div>
    ${data.access.editor ? '' : '<p class="notice info small mt-1">The image editor is not switched on for your account. You can keep and use your pictures.</p>'}
    ${list.length ? `<div class="mg-grid">${list.map((o) => {
      const v = versions(o.id); const show = v[0] || o;
      return `<button type="button" class="mg-card" data-g-open="${esc(o.id)}"><img src="${esc(src(show.thumb))}" alt="${esc(show.alt || '')}" loading="lazy"><span class="mg-name">${esc(nameOf(show))}</span>
        <span class="small muted">${v.length ? `${v.length} edited version${v.length === 1 ? '' : 's'}` : 'Original'}</span></button>`;
    }).join('')}</div>` : `<div class="empty mt-2">No pictures yet. “Add pictures” takes JPG, PNG, WebP or GIF files, up to ${CONFIG.MAX_UPLOAD_MB} MB each.</div>`}`;
}

/** One picture: its versions, its words, and what can be done with it. */
async function open(id) {
  const first = versions(id)[0]?.id || id;
  const d = document.createElement('dialog'); d.className = 'modal mg-view'; document.body.append(d);
  let cur = first;
  const close = () => { d.close(); d.remove(); };
  const paint = () => {
    const o = data.items.find((x) => x.id === id); if (!o) return close();
    const all = [o, ...versions(id).reverse()]; const c = all.find((x) => x.id === cur) || o; cur = c.id;
    d.innerHTML = `<div class="modal-head"><h3>${esc(nameOf(c))}</h3><button type="button" class="icon-btn" data-x aria-label="Close">×</button></div>
      <div class="modal-body"><div class="mg-big"><img src="${esc(src(c.link))}" alt="${esc(c.alt || '')}"></div>
        ${all.length > 1 ? `<div class="mg-vers" role="group" aria-label="Versions">${all.map((x, i) => `<button type="button" data-ver="${esc(x.id)}" aria-pressed="${x.id === cur}"><img src="${esc(src(x.thumb))}" alt=""><small>${i ? `Edit ${i}` : 'Original'}</small></button>`).join('')}</div>` : ''}
        <p class="small muted">${esc(c.code)} · ${esc([c.width && `${c.width} × ${c.height} px`, mb(c.size), fmtDate(c.created_at, { dateStyle: 'medium' })].filter(Boolean).join(' · '))}</p>
        <form class="form form-grid" data-words><div class="field"><label for="mg-t">Title</label><input id="mg-t" name="title" maxlength="300" value="${esc(c.title || '')}"></div>
          <div class="field"><label for="mg-a">What the picture shows</label><input id="mg-a" name="alt" maxlength="500" value="${esc(c.alt || '')}"></div>
          <div class="field full"><label for="mg-c">Caption</label><textarea id="mg-c" name="caption" rows="2" maxlength="2000">${esc(c.caption || '')}</textarea></div></form></div>
      <div class="modal-foot mg-foot"><button type="button" class="link small danger" data-del>Delete${!c.original_id && all.length > 1 ? ' with its versions' : ''}</button><button type="button" class="link small" data-down>Download</button>
        <button type="button" class="btn small ghost" data-words-save>Save words</button>${how.use ? `<button type="button" class="btn small ghost" data-use>${esc(how.use.label)}</button>` : ''}
        ${data.access.editor ? '<button type="button" class="btn small" data-edit>Edit picture</button>' : ''}</div>`;
  };
  const again = async (to) => { await load(); if (to) cur = to; paint(); };
  d.addEventListener('cancel', () => d.remove());
  d.addEventListener('submit', (e) => { e.preventDefault(); d.querySelector('[data-words-save]').click(); });
  d.addEventListener('click', async (e) => {
    const t = e.target; const c = data.items.find((x) => x.id === cur);
    try {
      if (t.closest('[data-x]')) return close();
      const v = t.closest('[data-ver]'); if (v) { cur = v.dataset.ver; return paint(); }
      if (t.closest('[data-edit]')) { const made = await edit(c, [...data.items]); return await again(made?.id); }
      if (t.closest('[data-use]')) return await how.use.run(c);
      if (t.closest('[data-down]')) { const a = document.createElement('a'); a.href = `${src(c.link)}&download=1`; a.download = c.name || 'picture'; a.click(); return; }
      if (t.closest('[data-words-save]')) { const f = $('[data-words]', d); await galleryApi('update', { id: cur, title: f.title.value, alt: f.alt.value, caption: f.caption.value }); toast('Saved.', 'success'); return await again(); }
      if (t.closest('[data-del]')) {
        const n = c.original_id ? 0 : versions(c.id).length;
        if (!await confirmDialog('Delete this picture?', `${n ? `The original and its ${n} edited version${n === 1 ? '' : 's'} are` : 'It is'} removed from your gallery. This cannot be undone. Works that already use it keep their copy.`, 'Delete')) return;
        await galleryApi('delete', { id: cur }); toast('Deleted.'); cur = id;
        await load(); if (!data.items.some((x) => x.id === id)) return close(); paint();
      }
    } catch (err) { showError(err); }
  });
  paint(); d.showModal();
}

/* ----------------------------------------------------------- choosing -- */
/** Choose pictures of the gallery in a window. Resolves to the chosen pictures (an empty list when closed). */
async function choose({ multiple = false } = {}) {
  await loadCss();
  const { items } = await galleryApi('list');
  const picked = new Set();
  const cards = () => items.map((i) => `<button type="button" class="mg-card" data-pick="${esc(i.id)}" aria-pressed="false"><img src="${esc(src(i.thumb))}" alt="${esc(i.alt || '')}" loading="lazy"><span class="mg-name">${esc(nameOf(i))}</span><span class="small muted">${i.original_id ? 'Edited version' : 'Original'}</span></button>`).join('');
  const wait = dialog({ title: `Choose from My Gallery`, body: items.length ? `<div class="mg-grid mg-pick">${cards()}</div>` : `<div class="empty">Your gallery is empty.</div>`,
    actions: [{ label: 'Cancel', value: [], ghost: true }, ...(items.length ? [{ label: multiple ? 'Use the chosen pictures' : 'Use this picture', validate: () => { if (!picked.size) toast('Choose a picture first.'); return picked.size > 0; }, collect: () => items.filter((i) => picked.has(i.id)) }] : [])] });
  const d = [...document.querySelectorAll('dialog.modal[open]')].pop();
  d.addEventListener('click', (e) => {
    const b = e.target.closest('[data-pick]'); if (!b) return;
    const id = b.dataset.pick;
    if (picked.has(id)) picked.delete(id); else { if (!multiple) picked.clear(); picked.add(id); }
    d.querySelectorAll('[data-pick]').forEach((x) => x.setAttribute('aria-pressed', String(picked.has(x.dataset.pick))));
  });
  return (await wait) || [];
}

/** Copy pictures of the gallery for a work: a studio work ('studio') or a website draft ('draft'). */
export const useInWork = async (items, target) => { const out = []; for (const i of items) out.push({ ...(await galleryApi('use', { id: i.id, for: target })), name: i.name }); return out; };
export const pickFromGallery = async (target, { multiple = false } = {}) => useInWork(await choose({ multiple }), target);

/* ------------------------------------------- the artist's page (admin) -- */
export async function render() {
  const { area, setActions } = await import('./admin/shell.js');
  setActions('');
  await myGallery(area(), { hint: 'To use one in a post, choose “My Gallery” when you add a picture. CRDC sees it once you send the post for approval.' });
}
export const studioLink = (id) => `${url('collaborator/dashboard.html')}?picture=${encodeURIComponent(id)}`;
