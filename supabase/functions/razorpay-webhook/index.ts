// FILE #906 · Server: Razorpay webhook · see docs/FILE-MAP.md
// POST /functions/v1/razorpay-webhook   (deploy with --no-verify-jwt)
// Razorpay calls this for payment.captured / order.paid / payment.failed.
// It makes confirmation reliable even if the customer closes the browser.
import { admin } from '../_shared/util.ts';
import { verifyWebhookSignature } from '../_shared/razorpay.ts';
import { afterPayment } from '../_shared/confirm.ts';

Deno.serve(async (req) => {
  if (req.method !== 'POST') return new Response('Method not allowed', { status: 405 });
  const raw = await req.text();
  if (!(await verifyWebhookSignature(raw, req.headers.get('x-razorpay-signature') ?? ''))) {
    return new Response('Invalid signature', { status: 401 });
  }
  const event = JSON.parse(raw);
  const pay = event?.payload?.payment?.entity;
  const db = admin();
  try {
    if ((event.event === 'payment.captured' || event.event === 'order.paid') && pay?.order_id) {
      const { data: p } = await db.from('payments').select('id, amount_paise').eq('razorpay_order_id', pay.order_id).maybeSingle();
      if (!p) return new Response('Unknown order', { status: 200 });
      if (Number(pay.amount) !== p.amount_paise) { console.error('[crdc] webhook amount mismatch', pay.order_id); return new Response('Amount mismatch', { status: 200 }); }
      const { error } = await db.rpc('finalize_payment', { p_order_id: pay.order_id, p_payment_id: pay.id, p_method: pay.method ?? null });
      if (error) throw error;
      await afterPayment(db, p.id);
    } else if (event.event === 'payment.failed' && pay?.order_id) {
      await db.from('payments').update({ status: 'failed', raw: pay }).eq('razorpay_order_id', pay.order_id).eq('status', 'created');
    } else if (event.event === 'refund.processed' && event?.payload?.refund?.entity?.payment_id) {
      await db.from('payments').update({ status: 'refunded' }).eq('razorpay_payment_id', event.payload.refund.entity.payment_id);
    }
    return new Response('ok', { status: 200 });
  } catch (e) {
    console.error('[crdc] webhook error', e);
    return new Response('error', { status: 500 }); // Razorpay retries on 5xx
  }
});
