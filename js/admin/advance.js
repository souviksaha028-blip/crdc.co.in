// FILE #751 · Advance: homepage pop-up posts and their timing (administrator) · see docs/FILE-MAP.md
/* ==========================================================================
   CRDC Admin — Advance (third addendum §1)
   Pop-up posts for the homepage only: title, text, picture, link, order
   (priority), optional start and end date, draft or published. Above the
   list: when the first pop-up comes, the time between pop-ups, how many in
   one visit and when a visitor may see the same post again.
   The server cleans every post (api/lib/Advance.php) and gives visitors only
   published posts inside their dates (api/lib/Policy.php).
   ========================================================================== */
import { $, esc, url, fmtDate, toast, showError } from '../components.js';
import { must, getSetting, saveSetting } from '../database.js';
import { ctx, area, setActions } from './shell.js';
import { crud } from './crud.js';
import { DEFAULTS, showPopup } from '../advance.js';

const STATUS = [['draft', 'Draft'], ['published', 'Published']];
const REPEAT = [['visit', 'Next visit'], ['day', 'After a day'], ['week', 'After a week'], ['never', 'Never (until the post is changed)']];
const fields = [
  { section: 'Pop-up' },
  { key: 'title', label: 'Title', required: true, full: true },
  { key: 'body', label: 'Text', type: 'textarea', rows: 5, full: true, hint: 'Plain text. Leave an empty line to start a new paragraph. Up to 2,000 characters.' },
  { key: 'image', label: 'Picture', type: 'image', full: true, hint: 'Optional. Upload or choose from the Media Library.' },
  { key: 'image_alt', label: 'Picture description (for screen readers)', full: true },
  { key: 'link_url', label: 'Link', hint: 'A page of this website (e.g. pages/booking/booking.html) or an address starting with https://' },
  { key: 'link_label', label: 'Link button text', hint: 'e.g. Book a place. Empty: “Find out more”.' },
  { section: 'Publishing' },
  { key: 'status', label: 'Status', type: 'select', required: true, options: STATUS },
  { key: 'priority', label: 'Order (lower comes first)', type: 'number' },
  { key: 'starts_at', label: 'Show from (optional)', type: 'datetime' },
  { key: 'ends_at', label: 'Show until (optional)', type: 'datetime' },
];

const live = (r) => r.status === 'published' && (!r.starts_at || Date.parse(r.starts_at) <= Date.now()) && (!r.ends_at || Date.parse(r.ends_at) > Date.now());
const state = (r) => (r.status !== 'published' ? '<span class="badge">Draft</span>'
  : r.ends_at && Date.parse(r.ends_at) <= Date.now() ? '<span class="badge warn">Ended</span>'
  : r.starts_at && Date.parse(r.starts_at) > Date.now() ? '<span class="badge info">Scheduled</span>'
  : '<span class="badge ok">Showing</span>');
const when = (r) => [r.starts_at && `from ${fmtDate(r.starts_at, { dateStyle: 'medium', timeStyle: 'short' })}`, r.ends_at && `until ${fmtDate(r.ends_at, { dateStyle: 'medium', timeStyle: 'short' })}`].filter(Boolean).join(' ') || 'No dates';

function settingsHTML(s) {
  return `<form class="card advance-settings" data-adv-settings>
    <h2 class="h5">When pop-ups appear</h2>
    <p class="small muted">Pop-ups appear on the homepage only, one at a time, in the corner of the page (at the bottom on phones). Visitors close them with the × button or Esc.</p>
    <div class="grid-form mt-1">
      <label class="check full"><input type="checkbox" name="enabled" ${s.enabled ? 'checked' : ''}> Show pop-ups on the homepage</label>
      <label>First pop-up after (seconds)<input name="first_delay" type="number" min="0" max="600" value="${s.first_delay}"><span class="hint">Default 10</span></label>
      <label>Next pop-up after (seconds)<input name="interval" type="number" min="20" max="3600" value="${s.interval}"><span class="hint">Counted from when the visitor closed the last one. Default 120 (2 minutes)</span></label>
      <label>Most pop-ups in one visit<input name="per_visit" type="number" min="1" max="10" value="${s.per_visit}"><span class="hint">Default 3</span></label>
      <label>The same pop-up again <select name="repeat">${REPEAT.map(([k, l]) => `<option value="${k}" ${s.repeat === k ? 'selected' : ''}>${esc(l)}</option>`).join('')}</select></label>
    </div>
    <div class="flex mt-1"><button class="btn small">Save timing</button><span class="small muted" data-adv-saved></span></div>
  </form>`;
}

