// FILE #736 · Site structure: main headings, subheadings, the website menu · see docs/FILE-MAP.md
/* ==========================================================================
   CRDC Admin — Site structure
   The four content folders (Research, Art, Institution, Learn), any main
   heading the administrator adds, and their subheadings. The website menu,
   the admin menu and the category pages are built from this list.
   The server checks every change (api/lib/Structure.php): staff with
   "Manage categories" add drafts; publishing and reordering is the administrator's.
   ========================================================================== */
import { $, esc, url, toast, showError, confirmDialog } from '../components.js';
import { invoke } from '../database.js';
import { ctx, area, setActions } from './shell.js';
import { formHTML, readForm, panel } from './ui.js';

let rows = []; let canEdit = false; let isAdmin = false;
const KIND = { heading: 'Heading (groups sub-categories)', posts: 'Its own posts (a category page)', page: 'A page of the website', link: 'A link' };
const PAGES = [
  'about.html', 'founder.html', 'founding-story.html', 'timeline.html', 'contact.html', 'collaborators.html', 'collaborations.html',
  'artworks.html', 'gallery.html', 'exhibitions.html', 'commissions.html', 'research.html', 'encyclopedia.html', 'interviews.html',
  'publications.html', 'concepts.html', 'library.html', 'materials.html', 'consultancy.html', 'consultancy.html?area=consultancy',
  'consultancy.html?area=teaching', 'conservation.html', 'education.html', 'fellowship.html', 'faq.html', 'journal.html', 'students.html', 'privacy.html',
  'chitrankan-studio.html', 'booking.html',
];
/** Pages created in the Design Studio (page.html?p=…), offered in the page list too. */
let created = [];
const FOLDER_NOTE = {
  research: 'Material laboratory, encyclopedia, interviews, publications, concepts, library and the custom material list.',
  art: 'Founder and collaborator artwork, the gallery, exhibitions and commissions.',
  institution: 'About CRDC, the founder, collaboration, the founding story, the timeline and contact.',
  learn: 'FAQ, education and workshops, and the research fellowship.',
};

async function load() {
  const r = await invoke('structure', { action: 'tree' });
  rows = r.rows || []; canEdit = !!r.can_edit; isAdmin = !!r.is_admin;
  created = (await invoke('pages', { action: 'list' }).catch(() => ({ pages: [] }))).pages.map((p) => p.href);
}
const kids = (id) => rows.filter((r) => r.parent_id === id).sort((a, b) => a.sort - b.sort);
const tops = () => rows.filter((r) => !r.parent_id).sort((a, b) => a.sort - b.sort);

function badges(r) {
  return [
    r.status === 'draft' ? '<span class="badge warn">Draft</span>' : '',
    !r.in_nav ? '<span class="badge">Not in menu</span>' : '',
    r.builtin ? '<span class="badge info">Built-in</span>' : '',
  ].join(' ');
}
const mayChange = (r) => isAdmin || (canEdit && r.status === 'draft' && r.created_by === ctx.profile?.id);
const manageHref = (r) => r.admin_href || (r.kind === 'posts' ? `content.html?cat=${r.id}` : null);

function rowHTML(r, list, i, sub) {
  const manage = manageHref(r);
  const what = r.kind === 'posts' ? `${r.posts} post${r.posts === 1 ? '' : 's'}` : r.kind === 'page' || r.kind === 'link' ? esc(r.href || '') : r.collection ? `${r.posts} item${r.posts === 1 ? '' : 's'}` : 'Heading';
  return `<div class="structure-row ${sub ? 'is-sub' : ''}" data-id="${r.id}">
    <div class="structure-move">${isAdmin ? `<button type="button" data-up="${r.id}" ${i === 0 ? 'disabled' : ''} aria-label="Move ${esc(r.title)} up">▲</button><button type="button" data-down="${r.id}" ${i === list.length - 1 ? 'disabled' : ''} aria-label="Move ${esc(r.title)} down">▼</button>` : ''}</div>
    <div><strong>${esc(r.title)}</strong> ${badges(r)}<div class="meta">${what}${r.nav_note ? ` · ${esc(r.nav_note)}` : ''}</div></div>
    <div class="acts small">
      ${manage ? `<a href="${url('admin/' + manage)}">Manage content</a>` : ''}
      ${r.public_href && r.status === 'published' ? `<a href="${url(r.public_href)}" target="_blank">View ↗</a>` : ''}
      ${canEdit && r.kind !== 'page' && r.kind !== 'link' && !sub ? `<button class="link" data-add="${r.id}">Add sub-category</button>` : ''}
      ${mayChange(r) ? `<button class="link" data-edit="${r.id}">Edit</button>` : ''}
      ${isAdmin ? `<button class="link" data-publish="${r.id}">${r.status === 'draft' ? 'Publish' : 'Unpublish'}</button>` : ''}
      ${!r.builtin && mayChange(r) ? `<button class="link danger" data-del="${r.id}">Delete</button>` : ''}
    </div></div>`;
}

