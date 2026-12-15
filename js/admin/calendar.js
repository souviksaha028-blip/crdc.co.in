// FILE #706 · Calendar & availability · see docs/FILE-MAP.md
/* CRDC Admin — Calendar & availability
   Month view of bookings, blocked dates / holidays / custom hours ("events"),
   weekly working hours (calendar settings), and the booking rules (time zone,
   slot interval, buffer, limits, notice, holds, cancellation windows, breaks),
   which belong to the Bookings permissions. Each part shows only for people
   who have that permission; the server checks every change again. */
import { $, $$, esc, url, fmtDate, fmtTime, toast, showError, confirmDialog, icon } from '../components.js';
import { must } from '../database.js';
import { ctx, area } from './shell.js';
import { formHTML, readForm, table, panel } from './ui.js';

const DAYS = ['Sunday', 'Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday'];
const SETTINGS = [
  { key: 'timezone', label: 'Studio time zone', required: true },
  { key: 'slot_interval_min', label: 'Start times every (minutes)', type: 'number', required: true },
  { key: 'buffer_min', label: 'Break after each session (minutes)', type: 'number', required: true },
  { key: 'max_per_day', label: 'Maximum appointments per day', type: 'number', required: true },
  { key: 'min_notice_hours', label: 'Minimum notice (hours)', type: 'number', required: true },
  { key: 'max_advance_days', label: 'Bookable up to (days ahead)', type: 'number', required: true },
  { key: 'hold_minutes', label: 'Hold a slot during payment (minutes)', type: 'number', required: true },
  { key: 'cancel_hours', label: 'Clients may cancel until (hours before)', type: 'number', required: true },
  { key: 'reschedule_hours', label: 'Clients may reschedule until (hours before)', type: 'number', required: true },
  { key: 'auto_refund', label: 'Refund automatically when a client cancels in time', type: 'checkbox' },
  { key: 'daily_breaks', label: 'Daily breaks', type: 'repeater', item: 'break', fields: [{ key: 'start', label: 'From', type: 'time', required: true }, { key: 'end', label: 'To', type: 'time', required: true }] },
];

let month = new Date(); month.setDate(1);
let excRows = [];

/** Booking rules (Bookings → "Manage booking-related settings"). Also opened from the Bookings page. */
export async function bookingRulesPanel() {
  const cfg = must(await ctx.db.from('booking_settings').select('*').eq('id', 1).single());
  panel({ title: 'Booking rules', body: formHTML(SETTINGS, cfg) + '<p class="small muted">Per-service duration, buffer and daily limits are set in Services & pricing.</p>', onSave: async (d) => {
    const v = readForm($('[data-scope]', d), SETTINGS, {});
    if ((v.daily_breaks || []).some((b) => !b.start || !b.end || b.end <= b.start)) throw new Error('Each break needs a start time before its end time');
    v.updated_at = new Date().toISOString();
    must(await ctx.db.from('booking_settings').update(v).eq('id', 1)); toast('Booking rules saved.', 'success');
  } });
}

async function drawMonth() {
  const y = month.getFullYear(); const m = month.getMonth();
  const from = new Date(y, m, 1); const to = new Date(y, m + 1, 1);
  const [bk, ex] = await Promise.all([
    ctx.db.from('bookings').select('id,code,kind,starts_at,service_title,customer_name,status').in('status', ['confirmed', 'pending_approval', 'completed', 'partially_paid', 'link_generated', 'link_sent', 'viewed', 'change_requested', 'awaiting_payment']).gte('starts_at', from.toISOString()).lt('starts_at', to.toISOString()).order('starts_at'),
    ctx.db.from('availability_exceptions').select('*').gte('date', from.toISOString().slice(0, 10)).lt('date', to.toISOString().slice(0, 10)),
  ]);
  const byDay = {}; (bk.data || []).forEach((b) => { const k = new Date(b.starts_at).toLocaleDateString('en-CA', { timeZone: 'Asia/Kolkata' }); (byDay[k] ??= []).push(b); });
  const exc = {}; (ex.data || []).forEach((x) => (exc[x.date] = x));
  const last = new Date(y, m + 1, 0).getDate(); const lead = (new Date(y, m, 1).getDay() + 6) % 7;
  $('[data-month]').innerHTML = `<div class="cal-head"><button class="circle-btn" data-mv="-1" aria-label="Previous month">${icon.left}</button><h3>${esc(fmtDate(from, { month: 'long', year: 'numeric' }))}</h3><button class="circle-btn" data-mv="1" aria-label="Next month">${icon.right}</button></div>
    <div class="admin-month">${['Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat', 'Sun'].map((d) => `<span class="cal-dow">${d}</span>`).join('')}${'<span></span>'.repeat(lead)}
    ${Array.from({ length: last }, (_, i) => {
      const k = `${y}-${String(m + 1).padStart(2, '0')}-${String(i + 1).padStart(2, '0')}`; const x = exc[k];
      return `<div class="am-day ${x ? 'is-' + x.kind : ''}"><span class="am-n">${i + 1}</span>${x ? `<span class="am-x">${esc(x.kind === 'custom' ? `${x.start_time.slice(0, 5)}–${x.end_time.slice(0, 5)}` : x.kind)}${x.note ? ' · ' + esc(x.note) : ''}</span>` : ''}
        ${(byDay[k] || []).map((b) => `<a class="am-b ${b.status} ${['confirmed', 'completed', 'partially_paid', 'pending_approval'].includes(b.status) ? '' : 'is-held'}" href="${url(b.kind === 'custom' ? 'admin/custom-booking.html?id=' + b.id : 'admin/bookings.html?id=' + b.id)}" ${b.kind === 'custom' && !['confirmed', 'completed', 'partially_paid'].includes(b.status) ? 'title="Held for a client link (not yet paid)"' : ''}>${esc(fmtTime(b.starts_at, 'Asia/Kolkata'))} ${esc(b.customer_name)}</a>`).join('')}</div>`;
    }).join('')}</div>`;
}

