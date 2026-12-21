// FILE #605 · Artworks shop, artwork page, cart, checkout · see docs/FILE-MAP.md
/* ==========================================================================
   CRDC — Artworks marketplace: listing, artwork page, cart and checkout
   Price modes: fixed (buy online) · on_request · contact.
   The cart only holds references; prices and availability are re-checked
   by the server when payment starts (create_order_hold), which also
   reserves the works so two collectors cannot buy the same piece.
   ========================================================================== */
import { $, $$, esc, url, thumb, qs, money, safeHTML, arrowLink, reveal, icon, notice, showError, setBusy, validate, updateCartCount, configNotice } from '../components.js';
import { listArtworks, getArtwork, listArtworkCategories, getArtworkCategory, listArtworkSeries, getArtworkSeries, listEntries, artImages, artCover, artFlags, listCollaborators, getCollaboratorById } from '../database.js';
import { isConfigured } from '../config.js';
import { currentProfile, loginUrl, profileComplete, completeNotice } from '../session.js';
import { pay } from '../payment.js';
import { workCard } from './home.js';
import { formHTML, bindRequestForm, contactFields } from '../formkit.js';
import { liveDesign } from '../design.js';

const view = () => $('[data-view]');
const CART = 'crdc.cart';
export const cart = {
  get: () => { try { return JSON.parse(localStorage.getItem(CART) || '[]'); } catch { return []; } },
  set: (v) => { localStorage.setItem(CART, JSON.stringify(v)); updateCartCount(); },
  add(slug) { const c = cart.get(); if (!c.includes(slug)) cart.set([...c, slug]); },
  remove(slug) { cart.set(cart.get().filter((s) => s !== slug)); },
};
// Online artwork checkout is switched off: the Razorpay account covers visual-art
// educational consultancy only, so every work is sold by enquiry. (The server
// refuses artwork payments too.) Set ONLINE_ART_SALES = true only if Razorpay
// approves artwork sales on this account.
const ONLINE_ART_SALES = false;
const buyable = (a) => ONLINE_ART_SALES && a.for_sale !== false && a.price_mode === 'fixed' && a.availability === 'available' && !artFlags(a).sold && artFlags(a).showPrice && a.price_paise > 0;

/* ----------------------------------------------------------- listing ---- */
/* Visitors browse ARTWORK CATEGORY → ARTWORK SERIES → INDIVIDUAL ARTWORKS:
   artworks.html · artworks.html?category=<slug> · artworks.html?series=<slug> · artwork.html?slug=<slug> */
const strip = (html) => String(html || '').replace(/<[^>]+>/g, ' ').replace(/\s+/g, ' ').trim();
const crumbs = (parts) => `<nav class="breadcrumbs"><a href="${url('artworks.html')}">Artworks</a>${parts.filter(Boolean).map(([href, label]) => `<span>/</span>${href ? `<a href="${url(href)}">${esc(label)}</a>` : `<span aria-current="page">${esc(label)}</span>`}`).join('')}</nav>`;
const tile = (href, img, title, meta, text) => `<a class="work-card taxon-card" href="${url(href)}">
    <div class="frame ratio-4x5 contain">${img ? `<img src="${esc(thumb(img))}" alt="" loading="lazy">` : ''}</div>
    <h3>${esc(title)}</h3>${meta ? `<div class="meta">${esc(meta)}</div>` : ''}${text ? `<p class="small muted mt-05">${esc(text.slice(0, 160))}${text.length > 160 ? '…' : ''}</p>` : ''}</a>`;
const enquiryBand = `<section class="section is-parchment"><div class="wrap band"><h2>Looking for something made for you?</h2><div class="flex"><a class="btn" href="${url('commissions.html')}">Commission a work</a></div></div></section>`;

/* The Artwork section is the founders' work: Founders' Artwork → Category A, B, C → series → works.
   Collaborators' and students' artwork live in the CRDC Gallery (and artworks.html?by=collaborators). */
const LETTER = (i) => String.fromCharCode(65 + (i % 26));
const galleryNote = `<p class="small muted mt-3">Collaborators’ and student collaborators’ artwork is in the <a href="${url('gallery.html#collaborators')}">CRDC Gallery</a>. All originals are accompanied by a signed certificate of authenticity.</p>`;

