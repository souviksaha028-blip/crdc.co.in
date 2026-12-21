// FILE #721 · Media Library: every uploaded image and video, its edited versions and where it is used · see docs/FILE-MAP.md
/* ==========================================================================
   CRDC Admin — Media Library  (admin/media.html, ?id=… opens one file)

   Every file uploaded through the CRDC Creative Editor is listed here with
   its untouched original and each edited version. Search and filter by type,
   date, uploader, website section; preview, describe (title, alt text,
   caption), see where a file is used, edit it again (a new version: the
   original is never overwritten), download, replace it on the website,
   archive or restore it. Deleting is for the administrator only, and a file
   used on the website is never deleted without a warning that lists where.

   Permissions (Settings → Roles & permissions → Creative Editor & media):
   library, upload, image, video, edit own / all / original, delete, export.
   The server (api/lib/Media.php) checks each of them again.
   ========================================================================== */
import { $, $$, esc, url, fmtDate, toast, showError, confirmDialog, dialog, qs } from '../components.js';
import { ctx, area, setActions } from './shell.js';
import { panel } from './ui.js';
import { media, uploadMedia, chooseFiles, editExisting, canMedia, mayUploadVideo } from '../editor/media.js';
import { enhanceVideos } from '../editor/videoplay.js';

const KINDS = [['', 'All'], ['image', 'Images'], ['video', 'Videos'], ['document', 'Documents']];
const SECTION = {
  journal: 'Daily Journal', content: 'Content & posts', research: 'Research', artworks: 'Artworks', pricing: 'Services & pricing', courses: 'Courses',
  bookings: 'Bookings', settings: 'Website settings', media: 'Media Library', requests: 'Requests', admin: 'Administration',
};
const secLabel = (s) => SECTION[s] || (s?.startsWith('web_') ? 'Website · ' + s.slice(4).replace(/_/g, ' ') : s || '—');
const ROLE = { original: 'Original', edited: 'Edited', poster: 'Cover image', thumbnail: 'Thumbnail', render: 'Rendered video' };
const size = (b) => (b >= 1048576 ? `${(b / 1048576).toFixed(1)} MB` : `${Math.max(1, Math.round(b / 1024))} KB`);
const mins = (s) => (s ? `${Math.floor(s / 60)}:${String(Math.round(s % 60)).padStart(2, '0')}` : '');
const filter = { kind: '', q: '', uploader: '', section: '', from: '', to: '', status: 'active', mine: false };
let data = { assets: [], uploaders: [], sections: [] };

const thumb = (a) => (a.kind === 'image' ? `<img src="${esc(a.url)}" alt="${esc(a.alt || '')}" loading="lazy">`
  : a.kind === 'video' ? `<video src="${esc(a.url)}#t=0.5" muted preload="metadata" playsinline></video><span class="ml-play">▶ ${esc(mins(a.duration_s))}</span>`
    : `<span class="ml-doc">${esc((a.path.split('.').pop() || 'file').toUpperCase())}</span>`);

async function load() {
  $('[data-grid]').innerHTML = '<p class="muted">Loading…</p>';
  data = await media('list', { ...filter, limit: 300 });
  draw();
}

function draw() {
  const up = $('[data-f="uploader"]'); const sec = $('[data-f="section"]');
  if (up.options.length <= 1) up.insertAdjacentHTML('beforeend', data.uploaders.map((p) => `<option value="${p.id}">${esc(p.full_name || 'Team member')}</option>`).join(''));
  if (sec.options.length <= 1) sec.insertAdjacentHTML('beforeend', data.sections.map((s) => `<option value="${esc(s)}">${esc(secLabel(s))}</option>`).join(''));
  $('[data-count]').textContent = `${data.assets.length} file${data.assets.length === 1 ? '' : 's'}${data.assets.length >= 300 ? ' (newest 300: narrow the search to see more)' : ''}`;
  $('[data-grid]').innerHTML = data.assets.length ? data.assets.map((a) => `<button class="ml-card" data-open="${a.id}">
      <span class="ml-thumb">${thumb(a)}</span>
      <span class="ml-meta"><strong>${esc(a.title || a.name || a.path.split('/').pop())}</strong>
        <small>${esc(fmtDate(a.created_at, { dateStyle: 'medium' }))} · ${esc(a.uploader_name || 'Team')}${a.width ? ` · ${a.width}×${a.height}` : ''}</small>
        <small>${esc(secLabel(a.section))}${a.versions ? ` · <b>${a.versions} version${a.versions === 1 ? '' : 's'}</b>` : ''}${a.role !== 'original' ? ` · ${esc(ROLE[a.role] || a.role)}` : ''}</small></span></button>`).join('')
    : '<p class="empty">No files match. Uploads made anywhere in the administration (with the Creative Editor) appear here.</p>';
}

