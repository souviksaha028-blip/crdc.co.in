// FILE #543 · Global search: the header search, quick results and the search results pages · see docs/FILE-MAP.md
/* ==========================================================================
   CRDC — Search (addendum section 3)
   One search for the website (search.html) and one for the administration
   (admin/search.html), both answered by functions/v1/search. The server decides
   what each person may find; this file only shows it.
     quickSearch(input, opts)   results under a search box as you type
     searchPage(mount, opts)    the full results page with filters
   ========================================================================== */
import { esc, url, icon, qs, configNotice } from './components.js';
import { invoke } from './database.js';
import { isConfigured } from './config.js';

const MIN = 2;

/* Pages that are not in the site structure but people look for by name. */
const FIXED_PAGES = [
  ['Contact', 'contact.html', 'Write to CRDC or visit the studio'], ['Frequently asked questions', 'faq.html', 'FAQs'],
  ['Book a consultation', 'booking.html', 'Choose a service, a date and a time'], ['Privacy & terms', 'privacy.html', 'Policies'],
  ['Booking & payment', 'payment-process.html', 'How booking and payment work'], ['Cart', 'cart.html', 'Artworks you are buying'],
  ['My account', 'customer/dashboard.html', 'Bookings, orders, requests and invoices'],
];
const norm = (s) => String(s || '').toLowerCase().normalize('NFKD').replace(/[̀-ͯ]/g, '');
const matches = (q, ...fields) => { const words = norm(q).split(/\s+/).filter(Boolean); const hay = norm(fields.join(' ')); return words.every((w) => hay.includes(w)); };

/** Website pages that match (shown with the server's results). */
export const sitePages = (q) => FIXED_PAGES.filter(([l, , n]) => matches(q, l, n)).map(([title, href, sub]) => ({ title, href, sub, badge: 'Page' }));

/** Ask the server. scope: 'site' | 'admin'. */
export async function runSearch(q, { scope = 'site', type = '', offset = 0 } = {}) {
  return invoke('search', { q, scope, type, offset });
}

const hrefOf = (h) => url(h);
const itemHTML = (it, { quick = false } = {}) => `
  <a class="sr-item${quick ? ' is-quick' : ''}" href="${esc(hrefOf(it.href))}" ${quick ? 'role="option" tabindex="-1"' : ''}>
    ${it.image ? `<img class="sr-thumb" src="${esc(url(it.image))}" alt="" loading="lazy">` : `<span class="sr-thumb is-blank" aria-hidden="true">${esc((it.title || '?').trim().charAt(0).toUpperCase())}</span>`}
    <span class="sr-text"><strong>${esc(it.title)}</strong>${it.sub ? `<span class="sr-sub">${esc(it.sub)}</span>` : ''}</span>
    ${it.badge ? `<span class="sr-badge">${esc(it.badge)}</span>` : ''}
  </a>`;

/** Merge the local page matches into the server's groups (pages first for the admin, last for the website). */
function withLocal(res, local, scope) {
  if (!local?.items?.length) return res;
  const groups = [...(res.groups || [])];
  const same = groups.find((g) => g.key === local.key);
  if (same) { const seen = new Set(same.items.map((i) => i.href)); same.items.push(...local.items.filter((i) => !seen.has(i.href))); same.total = Math.max(same.total, same.items.length); }
  else if (scope === 'admin') groups.unshift({ ...local, total: local.items.length });
  else groups.push({ ...local, total: local.items.length });
  return { ...res, groups };
}

/* ------------------------------------------------------ quick results -- */
/**
 * Results under a search box as the person types.
 *   input   the <input type="search"> (inside a <form>, whose submit opens the full page)
 *   panel   where the results go (an element the caller placed under the input)
 *   opts    { scope, pages: (q) => [{title, href, sub, badge}], pagesKey, pagesLabel, fullHref: (q) => address }
 */
