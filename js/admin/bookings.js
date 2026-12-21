// FILE #705 · Bookings · see docs/FILE-MAP.md
/* CRDC Admin — Bookings: approve / reject, meeting links, notes, status,
   cancellations and refunds. Customers are emailed via the notify function. */
import { $, esc, url, money, fmtDateTime, statusBadge, statusLabel, toast, showError, confirmDialog } from '../components.js';
import { must, invoke } from '../database.js';
import { ctx, area, setActions, canOpen } from './shell.js';
import { table, panel, formHTML, readForm, signedUrlSafe } from './ui.js';
import { badge as customBadge } from './custombooking.js';
import { recordHTML, stageBadge } from '../workflow.js';

const TZ = 'Asia/Kolkata';
let rows = []; let filter = { status: 'upcoming', q: '' }; let consultants = [];
const conName = (id) => consultants.find((c) => c.id === id)?.name || '';

async function load() {
  let q = ctx.db.from('bookings').select('*').order('starts_at', { ascending: filter.status === 'upcoming' }).limit(300);
  const now = new Date().toISOString();
  if (filter.status === 'upcoming') q = q.gte('starts_at', now).in('status', ['confirmed', 'pending_approval', 'partially_paid']);
  else if (filter.status === 'custom') q = q.eq('kind', 'custom').neq('status', 'expired');
  else if (filter.status === 'approval') q = q.eq('status', 'pending_approval');
  else if (filter.status === 'refunds') q = q.eq('payment_status', 'refund_pending');
  else if (filter.status === 'cash') q = q.eq('payment_method', 'cash').eq('payment_status', 'unpaid').in('status', ['confirmed', 'pending_approval', 'completed']);
  else if (filter.status) q = q.eq('status', filter.status);
  else q = q.neq('status', 'expired');
  rows = must(await q);
}
/** Demo class, paid in cash (and whether it was received), session n of a multi-day booking, booked by staff. */
function extras(r) {
  const x = [];
  if (r.booking_type === 'demo') x.push('<span class="badge">Demo class</span>');
  if (r.payment_method === 'cash') x.push(r.payment_status === 'paid' ? '<span class="badge ok">Cash received</span>' : r.payment_status === 'unpaid' ? '<span class="badge warn">Cash due</span>' : '<span class="badge">Cash</span>');
  if (r.group_id) x.push(`<span class="small muted d-block">Session ${r.group_seq || '?'} of a multi-day booking</span>`);
  if (r.created_by && r.kind !== 'custom') x.push('<span class="small muted d-block">Booked by staff</span>');
  return x.length ? `<div class="mt-05">${x.join(' ')}</div>` : '';
}
function draw() {
  const f = rows.filter((r) => !filter.q || `${r.code} ${r.customer_name} ${r.customer_email} ${r.service_title} ${r.title || ''}`.toLowerCase().includes(filter.q));
  $('[data-list]').innerHTML = table([
    { label: 'When (IST)', html: (r) => (r.kind === 'custom' && ctx.can('bookings.custom')
      ? `<a class="strong" href="${url('admin/custom-booking.html')}?id=${r.id}">${r.starts_at ? esc(fmtDateTime(r.starts_at, TZ)) : 'Date not set'}</a><div class="small muted">${esc(r.code)} · custom</div>`
      : `<button class="link strong" data-open="${r.id}">${r.starts_at ? esc(fmtDateTime(r.starts_at, TZ)) : 'Date not set'}</button><div class="small muted">${esc(r.code)}${r.kind === 'custom' ? ' · custom' : ''}</div>`) },
    { label: 'Service', html: (r) => `${esc(r.kind === 'custom' ? r.title : r.service_title)}<div class="small muted">${r.mode === 'online' ? 'Online' : 'In person'}</div>` },
    { label: 'Client', html: (r) => `${esc(r.customer_name)}<div class="small muted">${esc(r.customer_email)}</div>` },
    { label: 'Consultant', html: (r) => (r.kind === 'custom' ? '' : r.consultant_id ? esc(conName(r.consultant_id)) : r.session_id || r.series_id ? '<span class="small muted">class</span>' : '<span class="badge warn">Not assigned</span>') },
    { label: 'Amount', html: (r) => `${money(r.amount_paise, r.currency)}${extras(r)}` },
    { label: 'Status', html: (r) => (r.kind === 'custom' ? `${customBadge(r.status)} ${r.payment_status === 'refund_pending' ? statusBadge(r.payment_status) : ''}` : `${statusBadge(r.status)} ${r.payment_status !== 'paid' ? statusBadge(r.payment_status) : ''}`) },
  ], f, { empty: 'No bookings in this view.' });
}

