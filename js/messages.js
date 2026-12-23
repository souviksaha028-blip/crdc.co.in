// FILE #558 · Messages: conversations with the administrator, groups, and students and artist collaborators with each other; photos, files, emoji · see docs/FILE-MAP.md
/* ==========================================================================
   CRDC — Messages

   Left: the conversations. Right: the one that is open. Staff and artist
   collaborators have one conversation with the administrator, and the groups
   the administrator put them in. The administrator can write to anybody in the
   Staff directory and make groups.
   Students write to students, artist collaborators to artist collaborators. A
   student can ask an artist: the artist accepts, the administrator approves,
   then the two can write. The administrator can open every conversation
   ("Students & artists"), stop it, and remove a message.
   The administration opens this screen through js/admin/messages.js, a student
   in customer/messages.html.
   A message can hold words, emoji, photos, files, and one of the person's own
   submissions ("A change"), which the administrator opens as before and after.
   New messages are fetched every few seconds while the page is open.
   #<conversation> opens one;  ?to=<person>&about=<submission> starts one.
   ========================================================================== */
import { $, $$, esc, url, qs, toast, showError, confirmDialog, dialog } from './components.js';
import { invoke, uploadFiles } from './database.js';

const chat = (action, body = {}) => invoke('team-chat', { action, ...body });
const EMOJI = [
  ['Faces', '😀 😃 😄 😁 😆 😅 😂 🤣 😊 😇 🙂 🙃 😉 😌 😍 🥰 😘 😋 😜 🤪 🤓 😎 🥳 🤩 😏 😒 😔 😟 😕 🙁 😣 😫 🥺 😢 😭 😤 😠 😳 🥵 🥶 😱 😨 😰 😥 🤔 🤫 🤭 😐 😬 🙄 😴 🤒 😷 🤯'],
  ['Hands & people', '👍 👎 👌 ✌️ 🤞 🤟 🤙 👋 🙌 👏 🙏 🤝 💪 ✍️ 👉 👈 👆 👇 ☝️ ✋ 🖐️ 👀 🧠 🙋 🤷 🤦 💁 🧑‍🎨 👩‍🎨 👨‍🎨 🧑‍💻 🧑‍🏫 🧑‍🎓 👥'],
  ['Art & work', '🎨 🖌️ 🖍️ ✏️ 🖊️ 🖼️ 📷 📸 🎥 🎬 🎭 🧵 🧶 🏺 🗿 🪨 📐 📏 ✂️ 📎 📌 📝 📄 📑 📁 📅 📊 💻 📱 🖨️ 💡 🔍 🔗 🔒 🔧 🏛️ 🏫 📚 📖 📦 🚚 💳 🧾'],
  ['Signs', '✅ ☑️ ✔️ ❌ ❗ ❓ ⚠️ ⛔ 🔴 🟠 🟡 🟢 🔵 🟣 ⭐ 🌟 ✨ 🔥 💯 🎉 🎊 🎁 🏆 ⏰ ⏳ 🔔 📣 💬 ➡️ ⬅️ ⬆️ ⬇️ 🔄 🆕 ❤️ 🧡 💛 💚 💙 💜 🖤 🤍 💔 💐'],
  ['Nature & food', '🌞 🌙 ⛅ 🌧️ 🌈 🌊 🌱 🌿 🍀 🌳 🌸 🌺 🌻 🌹 🪷 🍂 🐦 🦋 🐘 🐅 🐟 ☕ 🍵 🍽️ 🍛 🍚 🍰 🍎 🥭 🍌'],
];
/** Where the screen is: { admin, staff, setActions(html), statusPill(status), STATUS }. */
let H = { admin: false, staff: false };
const S = { box: '', type: null, waiting: 0, chats: [], team: [], me: null, id: null, open: null, msgs: [], older: false, seen: 0, files: [], about: null, reply: null, busy: false };
let timer = 0; let turn = 0;
const touch = matchMedia('(pointer: coarse)').matches;
const time = (d) => new Intl.DateTimeFormat('en-IN', { hour: 'numeric', minute: '2-digit', hour12: true }).format(new Date(d));
const dayOf = (d) => new Date(d).toDateString();
const day = (d) => { const x = new Date(d); const n = new Date(); if (dayOf(x) === dayOf(n)) return 'Today'; n.setDate(n.getDate() - 1); return dayOf(x) === dayOf(n) ? 'Yesterday' : new Intl.DateTimeFormat('en-IN', { day: 'numeric', month: 'long', year: 'numeric' }).format(x); };
const size = (n) => (n > 1048576 ? `${(n / 1048576).toFixed(1)} MB` : `${Math.max(1, Math.round(n / 1024))} KB`);
const initials = (n) => (n || '?').split(/\s+/).map((w) => w[0]).slice(0, 2).join('').toUpperCase();
/** Words as typed: line breaks stay, web addresses become links. */
const words = (t) => esc(t).replace(/https?:\/\/[^\s<]+[^\s<.,;:!?)]/g, (u) => `<a href="${u}" target="_blank" rel="noopener noreferrer">${u}</a>`);
const isPic = (f) => /^image\/(jpeg|png|gif|webp|avif)$/.test(f.type);
const fileUrl = (f) => (f.url ? url(`api/storage/v1${f.url}`) : null);

