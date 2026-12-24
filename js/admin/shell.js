// FILE #701 · Admin frame: login check, left menu, permissions · see docs/FILE-MAP.md
/* ==========================================================================
   CRDC Admin — Shell
   Protects every admin page: only signed-in staff with the right permission
   see a section. This is a convenience layer; the real protection is Row
   Level Security in the database, which refuses every read and write that
   the user's role does not allow.
   ========================================================================== */
import { $, esc, url, showError, configNotice, icon } from '../components.js';
import { supabase } from '../database.js';
import { isConfigured } from '../config.js';
import { currentProfile, signOut, loginUrl } from '../session.js';

/* Each section and the permission category that opens it (see api/lib/Access.php).
   Someone sees a section only if the administrator gave them at least one action in it. */
export const NAV = [
  ['admin-dashboard', 'dashboard.html', 'Dashboard', null],
  ['admin-approvals', 'approvals.html', 'Pending approvals', 'admin'],
  ['admin-messages', 'messages.html', 'Messages', null],   // every staff member and collaborator, and the administrator
  ['admin-jobs', 'jobs.html', 'Job orders', null],   // everybody sees their own; giving needs jobs.give_…, checking jobs.check
  ['admin-work', 'work.html', 'Work history & drafts', null],   // everybody their own; the administrator everyone's, and the approved drafts
  ['admin-my-gallery', 'my-gallery.html', 'My Gallery', 'mygallery'],   // artist collaborators, when the administrator has it switched on
  ['admin-interviews', 'interviews.html', 'My interviews', 'interviews'],   // people assigned as interviewers, and the administrator
  ['admin-review', 'review.html', 'Review page', null, 'admin-jobs'],   // one submitted version, opened from a notice or a job order; not in the menu
  ['admin-activity', 'activity.html', 'Activity log', 'admin'],
  ['admin-emails', 'emails.html', 'Email log', 'admin'],
  ['admin-content', 'content.html', 'Content & posts', 'content'],
  ['admin-journal', 'journal.html', 'Daily Journal', 'journal'],
  ['admin-research', 'research.html', 'Research', 'research'],
  ['admin-classes', 'classes.html', 'My classes', 'teacher'],   // teachers and consultants linked to this account
  ['admin-bookings', 'bookings.html', 'Bookings', 'bookings'],
  ['admin-custom-booking', 'custom-booking.html', 'Custom booking', 'bookings', 'admin-bookings'],   // opened from Bookings; not in the menu
  ['admin-calendar', 'calendar.html', 'Booking Availability', 'calendar'],
  ['admin-consultants', 'consultants.html', 'Consultants', 'consultants'],
  ['admin-requests', 'requests.html', 'Requests & quotes', 'requests'],
  ['admin-paylinks', 'paylinks.html', 'Payment links', 'paylinks'],
  ['admin-artworks', 'artworks.html', 'Artwork Management', 'artworks'],
  ['admin-gallery', 'gallery.html', 'Gallery', 'gallery'],   // needs content.view (as the server)
  ['admin-collaborators', 'collaborators.html', 'Collaboration Management', 'collaborators'],
  ['admin-students', 'students.html', 'Student Community', 'students'],
  ['admin-orders', 'orders.html', 'Orders', 'orders'],
  ['admin-bills', 'bills.html', 'GST & Invoice', 'billing'],
  ['admin-accounts', 'accounts.html', 'Accounts & GST returns', 'finance'],
  ['admin-reviews', 'reviews.html', 'Reviews & ratings', 'reviews'],
  ['admin-pricing', 'pricing.html', 'Consultancy & Teaching', 'pricing'],
  ['admin-courses', 'courses.html', 'Courses', 'courses'],
  ['admin-media', 'media.html', 'Media Library', 'media'],
  ['admin-design', 'design.html', 'Design Studio (every page)', 'design'],
  ['admin-advance', 'advance.html', 'Advance (homepage pop-ups)', 'admin'],
  ['admin-fonts', 'fonts.html', 'Fonts & typography', 'fonts'],
  ['admin-structure', 'structure.html', 'Site structure', 'structure'],
  ['admin-customers', 'customers.html', 'Customers', 'customers'],
  ['admin-collab-requests', 'collab-requests.html', 'Collaboration requests', 'collaborators'],
  ['admin-gallery-access', 'gallery-access.html', 'My Gallery access', 'admin'],   // who has My Gallery and the image editor
  ['admin-people', 'people.html', 'Staff directory', 'admin'],
  ['admin-settings', 'settings.html', 'Settings', 'settings'],
  ['admin-account', 'account.html', 'My account', 'account'],
  ['admin-search', 'search.html', 'Search', null, 'admin-dashboard'],   // opened from the search box; not in the menu
];
const MODULE = {
  'admin-dashboard': './dashboard.js', 'admin-content': './content.js', 'admin-research': './content.js', 'admin-bookings': './bookings.js',
  'admin-calendar': './calendar.js', 'admin-requests': './requests.js', 'admin-artworks': './artworks.js', 'admin-orders': './orders.js',
  'admin-pricing': './pricing.js', 'admin-courses': './courses.js', 'admin-customers': './customers.js', 'admin-settings': './settings.js',
  'admin-account': './account.js', 'admin-approvals': './approvals.js', 'admin-activity': './activity.js',
  'admin-journal': './journal.js', 'admin-media': './media.js', 'admin-custom-booking': './custombooking.js',
  'admin-collaborators': './collaborators.js', 'admin-students': './students.js', 'admin-bills': './bills.js',
  'admin-design': './design.js', 'admin-fonts': './fonts.js', 'admin-consultants': './consultants.js', 'admin-structure': './structure.js',
  'admin-gallery': './gallery.js', 'admin-classes': './classes.js', 'admin-paylinks': './paylinks.js', 'admin-emails': './emails.js',
  'admin-collab-requests': './collabrequests.js', 'admin-people': './people.js', 'admin-reviews': './reviews.js',
  'admin-search': './search.js', 'admin-advance': './advance.js', 'admin-accounts': './accounts.js', 'admin-messages': './messages.js', 'admin-jobs': '../jobs.js', 'admin-work': './work.js', 'admin-review': '../workreview.js',
  'admin-interviews': '../interviews.js', 'admin-my-gallery': '../mygallery.js', 'admin-gallery-access': './galleryaccess.js',
};

