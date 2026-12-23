// FILE #716 · Settings → Roles & permissions (administrator only) · see docs/FILE-MAP.md
/* ==========================================================================
   CRDC Admin — Roles & permissions
   The administrator adds employees and collaborators (email, name,
   designation, type, the password they will give them), then opens each
   permission category on its own page and ticks exactly what that person may
   do. People can be edited, given a new password, put on hold or have their
   access removed. The Staff directory opens the same page for one person.

   Everything here goes through functions/v1/staff-manage, which refuses
   anyone but the administrator. The server checks every permission again on
   every request; this screen only chooses them.
   ========================================================================== */
import { $, $$, esc, url, fmtDate, toast, showError, confirmDialog } from '../components.js';
import { invoke } from '../database.js';
import { STAFF_TYPES, staffTypeLabel } from './shell.js';
import { passwordState, passwordClick, passwordCard, wirePasswordCard, suggest } from './staffpassword.js';
import { deleteAccount } from './accountdelete.js';

let catalog = [];
let pane;
let leave = null;   // opened from another screen for one person: where "back" goes
const api = (action, body = {}) => invoke('staff-manage', { action, ...body });
const typeLabel = staffTypeLabel;
const catOf = (key) => catalog.find((c) => c.key === key);
const countIn = (perms, cat) => cat.actions.filter((a) => perms.includes(a.key)).length;
/* Preset levels for a category page (the server marks each action view / limited / full). */
const LEVELS = [['none', 'No access'], ['view', 'View only'], ['limited', 'Limited access'], ['full', 'Full access'], ['custom', 'Custom permissions']];
const presetSet = (c, lvl) => c.actions.filter((a) => (lvl === 'full' ? true : lvl === 'limited' ? a.level !== 'full' : lvl === 'view' ? a.level === 'view' : false)).map((a) => a.key);
const presets = (c) => {   // the levels that make sense for this category (no duplicates, e.g. a category without a "view" action)
  const seen = new Set(); const out = [];
  for (const [k, l] of LEVELS) {
    if (k === 'custom') { out.push([k, l]); continue; }
    const sig = presetSet(c, k).join(',');
    if (!seen.has(sig)) { seen.add(sig); out.push([k, l]); }
  }
  return out;
};
const levelOf = (c, perms) => {
  const mine = c.actions.filter((a) => perms.includes(a.key)).map((a) => a.key).join(',');
  for (const [k] of presets(c)) if (k !== 'custom' && presetSet(c, k).join(',') === mine) return k;
  return 'custom';
};
const levelName = (c, perms) => LEVELS.find(([k]) => k === levelOf(c, perms))[1];
const actionLabel = (key) => { for (const c of catalog) { const a = c.actions.find((x) => x.key === key); if (a) return `${c.label}: ${a.label}`; } return key; };

/** Open one person's page (details, password, permissions, hold) in another screen; back() returns there. */
export async function openPerson(target, person, back) {
  pane = target;
  if (!catalog.length) catalog = await api('catalog');
  leave = back;
  personForm(person);
}

export async function roles(target) {
  pane = target; leave = null;
  pane.innerHTML = '<p class="muted">Loading…</p>';
  try {
    if (!catalog.length) catalog = await api('catalog');
    await list();
  } catch (err) { showError(err); pane.innerHTML = ''; }
}

