// FILE #507 · STARTER CONTENT: texts of services, artworks, research, journal… · see docs/FILE-MAP.md
/* ==========================================================================
   CRDC — Starter content
   --------------------------------------------------------------------------
   Everything here is drawn from Souvik Saha's CV, Portfolio 2026 and
   research documentation. It is used in two ways:
     1. While the database is not configured, public pages display it.
     2. Admin → Settings → "Import starter content" copies it into the
        database, after which the admin dashboard is the source of truth.
   PRICES ARE PLACEHOLDERS. Review every price in Admin → Pricing before
   accepting payments. Artworks are seeded as "Price on request".
   ========================================================================== */

const IMG = 'assets/images/';

export const SETTINGS = {
  site: {
    name: 'CRDC',
    expansion: '',                          // Official expansion of the acronym — to be provided
    descriptor: 'Art · Material Research · Conservation · Learning',
    tagline: 'Matter remembers what form forgets.',
    tagline_alt: 'Where material meets meaning.',
    email: 'contact@crdc.co.in',            // Placeholder: change in Admin → Settings
    phone: '',
    address: 'West Bengal, India',
    hours: 'Consultations by appointment',
    gstin: '',                              // Shown on invoices when set
    socials: [{ label: 'Instagram', url: '' }, { label: 'LinkedIn', url: '' }],
    founded_note: 'An artist-founded institution, continuing the dream of the late Subhas Saha.',
  },
  theme: {
    midnight: '#0d1530', ultramarine: '#26367a', ivory: '#f1ebdf', marble: '#f8f5ef',
    parchment: '#e7ddc8', gold: '#b0935a', charcoal: '#17181c',
    logo_light: 'assets/logo/crdc-wordmark-ivory.svg', logo_dark: 'assets/logo/crdc-wordmark-midnight.svg',
  },
  nav: [
    { label: 'Institution', children: [
      { label: 'About CRDC', href: 'about.html', note: 'Vision, mission, philosophy' },
      { label: 'The Founding Story', href: 'founding-story.html', note: 'A dream continued' },
      { label: 'Founder', href: 'founder.html', note: 'Souvik Saha — artist, researcher' },
      { label: 'Timeline', href: 'timeline.html', note: 'The institutional chronology' },
      { label: 'Collaborations', href: 'collaborations.html', note: 'Partner with CRDC' },
      { label: 'Contact', href: 'contact.html', note: 'Enquiries and visits' },
    ] },
    { label: 'Art', children: [
      { label: 'Artworks', href: 'artworks.html', note: 'Original works for acquisition' },
      { label: 'Gallery', href: 'gallery.html', note: 'Works, process, sketchbooks' },
      { label: 'Commissions', href: 'commissions.html', note: 'Request a commissioned work' },
      { label: 'Exhibitions', href: 'exhibitions.html', note: 'Exhibition archive' },
    ] },
    { label: 'Research', children: [
      { label: 'Material Laboratory', href: 'research.html', note: 'Projects, experiments, findings' },
      { label: 'Concepts & Philosophy', href: 'concepts.html', note: 'A philosophical archive' },
      { label: 'Material Encyclopedia', href: 'encyclopedia.html', note: 'Pigments, dyes, stone' },
      { label: 'Research Library', href: 'library.html', note: 'Papers, notes, references' },
      { label: 'Artist Interviews', href: 'interviews.html', note: 'Conversations on making' },
      { label: 'Publications', href: 'publications.html', note: 'Texts and catalogues' },
    ] },
    { label: 'Consultancy and Teaching', href: 'consultancy.html' },
    { label: 'Material Innovation Studio', children: [
      { label: 'Material Catalogue', href: 'materials.html#catalogue', note: 'Materials CRDC has developed' },
      { label: 'Request a Material', href: 'materials.html#request', note: 'Pigments & surfaces made to order' },
    ] },
    { label: 'Daily Journal', href: 'journal.html' },
    { label: 'Learn', children: [
      { label: 'Education & Workshops', href: 'education.html', note: 'Classes and programmes' },
      { label: 'Research Fellowship', href: 'fellowship.html', note: 'Open research submissions' },
      { label: 'FAQs', href: 'faq.html', note: 'Practical answers' },
    ] },
  ],
  footer: {
    dedication: 'In memory of Subhas Saha, whose dream this institution continues.',
    note: 'CRDC is an artist-founded institution for visual art, material research, conservation and learning.',
  },

  'page:home': {
    hero_title: 'Matter remembers what form forgets.',
    hero_text: 'CRDC is an artist-founded institution where painting, marble, pigment and conservation meet research — a studio, a laboratory and an archive in one.',
    hero_images: [IMG + 'process/relief-closeup-erosion.jpg', IMG + 'process/marble-closeup-strata.jpg', IMG + 'works/strata-of-becoming.jpg', IMG + 'process/marble-closeup-bloom.jpg', IMG + 'process/relief-closeup-horizontal.jpg'],
    hero_captions: ['Marble relief, detail — eroded surface', 'Layered marble, close study', 'Strata of Becoming, 2024', 'Pigment bloom in stone, detail', 'Marble relief, detail — buried architecture'],
    intro_title: 'An institution built around the life of materials.',
    intro_text: 'CRDC brings together artistic production, material science, conservation and education. We study how pigment enters stone, how surfaces age, how light is absorbed and returned — and we make works, tools and knowledge from what we learn.',
    pillars: [
      { title: 'Art', text: 'Painting, drawing, sculpture and marble works made through long material processes.' },
      { title: 'Research', text: 'A material laboratory for pigments, dyes, stone, ageing and the physics of colour.' },
      { title: 'Conservation', text: 'Condition assessment, surface study and restoration planning for artworks.' },
      { title: 'Learning', text: 'Consultancy, workshops and fellowships for artists, students and institutions.' },
    ],
    vision_quote: 'A dream does not end with the dreamer. It waits for someone to give it form.',
    philosophy_title: 'Eight questions we keep returning to.',
    lab_title: 'Colour is what a surface refuses.',
    lab_text: 'Our research begins with a painter’s dissatisfaction: the colours we see are the light a surface returns, not the light it keeps. Through rotating Newton discs, pigment-stained marble and controlled decay, the laboratory studies what material absorbs, what it reflects and what it remembers.',
    commission_title: 'A work made for a place, a person, a memory.',
    commission_text: 'Portraits, paintings, marble reliefs, sculpture and installation — each commission begins with a conversation and is priced only after the project is understood.',
    collab_title: 'Research is never a solitary material.',
    collab_text: 'We invite artists, scientists, conservators, architects, universities and museums to research, exhibit and publish with CRDC.',
    collabworks_title: 'Work by the artists who make CRDC with us.',
    collabworks_text: 'Artworks by CRDC’s collaborators, shown with their permission.',
    students_title: 'Young artists, working alongside CRDC.',
    students_text: 'Work by students in the CRDC community, newest first. Each work is reviewed before it appears here.',
    working_title: 'Research in progress.',
    working_text: 'Projects under way in the studio and the laboratory. Findings are shared as they are verified.',
    papers_title: 'Just published.',
    papers_text: 'The latest research papers from CRDC, free to read.',
  },

  'page:about': {
    intro: 'CRDC is an artist-founded institution dedicated to visual art, material research, conservation and education. It exists to make serious work with materials — and to share what that work teaches.',
    history: '<p>CRDC grew out of a family dream and a studio practice. The dream belonged to the late Subhas Saha, who hoped to build an organisation that would contribute something meaningful to society. The practice belongs to his son, the artist and researcher Souvik Saha, whose years at Sir J.J. School of Art in Mumbai — first as a student of painting, then as a teaching fellow researching surface pigments and dyes — gave that dream its direction.</p><p>The institution takes its name from that history. The letters CRDC carry a connection to Chitrankan, the childhood art school where Souvik first learned to draw under his teacher Amit Dey.</p>',
    vision: 'To become an international institution where art, material science and conservation are practised together — a place where the knowledge held in materials is studied, preserved and turned into new work.',
    mission: '<ul><li>Produce original artworks through rigorous material research.</li><li>Investigate natural and mineral pigments, dyes, stone surfaces and ageing.</li><li>Offer expert consultancy in painting, drawing, sculpture, materials and conservation.</li><li>Educate artists and students through workshops, classes and fellowships.</li><li>Publish research openly, including work in progress.</li><li>Collaborate with institutions, scientists and communities.</li></ul>',
    philosophy: 'We treat decay as transformation rather than loss, colour as a relationship between light and matter, and the artwork as a record of time. Material is not a passive carrier of images; it remembers pressure, atmosphere and touch. Our work is to listen to it carefully — and to make that listening visible.',
    objectives: '<ol><li>Establish a material research laboratory with documented, repeatable methods.</li><li>Build a public archive: journal, encyclopedia, research library and exhibition record.</li><li>Develop custom pigments, dyes and surface treatments for artists.</li><li>Provide conservation consultancy for private and institutional collections.</li><li>Create education programmes and a research fellowship.</li></ol>',
    development: 'CRDC begins as a studio, laboratory and digital institution. Its first phase builds the research archive, consultancy practice and artwork programme online; later phases plan a physical gallery, conservation studio and teaching space.',
    future: '<ul><li>A physical gallery and reading room.</li><li>A conservation and material-testing studio.</li><li>Annual research fellowship and publication series.</li><li>Residencies and exchange with art schools and universities.</li><li>A membership programme for patrons, artists and researchers.</li></ul>',
  },

  'page:story': {
    title: 'A dream, continued.',
    lede: 'Every institution begins somewhere smaller than itself. CRDC began as a hope held by one man, for something that would outlast him.',
    chapters: [
      { heading: 'The dreamer', body: '<p>Subhas Saha wanted to build something. Not a business for its own sake, but an organisation that could achieve something significant and give something meaningful back to society. He carried that hope through an ordinary, hard-working life in rural West Bengal, alongside his wife, Namita Saha, while the family made do with what they had.</p>' },
      { heading: 'The first lessons', body: '<p>Their son Souvik learned to draw as a child at Chitrankan, a local art school, under his teacher Amit Dey. Those early lessons — patience, observation, the discipline of looking — are the oldest layer of everything CRDC now does. The institution’s name keeps that connection: the letters CRDC are tied to Chitrankan, where it all started.</p>' },
      { heading: 'Learning the hard way', body: '<p>The family’s means were modest. Namita Saha ran a small grocery shop in the village; Souvik paid for his education by working as a home tutor. In 2017 he ranked first in India in the MH-AAC-CET entrance examination and went to Mumbai to study painting at Sir J.J. School of Art.</p>' },
      { heading: 'A loss, and a pause', body: '<p>During those years Subhas Saha passed away. With his death, and with the disruption of COVID-19, Souvik’s studies paused for two years. The dream his father had spoken of did not disappear; it waited.</p>' },
      { heading: 'Returning with a direction', body: '<p>Souvik completed his Bachelor of Fine Arts in Painting with First Division, and returned to Sir J.J. School of Art through a teaching fellowship, researching surface pigments and dyes, the long-term behaviour of colour in stone, and the relationship between light, shadow and perception.</p>' },
      { heading: 'CRDC', body: '<p>CRDC is where those threads meet: a father’s wish to contribute something lasting, a mother’s quiet sustaining work, a teacher’s first lessons, and an artist’s research into what materials remember. It is built to be useful — to artists, students, collectors and institutions — and to be permanent.</p>' },
    ],
    closing: 'This page will always remain part of CRDC. Whatever the institution becomes, it began here.',
    people: [
      { name: 'Late Subhas Saha', role: 'Father · the dream' },
      { name: 'Namita Saha', role: 'Mother · the foundation' },
      { name: 'Amit Dey', role: 'First teacher · Chitrankan' },
      { name: 'Souvik Saha', role: 'Founder · artist & researcher' },
    ],
  },

  'page:founder': {
    name: 'Souvik Saha',
    role: 'Artist, Researcher and Founder',
    portrait: '',
    statement: 'My practice follows decay, transformation and material reaction as active states rather than endings. Through deconstruction and reconstruction, I observe how matter records pressure, atmosphere and time. Natural processes become partners to controlled artistic processes: pigments migrate, surfaces erode, marble yields layer by layer. Impermanence is not absence, but a condition in which memory, destruction and creation continuously exchange form.',
    biography: '<p>Souvik Saha (b. 1998, Memari, West Bengal, India) is an artist whose practice explores marble, pigment chemistry, light absorption, shadow and material transformation. He spent his early life in rural Bengal before relocating to Mumbai to study at the Sir J.J. School of Art, where he completed a Bachelor of Fine Arts in Painting.</p><p>He is the son of Namita Saha and the late Subhas Saha. Coming from a modest background, Saha supported his education by working as a home tutor while his mother ran a small grocery shop in their village. After graduating, he undertook a fellowship at Sir J.J. School of Art, Mumbai, working as an assistant professor while conducting research into surface pigments, dyes, long-term colour behaviour in stone, and the metaphysical relationships between light, shadow and perception.</p><p>His ongoing research combines chemical processes, optical theory and sculptural intervention, examining deconstruction, accelerated ageing and the instability between appearance and physical reality through self-developed colouring systems and experimental etching methods.</p>',
    research_profile: 'Surface pigments and dyes; marble staining systems and colour penetration in stone; long-term colour behaviour and accelerated ageing; experimental etching and deconstruction of marble; absorbed versus reflected colour; light and shadow as relationships between past and present.',
    interests: ['Painting and drawing', 'Sculpture and installation', 'Marble experimentation', 'Natural pigments and dyes', 'Surface treatment and material research', 'Artwork restoration and conservation', 'Experimental material development', 'Artistic education', 'Visual perception', 'Interdisciplinary research'],
    experience: [
      { years: '2024–', title: 'Assistant Professor (Fellowship) & Researcher — Surface Pigments and Dye', place: 'Sir J.J. School of Art, Mumbai', text: 'Material-based research on pigment chemistry, marble staining systems, long-term colour behaviour in stone and light–shadow interactions. Assisted teaching in studio courses and supervised experimental surface processes.' },
      { years: 'Ongoing', title: 'Independent Artist & Material Researcher', place: 'India', text: 'Self-initiated projects investigating marble etching, deconstruction, light absorption, colour inversion systems and accelerated ageing through chemical and optical experimentation.' },
      { years: 'Freelance', title: 'Artwork Restorer', place: 'India', text: 'Conservation and surface repair of artworks and architectural elements; technical knowledge of ageing, pigment stability and material preservation.' },
      { years: '—', title: 'Travel Guide and Trekking Guide', place: 'India', text: 'Cultural, heritage and nature-based tours; organised trekking groups with strong logistical planning and environmental knowledge.' },
      { years: '—', title: 'Home Tutor (part-time)', place: 'Mumbai', text: 'Tutored school students to support educational expenses while continuing studio practice.' },
    ],
    education: [
      { years: '2017–2023', title: 'Bachelor of Fine Arts (Painting) — First Division', place: 'Sir J.J. School of Art, University of Mumbai', text: 'Including a two-year break after the passing of his father and during COVID-19.' },
      { years: '2015–2016', title: 'Higher Secondary (Commerce)', place: 'Ganter B.M. High School, WBCHSE', text: '' },
      { years: '2012–2013', title: 'Secondary', place: 'Memari V.M. Institution (Unit-1), WBBSE', text: '' },
    ],
    achievements: [
      { year: '2024', title: 'Fellowship at Sir J.J. School of Art' },
      { year: '2023', title: 'Mayo Memorial Award, Sir J.J. School of Art' },
      { year: '2023', title: 'Workshop at Government School of Art, Aurangabad' },
      { year: '2020', title: 'Late Prof. Mahendrabhai Kadia Award (sponsored by Darshana & Panthini Kadia)' },
      { year: '2018', title: 'Lord Hardings Award, Sir J.J. School of Art' },
      { year: '2017', title: 'MH-AAC-CET — All-India Rank 1' },
      { year: '2012', title: 'All Bengal Teachers Association — Second Award' },
      { year: '2011', title: 'Bardhaman District First Prize, West Bengal' },
    ],
    selected_projects: ['the-marble-relief-paintings', 'decay', 'paper-mash'],
    cv_file: '',
  },
};

