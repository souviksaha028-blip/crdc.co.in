// FILE #703 · Dashboard · see docs/FILE-MAP.md
/* CRDC Admin — Dashboard & analytics (admin_stats RPC, needs "analytics.view").
   Employees and collaborators see only the panels and shortcuts for their own sections. */
import { esc, url, money, fmtDate, fmtDateTime, statusBadge, statusLabel } from '../components.js';
import { ctx, area, setActions, NAV, canOpen } from './shell.js';
import { table } from './ui.js';

const bars = (rows, label, value, fmt = (v) => v) => {
  const max = Math.max(1, ...rows.map(value));
  return rows.length ? `<ul class="hbars">${rows.map((r) => `<li><span class="hb-label">${esc(label(r))}</span><span class="hb-bar"><i style="width:${(value(r) / max) * 100}%"></i></span><span class="hb-val">${esc(fmt(value(r)))}</span></li>`).join('')}</ul>` : '<p class="muted small">No data yet.</p>';
};

function spark(daily, key, fmt) {
  if (!daily.length) return '';
  const max = Math.max(1, ...daily.map((d) => d[key]));
  const w = 600; const h = 120; const step = w / Math.max(1, daily.length - 1);
  const pts = daily.map((d, i) => `${(i * step).toFixed(1)},${(h - (d[key] / max) * (h - 8) - 4).toFixed(1)}`).join(' ');
  const total = daily.reduce((n, d) => n + d[key], 0);
  return `<figure class="spark"><svg viewBox="0 0 ${w} ${h}" preserveAspectRatio="none" role="img" aria-label="${key} per day"><polyline points="${pts}" /></svg>
    <figcaption>${fmt(total)} · ${esc(fmtDate(daily[0].d, { day: 'numeric', month: 'short' }))} – ${esc(fmtDate(daily.at(-1).d, { day: 'numeric', month: 'short' }))}</figcaption></figure>`;
}

export async function render() {
  const db = ctx.db;
  setActions(ctx.can('analytics.view') ? `<label class="small">Period <select data-days><option value="7">7 days</option><option value="30" selected>30 days</option><option value="90">90 days</option><option value="365">12 months</option></select></label>` : '');
  const draw = async (days) => {
    const now = new Date().toISOString();
    const [stats, upcoming, reqs, orders] = await Promise.all([
      ctx.can('analytics.view') ? db.rpc('admin_stats', { p_days: days }) : Promise.resolve({ data: null }),
      ctx.can('bookings.view') ? db.from('bookings').select('id,code,service_title,customer_name,starts_at,status,mode').in('status', ['confirmed', 'pending_approval']).gte('starts_at', now).order('starts_at').limit(8) : { data: [] },
      ctx.can('requests.view') ? db.from('requests').select('id,code,kind,name,subject,status,created_at').in('status', ['new', 'reviewing']).order('created_at', { ascending: false }).limit(8) : { data: [] },
      ctx.can('orders.view') ? db.from('orders').select('id,code,status,total_paise,created_at').in('status', ['paid', 'processing']).order('created_at').limit(8) : { data: [] },
    ]);
    const s = stats.data;
    const mine = ctx.isAdmin() ? [] : NAV.filter(([p, , , cat]) => cat && !['settings', 'account'].includes(cat) && canOpen(cat));
    area().innerHTML = `
      ${ctx.isAdmin() ? '' : `<div class="card"><h3>Welcome${ctx.profile?.full_name ? ', ' + esc(ctx.profile.full_name.split(' ')[0]) : ''}</h3>
        ${mine.length ? `<p class="muted small">Your sections:</p><p class="flex">${mine.map(([, h, l]) => `<a class="btn small ghost" href="${url('admin/' + h)}">${esc(l)}</a>`).join('')}</p>`
          : '<p class="muted">The administrator has not given you any sections yet.</p>'}
        <p class="small"><a href="${url('admin/account.html')}">My account and password</a></p></div>`}
      ${s ? `<div class="tiles">
        ${[['Visitors', s.visitors], ['Page views', s.views], ['Bookings', s.bookings], ['Orders', s.orders], ['Revenue', money(s.revenue_paise)], ['Enquiries', s.requests], ['Customers', s.customers]]
          .map(([k, v]) => `<div class="stat"><span>${k}</span><strong>${esc(v)}</strong></div>`).join('')}</div>
      <div class="admin-cols mt-2">
        <div class="card"><h3>Revenue</h3>${spark(s.daily, 'revenue', money)}</div>
        <div class="card"><h3>Page views</h3>${spark(s.daily, 'views', (v) => `${v} views`)}</div>
        <div class="card"><h3>Popular services</h3>${bars(s.top_services, (r) => r.title, (r) => r.n)}</div>
        <div class="card"><h3>Most viewed artworks</h3>${bars(s.top_artworks, (r) => decodeURIComponent(r.slug), (r) => r.n)}</div>
        <div class="card"><h3>Top pages</h3>${bars(s.top_pages, (r) => r.path, (r) => r.n)}</div>
        <div class="card"><h3>Enquiries by type</h3>${bars(Object.entries(s.requests_by_kind || {}), ([k]) => statusLabel(k), ([, v]) => v)}</div>
      </div>` : ''}
      <div class="admin-cols mt-2">
        ${ctx.can('bookings.view') ? `<div class="card"><h3>Upcoming sessions <a class="small" href="${url('admin/bookings.html')}">All</a></h3>${table([{ label: 'When', html: (r) => esc(fmtDateTime(r.starts_at, 'Asia/Kolkata')) }, { label: 'Service', key: 'service_title' }, { label: 'Client', key: 'customer_name' }, { label: '', html: (r) => statusBadge(r.status) }], upcoming.data || [], { empty: 'No upcoming sessions.' })}</div>` : ''}
        ${ctx.can('requests.view') ? `<div class="card"><h3>New requests <a class="small" href="${url('admin/requests.html')}">All</a></h3>${table([{ label: 'Received', html: (r) => esc(fmtDate(r.created_at, { dateStyle: 'medium' })) }, { label: 'Type', html: (r) => esc(statusLabel(r.kind)) }, { label: 'From', key: 'name' }, { label: '', html: (r) => statusBadge(r.status) }], reqs.data || [], { empty: 'Nothing waiting.' })}</div>` : ''}
        ${ctx.can('orders.view') ? `<div class="card"><h3>Orders to ship <a class="small" href="${url('admin/orders.html')}">All</a></h3>${table([{ label: 'Order', key: 'code' }, { label: 'Total', html: (r) => money(r.total_paise) }, { label: '', html: (r) => statusBadge(r.status) }], orders.data || [], { empty: 'Nothing to ship.' })}</div>` : ''}
      </div>`;
  };
  await draw(30);
  document.querySelector('[data-days]')?.addEventListener('change', (e) => draw(+e.target.value));
}
