// FILE #612 · Booking workflow record: approval, teacher completion, client confirmation · see docs/FILE-MAP.md
/* The same steps for consultancy and teaching (api/lib/Completion.php):
   paid → awaiting administrative approval → approved → teacher assigned →
   teacher confirms "Class completed" → client confirms (or CRDC completes it
   automatically after the set number of days). */
import { esc, fmtDate } from './components.js';

const when = (d) => (d ? fmtDate(d, { dateStyle: 'medium', timeStyle: 'short' }) : '');

/** b: the booking as functions/v1/completion returns it. */
export function recordHTML(b) {
  const steps = [
    ['Payment', b.payment_status === 'paid' ? 'Received' : b.payment_status === 'not_required' ? 'Not required' : String(b.payment_status || '').replace(/_/g, ' '), b.payment_status === 'paid'],
    ['Administrative approval', b.status === 'rejected' ? 'Not approved' : b.approved_at ? when(b.approved_at) : ['confirmed', 'completed'].includes(b.status) ? 'Approved' : 'Waiting', !!b.approved_at || ['confirmed', 'completed'].includes(b.status)],
    ['Teacher assigned', b.teacher || 'Not yet', !!b.teacher],
    ['Teacher confirmed class completed', b.teacher_completed_at ? when(b.teacher_completed_at) : '—', !!b.teacher_completed_at],
    ['Client confirmation', b.student_response === 'confirmed' ? when(b.student_confirmed_at) : b.student_response === 'disputed' ? `Problem reported ${when(b.student_confirmed_at)}` : '—', b.student_response === 'confirmed'],
  ];
  if (b.auto_completed_at) steps.push(['Completed automatically', when(b.auto_completed_at), true]);
  return `<ol class="wf-steps">${steps.map(([k, v, done]) => `<li class="${done ? 'done' : ''}"><span>${esc(k)}</span><strong>${esc(v)}</strong></li>`).join('')}</ol>
    ${b.completion_note ? `<p class="small"><strong>Teacher’s note:</strong> ${esc(b.completion_note)}</p>` : ''}
    ${b.student_note ? `<p class="small"><strong>Client’s note:</strong> ${esc(b.student_note)}</p>` : ''}
    ${b.stage?.auto_on ? `<p class="small muted">If the client does not answer, the session is marked completed automatically on ${esc(fmtDate(b.stage.auto_on, { dateStyle: 'medium' }))} (${esc(b.stage.auto_days)} days after the teacher’s confirmation).</p>` : ''}`;
}

export const stageBadge = (b) => {
  const l = b.stage?.label || '';
  const cls = /Completed/.test(l) ? 'ok' : /Not approved|questioned/.test(l) ? 'sold' : /awaiting|waiting|Waiting|not assigned/.test(l) ? 'warn' : 'info';
  return `<span class="badge ${cls}">${esc(l)}</span>`;
};
