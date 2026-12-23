// FILE #715 · My account: own password and what I can access (employees & collaborators) · see docs/FILE-MAP.md
/* ==========================================================================
   CRDC Admin — My account
   Every employee or collaborator can see what they have been given and choose
   their OWN password (the current password is required). The new one works after
   the administrator approves it; until then the present one stays. Forgotten
   passwords: "Forgot password?" on their own sign-in page. The administrator
   uses Settings → My password & Face ID instead.
   ========================================================================== */
import { $, esc, url, toast, showError, fmtDateTime } from '../components.js';
import { invoke } from '../database.js';
import { ctx, area } from './shell.js';

export async function render() {
  const a = ctx.access;
  const mine = a.password || {};
  const reset = a.staff_type === 'collaborator' ? 'collaborator/reset.html' : 'admin/reset.html';
  const granted = (a.catalog || []).map((c) => ({ ...c, mine: c.actions.filter((x) => ctx.perms.has(x.key)) })).filter((c) => c.mine.length);
  area().innerHTML = `
    <div class="account-grid">
      <section class="card-lite">
        <h3 class="h5">Change my password</h3>
        <p class="small muted">You sign in with the password the administrator gave you, or choose your own here. Your own password works after the administrator approves it, and nobody can see it.</p>
        ${mine.pending_at ? `<div class="notice" data-waiting><p class="mb-0"><strong>Waiting for approval.</strong> You chose a new password on ${esc(fmtDateTime(mine.pending_at))}. Until the administrator approves it, keep using your present password.</p><button type="button" class="link small" data-withdraw>Take this change back</button></div>`
    : mine.decided === 'declined' ? `<p class="notice">Your last password change was not approved (${esc(fmtDateTime(mine.decided_at))}). Your present password stays valid. Please speak to the administrator.</p>` : ''}
        <form class="form" data-pw novalidate>
          <div class="field"><label for="cp0">Current password</label><input id="cp0" name="current" type="password" required autocomplete="current-password"></div>
          <div class="field"><label for="cp1">New password (at least 10 characters)</label><input id="cp1" name="next" type="password" minlength="10" required autocomplete="new-password"></div>
          <div class="field"><label for="cp2">Confirm new password</label><input id="cp2" name="next2" type="password" minlength="10" required autocomplete="new-password"></div>
          <div class="flex"><button class="btn small" type="submit">Send for approval</button></div>
        </form>
        <p class="small muted mt-1">Forgotten your password? Use <a href="${url(reset)}">Forgot password?</a>. We email a secure link to your own address, and the administrator approves the new password.</p>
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
  /** Read the state from the server again and redraw. */
  const again = async () => { ctx.access.password = (await invoke('my-access', {})).password; await render(); };
  $('[data-withdraw]')?.addEventListener('click', async () => {
    try { await invoke('change-password', { action: 'withdraw' }); toast('Taken back. Your present password stays.', 'success'); await again(); } catch (err) { showError(err); }
  });
  const f = $('[data-pw]');
  f.onsubmit = async (e) => {
    e.preventDefault();
    if (!f.current.value) return toast('Enter your current password.', 'error');
    if (f.next.value.length < 10) return toast('Use at least 10 characters for the new password.', 'error');
    if (f.next.value !== f.next2.value) return toast('The two new passwords do not match.', 'error');
    const btn = $('button[type=submit]', f); btn.disabled = true;
    try {
      await invoke('change-password', { current_password: f.current.value, new_password: f.next.value });
      toast('Sent to the administrator for approval.', 'success');
      await again();
      return;
    } catch (err) { showError(err); }
    btn.disabled = false;
  };
}
