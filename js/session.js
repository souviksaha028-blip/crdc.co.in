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

/** Where to come back to after signing in. */
export const loginUrl = (area = 'customer') =>
  url(`${area}/login.html`) + '?next=' + encodeURIComponent(location.pathname + location.search + location.hash);

/** Redirect to sign-in if nobody is signed in. Returns the user otherwise. */
export async function requireUser(area = 'customer') {
  const user = await currentUser();
  if (!user && isConfigured()) { location.href = loginUrl(area); return new Promise(() => {}); }
  return user;
}

export async function signOut() {
  const db = await supabase();
  await db.auth.signOut();
  location.href = url('index.html');
}

/** Safe "next" redirect: only same-site relative paths are allowed. */
export function nextUrl(fallback) {
  const n = new URLSearchParams(location.search).get('next');
  return n && /^\/(?!\/)[^\s]*$/.test(n) ? n : fallback;
}