/* ---------------------------------------------------------------- ARTWORKS */
const work = (o) => ({ status: 'published', price_mode: 'on_request', price_paise: null, availability: 'available', coa: true, shipping_info: 'Shipped worldwide, professionally crated. Shipping is quoted after purchase enquiry.', featured: false, ...o });
export const ARTWORKS = [
  work({ slug: 'strata-of-becoming', title: 'Strata of Becoming', year: 2024, medium: 'Mixed media on marble', dimensions: '24 × 34 in', material: 'Marble, pigment', category: 'marble', series: 'The Marble — Relief Painting', images: [IMG + 'works/strata-of-becoming.jpg'], description: 'A marble panel worked layer by layer, its surface stained, etched and partly dissolved until an architectural memory surfaces through the stone.', concept: 'Decay, in essence, is not just a loss, but a form of transformation. Marble begins as a symbol of permanence; through chemicals and carving it is processed layer by layer, and solidity returns as vulnerability.', featured: true, sort: 1 }),
  work({ slug: 'towards-falls-hope', title: 'Towards falls Hope', year: 2024, medium: 'Gemstone ink on marble', dimensions: '25 × 23 in', material: 'Marble, gemstone ink', category: 'marble', series: 'The Marble — Relief Painting', images: [IMG + 'works/towards-falls-hope.jpg'], description: 'Rose and bone tones rise from an eroded marble field held within a dark stone border.', concept: 'Controlled destruction directs material responses that resemble natural breakdown.', featured: true, sort: 2 }),
  work({ slug: 'elegance-of-decking-i', title: 'Elegance of decking I', year: 2024, medium: 'Gemstone ink on marble', dimensions: '32 × 22 in', material: 'Marble, gemstone ink', category: 'marble', series: 'The Marble — Relief Painting', images: [IMG + 'works/elegance-of-decking-i.jpg'], description: 'Verdigris and turquoise settle into an eroded marble façade; columns and cornices remain as traces.', concept: 'Abandoned palace architecture appears through erosion and relief.', featured: true, sort: 3 }),
  work({ slug: 'elegance-of-decking-ii', title: 'Elegance of decking II', year: 2024, medium: 'Gemstone ink on marble', dimensions: '21 × 32 in', material: 'Marble, gemstone ink', category: 'marble', series: 'The Marble — Relief Painting', images: [IMG + 'works/elegance-of-decking-ii.jpg'], description: 'Abandoned palace architecture appears through erosion and relief. Gemstone ink settles into marble’s resilient, broken topography.', concept: 'Every removed layer proposes another form.', sort: 4 }),
  work({ slug: 'untitled-marble-framed-2024', title: 'Untitled', year: 2024, medium: 'Mixed media on marble', dimensions: '24 × 34 in', material: 'Marble, pigment, timber frame', category: 'marble', series: 'The Marble — Relief Painting', images: [IMG + 'works/untitled-framed-2024.jpg'], description: 'A deeply eroded marble relief in a timber box frame; ochre, bronze and blue-grey pigments pool in the cavities.', concept: 'Restoration and breakdown coexist.', featured: true, sort: 5 }),
  work({ slug: 'untitled-marble-2024', title: 'Untitled', year: 2024, medium: 'Mixed media on marble', dimensions: '24 × 34 in', material: 'Marble, pigment', category: 'marble', series: 'The Marble — Relief Painting', images: [IMG + 'works/untitled-2024.jpg'], description: 'A vertical marble field where veins of pigment open like a cave of light inside darkened stone.', concept: 'Damage as rebirth.', sort: 6 }),
  work({ slug: 'recreation', title: 'Recreation', year: 2024, medium: 'Mixed media on marble', dimensions: 'Dimensions on request', material: 'Marble, mixed media', category: 'experimental', series: 'The Marble — Catalogue', images: [IMG + 'works/recreation.jpg'], description: 'A marble fragment carrying inscribed script and an embedded glass chamber — an object between archive and reconstruction.', concept: 'Every removed layer proposes another form.', sort: 7 }),
  work({ slug: 'marble-relief-framed', title: 'Marble relief (framed)', year: 2025, medium: 'Carved and stained marble', dimensions: 'Dimensions on request', material: 'Marble, pigment, timber frame', category: 'marble', series: 'The Marble', images: [IMG + 'works/marble-relief-framed.jpg', IMG + 'process/relief-closeup-horizontal.jpg', IMG + 'process/marble-closeup-bloom.jpg'], description: 'A landscape of eroded architecture in white and ochre marble, mounted in a dark timber shadow frame.', concept: 'Matter records pressure, atmosphere and time.', featured: true, sort: 8 }),
  work({ slug: 'marble-relief-vertical', title: 'Marble relief (vertical)', year: 2025, medium: 'Carved and stained marble', dimensions: 'Dimensions on request', material: 'Marble, pigment', category: 'marble', series: 'The Marble', images: [IMG + 'works/marble-relief-unframed.jpg', IMG + 'process/relief-closeup-vertical.jpg', IMG + 'process/relief-closeup-erosion.jpg'], description: 'A vertical marble relief in which umber, grey and violet stains define columns, gates and ruins.', concept: 'Pigments migrate, surfaces erode, marble yields layer by layer.', sort: 9 }),
  work({ slug: 'marble-column', title: 'Marble column', year: 2025, medium: 'Carved and stained marble on stone plinth', dimensions: 'Dimensions on request', material: 'Marble, pigment, stone', category: 'sculpture', series: 'The Marble', images: [IMG + 'works/marble-column.jpg', IMG + 'process/marble-closeup-layers.jpg', IMG + 'process/marble-closeup-strata.jpg', IMG + 'process/marble-closeup-turquoise.jpg'], description: 'A free-standing marble column etched into strata of turquoise, ochre and white — sculpture read as geological time.', concept: 'Strata of time made visible.', featured: true, sort: 10 }),
  work({ slug: 'under-the-fossil', title: 'Under the fossil', year: 2024, medium: 'Mixed media on canvas', dimensions: '24 × 18 in', material: 'Canvas, paper mash, pigment', category: 'paintings', series: 'Paper Mash', images: [IMG + 'works/under-the-fossil.jpg'], description: 'Fibres, sediment and half-buried marks shift the material language away from marble toward a softer archive of pressure and time.', concept: 'A dialogue between past and present.', sort: 11 }),
  work({ slug: 'green-after-rain', title: 'Green after rain', year: 2024, medium: 'Acrylic on canvas', dimensions: '18 × 24 in', material: 'Canvas, acrylic', category: 'paintings', series: 'Canvas', images: [IMG + 'works/green-after-rain.jpg'], description: 'Torn horizontal bands of green and rust hover over a dark field — weather recorded as layers.', concept: 'Transformation, not simple loss.', sort: 12 }),
  work({ slug: 'gram-bangla', title: 'Gram Bangla', year: 2024, medium: 'Natural pigment on banana leaf', dimensions: '12 × 18 in', material: 'Banana leaf, natural pigments', category: 'research', series: 'Decay', images: [IMG + 'works/gram-bangla.jpg'], description: '“Rural Bengal” emerges through muted greens, browns and yellows. Fragmentation, layering and a weathered surface turn landscape into a meditation on impermanence.', concept: 'Decay reveals successive stages of change shaped by atmosphere and environment.', featured: true, sort: 13 }),
  work({ slug: 'ruin', title: 'Ruin', year: 2021, medium: 'Pigment and paper mash', dimensions: '30 × 18 in', material: 'Paper mash, pigment', category: 'experimental', series: 'Archive — Earlier works', images: [IMG + 'works/ruin.jpg'], description: 'Burnt openings and pigment-darkened paper describe a ruin as both image and object.', concept: 'Material memory.', availability: 'not_for_sale', sort: 14 }),
  work({ slug: 'leaf-map-on-lal-mati', title: 'Leaf map on Lal Mati', year: 2019, medium: 'Watercolour on paper', dimensions: '36 × 52 in', material: 'Paper, watercolour, red earth tones', category: 'paintings', series: 'Archive — Earlier works', images: [IMG + 'works/leaf-map-on-lal-mati.jpg'], description: 'Layered sheets in the reds of Bengal’s lal mati (red earth) build a map that is also a leaf and a wall.', concept: 'Nature and human interpretation.', availability: 'not_for_sale', sort: 15 }),
];

