// FILE #764 · Collaboration requests: interviews, assessments, accounts of collaborators, settings · see docs/FILE-MAP.md
/* The parts of the administrator's collaboration dashboard that go beyond one application form: planning an interview,
   reading what happened in it, creating the collaborator account, and the lists of active collaborators.
   The server checks everything again (api/lib/Interviews.php, api/lib/Collab.php). */
import { $, $$, esc, url, fmtDate, fmtDateTime, toast, showError, dialog, confirmDialog } from '../components.js';
import { invoke } from '../database.js';

const STATUS = { scheduled: ['info', 'Scheduled'], live: ['ok', 'Taking place now'], completed: ['ok', 'Completed'], cancelled: ['sold', 'Cancelled'] };
const req = '<span class="req">*</span>';
const ist = (iso) => { const s = new Date(iso).toLocaleString('sv-SE', { timeZone: 'Asia/Kolkata' }); return { date: s.slice(0, 10), time: s.slice(11, 16) }; };

/** A form in a window that stays open, with what was typed, until the server has accepted it. */
export function formWindow({ title, body, ok, send, wide = false, ready }) {
  return new Promise((done) => {
    const d = document.createElement('dialog'); d.className = `modal cw-form ${wide ? 'is-wide' : ''}`; d.setAttribute('aria-labelledby', 'cwf-title'); let out = null;
    d.innerHTML = `<form method="dialog"><h2 class="h3" id="cwf-title">${esc(title)}</h2><div class="cwf-body">${body}</div><p class="field-error" data-err role="alert" hidden></p><div class="modal-foot"><button type="button" class="btn ghost" data-no>Cancel</button><button class="btn" data-ok>${esc(ok)}</button></div></form>`;
    document.body.append(d); d.addEventListener('close', () => { d.remove(); done(out); }); $('[data-no]', d).onclick = () => d.close();
    $('form', d).onsubmit = async (e) => {
      e.preventDefault(); const b = $('[data-ok]', d); const err = $('[data-err]', d); err.hidden = true; b.disabled = true;
      try { out = await send(d); d.close(); } catch (x) { err.textContent = x.message || String(x); err.hidden = false; err.scrollIntoView({ block: 'nearest' }); b.disabled = false; }
    };
    ready?.(d); d.showModal();
  });
}

