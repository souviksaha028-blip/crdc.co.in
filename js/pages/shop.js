// FILE #605 · Artworks shop, artwork page, cart, checkout · see docs/FILE-MAP.md
/* ==========================================================================
   CRDC — Artworks marketplace: listing, artwork page, cart and checkout
   Price modes: fixed (buy online) · on_request · contact.
   The cart only holds references; prices and availability are re-checked
   by the server when payment starts (create_order_hold), which also
   reserves the works so two collectors cannot buy the same piece.
   ========================================================================== */
import { $, $$, esc, url, thumb, qs, money, safeHTML, arrowLink, reveal, notice, showError, setBusy, validate, updateCartCount, configNotice } from '../components.js';
import { listArtworks, getArtwork, artworkCategories } from '../database.js';
import { isConfigured } from '../config.js';
import { currentProfile, loginUrl } from '../session.js';
import { pay } from '../payment.js';
import { workCard } from './home.js';
import { formHTML, bindRequestForm, contactFields } from '../formkit.js';

const view = () => $('[data-view]');
const CART = 'crdc.cart';
export const cart = {
  get: () => { try { return JSON.parse(localStorage.getItem(CART) || '[]'); } catch { return []; } },
  set: (v) => { localStorage.setItem(CART, JSON.stringify(v)); updateCartCount(); },
  add(slug) { const c = cart.get(); if (!c.includes(slug)) cart.set([...c, slug]); },
  remove(slug) { cart.set(cart.get().filter((s) => s !== slug)); },
};
// Online artwork checkout is switched off: the Razorpay account covers visual-art
// educational consultancy only, so every work is sold by enquiry. (The server
// refuses artwork payments too.) Set ONLINE_ART_SALES = true only if Razorpay
// approves artwork sales on this account.
const ONLINE_ART_SALES = false;
const buyable = (a) => ONLINE_ART_SALES && a.price_mode === 'fixed' && a.availability === 'available' && a.price_paise > 0;

/* ----------------------------------------------------------- listing ---- */
async function artworks() {
  const rows = await listArtworks();
  const cats = artworkCategories().filter((c) => rows.some((r) => r.category === c.slug));
  view().innerHTML = `<section class="section is-ivory"><div class="wrap">
    <div class="flex between shop-bar">
      <div class="filters mb-0" role="toolbar" aria-label="Category"><button class="chip is-active" data-cat="">All works</button>${cats.map((c) => `<button class="chip" data-cat="${esc(c.slug)}">${esc(c.label)}</button>`).join('')}</div>
      <label class="check small"><input type="checkbox" data-available> Available only</label>
    </div>
    <div class="grid grid-3 mt-2" data-grid></div>
    <p class="small muted mt-3">All originals are accompanied by a signed certificate of authenticity. Works marked “price on request” can be enquired about from their page.</p>
  </div></section>
  <section class="section is-parchment"><div class="wrap band"><h2>Looking for something made for you?</h2><div class="flex"><a class="btn" href="${url('commissions.html')}">Commission a work</a></div></div></section>`;
  const st = { cat: qs('category') || '', avail: false };
  const draw = () => {
    const f = rows.filter((a) => (!st.cat || a.category === st.cat) && (!st.avail || a.availability === 'available'));
    $('[data-grid]').innerHTML = f.map(workCard).join('') || '<p class="empty">No works in this selection.</p>';
  };
  $$('[data-cat]').forEach((b) => { b.classList.toggle('is-active', b.dataset.cat === st.cat); b.onclick = () => { st.cat = b.dataset.cat; $$('[data-cat]').forEach((x) => x.classList.toggle('is-active', x === b)); draw(); }; });
  $('[data-available]').onchange = (e) => { st.avail = e.target.checked; draw(); };
  draw();
}