async function open(id) {
  const b = rows.find((r) => r.id === id) || must(await ctx.db.from('bookings').select('*').eq('id', id).single());
  if (b.kind === 'custom' && ctx.can('bookings.custom') && !ctx.isAdmin()) { location.href = `${url('admin/custom-booking.html')}?id=${b.id}`; return; }
  const { data: pays } = await ctx.db.from('payments').select('*').eq('purpose', 'booking').eq('ref_id', b.id).order('created_at');
  const paid = (pays || []).find((p) => ['paid', 'refund_pending'].includes(p.status));
  const group = b.group_id ? ((await invoke('bookings', { action: 'group', booking_id: b.id }).catch(() => null))?.sessions || []) : [];
  const cashDue = b.payment_method === 'cash' && b.payment_status === 'unpaid' && !['cancelled', 'rejected', 'expired'].includes(b.status);
  const wf = b.kind === 'custom' ? null : (await invoke('completion', { action: 'record', booking_id: b.id }).catch(() => null))?.booking;
  const canDone = wf && b.status === 'confirmed' && !b.teacher_completed_at && new Date(b.starts_at) <= new Date() && ctx.can('bookings.edit');
  // Only the changes this person may make (the server checks them again).
  const allowed = (st) => st === b.status
    || (st === 'cancelled' && ctx.can('bookings.cancel'))
    || (['confirmed', 'rejected'].includes(st) && b.status === 'pending_approval' && ctx.can('bookings.approve'))
    || (['completed', 'no_show', 'confirmed', 'pending_approval'].includes(st) && ctx.can('bookings.edit'));
  const statuses = ['pending_approval', 'confirmed', 'completed', 'no_show', 'rejected', 'cancelled'].filter(allowed);
  const ro = (f, ok) => (ok ? f : { ...f, type: 'readonly' });
  const fields = [
    ro({ key: 'status', label: 'Status', type: 'select', required: true, options: statuses.map((s) => [s, statusLabel(s)]) }, statuses.length > 1),
    ro({ key: 'meeting_link', label: 'Meeting link (online sessions)', type: 'url', full: true }, ctx.can('bookings.edit')),
    ro({ key: 'admin_notes', label: 'Internal notes', type: 'textarea', full: true }, ctx.can('bookings.edit')),
  ];
  panel({
    title: `${b.code} — ${b.service_title}`,
    body: `<dl class="specs small"><dt>When</dt><dd>${esc(fmtDateTime(b.starts_at, TZ))} IST${b.customer_timezone && b.customer_timezone !== TZ ? ` · client: ${esc(fmtDateTime(b.starts_at, b.customer_timezone))} (${esc(b.customer_timezone)})` : ''}</dd>
      <dt>Client</dt><dd>${esc(b.customer_name)} · <a href="mailto:${esc(b.customer_email)}">${esc(b.customer_email)}</a> ${b.customer_phone ? '· ' + esc(b.customer_phone) : ''}</dd>
      <dt>Consultant</dt><dd>${b.consultant_id ? esc(conName(b.consultant_id)) : 'Not assigned yet'}${ctx.can('consultants.assign') && ['confirmed', 'pending_approval', 'partially_paid'].includes(b.status) ? ` · <button type="button" class="link" data-assign>${b.consultant_id ? 'Change' : 'Assign'}</button>` : ''}</dd>
      ${b.participant?.name ? `<dt>Attending</dt><dd>${esc(b.participant.name)}${b.participant.age ? `, age ${esc(b.participant.age)}` : ''}</dd>` : ''}
      ${b.series_id ? `<dt>Class</dt><dd>${b.session_id ? 'One session' : 'Whole course'}</dd>` : ''}
      <dt>Mode</dt><dd>${b.mode === 'online' ? 'Online' : 'In person'}</dd><dt>Payment</dt><dd>${money(b.amount_paise, b.currency)} · ${statusBadge(b.payment_status)}${b.payment_method === 'cash' ? ` · in cash${b.cash_confirmed_at ? ` · received ${esc(fmtDateTime(b.cash_confirmed_at, TZ))}${b.cash_receipt ? ` (${esc(b.cash_receipt)})` : ''}` : ' · not yet received'}` : ''}${b.booking_type === 'demo' ? ' · demo class' : ''}</dd>
      ${group.length > 1 ? `<dt>Sessions</dt><dd>${group.map((g) => `${g.id === b.id ? '<strong>' : ''}${esc(fmtDateTime(g.starts_at, TZ))} · ${esc(g.code)} · ${esc(statusLabel(g.status))}${g.id === b.id ? '</strong>' : ''}`).join('<br>')}<div class="small muted">One payment covers every session of this booking.</div></dd>` : ''}
      <dt>Requirement</dt><dd>${esc(b.requirement || '—')}</dd>
      ${(b.attachments || []).length ? `<dt>Files</dt><dd>${b.attachments.map((a) => `<button type="button" class="link" data-file="${esc(a.path)}">${esc(a.name || a.path.split('/').pop())}</button>`).join(', ')}</dd>` : ''}
      ${b.cancel_reason ? `<dt>Cancel reason</dt><dd>${esc(b.cancel_reason)}</dd>` : ''}
      ${wf?.city ? `<dt>City</dt><dd>${esc(wf.city.name)}${wf.city.venue ? ` · ${esc(wf.city.venue)}` : ''}</dd>` : ''}</dl>
      ${wf ? `<h3 class="h5 mt-1">Progress ${stageBadge(wf)}</h3>${recordHTML(wf)}` : ''}
      <hr class="matra">${formHTML(fields, b)}
      <label class="check mt-1"><input type="checkbox" data-email checked> Email the client about this change</label>`,
    extra: `${cashDue && ctx.can('bookings.cash') ? '<button type="button" class="btn small gold" data-cash>Confirm cash received</button>' : ''}${canDone ? '<button type="button" class="btn small ghost" data-classdone>Class completed</button>' : ''}${['confirmed', 'pending_approval'].includes(b.status) && ctx.can('bookings.reschedule') ? '<button type="button" class="btn small ghost" data-resched>Reschedule</button>' : ''}
      ${paid && ctx.isAdmin() ? `<button type="button" class="btn small ghost" data-refund="${paid.id}">Refund ${money(paid.amount_paise)}</button>` : ''}`,
    onOpen: (d) => {
      d.addEventListener('click', async (e) => {
        if (e.target.closest('[data-assign]')) { d.close(); d.remove(); return assignPanel(b); }
        if (e.target.closest('[data-cash]')) { d.close(); d.remove(); return cashPanel(b, group); }
        if (e.target.closest('[data-classdone]') && await confirmDialog('Confirm this class took place?', 'Use this when the teacher cannot confirm it themselves. The client is emailed and asked to confirm.', 'Class completed')) {
          try { await invoke('completion', { action: 'teacher_complete', booking_id: b.id }); toast('Marked as completed by the teacher side. The client has been asked to confirm.', 'success'); d.close(); d.remove(); await load(); draw(); } catch (err) { showError(err); }
          return;
        }
        const f = e.target.closest('[data-file]'); if (f) { const u = await signedUrlSafe(f.dataset.file); if (u) window.open(u, '_blank', 'noopener'); }
        const rf = e.target.closest('[data-refund]');
        if (rf && await confirmDialog('Refund this payment?', 'The full amount is returned to the client’s original payment method through Razorpay, and the client is emailed.', 'Refund')) {
          try { await invoke('admin-refund', { payment_id: rf.dataset.refund }); toast('Refund issued.', 'success'); d.close(); d.remove(); await load(); draw(); } catch (err) { showError(err); }
        }
        if (e.target.closest('[data-resched]')) {
          const when = prompt('New start time in IST (YYYY-MM-DD HH:MM). It must be an available slot.');
          if (!when) return;
          const iso = new Date(when.replace(' ', 'T') + ':00+05:30').toISOString();
          try { must(await ctx.db.rpc('reschedule_booking', { p_booking: b.id, p_start: iso })); invoke('notify', { type: 'booking_rescheduled', id: b.id }).catch(() => {}); toast('Rescheduled and client notified.', 'success'); d.close(); d.remove(); await load(); draw(); }
          catch (err) { showError(err); }
        }
      });
    },
    onSave: async (d) => {
      const v = readForm($('[data-scope]', d), fields, {});
      if (v.status === undefined) v.status = b.status;
      const changed = v.status !== b.status || (v.meeting_link || null) !== (b.meeting_link || null);
      if (['rejected', 'cancelled'].includes(v.status) && v.status !== b.status && b.payment_status === 'paid') {
        if (!(await confirmDialog('Payment received', ctx.isAdmin() ? 'This booking was paid. After saving, use “Refund” to return the money (or keep it if your terms allow).' : 'This booking was paid. It will be marked “refund due” for the administrator, who handles refunds.', 'Continue'))) return false;
        v.payment_status = 'refund_pending';
      }
      if (v.status === 'cancelled' && b.status !== 'cancelled') v.cancelled_at = new Date().toISOString();
      must(await ctx.db.from('bookings').update(v).eq('id', b.id));
      // Approving or rejecting a booking that awaits approval: the server emails the client itself (Completion::decided).
      const decided = b.status === 'pending_approval' && ['confirmed', 'rejected'].includes(v.status);
      if (changed && !decided && $('[data-email]', d).checked) invoke('notify', { type: 'booking_update', id: b.id }).catch((e) => toast('Saved, but the email could not be sent: ' + e.message, 'error'));
      toast('Booking updated.', 'success'); await load(); draw();
    },
  });
}

