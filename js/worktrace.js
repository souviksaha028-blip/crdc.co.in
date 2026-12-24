// FILE #559 · Tracing work: statuses, group activity, asked against done, a submission with its versions, a person's history, approved drafts · see docs/FILE-MAP.md
/* ==========================================================================
   CRDC — Tracing work (functions/v1/trace, api/lib/Trace.php)

   Shared by the job orders (js/jobs.js, also in a student's account), Pending
   approvals, "Work history & drafts" and the strip "Approved drafts" in each
   part of the administration. What each person may see is decided on the server.
   The page comparison (js/admin/compare.js) is loaded only when it is needed.
   ========================================================================== */
import { $, $$, esc, url, fmtDate, toast, showError, dialog, confirmDialog } from './components.js';
import { invoke } from './database.js';

export const trace = (action, body = {}) => invoke('trace', { action, ...body });

/** The one list of steps, the same everywhere. */
export const STATE = {
  draft: ['In progress', 'info'], pending: ['Submitted for approval', 'warn'], review: ['Under administrator review', 'warn'], admin_draft: ['Under administrator review', 'warn'], checked: ['Passed the first check', 'info'],
  changes_requested: ['Changes requested', 'sold'], rejected: ['Rejected', 'sold'], accepted: ['Approved', 'ok'], stored: ['Saved as draft', 'ok'], approved: ['Published', 'ok'], withdrawn: ['Withdrawn', 'info'], discarded: ['Discarded', 'info'],
};
export const pill = (s) => `<span class="badge ${STATE[s]?.[1] || 'info'}">${esc(STATE[s]?.[0] || s)}</span>`;
export const when = (d) => (d ? esc(fmtDate(d, { dateStyle: 'medium', timeStyle: 'short' })) : '');
export const way = (p) => esc(p).replace(/ &gt; /g, ' <span aria-hidden="true">›</span> ');
const inAdmin = () => document.body.dataset.area === 'admin';
const id = (code) => `<code class="tr-id">${esc(code || '')}</code>`;

/** The stylesheet of these parts, on pages that do not name it. */
export function style() {
  if ($('link[href*="worktrace.css"]')) return;
  const l = document.createElement('link'); l.rel = 'stylesheet'; l.href = url('css/worktrace.css'); document.head.append(l);
}

/** Where the work was made: the editor of that page or record. d: a submission or an approved draft. */
export async function placeUrl(d, { closed = false } = {}) {
  if (d.kind === 'job') return `${inAdmin() ? 'admin' : 'customer'}/jobs.html#${d.target_id}`;
  const { editorUrl } = await import('./admin/review.js');
  const sec = d.places?.find((p) => p.id && p.id !== 'field')?.id;
  const design = /^design:/.test(d.target_id || '');
  if (d.saved_id && d.state === 'draft') return `admin/design.html?page=${encodeURIComponent(d.target_id.slice(7))}&design=saved:${d.saved_id}${sec ? `&section=${encodeURIComponent(sec)}` : ''}`;
  let u = editorUrl({ id: d.revision_id || d.id, kind: d.kind, section: d.section, target_id: d.target_id, data: { collection: d.collection } });
  if (u && (closed || design)) u = u.replace(/([?&])revision=[^&]*&?/, '$1').replace(/[?&]$/, '');
  if (u && design && !closed && !d.saved_id) u += `${u.includes('?') ? '&' : '?'}revision=${d.revision_id || d.id}`;
  return u && design && sec ? `${u}${u.includes('?') ? '&' : '?'}section=${encodeURIComponent(sec)}` : u;
}

// ------------------------------------------------- the chain of references --
/** Place, person, group, job order, project: what every submission and every approved draft is connected with. */
export function chain(t, { links = true } = {}) {
  const row = (k, v) => (v ? `<div><dt>${k}</dt><dd>${v}</dd></div>` : '');
  const a = (href, x) => (links && inAdmin() ? `<a href="${url(href)}">${x}</a>` : x);
  return `<dl class="tr-chain">${row('Original place', way(t.place))}
    ${row('Made by', `${a(`admin/work.html#person=${t.person.id}`, esc(t.person.name))} ${id(t.person.code)}`)}
    ${row('Group', t.group ? `${esc(t.group.name || '')} ${id(t.group.code)}` : '<span class="muted">Not for a group</span>')}
    ${row('Job order', t.job ? `${a(`admin/jobs.html#${t.job.id}`, esc(t.job.title || t.job.code))} ${id(t.job.code)}` : '<span class="muted">Not linked to a job order</span>')}
    ${row('Project', t.project ? `${esc(t.project.title || '')} ${id(t.project.code)}` : '')}</dl>`;
}

