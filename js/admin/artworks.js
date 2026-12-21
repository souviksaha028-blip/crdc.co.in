// FILE #708 · Artwork Management: categories, series and artworks · see docs/FILE-MAP.md
/* ==========================================================================
   CRDC Admin — Artwork Management
   Three tabs, in the order visitors browse: Categories → Series → Artworks.
   - Every photograph opens in the CRDC Creative Editor (originals are kept).
   - Supporting photographs: reorder, caption, kind of view, public or not, cover.
   - Five independent status flags and SHOW PRICE TO PUBLIC (Yes / No). A hidden
     price never reaches visitors: the server removes it (api/lib/Artworks.php).
   - Staff save drafts; only the administrator publishes (review.js).
   ========================================================================== */
import { $, $$, esc, url, money, statusBadge, showError } from '../components.js';
import { must } from '../database.js';
import { ctx, area } from './shell.js';
import { crud } from './crud.js';

const TABS = [['artworks', 'Artworks'], ['series', 'Series'], ['categories', 'Categories']];
const STATUS = [['draft', 'Draft'], ['published', 'Published'], ['archived', 'Archived']];
export const FLAGS = [
  ['st_available', 'Available'], ['st_sold_out', 'Sold Out'], ['st_part_of_larger', 'Part of a Larger Work'],
  ['st_enquiry_image', 'Enquiry for Full Image'], ['st_enquiry_price', 'Enquiry for Price'],
];
/* Which permission each artwork field needs (the server checks the same: api/lib/Artworks.php). */
const PRICE = ['price_paise', 'show_price', 'shipping_paise', 'hsn', 'gst_rate'];
const DETAILS = ['shipping_info', 'medium', 'dimensions', 'material', 'edition', 'coa', 'year', 'provenance', ...FLAGS.map(([k]) => k)];
const ADMIN_ONLY = ['status', 'featured', 'sort'];

let cats = []; let series = []; let research = []; let allWorks = []; let collabs = [];
async function loadLookups() {
  [cats, series] = await Promise.all([
    ctx.db.from('artwork_categories').select('id,title,slug,status').order('sort').then(must),
    ctx.db.from('artwork_series').select('id,title,slug,category_id,status').order('sort').then(must),
  ]);
  research = await ctx.db.from('entries').select('slug,title').eq('collection', 'research').order('created_at', { ascending: false }).limit(300).then(must).catch(() => []);
  allWorks = await ctx.db.from('artworks').select('id,title').order('title').limit(1000).then(must).catch(() => []);
  collabs = await ctx.db.from('collaborators').select('id,name,status').order('name').limit(1000).then(must).catch(() => []);
}
const collabName = (id) => collabs.find((c) => c.id === id)?.name || '';
const catTitle = (id) => cats.find((c) => c.id === id)?.title || '';
const seriesOptions = () => series.map((s) => [s.id, `${s.title}${s.category_id ? ` — ${catTitle(s.category_id)}` : ''}`]);

