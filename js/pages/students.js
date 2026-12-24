// FILE #609 · Student Collaboration pages and the guardian approval page · see docs/FILE-MAP.md
/* ==========================================================================
   students.html                 published student work, with filters
   student-work.html?slug=…      one work
   student.html?slug=…           one student and their published work
   guardian.html#t=…             a parent or guardian approves a student account
   Everything comes from functions/v1/students, which only ever returns the
   public part of a profile (never a birth date, email or guardian).
   ========================================================================== */
import { $, esc, url, thumb, qs, safeHTML, arrowLink, reveal, bindLightbox, fmtDate, notice, showError, setBusy } from '../components.js';
import { invoke } from '../database.js';
import { isConfigured } from '../config.js';
import { factsHTML, filesHTML } from '../studio.js';

const view = () => $('[data-view]');
const KINDS = { artwork: 'Artwork', project: 'Project', research: 'Research', writing: 'Writing', process: 'Process' };
const api = (action, body = {}) => invoke('students', { action, ...body });
const isArtist = (s) => s?.kind === 'artist';
const plainHeader = () => { document.body.dataset.hero = ''; window.crdcHeaderRefresh?.(); };
const where = (s) => [s.programme, s.institution, [s.city, s.country].filter(Boolean).join(', ')].filter(Boolean).join(' · ');

export const studentCard = (p) => `<a class="work-card" href="${url('student-work.html?slug=' + encodeURIComponent(p.slug))}">
    <div class="frame ratio-4x5">${p.cover || p.media?.[0] ? `<img src="${esc(thumb(p.cover || p.media[0].src))}" alt="${esc(p.title)}" loading="lazy">` : `<span class="collab-initial" aria-hidden="true">${esc(p.title.slice(0, 1))}</span>`}</div>
    <h3>${esc(p.title)}</h3><div class="meta">${esc([p.student?.display_name, isArtist(p.student) ? 'Artist collaborator' : null, KINDS[p.kind], p.year].filter(Boolean).join(' · '))}</div></a>`;

async function listPage() {
  if (!isConfigured()) { view().innerHTML = '<section class="section is-ivory"><div class="wrap"><p class="empty">Student work appears here once the site is connected.</p></div></section>'; return; }
  const state = { kind: qs('kind') || '', discipline: qs('discipline') || '', institution: qs('institution') || '', year: qs('year') || '', q: qs('q') || '', offset: 0 };
  const box = view();
  box.innerHTML = `<section class="section is-ivory"><div class="wrap">
    <form class="filters student-filters" data-f role="search" aria-label="Filter student work"></form>
    <div class="grid grid-4 mt-2" data-grid></div><div class="mt-2 center" data-more></div></div></section>
    <section class="section is-parchment"><div class="wrap band"><h2>Are you a student?</h2><div class="flex"><a class="btn" href="${url('customer/collaborate.html')}">Request Student Collaboration</a></div></div></section>`;
  let filters = null;
  const load = async (append = false) => {
    const r = await api('public_list', { ...state, limit: 24 });
    if (!filters) {
      filters = r.filters;
      const sel = (k, label, list, lab = (x) => x) => `<label class="small">${label} <select name="${k}"><option value="">All</option>${list.map((x) => `<option value="${esc(x)}" ${String(state[k]) === String(x) ? 'selected' : ''}>${esc(lab(x))}</option>`).join('')}</select></label>`;
      $('[data-f]', box).innerHTML = `${sel('kind', 'Kind', filters.kinds, (k) => KINDS[k] || k)}${sel('discipline', 'Discipline', filters.disciplines)}${sel('institution', 'Institution', filters.institutions)}${sel('year', 'Year', filters.years)}
        <label class="small">Search <input type="search" name="q" value="${esc(state.q)}" placeholder="Title or name"></label>`;
    }
    const html = r.posts.map(studentCard).join('');
    const grid = $('[data-grid]', box);
    if (append) grid.insertAdjacentHTML('beforeend', html); else grid.innerHTML = html || '<p class="empty">No student work matches yet.</p>';
    state.offset += r.posts.length;
    $('[data-more]', box).innerHTML = state.offset < r.total ? '<button class="btn ghost" data-load>More work</button>' : '';
    reveal(box);
  };
  const f = $('[data-f]', box);
  const changed = () => {
    for (const k of ['kind', 'discipline', 'institution', 'year', 'q']) state[k] = f[k]?.value || '';
    state.offset = 0;
    const p = new URLSearchParams(Object.entries(state).filter(([k, v]) => v && k !== 'offset'));
    history.replaceState(null, '', p.toString() ? `?${p}` : location.pathname);
    load().catch(showError);
  };
  f.addEventListener('change', changed);
  f.addEventListener('submit', (e) => { e.preventDefault(); changed(); });
  box.addEventListener('click', (e) => { if (e.target.closest('[data-load]')) load(true).catch(showError); });
  await load();
}

