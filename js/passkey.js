// FILE #530 · Face ID / fingerprint sign-in (passkeys) for the Hostinger PHP API · see docs/FILE-MAP.md
/* The face or fingerprint is checked by the phone or computer itself; nothing biometric is sent.
   The device signs a one-time challenge and the server checks it with the saved public key.
   Only offered where the PHP API runs (Hostinger), not on GitHub Pages / Supabase. */
import { CONFIG } from './config.js';

const ON_PHP_API = CONFIG.SUPABASE_URL.endsWith('/api');

export const passkeysAvailable = () => ON_PHP_API && typeof window !== 'undefined' && !!window.PublicKeyCredential && !!navigator.credentials;

const b64u = (buf) => btoa(String.fromCharCode(...new Uint8Array(buf))).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
const unb64u = (s) => Uint8Array.from(atob(s.replace(/-/g, '+').replace(/_/g, '/') + '==='.slice((s.length + 3) % 4)), (c) => c.charCodeAt(0));

async function call(path, { method = 'POST', body, token } = {}) {
  const res = await fetch(`${CONFIG.SUPABASE_URL}/auth/v1/passkey/${path}`, {
    method,
    headers: { 'Content-Type': 'application/json', apikey: CONFIG.SUPABASE_ANON_KEY, ...(token ? { Authorization: `Bearer ${token}` } : {}) },
    body: body ? JSON.stringify(body) : undefined,
  });
  const data = await res.json().catch(() => ({}));
  if (!res.ok) throw new Error(data.msg || data.message || data.error_description || 'Passkey request failed');
  return data;
}

const tokenOf = async (db) => (await db.auth.getSession()).data?.session?.access_token;

/** Friendlier text when the person cancels or the device refuses. */
function explain(err) {
  if (err?.name === 'NotAllowedError') return new Error('Face ID / fingerprint was cancelled or timed out.');
  if (err?.name === 'InvalidStateError') return new Error('This device already has a passkey for your account.');
  if (err?.name === 'SecurityError') return new Error('Passkeys only work on the site\'s secure (https) address.');
  return err;
}

/** Add a passkey (Face ID / Touch ID / fingerprint / device PIN) to the signed-in account. */
export async function addPasskey(db, name) {
  const token = await tokenOf(db);
  if (!token) throw new Error('Please sign in again first.');
  const o = await call('register/options', { token });
  let cred;
  try {
    cred = await navigator.credentials.create({ publicKey: {
      ...o, challenge: unb64u(o.challenge), user: { ...o.user, id: unb64u(o.user.id) },
      excludeCredentials: (o.excludeCredentials || []).map((c) => ({ ...c, id: unb64u(c.id) })),
    } });
  } catch (err) { throw explain(err); }
  return call('register/verify', { token, body: {
    id: cred.id, name,
    clientDataJSON: b64u(cred.response.clientDataJSON), attestationObject: b64u(cred.response.attestationObject),
  } });
}

/** Sign in with a saved passkey; returns once supabase-js holds the new session. */
export async function signInWithPasskey(db) {
  const o = await call('login/options');
  let cred;
  try {
    cred = await navigator.credentials.get({ publicKey: { ...o, challenge: unb64u(o.challenge), allowCredentials: [] } });
  } catch (err) { throw explain(err); }
  const s = await call('login/verify', { body: {
    id: cred.id,
    clientDataJSON: b64u(cred.response.clientDataJSON), authenticatorData: b64u(cred.response.authenticatorData),
    signature: b64u(cred.response.signature),
  } });
  const { error } = await db.auth.setSession({ access_token: s.access_token, refresh_token: s.refresh_token });
  if (error) throw new Error(error.message);
}

export async function listPasskeys(db) { return call('list', { method: 'GET', token: await tokenOf(db) }); }
export async function removePasskey(db, id) { return call('delete', { token: await tokenOf(db), body: { id } }); }
