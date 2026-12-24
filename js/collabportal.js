// FILE #566 · Collaborators' dashboard: My Studio, posts, portfolio, submissions, approvals, notifications, profile, guidelines · see docs/FILE-MAP.md
/* collaborator/dashboard.html, the first page after signing in for both kinds of accepted collaborators:
     student collaborators (sign in at collaborator/student.html) and artist collaborators (collaborator/login.html).
   Only an active collaborator account gets anything here; the server decides that (functions/v1/collab-accounts, students).
   The studio itself is js/studio.js. Pages that existed before (gallery, messages, job orders, interviews) are linked. */
import { $, esc, url, fmtDate, fmtDateTime, notice, showError, setBusy, toast } from './components.js';
import { supabase, invoke } from './database.js';
import { requireUser, signOut } from './session.js';
import { studio, statusPill, openProfile } from './studio.js';

const SECTIONS = [['studio', 'My Studio'], ['posts', 'My Posts'], ['portfolio', 'My Portfolio'], ['submissions', 'My Submissions'], ['approvals', 'Approval Status'], ['notes', 'Notifications'], ['profile', 'Profile and Account Settings'], ['guidelines', 'Collaboration Guidelines']];
const FILTERS = [['', 'All'], ['draft', 'Drafts'], ['submitted', 'Waiting for approval'], ['changes_requested', 'Changes requested'], ['approved', 'Approved'], ['published', 'On the website'], ['rejected', 'Not approved'], ['held,hidden,archived', 'Held by CRDC']];
let user; let db; let me; let work; let notes = []; let filter = ''; let page0 = '';   // page0: a page of its own in this menu, such as 'jobs'

const pane = () => $('[data-portal]');
const at = () => { const k = location.hash.slice(1); return SECTIONS.some(([s]) => s === k) ? k : 'studio'; };
const count = (...s) => (work?.posts || []).filter((p) => s.includes(p.status)).length;
const artist = () => me.account.kind === 'artist';
const page = (n) => url(`${artist() ? 'admin' : 'customer'}/${n === 'gallery' && artist() ? 'my-gallery' : n}.html`) + (!artist() && ['messages', 'interviews'].includes(n) ? '?in=studio' : '');   // these two are also in the visitor account
const when = (d) => fmtDate(d, { dateStyle: 'medium', timeStyle: 'short' });

async function load() {
  const [m, w, n] = await Promise.all([invoke('collab-accounts', { action: 'me' }), invoke('students', { action: 'me' }), db.from('notifications').select('*').order('created_at', { ascending: false }).limit(60)]);
  me = m; work = w; notes = n.data || [];
}

function nav() {
  const cur = page0 ? '' : at(); const home = page0 ? url('collaborator/dashboard.html') : ''; const unread = notes.filter((n) => !n.read_at).length;
  const num = { submissions: count('submitted', 'changes_requested'), notes: unread, guidelines: me.account.onboarded ? 0 : 1 };
  const more = [me.gallery && ['gallery', 'My Gallery'], me.messages !== null && ['messages', 'Messages', me.messages], me.jobs !== null && ['jobs', 'Job orders', me.jobs], me.interviews !== null && ['interviews', 'My interviews', me.interviews]].filter(Boolean);
  $('[data-nav]').innerHTML = `${SECTIONS.map(([k, l]) => `<a href="${home}#${k}" ${k === cur ? 'aria-current="page"' : ''}>${esc(l)}${num[k] ? ` (${num[k]})` : ''}</a>`).join('')}
    ${more.length ? `<span class="cp-sep"></span>${more.map(([k, l, c]) => `<a href="${page(k)}" ${k === page0 ? 'aria-current="page"' : ''}>${esc(l)}${c ? ` (${c})` : ''}</a>`).join('')}` : ''}
    <span class="cp-sep"></span><a href="${url(artist() ? 'admin/dashboard.html' : 'customer/dashboard.html')}">${artist() ? 'My sections at CRDC' : 'My CRDC account'}</a><button class="link" data-signout>Sign out</button>`;
  $('[data-signout]').onclick = () => signOut();
  const n = $('[data-nav]'); const c = $('[aria-current]', n); if (c && n.scrollWidth > n.clientWidth) n.scrollLeft = c.getBoundingClientRect().left - n.getBoundingClientRect().left + n.scrollLeft - 16;   // phones: the menu is one row, start at the open page
}

const show = (el, only, extra = {}) => studio(el, { user, me: work, gallery: me.gallery, only, changed: (w) => { work = w; nav(); }, ...extra });

