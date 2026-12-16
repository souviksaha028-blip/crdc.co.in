// FILE #602 · About, Founding Story, Founder, Timeline, Exhibitions, Publications, FAQ, Privacy · see docs/FILE-MAP.md
/* ==========================================================================
   CRDC — Institution pages
   About, Founding Story, Founder, Timeline, Exhibitions, Publications, FAQ,
   Privacy. All text comes from Admin → Website (site_settings) or from
   Admin → Content (entries), with js/content.js as the starter copy.
   ========================================================================== */
import { $, esc, url, thumb, safeHTML, fmtDate, arrowLink, reveal, icon, bindLightbox } from '../components.js';
import { getSetting, listEntries, listArtworks } from '../database.js';
import { workCard, leafCard } from './home.js';

const view = () => $('[data-view]');
const setHero = (title, lede) => {
  if (title) $('[data-hero-title]').textContent = title;
  if (lede && $('[data-hero-lede]')) $('[data-hero-lede]').textContent = lede;
};

/** A titled block in a two-column "folio" layout */
const folioBlock = (n, label, html, cls = '') => `
  <section class="section ${cls} folio" data-folio="FOLIO ${String(n).padStart(2, '0')}">
    <div class="wrap split top">
      <div><p class="eyebrow reveal"><span class="folio-n">${String(n).padStart(2, '0')}</span> ${esc(label)}</p></div>
      <div class="prose reveal">${html}</div>
    </div>
  </section>`;

/* ------------------------------------------------------------- about ---- */
async function about() {
  const a = await getSetting('page:about');
  setHero(null, a.intro);
  view().innerHTML = `
    ${folioBlock(1, 'History', safeHTML(a.history), 'is-ivory')}
    <section class="section is-dark folio" data-folio="FOLIO 02">
      <div class="wrap">
        <div class="dedication reveal">
          <img class="seal" src="${url('assets/logo/crdc-mark-gold.svg')}" alt="" width="96">
          <p class="eyebrow center">Vision</p>
          <blockquote>${esc(a.vision)}</blockquote>
        </div>
      </div>
    </section>
    ${folioBlock(3, 'Mission', safeHTML(a.mission), 'is-ivory')}
    ${folioBlock(4, 'Philosophy', `<p class="lede-lg">${esc(a.philosophy)}</p><p>${arrowLink('concepts.html', 'Concepts & philosophy')}</p>`, 'is-parchment')}
    ${folioBlock(5, 'Objectives', safeHTML(a.objectives), 'is-ivory')}
    ${folioBlock(6, 'Development', `<p>${esc(a.development)}</p>`, 'is-ivory')}
    ${folioBlock(7, 'Future plans', safeHTML(a.future), 'is-parchment')}
    <section class="section is-ivory"><div class="wrap band">
      <h2 class="reveal">Where it began.</h2>
      <div class="flex">${arrowLink('founding-story.html', 'The founding story')} ${arrowLink('founder.html', 'The founder')} ${arrowLink('timeline.html', 'Timeline')}</div>
    </div></section>`;
}

/* ---------------------------------------------------- founding story ---- */
async function story() {
  const s = await getSetting('page:story');
  setHero(s.title, s.lede);
  view().innerHTML = `
    ${s.chapters.map((c, i) => `
      <section class="section ${i % 2 ? 'is-parchment' : 'is-ivory'} folio" data-folio="FOLIO ${String(i + 1).padStart(2, '0')}">
        <div class="wrap split top">
          <div><p class="eyebrow reveal"><span class="folio-n">${String(i + 1).padStart(2, '0')}</span> Chapter</p><h2 class="reveal">${esc(c.heading)}</h2></div>
          <div class="prose reveal ${i === 0 ? 'dropcap' : ''}">${safeHTML(c.body)}</div>
        </div>
      </section>`).join('')}
    <section class="section is-dark">
      <div class="wrap dedication reveal">
        <img class="seal" src="${url('assets/logo/crdc-seal-gold.svg')}" alt="" width="96">
        <blockquote>${esc(s.closing)}</blockquote>
        <div class="names">${(s.people || []).map((p) => `<span><strong>${esc(p.name)}</strong>${esc(p.role)}</span>`).join('')}</div>
        <p class="mt-2 small muted">The official expansion of the name CRDC will be published here.</p>
      </div>
    </section>`;
}

