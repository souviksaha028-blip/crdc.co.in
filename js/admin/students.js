// FILE #731 · Student Community: work to review, moderation, students, publishing modes · see docs/FILE-MAP.md
/* ==========================================================================
   CRDC Admin — Student Community
   - Work to review: work students sent in (publishing mode A, approval).
   - All work: everything a student has sent in or published. Drafts stay private to the student.
   - Students: accounts, age group, guardian status, publishing mode (administrator only),
     suspend / reactivate (administrator only), what is shown publicly.
   - Homepage card: each work's card in "Student Collaborations" on the homepage. The
     administrator can correct a card's design, and sets the template used for students
     under 18 (and for every work nobody designed).
   Every action is checked again on the server (api/lib/Students.php) and logged.
   ========================================================================== */
import { $, $$, esc, url, fmtDate, toast, showError, dialog, confirmDialog, safeHTML } from '../components.js';
import { invoke } from '../database.js';
import { ctx, area } from './shell.js';
import { table, panel } from './ui.js';
import { deleteAccount } from './accountdelete.js';
import { layoutEditor, previewHTML, loadCardCss } from '../studentcard.js';
import { factsHTML, filesHTML } from '../studio.js';
import { pickAndUpload } from '../editor/media.js';

const MODE_LABEL = { approval: 'Approval needed', restricted: 'Restricted' };
const api = (action, body = {}) => invoke('students', { action, ...body });
const TABS = [['review', 'Work to review'], ['work', 'All work'], ['students', 'Collaborators'], ['template', 'Homepage card template', true]];
const uploadBg = async () => { const [r] = await pickAndUpload('image/*', { section: 'students' }); return r?.url || null; };
const POST = {
  submitted: ['Waiting for approval', 'warn'], changes_requested: ['Changes requested', 'warn'], rejected: ['Not approved', 'danger'], approved: ['Approved, not published', 'success'], published: ['Published', 'success'],
  held: ['On hold', 'warn'], hidden: ['Hidden', 'danger'], archived: ['Archived', 'info'],
};
const ACCOUNT = { pending_guardian: ['Waiting for guardian', 'warn'], active: ['Active', 'success'], suspended: ['Suspended', 'danger'] };
const MODES = [['approval', 'A · Works need approval'], ['restricted', 'B · Restricted (cannot send works)']];
const pill = (map, s) => `<span class="badge ${map[s]?.[1] || 'info'}">${esc(map[s]?.[0] || s)}</span>`;
const KIND = { artwork: 'Artwork', project: 'Project', research: 'Research', writing: 'Writing', process: 'Process' };
const DECISIONS = [
  // an empty permission: the administrator only
  ['approve', 'Approve & publish', '', ['submitted', 'changes_requested', 'rejected'], 'gold'],
  ['approve_draft', 'Approve, publish later', '', ['submitted', 'changes_requested', 'rejected'], 'ghost'],
  ['publish', 'Publish', '', ['approved'], 'gold'],
  ['unpublish', 'Take off the website', '', ['published'], 'ghost'],
  ['comment', 'Comment', 'students.moderate', ['submitted', 'changes_requested', 'rejected', 'approved', 'published', 'held', 'hidden'], 'ghost'],
  ['request_changes', 'Request changes', 'students.moderate', ['submitted', 'approved', 'published'], 'ghost'],
  ['reject', 'Reject', 'students.moderate', ['submitted', 'changes_requested'], 'ghost'],
  ['hold', 'Put on hold', 'students.hide', ['published', 'submitted', 'hidden'], 'ghost'],
  ['hide', 'Hide', 'students.hide', ['published', 'held'], 'ghost'],
  ['archive', 'Archive', 'students.hide', ['published', 'hidden', 'held', 'rejected'], 'ghost'],
  ['restore', 'Restore to website', '', ['hidden', 'held', 'archived'], 'ghost'],
];
const NEEDS_NOTE = ['request_changes', 'reject', 'comment'];
const WHO = { student: 'Student collaborator', artist: 'Artist collaborator' };

