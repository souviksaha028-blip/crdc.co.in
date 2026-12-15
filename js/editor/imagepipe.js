// FILE #722 · Creative Editor: the image pipeline (crop, colour, background, text, shapes) · see docs/FILE-MAP.md
/* ==========================================================================
   CRDC Creative Editor — image pipeline
   --------------------------------------------------------------------------
   render(source, recipe, { maxSide }) draws the original image with every
   edit of the recipe onto a new canvas. The original is never changed: the
   same recipe can be rendered again at any size (small for the live preview,
   full size when saving), and it is stored with the edited version so the
   administrator can see exactly what was done.

   Pure browser technology: <canvas> and pixel arithmetic. Nothing is loaded
   from elsewhere, and nothing runs until the editor is opened.
   ========================================================================== */

export const ADJUST = [
  ['exposure', 'Exposure'], ['brightness', 'Brightness'], ['contrast', 'Contrast'], ['highlights', 'Highlights'], ['shadows', 'Shadows'],
  ['saturation', 'Saturation'], ['vibrance', 'Vibrance'], ['temperature', 'Temperature'], ['tint', 'Tint'], ['clarity', 'Clarity'], ['sharpness', 'Sharpness'],
];
export const FILTERS = [['none', 'Original'], ['warm', 'Warm'], ['cool', 'Cool'], ['sepia', 'Sepia'], ['fade', 'Fade'], ['vivid', 'Vivid'], ['matte', 'Matte'], ['noir', 'Noir']];
export const FONTS = [['display', 'CRDC Matra', '"CRDC Matra", "Cormorant Garamond", Georgia, serif'], ['serif', 'Cormorant Garamond', '"Cormorant Garamond", Georgia, serif'], ['sans', 'Hanken Grotesk', '"Hanken Grotesk", system-ui, sans-serif']];
export const SWATCHES = ['#0d1530', '#26367a', '#b0935a', '#f1ebdf', '#f8f5ef', '#17181c', '#ffffff', '#3e6a5b', '#a8743a', '#9a3e2d'];

export function blankRecipe() {
  return {
    v: 1, rotate: 0, straighten: 0, flipH: false, flipV: false, crop: null, aspect: 'free', resize: null,
    adjust: Object.fromEntries(ADJUST.map(([k]) => [k, 0])),
    effects: { blur: 0, vignette: 0, grayscale: false, bw: false, filter: 'none' },
    background: { mode: 'original', color: '#f1ebdf', image: null, blur: 12, tolerance: 18, feather: 2 },
    overlays: [], border: { width: 0, color: '#0d1530' }, watermark: { text: '', position: 'br', opacity: 55, size: 4 },
    opacity: 100, retouch: [],
  };
}

/** Did the recipe change anything? */
export function isEdited(r) {
  const b = blankRecipe();
  const strip = (x) => JSON.stringify({ ...x, aspect: undefined });
  return strip(r) !== strip(b);
}

/** Needs an alpha channel (PNG) when saved? */
export const needsAlpha = (r) => r.opacity < 100 || r.background.mode === 'transparent';

const clamp = (v) => (v < 0 ? 0 : v > 255 ? 255 : v);

/* ---------------------------------------------------------- geometry -- */
/** Rotation (quarter turns and straighten), flips; returns a canvas at `scale` of the source. */
function geometry(src, r, scale) {
  const sw = Math.round(src.width * scale), sh = Math.round(src.height * scale);
  const q = ((r.rotate % 360) + 360) % 360;
  const swap = q === 90 || q === 270;
  const w0 = swap ? sh : sw, h0 = swap ? sw : sh;
  const a = (r.straighten || 0) * Math.PI / 180;
  // Straighten: rotate a little and enlarge so that no empty corners show.
  const k = a ? Math.abs(Math.cos(a)) + Math.abs(Math.sin(a)) * Math.max(w0 / h0, h0 / w0) : 1;
  const c = canvas(w0, h0);
  const g = c.getContext('2d');
  g.imageSmoothingQuality = 'high';
  g.translate(w0 / 2, h0 / 2);
  g.rotate(a);
  g.scale(k * (r.flipH ? -1 : 1), k * (r.flipV ? -1 : 1));
  g.rotate(q * Math.PI / 180);
  g.drawImage(src, -sw / 2, -sh / 2, sw, sh);
  return c;
}

