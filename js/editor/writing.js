// FILE #726 · CRDC Creative Editor: writing tools (toolbar, commands, full-screen writing workspace) · see docs/FILE-MAP.md
/* ==========================================================================
   One set of writing tools for every text box of the administration
   (js/admin/ui.js uses the same toolbar), and a full-screen, distraction-free
   workspace (openWriting) with preview, word count and autosave.

   Styles are CSS classes from an approved list (fonts, sizes, colours, line
   spacing), so text always looks like CRDC on the website: see the
   "Writing styles" block in css/style.css.
   ========================================================================== */
import { esc, safeHTML } from '../components.js';

export const FONT_CLASSES = [['', 'Font'], ['ff-display', 'CRDC Matra'], ['ff-serif', 'Cormorant'], ['ff-sans', 'Hanken Grotesk']];
export const SIZE_CLASSES = [['', 'Size'], ['fs-s', 'Small'], ['fs-m', 'Normal'], ['fs-l', 'Large'], ['fs-xl', 'Extra large']];
export const COLOUR_CLASSES = [['', 'Colour'], ['tc-ink', 'Ink'], ['tc-midnight', 'Midnight'], ['tc-ultramarine', 'Ultramarine'], ['tc-gold', 'Gold'], ['tc-cinnabar', 'Cinnabar'], ['tc-malachite', 'Malachite'], ['tc-ochre', 'Ochre'], ['tc-muted', 'Soft grey']];
export const SPACING_CLASSES = [['', 'Line spacing'], ['lh-tight', 'Tight'], ['lh-normal', 'Normal'], ['lh-loose', 'Loose']];

const B = (cmd, label, title) => `<button type="button" data-cmd="${cmd}" title="${esc(title || cmd)}">${label}</button>`;
const S = (cmd, opts) => `<select data-cmd-select="${cmd}" title="${esc(opts[0][1])}">${opts.map(([v, l]) => `<option value="${v}">${esc(l)}</option>`).join('')}</select>`;

/** The writing toolbar (also used inside admin forms). */
export function toolbarHTML({ expand = true, preview = false } = {}) {
  return [
    B('h2', 'H2', 'Heading'), B('h3', 'H3', 'Sub-heading'), B('h4', 'H4', 'Small heading'), B('p', '¶', 'Paragraph'), '<span class="sep"></span>',
    B('bold', '<b>B</b>', 'Bold'), B('italic', '<i>I</i>', 'Italic'), B('underline', '<u>U</u>', 'Underline'), '<span class="sep"></span>',
    B('left', '⟸', 'Align left'), B('center', '≡', 'Centre'), B('right', '⟹', 'Align right'), B('justify', '☰', 'Justify'), '<span class="sep"></span>',
    B('ul', '••', 'Bulleted list'), B('ol', '1.', 'Numbered list'), B('quote', '“ ”', 'Quote'), B('link', 'Link', 'Link'), '<span class="sep"></span>',
    B('image', 'Image', 'Insert image (opens the Creative Editor)'), B('video', 'Video', 'Insert video'), B('caption', 'Caption', 'Caption'), B('table', 'Table', 'Insert table'), B('row', '+Row', 'Add a table row'), '<span class="sep"></span>',
    S('font', FONT_CLASSES), S('size', SIZE_CLASSES), S('colour', COLOUR_CLASSES), S('spacing', SPACING_CLASSES), '<span class="sep"></span>',
    B('up', '↑', 'Move this block up'), B('down', '↓', 'Move this block down'), B('clear', 'Clear', 'Remove formatting'),
    B('html', 'HTML', 'Edit HTML'), preview ? B('preview', 'Preview', 'Preview') : '', expand ? B('expand', '⛶ Writing workspace', 'Open the full-screen writing workspace') : '',
  ].join('');
}

