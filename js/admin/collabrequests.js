// FILE #742 · Collaboration requests: review applications of students and artists · see docs/FILE-MAP.md
/* CRDC Admin — Collaboration requests
   Visitors & students apply from My CRDC → Collaborate with CRDC. People with collaborators.view read the
   applications, collaborators.edit reviews them (documents, questions, eligibility). Approving for interview, the final
   approval and declining belong to the administrator. The server decides which buttons exist (request.may) and checks
   every step again (functions/v1/collab-requests, api/lib/Applications.php). */
import { $, $$, esc, url, fmtDate, fmtDateTime, showError, toast, dialog, icon } from '../components.js';
import { invoke } from '../database.js';
import { CONFIG } from '../config.js';
import { eligibilityHTML } from '../collabapply.js';
import { area, setNavCount } from './shell.js';
import { planInterview, interviewsHTML, interviewStep, createAccount, accountHTML, welcomeAgain, drawAccounts, interviewSettings } from './collabpanels.js';

const KIND = { student: 'Student Collaboration', artist: 'Artist Collaboration' };
const SECTIONS = [
  ['Requests', [['student', 'Student collaboration requests'], ['artist', 'Artist collaboration requests'], ['verify', 'Eligibility verification']]],
  ['Interviews', [['approved', 'Approved for interview'], ['upcoming', 'Upcoming interviews'], ['held', 'Completed interviews']]],
  ['Decisions', [['final', 'Final approval pending'], ['account', 'Account creation'], ['accepted', 'Accepted collaborators'], ['declined', 'Declined applications']]],
  ['Collaborators', [['students', 'Active student collaborators'], ['artists', 'Active artist collaborators'], ['posts', 'MY STUDIO post approvals']]],
];
const BADGE = { new: 'warn', info_resubmitted: 'warn', info_requested: 'info', in_review: 'info', eligible: 'ok', ineligible: 'sold', interview_approved: 'info', interview_scheduled: 'info', interview_completed: 'info', final_review: 'info', accepted: 'ok', account_pending: 'warn', account_created: 'ok', onboarded: 'ok', declined: 'sold', withdrawn: '' };
const ELIG = { eligible: ['info', 'Eligible by dates'], pending: ['warn', 'Pending verification'], confirmed: ['ok', 'Eligible, confirmed'], refused: ['sold', 'Not eligible'], ineligible: ['sold', 'Not eligible'] };
const NONE = { section: '', interview_from: '', interview_to: '', interviewer: '', decision: '', q: '', kind: '', stage: '', eligibility: '', from: '', to: '' };
let filter = { ...NONE }; let data = { requests: [], counts: {}, stages: {} };
const day = (d) => fmtDate(d + 'T12:00:00+05:30');
const mb = (n) => (!n ? '' : n >= 1048576 ? `${(n / 1048576).toFixed(1)} MB` : `${Math.max(1, Math.round(n / 1024))} KB`);
const src = (f) => CONFIG.SUPABASE_URL + f.url;

/** A link from the dashboard or an email opens its application: collab-requests.html#<id>. */
const fromLink = () => { const id = location.hash.slice(1); if (/^[0-9a-f-]{36}$/i.test(id)) { history.replaceState(null, '', location.pathname + location.search); openRequest(id); } };
export async function render() { await load(); fromLink(); window.addEventListener('hashchange', fromLink); }

async function load() {
  try { data = await invoke('collab-requests', { action: 'list', ...filter }); } catch (e) { area().innerHTML = ''; showError(e); return; }
  setNavCount('[data-collab-n]', data.counts?.new || 0);
  draw();
}

const chip = (k, l, n) => `<button type="button" data-section="${k}" aria-pressed="${filter.section === k}"><strong>${n ?? 0}</strong><span>${esc(l)}</span></button>`;
const PEOPLE = { students: 'student', artists: 'artist' };   // the sections that list accounts instead of applications

