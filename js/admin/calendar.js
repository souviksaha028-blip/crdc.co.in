// FILE #706 · Booking Availability (calendar, window, schedules, exceptions) · see docs/FILE-MAP.md
/* CRDC Admin — Booking Availability
   - Advance booking window and how dates are released (administrator only; others see it).
   - Month view: bookings (with their consultant), class sessions, holidays, blocked dates, leave.
   - Weekly working hours of the studio, of one service or of one consultant.
   - Exceptions: holidays (also every year), blocked days or date ranges, blocked time slots,
     custom hours, consultant leave, closures of one service.
   - Booking rules (Bookings permission): intervals, breaks, limits, notice, holds, cancellation.
   Each part shows only for people who have that permission; the server checks every change again. */
import { $, esc, url, fmtDate, fmtTime, toast, showError, confirmDialog, icon } from '../components.js';
import { must, invoke } from '../database.js';
import { ctx, area } from './shell.js';
import { formHTML, readForm, table, panel, wireForm } from './ui.js';

const TZ = 'Asia/Kolkata';
const DAYS = ['Sunday', 'Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday'];
const ISO_DAYS = [[1, 'Monday'], [2, 'Tuesday'], [3, 'Wednesday'], [4, 'Thursday'], [5, 'Friday'], [6, 'Saturday'], [7, 'Sunday']];
const WINDOWS = [[7, '7 days'], [14, '14 days'], [21, '21 days'], [30, '1 month'], [60, '2 months'], [90, '3 months'], [180, '6 months'], [365, '12 months']];
const SETTINGS = [
  { key: 'slot_interval_min', label: 'Start times every (minutes)', type: 'number', required: true },
  { key: 'buffer_min', label: 'Break after each session (minutes)', type: 'number', required: true },
  { key: 'max_per_day', label: 'Maximum appointments per day (studio)', type: 'number', required: true },
  { key: 'min_notice_hours', label: 'Minimum notice (hours)', type: 'number', required: true },
  { key: 'hold_minutes', label: 'Hold a slot during payment (minutes)', type: 'number', required: true },
  { key: 'cancel_hours', label: 'Clients may cancel until (hours before)', type: 'number', required: true },
  { key: 'reschedule_hours', label: 'Clients may reschedule until (hours before)', type: 'number', required: true },
  { key: 'auto_refund', label: 'Refund automatically when a client cancels in time', type: 'checkbox' },
  { key: 'daily_breaks', label: 'Daily breaks', type: 'repeater', item: 'break', fields: [{ key: 'start', label: 'From', type: 'time', required: true }, { key: 'end', label: 'To', type: 'time', required: true }] },
];

let month = new Date(); month.setDate(1);
let excRows = []; let services = []; let consultants = []; let scope = '';
const svcName = (id) => services.find((s) => s.id === id)?.title || 'a service';
const conName = (id) => consultants.find((c) => c.id === id)?.name || 'a consultant';
const dkey = (d) => d.toLocaleDateString('en-CA');
const addDays = (s, n) => { const d = new Date(s + 'T00:00:00'); d.setDate(d.getDate() + n); return dkey(d); };

/** Booking rules (Bookings → "Manage booking-related settings"). Also opened from the Bookings page. */
export async function bookingRulesPanel() {
  const cfg = must(await ctx.db.from('booking_settings').select('*').eq('id', 1).single());
  panel({ title: 'Booking rules', body: formHTML(SETTINGS, cfg) + '<p class="small muted">The advance booking window is in Booking Availability. Per-service duration, buffer and daily limits are set in Consultancy & Teaching Services.</p>', onSave: async (d) => {
    const v = readForm($('[data-scope]', d), SETTINGS, {});
    if ((v.daily_breaks || []).some((b) => !b.start || !b.end || b.end <= b.start)) throw new Error('Each break needs a start time before its end time');
    v.updated_at = new Date().toISOString();
    must(await ctx.db.from('booking_settings').update(v).eq('id', 1)); toast('Booking rules saved.', 'success');
  } });
}