/** Record cash received: the amount is typed, and must be what is due for every open session of the booking. */
function cashPanel(b, group) {
  const open = (group.length ? group : [b]).filter((g) => !['cancelled', 'rejected', 'expired'].includes(g.status));
  const due = open.reduce((n, g) => n + Number(g.amount_paise || 0), 0);
  panel({
    title: `Confirm cash received — ${b.code}`,
    body: `<p>${esc(b.customer_name)} · ${esc(b.service_title)}${open.length > 1 ? ` · ${open.length} sessions` : ''}</p>
      <p class="small muted">Amount due: <strong>${money(due, b.currency)}</strong>. Confirm only when the money is in hand. This records the payment under your name, marks the booking paid and emails the client their invoice. It cannot be undone here; a refund is recorded by the administrator.</p>
      <div class="form form-grid mt-1"><div class="field"><label for="cash-amt">Amount received (₹) *</label><input id="cash-amt" type="number" min="0" step="0.01" required inputmode="decimal"></div>
      <div class="field"><label for="cash-rc">Receipt number or note</label><input id="cash-rc" maxlength="120"></div></div>`,
    saveLabel: 'Confirm cash received',
    onSave: async (d) => {
      const v = Number($('#cash-amt', d).value);
      if (!(v > 0)) throw new Error('Type the amount received');
      const r = await invoke('bookings', { action: 'cash_confirm', booking_id: b.id, amount_paise: Math.round(v * 100), receipt: $('#cash-rc', d).value.trim() });
      toast(`Cash recorded. Invoice ${r.invoice || ''} emailed to the client.`, 'success'); await load(); draw();
    },
  });
}

