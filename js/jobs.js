// FILE #557 · Job orders: the list, one job with its progress, and giving a job · see docs/FILE-MAP.md
/* ==========================================================================
   CRDC — Job orders

   One screen for everybody. In the administration it is admin/jobs.html, in a
   student's own account customer/jobs.html.
     My jobs        the work given to this person: accept, start, finish, write
     Given by me    for those who may give jobs
     To check       finished work: the first check (jobs.check), then the
                    administrator's final approval
     All job orders the administrator, and those who may see every one
     Deleted        the administrator inspects and restores them
     Who can give   the administrator decides who gives and who checks
   Nobody turns a job down: "I cannot do it right now" is a request which the
   giver or the administrator answers.
   #<id> opens one job order with its group activity (js/worktrace.js),
   #<id>/<work|drafts|submissions|approvals|record> its histories,
   #<id>/person/<user> what one person did in it, #new gives a new one. What each person may see
   and do is decided on the server (functions/v1/jobs).
   ========================================================================== */
import { $, $$, esc, url, fmtDate, toast, showError, dialog, confirmDialog, setBusy, fileDrop } from './components.js';
import { invoke, uploadFiles } from './database.js';
import { groupActivity, askedDone, openSubmission, personHistory, trace, draftCard, wireDrafts, STAGE, stagePill, pill, way, eventLabel, eventStatus, eventDialog, pickBar, pickBox, wirePick, deleteDraft, openDraft } from './worktrace.js';
import { askForm, askValues, askOpen, reviewStyle, reviewUrl, submittedNote, pictureView } from './workreview.js';

const api = (action, body = {}) => invoke('jobs', { action, ...body });
const STATUS = { new: ['Not answered yet', 'warn'], accepted: ['Accepted', 'info'], in_progress: ['In progress', 'info'], done: ['Finished, first check', 'warn'], checked: ['For final approval', 'warn'], to_admin: ['For final approval', 'warn'], returned: ['Being corrected', 'warn'], completed: ['Job done', 'ok'], rejected: ['Not accepted', 'sold'], declined: ['Released', 'info'] };
const STATE = { open: ['Open', 'info'], check: ['First check', 'warn'], final: ['For final approval', 'warn'], rejected: ['Not accepted', 'sold'], completed: ['Job done', 'ok'], declined: ['Nobody is doing it', 'sold'], cancelled: ['Cancelled', 'sold'] };
const PRIORITY = { urgent: 'Urgent', high: 'Important', normal: 'Normal', low: 'When there is time' };
const DID = { new: 'asked them again', accepted: 'accepted the job', in_progress: 'started', done: 'finished the job', returned: 'asked for corrections', checked: 'checked the work and passed it to the administrator', rejected: 'did not accept the work', completed: 'approved the work, the job is done', reopened: 'opened the job again', declined: 'cannot take the job', asked: 'asked: cannot do it right now', later: 'gave more time', released: 'released from the job', kept: 'asked to do it as planned', wd_asked: 'asked to withdraw from this job order', wd_yes: 'approved the withdrawal', wd_no: 'did not approve the withdrawal' };
const TYPE = [['employee', 'Employees'], ['staff', 'Staff'], ['assistant', 'Assistants'], ['administrator', 'Administrators'], ['teacher', 'Teachers'], ['collaborator', 'Collaborators'], ['student', 'Students']];
const TABS = { mine: 'My jobs', given: 'Given by me', check: 'To check', all: 'All job orders', access: 'Who can give and check', deleted: 'Deleted job orders' };
/** The parts of one job order. */
const PARTS = [['', 'Details and group activity'], ['work', 'Work history'], ['drafts', 'Draft history'], ['submissions', 'Submission history'], ['approvals', 'Approval history'], ['record', 'Statuses, withdrawals and deletion']];
const SHOW = [['open', 'Open'], ['late', 'Late'], ['done', 'Finished'], ['', 'Everything']];
const badge = ([l, c]) => `<span class="badge ${c}">${esc(l)}</span>`;
const words = (t) => esc(t).replace(/https?:\/\/[^\s<]+[^\s<.,;:!?)]/g, (u) => `<a href="${u}" target="_blank" rel="noopener noreferrer">${u}</a>`);
const when = (d) => fmtDate(d, { dateStyle: 'medium', timeStyle: 'short' });
const size = (n) => (n > 1048576 ? `${(n / 1048576).toFixed(1)} MB` : `${Math.max(1, Math.round(n / 1024))} KB`);
const S = { root: null, which: null, show: 'open', q: '', jobs: [], may: {}, today: '', run: 0 };

const isOpen = (j) => ['open', 'check', 'final'].includes(j.state);
const lastDay = (j) => j.my_due || j.due_on;   // somebody who was given more time has their own last day
const isLate = (j) => lastDay(j) && lastDay(j) < S.today && (S.which === 'mine' ? ['new', 'accepted', 'in_progress', 'returned'].includes(j.mine) && !j.cancelled : j.state === 'open');
const mineOpen = (j) => !j.cancelled && ['new', 'accepted', 'in_progress', 'returned', 'done', 'checked', 'to_admin'].includes(j.mine);
const due = (j) => (lastDay(j) ? `<span class="${isLate(j) ? 'jo-late' : ''}">${isLate(j) ? 'Late: ' : lastDay(j) === S.today && isOpen(j) ? 'Today: ' : 'By '}${esc(fmtDate(lastDay(j), { dateStyle: 'medium' }))}</span>` : '<span class="muted">No last day</span>');

/** Draw the screen into an element (admin/jobs.html through shell.js, customer/jobs.html through customer.js). */
export async function jobs(root) {
  S.root = root; root.classList.add('jo'); reviewStyle();
  root.addEventListener('click', onClick);
  root.addEventListener('input', (e) => { if (e.target.matches('[data-jo-q]')) { S.q = e.target.value.trim().toLowerCase(); rows(); } });
  root.addEventListener('change', async (e) => { const t = e.target.closest('[data-tr-task]'); if (!t) return; try { one((await trace('task', { id: +t.dataset.trTask, done: t.checked })).job); } catch (err) { t.checked = !t.checked; showError(err); } });
  root.addEventListener('submit', (e) => { const f = e.target.closest('[data-jo-access]'); if (!f) return; e.preventDefault(); setAccess($('[type=submit]', f), f.dataset.joAccess, $$('input:checked', f).map((i) => i.value), 'Saved.'); });
  window.addEventListener('hashchange', () => go().catch(showError));
  await go();
}
async function go() {
  const [id, sub, who] = location.hash.slice(1).split('/'); const run = ++S.run; S.root.onclick = null;
  if (id === 'new') return form(null, run);
  if (sub === 'person' && who) return personHistory(S.root, who, { job: id, back: `#${id}` });
  if (id) {
    try { const r = await api('get', { id }); if (run === S.run) { S.today = r.today; if (PARTS.some(([k]) => k && k === sub)) await histories(r.job, sub, run); else one(r.job); } } catch (e) { if (run === S.run) { history.replaceState(null, '', location.pathname); await list(); } showError(e); }
    return;
  }
  await list();
}

// ------------------------------------------------------------------- the list --
async function list() {
  if (S.which === 'access') return access();
  if (S.which === 'deleted') return deletedJobs();
  const run = S.run; const r = await api('list', { which: S.which }); if (run !== S.run) return;
  Object.assign(S, { jobs: r.jobs, which: r.which, may: r.may, today: r.today });
  S.root.innerHTML = `<div class="flex between">${tabs()}
      ${r.may.give ? '<a class="btn small" href="#new">Give a job order</a>' : ''}</div>
    <div class="flex between mt-1"><div class="jo-show" role="group" aria-label="Show">${SHOW.map(([k, l]) => `<button type="button" class="${k === S.show ? 'is-on' : ''}" aria-pressed="${k === S.show}" data-jo-show="${k}">${l} <small>${pick(k).length}</small></button>`).join('')}</div>
      <input type="search" class="search-input" data-jo-q placeholder="Search a job or a person" aria-label="Search job orders" value="${esc(S.q)}"></div>
    <div data-jo-rows class="jo-rows mt-1"></div>`;
  rows();
}
const tabs = () => { const m = S.may; const l = [m.all && 'all', m.check && 'check', m.give && 'given', m.mine && 'mine', m.access && 'access', m.deleted && 'deleted'].filter(Boolean);
  return `<div class="filters mb-0" role="group" aria-label="Which job orders">${l.length > 1 ? l.map((t) => `<button type="button" class="chip ${t === S.which ? 'is-active' : ''}" data-jo-tab="${t}">${TABS[t]}</button>`).join('') : ''}</div>`; };

