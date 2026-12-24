// FILE #560 · The review page of submitted work: instructions against the work, before and after, comments, decision · see docs/FILE-MAP.md
/* ==========================================================================
   CRDC — Review page (admin/review.html, customer/review.html)

   Every submitted version has its own page: CRDC-REV-00001, opened by the key
   after # in the address. Only the administrator, the people who look after
   the job order and the person who did the work can open it, signed in; the
   server decides (functions/v1/trace, api/lib/WorkReview.php).

   "Reported" is what the person said they did. A line counts as completed only
   once a reviewer confirmed it. What the website found changed by itself is
   put beside the instruction it seems to belong to, and the reviewer can move
   it. Also here: the questions asked before work is sent (askForm).
   ========================================================================== */
import { $, $$, esc, url, toast, showError, dialog, setBusy } from './components.js';
import { trace, style, STATE, STAGE, pill, stagePill, when, way, beforeAfter } from './worktrace.js';

const id = (code) => (code ? `<code class="tr-id">${esc(code)}</code>` : '');
const words = (t) => esc(t).replace(/https?:\/\/[^\s<]+[^\s<.,;:!?)]/g, (u) => `<a href="${u}" target="_blank" rel="noopener noreferrer">${u}</a>`);
const inAdmin = () => document.body.dataset.area === 'admin';
const jobUrl = (job, tab = '') => `${url(`${inAdmin() ? 'admin' : 'customer'}/jobs.html`)}#${job}${tab}`;
/** The address of a review page for this person. */
export const reviewUrl = (page) => `${url(`${inAdmin() ? 'admin' : 'customer'}/review.html`)}#${page.key}`;

export function reviewStyle() {
  style(); if ($('link[href*="workreview.css"]')) return;
  const l = document.createElement('link'); l.rel = 'stylesheet'; l.href = url('css/workreview.css'); document.head.append(l);
}

// ------------------------------------------------ asked before work is sent --
const HOW = [['', 'Choose…'], ['done', 'Completed'], ['partial', 'Partly completed'], ['not_done', 'Not completed'], ['different', 'Done differently']];
/** What the job order asks of this person, line by line, with what they say about each. last: what they said the time before. */
export function askForm(asks, last = [], extra = '') {
  const was = new Map(last.map((x) => [x.ref, x]));
  return `<fieldset class="rv-ask"><legend>What the job order asks of you</legend>${asks.map((a, i) => { const w = was.get(a.ref);
    return `<div class="rv-line" data-ask="${esc(a.ref)}"><p id="rv-a${i}">${esc(a.text)}</p>${w?.comment ? `<p class="small rv-said">The reviewer wrote: ${esc(w.comment)}</p>` : ''}<select aria-labelledby="rv-a${i}">${HOW.map(([k, l]) => `<option value="${k}" ${k === (w?.how || '') ? 'selected' : ''}>${l}</option>`).join('')}</select><input maxlength="2000" aria-label="What did you do for: ${esc(a.text.slice(0, 80))}" placeholder="What exactly did you do?" value="${esc(w?.text || '')}"></div>`; }).join('')}</fieldset>
    <div class="field"><label for="rv-extra">Did you change anything that was not asked for?</label><textarea id="rv-extra" rows="2" maxlength="2000" data-ask-extra placeholder="One change per line. Leave empty if not.">${esc(extra)}</textarea></div>`;
}
export const askValues = (d) => ({ answers: $$('[data-ask]', d).map((x) => ({ ref: x.dataset.ask, how: $('select', x).value, text: $('input', x).value.trim() })).filter((x) => x.how || x.text), extra: $('[data-ask-extra]', d)?.value.trim() || '' });
/** Lines without an answer: they are sent as "nothing said", which the reviewer sees. */
export const askOpen = (d) => $$('[data-ask] select', d).filter((s) => !s.value).length;

/** After submitting: the two IDs and the link to the review page. body: more to show below. */
export function submittedNote({ code, page }) {
  return `<p>Your work is saved and sent. It is now waiting for approval.</p><dl class="tr-chain"><div><dt>Submission ID</dt><dd>${id(code)}</dd></div><div><dt>Review Page ID</dt><dd>${id(page.code)}</dd></div></dl>
    <p class="flex"><a class="btn small" href="${esc(reviewUrl(page))}" data-rv-open>Open the review page</a><button type="button" class="btn small ghost" data-rv-copy="${esc(page.key)}">Copy the link</button></p>
    <p class="small muted">Only the administrator, the person who gave the job order and you can open it, signed in.</p>`;
}
document.addEventListener('click', async (e) => {
  const b = e.target.closest('[data-rv-copy]'); if (!b) return;
  const u = new URL(reviewUrl({ key: b.dataset.rvCopy }), location.href).href;
  try { await navigator.clipboard.writeText(u); toast('The link is copied.', 'success'); } catch { await dialog({ title: 'Link to the review page', body: `<p class="rv-link">${esc(u)}</p>` }); }
});

