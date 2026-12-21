// FILE #506 · Opens private files (receipts, references) · see docs/FILE-MAP.md
/* CRDC — Open private files (receipts, references, progress photos)
   Buttons with data-file="<path>" (or data-open="<path>" in the documents
   list) open a short-lived signed link in a new tab. The tab is opened
   straight away, inside the tap, because phones block tabs that are opened
   after waiting for the link. Runs before the page's own click handlers. */
import { signedUrl } from './database.js';
import { showError } from './components.js';

document.addEventListener('click', async (e) => {
  const b = e.target.closest?.('[data-file], [data-open*="/"]');
  // Only buttons and links that name a stored file: never a file chooser (input) or an empty marker.
  if (!b || b.matches('input, select, textarea, label') || !(b.dataset.file || b.dataset.open)) return;
  e.preventDefault(); e.stopPropagation();
  const path = b.dataset.file || b.dataset.open;
  const w = window.open('', '_blank');
  try { if (w) { w.document.title = 'Opening…'; w.document.body.textContent = 'Opening file…'; } } catch { /* ignore */ }
  try {
    const u = await signedUrl(path, 600);
    if (w && !w.closed) { w.opener = null; w.location.replace(u); } else window.location.assign(u);
  } catch (err) {
    try { w?.close(); } catch { /* ignore */ }
    showError(err);
  }
}, true);
