// FILE #740 · Payment links: create, send and track private Razorpay payment links, approve paid requests · see docs/FILE-MAP.md
/* CRDC Admin — Payment links (master plan section 5)
   Staff prepare a link for a consultancy or teaching quotation, an artwork commission, a custom
   material order or any other service: client details, what it is for and the amount. CRDC emails
   the private link; the client pays through Razorpay on pages/pay/pay.html, and the payment counts
   only once the server has verified it with Razorpay. The client then gets a confirmation and the
   invoice, the administrator is told, and the paid request waits here for approval.
   Custom bookings keep their own links (Bookings → Create custom booking) and are listed here too.
   Every step is checked again on the server (functions/v1/paylinks, permission "Payment Links"). */
import { esc, money, fmtDateTime, statusBadge, toast, showError, confirmDialog } from '../components.js';
import { invoke } from '../database.js';
import { area, setActions } from './shell.js';
import { panel, formHTML, readForm } from './ui.js';

const TZ = 'Asia/Kolkata';
const when = (v) => (v ? `${fmtDateTime(v, TZ)}` : '—');
let data = { links: [], counts: {}, kinds: {}, can: {} };
let tab = 'awaiting';

const APPROVAL = { awaiting: ['Awaiting approval', 'warn'], approved: ['Approved', 'ok'], rejected: ['Rejected', 'sold'] };
const approvalBadge = (a) => (a && APPROVAL[a] ? `<span class="badge ${APPROVAL[a][1]}">${esc(APPROVAL[a][0])}</span>` : '<span class="muted">—</span>');

async function load() { data = await invoke('paylinks', { action: 'list' }); }

export async function render() {
  try { await load(); } catch (e) { area().innerHTML = ''; showError(e); return; }
  if (!data.counts.awaiting && tab === 'awaiting') tab = 'pending';
  setActions(data.can.create ? '<button type="button" class="btn small" data-new>New payment link</button>' : '');
  document.querySelector('[data-new]')?.addEventListener('click', create);
  draw();
}

function draw() {
  const all = data.links || [];
  const c = data.counts || {};
  const tabs = [['awaiting', 'Awaiting approval', c.awaiting || 0], ['pending', 'Pending', c.pending || 0], ['paid', 'Paid', c.paid || 0],
    ['expired', 'Expired', c.expired || 0], ['cancelled', 'Cancelled', c.cancelled || 0], ['all', 'All', all.length]];
  const list = tab === 'all' ? all : tab === 'awaiting' ? all.filter((l) => l.approval === 'awaiting') : all.filter((l) => l.status === tab);
  area().innerHTML = `<p class="small muted">Private payment links for quotations, commissions, custom material orders and other services. A payment counts only once CRDC’s server has verified it with Razorpay; the client is then emailed a confirmation and the invoice, and the request waits for approval here.</p>
    <div class="tabs mt-1" role="tablist">${tabs.map(([k, l, n]) => `<button type="button" role="tab" class="chip ${k === tab ? 'is-active' : ''}" aria-selected="${k === tab}" data-tab="${k}">${esc(l)} <span class="muted">${n}</span></button>`).join('')}</div>
    <div class="table-wrap mt-1"><table class="data"><thead><tr><th>Link</th><th>For</th><th>Client</th><th>Amount</th><th>Status</th><th>Payment</th><th>Approval</th><th></th></tr></thead><tbody>
    ${list.map((l) => `<tr>
      <td><strong>${esc(l.code)}</strong><div class="small muted">Created ${esc(when(l.created_at))}</div></td>
      <td>${esc(l.title || '')}<div class="small muted">${esc(l.kind_label || '')}</div></td>
      <td>${esc(l.customer_name || '')}<div class="small muted">${esc(l.customer_email || '')}</div></td>
      <td class="nw">${money(l.amount_paise, l.currency)}${l.source === 'custom_booking' && l.paid_paise ? `<div class="small muted">paid ${money(l.paid_paise, l.currency)}</div>` : ''}</td>
      <td>${statusBadge(l.status)}${l.status === 'pending' && l.expires_at ? `<div class="small muted">until ${esc(when(l.expires_at))}</div>` : ''}</td>
      <td>${l.payment?.reference ? `<span class="mono small">${esc(l.payment.reference)}</span>` : ''}${l.paid_at ? `<div class="small muted">${esc(when(l.paid_at))}</div>` : (l.payment ? '' : '<span class="muted">—</span>')}</td>
      <td>${approvalBadge(l.approval)}</td>
      <td class="nw">${l.source === 'custom_booking' ? `<a class="btn small ghost" href="custom-booking.html?id=${esc(l.id)}">Open booking</a>` : `<button type="button" class="btn small ghost" data-open="${esc(l.id)}">Details</button>`}</td></tr>`).join('')
      || `<tr><td colspan="8" class="muted">${tab === 'awaiting' ? 'Nothing is waiting for approval.' : 'No payment links here.'}</td></tr>`}
    </tbody></table></div>`;
  area().querySelectorAll('[data-tab]').forEach((t) => { t.onclick = () => { tab = t.dataset.tab; draw(); }; });
  area().querySelectorAll('[data-open]').forEach((x) => { x.onclick = () => details(all.find((l) => l.id === x.dataset.open)); });
}