/* ---------------------------------------------------------- planning -- */
export async function planInterview(r, i = null) {
  let people; let max;
  try { ({ people, max } = await invoke('collab-interviews', { action: 'people', request: r.id })); } catch (e) { showError(e); return null; }
  const t = i ? ist(i.starts_at) : { date: '', time: '' }; const has = new Map((i?.interviewers || []).map((v) => [v.id, v.host]));
  people.sort((a, b) => has.has(b.id) - has.has(a.id));
  return formWindow({
    title: i ? `Change the interview ${i.code}` : 'Schedule the interview', ok: i ? 'Save and tell everybody' : 'Schedule and send the invitations', wide: true,
    body: `<div class="cwf-grid"><div class="field"><label for="iv-date">Date${req}</label><input id="iv-date" type="date" required value="${t.date}" min="${ist(new Date()).date}"></div>
        <div class="field"><label for="iv-time">Time (India, IST)${req}</label><input id="iv-time" type="time" required value="${t.time}"></div>
        <div class="field"><label for="iv-min">Expected duration in minutes${req}</label><input id="iv-min" type="number" required min="10" max="240" step="5" value="${i?.minutes || 45}"></div></div>
      <fieldset class="cwf-people"><legend>Interviewers${req} <span class="small muted" data-n></span></legend>
        <input type="search" placeholder="Search by name" aria-label="Search by name" data-find>
        <div class="cwf-list">${people.map((p) => `<div class="cwf-person" data-name="${esc(p.name.toLowerCase())}"><label><input type="checkbox" name="who" value="${esc(p.id)}" ${has.has(p.id) ? 'checked' : ''}> <span><strong>${esc(p.name)}</strong><span class="small muted">${esc([p.type, p.designation].filter(Boolean).join(', '))}</span></span></label>
          <label class="small cwf-host"><input type="checkbox" name="host" value="${esc(p.id)}" ${has.get(p.id) ? 'checked' : ''}> Host</label></div>`).join('') || '<p class="muted">Nobody can be chosen yet.</p>'}</div>
        <p class="hint">A host lets people in, can remove somebody, and ends the interview. You can always do this too. Up to ${max} interviewers.</p></fieldset>
      <div class="field"><label for="iv-ins">Instructions for the applicant and the interviewers (optional)</label><textarea id="iv-ins" rows="3" maxlength="4000">${esc(i?.instructions || '')}</textarea></div>
      <div class="field"><label for="iv-note">Internal note, read only by the interviewers (optional)</label><textarea id="iv-note" rows="2" maxlength="4000">${esc(i?.internal_note || '')}</textarea></div>
      <p class="small muted">The interview takes place in the interview room of this website. ${i ? 'Everybody concerned is told what changed for them.' : 'The applicant and the interviewers get an invitation by email and in their account, and reminders a day and an hour before.'}</p>`,
    ready: (d) => {
      const sync = () => {
        $$('.cwf-person', d).forEach((p) => { const on = $('[name=who]', p).checked; const h = $('[name=host]', p); $('.cwf-host', p).classList.toggle('is-off', !on); h.disabled = !on; if (!on) h.checked = false; });
        $('[data-n]', d).textContent = `${$$('[name=who]:checked', d).length} chosen`;
      };
      sync(); d.addEventListener('change', sync);
      $('[data-find]', d).oninput = (e) => { const q = e.target.value.trim().toLowerCase(); $$('.cwf-person', d).forEach((p) => { p.hidden = !!q && !p.dataset.name.includes(q) && !$('[name=who]', p).checked; }); };
      $('[data-find]', d).onkeydown = (e) => { if (e.key === 'Enter') e.preventDefault(); };
    },
    send: async (d) => {
      const interviewers = $$('[name=who]:checked', d).map((x) => ({ id: x.value, host: $$('[name=host]:checked', d).some((h) => h.value === x.value) }));
      if (!interviewers.length) throw new Error('Choose at least one interviewer.');
      const x = await invoke('collab-interviews', { action: i ? 'change' : 'schedule', id: i?.id, request: r.id, date: $('#iv-date', d).value, time: $('#iv-time', d).value, minutes: +$('#iv-min', d).value, instructions: $('#iv-ins', d).value, internal_note: $('#iv-note', d).value, interviewers });
      toast(i ? 'Saved. Everybody concerned was told.' : 'Scheduled. The invitations were sent.', 'success'); return x.request;
    },
  });
}

