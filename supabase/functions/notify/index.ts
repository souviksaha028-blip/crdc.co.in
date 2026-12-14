// FILE #909 · Server: email notifications · see docs/FILE-MAP.md
// POST /functions/v1/notify  { type, id }
// Email notifications that are not tied to a payment:
//   request             – a form was submitted (anyone; only once, only when fresh)
//   quote               – staff sends a quotation to a client
//   booking_update      – staff approved/rejected a booking or added a meeting link
//   booking_rescheduled – customer rescheduled their own booking
//   order_update        – staff updated an order's shipping/tracking
import { handle, json, admin, requireUser, requirePerm, HttpError, rupees, istTime, esc } from '../_shared/util.ts';
import { sendEmail, adminEmail, rows, button, siteUrl } from '../_shared/email.ts';

const KIND: Record<string, string> = { commission: 'commission request', material: 'custom material request', collaboration: 'collaboration application', research_submission: 'research submission', fellowship: 'fellowship application', enquiry: 'enquiry', artwork_enquiry: 'artwork enquiry', interview: 'interview request' };

Deno.serve(handle(async (req) => {
  const { type, id } = await req.json();
  const db = admin();

  if (type === 'request') {
    const { data: r } = await db.from('requests').select('*').eq('id', id).single();
    if (!r) throw new HttpError(404, 'Not found');
    if (r.data?.notified || Date.now() - new Date(r.created_at).getTime() > 15 * 60 * 1000) return json(req, { skipped: true });
    await db.from('requests').update({ data: { ...r.data, notified: true } }).eq('id', r.id);
    const label = KIND[r.kind] ?? 'request';
    await sendEmail(r.email, `We received your ${label} — ${r.code}`, `<p>Dear ${esc(r.name)},</p><p>Thank you for writing to CRDC. Your ${label} has been received and will be reviewed carefully. We usually reply within a few working days.</p>` +
      rows([['Reference', r.code], ['Subject', r.subject]]) + `<p>To follow its progress and receive quotations, create an account or sign in with this email address.</p>` + button(siteUrl('customer/login.html'), 'Your CRDC account'));
    if (adminEmail()) {
      const detail = Object.entries(r.data ?? {}).filter(([k]) => k !== 'notified').map(([k, v]) => [k.replace(/_/g, ' '), Array.isArray(v) ? v.join(', ') : String(v)] as [string, string]);
      await sendEmail(adminEmail(), `New ${label}: ${r.code}`, rows([['From', `${r.name} <${r.email}> ${r.phone ?? ''}`], ['Subject', r.subject], ...detail, ['Attachments', String((r.attachments ?? []).length)]]) + button(siteUrl('admin/requests.html'), 'Open in dashboard'));
    }
    return json(req, { ok: true });
  }

  if (type === 'quote') {
    await requirePerm(req, 'requests');
    const { data: q } = await db.from('quotes').select('*, requests(name, email, code, kind)').eq('id', id).single();
    if (!q) throw new HttpError(404, 'Not found');
    if (q.status === 'draft') await db.from('quotes').update({ status: 'sent' }).eq('id', q.id);
    // deno-lint-ignore no-explicit-any
    const r: any = q.requests;
    const items = (q.items ?? []).map((i: { label: string; amount_paise: number }) => [i.label, rupees(i.amount_paise, q.currency)] as [string, string]);
    await sendEmail(r.email, `Your quotation from CRDC — ${q.number}`, `<p>Dear ${esc(r.name)},</p>${q.message ? `<p>${esc(q.message)}</p>` : ''}` +
      rows([['Quotation', q.number], ['For', r.code], ...items, ['Discount', q.discount_paise ? rupees(q.discount_paise, q.currency) : ''], ['Total', rupees(q.total_paise, q.currency)], ['Deposit to begin', q.deposit_paise ? rupees(q.deposit_paise, q.currency) : 'Full payment'], ['Valid until', q.valid_until]]) +
      `<p>Sign in with this email address to review and accept the quotation. The payment details will then appear in your account.</p>` + button(siteUrl('customer/requests.html'), 'Review & accept'));
    if (q.user_id) await db.from('notifications').insert({ user_id: q.user_id, title: 'New quotation', body: `${q.number} · ${rupees(q.total_paise, q.currency)}`, link: 'customer/requests.html' });
    return json(req, { ok: true });
  }

  if (type === 'booking_update') {
    await requirePerm(req, 'bookings');
    const { data: b } = await db.from('bookings').select('*').eq('id', id).single();
    const msg = b.status === 'confirmed' ? 'Your session is confirmed.' : b.status === 'rejected' ? 'Unfortunately CRDC cannot take this session. Your payment will be refunded in full.' : b.status === 'completed' ? 'Thank you for your session with CRDC.' : `Your booking status is now: ${b.status.replace('_', ' ')}.`;
    await sendEmail(b.customer_email, `Booking ${b.code} — update`, `<p>Dear ${esc(b.customer_name)},</p><p>${msg}</p>` + rows([['Service', b.service_title], ['When (IST)', istTime(b.starts_at)], ['Meeting link', b.meeting_link]]) + button(siteUrl('customer/bookings.html'), 'View booking'));
    await db.from('notifications').insert({ user_id: b.user_id, title: 'Booking update', body: `${b.code}: ${b.status}`, link: 'customer/bookings.html' });
    return json(req, { ok: true });
  }

  if (type === 'booking_rescheduled') {
    const user = await requireUser(req);
    const { data: b } = await db.from('bookings').select('*').eq('id', id).single();
    if (!b || b.user_id !== user.id || !b.rescheduled_from) throw new HttpError(404, 'Not found');
    await sendEmail(b.customer_email, `Booking ${b.code} rescheduled`, rows([['Service', b.service_title], ['New time (IST)', istTime(b.starts_at)], ['Previous time', istTime(b.rescheduled_from)]]));
    if (adminEmail()) await sendEmail(adminEmail(), `Rescheduled ${b.code}`, rows([['Client', b.customer_email], ['New time', istTime(b.starts_at)], ['Previous', istTime(b.rescheduled_from)]]));
    return json(req, { ok: true });
  }

  if (type === 'order_update') {
    await requirePerm(req, 'shop');
    const { data: o } = await db.from('orders').select('*').eq('id', id).single();
    const { data: u } = await db.from('profiles').select('email').eq('id', o.user_id).maybeSingle();
    const t = o.tracking ?? {};
    if (u?.email) await sendEmail(u.email, `Order ${o.code} — ${o.status}`, rows([['Order', o.code], ['Status', o.status], ['Carrier', t.carrier], ['Tracking number', t.number], ['Tracking link', t.url]]) + button(siteUrl('customer/orders.html'), 'Track order'));
    await db.from('notifications').insert({ user_id: o.user_id, title: 'Order update', body: `${o.code}: ${o.status}`, link: 'customer/orders.html' });
    return json(req, { ok: true });
  }

  throw new HttpError(400, 'Unknown notification type');
}));