export function canvas(w, h) {
  const c = document.createElement('canvas');
  c.width = Math.max(1, Math.round(w)); c.height = Math.max(1, Math.round(h));
  return c;
}

/** Size of the image after rotation and crop, before any resize, at full scale. */
export function croppedSize(src, r) {
  const q = ((r.rotate % 360) + 360) % 360;
  const w = q === 90 || q === 270 ? src.height : src.width;
  const h = q === 90 || q === 270 ? src.width : src.height;
  const c = r.crop || { x: 0, y: 0, w: 1, h: 1 };
  return { w: Math.round(w * c.w), h: Math.round(h * c.h) };
}

/* -------------------------------------------------------------- blur -- */
/** Fast blur of RGBA pixels (three box passes approximate a gaussian). */
export function blurPixels(data, w, h, radius) {
  const r = Math.max(1, Math.round(radius));
  const tmp = new Uint8ClampedArray(data.length);
  for (let pass = 0; pass < 3; pass++) {
    boxH(data, tmp, w, h, r); boxV(tmp, data, w, h, r);
  }
  return data;
}
function boxH(src, dst, w, h, r) {
  const div = r + r + 1;
  for (let y = 0; y < h; y++) {
    const row = y * w * 4;
    for (let ch = 0; ch < 4; ch++) {
      let sum = 0;
      for (let i = -r; i <= r; i++) sum += src[row + Math.min(w - 1, Math.max(0, i)) * 4 + ch];
      for (let x = 0; x < w; x++) {
        dst[row + x * 4 + ch] = sum / div;
        sum += src[row + Math.min(w - 1, x + r + 1) * 4 + ch] - src[row + Math.max(0, x - r) * 4 + ch];
      }
    }
  }
}
function boxV(src, dst, w, h, r) {
  const div = r + r + 1;
  for (let x = 0; x < w; x++) {
    for (let ch = 0; ch < 4; ch++) {
      let sum = 0;
      for (let i = -r; i <= r; i++) sum += src[Math.min(h - 1, Math.max(0, i)) * w * 4 + x * 4 + ch];
      for (let y = 0; y < h; y++) {
        dst[y * w * 4 + x * 4 + ch] = sum / div;
        sum += src[Math.min(h - 1, y + r + 1) * w * 4 + x * 4 + ch] - src[Math.max(0, y - r) * w * 4 + x * 4 + ch];
      }
    }
  }
}

function blurredCanvas(c, radius) {
  const out = canvas(c.width, c.height);
  const g = out.getContext('2d');
  g.drawImage(c, 0, 0);
  const id = g.getImageData(0, 0, out.width, out.height);
  blurPixels(id.data, out.width, out.height, radius);
  g.putImageData(id, 0, 0);
  return out;
}

/* ---------------------------------------------------------- retouch -- */
/** Spot healing: fill each circle from the pixels around its edge. Spots are in 0..1 of the cropped image. */
function retouch(g, w, h, spots) {
  if (!spots?.length) return;
  const id = g.getImageData(0, 0, w, h);
  const d = id.data;
  for (const s of spots) {
    const cx = s.x * w, cy = s.y * h, rad = Math.max(2, s.r * Math.max(w, h));
    const x0 = Math.max(0, Math.floor(cx - rad)), x1 = Math.min(w - 1, Math.ceil(cx + rad));
    const y0 = Math.max(0, Math.floor(cy - rad)), y1 = Math.min(h - 1, Math.ceil(cy + rad));
    const at = (x, y) => (Math.min(h - 1, Math.max(0, Math.round(y))) * w + Math.min(w - 1, Math.max(0, Math.round(x)))) * 4;
    const src = d.slice();
    for (let y = y0; y <= y1; y++) {
      for (let x = x0; x <= x1; x++) {
        const dx = x - cx, dy = y - cy, dist = Math.hypot(dx, dy);
        if (dist > rad) continue;
        // Interpolate between the edge points left/right and above/below.
        const hw = Math.sqrt(Math.max(0, rad * rad - dy * dy)), vh = Math.sqrt(Math.max(0, rad * rad - dx * dx));
        const L = at(cx - hw - 1, y), R = at(cx + hw + 1, y), T = at(x, cy - vh - 1), B = at(x, cy + vh + 1);
        const tx = hw ? (x - (cx - hw)) / (2 * hw) : 0.5, ty = vh ? (y - (cy - vh)) / (2 * vh) : 0.5;
        const edge = dist / rad; const keep = Math.pow(edge, 4);   // soft edge
        const i = (y * w + x) * 4;
        for (let ch = 0; ch < 3; ch++) {
          const fill = ((src[L + ch] * (1 - tx) + src[R + ch] * tx) + (src[T + ch] * (1 - ty) + src[B + ch] * ty)) / 2;
          d[i + ch] = fill * (1 - keep) + src[i + ch] * keep;
        }
      }
    }
  }
  g.putImageData(id, 0, 0);
}

