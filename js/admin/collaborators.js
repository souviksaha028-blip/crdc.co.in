// FILE #730 · Collaboration Management: collaborators and profession categories · see docs/FILE-MAP.md
/* ==========================================================================
   CRDC Admin — Collaboration Management
   - Collaborators do not need a CRDC login: this is their public profile.
   - Typing a profession files the collaborator under a profession category,
     made automatically. "Photographer", "photographers " and "PHOTOGRAPHER"
     share one category (the server decides: api/lib/Collaborators.php).
   - Categories can be renamed (collaborators.professions) and merged
     (administrator only). A merged name keeps working as an alias.
   - Photographs and videos open in the CRDC Creative Editor; staff save drafts,
     only the administrator publishes or features someone on the homepage.
   ========================================================================== */
import { $, $$, esc, url, statusBadge, showError, toast, dialog, fmtDate } from '../components.js';
import { invoke } from '../database.js';
import { ctx, area } from './shell.js';
import { crud } from './crud.js';
import { table } from './ui.js';

const TABS = [['people', 'Collaborators'], ['professions', 'Profession categories']];
const STATUS = [['draft', 'Draft'], ['published', 'Published'], ['archived', 'Archived']];
export const COLLAB_STATUS = [['active', 'Active'], ['ongoing', 'Ongoing'], ['completed', 'Completed'], ['paused', 'Paused'], ['past', 'Past collaborator']];
const MEDIA = ['photo', 'photos', 'videos', 'works'];
const ADMIN_ONLY = ['status', 'featured', 'sort', 'art_sale', 'art_public', 'art_gallery', 'art_enquiries'];

let professions = [];
const loadProfessions = async () => { professions = (await invoke('professions', { action: 'list' })).professions || []; };

const fields = () => [
  { section: 'Profile' },
  { key: 'name', label: 'Name', required: true, full: true }, { key: 'slug', label: 'URL slug', type: 'slug', required: true },
  { key: 'profession', label: 'Profession', hint: `Type it freely; the category is made automatically. Existing: ${professions.slice(0, 12).map((p) => p.name).join(', ') || 'none yet'}.`, list: 'profession-list' },
  { key: 'organisation', label: 'Organisation' }, { key: 'location', label: 'Location' },
  { key: 'website', label: 'Website', hint: 'https://…' },
  { key: 'photo', label: 'Profile photograph', type: 'image', full: true },
  { key: 'biography', label: 'Biography', type: 'richtext', full: true },
  { key: 'social', label: 'Social media links', type: 'repeater', item: 'link', fields: [{ key: 'label', label: 'Network', hint: 'e.g. Instagram' }, { key: 'url', label: 'Link', hint: 'https://…' }] },
  { section: 'The collaboration' },
  { key: 'description', label: 'Collaboration description', type: 'textarea', rows: 3, full: true },
  { key: 'start_date', label: 'Collaboration start date', type: 'date' },
  { key: 'collab_status', label: 'Collaboration status', type: 'select', required: true, options: COLLAB_STATUS },
  { section: 'Story page' },
  { key: 'story', label: 'Collaboration story', type: 'richtext', full: true },
  { key: 'their_work', label: 'Their work', type: 'richtext', full: true },
  { key: 'contribution', label: 'Their contribution to CRDC', type: 'richtext', full: true },
  { key: 'crdc_contribution', label: 'CRDC’s contribution to their work', type: 'richtext', full: true },
  { key: 'projects_completed', label: 'Projects completed together', type: 'richtext', full: true },
  { key: 'projects_ongoing', label: 'Ongoing projects', type: 'richtext', full: true },
  { key: 'future_plans', label: 'Future plans', type: 'richtext', full: true },
  { section: 'Photographs, videos and work' },
  { key: 'photos', label: 'Photographs', type: 'images', gallery: 'feature', hint: 'Public photographs appear on the story page; “Feature on homepage” ones can appear in Our Collaborators.' },
  { key: 'videos', label: 'Videos', type: 'repeater', item: 'video', fields: [{ key: 'src', label: 'Video', type: 'video', full: true }, { key: 'caption', label: 'Caption', full: true }] },
  { key: 'works', label: 'Selected work', type: 'images' },
  { section: 'Their artwork on the website (administrator only)' },
  { key: 'art_public', label: 'Show their artworks in the Artwork section', type: 'checkbox' },
  { key: 'art_sale', label: 'Offer their artworks for sale', type: 'checkbox' },
  { key: 'art_enquiries', label: 'Accept enquiries about their artworks', type: 'checkbox' },
  { key: 'art_gallery', label: 'Include their pictures in the CRDC Gallery', type: 'checkbox' },
  { section: 'Publishing' },
  { key: 'status', label: 'Status', type: 'select', required: true, options: STATUS },
  { key: 'featured', label: 'Feature in “Our Collaborators” on the homepage', type: 'checkbox' }, { key: 'sort', label: 'Order', type: 'number' },
];
const may = (k, isNew) => (ADMIN_ONLY.includes(k) ? ctx.isAdmin()
  : MEDIA.includes(k) ? ctx.can('collaborators.media')
    : (isNew ? ctx.can('collaborators.create') : ctx.can('collaborators.edit')));
