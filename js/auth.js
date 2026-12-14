// FILE #512 · Sign in / register / reset password · see docs/FILE-MAP.md
/* ==========================================================================
   CRDC — Sign in, registration and password reset
   (customer/login.html, customer/register.html, customer/reset.html,
    admin/login.html)
   Authentication is handled entirely by Supabase Auth: passwords are sent
   over HTTPS to Supabase and stored only as salted bcrypt hashes. CRDC code
   never stores or logs a password.
   ========================================================================== */
import { $, esc, url, validate, setBusy, notice, showError, configNotice } from './components.js';
import { supabase, must } from './database.js';
import { isConfigured } from './config.js';
import { captchaToken } from './captcha.js';
import { currentProfile, nextUrl } from './session.js';
import { passkeysAvailable, signInWithPasskey } from './passkey.js';

const view = () => $('[data-view]');
const card = (title, lede, inner, admin = false) => `
  <section class="auth ${admin ? 'is-dark auth-admin' : 'is-ivory'}">
    <div class="auth-card">
      <a class="auth-mark" href="${url('index.html')}"><img src="${url(admin ? 'assets/logo/crdc-wordmark-ivory.svg' : 'assets/logo/crdc-wordmark-midnight.svg')}" alt="CRDC"></a>
      <h1>${esc(title)}</h1>${lede ? `<p class="muted">${esc(lede)}</p>` : ''}
      ${isConfigured() ? '' : configNotice('Accounts')}
      ${inner}
    </div>
  </section>`;

const pw = (name, label, ac) => `<div class="field"><label for="${name}">${label}</label>
  <div class="pw"><input id="${name}" name="${name}" type="password" required minlength="10" autocomplete="${ac}"><button type="button" class="link small" data-show>Show</button></div></div>`;

function wireShow() {
  view().addEventListener('click', (e) => {
    const b = e.target.closest('[data-show]'); if (!b) return;
    const i = b.previousElementSibling; i.type = i.type === 'password' ? 'text' : 'password'; b.textContent = i.type === 'password' ? 'Show' : 'Hide';
  });
}