const STATE = { asked: ['Waiting for the artist', 'warn'], accepted: ['Waiting for approval', 'warn'], declined: ['Not now', 'sold'], refused: ['Not approved', 'sold'], stopped: ['Stopped', 'sold'] };
const pair = (c) => c?.kind === 'pair';
const pill = (c) => (pair(c) && STATE[c.state] ? `<span class="badge ${STATE[c.state][1]}">${c.answer ? 'New request' : STATE[c.state][0]}</span>` : '');
const actions = (more) => { const b = `<button class="btn small" data-ms-new>${H.admin ? 'New message' : 'Find someone'}</button>${H.admin ? '<button class="btn small ghost" data-ms-group>New group</button>' : ''}`; if (H.setActions) H.setActions(more ? b : ''); else $('[data-ms-actions]').innerHTML = more ? b : ''; };

export async function messages(root, host) {
  H = host;
  root.innerHTML = `${H.setActions ? '' : '<div class="flex mb-1" data-ms-actions></div>'}<div class="ms-boxes filters" data-ms-boxes role="group" aria-label="Which messages" hidden></div><div class="ms" data-ms><aside class="ms-list" data-ms-list aria-label="Conversations"><p class="muted">Loading…</p></aside><section class="ms-chat" data-ms-chat><p class="ms-none">Choose a conversation.</p></section></div><div class="ms-access" data-ms-access hidden></div>`;
  document.addEventListener('click', onClick);
  window.addEventListener('hashchange', () => { const id = location.hash.slice(1); if (id && id !== S.id) openChat(id).catch(showError); else if (!id) leave(); });
  root.addEventListener('input', (e) => { if (!e.target.matches('[data-ms-q]')) return; S.q = e.target.value.trim().toLowerCase(); drawList(); const q = $('[data-ms-q]'); q?.focus(); q?.setSelectionRange(q.value.length, q.value.length); });
  document.addEventListener('visibilitychange', () => { if (!document.hidden) tick(); });
  await list(); actions(H.admin || (S.type && !S.off));
  const to = qs('to'); const about = qs('about');
  if (to || about) {
    history.replaceState(null, '', location.pathname);
    if (to) { const { chat: id } = await chat('start', { person: to }); await list(); await openChat(id); } else if (S.chats[0]) await openChat(S.chats[0].id);
    if (about) { S.about = (await chat('changes', { chat: S.id })).changes.find((c) => c.id === about) || null; tray(); }
  } else if (location.hash.length > 1) {
    const id = location.hash.slice(1); if (H.admin && !S.chats.some((c) => c.id === id)) { S.box = 'pairs'; await list(); }
    await openChat(id);
  }
  else if (S.chats.length && !matchMedia('(max-width: 800px)').matches) await openChat(S.chats[0].id);
  tick();
}

