// FILE #717 · Drafts, approval and version history helpers for the admin editors · see docs/FILE-MAP.md
/* ==========================================================================
   CRDC Admin — Drafts & approval (shared by every editor)

   Employees and collaborators never change the public website directly:
   their editors save a DRAFT and then "Save & submit for review"
   (functions/v1/drafts). The administrator reviews, corrects, approves and
   publishes (functions/v1/review, and approvals.js). The server enforces all
   of this; these helpers only draw the buttons and the comparisons.
   ========================================================================== */
import { $, esc, url, money, fmtDateTime, toast, showError, confirmDialog, dialog } from '../components.js';
import { invoke } from '../database.js';
import { ctx } from './shell.js';
import { STATE, trace, style } from '../worktrace.js';
import { askForm, askValues, askOpen, reviewStyle, submittedNote } from '../workreview.js';

export const drafts = (action, body = {}) => invoke('drafts', { action, ...body });
export const review = (action, body = {}) => invoke('review', { action, ...body });

/** Staff work goes through drafts; the administrator edits the website directly. */
export const usesDrafts = () => !ctx.isAdmin();

/** The same steps everywhere (js/worktrace.js): In progress, Submitted for approval, Under administrator review... */
export const STATUS = STATE;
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
    case 'job': return `admin/jobs.html#${r.target_id}`;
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
  return `<div class="draft-bar is-${esc(rev.status)}">${statusPill(rev.status === 'pending' && rev.opened_at ? 'review' : rev.status)}
    <span class="small muted">${rev.submitted_at ? `Submitted ${when(rev.submitted_at)}` : `Last saved ${when(rev.updated_at)}`}</span>${fb}
    ${rev.status === 'pending' && !admin ? '<p class="small mb-0">Waiting for the administrator. You can withdraw it to make more changes.</p>' : ''}</div>`;
}

/** Footer buttons of an editor in draft mode. Preview sends nothing and changes no status. preview: false where the editor has its own. */
export function draftButtons(rev, { preview = true } = {}) {
  if (rev?.status === 'pending') return '<button type="button" class="btn ghost small" data-draft-withdraw>Withdraw to edit</button>';
  return `<label class="small draft-comment">Note for the administrator <input data-draft-comment value="${esc(rev?.author_comment || '')}" placeholder="Optional"></label>
    ${rev ? '<button type="button" class="btn ghost small" data-draft-discard>Delete this draft</button>' : ''}
    ${preview ? '<button type="button" class="btn ghost small" data-draft-preview>Preview</button>' : ''}
    <button type="button" class="btn small gold" data-draft-submit>Save &amp; submit for review</button>`;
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
    // Started from a job order in this tab: the draft counts as work in progress for it (asked again when it is submitted).
    const job = rev?.job_id ? null : workingJob();
    const send = (more) => drafts('save', { ...(rev ? { id: rev.id } : base), data, comment: comment(), ...more });
    const r = (await (job ? send({ job_id: job }).catch((err) => { if (!/job order/i.test(err.message)) throw err; workingJob(''); return send({}); }) : send({}))).revision;
    setRev(r);
    return r;
  };
  box.addEventListener('click', async (e) => {
    try {
      if (e.target.closest('[data-draft-submit]')) {
        const r = await save();
        const links = await askLinks(r); if (!links) return;
        const sent = (await drafts('submit', { id: r.id, comment: comment(), ...links })).revision;
        done?.();
        await submitted(sent);
      } else if (e.target.closest('[data-draft-preview]')) {
        await previewDraft(base, getRev(), await collect());
      } else if (e.target.closest('[data-draft-withdraw]')) {
        setRev((await drafts('withdraw', { id: getRev().id })).revision);
        toast('Withdrawn. You can edit it again and resubmit.');
        done?.(true);
      } else if (e.target.closest('[data-draft-discard]')) {
        const x = getRev(); const no = x?.no ? ` (CRDC-SUB-${String(x.no).padStart(4, '0')})` : '';
        if (!(await confirmDialog('Delete this draft?', `“${x?.title || 'Your draft'}”${no}. Only this draft is deleted. The website, the job order and your other drafts stay as they are.${x?.job_id ? ' You can bring it back from “Draft history” in the job order.' : ''}`, 'Delete the draft'))) return;
        await drafts('discard', { id: getRev().id });
        toast('The draft is deleted.');
        done?.();
      }
    } catch (err) { showError(err, $('[data-sp-status]', box) || undefined); }
  });
  return save;
}

/** The job order this person works on in this tab (js/jobs.js notes it). */
function workingJob(set) {
  try { if (set !== undefined) sessionStorage.removeItem('crdc-job'); return sessionStorage.getItem('crdc-job') || null; } catch { return null; }
}