// ------------------------------------------------------- two pictures compared --
const MODES = { side: 'Side by side', slide: 'Slider', diff: 'Show differences' };
/** sets: [{ name, before, after }] (addresses; one of them may be missing). Returns { html, wire(root) }. */
export function pictureView(sets, { before = 'Before', after = 'After', keep = {} } = {}) {
  const uid = Math.random().toString(36).slice(2, 7);
  const html = `<div class="rv-pics" data-pics="${uid}"><div class="cmp-bar">${sets.length > 1 ? `<div class="cmp-set" role="group" aria-label="Which picture">${sets.map((s, i) => `<button type="button" data-pic-set="${i}">${esc(s.name)}</button>`).join('')}</div>` : ''}
    <div class="cmp-set" role="group" aria-label="How to compare" data-pic-modes>${Object.entries(MODES).map(([k, l]) => `<button type="button" data-pic-mode="${k}">${l}</button>`).join('')}</div><span class="small muted" data-pic-say role="status"></span></div><div data-pic-view></div></div>`;
  return { html, wire: (root) => {
    const el = $(`[data-pics="${uid}"]`, root); let at = Math.max(0, sets.findIndex((s) => s.name === keep.name)); let mode = keep.mode || (matchMedia('(max-width: 700px)').matches ? 'slide' : 'side'); const say = (t) => { $('[data-pic-say]', el).textContent = t; };
    const fig = (src, side, label) => `<figure class="cmp-pane is-${side}"><figcaption><strong>${esc(label)}</strong></figcaption>${src ? `<div class="rv-frame"><img src="${esc(src)}" alt="${esc(label)}"></div>` : `<p class="rv-none">${side === 'before' ? 'Nothing yet: this was new.' : 'Nothing: it was taken away.'}</p>`}</figure>`;
    let drawn = 0;
    const draw = () => {
      const run = ++drawn; const s = sets[at]; const both = s.before && s.after; if (!both) mode = 'side'; say('');
      $('[data-pic-modes]', el).hidden = !both; $$('[data-pic-set]', el).forEach((b, i) => { b.classList.toggle('is-on', i === at); b.setAttribute('aria-pressed', i === at); }); $$('[data-pic-mode]', el).forEach((b) => { b.classList.toggle('is-on', b.dataset.picMode === mode); b.setAttribute('aria-pressed', b.dataset.picMode === mode); });
      const v = $('[data-pic-view]', el);
      if (mode === 'slide') {
        v.innerHTML = `<div class="rv-slide" style="--at:50%"><img src="${esc(s.after)}" alt="${esc(after)}"><img class="rv-top" src="${esc(s.before)}" alt="${esc(before)}"><span class="rv-tag is-l">${esc(before)}</span><span class="rv-tag is-r">${esc(after)}</span><i></i><input type="range" min="0" max="100" step="0.5" value="50" aria-label="Slide between before and after"></div>`;
        const box = $('.rv-slide', v); $('input', box).addEventListener('input', (e) => box.style.setProperty('--at', `${e.target.value}%`));
      } else {
        v.innerHTML = `<div class="cmp-panes rv-two">${fig(s.before, 'before', before)}${fig(s.after, 'after', after)}</div>`;
        if (both) together($$('.rv-frame', v));
        if (mode === 'diff') differences($$('.rv-frame', v)).then((n) => run === drawn && say(n === null ? 'The pictures could not be compared.' : n ? 'What is different is framed.' : 'No difference to see in these pictures.')).catch(() => run === drawn && say('The pictures could not be compared.'));
      }
    };
    el.addEventListener('click', (e) => { const m = e.target.closest('[data-pic-mode]'); const s = e.target.closest('[data-pic-set]'); if (m) mode = m.dataset.picMode; if (s) at = +s.dataset.picSet; if (m || s) { Object.assign(keep, { name: sets[at].name, mode }); draw(); } });
    draw();
  } };
}
/** Two long pictures move together. */
function together([a, b]) {
  let lead = null; let t = 0;
  for (const [x, y] of [[a, b], [b, a]]) x.addEventListener('scroll', () => { if (lead && lead !== x) return; lead = x; clearTimeout(t); t = setTimeout(() => { lead = null; }, 120); y.scrollTop = x.scrollTop; }, { passive: true });
}
/**
 * Frame the parts that differ. The pictures are compared in small squares, once from the top and once from the bottom: what
 * only moved down because something above it grew is no difference. Returns how many places differ, or null.
 */