/* ------------------------------------------------------- background -- */
/**
 * Separate a subject from a plain background: the colours along the image border are taken as the
 * background, and everything connected to the border within `tolerance` is masked out (flood fill).
 * Works for studio photographs on plain walls, paper or tables; says so in the editor.
 */
export function backgroundMask(c, tolerance, feather) {
  const w = c.width, h = c.height;
  const d = c.getContext('2d').getImageData(0, 0, w, h).data;
  // Background colour: the median of the border pixels.
  const border = [];
  for (let x = 0; x < w; x += 2) { border.push((x) * 4, ((h - 1) * w + x) * 4); }
  for (let y = 0; y < h; y += 2) { border.push((y * w) * 4, (y * w + w - 1) * 4); }
  const med = [0, 1, 2].map((ch) => { const v = border.map((i) => d[i + ch]).sort((a, b) => a - b); return v[v.length >> 1]; });
  const tol = (tolerance / 100) * 441;   // 441 = longest distance in RGB
  const near = (i) => Math.hypot(d[i] - med[0], d[i + 1] - med[1], d[i + 2] - med[2]) <= tol;
  const mask = new Uint8Array(w * h);   // 1 = background
  const stack = [];
  for (const i of border) { const p = i >> 2; if (!mask[p] && near(i)) { mask[p] = 1; stack.push(p); } }
  while (stack.length) {
    const p = stack.pop(); const x = p % w, y = (p / w) | 0;
    const nb = [x > 0 ? p - 1 : -1, x < w - 1 ? p + 1 : -1, y > 0 ? p - w : -1, y < h - 1 ? p + w : -1];
    for (const q of nb) if (q >= 0 && !mask[q] && near(q * 4)) { mask[q] = 1; stack.push(q); }
  }
  // Alpha of the subject: 255 inside, 0 for background, softened at the edge.
  const a = new Uint8ClampedArray(w * h * 4);
  for (let p = 0; p < w * h; p++) a[p * 4 + 3] = mask[p] ? 0 : 255;
  if (feather > 0) blurPixels(a, w, h, feather);
  return a;
}

function backgroundLayer(c, r, bgImage) {
  const w = c.width, h = c.height;
  const bg = canvas(w, h); const g = bg.getContext('2d');
  const b = r.background;
  if (b.mode === 'color') { g.fillStyle = b.color || '#ffffff'; g.fillRect(0, 0, w, h); }
  if (b.mode === 'blur') g.drawImage(blurredCanvas(c, Math.max(2, (b.blur || 12) * Math.max(w, h) / 1000)), 0, 0);
  if (b.mode === 'image' && bgImage) {
    const s = Math.max(w / bgImage.width, h / bgImage.height);
    g.drawImage(bgImage, (w - bgImage.width * s) / 2, (h - bgImage.height * s) / 2, bgImage.width * s, bgImage.height * s);
  }
  return bg;
}

