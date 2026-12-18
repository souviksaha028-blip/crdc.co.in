// FILE #710 · Consultancy & Teaching Services · see docs/FILE-MAP.md
/* CRDC Admin — Consultancy & Teaching Services
   Categories (consultancy, children's, student and hobby art), services and prices:
   fixed price, hourly rate, or quotation; special price, discount, deposit or full payment;
   booking type (appointment, class, course), seats, ages, consultant, own booking window,
   policies. The "Classes & sessions" tab schedules group classes, workshops and courses. */
import { $, esc, money, statusBadge, fmtDateTime, toast, showError, confirmDialog } from '../components.js';
import { servicePrice, must, invoke } from '../database.js';
import { panel, formHTML, readForm } from './ui.js';
import { area, ctx } from './shell.js';
import { crud } from './crud.js';
import { GST_RATES, cleanCode } from '../hsn.js';

const AREAS = [['consultancy', 'Professional art consultancy'], ['hobby', 'Teaching: Hobby Classes'], ['children', 'Teaching: Teaching for Kids'], ['students', 'Teaching: Teaching for School Students'], ['other', 'Other']];
const FORMATS = [['appointment', 'Appointment: the client picks a time'], ['class', 'Class or workshop: clients book a scheduled session'], ['course', 'Course: clients book all sessions together']];
const TZ = 'Asia/Kolkata';
const CAT_FIELDS = [{ key: 'title', label: 'Title', required: true }, { key: 'slug', label: 'Slug', type: 'slug', required: true },
  { key: 'area', label: 'Area', type: 'select', required: true, options: AREAS },
  { key: 'summary', label: 'Summary', type: 'textarea', full: true }, { key: 'image', label: 'Image', type: 'image', full: true },
  { key: 'is_active', label: 'Visible', type: 'checkbox' }, { key: 'sort', label: 'Order', type: 'number' }];

