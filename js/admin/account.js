// FILE #715 · My account: own password and what I can access (employees & collaborators) · see docs/FILE-MAP.md
/* ==========================================================================
   CRDC Admin — My account
   Every employee or collaborator can see what they have been given and change
   their OWN password (the current password is required, and the server only
   ever changes the signed-in person's password). Forgotten passwords are reset
   by email from the sign-in page. The administrator uses Settings → My password
   & Face ID instead.
   ========================================================================== */
import { $, esc, url, toast, showError } from '../components.js';
import { invoke } from '../database.js';
import { ctx, area } from './shell.js';

export async function render() {
  const a = ctx.access;
  const first = a.password_change_required;
  const granted = (a.catalog || []).map((c) => ({ ...c, mine: c.actions.filter((x) => ctx.perms.has(x.key)) })).filter((c) => c.mine.length);
  area().innerHTML = `
    ${first ? '<p class="notice">Welcome. You signed in with the initial password the administrator gave you. Please choose your own password now to continue.</p>' : ''}
    <div class="account-grid">
      <section class="card-lite">
        <h3 class="h5">Change my password</h3>
        <p class="small muted">This changes only your own password. You will stay signed in here; other browsers are signed out.</p>
        <form class="form" data-pw novalidate>
          <div class="field"><label for="cp0">Current password</label><input id="cp0" name="current" type="password" required autocomplete="current-password"></div>
          <div class="field"><label for="cp1">New password (at least 10 characters)</label><input id="cp1" name="next" type="password" minlength="10" required autocomplete="new-password"></div>
          <div class="field"><label for="cp2">Confirm new password</label><input id="cp2" name="next2" type="password" minlength="10" required autocomplete="new-password"></div>
          <div class="flex"><button class="btn small" type="submit">Save new password</button></div>
        </form>
        <p class="small muted mt-1">Forgotten your password? Sign out and choose <a href="${url('customer/reset.html')}">Forgotten your password?</a> on the sign-in page. We email a secure link to your own address.</p>
      </section>
      <section class="card-lite">
        <h3 class="h5">My details</h3>
        <dl class="specs small"><dt>Name</dt><dd>${esc(ctx.profile.full_name || '—')}</dd><dt>Email</dt><dd>${esc(ctx.profile.email || '')}</dd>
          <dt>Designation</dt><dd>${esc(a.designation || '—')}</dd><dt>Account type</dt><dd>${a.staff_type === 'collaborator' ? 'Collaborator' : 'Employee'}</dd></dl>
        <p class="small muted">Only the administrator can change these details or your permissions.</p>
        <h3 class="h5 mt-2">What I can do</h3>
        ${granted.length ? granted.map((c) => `<details class="perm-summary"><summary><strong>${esc(c.label)}</strong> <span class="small muted">${c.mine.length} of ${c.actions.length}</span></summary>
          <ul class="small">${c.mine.map((x) => `<li>${esc(x.label)}</li>`).join('')}</ul></details>`).join('')
          : '<p class="small muted">No sections have been given to you yet. Ask the administrator.</p>'}
      </section>
    </div>`;
  const f = $('[data-pw]');
  f.onsubmit = async (e) => {
    e.preventDefault();
    if (!f.current.value) return toast('Enter your current password.', 'error');
    if (f.next.value.length < 10) return toast('Use at least 10 characters for the new password.', 'error');
    if (f.next.value !== f.next2.value) return toast('The two new passwords do not match.', 'error');
    const btn = $('button[type=submit]', f); btn.disabled = true;
    try {
      await invoke('change-password', { current_password: f.current.value, new_password: f.next.value });
      f.reset(); toast('Password changed.', 'success');
      if (first) location.replace(url('admin/dashboard.html'));
    } catch (err) { showError(err); }
    btn.disabled = false;
  };
}