async function differences(frames) {
  const W = 320; const B = 8; const imgs = frames.map((f) => $('img', f)); await Promise.all(imgs.map((i) => i.decode()));
  const px = await Promise.all(imgs.map(async (i) => { const h = Math.max(B, Math.round((i.naturalHeight / i.naturalWidth) * W)); const c = document.createElement('canvas'); c.width = W; c.height = h; const x = c.getContext('2d', { willReadFrequently: true });
    const own = new Image(); own.src = URL.createObjectURL(await (await fetch(i.currentSrc)).blob()); await own.decode(); x.drawImage(own, 0, 0, W, h); URL.revokeObjectURL(own.src); return { h, d: x.getImageData(0, 0, W, h).data }; }));
  const far = (p, q, bx, y, off) => {   // does the square of p at (bx, y) differ from the same square of q, off lines further down?
    let n = 0; for (let j = 0; j < B; j += 2) for (let i = 0; i < B; i += 2) { const yy = y + j + off; if (y + j >= p.h) continue; if (yy < 0 || yy >= q.h) { n += 1; continue; } const a = ((y + j) * W + bx * B + i) * 4; const b = (yy * W + bx * B + i) * 4; if (Math.abs(p.d[a] - q.d[b]) + Math.abs(p.d[a + 1] - q.d[b + 1]) + Math.abs(p.d[a + 2] - q.d[b + 2]) > 60) n += 1; } return n > 2; };
  let total = 0;
  [[px[0], px[1]], [px[1], px[0]]].forEach(([p, q], k) => {
    const cols = W / B; const rowsN = Math.ceil(p.h / B); const on = new Uint8Array(cols * rowsN); const shift = q.h - p.h;
    for (let r = 0; r < rowsN; r++) for (let c = 0; c < cols; c++) if (far(p, q, c, r * B, 0) && (!shift || far(p, q, c, r * B, shift))) on[r * cols + c] = 1;
    // Squares that touch, or nearly, make one frame.
    const boxes = []; const done = new Uint8Array(on.length);
    for (let s = 0; s < on.length; s++) { if (!on[s] || done[s]) continue; const st = [s]; done[s] = 1; let x0 = cols; let x1 = 0; let y0 = rowsN; let y1 = 0;
      while (st.length) { const n = st.pop(); const cx = n % cols; const cy = (n - cx) / cols; x0 = Math.min(x0, cx); x1 = Math.max(x1, cx); y0 = Math.min(y0, cy); y1 = Math.max(y1, cy); for (let dy = -4; dy <= 4; dy++) for (let dx = -5; dx <= 5; dx++) { const nx = cx + dx; const ny = cy + dy; if (nx < 0 || ny < 0 || nx >= cols || ny >= rowsN) continue; const m = ny * cols + nx; if (on[m] && !done[m]) { done[m] = 1; st.push(m); } } }
      boxes.push([x0, y0, x1 + 1, y1 + 1]); }
    total += boxes.length; const f = frames[k]; const layer = document.createElement('div'); layer.className = 'rv-diff'; layer.innerHTML = boxes.slice(0, 200).map(([x0, y0, x1, y1]) => `<b style="left:${(x0 / cols) * 100}%;top:${((y0 * B) / p.h) * 100}%;width:${((x1 - x0) / cols) * 100}%;height:${(((y1 - y0) * B) / p.h) * 100}%"></b>`).join(''); f.append(layer);
    if (boxes.length && k === 1) f.scrollTop = Math.max(0, (Math.min(...boxes.map((b) => b[1])) * B / p.h) * f.scrollHeight - 60);
  });
  return total;
}
const file = (f) => url(`api/storage/v1${f.url}`);
const isPic = (f) => f.url && /^image\//.test(f.type || '');
const files = (l = []) => (l.length ? `<ul class="tr-files">${l.map((f) => (f.url ? `<li><a href="${esc(file(f))}" target="_blank" rel="noopener">${isPic(f) ? `<img src="${esc(file(f))}" alt="${esc(f.name)}" loading="lazy">` : `<span>${esc(f.name)}</span>`}</a></li>` : `<li class="muted">${esc(f.name)} is no longer kept</li>`)).join('')}</ul>` : '');