/* ------------------------------------------------------------ founder --- */
const cv = (rows) => `<ul class="cv-list">${rows.map((r) => `<li><span class="yr">${esc(r.years || r.year)}</span><div><strong>${esc(r.title)}</strong>${r.place ? `<span>${esc(r.place)}</span>` : ''}${r.text ? `<p class="small mt-0">${esc(r.text)}</p>` : ''}</div></li>`).join('')}</ul>`;

async function founder() {
  const [f, research, works] = await Promise.all([getSetting('page:founder'), listEntries('research'), listArtworks({ featured: true, limit: 6 })]);
  setHero(f.name, f.role);
  view().innerHTML = `
    <section class="section is-ivory folio" data-folio="FOLIO 01">
      <div class="wrap split top">
        <div class="sticky">
          ${f.portrait ? `<figure class="frame ratio-3x4 reveal"><img src="${esc(url(f.portrait))}" alt="${esc(f.name)}"></figure>` : `<figure class="frame ratio-3x4 reveal"><img src="${url('assets/images/process/marble-closeup-bloom.jpg')}" alt="Detail of a marble work by ${esc(f.name)}"></figure>`}
          ${f.cv_file ? `<p class="mt-2"><a class="btn ghost small" href="${esc(url(f.cv_file))}" download>Download CV</a></p>` : ''}
        </div>
        <div>
          <p class="eyebrow reveal"><span class="folio-n">01</span> Artist statement</p>
          <blockquote class="pull reveal">${esc(f.statement)}</blockquote>
          <p class="eyebrow mt-3 reveal"><span class="folio-n">02</span> Biography</p>
          <div class="prose reveal">${safeHTML(f.biography)}</div>
        </div>
      </div>
    </section>
    <section class="section is-lapis folio" data-folio="FOLIO 03">
      <div class="wrap split top">
        <div><p class="eyebrow reveal"><span class="folio-n">03</span> Research profile</p><h2 class="reveal">What the research asks.</h2></div>
        <div><p class="lede reveal">${esc(f.research_profile)}</p>
          <div class="filters mt-2 reveal">${(f.interests || []).map((i) => `<span class="chip">${esc(i)}</span>`).join('')}</div></div>
      </div>
    </section>
    <section class="section is-ivory folio" data-folio="FOLIO 04">
      <div class="wrap">
        <div class="split top">
          <div><p class="eyebrow"><span class="folio-n">04</span> Experience</p>${cv(f.experience || [])}</div>
          <div><p class="eyebrow"><span class="folio-n">05</span> Education</p>${cv(f.education || [])}
            <p class="eyebrow mt-3"><span class="folio-n">06</span> Awards & achievements</p>${cv(f.achievements || [])}</div>
        </div>
      </div>
    </section>
    <section class="section is-parchment folio" data-folio="FOLIO 07">
      <div class="wrap">
        <div class="section-head"><div><p class="eyebrow"><span class="folio-n">07</span> Selected works</p><h2>From the studio.</h2></div>${arrowLink('artworks.html', 'All artworks')}</div>
        <div class="grid grid-3">${works.map(workCard).join('')}</div>
      </div>
    </section>
    <section class="section is-ivory folio" data-folio="FOLIO 08">
      <div class="wrap">
        <div class="section-head"><div><p class="eyebrow"><span class="folio-n">08</span> Research projects</p><h2>From the laboratory.</h2></div>${arrowLink('research.html', 'The laboratory')}</div>
        <div class="grid grid-3">${research.map((r) => leafCard({ ...r, publish_at: null }, url('research-project.html?slug=' + r.slug))).join('')}</div>
      </div>
    </section>`;
}

/* ----------------------------------------------------------- timeline --- */
async function timeline() {
  const rows = await listEntries('timeline');
  view().innerHTML = `<section class="section is-ivory"><div class="wrap wrap-narrow">
    <ol class="timeline">${rows.map((t) => `<li class="reveal"><span class="yr">${esc(t.data?.year || '')}</span><div><h3>${esc(t.title)}</h3><p>${esc(t.summary || '')}</p>${t.body ? `<div class="prose small mt-1">${safeHTML(t.body)}</div>` : ''}</div></li>`).join('')}</ol>
  </div></section>`;
}