function draw() {
  const list = tops();
  area().innerHTML = `
    <p class="muted">The website menu, the category pages and the left-hand admin menu are built from this list.
      ${isAdmin ? 'Rename, reorder, hide or publish any heading.' : 'Categories you add are saved as drafts; the administrator publishes them.'}</p>
    <div class="structure mt-1">${list.map((t, i) => {
      const sub = kids(t.id);
      return `<section class="structure-folder">
        <header><div><h3>${esc(t.title)} ${badges(t)}</h3><div class="small muted">${t.folder ? esc(FOLDER_NOTE[t.folder] || '') + ' Main folder.' : 'Main heading.'}</div></div>
          <div class="flex small">${manageHref(t) ? `<a href="${url('admin/' + manageHref(t))}">Manage content</a>` : ''}${t.public_href && t.status === 'published' && t.kind !== 'heading' ? `<a href="${url(t.public_href)}" target="_blank">View ↗</a>` : ''}${isAdmin ? `<button class="link" data-up="${t.id}" ${i === 0 ? 'disabled' : ''}>Move up</button><button class="link" data-down="${t.id}" ${i === list.length - 1 ? 'disabled' : ''}>Move down</button>` : ''}
            ${mayChange(t) ? `<button class="link" data-edit="${t.id}">Edit</button>` : ''}
            ${isAdmin ? `<button class="link" data-publish="${t.id}">${t.status === 'draft' ? 'Publish' : 'Unpublish'}</button>` : ''}
            ${canEdit && (t.kind === 'heading' || t.kind === 'posts') ? `<button class="btn small ghost" data-add="${t.id}">Add sub-category</button>` : ''}
            ${!t.builtin && mayChange(t) ? `<button class="link danger" data-del="${t.id}">Delete</button>` : ''}</div></header>
        ${sub.length ? sub.map((r, j) => rowHTML(r, sub, j, false) + kids(r.id).map((g, k, all) => rowHTML(g, all, k, true)).join('')).join('') : t.kind === 'heading' ? '<p class="small muted" style="padding:.8rem 1rem">No sub-categories yet.</p>' : ''}
      </section>`;
    }).join('')}</div>`;
}

function fields(r, parent) {
  const top = !(parent || r.parent_id);
  const kinds = Object.entries(KIND).filter(([k]) => !(r.builtin) || k === r.kind);
  return [
    { key: 'title', label: 'Name', required: true, full: true },
    ...(r.builtin ? [] : [{ key: 'slug', label: 'Web address', type: 'slug', hint: `Its page: topic.html?c=<this>. Leave empty to make one from the name.` }]),
    { key: 'kind', label: 'What it opens', type: 'select', required: true, options: kinds.map(([k, l]) => [k, l]), hint: top ? 'A main heading usually groups sub-categories.' : '' },
    { key: 'href', label: 'Page or link', list: 'structure-pages', placeholder: 'e.g. research.html or https://…', hint: 'Only for "A page of the website" or "A link".' },
    ...(top ? [] : [{ key: 'parent_id', label: 'Under', type: 'select', required: true, options: rows.filter((x) => x.kind === 'heading' || x.kind === 'posts').filter((x) => x.id !== r.id).map((x) => [x.id, (x.parent_id ? '— ' : '') + x.title]) }]),
    { key: 'nav_note', label: 'Line under the menu link', full: true },
    { key: 'description', label: 'Description (top of its page)', type: 'textarea', rows: 3, full: true },
    { section: 'Visibility' },
    { key: 'in_nav', label: 'Show in the website menu', type: 'checkbox' },
    ...(isAdmin ? [{ key: 'status', label: 'Status', type: 'select', required: true, options: [['published', 'Published'], ['draft', 'Draft (hidden from visitors)']] }] : []),
    { section: 'Search engines' },
    { key: 'seo_title', label: 'Page title', full: true }, { key: 'seo_description', label: 'Description', type: 'textarea', rows: 2, full: true },
  ];
}