/* ------------------------------------------------------------- team list -- */
async function list() {
  if (leave) { const back = leave; leave = null; return back(); }
  const people = await api('list');
  const admin = people.find((p) => p.is_admin);
  const team = people.filter((p) => !p.is_admin);
  pane.innerHTML = `
    <div class="flex between roles-head">
      <p class="muted mb-0">Add employees and collaborators, then choose exactly what each person can do. They see only those sections, and the server refuses everything else.</p>
      <button class="btn small" data-add>Add person</button>
    </div>
    <div class="notice small mt-1"><strong>Account types:</strong> Administrator, Employee, Staff, Collaborator and Teacher. The type names the role; what each person can do is only what you tick below. A Teacher is linked to a consultant in Consultants and sees <em>My classes</em> (their assigned bookings) to confirm completed classes. Students and customers use the public site.</div>
    <div class="notice small mt-1"><strong>Super Administrator only, always:</strong> My password & Face ID, Roles & permissions, and Bank & payment details. These are never shown to employees or collaborators and cannot be given to them.</div>
    <div class="table-wrap mt-1"><table class="data roles-table"><thead><tr><th>Person</th><th>Designation</th><th>Account type</th><th>Status</th><th>Access</th></tr></thead><tbody>
      ${admin ? `<tr><td><strong>${esc(admin.full_name || '—')}</strong><div class="small muted">${esc(admin.email)}</div></td><td>${esc(admin.designation || '')}</td><td>Super Administrator</td><td><span class="badge ok">Active</span></td><td class="small">Full access</td></tr>` : ''}
      ${team.map((p) => `<tr data-row="${esc(p.id)}">
        <td><strong>${esc(p.full_name || '—')}</strong><div class="small muted">${esc(p.email)}</div><div class="small nw">${passwordState(p)}</div></td>
        <td>${esc(p.designation || '—')}</td><td>${typeLabel(p.staff_type)}</td>
        <td>${p.is_active ? '<span class="badge ok">Active</span>' : '<span class="badge sold">On hold</span>'}</td>
        <td class="small roles-access">${catalog.filter((c) => countIn(p.permissions, c)).map((c) => esc(c.label)).join(', ') || '<span class="muted">Nothing yet</span>'}
          <div class="muted">${p.last_sign_in_at ? 'Last signed in ' + esc(fmtDate(p.last_sign_in_at, { dateStyle: 'medium' })) : 'Never signed in'}</div>
          <div class="mt-05 flex"><button class="btn small ghost" data-edit="${esc(p.id)}" aria-label="Edit permissions for ${esc(p.full_name || p.email)}">Edit permissions</button><a class="link small" href="${url('admin/activity.html?person=' + p.id)}">Activity</a></div></td></tr>`).join('')}
      ${team.length ? '' : '<tr><td colspan="5" class="muted">No employees or collaborators yet. Use “Add person”.</td></tr>'}
    </tbody></table></div>`;
  $('[data-add]', pane).onclick = () => personForm(null);
  $('.roles-table', pane).onclick = (e) => passwordClick(e, (id) => team.find((p) => p.id === id), () => list().catch(showError));
  pane.querySelectorAll('[data-edit]').forEach((b) => { b.onclick = () => personForm(team.find((p) => p.id === b.dataset.edit)); });
}

