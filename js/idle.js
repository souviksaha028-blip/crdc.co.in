// FILE #544 · Sign-out after inactivity: warning, "Stay signed in", sign-in ends when the browser closes · see docs/FILE-MAP.md
/* ==========================================================================
   CRDC — Inactivity sign-out (browser side)
   The server is the one that ends a session (api/lib/Sessions.php): after the
   inactivity time it deletes the session, and the tokens stop working. This
   file only helps the person:
   - genuine use of the page (pointer, keys, scrolling, touch) is noted, shared
     between open tabs, and told to the server at most once a minute;
   - shortly before the end a warning offers "Stay signed in" (and reminds the
     person to save their work); pages can listen for 'crdc:idle-warning' and
     'crdc:idle-timeout' to save drafts;
   - at the end the browser forgets the session and protected pages go to the
     sign-in page;
   - signing in sets a cookie that lasts only until the browser closes: a session
     found without it (the browser was closed and opened again) is ended.
   ========================================================================== */
import { isConfigured } from './config.js';
import { supabase, invoke } from './database.js';
import { url, esc } from './components.js';
import { teamWindow, collabWindow } from './session.js';

const LAST = 'crdc-last-activity';     // shared by every tab of this site
const PING_EVERY = 60e3;
const COOKIE = 'crdc_live';
let policy = { idle_minutes: 30, warn_seconds: 120 };
let lastPing = 0; let box = null; let timer = null; let db = null; let ended = false;

/** Called right after a successful sign-in: this browser session may use the account. With "Remember me" the mark lasts
    30 days, so closing the browser does not sign out (the server still ends the session after the inactivity time). */
export function markSignedIn(remember = false) {
  document.cookie = `${COOKIE}=1; path=/; SameSite=Lax${remember ? '; Max-Age=2592000' : ''}${location.protocol === 'https:' ? '; Secure' : ''}`;
  sessionStorage.removeItem('crdc-signing-out');
  localStorage.setItem(LAST, String(Date.now()));
}
const hasCookie = () => document.cookie.split(';').some((c) => c.trim().startsWith(COOKIE + '='));
const clearCookie = () => { document.cookie = `${COOKIE}=; path=/; max-age=0; SameSite=Lax`; };
const last = () => Number(localStorage.getItem(LAST)) || Date.now();

const signInPage = () => /-login$|-register$|-reset$|-setup$/.test(document.body.dataset.page || '');
/** Where a signed-out person on this page should go: the sign-in page of its area, or nowhere on public pages. */
function loginFor(timedOut) {
  const area = document.body.dataset.area;
  if (signInPage()) return null;
  const back = (timedOut ? '?timeout=1&' : '?') + 'next=' + encodeURIComponent(location.pathname + location.search + location.hash);
  if (area === 'admin') return url(teamWindow()) + back;
  if (area === 'customer') return url('customer/login.html') + back;
  if (area === 'collaborator') return url(collabWindow()) + back;
  return null;
}

async function end(reason) {
  if (ended) return; ended = true;
  clearTimeout(timer); hideWarning();
  window.dispatchEvent(new CustomEvent('crdc:idle-timeout', { detail: { reason } }));
  try { await db.auth.signOut({ scope: 'local' }); } catch { /* the server has already ended it */ }
  clearCookie();
  const to = loginFor(reason !== 'browser-closed' && reason !== 'chosen');
  if (to) location.replace(to);
  else if (reason !== 'browser-closed' && !signInPage()) showEnded(reason);   // someone signing in again is not interrupted
}

function noteActivity() {
  if (ended) return;
  const now = Date.now();
  localStorage.setItem(LAST, String(now));
  if (box) return;   // while the warning is open, only its button keeps the session
  if (now - lastPing > PING_EVERY) { lastPing = now; invoke('session', { action: 'ping' }).catch(onServerAnswer); }
}

function onServerAnswer(err) {
  // 401: the server already ended the session (another tab, or the time had passed)
  if (err?.code === 401) end('server');
}

