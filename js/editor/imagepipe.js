// FILE #722 · Creative Editor: the image pipeline (crop, colour, background, text, shapes, layers, masks, blur brush) · see docs/FILE-MAP.md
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
    // Phase 5: a canvas larger (or smaller) than the picture, extra layers, and pixel tools on the picture.
    canvas: null,          // { w, h, x, y, bg } in pixels of the final picture; x/y = where the picture sits; bg = colour or 'transparent'
    baseOpacity: 100,      // opacity of the picture itself (layers and text keep their own)
    layers: [],            // image layers {type:'image', src} and pieces cut/copied from the picture {type:'clip', shape, at}; x,y,w,h in 0..1 of the canvas
                           // Phase 6: the picture itself {type:'base'} and merged layers {type:'group', children:[…] in 0..1 of the group}.
                           // Every layer may carry its own adjust{}, effects{}, invert, blurs[] (blur brush strokes) and mask {strokes[], invert}.
                           // output: { w, h, dpi, method, noise } Image size & resolution of the whole result (see resample)
                           // Addendum B: empty layers {type:'paint'} and every layer's own edits[] (paint, eraser, blur, cut, fill, keep; see applyEdit).
    ops: [],               // clone strokes, removed / masked / replaced areas and carved areas, in 0..1 of the picture
  };
}

/** Did the recipe change anything? */
export function isEdited(r) {
  const b = blankRecipe();
  const strip = (x) => JSON.stringify({ ...b, ...x, aspect: undefined, v: undefined, selections: undefined, layers: (x.layers || []).filter((l) => !isDefaultBase(l)) });
  return strip(r) !== strip(b);
}

/** Needs an alpha channel (PNG) when saved? */
export const needsAlpha = (r) => r.opacity < 100 || r.background.mode === 'transparent' || (r.baseOpacity ?? 100) < 100
  || r.canvas?.bg === 'transparent'
  || (!(r.canvas && r.canvas.bg !== 'transparent')   // removed areas show the canvas colour when there is one
    && ((r.ops || []).some((o) => (o.type === 'erase' && !o.fill) || o.type === 'mask' || (o.type === 'carve' && o.mode === 'cutout'))
      || baseLeavesGaps(r)));

/** Does the picture layer leave part of the result uncovered (moved, smaller, rotated, masked, see-through or hidden)? */
function baseLeavesGaps(r) {
  const f = findBase(r.layers); if (!f) return false;
  const l = f.layer, b = f.rect, e = 0.0005;
  return !!(l.hidden || (l.opacity ?? 100) < 100 || l.mask || l.rotate || (l.edits || []).some((x) => ['erase', 'clear', 'keep'].includes(x.op)) || b.x > e || b.y > e || b.x + b.w < 1 - e || b.y + b.h < 1 - e);
}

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
    if (o.hidden) return;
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

/* ------------------------------------------- shapes (selections) -- */
/** Shapes are {type:'rect', x, y, w, h} or {type:'poly', pts:[[x,y],…]} (freehand and polygon), in 0..1. */
export function shapeBox(s) {
  if (s.type === 'rect') return { x: Math.min(s.x, s.x + s.w), y: Math.min(s.y, s.y + s.h), w: Math.abs(s.w), h: Math.abs(s.h) };
  const xs = s.pts.map((p) => p[0]), ys = s.pts.map((p) => p[1]);
  const x = Math.min(...xs), y = Math.min(...ys);
  return { x, y, w: Math.max(...xs) - x, h: Math.max(...ys) - y };
}
export function shapePath(g, s, W, H, ox = 0, oy = 0) {
  g.beginPath();
  if (s.type === 'rect') { const b = shapeBox(s); g.rect(b.x * W - ox, b.y * H - oy, b.w * W, b.h * H); return; }
  s.pts.forEach(([x, y], i) => (i ? g.lineTo(x * W - ox, y * H - oy) : g.moveTo(x * W - ox, y * H - oy)));
  g.closePath();
}
/** A white-on-transparent mask of a shape, softened by `feather` pixels. */
function shapeMask(s, W, H, feather = 0) {
  const m = canvas(W, H); const g = m.getContext('2d');
  g.fillStyle = '#fff'; shapePath(g, s, W, H); g.fill();
  if (feather >= 1) { const id = g.getImageData(0, 0, W, H); blurPixels(id.data, W, H, feather / 2); g.putImageData(id, 0, 0); }
  return m;
}
/** Move a shape given in 0..1 of one rectangle into 0..1 of another (canvas ↔ picture). */
export function mapShape(s, from, to) {
  const fx = (x) => (from.x + x * from.w - to.x) / to.w, fy = (y) => (from.y + y * from.h - to.y) / to.h;
  if (s.type === 'rect') { const b = shapeBox(s); return { type: 'rect', x: fx(b.x), y: fy(b.y), w: b.w * from.w / to.w, h: b.h * from.h / to.h }; }
  return { type: 'poly', pts: s.pts.map(([x, y]) => [+fx(x).toFixed(5), +fy(y).toFixed(5)]) };
}

/* ------------------------------------------------- picture tools -- */
const featherPx = (o, W, H) => (o.feather || 0) / 100 * Math.max(W, H) * 0.02;

