// FILE #714 · Generic list + edit panel (helper) · see docs/FILE-MAP.md
/* CRDC Admin — generic list + edit panel for simple tables.
   For website content (opts.kind), employees and collaborators edit DRAFTS that the administrator approves
   (see review.js); the administrator edits directly, with version history. */
import { $, esc, fmtDate, toast, showError, confirmDialog, url } from '../components.js';
import { must } from '../database.js';
import { ctx } from './shell.js';
import { table, panel, formHTML, readForm, slugify } from './ui.js';
import { drafts, review, usesDrafts, openDraft, revisionFromUrl, draftBar, draftButtons, wireDraft, requestDelete, historyPanel, statusPill } from './review.js';

/** Columns only the administrator decides (publishing, featuring, order). */
const PUBLISHING = ['status', 'featured', 'sort', 'is_active', 'founders'];

/**
 * opts: { el, table, select, canEdit (false: view only), order:[col,asc], columns, fields, defaults, noun, filter(q) , canCreate, canDelete, beforeSave(v, rec), afterSave(rec), extraActions(rec),
 *         drafts: true (website content: staff save drafts for approval) }
 * fields may be a function (rec) => fields, to show only what this person may change.
 */
export function crud(opts) {
  let rows = []; let mine = [];
  const kind = opts.drafts ? opts.table : null;
  const staff = kind && usesDrafts();
  let query = '';
  const load = async () => {
    let qq = ctx.db.from(opts.table).select(opts.select || '*');
    for (const [c, asc] of opts.order || [['sort', true]]) qq = qq.order(c, { ascending: asc });
    if (opts.query) qq = opts.query(qq);
    rows = must(await qq);
    mine = staff ? await drafts('mine', { kind }) : [];
  };
  const draw = () => {
    const f = rows.filter((r) => !query || JSON.stringify(r).toLowerCase().includes(query));
    const pending = new Map(mine.filter((r) => r.target_id).map((r) => [r.target_id, r]));
    $('[data-crud-mine]', opts.el).innerHTML = mine.length ? `<div class="card mine-drafts"><h3 class="h5">My drafts & submissions</h3>${table([
      { label: opts.noun[0].toUpperCase() + opts.noun.slice(1), html: (r) => `<button class="link strong" data-crud-rev="${r.id}">${esc(r.title || 'Untitled')}</button><div class="small muted">${r.op === 'create' ? 'New' : r.op === 'delete' ? 'Deletion request' : 'Changes'}</div>` },
      { label: 'Status', html: (r) => statusPill(r.status) + (r.admin_feedback && r.status === 'changes_requested' ? `<div class="small">${esc(r.admin_feedback)}</div>` : '') },
      { label: 'Updated', html: (r) => esc(fmtDate(r.updated_at, { dateStyle: 'medium', timeStyle: 'short' })) }], mine)}</div>` : '';
    $('[data-crud-list]', opts.el).innerHTML = table([...opts.columns.map((c, i) => (i === 0 ? { ...c, html: (r) => `<button class="link strong" data-crud-edit="${r.id}">${c.html ? c.html(r) : esc(r[c.key] ?? '')}</button>${pending.has(r.id) ? `<div class="mt-05">${statusPill(pending.get(r.id).status)}</div>` : ''}` } : c)),
      { label: '', cls: 'right', html: (r) => `${opts.extraActions ? opts.extraActions(r) : ''}${kind && ctx.isAdmin() ? ` <button class="link small" data-crud-hist="${r.id}">History</button>` : ''}${opts.canDelete !== false ? ` <button class="link small danger" data-crud-del="${r.id}">${staff ? 'Ask to delete' : 'Delete'}</button>` : ''}` }], f, { empty: `No ${opts.noun}s yet.` });
  };
  const edit = async (id, rev = null) => {
    const live = id ? rows.find((r) => r.id === id) || must(await ctx.db.from(opts.table).select('*').eq('id', id).single()) : null;
    if (staff && id && !rev) rev = await openDraft(kind, id);
    const reviewing = kind && !staff && rev;
    let rec = live ? structuredClone(live) : structuredClone(opts.defaults || {});
    if (rev?.data) rec = { ...rec, ...structuredClone(rev.data) };
    const editable = opts.canEdit !== false && (!staff || rev?.status !== 'pending');
    let fields = typeof opts.fields === 'function' ? opts.fields(rec) : opts.fields;
    if (staff || !editable) fields = fields.map((f) => (f.section ? f : !editable || PUBLISHING.includes(f.key) ? { ...f, type: 'readonly' } : f));
    const collect = async () => {
      const v = readForm($('[data-scope]', d), fields, id ? {} : rec);
      if ('slug' in v) v.slug = slugify(v.slug || v.title);
      await opts.beforeSave?.(v, rec);
      Object.keys(v).forEach((k) => v[k] === undefined && delete v[k]);
      return v;
    };
    const d = panel({
      title: reviewing ? `Review — ${(rec.title || rec.name) || opts.noun}` : rev ? `Draft — ${(rec.title || rec.name) || 'new ' + opts.noun}` : id ? `Edit ${opts.noun}` : `New ${opts.noun}`,
      body: (staff ? draftBar(rev) : reviewing ? `<div class="draft-bar">${statusPill(rev.status)} <span class="small">Correct it if needed, then “Approve & publish”.</span></div>` : '') + formHTML(fields, rec),
      saveLabel: staff ? 'Save draft' : reviewing ? 'Save as admin draft' : 'Save',
      extra: staff ? (editable || rev?.status === 'pending' ? draftButtons(rev) : '') : reviewing ? '<button type="button" class="btn small gold" data-approve>Approve & publish</button>' : (kind && id ? '<button type="button" class="btn ghost small" data-history>History</button>' : ''),
      onSave: !editable ? null : async () => {
        if (staff) { await saveDraft(); toast('Draft saved. Submit it when it is ready.', 'success'); await api.reload(); return; }
        const v = await collect();
        if (reviewing) { await review('admin_draft', { id: rev.id, data: v }); toast('Saved as an administrator draft.', 'success'); return; }
        const saved = must(id ? await ctx.db.from(opts.table).update(v).eq('id', id).select().single() : await ctx.db.from(opts.table).insert(v).select().single());
        await opts.afterSave?.(saved, rec);
        toast('Saved.', 'success'); await load(); draw();
      },
    });
    let saveDraft = null;
    if (staff) saveDraft = wireDraft(d, { getRev: () => rev, setRev: (r) => { rev = r; }, collect, base: id ? { kind, target_id: id } : { kind, op: 'create' }, done: () => { d.close(); d.remove(); api.reload(); } });
    d.addEventListener('click', async (e) => {
      try {
        if (e.target.closest('[data-history]')) await historyPanel(kind, id, { title: `History — ${(rec.title || rec.name) || opts.noun}`, onRestored: () => { d.close(); d.remove(); api.reload(); } });
        if (e.target.closest('[data-approve]')) {
          await review('approve', { id: rev.id, data: await collect() });
          toast('Approved and published.', 'success'); d.close(); d.remove(); location.href = url('admin/approvals.html');
        }
      } catch (err) { showError(err, $('[data-sp-status]', d)); }
    });
  };
  opts.el.innerHTML = `<div class="flex between">${opts.toolbar || '<span></span>'}<div class="flex"><input type="search" class="search-input" placeholder="Search" data-crud-q>${opts.canCreate !== false ? `<button class="btn small" data-crud-new>New ${esc(opts.noun)}</button>` : ''}</div></div><div data-crud-mine class="mt-1"></div><div data-crud-list class="mt-1"></div>`;
  opts.el.addEventListener('click', async (e) => {
    const ed = e.target.closest('[data-crud-edit]'); if (ed) return edit(ed.dataset.crudEdit).catch(showError);
    if (e.target.closest('[data-crud-new]')) return edit(null).catch(showError);
    const rv = e.target.closest('[data-crud-rev]');
    if (rv) { const r = mine.find((x) => x.id === rv.dataset.crudRev); return edit(r.op === 'create' ? null : r.target_id, r).catch(showError); }
    const hi = e.target.closest('[data-crud-hist]');
    if (hi) return historyPanel(kind, hi.dataset.crudHist, { onRestored: () => api.reload() }).catch(showError);
    const del = e.target.closest('[data-crud-del]');
    if (del && staff) {
      try { if (await requestDelete(kind, del.dataset.crudDel, rows.find((r) => r.id === del.dataset.crudDel)?.title || rows.find((r) => r.id === del.dataset.crudDel)?.name || opts.noun)) await api.reload(); } catch (err) { showError(err); }
      return;
    }
    if (del && await confirmDialog(`Delete this ${opts.noun}?`, kind ? 'It is removed from the website. You can recover it later from Pending approvals → Deleted content.' : 'This cannot be undone.', 'Delete')) {
      try { must(await ctx.db.from(opts.table).delete().eq('id', del.dataset.crudDel)); await load(); draw(); } catch (err) { showError(err); }
    }
  });
  $('[data-crud-q]', opts.el).oninput = (e) => { query = e.target.value.trim().toLowerCase(); draw(); };
  const api = { reload: async () => { await load(); draw(); }, rows: () => rows, edit };
  return load().then(async () => {
    draw();
    const r = kind ? await revisionFromUrl() : null;
    if (r && r.kind === kind) edit(r.op === 'create' ? null : r.target_id, r).catch(showError);
    else {
      // Opened from search (?open=<id>): only a row of this list, so another list on the page ignores it.
      const want = new URLSearchParams(location.search).get('open');
      if (want && rows.some((x) => x.id === want)) edit(want).catch(showError);
    }
    return api;
  });
}