// ------------------------------------------------------ inside a job order --
/** One line per person: work area, what was changed, where it stands. acts(p): the buttons for that person. */
export function groupActivity(j, { status, acts }) {
  const w = new Map(j.work.rows.map((r) => [r.id, r]));
  const line = (p) => {
    const r = w.get(p.id) || { submissions: [] }; const subs = r.submissions; const last = subs[0];
    const what = subs.slice(0, 4).map((s) => `<li><button type="button" class="link" data-tr-sub="${s.id}">${s.kind === 'job' ? 'Work handed in' : esc(s.title || 'Change')}</button> ${id(s.code)} ${pill(s.state)}${s.changes.length ? `<span class="small">${esc(s.changes.slice(0, 4).join(', '))}${s.changes.length > 4 ? ` and ${s.changes.length - 4} more` : ''}</span>` : ''}${s.draft ? `<span class="small">Draft ${id(s.draft.code)}</span>` : ''}</li>`).join('');
    const decided = subs.find((s) => s.by);
    return `<tr data-tr-person="${esc(p.id)}"><td data-label="Employee">${r.open ? `<a class="strong" href="#${j.id}/person/${p.id}">${esc(p.name)}</a>` : `<strong>${esc(p.name)}</strong>`}${id(p.code)}</td>
      <td data-label="Work area">${p.area ? `<strong>${esc(p.area)}</strong>` : p.task ? '' : '<span class="muted">Not named</span>'}${p.task ? `<span class="small">${esc(p.task)}</span>` : ''}</td>
      <td data-label="Changes made">${what ? `<ul class="tr-changes">${what}</ul>` : `<span class="muted">${r.open ? 'Nothing sent yet' : 'Only for those who look after this job order'}</span>`}</td>
      <td data-label="Status">${status(p)}${last && last.kind !== 'job' ? pill(last.state) : ''}${decided ? `<span class="small muted">Decided by ${esc(decided.by)}, ${when(decided.decided_at)}</span>` : ''}<span class="small muted">${r.last_at ? `Last activity ${when(r.last_at)}` : p.seen ? 'Has seen it' : 'Has not opened it yet'}</span></td></tr>${acts(p) ? `<tr class="tr-acts"><td colspan="4">${acts(p)}</td></tr>` : ''}`;
  };
  return `<section class="tr-box" data-tr-group><h3 class="h5">Group activity and work history</h3>
    <p class="small mb-0">Job order ${id(j.code)} ${j.group ? `Group ${esc(j.group.name)} ${id(j.group.code)}` : 'No group: given to each person by name'}</p>
    <table class="data tr-table"><thead><tr><th>Employee</th><th>Programme or work area</th><th>Changes made</th><th>Status</th></tr></thead><tbody>${j.people.map(line).join('')}</tbody></table></section>`;
}

