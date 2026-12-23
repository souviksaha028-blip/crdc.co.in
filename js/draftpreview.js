// FILE #554 · Preview Website: the whole website with the designer's unpublished drafts, in one browser tab · see docs/FILE-MAP.md
/* ==========================================================================
   CRDC — Preview Website (Design Studio)

   The studio opens the website with ?draft-preview=1. From then on this tab
   draws the signed-in person's own drafts instead of the published designs, on
   every page they walk to, until "Close preview". The server gives a draft only
   to its owner, so the address shows nothing special to anybody else.
   ?draft-preview=<submission id> shows a design a staff member submitted (administrator).
   ?draft-preview=<ref>@<page> shows one of the Saved Designs on a page (js/admin/designlibrary.js).
   ========================================================================== */
import { esc, url } from './components.js';

const KEY = 'crdc-draft-preview';
/** "1", a submission's id, a saved design and its page, or null when this tab is not a preview. */
export function draftPreview() {
  try {
    if (window.parent !== window) return null;   // the studio's own frame has its own way
    const q = new URLSearchParams(location.search).get('draft-preview');
    if (q && /^(1|[0-9a-f-]{36}|(saved|draft|rev|version|live):[a-z0-9:-]{1,80}@[a-z0-9:-]{1,80})$/.test(q)) sessionStorage.setItem(KEY, q);
    return sessionStorage.getItem(KEY);
  } catch { return null; }
}

/** The design to draw in a preview: { design } (null: nothing unpublished for this page). */
export async function draftDesign(page, key) {
  const mode = draftPreview(); const { invoke } = await import('./database.js');
  try {
    if (mode.includes('@')) {
      const [ref, on] = mode.split('@');
      if (on !== page) { bar(page, 'You left the previewed design: this is the published page.'); return null; }
      const d = (await invoke('studio', { action: 'library_get', ref, page })).design;
      bar(page, `${{ template: 'Template', published: 'Published version' }[d.type] || 'Draft'}${d.name ? ` “${d.name}”` : ''} on this page. Visitors do not see this preview.`, ref);
      return d.data;
    }
    if (mode !== '1') {
      const r = (await invoke('drafts', { action: 'get', id: mode })).revision;
      const mine = r?.kind === 'site_settings' && r.target_id === key;
      bar(page, mine ? 'A submitted design, not published yet.' : 'This page has no change in the submission: this is the published page.');
      return mine ? r.data : null;
    }
    let d = (await invoke('studio', { action: 'draft_get', page })).draft; let what = 'Your draft of this page. Visitors do not see it.';
    if (!d) {   // staff: what they saved or submitted for approval
      const rev = (await invoke('drafts', { action: 'mine', kind: 'site_settings', target_id: key }).catch(() => []))[0];
      if (rev?.data) { d = rev; what = rev.status === 'pending' ? 'Your submitted design, waiting for approval.' : what; }
    }
    bar(page, d ? what : 'No unpublished changes on this page: this is the published page.');
    return d?.data || null;
  } catch (err) {
    bar(page, err.code === 401 || err.code === 403 ? 'Sign in to the Design Studio to see your drafts. This is the published page.' : `The draft could not be loaded (${err.message}). This is the published page.`);
    return null;
  }
}

function bar(page, text, ref = '') {
  document.querySelector('.draft-preview-bar')?.remove();
  const b = document.createElement('div'); b.className = 'draft-preview-bar'; b.setAttribute('role', 'status');
  b.style.cssText = 'position:fixed;left:50%;bottom:12px;transform:translateX(-50%);z-index:9998;display:flex;flex-wrap:wrap;align-items:center;justify-content:center;gap:6px 14px;box-sizing:border-box;width:max-content;max-width:calc(100vw - 24px);padding:10px 16px;border-radius:8px;background:#0d1530;color:#fff;font:500 14px/1.4 system-ui,sans-serif;box-shadow:0 10px 40px -10px rgba(0,0,0,.6)';
  const link = 'color:#e9d9b4;background:none;border:0;padding:6px 0;font:inherit;text-decoration:underline;cursor:pointer';
  b.innerHTML = `<span><strong>Preview.</strong> ${esc(text)}</span><a style="${link}" href="${esc(url(`admin/design.html${page === 'home' ? '' : `?page=${encodeURIComponent(page)}`}`))}">${ref ? 'Open the page in the studio' : 'Edit this page'}</a><button type="button" style="${link}">Close preview</button>`;
  b.querySelector('button').addEventListener('click', () => {
    try { sessionStorage.removeItem(KEY); } catch { /* private mode */ }
    const u = new URL(location.href); u.searchParams.delete('draft-preview'); location.replace(u);
  });
  document.body.append(b);
}
