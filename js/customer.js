// FILE #514 · Customer portal logic · see docs/FILE-MAP.md
/* ==========================================================================
   CRDC — Customer account
   Dashboard, bookings (reschedule / cancel), artwork orders and tracking,
   commission & material requests with quotations, profile, documents,
   payment history and printable invoices.
   Every query is limited to the signed-in customer by Row Level Security.
   ========================================================================== */
import { $, $$, esc, url, qs, money, fmtDate, fmtDateTime, fmtTime, zoneLabel, tzOptions, statusBadge, statusLabel, notice, showError, setBusy, validate, confirmDialog, dialog, toast, configNotice, fileDrop, icon } from './components.js';
import { supabase, must, invoke, availableDates, availableSlots, uploadFiles, signedUrl, bookingSettings } from './database.js';
import { isConfigured, CONFIG } from './config.js';
import { requireUser, currentProfile, signOut, profileComplete } from './session.js';
import { detailsFields, checkDetails, readDetails } from './auth.js';
import { stepper, paymentSummary, paymentDetailsHTML, support, supportHTML, isMade, STAGE_LABEL, PART_LABEL } from './fulfil.js';
import { billDocHTML, paintBillQR, STATES } from './hsn.js';
import { billHTML, KIND_LABEL } from './bills.js';
import { addressHTML, bindAddress, readAddress, pinHelperHTML, bindPinHelper } from './address.js';

const view = () => $('[data-view]');
let db; let user; let profile; let tz; let studioOk = false; let jobsN = null; let chatN = null;
const IST = 'Asia/Kolkata';
const tzLabel = (z) => zoneLabel(z === 'Asia/Calcutta' ? IST : z);

const NAV = [
  ['customer-dashboard', 'dashboard.html', 'Overview'], ['customer-bookings', 'bookings.html', 'Bookings'], ['customer-orders', 'orders.html', 'Orders'],
  ['customer-requests', 'requests.html', 'Commissions & purchases'], ['customer-studio', 'studio.html', 'MY STUDIO'], ['customer-messages', 'messages.html', 'Messages'], ['customer-jobs', 'jobs.html', 'Job orders'], ['customer-collaborate', 'collaborate.html', 'Collaborate with CRDC'],
  ['customer-profile', 'profile.html', 'Profile & documents'],
];
function layout(page, title, inner) {
  view().innerHTML = `<section class="portal-wrap is-ivory"><div class="wrap portal-grid">
    <aside class="portal-nav"><p class="eyebrow">My CRDC</p><p class="portal-name">${esc(profile?.full_name || user?.email || '')}</p>
      <nav>${NAV.filter(([p]) => (p !== 'customer-studio' || studioOk) && (p !== 'customer-jobs' || jobsN) && (p !== 'customer-messages' || chatN)).map(([p, h, l]) => `<a href="${url('customer/' + h)}" ${p === page ? 'aria-current="page"' : ''}>${esc(l)}${p === 'customer-jobs' && jobsN.waiting ? ` (${jobsN.waiting})` : p === 'customer-messages' && chatN.unread ? ` (${chatN.unread})` : ''}</a>`).join('')}
      ${profile?.staff_type === 'collaborator' ? `<a href="${url('admin/dashboard.html')}">MY STUDIO</a>` : profile && profile.role !== 'customer' ? `<a href="${url('admin/dashboard.html')}">Administration</a>` : ''}
      <button class="link" data-signout>Sign out</button></nav></aside>
    <div class="portal-main"><h1>${esc(title)}</h1>${page !== 'customer-profile' && !profileComplete(profile) ? `<div class="notice mb-2"><strong>Please complete your profile.</strong> CRDC now asks every account for a full name, date of birth, contact number and education. <a href="${url('customer/profile.html')}?complete=1">Complete it now</a></div>` : ''}<div data-portal>${inner}</div></div>
  </div></section>`;
  $('[data-signout]').onclick = () => signOut();
}
const empty = (t, link) => `<div class="empty">${esc(t)}${link ? `<p class="mt-1 small" style="font-style:normal">${link}</p>` : ''}</div>`;
const pane = () => $('[data-portal]');

/* ------------------------------------------------------------ overview -- */
async function dashboard() {
  layout('customer-dashboard', `Welcome${profile?.full_name ? ', ' + profile.full_name.split(' ')[0] : ''}.`, '<p class="muted">Loading…</p>');
  db.rpc('claim_requests').then(() => {}); // attach earlier submissions made with this email
  const now = new Date().toISOString();
  const [bk, ord, req, notes, pays, regs] = await Promise.all([
    db.from('bookings').select('*').in('status', ['confirmed', 'pending_approval']).gte('starts_at', now).order('starts_at').limit(3),
    db.from('orders').select('id,code,status,total_paise,created_at').neq('status', 'expired').order('created_at', { ascending: false }).limit(3),
    db.from('requests').select('id,code,kind,status,subject').order('created_at', { ascending: false }).limit(3),
    db.from('notifications').select('*').order('created_at', { ascending: false }).limit(8),
    db.from('payments').select('*, invoices(id, number)').eq('status', 'paid').order('paid_at', { ascending: false }).limit(20),
    db.from('course_registrations').select('code,status,courses(title,starts_on,schedule)').order('created_at', { ascending: false }),
  ]);
  const unread = (notes.data || []).filter((n) => !n.read_at);
  pane().innerHTML = `
    <div class="tiles">
      <a class="stat" href="${url('customer/bookings.html')}"><span>Upcoming sessions</span><strong>${bk.data?.length ?? 0}</strong></a>
      <a class="stat" href="${url('customer/orders.html')}"><span>Orders</span><strong>${ord.data?.length ?? 0}</strong></a>
      <a class="stat" href="${url('customer/requests.html')}"><span>Requests</span><strong>${req.data?.length ?? 0}</strong></a>
      <div class="stat"><span>Notifications</span><strong>${unread.length}</strong></div>
    </div>
    <div class="split top mt-3">
      <div><h2 class="h3">Next sessions</h2>${(bk.data || []).length ? bk.data.map((b) => `<div class="row-item"><div><strong>${esc(b.service_title)}</strong><div class="small muted">${esc(fmtDateTime(b.starts_at, tz))}</div></div>${statusBadge(b.status)}</div>`).join('') : empty('No upcoming sessions.', `<a href="${url('booking.html')}">Book a consultation</a>`)}
        ${(regs.data || []).length ? `<h2 class="h3 mt-2">Courses</h2>${regs.data.map((r) => `<div class="row-item"><div><strong>${esc(r.courses?.title)}</strong><div class="small muted">${esc(r.courses?.starts_on ? fmtDate(r.courses.starts_on) : r.courses?.schedule || '')} · ${esc(r.code)}</div></div>${statusBadge(r.status)}</div>`).join('')}` : ''}</div>
      <div><h2 class="h3">Notifications</h2>${(notes.data || []).length ? `<ul class="notes">${notes.data.map((n) => `<li class="${n.read_at ? '' : 'unread'}"><a href="${esc(url(n.link || 'customer/dashboard.html'))}" data-note="${n.id}"><strong>${esc(n.title)}</strong><span>${esc(n.body || '')}</span><time>${esc(fmtDate(n.created_at, { dateStyle: 'medium' }))}</time></a></li>`).join('')}</ul>
        ${unread.length ? '<button class="link small mt-1" data-read-all>Mark all as read</button>' : ''}` : empty('Nothing new.')}</div>
    </div>
    <h2 class="h3 mt-3">Payment history</h2>
    ${(pays.data || []).length ? `<div class="table-wrap"><table class="data"><thead><tr><th>Date</th><th>For</th><th>Amount</th><th>Invoice</th></tr></thead><tbody>
      ${pays.data.map((p) => `<tr><td>${esc(fmtDate(p.paid_at || p.created_at, { dateStyle: 'medium' }))}</td><td>${esc(statusLabel(p.purpose))}${p.part ? ' · ' + esc(p.part) : ''}</td><td>${money(p.amount_paise, p.currency)}</td>
        <td>${p.invoices?.[0] || p.invoices?.id ? `<a href="${url('customer/invoice.html?id=' + (p.invoices.id || p.invoices[0].id))}">${esc(p.invoices.number || p.invoices[0].number)}</a>` : '—'}</td></tr>`).join('')}</tbody></table></div>` : empty('No payments yet.')}<div data-my-bills></div>`;
  invoke('bills', { action: 'mine' }).then(({ bills }) => {
    if (!bills?.length) return;
    $('[data-my-bills]').innerHTML = `<h2 class="h3 mt-3">Bills from CRDC</h2><div class="table-wrap"><table class="data"><thead><tr><th>Date</th><th>Bill</th><th>Amount</th><th></th></tr></thead><tbody>
      ${bills.map((b) => `<tr><td>${esc(fmtDate(b.bill_date, { dateStyle: 'medium' }))}</td><td>${esc(KIND_LABEL[b.kind])} ${esc(b.number)}${b.status === 'cancelled' ? ' <span class="badge">Cancelled</span>' : ''}</td><td>${money(b.total_paise)}</td>
        <td><a href="${url('customer/invoice.html?bill=' + b.id)}">Open</a></td></tr>`).join('')}</tbody></table></div>`;
  }).catch(() => {});
  view().addEventListener('click', async (e) => {
    if (e.target.closest('[data-read-all]')) { await db.from('notifications').update({ read_at: new Date().toISOString() }).is('read_at', null); dashboard(); }
    const n = e.target.closest('[data-note]'); if (n) await db.from('notifications').update({ read_at: new Date().toISOString() }).eq('id', n.dataset.note);
  });
}