function draw() {
  const c = data.sections || {}; const sel = (name, label, first, opts) => `<label class="field"><span>${esc(label)}</span><select name="${name}"><option value="">${esc(first)}</option>${Object.entries(opts).map(([k, l]) => `<option value="${k}" ${filter[name] === k ? 'selected' : ''}>${esc(l)}</option>`).join('')}</select></label>`;
  const date = (name, label) => `<label class="field"><span>${esc(label)}</span><input type="date" name="${name}" value="${esc(filter[name])}"></label>`;
  const people = PEOPLE[filter.section]; const more = ['from', 'to', 'interview_from', 'interview_to', 'interviewer', 'decision', 'eligibility'].some((k) => filter[k]); const any = Object.entries(filter).some(([k, v]) => v && k !== 'section');
  area().innerHTML = `<nav class="cw-sections" aria-label="Sections">${SECTIONS.map(([title, list]) => [title, list.filter(([k]) => k in c)]).filter(([, l]) => l.length).map(([title, list]) => `<div><h2>${esc(title)}</h2><div class="cw-groups">${list.map(([k, l]) => (k === 'posts' ? `<a href="${url('admin/students.html?tab=review')}"><strong>${c.posts}</strong><span>${esc(l)}</span></a>` : chip(k, l, c[k]))).join('')}</div></div>`).join('')}</nav>
    <form class="cw-filter" data-filter>
      <label class="field is-wide"><span>Search</span><input type="search" name="q" value="${esc(filter.q)}" placeholder="Name, email or reference" maxlength="100"></label>
      ${people ? '' : `${sel('kind', 'Category', 'Student and artist', KIND)}${sel('stage', 'Status', 'All statuses', data.stages || {})}
      <details class="cw-more" ${more ? 'open' : ''}><summary>More filters</summary><div>${sel('eligibility', 'Eligibility', 'Any', { eligible: 'Eligible by dates', pending: 'Pending verification', confirmed: 'Confirmed', refused: 'Not eligible' })}
        ${date('from', 'Sent from')}${date('to', 'Sent until')}${date('interview_from', 'Interview from')}${date('interview_to', 'Interview until')}
        ${sel('interviewer', 'Interviewer', 'Anybody', Object.fromEntries((data.interviewers || []).map((v) => [v.id, v.name])))}${sel('decision', 'Final decision', 'Any', { open: 'Not decided yet', accepted: 'Accepted', declined: 'Declined' })}</div></details>`}
      <div class="flex"><button class="btn small">Search</button>${any || filter.section ? '<button class="btn small ghost" type="button" data-clear>Show all</button>' : ''}${data.is_admin ? '<button class="btn small ghost" type="button" data-settings>Settings</button>' : ''}</div>
    </form>
    <h2 class="h3">${esc(SECTIONS.flatMap(([, l]) => l).find(([k]) => k === filter.section)?.[1] || 'All applications')}</h2>
    <div class="cw-list" data-list>${people ? '' : data.requests.map((r) => { const e = ELIG[r.eligibility]; return `<button type="button" class="cw-row" data-open="${esc(r.id)}">
        <span class="cw-who"><strong>${esc(r.person.name || 'No name')}</strong><span class="small muted">${esc(r.person.email)}</span></span>
        <span class="cw-kind">${esc(KIND[r.kind])}<span class="small muted">${esc(r.code)} · ${esc(fmtDate(r.created_at))}</span>${r.interview ? `<span class="small">Interview ${r.interview.status === 'completed' ? 'held' : ''} ${esc(fmtDateTime(r.interview.starts_at))}</span>` : ''}</span>
        <span class="cw-badges"><span class="badge ${BADGE[r.stage] || ''}">${esc(r.stage_label)}</span>${e ? `<span class="badge ${e[0]}">${esc(e[1])}</span>` : ''}</span></button>`; }).join('') || `<p class="empty">${any || filter.section ? 'No application here.' : 'No applications yet.'}</p>`}</div>`;
  if (people) drawAccounts($('[data-list]', area()), people, filter.q, openRequest);
  const f = $('[data-filter]', area());
  f.onsubmit = (e) => { e.preventDefault(); filter = { ...filter, ...Object.fromEntries(new FormData(f).entries()) }; load(); };
  $$('select, input[type=date]', f).forEach((x) => { x.onchange = () => f.requestSubmit(); });
  area().onclick = (e) => {
    const g = e.target.closest('[data-section]'); if (g) { filter = { ...filter, stage: '', kind: '', section: filter.section === g.dataset.section ? '' : g.dataset.section }; load(); return; }
    if (e.target.closest('[data-settings]')) { interviewSettings(); return; }
    if (e.target.closest('[data-clear]')) { filter = { ...NONE }; load(); return; }
    const o = e.target.closest('[data-open]'); if (o) openRequest(o.dataset.open);
  };
}