/* ----------------------------------------------------------- colour -- */
const FILTER_M = {
  warm: [1.08, 0, 0, 0, 1, 0, 0, 0, 0.9], cool: [0.92, 0, 0, 0, 1, 0, 0, 0, 1.1],
  sepia: [0.393, 0.769, 0.189, 0.349, 0.686, 0.168, 0.272, 0.534, 0.131],
  vivid: [1.25, -0.125, -0.125, -0.125, 1.25, -0.125, -0.125, -0.125, 1.25],
};
function colour(id, r) {
  const d = id.data; const A = r.adjust; const E = r.effects;
  const exp = Math.pow(2, (A.exposure || 0) / 50);
  const bri = (A.brightness || 0) * 1.28;
  const con = (A.contrast || 0) / 100; const cf = (1 + con) / (1 - Math.min(0.99, con));
  const sat = 1 + (A.saturation || 0) / 100;
  const vib = (A.vibrance || 0) / 100;
  const temp = (A.temperature || 0) / 100 * 30, tint = (A.tint || 0) / 100 * 30;
  const hi = (A.highlights || 0) / 100, sh = (A.shadows || 0) / 100;
  const M = FILTER_M[E.filter];
  const fade = E.filter === 'fade' ? 0.18 : E.filter === 'matte' ? 0.1 : 0;
  const noir = E.filter === 'noir';
  for (let i = 0; i < d.length; i += 4) {
    let R = d[i] * exp, G = d[i + 1] * exp, B = d[i + 2] * exp;
    R += bri + temp; G += bri + tint * -0.5; B += bri - temp; R += tint * 0.25; B += tint * 0.25;
    let L = 0.2126 * R + 0.7152 * G + 0.0722 * B;
    if (hi || sh) {
      const t = L / 255;
      const lift = sh * (1 - t) * (1 - t) * 90 + hi * t * t * 90;
      R += lift; G += lift; B += lift; L += lift;
    }
    R = (R - 128) * cf + 128; G = (G - 128) * cf + 128; B = (B - 128) * cf + 128;
    L = 0.2126 * R + 0.7152 * G + 0.0722 * B;
    let s = sat;
    if (vib) { const mx = Math.max(R, G, B), mn = Math.min(R, G, B); const cur = mx ? (mx - mn) / mx : 0; s *= 1 + vib * (1 - cur); }
    R = L + (R - L) * s; G = L + (G - L) * s; B = L + (B - L) * s;
    if (M) { const r0 = R, g0 = G, b0 = B; R = r0 * M[0] + g0 * M[1] + b0 * M[2]; G = r0 * M[3] + g0 * M[4] + b0 * M[5]; B = r0 * M[6] + g0 * M[7] + b0 * M[8]; }
    if (fade) { R = R * (1 - fade) + 128 * fade + 10; G = G * (1 - fade) + 128 * fade + 6; B = B * (1 - fade) + 128 * fade; }
    if (E.grayscale || E.bw || noir) {
      let y = 0.2126 * R + 0.7152 * G + 0.0722 * B;
      if (E.bw || noir) y = (y - 128) * 1.45 + 128;   // black and white: deeper contrast than grayscale
      R = G = B = y;
    }
    d[i] = clamp(R); d[i + 1] = clamp(G); d[i + 2] = clamp(B);
  }
}

/** Unsharp mask: sharpness (fine detail) and clarity (local contrast, wide radius). */
function detail(id, w, h, amount, radius) {
  if (!amount) return;
  const blurred = new Uint8ClampedArray(id.data);
  blurPixels(blurred, w, h, radius);
  const d = id.data; const k = amount / 100 * (radius > 3 ? 0.8 : 1.6);
  for (let i = 0; i < d.length; i += 4) {
    for (let ch = 0; ch < 3; ch++) d[i + ch] = clamp(d[i + ch] + (d[i + ch] - blurred[i + ch]) * k);
  }
}

/* --------------------------------------------------------- overlays -- */
function fontFor(key) { return (FONTS.find((f) => f[0] === key) || FONTS[0])[2]; }

export function drawOverlays(g, w, h, r, { selected = -1 } = {}) {
  const S = Math.max(w, h);
  r.overlays.forEach((o, i) => {
    g.save();
    g.globalAlpha = (o.opacity ?? 100) / 100;
    if (o.type === 'text') {
      const size = (o.size || 6) / 100 * S;
      g.font = `${o.italic ? 'italic ' : ''}${o.weight || 400} ${size}px ${fontFor(o.font)}`;
      g.textAlign = o.align || 'center'; g.textBaseline = 'middle';
      const lines = String(o.text || '').split('\n');
      if (o.bg) {
        const tw = Math.max(...lines.map((l) => g.measureText(l).width)) + size * 0.8;
        const th = lines.length * size * 1.2 + size * 0.4;
        const x0 = g.textAlign === 'center' ? o.x * w - tw / 2 : g.textAlign === 'right' ? o.x * w - tw + size * 0.4 : o.x * w - size * 0.4;
        g.fillStyle = o.bg; g.fillRect(x0, o.y * h - th / 2, tw, th);
      }
      g.fillStyle = o.color || '#ffffff';
      lines.forEach((l, k) => g.fillText(l, o.x * w, o.y * h + (k - (lines.length - 1) / 2) * size * 1.2));
    } else {
      const x = o.x * w, y = o.y * h, bw = o.w * w, bh = o.h * h;
      g.lineWidth = (o.stroke ?? 0.4) / 100 * S;
      g.strokeStyle = o.color || '#ffffff';
      g.fillStyle = o.fill || 'transparent';
      g.beginPath();
      if (o.type === 'ellipse') g.ellipse(x + bw / 2, y + bh / 2, Math.abs(bw / 2), Math.abs(bh / 2), 0, 0, Math.PI * 2);
      else if (o.type === 'line') { g.moveTo(x, y); g.lineTo(x + bw, y + bh); }
      else g.rect(x, y, bw, bh);
      if (o.fill && o.type !== 'line') g.fill();
      if (g.lineWidth > 0) g.stroke();
    }
    g.restore();
    if (i === selected) { g.save(); g.setLineDash([6, 4]); g.strokeStyle = '#b0935a'; g.lineWidth = 2; const b = overlayBox(g, w, h, o); g.strokeRect(b.x, b.y, b.w, b.h); g.restore(); }
  });
}

