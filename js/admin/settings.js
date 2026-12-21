// FILE #713 · Settings · see docs/FILE-MAP.md
/* ==========================================================================
   CRDC Admin — Settings
   Website text and structure (site details, theme colours, logo, navigation,
   footer, homepage, about, founding story, founder, fellowship, privacy),
   and, for the administrator only: roles & permissions (roles.js), bank &
   payment details, bills, own password & Face ID, and starter content import.
   Editors are generated from the shape of the starter content in
   js/content.js, so every field there is editable here.
   ========================================================================== */
import { $, $$, esc, url, toast, showError, confirmDialog } from '../components.js';
import { must, saveSetting, getSetting, SEED, invoke } from '../database.js';
import { ctx, area } from './shell.js';
import { roles } from './roles.js';
import { passkeysAvailable, addPasskey, listPasskeys, removePasskey } from '../passkey.js';
import { formHTML, readForm, wireForm } from './ui.js';
import { STATES, GSTIN_RE, PAN_RE, UPI_RE, stateCode } from '../hsn.js';
import { drafts, review, usesDrafts, openDraft, revisionFromUrl, draftBar, draftButtons, wireDraft, historyPanel, statusPill, logVisit } from './review.js';

/* Website settings: each section has its own permission category (web_site, web_home...; see api/lib/Access.php).
   Employees and collaborators save drafts that the administrator approves; the administrator edits directly. */
const CAT = { site: 'web_site', theme: 'web_theme', nav: 'web_nav', footer: 'web_footer', 'page:home': 'web_home', 'page:about': 'web_about', 'page:story': 'web_story',
  'page:founder': 'web_founder', 'page:fellowship': 'web_fellowship', 'page:privacy': 'web_privacy', support: 'web_support', tax: 'web_bills', stats: 'web_home' };
const canSee = (k) => ctx.isAdmin() || ctx.can(`${CAT[k]}.view`) || ctx.can(`${CAT[k]}.edit`);
const PAGES = [
  ['site', 'Site & contact'], ['theme', 'Colours & logo'], ['nav', 'Navigation'], ['footer', 'Footer'],
  ['page:home', 'Homepage'], ['stats', 'Homepage statistics'], ['page:about', 'About'], ['page:story', 'Founding story'], ['page:founder', 'Founder'],
  ['page:fellowship', 'Fellowship page'], ['page:privacy', 'Privacy & terms'], ['support', 'Support contacts (on bills)'],
];
/* Administrator only: never shown to employees or collaborators, and refused by the server. */
const ADMIN_TABS = [
  ['__password', 'My password & Face ID'], ['__staff', 'Roles & permissions'],
  ['payment_details', 'Bank & payment details'], ['tax', 'Bills: letterhead, GST, PAN & bank account'],
  ['session', 'Sign-out after inactivity'], ['login_slides', 'Sign-in pages: slideshow'], ['__import', 'Import starter content'],
];
const HASH = { password: '__password', roles: '__staff', bank: 'payment_details', bills: 'tax', signout: 'session', signin: 'login_slides' };
/* Homepage statistics: the website counts these itself (api/lib/Stats.php). The administrator chooses which are shown and may add
   work done before or outside the website; "Your own number" lines show exactly what is typed. */
const STAT_SOURCES = [['artworks', 'Artworks (published)'], ['collaborators', 'Collaborators (published)'], ['students', 'Student artists (with published work)'],
  ['student_works', 'Student works published'], ['research_ongoing', 'Research projects under way'], ['research_completed', 'Research projects completed'],
  ['publications', 'Publications'], ['papers', 'Research papers'], ['classes_held', 'Classes held (from the booking calendar)'], ['courses', 'Courses and workshops'],
  ['consultations', 'Consultations completed'], ['custom', 'Your own number (typed below)']];