const FIELDS = () => [
  { section: 'Client' },
  { key: 'customer_name', label: 'Client name', required: true },
  { key: 'customer_email', label: 'Client email', type: 'email', required: true, hint: 'The link is emailed here. If this email has a CRDC account, the payment also shows in that account.' },
  { key: 'customer_phone', label: 'Phone (optional)' },
  { section: 'Payment' },
  { key: 'kind', label: 'What is it for?', type: 'select', required: true, options: Object.entries(data.kinds || {}).filter(([k]) => k !== 'quote') },
  { key: 'title', label: 'Title the client sees', required: true, full: true, placeholder: 'e.g. Commission: portrait in oil, 60 × 90 cm — advance' },
  { key: 'description', label: 'Description (optional)', type: 'textarea', full: true, rows: 3 },
  { key: 'amount_paise', label: 'Amount', type: 'money', required: true },
  { key: 'expires_at', label: 'Link valid until', type: 'date', hint: 'Leave empty for 14 days. At most 180 days.' },
  { key: 'tax', type: 'tax', codeKey: 'hsn', hint: 'The amount includes this GST. The invoice made after payment uses it. Leave “Not classified yet” and the invoice is flagged for an administrator to check.' },
  { section: 'Email' },
  { key: 'send', label: 'Email the link to the client now', type: 'checkbox' },
  { key: 'message', label: 'Message in the email (optional)', type: 'textarea', full: true, rows: 3 },
];

function create() {
  const fields = FIELDS();
  panel({
    title: 'New payment link', saveLabel: 'Create link',
    body: formHTML(fields, { kind: 'commission', send: true }),
    onSave: async (d) => {
      const v = readForm(d.querySelector('[data-scope]'), fields);
      const r = await invoke('paylinks', { action: 'create', ...v, currency: 'INR' });
      toast(r.sent ? `Link ${r.link.code} created and emailed to the client.` : `Link ${r.link.code} created.`, 'success');
      await load(); tab = 'pending'; draw();
      details(r.link);
    },
  });
}