// ----------------------------------------------------------------- the page --
const KIND = { done: ['Completed as instructed', 'ok'], partial: ['Partly completed', 'warn'], not_done: ['Not completed', 'sold'], extra: ['Additional change', 'info'], different: ['Different from the instructions', 'warn'] };
const SAID = { done: 'Reported as completed', partial: 'Reported as partly completed', not_done: 'Reported as not completed', different: 'Reported as done differently' };
const DECIDED = { accepted: 'Approved', approved: 'Approved and published', changes_requested: 'Changes requested', rejected: 'Rejected', withdrawn: 'Withdrawn by the person who sent it' };
let R = null; let root = null; let live = 0;

/** Draw the page into el (js/admin/shell.js, js/customer.js). */
export async function reviewPage(el) {
  root = el; reviewStyle(); root.classList.add('rv');
  root.addEventListener('click', (e) => onClick(e).catch(showError)); root.addEventListener('change', (e) => onChange(e).catch(showError));
  window.addEventListener('hashchange', () => load().catch(showError)); await load();
}
async function load() {
  const key = location.hash.slice(1); const run = ++live;
  if (!/^[0-9a-f]{24}$/.test(key)) { root.innerHTML = `<div class="empty">Open a review page from a notice, a job order or ${inAdmin() ? 'Work history' : 'your job orders'}.</div>`; return; }
  root.innerHTML = '<p class="muted">Loading…</p>';
  try { const r = await trace('review_open', { id: key }); if (run === live) await draw(r); } catch (e) { if (run === live) root.innerHTML = `<div class="empty"><h2 class="h4">This review page cannot be opened</h2><p>${esc(e.message)}. It opens only for the administrator, the person who gave the job order, and the person who did the work.</p></div>`; }
}

function summary() {
  const asked = R.items.filter((i) => i.kind === 'asked'); const ch = R.items.filter((i) => i.kind === 'change'); const n = (k) => asked.filter((i) => i.verdict === k).length; const wait = asked.filter((i) => !i.verdict).length;
  const c = [[n('done'), 'completed', 'ok'], [n('partial'), 'partly', 'warn'], [n('not_done'), 'not completed', 'sold'], [n('different') + ch.filter((i) => i.verdict === 'different').length, 'different', 'warn'], [ch.filter((i) => i.verdict === 'extra' || (!i.verdict && (i.said === 'extra' || !i.answers))).length, 'additional', 'info']];
  return `<p class="rv-sum">${c.map(([x, l, k]) => `<span class="badge ${x ? k : 'is-zero'}">${x} ${l}</span>`).join('')}${wait ? `<span class="badge warn">${wait} not checked yet</span>` : ''}</p>`;
}
function askedTable() {
  const asked = R.items.filter((i) => i.kind === 'asked'); const ch = R.items.filter((i) => i.kind === 'change'); const may = R.may.compare;
  const evidence = (i) => { const l = ch.filter((c) => c.answers === i.ref); const pics = R.shots.length || R.after?.files?.some(isPic);
    return `${l.map((c) => `<span class="rv-ev">${esc(c.text)}${c.matched ? ' <small class="muted">(found by the website)</small>' : ''}</span>`).join('') || (i.said && i.said !== 'not_done' ? (R.submission.kind === 'job' && (R.after?.files || []).length ? `<span class="rv-ev">They added ${R.after.files.length} ${R.after.files.length === 1 ? 'file' : 'files'}. Look at ${R.after.files.length === 1 ? 'it' : 'them'} before you confirm.</span>${pics ? '<a class="small" href="#rv-pics" data-rv-jump>See the pictures</a>' : ''}` : '<span class="rv-ev is-none">No change was found that belongs to this line. Please look at it yourself.</span>') : '<span class="muted">None</span>')}${pics && l.length ? '<a class="small" href="#rv-pics" data-rv-jump>See before and after</a>' : ''}`; };
  const status = (i, kinds) => `${i.verdict ? `<span class="badge ${KIND[i.verdict][1]}">${KIND[i.verdict][0]}</span><small class="muted">${esc(i.by || '')}, ${when(i.at)}</small>` : `<span class="badge warn">${i.said && i.said !== 'extra' ? `${SAID[i.said]}, not checked yet` : 'Not checked yet'}</span>`}${may ? `<select data-rv-verdict="${i.id}" aria-label="Your check"><option value="">${i.verdict ? 'Not checked' : 'Your check…'}</option>${kinds.map((k) => `<option value="${k}" ${i.verdict === k ? 'selected' : ''}>${KIND[k][0]}</option>`).join('')}</select>` : ''}`;
  const comment = (i) => (may ? `<textarea rows="2" maxlength="2000" data-rv-word="${i.id}" aria-label="Comment on this line" placeholder="Comment">${esc(i.comment || '')}</textarea>` : i.comment ? esc(i.comment) : '<span class="muted">None</span>');
  const more = ch.filter((c) => !c.answers || c.verdict || c.said === 'extra');
  return `${asked.length ? `<table class="data tr-table rv-table"><thead><tr><th>Instruction</th><th>What was done</th><th>Evidence</th><th>Status</th><th>Comment</th></tr></thead><tbody>${asked.map((i) => `<tr class="is-${i.verdict || 'open'}"><td data-label="Instruction"><strong>${esc(i.text)}</strong>${i.ref === 'part' ? '<small class="muted">Their own part</small>' : ''}</td><td data-label="What was done">${i.said_text ? `<span>${esc(i.said_text)}</span>` : ''}<small class="muted">${i.said ? SAID[i.said] : 'Nothing was said about this line'}</small></td><td data-label="Evidence">${evidence(i)}</td><td data-label="Status">${status(i, ['done', 'partial', 'not_done', 'different'])}</td><td data-label="Comment">${comment(i)}</td></tr>`).join('')}</tbody></table>` : '<p class="muted">This work was sent without a job order, so there are no instructions to compare it with.</p>'}
    <h4 class="tr-h">Changes beyond or different from the instructions</h4>${more.length ? `<table class="data tr-table rv-table"><thead><tr><th>Change</th><th>Belongs to</th><th>Status</th><th>Comment</th></tr></thead><tbody>${more.map((c) => `<tr class="is-${c.verdict || 'open'}"><td data-label="Change"><strong>${esc(c.text)}</strong><small class="muted">${c.said === 'extra' ? 'Reported by them as not asked for' : c.by && !c.said && !c.matched && c.verdict ? `Noted by ${esc(c.by)}` : 'Found by the website'}</small></td><td data-label="Belongs to">${may && asked.length ? `<select data-rv-to="${c.id}" aria-label="The instruction this belongs to"><option value="">No instruction asks for it</option>${asked.map((a) => `<option value="${esc(a.ref)}" ${a.ref === c.answers ? 'selected' : ''}>${esc(a.text.slice(0, 90))}</option>`).join('')}</select>` : esc(asked.find((a) => a.ref === c.answers)?.text || 'No instruction asks for it')}</td><td data-label="Status">${status(c, ['extra', 'different'])}</td><td data-label="Comment">${comment(c)}</td></tr>`).join('')}</tbody></table>` : '<p class="muted small">None were found or reported.</p>'}
    ${may ? `<p class="flex mt-1">${R.items.some((i) => !i.verdict && i.said) ? '<button type="button" class="btn small ghost" data-rv-all>Confirm the rest as reported</button>' : ''}<button type="button" class="btn small ghost" data-rv-add>Add a change I noticed</button></p>` : ''}`;
}
const compare = () => { $('[data-rv-compare]', root).innerHTML = `${summary()}${askedTable()}`; };