const DRAW = {
  async studio(el) {
    const s = work.student;
    if (!s) return show(el);
    el.innerHTML = `${me.account.onboarded ? '' : `<div class="notice mb-2"><strong>Welcome to CRDC.</strong> Please read the <a href="#guidelines">Collaboration Guidelines</a> first and confirm them.</div>`}
      <div class="tiles">${[['posts', 'Drafts', count('draft')], ['submissions', 'Waiting for approval', count('submitted')], ['submissions', 'Changes requested', count('changes_requested')], ['portfolio', 'On the website', count('published')]].map(([k, l, n]) => `<a class="stat" href="#${k}"><span>${l}</span><strong>${n}</strong></a>`).join('')}</div>
      <div data-studio class="mt-2"></div>`;
    await show($('[data-studio]', el));
  },
  async posts(el) {
    el.innerHTML = `<div class="chips" role="group" aria-label="Status">${FILTERS.map(([k, l]) => `<button type="button" class="chip" data-filter="${k}" aria-pressed="${k === filter}">${l}${k && count(...k.split(',')) ? ` (${count(...k.split(','))})` : ''}</button>`).join('')}</div><div data-studio class="mt-2"></div>`;
    el.onclick = (e) => { const b = e.target.closest('[data-filter]'); if (b) { filter = b.dataset.filter; DRAW.posts(el).catch(showError); } };
    await show($('[data-studio]', el), filter ? filter.split(',') : undefined);
  },
  async portfolio(el) {
    el.innerHTML = '<p class="muted">Works that CRDC has approved, and those that visitors see on the website.</p><div data-studio></div>';
    await show($('[data-studio]', el), ['approved', 'published']);
  },
  async submissions(el) {
    el.innerHTML = '<p class="muted">Works you sent to CRDC that are waiting, or that came back to you.</p><div data-studio></div>';
    await show($('[data-studio]', el), ['submitted', 'changes_requested', 'rejected']);
  },
  async approvals(el) {
    const list = (work.posts || []).filter((p) => p.status !== 'draft' || p.approval || p.admin_feedback);
    el.innerHTML = `<h2 class="h3">My works</h2>${list.length ? list.map((p) => `<div class="row-item"><div><strong>${esc(p.title)}</strong><div class="small muted">${esc([p.code, p.submitted_at && `sent ${when(p.submitted_at)}`, p.approval && `approval ${p.approval}`, p.published_at && `published ${when(p.published_at)}`].filter(Boolean).join(' · '))}</div>${p.admin_feedback ? `<div class="small"><strong>CRDC:</strong> ${esc(p.admin_feedback)}</div>` : ''}</div>${statusPill(p.status)}</div>`).join('') : '<div class="empty">You have not sent any work for approval yet.</div>'}
      ${me.application ? `<h2 class="h3 mt-3">My application ${esc(me.application.code)}</h2><ol class="ca-steps">${me.application.history.map((h) => `<li><strong>${esc(h.event)}</strong><span class="small muted">${esc(fmtDateTime(h.at))}${h.ref ? ` · ${esc(h.ref)}` : ''}</span>${h.note ? `<p class="small ca-pre">${esc(h.note)}</p>` : ''}</li>`).join('')}</ol>` : ''}`;
  },
  async notes(el) {
    el.innerHTML = notes.length ? `<ul class="notes">${notes.map((n) => `<li class="${n.read_at ? '' : 'unread'}"><strong>${n.link ? `<a href="${esc(url(n.link))}" data-note="${esc(n.id)}">${esc(n.title)}</a>` : esc(n.title)}</strong>${n.body ? `<div class="small">${esc(n.body)}</div>` : ''}<span class="small muted">${esc(when(n.created_at))}</span></li>`).join('')}</ul>${notes.some((n) => !n.read_at) ? '<button class="btn small ghost mt-1" data-read>Mark all as read</button>' : ''}` : '<div class="empty">No notifications yet.</div>';
    el.onclick = async (e) => {
      const read = async (q) => { const now = new Date().toISOString(); await q(db.from('notifications').update({ read_at: now })); };
      if (e.target.closest('[data-read]')) { await read((q) => q.is('read_at', null)); notes.forEach((n) => { n.read_at ||= 'now'; }); nav(); DRAW.notes(el); }
      const n = e.target.closest('[data-note]'); if (n) { const x = notes.find((y) => y.id === n.dataset.note); if (!x.read_at) { x.read_at = 'now'; await read((q) => q.eq('id', x.id)); nav(); } }
    };
  },
  async profile(el) {
    const a = me.account; const s = work.student;
    el.innerHTML = `<dl class="ap-facts cp-facts">${[['User ID', a.code], ['Account', a.kind_label], ['Name', a.name], ['Email', me.email], ['Member since', a.since ? fmtDate(a.since) : ''], ['Guidelines', a.onboarded ? `Accepted ${fmtDate(a.onboarded)}` : 'Not confirmed yet']].filter(([, v]) => v).map(([k, v]) => `<div><dt>${k}</dt><dd>${esc(v)}</dd></div>`).join('')}</dl>
      <p class="small muted">You can sign in with your User ID or your email address.</p>
      <h2 class="h3 mt-2">Public profile</h2>${s ? `<p>Shown with your published work as <strong>${esc(s.display_name)}</strong>.</p><div class="flex"><button class="btn small" data-public>Edit my public profile</button>${s.status === 'active' ? `<a class="btn small ghost" href="${url('student.html?slug=' + encodeURIComponent(s.slug))}" target="_blank">View my page ↗</a>` : ''}</div>` : '<p>Open <a href="#studio">My Studio</a> first.</p>'}
      <h2 class="h3 mt-2">Password and personal details</h2><p>${artist() ? `Change your password on the <a href="${url('collaborator/reset.html')}">password page of artist collaborators</a>. CRDC's administrator approves a password that you change yourself.` : `<a href="${url('customer/reset.html')}?student=1">Get a link by email to choose a new password</a>, or change your contact details on <a href="${url('customer/profile.html')}">Profile &amp; documents</a>.`}</p>`;
    const b = $('[data-public]', el); if (b) b.onclick = () => openProfile(work, (w) => { work = w; if (at() === 'profile') DRAW.profile(el); }).catch(showError);
  },
  async guidelines(el) {
    const done = me.account.onboarded;
    el.innerHTML = `<div class="cp-guide">${esc(me.guidelines || '')}</div>${done ? notice('success', 'Accepted. ', `You confirmed these guidelines on ${fmtDate(done)}.`) : '<button class="btn mt-1" data-accept>I have read and accept the guidelines</button>'}`;
    const b = $('[data-accept]', el); if (b) b.onclick = async () => { setBusy(b, true, 'Saving…'); try { me = await invoke('collab-accounts', { action: 'accept' }); toast('Thank you. Your onboarding is complete.', 'success'); nav(); DRAW.guidelines(el); } catch (err) { showError(err); setBusy(b, false); } };
  },
};