/* ---------------------------------------------------------------- login -- */
async function login(admin) {
  view().innerHTML = card(admin ? 'Staff sign in' : 'Sign in', admin ? 'Restricted to CRDC staff.' : 'Bookings, orders, quotations and invoices.', `
    <form class="form" novalidate data-login>
      <div class="field"><label for="email">Email</label><input id="email" name="email" type="email" required autocomplete="email"></div>
      ${pw('password', 'Password', 'current-password').replace('minlength="10"', '')}
      <div data-status aria-live="polite"></div>
      <button class="btn ${admin ? 'gold' : ''} full-w" type="submit" ${isConfigured() ? '' : 'disabled'}>Sign in</button>
      ${passkeysAvailable() ? `<button class="btn ghost full-w mt-1" type="button" data-passkey ${isConfigured() ? '' : 'disabled'}>Sign in with Face ID / fingerprint</button>` : ''}
      <div class="field" data-mfa-field hidden><label for="mfa_code">6-digit code from the email</label><input id="mfa_code" name="mfa_code" inputmode="numeric" autocomplete="one-time-code" pattern="[0-9]{6}" maxlength="6"></div>
      <p class="small"><a href="${url('customer/reset.html')}">Forgotten your password?</a>${admin ? '' : ' · <a href="#" data-use-code>Email me a sign-in code instead</a>'}</p>
      ${admin ? '<p class="small muted">Staff sign in with their password and a code we email to them.</p>' : ''}
      ${admin ? '' : `<p class="small">New to CRDC? <a href="${url('customer/register.html')}${location.search}">Create an account</a></p>
      <p class="small muted">CRDC staff? <a href="${url('admin/login.html')}">Staff sign in</a></p>`}
    </form>
    <form class="form" novalidate data-otp hidden>
      <div class="field"><label for="otp_email">Email</label><input id="otp_email" name="email" type="email" required autocomplete="email"></div>
      <div class="field" data-code-field hidden><label for="otp_code">6-digit code from the email</label><input id="otp_code" name="code" inputmode="numeric" autocomplete="one-time-code" pattern="[0-9]{6}" maxlength="6"></div>
      <div data-status aria-live="polite"></div>
      <button class="btn ${admin ? 'gold' : ''} full-w" type="submit" ${isConfigured() ? '' : 'disabled'}>Email me a code</button>
      <p class="small"><a href="#" data-use-password>Sign in with a password instead</a></p>
    </form>`, admin);
  wireShow();
  if (!isConfigured()) return;
  const already = await currentProfile();
  if (already && !admin) { location.replace(nextUrl(url('customer/dashboard.html'))); return; }
  const form = $('[data-login]');
  const otp = $('[data-otp]');
  const swap = (toCode) => { form.hidden = toCode; otp.hidden = !toCode; (toCode ? otp.email : form.email).value = (toCode ? form.email : otp.email).value; (toCode ? otp.email : form.email).focus(); };
  $('[data-use-code]', form)?.addEventListener('click', (e) => { e.preventDefault(); swap(true); });
  $('[data-use-password]', otp).addEventListener('click', (e) => { e.preventDefault(); swap(false); });
  const afterSignIn = async (db) => {
    const profile = await currentProfile();
    if (admin) {
      if (!profile || profile.role === 'customer') { await db.auth.signOut(); throw new Error('This account does not have staff access.'); }
      location.replace(nextUrl(url('admin/dashboard.html')));
    } else {
      await db.rpc('claim_requests'); // link earlier form submissions made with this email
      location.replace(nextUrl(url('customer/dashboard.html')));
    }
  };
  $('[data-passkey]', form)?.addEventListener('click', async (e) => {
    const btn = e.currentTarget; const status = $('[data-status]', form);
    setBusy(btn, true, 'Waiting for Face ID / fingerprint…');
    try {
      const db = await supabase();
      await signInWithPasskey(db);
      await afterSignIn(db);
    } catch (err) { showError(err, status); setBusy(btn, false); }
  });
  otp.addEventListener('submit', async (e) => {
    e.preventDefault();
    const codeField = $('[data-code-field]', otp);
    const sending = codeField.hidden;
    otp.code.required = !sending;
    if (!validate(otp)) return;
    const btn = $('button[type=submit]', otp); const status = $('[data-status]', otp);
    setBusy(btn, true, sending ? 'Sending…' : 'Signing in…');
    try {
      const db = await supabase();
      const email = otp.email.value.trim();
      if (sending) {
        const { error } = await db.auth.signInWithOtp({ email, options: { shouldCreateUser: !admin, captchaToken: await captchaToken(otp) } });
        if (error) throw new Error(/rate|many/i.test(error.message) ? 'Too many codes requested. Please wait a few minutes.' : error.message);
        codeField.hidden = false; otp.email.readOnly = true;
        status.innerHTML = notice('success', 'Check your email. ', `If ${email} can sign in, a 6-digit code is on its way. It works for 10 minutes.`);
        setBusy(btn, false); btn.textContent = 'Sign in'; otp.code.focus();
        return;
      }
      const { error } = await db.auth.verifyOtp({ email, token: otp.code.value.trim(), type: 'email' });
      if (error) throw new Error(/expired|invalid/i.test(error.message) ? 'That code is wrong or has expired. Check the email, or ask for a new code.' : error.message);
      await afterSignIn(db);
    } catch (err) { showError(err, status); setBusy(btn, false); if (!codeField.hidden) btn.textContent = 'Sign in'; }
  });
  form.addEventListener('submit', async (e) => {
    e.preventDefault();
    if (!validate(form)) return;
    const btn = $('button[type=submit]', form); const status = $('[data-status]', form);
    const mfa = $('[data-mfa-field]', form);
    setBusy(btn, true, 'Signing in…');
    try {
      const db = await supabase();
      const email = form.email.value.trim();
      if (!mfa.hidden) {
        // Second step for staff: the code emailed after the password was accepted
        const { error } = await db.auth.verifyOtp({ email, token: form.mfa_code.value.trim(), type: 'email' });
        if (error) throw new Error(/expired|invalid/i.test(error.message) ? 'That code is wrong or has expired. Sign in with your password again for a new code.' : error.message);
        await afterSignIn(db);
        return;
      }
      const { error } = await db.auth.signInWithPassword({ email, password: form.password.value, options: { captchaToken: await captchaToken(form) } });
      if (error?.code === 'mfa_required') {
        mfa.hidden = false; form.mfa_code.required = true; form.email.readOnly = true; form.password.readOnly = true;
        status.innerHTML = notice('success', 'Check your email. ', 'Password accepted. Enter the 6-digit code we just emailed you. It works for 10 minutes.');
        setBusy(btn, false); btn.textContent = 'Confirm code'; form.mfa_code.focus();
        return;
      }
      if (error) throw new Error(/invalid/i.test(error.message) ? 'Email or password is incorrect.' : /confirm/i.test(error.message) ? 'Please confirm your email address first — check your inbox.' : error.message);
      await afterSignIn(db);
    } catch (err) { showError(err, status); setBusy(btn, false); if (!mfa.hidden) btn.textContent = 'Confirm code'; }
  });
}

