// FILE #719 · Activity log & audit history (administrator only) · see docs/FILE-MAP.md
/* ==========================================================================
   CRDC Admin — Activity log & audit history
   Everything employees, collaborators and the administrator do in the panel,
   newest first: sign-ins, pages opened, every change with its old and new
   values, drafts, submissions, approvals, uploads and refused attempts.
   Written only by the server; nobody can change or delete it. Filters by
   person, dates, section, type of activity, approval status and outcome.
   ?person=<id> shows one person's history.
   ========================================================================== */
import { $, esc, url, fmtDateTime, showError, qs, dialog } from '../components.js';
import { diffView } from './review.js';
import { invoke } from '../database.js';
import { ctx, area, setActions } from './shell.js';
import { table } from './ui.js';

const TYPES = {
  signin: ['Sign-ins & sign-outs', ['login', 'logout', 'login_failed', 'login_blocked']],
  visit: ['Pages opened', ['visit']],
  create: ['Created', ['create', 'draft.create']],
  edit: ['Edited', ['update', 'draft.update']],
  price: ['Artwork price changes', ['price_change']],
  delete: ['Deleted & files removed', ['delete', 'file.remove']],
  submit: ['Submitted, withdrawn, discarded', ['draft.submit', 'draft.withdraw', 'draft.discard', 'draft.recover']],
  review: ['Approved, rejected, corrections', ['review.approve', 'review.reject', 'review.changes', 'review.admin_draft', 'review.accept', 'review.store', 'review.compare']],
  restore: ['Versions, job orders and history brought back', ['version.restore', 'job.restore', 'history.restore', 'trace.draft_back']],
  removed: ['Job orders, drafts and history deleted', ['job.delete', 'history.delete', 'trace.draft_remove', 'draft.discard']],
  upload: ['Uploads', ['upload']],
  staff: ['Staff & permissions', ['staff.create', 'staff.update', 'staff.deactivate', 'staff.reactivate', 'staff.remove', 'account.deleted', 'password.change']],
  refused: ['Refused or failed attempts', null],
};
const LABEL = {
  login: 'Signed in', logout: 'Signed out', login_failed: 'Sign-in failed', login_blocked: 'Sign-in blocked (on hold)', visit: 'Opened',
  create: 'Created', update: 'Changed', delete: 'Deleted', price_change: 'Changed artwork price', 'draft.create': 'Started a draft', 'draft.update': 'Saved a draft',
  'draft.submit': 'Submitted for approval', 'draft.withdraw': 'Withdrew a submission', 'draft.discard': 'Discarded a draft', 'review.approve': 'Approved & published',
  'review.reject': 'Rejected', 'review.changes': 'Requested changes', 'review.admin_draft': 'Corrected a submission', 'review.accept': 'Approved (not published yet)', 'review.store': 'Saved approved work as a draft', 'review.reopen': 'Opened approved work again', 'job.reopened': 'Opened a job again', 'trace.draft_restore': 'Went back to an earlier version of a draft', 'trace.draft_remove': 'Deleted an approved draft', 'trace.draft_back': 'Brought a deleted draft back', 'draft.recover': 'Brought a deleted draft back', 'review.compare': 'Checked work against its instructions',
  'job.withdraw_asked': 'Asked to withdraw from a job order', 'job.withdraw_approved': 'Approved a withdrawal', 'job.withdraw_rejected': 'Did not approve a withdrawal', 'job.delete': 'Deleted a job order', 'job.restore': 'Restored a job order', 'history.delete': 'Deleted entries from the history', 'history.restore': 'Brought history entries back', 'trace.link': 'Changed what a submission answers', 'version.restore': 'Restored a version',
  upload: 'Uploaded a file', 'file.remove': 'Removed a file', denied: 'Refused (no permission)', failed: 'Failed', function: 'Action',
  'staff.create': 'Added a person', 'staff.update': 'Changed permissions or details', 'staff.deactivate': 'Put an account on hold', 'staff.reactivate': 'Released an account from hold',
  'staff.gallery_access': 'Changed who has My Gallery', 'staff.password_given': 'Gave a new password', 'staff.password_seen': 'Looked at the password they gave', 'staff.password_approved': 'Approved a password change', 'staff.password_declined': 'Declined a password change',
  'password.requested': 'Asked for a new password (needs approval)', 'password.withdrawn': 'Took back a password change',
  'staff.remove': 'Removed access', 'job.give': 'Gave a job order', 'job.update': 'Changed a job order', 'job.cancel': 'Cancelled a job order', 'job.accepted': 'Accepted a job', 'job.declined': 'Could not take a job', 'job.asked': 'Asked: cannot do a job right now', 'job.task_done': 'Ticked a line of a job order', 'job.task_open': 'Unticked a line of a job order', 'job.answer_later': 'Gave more time for a job', 'job.answer_release': 'Released somebody from a job', 'job.answer_keep': 'Asked to do a job as planned', 'job.in_progress': 'Started a job',
  'job.done': 'Finished a job', 'message.accepted': 'Accepted a message request', 'message.declined': 'Did not accept a message request', 'message.open': 'Approved a conversation', 'message.refused': 'Refused a conversation', 'message.stopped': 'Stopped a conversation', 'message.settled': 'Settled a report', 'message.report': 'Asked the administrator to look at a conversation', 'message.removed': 'Removed a message', 'message.on': 'Made messages available', 'message.off': 'Suspended messages',
  'job.checked': 'Checked the work of a job and passed it to the administrator', 'job.rejected': 'Rejected the work of a job', 'job.completed': 'Approved the work, the job is done', 'job.returned': 'Asked for corrections in a job', 'job.new': 'Asked again for a job', 'account.deleted': 'Deleted an account', 'password.change': 'Changed own password', 'payment.refund': 'Refunded a payment',
  rate_limited: 'Too many attempts (locked for a while)', 'password.changed': 'Password changed', 'password.reset_requested': 'Asked for a password reset link',
  'sessions.ended': 'Signed out of other browsers', 'passkey.added': 'Added Face ID / fingerprint', 'passkey.removed': 'Removed Face ID / fingerprint',
  'passkey.failed': 'Face ID / fingerprint sign-in refused', csp: 'Page content outside the allowed list', 'form.captcha_failed': 'Security check failed on a form',
};
const EXTRA_SECTIONS = [['security', 'Security events'], ['account', 'Account & sign-in'], ['staff', 'Roles & permissions'], ['approvals', 'Approvals'], ['files', 'Files'], ['dashboard', 'Dashboard'], ['settings', 'Settings']];
const FUNCTIONS = { 'booking-reschedule': 'Moved a booking to another time', 'booking-cancel': 'Cancelled a booking', 'admin-refund': 'Refunded a payment', notify: 'Sent an email', 'change-password': 'Changed own password' };
/** What an entry says was done, in plain words. */
export const actionLabel = (r) => LABEL[r.action === 'function' ? '' : r.action] || (r.action === 'function' ? FUNCTIONS[r.entity] || `${r.entity} ${r.detail?.action || ''}`.replace(/[-_]/g, ' ').trim() : r.action.replace(/[._]/g, ' ')).replace(/^./, (c) => c.toUpperCase());
export const sectionName = (k) => sectionLabel(k);
const PAGE = 100;
let people = []; let rows = []; let offset = 0; let more = false;
const sectionLabel = (k) => (k ? ctx.access?.catalog?.find((c) => c.key === k)?.label || EXTRA_SECTIONS.find(([v]) => v === k)?.[1] || k : '—');
const typeLabel = (t) => ({ administrator: 'Administrator', employee: 'Employee', collaborator: 'Collaborator', customer: 'Visitor & student', system: 'No account' }[t] || t || '');

