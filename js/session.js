// FILE #505 · Login session helpers · see docs/FILE-MAP.md
/* ==========================================================================
   CRDC — Session helpers
   Thin wrappers around Supabase Auth. Passwords are never handled or stored
   by CRDC code: Supabase Auth stores only salted hashes.
   ========================================================================== */
import { isConfigured } from './config.js';
import { supabase } from './database.js';
import { url } from './components.js';

/** The signed-in user, or null (also null in preview mode). */
export async function currentUser() {
  if (!isConfigured()) return null;
  const db = await supabase();
  const { data: { session } } = await db.auth.getSession();
  return session?.user ?? null;
}

/** The user's profile row (role, name, phone...). */
export async function currentProfile() {
  const user = await currentUser();
  if (!user) return null;
  const db = await supabase();
  const { data } = await db.from('profiles').select('*').eq('id', user.id).maybeSingle();
  return data ? { ...data, email: data.email || user.email } : { id: user.id, email: user.email, role: 'customer' };
}

/** The team window (staff, administrator, artist collaborator) this browser last signed in through. */
const TEAM = ['admin/login.html', 'admin/administrator.html', 'collaborator/login.html'];
/** The collaborators' dashboard is used by two groups, each with its own window. */
export const collabWindow = () => { try { return localStorage.getItem('crdc-collab-window') === 'collaborator/login.html' ? 'collaborator/login.html' : 'collaborator/student.html'; } catch { return 'collaborator/student.html'; } };
export function rememberWindow(page) {
  if (page.startsWith('collaborator/')) try { localStorage.setItem('crdc-collab-window', page); } catch { /* the students' window then */ }
  if (TEAM.includes(page)) try { localStorage.setItem('crdc-team-window', page); } catch { /* the staff window then */ } }
export function teamWindow() { try { const w = localStorage.getItem('crdc-team-window'); return TEAM.includes(w) ? w : TEAM[0]; } catch { return TEAM[0]; } }

/** Where to come back to after signing in. */
export const loginUrl = (area = 'customer') =>
  url(area === 'admin' ? teamWindow() : area === 'collaborator' ? collabWindow() : `${area}/login.html`) + '?next=' + encodeURIComponent(location.pathname + location.search + location.hash);

/** Redirect to sign-in if nobody is signed in. Returns the user otherwise. */
export async function requireUser(area = 'customer') {
  const user = await currentUser();
  if (!user && isConfigured()) { location.href = loginUrl(area); return new Promise(() => {}); }
  return user;
}

export async function signOut() {
  const db = await supabase();
  sessionStorage.setItem('crdc-signing-out', '1');   // js/idle.js: a sign-out chosen here, not a timeout
  document.cookie = 'crdc_live=; path=/; max-age=0; SameSite=Lax';
  await db.auth.signOut();
  location.href = url('index.html');
}

/** Safe "next" redirect: only same-site relative paths are allowed. */
export function nextUrl(fallback) {
  const n = new URLSearchParams(location.search).get('next');
  return n && /^\/(?!\/)[^\s]*$/.test(n) ? n : fallback;
}

/** True when a customer's account holds every registration detail (accounts made before these were asked complete them later). */
export const profileComplete = (p) => !p || p.role !== 'customer' || ['first_name', 'last_name', 'birth_date', 'phone', 'education', 'discipline'].every((k) => String(p[k] ?? '').trim() !== '');
/** Link to the profile page, which comes back here once the details are saved. */
export const completeUrl = () => url('customer/profile.html') + '?complete=1&next=' + encodeURIComponent(location.pathname + location.search + location.hash);
export const completeNotice = (what = 'continue') => `<div class="notice"><strong>Please complete your profile to ${what}.</strong>
  <p class="small mt-0">CRDC now asks every account for a full name, date of birth, contact number and education. It takes a minute, and you only do it once.</p>
  <p class="mt-1"><a class="btn small" href="${completeUrl()}">Complete my profile</a></p></div>`;