/* -------------------------------------------------------- exhibitions --- */
async function exhibitions() {
  const rows = await listEntries('exhibitions');
  rows.sort((a, b) => String(b.data?.date || '').localeCompare(String(a.data?.date || '')));
  const when = (x) => {
    const f = (d) => fmtDate(d, { year: 'numeric', month: 'long', day: 'numeric' });
    if (!x.data?.date) return '';
    return x.data.end_date && x.data.end_date !== x.data.date ? `${f(x.data.date)} – ${f(x.data.end_date)}` : f(x.data.date);
  };
  const artists = (x) => (Array.isArray(x.data?.artists) ? x.data.artists : String(x.data?.artists || '').split('\n')).map((a) => a.trim()).filter(Boolean);
  const pics = (x) => (x.gallery || []).map((g) => (typeof g === 'string' ? { src: g } : g)).filter((g) => g.src);
  view().innerHTML = `<section class="section is-ivory"><div class="wrap">
    ${rows.length ? rows.map((x) => `<article class="exh reveal" id="${esc(x.slug)}">
      ${x.cover ? `<figure class="frame ratio-4x3"><img src="${esc(thumb(x.cover))}" alt="${esc(x.title)}" loading="lazy"></figure>` : '<div></div>'}
      <div>
        <p class="eyebrow">${esc([x.data?.type, when(x)].filter(Boolean).join(' · '))}</p>
        <h2>${esc(x.title)}</h2>
        <p class="muted">${esc([x.data?.venue, x.data?.location].filter(Boolean).join(', ') || x.summary || '')}</p>
        ${x.summary && (x.data?.venue || x.data?.location) ? `<p>${esc(x.summary)}</p>` : ''}
        ${x.body ? `<div class="prose small">${safeHTML(x.body)}</div>` : ''}
        ${artists(x).length ? `<p class="small"><strong>Participating artists:</strong> ${artists(x).map(esc).join(', ')}</p>` : ''}
        ${x.data?.history ? `<details class="mt-1"><summary>Exhibition history</summary><div class="prose small">${safeHTML(x.data.history)}</div></details>` : ''}
        ${pics(x).length ? `<div class="exh-pics mt-1">${pics(x).map((g) => `<button class="tile" data-lightbox="exh-${esc(x.slug)}" data-src="${esc(url(g.src))}" data-title="${esc(x.title)}" data-caption="${esc(g.caption || '')}"><img src="${esc(thumb(g.src))}" alt="${esc(g.caption || x.title)}" loading="lazy"></button>`).join('')}</div>` : ''}
      </div></article>`).join('') : '<p class="empty">The exhibition archive is being prepared.</p>'}
  </div></section>`;
  bindLightbox(view());
}

/* ------------------------------------------------------- publications --- */
async function publications() {
  const rows = await listEntries('publications');
  view().innerHTML = `<section class="section is-ivory"><div class="wrap">${rows.length ? rows.map((p) => `
    <article class="pub reveal" id="${esc(p.slug)}">
      ${p.cover ? `<figure class="frame ratio-3x4"><img src="${esc(thumb(p.cover))}" alt="" loading="lazy"></figure>` : '<div></div>'}
      <div>
        <p class="eyebrow">${esc(p.category || 'Publication')} · ${esc(p.data?.year || '')}</p>
        <h2>${esc(p.title)}</h2>${p.subtitle ? `<p class="lede">${esc(p.subtitle)}</p>` : ''}
        <p>${esc(p.summary || '')}</p>
        ${p.body ? `<div class="prose">${safeHTML(p.body)}</div>` : ''}
        <dl class="specs mt-2">${p.data?.publisher ? `<dt>Publisher</dt><dd>${esc(p.data.publisher)}</dd>` : ''}${p.data?.isbn ? `<dt>ISBN</dt><dd>${esc(p.data.isbn)}</dd>` : ''}</dl>
        <p class="mt-2">${p.data?.file ? `<a class="btn small" href="${esc(url(p.data.file))}" target="_blank" rel="noopener">Read / download</a>` : '<span class="muted small">Digital edition forthcoming.</span>'}</p>
      </div>
    </article>`).join('') : '<p class="empty">Forthcoming.</p>'}</div></section>`;
}

