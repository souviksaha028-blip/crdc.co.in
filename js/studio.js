// FILE #533 · MY STUDIO: student enrolment, guardian status, work in progress, submitting and history · see docs/FILE-MAP.md
/* ==========================================================================
   CRDC — MY STUDIO, shown in the collaborators' dashboard (collaborator/dashboard.html)
   For student collaborators and artist collaborators; artists have no age or guardian steps.
   1. Not a student yet: confirm the email with a code, give the date of birth,
      accept the terms, privacy policy and licence. Students aged 13 to 17 name
      a parent or guardian, who approves by email before anything is shown.
   2. The studio: works as drafts, preview, submit for approval,
      withdraw, history, and the public profile.
   The server checks every rule again (api/lib/Students.php).
   ========================================================================== */
import { $, $$, esc, url, fmtDate, toast, showError, setBusy, confirmDialog, dialog, safeHTML } from './components.js';
import { invoke, uploadFiles } from './database.js';
import { CONFIG } from './config.js';
import { layoutEditor, previewHTML, loadCardCss } from './studentcard.js';

const STATUS = {
  draft: ['Draft', 'info'], submitted: ['Waiting for approval', 'warn'], changes_requested: ['Changes requested', 'warn'], rejected: ['Not approved', 'danger'],
  approved: ['Approved, not on the website yet', 'success'], published: ['On the website', 'success'], held: ['On hold by CRDC', 'warn'], hidden: ['Hidden by CRDC', 'danger'], archived: ['Archived by CRDC', 'info'],
};
const MODE = {
  approval: 'CRDC reviews each work before it appears on the website.',
  restricted: 'You can keep work in your studio, but publishing is switched off for your account.',
};
const pill = (s) => `<span class="badge ${STATUS[s]?.[1] || 'info'}">${esc(STATUS[s]?.[0] || s)}</span>`;
const api = (action, body = {}) => invoke('students', { action, ...body });
let box; let me; let user; let hasGallery = false; let only = null; let artist = false; let changed = null;
export const statusPill = (s) => pill(s);

export async function studio(el, ctx) {
  // only: show the works with these statuses; changed: told after every change, so that numbers elsewhere stay right
  box = el; user = ctx.user; hasGallery = !!ctx.gallery; only = ctx.only || null; changed = ctx.changed || null;
  me = ctx.me || await api('me'); artist = me.kind === 'artist';
  draw();
  // From My Gallery, "Use in a new work": collaborator/dashboard.html?picture=<id>
  const pic = new URLSearchParams(location.search).get('picture');
  if (pic && !only && hasGallery && me.student && me.student.status !== 'suspended') {
    cleanAddress();
    try { const { useInWork } = await import('./mygallery.js'); const [r] = await useInWork([{ id: pic }], 'studio'); editor(null, r); } catch (err) { showError(err); }
  }
}

const cleanAddress = () => window.history.replaceState(null, '', location.pathname);
function draw() {
  if (!me.student) return enrolForm();
  const s = me.student;
  if (s.status === 'suspended') {
    box.innerHTML = `<div class="notice error"><strong>Your studio is suspended.</strong> ${esc(s.suspended_reason || '')} Contact CRDC if you have questions.</div>${worksList(true)}`;
    return;
  }
  box.innerHTML = `${s.status === 'pending_guardian' ? guardianWaiting() : ''}
    <div class="studio-head"><div><p class="eyebrow">${artist ? 'Artist' : 'Student'} studio · ${esc(s.display_name)}</p><p class="muted small mb-0">${esc(MODE[s.publish_mode] || MODE.approval)}</p></div>
      <div class="flex"><button class="btn small" data-new>New work</button>${only ? '' : '<button class="btn small ghost" data-profile>My public profile</button>'}
      ${s.status === 'active' ? `<a class="btn small ghost" href="${url('student.html?slug=' + encodeURIComponent(s.slug))}" target="_blank">View my page ↗</a>` : ''}</div></div>
    ${worksList(false)}`;
  wire();
}

function guardianWaiting() {
  const r = me.guardian_request;
  return `<div class="notice warn mb-2"><strong>Waiting for your parent or guardian.</strong> We emailed ${esc(me.student.guardian_email || 'them')}${r ? ` on ${esc(fmtDate(r.created_at, { dateStyle: 'medium' }))}` : ''}.
    ${r?.status === 'declined' ? 'They did not approve. You can send a new request.' : 'You can prepare drafts now. Nothing is shown publicly until they approve.'}
    <div class="mt-1 studio-actions" style="gap:.6rem 1.2rem;align-items:center"><button class="btn small ghost" data-resend>Send the email again</button> <button class="link small" data-change-guardian>Use another email</button></div></div>`;
}

