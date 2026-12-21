// FILE #606 · Education & workshops · see docs/FILE-MAP.md
/* ==========================================================================
   CRDC — Education & workshops
   Courses are created in Admin → Courses (dates, fees, seats, mode).
   Registration: courses without dates (or free ones) record interest;
   full courses join the waitlist; otherwise the seat is held and paid
   for online. Confirmation only after server-verified payment.
   ========================================================================== */
import { $, esc, url, thumb, money, fmtDate, safeHTML, reveal, notice, showError, setBusy, arrowLink, configNotice } from '../components.js';
import { listCourses } from '../database.js';
import { isConfigured } from '../config.js';
import { currentProfile, loginUrl } from '../session.js';
import { pay } from '../payment.js';

const MODE = { online: 'Online', in_person: 'In person', hybrid: 'Online & in person' };
const view = () => $('[data-view]');

function when(c) {
  if (c.starts_on) return `${fmtDate(c.starts_on)}${c.ends_on && c.ends_on !== c.starts_on ? ' – ' + fmtDate(c.ends_on) : ''}${c.schedule ? ' · ' + c.schedule : ''}`;
  return c.schedule || 'Dates to be announced';
}

export async function render() {
  const courses = await listCourses();
  view().innerHTML = `<section class="section is-ivory"><div class="wrap">
    <div class="course-list">${courses.map((c, i) => `
      <article class="course reveal" id="${esc(c.slug)}">
        ${c.image ? `<div class="frame ratio-4x5"><img src="${esc(thumb(c.image))}" alt="" loading="lazy"></div>` : '<div></div>'}
        <div>
          <p class="eyebrow"><span class="folio-n">${String(i + 1).padStart(2, '0')}</span> ${esc(c.category || 'Course')}</p>
          <h2>${esc(c.title)}</h2><p data-rating-course="${esc(c.id)}" hidden></p><p class="lede">${esc(c.summary || '')}</p>
          ${c.body ? `<div class="prose small">${safeHTML(c.body)}</div>` : ''}
          <dl class="specs mt-1"><dt>Dates</dt><dd>${esc(when(c))}</dd><dt>Mode</dt><dd>${esc(MODE[c.mode] || c.mode)}${c.location ? ' · ' + esc(c.location) : ''}</dd>
            <dt>Fee</dt><dd>${c.fee_paise ? money(c.fee_paise) : 'Free'}</dd>${c.seats ? `<dt>Seats</dt><dd>${esc(c.seats)}</dd>` : ''}</dl>
          <div class="flex mt-2">${c.status === 'closed' ? '<span class="badge sold">Registration closed</span>'
            : `<button class="btn" data-register="${esc(c.id)}">${c.starts_on && c.fee_paise ? `Register — ${money(c.fee_paise)}` : 'Register interest'}</button>`}</div>
          <div data-status="${esc(c.id)}" class="mt-1" aria-live="polite"></div>
          <details class="mt-1" data-course-rev="${esc(c.id)}" hidden><summary>Reviews from past participants</summary><div data-course-rev-box></div></details>
        </div>
      </article>`).join('') || '<p class="empty">New programmes will be announced soon.</p>'}</div>
  </div></section>
  <section class="section is-parchment"><div class="wrap band"><h2>Teaching at your institution?</h2><div class="flex">${arrowLink('collaborations.html', 'Invite CRDC for a workshop')}</div></div></section>`;

  // Ratings and reviews from participants of past runs (approved reviews only; nothing shown when there are none).
  if (isConfigured() && courses.length) {
    import('../reviews.js').then(async ({ loadSummary, ratingLine, reviewsSection }) => {
      const sum = await loadSummary({ courses: courses.map((c) => c.id) });
      for (const c of courses) {
        const h = ratingLine(sum.courses?.[c.id], sum.rule, sum.label); if (!h) continue;
        const el = $(`[data-rating-course="${CSS.escape(c.id)}"]`); el.innerHTML = h; el.hidden = false;
        const d = $(`[data-course-rev="${CSS.escape(c.id)}"]`); d.hidden = false;
        d.addEventListener('toggle', () => { const box = $('[data-course-rev-box]', d); if (d.open && !box.innerHTML) reviewsSection(box, 'course', c.id); });
      }
    }).catch((e) => console.warn(e));
  }

  view().addEventListener('click', async (e) => {
    const b = e.target.closest('[data-register]'); if (!b) return;
    const status = $(`[data-status="${CSS.escape(b.dataset.register)}"]`);
    if (!isConfigured()) { status.innerHTML = configNotice('Course registration'); return; }
    const profile = await currentProfile();
    if (!profile) { location.href = loginUrl(); return; }
    setBusy(b, true, 'Registering…');
    try {
      const r = await pay({ purpose: 'course', course_id: b.dataset.register, name: profile.full_name || '', phone: profile.phone || '' }, { onStatus: (m) => { status.innerHTML = `<p class="small muted">${esc(m)}</p>`; } });
      const st = r.registration?.status || r.status;
      status.innerHTML =
        r.status === 'paid' && st === 'confirmed' ? notice('success', 'Registered. ', `Your seat is confirmed (${r.registration.code}). Details are in your email and account.`)
        : st === 'interest' ? notice('success', 'Interest recorded. ', 'We will email you as soon as dates and registration open.')
        : st === 'waitlist' ? notice('info', 'Waitlisted. ', 'The course is full. You are on the waitlist and will be contacted if a seat opens.')
        : r.status === 'pending' ? notice('info', 'Payment processing. ', 'Your registration is not confirmed until your bank confirms the payment. You will receive an email.')
        : notice('error', 'Not confirmed. ', 'Registration could not be confirmed. Any amount charged will be refunded.');
      b.remove();
    } catch (err) {
      if (err.cancelled) status.innerHTML = notice('info', 'Payment not completed. ', err.message); else showError(err, status);
      setBusy(b, false);
    }
  });
  reveal();
}