function cloneStroke(c, o) {
  const W = c.width, H = c.height; const S = Math.max(W, H);
  const rad = Math.max(1, (o.size || 3) / 100 * S);
  const hard = 1 - Math.min(0.95, (o.soft ?? 50) / 100);
  const m = canvas(W, H); const g = m.getContext('2d');
  const dot = (x, y) => {
    const grd = g.createRadialGradient(x, y, rad * hard, x, y, rad);
    grd.addColorStop(0, 'rgba(255,255,255,1)'); grd.addColorStop(1, 'rgba(255,255,255,0)');
    g.fillStyle = grd; g.beginPath(); g.arc(x, y, rad, 0, Math.PI * 2); g.fill();
  };
  const pts = o.pts || [];
  pts.forEach(([x, y], i) => {
    const px = x * W, py = y * H;
    if (i) {   // fill the gaps of a fast stroke
      const [qx, qy] = [pts[i - 1][0] * W, pts[i - 1][1] * H];
      const n = Math.floor(Math.hypot(px - qx, py - qy) / Math.max(1, rad / 4));
      for (let k = 1; k < n; k++) dot(qx + (px - qx) * k / n, qy + (py - qy) * k / n);
    }
    dot(px, py);
  });
  const t = canvas(W, H); const tg = t.getContext('2d');
  tg.drawImage(c, -(o.dx || 0) * W, -(o.dy || 0) * H);           // the source, shifted onto the target
  tg.globalCompositeOperation = 'destination-in'; tg.drawImage(m, 0, 0);
  const cg = c.getContext('2d'); cg.save(); cg.globalAlpha = (o.opacity ?? 100) / 100; cg.drawImage(t, 0, 0); cg.restore();
}

function fillShape(c, o, assets) {
  const W = c.width, H = c.height; const g = c.getContext('2d');
  const m = shapeMask(o.shape, W, H, featherPx(o, W, H));
  if (o.type === 'mask') { g.save(); g.globalCompositeOperation = 'destination-in'; g.drawImage(m, 0, 0); g.restore(); return; }
  if (o.type === 'erase' && !o.fill) { g.save(); g.globalCompositeOperation = 'destination-out'; g.drawImage(m, 0, 0); g.restore(); return; }
  const t = canvas(W, H); const tg = t.getContext('2d');
  const img = o.src ? assets?.get(o.src) : null;
  if (img) {   // cover the area, keeping the picture's proportions
    const b = shapeBox(o.shape); const bw = b.w * W, bh = b.h * H;
    const k = Math.max(bw / img.width, bh / img.height);
    tg.drawImage(img, b.x * W + (bw - img.width * k) / 2, b.y * H + (bh - img.height * k) / 2, img.width * k, img.height * k);
  } else { tg.fillStyle = o.fill || o.color || '#ffffff'; tg.fillRect(0, 0, W, H); }
  tg.globalCompositeOperation = 'destination-in'; tg.drawImage(m, 0, 0);
  g.drawImage(t, 0, 0);
}

/**
 * Carve: an engraved (cut into), embossed (raised) or cut-out look inside a shape.
 * The shape becomes a height map; light from `angle` (degrees, 0 = from the right, 90 = from above, 180 = from the left)
 * shades its edges. depth 0..100, soft 0..100 (how gradual the edge is).
 */
function carve(c, o) {
  const W = c.width, H = c.height; const S = Math.max(W, H);
  const depth = (o.depth ?? 50) / 100;
  const rad = Math.max(1, (0.002 + (o.soft ?? 40) / 100 * 0.025) * S);
  const hard = shapeMask(o.shape, W, H, Math.min(rad, 2));
  const soft = shapeMask(o.shape, W, H, rad * 2);   // the height map: 0 outside, rising to 1 inside
  const b = shapeBox(o.shape);
  const pad = Math.ceil(rad * 3);
  const x0 = Math.max(0, Math.floor(b.x * W) - pad), y0 = Math.max(0, Math.floor(b.y * H) - pad);
  const x1 = Math.min(W, Math.ceil((b.x + b.w) * W) + pad), y1 = Math.min(H, Math.ceil((b.y + b.h) * H) + pad);
  const w = x1 - x0, h = y1 - y0; if (w < 2 || h < 2) return;
  const g = c.getContext('2d');
  const id = g.getImageData(x0, y0, w, h); const d = id.data;
  const A = hard.getContext('2d').getImageData(x0, y0, w, h).data;
  const M = soft.getContext('2d').getImageData(x0, y0, w, h).data;
  const a = (o.angle ?? 135) * Math.PI / 180;
  const lx = -Math.cos(a), ly = Math.sin(a);        // pointing away from the light (screen y goes down)
  const hm = (x, y) => M[((Math.min(h - 1, Math.max(0, y)) * w) + Math.min(w - 1, Math.max(0, x))) * 4 + 3] / 255;
  const sign = o.mode === 'emboss' ? 1 : -1;
  const k = rad * 2.2 * depth * 150;                // a full edge gives about ±150 of light or shadow at full depth
  for (let y = 0; y < h; y++) {
    for (let x = 0; x < w; x++) {
      const i = (y * w + x) * 4;
      const inside = A[i + 3] / 255, height = M[i + 3] / 255;
      if (height <= 0.001 && inside <= 0.001) continue;
      // Slope away from the light: positive on an edge that faces it.
      const slope = ((hm(x + 1, y) - hm(x - 1, y)) * lx + (hm(x, y + 1) - hm(x, y - 1)) * ly) / 2;
      let shade = Math.max(-1, Math.min(1, slope * k / 150)) * 150 * sign;
      let dim = 1;
      if (o.mode === 'engrave') { shade *= inside; dim = 1 - 0.28 * depth * height * inside; }
      if (o.mode === 'emboss') shade *= inside;
      if (o.mode === 'cutout') { shade = inside > 0.5 ? 0 : -Math.abs(shade) * (slope < 0 ? 1 : 0.4); d[i + 3] = d[i + 3] * (1 - inside); }
      for (let ch = 0; ch < 3; ch++) d[i + ch] = clamp(d[i + ch] * dim + shade);
    }
  }
  g.putImageData(id, x0, y0);
}

