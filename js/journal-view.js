// FILE #531 · Daily Journal: how an entry and its blocks look on the website (also used for the admin preview) · see docs/FILE-MAP.md
/* ==========================================================================
   A Daily Journal entry is a sequence of blocks (data.blocks), arranged in
   the admin block editor in any order:
     text · heading · image (full / wide / contained) · pair (side by side)
     gallery · video · embed (YouTube / Vimeo) · quote · link
   Older entries without blocks show their rich-text body instead.
   ========================================================================== */
import { esc, url, thumb, safeHTML, fmtDate } from './components.js';
import { videoHTML } from './editor/videoplay.js';

const img = (it, cls = '', group = 'journal') => it?.src ? `<figure class="jb-fig ${cls}">
  <button class="jb-zoom" data-lightbox="${group}" data-src="${esc(url(it.src))}" data-title="" data-caption="${esc(it.caption || '')}">
    <img src="${esc(url(it.src))}" alt="${esc(it.alt || it.caption || '')}" loading="lazy"></button>
  ${it.caption ? `<figcaption>${esc(it.caption)}</figcaption>` : ''}</figure>` : '';

function embed(u) {
  const yt = String(u || '').match(/(?:youtu\.be\/|v=|shorts\/|embed\/)([\w-]{11})/); const vm = String(u || '').match(/vimeo\.com\/(?:video\/)?(\d+)/);
  if (yt) return `<div class="jb-embed"><iframe src="https://www.youtube-nocookie.com/embed/${yt[1]}" allowfullscreen loading="lazy" title="Video"></iframe></div>`;
  if (vm) return `<div class="jb-embed"><iframe src="https://player.vimeo.com/video/${vm[1]}" allowfullscreen loading="lazy" title="Video"></iframe></div>`;
  return '';
}

/** One block as HTML. */
export function blockHTML(b) {
  switch (b?.type) {
    case 'text': return `<div class="jb jb-text prose">${safeHTML(b.html || '')}</div>`;
    case 'heading': return `<h${b.level === 3 ? 3 : 2} class="jb jb-heading">${esc(b.text || '')}</h${b.level === 3 ? 3 : 2}>`;
    case 'image': return `<div class="jb jb-image is-${esc(b.size || 'wide')}">${img(b)}</div>`;
    case 'pair': return `<div class="jb jb-pair">${(b.items || []).slice(0, 2).map((it) => img(it)).join('')}</div>`;
    case 'gallery': return `<div class="jb jb-gallery is-${esc(b.layout || 'grid')}">${(b.items || []).map((it) => img(it)).join('')}</div>`;
    case 'video': return b.src ? `<div class="jb jb-video is-${esc(b.size || 'wide')}">${videoHTML({ src: url(b.src), poster: b.poster ? url(b.poster) : '', recipe: b.recipe, display: b.display, caption: b.caption })}</div>` : '';
    case 'embed': { const e = embed(b.url); return e ? `<div class="jb jb-video is-wide"><figure>${e}${b.caption ? `<figcaption>${esc(b.caption)}</figcaption>` : ''}</figure></div>` : ''; }
    case 'quote': return `<blockquote class="jb jb-quote"><p>${esc(b.text || '')}</p>${b.cite ? `<cite>${esc(b.cite)}</cite>` : ''}</blockquote>`;
    case 'link': return b.url ? `<a class="jb jb-link" href="${esc(b.url)}" ${/^https?:/.test(b.url) ? 'target="_blank" rel="noopener"' : ''}><span class="eyebrow">Link</span><strong>${esc(b.label || b.url)}</strong>${b.note ? `<span>${esc(b.note)}</span>` : ''}</a>` : '';
    default: return '';
  }
}
export const blocksHTML = (blocks = []) => blocks.map(blockHTML).join('');

/** The date a journal entry belongs to (its diary day). */
export const entryDay = (e) => e.data?.date || (e.publish_at || e.created_at || '').slice(0, 10);

/** Every picture and video of an entry (cards, counts, search). */
export function entryMedia(e) {
  const out = [];
  for (const b of e.data?.blocks || []) {
    if (b.type === 'image' && b.src) out.push({ kind: 'image', src: b.src });
    if ((b.type === 'pair' || b.type === 'gallery')) (b.items || []).forEach((it) => it.src && out.push({ kind: 'image', src: it.src }));
    if (b.type === 'video' && b.src) out.push({ kind: 'video', src: b.src, poster: b.poster });
    if (b.type === 'embed' && b.url) out.push({ kind: 'video', src: b.url });
  }
  if (!out.length) (e.gallery || []).forEach((g) => out.push({ kind: 'image', src: typeof g === 'string' ? g : g.src }));
  return out;
}

/** Plain text of an entry (search). */
export function entryText(e) {
  const t = document.createElement('div');
  t.innerHTML = safeHTML((e.data?.blocks || []).map((b) => b.html || b.text || b.caption || '').join(' ') + ' ' + (e.body || ''));
  return `${e.title} ${e.summary || ''} ${e.data?.location || ''} ${(e.tags || []).join(' ')} ${t.textContent}`.toLowerCase();
}

/** A diary card: picture-led, with date, category and what it contains. */
export function diaryCard(e, href) {
  const media = entryMedia(e);
  const cover = e.cover || media.find((m) => m.kind === 'image')?.src || media.find((m) => m.poster)?.poster;
  const vids = media.filter((m) => m.kind === 'video').length;
  const imgs = media.filter((m) => m.kind === 'image').length;
  return `<a class="diary-card reveal ${cover ? '' : 'no-img'}" href="${esc(href)}">
    ${cover ? `<div class="diary-img"><img src="${esc(thumb(cover))}" alt="" loading="lazy">${vids ? '<span class="diary-play" aria-label="Contains video">▶</span>' : ''}</div>` : ''}
    <div class="diary-body"><p class="diary-meta"><span>${esc(e.category || 'Journal')}</span>${e.data?.location ? `<span>${esc(e.data.location)}</span>` : ''}</p>
      <h3>${esc(e.title)}</h3>${e.summary ? `<p>${esc(e.summary)}</p>` : ''}
      <p class="diary-count">${[imgs ? `${imgs} image${imgs > 1 ? 's' : ''}` : '', vids ? `${vids} video${vids > 1 ? 's' : ''}` : '', e.data?.contributor ? `by ${esc(e.data.contributor)}` : ''].filter(Boolean).join(' · ')}</p></div></a>`;
}

/** The body of an entry page (blocks, or the older rich text with its gallery). */
export function entryBody(e) {
  if (e.data?.blocks?.length) return `<div class="journal-blocks">${blocksHTML(e.data.blocks)}</div>`;
  return `<div class="journal-blocks"><div class="jb jb-text prose">${safeHTML(e.body || '')}</div>${(e.gallery || []).length ? blockHTML({ type: 'gallery', items: e.gallery.map((g) => (typeof g === 'string' ? { src: g } : g)) }) : ''}</div>`;
}

export const dayLabel = (d) => fmtDate(d, { weekday: 'long', day: 'numeric', month: 'long', year: 'numeric' });
