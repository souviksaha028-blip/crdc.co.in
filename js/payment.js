// FILE #511 · Razorpay payment checkout · see docs/FILE-MAP.md
/* ==========================================================================
   CRDC — Payments (Razorpay Checkout)
   --------------------------------------------------------------------------
   1. payments-create (Edge Function) creates a server-priced hold and a
      Razorpay order. The browser never decides the amount.
   2. Razorpay Checkout collects the payment (UPI, cards, net banking, wallets).
   3. payments-verify checks the signature with the secret key on the server
      AND re-fetches the payment from Razorpay before anything is confirmed.
   Only the server's answer is ever shown as a success. If the bank is still
   processing, the result is "pending" — never "confirmed".
   ========================================================================== */
import { paymentsConfigured } from './config.js';
import { invoke } from './database.js';

let loader;
function loadCheckout() {
  loader ??= new Promise((resolve, reject) => {
    if (window.Razorpay) return resolve(window.Razorpay);
    const s = document.createElement('script');
    s.src = 'https://checkout.razorpay.com/v1/checkout.js';
    s.onload = () => resolve(window.Razorpay);
    s.onerror = () => { loader = null; reject(new Error('The payment window could not be loaded. Check your connection and try again.')); };
    document.head.appendChild(s);
  });
  return loader;
}

const wait = (ms) => new Promise((r) => setTimeout(r, ms));

/** Ask the server to verify; while the bank reports "pending", retry a few times. */
async function verify(response, onStatus) {
  let result;
  for (let i = 0; i < 6; i++) {
    result = await invoke('payments-verify', {
      razorpay_order_id: response.razorpay_order_id,
      razorpay_payment_id: response.razorpay_payment_id,
      razorpay_signature: response.razorpay_signature,
    });
    if (result?.status !== 'pending') return result;
    onStatus?.('Your bank is still confirming the payment…');
    await wait(4000);
  }
  return result; // still pending: caller shows "processing", never success
}

/**
 * Start a payment. body is the payments-create payload ({ purpose, ... }).
 * Resolves with the server-verified result:
 *   { status: 'paid' | 'pending' | 'refunded' | 'refund_pending' | <free status>, ... }
 * Rejects with err.cancelled = true if the customer closes the window.
 */
export async function pay(body, { onStatus } = {}) {
  if (!paymentsConfigured()) throw new Error('Online payment is not open yet, so nothing has been charged and no booking was made. Please try again soon, or contact us to book.');
  onStatus?.('Preparing secure payment…');
  const created = await invoke('payments-create', body);
  if (created.free) return created; // nothing to pay (e.g. free session awaiting approval)
  return openCheckout(created.checkout, (response) => verify(response, onStatus), { onStatus, extra: { created } });
}

/**
 * Open Razorpay Checkout for an order the server already created, then hand the
 * response to verifyFn (a server call). Also used by the client booking page
 * (js/pages/clientbooking.js), whose orders and checks go through booking-link.
 */
export async function openCheckout(c, verifyFn, { onStatus, extra = {} } = {}) {
  const Razorpay = await loadCheckout();

  return new Promise((resolve, reject) => {
    let settled = false;
    const rzp = new Razorpay({
      key: c.key, order_id: c.order_id, amount: c.amount, currency: c.currency,
      name: c.name, description: c.description, prefill: c.prefill,
      image: new URL('../assets/logo/crdc-mark-midnight.svg', import.meta.url).href,
      theme: { color: '#0d1530' },
      handler: async (response) => {
        settled = true;
        onStatus?.('Verifying your payment with CRDC…');
        try { resolve({ ...(await verifyFn(response)), ...extra }); }
        catch (err) { err.paymentId = response.razorpay_payment_id; reject(err); }
      },
      modal: {
        ondismiss: () => {
          if (settled) return;
          const e = new Error('Payment was not completed. Nothing has been charged; your selection is held for a few minutes if you want to try again.');
          e.cancelled = true; reject(e);
        },
      },
    });
    rzp.on('payment.failed', (r) => {
      // Razorpay lets the customer retry inside the window; we only record the message.
      onStatus?.(r?.error?.description ? `Payment failed: ${r.error.description}. You can try again in the payment window.` : 'Payment failed. You can try again.');
    });
    rzp.open();
  });
}
