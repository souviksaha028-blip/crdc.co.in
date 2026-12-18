// FILE #610 · Category pages built from Admin → Site structure (and the Custom Material List) · see docs/FILE-MAP.md
/* ==========================================================================
   CRDC — Category page  (pages/topic/topic.html?c=<slug>[&p=<post>])
   Any heading or subheading the administrator adds in Admin → Site structure
   gets this page: its description, its sub-categories and its own posts.
   materialCard() draws one entry of the Custom Material Development catalogue
   (shown on materials.html); the old list address here forwards there.
   ========================================================================== */
import { $, esc, url, thumb, qs, safeHTML, fmtDate, arrowLink, reveal, icon, bindLightbox } from '../components.js';
import { getCategory, listCategoryEntries, listEntries } from '../database.js';
import { leafCard } from './home.js';

const view = () => $('[data-view]');
const setMeta = (title, desc) => {
  document.title = `${title} — CRDC`;
  for (const [sel, v] of [['meta[name=description]', desc], ['meta[property="og:description"]', desc], ['meta[property="og:title"]', `${title} — CRDC`]]) {
    if (v) document.querySelector(sel)?.setAttribute('content', v);
  }
};
const hero = (eyebrow, title, lede) => {
  $('[data-hero-eyebrow]').textContent = eyebrow || '';
  $('[data-hero-title]').textContent = title || '';
  $('[data-hero-lede]').textContent = lede || '';
};
const notFound = () => {
  hero('Not found', 'This page is not available.', 'It may have been moved, or is not yet published.');
  view().innerHTML = `<section class="section"><div class="wrap">${arrowLink('index.html', 'Back to the homepage')}</div></section>`;
};

const lines = (v) => (Array.isArray(v) ? v : String(v || '').split('\n')).map((x) => String(x).trim()).filter(Boolean);

const src = (p) => (typeof p === 'string' ? p : p?.src || '');
const VIDEO_HOST = /^https:\/\/(www\.)?(youtube\.com|youtu\.be|player\.vimeo\.com|vimeo\.com)\//;

/* A material CRDC developed (Custom Material Development catalogue): photographs, videos, description,
   materials used, technique, applications, specifications, project examples, history, documents, enquiry. */
export function materialCard(m, { enquire = null } = {}) {
  const d = m.data || {};
  const specs = lines(d.specifications).map((l) => l.split(/:\s*/));
  const photos = [m.cover, ...(m.gallery || [])].map(src).filter(Boolean);
  const docs = (d.documents || []).filter((x) => x?.url || typeof x === 'string');
  const videos = (d.videos || []).filter((v) => v?.url);
  const examples = (d.examples || []).filter((x) => x?.title || x?.text);
  const open = d.enquiry !== 'closed';
  return `<article class="material reveal" id="${esc(m.slug)}">
    ${photos.length ? `<div class="material-photos">${photos.slice(0, 6).map((p, i) => `<button class="tile tile-free" data-lightbox="m-${esc(m.slug)}" data-src="${esc(url(p))}" data-title="${esc(m.title)}">
      <img src="${esc(thumb(p))}" alt="${i ? '' : esc(m.title)}" loading="lazy"></button>`).join('')}</div>` : ''}
    <div class="material-text">
      ${m.category ? `<p class="eyebrow">${esc(m.category)}</p>` : ''}<h2>${esc(m.title)}</h2>
      ${d.developed_for ? `<p class="small"><span class="badge info">Developed for ${esc(d.developed_for)}</span></p>` : ''}
      ${m.summary ? `<p class="lede">${esc(m.summary)}</p>` : ''}
      ${m.body ? `<div class="prose">${safeHTML(m.body)}</div>` : ''}
      ${lines(d.materials_used).length ? `<h3 class="h5 mt-2">Materials used</h3><ul>${lines(d.materials_used).map((a) => `<li>${esc(a)}</li>`).join('')}</ul>` : ''}
      ${d.technique ? `<h3 class="h5 mt-2">Technique and process</h3><div class="prose">${safeHTML(d.technique)}</div>` : ''}
      ${specs.length ? `<h3 class="h5 mt-2">Specifications</h3><dl class="spec-list">${specs.map(([k, ...v]) => v.length ? `<dt>${esc(k)}</dt><dd>${esc(v.join(': '))}</dd>` : `<dd class="full">${esc(k)}</dd>`).join('')}</dl>` : ''}
      ${m.data?.history ? `<h3 class="h5 mt-2">Research history</h3><div class="prose">${safeHTML(m.data.history)}</div>` : ''}
      ${lines(d.applications).length ? `<h3 class="h5 mt-2">Applications and uses</h3><ul>${lines(d.applications).map((a) => `<li>${esc(a)}</li>`).join('')}</ul>` : ''}
      ${examples.length ? `<h3 class="h5 mt-2">Project examples</h3><div class="material-examples">${examples.map((x) => `<div class="material-example">${x.image ? `<img src="${esc(thumb(src(x.image)))}" alt="" loading="lazy">` : ''}<div><strong>${esc(x.title || '')}</strong>${x.for ? ` <span class="small muted">· for ${esc(x.for)}</span>` : ''}${x.text ? `<p class="small">${esc(x.text)}</p>` : ''}</div></div>`).join('')}</div>` : ''}
      ${videos.length ? `<h3 class="h5 mt-2">Videos</h3>${videos.map((v) => VIDEO_HOST.test(v.url) ? `<p><a class="link-arrow" href="${esc(v.url)}" target="_blank" rel="noopener">${esc(v.title || 'Watch the video')} ${icon.arrow}</a></p>`
        : `<figure class="material-video"><video src="${esc(url(v.url))}" controls preload="metadata" playsinline></video>${v.title ? `<figcaption class="small muted">${esc(v.title)}</figcaption>` : ''}</figure>`).join('')}` : ''}
      ${docs.length ? `<h3 class="h5 mt-2">Documentation</h3><p>${docs.map((d) => { const u = typeof d === 'string' ? d : d.url; return `<a class="link-arrow" href="${esc(url(u))}" target="_blank" rel="noopener">${esc(d.name || 'Open document')} ${icon.arrow}</a>`; }).join('<br>')}</p>` : ''}
      <div class="summary-row mt-2"><span class="muted">Pricing</span><span>${esc(d.pricing || 'Quoted individually')}</span></div>
      <p class="mt-2">${open ? (enquire ? `<button type="button" class="btn small" data-enquire="${esc(m.slug)}">Ask about ${esc(m.title)}</button>` : arrowLink('materials.html?material=' + encodeURIComponent(m.slug) + '#request', `Ask about ${m.title}`))
        : '<span class="small muted">Not taking enquiries for this material at the moment. You can still ask for a new material below.</span>'}</p>
    </div></article>`;
}