/* ------------------------------------------------------------ bookings -- */
async function bookings() {
  layout('customer-bookings', 'Bookings', '<p class="muted">Loading…</p>');
  const [cfg, res] = await Promise.all([bookingSettings(), db.from('bookings').select('*').neq('status', 'expired').order('starts_at', { ascending: false })]);
  const rows = must(res);
  const names = rows.some((b) => b.consultant_id) ? new Map((must(await db.from('consultants').select('id,name,title'))).map((c) => [c.id, c])) : new Map();
  const cities = rows.some((b) => b.city_id) ? new Map(((await invoke('cities', { action: 'list' }).catch(() => ({ cities: [] }))).cities || []).map((c) => [c.id, c])) : new Map();
  const days = cfg.auto_complete_days || 30;
  const stage = (b) => (b.status === 'pending_approval' ? (b.payment_status === 'paid' ? 'Payment received – awaiting administrative approval' : 'Awaiting administrative approval')
    : b.status === 'confirmed' && b.student_response === 'disputed' ? 'You reported a problem – CRDC is looking into it'
    : b.status === 'confirmed' && b.teacher_completed_at ? 'Your teacher confirmed the class – please confirm'
    : b.status === 'confirmed' && b.kind !== 'custom' ? (b.consultant_id ? 'Approved – teacher assigned' : 'Approved – teacher to be assigned')
    : b.status === 'completed' && b.auto_completed_at ? 'Completed (confirmed automatically)' : '');
  const now = Date.now();
  const card = (b) => {
    const future = new Date(b.starts_at).getTime() > now;
    const canChange = future && ['confirmed', 'pending_approval'].includes(b.status);
    const con = names.get(b.consultant_id);
    const resOK = !b.series_id && canChange && new Date(b.starts_at).getTime() - now > cfg.reschedule_hours * 36e5;
    const canOK = canChange && new Date(b.starts_at).getTime() - now > cfg.cancel_hours * 36e5;
    return `<article class="booking-card">
      <div class="flex between"><div><p class="eyebrow mb-0">${esc(b.code)}</p><h3>${esc(b.service_title)}</h3></div><div class="flex">${statusBadge(b.status)}${b.payment_status !== 'paid' ? statusBadge(b.payment_status) : ''}</div></div>
      <dl class="specs small"><dt>When</dt><dd>${esc(fmtDateTime(b.starts_at, tz))}</dd>
        <dt>Mode</dt><dd>${b.mode === 'online' ? 'Online' : 'In person'}${b.meeting_link && b.status === 'confirmed' ? ` · <a href="${esc(b.meeting_link)}" target="_blank" rel="noopener">Join link</a>` : b.mode === 'online' && b.status === 'confirmed' ? ' · link will be emailed before the session' : ''}</dd>
        ${con ? `<dt>${b.series_id ? 'Teacher' : 'Consultant'}</dt><dd>${esc(con.name)}${con.title ? ` <span class="muted">· ${esc(con.title)}</span>` : ''}</dd>` : ''}
        ${b.participant?.name ? `<dt>Attending</dt><dd>${esc(b.participant.name)}</dd>` : ''}
        ${b.city_id && cities.get(b.city_id) ? `<dt>City</dt><dd>${esc(cities.get(b.city_id).name)}</dd>` : ''}
        ${stage(b) ? `<dt>Progress</dt><dd>${esc(stage(b))}</dd>` : ''}
        ${b.booking_type === 'demo' ? '<dt>Booking</dt><dd>Demo class</dd>' : ''}
        ${b.group_id ? `<dt>Sessions</dt><dd>Session ${esc(b.group_seq || '?')} of ${rows.filter((x) => x.group_id === b.group_id).length} in this booking (one payment for all)</dd>` : ''}
        <dt>${b.payment_method === 'cash' && b.payment_status === 'unpaid' ? 'To pay in cash' : b.payment_status === 'not_required' ? 'Price' : 'Paid'}</dt><dd>${b.payment_status === 'not_required' ? 'Free' : money(b.amount_paise, b.currency)}${b.payment_method === 'cash' ? (b.payment_status === 'paid' ? ' · paid in cash' : b.payment_status === 'unpaid' ? ' · at CRDC; your invoice is sent when CRDC receives it' : '') : ''}</dd>
        ${b.rescheduled_from ? `<dt>Rescheduled</dt><dd>from ${esc(fmtDateTime(b.rescheduled_from, tz))}</dd>` : ''}
        ${b.cancel_reason ? `<dt>Cancelled</dt><dd>${esc(b.cancel_reason)}</dd>` : ''}</dl>
      ${canChange ? `<div class="flex mt-1">
        ${b.series_id ? '' : `<button class="btn small ghost" data-resched="${b.id}" ${resOK ? '' : `disabled title="Rescheduling closes ${cfg.reschedule_hours} hours before the session"`}>Reschedule</button>`}
        <button class="btn small ghost" data-cancel="${b.id}" ${canOK ? '' : `disabled title="Cancellation closes ${cfg.cancel_hours} hours before the session"`}>Cancel</button>
        ${!resOK || !canOK ? `<span class="small muted">Changes within ${cfg.cancel_hours} h of the session: please <a href="${url('contact.html')}">contact us</a>.</span>` : ''}</div>` : ''}
      ${b.status === 'confirmed' && b.teacher_completed_at && !b.student_response ? `<div class="wf-confirm" id="${esc(b.code)}"><p class="mb-0"><strong>Did this session take place?</strong></p>
        <p class="small muted">Your teacher confirmed it on ${esc(fmtDate(b.teacher_completed_at, { dateStyle: 'medium' }))}. If we do not hear from you within ${esc(days)} days, it is marked as completed automatically.</p>
        <div class="flex"><button class="btn small" data-happened="${b.id}">Yes, it took place</button><button class="btn small ghost" data-problem="${b.id}">No / there was a problem</button></div></div>` : ''}
    </article>`;
  };
  const up = rows.filter((b) => new Date(b.starts_at).getTime() > now && !['cancelled', 'rejected'].includes(b.status));
  const past = rows.filter((b) => !up.includes(b));
  pane().innerHTML = `<div class="flex between"><p class="muted mb-0">Times shown in ${esc(tzLabel(tz))}.</p><a class="btn small" href="${url('booking.html')}">New booking</a></div>
    <h2 class="h3 mt-2">Upcoming</h2>${up.map(card).join('') || empty('No upcoming sessions.')}
    <h2 class="h3 mt-3">Past & cancelled</h2>${past.map(card).join('') || empty('None yet.')}
    <div data-reviews></div>`;
  myReviews($('[data-reviews]'));
  pane().onclick = async (e) => {
    const c = e.target.closest('[data-cancel]');
    if (c) {
      const b = rows.find((x) => x.id === c.dataset.cancel);
      const reason = await dialog({ title: 'Cancel this booking?', body: `<p>${esc(b.service_title)} — ${esc(fmtDateTime(b.starts_at, tz))}</p><p class="small muted">Eligible payments are refunded to the original method according to the cancellation terms.</p><div class="field mt-1"><label for="cr">Reason (optional)</label><textarea id="cr" rows="3"></textarea></div>`,
        actions: [{ label: 'Keep booking', value: null, ghost: true }, { label: 'Cancel booking', collect: (d) => ({ reason: $('#cr', d).value }) }] });
      if (!reason) return;
      setBusy(c, true, 'Cancelling…');
      try {
        const r = await invoke('booking-cancel', { booking_id: b.id, reason: reason.reason });
        toast(r.refund === 'refunded' ? 'Cancelled. Your refund has been issued.' : r.refund === 'pending' ? 'Cancelled. Your refund will be processed by CRDC shortly.' : 'Booking cancelled.', 'success', 8000);
        bookings();
      } catch (err) { showError(err); setBusy(c, false); }
    }
    const r = e.target.closest('[data-resched]');
    if (r) reschedule(rows.find((x) => x.id === r.dataset.resched));
    const yes = e.target.closest('[data-happened]');
    const no = e.target.closest('[data-problem]');
    if (yes || no) {
      const id = (yes || no).dataset.happened || (yes || no).dataset.problem;
      let note = '';
      if (no) {
        const v = await dialog({ title: 'Tell us what happened', body: '<p class="small muted">CRDC will look into it and contact you.</p><div class="field"><label for="pn">What went wrong?</label><textarea id="pn" rows="4" required></textarea></div>',
          actions: [{ label: 'Back', value: null, ghost: true }, { label: 'Send', collect: (d) => ({ note: $('#pn', d).value }) }] });
        if (!v) return;
        note = v.note;
      }
      setBusy(yes || no, true, 'Sending…');
      try {
        await invoke('completion', { action: 'student_confirm', booking_id: id, happened: !!yes, note });
        toast(yes ? 'Thank you. The session is marked as completed.' : 'Thank you. CRDC will look into it.', 'success');
        bookings();
      } catch (err) { showError(err); setBusy(yes || no, false); }
    }
  };
}

