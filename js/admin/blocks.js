// FILE #754 · Design Studio: background layers, borders, arrangement and added content (panel fields and their buttons) · see docs/FILE-MAP.md
import { esc, url, toast } from '../components.js';
import { LAYER_TYPES, BLENDS, TEXTURES, REPEATS, MAX_LAYERS, FLEX_DIRS, ITEM_TYPES, SHAPES, ICONS, RATIOS, MIXES, isThrough, embedSrc, gradientCss } from '../blocks.js';
import { CHANGES, CHANGE_LIST, changeOf } from '../canvas.js';
import { field, input, area_, select, check, checkOn, range, rangeNow, numF, colourBtn, mediaPick, posField, byHand, box, canMediaHere } from './designfields.js';

const opts = (o) => Object.entries(o);
const FITS = [['cover', 'Fill the space'], ['contain', 'Show the whole picture'], ['auto', 'Actual size'], ['custom', 'My own scale…']];

// ------------------------------------------------------- pictures' look --
const corrections = (k, b) => `${range(`${k}.blur`, b.blur, 0, 30, 1, 'px', 'Blur', 0)}${range(`${k}.brightness`, b.brightness, 20, 200, 5, '%', 'Brightness', 100)}
  ${range(`${k}.contrast`, b.contrast, 20, 200, 5, '%', 'Contrast', 100)}${range(`${k}.saturate`, b.saturate, 0, 200, 5, '%', 'Colour intensity', 100)}`;
/** Move and resize a picture on the page itself (js/pageedit.js). picked: the picture that is being adjusted. */
let picked = '';
export const setPicked = (k) => { picked = k || ''; };
export const adjustBtn = (k, label = 'Move or resize it on the page') => `<button type="button" class="btn small ${picked === k ? '' : 'ghost'} ds-adjust" data-adjust="${k}" aria-pressed="${picked === k}">${picked === k ? '✓ Adjusting: drag it on the page' : `✥ ${label}`}</button>`;
const zoomField = (k, v) => rangeNow(k, v, 10, 600, 1, '%', 'Size of the picture', 100);
const fitting = (k, b) => `${field('Fit', select(`${k}.size`, b.size || 'cover', FITS))}${b.size === 'custom' ? range(`${k}.scale`, b.scale, 5, 400, 5, '%', 'Scale', 100) : zoomField(`${k}.zoom`, b.zoom)}
  ${field('Repeat', select(`${k}.repeat`, b.repeat || 'no-repeat', REPEATS))}${check(`${k}.fixed`, b.fixed, 'Stays still while the page scrolls (computers)')}`;

// --------------------------------------------------------- background --
/** The background of a section or block. base: "style.bg" or "edit.bg"; colour: the field that sets its plain colour.
    opening: the homepage's opening, where the main picture lies under the page's own slideshow. */