export async function render() {
  area().innerHTML = `<div class="tabs"><button class="chip is-active" data-tab="svc">Services</button><button class="chip" data-tab="cat">Categories</button><button class="chip" data-tab="cls">Classes & sessions</button><button class="chip" data-tab="city">Cities</button></div>
    <p class="small muted mt-1">Prices are in rupees and include taxes unless your invoice text says otherwise. Changes apply to new bookings only; existing bookings keep the price paid.</p>
    <div data-pane="svc" class="mt-1"></div><div data-pane="cat" class="mt-1" hidden></div><div data-pane="cls" class="mt-1" hidden></div><div data-pane="city" class="mt-1" hidden></div>`;
  const may = ctx.can('pricing.manage');
  const [ov] = await Promise.all([invoke('consult', { action: 'overview' }).catch(() => ({ consultants: [] }))]);
  const consultants = ov.consultants || [];
  const cats = await crud({ el: $('[data-pane=cat]'), table: 'service_categories', noun: 'category', fields: CAT_FIELDS, defaults: { is_active: true, sort: 0, area: 'consultancy' }, drafts: true, canEdit: may, canCreate: may, canDelete: may,
    columns: [{ label: 'Category', key: 'title' }, { label: 'Area', html: (r) => esc(AREAS.find(([a]) => a === r.area)?.[1] || r.area || '') }, { label: 'Slug', key: 'slug' }, { label: 'Visible', html: (r) => statusBadge(r.is_active ? 'published' : 'draft') }] });
  const FIELDS = [
    { key: 'title', label: 'Service', required: true, full: true }, { key: 'slug', label: 'Slug', type: 'slug', required: true },
    { key: 'category', label: 'Category', type: 'select', required: true, options: cats.rows().map((c) => [c.slug, c.title]) },
    { key: 'summary', label: 'Summary', type: 'textarea', rows: 2, full: true }, { key: 'body', label: 'Full description', type: 'richtext' }, { key: 'image', label: 'Image', type: 'image', full: true },
    { section: 'Session' },
    { key: 'duration_min', label: 'Duration (minutes)', type: 'number', required: true }, { key: 'modes', label: 'Offered', type: 'multi', options: [['online', 'Online'], ['in_person', 'In person']] },
    { key: 'buffer_min', label: 'Break after (minutes, blank = default)', type: 'number' }, { key: 'max_per_day', label: 'Max per day (blank = default)', type: 'number' },
    { key: 'requires_approval', label: 'Bookings need approval', type: 'checkbox' }, { key: 'is_active', label: 'Bookable / visible', type: 'checkbox' },
    { section: 'Booking type, seats and ages' },
    { key: 'format', label: 'How clients book', type: 'select', required: true, options: FORMATS, full: true },
    { key: 'group_mode', label: 'Individual or group', type: 'select', required: true, options: [['individual', 'Individual'], ['group', 'Group']] },
    { key: 'capacity', label: 'Seats per class (classes and courses)', type: 'number' }, { key: 'sessions_count', label: 'Sessions in the course', type: 'number' },
    { key: 'age_min', label: 'Youngest age (blank = any)', type: 'number' }, { key: 'age_max', label: 'Oldest age (blank = any)', type: 'number' },
    { section: 'Consultant and schedule' },
    { key: 'consultant_id', label: 'Always led by', type: 'select', options: consultants.map((c) => [c.id, c.name]), hint: 'Blank: any consultant linked to this service (see Consultants).' },
    { key: 'start_times', label: 'Fixed start times (appointments)', type: 'tags', hint: 'e.g. 10:00, 14:30. Blank: every slot interval inside the working hours.' },
    { key: 'window_days', label: 'Bookable up to (days ahead)', type: 'number', hint: 'Blank: the studio’s booking window. Never longer than it.' },
    { key: 'min_notice_hours', label: 'Minimum notice (hours)', type: 'number', hint: 'Blank: the studio rule.' },
    { section: 'Book a Teacher, demo classes, cash and several dates' },
    { key: 'teacher_choice', label: 'Teacher or consultant', type: 'select', required: true, full: true,
      options: [['assign', 'CRDC assigns one'], ['either', 'The client may choose one, or let CRDC assign'], ['choose', 'The client must choose one']],
      hint: 'Clients choose among the teachers linked to this service in Consultants. They see only that teacher’s free times.' },
    { key: 'max_sessions', label: 'Sessions a client may book at once', type: 'number', hint: '1 = one at a time. More: clients pick several dates and times and pay once.' },
    { key: 'cash_allowed', label: 'Clients may pay in cash at CRDC', type: 'checkbox', hint: 'Cash bookings wait for approval and count as paid only when someone confirms the cash was received.' },
    { key: 'demo', label: 'Demo class (appointments)', type: 'select', required: true, options: [['none', 'No demo class'], ['free', 'Free demo class'], ['paid', 'Paid demo class']] },
    { key: 'demo_price_paise', label: 'Demo class price (₹)', type: 'money' }, { key: 'demo_duration_min', label: 'Demo class length (minutes, blank = same)', type: 'number' },
    { key: 'demo_limit', label: 'Demo classes per client', type: 'number' },
    { section: 'Price' },
    { key: 'pricing_type', label: 'Pricing', type: 'select', required: true, options: [['fixed', 'Fixed price per session'], ['hourly', 'Hourly rate × duration'], ['quote', 'Custom quotation (no online booking)']] },
    { key: 'price_paise', label: 'Price (₹)', type: 'money' }, { key: 'hourly_rate_paise', label: 'Hourly rate (₹)', type: 'money' },
    { key: 'special_price_paise', label: 'Special price (₹, overrides)', type: 'money' }, { key: 'discount_percent', label: 'Discount (%)', type: 'percent' },
    { key: 'deposit_percent', label: 'Paid online at booking (%)', type: 'percent', hint: '100 = full payment; less = deposit' },
    { key: 'payment_choice', label: 'Payment', type: 'select', required: true, options: [['deposit', 'The online amount above'], ['full', 'Full payment only'], ['choice', 'Client chooses: advance or full payment']] },
    { key: 'sort', label: 'Order', type: 'number' },
    { section: 'Policies (shown to clients)' },
    { key: 'cancel_policy', label: 'Cancellation policy', type: 'textarea', rows: 2, full: true }, { key: 'reschedule_policy', label: 'Rescheduling policy', type: 'textarea', rows: 2, full: true },
    { section: 'GST (on the invoice)' },
    { key: 'sac', label: 'SAC code', type: 'hsn', kind: 'services', hint: 'Search or type, e.g. 998399 (art consultancy) or 999293 (workshops).' },
    { key: 'gst_rate', label: 'GST rate (included in the price)', type: 'select', options: GST_RATES.map((r) => [String(r), `${r}%`]), hint: 'Used when “Consultation invoices include GST” is on in Settings → GST & PAN.' },
  ];
  await crud({ el: $('[data-pane=svc]'), table: 'services', noun: 'service', fields: FIELDS, order: [['category', true], ['sort', true]], drafts: true, canEdit: may, canCreate: may, canDelete: may,
    defaults: { duration_min: 60, modes: ['online', 'in_person'], pricing_type: 'fixed', discount_percent: 0, deposit_percent: 100, is_active: true, sort: 0, format: 'appointment', group_mode: 'individual', payment_choice: 'deposit', teacher_choice: 'assign', demo: 'none', demo_limit: 1, max_sessions: 1, cash_allowed: false },
    columns: [{ label: 'Service', key: 'title' }, { label: 'Category', key: 'category' },
      { label: 'Type', html: (r) => esc(r.format === 'course' ? `Course${r.sessions_count ? ` · ${r.sessions_count} sessions` : ''}` : r.format === 'class' ? 'Class' : 'Appointment') + (r.capacity && r.format !== 'appointment' ? `<div class="small muted">${r.capacity} seats</div>` : '') },
      { label: 'Duration', html: (r) => `${r.duration_min} min${r.max_sessions > 1 ? `<div class="small muted">up to ${r.max_sessions} at once</div>` : ''}` },
      { label: 'Price', html: (r) => (r.pricing_type === 'quote' ? 'Quotation' : `${money(servicePrice(r))}${r.pricing_type === 'hourly' ? ' <span class="muted small">(hourly)</span>' : ''}${Number(r.deposit_percent) < 100 ? ` <span class="muted small">· ${Number(r.deposit_percent)}% deposit</span>` : ''}`) },
      { label: 'Options', html: (r) => [r.teacher_choice !== 'assign' ? 'Client picks teacher' : '', r.demo === 'free' ? 'Free demo' : r.demo === 'paid' ? `Demo ${money(r.demo_price_paise)}` : '', r.cash_allowed ? 'Cash' : ''].filter(Boolean).map((x) => `<span class="badge">${esc(x)}</span>`).join(' ') },
      { label: 'Status', html: (r) => statusBadge(r.is_active ? 'published' : 'draft') }],
    beforeSave: (v) => {
      if (!v.modes?.length) throw new Error('Choose online, in person or both');
      if (v.pricing_type === 'fixed' && v.price_paise == null && v.special_price_paise == null) throw new Error('Enter a price');
      if (v.pricing_type === 'hourly' && v.hourly_rate_paise == null) throw new Error('Enter an hourly rate');
      v.discount_percent ??= 0; v.deposit_percent ??= 100;
      v.consultant_id = v.consultant_id || null;
      v.start_times = (v.start_times || []).length ? v.start_times : null;
      if ((v.start_times || []).some((t) => !/^([01]?\d|2[0-3]):[0-5]\d$/.test(t))) throw new Error('Start times look like 10:00 or 14:30');
      if (v.format !== 'appointment' && !(v.capacity >= 1)) throw new Error('Classes and courses need a number of seats');
      if (v.format === 'appointment') v.capacity = v.capacity || null;
      if (v.age_min != null && v.age_max != null && v.age_min > v.age_max) throw new Error('The youngest age must not be above the oldest');
      if (v.window_days != null && (v.window_days < 1 || v.window_days > 730)) throw new Error('Bookable days ahead must be between 1 and 730');
      if (v.format === 'course' && v.pricing_type === 'hourly') throw new Error('A course has one price for all its sessions: choose a fixed price');
      v.sac = cleanCode(v.sac, 'SAC code') || null; v.gst_rate = v.gst_rate == null || v.gst_rate === '' ? null : Number(v.gst_rate);
      if (v.deposit_percent < 1 || v.deposit_percent > 100) throw new Error('Deposit must be between 1 and 100%');
      v.teacher_choice ||= 'assign'; v.demo ||= 'none'; v.max_sessions = v.max_sessions || 1; v.demo_limit = v.demo_limit || 1; v.cash_allowed = !!v.cash_allowed;
      if (v.max_sessions < 1 || v.max_sessions > 60) throw new Error('Sessions at once must be between 1 and 60');
      if (v.demo !== 'none' && v.format !== 'appointment') throw new Error('Demo classes are for appointment services (the client picks a time)');
      if (v.demo === 'paid' && !(v.demo_price_paise > 0)) throw new Error('Enter the price of the paid demo class');
      if (v.demo !== 'paid') v.demo_price_paise = null;
      if (v.demo_duration_min != null && (v.demo_duration_min < 10 || v.demo_duration_min > 480)) throw new Error('The demo class length must be between 10 and 480 minutes');
      if (v.format !== 'appointment' && v.max_sessions > 1) throw new Error('Several dates at once are for appointment services; classes and courses have their own sessions');
    } });
  await classes($('[data-pane=cls]'), consultants);
  await citiesPane($('[data-pane=city]'));
  area().addEventListener('click', (e) => {
    const t = e.target.closest('[data-tab]'); if (!t) return;
    area().querySelectorAll('[data-tab]').forEach((x) => x.classList.toggle('is-active', x === t));
    area().querySelectorAll('[data-pane]').forEach((p) => (p.hidden = p.dataset.pane !== t.dataset.tab));
  });
}

