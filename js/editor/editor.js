// FILE #723 · CRDC Creative Editor: the editor window, its tabs and the queue of files · see docs/FILE-MAP.md
/* ==========================================================================
   One full-screen window for every image and video uploaded in the
   administration. Tabs: Edit Image · Edit Video · Edit Writing (the title,
   alternative text and caption that go with the file).

   openMediaEditor(items) resolves to one decision per file:
     { edited, blob?, recipe?, poster?, display?, render?, title, alt, caption }
   or null when the person cancels everything (then nothing is uploaded).

   The tools themselves are in image.js and video.js and are loaded only
   when a file of that kind is opened.
   ========================================================================== */
import { esc } from '../components.js';
import { loadEditorCss, canMedia } from './media.js';

const KIND_LABEL = { image: 'Image', video: 'Video' };

function frame() {
  const d = document.createElement('dialog'); d.className = 'ce'; d.setAttribute('aria-label', 'CRDC Creative Editor');
  d.innerHTML = `
    <header class="ce-top">
      <div class="ce-brand">CRDC Creative Editor<small>Originals are always kept</small></div>
      <div class="ce-tabs" role="tablist">
        <button type="button" class="ce-tab" role="tab" data-tab="image">Edit Image</button>
        <button type="button" class="ce-tab" role="tab" data-tab="video">Edit Video</button>
        <button type="button" class="ce-tab" role="tab" data-tab="writing">Edit Writing</button>
      </div>
      <span class="ce-count" data-count></span>
      <div class="ce-actions">
        <button type="button" class="ce-btn" data-act="cancel">Cancel</button>
        <button type="button" class="ce-btn" data-act="skip" title="Use the file exactly as it is">Use original</button>
        <button type="button" class="ce-btn" data-act="skip-all" hidden>Originals for the rest</button>
        <button type="button" class="ce-btn primary" data-act="save" title="Apply every change and save the final image (the original is kept)">Apply &amp; save</button>
      </div>
    </header>
    <div class="ce-body"><aside class="ce-side" data-side></aside>
      <div class="ce-main"><div class="ce-stage" data-stage></div><div class="ce-bar" data-bar></div></div>
      <aside class="ce-rside" data-rside aria-label="Layers"></aside></div>`;
  document.body.appendChild(d);
  return d;
}

/** The "Edit Writing" tab: what is written about the file (used as alt text and caption on the site). */
function writingTab(side, stage, bar, item, previewUrl) {
  side.innerHTML = `<div class="ce-panel" style="padding-top:1.1rem"><p class="ce-sub">Words with this ${esc((KIND_LABEL[item.kind] || 'file').toLowerCase())}</p>
    <p class="ce-note">The caption appears under the ${item.kind} on the website. The description (alternative text) is read aloud to visitors who cannot see it and helps search engines.</p></div>`;
  stage.innerHTML = `<div class="ce-write">
      ${item.kind === 'image' ? `<img class="ce-prev" src="${esc(previewUrl)}" alt="">` : `<video class="ce-prev" src="${esc(previewUrl)}" muted playsinline controls></video>`}
      <label>Title<input data-w="title" maxlength="300" value="${esc(item.title || '')}"></label>
      <label>Description for people who cannot see it (alt text)<textarea data-w="alt" rows="2" maxlength="500">${esc(item.alt || '')}</textarea></label>
      <label>Caption<textarea data-w="caption" rows="3" maxlength="2000">${esc(item.caption || '')}</textarea></label>
    </div>`;
  bar.innerHTML = '';
  stage.addEventListener('input', (e) => { const k = e.target.dataset?.w; if (k) item[k] = e.target.value; });
}

/**
 * Open the editor on a queue of files.
 * items: [{ file?: File, src?: url, kind: 'image'|'video'|'document', name, recipe?, title?, alt?, caption? }]
 */
