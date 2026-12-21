// FILE #509 · Bot protection on forms (Cloudflare Turnstile) · see docs/FILE-MAP.md
/* ==========================================================================
   CRDC — Bot protection (Cloudflare Turnstile)
   --------------------------------------------------------------------------
   Active only when CONFIG.TURNSTILE_SITE_KEY is set. Most visitors see
   nothing: the check runs in the background when a form is sent, and only
   shows a box if Cloudflare wants a click. The token is verified on the
   server (Supabase Auth for sign-in/sign-up/reset, the submit-form Edge
   Function for enquiries and the newsletter). Tokens are single-use.
   ========================================================================== */
import { CONFIG } from './config.js';

export const captchaEnabled = () => Boolean(CONFIG.TURNSTILE_SITE_KEY);

let loader;
function load() {
  loader ??= new Promise((resolve, reject) => {
    if (window.turnstile) return resolve(window.turnstile);
    const s = document.createElement('script');
    s.src = 'https://challenges.cloudflare.com/turnstile/v0/api.js?render=explicit';
    s.async = true;
    s.onload = () => resolve(window.turnstile);
    s.onerror = () => { loader = null; reject(new Error('The security check could not load. Check your connection and try again.')); };
    document.head.appendChild(s);
  });
  return loader;
}

const widgets = new WeakMap();

/* Cloudflare error codes that mean the site itself is set up wrong (retrying cannot help):
   110100/110110 site key, 110200 this web address is not allowed for the key, 400020 bad key. */
const fatal = (code) => /^(1101|1102|4000)/.test(String(code || ''));
const MAX_ERRORS = 3;            // Turnstile retries by itself; give up after this many failures in a row
const WAIT_MS = 45000;           // no answer from Cloudflare at all

function failure(code) {
  const c = code ? ` (code ${code})` : '';
  const msg = String(code || '').startsWith('1102')
    ? `The security check is not set up for this web address${c}. Please let CRDC know.`
    : `The security check failed${c}. Please try again.`;
  console.warn('[crdc] Turnstile error', code);
  return new Error(msg);
}

/**
 * Get a fresh token for this form (undefined when protection is off).
 * The widget is placed just above the form's submit button. Cloudflare retries
 * on its own after a passing error; we only give up after repeated failures,
 * a setup error, or no answer at all. Tokens are single-use and expire after
 * 5 minutes, so every submit asks for a new one.
 */
export async function captchaToken(form) {
  if (!captchaEnabled()) return undefined;
  const ts = await load();
  let w = widgets.get(form);
  const settle = (fn, v) => { const p = w.pending; if (!p) return; clearTimeout(p.timer); w.pending = null; fn === 'resolve' ? p.resolve(v) : p.reject(v); };
  if (!w) {
    const box = document.createElement('div');
    box.className = 'captcha';
    box.style.cssText = 'margin:.25rem 0 .75rem;max-width:100%';
    const btn = form.querySelector('button[type=submit]');
    const row = btn?.closest('form > *');
    (row ? row.before(box) : form.appendChild(box));
    w = { pending: null };
    widgets.set(form, w);
    w.id = ts.render(box, {
      sitekey: CONFIG.TURNSTILE_SITE_KEY,
      appearance: 'interaction-only',
      execution: 'execute',
      retry: 'auto',
      'refresh-expired': 'auto',
      callback: (t) => settle('resolve', t),
      'error-callback': (code) => {
        if (!w.pending) return true;
        w.pending.errors += 1;
        if (fatal(code) || w.pending.errors >= MAX_ERRORS) settle('reject', failure(code));
        return true;                 // handled: let Turnstile retry quietly
      },
      'timeout-callback': () => settle('reject', new Error('The security check timed out. Please try again.')),
      'expired-callback': () => { /* a new token is requested on the next submit */ },
    });
  } else {
    ts.reset(w.id);
  }
  return new Promise((resolve, reject) => {
    w.pending = { resolve, reject, errors: 0, timer: setTimeout(() => settle('reject', new Error('The security check did not answer. Check your connection and try again.')), WAIT_MS) };
    ts.execute(w.id);
  });
}