export const ARTWORK_CATEGORIES = [
  { slug: 'paintings', label: 'Paintings' }, { slug: 'drawings', label: 'Drawings' }, { slug: 'sculpture', label: 'Sculptures' },
  { slug: 'marble', label: 'Marble artworks' }, { slug: 'limited', label: 'Limited editions' }, { slug: 'prints', label: 'Prints' },
  { slug: 'experimental', label: 'Experimental artworks' }, { slug: 'research', label: 'Research-based artworks' },
];

/* ------------------------------------------------------------- CONSULTANCY */
export const SERVICE_CATEGORIES = [
  { slug: 'painting', title: 'Painting Consultancy', summary: 'Technique, colour, composition and concept for painters at every stage.', image: IMG + 'works/green-after-rain-sm.jpg', sort: 1 },
  { slug: 'drawing', title: 'Drawing Consultancy', summary: 'Academic and observational drawing — anatomy, figure, perspective and beyond.', image: IMG + 'ui/thankyou-sketch-sm.jpg', sort: 2 },
  { slug: 'sculpture', title: 'Sculpture Consultancy', summary: 'Planning, marble, installation, structure and material selection.', image: IMG + 'works/marble-column-sm.jpg', sort: 3 },
  { slug: 'material-research', title: 'Material Research Consultancy', summary: 'Natural and mineral pigments, organic dyes, marble colouring and surface treatments.', image: IMG + 'process/marble-closeup-bloom-sm.jpg', sort: 4 },
  { slug: 'conservation', title: 'Conservation Consultancy', summary: 'Condition assessment, deterioration, material identification and restoration planning.', image: IMG + 'works/ruin-sm.jpg', sort: 5 },
  { slug: 'career', title: 'Art Career Consultancy', summary: 'Portfolios, art school preparation, statements, residencies and proposals.', image: IMG + 'works/gram-bangla-sm.jpg', sort: 6 },
  { slug: 'conceptual', title: 'Conceptual & Research Consultancy', summary: 'Concept development, philosophical exploration and interdisciplinary research.', image: IMG + 'works/recreation-sm.jpg', sort: 7 },
];