/** Every picture a recipe needs besides the original (image layers, replaced areas), by address. */
export function assetsOf(r) {
  const out = new Set();
  eachLayer(r.layers, (l) => { if (l.type === 'image' && l.src) out.add(l.src); (l.edits || []).forEach((e) => e.op === 'image' && e.src && out.add(e.src)); });
  (r.ops || []).forEach((o) => o.src && out.add(o.src));
  return [...out];
}
/** Load those pictures into `cache` (a Map: address → image). Missing files are skipped (drawn as an empty frame). */
export async function preload(r, cache) {
  await Promise.all(assetsOf(r).filter((u) => !cache.has(u)).map((u) => loadImage(u).then((i) => cache.set(u, i), () => cache.set(u, null))));
  return cache;
}

/** Size of the picture itself in the final result (after crop and the chosen pixel size). */
export function baseSize(src, r) {
  const c = croppedSize(src, r);
  return r.resize?.w && r.resize?.h ? { w: r.resize.w, h: r.resize.h } : c;
}
/** Size of the whole result: the canvas when one is set, else the picture. */
export function canvasSize(src, r) {
  return r.canvas ? { w: r.canvas.w, h: r.canvas.h } : baseSize(src, r);
}
/** Where the picture sits on the canvas, in 0..1 of the canvas. */
export function baseRect(src, r) {
  const f = findBase(r.layers); if (f) return f.rect;
  if (!r.canvas) return { x: 0, y: 0, w: 1, h: 1 };
  const b = baseSize(src, r);
  return { x: r.canvas.x / r.canvas.w, y: r.canvas.y / r.canvas.h, w: b.w / r.canvas.w, h: b.h / r.canvas.h };
}

/* ------------------------------------------------- layers (Phase 6) -- */
const ADJ0 = Object.fromEntries(ADJUST.map(([k]) => [k, 0]));
const EFF0 = { blur: 0, vignette: 0, grayscale: false, bw: false, filter: 'none' };
export const MAX_LAYERS = 50;

/** Every layer, merged groups included (bottom to top). fn(layer, parentGroup|null, listItIsIn). */
export function eachLayer(layers, fn, parent = null) {
  (layers || []).forEach((l) => { fn(l, parent, layers); if (l.type === 'group') eachLayer(l.children, fn, l); });
}
export function countLayers(layers) { let n = 0; eachLayer(layers, (l) => { if (l.type !== 'group') n++; }); return n; }

/** The picture's own layer and where it sits on the canvas (0..1), through any merged groups. */
export function findBase(layers) {
  const walk = (list, box) => {
    for (const l of list || []) {
      const b = { x: box.x + l.x * box.w, y: box.y + l.y * box.h, w: l.w * box.w, h: l.h * box.h };
      if (l.type === 'base') return { layer: l, rect: b };
      if (l.type === 'group') { const f = walk(l.children, b); if (f) return f; }
    }
    return null;
  };
  return walk(layers, { x: 0, y: 0, w: 1, h: 1 });
}
const colourOn = (l) => (l.adjust && Object.values(l.adjust).some((v) => v))
  || (l.effects && (l.effects.blur > 0 || l.effects.vignette > 0 || l.effects.grayscale || l.effects.bw || (l.effects.filter && l.effects.filter !== 'none')));
/** Does a layer carry its own processing (colour, invert, blur strokes, mask)? */
export const layerFx = (l) => !!(l.invert || l.blurs?.length || l.edits?.length || l.mask || colourOn(l));   // the picture's own colour is in r.adjust; copies of it carry their own
/** The picture layer exactly as an unedited picture would be (then nothing needs drawing again). */
export const isDefaultBase = (l) => l?.type === 'base' && !l.x && !l.y && l.w === 1 && l.h === 1 && !l.rotate && !l.flipH && !l.flipV
  && (l.opacity ?? 100) === 100 && !l.hidden && !layerFx(l);

