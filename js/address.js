// FILE #548 · Address forms: Indian PIN code lookup, choose on a map, current location (with permission) · see docs/FILE-MAP.md
/* ==========================================================================
   CRDC — address entry

   One set of address fields for every form that asks for a postal address
   (profile, checkout…):
     - type everything by hand, always;
     - an Indian PIN code suggests its post offices (locality, district,
       state) from the India Post directory kept on this website
       (assets/data/pin, built by tools/build_pins.py). A suggestion is a
       help, not a verified street address: every field stays editable;
     - "Use my current location" asks the browser's permission first;
     - "Choose on a map" lets a pin be placed and moved (OpenStreetMap map);
       it suggests the nearest PIN code;
     - the map location is saved only if the person ticks the box for it,
       and only they and CRDC staff can see it (the server checks this too:
       api/lib/Address.php).
   ========================================================================== */
import { $, $$, esc, url } from './components.js';

const STATE_NAMES = ['Andaman and Nicobar Islands', 'Andhra Pradesh', 'Arunachal Pradesh', 'Assam', 'Bihar', 'Chandigarh', 'Chhattisgarh',
  'Dadra and Nagar Haveli and Daman and Diu', 'Delhi', 'Goa', 'Gujarat', 'Haryana', 'Himachal Pradesh', 'Jammu and Kashmir', 'Jharkhand', 'Karnataka',
  'Kerala', 'Ladakh', 'Lakshadweep', 'Madhya Pradesh', 'Maharashtra', 'Manipur', 'Meghalaya', 'Mizoram', 'Nagaland', 'Odisha', 'Puducherry', 'Punjab',
  'Rajasthan', 'Sikkim', 'Tamil Nadu', 'Telangana', 'Tripura', 'Uttar Pradesh', 'Uttarakhand', 'West Bengal'];
const TYPE = { H: 'Head post office', S: 'Sub post office', B: 'Branch post office' };
export const PIN_RE = /^[1-9][0-9]{5}$/;
export const isIndia = (c) => ['', 'india', 'in', 'ind', 'bharat'].includes(String(c || '').trim().toLowerCase());

// ------------------------------------------------------------- lookup --
const shards = new Map();
async function shard(key) {
  if (!shards.has(key)) {
    shards.set(key, fetch(url(`assets/data/pin/${key}.json`)).then((r) => {
      if (r.status === 404) return null;
      if (!r.ok) throw new Error(`PIN directory: ${r.status}`);
      return r.json();
    }).catch((e) => { shards.delete(key); throw e; }));
  }
  return shards.get(key);
}
/** The post offices of an Indian PIN code: [{ name, type, district, state, lat, lng }], [] when unknown. Throws when the directory cannot be reached. */
export async function lookupPin(pin) {
  pin = String(pin || '').trim();
  if (!PIN_RE.test(pin)) return [];
  const s = await shard(pin.slice(0, 3));
  return (s?.p?.[pin] || []).map(([name, type, d, st, lat, lng]) => ({ pin, name, type, district: s.d[d] || '', state: s.s[st] || '', lat, lng }));
}
const cells = new Map();
async function cell(la, lo) {
  const k = `${la}_${lo}`;
  if (!cells.has(k)) cells.set(k, fetch(url(`assets/data/pin/geo/${k}.json`)).then((r) => (r.ok ? r.json() : [])).catch(() => []));
  return cells.get(k);
}
const km = (a, b, c, d) => { const R = 6371; const r = Math.PI / 180; const x = Math.sin(((c - a) * r) / 2) ** 2 + Math.cos(a * r) * Math.cos(c * r) * Math.sin(((d - b) * r) / 2) ** 2; return 2 * R * Math.asin(Math.sqrt(x)); };
/** The PIN code of the nearest post office to a point (within ~1.5°), or null. */
export async function nearestPin(lat, lng) {
  const la = Math.floor(lat); const lo = Math.floor(lng);
  const lists = await Promise.all([-1, 0, 1].flatMap((i) => [-1, 0, 1].map((j) => cell(la + i, lo + j))));
  let best = null;
  for (const list of lists) for (const [pin, a, b] of list) { const d = km(lat, lng, a, b); if (!best || d < best.km) best = { pin: String(pin), km: d }; }
  if (!best) return null;
  const offices = await lookupPin(best.pin).catch(() => []);
  return { ...best, office: offices.find((o) => o.lat != null && km(lat, lng, o.lat, o.lng) - best.km < 0.01) || offices[0] || null };
}