// ---------------------------------------------------------------- conversations --
async function list() {
  if (S.box === 'access') return;
  const box = S.box; const r = await chat('list', { box }); if (box !== S.box) return; Object.assign(S, { chats: r.chats, team: r.team, me: r.me, type: r.type, off: r.off, waiting: r.waiting });
  const b = $('[data-ms-boxes]'); if (b && H.admin) { b.hidden = false; b.innerHTML = [['', 'My conversations', 0], ['pairs', 'Students & artists', S.waiting], ['access', 'Who can write', 0]].map(([k, l, n]) => `<button type="button" class="chip ${k === S.box ? 'is-active' : ''}" aria-pressed="${k === S.box}" data-ms-box="${k}">${l}${n ? ` <span class="nav-count" title="Waiting for you">${n}</span>` : ''}</button>`).join(''); }
  drawList();
}
/** The administrator: messages available or suspended, for each person. */
async function access(people) {
  S.people = people || (await chat('access')).people; if (S.box !== 'access') return;
  $$('[data-ms-box]').forEach((b) => { const on = b.dataset.msBox === 'access'; b.classList.toggle('is-active', on); b.setAttribute('aria-pressed', on); });
  const box = $('[data-ms-access]'); const q = $('input', box)?.value || ''; const l = S.people.filter((p) => p.name.toLowerCase().includes(q.trim().toLowerCase()));
  if (!$('input', box)) { box.innerHTML = '<p>Suspended people can still read their messages. Staff and artist collaborators can still write to you.</p><input type="search" class="search-input" placeholder="Find a name" aria-label="Find a name"><div data-ms-acl></div>'; $('input', box).oninput = () => access(S.people); }
  $('[data-ms-acl]', box).innerHTML = [['student', 'Student collaborators'], ['artist', 'Artist collaborators'], ['staff', 'Staff']].map(([k, t]) => { const g = l.filter((p) => p.type === k); return g.length ? `<h3 class="h6 mt-2">${t}</h3>${g.map((p) => `<div class="ms-one"><span><strong>${esc(p.name)}</strong></span><button type="button" role="switch" aria-checked="${!p.off}" aria-label="Messages of ${esc(p.name)}" class="ms-switch" data-ms-allow="${esc(p.id)}"><i></i>${p.off ? 'Suspended' : 'Available'}</button></div>`).join('')}` : ''; }).join('') || '<p class="empty">Nobody found.</p>';
}
function drawList() {
  const el = $('[data-ms-list]'); if (!el || S.box === 'access') return;
  el.innerHTML = (S.box === 'pairs' && S.chats.length ? `<input type="search" class="search-input" data-ms-q placeholder="Find a name" aria-label="Find a name" value="${esc(S.q || '')}">` : '') + (S.chats.filter((c) => !S.q || S.box !== 'pairs' || c.name.toLowerCase().includes(S.q)).map((c) => `<a class="ms-row ${c.id === S.id ? 'is-on' : ''}" href="#${c.id}" ${c.id === S.id ? 'aria-current="true"' : ''}><span class="ms-face ${c.kind === 'group' ? 'is-group' : ''}" aria-hidden="true">${esc(initials(c.name))}</span>
    <span class="ms-row-t"><strong>${esc(c.name)}</strong>${pill(c) || c.reported ? `<span>${pill(c)}${c.reported ? ' <span class="badge sold">Look at this</span>' : ''}</span>` : ''}<span class="small muted">${c.last ? `${esc(c.last.by)}: ${esc(c.last.text)}` : c.kind === 'group' ? `${c.people.length} people` : 'No messages yet'}</span></span>
    <span class="ms-row-s">${c.last ? `<time class="small muted">${esc(dayOf(c.last.at) === dayOf(Date.now()) ? time(c.last.at) : day(c.last.at).replace(/ \d{4}$/, ''))}</time>` : ''}${c.unread && c.id !== S.id && S.box !== 'pairs' ? `<span class="nav-count" aria-label="${c.unread} new">${c.unread}</span>` : ''}</span></a>`).join('')
    || `<p class="empty">${S.q && S.box === 'pairs' ? 'Nothing found.' : S.box === 'pairs' ? 'Students and artist collaborators have not written to each other yet.' : `No conversations yet.${H.admin ? ' Press “New message” to write to someone.' : S.type ? ' Press “Find someone” to write to a person.' : ''}`}</p>`);
  if (S.box === 'pairs') return;
  const n = S.waiting + S.chats.reduce((t, c) => t + (c.id === S.id ? 0 : c.unread), 0); const b = $('[data-messages-n]'); if (b) { b.textContent = n; b.hidden = !n; }
}
function leave() { S.id = null; S.open = null; $('[data-ms]')?.classList.remove('is-open'); $('[data-ms-chat]').innerHTML = '<p class="ms-none">Choose a conversation.</p>'; drawList(); }