/* ------------------------------------------------------------ detail -- */
const usageLink = (u) => {
  if (u.table === 'entries') return u.collection === 'journal' ? `admin/journal.html?id=${u.id}` : `admin/content.html?c=${u.collection}`;
  if (u.table === 'content_revisions') return 'admin/approvals.html';
  return { artworks: 'admin/artworks.html', services: 'admin/pricing.html', service_categories: 'admin/pricing.html', courses: 'admin/courses.html', site_settings: 'admin/settings.html' }[u.table] || null;
};
const usageHTML = (list) => (list.length ? `<ul class="ml-usage">${list.map((u) => { const l = usageLink(u); return `<li>${l ? `<a href="${esc(url(l))}">${esc(u.title || u.id)}</a>` : esc(u.title || u.id)}
    <small class="muted">${esc(u.table === 'site_settings' ? 'website setting' : u.collection || u.table.replace(/_/g, ' '))} · ${u.draft ? `draft (${esc(u.status.replace(/_/g, ' '))})` : u.public ? 'on the website' : esc(u.status)}</small></li>`; }).join('')}</ul>`
  : '<p class="small muted">Not used anywhere yet.</p>');
const recipeWords = (r) => {
  if (!r) return '';
  const w = [];
  if (r.crop || r.aspect) w.push('cropped'); if (r.rotate) w.push(`rotated ${r.rotate}°`); if (r.flipH || r.flipV) w.push('flipped');
  if (r.start || r.end) w.push(`trimmed ${Math.round(r.start || 0)}s–${r.end ? Math.round(r.end) + 's' : 'end'}`); if (r.speed && r.speed !== 1) w.push(`speed ×${r.speed}`);
  if (r.muted) w.push('muted'); if (r.filter && r.filter !== 'none') w.push(`filter ${r.filter}`); if (r.text?.length || r.overlays?.length || r.title) w.push('text added');
  if (['brightness', 'contrast', 'saturation', 'exposure', 'temperature'].some((k) => r[k] || r.adjust?.[k])) w.push('colours adjusted');
  if (r.width || r.resize) w.push('resized');
  return w.join(', ') || 'edited';
};