// --------------------------------------------------------------- form --
const req = '<span class="req" aria-hidden="true">*</span><span class="visually-hidden"> (required)</span>';
/**
 * The address fields. names: line1, line2, locality, city, district, state, postcode, country (or `countryName`), lat, lng, map.
 * required: field names that must be filled.
 */
export function addressHTML({ id = 'a', v = {}, required = [], countryName = 'country', defaultCountry = 'India' } = {}) {
  const need = (n) => required.includes(n);
  const f = (n, label, ac, extra = '', val = v[n]) => `<div class="field"><label for="${id}-${n}">${esc(label)}${need(n) ? req : ''}</label>
    <input id="${id}-${n}" name="${n}" value="${esc(val ?? '')}" autocomplete="${ac}" ${need(n) ? 'required' : ''} ${extra}></div>`;
  const country = v.country ?? defaultCountry;
  return `<div class="addr full" data-addr="${esc(id)}">
    <div class="form-grid">
      <div class="field"><label for="${id}-${countryName}">Country${need('country') ? req : ''}</label><input id="${id}-${countryName}" name="${countryName}" value="${esc(country)}" autocomplete="country-name" ${need('country') ? 'required' : ''} data-addr-country></div>
      <div class="field"><label for="${id}-postcode">${isIndia(country) ? 'PIN code' : 'Postcode'}${need('postcode') ? req : ''}</label>
        <input id="${id}-postcode" name="postcode" value="${esc(v.postcode || '')}" autocomplete="postal-code" ${need('postcode') ? 'required' : ''} data-addr-pin
          ${isIndia(country) ? 'inputmode="numeric" maxlength="6" pattern="[1-9][0-9]{5}" title="6 digits, not starting with 0"' : 'maxlength="12"'} aria-describedby="${id}-pin-note">
        <small class="muted" id="${id}-pin-note" data-addr-pin-note aria-live="polite">${isIndia(country) ? 'Type the 6-digit PIN code to see its post offices.' : ''}</small></div>
      <div class="full" data-addr-picks hidden></div>
      <div class="full">${f('line1', 'House / flat, building, street', 'address-line1')}</div>
      <div class="full">${f('line2', 'Landmark or more of the address', 'address-line2')}</div>
      ${f('locality', 'Locality / area', 'address-level3')}${f('city', 'City / town', 'address-level2')}
      ${f('district', 'District', 'off')}
      <div class="field"><label for="${id}-state">State${need('state') ? req : ''}</label><input id="${id}-state" name="state" value="${esc(v.state || '')}" autocomplete="address-level1" list="${id}-states" ${need('state') ? 'required' : ''}>
        <datalist id="${id}-states">${STATE_NAMES.map((s) => `<option value="${esc(s)}">`).join('')}</datalist></div>
    </div>
    <div class="addr-map-tools mt-1">
      <button type="button" class="btn small ghost" data-addr-here>Use my current location</button>
      <button type="button" class="btn small ghost" data-addr-map-open>${v.lat != null ? 'Show the map' : 'Choose on a map'}</button>
      <span class="small muted" data-addr-map-note aria-live="polite"></span>
    </div>
    <div class="addr-map" data-addr-map hidden><div class="addr-map-box" data-addr-mapbox role="application" aria-label="Map: click or tap to place the pin, drag it to move it"></div>
      <p class="small muted mt-05">Click or tap the map to place the pin, then drag it to the exact spot. Map © OpenStreetMap contributors.</p></div>
    <input type="hidden" name="lat" value="${v.lat ?? ''}"><input type="hidden" name="lng" value="${v.lng ?? ''}">
    <label class="check small mt-05" data-addr-consent ${v.lat != null ? '' : 'hidden'}><input type="checkbox" name="map" ${v.map ? 'checked' : ''}> Save this map location with the address (helps delivery; only you and CRDC staff can see it)</label>
  </div>`;
}

