// FILE #603 · Concepts, Research, Journal, Posts, Gallery, Encyclopedia, Library, Interviews · see docs/FILE-MAP.md
/* ==========================================================================
   CRDC — Archive pages
   Research laboratory, research projects, concepts, journal, posts,
   gallery, material encyclopedia and research library.
   ========================================================================== */
import { $, $$, esc, url, thumb, qs, safeHTML, fmtDate, arrowLink, reveal, icon, bindLightbox } from '../components.js';
import { listEntries, getEntry, SEED, invoke } from '../database.js';
import { isConfigured } from '../config.js';
import { leafCard, discs } from './home.js';
import { diaryCard, entryBody, entryDay, entryMedia, entryText, dayLabel } from '../journal-view.js';
import { enhanceVideos } from '../editor/videoplay.js';
import { liveDesign } from '../design.js';

const view = () => $('[data-view]');
const notFound = (what, back, label) => {
  view().innerHTML = `<section class="page-hero"><div class="wrap"><p class="eyebrow">Not found</p><h1>This ${esc(what)} is not in the archive.</h1>
    <p class="lede">It may have been moved, or is not yet published.</p><p class="mt-2">${arrowLink(back, label)}</p></div></section>`;
  document.body.dataset.hero = ''; window.crdcHeaderRefresh?.();
};
const setTitle = (t) => { document.title = `${t} — CRDC`; };

/** Hero used by detail pages (rendered by JS because content is dynamic) */
const detailHero = ({ eyebrow, title, lede, image, crumbs = [] }) => {
  document.body.dataset.hero = image ? 'dark' : '';
  window.crdcHeaderRefresh?.();
  return `
  <header class="page-hero ${image ? 'has-image' : ''}">
    ${image ? `<div class="hero-img"><img src="${esc(url(image))}" alt="" fetchpriority="high"></div>` : ''}
    <div class="wrap">
      <nav class="breadcrumbs" aria-label="Breadcrumb">${crumbs.map(([h, l]) => `<a href="${esc(url(h))}">${esc(l)}</a><span aria-hidden="true">/</span>`).join('')}<span>${esc(eyebrow)}</span></nav>
      <h1 class="reveal">${esc(title)}</h1>${lede ? `<p class="lede reveal">${esc(lede)}</p>` : ''}
    </div>
  </header>`;
};

const galleryGrid = (items, group) => `<div class="masonry">${items.map((g) => `
  <button class="tile tile-free" data-lightbox="${group}" data-src="${esc(url(g.src))}" data-title="${esc(g.title || '')}" data-caption="${esc(g.caption || '')}">
    <img src="${esc(thumb(g.src))}" alt="${esc(g.caption || g.title || '')}" loading="lazy">${g.caption ? `<span class="tile-cap"><span>${esc(g.caption)}</span></span>` : ''}</button>`).join('')}</div>`;

/* ----------------------------------------------------------- concepts --- */
async function concepts() {
  const rows = await listEntries('concepts');
  view().innerHTML = `<section class="section is-ivory"><div class="wrap">
    <div class="concept-grid">${rows.map((c, i) => `
      <a class="concept-card reveal" style="--d:${(i % 4) * 0.06}s" href="${url('concept.html?slug=' + encodeURIComponent(c.slug))}">
        <span class="num">${String(i + 1).padStart(2, '0')}</span>
        ${c.cover ? `<div class="frame ratio-4x5"><img src="${esc(thumb(c.cover))}" alt="" loading="lazy"></div>` : ''}
        <h2>${esc(c.title)}</h2><p>${esc(c.subtitle || c.summary || '')}</p></a>`).join('')}</div>
  </div></section>`;
}

