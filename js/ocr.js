// FILE #538 · Reading details from an uploaded document in the browser (self-hosted Tesseract.js) · see docs/FILE-MAP.md
/* ==========================================================================
   CRDC — read a scanned document or photo (OCR) without sending it anywhere
   - The text recognition engine (Tesseract.js 7.0.0, Apache-2.0) and the
     English language data are served from CRDC's own server
     (js/vendor/tesseract/). The picture never leaves the browser for this.
   - extractFields() only proposes values (GSTIN, PAN, document number, date,
     amount, issuer). A person checks and corrects them before anything is
     saved; nothing found here is trusted on its own.
   - Identity numbers that should not be kept (Aadhaar-style 12-digit
     numbers) are never proposed; the reviewer is told one was seen.
   ========================================================================== */
import { url } from './components.js';

let workerPromise = null;

async function worker(onProgress) {
  if (!workerPromise) {
    workerPromise = (async () => {
      const T = await import('./vendor/tesseract/tesseract.esm.min.js');
      const createWorker = T.createWorker || T.default?.createWorker;
      const base = new URL(url('js/vendor/tesseract/'), location.href).href;
      return createWorker('eng', 1, {
        workerPath: `${base}worker.min.js`, corePath: `${base}core`, langPath: `${base}lang`,
        workerBlobURL: false, cacheMethod: 'none', gzip: true,
        logger: (m) => { if (m.status === 'recognizing text' && typeof worker.progress === 'function') worker.progress(m.progress); },
      });
    })();
    workerPromise.catch(() => { workerPromise = null; });
  }
  worker.progress = onProgress;
  return workerPromise;
}

/** Can this file be read here? Photos and scans only (a PDF's details are typed by hand). */
export const canRead = (file) => !!file && /^image\/(jpeg|png|webp)$/.test(file.type);

/** The text in an image file. onProgress(0..1) while it reads. */
export async function readText(file, onProgress) {
  if (!canRead(file)) throw new Error('Text can be read from JPG, PNG or WebP pictures. For a PDF, type the details yourself.');
  const w = await worker(onProgress);
  const { data } = await w.recognize(file);
  return { text: data?.text || '', confidence: Math.round(data?.confidence || 0) };
}

/** Stop the engine (frees memory) when the person is done. */
export async function stop() {
  const p = workerPromise; workerPromise = null;
  if (p) { try { (await p).terminate(); } catch { /* already gone */ } }
}

/* GSTIN: 2-digit state, PAN (5 letters, 4 digits, letter), entity number, 'Z', check character (mod 36). */
const B36 = '0123456789ABCDEFGHIJKLMNOPQRSTUVWXYZ';
export function gstinCheckOk(g) {
  if (!/^[0-9A-Z]{15}$/.test(g)) return false;
  let sum = 0;
  for (let i = 0; i < 14; i++) { const p = B36.indexOf(g[i]) * (i % 2 ? 2 : 1); sum += Math.floor(p / 36) + (p % 36); }
  return B36[(36 - (sum % 36)) % 36] === g[14];
}
const TO_DIGIT = { O: '0', D: '0', Q: '0', I: '1', L: '1', Z: '2', S: '5', B: '8', G: '6', T: '7' };
const TO_LETTER = { 0: 'O', 1: 'I', 2: 'Z', 5: 'S', 8: 'B', 6: 'G', 7: 'T', 4: 'A' };
/** A GSTIN in recognised text, with the usual misreadings (O/0, I/1, Z/2/7…) put right by position. */
function findGstin(up) {
  const cands = [...up.replace(/[^A-Z0-9]+/g, ' ').matchAll(/\b[A-Z0-9]{15}\b/g)].map((m) => m[0]);
  let loose = null;
  for (const c of cands) {
    const fixed = [...c].map((ch, i) => {
      if (i < 2 || (i >= 7 && i <= 10)) return TO_DIGIT[ch] || ch;
      if ((i >= 2 && i <= 6) || i === 11) return TO_LETTER[ch] || ch;
      if (i === 13) return ch === '7' || ch === '2' ? 'Z' : ch;
      return ch;
    }).join('');
    if (!/^\d{2}[A-Z]{5}\d{4}[A-Z][1-9A-Z]Z[0-9A-Z]$/.test(fixed)) continue;
    if (gstinCheckOk(fixed)) return { value: fixed, checked: true };
    loose ??= { value: fixed, checked: false };
  }
  return loose;
}

const MONTHS = { jan: 1, feb: 2, mar: 3, apr: 4, may: 5, jun: 6, jul: 7, aug: 8, sep: 9, sept: 9, oct: 10, nov: 11, dec: 12 };
const iso = (y, m, d) => {
  y = +y; m = +m; d = +d; if (y < 100) y += 2000;
  if (!(y > 1900 && y < 2200 && m >= 1 && m <= 12 && d >= 1 && d <= 31)) return '';
  return `${y}-${String(m).padStart(2, '0')}-${String(d).padStart(2, '0')}`;
};

/**
 * Proposed details from recognised text. Every value is a suggestion for a person to check.
 * Returns { fields: {gstin, pan, number, date, amount, issuer}, notes: [..] }.
 */
