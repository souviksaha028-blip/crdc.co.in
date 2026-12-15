// FILE #710 · Services & pricing · see docs/FILE-MAP.md
/* CRDC Admin — Consultancy categories, services and pricing
   Fixed price, hourly rate, or quotation; special price, percentage discount
   and deposit; per-service duration, buffer, daily limit and approval. */
import { $, money, statusBadge } from '../components.js';
import { servicePrice } from '../database.js';
import { area, ctx } from './shell.js';
import { crud } from './crud.js';
import { GST_RATES, cleanCode } from '../hsn.js';

const CAT_FIELDS = [{ key: 'title', label: 'Title', required: true }, { key: 'slug', label: 'Slug', type: 'slug', required: true },
  { key: 'summary', label: 'Summary', type: 'textarea', full: true }, { key: 'image', label: 'Image', type: 'image', full: true },
  { key: 'is_active', label: 'Visible', type: 'checkbox' }, { key: 'sort', label: 'Order', type: 'number' }];

export async function render() {
  area().innerHTML = `<div class="tabs"><button class="chip is-active" data-tab="svc">Services</button><button class="chip" data-tab="cat">Categories</button></div>
    <p class="small muted mt-1">Prices are in rupees and include taxes unless your invoice text says otherwise. Changes apply to new bookings only; existing bookings keep the price paid.</p>
    <div data-pane="svc" class="mt-1"></div><div data-pane="cat" class="mt-1" hidden></div>`;
  const may = ctx.can('pricing.manage');
  const cats = await crud({ el: $('[data-pane=cat]'), table: 'service_categories', noun: 'category', fields: CAT_FIELDS, defaults: { is_active: true, sort: 0 }, drafts: true, canEdit: may, canCreate: may, canDelete: may,
    columns: [{ label: 'Category', key: 'title' }, { label: 'Slug', key: 'slug' }, { label: 'Visible', html: (r) => statusBadge(r.is_active ? 'published' : 'draft') }] });
  const FIELDS = [
    { key: 'title', label: 'Service', required: true, full: true }, { key: 'slug', label: 'Slug', type: 'slug', required: true },
    { key: 'category', label: 'Category', type: 'select', required: true, options: cats.rows().map((c) => [c.slug, c.title]) },
    { key: 'summary', label: 'Summary', type: 'textarea', rows: 2, full: true }, { key: 'body', label: 'Full description', type: 'richtext' }, { key: 'image', label: 'Image', type: 'image', full: true },
    { section: 'Session' },
    { key: 'duration_min', label: 'Duration (minutes)', type: 'number', required: true }, { key: 'modes', label: 'Offered', type: 'multi', options: [['online', 'Online'], ['in_person', 'In person']] },
    { key: 'buffer_min', label: 'Break after (minutes, blank = default)', type: 'number' }, { key: 'max_per_day', label: 'Max per day (blank = default)', type: 'number' },
    { key: 'requires_approval', label: 'Bookings need approval', type: 'checkbox' }, { key: 'is_active', label: 'Bookable / visible', type: 'checkbox' },
    { section: 'Price' },
    { key: 'pricing_type', label: 'Pricing', type: 'select', required: true, options: [['fixed', 'Fixed price per session'], ['hourly', 'Hourly rate × duration'], ['quote', 'Custom quotation (no online booking)']] },
    { key: 'price_paise', label: 'Price (₹)', type: 'money' }, { key: 'hourly_rate_paise', label: 'Hourly rate (₹)', type: 'money' },
    { key: 'special_price_paise', label: 'Special price (₹, overrides)', type: 'money' }, { key: 'discount_percent', label: 'Discount (%)', type: 'percent' },
    { key: 'deposit_percent', label: 'Paid online at booking (%)', type: 'percent', hint: '100 = full payment; less = deposit' }, { key: 'sort', label: 'Order', type: 'number' },
    { section: 'GST (on the invoice)' },
    { key: 'sac', label: 'SAC code', type: 'hsn', kind: 'services', hint: 'Search or type, e.g. 998399 (art consultancy) or 999293 (workshops).' },
    { key: 'gst_rate', label: 'GST rate (included in the price)', type: 'select', options: GST_RATES.map((r) => [String(r), `${r}%`]), hint: 'Used when “Consultation invoices include GST” is on in Settings → GST & PAN.' },
  ];
  await crud({ el: $('[data-pane=svc]'), table: 'services', noun: 'service', fields: FIELDS, order: [['category', true], ['sort', true]], drafts: true, canEdit: may, canCreate: may, canDelete: may,
    defaults: { duration_min: 60, modes: ['online', 'in_person'], pricing_type: 'fixed', discount_percent: 0, deposit_percent: 100, is_active: true, sort: 0 },
    columns: [{ label: 'Service', key: 'title' }, { label: 'Category', key: 'category' }, { label: 'Duration', html: (r) => `${r.duration_min} min` },
      { label: 'Price', html: (r) => (r.pricing_type === 'quote' ? 'Quotation' : `${money(servicePrice(r))}${r.pricing_type === 'hourly' ? ' <span class="muted small">(hourly)</span>' : ''}${Number(r.deposit_percent) < 100 ? ` <span class="muted small">· ${Number(r.deposit_percent)}% deposit</span>` : ''}`) },
      { label: 'Status', html: (r) => statusBadge(r.is_active ? 'published' : 'draft') }],
    beforeSave: (v) => {
      if (!v.modes?.length) throw new Error('Choose online, in person or both');
      if (v.pricing_type === 'fixed' && v.price_paise == null && v.special_price_paise == null) throw new Error('Enter a price');
      if (v.pricing_type === 'hourly' && v.hourly_rate_paise == null) throw new Error('Enter an hourly rate');
      v.discount_percent ??= 0; v.deposit_percent ??= 100;
      v.sac = cleanCode(v.sac, 'SAC code') || null; v.gst_rate = v.gst_rate == null || v.gst_rate === '' ? null : Number(v.gst_rate);
      if (v.deposit_percent < 1 || v.deposit_percent > 100) throw new Error('Deposit must be between 1 and 100%');
    } });
  area().addEventListener('click', (e) => {
    const t = e.target.closest('[data-tab]'); if (!t) return;
    area().querySelectorAll('[data-tab]').forEach((x) => x.classList.toggle('is-active', x === t));
    area().querySelectorAll('[data-pane]').forEach((p) => (p.hidden = p.dataset.pane !== t.dataset.tab));
  });
}
