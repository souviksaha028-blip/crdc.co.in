// FILE #718 · Pending approvals: review, compare, approve & publish staff work · see docs/FILE-MAP.md
/* ==========================================================================
   CRDC Admin — Pending approvals (administrator only)
   Everything employees and collaborators submit waits here. The
   administrator compares it with what is published, corrects it, asks for
   corrections, rejects it, or approves and publishes it. Every decision is
   recorded in the Activity log. Content deleted from the panel can be
   recovered from "Deleted content".
   ========================================================================== */
import { $, $$, esc, url, fmtDate, toast, showError, confirmDialog, dialog } from '../components.js';
import { ctx, area } from './shell.js';
import { table } from './ui.js';
import { review, statusPill, when, diffView, historyPanel, STATUS, editorUrl } from './review.js';
import { compareView } from './compare.js';
import { actionLabel, sectionName } from './activity.js';
import { chain, versionsBox, jobWork, draftCard, wireDrafts, trace, style } from '../worktrace.js';

const TABS = [
  ['pending', 'Waiting for you', ['pending', 'admin_draft']], ['accepted', 'Approved, not used yet', ['accepted']], ['stored', 'Saved as draft', ['stored']], ['changes_requested', 'Changes requested', ['changes_requested']],
  ['approved', 'Published', ['approved']], ['rejected', 'Rejected', ['rejected']], ['all', 'All', ['all']], ['direct', 'Changes already made', null], ['deleted', 'Deleted content', null],
];
const OP = { create: 'New', update: 'Changes', delete: 'Deletion request', import: 'Import' };
const KIND = { entries: 'Content', artworks: 'Artwork', artwork_series: 'Artwork series', artwork_categories: 'Artwork category', collaborators: 'Collaborator', services: 'Service', service_categories: 'Service category', courses: 'Course', site_settings: 'Website section', import: 'Starter content', job: 'Work of a job order' };
let tab = 'pending'; let rows = [];
const sectionLabel = (k) => ctx.access?.catalog?.find((c) => c.key === k)?.label || ({ settings: 'Settings', approvals: 'Approvals' }[k] || k);
const typeLabel = (t, role) => (role === 'admin' || t === 'administrator' ? 'Administrator' : t === 'collaborator' ? 'Collaborator' : 'Employee');

export async function render() {
  style(); area().innerHTML = `<p class="muted">Work submitted by employees and collaborators. Nothing they do reaches the website until you approve it here.</p>
    ${ctx.access?.password_requests ? `<p class="notice mt-1">${ctx.access.password_requests === 1 ? 'A password change is' : `${ctx.access.password_requests} password changes are`} waiting for you in the <a href="people.html">Staff directory</a>.</p>` : ''}
    <div class="filters mt-1">${TABS.map(([k, l]) => `<button class="chip ${k === tab ? 'is-active' : ''}" data-tab="${k}">${esc(l)}</button>`).join('')}</div>
    <div class="flex between mt-1" data-filters><div class="flex"><select data-f-section><option value="">All sections</option></select><select data-f-person><option value="">Everyone</option></select></div>
      <button class="btn small gold" data-bulk hidden>Approve selected</button></div>
    <div data-pane class="mt-1"></div>`;
  area().addEventListener('click', onClick); wireDrafts(area(), () => route().catch(showError));
  area().addEventListener('change', (e) => { if (e.target.closest('[data-f-section],[data-f-person]')) draw(); if (e.target.closest('[data-pick]')) bulkState(); });
  window.addEventListener('hashchange', route);
  await route();
}

async function route() {
  const id = location.hash.slice(1);
  if (/^[0-9a-f-]{36}$/.test(id)) return detail(id).catch(showError);
  $('[data-filters]').hidden = false; $$('[data-tab]').forEach((b) => (b.hidden = false));
  return load().catch(showError);
}