/** Book for a customer: one or more times (several days), paid in cash or free; online payment uses a custom booking's link. */
async function newBooking() {
  const svcs = must(await ctx.db.from('services').select('id,title,format,modes,duration_min,max_sessions,demo,demo_price_paise,teacher_choice,price_paise,special_price_paise,hourly_rate_paise,pricing_type,discount_percent,deposit_percent,payment_choice,is_active').eq('format', 'appointment').order('title'));
  const st = { picks: [] };
  const opt = (s) => `<option value="${s.id}">${esc(s.title)}${s.is_active ? '' : ' (hidden)'}</option>`;
  panel({
    title: 'New booking for a customer',
    body: `<p class="small muted">For bookings paid in cash at CRDC, or at no charge (such as a free demo class). For online payment, create a <a href="${url('admin/custom-booking.html')}?new=1">custom booking</a>: it sends a private payment link. Staff may book beyond the client booking window, but never over another booking.</p>
      <div class="form form-grid mt-1" data-nb>
        <div class="field full"><label for="nb-svc">Service *</label><select id="nb-svc" required><option value="">Choose…</option>${svcs.map(opt).join('')}</select></div>
        <div class="field"><label for="nb-type">Booking</label><select id="nb-type"><option value="regular">Regular session</option><option value="demo">Demo class</option></select></div>
        <div class="field"><label for="nb-con">Teacher / consultant</label><select id="nb-con"><option value="">Any free one (or assign later)</option>${consultants.filter((c) => c.is_active !== false).map((c) => `<option value="${c.id}">${esc(c.name)}</option>`).join('')}</select></div>
        <div class="field"><label for="nb-mode">Mode</label><select id="nb-mode"><option value="online">Online</option><option value="in_person">In person</option></select></div>
        <div class="field"><label for="nb-pay">Payment</label><select id="nb-pay"><option value="cash">Cash at CRDC (confirm when received)</option><option value="none">No charge</option></select></div>
        <div class="field"><label for="nb-amt">Price per session (₹)</label><input id="nb-amt" type="number" min="0" step="0.01"><span class="hint">Blank: the service price.</span></div>
        <div class="field"><label for="nb-date">Date</label><input id="nb-date" type="date"></div>
        <div class="field full"><span class="label">Free times (IST) — choose one or more</span><div class="slots" data-nb-slots><p class="small muted">Choose a service and a date.</p></div></div>
        <div class="field full"><span class="label">Chosen sessions</span><ol class="small" data-nb-picks><li class="muted">None yet</li></ol></div>
        <div class="field"><label for="nb-name">Customer name *</label><input id="nb-name" required maxlength="200"></div>
        <div class="field"><label for="nb-email">Customer email *</label><input id="nb-email" type="email" required></div>
        <div class="field"><label for="nb-phone">Phone</label><input id="nb-phone" type="tel"></div>
        <div class="field"><label for="nb-pn">Person attending</label><input id="nb-pn" maxlength="120"><span class="hint">Needed for services with an age range.</span></div>
        <div class="field"><label for="nb-pa">Their age</label><input id="nb-pa" type="number" min="1" max="120"></div>
        <div class="field full"><label for="nb-req">Notes for the session</label><textarea id="nb-req" rows="2" maxlength="5000"></textarea></div>
      </div><label class="check mt-1"><input type="checkbox" id="nb-mail" checked> Email the customer (and invite them to a CRDC account if they have none)</label>`,
    saveLabel: 'Book',
    onOpen: (d) => {
      const q = (x) => $(x, d);
      const drawPicks = () => {
        q('[data-nb-picks]').innerHTML = st.picks.length ? st.picks.map((p, i) => `<li>${esc(fmtDateTime(p, TZ))} <button type="button" class="link small" data-nb-rm="${i}">Remove</button></li>`).join('') : '<li class="muted">None yet</li>';
      };
      const loadSlots = async () => {
        const box = q('[data-nb-slots]');
        if (!q('#nb-svc').value || !q('#nb-date').value) { box.innerHTML = '<p class="small muted">Choose a service and a date.</p>'; return; }
        box.innerHTML = '<p class="small muted">Loading…</p>';
        try {
          const r = await invoke('bookings', { action: 'staff_slots', service_id: q('#nb-svc').value, date: q('#nb-date').value, type: q('#nb-type').value, consultant_id: q('#nb-con').value || null });
          box.innerHTML = r.slots.length ? r.slots.map((x) => `<button type="button" class="slot ${st.picks.includes(x.starts_at) ? 'is-selected' : ''}" data-nb-slot="${esc(x.starts_at)}">${esc(fmtDateTime(x.starts_at, TZ).split(', ').pop())}${x.consultant ? `<small class="d-block">${esc(x.consultant)}</small>` : ''}</button>`).join('') : '<p class="small muted">No free times on this date.</p>';
        } catch (err) { box.innerHTML = ''; showError(err, box); }
      };
      ['#nb-svc', '#nb-date', '#nb-type', '#nb-con'].forEach((k) => q(k).addEventListener('change', () => { if (k !== '#nb-date') { st.picks = []; drawPicks(); } loadSlots(); }));
      d.addEventListener('click', (e) => {
        const sl = e.target.closest('[data-nb-slot]');
        if (sl) {
          const t = sl.dataset.nbSlot; const i = st.picks.indexOf(t);
          if (i >= 0) st.picks.splice(i, 1); else { if (q('#nb-type').value === 'demo') st.picks = []; st.picks.push(t); }
          st.picks.sort(); sl.classList.toggle('is-selected', st.picks.includes(t)); drawPicks(); loadSlots();
        }
        const rm = e.target.closest('[data-nb-rm]'); if (rm) { st.picks.splice(Number(rm.dataset.nbRm), 1); drawPicks(); loadSlots(); }
      });
    },
    onSave: async (d) => {
      const q = (x) => $(x, d);
      if (!st.picks.length) throw new Error('Choose at least one time');
      const amt = q('#nb-amt').value.trim();
      const pay = q('#nb-pay').value;
      const r = await invoke('bookings', { action: 'staff_create', service_id: q('#nb-svc').value, starts: st.picks, type: q('#nb-type').value, consultant_id: q('#nb-con').value || null,
        mode: q('#nb-mode').value, pay_method: pay, amount_paise: pay === 'none' ? 0 : amt === '' ? null : Math.round(Number(amt) * 100),
        name: q('#nb-name').value.trim(), email: q('#nb-email').value.trim(), phone: q('#nb-phone').value.trim(), requirement: q('#nb-req').value.trim(), notify: q('#nb-mail').checked,
        participant: q('#nb-pn').value.trim() ? { name: q('#nb-pn').value.trim(), age: Number(q('#nb-pa').value) } : undefined });
      toast(`Booked: ${r.bookings.map((x) => x.code).join(', ')}.`, 'success'); filter.status = ''; await load(); draw();
    },
  });
}