/* ----------------------------------------------------------- artwork ---- */
async function artwork() {
  const a = await getArtwork(qs('slug'));
  document.body.dataset.hero = ''; window.crdcHeaderRefresh?.();
  if (!a || a.status !== 'published') {
    view().innerHTML = `<section class="page-hero"><div class="wrap"><h1>Artwork not found.</h1><p class="mt-2">${arrowLink('artworks.html', 'All artworks')}</p></div></section>`; return;
  }
  document.title = `${a.title} — CRDC`;
  const imgs = a.images?.length ? a.images : [];
  const cat = artworkCategories().find((c) => c.slug === a.category);
  const priceBlock = a.availability === 'sold' ? '<p class="price-big"><span class="badge sold">Sold</span></p>'
    : a.availability === 'reserved' ? '<p class="price-big"><span class="badge warn">Reserved</span></p>'
    : a.availability === 'not_for_sale' ? '<p class="price-big muted">Collection of the artist — not for sale</p>'
    : a.price_mode === 'fixed' ? `<p class="price-big">${money(a.price_paise)}</p>`
    : `<p class="price-big">${a.price_mode === 'contact' ? 'Contact for purchase' : 'Price on request'}</p>`;
  const others = (await listArtworks({ category: a.category, limit: 4 })).filter((x) => x.slug !== a.slug).slice(0, 3);
  view().innerHTML = `
    <section class="section is-ivory artwork-page"><div class="wrap">
      <nav class="breadcrumbs"><a href="${url('artworks.html')}">Artworks</a><span>/</span><a href="${url('artworks.html?category=' + a.category)}">${esc(cat?.label || '')}</a></nav>
      <div class="split top artwork-split">
        <div class="art-media">
          <button class="frame contain art-main" data-lightbox="art" data-src="${esc(url(imgs[0]))}" data-title="${esc(a.title)}" data-caption="${esc([a.medium, a.dimensions, a.year].filter(Boolean).join(' · '))}"><img src="${esc(url(imgs[0]))}" alt="${esc(a.title)}"></button>
          ${imgs.length > 1 ? `<div class="thumbs">${imgs.slice(1).map((s, i) => `<button class="frame ratio-1" data-lightbox="art" data-src="${esc(url(s))}" data-title="${esc(a.title)}" data-caption="View ${i + 2}"><img src="${esc(thumb(s))}" alt="" loading="lazy"></button>`).join('')}</div>` : ''}
        </div>
        <div class="art-info">
          <p class="eyebrow">${esc(a.series || cat?.label || 'Artwork')}</p>
          <h1>${esc(a.title)}</h1>
          ${priceBlock}
          <div class="flex mt-1" data-actions>
            ${buyable(a) ? `<button class="btn" data-add>Add to cart</button><a class="btn ghost" href="${url('cart.html')}" data-view-cart hidden>View cart</a>` : ''}
            ${a.availability !== 'sold' && a.availability !== 'not_for_sale' && !buyable(a) ? '<a class="btn" href="#enquire">Enquire about this work</a>' : ''}
          </div>
          <dl class="specs mt-2">
            ${[['Year', a.year], ['Medium', a.medium], ['Dimensions', a.dimensions], ['Material', a.material], ['Series', a.series], ['Edition', a.edition],
               ['Authenticity', a.coa ? 'Signed certificate of authenticity' : ''], ['Shipping', a.shipping_info]].filter(([, v]) => v).map(([k, v]) => `<dt>${k}</dt><dd>${esc(v)}</dd>`).join('')}
          </dl>
          ${a.description ? `<div class="prose mt-2"><p>${esc(a.description)}</p></div>` : ''}
          ${a.concept ? `<h3 class="mt-2">Concept</h3><blockquote class="pull">${esc(a.concept)}</blockquote>` : ''}
          ${a.body ? `<div class="prose">${safeHTML(a.body)}</div>` : ''}
        </div>
      </div>
    </div></section>
    ${a.availability !== 'sold' && a.availability !== 'not_for_sale' ? `<section class="section is-parchment" id="enquire"><div class="wrap wrap-narrow">
      <p class="eyebrow">Enquiry</p><h2>Ask about “${esc(a.title)}”.</h2><div data-form class="mt-2"></div></div></section>` : ''}
    ${others.length ? `<section class="section is-ivory"><div class="wrap"><div class="section-head"><div><p class="eyebrow">More works</p><h2>From the same body of work.</h2></div>${arrowLink('artworks.html', 'All artworks')}</div>
      <div class="grid grid-3">${others.map(workCard).join('')}</div></div></section>` : ''}`;
  const add = $('[data-add]');
  if (add) {
    const sync = () => { const inCart = cart.get().includes(a.slug); add.textContent = inCart ? 'In your cart' : 'Add to cart'; add.disabled = inCart; $('[data-view-cart]').hidden = !inCart; };
    add.onclick = () => { cart.add(a.slug); sync(); }; sync();
  }
  const fm = $('[data-form]');
  if (fm) {
    fm.innerHTML = formHTML([...contactFields(), { name: 'country', label: 'Country' }, { name: 'message', label: 'Message', type: 'textarea', full: true, rows: 5, value: `I am interested in “${a.title}”.` }], { submit: 'Send enquiry' });
    bindRequestForm($('form', fm), 'artwork_enquiry', (v) => ({ subject: `Artwork: ${a.title}`, data: { artwork: a.slug, artwork_title: a.title, country: v.country, message: v.message } }),
      'Thank you — your enquiry about this work has been received. We will reply by email with price and shipping details.');
  }
}