async function load() {
  const pane = $('[data-pane]'); pane.innerHTML = '<p class="muted">Loading…</p>';
  $('[data-filters]').hidden = ['direct', 'deleted'].includes(tab);
  if (tab === 'deleted') return deleted();
  if (tab === 'direct') return direct();
  rows = await review('list', { status: TABS.find(([k]) => k === tab)[2] });
  const fill = (sel, items) => { const cur = sel.value; sel.innerHTML = sel.options[0].outerHTML + items.map(([v, l]) => `<option value="${esc(v)}">${esc(l)}</option>`).join(''); sel.value = cur; };
  fill($('[data-f-section]'), [...new Set(rows.map((r) => r.section))].map((s) => [s, sectionLabel(s)]));
  fill($('[data-f-person]'), [...new Map(rows.map((r) => [r.author_id, r.author_name || r.author_email])).entries()]);
  draw();
}

function draw() {
  const sec = $('[data-f-section]').value; const who = $('[data-f-person]').value;
  const f = rows.filter((r) => (!sec || r.section === sec) && (!who || r.author_id === who));
  $('[data-pane]').innerHTML = table([
    { label: '', html: (r) => (r.status === 'pending' && !['import', 'job'].includes(r.kind) ? `<input type="checkbox" data-pick="${r.id}" aria-label="Select">` : '') },
    { label: 'Submission', html: (r) => `<code class="tr-id">${esc(r.code)}</code>${r.draft_code ? `<div><code class="tr-id">${esc(r.draft_code)}</code></div>` : ''}` },
    { label: 'Submitted by', html: (r) => `${esc(r.author_name || '—')}<div><code class="tr-id">${esc(r.author_code)}</code></div>${r.group ? `<div class="small">${esc(r.group.name)} <code class="tr-id">${esc(r.group.code)}</code></div>` : ''}` },
    { label: 'Section', html: (r) => `${esc(sectionLabel(r.section))}${r.job ? `<div><a class="small" href="jobs.html#${esc(r.job.id)}">${esc(r.job.code)}</a></div>` : ''}` },
    { label: 'Description', html: (r) => `<strong>${esc(r.title || KIND[r.kind])}</strong><div class="small muted">${esc(OP[r.op])} · ${esc(KIND[r.kind] || r.kind)}${r.author_comment ? ` · “${esc(r.author_comment.slice(0, 80))}”` : ''}</div>${r.changed?.length ? `<div class="small">Changed: ${esc(r.changed.slice(0, 4).join(', '))}${r.changed.length > 4 ? ` and ${r.changed.length - 4} more` : ''}</div>` : ''}` },
    { label: 'Submitted', html: (r) => (r.submitted_at || r.updated_at ? esc(fmtDate(r.submitted_at || r.updated_at, { dateStyle: 'medium', timeStyle: 'short' })) : '') },
    { label: 'Status', html: (r) => statusPill(r.state) },
    { label: '', cls: 'right', html: (r) => `<a class="btn small ${r.status === 'pending' ? '' : 'ghost'}" href="#${r.id}">${['approved', 'rejected'].includes(r.status) ? 'Before & after' : 'Review'}</a>${r.page ? `<br><a class="small" href="review.html#${esc(r.page.key)}">Review page</a>` : ''}` },
  ], f, { empty: tab === 'pending' ? 'Nothing is waiting for your approval.' : 'Nothing here.' });
  bulkState();
}

const bulkState = () => { const n = $$('[data-pick]:checked').length; const b = $('[data-bulk]'); b.hidden = !n; b.textContent = `Approve & publish ${n} selected`; };

async function deleted() {
  const list = await review('deleted');
  $('[data-pane]').innerHTML = `<p class="small muted">Content deleted from the administration panel. Recovering puts it back exactly as it was when it was deleted.</p>` + table([
    { label: 'Title', html: (v) => `<strong>${esc(v.title || v.target_id)}</strong><div class="small muted">${esc(KIND[v.kind] || v.kind)}</div>` },
    { label: 'Section', html: (v) => esc(sectionLabel(v.section)) },
    { label: 'Deleted', html: (v) => `${when(v.created_at)}<div class="small muted">${esc(v.actor_name || '')}</div>` },
    { label: '', cls: 'right', html: (v) => `<button class="btn small ghost" data-recover="${v.id}">Recover</button>` },
  ], list, { empty: 'Nothing has been deleted.' });
}