async function reschedule(b) {
  const d = document.createElement('dialog'); d.className = 'modal wide';
  d.innerHTML = `<div class="modal-head"><h3>Reschedule ${esc(b.code)}</h3><button class="icon-btn" data-x aria-label="Close">${icon.close}</button></div>
    <div class="modal-body"><p class="small muted">Currently ${esc(fmtDateTime(b.starts_at, tz))}. Choose a new date (studio calendar), then a time (${esc(tzLabel(tz))}).</p>
      <div class="filters" data-dates><span class="small muted">Loading dates…</span></div><div class="slots mt-1" data-slots></div><div data-st class="mt-1"></div></div>
    <div class="modal-foot"><button class="btn small ghost" data-x>Close</button><button class="btn small" data-ok disabled>Confirm new time</button></div>`;
  document.body.appendChild(d); d.showModal();
  let chosen = null;
  const close = () => { d.close(); d.remove(); };
  try {
    const from = new Date().toISOString().slice(0, 10); const to = new Date(Date.now() + 60 * 864e5).toISOString().slice(0, 10);
    const dates = await availableDates(b.service_id, from, to);
    $('[data-dates]', d).innerHTML = dates.length ? dates.slice(0, 24).map((x) => `<button class="chip" data-date="${x}">${esc(fmtDate(x, { weekday: 'short', day: 'numeric', month: 'short' }))}</button>`).join('') : '<p class="small muted">No open dates in the next 60 days. Please contact us.</p>';
  } catch (err) { showError(err, $('[data-st]', d)); }
  d.addEventListener('click', async (e) => {
    if (e.target.closest('[data-x]')) return close();
    const dt = e.target.closest('[data-date]');
    if (dt) {
      $$('[data-date]', d).forEach((x) => x.classList.toggle('is-active', x === dt)); chosen = null; $('[data-ok]', d).disabled = true;
      const slots = await availableSlots(b.service_id, dt.dataset.date).catch((err) => { showError(err, $('[data-st]', d)); return []; });
      $('[data-slots]', d).innerHTML = slots.map((s) => `<button class="slot" data-slot="${s.starts_at}">${esc(fmtTime(s.starts_at, tz))}</button>`).join('') || '<p class="small muted">No times left.</p>';
    }
    const sl = e.target.closest('[data-slot]');
    if (sl) { chosen = sl.dataset.slot; $$('[data-slot]', d).forEach((x) => x.classList.toggle('is-selected', x === sl)); $('[data-ok]', d).disabled = false; }
    const ok = e.target.closest('[data-ok]');
    if (ok && chosen) {
      setBusy(ok, true, 'Saving…');
      try {
        must(await db.rpc('reschedule_booking', { p_booking: b.id, p_start: chosen }));
        invoke('notify', { type: 'booking_rescheduled', id: b.id }).catch(() => {});
        close(); toast('Booking rescheduled. A confirmation email is on its way.', 'success'); bookings();
      } catch (err) { showError(err, $('[data-st]', d)); setBusy(ok, false); }
    }
  });
}

/* -------------------------------------------------------------- orders -- */
async function orders() {
  layout('customer-orders', 'Orders', '<p class="muted">Loading…</p>');
  const rows = must(await db.from('orders').select('*').neq('status', 'expired').order('created_at', { ascending: false }));
  const STEPS = ['paid', 'processing', 'shipped', 'delivered'];
  pane().innerHTML = rows.length ? rows.map((o) => {
    const at = STEPS.indexOf(o.status); const t = o.tracking || {};
    return `<article class="booking-card">
      <div class="flex between"><div><p class="eyebrow mb-0">${esc(o.code)} · ${esc(fmtDate(o.created_at, { dateStyle: 'medium' }))}</p><h3>${o.items.map((i) => esc(i.title)).join(', ')}</h3></div>${statusBadge(o.status)}</div>
      ${at >= 0 ? `<ol class="track">${STEPS.map((s, i) => `<li class="${i <= at ? 'is-done' : ''}">${statusLabel(s)}</li>`).join('')}</ol>` : ''}
      <dl class="specs small"><dt>Total</dt><dd>${money(o.total_paise, o.currency)}</dd>
        ${t.carrier || t.number ? `<dt>Tracking</dt><dd>${esc(t.carrier || '')} ${t.url ? `<a href="${esc(t.url)}" target="_blank" rel="noopener">${esc(t.number || 'Track')}</a>` : esc(t.number || '')}</dd>` : ''}
        ${t.note ? `<dt>Note</dt><dd>${esc(t.note)}</dd>` : ''}
        <dt>Ship to</dt><dd>${esc([o.shipping_address?.name, o.shipping_address?.city, o.shipping_address?.country].filter(Boolean).join(', '))}</dd></dl>
      <div data-inv="${o.id}"></div>
    </article>`;
  }).join('') : empty('No orders yet.', `<a href="${url('artworks.html')}">Browse artworks</a>`);
  const inv = must(await db.from('invoices').select('id,number,ref_id').eq('purpose', 'order'));
  inv.forEach((i) => { const el = $(`[data-inv="${i.ref_id}"]`); if (el) el.innerHTML = `<a class="link-arrow small" href="${url('customer/invoice.html?id=' + i.id)}">Invoice ${esc(i.number)} ${icon.arrow}</a>`; });
}