/* ---------------------------------------------- add / edit one person -- */
/** person = null: Add person (draft kept here until "Create account"). Otherwise: edit, each part saved on its own. */
function personForm(person, draft = null) {
  const isNew = !person;
  const d = draft || (isNew ? { email: '', full_name: '', designation: '', staff_type: 'employee', password: '', permissions: [] } : { ...person });
  pane.innerHTML = `
    <p><button class="link small" data-back>← ${leave ? 'Staff directory' : 'Roles & permissions'}</button></p>
    <h2 class="h3">${isNew ? 'Add a person' : esc(person.full_name || person.email)}</h2>
    ${!isNew ? `<p class="small muted">${esc(person.email)} · ${typeLabel(person.staff_type)} · ${person.is_active ? '<span class="badge ok">Active</span>' : '<span class="badge sold">On hold</span>'}</p>` : ''}
    <form class="form card-lite" data-details novalidate>
      <h3 class="h5">Account details</h3>
      <div class="form-grid">
        <div class="field"><label for="pf-email">Email address</label><input id="pf-email" name="email" type="email" required autocomplete="off" value="${esc(d.email || '')}" ${isNew ? '' : 'readonly'}></div>
        <div class="field"><label for="pf-name">Full name</label><input id="pf-name" name="full_name" required value="${esc(d.full_name || '')}"></div>
        <div class="field"><label for="pf-des">Designation</label><input id="pf-des" name="designation" placeholder="e.g. Conservator, Writer, Studio manager" value="${esc(d.designation || '')}"></div>
        <div class="field"><label for="pf-type">Account type</label><select id="pf-type" name="staff_type">${STAFF_TYPES.map(([t, l]) => `<option value="${t}" ${d.staff_type === t ? 'selected' : ''}>${l}</option>`).join('')}</select></div>
        ${isNew ? `<div class="field"><label for="pf-pw">Password you give them (at least 10 characters)</label>
          <div class="flex pw-give"><input id="pf-pw" name="password" type="text" minlength="10" maxlength="72" autocomplete="off" autocapitalize="none" spellcheck="false" value="${esc(d.password || '')}"><button type="button" class="btn small ghost" data-suggest>Suggest one</button></div></div>` : ''}
      </div>
      ${isNew ? '<p class="small muted">Give the person this password yourself, in person or with their offer letter. It is never emailed. You can see it again in the Staff directory. If they later choose their own, it works only after you approve it, and nobody can see it. If the email already has a CRDC account, leave the password empty: they keep their own password.</p>' : ''}
      ${isNew ? '' : '<div class="flex"><button class="btn small" type="submit">Save details</button></div>'}
    </form>

    ${isNew ? '' : passwordCard(person)}

    <h3 class="h5 mt-2">Permissions</h3>
    <p class="small muted">Open each category and choose exactly what ${isNew ? 'this person' : esc(person.full_name || 'they')} can do. Access to one action never gives access to the rest of the category.</p>
    ${[...new Set(catalog.map((c) => c.group || 'Work'))].map((g) => `<h4 class="perm-group">${esc(g === 'Work' ? 'Work sections' : g)}</h4>
    <div class="perm-cards">${catalog.filter((c) => (c.group || 'Work') === g).map((c) => {
      const n = countIn(d.permissions, c);
      return `<button type="button" class="perm-card ${n ? 'has' : ''}" data-cat="${esc(c.key)}"><strong>${esc(c.label)}</strong>
        <span class="small muted">${esc(c.about)}</span><span class="perm-count">${esc(levelName(c, d.permissions))}${n ? ` · ${n} of ${c.actions.length}` : ''}</span></button>`;
    }).join('')}</div>`).join('')}
    <p class="small muted mt-1">Nothing here lets anyone publish. Employees and collaborators save drafts and submit them; you approve and publish them in Pending approvals.</p>

    ${isNew ? `<div class="flex mt-2 sticky-save"><button class="btn" data-create>Create account</button><button class="btn ghost" data-back>Cancel</button></div>`
      : `<div class="card-lite mt-2"><h3 class="h5">Account</h3><div class="flex">
          ${person.is_active ? '<button class="btn small ghost" data-active="0">Hold account</button>' : '<button class="btn small" data-active="1">Release account</button>'}
          <button class="btn small ghost danger" data-remove>Remove all access</button>
          <button class="btn small ghost danger" data-delete>Delete account</button>
          <a class="btn small ghost" href="${url('admin/activity.html?person=' + person.id)}">Activity history</a></div>
          <p class="small muted">Holding signs them out everywhere at once and stops them signing in until you release the account. Their permissions are kept. Removing access turns the account back into a normal visitor & student account. Deleting removes the account for good.</p></div>`}`;

  const f = $('[data-details]', pane);
  const read = () => ({ ...d, email: f.email.value.trim(), full_name: f.full_name.value.trim(), designation: f.designation.value.trim(), staff_type: f.staff_type.value,
    ...(isNew ? { password: f.password.value } : {}) });
  pane.querySelectorAll('[data-back]').forEach((b) => { b.onclick = async () => {
    if (isNew && (f.email.value || d.permissions.length) && !(await confirmDialog('Discard this new person?', 'Nothing has been saved yet.', 'Discard'))) return;
    list().catch(showError);
  }; });
  pane.querySelectorAll('[data-cat]').forEach((b) => { b.onclick = () => categoryPage(person, read(), b.dataset.cat); });

  if (isNew) {
    $('[data-suggest]', pane).onclick = () => { f.password.value = suggest(); };
    $('[data-create]', pane).onclick = async (e) => {
      const btn = e.currentTarget;   // gone from the event once a question was asked
      const v = read();
      if (!f.email.checkValidity() || !v.email) return toast('Enter a valid email address.', 'error');
      if (!v.full_name) return toast('Enter their full name.', 'error');
      if (v.password && v.password.length < 10) return toast('The password needs at least 10 characters.', 'error');
      if (!v.permissions.length && !(await confirmDialog('No permissions chosen', `${v.email} will be able to sign in but will see only an empty dashboard.`, 'Create anyway'))) return;
      btn.disabled = true;
      try {
        const r = await api('create', { email: v.email, full_name: v.full_name, designation: v.designation, staff_type: v.staff_type, password: v.password || null, permissions: v.permissions });
        toast(r.created ? `Account created for ${v.email}. They have been emailed their sign-in page, not the password: give it to them yourself.` : `${v.email} now has access with their existing password.`, 'success');
        personForm(r.person);
      } catch (err) { showError(err); btn.disabled = false; }
    };
    return;
  }

  wirePasswordCard(pane, person, personForm);
  f.onsubmit = async (e) => {
    e.preventDefault();
    const v = read();
    if (!v.full_name) return toast('Name cannot be empty.', 'error');
    try { const r = await api('update', { user_id: person.id, full_name: v.full_name, designation: v.designation, staff_type: v.staff_type }); toast('Details saved.', 'success'); personForm(r.person); } catch (err) { showError(err); }
  };
  $('[data-active]', pane).onclick = async (e) => {
    const on = e.currentTarget.dataset.active === '1';
    if (!on && !(await confirmDialog(`Put ${person.full_name || person.email} on hold?`, 'They are signed out everywhere immediately and cannot sign in or reset their password until you release the account. Their permissions are kept.', 'Hold account'))) return;
    try { const r = await api('set_active', { user_id: person.id, active: on }); toast(on ? 'Account released.' : 'Account on hold and signed out.', 'success'); personForm(r.person); } catch (err) { showError(err); }
  };
  $('[data-delete]', pane).onclick = async () => { if (await deleteAccount(person.id)) list().catch(showError); };
  $('[data-remove]', pane).onclick = async () => {
    if (!(await confirmDialog(`Remove all access for ${person.full_name || person.email}?`, 'They lose every permission and can no longer open the administration area. Their account stays as a normal visitor & student account.', 'Remove access'))) return;
    try { await api('remove', { user_id: person.id }); toast('Access removed.', 'success'); await list(); } catch (err) { showError(err); }
  };
}

