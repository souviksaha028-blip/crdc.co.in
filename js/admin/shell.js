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
  ['admin-activity', 'activity.html', 'Activity log', 'admin'],
  ['admin-content', 'content.html', 'Content & posts', 'content'],
  ['admin-journal', 'journal.html', 'Daily Journal', 'journal'],
  ['admin-research', 'research.html', 'Research', 'research'],
  ['admin-bookings', 'bookings.html', 'Bookings', 'bookings'],
  ['admin-custom-booking', 'custom-booking.html', 'Custom booking', 'bookings', 'admin-bookings'],   // opened from Bookings; not in the menu
  ['admin-calendar', 'calendar.html', 'Booking Availability', 'calendar'],
  ['admin-consultants', 'consultants.html', 'Consultants', 'consultants'],
  ['admin-requests', 'requests.html', 'Requests & quotes', 'requests'],
  ['admin-artworks', 'artworks.html', 'Artwork Management', 'artworks'],
  ['admin-collaborators', 'collaborators.html', 'Collaboration Management', 'collaborators'],
  ['admin-students', 'students.html', 'Student Community', 'students'],
  ['admin-orders', 'orders.html', 'Orders', 'orders'],
  ['admin-bills', 'bills.html', 'GST & Invoice', 'billing'],
  ['admin-pricing', 'pricing.html', 'Consultancy & Teaching', 'pricing'],
  ['admin-courses', 'courses.html', 'Courses', 'courses'],
  ['admin-media', 'media.html', 'Media Library', 'media'],
  ['admin-design', 'design.html', 'Homepage Design Studio', 'design'],
  ['admin-customers', 'customers.html', 'Customers', 'customers'],
  ['admin-settings', 'settings.html', 'Settings', 'settings'],
  ['admin-account', 'account.html', 'My account', 'account'],
];
const MODULE = {
  'admin-dashboard': './dashboard.js', 'admin-content': './content.js', 'admin-research': './content.js', 'admin-bookings': './bookings.js',
  'admin-calendar': './calendar.js', 'admin-requests': './requests.js', 'admin-artworks': './artworks.js', 'admin-orders': './orders.js',
  'admin-pricing': './pricing.js', 'admin-courses': './courses.js', 'admin-customers': './customers.js', 'admin-settings': './settings.js',
  'admin-account': './account.js', 'admin-approvals': './approvals.js', 'admin-activity': './activity.js',
  'admin-journal': './journal.js', 'admin-media': './media.js', 'admin-custom-booking': './custombooking.js',
  'admin-collaborators': './collaborators.js', 'admin-students': './students.js', 'admin-bills': './bills.js',
  'admin-design': './design.js', 'admin-consultants': './consultants.js',
};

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

/** May this person open a section? */
export function canOpen(cat) {
  if (!cat) return true;
  if (cat === 'account') return !ctx.isAdmin();   // the administrator uses Settings → My password & Face ID
  if (cat === 'admin') return ctx.isAdmin();   // approvals and the activity log
  if (cat === 'settings') return ctx.isAdmin() || [...ctx.perms].some((p) => p.startsWith('web_'));
  return ctx.any(cat);
}

function frame(page, title, inner) {
  const items = NAV.filter(([, , , cat, under]) => !under && canOpen(cat));
  const here = NAV.find(([p]) => p === page)?.[4] || page;
  const who = ctx.isAdmin() ? 'Administrator' : [ctx.access?.designation, ctx.access?.staff_type === 'collaborator' ? 'Collaborator' : 'Employee'].filter(Boolean).join(' · ');
  document.querySelector('[data-view]').innerHTML = `
    <div class="admin">
      <aside class="admin-side is-dark">
        <a class="admin-brand" href="${url('admin/dashboard.html')}"><img src="${url('assets/logo/crdc-wordmark-ivory.svg')}" alt="CRDC"><span>Administration</span></a>
        <nav>${items.map(([p, h, l]) => `<a href="${url('admin/' + h)}" ${p === here ? 'aria-current="page"' : ''}>${esc(l)}${p === 'admin-approvals' ? ' <span class="nav-count" data-pending hidden></span>' : ''}</a>`).join('')}</nav>
        <div class="admin-me"><span>${esc(ctx.profile?.full_name || ctx.profile?.email || '')}</span><small>${esc(who || ctx.profile?.role || '')}</small>
          <a href="${url('index.html')}" target="_blank">View site ↗</a><button class="link" data-signout>Sign out</button></div>
      </aside>
      <section class="admin-body-main"><header class="admin-top"><h1 data-admin-title>${esc(title)}</h1><div class="flex" data-admin-actions></div></header>
        <div data-admin-error></div><div data-admin>${inner}</div></section>
    </div>`;
  $('[data-signout]')?.addEventListener('click', () => signOut());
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
    // Signed in with the initial password the administrator set: choose their own first.
    if (access.password_change_required && page !== 'admin-account') { location.replace(url('admin/account.html') + '?first=1'); return; }
    const need = NAV.find(([p]) => p === page)?.[3];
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
  } catch (err) { showError(err, $('[data-admin-error]') || document.querySelector('[data-page-error]')); }
}
export { icon };