const svc = (category, slug, title, summary, minutes, rupees, extra = {}) => ({
  category, slug, title, summary, duration_min: minutes, price_paise: rupees * 100, pricing_type: 'fixed',
  modes: ['online', 'in_person'], deposit_percent: 100, discount_percent: 0, is_active: true, requires_approval: false,
  body: '', sort: 0, ...extra,
});
export const SERVICES = [
  svc('painting', 'painting-techniques', 'Painting Techniques', 'Layering, glazing, surface building and medium handling, tailored to your practice.', 60, 2500),
  svc('painting', 'colour-theory', 'Colour Theory', 'Hue, value, temperature, mixing and the optics of absorbed and reflected colour.', 60, 2500),
  svc('painting', 'composition', 'Composition', 'Structure, rhythm and pictorial space — a critical review of your work in progress.', 60, 2500),
  svc('painting', 'painting-material-selection', 'Material Selection for Painting', 'Supports, grounds, binders and pigments chosen for permanence and intent.', 45, 2000),
  svc('painting', 'painting-concept-development', 'Concept Development for Painters', 'Developing a body of work from an idea, a material or a question.', 90, 3500),
  svc('drawing', 'academic-drawing', 'Academic Drawing', 'Construction, proportion, tone and the discipline of looking.', 60, 2000),
  svc('drawing', 'anatomy', 'Anatomy for Artists', 'Skeletal and muscular structure for figure and portrait work.', 60, 2000),
  svc('drawing', 'figure-drawing', 'Figure Drawing', 'Gesture, mass and line from observation and reference.', 90, 3000),
  svc('drawing', 'perspective', 'Perspective', 'Linear and atmospheric perspective for drawing and painting.', 60, 2000),
  svc('drawing', 'observation', 'Observational Drawing', 'Seeing before drawing — exercises in attention and measurement.', 60, 2000),
  svc('drawing', 'advanced-drawing', 'Advanced Drawing Review', 'One-to-one critique and direction for experienced draughtspeople.', 90, 3500),
  svc('sculpture', 'sculpture-planning', 'Sculpture Planning', 'From maquette to finished piece: scale, sequence and feasibility.', 60, 3000),
  svc('sculpture', 'marble-sculpture', 'Marble Sculpture', 'Stone selection, carving strategy, etching and surface finishing.', 90, 4500),
  svc('sculpture', 'installation', 'Installation', 'Spatial concepts, materials, fabrication and installation logistics.', 90, 4500),
  svc('sculpture', 'structural-concepts', 'Structural Concepts', 'Armatures, loads, fixings and safe display for sculpture.', 60, 3000),
  svc('sculpture', 'sculpture-material-selection', 'Sculpture Material Selection', 'Choosing stone, resin, metal or composite for your work and site.', 45, 2500),
  svc('material-research', 'natural-pigments', 'Natural Pigments', 'Sourcing, processing and binding plant and earth pigments.', 60, 3000),
  svc('material-research', 'mineral-pigments', 'Mineral Pigments', 'Grinding, levigation, dispersion and permanence of mineral colour.', 60, 3000),
  svc('material-research', 'organic-dyes', 'Organic Dyes', 'Dye extraction, mordants, lightfastness and application.', 60, 3000),
  svc('material-research', 'marble-colouring', 'Marble Colouring', 'Staining systems, colour penetration and long-term behaviour in stone.', 90, 5000),
  svc('material-research', 'surface-treatments', 'Surface Treatments', 'Etching, sealing, patination and protective coatings.', 60, 3500),
  svc('material-research', 'material-compatibility', 'Material Compatibility', 'Will these materials age well together? A technical review.', 60, 3500),
  svc('conservation', 'condition-assessment', 'Artwork Condition Assessment', 'A structured examination of an artwork with a written condition note.', 90, 5000, { modes: ['in_person', 'online'], requires_approval: true }),
  svc('conservation', 'surface-deterioration', 'Surface Deterioration', 'Understanding flaking, staining, efflorescence, fading and other damage.', 60, 3500),
  svc('conservation', 'material-identification', 'Material Identification', 'Identifying media, supports and previous interventions.', 60, 3500),
  svc('conservation', 'conservation-methods', 'Conservation Methods', 'Options, risks and reversibility of conservation treatments.', 60, 3500),
  svc('conservation', 'restoration-planning', 'Restoration Planning', 'A phased plan and estimate for restoring a work or collection.', 90, 5000, { requires_approval: true }),
  svc('career', 'portfolio-development', 'Portfolio Development', 'Selecting, sequencing and presenting your work.', 60, 2000),
  svc('career', 'art-school-preparation', 'Art School Preparation', 'Entrance examinations, drawing tests and interviews.', 60, 2000),
  svc('career', 'artist-statements', 'Artist Statements', 'Writing clearly and honestly about your practice.', 60, 2000),
  svc('career', 'residency-applications', 'Residency Applications', 'Finding and applying for residencies and grants.', 60, 2500),
  svc('career', 'research-proposals', 'Research Proposals', 'Structuring an artistic research proposal.', 60, 2500),
  svc('conceptual', 'concept-development', 'Concept Development', 'Turning intuitions into a coherent artistic proposition.', 90, 3500),
  svc('conceptual', 'philosophical-exploration', 'Philosophical Exploration', 'Perception, time, matter and meaning in your work.', 90, 3500),
  svc('conceptual', 'artistic-research', 'Artistic Research', 'Methods for research through practice.', 90, 3500),
  svc('conceptual', 'interdisciplinary-projects', 'Interdisciplinary Projects', 'Bridging art with science, architecture, design or heritage.', 90, 4000, { pricing_type: 'quote' }),
].map((s, i) => ({ ...s, sort: i + 1 }));

