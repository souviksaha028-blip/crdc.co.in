// FILE #750 · Homepage slideshows: pick student and artist collaborators' work · see docs/FILE-MAP.md
/* ==========================================================================
   CRDC Admin — Gallery → Homepage slideshows (third addendum §14)
   For each slideshow (Student collaborators, Artist collaborators) the
   administrator picks a few works, puts them in order, sets the time on each
   slide and the transition, previews it and publishes or unpublishes it.
   Only work that is already public can be picked, and the server checks
   each pick again whenever the homepage shows it (api/lib/Gallery.php).
   Saved in site_settings 'home_showcase' (cleaned by Gallery::cleanShowcase).
   ========================================================================== */
import { $, $$, esc, thumb, toast, showError, dialog } from '../components.js';
import { invoke, getSetting, saveSetting } from '../database.js';
import { ctx } from './shell.js';

const KEY = 'home_showcase';
const GROUPS = [
  ['students', 'Student collaborators’ work', 'Published student work (Student Community). The homepage section “Student collaborations”.'],
  ['artists', 'Artist collaborators’ work', 'Published artworks by collaborators whose “public” switch is on. The homepage section “Collaborators’ Artwork”.'],
];
const blank = () => ({ published: false, interval: 5, transition: 'fade', items: [] });

let set = {}; let cand = { students: [], artists: [], max: 6 }; let dirty = false;
const byId = (g, id) => cand[g].find((c) => c.id === id);

function groupHTML([g, title, note]) {
  const s = set[g];
  const picked = s.items.map((id) => byId(g, id)).filter(Boolean);
  const gone = s.items.length - picked.length;
  const free = cand[g].filter((c) => !s.items.includes(c.id));
  return `<fieldset class="showcase-admin card mt-2" data-g="${g}">
    <legend class="h4">${esc(title)}</legend>
    <p class="small muted">${esc(note)} Pick about 3 or 4 (at most ${cand.max}).</p>
    <div class="flex mt-1 showcase-settings">
      <label class="check"><input type="checkbox" data-k="published" ${s.published ? 'checked' : ''}> Published on the homepage</label>
      <label>Each slide <select data-k="interval">${[3, 4, 5, 6, 8, 10, 12, 15].map((n) => `<option value="${n}" ${s.interval === n ? 'selected' : ''}>${n} seconds</option>`).join('')}</select></label>
      <label>Transition <select data-k="transition"><option value="fade" ${s.transition === 'fade' ? 'selected' : ''}>Fade</option><option value="slide" ${s.transition === 'slide' ? 'selected' : ''}>Slide</option></select></label>
    </div>
    <ol class="showcase-picked mt-1">${picked.map((c, i) => `<li data-id="${esc(c.id)}"><img src="${esc(thumb(c.src))}" alt=""><span><strong>${esc(c.title)}</strong><br><span class="small muted">${esc([c.artist, c.meta].filter(Boolean).join(' · '))}</span></span>
      <span class="showcase-row-btns"><button type="button" class="link small" data-up ${i ? '' : 'disabled'} aria-label="Move ${esc(c.title)} up">↑</button><button type="button" class="link small" data-down ${i < picked.length - 1 ? '' : 'disabled'} aria-label="Move ${esc(c.title)} down">↓</button><button type="button" class="link small" data-remove>Remove</button></span></li>`).join('') || '<li class="empty small">Nothing picked yet: this section stays hidden on the homepage.</li>'}</ol>
    ${gone ? `<p class="small muted">${gone} earlier pick${gone === 1 ? ' is' : 's are'} no longer public and will be left out when you save.</p>` : ''}
    <div class="flex mt-1">
      <select data-add aria-label="Add a work" ${free.length && picked.length < cand.max ? '' : 'disabled'}><option value="">${free.length ? 'Add a work…' : 'No other public work to add'}</option>${free.map((c) => `<option value="${esc(c.id)}">${esc(c.title)}${c.artist ? ' — ' + esc(c.artist) : ''}</option>`).join('')}</select>
      <button type="button" class="btn ghost small" data-preview ${picked.length ? '' : 'disabled'}>Preview</button>
    </div>
  </fieldset>`;
}