async function byPage(by) {
  const [works, people] = await Promise.all([listArtworks({ whose: by }), by === 'collaborators' ? listCollaborators() : Promise.resolve([])]);
  const groups = by === 'collaborators'
    ? people.map((p) => [p, works.filter((w) => w.collaborator_id === p.id)]).filter(([, l]) => l.length)
    : [[null, works]].filter(([, l]) => l.length);
  view().innerHTML = `<section class="section is-ivory"><div class="wrap">
    ${crumbs([[null, by === 'collaborators' ? 'Collaborators’ artwork' : 'Founders’ artwork']])}
    ${groups.map(([p, list]) => `<div class="section-head mt-2"><div><p class="eyebrow">${p ? 'Collaborator' : 'Founders’ Artwork'}</p><h2>${p ? `<a href="${url('collaborator.html?slug=' + encodeURIComponent(p.slug))}">${esc(p.name)}</a>` : 'Founders’ artwork'}</h2></div></div>
      <div class="grid grid-3">${list.map(workCard).join('')}</div>`).join('') || '<p class="empty mt-2">No artworks here yet.</p>'}
  </div></section>${enquiryBand}`;
  reveal(view());
}

async function artworks() {
  if (qs('series')) return seriesPage(qs('series'));
  if (qs('category')) return categoryPage(qs('category'));
  if (['founder', 'collaborators'].includes(qs('by'))) return byPage(qs('by'));
  const [cats, works] = await Promise.all([listArtworkCategories(), listArtworks({ whose: 'founder' })]);
  const count = (c) => works.filter((w) => w.category_id === c.id).length;
  const coverOf = (c) => c.cover || artCover(works.find((w) => w.category_id === c.id && artCover(w)) || {});
  const founders = cats.filter((c) => c.founders);
  const more = cats.filter((c) => !c.founders && count(c));   // older categories disappear once their works have moved
  const catTile = (c, i) => `<a class="work-card taxon-card founders-card" href="${url('artworks.html?category=' + encodeURIComponent(c.slug))}">
      <div class="frame ratio-4x5 contain">${coverOf(c) ? `<img src="${esc(thumb(coverOf(c)))}" alt="" loading="lazy">` : `<span class="founders-letter" aria-hidden="true">${LETTER(i)}</span>`}</div>
      <p class="eyebrow mt-1 mb-0">Category ${LETTER(i)}</p><h3>${esc(c.title)}</h3>
      <div class="meta">${count(c) ? `${count(c)} work${count(c) === 1 ? '' : 's'}` : 'Works being added'}</div>
      ${c.summary || c.description ? `<p class="small muted mt-05">${esc(strip(c.summary || c.description).slice(0, 160))}</p>` : ''}</a>`;
  view().innerHTML = `<section class="section is-ivory"><div class="wrap">
    <div class="section-head"><div><p class="eyebrow">Artwork</p><h2>Founders’ Artwork</h2></div></div>
    <div class="grid grid-3 mt-2">${founders.map(catTile).join('') || '<p class="empty">No categories published yet.</p>'}</div>
    ${more.length ? `<div class="section-head mt-3"><div><p class="eyebrow">More works</p><h2 class="h3">Being placed into the categories above.</h2></div></div>
      <div class="grid grid-3 mt-1">${more.map((c) => tile(`artworks.html?category=${encodeURIComponent(c.slug)}`, coverOf(c), c.title, `${count(c)} work${count(c) === 1 ? '' : 's'}`, c.summary || strip(c.description))).join('')}</div>` : ''}
    ${galleryNote}
  </div></section>${enquiryBand}`;
  reveal(view());
}