async function openAsset(id) {
  const d = await media('get', { id });
  const a = d.asset; const can = d.can;
  history.replaceState(null, '', `${location.pathname}?id=${a.id}`);
  const preview = (x) => (x.kind === 'image' ? `<img src="${esc(x.url)}" alt="${esc(x.alt || '')}">`
    : x.kind === 'video' ? `<video src="${esc(x.url)}" controls playsinline preload="metadata"></video>`
      : `<a class="btn small ghost" href="${esc(x.url)}" target="_blank" rel="noopener">Open file</a>`);
  const editable = can.edit && (a.kind === 'image' || a.kind === 'video');
  const p = panel({
    title: a.title || a.name || 'Media file',
    body: `<div class="ml-detail">
      <div class="ml-preview">${preview(a)}</div>
      <dl class="specs small">
        <dt>Kind</dt><dd>${esc(ROLE[a.role] || a.role)} ${esc(a.kind)}${a.mime ? ` · ${esc(a.mime)}` : ''}</dd>
        <dt>Size</dt><dd>${esc(size(+a.size_bytes || 0))}${a.width ? ` · ${a.width} × ${a.height} px` : ''}${a.duration_s ? ` · ${esc(mins(+a.duration_s))}` : ''}</dd>
        <dt>Uploaded</dt><dd>${esc(fmtDate(a.created_at, { dateStyle: 'medium', timeStyle: 'short' }))} by ${esc(a.uploader_name || 'a team member')}</dd>
        <dt>For</dt><dd>${esc(secLabel(a.section))}</dd>
        <dt>Status</dt><dd>${a.status === 'archived' ? '<span class="badge sold">archived</span>' : 'In the library'}</dd>
        ${a.recipe ? `<dt>Edits</dt><dd>${esc(recipeWords(a.recipe))}</dd>` : ''}
        <dt>Address</dt><dd><code class="small ml-path">${esc(a.url)}</code></dd>
      </dl>
      <h3 class="form-heading">Description</h3>
      <div class="form-grid" data-describe>
        <div class="field full"><label>Title</label><input data-k="title" value="${esc(a.title || '')}" maxlength="300"></div>
        <div class="field full"><label>Alternative text (describes the picture for people who cannot see it)</label><input data-k="alt" value="${esc(a.alt || '')}" maxlength="500"></div>
        <div class="field full"><label>Caption</label><textarea data-k="caption" rows="2" maxlength="2000">${esc(a.caption || '')}</textarea></div>
      </div>
      <h3 class="form-heading">Original and edited versions (${d.versions.length})</h3>
      <div class="ml-versions">${d.versions.map((v) => `<div class="ml-version ${v.id === a.id ? 'is-current' : ''}">
        <button type="button" class="ml-vthumb" data-open-version="${v.id}"><span class="ml-thumb">${thumb(v)}</span></button>
        <div><strong>${esc(ROLE[v.role] || v.role)}</strong>${v.original_id ? '' : ' <span class="badge ok">untouched original</span>'}
          <div class="small muted">${esc(fmtDate(v.created_at, { dateStyle: 'medium', timeStyle: 'short' }))} · ${esc(v.uploader_name || 'Team')}${v.width ? ` · ${v.width}×${v.height}` : ''}</div>
          ${v.recipe ? `<div class="small">${esc(recipeWords(v.recipe))}</div>` : ''}
          <div class="small">${v.usage.length ? `Used in ${v.usage.length} place${v.usage.length === 1 ? '' : 's'}` : '<span class="muted">Not used</span>'}</div></div></div>`).join('')}</div>
      ${d.jobs.length ? `<h3 class="form-heading">Video processing</h3><div data-jobs>${d.jobs.map((j) => `<div class="ml-job" data-job="${j.id}" data-status="${esc(j.status)}">
        <span>${esc({ queued: 'Waiting', running: 'Processing', done: 'Finished', failed: 'Failed', unsupported: 'Not available on this server' }[j.status] || j.status)}</span>
        <progress max="100" value="${+j.progress || 0}"></progress><small class="muted">${esc(j.message || fmtDate(j.created_at, { dateStyle: 'medium', timeStyle: 'short' }))}</small></div>`).join('')}</div>` : ''}
      <h3 class="form-heading">Where it is used</h3>${usageHTML(d.usage)}
    </div>`,
    saveLabel: 'Save description',
    onSave: async (dl) => {
      const b = {}; $$('[data-k]', dl).forEach((i) => { b[i.dataset.k] = i.value.trim(); });
      await media('update', { id: a.id, ...b }); toast('Description saved.', 'success'); load().catch(showError);
    },
    extra: `${editable ? '<button type="button" class="btn small gold" data-edit>Edit in Creative Editor</button>' : ''}
      ${can.export ? `<a class="btn small ghost" href="${esc(a.url)}" download="${esc(a.name || '')}">Download</a>` : ''}
      <button type="button" class="btn small ghost" data-copy>Copy address</button>
      ${can.replace && d.usage.some((u) => !u.draft) ? '<button type="button" class="btn small ghost" data-replace>Replace on website</button>' : ''}
      ${can.archive ? (a.status === 'archived' ? '<button type="button" class="btn small ghost" data-restore>Restore</button>' : '<button type="button" class="btn small ghost" data-archive>Archive</button>') : ''}
      ${can.delete ? '<button type="button" class="btn small ghost danger" data-delete>Delete</button>' : ''}`,
    onOpen: (dl) => {
      enhanceVideos(dl);
      const close = () => { dl.close(); dl.remove(); };
      dl.addEventListener('close', () => history.replaceState(null, '', location.pathname));
      dl.addEventListener('click', async (e) => {
        const t = e.target;
        try {
          const ov = t.closest('[data-open-version]'); if (ov) { close(); return openAsset(ov.dataset.openVersion); }
          if (t.closest('[data-copy]')) { await navigator.clipboard.writeText(a.url).catch(() => {}); return toast('Address copied.', 'success'); }
          if (t.closest('[data-edit]')) {
            const r = await editExisting(a.url, { section: a.section || 'media', kind: a.kind, recipe: a.role === 'edited' ? a.recipe : null });
            if (r) { toast('Saved as a new version. The original is unchanged.', 'success'); close(); await load(); return openAsset(r.asset_id || a.id); }
            return;
          }
          if (t.closest('[data-archive]')) {
            try { await media('archive', { id: a.id }); }
            catch (err) {
              if (err.errorCode !== 'MEDIA_IN_USE' || !ctx.isAdmin()) throw err;
              if (!(await confirmDialog('This file is used on the website', `${err.message}`, 'Archive anyway'))) return;
              await media('archive', { id: a.id, force: true });
            }
            toast('Archived. It is hidden from the library; nothing on the website changed.', 'success'); close(); return load();
          }
          if (t.closest('[data-restore]')) { await media('restore', { id: a.id }); toast('Restored to the library.', 'success'); close(); return load(); }
          if (t.closest('[data-delete]')) {
            if (!(await confirmDialog('Delete this file for good?', 'The file is removed from the server. This cannot be undone.', 'Delete'))) return;
            try { await media('delete', { id: a.id }); }
            catch (err) {
              if (!['MEDIA_IN_USE', 'MEDIA_HAS_VERSIONS'].includes(err.errorCode)) throw err;
              const where = (err.details || []).map((u) => `• ${u.title || u.id} (${u.draft ? 'draft' : 'on the website'})`).join('\n');
              const ok = await dialog({ title: 'Wait: this file is in use', body: `<p>${esc(err.message)}</p>${where ? `<pre class="small">${esc(where)}</pre>` : ''}<p class="small">Archiving hides it from the library without breaking anything. Use “Replace on website” first to swap it for another file.</p>`,
                actions: [{ label: 'Keep the file', value: false, ghost: true }, { label: 'Delete anyway', value: true }] });
              if (!ok) return;
              await media('delete', { id: a.id, force: true });
            }
            toast('Deleted.', 'success'); close(); return load();
          }
          if (t.closest('[data-replace]')) {
            const pick = await chooseReplacement(a);
            if (!pick) return;
            const r = await media('replace', { id: a.id, with_id: pick });
            toast(`Replaced in ${r.replaced.length} place${r.replaced.length === 1 ? '' : 's'}. Each can be restored from its history.`, 'success'); close(); return openAsset(pick);
          }
        } catch (err) { showError(err); }
      });
      pollJobs(dl);
    },
  });
  return p;
}

