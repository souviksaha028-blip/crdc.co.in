// FILE #708 · Artworks · see docs/FILE-MAP.md
/* CRDC Admin — Artworks (marketplace catalogue) */
import { esc, url, money, statusBadge } from '../components.js';
import { SEED } from '../database.js';
import { ctx, area } from './shell.js';
import { crud } from './crud.js';
import { GST_RATES, cleanCode } from '../hsn.js';

const FIELDS = [
  { key: 'title', label: 'Title', required: true, full: true }, { key: 'slug', label: 'URL slug', type: 'slug', required: true },
  { key: 'category', label: 'Category', type: 'select', required: true, options: SEED.ARTWORK_CATEGORIES.map((c) => [c.slug, c.label]) },
  { key: 'year', label: 'Year', type: 'number' }, { key: 'series', label: 'Series' },
  { key: 'medium', label: 'Medium' }, { key: 'dimensions', label: 'Dimensions' }, { key: 'material', label: 'Material' }, { key: 'edition', label: 'Edition (limited editions / prints)' },
  { key: 'images', label: 'Photographs (first is the main image)', type: 'images', captions: false },
  { key: 'description', label: 'Description', type: 'textarea', rows: 4, full: true }, { key: 'concept', label: 'Concept', type: 'textarea', rows: 4, full: true },
  { section: 'Price & availability' },
  { key: 'price_mode', label: 'Price display', type: 'select', required: true, options: [['fixed', 'Fixed price — buy online'], ['on_request', 'Price on request'], ['contact', 'Contact for purchase']] },
  { key: 'price_paise', label: 'Price (₹)', type: 'money', hint: 'Required for fixed price' },
  { key: 'availability', label: 'Availability', type: 'select', required: true, options: [['available', 'Available'], ['reserved', 'Reserved'], ['sold', 'Sold'], ['not_for_sale', 'Not for sale']] },
  { key: 'shipping_paise', label: 'Shipping & insurance (₹)', type: 'money', hint: '0 = included' }, { key: 'shipping_info', label: 'Shipping information', type: 'textarea', rows: 2, full: true },
  { key: 'hsn', label: 'HSN code', type: 'hsn', kind: 'goods', hint: 'Search or type, e.g. 9701 (paintings) or 9703 (sculpture).' },
  { key: 'gst_rate', label: 'GST rate (included in the price)', type: 'select', options: GST_RATES.map((r) => [String(r), `${r}%`]), hint: 'Used when “Artwork order invoices include GST” is on in Settings → GST & PAN.' },
  { key: 'coa', label: 'Certificate of authenticity', type: 'checkbox' }, { key: 'featured', label: 'Feature on the homepage', type: 'checkbox' },
  { section: 'Publishing' },
  { key: 'status', label: 'Status', type: 'select', required: true, options: [['draft', 'Draft'], ['published', 'Published'], ['archived', 'Archived']] }, { key: 'sort', label: 'Order', type: 'number' },
];

/* Artworks permissions: Edit (title, text, category, series), Manage details, images & prices. Staff save drafts; only the administrator publishes.
   Fields this person may not change are shown read-only; the server refuses them anyway. */
const DETAILS = ['images', 'price_paise', 'price_mode', 'currency', 'shipping_paise', 'shipping_info', 'availability', 'reserved_until', 'hsn', 'gst_rate', 'medium', 'dimensions', 'material', 'edition', 'coa', 'year'];
const fieldsFor = (rec) => {
  const isNew = !rec.id;
  const may = (k) => (['status', 'featured', 'sort'].includes(k) ? ctx.isAdmin() : DETAILS.includes(k) ? ctx.can('artworks.details') : (isNew ? ctx.can('artworks.create') : ctx.can('artworks.edit')));
  return FIELDS.map((f) => (f.section || may(f.key) ? f : { ...f, type: 'readonly' }));
};

export async function render() {
  await crud({
    el: area(), table: 'artworks', noun: 'artwork', fields: fieldsFor, drafts: true, canEdit: ctx.isAdmin() || ctx.can('artworks.edit') || ctx.can('artworks.details') || ctx.can('artworks.create'), order: [['sort', true], ['created_at', false]],
    canCreate: ctx.can('artworks.create'), canDelete: ctx.can('artworks.delete'),
    defaults: { status: 'draft', price_mode: 'on_request', availability: 'available', coa: true, images: [], shipping_paise: 0, sort: 0 },
    columns: [
      { label: 'Title', html: (r) => `${r.images?.[0] ? `<img class="tthumb" src="${esc(url(r.images[0]))}" alt="">` : ''}${esc(r.title)}` },
      { label: 'Category', key: 'category' }, { label: 'Year', key: 'year' },
      { label: 'Price', html: (r) => (r.price_mode === 'fixed' ? money(r.price_paise) : r.price_mode === 'contact' ? 'Contact' : 'On request') },
      { label: 'Availability', html: (r) => statusBadge(r.availability) }, { label: 'Status', html: (r) => statusBadge(r.status) },
    ],
    extraActions: (r) => `<a class="small" href="${url('artwork.html?slug=' + r.slug)}" target="_blank">View</a>`,
    beforeSave: (v) => {
      if (!ctx.can('artworks.details')) return;   // prices and details are not part of this person's form
      if (v.price_mode === 'fixed' && !(v.price_paise > 0)) throw new Error('A fixed-price artwork needs a price');
      v.hsn = cleanCode(v.hsn, 'HSN code') || null; v.gst_rate = v.gst_rate == null || v.gst_rate === '' ? null : Number(v.gst_rate);
      v.shipping_paise ??= 0; if (v.availability !== 'reserved') v.reserved_until = null;
    },
  });
}