export function backgroundFields(base, b = {}, colour = '', { opening = false, own = null } = {}) {
  const g = b.gradient || null;
  const ownOn = !!own && !b.image && b.own !== false;   // the picture the page itself has in its heading
  const pic = b.image || b.image_mobile || ownOn; const slides = opening || (b.layers || []).some((l) => l.type === 'slideshow');
  const through = isThrough(b, opening || !!own); const full = own?.opacity ?? 100;
  const mixed = (b.layers || []).filter((l) => l.type === 'slideshow' && !l.hide); const ownMix = mixed.length > 0 && mixed.every((l) => l.blend || (l.opacity ?? 100) < 100);
  const seen = !slides ? '' : `${checkOn(`${base}.through`, through, 'Show main background picture through slideshow')}
      ${pic && through ? `${rangeNow(`${base}.opacity`, b.opacity, 0, 100, 1, '%', 'Background picture opacity', full)}
      ${ownMix && !opening ? '<p class="small muted mb-0">This slideshow has its own opacity or blending: see its layer.</p>' : field('How the two mix', select(`${base}.mix`, b.mix || 'overlay', MIXES), 'The slideshow keeps its own strength, pictures and timing.')}` : ''}
      ${pic && !through ? '<p class="small muted mb-0">Only the slideshow is seen. The picture is kept here.</p>' : ''}`;
  const main = box(slides ? 'Main background picture (under the slideshow)' : 'Main picture (under the layers)', `${ownOn ? ownPick(base, own) : mediaPick(`${base}.image`, b.image, 'Background picture')}
      ${own && !ownOn ? '<button type="button" class="link small" data-own-pic="on">Put the page’s own picture back</button>' : ''}
      ${pic ? checkOn(`${base}.pic_on`, b.pic_on, 'Show the background picture (off = hidden, not deleted)') : slides ? '<p class="small muted mb-0">No background picture: only the slideshow is shown, and it plays as usual.</p>' : ''}
      ${seen}
      ${pic ? `${adjustBtn(base)}${posField(`${base}.pos`, b.pos, 'Position')}${fitting(base, b)}${corrections(base, b)}${slides ? '' : range(`${base}.opacity`, b.opacity, 0, 100, own ? 1 : 5, '%', 'Picture opacity', full)}
      <details class="ds-more"><summary>A different picture on phones</summary>${mediaPick(`${base}.image_mobile`, b.image_mobile, 'Background picture for phones')}${posField(`${base}.pos_mobile`, b.pos_mobile, 'Position on phones')}</details>`
    : '<p class="small muted mb-0">Uploading opens the Creative Editor first, for cropping and corrections. The original file is always kept.</p>'}`);
  return `${colour}
    ${own ? main : ''}
    ${opening ? `${main}${box('Slideshow (over the background picture)', `<p class="small muted mb-0">Its pictures and captions are chosen in <a href="${url('admin/settings.html')}">Settings → Homepage</a>. Nothing in this panel changes them.</p>`)}` : ''}
    ${layersField(base, b.layers || [])}
    ${opening || own ? '' : main}
    ${opening || own ? box('Words over the picture', checkOn(`${base}.shade`, b.shade, 'Dark shading over the picture, so light words stay readable')) : ''}
    ${box('Overlay on the main picture', `${opening ? '<p class="small muted mb-0">In the opening it lies over the slideshow too.</p>' : ''}${colourBtn(`${base}.overlay`, b.overlay, 'Overlay colour (lower its opacity to let the picture through)')}
      ${g ? `${gradientFields(`${base}.gradient`, g)}<button type="button" class="link small" data-clear="${base}.gradient">Remove gradient</button>` : `<button type="button" class="btn small ghost" data-gradient="${base}">+ Add a gradient</button>`}`)}`;
}
const gradientFields = (k, g) => `${field('Kind', select(`${k}.kind`, g.kind || '', [['', 'Straight'], ['radial', 'From a point outwards']]))}
  ${colourBtn(`${k}.from`, g.from, 'From')}${colourBtn(`${k}.mid`, g.mid, 'Middle (optional)')}${colourBtn(`${k}.to`, g.to, 'To')}
  ${g.kind === 'radial' ? posField(`${k}.pos`, g.pos, 'Where it starts') : range(`${k}.angle`, g.angle ?? 180, 0, 360, 5, '°', 'Direction', 180)}
  <div class="ds-grad" style="background:${esc(gradientCss(g))}"></div>`;

const ownPick = (base, own) => `<div class="ds-media"><span>Background picture (the page’s own)</span><img src="${esc(url(own.src))}" alt="">
    ${canMediaHere() ? `<div class="flex"><button type="button" class="btn small ghost" data-upload="${base}.image" data-kind="image">Replace &amp; edit</button><button type="button" class="link small" data-own-pic="off">Remove</button></div>
      <input data-k="${base}.image" data-url value="" placeholder="or paste an image address">` : '<small class="muted">Changing pictures needs “Design Studio: pictures and videos”.</small>'}</div>`;

/** What a section stands on: blank, any colour, an uploaded or a built-in texture, or one of the site's surfaces. */
export function surfaceFields(st = {}, list = []) {
  const f = st.surf || {}; const sf = st.surface || ''; const K = 'style.surf';
  const colour = (label) => colourBtn('style.colors.bg', st.colors?.bg, label);
  const words = field('Words on this surface', select(`${K}.text`, f.text || '', [['', sf === 'color' ? 'Light or dark, by the colour' : 'As the page has them'], ['dark', 'Dark words'], ['light', 'Light words']]));
  const strength = (def) => rangeNow(`${K}.opacity`, f.opacity, 0, 100, 1, '%', 'Strength of the texture', def);
  const more = {
    blank: `<p class="small muted mb-0">Nothing is drawn: the page’s own colour shows here.</p>${words}`,
    color: colour('Surface colour') + words,
    own: `${mediaPick(`${K}.src`, f.src, 'Texture')}${f.src ? `${field('How it fills the section', select(`${K}.fit`, f.fit || '', [['', 'Repeat it like tiles'], ['cover', 'One picture over the whole section']]))}
      ${f.fit === 'cover' ? '' : rangeNow(`${K}.size`, f.size, 20, 2000, 10, 'px', 'Size of one tile', 400)}${strength(100)}` : '<p class="small muted mb-0">Upload a photo or scan of a surface: stone, paper, cloth, a wall. A picture whose edges match repeats without lines.</p>'}${colour('Colour under the texture')}${words}`,
    texture: `${field('Texture', select(`${K}.texture`, f.texture || 'grain', opts(TEXTURES)))}${colourBtn(`${K}.color`, f.color, 'Colour of the texture')}${rangeNow(`${K}.scale`, f.scale, 25, 400, 5, '%', 'Size', 100)}${strength(25)}${colour('Colour under the texture')}${words}`,
  }[sf];
  return box('Surface', `${field('What the section stands on', select('style.surface', sf, list))}${more ?? colour('Background colour')}`);
}

