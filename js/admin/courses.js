// FILE #711 · Courses · see docs/FILE-MAP.md
/* CRDC Admin — Courses, workshops and registrations */
import { esc, money, fmtDate, statusBadge, statusLabel, toast, showError } from '../components.js';
import { must } from '../database.js';
import { ctx, area } from './shell.js';
import { crud } from './crud.js';
import { table, panel } from './ui.js';

const FIELDS = [
  { key: 'title', label: 'Title', required: true, full: true }, { key: 'slug', label: 'Slug', type: 'slug', required: true }, { key: 'category', label: 'Category' },
  { key: 'summary', label: 'Summary', type: 'textarea', rows: 2, full: true }, { key: 'body', label: 'Description & syllabus', type: 'richtext' }, { key: 'image', label: 'Image', type: 'image', full: true },
  { key: 'starts_on', label: 'Starts', type: 'date' }, { key: 'ends_on', label: 'Ends', type: 'date' }, { key: 'schedule', label: 'Schedule', placeholder: 'e.g. Saturdays, 10:00–13:00 IST' },
  { key: 'mode', label: 'Mode', type: 'select', required: true, options: [['in_person', 'In person'], ['online', 'Online'], ['hybrid', 'Hybrid']] }, { key: 'location', label: 'Location' },
  { key: 'fee_paise', label: 'Fee (₹, 0 = free)', type: 'money' }, { key: 'seats', label: 'Seats', type: 'number' },
  { key: 'tax', type: 'tax', codeKey: 'sac', hint: 'The fee includes this GST. Registration invoices use it.' },
  { key: 'status', label: 'Status', type: 'select', required: true, options: [['draft', 'Draft'], ['published', 'Open for registration'], ['closed', 'Registration closed'], ['archived', 'Archived']] }, { key: 'sort', label: 'Order', type: 'number' },
];

async function registrations(c) {
  const rows = must(await ctx.db.from('course_registrations').select('*').eq('course_id', c.id).order('created_at'));
  const d = panel({ title: `Registrations — ${c.title}`, body: `<p class="small muted">${rows.filter((r) => r.status === 'confirmed').length} confirmed${c.seats ? ` of ${c.seats} seats` : ''}.</p>` + table([
    { label: 'Name', html: (r) => `${esc(r.name)}<div class="small muted">${esc(r.email)} ${esc(r.phone || '')}</div>` }, { label: 'Code', key: 'code' }, { label: 'Paid', html: (r) => money(r.amount_paise) },
    { label: 'Status', html: (r) => `<select data-reg="${r.id}">${['interest', 'pending_payment', 'confirmed', 'waitlist', 'cancelled', 'expired'].map((s) => `<option value="${s}" ${s === r.status ? 'selected' : ''}>${statusLabel(s)}</option>`).join('')}</select>` },
  ], rows, { empty: 'No registrations yet.' }) + (rows.length ? `<p class="mt-1"><a class="btn small ghost" download="${esc(c.slug)}-registrations.csv" href="data:text/csv;charset=utf-8,${encodeURIComponent(['name,email,phone,status,code', ...rows.map((r) => [r.name, r.email, r.phone || '', r.status, r.code].map((x) => `"${String(x).replace(/"/g, '""')}"`).join(','))].join('\n'))}">Download CSV</a></p>` : '') });
  d.addEventListener('change', async (e) => { const s = e.target.closest('[data-reg]'); if (!s) return; if (!ctx.can('courses.manage')) { s.disabled = true; return showError(new Error('You can view registrations but not change them.')); } try { must(await ctx.db.from('course_registrations').update({ status: s.value }).eq('id', s.dataset.reg)); toast('Updated.', 'success'); } catch (err) { showError(err); } });
}

export async function render() {
  const may = ctx.can('courses.manage');
  const api = await crud({ el: area(), table: 'courses', noun: 'course', fields: FIELDS, order: [['sort', true], ['starts_on', true]], drafts: true, canEdit: may, canCreate: may, canDelete: may,
    defaults: { mode: 'in_person', status: 'draft', fee_paise: 0, sort: 0 },
    columns: [{ label: 'Course', key: 'title' }, { label: 'Dates', html: (r) => esc(r.starts_on ? fmtDate(r.starts_on, { dateStyle: 'medium' }) : r.schedule || 'TBA') },
      { label: 'Fee', html: (r) => (r.fee_paise ? money(r.fee_paise) : 'Free') }, { label: 'Seats', key: 'seats' }, { label: 'Status', html: (r) => statusBadge(r.status) }],
    extraActions: (r) => `<button class="link small" data-regs="${r.id}">Registrations</button>`,
    beforeSave: (v) => { v.fee_paise ??= 0; if (v.ends_on && v.starts_on && v.ends_on < v.starts_on) throw new Error('End date is before start date'); } });
  area().addEventListener('click', (e) => { const b = e.target.closest('[data-regs]'); if (b) registrations(api.rows().find((r) => r.id === b.dataset.regs)); });
}