async function concept() {
  const slug = qs('slug');
  const [c, all] = await Promise.all([getEntry('concepts', slug), listEntries('concepts')]);
  if (!c) return notFound('concept', 'concepts.html', 'All concepts');
  setTitle(c.title);
  const i = all.findIndex((x) => x.slug === c.slug);
  const next = all[(i + 1) % all.length];
  view().innerHTML = `${detailHero({ eyebrow: 'Concept', title: c.title, lede: c.subtitle, image: c.cover, crumbs: [['concepts.html', 'Concepts & philosophy']] })}
    <section class="section is-ivory"><div class="wrap wrap-narrow">
      <div class="prose dropcap reveal">${safeHTML(c.body)}</div>
      ${c.gallery?.length ? `<div class="mt-3">${galleryGrid(c.gallery, 'concept')}</div>` : ''}
      ${c.tags?.length ? `<p class="filters mt-2">${c.tags.map((t) => `<span class="chip">${esc(t)}</span>`).join('')}</p>` : ''}
    </div></section>
    ${next && next.slug !== c.slug ? `<a class="next-band is-dark" href="${url('concept.html?slug=' + next.slug)}"><div class="wrap flex between"><span class="eyebrow">Next concept</span><span class="next-title">${esc(next.title)} ${icon.arrow}</span></div></a>` : ''}`;
}

/* ----------------------------------------------------------- research --- */
const EVIDENCE = { hypothesis: 'Hypothesis', observation: 'Experimental observation', conclusion: 'Verified conclusion' };
const legend = () => `<div class="legend"><span><i style="background:var(--ochre)"></i>Hypothesis — a proposition being tested</span><span><i style="background:var(--ultramarine)"></i>Observation — recorded in experiments</span><span><i style="background:var(--malachite)"></i>Verified conclusion — confirmed by repeatable tests</span></div>`;

async function research() {
  const rows = await listEntries('research');
  const absorbed = rows.find((r) => r.slug === 'absorbed-colour-reflected-colour');
  const light = rows.find((r) => r.slug === 'light-and-shadow-past-and-present');
  view().innerHTML = `
    <section class="section is-ivory folio" data-folio="FOLIO 01"><div class="wrap">
      <div class="section-head"><div><p class="eyebrow"><span class="folio-n">01</span> Projects</p><h2>Ongoing and published research.</h2></div><div>${legend()}</div></div>
      <div class="project-list">${rows.map((r, i) => {
        const counts = Object.keys(EVIDENCE).map((k) => [k, (r.data?.findings || []).filter((f) => f.kind === k).length]);
        return `<a class="project-row reveal" href="${url('research-project.html?slug=' + encodeURIComponent(r.slug))}">
          <div class="frame ratio-3x2"><img src="${esc(thumb(r.cover))}" alt="" loading="lazy"></div>
          <div><p class="eyebrow">${String(i + 1).padStart(2, '0')} · ${esc(r.category || '')} · ${esc(r.data?.stage || '')}</p>
            <h3>${esc(r.title)}</h3><p>${esc(r.summary || '')}</p>
            <p class="evidence-counts">${counts.map(([k, n]) => `<span class="ev-dot ${k}">${n} ${k === 'conclusion' ? 'verified' : k === 'hypothesis' ? 'hypotheses' : 'observations'}</span>`).join('')}</p></div>
          <span class="arrow">${icon.arrow}</span></a>`;
      }).join('')}</div>
    </div></section>
    ${absorbed ? `<section class="section is-dark folio" data-folio="FOLIO 02"><div class="wrap">
      <div class="section-head"><div><p class="eyebrow"><span class="folio-n">02</span> Absorbed vs reflected colour</p><h2>What a surface keeps.</h2></div>
        <div><p>${esc(absorbed.summary)}</p><p class="mt-1">${arrowLink('research-project.html?slug=' + absorbed.slug, 'Read the project')}</p></div></div>
      <div class="disc-diagram">${discs()}</div>
      <p class="small muted mt-2">Each disc omits one spectral colour; spun quickly, the remaining six mix optically into the tint shown beneath — recorded as an <em>observation</em>, not yet a verified conclusion.</p>
    </div></section>` : ''}
    ${light ? `<section class="section is-parchment folio" data-folio="FOLIO 03"><div class="wrap split">
      <div class="frame ratio-4x5 reveal"><img src="${esc(thumb(light.cover))}" alt="" loading="lazy"></div>
      <div><p class="eyebrow"><span class="folio-n">03</span> Light and shadow</p><h2 class="reveal">${esc(light.title)}</h2><p class="lede reveal">${esc(light.summary)}</p>
        <p class="mt-2">${arrowLink('research-project.html?slug=' + light.slug, 'Read the project')}</p></div>
    </div></section>` : ''}
    <section class="section is-ivory"><div class="wrap band"><h2>Share or submit research.</h2>
      <div class="flex">${arrowLink('fellowship.html', 'Open submissions')} ${arrowLink('library.html', 'Research library')} ${arrowLink('encyclopedia.html', 'Material encyclopedia')}</div></div></section>`;
}