/** The top-level block (paragraph, heading, figure, list…) that holds the cursor. */
function currentBlock(area) {
  const sel = getSelection(); if (!sel.rangeCount) return null;
  let n = sel.anchorNode; if (!n || !area.contains(n)) return null;
  while (n && n.parentNode !== area) n = n.parentNode;
  return n?.nodeType === 1 ? n : null;
}
function selectedHTML() {
  const sel = getSelection(); if (!sel.rangeCount || sel.isCollapsed) return '';
  const div = document.createElement('div'); div.appendChild(sel.getRangeAt(0).cloneContents()); return div.innerHTML;
}
function setClass(el, group, cls) {
  group.forEach(([c]) => c && el.classList.remove(c));
  if (cls) el.classList.add(cls);
  if (!el.className) el.removeAttribute('class');
}

/**
 * Run a toolbar command in a contenteditable area.
 *   upload(accept) → Promise<[{url, kind, poster, recipe, caption, alt}]> (the Creative Editor upload)
 */
export async function writeCommand(area, cmd, { value, upload } = {}) {
  const keep = lastRange.get(area);
  area.focus();
  if (keep && !area.contains(getSelection().anchorNode)) restoreRange(keep);
  const ex = (c, v) => document.execCommand(c, false, v);
  switch (cmd) {
    case 'h2': case 'h3': case 'h4': case 'p': ex('formatBlock', cmd); break;
    case 'quote': ex('formatBlock', 'blockquote'); break;
    case 'bold': case 'italic': case 'underline': ex(cmd); break;
    case 'left': case 'center': case 'right': case 'justify': {
      const b = currentBlock(area); if (b) setClass(b, [['ta-left'], ['ta-center'], ['ta-right'], ['ta-justify']], cmd === 'left' ? '' : `ta-${cmd}`);
      break;
    }
    case 'ul': ex('insertUnorderedList'); break;
    case 'ol': ex('insertOrderedList'); break;
    case 'link': { const u = prompt('Link address (https://… or a page such as research.html)'); if (u) ex('createLink', u); break; }
    case 'clear': ex('removeFormat'); { const b = currentBlock(area); if (b) b.removeAttribute('class'); } break;
    case 'caption': ex('insertHTML', '<figcaption>Caption</figcaption>'); break;
    case 'table': {
      const v = prompt('Rows × columns, for example 3x2', '3x2'); const m = /^(\d+)\s*[x×*]\s*(\d+)$/i.exec(v || ''); if (!m) break;
      const rows = Math.min(30, +m[1]), cols = Math.min(10, +m[2]);
      ex('insertHTML', `<table class="rt-table"><tbody>${Array.from({ length: rows }, (_, i) => `<tr>${Array.from({ length: cols }, () => (i === 0 ? '<th>Heading</th>' : '<td>&nbsp;</td>')).join('')}</tr>`).join('')}</tbody></table><p><br></p>`);
      break;
    }
    case 'row': {
      const sel = getSelection(); const tr = sel.anchorNode?.parentElement?.closest('tr');
      if (tr && area.contains(tr)) { const n = tr.cloneNode(true); n.querySelectorAll('th,td').forEach((c) => { const td = document.createElement('td'); td.innerHTML = '&nbsp;'; c.replaceWith(td); }); tr.after(n); }
      break;
    }
    case 'up': case 'down': {
      const b = currentBlock(area); if (!b) break;
      if (cmd === 'up' && b.previousElementSibling) b.previousElementSibling.before(b);
      if (cmd === 'down' && b.nextElementSibling) b.nextElementSibling.after(b);
      b.scrollIntoView({ block: 'nearest' });
      break;
    }
    case 'font': case 'size': case 'colour': case 'spacing': {
      const group = { font: FONT_CLASSES, size: SIZE_CLASSES, colour: COLOUR_CLASSES, spacing: SPACING_CLASSES }[cmd];
      const html = selectedHTML();
      if (html && cmd !== 'spacing') { if (value) ex('insertHTML', `<span class="${value}">${html}</span>`); else ex('removeFormat'); }
      else { const b = currentBlock(area); if (b) setClass(b, group, value); }
      break;
    }
    case 'image': {
      if (!upload) break;
      const saved = saveRange(area);
      const res = await upload('image/*'); if (!res?.length) break;
      restoreRange(saved);
      ex('insertHTML', res.map((m) => `<figure><img src="${esc(m.url)}" alt="${esc(m.alt || '')}" loading="lazy"><figcaption>${esc(m.caption || 'Caption')}</figcaption></figure>`).join('') + '<p><br></p>');
      break;
    }
    case 'video': {
      const u = prompt('Paste a YouTube or Vimeo link — or leave empty to upload a video file');
      if (u === null) break;
      if (u.trim()) {
        const yt = u.match(/(?:youtu\.be\/|v=|shorts\/)([\w-]{11})/); const vm = u.match(/vimeo\.com\/(\d+)/);
        const html = yt ? `<figure><iframe src="https://www.youtube-nocookie.com/embed/${yt[1]}" allowfullscreen loading="lazy" width="100%" height="420"></iframe></figure>`
          : vm ? `<figure><iframe src="https://player.vimeo.com/video/${vm[1]}" allowfullscreen loading="lazy" width="100%" height="420"></iframe></figure>`
            : `<figure><video src="${esc(u)}" controls preload="metadata"></video></figure>`;
        ex('insertHTML', html); break;
      }
      if (!upload) break;
      const saved = saveRange(area);
      const res = await upload('video/*'); if (!res?.length) break;
      restoreRange(saved);
      ex('insertHTML', res.map((m) => videoFigure(m)).join('') + '<p><br></p>');
      break;
    }
  }
}