async function openPost(id, reload) {
  loadCardCss();
  const r = await api('admin_post', { id });
  const p = r.post; const s = r.student;
  const own = !!p.layout;
  const acts = DECISIONS.filter(([k, , perm, from]) => (perm ? ctx.can(perm) : ctx.isAdmin()) && from.includes(p.status) && !(k === 'request_changes' && p.status === 'published' && !ctx.isAdmin()));
  const L = { create: 'Created', edit: 'Edited', submit: 'Submitted', publish: 'Published', approve_draft: 'Approved, to be published later', unpublish: 'Taken off the website', comment: 'Comment', withdraw: 'Withdrawn', approve: 'Approved and published', request_changes: 'Changes requested', reject: 'Rejected', hide: 'Hidden', hold: 'Put on hold', archive: 'Archived', restore: 'Restored', admin_edit: 'Edited by CRDC' };
  const d = panel({
    title: p.title,
    body: `<div class="draft-bar">${pill(POST, p.status)} <span class="small">${esc(p.code)} · ${esc(s.display_name)} · ${esc(WHO[s.kind])}${s.age_group ? ` · ${esc(s.age_group)}` : ''} · ${esc(MODE_LABEL[s.publish_mode] || s.publish_mode)}${s.status !== 'active' ? ' · account ' + esc(ACCOUNT[s.status]?.[0] || s.status) : ''}</span></div>
      ${p.admin_feedback ? `<p class="small"><strong>Last note from CRDC:</strong> ${esc(p.admin_feedback)}</p>` : ''}
      <h3 class="form-heading">Homepage card</h3>
      <p class="small muted">${own ? (s.age_group !== '13–17' ? 'Designed by the collaborator (or corrected by CRDC).' : 'Corrected by CRDC.') : `CRDC’s template${s.age_group === '13–17' ? ' (students under 18 always start from it)' : ''}.`}
        This is how the work appears on the homepage once it is published.</p>
      <div data-card>${previewHTML(p, r.card, s.display_name)}</div>
      ${ctx.isAdmin() ? `<div class="flex mt-1"><button type="button" class="btn small ghost" data-card-edit>Adjust the card</button>${own ? '<button type="button" class="link small" data-card-reset>Use CRDC’s template</button>' : ''}</div>` : ''}
      <h3 class="form-heading">The work</h3>
      <article class="student-work-preview">${p.cover ? `<img src="${esc(p.cover)}" alt="" style="max-width:100%;max-height:360px">` : ''}
        <p class="eyebrow mt-1">${esc([KIND[p.kind], p.discipline, p.year].filter(Boolean).join(' · '))}</p>${p.summary ? `<p class="lede">${esc(p.summary)}</p>` : ''}
        ${factsHTML(p)}<div class="prose">${safeHTML(p.body || '')}</div>
        ${(p.media || []).length ? `<div class="img-list mt-1">${p.media.map((m) => `<div class="img-item"><img src="${esc(m.src)}" alt=""><div class="small">${esc(m.caption || '')}</div></div>`).join('')}</div>` : ''}${filesHTML(p.files)}</article>
      <h3 class="form-heading">History</h3><ol class="plain small">${r.history.map((h) => `<li><strong>${esc(L[h.action] || h.action)}</strong> · <span class="muted">${esc(h.code)}</span> · ${esc(h.by)} · ${esc(fmtDate(h.at, { dateStyle: 'medium', timeStyle: 'short' }))}${h.note ? ` — ${esc(h.note)}` : ''}</li>`).join('')}</ol>`,
    extra: `${acts.map(([k, l, , , cls]) => `<button type="button" class="btn small ${cls}" data-decide="${k}">${esc(l)}</button>`).join('')}
      ${ctx.can('students.delete') ? '<button type="button" class="btn small ghost danger" data-del>Delete</button>' : ''}
      ${p.status === 'published' ? `<a class="btn small ghost" href="${url('student-work.html?slug=' + encodeURIComponent(p.slug))}" target="_blank">View ↗</a>` : ''}`,
  });
  d.addEventListener('click', async (e) => {
    const b = e.target.closest('[data-decide]');
    try {
      if (e.target.closest('[data-card-edit]')) {
        const done = await editCard(p, r, s);
        if (done) { d.close(); d.remove(); reload(); openPost(id, reload).catch(showError); }
        return;
      }
      if (e.target.closest('[data-card-reset]') && await confirmDialog('Use CRDC’s template?', 'The design made for this work is removed. The work keeps its words and pictures.', 'Use the template')) {
        await api('admin_edit_post', { id, data: { layout: null, note: 'Homepage card set back to CRDC’s template.' } });
        toast('Saved.', 'success'); d.close(); d.remove(); reload(); openPost(id, reload).catch(showError);
        return;
      }
      if (b) {
        const k = b.dataset.decide;
        const fb = await dialog({ title: DECISIONS.find((x) => x[0] === k)[1], body: `<div class="field"><label for="fb">Note to the collaborator${NEEDS_NOTE.includes(k) ? ' *' : ' (optional)'}</label><textarea id="fb" rows="3" data-fb></textarea></div><p class="small muted">They are told by email and in their dashboard.</p>`,
          actions: [{ label: 'Cancel', value: null, ghost: true }, { label: 'Confirm', collect: (x) => ({ v: $('[data-fb]', x).value.trim() }) }] });
        if (!fb) return;
        await api('moderate', { id, decision: k, feedback: fb.v || null });
        toast('Done.', 'success'); d.close(); d.remove(); reload();
      }
      if (e.target.closest('[data-del]') && await confirmDialog('Delete this work?', 'It is removed for good, from the website and from the student’s studio.', 'Delete')) {
        await api('admin_delete_post', { id }); toast('Deleted.', 'success'); d.close(); d.remove(); reload();
      }
    } catch (err) { showError(err, $('[data-sp-status]', d)); }
  });
}