const statItem = (source, show = true) => ({ source, label: '', add: 0, value: '', show });
const EXTRA = {
  'page:fellowship': { title: 'A year inside the laboratory.', status: 'The first call for applications will be announced here and in the newsletter.', body: '' },
  'page:privacy': { body: '', updated: '' },
  tax: { legal_name: '', tagline: 'Creative Research • Conservation • Innovation', subline: '', address: '', phone: '', email: '', logo: '',
    gstin: '', pan: '', udyam: '', state: 'West Bengal', signatory: '', signatory_title: '',
    account_name: '', bank_name: '', account_no: '', ifsc: '', branch: '', upi: '',
    terms: 'Payment due within 15 days. Thank you for supporting original art.',
    calc_mode: 'line' },
  support: { phone: '+91 7558702489', email: 'crdcoffice01@gmail.com', email_alt: 'crdcoffice01@crdc.co.in', note: '' },
  payment_details: { bank_details: '', payment_link: '', note: 'Advance payments are non-refundable once work has begun, unless agreed otherwise in writing.' },
  session: { idle_minutes: 30, warn_seconds: 120 },
  login_slides: { interval: 7, slides: [{ image: '', section: '', title: '', text: '', alt: '' }] },
  stats: { show: true, title: 'CRDC in numbers', intro: '', items: ['artworks', 'collaborators', 'students', 'research_completed', 'publications', 'classes_held'].map((k) => statItem(k)) },
};
const HINTS = {
  expansion: 'Official expansion of “CRDC”. Leave empty until it is final — the site then shows only the acronym.',
  descriptor: 'Shown beside the logo and in the footer.', email: 'Public contact address.',
  legal_name: 'Full registered name, as on your GST certificate. Printed large at the top of every bill. Empty: the site name is used.',
  udyam: 'Udyam / MSME registration number, e.g. UDYAM-WB-00-0000000. Printed in the letterhead.',
  signatory: 'Name printed under the signature, e.g. the founder.', signatory_title: 'e.g. Founder.',
  account_name: 'Bank account printed under “Pay to” when you request a payment (unless you type other bank details for that quotation).',
  upi: 'UPI ID, e.g. name@oksbi. Bills that request a payment show a “Scan to pay” QR code for the exact amount.',
  terms: 'Notes printed on every quotation and bill.',
  gstin: '15 characters, e.g. 19ABCDE1234F1Z5. Printed on every quotation and invoice.',
  pan: '10 characters, e.g. ABCDE1234F. Printed on bills. Only the administrator can see this setting; clients see it only on their own bills.',
  state: 'The state you are registered in. Decides CGST + SGST (same state) or IGST (other states).',
  calc_mode: 'Per line: GST is worked out and rounded on each line. Per group: once for all lines that share the same GST treatment and rate (never across different rates). GST itself is set on each line, service, artwork, course and payment link, from the approved codes in GST & Invoice.',
  bank_details: 'Shown to clients when you request a commission or artwork payment. One item per line, e.g. account name, bank, account number, IFSC, UPI ID. You can still change it for each quotation.',
  payment_link: 'Optional. Used as the default payment link. Do not use the Razorpay account that is registered for consultations only.',
  email_alt: 'Second support email, printed with the phone number on every quotation, receipt and invoice.',
  idle_minutes: 'Every account (customers, students, collaborators, staff and you) is signed out on the server after this many minutes without activity. 5 to 480; 30 is recommended.',
  warn_seconds: 'How long before the end the “Are you still there?” warning appears, in seconds (30 to 300).',
  interval: 'Seconds each picture stays on the sign-in pages (4 to 20).',
  slides: 'Pictures and words shown on the left of every sign-in page. Use only approved, public pictures of CRDC, the studio, artwork and research. Empty: four pictures from the CRDC collection.',
  alt: 'A short description of the picture for people who use screen readers.',
  hero_images: 'Images for the opening slideshow (paths or uploaded URLs).', selected_projects: 'Research project slugs.',
};

/** Labels and hints that apply only on the bills (tax) page, where shared keys mean something else. */
const TAX_FIELDS = {
  tagline: ['Tagline', 'Printed under the name, e.g. Creative Research • Conservation • Innovation.'],
  subline: ['Line under the tagline', 'Small line under the tagline, e.g. Founder - (name) · since 2019.'],
  address: ['Address', 'Business address printed in the letterhead.'],
  phone: ['Phone on bills', 'Printed in the letterhead. Empty: the support phone number is used.'],
  email: ['Email on bills', 'Printed in the letterhead. Empty: the support emails are used.'],
  logo: ['Logo on bills', 'Logo at the top left of every bill. A square PNG or JPG works best. Empty: the CRDC seal.'],
};
const LABELS = { alt: 'Picture description', section: 'Part of the site (small line above the title)', idle_minutes: 'Minutes without activity', warn_seconds: 'Warning before sign-out (seconds)', interval: 'Seconds per picture', slides: 'Slides', legal_name: 'Legal name', gstin: 'GSTIN', pan: 'PAN', udyam: 'Udyam / MSME number', state: 'State of registration', signatory: 'Signatory name', signatory_title: 'Signatory title', account_name: 'Account holder name', bank_name: 'Bank', account_no: 'Account number', ifsc: 'IFSC', branch: 'Branch', upi: 'UPI ID', terms: 'Notes / terms on bills',
  calc_mode: 'How GST is worked out' };
const human = (k) => k.replace(/^data\./, '').replace(/_/g, ' ').replace(/\b\w/, (c) => c.toUpperCase());
const isImg = (k, v) => /(image|portrait|logo|cover|poster)/.test(k) || (typeof v === 'string' && /\.(jpe?g|png|webp|svg|gif)$/i.test(v));