/* ------------------------------------------------------ classes & sessions --
   Group classes, workshops and courses: a "class" is a set of dated sessions with a number of seats.
   Clients book one session (classes) or the whole course from its first session (courses). */
async function classes(el, consultants) {
  const can = ctx.can('pricing.sessions');
  const svcs = must(await ctx.db.from('services').select('id,title,format,capacity,duration_min,sessions_count,modes').neq('format', 'appointment').order('title'));
  const conName = (id) => consultants.find((c) => c.id === id)?.name || '';
  let list = [];
  const draw = async () => {
    list = (await invoke('consult', { action: 'sessions' })).series || [];
    el.innerHTML = `<div class="flex between wrap"><p class="small muted">Classes need a service whose booking type is “Class” or “Course”. Seats are never overbooked: when a session is full, clients see “Full”.</p>
      ${can ? `<button class="btn small" data-cls-new ${svcs.length ? '' : 'disabled title="Create a class or course service first"'}>Schedule classes</button>` : ''}</div>
      ${list.length ? list.map((x) => `<div class="card mt-1"><div class="flex between wrap"><div><h3 class="h5">${esc(x.title)}</h3>
          <div class="small muted">${esc(x.service_title)} · ${x.booking === 'series' ? 'course: clients book all sessions' : 'clients book single sessions'} · ${x.mode === 'online' ? 'Online' : 'In person'}${x.consultant_id ? ` · led by ${esc(conName(x.consultant_id))}` : ''} · ${x.capacity} seats${x.booking === 'series' ? ` · ${x.taken} taken` : ''}</div></div>
          <div>${statusBadge(x.status === 'open' ? 'available' : x.status)} ${can ? `<button class="link small" data-cls-edit="${x.id}">Edit</button> · <button class="link small" data-cls-add="${x.id}">Add a session</button>` : ''}</div></div>
        <ul class="plain small mt-05">${x.sessions.map((s) => `<li class="flex between"><span>${s.seq}. ${esc(fmtDateTime(s.starts_at, TZ))}${s.status === 'cancelled' ? ' · <em>cancelled</em>' : ''}</span>
          <span>${s.taken != null ? `${s.taken}/${x.capacity} booked` : ''} ${can && s.status !== 'cancelled' && new Date(s.starts_at) > new Date() ? `<button class="link small danger" data-ses-cancel="${s.id}">Cancel</button>` : ''}</span></li>`).join('')}</ul></div>`).join('') : '<p class="empty">No classes scheduled.</p>'}`;
  };
  await draw();
  el.addEventListener('click', async (e) => {
    try {
      if (e.target.closest('[data-cls-new]')) {
        const fields = [
          { key: 'service_id', label: 'Service', type: 'select', required: true, options: svcs.map((s) => [s.id, `${s.title} (${s.format})`]), full: true },
          { key: 'title', label: 'Title (blank = service name)', full: true },
          { key: 'recurrence', label: 'Repeats', type: 'select', required: true, options: [['weekly', 'Every week'], ['monthly', 'Every month'], ['once', 'One-time session'], ['custom', 'Dates I choose']] },
          { key: 'first_date', label: 'First date', type: 'date' }, { key: 'count', label: 'Number of sessions', type: 'number' },
          { key: 'dates', label: 'Dates (one per line, YYYY-MM-DD)', type: 'lines' }, { key: 'time', label: 'Start time', type: 'time', required: true },
          { key: 'capacity', label: 'Seats', type: 'number', required: true },
          { key: 'consultant_id', label: 'Led by', type: 'select', options: consultants.map((c) => [c.id, c.name]) },
          { key: 'mode', label: 'Where', type: 'select', required: true, options: [['in_person', 'In person'], ['online', 'Online']] },
          { key: 'location', label: 'Place or meeting link note', full: true }, { key: 'notes', label: 'Notes for staff', type: 'textarea', rows: 2, full: true },
        ];
        const first = svcs[0];
        panel({ title: 'Schedule classes', body: formHTML(fields, { service_id: first.id, recurrence: 'weekly', count: first.sessions_count || 4, time: '16:00', capacity: first.capacity || 8, mode: 'in_person' }), saveLabel: 'Schedule', onSave: async (d) => {
          const v = readForm($('[data-scope]', d), fields);
          const r = await invoke('consult', { action: 'series_save', ...v });
          toast(`${r.sessions} session(s) scheduled.`, 'success'); await draw();
        }, onOpen: (d) => {
          const sync = () => { const rec = $('[data-field="recurrence"] select', d).value;
            $('[data-field="dates"]', d).hidden = rec !== 'custom'; $('[data-field="first_date"]', d).hidden = rec === 'custom'; $('[data-field="count"]', d).hidden = rec === 'custom' || rec === 'once'; };
          d.addEventListener('change', (ev) => {
            if (ev.target.closest('[data-field="service_id"]')) { const s = svcs.find((x) => x.id === ev.target.value); if (s?.capacity) $('[data-field="capacity"] input', d).value = s.capacity; if (s?.sessions_count) $('[data-field="count"] input', d).value = s.sessions_count; }
            sync();
          }); sync();
        } });
      }
      const ed = e.target.closest('[data-cls-edit]');
      if (ed) {
        const x = list.find((r) => r.id === ed.dataset.clsEdit);
        const fields = [{ key: 'title', label: 'Title', required: true, full: true }, { key: 'capacity', label: 'Seats', type: 'number', required: true },
          { key: 'consultant_id', label: 'Led by (future sessions and their bookings)', type: 'select', options: consultants.map((c) => [c.id, c.name]) },
          { key: 'status', label: 'Status', type: 'select', required: true, options: [['open', 'Open for booking'], ['closed', 'Closed (no new bookings)'], ['cancelled', 'Cancelled']] },
          { key: 'location', label: 'Place', full: true }, { key: 'notes', label: 'Notes for staff', type: 'textarea', rows: 2, full: true }];
        panel({ title: `Edit — ${x.title}`, body: formHTML(fields, x), onSave: async (d) => {
          const v = readForm($('[data-scope]', d), fields); v.consultant_id = v.consultant_id || '';
          await invoke('consult', { action: 'series_update', id: x.id, ...v }); toast('Saved.', 'success'); await draw();
        } });
      }
      const ad = e.target.closest('[data-cls-add]');
      if (ad) {
        const fields = [{ key: 'date', label: 'Date', type: 'date', required: true }, { key: 'time', label: 'Start time', type: 'time', required: true }];
        panel({ title: 'Add a session', body: formHTML(fields, {}), onSave: async (d) => {
          await invoke('consult', { action: 'session_add', series_id: ad.dataset.clsAdd, ...readForm($('[data-scope]', d), fields) }); toast('Session added.', 'success'); await draw();
        } });
      }
      const sc = e.target.closest('[data-ses-cancel]');
      if (sc && await confirmDialog('Cancel this session?', 'Clients see it as no longer available. A session with bookings cannot be cancelled here: cancel or move those bookings first.', 'Cancel session')) {
        await invoke('consult', { action: 'session_cancel', session_id: sc.dataset.sesCancel }); toast('Session cancelled.', 'success'); await draw();
      }
    } catch (err) { showError(err); }
  });
}