/* ------------------------------------------------------------ artworks -- */
const artworkFields = () => [
  { section: 'Artwork information' },
  { key: 'title', label: 'Artwork title', required: true, full: true }, { key: 'slug', label: 'URL slug', type: 'slug', required: true },
  { key: 'collaborator_id', label: 'Whose artwork', type: 'select', options: collabs.map((c) => [c.id, `${c.name}${c.status === 'published' ? '' : ' (not published)'}`]), hint: '— = the founder’s artwork. A collaborator’s artwork follows their switches (sale, public, gallery, enquiries) in Collaboration Management.' },
  { key: 'artist', label: 'Artist name' }, { key: 'year', label: 'Year', type: 'number' },
  { key: 'category_id', label: 'Artwork category', type: 'select', options: cats.map((c) => [c.id, c.title]), hint: 'Categories are managed in the Categories tab.' },
  { key: 'series_id', label: 'Artwork series', type: 'select', options: seriesOptions(), hint: 'Choosing a series also sets its category.' },
  { key: 'medium', label: 'Medium' }, { key: 'material', label: 'Materials' }, { key: 'dimensions', label: 'Dimensions' },
  { key: 'edition', label: 'Edition information', hint: 'e.g. Unique, or 3 of 10' },
  { key: 'description', label: 'Description', type: 'textarea', rows: 4, full: true },
  { key: 'concept', label: 'Concept', type: 'textarea', rows: 4, full: true },
  { key: 'story', label: 'Artwork story', type: 'richtext', full: true },
  { key: 'provenance', label: 'Provenance', type: 'textarea', rows: 3, full: true },
  { key: 'notes', label: 'Additional notes', type: 'textarea', rows: 3, full: true },
  { section: 'Supporting photographs' },
  { key: 'images', label: 'Photographs', type: 'images', gallery: true },
  { section: 'Status (each can be on or off independently)' },
  ...FLAGS.map(([key, label]) => ({ key, label, type: 'checkbox' })),
  { section: 'Price' },
  { key: 'price_paise', label: 'Price (₹, internal)', type: 'money', hint: 'Kept on the server. Visitors see it only when “Show price to public” is Yes.' },
  { key: 'show_price', label: 'SHOW PRICE TO PUBLIC', type: 'select', required: true, options: [['false', 'No — show “Enquire for Price”'], ['true', 'Yes — show the price']] },
  { key: 'shipping_paise', label: 'Shipping & insurance (₹)', type: 'money', hint: '0 = included' },
  { key: 'shipping_info', label: 'Shipping information', type: 'textarea', rows: 2, full: true },
  { key: 'tax', type: 'tax', codeKey: 'hsn', hint: 'The price includes this GST. Sales invoices use it.' },
  { key: 'coa', label: 'Certificate of authenticity', type: 'checkbox' },
  { section: 'Publishing' },
  { key: 'status', label: 'Status', type: 'select', required: true, options: STATUS },
  { key: 'featured', label: 'Feature on the homepage', type: 'checkbox' }, { key: 'sort', label: 'Order', type: 'number' },
];
const artworkMay = (k, isNew) => (ADMIN_ONLY.includes(k) ? ctx.isAdmin()
  : PRICE.includes(k) ? ctx.can('artworks.price')
    : k === 'images' ? ctx.can('artworks.images')
      : DETAILS.includes(k) ? ctx.can('artworks.details')
        : (isNew ? ctx.can('artworks.create') : ctx.can('artworks.edit')));
const readOnly = (f) => ({ ...f, type: 'readonly', money: f.type === 'money' });

export const flagBadges = (r) => `<div class="status-flags">${FLAGS.filter(([k]) => r[k]).map(([, l]) => `<span class="badge ${l === 'Sold Out' ? 'danger' : 'info'}">${esc(l)}</span>`).join('') || '<span class="muted small">—</span>'}</div>`;
const cover = (r) => (r.images || []).find((i) => i.cover) || (r.images || [])[0];

