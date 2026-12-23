// FILE #760 · Delete a person's account (administrator only) · see docs/FILE-MAP.md
/* CRDC Admin — Delete account
   One question used by Staff directory / Roles & permissions, Customers and Students. It shows what goes and
   what stays, counted on the server (functions/v1/account-delete), and asks for the word DELETE.
   The server refuses administrators' accounts. */
import { $, esc, dialog, toast, showError } from '../components.js';
import { invoke } from '../database.js';

const list = (rows) => `<ul class="small">${rows.map((r) => `<li>${r.count === undefined ? '' : `${r.count} `}${esc(r.count === 1 ? r.label.replace(/s\b/, '') : r.label)}</li>`).join('')}</ul>`;

/** Ask, then delete. True when the account is gone. */
export async function deleteAccount(id) {
  let p;
  try { p = await invoke('account-delete', { action: 'preview', user_id: id }); } catch (e) { showError(e); return false; }
  const yes = await dialog({
    title: `Delete the account of ${p.name}?`,
    body: `${p.name === p.email ? '' : `<p class="small muted">${esc(p.email)}</p>`}
      <p><strong>This cannot be undone.</strong> They are signed out everywhere and can no longer sign in. To stop someone only for a while, put the account on hold instead.</p>
      ${p.open.length ? `<div class="notice warn"><strong>Still open</strong>${list(p.open)}</div>` : ''}
      <h4 class="mt-1">Deleted</h4>${list([{ label: 'Sign-in, personal details and permissions' }, ...p.goes])}
      ${p.stays.length ? `<h4 class="mt-1">Kept for your records, with their name</h4>${list(p.stays)}` : ''}
      <p class="small muted">Anything already published on the website stays there.${p.consultant ? ` The consultant page “${esc(p.consultant)}” stays too; hide it in Consultants if needed.` : ''}</p>
      <div class="field"><label for="del-word">Type DELETE to confirm</label><input id="del-word" autocomplete="off" autocapitalize="characters" spellcheck="false"><span class="error-text" data-del-err role="alert"></span></div>`,
    actions: [{ label: 'Cancel', value: false, ghost: true }, { label: 'Delete account', value: true,
      validate: (d) => { const ok = $('#del-word', d).value.trim().toUpperCase() === 'DELETE'; $('[data-del-err]', d).textContent = ok ? '' : 'Type the word DELETE first.'; return ok; } }],
  });
  if (!yes) return false;
  try { await invoke('account-delete', { action: 'delete', user_id: id, confirm: 'DELETE' }); } catch (e) { showError(e); return false; }
  toast(`The account of ${p.name} is deleted.`, 'success');
  return true;
}