/** Soft round dabs along a stroke (pts in 0..1 of W×H), white on transparent, drawn at offset ox, oy. */
function dabs(g, pts, W, H, rad, hard, ox = 0, oy = 0) {
  const h = Math.max(0, Math.min(0.97, hard));
  const dot = (x, y) => {
    const grd = g.createRadialGradient(x, y, rad * h, x, y, rad);
    grd.addColorStop(0, 'rgba(255,255,255,1)'); grd.addColorStop(1, 'rgba(255,255,255,0)');
    g.fillStyle = grd; g.beginPath(); g.arc(x, y, rad, 0, Math.PI * 2); g.fill();
  };
  (pts || []).forEach(([x, y], i) => {
    const px = x * W - ox, py = y * H - oy;
    if (i) {
      const qx = pts[i - 1][0] * W - ox, qy = pts[i - 1][1] * H - oy;
      const n = Math.floor(Math.hypot(px - qx, py - qy) / Math.max(1, rad / 4));
      for (let k = 1; k < n; k++) dot(qx + (px - qx) * k / n, qy + (py - qy) * k / n);
    }
    dot(px, py);
  });
}
/** Pixel box around a stroke, padded, inside W×H (null when it is outside). */
function strokeBox(pts, W, H, pad) {
  if (!pts?.length) return null;
  const xs = pts.map((p) => p[0] * W), ys = pts.map((p) => p[1] * H);
  const x0 = Math.max(0, Math.floor(Math.min(...xs) - pad)), y0 = Math.max(0, Math.floor(Math.min(...ys) - pad));
  const x1 = Math.min(W, Math.ceil(Math.max(...xs) + pad)), y1 = Math.min(H, Math.ceil(Math.max(...ys) + pad));
  return x1 - x0 < 1 || y1 - y0 < 1 ? null : { x: x0, y: y0, w: x1 - x0, h: y1 - y0 };
}
/** Brush settings in pixels of a W×H layer. size, radius, feather 0..100; soft 0..100. */
function brushPx(s, W, H) {
  const S = Math.max(W, H);
  const rad = Math.max(1, (s.size ?? 4) / 100 * S);
  return { rad, hard: 1 - Math.min(0.97, (s.soft ?? 60) / 100), blur: Math.max(1, (s.radius ?? 30) / 100 * 0.06 * S), feather: (s.feather ?? 0) / 100 * rad };
}
function strokeMask(s, W, H, b, px) {
  const m = canvas(b.w, b.h); const mg = m.getContext('2d');
  dabs(mg, s.pts, W, H, px.rad, px.hard, b.x, b.y);
  if (px.feather >= 1) { const id = mg.getImageData(0, 0, b.w, b.h); blurPixels(id.data, b.w, b.h, px.feather / 2); mg.putImageData(id, 0, 0); }
  return m;
}
/**
 * Blur brush: blur the layer only under the stroke.
 *   size (brush, % of the layer), strength (how many times it is blurred), radius (blur width), soft (edge softness),
 *   feather (smooths the whole stroke edge), opacity (how much of the blur shows).
 */
export function blurStroke(c, s) {
  const W = c.width, H = c.height; const px = brushPx(s, W, H);
  const b = strokeBox(s.pts, W, H, Math.ceil(px.rad + px.blur * 3 + px.feather * 2)); if (!b) return;
  const m = strokeMask(s, W, H, b, px);
  const t = canvas(b.w, b.h); const tg = t.getContext('2d'); tg.drawImage(c, -b.x, -b.y);
  const id = tg.getImageData(0, 0, b.w, b.h);
  const passes = 1 + Math.round(Math.max(0, Math.min(100, s.strength ?? 50)) / 25);
  for (let i = 0; i < passes; i++) blurPixels(id.data, b.w, b.h, px.blur);
  tg.putImageData(id, 0, 0);
  tg.globalCompositeOperation = 'destination-in'; tg.drawImage(m, 0, 0);
  const g = c.getContext('2d'); g.save(); g.globalAlpha = (s.opacity ?? 100) / 100; g.drawImage(t, b.x, b.y); g.restore();
}
/* ------------------------------------------- edits on one layer -- */
/**
 * A layer's own edits, in order, in 0..1 of the layer's box (so they move, resize and rotate with it):
 *   {op:'paint', pts, color, size, soft, opacity}   brush in a colour
 *   {op:'erase', pts, size, soft, opacity}           eraser: makes the layer transparent under the stroke
 *   {op:'blur', pts, size, strength, radius, soft, feather, opacity}
 *   {op:'clear', sel, feather}                       Cut: the selected area becomes transparent
 *   {op:'keep', sel, feather}                        everything outside the selection becomes transparent
 *   {op:'fill', sel, color, opacity, feather}        fill the selected area with a colour
 *   {op:'image', src, x, y, w, h, sel?}               a picture placed on the layer (in 0..1 of the layer)
 * A brush stroke may carry `sel` too: then it changes nothing outside that selection.
 * `sel` is {pts:[[x,y],…]}, a closed outline in 0..1 of the layer. Other layers are never touched.
 */
const selShape = (sel) => ({ type: 'poly', pts: sel.pts });
/** Keep only what lies inside the selection on a canvas holding the area at offset ox, oy of a W×H layer. */
function inside(g, sel, W, H, ox = 0, oy = 0) {
  g.save(); g.globalCompositeOperation = 'destination-in'; g.fillStyle = '#fff'; shapePath(g, selShape(sel), W, H, ox, oy); g.fill(); g.restore();
}
export function applyEdit(c, e, assets = null) {
  const W = c.width, H = c.height; const g = c.getContext('2d');
  if (e.op === 'image') {   // a picture placed on this layer: x, y, w, h in 0..1 of the layer
    const im = assets?.get(e.src); if (!im) return;
    g.save(); if (e.sel) { shapePath(g, selShape(e.sel), W, H); g.clip(); }
    g.globalAlpha = (e.opacity ?? 100) / 100; g.imageSmoothingQuality = 'high';
    g.drawImage(im, e.x * W, e.y * H, e.w * W, e.h * H); g.restore();
    return;
  }
  if (e.op === 'paint' || e.op === 'erase') {
    const px = brushPx(e, W, H); const b = strokeBox(e.pts, W, H, Math.ceil(px.rad + px.feather * 2)); if (!b) return;
    const m = strokeMask(e, W, H, b, px); const mg = m.getContext('2d');
    if (e.sel) inside(mg, e.sel, W, H, b.x, b.y);
    if (e.op === 'paint') { mg.save(); mg.globalCompositeOperation = 'source-in'; mg.fillStyle = e.color || '#000000'; mg.fillRect(0, 0, b.w, b.h); mg.restore(); }
    g.save(); g.globalAlpha = (e.opacity ?? 100) / 100; g.globalCompositeOperation = e.op === 'erase' ? 'destination-out' : 'source-over';
    g.drawImage(m, b.x, b.y); g.restore();
    return;
  }
  if (e.op === 'blur') {
    if (!e.sel) return blurStroke(c, e);
    const t = canvas(W, H); t.getContext('2d').drawImage(c, 0, 0); blurStroke(t, e);
    g.save(); shapePath(g, selShape(e.sel), W, H); g.clip(); g.clearRect(0, 0, W, H); g.drawImage(t, 0, 0); g.restore();
    return;
  }
  if (!e.sel?.pts?.length) return;
  const m = shapeMask(selShape(e.sel), W, H, featherPx(e, W, H));
  if (e.op === 'fill') {
    const mg = m.getContext('2d'); mg.save(); mg.globalCompositeOperation = 'source-in'; mg.fillStyle = e.color || '#ffffff'; mg.fillRect(0, 0, W, H); mg.restore();
    g.save(); g.globalAlpha = (e.opacity ?? 100) / 100; g.drawImage(m, 0, 0); g.restore();
  } else if (e.op === 'clear' || e.op === 'keep') {
    g.save(); g.globalCompositeOperation = e.op === 'clear' ? 'destination-out' : 'destination-in'; g.drawImage(m, 0, 0); g.restore();
  }
}
/** An empty layer (or any layer's own content without the picture) drawn at w×h, for thumbnails. */
export function paintedCanvas(l, w, h, assets = null) { return processLayer(l, canvas(w, h), Math.max(1, Math.round(w)), Math.max(1, Math.round(h)), assets); }