/** What the job order asked for, beside what was done; what nobody asked for; what is still missing. */
export function askedDone(j) {
  const { tasks, extra, rows } = j.work; if (!tasks.length && !extra.length) return '';
  const subs = new Map(rows.flatMap((r) => r.submissions.map((s) => [s.id, s]))); const name = (s) => j.people.find((p) => p.id === s.who)?.name || '';
  const see = (sid) => { const s = subs.get(sid); return s ? `<button type="button" class="link small" data-tr-sub="${s.id}">${s.kind === 'job' ? 'Work handed in' : 'Before and after'} ${esc(s.code)}</button>` : ''; };
  const S = { done: ['Done', 'ok'], working: ['Sent, not approved yet', 'warn'], open: ['Not done', 'sold'] };
  const n = (k) => tasks.filter((t) => t.state === k).length;
  return `<section class="tr-box" data-tr-asked><h3 class="h5">Asked for and done</h3>
    <p class="tr-sum"><span class="is-ok">${n('done')} done</span>${n('working') ? `<span class="is-wait">${n('working')} sent</span>` : ''}<span class="${n('open') ? 'is-no' : ''}">${n('open')} not done</span><span class="${extra.length ? 'is-more' : ''}">${extra.length} not asked for</span></p>
    ${tasks.length ? `<ul class="tr-tasks">${tasks.map((t) => `<li class="is-${t.state}"><label><input type="checkbox" data-tr-task="${t.id}" ${t.ticked ? 'checked' : ''} ${t.may && !j.cancelled ? '' : 'disabled'}><span>${esc(t.text)}${t.person ? ` <small>for ${esc(t.person.name)}</small>` : ''}</span></label>
      <span class="tr-right"><span class="badge ${S[t.state][1]}">${S[t.state][0]}</span>${t.by ? `<small class="muted">${esc(t.by)}, ${when(t.at)}</small>` : ''}${t.submissions.map(see).join('')}</span></li>`).join('')}</ul>` : ''}
    ${extra.length ? `<h4 class="tr-h">Changed without being asked for</h4><ul class="tr-tasks">${extra.map((x) => { const s = subs.get(x.id); return `<li class="is-extra"><span><strong>${esc(name(s))}</strong>: ${s.extra ? esc(s.extra) : `${esc(s.title || 'a change')}${s.changes.length ? ` (${esc(s.changes.slice(0, 5).join(', '))})` : ''}`}${s.extra && x.all ? ` <small class="muted">${esc(s.title || '')}</small>` : ''}</span><span class="tr-right">${pill(s.state)}${see(s.id)}</span></li>`; }).join('')}</ul>` : ''}</section>`;
}

// ------------------------------------------------- one submission, looked at --
const fileList = (files = []) => (files.length ? `<ul class="tr-files">${files.map((f) => { const u = f.url ? url(`api/storage/v1${f.url}`) : null; return `<li>${u ? `<a href="${esc(u)}" target="_blank" rel="noopener">${/^image\//.test(f.type) ? `<img src="${esc(u)}" alt="${esc(f.name)}" loading="lazy">` : `<span>${esc(f.name)}</span>`}</a>` : esc(f.name)}</li>`; }).join('')}</ul>` : '');
/** Work handed in for a job order: the words and the files. */
export const jobWork = (d) => `<div class="tr-work">${d?.text ? `<p>${esc(d.text)}</p>` : '<p class="muted">No words with it.</p>'}${fileList(d?.files)}</div>`;

/** Before and after of two states of the same item. Returns { html, wire(root) }. */
export async function beforeAfter(s, before, after, names, labels = {}) {
  if (s.kind === 'job') return { html: `${before ? `<h4 class="tr-h">${esc(labels.before || 'Before')}</h4>${jobWork(before)}<h4 class="tr-h">${esc(labels.after || 'After')}</h4>` : ''}${jobWork(after)}`, wire: () => {} };
  if (s.kind === 'import') return { html: '<p>Starter content.</p>', wire: () => {} };
  const { compareView } = await import('./admin/compare.js');
  return compareView({ kind: s.kind, target: s.target_id, before, after: s.op === 'delete' ? null : after, names, beforeLabel: labels.before || 'before the change', afterLabel: labels.after || 'as submitted' });
}

const DECIDED = { accepted: 'Approved', approved: 'Approved and published', changes_requested: 'Changes requested', rejected: 'Rejected', withdrawn: 'Withdrawn' };
/** The versions somebody sent, with a way to compare any two. */
export const roundList = (t) => (t.rounds.length ? `<ol class="tr-rounds" reversed>${t.rounds.map((v) => `<li><strong>Version ${v.round}</strong> ${id(v.code)} <span class="small muted">${when(v.at)}</span>${v.comment ? `<div class="small">“${esc(v.comment)}”</div>` : ''}${v.places.length ? `<div class="small">${esc(v.places.map((p) => p.label).slice(0, 6).join(', '))}</div>` : ''}
    ${v.decision ? `<div class="small"><strong>${DECIDED[v.decision] || esc(v.decision)}</strong>${v.by ? ` by ${esc(v.by)}` : ''}${v.feedback ? `: ${esc(v.feedback)}` : ''}</div>` : ''}</li>`).join('')}</ol>` : '<p class="small muted">Not sent yet.</p>');
