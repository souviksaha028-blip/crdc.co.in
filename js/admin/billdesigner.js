// FILE #743 · GST & Invoice: the bill designer (move, resize and style bill elements on an A4 page, templates, default) · see docs/FILE-MAP.md
/* ==========================================================================
   CRDC Admin — Bill designer
   A simple slide-editor-like page: the bill's elements sit on an A4 page.
   - Drag an element to move it, drag its corner to resize it (mouse, pen or
     finger); arrow keys nudge the selected one by 1 mm (Shift: 5 mm).
   - The panel on the right edits position, size, font, size, alignment and
     bold, the text of text boxes, and shows or hides optional elements.
   - Required invoice fields (title, CRDC's details, number and date, the
     customer, place of supply, lines, totals, tax summary, declaration,
     signature) can be moved and restyled but not hidden or removed; the
     server checks this again.
   - Designs are saved as templates; one is the default for new bills.
   - "Preview print / PDF" shows the page as it prints, with sample data.
   ========================================================================== */
import { $, $$, esc, toast, showError, confirmDialog } from '../components.js';
import { invoke } from '../database.js';
import { layoutBillHTML, fitBillLayout, billCss, SAMPLE } from '../billlayout.js';
import { paintBillQR } from '../hsn.js';

const api = (action, body = {}) => invoke('billtemplates', { action, ...body });
const clamp = (v, a, b) => Math.min(Math.max(v, a), b);
const r1 = (v) => Math.round(v * 10) / 10;