const short = (v) => {
  if (v === null || v === undefined) return '';
  const s = typeof v === 'string' ? v : JSON.stringify(v);
  return s.length > 140 ? s.slice(0, 140) + '…' : s;
};
function changes(r) {
  const o = r.old_value || {}; const n = r.new_value || {};
  const keys = [...new Set([...Object.keys(o || {}), ...Object.keys(n || {})])].filter((k) => !['updated_at', 'id'].includes(k));
  if (!keys.length) return '';
  const list = keys.slice(0, 6).map((k) => `<div class="small"><strong>${esc(k.replace(/_/g, ' '))}:</strong> ${k in o ? `<del>${esc(short(o[k]))}</del> ` : ''}${k in n ? `<ins>${esc(short(n[k]))}</ins>` : ''}</div>`).join('');
  return list + (keys.length > 6 ? `<div class="small muted">+${keys.length - 6} more</div>` : '');
}
function item(r) {
  const d = r.detail || {};
  const what = d.title || d.path || d.message || [d.reason, d.email, d.account && `account: ${d.account}`, d.what && `${d.what}: limit ${d.limit}`,
    d.directive && `${d.directive}: ${d.blocked || '?'} on ${d.page || '?'} (${d.mode})`, d.scope, d.name, d.note].filter(Boolean).join(' · ');
  return `${esc(r.entity || '')}${r.entity_id ? ` <code class="small">${esc(String(r.entity_id).slice(0, 36))}</code>` : ''}${what ? `<div class="small muted">${esc(short(what))}</div>` : ''}${d.feedback ? `<div class="small">“${esc(short(d.feedback))}”</div>` : ''}`;
}

