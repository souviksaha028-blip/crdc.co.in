// FILE #615 · A page created in the Design Studio: heading from its record, sections from its design (design:page:<address>) · see docs/FILE-MAP.md
/* ==========================================================================
   CRDC — a created page (page.html?p=<address>)

   The administrator creates pages in the Design Studio (functions/v1/pages).
   This page shows one of them: its name and short description in the heading,
   and every section added to it in the Design Studio. A page that is not
   published (or was deleted) shows "not found" to visitors; inside the Design
   Studio's preview (or its Preview website) it is shown so it can be designed before it is published.
   ========================================================================== */
import { $, esc, url, qs } from '../components.js';
import { invoke } from '../database.js';
import { liveDesign, draftTab } from '../design.js';

export async function render() {
  const slug = (qs('p') || '').toLowerCase();
  const preview = (new URLSearchParams(location.search).has('design-preview') && window.parent !== window) || draftTab();
  const main = $('#main');
  let page = null;
  if (/^[a-z0-9][a-z0-9-]{0,59}$/.test(slug)) page = (await invoke('pages', { action: 'get', slug, preview }).catch(() => null))?.page || null;
  if (!page) {
    document.title = 'Page not found — CRDC';
    $('[data-hero-title]', main).textContent = 'Page not found';
    $('[data-hero-lede]', main).innerHTML = `This page does not exist or is not published yet. <a href="${esc(url('index.html'))}">Go to the homepage</a>.`;
    return;
  }
  document.title = `${page.title} — CRDC`;
  const meta = document.querySelector('meta[name="description"]'); if (meta) meta.content = page.description || '';
  $('[data-hero-title]', main).textContent = page.title;
  $('[data-hero-lede]', main).textContent = page.description || '';
  liveDesign(`page:${page.slug}`);
}