function worksList(readOnly) {
  const posts = (me.posts || []).filter((p) => !only || only.includes(p.status));
  if (!posts.length) return `<div class="empty mt-2">Nothing here yet. ${readOnly || only ? '' : 'Start with “New work”: a painting, a project, research notes or a process.'}</div>`;
  return `<div class="studio-works mt-2">${posts.map((p) => `<article class="studio-card" data-id="${esc(p.id)}">
      <div class="frame ratio-4x5">${p.cover || p.media?.[0] ? `<img src="${esc(p.cover || p.media[0].src)}" alt="" loading="lazy">` : '<span class="studio-blank">No picture</span>'}</div>
      <div class="studio-meta"><h3>${esc(p.title)}</h3><div>${pill(p.status)} <span class="small muted">${esc(p.code || '')} · ${esc(me.kinds?.[p.kind] || p.kind)}${p.year ? ' · ' + p.year : ''}</span></div>
      ${p.admin_feedback ? `<p class="small mt-05"><strong>CRDC:</strong> ${esc(p.admin_feedback)}</p>` : ''}
      <p class="small muted mb-0">Updated ${esc(fmtDate(p.updated_at, { dateStyle: 'medium', timeStyle: 'short' }))}</p>
      ${readOnly ? '' : `<div class="studio-actions mt-05">${p.status === 'published' ? `<a class="small" href="${url('student-work.html?slug=' + encodeURIComponent(p.slug))}" target="_blank">View ↗</a>` : ''}${['held', 'hidden', 'archived'].includes(p.status) ? '' : `<button class="link small" data-edit="${esc(p.id)}">Edit</button>`}
        <button class="link small" data-preview="${esc(p.id)}">Preview</button><button class="link small" data-history="${esc(p.id)}">History</button>
        ${['submitted', 'approved', 'published'].includes(p.status) ? `<button class="link small" data-withdraw="${esc(p.id)}">Withdraw</button>` : ''}
        ${['held', 'archived'].includes(p.status) ? '' : `<button class="link small danger" data-delete="${esc(p.id)}">Delete</button>`}
</div>`}</div></article>`).join('')}</div>`;
}

function wire() {
  box.onclick = async (e) => {
    const t = e.target;
    const id = (k) => t.closest(`[data-${k}]`)?.dataset[k];
    try {
      if (t.closest('[data-new]')) return editor(null);
      if (t.closest('[data-profile]')) return profileForm();
      if (t.closest('[data-resend]')) { me = await api('resend_guardian'); toast('Sent again.', 'success'); return draw(); }
      if (t.closest('[data-change-guardian]')) {
        const v = await dialog({ title: 'Your parent or guardian', body: `<div class="field"><label for="gn">Their name</label><input id="gn" data-gn value="${esc(me.student.guardian_name || '')}"></div><div class="field"><label for="ge">Their email</label><input id="ge" type="email" data-ge></div>`,
          actions: [{ label: 'Cancel', value: null, ghost: true }, { label: 'Send', collect: (d) => ({ guardian_name: $('[data-gn]', d).value, guardian_email: $('[data-ge]', d).value }) }] });
        if (v) { me = await api('resend_guardian', v); toast('Sent.', 'success'); draw(); }
        return;
      }
      if (id('edit')) return editor(me.posts.find((p) => p.id === id('edit')));
      if (id('preview')) return preview(me.posts.find((p) => p.id === id('preview')));
      if (id('history')) return history(id('history'));
      if (id('withdraw') && await confirmDialog('Withdraw this work?', 'It goes back to your drafts and leaves the website.', 'Withdraw')) { await api('withdraw', { id: id('withdraw') }); return reload(); }
      if (id('delete') && await confirmDialog('Delete this work?', 'It is removed from your studio and the website. This cannot be undone.', 'Delete')) { await api('delete_post', { id: id('delete') }); return reload(); }
    } catch (err) { showError(err); }
  };
}
const reload = async () => { me = await api('me'); draw(); changed?.(me); };

