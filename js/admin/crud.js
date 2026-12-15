// FILE #714 · Generic list + edit panel (helper) · see docs/FILE-MAP.md
/* CRDC Admin — generic list + edit panel for simple tables */
import { $, esc, toast, showError, confirmDialog } from '../components.js';
import { must } from '../database.js';
import { ctx } from './shell.js';
import { table, panel, formHTML, readForm, slugify } from './ui.js';

/**
 * opts: { el, table, select, order:[col,asc], columns, fields, defaults, noun, filter(q) , canCreate, canDelete, beforeSave(v, rec), afterSave(rec), extraActions(rec) }
 * fields may be a function (rec) => fields, to show only what this person may change.
 */
export function crud(opts) {
  let rows = []; let q = '';
  const load = async () => {
    let query = ctx.db.from(opts.table).select(opts.select || '*');
    for (const [c, asc] of opts.order || [['sort', true]]) query = query.order(c, { ascending: asc });
    if (opts.query) query = opts.query(query);
    rows = must(await query);
  };
  const draw = () => {
    const f = rows.filter((r) => !q || JSON.stringify(r).toLowerCase().includes(q));
    $('[data-crud-list]', opts.el).innerHTML = table([...opts.columns.map((c, i) => (i === 0 ? { ...c, html: (r) => `<button class="link strong" data-crud-edit="${r.id}">${c.html ? c.html(r) : esc(r[c.key] ?? '')}</button>` } : c)),
      { label: '', cls: 'right', html: (r) => `${opts.extraActions ? opts.extraActions(r) : ''}${opts.canDelete !== false ? ` <button class="link small danger" data-crud-del="${r.id}">Delete</button>` : ''}` }], f, { empty: `No ${opts.noun}s yet.` });
  };
  const edit = async (id) => {
    const rec = id ? rows.find((r) => r.id === id) : structuredClone(opts.defaults || {});
    const fields = typeof opts.fields === 'function' ? opts.fields(rec) : opts.fields;
    panel({
      title: id ? `Edit ${opts.noun}` : `New ${opts.noun}`, body: formHTML(fields, rec),
      onSave: async (d) => {
        const v = readForm($('[data-scope]', d), fields, id ? {} : rec);
        if ('slug' in v) v.slug = slugify(v.slug || v.title);
        await opts.beforeSave?.(v, rec);
        Object.keys(v).forEach((k) => v[k] === undefined && delete v[k]);
        const saved = must(id ? await ctx.db.from(opts.table).update(v).eq('id', id).select().single() : await ctx.db.from(opts.table).insert(v).select().single());
        await opts.afterSave?.(saved, rec);
        toast('Saved.', 'success'); await load(); draw();
      },
    });
  };
  opts.el.innerHTML = `<div class="flex between">${opts.toolbar || '<span></span>'}<div class="flex"><input type="search" class="search-input" placeholder="Search" data-crud-q>${opts.canCreate !== false ? `<button class="btn small" data-crud-new>New ${esc(opts.noun)}</button>` : ''}</div></div><div data-crud-list class="mt-1"></div>`;
  opts.el.addEventListener('click', async (e) => {
    const ed = e.target.closest('[data-crud-edit]'); if (ed) return edit(ed.dataset.crudEdit);
    if (e.target.closest('[data-crud-new]')) return edit(null);
    const del = e.target.closest('[data-crud-del]');
    if (del && await confirmDialog(`Delete this ${opts.noun}?`, 'This cannot be undone.', 'Delete')) {
      try { must(await ctx.db.from(opts.table).delete().eq('id', del.dataset.crudDel)); await load(); draw(); } catch (err) { showError(err); }
    }
  });
  $('[data-crud-q]', opts.el).oninput = (e) => { q = e.target.value.trim().toLowerCase(); draw(); };
  const api = { reload: async () => { await load(); draw(); }, rows: () => rows, edit };
  return load().then(() => { draw(); return api; });
}