/* One work, shown in full on the scrolling series page: no need to open it for the basics. */
function workRow(a, i) {
  const f = artFlags(a);
  const imgs = artImages(a);
  const cover = imgs.find((im) => im.cover) || imgs[0];
  const rest = imgs.filter((im) => im !== cover);
  const group = `w-${a.id || a.slug}`;
  const capOf = (im, n) => [VIEW_LABEL[im.view] || '', im.caption].filter(Boolean).join(' — ') || `View ${n + 2}`;
  const forSale = a.for_sale !== false;
  const price = f.sold ? '<span class="badge sold">Sold Out</span>'
    : !forSale ? 'Not for sale' : f.showPrice && a.price_paise > 0 ? esc(money(a.price_paise)) : 'Price on enquiry';
  const status = [f.available && !f.sold && ['Available', 'ok'], f.larger && ['Part of a Larger Work', 'info']].filter(Boolean);
  const enquiry = a.enquiries === false ? null : f.sold ? 'Enquire about similar works' : !forSale ? null : (f.enquirePrice || !f.showPrice) ? 'Enquire for price' : 'Enquire to acquire';
  const href = url('artwork.html?slug=' + encodeURIComponent(a.slug));
  return `<article class="work-row reveal" id="${esc(a.slug)}" style="--d:${Math.min(i, 4) * 0.05}s">
    <div class="work-row-media">
      ${cover ? `<button class="frame contain work-row-main" data-lightbox="${esc(group)}" data-src="${esc(url(cover.src))}" data-title="${esc(a.title)}" data-caption="${esc(cover.caption || [a.medium, a.dimensions, a.year].filter(Boolean).join(' · '))}"><img src="${esc(thumb(cover.src))}" alt="${esc(cover.caption || a.title)}" loading="lazy"></button>` : '<div class="frame contain work-row-main"></div>'}
      ${rest.length ? `<div class="thumbs" aria-label="Supporting photographs">${rest.map((im, n) => `<button class="frame ratio-1" data-lightbox="${esc(group)}" data-src="${esc(url(im.src))}" data-title="${esc(a.title)}" data-caption="${esc(capOf(im, n))}" title="${esc(capOf(im, n))}"><img src="${esc(thumb(im.src))}" alt="${esc(capOf(im, n))}" loading="lazy"></button>`).join('')}</div>` : ''}
    </div>
    <div class="work-row-info">
      <h3>${esc(a.title)}</h3>
      ${a.artist ? `<p class="muted mb-0">${esc(a.artist)}</p>` : ''}
      ${status.length ? `<div class="flex mt-05">${status.map(([l, c]) => `<span class="badge ${c}">${esc(l)}</span>`).join('')}</div>` : ''}
      <dl class="specs mt-1">${[['Year', a.year], ['Medium', a.medium], ['Materials', a.material], ['Dimensions', a.dimensions], ['Edition', a.edition]].filter(([, v]) => v).map(([k, v]) => `<dt>${k}</dt><dd>${esc(v)}</dd>`).join('')}
        <dt>Price</dt><dd>${price}</dd></dl>
      ${a.description ? `<p class="mt-1">${esc(a.description)}</p>` : ''}
      ${a.concept ? `<blockquote class="pull small">${esc(a.concept)}</blockquote>` : ''}
      <div class="flex mt-1">${enquiry ? `<a class="btn small" href="${href}#enquire">${esc(enquiry)}</a>` : ''}<a class="link-arrow" href="${href}">Full record ${icon.arrow}</a></div>
    </div>
  </article>`;
}

const seriesBlock = (s, list, { heading = true } = {}) => `<section class="series-block" id="series-${esc(s.slug)}">
    ${heading ? `<div class="series-head">${s.slug ? `<p class="eyebrow">Series${s.year ? ' · ' + esc(s.year) : ''}</p>` : ''}<h2>${esc(s.title)}</h2>
      ${s.artist_statement || s.introduction ? `<div class="prose small">${safeHTML(s.artist_statement || s.introduction)}</div>` : ''}
      ${s.slug ? `<a class="link-arrow small" href="${url('artworks.html?series=' + encodeURIComponent(s.slug))}">This series on its own ${icon.arrow}</a>` : ''}</div>` : ''}
    ${list.map(workRow).join('') || '<p class="empty">No works published in this series yet.</p>'}
  </section>`;

async function categoryPage(slug) {
  const cat = await getArtworkCategory(slug);
  if (!cat) { notFound('This category is not available.'); return; }
  document.title = `${cat.title} — Artworks — CRDC`;
  const [cats, series, works] = await Promise.all([listArtworkCategories(), listArtworkSeries({ categoryId: cat.id }), listArtworks({ categoryId: cat.id, whose: 'founder' })]);
  const idx = cats.filter((c) => c.founders).findIndex((c) => c.id === cat.id);
  const filled = series.map((s) => [s, works.filter((w) => w.series_id === s.id)]).filter(([, l]) => l.length);
  const loose = works.filter((w) => !w.series_id || !series.some((s) => s.id === w.series_id));
  view().innerHTML = `<section class="section is-ivory series-scroll"><div class="wrap">
    ${crumbs([[null, cat.title]])}
    <div class="section-head mt-1"><div><p class="eyebrow">${idx >= 0 ? `Founders’ Artwork · Category ${LETTER(idx)}` : 'Category'}</p><h1 class="h2">${esc(cat.title)}</h1></div></div>
    ${cat.description ? `<div class="prose wrap-narrow">${safeHTML(cat.description)}</div>` : cat.summary ? `<p class="lede">${esc(cat.summary)}</p>` : ''}
    ${filled.length > 1 ? `<nav class="series-index filters" aria-label="Series in this category">${filled.map(([s]) => `<a class="chip" href="#series-${esc(s.slug)}">${esc(s.title)}</a>`).join('')}${loose.length ? '<a class="chip" href="#series-other">Other works</a>' : ''}</nav>` : ''}
    ${filled.map(([s, l]) => seriesBlock(s, l)).join('')}
    ${loose.length ? seriesBlock({ slug: '', title: filled.length ? 'Other works' : 'Works' }, loose).replace('id="series-"', 'id="series-other"') : ''}
    ${!filled.length && !loose.length ? '<p class="empty mt-2">Works for this category are being added.</p>' : ''}
  </div></section>${enquiryBand}`;
  reveal(view());
}

