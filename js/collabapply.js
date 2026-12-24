// FILE #563 · Collaborate with CRDC: application forms for students and artists, live eligibility, own applications · see docs/FILE-MAP.md
/* The page "Collaborate with CRDC" of a visitor & student account.
   Two different forms: Student Collaboration and Artist Collaboration. Required fields carry a red asterisk.
   The eligibility of a student is worked out by the server from the dates and today's date, while the form is being
   filled in; the server checks everything again when the application arrives (functions/v1/collab-requests). */
import { $, $$, esc, url, fmtDate, fmtDateTime, showError, setBusy, validate, confirmDialog, toast } from './components.js';
import { invoke, uploadFiles } from './database.js';

const KIND = { student: 'Student Collaboration', artist: 'Artist Collaboration' };
const BADGE = { info_requested: 'info', eligible: 'ok', ineligible: 'sold', interview_approved: 'ok', interview_scheduled: 'ok', interview_completed: 'ok', accepted: 'ok', account_pending: 'ok', account_created: 'ok', onboarded: 'ok', declined: 'sold', withdrawn: '' };
const RESULT = { eligible: ['ok', 'Eligible'], pending: ['warn', 'Pending verification'], ineligible: ['sold', 'Not eligible'], incomplete: ['', 'Eligibility'] };
const req = '<span class="req" aria-hidden="true">*</span>';
const mb = (n) => (n >= 1048576 ? `${(n / 1048576).toFixed(1)} MB` : `${Math.max(1, Math.round(n / 1024))} KB`);

export function eligibilityHTML(e) {
  if (!e) return '';
  const [cls, label] = RESULT[e.result] || RESULT.incomplete;
  return `<div class="ca-elig is-${esc(e.result)}"><p><span class="badge ${cls}">${esc(label)}</span>${e.until && e.result !== 'ineligible' ? ` <strong>Until ${esc(fmtDate(e.until + 'T12:00:00+05:30'))}</strong>` : ''}</p>
    <p class="small">${esc(e.reason)}</p>${e.enrolled_for ? `<p class="small muted">Time enrolled: ${esc(e.enrolled_for)}</p>` : ''}</div>`;
}