let openLayer = '';   // the layer whose settings are shown: "style.bg.2"
function layersField(base, list) {
  const rows = list.map((l, i) => {
    const k = `${base}.layers.${i}`; const on = openLayer === `${base}.${i}`;
    const act = (a, label, sign, off = false) => `<button type="button" class="icon-btn" data-lay="${a}" data-base="${base}" data-i="${i}" title="${label}" aria-label="${label}" ${off ? 'disabled' : ''}>${sign}</button>`;
    return `<li class="ds-layer ${on ? 'is-on' : ''} ${l.hide ? 'is-hidden' : ''}"><div class="ds-layer-row">
        <button type="button" class="ds-name" data-lay="open" data-base="${base}" data-i="${i}" aria-expanded="${on}"><strong>${esc(LAYER_TYPES[l.type] || l.type)}</strong><span class="small muted">${l.opacity !== undefined ? `${l.opacity}%` : '100%'}${l.blend ? ` · ${esc(l.blend)}` : ''}${l.hide ? ' · hidden' : ''}</span></button>
        ${act('up', 'Bring forward', '↑', i === list.length - 1)}${act('down', 'Send backward', '↓', i === 0)}${act('hide', l.hide ? 'Show this layer' : 'Hide this layer', l.hide ? '◌' : '●')}${act('copy', 'Duplicate', '⧉', list.length >= MAX_LAYERS)}${act('del', 'Remove', '×')}</div>
      ${on ? `<div class="ds-acc-in">${layerFields(k, l)}</div>` : ''}</li>`;
  }).reverse().join('');   // the top layer first, as they lie on the page
  return box('Background layers', `${list.length ? `<ol class="ds-layers">${rows}</ol>` : '<p class="small muted mb-0">Colours, gradients, pictures, textures, videos and slideshows, one over the other. Each has its own opacity. They stay inside this block.</p>'}
    ${list.length < MAX_LAYERS ? `<div class="flex wrap-gap">${opts(LAYER_TYPES).filter(([t]) => canMediaHere() || !['image', 'video', 'slideshow'].includes(t)).map(([t, l]) => `<button type="button" class="btn small ghost" data-lay-add="${t}" data-base="${base}">+ ${l}</button>`).join('')}</div>` : `<p class="small muted mb-0">${MAX_LAYERS} layers is the most a block can have.</p>`}`);
}
function layerFields(k, l) {
  const common = `<div class="ds-checks" role="group" aria-label="Where this layer is shown">${[['d', 'Computers'], ['t', 'Tablets'], ['m', 'Phones']].map(([d, n]) => `<label class="check small"><input type="checkbox" data-lay-on="${k}.off_${d}" ${l[`off_${d}`] ? '' : 'checked'}> ${n}</label>`).join('')}</div>${range(`${k}.opacity`, l.opacity, 0, 100, 1, '%', 'Opacity', 100)}${field('Blending with the layers below', select(`${k}.blend`, l.blend || 'normal', BLENDS))}`;
  switch (l.type) {
    case 'color': return colourBtn(`${k}.color`, l.color, 'Colour') + common;
    case 'gradient': return gradientFields(k, l) + common;
    case 'texture': return field('Texture', select(`${k}.texture`, l.texture || 'grain', opts(TEXTURES))) + colourBtn(`${k}.color`, l.color, 'Colour of the texture') + range(`${k}.scale`, l.scale, 25, 400, 5, '%', 'Size', 100) + common;
    case 'image': return mediaPick(`${k}.src`, l.src, 'Picture') + (l.src ? adjustBtn(k) : '') + posField(`${k}.pos`, l.pos, 'Position') + fitting(k, l) + corrections(k, l) + common;
    case 'video': return mediaPick(`${k}.src`, l.src, 'Video', 'video') + mediaPick(`${k}.poster`, l.poster, 'Still picture (before it plays, and for visitors who prefer no motion)') + '<p class="small muted mb-0">Background videos play without sound, on a loop.</p>' + posField(`${k}.pos`, l.pos, 'Position') + corrections(k, l) + common;
    case 'slideshow': return slidesField(`${k}.slides`, l.slides || [], 12) + showFields(k, l) + posField(`${k}.pos`, l.pos, 'Position of the pictures you have not moved yourself') + corrections(k, l) + common;
    default: return common;
  }
}
const NEW_LAYER = {
  color: () => ({ type: 'color', color: '#0d1530', opacity: 30 }), gradient: () => ({ type: 'gradient', from: '#0d153000', to: '#0d1530cc', angle: 180 }), image: () => ({ type: 'image' }),
  texture: () => ({ type: 'texture', texture: 'grain', color: '#0d1530', opacity: 25 }), video: () => ({ type: 'video' }), slideshow: () => ({ type: 'slideshow', slides: [], interval: 5, transition: 'fade' }),
};