const readOnly = (f) => ({ ...f, type: 'readonly' });
const profName = (id) => professions.find((p) => p.id === id)?.name || '';
const statusLabel = (s) => COLLAB_STATUS.find(([k]) => k === s)?.[1] || s || '';

async function peopleTab(el) {
  let filter = '';
  const api = await crud({
    el, table: 'collaborators', noun: 'collaborator', drafts: true,
    fields: (rec) => fields().map((f) => (f.section || may(f.key, !rec.id) ? f : readOnly(f))),
    canEdit: ctx.isAdmin() || ['create', 'edit', 'media'].some((a) => ctx.can(`collaborators.${a}`)),
    canCreate: ctx.can('collaborators.create'), canDelete: ctx.can('collaborators.delete'),
    order: [['sort', true], ['name', true]],
    defaults: { status: 'draft', collab_status: 'active', social: [], photos: [], videos: [], works: [], featured: false, sort: 0, ...(ctx.isAdmin() ? { art_public: true, art_sale: false, art_enquiries: true, art_gallery: true } : {}) },
    toolbar: `<label class="small">Profession <select data-prof-filter><option value="">All</option>${professions.map((p) => `<option value="${esc(p.id)}">${esc(p.name)}</option>`).join('')}</select></label>`,
    columns: [
      { label: 'Collaborator', html: (r) => `${r.photo ? `<img class="tthumb" src="${esc(url(r.photo))}" alt="">` : ''}${esc(r.name)}<div class="small muted">${esc([r.organisation, r.location].filter(Boolean).join(', '))}</div>` },
      { label: 'Profession', html: (r) => esc(profName(r.profession_id) || r.profession || '—') },
      { label: 'Collaboration', html: (r) => `${esc(statusLabel(r.collab_status))}${r.start_date ? `<div class="small muted">since ${esc(fmtDate(r.start_date, { month: 'short', year: 'numeric' }))}</div>` : ''}` },
      { label: 'Publishing', html: (r) => `${statusBadge(r.status)}${r.featured ? ' <span class="badge info">Homepage</span>' : ''}` },
    ],
    query: (q) => (filter ? q.eq('profession_id', filter) : q),
    extraActions: (r) => `<a class="small" href="${url('collaborator.html?slug=' + r.slug)}" target="_blank">View</a>`,
    beforeSave: (v) => {
      if ('social' in v) v.social = (v.social || []).filter((s) => s.url);
      if ('videos' in v) v.videos = (v.videos || []).filter((x) => x.src);
      if ('profession' in v) v.profession = (v.profession || '').trim() || null;
    },
  });
  $('[data-prof-filter]', el).onchange = (e) => { filter = e.target.value; api.reload().catch(showError); };
  // Suggest existing categories while typing (any spelling still lands in the right one).
  $('#profession-list')?.remove();
  document.body.insertAdjacentHTML('beforeend', `<datalist id="profession-list">${professions.map((p) => `<option value="${esc(p.name)}">`).join('')}</datalist>`);
}