/* -------------------------------------------------------------- enrol --- */
function enrolForm() {
  if (me.can_enrol === false) {
    box.innerHTML = me.staff ? '<div class="empty">MY STUDIO is for student collaborators and artist collaborators.</div>'
      : `<div class="empty">MY STUDIO opens after CRDC approves your Student Collaboration request. <a href="${url('customer/collaborate.html')}">Collaborate with CRDC</a></div>`;
    return;
  }
  const st = me.start || {}; const v = (k) => esc(st[k] || ''); const code = me.needs_code;
  const max = new Date(); max.setFullYear(max.getFullYear() - 13);
  box.innerHTML = `<p class="lede">Open your studio to keep your work, share it with CRDC and, when approved, show it on the CRDC website.</p>
    <form class="form form-grid mt-2" data-enrol novalidate>
      ${code ? `<h2 class="h4 full">Confirm your email</h2>
      <p class="full small muted">We send a 6-digit code to <strong>${esc(user.email)}</strong>.</p>
      <div class="field"><label for="ec">Code *</label><input id="ec" name="code" inputmode="numeric" maxlength="6" autocomplete="one-time-code" required></div>
      <div class="field"><label>&nbsp;</label><button type="button" class="btn ghost small" data-code>Send code</button></div>` : ''}
      <h2 class="h4 full mt-1">About you</h2>
      <div class="field"><label for="dn">Name to show with your work *</label><input id="dn" name="display_name" required maxlength="120" value="${v('display_name') || esc(user.user_metadata?.full_name || '')}"></div>
      ${artist ? '' : `<div class="field"><label for="bd">Date of birth *</label><input id="bd" name="birth_date" type="date" required value="${v('birth_date')}" max="${max.toISOString().slice(0, 10)}"><span class="hint">Never shown publicly. You must be 13 or older.</span></div>`}
      <div class="field"><label for="in">${artist ? 'Studio or institution' : 'School, college or institution'}</label><input id="in" name="institution" maxlength="200" value="${v('institution')}"></div>
      <div class="field"><label for="pg">${artist ? 'What you do' : 'Course or class'}</label><input id="pg" name="programme" maxlength="200" value="${v('programme')}"${artist ? ' placeholder="e.g. Painter, sculptor"' : ''}></div>
      <div class="field"><label for="ct">City</label><input id="ct" name="city" maxlength="120" value="${v('city')}"></div>
      <div class="field"><label for="co">Country</label><input id="co" name="country" maxlength="80" value="${v('country') || 'India'}"></div>
      <div class="full" data-guardian hidden><h2 class="h4 mt-1">Your parent or guardian</h2>
        <p class="small muted">You are under 18, so a parent or guardian approves your account by email first. Your school and city stay hidden from the public.</p>
        <div class="form-grid"><div class="field"><label for="gn">Their name *</label><input id="gn" name="guardian_name" maxlength="120"></div>
        <div class="field"><label for="ge">Their email *</label><input id="ge" name="guardian_email" type="email"></div></div></div>
      <h2 class="h4 full mt-1">Agreements</h2>
      <details class="full student-terms"><summary>Read the studio terms (version ${esc(me.terms_version)})</summary>
        <ol class="small">
          <li>Your studio is for your own work. Upload only pictures and text you made or have the right to share.</li>
          <li>Your work stays yours. By publishing, you let CRDC show it on its website and in its own communications, with your name, until you withdraw or delete it.</li>
          <li>CRDC reviews every work before it appears, and only CRDC’s administrator publishes it. CRDC can hide, hold or archive work, and can suspend accounts that break these terms.</li>
          <li>Be respectful: no hateful, violent, sexual or misleading content, and nothing that shares other people’s private details.</li>
          <li>Your ${artist ? '' : 'date of birth and '}email ${artist ? 'is' : 'are'} never shown.${artist ? '' : ' Students under 18 need a parent or guardian’s approval, and their school and city stay hidden.'}</li>
          <li>You can withdraw or delete your work at any time. Work CRDC is keeping on hold is removed on request after review.</li>
        </ol></details>
      <label class="check full"><input type="checkbox" name="accept_terms" required> I accept the studio terms above.</label>
      <label class="check full"><input type="checkbox" name="accept_privacy" required> I have read the <a href="${url('privacy.html')}" target="_blank">privacy policy</a>.</label>
      <label class="check full"><input type="checkbox" name="accept_licence" required> My work stays mine. I give CRDC permission to show the work I publish on its website, with my name, until I remove it.</label>
      <div class="full"><button class="btn" type="submit">Open my studio</button></div><div class="full" data-status></div>
    </form>`;
  const f = $('[data-enrol]', box);
  const age = () => { const v = f.birth_date?.value; if (!v) return null; const b = new Date(v); const n = new Date(); let a = n.getFullYear() - b.getFullYear(); if (n < new Date(n.getFullYear(), b.getMonth(), b.getDate())) a--; return a; };
  const guard = () => { const a = age(); $('[data-guardian]', f).hidden = !(a !== null && a >= 13 && a < 18); };
  if (f.birth_date) { f.birth_date.oninput = guard; guard(); }
  if (code) $('[data-code]', f).onclick = async (e) => {
    const b = e.currentTarget; setBusy(b, true, 'Sending…');
    try { await api('send_code'); toast('Code sent. Check your email.', 'success'); f.code.focus(); } catch (err) { showError(err, $('[data-status]', f)); }
    setBusy(b, false);
  };
  f.onsubmit = async (e) => {
    e.preventDefault();
    const st = $('[data-status]', f); st.innerHTML = '';
    const a = age();
    if (a !== null && a < 13) { st.innerHTML = '<div class="notice error">Students must be 13 or older to open an account.</div>'; return; }
    const d = Object.fromEntries(new FormData(f));
    const body = { ...d, accept_terms: f.accept_terms.checked, accept_privacy: f.accept_privacy.checked, accept_licence: f.accept_licence.checked };
    const btn = $('button[type=submit]', f); setBusy(btn, true, 'Opening…');
    try { me = await api('enrol', body); toast(me.student.status === 'active' ? 'Your studio is open.' : 'Almost there: we emailed your parent or guardian.', 'success'); draw(); changed?.(me); }
    catch (err) { showError(err, st); }
    setBusy(btn, false);
  };
}