async function openChat(id) {
  if (S.box === 'access') { S.box = 'pairs'; $('[data-ms-access]').hidden = true; $('[data-ms]').hidden = false; await list(); }
  const my = ++turn; S.id = id; clearDraft();
  const r = await chat('open', { chat: id }).catch((err) => { if (my === turn) { history.replaceState(null, '', location.pathname); leave(); } throw err; });
  if (my !== turn) return;
  if (location.hash.slice(1) !== id) history.replaceState(null, '', `#${id}`);
  Object.assign(S, { open: r, msgs: r.messages, older: r.older, seen: r.seen });
  const others = r.people.filter((p) => p.id !== S.me); const pr = pair(r);
  $('[data-ms]').classList.add('is-open');
  $('[data-ms-chat]').innerHTML = `<header class="ms-head"><button type="button" class="ms-back" data-ms-back aria-label="All conversations">‹</button><span class="ms-face ${r.kind === 'group' ? 'is-group' : ''}" aria-hidden="true">${esc(initials(r.name))}</span>
      <div><h2>${esc(r.name)}</h2><p class="small muted">${pr ? esc(H.admin ? others.map((p) => `${p.name}: ${p.type === 'student' ? `student${p.minor ? ', under 18' : ''}` : 'artist collaborator'}`).join(' · ') : `${others[0].type === 'student' ? 'Student collaborator' : 'Artist collaborator'}. You two and the CRDC administrator can read this.`) : r.kind === 'group' ? esc(others.map((p) => p.name).join(', ') || 'Only you') : H.admin ? 'Private: only this person and the administrator' : 'Private: only you and the administrator'}</p></div>
      ${r.kind === 'group' && H.admin ? '<button type="button" class="btn small ghost" data-ms-edit>Group</button>' : ''}${pr && r.state === 'open' ? (H.admin ? '<button type="button" class="btn small ghost danger" data-ms-decide="stopped">Stop</button>' : '<button type="button" class="btn small ghost" data-ms-report>Report</button>') : ''}</header>${S.off && !r.write ? '<div class="ms-note"><p>The administrator suspended your messages. You can still read them.</p></div>' : pr ? notes(r) : ''}
    <div class="ms-log" data-ms-log role="log" aria-label="Messages" tabindex="0"></div>
    <form class="ms-write" data-ms-write ${!r.write ? 'hidden' : ''}>
      <div class="ms-tray" data-ms-tray hidden></div>
      <div class="ms-emoji" data-ms-emoji hidden>${EMOJI.map(([n, l]) => `<p>${esc(n)}</p><div>${l.split(' ').map((e) => `<button type="button" data-ms-e="${e}">${e}</button>`).join('')}</div>`).join('')}</div>
      <div class="ms-line"><textarea rows="1" maxlength="5000" data-ms-text aria-label="Write a message" placeholder="Write a message"></textarea><button type="submit" class="btn gold ms-send" data-ms-send>Send</button></div>
      <div class="ms-tools"><button type="button" data-ms-tool="emoji" aria-expanded="false">😊 <span>Emoji</span></button>
        <label>🖼️ <span>Photo</span><input type="file" accept="image/*,video/*" multiple data-ms-file></label>
        ${touch ? '<label>📷 <span>Camera</span><input type="file" accept="image/*" capture="environment" data-ms-file></label>' : ''}
        <label>📎 <span>File</span><input type="file" multiple data-ms-file></label>
        ${H.staff && !pr ? `<button type="button" data-ms-tool="change">🔀 <span>${H.admin ? 'A change of theirs' : 'My change'}</span></button>` : ''}</div>
    </form>`;
  const t = $('[data-ms-text]'); const grow = () => { t.style.height = 'auto'; t.style.height = `${Math.min(160, t.scrollHeight + 2)}px`; };
  t.addEventListener('input', grow);
  t.addEventListener('keydown', (e) => { if (e.key === 'Enter' && !e.shiftKey && !touch && !e.isComposing) { e.preventDefault(); send(); } });
  t.addEventListener('paste', (e) => { const f = [...(e.clipboardData?.files || [])]; if (f.length) { e.preventDefault(); addFiles(f); } });
  const w = $('[data-ms-write]');
  w.addEventListener('submit', (e) => { e.preventDefault(); send(); });
  w.addEventListener('change', (e) => { const i = e.target.closest('[data-ms-file]'); if (i) { addFiles([...i.files]); i.value = ''; } });
  const c = $('[data-ms-chat]'); c.ondragover = (e) => { if (e.dataTransfer?.types.includes('Files')) { e.preventDefault(); c.classList.add('is-drop'); } };
  c.ondragleave = (e) => { if (!c.contains(e.relatedTarget)) c.classList.remove('is-drop'); };
  c.ondrop = (e) => { e.preventDefault(); c.classList.remove('is-drop'); addFiles([...e.dataTransfer.files]); };
  drawLog(true); drawList();
  if (!touch && r.write) t.focus();
}
/** Above the messages of a request: where it stands, the student's work, and the decision. */
function notes(r) {
  const [a, b] = r.people; const say = H.admin
    ? { asked: `${a.name} asked to write to ${b.name}. ${b.name} answers first.`, accepted: `${b.name} accepted the request of ${a.name}. Approve it, and the two can write to each other.`, declined: `${b.name} did not accept the request.`, refused: 'You did not approve this conversation.', stopped: 'You stopped this conversation. Both can still read it.' }
    : r.asked_by_me ? { asked: `Your request is with ${b.name}. After they accept, the administrator approves it.`, accepted: `${b.name} accepted. The administrator approves it next.`, declined: `${b.name} cannot take your request now. You can ask again a week after the answer.`, refused: 'The administrator did not approve this conversation.', stopped: 'The administrator stopped this conversation.' }
      : { asked: `${a.name} would like to write to you. Look at the work, then answer. If you accept, the administrator approves it.`, accepted: 'You accepted. The administrator approves it next.', declined: 'You did not accept this request.', refused: 'The administrator did not approve this conversation.', stopped: 'The administrator stopped this conversation.' };
  const btn = H.admin ? { asked: [['refused', 'Refuse', 'ghost danger']], accepted: [['open', 'Approve', ''], ['refused', 'Refuse', 'ghost danger']], refused: [['open', 'Allow it after all', 'ghost']], stopped: [['open', 'Open it again', 'ghost']] }[r.state] || []
    : r.answer ? [['accepted', 'Accept', ''], ['declined', 'Not now', 'ghost']] : [];
  if (r.state === 'open' && !r.reported) return r.write ? '' : '<div class="ms-note"><p>This person cannot get messages now.</p></div>';
  const page = a.slug && r.works ? `<a class="link small" href="${url(`student.html?slug=${encodeURIComponent(a.slug)}`)}" target="_blank" rel="noopener">See the page of ${esc(a.name)} ↗</a>` : '';
  return `<div class="ms-note">${r.reported ? '<p><strong>One of the two asked you to look at this conversation.</strong></p>' : ''}${say[r.state] ? `<p>${esc(say[r.state])}</p>` : ''}
    ${r.works?.length ? `<div class="ms-works">${r.works.map((w) => `<a href="${url(`student-work.html?slug=${encodeURIComponent(w.slug)}`)}" target="_blank" rel="noopener" title="${esc(w.title)}">${w.cover ? `<img src="${esc(url(w.cover))}" alt="${esc(w.title)}" loading="lazy">` : `<span>${esc(w.title)}</span>`}</a>`).join('')}</div>` : r.works ? '<p class="small muted">No published work yet.</p>' : ''}${page}
    ${btn.length || r.reported ? `<div class="flex mt-1">${btn.map(([to, l, c]) => `<button type="button" class="btn small ${c}" data-ms-decide="${to}">${l}</button>`).join('')}${r.reported ? '<button type="button" class="btn small ghost" data-ms-decide="settled">It is settled</button>' : ''}</div>` : ''}</div>`;
}

