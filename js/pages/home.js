// FILE #601 · Home page · see docs/FILE-MAP.md
/* ==========================================================================
   CRDC — Homepage
   ========================================================================== */
import { $, $$, esc, url, thumb, money, fmtDate, reveal, arrowLink, validate, formData, setBusy, notice, showError, icon } from '../components.js';
import { getSetting, listArtworks, listEntries, listServiceCategories, submitRequest, artCover, artPriceLabel, listCollaborators, listProfessions } from '../database.js';
import { captchaToken } from '../captcha.js';
import { diaryCard, entryDay } from '../journal-view.js';
import { applyDesign } from '../design.js';
import { invoke, supabase } from '../database.js';
import { isConfigured } from '../config.js';

/** Folio numbers (01, 02…) follow the order the sections are shown in, after the design and hidden sections. */
export function folios() {
  let n = 0;
  $$('#main > section.folio').forEach((sec) => {
    if (sec.hidden) return;
    const spans = $$('.folio-n', sec);
    const first = n + 1;
    spans.forEach((s) => { n += 1; s.textContent = String(n).padStart(2, '0'); });
    if (spans.length) sec.dataset.folio = `FOLIO ${String(first).padStart(2, '0')}`;
  });
}
const previewing = () => document.documentElement.classList.contains('ds-preview');
/** Show a section that has something to show (in the Design Studio preview, also an empty one, with a note). */
function showSection(key, has, emptyNote) {
  const sec = $(`[data-sec="${key}"]`); if (!sec) return;
  if (has || previewing()) { if (!sec.hasAttribute('data-ds-hidden') || previewing()) sec.hidden = false; }
  if (!has && previewing()) $('.wrap', sec).insertAdjacentHTML('beforeend', `<p class="small muted mt-2">${esc(emptyNote)} (This section stays hidden on the website until then.)</p>`);
  folios();
}

/* Student Collaborations and Collaborators' Artwork: slideshows of the works CRDC picked (Admin → Gallery →
   Homepage slideshows). Nothing is added automatically; the server drops any pick that is no longer public. */
let showcaseData = null;
const showcase = () => (showcaseData ||= invoke('gallery', { action: 'showcase' }).catch(() => ({})));
async function showcaseSection(key, group, boxSel, label, emptyNote) {
  const box = $(boxSel); if (!box) return;
  const g = (await showcase())[group] || {};
  const items = g.published ? g.items || [] : [];
  if (items.length) { const { slideshow } = await import('../showcase.js'); slideshow(box, { items, interval: g.interval, transition: g.transition, label }); }
  showSection(key, items.length > 0, emptyNote);
}
const students = () => showcaseSection('students', 'students', '[data-students]', 'Student collaborators’ work', 'Choose student work in Admin → Gallery → Homepage slideshows and publish the slideshow.');
const collabWorks = () => showcaseSection('collabworks', 'artists', '[data-collabworks]', 'Artist collaborators’ work', 'Choose collaborators’ artwork in Admin → Gallery → Homepage slideshows and publish the slideshow.');

/** CRDC in numbers: counted by the server from the database (Settings → Homepage statistics). */
async function stats() {
  const box = $('[data-stats]'); if (!box) return;
  const r = await invoke('stats', {}).catch(() => null);
  const items = r?.items || [];
  if (r) {
    $('[data-stats-title]').textContent = r.title;
    const intro = $('[data-stats-intro]'); intro.textContent = r.intro || ''; intro.hidden = !r.intro;
  }
  const fmt = (v) => (typeof v === 'number' ? v.toLocaleString('en-IN') : v);
  box.innerHTML = items.map((it, i) => `<div class="stat reveal" style="--d:${i * 0.06}s"><dt>${esc(it.label)}</dt><dd>${esc(fmt(it.value))}</dd></div>`).join('');
  showSection('stats', items.length > 0, 'No numbers to show yet.');
  reveal($('[data-sec="stats"]'));
}

/** Fill [data-bind] elements with editable text from Admin → Website → Homepage */
export function bindText(data, scope = document) {
  $$('[data-bind]', scope).forEach((el) => { const v = data[el.dataset.bind]; if (v) el.textContent = v; });
}

export function workCard(a) {
  const img = artCover(a);
  const label = artPriceLabel(a);
  const price = label === null ? money(a.price_paise) : label;
  return `<a class="work-card" href="${url('artwork.html?slug=' + encodeURIComponent(a.slug))}">
    <div class="frame ratio-4x5 contain"><img src="${esc(thumb(img))}" alt="${esc(a.title)}, ${esc(a.medium || '')}" loading="lazy"></div>
    <h3>${esc(a.title)}</h3>
    <div class="meta">${esc([a.medium, a.dimensions, a.year].filter(Boolean).join(' · '))}</div>
    <span class="price">${price}</span></a>`;
}