/* ------------------------------------------------------------ requests -- */
const KIND = { commission: 'Commission', material: 'Custom material', collaboration: 'Collaboration', research_submission: 'Research submission', fellowship: 'Fellowship', enquiry: 'Enquiry', artwork_enquiry: 'Artwork enquiry', interview: 'Interview', conservation: 'Conservation & restoration' };
async function requests() {
  layout('customer-requests', 'Commissions, purchases & quotations', '<p class="muted">Loading…</p>');
  await db.rpc('claim_requests');
  const [reqs, quotes, pays, ups, sup] = await Promise.all([
    db.from('requests').select('*').order('created_at', { ascending: false }),
    db.from('quotes').select('*').order('created_at', { ascending: false }),
    db.from('quote_payments').select('*').order('created_at'),
    db.from('request_updates').select('*').order('created_at', { ascending: false }),
    support(),
  ]);
  const qs_ = must(quotes); const rows = must(reqs); const receipts = must(pays); const updates = must(ups);
  const ACTIVE = ['accepted', 'deposit_paid', 'paid'];

  const receiptList = (q) => {
    const list = receipts.filter((p) => p.quote_id === q.id);
    if (!list.length) return '';
    return `<h4 class="h5 mt-2">Your receipts</h4><table class="data small"><tbody>${list.map((p) => `<tr>
      <td>${esc(fmtDate(p.created_at, { dateStyle: 'medium' }))}<div class="muted">${esc(PART_LABEL[p.part] || p.part)}${p.reference ? ' · Ref ' + esc(p.reference) : ''}</div></td>
      <td>${p.file?.path ? `<button class="link" data-file="${esc(p.file.path)}">View</button>` : ''}</td>
      <td class="right">${money(p.amount_paise, q.currency)}</td>
      <td class="right">${statusBadge(p.status === 'submitted' ? 'under review' : p.status)}${p.status === 'rejected' && p.admin_note ? `<div class="muted">${esc(p.admin_note)}</div>` : ''}</td></tr>`).join('')}</tbody></table>`;
  };
  const receiptForm = (q, sum) => `<form class="form receipt-form mt-2" data-receipt="${q.id}" data-part="${esc(sum.part)}" novalidate>
    <h4 class="h5 mb-0">Upload your payment receipt</h4>
    <div class="form-grid">
      <div class="field"><label for="ra-${q.id}">Amount paid (₹)</label><input id="ra-${q.id}" name="amount" type="number" min="1" step="0.01" required value="${sum.requested ? sum.requested / 100 : ''}"></div>
      <div class="field"><label for="rr-${q.id}">Transaction / UTR number</label><input id="rr-${q.id}" name="reference" maxlength="120" autocomplete="off"></div>
      <div class="field full"><label for="rf-${q.id}">Receipt (screenshot or PDF)</label><input id="rf-${q.id}" name="file" type="file" accept="image/*,application/pdf" required></div>
      <div class="field full"><label for="rn-${q.id}">Note (optional)</label><input id="rn-${q.id}" name="note" maxlength="1000"></div>
    </div>
    <button class="btn small" type="submit">Send receipt</button></form>`;

  const fulfilment = (q, r) => {
    const sum = paymentSummary(q, receipts);
    const open = q.payment_requested_at && q.status !== 'paid' && sum.requested > 0;
    return `${r.stage ? stepper(r.kind, r.stage) : ''}
      <p><a class="link-arrow small" href="${url('customer/quotation.html?id=' + q.id)}">Download quotation &amp; payment request (PDF) ${icon.arrow}</a></p>
      ${open ? paymentDetailsHTML(q, sum) + (sum.pending ? notice('info', 'Receipt received. ', 'The studio is checking your payment. You will be notified when it is confirmed.') : receiptForm(q, sum))
        : q.status === 'accepted' && !q.payment_requested_at ? notice('info', 'Thank you for accepting. ', 'The studio is preparing the payment details. You will be notified here when they are ready.') : ''}
      <dl class="specs small mt-1"><dt>Paid so far</dt><dd>${money(sum.confirmed, q.currency)}</dd><dt>Balance</dt><dd>${sum.balance ? money(sum.balance, q.currency) : 'Nothing due'}</dd></dl>
      ${receiptList(q)}`;
  };

  const quoteCard = (q, r) => {
    const expired = q.valid_until && new Date(q.valid_until + 'T23:59:59') < new Date() && q.status === 'sent';
    return `<div class="quote">
      <div class="flex between"><div><p class="eyebrow mb-0">Quotation ${esc(q.number)}</p><strong>${esc(q.title || '')}</strong></div>${statusBadge(expired ? 'expired' : q.status)}</div>
      ${q.message ? `<p class="small">${esc(q.message)}</p>` : ''}
      <table class="data small"><tbody>${(q.items || []).map((i) => `<tr><td>${esc(i.label)}${i.category ? ` <span class="muted">· ${esc(i.category)}</span>` : ''}</td><td class="right">${money(i.amount_paise, q.currency)}</td></tr>`).join('')}
        ${q.discount_paise ? `<tr><td>Discount</td><td class="right">− ${money(q.discount_paise, q.currency)}</td></tr>` : ''}
        ${q.tax_paise ? `<tr><td>GST</td><td class="right">${money(q.tax_paise, q.currency)}</td></tr>` : ''}
        ${q.round_off_paise ? `<tr><td>Round off</td><td class="right">${q.round_off_paise < 0 ? '− ' : ''}${money(Math.abs(q.round_off_paise), q.currency)}</td></tr>` : ''}
        <tr><td><strong>Total${q.tax_paise ? ' (including GST)' : ''}</strong></td><td class="right"><strong>${money(q.total_paise, q.currency)}</strong></td></tr>
        ${q.deposit_paise ? `<tr><td>Advance to begin</td><td class="right">${money(q.deposit_paise, q.currency)}</td></tr>` : ''}</tbody></table>
      ${q.valid_until && q.status === 'sent' ? `<p class="small muted">Valid until ${esc(fmtDate(q.valid_until))}</p>` : ''}
      <div class="flex mt-1" data-q="${q.id}">
        ${q.status === 'sent' && !expired ? `<button class="btn small" data-accept>Accept quotation</button><button class="btn small ghost" data-decline>Decline</button>
          <a class="btn small ghost" href="${url('customer/quotation.html?id=' + q.id)}">View as PDF</a>` : ''}
      </div>
      ${ACTIVE.includes(q.status) ? fulfilment(q, r) : ''}
      <div data-qs="${q.id}" aria-live="polite"></div></div>`;
  };

  const updatesFeed = (r) => {
    const list = updates.filter((u) => u.request_id === r.id);
    if (!isMade(r.kind) || !list.length) return '';
    return `<div class="progress-feed"><h4 class="h5">Progress updates</h4>${list.map((u) => `<article class="progress-item">
      <p class="eyebrow mb-0">${esc(fmtDate(u.created_at, { dateStyle: 'medium', timeStyle: 'short' }))}${u.stage ? ' · ' + esc(STAGE_LABEL[u.stage] || u.stage) : ''}</p>
      ${u.title ? `<strong>${esc(u.title)}</strong>` : ''}${u.body ? `<p class="small">${esc(u.body).replace(/\n/g, '<br>')}</p>` : ''}
      ${(u.images || []).length ? `<div class="progress-images">${u.images.map((im) => `<button type="button" class="progress-thumb" data-file="${esc(im.path)}"><img alt="${esc(im.name || 'Progress photo')}" data-signed="${esc(im.path)}"></button>`).join('')}</div>` : ''}
    </article>`).join('')}</div>`;
  };

  pane().innerHTML = (rows.length ? rows.map((r) => `<article class="booking-card">
    <div class="flex between"><div><p class="eyebrow mb-0">${esc(KIND[r.kind] || r.kind)} · ${esc(r.code)} · ${esc(fmtDate(r.created_at, { dateStyle: 'medium' }))}</p><h3>${esc(r.subject || KIND[r.kind])}</h3></div>${statusBadge(r.stage ? STAGE_LABEL[r.stage] : r.status)}</div>
    <details class="small"><summary>Your submission</summary><dl class="specs mt-1">${Object.entries(r.data || {}).filter(([, v]) => v !== '' && v != null && !(Array.isArray(v) && !v.length)).map(([k, v]) => `<dt>${esc(statusLabel(k))}</dt><dd>${esc(Array.isArray(v) ? v.join(', ') : v)}</dd>`).join('')}
      ${(r.attachments || []).length ? `<dt>Files</dt><dd>${r.attachments.map((a) => `<button class="link" data-file="${esc(a.path)}">${esc(a.name)}</button>`).join(', ')}</dd>` : ''}</dl></details>
    ${qs_.filter((q) => q.request_id === r.id).map((q) => quoteCard(q, r)).join('') || (['new', 'reviewing'].includes(r.status) ? '<p class="small muted mt-1">Under review. Any quotation will appear here and be emailed to you.</p>' : '')}
    ${updatesFeed(r)}
  </article>`).join('') : empty('No requests yet.', `<a href="${url('commissions.html')}">Request a commission</a> · <a href="${url('artworks.html')}">Enquire about an artwork</a>`)) + supportHTML(sup);

  // Progress photos live in the private bucket: load short-lived links
  $$('img[data-signed]', pane()).forEach(async (img) => { try { img.src = await signedUrl(img.dataset.signed); } catch { img.closest('button')?.remove(); } });

  pane().onclick = async (e) => {
    const f = e.target.closest('[data-file]'); if (f) { try { open(await signedUrl(f.dataset.file), '_blank', 'noopener'); } catch (err) { showError(err); } return; }
    const box = e.target.closest('[data-q]'); if (!box) return;
    const id = box.dataset.q;
    const btn = e.target.closest('button'); if (!btn) return;
    try {
      if (btn.matches('[data-accept],[data-decline]')) {
        const accept = btn.matches('[data-accept]');
        if (!(await confirmDialog(accept ? 'Accept this quotation?' : 'Decline this quotation?', accept ? 'The studio will then add the payment details to your account.' : 'CRDC will be notified. You can still write to us to discuss it.', accept ? 'Accept' : 'Decline'))) return;
        setBusy(btn, true); must(await db.rpc('respond_quote', { p_quote: id, p_accept: accept })); requests();
      }
    } catch (err) { setBusy(btn, false); showError(err, $(`[data-qs="${id}"]`)); }
  };
  pane().onsubmit = async (e) => {
    const form = e.target.closest('[data-receipt]'); if (!form) return;
    e.preventDefault();
    const qid = form.dataset.receipt; const st = $(`[data-qs="${qid}"]`); const btn = $('button[type=submit]', form);
    if (!validate(form)) return;
    try {
      setBusy(btn, true, 'Uploading…');
      const [up] = await uploadFiles([form.file.files[0]]);
      must(await db.from('quote_payments').insert({
        quote_id: qid, user_id: user.id, part: form.dataset.part, amount_paise: Math.round(Number(form.amount.value) * 100),
        reference: form.reference.value.trim() || null, note: form.note.value.trim() || null, file: up,
      }));
      toast('Receipt sent. The studio will check it and confirm.', 'success', 7000);
      requests();
    } catch (err) { setBusy(btn, false); showError(err, st); }
  };
}