/** What staff and collaborators changed themselves where no approval is needed (bookings, requests, orders, bills…). */
async function direct(before = null) {
  const pane = $('[data-pane]');
  const { rows: list, names } = await review('direct', before ? { before } : {});
  const card = (r) => {
    const d = r.old_value && r.new_value ? diffView(r.old_value, r.new_value, { beforeLabel: 'Before', afterLabel: 'After', names }) : diffView(r.old_value, r.new_value ?? {}, { beforeLabel: 'Before', afterLabel: 'After', names, gone: !r.new_value });
    return `<article class="card cmp-card"><header><div><strong>${esc(r.actor_name || r.actor_email || '—')}</strong> <span class="small muted">${esc(typeLabel(r.actor_type))}</span><p class="mb-0">${esc(actionLabel(r))}${r.detail?.title ? ` · <strong>${esc(r.detail.title)}</strong>` : ''}</p></div>
      <p class="small muted mb-0">${when(r.created_at)}<br>${esc(sectionName(r.section))}</p></header>${d.html}</article>`;
  };
  const html = list.map(card).join('') + (list.length === 40 ? `<p class="mt-1"><button class="btn small ghost" data-direct-more="${list.at(-1).id}">Show older changes</button></p>` : '');
  if (before) { $('[data-direct-more]', pane)?.parentElement.remove(); pane.insertAdjacentHTML('beforeend', html); } else pane.innerHTML = `<p class="small muted">Work that needs no approval, such as bookings, requests, orders and bills, is changed at once. Each change is kept here with what was there before.</p>${html || '<p class="empty">No changes yet.</p>'}`;
}