async function professionsTab(el) {
  const canRename = ctx.isAdmin() || ctx.can('collaborators.professions');
  const draw = () => {
    el.innerHTML = `<p class="small muted">Categories are made automatically from the profession typed on a profile. Spelling, capitals and simple plurals land in the same category.
      ${canRename ? 'Rename a category to correct it.' : ''} ${ctx.isAdmin() ? 'Merge two categories when they mean the same thing: everyone moves to the one you keep, and the old name keeps working.' : ''}</p>
      ${table([
        { label: 'Category', html: (p) => `<strong>${esc(p.name)}</strong>${p.description ? `<div class="small muted">${esc(p.description)}</div>` : ''}` },
        { label: 'Published', key: 'count' }, { label: 'All profiles', key: 'total' },
        { label: '', cls: 'right', html: (p) => `${canRename ? `<button class="link small" data-rename="${esc(p.id)}">Rename</button>` : ''}${ctx.isAdmin() && professions.length > 1 ? ` <button class="link small" data-merge="${esc(p.id)}">Merge into…</button>` : ''}
          <a class="small" href="${url('collaborators.html?profession=' + p.slug)}" target="_blank">View</a>` },
      ], professions, { empty: 'No categories yet. They appear when a collaborator with a profession is saved.' })}`;
  };
  draw();
  el.onclick = async (e) => {
    try {
      const rn = e.target.closest('[data-rename]');
      if (rn) {
        const p = professions.find((x) => x.id === rn.dataset.rename);
        const v = await dialog({ title: `Rename “${p.name}”`, body: `<div class="field"><label for="pn">Name</label><input id="pn" data-n value="${esc(p.name)}"></div><div class="field"><label for="pd">Description (optional)</label><textarea id="pd" rows="2" data-d>${esc(p.description || '')}</textarea></div>`,
          actions: [{ label: 'Cancel', value: null, ghost: true }, { label: 'Rename', collect: (d) => ({ name: $('[data-n]', d).value.trim(), description: $('[data-d]', d).value.trim() }) }] });
        if (!v?.name) return;
        await invoke('professions', { action: 'rename', id: p.id, ...v });
        toast('Category renamed.', 'success'); await loadProfessions(); draw();
      }
      const mg = e.target.closest('[data-merge]');
      if (mg) {
        const p = professions.find((x) => x.id === mg.dataset.merge);
        const into = await dialog({ title: `Merge “${p.name}” into…`, body: `<p class="small">Everyone in “${esc(p.name)}” moves to the category you choose. “${esc(p.name)}” disappears from the website but typing it again files people under the kept category.</p>
          <div class="field"><label for="mi">Keep this category</label><select id="mi" data-into>${professions.filter((x) => x.id !== p.id).map((x) => `<option value="${esc(x.id)}">${esc(x.name)}</option>`).join('')}</select></div>`,
        actions: [{ label: 'Cancel', value: null, ghost: true }, { label: 'Merge', collect: (d) => $('[data-into]', d).value }] });
        if (!into) return;
        const r = await invoke('professions', { action: 'merge', from_id: p.id, into_id: into });
        toast(`Merged into ${r.into.name}. ${r.moved} collaborator(s) moved.`, 'success'); await loadProfessions(); draw();
      }
    } catch (err) { showError(err); }
  };
}

export async function render() {
  const root = area();
  const want = new URLSearchParams(location.search).get('tab') || 'people';
  const tab = TABS.some(([k]) => k === want) ? want : 'people';
  root.innerHTML = `<nav class="admin-tabs" aria-label="Collaboration Management">${TABS.map(([k, l]) => `<a href="?tab=${k}" data-tab="${k}" class="${k === tab ? 'is-active' : ''}">${esc(l)}</a>`).join('')}</nav><div data-tab-body data-media-section="collaborators"></div>`;
  $$('[data-tab]', root).forEach((a) => { a.onclick = (e) => { e.preventDefault(); history.replaceState(null, '', `?tab=${a.dataset.tab}`); render().catch(showError); }; });
  await loadProfessions();
  const body = $('[data-tab-body]', root);
  if (tab === 'professions') await professionsTab(body);
  else await peopleTab(body);
}