/** The administrator: who may give job orders, to whom, and who makes the first check. */
async function access(open) {
  const run = S.run; const r = await api('access'); if (run !== S.run) return; S.people = r.people;
  const sum = (p) => { const n = (k) => p.actions.includes(`jobs.${k}`); const to = [['give_staff', 'staff'], ['give_teachers', 'teachers'], ['give_collaborators', 'collaborators'], ['give_students', 'students']].filter(([k]) => n(k)).map(([, l]) => l);
    return [to.length ? `Gives to ${to.join(', ')}` : 'Cannot give', n('approve') && 'approves work for their own ones', n('check') && 'checks work', n('manage') && 'changes jobs of others'].filter(Boolean).join(' · '); };
  S.root.innerHTML = `<div class="flex between">${tabs()}</div>
    <p class="mt-1">Work goes from the person who did it to a checker, and then to you. The final approval is yours, or that of whoever gave the job order when you tick it here. Nobody here can publish on the website.</p>
    ${r.people.map((p) => `<details class="jo-acc" data-jo-acc="${esc(p.id)}" ${p.id === open ? 'open' : ''}><summary><span><strong>${esc(p.name)}</strong> <span class="small muted">${esc((TYPE.find(([k]) => k === p.type) || ['', 'Employees'])[1].replace(/s$/, ''))}${p.active ? '' : ', on hold'}</span><span class="small">${esc(sum(p))}</span></span>
      ${p.actions.some(isGive) ? `<button type="button" class="btn small ghost danger" data-jo-stop="${esc(p.id)}">Stop giving</button>` : ''}</summary>
      <form data-jo-access="${esc(p.id)}">${r.actions.map((a) => `<label class="jo-person"><input type="checkbox" value="${esc(a.key)}" ${p.actions.includes(a.key) ? 'checked' : ''}><span>${esc(a.label)}</span></label>`).join('')}<button class="btn small mt-1" type="submit">Save</button></form></details>`).join('') || '<p class="empty">There is nobody on the team yet. Add people in Roles &amp; permissions.</p>'}`;
}
const isGive = (a) => /^jobs\.(give_|change|cancel|manage|approve)/.test(a);
async function setAccess(btn, id, actions, msg) {
  await busy(btn, 'Saving…', async () => { await invoke('staff-manage', { action: 'update', user_id: id, category: 'jobs', actions }); await access(id); toast(msg, 'success'); });
}
const pick = (k) => S.jobs.filter((j) => (k === '' ? true : k === 'late' ? isLate(j) : (S.which === 'mine' ? mineOpen(j) : isOpen(j)) === (k === 'open')));
function rows() {
  const rank = { urgent: 0, high: 1, normal: 2, low: 3 };
  const l = pick(S.show).filter((j) => !S.q || `${j.code} ${j.title} ${j.place || ''} ${j.by} ${j.people.map((p) => p.name).join(' ')}`.toLowerCase().includes(S.q));
  const turn = (j) => (S.which === 'check' && !(S.may.access ? j.state === 'final' : j.state === 'check') ? 1 : 0);   // what waits for this person comes first
  if (S.show === 'open' || S.show === 'late') l.sort((a, b) => turn(a) - turn(b) || (a.due_on || '9').localeCompare(b.due_on || '9') || rank[a.priority] - rank[b.priority]);
  $('[data-jo-rows]', S.root).innerHTML = l.map((j) => `<a class="jo-row" href="#${j.id}"><span class="jo-main"><span class="small muted">${esc(j.code)}${S.which === 'given' ? '' : ` · given by ${esc(j.by === 'You' ? 'you' : j.by)}`}</span><strong>${esc(j.title)}</strong>
      ${S.which === 'mine' ? '' : `<span class="jo-people">${j.people.slice(0, 6).map((p) => `<span class="jo-p is-${p.status}" title="${esc((STAGE[p.stage] || STATUS[p.status])[0])}">${esc(p.name)}</span>`).join('')}${j.people.length > 6 ? `<span class="small muted">and ${j.people.length - 6} more</span>` : ''}</span>`}</span>
      <span class="jo-side">${j.people.some((p) => p.ask && (p.me || S.which !== 'mine')) ? '<span class="badge warn">Request waiting</span>' : ''}${j.priority === 'urgent' || j.priority === 'high' ? `<span class="badge sold">${PRIORITY[j.priority]}</span>` : ''}${stands(S.which === 'mine' ? j.people.find((p) => p.me)?.stage || j.stage : j.stage) || badge(STATE[j.state])}<span class="small">${due(j)}</span></span></a>`).join('')
    || `<p class="empty">${S.q ? 'Nothing found.' : S.show === 'late' ? 'Nothing is late.' : S.which === 'check' ? 'Nothing to check.' : S.which === 'mine' ? (S.show === 'open' && S.jobs.length ? 'Nothing is open. Your finished jobs are under “Finished”.' : 'No job orders for you here.') : `No job orders here.${S.may.give ? ' Press “Give a job order” to start.' : ''}`}</p>`;
}

// ----------------------------------------------------------------- one job order --
const fileList = (files) => (files.length ? `<ul class="jo-files">${files.map((f) => { const u = f.url ? url(`api/storage/v1${f.url}`) : null; const pic = u && /^image\//.test(f.type);
  return `<li>${u ? `<a href="${esc(u)}" target="_blank" rel="noopener" ${pic ? '' : `download="${esc(f.name)}"`}>${pic ? `<img src="${esc(u)}" alt="" loading="lazy">` : '<span class="jo-doc" aria-hidden="true">📄</span>'}<span>${esc(f.name)}<small>${size(f.size)}</small></span></a>` : `<span class="muted">${esc(f.name)} is no longer kept</span>`}</li>`; }).join('')}</ul>` : '');
const drop = (n, label) => `<label class="dropzone jo-drop"><input type="file" multiple hidden data-jo-files="${n}"><span>${label}</span></label>`;

/** What this person can decide about somebody's work now. */
function checks(j, p) {
  const back = [['returned', 'Ask for corrections', 'ghost'], ['rejected', 'Reject', 'ghost danger']]; const notMe = !p.me; const out = [];
  if (j.check === 'final' && ['done', 'checked', 'to_admin'].includes(p.status)) out.push(['completed', p.status === 'done' ? 'Approve without the first check' : 'Final approval', p.status === 'done' ? 'ghost' : ''], ...back);
  else if (j.check === 'final' && p.status === 'completed') out.push(['returned', 'Reopen the job', 'ghost']);
  else if (j.check === 'first' && p.status === 'done' && notMe) out.push(['checked', 'Approve and send to the administrator', ''], ...back);
  if (j.change && ['declined', 'rejected'].includes(p.status) && notMe) out.push(['new', 'Ask again', 'ghost']);
  return out;
}