async function draw(r) {
  R = r; const s = r.submission; const p = r.page; const j = r.job; const job = s.kind === 'job'; const m = r.may;
  const pairs = job ? handedIn(r.after?.files || []) : null;
  root.innerHTML = `<div class="rv-head"><div><p class="small muted mb-0">Review page ${id(p.code)}</p><h2 class="h3">${esc(s.title || 'Submitted work')}</h2><p class="small mb-0">Sent by <strong>${esc(s.person.name)}</strong> ${id(s.person.code)}, ${when(p.at)}. Version ${p.round}${p.pages.length > 1 ? ` of ${p.pages.length}` : ''}.</p></div>${p.newest ? pill(s.state) : '<span class="badge info">An earlier version</span>'}</div>
    ${p.newest ? '' : `<p class="notice">A newer version was sent. <a href="${esc(reviewUrl(p.pages[0]))}">Open the review page of version ${p.pages[0].round}</a></p>`}
    ${j?.deleted ? '<p class="notice warn">The job order of this work was deleted. Only the administrator still sees this page.</p>' : ''}
    ${p.decision ? `<div class="rv-decided is-${esc(p.decision)}"><strong>${DECIDED[p.decision] || esc(p.decision)}</strong>${p.by ? ` by ${esc(p.by)}` : ''}, ${when(p.decided_at)}${p.feedback ? `<p>${words(p.feedback)}</p>` : ''}</div>` : r.mine ? '<p class="notice">Your work is waiting for a decision. You get a notice when it is made.</p>' : ''}
    ${decisions()}
    <dl class="tr-chain rv-facts"><div><dt>Submission ID</dt><dd>${id(s.code)}<br>${id(p.version)}</dd></div><div><dt>Review link</dt><dd><button type="button" class="link" data-rv-copy="${esc(p.key)}">Copy the link</button></dd></div>
      <div><dt>Job order</dt><dd>${j ? `<a href="${jobUrl(j.id)}">${esc(j.title)}</a> ${id(j.code)}${j.stage ? `<br>${stagePill(j.stage)}` : ''}` : '<span class="muted">Not for a job order</span>'}</dd></div><div><dt>Employee</dt><dd>${esc(s.person.name)} ${id(s.person.code)}</dd></div>
      <div><dt>Group</dt><dd>${s.group ? `${esc(s.group.name)} ${id(s.group.code)}` : '<span class="muted">Not for a group</span>'}</dd></div>${s.project ? `<div><dt>Project</dt><dd>${esc(s.project.title || '')} ${id(s.project.code)}</dd></div>` : ''}<div><dt>Original place</dt><dd>${way(s.place)}</dd></div>${s.drafts.length ? `<div><dt>Draft</dt><dd>${s.drafts.map((d) => id(d.code)).join(' ')}</dd></div>` : ''}</dl>
    ${j ? `<section class="tr-box"><h3 class="h5">What the job order asked for</h3><p class="small muted">Given by ${esc(j.by || '')} ${id(j.by_code)}, ${when(j.given_at)}${j.area ? `. Work area: ${esc(j.area)}` : ''}</p>${j.details ? `<div class="jo-details rv-text">${words(j.details)}</div>` : ''}${j.task ? `<p><strong>Their part:</strong> ${esc(j.task)}</p>` : ''}${files(j.files)}</section>` : ''}
    <section class="tr-box"><h3 class="h5">What they sent</h3>${p.comment ? `<p class="rv-text">${words(p.comment)}</p>` : '<p class="muted">No description.</p>'}${p.extra ? `<p><strong>Changed without being asked for:</strong> ${esc(p.extra)}</p>` : ''}${job ? files((r.after?.files || []).filter((f) => !f.side)) : ''}</section>
    <section class="tr-box" data-rv-box><h3 class="h5">Job requirements against completed work</h3><div data-rv-compare></div></section>
    <section class="tr-box" id="rv-pics"><h3 class="h5">Before and after</h3><div data-rv-pics></div>${job || s.kind === 'import' ? '' : '<details class="tr-more" data-rv-live><summary>Look at the real pages, with every change marked</summary><div data-rv-pages></div></details>'}</section>
    <section class="tr-box"><h3 class="h5">Review comments</h3><ol class="rv-talk">${r.comments.map((c) => `<li><p class="small"><strong>${esc(c.by)}</strong> <span class="muted">${when(c.at)}</span></p><div class="rv-text">${words(c.text)}</div></li>`).join('') || '<li class="muted small">No comments yet.</li>'}</ol>
      <form data-rv-comment><div class="field"><label for="rv-c">Write a comment</label><textarea id="rv-c" rows="3" maxlength="4000"></textarea></div><button class="btn small mt-1" type="submit">Add the comment</button></form></section>
    ${p.pages.length > 1 ? `<section class="tr-box"><h3 class="h5">Every version that was sent</h3><ul class="plain-list">${p.pages.map((v) => `<li>${v.here ? `<strong>Version ${v.round}</strong>` : `<a href="${esc(reviewUrl(v))}">Version ${v.round}</a>`} ${id(v.code)} <span class="small muted">${when(v.at)}</span> ${v.decision ? `<span class="small">${DECIDED[v.decision] || esc(v.decision)}</span>` : ''}</li>`).join('')}</ul></section>` : ''}
    ${j?.others?.length ? `<section class="tr-box"><h3 class="h5">What the others sent for this job order</h3><ul class="plain-list">${j.others.map((o) => `<li><strong>${esc(o.name)}</strong> ${id(o.code)}: ${o.page ? `<a href="${esc(reviewUrl(o.page))}">${esc(o.title || '')}</a>` : esc(o.title || '')} ${pill(o.state)}</li>`).join('')}</ul></section>` : ''}`;
  compare();
  $('[data-rv-comment]', root).onsubmit = async (e) => { e.preventDefault(); const t = $('#rv-c', root); if (!t.value.trim()) return t.focus(); await act($('[type=submit]', e.target), 'Sending…', { action: 'review_comment', text: t.value.trim() }, 'Comment added.'); };
  if (job) { const box = $('[data-rv-pics]', root); if (pairs.length) { const v = pictureView(pairs); box.innerHTML = v.html; v.wire(box); } else box.innerHTML = '<p class="muted">No pictures of before and after were added. Files and words are above.</p>'; } else pictures();
  const more = $('[data-rv-live]', root); if (more) more.addEventListener('toggle', () => { if (more.open && !more.dataset.on) { more.dataset.on = 1; pages().catch(showError); } });
  if (more && !visual()) { more.open = true; }
}
const visual = () => R.shots.length > 0 || R.submission.kind !== 'import';
async function pages() {
  const s = R.submission; const box = $('[data-rv-pages]', root); const v = await beforeAfter(s, R.before, R.after, R.names); box.innerHTML = v.html; v.wire(box);
}
/** Photographs of before and after that were handed in, in pairs. */
function handedIn(list) {
  const b = list.filter((f) => f.side === 'before' && isPic(f)); const a = list.filter((f) => f.side === 'after' && isPic(f));
  return Array.from({ length: Math.max(a.length, b.length) }, (_, i) => ({ name: `Picture ${i + 1}`, before: b[i] && file(b[i]), after: a[i] && file(a[i]) }));
}
/** The kept pictures; when there are none yet, this browser makes them now from the kept versions. */
async function pictures() {
  const box = $('[data-rv-pics]', root); const run = live; const names = { desk: 'Computer', tablet: 'Tablet', phone: 'Phone' }; const keep = {};   // what was chosen stays when more pictures arrive
  const show = () => { const sets = Object.keys(names).map((k) => { const of = (side) => { const x = R.shots.find((y) => y.side === side && y.screen === k); return x && url(`api/storage/v1${x.url}`); }; return { name: names[k], before: of('before'), after: of('after') }; }).filter((x) => x.before || x.after);
    if (!sets.length) return false; const v = pictureView(sets, { keep }); box.innerHTML = `${v.html}<p class="small muted mt-1" data-pic-wait role="status"></p><p class="small muted">Pictures made ${when(R.shots[0].at)}. They are kept as they are, also when the website changes later.</p>`; v.wire(box); return true; };
  const s = R.submission; const { filesOf } = await import('./admin/compare.js'); const f = filesOf({ kind: s.kind, target: s.target_id, before: s.op === 'create' ? null : R.before, after: s.op === 'delete' ? null : R.after });
  if (!f.before && !f.after) { box.innerHTML = '<p class="muted">No page of the website shows this. The two versions are compared field by field below.</p>'; const more = $('[data-rv-live]', root); if (more) { more.open = true; $('summary', more).textContent = 'Field by field'; } return; }
  const want = Object.keys(names).length * [f.before, f.after].filter(Boolean).length;
  if (show() && R.shots.length >= want) return;
  if (!R.shots.length) box.innerHTML = '<p class="muted" data-pic-wait role="status">The pictures of before and after are being made. This takes about a minute.</p>';
  const { makePictures } = await import('./admin/pageshot.js'); const mine = R; const shots = await makePictures(R, (t) => { const w = $('[data-pic-wait]', box); if (w) w.textContent = `The pictures of before and after are being made. ${t}.`; }).catch((e) => { console.warn(e); return mine.shots; });
  if (run !== live || mine !== R) return; R.shots = shots; if (!show()) { box.innerHTML = '<p class="muted">This browser could not make pictures. Open the real pages below to compare them.</p>'; const more = $('[data-rv-live]', root); if (more) more.open = true; } else compare();
}

