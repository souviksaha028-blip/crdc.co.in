// FILE #912 · Server helper: Razorpay · see docs/FILE-MAP.md
// Razorpay REST helpers. The key secret never leaves the server.
import { env, HttpError } from './util.ts';

const API = 'https://api.razorpay.com/v1';
const auth = () => 'Basic ' + btoa(`${env('RAZORPAY_KEY_ID')}:${env('RAZORPAY_KEY_SECRET')}`);

async function call(path: string, init: RequestInit = {}) {
  const res = await fetch(API + path, { ...init, headers: { Authorization: auth(), 'Content-Type': 'application/json', ...(init.headers ?? {}) } });
  const body = await res.json().catch(() => ({}));
  if (!res.ok) throw new HttpError(502, `Payment gateway error: ${body?.error?.description ?? res.statusText}`);
  return body;
}

export const createOrder = (amount: number, currency: string, receipt: string, notes: Record<string, string>) =>
  call('/orders', { method: 'POST', body: JSON.stringify({ amount, currency, receipt: receipt.slice(0, 40), notes }) });

export const fetchPayment = (id: string) => call(`/payments/${encodeURIComponent(id)}`);

export const capturePayment = (id: string, amount: number, currency: string) =>
  call(`/payments/${encodeURIComponent(id)}/capture`, { method: 'POST', body: JSON.stringify({ amount, currency }) });

export const refundPayment = (id: string, amount?: number) =>
  call(`/payments/${encodeURIComponent(id)}/refund`, { method: 'POST', body: JSON.stringify(amount ? { amount } : {}) });

async function hmacHex(secret: string, message: string) {
  const key = await crypto.subtle.importKey('raw', new TextEncoder().encode(secret), { name: 'HMAC', hash: 'SHA-256' }, false, ['sign']);
  const sig = await crypto.subtle.sign('HMAC', key, new TextEncoder().encode(message));
  return [...new Uint8Array(sig)].map((b) => b.toString(16).padStart(2, '0')).join('');
}

/** Constant-time comparison of two hex strings */
function safeEqual(a: string, b: string) {
  if (a.length !== b.length) return false;
  let r = 0;
  for (let i = 0; i < a.length; i++) r |= a.charCodeAt(i) ^ b.charCodeAt(i);
  return r === 0;
}

export const verifyCheckoutSignature = async (orderId: string, paymentId: string, signature: string) =>
  safeEqual(await hmacHex(env('RAZORPAY_KEY_SECRET'), `${orderId}|${paymentId}`), signature ?? '');

export const verifyWebhookSignature = async (rawBody: string, signature: string) =>
  safeEqual(await hmacHex(env('RAZORPAY_WEBHOOK_SECRET'), rawBody), signature ?? '');
