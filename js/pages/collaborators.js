// FILE #608 · Our Collaborators: list by profession, profile and story page · see docs/FILE-MAP.md
/* ==========================================================================
   CRDC — Our Collaborators
   collaborators.html                 everyone, filterable by profession and status
   collaborators.html?profession=<slug>  one profession category
   collaborator.html?slug=<slug>      one collaborator: profile and the story of the work together
   Only published profiles are listed, and only photographs marked Public reach
   visitors (the server removes the rest: api/lib/Collaborators.php).
   ========================================================================== */
import { $, $$, esc, url, thumb, qs, safeHTML, arrowLink, reveal, bindLightbox, fmtDate } from '../components.js';
import { listCollaborators, getCollaborator, listProfessions } from '../database.js';
import { videoHTML, enhanceVideos } from '../editor/videoplay.js';

const view = () => $('[data-view]');
const STATUS = { active: 'Active', ongoing: 'Ongoing', completed: 'Completed', paused: 'Paused', past: 'Past collaborator' };
const strip = (html) => String(html || '').replace(/<[^>]+>/g, ' ').replace(/\s+/g, ' ').trim();
const since = (d) => (d ? fmtDate(d, { month: 'long', year: 'numeric' }) : '');
const photos = (c) => (c.photos || []).map((p) => (typeof p === 'string' ? { src: p } : p)).filter((p) => p.src && p.public !== false);

/** A collaborator card (also used on the homepage). */
export const collaboratorCard = (c, profName = '') => `<a class="work-card collab-card" href="${url('collaborator.html?slug=' + encodeURIComponent(c.slug))}">
    <div class="frame ratio-1">${c.photo || photos(c)[0] ? `<img src="${esc(thumb(c.photo || photos(c)[0].src))}" alt="" loading="lazy">` : `<span class="collab-initial" aria-hidden="true">${esc((c.name || '?').slice(0, 1))}</span>`}</div>
    <h3>${esc(c.name)}</h3><div class="meta">${esc([profName || c.profession, c.organisation].filter(Boolean).join(' · '))}</div>
    ${c.description ? `<p class="small muted mt-05">${esc(strip(c.description).slice(0, 140))}${strip(c.description).length > 140 ? '…' : ''}</p>` : ''}</a>`;

async function listPage() {
  const [profs, people] = await Promise.all([listProfessions().catch(() => []), listCollaborators()]);
  const want = qs('profession');
  const prof = want ? profs.find((p) => p.slug === want) : null;
  if (prof) document.title = `${prof.name} — Our Collaborators — CRDC`;
  const nameOf = (id) => profs.find((p) => p.id === id)?.name || '';
  const box = view();
  box.innerHTML = `<section class="section is-ivory"><div class="wrap">
    <div class="filters" role="group" aria-label="Filter collaborators">
      <label class="small">Profession <select data-f-prof><option value="">All professions</option>${profs.map((p) => `<option value="${esc(p.slug)}" ${prof?.id === p.id ? 'selected' : ''}>${esc(p.name)} (${p.count})</option>`).join('')}</select></label>
      <label class="small">Collaboration <select data-f-status><option value="">Any</option>${Object.entries(STATUS).map(([k, l]) => `<option value="${k}">${esc(l)}</option>`).join('')}</select></label>
    </div>
    ${prof?.description ? `<p class="lede mt-1">${esc(prof.description)}</p>` : ''}
    <div class="grid grid-4 mt-2" data-people></div>
  </div></section>
  <section class="section is-parchment"><div class="wrap band"><h2>Work with CRDC?</h2><div class="flex"><a class="btn" href="${url('collaborations.html')}">Propose a collaboration</a></div></div></section>`;
  const draw = () => {
    const p = profs.find((x) => x.slug === $('[data-f-prof]', box).value);
    const st = $('[data-f-status]', box).value;
    const shown = people.filter((c) => (!p || c.profession_id === p.id) && (!st || c.collab_status === st));
    $('[data-people]', box).innerHTML = shown.map((c) => collaboratorCard(c, nameOf(c.profession_id))).join('') || '<p class="empty">No collaborators to show yet.</p>';
    reveal(box);
  };
  $('[data-f-prof]', box).onchange = (e) => { history.replaceState(null, '', e.target.value ? `?profession=${encodeURIComponent(e.target.value)}` : location.pathname); draw(); };
  $('[data-f-status]', box).onchange = draw;
  draw();
}

const block = (title, html) => (strip(html) || /<img|<video|<iframe/.test(html || '') ? `<section class="collab-block mt-3"><h2 class="h4">${esc(title)}</h2><div class="prose">${safeHTML(html)}</div></section>` : '');