const versionPick = (t, sid) => (t.rounds.length > 1 ? `<form class="tr-pick" data-tr-compare="${esc(sid)}"><label>Compare version <select name="a">${t.rounds.slice(1).map((v) => `<option value="${v.round}">${v.round}</option>`).join('')}</select></label><label>with <select name="b">${t.rounds.slice(0, -1).map((v) => `<option value="${v.round}">${v.round}</option>`).join('')}</select></label><button class="btn small ghost" type="submit">Compare</button></form>` : '');

/** Versions of a submission: the list, and comparing two of them. */
export const versionsBox = (t, sid) => roundList(t) + versionPick(t, sid);
document.addEventListener('submit', async (e) => {
  const f = e.target.closest('[data-tr-compare]'); if (!f) return; e.preventDefault();
  const a = +f.a.value; const b = +f.b.value; if (a === b) return toast('Choose two different versions.');
  try {
    const [x, y] = await Promise.all([Math.min(a, b), Math.max(a, b)].map((round) => trace('submission', { id: f.dataset.trCompare, round })));
    const c = await beforeAfter(x.submission, x.after, y.after, { ...x.names, ...y.names }, { before: `version ${x.submission.round}`, after: `version ${y.submission.round}` });
    dialog({ title: `Version ${x.submission.round} and version ${y.submission.round}`, body: `<div class="tr-dialog">${c.html}</div>` }); const d = $$('dialog.modal').at(-1); d.classList.add('modal-wide'); c.wire(d);
  } catch (err) { showError(err); }
});

/** Open one submission: before and after, whom and what it belongs to, its versions. onChange after its links were corrected. */
export async function openSubmission(sid, { onChange } = {}) {
  style();
  const r = await trace('submission', { id: sid }); const s = r.submission; const admin = inAdmin() && (await import('./admin/shell.js')).ctx.isAdmin();
  const c = await beforeAfter(s, r.before, r.after, r.names); const closed = !['draft', 'pending', 'changes_requested', 'withdrawn'].includes(s.status);
  const place = admin || s.mine ? await placeUrl({ ...s, revision_id: s.id }, { closed: closed && !admin }) : null;
  const p = dialog({ title: s.title || 'Submission', body: `<div class="tr-dialog"><p>${id(s.code)} ${pill(s.state)}</p>${chain(s)}
      ${s.comment ? `<p><strong>What they wrote:</strong> ${esc(s.comment)}</p>` : ''}${s.extra ? `<p class="notice warn"><strong>Changed without being asked for:</strong> ${esc(s.extra)}</p>` : ''}${s.feedback ? `<p><strong>Administrator:</strong> ${esc(s.feedback)}</p>` : ''}
      <p class="flex">${place ? `<a class="btn small ghost" href="${url(place)}">Open where it was made</a>` : ''}${admin && s.status !== 'draft' ? `<a class="btn small ghost" href="${url(`admin/approvals.html#${s.id}`)}">Open in Pending approvals</a>` : ''}</p>
      ${s.asked.length ? `<details class="tr-more" ${s.asked.some((t) => t.on) ? '' : 'open'}><summary>What it answers in the job order</summary>${s.asked.map((t) => `<label class="check"><input type="checkbox" data-tr-ans="${t.id}" ${t.on ? 'checked' : ''} ${s.mine && !admin ? 'disabled' : ''}> ${esc(t.text)}</label>`).join('')}</details>` : ''}
      ${s.kind === 'job' ? '<h4 class="tr-h">Work handed in</h4>' : ''}${c.html}<h4 class="tr-h">Versions</h4>${versionsBox(s, s.id)}</div>` });
  const d = $$('dialog.modal').at(-1); d.classList.add('modal-wide'); c.wire(d); let changed = false;
  d.addEventListener('change', async (e) => { if (!e.target.matches('[data-tr-ans]')) return; try { await trace('link', { id: s.id, tasks: $$('[data-tr-ans]:checked', d).map((x) => +x.dataset.trAns) }); changed = true; toast('Saved.', 'success'); } catch (err) { showError(err); } });
  await p; if (changed) onChange?.();
}

