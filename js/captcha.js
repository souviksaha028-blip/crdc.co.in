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

/**
 * Get a fresh token for this form (undefined when protection is off).
 * The widget is placed just above the form's submit button.
 */
export async function captchaToken(form) {
  if (!captchaEnabled()) return undefined;
  const ts = await load();
  let w = widgets.get(form);
  if (!w) {
    const box = document.createElement('div');
    box.className = 'captcha';
    box.style.cssText = 'margin:.25rem 0 .75rem;max-width:100%';
    const btn = form.querySelector('button[type=submit]');
    (btn?.parentElement === form ? btn : null)?.before(box) ?? form.appendChild(box);
    w = { pending: null };
    w.id = ts.render(box, {
      sitekey: CONFIG.TURNSTILE_SITE_KEY,
      appearance: 'interaction-only',
      execution: 'execute',
      callback: (t) => { w.pending?.resolve(t); w.pending = null; },
      'error-callback': () => { w.pending?.reject(new Error('The security check failed. Please try again.')); w.pending = null; },
      'timeout-callback': () => { w.pending?.reject(new Error('The security check timed out. Please try again.')); w.pending = null; },
    });
    widgets.set(form, w);
  } else {
    ts.reset(w.id);
  }
  return new Promise((resolve, reject) => { w.pending = { resolve, reject }; ts.execute(w.id); });
}
