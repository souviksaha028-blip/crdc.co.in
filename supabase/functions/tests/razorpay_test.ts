// FILE #915 · Test · see docs/FILE-MAP.md
// Signature checks that protect every payment confirmation.
// Run: deno test --allow-env supabase/functions/tests/
import { assert, assertFalse } from 'jsr:@std/assert@1';
import { createHmac } from 'node:crypto';

Deno.env.set('RAZORPAY_KEY_ID', 'rzp_test_dummy');
Deno.env.set('RAZORPAY_KEY_SECRET', 'test_secret');
Deno.env.set('RAZORPAY_WEBHOOK_SECRET', 'webhook_secret');
const { verifyCheckoutSignature, verifyWebhookSignature } = await import('../_shared/razorpay.ts');

// Reference signatures computed independently, as Razorpay documents them.
const sign = (secret: string, msg: string) => createHmac('sha256', secret).update(msg).digest('hex');

Deno.test('checkout signature: valid order|payment pair is accepted', async () => {
  assert(await verifyCheckoutSignature('order_1', 'pay_1', sign('test_secret', 'order_1|pay_1')));
});

Deno.test('checkout signature: tampered or swapped values are rejected', async () => {
  const good = sign('test_secret', 'order_1|pay_1');
  assertFalse(await verifyCheckoutSignature('order_2', 'pay_1', good));
  assertFalse(await verifyCheckoutSignature('order_1', 'pay_2', good));
  assertFalse(await verifyCheckoutSignature('order_1', 'pay_1', sign('wrong_secret', 'order_1|pay_1')));
  assertFalse(await verifyCheckoutSignature('order_1', 'pay_1', ''));
  // deno-lint-ignore no-explicit-any
  assertFalse(await verifyCheckoutSignature('order_1', 'pay_1', undefined as any));
});

Deno.test('webhook signature: exact raw body is required', async () => {
  const body = JSON.stringify({ event: 'payment.captured', payload: { payment: { entity: { id: 'pay_1', order_id: 'order_1' } } } });
  assert(await verifyWebhookSignature(body, sign('webhook_secret', body)));
  assertFalse(await verifyWebhookSignature(body + ' ', sign('webhook_secret', body)));
  assertFalse(await verifyWebhookSignature(body, sign('test_secret', body)));
});