/* ------------------------------------------------------------- editor --- */
const TOOLS = [['bold', 'B'], ['italic', 'I'], ['h2', 'Heading'], ['ul', '• List'], ['quote', '“ Quote'], ['link', 'Link']];
function textArea(html) {
  return `<div class="st-rt"><div class="st-tools">${TOOLS.map(([k, l]) => `<button type="button" class="btn small ghost" data-cmd="${k}">${esc(l)}</button>`).join('')}</div>
    <div class="st-area prose" contenteditable="true" data-body>${safeHTML(html || '')}</div></div>`;
}
function command(k) {
  const map = { bold: ['bold'], italic: ['italic'], h2: ['formatBlock', 'H2'], ul: ['insertUnorderedList'], quote: ['formatBlock', 'BLOCKQUOTE'] };
  if (k === 'link') { const h = prompt('Link address (https://…)'); if (h && /^https?:\/\//i.test(h)) document.execCommand('createLink', false, h); return; }
  document.execCommand(...[map[k][0], false, map[k][1]]);
}
const mediaItem = (m) => `<div class="img-item" draggable="true"><img src="${esc(m.src)}" alt=""><input type="hidden" value="${esc(m.src)}"><input class="cap" value="${esc(m.caption || '')}" placeholder="Caption" aria-label="Caption"><span class="st-order"><button type="button" class="btn small ghost" data-move="-1" aria-label="Move earlier">←</button><button type="button" class="btn small ghost" data-move="1" aria-label="Move later">→</button></span><button type="button" class="link small danger" data-rm>Remove</button></div>`;

/** Videos and PDF documents of a work. */
const size = (n) => (n >= 1048576 ? `${(n / 1048576).toFixed(1)} MB` : `${Math.max(1, Math.round((n || 0) / 1024))} KB`);
const fileItem = (x) => `<li class="st-file" data-doc="${esc(JSON.stringify({ src: x.src, name: x.name }))}"><span class="badge">${x.kind === 'pdf' ? 'PDF' : 'Video'}</span> <a href="${esc(x.src)}" target="_blank" rel="noopener">${esc(x.name)}</a> <span class="small muted">${size(x.size)}</span><input class="cap" value="${esc(x.caption || '')}" placeholder="Caption" aria-label="Caption"><button type="button" class="link small danger" data-rmfile>Remove</button></li>`;
export const filesHTML = (files) => (files || []).map((x) => (x.kind === 'video' ? `<figure class="st-video"><video controls preload="metadata" playsinline src="${esc(x.src)}"></video>${x.caption ? `<figcaption class="small muted">${esc(x.caption)}</figcaption>` : ''}</figure>`
  : `<p><a class="btn small ghost" href="${esc(x.src)}" target="_blank" rel="noopener">Open the PDF: ${esc(x.caption || x.name)}</a></p>`)).join('');
/** Medium, materials, concept and project of a work, for previews. */
export const factsHTML = (p) => { const l = [['Medium', p.medium], ['Materials and process', p.materials], ['Concept', p.concept], ['Project', p.project]].filter(([, v]) => v); return l.length ? `<dl class="st-facts">${l.map(([k, v]) => `<div><dt>${k}</dt><dd>${esc(v)}</dd></div>`).join('')}</dl>` : ''; };
const pickFiles = () => new Promise((res) => { const i = document.createElement('input'); i.type = 'file'; i.accept = 'application/pdf,video/mp4,video/webm,video/quicktime,.mov'; i.multiple = true; i.onchange = () => res([...i.files]); i.click(); });
async function uploadDocs(files) {
  const ok = files.filter((f) => /\.(pdf|mp4|webm|mov)$/i.test(f.name)); if (ok.length !== files.length) toast('Only PDF documents and MP4, WebM or MOV videos can be added here.', 'error');
  return uploadFiles(ok, { bucket: CONFIG.MEDIA_BUCKET, folder: `students/${user.id}` });
}

async function upload(files) {
  const imgs = [...files].filter((f) => /^image\/(jpeg|png|webp|gif)$/.test(f.type));
  if (imgs.length !== files.length) toast('Only JPG, PNG, WebP or GIF pictures can be added.', 'error');
  return uploadFiles(imgs, { bucket: CONFIG.MEDIA_BUCKET, folder: `students/${user.id}` });
}
const pick = () => new Promise((res) => { const i = document.createElement('input'); i.type = 'file'; i.accept = 'image/jpeg,image/png,image/webp,image/gif'; i.multiple = true; i.onchange = () => res([...i.files]); i.click(); });

/** The pictures of My Gallery as an own button beside "Choose picture", when the administrator has it switched on. */
const galBtn = (k) => (hasGallery ? ` <button type="button" class="btn small ghost" data-gal="${k}">From My Gallery</button>` : '');
const fromGallery = async (multiple) => (await import('./mygallery.js')).pickFromGallery('studio', { multiple });

function editor(p, start = null) {
  const s = me.student;
  const d = document.createElement('dialog'); d.className = 'side-panel studio-editor';
  d.innerHTML = `<form method="dialog" class="sp-form"><header class="sp-head"><h2>${p ? 'Edit work' : 'New work'}</h2><button type="button" class="icon-btn" data-close aria-label="Close">×</button></header>
    <div class="sp-body">
      ${['published', 'approved'].includes(p?.status) ? `<div class="notice warn">${p.status === 'published' ? 'Saving changes takes this work off the website until CRDC approves it again.' : 'This work is approved. Saving changes means CRDC reviews it again.'}</div>` : ''}
      <div class="form-grid">
        <div class="field full"><label for="t">Title *</label><input id="t" name="title" required maxlength="200" value="${esc(p?.title || '')}"></div>
        <div class="field"><label for="k">Kind of work</label><select id="k" name="kind">${Object.entries(me.kinds).map(([k, l]) => `<option value="${k}" ${p?.kind === k ? 'selected' : ''}>${esc(l)}</option>`).join('')}</select></div>
        <div class="field"><label for="dc">Discipline</label><input id="dc" name="discipline" maxlength="120" value="${esc(p?.discipline || '')}" placeholder="e.g. Painting"></div>
        <div class="field"><label for="md">Medium</label><input id="md" name="medium" maxlength="200" value="${esc(p?.medium || '')}" placeholder="e.g. Oil on canvas"></div>
        <div class="field"><label for="pj">Project</label><input id="pj" name="project" maxlength="500" value="${esc(p?.project || '')}" placeholder="The series or project it belongs to"></div>
        <div class="field"><label for="y">Year</label><input id="y" name="year" type="number" min="1950" max="${new Date().getFullYear() + 1}" value="${esc(p?.year ?? '')}"></div>
        <div class="field"><label for="tg">Tags</label><input id="tg" name="tags" value="${esc((p?.tags || []).join(', '))}" placeholder="pigment, landscape"></div>
        <div class="field full"><label for="sm">Short description</label><textarea id="sm" name="summary" rows="2" maxlength="500">${esc(p?.summary || '')}</textarea></div>
        <div class="field full"><label for="mt">Materials and process</label><textarea id="mt" name="materials" rows="2" maxlength="1000">${esc(p?.materials || '')}</textarea></div>
        <div class="field full"><label for="cc">Concept</label><textarea id="cc" name="concept" rows="3" maxlength="5000">${esc(p?.concept || '')}</textarea></div>
        <div class="field full"><span class="label">Cover picture</span><div class="flex"><img class="st-cover" data-cover-img src="${esc(p?.cover || '')}" alt="" ${p?.cover ? '' : 'hidden'}><input type="hidden" name="cover" value="${esc(p?.cover || '')}">
          <button type="button" class="btn small ghost" data-cover>Choose picture</button>${galBtn('cover')}${p?.cover ? '<button type="button" class="link small" data-nocover>Remove</button>' : ''}</div></div>
        <div class="field full"><span class="label">About the work</span>${textArea(p?.body)}</div>
        <div class="field full"><span class="label">More pictures</span><div class="img-list" data-media>${(p?.media || []).map(mediaItem).join('')}</div><button type="button" class="btn small ghost mt-1" data-add>Add pictures</button>${galBtn('add')}</div>
        <div class="field full"><span class="label">Videos and PDF documents</span><ul class="st-files" data-files>${(p?.files || []).map(fileItem).join('')}</ul><button type="button" class="btn small ghost" data-addfile>Add a video or PDF</button></div>
        <div class="field full"><h3 class="h4 mb-0">How it looks on the homepage</h3>
          <p class="small muted">${me.can_design ? 'Design the card shown on the CRDC homepage: the background, which side the words go and how the artwork sits. CRDC may adjust it before it is published.'
            : 'CRDC designs the homepage card for students under 18. This is how your work will look.'}</p><div data-design></div></div>
      </div></div>
    <footer class="sp-foot"><span data-st class="small"></span><button type="button" class="btn ghost small" data-close>Cancel</button><button type="button" class="btn ghost small" data-look>Preview</button><button type="button" class="btn ghost small" data-save>Save draft</button>
      ${s.publish_mode !== 'restricted' && s.status === 'active' ? `<button type="button" class="btn small" data-send>Save & submit for approval</button>` : ''}</footer></form>`;
  document.body.append(d); d.showModal();
  const f = $('form', d);
  const close = () => { d.close(); d.remove(); };
  const setCover = (src) => { f.cover.value = src; const im = $('[data-cover-img]', d); im.src = src; im.hidden = false; };
  if (start) { setCover(start.url); f.title.value = start.title || ''; }
  // The homepage card: students aged 18 and over design it; younger students see CRDC's template.
  const cardPost = () => ({ title: f.title.value, kind: f.kind.value, discipline: f.discipline.value, summary: f.summary.value, cover: f.cover.value,
    media: $$('[data-media] .img-item input[type=hidden]', d).map((i) => ({ src: i.value })) });
  const pics = () => [f.cover.value, ...$$('[data-media] .img-item input[type=hidden]', d).map((i) => i.value)];
  let designer = null;
  const dbox = $('[data-design]', d);
  if (me.can_design) {
    designer = layoutEditor(dbox, { layout: p?.layout, template: me.template, getPost: cardPost, name: s.display_name, images: pics,
      upload: async () => { const [r] = await upload((await pick()).slice(0, 1)); return r?.url || null; } });
  } else {
    const show = () => { dbox.innerHTML = previewHTML(cardPost(), p?.layout || me.template, s.display_name); };
    show(); designer = { refresh: show };
  }
  f.addEventListener('input', () => designer.refresh());
  const collect = () => ({
    title: f.title.value, kind: f.kind.value, discipline: f.discipline.value, year: f.year.value || null, tags: f.tags.value.split(',').map((x) => x.trim()).filter(Boolean),
    summary: f.summary.value, cover: f.cover.value || null, body: $('[data-body]', d).innerHTML,
    media: $$('[data-media] .img-item', d).map((it) => ({ src: $('input[type=hidden]', it).value, caption: $('.cap', it).value })),
    medium: f.medium.value, materials: f.materials.value, concept: f.concept.value, project: f.project.value,
    files: $$('.st-file', d).map((x) => ({ ...JSON.parse(x.dataset.doc), caption: $('.cap', x).value })),
    ...(me.can_design ? { layout: designer.get() } : {}),
  });
  const save = async (send) => {
    const st = $('[data-st]', d);
    if (!f.title.value.trim()) { st.textContent = 'Give the work a title.'; f.title.focus(); return; }
    try {
      const r = await api('save_post', { id: p?.id || '', data: collect() });
      p = r.post;
      if (send) await api('submit', { id: p.id });
      toast(send ? 'Sent to CRDC for approval.' : (r.note || 'Draft saved.'), 'success');
      close(); await reload();
    } catch (err) { showError(err, st); }
  };
  d.addEventListener('click', async (e) => {
    const t = e.target;
    if (t.closest('[data-close]')) return close();
    const c = t.closest('[data-cmd]'); if (c) { e.preventDefault(); $('[data-body]', d).focus(); return command(c.dataset.cmd); }
    if (t.closest('[data-rm]')) { t.closest('.img-item').remove(); return designer.refresh(); }
    if (t.closest('[data-rmfile]')) return t.closest('.st-file').remove();
    const mv = t.closest('[data-move]');   // the order of the pictures, also by touch
    if (mv) { const it = mv.closest('.img-item'); if (mv.dataset.move === '1') it.nextElementSibling?.after(it); else it.previousElementSibling?.before(it); mv.focus(); return designer.refresh(); }
    if (t.closest('[data-look]')) { const c = collect(); return preview({ ...c, files: $$('.st-file', d).map((x) => ({ ...JSON.parse(x.dataset.doc), caption: $('.cap', x).value, kind: /\.pdf$/i.test(JSON.parse(x.dataset.doc).src) ? 'pdf' : 'video' })) }); }
    if (t.closest('[data-nocover]')) { f.cover.value = ''; $('[data-cover-img]', d).hidden = true; designer.refresh(); return; }
    try {
      if (t.closest('[data-cover]')) { const [r] = await upload((await pick()).slice(0, 1)); if (r) { setCover(r.url); designer.refresh(); } }
      if (t.closest('[data-gal=cover]')) { const [r] = await fromGallery(false); if (r) { setCover(r.url); designer.refresh(); } }
      if (t.closest('[data-gal=add]')) { const rs = await fromGallery(true); $('[data-media]', d).insertAdjacentHTML('beforeend', rs.map((r) => mediaItem({ src: r.url, caption: r.caption })).join('')); designer.refresh(); }
      if (t.closest('[data-add]')) { const rs = await upload(await pick()); $('[data-media]', d).insertAdjacentHTML('beforeend', rs.map((r) => mediaItem({ src: r.url })).join('')); designer.refresh(); }
      if (t.closest('[data-addfile]')) { const rs = await uploadDocs(await pickFiles()); $('[data-files]', d).insertAdjacentHTML('beforeend', rs.map((r) => fileItem({ src: r.url, name: r.name, size: r.size, kind: /\.pdf$/i.test(r.name) ? 'pdf' : 'video' })).join('')); }
      if (t.closest('[data-save]')) await save(false);
      if (t.closest('[data-send]')) await save(true);
    } catch (err) { showError(err, $('[data-st]', d)); }
  });
  d.addEventListener('cancel', () => d.remove());
  // Drag to reorder pictures
  let drag = null;
  $('[data-media]', d).addEventListener('dragstart', (e) => { drag = e.target.closest('.img-item'); });
  $('[data-media]', d).addEventListener('dragover', (e) => { e.preventDefault(); const over = e.target.closest('.img-item'); if (drag && over && over !== drag) over.before(drag); });
}

function preview(p) {
  loadCardCss();
  dialog({ title: 'Preview', body: `<p class="eyebrow">On the homepage</p>${previewHTML(p, p.layout || me.template, me.student.display_name)}<p class="eyebrow mt-2">On its own page</p><article class="student-work-preview">${p.cover ? `<img src="${esc(p.cover)}" alt="" style="max-width:100%">` : ''}<h2>${esc(p.title)}</h2>
    <p class="muted">${esc([me.student.display_name, me.kinds[p.kind], p.discipline, p.year].filter(Boolean).join(' · '))}</p>${p.summary ? `<p class="lede">${esc(p.summary)}</p>` : ''}
    ${factsHTML(p)}<div class="prose">${safeHTML(p.body || '')}</div>${(p.media || []).map((m) => `<figure><img src="${esc(m.src)}" alt="" style="max-width:100%">${m.caption ? `<figcaption class="small muted">${esc(m.caption)}</figcaption>` : ''}</figure>`).join('')}${filesHTML(p.files)}</article>`,
  actions: [{ label: 'Close', value: null }] });
}

async function history(id) {
  const { history: h } = await api('history', { id });
  const L = { create: 'Created', edit: 'Edited', submit: 'Submitted', publish: 'Published', approve_draft: 'Approved, to be published later', unpublish: 'Taken off the website for now', comment: 'Comment from CRDC', withdraw: 'Withdrawn', approve: 'Approved and published', request_changes: 'Changes requested', reject: 'Not approved', hide: 'Hidden', hold: 'Put on hold', archive: 'Archived', restore: 'Restored', admin_edit: 'Edited by CRDC' };
  dialog({ title: 'History', body: `<ol class="plain studio-history">${h.map((x) => `<li><strong>${esc(L[x.action] || x.action)}</strong> · ${esc(x.by)} · <span class="muted">${esc(fmtDate(x.at, { dateStyle: 'medium', timeStyle: 'short' }))}</span>${x.note ? `<div class="small">${esc(x.note)}</div>` : ''}<div class="small muted">“${esc(x.data?.title || '')}”</div></li>`).join('')}</ol>`,
    actions: [{ label: 'Close', value: null }] });
}

/* ------------------------------------------------------------ profile --- */
export async function openProfile(m, done) { me = m; artist = m.kind === 'artist'; await profileForm(); done(me); }
function profileForm() {
  const s = me.student;
  return dialog({ title: 'My public profile', body: `<form class="form" data-pf>
      <div class="field"><label for="pn">Name shown with your work</label><input id="pn" name="display_name" value="${esc(s.display_name)}" maxlength="120"></div>
      <div class="field"><label for="pb">About you</label><textarea id="pb" name="bio" rows="4" maxlength="2000">${esc(s.bio || '')}</textarea></div>
      <div class="field"><label for="pd">Disciplines (comma separated)</label><input id="pd" name="disciplines" value="${esc((s.disciplines || []).join(', '))}"></div>
      <div class="field"><label for="pi">${artist ? 'Studio or institution' : 'School, college or institution'}</label><input id="pi" name="institution" value="${esc(s.institution || '')}"></div>
      <div class="field"><label for="pp">${artist ? 'What you do' : 'Course or class'}</label><input id="pp" name="programme" value="${esc(s.programme || '')}"></div>
      <div class="field"><label for="pc">City</label><input id="pc" name="city" value="${esc(s.city || '')}"></div>
      <label class="check"><input type="checkbox" name="show_institution" ${s.show_institution ? 'checked' : ''} ${s.minor && !s.show_institution ? 'disabled' : ''}> Show ${artist ? 'these two' : 'my school and course'} publicly</label>
      <label class="check"><input type="checkbox" name="show_city" ${s.show_city ? 'checked' : ''} ${s.minor && !s.show_city ? 'disabled' : ''}> Show my city publicly</label>
      ${s.minor ? '<p class="small muted">Students under 18 keep these private. CRDC can change it with your guardian’s agreement.</p>' : ''}
      <div class="field"><label for="pl">Website or portfolio</label><input id="pl" name="link" value="${esc(s.links?.[0]?.url || '')}" placeholder="https://"></div>
    </form>`,
  actions: [{ label: 'Cancel', value: null, ghost: true }, { label: 'Save', collect: (d) => { const f = $('[data-pf]', d); return {
    display_name: f.display_name.value, bio: f.bio.value, institution: f.institution.value, programme: f.programme.value, city: f.city.value,
    disciplines: f.disciplines.value.split(',').map((x) => x.trim()).filter(Boolean), links: f.link.value ? [{ label: 'Portfolio', url: f.link.value }] : [],
    ...(f.show_institution.disabled ? {} : { show_institution: f.show_institution.checked }), ...(f.show_city.disabled ? {} : { show_city: f.show_city.checked }) }; } }] })
    .then(async (v) => { if (!v) return; try { me = await api('update_profile', v); toast('Profile saved.', 'success'); if (box?.isConnected) draw(); changed?.(me); } catch (err) { showError(err); } });
}
