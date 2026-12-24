// FILE #564 · My interviews: list, one interview with the application, private assessment · see docs/FILE-MAP.md
/* ==========================================================================
   CRDC — Interviews
     interviewers of the team   admin/interviews.html
     applicants, students       customer/interviews.html
   An interviewer sees the interviews they are assigned to; an applicant their own. The server decides what
   is sent to whom (functions/v1/collab-interviews, api/lib/Interviews.php). The interview itself takes place
   in js/interviewroom.js.
   ========================================================================== */
import { $, $$, esc, qs, fmtDateTime, fmtTime, zoneLabel, showError, toast } from './components.js';
import { invoke } from './database.js';
import { CONFIG } from './config.js';

export const api = (action, body = {}) => invoke('collab-interviews', { action, ...body });
export const fileSrc = (f) => CONFIG.SUPABASE_URL + f.url;
const KIND = { student: 'Student Collaboration', artist: 'Artist Collaboration' };
const STATUS = { scheduled: ['info', 'Scheduled'], live: ['ok', 'Taking place now'], completed: ['ok', 'Completed'], cancelled: ['sold', 'Cancelled'] };
const here = Intl.DateTimeFormat().resolvedOptions().timeZone;
/** The server writes every time in IST; somebody elsewhere also reads their own. */
const own = (i) => (['Asia/Kolkata', 'Asia/Calcutta'].includes(here) ? '' : `<span class="small muted">${esc(fmtDateTime(i.starts_at, here))} (${esc(zoneLabel(here))})</span>`);

let cssP;
const css = () => (cssP ||= new Promise((res) => { const l = document.createElement('link'); l.rel = 'stylesheet'; l.href = new URL('../css/interview.css', import.meta.url).href; l.onload = l.onerror = res; document.head.append(l); }));

export async function interviews(pane, { user }) {
  await css();
  const id = qs('id');
  if (id) { await one(pane, id, user); return; }
  let list; try { ({ interviews: list } = await api('mine')); } catch (e) { pane.innerHTML = ''; showError(e); return; }
  const card = (i) => { const [cls, label] = STATUS[i.status]; const todo = i.role === 'interviewer' && i.status === 'completed' && !i.assessed;
    return `<article class="iv-card"><header><div><strong>${esc(i.role === 'applicant' ? KIND[i.kind] : i.person)}</strong><span class="small muted">${esc(i.code)}${i.role === 'applicant' ? '' : ` · ${esc(KIND[i.kind])}${i.host && i.role === 'interviewer' ? ' · you are a host' : ''}`}</span></div><span class="badge ${cls}">${label}</span></header>
      <p>${esc(i.when)}, about ${i.minutes} minutes ${own(i)}</p>${i.role === 'applicant' ? '' : `<p class="small">Interviewers: ${esc(i.interviewers.map((v) => v.name).join(', '))}</p>`}
      <p><a class="btn small ${i.open || todo ? '' : 'ghost'}" href="?id=${esc(i.id)}">${i.open ? 'Open and enter' : todo ? 'Write your assessment' : 'Open'}</a></p></article>`; };
  const next = list.filter((i) => ['scheduled', 'live'].includes(i.status)); const past = list.filter((i) => !next.includes(i));
  pane.innerHTML = list.length ? `<h2 class="h3">Coming</h2><div class="iv-cards">${next.map(card).join('') || '<p class="empty">No interview is planned.</p>'}</div>${past.length ? `<h2 class="h3 mt-3">Earlier</h2><div class="iv-cards">${past.map(card).join('')}</div>` : ''}`
    : '<p class="empty">No interviews. When CRDC plans one with you, it appears here and you get an email.</p>';
}

/** The page in the administration (admin/interviews.html). */
export async function render() { const { area, ctx } = await import('./admin/shell.js'); await interviews(area(), { user: ctx.profile }); }

