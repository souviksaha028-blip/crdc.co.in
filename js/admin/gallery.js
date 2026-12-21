// FILE #737 · Gallery manager: pictures collected from published content · see docs/FILE-MAP.md
/* ==========================================================================
   CRDC Admin — Gallery
   The gallery is not uploaded separately: it collects the pictures of
   published artworks, exhibitions, the commission portfolio, collaborators
   (with "gallery" on) and the gallery's own posts. A picture used in several
   places is shown once. The administrator can feature, hide, reorder and
   re-caption pictures; the picture itself stays where it was uploaded.
   The server checks every change (api/lib/Gallery.php).
   ========================================================================== */
import { $, $$, esc, url, thumb, toast, showError } from '../components.js';
import { invoke } from '../database.js';
import { ctx, area, setActions } from './shell.js';

let data = { items: [], facets: { groups: [], categories: [], artists: [], projects: [] } };
let canEdit = false;
const filter = { group: '', category: '', artist: '', project: '', hidden: 'all' };
const TABS = [['pictures', 'Pictures'], ['showcase', 'Homepage slideshows']];
const tabs = (cur) => `<nav class="admin-tabs" aria-label="Gallery">${TABS.map(([k, l]) => `<a href="?tab=${k}" class="${k === cur ? 'is-active' : ''}" ${k === cur ? 'aria-current="page"' : ''}>${esc(l)}</a>`).join('')}${ctx.isAdmin() || ctx.can('design.view') ? `<a class="admin-tab-design" href="${url('admin/design.html?page=gallery')}">Edit Page Design</a>` : ''}</nav>`;

async function load() {
  const r = await invoke('gallery', { action: 'admin_list', group: filter.group, category: filter.category, artist: filter.artist, project: filter.project, limit: 2000 });
  data = r; canEdit = !!r.can_edit;
}

const opt = (list, cur, all) => `<option value="">${esc(all)}</option>${list.map((v) => {
  const [k, l] = typeof v === 'string' ? [v, v] : [v.key, v.label];
  return `<option value="${esc(k)}" ${k === cur ? 'selected' : ''}>${esc(l)}</option>`;
}).join('')}`;

function draw() {
  const items = data.items.filter((it) => filter.hidden === 'all' || (filter.hidden === 'shown' ? !it.hidden : it.hidden));
  const f = data.facets;
  area().innerHTML = `${tabs('pictures')}<p class="small muted">Pictures come from published artworks, exhibitions, the commission portfolio, collaborators, student work and gallery posts. Each picture appears once, even if it is used in several places. To add a picture, publish it with its artwork, exhibition or post.</p>
    <div class="flex mt-1 gal-filters">
      <select data-f="group" aria-label="Whose work">${opt(f.groups || [], filter.group, 'Everyone’s work')}</select>
      <select data-f="category" aria-label="Category">${opt(f.categories, filter.category, 'All categories')}</select>
      <select data-f="artist" aria-label="Artist">${opt(f.artists, filter.artist, 'All artists')}</select>
      <select data-f="project" aria-label="Project">${opt(f.projects, filter.project, 'All projects')}</select>
      <select data-f="hidden" aria-label="Shown or hidden"><option value="all">Shown and hidden</option><option value="shown" ${filter.hidden === 'shown' ? 'selected' : ''}>Shown on the website</option><option value="hidden" ${filter.hidden === 'hidden' ? 'selected' : ''}>Hidden</option></select>
      <span class="small muted">${items.length} of ${data.total} pictures</span>
    </div>
    ${canEdit ? '<p class="small muted mt-1">Drag pictures to change their order, then press “Save order”. Featured pictures always come first.</p>' : '<p class="small muted mt-1">Only the administrator changes the gallery.</p>'}
    <div class="gal-admin mt-1" data-grid>${items.map(card).join('') || '<p class="empty">No pictures here yet.</p>'}</div>`;
}

const card = (it) => `<figure class="gal-card ${it.hidden ? 'is-hidden' : ''}" data-key="${it.key}" ${canEdit ? 'draggable="true"' : ''}>
  <img src="${esc(thumb(it.src))}" alt="" loading="lazy">
  <figcaption>
    <div class="small"><span class="badge">${esc(it.category_label)}</span>${it.featured ? ' <span class="badge info">Featured</span>' : ''}${it.hidden ? ' <span class="badge warn">Hidden</span>' : ''}</div>
    <div class="small strong">${esc(it.title)}</div>
    <div class="small muted">${esc([it.artist, it.project && it.project !== it.title ? it.project : ''].filter(Boolean).join(' · '))}</div>
    ${canEdit ? `<textarea rows="2" maxlength="500" data-cap placeholder="${esc(it.source_caption || 'Caption')}">${esc(it.own_caption || '')}</textarea>
    <div class="flex small"><label class="check"><input type="checkbox" data-feat ${it.featured ? 'checked' : ''}> Featured</label>
      <label class="check"><input type="checkbox" data-hide ${it.hidden ? 'checked' : ''}> Hidden</label>
      <a href="${esc(url(it.href))}" target="_blank" rel="noopener">Source ↗</a></div>` : `<p class="small">${esc(it.caption || '')}</p>`}
  </figcaption></figure>`;

async function save(fig, change) {
  try {
    await invoke('gallery', { action: 'update', key: fig.dataset.key, ...change });
    const it = data.items.find((x) => x.key === fig.dataset.key);
    if (it) { Object.assign(it, change.caption !== undefined ? { own_caption: change.caption || null } : {}, change.hidden !== undefined ? { hidden: change.hidden } : {}, change.featured !== undefined ? { featured: change.featured } : {}); }
    fig.classList.toggle('is-hidden', !!it?.hidden);
    toast('Saved.', 'success');
  } catch (err) { showError(err); }
}

export async function render() {
  setActions('');
  if (new URLSearchParams(location.search).get('tab') === 'showcase') {
    area().innerHTML = `${tabs('showcase')}<div data-showcase></div>`;
    const { render: showcase } = await import('./showcase.js');
    return showcase($('[data-showcase]', area()));
  }
  await load(); draw();
  if (canEdit) setActions('<button type="button" class="btn small" data-save-order>Save order</button>');
  const box = area();
  box.addEventListener('change', async (e) => {
    const f = e.target.closest('[data-f]');
    if (f) { filter[f.dataset.f] = f.value; if (f.dataset.f !== 'hidden') await load(); return draw(); }
    const fig = e.target.closest('[data-key]'); if (!fig) return;
    if (e.target.matches('[data-feat]')) return save(fig, { featured: e.target.checked });
    if (e.target.matches('[data-hide]')) return save(fig, { hidden: e.target.checked });
    if (e.target.matches('[data-cap]')) return save(fig, { caption: e.target.value.trim() });
  });
  let drag = null;
  box.addEventListener('dragstart', (e) => { drag = e.target.closest('[data-key]'); });
  box.addEventListener('dragover', (e) => {
    const over = e.target.closest('[data-key]');
    if (drag && over && over !== drag) { e.preventDefault(); const r = over.getBoundingClientRect(); (e.clientX < r.left + r.width / 2 ? over.before(drag) : over.after(drag)); }
  });
  document.addEventListener('click', async (e) => {
    if (!e.target.closest('[data-save-order]')) return;
    try {
      if (filter.group || filter.category || filter.artist || filter.project || filter.hidden !== 'all') throw new Error('Show all pictures (no filters) before saving the order');
      await invoke('gallery', { action: 'order', ids: $$('[data-key]', box).map((x) => x.dataset.key) });
      toast('Order saved.', 'success'); await load(); draw();
    } catch (err) { showError(err); }
  });
}