/* ----------------------------------------------------- one document, large -- */
async function preview(f) {
  const d = document.createElement('dialog'); d.className = 'cw-preview'; d.setAttribute('aria-label', f.name);
  d.innerHTML = `<header><div><strong>${esc(f.label)}</strong><span class="small muted">${esc([f.code, f.name].filter(Boolean).join(' · '))}</span></div><div class="flex">${f.mime.startsWith('image/') ? '<button class="btn small ghost" type="button" data-zoom>Full size</button>' : ''}<a class="btn small ghost" href="${esc(src(f))}&download=${encodeURIComponent(f.name)}" download="${esc(f.name)}">Download</a><button class="icon-btn" type="button" data-x aria-label="Close">${icon.close}</button></div></header><div class="cw-stage"></div>`;
  document.body.append(d); const stage = $('.cw-stage', d); let task = null;
  d.addEventListener('close', () => { task?.destroy(); d.remove(); }); $('[data-x]', d).onclick = () => d.close(); d.showModal();
  if (f.mime.startsWith('image/')) {
    stage.innerHTML = `<img src="${esc(src(f))}" alt="${esc(f.name)}">`; $('[data-zoom]', d).onclick = (e) => { e.target.textContent = stage.classList.toggle('is-full') ? 'Fit to window' : 'Full size'; };
  } else if (f.mime.startsWith('video/')) stage.innerHTML = `<video src="${esc(src(f))}" controls playsinline></video>`;
  else if (f.mime === 'application/pdf') {
    stage.innerHTML = '<p class="muted">Opening…</p>';
    try {
      const { pdfDocument } = await import('../ocr.js'); const bytes = await (await fetch(src(f))).arrayBuffer(); if (!d.open) return;
      task = await pdfDocument(bytes); const doc = await task.promise; stage.innerHTML = ''; const width = Math.min(stage.clientWidth - 24, 1000);
      for (let i = 1; i <= Math.min(doc.numPages, 40) && d.open; i++) {
        const page = await doc.getPage(i); const one = page.getViewport({ scale: 1 }); const vp = page.getViewport({ scale: (width / one.width) * Math.min(devicePixelRatio || 1, 2) });
        const c = document.createElement('canvas'); c.width = vp.width; c.height = vp.height; c.style.width = `${width}px`; c.setAttribute('role', 'img'); c.setAttribute('aria-label', `Page ${i} of ${doc.numPages}`); stage.append(c); await page.render({ canvas: c, canvasContext: c.getContext('2d'), viewport: vp }).promise;
      }
      if (doc.numPages > 40) stage.insertAdjacentHTML('beforeend', `<p class="muted">The first 40 of ${doc.numPages} pages are shown. Download the file to read all of it.</p>`);
    } catch (e) { if (!d.open) return; console.warn('[crdc] pdf preview', e?.message); stage.innerHTML = '<p>This PDF cannot be shown here. It may be locked or damaged. You can download it.</p>'; }
  } else stage.innerHTML = '<p>This file cannot be shown here. You can download it.</p>';
}

/** Ask for a note or a date before an action. Resolves with the values, or null. */
const ask = ({ title, text, label, must = true, ok, date = false }) => dialog({
  title, body: `<p>${esc(text)}</p>${date ? `<div class="field"><label for="cw-date">Date of the interview<span class="req">*</span></label><input id="cw-date" type="date" required></div>` : ''}
    <div class="field"><label for="cw-note">${esc(label)}${must ? '<span class="req">*</span>' : ''}</label><textarea id="cw-note" rows="4" maxlength="4000" ${must ? 'required' : ''}></textarea></div>`,
  actions: [{ label: 'Cancel', value: null, ghost: true }, { label: ok, validate: (d) => $$('input, textarea', d).every((x) => { x.value = x.value.trim(); return x.reportValidity(); }), collect: (d) => ({ note: $('#cw-note', d).value, date: $('#cw-date', d)?.value }) }],
});