/* ------------------------------------------- interviews of an application -- */
export function interviewsHTML(r) {
  if (!r.interviews?.length) return '';
  return `<section class="cw-interviews"><h3>${r.interviews.length > 1 ? 'Interviews' : 'Interview'}</h3>${r.interviews.map((i) => {
    const [cls, label] = STATUS[i.status]; const who = i.interviewers.map((v) => v.name + (v.host ? ' (host)' : '')).join(', '); const open = i.status === 'scheduled' || i.status === 'live';
    return `<article class="cw-iv" data-iv="${esc(i.id)}"><header><div><strong>${esc(i.when)}</strong><span class="small muted">${esc(i.code)} · ${i.lasted ? `lasted ${i.lasted} min` : `${i.minutes} min planned`}</span></div><span class="badge ${cls}">${label}</span></header>
      <p class="small"><strong>Interviewers:</strong> ${esc(who)}</p>
      ${i.cancel_reason ? `<p class="small ca-pre">Reason: ${esc(i.cancel_reason)}</p>` : ''}${i.instructions ? `<p class="small ca-pre"><strong>Instructions:</strong> ${esc(i.instructions)}</p>` : ''}${i.internal_note ? `<p class="small ca-pre"><strong>Internal note:</strong> ${esc(i.internal_note)}</p>` : ''}
      ${i.attended?.length ? `<p class="small"><strong>Took part:</strong> ${i.attended.map((p) => `${esc(p.name)} (${p.role === 'applicant' ? 'applicant, ' : ''}${p.minutes} min)`).join(', ')}</p>` : ''}
      ${r.is_admin ? `<div class="flex">${open ? `<a class="btn small ${i.status === 'live' || i.open ? '' : 'ghost'}" href="${url(`admin/interviews.html?id=${i.id}`)}">Open the interview page</a>` : ''}${i.status === 'scheduled' ? '<button type="button" class="btn small ghost" data-ivs="change">Reschedule or change</button><button type="button" class="btn small ghost" data-ivs="cancel">Cancel the interview</button>' : ''}
        ${i.status === 'completed' ? `<button type="button" class="btn small ghost" data-ivs="summary">${i.summary ? 'Change the summary' : 'Write the final summary'}</button>` : ''}${i.rec_used ? '<button type="button" class="btn small ghost" data-ivs="recordings">Recordings</button>' : ''}</div>` : ''}
      ${r.is_admin && i.status !== 'cancelled' ? assessmentsHTML(i) : ''}
      ${i.summary ? `<h4>Final internal summary</h4><p class="ca-pre">${esc(i.summary)}</p>` : ''}</article>`; }).join('')}</section>`;
}

/** Every interviewer beside the others; a criterion nobody scored stays out. */
function assessmentsHTML(i) {
  const list = i.assessments || []; const missing = i.interviewers.filter((v) => !list.some((a) => a.user === v.id)).map((v) => v.name);
  if (!list.length) return i.status === 'completed' ? `<h4>Assessments</h4><p class="small muted">None yet. Waiting for ${esc(missing.join(', '))}.</p>` : '';
  const crit = [...new Set(list.flatMap((a) => a.criteria))].filter((c) => list.some((a) => a.scores[c])); const mean = (c) => { const n = list.map((a) => a.scores[c]).filter(Boolean); return (n.reduce((x, y) => x + y, 0) / n.length).toFixed(1); };
  return `<h4>Assessments</h4><div class="table-wrap"><table class="data cw-assess"><thead><tr><th></th>${list.map((a) => `<th>${esc(a.name)}<span class="small muted">${esc(a.code)}</span></th>`).join('')}${list.length > 1 ? '<th>Average</th>' : ''}</tr></thead><tbody>
      <tr><th scope="row">Recommendation</th>${list.map((a) => `<td><strong>${esc(a.recommendation_label || '')}</strong></td>`).join('')}${list.length > 1 ? '<td></td>' : ''}</tr>
      ${crit.map((c) => `<tr><th scope="row">${esc(c)}</th>${list.map((a) => `<td>${a.scores[c] ? `${a.scores[c]} of 5` : 'No score'}</td>`).join('')}${list.length > 1 ? `<td>${mean(c)}</td>` : ''}</tr>`).join('')}
    </tbody></table></div>${list.filter((a) => a.comments).map((a) => `<p class="small ca-pre"><strong>${esc(a.name)}:</strong> ${esc(a.comments)}</p>`).join('')}${missing.length ? `<p class="small muted">Not submitted yet: ${esc(missing.join(', '))}.</p>` : ''}`;
}

