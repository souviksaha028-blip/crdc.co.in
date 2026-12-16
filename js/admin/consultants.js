// FILE #735 · Consultants (who leads consultations and classes) · see docs/FILE-MAP.md
/* CRDC Admin — Consultants
   The administrator adds consultants, links them to the services they lead and, if they have one,
   to their staff account (so they see their bookings). Staff with "View consultants" see the list.
   Assigning a consultant to a booking happens in Bookings; leave and hours in Booking Availability. */
import { $, esc } from '../components.js';
import { must, invoke } from '../database.js';
import { ctx, area } from './shell.js';
import { crud } from './crud.js';

let services = []; let links = new Map(); let pendingLinks = null;

export async function render() {
  const admin = ctx.isAdmin();
  const [svc, ov, staff] = await Promise.all([
    ctx.db.from('services').select('id,title').order('title').then((r) => r.data || []),
    invoke('consult', { action: 'overview' }).catch(() => ({ consultants: [] })),
    admin ? ctx.db.from('profiles').select('id,full_name,email,role').neq('role', 'customer').order('full_name').then((r) => r.data || []) : [],
  ]);
  services = svc; links = new Map((ov.consultants || []).map((c) => [c.id, c.service_ids || []]));
  area().innerHTML = `<p class="small muted">Consultants lead consultations and classes. Link each one to the services they offer: with automatic assignment on (Booking Availability), a free linked consultant is chosen when a client books.
    Leave and personal hours are set in <a href="calendar.html">Booking Availability</a>; assign or change the consultant of a booking in <a href="bookings.html">Bookings</a>.</p>
    ${admin ? '' : '<p class="small muted">Only the administrator adds or edits consultants.</p>'}<div data-list class="mt-1"></div>`;
  const svcName = (id) => services.find((s) => s.id === id)?.title || '';
  const fields = (rec) => {
    rec.service_ids = rec.id ? links.get(rec.id) || [] : rec.service_ids || [];
    return [
      { key: 'name', label: 'Name', required: true }, { key: 'title', label: 'Role shown to clients', placeholder: 'e.g. Sculptor, art educator' },
      { key: 'email', label: 'Email (for assignment notices; never shown to clients)', type: 'email' }, { key: 'phone', label: 'Phone (private)' },
      { key: 'bio', label: 'Short introduction', type: 'textarea', rows: 3, full: true }, { key: 'photo', label: 'Photo', type: 'image', full: true },
      { key: 'service_ids', label: 'Services they lead', type: 'multi', options: services.map((s) => [s.id, s.title]) },
      { key: 'user_id', label: 'Staff account (optional)', type: 'select', options: staff.map((p) => [p.id, `${p.full_name || p.email} (${p.role})`]), hint: 'Their account: they get notices of new bookings and, as a Teacher, see My classes to confirm completed classes.' },
      { key: 'max_per_day', label: 'Most appointments per day (blank = no limit)', type: 'number' },
      { key: 'auto_assign', label: 'May be assigned automatically', type: 'checkbox' }, { key: 'is_active', label: 'Active', type: 'checkbox' }, { key: 'sort', label: 'Order', type: 'number' },
    ];
  };
  await crud({
    el: $('[data-list]'), table: 'consultants', noun: 'consultant', fields, order: [['sort', true], ['name', true]],
    canEdit: admin, canCreate: admin, canDelete: admin, defaults: { auto_assign: true, is_active: true, sort: 0 },
    columns: [
      { label: 'Consultant', html: (r) => `${esc(r.name)}${r.title ? `<div class="small muted">${esc(r.title)}</div>` : ''}` },
      { label: 'Services', html: (r) => esc((links.get(r.id) || []).map(svcName).filter(Boolean).join(', ') || '—') },
      { label: 'Assignment', html: (r) => `${r.auto_assign ? 'Automatic or manual' : 'Manual only'}${r.max_per_day ? `<div class="small muted">at most ${r.max_per_day} a day</div>` : ''}` },
      { label: 'Status', html: (r) => (r.is_active ? '<span class="badge ok">Active</span>' : '<span class="badge info">Inactive</span>') },
    ],
    beforeSave: (v) => {
      pendingLinks = v.service_ids || []; delete v.service_ids;
      v.email = v.email || null; v.user_id = v.user_id || null;
      if (v.max_per_day != null && (v.max_per_day < 1 || v.max_per_day > 50)) throw new Error('Appointments per day must be between 1 and 50');
    },
    afterSave: async (saved) => {
      const before = links.get(saved.id) || []; const after = pendingLinks || [];
      const add = after.filter((x) => !before.includes(x)); const rm = before.filter((x) => !after.includes(x));
      if (add.length) must(await ctx.db.from('consultant_services').insert(add.map((service_id) => ({ consultant_id: saved.id, service_id }))));
      if (rm.length) must(await ctx.db.from('consultant_services').delete().eq('consultant_id', saved.id).in('service_id', rm));
      links.set(saved.id, after);
    },
  });
}