export async function openMediaEditor(items, { section = '' } = {}) {
  await loadEditorCss();
  const d = frame();
  const side = d.querySelector('[data-side]'); const stage = d.querySelector('[data-stage]'); const bar = d.querySelector('[data-bar]'); const rside = d.querySelector('[data-rside]');
  const results = items.map(() => ({ edited: false }));
  const editable = (it) => (it.kind === 'image' && canMedia('image')) || (it.kind === 'video' && canMedia('video'));
  const queue = items.map((it, i) => i).filter((i) => editable(items[i]));
  d.querySelector('[data-act=skip-all]').hidden = queue.length < 2;
  d.showModal();

  let tool = null; let pos = 0; let tab = null; let previewUrl = '';
  const busy = (on) => d.querySelectorAll('.ce-btn').forEach((b) => { b.disabled = on; });

  async function open(k) {
    const idx = queue[k]; const it = items[idx];
    tab = it.kind;
    previewUrl = it.file ? URL.createObjectURL(it.file) : it.src;
    d.querySelector('[data-count]').textContent = queue.length > 1 ? `${KIND_LABEL[it.kind]} ${k + 1} of ${queue.length} · ${it.name}` : it.name;
    d.querySelectorAll('.ce-tab').forEach((t) => {
      t.setAttribute('aria-selected', String(t.dataset.tab === tab));
      t.disabled = !(t.dataset.tab === it.kind || t.dataset.tab === 'writing');
      t.title = t.disabled ? `This file is ${it.kind === 'image' ? 'an image' : 'a video'}` : '';
    });
    side.innerHTML = '<p class="ce-note" style="padding:1.1rem">Opening…</p>'; stage.innerHTML = ''; bar.innerHTML = ''; rside.innerHTML = '';
    d.classList.remove('ce-has-r', 'ce-show-layers');
    const mod = it.kind === 'video' ? await import('./video.js') : await import('./image.js');
    tool = await mod.mount({ d, side, rside, stage, bar, item: it, section, key: autosaveKey(it) });
  }
  async function showTab(name) {
    const it = items[queue[pos]];
    if (name === tab) return;
    if (name === 'writing') { tool?.hide?.(); tab = 'writing'; writingTab(side, stage, bar, it, previewUrl); }
    else { tab = name; await tool?.show?.(); }
    d.querySelectorAll('.ce-tab').forEach((t) => t.setAttribute('aria-selected', String(t.dataset.tab === tab)));
  }
  d.querySelector('.ce-tabs').addEventListener('click', (e) => { const t = e.target.closest('[data-tab]'); if (t && !t.disabled) showTab(t.dataset.tab); });

  return new Promise((resolve) => {
    const finish = (val) => { tool?.destroy?.(); d.close(); d.remove(); resolve(val); };
    const next = async () => {
      tool?.destroy?.(); tool = null;
      pos++;
      if (pos >= queue.length) return finish(results);
      await open(pos);
    };
    const words = (it) => ({ title: it.title || '', alt: it.alt || '', caption: it.caption || '' });
    d.addEventListener('cancel', (e) => { e.preventDefault(); d.querySelector('[data-act=cancel]').click(); });
    d.querySelector('.ce-actions').addEventListener('click', async (e) => {
      const act = e.target.closest('[data-act]')?.dataset.act; if (!act) return;
      const idx = queue[pos]; const it = items[idx];
      if (act === 'cancel') {
        if (tool?.dirty?.() && !confirm('Close the editor without saving? Nothing will be uploaded.')) return;
        tool?.clearAutosave?.();
        return finish(null);
      }
      if (act === 'skip') { results[idx] = { edited: false, ...words(it) }; tool?.clearAutosave?.(); return next(); }
      if (act === 'skip-all') {
        for (let k = pos; k < queue.length; k++) results[queue[k]] = { edited: false, ...words(items[queue[k]]) };
        tool?.clearAutosave?.();
        return finish(results);
      }
      if (act === 'save') {
        busy(true);
        try {
          const r = (await tool.save()) || {};
          results[idx] = { ...r, edited: !!(r.blob || r.recipe), ...words(it) };
          tool.clearAutosave?.();
          await next();
        } catch (err) { alert(err.message || String(err)); }
        busy(false);
      }
    });
    open(0).catch((err) => { alert(err.message); finish(null); });
  });
}

const autosaveKey = (it) => `ce:auto:${it.key ? it.key : it.file ? `${it.file.name}|${it.file.size}|${it.file.lastModified}` : it.src}`;

/** Remember edits in this browser while working (a temporary editing session), so a closed tab loses nothing. */
export const autosave = {
  read(key) { try { return JSON.parse(localStorage.getItem(key) || 'null'); } catch { return null; } },
  write(key, v) { try { localStorage.setItem(key, JSON.stringify({ at: Date.now(), v })); } catch { /* storage full: skip */ } },
  clear(key) { try { localStorage.removeItem(key); } catch { /* ignore */ } },
};
