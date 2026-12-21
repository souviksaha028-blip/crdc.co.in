// FILE #540 · Reviews and ratings on public pages and in My CRDC (stars, summaries, the review form) · see docs/FILE-MAP.md
/* ==========================================================================
   CRDC — Reviews
   Every number here comes from the server (functions/v1/reviews), which counts
   only APPROVED reviews written by clients after a completed booking or course.
   Nothing is ever shown when there are no reviews: no placeholder stars.
   ========================================================================== */
import { $, esc, fmtDate, dialog, showError, toast } from './components.js';
import { invoke } from './database.js';

/** Five stars, filled to the rating (rounded to a half), with a text alternative. */
export function stars(r, { small = true } = {}) {
  const v = Math.round((+r || 0) * 2) / 2;
  const one = (i) => (v >= i ? 'star-full' : v >= i - 0.5 ? 'star-half' : 'star-empty');
  return `<span class="stars${small ? ' small' : ''}" role="img" aria-label="${esc(String(v))} out of 5 stars">${[1, 2, 3, 4, 5].map((i) => `<i class="star ${one(i)}" aria-hidden="true"></i>`).join('')}</span>`;
}

const plural = (n) => `${n} review${n === 1 ? '' : 's'}`;
/** 572 -> "572", 2140 -> "2.1K", 15400 -> "15K" (as shops show review counts). */
const short = (n) => (n < 1000 ? String(n) : n < 10000 ? `${(Math.floor(n / 100) / 10).toFixed(1).replace(/\.0$/, '')}K` : `${Math.floor(n / 1000)}K`);

/** "4.2 ★★★★☆ (572)" (+ the highlight with its rule), or '' when nothing is approved yet. */
export function ratingLine(s, rule, label = 'Highly rated') {
  if (!s || !s.count) return '';
  return `<span class="rating-line" title="${esc(s.average.toFixed(1))} out of 5 from ${esc(plural(s.count))}"><span class="rating-num">${esc(s.average.toFixed(1))}</span>${stars(s.average)}<span class="rating-count">(${esc(short(s.count))})</span>${s.highlight
    ? ` <span class="badge ok rating-badge" title="${esc(rule || '')}">${esc(label)}</span>` : ''}</span>`;
}

/** Ratings for many items at once: { services: [ids], courses: [ids], consultants: [ids] }. Never throws. */
export async function loadSummary(ids) {
  try { return await invoke('reviews', { action: 'summary', ...ids }); } catch (e) { console.warn(e); return { services: {}, courses: {}, consultants: {}, rule: null }; }
}

/** The reviews section on a service / course page. Draws nothing until there is at least one approved review. */
export async function reviewsSection(box, type, id) {
  if (!box) return;
  let sum; let list;
  try {
    [sum, list] = await Promise.all([loadSummary({ [type + 's']: [id] }), invoke('reviews', { action: 'list', type, id })]);
  } catch (e) { console.warn(e); return; }
  const s = sum[type + 's']?.[id];
  if (!s || !list.reviews.length) { box.innerHTML = ''; return; }
  let shown = list.reviews;
  const draw = () => {
    box.innerHTML = `<div class="reviews">
      <div class="reviews-head"><h2>What clients say</h2><p>${ratingLine(s, sum.rule, sum.label)}</p>
        <p class="small muted">From clients who completed a booking with CRDC. Every review is checked before it is published; none are written by CRDC.${s.highlight && sum.rule ? ` ${esc(sum.rule)}` : ''}</p></div>
      <ul class="review-list">${shown.map((r) => `<li class="review">
        <div class="review-top">${stars(r.rating)} <strong>${esc(r.name)}</strong> <span class="small muted">${esc(fmtDate(r.date, { month: 'short', year: 'numeric' }))}</span></div>
        <p class="small muted">${esc(r.context)} · <span title="Written after a completed booking">Verified client</span></p>
        ${r.body ? `<p class="review-body">${esc(r.body).replace(/\n/g, '<br>')}</p>` : ''}
        ${r.reply ? `<p class="review-reply"><strong>CRDC replied:</strong> ${esc(r.reply)}</p>` : ''}</li>`).join('')}</ul>
      ${shown.length < list.total ? '<button class="btn ghost small" type="button" data-more>More reviews</button>' : ''}</div>`;
    $('[data-more]', box)?.addEventListener('click', async (e) => {
      e.currentTarget.disabled = true;
      try { const m = await invoke('reviews', { action: 'list', type, id, offset: shown.length }); shown = shown.concat(m.reviews); draw(); } catch (err) { showError(err); }
    });
  };
  draw();
}

/** The client's review form; resolves with the saved review or null. */
export function reviewDialog(item) {
  const r = item.review || {};
  return dialog({
    title: r.id ? 'Edit your review' : 'Review your session',
    body: `<p class="small"><strong>${esc(item.title)}</strong>${item.teacher ? ` · with ${esc(item.teacher)}` : ''} · ${esc(fmtDate(item.date, { dateStyle: 'medium' }))}</p>
      <fieldset class="star-pick" data-rate><legend>Your rating</legend>${[5, 4, 3, 2, 1].map((n) => `<label><input type="radio" name="rating" value="${n}" ${r.rating === n ? 'checked' : ''}><span>${stars(n)} ${n} star${n > 1 ? 's' : ''}</span></label>`).join('')}</fieldset>
      <div class="field mt-1"><label for="rv-body">Your review <span class="muted small">(optional)</span></label><textarea id="rv-body" rows="5" maxlength="2000" placeholder="What was helpful? What could be better?">${esc(r.body || '')}</textarea></div>
      <label class="check mt-1"><input type="checkbox" data-rv-name ${r.id && !r.show_name ? '' : 'checked'}> Show my first name and initial (otherwise “A CRDC client”)</label>
      <p class="small muted mt-1">CRDC reads every review before it is published${r.id ? ', so an edited review is hidden until it is checked again' : ''}. Please don’t include phone numbers, emails or other private details.</p>
      <div data-rv-msg></div>`,
    actions: [{ label: 'Cancel', value: null, ghost: true }, {
      label: r.id ? 'Save changes' : 'Send review',
      validate: (d) => {
        if (!$('[name=rating]:checked', d)) { $('[data-rv-msg]', d).innerHTML = '<p class="notice error small" role="alert">Choose a star rating.</p>'; return false; }
        return true;
      },
      collect: (d) => ({ rating: +$('[name=rating]:checked', d).value, body: $('#rv-body', d).value, show_name: $('[data-rv-name]', d).checked }),
    }],
  }).then(async (v) => {
    if (!v) return null;
    try {
      const out = (await invoke('reviews', { action: 'submit', [item.kind === 'course' ? 'registration_id' : 'booking_id']: item.id, ...v })).review;
      toast('Thank you. Your review will show on the website once CRDC has checked it.', 'success');
      return out;
    } catch (e) { showError(e); return null; }
  });
}

export const REVIEW_STATUS = { pending: 'Waiting for approval', approved: 'Published', hidden: 'Hidden by CRDC', removed: 'Removed by CRDC' };