/** The administrator corrects a work's homepage card. Resolves true when saved. */
function editCard(p, r, s) {
  return new Promise((resolve) => {
    let ed = null;
    const pics = [p.cover, ...(p.media || []).map((m) => m.src)];
    panel({
      title: `Homepage card — ${p.title}`,
      body: `<p class="small muted">The student is told that CRDC adjusted the card. Their words and pictures are not changed.</p><div data-ed></div>
        <div class="field mt-1"><label for="cn">Note to the student (optional)</label><input id="cn" data-note maxlength="500"></div>`,
      saveLabel: 'Save the card',
      onOpen: (d) => { ed = layoutEditor($('[data-ed]', d), { layout: r.card, template: r.template, getPost: () => p, name: s.display_name, images: () => pics, upload: uploadBg }); },
      onSave: async (d) => {
        await api('admin_edit_post', { id: p.id, data: { layout: ed.get(), note: $('[data-note]', d).value.trim() || 'Homepage card adjusted by CRDC.' } });
        toast('Card saved.', 'success'); resolve(true);
      },
    }).addEventListener('close', () => resolve(false));
  });
}

/** CRDC's card design: used for students under 18 and for every work nobody designed. */
async function templateTab(el) {
  const [{ template }, list] = await Promise.all([api('template'), api('public_list', { limit: 1 }).catch(() => ({ posts: [] }))]);
  const sample = list.posts?.[0] || { title: 'Title of the work', kind: 'artwork', discipline: 'Painting', summary: 'A short description of the work appears here.' };
  el.innerHTML = `<p class="small muted">Students under 18 always get this design. Older students start from it and can change it. Works that already have their own design keep it.
      ${list.posts?.[0] ? 'The preview shows the newest published work.' : 'The preview uses placeholder words until a work is published.'}</p>
    <div data-ed class="mt-1"></div><div class="flex mt-2"><button type="button" class="btn small" data-save>Save template</button><span class="small" data-st></span></div>`;
  const ed = layoutEditor($('[data-ed]', el), { layout: template, template, getPost: () => sample, name: sample.student?.display_name || 'Student name', images: () => [sample.cover], upload: uploadBg });
  $('[data-save]', el).onclick = async () => {
    try { await api('set_template', { layout: ed.get() }); toast('Template saved.', 'success'); } catch (err) { showError(err, $('[data-st]', el)); }
  };
}

async function workTab(el, status) {
  let filter = status || ''; let who = ''; const want = new URLSearchParams(location.search).get('person') || '';
  const draw = async () => {
    const { posts } = await api('admin_posts', { status: filter || null, who: who || null, student_id: want || null });
    el.innerHTML = `<div class="flex"><label class="small">From <select data-who><option value="">Students and artists</option>${Object.entries(WHO).map(([k, l]) => `<option value="${k}" ${who === k ? 'selected' : ''}>${l}s</option>`).join('')}</select></label>${status ? '' : `<label class="small">Status <select data-st><option value="">All</option>${Object.entries(POST).map(([k, [l]]) => `<option value="${k}" ${filter === k ? 'selected' : ''}>${esc(l)}</option>`).join('')}</select></label>`}</div>
      <div class="mt-1">${table([
        { label: 'Work', html: (p) => `${p.cover ? `<img class="tthumb" src="${esc(p.cover)}" alt="">` : ''}<button class="link strong" data-open="${esc(p.id)}">${esc(p.title)}</button><div class="small muted">${esc([p.code, KIND[p.kind], p.discipline].filter(Boolean).join(' · '))}</div>` },
        { label: 'From', html: (p) => `${esc(p.display_name)}<div class="small muted">${esc(WHO[p.who])}</div>` },
        { label: 'Status', html: (p) => pill(POST, p.status) },
        { label: 'Sent / updated', html: (p) => esc(fmtDate(p.submitted_at || p.updated_at, { dateStyle: 'medium', timeStyle: 'short' })) },
      ], posts, { empty: status ? 'Nothing is waiting for review.' : 'No work yet.' })}</div>`;
  };
  el.onclick = (e) => { const o = e.target.closest('[data-open]'); if (o) openPost(o.dataset.open, () => draw().catch(showError)).catch(showError); };
  el.onchange = (e) => { if (e.target.matches('[data-who]')) { who = e.target.value; draw().catch(showError); } if (e.target.matches('[data-st]')) { filter = e.target.value; draw().catch(showError); } };
  await draw();
}