async function one(pane, id, user) {
  let r; try { r = await api('get', { id }); } catch (e) { pane.innerHTML = '<p><a href="?">All interviews</a></p>'; showError(e); return; }
  const i = r.interview; const team = i.role !== 'applicant'; const [cls, label] = STATUS[i.status]; const a = r.application;
  const wait = i.status === 'scheduled' && !i.open;
  pane.innerHTML = `<p class="small"><a href="?">All interviews</a></p>
    <section class="iv-head">${i.photo ? `<img src="${esc(CONFIG.SUPABASE_URL + i.photo)}" alt="Photograph of ${esc(i.person)}">` : ''}<div><h2>${esc(team ? i.person : 'Your interview with CRDC')}</h2><p class="small muted">${esc(KIND[i.kind])} · ${esc(i.code)}</p><p><strong>${esc(i.when)}</strong>, about ${i.minutes} minutes ${own(i)}</p>
      <p class="small">${team ? 'Interviewers' : 'You will meet'}: ${esc(i.interviewers.map((v) => v.name + (v.host && team ? ' (host)' : '')).join(', '))}</p></div><span class="badge ${cls}">${label}</span></section>
    ${i.cancel_reason ? `<div class="notice"><strong>Cancelled:</strong> <span class="iv-pre">${esc(i.cancel_reason)}</span></div>` : ''}
    ${i.instructions ? `<h3>Instructions</h3><p class="iv-pre">${esc(i.instructions)}</p>` : ''}${i.internal_note ? `<h3>Internal note</h3><p class="iv-pre">${esc(i.internal_note)}</p>` : ''}
    ${i.open ? `<div class="iv-enter"><div><strong>The interview room is open.</strong><p class="small">${team ? 'You can let the applicant in from the waiting room.' : 'You first test your camera and microphone, then wait until the host lets you in.'}</p></div><button type="button" class="btn" data-enter>Enter the interview room</button></div>`
      : wait ? `<div class="iv-enter"><div><strong>The interview room opens at ${esc(fmtTime(i.opens_at, 'Asia/Kolkata'))} IST${new Date(i.opens_at).toDateString() === new Date().toDateString() ? ' today' : ' on that day'}.</strong><p class="small">Use a computer, tablet or phone with a camera and a microphone, and a good internet connection.${team ? '' : ' You can show your portfolio and share your screen there.'}</p></div></div>`
        : i.status === 'completed' ? `<p>The interview has taken place${i.lasted ? ` and lasted ${i.lasted} minutes` : ''}. ${team ? '' : 'CRDC makes its decision now and writes to you.'}</p>` : ''}
    ${team ? `<div class="iv-cols"><div><h3>The application</h3>${a.facts.map((f) => (f.long ? `<h4>${esc(f.label)}</h4><p class="iv-pre">${esc(f.text)}</p>` : `<p><span class="small muted">${esc(f.label)}</span><br>${esc(f.text)}</p>`)).join('')}
        ${a.links?.length ? `<h4>Links</h4><ul>${a.links.map((l) => `<li><a href="${esc(l.url)}" target="_blank" rel="noopener noreferrer nofollow">${esc(l.label || l.url)}</a></li>`).join('')}</ul>` : ''}
        <h3>Portfolio</h3>${a.files.length ? `<div class="iv-files">${a.files.map((f, n) => `<button type="button" data-iv-file="${n}">${f.mime.startsWith('image/') ? `<img src="${esc(fileSrc(f))}" alt="" loading="lazy">` : `<span>${f.mime === 'application/pdf' ? 'PDF' : 'Video'}</span>`}<small>${esc(f.name)}</small></button>`).join('')}</div>` : '<p class="muted">No files. Look at the links.</p>'}</div>
      <aside><h3>Your assessment</h3><div data-assess></div></aside></div>` : ''}`;
  $('[data-enter]', pane)?.addEventListener('click', async () => {
    const { interviewRoom } = await import('./interviewroom.js');
    await interviewRoom({ id, interview: i, data: r, user, done: () => one(pane, id, user) });
  });
  if (team) {
    assessment($('[data-assess]', pane), id, r);
    $$('[data-iv-file]', pane).forEach((b) => { b.onclick = async () => { const { showFiles } = await import('./interviewroom.js'); showFiles(a.files, +b.dataset.ivFile); }; });
  }
}

