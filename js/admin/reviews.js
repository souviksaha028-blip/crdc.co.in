// FILE #746 · Reviews & ratings: moderate client reviews, reply, and the "Highly rated" rule · see docs/FILE-MAP.md
/* CRDC Admin — Reviews & ratings
   Clients write reviews from My CRDC after a completed booking or an ended course. Nothing shows on the
   website until approved here (reviews.moderate). Staff never change a client's words or rating: they
   approve, hide (with a note), remove (with a note) or add a public reply. The administrator sets whether
   reviews show at all and the rule for the "Highly rated" highlight. The server checks all of it again. */
import { $, esc, fmtDate, showError, toast, dialog } from '../components.js';
import { invoke } from '../database.js';
import { area } from './shell.js';
import { stars, REVIEW_STATUS } from '../reviews.js';

const BADGE = { pending: 'warn', approved: 'ok', hidden: '', removed: 'sold' };
let filter = { status: 'pending', q: '' };
let data = { reviews: [], counts: {}, settings: {} };

export async function render() { await load(); }

async function load() {
  try { data = await invoke('reviews', { action: 'admin', ...filter }); } catch (e) { area().innerHTML = ''; showError(e); return; }
  draw();
}

function settingsHTML(s) {
  return `<details class="card-lite mt-2" ${data.counts.approved ? '' : 'open'}><summary><strong>Review settings</strong> <span class="small muted">(administrator)</span></summary>
    <form class="form form-grid mt-1" data-settings>
      <label class="check full"><input type="checkbox" name="enabled" ${s.enabled ? 'checked' : ''}> Show approved reviews and ratings on the website, and let clients write them</label>
      <label class="check full"><input type="checkbox" name="highlight" ${s.highlight ? 'checked' : ''}> Show a highlight on services, courses and teachers that meet the rule below</label>
      <div class="field"><label for="rs-l">Highlight wording</label><input id="rs-l" name="label" maxlength="40" value="${esc(s.label)}"></div>
      <div class="field"><label for="rs-n">At least this many approved reviews</label><input id="rs-n" name="min_reviews" type="number" min="3" max="1000" value="${esc(String(s.min_reviews))}"></div>
      <div class="field"><label for="rs-a">Average rating of at least</label><input id="rs-a" name="min_average" type="number" min="4" max="5" step="0.1" value="${esc(String(s.min_average))}"></div>
      <p class="full small muted">Shown to visitors next to the highlight: “${esc(s.rule)}” The numbers always come from approved client reviews; they cannot be typed in.</p>
      <div class="full flex between"><span></span><button class="btn small">Save settings</button></div>
    </form></details>`;
}