/* --------------------------------------------- one category's own page -- */
function categoryPage(person, draft, key) {
  const c = catOf(key);
  const isNew = !person;
  const had = draft.permissions.filter((p) => p.startsWith(key + '.'));
  pane.innerHTML = `
    <p><button class="link small" data-cancel>← ${esc(isNew ? 'New person' : (person.full_name || person.email))}</button></p>
    <h2 class="h3">${esc(c.label)}</h2>
    <p class="muted">${esc(c.about)} Choose what ${esc(draft.full_name || 'this person')} can do here.</p>
    <form class="card-lite perm-form" data-perm novalidate>
      <fieldset class="level-pick"><legend>Access level</legend>${presets(c).map(([k, l]) => `<label class="level-opt"><input type="radio" name="level" value="${k}" ${levelOf(c, draft.permissions) === k ? 'checked' : ''}><span>${esc(l)}</span></label>`).join('')}</fieldset>
      <p class="small muted" data-level-note></p>
      <div class="flex between"><span class="small muted">${c.actions.length} permission${c.actions.length === 1 ? '' : 's'}</span>
        <span class="flex" data-custom-tools><button type="button" class="link small" data-all>Select all</button><button type="button" class="link small" data-none>Clear all</button></span></div>
      <ul class="perm-list">${c.actions.map((a) => `<li><label class="switch-row"><input type="checkbox" role="switch" value="${esc(a.key)}" ${draft.permissions.includes(a.key) ? 'checked' : ''}>
        <span class="switch" aria-hidden="true"></span><span>${esc(a.label)}</span></label></li>`).join('')}</ul>
      ${['requests', 'orders', 'artworks', 'bookings', 'web_bills'].includes(key) ? '<p class="small muted">Bank account, UPI, signature and payment details are never included. They stay with the administrator in Settings → Bank & payment details.</p>' : ''}
      <p class="small muted">Full access never includes administrator-only areas: your password & Face ID, Roles & permissions, and Bank & payment details. Publishing to the website always needs your approval.</p>
      <div class="flex mt-1"><button class="btn small" type="submit">Save changes</button><button type="button" class="btn small ghost" data-cancel>Cancel</button></div>
    </form>`;
  const form = $('[data-perm]', pane);
  const boxes = () => $$('input[type=checkbox]', form);
  const NOTES = { none: 'This section is hidden from them and the server refuses it.', view: 'They can look but not change anything.',
    limited: 'Everyday work, without the actions marked as full access (deleting, approving, settings).', full: 'Every action in this section.', custom: 'Tick exactly the actions they need.' };
  const applyLevel = (lvl, set = true) => {
    const custom = lvl === 'custom';
    if (set && !custom) { const want = presetSet(c, lvl); boxes().forEach((b) => { b.checked = want.includes(b.value); }); }
    boxes().forEach((b) => { b.disabled = !custom; });
    $('[data-custom-tools]', form).hidden = !custom;
    $('[data-level-note]', form).textContent = NOTES[lvl];
  };
  form.addEventListener('change', (e) => { if (e.target.name === 'level') applyLevel(e.target.value); });
  applyLevel(levelOf(c, draft.permissions), false);
  $('[data-all]', form).onclick = () => boxes().forEach((b) => { b.checked = true; });
  $('[data-none]', form).onclick = () => boxes().forEach((b) => { b.checked = false; });
  pane.querySelectorAll('[data-cancel]').forEach((b) => { b.onclick = () => personForm(person, isNew ? draft : null); });
  form.onsubmit = async (e) => {
    e.preventDefault();
    const chosen = boxes().filter((b) => b.checked).map((b) => b.value);
    const revoked = had.filter((p) => !chosen.includes(p));
    if (!isNew && revoked.length && !(await confirmDialog('Revoke access?', `${draft.full_name || 'This person'} will immediately lose: ${revoked.map(actionLabel).map((l) => l.replace(c.label + ': ', '')).join('; ')}.`, 'Revoke and save'))) return;
    const permissions = [...draft.permissions.filter((p) => !p.startsWith(key + '.')), ...chosen];
    if (isNew) { personForm(null, { ...draft, permissions }); toast(`${c.label}: ${chosen.length} of ${c.actions.length} chosen. Press “Create account” to save.`); return; }
    try {
      const r = await api('update', { user_id: person.id, category: key, actions: chosen });
      toast(`${c.label} saved. It applies to their very next click.`, 'success');
      personForm(r.person);
    } catch (err) { showError(err); }
  };
}