function one(j) {
  const me = j.mine; const live = !j.cancelled && !j.deleted;
  const own = !live ? [] : { new: [['accepted', 'Accept', '']], accepted: [['in_progress', 'Start', ''], ['done', 'Save &amp; submit for review', 'ghost']],
    in_progress: [['done', 'Save &amp; submit for review', '']], returned: [['done', 'Save &amp; submit for review', '']] }[me] || [];
  const ask = { new: `${esc(j.by)} gave you this job.`, accepted: 'You accepted this job.', in_progress: 'You are working on this job.', done: 'You finished this job. It is waiting for the first check.', checked: 'Your work passed the first check. It is waiting for the administrator.', to_admin: 'You finished this job. It is waiting for the administrator.', rejected: 'Your work was not accepted. See the last note below.', returned: 'Corrections are needed. See the last note below.', completed: 'This job is done. The administrator approved your work.', declined: 'You were released from this job.' }[me];
  const write = live && (me || j.change || j.check); const mine = j.people.find((p) => p.me) || {};
  if (me === 'in_progress' || me === 'returned') { try { sessionStorage.setItem('crdc-job', j.id); } catch { /* private window */ } }   // suggested when they submit work on the website (js/admin/review.js)
  const wd = j.withdrawals || []; const myWd = wd.find((w) => w.people.includes(mine.id)); const page = (j.work.rows.find((r) => r.id === mine.id)?.submissions || []).find((s) => s.page)?.page;
  S.root.innerHTML = `${head(j, '')}
    <dl class="jo-facts"><div><dt>Last day</dt><dd>${due(j)}</dd></div><div><dt>Priority</dt><dd>${PRIORITY[j.priority]}</dd></div>${j.place ? `<div><dt>Place</dt><dd>${esc(j.place)}</dd></div>` : ''}${j.group ? `<div><dt>Group</dt><dd>${esc(j.group.name)} <code class="tr-id">${esc(j.group.code)}</code></dd></div>` : ''}${j.project ? `<div><dt>Project</dt><dd>${esc(j.project.title)} <code class="tr-id">${esc(j.project.code)}</code></dd></div>` : ''}<div><dt>Given by</dt><dd>${esc(j.by)}, ${esc(when(j.created_at))}</dd></div></dl>
    ${me ? `<div class="jo-me ${me === 'completed' ? 'is-done' : ''}" data-jo-me><p><strong>${j.deleted ? 'This job order is deleted.' : live ? (mine.reopened && me === 'returned' ? 'The administrator opened this job again. See the last note below for what is still to do.' : ask) : 'This job order is cancelled. You do not need to do it.'}</strong></p>${mine.area || mine.task ? `<p class="mt-05">Your part: ${esc([mine.area, mine.task].filter(Boolean).join('. '))}</p>` : ''}${mine.asked ? `<p class="mt-05">You asked: “${esc(mine.asked.text)}” It is waiting for an answer. The job stays yours until then.</p>` : ''}<div class="flex">${own.map(([to, l, c]) => `<button type="button" class="btn small ${c}" data-jo-step="${to}">${l}</button>`).join('')}${own.length && !mine.asked && !myWd ? '<button type="button" class="btn small ghost" data-jo-cannot>I cannot do it right now</button>' : ''}${own.length && !myWd ? '<button type="button" class="btn small ghost" data-jo-withdraw>Request withdrawal</button>' : ''}${page ? `<a class="btn small ghost" href="${esc(reviewUrl(page))}">Review page of my work</a>` : ''}</div>${myWd ? `<p class="mt-05"><strong>Withdrawal requested</strong> ${when(myWd.at)}: “${esc(myWd.reason)}” It is waiting for an answer.</p>` : ''}</div>` : ''}
    ${wd.filter((w) => w !== myWd).map((w) => `<div class="jo-me jo-ask"><p><strong>${esc(w.person.name)} asks to withdraw${w.group ? ` with the group ${esc(w.group.name)} (${w.people.length} people)` : ''}.</strong> ${esc(w.reason)}</p><p class="small muted">${esc(w.code)}, ${when(w.at)}</p>${j.change ? `<div class="flex"><button type="button" class="btn small" data-jo-wd="${w.id}">Answer the request</button></div>` : ''}</div>`).join('')}
    ${j.people.filter((p) => p.asked && !p.me).map((p) => `<div class="jo-me jo-ask"><p><strong>${esc(p.name)} cannot do it right now.</strong> ${esc(p.asked.text)}${p.asked.until ? ` They could do it by ${esc(fmtDate(p.asked.until, { dateStyle: 'medium' }))}.` : ''}</p>${j.change ? `<div class="flex"><button type="button" class="btn small" data-jo-answer="${esc(p.id)}">Answer the request</button></div>` : ''}</div>`).join('')}
    ${j.details ? `<div class="jo-details">${words(j.details)}</div>` : ''}${fileList(j.files)}
    ${askedDone(j)}
    ${groupActivity(j, { status: (p) => (p.reopened && p.status === 'returned' ? badge(['Open again', 'warn']) : stagePill(p.stage)) + (p.ask ? '<span class="badge warn">Asked for more time</span>' : '') + (p.later ? `<span class="small">New last day: ${esc(fmtDate(p.later, { dateStyle: 'medium' }))}</span>` : ''),
    acts: (p) => { const c = live ? checks(j, p).map(([to, l, c2]) => `<button type="button" class="btn small ${c2}" data-jo-step="${to}" data-who="${esc(p.id)}">${l}</button>`).join('') : ''; return c && `<span class="flex">${c}</span>`; } })}
    ${j.work.drafts.length ? `<section class="tr-box" data-jo-drafts><h3 class="h5">Approved drafts of this job order</h3><div class="tr-drafts">${j.work.drafts.map(draftCard).join('')}</div></section>` : ''}
    <h3 class="h5 mt-2">Notes and progress</h3>
    <ol class="jo-notes">${j.notes.map((n) => `<li><p class="small"><strong>${esc(n.by)}</strong> ${n.status ? `${DID[n.status]}${n.about ? ` <span class="muted">(${esc(n.about)})</span>` : ''}` : 'wrote'} <span class="muted">· ${esc(when(n.at))}</span></p>${n.text ? `<div class="jo-text">${words(n.text)}</div>` : ''}${fileList(n.files)}</li>`).join('') || '<li class="muted small">Nothing yet.</li>'}</ol>
    ${write ? `<form class="form jo-write" data-jo-note><div class="field"><label for="jo-n">Write a note</label><textarea id="jo-n" rows="3" maxlength="5000" placeholder="${me ? 'What you did, or a question' : 'A note for everybody in this job'}"></textarea></div>
      ${drop('note', 'Add photos or files')}<div class="flex mt-1"><button class="btn small" type="submit">Send</button></div></form>` : ''}
    ${live && (j.change || j.cancel || j.delete) || j.delete ? `<div class="flex mt-2">${j.change ? '<button type="button" class="btn small ghost" data-jo-edit>Change this job order</button>' : ''}${j.cancel ? '<button type="button" class="btn small ghost danger" data-jo-cancel>Cancel this job order</button>' : ''}${j.delete ? '<button type="button" class="btn small ghost danger" data-jo-delete>Delete this job order</button>' : ''}</div>` : ''}`;
  S.job = j; const dr = $('[data-jo-drafts]', S.root); if (dr) wireDrafts(dr, () => go().catch(showError));
  const f = $('[data-jo-note]', S.root); if (!f) return;
  const files = fileDrop($('[data-jo-files]', f));
  f.onsubmit = async (e) => {
    e.preventDefault(); const t = $('textarea', f).value.trim(); if (!t && !files().length) return $('textarea', f).focus();
    await busy($('[type=submit]', f), 'Sending…', async () => one((await api('note', { id: j.id, text: t, files: await add(files()) })).job));
  };
}
/** Where it stands. Approved and saved as a draft means that the job is finished too: both are said. */
const stands = (stage) => (stage === 'saved_draft' ? `${stagePill('finished')} ` : '') + stagePill(stage);
/** Title, status, facts and the parts of a job order: the same above each part. */
function head(j, part) {
  const me = j.people.find((p) => p.me); const d = j.deleted;
  return `<p><a class="link small" href="#">← ${esc(TABS[S.which] || 'Job orders')}</a></p>
    <div class="review-head jo-head"><div><p class="small muted mb-0">${esc(j.code)}</p><h2 class="h3">${esc(j.title)}</h2></div><span>${stands(me && !j.change && !j.check ? me.stage : j.stage)}</span></div>
    ${d ? `<div class="notice warn"><p class="mb-0"><strong>Deleted</strong> by ${esc(d.deleted_by.name || '')} (${esc(d.deleted_by.code || '')}), ${when(d.deleted_at)}. Status before: ${esc((STAGE[d.was] || [d.was || 'not known'])[0].toLowerCase())}.${d.reason ? `<br>Reason: ${esc(d.reason)}` : ''}</p><p class="flex mt-05 mb-0"><button type="button" class="btn small" data-jo-restore="${esc(j.id)}">Restore this job order</button></p></div>` : ''}
    <nav class="filters jo-parts" aria-label="Parts of this job order">${PARTS.map(([k, l]) => `<a class="chip ${k === part ? 'is-active' : ''}" ${k === part ? 'aria-current="page"' : ''} href="#${esc(j.id)}${k ? `/${k}` : ''}">${l}</a>`).join('')}</nav>`;
}

