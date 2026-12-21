// FILE #709 · Orders · see docs/FILE-MAP.md
/* CRDC Admin — Artwork orders: status, shipping & tracking, refunds, invoices */
import { $, esc, money, fmtDate, statusBadge, statusLabel, toast, showError, confirmDialog } from '../components.js';
import { must, invoke } from '../database.js';
import { ctx, area } from './shell.js';
import { table, panel, formHTML, readForm } from './ui.js';

let rows = []; let st = 'open';
async function load() {
  let q = ctx.db.from('orders').select('*').order('created_at', { ascending: false }).limit(300);
  q = st === 'open' ? q.in('status', ['paid', 'processing', 'shipped']) : st ? q.eq('status', st) : q.neq('status', 'expired');
  rows = must(await q);
}
const draw = () => { $('[data-list]').innerHTML = table([
  { label: 'Order', html: (r) => `<button class="link strong" data-open="${r.id}">${esc(r.code)}</button><div class="small muted">${esc(fmtDate(r.created_at, { dateStyle: 'medium' }))}</div>` },
  { label: 'Works', html: (r) => esc(r.items.map((i) => i.title).join(', ')) },
  { label: 'Ship to', html: (r) => esc([r.shipping_address?.name, r.shipping_address?.city, r.shipping_address?.country].filter(Boolean).join(', ')) },
  { label: 'Total', html: (r) => money(r.total_paise, r.currency) }, { label: 'Status', html: (r) => statusBadge(r.status) },
], rows, { empty: 'No orders in this view.' }); };

async function open(id) {
  const o = rows.find((r) => r.id === id);
  const [{ data: pay }, { data: inv }] = await Promise.all([
    ctx.db.from('payments').select('*').eq('purpose', 'order').eq('ref_id', o.id).eq('status', 'paid').maybeSingle(),
    ctx.db.from('invoices').select('id,number').eq('ref_id', o.id).maybeSingle()]);
  const a = o.shipping_address || {};
  // Orders permissions: status, delivery information, order updates (notes), cancel. Refunds: administrator only.
  const statuses = ['paid', 'processing', 'shipped', 'delivered', 'cancelled', 'refunded'].filter((s) => s === o.status
    || (s === 'cancelled' ? ctx.can('orders.cancel') : s === 'refunded' ? false : ctx.can('orders.status')));
  const ro = (f, ok) => (ok ? f : { ...f, type: 'readonly' });
  const del = ctx.can('orders.delivery');
  const fields = [
    ro({ key: 'status', label: 'Status', type: 'select', required: true, options: statuses.map((s) => [s, statusLabel(s)]) }, statuses.length > 1),
    ro({ key: 'tracking.carrier', label: 'Carrier' }, del), ro({ key: 'tracking.number', label: 'Tracking number' }, del), ro({ key: 'tracking.url', label: 'Tracking link', type: 'url', full: true }, del),
    ro({ key: 'tracking.note', label: 'Note to customer', type: 'textarea', rows: 2, full: true }, del), ro({ key: 'notes', label: 'Internal notes', type: 'textarea', rows: 2, full: true }, ctx.can('orders.process'))];
  panel({
    title: `Order ${o.code}`,
    body: `<dl class="specs small">${o.items.map((i) => `<dt>Work</dt><dd>${esc(i.title)} — ${money(i.price_paise)}</dd>`).join('')}
      <dt>Shipping</dt><dd>${money(o.shipping_paise)}</dd><dt>Total</dt><dd><strong>${money(o.total_paise)}</strong> ${pay ? '· paid ' + esc(fmtDate(pay.paid_at, { dateStyle: 'medium' })) : ''}</dd>
      <dt>Invoice</dt><dd>${esc(inv?.number || '—')}</dd>
      <dt>Address</dt><dd>${esc([a.name, a.line1, a.line2, a.locality, a.city, a.district, a.state, a.postcode, a.country].filter((x, i, l) => x && l.indexOf(x) === i).join(', '))}<br>${esc(a.phone || '')} · ${esc(a.email || '')}
        ${Number.isFinite(+a.lat) && Number.isFinite(+a.lng) && a.lat !== undefined ? `<br><a href="https://www.openstreetmap.org/?mlat=${+a.lat}&amp;mlon=${+a.lng}#map=17/${+a.lat}/${+a.lng}" target="_blank" rel="noopener noreferrer">Map location the customer chose ↗</a>` : ''}</dd></dl>
      <hr class="matra">${formHTML(fields, o)}<label class="check mt-1"><input type="checkbox" data-email checked> Email the customer about this update</label>`,
    extra: pay && ctx.isAdmin() ? `<button type="button" class="btn small ghost" data-refund="${pay.id}">Refund</button>` : '',
    onOpen: (d) => d.addEventListener('click', async (e) => {
      const rf = e.target.closest('[data-refund]');
      if (rf && await confirmDialog('Refund this order?', 'The full amount is returned through Razorpay and the customer is emailed. Mark the artwork available again yourself if it returns to stock.', 'Refund')) {
        try { await invoke('admin-refund', { payment_id: rf.dataset.refund }); toast('Refunded.', 'success'); d.close(); d.remove(); await load(); draw(); } catch (err) { showError(err); }
      }
    }),
    onSave: async (d) => {
      const v = readForm(d.querySelector('[data-scope]'), fields, { status: o.status, tracking: o.tracking || {} });
      must(await ctx.db.from('orders').update(v).eq('id', o.id));
      if ((v.status !== o.status || JSON.stringify(v.tracking) !== JSON.stringify(o.tracking)) && $('[data-email]', d).checked) invoke('notify', { type: 'order_update', id: o.id }).catch(() => {});
      toast('Order updated.', 'success'); await load(); draw();
    },
  });
}
export async function render() {
  area().innerHTML = `<div class="filters">${[['open', 'To fulfil'], ['delivered', 'Delivered'], ['refunded', 'Refunded'], ['cancelled', 'Cancelled'], ['', 'All']].map(([k, l]) => `<button class="chip ${k === st ? 'is-active' : ''}" data-st="${k}">${l}</button>`).join('')}</div><div data-list></div>`;
  await load(); draw();
  area().addEventListener('click', async (e) => {
    const f = e.target.closest('[data-st]'); if (f) { st = f.dataset.st; area().querySelectorAll('[data-st]').forEach((x) => x.classList.toggle('is-active', x === f)); await load(); draw(); }
    const o = e.target.closest('[data-open]'); if (o) open(o.dataset.open);
  });
  // Opened from search: the order may be in another tab, so look in all of them.
  const want = new URLSearchParams(location.search).get('id');
  if (want) {
    if (!rows.some((r) => r.id === want)) { st = ''; area().querySelectorAll('[data-st]').forEach((x) => x.classList.toggle('is-active', x.dataset.st === '')); await load(); draw(); }
    if (rows.some((r) => r.id === want)) open(want).catch(showError);
  }
}