/* ----------------------------------------------------------------- COURSES */
export const COURSES = [
  { slug: 'academic-drawing-foundation', title: 'Academic Drawing Foundation', category: 'Drawing', summary: 'Construction, proportion, tone and observation — the foundations of drawing.', fee_paise: 800000, seats: 12, mode: 'in_person', schedule: 'Dates to be announced', status: 'published', image: IMG + 'ui/thankyou-sketch.jpg' },
  { slug: 'natural-pigment-workshop', title: 'Natural Pigment Workshop', category: 'Materials', summary: 'Collect, process and bind earth and plant pigments; make your own paint.', fee_paise: 450000, seats: 10, mode: 'in_person', schedule: 'Dates to be announced', status: 'published', image: IMG + 'works/gram-bangla.jpg' },
  { slug: 'marble-and-surface', title: 'Marble and Surface: Experimental Workshop', category: 'Sculpture', summary: 'Staining, etching and layering stone, safely and deliberately.', fee_paise: 950000, seats: 8, mode: 'in_person', schedule: 'Dates to be announced', status: 'published', image: IMG + 'process/marble-closeup-turquoise.jpg' },
  { slug: 'painting-studio', title: 'Painting Studio', category: 'Painting', summary: 'A guided studio course in technique, colour and composition.', fee_paise: 900000, seats: 12, mode: 'in_person', schedule: 'Dates to be announced', status: 'published', image: IMG + 'works/green-after-rain.jpg' },
  { slug: 'conservation-awareness', title: 'Conservation Awareness', category: 'Conservation', summary: 'How artworks age, how to care for them, and when to call a conservator.', fee_paise: 300000, seats: 20, mode: 'online', schedule: 'Dates to be announced', status: 'published', image: IMG + 'works/ruin.jpg' },
  { slug: 'portfolio-development-course', title: 'Portfolio Development', category: 'Career', summary: 'Build and present a portfolio for art schools, galleries and residencies.', fee_paise: 400000, seats: 15, mode: 'online', schedule: 'Dates to be announced', status: 'published', image: IMG + 'works/towards-falls-hope.jpg' },
];

/* ------------------------------------------------------- CONTENT ENTRIES */
// One flexible table ("entries") holds journal posts, research, concepts,
// gallery items, publications, exhibitions, timeline, encyclopedia, library,
// interviews and FAQs. Field definitions live in js/admin/collections.js.
const e = (collection, o) => ({ collection, status: 'published', tags: [], data: {}, gallery: [], sort: 0, ...o });