/* ----------------------------------------------- quotation / bill (PDF) -- */
async function quotation() {
  const q = must(await db.from('quotes').select('*').eq('id', qs('id')).maybeSingle());
  if (!q) { layout('', 'Quotation', empty('Quotation not found.')); return; }
  const { getSetting } = await import('./database.js');
  const [r, receipts, site, sup, pd] = await Promise.all([
    db.from('requests').select('*').eq('id', q.request_id).maybeSingle().then(must),
    db.from('quote_payments').select('*').eq('quote_id', q.id).eq('status', 'confirmed').order('created_at').then(must),
    getSetting('site'), support(), getSetting('payment_details'),
  ]);
  const sum = paymentSummary(q, receipts);
  const tax = q.tax || {}; const gstOn = q.gst_mode === 'exclusive';
  const heading = q.status === 'paid' ? (gstOn ? 'Tax invoice' : 'Bill — paid in full') : sum.confirmed > 0 ? 'Bill & balance request' : q.status === 'sent' ? 'Quotation' : 'Quotation & advance request';
  const pos = q.place_of_supply || tax.state || '';
  document.title = `${heading} ${q.number} — CRDC`;
  const showRequest = q.payment_requested_at && q.status !== 'paid' && sum.requested > 0;
  const after = (q.deposit_paise || receipts.length) ? `<div class="tb-wrap"><table class="tb-totals tb-ledger"><tbody>
      ${q.deposit_paise ? `<tr><td>Advance to begin</td><td class="r">${money(q.deposit_paise, q.currency)}</td></tr>` : ''}
      ${receipts.map((p) => `<tr><td>Received ${esc(fmtDate(p.created_at, { dateStyle: 'medium' }))} · ${esc(PART_LABEL[p.part] || p.part)}${p.reference ? ' · Ref ' + esc(p.reference) : ''}</td><td class="r">− ${money(p.amount_paise, q.currency)}</td></tr>`).join('')}
      <tr class="grand"><td>Balance</td><td class="r">${money(sum.balance, q.currency)}</td></tr></tbody></table></div>` : '';
  const doc = billDocHTML({
    seller: tax, site, sup, logo: url('assets/logo/crdc-seal-midnight.svg'), title: heading, number: q.number,
    date: q.status === 'sent' ? q.sent_at || q.created_at : new Date(),
    meta: [q.valid_until && q.status === 'sent' ? `Valid until ${fmtDate(q.valid_until)}` : '', r?.code ? `Ref. ${r.code}` : ''].filter(Boolean),
    billTo: { name: r?.name, address: q.buyer_address, state: gstOn ? pos : '', gstin: q.buyer_gstin, phone: r?.phone, email: r?.email },
    shipTo: q.ship_address ? { address: q.ship_address } : null,
    placeOfSupply: gstOn ? pos : '', mode: q.gst_mode || 'none', homeState: tax.state || '',
    items: q.items || [], discount_paise: q.discount_paise, total: q.total_paise, after,
    pay: showRequest ? { amount: sum.requested, bankText: q.bank_details, link: q.payment_link, note: q.payment_note, ref: q.number } : null,
    notes: [q.message, tax.terms, pd.note, showRequest ? `Please write ${q.number} as the payment reference, then upload the receipt in your CRDC account (Commissions & purchases).` : ''].filter(Boolean).join('\n\n'),
  });
  view().innerHTML = `<section class="invoice-page"><div class="invoice">${q.title ? `<p class="eyebrow no-print">${esc(q.title)}</p>` : ''}${doc}
    <p class="small muted mt-1 no-print">Commissions and artworks are paid directly to the studio, not through the website.</p>
    <div class="flex mt-2 no-print"><button class="btn" data-print>Download PDF</button><a class="btn ghost" href="${url('customer/requests.html')}">Back to account</a></div>
    <p class="small muted no-print">On a phone, choose “Save as PDF” as the printer.</p>
  </div></section>`;
  paintBillQR(view());
}

/* ------------------------------------------------------------- profile -- */
async function profilePage() {
  layout('customer-profile', 'Profile & documents', '');
  const p = profile; const a = p.address || {};
  const f = (n, l, v, t = 'text', ac = '') => `<div class="field"><label for="p-${n}">${l}</label><input id="p-${n}" name="${n}" type="${t}" value="${esc(v || '')}" autocomplete="${ac}"></div>`;
  pane().innerHTML = `
    <form class="form form-grid" data-profile novalidate>
      ${!profileComplete(p) ? `<div class="notice full"><strong>${qs('complete') ? 'Please complete your profile to continue.' : 'Some registration details are missing.'}</strong> Fill in the fields below and save${qs('next') ? ': we will take you back to where you were' : ''}.</div>` : ''}
      <h3 class="form-heading full">Registration details</h3>
      ${detailsFields(p)}
      <div class="field"><label>Email</label><input value="${esc(user.email)}" readonly></div>${f('country', 'Country', p.country, 'text', 'country-name')}
      <div class="field"><label for="p-tz">Time zone</label><select id="p-tz" name="timezone">${tzOptions(p.timezone || IST)}</select></div><div></div>
      <h3 class="form-heading full">Shipping address</h3>
      ${addressHTML({ id: 'p-addr', v: { ...a, country: a.country ?? p.country ?? 'India' }, countryName: 'acountry' })}
      <label class="check full"><input type="checkbox" name="marketing_opt_in" ${p.marketing_opt_in ? 'checked' : ''}> Receive the CRDC newsletter</label>
      <div class="full flex between"><span data-st></span><button class="btn" type="submit">Save profile</button></div>
    </form>
    <h2 class="h3 mt-3">Billing details for invoices</h2>
    <p class="small muted">If CRDC should bill your business (with your GSTIN on the invoice), add those details here. You can fill them from a photo of your GST registration certificate or PAN card: it is read on this device and the photo is not uploaded. CRDC staff see these details and use them on your bills; only you can change them.</p>
    <div data-billing class="mt-1"><p class="muted small">Loading…</p></div>
    <h2 class="h3 mt-3">Password</h2>
    <form class="form form-grid" data-pw novalidate><div class="field"><label for="np">New password</label><input id="np" name="password" type="password" minlength="10" required autocomplete="new-password"></div>
      <div class="field" style="align-self:end"><button class="btn ghost" type="submit">Change password</button></div></form>
    <h2 class="h3 mt-3">My documents</h2>
    <p class="small muted">Private files shared with CRDC — references, contracts, images. Only you and authorised CRDC staff can open them.</p>
    <label class="dropzone mt-1"><input type="file" multiple hidden data-docs><span>Drop files or <u>browse</u> — up to ${CONFIG.MAX_UPLOAD_MB} MB each.</span></label>
    <div class="flex between mt-1"><span></span><button class="btn small" data-upload>Upload</button></div>
    <ul class="file-list" data-doc-list></ul>`;
  const form = $('[data-profile]');
  bindAddress(form);
  form.onsubmit = async (e) => {
    e.preventDefault(); checkDetails(form); if (!validate(form)) return;
    const btn = $('button[type=submit]', form); setBusy(btn, true, 'Saving…');
    const v = Object.fromEntries(new FormData(form).entries()); const d = readDetails(form);
    try {
      must(await db.from('profiles').update({ first_name: d.first_name, middle_name: d.middle_name || null, last_name: d.last_name, full_name: d.full_name, birth_date: d.birth_date,
        phone: d.phone, education: d.education, discipline: d.discipline, country: v.country, timezone: v.timezone, marketing_opt_in: !!v.marketing_opt_in,
        address: { name: d.full_name, phone: d.phone, ...readAddress(form, { countryName: 'acountry' }) } }).eq('id', user.id));
      toast('Profile saved.', 'success'); profile = await currentProfile();
      const next = qs('next');
      if (next && next.startsWith('/') && !next.startsWith('//')) { location.href = next; return; }
      if (qs('complete')) { profilePage(); return; }
    } catch (err) { showError(err); }
    setBusy(btn, false);
  };
  billingDetails($('[data-billing]'));
  const pw = $('[data-pw]');
  pw.onsubmit = async (e) => {
    e.preventDefault(); if (!validate(pw)) return;
    try { must(await db.auth.updateUser({ password: pw.password.value })); pw.reset(); toast('Password changed.', 'success'); } catch (err) { showError(err); }
  };
  const files = fileDrop($('[data-docs]'));
  const list = async () => {
    const { data } = await db.storage.from(CONFIG.UPLOADS_BUCKET).list(user.id, { limit: 100, sortBy: { column: 'created_at', order: 'desc' } });
    $('[data-doc-list]').innerHTML = (data || []).filter((o) => o.id).map((o) => `<li><span>${esc(o.name.replace(/^[a-z0-9]+-[a-z0-9]+-/, ''))} · ${esc(fmtDate(o.created_at, { dateStyle: 'medium' }))}</span><button class="chip" data-open="${esc(user.id + '/' + o.name)}">Open</button></li>`).join('') || '<li class="muted small">No documents yet.</li>';
  };
  $('[data-upload]').onclick = async (e) => {
    const btn = e.currentTarget; if (!files().length) return toast('Choose files first.');
    setBusy(btn, true, 'Uploading…');
    try { await uploadFiles(files()); toast('Uploaded.', 'success'); $$('.file-list')[0].innerHTML = ''; files().length = 0; await list(); } catch (err) { showError(err); }
    setBusy(btn, false);
  };
  pane().addEventListener('click', async (e) => { const o = e.target.closest('[data-open]'); if (o) { try { open(await signedUrl(o.dataset.open), '_blank', 'noopener'); } catch (err) { showError(err); } } });
  list();
}

