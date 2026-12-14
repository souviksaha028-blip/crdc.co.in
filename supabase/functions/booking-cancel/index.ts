// FILE #907 · Server: cancel booking (+refund) · see docs/FILE-MAP.md
// POST /functions/v1/booking-cancel  { booking_id, reason }
// Cancels through the database policy (as the user), then refunds if the
// studio has enabled automatic refunds; otherwise flags it for the admin.
import { handle, json, admin, asUser, requireUser, must, rupees, istTime } from '../_shared/util.ts';
import { refundPayment } from '../_shared/razorpay.ts';
import { sendEmail, adminEmail, rows } from '../_shared/email.ts';

Deno.serve(handle(async (req) => {
  await requireUser(req);
  const { booking_id, reason } = await req.json();
  // deno-lint-ignore no-explicit-any
  const b: any = must(await asUser(req).rpc('cancel_booking', { p_booking: booking_id, p_reason: String(reason ?? '').slice(0, 1000) }));
  const db = admin();
  let refund = 'none';
  if (b.payment_status === 'refund_pending') {
    const { data: cfg } = await db.from('booking_settings').select('auto_refund').eq('id', 1).single();
    const { data: p } = await db.from('payments').select('*').eq('purpose', 'booking').eq('ref_id', b.id).eq('status', 'paid').maybeSingle();
    if (cfg?.auto_refund && p) {
      await refundPayment(p.razorpay_payment_id);
      await db.from('payments').update({ status: 'refunded' }).eq('id', p.id);
      await db.from('bookings').update({ payment_status: 'refunded' }).eq('id', b.id);
      refund = 'refunded';
    } else refund = 'pending';
  }
  await sendEmail(b.customer_email, `Booking ${b.code} cancelled`, `<p>Dear ${b.customer_name},</p><p>Your booking has been cancelled.</p>` +
    rows([['Booking', b.code], ['Service', b.service_title], ['Was scheduled', istTime(b.starts_at)], ['Refund', refund === 'refunded' ? `${rupees(b.amount_paise)} refunded to your original payment method` : refund === 'pending' ? 'Your refund will be processed by CRDC within 5–7 working days' : 'No payment was taken']]));
  if (adminEmail()) await sendEmail(adminEmail(), `Booking cancelled ${b.code}`, rows([['Client', b.customer_email], ['When', istTime(b.starts_at)], ['Reason', b.cancel_reason], ['Refund', refund]]));
  return json(req, { booking: { id: b.id, code: b.code, status: b.status }, refund });
}));