function children(c) {
  if (!c.children?.length) return '';
  return `<section class="section is-ivory"><div class="wrap"><div class="grid grid-3">${c.children.map((k) => `
    <a class="leaf" href="${esc(url(k.href || `topic.html?c=${k.slug}`))}"><div class="leaf-top"><span>${esc(c.title)}</span><span></span></div>
      <h3>${esc(k.title)}</h3><p>${esc(k.note || k.description || '')}</p>
      <div class="leaf-foot"><span class="muted">Open</span>${icon.arrow.replace('<svg', '<svg width="22"')}</div></a>`).join('')}</div></div></section>`;
}

async function post(c, slug) {
  const [e] = await listCategoryEntries(c.id, { slug, limit: 1 });
  if (!e) return notFound();
  hero(c.title, e.title, e.subtitle || e.summary || '');
  setMeta(e.title, e.summary || c.seo_description);
  view().innerHTML = `<article class="section"><div class="wrap wrap-narrow">
    <nav class="breadcrumbs" aria-label="Breadcrumb">${c.parent ? `<a href="${esc(url(c.parent.href || `topic.html?c=${c.parent.slug}`))}">${esc(c.parent.title)}</a><span aria-hidden="true">/</span>` : ''}<a href="${esc(url(`topic.html?c=${c.slug}`))}">${esc(c.title)}</a></nav>
    ${e.cover ? `<img class="mt-2" src="${esc(url(e.cover))}" alt="" style="width:100%;border-radius:var(--radius,6px)">` : ''}
    ${e.publish_at ? `<p class="small muted mt-2">${esc(fmtDate(e.publish_at))}</p>` : ''}
    <div class="prose mt-2">${safeHTML(e.body || '')}</div>
    ${(e.gallery || []).length ? `<div class="masonry mt-2">${e.gallery.map((g) => `<button class="tile tile-free" data-lightbox="post" data-src="${esc(url(g))}"><img src="${esc(thumb(g))}" alt="" loading="lazy"></button>`).join('')}</div>` : ''}
  </div></article>`;
}

export async function render() {
  const slug = qs('c');
  const c = slug ? await getCategory(slug).catch((e) => (e.status === 404 || /not be found/.test(e.message) ? null : Promise.reject(e))) : null;
  if (!c) return notFound();
  const p = qs('p');
  if (p) { await post(c, p); reveal(); bindLightbox(); return; }

  hero(c.parent?.title || 'CRDC', c.title, c.description || '');
  setMeta(c.seo_title || c.title, c.seo_description || c.description);

  let list = '';
  if (c.collection === 'material_list') {
    // The catalogue now lives on the Custom Material Development page (no longer under Research).
    location.replace(url('materials.html') + (location.hash || '#catalogue'));
    return;
  } else if (c.kind === 'posts' || c.kind === 'heading') {
    const rows = await listCategoryEntries(c.id);
    if (rows.length) {
      list = `<section class="section"><div class="wrap"><div class="grid grid-3">${rows.map((e) => leafCard({ ...e, category: e.category || c.title }, url(`topic.html?c=${encodeURIComponent(c.slug)}&p=${encodeURIComponent(e.slug)}`))).join('')}</div></div></section>`;
    } else if (!c.children?.length) {
      list = '<section class="section"><div class="wrap"><p class="empty">Nothing is published here yet.</p></div></section>';
    }
  } else if (c.href) {
    location.replace(url(c.href));
    return;
  }
  view().innerHTML = children(c) + list;
  reveal(); bindLightbox();
}