/* --------------------------------------------- reviews of my sessions -- */
async function myReviews(box) {
  let res;
  try { res = await invoke('reviews', { action: 'eligible' }); } catch (e) { console.warn(e); return; }
  if (!res.enabled || !res.items.length) { box.innerHTML = ''; return; }
  const { stars, reviewDialog, REVIEW_STATUS } = await import('./reviews.js');
  const draw = () => {
    box.innerHTML = `<h2 class="h3 mt-3" id="reviews">Your reviews</h2>
      <p class="small muted">Tell others about a completed session or course. CRDC checks each review before it appears on the website.</p>
      <ul class="file-list">${res.items.map((it, n) => `<li><span><strong>${esc(it.title)}</strong>${it.teacher ? ` · ${esc(it.teacher)}` : ''} <span class="muted small">· ${esc(fmtDate(it.date, { dateStyle: 'medium' }))}</span>
        ${it.review ? `<br>${stars(it.review.rating)} <span class="small muted">${esc(REVIEW_STATUS[it.review.status] || it.review.status)}</span>` : ''}</span>
        <span class="flex">${!it.review ? `<button class="btn small" data-rv="${n}">Write a review</button>` : it.review.status !== 'removed' ? `<button class="chip" data-rv="${n}">Edit</button><button class="chip" data-rv-del="${n}">Withdraw</button>` : ''}</span></li>`).join('')}</ul>`;
  };
  draw();
  if (location.hash === '#reviews') $('#reviews')?.scrollIntoView();
  box.addEventListener('click', async (e) => {
    const w = e.target.closest('[data-rv]');
    if (w) { const it = res.items[+w.dataset.rv]; const out = await reviewDialog(it); if (out) { it.review = out; draw(); } return; }
    const d = e.target.closest('[data-rv-del]');
    if (d) {
      const it = res.items[+d.dataset.rvDel];
      if (!(await confirmDialog('Withdraw your review?', 'It is deleted and no longer shown or counted. You can write a new one later.', 'Withdraw'))) return;
      try { await invoke('reviews', { action: 'withdraw', id: it.review.id }); it.review = null; draw(); toast('Review withdrawn.'); } catch (err) { showError(err); }
    }
  });
}

/* ------------------------------------- my billing details (for invoices) -- */
async function billingDetails(box) {
  let cur = null;
  try { cur = (await invoke('bills', { action: 'my_details' })).details; } catch (err) { box.innerHTML = ''; showError(err, box); return; }
  const draw = (d, open = false) => {
    if (d && !open) {
      box.innerHTML = `<div class="bill-details-box"><p><strong>${esc(d.name)}</strong>${d.gstin ? ` · GSTIN ${esc(d.gstin)}` : ''}</p>
        <p class="small">${esc(d.address || '')}${d.state ? `<br>${esc(d.state)}` : ''}</p>
        <p class="small muted">${d.email ? esc(d.email) : ''}${d.phone ? ` · ${esc(d.phone)}` : ''}</p>
        <p class="small ${d.checked_at ? '' : 'muted'}">${d.checked_at ? `You confirmed these against your document on ${esc(fmtDate(d.checked_at, { dateStyle: 'medium' }))}.` : 'Not yet confirmed against a document.'}</p>
        <div class="flex mt-1"><button class="btn small" type="button" data-bd-edit>Change</button><button class="btn small ghost" type="button" data-bd-del>Remove</button></div></div>`;
      $('[data-bd-edit]', box).onclick = () => draw(d, true);
      $('[data-bd-del]', box).onclick = async () => {
        if (!(await confirmDialog('Remove your billing details?', 'Bills CRDC already issued keep the details printed on them.', 'Remove'))) return;
        try { await invoke('bills', { action: 'my_details_delete' }); cur = null; toast('Billing details removed.'); draw(null); } catch (err) { showError(err); }
      };
      return;
    }
    const v = d || { name: '', gstin: '', state: '', address: '', phone: profile.phone || '', email: user.email };
    box.innerHTML = `<form class="form form-grid" data-bd novalidate>
      <div class="full flex between"><span class="small muted">${d ? '' : 'No billing details saved yet.'}</span><button class="btn small ghost" type="button" data-bd-doc>Fill from GST certificate / PAN…</button></div>
      <div class="field full"><label for="bd-name">Business or legal name</label><input id="bd-name" name="name" maxlength="200" required value="${esc(v.name)}" autocomplete="organization"></div>
      <div class="field"><label for="bd-gstin">GSTIN <span class="muted small">(if registered)</span></label><input id="bd-gstin" name="gstin" maxlength="15" value="${esc(v.gstin)}" style="text-transform:uppercase" pattern="[0-9]{2}[A-Za-z]{5}[0-9]{4}[A-Za-z][1-9A-Za-z][Zz][0-9A-Za-z]" title="15 characters, e.g. 19ABCDE1234F1Z5"></div>
      <div class="field"><label for="bd-state">State</label><select id="bd-state" name="state"><option value="">—</option>${STATES.map(([c, n]) => `<option value="${esc(n)}" ${n === v.state ? 'selected' : ''}>${esc(n)} (${c})</option>`).join('')}</select></div>
      <div class="field full"><label for="bd-address">Billing address</label><textarea id="bd-address" name="address" rows="2" maxlength="1000">${esc(v.address)}</textarea></div>
      ${pinHelperHTML('bd')}
      <div class="field"><label for="bd-email">Email for bills</label><input id="bd-email" name="email" type="email" maxlength="255" value="${esc(v.email)}"></div>
      <div class="field"><label for="bd-phone">Phone</label><input id="bd-phone" name="phone" maxlength="40" value="${esc(v.phone)}"></div>
      <label class="check full"><input type="checkbox" name="checked" ${d?.checked_at ? 'checked' : ''}> I checked these details against my GST certificate or PAN</label>
      <div class="full flex between"><span></span><span class="flex">${d ? '<button class="btn ghost" type="button" data-bd-cancel>Cancel</button>' : ''}<button class="btn" type="submit">Save billing details</button></span></div>
    </form>`;
    const f = $('[data-bd]', box);
    bindPinHelper(f, { state: () => $('[name="state"]', f), address: () => $('[name="address"]', f) });
    $('[data-bd-cancel]', box)?.addEventListener('click', () => draw(cur));
    $('[data-bd-doc]', box).onclick = async () => {
      const { fillFromDocument } = await import('./admin/partyfill.js');
      const got = await fillFromDocument({ title: 'Fill from your GST certificate or PAN', want: ['name', 'gstin', 'state', 'address'],
        intro: 'Choose a photo or scan of your GST registration certificate (or PAN card). It is read on this device; the photo is not uploaded.' });
      if (!got) return;
      for (const k of ['name', 'gstin', 'state', 'address']) if (got[k]) f.elements[k].value = got[k];
      f.elements.checked.checked = true;
      toast('Details filled in. Check them, then save.');
    };
    f.onsubmit = async (e) => {
      e.preventDefault(); if (!validate(f)) return;
      const btn = $('button[type=submit]', f); setBusy(btn, true, 'Saving…');
      const x = Object.fromEntries(new FormData(f).entries());
      try {
        cur = (await invoke('bills', { action: 'my_details_save', checked: !!x.checked,
          details: { name: x.name, gstin: (x.gstin || '').toUpperCase().replace(/\s+/g, ''), state: x.state, address: x.address, email: x.email, phone: x.phone } })).details;
        toast('Billing details saved. CRDC will use them on your bills.', 'success'); draw(cur);
      } catch (err) { showError(err); setBusy(btn, false); }
    };
  };
  draw(cur);
}