/** A layer mask: white = shows, transparent = hidden. Strokes hide, reveal or blur (soften) parts of it. */
export function maskCanvas(mask, W, H) {
  const c = canvas(W, H); const g = c.getContext('2d');
  g.fillStyle = '#fff'; g.fillRect(0, 0, W, H);
  for (const s of mask?.strokes || []) {
    if (s.mode === 'blur') { applyEdit(c, { ...s, op: 'blur' }); continue; }
    const px = brushPx(s, W, H); const b = strokeBox(s.pts, W, H, Math.ceil(px.rad + px.feather * 2)); if (!b) continue;
    const m = strokeMask(s, W, H, b, px);
    if (s.sel) inside(m.getContext('2d'), s.sel, W, H, b.x, b.y);
    g.save(); g.globalAlpha = (s.opacity ?? 100) / 100;
    g.globalCompositeOperation = s.mode === 'reveal' ? 'source-over' : 'destination-out';
    g.drawImage(m, b.x, b.y); g.restore();
  }
  if (mask?.invert) { g.save(); g.globalCompositeOperation = 'xor'; g.fillStyle = '#fff'; g.fillRect(0, 0, W, H); g.restore(); }
  return c;
}
/** The layer with its own processing, at W×H pixels: colour and effects, invert, blur strokes, then the mask. */
function processLayer(l, src, W, H, assets = null) {
  const c = canvas(W, H); const g = c.getContext('2d');
  g.imageSmoothingQuality = 'high'; g.drawImage(src, 0, 0, c.width, c.height);
  W = c.width; H = c.height;
  if (colourOn(l)) {
    const rr = { adjust: { ...ADJ0, ...(l.adjust || {}) }, effects: { ...EFF0, ...(l.effects || {}) } };
    const id = g.getImageData(0, 0, W, H); const S = Math.max(W, H) / 1000;
    detail(id, W, H, rr.adjust.clarity || 0, Math.max(4, 18 * S));
    detail(id, W, H, Math.max(0, rr.adjust.sharpness || 0), Math.max(1, 1.2 * S));
    if ((rr.adjust.sharpness || 0) < 0) blurPixels(id.data, W, H, -rr.adjust.sharpness / 40 * Math.max(1, S));
    colour(id, rr);
    if (rr.effects.blur > 0) blurPixels(id.data, W, H, rr.effects.blur * S * 1.5);
    g.putImageData(id, 0, 0);
    if (rr.effects.vignette > 0) {
      const grd = g.createRadialGradient(W / 2, H / 2, Math.min(W, H) * 0.25, W / 2, H / 2, Math.hypot(W, H) / 2);
      grd.addColorStop(0, 'rgba(0,0,0,0)'); grd.addColorStop(1, `rgba(0,0,0,${rr.effects.vignette / 100 * 0.85})`);
      g.save(); g.globalCompositeOperation = 'source-atop'; g.fillStyle = grd; g.fillRect(0, 0, W, H); g.restore();
    }
  }
  if (l.invert) {   // negative: white ↔ black, every tone in between mirrored (255 − value); transparency kept
    const id = g.getImageData(0, 0, W, H); const d = id.data;
    for (let i = 0; i < d.length; i += 4) { d[i] = 255 - d[i]; d[i + 1] = 255 - d[i + 1]; d[i + 2] = 255 - d[i + 2]; }
    g.putImageData(id, 0, 0);
  }
  (l.blurs || []).forEach((s) => blurStroke(c, s));
  (l.edits || []).forEach((e) => applyEdit(c, e, assets));
  if (l.mask) { g.save(); g.globalCompositeOperation = 'destination-in'; g.drawImage(maskCanvas(l.mask, W, H), 0, 0); g.restore(); }
  return c;
}
/** Processed image layers are kept for a while, so moving a layer does not redo its effects. */
const fxCache = new Map();
function processed(l, src, W, H, assets = null) {
  if (l.type !== 'image' && l.type !== 'paint') return processLayer(l, src, W, H, assets);
  const key = `${l.type === 'paint' ? 'paint' : l.src}|${W}x${H}|${JSON.stringify([l.adjust, l.effects, l.invert, l.blurs, l.edits, l.mask])}|${(l.edits || []).filter((e) => e.op === 'image').map((e) => (assets?.get(e.src) ? 1 : 0)).join('')}`;
  if (fxCache.has(key)) { const v = fxCache.get(key); fxCache.delete(key); fxCache.set(key, v); return v; }
  const c = processLayer(l, src, W, H, assets);
  fxCache.set(key, c); if (fxCache.size > 24) fxCache.delete(fxCache.keys().next().value);
  return c;
}
/** Merge layers into one group (Merge Down): the group covers them all; each keeps its own settings inside it. */
export function groupOf(items, W, H, name = 'Merged layer') {
  const pts = items.flatMap((l) => layerCorners(l, W, H));
  const x0 = Math.min(...pts.map((p) => p[0])) / W, y0 = Math.min(...pts.map((p) => p[1])) / H;
  const x1 = Math.max(...pts.map((p) => p[0])) / W, y1 = Math.max(...pts.map((p) => p[1])) / H;
  const box = { x: x0, y: y0, w: Math.max(1e-4, x1 - x0), h: Math.max(1e-4, y1 - y0) };
  const children = items.map((l) => ({ ...l, x: (l.x - box.x) / box.w, y: (l.y - box.y) / box.h, w: l.w / box.w, h: l.h / box.h }));
  return { type: 'group', name, ...box, rotate: 0, opacity: 100, children };
}