/** What the buttons of one interview do. Resolves with the new application, or null. */
export async function interviewStep(r, id, step) {
  const i = r.interviews.find((x) => x.id === id);
  if (step === 'change') return planInterview(r, i);
  if (step === 'cancel') return formWindow({ title: `Cancel the interview ${i.code}`, ok: 'Cancel the interview', body: `<p>The applicant stays shortlisted. The applicant and the interviewers read this reason by email.</p><div class="field"><label for="iv-why">Reason${req}</label><textarea id="iv-why" rows="4" maxlength="2000" required></textarea></div>`,
    send: async (d) => { const x = await invoke('collab-interviews', { action: 'cancel', id, reason: $('#iv-why', d).value }); toast('Cancelled. Everybody was told.', 'success'); return x.request; } });
  if (step === 'summary') return formWindow({ title: 'Final internal summary', ok: 'Save the summary', body: `<p>Only you read this summary.</p><div class="field"><label for="iv-sum">Summary</label><textarea id="iv-sum" rows="8" maxlength="8000">${esc(i.summary || '')}</textarea></div>`,
    send: async (d) => { const x = await invoke('collab-interviews', { action: 'summary', id, summary: $('#iv-sum', d).value }); toast('Saved.', 'success'); return x.request; } });
  if (step === 'recordings') {
    let x; try { x = await invoke('collab-interviews', { action: 'recordings', id }); } catch (e) { showError(e); return null; }
    const pick = await dialog({ title: `Recordings of ${i.code}`, body: x.recordings.length ? `<p class="small muted">Only you can open them. The links work for one hour.${x.until ? ` The recordings are deleted automatically on ${esc(fmtDate(x.until))}.` : ''}</p><ul class="cw-recs">${x.recordings.map((v) => `<li><span>${esc(v.at ? fmtDateTime(v.at) : '')}, ${Math.max(1, Math.round(v.seconds / 60))} min</span>${v.ready && v.url ? `<a class="btn small ghost" href="${esc(v.url)}" target="_blank" rel="noopener">Open</a>` : '<span class="small muted">Still being prepared</span>'}</li>`).join('')}</ul>` : '<p>There are no recordings any more.</p>',
      actions: [...(x.recordings.length ? [{ label: 'Delete now', value: 'delete', ghost: true }] : []), { label: 'Close', value: null }] });
    if (pick !== 'delete' || !(await confirmDialog('Delete the recordings?', 'They cannot be brought back. The history of the application keeps that there was a recording.', 'Delete'))) return null;
    try { await invoke('collab-interviews', { action: 'recordings_delete', id }); toast('Deleted.', 'success'); return (await invoke('collab-requests', { action: 'get', id: r.id })).request; } catch (e) { showError(e); }
  }
  return null;
}

/* --------------------------------------------------- creating the account -- */
export async function createAccount(r) {
  let p; try { p = await invoke('collab-accounts', { action: 'prepare', id: r.id }); } catch (e) { showError(e); return null; }
  const on = new Set(p.permissions); const cats = Array.isArray(p.catalog) ? p.catalog : Object.values(p.catalog);
  return formWindow({
    title: `Create the ${p.role} account`, ok: 'Create and activate the account', wide: true,
    body: `<div class="cwf-grid"><div class="field"><label for="ac-name">Full name${req}</label><input id="ac-name" required maxlength="200" value="${esc(p.name)}"></div>
        <div class="field"><label for="ac-code">${esc(p.role)} ID${req}</label><input id="ac-code" required maxlength="30" value="${esc(p.code)}" spellcheck="false" autocapitalize="characters"><p class="hint">This is the User ID for signing in. It starts with ${esc(p.prefix)}</p></div>
        <div class="field"><label for="ac-mail">Registered email address${req}</label><input id="ac-mail" type="email" value="${esc(p.email)}" readonly></div>
        <div class="field"><label for="ac-role">Account role</label><input id="ac-role" value="${esc(p.role)}" readonly></div></div>
      <label class="check"><input type="checkbox" id="ac-ok" required> <span>I checked the name and the email address.${req}</span></label>
      <fieldset class="cwf-perms"><legend>What this account can use</legend><p class="small">Dashboard, MY STUDIO, posts for approval, messages and job orders belong to every collaborator.</p>
        <label class="check"><input type="checkbox" name="gallery" checked> <span>My Gallery</span></label><label class="check"><input type="checkbox" name="editor" checked> <span>CRDC image editor</span></label></fieldset>
      ${cats.length ? `<details class="cwf-perms"><summary>More permissions in the administration</summary><p class="small">Drafts for the website go through your approval, whatever is chosen here.</p>${cats.map((c) => `<fieldset><legend>${esc(c.label)}</legend>${(Array.isArray(c.actions) ? c.actions.map((a) => [a.key || a.id || a[0], a.label || a[1]]) : Object.entries(c.actions)).map(([k, l]) => { const key = k.includes('.') ? k : `${c.key}.${k}`; return `<label class="check"><input type="checkbox" name="perm" value="${esc(key)}" ${on.has(key) ? 'checked' : ''}> <span>${esc(typeof l === 'string' ? l : l.label || k)}</span></label>`; }).join('')}</fieldset>`).join('')}</details>` : ''}
      <p class="small muted">${esc(p.name)} gets the acceptance email with the User ID and a link to choose a password. The link works once, for ${p.hours} hours. No password is ever sent by email. Earlier sign-ins of this account end.</p>`,
    ready: (d) => { const g = $('[name=gallery]', d); const e = $('[name=editor]', d); g.onchange = () => { e.disabled = !g.checked; if (!g.checked) e.checked = false; }; },
    send: async (d) => {
      const x = await invoke('collab-accounts', { action: 'create', id: r.id, name: $('#ac-name', d).value, code: $('#ac-code', d).value, email: $('#ac-mail', d).value, permissions: $$('[name=perm]:checked', d).map((c) => c.value), gallery: $('[name=gallery]', d).checked, editor: $('[name=editor]', d).checked });
      toast(x.email_sent ? 'The account is active. The welcome email was sent.' : 'The account is active, but the email could not be sent. Use “Send the welcome email again”.', x.email_sent ? 'success' : 'error', 9000); return x.request;
    },
  });
}