// ------------------------------------------------------ a person's history --
const WHAT = {
  'job.given': 'was given a job order', 'job.accepted': 'accepted the job', 'job.in_progress': 'started the work', 'job.done': 'finished the job', 'job.checked': 'work passed the first check', 'job.returned': 'was asked for corrections', 'job.rejected': 'work was not accepted', 'job.completed': 'job done', 'job.reopened': 'job opened again',
  'job.declined': 'could not take the job', 'job.asked': 'asked: cannot do it right now', 'job.later': 'got more time', 'job.released': 'was released from the job', 'job.kept': 'was asked to do it as planned', 'job.new': 'was asked again', 'job.note': 'wrote a note',
  'sub.draft': 'worked on', 'sub.pending': 'submitted for approval', 'sub.review': 'under administrator review', 'sub.checked': 'passed the first check', 'sub.changes_requested': 'changes requested', 'sub.rejected': 'rejected', 'sub.accepted': 'approved', 'sub.stored': 'saved as a draft', 'sub.approved': 'published', 'sub.admin_draft': 'corrected by the administrator', 'sub.discarded': 'threw the draft away', 'sub.withdrawn': 'withdrawn',
};
const FILTERS = [['', 'Everything'], ['job', 'Assigned work'], ['sent', 'Submitted'], ['ok', 'Approved and drafts'], ['no', 'Changes or rejected']];
const inFilter = (e, f) => !f || (f === 'job' ? e.what.startsWith('job.') : f === 'sent' ? e.what === 'sub.pending' : f === 'ok' ? ['sub.accepted', 'sub.stored', 'sub.approved', 'job.completed'].includes(e.what) : ['sub.changes_requested', 'sub.rejected', 'job.returned', 'job.rejected'].includes(e.what));
export const TYPE = { administrator: 'Administrator', employee: 'Employee', staff: 'Staff', assistant: 'Assistant', teacher: 'Teacher', collaborator: 'Artist collaborator', student_collaborator: 'Student collaborator', student: 'Student' };

/** Everything one person did, newest first, a day at a time. job: only within that job order. */
export async function personHistory(el, who, { job = '', back = '' } = {}) {
  style(); el.innerHTML = '<p class="muted">Loading…</p>';
  const r = await trace('person', { id: who, job }); const p = r.person; let f = ''; let n = 60; let log = (e) => e.action.replace(/[._]/g, ' ');
  if (inAdmin()) { const m = await import('./admin/activity.js'); log = (e) => `${m.actionLabel({ action: e.action, entity: e.entity, detail: {} })} (${m.sectionName(e.section)})`; }
  const jobHref = (j) => `${url(`${inAdmin() ? 'admin' : 'customer'}/jobs.html`)}#${j.id}`;
  const item = (e) => `<li class="is-${e.what.split('.')[1] || 'log'}"><time datetime="${esc(e.at)}">${esc(fmtDate(e.at, { timeStyle: 'short' }))}</time><div><p><strong>${esc(e.what === 'log' ? log(e) : WHAT[e.what] || e.what).replace(/^./, (c) => c.toUpperCase())}</strong>${e.times ? ` <span class="small muted">saved ${e.times} times</span>` : ''}${e.by ? ` <span class="small muted">by ${esc(e.by)}</span>` : ''}</p>
      ${e.title ? `<p>${e.submission ? `<button type="button" class="link" data-tr-sub="${e.submission.id}">${esc(e.title)}</button>` : e.job && e.what.startsWith('job.') ? `<a href="${jobHref(e.job)}">${esc(e.title)}</a>` : esc(e.title)} ${e.submission ? id(e.submission.code) : ''} ${e.job ? id(e.job.code) : ''}</p>` : ''}
      ${e.changes?.length ? `<p class="small">Changed: ${esc(e.changes.slice(0, 8).join(', '))}${e.changes.length > 8 ? ` and ${e.changes.length - 8} more` : ''}</p>` : ''}${e.text ? `<p class="small tr-said">${esc(e.text)}</p>` : ''}${e.files ? `<p class="small muted">${e.files} ${e.files === 1 ? 'file' : 'files'}</p>` : ''}</div></li>`;
  const list = () => {
    const l = r.events.filter((e) => inFilter(e, f)); let day = '';
    $('[data-tr-list]', el).innerHTML = l.slice(0, n).map((e) => { const d = fmtDate(e.at, { dateStyle: 'full' }); const h = d === day ? '' : `${day ? '</ol>' : ''}<h4 class="tr-day">${esc(d)}</h4><ol class="tr-events">`; day = d; return h + item(e); }).join('') + (l.length ? '</ol>' : '<p class="empty">Nothing here yet.</p>') + (l.length > n ? '<p><button type="button" class="btn small ghost" data-tr-older>Show older activity</button></p>' : '');
  };
  el.innerHTML = `${back ? `<p><a class="link small" href="${esc(back)}">← Back</a></p>` : ''}<div class="tr-who"><h2 class="h3">${r.mine ? 'My work history' : esc(p.name)}</h2><p class="mb-0">${id(p.code)} ${esc([TYPE[p.type], p.about].filter(Boolean).join(', '))}${p.groups.map((g) => ` · ${esc(g.name)} ${id(g.code)}`).join('')}</p>${job ? `<p class="small muted mb-0">Only this job order.</p>` : ''}</div>
    <div class="filters mt-1" role="group" aria-label="Show">${FILTERS.map(([k, l]) => `<button type="button" class="chip ${k === f ? 'is-active' : ''}" data-tr-f="${k}">${l} <small>${r.events.filter((e) => inFilter(e, k)).length}</small></button>`).join('')}</div>
    ${r.jobs.length && !job ? `<details class="tr-more"><summary>Job orders (${r.jobs.length})</summary><ul class="plain-list">${r.jobs.map((j) => `<li><a href="${jobHref(j)}">${esc(j.title)}</a> ${id(j.code)}${j.area ? ` <span class="small">${esc(j.area)}</span>` : ''}</li>`).join('')}</ul></details>` : ''}<div data-tr-list></div>`;
  list();
  el.onclick = (e) => {
    const b = e.target.closest('[data-tr-f]'); if (b) { f = b.dataset.trF; n = 60; $$('[data-tr-f]', el).forEach((x) => x.classList.toggle('is-active', x === b)); list(); }
    else if (e.target.closest('[data-tr-older]')) { n += 100; list(); }
    else if (e.target.closest('[data-tr-sub]')) { e.stopPropagation(); openSubmission(e.target.closest('[data-tr-sub]').dataset.trSub).catch(showError); }
  };
}