/** Our Collaborators: the people the administrator featured, and the photographs chosen for the homepage. */
async function ourCollaborators() {
  const box = $('[data-our-collaborators]');
  if (!box) return;
  const people = await listCollaborators({ featured: true, limit: 8 });
  if (!people.length) return;
  const profs = await listProfessions().catch(() => []);
  const { collaboratorCard } = await import('./collaborators.js');
  const pics = people.flatMap((c) => (c.photos || []).filter((p) => p?.src && p.featured && p.public !== false).map((p) => ({ ...p, who: c }))).slice(0, 8);
  box.innerHTML = `<div class="oc-head"><div><p class="eyebrow">Our Collaborators</p><h3 class="h3 mb-0">Made in company.</h3></div>
      <a class="link-arrow" href="${url('collaborators.html')}">All collaborators ${icon.arrow}</a></div>
    <div class="grid grid-4 mt-1">${people.map((c) => collaboratorCard(c, profs.find((p) => p.id === c.profession_id)?.name)).join('')}</div>
    ${pics.length ? `<div class="collab-strip mt-3">${pics.map((p) => `<a class="frame ratio-1" href="${url('collaborator.html?slug=' + encodeURIComponent(p.who.slug))}" title="${esc(p.caption || p.who.name)}"><img src="${esc(thumb(p.src))}" alt="${esc(p.caption || p.who.name)}" loading="lazy"></a>`).join('')}</div>` : ''}`;
  box.hidden = false;
}

export function leafCard(e, href, dark = false) {
  return `<a class="leaf ${dark ? 'dark' : ''}" href="${esc(href)}">
    <div class="leaf-top"><span>${esc(e.category || e.collection)}</span><span>${esc(e.publish_at ? fmtDate(e.publish_at) : e.data?.year || '')}</span></div>
    <h3>${esc(e.title)}</h3><p>${esc(e.summary || e.subtitle || '')}</p>
    <div class="leaf-foot"><span class="muted">Read</span>${icon.arrow.replace('<svg', '<svg width="22"')}</div></a>`;
}

// Spectrum used by the subtraction-disc diagram, and the tint observed when
// each colour is removed (from the absorbed-colour research).
const SPECTRUM = [['Red', '#d42a2b'], ['Orange', '#ef7f1e'], ['Yellow', '#f4d11e'], ['Green', '#2ea64f'], ['Blue', '#24b2e4'], ['Indigo', '#3a3fa5'], ['Violet', '#7b2f9e']];
const OBSERVED = { Red: ['greyish green', '#7d9a84'], Orange: ['greyish blue', '#7f93ad'], Yellow: ['greyish purple', '#8e7f9d'], Green: ['greyish red', '#a8817c'], Blue: ['greyish magenta', '#a07f97'], Indigo: ['greyish orange', '#b09479'], Violet: ['greyish yellow', '#aea37c'] };

export function discs() {
  return SPECTRUM.map(([name]) => {
    const rest = SPECTRUM.filter(([n]) => n !== name);
    const step = 360 / rest.length;
    const grad = rest.map(([, c], i) => `${c} ${i * step}deg ${(i + 1) * step}deg`).join(',');
    const [label, tint] = OBSERVED[name];
    return `<div class="disc-wrap reveal"><div class="disc" style="background:conic-gradient(${grad})" role="img" aria-label="Disc without ${name.toLowerCase()}"></div>
      <div class="disc-label">${name} off</div><div class="disc-result" style="background:${tint}" title="Observed: ${label}"></div><div class="disc-label" style="text-transform:none;letter-spacing:0">${label}</div></div>`;
  }).join('');
}

async function heroSlideshow(home) {
  const box = $('[data-hero-media]'); const cap = $('[data-hero-caption]');
  const imgs = home.hero_images || [];
  if (imgs.length < 2) return;
  box.innerHTML = imgs.map((src, i) => `<figure class="${i === 0 ? 'is-active' : ''}"><img src="${esc(url(src))}" alt="" ${i ? 'loading="lazy"' : 'fetchpriority="high"'}></figure>`).join('');
  if (matchMedia('(prefers-reduced-motion: reduce)').matches) return;
  let i = 0; const figs = $$('figure', box);
  setInterval(() => {
    figs[i].classList.remove('is-active'); i = (i + 1) % figs.length; figs[i].classList.add('is-active');
    cap.style.opacity = 0; setTimeout(() => { cap.textContent = home.hero_captions?.[i] || ''; cap.style.opacity = 1; }, 700);
  }, 6500);
}