async function detail(id) {
  $('[data-filters]').hidden = true; $$('[data-tab]').forEach((b) => (b.hidden = true));
  const pane = $('[data-pane]'); pane.innerHTML = '<p class="muted">Loading…</p>';
  const det = await review('get', { id });
  const r = det.revision; const a = det.author;
  const open = ['pending', 'admin_draft', 'changes_requested'].includes(r.status); const t = det.trace; const ok = ['accepted', 'stored'].includes(r.status); const job = r.kind === 'job'; const step = !job && r.kind !== 'import' && r.op !== 'delete';
  const before = det.before; const fin = t.job ? `<p class="small">${esc(t.job.code)} is then done for ${esc(t.person.name)}.</p>` : '';
  const done = r.status === 'approved';
  const cmp = r.kind === 'import' || job ? null : compareView({ kind: r.kind, target: r.target_id, before, after: det.after, names: det.names,
    beforeLabel: done ? 'as it was' : open || ok ? 'on the website now' : 'when it was sent', afterLabel: done ? 'as approved' : 'as submitted' });
  const since = det.stale ? diffView(r.base, det.live, { beforeLabel: 'When the draft was started', afterLabel: 'Published now' }) : null;
  const edit = editorUrl(r);
  pane.innerHTML = `<p><a class="link small" href="#">← All submissions</a></p>
    <div class="review-head"><div><h2 class="h3">${esc(r.title || KIND[r.kind])}</h2>
      <p class="small muted">${esc(OP[r.op])} · ${esc(KIND[r.kind] || r.kind)} · ${esc(sectionLabel(r.section))} · <code class="tr-id">${esc(t.code)}</code></p></div>${statusPill(t.state)}</div>
    ${det.page ? `<p><a class="btn small ghost" href="${url(`admin/review.html#${det.page.key}`)}">Open the review page</a> <span class="small muted">instructions against the work, pictures, comments</span></p>` : ''}
    ${chain(t)}${t.extra ? `<p class="notice warn"><strong>Changed without being asked for:</strong> ${esc(t.extra)}</p>` : ''}
    <p class="mb-0"><strong>${esc(a.name || '—')}</strong> <span class="small muted">${esc(typeLabel(a.type))}</span>${r.author_comment ? ` wrote: “${esc(r.author_comment)}”` : ''}</p>
    ${det.stale ? `<div class="notice error mt-1"><strong>The published version changed after this draft was started.</strong> Approving replaces those newer changes with the proposed version. ${since.count} field(s) changed in between:</div>${since.html}` : ''}
    <h3 class="h5 mt-2">${r.op === 'delete' ? 'Requested: delete this item' : r.kind === 'import' ? 'Requested: import starter content' : job ? 'Work handed in' : r.op === 'create' ? 'Requested: publish something new' : 'Before and after'}</h3>
    ${r.op === 'delete' ? `<p>Approving removes it from the website. It stays recoverable under “Deleted content”.</p>${cmp.html}`
      : r.kind === 'import' ? `<p>Copies the starter website text${r.data?.settings ? ' (sections not yet saved)' : ''}, archive entries, artworks, services and courses into the database. Existing records are never overwritten. Approving runs the import now.</p><pre class="small" data-log></pre>`
        : job ? jobWork(r.data) : cmp.html}
    <div data-media-review></div>
    ${ok && !job ? `<div class="card mt-2 review-actions" data-approved><h3 class="h5">Approved${det.reviewer ? ` by ${esc(det.reviewer)}` : ''}</h3>
      ${r.status === 'stored' ? `<div class="tr-drafts mt-1">${t.drafts.filter((d) => d.state === 'draft').map(draftCard).join('') || '<p class="muted">The draft was removed.</p>'}</div>` : `<p>The work is approved. Nothing has changed on the website yet. Decide what happens with it:</p>
      <ul class="tr-steps"><li><strong>Save as a draft</strong><p class="small">Kept with a Draft Reference ID in the drafts of the place it was made: ${esc(t.place.split(' > ').slice(0, 3).join(' › '))}</p>${fin}<button class="btn small" data-store="${r.id}">Save as draft</button></li>
        <li><strong>Publish</strong><p class="small">Visitors see it at once.</p>${fin}<button class="btn small gold" data-approve="${r.id}">Publish on the website</button></li>
        <li><strong>Not right after all</strong><p class="small">Write what to change below, then send it back.</p><textarea rows="2" data-fb aria-label="What has to be changed"></textarea><button class="btn small ghost" data-changes="${r.id}">Request changes</button></li></ul>`}</div>` : ''}
    ${ok && job ? `<div class="card mt-2 review-actions" data-approved><h3 class="h5">Approved${det.reviewer ? ` by ${esc(det.reviewer)}` : ''}</h3>${r.status === 'stored' ? `<div class="tr-drafts mt-1">${t.drafts.map(draftCard).join('')}</div>` : `<p>You can keep this work with a Draft Reference ID in its job order.</p><p><button class="btn small" data-store="${r.id}">Save as draft</button></p>`}</div>` : ''}
    ${open ? `<div class="card mt-2 review-actions"><h3 class="h5">Your decision</h3>
      <div class="field"><label for="fb">Feedback for ${esc(a.name || 'them')} (needed for corrections or rejection)</label><textarea id="fb" rows="3" data-fb>${esc(r.status === 'changes_requested' ? r.admin_feedback || '' : '')}</textarea></div>
      <div class="flex mt-1">${step || job ? `<button class="btn" data-accept="${r.id}">Approve</button>` : ''}${job ? '' : `<button class="btn gold" data-approve="${r.id}">${r.op === 'delete' ? 'Approve & delete' : 'Approve & publish now'}</button>`}
        <button class="btn ghost" data-changes="${r.id}">Request changes</button>
        <button class="btn ghost danger" data-reject="${r.id}">Reject</button>
        ${edit && r.op !== 'delete' && !job ? `<a class="btn ghost" href="${url(edit)}">Edit before publishing</a>` : ''}
</div>
      ${step ? '<p class="mt-1 mb-0">“Approve” only says that the work is right. After it you choose: save it as a draft, or publish it.</p>' : ''}
      <p class="small muted mt-1">Only you can publish. Every decision is recorded in the Activity log with the date and time.</p></div>` : ''}
    <div class="admin-cols mt-2">
      <div class="card"><h3 class="h5">Submitted by</h3><p><strong>${esc(a.name || '—')}</strong><br><span class="small">${esc(a.email || '')}</span><br>
        <span class="small muted">${esc([a.designation, typeLabel(a.type)].filter(Boolean).join(' · '))}</span></p>
        <p class="small">Submitted ${when(r.submitted_at)}<br>Last modified ${when(r.updated_at)}${r.reviewed_at ? `<br>${esc(STATUS[r.status]?.[0] || r.status)} ${when(r.reviewed_at)}${det.reviewer ? ` by ${esc(det.reviewer)}` : ''}` : ''}</p></div>
      <div class="card"><h3 class="h5">Their note</h3>${r.author_comment ? `<p>${esc(r.author_comment)}</p>` : '<p class="muted small">No note.</p>'}
        ${r.admin_feedback ? `<h3 class="h5 mt-1">Your feedback</h3><p>${esc(r.admin_feedback)}</p>` : ''}
        ${a.type !== 'administrator' ? `<p class="mt-1"><a class="btn small ghost" href="${url('admin/messages.html')}?to=${esc(r.author_id)}&about=${esc(r.id)}">Message ${esc((a.name || 'them').split(' ')[0])} about this</a></p>` : ''}</div>
    </div>
    <div class="card mt-2"><h3 class="h5">Versions sent for approval</h3>${versionsBox(t, r.id)}
      ${t.asked.length ? `<h3 class="h5 mt-1">What it answers in ${esc(t.job.code)}</h3>${t.asked.map((x) => `<label class="check"><input type="checkbox" data-ans="${x.id}" ${x.on ? 'checked' : ''}> ${esc(x.text)}</label>`).join('')}<p class="small muted">Correct this if it is not right. What answers no line is shown in the job order as not asked for.</p>` : ''}</div>
    <div class="admin-cols mt-2">
      <div class="card"><h3 class="h5">Steps of this submission</h3><ol class="timeline-list">${(r.history || []).map((h) => `<li>${statusPill(h.status)} <span class="small">${when(h.at)}</span><div class="small muted">${esc(h.note || '')}</div></li>`).join('')}</ol></div>
      <div class="card"><h3 class="h5">Earlier submissions for this item</h3>${det.previous.length ? `<ul class="plain-list">${det.previous.map((p) => `<li><a href="#${p.id}">${esc(p.title || '')}</a> ${statusPill(p.status)}<div class="small muted">${when(p.submitted_at || p.created_at)}${p.admin_feedback ? ` · ${esc(p.admin_feedback)}` : ''}</div></li>`).join('')}</ul>` : '<p class="small muted">None.</p>'}
        ${r.target_id && r.kind !== 'import' && !job ? `<p class="mt-1"><button class="btn small ghost" data-history>Version history (${det.versions.length})</button></p>` : ''}</div>
    </div>`;
  pane.dataset.kind = r.kind; pane.dataset.target = r.target_id || ''; pane.dataset.title = r.title || '';
  pane.dataset.importSettings = r.data?.settings ? '1' : '';
  scrollTo(0, 0);
  cmp?.wire(pane);
  pane.onchange = async (e) => { if (!e.target.matches('[data-ans]')) return; try { await trace('link', { id: r.id, tasks: $$('[data-ans]:checked', pane).map((x) => +x.dataset.ans) }); toast('Saved.', 'success'); } catch (err) { showError(err); } };
  if (r.op !== 'delete' && r.kind !== 'import' && !job) mediaReview(r, before).catch(() => {});
}

