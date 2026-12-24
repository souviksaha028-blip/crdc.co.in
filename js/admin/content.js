// FILE #704 · Content + Research editor · see docs/FILE-MAP.md
/* ==========================================================================
   CRDC Admin — Content (research, concepts, gallery, publications,
   exhibitions, timeline, encyclopedia, library, FAQs, interviews)
   Every collection lives in the "entries" table. Status: draft → scheduled
   (publishes automatically at "Publish at") → published → archived.
   ========================================================================== */
import { $, $$, esc, url, fmtDate, statusBadge, confirmDialog, toast, showError } from '../components.js';
import { must, SEED, invoke } from '../database.js';
import { ctx, area, setActions } from './shell.js';
import { formHTML, readForm, table, panel, slugify } from './ui.js';
import { drafts, review, usesDrafts, openDraft, revisionFromUrl, draftBar, draftButtons, wireDraft, requestDelete, historyPanel, statusPill } from './review.js';

const EVIDENCE = [['observation', 'Experimental observation'], ['hypothesis', 'Hypothesis'], ['conclusion', 'Verified conclusion']];

export const COLLECTIONS = {
  research: { label: 'Research projects', view: (e) => `research-project.html?slug=${e.slug}`, fields: [
    { key: 'category', label: 'Field', placeholder: 'e.g. Optics & perception' }, { key: 'data.stage', label: 'Stage', type: 'select', options: ['Proposed', 'Ongoing', 'Paused', 'Completed', 'Published'] },
    { key: 'data.started', label: 'Started (year)' }, { key: 'tags', label: 'Tags', type: 'tags' },
    { key: 'summary', label: 'Abstract', type: 'textarea', rows: 4, full: true }, { key: 'cover', label: 'Cover image', type: 'image', full: true },
    { key: 'data.questions', label: 'Research questions', type: 'lines' },
    { key: 'data.background', label: 'Background', type: 'richtext' }, { key: 'data.methodology', label: 'Methodology', type: 'richtext' },
    { key: 'data.materials', label: 'Materials', type: 'lines' },
    { key: 'data.experiments', label: 'Experiments', type: 'repeater', item: 'experiment', fields: [{ key: 'title', label: 'Title' }, { key: 'date', label: 'Date', type: 'date' }, { key: 'body', label: 'Notes', type: 'textarea', full: true }] },
    { section: 'Findings — always label the nature of each finding' },
    { key: 'data.findings', label: 'Findings', type: 'repeater', item: 'finding', fields: [{ key: 'kind', label: 'Nature', type: 'select', options: EVIDENCE, required: true }, { key: 'text', label: 'Finding', type: 'textarea', full: true }] },
    { key: 'data.results', label: 'Results', type: 'richtext' }, { key: 'data.future', label: 'Future research', type: 'richtext' },
    { key: 'data.references', label: 'References', type: 'lines' },
    { section: 'Documentation' },
    { key: 'gallery', label: 'Photographs', type: 'images' }, { key: 'data.diagrams', label: 'Diagrams', type: 'images' },
    { key: 'data.video', label: 'Video file URL', type: 'file' }, { key: 'data.poster', label: 'Video poster', type: 'image' }] },
  concepts: { label: 'Concepts', view: (e) => `concept.html?slug=${e.slug}`, fields: [
    { key: 'subtitle', label: 'One-line idea', full: true }, { key: 'summary', label: 'Summary', type: 'textarea', rows: 2, full: true },
    { key: 'cover', label: 'Image', type: 'image', full: true }, { key: 'body', label: 'Text', type: 'richtext' }, { key: 'gallery', label: 'Images', type: 'images' }, { key: 'tags', label: 'Tags', type: 'tags' }] },
  gallery: { label: 'Gallery', view: () => 'gallery.html', fields: [
    { key: 'category', label: 'Category', type: 'select', options: SEED.GALLERY_CATEGORIES, required: true }, { key: 'cover', label: 'Image', type: 'image', full: true, required: true },
    { key: 'summary', label: 'Caption', type: 'textarea', rows: 2, full: true }, { key: 'tags', label: 'Tags', type: 'tags' }] },
  publications: { label: 'Publications', view: (e) => `publications.html#${e.slug}`, fields: [
    { key: 'subtitle', label: 'Subtitle' }, { key: 'category', label: 'Type', type: 'select', options: ['Catalogue', 'Paper', 'Essay', 'Book', 'Report'] },
    { key: 'data.year', label: 'Year' }, { key: 'data.publisher', label: 'Publisher' }, { key: 'data.isbn', label: 'ISBN / DOI' },
    { key: 'data.file', label: 'PDF / document', type: 'file' }, { key: 'cover', label: 'Cover', type: 'image' },
    { key: 'summary', label: 'Summary', type: 'textarea', full: true }, { key: 'body', label: 'Description', type: 'richtext' }] },
  exhibitions: { label: 'Exhibitions', view: (e) => `exhibitions.html#${e.slug}`, fields: [
    { key: 'data.date', label: 'Opening date', type: 'date' }, { key: 'data.end_date', label: 'Closing date', type: 'date' },
    { key: 'data.type', label: 'Type', type: 'select', options: ['Solo exhibition', 'Group exhibition', 'Annual exhibition', 'Workshop', 'Camp', 'Fair', 'Online'] },
    { key: 'data.venue', label: 'Venue' }, { key: 'data.location', label: 'Location (city, country)' },
    { key: 'cover', label: 'Main image', type: 'image', full: true },
    { key: 'summary', label: 'Summary', type: 'textarea', full: true }, { key: 'body', label: 'Description', type: 'richtext' },
    { key: 'data.artists', label: 'Participating artists', type: 'lines', hint: 'One name per line.' },
    { key: 'data.history', label: 'Exhibition history', type: 'richtext', hint: 'Earlier showings, travel, press, catalogue — anything that belongs to the record.' },
    { key: 'gallery', label: 'Images and installation views', type: 'images' }] },
  commissions: { label: 'Commission Portfolio', view: (e) => `commissions.html?p=${e.slug}#portfolio`, fields: [
    { section: 'Public portfolio: never put the client’s name, contact details or price here unless they agreed to it.' },
    { key: 'category', label: 'Kind of work', type: 'select', options: ['Portrait', 'Painting', 'Marble relief', 'Sculpture', 'Installation', 'Mural', 'Other'] },
    { key: 'data.year', label: 'Year' }, { key: 'data.medium', label: 'Medium' }, { key: 'data.size', label: 'Size' },
    { key: 'data.credit', label: 'Credit', placeholder: 'e.g. Private collection, Kolkata', full: true },
    { key: 'summary', label: 'Public description', type: 'textarea', rows: 2, full: true },
    { key: 'cover', label: 'Main picture of the finished work', type: 'image', full: true }, { key: 'body', label: 'About the project', type: 'richtext' },
    { key: 'gallery', label: 'More pictures of the finished work', type: 'images' }] },
  timeline: { label: 'Timeline', view: () => 'timeline.html', fields: [
    { key: 'data.year', label: 'Year', required: true }, { key: 'summary', label: 'Summary', type: 'textarea', full: true }, { key: 'body', label: 'More', type: 'richtext' }] },
  encyclopedia: { label: 'Encyclopedia', view: (e) => `encyclopedia.html#${e.slug}`, fields: [
    { key: 'category', label: 'Category', placeholder: 'e.g. Earth pigment' }, { key: 'data.color', label: 'Swatch colour', type: 'color' },
    { key: 'data.composition', label: 'Composition / formula' }, { key: 'data.lightfastness', label: 'Lightfastness' }, { key: 'data.sources', label: 'Sources', full: true },
    { key: 'summary', label: 'Summary', type: 'textarea', full: true }, { key: 'body', label: 'Entry', type: 'richtext' }] },
  library: { label: 'Library', view: (e) => `library.html#${e.slug}`, fields: [
    { key: 'subtitle', label: 'Author, year' }, { key: 'data.kind', label: 'Kind', type: 'select', options: ['Book', 'Paper', 'Article', 'Note', 'Video', 'Website', 'Dataset'] },
    { key: 'category', label: 'Subject' }, { key: 'data.url', label: 'Link', type: 'url' }, { key: 'data.file', label: 'Document', type: 'file' },
    { key: 'summary', label: 'Annotation', type: 'textarea', full: true }] },
  faqs: { label: 'FAQs', view: () => 'faq.html', fields: [
    { key: 'category', label: 'Group', type: 'select', options: ['Consultancy', 'Payments', 'Artworks', 'Commissions', 'Materials', 'Education', 'Research', 'General'] }, { key: 'body', label: 'Answer', type: 'richtext' }] },
  interviews: { label: 'Interviews', view: (e) => `interviews.html#${e.slug}`, fields: [
    { key: 'subtitle', label: 'Interviewee / with', full: true }, { key: 'summary', label: 'Summary', type: 'textarea', full: true }, { key: 'cover', label: 'Image', type: 'image' },
    { key: 'data.video', label: 'Video (YouTube/Vimeo/file URL)', type: 'url' }, { key: 'body', label: 'Transcript / text', type: 'richtext' }] },
  // Custom Material Development catalogue (addendum section 7): published entries appear on the public
  // Custom Material Development page (materials.html), in their Order; Archived ones are kept but not shown.
  material_list: { label: 'Material Catalogue', view: (e) => `materials.html#${e.slug}`, fields: [
    { key: 'category', label: 'Category', placeholder: 'e.g. Natural pigment, Marble colouring, Ground' }, { key: 'summary', label: 'Short description', type: 'textarea', rows: 2, full: true },
    { key: 'cover', label: 'Main photograph', type: 'image', full: true }, { key: 'gallery', label: 'More photographs', type: 'images' },
    { key: 'data.videos', label: 'Videos', type: 'repeater', item: 'video', fields: [{ key: 'title', label: 'Caption' }, { key: 'url', label: 'Video', type: 'video' }] },
    { key: 'body', label: 'Description', type: 'richtext' },
    { key: 'data.materials_used', label: 'Materials used', type: 'lines', hint: 'One per line, e.g. "Lazurite from Badakhshan" or "Casein binder".' },
    { key: 'data.technique', label: 'Technique / process developed', type: 'richtext' },
    { key: 'data.applications', label: 'Applications and possible uses', type: 'lines', hint: 'One use per line.' },
    { key: 'data.specifications', label: 'Specifications', type: 'lines', hint: 'One per line, e.g. "Binder: casein" or "Drying time: 24 hours".' },
    { key: 'data.developed_for', label: 'Developed for (artist or project)', hint: 'Leave empty for a material CRDC developed on its own. Name an artist or project only with their agreement.' },
    { key: 'data.examples', label: 'Project examples', type: 'repeater', item: 'example', fields: [{ key: 'title', label: 'Project' }, { key: 'for', label: 'Artist / client (optional)' },
      { key: 'text', label: 'What was made', type: 'textarea', rows: 2, full: true }, { key: 'image', label: 'Photograph', type: 'image' }] },
    { key: 'data.history', label: 'Research history', type: 'richtext' },
    { key: 'data.enquiry', label: 'Enquiries', type: 'select', options: [['open', 'Open: visitors can ask for this material'], ['closed', 'Not taking enquiries for this material']] },
    { key: 'data.pricing', label: 'Quotation / pricing note', placeholder: 'e.g. Quoted per project; samples from ₹2,000', hint: 'Shown as written. Leave empty for “Quoted individually”.' },
    { key: 'data.documents', label: 'Documentation (PDFs, data sheets)', type: 'repeater', item: 'document', fields: [{ key: 'name', label: 'Name' }, { key: 'url', label: 'File', type: 'file' }] }] },
  fellowships: { label: 'Research Fellowships', view: () => 'fellowship.html', fields: [
    { key: 'subtitle', label: 'Programme / field', full: true }, { key: 'summary', label: 'Short description', type: 'textarea', rows: 2, full: true },
    { key: 'cover', label: 'Image', type: 'image' },
    { key: 'data.opens', label: 'Applications open', type: 'date' }, { key: 'data.deadline', label: 'Application deadline', type: 'date' },
    { key: 'data.announce', label: 'Results announced', type: 'date' },
    { key: 'data.eligibility', label: 'Eligibility', type: 'richtext' }, { key: 'data.application', label: 'How to apply', type: 'richtext' },
    { key: 'data.guidelines', label: 'Guidelines', type: 'richtext' },
    { key: 'data.link', label: 'Application link', type: 'url', hint: 'Leave empty to use the application form on the Research Fellowship page.' }] },
  posts: { label: 'Posts', hidden: true, view: (e) => `topic.html?c=${encodeURIComponent(catRow?.slug || '')}&p=${encodeURIComponent(e.slug)}`, fields: [
    { key: 'subtitle', label: 'Subtitle', full: true }, { key: 'summary', label: 'Summary', type: 'textarea', rows: 2, full: true },
    { key: 'cover', label: 'Cover image', type: 'image', full: true }, { key: 'body', label: 'Text', type: 'richtext' },
    { key: 'gallery', label: 'Images', type: 'images' }, { key: 'tags', label: 'Tags', type: 'tags' }] },
};
/* Posts of a category the administrator added in Site structure (content.html?cat=<id>). */
let catRow = null;
const COMMON = [
  { key: 'title', label: 'Title', required: true, full: true }, { key: 'slug', label: 'URL slug', type: 'slug', required: true, hint: 'Lowercase letters, numbers and hyphens.' },
  { key: 'sort', label: 'Order', type: 'number', hint: 'Lower numbers first' },
];
const PUBLISH = [{ section: 'Publishing' },
  { key: 'status', label: 'Status', type: 'select', required: true, options: [['draft', 'Draft'], ['scheduled', 'Scheduled'], ['published', 'Published'], ['archived', 'Archived']] },
  { key: 'publish_at', label: 'Publish at', type: 'datetime', hint: 'Scheduled entries appear automatically at this time.' }];