async function researchProject() {
  const r = await getEntry('research', qs('slug'));
  if (!r) return notFound('research project', 'research.html', 'All research');
  setTitle(r.title);
  const d = r.data || {};
  const findings = d.findings || [];
  const block = (id, title, html) => (html ? `<section class="rp-block reveal" id="${id}"><h2>${esc(title)}</h2>${html}</section>` : '');
  const list = (arr, ordered) => (arr?.length ? `<${ordered ? 'ol' : 'ul'}>${arr.map((x) => `<li>${safeHTML(x)}</li>`).join('')}</${ordered ? 'ol' : 'ul'}>` : '');
  const ev = (kind) => {
    const f = findings.filter((x) => x.kind === kind);
    return `<h3 class="ev-head ${kind}">${EVIDENCE[kind]}s</h3>` + (f.length ? f.map((x) => `<div class="evidence ${kind}"><span class="label">${EVIDENCE[kind]}</span><p>${safeHTML(x.text)}</p></div>`).join('')
      : `<p class="muted small">${kind === 'conclusion' ? 'No verified conclusions yet. Findings are published as they are confirmed.' : 'None recorded.'}</p>`);
  };
  const experiments = (d.experiments || []).map((x, i) => `<div class="experiment"><span class="num">E${i + 1}</span><div><strong>${esc(x.title)}</strong>${x.date ? `<span class="small muted"> · ${esc(fmtDate(x.date))}</span>` : ''}<div class="prose small">${safeHTML(x.body || '')}</div></div></div>`).join('');
  const sections = [
    ['abstract', 'Abstract', r.summary ? `<p class="lede">${esc(r.summary)}</p>` : ''],
    ['questions', 'Research questions', list(d.questions, true)],
    ['background', 'Background', safeHTML(d.background || '')],
    ['methodology', 'Methodology', safeHTML(d.methodology || '')],
    ['materials', 'Materials', list(d.materials)],
    ['experiments', 'Experiments', experiments],
    ['media', 'Documentation', `${d.video ? `<figure class="frame ratio-16x9"><video src="${esc(url(d.video))}" ${d.poster ? `poster="${esc(url(d.poster))}"` : ''} controls preload="none" playsinline></video></figure>` : ''}${r.gallery?.length ? galleryGrid(r.gallery, 'rp') : ''}${(d.diagrams || []).length ? galleryGrid(d.diagrams, 'rp-d') : ''}`],
    ['findings', 'Findings', `${legend()}${ev('observation')}${ev('hypothesis')}${ev('conclusion')}`],
    ['results', 'Results', safeHTML(d.results || '')],
    ['future', 'Future research', safeHTML(d.future || '')],
    ['references', 'References', list(d.references, true)],
  ].filter(([, , html]) => html && html.replace(/<[^>]+>/g, '').trim() || /<(video|img|button)/.test(html));
  view().innerHTML = `${detailHero({ eyebrow: r.category || 'Research', title: r.title, lede: null, image: r.cover, crumbs: [['research.html', 'Laboratory']] })}
    <section class="section is-ivory"><div class="wrap rp-layout">
      <aside class="rp-aside"><div class="sticky">
        <dl class="specs small"><dt>Status</dt><dd>${esc(d.stage || '—')}</dd><dt>Started</dt><dd>${esc(d.started || '—')}</dd>${r.updated_at ? `<dt>Updated</dt><dd>${esc(fmtDate(r.updated_at))}</dd>` : ''}<dt>Field</dt><dd>${esc(r.category || '')}</dd></dl>
        <nav class="rp-nav mt-2" aria-label="Sections">${sections.map(([id, t]) => `<a href="#${id}">${esc(t)}</a>`).join('')}</nav>
      </div></aside>
      <article class="prose rp-body">${sections.map(([id, t, html]) => block(id, t, html)).join('')}</article>
    </div></section>`;
}

