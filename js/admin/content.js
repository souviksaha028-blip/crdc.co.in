// FILE #704 · Content + Research editor · see docs/FILE-MAP.md
/* ==========================================================================
   CRDC Admin — Content (journal, research, concepts, gallery, publications,
   exhibitions, timeline, encyclopedia, library, FAQs, interviews)
   Every collection lives in the "entries" table. Status: draft → scheduled
   (publishes automatically at "Publish at") → published → archived.
   ========================================================================== */
import { $, $$, esc, url, fmtDate, statusBadge, confirmDialog, toast, showError } from '../components.js';
import { must, SEED } from '../database.js';
import { ctx, area, setActions } from './shell.js';
import { formHTML, readForm, table, panel, slugify } from './ui.js';

const JOURNAL_CATS = ['Studio notes', 'Experiments', 'Research notes', 'Ideas', 'Memories', 'Travel', 'Institutional developments', 'Artwork progress', 'Announcements'];
const EVIDENCE = [['observation', 'Experimental observation'], ['hypothesis', 'Hypothesis'], ['conclusion', 'Verified conclusion']];

export const COLLECTIONS = {
  journal: { label: 'Journal', view: (e) => `post.html?slug=${e.slug}`, fields: [
    { key: 'category', label: 'Category', type: 'select', options: JOURNAL_CATS }, { key: 'tags', label: 'Tags', type: 'tags' },
    { key: 'summary', label: 'Summary', type: 'textarea', rows: 2, full: true }, { key: 'cover', label: 'Cover image', type: 'image', full: true },
    { key: 'body', label: 'Text', type: 'richtext' }, { key: 'gallery', label: 'Image gallery', type: 'images' }] },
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
  exhibitions: { label: 'Exhibitions', view: () => 'exhibitions.html', fields: [
    { key: 'data.date', label: 'Date', type: 'date' }, { key: 'data.type', label: 'Type', type: 'select', options: ['Solo exhibition', 'Group exhibition', 'Annual exhibition', 'Workshop', 'Camp', 'Fair', 'Online'] },
    { key: 'data.venue', label: 'Venue', full: true }, { key: 'summary', label: 'Summary', type: 'textarea', full: true }, { key: 'body', label: 'Notes', type: 'richtext' }, { key: 'gallery', label: 'Installation views', type: 'images' }] },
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
};
const COMMON = [
  { key: 'title', label: 'Title', required: true, full: true }, { key: 'slug', label: 'URL slug', type: 'slug', required: true, hint: 'Lowercase letters, numbers and hyphens.' },
  { key: 'sort', label: 'Order', type: 'number', hint: 'Lower numbers first' },
];
const PUBLISH = [{ section: 'Publishing' },
  { key: 'status', label: 'Status', type: 'select', required: true, options: [['draft', 'Draft'], ['scheduled', 'Scheduled'], ['published', 'Published'], ['archived', 'Archived']] },
  { key: 'publish_at', label: 'Publish at', type: 'datetime', hint: 'Scheduled entries appear automatically at this time. Journal entries are dated by it.' }];

let coll; let rows = [];

async function load() {
  let q = ctx.db.from('entries').select('id,slug,title,category,status,publish_at,sort,updated_at').eq('collection', coll);
  if (ctx.level('content') === 'own') q = q.eq('author_id', ctx.profile.id);   // "own posts" access: only their posts are listed
  rows = must(await q.order('sort').order('publish_at', { ascending: false, nullsFirst: false }));
}

function list(filter = {}) {
  const f = rows.filter((r) => (!filter.status || r.status === filter.status) && (!filter.q || r.title.toLowerCase().includes(filter.q)));
  $('[data-list]').innerHTML = table([
    { label: 'Title', html: (r) => `<button class="link strong" data-edit="${r.id}">${esc(r.title)}</button><div class="small muted">${esc(r.slug)}</div>` },
    { label: 'Category', key: 'category' },
    { label: 'Status', html: (r) => statusBadge(r.status === 'scheduled' && r.publish_at && new Date(r.publish_at) <= new Date() ? 'published' : r.status) },
    { label: 'Date', html: (r) => esc(r.publish_at ? fmtDate(r.publish_at, { dateStyle: 'medium', timeStyle: 'short' }) : '—') },
    { label: '', cls: 'right', html: (r) => `<a class="small" href="${url(COLLECTIONS[coll].view(r))}" target="_blank">View</a> · <button class="link small" data-dup="${r.id}">Duplicate</button> · <button class="link small danger" data-del="${r.id}">Delete</button>` },
  ], f, { empty: 'No entries yet.' });
}

