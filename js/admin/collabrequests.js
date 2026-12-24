// FILE #742 · Collaboration requests: review Artist and Student Collaboration requests · see docs/FILE-MAP.md
/* CRDC Admin — Collaboration requests
   Customers ask from My CRDC → Collaborate with CRDC. Reviewers (collaborators.view) read the request,
   the applicant's details and attachments; collaborators.edit decides. Approving an Artist Collaboration
   turns the SAME account into a collaborator account, so only the administrator can do it; the server
   checks this again (functions/v1/collab-requests). Every decision emails the applicant. */
import { esc, fmtDate, fmtDateTime, showError, toast, dialog } from '../components.js';
import { invoke } from '../database.js';
import { CONFIG } from '../config.js';
import { area, setNavCount } from './shell.js';

const KIND = { artist: 'Artist Collaboration', student: 'Student Collaboration' };
const STATUS = { submitted: 'New', more_info: 'Waiting for applicant', approved: 'Approved', rejected: 'Not accepted', withdrawn: 'Withdrawn' };
const BADGE = { submitted: 'warn', more_info: 'info', approved: 'ok', rejected: 'sold', withdrawn: '' };
let filter = { status: '', kind: '' };
let data = { requests: [], counts: {} };

/** A link from the dashboard or an email opens its request: collab-requests.html#<id>. */
const fromLink = () => { const id = location.hash.slice(1); if (/^[0-9a-f-]{36}$/i.test(id)) { history.replaceState(null, '', location.pathname + location.search); openRequest(id); } };
export async function render() { await load(); fromLink(); window.addEventListener('hashchange', fromLink); }

async function load() {
  try { data = await invoke('collab-requests', { action: 'list', ...filter }); } catch (e) { area().innerHTML = ''; showError(e); return; }
  setNavCount('[data-collab-n]', data.counts?.submitted || 0);
  draw();
}

function draw() {
  const c = data.counts || {};
  area().innerHTML = `<p class="small muted">Requests that customers send from their account to become artist collaborators or join the student programme.
      Approving an Artist Collaboration changes the person’s existing account into a collaborator account (same email, password and history)${data.is_admin ? '' : ', so only the administrator can approve it'}.</p>
    <div class="tiles mt-1">${['submitted', 'more_info', 'approved', 'rejected'].map((s) => `<button class="stat" data-st="${s}" type="button"><span>${esc(STATUS[s])}</span><strong>${c[s] || 0}</strong></button>`).join('')}</div>
    <form class="mt-1" data-filter style="display:flex;flex-wrap:wrap;gap:.5rem;align-items:center">
      <select name="status" aria-label="Status" style="width:auto"><option value="">All statuses</option>${Object.entries(STATUS).map(([k, l]) => `<option value="${k}" ${filter.status === k ? 'selected' : ''}>${esc(l)}</option>`).join('')}</select>
      <select name="kind" aria-label="Kind" style="width:auto"><option value="">Artist and student</option>${Object.entries(KIND).map(([k, l]) => `<option value="${k}" ${filter.kind === k ? 'selected' : ''}>${esc(l)}</option>`).join('')}</select>
      <button class="btn small">Filter</button>
    </form>
    <div class="table-wrap mt-1"><table class="data"><thead><tr><th>Request</th><th>Applicant</th><th>Discipline</th><th>Sent</th><th>Status</th><th></th></tr></thead><tbody>
    ${(data.requests || []).map((r) => `<tr>
      <td><strong>${esc(KIND[r.kind])}</strong><div class="small mono">${esc(r.code)}</div></td>
      <td>${esc(r.person?.name || '—')}<div class="small muted">${esc(r.person?.email || '')}</div></td>
      <td>${esc(r.discipline || r.person?.discipline || '—')}</td>
      <td class="nw">${esc(fmtDate(r.created_at))}</td>
      <td><span class="badge ${BADGE[r.status] || ''}">${esc(STATUS[r.status] || r.status)}</span></td>
      <td><button class="btn small ghost" data-open="${esc(r.id)}">Open</button></td></tr>`).join('')
      || '<tr><td colspan="6" class="muted">No requests yet.</td></tr>'}
    </tbody></table></div>`;
  area().querySelector('[data-filter]').onsubmit = (e) => {
    e.preventDefault(); const f = new FormData(e.target);
    filter = { status: f.get('status') || '', kind: f.get('kind') || '' }; load();
  };
  area().onclick = (e) => {
    const s = e.target.closest('[data-st]'); if (s) { filter = { ...filter, status: s.dataset.st }; load(); return; }
    const o = e.target.closest('[data-open]'); if (o) openRequest(o.dataset.open);
  };
}