const RESEARCH = [
  e('research', {
    slug: 'absorbed-colour-reflected-colour', title: 'Absorbed Colour, Reflected Colour', category: 'Optics & perception', sort: 1,
    cover: IMG + 'research/discs-apparatus.jpg',
    summary: 'We see the colour a surface returns, not the colour it keeps. Using modified Newton’s discs, this project tries to make visible the colour an object absorbs.',
    data: {
      stage: 'Ongoing', started: '2025',
      questions: ['What would an object look like if we saw what it absorbs rather than what it reflects?', 'Can rotating optical mixing — rather than pigment mixing — model absorption for a painter?', 'How does the absorbed colour of a surface relate to its warmth, energy and stability?'],
      background: '<p>As a painter, the colours available on the palette were never enough. Pigment blending creates tones, not wavelengths: mixing paints on a canvas cannot show what light does when a surface absorbs it. That restlessness — the sense that the real colour lives behind the surface — led to this research.</p>',
      methodology: '<p>Newton’s disc divides the spectrum into seven colours; when it rotates fast enough, they mix into white. For absorption to be visible, the light must mix <em>before</em> it reaches the eye. So one colour is removed from the disc: if an object is red because it reflects red, red is subtracted and the remaining six are rotated. The colour that appears suggests what the object absorbs rather than what it returns to vision.</p><p>Seven subtraction discs (orange-off, yellow-off, green-off, blue-off, indigo-off, violet-off, red-off) are mounted on a motor-driven rig and compared with the surfaces they correspond to. Further studies use dense optical patterns and paired paintings in complementary fields.</p>',
      materials: ['Card discs painted in seven spectral sectors', 'Motor-driven rotation rig', 'Painted and printed comparison panels', 'Daylight and controlled studio light'],
      findings: [
        { kind: 'observation', text: 'With one colour removed, each rotating disc settles into a greyed tint: removing red gives a greyish green; indigo-off gives a greyish orange; yellow-off a greyish purple; green-off a greyish red; violet-off a greyish yellow; orange-off a greyish blue; blue/sky-blue-off a greyish magenta.' },
        { kind: 'observation', text: 'White surfaces reflect most and absorb very little; black surfaces absorb nearly all visible light.' },
        { kind: 'hypothesis', text: 'The absorbed colour of a surface can be represented as the optical mixture of the spectrum minus its reflected colour — a “hidden complement” that a painter could use as a compositional layer.' },
        { kind: 'hypothesis', text: 'Black objects, absorbing all light waves, are the most energetic and hot; white objects, reflecting all, are stable, low-energy and cool. This is being explored as a metaphor and tested as a physical observation of surface temperature.' },
      ],
      results: '<p>Results so far are observational and recorded on video and photographs. No verified conclusions are claimed yet.</p>',
      future: '<p>Measure surface temperature under controlled light; compare disc tints with spectrophotometric data; translate absorbed-colour maps into paintings and marble staining.</p>',
      references: ['Isaac Newton, <em>Opticks</em> (1704).'],
      video: 'assets/videos/absorption-research.mp4', poster: 'assets/images/research/discs-spinning.jpg',
    },
    gallery: [
      { src: IMG + 'research/discs-apparatus.jpg', caption: 'The rotation rig with seven subtraction discs' },
      { src: IMG + 'research/newton-disc-subtraction.jpg', caption: 'Newton’s disc and the seven “colour-off” variations' },
      { src: IMG + 'research/discs-spinning.jpg', caption: 'Discs in rotation — optical mixing before the eye' },
      { src: IMG + 'research/optical-pattern-i.jpg', caption: 'Optical pattern study I' },
      { src: IMG + 'research/optical-pattern-ii.jpg', caption: 'Optical pattern study II' },
      { src: IMG + 'research/discs-painted.jpg', caption: 'Hand-painted disc variations' },
    ],
  }),
  e('research', {
    slug: 'colour-penetration-in-marble', title: 'Colour Penetration and the Long Life of Pigment in Stone', category: 'Marble & surface', sort: 2,
    cover: IMG + 'process/marble-closeup-turquoise.jpg',
    summary: 'How far, how evenly and how permanently can colour travel into marble? A study of staining systems, gemstone inks and the behaviour of colour in stone over time.',
    data: {
      stage: 'Ongoing', started: '2024',
      questions: ['How deeply do different colouring systems penetrate marble, and what controls that depth?', 'How does colour in stone change over time and under light?', 'Which stains remain stable when the surface is etched, carved or weathered?'],
      background: '<p>Developed through the fellowship research on surface pigments and dyes at Sir J.J. School of Art and the marble relief paintings, this project studies marble as a support that is also a body: colour does not sit on it, it enters it.</p>',
      methodology: '<p>Self-developed colouring systems, including gemstone inks, are applied to marble samples and finished works. Penetration and behaviour are recorded through sections, close-up photography and repeated observation over time.</p>',
      materials: ['White and veined marble', 'Gemstone inks', 'Natural and mineral pigments', 'Etching agents'],
      findings: [
        { kind: 'observation', text: 'Pigment settles preferentially into etched cavities and broken topography, producing tonal depth that follows the stone’s relief.' },
        { kind: 'hypothesis', text: 'Colour retained in the body of the stone will remain visible as surfaces are further eroded, making the colour itself a record of the work’s history.' },
      ],
      results: '<p>Documented in the 2024–2025 marble works. Long-term ageing data is being collected.</p>',
      future: '<p>Systematic lightfastness and weathering tests; cross-section photography; publication of a staining-system reference.</p>',
      references: [],
    },
    gallery: [
      { src: IMG + 'process/marble-closeup-turquoise.jpg', caption: 'Turquoise stain in etched marble' },
      { src: IMG + 'process/marble-closeup-strata.jpg', caption: 'Layered colour, close study' },
      { src: IMG + 'process/marble-closeup-bloom.jpg', caption: 'Pigment bloom in carved cavities' },
    ],
  }),
  e('research', {
    slug: 'controlled-decay', title: 'Controlled Decay: Etching, Deconstruction and Accelerated Ageing', category: 'Material transformation', sort: 3,
    cover: IMG + 'process/relief-closeup-erosion.jpg',
    summary: 'Marble begins as a symbol of permanence. Through chemicals and carving it is processed layer by layer, so that controlled destruction produces forms that resemble natural breakdown.',
    data: {
      stage: 'Ongoing', started: '2024',
      questions: ['Can natural decay be recreated in the studio without erasing chance?', 'What does accelerated ageing reveal about the internal structure of stone?', 'How do restoration and breakdown coexist in a single surface?'],
      background: '<p>Decay reveals successive stages of change shaped by atmosphere and environment. Every transformation is a reaction: elements are added, displaced and lost. The work documents natural reactions through controlled observation, then recreates their conditions in the laboratory.</p>',
      methodology: '<p>Experimental etching methods and carving are applied in sequence, each layer recorded photographically. Surfaces are then stained, so colour marks the history of each removal.</p>',
      materials: ['Marble', 'Etching agents', 'Carving tools', 'Pigments and stains'],
      findings: [
        { kind: 'observation', text: 'Layered etching produces terraced, contour-like edges similar to natural erosion and to topographic maps.' },
        { kind: 'hypothesis', text: 'The rhythm of removal can be read as a timeline: each layer corresponds to an interval of the process.' },
      ],
      results: '', future: '<p>Standardised test tiles for comparison; humidity and temperature-controlled ageing.</p>', references: [],
    },
    gallery: [{ src: IMG + 'process/relief-closeup-erosion.jpg', caption: 'Eroded surface, detail' }, { src: IMG + 'process/relief-closeup-horizontal.jpg', caption: 'Terraced edges after etching' }],
  }),
  e('research', {
    slug: 'light-and-shadow-past-and-present', title: 'Light and Shadow: Relationships Between Past and Present', category: 'Philosophy', sort: 4,
    cover: IMG + 'works/untitled-framed-2024.jpg',
    summary: 'Shadow as a trace of what was; light as the condition of the present. A research direction connecting optics, memory and sculptural relief.',
    data: {
      stage: 'Exploratory', started: '2024',
      questions: ['If light belongs to the present moment, does shadow belong to the past?', 'How does relief sculpture use shadow to store time?'],
      background: '<p>Relief only exists because of shadow. As light moves across a carved surface, the visible form changes — the past of the carving is re-read by the present of the light.</p>',
      methodology: '<p>Photographic studies of reliefs under changing light; writing; studio experiments with raking light and absorbent surfaces.</p>',
      materials: ['Marble reliefs', 'Directional light', 'Photography'],
      findings: [{ kind: 'hypothesis', text: 'Shadow can be treated as the visible memory of a form — the record of where light could not reach.' }],
      results: '', future: '', references: [],
    },
    gallery: [],
  }),
  e('research', {
    slug: 'natural-pigments-on-organic-supports', title: 'Natural Pigments on Organic Supports', category: 'Pigments & dyes', sort: 5,
    cover: IMG + 'works/gram-bangla.jpg',
    summary: 'Earth and plant pigments on banana leaf and paper: how organic supports change colour, texture and permanence.',
    data: {
      stage: 'Ongoing', started: '2019',
      questions: ['How do natural pigments behave on living-derived supports such as banana leaf?', 'What do the reds of Bengal’s lal mati (red earth) offer as painting material?'],
      background: '<p>From early works on lal mati to <em>Gram Bangla</em> (2024), painted with natural pigment on banana leaf, this line of research follows the materials of rural Bengal into the studio.</p>',
      methodology: '<p>Preparation of local earths and plant colours; tests of binders; long-term observation of the support as it dries, darkens and fragments.</p>',
      materials: ['Banana leaf', 'Lal mati (red earth)', 'Plant colours', 'Paper mash'],
      findings: [{ kind: 'observation', text: 'The leaf support continues to change after painting — darkening and fragmenting — so that the image ages together with its ground.' }],
      results: '', future: '', references: [],
    },
    gallery: [{ src: IMG + 'works/gram-bangla.jpg', caption: 'Gram Bangla, 2024 — natural pigment on banana leaf' }, { src: IMG + 'works/leaf-map-on-lal-mati.jpg', caption: 'Leaf map on Lal Mati, 2019' }],
  }),
];

const CONCEPTS = [
  ['perception-and-truth', 'Perception and Truth', 'What we see is a negotiation between the eye and the world.', '<p>An object’s colour is the light it refuses. Its surface is a boundary, not a fact. Much of what we call truth in painting is the record of a perception — and perception is always partial. CRDC’s work starts by admitting this partiality, and then studying it.</p>', IMG + 'research/discs-spinning.jpg'],
  ['disappearance-and-meaning', 'Disappearance and Meaning', 'Meaning often appears at the moment something begins to disappear.', '<p>Fading architecture, old scripts and worn craftsmanship carry forms of cultural memory that resist disappearance. When a surface is etched away, what remains is not less but more legible: the act of loss outlines what mattered.</p>', IMG + 'works/ruin.jpg'],
  ['light-and-shadow', 'Light and Shadow', 'Light is the present; shadow is the trace of what light could not reach.', '<p>A relief exists only because of its shadows. As light moves across carved stone, the past of the carving is re-read by the present of the light. Shadow is the visible memory of form.</p>', IMG + 'works/untitled-framed-2024.jpg'],
  ['absorption-and-reflection', 'Absorption and Reflection', 'We see what a surface returns. What does it keep?', '<p>White reflects nearly everything and holds little; black absorbs nearly everything. Between them, every surface keeps a hidden colour — the complement of what it shows. Making that hidden colour visible is one of the laboratory’s central questions.</p>', IMG + 'research/newton-disc-subtraction.jpg'],
  ['decay-and-transformation', 'Decay and Transformation', 'Decay, in essence, is not just a loss, but a form of transformation.', '<p>Every transformation is a reaction: elements are added, displaced and lost. These cycles mirror human life — experience, destruction, creation and evolution. Controlled decay in the studio lets us collaborate with these processes without erasing chance.</p>', IMG + 'process/relief-closeup-erosion.jpg'],
  ['material-memory', 'Material Memory', 'Matter remembers what form forgets.', '<p>Pigments migrate, surfaces erode, marble yields layer by layer. A material keeps a record of pressure, atmosphere and time long after the form it was given has been forgotten. The artwork becomes an archive of its own making.</p>', IMG + 'process/marble-closeup-strata.jpg'],
  ['observer-and-object', 'Observer and Object', 'Every artwork is completed by the person standing in front of it.', '<p>The same surface reads differently in morning and evening light, from near and far, to one viewer and another. The object is stable; the encounter is not. We design works and exhibitions that acknowledge the observer as a participant.</p>', IMG + 'works/marble-column.jpg'],
  ['nature-and-human-interpretation', 'Nature and Human Interpretation', 'Nature acts; we interpret. Art lives in the gap.', '<p>Natural processes become partners to controlled artistic processes. A stain spreads according to the stone, not the artist; the artist chooses when to stop it. The work is the record of that negotiation between natural law and human intention.</p>', IMG + 'works/gram-bangla.jpg'],
].map(([slug, title, subtitle, body, cover], i) => e('concepts', { slug, title, subtitle, summary: subtitle, body, cover, sort: i + 1 }));