// ------------------------------------------------ the histories of a job order --
/** On a narrow screen the chosen part is moved into view. */
const showPart = () => { const n = $('.jo-parts', S.root); const a = n && $('.is-active', n); if (a) n.scrollLeft = a.offsetLeft - n.offsetLeft - 12; };
const code = (c) => (c ? `<code class="tr-id">${esc(c)}</code>` : '');
const tbl = (heads, body, empty) => (body.length ? `<table class="data tr-table jo-hist"><thead><tr>${heads.map((h) => `<th>${h}</th>`).join('')}</tr></thead><tbody>${body.join('')}</tbody></table>` : `<p class="empty">${empty}</p>`);
const cells = (heads, l) => l.map((c, i) => `<td ${heads[i] ? `data-label="${heads[i]}"` : ''}>${c}</td>`).join('');
const DECISION = { accepted: 'Approved', approved: 'Approved and published', changes_requested: 'Changes requested', rejected: 'Rejected', checked: 'Passed the first check' };
const person = (w) => `<strong>${esc(w.name)}</strong>${code(w.code)}`;
async function histories(j, part, run = S.run) {
  const H = S.hist?.id === j.id ? S.hist : (S.hist = { id: j.id, pick: false, gone: false });
  const r = await api('record', { id: j.id, deleted: H.gone }); if (run !== S.run) return; S.job = j;
  S.root.innerHTML = `${head(j, part)}<div data-jo-hist></div>`; showPart(); const el = $('[data-jo-hist]', S.root); const reload = () => histories(j, part, S.run);
  const page = (p) => (p ? `<a href="${esc(reviewUrl(p))}">Review page</a>${code(p.code)}` : ''); const mine = r.full ? '' : '<p class="small muted">Only your own work is shown here.</p>'; const box = (e, label) => (H.pick ? pickBox(e, label) : '');
  const names = ['Employee', 'Activity', 'Status'];
  const draw = {
    work: () => `${mine}${r.admin ? pickBar(H) : ''}${tbl([...(H.pick ? ['Choose'] : []), ...names], r.work.map((e) => { const l = `${e.who.name}: ${eventLabel(e)}${e.title && e.title !== j.title ? `, ${e.title}` : ''} (${when(e.at)})`;
      return `<tr class="is-click ${e.hidden ? 'is-hidden' : ''}" data-jo-ev="${esc(e.key)}">${H.pick ? `<td data-label="Choose">${box(e, l)}</td>` : ''}${cells(names, [person(e.who), `<button type="button" class="link">${esc(eventLabel(e))}</button>${e.title && e.title !== j.title ? `<span class="small">${esc(e.title)}</span>` : ''}<span class="small muted">${when(e.at)}</span>`, `${eventStatus(e) || '<span class="muted">Note</span>'}${e.hidden ? '<span class="badge sold">Deleted</span>' : ''}`])}</tr>`; }), 'No work has been recorded yet.')}`,
    drafts: () => { const h = ['Draft', 'Employee', 'Original place', 'Status', '']; return `${mine}${r.admin ? pickBar(H) : ''}<p class="small muted">“Delete draft” deletes the draft itself. “Delete history” only takes a line out of this list.</p>${tbl([...(H.pick ? ['Choose'] : []), ...h], r.drafts.map((d) => { const l = `Draft ${d.code} ${d.title || ''} of ${d.who.name}`;
      return `<tr class="${d.hidden ? 'is-hidden' : ''}">${H.pick ? `<td data-label="Choose">${box(d, l)}</td>` : ''}${cells(h, [`<button type="button" class="link strong" data-jo-draft-see="${esc(d.id)}" data-type="${d.type}">${esc(d.title || d.code)}</button>${code(d.code)}<span class="small">${d.type === 'approved' ? 'Approved work, saved as a draft' : 'Working draft'}, version ${d.version || 'not sent yet'}</span>`, `${person(d.who)}${d.group ? `<span class="small">${esc(d.group.name || '')} ${code(d.group.code)}</span>` : ''}`, `${way(d.place)}<span class="small muted">Created ${when(d.created_at)}, last changed ${when(d.updated_at)}</span>`, `${pill(d.state)}${d.hidden ? '<span class="badge sold">Deleted from the history</span>' : ''}`,
        `${d.may_delete ? `<button type="button" class="btn small ghost danger" data-jo-draft-del="${esc(d.id)}">Delete draft</button>` : ''}${d.may_back ? `<button type="button" class="btn small ghost" data-jo-draft-back="${esc(d.id)}">Bring it back</button>` : ''}`])}</tr>`; }), 'No drafts for this job order yet.')}`; },
    submissions: () => { const h = ['Submission', 'Employee', 'What was changed', 'Status', 'Review']; return `${mine}${tbl(h, r.submissions.map((s) => `<tr>${cells(h, [`<strong>${esc(s.kind === 'job' ? 'Work handed in' : s.title || '')}</strong>${code(s.code)}${code(s.version)}<span class="small muted">Version ${s.round}, ${when(s.at)}</span>`, person(s.who), `${s.comment ? `<span>${esc(s.comment)}</span>` : ''}${s.changes.length ? `<span class="small">${esc(s.changes.slice(0, 6).join(', '))}${s.changes.length > 6 ? ` and ${s.changes.length - 6} more` : ''}</span>` : ''}${s.extra ? `<span class="small">Not asked for: ${esc(s.extra)}</span>` : ''}`, pill(s.state), page(s.page)])}</tr>`), 'Nothing has been submitted yet.')}`; },
    approvals: () => { const h = ['Decision', 'Work of', 'Decided by', 'Words', 'Review']; return `${mine}${tbl(h, r.approvals.map((a) => `<tr>${cells(h, [`<strong>${DECISION[a.what] || esc(a.what)}</strong>${code(a.code)}`, `<strong>${esc(a.who || '')}</strong>${a.submission ? `${code(a.submission)}${code(a.version)}` : ''}`, `${esc(a.by || '')} ${code(a.by_code)}<span class="small muted">${when(a.at)}</span>`, a.text ? esc(a.text) : '<span class="muted">None</span>', page(a.page)])}</tr>`), 'Nothing has been decided yet.')}`; },
    record: () => { const h = ['When', 'Whose part', 'Change', 'By', 'Words']; const st = (s) => (s ? esc((STAGE[s] || [s])[0]) : 'Nothing');
      return `${mine}<h3 class="h5 mt-2">Withdrawal requests</h3>${r.withdrawals.length ? `<ul class="jo-notes">${r.withdrawals.map((w) => `<li><p class="small"><strong>${esc(w.person.name)}</strong> ${code(w.person.code)} ${code(w.code)}${w.group ? ` for the group ${esc(w.group.name)} (${w.people.length} people)` : ''} <span class="muted">${when(w.at)}</span></p><div class="jo-text">${esc(w.reason)}</div><p class="small">${stagePill(`withdrawal_${w.state}`)}${w.by ? ` by ${esc(w.by)}, ${when(w.decided_at)}` : ''}${w.comment ? `: ${esc(w.comment)}` : ''}</p></li>`).join('')}</ul>` : '<p class="muted small">Nobody asked to withdraw.</p>'}
        <h3 class="h5 mt-2">Every change of status</h3>${tbl(h, r.statuses.map((s) => `<tr>${cells(h, [`${when(s.at)}${code(s.code)}`, s.who ? esc(s.who) : 'The whole job order', `<span>${s.old ? `${st(s.old)} › ` : ''}<b>${st(s.new)}</b></span>`, esc(s.by || ''), s.note ? esc(s.note) : ''])}</tr>`), 'No changes yet.')}`; },
  }[part];
  const show = () => { el.innerHTML = draw(); }; show(); const pick = wirePick(el, H, show, reload);
  el.onchange = pick.change;
  el.onclick = async (e) => {
    const at = (s) => e.target.closest(s); let b;
    try {
      if (at('.tr-pickbar')) { e.stopPropagation(); pick.click(e); return; }
      if (at('[data-hp]')) return;
      if ((b = at('[data-jo-draft-del]'))) { e.stopPropagation(); const d = r.drafts.find((x) => x.id === b.dataset.joDraftDel); if (await dropDraft(d)) await reload(); }
      else if ((b = at('[data-jo-draft-back]'))) { e.stopPropagation(); const d = r.drafts.find((x) => x.id === b.dataset.joDraftBack); if (d.type === 'approved') await trace('draft_remove', { id: d.id, back: true }); else await invoke('drafts', { action: 'recover', id: d.id }); toast('The draft is back.', 'success'); await reload(); }
      else if ((b = at('[data-jo-draft-see]'))) { e.stopPropagation(); if (b.dataset.type === 'approved' && r.admin) await openDraft(b.dataset.joDraftSee, { onChange: reload }); else { const d = r.drafts.find((x) => x.id === b.dataset.joDraftSee); await openSubmission(d.type === 'approved' ? d.revision_id : d.id, { onChange: reload }); } }
      else if ((b = at('[data-jo-ev]')) && !H.pick) { e.stopPropagation(); const x = r.work.find((y) => y.key === b.dataset.joEv); await eventDialog(x, x.who); }
      else if ((b = at('[data-jo-ev]')) && H.pick) { const c = $('[data-hp]', b); if (c && !c.disabled) { c.checked = !c.checked; c.dispatchEvent(new Event('change', { bubbles: true })); } }
    } catch (err) { showError(err); }
  };
}
/** Delete one draft: an approved one is the administrator's, a working one its owner's. */
async function dropDraft(d) {
  if (d.type === 'approved') { const ok = await deleteDraft(d); if (ok) toast('The draft is deleted.', 'success'); return ok; }
  if (!(await confirmDialog('Delete this draft?', `“${d.title || 'Draft'}” (${d.code}). Only this draft is deleted. The job order, your other drafts and the work history stay. You can bring it back from here.`, 'Delete the draft'))) return false;
  await invoke('drafts', { action: 'discard', id: d.id }); toast('The draft is deleted.', 'success'); return true;
}