/** A <figure> for an uploaded video; edits not yet rendered travel with it in data-recipe. */
export function videoFigure(m) {
  const rec = m.recipe ? ` data-recipe="${esc(JSON.stringify(m.recipe))}"` : '';
  const disp = m.display ? ` data-display="${esc(m.display)}"` : '';
  return `<figure class="rt-video"${disp}><video src="${esc(m.url)}" controls preload="metadata" playsinline${m.poster ? ` poster="${esc(m.poster)}"` : ''}${rec}></video>${m.caption ? `<figcaption>${esc(m.caption)}</figcaption>` : ''}</figure>`;
}

// Remember where the cursor was in each text box, so toolbar menus (which take the focus) still act on it.
const lastRange = new WeakMap();
document.addEventListener('selectionchange', () => {
  const s = getSelection(); if (!s.rangeCount) return;
  const n = s.anchorNode; const el = n && (n.nodeType === 1 ? n : n.parentElement);
  const area = el?.closest?.('[contenteditable="true"]');
  if (area) lastRange.set(area, s.getRangeAt(0).cloneRange());
});
function saveRange(area) { const s = getSelection(); return s.rangeCount && area.contains(s.anchorNode) ? s.getRangeAt(0).cloneRange() : null; }
function restoreRange(r) { if (!r) return; const s = getSelection(); s.removeAllRanges(); s.addRange(r); }

const words = (html) => { const t = document.createElement('div'); t.innerHTML = html; return (t.textContent.trim().match(/\S+/g) || []).length; };

/**
 * Full-screen writing workspace. Resolves to the new HTML (and title when one was given), or null when closed without saving.
 *   openWriting({ html, title, label, upload, key })
 */