const GALLERY = [
  ['works/strata-of-becoming.jpg', 'Strata of Becoming', 'marble', 'Mixed media on marble, 24 × 34 in, 2024'],
  ['works/towards-falls-hope.jpg', 'Towards falls Hope', 'marble', 'Gemstone ink on marble, 25 × 23 in, 2024'],
  ['works/elegance-of-decking-i.jpg', 'Elegance of decking I', 'marble', 'Gemstone ink on marble, 32 × 22 in, 2024'],
  ['works/elegance-of-decking-ii.jpg', 'Elegance of decking II', 'marble', 'Gemstone ink on marble, 21 × 32 in, 2024'],
  ['works/untitled-framed-2024.jpg', 'Untitled', 'marble', 'Mixed media on marble, 24 × 34 in, 2024'],
  ['works/untitled-2024.jpg', 'Untitled', 'marble', 'Mixed media on marble, 24 × 34 in, 2024'],
  ['works/marble-relief-framed.jpg', 'Marble relief (framed)', 'marble', 'Carved and stained marble'],
  ['works/marble-relief-unframed.jpg', 'Marble relief (vertical)', 'marble', 'Carved and stained marble'],
  ['works/marble-column.jpg', 'Marble column', 'sculpture', 'Carved and stained marble on stone plinth'],
  ['works/recreation.jpg', 'Recreation', 'installations', 'Mixed media on marble, 2024'],
  ['works/under-the-fossil.jpg', 'Under the fossil', 'paintings', 'Mixed media on canvas, 24 × 18 in, 2024'],
  ['works/green-after-rain.jpg', 'Green after rain', 'paintings', 'Acrylic on canvas, 18 × 24 in, 2024'],
  ['works/gram-bangla.jpg', 'Gram Bangla', 'paintings', 'Natural pigment on banana leaf, 12 × 18 in, 2024'],
  ['works/ruin.jpg', 'Ruin', 'experiments', 'Pigment and paper mash, 30 × 18 in, 2021'],
  ['works/leaf-map-on-lal-mati.jpg', 'Leaf map on Lal Mati', 'paintings', 'Watercolour on paper, 36 × 52 in, 2019'],
  ['process/relief-closeup-erosion.jpg', 'Eroded surface', 'process', 'Marble relief, detail'],
  ['process/relief-closeup-horizontal.jpg', 'Buried architecture', 'process', 'Marble relief, detail'],
  ['process/relief-closeup-vertical.jpg', 'Column and gate', 'process', 'Marble relief, detail'],
  ['process/marble-closeup-turquoise.jpg', 'Turquoise stain', 'experiments', 'Pigment in etched marble'],
  ['process/marble-closeup-strata.jpg', 'Strata', 'process', 'Layered marble, close study'],
  ['process/marble-closeup-bloom.jpg', 'Bloom', 'experiments', 'Pigment bloom in carved marble'],
  ['process/marble-closeup-layers.jpg', 'Layers', 'process', 'Marble column, detail'],
  ['research/discs-apparatus.jpg', 'Subtraction discs', 'research', 'Absorbed colour research rig'],
  ['research/optical-pattern-i.jpg', 'Optical pattern I', 'research', 'Absorption study'],
  ['ui/thankyou-sketch.jpg', 'Figure studies', 'sketchbooks', 'Line drawing'],
  ['ui/relief-drawing.jpg', 'Relief drawing', 'drawings', 'Drawing for a marble relief'],
].map(([src, title, category, caption], i) => e('gallery', { slug: 'g-' + (i + 1), title, category, summary: caption, cover: IMG + src, sort: i + 1 }));

const TIMELINE = [
  ['1998', 'Souvik Saha is born in Memari, West Bengal', 'Into the family of Subhas and Namita Saha.'],
  ['Childhood', 'First lessons at Chitrankan', 'Learns to draw under his teacher Amit Dey — the beginning remembered in the name CRDC.'],
  ['2011', 'Bardhaman District First Prize', 'West Bengal.'],
  ['2012', 'All Bengal Teachers Association — Second Award', ''],
  ['2015', 'First group exhibition', 'Samar Mukhopadhyay Annual Exhibition, Bardhaman Hospital, Bardhaman.'],
  ['2017', 'All-India Rank 1, MH-AAC-CET', 'Begins the Bachelor of Fine Arts in Painting at Sir J.J. School of Art, Mumbai.'],
  ['2018', 'Lord Hardings Award', 'Sir J.J. School of Art.'],
  ['2019', 'Sunrise of Chitrankan', 'Exhibition at Memari Library; Sir J.J. School of Art Annual Exhibition; Leaf map on Lal Mati.'],
  ['2020', 'Bombay Art Society, Jehangir Art Gallery', 'Late Prof. Mahendrabhai Kadia Award; Sir J.J. School of Art Annual Exhibition.'],
  ['—', 'A loss and a pause', 'After the passing of Subhas Saha, and during COVID-19, studies pause for two years.'],
  ['2023', 'BFA in Painting, First Division', 'Mayo Memorial Award; workshop and Director of Art, Maharashtra camp & exhibition at the Government College of Art, Aurangabad.'],
  ['2024', 'Fellowship at Sir J.J. School of Art', 'Assistant professor and researcher in surface pigments and dyes. The Marble relief paintings.'],
  ['2025', 'CIMA Award Show, Kolkata', 'Taj Bengal and CIMA Art Gallery.'],
  ['2026', 'CRDC', 'The institution takes form, with its research archive, consultancy and journal.'],
].map(([year, title, text], i) => e('timeline', { slug: 't-' + (i + 1), title, summary: text, data: { year }, sort: i + 1 }));

const EXHIBITIONS = [
  ['2015-02-15', 'Samar Mukhopadhyay Annual Exhibition', 'Bardhaman Hospital, Bardhaman, West Bengal'],
  ['2019-02-01', 'Sir J.J. School of Art Annual Exhibition', 'Sir J.J. School of Fine Art, Dr. D.N. Road, Fort, Mumbai'],
  ['2019-06-01', 'Sunrise of Chitrankan', 'Memari Library, Memari'],
  ['2020-02-01', 'Sir J.J. School of Art Annual Exhibition', 'Sir J.J. School of Fine Art, Mumbai'],
  ['2020-02-25', 'Bombay Art Society', 'Jehangir Art Gallery, Mumbai'],
  ['2023-02-01', 'Sir J.J. School of Art Annual Exhibition', 'Sir J.J. School of Fine Art, Mumbai'],
  ['2023-11-19', 'Director of Art, Maharashtra — Camp & Exhibition', 'Government College of Art, Chhatrapati Sambhajinagar (Aurangabad)'],
  ['2025-02-02', 'CIMA Award Show', 'Taj Bengal, Kolkata'],
  ['2025-02-02', 'CIMA Award Show', 'CIMA Art Gallery, Kolkata'],
].map(([date, title, venue], i) => e('exhibitions', { slug: 'x-' + (i + 1), title, summary: venue, data: { date, venue, type: 'Group exhibition' }, sort: i + 1 }));

