// FILE #551 · Every public page of the website, for the Design Studio's page panel (kept in step with Design::SITE_PAGES) · see docs/FILE-MAP.md
/* ==========================================================================
   CRDC — the website's pages

   One list of the public pages, so the Design Studio can open every one of
   them. Each entry: [design id, file, name, group]. The design id names the
   page's design ('design:<id>' in site_settings); four pages keep the ids they
   had before (home, artworks, gallery, studio).

   Pages the administrator creates in the Design Studio are kept in the
   database (functions/v1/pages) and open as page.html?p=<address>; their
   design id is 'page:<address>'.

   Not listed here: the sign-in windows (they have their own Arrange mode), the
   signed-in visitor & student pages and the admin pages.
   Keep in step with Design::SITE_PAGES (api/lib/Design.php); the test suite
   checks that every folder in pages/ is in one of the lists.
   ========================================================================== */

export const GROUPS = [
  ['main', 'Main pages'],
  ['lists', 'Lists & archives'],
  ['detail', 'Detail pages (one design for every item of that kind)'],
  ['shop', 'Shop, booking & payments'],
  ['custom', 'Your pages'],
];

export const SITE_PAGES = [
  ['home', 'index.html', 'Homepage', 'main'],
  ['about', 'about.html', 'About CRDC', 'main'],
  ['founding-story', 'founding-story.html', 'Founding story', 'main'],
  ['founder', 'founder.html', 'Founder', 'main'],
  ['timeline', 'timeline.html', 'Timeline', 'main'],
  ['studio', 'chitrankan-studio.html', 'Chitrankan Studio', 'main'],
  ['education', 'education.html', 'Education', 'main'],
  ['consultancy', 'consultancy.html', 'Consultancy', 'main'],
  ['conservation', 'conservation.html', 'Conservation', 'main'],
  ['materials', 'materials.html', 'Custom Material Development', 'main'],
  ['fellowship', 'fellowship.html', 'Fellowship', 'main'],
  ['collaborations', 'collaborations.html', 'Collaborations', 'main'],
  ['commissions', 'commissions.html', 'Commissions', 'main'],
  ['contact', 'contact.html', 'Contact', 'main'],
  ['faq', 'faq.html', 'FAQs', 'main'],
  ['privacy', 'privacy.html', 'Privacy', 'main'],
  ['artworks', 'artworks.html', 'Artworks', 'lists'],
  ['gallery', 'gallery.html', 'Gallery', 'lists'],
  ['exhibitions', 'exhibitions.html', 'Exhibitions', 'lists'],
  ['publications', 'publications.html', 'Publications', 'lists'],
  ['journal', 'journal.html', 'Daily Journal', 'lists'],
  ['research', 'research.html', 'Research', 'lists'],
  ['concepts', 'concepts.html', 'Concepts', 'lists'],
  ['encyclopedia', 'encyclopedia.html', 'Encyclopedia', 'lists'],
  ['library', 'library.html', 'Library', 'lists'],
  ['interviews', 'interviews.html', 'Interviews', 'lists'],
  ['collaborators', 'collaborators.html', 'Collaborators', 'lists'],
  ['students', 'students.html', 'Student Collaboration', 'lists'],
  ['topic', 'topic.html', 'Category page (posts of one category)', 'lists'],
  ['search', 'search.html', 'Search results', 'lists'],
  ['artwork', 'artwork.html', 'One artwork', 'detail'],
  ['post', 'post.html', 'One journal post', 'detail'],
  ['concept', 'concept.html', 'One concept', 'detail'],
  ['research-project', 'research-project.html', 'One research project', 'detail'],
  ['service', 'service.html', 'One consultancy service', 'detail'],
  ['collaborator', 'collaborator.html', 'One collaborator', 'detail'],
  ['student', 'student.html', 'One student', 'detail'],
  ['student-work', 'student-work.html', 'One student work', 'detail'],
  ['guardian', 'guardian.html', 'Guardian consent', 'detail'],
  ['booking', 'booking.html', 'Book a consultation', 'shop'],
  ['client-booking', 'client-booking.html', 'Client booking link', 'shop'],
  ['cart', 'cart.html', 'Cart', 'shop'],
  ['checkout', 'checkout.html', 'Checkout', 'shop'],
  ['pay', 'pay.html', 'Payment link', 'shop'],
  ['payment-process', 'payment-process.html', 'How payment works', 'shop'],
];

/** Page folders that are not designed here (artwork-details only forwards to the artwork page). */
export const NOT_DESIGNED = ['artwork-details', 'page'];

/** The design id of a page by its body[data-page] name, or null. */
export const designIdOf = (dataPage) => (dataPage === 'home' ? 'home' : dataPage === 'chitrankan-studio' ? 'studio' : SITE_PAGES.some(([id]) => id === dataPage) ? dataPage : null);

export const isCustomId = (id) => typeof id === 'string' && /^page:[a-z0-9][a-z0-9-]{0,59}$/.test(id);
