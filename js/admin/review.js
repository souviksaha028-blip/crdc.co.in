// FILE #717 · Drafts, approval and version history helpers for the admin editors · see docs/FILE-MAP.md
/* ==========================================================================
   CRDC Admin — Drafts & approval (shared by every editor)

   Employees and collaborators never change the public website directly:
   their editors save a DRAFT and then "Submit for administrator approval"
   (functions/v1/drafts). The administrator reviews, corrects, approves and
   publishes (functions/v1/review, and approvals.js). The server enforces all
   of this; these helpers only draw the buttons and the comparisons.
   ========================================================================== */
import { $, esc, url, fmtDateTime, toast, showError, confirmDialog, dialog } from '../components.js';
import { invoke } from '../database.js';
import { ctx } from './shell.js';

export const drafts = (action, body = {}) => invoke('drafts', { action, ...body });
export const review = (action, body = {}) => invoke('review', { action, ...body });

/** Staff work goes through drafts; the administrator edits the website directly. */
export const usesDrafts = () => !ctx.isAdmin();

export const STATUS = {
  draft: ['Draft (not submitted)', 'warn'],
  pending: ['Pending administrator review', 'warn'],
  changes_requested: ['Corrections requested', 'sold'],
  rejected: ['Rejected', 'sold'],
  approved: ['Approved & published', 'ok'],
  admin_draft: ['Administrator draft', 'info'],
  withdrawn: ['Withdrawn (back to draft)', 'warn'],
  discarded: ['Discarded', 'info'],
};
export const statusPill = (s) => `<span class="badge ${STATUS[s]?.[1] || 'info'}">${esc(STATUS[s]?.[0] || s)}</span>`;
export const when = (d) => (d ? esc(fmtDateTime(d)) : '—');

/** Where the editor for a draft or submission lives (opened with ?revision=...). */
export function editorUrl(r) {
  const q = `revision=${encodeURIComponent(r.id)}`;
  switch (r.kind) {
    case 'entries': return r.section === 'research' ? `admin/research.html?${q}` : r.section === 'journal' || (r.data?.collection || r.base?.collection) === 'journal' ? `admin/journal.html?${q}`
      : `admin/content.html?c=${encodeURIComponent(r.data?.collection || r.base?.collection || 'concepts')}&${q}`;
    case 'artworks': return `admin/artworks.html?${q}`;
    case 'artwork_series': return `admin/artworks.html?tab=series&${q}`;
    case 'artwork_categories': return `admin/artworks.html?tab=categories&${q}`;
    case 'collaborators': return `admin/collaborators.html?${q}`;
    case 'services': case 'service_categories': return `admin/pricing.html?${q}`;
    case 'courses': return `admin/courses.html?${q}`;
    case 'site_settings': return r.target_id === 'design:home' ? `admin/design.html?${q}` : /^design:[a-z0-9:-]+$/.test(r.target_id) ? `admin/design.html?page=${encodeURIComponent(r.target_id.slice(7))}&${q}` : r.target_id === 'typography' ? `admin/fonts.html?${q}` : `admin/settings.html?${q}`;
    case 'import': return 'admin/settings.html';
    default: return null;
  }
}

/** The person's open draft for an item (or null). */
export async function openDraft(kind, targetId) {
  if (!usesDrafts() || !targetId) return null;
  const list = await drafts('mine', { kind, target_id: String(targetId) });
  return list[0] || null;
}

/** Load a revision named in the address (?revision=...), for "Edit before publishing" and "Continue my draft". */
export async function revisionFromUrl() {
  const id = new URLSearchParams(location.search).get('revision');
  if (!id) return null;
  try { return (await drafts('get', { id })).revision; } catch (err) { showError(err); return null; }
}

/** The bar at the top of an editor: where this draft stands, and the administrator's feedback. */
export function draftBar(rev, { admin = false } = {}) {
  if (!rev) {
    return admin ? '' : `<div class="draft-bar"><strong>Your changes are saved as a draft.</strong> The website does not change until the administrator approves them.</div>`;
  }
  const fb = rev.admin_feedback && ['changes_requested', 'rejected', 'approved'].includes(rev.status)
    ? `<p class="draft-feedback"><strong>Administrator:</strong> ${esc(rev.admin_feedback)}</p>` : '';
  return `<div class="draft-bar is-${esc(rev.status)}">${statusPill(rev.status)}
    <span class="small muted">${rev.submitted_at ? `Submitted ${when(rev.submitted_at)}` : `Last saved ${when(rev.updated_at)}`}</span>${fb}
    ${rev.status === 'pending' && !admin ? '<p class="small mb-0">Waiting for the administrator. You can withdraw it to make more changes.</p>' : ''}</div>`;
}