/** Students find students and artist collaborators; artist collaborators find artist collaborators. */
async function findSomeone() {
  const done = dialog({ title: 'Find someone', body: `<div class="field"><label for="ms-find">Name</label><input id="ms-find" type="search" maxlength="80" autocomplete="off" placeholder="${S.type === 'student' ? 'A student or an artist collaborator' : 'An artist collaborator'}"></div><div class="ms-found" data-ms-found aria-live="polite"><p class="muted">Loading…</p></div><p class="small muted">The CRDC administrator can read every conversation.</p>`, actions: [{ label: 'Close', value: null, ghost: true }] });
  const i = $('#ms-find'); const box = $('[data-ms-found]'); const dlg = box.closest('dialog'); let run = 0; let wait;
  const shut = () => dlg.querySelector('.modal-foot button')?.click();
  const draw = async () => {
    const my = ++run; const r = await chat('find', { q: i.value }).catch((e) => { showError(e); return null; }); if (!r || my !== run) return;
    const row = (p, ask) => `<div class="ms-one"><span><strong>${esc(p.name)}</strong>${p.about ? `<span class="small muted">${esc(p.about)}</span>` : ''}</span>${p.chat && p.state !== 'declined' ? `<button type="button" class="btn small ghost" data-go="${p.chat}">${p.state === 'open' ? 'Open' : esc(STATE[p.state][0])}</button>` : `<button type="button" class="btn small" data-${ask ? 'ask' : 'write'}="${esc(p.id)}">${ask ? 'Send a request' : 'Write'}</button>`}</div>`;
    const part = (t, l, ask, note = '') => (S.type === 'student' || ask === false ? `<h3 class="h6">${t}</h3>${note}${l.map((p) => row(p, ask)).join('') || '<p class="small muted">Nobody found.</p>'}` : '');
    box.innerHTML = S.type === 'student' ? part('Student collaborators', r.students, false) + part('Artist collaborators', r.artists, true, '<p class="small muted">The artist looks at your work and answers. Then the administrator approves.</p>') : part('Artist collaborators', r.artists, false);
    box.onclick = async (e) => {
      const b = e.target.closest('button'); if (!b) return;
      try {
        if (b.dataset.go) { shut(); await openChat(b.dataset.go); }
        else if (b.dataset.write) { b.disabled = true; const { chat: id } = await chat('write', { person: b.dataset.write }); shut(); await list(); await openChat(id); }
        else if (b.dataset.ask) {
          const p = r.artists.find((x) => x.id === b.dataset.ask);
          box.innerHTML = `<form class="form"><div class="field"><label for="ms-why">Your request to ${esc(p.name)}</label><textarea id="ms-why" rows="5" maxlength="1000" placeholder="Who you are, and what you would like to talk about"></textarea></div><p class="small muted">They also see your published work.</p><button class="btn small" type="submit">Send the request</button></form>`;
          i.closest('.field').hidden = true; $('#ms-why').focus();
          $('form', box).onsubmit = async (ev) => { ev.preventDefault(); const t = $('#ms-why').value.trim(); if (!t) return $('#ms-why').focus(); const s = $('[type=submit]', box); s.disabled = true;
            try { const { chat: id } = await chat('write', { person: p.id, text: t }); shut(); await list(); await openChat(id); toast('Your request is sent.', 'success'); } catch (err) { s.disabled = false; showError(err); } };
        }
      } catch (err) { b.disabled = false; showError(err); }
    };
  };
  i.addEventListener('input', () => { clearTimeout(wait); wait = setTimeout(draw, 250); });
  i.addEventListener('keydown', (e) => { if (e.key === 'Enter') e.preventDefault(); });
  i.focus(); await draw(); await done;
}