async function seriesPage(slug) {
  const s = await getArtworkSeries(slug);
  if (!s) { notFound('This series is not available.'); return; }
  document.title = `${s.title} — Artworks — CRDC`;
  const [cats, works] = await Promise.all([listArtworkCategories(), listArtworks({ seriesId: s.id })]);
  const cat = cats.find((c) => c.id === s.category_id);
  const related = s.related_artworks?.length ? await listArtworks({ ids: s.related_artworks }) : [];
  const research = s.related_research?.length ? (await listEntries('research').catch(() => [])).filter((e) => s.related_research.includes(e.slug)) : [];
  const photos = (s.photos || []).map((p) => (typeof p === 'string' ? { src: p } : p)).filter((p) => p.src);
  view().innerHTML = `<section class="section is-ivory series-page series-scroll"><div class="wrap">
    ${crumbs([cat && [`artworks.html?category=${encodeURIComponent(cat.slug)}`, cat.title], [null, s.title]])}
    <div class="split top mt-1">
      <div><p class="eyebrow">Series${s.year ? ' · ' + esc(s.year) : ''}</p><h1 class="h2">${esc(s.title)}</h1>${s.artist ? `<p class="muted">${esc(s.artist)}</p>` : ''}</div>
      ${s.cover ? `<div class="frame contain"><img src="${esc(url(s.cover))}" alt="${esc(s.title)}"></div>` : '<div></div>'}
    </div>
    ${s.artist_statement ? `<div class="artist-statement mt-2"><p class="eyebrow">Artist statement</p><div class="prose">${safeHTML(s.artist_statement)}</div></div>` : ''}
    ${s.introduction ? `<div class="prose mt-2">${safeHTML(s.introduction)}</div>` : ''}
    ${s.concept ? `<h2 class="h4 mt-2">Concept</h2><div class="prose">${safeHTML(s.concept)}</div>` : ''}
    <div class="mt-3">${seriesBlock(s, works, { heading: false })}</div>
  </div></section>
  ${photos.length || (s.videos || []).length ? `<section class="section is-parchment"><div class="wrap"><p class="eyebrow">Documentation</p>
    ${photos.length ? `<div class="grid grid-3 mt-1">${photos.map((p, i) => `<figure><button class="frame ratio-1" data-lightbox="series" data-src="${esc(url(p.src))}" data-title="${esc(s.title)}" data-caption="${esc(p.caption || '')}"><img src="${esc(thumb(p.src))}" alt="${esc(p.caption || `${s.title}, photograph ${i + 1}`)}" loading="lazy"></button>${p.caption ? `<figcaption class="small muted">${esc(p.caption)}</figcaption>` : ''}</figure>`).join('')}</div>` : ''}
    ${(s.videos || []).filter((v) => v.src).map((v) => `<figure class="mt-2"><video src="${esc(url(v.src))}" ${v.poster ? `poster="${esc(url(v.poster))}"` : ''} controls playsinline preload="metadata" style="width:100%"></video>${v.caption ? `<figcaption class="small muted">${esc(v.caption)}</figcaption>` : ''}</figure>`).join('')}
  </div></section>` : ''}
  ${research.length ? `<section class="section is-ivory"><div class="wrap"><p class="eyebrow">Related research</p><ul class="plain mt-1">${research.map((e) => `<li>${arrowLink(`research-project.html?slug=${encodeURIComponent(e.slug)}`, e.title)}</li>`).join('')}</ul></div></section>` : ''}
  ${related.length ? `<section class="section is-ivory"><div class="wrap"><p class="eyebrow">Related artworks</p><div class="grid grid-3 mt-1">${related.map(workCard).join('')}</div></div></section>` : ''}`;
  reveal(view());
}