/** Footer buttons of an editor in draft mode. */
export function draftButtons(rev) {
  if (rev?.status === 'pending') return '<button type="button" class="btn ghost small" data-draft-withdraw>Withdraw to edit</button>';
  return `<label class="small draft-comment">Note for the administrator <input data-draft-comment value="${esc(rev?.author_comment || '')}" placeholder="Optional"></label>
    ${rev ? '<button type="button" class="btn ghost small" data-draft-discard>Discard draft</button>' : ''}
    <button type="button" class="btn small gold" data-draft-submit>Submit for administrator approval</button>`;
}

/**
 * Wire an editor's draft buttons.
 *   getRev() current revision (or null)   collect() the proposed data   base: {kind, op, target_id}
 *   done() called after submit/withdraw/discard (close and refresh)
 * Returns save() for the editor's own Save button ("Save draft").
 */
export function wireDraft(box, { getRev, setRev, collect, base, done }) {
  const comment = () => $('[data-draft-comment]', box)?.value ?? undefined;
  const save = async () => {
    const rev = getRev();
    const data = await collect();
    const r = (await drafts('save', rev ? { id: rev.id, data, comment: comment() } : { ...base, data, comment: comment() })).revision;
    setRev(r);
    return r;
  };
  box.addEventListener('click', async (e) => {
    try {
      if (e.target.closest('[data-draft-submit]')) {
        const r = await save();
        await drafts('submit', { id: r.id, comment: comment() });
        toast('Submitted for administrator approval. The website changes once it is approved.', 'success');
        done?.();
      } else if (e.target.closest('[data-draft-withdraw]')) {
        setRev((await drafts('withdraw', { id: getRev().id })).revision);
        toast('Withdrawn. You can edit it again and resubmit.');
        done?.(true);
      } else if (e.target.closest('[data-draft-discard]')) {
        if (!(await confirmDialog('Discard this draft?', 'Your unsubmitted changes will be thrown away. The website is not affected.', 'Discard'))) return;
        await drafts('discard', { id: getRev().id });
        toast('Draft discarded.');
        done?.();
      }
    } catch (err) { showError(err, $('[data-sp-status]', box) || undefined); }
  });
  return save;
}

/** Ask the administrator to delete something (staff "Delete"): a deletion draft, submitted at once. */
export async function requestDelete(kind, targetId, title) {
  const ans = await dialog({ title: `Ask to delete “${title}”?`, body: '<p>The administrator decides. Nothing is deleted until it is approved.</p><div class="field"><label for="why">Reason (optional)</label><input id="why" data-why></div>',
    actions: [{ label: 'Cancel', value: null, ghost: true }, { label: 'Send request', collect: (d) => ({ reason: d.querySelector('[data-why]').value.trim() }) }] });
  if (!ans) return false;
  const reason = ans.reason;
  const r = (await drafts('save', { kind, op: 'delete', target_id: String(targetId), comment: reason })).revision;
  await drafts('submit', { id: r.id, comment: reason });
  toast('Deletion request sent to the administrator.', 'success');
  return true;
}

// ======================================================= comparisons ==
const IMG = /\.(jpe?g|png|webp|gif|svg)(\?|$)|^data:image\//i;
const isImg = (v) => typeof v === 'string' && IMG.test(v);
const strip = (h) => String(h ?? '').replace(/<\/(p|li|h\d|div)>/gi, '\n').replace(/<br\s*\/?>/gi, '\n').replace(/<[^>]+>/g, '').replace(/&nbsp;/g, ' ').replace(/&amp;/g, '&').replace(/&lt;/g, '<').replace(/&gt;/g, '>');
const human = (k) => k.replace(/^data\./, '').replace(/\[(\d+)\]/g, ' $1').replace(/[._]/g, ' ').replace(/\b\w/, (c) => c.toUpperCase());
const SKIP = new Set(['id', 'created_at', 'updated_at', 'author_id', 'updated_by', '_restored_from']);

