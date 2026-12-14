// FILE #904 · Server: create payment · see docs/FILE-MAP.md
// POST /functions/v1/payments-create
// Creates a server-priced hold (booking, artwork order, quotation or course)
// and a matching Razorpay order. The browser never sets the amount.
import { handle, json, admin, requireUser, must, HttpError, env } from '../_shared/util.ts';
import { createOrder } from '../_shared/razorpay.ts';

const clean = (s: unknown, max = 500) => (typeof s === 'string' ? s.trim().slice(0, max) : '');

Deno.serve(handle(async (req) => {
  const user = await requireUser(req);
  const body = await req.json().catch(() => ({}));
  const db = admin();
  let amount = 0, currency = 'INR', refId = '', part: string | null = null, description = '', receipt = '';
  let result: Record<string, unknown> = {};

  // Attachments must live in the caller's own folder of the private bucket
  const attachments = (Array.isArray(body.attachments) ? body.attachments : [])
    .filter((a: { path?: string }) => typeof a?.path === 'string' && a.path.startsWith(user.id + '/')).slice(0, 10);

  // The Razorpay account is registered for visual-art educational consultancy
  // only. Artwork orders and commission quotations are NOT paid online: they
  // are handled as enquiries outside the payment gateway. Override with the
  // ONLINE_PAYMENT_PURPOSES secret (comma-separated) only if Razorpay approves
  // another line of business.
  const allowed = (env('ONLINE_PAYMENT_PURPOSES', false) || 'booking,course').split(',').map((s) => s.trim());
  if (!allowed.includes(String(body.purpose))) {
    throw new HttpError(403, body.purpose === 'order' || body.purpose === 'quote'
      ? 'Artworks and commissions are not paid online. Please send an enquiry and the studio will contact you.'
      : 'This payment type is not available online.');
  }

  switch (body.purpose) {
    case 'booking': {
      if (!body.service_id || !body.starts_at) throw new HttpError(400, 'Choose a service and a time');
      const b = must(await db.rpc('create_booking_hold', {
        p_user: user.id, p_service: body.service_id, p_start: body.starts_at, p_mode: body.mode === 'in_person' ? 'in_person' : 'online',
        p_name: clean(body.name, 200) || user.email, p_email: user.email, p_phone: clean(body.phone, 40),
        p_tz: clean(body.timezone, 64), p_requirement: clean(body.requirement, 5000), p_attachments: attachments,
      }));
      // deno-lint-ignore no-explicit-any
      const bk = b as any;
      if (bk.amount_paise === 0) return json(req, { status: bk.status, free: true, booking: { id: bk.id, code: bk.code, status: bk.status } });
      amount = bk.amount_paise; currency = bk.currency; refId = bk.id; receipt = bk.code;
      description = `${bk.service_title} · ${bk.code}`;
      result = { booking: { id: bk.id, code: bk.code, hold_expires_at: bk.hold_expires_at } };
      break;
    }
    case 'order': {
      const ids = Array.isArray(body.artwork_ids) ? body.artwork_ids.slice(0, 20) : [];
      const a = body.shipping_address ?? {};
      const address = { name: clean(a.name, 120), phone: clean(a.phone, 40), line1: clean(a.line1, 200), line2: clean(a.line2, 200), city: clean(a.city, 100), state: clean(a.state, 100), postcode: clean(a.postcode, 20), country: clean(a.country, 80) || 'India', email: user.email };
      if (!address.name || !address.line1 || !address.city || !address.postcode) throw new HttpError(400, 'Please complete the shipping address');
      // deno-lint-ignore no-explicit-any
      const o: any = must(await db.rpc('create_order_hold', { p_user: user.id, p_artworks: ids, p_address: address }));
      amount = o.total_paise; currency = o.currency; refId = o.id; receipt = o.code; description = `Artwork order ${o.code}`;
      result = { order: { id: o.id, code: o.code } };
      break;
    }
    case 'quote': {
      // deno-lint-ignore no-explicit-any
      const due: any = must(await db.rpc('quote_amount_due', { p_user: user.id, p_quote: body.quote_id }));
      const row = Array.isArray(due) ? due[0] : due;
      const q = must(await db.from('quotes').select('number, currency').eq('id', body.quote_id).single()) as { number: string; currency: string };
      amount = row.amount_paise; part = row.part; currency = q.currency; refId = body.quote_id; receipt = q.number;
      description = `Quotation ${q.number} — ${part}`;
      result = { quote: { id: body.quote_id, number: q.number, part } };
      break;
    }
    case 'course': {
      // deno-lint-ignore no-explicit-any
      const r: any = must(await db.rpc('create_course_hold', { p_user: user.id, p_course: body.course_id, p_name: clean(body.name, 200) || user.email, p_email: user.email, p_phone: clean(body.phone, 40) }));
      if (r.status !== 'pending_payment') return json(req, { status: r.status, free: true, registration: { id: r.id, code: r.code, status: r.status } });
      amount = r.amount_paise; refId = r.id; receipt = r.code; description = `Course registration ${r.code}`;
      result = { registration: { id: r.id, code: r.code } };
      break;
    }
    default: throw new HttpError(400, 'Unknown payment purpose');
  }

  if (!(amount > 0)) throw new HttpError(400, 'Nothing to pay');
  let order;
  try {
    order = await createOrder(amount, currency, receipt, { purpose: body.purpose, ref_id: refId, user_id: user.id });
  } catch (e) {
    // Release the hold so the slot / artwork is not blocked by a gateway failure
    if (body.purpose === 'booking') await db.from('bookings').update({ status: 'expired' }).eq('id', refId);
    if (body.purpose === 'order') {
      await db.from('orders').update({ status: 'expired' }).eq('id', refId);
      await db.from('artworks').update({ availability: 'available', reserved_until: null }).in('id', body.artwork_ids ?? []);
    }
    throw e;
  }
  must(await db.from('payments').insert({ user_id: user.id, purpose: body.purpose, ref_id: refId, part, amount_paise: amount, currency, razorpay_order_id: order.id }));

  return json(req, {
    ...result,
    status: 'awaiting_payment',
    checkout: { key: env('RAZORPAY_KEY_ID'), order_id: order.id, amount, currency, name: 'CRDC', description, prefill: { email: user.email, name: clean(body.name, 200), contact: clean(body.phone, 40) } },
  });
}));