const WHOSE = [['', 'All artwork'], ['founder', 'Founder’s artwork'], ['collab', 'Collaborators’ artwork']];
async function artworksTab(el) {
  const whose = new URLSearchParams(location.search).get('whose') || '';
  el.insertAdjacentHTML('beforebegin', `<div class="filters mb-1">${WHOSE.map(([k, l]) => `<a class="chip ${k === whose ? 'is-active' : ''}" href="?tab=artworks${k ? '&whose=' + k : ''}">${esc(l)}</a>`).join('')}</div>`);
  await crud({
    el, table: 'artworks', noun: 'artwork', drafts: true,
    query: (q) => (whose === 'founder' ? q.is('collaborator_id', null) : whose === 'collab' ? q.not('collaborator_id', 'is', null) : q),
    fields: (rec) => artworkFields().map((f) => (f.section || f.type === 'tax' || artworkMay(f.key, !rec.id) ? f : readOnly(f))),
    canEdit: ctx.isAdmin() || ['edit', 'details', 'images', 'price', 'create'].some((a) => ctx.can(`artworks.${a}`)),
    canCreate: ctx.can('artworks.create'), canDelete: ctx.can('artworks.delete'), order: [['sort', true], ['created_at', false]],
    defaults: { status: 'draft', show_price: false, st_available: true, coa: true, images: [], shipping_paise: 0, sort: 0 },
    columns: [
      { label: 'Artwork', html: (r) => `${cover(r) ? `<img class="tthumb" src="${esc(url(cover(r).src || cover(r)))}" alt="">` : ''}${esc(r.title)}<div class="small muted">${esc([r.collaborator_id ? collabName(r.collaborator_id) || r.artist : r.artist, r.year].filter(Boolean).join(', '))}${r.collaborator_id ? ' · <span class="badge info">Collaborator</span>' : ''}</div>` },
      { label: 'Category / series', html: (r) => `${esc(catTitle(r.category_id) || '—')}<div class="small muted">${esc(r.series || '')}</div>` },
      { label: 'Price', html: (r) => (r.price_paise ? `${money(r.price_paise)}<div class="small muted">${r.show_price ? 'shown' : 'hidden'}</div>` : '<span class="muted">—</span>') },
      { label: 'Status', html: flagBadges }, { label: 'Publishing', html: (r) => statusBadge(r.status) },
    ],
    extraActions: (r) => `<a class="small" href="${url('artwork.html?slug=' + r.slug)}" target="_blank">View</a>`,
    beforeSave: (v) => {
      if ('show_price' in v) v.show_price = v.show_price === 'true' || v.show_price === true;
      if ('shipping_paise' in v) v.shipping_paise ??= 0;
      if (v.show_price && !(v.price_paise > 0)) throw new Error('Add a price before choosing to show it to the public.');
      if (v.series_id) { const s = series.find((x) => x.id === v.series_id); if (s?.category_id && v.category_id && v.category_id !== s.category_id) throw new Error(`“${s.title}” belongs to ${catTitle(s.category_id)}. Choose that category or another series.`); if (s?.category_id && 'category_id' in v) v.category_id = s.category_id; }
      if (v.images?.length && !v.images.some((i) => i.cover)) v.images[0].cover = true;
    },
  });
}

/* -------------------------------------------------------------- series -- */
const seriesFields = () => [
  { key: 'title', label: 'Series title', required: true, full: true }, { key: 'slug', label: 'URL slug', type: 'slug', required: true },
  { key: 'category_id', label: 'Artwork category', type: 'select', options: cats.map((c) => [c.id, c.title]) },
  { key: 'artist', label: 'Artist' }, { key: 'year', label: 'Year', hint: 'A year or a span, e.g. 2019–2023' },
  { key: 'artist_statement', label: 'Artist statement (shown before the artworks)', type: 'richtext', full: true },
  { key: 'introduction', label: 'Introduction', type: 'richtext', full: true },
  { key: 'concept', label: 'Conceptual description', type: 'richtext', full: true },
  { key: 'cover', label: 'Cover image', type: 'image', full: true },
  { key: 'photos', label: 'Photographs', type: 'images' },
  { key: 'videos', label: 'Videos', type: 'repeater', item: 'video', fields: [{ key: 'src', label: 'Video', type: 'video', full: true }, { key: 'caption', label: 'Caption', full: true }] },
  { key: 'related_research', label: 'Related research', type: 'multi', options: research.map((r) => [r.slug, r.title]) },
  { key: 'related_artworks', label: 'Related artworks (outside this series)', type: 'multi', options: allWorks.map((a) => [a.id, a.title]) },
  { section: 'Publishing' },
  { key: 'founders', label: 'Founders’ Artwork category', type: 'checkbox', hint: 'Shown on the Artwork page as Category A, B, C… in the order below. Other categories appear under “More works” while they still hold works.' },
  { key: 'status', label: 'Status', type: 'select', required: true, options: STATUS }, { key: 'sort', label: 'Order', type: 'number' },
];
const seriesWorks = (id) => allWorks.filter((a) => a.series_id === id).length;

