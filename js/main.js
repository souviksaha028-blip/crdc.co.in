// FILE #502 · Starts every page; decides which code file a page loads · see docs/FILE-MAP.md
/* ==========================================================================
   CRDC — Entry point
   Renders the shared layout, then loads only the module the page needs
   (chosen by <body data-page="...">).
   ========================================================================== */
import { renderLayout, reveal, bindLightbox, showError, fixPageLinks } from './components.js';
import { trackView } from './database.js';
import { compared } from './compareframe.js';
import './fileopen.js';

const MODULES = {
  home: './pages/home.js',
  about: './pages/institution.js', 'founding-story': './pages/institution.js', founder: './pages/institution.js',
  timeline: './pages/institution.js', exhibitions: './pages/institution.js', publications: './pages/institution.js',
  faq: './pages/institution.js', privacy: './pages/institution.js', contact: './pages/forms.js', collaborations: './pages/forms.js', fellowship: './pages/forms.js',
  commissions: './pages/forms.js', materials: './pages/forms.js', conservation: './pages/forms.js',
  concepts: './pages/archive.js', concept: './pages/archive.js', research: './pages/archive.js', 'research-project': './pages/archive.js',
  journal: './pages/archive.js', post: './pages/archive.js', gallery: './pages/archive.js', encyclopedia: './pages/archive.js', library: './pages/archive.js', interviews: './pages/archive.js',
  consultancy: './pages/consultancy.js', service: './pages/consultancy.js', booking: './booking.js',
  artworks: './pages/shop.js', artwork: './pages/shop.js', cart: './pages/shop.js', checkout: './pages/shop.js',
  collaborators: './pages/collaborators.js', collaborator: './pages/collaborators.js',
  students: './pages/students.js', student: './pages/students.js', 'student-work': './pages/students.js', guardian: './pages/students.js',
  topic: './pages/topic.js', 'chitrankan-studio': './pages/studio.js', pay: './pages/pay.js', search: './search.js',
  education: './pages/education.js', 'client-booking': './pages/clientbooking.js', page: './pages/custompage.js',
  'customer-login': './auth.js', 'customer-register': './auth.js', 'customer-reset': './auth.js',
  'customer-dashboard': './customer.js', 'customer-bookings': './customer.js', 'customer-orders': './customer.js',
  'customer-requests': './customer.js', 'customer-studio': './customer.js', 'customer-gallery': './customer.js', 'customer-interviews': './customer.js', 'customer-jobs': './customer.js', 'customer-review': './customer.js', 'customer-messages': './customer.js', 'customer-profile': './customer.js', 'customer-collaborate': './customer.js', 'customer-invoice': './customer.js', 'customer-quotation': './customer.js',
  'admin-login': './auth.js', 'administrator-login': './auth.js', 'collaborator-login': './auth.js', 'student-login': './auth.js', 'collaborator-setup': './auth.js', 'collaborator-dashboard': './collabportal.js',
  'staff-reset': './auth.js', 'administrator-reset': './auth.js', 'collaborator-reset': './auth.js',
};

document.documentElement.classList.remove('no-js');

// Test copy at staging.crdc.co.in: keep it out of search results and label it clearly.
if (location.hostname.startsWith('staging.') || location.pathname.startsWith('/staging/')) {
  const m = document.createElement('meta');
  m.name = 'robots'; m.content = 'noindex, nofollow';
  document.head.append(m);
  const b = document.createElement('div');
  b.textContent = 'Test site';
  b.setAttribute('role', 'status');
  b.style.cssText = 'position:fixed;left:8px;bottom:8px;z-index:9999;padding:4px 10px;border-radius:4px;background:#b3261e;color:#fff;font:600 12px/1.4 system-ui,sans-serif;pointer-events:none';
  document.body.append(b);
}

// Bare page links written in content (e.g. "contact.html") are pointed at pages/<name>/ as they appear.
new MutationObserver((list) => list.forEach((m) => m.addedNodes.forEach((n) => { if (n.nodeType === 1) fixPageLinks(n.parentElement || n); })))
  .observe(document.body, { childList: true, subtree: true });

(async () => {
  const page = document.body.dataset.page;
  try {
    await renderLayout();
    if (page?.startsWith('admin-') && page !== 'admin-login') {
      (await import('./admin/shell.js')).boot(page);
    } else if (MODULES[page]) {
      const mod = await import(MODULES[page]);
      await mod.render?.(page);
    }
    // Every other public page draws its own design from the Design Studio (these four, and created pages, do it themselves).
    if (!['home', 'artworks', 'gallery', 'chitrankan-studio', 'page'].includes(page)) {
      const { designIdOf } = await import('./sitepages.js');
      const id = designIdOf(page);
      if (id) (await import('./design.js')).liveDesign(id);
    }
  } catch (err) {
    showError(err, document.querySelector('[data-page-error]'));
  }
  fixPageLinks();
  if (!compared) import('./idle.js').then((m) => m.watch()).catch(() => {});   // sign-out after inactivity (the server enforces it)
  reveal();
  bindLightbox();
  trackView();
  if (compared) compared.drawn = true;   // js/admin/compare.js waits for this
})();