async function edit(id, copy) {
  const c = COLLECTIONS[coll];
  let rec = { collection: coll, status: 'draft', sort: 0, data: {}, gallery: [], tags: [] };
  if (id) rec = must(await ctx.db.from('entries').select('*').eq('id', id).single());
  if (copy) { delete rec.id; rec.slug += '-copy'; rec.title += ' (copy)'; rec.status = 'draft'; }
  const fields = [...COMMON, ...c.fields, ...PUBLISH];
  panel({
    title: id && !copy ? `Edit — ${rec.title}` : `New ${c.label.replace(/s$/, '').toLowerCase()}`,
    body: formHTML(fields, rec),
    extra: id && !copy ? `<a class="btn ghost small" href="${url(c.view(rec))}" target="_blank">Preview</a>` : '',
    onSave: async (d) => {
      const v = readForm($('[data-scope]', d), fields, rec);
      if (!v.title) throw new Error('Title is required');
      v.slug = slugify(v.slug || v.title);
      if (v.status === 'scheduled' && !v.publish_at) throw new Error('Choose a "Publish at" time for scheduled entries');
      if (v.status === 'published' && !v.publish_at && coll === 'journal') v.publish_at = new Date().toISOString();
      if (coll === 'research' && (v.data.findings || []).some((x) => !x.kind)) throw new Error('Every finding must be labelled as a hypothesis, observation or verified conclusion');
      delete v.created_at; v.updated_at = new Date().toISOString(); v.author_id ??= ctx.profile.id;
      const saved = must(v.id ? await ctx.db.from('entries').update(v).eq('id', v.id).select('id') : await ctx.db.from('entries').insert(v).select('id'));
      if (!saved?.length) throw new Error('You can only edit your own posts.');
      toast('Saved.', 'success'); await load(); list();
    },
  });
}

export async function render(page) {
  coll = page === 'admin-research' ? 'research' : (new URLSearchParams(location.search).get('c') || 'journal');
  if (!COLLECTIONS[coll]) coll = 'journal';
  setActions(`<button class="btn small" data-new>New ${esc(COLLECTIONS[coll].label.replace(/s$/, '').toLowerCase())}</button>`);
  area().innerHTML = `
    ${page === 'admin-research' ? '<p class="muted">Research projects, experiments and findings. Label every finding: hypothesis, experimental observation or verified conclusion.</p>'
      : `<div class="filters">${Object.entries(COLLECTIONS).filter(([k]) => k !== 'research').map(([k, v]) => `<a class="chip ${k === coll ? 'is-active' : ''}" href="?c=${k}">${esc(v.label)}</a>`).join('')}</div>`}
    <div class="flex between mt-1"><input type="search" placeholder="Search titles" data-q class="search-input"><select data-status><option value="">All statuses</option><option value="draft">Drafts</option><option value="scheduled">Scheduled</option><option value="published">Published</option><option value="archived">Archived</option></select></div>
    <div data-list class="mt-1"></div>`;
  await load(); list();
  const filt = () => list({ q: $('[data-q]').value.trim().toLowerCase(), status: $('[data-status]').value });
  $('[data-q]').oninput = filt; $('[data-status]').onchange = filt;
  document.querySelector('[data-new]').onclick = () => edit(null);
  area().addEventListener('click', async (e) => {
    const ed = e.target.closest('[data-edit]'); if (ed) return edit(ed.dataset.edit);
    const du = e.target.closest('[data-dup]'); if (du) return edit(du.dataset.dup, true);
    const del = e.target.closest('[data-del]');
    if (del && await confirmDialog('Delete this entry?', 'This cannot be undone. Consider archiving instead.', 'Delete')) {
      try { must(await ctx.db.from('entries').delete().eq('id', del.dataset.del)); toast('Deleted.'); await load(); filt(); } catch (err) { showError(err); }
    }
  });
}
