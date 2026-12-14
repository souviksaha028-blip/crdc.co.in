// FILE #713 · Settings · see docs/FILE-MAP.md
/* ==========================================================================
   CRDC Admin — Settings
   Website text and structure (site details, theme colours, logo, navigation,
   footer, homepage, about, founding story, founder, fellowship, privacy),
   staff role permissions, and one-click import of the starter content.
   Editors are generated from the shape of the starter content in
   js/content.js, so every field there is editable here.
   ========================================================================== */
import { $, $$, esc, url, toast, showError, confirmDialog } from '../components.js';
import { must, saveSetting, getSetting, SEED, invoke } from '../database.js';
import { ctx, area } from './shell.js';
import { passkeysAvailable, addPasskey, listPasskeys, removePasskey } from '../passkey.js';
import { formHTML, readForm, wireForm } from './ui.js';
import { STATES, GSTIN_RE, PAN_RE, UPI_RE, stateCode } from '../hsn.js';

const PAGES = [
  ['site', 'Site & contact'], ['theme', 'Colours & logo'], ['nav', 'Navigation'], ['footer', 'Footer'],
  ['page:home', 'Homepage'], ['page:about', 'About'], ['page:story', 'Founding story'], ['page:founder', 'Founder'],
  ['page:fellowship', 'Fellowship page'], ['page:privacy', 'Privacy & terms'],
  ['tax', 'Bills: letterhead, GST, PAN & bank'], ['support', 'Support contacts (on bills)'], ['payment_details', 'Payment details (commissions & artworks)'],
];
const EXTRA = {
  'page:fellowship': { title: 'A year inside the laboratory.', status: 'The first call for applications will be announced here and in the newsletter.', body: '' },
  'page:privacy': { body: '', updated: '' },
  tax: { legal_name: '', tagline: 'Creative Research • Conservation • Innovation', subline: '', address: '', phone: '', email: '', logo: '',
    gstin: '', pan: '', udyam: '', state: '', signatory: '', signatory_title: '',
    account_name: '', bank_name: '', account_no: '', ifsc: '', branch: '', upi: '',
    terms: 'Payment due within 15 days. Thank you for supporting original art.',
    gst_quotes: false, gst_consultations: false, gst_artworks: false },
  support: { phone: '+91 7558702489', email: 'crdcoffice01@gmail.com', email_alt: 'crdcoffice01@crdc.co.in', note: '' },
  payment_details: { bank_details: '', payment_link: '', note: 'Advance payments are non-refundable once work has begun, unless agreed otherwise in writing.' },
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
  pan: '10 characters, e.g. ABCDE1234F. Printed on bills. Only staff can see this setting; clients see it only on their own bills.',
  state: 'The state you are registered in. Decides CGST + SGST (same state) or IGST (other states).',
  gst_quotes: 'New commission and artwork quotations start with “Add GST”. You can switch it off on any quotation.',
  gst_consultations: 'Consultation prices include GST; their invoices show the SAC code and the GST inside the price. Set the SAC and rate on each service in Services & pricing.',
  gst_artworks: 'Artwork prices include GST; order invoices show the HSN code and the GST inside the price. Set the HSN and rate on each artwork.',
  bank_details: 'Shown to clients when you request a commission or artwork payment. One item per line, e.g. account name, bank, account number, IFSC, UPI ID. You can still change it for each quotation.',
  payment_link: 'Optional. Used as the default payment link. Do not use the Razorpay account that is registered for consultations only.',
  email_alt: 'Second support email, printed with the phone number on every quotation, receipt and invoice.',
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
const LABELS = { legal_name: 'Legal name', gstin: 'GSTIN', pan: 'PAN', udyam: 'Udyam / MSME number', state: 'State of registration', signatory: 'Signatory name', signatory_title: 'Signatory title', account_name: 'Account holder name', bank_name: 'Bank', account_no: 'Account number', ifsc: 'IFSC', branch: 'Branch', upi: 'UPI ID', terms: 'Notes / terms on bills',
  gst_quotes: 'Add GST to new commission & artwork quotations', gst_consultations: 'Consultation invoices include GST', gst_artworks: 'Artwork order invoices include GST' };
const human = (k) => k.replace(/^data\./, '').replace(/_/g, ' ').replace(/\b\w/, (c) => c.toUpperCase());
const isImg = (k, v) => /(image|portrait|logo|cover|poster)/.test(k) || (typeof v === 'string' && /\.(jpe?g|png|webp|svg|gif)$/i.test(v));

/** Derive form fields from a sample value (recursively for lists of objects). */
function schemaFrom(sample, prefix = '') {
  return Object.entries(sample).map(([k, v]) => {
    const key = prefix + k; const label = LABELS[k] || human(k); const hint = HINTS[k];
    if (k === 'state' && !prefix) return { key, label, type: 'select', options: STATES.map(([c, n]) => [n, `${n} (${c})`]), hint };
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

const sigHTML = (v) => `<fieldset class="gst-box mt-2"><legend>Signature on bills</legend>
  <div class="flex"><img data-sig-prev src="${esc(v)}" alt="Saved signature" class="sig-prev" ${v ? '' : 'hidden'}><span class="small muted" data-sig-none ${v ? 'hidden' : ''}>No signature saved yet.</span></div>
  <div class="flex mt-1"><label class="btn small ghost">Upload signature photo<input type="file" accept="image/png,image/jpeg,image/webp" data-sig-file hidden></label><button type="button" class="btn small ghost" data-sig-clear>Remove</button></div>
  <p class="small muted">A photo or scan of your signature in dark ink on white paper. It is trimmed, the paper is made see-through, and it prints above the signatory name on new bills. Only staff can see this setting.</p></fieldset>`;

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

async function editSetting(key) {
  const sample = { ...(SEED.SETTINGS[key] ?? {}), ...(EXTRA[key] || {}) };
  if (key === 'site') delete sample.gstin; // now under GST & PAN
  const isList = Array.isArray(SEED.SETTINGS[key]);
  const current = await getSetting(key);
  const fields = isList ? [{ key: 'items', label: 'Menu items', type: 'repeater', item: 'menu item', fields: schemaFrom(Object.assign({}, ...SEED.SETTINGS[key], { children: [{ label: '', href: '', note: '' }] })) }] : schemaFrom(sample);
  const values = isList ? { items: current } : { ...sample, ...current };
  let sig = key === 'tax' ? current?.signature || '' : null;
  if (key === 'tax') fields.forEach((f) => { const t = TAX_FIELDS[f.key]; if (t) { f.label = t[0]; f.hint = t[1]; f.full = f.full || f.key === 'tagline'; } });
  $('[data-pane]').innerHTML = `<form data-setting>${formHTML(fields, values)}${sig !== null ? sigHTML(sig) : ''}
    <div class="flex between mt-2 sticky-save"><span class="small muted">${key === 'nav' ? 'Items with sub-items show as menus. Links are page file names, e.g. research.html.' : 'Changes appear on the website immediately after saving.'}</span>
    <div class="flex"><button type="button" class="btn small ghost" data-reset>Restore starter text</button><button class="btn small" type="submit">Save</button></div></div></form>`;
  const form = $('[data-setting]');
  form.onsubmit = async (e) => {
    e.preventDefault();
    try {
      const v = readForm($('[data-scope]', form), fields, {});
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
        if ((v.gst_quotes || v.gst_consultations || v.gst_artworks) && (!v.gstin || !v.state)) throw new Error('Add your GSTIN and state before switching GST on');
      }
      const value = isList ? v.items.map((it) => ({ ...it, children: it.children?.filter((c) => c.label && c.href).length ? it.children.filter((c) => c.label && c.href) : undefined, href: it.children?.some((c) => c.label) ? undefined : it.href })) : v;
      await saveSetting(key, value); toast('Saved. Reload the website to see the change.', 'success');
    } catch (err) { showError(err); }
  };
  if (sig !== null) {
    const show = () => { const im = $('[data-sig-prev]', form); im.src = sig; im.hidden = !sig; $('[data-sig-none]', form).hidden = !!sig; };
    $('[data-sig-file]', form).onchange = async (e) => {
      const f = e.target.files[0]; e.target.value = ''; if (!f) return;
      try { sig = await signatureData(f); show(); toast('Signature ready. Press Save to keep it.'); } catch (err) { showError(err); }
    };
    $('[data-sig-clear]', form).onclick = () => { sig = ''; show(); };
  }
  $('[data-reset]', form).onclick = async () => {
    if (!(await confirmDialog('Restore the starter text?', 'This replaces the saved version of this section with the original starter content.', 'Restore'))) return;
    await saveSetting(key, SEED.SETTINGS[key] ?? EXTRA[key]); editSetting(key);
  };
}

async function roles(target = $('[data-pane]')) {
  const PERMS = [['content', 'Content & pages'], ['bookings', 'Bookings & calendar'], ['requests', 'Requests & quotes'], ['shop', 'Artworks & orders'], ['pricing', 'Services & pricing'], ['education', 'Courses'], ['customers', 'Customers'], ['analytics', 'Analytics'], ['settings', 'Settings']];
  const R = ['staff', 'editor', 'manager', 'admin'];
  const rows = must(await ctx.db.from('role_permissions').select('*'));
  const has = (r, p) => rows.some((x) => x.role === r && x.perm === p);
  target.innerHTML = `<p class="muted">Default sections for each role. Used only for people who have no access chosen in the list above.</p>
    <div class="table-wrap"><table class="data"><thead><tr><th>Permission</th>${R.map((r) => `<th class="center">${r}</th>`).join('')}</tr></thead><tbody>
    ${PERMS.map(([p, l]) => `<tr><td>${l}</td>${R.map((r) => `<td class="center"><input type="checkbox" data-rp="${r}:${p}" ${has(r, p) ? 'checked' : ''} ${r === 'admin' && p === 'settings' ? 'disabled' : ''}></td>`).join('')}</tr>`).join('')}</tbody></table></div>
    <p class="mt-1"><button class="btn small" data-save-roles>Save permissions</button></p>`;
  $('[data-save-roles]').onclick = async () => {
    try {
      const want = $$('[data-rp]').filter((c) => c.checked).map((c) => { const [role, perm] = c.dataset.rp.split(':'); return { role, perm }; });
      const key = (x) => `${x.role}:${x.perm}`;
      const wantKeys = new Set(want.map(key));
      const add = want.filter((x) => !rows.some((r) => key(r) === key(x)));
      if (add.length) must(await ctx.db.from('role_permissions').insert(add));
      for (const r of rows.filter((x) => !wantKeys.has(key(x)))) must(await ctx.db.from('role_permissions').delete().eq('role', r.role).eq('perm', r.perm));
      toast('Permissions saved.', 'success');
    } catch (err) { showError(err); }
  };
}

async function importer() {
  $('[data-pane]').innerHTML = `<div class="prose"><p>Copies the starter content written for CRDC (from <code>js/content.js</code>) into the database: website text, ${SEED.ENTRIES.length} archive entries, ${SEED.ARTWORKS.length} artworks, ${SEED.SERVICE_CATEGORIES.length} consultancy categories, ${SEED.SERVICES.length} services and ${SEED.COURSES.length} courses.</p>
    <p><strong>Existing records are never overwritten</strong> — anything with the same slug is skipped. Run it once after setting up the database.</p>
    <p class="notice"><strong>Before accepting payments:</strong> the starter consultation prices are placeholders. Review every price in Services & pricing.</p></div>
    <label class="check mt-1"><input type="checkbox" data-imp-settings checked> Include website text (only sections not yet saved)</label>
    <p class="mt-1"><button class="btn" data-import>Import starter content</button></p><pre class="small" data-log></pre>`;
  $('[data-import]').onclick = async (e) => {
    const btn = e.currentTarget; btn.disabled = true; const log = $('[data-log]'); const say = (m) => { log.textContent += m + '\n'; };
    try {
      if ($('[data-imp-settings]').checked) {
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
      say('Done.'); toast('Starter content imported.', 'success');
    } catch (err) { showError(err); say('Stopped: ' + err.message); }
    btn.disabled = false;
  };
}

/* Sections an admin can hand to a staff member (same keys the server checks).
   Content also has an "own posts" level: add, edit and delete only their own posts. */
const SECTIONS = [['content', 'Content, posts & research', true], ['bookings', 'Bookings & calendar'], ['requests', 'Requests & quotes'], ['shop', 'Artworks & orders'],
  ['pricing', 'Services & pricing'], ['education', 'Courses'], ['customers', 'Customers'], ['analytics', 'Analytics'], ['settings', 'Website settings']];
const LEVELS_ALL = [['', 'No access'], ['all', 'Full access']];
const LEVELS_POSTS = [['', 'No access'], ['own', 'Own posts only (add, edit, delete their own)'], ['all', 'All posts (can edit others’ posts too)']];

const parsePerms = (str) => Object.fromEntries(String(str || '').split(',').filter(Boolean).map((t) => { const [k, l] = t.split(':'); return [k, l === 'own' ? 'own' : 'all']; }));
const accessHTML = (levels = {}) => `<div class="access-grid">${SECTIONS.map(([k, l, posts]) => `<label class="access-row"><span>${esc(l)}</span>
  <select data-level="${k}">${(posts ? LEVELS_POSTS : LEVELS_ALL).map(([v, t]) => `<option value="${v}" ${(levels[k] || '') === v ? 'selected' : ''}>${esc(t)}</option>`).join('')}</select></label>`).join('')}</div>`;
const readAccess = (root) => [...root.querySelectorAll('[data-level]')].filter((s) => s.value).map((s) => (s.value === 'own' ? `${s.dataset.level}:own` : s.dataset.level));
const personFields = (p = {}) => `<div class="grid-2">
  <div class="field"><label>Email</label><input name="email" type="email" required value="${esc(p.email || '')}" ${p.id ? 'readonly' : ''}></div>
  <div class="field"><label>Name</label><input name="full_name" value="${esc(p.full_name || '')}"></div>
  <div class="field"><label>Designation</label><input name="designation" placeholder="e.g. Conservator, Writer, Studio manager" value="${esc(p.designation || '')}"></div>
  <div class="field"><label>Type</label><select name="staff_type">${[['employee', 'Employee'], ['collaborator', 'Collaborator']].map(([v, t]) => `<option value="${v}" ${(p.staff_type || 'employee') === v ? 'selected' : ''}>${t}</option>`).join('')}</select></div></div>`;

/** Admin: add staff and collaborators by email and choose, per person, what they can work on and how much. */
async function staff() {
  const pane = $('[data-pane]');
  const draw = async () => {
    const people = must(await ctx.db.from('profiles').select('id, email, full_name, role, permissions, designation, staff_type').neq('role', 'customer').order('email'));
    const roleDefaults = must(await ctx.db.from('role_permissions').select('*'));
    const levelsOf = (p) => (p.permissions != null ? parsePerms(p.permissions) : Object.fromEntries(roleDefaults.filter((r) => r.role === p.role).map((r) => [r.perm, 'all'])));
    pane.innerHTML = `<p class="muted">Add employees and collaborators by email, then choose what each person can work on and how much. When they sign in they see only those sections, and the server refuses everything else. Administrators always have full access.</p>
      <form class="form card-lite" data-invite novalidate>
        <h3>Add a person</h3>${personFields()}
        <p class="small muted mt-1">What they can access:</p>${accessHTML()}
        <p class="mt-1"><button class="btn small" type="submit">Add and email them</button></p>
        <p class="small muted">New people get an email to choose a password. People who already have a CRDC account keep their password.</p>
      </form>
      <h3 class="mt-2">Team</h3>
      ${people.map((p) => `<form class="card-lite mt-1" data-person="${esc(p.id)}" novalidate>
        <div class="flex between"><div><strong>${esc(p.full_name || p.email)}</strong><br><span class="small muted">${esc([p.designation, p.staff_type, p.role === 'admin' ? 'administrator' : ''].filter(Boolean).join(' · ') || p.email)}</span></div>
        ${p.role === 'admin' ? '<span class="badge">Full access</span>' : '<button class="link small" type="button" data-remove>Remove access</button>'}</div>
        ${p.role === 'admin' ? '' : `<details class="mt-1"><summary>Edit details and access</summary>${personFields(p)}${accessHTML(levelsOf(p))}<p class="mt-1"><button class="btn small" type="submit">Save</button></p></details>`}
      </form>`).join('') || '<p class="muted small">Nobody yet.</p>'}
      <details class="mt-2"><summary>Default access by role (used only for people with no access chosen above)</summary><div data-role-defaults class="mt-1"></div></details>`;
    const inv = $('[data-invite]', pane);
    inv.onsubmit = async (e) => {
      e.preventDefault();
      const email = inv.email.value.trim();
      if (!inv.email.checkValidity() || !email) return toast('Enter a valid email address.', 'error');
      const permissions = readAccess(inv);
      if (!permissions.length && !(await confirmDialog('No access chosen', `${email} will be able to sign in but will see only the dashboard.`, 'Add anyway'))) return;
      const btn = $('button[type=submit]', inv); btn.disabled = true;
      try {
        const r = await invoke('staff-invite', { email, full_name: inv.full_name.value.trim(), designation: inv.designation.value.trim(), staff_type: inv.staff_type.value, permissions });
        toast(r.created ? `Added. ${email} has been emailed a link to choose a password.` : `Added. ${email} has been emailed that they now have access.`, 'success');
        await draw();
      } catch (err) { showError(err); btn.disabled = false; }
    };
    pane.querySelectorAll('[data-person]').forEach((f) => {
      f.onsubmit = async (e) => {
        e.preventDefault();
        try {
          must(await ctx.db.from('profiles').update({ permissions: readAccess(f).join(','), full_name: f.full_name.value.trim() || null, designation: f.designation.value.trim() || null, staff_type: f.staff_type.value }).eq('id', f.dataset.person));
          toast('Saved. It applies the next time they open a page.', 'success'); await draw();
        } catch (err) { showError(err); }
      };
      $('[data-remove]', f)?.addEventListener('click', async () => {
        if (!(await confirmDialog('Remove access?', 'They keep their account as a customer but can no longer open the administration area.', 'Remove'))) return;
        try { must(await ctx.db.from('profiles').update({ role: 'customer', permissions: null }).eq('id', f.dataset.person)); toast('Access removed.', 'success'); await draw(); } catch (err) { showError(err); }
      });
    });
    const defaults = $('[data-role-defaults]', pane);
    defaults.closest('details').addEventListener('toggle', () => { if (!defaults.innerHTML) roles(defaults).catch(showError); });
  };
  try { await draw(); } catch (err) { showError(err); }
}

/** Change the signed-in staff member's own password. */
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
  const tabs = [...PAGES, ...(ctx.isAdmin() ? [['__staff', 'Roles & permissions'], ['__import', 'Import starter content']] : []), ['__password', 'My password & Face ID']];
  area().innerHTML = `<div class="settings-layout"><nav class="settings-nav">${tabs.map(([k, l], i) => `<button class="${i === 0 ? 'is-active' : ''}" data-set="${esc(k)}">${esc(l)}</button>`).join('')}
    <a class="small mt-1" href="${url('index.html')}" target="_blank">Open website ↗</a></nav><div data-pane></div></div>`;
  wireForm(area());
  const show = (k) => (k === '__staff' ? staff() : k === '__roles' ? roles() : k === '__import' ? importer() : k === '__password' ? myPassword() : editSetting(k));
  area().addEventListener('click', (e) => { const b = e.target.closest('[data-set]'); if (!b) return; $$('[data-set]').forEach((x) => x.classList.toggle('is-active', x === b)); show(b.dataset.set); });
  show(tabs[0][0]);
}