/** The box around an overlay, in pixels (for selection and dragging). */
export function overlayBox(g, w, h, o) {
  const S = Math.max(w, h);
  if (o.type === 'text') {
    const size = (o.size || 6) / 100 * S;
    g.save(); g.font = `${o.weight || 400} ${size}px ${fontFor(o.font)}`;
    const lines = String(o.text || '').split('\n');
    const tw = Math.max(1, ...lines.map((l) => g.measureText(l).width)); g.restore();
    const th = lines.length * size * 1.2;
    const x = (o.align || 'center') === 'center' ? o.x * w - tw / 2 : o.align === 'right' ? o.x * w - tw : o.x * w;
    return { x: x - 4, y: o.y * h - th / 2 - 4, w: tw + 8, h: th + 8 };
  }
  const x = Math.min(o.x, o.x + o.w) * w, y = Math.min(o.y, o.y + o.h) * h;
  return { x, y, w: Math.abs(o.w) * w, h: Math.abs(o.h) * h };
}

function watermark(g, w, h, wm) {
  if (!wm?.text) return;
  const size = (wm.size || 4) / 100 * Math.max(w, h);
  g.save();
  g.globalAlpha = (wm.opacity ?? 55) / 100;
  g.font = `400 ${size}px ${fontFor('display')}`;
  g.fillStyle = '#ffffff'; g.shadowColor = 'rgba(0,0,0,.45)'; g.shadowBlur = size / 6;
  const pad = size * 0.8;
  if (wm.position === 'tile') {
    g.translate(w / 2, h / 2); g.rotate(-Math.PI / 8); g.textAlign = 'center';
    for (let y = -h; y < h; y += size * 4) for (let x = -w; x < w; x += g.measureText(wm.text).width + size * 3) g.fillText(wm.text, x, y);
  } else {
    const p = wm.position || 'br';
    g.textAlign = p.includes('l') ? 'left' : p === 'c' ? 'center' : 'right';
    g.textBaseline = p.includes('t') ? 'top' : p === 'c' ? 'middle' : 'bottom';
    g.fillText(wm.text, p.includes('l') ? pad : p === 'c' ? w / 2 : w - pad, p.includes('t') ? pad : p === 'c' ? h / 2 : h - pad);
  }
  g.restore();
}

/* ------------------------------------------------------------ render -- */
/**
 * Draw the edited image.
 *   source  an <img>, ImageBitmap or canvas holding the ORIGINAL
 *   maxSide longest side of the result (preview), or 0 for full size (respects recipe.resize)
 *   bgImage optional <img> for the "custom image" background
 *   stage   'all' (default), or 'geometry' to stop after rotate/crop (used by the crop tool)
 */