export function extractFields(text) {
  const t = String(text || '').replace(/[|]/g, 'I');
  const flat = t.replace(/\s+/g, ' ');
  const up = flat.toUpperCase();
  const fields = {}; const notes = [];
  const g = findGstin(up);
  const gstin = g ? [g.value] : null;
  if (g) { fields.gstin = g.value; if (!g.checked) notes.push('The GSTIN read from the document does not pass its check digit: compare every character with the document.'); }
  const pan = up.replace(gstin?.[0] || '#', ' ').match(/\b[A-Z]{3}[ABCFGHLJPT][A-Z]\d{4}[A-Z]\b/);
  if (pan) fields.pan = pan[0];
  if (/\b\d{4}\s?\d{4}\s?\d{4}\b/.test(flat) && /aadhaar|aadhar|uidai|government of india/i.test(flat)) {
    notes.push('A 12-digit identity number seems to be on this document. It was not copied: CRDC keeps only what the bill needs.');
  }
  const num = flat.match(/\b(?:invoice|bill|order|p\.?o\.?|certificate|registration|receipt|ref(?:erence)?|doc(?:ument)?)\s*(?:no\.?|number|#|id)\s*[:.\-]?\s*([A-Z0-9][A-Z0-9/\-]{2,30})/i);
  if (num) fields.number = num[1];
  let date = '';
  const d1 = flat.match(/\b(\d{1,2})[./-](\d{1,2})[./-](\d{2,4})\b/);
  if (d1) date = iso(d1[3], d1[2], d1[1]);
  if (!date) { const d2 = flat.match(/\b(\d{1,2})\s*(jan|feb|mar|apr|may|jun|jul|aug|sept?|oct|nov|dec)[a-z]*[\s,.-]*(\d{4})\b/i); if (d2) date = iso(d2[3], MONTHS[d2[2].toLowerCase()], d2[1]); }
  if (!date) { const d3 = flat.match(/\b(\d{4})-(\d{2})-(\d{2})\b/); if (d3) date = iso(d3[1], d3[2], d3[3]); }
  if (date) fields.date = date;
  const amounts = [...flat.matchAll(/(?:₹|rs\.?|inr|total|amount|grand total)\s*[:.]?\s*([\d,]+(?:\.\d{1,2})?)/gi)]
    .map((m) => Number(m[1].replace(/,/g, ''))).filter((n) => n > 0 && n < 1e10);
  if (amounts.length) fields.amount = String(Math.max(...amounts));
  const first = t.split('\n').map((l) => l.trim()).find((l) => l.length >= 4 && /[A-Za-z]{3}/.test(l) && !/^(tax invoice|invoice|bill|receipt|original|duplicate)$/i.test(l));
  if (first) fields.issuer = first.slice(0, 160);
  return { fields, notes };
}

/**
 * A business or person from their GST registration certificate (Form GST REG-06) or PAN card:
 * { name, trade_name, gstin, pan, state, address }. Suggestions only, for a person to check.
 * The state comes from the GSTIN's first two digits when there is one.
 */
export function extractParty(text, states = []) {
  const lines = String(text || '').split('\n').map((l) => l.replace(/[|]/g, 'I').replace(/\s+/g, ' ').trim()).filter(Boolean);
  const { fields: f, notes } = extractFields(text);
  const out = {};
  if (f.gstin) out.gstin = f.gstin;
  if (f.pan || f.gstin) out.pan = f.pan || f.gstin.slice(2, 12);
  // "Legal Name  XYZ" / "1. Legal Name : XYZ" (the value may be on the next line)
  const after = (re) => {
    for (let i = 0; i < lines.length; i++) {
      const m = lines[i].match(re);
      if (!m) continue;
      const rest = lines[i].slice(m.index + m[0].length).replace(/^[\s:.\-–]+/, '').trim();
      if (rest.length >= 2) return rest;
      if (lines[i + 1] && !/:\s*$/.test(lines[i + 1])) return lines[i + 1];
    }
    return '';
  };
  const legal = after(/\blegal\s+name(\s+of\s+business)?\b/i);
  const trade = after(/\btrade\s+name\b(,?\s*if\s+any)?/i);
  let name = legal;
  if (!name && /income\s*tax|permanent\s+account/i.test(text)) name = after(/^(name|नाम\s*\/?\s*name)\b/i);
  if (name) out.name = name.replace(/\s{2,}/g, ' ').slice(0, 200);
  if (trade && trade.toLowerCase() !== (name || '').toLowerCase()) out.trade_name = trade.slice(0, 200);
  // Address: the line(s) after "Address of Principal Place of Business", up to the PIN code.
  const ai = lines.findIndex((l) => /address\s+of\s+principal\s+place|principal\s+place\s+of\s+business|^address\b/i.test(l));
  if (ai >= 0) {
    const parts = [];
    const first = lines[ai].replace(/^.*\b(business|address)\b\s*[:.\-–]?\s*/i, '').trim();
    if (first.length > 3) parts.push(first);
    for (let i = ai + 1; i < lines.length && parts.join(', ').length < 400; i++) {
      if (/^\d+\.?\s*(date|period|type|particulars|constitution)/i.test(lines[i])) break;
      parts.push(lines[i]);
      if (/\b\d{6}\b/.test(lines[i])) break;
    }
    if (parts.length) out.address = parts.join(', ').slice(0, 1000);
  }
  if (out.gstin) { const st = states.find(([c]) => c === out.gstin.slice(0, 2)); if (st) out.state = st[1]; }
  return { fields: out, notes };
}