/** Choose who leads a booking: the server checks who is free, and tells the client, the consultant and the administrator. */
async function assignPanel(b) {
  try {
    const r = await invoke('consult', { action: 'eligible', booking_id: b.id });
    const list = (r.consultants || []).filter((c) => c.is_active || c.current).sort((a, z) => z.offers_service - a.offers_service);
    panel({
      title: `Consultant — ${b.code}`,
      body: `<p class="small muted">${esc(fmtDateTime(b.starts_at, TZ))} IST · ${esc(b.service_title || '')}. Consultants linked to this service are listed first. Busy or away consultants cannot be chosen.</p>
        <div class="con-list mt-1">${list.map((c) => `<label class="check ${c.available ? '' : 'muted'}"><input type="radio" name="con" value="${c.id}" ${c.current ? 'checked' : ''} ${c.available || c.current ? '' : 'disabled'}>
          <span><strong>${esc(c.name)}</strong>${c.title ? ` <span class="small muted">· ${esc(c.title)}</span>` : ''}${c.offers_service ? '' : ' <span class="small muted">· not linked to this service</span>'}${c.available ? '' : ` <span class="small">· ${esc(c.reason || 'busy')}</span>`}</span></label>`).join('') || '<p class="empty">No consultants yet. The administrator adds them in Consultants.</p>'}
          ${b.consultant_id ? '<label class="check"><input type="radio" name="con" value=""> <span>Remove the consultant</span></label>' : ''}</div>
        <p class="small muted mt-1">The client, the consultant and the administrator are emailed.</p>`,
      saveLabel: 'Assign',
      onSave: async (d) => {
        const pick = $('input[name=con]:checked', d); if (!pick) throw new Error('Choose a consultant');
        const out = await invoke('consult', { action: 'assign', booking_id: b.id, consultant_id: pick.value || null });
        toast(out.notified?.length ? `Saved. Emailed: ${out.notified.join(', ')}.` : 'Saved.', 'success'); await load(); draw();
      },
    });
  } catch (err) { showError(err); }
}