async function wordmark() {
  const box = $('[data-wordmark]');
  try {
    box.innerHTML = await (await fetch(url('assets/logo/crdc-wordmark-split.svg'))).text();
  } catch { box.innerHTML = `<img src="${url('assets/logo/crdc-wordmark-ivory.svg')}" alt="">`; }
  requestAnimationFrame(() => requestAnimationFrame(() => $('.opening').classList.add('is-revealed')));
}

/**
 * The homepage design from Admin → Design Studio. In the studio's preview (index.html?design-preview inside the
 * studio's frame) the studio sends the design being edited instead of the published one.
 */
function design() {
  const preview = new URLSearchParams(location.search).has('design-preview') && window.parent !== window;
  if (!preview) {
    getSetting('design:home').then((d) => { applyDesign(d); folios(); }).catch((e) => console.warn('[crdc] design', e.message));
    return;
  }
  document.documentElement.classList.add('ds-preview');
  let current = null;
  window.addEventListener('message', (e) => {
    if (e.origin !== location.origin || e.source !== window.parent || e.data?.type !== 'crdc-design') return;
    current = e.data.design;
    applyDesign(current, { preview: true, selected: e.data.selected || null });
    folios();
    if (e.data.scroll) document.querySelector(`[data-ds="${CSS.escape(e.data.selected || '')}"]`)?.scrollIntoView({ behavior: 'smooth', block: 'start' });
  });
  // Choosing a section in the preview selects it in the studio; links do not leave the preview.
  document.addEventListener('click', (e) => {
    const sec = e.target.closest('[data-ds]');
    if (e.target.closest('a, button, form')) e.preventDefault();
    if (sec && current) window.parent.postMessage({ type: 'crdc-design-select', id: sec.dataset.ds }, location.origin);
  }, true);
  document.addEventListener('submit', (e) => e.preventDefault(), true);
  window.parent.postMessage({ type: 'crdc-design-ready' }, location.origin);
}