function draw() {
  const c = data.counts || {};
  area().innerHTML = `<p class="small muted">Clients review a session after it is completed, or a course after it ends, from their CRDC account. Only reviews approved here appear on the website and count towards ratings. You can hide or remove a review (with a note for the record) or add a public reply, but a client’s words and stars are never changed.</p>
    <div class="tiles mt-1">${['pending', 'approved', 'hidden', 'removed'].map((s) => `<button class="stat ${filter.status === s ? 'is-active' : ''}" data-st="${s}" type="button"><span>${esc(REVIEW_STATUS[s])}</span><strong>${c[s] || 0}</strong></button>`).join('')}</div>
    <form class="mt-1" data-filter style="display:flex;flex-wrap:wrap;gap:.5rem;align-items:center">
      <select name="status" aria-label="Status" style="width:auto"><option value="all">All reviews</option>${Object.entries(REVIEW_STATUS).map(([k, l]) => `<option value="${k}" ${filter.status === k ? 'selected' : ''}>${esc(l)}</option>`).join('')}</select>
      <input type="search" name="q" value="${esc(filter.q)}" placeholder="Words, service or client email" style="width:auto;min-width:14rem"><button class="btn small">Filter</button>
    </form>
    <div class="review-admin mt-1">${(data.reviews || []).map((r) => `<article class="card-lite mb-1" data-id="${esc(r.id)}">
      <div class="flex between wrap-gap"><div>${stars(r.rating, { small: false })} <strong>${r.rating} / 5</strong> <span class="badge ${BADGE[r.status] || ''}">${esc(REVIEW_STATUS[r.status])}</span></div>
        <span class="small muted">${esc(fmtDate(r.date, { dateStyle: 'medium' }))}</span></div>
      <p class="small mt-1"><strong>${esc(r.context)}</strong>${r.teacher ? ` · with ${esc(r.teacher)}` : ''}${r.booking_code ? ` · <span class="mono">${esc(r.booking_code)}</span>` : ''}${r.session_at ? ` · session ${esc(fmtDate(r.session_at, { dateStyle: 'medium' }))}` : ''}</p>
      <p class="small muted">${esc(r.real_name)} · ${esc(r.email)} · shown as “${esc(r.name)}”</p>
      ${r.body ? `<p class="review-body">${esc(r.body).replace(/\n/g, '<br>')}</p>` : '<p class="small muted">Stars only, no written review.</p>'}
      ${r.reply ? `<p class="review-reply"><strong>CRDC replied:</strong> ${esc(r.reply)}</p>` : ''}
      ${r.note ? `<p class="small muted">Note: ${esc(r.note)}</p>` : ''}
      ${data.can_moderate ? `<div class="flex mt-1">
        ${r.status !== 'approved' && r.status !== 'removed' ? '<button class="btn small" data-act="approve">Approve</button>' : ''}
        ${r.status === 'approved' || r.status === 'pending' ? '<button class="btn small ghost" data-act="hide">Hide</button>' : ''}
        ${r.status !== 'removed' ? '<button class="btn small ghost danger" data-act="remove">Remove</button>' : ''}
        ${r.status === 'hidden' || r.status === 'removed' ? '<button class="btn small ghost" data-act="restore">Back to waiting</button>' : ''}
        ${r.status !== 'removed' ? `<button class="btn small ghost" data-act="reply">${r.reply ? 'Edit reply' : 'Reply'}</button>` : ''}</div>` : ''}
    </article>`).join('') || `<p class="muted">${filter.status === 'pending' ? 'No reviews are waiting for approval.' : 'No reviews here.'}</p>`}</div>
    ${data.is_admin ? settingsHTML(data.settings) : ''}`;

  $('[data-filter]', area()).onsubmit = (e) => {
    e.preventDefault(); const f = new FormData(e.target);
    filter = { status: f.get('status') || 'all', q: (f.get('q') || '').trim() }; load();
  };
  const sf = $('[data-settings]', area());
  if (sf) sf.onsubmit = async (e) => {
    e.preventDefault(); const f = new FormData(sf);
    try {
      await invoke('reviews', { action: 'settings_save', settings: { enabled: !!f.get('enabled'), highlight: !!f.get('highlight'), label: f.get('label'), min_reviews: +f.get('min_reviews'), min_average: +f.get('min_average') } });
      toast('Review settings saved.', 'success'); load();
    } catch (err) { showError(err); }
  };
  area().onclick = async (e) => {
    const s = e.target.closest('[data-st]'); if (s) { filter = { ...filter, status: s.dataset.st }; load(); return; }
    const a = e.target.closest('[data-act]'); if (!a) return;
    const r = data.reviews.find((x) => x.id === a.closest('[data-id]').dataset.id);
    const act = a.dataset.act;
    let extra = {};
    if (act === 'hide' || act === 'remove') {
      const note = await dialog({ title: act === 'hide' ? 'Hide this review?' : 'Remove this review?',
        body: `<p class="small">${act === 'hide' ? 'It stops showing and counting on the website. You can bring it back later.' : 'For reviews that break the rules (abuse, private details, not about CRDC). The client cannot edit it afterwards.'}</p>
          <div class="field"><label for="rv-note">Why? (kept for the record, not shown publicly)</label><textarea id="rv-note" rows="3" maxlength="500"></textarea></div><div data-m></div>`,
        actions: [{ label: 'Cancel', value: null, ghost: true }, { label: act === 'hide' ? 'Hide' : 'Remove',
          validate: (d) => { if ($('#rv-note', d).value.trim()) return true; $('[data-m]', d).innerHTML = '<p class="notice error small">Add a short note.</p>'; return false; },
          collect: (d) => $('#rv-note', d).value.trim() }] });
      if (!note) return; extra = { note };
    }
    if (act === 'reply') {
      const reply = await dialog({ title: 'Public reply from CRDC', body: `<div class="field"><label for="rv-r">Reply (shown under the review; leave empty to remove it)</label><textarea id="rv-r" rows="4" maxlength="1000">${esc(r.reply || '')}</textarea></div>`,
        actions: [{ label: 'Cancel', value: null, ghost: true }, { label: 'Save reply', collect: (d) => ({ v: $('#rv-r', d).value }) }] });
      if (!reply) return; extra = { reply: reply.v };
    }
    try {
      await invoke('reviews', { action: 'moderate', id: r.id, do: act, ...extra });
      toast({ approve: 'Approved: it now shows on the website.', hide: 'Hidden.', remove: 'Removed.', restore: 'Back in the waiting list.', reply: 'Reply saved.' }[act], 'success');
      load();
    } catch (err) { showError(err); }
  };
}