/* ------------------------------------------------- the window of one application -- */
let win = null;
async function openRequest(id) {
  let r;
  try { r = (await invoke('collab-requests', { action: 'get', id })).request; } catch (e) { showError(e); return; }
  if (win) win.close();
  const d = document.createElement('dialog'); d.className = 'cw-win'; d.setAttribute('aria-labelledby', 'cw-title'); win = d; document.body.append(d);
  d.addEventListener('close', () => { d.remove(); if (win === d) win = null; });
  const show = () => {
    const at = $('.cw-body', d)?.scrollTop || 0; d.innerHTML = windowHTML(r); $('.cw-body', d).scrollTop = at;
    $$('[data-x]', d).forEach((b) => { b.onclick = () => d.close(); });
  };
  const act = async (action, more = {}, done = 'Saved.') => {
    $$('button', d).forEach((b) => { b.disabled = true; });
    try { r = (await invoke('collab-requests', { action, id: r.id, ...more })).request; toast(done, 'success'); load(); } catch (e) { showError(e); }
    if (d.open) show();
  };
  const take = (x) => { if (x) { r = x; load(); } if (d.open) show(); };
  const steps = {
    start_review: () => act('start_review', {}, 'The review has started.'),
    more_info: async () => { const v = await ask({ title: 'Ask for more information', text: 'The applicant gets this by email and can update the application.', label: 'What do you need?', ok: 'Send' }); if (v) act('more_info', v, 'Sent to the applicant.'); },
    note: async () => { const v = await ask({ title: 'Internal note', text: 'Only people at CRDC who review applications can read it.', label: 'Note', ok: 'Save the note' }); if (v) act('note', v); },
    eligible: async () => {
      const differs = r.calculated?.result !== 'eligible';
      const v = differs ? await ask({ title: 'Confirm eligibility', text: 'This differs from the calculated eligibility. Your reason is kept in the history.', label: 'Reason', ok: 'Confirm eligible' }) : await dialog({ title: 'Confirm eligibility', body: '<p>You checked the student documents and they fit the application. The applicant is told that the documents were checked.</p>', actions: [{ label: 'Cancel', value: null, ghost: true }, { label: 'Confirm eligible', value: { note: '' } }] });
      if (v) act('confirm', { ...v, eligible: true }, 'Eligibility confirmed.');
    },
    ineligible: async () => { const v = await ask({ title: 'Not eligible', text: 'The applicant reads this reason. The application stays open until it is declined.', label: 'Reason', ok: 'Mark as not eligible' }); if (v) act('confirm', { ...v, eligible: false }, 'Marked as not eligible.'); },
    approve_interview: async () => { const v = await ask({ title: 'Approve for interview', text: 'The applicant is told that they are shortlisted. This does not accept the collaboration and opens no account.', label: 'Message to the applicant (optional)', must: false, ok: 'Approve for interview' }); if (v) act('approve_interview', v, 'Approved for interview. The applicant was emailed.'); },
    schedule: async () => take(await planInterview(r)),
    create_account: async () => take(await createAccount(r)),
    interview_held: async () => { const v = await ask({ title: 'Record an interview held elsewhere', text: 'Use this when the interview has taken place outside this website, such as at CRDC or by phone. The applicant is told that it is completed; the notes stay with CRDC.', label: 'Who held it, and how did it go?', ok: 'Interview completed', date: true }); if (v) act('interview_held', v, 'Interview recorded.'); },
    final_review: () => act('final_review', {}, 'The final review has started.'),
    final_approve: async () => { const v = await ask({ title: 'Final collaboration approval', text: 'This accepts the collaboration and tells the applicant. In the next step you create the collaborator account with its ID; nothing opens before that.', label: 'Message to the applicant (optional)', must: false, ok: 'Accept the collaboration' }); if (!v) return; await act('final_approve', v, 'Accepted. Now create the account.'); if (r.stage === 'account_pending') steps.create_account(); },
    decline: async () => { const v = await ask({ title: 'Decline this application', text: 'The applicant gets this by email. A declined application cannot be reopened; they can apply again.', label: 'Reason', ok: 'Decline' }); if (v) act('decline', v, 'Declined. The applicant was emailed.'); },
  };
  d.addEventListener('click', async (e) => {
    const s = e.target.closest('[data-step]'); const v = e.target.closest('[data-view]'); const k = e.target.closest('[data-verdict]'); const o = e.target.closest('[data-other]');
    const v2 = e.target.closest('[data-ivs]');
    if (v2) take(await interviewStep(r, v2.closest('[data-iv]').dataset.iv, v2.dataset.ivs));
    if (e.target.closest('[data-welcome]') && await welcomeAgain(r.collaborator.id)) act('get', {}, 'The welcome email was sent.');
    if (s) steps[s.dataset.step]();
    if (v) preview(r.files[+v.dataset.view]);
    if (o) openRequest(o.dataset.other);
    if (k) {
      const file = r.files[+k.dataset.i]; let note = '';
      if (k.dataset.verdict === 'refused') { const x = await ask({ title: 'Document not accepted', text: `${file.label}: ${file.name}. Only CRDC reads this. Use “Ask for more information” to tell the applicant.`, label: 'Why?', ok: 'Not accepted' }); if (!x) return; note = x.note; }
      act('document', { file: file.id, verdict: k.dataset.verdict, note });
    }
  });
  show(); d.showModal();
}