function edit(r, parent = null) {
  const rec = r ? { ...r } : { kind: parent ? 'posts' : 'heading', in_nav: true, status: isAdmin ? 'draft' : 'draft', parent_id: parent?.id || null };
  const f = fields(rec, parent);
  panel({
    title: r ? `Edit — ${r.title}` : parent ? `New sub-category in ${parent.title}` : 'New main heading',
    body: `<datalist id="structure-pages">${[...PAGES, ...created].map((p) => `<option value="${p}">`).join('')}</datalist>
      ${!isAdmin ? '<p class="notice info small">Saved as a draft. The administrator publishes it.</p>' : ''}${r?.builtin ? '<p class="notice info small">Built-in heading: it cannot be deleted. Set Status to Draft to hide it from visitors, or untick the menu option.</p>' : ''}${formHTML(f, rec)}`,
    onSave: async (d) => {
      const v = readForm($('[data-scope]', d), f, rec);
      const row = { id: r?.id, title: v.title, slug: v.slug, kind: v.kind, href: v.href || null, nav_note: v.nav_note, description: v.description,
        in_nav: !!v.in_nav, status: v.status, seo_title: v.seo_title, seo_description: v.seo_description, parent_id: v.parent_id ?? rec.parent_id ?? null };
      await invoke('structure', { action: 'save', row });
      toast('Saved.', 'success'); await load(); draw();
    },
  });
}

async function move(id, dir) {
  const r = rows.find((x) => x.id === id); if (!r) return;
  const sibs = r.parent_id ? kids(r.parent_id) : tops();
  const i = sibs.findIndex((x) => x.id === id); const j = i + dir;
  if (j < 0 || j >= sibs.length) return;
  [sibs[i], sibs[j]] = [sibs[j], sibs[i]];
  await invoke('structure', { action: 'order', parent_id: r.parent_id, ids: sibs.map((x) => x.id) });
  await load(); draw();
}

export async function render() {
  await load();
  setActions(canEdit ? '<button class="btn small" data-new-top>New main heading</button>' : '');
  draw();
  document.addEventListener('click', async (e) => {
    try {
      const t = e.target;
      if (t.closest('[data-new-top]')) return edit(null);
      const add = t.closest('[data-add]'); if (add) return edit(null, rows.find((x) => x.id === add.dataset.add));
      const ed = t.closest('[data-edit]'); if (ed && area().contains(ed)) return edit(rows.find((x) => x.id === ed.dataset.edit));
      const up = t.closest('[data-up]'); if (up) return await move(up.dataset.up, -1);
      const dn = t.closest('[data-down]'); if (dn) return await move(dn.dataset.down, 1);
      const pb = t.closest('[data-publish]');
      if (pb && area().contains(pb)) {
        const r = rows.find((x) => x.id === pb.dataset.publish); if (!r) return;
        const status = r.status === 'draft' ? 'published' : 'draft';
        await invoke('structure', { action: 'save', row: { id: r.id, title: r.title, slug: r.slug, kind: r.kind, href: r.href || null, nav_note: r.nav_note, description: r.description,
          in_nav: !!+r.in_nav, status, seo_title: r.seo_title, seo_description: r.seo_description, parent_id: r.parent_id || null } });
        toast(status === 'published' ? `“${r.title}” is now visible to visitors.` : `“${r.title}” is hidden from visitors (draft).`, 'success'); await load(); draw();
        return;
      }
      const del = t.closest('[data-del]');
      if (del) {
        const r = rows.find((x) => x.id === del.dataset.del);
        if (!(await confirmDialog('Delete category', `Delete “${r.title}”? Its page leaves the website. This cannot be undone.`, 'Delete'))) return;
        await invoke('structure', { action: 'delete', id: r.id });
        toast('Deleted.', 'success'); await load(); draw();
      }
    } catch (err) { showError(err, document.querySelector('[data-admin-error]')); }
  });
}