/** Wire the PIN look-up, the map and the current-location button of addressHTML(). */
export function bindAddress(root) {
  const box = root.matches?.('[data-addr]') ? root : $('[data-addr]', root);
  if (!box || box.dataset.bound) return;
  box.dataset.bound = '1';
  const el = (n) => $(`[name="${n}"]`, box);
  const pin = $('[data-addr-pin]', box); const note = $('[data-addr-pin-note]', box); const picks = $('[data-addr-picks]', box);
  const country = $('[data-addr-country]', box);
  let offices = []; let lastPin = '';
  const map = { L: null, m: null, marker: null, center: null };
  /** A town name for the PIN: its head post office when there is one, otherwise the district. */
  const cityOf = (o) => offices.find((x) => x.type === 'H')?.name || o.district;
  // Fields the look-up filled: a new choice may replace them; what the person typed stays.
  const fill = (n, v) => { const i = el(n); if (!i || v == null) return; if (!i.value.trim() || i.dataset.auto === '1') { i.value = v; i.dataset.auto = '1'; } };
  ['locality', 'city', 'district', 'state'].forEach((n) => el(n)?.addEventListener('input', () => { delete el(n).dataset.auto; }));

  const setCountryRules = () => {
    const ind = isIndia(country.value);
    $(`label[for="${pin.id}"]`, box).firstChild.textContent = ind ? 'PIN code' : 'Postcode';
    if (ind) { pin.setAttribute('pattern', '[1-9][0-9]{5}'); pin.maxLength = 6; pin.inputMode = 'numeric'; pin.title = '6 digits, not starting with 0'; }
    else { pin.removeAttribute('pattern'); pin.maxLength = 12; pin.inputMode = 'text'; pin.removeAttribute('title'); picks.hidden = true; note.textContent = ''; }
  };
  country.addEventListener('input', setCountryRules);

  const choose = (o) => {
    fill('locality', o.name); fill('district', o.district); fill('city', cityOf(o)); fill('state', o.state);
    note.textContent = `${o.name}, ${o.district}, ${o.state}. Check the rest of the address: a PIN code covers a wide area.`;
    if (o.lat != null) map.center = [o.lat, o.lng];
  };
  const showPicks = () => {
    if (!offices.length) { picks.hidden = true; return; }
    picks.hidden = false;
    picks.innerHTML = `<fieldset class="addr-picks"><legend class="small">Post offices for ${esc(lastPin)}: choose yours (or type the address yourself)</legend>
      <div class="addr-pick-list">${offices.map((o, i) => `<label class="check small"><input type="radio" name="addr-pick-${esc(box.dataset.addr)}" value="${i}"> <span><strong>${esc(o.name)}</strong> · ${esc(o.district)}, ${esc(o.state)} <span class="muted">(${esc(TYPE[o.type] || 'Post office')})</span></span></label>`).join('')}</div>
      <p class="small muted mb-0">From the India Post PIN code directory (data.gov.in, February 2026). A PIN code covers an area: check the street address yourself.</p></fieldset>`;
  };
  picks.addEventListener('change', (e) => { const o = offices[+e.target.value]; if (o) choose(o); });

  let timer = null;
  const look = async () => {
    const v = pin.value.replace(/\s+/g, '');
    if (pin.value !== v) pin.value = v;
    if (!isIndia(country.value)) return;
    if (!v) { note.textContent = 'Type the 6-digit PIN code to see its post offices.'; picks.hidden = true; return; }
    if (!PIN_RE.test(v)) { note.textContent = v.length < 6 ? '' : 'A PIN code has 6 digits and does not start with 0.'; picks.hidden = true; return; }
    if (v === lastPin) return;
    lastPin = v; note.textContent = 'Looking up…';
    try {
      offices = await lookupPin(v);
      if (v !== lastPin) return;
      if (!offices.length) { note.textContent = 'No post office found for this PIN code. Check it, or type the address yourself.'; picks.hidden = true; return; }
      showPicks();
      const located = offices.find((o) => o.type === 'H' && o.lat != null) || offices.find((o) => o.lat != null);
      if (located) { map.center = [located.lat, located.lng]; if (map.m && !map.marker) map.m.setView(map.center, 13); }
      if (offices.length === 1) { $('input[type=radio]', picks).checked = true; choose(offices[0]); }
      else {
        const one = (k) => new Set(offices.map((o) => o[k])).size === 1;
        if (one('state')) fill('state', offices[0].state);
        if (one('district')) { fill('district', offices[0].district); fill('city', cityOf(offices[0])); }
        note.textContent = `${offices.length} post offices use this PIN code. Choose yours below.`;
      }
    } catch {
      lastPin = ''; note.textContent = 'The PIN code look-up is not available right now. Please type the address.'; picks.hidden = true;
    }
  };
  pin.addEventListener('input', () => { clearTimeout(timer); timer = setTimeout(look, 250); });
  if (pin.value) look();

  // ------------------------------------------------------------- map --
  const lat = el('lat'); const lng = el('lng');
  const consent = $('[data-addr-consent]', box); const mapNote = $('[data-addr-map-note]', box);
  const setPoint = async (la, lo, { pan = true, suggest = true } = {}) => {
    lat.value = la.toFixed(6); lng.value = lo.toFixed(6);
    consent.hidden = false;
    await openMap();
    if (!map.marker) {
      map.marker = map.L.marker([la, lo], { draggable: true, keyboard: true, title: 'Your location (drag to move)', alt: 'Location pin' }).addTo(map.m);
      map.marker.on('dragend', () => { const p = map.marker.getLatLng(); setPoint(p.lat, p.lng, { pan: false }); });
    } else map.marker.setLatLng([la, lo]);
    if (pan) map.m.setView([la, lo], Math.max(map.m.getZoom(), 15));
    if (!suggest) return;
    mapNote.textContent = 'Finding the nearest PIN code…';
    const near = await nearestPin(la, lo).catch(() => null);
    if (!near) { mapNote.textContent = 'Pin placed.'; return; }
    const same = pin.value.trim() === near.pin;
    mapNote.innerHTML = `Pin placed. Nearest post office: <strong>${esc(near.office?.name || near.pin)}</strong> (${esc(near.pin)}${near.km > 0.5 ? `, ${near.km.toFixed(1)} km away` : ''}). ${same ? '' : `<button type="button" class="link small" data-addr-use-pin="${esc(near.pin)}">Use ${esc(near.pin)}</button>`}`;
    if (!pin.value.trim()) usePin(near.pin);
  };
  const usePin = (p) => { pin.value = p; lastPin = ''; look(); };
  box.addEventListener('click', (e) => { const b = e.target.closest('[data-addr-use-pin]'); if (b) { usePin(b.dataset.addrUsePin); b.remove(); } });

  async function openMap() {
    const wrap = $('[data-addr-map]', box);
    wrap.hidden = false;
    $('[data-addr-map-open]', box).textContent = 'Hide the map';
    if (map.m) { map.m.invalidateSize(); return; }
    map.L = await loadLeaflet();
    const start = lat.value ? [+lat.value, +lng.value] : map.center || [22.6, 79.0];
    map.m = map.L.map($('[data-addr-mapbox]', box), { scrollWheelZoom: false, tap: true }).setView(start, lat.value ? 15 : map.center ? 13 : 5);
    map.L.tileLayer('https://tile.openstreetmap.org/{z}/{x}/{y}.png', { maxZoom: 19, attribution: '&copy; <a href="https://www.openstreetmap.org/copyright" target="_blank" rel="noopener">OpenStreetMap</a> contributors' }).addTo(map.m);
    map.m.on('click', (ev) => setPoint(ev.latlng.lat, ev.latlng.lng, { pan: false }));
    if (lat.value) setPoint(+lat.value, +lng.value, { suggest: false });
  }
  $('[data-addr-map-open]', box).addEventListener('click', async (e) => {
    const wrap = $('[data-addr-map]', box);
    if (!wrap.hidden) { wrap.hidden = true; e.currentTarget.textContent = lat.value ? 'Show the map' : 'Choose on a map'; return; }
    try { await openMap(); } catch { mapNote.textContent = 'The map could not be loaded. You can still type the address.'; }
  });
  $('[data-addr-here]', box).addEventListener('click', () => {
    if (!navigator.geolocation) { mapNote.textContent = 'This browser cannot share its location. Choose on the map or type the address.'; return; }
    mapNote.textContent = 'Your browser will ask whether to share your location…';
    navigator.geolocation.getCurrentPosition(
      (p) => { setPoint(p.coords.latitude, p.coords.longitude).catch(() => { mapNote.textContent = 'The map could not be loaded.'; }); if (p.coords.accuracy > 200) setTimeout(() => { mapNote.insertAdjacentText('beforeend', ` Accuracy about ${Math.round(p.coords.accuracy)} m: drag the pin if needed.`); }, 800); },
      (err) => { mapNote.textContent = err.code === 1 ? 'Location not shared. You can choose on the map or type the address.' : 'Your location could not be found. Choose on the map or type the address.'; },
      { enableHighAccuracy: true, timeout: 15000, maximumAge: 60000 });
  });
}