function notFound(msg) {
  view().innerHTML = `<section class="page-hero"><div class="wrap"><h1>${esc(msg)}</h1><p class="mt-2">${arrowLink('artworks.html', 'All artworks')}</p></div></section>`;
}

/* ----------------------------------------------------------- artwork ---- */
const VIEW_LABEL = { front: 'Front view', back: 'Back view', side: 'Side view', 'close-up': 'Close-up', surface: 'Surface detail', material: 'Material detail', installation: 'Installation', interior: 'In an interior', process: 'Making process', detail: 'Detail' };
const ENQUIRY = {
  acquire: ['Enquire to acquire', (t) => `I would like to acquire “${t}”.`],
  price: ['Enquire for Price', (t) => `Could you share the price of “${t}”?`],
  image: ['Enquire for Full Image', (t) => `Could you share the full image of “${t}”?`],
  similar: ['Enquire about similar works', (t) => `“${t}” is sold. I am interested in similar works.`],
};

async function artwork() {
  const a = await getArtwork(qs('slug'));
  document.body.dataset.hero = ''; window.crdcHeaderRefresh?.();
  if (!a || a.status !== 'published') { notFound('Artwork not found.'); return; }
  document.title = `${a.title} — CRDC`;
  const f = artFlags(a);
  const imgs = artImages(a);
  const cover = imgs.find((i) => i.cover) || imgs[0];
  const rest = imgs.filter((i) => i !== cover);
  const [cats, series] = await Promise.all([listArtworkCategories(), a.series_id ? listArtworkSeries({ ids: [a.series_id] }) : Promise.resolve([])]);
  const cat = cats.find((c) => c.id === a.category_id) || cats.find((c) => c.slug === a.category);
  const ser = series[0] || null;
  const maker = a.collaborator_id ? await getCollaboratorById(a.collaborator_id).catch(() => null) : null;
  const forSale = a.for_sale !== false; const enquiries = a.enquiries !== false;
  const labels = [f.sold && ['Sold Out', 'sold'], f.available && !f.sold && ['Available', 'ok'], f.larger && ['Part of a Larger Work', 'info']].filter(Boolean);
  const priceBlock = f.sold ? '<p class="price-big"><span class="badge sold">Sold Out</span></p>'
    : !forSale ? '<p class="price-big">Not for sale</p>'
    : f.showPrice && a.price_paise > 0 ? `<p class="price-big">${money(a.price_paise)}</p>`
    : '<p class="price-big">Price on enquiry</p>';
  const actions = [];
  if (buyable(a)) actions.push('<button class="btn" data-add>Add to cart</button><a class="btn ghost" href="' + url('cart.html') + '" data-view-cart hidden>View cart</a>');
  if (f.sold) actions.push('similar');
  else if (forSale) {
    if ((f.enquirePrice || !f.showPrice)) actions.push('price');
    else if (f.available && !buyable(a)) actions.push('acquire');
  }
  if (f.fullImage) actions.push('image');
  if (!enquiries) actions.splice(0, actions.length, ...actions.filter((k) => !ENQUIRY[k]));
  const btn = (k) => (ENQUIRY[k] ? `<a class="btn ${actions.indexOf(k) > 0 ? 'ghost' : ''}" href="#enquire" data-enquire="${k}">${esc(ENQUIRY[k][0])}</a>` : k);
  const capOf = (im, i) => [VIEW_LABEL[im.view] || '', im.caption].filter(Boolean).join(' — ') || `View ${i + 2}`;
  const others = ser ? (await listArtworks({ seriesId: ser.id })).filter((x) => x.slug !== a.slug).slice(0, 3)
    : (await listArtworks({ categoryId: a.category_id || undefined, category: a.category_id ? undefined : a.category, limit: 4 })).filter((x) => x.slug !== a.slug).slice(0, 3);
  view().innerHTML = `
    <section class="section is-ivory artwork-page"><div class="wrap">
      ${crumbs([cat && [`artworks.html?category=${encodeURIComponent(cat.slug)}`, cat.title], ser && [`artworks.html?series=${encodeURIComponent(ser.slug)}`, ser.title]])}
      <div class="split top artwork-split">
        <div class="art-media">
          ${cover ? `<button class="frame contain art-main" data-lightbox="art" data-src="${esc(url(cover.src))}" data-title="${esc(a.title)}" data-caption="${esc(cover.caption || [a.medium, a.dimensions, a.year].filter(Boolean).join(' · '))}"><img src="${esc(url(cover.src))}" alt="${esc(cover.caption || a.title)}"></button>` : ''}
          ${rest.length ? `<div class="thumbs">${rest.map((im, i) => `<button class="frame ratio-1" data-lightbox="art" data-src="${esc(url(im.src))}" data-title="${esc(a.title)}" data-caption="${esc(capOf(im, i))}" title="${esc(capOf(im, i))}"><img src="${esc(thumb(im.src))}" alt="${esc(capOf(im, i))}" loading="lazy"></button>`).join('')}</div>` : ''}
        </div>
        <div class="art-info">
          <p class="eyebrow">${esc(ser?.title || cat?.title || 'Artwork')}</p>
          <h1>${esc(a.title)}</h1>
          ${maker ? `<p class="muted">By <a href="${url('collaborator.html?slug=' + encodeURIComponent(maker.slug))}">${esc(maker.name)}</a> · CRDC collaborator</p>` : a.artist ? `<p class="muted">${esc(a.artist)}</p>` : ''}
          ${labels.length ? `<div class="flex mt-05">${labels.map(([l, c]) => `<span class="badge ${c}">${esc(l)}</span>`).join('')}</div>` : ''}
          ${priceBlock}
          ${f.larger ? `<p class="small muted">This work is part of a larger work${ser ? `: <a href="${url('artworks.html?series=' + encodeURIComponent(ser.slug))}">${esc(ser.title)}</a>` : ''}.</p>` : ''}
          <div class="flex mt-1" data-actions>${actions.map(btn).join('')}</div>
          <dl class="specs mt-2">
            ${[['Artist', maker?.name || a.artist], ['Year', a.year], ['Medium', a.medium], ['Materials', a.material], ['Dimensions', a.dimensions], ['Series', ser?.title || a.series], ['Edition', a.edition],
               ['Authenticity', a.coa ? 'Signed certificate of authenticity' : ''], ['Shipping', !f.sold && a.shipping_info]].filter(([, v]) => v).map(([k, v]) => `<dt>${k}</dt><dd>${esc(v)}</dd>`).join('')}
          </dl>
          ${a.description ? `<div class="prose mt-2"><p>${esc(a.description)}</p></div>` : ''}
          ${a.concept ? `<h3 class="mt-2">Concept</h3><blockquote class="pull">${esc(a.concept)}</blockquote>` : ''}
        </div>
      </div>
      ${a.story ? `<div class="wrap-narrow mt-3"><p class="eyebrow">The story of this work</p><div class="prose">${safeHTML(a.story)}</div></div>` : ''}
      ${a.provenance || a.notes ? `<div class="wrap-narrow mt-2">${a.provenance ? `<h3 class="h5">Provenance</h3><p>${esc(a.provenance)}</p>` : ''}${a.notes ? `<h3 class="h5 mt-1">Notes</h3><p>${esc(a.notes)}</p>` : ''}</div>` : ''}
    </div></section>
    ${enquiries ? `<section class="section is-parchment" id="enquire"><div class="wrap wrap-narrow">
      <p class="eyebrow">Enquiry</p><h2>Ask about “${esc(a.title)}”.</h2><div data-form class="mt-2"></div></div></section>` : ''}
    ${others.length ? `<section class="section is-ivory"><div class="wrap"><div class="section-head"><div><p class="eyebrow">More works</p><h2>From the same body of work.</h2></div>${arrowLink(ser ? 'artworks.html?series=' + encodeURIComponent(ser.slug) : 'artworks.html', ser ? 'The whole series' : 'All artworks')}</div>
      <div class="grid grid-3">${others.map(workCard).join('')}</div></div></section>` : ''}`;
  const add = $('[data-add]');
  if (add) {
    const sync = () => { const inCart = cart.get().includes(a.slug); add.textContent = inCart ? 'In your cart' : 'Add to cart'; add.disabled = inCart; $('[data-view-cart]').hidden = !inCart; };
    add.onclick = () => { cart.add(a.slug); sync(); }; sync();
  }
  const fm = $('[data-form]');
  if (!fm) return;   // enquiries are closed for this collaborator's work
  const first = actions.find((k) => ENQUIRY[k]) || 'acquire';
  let kind = first;
  fm.innerHTML = formHTML([...contactFields(), { name: 'country', label: 'Country' }, { name: 'message', label: 'Message', type: 'textarea', full: true, rows: 5, value: ENQUIRY[first][1](a.title) }], { submit: 'Send enquiry' });
  $$('[data-enquire]').forEach((b) => { b.addEventListener('click', () => { kind = b.dataset.enquire; const m = $('textarea[name=message]', fm); if (m) m.value = ENQUIRY[kind][1](a.title); }); });
  bindRequestForm($('form', fm), 'artwork_enquiry', (v) => ({ subject: `${ENQUIRY[kind][0]}: ${a.title}`, data: { artwork: a.slug, artwork_title: a.title, enquiry: kind, country: v.country, message: v.message } }),
    'Thank you — your enquiry about this work has been received. We will reply by email.');
}