/** Pick another file of the same kind to use instead (administrator). */
async function chooseReplacement(a) {
  const { assets } = await media('list', { kind: a.kind, all_versions: true, limit: 120 });
  const list = assets.filter((x) => x.id !== a.id);
  if (!list.length) { toast('Upload the new file first, then replace.', 'error'); return null; }
  return dialog({ title: 'Replace on the website with…', body: `<p class="small muted">Every published place that shows this ${esc(a.kind)} will show the file you choose.</p>
    <div class="ml-pick">${list.map((x) => `<label class="ml-pick-item"><input type="radio" name="rep" value="${x.id}"><span class="ml-thumb">${thumb(x)}</span><small>${esc(x.title || x.name || '')} · ${esc(ROLE[x.role] || x.role)}</small></label>`).join('')}</div>`,
  actions: [{ label: 'Cancel', value: null, ghost: true }, { label: 'Replace', collect: (d) => $('input[name=rep]:checked', d)?.value || null }] });
}

/** Show the progress of video processing until it ends. */
function pollJobs(dl) {
  const tick = async () => {
    if (!dl.isConnected) return;
    const live = $$('[data-job]', dl).filter((j) => ['queued', 'running'].includes(j.dataset.status));
    if (!live.length) return;
    for (const el of live) {
      try {
        const { job } = await media('job', { job_id: el.dataset.job });
        el.dataset.status = job.status; $('progress', el).value = +job.progress || 0;
        $('span', el).textContent = { queued: 'Waiting', running: 'Processing', done: 'Finished', failed: 'Failed', unsupported: 'Not available on this server' }[job.status] || job.status;
        if (job.message) $('small', el).textContent = job.message;
        if (job.status === 'done') toast('The video has been processed. It is listed as a new version.', 'success');
      } catch { /* try again next time */ }
    }
    setTimeout(tick, 5000);
  };
  setTimeout(tick, 3000);
}