const EMPTY = canvas(1, 1);   // an empty layer starts fully transparent
/** Draw layers (picture, image layers, pieces of the picture, merged groups) onto a W×H canvas. */
function drawLayers(g, W, H, list, ctx) {
  (list || []).forEach((l) => {
    if (l.hidden) return;
    const pw = Math.max(1, Math.round(Math.abs(l.w * W))), ph = Math.max(1, Math.round(Math.abs(l.h * H)));
    let src = l.type === 'clip' ? ctx.clips.get(l) : l.type === 'base' ? ctx.base : l.type === 'group' ? groupCanvas(l, pw, ph, ctx) : l.type === 'paint' ? EMPTY : ctx.assets?.get(l.src);
    if (l.type === 'paint' && !l.edits?.length) return;
    if (src && layerFx(l)) { const k = Math.min(1, 6000 / Math.max(pw, ph)); src = processed(l, src, pw * k, ph * k, ctx.assets); }
    g.save();
    g.translate((l.x + l.w / 2) * W, (l.y + l.h / 2) * H);
    g.rotate((l.rotate || 0) * Math.PI / 180);
    g.scale(l.flipH ? -1 : 1, l.flipV ? -1 : 1);
    const w = l.w * W, h = l.h * H;
    if (src) { g.globalAlpha = (l.opacity ?? 100) / 100; g.imageSmoothingQuality = 'high'; g.drawImage(src, -w / 2, -h / 2, w, h); }
    else { g.strokeStyle = 'rgba(176,147,90,.8)'; g.setLineDash([6, 4]); g.lineWidth = 2; g.strokeRect(-w / 2, -h / 2, w, h); }
    g.restore();
  });
}
function groupCanvas(l, pw, ph, ctx) {
  const k = Math.min(1, 6000 / Math.max(pw, ph));
  const c = canvas(pw * k, ph * k); const g = c.getContext('2d'); g.imageSmoothingQuality = 'high';
  drawLayers(g, c.width, c.height, l.children, ctx);
  return c;
}

/** The corners of a layer on the canvas, in pixels (it may be rotated). */
export function layerCorners(l, W, H) {
  const cx = (l.x + l.w / 2) * W, cy = (l.y + l.h / 2) * H, a = (l.rotate || 0) * Math.PI / 180;
  const hw = l.w * W / 2, hh = l.h * H / 2;
  return [[-hw, -hh], [hw, -hh], [hw, hh], [-hw, hh]].map(([x, y]) => [cx + x * Math.cos(a) - y * Math.sin(a), cy + x * Math.sin(a) + y * Math.cos(a)]);
}
/** Is the point (0..1 of the canvas) on the layer? */
export function hitLayer(l, px, py, W, H) {
  const cx = (l.x + l.w / 2) * W, cy = (l.y + l.h / 2) * H, a = -(l.rotate || 0) * Math.PI / 180;
  const dx = px * W - cx, dy = py * H - cy;
  const x = dx * Math.cos(a) - dy * Math.sin(a), y = dx * Math.sin(a) + dy * Math.cos(a);
  return Math.abs(x) <= Math.abs(l.w * W) / 2 && Math.abs(y) <= Math.abs(l.h * H) / 2;
}

/* ------------------------------------------------------------ render -- */
/**
 * Draw the edited image.
 *   source  an <img>, ImageBitmap or canvas holding the ORIGINAL
 *   maxSide longest side of the result (preview), or 0 for full size
 *   bgImage optional <img> for the "custom image" background
 *   assets  Map of the other pictures the recipe uses (see preload)
 *   origin  the original image when `source` is a reduced copy (sizes are in pixels of the original)
 *   stage   'all' (default), or 'geometry' to stop after rotate/crop (used by the crop tool)
 */
