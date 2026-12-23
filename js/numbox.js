/*
 * A number to type beside a slider: [−] [ 24 px ] [+]
 *
 * The slider stays the one control the page listens to. What is typed is put into the slider, which then reports it
 * with its own "input" and "change" events, so every form that has a slider works with the box as it is.
 * Markup: an element with data-nb-row that holds the slider (input type=range) and one numBox().
 */
import { esc } from './components.js';

const tidy = (n) => String(+(+n).toFixed(3));
const decimals = (n) => (String(n).split('.')[1] || '').length;

/** v: the number shown ('' = none of its own, ph is shown in grey); mul: what the box shows for 1 on the slider. */
export function numBox({ v = '', ph = '', unit = '', label = '', mul = 1, attrs = '' } = {}) {
  const name = esc(`${label}${unit ? ` (${unit})` : ''}`);
  return `<span class="nb" data-nb><button type="button" data-nb-step="-1" aria-label="${esc(label)}: less">−</button><input type="number" step="any" enterkeyhint="done" autocomplete="off" data-nb-in data-mul="${mul}" value="${v === '' ? '' : tidy(v * mul)}" placeholder="${esc(ph)}" aria-label="${name}: type a number" ${attrs}>${unit ? `<i>${esc(unit)}</i>` : ''}<button type="button" data-nb-step="1" aria-label="${esc(label)}: more">+</button></span>`;
}
/** Show a number in a box (or in a plain output); a box that is being typed in is left alone. */
export function showNum(el, v, unit = '') {
  if (!el) return;
  if (el.tagName !== 'INPUT') el.textContent = `${v}${unit}`;
  else if (el !== document.activeElement) el.value = v === '' || v == null || Number.isNaN(+v) ? '' : tidy(v);
}

const rowOf = (el) => el.closest?.('[data-nb-row]');
const slider = (el) => rowOf(el)?.querySelector('input[type="range"]');
const send = (range, type) => range.dispatchEvent(new Event(type, { bubbles: true }));
/** Put a number into the slider, exactly as typed (not rounded to the slider's steps, only to whole numbers where it has those). */
function put(range, n) {
  range.dataset.step ||= range.step || '1';
  const d = Math.max(decimals(range.dataset.step), +range.dataset.step < 1 ? 2 : 0);
  const v = Math.min(+range.max, Math.max(+range.min, +n.toFixed(d)));
  range.step = 'any'; range.value = v; send(range, 'input');
  return v;
}

let owed = null; let timer = null;
/** The slider's "change" (many forms draw themselves anew on it) waits until the next box has been tapped and left. */
function settle(range) { owed = range || owed; clearTimeout(timer); timer = setTimeout(() => { if (!owed || document.activeElement?.matches?.('[data-nb-in]')) return; const r = owed; owed = null; if (r.isConnected) send(r, 'change'); }, 250); }

function onInput(e) {
  const el = e.target;
  if (el.matches?.('[data-nb-in]')) {   // while typing: the page follows as soon as the number is a possible one
    e.stopPropagation();
    const range = slider(el); const n = el.value === '' ? NaN : +el.value / +el.dataset.mul;
    if (range && !range.disabled && n >= +range.min && n <= +range.max) { put(range, n); owed = range; }
  } else if (el.type === 'range') {
    const box = rowOf(el)?.querySelector('[data-nb-in]'); if (!box) return;
    if (el.dataset.step && e.isTrusted) el.step = el.dataset.step;
    if (box !== document.activeElement) box.value = tidy(el.value * +box.dataset.mul);
  }
}
function onChange(e) {
  const el = e.target; if (!el.matches?.('[data-nb-in]')) return;
  e.stopPropagation();
  const range = slider(el); if (!range) return;
  if (el.value === '') { settle(); return; }
  el.value = tidy(put(range, +el.value / +el.dataset.mul) * +el.dataset.mul); settle(range);
}
function onClick(e) {
  const b = e.target.closest?.('[data-nb-step]'); if (!b) return;
  e.preventDefault(); e.stopPropagation();
  const range = slider(b); if (!range || range.disabled) return;
  const v = put(range, +range.value + +b.dataset.nbStep * +(range.dataset.step || range.step || 1));
  const box = rowOf(b).querySelector('[data-nb-in]'); box.value = tidy(v * +box.dataset.mul); settle(range);
}
document.addEventListener('input', onInput, true);
document.addEventListener('change', onChange, true);
document.addEventListener('click', onClick, true);
document.addEventListener('focusin', (e) => { if (e.target.matches?.('[data-nb-in]')) e.target.select(); });
document.addEventListener('focusout', (e) => { if (e.target.matches?.('[data-nb-in]') && owed) settle(); });
document.addEventListener('keydown', (e) => { if (e.key === 'Enter' && e.target.matches?.('[data-nb-in]')) { e.preventDefault(); e.target.blur(); } }, true);