// ------------------------------------------------------------ booking window --
const nowText = (ov) => `Today clients can book until <strong>${esc(fmtDate(ov.last_open, { weekday: 'short', day: 'numeric', month: 'long', year: 'numeric' }))}</strong>. The calendar shows dates until ${esc(fmtDate(ov.visible_until, { day: 'numeric', month: 'long', year: 'numeric' }))}.`;
function windowHTML(cfg, ov) {
  const admin = ctx.isAdmin(); const dis = admin ? '' : 'disabled';
  const preset = WINDOWS.some(([d]) => d === Number(cfg.max_advance_days));
  const sel = (name, opts, v) => `<select name="${name}" ${dis}>${opts.map(([o, l]) => `<option value="${o}" ${String(v) === String(o) ? 'selected' : ''}>${esc(l)}</option>`).join('')}</select>`;
  return `<div class="card" data-window>
    <div class="flex between wrap"><h3>Advance booking window</h3>${admin ? '' : '<span class="chip muted">Set by the administrator</span>'}</div>
    <p class="small muted">Clients see the whole calendar ahead, but can only book dates inside this window. Later dates show “Bookings open soon”.</p>
    <p class="mt-1" data-window-now>${ov ? nowText(ov) : ''}</p>
    <form class="form-grid mt-1" data-window-form>
      <label class="field"><span class="label">Clients may book up to</span>${sel('window', [...WINDOWS, ['custom', 'Custom number of days']], preset ? cfg.max_advance_days : 'custom')}</label>
      <label class="field" data-show="custom-days" ${preset ? 'hidden' : ''}><span class="label">Days ahead (1–730)</span><input name="days" type="number" min="1" max="730" value="${esc(cfg.max_advance_days)}" ${dis}></label>
      <label class="field"><span class="label">How new dates open</span>${sel('release_mode', [['rolling', 'Rolling: every day, one more day opens'], ['weekly', 'Weekly: next week opens on a set day'], ['monthly', 'Monthly: next month opens on a set date'], ['custom', 'Custom: open until a date I choose']], cfg.release_mode)}</label>
      <label class="field" data-show="weekly"><span class="label">Next week opens every</span>${sel('release_weekday', ISO_DAYS, cfg.release_weekday)}</label>
      <label class="field" data-show="monthly"><span class="label">Next month opens on day</span><input name="release_monthday" type="number" min="1" max="28" value="${esc(cfg.release_monthday)}" ${dis}></label>
      <label class="field" data-show="custom"><span class="label">Open for booking until</span><input name="release_until" type="date" value="${esc(cfg.release_until || '')}" ${dis}></label>
      <label class="field"><span class="label">Calendar shows (months ahead)</span><input name="calendar_months" type="number" min="1" max="24" value="${esc(cfg.calendar_months)}" ${dis}></label>
      <label class="field"><span class="label">Studio time zone</span><input name="timezone" value="${esc(cfg.timezone)}" ${dis}></label>
      <label class="field full"><label class="check"><input type="checkbox" name="auto_assign" ${cfg.auto_assign ? 'checked' : ''} ${dis}> Assign a free consultant automatically when a client books</label>
        <span class="hint">Only consultants linked to the service and free at that time are chosen. Off: bookings wait for a consultant to be assigned in Bookings, and each one holds the whole studio.</span></label>
      <label class="field full"><label class="check"><input type="checkbox" name="approval_all" ${cfg.approval_all !== false ? 'checked' : ''} ${dis}> Every paid booking waits for administrative approval</label>
        <span class="hint">Shown to clients as “Payment received – awaiting administrative approval”. Off: only services marked “Bookings need approval” wait.</span></label>
      <label class="field"><span class="label">Complete a class automatically after (days without the client’s answer)</span><input name="auto_complete_days" type="number" min="1" max="365" value="${esc(cfg.auto_complete_days ?? 30)}" ${dis}></label>
      ${admin ? '<div class="full flex end"><button class="btn small" type="submit">Save window</button></div>' : ''}
    </form></div>`;
}
function wireWindow() {
  const f = $('[data-window-form]'); if (!f) return;
  const sync = () => {
    $('[data-show="custom-days"]', f).hidden = f.window.value !== 'custom';
    ['weekly', 'monthly', 'custom'].forEach((m) => ($(`[data-show="${m}"]`, f).hidden = f.release_mode.value !== m));
  };
  f.addEventListener('change', sync); sync();
  f.onsubmit = async (e) => {
    e.preventDefault();
    try {
      const days = f.window.value === 'custom' ? Number(f.days.value) : Number(f.window.value);
      if (!(days >= 1 && days <= 730)) throw new Error('The window must be between 1 and 730 days');
      if (f.release_mode.value === 'custom' && !f.release_until.value) throw new Error('Choose the date bookings are open until');
      must(await ctx.db.from('booking_settings').update({
        max_advance_days: days, release_mode: f.release_mode.value, release_weekday: Number(f.release_weekday.value), release_monthday: Number(f.release_monthday.value) || 25,
        release_until: f.release_until.value || null, calendar_months: Number(f.calendar_months.value) || 12, timezone: f.timezone.value.trim() || TZ,
        auto_assign: f.auto_assign.checked, approval_all: f.approval_all.checked, auto_complete_days: Math.min(365, Math.max(1, Number(f.auto_complete_days.value) || 30)), updated_at: new Date().toISOString(),
      }).eq('id', 1));
      toast('Booking window saved. It applies straight away.', 'success');
      const ov = await overview(); if (ov) $('[data-window-now]').innerHTML = nowText(ov);
      drawMonth();
    } catch (err) { showError(err); }
  };
}
async function overview() { try { return await invoke('consult', { action: 'overview' }); } catch { return null; } }