export async function render() {
  wordmark();
  design();
  const [home, about, site] = await Promise.all([getSetting('page:home'), getSetting('page:about'), getSetting('site')]);
  bindText(home);
  heroSlideshow(home);
  $('[data-about-text]').textContent = about.intro;

  $('[data-pillars]').innerHTML = (home.pillars || []).map((p, i) => `
    <div class="pillar reveal" style="--d:${i * 0.08}s"><span class="num">0${i + 1}</span><h3>${esc(p.title)}</h3><p>${esc(p.text)}</p></div>`).join('');

  students().catch((e) => console.warn('[crdc] students', e.message));
  collabWorks().catch((e) => console.warn('[crdc] collaborators artwork', e.message));
  stats().catch((e) => console.warn('[crdc] stats', e.message));
  if (isConfigured() && !previewing()) import('../advance.js').then((m) => m.start({ getSetting, supabase })).catch((e) => console.warn('[crdc] advance', e.message));

  const [concepts, works, categories, journal, gallery, pubs, materials, research, papers] = await Promise.all([
    listEntries('concepts'), listArtworks({ featured: true, limit: 10 }), listServiceCategories(),
    listEntries('journal', { order: 'date', limit: 5 }), listEntries('gallery', { limit: 8 }), listEntries('publications', { limit: 3 }),
    listEntries('encyclopedia', { limit: 6 }), listEntries('research', { order: 'date', limit: 40 }).catch(() => []),
    listEntries('publications', { category: 'Paper', order: 'date', limit: 3 }).catch(() => []),
  ]);

  // What we are working on: research marked "Ongoing" in Admin → Research. Newly launched papers: publications of type "Paper".
  const ongoing = research.filter((e) => e.data?.stage === 'Ongoing').slice(0, 3);
  $('[data-working]').innerHTML = ongoing.map((e) => leafCard({ ...e, publish_at: null }, url('research-project.html?slug=' + encodeURIComponent(e.slug)))).join('');
  showSection('working', ongoing.length > 0, 'Mark research as “Ongoing” to show it here.');
  $('[data-papers]').innerHTML = papers.map((p) => leafCard({ ...p, category: p.data?.year ? `Paper · ${p.data.year}` : 'Paper', publish_at: p.publish_at }, url('publications.html#' + p.slug))).join('');
  showSection('papers', papers.length > 0, 'Publications of the type “Paper” appear here.');

  $('[data-ideas]').innerHTML = concepts.map((c) => `<li class="reveal"><a href="${url('concept.html?slug=' + c.slug)}">${esc(c.title)}</a><span>${esc(c.subtitle || '')}</span></li>`).join('');

  const rail = $('[data-featured]');
  rail.innerHTML = works.map(workCard).join('');
  $('[data-rail-prev]').onclick = () => rail.scrollBy({ left: -rail.clientWidth * 0.8, behavior: 'smooth' });
  $('[data-rail-next]').onclick = () => rail.scrollBy({ left: rail.clientWidth * 0.8, behavior: 'smooth' });

  $('[data-discs]').innerHTML = discs();
  $('[data-swatches]').innerHTML = materials.map((m) => `<a class="swatch reveal" href="${url('encyclopedia.html#' + m.slug)}"><div class="chipc" style="background:${esc(m.data?.color || '#999')}"></div><strong>${esc(m.title)}</strong><span>${esc(m.category)}</span></a>`).join('');
  const video = $('[data-autoplay]');
  new IntersectionObserver(([e]) => { if (e.isIntersecting) video.play().catch(() => {}); else video.pause(); }, { threshold: 0.4 }).observe(video);

  // Consultancy rows with a floating image preview that follows the pointer
  $('[data-services]').innerHTML = categories.map((c, i) => `
    <a class="service-row reveal" href="${url('consultancy.html#' + c.slug)}" data-preview="${esc(thumb(c.image))}">
      <span class="num">${String(i + 1).padStart(2, '0')}</span><h3>${esc(c.title)}</h3><p>${esc(c.summary)}</p><span class="arrow">${icon.arrow}</span></a>`).join('');
  const prev = $('.hover-preview'); const pimg = $('img', prev);
  $$('[data-preview]').forEach((row) => {
    row.addEventListener('mouseenter', () => { pimg.src = row.dataset.preview; prev.classList.add('is-on'); });
    row.addEventListener('mouseleave', () => prev.classList.remove('is-on'));
    row.addEventListener('mousemove', (e) => { prev.style.left = e.clientX + 'px'; prev.style.top = e.clientY + 'px'; });
  });

  // Daily Journal: the most recent days, picture-led (the first one large).
  journal.sort((a, b) => entryDay(b).localeCompare(entryDay(a)));
  $('[data-journal]').innerHTML = journal.length ? journal.map((p) => diaryCard(p, url('post.html?slug=' + encodeURIComponent(p.slug)))).join('') : '<p class="empty">The first entries are being written.</p>';

  $('[data-gallery]').innerHTML = gallery.slice(0, 8).map((g) => `
    <button class="tile" data-lightbox="home" data-src="${esc(url(g.cover))}" data-title="${esc(g.title)}" data-caption="${esc(g.summary || '')}">
      <img src="${esc(thumb(g.cover))}" alt="${esc(g.title)}" loading="lazy"><span class="tile-cap"><strong>${esc(g.title)}</strong><span>${esc(g.summary || '')}</span></span></button>`).join('');

  ourCollaborators().catch((e) => console.warn('[crdc] collaborators', e.message));

  $('[data-publications]').innerHTML = pubs.length ? pubs.map((p) => leafCard({ ...p, category: p.category, publish_at: null }, url('publications.html#' + p.slug))).join('') : '<p class="empty">Forthcoming.</p>';

  $('[data-contact]').innerHTML = [['Email', `<a href="mailto:${esc(site.email)}">${esc(site.email)}</a>`], site.phone && ['Telephone', esc(site.phone)], ['Studio', esc(site.address)], ['Hours', esc(site.hours)]]
    .filter(Boolean).map(([k, v]) => `<dt>${k}</dt><dd>${v}</dd>`).join('');

  const form = $('[data-quick-enquiry]');
  form.addEventListener('submit', async (e) => {
    e.preventDefault();
    const status = $('[data-form-status]', form);
    if (form.website.value || !validate(form)) return;
    const d = formData(form); const btn = $('button[type=submit]', form);
    setBusy(btn, true, 'Sending…');
    try {
      await submitRequest('enquiry', { name: d.name, email: d.email, subject: 'Website enquiry', data: { message: d.message }, captcha_token: await captchaToken(form) });
      form.reset(); status.innerHTML = notice('success', 'Thank you.', ' Your message has been received. A confirmation has been sent to your email.');
    } catch (err) { showError(err, status); }
    setBusy(btn, false);
  });
  reveal();
}