export function accountHTML(r) {
  const a = r.collaborator; if (!a) return '';
  const row = (ok, yes, no) => `<li>${ok ? `<span class="badge ok">Done</span> ${esc(yes)}` : `<span class="badge">Open</span> ${esc(no)}`}</li>`;
  return `<section><h3>Collaborator account</h3><p><strong>${esc(a.code)}</strong>${a.status !== 'active' ? ` <span class="badge sold">${esc(a.status)}</span>` : ''}</p><ul class="cw-recs small">${row(+a.welcome_ok, `Welcome email sent, ${a.welcome_at ? fmtDateTime(String(a.welcome_at).replace(' ', 'T').replace(/(\.\d+)?$/, 'Z')) : ''}`, 'The welcome email could not be sent')}${row(+a.password_set, 'Password chosen', 'Password not chosen yet')}${row(a.first_in_at, 'First sign-in', 'Not signed in yet')}${row(a.onboarded_at, 'Guidelines accepted', 'Guidelines not accepted yet')}</ul>
    ${r.is_admin && a.status === 'active' ? '<button type="button" class="btn small ghost" data-welcome>Send the welcome email again</button>' : ''}</section>`;
}
export async function welcomeAgain(account) {
  if (!(await confirmDialog('Send the welcome email again?', 'It contains a new password link. The earlier link stops working.', 'Send'))) return false;
  try { const x = await invoke('collab-accounts', { action: 'resend', id: account }); toast(x.email_sent ? 'Sent.' : 'The mail server did not accept the email.', x.email_sent ? 'success' : 'error'); return true; } catch (e) { showError(e); return false; }
}