export function render(source, r, { maxSide = 0, bgImage = null, stage = 'all', selected = -1, assets = null, origin = null, info = null } = {}) {
  // Sizes are worked out on the original (`origin`, when `source` is a smaller preview copy of it).
  const full = croppedSize(origin || source, r);
  const B = stage === 'geometry' ? full : baseSize(origin || source, r);
  const C = stage === 'geometry' ? B : canvasSize(origin || source, r);
  const limit = maxSide || 6000;
  const f = Math.min(1, limit / Math.max(C.w, C.h, 1));
  const outW = Math.max(1, Math.round(B.w * f)), outH = Math.max(1, Math.round(B.h * f));
  // Draw the source at the scale that the crop needs, so we never upscale more than necessary.
  const crop = r.crop || { x: 0, y: 0, w: 1, h: 1 };
  const sf = croppedSize(source, r);
  const geoScale = Math.min(1, Math.max(outW / (sf.w || 1), outH / (sf.h || 1)));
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

  // Picture tools, in order. A piece cut or copied to a layer is taken as the picture was at that moment.
  const clips = new Map();
  const layers = r.layers || [];
  const ops = r.ops || [];
  const snap = (at) => eachLayer(layers, (l) => {
    if (l.type !== 'clip' || Math.min(l.at ?? ops.length, ops.length) !== at || clips.has(l)) return;
    const bb = shapeBox(l.shape);
    const x = Math.floor(bb.x * outW), y = Math.floor(bb.y * outH);
    const w = Math.max(1, Math.ceil(bb.w * outW)), h = Math.max(1, Math.ceil(bb.h * outH));
    const p = canvas(w, h); const pg = p.getContext('2d');
    pg.fillStyle = '#fff'; shapePath(pg, l.shape, outW, outH, x, y); pg.fill();
    pg.globalCompositeOperation = 'source-in'; pg.drawImage(c, -x, -y);
    clips.set(l, p);
  });
  ops.forEach((o, k) => {
    snap(k);
    if (o.type === 'clone') cloneStroke(c, o);
    else if (o.type === 'carve') carve(c, o);
    else if (o.shape) fillShape(c, o, assets);
  });
  snap(ops.length);

  if (r.effects.vignette > 0) {
    const grd = g.createRadialGradient(outW / 2, outH / 2, Math.min(outW, outH) * 0.25, outW / 2, outH / 2, Math.hypot(outW, outH) / 2);
    grd.addColorStop(0, 'rgba(0,0,0,0)'); grd.addColorStop(1, `rgba(0,0,0,${r.effects.vignette / 100 * 0.85})`);
    g.save(); g.globalCompositeOperation = 'source-atop'; g.fillStyle = grd; g.fillRect(0, 0, outW, outH); g.restore();
  }

  // The canvas: a larger (or smaller) page with the picture placed on it, then the layers.
  let out = c;
  const bo = (r.baseOpacity ?? 100) / 100;
  const pic = findBase(layers);
  const plain = pic && layers.length === 1 && isDefaultBase(layers[0]);
  if (info) info.clips = clips;
  if (r.canvas || (layers.length && !plain) || (!pic && bo < 1)) {
    out = canvas(Math.round(C.w * f), Math.round(C.h * f));
    const og = out.getContext('2d');
    og.imageSmoothingQuality = 'high';
    if (r.canvas && r.canvas.bg && r.canvas.bg !== 'transparent') { og.fillStyle = r.canvas.bg; og.fillRect(0, 0, out.width, out.height); }
    if (!pic) {   // recipes from before Phase 6: the picture sits at canvas x, y under the layers
      og.globalAlpha = bo;
      og.drawImage(c, Math.round((r.canvas?.x || 0) * f), Math.round((r.canvas?.y || 0) * f));
      og.globalAlpha = 1;
    }
    drawLayers(og, out.width, out.height, layers, { assets, clips, base: c });
  }
  const W = out.width, H = out.height; const go = out.getContext('2d');
  drawOverlays(go, W, H, r, { selected });
  watermark(go, W, H, r.watermark);
  if (r.border?.width > 0) {
    const bw = r.border.width / 100 * Math.min(W, H);
    go.save(); go.strokeStyle = r.border.color || '#0d1530'; go.lineWidth = bw * 2; go.strokeRect(0, 0, W, H); go.restore();
  }
  if (r.opacity < 100) {
    const o = canvas(W, H); const og = o.getContext('2d');
    og.globalAlpha = r.opacity / 100; og.drawImage(out, 0, 0);
    out = o;
  }
  // Image size: the saved result is resampled to the chosen pixel size. The editor preview (maxSide set)
  // keeps the canvas size so the handles and guides stay where they are; the Crop panel shows the saved size.
  if (r.output?.w && r.output?.h && stage !== 'geometry' && !maxSide) {
    const t = outputSize(r, C);
    const k = Math.min(1, MAX_OUTPUT / Math.max(t.w, t.h));
    const tw = Math.max(1, Math.round(t.w * k)), th = Math.max(1, Math.round(t.h * k));
    if (tw !== out.width || th !== out.height) out = resample(out, tw, th, r.output.method, r.output.noise);
  }
  return out;
}


/* ------------------------------------------------- image size -- */
/** Largest side of a saved picture, in pixels. */
export const MAX_OUTPUT = 12000;
/** The saved pixel size: r.output was chosen for a canvas of r.output.from, so it follows later canvas changes. */
export function outputSize(r, C) {
  const o = r.output || {};
  if (!o.w || !o.h) return { w: C.w, h: C.h };
  const fw = o.from?.w || C.w, fh = o.from?.h || C.h;
  return { w: Math.max(1, Math.round(o.w * C.w / fw)), h: Math.max(1, Math.round(o.h * C.h / fh)) };
}
export const RESAMPLE = [['auto', 'Automatic'], ['details', 'Preserve details (enlargement)'], ['smooth', 'Bicubic smoother (enlargement)'],
  ['sharp', 'Bicubic sharper (reduction)'], ['bicubic', 'Bicubic (smooth gradients)'], ['bilinear', 'Bilinear'], ['nearest', 'Nearest neighbour (hard edges)']];