// ------------------------------------------------------------- month view --
/** The days (YYYY-MM-DD) of the given month that an exception covers, also for yearly ones. */
function excDays(x, y, m) {
  const out = []; const first = `${y}-${String(m + 1).padStart(2, '0')}-01`; const last = dkey(new Date(y, m + 1, 0));
  const spans = [[x.date, x.end_date || x.date]];
  if (x.yearly) for (const yy of [y - 1, y]) { const a = `${yy}${x.date.slice(4)}`; const len = Math.round((new Date((x.end_date || x.date) + 'T00:00:00') - new Date(x.date + 'T00:00:00')) / 864e5); spans.push([a, addDays(a, len)]); }
  for (const [a, b] of spans) for (let d = a < first ? first : a; d <= b && d <= last; d = addDays(d, 1)) if (!out.includes(d)) out.push(d);
  return out;
}
const excLabel = (x) => (x.consultant_id ? `${conName(x.consultant_id)} away` : x.kind === 'holiday' ? 'Holiday' : x.kind === 'custom' ? `Hours ${x.start_time.slice(0, 5)}–${x.end_time.slice(0, 5)}`
  : x.start_time ? `Blocked ${x.start_time.slice(0, 5)}–${x.end_time.slice(0, 5)}` : 'Blocked') + (x.service_id ? ` · ${svcName(x.service_id)}` : '');

