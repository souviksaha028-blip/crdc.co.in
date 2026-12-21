// FILE #546 · "Advance" pop-up posts on the homepage (third addendum §1) · see docs/FILE-MAP.md
/* ==========================================================================
   CRDC — Advance pop-ups (homepage only; js/pages/home.js starts them)
   - The first pop-up comes first_delay seconds after the homepage opens
     (default 10), the next one interval seconds after the visitor closed
     the previous one (default 120). Never two at once.
   - At most per_visit pop-ups in one visit (default 3). A post the visitor
     has seen comes back only after the repeat time: this visit, a day
     (default), a week, or never. Changing a post shows it again.
   - Not while the tab is hidden, a dialog is open or the visitor is typing.
   - A card in the corner (a sheet at the bottom on phones): it never covers
     the page or takes the keyboard focus. Close button and Esc close it.
   Settings: Admin → Advance (site_settings 'advance'). The server only gives
   visitors published posts inside their dates (api/lib/Policy.php).
   ========================================================================== */
import { esc, url, icon } from './components.js';

export const DEFAULTS = { enabled: true, first_delay: 10, interval: 120, per_visit: 3, repeat: 'day' };
const SEEN = 'crdc.advance.seen';      // localStorage: { id: { at, v } }
const VISIT = 'crdc.advance.visit';    // sessionStorage: { count, ids: [] }
const HOLD = { visit: 0, day: 864e5, week: 6048e5 };

const read = (store, key, empty) => { try { return JSON.parse(store.getItem(key) || '') || empty; } catch { return empty; } };
const write = (store, key, v) => { try { store.setItem(key, JSON.stringify(v)); } catch { /* private mode: nothing kept */ } };

/** The pop-up's markup (also used by the admin preview). */
export function popupHTML(p, id = 'advance-pop') {
  const paras = String(p.body || '').split(/\n{2,}/).map((t) => t.trim()).filter(Boolean);
  const external = /^https?:\/\//i.test(p.link_url || '') && !String(p.link_url).startsWith(location.origin);
  return `<aside class="advance-pop" role="dialog" aria-modal="false" aria-labelledby="${id}-t" data-advance-pop>
    <button type="button" class="advance-close" data-advance-close aria-label="Close this message">${icon.close}</button>
    ${p.image ? `<div class="advance-img"><img src="${esc(url(p.image))}" alt="${esc(p.image_alt || '')}"></div>` : ''}
    <div class="advance-body">
      <p class="eyebrow mb-0">CRDC</p>
      <h2 class="advance-title" id="${id}-t">${esc(p.title)}</h2>
      ${paras.map((t) => `<p>${esc(t).replace(/\n/g, '<br>')}</p>`).join('')}
      ${p.link_url ? `<a class="btn small" data-advance-link href="${esc(external ? p.link_url : url(p.link_url))}" ${external ? 'target="_blank" rel="noopener"' : ''}>${esc(p.link_label || 'Find out more')}</a>` : ''}
    </div>
  </aside>`;
}

/** Show one pop-up; resolves when it is closed (or after a link in it is followed). */
export function showPopup(p, { live = true } = {}) {
  return new Promise((resolve) => {
    const holder = document.createElement('div');
    holder.className = 'advance-holder';
    holder.setAttribute('aria-live', 'polite');
    document.body.appendChild(holder);
    holder.innerHTML = popupHTML(p);
    const pop = holder.firstElementChild;
    requestAnimationFrame(() => pop.classList.add('is-in'));
    const close = () => {
      document.removeEventListener('keydown', onKey);
      pop.classList.remove('is-in');
      const done = () => { holder.remove(); resolve(); };
      matchMedia('(prefers-reduced-motion: reduce)').matches ? done() : setTimeout(done, 260);
    };
    const onKey = (e) => { if (e.key === 'Escape' && !document.querySelector('dialog[open]')) close(); };
    document.addEventListener('keydown', onKey);
    pop.addEventListener('click', (e) => {
      if (e.target.closest('[data-advance-close]')) close();
      else if (e.target.closest('[data-advance-link]') && live) setTimeout(close, 50);
    });
  });
}

/** Which posts may still be shown to this visitor, in CRDC's order. */
export function eligible(posts, set, now = Date.now()) {
  const seen = read(localStorage, SEEN, {});
  const visit = read(sessionStorage, VISIT, { count: 0, ids: [] });
  return posts.filter((p) => {
    const s = seen[p.id];
    if (visit.ids.includes(p.id)) return false;               // never twice in one visit
    if (!s || s.v !== p.updated_at) return true;              // new, or changed since it was seen
    if (set.repeat === 'never') return false;
    return now - s.at >= (HOLD[set.repeat] ?? HOLD.day);
  });
}

function markSeen(p) {
  const seen = read(localStorage, SEEN, {});
  seen[p.id] = { at: Date.now(), v: p.updated_at };
  // keep the record small: forget posts seen more than 60 days ago
  for (const [k, v] of Object.entries(seen)) if (Date.now() - (v?.at || 0) > 60 * 864e5) delete seen[k];
  write(localStorage, SEEN, seen);
  const visit = read(sessionStorage, VISIT, { count: 0, ids: [] });
  write(sessionStorage, VISIT, { count: visit.count + 1, ids: [...visit.ids, p.id] });
}

const busy = () => document.hidden || document.querySelector('dialog[open], .lightbox.is-open, .advance-pop')
  || ['INPUT', 'TEXTAREA', 'SELECT'].includes(document.activeElement?.tagName) || document.activeElement?.isContentEditable;

/** Wait seconds of the visitor actually being here, then until nothing else needs them. */
function wait(seconds) {
  return new Promise((resolve) => {
    let left = seconds * 1000; let last = Date.now(); let t = null;
    const tick = () => {
      if (!document.hidden) left -= Date.now() - last;
      last = Date.now();
      if (left <= 0 && !busy()) { document.removeEventListener('visibilitychange', vis); resolve(); return; }
      t = setTimeout(tick, Math.max(250, Math.min(left > 0 ? left : 3000, 3000)));
    };
    const vis = () => { last = Date.now(); };
    document.addEventListener('visibilitychange', vis);
    t = setTimeout(tick, Math.min(left, 3000));
  });
}

/** Start the pop-ups (homepage only). */
export async function start({ getSetting, supabase }) {
  if (document.body.dataset.page !== 'home') return;
  const set = { ...DEFAULTS, ...(await getSetting('advance').catch(() => ({}))) };
  if (!set.enabled) return;
  const db = await supabase();
  const { data, error } = await db.from('advance_posts').select('id,title,body,image,image_alt,link_url,link_label,priority,status,starts_at,ends_at,updated_at').order('priority').order('updated_at', { ascending: false });
  if (error || !data?.length) return;
  // The administrator's own account can read drafts too: the homepage only ever pops up what visitors may see.
  const now = Date.now();
  const live = data.filter((p) => p.status === 'published' && (!p.starts_at || Date.parse(p.starts_at) <= now) && (!p.ends_at || Date.parse(p.ends_at) > now));
  if (!live.length) return;
  let first = true;
  for (;;) {
    const visit = read(sessionStorage, VISIT, { count: 0, ids: [] });
    if (visit.count >= set.per_visit) return;
    const next = eligible(live, set)[0];
    if (!next) return;
    await wait(first ? set.first_delay : set.interval);
    first = false;
    if (document.body.dataset.page !== 'home') return;
    markSeen(next);
    await showPopup(next);
  }
}