/** Resample a canvas to w×h. method: one of RESAMPLE; noise 0..100 softens grain after "Preserve details". */
export function resample(src, w, h, method = 'auto', noise = 0) {
  const up = w * h > src.width * src.height;
  const m = method === 'auto' ? (up && w / src.width > 1.5 ? 'details' : up ? 'smooth' : 'sharp') : method;
  let cur = src;
  // Large reductions in halving steps keep fine lines (one big step drops pixels).
  if (!up && m !== 'nearest') {
    while (cur.width / 2 >= w && cur.height / 2 >= h) {
      const t = canvas(Math.round(cur.width / 2), Math.round(cur.height / 2)); const tg = t.getContext('2d');
      tg.imageSmoothingQuality = 'high'; tg.drawImage(cur, 0, 0, t.width, t.height); cur = t;
    }
  }
  const c = canvas(w, h); const g = c.getContext('2d');
  if (m === 'nearest') g.imageSmoothingEnabled = false; else g.imageSmoothingQuality = m === 'bilinear' ? 'low' : m === 'bicubic' ? 'medium' : 'high';
  g.drawImage(cur, 0, 0, w, h);
  if (m === 'details' || m === 'sharp' || (m === 'details' && noise)) {
    const id = g.getImageData(0, 0, w, h); const S = Math.max(w, h) / 1000;
    if (m === 'details' && noise > 0) blurPixels(id.data, w, h, noise / 100 * 1.5 * Math.max(1, S));
    detail(id, w, h, m === 'details' ? 35 : 18, Math.max(1, 1.2 * S));
    g.putImageData(id, 0, 0);
  }
  return c;
}
/** The saved file carries its resolution (DPI): JFIF density in a JPEG, a pHYs chunk in a PNG. */
async function withDpi(blob, dpi) {
  if (!(dpi > 0)) return blob;
  const b = new Uint8Array(await blob.arrayBuffer()); const d = Math.max(1, Math.min(65535, Math.round(dpi)));
  if (blob.type === 'image/jpeg' && b[0] === 0xff && b[1] === 0xd8) {
    if (b[2] === 0xff && b[3] === 0xe0 && String.fromCharCode(...b.slice(6, 10)) === 'JFIF') {
      b[13] = 1; b[14] = d >> 8; b[15] = d & 255; b[16] = d >> 8; b[17] = d & 255;
      return new Blob([b], { type: blob.type });
    }
    const app0 = new Uint8Array([0xff, 0xe0, 0, 16, 0x4a, 0x46, 0x49, 0x46, 0, 1, 1, 1, d >> 8, d & 255, d >> 8, d & 255, 0, 0]);
    return new Blob([b.slice(0, 2), app0, b.slice(2)], { type: blob.type });
  }
  if (blob.type === 'image/png' && b[1] === 0x50) {
    const ppm = Math.round(d / 0.0254); const chunk = new Uint8Array(21); const v = new DataView(chunk.buffer);
    v.setUint32(0, 9); chunk.set([0x70, 0x48, 0x59, 0x73], 4); v.setUint32(8, ppm); v.setUint32(12, ppm); chunk[16] = 1;
    v.setUint32(17, crc32(chunk.subarray(4, 17)));
    // after the IHDR chunk (8-byte signature + 25 bytes), dropping any pHYs already there
    let rest = b.slice(33); const out = [b.slice(0, 33), chunk];
    for (let i = 0; i + 8 <= rest.length;) {
      const len = new DataView(rest.buffer, rest.byteOffset + i).getUint32(0); const type = String.fromCharCode(...rest.slice(i + 4, i + 8));
      if (type === 'pHYs') { rest = new Uint8Array([...rest.slice(0, i), ...rest.slice(i + 12 + len)]); break; }
      if (type === 'IDAT') break; i += 12 + len;
    }
    out.push(rest);
    return new Blob(out, { type: blob.type });
  }
  return blob;
}
let CRC;
function crc32(u8) {
  if (!CRC) { CRC = new Uint32Array(256); for (let n = 0; n < 256; n++) { let c = n; for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1; CRC[n] = c >>> 0; } }
  let c = 0xffffffff; for (const x of u8) c = CRC[(c ^ x) & 255] ^ (c >>> 8);
  return (c ^ 0xffffffff) >>> 0;
}

/** Canvas → Blob (PNG when transparency is needed, else JPEG), with the resolution written into it when dpi is given. */
export async function toBlob(c, alpha, quality = 0.9, dpi = 0) {
  const b = await new Promise((res, rej) => c.toBlob((x) => (x ? res(x) : rej(new Error('The image could not be saved'))), alpha ? 'image/png' : 'image/jpeg', quality));
  return withDpi(b, dpi);
}

/** My Gallery remembers the pictures of an edited version by their id; this turns the id into today's address (js/mygallery.js). */
let resolveSource = null;
export const setSourceResolver = (fn) => { resolveSource = fn; };

/** Load an image from a File, Blob or address (same site, or a CORS-enabled one). */
export function loadImage(srcOrBlob) {
  return new Promise((resolve, reject) => {
    const img = new Image();
    img.decoding = 'async';
    const url = srcOrBlob instanceof Blob ? URL.createObjectURL(srcOrBlob) : resolveSource ? resolveSource(srcOrBlob) : srcOrBlob;
    if (!(srcOrBlob instanceof Blob)) img.crossOrigin = 'anonymous';
    img.onload = () => resolve(img);
    img.onerror = () => reject(new Error('This image could not be opened in the editor.'));
    img.src = url;
  });
}
