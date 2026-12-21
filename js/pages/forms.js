// FILE #607 · Contact, Collaborations, Fellowship, Commissions (+ portfolio), Materials, Conservation forms · see docs/FILE-MAP.md
/* ==========================================================================
   CRDC — Form pages
   Contact, Collaborations, Research Fellowship / Open submissions,
   Commissions and Custom Material Development.
   Every submission becomes a row in "requests" that staff evaluate in
   Admin → Requests. Commission and material prices are NEVER calculated
   automatically: staff build a quotation, the client accepts and pays it
   from their account.
   ========================================================================== */
import { $, $$, esc, url, thumb, reveal, arrowLink, safeHTML, bindLightbox } from '../components.js';
import { getSetting, listArtworks, artCover, listEntries, getCategory } from '../database.js';
import { formHTML, bindRequestForm, contactFields, collect } from '../formkit.js';

const view = () => $('[data-view]');

const processSteps = (steps) => `<ol class="process">${steps.map(([t, d], i) => `
  <li class="reveal" style="--d:${i * 0.06}s"><span class="num">${String(i + 1).padStart(2, '0')}</span><strong>${esc(t)}</strong><p>${esc(d)}</p></li>`).join('')}</ol>`;

/* ------------------------------------------------------------ contact --- */
async function contact() {
  const site = await getSetting('site');
  view().innerHTML = `<section class="section is-ivory"><div class="wrap split top">
    <div>
      <dl class="specs reveal">
        <dt>Email</dt><dd><a href="mailto:${esc(site.email)}">${esc(site.email)}</a></dd>
        ${site.phone ? `<dt>Telephone</dt><dd><a href="tel:${esc(site.phone.replace(/\s/g, ''))}">${esc(site.phone)}</a></dd>` : ''}
        <dt>Studio</dt><dd>${esc(site.address)}</dd><dt>Hours</dt><dd>${esc(site.hours)}</dd>
        ${(site.socials || []).filter((s) => s.url).map((s) => `<dt>${esc(s.label)}</dt><dd><a href="${esc(s.url)}" rel="noopener" target="_blank">${esc(s.url.replace(/^https?:\/\//, ''))}</a></dd>`).join('')}
      </dl>
      <div class="stack mt-3">
        <p>${arrowLink('booking.html', 'Book a consultation')}</p>
        <p>${arrowLink('commissions.html', 'Request a commission')}</p>
        <p>${arrowLink('collaborations.html', 'Propose a collaboration')}</p>
        <p>${arrowLink('faq.html', 'Frequently asked questions')}</p>
      </div>
    </div>
    <div data-form></div>
  </div></section>`;
  $('[data-form]').innerHTML = formHTML([
    ...contactFields(),
    { name: 'topic', label: 'Subject', type: 'select', required: true, options: ['General enquiry', 'Artwork purchase', 'Consultancy', 'Conservation', 'Education & workshops', 'Press', 'Visit the studio', 'Other'] },
    { name: 'message', label: 'Message', type: 'textarea', required: true, full: true, rows: 7, maxlength: 5000 },
  ], { submit: 'Send message' });
  bindRequestForm($('[data-form] form'), 'enquiry', (v) => ({ subject: v.topic, data: { message: v.message, topic: v.topic } }));
}

/* ----------------------------------------------------- collaborations --- */
const PARTNERS = ['Artists', 'Researchers', 'Universities', 'Museums', 'Art schools', 'Conservators', 'Architects', 'Designers', 'Material scientists', 'Cultural organisations'];
async function collaborations() {
  const home = await getSetting('page:home');
  view().innerHTML = `
    <section class="section is-ivory folio" data-folio="FOLIO 01"><div class="wrap split top">
      <div><p class="eyebrow"><span class="folio-n">01</span> Who we work with</p><h2 class="reveal">${esc(home.collab_title)}</h2></div>
      <div><p class="lede reveal">${esc(home.collab_text)}</p>
        <ul class="tag-list mt-2 reveal">${PARTNERS.map((p) => `<li>${esc(p)}</li>`).join('')}</ul></div>
    </div></section>
    <section class="section is-parchment folio" data-folio="FOLIO 02"><div class="wrap">
      <p class="eyebrow"><span class="folio-n">02</span> Forms of collaboration</p>
      ${processSteps([
        ['Joint research', 'Shared projects on pigments, stone, ageing, optics or conservation, with co-authored documentation.'],
        ['Exhibitions', 'Curated shows, research displays and travelling exhibitions with institutions and galleries.'],
        ['Teaching', 'Workshops, lectures and residencies at art schools and universities.'],
        ['Publication', 'Papers, catalogues and essays in the CRDC archive or partner journals.'],
        ['Material development', 'Custom materials and testing for architects, designers and conservators.'],
      ])}
    </div></section>
    <section class="section is-ivory folio" data-folio="FOLIO 03"><div class="wrap wrap-narrow">
      <p class="eyebrow"><span class="folio-n">03</span> Apply</p><h2>Propose a collaboration.</h2>
      <div data-form class="mt-2"></div>
    </div></section>`;
  $('[data-form]').innerHTML = formHTML([
    ...contactFields(),
    { name: 'organisation', label: 'Organisation / institution' },
    { name: 'partner_type', label: 'You are', type: 'select', required: true, options: PARTNERS },
    { name: 'collab_type', label: 'Type of collaboration', type: 'select', required: true, options: ['Joint research', 'Exhibition', 'Teaching / residency', 'Publication', 'Material development', 'Other'] },
    { name: 'website', label: 'Website or portfolio link', type: 'url', placeholder: 'https://' },
    { name: 'proposal', label: 'Your proposal', type: 'textarea', required: true, full: true, rows: 7, hint: 'Aims, scope, what you bring and what you hope CRDC will bring.' },
    { name: 'timeline', label: 'Proposed timeline' },
    { name: 'files', label: 'Supporting documents', type: 'file' },
  ], { submit: 'Submit proposal' });
  // "website" is our honeypot name; rename the URL field to avoid the clash
  const f = $('[data-form] form'); const u = $$('input[name=website]', f).find((i) => !i.classList.contains('hp')); if (u) u.name = 'link';
  bindRequestForm(f, 'collaboration', (v) => ({ subject: `${v.collab_type} — ${v.organisation || v.name}`, data: { organisation: v.organisation, partner_type: v.partner_type, collab_type: v.collab_type, link: v.link, proposal: v.proposal, timeline: v.timeline } }),
    'Thank you — your proposal has been received. We review every proposal personally and will reply by email.');
}

/* --------------------------------------------------------- fellowship --- */
async function fellowship() {
  const p = await getSetting('page:fellowship');
  view().innerHTML = `
    <section class="section is-ivory folio" data-folio="FOLIO 01"><div class="wrap split top">
      <div><p class="eyebrow"><span class="folio-n">01</span> The fellowship</p><h2 class="reveal">${esc(p.title || 'A year inside the laboratory.')}</h2></div>
      <div class="prose reveal">${p.body ? p.body : `<p>The CRDC Research Fellowship supports artists and researchers working on materials, colour, perception, conservation or the philosophy of making. Fellows work with the laboratory's methods and archive, document their work openly and publish their findings with CRDC.</p>
        <p><strong>Status:</strong> ${esc(p.status || 'The first call for applications will be announced here and in the newsletter.')}</p>`}</div>
    </div></section>
    <section class="section is-parchment folio" data-folio="FOLIO 02"><div class="wrap wrap-narrow">
      <p class="eyebrow"><span class="folio-n">02</span> Apply or submit</p>
      <div class="tabs" role="tablist">
        <button class="chip is-active" role="tab" aria-selected="true" data-tab="fellowship">Fellowship application</button>
        <button class="chip" role="tab" aria-selected="false" data-tab="submission">Open research submission</button>
      </div>
      <div data-pane="fellowship" class="mt-2"></div>
      <div data-pane="submission" class="mt-2" hidden></div>
    </div></section>`;
  $('[data-pane=fellowship]').innerHTML = formHTML([
    ...contactFields(),
    { name: 'affiliation', label: 'Current affiliation' },
    { name: 'discipline', label: 'Discipline', type: 'select', options: ['Painting', 'Sculpture', 'Conservation', 'Material science', 'Art history / theory', 'Other'] },
    { name: 'title', label: 'Proposed research title', required: true, full: true },
    { name: 'abstract', label: 'Research proposal', type: 'textarea', required: true, full: true, rows: 8, hint: 'Questions, background, methodology and expected outcomes (up to 1,000 words).' },
    { name: 'files', label: 'CV and portfolio', type: 'file' },
  ], { submit: 'Apply' });
  $('[data-pane=submission]').innerHTML = formHTML([
    ...contactFields({ phone: false }),
    { name: 'title', label: 'Title', required: true, full: true },
    { name: 'kind', label: 'Type of work', type: 'select', required: true, options: ['Research paper', 'Experiment report', 'Essay', 'Material study', 'Other'] },
    { name: 'evidence', label: 'Nature of findings', type: 'select', required: true, options: [['hypothesis', 'Hypothesis'], ['observation', 'Experimental observations'], ['conclusion', 'Verified conclusions']], hint: 'CRDC publishes hypotheses, observations and verified conclusions with distinct labels.' },
    { name: 'abstract', label: 'Abstract', type: 'textarea', required: true, full: true, rows: 6 },
    { name: 'files', label: 'Manuscript and images', type: 'file' },
  ], { submit: 'Submit research' });
  bindRequestForm($('[data-pane=fellowship] form'), 'fellowship', (v) => ({ subject: v.title, data: { affiliation: v.affiliation, discipline: v.discipline, title: v.title, abstract: v.abstract } }));
  bindRequestForm($('[data-pane=submission] form'), 'research_submission', (v) => ({ subject: v.title, data: { title: v.title, kind: v.kind, evidence: v.evidence, abstract: v.abstract } }),
    'Thank you — your submission has been received and will be reviewed before publication.');
  $$('[data-tab]').forEach((b) => b.addEventListener('click', () => {
    $$('[data-tab]').forEach((x) => { x.classList.toggle('is-active', x === b); x.setAttribute('aria-selected', String(x === b)); });
    $$('[data-pane]').forEach((p) => (p.hidden = p.dataset.pane !== b.dataset.tab));
  }));
}

/* -------------------------------------------------------- commissions --- */
const COMMISSION_TYPES = [
  ['portrait', 'Portrait', 'Painted or drawn'], ['painting', 'Painting', 'Canvas, paper, panel'], ['sculpture', 'Sculpture', 'Stone, mixed media'],
  ['marble', 'Marble artwork', 'Relief painting, stained marble'], ['installation', 'Installation', 'Site-specific'], ['personal', 'Personalised work', 'For a person or memory'],
  ['conceptual', 'Conceptual project', 'Research-led work'],
];
async function commissions() {
  const works = await listArtworks({ category: 'marble', limit: 3 });
  view().innerHTML = `
    <section class="section is-ivory folio" data-folio="FOLIO 01"><div class="wrap">
      <p class="eyebrow"><span class="folio-n">01</span> How a commission works</p>
      ${processSteps([
        ['Enquiry', 'Describe the work, its place, its size and your timeline. Share references.'],
        ['Conversation', 'We discuss the idea, materials and feasibility — online or in person.'],
        ['Quotation', 'You receive a written quotation in your account: materials, labour, research, delivery.'],
        ['Advance', 'Accept the quotation. Pay the advance using the payment details in your account, then upload the receipt. Work begins once the studio confirms it.'],
        ['Making', 'Follow the work in your account: progress updates with photos, then the drying and waiting period.'],
        ['Delivery', 'Balance payment, certificate of authenticity, packing, out for delivery and delivered.'],
      ])}
      <p class="notice mt-2"><strong>Pricing.</strong> Commissioned works are priced individually by the artist after evaluating each project. No price is calculated automatically.</p>
    </div></section>
    <section class="section is-parchment folio" data-folio="FOLIO 02"><div class="wrap split top">
      <div class="sticky">
        <p class="eyebrow"><span class="folio-n">02</span> Request a commission</p>
        <h2>Tell us about the work.</h2>
        <div class="grid grid-3 mt-2 mini-works">${works.map((w) => `<figure class="frame ratio-1"><img src="${esc(thumb(artCover(w)))}" alt="${esc(w.title)}" loading="lazy"></figure>`).join('')}</div>
      </div>
      <div data-form></div>
    </div></section>
    <section class="section is-ivory folio" id="portfolio" data-folio="FOLIO 03" hidden><div class="wrap" data-portfolio></div></section>`;
  portfolio();
  $('[data-form]').innerHTML = formHTML([
    { name: 'type', label: 'Type of work', type: 'choice', required: true, options: COMMISSION_TYPES },
    { name: 'description', label: 'Describe the work', type: 'textarea', required: true, full: true, rows: 6, hint: 'Subject, mood, intended place, any story behind it.' },
    { name: 'dimensions', label: 'Approximate dimensions', placeholder: 'e.g. 36 × 48 in' },
    { name: 'materials', label: 'Preferred materials', placeholder: 'e.g. marble, natural pigment' },
    { name: 'budget', label: 'Budget range', type: 'select', required: true, options: ['Under ₹50,000', '₹50,000 – ₹1,50,000', '₹1,50,000 – ₹5,00,000', '₹5,00,000 – ₹15,00,000', 'Above ₹15,00,000', 'Open / to discuss'] },
    { name: 'deadline', label: 'Deadline', type: 'date', min: new Date().toISOString().slice(0, 10) },
    { name: 'location', label: 'Installation / delivery location', full: true },
    { name: 'files', label: 'Reference images', type: 'file', accept: 'image/*,.pdf' },
    { type: 'heading', label: 'Your details', name: 'h' },
    ...contactFields(),
  ], { submit: 'Send commission request', note: 'You will receive a confirmation email.' });
  bindRequestForm($('[data-form] form'), 'commission', (v) => ({
    subject: `${(COMMISSION_TYPES.find((t) => t[0] === v.type) || [])[1] || 'Commission'} — ${v.name}`,
    data: { type: v.type, description: v.description, dimensions: v.dimensions, materials: v.materials, budget: v.budget, deadline: v.deadline, location: v.location },
  }), 'Thank you — your commission request has been received. We will contact you to discuss it; your quotation will appear in your account.');
}

/* Commission portfolio: completed commissions CRDC chose to publish (Admin → Content → Commission Portfolio).
   Only the finished pictures and the public description are here; the client's private record stays in Requests. */
async function portfolio() {
  const sec = $('#portfolio'); const box = $('[data-portfolio]');
  let rows = [];
  try { rows = await listEntries('commissions'); } catch { return; }
  if (!rows.length) return;
  sec.hidden = false;
  const pick = new URLSearchParams(location.search).get('p');
  const one = pick && rows.find((r) => r.slug === pick);
  const meta = (w) => [w.data?.medium, w.data?.size, w.data?.year].filter(Boolean).map(esc).join(' · ');
  if (one) {
    const pics = [one.cover, ...(one.gallery || []).map((g) => (typeof g === 'string' ? g : g.src))].filter(Boolean);
    box.innerHTML = `<p class="eyebrow"><span class="folio-n">03</span> Commission portfolio</p>
      <p class="small"><a href="?#portfolio">← All commissions</a></p>
      <h2>${esc(one.title)}</h2><p class="muted">${meta(one)}${one.data?.credit ? ` · ${esc(one.data.credit)}` : ''}</p>
      ${one.summary ? `<p class="lede">${esc(one.summary)}</p>` : ''}${one.body ? `<div class="prose">${safeHTML(one.body)}</div>` : ''}
      <div class="grid grid-3 mt-2 portfolio-pics">${pics.map((src) => `<figure class="frame"><img src="${esc(thumb(src))}" alt="${esc(one.title)}" loading="lazy"></figure>`).join('')}</div>`;
    sec.scrollIntoView();
    return;
  }
  box.innerHTML = `<p class="eyebrow"><span class="folio-n">03</span> Commission portfolio</p><h2>Works made for clients.</h2>
    <div class="grid grid-3 mt-2">${rows.map((w) => `<a class="card-link reveal" href="?p=${encodeURIComponent(w.slug)}#portfolio">
      ${w.cover ? `<figure class="frame ratio-1"><img src="${esc(thumb(w.cover))}" alt="${esc(w.title)}" loading="lazy"></figure>` : ''}
      <h3 class="h5 mt-1">${esc(w.title)}</h3><p class="small muted">${meta(w)}</p></a>`).join('')}</div>`;
  reveal?.();
}

/* -------------------------------------------- conservation & restoration --- */
const CONSERVATION_SERVICES = ['Condition assessment', 'Cleaning', 'Consolidation', 'Repair / structural treatment', 'Retouching / inpainting', 'Varnish removal or revarnishing', 'Framing and mounting', 'Storage and display advice', 'Documentation for insurance'];
async function conservation() {
  view().innerHTML = `
    <section class="section is-ivory folio" data-folio="FOLIO 01"><div class="wrap">
      <p class="eyebrow"><span class="folio-n">01</span> How a conservation request works</p>
      ${processSteps([
        ['Request', 'Describe the artwork, its condition and what worries you. Add clear photographs of the front, back and any damage.'],
        ['Assessment', 'A conservator studies the photographs and may ask for more, or arrange to see the work.'],
        ['Proposal', 'You receive a written treatment proposal and quotation in your account. Nothing is priced automatically.'],
        ['Treatment', 'Once you approve and pay the advance, the work is treated and documented, with progress updates in your account.'],
        ['Return', 'The work is returned with a treatment report and care advice.'],
      ])}
      <p class="notice mt-2"><strong>Please do not try to clean or repair the work yourself</strong> before it is assessed. Keep it away from damp, heat and direct sunlight.</p>
    </div></section>
    <section class="section is-parchment folio" data-folio="FOLIO 02"><div class="wrap">
      <p class="eyebrow"><span class="folio-n">02</span> Conservation and restoration request</p>
      <h2>Tell us about the artwork.</h2>
      <div data-form class="mt-2"></div>
    </div></section>`;
  $('[data-form]').innerHTML = formHTML([
    { name: 'artwork_type', label: 'Type of artwork', type: 'select', required: true, options: ['Painting on canvas', 'Painting on panel / board', 'Work on paper', 'Mural / wall painting', 'Sculpture — stone / marble', 'Sculpture — wood', 'Sculpture — metal', 'Textile', 'Photograph', 'Mixed media', 'Other'] },
    { name: 'title', label: 'Title or description of the work', placeholder: 'e.g. Untitled landscape, oil on canvas' },
    { name: 'artist', label: 'Artist (if known)' },
    { name: 'medium', label: 'Medium and materials', placeholder: 'e.g. oil on canvas, marble, gouache on paper' },
    { name: 'size', label: 'Size', placeholder: 'e.g. 60 × 90 cm' },
    { name: 'age', label: 'Approximate age or date', placeholder: 'e.g. about 1960' },
    { name: 'condition', label: 'Condition and damage', type: 'textarea', required: true, full: true, rows: 5, hint: 'What you see: tears, flaking paint, stains, cracks, mould, discolouration, earlier repairs…' },
    { name: 'services', label: 'What do you need?', type: 'checks', full: true, options: CONSERVATION_SERVICES.map((x) => [x, x]) },
    { name: 'location', label: 'Where is the work now?', placeholder: 'City, and whether it can travel' },
    { name: 'urgency', label: 'How urgent is it?', type: 'select', required: true, options: ['Not urgent', 'Within a few months', 'Within a few weeks', 'Urgent — the damage is getting worse'] },
    { name: 'files', label: 'Photographs of the work and the damage', type: 'file', accept: 'image/*,.pdf', required: true },
    { type: 'heading', label: 'Your details', name: 'h' },
    ...contactFields(),
  ], { submit: 'Send conservation request', note: 'You will receive a confirmation email.' });
  bindRequestForm($('[data-form] form'), 'conservation', (v) => ({
    subject: `Conservation — ${v.title || v.artwork_type} — ${v.name}`,
    data: { artwork_type: v.artwork_type, title: v.title, artist: v.artist, medium: v.medium, size: v.size, age: v.age, condition: v.condition,
      services: v.services, location: v.location, urgency: v.urgency },
  }), 'Thank you — your conservation request has been received. A conservator will look at it and contact you; the proposal will appear in your account.');
}

/* ----------------------------------------------------------- materials --- */
const MATERIAL_TYPES = [
  ['natural_pigment', 'Natural pigment', 'Earths, ochres, plant sources'], ['mineral_pigment', 'Mineral pigment', 'Ground stone and minerals'],
  ['dye', 'Organic dye', 'Lac, indigo, turmeric and others'], ['marble_colouring', 'Marble colouring', 'Stains that penetrate stone'],
  ['ground', 'Ground / gesso', 'Prepared surfaces'], ['surface_treatment', 'Surface treatment', 'Patinas, etches, finishes'], ['medium', 'Custom medium', 'Binders and varnishes'],
];
async function materials() {
  // The heading and tagline come from Admin → Site structure (the "custom-material-development" row, shown as
  // Material Innovation Studio): renaming it there renames this page without changing its address.
  getCategory('custom-material-development').then((c) => {
    if (!c) return;
    $('[data-hero-title]').textContent = c.title;
    if (c.seo_description) $('[data-hero-lede]').textContent = c.seo_description;   // the tagline: the row's menu note
    document.title = `${c.title} — CRDC`;
  }).catch(() => {});
  // The catalogue (Admin → Material Innovation Studio → Material Catalogue): published entries, in their order.
  const [rows, { materialCard }] = await Promise.all([listEntries('material_list').catch(() => []), import('./topic.js')]);
  view().innerHTML = `
    ${rows.length ? `<section class="section is-ivory" id="catalogue"><div class="wrap">
      <p class="eyebrow">Developed at CRDC</p><h2>Materials we have developed.</h2>
      <p class="lede">Pigments, colourings, grounds and surfaces developed in the CRDC laboratory, the techniques behind them, and the artists and projects they were made for.</p>
      <nav class="filters mt-1" aria-label="Materials">${rows.map((m) => `<a class="chip" href="#${esc(m.slug)}">${esc(m.title)}</a>`).join('')}</nav>
      <div class="mt-2">${rows.map((m) => materialCard(m, { enquire: true })).join('')}</div>
    </div></section>` : ''}
    <section class="section is-ivory folio" data-folio="FOLIO 01" id="process"><div class="wrap">
      <p class="eyebrow"><span class="folio-n">01</span> From request to material</p>
      ${processSteps([
        ['Specify', 'Use the form below to describe the material, surface, colour and quantity.'],
        ['Evaluate', 'The laboratory reviews feasibility and may ask questions or for samples.'],
        ['Quotation', 'Priced by materials, labour, research time, quantity, complexity and delivery.'],
        ['Approve & pay', 'Approve the quotation in your account, pay using the details provided and upload the receipt.'],
        ['Develop & test', 'The material is developed, tested and documented.'],
        ['Deliver', 'Delivered with preparation and application notes.'],
      ])}
    </div></section>
    <section class="section is-parchment folio" data-folio="FOLIO 02" id="request"><div class="wrap">
      <p class="eyebrow"><span class="folio-n">02</span> Customise</p><h2>Specify your material.</h2>
      <div class="configurator mt-2"><div data-form></div>
        <aside class="summary sticky" data-spec aria-live="polite"></aside></div>
    </div></section>`;
  $('[data-form]').innerHTML = formHTML([
    { name: 'material_type', label: 'Material type', type: 'choice', required: true, options: MATERIAL_TYPES },
    { name: 'surface', label: 'Surface', type: 'select', required: true, options: ['Canvas', 'Paper', 'Wood panel', 'Marble / stone', 'Wall / fresco', 'Textile', 'Metal', 'Other'] },
    { name: 'application', label: 'Application', type: 'select', required: true, options: ['Painting', 'Sculpture', 'Conservation / restoration', 'Architecture / interiors', 'Textile', 'Research / testing', 'Other'] },
    { name: 'colour', label: 'Target colour', type: 'color', value: '#26367a' },
    { name: 'colour_notes', label: 'Colour description', placeholder: 'e.g. warm red earth, semi-transparent' },
    { name: 'quantity', label: 'Quantity', type: 'number', min: 1, step: 'any', required: true },
    { name: 'unit', label: 'Unit', type: 'select', required: true, options: ['grams', 'kilograms', 'millilitres', 'litres', 'square feet (coverage)', 'samples'] },
    { name: 'requirements', label: 'Technical requirements', type: 'checks', options: ['Lightfast', 'Archival / acid-free', 'Non-toxic', 'Water-based', 'Oil-based', 'Weather-resistant', 'Reversible (conservation)', 'Test samples first'] },
    { name: 'technical', label: 'Other technical notes', type: 'textarea', full: true, rows: 4 },
    { name: 'files', label: 'References (photos, swatches, data sheets)', type: 'file' },
    { name: 'delivery_location', label: 'Delivery location', required: true },
    { name: 'needed_by', label: 'Needed by', type: 'date', min: new Date().toISOString().slice(0, 10) },
    { type: 'heading', label: 'Your details', name: 'h' },
    ...contactFields(),
  ], { submit: 'Request a quotation' });
  const form = $('[data-form] form');
  const spec = $('[data-spec]');
  const update = () => {
    const v = collect(form);
    const t = MATERIAL_TYPES.find((m) => m[0] === v.material_type);
    spec.innerHTML = `<p class="eyebrow">Specification</p>
      <div class="spec-chip" style="background:${esc(v.colour || '#26367a')}"></div>
      ${[['Material', t?.[1]], ['Surface', v.surface], ['Application', v.application], ['Colour', [v.colour, v.colour_notes].filter(Boolean).join(' · ')],
         ['Quantity', v.quantity ? `${v.quantity} ${v.unit || ''}` : ''], ['Requirements', (v.requirements || []).join(', ')], ['Delivery', v.delivery_location], ['Needed by', v.needed_by]]
        .map(([k, val]) => `<div class="summary-row"><span class="muted">${k}</span><span>${esc(val || '—')}</span></div>`).join('')}
      <div class="summary-row total"><span>Price</span><span>Quoted</span></div>
      <p class="small muted">Priced by the laboratory after review: materials, labour, research time, quantity, complexity and delivery. You approve the quotation before paying.</p>`;
  };
  form.addEventListener('input', update); form.addEventListener('change', update); update();
  // "Ask about <material>": note it in the request, then go to the form.
  let about = null;
  const ask = (slug) => {
    const m = rows.find((x) => x.slug === slug); if (!m || m.data?.enquiry === 'closed') return;
    about = m;
    const t = form.elements.technical; if (t && !t.value.includes(m.title)) t.value = `Enquiry about: ${m.title}\n${t.value}`.trim();
    $('#request').scrollIntoView({ behavior: 'smooth' }); update();
  };
  view().addEventListener('click', (e) => { const b = e.target.closest('[data-enquire]'); if (b) ask(b.dataset.enquire); });
  const pre = new URLSearchParams(location.search).get('material'); if (pre) ask(pre);
  if (location.hash && location.hash !== '#request') document.getElementById(location.hash.slice(1))?.scrollIntoView();
  bindLightbox();
  bindRequestForm(form, 'material', (v) => ({
    subject: `${(MATERIAL_TYPES.find((m) => m[0] === v.material_type) || [])[1] || 'Material'} — ${v.quantity} ${v.unit}`,
    data: { material_type: v.material_type, surface: v.surface, application: v.application, colour: v.colour, colour_notes: v.colour_notes, quantity: Number(v.quantity), unit: v.unit, requirements: v.requirements, technical: v.technical, delivery_location: v.delivery_location, needed_by: v.needed_by,
      ...(about && v.technical?.includes(about.title) ? { catalogue_material: about.title } : {}) },
  }), 'Thank you — your specification has been received. The laboratory will review it and send a quotation to your account.');
}

const PAGES = { contact, collaborations, fellowship, commissions, materials, conservation };
export async function render(page) {
  await PAGES[page]();
  reveal();
}