/* ------------------------------------------------------------- cart ----- */
async function loadCart() {
  const slugs = cart.get();
  const all = await Promise.all(slugs.map((s) => getArtwork(s).catch(() => null)));
  const items = all.filter(Boolean);
  // Drop anything no longer purchasable
  const ok = items.filter(buyable);
  if (ok.length !== slugs.length) cart.set(ok.map((a) => a.slug));
  return { items: ok, dropped: items.filter((a) => !buyable(a)).length + (slugs.length - items.length) };
}

const lines = (items, removable) => items.map((a) => `<div class="cart-line">
  <img src="${esc(thumb(artCover(a)))}" alt="" loading="lazy">
  <div><a href="${url('artwork.html?slug=' + a.slug)}"><strong>${esc(a.title)}</strong></a><div class="small muted">${esc([a.medium, a.dimensions, a.year].filter(Boolean).join(' · '))}</div></div>
  <div class="right">${money(a.price_paise)}${removable ? `<button class="link small d-block" data-remove="${esc(a.slug)}">Remove</button>` : ''}</div></div>`).join('');

async function cartPage() {
  const { items, dropped } = await loadCart();
  const sub = items.reduce((n, a) => n + a.price_paise, 0);
  view().innerHTML = `<section class="section is-ivory section-tight"><div class="wrap wrap-narrow">
    ${dropped ? notice('info', 'Cart updated. ', 'A work in your cart is no longer available for online purchase and was removed.') : ''}
    ${items.length ? `${lines(items, true)}
      <div class="summary mt-2"><div class="summary-row"><span>Subtotal</span><span>${money(sub)}</span></div>
      <div class="summary-row"><span class="muted">Shipping & insurance</span><span class="muted">Calculated at checkout</span></div></div>
      <div class="flex between mt-2">${arrowLink('artworks.html', 'Continue browsing')}<a class="btn" href="${url('checkout.html')}">Checkout</a></div>`
      : `<p class="empty">Your cart is empty.</p><p class="center">${arrowLink('artworks.html', 'Browse artworks')}</p>`}
  </div></section>`;
  view().onclick = (e) => { const r = e.target.closest('[data-remove]'); if (r) { cart.remove(r.dataset.remove); cartPage(); } };
}