/* ------------------------------------------------------------ journal --- */
async function journal() {
  // The Daily Journal: a visual diary, grouped by day (newest first).
  const rows = (await listEntries('journal', { order: 'date' })).sort((a, b) => entryDay(b).localeCompare(entryDay(a)));
  const cats = [...new Set(rows.map((r) => r.category).filter(Boolean))];
  const months = [...new Set(rows.map((r) => entryDay(r).slice(0, 7)).filter(Boolean))];
  const tags = [...new Set(rows.flatMap((r) => r.tags || []))];
  view().innerHTML = `<section class="section is-ivory diary"><div class="wrap">
    <div class="diary-tools">
      <div class="filters" role="toolbar" aria-label="Filter by category"><button class="chip is-active" data-cat="">Everything</button>${cats.map((c) => `<button class="chip" data-cat="${esc(c)}">${esc(c)}</button>`).join('')}</div>
      <div class="diary-tools-row">
        <div class="filters" role="toolbar" aria-label="Filter by media"><button class="chip is-active" data-media="">All entries</button><button class="chip" data-media="image">With photographs</button><button class="chip" data-media="video">With video</button></div>
        <label class="visually-hidden" for="jmonth">Month</label><select id="jmonth" data-month><option value="">All months</option>${months.map((m) => `<option value="${m}">${esc(fmtDate(m + '-01', { month: 'long', year: 'numeric' }))}</option>`).join('')}</select>
        <label class="visually-hidden" for="jsearch">Search the Daily Journal</label><input id="jsearch" class="search-input" type="search" placeholder="Search the Daily Journal">
      </div>
      ${tags.length ? `<div class="filters diary-tags">${tags.map((t) => `<button class="chip small" data-tag="${esc(t)}">#${esc(t)}</button>`).join('')}</div>` : ''}
    </div>
    <div data-list></div><p class="center mt-2"><button class="btn ghost" data-more hidden>Earlier days</button></p>
  </div></section>`;
  const state = { cat: '', month: '', tag: '', q: '', media: '', days: 10 };
  const draw = () => {
    const f = rows.filter((r) => (!state.cat || r.category === state.cat) && (!state.month || entryDay(r).startsWith(state.month)) && (!state.tag || (r.tags || []).includes(state.tag))
      && (!state.media || entryMedia(r).some((m) => m.kind === state.media)) && (!state.q || entryText(r).includes(state.q)));
    const days = [...new Set(f.map(entryDay))];
    const shown = days.slice(0, state.days);
    $('[data-list]').innerHTML = shown.length ? shown.map((d) => {
      const dt = new Date(d + 'T12:00:00');
      return `<section class="diary-day"><header class="diary-date"><span class="dd">${dt.getDate()}</span><span class="mm">${esc(fmtDate(d, { month: 'long', year: 'numeric' }))}</span><span class="ww">${esc(fmtDate(d, { weekday: 'long' }))}</span></header>
        <div class="diary-entries">${f.filter((r) => entryDay(r) === d).map((p) => diaryCard(p, url('post.html?slug=' + encodeURIComponent(p.slug)))).join('')}</div></section>`;
    }).join('') : '<p class="empty">No entries match.</p>';
    $('[data-more]').hidden = days.length <= state.days;
    reveal(view());
  };
  view().addEventListener('click', (e) => {
    if (e.target.closest('[data-more]')) { state.days += 10; return draw(); }
    const b = e.target.closest('[data-cat],[data-tag],[data-media]'); if (!b) return;
    if (b.dataset.cat != null) { state.cat = b.dataset.cat; $$('[data-cat]').forEach((x) => x.classList.toggle('is-active', x === b)); }
    if (b.dataset.media != null) { state.media = b.dataset.media; $$('[data-media]').forEach((x) => x.classList.toggle('is-active', x === b)); }
    if (b.dataset.tag) { state.tag = state.tag === b.dataset.tag ? '' : b.dataset.tag; $$('[data-tag]').forEach((x) => x.classList.toggle('is-active', x.dataset.tag === state.tag)); }
    state.days = 10; draw();
  });
  $('[data-month]').addEventListener('change', (e) => { state.month = e.target.value; state.days = 10; draw(); });
  $('#jsearch').addEventListener('input', (e) => { state.q = e.target.value.trim().toLowerCase(); state.days = 10; draw(); });
  const t = qs('tag'); if (t) { state.tag = t; $$('[data-tag]').forEach((x) => x.classList.toggle('is-active', x.dataset.tag === t)); }
  draw();
}