async function studentsTab(el) {
  let q = { status: '', mode: '', q: new URLSearchParams(location.search).get('q') || '' };
  const draw = async () => {
    const { students, is_admin: admin } = await api('admin_list', q);
    el.innerHTML = `<div class="flex"><label class="small">Account <select data-q="status"><option value="">All</option>${Object.entries(ACCOUNT).map(([k, [l]]) => `<option value="${k}" ${q.status === k ? 'selected' : ''}>${esc(l)}</option>`).join('')}</select></label>
        <label class="small">Mode <select data-q="mode"><option value="">All</option>${MODES.map(([k, l]) => `<option value="${k}" ${q.mode === k ? 'selected' : ''}>${esc(l)}</option>`).join('')}</select></label>
        <input type="search" class="search-input" placeholder="Name, institution${admin ? ' or email' : ''}" data-q="q" value="${esc(q.q)}"></div>
      <div class="mt-1">${table([
        { label: 'Name', html: (s) => `<button class="link strong" data-stu="${esc(s.user_id)}">${esc(s.display_name)}</button><div class="small muted">${esc([WHO[s.kind], s.programme, s.institution].filter(Boolean).join(' · '))}</div>${admin && s.email ? `<div class="small muted">${esc(s.email)}</div>` : ''}` },
        { label: 'Age', html: (s) => esc(s.age_group ? (admin ? `${s.age} (${s.age_group})` : s.age_group) : '') },
        { label: 'Account', html: (s) => pill(ACCOUNT, s.status) },
        { label: 'Mode', html: (s) => esc(MODES.find(([k]) => k === s.publish_mode)?.[1] || s.publish_mode) },
        { label: 'Work', html: (s) => `${s.posts_published || 0} published${s.posts_submitted ? ` · <strong>${s.posts_submitted} to review</strong>` : ''}` },
      ], students, { empty: 'Nobody has opened a studio yet.' })}</div>`;
    el._students = students; el._admin = admin;
  };
  el.onchange = (e) => { const k = e.target.dataset.q; if (k) { q[k] = e.target.value; draw().catch(showError); } };
  el.onclick = (e) => { const b = e.target.closest('[data-stu]'); if (b) studentPanel(el._students.find((s) => s.user_id === b.dataset.stu), el._admin, () => draw().catch(showError)); };
  await draw();
}