let coll; let rows = []; let mine = [];
/* Content & Posts and Research are separate permission categories. The server checks each action
   again (api/lib/Access.php); here we only hide what this person cannot do. */
let cat = 'content';
const can = (a) => ctx.can(`${cat}.${a}`);
const mayEdit = (r) => can('edit_all') || (can('edit_own') && r.author_id === ctx.profile.id);

async function load() {
  let q = ctx.db.from('entries').select('id,slug,title,category,status,publish_at,sort,updated_at,author_id').eq('collection', coll);
  if (catRow) q = q.eq('category_id', catRow.id);
  if (!can('view') && !can('edit_all')) q = q.eq('author_id', ctx.profile.id);   // no "View": only their own posts are listed
  rows = must(await q.order('sort').order('publish_at', { ascending: false, nullsFirst: false }));
  // Employees and collaborators: their own drafts and submissions in this section.
  mine = usesDrafts() ? (await drafts('mine', { kind: 'entries' })).filter((r) => r.section === cat && (r.op !== 'create' || r.data?.collection === coll)) : [];
}

/** Staff: new posts waiting as drafts (they are not on the website yet, so not in the list below). */
function myDrafts() {
  const box = $('[data-mine]'); if (!box) return;
  box.innerHTML = mine.length ? `<div class="card mine-drafts"><h3 class="h5">My drafts & submissions</h3>${table([
    { label: 'Title', html: (r) => `<button class="link strong" data-rev="${r.id}">${esc(r.title || 'Untitled')}</button><div class="small muted">${r.op === 'create' ? 'New' : r.op === 'delete' ? 'Deletion request' : 'Changes to a published item'}</div>` },
    { label: 'Status', html: (r) => statusPill(r.status) + (r.admin_feedback && r.status === 'changes_requested' ? `<div class="small">${esc(r.admin_feedback)}</div>` : '') },
    { label: 'Updated', html: (r) => esc(fmtDate(r.updated_at, { dateStyle: 'medium', timeStyle: 'short' })) },
  ], mine)}</div>` : '';
}

