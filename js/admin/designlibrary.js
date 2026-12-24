// FILE #756 · Design Studio: Saved Designs (page drafts, page templates and published versions in one library) · see docs/FILE-MAP.md
/* ==========================================================================
   CRDC Admin — Saved Designs

   One list in the studio's Page panel with every whole-page design: the
   autosaved drafts, the drafts and templates kept under a name, and the
   published versions of every page. The server side is api/lib/DesignLibrary.php
   (functions/v1/studio, library_*).

   The small pictures are the real pages: a frame of the page at computer width,
   drawn with that design (js/design.js, ?design-thumb). They load one after the
   other, only while they are in view, so a long list does not open dozens of
   pages at once. Looking at a design never changes it.
   ========================================================================== */
import { $, $$, esc, url, toast, showError, confirmDialog, dialog } from '../components.js';
import { GROUPS, SITE_PAGES } from '../sitepages.js';
import { pageDef } from '../design.js';

const TYPE = { draft: 'Draft', template: 'Template', published: 'Published version' };
const STATUS = { saved: '', autosaved: 'Saved by itself while you work', draft: 'Saved for approval', withdrawn: 'Withdrawn from approval', changes_requested: 'The administrator asked for corrections', pending: 'Waiting for approval', live: 'On the website now', earlier: 'Earlier version' };
const SORTS = [['updated', 'Recently modified'], ['name', 'Name (A to Z)'], ['created', 'Newest first (created)'], ['oldest', 'Oldest first (created)']];
const STEP = 24;
const THUMB_W = 1200;
const when = (d) => new Date(d).toLocaleString([], { day: 'numeric', month: 'short', year: 'numeric', hour: 'numeric', minute: '2-digit' });

/**
 * api: { studio(action, body), askName(title, value, text, ok), page() the page's id, pages() created pages, canEdit(), isAdmin(),
 *   openRef() the design being edited, open(design), current() { name, data }, flush(ref) saves open work first (false: stop),
 *   settle() saves the page's draft that is open,
 *   renamed(ref, name), removed(ref), applied({ page, how }) }
 */