export async function render() {
  const person = qs('person');
  people = (await invoke('staff-manage', { action: 'list' })) || [];
  const p = person ? people.find((x) => x.id === person) : null;
  setActions('<button class="btn small ghost" data-csv>Download CSV</button>');
  area().innerHTML = `${p ? `<div class="card"><h2 class="h4">${esc(p.full_name || p.email)}</h2><p class="small muted">${esc(p.email)} · ${esc([p.designation, p.is_admin ? 'Administrator' : typeLabel(p.staff_type || 'employee')].filter(Boolean).join(' · '))} · ${p.is_active ? 'Active' : 'Inactive'}</p>
      <p class="small"><a href="${url('admin/activity.html')}">← Everyone’s activity</a></p><div data-summary class="tiles mt-1"></div></div>`
      : qs('entity') ? `<p class="muted">The history of one item. <a href="${url('admin/activity.html')}">Show all activity</a></p>`
      : '<p class="muted">Everything done in the administration panel, newest first. Written only by the server: nobody can change or delete it.</p>'}
    <form class="filters-grid mt-1" data-filters>
      ${p ? '' : `<label>Person <select name="person"><option value="">Everyone</option>${people.map((x) => `<option value="${esc(x.id)}">${esc(x.full_name || x.email)} (${x.is_admin ? 'Administrator' : typeLabel(x.staff_type || 'employee')})</option>`).join('')}</select></label>`}
      <label>From <input type="date" name="from"></label><label>To <input type="date" name="to"></label>
      <label>Section <select name="section"><option value="">All sections</option>${(ctx.access?.catalog || []).map((c) => `<option value="${esc(c.key)}">${esc(c.label)}</option>`).join('')}${EXTRA_SECTIONS.map(([v, l]) => `<option value="${v}">${esc(l)}</option>`).join('')}</select></label>
      <label>Activity <select name="type"><option value="">All activity</option>${Object.entries(TYPES).map(([k, [l]]) => `<option value="${k}">${esc(l)}</option>`).join('')}</select></label>
      <label>Approval status <select name="status"><option value="">Any</option><option value="pending">Pending approval</option><option value="accepted">Approved</option><option value="stored">Saved as draft</option><option value="approved">Published</option><option value="rejected">Rejected</option><option value="changes_requested">Changes requested</option></select></label>
      <label>Outcome <select name="outcome"><option value="">Any</option><option value="ok">Done</option><option value="denied">Refused</option><option value="failed">Failed</option></select></label>
    </form>
    <div data-log class="mt-1"></div><p class="mt-1"><button class="btn small ghost" data-more hidden>Show older activity</button></p>`;
  const f = $('[data-filters]');
  if (qs('section') && f.section) f.section.value = qs('section');   // e.g. from a security alert
  f.addEventListener('change', () => { offset = 0; rows = []; load().catch(showError); });
  $('[data-more]').onclick = () => load().catch(showError);
  $('[data-csv]').onclick = csv;
  area().addEventListener('click', (e) => { const c = e.target.closest('[data-compare]'); if (c) return compare(rows.find((r) => String(r.id) === c.dataset.compare)); const t = e.target.closest('[data-toggle]'); if (t) t.closest('tr').classList.toggle('is-open'); });
  if (p) summary(person).catch(() => {});
  await load();
}

/** One entry's values, before and after, in full width. */
function compare(r) {
  const names = Object.fromEntries(people.map((p) => [p.id, p.full_name || p.email]));
  dialog({ title: `${actionLabel(r)}${r.detail?.title ? `: ${r.detail.title}` : ''}`, body: `<p class="small muted">${esc(r.actor_name || '')} · ${esc(fmtDateTime(r.created_at))}</p>${diffView(r.old_value, r.new_value ?? {}, { beforeLabel: 'Before', afterLabel: 'After', names, gone: !r.new_value }).html}`, actions: [{ label: 'Close', value: null }] });
  document.querySelector('dialog.modal:last-of-type')?.classList.add('modal-wide');
}

