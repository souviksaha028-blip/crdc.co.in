// FILE #759 · Messages: the administrator with one person or a group; photos, files, emoji, and changes attached · see docs/FILE-MAP.md
/* ==========================================================================
   CRDC Admin — Messages

   Left: the conversations. Right: the one that is open. Staff and artist
   collaborators have one conversation with the administrator, and the groups
   the administrator put them in. The administrator can write to anybody in the
   Staff directory and make groups.
   A message can hold words, emoji, photos, files, and one of the person's own
   submissions ("A change"), which the administrator opens as before and after.
   New messages are fetched every few seconds while the page is open.
   #<conversation> opens one;  ?to=<person>&about=<submission> starts one.
   ========================================================================== */
import { $, $$, esc, url, qs, icon, toast, showError, confirmDialog, dialog } from '../components.js';
import { invoke, uploadFiles } from '../database.js';
import { ctx, area, setActions } from './shell.js';
import { statusPill, STATUS } from './review.js';

const chat = (action, body = {}) => invoke('team-chat', { action, ...body });
const EMOJI = [
  ['Faces', '😀 😃 😄 😁 😆 😅 😂 🤣 😊 😇 🙂 🙃 😉 😌 😍 🥰 😘 😋 😜 🤪 🤓 😎 🥳 🤩 😏 😒 😔 😟 😕 🙁 😣 😫 🥺 😢 😭 😤 😠 😳 🥵 🥶 😱 😨 😰 😥 🤔 🤫 🤭 😐 😬 🙄 😴 🤒 😷 🤯'],
  ['Hands & people', '👍 👎 👌 ✌️ 🤞 🤟 🤙 👋 🙌 👏 🙏 🤝 💪 ✍️ 👉 👈 👆 👇 ☝️ ✋ 🖐️ 👀 🧠 🙋 🤷 🤦 💁 🧑‍🎨 👩‍🎨 👨‍🎨 🧑‍💻 🧑‍🏫 🧑‍🎓 👥'],
  ['Art & work', '🎨 🖌️ 🖍️ ✏️ 🖊️ 🖼️ 📷 📸 🎥 🎬 🎭 🧵 🧶 🏺 🗿 🪨 📐 📏 ✂️ 📎 📌 📝 📄 📑 📁 📅 📊 💻 📱 🖨️ 💡 🔍 🔗 🔒 🔧 🏛️ 🏫 📚 📖 📦 🚚 💳 🧾'],
  ['Signs', '✅ ☑️ ✔️ ❌ ❗ ❓ ⚠️ ⛔ 🔴 🟠 🟡 🟢 🔵 🟣 ⭐ 🌟 ✨ 🔥 💯 🎉 🎊 🎁 🏆 ⏰ ⏳ 🔔 📣 💬 ➡️ ⬅️ ⬆️ ⬇️ 🔄 🆕 ❤️ 🧡 💛 💚 💙 💜 🖤 🤍 💔 💐'],
  ['Nature & food', '🌞 🌙 ⛅ 🌧️ 🌈 🌊 🌱 🌿 🍀 🌳 🌸 🌺 🌻 🌹 🪷 🍂 🐦 🦋 🐘 🐅 🐟 ☕ 🍵 🍽️ 🍛 🍚 🍰 🍎 🥭 🍌'],
];
const S = { chats: [], team: [], me: null, id: null, open: null, msgs: [], older: false, seen: 0, files: [], about: null, reply: null, busy: false };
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

export async function render() {
  if (ctx.isAdmin()) setActions('<button class="btn small" data-ms-new>New message</button><button class="btn small ghost" data-ms-group>New group</button>');
  area().innerHTML = `<div class="ms" data-ms><aside class="ms-list" data-ms-list aria-label="Conversations"><p class="muted">Loading…</p></aside><section class="ms-chat" data-ms-chat><p class="ms-none">Choose a conversation.</p></section></div>`;
  document.addEventListener('click', onClick);
  window.addEventListener('hashchange', () => { const id = location.hash.slice(1); if (id && id !== S.id) openChat(id).catch(showError); else if (!id) leave(); });
  document.addEventListener('visibilitychange', () => { if (!document.hidden) tick(); });
  await list();
  const to = qs('to'); const about = qs('about');
  if (to || about) {
    history.replaceState(null, '', location.pathname);
    if (to) { const { chat: id } = await chat('start', { person: to }); await list(); await openChat(id); } else if (S.chats[0]) await openChat(S.chats[0].id);
    if (about) { S.about = (await chat('changes', { chat: S.id })).changes.find((c) => c.id === about) || null; tray(); }
  } else if (location.hash.length > 1) await openChat(location.hash.slice(1));
  else if (S.chats.length && !matchMedia('(max-width: 800px)').matches) await openChat(S.chats[0].id);
  tick();
}