async function workPage() {
  plainHeader();
  const { post: p } = await api('public_post', { slug: qs('slug') || '' }).catch(() => ({ post: null }));
  if (!p) { view().innerHTML = `<section class="page-hero"><div class="wrap"><h1>This work is not available.</h1><p class="mt-2">${arrowLink('students.html', 'All student work')}</p></div></section>`; return; }
  document.title = `${p.title} — ${p.student.display_name} — CRDC`;
  const s = p.student;
  view().innerHTML = `<section class="section is-ivory student-work"><div class="wrap">
    <nav class="breadcrumbs"><a href="${url('students.html')}">Student Collaboration</a><span>/</span><a href="${url('student.html?slug=' + encodeURIComponent(s.slug))}">${esc(s.display_name)}</a><span>/</span><span aria-current="page">${esc(p.title)}</span></nav>
    <div class="split top mt-1">
      ${p.cover ? `<button class="frame contain" data-lightbox="w" data-src="${esc(p.cover)}" data-title="${esc(p.title)}" data-caption=""><img src="${esc(p.cover)}" alt="${esc(p.title)}"></button>` : '<div></div>'}
      <div><p class="eyebrow">${esc([KINDS[p.kind], p.discipline, p.year].filter(Boolean).join(' · '))}</p><h1 class="h2">${esc(p.title)}</h1>
        <p>by <a href="${url('student.html?slug=' + encodeURIComponent(s.slug))}">${esc(s.display_name)}</a>${isArtist(s) ? ', artist collaborator' : ''}</p>${where(s) ? `<p class="small muted">${esc(where(s))}</p>` : ''}
        ${p.summary ? `<p class="lede mt-1">${esc(p.summary)}</p>` : ''}
        ${(p.tags || []).length ? `<p class="small muted">${p.tags.map((t) => `#${esc(t)}`).join(' ')}</p>` : ''}
        <p class="small muted mt-2">© ${esc(s.display_name)}. Shown by CRDC with the ${isArtist(s) ? 'artist' : 'student'}’s permission.</p></div>
    </div>
    ${factsHTML(p) ? `<div class="wrap-narrow mt-3">${factsHTML(p)}</div>` : ''}${p.body ? `<div class="wrap-narrow prose mt-3">${safeHTML(p.body)}</div>` : ''}
    ${(p.media || []).length ? `<div class="grid grid-3 mt-3">${p.media.map((m, i) => `<figure><button class="frame ratio-1" data-lightbox="w" data-src="${esc(m.src)}" data-title="${esc(p.title)}" data-caption="${esc(m.caption || '')}"><img src="${esc(thumb(m.src))}" alt="${esc(m.caption || `${p.title}, picture ${i + 1}`)}" loading="lazy"></button>${m.caption ? `<figcaption class="small muted">${esc(m.caption)}</figcaption>` : ''}</figure>`).join('')}</div>` : ''}
  </div></section>`;
  if (p.files?.length) view().querySelector('.wrap').insertAdjacentHTML('beforeend', `<div class="wrap-narrow mt-3">${filesHTML(p.files)}</div>`);
  bindLightbox(view()); reveal(view());
}