export async function render() {
  setActions('');
  const root = area();
  if (!ctx.isAdmin()) { root.innerHTML = '<p class="muted">Only the administrator manages the homepage pop-ups.</p>'; return; }
  const s = { ...DEFAULTS, ...(await getSetting('advance').catch(() => ({}))) };
  root.innerHTML = `${settingsHTML(s)}<h2 class="h4 mt-3">Pop-up posts</h2><p class="small muted">Shown in this order (lowest number first). Only published posts inside their dates appear, and each visitor sees a post again only as set above.</p><div data-adv-list></div>`;
  $('[data-adv-settings]', root).addEventListener('submit', async (e) => {
    e.preventDefault();
    const f = e.target;
    const v = { enabled: f.enabled.checked, first_delay: Number(f.first_delay.value), interval: Number(f.interval.value), per_visit: Number(f.per_visit.value), repeat: f.repeat.value };
    try { await saveSetting('advance', v); toast('Timing saved.', 'success'); $('[data-adv-saved]', root).textContent = 'Saved.'; } catch (err) { showError(err); }
  });
  await crud({
    el: $('[data-adv-list]', root), table: 'advance_posts', noun: 'pop-up', fields,
    order: [['priority', true], ['updated_at', false]], defaults: { status: 'draft', priority: 0 },
    columns: [
      { label: 'Pop-up', html: (r) => `${r.image ? `<img class="tthumb" src="${esc(url(r.image))}" alt="">` : ''}${esc(r.title)}` },
      { label: 'Order', html: (r) => String(r.priority ?? 0) },
      { label: 'Status', html: (r) => state(r) },
      { label: 'Dates', html: (r) => `<span class="small">${esc(when(r))}</span>` },
    ],
    extraActions: (r) => `<button class="link small" data-adv-up="${r.id}" aria-label="Move ${esc(r.title)} earlier">↑</button> <button class="link small" data-adv-down="${r.id}" aria-label="Move ${esc(r.title)} later">↓</button> <button class="link small" data-adv-preview="${r.id}">Preview</button>`,
    beforeSave: (v) => { if (v.starts_at && v.ends_at && Date.parse(v.ends_at) <= Date.parse(v.starts_at)) throw new Error('“Show until” must be after “Show from”.'); },
  });
  if (root.dataset.advBound) return;
  root.dataset.advBound = '1';
  root.addEventListener('click', async (e) => {
    const pv = e.target.closest('[data-adv-preview]');
    if (pv) {
      const r = must(await ctx.db.from('advance_posts').select('*').eq('id', pv.dataset.advPreview).single());
      if (!live(r)) toast('Preview only: visitors will not see this until it is published and inside its dates.', 'info');
      return showPopup(r, { live: false });
    }
    const mv = e.target.closest('[data-adv-up], [data-adv-down]');
    if (!mv) return;
    try {
      const all = must(await ctx.db.from('advance_posts').select('id,priority,updated_at').order('priority').order('updated_at', { ascending: false }));
      const id = mv.dataset.advUp || mv.dataset.advDown;
      const i = all.findIndex((x) => x.id === id); const j = i + (mv.dataset.advUp ? -1 : 1);
      if (i < 0 || j < 0 || j >= all.length) return;
      [all[i], all[j]] = [all[j], all[i]];
      // number them 10, 20, 30… in the new order
      for (const [n, x] of all.entries()) if (x.priority !== (n + 1) * 10) must(await ctx.db.from('advance_posts').update({ priority: (n + 1) * 10 }).eq('id', x.id));
      toast('Order saved.', 'success');
      render().catch(showError);
    } catch (err) { showError(err); }
  });
}