/* ----------------------------------------------------------------- cities --
   Where in-person sessions are held (api/lib/Cities.php). While at least one city is active,
   clients choosing "In person" must pick a city that offers the service; dates outside a
   city's opening period are refused. With no active city, in person means the studio. */
async function citiesPane(el) {
  const svcs = must(await ctx.db.from('services').select('id,title,modes,is_active').order('title')).filter((s) => (s.modes || []).includes('in_person'));
  const name = (id) => svcs.find((s) => s.id === id)?.title || '';
  const draw = async () => {
    let r;
    try { r = await invoke('cities', { action: 'admin' }); } catch (err) { el.innerHTML = ''; showError(err, el); return; }
    el.innerHTML = `<div class="flex between"><p class="small muted mb-0">Cities where in-person sessions are held, and the services available in each. ${r.cities.some((c) => c.is_active) ? 'Clients choosing “In person” must pick one of the active cities.' : 'No city is active, so “In person” means the CRDC studio.'}</p>
      ${r.can_edit ? '<button class="btn small" data-city-add>Add city</button>' : ''}</div>
      <div class="table-wrap mt-1"><table class="data"><thead><tr><th>City</th><th>Open</th><th>Services in person</th><th>Bookings</th><th>Status</th><th></th></tr></thead><tbody>
      ${r.cities.map((c) => `<tr><td><strong>${esc(c.name)}</strong>${c.state ? `<div class="small muted">${esc(c.state)}</div>` : ''}${c.venue ? `<div class="small muted">${esc(c.venue)}</div>` : ''}</td>
        <td class="small">${c.open_from || c.open_until ? `${esc(c.open_from || '…')} → ${esc(c.open_until || '…')}` : 'Always'}</td>
        <td class="small">${c.services.map(name).filter(Boolean).map(esc).join(', ') || '<span class="muted">None yet</span>'}</td>
        <td>${c.bookings}</td><td>${c.is_active ? '<span class="badge ok">Active</span>' : '<span class="badge sold">Closed</span>'}</td>
        <td class="nw">${r.can_edit ? `<button class="btn small ghost" data-city-edit="${esc(c.id)}">Edit</button>` : ''}${r.can_delete && !c.bookings ? ` <button class="btn small ghost danger" data-city-del="${esc(c.id)}">Delete</button>` : ''}</td></tr>`).join('')
        || '<tr><td colspan="6" class="muted">No cities yet.</td></tr>'}</tbody></table></div>`;
    el.onclick = async (e) => {
      if (e.target.closest('[data-city-add]')) return edit({ is_active: true, sort: 0, services: [] });
      const ed = e.target.closest('[data-city-edit]'); if (ed) return edit(r.cities.find((c) => c.id === ed.dataset.cityEdit));
      const del = e.target.closest('[data-city-del]');
      if (del && await confirmDialog('Delete this city?', 'It is removed from the booking page. Cities with bookings are kept; close them instead.', 'Delete')) {
        try { await invoke('cities', { action: 'delete', id: del.dataset.cityDel }); toast('City deleted.', 'success'); draw(); } catch (err) { showError(err); }
      }
    };
  };
  const edit = (c) => {
    const fields = [
      { key: 'name', label: 'City', required: true }, { key: 'state', label: 'State' },
      { key: 'venue', label: 'Venue or area (shown to the client after booking)', full: true }, { key: 'note', label: 'Note for clients (e.g. “Saturdays only”)', full: true },
      { key: 'open_from', label: 'Open from (blank = now)', type: 'date' }, { key: 'open_until', label: 'Open until (blank = no end)', type: 'date' },
      { key: 'services', label: 'Services offered in person here', type: 'multi', options: svcs.map((s) => [s.id, s.title + (s.is_active ? '' : ' (hidden)')]), full: true },
      { key: 'is_active', label: 'Active (clients can choose it)', type: 'checkbox' }, { key: 'sort', label: 'Order', type: 'number' },
    ];
    panel({
      title: c.id ? `City — ${c.name}` : 'Add a city', body: formHTML(fields, c),
      onSave: async (d) => {
        const v = readForm($('[data-scope]', d), fields, {});
        await invoke('cities', { action: 'save', row: { ...v, id: c.id }, services: v.services || [] });
        toast('City saved.', 'success'); draw();
      },
    });
  };
  await draw();
}