async function drawMonth() {
  const y = month.getFullYear(); const m = month.getMonth();
  const from = new Date(y, m, 1); const to = new Date(y, m + 1, 1);
  const [bk, ex, ss] = await Promise.all([
    ctx.db.from('bookings').select('id,code,kind,starts_at,service_title,customer_name,status,consultant_id,session_id,series_id').in('status', ['confirmed', 'pending_approval', 'completed', 'partially_paid', 'link_generated', 'link_sent', 'viewed', 'change_requested', 'awaiting_payment']).gte('starts_at', from.toISOString()).lt('starts_at', to.toISOString()).order('starts_at'),
    ctx.db.from('availability_exceptions').select('*').lt('date', dkey(to)).or(`yearly.eq.true,date.gte.${dkey(from)},end_date.gte.${dkey(from)}`),
    ctx.db.from('class_sessions').select('id,series_id,service_id,starts_at,consultant_id').eq('status', 'scheduled').gte('starts_at', from.toISOString()).lt('starts_at', to.toISOString()).order('starts_at'),
  ]);
  const byDay = {}; (bk.data || []).filter((b) => !b.session_id && !b.series_id).forEach((b) => { (byDay[new Date(b.starts_at).toLocaleDateString('en-CA', { timeZone: TZ })] ??= []).push(b); });
  const seats = {}; (bk.data || []).filter((b) => b.session_id).forEach((b) => (seats[b.session_id] = (seats[b.session_id] || 0) + 1));
  const sess = {}; (ss.data || []).forEach((s) => { (sess[new Date(s.starts_at).toLocaleDateString('en-CA', { timeZone: TZ })] ??= []).push(s); });
  const exc = {}; (ex.data || []).forEach((x) => excDays(x, y, m).forEach((d) => (exc[d] ??= []).push(x)));
  const last = new Date(y, m + 1, 0).getDate(); const lead = (new Date(y, m, 1).getDay() + 6) % 7;
  $('[data-month]').innerHTML = `<div class="cal-head"><button class="circle-btn" data-mv="-1" aria-label="Previous month">${icon.left}</button><h3>${esc(fmtDate(from, { month: 'long', year: 'numeric' }))}</h3><button class="circle-btn" data-mv="1" aria-label="Next month">${icon.right}</button></div>
    <div class="admin-month">${['Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat', 'Sun'].map((d) => `<span class="cal-dow">${d}</span>`).join('')}${'<span></span>'.repeat(lead)}
    ${Array.from({ length: last }, (_, i) => {
      const k = `${y}-${String(m + 1).padStart(2, '0')}-${String(i + 1).padStart(2, '0')}`; const xs = exc[k] || [];
      const studio = xs.find((x) => !x.consultant_id && !x.service_id && !x.start_time);
      return `<div class="am-day ${studio ? 'is-' + studio.kind : ''}"><span class="am-n">${i + 1}</span>${xs.map((x) => `<span class="am-x ${x.consultant_id ? 'is-leave' : ''}">${esc(excLabel(x))}${x.note ? ' · ' + esc(x.note) : ''}</span>`).join('')}
        ${(sess[k] || []).map((s) => `<span class="am-b is-class" title="Class session">${esc(fmtTime(s.starts_at, TZ))} ${esc(svcName(s.service_id))}${seats[s.id] ? ` · ${seats[s.id]} booked` : ''}${s.consultant_id ? ` · ${esc(conName(s.consultant_id))}` : ''}</span>`).join('')}
        ${(byDay[k] || []).map((b) => `<a class="am-b ${b.status} ${['confirmed', 'completed', 'partially_paid', 'pending_approval'].includes(b.status) ? '' : 'is-held'}" href="${url(b.kind === 'custom' ? 'admin/custom-booking.html?id=' + b.id : 'admin/bookings.html?id=' + b.id)}" ${b.kind === 'custom' && !['confirmed', 'completed', 'partially_paid'].includes(b.status) ? 'title="Held for a client link (not yet paid)"' : ''}>${esc(fmtTime(b.starts_at, TZ))} ${esc(b.customer_name)}${b.consultant_id ? ` · ${esc(conName(b.consultant_id))}` : ''}</a>`).join('')}</div>`;
    }).join('')}</div>`;
}