async function drawRules() {
  const rules = must(await ctx.db.from('availability_rules').select('*').order('weekday').order('start_time'));
  $('[data-rules]').innerHTML = [1, 2, 3, 4, 5, 6, 0].map((d) => `<div class="rule-day"><strong>${DAYS[d]}</strong><div>${rules.filter((r) => r.weekday === d).map((r) => `
    <span class="chip ${r.is_active ? '' : 'muted'}">${r.start_time.slice(0, 5)}–${r.end_time.slice(0, 5)} ${ctx.can('calendar.settings') ? `<button class="link small" data-rule-rm="${r.id}" aria-label="Remove">×</button>` : ''}</span>`).join('') || '<span class="small muted">Closed</span>'}
    ${ctx.can('calendar.settings') ? `<button class="link small" data-rule-add="${d}">+ hours</button>` : ''}</div></div>`).join('');
}

async function drawExceptions() {
  const today = new Date().toISOString().slice(0, 10);
  const rows = must(await ctx.db.from('availability_exceptions').select('*').gte('date', today).order('date'));
  $('[data-exc]').innerHTML = table([
    { label: 'Date', html: (r) => esc(fmtDate(r.date, { weekday: 'short', day: 'numeric', month: 'short', year: 'numeric' })) },
    { label: 'Type', html: (r) => esc(r.kind === 'custom' ? `Custom hours ${r.start_time.slice(0, 5)}–${r.end_time.slice(0, 5)}` : r.kind === 'holiday' ? 'Holiday' : 'Blocked') },
    { label: 'Note', key: 'note' }, { label: '', cls: 'right', html: (r) => [ctx.can('calendar.edit') ? `<button class="link small" data-exc-edit="${r.id}">Edit</button>` : '',
      ctx.can('calendar.delete') ? `<button class="link small danger" data-exc-rm="${r.id}">Remove</button>` : ''].filter(Boolean).join(' · ') },
  ], rows, { empty: 'No blocked dates or holidays ahead.' });
  excRows = rows;
}

