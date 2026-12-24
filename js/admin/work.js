// FILE #761 · Work history & drafts: every person with everything they did, and the approved drafts with where they come from · see docs/FILE-MAP.md
/* ==========================================================================
   CRDC Admin — Work history & drafts (admin/work.html)

   The administrator: "People" (each person's history, day by day) and
   "Approved drafts" (Draft Reference ID, person, group, job order, place).
   Everybody else: their own history. The parts are shared (js/worktrace.js).
   Links: #person=<id>  #submission=<id>  #draft=<id>  #drafts
   ========================================================================== */
import { $, $$, esc, fmtDate, showError } from '../components.js';
import { ctx, area } from './shell.js';
import { table } from './ui.js';
import { trace, style, personHistory, openSubmission, openDraft, draftCard, wireDrafts, TYPE } from '../worktrace.js';

const STATES = [['draft', 'Drafts'], ['published', 'Published'], ['removed', 'Deleted']];
let state = 'draft';
let onDraft = () => {};

export async function render() {
  style();
  window.addEventListener('hashchange', () => route().catch(showError));
  await route();
}

/** The part of the address after #, as [what, id]. */
const wanted = () => { const [k, v] = location.hash.slice(1).split('='); return [k, v ? decodeURIComponent(v) : '']; };

async function route() {
  const [k, v] = wanted();
  if (!ctx.isAdmin()) { await personHistory(area(), ctx.profile.id); if (k === 'submission' && v) await show(() => openSubmission(v)); return; }
  if (k === 'person' && v) { await personHistory(area(), v, { back: '#people' }); return; }
  area().onclick = null;
  await (k === 'draft' || k === 'drafts' ? drafts() : people());
  if (k === 'draft' && v) await show(() => openDraft(v, { onChange: () => onDraft() }), '#drafts');
  if (k === 'submission' && v) await show(() => openSubmission(v));
}

/** A window opened by the address: closing it leaves the address of the list, so that the same link opens it again. */
async function show(open, back = location.pathname + location.search) {
  const from = location.hash;
  try { await open(); } finally { if (location.hash === from) history.replaceState(null, '', back); }
}

const tabs = (on) => `<div class="filters" role="group" aria-label="Show"><a class="chip ${on === 'people' ? 'is-active' : ''}" href="#people">People</a><a class="chip ${on === 'drafts' ? 'is-active' : ''}" href="#drafts">Approved drafts</a></div>`;

async function people() {
  const list = (await trace('people')).people; let q = '';
  area().innerHTML = `${tabs('people')}<div class="field mt-1"><label for="wk-q">Find a person</label><input id="wk-q" type="search" placeholder="Name, ID or group" autocomplete="off"></div><div data-wk-people></div>`;
  const draw = () => {
    const l = list.filter((p) => !q || `${p.name} ${p.code} ${TYPE[p.type] || p.type} ${p.groups.map((g) => `${g.name} ${g.code}`).join(' ')}`.toLowerCase().includes(q));
    $('[data-wk-people]').innerHTML = table([
      { label: 'Person', html: (p) => `<a href="#person=${esc(p.id)}"><strong>${esc(p.name)}</strong></a><div><code class="tr-id">${esc(p.code)}</code></div>${p.active ? '' : '<span class="badge info">Not active</span>'}` },
      { label: 'Works as', html: (p) => `${esc(TYPE[p.type] || p.type)}${p.about ? `<div class="small muted">${esc(p.about)}</div>` : ''}` },
      { label: 'Groups', html: (p) => p.groups.map((g) => `${esc(g.name)} <code class="tr-id">${esc(g.code)}</code>`).join('<br>') || '<span class="muted">None</span>' },
      { label: 'Open job orders', html: (p) => String(p.jobs) },
      { label: 'Waiting for approval', html: (p) => (p.waiting ? `<strong>${p.waiting}</strong>` : '0') },
      { label: 'Approved', html: (p) => String(p.approved) },
      { label: 'Last activity', html: (p) => (p.last_at ? esc(fmtDate(p.last_at, { dateStyle: 'medium', timeStyle: 'short' })) : '<span class="muted">None yet</span>') },
    ], l, { empty: 'Nobody found.' });
  };
  $('#wk-q').addEventListener('input', (e) => { q = e.target.value.trim().toLowerCase(); draw(); });
  draw();
}

async function drafts() {
  const list = (await trace('drafts', { state: [state] })).drafts; let q = '';
  onDraft = () => drafts().catch(showError);
  area().innerHTML = `${tabs('drafts')}<p class="muted mt-1">Approved work that you saved as a draft. It stays in the place it was made in, and every draft names its person, group and job order.</p>
    <div class="filters" role="group" aria-label="State">${STATES.map(([k, l]) => `<button type="button" class="chip ${k === state ? 'is-active' : ''}" data-wk-state="${k}">${l}</button>`).join('')}</div>
    <div class="field"><label for="wk-q">Find a draft</label><input id="wk-q" type="search" placeholder="Draft ID, person, group, job order or place" autocomplete="off"></div><div class="tr-drafts" data-wk-drafts></div>`;
  const box = $('[data-wk-drafts]');
  const draw = () => {
    const l = list.filter((d) => !q || [d.code, d.title, d.place, d.submission, d.person.name, d.person.code, d.group?.name, d.group?.code, d.job?.code, d.job?.title, d.project?.code].join(' ').toLowerCase().includes(q));
    box.innerHTML = l.map(draftCard).join('') || '<p class="empty">Nothing here yet.</p>';
  };
  $('#wk-q').addEventListener('input', (e) => { q = e.target.value.trim().toLowerCase(); draw(); });
  $$('[data-wk-state]').forEach((b) => b.addEventListener('click', () => { state = b.dataset.wkState; onDraft(); }));
  wireDrafts(box, onDraft); draw();
}