// ------------------------------------------------------- weekly schedules --
function scopeFilter(q) {
  const [t, id] = scope.split(':');
  if (t === 's') return q.eq('service_id', id).is('consultant_id', null);
  if (t === 'c') return q.eq('consultant_id', id).is('service_id', null);
  return q.is('service_id', null).is('consultant_id', null);
}
async function drawRules() {
  const rules = must(await scopeFilter(ctx.db.from('availability_rules').select('*')).order('weekday').order('start_time'));
  const may = ctx.can('calendar.settings');
  const hint = !scope ? 'Sessions are offered inside these windows (studio time). Add several windows per day for split hours.'
    : rules.length ? (scope.startsWith('s:') ? 'This service is offered only inside these hours.' : 'This consultant is booked only inside these hours.')
      : (scope.startsWith('s:') ? 'No hours of its own: the studio hours apply to this service.' : 'No hours of their own: the studio hours apply to this consultant.');
  $('[data-rules-hint]').textContent = hint;
  $('[data-rules]').innerHTML = [1, 2, 3, 4, 5, 6, 0].map((d) => `<div class="rule-day"><strong>${DAYS[d]}</strong><div>${rules.filter((r) => r.weekday === d).map((r) => `
    <span class="chip ${r.is_active ? '' : 'muted'}">${r.start_time.slice(0, 5)}–${r.end_time.slice(0, 5)} ${may ? `<button class="link small" data-rule-rm="${r.id}" aria-label="Remove">×</button>` : ''}</span>`).join('') || `<span class="small muted">${scope && !rules.length ? '—' : 'Closed'}</span>`}
    ${may ? `<button class="link small" data-rule-add="${d}">+ hours</button>` : ''}</div></div>`).join('');
}