/* --------------------------------------------- bills made by CRDC staff -- */
async function billPage() {
  let b;
  try { b = (await invoke('bills', { action: 'get', id: qs('bill') })).bill; } catch { b = null; }
  if (!b) { layout('', 'Bill', empty('Bill not found.')); return; }
  document.title = `${b.supplier?.title || KIND_LABEL[b.kind]} ${b.number || ''} — CRDC`;
  const { getSetting } = await import('./database.js');
  const [site, sup] = await Promise.all([getSetting('site'), support()]);
  view().innerHTML = `<section class="invoice-page"><div class="invoice">${billHTML(b, { site, sup })}
    <div class="flex mt-2 no-print"><button class="btn" data-print>Print / save as PDF</button><a class="btn ghost" href="${url(profile && profile.role !== 'customer' ? 'admin/bills.html' : 'customer/dashboard.html')}">Back</a></div>
    <p class="small muted no-print">On a phone, choose “Save as PDF” as the printer.</p>
  </div></section>`;
  const { fitBillLayout } = await import('./billlayout.js');
  fitBillLayout(view()); paintBillQR(view());
}

/* ------------------------------------------------------------- invoice -- */
async function invoice() {
  if (qs('bill')) return billPage();
  const inv = must(await db.from('invoices').select('*').eq('id', qs('id')).maybeSingle());
  if (!inv) { layout('', 'Invoice', empty('Invoice not found.')); return; }
  const tax = inv.tax || {}; const gstOn = tax.mode && tax.mode !== 'none' && tax.gstin;
  const title = gstOn ? 'Tax invoice' : tax.registered ? 'Bill of supply' : 'Invoice';
  document.title = `${title} ${inv.number} — CRDC`;
  const bt = inv.billed_to || {}; const addr = bt.address || bt;
  const items = (inv.items || []).map((i) => ({ ...i, treatment_label: i.tax_ref?.label || '' }));
  const sum = items.reduce((n, i) => n + (i.amount_paise ?? i.price_paise ?? 0), 0);
  if (sum < inv.total_paise) items.push({ label: 'Shipping, packing & insurance', amount_paise: inv.total_paise - sum, hsn: items[0]?.hsn, gst_rate: items[0]?.gst_rate });
  const { getSetting } = await import('./database.js');
  const [site, sup] = await Promise.all([getSetting('site'), support()]);
  const doc = billDocHTML({
    seller: tax, site, sup, logo: url('assets/logo/crdc-seal-midnight.svg'), title, number: inv.number, date: inv.issued_at,
    billTo: { name: bt.name, address: typeof addr === 'string' ? addr : [addr.line1, addr.line2, addr.city, addr.postcode, addr.country].filter(Boolean).join(', '), state: (typeof addr === 'object' && addr.state) || bt.state || (gstOn ? tax.place_of_supply : ''), phone: bt.phone, email: bt.email },
    placeOfSupply: gstOn ? tax.place_of_supply || tax.state || '' : '', mode: gstOn ? tax.mode : 'none', homeState: tax.state || '',
    items, total: inv.total_paise, paidNote: `Paid in full online via Razorpay on ${fmtDate(inv.issued_at)}.`, calc: tax.calc || 'line',
    notes: [tax.declaration, ...new Set(items.filter((i) => i.tax_ref?.note && i.treatment !== 'unregistered').map((i) => i.tax_ref.note))].filter(Boolean).join('\n'),
  });
  view().innerHTML = `<section class="invoice-page"><div class="invoice">${doc}
    <div class="flex mt-2 no-print"><button class="btn" data-pdf>Download PDF</button><button class="btn ghost" data-print>Print</button><a class="btn ghost" href="${url('customer/dashboard.html')}">Back to account</a></div>
  </div></section>`;
  $('[data-pdf]').onclick = async (e) => {
    setBusy(e.target, true, 'Preparing…');
    try { downloadPdf(await invoke('invoice', { action: 'pdf', id: inv.id })); } catch (err) { showError(err); }
    setBusy(e.target, false);
  };
}

/** Save a PDF that the server sent as base64. */
function downloadPdf({ pdf, filename }) {
  const bytes = Uint8Array.from(atob(pdf), (c) => c.charCodeAt(0));
  const a = document.createElement('a');
  a.href = URL.createObjectURL(new Blob([bytes], { type: 'application/pdf' }));
  a.download = filename || 'invoice.pdf';
  document.body.appendChild(a); a.click(); a.remove();
  setTimeout(() => URL.revokeObjectURL(a.href), 4000);
}

/* ------------------------------------------------------------ MY STUDIO -- */
async function studioPage() {
  layout('customer-studio', 'MY STUDIO', '<p class="muted">Loading…</p>');
  if (!studioOk) {
    pane().innerHTML = `<div class="empty">MY STUDIO opens after CRDC approves your Student Collaboration request.<p class="mt-1 small" style="font-style:normal"><a href="${url('customer/collaborate.html')}">Collaborate with CRDC</a></p></div>`;
    return;
  }
  const { studio } = await import('./studio.js');
  await studio(pane(), { user, profile });
}

/* --------------------------------------------- job orders (students) -- */
async function reviewPage() {
  layout('customer-jobs', 'Review page', '<p class="muted">Loading…</p>');
  const m = await import('./workreview.js'); await m.reviewPage(pane());
}
async function jobsPage() {
  layout('customer-jobs', 'Job orders', '<p class="muted">Loading…</p>');
  if (!jobsN) { pane().innerHTML = `<div class="empty">No job orders. ${profile?.role !== 'customer' ? `Yours are in the <a href="${url('admin/jobs.html')}">administration</a>.` : 'When CRDC gives you work as a student, you will see it here.'}</div>`; return; }
  const { jobs } = await import('./jobs.js');
  await jobs(pane());
}

/* ------------------------------------------------ messages (students) -- */
async function messagesPage() {
  layout('customer-messages', 'Messages', '<p class="muted">Loading…</p>');
  if (!chatN) { pane().innerHTML = `<div class="empty">${profile?.role !== 'customer' ? `Your messages are in the <a href="${url('admin/messages.html')}">administration</a>.` : 'Messages open when you are a student collaborator of CRDC.'}</div>`; return; }
  const { messages } = await import('./messages.js');
  await messages(pane(), { admin: false, staff: false });
}