/** Flatten a value into { 'data.findings[0].text': value } (lists of plain values and images stay whole). */
function flat(v, prefix = '', out = {}) {
  if (v && typeof v === 'object' && !Array.isArray(v)) {
    for (const [k, x] of Object.entries(v)) if (!SKIP.has(k)) flat(x, prefix ? `${prefix}.${k}` : k, out);
  } else if (Array.isArray(v) && v.some((x) => x && typeof x === 'object')) {
    v.forEach((x, i) => flat(x, `${prefix}[${i}]`, out));
    if (!v.length) out[prefix] = [];
  } else out[prefix || 'value'] = v;
  return out;
}

/** Word-level difference of two texts: <del> removed, <ins> added. */
export function wordDiff(a, b) {
  const tok = (t) => strip(t).split(/(\s+|[.,;:!?()"“”‘’])/).filter((x) => x !== '');
  const A = tok(a); const B = tok(b);
  if (A.length * B.length > 400000) return `<del>${esc(strip(a))}</del> <ins>${esc(strip(b))}</ins>`;
  const n = A.length; const m = B.length;
  const L = Array.from({ length: n + 1 }, () => new Uint16Array(m + 1));
  for (let i = n - 1; i >= 0; i--) for (let j = m - 1; j >= 0; j--) L[i][j] = A[i] === B[j] ? L[i + 1][j + 1] + 1 : Math.max(L[i + 1][j], L[i][j + 1]);
  let i = 0; let j = 0; let out = '';
  while (i < n && j < m) {
    if (A[i] === B[j]) { out += esc(A[i]); i++; j++; }
    else if (L[i + 1][j] >= L[i][j + 1]) out += `<del>${esc(A[i++])}</del>`;
    else out += `<ins>${esc(B[j++])}</ins>`;
  }
  while (i < n) out += `<del>${esc(A[i++])}</del>`;
  while (j < m) out += `<ins>${esc(B[j++])}</ins>`;
  return out.replace(/<\/del><del>/g, '').replace(/<\/ins><ins>/g, '');
}

const show = (v) => {
  if (v === undefined || v === null || v === '') return '<span class="muted">(empty)</span>';
  if (isImg(v)) return `<img class="diff-img" src="${esc(url(v))}" alt="">`;
  if (Array.isArray(v)) return v.length ? v.map((x) => (isImg(x) ? `<img class="diff-img" src="${esc(url(x))}" alt="">` : `<span class="chip">${esc(typeof x === 'object' ? JSON.stringify(x) : x)}</span>`)).join(' ') : '<span class="muted">(none)</span>';
  if (typeof v === 'boolean') return v ? 'Yes' : 'No';
  return esc(strip(v));
};

/**
 * Field-by-field comparison of two versions.
 * Returns { html, count }. Added fields are green, removed red, edited show both with word changes.
 */
export function diffView(before, after, { beforeLabel = 'Published', afterLabel = 'Proposed', labels = {} } = {}) {
  const a = flat(before ?? {}); const b = flat(after ?? {});
  const keys = [...new Set([...Object.keys(a), ...Object.keys(b)])];
  const rows = [];
  for (const k of keys) {
    const x = a[k]; const y = b[k];
    if (JSON.stringify(x ?? null) === JSON.stringify(y ?? null)) continue;
    if (after && !(k in b) && before) continue;   // partial drafts: a field the draft does not touch is unchanged
    const kind = x === undefined || x === null || x === '' ? 'added' : y === undefined || y === null || y === '' ? 'removed' : 'edited';
    let change;
    if (Array.isArray(x) || Array.isArray(y)) {
      const xs = (x || []).map(String); const ys = (y || []).map(String);
      const gone = xs.filter((v) => !ys.includes(v)); const added = ys.filter((v) => !xs.includes(v));
      change = `${added.length ? `<div class="diff-add"><strong>Added:</strong> ${show(added)}</div>` : ''}${gone.length ? `<div class="diff-del"><strong>Removed:</strong> ${show(gone)}</div>` : ''}${!added.length && !gone.length ? '<div class="small muted">Order changed</div>' : ''}`;
    } else if (isImg(x) || isImg(y)) {
      change = `${x ? `<div class="diff-del"><strong>Removed:</strong> ${show(x)}</div>` : ''}${y ? `<div class="diff-add"><strong>Added:</strong> ${show(y)}</div>` : ''}`;
    } else if (kind === 'edited' && (typeof x === 'string' || typeof y === 'string')) {
      change = `<div class="diff-words">${wordDiff(x, y)}</div>`;
    } else {
      change = `<div class="diff-del">${show(x)}</div><div class="diff-add">${show(y)}</div>`;
    }
    rows.push(`<tr class="diff-${kind}"><th>${esc(labels[k] || human(k))}<div class="small muted">${kind}</div></th><td>${change}</td></tr>`);
  }
  return {
    count: rows.length,
    html: rows.length ? `<div class="table-wrap"><table class="data diff-table"><thead><tr><th>Field</th><th>${esc(beforeLabel)} → ${esc(afterLabel)}</th></tr></thead><tbody>${rows.join('')}</tbody></table></div>`
      : '<p class="muted">No differences.</p>',
  };
}

// ================================================== version history ==
const ACTION = { original: 'Before version history', created: 'Created', edited: 'Edited by the administrator', published: 'Approved & published', deleted: 'Deleted', restored: 'Restored' };

/** Administrator: the versions of an item, compare any two, restore one to the live website. */
export async function historyPanel(kind, targetId, { title = 'Version history', onRestored } = {}) {
  const versions = await review('versions', { kind, target_id: String(targetId) });
  const d = document.createElement('dialog'); d.className = 'side-panel wide';
  const pick = new Set();
  d.innerHTML = `<form method="dialog"><header class="sp-head"><h2>${esc(title)}</h2><button type="button" class="icon-btn" data-close aria-label="Close">×</button></header>
    <div class="sp-body"><p class="small muted">Every published state is kept. Tick two versions to compare them, or restore one to the live website.</p>
    ${versions.length ? `<ul class="version-list">${versions.map((v, i) => `<li><label class="check"><input type="checkbox" data-pick="${v.id}">
      <span><strong>${esc(ACTION[v.action] || v.action)}</strong>${i === 0 ? ' <span class="badge ok">current</span>' : ''}<br><span class="small muted">${when(v.created_at)} · ${esc(v.actor_name || 'administrator / system')}${v.data?._restored_from ? ` · from version ${v.data._restored_from}` : ''}</span></span></label>
      ${v.data && (i > 0 || v.action === 'deleted') ? `<button type="button" class="btn small ghost" data-restore="${v.id}">Restore this version</button>` : ''}</li>`).join('')}</ul>`
      : '<p class="muted">No history yet. Versions are kept from the first change made after this feature was added.</p>'}
    <div data-compare class="mt-1"></div></div></form>`;
  document.body.appendChild(d); d.showModal();
  const close = () => { d.close(); d.remove(); };
  d.addEventListener('cancel', () => d.remove());
  d.addEventListener('click', async (e) => {
    if (e.target.closest('[data-close]')) return close();
    const r = e.target.closest('[data-restore]');
    if (r) {
      if (!(await confirmDialog('Restore this version?', 'It replaces what is on the website now. The current version stays in the history, so you can switch back.', 'Restore'))) return;
      try { await review('restore', { version_id: +r.dataset.restore }); toast('Restored. The website now shows that version.', 'success'); close(); onRestored?.(); } catch (err) { showError(err); }
    }
  });
  d.addEventListener('change', (e) => {
    const c = e.target.closest('[data-pick]'); if (!c) return;
    if (c.checked) pick.add(+c.dataset.pick); else pick.delete(+c.dataset.pick);
    const box = $('[data-compare]', d);
    if (pick.size !== 2) { box.innerHTML = pick.size > 2 ? '<p class="small muted">Tick exactly two versions.</p>' : ''; return; }
    const [newer, older] = [...pick].sort((x, y) => y - x).map((id) => versions.find((v) => v.id === id));
    box.innerHTML = `<h3 class="h5">${esc(ACTION[older.action] || older.action)} (${when(older.created_at)}) → ${esc(ACTION[newer.action] || newer.action)} (${when(newer.created_at)})</h3>${diffView(older.data, newer.data, { beforeLabel: 'Older', afterLabel: 'Newer' }).html}`;
  });
}

/** Record that a staff member opened a page (Activity log). Never blocks the page. */
export function logVisit(page, section) {
  invoke('activity', { action: 'visit', page, section }).catch(() => {});
}