function studentPanel(s, admin, reload) {
  const d = panel({
    title: s.display_name,
    body: `<div class="draft-bar">${pill(ACCOUNT, s.status)} <span class="small">Joined ${esc(fmtDate(s.created_at, { dateStyle: 'medium' }))} · terms ${esc(s.terms_version)}</span></div>
      ${s.suspended_reason ? `<p class="small"><strong>Suspended:</strong> ${esc(s.suspended_reason)}</p>` : ''}
      <dl class="specs">${[['Age group', s.age_group], admin && ['Age', s.age], admin && ['Email', s.email], admin && s.guardian_email && ['Parent / guardian', `${s.guardian_name || ''} <${s.guardian_email}>`],
        ['Institution', s.institution], ['Course', s.programme], ['City', [s.city, s.country].filter(Boolean).join(', ')], ['Disciplines', (s.disciplines || []).join(', ')]]
        .filter((x) => x && x[1]).map(([k, v]) => `<dt>${esc(k)}</dt><dd>${esc(v)}</dd>`).join('')}</dl>
      ${s.bio ? `<p class="small">${esc(s.bio)}</p>` : ''}
      ${admin ? `<h3 class="form-heading">Publishing mode</h3><div class="field"><select data-mode>${MODES.map(([k, l]) => `<option value="${k}" ${s.publish_mode === k ? 'selected' : ''}>${esc(l)}</option>`).join('')}</select>
          <span class="hint">A: each work comes to you for approval. B: they can keep work in the studio but not send it. Only the administrator publishes.</span></div>
        <h3 class="form-heading">Shown publicly</h3>
        <label class="check"><input type="checkbox" data-show="show_institution" ${s.show_institution ? 'checked' : ''}> School and course</label>
        <label class="check"><input type="checkbox" data-show="show_city" ${s.show_city ? 'checked' : ''}> City</label>
        ${s.age_group === '13–17' ? '<p class="small muted">Under 18: switch these on only with the guardian’s agreement.</p>' : ''}`
        : `<p class="small muted">Publishing mode: ${esc(MODES.find(([k]) => k === s.publish_mode)?.[1] || s.publish_mode)}. Only the administrator changes modes or suspends accounts.</p>`}`,
    extra: `${s.status === 'active' ? `<a class="btn small ghost" href="${url('student.html?slug=' + encodeURIComponent(s.slug))}" target="_blank">Public page ↗</a>` : ''}
      ${admin ? (s.status === 'suspended' ? '<button type="button" class="btn small ghost" data-react>Reactivate</button>' : '<button type="button" class="btn small ghost danger" data-susp>Suspend</button>') + '<button type="button" class="btn small ghost danger" data-delete>Delete account</button>' : ''}`,
    onSave: admin ? async (dd) => {
      const mode = $('[data-mode]', dd).value;
      if (mode !== s.publish_mode) await api('set_mode', { user_id: s.user_id, mode });
      const show = Object.fromEntries($$('[data-show]', dd).map((c) => [c.dataset.show, c.checked]));
      if (show.show_institution !== s.show_institution || show.show_city !== s.show_city) await api('admin_update_profile', { user_id: s.user_id, data: show });
      toast('Saved.', 'success'); reload();
    } : null,
  });
  d.addEventListener('click', async (e) => {
    try {
      if (e.target.closest('[data-susp]')) {
        const v = await dialog({ title: `Suspend ${s.display_name}?`, body: '<p>Their work leaves the website and they cannot change anything until you reactivate the account.</p><div class="field"><label for="rs">Reason (shown to them)</label><input id="rs" data-rs></div>',
          actions: [{ label: 'Cancel', value: null, ghost: true }, { label: 'Suspend', collect: (x) => ({ r: $('[data-rs]', x).value }) }] });
        if (!v) return;
        await api('suspend', { user_id: s.user_id, reason: v.r }); toast('Suspended.', 'success'); d.close(); d.remove(); reload();
      }
      if (e.target.closest('[data-delete]') && await deleteAccount(s.user_id)) { d.close(); d.remove(); reload(); return; }
      if (e.target.closest('[data-react]')) { await api('reactivate', { user_id: s.user_id }); toast('Reactivated.', 'success'); d.close(); d.remove(); reload(); }
    } catch (err) { showError(err, $('[data-sp-status]', d)); }
  });
}

export async function render() {
  const root = area();
  const want = new URLSearchParams(location.search).get('tab') || 'review';
  const tabs = TABS.filter(([, , adminOnly]) => !adminOnly || ctx.isAdmin());
  const tab = tabs.some(([k]) => k === want) ? want : 'review';
  root.innerHTML = `<nav class="admin-tabs" aria-label="Student and artist community">${tabs.map(([k, l]) => `<a href="?tab=${k}" data-tab="${k}" class="${k === tab ? 'is-active' : ''}">${esc(l)}</a>`).join('')}</nav>
    <p class="small muted">Student and artist collaborators own their work. Drafts stay private to them; you see what they send in. Only the administrator approves and publishes. Each work’s history is kept.</p><div data-tab-body></div>`;
  $$('[data-tab]', root).forEach((a) => { a.onclick = (e) => { e.preventDefault(); history.replaceState(null, '', `?tab=${a.dataset.tab}`); render().catch(showError); }; });
  const body = $('[data-tab-body]', root);
  if (tab === 'students') await studentsTab(body);
  else if (tab === 'template') { loadCardCss(); await templateTab(body); }
  else await workTab(body, tab === 'review' ? 'submitted' : '');
  // Opened from search: show that piece of work straight away.
  const post = new URLSearchParams(location.search).get('id');
  if (post) openPost(post, () => render().catch(showError)).catch(showError);
}