async function openRequest(id) {
  let r;
  try { r = (await invoke('collab-requests', { action: 'get', id })).request; } catch (e) { showError(e); return; }
  const p = r.person || {};
  const open = ['submitted', 'more_info'].includes(r.status);
  const canApprove = data.can_decide && (r.kind !== 'artist' || data.is_admin);
  const row = (k, v) => (v ? `<tr><th>${esc(k)}</th><td>${v}</td></tr>` : '');
  const body = `<table class="data small"><tbody>
      ${row('Reference', esc(r.code))}${row('Applicant', `${esc(p.name || '')}<div class="muted">${esc(p.email || '')}</div>`)}
      ${row('Contact number', esc(p.phone || ''))}${row('Age', p.age != null ? esc(String(p.age)) : '')}
      ${row('Education', esc([p.education, p.discipline].filter(Boolean).join(' · ')))}${row('Account', esc(`${p.role || ''}${p.staff_type ? ' · ' + p.staff_type : ''}, since ${p.member_since ? fmtDate(p.member_since) : '—'}`))}
      ${row('Sent', esc(fmtDateTime(r.created_at)))}${row('Status', esc(STATUS[r.status] || r.status))}
      ${r.decided_by ? row('Decided by', esc(`${r.decided_by}, ${fmtDateTime(r.decided_at)}`)) : ''}
    </tbody></table>
    <h4 class="mt-1">Statement</h4><p style="white-space:pre-wrap">${esc(r.statement)}</p>
    ${r.discipline ? `<p><strong>Discipline:</strong> ${esc(r.discipline)}</p>` : ''}
    ${r.experience ? `<h4>Experience</h4><p style="white-space:pre-wrap">${esc(r.experience)}</p>` : ''}
    ${r.links.length ? `<h4>Links</h4><ul>${r.links.map((l) => `<li><a href="${esc(l.url)}" target="_blank" rel="noopener noreferrer nofollow">${esc(l.label || l.url)}</a></li>`).join('')}</ul>` : ''}
    ${r.files.length ? `<h4>Attachments</h4><ul>${r.files.map((f) => `<li>${f.url ? `<a href="${esc(CONFIG.SUPABASE_URL + f.url)}" target="_blank" rel="noopener">${esc(f.name)}</a>` : `${esc(f.name)} <span class="muted">(missing)</span>`}</li>`).join('')}</ul>` : ''}
    ${r.reviewer_note ? `<p class="notice small"><strong>Note to applicant:</strong> ${esc(r.reviewer_note)}</p>` : ''}
    ${open && data.can_decide ? `<div class="field mt-1"><label for="cr-note">Note to the applicant (required to ask for more or to decline)</label><textarea id="cr-note" rows="3" maxlength="2000"></textarea></div>
      ${r.kind === 'artist' ? `<p class="small muted">Approving makes this account a collaborator account that can write and edit its own posts. You can change its permissions later in Settings → Roles &amp; permissions.${canApprove ? '' : ' Only the administrator can approve an Artist Collaboration.'}</p>` : '<p class="small muted">Approving lets the student start their MY STUDIO profile. The account stays a customer account.</p>'}` : ''}`;
  const decide = (decision) => (d) => ({ decision, note: d.querySelector('#cr-note')?.value || '' });
  const actions = open && data.can_decide
    ? [{ label: 'Close', value: null, ghost: true }, { label: 'Ask for more', collect: decide('more_info') }, { label: 'Decline', collect: decide('reject') },
      ...(canApprove ? [{ label: r.kind === 'artist' ? 'Approve and make collaborator' : 'Approve', collect: decide('approve') }] : [])]
    : [{ label: 'Close', value: null }];
  const choice = await dialog({ title: `${KIND[r.kind]} · ${r.code}`, body, actions });
  if (!choice) return;
  if (choice.decision !== 'approve' && !choice.note.trim()) { toast('Write a note to the applicant first.', 'error'); openRequest(id); return; }
  try {
    await invoke('collab-requests', { action: 'decide', id, ...choice });
    toast(choice.decision === 'approve' ? 'Approved. The applicant was emailed.' : 'Saved. The applicant was emailed.', 'success');
  } catch (e) { showError(e); }
  load();
}