async function studentPage() {
  plainHeader();
  const r = await api('public_student', { slug: qs('slug') || '' }).catch(() => null);
  if (!r) { view().innerHTML = `<section class="page-hero"><div class="wrap"><h1>This student page is not available.</h1><p class="mt-2">${arrowLink('students.html', 'All student work')}</p></div></section>`; return; }
  const s = r.student;
  document.title = `${s.display_name} — ${isArtist(s) ? 'Artist' : 'Student'} Collaboration — CRDC`;
  view().innerHTML = `<section class="section is-ivory"><div class="wrap">
    <nav class="breadcrumbs"><a href="${url('students.html')}">Student Collaboration</a><span>/</span><span aria-current="page">${esc(s.display_name)}</span></nav>
    <div class="mt-1 wrap-narrow" style="margin-left:0"><p class="eyebrow">${isArtist(s) ? 'Artist collaborator' : 'Student'}</p><h1 class="h2">${esc(s.display_name)}</h1>
      ${where(s) ? `<p class="muted">${esc(where(s))}</p>` : ''}${(s.disciplines || []).length ? `<p class="small">${esc(s.disciplines.join(' · '))}</p>` : ''}
      ${s.bio ? `<p class="mt-1">${esc(s.bio)}</p>` : ''}
      ${(s.links || []).length ? `<p>${s.links.map((l) => `<a href="${esc(l.url)}" target="_blank" rel="noopener noreferrer nofollow">${esc(l.label)} ↗</a>`).join(' ')}</p>` : ''}</div>
    <div class="grid grid-4 mt-3">${r.posts.map((p) => studentCard({ ...p, student: s })).join('') || '<p class="empty">No published work yet.</p>'}</div>
  </div></section>`;
  reveal(view());
}

async function guardianPage() {
  plainHeader();
  const token = decodeURIComponent((location.hash.match(/t=([^&]+)/) || [])[1] || '');
  const box = view();
  const shell = (inner) => { box.innerHTML = `<section class="section is-ivory"><div class="wrap wrap-narrow"><p class="eyebrow">CRDC · Parent or guardian</p>${inner}</div></section>`; };
  if (!token) return shell('<h1 class="h2">This link is incomplete.</h1><p>Open the link from the email again, or ask the student to send a new one.</p>');
  let v;
  try { v = await api('guardian_view', { token }); } catch (err) { return shell(`<h1 class="h2">This link does not work.</h1><p>${esc(err.message)}</p>`); }
  const s = v.student;
  if (v.status !== 'pending') {
    const msg = { approved: 'You approved this account. Thank you.', declined: 'You did not approve this account.', expired: 'This link has expired. Ask the student to send a new one from MY STUDIO.', replaced: 'A newer link was sent. Please use the latest email.' }[v.status] || 'This request has been answered.';
    return shell(`<h1 class="h2">${esc(s.display_name)}</h1><p>${esc(msg)}</p>`);
  }
  shell(`<h1 class="h2">Approve ${esc(s.display_name)}’s student account?</h1>
    <p>${esc(s.display_name)} (age ${esc(s.age)}${s.institution ? ', ' + esc(s.institution) : ''}) asked to open a student studio at CRDC.</p>
    <ul class="mt-1"><li>They can keep their work in a private studio, and CRDC staff can see work they send in.</li>
      <li>Work is shown on the CRDC website only when CRDC approves it, under the name they chose. Their birth date and email are never shown; their school and city stay hidden.</li>
      <li>The work stays theirs. They can withdraw or delete it at any time.</li>
      <li>You can ask CRDC to close the account at any time by replying to the email.</li></ul>
    <p class="small muted">Terms version ${esc(v.terms_version)} · <a href="${url('privacy.html')}" target="_blank">Privacy policy</a></p>
    <div class="flex mt-2"><button class="btn" data-yes>I approve</button><button class="btn ghost" data-no>I do not approve</button></div><div class="mt-1" data-st></div>`);
  const decide = async (decision, btn) => {
    setBusy(btn, true, 'Saving…');
    try { const r = await api('guardian_decide', { token, decision }); $('[data-st]', box).innerHTML = notice('success', r.status === 'approved' ? 'Approved.' : 'Recorded.', r.status === 'approved' ? ` ${s.display_name}’s studio is now open. Thank you.` : ' The account stays closed.'); $('.flex', box).remove(); }
    catch (err) { showError(err, $('[data-st]', box)); setBusy(btn, false); }
  };
  $('[data-yes]', box).onclick = (e) => decide('approve', e.currentTarget);
  $('[data-no]', box).onclick = (e) => decide('decline', e.currentTarget);
}

export async function render(page) {
  if (page === 'guardian') return guardianPage();
  if (page === 'student-work') return workPage();
  if (page === 'student') return studentPage();
  return listPage();
}