function list(filter = {}) {
  myDrafts();
  const pending = new Map(mine.filter((r) => r.target_id).map((r) => [r.target_id, r]));
  const f = rows.filter((r) => (!filter.status || r.status === filter.status) && (!filter.q || r.title.toLowerCase().includes(filter.q)));
  $('[data-list]').innerHTML = table([
    { label: 'Title', html: (r) => `<button class="link strong" data-edit="${r.id}">${esc(r.title)}</button><div class="small muted">${esc(r.slug)}</div>${pending.has(r.id) ? `<div class="mt-05">${statusPill(pending.get(r.id).status)}</div>` : ''}` },
    { label: 'Category', key: 'category' },
    { label: 'Status', html: (r) => statusBadge(r.status === 'scheduled' && r.publish_at && new Date(r.publish_at) <= new Date() ? 'published' : r.status) },
    { label: 'Date', html: (r) => esc(r.publish_at ? fmtDate(r.publish_at, { dateStyle: 'medium', timeStyle: 'short' }) : '—') },
    { label: '', cls: 'right', html: (r) => [`<a class="small" href="${url(COLLECTIONS[coll].view(r))}" target="_blank">View</a>`,
      can('create') ? `<button class="link small" data-dup="${r.id}">Duplicate</button>` : '',
      ctx.isAdmin() ? `<button class="link small" data-hist="${r.id}">History</button>` : '',
      can('delete') && mayEdit(r) ? `<button class="link small danger" data-del="${r.id}">${usesDrafts() ? 'Ask to delete' : 'Delete'}</button>` : ''].filter(Boolean).join(' · ') },
  ], f, { empty: 'No entries yet.' });
}