export function savedDesigns(api) {
  const root = document.createElement('div'); root.className = 'sd';
  const V = { q: '', type: '', sort: 'updated', shown: STEP, list: null, deleted: [], error: '', busy: false };
  const pageName = (d) => d.page_name || pageDef(d.page)?.name || d.page;
  const nameOf = (d) => d.name || pageName(d);
  const byRef = (ref) => V.list?.find((x) => x.ref === ref);

  // ---------------------------------------------------------- thumbnails --
  /* One page is loaded at a time. Pictures out of view give their frame back when there are many. */
  const T = { queue: [], busy: false, data: new Map(), eye: null };
  const KEEP = matchMedia('(max-width: 700px)').matches ? 4 : 8;
  const keyOf = (d, page) => `${d.ref}|${d.version ?? ''}|${d.updated_at}|${page || ''}`;
  async function design(d, page) {
    const k = keyOf(d, page);
    if (!T.data.has(k)) { if (T.data.size > 60) T.data.delete(T.data.keys().next().value); T.data.set(k, (await api.studio('library_get', { ref: d.ref, ...(page ? { page } : {}) })).design); }
    return T.data.get(k);
  }
  /** Draw a design into a box, as the page looks on a computer. page: the page it is for, when that is not its own. */
  async function drawThumb(box, d, page = null) {
    const id = page || d.page; const def = pageDef(id); const say = (t) => { box.innerHTML = `<span class="sd-thumb-note">${esc(t)}</span>`; };
    if (d.page_gone && !page) return say('This page was deleted');
    if (!def) return say('No picture');
    say('Loading…');
    let full; try { full = await design(d, page); } catch (err) { return say(err.message); }
    if (!box.isConnected) return;
    const f = document.createElement('iframe'); f.tabIndex = -1; f.setAttribute('aria-hidden', 'true'); f.title = '';
    const fit = () => { const k = box.clientWidth / THUMB_W; f.style.width = `${THUMB_W}px`; f.style.height = `${Math.ceil(box.clientHeight / k)}px`; f.style.transform = `scale(${k})`; };
    await new Promise((done) => {
      const end = (good) => { clearTimeout(late); removeEventListener('message', heard); if (good) { box.querySelector('.sd-thumb-note')?.remove(); box.dataset.on = '1'; } else { f.remove(); if (box.isConnected) say('No picture'); } done(); };
      const heard = (e) => {
        if (e.origin !== location.origin || e.source !== f.contentWindow || e.data?.type !== 'crdc-design-ready') return;
        f.contentWindow.postMessage({ type: 'crdc-design', design: full.data }, location.origin); f.style.opacity = '1'; setTimeout(() => end(true), 500);
      };
      const late = setTimeout(() => end(false), 15000);
      addEventListener('message', heard);
      f.src = `${url(def.file)}${def.file.includes('?') ? '&' : '?'}design-preview=1&design-thumb=1`; box.append(f); fit();
    });
  }
  const inView = (b) => { const r = b.getBoundingClientRect(); const p = root.parentElement?.getBoundingClientRect(); return p && r.bottom > p.top - 60 && r.top < p.bottom + 60; };
  async function next() {
    if (T.busy) return;
    const b = T.queue.find((x) => x.isConnected && inView(x)); T.queue = b ? T.queue.filter((x) => x !== b && x.isConnected) : [];
    if (!b) return;
    T.busy = true;
    const on = $$('[data-sd-thumb][data-on]', root).filter((x) => !inView(x));
    for (const x of on.slice(0, Math.max(0, $$('[data-sd-thumb][data-on]', root).length - KEEP + 1))) { delete x.dataset.on; x.innerHTML = ''; }
    const d = byRef(b.closest('[data-sd-ref]')?.dataset.sdRef);
    try { if (d) await drawThumb(b, d); } catch { /* the card still says what it is */ }
    T.busy = false; next();
  }
  const look = () => { for (const b of $$('[data-sd-thumb]', root)) if (!b.dataset.on && !b.querySelector('iframe') && !T.queue.includes(b) && inView(b)) T.queue.push(b); next(); };
  let lookTimer = null; const lookSoon = () => { clearTimeout(lookTimer); lookTimer = setTimeout(look, 150); };

  // ---------------------------------------------------------------- list --
  function chosen() {
    const q = V.q.trim().toLowerCase();
    const l = (V.list || []).filter((d) => (!V.type || d.type === V.type) && (!q || `${d.name || ''} ${pageName(d)}`.toLowerCase().includes(q)));
    const by = { updated: (a, b) => b.updated_at.localeCompare(a.updated_at), created: (a, b) => b.created_at.localeCompare(a.created_at), oldest: (a, b) => a.created_at.localeCompare(b.created_at),
      name: (a, b) => nameOf(a).localeCompare(nameOf(b), undefined, { numeric: true, sensitivity: 'base' }) || b.updated_at.localeCompare(a.updated_at) }[V.sort];
    return l.sort(by);
  }
  const btn = (act, label, title = '', cls = 'ghost', off = false) => `<button type="button" class="btn small ${cls}" data-sd="${act}" ${title ? `title="${esc(title)}"` : ''} ${off ? 'disabled' : ''}>${label}</button>`;
  /** What is being edited: a design of this list, or the page itself (its draft, or without one the published page). */
  const isOpen = (d) => { const ref = api.openRef(); return d.ref === ref || (ref.startsWith('draft:') && !byRef(ref) && d.status === 'live' && d.page === api.page()); };
  function card(d) {
    const open = isOpen(d); const can = api.canEdit(); const st = STATUS[d.status] ?? ''; const tpl = d.type === 'template';
    const more = [btn('preview', 'Preview ↗', 'See it as a whole page in a new tab. Nothing changes.'),
      can && d.may_change ? btn('rename', 'Rename') : '', can ? btn('duplicate', 'Duplicate', 'A copy of this design in Saved Designs') : '',
      can ? btn('draft', 'Save as a new draft') : '', can ? btn('template', 'Save as a template', 'For use on any page, by everyone who designs') : '',
      can && api.isAdmin() && d.status === 'earlier' && !d.page_gone ? btn('restore', 'Restore on the website', 'Put this version back on its page') : '',
      can && d.may_delete ? btn('delete', 'Delete', '', 'ghost danger') : ''].join('');
    return `<li class="sd-card ${open ? 'is-open' : ''}" data-sd-ref="${esc(d.ref)}" ${open ? 'aria-current="true"' : ''}>
      <button type="button" class="sd-thumb" data-sd="open" aria-label="Open “${esc(nameOf(d))}”" ${d.page_gone ? 'disabled' : ''}><span class="sd-thumb-in" data-sd-thumb></span></button>
      <div class="sd-info"><strong class="sd-name">${esc(nameOf(d))}</strong>
        <span class="sd-tags"><span class="sd-type is-${d.type}">${TYPE[d.type]}</span>${open ? '<span class="sd-type is-now">Open now</span>' : ''}${d.status === 'live' ? '<span class="sd-type is-live">Live</span>' : ''}</span>
        <span class="small">${d.name ? `${tpl ? 'Made from' : 'Page'}: ${esc(pageName(d))}` : ''}${d.page_gone ? ' (deleted page)' : ''}</span>
        <span class="small muted">${V.sort === 'created' || V.sort === 'oldest' ? `Created ${esc(when(d.created_at))}` : `${d.type === 'published' ? 'Published' : 'Changed'} ${esc(when(d.updated_at))}`}${d.by && d.type !== 'draft' ? ` · ${esc(d.by)}` : ''}</span>
        ${d.trace ? `<span class="small sd-from"><strong>${d.trace.state === 'published' ? 'Approved work, published' : 'Approved draft'} ${esc(d.trace.code)}</strong><br>Made by ${esc(d.trace.person.name)} (${esc(d.trace.person.code)})${d.trace.group ? `, group ${esc(d.trace.group.code)}` : ''}${d.trace.job ? `, ${esc(d.trace.job.code)}` : ''}<br><button type="button" class="link small" data-sd-trace="${esc(d.trace.id)}">Where it comes from</button></span>` : ''}
        ${st ? `<span class="small muted">${esc(st)}${d.status === 'pending' && d.by ? ` · ${esc(d.by)}` : ''}</span>` : ''}</div>
      <div class="sd-acts">${open ? '' : btn('open', d.type === 'published' || (tpl && !d.may_change) || !can ? 'Open' : 'Open and edit', '', '', d.page_gone)}${can ? btn('use', 'Use on a page…') : ''}
        <details class="sd-more"><summary class="btn small ghost">More</summary><div>${more}</div></details></div></li>`;
  }
  const chips = () => [['', 'All'], ['draft', 'Drafts'], ['template', 'Templates'], ['published', 'Published']].map(([k, l]) => `<button type="button" data-sd-type="${k}" aria-pressed="${V.type === k}">${l} <small>${(V.list || []).filter((d) => !k || d.type === k).length}</small></button>`).join('');
  function drawList() {
    const box = $('[data-sd-list]', root); if (!box) return;
    $('[data-sd-chips]', root).innerHTML = chips();
    if (!V.list) { box.innerHTML = `<p class="muted">${V.error ? '' : 'Loading…'}</p>${V.error ? `<p class="notice warn small">${esc(V.error)} <button type="button" class="link" data-sd-again>Try again</button></p>` : ''}`; return; }
    const l = chosen();
    // A card that stays where it is keeps its picture (a frame that is moved loads its page again), also while a search hides it.
    let ul = $('.sd-list', box); if (!ul) { ul = document.createElement('ul'); ul.className = 'sd-list'; box.replaceChildren(ul); }
    while (ul.nextSibling) ul.nextSibling.remove();
    const old = new Map([...ul.children].map((x) => [x.dataset.sdRef, x])); const all = new Set(V.list.map((x) => x.ref)); const wanted = new Set(l.slice(0, V.shown).map((x) => x.ref));
    for (const [ref, x] of old) if (!all.has(ref)) x.remove(); else x.hidden = !wanted.has(ref);
    let cur = ul.firstElementChild;
    for (const d of l.slice(0, V.shown)) {
      const html = card(d); const was = old.get(d.ref); let el = was;
      if (!was || was._html !== html || was._key !== keyOf(d)) {
        const x = document.createElement('template'); x.innerHTML = html; const made = x.content.firstElementChild; made._html = html; made._key = keyOf(d);
        if (was && was._key === made._key) { for (const [k, v] of [['.sd-info'], ['.sd-acts']].map(([s]) => [s, $(s, made)])) $(k, was).replaceWith(v); was.className = made.className; was.toggleAttribute('aria-current', made.hasAttribute('aria-current')); was._html = html; }
        else { if (was) { if (cur === was) cur = was.nextElementSibling; was.remove(); } el = made; }
      }
      while (cur && cur !== el && cur.hidden) cur = cur.nextElementSibling;
      if (cur === el) { cur = cur.nextElementSibling; continue; }
      if (el.parentElement) { const t = $('[data-sd-thumb]', el); delete t.dataset.on; t.innerHTML = ''; }
      ul.insertBefore(el, cur);
    }
    if (!l.length) box.insertAdjacentHTML('beforeend', `<p class="notice info small">${V.list.length ? 'No saved design fits this search.' : 'Nothing is saved yet. Your drafts appear here by themselves while you work; the buttons above keep a design under a name.'}</p>`);
    if (l.length > V.shown) box.insertAdjacentHTML('beforeend', `<button type="button" class="btn small ghost" data-sd-more>Show more (${l.length - V.shown})</button>`);
    if (V.deleted.length) box.insertAdjacentHTML('beforeend', `<details class="ds-more sd-gone" ${V.goneOpen ? 'open' : ''}><summary>Deleted designs (${V.deleted.length})</summary><ul class="plain-list">${V.deleted.map((x) => `<li class="flex between"><span>${esc(nameOf(x))} <span class="small muted">${TYPE[x.type]} · ${esc(when(x.updated_at))}</span></span><button type="button" class="link small" data-sd-back="${esc(x.ref)}">Restore</button></li>`).join('')}</ul></details>`);
    lookSoon();
  }
  function draw() {
    const can = api.canEdit();
    root.innerHTML = `<h3 class="sd-title">Saved designs</h3>
      <p class="small muted">Drafts, templates and published versions of every page. Opening or previewing one changes nothing on the website.</p>
      ${can ? `<div class="sd-save"><span class="small">Keep what is open now as:</span>${btn('keep-draft', 'New draft', 'A copy under its own name; what is open stays as it is')}${btn('keep-template', 'Template', 'For use on any page, by everyone who designs')}</div>` : ''}
      <input type="search" data-sd-q placeholder="Search by design or page name" aria-label="Search saved designs" value="${esc(V.q)}">
      <div class="sd-chips" role="group" aria-label="Show" data-sd-chips></div>
      <label class="sd-sort small">Sort by <select data-sd-sort>${SORTS.map(([k, l]) => `<option value="${k}" ${V.sort === k ? 'selected' : ''}>${l}</option>`).join('')}</select></label>
      <div data-sd-list aria-live="polite"></div>`;
    drawList();
  }
  async function refresh() {
    try { const r = await api.studio('library'); V.list = r.designs; V.deleted = r.deleted; V.error = ''; } catch (err) { if (!V.list) V.error = err.message; else showError(err); }
    drawList();
  }

  // ----------------------------------------------------------- use a design --
  const optList = (sel) => {
    const mine = api.pages(); const o = (id, n) => `<option value="${esc(id)}" ${id === sel ? 'selected' : ''}>${esc(n)}</option>`;
    return `${mine.length ? `<optgroup label="Your pages">${mine.map((x) => o(`page:${x.slug}`, x.title)).join('')}</optgroup>` : ''}${GROUPS.filter(([g]) => g !== 'custom').map(([g, l]) => `<optgroup label="${esc(l.replace(/ \(.*/, ''))}">${SITE_PAGES.filter((x) => x[3] === g).map(([id, , n]) => o(id, n)).join('')}</optgroup>`).join('')}`;
  };
  const labelOf = (id) => api.pages().find((x) => `page:${x.slug}` === id)?.title || pageDef(id)?.name || id;
  /** Where a design goes, with a picture of the result; the last step asks again before anything is replaced. */
  async function use(d, how0 = 'draft') {
    if (!(await api.flush(d.ref))) return;
    d = byRef(d.ref) || d;
    const admin = api.isAdmin(); const start = d.page_gone ? 'home' : d.type === 'template' ? api.page() : d.page;
    const hows = [['draft', 'As my draft of that page', 'Visitors see nothing of it until it is published.'], ...(admin ? [['live', 'On the website now', 'Replaces the page for every visitor at once.']] : []),
      ['saved', 'As a new saved draft for that page', 'Only goes into Saved Designs. No page changes.'], ...(admin ? [['new', 'As a new page', 'A new page that starts unpublished.']] : [])];
    const wait = dialog({ title: `Use “${nameOf(d)}”`,
      body: `<div class="sd-use"><div class="sd-use-form"><fieldset class="sd-hows"><legend>How</legend>${hows.map(([k, l, t]) => `<label><input type="radio" name="sd-how" value="${k}" ${k === how0 ? 'checked' : ''}><span><strong>${l}</strong><small>${t}</small></span></label>`).join('')}</fieldset>
        <div class="field" data-sd-to><label for="sd-page">Page</label><select id="sd-page" data-sd-page>${optList(start)}</select></div>
        <div class="field" data-sd-title hidden><label for="sd-name">Name</label><input id="sd-name" maxlength="80" data-sd-name></div>
        <p class="small" data-sd-what></p></div>
        <div class="sd-use-pic"><span class="sd-thumb-in" data-sd-pic></span><a class="small" target="_blank" rel="noopener" data-sd-see>See it as a whole page ↗</a></div></div>`,
      actions: [{ label: 'Cancel', value: null, ghost: true }, { label: 'Continue', validate: (m) => { const n = $('[data-sd-name]', m); if (!n.closest('[hidden]') && !n.value.trim()) { n.focus(); return false; } return true; },
        collect: (m) => ({ how: $('[name="sd-how"]:checked', m).value, page: $('[data-sd-page]', m).value, title: $('[data-sd-name]', m).value.trim() }) }] });
    const m = $$('dialog.modal').at(-1); m.classList.add('sd-dialog'); let turn = 0; let named = false;
    const show = async (picture) => {
      const how = $('[name="sd-how"]:checked', m).value; const page = $('[data-sd-page]', m).value; const same = page === d.page && !d.page_gone; const n = $('[data-sd-name]', m);
      $('[data-sd-to]', m).hidden = how === 'new'; $('[data-sd-title]', m).hidden = !['new', 'saved'].includes(how);
      if (!named) n.value = how === 'new' ? `${nameOf(d)} (new page)`.slice(0, 80) : `${labelOf(page)}: ${nameOf(d)}`.slice(0, 80);
      const see = $('[data-sd-see]', m); see.hidden = how === 'new'; see.href = previewUrl(d, page);
      const target = how === 'new' ? null : page; const box = $('[data-sd-pic]', m); const what = $('[data-sd-what]', m);
      const base = how === 'new' ? 'The new page gets this design with its own heading. What a page shows from its records (artworks, lists, forms) stays with that page.'
        : same ? 'The page gets this design exactly as it was saved.' : `“${labelOf(page)}” keeps its own heading words and everything it shows from its records. Its colours, fonts and added sections are replaced by this design’s. No other page changes.`;
      what.textContent = base;
      if (!picture) return;
      const my = ++turn;
      if (target === null) { box.innerHTML = ''; await drawThumb(box, d); return; }
      const t = document.createElement('span'); t.className = 'sd-thumb-in'; t.dataset.sdPic = ''; box.replaceWith(t); await drawThumb(t, d, same ? null : page);
      if (my !== turn || !m.isConnected || same) return;
      const left = T.data.get(keyOf(d, page))?.left_out; if (left) what.textContent = `${base} ${left === 1 ? 'One part belongs' : `${left} parts belong`} to “${pageName(d)}” alone and cannot be taken along.`;
    };
    m.addEventListener('change', (e) => { if (e.target.matches('[data-sd-page]')) show(true); else if (e.target.matches('[name="sd-how"]')) show(e.target.value === 'new' || !!m._new); m._new = $('[name="sd-how"]:checked', m).value === 'new'; });
    m.addEventListener('input', (e) => { if (e.target.matches('[data-sd-name]')) named = true; });
    show(true);
    const v = await wait; if (!v) return;
    const to = labelOf(v.page); const drafted = V.list?.some((x) => x.ref === `draft:${v.page}`);
    if (v.how === 'live' && !(await confirmDialog(`Replace “${to}” on the website?`, 'Every visitor sees the new design at once. The design that is there now stays in Saved Designs and in the version history, so you can restore it.', 'Replace the page'))) return;
    if (v.how === 'draft' && drafted && d.ref !== `draft:${v.page}` && !(await confirmDialog(`Replace your draft of “${to}”?`, 'You already have a draft of this page. It is kept in Saved Designs under its own name, and this design takes its place. Visitors see no change.', 'Replace my draft'))) return;
    if (v.how === 'draft' && !drafted && !(await confirmDialog(`Use this design for “${to}”?`, `It becomes your draft of “${to}” and opens there. The page on the website does not change until you ${admin ? 'publish it' : 'submit it and it is approved'}.`, 'Use it'))) return;
    if (!(await api.settle())) return;
    const r = await api.studio('library_apply', { ref: d.ref, how: v.how, ...(v.how === 'new' ? {} : { page: v.page }), ...(v.title ? { title: v.title } : {}), keep_name: `${to}: draft kept ${when(new Date())}`.slice(0, 80) });
    toast(v.how === 'new' ? `“${r.title}” was created. It is not published yet.` : v.how === 'saved' ? `Saved as “${r.design.name}”.` : v.how === 'live' ? `“${to}” now shows this design.` : `This design is now your draft of “${to}”.${r.kept ? ` The draft before it is kept as “${r.kept}”.` : ''}`, 'success');
    await api.applied({ page: r.page, how: v.how }); if (root.isConnected) await refresh();
  }
  const previewUrl = (d, page = null) => { const id = page || d.page; const f = url(pageDef(id).file); return `${f}${f.includes('?') ? '&' : '?'}draft-preview=${encodeURIComponent(`${d.ref}@${id}`)}`; };

  // -------------------------------------------------------------- actions --
  async function keep(kind) {
    const c = api.current();
    const name = await api.askName(kind === 'template' ? 'Save as a template' : 'Save as a new draft', c.name.slice(0, 80), kind === 'template' ? 'The whole page design is kept as a template. Everyone who designs can use it on any page; the page itself does not change.' : 'The whole page design is kept under this name, only for you. What is open now stays as it is.', 'Save');
    if (!name) return;
    await api.studio('library_save', { kind, name, page: api.page(), data: c.data });
    toast(`“${name}” is in Saved Designs.`, 'success'); await refresh();
  }
  async function act(a, d) {
    if (a === 'open') return isOpen(d) ? undefined : api.open(d);
    if (a === 'use') return use(d);
    if (a === 'restore') return use(d, 'live');
    if (a === 'preview') {
      if (d.page_gone) return toast('This page was deleted. Choose “Use on a page” to see the design on another one.');
      const w = window.open('', 'crdc-preview'); if (!w) return toast('The browser blocked the preview tab. Allow pop-ups for this website, then try again.');
      if (!(await api.flush(d.ref))) return w.close(); w.location.href = previewUrl(d); return;
    }
    if (a === 'rename') {
      const name = await api.askName(`Rename “${nameOf(d)}”`, nameOf(d), 'Only the name in Saved Designs changes.', 'Rename'); if (!name || name === d.name) return;
      await api.studio('library_rename', { ref: d.ref, name }); api.renamed(d.ref, name); return refresh();
    }
    if (['duplicate', 'draft', 'template'].includes(a)) {
      const kind = a === 'duplicate' ? (d.type === 'template' ? 'template' : 'draft') : a;
      const name = await api.askName({ duplicate: 'Duplicate this design', draft: 'Save as a new draft', template: 'Save as a template' }[a], `${nameOf(d).slice(0, 72)}${a === 'duplicate' ? ' (copy)' : ''}`,
        `“${nameOf(d)}” stays as it is; ${kind === 'template' ? 'the new template can be used on any page by everyone who designs.' : 'the new draft is only for you.'}`, 'Save'); if (!name) return;
      if (!(await api.flush(d.ref))) return;
      await api.studio('library_copy', { ref: d.ref, kind, name }); toast(`“${name}” is in Saved Designs.`, 'success'); return refresh();
    }
    if (a === 'delete') {
      const auto = d.status === 'autosaved';
      if (!(await confirmDialog(`Delete “${nameOf(d)}”?`, `${auto ? `Your unpublished changes to “${pageName(d)}” are taken away; the page on the website stays as it is.` : d.type === 'published' ? 'It leaves this list. The website does not change, and the version history keeps it.' : 'No page changes.'} You can bring it back from “Deleted designs”.`, 'Delete'))) return;
      await api.studio('library_delete', { ref: d.ref }); toast(`“${nameOf(d)}” was deleted.`, 'success');
      await api.removed(d.ref); return refresh();
    }
  }
  root.addEventListener('click', async (e) => {
    const t = e.target; e.stopPropagation();   // the studio's own buttons have other names
    try {
      const ty = t.closest('[data-sd-type]'); if (ty) { V.type = ty.dataset.sdType; V.shown = STEP; return drawList(); }
      if (t.closest('[data-sd-more]')) { V.shown += STEP; return drawList(); }
      const tr = t.closest('[data-sd-trace]'); if (tr) return (await import('../worktrace.js')).openDraft(tr.dataset.sdTrace, { onChange: refresh });
      if (t.closest('[data-sd-again]')) { V.error = ''; drawList(); return refresh(); }
      const bk = t.closest('[data-sd-back]'); if (bk) { V.goneOpen = V.deleted.length > 1; await api.studio('library_restore', { ref: bk.dataset.sdBack }); toast('Restored.', 'success'); return refresh(); }
      const b = t.closest('[data-sd]'); if (!b || V.busy) return;
      V.busy = true;
      try {
        if (b.dataset.sd.startsWith('keep-')) return await keep(b.dataset.sd.slice(5));
        const d = byRef(b.closest('[data-sd-ref]').dataset.sdRef); if (d) await act(b.dataset.sd, d);
      } finally { V.busy = false; }
    } catch (err) { showError(err); if (err.code === 404) refresh(); }
  });
  for (const type of ['input', 'change']) root.addEventListener(type, (e) => {
    e.stopPropagation();
    if (type === 'input' && e.target.matches('[data-sd-q]')) { V.q = e.target.value; V.shown = STEP; drawList(); }
    if (type === 'change' && e.target.matches('[data-sd-sort]')) { V.sort = e.target.value; V.shown = STEP; drawList(); }
  });
  root.addEventListener('toggle', (e) => { if (e.target.matches('.sd-gone')) V.goneOpen = e.target.open; if (e.target.matches('.sd-more') && e.target.open) $$('.sd-more[open]', root).forEach((x) => { if (x !== e.target) x.open = false; }); }, true);

  return {
    /** Put the library into the panel. It stays as it is while the studio redraws its panel. */
    mount(pane) {
      if (root.parentElement === pane) return;
      pane.replaceChildren(root); pane.removeEventListener('scroll', lookSoon); pane.addEventListener('scroll', lookSoon, { passive: true });
      draw(); refresh();
    },
    redraw: () => { if (root.isConnected) drawList(); }, use: (d) => use(d), act, keep, previewUrl,
  };
}