/* ---------------------------------------------------------------- faq --- */
async function faq() {
  const rows = await listEntries('faqs');
  const groups = [...new Set(rows.map((r) => r.category || 'General'))];
  view().innerHTML = `<section class="section is-ivory"><div class="wrap wrap-narrow">
    ${groups.map((g) => `<h2 class="faq-group">${esc(g)}</h2>${rows.filter((r) => (r.category || 'General') === g).map((r) => `
      <details class="faq reveal"><summary>${esc(r.title)}<span class="plus" aria-hidden="true"></span></summary><div class="prose">${safeHTML(r.body)}</div></details>`).join('')}`).join('')}
    <p class="mt-3">${arrowLink('contact.html', 'Ask another question')}</p>
  </div></section>`;
}

/* ------------------------------------------------------------ privacy --- */
const PRIVACY_DEFAULT = `
<h2>Who we are</h2><p>CRDC operates this website. Contact details are on the <a href="contact.html">contact page</a>.</p>
<h2>What we collect</h2><p>Only what is needed to answer you and provide services: your name, email, phone (optional), the details you write in forms, files you upload, bookings, orders and payment records. We record anonymous page views without cookies to understand which pages are useful.</p>
<h2>Payments</h2><p>Payments are processed by Razorpay. CRDC never sees or stores your card, UPI or bank details; we store only the payment reference and status returned by Razorpay, and every payment is verified on our server before a booking or order is confirmed.</p>
<h2>Accounts and security</h2><p>Passwords are handled by our authentication provider and stored only as secure hashes. Uploaded files are private and visible only to you and authorised CRDC staff.</p>
<h2>Bookings, cancellations and refunds</h2><p>Consultations can be rescheduled or cancelled from your account within the notice periods shown at booking. Eligible refunds are returned to the original payment method; banks usually take 5–7 working days. Commissions and custom materials follow the terms in the written quotation, including any non-refundable deposit.</p>
<h2 id="terms">Consultancy and teaching: approval and completion</h2><p>The same process applies to consultations and to classes (Hobby Classes, Teaching for Kids, Teaching for School Students):</p>
<ol><li>After payment, your booking shows <em>Payment received – awaiting administrative approval</em>. An invoice (PDF) and a booking confirmation are emailed to your registered address.</li>
<li>CRDC approves or declines the booking and tells you by email. A booking that is not approved is refunded in full to the original payment method.</li>
<li>CRDC assigns the artist, consultant or teacher, who is shown in your account.</li>
<li>After the session the teacher confirms that it was completed. We then ask you to confirm that it took place, or to tell us about a problem, which CRDC will look into.</li>
<li>If you do not answer within 30 days of that request (or the period CRDC sets and shows at booking), the session is marked as completed automatically.</li></ol>
<p>In-person sessions are held only in the cities CRDC lists at booking, for the services available there. We keep a record of the booking, the payment, the assigned teacher and the dates of approval, the teacher’s confirmation, your confirmation or the automatic completion.</p>
<h2>Artworks</h2><p>Each original artwork is accompanied by a certificate of authenticity. Shipping, insurance and delivery timelines are confirmed with every order.</p>
<h2>Your rights</h2><p>You may ask to see, correct or delete your personal data by writing to us. Accounting records of payments must be kept as required by law.</p>
<h2>Changes</h2><p>We will publish any change to these terms on this page.</p>`;

async function privacy() {
  const p = await getSetting('page:privacy');
  view().innerHTML = `<section class="section is-ivory"><div class="wrap wrap-narrow prose">${safeHTML(p.body || PRIVACY_DEFAULT)}
    ${p.updated ? `<p class="small muted">Last updated ${esc(fmtDate(p.updated))}</p>` : ''}</div></section>`;
}

const PAGES = { about, 'founding-story': story, founder, timeline, exhibitions, publications, faq, privacy };
export async function render(page) {
  await PAGES[page]();
  reveal();
}