/** The page as it would look, drawn from what is in the editor now. Nothing is saved or sent. */
async function previewDraft(base, rev, data) {
  const { compareView } = await import('./compare.js'); const kind = rev?.kind || base.kind; const target = rev ? rev.target_id : base.target_id || null;
  const row = kind === 'site_settings' ? data : { ...(rev?.base || {}), ...data }; const v = compareView({ kind, target, before: null, after: row, preview: true });
  const p = dialog({ title: 'Preview', body: `<p class="small muted">This is only a preview. Nothing is sent for review, and the website does not change.</p>${v.html}`, actions: [{ label: 'Close the preview', value: null, ghost: true }] });
  const d = [...document.querySelectorAll('dialog.modal')].at(-1); d.classList.add('modal-wide'); v.wire(d); await p;
}

/** Sent: the IDs and the link of its review page, while this browser makes the pictures of before and after. */
async function submitted(sent) {
  reviewStyle(); if (!sent.review) { toast('Submitted for review.', 'success'); return; }
  const p = dialog({ title: 'Submitted for review', body: `${submittedNote({ code: sent.code, page: sent.review })}<p class="small" data-pics role="status"></p>`, actions: [{ label: 'Close', value: null }] });
  const d = [...document.querySelectorAll('dialog.modal')].at(-1); const say = (t) => { const x = $('[data-pics]', d); if (x) x.textContent = t; };
  // Whoever closes this goes on working; the pictures are made as long as this page stays open, else by the first reviewer's browser.
  (async () => {
    if (sent.kind === 'import') return;
    say('Pictures of before and after are being made for the review page. You can close this window and go on.');
    const { makePictures } = await import('./pageshot.js'); const n = (await makePictures(await trace('review_open', { id: sent.review.key }), (t) => say(`Pictures of before and after are being made for the review page. ${t}. You can close this window and go on.`))).length;
    say(n ? 'The pictures of before and after are on the review page.' : '');
  })().catch((e) => { console.warn('Pictures:', e?.message || e); say(''); });
  await p;
}