/* ------------------------------------------------------------- cart ----- */
async function loadCart() {
  const slugs = cart.get();
  const all = await Promise.all(slugs.map((s) => getArtwork(s).catch(() => null)));
  const items = all.filter(Boolean);
  // Drop anything no longer purchasable
  const ok = items.filter(buyable);
  if (ok.length !== slugs.length) cart.set(ok.map((a) => a.slug));
  return { items: ok, dropped: items.filter((a) => !buyable(a)).length + (slugs.length - items.length) };
}

const lines = (items, removable) => items.map((a) => `<div class="cart-line">
  <img src="${esc(thumb(a.images?.[0]))}" alt="" loading="lazy">
  <div><a href="${url('artwork.html?slug=' + a.slug)}"><strong>${esc(a.title)}</strong></a><div class="small muted">${esc([a.medium, a.dimensions, a.year].filter(Boolean).join(' · '))}</div></div>
  <div class="right">${money(a.price_paise)}${removable ? `<button class="link small d-block" data-remove="${esc(a.slug)}">Remove</button>` : ''}</div></div>`).join('');

async function cartPage() {
  const { items, dropped } = await loadCart();
  const sub = items.reduce((n, a) => n + a.price_paise, 0);
  view().innerHTML = `<section class="section is-ivory section-tight"><div class="wrap wrap-narrow">
    ${dropped ? notice('info', 'Cart updated. ', 'A work in your cart is no longer available for online purchase and was removed.') : ''}
    ${items.length ? `${lines(items, true)}
      <div class="summary mt-2"><div class="summary-row"><span>Subtotal</span><span>${money(sub)}</span></div>
      <div class="summary-row"><span class="muted">Shipping & insurance</span><span class="muted">Calculated at checkout</span></div></div>
      <div class="flex between mt-2">${arrowLink('artworks.html', 'Continue browsing')}<a class="btn" href="${url('checkout.html')}">Checkout</a></div>`
      : `<p class="empty">Your cart is empty.</p><p class="center">${arrowLink('artworks.html', 'Browse artworks')}</p>`}
  </div></section>`;
  view().onclick = (e) => { const r = e.target.closest('[data-remove]'); if (r) { cart.remove(r.dataset.remove); cartPage(); } };
}

