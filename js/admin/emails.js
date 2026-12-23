// FILE #739 · Email log: every email the website sent, failed or skipped, for the administrator · see docs/FILE-MAP.md
/* CRDC Admin — Email log
   Every email from the CRDC no-reply address is recorded on the server (Mail::send → email_log):
   when, to whom, the subject, which event it was about, and whether it went out. A failed email
   shows the error the mail service gave. Email bodies are not stored (they can hold private
   sign-in links), and sign-in codes in subjects are masked. Administrator only (functions/v1/email-log). */
import { esc, fmtDateTime, showError, toast } from '../components.js';
import { invoke } from '../database.js';
import { area } from './shell.js';

const TZ = 'Asia/Kolkata';
let filter = { status: '', event: '', q: '' };
let data = { emails: [], counts: {}, events: [] };

export async function render() {
  await load();
}

async function load() {
  try { data = await invoke('email-log', { ...filter, limit: 300 }); } catch (e) { area().innerHTML = ''; showError(e); return; }
  draw();
}

const LABEL = { sent: 'Sent', failed: 'Failed', skipped: 'Not sent (no email service)' };

function draw() {
  const c = data.counts || {};
  area().innerHTML = `<p class="small muted">Every email the website sends is listed here: to whom, what about, and whether it went out. Bodies are not kept. Last 30 days: <strong>${c.sent || 0}</strong> sent, <strong>${c.failed || 0}</strong> failed${c.skipped ? `, <strong>${c.skipped}</strong> not sent because no email service is configured` : ''}.</p>
    ${c.failed ? '<p class="notice error small">Some emails failed. Check the error, then the email settings on the server (config.php → mail). A failed email never stops the booking or payment it was about.</p>' : ''}
    <form class="card mt-1" data-copy><h2 class="h5">Where approval emails go</h2>
      <p class="small">Whenever staff, a collaborator or a student submits something, an email goes to <strong>${esc(data.own || 'your account address')}</strong>. It can also go to a second address, for example your Gmail.</p>
      <div style="display:flex;flex-wrap:wrap;gap:.5rem;align-items:center"><input name="email" type="email" maxlength="255" autocomplete="email" value="${esc(data.copy || '')}" placeholder="Second address" aria-label="Second address for approval emails" style="width:auto;flex:1 1 16rem">
        <button class="btn small">Save</button>${data.copy ? '<button type="button" class="btn small ghost" data-copy-off>Remove</button>' : ''}</div></form>
    <form class="mt-1" data-filter style="display:flex;flex-wrap:wrap;gap:.5rem;align-items:center">
      <select name="status" aria-label="Status" style="width:auto"><option value="">All results</option>${['sent', 'failed', 'skipped'].map((s) => `<option value="${s}" ${filter.status === s ? 'selected' : ''}>${esc(LABEL[s])}</option>`).join('')}</select>
      <select name="event" aria-label="Event" style="width:auto"><option value="">All events</option>${(data.events || []).map((e) => `<option ${filter.event === e ? 'selected' : ''}>${esc(e)}</option>`).join('')}</select>
      <input name="q" type="search" placeholder="Recipient or subject" value="${esc(filter.q)}" aria-label="Search" style="width:auto;flex:1 1 16rem">
      <button class="btn small">Filter</button>
    </form>
    <div class="table-wrap mt-1"><table class="data"><thead><tr><th>When (IST)</th><th>To</th><th>Subject</th><th>Event</th><th>Result</th></tr></thead><tbody>
    ${(data.emails || []).map((m) => `<tr>
      <td class="nw">${esc(fmtDateTime(m.created_at, TZ))}</td>
      <td>${esc(m.recipient)}</td>
      <td>${esc(m.subject)}${m.attachments ? ` <span class="badge info">${m.attachments} attachment${m.attachments > 1 ? 's' : ''}</span>` : ''}</td>
      <td><span class="small mono">${esc(m.event || '—')}</span></td>
      <td><span class="badge ${m.status === 'sent' ? 'ok' : m.status === 'failed' ? 'sold' : 'warn'}">${esc(LABEL[m.status] || m.status)}</span>${m.error ? `<div class="small muted">${esc(m.error)}</div>` : ''}<div class="small muted">${esc(m.driver || '')}</div></td></tr>`).join('')
      || '<tr><td colspan="5" class="muted">No emails recorded yet.</td></tr>'}
    </tbody></table></div>`;
  const copy = async (email) => {
    try {
      const r = await invoke('email-log', { action: 'copy', email });
      toast(!r.copy ? 'Approval emails go only to your account address' : r.sent === false ? 'Saved, but the test email could not be sent. See the list below.' : r.sent ? 'Saved. A test email is on its way to that address.' : 'Saved'); await load();
    } catch (e) { showError(e); }
  };
  area().querySelector('[data-copy]').onsubmit = (e) => { e.preventDefault(); copy(e.target.elements.email.value.trim()); };
  area().querySelector('[data-copy-off]')?.addEventListener('click', () => copy(''));
  area().querySelector('[data-filter]').onsubmit = (e) => {
    e.preventDefault();
    const f = new FormData(e.target);
    filter = { status: f.get('status') || '', event: f.get('event') || '', q: String(f.get('q') || '').trim() };
    load();
  };
}
