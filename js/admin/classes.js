// FILE #738 · My classes: a teacher's assigned bookings and "Class completed" · see docs/FILE-MAP.md
/* CRDC Admin — My classes
   For teachers and consultants whose staff account is linked to a consultant (Consultants).
   They see the bookings assigned to them and, once a session has started, confirm
   "Class completed". The client is then asked to confirm; with no answer within the
   set number of days (30 by default) the session is completed automatically.
   The server (functions/v1/completion) checks every step again. */
import { $, esc, fmtDateTime, toast, showError, confirmDialog } from '../components.js';
import { invoke } from '../database.js';
import { area } from './shell.js';
import { panel } from './ui.js';
import { recordHTML, stageBadge } from '../workflow.js';

const TZ = 'Asia/Kolkata';
let data = { classes: [] };
let filter = 'todo';

export async function render() {
  try { data = await invoke('completion', { action: 'my_classes' }); } catch (e) { area().innerHTML = ''; showError(e); return; }
  draw();
}

function draw() {
  const all = data.classes || [];
  const sets = {
    todo: all.filter((b) => b.can_complete),
    upcoming: all.filter((b) => ['confirmed', 'pending_approval'].includes(b.status) && !b.teacher_completed_at && !b.can_complete),
    waiting: all.filter((b) => b.status === 'confirmed' && b.teacher_completed_at),
    done: all.filter((b) => b.status === 'completed'),
  };
  const tabs = [['todo', 'To confirm'], ['upcoming', 'Upcoming'], ['waiting', 'Waiting for the client'], ['done', 'Completed']];
  const list = sets[filter];
  area().innerHTML = `<p class="small muted">Bookings assigned to you. After a class or consultation has taken place, press <strong>Class completed</strong>. The client is then asked to confirm it; if they do not answer within ${esc(data.auto_days || 30)} days it is completed automatically.</p>
    ${data.is_teacher ? '' : '<p class="notice small">Your account is not linked to a consultant yet. The administrator links it in Consultants.</p>'}
    <div class="tabs mt-1" role="tablist">${tabs.map(([k, l]) => `<button type="button" role="tab" class="chip ${k === filter ? 'is-active' : ''}" aria-selected="${k === filter}" data-tab="${k}">${esc(l)} <span class="muted">${sets[k].length}</span></button>`).join('')}</div>
    <div class="table-wrap mt-1"><table class="data"><thead><tr><th>When (IST)</th><th>Service</th><th>Client / attending</th><th>Where</th><th>Progress</th><th></th></tr></thead><tbody>
    ${list.map((b) => `<tr><td><strong>${esc(b.starts_at ? fmtDateTime(b.starts_at, TZ) : '—')}</strong><div class="small muted">${esc(b.code)}</div></td>
      <td>${esc(b.service || '')}</td>
      <td>${esc(b.customer_name || '')}${b.participant?.name ? `<div class="small muted">${esc(b.participant.name)}${b.participant.age ? `, age ${esc(b.participant.age)}` : ''}</div>` : ''}</td>
      <td>${b.mode === 'online' ? 'Online' : esc(b.city?.name ? `In person · ${b.city.name}` : 'In person')}</td>
      <td>${stageBadge(b)}</td>
      <td class="nw"><button type="button" class="btn small ghost" data-open="${esc(b.id)}">Details</button>${b.can_complete ? ` <button type="button" class="btn small" data-done="${esc(b.id)}">Class completed</button>` : ''}</td></tr>`).join('')
      || `<tr><td colspan="6" class="muted">${filter === 'todo' ? 'Nothing to confirm right now.' : 'Nothing here.'}</td></tr>`}
    </tbody></table></div>`;
  area().querySelectorAll('[data-tab]').forEach((t) => { t.onclick = () => { filter = t.dataset.tab; draw(); }; });
  area().querySelectorAll('[data-open]').forEach((x) => { x.onclick = () => details(all.find((b) => b.id === x.dataset.open)); });
  area().querySelectorAll('[data-done]').forEach((x) => { x.onclick = () => complete(all.find((b) => b.id === x.dataset.done)); });
}

function details(b) {
  panel({ title: `${b.code} — ${b.service || ''}`, body: `<p>${stageBadge(b)}</p>${recordHTML(b)}` });
}

function complete(b) {
  panel({
    title: `Class completed — ${b.code}`, saveLabel: 'Confirm class completed',
    body: `<p>${esc(b.service || '')} · ${esc(b.starts_at ? fmtDateTime(b.starts_at, TZ) : '')} IST · ${esc(b.customer_name || '')}</p>
      <div class="field"><label for="cc-note">Note for CRDC (optional)</label><textarea id="cc-note" rows="3" maxlength="2000" placeholder="e.g. covered colour mixing; next time: still life"></textarea></div>
      <p class="small muted">The client will be asked to confirm. Confirm only once the session has really taken place.</p>`,
    onSave: async (d) => {
      if (!(await confirmDialog('Confirm this class took place?', 'This cannot be undone. The client is emailed and asked to confirm.', 'Confirm'))) return false;
      await invoke('completion', { action: 'teacher_complete', booking_id: b.id, note: $('#cc-note', d).value });
      toast('Thank you. The client has been asked to confirm.', 'success');
      await render();
    },
  });
}