/** The private assessment of one interviewer: on the interview page and inside the room. What is typed is kept as a draft. */
export function assessment(box, id, r) {
  const a = r.assessment; const sent = a?.submitted_at;
  if (!r.may_assess) { box.innerHTML = sent ? `<p class="small">Submitted ${esc(fmtDateTime(sent))}, ${esc(a.code)}.</p><p><strong>${esc(a.recommendation_label)}</strong></p>${Object.entries(a.scores).map(([c, n]) => `<p class="small">${esc(c)}: ${n} of 5</p>`).join('')}<p class="iv-pre">${esc(a.comments || '')}</p>` : '<p class="small muted">The assessment opens with the interview room.</p>'; return; }
  const uid = Math.random().toString(36).slice(2, 7);
  box.innerHTML = `<form class="iv-assess"><p class="small muted">Only the administrator reads it. The applicant and the other interviewers do not see it.</p>
    ${r.criteria.length ? `<fieldset class="iv-scores"><legend>Scores, 1 (weak) to 5 (excellent), optional</legend>${r.criteria.map((c, n) => `<div role="radiogroup" aria-labelledby="${uid}${n}"><span id="${uid}${n}">${esc(c)}</span><span>${[1, 2, 3, 4, 5].map((v) => `<label><input type="radio" name="s${n}" value="${v}" ${a?.scores?.[c] === v ? 'checked' : ''}><b>${v}</b></label>`).join('')}</span></div>`).join('')}</fieldset>` : ''}
    <div class="field"><label for="${uid}r">Overall recommendation<span class="req">*</span></label><select id="${uid}r" name="recommendation"><option value="">Choose</option>${Object.entries(r.recommend).map(([k, l]) => `<option value="${k}" ${a?.recommendation === k ? 'selected' : ''}>${esc(l)}</option>`).join('')}</select></div>
    <div class="field"><label for="${uid}c">Private comments (optional)</label><textarea id="${uid}c" name="comments" rows="5" maxlength="8000">${esc(a?.comments || '')}</textarea></div>
    <p class="field-error" data-err role="alert" hidden></p><p class="small muted" data-state>${sent ? `Submitted ${esc(fmtDateTime(sent))}, ${esc(a.code)}. You can change it until the administrator decides.` : ''}</p>
    <div class="flex"><button class="btn small">${sent ? 'Submit the changes' : 'Submit the assessment'}</button></div></form>`;
  const f = $('form', box); const err = $('[data-err]', f); const state = $('[data-state]', f); let t;
  const read = () => ({ id, recommendation: f.recommendation.value, comments: f.comments.value, scores: Object.fromEntries(r.criteria.map((c, n) => [c, +(f.querySelector(`[name=s${n}]:checked`)?.value || 0)]).filter(([, v]) => v)) });
  f.oninput = () => {
    err.hidden = true; if (sent) return;
    clearTimeout(t); t = setTimeout(async () => { try { r.assessment = (await api('assess', read())).assessment; if (!r.assessment.submitted_at) state.textContent = 'Draft saved. It counts only after you submit it.'; } catch { state.textContent = 'The draft could not be saved yet.'; } }, 900);
  };
  f.onsubmit = async (e) => {
    e.preventDefault(); clearTimeout(t);
    if (!f.recommendation.value) { err.textContent = 'Choose your overall recommendation.'; err.hidden = false; f.recommendation.focus(); return; }
    const b = $('button', f); b.disabled = true;
    try { r.assessment = (await api('assess', { ...read(), submit: true })).assessment; toast('Your assessment was submitted.', 'success'); assessment(box, id, r); } catch (x) { err.textContent = x.message; err.hidden = false; b.disabled = false; }
  };
}
