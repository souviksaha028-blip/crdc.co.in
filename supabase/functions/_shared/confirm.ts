// FILE #914 · Server helper: confirmation emails · see docs/FILE-MAP.md
// Sends the confirmation email for a paid payment exactly once, and performs an
// automatic refund when a late payment could not be honoured.
import type { SupabaseClient } from 'npm:@supabase/supabase-js@2.120.0';
import { sendEmail, adminEmail, rows, button, siteUrl } from './email.ts';
import { refundPayment } from './razorpay.ts';
import { rupees, istTime } from './util.ts';

export async function afterPayment(db: SupabaseClient, paymentId: string) {
  const { data: p } = await db.from('payments').select('*').eq('id', paymentId).single();
  if (!p || p.status !== 'paid') return null;
  const { data: inv } = await db.from('invoices').select('number').eq('payment_id', p.id).maybeSingle();
  const result: Record<string, unknown> = { status: 'paid', purpose: p.purpose, ref_id: p.ref_id, invoice: inv?.number ?? null };

  // Already emailed? (verify endpoint and webhook can both arrive)
  const { data: done } = await db.from('audit_log').select('id').eq('action', 'email.payment').eq('entity_id', p.id).maybeSingle();

  if (p.purpose === 'booking') {
    const { data: b } = await db.from('bookings').select('*').eq('id', p.ref_id).maybeSingle();
    if (!b) return result;
    result.booking = { code: b.code, status: b.status, starts_at: b.starts_at, service: b.service_title, payment_status: b.payment_status };
    if (b.payment_status === 'refund_pending') {
      // The slot was lost while paying: refund automatically and tell the customer.
      try {
        await refundPayment(p.razorpay_payment_id);
        await db.from('payments').update({ status: 'refunded' }).eq('id', p.id);
        await db.from('bookings').update({ payment_status: 'refunded' }).eq('id', b.id);
        result.status = 'refunded';
      } catch (e) { console.error('[crdc] automatic refund failed', e); result.status = 'refund_pending'; }
      if (!done) await sendEmail(b.customer_email, 'Your payment is being refunded',
        `<p>Dear ${b.customer_name},</p><p>Your payment arrived after the reserved time had been released, and the slot was booked by someone else. Your payment of <strong>${rupees(p.amount_paise)}</strong> is being refunded in full to the original payment method.</p>${button(siteUrl('booking.html'), 'Choose another time')}`);
    } else if (!done) {
      const when = istTime(b.starts_at);
      const local = b.customer_timezone && b.customer_timezone !== 'Asia/Kolkata' ? istTime(b.starts_at, b.customer_timezone) + ` (${b.customer_timezone})` : '';
      await sendEmail(b.customer_email, b.status === 'pending_approval' ? 'Booking received — awaiting approval' : 'Your consultation is confirmed',
        `<p>Dear ${b.customer_name},</p><p>${b.status === 'pending_approval' ? 'Thank you. Your booking and payment are received; CRDC will review and approve the session shortly.' : 'Thank you. Your consultation is confirmed.'}</p>` +
        rows([['Booking ID', b.code], ['Service', b.service_title], ['Date & time (IST)', when], ['Your local time', local], ['Mode', b.mode === 'online' ? 'Online (video link will be sent)' : 'In person'], ['Amount paid', rupees(p.amount_paise)], ['Invoice', inv?.number]]) +
        button(siteUrl('customer/bookings.html'), 'Manage booking'));
      if (adminEmail()) await sendEmail(adminEmail(), `New booking ${b.code}`, rows([['Service', b.service_title], ['When', when], ['Client', `${b.customer_name} <${b.customer_email}> ${b.customer_phone ?? ''}`], ['Mode', b.mode], ['Requirement', b.requirement], ['Status', b.status]]));
    }
  } else if (p.purpose === 'order') {
    const { data: o } = await db.from('orders').select('*').eq('id', p.ref_id).maybeSingle();
    if (!o) return result;
    result.order = { code: o.code, status: o.status };
    if (!done) {
      const { data: u } = await db.from('profiles').select('email, full_name').eq('id', p.user_id).maybeSingle();
      if (u?.email) {
      const list = (o.items as { title: string; price_paise: number }[]).map((i) => [i.title, rupees(i.price_paise)] as [string, string]);
      await sendEmail(u.email, `Order ${o.code} received`, `<p>Dear ${u.full_name ?? ''},</p><p>Thank you for acquiring work from CRDC. Your payment is confirmed; we will contact you about packing and shipping.</p>` +
        rows([['Order', o.code], ...list, ['Shipping', rupees(o.shipping_paise)], ['Total', rupees(o.total_paise)], ['Invoice', inv?.number]]) + button(siteUrl('customer/orders.html'), 'Track order'));
      if (adminEmail()) await sendEmail(adminEmail(), `New artwork order ${o.code}`, rows([['Buyer', u.email], ...list, ['Total', rupees(o.total_paise)]]));
      }
    }
  } else if (p.purpose === 'quote') {
    const { data: q } = await db.from('quotes').select('number, status, request_id, requests(name, email, code)').eq('id', p.ref_id).maybeSingle();
    if (!q) return result;
    result.quote = { number: q.number, status: q.status };
    // deno-lint-ignore no-explicit-any
    const r: any = q.requests;
    if (!done) {
      await sendEmail(r.email, `Payment received — ${q.number}`, `<p>Dear ${r.name},</p><p>Your ${p.part === 'deposit' ? 'deposit' : 'payment'} of <strong>${rupees(p.amount_paise)}</strong> for quotation ${q.number} is confirmed. Work on your project can now proceed.</p>` + button(siteUrl('customer/requests.html'), 'View project'));
      if (adminEmail()) await sendEmail(adminEmail(), `Quotation payment ${q.number}`, rows([['Client', r.email], ['Part', p.part], ['Amount', rupees(p.amount_paise)]]));
    }
  } else if (p.purpose === 'course') {
    const { data: reg } = await db.from('course_registrations').select('code, name, email, status, courses(title, schedule, starts_on)').eq('id', p.ref_id).maybeSingle();
    if (!reg) return result;
    result.registration = { code: reg.code, status: reg.status };
    // deno-lint-ignore no-explicit-any
    const c: any = reg.courses;
    if (!done) {
      await sendEmail(reg.email, `Registration confirmed — ${c.title}`, `<p>Dear ${reg.name},</p><p>Your place is confirmed.</p>` + rows([['Registration', reg.code], ['Course', c.title], ['Starts', c.starts_on], ['Schedule', c.schedule], ['Paid', rupees(p.amount_paise)]]));
      if (adminEmail()) await sendEmail(adminEmail(), `Course registration ${reg.code}`, rows([['Course', c.title], ['Student', `${reg.name} <${reg.email}>`]]));
    }
  }
  if (!done) await db.from('audit_log').insert({ actor: p.user_id, action: 'email.payment', entity: p.purpose, entity_id: p.id });
  return result;
}