async function post() {
  const p = await getEntry('journal', qs('slug'));
  if (!p) return notFound('entry', 'journal.html', 'The Daily Journal');
  setTitle(p.title);
  const all = (await listEntries('journal', { order: 'date' })).sort((a, b) => entryDay(b).localeCompare(entryDay(a)));
  const i = all.findIndex((x) => x.slug === p.slug);
  const [newer, older] = [all[i - 1], all[i + 1]];
  const meta = [p.category, dayLabel(entryDay(p)), p.data?.location].filter(Boolean).join(' · ');
  view().innerHTML = `${detailHero({ eyebrow: meta, title: p.title, lede: p.summary, image: p.cover, crumbs: [['journal.html', 'Daily Journal']] })}
    <section class="section is-ivory"><div class="wrap journal-entry">
      ${p.data?.contributor ? `<p class="journal-byline">By ${esc(p.data.contributor)}</p>` : ''}
      <article>${entryBody(p)}</article>
      ${p.tags?.length ? `<p class="filters mt-2 journal-narrow">${p.tags.map((t) => `<a class="chip" href="${url('journal.html?tag=' + encodeURIComponent(t))}">#${esc(t)}</a>`).join('')}</p>` : ''}
      <nav class="post-nav mt-3 journal-narrow">${older ? `<a href="${url('post.html?slug=' + older.slug)}"><span class="eyebrow">Earlier</span>${esc(older.title)}</a>` : '<span></span>'}${newer ? `<a class="right" href="${url('post.html?slug=' + newer.slug)}"><span class="eyebrow">Later</span>${esc(newer.title)}</a>` : ''}</nav>
    </div></section>`;
  bindLightbox(view());
  enhanceVideos(view());
  reveal(view());
}