// ------------------------------------------------------- deleted job orders --
async function deletedJobs() {
  const run = S.run; const [r, all] = await Promise.all([api('deleted'), Object.keys(S.may || {}).length ? null : api('list', {})]); if (run !== S.run) return; if (all) S.may = all.may; const h = ['Job order', 'Employees', 'Deleted', 'Reason', ''];
  S.root.innerHTML = `<div class="flex between">${tabs()}</div><p class="mt-1">Only you see these. Nothing of them is lost: instructions, work, submissions and decisions are kept, and you can restore them.</p>
    ${tbl(h, r.deleted.map((d) => `<tr>${cells(h, [`<a class="strong" href="#${esc(d.id)}">${esc(d.title)}</a>${code(d.code)}${d.group ? `<span class="small">${esc(d.group.name)} ${code(d.group.code)}</span>` : ''}${d.details ? `<span class="small jo-cut">${esc(d.details)}</span>` : ''}`, d.people.map((p) => `<span>${esc(p.name)} ${code(p.code)}</span>`).join('') || '<span class="muted">Nobody</span>', `${when(d.deleted_at)}<span class="small">by ${esc(d.deleted_by.name || '')} ${code(d.deleted_by.code)}</span><span class="small muted">Before: ${esc((STAGE[d.was] || [d.was || ''])[0])}</span>`, `${d.reason ? esc(d.reason) : '<span class="muted">None given</span>'}${d.submissions.length ? `<span class="small">Submissions: ${d.submissions.map((s) => code(s.code)).join(' ')}</span>` : ''}`,
      `<a class="btn small ghost" href="#${esc(d.id)}">Look into it</a><button type="button" class="btn small ghost" data-jo-restore="${esc(d.id)}">Restore</button>`])}</tr>`), 'No job order has been deleted.')}`;
}
async function removeJob(btn) {
  const j = S.job; const subs = j.work.rows.reduce((n, r) => n + r.submissions.length, 0);
  const v = await dialog({ title: `Delete ${j.code}?`, body: `<p><strong>${esc(j.title)}</strong><br>${esc(j.people.map((p) => p.name).join(', '))}</p><p>It disappears from their accounts at once, and no more work can be done for it.${subs ? ` ${subs} ${subs === 1 ? 'submission belongs' : 'submissions belong'} to it and ${subs === 1 ? 'is' : 'are'} kept.` : ''} You find it under “Deleted job orders”, with its complete history, and can restore it.</p><div class="field"><label for="jo-t">Reason (optional)</label><textarea id="jo-t" rows="3" maxlength="2000"></textarea></div>`,
    actions: [{ label: 'Keep it', value: null, ghost: true }, { label: 'Delete the job order', collect: (d) => ({ text: $('#jo-t', d).value.trim() }) }] });
  if (v) await busy(btn, 'Deleting…', async () => { await api('delete', { id: j.id, ...v }); history.replaceState(null, '', location.pathname); S.run++; S.which = 'deleted'; await list(); toast(`${j.code} is deleted.`, 'success'); });
}

/** "Please take me, or our group, off this job order." */
async function withdraw(btn) {
  const j = S.job;
  const v = await dialog({ title: 'Request withdrawal', body: `<p>Your request goes to ${esc(j.by === 'You' ? 'the administrator' : j.by)} and the administrator. The job stays yours until they approve it.</p>${j.in_group ? `<fieldset class="jo-hows"><legend>Who withdraws?</legend><label class="jo-person"><input type="radio" name="wd" value="me" checked><span>Only I</span></label><label class="jo-person"><input type="radio" name="wd" value="group"><span>The whole group ${esc(j.group.name)}</span></label></fieldset>` : ''}<div class="field"><label for="jo-t">Why do you want to withdraw?</label><textarea id="jo-t" rows="4" maxlength="2000"></textarea><span class="jo-err" data-jo-err role="alert"></span></div>`,
    actions: [{ label: 'Back', value: null, ghost: true }, { label: 'Send the request', collect: (d) => ({ text: $('#jo-t', d).value.trim(), group: $('[name=wd]:checked', d)?.value === 'group' }), validate: (d) => { const ok = $('#jo-t', d).value.trim(); $('[data-jo-err]', d).textContent = ok ? '' : 'Write the reason first.'; return !!ok; } }] });
  if (v) await busy(btn, 'Sending…', async () => { one((await api('withdraw', { id: j.id, ...v })).job); toast('Your request is sent.', 'success'); });
}
async function answerWithdrawal(btn) {
  const j = S.job; const w = j.withdrawals.find((x) => x.id === +btn.dataset.joWd); const who = j.people.filter((p) => w.people.includes(p.id)).map((p) => p.name).join(', ');
  const v = await dialog({ title: `Withdrawal request of ${w.person.name}`, body: `<p>“${esc(w.reason)}”</p><p class="small">For: ${esc(who)}</p><fieldset class="jo-hows"><legend class="visually-hidden">Your answer</legend><label class="jo-person"><input type="radio" name="how" value="approve" checked><span>Approve: they need not do it any more</span></label><label class="jo-person"><input type="radio" name="how" value="reject"><span>Do not approve: the job stays theirs</span></label></fieldset><div class="field"><label for="jo-t">Comment</label><textarea id="jo-t" rows="3" maxlength="2000"></textarea><span class="jo-err" data-jo-err role="alert"></span></div>`,
    actions: [{ label: 'Back', value: null, ghost: true }, { label: 'Send the answer', collect: (d) => ({ how: $('[name=how]:checked', d).value, text: $('#jo-t', d).value.trim() }), validate: (d) => { const ok = $('[name=how]:checked', d).value === 'approve' || $('#jo-t', d).value.trim(); $('[data-jo-err]', d).textContent = ok ? '' : 'Write why it is not approved.'; return !!ok; } }] });
  if (v) await busy(btn, 'Sending…', async () => { one((await api('withdraw_answer', { id: j.id, request: w.id, ...v })).job); toast('Answered.', 'success'); });
}