export function quickSearch(input, panel, opts = {}) {
  const scope = opts.scope || 'site';
  const fullHref = opts.fullHref || ((q) => url('search.html') + '?q=' + encodeURIComponent(q));
  let seq = 0; let timer = 0; let last = '';
  panel.setAttribute('role', 'listbox');
  panel.id ||= 'qs-' + Math.random().toString(36).slice(2, 8);
  input.setAttribute('role', 'combobox'); input.setAttribute('aria-autocomplete', 'list'); input.setAttribute('aria-controls', panel.id); input.setAttribute('aria-expanded', 'false');
  input.setAttribute('autocomplete', 'off');
  const show = (html) => { panel.innerHTML = html; panel.hidden = !html; input.setAttribute('aria-expanded', String(!!html)); };
  const options = () => [...panel.querySelectorAll('[role="option"]')];
  const local = (q) => (opts.pages ? { key: opts.pagesKey || 'pages', label: opts.pagesLabel || 'Pages', items: opts.pages(q).slice(0, 5) } : null);

  const draw = (q, res) => {
    const groups = (res.groups || []).filter((g) => g.items.length);
    const more = `<a class="sr-all" role="option" tabindex="-1" href="${esc(fullHref(q))}">${icon.search} See all results for “${esc(q)}”</a>`;
    if (!groups.length) return show(`<p class="sr-state">No results for “${esc(q)}”. Try fewer or different words.</p>${more}`);
    show(groups.map((g) => `<div class="sr-group"><p class="sr-label">${esc(g.label)}${g.total > 3 ? ` <span>${g.total}</span>` : ''}</p>${g.items.slice(0, 3).map((it) => itemHTML(it, { quick: true })).join('')}</div>`).join('') + more);
  };
  const go = async () => {
    const q = input.value.trim();
    if (q === last && !panel.hidden) return;
    last = q;
    if (q.length < MIN) { show(q ? `<p class="sr-state">Type at least ${MIN} letters.</p>` : ''); return; }
    const mine = ++seq;
    const loc = local(q);
    if (!isConfigured()) { draw(q, withLocal({ groups: [] }, loc, scope)); return; }
    show(`<p class="sr-state is-loading" aria-live="polite">Searching…</p>`);
    try {
      const res = await runSearch(q, { scope });
      if (mine === seq) draw(q, withLocal(res, loc, scope));
    } catch (err) {
      if (mine === seq) show(`<p class="sr-state is-error" role="alert">Search is not available right now. ${esc(err?.status === 429 ? 'Please wait a minute and try again.' : 'Please try again.')}</p>`);
    }
  };
  input.addEventListener('input', () => { clearTimeout(timer); timer = setTimeout(go, 220); });
  input.addEventListener('focus', () => { if (input.value.trim().length >= MIN && panel.hidden) { last = ''; go(); } });
  input.addEventListener('keydown', (e) => {
    const list = options(); const i = list.indexOf(document.activeElement);
    if (e.key === 'ArrowDown' && list.length) { e.preventDefault(); list[Math.min(list.length - 1, i + 1)].focus(); }
    if (e.key === 'Escape') { show(''); }
  });
  panel.addEventListener('keydown', (e) => {
    const list = options(); const i = list.indexOf(document.activeElement);
    if (e.key === 'ArrowDown') { e.preventDefault(); list[Math.min(list.length - 1, i + 1)]?.focus(); }
    if (e.key === 'ArrowUp') { e.preventDefault(); if (i <= 0) input.focus(); else list[i - 1].focus(); }
    if (e.key === 'Escape') { show(''); input.focus(); }
  });
  document.addEventListener('click', (e) => { if (!panel.contains(e.target) && e.target !== input) show(''); });
  input.form?.addEventListener('submit', (e) => {
    e.preventDefault();
    const q = input.value.trim(); if (q.length < MIN) { input.focus(); return; }
    location.href = fullHref(q);
  });
  return { close: () => show('') };
}

/* --------------------------------------------------------- full page -- */
/**
 * The results page: a search box, filters by kind of record, and every result with "Show more".
 *   opts { scope, pages, pagesKey, pagesLabel, base: address of this page }
 */