// --------------------------------------------------------- approved drafts --
const DRAFT = { draft: ['Saved as draft', 'ok'], published: ['Published', 'ok'], removed: ['Removed', 'sold'] };
const AGAIN = (d) => (d.reopened ? ' <span class="badge warn">Open again</span>' : '');
const REOPEN = (d) => (d.job ? 'Reopen the job' : 'Open again for changes');
export const draftCard = (d) => `<article class="tr-draft" data-tr-draft="${d.id}"><div class="tr-draft-h"><div>${id(d.code)} <span class="badge ${DRAFT[d.state][1]}">${DRAFT[d.state][0]}</span>${AGAIN(d)}<h4>${esc(d.title || d.code)}</h4><p class="small mb-0">${way(d.place)}</p></div></div>
    <p class="small tr-line">Made by <strong>${esc(d.person.name)}</strong> ${id(d.person.code)}${d.group ? `, group ${esc(d.group.name || '')} ${id(d.group.code)}` : ''}${d.job ? `, job order ${id(d.job.code)}` : ''}. Approved by ${esc(d.approver.name)}, ${when(d.approved_at)}. Version ${d.version}.</p>
    <div class="flex"><button type="button" class="btn small ghost" data-tr-draft-see="${d.id}">Who made it, before and after</button>${d.state === 'draft' && d.kind !== 'job' ? `<button type="button" class="btn small" data-tr-draft-open="${d.id}">Open the draft</button>` : ''}${d.state === 'draft' && !d.reopened ? `<button type="button" class="btn small ghost" data-tr-draft-again="${d.id}">${REOPEN(d)}</button>` : ''}</div></article>`;