/* The left menu: the four content folders (Research, Art, Institution, Learn) and any main heading the
   administrator added come from Site structure; the rest are fixed groups. A link shows only if this
   person may open the screen behind it. */
const FIXED = [
  ['', ['admin-dashboard', 'admin-messages', 'admin-jobs', 'admin-approvals', 'admin-work', 'admin-interviews', 'admin-my-gallery', 'admin-activity', 'admin-emails']],
  ['Bookings & clients', ['admin-classes', 'admin-bookings', 'admin-calendar', 'admin-consultants', 'admin-requests', 'admin-paylinks', 'admin-orders', 'admin-bills', 'admin-accounts', 'admin-customers', 'admin-reviews', 'admin-students', 'admin-collab-requests', 'admin-gallery-access']],
  ['Website', ['admin-design', 'admin-advance', 'admin-fonts', 'admin-structure', 'admin-media', 'admin-people', 'admin-settings', 'admin-account']],
];
/** Which permission category opens an admin address such as "content.html?c=faqs". */
const catOf = (href) => {
  const file = String(href || '').split(/[?#]/)[0];
  if (file === 'content.html' && /[?&]c=journal\b/.test(href)) return 'journal';
  return NAV.find(([, h]) => h === file)?.[3];
};
let structureRows = null;
async function loadStructure() {
  try {
    const { data, error } = await ctx.db.functions.invoke('structure', { body: { action: 'tree' } });
    if (!error) structureRows = data.rows || [];
  } catch { /* the fixed menu still works */ }
}
function menuHTML(page) {
  const here = NAV.find(([p]) => p === page)?.[4] || page;
  const me = location.pathname.split('/').pop() + location.search + location.hash;
  const link = (href, label, current) => `<a href="${url('admin/' + href)}" ${current ? 'aria-current="page"' : ''}>${esc(label)}${href === 'approvals.html' ? ' <span class="nav-count" data-pending hidden></span>' : href === 'interviews.html' ? ` <span class="nav-count" title="Interviews waiting for you" ${ctx.access?.interviews ? '' : 'hidden'}>${ctx.access?.interviews || 0}</span>` : href === 'people.html' ? ` <span class="nav-count" data-pw-waiting title="Password changes waiting for you" ${ctx.access?.password_requests ? '' : 'hidden'}>${ctx.access?.password_requests || 0}</span>` : href === 'messages.html' ? ` <span class="nav-count" data-messages-n title="New messages" ${ctx.access?.messages ? '' : 'hidden'}>${ctx.access?.messages || 0}</span>` : href === 'jobs.html' ? ` <span class="nav-count" title="Waiting for you" ${ctx.access?.jobs ? '' : 'hidden'}>${ctx.access?.jobs || 0}</span>` : href === 'collab-requests.html' ? ` <span class="nav-count" data-collab-n title="New collaboration requests" ${ctx.access?.collab_requests ? '' : 'hidden'}>${ctx.access?.collab_requests || 0}</span>` : ''}</a>`;
  const fixed = (ids) => ids.map((p) => NAV.find(([x]) => x === p)).filter((n) => n && canOpen(n[3])).map(([p, h, l]) => link(h, l, p === here));
  const group = (title, links, open) => (links.length ? (title ? `<details class="nav-group" ${open ? 'open' : ''}><summary><span>${esc(title)} <span class="nav-count" data-group-n title="Waiting inside" hidden></span></span></summary>${links.join('')}</details>` : links.join('')) : '');
  let used = false;
  const isHere = (href) => { const ok = !used && (me === href || (href.includes('?') ? false : me.split(/[?#]/)[0] === href && !location.search && !location.hash)); if (ok) used = true; return ok; };
  let folders = '';
  if (structureRows) {
    const rows = structureRows;
    const kids = (id) => rows.filter((r) => r.parent_id === id).sort((a, b) => a.sort - b.sort);
    const adminHref = (r) => r.admin_href || (r.kind === 'posts' ? `content.html?cat=${r.id}` : null);
    folders = rows.filter((r) => !r.parent_id).sort((a, b) => a.sort - b.sort).map((top) => {
      const links = [];
      const add = (r) => { const h = adminHref(r); if (h && canOpen(catOf(h))) links.push(link(h, r.title + (r.status === 'draft' ? ' (draft)' : ''), isHere(h))); };
      const children = kids(top.id);
      if (!children.length) { add(top); return links.join(''); }
      children.forEach((c) => { add(c); kids(c.id).forEach(add); });
      const open = links.some((l) => l.includes('aria-current'));
      return group(top.title, links, open);
    }).join('');
  }
  const groups = FIXED.map(([t, ids]) => { const l = fixed(ids); return group(t, l, l.some((x) => x.includes('aria-current'))); });
  if (!structureRows) return NAV.filter(([, , , cat, under]) => !under && canOpen(cat)).map(([p, h, l]) => link(h, l, p === here)).join('');
  return groups[0] + folders + groups.slice(1).join('');
}

/**
 * Shared context for admin modules.
 *   ctx.can('content.create')   one action          ctx.any('orders')  any action in a category
 *   ctx.isAdmin()                the administrator (everything, plus the administrator-only settings)
 * This only decides what is SHOWN. The server checks every request again and refuses anything not allowed.
 */
export const ctx = {
  db: null, profile: null, access: null, perms: new Set(),
  isAdmin: () => !!ctx.access?.is_admin,
  can: (p) => ctx.isAdmin() || ctx.perms.has(p),
  any: (cat) => ctx.isAdmin() || [...ctx.perms].some((p) => p.startsWith(cat + '.')),
};

/** Account types (api/lib/Staff.php TYPES). The Super Administrator is the 'admin' role. */
export const STAFF_TYPES = [['administrator', 'Administrator'], ['employee', 'Employee'], ['staff', 'Staff'], ['assistant', 'Assistant'], ['collaborator', 'Collaborator'], ['teacher', 'Teacher']];
export const staffTypeLabel = (t) => (STAFF_TYPES.find(([k]) => k === t) || [null, 'Employee'])[1];

/** May this person open a section? */
export function canOpen(cat) {
  if (!cat) return true;
  if (cat === 'account') return !ctx.isAdmin();   // the administrator uses Settings → My password & Face ID
  if (cat === 'admin') return ctx.isAdmin();   // approvals and the activity log
  if (cat === 'interviews') return ctx.isAdmin() || ctx.access?.interviews != null;
  if (cat === 'mygallery') return !!ctx.access?.my_gallery?.gallery;
  if (cat === 'teacher') return !!ctx.access?.is_teacher;   // the server checks the link again
  if (cat === 'settings') return ctx.isAdmin() || [...ctx.perms].some((p) => p.startsWith('web_'));
  if (cat === 'structure') return ctx.isAdmin() || ctx.can('content.categories');
  if (cat === 'gallery') return ctx.can('content.view');
  return ctx.any(cat);
}

function frame(page, title, inner) {
  const who = ctx.isAdmin() ? 'Super Administrator' : [ctx.access?.designation, staffTypeLabel(ctx.access?.staff_type)].filter(Boolean).join(' · ');
  document.querySelector('[data-view]').innerHTML = `
    <div class="admin">
      <aside class="admin-side is-dark">
        <div class="admin-bar"><a class="admin-brand" href="${url('admin/dashboard.html')}"><img src="${url('assets/logo/crdc-wordmark-ivory.svg')}" alt="CRDC"><span>Administration</span></a>
          <button type="button" class="admin-menu-btn" data-admin-menu aria-expanded="false" aria-controls="admin-menu">Menu</button></div>
        <form class="admin-search" role="search" action="${url('admin/search.html')}" method="get" data-admin-search>
          <label class="visually-hidden" for="admin-q">Search the administration</label>
          <input id="admin-q" name="q" type="search" placeholder="Search CRDC…" maxlength="100" enterkeyhint="search">
          <div class="sr-quick" data-admin-search-results hidden></div>
        </form>
        <nav id="admin-menu">${menuHTML(page)}</nav>
        <div class="admin-me"><span>${esc(ctx.profile?.full_name || ctx.profile?.email || '')}</span><small>${esc(who || ctx.profile?.role || '')}</small>
          <a href="${url('index.html')}" target="_blank">View site ↗</a><button class="link" data-signout>Sign out</button></div>
      </aside>
      <section class="admin-body-main"><header class="admin-top"><h1 data-admin-title>${esc(title)}</h1><div class="flex" data-admin-actions></div></header>
        <div data-admin-error></div><div data-admin>${inner}</div></section>
    </div>`;
  $('[data-signout]')?.addEventListener('click', () => signOut());
  syncNavGroups();
  // Search: results as you type (only what this person may see; the server checks), Enter for the full page.
  const sf = $('[data-admin-search]');
  if (sf && isConfigured()) {
    import('../search.js').then(({ quickSearch }) => quickSearch(sf.q, $('[data-admin-search-results]', sf), {
      scope: 'admin', pages: adminPages, pagesKey: 'admin_pages', pagesLabel: 'Admin screens', fullHref: (q) => url('admin/search.html') + '?q=' + encodeURIComponent(q),
    })).catch(() => {});
  }
  // Phones and tablets: the menu folds behind a "Menu" button so the page heading comes first.
  const side = $('.admin-side'); const btn = $('[data-admin-menu]');
  btn?.addEventListener('click', () => { const open = !side.classList.contains('is-menu-open'); side.classList.toggle('is-menu-open', open); btn.setAttribute('aria-expanded', String(open)); btn.textContent = open ? 'Close' : 'Menu'; });
}

/** A folded menu group shows the sum of the numbers inside it, so nothing waiting is hidden. */
export function syncNavGroups() {
  document.querySelectorAll('#admin-menu details').forEach((g) => {
    const n = [...g.querySelectorAll('a .nav-count:not([hidden])')].reduce((t, x) => t + (Number(x.textContent) || 0), 0);
    const b = g.querySelector('[data-group-n]'); if (b) { b.textContent = n || ''; b.hidden = !n; }
  });
}
/** Update one number in the menu, e.g. setNavCount('[data-collab-n]', 2). */
export function setNavCount(sel, n) { const b = $(sel); if (b) { b.textContent = n; b.hidden = !n; } syncNavGroups(); }

/* Other words people use for a screen. */
const ALSO = {
  'bills.html': 'bills invoices gst hsn sac tax', 'accounts.html': 'accounts expenses purchases gst returns gstr1 gstr2b itc income tax profit', 'paylinks.html': 'payment links pay', 'requests.html': 'commissions quotes quotations materials',
  'customers.html': 'clients newsletter', 'people.html': 'staff team employees roles', 'settings.html': 'roles permissions gst bank email',
  'calendar.html': 'availability holidays schedule hours', 'students.html': 'students student work studio', 'collaborators.html': 'artists professions',
  'design.html': 'homepage home page layout edit page design artwork gallery', 'advance.html': 'advance pop-ups popups promotions announcements', 'fonts.html': 'typography fonts', 'media.html': 'images videos library uploads', 'structure.html': 'menu navigation categories',
  'jobs.html': 'job orders tasks work duties assign', 'approvals.html': 'drafts review approve', 'activity.html': 'audit log history', 'work.html': 'drafts reference employee group history who made', 'emails.html': 'email log mail', 'collab-requests.html': 'collaboration request artist student join apply', 'pricing.html': 'services prices classes',
};

/** Admin screens in this person's menu whose name matches (the menu already leaves out what they may not open). */
export function adminPages(q) {
  const words = String(q || '').toLowerCase().split(/\s+/).filter(Boolean);
  const seen = new Set();
  const file = (h) => new URL(h).pathname.split('/').pop();
  return [...document.querySelectorAll('#admin-menu a')].map((a) => ({ title: a.textContent.replace(/\s+\d+\s*$/, '').trim(), href: a.href, sub: a.closest('details')?.querySelector('summary')?.textContent.replace(/\s+\d*\s*$/, '').trim() || 'Administration', badge: 'Screen' }))
    .filter((p) => { const hay = (p.title + ' ' + p.sub + ' ' + (ALSO[file(p.href)] || '')).toLowerCase(); if (seen.has(p.href) || !words.every((w) => hay.includes(w))) return false; seen.add(p.href); return true; });
}

export function setActions(html) { $('[data-admin-actions]').innerHTML = html; }
export const area = () => $('[data-admin]');

export async function boot(page) {
  const title = NAV.find(([p]) => p === page)?.[2] || 'Administration';
  document.title = `${title} — CRDC Admin`;
  if (!isConfigured()) {
    ctx.profile = { full_name: 'Preview', role: 'not connected' };
    ctx.perms = new Set();
    frame(page, title, `${configNotice('The administration dashboard')}
      <div class="prose mt-2"><p>When Supabase is connected (see <code>docs/SETUP.md</code>), staff sign in at <code>admin/login.html</code>. This dashboard then manages:</p>
      <ul><li>Website text, navigation, colours, logo, footer, homepage, about, founding story and founder pages</li><li>Journal, research projects, concepts, gallery, publications, exhibitions, timeline, encyclopedia, library, FAQs — with drafts and scheduled publishing</li>
      <li>Bookings, approvals, meeting links, refunds; calendar, working hours, breaks, blocked dates and holidays</li><li>Services, categories, prices, hourly rates, special prices, discounts and deposits</li>
      <li>Artworks, orders, shipping and invoices; commission and material requests with custom quotations</li><li>Courses and registrations; customers; analytics; staff roles and permissions</li></ul></div>`);
    document.querySelector('.admin-side nav').innerHTML = NAV.map(([p, h, l]) => `<a href="${url('admin/' + h)}" ${p === page ? 'aria-current="page"' : ''}>${esc(l)}</a>`).join('');
    return;
  }
  try {
    ctx.db = await supabase();
    ctx.profile = await currentProfile();
    if (!ctx.profile || ctx.profile.role === 'customer') { location.replace(loginUrl('admin')); return; }
    // What this person may do comes from the server, which also enforces it on every request.
    const { data: access, error } = await ctx.db.functions.invoke('my-access', { body: {} });
    if (error || !access?.is_staff) { await ctx.db.auth.signOut(); location.replace(loginUrl('admin')); return; }
    ctx.access = access;
    ctx.perms = new Set(access.permissions || []);
    const need = NAV.find(([p]) => p === page)?.[3];
    await loadStructure();
    frame(page, title, '<p class="muted">Loading…</p>');
    if (!canOpen(need)) {
      area().innerHTML = `<p class="notice error">You do not have access to ${esc(title)}.${ctx.isAdmin() ? '' : ' Ask the administrator to give you access in Settings → Roles & permissions.'}</p>`;
      return;
    }
    // Activity log: the administrator sees which sections each person opens.
    if (!ctx.isAdmin()) ctx.db.functions.invoke('activity', { body: { action: 'visit', page, section: need || 'dashboard' } }).catch(() => {});
    else ctx.db.functions.invoke('review', { body: { action: 'count' } }).then(({ data }) => {
      const b = document.querySelector('[data-pending]'); if (b && data?.pending) { b.textContent = data.pending; b.hidden = false; }
    }).catch(() => {});
    const mod = await import(MODULE[page]);
    await mod.render(page);
    // The approved drafts of this part of the administration, above it (js/worktrace.js).
    if (ctx.isAdmin()) import('../worktrace.js').then((m) => m.placeDrafts(page, area())).catch(() => {});
  } catch (err) { showError(err, $('[data-admin-error]') || document.querySelector('[data-page-error]')); }
}
export { icon };