export async function render() {
  // Notifications about custom bookings point here with ?custom=…: they open on their own page.
  const custom = new URLSearchParams(location.search).get('custom');
  if (custom) { location.replace(`${url('admin/custom-booking.html')}?id=${encodeURIComponent(custom)}`); return; }
  setActions(`${ctx.can('bookings.create') ? '<button class="btn small gold" data-newbk>New booking</button>' : ''}${ctx.can('bookings.custom') ? `<a class="btn small gold" href="${url('admin/custom-booking.html')}?new=1">Create custom booking</a><a class="btn small ghost" href="${url('admin/custom-booking.html')}">Custom bookings</a>` : ''}${canOpen('calendar') ? `<a class="btn small ghost" href="${url('admin/calendar.html')}">Booking Availability</a>` : ''}${ctx.can('bookings.settings') ? '<button class="btn small ghost" data-rules>Booking rules</button>' : ''}`);
  document.querySelector('[data-newbk]')?.addEventListener('click', () => newBooking().catch(showError));
  document.querySelector('[data-rules]')?.addEventListener('click', async () => { try { await (await import('./calendar.js')).bookingRulesPanel(); } catch (err) { showError(err); } });
  area().innerHTML = `<div class="flex between"><div class="filters mb-0">${[['upcoming', 'Upcoming'], ['approval', 'Awaiting approval'], ['cash', 'Cash due'], ['custom', 'Custom bookings'], ['refunds', 'Refunds due'], ['completed', 'Completed'], ['cancelled', 'Cancelled'], ['', 'All']]
    .map(([k, l]) => `<button class="chip ${k === filter.status ? 'is-active' : ''}" data-f="${k}">${l}</button>`).join('')}</div><input type="search" class="search-input" placeholder="Search name, email, code" data-q></div><div data-list class="mt-1"></div>`;
  consultants = (await invoke('consult', { action: 'overview' }).catch(() => ({}))).consultants || [];
  await load(); draw();
  area().addEventListener('click', async (e) => {
    const f = e.target.closest('[data-f]'); if (f) { filter.status = f.dataset.f; document.querySelectorAll('[data-f]').forEach((x) => x.classList.toggle('is-active', x === f)); await load(); draw(); }
    const o = e.target.closest('[data-open]'); if (o) open(o.dataset.open);
  });
  $('[data-q]').oninput = (e) => { filter.q = e.target.value.trim().toLowerCase(); draw(); };
  const want = new URLSearchParams(location.search).get('id'); if (want) open(want);
}
