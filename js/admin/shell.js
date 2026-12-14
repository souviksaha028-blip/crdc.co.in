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

export const NAV = [
  ['admin-dashboard', 'dashboard.html', 'Dashboard', null],
  ['admin-content', 'content.html', 'Content', 'content'],
  ['admin-research', 'research.html', 'Research', 'content'],
  ['admin-bookings', 'bookings.html', 'Bookings', 'bookings'],
  ['admin-calendar', 'calendar.html', 'Calendar', 'bookings'],
  ['admin-requests', 'requests.html', 'Requests & quotes', 'requests'],
  ['admin-artworks', 'artworks.html', 'Artworks', 'shop'],
  ['admin-orders', 'orders.html', 'Orders', 'shop'],
  ['admin-pricing', 'pricing.html', 'Services & pricing', 'pricing'],
  ['admin-courses', 'courses.html', 'Courses', 'education'],
  ['admin-customers', 'customers.html', 'Customers', 'customers'],
  ['admin-settings', 'settings.html', 'Settings', 'settings'],
];
const MODULE = {
  'admin-dashboard': './dashboard.js', 'admin-content': './content.js', 'admin-research': './content.js', 'admin-bookings': './bookings.js',
  'admin-calendar': './calendar.js', 'admin-requests': './requests.js', 'admin-artworks': './artworks.js', 'admin-orders': './orders.js',
  'admin-pricing': './pricing.js', 'admin-courses': './courses.js', 'admin-customers': './customers.js', 'admin-settings': './settings.js',
};

/** Shared context for admin modules */
export const ctx = { db: null, profile: null, perms: new Set(), levels: {}, can: (p) => ctx.perms.has(p), level: (p) => ctx.levels[p] || null, isAdmin: () => ctx.profile?.role === 'admin' };

function frame(page, title, inner) {
  const items = NAV.filter(([, , , perm]) => !perm || ctx.can(perm));
  document.querySelector('[data-view]').innerHTML = `
    <div class="admin">
      <aside class="admin-side is-dark">
        <a class="admin-brand" href="${url('admin/dashboard.html')}"><img src="${url('assets/logo/crdc-wordmark-ivory.svg')}" alt="CRDC"><span>Administration</span></a>
        <nav>${items.map(([p, h, l]) => `<a href="${url('admin/' + h)}" ${p === page ? 'aria-current="page"' : ''}>${esc(l)}</a>`).join('')}</nav>
        <div class="admin-me"><span>${esc(ctx.profile?.full_name || ctx.profile?.email || '')}</span><small>${esc(ctx.profile?.role || '')}</small>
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
    // Admins: everything. Other staff: the sections an admin picked for them, else their role's defaults.
    // Levels: 'all', or 'own' (Content only: add, edit and delete their own posts).
    if (ctx.profile.role === 'admin') {
      ctx.levels = Object.fromEntries(['content', 'bookings', 'requests', 'shop', 'pricing', 'education', 'customers', 'analytics', 'settings'].map((k) => [k, 'all']));   // administrators: everything
    } else if (ctx.profile.permissions != null) {
      ctx.levels = Object.fromEntries(String(ctx.profile.permissions).split(',').filter(Boolean).map((t) => { const [s, l] = t.split(':'); return [s, l === 'own' ? 'own' : 'all']; }));
    } else {
      const { data } = await ctx.db.from('role_permissions').select('perm').eq('role', ctx.profile.role);
      ctx.levels = Object.fromEntries((data || []).map((r) => [r.perm, 'all']));
    }
    ctx.perms = new Set(Object.keys(ctx.levels));
    const need = NAV.find(([p]) => p === page)?.[3];
    frame(page, title, '<p class="muted">Loading…</p>');
    if (need && !ctx.can(need)) { area().innerHTML = `<p class="notice error">You do not have access to ${esc(title)}. Ask an administrator to give you access in Settings → Staff & access.</p>`; return; }
    const mod = await import(MODULE[page]);
    await mod.render(page);
  } catch (err) { showError(err, $('[data-admin-error]') || document.querySelector('[data-page-error]')); }
}
export { icon };