// --------------------------------------------------------------------- messages --
function bubble(m) {
  if (m.deleted) return `<div class="ms-b ${m.mine ? 'is-mine' : ''}" data-ms-id="${m.id}"><p class="muted"><em>Message taken back</em></p></div>`;
  const pics = m.files.filter((f) => isPic(f) && f.url); const rest = m.files.filter((f) => !(isPic(f) && f.url));
  const only = m.text && !m.files.length && !m.about && !m.reply && /^(\p{Extended_Pictographic}|\p{Emoji_Component}|\s){1,12}$/u.test(m.text) && !/\d/.test(m.text);
  const a = m.about;
  return `<div class="ms-b ${m.mine ? 'is-mine' : ''}" data-ms-id="${m.id}">${!m.mine && (S.open.kind === 'group' || pair(S.open)) ? `<strong class="ms-by">${esc(m.by)}</strong>` : ''}
    ${m.reply ? `<blockquote><strong>${esc(m.reply.by || '')}</strong> ${esc(m.reply.text)}</blockquote>` : ''}
    ${pics.length ? `<div class="ms-pics ${pics.length > 1 ? 'is-many' : ''}">${pics.map((f) => `<button type="button" data-ms-pic="${esc(fileUrl(f))}" data-name="${esc(f.name)}"><img src="${esc(fileUrl(f))}" alt="${esc(f.name)}" loading="lazy"></button>`).join('')}</div>` : ''}
    ${rest.map((f) => (/^video\/(mp4|webm)$/.test(f.type) && f.url ? `<video src="${esc(fileUrl(f))}" controls preload="metadata" playsinline></video>` : /^audio\//.test(f.type) && f.url ? `<audio src="${esc(fileUrl(f))}" controls preload="metadata"></audio>`
      : f.url ? `<a class="ms-file" href="${esc(fileUrl(f))}&download=1" download="${esc(f.name)}">📄 <span>${esc(f.name)}<small>${size(f.size)}</small></span></a>` : `<p class="muted small">${esc(f.name)} is no longer kept</p>`)).join('')}
    ${a ? `<div class="ms-change"><span class="small muted">Change</span><strong>${esc(a.title || 'A change')}</strong>${H.statusPill(a.status)}${H.admin ? `<a href="${url('admin/approvals.html')}#${esc(a.id)}">See before and after</a>` : ''}</div>` : ''}
    ${m.text ? `<p class="${only ? 'is-big' : ''}">${words(m.text)}</p>` : ''}
    <footer><time>${esc(time(m.at))}</time>${m.mine ? `<span title="${m.id <= S.seen ? 'Seen' : 'Sent'}">${m.id <= S.seen ? '✓✓ Seen' : '✓ Sent'}</span>` : ''}${S.open.write ? `<button type="button" data-ms-reply="${m.id}">Reply</button>` : ''}${m.mine || (H.admin && pair(S.open)) ? `<button type="button" data-ms-del="${m.id}">${m.mine ? 'Take back' : 'Remove'}</button>` : ''}</footer></div>`;
}
function drawLog(end = false) {
  const el = $('[data-ms-log]'); if (!el) return;
  const near = el.scrollHeight - el.scrollTop - el.clientHeight < 80; const from = el.scrollHeight - el.scrollTop; let last = '';
  el.innerHTML = (S.older ? '<p class="center"><button type="button" class="btn small ghost" data-ms-older>Earlier messages</button></p>' : '')
    + (S.msgs.map((m) => { const d = day(m.at); const h = d !== last ? `<p class="ms-day"><span>${esc(d)}</span></p>` : ''; last = d; return h + bubble(m); }).join('') || `<p class="ms-none">${pair(S.open) ? (H.admin ? 'No messages yet.' : 'Say hello.') : H.admin ? 'No messages yet. Write the first one below.' : 'Tell the administrator what you changed, or ask a question.'}</p>`);
  const down = () => { el.scrollTop = el.scrollHeight; };
  if (end || near) { down(); $$('img', el).forEach((i) => i.addEventListener('load', () => { if (el.scrollHeight - el.scrollTop - el.clientHeight < 500) down(); }, { once: true })); } else el.scrollTop = el.scrollHeight - from;
}

/** What is new: this conversation every 4 seconds, the list every 12; slower while the tab is hidden. */
async function tick() {
  clearTimeout(timer); if (!$('[data-ms]')) return;
  tick.n = (tick.n || 0) + 1;
  try {
    const id = S.id;
    if (id && !S.busy) {
      const r = await chat('open', { chat: id, after: S.msgs.at(-1)?.id || 0, away: document.hidden });
      if (id === S.id && !S.busy) {
        const have = new Set(S.msgs.map((m) => m.id)); const fresh = r.messages.filter((m) => !have.has(m.id)); const gone = S.msgs.filter((m) => !m.deleted && r.gone.includes(m.id));
        if ((r.state !== S.open.state || r.write !== S.open.write || r.reported !== S.open.reported) && !$('[data-ms-text]')?.value) { await list(); await openChat(id); return again(); }
        const seen = r.seen !== S.seen; S.seen = r.seen; S.msgs.push(...fresh); gone.forEach((m) => { m.deleted = true; });
        if (fresh.length || gone.length || seen) drawLog();
      }
    }
    if (tick.n % 3 === 0) await list();
  } catch { /* the next round tries again */ }
  again();
}
const again = () => { clearTimeout(timer); timer = setTimeout(tick, document.hidden ? 20000 : 4000); };