/** Every picture and video address inside a record (fields, galleries, journal blocks, rich text). */
function mediaUrls(v) {
  const out = new Set();
  const walk = (x) => {
    if (typeof x === 'string') {
      if (/\/storage\/v1\/object\/public\/media\//.test(x) && !/[<\s]/.test(x)) out.add(x);
      for (const m of x.matchAll(/(?:src|poster)="([^"]+\/storage\/v1\/object\/public\/media\/[^"]+)"/g)) out.add(m[1].replace(/&amp;/g, '&'));
    } else if (Array.isArray(x)) x.forEach(walk);
    else if (x && typeof x === 'object') Object.values(x).forEach(walk);
  };
  walk(v);
  return [...out];
}
const RECIPE_WORDS = (rc) => {
  if (!rc) return '';
  const w = [];
  if (rc.crop) w.push('cropped'); if (rc.rotate) w.push(`rotated ${rc.rotate}°`); if (rc.flipH || rc.flipV) w.push('flipped'); if (rc.straighten) w.push('straightened');
  if (rc.resize) w.push(`resized to ${rc.resize.w}×${rc.resize.h}`);
  if (rc.adjust) { const a = Object.entries(rc.adjust).filter(([, v]) => v).map(([k]) => k); if (a.length) w.push(`adjusted ${a.join(', ')}`); }
  if (rc.effects?.filter && rc.effects.filter !== 'none') w.push(`${rc.effects.filter} filter`);
  if (rc.background?.mode && rc.background.mode !== 'original') w.push(`background: ${rc.background.mode}`);
  if (rc.overlays?.length) w.push(`${rc.overlays.length} text/shape item(s)`);
  if (rc.watermark?.text) w.push('watermark'); if (rc.retouch?.length) w.push('retouched');
  if (rc.start || rc.end) w.push(`trimmed ${rc.start || 0}s–${rc.end}s`); if (rc.speed && rc.speed !== 1) w.push(`${rc.speed}× speed`); if (rc.muted) w.push('muted'); if (rc.title) w.push('title overlay');
  return w.join(' · ');
};

/** Approvals: new or edited media in a submission, each edited file beside its original; journal entries as they will look. */
async function mediaReview(r, before) {
  const box = $('[data-media-review]'); if (!box) return;
  const old = new Set(mediaUrls(before));
  const urls = mediaUrls(r.data).filter((u) => !old.has(u));
  let html = '';
  if ((r.data?.collection || r.base?.collection) === 'journal') {
    html += `<h3 class="h5 mt-2">As it will look on the website</h3><p><button class="btn small ghost" data-journal-preview>Preview the entry</button></p>`;
  }
  if (urls.length) {
    const { invoke } = await import('../database.js');
    const { items } = await invoke('media', { action: 'lookup', urls });
    const fig = (src, kind, label) => `<figure class="mr-fig">${kind === 'video' ? `<video src="${esc(src)}" controls preload="metadata" muted playsinline></video>` : `<img src="${esc(src)}" alt="">`}<figcaption>${esc(label)}</figcaption></figure>`;
    html += `<h3 class="h5 mt-2">New pictures and videos (${urls.length})</h3><p class="small muted">Each file edited in the Creative Editor is shown beside its untouched original.</p><div class="mr-grid">${urls.map((u) => {
      const it = items?.[u]; const a = it?.asset; const kind = a?.kind || (/\.(mp4|webm|mov|m4v)/i.test(u) ? 'video' : 'image');
      return `<div class="card mr-item"><div class="mr-pair">${fig(u, kind, a?.role === 'edited' || a?.role === 'render' ? 'Edited version' : a?.role === 'poster' ? 'Cover image' : 'As uploaded')}${it?.original ? fig(it.original.url, it.original.kind, 'Original (kept unchanged)') : ''}</div>
        <p class="small">${a ? `${esc(a.name || '')} · uploaded by ${esc(a.uploader_name || '—')}${a.recipe ? `<br><span class="muted">${esc(RECIPE_WORDS(a.recipe))}</span>` : ''}` : '<span class="muted">Not in the Media Library</span>'}</p>
        ${a ? `<a class="small" href="${url('admin/media.html')}?id=${esc(a.original_id || a.id)}" target="_blank">Open in the Media Library</a>` : ''}</div>`;
    }).join('')}</div>`;
  }
  // Video edits not yet made into a file travel inside the content (data-recipe): describe them too.
  const recipes = (r.data?.data?.blocks || []).filter((b) => b.type === 'video' && b.recipe);
  if (recipes.length) html += `<p class="small mt-1"><strong>Video edits applied while playing:</strong> ${recipes.map((b) => esc(RECIPE_WORDS(b.recipe) || 'display settings')).join('; ')}</p>`;
  box.innerHTML = html;
  box.querySelector('[data-journal-preview]')?.addEventListener('click', async () => {
    const { entryBody } = await import('../journal-view.js');
    const { enhanceVideos } = await import('../editor/videoplay.js');
    const v = r.data;
    const body = `<div class="journal-preview"><h1>${esc(v.title || '')}</h1>${v.summary ? `<p class="lede">${esc(v.summary)}</p>` : ''}${v.cover ? `<img class="journal-preview-cover" src="${esc(url(v.cover))}" alt="">` : ''}${entryBody(v)}</div>`;
    const p = dialog({ title: 'Preview — as submitted', body, actions: [{ label: 'Close', value: null }] });
    const d = document.querySelector('dialog.modal:last-of-type'); d?.classList.add('modal-wide'); if (d) enhanceVideos(d);
    await p;
  });
}

async function approveOne(id, kind, note) {
  if (kind === 'import') {
    const { runStarterImport } = await import('./settings.js');
    const log = $('[data-log]'); const say = (m) => { if (log) log.textContent += m + '\n'; };
    await runStarterImport($('[data-pane]').dataset.importSettings === '1', say);
  }
  return review('approve', { id, feedback: note || undefined });
}

async function onClick(e) {
  const t = e.target.closest('[data-tab]');
  if (t) { tab = t.dataset.tab; $$('[data-tab]').forEach((x) => x.classList.toggle('is-active', x === t)); return load().catch(showError); }
  const fb = () => $('[data-fb]')?.value.trim() || '';
  try {
    const ap = e.target.closest('[data-approve]');
    if (ap) {
      if (!(await confirmDialog('Approve and publish?', 'The proposed version becomes visible on the website now. You can restore the earlier version from the history.', 'Approve & publish'))) return;
      ap.disabled = true;
      await approveOne(ap.dataset.approve, $('[data-pane]').dataset.kind, fb());
      toast('Approved and published.', 'success'); location.hash = ''; return;
    }
    const ac = e.target.closest('[data-accept]');
    if (ac) { ac.disabled = true; try { await review('accept', { id: ac.dataset.accept, feedback: fb() || undefined }); } catch (err) { ac.disabled = false; throw err; } toast('Approved. Now save it as a draft or publish it.', 'success'); await detail(ac.dataset.accept); return $('[data-approved]')?.scrollIntoView({ block: 'center' }); }
    const st = e.target.closest('[data-store]');
    if (st) { st.disabled = true; let r; try { r = (await review('store', { id: st.dataset.store })).revision; } catch (err) { st.disabled = false; throw err; } toast(`Saved as ${r.draft.code} in ${r.draft.place.split(' > ').slice(0, 3).join(' › ')}.${r.job_done ? ' The job is done.' : ''}`, 'success'); await detail(st.dataset.store); return $('[data-approved]')?.scrollIntoView({ block: 'center' }); }
    const ch = e.target.closest('[data-changes]');
    if (ch) {
      if (!fb()) { $('[data-fb]').focus(); return toast('Write what needs to be corrected.', 'error'); }
      await review('changes', { id: ch.dataset.changes, feedback: fb() }); toast('Sent back for corrections.', 'success'); location.hash = ''; return;
    }
    const rj = e.target.closest('[data-reject]');
    if (rj) {
      if (!(await confirmDialog('Reject this submission?', 'It stays unpublished. The person sees your feedback.', 'Reject'))) return;
      await review('reject', { id: rj.dataset.reject, feedback: fb() || null }); toast('Rejected.'); location.hash = ''; return;
    }
    const older = e.target.closest('[data-direct-more]'); if (older) { older.disabled = true; return await direct(+older.dataset.directMore); }
    if (e.target.closest('[data-history]')) { const p = $('[data-pane]'); return historyPanel(p.dataset.kind, p.dataset.target, { title: `History — ${p.dataset.title}` }); }
    const rc = e.target.closest('[data-recover]');
    if (rc) {
      if (!(await confirmDialog('Recover this content?', 'It is put back on the website exactly as it was when it was deleted.', 'Recover'))) return;
      await review('restore', { version_id: +rc.dataset.recover }); toast('Recovered.', 'success'); return deleted();
    }
    if (e.target.closest('[data-bulk]')) {
      const ids = $$('[data-pick]:checked').map((c) => c.dataset.pick);
      const ok = await dialog({ title: `Approve and publish ${ids.length} submissions?`, body: '<p>Each one is published and recorded separately in the Activity log.</p>',
        actions: [{ label: 'Cancel', value: false, ghost: true }, { label: 'Approve & publish all', value: true }] });
      if (!ok) return;
      let done = 0;
      for (const id of ids) { try { await review('approve', { id }); done++; } catch (err) { showError(new Error(`${rows.find((r) => r.id === id)?.title}: ${err.message}`)); } }
      toast(`${done} of ${ids.length} approved and published.`, 'success'); return load();
    }
  } catch (err) { showError(err); }
}