/** Derive form fields from a sample value (recursively for lists of objects). */
function schemaFrom(sample, prefix = '') {
  return Object.entries(sample).map(([k, v]) => {
    const key = prefix + k; const label = LABELS[k] || human(k); const hint = HINTS[k];
    if (k === 'state' && !prefix) return { key, label, type: 'select', options: STATES.map(([c, n]) => [n, `${n} (${c})`]), hint };
    if (k === 'calc_mode' && !prefix) return { key, label, type: 'select', required: true, options: [['line', 'Per line'], ['total', 'Per group of lines with the same treatment and rate']], hint };
    if (Array.isArray(v)) {
      if (v.length && typeof v[0] === 'object') {
        const merged = Object.assign({}, ...v.map((x) => Object.fromEntries(Object.entries(x).filter(([, y]) => !Array.isArray(y) || y.length))));
        if (v.some((x) => Array.isArray(x.children))) merged.children = [{ label: '', href: '', note: '' }];
        return { key, label, type: 'repeater', item: label.replace(/s$/, '').toLowerCase(), fields: schemaFrom(merged), hint };
      }
      if (v.length && isImg(k, v[0])) return { key, label, type: 'images', captions: false, hint };
      return { key, label, type: 'lines', hint };
    }
    if (typeof v === 'boolean') return { key, label, type: 'checkbox', hint };
    if (typeof v === 'number') return { key, label, type: 'number', hint };
    if (typeof v === 'string' && /^#[0-9a-f]{6}$/i.test(v)) return { key, label, type: 'color', hint };
    if (k === 'cv_file' || k === 'file') return { key, label, type: 'file', full: true, hint };
    if (isImg(k, v)) return { key, label, type: 'image', full: true, hint };
    if (k === 'body' || (typeof v === 'string' && /<\/?(p|ul|ol|h\d)\b/.test(v))) return { key, label, type: 'richtext', hint };
    if (k === 'updated') return { key, label: 'Last updated', type: 'date' };
    if (k === 'address' || k === 'terms') return { key, label, type: 'textarea', full: true, rows: 3, hint };
    if (k === 'bank_details') return { key, label: 'Bank / UPI details', type: 'textarea', full: true, rows: 6, hint };
    if (typeof v === 'string' && v.length > 90) return { key, label, type: 'textarea', full: true, rows: Math.min(8, Math.ceil(v.length / 110) + 1), hint };
    if (v && typeof v === 'object') return { section: label };
    return { key, label, hint, full: k === 'title' || k === 'tagline' };
  });
}

/** Sign-in pages: open one in "Arrange" mode to drag its links to the other windows (administrator only). */
const arrangeHTML = () => `<fieldset class="gst-box mb-2"><legend>Arrange the sign-in pages</legend>
  <p class="small muted">Opens the page with its links to the other sign-in pages ready to drag. Move them where you like and press Save. On phones they stay under the sign-in box.</p>
  <div class="flex">${[['customer/login.html', 'Visitors & students'], ['collaborator/login.html', 'Artist collaborators'], ['admin/login.html', 'Staff'], ['admin/administrator.html', 'Administrator']]
    .map(([p, l]) => `<a class="btn small ghost" target="_blank" rel="noopener" href="${url(p)}?arrange=1">${l}</a>`).join('')}</div></fieldset>`;

const sigHTML = (v) => `<fieldset class="gst-box mt-2"><legend>Signature on bills</legend>
  <div class="flex"><img data-sig-prev src="${esc(v)}" alt="Saved signature" class="sig-prev" ${v ? '' : 'hidden'}><span class="small muted" data-sig-none ${v ? 'hidden' : ''}>No signature saved yet.</span></div>
  <div class="flex mt-1"><label class="btn small ghost">Upload signature photo<input type="file" accept="image/png,image/jpeg,image/webp" data-sig-file hidden></label><button type="button" class="btn small ghost" data-sig-clear>Remove</button></div>
  <p class="small muted">A photo or scan of your signature in dark ink on white paper. It is trimmed, the paper is made see-through, and it prints above the signatory name on new bills. Only the administrator can see this setting.</p></fieldset>`;

/** Signature photo → small transparent PNG (data URL), trimmed to the ink. */
async function signatureData(file) {
  if (!/^image\//.test(file.type)) throw new Error('Choose a photo (PNG or JPG) of the signature');
  const img = await new Promise((ok, bad) => { const i = new Image(); i.onload = () => ok(i); i.onerror = () => bad(new Error('Could not read that image')); i.src = URL.createObjectURL(file); });
  const s = Math.min(1, 900 / img.width, 400 / img.height);
  const c = document.createElement('canvas'); c.width = Math.round(img.width * s); c.height = Math.round(img.height * s);
  const g = c.getContext('2d'); g.drawImage(img, 0, 0, c.width, c.height); URL.revokeObjectURL(img.src);
  const d = g.getImageData(0, 0, c.width, c.height); const px = d.data;
  let x0 = c.width, y0 = c.height, x1 = -1, y1 = -1;
  for (let y = 0; y < c.height; y++) for (let x = 0; x < c.width; x++) {
    const k = (y * c.width + x) * 4; const lum = 0.299 * px[k] + 0.587 * px[k + 1] + 0.114 * px[k + 2];
    if (lum > 185) { px[k + 3] = 0; continue; } // paper → transparent
    px[k] = px[k + 1] = Math.min(px[k], 40); px[k + 2] = Math.min(px[k + 2] + 30, 90); px[k + 3] = Math.round(255 * Math.min(1, (185 - lum) / 90)); // ink → dark blue
    if (x < x0) x0 = x; if (y < y0) y0 = y; if (x > x1) x1 = x; if (y > y1) y1 = y;
  }
  if (x1 < 0) throw new Error('No signature found in that photo. Use dark ink on white paper.');
  g.putImageData(d, 0, 0);
  const pad = 6; const w = Math.min(c.width, x1 - x0 + 1 + pad * 2); const h = Math.min(c.height, y1 - y0 + 1 + pad * 2);
  const t = document.createElement('canvas'); const ts = Math.min(1, 500 / w, 160 / h);
  t.width = Math.round(w * ts); t.height = Math.round(h * ts);
  t.getContext('2d').drawImage(c, Math.max(0, x0 - pad), Math.max(0, y0 - pad), w, h, 0, 0, t.width, t.height);
  const url_ = t.toDataURL('image/png');
  if (url_.length > 200000) throw new Error('That signature image is too detailed. Crop the photo to just the signature and try again.');
  return url_;
}

async function editSetting(key, rev = null) {
  const staff = usesDrafts();
  const cat = CAT[key];
  if (staff && !rev) rev = await openDraft('site_settings', key);
  const reviewing = !staff && rev;
  const editable = !staff || (ctx.can(`${cat}.edit`) && rev?.status !== 'pending');
  const sample = { ...(SEED.SETTINGS[key] ?? {}), ...(EXTRA[key] || {}) };
  if (key === 'site') delete sample.gstin; // now under GST & PAN
  if (staff && key === 'tax') ['account_name', 'bank_name', 'account_no', 'ifsc', 'branch', 'upi'].forEach((k) => delete sample[k]);   // administrator only
  const isList = Array.isArray(SEED.SETTINGS[key]);
  const current = rev?.data ?? await getSetting(key);
  let fields = isList ? [{ key: 'items', label: 'Menu items', type: 'repeater', item: 'menu item', fields: schemaFrom(Object.assign({}, ...SEED.SETTINGS[key], { children: [{ label: '', href: '', note: '' }] })) }] : schemaFrom(sample);
  const values = isList ? { items: current } : { ...sample, ...current };
  // Without "Change images", pictures and files are shown but cannot be changed.
  if (staff && editable && !ctx.can(`${cat}.media`) && ['web_theme', 'web_home', 'web_about', 'web_story', 'web_founder', 'web_fellowship'].includes(cat)) {
    fields = fields.map((f) => (['image', 'images', 'file'].includes(f.type) ? { ...f, type: 'readonly' } : f));
  }
  let sig = key === 'tax' && !staff ? current?.signature || '' : null;
  if (key === 'tax') fields.forEach((f) => { const t = TAX_FIELDS[f.key]; if (t) { f.label = t[0]; f.hint = t[1]; f.full = f.full || f.key === 'tagline'; } });
  let counts = '';
  if (key === 'stats') {
    fields = [{ key: 'show', label: 'Show “CRDC in numbers” on the homepage', type: 'checkbox' }, { key: 'title', label: 'Heading', full: true },
      { key: 'intro', label: 'Short introduction (optional)', type: 'textarea', full: true, rows: 2 },
      { key: 'items', label: 'Numbers, in the order shown', type: 'repeater', item: 'number', fields: [
        { key: 'source', label: 'What to count', type: 'select', required: true, options: STAT_SOURCES },
        { key: 'label', label: 'Label on the website', placeholder: 'Empty: the standard label' },
        { key: 'add', label: 'Add work done outside the website', type: 'number', hint: 'For example classes held before online booking. Added to the count; 0 adds nothing.' },
        { key: 'value', label: 'Your own number', placeholder: 'e.g. 12 or 1,200+', hint: 'Only for “Your own number”. Shown exactly as typed.' },
        { key: 'show', label: 'Show', type: 'checkbox' }] }];
    const live = await invoke('stats', {}).catch(() => null);
    if (live) counts = `<div class="notice mb-2"><div><p class="mb-05"><strong>Counted from the database right now</strong> <span class="small muted">(numbers that come to 0 are not shown on the website)</span></p>
      <table class="small stat-counts"><tbody>${STAT_SOURCES.filter(([k]) => k !== 'custom').map(([k, l]) => `<tr><td>${esc(l.replace(/ \(.*\)$/, ''))}</td><td class="num"><b>${esc(live.counts?.[k] ?? 0)}</b></td></tr>`).join('')}</tbody></table></div></div>`;
  }
  const note = key === 'nav' ? 'The website menu is now built from Website → Site structure. This list is only used if the site structure cannot be loaded. ' : '';
  const buttons = staff
    ? (editable ? `<button class="btn small ghost" type="submit">Save draft</button>${draftButtons(rev)}` : rev?.status === 'pending' ? draftButtons(rev) : '')
    : reviewing ? '<button class="btn small ghost" type="submit">Save as admin draft</button><button type="button" class="btn small gold" data-approve>Approve & publish</button>'
      : '<button type="button" class="btn small ghost" data-history>History</button><button type="button" class="btn small ghost" data-reset>Restore starter text</button><button class="btn small" type="submit">Save</button>';
  $('[data-pane]').innerHTML = `${staff ? (editable || rev ? draftBar(rev) : '<div class="draft-bar"><strong>View only.</strong> Ask the administrator if you need to change this section.</div>')
      : reviewing ? `<div class="draft-bar">${statusPill(rev.status)} <span class="small">Reviewing a submission. Correct it if needed, then “Approve & publish”.</span></div>` : ''}
    ${counts}<form data-setting>${key === 'tax' && editable ? `<div class="notice small mb-1 flex between wrap-gap"><span>Have your GST registration certificate or PAN card? Fill your legal name, GSTIN, PAN, state and address from a photo of it, check them, then save.</span>
      <button type="button" class="btn small ghost" data-fill-doc>Fill from a document…</button></div>` : ''}<fieldset class="plain" ${editable ? '' : 'disabled'}>${key === 'login_slides' && !staff ? arrangeHTML() : ''}${formHTML(fields, values)}${sig !== null ? sigHTML(sig) : ''}</fieldset>
    ${buttons ? `<div class="flex between mt-2 sticky-save"><span class="small muted">${note}${staff ? 'The website changes only after the administrator approves.' : reviewing ? '' : 'Changes appear on the website immediately after saving.'}</span>
    <div class="flex">${buttons}</div></div>` : ''}<div data-sp-status></div></form>`;
  const form = $('[data-setting]');
  const collect = () => {
      const v = readForm($('[data-scope]', form), fields, staff ? structuredClone(values) : {});
      if (key === 'tax') {
        if (sig) v.signature = sig; else delete v.signature;
        v.ifsc = (v.ifsc || '').toUpperCase().replace(/\s+/g, ''); v.udyam = (v.udyam || '').toUpperCase().replace(/\s+/g, ''); v.upi = (v.upi || '').trim(); v.account_no = (v.account_no || '').replace(/\s+/g, '');
        if (v.ifsc && !/^[A-Z]{4}0[A-Z0-9]{6}$/.test(v.ifsc)) throw new Error('IFSC is not valid (11 characters, e.g. SBIN0001234)');
        if (v.account_no && !/^\d{9,18}$/.test(v.account_no)) throw new Error('Account number should be 9 to 18 digits');
        if (v.upi && !UPI_RE.test(v.upi)) throw new Error('UPI ID is not valid (e.g. name@oksbi)');
        if (v.udyam && !/^UDYAM-[A-Z]{2}-\d{2}-\d{7}$/.test(v.udyam)) throw new Error('Udyam number is not valid (e.g. UDYAM-WB-00-0000000)');
        v.gstin = (v.gstin || '').toUpperCase().replace(/\s+/g, ''); v.pan = (v.pan || '').toUpperCase().replace(/\s+/g, '');
        if (v.gstin && !GSTIN_RE.test(v.gstin)) throw new Error('GSTIN is not valid (15 characters, e.g. 19ABCDE1234F1Z5)');
        if (v.pan && !PAN_RE.test(v.pan)) throw new Error('PAN is not valid (10 characters, e.g. ABCDE1234F)');
        if (v.gstin && v.pan && v.gstin.slice(2, 12) !== v.pan) throw new Error('The PAN does not match characters 3–12 of the GSTIN');
        if (v.gstin && v.state && v.gstin.slice(0, 2) !== stateCode(v.state)) throw new Error(`The GSTIN starts with ${v.gstin.slice(0, 2)}, but ${v.state} is state code ${stateCode(v.state)}`);
        v.calc_mode = v.calc_mode === 'total' ? 'total' : 'line';
        // Older switches (GST on quotations / consultations / artworks) are replaced by a GST treatment on each item.
        delete v.gst_quotes; delete v.gst_consultations; delete v.gst_artworks;
      }
      if (key === 'stats') v.items = (v.items || []).map((it) => ({ source: it.source, label: (it.label || '').trim(), add: Math.max(0, Math.round(+it.add || 0)), value: (it.value || '').trim(), show: !!it.show }))
        .filter((it) => it.source);
      const value = isList ? v.items.map((it) => ({ ...it, children: it.children?.filter((c) => c.label && c.href).length ? it.children.filter((c) => c.label && c.href) : undefined, href: it.children?.some((c) => c.label) ? undefined : it.href })) : v;
      return value;
  };
  let saveDraft = null;
  if (staff) saveDraft = wireDraft(form, { getRev: () => rev, setRev: (r) => { rev = r; }, collect, base: { kind: 'site_settings', target_id: key }, done: () => editSetting(key) });
  form.onsubmit = async (e) => {
    e.preventDefault();
    try {
      if (staff) { rev = await saveDraft(); toast('Draft saved. Submit it when it is ready.', 'success'); return editSetting(key, rev); }
      const value = collect();
      if (reviewing) { await review('admin_draft', { id: rev.id, data: value }); toast('Saved as an administrator draft.', 'success'); return; }
      await saveSetting(key, value); toast('Saved. Reload the website to see the change.', 'success');
    } catch (err) { showError(err); }
  };
  form.addEventListener('click', async (e) => {
    try {
      if (e.target.closest('[data-fill-doc]')) {
        const { fillFromDocument } = await import('./partyfill.js');
        const v = await fillFromDocument({ title: 'Fill CRDC’s details from a document', want: ['name', 'gstin', 'pan', 'state', 'address'] });
        if (v) {
          const put = (k, val) => { const el = $(`[data-field="${k}"] input, [data-field="${k}"] textarea, [data-field="${k}"] select`, form); if (el && val) { el.value = val; el.classList.add('ocr-found'); el.dispatchEvent(new Event('input', { bubbles: true })); } };
          put('legal_name', v.name); put('gstin', v.gstin); put('pan', v.pan); put('state', v.state); put('address', v.address);
          toast('Details filled in. Check them, then press Save.', 'success');
        }
      }
      if (e.target.closest('[data-history]')) await historyPanel('site_settings', key, { title: `History — ${PAGES.find(([k]) => k === key)?.[1] || ADMIN_TABS.find(([k]) => k === key)?.[1] || key}`, onRestored: () => editSetting(key) });
      if (e.target.closest('[data-approve]')) { await review('approve', { id: rev.id, data: collect() }); toast('Approved and published.', 'success'); location.href = url('admin/approvals.html'); }
    } catch (err) { showError(err); }
  });
  if (sig !== null) {
    const show = () => { const im = $('[data-sig-prev]', form); im.src = sig; im.hidden = !sig; $('[data-sig-none]', form).hidden = !!sig; };
    $('[data-sig-file]', form).onchange = async (e) => {
      const f = e.target.files[0]; e.target.value = ''; if (!f) return;
      try { sig = await signatureData(f); show(); toast('Signature ready. Press Save to keep it.'); } catch (err) { showError(err); }
    };
    $('[data-sig-clear]', form).onclick = () => { sig = ''; show(); };
  }
  const reset = $('[data-reset]', form);
  if (reset) reset.onclick = async () => {
    if (!(await confirmDialog('Restore the starter text?', 'This replaces the saved version of this section with the original starter content.', 'Restore'))) return;
    await saveSetting(key, SEED.SETTINGS[key] ?? EXTRA[key]); editSetting(key);
  };
}

async function importer() {
  if (usesDrafts()) {
    const open = (await drafts('mine', { kind: 'import' }))[0];
    $('[data-pane]').innerHTML = `<div class="prose"><p>Copies the starter content written for CRDC into the database: website text, ${SEED.ENTRIES.length} archive entries, ${SEED.ARTWORKS.length} artworks, services and courses. Existing records are never overwritten.</p>
      <p>The administrator runs the import after approving your request.</p></div>${open ? draftBar(open) : ''}
      ${open?.status === 'pending' ? '' : `<label class="check mt-1"><input type="checkbox" data-imp-settings checked> Include website text (only sections not yet saved)</label>
      <p class="mt-1"><button class="btn gold" data-imp-req>Submit import for administrator approval</button></p>`}`;
    const b = $('[data-imp-req]');
    if (b) b.onclick = async () => {
      try {
        const r = (await drafts('save', open && open.status !== 'pending' ? { id: open.id, data: { settings: $('[data-imp-settings]').checked } } : { kind: 'import', op: 'import', data: { settings: $('[data-imp-settings]').checked } })).revision;
        await drafts('submit', { id: r.id }); toast('Sent to the administrator for approval.', 'success'); importer();
      } catch (err) { showError(err); }
    };
    return;
  }
  $('[data-pane]').innerHTML = `<div class="prose"><p>Copies the starter content written for CRDC (from <code>js/content.js</code>) into the database: website text, ${SEED.ENTRIES.length} archive entries, ${SEED.ARTWORKS.length} artworks, ${SEED.SERVICE_CATEGORIES.length} consultancy categories, ${SEED.SERVICES.length} services and ${SEED.COURSES.length} courses.</p>
    <p><strong>Existing records are never overwritten</strong> — anything with the same slug is skipped. Run it once after setting up the database.</p>
    <p class="notice"><strong>Before accepting payments:</strong> the starter consultation prices are placeholders. Review every price in Services & pricing.</p></div>
    <label class="check mt-1"><input type="checkbox" data-imp-settings checked> Include website text (only sections not yet saved)</label>
    <p class="mt-1"><button class="btn" data-import>Import starter content</button></p><pre class="small" data-log></pre>`;
  $('[data-import]').onclick = async (e) => {
    const btn = e.currentTarget; btn.disabled = true; const log = $('[data-log]'); const say = (m) => { log.textContent += m + '\n'; };
    try { await runStarterImport($('[data-imp-settings]').checked, say); toast('Starter content imported.', 'success'); } catch (err) { showError(err); say('Stopped: ' + err.message); }
    btn.disabled = false;
  };
}

/** Administrator: copy the starter content into the database (also used when approving a staff import request). */
export async function runStarterImport(includeSettings, say = () => {}) {
  if (includeSettings) {
    const existing = new Set(must(await ctx.db.from('site_settings').select('key')).map((r) => r.key));
    const add = Object.entries(SEED.SETTINGS).filter(([k]) => !existing.has(k)).map(([key, value]) => ({ key, value }));
    if (add.length) must(await ctx.db.from('site_settings').insert(add)); say(`Website text: ${add.length} section(s) added.`);
  }
  const up = async (table, rows, conflict, label) => { must(await ctx.db.from(table).upsert(rows, { onConflict: conflict, ignoreDuplicates: true })); say(`${label}: ${rows.length} checked.`); };
  await up('service_categories', SEED.SERVICE_CATEGORIES.map((c) => ({ ...c, image: c.image?.replace('-sm.jpg', '.jpg') })), 'slug', 'Consultancy categories');
  await up('services', SEED.SERVICES, 'slug', 'Services');
  await up('artworks', SEED.ARTWORKS, 'slug', 'Artworks');
  await up('courses', SEED.COURSES, 'slug', 'Courses');
  await up('entries', SEED.ENTRIES.map((x) => ({ ...x, author_id: ctx.profile.id })), 'collection,slug', 'Archive entries');
  say('Done.');
}

/** Administrator: change their own password and Face ID. (Employees and collaborators use My account.) */
function myPassword() {
  $('[data-pane]').innerHTML = `<p class="muted">Set a new password for your own account. You will still be asked for an emailed code when you sign in.</p>
    <form class="form" style="max-width:26rem" data-mypw novalidate>
      <div class="field"><label for="np1">New password (at least 10 characters)</label><input id="np1" name="password" type="password" minlength="10" required autocomplete="new-password"></div>
      <div class="field"><label for="np2">Repeat password</label><input id="np2" name="password2" type="password" minlength="10" required autocomplete="new-password"></div>
      <button class="btn small" type="submit">Save password</button></form>`;
  const f = $('[data-mypw]');
  f.onsubmit = async (e) => {
    e.preventDefault();
    if (f.password.value.length < 10) return toast('Use at least 10 characters.', 'error');
    if (f.password.value !== f.password2.value) return toast('The two passwords do not match.', 'error');
    try { must(await ctx.db.auth.updateUser({ password: f.password.value })); f.reset(); toast('Password changed.', 'success'); } catch (err) { showError(err); }
  };
  if (!passkeysAvailable()) return;
  $('[data-pane]').insertAdjacentHTML('beforeend', `<h3 class="mt-2">Face ID / fingerprint</h3>
    <p class="muted">Save a passkey on this phone or computer, then sign in with your face, fingerprint or device PIN instead of a password and emailed code. Your face or fingerprint never leaves the device.</p>
    <ul class="file-list" data-pk-list></ul>
    <p class="mt-1"><button class="btn small" data-pk-add>Add Face ID / fingerprint on this device</button></p>`);
  const fmt = (d) => (d ? new Date(d.replace(' ', 'T') + 'Z').toLocaleString() : 'never');
  const refresh = async () => {
    const keys = await listPasskeys(ctx.db);
    $('[data-pk-list]').innerHTML = keys.map((k) => `<li><span>${esc(k.name)} · added ${esc(fmt(k.created_at))} · last used ${esc(fmt(k.last_used_at))}</span> <button class="chip" data-pk-del="${esc(k.id)}">Remove</button></li>`).join('') || '<li class="muted small">No passkeys yet.</li>';
  };
  $('[data-pk-add]').onclick = async (e) => {
    const guess = /iPhone|iPad/.test(navigator.userAgent) ? 'iPhone / iPad' : /Mac/.test(navigator.userAgent) ? 'Mac' : /Android/.test(navigator.userAgent) ? 'Android phone' : /Windows/.test(navigator.userAgent) ? 'Windows PC' : 'This device';
    e.currentTarget.disabled = true;
    try { await addPasskey(ctx.db, guess); toast('Face ID / fingerprint added. Use it next time you sign in.', 'success'); await refresh(); } catch (err) { showError(err); }
    e.currentTarget.disabled = false;
  };
  $('[data-pk-list]').addEventListener('click', async (e) => {
    const b = e.target.closest('[data-pk-del]'); if (!b) return;
    if (!(await confirmDialog('Remove this passkey?', 'That device will no longer sign in with Face ID / fingerprint.', 'Remove'))) return;
    try { await removePasskey(ctx.db, b.dataset.pkDel); await refresh(); } catch (err) { showError(err); }
  });
  refresh().catch(showError);
}

export async function render() {
  const site = PAGES.filter(([k]) => canSee(k)).concat(!ctx.isAdmin() && canSee('tax') ? [['tax', 'Bills: letterhead, GST & PAN']] : [])
    .concat(!ctx.isAdmin() && ctx.can('web_import.run') ? [['__import', 'Import starter content']] : []);
  const admin = ctx.isAdmin() ? ADMIN_TABS : [];
  const btn = ([k, l]) => `<button data-set="${esc(k)}">${esc(l)}</button>`;
  area().innerHTML = `<div class="settings-layout"><nav class="settings-nav">
      ${admin.length ? `<span class="settings-group">Administrator only</span>${admin.map(btn).join('')}<span class="settings-group">Website</span>` : ''}
      ${site.map(btn).join('')}
      <a class="small mt-1" href="${url('index.html')}" target="_blank">Open website ↗</a></nav><div data-pane></div></div>`;
  wireForm(area());
  const allowed = new Set([...admin, ...site].map(([k]) => k));
  const show = (k) => {
    if (!allowed.has(k)) return;
    $$('[data-set]').forEach((x) => x.classList.toggle('is-active', x.dataset.set === k));
    if (k === '__staff') return roles($('[data-pane]'));
    if (!ctx.isAdmin()) logVisit('admin-settings:' + k, CAT[k] || (k === '__import' ? 'web_import' : 'settings'));
    if (k === '__import') return importer().catch(showError);
    if (k === '__password') return myPassword();
    return editSetting(k).catch(showError);
  };
  area().addEventListener('click', (e) => { const b = e.target.closest('[data-set]'); if (b) show(b.dataset.set); });
  // Opened from Pending approvals ("Edit before publishing") or from "My drafts".
  const fromUrl = await revisionFromUrl();
  if (fromUrl?.kind === 'site_settings' && allowed.has(fromUrl.target_id)) {
    $$('[data-set]').forEach((x) => x.classList.toggle('is-active', x.dataset.set === fromUrl.target_id));
    return editSetting(fromUrl.target_id, fromUrl).catch(showError);
  }
  const h = decodeURIComponent(location.hash.slice(1)); const fromHash = HASH[h] || (allowed.has(h) ? h : null);
  show(fromHash && allowed.has(fromHash) ? fromHash : (admin[0] || site[0])?.[0]);
  // Links in the left menu (About CRDC, Founder…) only change the #part of the address.
  window.addEventListener('hashchange', () => {
    const k = decodeURIComponent(location.hash.slice(1)); const t = HASH[k] || k;
    if (allowed.has(t)) { $$('[data-set]').forEach((x) => x.classList.toggle('is-active', x.dataset.set === t)); show(t); }
    document.querySelectorAll('.admin-side nav a').forEach((a) => { if (a.getAttribute('href')?.endsWith('settings.html' + location.hash)) a.setAttribute('aria-current', 'page'); else a.removeAttribute('aria-current'); });
  });
}