/** Address values of a form (lat/lng only with the "save this map location" tick). */
export function readAddress(form, { countryName = 'country' } = {}) {
  const v = (n) => (form.querySelector(`[data-addr] [name="${n}"]`)?.value || '').trim();
  const out = { line1: v('line1'), line2: v('line2'), locality: v('locality'), city: v('city'), district: v('district'), state: v('state'), postcode: v('postcode'), country: v(countryName) };
  const ok = form.querySelector('[data-addr] [name="map"]')?.checked;
  if (ok && v('lat') && v('lng')) Object.assign(out, { lat: +v('lat'), lng: +v('lng'), map: true });
  return out;
}

let leaflet = null;
function loadLeaflet() {
  if (window.L?.map) return Promise.resolve(window.L);
  if (leaflet) return leaflet;
  leaflet = new Promise((resolve, reject) => {
    const css = document.createElement('link'); css.rel = 'stylesheet'; css.href = url('js/vendor/leaflet/leaflet.css'); document.head.appendChild(css);
    const s = document.createElement('script'); s.src = url('js/vendor/leaflet/leaflet.js');
    s.onload = () => {
      window.L.Icon.Default.imagePath = `${url('js/vendor/leaflet/images')}/`;
      resolve(window.L);
    };
    s.onerror = () => { leaflet = null; reject(new Error('map')); };
    document.head.appendChild(s);
  });
  return leaflet;
}