function windowHTML(r) {
  const m = r.may; const dt = r.details || {}; const val = (k, x) => (k === 'level' ? r.levels[x] || x : k === 'study' ? (x === 'studying' ? 'Currently studying' : 'Degree completed') : k === 'duration' ? `${x} year${Number(x) === 1 ? '' : 's'}` : /_date$/.test(k) ? day(x) : x);
  const LONG = ['biography', 'practice', 'interest', 'statement']; const keys = Object.keys(r.labels).filter((k) => dt[k]);
  const facts = [['Email address', r.account.email], ...keys.filter((k) => !LONG.includes(k)).map((k) => [r.labels[k], val(k, dt[k])]), ...(keys.length ? [] : [['Contact number', r.account.phone], ['Education', r.account.education], ['Discipline', r.discipline]])].filter(([, x]) => x);
  const long = keys.length ? keys.filter((k) => LONG.includes(k)).map((k) => [r.labels[k], dt[k]]) : [['Statement', r.statement], ['Experience', r.experience]].filter(([, x]) => x);
  const photo = r.files.find((f) => f.slot === 'photo' && !f.replaced && f.url); const e = r.calculated; const n = r.now;
  const file = (f, i) => `<li class="cw-file ${f.replaced ? 'is-old' : ''}">
      ${f.url ? `<button type="button" class="cw-thumb" data-view="${i}" aria-label="Preview ${esc(f.name)}">${f.mime.startsWith('image/') ? `<img src="${esc(src(f))}" alt="" loading="lazy">` : `<span>${f.mime === 'application/pdf' ? 'PDF' : f.mime.startsWith('video/') ? 'Video' : 'File'}</span>`}</button>` : '<span class="cw-thumb"><span>Missing</span></span>'}
      <div><strong>${esc(f.label)}</strong><span class="small muted">${esc([f.code, f.name, mb(f.size)].filter(Boolean).join(' · '))}</span>
        ${f.replaced ? '<span class="small">Taken out by the applicant in an update.</span>' : f.verdict ? `<span class="small"><span class="badge ${f.verdict === 'verified' ? 'ok' : 'sold'}">${f.verdict === 'verified' ? 'Verified' : 'Not accepted'}</span> ${esc(f.checked_by || '')}, ${esc(fmtDateTime(f.checked_at))}${f.verdict_note ? `<br>${esc(f.verdict_note)}` : ''}</span>` : ''}
        <span class="flex">${f.url ? `<button type="button" class="chip" data-view="${i}">Preview</button><a class="chip" href="${esc(src(f))}&download=${encodeURIComponent(f.name)}" download="${esc(f.name)}">Download</a>` : ''}
        ${m.document && f.id && !f.replaced ? (f.verdict ? `<button type="button" class="chip" data-verdict="" data-i="${i}">Take the check back</button>` : `<button type="button" class="chip" data-verdict="verified" data-i="${i}">Mark as verified</button><button type="button" class="chip" data-verdict="refused" data-i="${i}">Not accepted</button>`) : ''}</span></div></li>`;
  const btn = (step, label, ghost = true) => `<button type="button" class="btn small ${ghost ? 'ghost' : ''}" data-step="${step}">${esc(label)}</button>`;
  return `<header class="cw-head">${photo ? `<img src="${esc(src(photo))}" alt="Photograph of the applicant">` : ''}<div><h2 id="cw-title">${esc(r.person.name || r.account.email)}</h2><p class="small">${esc(KIND[r.kind])} · ${esc(r.code)} · sent ${esc(fmtDateTime(r.created_at))}</p></div>
      <span class="badge ${BADGE[r.stage] || ''}">${esc(r.stage_label)}</span><button type="button" class="icon-btn" data-x aria-label="Close">${icon.close}</button></header>
    <div class="cw-body"><div class="cw-cols"><div>
      ${r.doubles.length ? `<div class="notice"><strong>Please look at this:</strong><ul>${r.doubles.map((x) => `<li>${esc(x.why)} <button type="button" class="link" data-other="${esc(x.id)}">${esc(x.code)}</button></li>`).join('')}</ul></div>` : ''}
      ${interviewsHTML(r)}
      <section><h3>Details</h3><dl class="cw-facts">${facts.map(([k, x]) => `<div><dt>${esc(k)}</dt><dd>${esc(x)}</dd></div>`).join('')}</dl></section>
      ${long.length ? `<section><h3>In their words</h3>${long.map(([k, x]) => `<h4>${esc(k)}</h4><p class="ca-pre">${esc(x)}</p>`).join('')}</section>` : ''}
      ${r.links.length ? `<section><h3>Links</h3><ul>${r.links.map((l) => `<li><a href="${esc(l.url)}" target="_blank" rel="noopener noreferrer nofollow">${esc(l.label || l.url)}</a></li>`).join('')}</ul></section>` : ''}
      <section><h3>Documents</h3>${r.files.length ? `<ul class="cw-files">${r.files.map(file).join('')}</ul>` : '<p class="muted">No documents.</p>'}</section></div>
      <aside>${r.kind === 'student' ? `<section><h3>Eligibility</h3>${r.confirmed !== null ? `<p><span class="badge ${r.confirmed ? 'ok' : 'sold'}">${r.confirmed ? 'Confirmed by CRDC' : 'Not eligible, decided by CRDC'}</span></p>` : ''}
          <h4>Calculated on the day of the application</h4>${e ? eligibilityHTML(e) + (e.flags.length ? `<ul class="small cw-flags">${e.flags.map((x) => `<li>${esc(x)}</li>`).join('')}</ul>` : '') : '<p class="small muted">Sent before eligibility was calculated.</p>'}
          ${n && e && (n.result !== e.result || n.until !== e.until) ? `<h4>As of today</h4>${eligibilityHTML(n)}` : ''}
          ${m.confirm ? `<div class="flex">${r.confirmed !== true ? btn('eligible', 'Confirm eligible') : ''}${r.confirmed !== false ? btn('ineligible', 'Not eligible') : ''}</div>` : ''}</section>` : ''}
        ${accountHTML(r)}<section><h3>Account</h3><p class="small">${esc([r.account.code, r.account.role === 'customer' ? 'Visitor & student account' : r.account.staff_type || r.account.role, r.account.since ? `since ${fmtDate(r.account.since)}` : ''].filter(Boolean).join(' · '))}</p></section>
        <section><h3>History</h3><ol class="ca-steps">${r.history.map((h) => `<li><strong>${esc(h.event)}</strong>${h.ref ? ` <span class="small">${esc(h.ref)}</span>` : ''}<span class="small muted">${esc(h.by)}${h.role === 'website' ? '' : ` (${esc(h.role)})`}, ${esc(fmtDateTime(h.at))}</span>${h.from && h.to ? `<span class="small">${esc(h.from)} to ${esc(h.to)}</span>` : ''}${h.note ? `<p class="small ca-pre">${esc(h.note)}</p>` : ''}</li>`).join('')}</ol>${m.note ? btn('note', 'Add an internal note') : ''}</section></aside></div></div>
    <footer class="cw-foot"><button type="button" class="btn small ghost" data-x>Close</button><span class="cw-gap"></span>
      ${m.decline ? btn('decline', 'Decline') : ''}${m.more_info ? btn('more_info', 'Ask for more information') : ''}${m.start_review ? btn('start_review', 'Start review') : ''}
      ${m.approve_interview ? btn('approve_interview', 'Approve for interview', false) : ''}${m.interview_held ? btn('interview_held', 'Interview held elsewhere') : ''}${m.schedule ? btn('schedule', 'Schedule the interview', false) : ''}${m.create_account ? btn('create_account', 'Create the account', false) : ''}${m.final_review ? btn('final_review', 'Start final review') : ''}${m.final_approve ? btn('final_approve', 'Final collaboration approval', false) : ''}</footer>`;
}