/** Before submitting: which job order is this for, what was done for each of its instructions, and what was changed besides? Nothing is asked of people without job orders. */
async function askLinks(rev) {
  const { jobs, now } = await trace('options', { id: rev.id }); if (!jobs.length) return {};
  reviewStyle();
  const first = now?.job_id || (jobs.length === 1 ? jobs[0].id : '');
  const ask = (id) => { const j = jobs.find((x) => x.id === id); const same = now?.job_id === id;
    const last = !same ? [] : now.said.length ? now.said : now.tasks.map((t) => ({ ref: `t${t}`, how: 'done' }));
    return !j ? '' : `${j.group ? `<p class="small mb-0">Group: ${esc(j.group.name)} (${esc(j.group.code)})</p>` : ''}${askForm(j.asks, last, now?.extra || '')}`; };
  const p = dialog({ title: 'Save & submit for review', body: `<div class="field"><label for="sub-job">Job order</label><select id="sub-job" data-sub-job><option value="">Not for a job order</option>${jobs.map((j) => `<option value="${esc(j.id)}" ${j.id === first ? 'selected' : ''}>${esc(`${j.code}: ${j.title}`)}</option>`).join('')}</select></div><div data-sub-ask>${ask(first)}</div><p class="small" data-sub-open role="status"></p>`,
    actions: [{ label: 'Back', value: null, ghost: true }, { label: 'Submit for review', collect: (d) => ({ job_id: $('[data-sub-job]', d).value, ...askValues(d) }) }] });
  const d = [...document.querySelectorAll('dialog.modal')].at(-1); const open = () => { const n = askOpen(d); $('[data-sub-open]', d).textContent = n ? `${n} ${n === 1 ? 'line has' : 'lines have'} no answer yet. The reviewer sees that nothing was said about ${n === 1 ? 'it' : 'them'}.` : ''; };
  d.addEventListener('change', (e) => { if (e.target.matches('[data-sub-job]')) $('[data-sub-ask]', d).innerHTML = ask(e.target.value); open(); }); open();
  return p;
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
const human = (k) => k.replace(/^data\./, '').replace(/_paise$/, '').replace(/\[(\d+)\]/g, (_, n) => ` ${+n + 1}`).replace(/[._]/g, ' ').replace(/\b\w/, (c) => c.toUpperCase());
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

/** Word-level difference of two texts, one side each: [before with <del>, after with <ins>]. */
export function wordSides(a, b) {
  const tok = (t) => strip(t).split(/(\s+|[.,;:!?()"“”‘’])/).filter((x) => x !== '');
  const A = tok(a); const B = tok(b);
  if (A.length * B.length > 400000) return [`<del>${esc(strip(a))}</del>`, `<ins>${esc(strip(b))}</ins>`];
  const n = A.length; const m = B.length;
  const L = Array.from({ length: n + 1 }, () => new Uint16Array(m + 1));
  for (let i = n - 1; i >= 0; i--) for (let j = m - 1; j >= 0; j--) L[i][j] = A[i] === B[j] ? L[i + 1][j + 1] + 1 : Math.max(L[i + 1][j], L[i][j + 1]);
  let i = 0; let j = 0; let x = ''; let y = '';
  while (i < n || j < m) {
    if (i < n && j < m && A[i] === B[j]) { x += esc(A[i++]); y += esc(B[j++]); }
    else if (j >= m || (i < n && L[i + 1][j] >= L[i][j + 1])) x += `<del>${esc(A[i++])}</del>`;
    else y += `<ins>${esc(B[j++])}</ins>`;
  }
  return [x.replace(/<\/del><del>/g, ''), y.replace(/<\/ins><ins>/g, '')];
}

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;
const plain = (v, key = '', names = {}) => {
  if (typeof v === 'boolean') return v ? 'Yes' : 'No';
  if (typeof v === 'number' && /_paise$/.test(key)) return money(v);
  if (typeof v === 'string' && UUID.test(v)) return names[v] || `(${v.slice(0, 8)}…)`;
  if (typeof v === 'string' && /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}/.test(v)) return fmtDateTime(v);
  if (typeof v === 'string' && /(^|_|\.)(status|stage|payment_choice|approval)$/.test(key)) return v.replace(/_/g, ' ');
  return typeof v === 'object' && v !== null ? JSON.stringify(v) : String(v);
};
const show = (v, key, names) => {
  if (v === undefined || v === null || v === '') return '<span class="muted">(empty)</span>';
  if (isImg(v)) return `<img class="diff-img" src="${esc(url(v))}" alt="">`;
  if (typeof v === 'string' && /\.(mp4|webm|mov|m4v)(\?|$)/i.test(v)) return `<video class="diff-img" src="${esc(url(v))}" controls muted playsinline preload="metadata"></video>`;
  if (Array.isArray(v)) return v.length ? v.map((x) => (isImg(x) ? show(x) : `<span class="chip">${esc(plain(x, key, names))}</span>`)).join(' ') : '<span class="muted">(none)</span>';
  return esc(strip(plain(v, key, names)));
};

/**
 * Field-by-field comparison of two versions, before and after side by side.
 * Returns { html, count }. names: { id: name } for values that are ids. gone: the whole item is taken away.
 */
export function diffView(before, after, { beforeLabel = 'Published', afterLabel = 'Proposed', labels = {}, names = {}, gone = false } = {}) {
  const a = flat(before ?? {}); const b = flat(after ?? {});
  const keys = [...new Set([...Object.keys(a), ...Object.keys(b)])];
  const rows = [];
  const none = (v) => v === undefined || v === null || v === '' || (Array.isArray(v) && !v.length);
  for (const k of keys) {
    const x = a[k]; const y = b[k];
    if (JSON.stringify(x ?? null) === JSON.stringify(y ?? null) || (none(x) && none(y))) continue;
    if (!gone && !(k in b) && before && !/\[\d+\]/.test(k)) continue;   // partial drafts: a field the draft does not touch is unchanged
    const kind = none(x) ? 'added' : none(y) ? 'removed' : 'edited';
    let l; let r;
    if (Array.isArray(x) && Array.isArray(y)) {
      const sx = x.map((v) => JSON.stringify(v)); const sy = y.map((v) => JSON.stringify(v));
      const list = (vs, other, cls) => vs.map((v) => `<span class="${other.includes(JSON.stringify(v)) ? '' : cls}">${show([v], k, names)}</span>`).join(' ');
      l = list(x, sy, 'is-gone'); r = list(y, sx, 'is-new');
    } else if (kind === 'edited' && typeof x === 'string' && typeof y === 'string' && !isImg(x) && !isImg(y) && !UUID.test(x) && !UUID.test(y) && plain(x, k) === x && plain(y, k) === y) [l, r] = wordSides(x, y);
    else { l = show(x, k, names); r = show(y, k, names); }
    rows.push(`<tr class="diff-${kind}"><th scope="row">${esc(labels[k] || human(k))}<div class="small muted">${{ added: 'new', removed: 'taken away', edited: 'changed' }[kind]}</div></th><td class="diff-was" data-label="${esc(beforeLabel)}"><div class="diff-words">${l}</div></td><td class="diff-now" data-label="${esc(afterLabel)}"><div class="diff-words">${r}</div></td></tr>`);
  }
  return {
    count: rows.length,
    html: rows.length ? `<table class="data diff-table"><thead><tr><th>Field</th><th>${esc(beforeLabel)}</th><th>${esc(afterLabel)}</th></tr></thead><tbody>${rows.join('')}</tbody></table>`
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