/**
 * Open the editor.
 *  - Administrator: edits the website directly (every change is versioned), or reviews a submission (rev).
 *  - Employees and collaborators: edit a DRAFT; "Submit for administrator approval" sends it.
 */
async function edit(id, copy, rev = null) {
  const c = COLLECTIONS[coll];
  const staff = usesDrafts();
  const reviewing = !staff && rev;            // administrator correcting a submission before publishing
  let rec = { collection: coll, status: 'draft', sort: 0, data: {}, gallery: [], tags: [], ...(catRow ? { category_id: catRow.id } : {}) };
  if (id) rec = must(await ctx.db.from('entries').select('*').eq('id', id).single());
  if (staff && !rev && id && !copy) rev = await openDraft('entries', id);
  if (rev?.data) rec = { ...rec, ...structuredClone(rev.data), data: { ...(rec.data || {}), ...(rev.data.data || {}) } };
  if (copy) { delete rec.id; delete rec.author_id; rec.slug += '-copy'; rec.title += ' (copy)'; rec.status = 'draft'; rev = null; }
  const isNew = (!id && !rev?.target_id) || copy;
  const editable = staff ? (isNew ? can('create') : mayEdit(rec)) && rev?.status !== 'pending' : true;
  // Show as read-only what this person may not change; the server refuses it anyway.
  const lock = (f) => ({ ...f, type: 'readonly' });
  let fields = [...COMMON, ...c.fields].map((f) => {
    if (f.section) return f;
    if (!editable) return lock(f);
    if (staff && !isNew && ['category', 'tags'].includes(f.key) && !can(cat === 'research' ? 'settings' : 'categories')) return lock(f);
    if (staff && cat === 'content' && ['cover', 'gallery'].includes(f.key) && !can('media') && !ctx.access?.my_gallery?.gallery) return lock(f);
    return f;
  });
  // Publishing is the administrator's: staff see where it stands, not the switch.
  fields = staff ? fields.concat([PUBLISH[0], lock({ ...PUBLISH[1], label: 'Status on the website' })]) : fields.concat(PUBLISH);
  const collect = () => {
    const v = readForm($('[data-scope]', d), fields, rec);
    if (!v.title) throw new Error('Title is required');
    v.slug = slugify(v.slug || v.title);
    if (!staff) {
      if (v.status === 'scheduled' && !v.publish_at) throw new Error('Choose a "Publish at" time for scheduled entries');
    }
    if (coll === 'research' && (v.data.findings || []).some((x) => !x.kind)) throw new Error('Every finding must be labelled as a hypothesis, observation or verified conclusion');
    delete v.created_at; delete v.updated_at;
    return v;
  };
  const refresh = async () => { await load(); list(); };
  const titleText = reviewing ? `Review — ${rec.title || 'new item'}` : id && !copy ? `Edit — ${rec.title}` : rev ? `Draft — ${rec.title || 'new item'}` : `New ${c.label.replace(/s$/, '').toLowerCase()}`;
  const preview = id && !copy ? `<a class="btn ghost small" href="${url(c.view(rec))}" target="_blank">View on website</a>` : '';
  const d = panel({
    title: titleText,
    body: (staff ? draftBar(rev) : reviewing ? `<div class="draft-bar">${statusPill(rev.status)} <span class="small">Save your corrections, then decide in Pending approvals: approve, save as a draft, or publish.</span></div>` : '') + formHTML(fields, rec),
    saveLabel: staff ? 'Save draft' : reviewing ? 'Save corrections' : 'Save',
    extra: staff ? preview + (editable || rev?.status === 'pending' ? draftButtons(rev) : '')
      : reviewing ? '<button type="button" class="btn small gold" data-approve>Approve & publish</button>'
        : preview + (id && !copy ? '<button type="button" class="btn ghost small" data-history>History</button>' : ''),
    onSave: !editable ? null : async () => {
      const v = collect();
      if (staff) { await saveDraft(); toast('Draft saved. Submit it when it is ready.', 'success'); await refresh(); return; }
      if (reviewing) { await review('admin_draft', { id: rev.id, data: v }); toast('Corrections saved.', 'success'); return; }
      v.author_id ??= ctx.profile.id;
      const saved = must(v.id ? await ctx.db.from('entries').update(v).eq('id', v.id).select('id') : await ctx.db.from('entries').insert(v).select('id'));
      if (!saved?.length) throw new Error('Could not save this entry.');
      toast('Saved.', 'success'); await refresh();
    },
  });
  let saveDraft = null;
  if (staff) {
    saveDraft = wireDraft(d, { getRev: () => rev, setRev: (r) => { rev = r; }, collect, base: isNew ? { kind: 'entries', op: 'create' } : { kind: 'entries', target_id: id }, done: () => { d.close(); d.remove(); refresh(); } });
  }
  d.addEventListener('click', async (e) => {
    try {
      if (e.target.closest('[data-history]')) await historyPanel('entries', id, { title: `History — ${rec.title}`, onRestored: () => { d.close(); d.remove(); refresh(); } });
      if (e.target.closest('[data-approve]')) {
        await review('approve', { id: rev.id, data: collect() });
        toast('Approved and published.', 'success'); d.close(); d.remove();
        location.href = url('admin/approvals.html');
      }
    } catch (err) { showError(err, $('[data-sp-status]', d)); }
  });
}