// ------------------------------------------------------------- the decision --
function decisions() {
  const m = R.may; const s = R.submission; const b = [];
  if (m.approve) b.push(['approve', 'Approve', '']); if (m.check) b.push(['check', 'Approve and send to the administrator', '']);
  if (m.store) b.push(['store', 'Save as draft', '']); if (m.publish) b.push(['publish', ['pending', 'admin_draft'].includes(s.status) ? 'Approve & publish now' : 'Publish on the website', 'gold']);
  if (m.back) b.push(['changes', 'Request changes', 'ghost']); if (m.reject) b.push(['reject', 'Reject', 'ghost danger']);
  const link = m.approvals && s.kind !== 'job' ? `<a class="link small" href="${url(`admin/approvals.html#${s.id}`)}">Open in Pending approvals</a>` : '';
  if (!b.length) return link ? `<p>${link}</p>` : '';
  const hint = m.store ? 'The work is approved. Nothing is on the website yet: save it as a draft, or publish it.' : m.approve && s.kind !== 'job' ? `“Approve” only says that the work is right.${m.publish ? ' Publishing is a separate step.' : ' Only the administrator can publish it.'}` : '';
  return `<section class="rv-act"><h3 class="h5">Your decision</h3>${hint ? `<p class="small">${hint}</p>` : ''}<div class="flex">${b.map(([k, l, c]) => `<button type="button" class="btn small ${c}" data-rv-do="${k}">${l}</button>`).join('')}<button type="button" class="btn small ghost" data-rv-talk>Add a comment</button>${link}</div></section>`;
}
const ASK = {
  approve: ['Approve this work?', 'A word to them (you can leave this empty)', 'Approve', false], check: ['Pass this work to the administrator?', 'A word to the administrator and to them (you can leave this empty)', 'Approve and send', false],
  changes: ['What has to be changed?', 'They get this text and can send the work again', 'Request changes', true], reject: ['Reject this work?', 'Why is it not accepted?', 'Reject', true],
  store: ['Save this work as a draft?', null, 'Save as draft', false], publish: ['Publish it on the website?', 'A word to them (you can leave this empty)', 'Publish', false],
};
const DONE = { approve: 'Approved.', check: 'Sent to the administrator.', changes: 'Changes requested.', reject: 'Rejected.', store: 'Saved as a draft.', publish: 'Published.' };
async function decide(btn) {
  const how = btn.dataset.rvDo; const [title, label, ok, must] = ASK[how]; const open = R.items.filter((i) => i.kind === 'asked' && !i.verdict).length; const not = R.items.filter((i) => i.kind === 'asked' && ['partial', 'not_done'].includes(i.verdict || i.said)).length;
  const warn = ['approve', 'check', 'publish'].includes(how) ? [open && `${open} ${open === 1 ? 'instruction is' : 'instructions are'} not checked yet.`, not && `${not} ${not === 1 ? 'instruction is' : 'instructions are'} not completed, or only partly.`].filter(Boolean).join(' ') : '';
  const v = await dialog({ title, body: `${warn ? `<p class="notice warn">${warn}</p>` : ''}${how === 'publish' ? '<p>Visitors see it at once. What is there now stays in the version history.</p>' : how === 'store' ? '<p>It gets a Draft Reference ID and stays in the place it was made in. Nothing is published.</p>' : ''}${label ? `<div class="field"><label for="rv-t">${esc(label)}</label><textarea id="rv-t" rows="4" maxlength="4000"></textarea><span class="jo-err" data-rv-err role="alert"></span></div>` : ''}`,
    actions: [{ label: 'Back', value: null, ghost: true }, { label: ok, collect: (d) => ({ text: $('#rv-t', d)?.value.trim() || '' }), validate: (d) => { const good = !must || $('#rv-t', d).value.trim(); if (!good) $('[data-rv-err]', d).textContent = 'Write a few words first.'; return !!good; } }] });
  if (v) await act(btn, 'Saving…', { action: 'review_decide', how, text: v.text }, DONE[how]);
}
async function act(btn, label, { action, ...body }, done) {
  setBusy(btn, true, label);
  try { const r = await trace(action, { id: R.page.key, ...body }); live += 1; await draw(r); toast(done, 'success'); } finally { if (btn.isConnected) setBusy(btn, false); }
}
const judge = async (body) => { R.items = (await trace('review_compare', { id: R.page.key, ...body })).items; compare(); };