export async function render() {
  const rules = ctx.can('bookings.settings');
  const cfg = rules ? must(await ctx.db.from('booking_settings').select('*').eq('id', 1).single()) : null;
  area().innerHTML = `
    <div class="card"><div data-month></div><p class="small muted mt-1">Bookings in IST. Shaded days are blocked, holidays or custom hours.</p></div>
    <div class="admin-cols mt-2">
      <div class="card"><h3>Weekly working hours</h3><p class="small muted">Sessions are offered inside these windows (studio time). Add several windows per day for split hours.</p><div data-rules class="mt-1"></div></div>
      <div class="card"><h3>Blocked dates, holidays & custom hours</h3>${ctx.can('calendar.add') ? '<button class="btn small mt-1" data-exc-add>Add date</button>' : ''}<div data-exc class="mt-1"></div></div>
    </div>
    ${rules ? `<div class="card mt-2"><h3>Booking rules</h3><form data-settings>${formHTML(SETTINGS, cfg)}<div class="flex between mt-1"><span class="small muted">Per-service duration, buffer and daily limits are set in Services & pricing.</span><button class="btn small" type="submit">Save rules</button></div></form></div>` : ''}`;
  const { wireForm } = await import('./ui.js'); wireForm(area());
  await Promise.all([drawMonth(), drawRules(), drawExceptions()]);

  if (rules) $('[data-settings]').onsubmit = async (e) => {
    e.preventDefault();
    try {
      const v = readForm($('[data-settings] [data-scope]'), SETTINGS, {});
      if ((v.daily_breaks || []).some((b) => !b.start || !b.end || b.end <= b.start)) throw new Error('Each break needs a start time before its end time');
      v.updated_at = new Date().toISOString();
      must(await ctx.db.from('booking_settings').update(v).eq('id', 1)); toast('Booking rules saved.', 'success');
    } catch (err) { showError(err); }
  };
  area().addEventListener('click', async (e) => {
    const mv = e.target.closest('[data-mv]'); if (mv) { month = new Date(month.getFullYear(), month.getMonth() + Number(mv.dataset.mv), 1); return drawMonth(); }
    const ra = e.target.closest('[data-rule-add]');
    if (ra) {
      const fields = [{ key: 'start_time', label: 'From', type: 'time', required: true }, { key: 'end_time', label: 'To', type: 'time', required: true }];
      panel({ title: `Working hours — ${DAYS[ra.dataset.ruleAdd]}`, body: formHTML(fields, { start_time: '10:00', end_time: '18:00' }), onSave: async (d) => {
        const v = readForm($('[data-scope]', d), fields); if (!v.start_time || !v.end_time || v.end_time <= v.start_time) throw new Error('End must be after start');
        must(await ctx.db.from('availability_rules').insert({ weekday: Number(ra.dataset.ruleAdd), ...v })); drawRules(); drawMonth();
      } });
    }
    const rr = e.target.closest('[data-rule-rm]'); if (rr) { try { must(await ctx.db.from('availability_rules').delete().eq('id', rr.dataset.ruleRm)); drawRules(); } catch (err) { showError(err); } }
    if (e.target.closest('[data-exc-add]')) {
      const fields = [{ key: 'date', label: 'Date', type: 'date', required: true }, { key: 'to', label: 'Until (optional, for a range)', type: 'date' },
        { key: 'kind', label: 'Type', type: 'select', required: true, options: [['blocked', 'Blocked (no bookings)'], ['holiday', 'Holiday'], ['custom', 'Custom hours']] },
        { key: 'start_time', label: 'From (custom hours)', type: 'time' }, { key: 'end_time', label: 'To (custom hours)', type: 'time' }, { key: 'note', label: 'Note', full: true }];
      panel({ title: 'Block a date or set custom hours', body: formHTML(fields, { kind: 'blocked' }), onSave: async (d) => {
        const v = readForm($('[data-scope]', d), fields);
        if (!v.date) throw new Error('Choose a date');
        if (v.kind === 'custom' && (!v.start_time || !v.end_time || v.end_time <= v.start_time)) throw new Error('Custom hours need a start before the end');
        if (v.kind !== 'custom') { v.start_time = null; v.end_time = null; }
        const days = []; for (let t = new Date(v.date + 'T00:00:00'); t <= new Date((v.to || v.date) + 'T00:00:00') && days.length < 366; t.setDate(t.getDate() + 1)) days.push(t.toLocaleDateString('en-CA'));
        must(await ctx.db.from('availability_exceptions').insert(days.map((date) => ({ date, kind: v.kind, start_time: v.start_time, end_time: v.end_time, note: v.note }))));
        const { count } = await ctx.db.from('bookings').select('id', { count: 'exact', head: true }).in('status', ['confirmed', 'pending_approval']).gte('starts_at', new Date(days[0] + 'T00:00:00+05:30').toISOString()).lt('starts_at', new Date(new Date(days.at(-1) + 'T00:00:00+05:30').getTime() + 864e5).toISOString());
        toast(count ? `Saved. Note: ${count} existing booking(s) fall on these dates — reschedule or cancel them in Bookings.` : 'Saved.', count ? 'error' : 'success', 9000);
        drawExceptions(); drawMonth();
      } });
    }
    const xe = e.target.closest('[data-exc-edit]');
    if (xe) {
      const rec = excRows.find((x) => x.id === xe.dataset.excEdit);
      const fields = [{ key: 'kind', label: 'Type', type: 'select', required: true, options: [['blocked', 'Blocked (no bookings)'], ['holiday', 'Holiday'], ['custom', 'Custom hours']] },
        { key: 'start_time', label: 'From (custom hours)', type: 'time' }, { key: 'end_time', label: 'To (custom hours)', type: 'time' }, { key: 'note', label: 'Note', full: true }];
      panel({ title: `Edit ${fmtDate(rec.date, { dateStyle: 'medium' })}`, body: formHTML(fields, { ...rec, start_time: rec.start_time?.slice(0, 5), end_time: rec.end_time?.slice(0, 5) }), onSave: async (d) => {
        const v = readForm($('[data-scope]', d), fields);
        if (v.kind === 'custom' && (!v.start_time || !v.end_time || v.end_time <= v.start_time)) throw new Error('Custom hours need a start before the end');
        if (v.kind !== 'custom') { v.start_time = null; v.end_time = null; }
        must(await ctx.db.from('availability_exceptions').update(v).eq('id', rec.id)); toast('Saved.', 'success'); drawExceptions(); drawMonth();
      } });
    }
    const xr = e.target.closest('[data-exc-rm]'); if (xr && await confirmDialog('Remove this date?', 'Normal working hours will apply again.', 'Remove')) { must(await ctx.db.from('availability_exceptions').delete().eq('id', xr.dataset.excRm)); drawExceptions(); drawMonth(); }
  });
}