async function seriesTab(el) {
  allWorks = await ctx.db.from('artworks').select('id,title,series_id').order('title').limit(1000).then(must).catch(() => []);
  await crud({
    el, table: 'artwork_series', noun: 'series', drafts: true, fields: seriesFields,
    canEdit: ctx.can('artworks.taxonomy'), canCreate: ctx.can('artworks.taxonomy'), canDelete: ctx.can('artworks.taxonomy'),
    order: [['sort', true], ['title', true]],
    defaults: { status: 'draft', photos: [], videos: [], related_research: [], related_artworks: [], sort: 0 },
    columns: [
      { label: 'Series', html: (r) => `${r.cover ? `<img class="tthumb" src="${esc(url(r.cover))}" alt="">` : ''}${esc(r.title)}<div class="small muted">${esc([r.artist, r.year].filter(Boolean).join(', '))}</div>` },
      { label: 'Category', html: (r) => esc(catTitle(r.category_id) || '—') },
      { label: 'Artworks', html: (r) => String(seriesWorks(r.id)) },
      { label: 'Publishing', html: (r) => statusBadge(r.status) },
    ],
    extraActions: (r) => `<a class="small" href="${url('artworks.html?series=' + r.slug)}" target="_blank">View</a>`,
    beforeSave: (v) => { v.videos = (v.videos || []).filter((x) => x.src); },
  });
}

/* ---------------------------------------------------------- categories -- */
const categoryFields = [
  { key: 'title', label: 'Category title', required: true, full: true }, { key: 'slug', label: 'URL slug', type: 'slug', required: true },
  { key: 'summary', label: 'Short summary', type: 'textarea', rows: 2, full: true },
  { key: 'description', label: 'Description', type: 'richtext', full: true },
  { key: 'cover', label: 'Cover image', type: 'image', full: true },
  { section: 'Publishing' },
  { key: 'status', label: 'Status', type: 'select', required: true, options: STATUS }, { key: 'sort', label: 'Order', type: 'number' },
];

async function categoriesTab(el) {
  await crud({
    el, table: 'artwork_categories', noun: 'category', drafts: true, fields: categoryFields,
    canEdit: ctx.can('artworks.taxonomy'), canCreate: ctx.can('artworks.taxonomy'), canDelete: ctx.can('artworks.taxonomy'),
    order: [['sort', true], ['title', true]], defaults: { status: 'draft', sort: 0 },
    columns: [
      { label: 'Category', html: (r) => `${r.cover ? `<img class="tthumb" src="${esc(url(r.cover))}" alt="">` : ''}${esc(r.title)}` },
      { label: 'Series', html: (r) => String(series.filter((s) => s.category_id === r.id).length) },
      { label: 'Founders’ Artwork', html: (r) => (r.founders ? '<span class="badge">Yes</span>' : '—') },
      { label: 'Publishing', html: (r) => statusBadge(r.status) },
    ],
    extraActions: (r) => `<a class="small" href="${url('artworks.html?category=' + r.slug)}" target="_blank">View</a>`,
  });
}

export async function render() {
  const root = area();
  const params = new URLSearchParams(location.search);
  const want = params.get('tab') || location.hash.slice(1) || 'artworks';
  const tab = TABS.some(([k]) => k === want) ? want : 'artworks';
  root.innerHTML = `<nav class="admin-tabs" aria-label="Artwork Management">${TABS.map(([k, l]) => `<a href="?tab=${k}" data-tab="${k}" class="${k === tab ? 'is-active' : ''}">${esc(l)}</a>`).join('')}${ctx.isAdmin() || ctx.can('design.view') ? `<a class="admin-tab-design" href="${url('admin/design.html?page=artworks')}">Edit Page Design</a>` : ''}</nav>
    <p class="small muted">Visitors browse <strong>Founders’ Artwork → Category → Series → Artwork</strong>. The artist statement of each series appears before its artworks.</p><div data-tab-body></div>`;
  $$('[data-tab]', root).forEach((a) => { a.onclick = (e) => { e.preventDefault(); history.replaceState(null, '', `?tab=${a.dataset.tab}`); render().catch(showError); }; });
  await loadLookups();
  const body = $('[data-tab-body]', root);
  if (tab === 'series') await seriesTab(body);
  else if (tab === 'categories') await categoriesTab(body);
  else await artworksTab(body);
}
