// FILE #536 · Uploads with real progress, success, errors and retry (every upload on the site) · see docs/FILE-MAP.md
/* ==========================================================================
   One upload engine for the whole website.

   sendFile()  sends one file to the storage (the same address the database
               library uses) with XMLHttpRequest, so the browser reports how
               much has really been sent: the percentage shown is never made up.
   trayLine()  a line in the "Uploads" box (bottom right of the screen) with
               the file name, "Uploading – 35%", "Uploaded ✓" or the error,
               and Retry / Cancel buttons when an upload fails.
   withRetry() runs an upload step again when the person presses Retry; only
               the failed file is sent again, files already sent are kept.

   Loaded on demand (by database.js and editor/media.js) the first time a
   file is uploaded.
   ========================================================================== */
import { CONFIG } from './config.js';

const escape = (s) => String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));

let cssP;
function loadCss() {
  if (!cssP) cssP = new Promise((res) => {
    const l = document.createElement('link'); l.rel = 'stylesheet'; l.href = new URL('../css/uploads.css', import.meta.url).href;
    l.onload = res; l.onerror = res; document.head.appendChild(l);
  });
  return cssP;
}

/**
 * Send one file. Resolves when the server has stored it; rejects with a readable message.
 *   token       the signed-in person's access token (or none for visitors)
 *   onProgress  called with 0–100 as the browser sends the file
 */
export function sendFile({ bucket, path, blob, token = null, onProgress = null, upsert = false }) {
  const target = `${CONFIG.SUPABASE_URL}/storage/v1/object/${bucket}/${path.split('/').map(encodeURIComponent).join('/')}`;
  return new Promise((resolve, reject) => {
    const x = new XMLHttpRequest();
    x.open('POST', target);
    x.setRequestHeader('Authorization', `Bearer ${token || CONFIG.SUPABASE_ANON_KEY}`);
    x.setRequestHeader('apikey', CONFIG.SUPABASE_ANON_KEY);
    x.setRequestHeader('x-upsert', upsert ? 'true' : 'false');
    x.setRequestHeader('Content-Type', blob.type || 'application/octet-stream');
    x.upload.onprogress = (e) => { if (e.lengthComputable) onProgress?.(e.loaded / e.total * 100); };
    x.onload = () => {
      if (x.status >= 200 && x.status < 300) { onProgress?.(100); return resolve(); }
      let m = `The upload failed (error ${x.status})`;
      try { const j = JSON.parse(x.responseText); m = j.message || j.error || m; } catch { /* keep */ }
      if (x.status === 413) m = 'This file is too large for the server.';
      const err = new Error(m); err.status = x.status; reject(err);
    };
    x.onerror = () => reject(new Error('The upload was interrupted. Check the connection and try again.'));
    x.ontimeout = () => reject(new Error('The upload took too long. Check the connection and try again.'));
    x.send(blob);
  });
}

/* ------------------------------------------------------------------ tray -- */
let tray;
function trayBox() {
  if (!tray || !document.body.contains(tray)) {
    tray = document.createElement('section'); tray.className = 'up-tray'; tray.setAttribute('aria-live', 'polite'); tray.setAttribute('aria-label', 'Uploads');
    tray.innerHTML = '<header><span>Uploads</span><button type="button" aria-label="Close the uploads box">✕</button></header><div></div>';
    tray.querySelector('header button').onclick = () => { if (!tray.querySelector('.up-item:not(.done):not(.err)')) tray.remove(); else tray.classList.toggle('is-min'); };
    document.body.appendChild(tray);
    loadCss();
  }
  // Inside an open modal dialog (the Creative Editor) the box must be in the dialog's top layer to be seen.
  const dlg = [...document.querySelectorAll('dialog[open]')].pop();
  if (dlg && tray.parentElement !== dlg) dlg.appendChild(tray);
  else if (!dlg && tray.parentElement !== document.body) document.body.appendChild(tray);
  return tray;
}

/**
 * A line in the Uploads box for one file.
 *   progress(bar, note, pct)  bar: the whole job 0–100; note + pct shows "note – 35%"
 *   done(note)                success (the line goes away after a few seconds)
 *   ask(message)              failure: shows the error with Retry and Cancel; resolves 'retry' or 'cancel'
 *   fail(message)             failure that cannot be retried
 */
export function trayLine(name) {
  const box = trayBox();
  const el = document.createElement('div'); el.className = 'up-item';
  el.innerHTML = `<span class="up-name">${escape(name)}</span><progress max="100" value="0"></progress><small>Waiting…</small><div class="up-acts" hidden></div>`;
  box.lastElementChild.appendChild(el);
  box.classList.remove('is-min');
  const small = el.querySelector('small'); const bar = el.querySelector('progress'); const acts = el.querySelector('.up-acts');
  const tidy = () => setTimeout(() => { el.remove(); if (tray && !tray.lastElementChild.children.length) tray.remove(); }, 5000);
  return {
    progress(p, note, pct) {
      el.classList.remove('err'); acts.hidden = true;
      bar.value = Math.max(0, Math.min(100, p));
      small.textContent = note ? (pct == null ? note : `${note} – ${Math.round(pct)}%`) : `Uploading – ${Math.round(p)}%`;
    },
    done(note = 'Upload complete ✓') { el.classList.add('done'); bar.value = 100; small.textContent = note; tidy(); },
    fail(msg) { el.classList.add('err'); small.textContent = msg; acts.hidden = true; },
    ask(msg) {
      el.classList.add('err'); small.textContent = `Upload failed: ${msg}`;
      acts.hidden = false;
      acts.innerHTML = '<button type="button" data-up="retry">Retry</button><button type="button" data-up="cancel">Cancel</button>';
      return new Promise((resolve) => {
        acts.onclick = (e) => {
          const a = e.target.closest('[data-up]')?.dataset.up; if (!a) return;
          acts.onclick = null; acts.hidden = true;
          if (a === 'cancel') { small.textContent = 'Upload cancelled'; setTimeout(() => { el.remove(); if (tray && !tray.lastElementChild.children.length) tray.remove(); }, 2500); }
          resolve(a);
        };
      });
    },
  };
}

/** Run an upload step; when it fails, ask the person (Retry / Cancel) and run it again until it works or they cancel. */
export async function withRetry(line, fn) {
  for (;;) {
    try { return await fn(); } catch (err) {
      if (err.status === 401 || err.status === 403) { line.fail(err.message); throw err; }   // permission: retrying cannot help
      const a = await line.ask(err.message || String(err));
      if (a !== 'retry') { const e = new Error(`Upload cancelled. ${err.message || ''}`.trim()); e.cancelled = true; throw e; }
    }
  }
}