// ----------------------------------------------------------- pictures --
/** A list of pictures (slideshow, gallery): add several at once, put in order, describe, remove. */
function slidesField(k, list, max) {
  const ok = canMediaHere();
  const own = (s, i) => (picked !== `${k}.${i}` ? '' : `<div class="ds-slide-own"><p class="small mb-0"><strong>Picture ${i + 1} is shown on the page.</strong> ${byHand()} The other pictures stay as they are.</p>
      ${posField(`${k}.${i}.pos`, s.pos, 'Position')}${zoomField(`${k}.${i}.zoom`, s.zoom)}${field('Fit', select(`${k}.${i}.fit`, s.fit || '', [['', 'As the others'], ...FITS.slice(0, 2)]))}</div>`);
  return `<div class="ds-slides">${list.length ? '<p class="small muted mb-0">Tap a picture to see it on the page and move or resize it there.</p>' : ''}${list.map((s, i) => `<div class="ds-slide ${picked === `${k}.${i}` ? 'is-on' : ''}"><button type="button" class="ds-slide-pic" data-adjust="${k}.${i}" aria-pressed="${picked === `${k}.${i}`}" aria-label="Picture ${i + 1}: show it on the page and adjust it"><img src="${esc(url(s.src))}" alt=""><span>${i + 1}</span></button><input data-k="${k}.${i}.alt" value="${esc(s.alt || '')}" placeholder="Describe picture ${i + 1}" aria-label="Description of picture ${i + 1}">
      <span class="ds-tools">${[['up', '↑', 'Earlier', i === 0], ['down', '↓', 'Later', i === list.length - 1], ['del', '×', 'Remove', false]].map(([a, t, n, off]) => `<button type="button" class="icon-btn" data-slide="${a}" data-list="${k}" data-i="${i}" aria-label="${n}" title="${n}" ${off || !ok ? 'disabled' : ''}>${t}</button>`).join('')}</span></div>${own(s, i)}`).join('') || '<p class="small muted mb-0">No pictures yet.</p>'}
    ${ok && list.length < max ? `<button type="button" class="btn small ghost" data-slide="add" data-list="${k}">+ Add pictures</button>` : ''}</div>`;
}
const showFields = (k, s) => `${range(`${k}.interval`, s.interval, 2, 20, 1, 's', 'Each picture stays', 5)}${field('How the pictures change', select(`${k}.transition`, changeOf(s.transition), CHANGE_LIST))}${s.transition === 'none' ? '' : range(`${k}.change`, s.change, 0.1, 10, 0.1, 's', 'The change takes', CHANGES[changeOf(s.transition)][1])}
  ${(s.slides || []).length > 1 ? `<button type="button" class="btn small ghost" data-play="${k}">▶ See the change on the page</button>` : ''}${s.change > (s.interval ?? 5) ? '<p class="small muted mb-0">The change cannot take longer than each picture stays, so it is shortened to that.</p>' : ''}`;