/** One approved draft: the whole trace, its versions, and what can be done with it. */
export async function openDraft(did, { onChange } = {}) {
  style(); const r = await trace('draft', { id: did }); const d = r.draft; const now = r.versions[0];
  const c = await beforeAfter(d, r.before, now.data, r.names, { before: 'before the change', after: `draft, version ${now.version}` });
  const place = await placeUrl(d);
  const p = dialog({ title: `${d.code}: ${d.title || ''}`, body: `<div class="tr-dialog"><p><span class="badge ${DRAFT[d.state][1]}">${DRAFT[d.state][0]}</span>${AGAIN(d)}</p>${d.reopened ? `<p class="notice">${esc(d.person.name)} is working on it again. This draft gets a new version when you approve the work and save it.</p>` : ''}${chain(d)}
      <dl class="tr-chain"><div><dt>Submission</dt><dd><button type="button" class="link" data-tr-sub="${d.revision_id}">${esc(d.submission)}</button>${d.approved_version ? ` ${id(d.approved_version)}` : ''}</dd></div><div><dt>Approved by</dt><dd>${esc(d.approver.name)} ${id(d.approver.code)}<br><span class="small muted">${when(d.approved_at)}</span></dd></div><div><dt>Draft made</dt><dd>${when(d.created_at)}</dd></div><div><dt>Version</dt><dd>${d.version}</dd></div>${d.published_at ? `<div><dt>Published</dt><dd>${when(d.published_at)}</dd></div>` : ''}</dl>
      ${d.description ? `<p><strong>What was changed:</strong> ${esc(d.description)}</p>` : d.places.length ? `<p><strong>What was changed:</strong> ${esc(d.places.map((x) => x.label).join(', '))}</p>` : ''}${d.extra ? `<p class="notice warn"><strong>Changed without being asked for:</strong> ${esc(d.extra)}</p>` : ''}
      <p class="flex">${d.state === 'draft' ? `<a class="btn small" href="${url(place)}">${d.kind === 'job' ? 'Open the job order' : 'Open the draft where it was made'}</a>${d.kind === 'job' || d.reopened ? '' : '<button type="button" class="btn small gold" data-dr-publish>Publish on the website</button>'}${d.reopened ? '' : `<button type="button" class="btn small ghost" data-dr-reopen>${REOPEN(d)}</button>`}<button type="button" class="btn small ghost danger" data-dr-remove>Remove this draft</button>` : d.state === 'removed' ? '<button type="button" class="btn small" data-dr-back>Bring it back</button>' : ''}</p>
      ${c.html}<h4 class="tr-h">Versions of the draft</h4><ol class="tr-rounds" reversed>${r.versions.map((v) => `<li><strong>Version ${v.version}</strong> <span class="small muted">${when(v.at)}, ${esc(v.by || '')}${v.note ? `, ${esc(v.note.toLowerCase())}` : ''}</span> ${v !== now ? `<button type="button" class="link small" data-dr-cmp="${v.version}">Compare with the newest</button>${d.state === 'draft' ? ` <button type="button" class="link small" data-dr-restore="${v.version}">Go back to it</button>` : ''}` : '<span class="small">newest</span>'}</li>`).join('')}</ol></div>` });
  const m = $$('dialog.modal').at(-1); m.classList.add('modal-wide'); c.wire(m);
  const again = async (msg) => { toast(msg, 'success'); m.close(); m.remove(); onChange?.(); };
  m.addEventListener('click', async (e) => {
    const at = (s) => e.target.closest(s); let b;
    try {
      if ((b = at('[data-tr-sub]'))) await openSubmission(b.dataset.trSub);
      else if ((b = at('[data-dr-cmp]'))) { const v = r.versions.find((x) => x.version === +b.dataset.drCmp); const x = await beforeAfter(d, v.data, now.data, r.names, { before: `version ${v.version}`, after: `version ${now.version}` }); const q = dialog({ title: `Version ${v.version} and version ${now.version}`, body: `<div class="tr-dialog">${x.html}</div>` }); const z = $$('dialog.modal').at(-1); z.classList.add('modal-wide'); x.wire(z); await q; }
      else if ((b = at('[data-dr-restore]'))) { if (await confirmDialog(`Go back to version ${b.dataset.drRestore}?`, 'It becomes the newest version of the draft. The versions in between are kept.', 'Go back to it')) { await trace('draft_restore', { id: d.id, version: +b.dataset.drRestore }); await again('The draft is back to that version.'); } }
      else if (at('[data-dr-publish]')) { if (await confirmDialog('Publish this draft?', 'Visitors see it at once. What is there now stays in the version history.', 'Publish')) { await invoke('review', { action: 'approve', id: d.revision_id }); await again('Published.'); } }
      else if (at('[data-dr-reopen]')) { if (await reopenDraft(d)) await again(d.job ? `${d.job.code} is open again for ${d.person.name}.` : `${d.person.name} can go on with it.`); }
      else if (at('[data-dr-remove]')) { if (await confirmDialog('Remove this draft?', 'It leaves the drafts of this place. It is kept under “Removed” and can be brought back.', 'Remove')) { await trace('draft_remove', { id: d.id }); await again('Removed.'); } }
      else if (at('[data-dr-back]')) { await trace('draft_remove', { id: d.id, back: true }); await again('The draft is back.'); }
    } catch (err) { showError(err); }
  });
  await p;
}