export async function collaborate(pane, { user }) {
  let res; let page = null;
  const load = async () => { res = await invoke('collab-requests', { action: 'mine' }); };

  const card = (r) => `<article class="ca-card" data-app="${esc(r.id)}">
      <header><div><h3>${esc(KIND[r.kind])}</h3><span class="small muted">${esc(r.code)} · sent ${esc(fmtDate(r.created_at))}</span></div><span class="badge ${BADGE[r.stage] ?? 'warn'}">${esc(r.stage_label)}</span></header>
      ${r.stage === 'info_requested' && r.reviewer_note ? `<div class="notice"><strong>CRDC asks:</strong> <span class="ca-pre">${esc(r.reviewer_note)}</span></div>` : r.reviewer_note ? `<p class="small ca-pre"><strong>CRDC:</strong> ${esc(r.reviewer_note)}</p>` : ''}
      ${['new', 'in_review', 'info_requested', 'info_resubmitted'].includes(r.stage) ? eligibilityHTML(r.eligibility) : ''}
      ${['account_created', 'onboarded'].includes(r.stage) && r.kind === 'student' ? `<p><a class="btn small" href="${url('collaborator/dashboard.html')}">Open my collaborator account</a></p>`
        : ['interview_scheduled', 'interview_completed'].includes(r.stage) ? `<p><a class="btn small" href="${url('customer/interviews.html')}">My interviews</a></p>` : ''}
      ${r.history.length ? `<details><summary class="small">What happened so far</summary><ol class="ca-steps">${r.history.map((h) => `<li><strong>${esc(h.event)}</strong><span class="small muted">${esc(fmtDateTime(h.at))}</span>${h.note ? `<p class="small ca-pre">${esc(h.note)}</p>` : ''}</li>`).join('')}</ol></details>` : ''}
      ${r.may_edit || r.may_withdraw ? `<div class="flex">${r.may_edit ? `<button class="btn small" data-edit="${esc(r.id)}">Update my application</button>` : ''}${r.may_withdraw ? `<button class="btn small ghost" data-withdraw="${esc(r.id)}">Withdraw</button>` : ''}</div>` : ''}
    </article>`;

  const list = () => {
    const staff = res.role !== 'customer'; const busy = (k) => res.requests.some((r) => r.kind === k && r.may_withdraw);
    pane.innerHTML = `<p class="lead">Students and artists can apply to collaborate with Chitrankan Research & Development Centre.</p>
      ${staff ? `<div class="notice">Your account is already a CRDC ${esc(res.staff_type || res.role)} account. <a href="${url('collaborator/login.html')}">Collaborator sign in</a></div>` : `
      <div class="ca-kinds">
        <section><h2 class="h3">Student Collaboration</h2><p>For students who are enrolled now, for two years after completing a degree, and for six months after completing a postgraduate degree.</p>
          <p class="small muted">Keep ready: a photograph, your student ID card, your course dates and your portfolio.</p>
          ${busy('student') ? '<p class="small"><strong>Your application is open. CRDC will answer it first.</strong></p>' : '<button class="btn" data-new="student">Apply as a student</button>'}</section>
        <section><h2 class="h3">Artist Collaboration</h2><p>For artists of any age. No degree, college or university is needed.</p>
          <p class="small muted">Keep ready: a photograph, your portfolio, and samples of your work or links to it.</p>
          ${busy('artist') ? '<p class="small"><strong>Your application is open. CRDC will answer it first.</strong></p>' : '<button class="btn" data-new="artist">Apply as an artist</button>'}</section>
      </div>`}
      <h2 class="h3 mt-2">My applications</h2>${res.requests.length ? res.requests.map(card).join('') : '<div class="empty">No applications yet.</div>'}`;
  };

  /* ---------------------------------------------------------- the form -- */
  const form = (kind, r = null) => {
    const student = kind === 'student'; const v = r ? { ...res.start, ...r.details } : res.start; const files = {}; const sent = new Map(); let dirty = false;
    const field = (name, label, { type = 'text', must = true, full = false, attr = '', hint = '', rows = 0, options = null } = {}) => {
      const id = `ca-${name}`; const a = `id="${id}" name="${name}" ${must ? 'required' : ''} ${attr} ${hint ? `aria-describedby="${id}-h"` : ''}`; const val = v[name] ?? '';
      return `<div class="field ${full ? 'full' : ''}" data-f="${name}"><label for="${id}">${esc(label)}${must ? req : ''}</label>${rows ? `<textarea ${a} rows="${rows}">${esc(val)}</textarea>`
        : options ? `<select ${a}><option value="">Choose</option>${Object.entries(options).map(([k, l]) => `<option value="${k}" ${val === k ? 'selected' : ''}>${esc(l)}</option>`).join('')}</select>`
          : `<input type="${type}" ${a} value="${esc(val)}">`}${hint ? `<span class="hint" id="${id}-h">${esc(hint)}</span>` : ''}</div>`;
    };
    const slot = (k, { must = true, hint = '' } = {}) => {
      const s = res.slots[k]; files[k] = { must, keep: (r?.files || []).filter((f) => f.slot === k), add: [], gone: [] };
      return `<div class="field full ca-slot" data-slot="${k}"><span class="label" id="ca-s-${k}">${esc(s.label)}${must ? req : ''}</span>
        <label class="dropzone"><input type="file" class="visually-hidden" ${s.max > 1 ? 'multiple' : ''} accept="${s.types.join(',')}" aria-labelledby="ca-s-${k}"><span>Drop ${s.max > 1 ? 'files' : 'a file'} here or <u>choose</u></span></label>
        <span class="hint">${esc(`${s.words}, up to ${s.mb} MB${s.max > 1 ? ` each, up to ${s.max} files` : ''}.`)}${hint ? ' ' + esc(hint) : ''}</span><ul class="ca-files"></ul></div>`;
    };
    const today = res.today; const links = (r?.links?.length ? r.links : []).concat([{}, {}, {}]).slice(0, Math.max(3, r?.links?.length || 0));
    const linkRows = `<fieldset class="full"><legend>Links to your work</legend>${links.map((l, i) => `<div class="form-grid"><div class="field"><label for="ca-ll${i}">Name of link ${i + 1}</label><input id="ca-ll${i}" data-ll maxlength="80" value="${esc(l.label || '')}"></div><div class="field"><label for="ca-lu${i}">Address of link ${i + 1}</label><input id="ca-lu${i}" data-lu type="url" placeholder="https://" maxlength="500" value="${esc(l.url || '')}"></div></div>`).join('')}</fieldset>`;
    pane.innerHTML = `<form class="form ca-form" novalidate data-ca="${kind}">
      <button class="link" type="button" data-back>Back to my applications</button>
      <h2 class="h3">${esc(KIND[kind])}${r ? ` · ${esc(r.code)}` : ''}</h2>
      <p class="small">Fields marked ${req.replace('aria-hidden="true"', '')} are required.</p>
      ${r?.reviewer_note ? `<div class="notice"><strong>CRDC asks:</strong> <span class="ca-pre">${esc(r.reviewer_note)}</span></div>` : ''}
      <section><h3>About you</h3><div class="form-grid">
        ${field('full_name', 'Full name', { attr: 'maxlength="200" autocomplete="name"' })}
        <div class="field"><label for="ca-email">Email address${req}</label><input id="ca-email" type="email" value="${esc(res.email || user.email || '')}" readonly aria-describedby="ca-email-h"><span class="hint" id="ca-email-h">The address of your account. CRDC writes to you here.</span></div>
        ${field('phone', 'Contact number', { type: 'tel', attr: 'maxlength="40" autocomplete="tel" inputmode="tel"', hint: 'With the country code, for example +91 98765 43210.' })}
        ${student ? field('birth_date', 'Date of birth', { type: 'date', attr: `max="${today}" min="1900-01-01"` }) : ''}
        ${student ? '' : field('city', 'City', { attr: 'maxlength="120"' }) + field('country', 'Country', { attr: 'maxlength="80" autocomplete="country-name"' })}
        ${slot('photo', { hint: 'A clear photograph of your face.' })}
      </div></section>
      ${student ? `<section><h3>Your studies</h3><div class="form-grid">
        ${field('course', 'Course or degree name', { attr: 'maxlength="200"', hint: 'For example Bachelor of Fine Arts.' })}
        ${field('level', 'Degree category', { options: res.levels })}
        ${field('duration', 'Total course duration in years', { type: 'number', attr: 'min="0.5" max="12" step="0.5" inputmode="decimal"', hint: 'For example 4, or 1.5 for one and a half years.' })}
        ${field('admission_date', 'Date of admission or course commencement', { type: 'date', attr: 'min="1950-01-01"' })}
        ${field('study', 'Current study status', { options: { studying: 'Currently studying', completed: 'Degree completed' } })}
        ${field('completion_date', 'Actual degree completion date', { type: 'date', attr: 'min="1950-01-01"' })}
        <div class="full" data-elig aria-live="polite"></div>
        ${field('college', 'College name', { attr: 'maxlength="200"' })}${field('university', 'University name', { attr: 'maxlength="200"' })}
        ${field('university_address', 'University full address', { full: true, rows: 2, attr: 'maxlength="500"' })}
        ${field('city', 'City', { attr: 'maxlength="120"' })}${field('country', 'Country', { attr: 'maxlength="80"' })}
        ${slot('student_id', { hint: 'Your name, the college and the validity must be readable.' })}
        ${slot('completion', { must: false, hint: 'If you completed your degree: the certificate or the final mark sheet, if you have it.' })}
      </div></section>
      <section><h3>Your portfolio and proposal</h3><div class="form-grid">${slot('portfolio')}${linkRows}
        ${field('interest', 'Area of interest and proposed contribution', { full: true, rows: 4, attr: 'maxlength="4000"', hint: 'What would you like to work on with CRDC, and what would you bring to it?' })}
        ${field('statement', 'Statement', { full: true, rows: 5, attr: 'minlength="30" maxlength="4000"', hint: 'Why would you like to collaborate with CRDC?' })}</div></section>`
        : `<section><h3>Your practice</h3><div class="form-grid">
        ${field('biography', 'Artist profile or biography', { full: true, rows: 5, attr: 'maxlength="4000"' })}
        ${field('practice', 'Artistic practice and areas of interest', { full: true, rows: 3, attr: 'maxlength="2000"' })}</div></section>
      <section><h3>Your work</h3><div class="form-grid">${slot('portfolio')}${slot('work', { must: false, hint: 'Give at least one work sample or one link below.' })}${linkRows}
        ${field('statement', 'Why do you wish to collaborate with CRDC?', { full: true, rows: 5, attr: 'minlength="30" maxlength="4000"' })}</div></section>`}
      <section><div class="form-grid">${slot('extra', { must: false, hint: 'Only if you want to add something, or if CRDC asked for it.' })}</div></section>
      <p class="small muted">Your documents are private. Only you and the people at CRDC who review applications can open them.</p>
      <div class="flex between"><button class="btn ghost" type="button" data-back>Cancel</button><button class="btn" type="submit">${r ? 'Send the update' : 'Send application'}</button></div></form>`;
    const f = $('form', pane); page = 'form'; pane.scrollIntoView({ block: 'start' });

    /* Files: checked here for kind and size, shown with a small picture, uploaded only when the form is sent. */
    const draw = (k) => {
      const st = files[k]; const ul = $(`[data-slot="${k}"] .ca-files`, f);
      ul.innerHTML = st.keep.map((x, i) => `<li><span>${esc(x.name)} · ${mb(x.size)} · already sent</span><button type="button" class="chip" data-gone="${i}">Take out</button></li>`).join('')
        + st.add.map((x, i) => `<li>${x.view ? `<img src="${x.view}" alt="">` : ''}<span>${esc(x.file.name)} · ${mb(x.file.size)}</span><button type="button" class="chip" data-rm="${i}">Remove</button></li>`).join('');
    };
    const problem = (k, msg) => { const el = $(`[data-slot="${k}"]`, f); $$('.field-error', el).forEach((x) => x.remove()); if (msg) el.insertAdjacentHTML('beforeend', `<span class="field-error" role="alert">${esc(msg)}</span>`); };
    const take = (k, chosen) => {
      const s = res.slots[k]; const st = files[k]; const bad = [];
      for (const file of chosen) {
        if (!s.types.includes(file.type)) { bad.push(`“${file.name}” is not one of the accepted kinds (${s.words}).`); continue; }
        if (file.size > s.mb * 1048576) { bad.push(`“${file.name}” is ${mb(file.size)}. One file may have up to ${s.mb} MB.`); continue; }
        if (s.max === 1) { st.gone.push(...st.keep.map((x) => x.id)); st.keep = []; st.add.forEach((x) => x.view && URL.revokeObjectURL(x.view)); st.add = []; }
        if (st.keep.length + st.add.length >= s.max) { bad.push(`Up to ${s.max} files.`); break; }
        st.add.push({ file, view: file.type.startsWith('image/') ? URL.createObjectURL(file) : '' });
      }
      dirty = true; draw(k); problem(k, bad.join(' '));
    };
    $$('[data-slot]', f).forEach((el) => {
      const k = el.dataset.slot; const z = $('.dropzone', el); const input = $('input', el); draw(k);
      input.onchange = () => { take(k, [...input.files]); input.value = ''; };
      z.ondragover = (e) => { e.preventDefault(); z.classList.add('is-over'); }; z.ondragleave = () => z.classList.remove('is-over');
      z.ondrop = (e) => { e.preventDefault(); z.classList.remove('is-over'); take(k, [...e.dataTransfer.files]); };
      el.addEventListener('click', (e) => {
        const g = e.target.closest('[data-gone]'); const m = e.target.closest('[data-rm]'); const st = files[k];
        if (g) st.gone.push(st.keep.splice(+g.dataset.gone, 1)[0].id); if (m) { const x = st.add.splice(+m.dataset.rm, 1)[0]; if (x.view) URL.revokeObjectURL(x.view); }
        if (g || m) draw(k);
      });
    });

    const data = () => Object.fromEntries([...new FormData(f).entries()].filter(([, x]) => typeof x === 'string'));
    let elig = null; let turn = 0; let timer;
    const showStudy = () => {
      const done = f.elements.study.value === 'completed'; const c = f.elements.completion_date;
      c.disabled = !done; c.required = done; c.closest('.field').hidden = !done; $('[data-slot="completion"]', f).hidden = !done; if (!done) c.value = '';
    };
    const check = async () => {
      const n = ++turn;
      try { const e = (await invoke('collab-requests', { action: 'eligibility', data: data() })).eligibility; if (n !== turn || !f.isConnected) return; elig = e; $('[data-elig]', f).innerHTML = eligibilityHTML(e); } catch (err) { if (n === turn) console.warn('[crdc] eligibility', err.message); }
    };
    f.addEventListener('input', (e) => {   // a corrected field loses its message at once
      dirty = true; const x = e.target; if (x.getAttribute('aria-invalid') && x.checkValidity()) { x.removeAttribute('aria-invalid'); $('.field-error', x.closest('.field'))?.remove(); }
    });
    if (student) {
      showStudy(); check();
      f.addEventListener('input', (e) => { if (['level', 'duration', 'admission_date', 'study', 'completion_date', 'birth_date'].includes(e.target.name)) { if (e.target.name === 'study') showStudy(); clearTimeout(timer); timer = setTimeout(check, 350); } });
    }
    $$('[data-back]', f).forEach((x) => { x.onclick = async () => { if (dirty && !await confirmDialog('Leave the form?', 'What you filled in is not sent and will be lost.', 'Leave')) return; page = null; list(); }; });
    f.onsubmit = async (e) => {
      e.preventDefault(); let first = null; const good = validate(f);
      for (const [k, st] of Object.entries(files)) { const none = st.must && !st.keep.length && !st.add.length; problem(k, none ? `Please add this: ${res.slots[k].label}` : ''); if (none) first ??= $(`[data-slot="${k}"]`, f); }
      const ls = $$('[data-lu]', f).map((x, i) => ({ url: x.value.trim(), label: $$('[data-ll]', f)[i].value.trim() })).filter((l) => l.url);
      if (!student && !files.work.keep.length && !files.work.add.length && !ls.length) { problem('work', 'Please add at least one work sample or one link to your work.'); first ??= $('[data-slot="work"]', f); }
      if (!good) return; if (first) { first.scrollIntoView({ block: 'center' }); return; }
      const btn = $('button[type=submit]', f); setBusy(btn, true, 'Sending…');
      try {
        if (student) { clearTimeout(timer); await check(); if (elig && ['ineligible', 'incomplete'].includes(elig.result)) { $('[data-elig]', f).scrollIntoView({ block: 'center' }); throw new Error(elig.reason); } }
        const out = [];
        for (const [k, st] of Object.entries(files)) {
          if (k === 'completion' && f.elements.study?.value !== 'completed') continue;
          for (const x of st.add) { if (!sent.has(x.file)) sent.set(x.file, (await uploadFiles([x.file], { folder: `${user.id}/collab` }))[0].path); out.push({ slot: k, path: sent.get(x.file), name: x.file.name }); }
        }
        await invoke('collab-requests', { action: 'submit', kind, id: r?.id, data: data(), links: ls, files: out, remove: Object.values(files).flatMap((st) => st.gone) });
        toast('Application sent. CRDC will reply by email.', 'success'); page = null; await load(); list(); pane.scrollIntoView({ block: 'start' });
      } catch (err) { showError(err); setBusy(btn, false); }
    };
  };

  pane.onclick = async (e) => {
    if (page) return;
    const n = e.target.closest('[data-new]'); const ed = e.target.closest('[data-edit]'); const w = e.target.closest('[data-withdraw]');
    if (n) form(n.dataset.new);
    if (ed) { const r = res.requests.find((x) => x.id === ed.dataset.edit); form(r.kind, r); }
    if (w && await confirmDialog('Withdraw this application?', 'CRDC will not decide it. You can send a new one later.', 'Withdraw')) {
      try { await invoke('collab-requests', { action: 'withdraw', id: w.dataset.withdraw }); toast('Application withdrawn.'); await load(); list(); } catch (err) { showError(err); }
    }
  };
  try { await load(); list(); } catch (err) { pane.innerHTML = ''; showError(err, pane); }
}