// -------------------------------------------------------- box settings --
/** Four numbers around a block. p: "p" inner space, "m" outer space. */
export const sides = (base, p, s, title, now = {}, which = ['t', 'r', 'b', 'l']) => box(title, `<div class="ds-sides">${which.map((x) => numF(`${base}.${p}${x}`, s[p + x], { t: 'Above', r: 'Right', b: 'Below', l: 'Left' }[x], '', p === 'p' ? 0 : -500, 500, now[p + x] ?? '—')).join('')}</div>`);
export function borderFields(base, s = {}, other = false) {
  const h = s.shadow; const on = h && Object.keys(h).length > 0;
  return box('Border', `${colourBtn(`${base}.border`, s.border, 'Border colour')}${range(`${base}.bw`, s.bw, 0, 40, 1, 'px', 'Thickness', s.border ? 1 : 0)}
      ${field('Line', select(`${base}.bs`, s.bs || '', [['', 'Solid'], ['dashed', 'Dashed'], ['dotted', 'Dotted'], ['double', 'Double']]))}${range(`${base}.radius`, s.radius, 0, 200, 1, 'px', 'Rounded corners', 0)}`)
    + box('Shadow', on ? `${colourBtn(`${base}.shadow.color`, h.color, 'Shadow colour')}${range(`${base}.shadow.x`, h.x, -100, 100, 1, 'px', 'Across', 0)}${range(`${base}.shadow.y`, h.y, -100, 100, 1, 'px', 'Down', 8)}
      ${range(`${base}.shadow.blur`, h.blur, 0, 200, 1, 'px', 'Softness', 24)}${range(`${base}.shadow.spread`, h.spread, -50, 100, 1, 'px', 'Spread', 0)}${check(`${base}.shadow.inset`, h.inset, 'Inside the block')}
      <button type="button" class="link small" data-clear="${base}.shadow">Remove shadow</button>`
      : `${other ? '<p class="small muted mb-0">Follows the shadow of the larger screens until you choose one here.</p>' : ''}<div class="flex wrap-gap">${other ? `<button type="button" class="btn small ghost" data-shadow="none" data-base="${base}">No shadow here</button>` : ''}${opts(SHADOWS).map(([k, [l]]) => `<button type="button" class="btn small ghost" data-shadow="${k}" data-base="${base}">${l}</button>`).join('')}</div>`);
}
const SHADOWS = { soft: ['Soft', { y: 8, blur: 24, color: '#0d153040' }], lifted: ['Lifted', { y: 24, blur: 60, spread: -12, color: '#0d153080' }], sharp: ['Sharp', { x: 8, y: 8, blur: 0, color: '#0d1530' }], inner: ['Inner', { y: 2, blur: 18, color: '#0d153059', inset: true }] };
const NO_SHADOW = { y: 0, blur: 0, color: '#0d153000' };
/** Flex or grid: how a block arranges what is inside it. */
export function arrangeFields(base, own = {}, followed = {}) {
  const s = { ...followed, ...own };
  const f = field('Arrange the content', select(`${base}.lay`, own.lay || '', [['', 'As designed'], ['flex', 'Row or column (flex)'], ['grid', 'Columns and rows (grid)']]));
  if (!s.lay) return box('Arrangement', f);
  const across = s.lay === 'grid' || !(s.dir || 'row').startsWith('column');
  return box('Arrangement', `${f}
    ${s.lay === 'flex' ? `${field('Direction', select(`${base}.dir`, own.dir || (followed.dir ? '' : 'row'), FLEX_DIRS))}${across ? check(`${base}.nowrap`, own.nowrap, 'Keep everything on one line') : ''}`
    : `${range(`${base}.cols`, own.cols, 1, 12, 1, '', 'Columns', 2)}${range(`${base}.rows`, own.rows, 1, 12, 1, '', 'Rows', 1)}`}
    ${range(`${base}.gap`, own.gap, 0, 200, 1, 'px', 'Gap', 24)}
    ${field(across ? 'Left to right' : 'Top to bottom', select(`${base}.jc`, own.jc || '', [['', 'As designed'], ['start', 'At the start'], ['center', 'Centre'], ['end', 'At the end'], ['space-between', 'Space between'], ['space-around', 'Space around'], ['space-evenly', 'Even spaces']]))}
    ${field(across ? 'Top to bottom' : 'Left to right', select(`${base}.ai`, own.ai || '', [['', 'As designed'], ['stretch', 'Stretch to the same size'], ['start', 'At the start'], ['center', 'Centre'], ['end', 'At the end'], ['baseline', 'On the text line']]))}
    <p class="small muted mb-0">Until phones get their own arrangement, a grid becomes one column there and a row wraps, so nothing is squeezed.</p>`);
}
export const limits = (base, s = {}, section = false) => box('Smallest and largest size', `<div class="ds-sides">${section ? '' : numF(`${base}.minw`, s.minw, 'Min. width', 'px', 0, 4000)}${numF(`${base}.maxw`, s.maxw, 'Max. width', 'px', 10, 4000)}${numF(`${base}.minh`, s.minh, 'Min. height', 'px', 0, 4000)}${numF(`${base}.maxh`, s.maxh, 'Max. height', 'px', 10, 4000)}</div>`);

// ------------------------------------------------------- added content --
const DEFAULTS = {
  heading: { text: 'A new heading', level: 'h2' }, text: { text: 'Write the text here.' }, image: { fit: 'cover' }, gallery: { slides: [], cols: 3, gap: 12 },
  slideshow: { slides: [], interval: 5, transition: 'fade', autoplay: true, arrows: true, dots: true }, video: { controls: true }, button: { label: 'Find out more', href: 'about.html', style: 'solid' },
  link: { label: 'Read more', href: 'about.html' }, icon: { icon: 'lotus' }, shape: { shape: 'rect', fill: '#b0935a' }, embed: {}, box: {},
};
const NEEDS_MEDIA = ['image', 'gallery', 'slideshow', 'video'];
export const newItemId = () => `i${Array.from(crypto.getRandomValues(new Uint8Array(7)), (n) => (n % 36).toString(36)).join('')}`;

let addAt = 'end';   // where the next item goes: end, start, free
/** The buttons that add content. where: words for the block the item goes into. */
export const addContent = (where) => box('Add content', `<p class="small muted mb-0">${esc(where)}</p>
  <div class="ds-add">${opts(ITEM_TYPES).filter(([t]) => canMediaHere() || !NEEDS_MEDIA.includes(t)).map(([t, l]) => `<button type="button" class="btn small ghost" data-add-item="${t}">+ ${esc(l)}</button>`).join('')}</div>
  <label class="ds-field"><span>Place it</span><select data-add-at>${[['end', 'After what is there'], ['start', 'Before what is there'], ['free', 'Freely, over the block (nothing else moves)']].map(([k, l]) => `<option value="${k}" ${addAt === k ? 'selected' : ''}>${l}</option>`).join('')}</select></label>`);

