// FILE #905 · Server: verify payment · see docs/FILE-MAP.md
// POST /functions/v1/payments-verify
// Verifies the Razorpay checkout signature AND re-fetches the payment from
// Razorpay before confirming anything. Only then is the booking/order paid.
import { handle, json, admin, requireUser, HttpError, must } from '../_shared/util.ts';
import { verifyCheckoutSignature, fetchPayment, capturePayment } from '../_shared/razorpay.ts';
import { afterPayment } from '../_shared/confirm.ts';

Deno.serve(handle(async (req) => {
  const user = await requireUser(req);
  const { razorpay_order_id: orderId, razorpay_payment_id: paymentId, razorpay_signature: signature } = await req.json();
  if (!orderId || !paymentId || !signature) throw new HttpError(400, 'Incomplete payment response');
  const db = admin();

  const { data: p } = await db.from('payments').select('*').eq('razorpay_order_id', orderId).maybeSingle();
  if (!p || p.user_id !== user.id) throw new HttpError(404, 'Payment not found');
  if (!(await verifyCheckoutSignature(orderId, paymentId, signature))) {
    await db.from('payments').update({ status: 'failed', raw: { reason: 'bad_signature', paymentId } }).eq('id', p.id);
    throw new HttpError(400, 'Payment could not be verified. If money was deducted, it will be refunded automatically by the bank or by CRDC.');
  }

  let rp = await fetchPayment(paymentId);
  if (rp.order_id !== orderId || Number(rp.amount) !== p.amount_paise || rp.currency !== p.currency) {
    throw new HttpError(400, 'Payment details do not match this order');
  }
  if (rp.status === 'authorized') rp = await capturePayment(paymentId, p.amount_paise, p.currency);
  if (rp.status !== 'captured') {
    return json(req, { status: 'pending', message: 'Your payment is still being processed by the bank. You will receive an email as soon as it is confirmed.' }, 202);
  }

  must(await db.rpc('finalize_payment', { p_order_id: orderId, p_payment_id: paymentId, p_method: rp.method ?? null }));
  await db.from('payments').update({ raw: rp }).eq('id', p.id);
  return json(req, await afterPayment(db, p.id));
}));
