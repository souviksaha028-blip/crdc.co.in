// FILE #913 · Server helper: email (Resend) — email wording · see docs/FILE-MAP.md
// Transactional email through Resend (https://resend.com). If RESEND_API_KEY is
// not set, emails are skipped and logged — bookings and payments still work.
import { esc } from './util.ts';

export async function sendEmail(to: string | string[], subject: string, html: string) {
  const key = Deno.env.get('RESEND_API_KEY');
  const from = Deno.env.get('EMAIL_FROM') ?? 'CRDC <no-reply@crdc.co.in>';
  if (!key) { console.warn('[crdc] RESEND_API_KEY not set; email skipped:', subject); return { skipped: true }; }
  const res = await fetch('https://api.resend.com/emails', {
    method: 'POST',
    headers: { Authorization: `Bearer ${key}`, 'Content-Type': 'application/json' },
    body: JSON.stringify({ from, to, subject, html: layout(subject, html), reply_to: Deno.env.get('ADMIN_EMAIL') || undefined }),
  });
  if (!res.ok) console.error('[crdc] email failed', res.status, await res.text());
  return { ok: res.ok };
}

export const adminEmail = () => Deno.env.get('ADMIN_EMAIL') ?? '';
export const siteUrl = (path = '') => (Deno.env.get('SITE_URL') ?? '').replace(/\/$/, '') + '/' + path.replace(/^\//, '');

export const rows = (pairs: [string, unknown][]) =>
  `<table style="width:100%;border-collapse:collapse;margin:18px 0">${pairs.filter(([, v]) => v !== undefined && v !== null && v !== '')
    .map(([k, v]) => `<tr><td style="padding:8px 0;border-bottom:1px solid #e3dccd;color:#6b6457;font-size:12px;letter-spacing:.12em;text-transform:uppercase;width:38%">${esc(k)}</td><td style="padding:8px 0;border-bottom:1px solid #e3dccd">${esc(v)}</td></tr>`).join('')}</table>`;

export const button = (href: string, label: string) =>
  `<p style="margin:26px 0"><a href="${esc(href)}" style="background:#0d1530;color:#f1ebdf;padding:13px 22px;text-decoration:none;font-size:12px;letter-spacing:.16em;text-transform:uppercase">${esc(label)}</a></p>`;

function layout(title: string, body: string) {
  return `<!doctype html><html><body style="margin:0;background:#f1ebdf;font-family:Georgia,serif;color:#1b1d26">
  <div style="max-width:600px;margin:0 auto;padding:32px 24px">
    <div style="border-top:6px solid #0d1530;padding-top:18px;font-size:28px;letter-spacing:.06em">CRDC</div>
    <div style="font-size:11px;letter-spacing:.22em;text-transform:uppercase;color:#6b6457;margin-bottom:28px">Art · Material Research · Conservation · Learning</div>
    <h1 style="font-weight:400;font-size:26px;margin:0 0 16px">${esc(title)}</h1>
    <div style="font-family:Arial,sans-serif;font-size:15px;line-height:1.65">${body}</div>
    <p style="margin-top:40px;font-size:12px;color:#6b6457;font-family:Arial,sans-serif">This is an automated message from CRDC. Reply to this email if you need help.</p>
  </div></body></html>`;
}
