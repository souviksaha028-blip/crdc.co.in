// FILE #757 · Staff passwords: see the one you gave, give a new one, answer password changes · see docs/FILE-MAP.md
/* CRDC Admin — Staff passwords (administrator only)
   Used by the Staff directory and Settings → Roles & permissions. The server (api/lib/StaffPasswords.php) keeps the
   password the administrator gave, encrypted, and records every look at it. A password a person chose is locked:
   nobody can see it, and it works only after the administrator approves it here. */
import { $, esc, fmtDateTime, toast, showError, confirmDialog } from '../components.js';
import { invoke } from '../database.js';
import { syncNavGroups } from './shell.js';

const api = (action, body = {}) => invoke('staff-manage', { action, ...body });
const nameOf = (p) => p.full_name || p.email;

/** A password that is easy to write in a letter and read back: no 0/O, 1/l/i. */
export function suggest() {
  const abc = 'abcdefghjkmnpqrstuvwxyz23456789'; const out = [];
  while (out.length < 12) { const [n] = crypto.getRandomValues(new Uint8Array(1)); if (n < 248) out.push(abc[n % 31]); }   // 248 = 8 × 31: every character equally likely
  return out.join('').replace(/(.{4})(?=.)/g, '$1-');
}

const howText = (h) => (h === 'reset' ? 'through “Forgot password?” on the sign-in page' : 'while signed in, in My account');

/** One line about a person's password, for the directory table. */
export function passwordState(p) {
  if (p.is_admin) return '<span class="muted">Your own</span>';
  const wait = p.password?.pending ? '<span class="badge warn">New one waits for you</span> ' : '';
  return wait + (p.password?.given ? `<span data-pw-text>Given by you</span> <button type="button" class="link small" data-pw-show="${esc(p.id)}" aria-label="Show the password you gave ${esc(nameOf(p))}">Show</button>` : '<span class="muted" title="Nobody can see a password a person chose">🔒 Locked (their own)</span>');
}

/** The changes waiting for an answer, as notices with Approve and Decline. */
export const waitingNotices = (people) => people.filter((p) => p.password?.pending).map((p) => `<div class="notice pw-wait" data-pw-wait="${esc(p.id)}">
    <p class="mb-0"><strong>${esc(nameOf(p))}</strong> chose a new password ${howText(p.password.pending.how)}, ${esc(fmtDateTime(p.password.pending.at))}. It works only after you approve it.
      ${p.password.pending.how === 'reset' ? 'Ask them first if it was really them.' : ''}</p>
    <div class="flex mt-05"><button type="button" class="btn small" data-pw-yes>Approve</button><button type="button" class="btn small ghost" data-pw-no>Decline</button></div></div>`).join('');

/**
 * Wire the buttons inside root: Show, Approve, Decline. personOf(id) → the person; changed(person) runs after an answer.
 * Returns the click handler's result, so a screen with its own handler can call it first.
 */
export async function passwordClick(e, personOf, changed) {
  const show = e.target.closest('[data-pw-show]');
  if (show) { await reveal(show, personOf(show.dataset.pwShow)); return true; }
  const box = e.target.closest('[data-pw-wait]'); const yes = e.target.closest('[data-pw-yes]'); const no = e.target.closest('[data-pw-no]');
  if (!box || !(yes || no)) return false;
  const p = personOf(box.dataset.pwWait);
  if (!(await confirmDialog(yes ? `Approve ${nameOf(p)}’s new password?` : `Decline ${nameOf(p)}’s new password?`,
    yes ? 'Their new password starts to work and the earlier one stops. They are signed out everywhere and told by email. You cannot see the password they chose.'
      : 'Their present password stays as it is. They are told by email.', yes ? 'Approve' : 'Decline'))) return true;
  const btns = [...box.querySelectorAll('button')]; btns.forEach((b) => { b.disabled = true; });
  try {
    const r = await api('password_decide', { user_id: p.id, request_id: p.password.pending.id, approve: !!yes });
    toast(yes ? 'Approved. They have been told by email.' : 'Declined. Their present password stays.', 'success');
    countDown(); changed(r.person);
  } catch (err) { showError(err); btns.forEach((b) => { b.disabled = false; }); if (err.code === 409) changed(null); }
  return true;
}

