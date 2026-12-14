// FILE #908 · Server: staff refunds · see docs/FILE-MAP.md
// POST /functions/v1/admin-refund  { payment_id, amount_paise? }
// Staff-initiated refunds (bookings, rejected approvals, cancelled orders).
import { handle, json, admin, requireUser, asUser, HttpError, rupees } from '../_shared/util.ts';
import { refundPayment } from '../_shared/razorpay.ts';
import { sendEmail } from '../_shared/email.ts';

Deno.serve(handle(async (req) => {
  const user = await requireUser(req);
  const { payment_id, amount_paise } = await req.json();
  const db = admin();
  const { data: p } = await db.from('payments').select('*').eq('id', payment_id).single();
  if (!p) throw new HttpError(404, 'Payment not found');
  const perm = p.purpose === 'order' ? 'shop' : p.purpose === 'booking' ? 'bookings' : p.purpose === 'course' ? 'education' : 'requests';
  const { data: ok } = await asUser(req).rpc('has_perm', { p: perm });
  if (ok !== true) throw new HttpError(403, 'You do not have permission to refund this payment');
  if (p.status !== 'paid' && p.status !== 'refund_pending') throw new HttpError(400, 'Only paid payments can be refunded');
  const amount = amount_paise ? Math.min(Number(amount_paise), p.amount_paise) : undefined;
  await refundPayment(p.razorpay_payment_id, amount);
  await db.from('payments').update({ status: 'refunded' }).eq('id', p.id);
  if (p.purpose === 'booking') await db.from('bookings').update({ payment_status: 'refunded' }).eq('id', p.ref_id);
  if (p.purpose === 'order') await db.from('orders').update({ status: 'refunded' }).eq('id', p.ref_id);
  await db.from('audit_log').insert({ actor: user.id, action: 'payment.refund', entity: p.purpose, entity_id: p.ref_id, detail: { amount: amount ?? p.amount_paise } });
  const { data: u } = await db.from('profiles').select('email').eq('id', p.user_id).single();
  if (u?.email) await sendEmail(u.email, 'Your refund has been issued', `<p>A refund of <strong>${rupees(amount ?? p.amount_paise)}</strong> has been issued to your original payment method. Banks usually take 5–7 working days to show it.</p>`);
  return json(req, { status: 'refunded' });
}));