/* -------------------------------------------------------------- page -- */
export async function render() {
  const mayUpload = canMedia('upload') && (canMedia('image') || mayUploadVideo());
  setActions(mayUpload ? '<button class="btn small gold" data-upload-new>Upload & edit</button>' : '');
  area().innerHTML = `<div class="ml" data-media-section="media">
    <div class="ml-filters">
      <div class="filters mb-0">${KINDS.map(([k, l]) => `<button class="chip ${k === filter.kind ? 'is-active' : ''}" data-kind="${k}">${l}</button>`).join('')}</div>
      <input type="search" class="search-input" placeholder="Search name, title, caption" data-f="q">
      <select data-f="uploader"><option value="">Anyone</option></select>
      <select data-f="section"><option value="">Every section</option></select>
      <label class="small">From <input type="date" data-f="from"></label><label class="small">To <input type="date" data-f="to"></label>
      <select data-f="status"><option value="active">In the library</option><option value="archived">Archived</option></select>
      <label class="check small"><input type="checkbox" data-f="all_versions"> Show edited versions as separate files</label>
    </div>
    <p class="small muted mt-1" data-count></p>
    <div class="ml-grid" data-grid></div></div>`;
  if (!canMedia('library')) {
    $('.ml-filters').hidden = true;
    $('[data-grid]').innerHTML = '<p class="notice info">You can upload and edit files, but browsing the whole library needs “Media Library” access from the administrator.</p>';
  } else await load();
  let timer;
  area().addEventListener('input', (e) => {
    const f = e.target.closest('[data-f]'); if (!f || !canMedia('library')) return;
    filter[f.dataset.f] = f.type === 'checkbox' ? f.checked : f.value;
    clearTimeout(timer); timer = setTimeout(() => load().catch(showError), f.type === 'search' ? 300 : 0);
  });
  area().addEventListener('click', (e) => {
    const k = e.target.closest('[data-kind]');
    if (k) { filter.kind = k.dataset.kind; $$('[data-kind]').forEach((x) => x.classList.toggle('is-active', x === k)); return load().catch(showError); }
    const o = e.target.closest('[data-open]'); if (o) openAsset(o.dataset.open).catch(showError);
  });
  document.querySelector('[data-upload-new]')?.addEventListener('click', async () => {
    try {
      const accept = [canMedia('image') ? 'image/*' : '', mayUploadVideo() ? 'video/*' : ''].filter(Boolean).join(',');
      const files = await chooseFiles(accept, true);   // this is the library itself: upload new files only
      const res = files.length ? await uploadMedia(files, { section: 'media' }) : [];
      if (res.length) { toast(`${res.length} file${res.length === 1 ? '' : 's'} added to the library.`, 'success'); if (canMedia('library')) await load(); }
    } catch (err) { showError(err); }
  });
  if (qs('id')) openAsset(qs('id')).catch(showError);
}