/** The number beside "Staff directory" in the menu. */
function countDown() {
  const n = $('[data-pw-waiting]'); if (!n) return;
  const left = Math.max(0, Number(n.textContent) - 1); n.textContent = left; n.hidden = !left; syncNavGroups();
}

/** Show the given password beside the button for a minute, with Copy. */
async function reveal(btn, p) {
  const text = btn.parentElement.querySelector('[data-pw-text]');
  const hide = () => { clearTimeout(btn.hideLater); text.textContent = 'Given by you'; btn.textContent = 'Show'; btn.parentElement.querySelector('[data-pw-copy]')?.remove(); };
  if (btn.textContent === 'Hide') return hide();
  btn.disabled = true;
  try {
    const { password } = await api('password_show', { user_id: p.id });
    text.innerHTML = `<code class="pw-plain">${esc(password)}</code>`; btn.textContent = 'Hide';
    const copy = document.createElement('button'); copy.type = 'button'; copy.className = 'link small'; copy.dataset.pwCopy = ''; copy.textContent = 'Copy';
    copy.onclick = (ev) => { ev.stopPropagation(); navigator.clipboard.writeText(password).then(() => toast('Password copied.', 'success'), () => toast('Copying is not allowed in this browser.', 'error')); };
    btn.after(' ', copy); btn.hideLater = setTimeout(hide, 60e3);
  } catch (err) { showError(err); }
  btn.disabled = false;
}

/** The "Password" part of a person's page. */
export const passwordCard = (p) => `<div class="card-lite mt-2" data-pw-card><h3 class="h5">Password</h3>
    ${waitingNotices([p])}
    <p class="mb-0">${p.password?.given ? `The password you gave${p.password.given_at ? ` on ${esc(fmtDateTime(p.password.given_at))}` : ''}: <span class="nw">${passwordState({ ...p, password: { ...p.password, pending: null } })}</span>`
    : '🔒 Locked. They use a password of their own, which nobody can see. You can give them a new one at any time.'}</p>
    <form class="form mt-1" data-pw-give novalidate>
      <div class="field"><label for="pw-new">Give a new password (at least 10 characters)</label>
        <div class="flex pw-give"><input id="pw-new" name="password" type="text" minlength="10" maxlength="72" autocomplete="off" autocapitalize="none" spellcheck="false"><button type="button" class="btn small ghost" data-pw-suggest>Suggest one</button></div></div>
      <div><button class="btn small" type="submit">Set this password</button></div>
    </form>
    <p class="small muted">Give it to them yourself, in person or with their offer letter. It is never emailed. Setting it signs them out everywhere. Each time you look at a given password, the activity log records it.</p></div>`;

/** Wire the Password part. changed(person) redraws the page. */
export function wirePasswordCard(root, p, changed) {
  const card = $('[data-pw-card]', root); if (!card) return;
  card.addEventListener('click', (e) => { passwordClick(e, () => p, (x) => changed(x || p)); });
  const f = $('[data-pw-give]', card);
  $('[data-pw-suggest]', card).onclick = () => { f.password.value = suggest(); };
  f.onsubmit = async (e) => {
    e.preventDefault();
    const v = f.password.value;
    if (v.length < 10) return toast('Use at least 10 characters.', 'error');
    if (!(await confirmDialog(`Give ${nameOf(p)} this password?`, `The password they use now stops working at once and they are signed out everywhere.${p.password?.pending ? ' The change they asked for is dropped.' : ''} Tell them the new one yourself.`, 'Set password'))) return;
    const b = $('[type=submit]', f); b.disabled = true;
    try { const r = await api('password_set', { user_id: p.id, password: v }); if (p.password?.pending) countDown(); toast('Password set. Give it to them yourself.', 'success'); changed(r.person); } catch (err) { showError(err); b.disabled = false; }
  };
}