// ---------------------------------------------------------------- conversations --
async function list() {
  const r = await chat('list'); Object.assign(S, { chats: r.chats, team: r.team, me: r.me });
  drawList();
}
function drawList() {
  const el = $('[data-ms-list]'); if (!el) return;
  el.innerHTML = S.chats.map((c) => `<a class="ms-row ${c.id === S.id ? 'is-on' : ''}" href="#${c.id}" ${c.id === S.id ? 'aria-current="true"' : ''}><span class="ms-face ${c.kind === 'group' ? 'is-group' : ''}" aria-hidden="true">${esc(initials(c.name))}</span>
    <span class="ms-row-t"><strong>${esc(c.name)}</strong><span class="small muted">${c.last ? `${esc(c.last.by)}: ${esc(c.last.text)}` : c.kind === 'group' ? `${c.people.length} people` : 'No messages yet'}</span></span>
    <span class="ms-row-s">${c.last ? `<time class="small muted">${esc(dayOf(c.last.at) === dayOf(Date.now()) ? time(c.last.at) : day(c.last.at).replace(/ \d{4}$/, ''))}</time>` : ''}${c.unread && c.id !== S.id ? `<span class="nav-count" aria-label="${c.unread} new">${c.unread}</span>` : ''}</span></a>`).join('')
    || `<p class="empty">No conversations yet.${ctx.isAdmin() ? ' Press “New message” to write to someone.' : ''}</p>`;
  const n = S.chats.reduce((t, c) => t + (c.id === S.id ? 0 : c.unread), 0); const b = $('[data-messages-n]'); if (b) { b.textContent = n; b.hidden = !n; }
}
function leave() { S.id = null; S.open = null; $('[data-ms]')?.classList.remove('is-open'); $('[data-ms-chat]').innerHTML = '<p class="ms-none">Choose a conversation.</p>'; drawList(); }