export async function searchPage(mount, opts = {}) {
  const scope = opts.scope || 'site';
  const state = { q: (qs('q') || '').trim().slice(0, 100), type: qs('type') || '' };
  const placeholder = scope === 'admin' ? 'Customers, bookings, bills, artworks, research…' : 'Artworks, research, collaborators, materials, classes…';
  mount.innerHTML = `<div class="search-page">
    <form class="search-bar" role="search" data-sp-form>
      <label class="visually-hidden" for="sp-q">Search</label>
      <span class="search-bar-icon" aria-hidden="true">${icon.search}</span>
      <input id="sp-q" name="q" type="search" value="${esc(state.q)}" placeholder="${esc(placeholder)}" maxlength="100" autocomplete="off" enterkeyhint="search">
      <button class="btn small" type="submit">Search</button>
    </form>
    ${scope === 'admin' ? '<p class="small muted mt-05">You only see records your permissions allow. Customers, bills and other private records never appear for people who may not open them.</p>' : ''}
    <div class="filters sr-filters" role="toolbar" aria-label="Filter results" data-sp-filters></div>
    <div data-sp-results aria-live="polite"></div></div>`;
  const form = mount.querySelector('[data-sp-form]'); const input = form.q;
  const filters = mount.querySelector('[data-sp-filters]'); const out = mount.querySelector('[data-sp-results]');
  const local = (q) => (opts.pages ? { key: opts.pagesKey || 'pages', label: opts.pagesLabel || 'Pages', items: opts.pages(q) } : null);
  let types = []; let counts = {}; let seq = 0;

  const setUrl = () => {
    const p = new URLSearchParams(); if (state.q) p.set('q', state.q); if (state.type) p.set('type', state.type);
    for (const k of ['design-preview', 'draft-preview']) { const v = new URLSearchParams(location.search).get(k); if (v !== null) p.set(k, v); }   // the Design Studio's previews
    history.replaceState(null, '', location.pathname + (p.toString() ? '?' + p : ''));
    document.title = `${state.q ? `“${state.q}” — ` : ''}Search — CRDC${scope === 'admin' ? ' Admin' : ''}`;
  };
  const drawFilters = () => {
    const lk = opts.pages && opts.pagesKey && !types.some((t) => t.key === opts.pagesKey) ? [{ key: opts.pagesKey, label: opts.pagesLabel || 'Pages' }] : [];
    const all = scope === 'admin' ? [...lk, ...types] : [...types, ...lk];
    const chips = [['', 'All', Object.values(counts).reduce((a, b) => a + b, 0)], ...all.filter((t) => counts[t.key] || t.key === state.type).map((t) => [t.key, t.label, counts[t.key] || 0])];
    filters.innerHTML = state.q.length >= MIN && chips.length > 1 ? chips.map(([k, l, n]) => `<button type="button" class="chip ${k === state.type ? 'is-active' : ''}" data-type="${esc(k)}" aria-pressed="${k === state.type}">${esc(l)}${n ? ` <span class="chip-n">${n}</span>` : ''}</button>`).join('') : '';
  };
  const groupHTML = (g, all) => `<section class="sr-section" data-group="${esc(g.key)}">
      <div class="sr-head"><h2>${esc(g.label)}</h2><span class="small muted">${g.total} ${g.total === 1 ? 'result' : 'results'}</span></div>
      <div class="sr-list">${g.items.map((it) => itemHTML(it)).join('')}</div>
      ${all && g.total > g.items.length && types.some((t) => t.key === g.key) ? `<button type="button" class="link-arrow small" data-type="${esc(g.key)}">Show all ${g.total} ${esc(g.label.toLowerCase())} ${icon.arrow}</button>` : ''}
    </section>`;

  const load = async () => {
    const q = state.q; const mine = ++seq; setUrl();
    if (q.length < MIN) {
      counts = {}; drawFilters();
      out.innerHTML = `<div class="sr-empty"><p>${q ? `Type at least ${MIN} letters to search.` : scope === 'admin' ? 'Search every record you are allowed to see: customers, bookings, requests and commissions, bills, invoices, students, artworks, collaborators and content.' : 'Search artworks, collaborators, research, publications, materials, student work, classes and pages.'}</p></div>`;
      return;
    }
    if (!isConfigured()) {
      const loc = local(q);
      out.innerHTML = configNotice('Search') + (loc?.items.length ? groupHTML({ ...loc, total: loc.items.length }, false) : '');
      return;
    }
    out.innerHTML = `<div class="sr-loading" role="status"><span class="spinner" aria-hidden="true"></span> Searching for “${esc(q)}”…</div>${'<div class="sr-skel"></div>'.repeat(3)}`;
    try {
      const res = await runSearch(q, { scope, type: state.type });
      if (mine !== seq) return;
      types = res.types || [];
      if (!state.type) counts = Object.fromEntries((res.groups || []).map((g) => [g.key, g.total]));
      else if (!Object.keys(counts).length) { const all = await runSearch(q, { scope }).catch(() => null); if (all) counts = Object.fromEntries(all.groups.map((g) => [g.key, g.total])); }
      const loc = local(q);
      if (!state.type && loc?.items.length) counts[loc.key] = Math.max(counts[loc.key] || 0, loc.items.length);
      if (state.type && !types.some((t) => t.key === state.type) && state.type !== loc?.key) { state.type = ''; return load(); }
      drawFilters();
      let groups = res.groups || [];
      const server = (k) => types.some((t) => t.key === k);
      if (!state.type || (loc && state.type === loc.key && server(loc.key))) groups = withLocal(res, loc, scope).groups;
      else if (loc && state.type === loc.key) groups = loc.items.length ? [{ ...loc, total: loc.items.length }] : [];
      if (!groups.length) {
        out.innerHTML = `<div class="sr-empty"><h2>No results for “${esc(q)}”${state.type ? ` in ${esc((types.find((t) => t.key === state.type) || {}).label || 'this section')}` : ''}.</h2>
          <ul class="small muted"><li>Check the spelling, or use fewer words.</li><li>Search by a name, title, code or number.</li>${state.type ? '<li><button type="button" class="link" data-type="">Search everything instead</button></li>' : ''}</ul></div>`;
        return;
      }
      out.innerHTML = groups.map((g) => groupHTML(g, !state.type)).join('');
      if (state.type) {
        const g = groups[0]; let offset = g.items.length;
        const more = () => {
          out.querySelector('[data-more]')?.remove();
          if (offset < g.total) out.insertAdjacentHTML('beforeend', `<p class="mt-1"><button type="button" class="btn ghost small" data-more>Show more (${g.total - offset} left)</button></p>`);
        };
        more();
        out.onclick = async (e) => {
          const b = e.target.closest('[data-more]'); if (!b) return;
          b.disabled = true; b.textContent = 'Loading…';
          try {
            const r = await runSearch(q, { scope, type: state.type, offset });
            const items = r.groups?.[0]?.items || [];
            out.querySelector('.sr-list').insertAdjacentHTML('beforeend', items.map((it) => itemHTML(it)).join(''));
            offset += items.length; if (!items.length) offset = g.total; more();
          } catch (err) { b.disabled = false; b.textContent = 'Could not load more — try again'; }
        };
      } else out.onclick = null;
    } catch (err) {
      if (mine !== seq) return;
      out.innerHTML = `<div class="sr-empty is-error" role="alert"><p>${esc(err?.status === 429 ? 'Too many searches from this connection. Please wait a minute and try again.' : err?.message || 'Search is not available right now.')}</p><button type="button" class="btn small ghost" data-retry>Try again</button></div>`;
    }
  };
  form.addEventListener('submit', (e) => { e.preventDefault(); state.q = input.value.trim().slice(0, 100); state.type = ''; counts = {}; load(); });
  mount.addEventListener('click', (e) => {
    const t = e.target.closest('[data-type]'); if (t) { state.type = t.dataset.type; load(); window.scrollTo({ top: Math.max(0, mount.getBoundingClientRect().top + scrollY - 120), behavior: 'smooth' }); return; }
    if (e.target.closest('[data-retry]')) load();
  });
  if (!state.q) input.focus();
  await load();
}

/** The website's search page (pages/search/search.html). */
export async function render() {
  const view = document.querySelector('[data-view]');
  await searchPage(view.querySelector('.wrap') || view, { scope: 'site', pages: sitePages, pagesKey: 'pages', pagesLabel: 'Pages' });
}