/* ------------------------------------------------------------- register -- */
async function register() {
  view().innerHTML = card('Create an account', 'Keep your bookings, artwork orders, commissions and invoices in one place.', `
    <form class="form" novalidate data-register>
      <div class="field"><label for="full_name">Full name</label><input id="full_name" name="full_name" required autocomplete="name" maxlength="120"></div>
      <div class="field"><label for="email">Email</label><input id="email" name="email" type="email" required autocomplete="email"></div>
      <div class="field"><label for="phone">Phone (optional, with country code)</label><input id="phone" name="phone" type="tel" autocomplete="tel"></div>
      ${pw('password', 'Password (at least 10 characters)', 'new-password')}
      ${pw('password2', 'Repeat password', 'new-password')}
      <label class="check"><input type="checkbox" name="terms" required> I accept the <a href="${url('privacy.html')}" target="_blank">privacy policy and terms</a>.</label>
      <label class="check"><input type="checkbox" name="marketing"> Send me the CRDC newsletter.</label>
      <div data-status aria-live="polite"></div>
      <button class="btn full-w" type="submit" ${isConfigured() ? '' : 'disabled'}>Create account</button>
      <p class="small">Already registered? <a href="${url('customer/login.html')}${location.search}">Sign in</a></p>
    </form>`);
  wireShow();
  const form = $('[data-register]');
  form.addEventListener('submit', async (e) => {
    e.preventDefault();
    form.password2.setCustomValidity(form.password.value === form.password2.value ? '' : 'Passwords do not match');
    if (!validate(form)) return;
    const btn = $('button[type=submit]', form); const status = $('[data-status]', form);
    setBusy(btn, true, 'Creating account…');
    try {
      const db = await supabase();
      const next = nextUrl(url('customer/dashboard.html'));
      const { data, error } = await db.auth.signUp({
        email: form.email.value.trim(), password: form.password.value,
        options: { captchaToken: await captchaToken(form), data: { full_name: form.full_name.value.trim(), phone: form.phone.value.trim() }, emailRedirectTo: new URL(url('customer/login.html') + '?next=' + encodeURIComponent(next), location.href).href },
      });
      if (error) throw new Error(error.message);
      if (data.session) {
        if (form.marketing.checked) await db.from('profiles').update({ marketing_opt_in: true }).eq('id', data.user.id);
        location.replace(next);
      } else {
        form.innerHTML = notice('success', 'Check your email. ', `We have sent a confirmation link to ${form.email.value.trim()}. Open it to activate your account, then sign in.`);
      }
    } catch (err) { showError(err, status); setBusy(btn, false); }
  });
}

/* ---------------------------------------------------------------- reset -- */
async function reset() {
  // The reset link signs the person in and lands here. The database client may already have
  // read and cleared the address (#...type=recovery), so a signed-in visitor also gets the form.
  const linkError = /error_code=|error=access_denied/.test(location.hash);
  let recovery = /type=recovery/.test(location.hash) || /type=recovery/.test(location.search);
  if (!recovery && isConfigured()) {
    try { const db = await supabase(); recovery = !!(await db.auth.getSession()).data?.session; } catch { /* stay on the request form */ }
  }
  view().innerHTML = card(recovery ? 'Choose a new password' : 'Reset your password', recovery ? '' : 'We will email you a secure link to choose a new password.', recovery ? `
    <form class="form" novalidate data-newpw>${pw('password', 'New password (at least 10 characters)', 'new-password')}${pw('password2', 'Repeat password', 'new-password')}
      <div data-status aria-live="polite"></div><button class="btn full-w" type="submit">Save password</button></form>` : `
    <form class="form" novalidate data-request>
      <div class="field"><label for="email">Email</label><input id="email" name="email" type="email" required autocomplete="email"></div>
      <div data-status aria-live="polite"></div><button class="btn full-w" type="submit" ${isConfigured() ? '' : 'disabled'}>Send reset link</button>
      <p class="small"><a href="${url('customer/login.html')}">Back to sign in</a></p></form>`);
  wireShow();
  if (linkError && !recovery) $('[data-request] [data-status]').innerHTML = notice('error', 'That link has expired or was already used. ', 'Ask for a new one below.');
  const req = $('[data-request]');
  req?.addEventListener('submit', async (e) => {
    e.preventDefault(); if (!validate(req)) return;
    const btn = $('button[type=submit]', req); setBusy(btn, true, 'Sending…');
    try {
      const db = await supabase();
      const { error } = await db.auth.resetPasswordForEmail(req.email.value.trim(), { redirectTo: new URL(url('customer/reset.html'), location.href).href, captchaToken: await captchaToken(req) });
      if (error) throw new Error(error.message);
      // Same message whether or not the address exists (no account enumeration)
      req.innerHTML = notice('success', 'Email sent. ', 'If an account exists for that address, a reset link is on its way. The link expires after one hour.');
    } catch (err) { showError(err, $('[data-status]', req)); setBusy(btn, false); }
  });
  const np = $('[data-newpw]');
  np?.addEventListener('submit', async (e) => {
    e.preventDefault();
    np.password2.setCustomValidity(np.password.value === np.password2.value ? '' : 'Passwords do not match');
    if (!validate(np)) return;
    const btn = $('button[type=submit]', np); setBusy(btn, true, 'Saving…');
    try {
      const db = await supabase();
      must(await db.auth.updateUser({ password: np.password.value }));
      const me = await currentProfile();
      const staff = me && me.role !== 'customer';
      np.innerHTML = notice('success', 'Password updated. ', 'You are signed in.') + `<p class="mt-1"><a class="btn" href="${url(staff ? 'admin/dashboard.html' : 'customer/dashboard.html')}">${staff ? 'Open the administration area' : 'Go to my account'}</a></p>`;
    } catch (err) { showError(err, $('[data-status]', np)); setBusy(btn, false); }
  });
}

export async function render(page) {
  if (page === 'customer-register') return register();
  if (page === 'customer-reset') return reset();
  return login(page === 'admin-login');
}