/* ------------------------------------------------------------ gallery --- */
async function gallery() {
  if (!isConfigured()) return galleryPreview();
  // The gallery collects the pictures of published artworks, exhibitions, commissions, collaborators and
  // gallery posts (api/lib/Gallery.php): each picture once, in CRDC's order, with CRDC's captions.
  // Main filters: whose work (founders, collaborators, student collaborators); then kind, artist and project.
  const f = { group: '', category: '', artist: '', project: '' };
  const want = location.hash.slice(1);
  const first = await invoke('gallery', { action: 'list', limit: 200 });
  const { facets } = first;
  const groups = facets.groups || [];
  if (groups.some((g) => g.key === want)) f.group = want;
  else if (facets.categories.some((c) => c.key === want)) f.category = want;
  const sel = (k, list, all) => (list.length > 1 ? `<select data-gf="${k}" aria-label="${esc(all)}"><option value="">${esc(all)}</option>${list.map(([v, l]) => `<option value="${esc(v)}" ${f[k] === v ? 'selected' : ''}>${esc(l)}</option>`).join('')}</select>` : '');
  view().innerHTML = `<section class="section is-ivory"><div class="wrap">
    <div class="filters" role="toolbar" aria-label="Whose work"><button class="chip ${f.group ? '' : 'is-active'}" data-grp="">All Gallery</button>${groups.map((g) => `<button class="chip ${f.group === g.key ? 'is-active' : ''}" data-grp="${esc(g.key)}">${esc(g.label)}</button>`).join('')}</div>
    <div class="filters mt-05" role="toolbar" aria-label="Narrow the gallery">${sel('category', facets.categories.map((c) => [c.key, c.label]), 'All kinds')}${sel('artist', facets.artists.map((v) => [v, v]), 'All artists')}${sel('project', facets.projects.map((v) => [v, v]), 'All projects')}</div>
    <div data-grid></div></div></section>`;
  const EMPTY = { founders: 'No founders’ artwork in the gallery yet.', collaborators: 'No collaborators’ artwork in the gallery yet.', students: 'No student collaborators’ work in the gallery yet.' };
  const draw = async () => {
    const r = (f.group || f.category || f.artist || f.project) ? await invoke('gallery', { action: 'list', limit: 200, ...f }) : first;
    $('[data-grid]').innerHTML = r.items.length ? galleryGrid(r.items.map((g) => ({ src: g.src, title: [g.title, g.artist].filter(Boolean).join(' — '), caption: g.caption })), 'gallery') : `<p class="empty">${esc(EMPTY[f.group] || 'Nothing here yet.')}</p>`;
  };
  $$('[data-grp]').forEach((b) => b.addEventListener('click', () => { $$('[data-grp]').forEach((x) => x.classList.toggle('is-active', x === b)); f.group = b.dataset.grp; draw(); history.replaceState(null, '', b.dataset.grp ? '#' + b.dataset.grp : location.pathname); }));
  $$('[data-gf]').forEach((el) => el.addEventListener('change', () => { f[el.dataset.gf] = el.value; draw(); }));
  await draw();
}
/* Preview mode (no database): the sample gallery posts. */
async function galleryPreview() {
  const rows = await listEntries('gallery');
  const cats = SEED.GALLERY_CATEGORIES.filter(([k]) => rows.some((r) => r.category === k));
  view().innerHTML = `<section class="section is-ivory"><div class="wrap">
    <div class="filters" role="toolbar" aria-label="Filter the gallery"><button class="chip is-active" data-cat="">All</button>${cats.map(([k, l]) => `<button class="chip" data-cat="${k}">${esc(l)}</button>`).join('')}</div>
    <div data-grid></div></div></section>`;
  const draw = (cat) => {
    const f = rows.filter((r) => !cat || r.category === cat);
    $('[data-grid]').innerHTML = galleryGrid(f.map((g) => ({ src: g.cover, title: g.title, caption: g.summary })), 'gallery');
  };
  const want = location.hash.slice(1);
  $$('[data-cat]').forEach((b) => b.addEventListener('click', () => { $$('[data-cat]').forEach((x) => x.classList.toggle('is-active', x === b)); draw(b.dataset.cat); history.replaceState(null, '', b.dataset.cat ? '#' + b.dataset.cat : location.pathname); }));
  const pre = $(`[data-cat="${CSS.escape(want)}"]`);
  if (want && pre) pre.click(); else draw('');
}

/* ------------------------------------------------------- encyclopedia --- */
async function encyclopedia() {
  const rows = await listEntries('encyclopedia');
  const cats = [...new Set(rows.map((r) => r.category))];
  view().innerHTML = `<section class="section is-ivory"><div class="wrap">
    <div class="swatches">${rows.map((m) => `<a class="swatch reveal" href="#${esc(m.slug)}"><div class="chipc" style="background:${esc(m.data?.color || '#999')}"></div><strong>${esc(m.title)}</strong><span>${esc(m.category)}</span></a>`).join('')}</div>
  </div></section>
  <section class="section is-parchment"><div class="wrap wrap-narrow">
    ${cats.map((c) => `<h2 class="faq-group">${esc(c)}</h2>${rows.filter((m) => m.category === c).map((m) => `
      <article class="enc-entry reveal" id="${esc(m.slug)}"><div class="enc-chip" style="background:${esc(m.data?.color || '#999')}"></div>
        <div><h3>${esc(m.title)}</h3><div class="prose">${safeHTML(m.body || `<p>${esc(m.summary || '')}</p>`)}</div>
        ${m.data && Object.keys(m.data).some((k) => k !== 'color') ? `<dl class="specs small mt-1">${Object.entries(m.data).filter(([k]) => k !== 'color').map(([k, v]) => `<dt>${esc(k.replace(/_/g, ' '))}</dt><dd>${esc(v)}</dd>`).join('')}</dl>` : ''}</div></article>`).join('')}`).join('')}
  </div></section>`;
}

