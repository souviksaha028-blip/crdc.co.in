// FILE #763 · My Gallery access: switch the gallery and the image editor on or off · see docs/FILE-MAP.md
/* CRDC Admin — My Gallery access (admin/gallery-access.html, administrator only)
   A switch for all artist collaborators, one for all students, and one for each person. A person's own setting wins
   over the setting of the group. Switching off hides the gallery; the pictures stay and come back when it is on again. */
import { $, esc, showError, toast } from '../components.js';
import { galleryApi, mb } from '../mygallery.js';
import { area } from './shell.js';

const GROUP = { artist: ['All artist collaborators', 'Artist collaborator'], student: ['All students', 'Student'] };
let data; let find = '';

export async function render() {
  document.head.insertAdjacentHTML('beforeend', `<link rel="stylesheet" href="${new URL('../../css/mygallery.css', import.meta.url).href}">`);
  data = await galleryApi('people');
  area().innerHTML = `<p class="muted small">Artist collaborators and students keep their own pictures in My Gallery and change them with the CRDC image editor. The pictures are private: you see them when they are used in work sent for approval.</p>
    <div data-groups></div><label class="small" for="mg-find">Find a person</label> <input id="mg-find" type="search" class="search-input" placeholder="Name or email"><div data-people></div>`;
  draw();
  $('#mg-find').oninput = (e) => { find = e.target.value.trim().toLowerCase(); draw(); };
  area().addEventListener('change', async (e) => {
    const i = e.target.closest('[data-sw]'); if (!i) return;
    const who = i.closest('[data-who]').dataset.who; const now = data.groups[who] || data.people.find((p) => p.id === who);
    const next = { gallery: now.gallery, editor: now.editor, [i.dataset.sw]: i.checked };
    if (i.dataset.sw === 'gallery') next.editor = i.checked;   // the editor goes with the gallery; it can be switched off after
    await save('set', { who, ...next });
  });
  area().addEventListener('click', (e) => { const b = e.target.closest('[data-group-again]'); if (b) save('reset', { who: b.closest('[data-who]').dataset.who }); });
}

async function save(action, body) {
  try { data = await galleryApi(action, body); toast('Saved.', 'success'); } catch (err) { showError(err); }
  draw();
}

const sw = (k, on, label, off = false, hide = false) => `<label class="mg-switch"><input type="checkbox" role="switch" data-sw="${k}" ${on ? 'checked' : ''} ${off ? 'disabled' : ''} ${hide ? `aria-label="${esc(label)}"` : ''}>${hide ? `<span class="small">${k === 'gallery' ? 'Gallery' : 'Editor'}</span>` : `<span>${esc(label)}</span>`}</label>`;

function draw() {
  $('[data-groups]').innerHTML = `<div class="mg-groups">${Object.entries(GROUP).map(([k, [l]]) => `<section class="mg-group" data-who="${k}"><h2 class="h4">${esc(l)}</h2>
      ${sw('gallery', data.groups[k].gallery, 'My Gallery')}${sw('editor', data.groups[k].editor, 'CRDC image editor', !data.groups[k].gallery)}
      <p class="small muted mb-0">Also for people who join later. A person with their own setting below keeps it.</p></section>`).join('')}</div>`;
  const list = data.people.filter((p) => !find || `${p.name} ${p.email}`.toLowerCase().includes(find));
  $('[data-people]').innerHTML = list.length ? `<div class="table-wrap mt-1"><table class="data mg-people"><thead><tr><th>Person</th><th>My Gallery</th><th>Image editor</th><th>Pictures</th><th></th></tr></thead><tbody>
    ${list.map((p) => `<tr data-who="${esc(p.id)}"><td><strong>${esc(p.name)}</strong><div class="small muted">${esc(GROUP[p.kind][1])} · ${esc(p.email || '')}</div></td>
      <td>${sw('gallery', p.gallery, `My Gallery for ${p.name}`, false, true)}</td><td>${sw('editor', p.editor, `Image editor for ${p.name}`, !p.gallery, true)}</td>
      <td class="nw small">${p.pictures}${p.pictures ? ` · ${esc(mb(p.size))}` : ''}</td><td>${p.own ? '<button type="button" class="link small" data-group-again>Use the group setting</button>' : '<span class="small muted">Group setting</span>'}</td></tr>`).join('')}</tbody></table></div>`
    : `<p class="empty">${find ? 'Nobody matches.' : 'No artist collaborators or students yet.'}</p>`;
}