/* ------------------------------------------------ active collaborators -- */
export async function drawAccounts(box, kind, q, open) {
  box.innerHTML = '<p class="muted">Loading…</p>'; let list;
  try { list = (await invoke('collab-accounts', { action: 'list', kind, q })).accounts; } catch (e) { box.innerHTML = ''; showError(e); return; }
  const day = (d) => (d ? fmtDate(d, { dateStyle: 'medium' }) : 'not yet');
  box.innerHTML = list.length ? `<div class="cw-accounts">${list.map((a) => `<article class="cw-acc" data-acc="${esc(a.id)}"><header><div><strong>${esc(a.name)}</strong><span class="small muted">${esc(a.code)} · ${esc(a.email)}</span></div><span class="badge ${a.status === 'active' ? 'ok' : 'sold'}">${a.status === 'active' ? 'Active' : 'Suspended'}</span></header>
      <p class="small">Since ${esc(day(a.created_at))} · last sign-in ${esc(day(a.last_in))} · onboarding ${a.onboarded_at ? 'completed' : 'open'} · ${a.published} published${a.waiting ? ` · <strong>${a.waiting} waiting for approval</strong>` : ''}</p>${a.note && a.status !== 'active' ? `<p class="small">Reason: ${esc(a.note)}</p>` : ''}
      <div class="flex">${a.request ? `<button type="button" class="chip" data-app="${esc(a.request)}">Application ${esc(a.application)}</button>` : ''}<a class="chip" href="${url(`admin/students.html?tab=work&person=${encodeURIComponent(a.user)}`)}">Posts</a>
        ${a.status === 'active' ? `${a.password_set || !a.welcome_at ? '' : '<button type="button" class="chip" data-again>Welcome email again</button>'}<button type="button" class="chip" data-hold>Suspend</button>` : '<button type="button" class="chip" data-release>Open the account again</button>'}</div></article>`).join('')}</div>`
    : `<p class="empty">${q ? 'Nobody matches this search.' : 'Nobody yet.'}</p>`;
  box.onclick = async (e) => {
    const app = e.target.closest('[data-app]'); if (app) { open(app.dataset.app); return; }
    const id = e.target.closest('[data-acc]')?.dataset.acc; if (!id) return; const again = () => drawAccounts(box, kind, q, open);
    if (e.target.closest('[data-again]')) { if (await welcomeAgain(id)) again(); return; }
    const hold = e.target.closest('[data-hold]'); if (!hold && !e.target.closest('[data-release]')) return;
    const done = hold ? await formWindow({ title: 'Suspend this collaborator', ok: 'Suspend', body: `<p>The person cannot use the dashboard or MY STUDIO, and their work is not shown on the website, until you open the account again. Nothing is deleted. They read this reason.</p><div class="field"><label for="ac-why">Reason${req}</label><textarea id="ac-why" rows="3" maxlength="500" required></textarea></div>`, send: (d) => invoke('collab-accounts', { action: 'hold', id, note: $('#ac-why', d).value }) })
      : await confirmDialog('Open the account again?', 'The person can sign in again and their published work is shown again.', 'Open again') && await invoke('collab-accounts', { action: 'release', id }).catch((x) => { showError(x); return null; });
    if (done) { toast('Saved.', 'success'); again(); }
  };
}

/* ---------------------------------------------------------- settings -- */
export async function interviewSettings() {
  let s; try { s = (await invoke('collab-interviews', { action: 'settings' })).settings; } catch (e) { showError(e); return; }
  await formWindow({ title: 'Interview and collaboration settings', ok: 'Save', wide: true,
    body: `<div class="field"><label for="cs-crit">Assessment criteria, one on each line</label><textarea id="cs-crit" rows="8">${esc(s.criteria.join('\n'))}</textarea><p class="hint">Interviewers score each one from 1 to 5; scores are optional. Leave the box empty for assessments without scores.</p></div>
      <div class="field"><label for="cs-days">Keep interview recordings for how many days?${req}</label><input id="cs-days" type="number" min="1" max="365" required value="${s.recording_days}"><p class="hint">Everybody in the room is told this before they agree to a recording.</p></div>
      <div class="field"><label for="cs-guide">Collaboration guidelines${req}</label><textarea id="cs-guide" rows="12" maxlength="8000" required>${esc(s.guidelines)}</textarea><p class="hint">Shown on the dashboard of every collaborator.</p></div>`,
    send: async (d) => { const x = await invoke('collab-interviews', { action: 'save_settings', criteria: $('#cs-crit', d).value.split('\n').map((v) => v.trim()).filter(Boolean), recording_days: +$('#cs-days', d).value, guidelines: $('#cs-guide', d).value }); toast('Saved.', 'success'); return x; } });
}
