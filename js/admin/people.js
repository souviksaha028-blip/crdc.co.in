// FILE #741 · Staff directory: real counts, each person's access and the history of changes · see docs/FILE-MAP.md
/* CRDC Admin — Staff directory (administrator only)
   Every number comes from the accounts on the server (functions/v1/staff-manage → directory):
   people with a staff, collaborator, teacher or administrator account, consultants from Consultants
   and students from MY STUDIO profiles. Nothing is typed in. Opening a person shows the sections they
   can use and who changed their account, from the activity log. "Manage" opens the same page as
   Settings → Roles & permissions: details, password, permissions and hold (roles.js, staffpassword.js). */
import { esc, fmtDate, fmtDateTime, showError, dialog } from '../components.js';
import { invoke } from '../database.js';
import { area, STAFF_TYPES } from './shell.js';
import { openPerson } from './roles.js';
import { passwordState, passwordClick, waitingNotices } from './staffpassword.js';

const TYPE = Object.fromEntries(STAFF_TYPES);
let data = { counts: {}, people: [] };
let show = '';

export async function render() {
  try { data = await invoke('staff-manage', { action: 'directory' }); } catch (e) { area().innerHTML = ''; showError(e); return; }
  draw();
}

const typeOf = (p) => (p.is_admin ? 'administrator' : p.staff_type || 'employee');

function draw() {
  const c = data.counts || {};
  const tiles = [['', 'Total', c.total], ['administrator', 'Administrators', c.administrators], ['employee', 'Employees', c.employees], ['staff', 'Staff', c.staff],
    ['assistant', 'Assistants', c.assistants], ['teacher', 'Teachers', c.teachers], ['collaborator', 'Collaborators', c.collaborators]];
  const list = data.people.filter((p) => !show || typeOf(p) === show);
  area().innerHTML = `<p class="small muted">Everyone with a CRDC staff, teacher or collaborator account, counted from the accounts themselves. ${c.active ?? 0} of ${c.total ?? 0} accounts are active.
      “Manage” changes what someone can do, their password, or puts the account on hold. New people are added in <a href="settings.html#roles">Settings → Roles &amp; permissions</a>.</p>
    ${waitingNotices(data.people)}
    <div class="tiles mt-1">${tiles.map(([k, l, n]) => `<button type="button" class="stat ${show === k ? 'is-on' : ''}" data-type="${k}" aria-pressed="${show === k}"><span>${esc(l)}</span><strong>${n ?? 0}</strong></button>`).join('')}
      <a class="stat" href="consultants.html"><span>Consultants</span><strong>${c.consultants ?? 0}</strong></a>
      <a class="stat" href="students.html"><span>Students</span><strong>${c.students ?? 0}</strong></a></div>
    <div class="table-wrap mt-1"><table class="data"><thead><tr><th>Name</th><th>Type</th><th>Sections they can use</th><th>Last sign-in</th><th>Status</th><th>Password</th><th></th></tr></thead><tbody>
    ${list.map((p) => `<tr>
      <td><strong>${esc(p.full_name || p.email)}</strong><div class="small muted">${esc(p.email)}${p.designation ? ' · ' + esc(p.designation) : ''}</div></td>
      <td>${esc(p.is_admin ? 'Super Administrator' : TYPE[typeOf(p)] || typeOf(p))}${p.consultant ? `<div class="small muted">Consultant: ${esc(p.consultant)}</div>` : ''}</td>
      <td class="small">${p.is_admin ? 'Everything' : p.categories.map((k) => `${esc(k.label)} <span class="muted">${k.count}/${k.of}</span>`).join(', ') || '<span class="muted">None</span>'}</td>
      <td class="nw small">${p.last_sign_in_at ? esc(fmtDate(p.last_sign_in_at)) : '<span class="muted">Never</span>'}</td>
      <td><span class="badge ${p.is_active ? 'ok' : 'sold'}">${p.is_active ? 'Active' : 'On hold'}</span></td>
      <td class="small nw">${passwordState(p)}</td>
      <td><div class="flex nw">${p.is_admin ? '' : `<button class="btn small" data-manage="${esc(p.id)}" aria-label="Manage ${esc(p.full_name || p.email)}">Manage</button>`}<button class="btn small ghost" data-person="${esc(p.id)}">Details</button></div></td></tr>`).join('') || '<tr><td colspan="7" class="muted">Nobody of this type yet.</td></tr>'}
    </tbody></table></div>`;
  area().onclick = async (e) => {
    if (await passwordClick(e, (id) => data.people.find((x) => x.id === id), () => render())) return;
    const m = e.target.closest('[data-manage]');
    if (m) { const who = data.people.find((x) => x.id === m.dataset.manage); area().onclick = null; openPerson(area(), who, render).catch(showError); scrollTo(0, 0); return; }
    const t = e.target.closest('[data-type]'); if (t) { show = t.dataset.type; draw(); return; }
    const p = e.target.closest('[data-person]'); if (p) person(p.dataset.person);
  };
}

const ACTION = {
  'staff.create': 'Account given staff access', 'staff.update': 'Access or details changed', 'staff.deactivate': 'Put on hold', 'staff.reactivate': 'Released from hold',
  'staff.gallery_access': 'My Gallery access changed', 'staff.password_given': 'New password given', 'staff.password_seen': 'Given password looked at', 'staff.password_approved': 'Password change approved', 'staff.password_declined': 'Password change declined',
  'staff.remove': 'Staff access removed', 'staff.role_changed': 'Account type changed',
};
const detailText = (d) => (d ? Object.entries(d).filter(([, v]) => v !== null && v !== '' && !(Array.isArray(v) && !v.length))
  .map(([k, v]) => `${k.replace(/_/g, ' ')}: ${Array.isArray(v) ? v.join(', ') : typeof v === 'object' ? JSON.stringify(v) : v}`).join(' · ') : '');

async function person(id) {
  const p = data.people.find((x) => x.id === id); if (!p) return;
  let hist = [];
  try { hist = (await invoke('staff-manage', { action: 'history', user_id: id })).history || []; } catch (e) { showError(e); }
  await dialog({
    title: p.full_name || p.email,
    body: `<p class="small muted">${esc(p.email)} · ${esc(p.is_admin ? 'Super Administrator' : TYPE[typeOf(p)] || typeOf(p))}${p.designation ? ' · ' + esc(p.designation) : ''} · since ${esc(fmtDate(p.created_at))}</p>
      <h4 class="mt-1">What they can do</h4>
      ${p.is_admin ? '<p>Everything, including the administrator-only settings.</p>' : p.categories.length ? `<ul class="small">${p.categories.map((k) => `<li><strong>${esc(k.label)}</strong> (${k.count} of ${k.of}): ${esc(k.actions.map((a) => a.split('.')[1].replace(/_/g, ' ')).join(', '))}</li>`).join('')}</ul>` : '<p class="muted">No sections.</p>'}
      <h4 class="mt-1">History</h4>
      ${hist.length ? `<ul class="small">${hist.map((h) => `<li><strong>${esc(ACTION[h.action] || h.action)}</strong> · ${esc(fmtDateTime(h.at))}${h.by ? ' · by ' + esc(h.by) : ''}${detailText(h.detail) ? `<div class="muted">${esc(detailText(h.detail))}</div>` : ''}</li>`).join('')}</ul>` : '<p class="muted small">No changes recorded.</p>'}`,
  });
}