async function profilePage() {
  const c = await getCollaborator(qs('slug') || '');
  if (!c) { view().innerHTML = `<section class="page-hero"><div class="wrap"><h1>This collaborator is not available.</h1><p class="mt-2">${arrowLink('collaborators.html', 'All collaborators')}</p></div></section>`; return; }
  document.title = `${c.name} — Our Collaborators — CRDC`;
  document.body.dataset.hero = ''; window.crdcHeaderRefresh?.();   // no dark hero on this page: keep the header readable
  const profs = await listProfessions().catch(() => []);
  const prof = profs.find((p) => p.id === c.profession_id);
  const pics = photos(c);
  const portrait = c.photo || pics[0]?.src || '';
  const vids = (c.videos || []).filter((v) => v.src);
  const works = (c.works || []).map((w) => (typeof w === 'string' ? { src: w } : w)).filter((w) => w.src);
  const links = [c.website && ['Website', c.website], ...(c.social || []).map((s) => [s.label || 'Link', s.url])].filter(Boolean);
  view().innerHTML = `<section class="section is-ivory collab-page"><div class="wrap">
    <nav class="breadcrumbs"><a href="${url('collaborators.html')}">Our Collaborators</a>${prof ? `<span>/</span><a href="${url('collaborators.html?profession=' + encodeURIComponent(prof.slug))}">${esc(prof.name)}</a>` : ''}<span>/</span><span aria-current="page">${esc(c.name)}</span></nav>
    <div class="${portrait ? 'split top' : 'wrap-narrow'} mt-1">
      ${portrait ? `<div class="frame ratio-4x5"><img src="${esc(url(portrait))}" alt="${esc(c.name)}"></div>` : ''}
      <div>
        <p class="eyebrow">${esc(prof?.name || c.profession || 'Collaborator')}</p><h1 class="h2">${esc(c.name)}</h1>
        <dl class="specs mt-1">${[['Organisation', c.organisation], ['Location', c.location], ['Collaboration', STATUS[c.collab_status]], ['Working with CRDC since', since(c.start_date)]]
          .filter(([, v]) => v).map(([k, v]) => `<dt>${esc(k)}</dt><dd>${esc(v)}</dd>`).join('')}</dl>
        ${c.description ? `<p class="lede mt-1">${esc(c.description)}</p>` : ''}
        ${links.length ? `<ul class="plain flex mt-1">${links.map(([l, h]) => `<li><a href="${esc(h)}" target="_blank" rel="noopener noreferrer">${esc(l)} ↗</a></li>`).join('')}</ul>` : ''}
      </div>
    </div>
    <div class="wrap-narrow">
      ${block('Biography', c.biography)}
      ${block('The story of our collaboration', c.story)}
      ${block('Their work', c.their_work)}
      ${block('Their contribution to CRDC', c.contribution)}
      ${block('CRDC’s contribution to their work', c.crdc_contribution)}
      ${block('Projects completed together', c.projects_completed)}
      ${block('Ongoing projects', c.projects_ongoing)}
      ${block('Looking ahead', c.future_plans)}
    </div>
  </div></section>
  ${works.length ? `<section class="section is-parchment"><div class="wrap"><p class="eyebrow">Selected work</p>
    <div class="grid grid-3 mt-1">${works.map((w, i) => `<figure><button class="frame ratio-1" data-lightbox="works" data-src="${esc(url(w.src))}" data-title="${esc(c.name)}" data-caption="${esc(w.caption || '')}"><img src="${esc(thumb(w.src))}" alt="${esc(w.caption || `${c.name}, work ${i + 1}`)}" loading="lazy"></button>${w.caption ? `<figcaption class="small muted">${esc(w.caption)}</figcaption>` : ''}</figure>`).join('')}</div></div></section>` : ''}
  ${pics.length || vids.length ? `<section class="section is-ivory"><div class="wrap"><p class="eyebrow">Photographs${vids.length ? ' and films' : ''}</p>
    ${pics.length ? `<div class="grid grid-3 mt-1">${pics.map((p, i) => `<figure><button class="frame ratio-1" data-lightbox="photos" data-src="${esc(url(p.src))}" data-title="${esc(c.name)}" data-caption="${esc(p.caption || '')}"><img src="${esc(thumb(p.src))}" alt="${esc(p.caption || `${c.name}, photograph ${i + 1}`)}" loading="lazy"></button>${p.caption ? `<figcaption class="small muted">${esc(p.caption)}</figcaption>` : ''}</figure>`).join('')}</div>` : ''}
    ${vids.map((v) => `<div class="mt-2">${videoHTML({ src: url(v.src), poster: v.poster ? url(v.poster) : '', recipe: v.recipe || null, display: v.display || '', caption: v.caption || '' })}</div>`).join('')}
  </div></section>` : ''}
  <section class="section is-parchment"><div class="wrap band"><h2>More collaborators</h2><div class="flex">${arrowLink(prof ? 'collaborators.html?profession=' + encodeURIComponent(prof.slug) : 'collaborators.html', prof ? `More in ${prof.name}` : 'All collaborators')}</div></div></section>`;
  bindLightbox(view());
  enhanceVideos(view());
  reveal(view());
}

export async function render(page) {
  if (page === 'collaborator') return profilePage();
  return listPage();
}