/* ---------------------------------------------------------- checkout ---- */
async function checkout() {
  const { items } = await loadCart();
  const box = view();
  if (!items.length) { box.innerHTML = `<section class="section is-ivory"><div class="wrap wrap-narrow"><p class="empty">Your cart is empty.</p></div></section>`; return; }
  if (!isConfigured()) { box.innerHTML = `<section class="section is-ivory"><div class="wrap wrap-narrow">${lines(items)}<div class="mt-2">${configNotice('Checkout and payment')}</div></div></section>`; return; }
  const profile = await currentProfile();
  if (!profile) {
    box.innerHTML = `<section class="section is-ivory"><div class="wrap wrap-narrow"><h2>Sign in to check out</h2><p>Orders, invoices and shipping updates are kept in your account.</p>
      <div class="flex mt-2"><a class="btn" href="${loginUrl()}">Sign in</a><a class="btn ghost" href="${url('customer/register.html')}?next=${encodeURIComponent(location.pathname)}">Create an account</a></div></div></section>`; return;
  }
  if (!profileComplete(profile)) { box.innerHTML = `<section class="section is-ivory"><div class="wrap wrap-narrow"><h2>Checkout</h2>${completeNotice('check out')}</div></section>`; return; }
  const sub = items.reduce((n, a) => n + a.price_paise, 0);
  const ship = items.reduce((n, a) => n + (a.shipping_paise || 0), 0);
  const ad = profile.address || {};
  const f = (name, label, req = true, type = 'text', ac = '') => `<div class="field"><label for="a-${name}">${label}${req ? ' *' : ''}</label><input id="a-${name}" name="${name}" type="${type}" ${req ? 'required' : ''} value="${esc(ad[name] || (name === 'name' ? profile.full_name || '' : name === 'phone' ? profile.phone || '' : name === 'country' ? 'India' : ''))}" autocomplete="${ac}"></div>`;
  box.innerHTML = `<section class="section is-ivory section-tight"><div class="wrap booking-grid">
    <form class="form form-grid" data-address novalidate><h2 class="full">Shipping address</h2>
      ${f('name', 'Full name', true, 'text', 'name')}${f('phone', 'Phone', true, 'tel', 'tel')}
      <div class="full">${f('line1', 'Address line 1', true, 'text', 'address-line1')}</div><div class="full">${f('line2', 'Address line 2', false, 'text', 'address-line2')}</div>
      ${f('city', 'City', true, 'text', 'address-level2')}${f('state', 'State / region', false, 'text', 'address-level1')}${f('postcode', 'Postcode', true, 'text', 'postal-code')}${f('country', 'Country', true, 'text', 'country-name')}
      <label class="check full"><input type="checkbox" name="agree" required> I agree to the <a href="${url('privacy.html')}" target="_blank">terms of sale</a>.</label>
      <div class="full" data-pay-status aria-live="polite"></div>
    </form>
    <aside class="summary sticky"><p class="eyebrow">Order</p>${lines(items)}
      <div class="summary-row"><span>Subtotal</span><span>${money(sub)}</span></div>
      <div class="summary-row"><span class="muted">Shipping & insurance</span><span>${ship ? money(ship) : 'Included'}</span></div>
      <div class="summary-row total"><span>Total</span><span>${money(sub + ship)}</span></div>
      <button class="btn gold full-w mt-1" data-pay>Pay securely</button>
      <p class="small muted mt-1">The final amount is confirmed by our server before payment. Works are reserved for you while you pay.</p></aside>
  </div></section>`;
  $('[data-pay]').onclick = async (e) => {
    const form = $('[data-address]'); const status = $('[data-pay-status]');
    if (!validate(form)) return;
    const address = Object.fromEntries(new FormData(form).entries()); delete address.agree;
    setBusy(e.currentTarget, true, 'Starting payment…');
    try {
      const r = await pay({ purpose: 'order', artwork_ids: items.map((a) => a.id), shipping_address: address }, { onStatus: (m) => { status.innerHTML = `<p class="small muted">${esc(m)}</p>`; } });
      if (r.status === 'paid') {
        cart.set([]);
        box.innerHTML = `<section class="section is-ivory"><div class="wrap wrap-narrow confirm"><img class="seal" src="${url('assets/logo/crdc-seal-midnight.svg')}" alt="" width="84">
          <p class="eyebrow">Order confirmed</p><h2>Thank you for acquiring work from CRDC.</h2>
          <dl class="specs mt-2"><dt>Order</dt><dd><strong>${esc(r.order?.code)}</strong></dd>${r.invoice ? `<dt>Invoice</dt><dd>${esc(r.invoice)}</dd>` : ''}</dl>
          <p class="mt-2">A confirmation email is on its way. We will contact you about packing, insurance and delivery; tracking appears in your account.</p>
          <p class="mt-2"><a class="btn" href="${url('customer/orders.html')}">My orders</a></p></div></section>`;
      } else if (r.status === 'pending') {
        status.innerHTML = notice('info', 'Payment processing. ', 'Your bank has not confirmed the payment yet. The order is not confirmed until it does; you will receive an email, and it will appear in your account.');
      } else {
        status.innerHTML = notice('error', 'Not confirmed. ', 'The order could not be confirmed. Any amount charged will be refunded automatically.');
      }
    } catch (err) {
      if (err.cancelled) status.innerHTML = notice('info', 'Payment not completed. ', err.message); else showError(err, status);
    }
    setBusy(e.currentTarget, false);
  };
}

const PAGES = { artworks, artwork, cart: cartPage, checkout };
export async function render(page) {
  // Edit Page Design: the Artwork page's own design (its front page only; category and series pages stay as they are).
  if (page === 'artworks' && !['series', 'category', 'by'].some((k) => qs(k))) liveDesign('artworks');
  await PAGES[page]();
  reveal();
}