/* ---------------------------------------------------------- checkout ---- */
async function checkout() {
  const { items } = await loadCart();
  const box = view();
  if (!items.length) { box.innerHTML = `<section class="section is-ivory"><div class="wrap wrap-narrow"><p class="empty">Your cart is empty.</p></div></section>`; return; }
  if (!isConfigured()) { box.innerHTML = `<section class="section is-ivory"><div class="wrap wrap-narrow">${lines(items)}<div class="mt-2">${configNotice('Checkout and payment')}</div></div></section>`; return; }
  const profile = await currentProfile();
  if (!profile) {
    box.innerHTML = `<section class="section is-ivory"><div class="wrap wrap-narrow"><h2>Sign in to check out</h2><p>Orders, invoices and shipping updates are kept in your account.</p>
      <div class="flex mt-2"><a class="btn" href="${loginUrl()}">Sign in</a><a class="btn ghost" href="${url('customer/register.html')}?next=${encodeURIComponent(location.pathname)}">Create an account</a></div></div></section>`; return;
  }
  const sub = items.reduce((n, a) => n + a.price_paise, 0);
  const ship = items.reduce((n, a) => n + (a.shipping_paise || 0), 0);
  const ad = profile.address || {};
  const f = (name, label, req = true, type = 'text', ac = '') => `<div class="field"><label for="a-${name}">${label}${req ? ' *' : ''}</label><input id="a-${name}" name="${name}" type="${type}" ${req ? 'required' : ''} value="${esc(ad[name] || (name === 'name' ? profile.full_name || '' : name === 'phone' ? profile.phone || '' : name === 'country' ? 'India' : ''))}" autocomplete="${ac}"></div>`;
  box.innerHTML = `<section class="section is-ivory section-tight"><div class="wrap booking-grid">
    <form class="form form-grid" data-address novalidate><h2 class="full">Shipping address</h2>
      ${f('name', 'Full name', true, 'text', 'name')}${f('phone', 'Phone', true, 'tel', 'tel')}
      <div class="full">${f('line1', 'Address line 1', true, 'text', 'address-line1')}</div><div class="full">${f('line2', 'Address line 2', false, 'text', 'address-line2')}</div>
      ${f('city', 'City', true, 'text', 'address-level2')}${f('state', 'State / region', false, 'text', 'address-level1')}${f('postcode', 'Postcode', true, 'text', 'postal-code')}${f('country', 'Country', true, 'text', 'country-name')}
      <label class="check full"><input type="checkbox" name="agree" required> I agree to the <a href="${url('privacy.html')}" target="_blank">terms of sale</a>.</label>
      <div class="full" data-pay-status aria-live="polite"></div>
    </form>
    <aside class="summary sticky"><p class="eyebrow">Order</p>${lines(items)}
      <div class="summary-row"><span>Subtotal</span><span>${money(sub)}</span></div>
      <div class="summary-row"><span class="muted">Shipping & insurance</span><span>${ship ? money(ship) : 'Included'}</span></div>
      <div class="summary-row total"><span>Total</span><span>${money(sub + ship)}</span></div>
      <button class="btn gold full-w mt-1" data-pay>Pay securely</button>
      <p class="small muted mt-1">The final amount is confirmed by our server before payment. Works are reserved for you while you pay.</p></aside>
  </div></section>`;
  $('[data-pay]').onclick = async (e) => {
    const form = $('[data-address]'); const status = $('[data-pay-status]');
    if (!validate(form)) return;
    const address = Object.fromEntries(new FormData(form).entries()); delete address.agree;
    setBusy(e.currentTarget, true, 'Starting payment…');
    try {
      const r = await pay({ purpose: 'order', artwork_ids: items.map((a) => a.id), shipping_address: address }, { onStatus: (m) => { status.innerHTML = `<p class="small muted">${esc(m)}</p>`; } });
      if (r.status === 'paid') {
        cart.set([]);
        box.innerHTML = `<section class="section is-ivory"><div class="wrap wrap-narrow confirm"><img class="seal" src="${url('assets/logo/crdc-seal-midnight.svg')}" alt="" width="84">
          <p class="eyebrow">Order confirmed</p><h2>Thank you for acquiring work from CRDC.</h2>
          <dl class="specs mt-2"><dt>Order</dt><dd><strong>${esc(r.order?.code)}</strong></dd>${r.invoice ? `<dt>Invoice</dt><dd>${esc(r.invoice)}</dd>` : ''}</dl>
          <p class="mt-2">A confirmation email is on its way. We will contact you about packing, insurance and delivery; tracking appears in your account.</p>
          <p class="mt-2"><a class="btn" href="${url('customer/orders.html')}">My orders</a></p></div></section>`;
      } else if (r.status === 'pending') {
        status.innerHTML = notice('info', 'Payment processing. ', 'Your bank has not confirmed the payment yet. The order is not confirmed until it does; you will receive an email, and it will appear in your account.');
      } else {
        status.innerHTML = notice('error', 'Not confirmed. ', 'The order could not be confirmed. Any amount charged will be refunded automatically.');
      }
    } catch (err) {
      if (err.cancelled) status.innerHTML = notice('info', 'Payment not completed. ', err.message); else showError(err, status);
    }
    setBusy(e.currentTarget, false);
  };
}

const PAGES = { artworks, artwork, cart: cartPage, checkout };
export async function render(page) {
  await PAGES[page]();
  reveal();
}