export const itemName = (it) => it.name || (it.text || it.label || '').split('\n')[0].slice(0, 40) || ITEM_TYPES[it.type].replace(/ \(.*/, '');
/** What was added to a section (or to one block of it): choose, reorder, remove. */
export function itemList(items) {
  if (!items.length) return '';
  const sameHost = (a, b) => a.sec === b.sec && (a.in || '') === (b.in || '') && a.at === b.at;
  return box('Added here', `<ol class="ds-layers">${items.map((it) => {
    const peers = items.filter((x) => sameHost(x, it)); const i = peers.indexOf(it);
    const act = (a, l, sign, off = false) => `<button type="button" class="icon-btn" data-item-act="${a}" data-id="${it.id}" aria-label="${l}" title="${l}" ${off ? 'disabled' : ''}>${sign}</button>`;
    return `<li class="ds-layer"><div class="ds-layer-row"><button type="button" class="ds-name" data-item-act="open" data-id="${it.id}"><strong>${esc(itemName(it))}</strong><span class="small muted">${esc(ITEM_TYPES[it.type])}${it.free ? ' · placed freely' : ''}</span></button>
      ${act('up', 'Earlier', '↑', i === 0)}${act('down', 'Later', '↓', i === peers.length - 1)}${act('copy', 'Duplicate', '⧉')}${act('del', 'Remove', '×')}</div></li>`;
  }).join('')}</ol>`);
}

/** The content of one added item. */
export function itemFields(it) {
  const linkF = `${field('Link (optional)', input('item.href', it.href, 'placeholder="e.g. pages/booking/booking.html or https://…"'))}${it.href ? check('item.new_tab', it.new_tab, 'Open in a new tab') : ''}`;
  const ratio = field('Shape', select('item.ratio', it.ratio || '', RATIOS));
  const fit = field('Fit', select('item.fit', it.fit || 'cover', FITS.slice(0, 2)));
  const own = {
    heading: () => field('Heading', area_('item.text', it.text, 2), 'Or double-click it on the page.') + field('Level', select('item.level', it.level || 'h2', [['h2', 'Large (h2)'], ['h3', 'Medium (h3)'], ['h4', 'Small (h4)']])),
    text: () => field('Text', area_('item.text', it.text, 5), 'Plain text, or double-click it on the page.'),
    image: () => mediaPick('item.src', it.src, 'Picture') + field('Description for screen readers', input('item.alt', it.alt)) + field('Caption', input('item.caption', it.caption)) + ratio + fit + posField('item.pos', it.pos, 'Keep in view') + zoomField('item.zoom', it.zoom) + linkF,
    gallery: () => slidesField('item.slides', it.slides || [], 40) + range('item.cols', it.cols, 1, 6, 1, '', 'Columns', 3) + range('item.cols_t', it.cols_t, 1, 6, 1, '', 'Columns on tablets', it.cols ?? 3) + range('item.cols_m', it.cols_m, 1, 6, 1, '', 'Columns on phones', 2) + range('item.gap', it.gap, 0, 80, 1, 'px', 'Gap', 12) + ratio + fit,
    slideshow: () => slidesField('item.slides', it.slides || [], 20) + showFields('item', it) + checkOn('item.autoplay', it.autoplay, 'Change by itself') + checkOn('item.arrows', it.arrows, 'Arrows') + checkOn('item.dots', it.dots, 'Dots') + ratio + fit,
    video: () => mediaPick('item.src', it.src, 'Video', 'video') + mediaPick('item.poster', it.poster, 'Cover picture (before playing)') + field('Name of the video', input('item.title', it.title)) + check('item.autoplay', it.autoplay, 'Play by itself (without sound)')
      + check('item.loop', it.loop, 'Loop') + check('item.muted', it.muted, 'No sound') + checkOn('item.controls', it.controls, 'Show the controls') + ratio + fit,
    button: () => field('Label', input('item.label', it.label, 'maxlength="80"')) + field('Style', select('item.style', it.style || 'solid', [['solid', 'Solid'], ['ghost', 'Outline'], ['gold', 'Gold']])) + linkF,
    link: () => field('Words', input('item.label', it.label, 'maxlength="200"')) + linkF,
    icon: () => `<div class="ds-icons" role="group" aria-label="Icon">${opts(ICONS).map(([k, [l, p]]) => `<button type="button" data-icon="${k}" aria-pressed="${it.icon === k}" title="${esc(l)}" aria-label="${esc(l)}"><svg viewBox="0 0 24 24" aria-hidden="true"><path d="${p}"/></svg></button>`).join('')}</div>${range('item.stroke', it.stroke, 0.5, 4, 0.1, '', 'Line thickness', 1.4)}<p class="small muted mb-0">Its colour is “Text colour” in Typography.</p>${linkF}`,
    shape: () => field('Shape', select('item.shape', it.shape || 'rect', opts(SHAPES))) + colourBtn('item.fill', it.fill, 'Colour') + linkF,
    embed: () => field('Address to embed', input('item.src', it.src, 'data-embed placeholder="YouTube, Vimeo, Google Maps or Instagram"'), 'Paste the page’s address, or the embed code from Google Maps. Only these four are allowed: other code could harm the website.') + field('Description', input('item.alt', it.alt)) + ratio,
    box: () => '<p class="small muted mb-0">An empty block. Give it a background, a size and an arrangement, and add content to it below.</p>',
  }[it.type]();
  return own + field('Name in the list', input('item.name', it.name, 'placeholder="Optional" maxlength="60"'));
}
/** How an added item stands in its block. */
export const itemPlace = (it) => field('Place in the block', `<select data-item-free><option value="">In line with the rest</option><option value="1" ${it.free ? 'selected' : ''}>Freely, over the block (nothing else moves)</option></select>`)
  + (it.free ? `${range('item.free.x', it.free.x, -20, 120, 1, '%', 'From the left', 10)}${range('item.free.y', it.free.y, -20, 120, 1, '%', 'From the top', 10)}<p class="small muted mb-0">On phones it joins the rest of the content, so nothing is covered.</p>` : '');

/** What was typed or pasted into "Address to embed": an address, or the whole <iframe …> code. Returns { v } or { error }. */
export function readEmbed(raw) {
  const s = raw.trim(); if (!s) return { v: undefined };
  const u = (/<iframe[^>]*\ssrc=["']([^"']+)["']/i.exec(s)?.[1] || s).replace(/&amp;/g, '&');
  if (embedSrc(u)) return { v: u };
  return { error: /goo\.gl/.test(u) ? 'Open this short map link first, then copy the full address (or use Share → Embed a map)' : 'Only YouTube, Vimeo, Google Maps and Instagram addresses can be embedded' };
}

// ------------------------------------------------------------- copying --
/** Everything added inside an item (blocks can hold blocks). */
const inside = (items, id) => items.filter((x) => (x.in || '').split(' > ').includes(`ds-item.it-${id}`));
export function removeItem(work, id) {
  const gone = new Set([id, ...inside(work.items, id).map((x) => x.id)]);
  work.items = work.items.filter((x) => !gone.has(x.id));
  work.edits = work.edits.filter((e) => !e.sel.split(' > ').some((p) => p.startsWith('ds-item.it-') && gone.has(p.slice(11))));
}
/** Copies of items with new names, and of every change made to them. names: old id → new id. */
function copies(work, list, { sec = null, all = false } = {}) {
  const clone = (v) => JSON.parse(JSON.stringify(v));
  const names = new Map(list.map((x) => [x.id, newItemId()]));
  const re = (p) => (p || '').split(' > ').map((s) => (s.startsWith('ds-item.it-') && names.has(s.slice(11)) ? `ds-item.it-${names.get(s.slice(11))}` : s)).join(' > ');
  const items = list.map((x) => { const c = { ...clone(x), id: names.get(x.id), sec: sec || x.sec }; if (c.in) c.in = re(c.in); return c; });
  const from = list[0]?.sec;
  const edits = work.edits.filter((e) => (all ? e.sec === all : e.sec === from && re(e.sel) !== e.sel)).map((e) => ({ ...clone(e), sec: sec || e.sec, sel: re(e.sel) }));
  return { items, edits, names };
}
export function duplicateItem(work, id) {
  const it = work.items.find((x) => x.id === id); if (!it) return null;
  const c = copies(work, [it, ...inside(work.items, id)]);
  c.items[0].name = `${itemName(it)} (copy)`.slice(0, 60);
  if (it.free) c.items[0].free = { x: Math.min(120, it.free.x + 4), y: Math.min(120, it.free.y + 4) };
  work.items.splice(work.items.indexOf(it) + 1, 0, ...c.items); work.edits.push(...c.edits);
  return c.items[0].id;
}
/** A duplicated section takes its added content and its changes along. */
export function copySectionParts(work, from, to) {
  const c = copies(work, work.items.filter((x) => x.sec === from), { sec: to, all: from });
  work.items.push(...c.items); work.edits.push(...c.edits);
}

// ------------------------------------------------------------- buttons --
/**
 * Clicks on the fields above. api: { value(k), put(k, v), changed(opts), item(), add(item), work, host() }.
 * Returns true when the click was one of them.
 */
export async function onBlockClick(t, api) {
  const move = (list, i, by) => list.splice(i + by, 0, list.splice(i, 1)[0]);
  const addLay = t.closest('[data-lay-add]');
  if (addLay) {
    const { base } = addLay.dataset; const list = api.value(`${base}.layers`) || [];
    api.put(`${base}.layers`, [...list, NEW_LAYER[addLay.dataset.layAdd]()]); openLayer = `${base}.${list.length}`;
    api.changed({ redraw: true }); return true;
  }
  const lay = t.closest('[data-lay]');
  if (lay) {
    const { base } = lay.dataset; const i = +lay.dataset.i; const k = `${base}.layers`; const list = api.value(k); if (!list?.[i]) return true;
    const a = lay.dataset.lay;
    if (a === 'open') { openLayer = openLayer === `${base}.${i}` ? '' : `${base}.${i}`; api.draw(); return true; }
    if (a === 'up' || a === 'down') { const by = a === 'up' ? 1 : -1; move(list, i, by); if (openLayer === `${base}.${i}`) openLayer = `${base}.${i + by}`; else if (openLayer === `${base}.${i + by}`) openLayer = `${base}.${i}`; }
    if (a === 'hide') { if (list[i].hide) delete list[i].hide; else list[i].hide = true; }
    if (a === 'copy') { list.splice(i + 1, 0, JSON.parse(JSON.stringify(list[i]))); openLayer = `${base}.${i + 1}`; }
    if (a === 'del') { list.splice(i, 1); openLayer = ''; if (!list.length) api.put(k, undefined); }
    api.changed({ redraw: true }); return true;
  }
  const sl = t.closest('[data-slide]');
  if (sl) {
    const k = sl.dataset.list; const list = [...(api.value(k) || [])]; const i = +sl.dataset.i; const a = sl.dataset.slide;
    if (a === 'add') { const more = await api.pickPictures(); if (!more.length) return true; list.push(...more); }
    if (a === 'up') move(list, i, -1);
    if (a === 'down') move(list, i, 1);
    if (a === 'del') list.splice(i, 1);
    api.put(k, list); api.changed({ redraw: true }); return true;
  }
  const sh = t.closest('[data-shadow]'); if (sh) { api.put(`${sh.dataset.base}.shadow`, { ...(sh.dataset.shadow === 'none' ? NO_SHADOW : SHADOWS[sh.dataset.shadow][1]) }); api.changed({ redraw: true }); return true; }
  const gr = t.closest('[data-gradient]'); if (gr) { api.put(`${gr.dataset.gradient}.gradient`, { from: '#0d153000', to: '#0d1530cc', angle: 180 }); api.changed({ redraw: true }); return true; }
  const ic = t.closest('[data-icon]'); if (ic) { api.put('item.icon', ic.dataset.icon); api.changed({ redraw: true }); return true; }
  const add = t.closest('[data-add-item]');
  if (add) {
    const host = api.host(); if (!host) return true;
    if (api.work().items.length >= 300) { toast('This page has the most added items it can hold (300).'); return true; }
    const type = add.dataset.addItem;
    const it = { id: newItemId(), type, ...host, ...JSON.parse(JSON.stringify(DEFAULTS[type])) };
    if (addAt === 'start') it.at = 'start';
    if (addAt === 'free') it.free = { x: 10, y: 10 };
    api.work().items.push(it); api.changed({ choose: it.id }); return true;
  }
  const ia = t.closest('[data-item-act]');
  if (ia) {
    const { id } = ia.dataset; const w = api.work(); const a = ia.dataset.itemAct; const i = w.items.findIndex((x) => x.id === id); if (i < 0) return true;
    if (a === 'open') { api.choose(id); return true; }
    if (a === 'del') { api.remove(id); return true; }
    if (a === 'copy') { api.changed({ choose: duplicateItem(w, id) }); return true; }
    const it = w.items[i]; const peers = w.items.map((x, j) => [x, j]).filter(([x]) => x.sec === it.sec && (x.in || '') === (it.in || '') && x.at === it.at).map(([, j]) => j);
    const j = peers[peers.indexOf(i) + (a === 'up' ? -1 : 1)]; if (j === undefined) return true;
    [w.items[i], w.items[j]] = [w.items[j], w.items[i]]; api.changed({ redraw: true }); return true;
  }
  return false;
}
/** Selects that are not plain values. Returns true when handled. */
export function onBlockSelect(el, api) {
  if (el.dataset.layOn) { api.put(el.dataset.layOn, el.checked ? undefined : true); api.changed({ redraw: true }); return true; }
  if (el.matches('[data-add-at]')) { addAt = el.value; return true; }
  if (el.matches('[data-item-free]')) { const it = api.item(); if (it) { if (el.value) it.free = { x: 10, y: 10 }; else delete it.free; api.changed({ redraw: true }); } return true; }
  return false;
}