const ENCYCLOPEDIA = [
  ['marble', 'Marble', 'Stone', '#ece7de', 'A metamorphic rock composed mainly of calcite or dolomite (calcium and magnesium carbonates). Its crystalline structure lets light enter a short distance before scattering back, which gives polished marble its characteristic glow. Because carbonates react with acids, marble can be etched — and is also vulnerable to acidic pollution and stains.'],
  ['lal-mati', 'Lal Mati (Red Earth)', 'Earth pigment', '#9c4a2e', 'The red lateritic soil of parts of West Bengal and eastern India. Its colour comes from iron oxides. Washed, levigated and bound, such earths make stable, lightfast reds and browns used in painting since prehistory.'],
  ['ochre', 'Ochre', 'Earth pigment', '#b5802f', 'Natural clay earth pigments coloured by iron oxides and hydroxides, ranging from yellow (goethite-rich) to red (hematite-rich). Among the most permanent pigments known.'],
  ['indigo', 'Indigo', 'Plant dye', '#2b3766', 'A blue dye obtained from Indigofera and other plants, historically central to Bengal. It is insoluble in water and must be reduced to a soluble form to dye fibres, re-oxidising to blue in air.'],
  ['lac', 'Lac Dye', 'Insect dye', '#8e2f3a', 'A red dye obtained from the resinous secretion of the lac insect, used in India for textiles, painting and cosmetics. The same secretion yields shellac.'],
  ['turmeric', 'Turmeric', 'Plant dye', '#d8a521', 'A bright yellow plant colour (curcumin). Easily available but fugitive: it fades in light and shifts colour with alkalinity, making it a useful example of impermanent colour.'],
  ['malachite', 'Malachite', 'Mineral pigment', '#3e7a5f', 'A green copper carbonate mineral ground into pigment since antiquity. Its colour depends on particle size: coarse grinding gives deeper greens.'],
  ['lapis-lazuli', 'Lapis Lazuli / Natural Ultramarine', 'Mineral pigment', '#26367a', 'A semi-precious rock whose blue mineral, lazurite, yields natural ultramarine. Extracting pure pigment requires separating lazurite from calcite and other minerals — historically one of the most valuable colours.'],
  ['lamp-black', 'Lamp Black (Kajal)', 'Carbon pigment', '#1c1c1e', 'Carbon pigment collected from the soot of burning oil or ghee. Very stable, cool-toned black, absorbing nearly all visible light.'],
  ['gum-arabic', 'Gum Arabic', 'Binder', '#d9c79c', 'A water-soluble gum from Acacia trees used to bind watercolour pigments. It controls flow and gloss and remains re-soluble in water.'],
  ['banana-leaf', 'Banana Leaf (as a support)', 'Organic support', '#6f7a3a', 'A plant support that continues to change after painting — darkening, drying and fragmenting — so that image and ground age together. Used in CRDC’s natural-pigment research.'],
  ['paper-mash', 'Paper Mash', 'Support / sculptural material', '#c8b89a', 'Pulped paper combined with binders to make a mouldable, layered material. It records pressure and texture and accepts pigment throughout its body.'],
].map(([slug, title, category, color, body], i) => e('encyclopedia', { slug, title, category, summary: body.split('. ')[0] + '.', body: '<p>' + body + '</p>', data: { color }, sort: i + 1 }));

const JOURNAL = [
  e('journal', { slug: 'crdc-opens-its-archive', title: 'CRDC opens its archive', category: 'Institutional developments', tags: ['announcement'], publish_at: '2026-12-10T09:00:00+05:30', cover: IMG + 'works/strata-of-becoming.jpg', summary: 'The CRDC website opens as a permanent archive for research, works, writing and the founding story.', body: '<p>Today CRDC opens its digital home. This journal will be its daily record — studio work, experiments, research notes, travel, memories and announcements — kept permanently as the institution’s history.</p><p>The first research projects are published in the <a href="research.html">Material Laboratory</a>, including work in progress on absorbed and reflected colour. The <a href="founding-story.html">founding story</a> explains where all of this began.</p>' }),
  e('journal', { slug: 'why-absorbed-colour', title: 'Why I started looking for absorbed colour', category: 'Research notes', tags: ['colour', 'optics'], publish_at: '2026-12-10T10:00:00+05:30', cover: IMG + 'research/discs-apparatus.jpg', summary: 'Even then, I was not satisfied with the colours I was using. My curiosity kept moving behind the surface.', body: '<p>Even then, I was not satisfied with the colours I was using. My curiosity kept moving behind the surface, and that restlessness is what led me to this research.</p><blockquote>We all know Newton’s disc, where seven colours appear, and when the disc rotates, they mix into white. But as a painter, I cannot simply mix those colours on a canvas to understand absorption — paint blending creates tones, not wavelengths.</blockquote><p>For absorption to be visible, the light itself must mix before it reaches the eye. So I remove one colour from the disc. If an object is red because it reflects red, I subtract that red and rotate the rest. The colour that appears suggests what the object absorbs rather than what it returns to vision.</p><p>The full project, with photographs and the documentation video, is in the <a href="research-project.html?slug=absorbed-colour-reflected-colour">research archive</a>.</p>' }),
];

const PUBLICATIONS = [
  e('publications', { slug: 'portfolio-2026', title: 'A Thousand Year Old Portfolio', subtitle: 'Souvik Saha — Portfolio 2026', category: 'Catalogue', cover: IMG + 'ui/marble-medallion.jpg', summary: 'Works 2019–2024: Decay, The Marble (relief painting), Paper Mash and canvas works, with statements on practice.', data: { year: '2026', publisher: 'CRDC', file: '' }, sort: 1 }),
];

const FAQS = [
  ['How do consultations work?', 'Choose a service, select online or in-person, pick an available slot and pay securely. You receive a confirmation email with your booking ID. Online sessions take place by video call; the link is sent before the session.', 'Consultancy'],
  ['Can I reschedule or cancel a booking?', 'Yes, from your account, within the window shown on your booking. Cancellations within the policy window are refunded to the original payment method. Late changes may not be eligible.', 'Consultancy'],
  ['Which payment methods are accepted?', 'Payments are processed by Razorpay and support UPI, cards, net banking and wallets. CRDC never sees or stores your card details.', 'Payments'],
  ['Do you ship artworks internationally?', 'Yes. Artworks are professionally crated and insured. Shipping is quoted for each destination, and every original artwork comes with a certificate of authenticity.', 'Artworks'],
  ['How are commissions priced?', 'Commissions are never priced automatically. After reviewing your request, CRDC sends a written quotation; a deposit secures the project and the balance is due on completion.', 'Commissions'],
  ['What times are shown when booking?', 'Times are shown in the time zone you select (your device’s zone by default). The studio operates on India Standard Time (IST).', 'Consultancy'],
  ['Can I publish research with CRDC?', 'Yes. Use the open research submission form on the Research Fellowship page; submissions are reviewed before publication.', 'Research'],
].map(([title, body, category], i) => e('faqs', { slug: 'faq-' + (i + 1), title, category, body: '<p>' + body + '</p>', sort: i + 1 }));

const LIBRARY = [
  e('library', { slug: 'opticks', title: 'Opticks', subtitle: 'Isaac Newton, 1704', category: 'Reference', summary: 'Newton’s treatise on light and colour; the source of the colour-disc experiments used in the absorption research.', data: { kind: 'Book', url: '' }, sort: 1 }),
];

export const ENTRIES = [...RESEARCH, ...CONCEPTS, ...GALLERY, ...TIMELINE, ...EXHIBITIONS, ...ENCYCLOPEDIA, ...JOURNAL, ...PUBLICATIONS, ...FAQS, ...LIBRARY];

export const GALLERY_CATEGORIES = [
  ['paintings', 'Paintings'], ['drawings', 'Drawings'], ['sculpture', 'Sculpture'], ['marble', 'Marble work'], ['installations', 'Installations'],
  ['experiments', 'Material experiments'], ['research', 'Research documentation'], ['sketchbooks', 'Sketchbooks'], ['process', 'Process photographs'],
];