/* ------------------------------------------- collaboration requests -- */
const COLLAB = { artist: 'Artist Collaboration', student: 'Student Collaboration' };
const COLLAB_STATUS = { submitted: 'Under review', more_info: 'More information needed', approved: 'Approved', rejected: 'Not accepted', withdrawn: 'Withdrawn' };
async function collaboratePage() {
  layout('customer-collaborate', 'Collaborate with CRDC', '<p class="muted">Loading…</p>');
  const draw = async () => {
    let res; try { res = await invoke('collab-requests', { action: 'mine' }); } catch (err) { pane().innerHTML = ''; showError(err, pane()); return; }
    const open = (k) => res.requests.find((r) => r.kind === k && ['submitted', 'more_info'].includes(r.status));
    const staff = res.role !== 'customer';
    pane().innerHTML = `
      <p class="lead">Artists can ask to join CRDC as collaborators: your account becomes a collaborator account, with the same email and history. Students can ask to join CRDC’s student programme and MY STUDIO.</p>
      ${staff ? `<div class="notice">Your account is already a CRDC ${esc(res.staff_type || res.role)} account. <a href="${url('collaborator/login.html')}">Collaborator sign in</a></div>` : ''}
      ${!staff && !res.complete ? `<div class="notice"><strong>Please complete your profile first.</strong> A request needs your full name, date of birth, contact number, education and discipline. <a href="${url('customer/profile.html')}?complete=1&next=${encodeURIComponent(location.pathname)}">Complete my profile</a></div>` : ''}
      <h2 class="h3 mt-2">My requests</h2>
      ${res.requests.length ? res.requests.map((r) => `<div class="row-item collab-row"><div><strong>${esc(COLLAB[r.kind])}</strong> <span class="small muted">${esc(r.code)} · sent ${esc(fmtDate(r.created_at))}</span>
          <div class="small">${esc(COLLAB_STATUS[r.status] || r.status)}${r.reviewer_note ? ` · <em>CRDC: ${esc(r.reviewer_note)}</em>` : ''}</div></div>
        <div class="flex">${r.status === 'more_info' ? `<button class="chip" data-edit="${esc(r.id)}">Update request</button>` : ''}${['submitted', 'more_info'].includes(r.status) ? `<button class="chip" data-withdraw="${esc(r.id)}">Withdraw</button>` : ''}</div></div>`).join('')
        : empty('No requests yet.')}
      ${!staff && res.complete ? `<div class="flex mt-2">${['artist', 'student'].map((k) => open(k) ? '' : `<button class="btn ${k === 'student' ? 'ghost' : ''}" data-new="${k}">Request ${esc(COLLAB[k])}</button>`).join('')}</div>` : ''}
      <div data-collab-form></div>`;
    const form = (kind, r = null) => {
      const box = $('[data-collab-form]', pane());
      const links = r?.links?.length ? r.links : [{ label: '', url: '' }];
      box.innerHTML = `<form class="form form-grid mt-2" data-collab novalidate><h2 class="full h3">${esc(COLLAB[kind])}${r ? ` · ${esc(r.code)}` : ''}</h2>
        ${r?.reviewer_note ? `<div class="notice full"><strong>CRDC asked:</strong> ${esc(r.reviewer_note)}</div>` : ''}
        <div class="field full"><label for="c-st">${kind === 'artist' ? 'What would you like to create or research with CRDC?' : 'What would you like to learn or study at CRDC?'}</label>
          <textarea id="c-st" name="statement" rows="5" required minlength="30" maxlength="4000">${esc(r?.statement || '')}</textarea></div>
        <div class="field"><label for="c-di">Discipline or medium</label><input id="c-di" name="discipline" maxlength="160" value="${esc(r?.discipline || profile.discipline || '')}"></div>
        <div class="field"><label for="c-ex">${kind === 'artist' ? 'Experience, exhibitions or practice' : 'School, course or teacher'}</label><textarea id="c-ex" name="experience" rows="3" maxlength="4000">${esc(r?.experience || '')}</textarea></div>
        <fieldset class="full"><legend class="small">Links to your work (portfolio, website, social media)</legend>
          ${links.concat([{}, {}]).slice(0, 3).map((l, i) => `<div class="form-grid"><div class="field"><label for="c-ll${i}">Label</label><input id="c-ll${i}" name="ll${i}" maxlength="80" value="${esc(l.label || '')}"></div><div class="field"><label for="c-lu${i}">Link</label><input id="c-lu${i}" name="lu${i}" type="url" placeholder="https://" value="${esc(l.url || '')}"></div></div>`).join('')}</fieldset>
        ${r?.files?.length ? `<p class="small full">Already attached: ${r.files.map((f) => esc(f.name)).join(', ')}</p>` : ''}
        <label class="dropzone full"><input type="file" multiple hidden data-cfiles accept="image/*,application/pdf"><span>Pictures of your work or a CV (PDF) — drop files or <u>browse</u>, up to ${CONFIG.MAX_UPLOAD_MB} MB each.</span></label>
        <div class="full flex between"><button class="btn ghost" type="button" data-cancel>Cancel</button><button class="btn" type="submit">${r ? 'Send update' : 'Send request'}</button></div></form>`;
      const f = $('[data-collab]', box); const files = fileDrop($('[data-cfiles]', f));
      f.scrollIntoView({ block: 'start', behavior: 'smooth' });
      $('[data-cancel]', f).onclick = () => { box.innerHTML = ''; };
      f.onsubmit = async (e) => {
        e.preventDefault(); if (!validate(f)) return;
        const btn = $('button[type=submit]', f); setBusy(btn, true, 'Sending…');
        try {
          const up = await uploadFiles(files(), { folder: `${user.id}/collab` });
          const v = Object.fromEntries(new FormData(f).entries());
          await invoke('collab-requests', { action: 'submit', kind, id: r?.id, statement: v.statement, discipline: v.discipline, experience: v.experience,
            links: [0, 1, 2].map((i) => ({ label: v['ll' + i], url: v['lu' + i] })).filter((l) => l.url),
            files: [...(r?.files || []), ...up.map((u) => ({ path: u.path, name: u.name }))] });
          toast('Request sent. CRDC will reply by email.', 'success'); await draw();
        } catch (err) { showError(err); setBusy(btn, false); }
      };
    };
    pane().onclick = async (e) => {
      const n = e.target.closest('[data-new]'); const ed = e.target.closest('[data-edit]'); const w = e.target.closest('[data-withdraw]');
      if (n) form(n.dataset.new);
      if (ed) { const r = res.requests.find((x) => x.id === ed.dataset.edit); form(r.kind, r); }
      if (w && await confirmDialog('Withdraw this request?', 'You can send a new one later.')) {
        try { await invoke('collab-requests', { action: 'withdraw', id: w.dataset.withdraw }); toast('Request withdrawn.'); await draw(); } catch (err) { showError(err); }
      }
    };
  };
  await draw();
}

const PAGES = { 'customer-collaborate': collaboratePage, 'customer-studio': studioPage, 'customer-jobs': jobsPage, 'customer-review': reviewPage, 'customer-messages': messagesPage, 'customer-dashboard': dashboard, 'customer-bookings': bookings, 'customer-orders': orders, 'customer-requests': requests, 'customer-profile': profilePage, 'customer-invoice': invoice, 'customer-quotation': quotation };
// Print buttons (no inline handlers: the site's Content-Security-Policy forbids them)
document.addEventListener('click', (e) => { if (e.target.closest?.('[data-print]')) print(); });

export async function render(page) {
  if (!isConfigured()) {
    view().innerHTML = `<section class="portal-wrap is-ivory"><div class="wrap wrap-narrow"><h1>My CRDC</h1>${configNotice('Customer accounts — bookings, orders, quotations, invoices and documents —')}
      <p class="mt-2 muted">Once connected, this area shows your bookings (with reschedule and cancel), artwork orders with tracking, commission and material requests with quotations to review and accept, payment history, invoices, notifications and private documents.</p></div></section>`;
    return;
  }
  user = await requireUser();
  db = await supabase();
  profile = await currentProfile();
  tz = profile?.timezone || IST;   // CRDC works in India: IST unless the person chose another zone
  // MY STUDIO is listed only after CRDC approves a Student Collaboration request (the server checks again)
  studioOk = profile?.role === 'customer' ? await invoke('students', { action: 'access' }).then((r) => !!r.studio, () => false) : false;
  // Job orders are listed for students, and for anybody who was given one.
  jobsN = profile?.role === 'customer' ? await invoke('jobs', { action: 'count' }).then((r) => (r.takes_part ? r : null), () => null) : null;
  chatN = profile?.role === 'customer' ? await invoke('team-chat', { action: 'count' }).then((r) => (r.takes_part ? r : null), () => null) : null;   // students write to each other
  await PAGES[page]();
}
