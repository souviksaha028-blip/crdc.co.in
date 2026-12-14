// FILE #508 · Shared form builder for enquiry forms · see docs/FILE-MAP.md
/* ==========================================================================
   CRDC — Form kit
   Declarative form fields + a submit binder that stores the submission via
   submitRequest() (Supabase "requests" table, RLS + rate limit + spam guard).
   ========================================================================== */
import { $, esc, url, validate, setBusy, notice, showError, fileDrop } from './components.js';
import { submitRequest } from './database.js';
import { captchaToken } from './captcha.js';
import { isConfigured, CONFIG } from './config.js';

let uid = 0;
/**
 * Render one field. spec: { name, label, type, required, options, hint, full, placeholder, min, max, step, value, rows, accept, multiple }
 * type: text | email | tel | number | date | url | textarea | select | choice | checks | color | file | heading
 */
export function field(s) {
  const id = `f-${s.name}-${++uid}`;
  const req = s.required ? 'required' : '';
  const attrs = `id="${id}" name="${esc(s.name)}" ${req} ${s.placeholder ? `placeholder="${esc(s.placeholder)}"` : ''} ${s.min != null ? `min="${esc(s.min)}"` : ''} ${s.max != null ? `max="${esc(s.max)}"` : ''} ${s.step ? `step="${esc(s.step)}"` : ''} ${s.maxlength ? `maxlength="${s.maxlength}"` : ''} ${s.autocomplete ? `autocomplete="${s.autocomplete}"` : ''}`;
  const label = `<label for="${id}">${esc(s.label)}${s.required ? ' <span aria-hidden="true">*</span>' : ''}</label>`;
  const hint = s.hint ? `<span class="hint">${esc(s.hint)}</span>` : '';
  const wrap = (inner, extra = '') => `<div class="field ${s.full ? 'full' : ''} ${extra}">${inner}${hint}</div>`;
  const opts = (s.options || []).map((o) => (Array.isArray(o) ? o : [o, o]));
  switch (s.type) {
    case 'heading': return `<h3 class="form-heading full">${esc(s.label)}</h3>`;
    case 'textarea': return wrap(`${label}<textarea ${attrs} rows="${s.rows || 5}">${esc(s.value || '')}</textarea>`);
    case 'select': return wrap(`${label}<select ${attrs}><option value="">Select…</option>${opts.map(([v, l]) => `<option value="${esc(v)}" ${s.value === v ? 'selected' : ''}>${esc(l)}</option>`).join('')}</select>`);
    case 'choice': return `<fieldset class="field full"><legend>${esc(s.label)}${s.required ? ' *' : ''}</legend><div class="choice-grid">${opts.map(([v, l, note], i) => `
      <label class="choice"><input type="radio" name="${esc(s.name)}" value="${esc(v)}" ${s.required && i === 0 ? 'required' : ''} ${s.value === v ? 'checked' : ''}><span><strong>${esc(l)}</strong>${note ? `<small>${esc(note)}</small>` : ''}</span></label>`).join('')}</div>${hint}</fieldset>`;
    case 'checks': return `<fieldset class="field full"><legend>${esc(s.label)}</legend><div class="checks">${opts.map(([v, l]) => `<label class="check"><input type="checkbox" name="${esc(s.name)}" value="${esc(v)}"> ${esc(l)}</label>`).join('')}</div>${hint}</fieldset>`;
    case 'file': return `<div class="field full">${label}<label class="dropzone"><input type="file" id="${id}" name="${esc(s.name)}" ${s.accept ? `accept="${esc(s.accept)}"` : ''} multiple hidden>
      <span>Drop files here or <u>browse</u> — images, PDF or documents, up to ${CONFIG.MAX_UPLOAD_MB} MB each.</span></label>${hint}</div>`;
    case 'color': return wrap(`${label}<div class="color-pair"><input type="color" ${attrs} value="${esc(s.value || '#26367a')}"><output data-color-out>${esc(s.value || '#26367a')}</output></div>`);
    default: return wrap(`${label}<input type="${s.type || 'text'}" ${attrs} value="${esc(s.value || '')}">`);
  }
}

export const contactFields = (opts = {}) => [
  { name: 'name', label: 'Full name', required: true, autocomplete: 'name', maxlength: 120 },
  { name: 'email', label: 'Email', type: 'email', required: true, autocomplete: 'email' },
  ...(opts.phone === false ? [] : [{ name: 'phone', label: 'Phone (with country code)', type: 'tel', autocomplete: 'tel', required: !!opts.phoneRequired }]),
];

/** Build a form element from field specs. */
export function formHTML(fields, { submit = 'Send', note = '' } = {}) {
  return `<form class="form form-grid" novalidate>
    ${isConfigured() ? '' : notice('config', 'Preview mode', 'Forms are shown for review. They will send once the CRDC backend (Supabase) is connected — nothing is submitted in preview mode.')}
    ${fields.map(field).join('')}
    <input class="hp" tabindex="-1" autocomplete="off" name="website" aria-hidden="true">
    <label class="check full"><input type="checkbox" name="consent" required> I agree that CRDC may store these details to respond to me, as described in the <a href="${url('privacy.html')}">privacy policy</a>.</label>
    <div class="full flex between"><span class="small muted">${esc(note)}</span><button class="btn" type="submit">${esc(submit)}</button></div>
    <div class="full" data-form-status aria-live="polite"></div>
  </form>`;
}

/** Collect values: repeated names (checkboxes) become arrays. */
export function collect(form) {
  const out = {};
  for (const [k, v] of new FormData(form).entries()) {
    if (v instanceof File) continue;
    if (k in out) out[k] = [].concat(out[k], v); else out[k] = v;
  }
  form.querySelectorAll('input[type=checkbox]').forEach((c) => { if (!(c.name in out) && c.name !== 'consent') out[c.name] = []; });
  return out;
}

/**
 * Wire a generated form to submitRequest().
 * build(values) -> { subject, data } ; success: message shown after the server accepted it.
 */
export function bindRequestForm(form, kind, build, success) {
  const fileInput = $('input[type=file]', form);
  const files = fileInput ? fileDrop(fileInput) : () => [];
  form.querySelectorAll('input[type=color]').forEach((c) => c.addEventListener('input', () => { const o = c.parentElement.querySelector('output'); if (o) o.textContent = c.value; }));
  form.addEventListener('submit', async (e) => {
    e.preventDefault();
    const status = $('[data-form-status]', form);
    if (form.website?.value) return; // honeypot: silently ignore bots
    if (!validate(form)) return;
    const v = collect(form);
    const { subject, data } = build(v);
    const btn = $('button[type=submit]', form);
    setBusy(btn, true, 'Sending…');
    try {
      await submitRequest(kind, { name: v.name, email: v.email, phone: v.phone, subject, data, files: files(), captcha_token: await captchaToken(form) });
      form.reset();
      form.querySelectorAll('.file-list').forEach((l) => (l.innerHTML = ''));
      status.innerHTML = notice('success', 'Received. ', success || 'Thank you — we have received your message and sent a confirmation to your email.') +
        `<p class="small muted mt-1">Your reference number is in the confirmation email. Create an account with the same email to follow this request online.</p>`;
      status.scrollIntoView({ block: 'center', behavior: 'smooth' });
    } catch (err) { showError(err, status); }
    setBusy(btn, false);
  });
}