function details(l) {
  if (!l) return;
  const can = data.can || {};
  const rows = [
    ['Reference', esc(l.code)], ['For', `${esc(l.title)}<div class="small muted">${esc(l.kind_label || '')}</div>`],
    ['Client', `${esc(l.customer_name)} · ${esc(l.customer_email)}${l.customer_phone ? ` · ${esc(l.customer_phone)}` : ''}${l.has_account ? ' <span class="badge info">has account</span>' : ''}`],
    ['Amount', money(l.amount_paise, l.currency)], ['Status', statusBadge(l.status)], ['Created', esc(when(l.created_at))],
    ['Valid until', esc(when(l.expires_at))], ['Emailed', esc(when(l.sent_at))], ['Opened by the client', esc(when(l.viewed_at))],
    ['Paid', esc(when(l.paid_at))], ['Payment reference', l.payment?.reference ? `<span class="mono">${esc(l.payment.reference)}</span>${l.payment.method ? ` · ${esc(l.payment.method)}` : ''}${l.payment.status !== 'paid' ? ` · ${statusBadge(l.payment.status)}` : ''}` : '—'],
    ['Invoice', l.invoice ? `${esc(l.invoice.number)} <button type="button" class="btn small ghost" data-pdf="${esc(l.invoice.id)}">Download PDF</button>` : '—'],
    ['Approval', approvalBadge(l.approval) + (l.approval_note ? `<div class="small">${esc(l.approval_note)}</div>` : '')],
    ...(l.quote ? [['Quotation', `${esc(l.quote.number)} · request ${esc(l.quote.request_code)}`]] : []),
  ];
  const btn = (attr, label, cls = 'ghost') => `<button type="button" class="btn small ${cls}" ${attr}>${esc(label)}</button>`;
  const acts = [];
  if (l.status === 'pending' && can.send) acts.push(btn('data-copy', 'Copy link'), btn('data-send', l.sent_at ? 'Resend email' : 'Send email', ''), btn('data-extend', 'Change expiry'), btn('data-cancel', 'Cancel link'));
  if (l.status === 'expired' && can.send) acts.push(btn('data-extend', 'Reopen with a new date'));
  if (l.approval === 'awaiting' && can.approve) acts.push(btn('data-approve', 'Approve', ''), btn('data-reject', 'Reject'));
  if (can.refund && l.payment && ['paid', 'refund_pending'].includes(l.payment.status) && (l.approval === 'rejected' || l.status === 'paid')) acts.push(btn(`data-refund="${esc(l.payment.id)}"`, 'Refund payment'));
  const d = panel({
    title: `Payment link ${l.code}`,
    body: `<dl class="specs small">${rows.map(([k, v]) => `<dt>${esc(k)}</dt><dd>${v}</dd>`).join('')}</dl>
      ${l.description ? `<p class="small mt-1">${esc(l.description).replace(/\n/g, '<br>')}</p>` : ''}
      ${l.online === false && ['pending', 'expired'].includes(l.status) ? '<p class="notice small mt-1">This link cannot be paid online yet: the Razorpay account is set up for educational consultancy. To accept online payment for this kind of service, the administrator adds it to “online_payment_purposes” in the server’s config.php (\'link\' for commissions, materials and other services; \'quote\' for quotations) once Razorpay has approved it. The client sees “contact CRDC to pay”.</p>' : ''}
      ${l.link ? `<div class="field mt-1"><label>Private link (send only to this client)</label><input readonly value="${esc(l.link)}" data-link-input></div>` : ''}
      <div class="flex mt-1">${acts.join('')}</div>
      <div class="mt-1" data-extra></div>`,
  });
  const refresh = async (r, msg) => { if (msg) toast(msg, 'success'); await load(); draw(); d.close(); d.remove(); if (r?.link) details(data.links.find((x) => x.id === r.link.id) || r.link); };
  const extra = d.querySelector('[data-extra]');
  d.querySelector('[data-copy]')?.addEventListener('click', async () => { try { await navigator.clipboard.writeText(l.link); toast('Link copied.', 'success'); } catch { d.querySelector('[data-link-input]').select(); } });
  d.querySelector('[data-send]')?.addEventListener('click', () => {
    extra.innerHTML = `<div class="field"><label for="pl-msg">Message in the email (optional)</label><textarea id="pl-msg" rows="3" maxlength="2000"></textarea></div><button type="button" class="btn small" data-go>Send to ${esc(l.customer_email)}</button>`;
    extra.querySelector('[data-go]').onclick = async (e) => { e.target.disabled = true; try { await refresh(await invoke('paylinks', { action: 'send', id: l.id, message: extra.querySelector('#pl-msg').value }), 'Email sent.'); } catch (err) { showError(err); e.target.disabled = false; } };
  });
  d.querySelector('[data-extend]')?.addEventListener('click', () => {
    extra.innerHTML = `<div class="field"><label for="pl-exp">Valid until</label><input id="pl-exp" type="date"></div><button type="button" class="btn small" data-go>Save date</button>`;
    extra.querySelector('[data-go]').onclick = async () => { try { await refresh(await invoke('paylinks', { action: 'extend', id: l.id, expires_at: extra.querySelector('#pl-exp').value }), 'Expiry updated.'); } catch (err) { showError(err); } };
  });
  d.querySelector('[data-cancel]')?.addEventListener('click', async () => {
    if (!(await confirmDialog('Cancel this payment link?', 'The client will no longer be able to pay with it.', 'Cancel link'))) return;
    try { await refresh(await invoke('paylinks', { action: 'cancel', id: l.id }), 'Link cancelled.'); } catch (err) { showError(err); }
  });
  const decide = (decision) => {
    extra.innerHTML = `<div class="field"><label for="pl-note">${decision === 'approved' ? 'Note for the client (optional)' : 'Reason for the client *'}</label><textarea id="pl-note" rows="3" maxlength="2000"></textarea></div>
      ${decision === 'rejected' ? '<p class="small muted">The client is told the payment will be refunded in full. The administrator issues the refund with “Refund payment”.</p>' : ''}
      <button type="button" class="btn small" data-go>${decision === 'approved' ? 'Approve and tell the client' : 'Reject and tell the client'}</button>`;
    extra.querySelector('[data-go]').onclick = async (e) => { e.target.disabled = true; try { await refresh(await invoke('paylinks', { action: 'decide', id: l.id, decision, note: extra.querySelector('#pl-note').value }), decision === 'approved' ? 'Approved. The client has been told.' : 'Rejected. The client has been told.'); } catch (err) { showError(err); e.target.disabled = false; } };
  };
  d.querySelector('[data-approve]')?.addEventListener('click', () => decide('approved'));
  d.querySelector('[data-reject]')?.addEventListener('click', () => decide('rejected'));
  d.querySelector('[data-refund]')?.addEventListener('click', async (e) => {
    if (!(await confirmDialog('Refund this payment?', `${money(l.amount_paise, l.currency)} goes back to the client’s original payment method through Razorpay.`, 'Refund'))) return;
    try { await invoke('admin-refund', { payment_id: e.target.dataset.refund }); await refresh({ link: l }, 'Refund issued.'); } catch (err) { showError(err); }
  });
  d.querySelector('[data-pdf]')?.addEventListener('click', async (e) => {
    try {
      const { pdf, filename } = await invoke('invoice', { action: 'pdf', id: e.target.dataset.pdf });
      const a = document.createElement('a');
      a.href = URL.createObjectURL(new Blob([Uint8Array.from(atob(pdf), (ch) => ch.charCodeAt(0))], { type: 'application/pdf' }));
      a.download = filename; document.body.appendChild(a); a.click(); a.remove();
    } catch (err) { showError(err); }
  });
}