// ----------------------------------------------------------- exceptions --
const KINDS = [['holiday', 'Holiday or closed day'], ['blocked', 'Blocked day(s): no bookings'], ['slot', 'Blocked time slot'], ['custom', 'Custom hours for the day'], ['leave', 'Consultant leave or away']];
function excFields() {
  return [
    { key: 'type', label: 'Type', type: 'select', required: true, options: KINDS },
    { key: 'date', label: 'Date', type: 'date', required: true }, { key: 'end_date', label: 'Until (for several days)', type: 'date' },
    { key: 'start_time', label: 'From (time slot, custom hours or part-day leave)', type: 'time' }, { key: 'end_time', label: 'To', type: 'time' },
    { key: 'yearly', label: 'Repeat every year (annual holiday)', type: 'checkbox' },
    { key: 'service_id', label: 'Only for this service (blank = all)', type: 'select', options: services.map((s) => [s.id, s.title]) },
    { key: 'consultant_id', label: 'Consultant (for leave)', type: 'select', options: consultants.map((c) => [c.id, c.name]) },
    { key: 'note', label: 'Note (holidays show it to clients; leave notes stay private)', full: true },
  ];
}
const typeOf = (x) => (x.consultant_id ? 'leave' : x.kind === 'blocked' && x.start_time ? 'slot' : x.kind);
function toRow(v) {
  const r = { date: v.date, end_date: v.end_date && v.end_date > v.date ? v.end_date : null, note: v.note || null, yearly: false, service_id: null, consultant_id: null, start_time: null, end_time: null };
  if (!r.date) throw new Error('Choose a date');
  const times = () => { if (!v.start_time || !v.end_time || v.end_time <= v.start_time) throw new Error('Give a start time before the end time'); r.start_time = v.start_time; r.end_time = v.end_time; };
  switch (v.type) {
    case 'holiday': r.kind = 'holiday'; r.yearly = !!v.yearly; r.service_id = v.service_id || null; break;
    case 'blocked': r.kind = 'blocked'; r.yearly = !!v.yearly; r.service_id = v.service_id || null; break;
    case 'slot': r.kind = 'blocked'; times(); r.service_id = v.service_id || null; break;
    case 'custom': r.kind = 'custom'; times(); r.service_id = v.service_id || null; break;
    case 'leave': if (!v.consultant_id) throw new Error('Choose the consultant'); r.kind = 'blocked'; r.consultant_id = v.consultant_id; if (v.start_time || v.end_time) times(); break;
    default: throw new Error('Choose a type');
  }
  return r;
}
async function drawExceptions() {
  const today = dkey(new Date());
  const rows = must(await ctx.db.from('availability_exceptions').select('*').or(`yearly.eq.true,date.gte.${today},end_date.gte.${today}`).order('date'));
  const fmt = (d) => fmtDate(d, { weekday: 'short', day: 'numeric', month: 'short', year: 'numeric' });
  $('[data-exc]').innerHTML = table([
    { label: 'Date', html: (r) => esc(r.yearly ? `${fmtDate(r.date, { day: 'numeric', month: 'long' })}${r.end_date ? ' – ' + fmtDate(r.end_date, { day: 'numeric', month: 'long' }) : ''}, every year` : r.end_date ? `${fmt(r.date)} – ${fmt(r.end_date)}` : fmt(r.date)) },
    { label: 'Type', html: (r) => esc(excLabel(r)) },
    { label: 'Note', key: 'note' }, { label: '', cls: 'right', html: (r) => [ctx.can('calendar.edit') ? `<button class="link small" data-exc-edit="${r.id}">Edit</button>` : '',
      ctx.can('calendar.delete') ? `<button class="link small danger" data-exc-rm="${r.id}">Reopen</button>` : ''].filter(Boolean).join(' · ') },
  ], rows, { empty: 'No holidays, blocked dates or leave ahead.' });
  excRows = rows;
}
function excPanel(rec) {
  const fields = excFields(); const v0 = { type: rec ? typeOf(rec) : 'holiday', ...(rec || {}), start_time: rec?.start_time?.slice(0, 5), end_time: rec?.end_time?.slice(0, 5) };
  panel({ title: rec ? 'Edit date' : 'Add a holiday, blocked date, time slot or leave', body: formHTML(fields, v0) + '<p class="small muted">Existing bookings on these dates are kept: reschedule or cancel them in Bookings.</p>', onSave: async (d) => {
    const row = toRow(readForm($('[data-scope]', d), fields));
    if (rec) must(await ctx.db.from('availability_exceptions').update(row).eq('id', rec.id));
    else must(await ctx.db.from('availability_exceptions').insert(row));
    let q = ctx.db.from('bookings').select('id', { count: 'exact', head: true }).in('status', ['confirmed', 'pending_approval', 'partially_paid'])
      .gte('starts_at', new Date(row.date + 'T00:00:00+05:30').toISOString()).lt('starts_at', new Date(new Date((row.end_date || row.date) + 'T00:00:00+05:30').getTime() + 864e5).toISOString());
    if (row.consultant_id) q = q.eq('consultant_id', row.consultant_id);
    const { count } = await q;
    toast(count && !row.yearly ? `Saved. ${count} existing booking(s) fall on these dates. Reschedule or reassign them in Bookings.` : 'Saved.', count ? 'error' : 'success', 9000);
    drawExceptions(); drawMonth();
  }, onOpen: (d) => {
    const sync = () => {
      const t = $('[data-field="type"] select', d).value; const show = (key, on) => { const el = $(`[data-field="${key}"]`, d); if (el) el.hidden = !on; };
      show('start_time', ['slot', 'custom', 'leave'].includes(t)); show('end_time', ['slot', 'custom', 'leave'].includes(t));
      show('yearly', ['holiday', 'blocked'].includes(t)); show('consultant_id', t === 'leave'); show('service_id', t !== 'leave');
    };
    d.addEventListener('change', sync); sync();
  } });
}