/* ------------------------------------------------------------ library --- */
async function library() {
  const rows = await listEntries('library');
  view().innerHTML = `<section class="section is-ivory"><div class="wrap wrap-narrow">
    ${rows.length ? `<ul class="library">${rows.map((r) => `<li class="reveal" id="${esc(r.slug)}"><span class="badge info">${esc(r.data?.kind || r.category || 'Item')}</span>
      <div><h3>${r.data?.url ? `<a href="${esc(r.data.url)}" target="_blank" rel="noopener">${esc(r.title)}</a>` : esc(r.title)}</h3>${r.subtitle ? `<p class="muted mt-0">${esc(r.subtitle)}</p>` : ''}<p>${esc(r.summary || '')}</p>
      ${r.data?.file ? `<a class="link-arrow" href="${esc(url(r.data.file))}" target="_blank" rel="noopener">Open document ${icon.arrow}</a>` : ''}</div></li>`).join('')}</ul>` : '<p class="empty">The library is being catalogued.</p>'}
  </div></section>`;
}

/* --------------------------------------------------------- interviews --- */
// Video URLs are converted to privacy-friendly embeds; anything else is a link.
function embed(src) {
  if (!src) return '';
  const yt = src.match(/(?:youtube\.com\/watch\?v=|youtu\.be\/|youtube\.com\/embed\/)([\w-]{6,})/);
  if (yt) return `<div class="embed"><iframe src="https://www.youtube-nocookie.com/embed/${esc(yt[1])}" title="Interview video" loading="lazy" allowfullscreen></iframe></div>`;
  const vm = src.match(/vimeo\.com\/(?:video\/)?(\d+)/);
  if (vm) return `<div class="embed"><iframe src="https://player.vimeo.com/video/${esc(vm[1])}" title="Interview video" loading="lazy" allowfullscreen></iframe></div>`;
  if (/\.(mp4|webm)$/i.test(src)) return `<video class="embed" src="${esc(url(src))}" controls preload="metadata"></video>`;
  return `<a class="link-arrow" href="${esc(src)}" target="_blank" rel="noopener">Watch ${icon.arrow}</a>`;
}
async function interviews() {
  const rows = await listEntries('interviews');
  view().innerHTML = `<section class="section is-ivory"><div class="wrap wrap-narrow">
    ${rows.length ? rows.map((r) => `<article class="interview reveal" id="${esc(r.slug)}">
      ${r.cover ? `<img src="${esc(thumb(r.cover))}" alt="" loading="lazy">` : ''}
      <div><p class="eyebrow">${esc(r.subtitle || '')}</p><h2>${esc(r.title)}</h2>${r.summary ? `<p class="lede">${esc(r.summary)}</p>` : ''}
      ${embed(r.data?.video)}
      ${r.body ? `<details class="transcript"><summary>Read the conversation</summary><div class="prose">${safeHTML(r.body)}</div></details>` : ''}</div>
    </article>`).join('') : `<div class="empty"><p>The first conversations are being recorded.</p><p class="small">Artists, conservators and makers who would like to take part can <a href="${url('contact.html')}">write to CRDC</a>.</p></div>`}
  </div></section>`;
}

const PAGES = { interviews, concepts, concept, research, 'research-project': researchProject, journal, post, gallery, encyclopedia, library };
export async function render(page) {
  if (page === 'gallery') liveDesign('gallery');   // Edit Page Design: the Gallery page's own design
  await PAGES[page]();
  reveal();
}