async function onClick(e) {
  const at = (s) => e.target.closest(s); let b;
  if ((b = at('[data-rv-do]'))) await decide(b);
  else if (at('[data-rv-all]')) await judge({ all: true });
  else if (at('[data-rv-talk]')) { $('#rv-c', root).scrollIntoView({ block: 'center' }); $('#rv-c', root).focus(); }
  else if (at('[data-rv-jump]')) { e.preventDefault(); $('#rv-pics', root).scrollIntoView({ behavior: 'smooth' }); }
  else if (at('[data-rv-add]')) {
    const v = await dialog({ title: 'A change you noticed', body: '<div class="field"><label for="rv-n">What was changed?</label><input id="rv-n" maxlength="2000"></div><div class="field"><label for="rv-k">It is</label><select id="rv-k"><option value="extra">An additional change, not asked for</option><option value="different">Different from the instructions</option></select></div>',
      actions: [{ label: 'Back', value: null, ghost: true }, { label: 'Add', collect: (d) => ({ add: $('#rv-n', d).value.trim(), verdict: $('#rv-k', d).value }), validate: (d) => { if ($('#rv-n', d).value.trim()) return true; $('#rv-n', d).focus(); return false; } }] });
    if (v) await judge(v);
  }
}
async function onChange(e) {
  const t = e.target; const k = t.dataset;
  if (k.rvVerdict) await judge({ item: +k.rvVerdict, verdict: t.value || null }); else if (k.rvTo) await judge({ item: +k.rvTo, answers: t.value }); else if (k.rvWord) { await judge({ item: +k.rvWord, comment: t.value }); toast('Comment saved.', 'success'); }
}
export const render = () => reviewPage($('[data-admin]'));
export { STATE, STAGE };