function schedule() {
  clearTimeout(timer);
  if (ended) return;
  const idle = policy.idle_minutes * 60e3; const warn = policy.warn_seconds * 1e3;
  const left = idle - (Date.now() - last());
  if (left <= 0) { end('idle'); return; }
  if (left <= warn) showWarning();
  else hideWarning();
  timer = setTimeout(schedule, box ? 1000 : Math.max(1000, Math.min(left - warn, 30e3)));
}

function showWarning() {
  const secs = Math.max(0, Math.round((policy.idle_minutes * 60e3 - (Date.now() - last())) / 1000));
  const t = `${Math.floor(secs / 60)}:${String(secs % 60).padStart(2, '0')}`;
  if (box) { const c = box.querySelector('[data-left]'); if (c) c.textContent = t; return; }
  window.dispatchEvent(new CustomEvent('crdc:idle-warning'));
  box = document.createElement('div');
  box.className = 'idle-warn';
  box.setAttribute('role', 'alertdialog'); box.setAttribute('aria-modal', 'true'); box.setAttribute('aria-labelledby', 'idle-title'); box.setAttribute('aria-describedby', 'idle-text');
  box.innerHTML = `<div class="idle-card"><h2 id="idle-title" class="h3">Are you still there?</h2>
    <p id="idle-text">For your security you will be signed out in <strong data-left>${esc(t)}</strong> because nothing has happened for a while. Save any work you have not saved yet.</p>
    <div class="flex"><button class="btn" type="button" data-stay>Stay signed in</button><button class="btn ghost" type="button" data-leave>Sign out now</button></div></div>`;
  document.body.append(box);
  box.querySelector('[data-stay]').focus();
  box.querySelector('[data-stay]').onclick = async () => {
    try { await invoke('session', { action: 'ping' }); localStorage.setItem(LAST, String(Date.now())); lastPing = Date.now(); hideWarning(); schedule(); } catch (err) { onServerAnswer(err); }
  };
  box.querySelector('[data-leave]').onclick = () => end('chosen');
}
function hideWarning() { box?.remove(); box = null; }

function showEnded(reason) {
  const n = document.createElement('div');
  n.className = 'idle-warn';
  n.setAttribute('role', 'alertdialog'); n.setAttribute('aria-modal', 'true'); n.setAttribute('aria-labelledby', 'idle-end');
  n.innerHTML = `<div class="idle-card"><h2 id="idle-end" class="h3">You have been signed out</h2><p>${reason === 'idle' ? `You were signed out after ${esc(String(policy.idle_minutes))} minutes without activity.` : 'Your sign-in on this browser has ended.'} Sign in again to continue.</p>
    <div class="flex"><a class="btn" href="${loginFor() || url('customer/login.html') + '?next=' + encodeURIComponent(location.pathname + location.search)}">Sign in</a><button class="btn ghost" type="button" data-close>Close</button></div></div>`;
  document.body.append(n);
  n.querySelector('[data-close]').onclick = () => n.remove();
}

/** Start watching (every page). Does nothing for visitors who are not signed in. */
export async function watch() {
  if (!isConfigured()) return;
  db = await supabase();
  const { data: { session } } = await db.auth.getSession();
  if (!session) return;
  if (!hasCookie()) { await end('browser-closed'); return; }   // the browser was closed since signing in
  try { policy = await invoke('session', { action: 'status' }); } catch (err) { onServerAnswer(err); if (ended) return; }
  // The server knows best how long is left (another device may have been used meanwhile)
  if (typeof policy.remaining_seconds === 'number') localStorage.setItem(LAST, String(Math.max(last(), Date.now() - (policy.idle_minutes * 60 - policy.remaining_seconds) * 1000)));
  ['pointerdown', 'keydown', 'wheel', 'touchstart', 'scroll'].forEach((e) => addEventListener(e, noteActivity, { passive: true, capture: true }));
  addEventListener('storage', (e) => { if (e.key === LAST) { if (box && Date.now() - last() < 5000) hideWarning(); schedule(); } });
  document.addEventListener('visibilitychange', () => { if (!document.hidden) schedule(); });
  // Signed out in another tab (by the timer there): this tab follows. A sign-out chosen here is left alone.
  db.auth.onAuthStateChange((ev) => { if (ev === 'SIGNED_OUT' && !ended && !sessionStorage.getItem('crdc-signing-out')) end('elsewhere'); });
  schedule();
}