// --------------------------------------------------------------------- writing --
function clearDraft() { S.files.forEach((f) => f.pic && URL.revokeObjectURL(f.pic)); Object.assign(S, { files: [], about: null, reply: null }); }
function addFiles(list) {
  if (!S.id) return;
  for (const f of list) {
    if (S.files.length >= 10) { toast('Up to 10 files in one message.', 'error'); break; }
    if (f.size > 20 * 1048576) { toast(`${f.name} is larger than 20 MB.`, 'error'); continue; }
    if (!f.size) continue;
    S.files.push({ file: f, pic: /^image\//.test(f.type) ? URL.createObjectURL(f) : null });
  }
  tray();
}
function tray() {
  const el = $('[data-ms-tray]'); if (!el) return;
  el.innerHTML = `${S.reply ? `<div class="ms-chip"><span>Reply to <strong>${esc(S.reply.mine ? 'yourself' : S.reply.by)}</strong>: ${esc((S.reply.text || 'a file').slice(0, 80))}</span><button type="button" data-ms-drop="reply" aria-label="Do not reply">×</button></div>` : ''}
    ${S.about ? `<div class="ms-chip"><span>🔀 ${esc(S.about.title || 'A change')} · ${esc(H.STATUS[S.about.status]?.[0] || S.about.status)}</span><button type="button" data-ms-drop="about" aria-label="Remove the change">×</button></div>` : ''}
    ${S.files.map((f, i) => `<div class="ms-chip">${f.pic ? `<img src="${f.pic}" alt="">` : '📄'}<span>${esc(f.file.name)} <small>${size(f.file.size)}</small></span><button type="button" data-ms-drop="${i}" aria-label="Remove ${esc(f.file.name)}">×</button></div>`).join('')}`;
  el.hidden = !(S.reply || S.about || S.files.length);
}
async function send() {
  const t = $('[data-ms-text]'); const text = t.value.trim(); const id = S.id;
  if (S.busy || (!text && !S.files.length && !S.about)) return t.focus();
  S.busy = true; const b = $('[data-ms-send]'); b.disabled = true; b.textContent = S.files.length ? 'Uploading…' : 'Sending…';
  try {
    const files = await uploadFiles(S.files.map((f) => f.file), { bucket: 'chat', folder: id });
    const { message } = await chat('send', { chat: id, text, files: files.map(({ path, name }) => ({ path, name })), about: S.about?.id, reply_to: S.reply?.id });
    if (id === S.id) { S.msgs.push(message); t.value = ''; t.style.height = 'auto'; clearDraft(); tray(); shut(); drawLog(true); }
    list().catch(() => {});
  } catch (err) { showError(err); } finally { S.busy = false; if (b.isConnected) { b.disabled = false; b.textContent = 'Send'; } if (!touch) t.focus(); }
}
const shut = () => { const p = $('[data-ms-emoji]'); if (p) { p.hidden = true; $('[data-ms-tool="emoji"]').setAttribute('aria-expanded', 'false'); } };

async function pickChange() {
  const { changes } = await chat('changes', { chat: S.id });
  if (!changes.length) return toast(H.admin ? 'They have not submitted anything yet.' : 'You have no drafts or submissions yet.');
  const d = dialog({ title: H.admin ? 'Which change?' : 'Which of your changes?', body: `<div class="ms-pick">${changes.map((c) => `<button type="button" data-ms-pick="${c.id}"><strong>${esc(c.title || 'A change')}</strong> ${H.statusPill(c.status)}<span class="small muted">${H.admin && c.author ? `${esc(c.author)} · ` : ''}${esc(day(c.updated_at))}, ${esc(time(c.updated_at))}</span></button>`).join('')}</div>`, actions: [{ label: 'Cancel', value: null, ghost: true }] });
  $$('[data-ms-pick]').forEach((b) => b.addEventListener('click', () => { S.about = changes.find((c) => c.id === b.dataset.msPick); tray(); const m = b.closest('dialog'); (m?.querySelector('footer button, .modal-actions button') || m?.querySelector('button:last-of-type'))?.click(); }));
  await d;
}
async function people(title, { group = null } = {}) {
  const inGroup = new Set(group?.people.map((p) => p.id) || []); const one = !group;
  const rows = S.team.map((p) => `<label class="ms-person"><input type="${one ? 'radio' : 'checkbox'}" name="who" value="${esc(p.id)}" ${inGroup.has(p.id) ? 'checked' : ''}><span><strong>${esc(p.name)}</strong> <span class="small muted">${esc(p.type)}${p.held ? ' · on hold' : ''}</span></span></label>`).join('');
  if (!rows) { toast('There is nobody in the Staff directory yet.', 'error'); return null; }
  return dialog({ title, body: `${one ? '' : `<div class="field"><label for="gname">Name of the group</label><input id="gname" data-gname maxlength="120" value="${esc(group.name || '')}" placeholder="For example: Website team"></div>`}<fieldset class="ms-pick"><legend class="small muted">${one ? 'Who do you want to write to?' : 'Who is in it?'}</legend>${rows}</fieldset>`,
    actions: [{ label: 'Cancel', value: null, ghost: true }, ...(group?.id ? [{ label: 'End group', value: 'end', ghost: true }] : []), { label: one ? 'Write' : 'Save', collect: (d) => ({ name: d.querySelector('[data-gname]')?.value.trim(), who: [...d.querySelectorAll('[name=who]:checked')].map((x) => x.value) }) }] });
}
async function group(g) {
  const r = await people(g.id ? 'Change the group' : 'New group', { group: g }); if (!r) return;
  if (r === 'end') {
    if (!(await confirmDialog('End this group?', 'Nobody can open or write in it any more.', 'End group'))) return;
    await chat('group_close', { chat: g.id }); history.replaceState(null, '', location.pathname); leave(); return list();
  }
  const { chat: id } = await chat('group_save', { chat: g.id || '', name: r.name, members: r.who }); await list(); await openChat(id);
}

async function onClick(e) {
  if (!$('[data-ms]')) return;
  const on = (s) => e.target.closest(s);
  if (!on('[data-ms-emoji]') && !on('[data-ms-tool="emoji"]') && !on('[data-ms-text]')) shut();
  try {
    let x;
    if (on('[data-ms-back]')) { history.replaceState(null, '', location.pathname); return leave(); }
    if ((x = on('[data-ms-box]'))) { if (x.dataset.msBox === S.box) return; S.box = x.dataset.msBox; S.q = ''; history.replaceState(null, '', location.pathname); leave(); actions(true); const acl = S.box === 'access'; $('[data-ms-access]').hidden = !acl; $('[data-ms]').hidden = acl; if (acl) return await access(); $('[data-ms-list]').innerHTML = '<p class="muted">Loading…</p>'; return await list(); }
    if ((x = on('[data-ms-allow]'))) { const p = S.people.find((y) => y.id === x.dataset.msAllow); if (!p.off && !(await confirmDialog(`Suspend the messages of ${p.name}?`, 'They are told, and cannot write to others until you make it available again.', 'Suspend'))) return; x.disabled = true; try { await access((await chat('allow', { person: p.id, on: p.off })).people); toast(p.off ? 'Available again.' : 'Suspended.', 'success'); } finally { x.disabled = false; } return; }
    if ((x = on('[data-ms-decide]'))) {
      const to = x.dataset.msDecide; const id = S.id;
      if (['stopped', 'refused'].includes(to) && !(await confirmDialog(to === 'stopped' ? 'Stop this conversation?' : 'Refuse this conversation?', to === 'stopped' ? 'Both can still read it, but nobody can write in it. You can open it again.' : 'Both are told that it was not approved. You can still allow it later.', to === 'stopped' ? 'Stop it' : 'Refuse'))) return;
      x.disabled = true; try { await chat('decide', { chat: id, to }); } finally { x.disabled = false; }
      await list(); await openChat(id); return toast('Saved.', 'success');
    }
    if (on('[data-ms-report]')) { if (await confirmDialog('Tell the administrator?', 'The administrator is asked to look at this conversation. The other person is not told.', 'Tell the administrator')) { await chat('report', { chat: S.id }); toast('The administrator is told.', 'success'); } return; }
    if (on('[data-ms-new]') && !H.admin) return await findSomeone();
    if (on('[data-ms-new]')) { const r = await people('New message'); if (r?.who[0]) { const { chat: id } = await chat('start', { person: r.who[0] }); await list(); await openChat(id); } return; }
    if (on('[data-ms-group]')) return await group({ people: [], name: '' });
    if (on('[data-ms-edit]')) return await group(S.open);
    if ((x = on('[data-ms-e]'))) { const t = $('[data-ms-text]'); const at = t.selectionStart ?? t.value.length; t.setRangeText(x.dataset.msE, at, t.selectionEnd ?? at, 'end'); t.dispatchEvent(new Event('input')); return; }
    if ((x = on('[data-ms-tool]'))) { if (x.dataset.msTool === 'change') return await pickChange(); const p = $('[data-ms-emoji]'); p.hidden = !p.hidden; x.setAttribute('aria-expanded', String(!p.hidden)); return; }
    if ((x = on('[data-ms-drop]'))) { const k = x.dataset.msDrop; if (k === 'reply' || k === 'about') S[k] = null; else { const [f] = S.files.splice(+k, 1); if (f?.pic) URL.revokeObjectURL(f.pic); } return tray(); }
    if ((x = on('[data-ms-reply]'))) { S.reply = S.msgs.find((m) => m.id === +x.dataset.msReply); tray(); return $('[data-ms-text]').focus(); }
    if ((x = on('[data-ms-del]'))) {
      if (!(await confirmDialog(x.textContent === 'Remove' ? 'Remove this message?' : 'Take back this message?', 'Its words and files are removed for everybody.', x.textContent))) return;
      const id = +x.dataset.msDel; await chat('delete', { id }); const m = S.msgs.find((y) => y.id === id); if (m) m.deleted = true; return drawLog();
    }
    if (on('[data-ms-older]')) { const r = await chat('open', { chat: S.id, before: S.msgs[0].id }); S.msgs.unshift(...r.messages); S.older = r.older; return drawLog(); }
    if ((x = on('[data-ms-pic]'))) {
      const p = dialog({ title: x.dataset.name, body: `<p class="ms-full"><img src="${esc(x.dataset.msPic)}" alt="${esc(x.dataset.name)}"></p><p><a href="${esc(x.dataset.msPic)}&download=1" download="${esc(x.dataset.name)}">Download</a></p>`, actions: [{ label: 'Close', value: null }] });
      document.querySelector('dialog.modal:last-of-type')?.classList.add('modal-wide'); await p;
    }
  } catch (err) { showError(err); }
}