const wrap = (title, inner) => `<section class="portal-wrap is-ivory"><div class="wrap portal-grid"><aside class="portal-nav"><p class="eyebrow">${esc(me.account.kind_label)}</p><p class="portal-name">${esc(me.account.name)}<span class="small muted cp-code">${esc(me.account.code)}</span></p><nav data-nav aria-label="Dashboard"></nav></aside>
    <div class="portal-main"><h1 data-title>${esc(title)}</h1><div data-portal>${inner}</div></div></div></section>`;

/** A student collaborator's page of its own (My Gallery, job orders, messages, interviews; js/customer.js), drawn with this menu. */
export async function openFrame(who) {
  user = who; db = await supabase(); await load();
  return (name, title, inner) => { page0 = name; $('[data-view]').innerHTML = wrap(title, inner); nav(); };
}

async function go() {
  const k = at(); nav(); $('[data-title]').textContent = SECTIONS.find(([s]) => s === k)[1];
  const el = document.createElement('div'); pane().replaceChildren(el);   // a new box each time: no handlers left over from the section before
  await DRAW[k](el);
}

export async function render() {
  user = await requireUser('collaborator'); db = await supabase();
  const view = $('[data-view]');
  try { await load(); } catch (err) {
    view.innerHTML = `<section class="portal-wrap is-ivory"><div class="wrap wrap-narrow"><h1>Collaborators' dashboard</h1><div class="empty mt-2">${esc(err.message)}<p class="mt-1 small" style="font-style:normal"><a href="${url('customer/collaborate.html')}">Collaborate with CRDC</a> · <a href="${url('customer/dashboard.html')}">My CRDC account</a></p></div></div></section>`; return;
  }
  if (new URLSearchParams(location.search).has('picture')) history.replaceState(null, '', location.pathname + location.search + '#studio');
  view.innerHTML = wrap('', '');
  window.addEventListener('hashchange', () => { go().catch(showError); scrollTo({ top: 0 }); });
  await go();
}
