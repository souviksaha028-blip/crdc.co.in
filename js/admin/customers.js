// FILE #712 · Customers & staff · see docs/FILE-MAP.md
/* CRDC Admin — Customers & staff
   Profiles, their bookings / orders / requests, newsletter subscribers and,
   for administrators, staff roles. */
import { $, esc, url, money, fmtDate, statusBadge, toast, showError, confirmDialog } from '../components.js';
import { must } from '../database.js';
import { ctx, area } from './shell.js';
import { table, panel } from './ui.js';
import { deleteAccount } from './accountdelete.js';

const ROLES = ['customer', 'staff', 'editor', 'manager', 'admin'];
let rows = []; let q = ''; let role = '';
async function load() { rows = must(await ctx.db.from('profiles').select('*').is('deleted_at', null).order('created_at', { ascending: false }).limit(1000)); }
function draw() {
  const f = rows.filter((r) => (!role || r.role === role) && (!q || `${r.full_name} ${r.email} ${r.phone}`.toLowerCase().includes(q)));
  $('[data-list]').innerHTML = table([
    { label: 'Name', html: (r) => `<button class="link strong" data-open="${r.id}">${esc(r.full_name || '—')}</button><div class="small muted">${esc(r.email)}</div>` },
    { label: 'Phone', key: 'phone' }, { label: 'Country', key: 'country' }, { label: 'Joined', html: (r) => esc(fmtDate(r.created_at, { dateStyle: 'medium' })) },
    { label: 'Newsletter', html: (r) => (r.marketing_opt_in ? 'Yes' : '') }, { label: 'Role', html: (r) => (r.role === 'customer' ? '' : statusBadge(r.role)) },
  ], f, { empty: 'No customers yet.' });
}
async function open(id) {
  const p = rows.find((r) => r.id === id);
  const [b, o, r] = await Promise.all([
    ctx.can('bookings.view') ? ctx.db.from('bookings').select('id,code,service_title,starts_at,status').eq('user_id', id).order('starts_at', { ascending: false }) : { data: [] },
    ctx.can('orders.view') ? ctx.db.from('orders').select('code,total_paise,status,created_at').eq('user_id', id).neq('status', 'expired') : { data: [] },
    ctx.can('requests.view') ? ctx.db.from('requests').select('code,kind,subject,status').eq('user_id', id) : { data: [] }]);
  const d = panel({ title: p.full_name || p.email, body: `<dl class="specs small"><dt>Email</dt><dd><a href="mailto:${esc(p.email)}">${esc(p.email)}</a></dd><dt>Phone</dt><dd>${esc(p.phone || '—')}</dd><dt>Time zone</dt><dd>${esc(p.timezone || '')}</dd>
      <dt>Address</dt><dd>${esc(Object.values(p.address || {}).filter(Boolean).join(', ') || '—')}</dd></dl>
    ${ctx.isAdmin() ? `<div class="field mt-1"><label>Role</label><select data-role>${ROLES.map((x) => `<option ${x === p.role ? 'selected' : ''}>${x}</option>`).join('')}</select><span class="hint">Staff roles see the administration area. Employees and collaborators are added and given permissions in Settings → Roles & permissions.</span></div>` : ''}
    <h3 class="mt-2">Bookings</h3>${table([{ label: 'Code', html: (x) => `<a href="${url('admin/bookings.html?id=' + x.id)}">${esc(x.code)}</a>` }, { label: 'Service', key: 'service_title' }, { label: 'When', html: (x) => esc(fmtDate(x.starts_at, { dateStyle: 'medium' })) }, { label: '', html: (x) => statusBadge(x.status) }], b.data || [], { empty: 'None.' })}
    <h3 class="mt-2">Orders</h3>${table([{ label: 'Code', key: 'code' }, { label: 'Total', html: (x) => money(x.total_paise) }, { label: '', html: (x) => statusBadge(x.status) }], o.data || [], { empty: 'None.' })}
    <h3 class="mt-2">Requests</h3>${table([{ label: 'Code', key: 'code' }, { label: 'Type', key: 'kind' }, { label: 'Subject', key: 'subject' }, { label: '', html: (x) => statusBadge(x.status) }], r.data || [], { empty: 'None.' })}`,
    extra: ctx.isAdmin() && p.role !== 'admin' ? '<button type="button" class="btn small ghost danger" data-delete>Delete account</button>' : '' });
  d.addEventListener('click', async (e) => {
    if (!e.target.closest('[data-delete]') || !(await deleteAccount(p.id))) return;
    d.close(); d.remove(); rows = rows.filter((x) => x.id !== p.id); draw();
  });
  d.addEventListener('change', async (e) => {
    const s = e.target.closest('[data-role]'); if (!s) return;
    if (!(await confirmDialog('Change role?', `${p.email} will become “${s.value}”.`, 'Change'))) { s.value = p.role; return; }
    try { must(await ctx.db.from('profiles').update({ role: s.value }).eq('id', p.id)); p.role = s.value; toast('Role updated.', 'success'); draw(); } catch (err) { showError(err); s.value = p.role; }
  });
}
export async function render() {
  area().innerHTML = `<div class="flex between"><div class="filters mb-0">${[['', 'Everyone'], ['customer', 'Customers'], ...ROLES.slice(1).map((r) => [r, r[0].toUpperCase() + r.slice(1)])].map(([k, l]) => `<button class="chip ${k === role ? 'is-active' : ''}" data-r="${k}">${l}</button>`).join('')}</div>
    <div class="flex"><input type="search" class="search-input" placeholder="Search" data-q><button class="btn small ghost" data-news>Newsletter list</button></div></div><div data-list class="mt-1"></div>`;
  await load(); draw();
  area().addEventListener('click', async (e) => {
    const r = e.target.closest('[data-r]'); if (r) { role = r.dataset.r; area().querySelectorAll('[data-r]').forEach((x) => x.classList.toggle('is-active', x === r)); draw(); }
    const o = e.target.closest('[data-open]'); if (o) open(o.dataset.open);
    if (e.target.closest('[data-news]')) {
      const subs = must(await ctx.db.from('newsletter_subscribers').select('*').is('unsubscribed_at', null).order('created_at', { ascending: false }));
      const csv = ['email,source,subscribed', ...subs.map((s) => `${s.email},${s.source || ''},${s.created_at}`)].join('\n');
      panel({ title: `Newsletter — ${subs.length} subscribers`, body: `<p><a class="btn small" download="crdc-newsletter.csv" href="data:text/csv;charset=utf-8,${encodeURIComponent(csv)}">Download CSV</a></p>` + table([{ label: 'Email', key: 'email' }, { label: 'Source', key: 'source' }, { label: 'Since', html: (s) => esc(fmtDate(s.created_at, { dateStyle: 'medium' })) }], subs) });
    }
  });
  $('[data-q]').oninput = (e) => { q = e.target.value.trim().toLowerCase(); draw(); };
  // Opened from search: show that customer straight away.
  const want = new URLSearchParams(location.search).get('id');
  if (want && rows.some((r) => r.id === want)) open(want).catch(showError);
}