async function openChat(id) {
  const my = ++turn; S.id = id; clearDraft();
  const r = await chat('open', { chat: id }).catch((err) => { if (my === turn) { history.replaceState(null, '', location.pathname); leave(); } throw err; });
  if (my !== turn) return;
  if (location.hash.slice(1) !== id) history.replaceState(null, '', `#${id}`);
  Object.assign(S, { open: r, msgs: r.messages, older: r.older, seen: r.seen });
  const others = r.people.filter((p) => p.id !== S.me);
  $('[data-ms]').classList.add('is-open');
  $('[data-ms-chat]').innerHTML = `<header class="ms-head"><button type="button" class="ms-back" data-ms-back aria-label="All conversations">‹</button><span class="ms-face ${r.kind === 'group' ? 'is-group' : ''}" aria-hidden="true">${esc(initials(r.name))}</span>
      <div><h2>${esc(r.name)}</h2><p class="small muted">${r.kind === 'group' ? esc(others.map((p) => p.name).join(', ') || 'Only you') : ctx.isAdmin() ? 'Private: only this person and the administrator' : 'Private: only you and the administrator'}</p></div>
      ${r.kind === 'group' && ctx.isAdmin() ? '<button type="button" class="btn small ghost" data-ms-edit>Group</button>' : ''}</header>
    <div class="ms-log" data-ms-log role="log" aria-label="Messages" tabindex="0"></div>
    <form class="ms-write" data-ms-write>
      <div class="ms-tray" data-ms-tray hidden></div>
      <div class="ms-emoji" data-ms-emoji hidden>${EMOJI.map(([n, l]) => `<p>${esc(n)}</p><div>${l.split(' ').map((e) => `<button type="button" data-ms-e="${e}">${e}</button>`).join('')}</div>`).join('')}</div>
      <div class="ms-line"><textarea rows="1" maxlength="5000" data-ms-text aria-label="Write a message" placeholder="Write a message"></textarea><button type="submit" class="btn gold ms-send" data-ms-send>Send</button></div>
      <div class="ms-tools"><button type="button" data-ms-tool="emoji" aria-expanded="false">😊 <span>Emoji</span></button>
        <label>🖼️ <span>Photo</span><input type="file" accept="image/*,video/*" multiple data-ms-file></label>
        ${touch ? '<label>📷 <span>Camera</span><input type="file" accept="image/*" capture="environment" data-ms-file></label>' : ''}
        <label>📎 <span>File</span><input type="file" multiple data-ms-file></label>
        <button type="button" data-ms-tool="change">🔀 <span>${ctx.isAdmin() ? 'A change of theirs' : 'My change'}</span></button></div>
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
  if (!touch) t.focus();
}

// --------------------------------------------------------------------- messages --
function bubble(m) {
  if (m.deleted) return `<div class="ms-b ${m.mine ? 'is-mine' : ''}" data-ms-id="${m.id}"><p class="muted"><em>Message taken back</em></p></div>`;
  const pics = m.files.filter((f) => isPic(f) && f.url); const rest = m.files.filter((f) => !(isPic(f) && f.url));
  const only = m.text && !m.files.length && !m.about && !m.reply && /^(\p{Extended_Pictographic}|\p{Emoji_Component}|\s){1,12}$/u.test(m.text) && !/\d/.test(m.text);
  const a = m.about;
  return `<div class="ms-b ${m.mine ? 'is-mine' : ''}" data-ms-id="${m.id}">${!m.mine && S.open.kind === 'group' ? `<strong class="ms-by">${esc(m.by)}</strong>` : ''}
    ${m.reply ? `<blockquote><strong>${esc(m.reply.by || '')}</strong> ${esc(m.reply.text)}</blockquote>` : ''}
    ${pics.length ? `<div class="ms-pics ${pics.length > 1 ? 'is-many' : ''}">${pics.map((f) => `<button type="button" data-ms-pic="${esc(fileUrl(f))}" data-name="${esc(f.name)}"><img src="${esc(fileUrl(f))}" alt="${esc(f.name)}" loading="lazy"></button>`).join('')}</div>` : ''}
    ${rest.map((f) => (/^video\/(mp4|webm)$/.test(f.type) && f.url ? `<video src="${esc(fileUrl(f))}" controls preload="metadata" playsinline></video>` : /^audio\//.test(f.type) && f.url ? `<audio src="${esc(fileUrl(f))}" controls preload="metadata"></audio>`
      : f.url ? `<a class="ms-file" href="${esc(fileUrl(f))}&download=1" download="${esc(f.name)}">📄 <span>${esc(f.name)}<small>${size(f.size)}</small></span></a>` : `<p class="muted small">${esc(f.name)} is no longer kept</p>`)).join('')}
    ${a ? `<div class="ms-change"><span class="small muted">Change</span><strong>${esc(a.title || 'A change')}</strong>${statusPill(a.status)}${ctx.isAdmin() ? `<a href="${url('admin/approvals.html')}#${esc(a.id)}">See before and after</a>` : ''}</div>` : ''}
    ${m.text ? `<p class="${only ? 'is-big' : ''}">${words(m.text)}</p>` : ''}
    <footer><time>${esc(time(m.at))}</time>${m.mine ? `<span title="${m.id <= S.seen ? 'Seen' : 'Sent'}">${m.id <= S.seen ? '✓✓ Seen' : '✓ Sent'}</span>` : ''}<button type="button" data-ms-reply="${m.id}">Reply</button>${m.mine ? `<button type="button" data-ms-del="${m.id}">Take back</button>` : ''}</footer></div>`;
}
function drawLog(end = false) {
  const el = $('[data-ms-log]'); if (!el) return;
  const near = el.scrollHeight - el.scrollTop - el.clientHeight < 80; const from = el.scrollHeight - el.scrollTop; let last = '';
  el.innerHTML = (S.older ? '<p class="center"><button type="button" class="btn small ghost" data-ms-older>Earlier messages</button></p>' : '')
    + (S.msgs.map((m) => { const d = day(m.at); const h = d !== last ? `<p class="ms-day"><span>${esc(d)}</span></p>` : ''; last = d; return h + bubble(m); }).join('') || `<p class="ms-none">${ctx.isAdmin() ? 'No messages yet. Write the first one below.' : 'Tell the administrator what you changed, or ask a question.'}</p>`);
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
        const seen = r.seen !== S.seen; S.seen = r.seen; S.msgs.push(...fresh); gone.forEach((m) => { m.deleted = true; });
        if (fresh.length || gone.length || seen) drawLog();
      }
    }
    if (tick.n % 3 === 0) await list();
  } catch { /* the next round tries again */ }
  clearTimeout(timer); timer = setTimeout(tick, document.hidden ? 20000 : 4000);
}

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
    ${S.about ? `<div class="ms-chip"><span>🔀 ${esc(S.about.title || 'A change')} · ${esc(STATUS[S.about.status]?.[0] || S.about.status)}</span><button type="button" data-ms-drop="about" aria-label="Remove the change">×</button></div>` : ''}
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
  if (!changes.length) return toast(ctx.isAdmin() ? 'They have not submitted anything yet.' : 'You have no drafts or submissions yet.');
  const d = dialog({ title: ctx.isAdmin() ? 'Which change?' : 'Which of your changes?', body: `<div class="ms-pick">${changes.map((c) => `<button type="button" data-ms-pick="${c.id}"><strong>${esc(c.title || 'A change')}</strong> ${statusPill(c.status)}<span class="small muted">${ctx.isAdmin() && c.author ? `${esc(c.author)} · ` : ''}${esc(day(c.updated_at))}, ${esc(time(c.updated_at))}</span></button>`).join('')}</div>`, actions: [{ label: 'Cancel', value: null, ghost: true }] });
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
    if (on('[data-ms-new]')) { const r = await people('New message'); if (r?.who[0]) { const { chat: id } = await chat('start', { person: r.who[0] }); await list(); await openChat(id); } return; }
    if (on('[data-ms-group]')) return await group({ people: [], name: '' });
    if (on('[data-ms-edit]')) return await group(S.open);
    if ((x = on('[data-ms-e]'))) { const t = $('[data-ms-text]'); const at = t.selectionStart ?? t.value.length; t.setRangeText(x.dataset.msE, at, t.selectionEnd ?? at, 'end'); t.dispatchEvent(new Event('input')); return; }
    if ((x = on('[data-ms-tool]'))) { if (x.dataset.msTool === 'change') return await pickChange(); const p = $('[data-ms-emoji]'); p.hidden = !p.hidden; x.setAttribute('aria-expanded', String(!p.hidden)); return; }
    if ((x = on('[data-ms-drop]'))) { const k = x.dataset.msDrop; if (k === 'reply' || k === 'about') S[k] = null; else { const [f] = S.files.splice(+k, 1); if (f?.pic) URL.revokeObjectURL(f.pic); } return tray(); }
    if ((x = on('[data-ms-reply]'))) { S.reply = S.msgs.find((m) => m.id === +x.dataset.msReply); tray(); return $('[data-ms-text]').focus(); }
    if ((x = on('[data-ms-del]'))) {
      if (!(await confirmDialog('Take back this message?', 'Its words and files are removed for everybody.', 'Take back'))) return;
      const id = +x.dataset.msDel; await chat('delete', { id }); const m = S.msgs.find((y) => y.id === id); if (m) m.deleted = true; return drawLog();
    }
    if (on('[data-ms-older]')) { const r = await chat('open', { chat: S.id, before: S.msgs[0].id }); S.msgs.unshift(...r.messages); S.older = r.older; return drawLog(); }
    if ((x = on('[data-ms-pic]'))) {
      const p = dialog({ title: x.dataset.name, body: `<p class="ms-full"><img src="${esc(x.dataset.msPic)}" alt="${esc(x.dataset.name)}"></p><p><a href="${esc(x.dataset.msPic)}&download=1" download="${esc(x.dataset.name)}">Download</a></p>`, actions: [{ label: 'Close', value: null }] });
      document.querySelector('dialog.modal:last-of-type')?.classList.add('modal-wide'); await p;
    }
  } catch (err) { showError(err); }
}