function draw(el) {
  $('[data-groups]', el).innerHTML = GROUPS.map(groupHTML).join('');
  $('[data-dirty]', el).hidden = !dirty;
}

export async function render(el) {
  if (!ctx.isAdmin()) { el.innerHTML = '<p class="muted">Only the administrator chooses the homepage slideshows.</p>'; return; }
  const [stored, c] = await Promise.all([getSetting(KEY).catch(() => ({})), invoke('gallery', { action: 'showcase_candidates' })]);
  cand = c;
  for (const [g] of GROUPS) set[g] = { ...blank(), ...(stored?.[g] || {}), items: [...(stored?.[g]?.items || [])] };
  el.innerHTML = `<p class="small muted">Choose which student and artist collaborators’ works appear in the two homepage slideshows. Only published work that may be shown publicly can be picked; nothing is added on its own.</p>
    <div data-groups></div>
    <div class="flex mt-2"><button type="button" class="btn" data-save>Save slideshows</button><span class="small muted" data-dirty hidden>Unsaved changes</span></div>`;
  draw(el);
  const change = (fn) => { fn(); dirty = true; draw(el); };
  el.addEventListener('change', (e) => {
    const box = e.target.closest('[data-g]'); if (!box) return;
    const s = set[box.dataset.g];
    if (e.target.matches('[data-k="published"]')) change(() => { s.published = e.target.checked; });
    else if (e.target.matches('[data-k="interval"]')) change(() => { s.interval = Number(e.target.value); });
    else if (e.target.matches('[data-k="transition"]')) change(() => { s.transition = e.target.value; });
    else if (e.target.matches('[data-add]') && e.target.value) change(() => { s.items = s.items.filter((id) => byId(box.dataset.g, id)); s.items.push(e.target.value); });
  });
  el.addEventListener('click', async (e) => {
    const box = e.target.closest('[data-g]');
    if (box) {
      const g = box.dataset.g; const s = set[g];
      const li = e.target.closest('[data-id]');
      const live = () => { s.items = s.items.filter((id) => byId(g, id)); };
      if (li && e.target.closest('[data-remove]')) return change(() => { live(); s.items = s.items.filter((id) => id !== li.dataset.id); });
      if (li && (e.target.closest('[data-up]') || e.target.closest('[data-down]'))) {
        return change(() => { live(); const i = s.items.indexOf(li.dataset.id); const j = i + (e.target.closest('[data-up]') ? -1 : 1); if (i >= 0 && j >= 0 && j < s.items.length) [s.items[i], s.items[j]] = [s.items[j], s.items[i]]; });
      }
      if (e.target.closest('[data-preview]')) {
        try {
          const r = await invoke('gallery', { action: 'showcase', preview: { [g]: { ...s, published: true } } });
          const p = dialog({ title: `Preview: ${GROUPS.find(([k]) => k === g)[1]}`, body: '<div class="showcase-preview" data-preview-box></div>' });
          const { slideshow } = await import('../showcase.js');
          const stop = slideshow($$('[data-preview-box]').pop(), { items: r[g].items, interval: s.interval, transition: s.transition, label: 'Preview' });
          p.then(stop);
        } catch (err) { showError(err); }
      }
      return;
    }
    if (e.target.closest('[data-save]')) {
      try {
        const value = {};
        for (const [g] of GROUPS) value[g] = { ...set[g], items: set[g].items.filter((id) => byId(g, id)) };
        await saveSetting(KEY, value);
        for (const [g] of GROUPS) set[g] = value[g];
        dirty = false; draw(el); toast('Slideshows saved.', 'success');
      } catch (err) { showError(err); }
    }
  });
}