/** Open approved work again: the person goes on from the newest version of the draft, and their job order is open again too. */
async function reopenDraft(d) {
  const v = await dialog({ title: d.job ? `Reopen ${d.job.code} for ${d.person.name}?` : `Open it again for ${d.person.name}?`, body: `<p>The draft ${esc(d.code)} stays where it is. ${esc(d.person.name)} goes on from its newest version and sends it for approval again.</p><div class="field"><label for="tr-again">What still has to be done?</label><textarea id="tr-again" rows="4" maxlength="4000"></textarea><span class="jo-err" data-tr-err role="alert"></span></div>`,
    actions: [{ label: 'Back', value: null, ghost: true }, { label: REOPEN(d), collect: (m) => $('#tr-again', m).value.trim(), validate: (m) => { const ok = !!$('#tr-again', m).value.trim(); $('[data-tr-err]', m).textContent = ok ? '' : 'Write a few words first.'; return ok; } }] });
  if (!v) return false;
  await invoke('review', { action: 'reopen', id: d.revision_id, feedback: v }); return true;
}

/** A click on any draft card inside root. */
export function wireDrafts(root, onChange) {
  root.addEventListener('click', async (e) => {
    const s = e.target.closest('[data-tr-draft-see]'); const o = e.target.closest('[data-tr-draft-open]'); const a = e.target.closest('[data-tr-draft-again]');
    try { if (s) await openDraft(s.dataset.trDraftSee, { onChange }); else if (o) { const { draft } = await trace('draft', { id: o.dataset.trDraftOpen }); location.href = url(await placeUrl(draft)); } else if (a) { const { draft } = await trace('draft', { id: a.dataset.trDraftAgain }); if (await reopenDraft(draft)) { toast(draft.job ? `${draft.job.code} is open again for ${draft.person.name}.` : `${draft.person.name} can go on with it.`, 'success'); onChange?.(); } } } catch (err) { showError(err); }
  });
}

/* The approved drafts of a part of the administration, on top of it: that part's own drafts. */
const PLACES = {
  'admin-artworks': { kinds: ['artworks', 'artwork_series', 'artwork_categories'] }, 'admin-journal': { kinds: ['entries'], sections: ['journal'] }, 'admin-research': { kinds: ['entries'], sections: ['research'] }, 'admin-content': { kinds: ['entries'], sections: ['content'] },
  'admin-collaborators': { kinds: ['collaborators'] }, 'admin-pricing': { kinds: ['services', 'service_categories'] }, 'admin-courses': { kinds: ['courses'] }, 'admin-fonts': { kinds: ['site_settings'], target: 'typography' }, 'admin-settings': { kinds: ['site_settings'], settings: true }, 'admin-jobs': { kinds: ['job'] },
};
export async function placeDrafts(page, area) {
  const where = PLACES[page]; if (!where) return;
  const { drafts } = await trace('drafts', where); $('[data-tr-place]')?.remove(); if (!drafts.length || !area.isConnected) return;
  style(); const box = document.createElement('details'); box.className = 'tr-place'; box.dataset.trPlace = '';
  box.innerHTML = `<summary>Approved drafts (${drafts.length})</summary><div class="tr-drafts">${drafts.map(draftCard).join('')}</div>`;
  area.before(box); if (page === 'admin-jobs') { const only = () => { box.hidden = location.hash.length > 1; }; only(); window.addEventListener('hashchange', only); }   // a single job order lists its own
  wireDrafts(box, () => placeDrafts(page, area).catch(() => {}));
}