function query() {
  const f = $('[data-filters]'); const v = Object.fromEntries(new FormData(f).entries());
  const person = qs('person') || v.person;
  let q = ctx.db.from('audit_log').select('*');
  if (person) q = q.eq('actor', person);
  if (qs('entity')) q = q.eq('entity_id', qs('entity'));   // one item's history (e.g. a custom booking)
  if (v.from) q = q.gte('created_at', new Date(v.from + 'T00:00:00').toISOString());
  if (v.to) { const d = new Date(v.to + 'T00:00:00'); d.setDate(d.getDate() + 1); q = q.lt('created_at', d.toISOString()); }
  // Security events: the security log plus staff sign-in failures and refused form checks
  if (v.section === 'security') q = q.or('section.eq.security,action.in.(login_failed,login_blocked,form.captcha_failed)');
  else if (v.section) q = q.eq('section', v.section);
  if (v.type === 'refused') q = q.neq('outcome', 'ok');
  else if (v.type) q = q.in('action', TYPES[v.type][1]);
  if (v.status) q = q.eq('status', v.status);
  if (v.outcome) q = q.eq('outcome', v.outcome);
  return q;
}

async function load() {
  const { data, error } = await query().order('id', { ascending: false }).range(offset, offset + PAGE - 1);
  if (error) throw error;
  rows = rows.concat(data); offset += data.length; more = data.length === PAGE;
  $('[data-more]').hidden = !more;
  $('[data-log]').innerHTML = table([
    { label: 'When', html: (r) => `<span class="nowrap">${esc(fmtDateTime(r.created_at))}</span>` },
    { label: 'Person', html: (r) => (r.actor ? `<a href="${url('admin/activity.html?person=' + r.actor)}">${esc(r.actor_name || r.actor_email || '—')}</a><div class="small muted">${esc(r.actor_email || '')}${r.actor_type ? ' · ' + esc(typeLabel(r.actor_type)) : ''}</div>` : '<span class="muted">System</span>') },
    { label: 'Activity', html: (r) => `${r.outcome !== 'ok' ? `<span class="badge sold">${esc(r.outcome === 'denied' ? 'Refused' : 'Failed')}</span> ` : ''}${esc(actionLabel(r))}${r.status ? ` <span class="badge info">${esc(r.status.replace(/_/g, ' '))}</span>` : ''}` },
    { label: 'Section', html: (r) => esc(sectionLabel(r.section)) },
    { label: 'Item', html: item },
    { label: 'Before → after', html: (r) => changes(r) + (r.detail?.revision ? `<a class="small" href="${url('admin/approvals.html')}#${esc(r.detail.revision)}">See before and after</a>` : r.old_value ? `<button class="link small" data-compare="${r.id}">See before and after</button>` : '') || (r.detail && Object.keys(r.detail).length ? `<button class="link small" data-toggle>Details</button><pre class="small log-detail">${esc(JSON.stringify(r.detail, null, 2))}</pre>` : '') },
  ], rows, { empty: 'No activity matches these filters.', rowAttr: (r) => `class="log-${esc(r.outcome)}"` });
}

async function summary(person) {
  const since = new Date(Date.now() - 30 * 864e5).toISOString();
  const base = () => ctx.db.from('audit_log').select('id', { count: 'exact', head: true }).eq('actor', person).gte('created_at', since);
  const [all, subs, refused] = await Promise.all([base(), base().eq('action', 'draft.submit'), base().neq('outcome', 'ok')]);
  const approvedFor = await ctx.db.from('audit_log').select('id', { count: 'exact', head: true }).eq('action', 'review.approve').gte('created_at', since).like('detail', `%${person}%`);
  $('[data-summary]').innerHTML = [['Actions (30 days)', all.count], ['Submitted', subs.count], ['Their work approved', approvedFor.count ?? '—'], ['Refused attempts', refused.count]]
    .map(([k, v]) => `<div class="stat"><span>${esc(k)}</span><strong>${esc(v ?? 0)}</strong></div>`).join('');
}

function csv() {
  const head = ['time', 'name', 'email', 'account type', 'action', 'section', 'item', 'item id', 'old value', 'new value', 'status', 'outcome', 'ip'];
  const line = (r) => [r.created_at, r.actor_name, r.actor_email, typeLabel(r.actor_type), actionLabel(r), sectionLabel(r.section), r.entity, r.entity_id,
    r.old_value ? JSON.stringify(r.old_value) : '', r.new_value ? JSON.stringify(r.new_value) : '', r.status, r.outcome, r.ip].map((x) => `"${String(x ?? '').replace(/"/g, '""')}"`).join(',');
  const a = document.createElement('a');
  a.href = URL.createObjectURL(new Blob([[head.join(','), ...rows.map(line)].join('\n')], { type: 'text/csv' }));
  a.download = `crdc-activity-${new Date().toISOString().slice(0, 10)}.csv`; a.click();
}