// ------------------------------------------------------------------ page --
export async function render() {
  const rules = ctx.can('bookings.settings');
  const [cfg, ov, svc] = await Promise.all([
    ctx.db.from('booking_settings').select('*').eq('id', 1).single().then((r) => must(r)), overview(),
    ctx.db.from('services').select('id,title,format').order('title').then((r) => r.data || []),
  ]);
  services = svc; consultants = ov?.consultants || [];
  area().innerHTML = `
    ${windowHTML(cfg, ov)}
    <div class="card mt-2"><div data-month></div><p class="small muted mt-1">Times in ${esc(cfg.timezone || TZ)}. Shaded days are holidays or blocked for the whole studio.</p></div>
    <div class="admin-cols mt-2">
      <div class="card"><div class="flex between wrap"><h3>Weekly working hours</h3>
        <select data-scope-pick aria-label="Whose hours"><option value="">Studio (all services)</option>
          ${services.length ? `<optgroup label="One service">${services.map((s) => `<option value="s:${s.id}">${esc(s.title)}</option>`).join('')}</optgroup>` : ''}
          ${consultants.length ? `<optgroup label="One consultant">${consultants.map((c) => `<option value="c:${c.id}">${esc(c.name)}</option>`).join('')}</optgroup>` : ''}</select></div>
        <p class="small muted" data-rules-hint></p><div data-rules class="mt-1"></div></div>
      <div class="card"><h3>Holidays, blocked dates, time slots & leave</h3>${ctx.can('calendar.add') ? '<button class="btn small mt-1" data-exc-add>Add</button>' : ''}<div data-exc class="mt-1"></div></div>
    </div>
    ${rules ? `<div class="card mt-2"><h3>Booking rules</h3><form data-settings>${formHTML(SETTINGS, cfg)}<div class="flex between mt-1"><span class="small muted">Per-service duration, buffer, daily limits, notice and windows are set in Consultancy & Teaching Services.</span><button class="btn small" type="submit">Save rules</button></div></form></div>` : ''}`;
  wireForm(area()); wireWindow();
  await Promise.all([drawMonth(), drawRules(), drawExceptions()]);

  $('[data-scope-pick]').onchange = (e) => { scope = e.target.value; drawRules(); };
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
    try {
      const mv = e.target.closest('[data-mv]'); if (mv) { month = new Date(month.getFullYear(), month.getMonth() + Number(mv.dataset.mv), 1); return drawMonth(); }
      const ra = e.target.closest('[data-rule-add]');
      if (ra) {
        const fields = [{ key: 'start_time', label: 'From', type: 'time', required: true }, { key: 'end_time', label: 'To', type: 'time', required: true }];
        const who = !scope ? '' : scope.startsWith('s:') ? ` (${svcName(scope.slice(2))})` : ` (${conName(scope.slice(2))})`;
        panel({ title: `Working hours — ${DAYS[ra.dataset.ruleAdd]}${who}`, body: formHTML(fields, { start_time: '10:00', end_time: '18:00' }), onSave: async (d) => {
          const v = readForm($('[data-scope]', d), fields); if (!v.start_time || !v.end_time || v.end_time <= v.start_time) throw new Error('End must be after start');
          const [t, id] = scope.split(':');
          must(await ctx.db.from('availability_rules').insert({ weekday: Number(ra.dataset.ruleAdd), ...v, service_id: t === 's' ? id : null, consultant_id: t === 'c' ? id : null })); drawRules();
        } });
      }
      const rr = e.target.closest('[data-rule-rm]'); if (rr) { must(await ctx.db.from('availability_rules').delete().eq('id', rr.dataset.ruleRm)); drawRules(); }
      if (e.target.closest('[data-exc-add]')) excPanel(null);
      const xe = e.target.closest('[data-exc-edit]'); if (xe) excPanel(excRows.find((x) => x.id === xe.dataset.excEdit));
      const xr = e.target.closest('[data-exc-rm]');
      if (xr && await confirmDialog('Reopen these dates?', 'Normal working hours apply again.', 'Reopen')) { must(await ctx.db.from('availability_exceptions').delete().eq('id', xr.dataset.excRm)); drawExceptions(); drawMonth(); }
    } catch (err) { showError(err); }
  });
}