/** Save and submit for review: what was done for each instruction, words, pictures of before and after. Preview shows it and sends nothing. */
async function handOver(btn) {
  const j = S.job; const mine = j.people.find((p) => p.me); const sent = (j.work.rows.find((r) => r.id === mine.id)?.submissions || []).find((s) => s.kind === 'job'); let last = [];
  if (sent) try { last = (await trace('options', { id: sent.id })).now?.said || []; } catch { /* start with empty answers */ }
  const p = dialog({ title: 'Save & submit for review', body: `${askForm(j.asks, last)}<div class="field"><label for="jo-t">What did you do?</label><textarea id="jo-t" rows="4" maxlength="5000"></textarea></div>
      <div class="jo-two">${drop('before', 'Pictures of how it was before')}${drop('after', 'Pictures of how it is now')}</div>${drop('step', 'Other photos or files')}<p class="flex"><button type="button" class="btn small ghost" data-jo-preview>Preview</button><span class="small muted">Shows what will be sent. Nothing is submitted by it.</span></p><p class="small" data-sub-open role="status"></p>`,
    actions: [{ label: 'Back', value: null, ghost: true }, { label: 'Submit for review', collect: (d) => ({ ...askValues(d), text: $('#jo-t', d).value.trim(), lists: { before: get.before(), after: get.after(), '': get.step() } }) }] });
  const d = $$('dialog.modal').at(-1); const get = Object.fromEntries(['before', 'after', 'step'].map((k) => [k, fileDrop($(`[data-jo-files="${k}"]`, d))])); const open = () => { const n = askOpen(d); $('[data-sub-open]', d).textContent = n ? `${n} ${n === 1 ? 'line has' : 'lines have'} no answer yet. The reviewer sees that.` : ''; }; open(); d.addEventListener('change', open);
  $('[data-jo-preview]', d).addEventListener('click', () => preview(j, { ...askValues(d), text: $('#jo-t', d).value.trim(), before: get.before(), after: get.after(), step: get.step() }).catch(showError));
  const v = await p; if (!v) return;
  await busy(btn, 'Saving…', async () => {
    const files = []; for (const [side, l] of Object.entries(v.lists)) files.push(...(await add(l)).map((f) => (side ? { ...f, side } : f)));
    const r = (await api('step', { id: j.id, to: 'done', text: v.text, answers: v.answers, extra: v.extra, files })).job; one(r);
    const s = (r.work.rows.find((x) => x.id === mine.id)?.submissions || []).find((x) => x.kind === 'job' && x.page); if (s) await dialog({ title: 'Submitted for review', body: submittedNote({ code: s.code, page: s.page }) }); else toast('Submitted for review.', 'success');
  });
}
async function preview(j, v) {
  const pic = (l) => l.filter((f) => /^image\//.test(f.type)).map((f) => URL.createObjectURL(f)); const b = pic(v.before); const a = pic(v.after); const sets = Array.from({ length: Math.max(a.length, b.length) }, (_, i) => ({ name: `Picture ${i + 1}`, before: b[i], after: a[i] })); const pics = sets.length ? pictureView(sets) : null; const said = new Map(v.answers.map((x) => [x.ref, x])); const HOW = { done: 'Completed', partial: 'Partly completed', not_done: 'Not completed', different: 'Done differently' };
  const p = dialog({ title: 'Preview', body: `<p class="small muted">This is only a preview. Nothing is sent, and the status of the job stays as it is.</p><h4 class="tr-h">${esc(j.code)}: ${esc(j.title)}</h4><ul class="tr-tasks">${j.asks.map((x) => { const s = said.get(x.ref); return `<li><span>${esc(x.text)}${s?.text ? `<br><small>${esc(s.text)}</small>` : ''}</span><span class="tr-right">${esc(HOW[s?.how] || 'Nothing said')}</span></li>`; }).join('')}</ul>${v.extra ? `<p><strong>Not asked for:</strong> ${esc(v.extra)}</p>` : ''}${v.text ? `<p class="jo-text">${esc(v.text)}</p>` : ''}${pics ? pics.html : ''}${v.step.length ? `<p class="small">Files: ${esc(v.step.map((f) => f.name).join(', '))}</p>` : ''}`, actions: [{ label: 'Close the preview', value: null, ghost: true }] });
  const d = $$('dialog.modal').at(-1); d.classList.add('modal-wide'); pics?.wire(d); await p; [...a, ...b].forEach((u) => URL.revokeObjectURL(u));
}

async function add(list) {
  if (!list.length) return [];
  const { data: { user } } = await (await import('./database.js')).supabase().then((db) => db.auth.getUser());
  return (await uploadFiles(list, { bucket: 'jobs', folder: user.id })).map(({ path, name }) => ({ path, name }));
}
async function busy(btn, label, fn) {
  setBusy(btn, true, label);
  try { await fn(); } catch (e) { showError(e); } finally { if (btn.isConnected) setBusy(btn, false); }
}

/** One step. Finishing, declining and sending back ask for a note first. */
async function step(btn) {
  if (btn.dataset.joStep === 'done') return handOver(btn);
  const to = btn.dataset.joStep; const person = btn.dataset.who; const j = S.job; const name = j.people.find((p) => p.id === person)?.name;
  let v = { text: null, files: [] };
  const Q = { returned: [`What should ${name} correct?`, 'Corrections', 'Send'], rejected: [`Reject the work of ${name}?`, 'Why is it not accepted?', 'Reject'], checked: [`Approve the work of ${name}?`, 'A word to the administrator and to them (you can leave this empty)', 'Approve and send'], completed: [`Final approval for the work of ${name}?`, 'A word to them (you can leave this empty)', 'Approve'] }[to];
  const again = to === 'returned' && j.people.find((p) => p.id === person)?.status === 'completed'; const kept = again ? j.work.drafts.filter((d) => d.person.id === person && d.state === 'draft' && !d.reopened) : [];
  if (again) Q.splice(0, 3, `Reopen the job for ${name}?`, 'What still has to be done?', 'Reopen the job');
  if (Q) {
    let files = () => []; const must = ['returned', 'rejected'].includes(to);
    const p = dialog({ title: Q[0], body: `<div class="field"><label for="jo-t">${esc(Q[1])}</label><textarea id="jo-t" rows="4" maxlength="5000"></textarea><span class="jo-err" data-jo-err role="alert"></span></div>${kept.length ? `<fieldset class="sub-tasks"><legend>Open these drafts again, so that they go on from them</legend>${kept.map((d) => `<label class="check"><input type="checkbox" data-jo-draft="${esc(d.revision_id)}" ${kept.length === 1 ? 'checked' : ''}> ${esc(d.title || d.code)} <code class="tr-id">${esc(d.code)}</code></label>`).join('')}</fieldset>` : ''}${['completed', 'checked'].includes(to) ? '' : drop('step', 'Add photos or files')}`,
      actions: [{ label: 'Back', value: null, ghost: true }, { label: Q[2], collect: (d) => ({ text: $('#jo-t', d).value.trim(), files: files(), drafts: $$('[data-jo-draft]:checked', d).map((x) => x.dataset.joDraft) }), validate: (d) => { const ok = !must || $('#jo-t', d).value.trim(); $('[data-jo-err]', d).textContent = ok ? '' : 'Write a few words first.'; return !!ok; } }] });
    const input = $('dialog[open] [data-jo-files="step"]'); if (input) files = fileDrop(input);
    v = await p; if (!v) return;
  }
  await busy(btn, 'Saving…', async () => { one((await api('step', { id: j.id, to, person, text: v.text, drafts: v.drafts, files: await add(v.files) })).job); toast(to === 'checked' ? 'Sent to the administrator.' : again ? `The job is open again for ${name}.` : to === 'completed' ? `The job is done for ${name}.` : 'Saved.', 'success'); });
}

/** "I cannot do it right now": a request to the one who gave the job. It is never a refusal by itself. */
async function cannot(btn) {
  const v = await dialog({ title: 'You cannot do it right now?', body: `<p>Your request goes to ${esc(S.job.by === 'You' ? 'the administrator' : S.job.by)} and the administrator. The job stays yours until they answer.</p><div class="field"><label for="jo-t">Why not now?</label><textarea id="jo-t" rows="4" maxlength="2000"></textarea><span class="jo-err" data-jo-err role="alert"></span></div><div class="field"><label for="jo-until">When could you do it? (optional)</label><input type="date" id="jo-until" min="${S.today}"></div>`,
    actions: [{ label: 'Back', value: null, ghost: true }, { label: 'Send the request', collect: (d) => ({ text: $('#jo-t', d).value.trim(), until: $('#jo-until', d).value }), validate: (d) => { const ok = $('#jo-t', d).value.trim(); $('[data-jo-err]', d).textContent = ok ? '' : 'Write a few words first.'; return !!ok; } }] });
  if (v) await busy(btn, 'Sending…', async () => { one((await api('ask', { id: S.job.id, ...v })).job); toast('Your request is sent.', 'success'); });
}
async function answer(btn) {
  const p = S.job.people.find((x) => x.id === btn.dataset.joAnswer);
  const v = await dialog({ title: `Answer ${p.name}`, body: `<p>“${esc(p.asked.text)}”</p><fieldset class="jo-hows"><legend class="visually-hidden">Your answer</legend>
      <label class="jo-person"><input type="radio" name="how" value="later" checked><span>Do it later, by a new last day</span></label><div class="field jo-later"><label for="jo-until">New last day for ${esc(p.name)}</label><input type="date" id="jo-until" min="${S.today}" value="${esc(p.asked.until || '')}"></div>
      <label class="jo-person"><input type="radio" name="how" value="release"><span>Release them from this job order</span></label><label class="jo-person"><input type="radio" name="how" value="keep"><span>Please do it as planned</span></label></fieldset>
      <div class="field"><label for="jo-t">A word to them (optional)</label><textarea id="jo-t" rows="3" maxlength="2000"></textarea><span class="jo-err" data-jo-err role="alert"></span></div>`,
    actions: [{ label: 'Back', value: null, ghost: true }, { label: 'Send the answer', collect: (d) => ({ how: $('[name=how]:checked', d).value, until: $('#jo-until', d).value, text: $('#jo-t', d).value.trim() }), validate: (d) => { const ok = $('[name=how]:checked', d).value !== 'later' || $('#jo-until', d).value; $('[data-jo-err]', d).textContent = ok ? '' : 'Choose the new last day.'; return !!ok; } }] });
  if (v) await busy(btn, 'Sending…', async () => { one((await api('answer', { id: S.job.id, person: p.id, ...v })).job); toast('Answered.', 'success'); });
}

// ------------------------------------------------------------- give or change --
async function form(j, run = S.run) {
  let team; let teams; let projects; try { ({ people: team, groups: teams, projects } = await api('people')); } catch (e) { history.replaceState(null, '', location.pathname); await list(); return showError(e); }
  if (run !== S.run) return;
  if (!S.today) S.today = new Intl.DateTimeFormat('en-CA', { timeZone: 'Asia/Kolkata' }).format(new Date());
  const inJob = new Map((j?.people || []).map((p) => [p.id, p])); let keep = j ? [...j.files] : [];
  // People who can no longer be chosen, for example because their account is on hold, stay listed while they are in the job.
  const extra = [...inJob.values()].filter((p) => !team.some((t) => t.id === p.id)).map((p) => ({ id: p.id, name: p.name, type: 'other' }));
  const groups = [...TYPE, ['other', 'Also in this job']].map(([k, l]) => [k, l, [...team, ...extra].filter((p) => p.type === k)]).filter(([, , l]) => l.length);
  S.root.innerHTML = `<p><a class="link small" href="#${j ? j.id : ''}" data-jo-back>← Back</a></p><h2 class="h3">${j ? `Change ${esc(j.code)}` : 'Give a job order'}</h2>
    <form class="form jo-form" data-jo-form novalidate>
      <div class="field"><label for="jo-title">What is the job?</label><input id="jo-title" name="title" maxlength="160" required value="${esc(j?.title || '')}" placeholder="For example: Photograph the new marble column"></div>
      <div class="field"><label for="jo-det">Details</label><textarea id="jo-det" name="details" rows="6" maxlength="10000" placeholder="What has to be done, and how you want it">${esc(j?.details || '')}</textarea></div>
      <div class="form-grid"><div class="field"><label for="jo-due">Last day (optional)</label><input id="jo-due" name="due_on" type="date" value="${esc(j?.due_on || '')}" ${j ? '' : `min="${S.today}"`}></div>
        <div class="field"><label for="jo-pri">Priority</label><select id="jo-pri" name="priority">${Object.entries(PRIORITY).map(([k, l]) => `<option value="${k}" ${k === (j?.priority || 'normal') ? 'selected' : ''}>${l}</option>`).join('')}</select></div>
        <div class="field full"><label for="jo-place">Place (optional)</label><input id="jo-place" name="place" maxlength="160" value="${esc(j?.place || '')}"></div>
        ${projects.length || j?.project ? `<div class="field full"><label for="jo-proj">Project (optional)</label><select id="jo-proj" name="request_id"><option value="">Not part of a project</option>${[...(j?.project && !projects.some((x) => x.id === j.project.id) ? [j.project] : []), ...projects].map((x) => `<option value="${esc(x.id)}" ${x.id === j?.project?.id ? 'selected' : ''}>${esc(`${x.code} ${x.title}`)}</option>`).join('')}</select></div>` : ''}</div>
      <fieldset class="jo-who"><legend>What has to be done, line by line (optional)</legend><p class="small muted">Each line is compared later with what was done, what was not done, and what was changed without being asked for.</p><ol class="jo-lines" data-jo-lines></ol><button type="button" class="btn small ghost" data-jo-line>Add a line</button></fieldset>
      <div data-jo-kept></div>${drop('form', 'Add photos or files, up to 20 MB each')}
      <fieldset class="jo-who"><legend>Who should do it?</legend>
        ${teams.length || j?.group ? `<div class="field"><label for="jo-group">Group (optional)</label><select id="jo-group" name="group_id"><option value="">No group</option>${[...(j?.group && !teams.some((g) => g.id === j.group.id) ? [{ ...j.group, people: [] }] : []), ...teams].map((g) => `<option value="${esc(g.id)}" ${g.id === j?.group?.id ? 'selected' : ''}>${esc(`${g.name} (${g.code})`)}</option>`).join('')}</select><small class="muted">Choosing a group ticks its members. Groups are made in Messages.</small></div>` : ''}
        ${team.length + extra.length ? `<div class="flex between"><input type="search" class="search-input" data-jo-find placeholder="Find a name" aria-label="Find a name"><span class="small muted" data-jo-count role="status"></span></div>
        <div class="jo-pick">${groups.map(([k, l, ps]) => `<div data-group><p class="jo-group">${l}${k !== 'other' && ps.length > 1 ? ` <button type="button" class="link small" data-jo-all>All</button>` : ''}</p>${ps.map((p) => { const s = inJob.get(p.id)?.status; const fixed = ['done', 'checked', 'to_admin', 'completed', 'rejected'].includes(s);
    return `<label class="jo-person" data-name="${esc(`${p.name} ${p.about || ''}`.toLowerCase())}"><input type="checkbox" value="${esc(p.id)}" ${s ? 'checked' : ''} ${fixed ? 'disabled' : ''}><span>${esc(p.name)}${p.about ? ` <small>${esc(p.about)}</small>` : ''}${fixed ? ' <small>has done it</small>' : ''}</span></label>`; }).join('')}</div>`).join('')}</div>`
    : '<p class="muted">There is nobody to give a job to yet. Add people in Settings, Roles &amp; permissions.</p>'}</fieldset>
      <div data-jo-parts></div>
      <p class="small muted">Everybody you choose gets a notice and an email, and has their own progress in the job.</p>
      <div class="flex"><button class="btn" type="submit">${j ? 'Save the changes' : 'Give the job order'}</button><a class="btn ghost" href="#${j ? j.id : ''}" data-jo-back>Cancel</a></div></form>`;
  const f = $('[data-jo-form]', S.root); const files = fileDrop($('[data-jo-files]', f));
  const chosen = () => $$('.jo-pick input:checked', f).map((i) => i.value);
  const count = () => { const c = $('[data-jo-count]', f); if (c) c.textContent = `${chosen().length} chosen`; };
  const kept = () => { $('[data-jo-kept]', f).innerHTML = keep.length ? `<ul class="file-list">${keep.map((x, i) => `<li><span>${esc(x.name)}</span><button type="button" class="chip" data-jo-unkeep="${i}">Remove</button></li>`).join('')}</ul>` : ''; };
  // What each chosen person does, and the lines of the job: what was typed stays while people are ticked on and off.
  const parts = Object.fromEntries((j?.people || []).map((p) => [p.id, { area: p.area || '', task: p.task || '' }])); let lines = (j?.work.tasks || []).map((t) => ({ id: t.id, text: t.text, person: t.person?.id || '' }));
  const nameOf = (id) => [...team, ...extra].find((p) => p.id === id)?.name || inJob.get(id)?.name || '';
  const drawParts = () => { const l = chosen(); $('[data-jo-parts]', f).innerHTML = l.length ? `<fieldset class="jo-who"><legend>Each person's work area and task (optional)</legend><datalist id="jo-areas">${['Home page', 'Gallery', 'Artworks', 'Design Studio', 'Daily Journal', 'Research', 'Courses', 'Media Library', 'Studio'].map((x) => `<option value="${x}">`).join('')}</datalist>
    ${l.map((id) => `<div class="jo-part" data-part="${esc(id)}"><strong>${esc(nameOf(id))}</strong><input aria-label="Programme or work area of ${esc(nameOf(id))}" data-k="area" list="jo-areas" maxlength="160" placeholder="Programme or work area" value="${esc(parts[id]?.area || '')}"><input aria-label="Task of ${esc(nameOf(id))}" data-k="task" maxlength="1000" placeholder="Their task" value="${esc(parts[id]?.task || '')}"></div>`).join('')}</fieldset>` : ''; drawLines(); };
  const drawLines = () => { const l = chosen(); $('[data-jo-lines]', f).innerHTML = lines.map((t, i) => `<li data-line="${i}"><input aria-label="Line ${i + 1}" data-k="text" maxlength="500" placeholder="For example: New picture in the opening section" value="${esc(t.text)}"><select aria-label="For whom, line ${i + 1}" data-k="person"><option value="">Everybody</option>${l.map((id) => `<option value="${esc(id)}" ${id === t.person ? 'selected' : ''}>${esc(nameOf(id))}</option>`).join('')}</select><button type="button" class="icon-btn" data-jo-unline="${i}" aria-label="Remove line ${i + 1}">×</button></li>`).join(''); };
  count(); kept(); drawParts();
  f.addEventListener('change', (e) => {
    if (e.target.name === 'group_id') { const g = teams.find((x) => x.id === e.target.value); if (g) $$('.jo-pick input', f).forEach((i) => { if (!i.disabled && g.people.includes(i.value)) i.checked = true; }); drawParts(); }
    else if (e.target.closest('.jo-pick')) drawParts();
    count();
  });
  f.addEventListener('input', (e) => { const p = e.target.closest('[data-part]'); const t = e.target.closest('[data-line]'); if (p) (parts[p.dataset.part] ||= {})[e.target.dataset.k] = e.target.value; if (t) lines[+t.dataset.line][e.target.dataset.k] = e.target.value; });
  f.addEventListener('click', (e) => {
    if (e.target.closest('[data-jo-line]')) { lines.push({ text: '', person: '' }); drawLines(); $('[data-jo-lines] li:last-child input', f).focus(); }
    const x = e.target.closest('[data-jo-unline]'); if (x) { lines.splice(+x.dataset.joUnline, 1); drawLines(); }
  });
  f.addEventListener('keydown', (e) => { if (e.key === 'Enter' && e.target.closest('[data-line]') && e.target.matches('input')) { e.preventDefault(); $('[data-jo-line]', f).click(); } });
  f.addEventListener('input', (e) => { if (!e.target.matches('[data-jo-find]')) return; const q = e.target.value.trim().toLowerCase(); $$('.jo-person', f).forEach((l) => { l.hidden = !l.dataset.name.includes(q); }); $$('[data-group]', f).forEach((g) => { g.hidden = !$('.jo-person:not([hidden])', g); }); });
  f.addEventListener('keydown', (e) => { if (e.key === 'Enter' && e.target.matches('[data-jo-find]')) e.preventDefault(); });
  f.addEventListener('click', (e) => {
    const a = e.target.closest('[data-jo-all]'); if (a) { const b = $$('.jo-person:not([hidden]) input:not(:disabled)', a.closest('[data-group]')); const on = b.some((x) => !x.checked); b.forEach((x) => { x.checked = on; }); count(); drawParts(); }
    const u = e.target.closest('[data-jo-unkeep]'); if (u) { keep.splice(+u.dataset.joUnkeep, 1); kept(); }
  });
  f.onsubmit = async (e) => {
    e.preventDefault(); const v = Object.fromEntries(new FormData(f).entries());
    if (!v.title.trim()) { f.title.focus(); return toast('Write what the job is.', 'error'); }
    if (!chosen().length) { $('.jo-who', f).scrollIntoView({ block: 'center' }); return toast('Choose at least one person.', 'error'); }
    await busy($('[type=submit]', f), 'Saving…', async () => {
      const r = await api('save', { id: j?.id || '', title: v.title, details: v.details, place: v.place, priority: v.priority, due_on: v.due_on, people: chosen(), ...('group_id' in v ? { group_id: v.group_id } : {}), ...('request_id' in v ? { request_id: v.request_id } : {}), parts: Object.fromEntries(chosen().map((id) => [id, { area: parts[id]?.area || '', task: parts[id]?.task || '' }])), tasks: lines.filter((t) => t.text.trim()), files: [...keep.map(({ path, name }) => ({ path, name })), ...await add(files())] });
      history.replaceState(null, '', `#${r.job.id}`); S.run++; one(r.job); scrollTo(0, 0); toast(j ? 'Changes saved.' : `${r.job.code} is given.`, 'success');
    });
  };
  if (!j) f.title.focus();
}

async function onClick(e) {
  const at = (s) => e.target.closest(s); let b;
  try {
    if ((b = at('[data-jo-stop]'))) { e.preventDefault(); const p = S.people.find((x) => x.id === b.dataset.joStop); if (await confirmDialog(`Stop ${p.name} from giving job orders?`, 'They can no longer give, change or cancel job orders. The jobs they already gave go on, and you can cancel those. You can switch it on again at any time.', 'Stop giving')) await setAccess(b, p.id, p.actions.filter((a) => !isGive(a)), 'Stopped.'); }
    else if ((b = at('[data-jo-tab]'))) { S.which = b.dataset.joTab; await list(); }
    else if ((b = at('[data-jo-show]'))) { S.show = b.dataset.joShow; $$('[data-jo-show]', S.root).forEach((x) => { x.classList.toggle('is-on', x === b); x.setAttribute('aria-pressed', x === b); }); rows(); }
    else if ((b = at('[data-jo-step]'))) await step(b);
    else if ((b = at('[data-jo-cannot]'))) await cannot(b);
    else if ((b = at('[data-jo-withdraw]'))) await withdraw(b);
    else if ((b = at('[data-jo-wd]'))) await answerWithdrawal(b);
    else if ((b = at('[data-jo-delete]'))) await removeJob(b);
    else if ((b = at('[data-jo-restore]'))) { if (await confirmDialog('Restore this job order?', 'It appears again for everybody in it, and goes on where it stood.', 'Restore')) await busy(b, 'Restoring…', async () => { const r = await api('restore', { id: b.dataset.joRestore }); S.which = null; history.replaceState(null, '', `#${r.job.id}`); S.run++; one(r.job); toast(`${r.job.code} is restored.`, 'success'); }); }
    else if ((b = at('[data-jo-answer]'))) await answer(b);
    else if ((b = at('[data-tr-sub]')) && !S.root.onclick) await openSubmission(b.dataset.trSub, { onChange: () => go().catch(showError) });
    else if (at('[data-jo-edit]')) await form(S.job);
    else if (at('[data-jo-back]') && S.job && location.hash.slice(1) === S.job.id) { e.preventDefault(); await go(); }   // from "Change": the address is already this job
    else if (at('[data-jo-cancel]') && await confirmDialog('Cancel this job order?', 'Everybody who has not finished is told that they need not do it any more. The job order stays in the list as cancelled.', 'Cancel the job order')) { one((await api('cancel', { id: S.job.id })).job); toast('Cancelled.', 'success'); }
  } catch (err) { showError(err); }
}

/** The administration's screen (js/admin/shell.js). */
export const render = () => jobs($('[data-admin]'));