/** A small PIN code helper for forms with a single address box (billing details): fills the state and adds the area. */
export function pinHelperHTML(id) {
  return `<div class="field"><label for="${id}-pin">PIN code</label><input id="${id}-pin" data-pin-helper inputmode="numeric" maxlength="6" pattern="[1-9][0-9]{5}" title="6 digits, not starting with 0" autocomplete="postal-code" aria-describedby="${id}-pin-note">
    <small class="muted" id="${id}-pin-note" data-pin-helper-note aria-live="polite">Fills the state and adds the area to the address.</small></div>`;
}
export function bindPinHelper(root, { state, address }) {
  const input = $('[data-pin-helper]', root); if (!input) return;
  const note = $('[data-pin-helper-note]', root);
  input.addEventListener('input', async () => {
    const v = input.value.trim();
    if (!PIN_RE.test(v)) { note.textContent = v.length === 6 ? 'A PIN code has 6 digits and does not start with 0.' : 'Fills the state and adds the area to the address.'; return; }
    try {
      const list = await lookupPin(v);
      if (!list.length) { note.textContent = 'No post office found for this PIN code. Type the address yourself.'; return; }
      const o = list[0];
      const sel = state(); if (sel && !sel.value) { const opt = [...sel.options].find((x) => x.value.toLowerCase() === o.state.toLowerCase()); if (opt) sel.value = opt.value; }
      const ta = address();
      const tail = `${o.district}, ${o.state} ${v}`;
      if (ta && !ta.value.includes(v)) ta.value = `${ta.value.trim()}${ta.value.trim() ? ', ' : ''}${tail}`;
      note.textContent = `${list.length > 1 ? `${list.length} post offices; ` : ''}${o.district}, ${o.state}. Check the address.`;
    } catch { note.textContent = 'The PIN code look-up is not available right now.'; }
  });
}