export async function designerTab(el) {
  let info = await api('list');
  let cur = null;          // {id, name, layout, is_default}
  let sel = -1;            // selected element index
  let dirty = false;
  const can = info.can_design;
  const labels = Object.fromEntries(info.elements.map((e) => [e.key, e.label]));
  const required = new Set(info.elements.filter((e) => e.required).map((e) => e.key));
  const pick = (t) => { cur = t ? structuredClone(t) : { id: null, name: 'New bill design', layout: structuredClone(info.default_layout), is_default: false }; sel = -1; dirty = !t; };
  pick(info.templates.find((t) => t.is_default) || info.templates[0] || null);

  const page = () => $('.bl-page', el);
  const scale = () => { const p = page(); return p ? p.getBoundingClientRect().width / p.offsetWidth : 1; };
  const mmPx = () => (page()?.offsetWidth || 794) / 210;

  const drawCanvas = () => {
    const box = $('[data-canvas]', el);
    box.innerHTML = layoutBillHTML({ ...SAMPLE, logo: '' }, cur.layout, { editing: true, labels });
    paintBillQR(box);
    $$('.bl-el', box).forEach((n) => {
      const i = +n.dataset.el;
      n.tabIndex = 0;
      n.classList.toggle('is-sel', i === sel);
      n.setAttribute('aria-label', labels[cur.layout.elements[i].key] || 'Element');
      if (can) n.insertAdjacentHTML('beforeend', '<span class="bd-handle" data-h="se" aria-hidden="true"></span><span class="bd-tag">' + esc(labels[n.dataset.key] || n.dataset.key) + '</span>');
    });
    billCss().then(fit);
    if (!box._ro && typeof ResizeObserver !== "undefined") { box._ro = new ResizeObserver(() => fit()); box._ro.observe(box); }
    fit();
  };
  // Fit the A4 page into the available width.
  const fit = () => { const wrap = $('[data-canvas]', el); const p = page(); if (!wrap || !p) return; const cs = getComputedStyle(wrap); const room = wrap.clientWidth - parseFloat(cs.paddingLeft) - parseFloat(cs.paddingRight); const s = Math.min(1, room / (96 / 25.4 * 210)); p.style.transform = `scale(${s})`; p.style.transformOrigin = 'top left'; wrap.style.height = `${p.offsetHeight * s + 12}px`; };

  const inspector = () => {
    const box = $('[data-insp]', el);
    const e = cur.layout.elements[sel];
    if (!e) {
      const missing = info.elements.filter((x) => x.multiple || !cur.layout.elements.some((y) => y.key === x.key));
      box.innerHTML = `<p class="small muted">Select an element on the page to move, resize or restyle it.</p>
        ${can ? `<div class="field mt-1"><label for="bd-add">Add an element</label><select id="bd-add" data-add><option value="">Choose…</option>${missing.map((x) => `<option value="${esc(x.key)}">${esc(x.label)}</option>`).join('')}</select></div>` : ''}
        <p class="small muted mt-1">Required invoice fields are marked ★ and always stay on the bill.</p>
        <ul class="plain small">${cur.layout.elements.map((x, i) => `<li><button type="button" class="link" data-sel="${i}">${required.has(x.key) ? '★ ' : ''}${esc(labels[x.key])}${x.key === 'text' && x.text ? `: ${esc(x.text.slice(0, 24))}` : ''}</button>${x.hidden ? ' <span class="muted">(hidden)</span>' : ''}</li>`).join('')}</ul>`;
      return;
    }
    const req = required.has(e.key);
    const num = (k, l, step = 1) => `<div class="field"><label for="bd-${k}">${l}</label><input id="bd-${k}" type="number" step="${step}" data-p="${k}" value="${e[k]}" ${can ? '' : 'disabled'}></div>`;
    box.innerHTML = `<h3 class="form-heading">${req ? '★ ' : ''}${esc(labels[e.key])}</h3>
      <div class="form-grid bd-grid">${num('x', 'Left (mm)', 0.5)}${num('y', 'Top (mm)', 0.5)}${num('w', 'Width (mm)', 0.5)}${num('h', 'Height (mm)', 0.5)}${num('size', 'Text size (pt)', 0.5)}
        <div class="field"><label for="bd-font">Font</label><select id="bd-font" data-p="font" ${can ? '' : 'disabled'}>${info.fonts.map((f) => `<option value="${f}" ${e.font === f ? 'selected' : ''}>${f === 'default' ? 'Site font' : f[0].toUpperCase() + f.slice(1)}</option>`).join('')}</select></div>
        <div class="field"><label for="bd-align">Alignment</label><select id="bd-align" data-p="align" ${can ? '' : 'disabled'}>${['left', 'center', 'right'].map((a) => `<option ${e.align === a ? 'selected' : ''}>${a}</option>`).join('')}</select></div>
        <label class="check"><input type="checkbox" data-p="bold" ${e.bold ? 'checked' : ''} ${can ? '' : 'disabled'}> Bold</label></div>
      ${e.key === 'text' ? `<div class="field"><label for="bd-text">Text</label><textarea id="bd-text" rows="3" maxlength="1000" data-p="text" ${can ? '' : 'disabled'}>${esc(e.text)}</textarea></div>` : ''}
      ${can ? `<div class="flex wrap-gap mt-1">${req ? '<span class="small muted">A required invoice field: it cannot be hidden or removed.</span>'
        : `<label class="check"><input type="checkbox" data-p="hidden" ${e.hidden ? 'checked' : ''}> Hidden</label><button type="button" class="btn small ghost danger" data-remove>Remove</button>`}</div>` : ''}
      <p class="mt-1"><button type="button" class="link small" data-sel="-1">← All elements</button></p>`;
  };

  const draw = () => {
    el.innerHTML = `<div class="flex between wrap-gap bd-bar">
        <div class="flex wrap-gap"><label class="small">Design <select data-tpl>${info.templates.map((t) => `<option value="${esc(t.id)}" ${cur.id === t.id ? 'selected' : ''}>${esc(t.name)}${t.is_default ? ' (default)' : ''}</option>`).join('')}${cur.id ? '' : `<option selected>${esc(cur.name)} (not saved)</option>`}</select></label>
          ${can ? `<input class="bd-name" data-name value="${esc(cur.name)}" maxlength="80" aria-label="Design name">` : ''}</div>
        <div class="flex wrap-gap">${can ? `<button class="btn small ghost" data-new>New</button>${cur.id ? '<button class="btn small ghost" data-dup>Duplicate</button>' : ''}${cur.id && !cur.is_default ? '<button class="btn small ghost" data-def>Make default</button><button class="btn small ghost danger" data-del>Delete</button>' : ''}` : ''}
          <button class="btn small ghost" data-preview>Preview print / PDF</button>${can ? '<button class="btn small" data-save>Save design</button>' : ''}</div></div>
      ${cur.is_default ? '<p class="small muted">This is the default design: new bills use it.</p>' : ''}
      <div class="bd-wrap"><div class="bd-canvas" data-canvas></div><aside class="bd-insp" data-insp></aside></div>
      <p class="small muted">Sample data only. Issued bills keep the design they were issued with.</p>`;
    drawCanvas(); inspector();
  };

  const setProp = (k, v) => {
    const e = cur.layout.elements[sel]; if (!e) return;
    if (['x', 'y', 'w', 'h', 'size'].includes(k)) v = r1(Number(v) || 0);
    if (k === 'w') v = clamp(v, 8, 210 - e.x); if (k === 'h') v = clamp(v, 5, 297 - e.y);
    if (k === 'x') v = clamp(v, 0, 210 - e.w); if (k === 'y') v = clamp(v, 0, 297 - e.h); if (k === 'size') v = clamp(v, 6, 28);
    e[k] = v; dirty = true; drawCanvas();
  };

  // Drag to move, drag the corner to resize.
  let drag = null;
  el.addEventListener('pointerdown', (ev) => {
    const n = ev.target.closest('.bl-el'); if (!n || !can) { if (!ev.target.closest('[data-insp]') && ev.target.closest('[data-canvas]')) { sel = -1; drawCanvas(); inspector(); } return; }
    sel = +n.dataset.el; const e = cur.layout.elements[sel];
    drag = { mode: ev.target.closest('.bd-handle') ? 'size' : 'move', sx: ev.clientX, sy: ev.clientY, x: e.x, y: e.y, w: e.w, h: e.h, id: ev.pointerId, node: n };
    n.setPointerCapture(ev.pointerId); ev.preventDefault();
    $$('.bl-el', el).forEach((m) => m.classList.toggle('is-sel', m === n)); inspector();
  });
  el.addEventListener('pointermove', (ev) => {
    if (!drag || ev.pointerId !== drag.id) return;
    const k = mmPx() * scale();
    const dx = (ev.clientX - drag.sx) / k; const dy = (ev.clientY - drag.sy) / k;
    const e = cur.layout.elements[sel];
    if (drag.mode === 'move') { e.x = r1(clamp(Math.round((drag.x + dx) * 2) / 2, 0, 210 - e.w)); e.y = r1(clamp(Math.round((drag.y + dy) * 2) / 2, 0, 297 - e.h)); }
    else { e.w = r1(clamp(Math.round((drag.w + dx) * 2) / 2, 8, 210 - e.x)); e.h = r1(clamp(Math.round((drag.h + dy) * 2) / 2, 5, 297 - e.y)); }
    Object.assign(drag.node.style, { left: `${e.x}mm`, top: `${e.y}mm`, width: `${e.w}mm`, minHeight: `${e.h}mm` });
    dirty = true;
  });
  const end = (ev) => { if (!drag || ev.pointerId !== drag.id) return; drag = null; drawCanvas(); inspector(); };
  el.addEventListener('pointerup', end); el.addEventListener('pointercancel', end);
  el.addEventListener('keydown', (ev) => {
    if (sel < 0 || !can || !ev.target.closest('.bl-el')) return;
    const st = ev.shiftKey ? 5 : 1; const e = cur.layout.elements[sel];
    const m = { ArrowLeft: ['x', -st], ArrowRight: ['x', st], ArrowUp: ['y', -st], ArrowDown: ['y', st] }[ev.key];
    if (!m) return; ev.preventDefault(); setProp(m[0], e[m[0]] + m[1]); inspector();
    $(`.bl-el[data-el="${sel}"]`, el)?.focus();
  });
  el.addEventListener('input', (ev) => {
    const p = ev.target.dataset.p; if (p && p !== 'hidden' && p !== 'bold') { setProp(p, ev.target.value); }
    if (ev.target.matches('[data-name]')) { cur.name = ev.target.value; dirty = true; }
  });
  el.addEventListener('change', async (ev) => {
    const p = ev.target.dataset.p;
    if (p === 'hidden' || p === 'bold') { setProp(p, ev.target.checked); }
    if (ev.target.matches('[data-tpl]')) {
      if (dirty && !(await confirmDialog('Leave without saving?', 'Changes to this design are not saved yet.', 'Leave'))) { ev.target.value = cur.id || ''; return; }
      pick(info.templates.find((t) => t.id === ev.target.value)); draw();
    }
    if (ev.target.matches('[data-add]') && ev.target.value) {
      const k = ev.target.value;
      cur.layout.elements.push({ key: k, x: 12, y: 120, w: k === 'items' ? 186 : 60, h: k === 'text' ? 10 : 20, size: 9, align: 'left', bold: false, font: 'default', text: k === 'text' ? 'Your text' : '', hidden: false });
      sel = cur.layout.elements.length - 1; dirty = true; drawCanvas(); inspector();
    }
  });
  el.addEventListener('click', async (ev) => {
    const t = ev.target;
    try {
      const s = t.closest('[data-sel]'); if (s) { sel = +s.dataset.sel; drawCanvas(); inspector(); if (sel >= 0) $(`.bl-el[data-el="${sel}"]`, el)?.focus(); }
      if (t.closest('[data-remove]')) { cur.layout.elements.splice(sel, 1); sel = -1; dirty = true; drawCanvas(); inspector(); }
      if (t.closest('[data-new]')) { if (dirty && !(await confirmDialog('Start a new design?', 'Changes to this design are not saved yet.', 'Start new'))) return; pick(null); draw(); }
      if (t.closest('[data-save]')) {
        const r = await api('save', { id: cur.id || undefined, name: cur.name, layout: cur.layout });
        info = { ...info, ...r }; pick(r.template); dirty = false; toast('Design saved.', 'success'); draw();
      }
      if (t.closest('[data-dup]')) { const r = await api('duplicate', { id: cur.id }); info = { ...info, ...r }; pick(r.template); toast('Copied.', 'success'); draw(); }
      if (t.closest('[data-def]')) { info = { ...info, ...(await api('set_default', { id: cur.id })) }; pick(info.templates.find((x) => x.id === cur.id)); toast('New bills now use this design.', 'success'); draw(); }
      if (t.closest('[data-del]') && await confirmDialog(`Delete “${cur.name}”?`, 'Draft bills using it switch to the default design. Issued bills keep their own copy.', 'Delete')) {
        info = { ...info, ...(await api('delete', { id: cur.id })) }; pick(info.templates.find((x) => x.is_default) || info.templates[0] || null); draw();
      }
      if (t.closest('[data-preview]')) previewPrint(layoutBillHTML({ ...SAMPLE }, cur.layout));
    } catch (err) { showError(err); }
  });
  addEventListener('resize', fit);
  draw();
}

/** Show a bill as it prints, with a button for the browser's print / save as PDF. */
export function previewPrint(html) {
  const wrap = document.createElement('div');
  wrap.className = 'print-target';
  wrap.innerHTML = `<div class="print-bar no-print"><button class="btn small" data-print>Print / save as PDF</button><button class="btn small ghost" data-x>Close preview</button></div><div class="invoice">${html}</div>`;
  document.body.appendChild(wrap);
  document.body.classList.add('printing');
  paintBillQR(wrap); fitBillLayout(wrap);
  wrap.addEventListener('click', (e) => {
    if (e.target.closest('[data-print]')) print();
    if (e.target.closest('[data-x]')) { wrap.remove(); document.body.classList.remove('printing'); }
  });
}