export async function openWriting({ html = '', title = null, label = 'Writing', upload, key = '' } = {}) {
  const { loadEditorCss } = await import('./media.js');
  await loadEditorCss();
  const d = document.createElement('dialog'); d.className = 'ce'; d.setAttribute('aria-label', 'CRDC Creative Editor — writing');
  const autoKey = key ? `ce:write:${key}` : '';
  let restored = null;
  try { restored = autoKey ? JSON.parse(localStorage.getItem(autoKey) || 'null') : null; } catch { /* ignore */ }
  d.innerHTML = `
    <header class="ce-top"><div class="ce-brand">CRDC Creative Editor<small>${esc(label)}</small></div>
      <div class="ce-tabs"><button type="button" class="ce-tab" aria-selected="true" disabled style="opacity:1">Edit Writing</button></div>
      <span class="ce-count" data-words></span>
      <div class="ce-actions"><button type="button" class="ce-btn" data-act="preview">Preview</button><button type="button" class="ce-btn" data-act="cancel">Cancel</button><button type="button" class="ce-btn primary" data-act="save">Save</button></div></header>
    <div style="display:grid;grid-template-rows:auto 1fr;min-height:0">
      <div class="cw-bar" role="toolbar">${toolbarHTML({ expand: false })}<span class="cw-words" data-saved></span></div>
      <div class="cw-wrap"><div class="cw-page">
        ${restored && restored.html !== html ? `<p class="notice" data-restore>Unsaved writing from ${esc(new Date(restored.at).toLocaleString())} was found. <button type="button" class="link" data-restore-yes>Restore it</button> · <button type="button" class="link" data-restore-no>Discard</button></p>` : ''}
        ${title !== null ? `<input class="cw-title" data-title value="${esc(title)}" placeholder="Title">` : ''}
        <div class="cw-area prose" contenteditable="true" data-area>${safeHTML(html)}</div><textarea class="rt-src" data-src hidden style="width:100%;min-height:60vh"></textarea>
        <div class="prose" data-preview hidden></div></div></div></div>`;
  document.body.appendChild(d); d.showModal();
  const area = d.querySelector('[data-area]'); const src = d.querySelector('[data-src]'); const prev = d.querySelector('[data-preview]');
  const value = () => safeHTML(src.hidden ? area.innerHTML : src.value).trim();
  const count = () => { d.querySelector('[data-words]').textContent = `${words(value())} words`; };
  let t = 0;
  area.addEventListener('input', () => {
    count(); clearTimeout(t);
    t = setTimeout(() => { if (autoKey) { try { localStorage.setItem(autoKey, JSON.stringify({ at: Date.now(), html: value(), title: d.querySelector('[data-title]')?.value })); d.querySelector('[data-saved]').textContent = 'Autosaved in this browser'; } catch { /* full */ } } }, 800);
  });
  count(); area.focus();
  return new Promise((resolve) => {
    const finish = (v) => { d.close(); d.remove(); resolve(v); };
    d.addEventListener('cancel', (e) => { e.preventDefault(); d.querySelector('[data-act=cancel]').click(); });
    d.addEventListener('click', async (e) => {
      const b = e.target.closest('button'); if (!b) return;
      if (b.dataset.cmd === 'html') { if (src.hidden) { src.value = area.innerHTML; src.hidden = false; area.hidden = true; } else { area.innerHTML = safeHTML(src.value); src.hidden = true; area.hidden = false; } return; }
      if (b.dataset.cmd) { e.preventDefault(); await writeCommand(area, b.dataset.cmd, { upload }); area.dispatchEvent(new Event('input')); return; }
      if ('restoreYes' in b.dataset) { area.innerHTML = safeHTML(restored.html); const ti = d.querySelector('[data-title]'); if (ti && restored.title != null) ti.value = restored.title; d.querySelector('[data-restore]').remove(); count(); }
      if ('restoreNo' in b.dataset) { localStorage.removeItem(autoKey); d.querySelector('[data-restore]').remove(); }
      const act = b.dataset.act;
      if (act === 'preview') { const on = prev.hidden; prev.innerHTML = on ? value() : ''; prev.hidden = !on; area.hidden = on || !src.hidden; b.textContent = on ? 'Back to writing' : 'Preview'; }
      if (act === 'cancel') { if (value() !== safeHTML(html).trim() && !confirm('Close without saving this writing?')) return; finish(null); }
      if (act === 'save') { if (autoKey) localStorage.removeItem(autoKey); finish({ html: value(), title: d.querySelector('[data-title]')?.value ?? null }); }
    });
    d.addEventListener('change', async (e) => {
      const s = e.target.closest('[data-cmd-select]'); if (!s) return;
      await writeCommand(area, s.dataset.cmdSelect, { value: s.value }); s.selectedIndex = 0; area.dispatchEvent(new Event('input'));
    });
  });
}