export async function render(page) {
  cat = page === 'admin-research' ? 'research' : 'content';
  const params = new URLSearchParams(location.search);
  coll = page === 'admin-research' ? 'research' : (params.get('c') || 'concepts');
  catRow = null;
  if (page !== 'admin-research' && params.get('cat')) {
    const { rows: cats } = await invoke('structure', { action: 'tree' });
    catRow = cats.find((r) => r.id === params.get('cat')) || null;
    if (catRow) { coll = 'posts'; $('[data-admin-title]').textContent = catRow.title; document.title = `${catRow.title} — CRDC Admin`; }
  }
  // The Daily Journal has its own editor and permissions (admin/journal.html).
  if (coll === 'journal') { location.replace(url('admin/journal.html') + location.search.replace(/([?&])c=journal&?/, '$1')); return; }
  if (!COLLECTIONS[coll] || (cat === 'content' && coll === 'research') || (coll === 'posts' && !catRow)) coll = 'concepts';
  setActions(can('create') ? `<button class="btn small" data-new>New ${esc(COLLECTIONS[coll].label.replace(/s$/, '').toLowerCase())}</button>` : '');
  area().innerHTML = `
    ${page === 'admin-research' ? '<p class="muted">Research projects, experiments and findings. Label every finding: hypothesis, experimental observation or verified conclusion.</p>'
      : catRow ? `<p class="muted">Posts in <strong>${esc(catRow.title)}</strong>. They appear on its page on the website once published. <a href="${url('admin/structure.html')}">Site structure</a></p>`
      : `<div class="filters">${Object.entries(COLLECTIONS).filter(([k, v]) => k !== 'research' && !v.hidden).map(([k, v]) => `<a class="chip ${k === coll ? 'is-active' : ''}" href="?c=${k}">${esc(v.label)}</a>`).join('')}</div>`}
    <div class="flex between mt-1"><input type="search" placeholder="Search titles" data-q class="search-input"><select data-status><option value="">All statuses</option><option value="draft">Drafts</option><option value="scheduled">Scheduled</option><option value="published">Published</option><option value="archived">Archived</option></select></div>
    <div data-mine class="mt-1"></div><div data-list class="mt-1"></div>`;
  await load(); list();
  // Opened from Pending approvals ("Edit before publishing") or from "My drafts" on the dashboard.
  const fromUrl = await revisionFromUrl();
  if (fromUrl && fromUrl.kind === 'entries') edit(fromUrl.op === 'create' ? null : fromUrl.target_id, false, fromUrl).catch(showError);
  else if (params.get('id')) edit(params.get('id')).catch(showError);   // opened from search
  const filt = () => list({ q: $('[data-q]').value.trim().toLowerCase(), status: $('[data-status]').value });
  $('[data-q]').oninput = filt; $('[data-status]').onchange = filt;
  const nb = document.querySelector('[data-new]'); if (nb) nb.onclick = () => edit(null);
  area().addEventListener('click', async (e) => {
    const ed = e.target.closest('[data-edit]'); if (ed) return edit(ed.dataset.edit).catch(showError);
    const du = e.target.closest('[data-dup]'); if (du) return edit(du.dataset.dup, true).catch(showError);
    const rv = e.target.closest('[data-rev]');
    if (rv) { const r = mine.find((x) => x.id === rv.dataset.rev); return edit(r.op === 'create' ? null : r.target_id, false, r).catch(showError); }
    const hi = e.target.closest('[data-hist]');
    if (hi) return historyPanel('entries', hi.dataset.hist, { onRestored: async () => { await load(); filt(); } }).catch(showError);
    const del = e.target.closest('[data-del]');
    if (del && usesDrafts()) {
      try { if (await requestDelete('entries', del.dataset.del, rows.find((r) => r.id === del.dataset.del)?.title || 'this entry')) { await load(); filt(); } } catch (err) { showError(err); }
      return;
    }
    if (del && await confirmDialog('Delete this entry?', 'It is removed from the website. You can recover it later from Pending approvals → Deleted content.', 'Delete')) {
      try { must(await ctx.db.from('entries').delete().eq('id', del.dataset.del)); toast('Deleted.'); await load(); filt(); } catch (err) { showError(err); }
    }
  });
}