export function render(source, r, { maxSide = 0, bgImage = null, stage = 'all', selected = -1 } = {}) {
  const full = croppedSize(source, r);
  let outW = full.w, outH = full.h;
  if (!maxSide && r.resize?.w && r.resize?.h) { outW = r.resize.w; outH = r.resize.h; }
  const limit = maxSide || 6000;
  const f = Math.min(1, limit / Math.max(outW, outH));
  outW = Math.max(1, Math.round(outW * f)); outH = Math.max(1, Math.round(outH * f));
  // Draw the source at the scale that the crop needs, so we never upscale more than necessary.
  const crop = r.crop || { x: 0, y: 0, w: 1, h: 1 };
  const geoScale = Math.min(1, Math.max(outW / (full.w || 1), outH / (full.h || 1)) / Math.max(0.0001, 1)) * 1;
  const geo = geometry(source, r, Math.min(1, geoScale * 1.0001));
  const c = canvas(outW, outH);
  const g = c.getContext('2d');
  g.imageSmoothingQuality = 'high';
  g.drawImage(geo, crop.x * geo.width, crop.y * geo.height, crop.w * geo.width, crop.h * geo.height, 0, 0, outW, outH);
  if (stage === 'geometry') return c;

  retouch(g, outW, outH, r.retouch);

  let id = g.getImageData(0, 0, outW, outH);
  const S = Math.max(outW, outH) / 1000;   // effects scale with the image size
  detail(id, outW, outH, r.adjust.clarity || 0, Math.max(4, 18 * S));
  detail(id, outW, outH, Math.max(0, r.adjust.sharpness || 0), Math.max(1, 1.2 * S));
  if ((r.adjust.sharpness || 0) < 0) blurPixels(id.data, outW, outH, -r.adjust.sharpness / 40 * Math.max(1, S));
  colour(id, r);
  if (r.effects.blur > 0) blurPixels(id.data, outW, outH, r.effects.blur * S * 1.5);
  g.putImageData(id, 0, 0);

  // Background: subject masked from a plain background, then placed on the chosen backdrop.
  if (r.background.mode !== 'original') {
    const fg = canvas(outW, outH); const fgc = fg.getContext('2d');
    fgc.drawImage(c, 0, 0);
    const m = backgroundMask(c, r.background.tolerance ?? 18, (r.background.feather ?? 2) * Math.max(1, S));
    const fid = fgc.getImageData(0, 0, outW, outH);
    for (let i = 3; i < fid.data.length; i += 4) fid.data[i] = m[i];
    fgc.putImageData(fid, 0, 0);
    const bg = backgroundLayer(c, r, bgImage);
    g.clearRect(0, 0, outW, outH);
    if (r.background.mode !== 'transparent') g.drawImage(bg, 0, 0);
    g.drawImage(fg, 0, 0);
  }

  if (r.effects.vignette > 0) {
    const grd = g.createRadialGradient(outW / 2, outH / 2, Math.min(outW, outH) * 0.25, outW / 2, outH / 2, Math.hypot(outW, outH) / 2);
    grd.addColorStop(0, 'rgba(0,0,0,0)'); grd.addColorStop(1, `rgba(0,0,0,${r.effects.vignette / 100 * 0.85})`);
    g.save(); g.globalCompositeOperation = 'source-atop'; g.fillStyle = grd; g.fillRect(0, 0, outW, outH); g.restore();
  }
  drawOverlays(g, outW, outH, r, { selected });
  watermark(g, outW, outH, r.watermark);
  if (r.border?.width > 0) {
    const bw = r.border.width / 100 * Math.min(outW, outH);
    g.save(); g.strokeStyle = r.border.color || '#0d1530'; g.lineWidth = bw * 2; g.strokeRect(0, 0, outW, outH); g.restore();
  }
  if (r.opacity < 100) {
    const o = canvas(outW, outH); const og = o.getContext('2d');
    og.globalAlpha = r.opacity / 100; og.drawImage(c, 0, 0);
    return o;
  }
  return c;
}

/** Canvas → Blob (PNG when transparency is needed, else JPEG). */
export function toBlob(c, alpha, quality = 0.9) {
  return new Promise((res, rej) => c.toBlob((b) => (b ? res(b) : rej(new Error('The image could not be saved'))), alpha ? 'image/png' : 'image/jpeg', quality));
}

/** Load an image from a File, Blob or address (same site, or a CORS-enabled one). */
export function loadImage(srcOrBlob) {
  return new Promise((resolve, reject) => {
    const img = new Image();
    img.decoding = 'async';
    const url = srcOrBlob instanceof Blob ? URL.createObjectURL(srcOrBlob) : srcOrBlob;
    if (!(srcOrBlob instanceof Blob)) img.crossOrigin = 'anonymous';
    img.onload = () => resolve(img);
    img.onerror = () => reject(new Error('This image could not be opened in the editor.'));
    img.src = url;
  });
}
