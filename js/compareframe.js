// FILE #556 · A page drawn with one item as it was, or as a submission would make it (before and after view) · see docs/FILE-MAP.md
/* ==========================================================================
   CRDC — a page inside the administrator's before and after view

   js/admin/compare.js opens the real page in a frame with ?compare=<key> and
   keeps the item to show in its own window (window.crdcCompare). Here every
   answer of the data API is given that item in place of the stored one, so the
   page draws itself exactly as visitors would see it. Nothing is saved, and
   the address means nothing outside that view: only a page of this website can
   be the parent.
   ========================================================================== */

/** The item this frame shows: { kind, target, row } (row null: it does not exist), or null for an ordinary page. */
export const compared = (() => {
  try {
    if (window.parent === window) return null;
    const k = new URLSearchParams(location.search).get('compare');
    return (k && window.parent.crdcCompare?.[k]) || null;
  } catch { return null; }   // another website is the parent
})();

/* The view waits until the page has everything it asked for: requests under way are counted here, and js/main.js says when the page is drawn. */
if (compared) {
  const plain = window.fetch.bind(window); compared.busy = 0;
  window.fetch = (...a) => { compared.busy += 1; return plain(...a).finally(() => { compared.busy -= 1; }); };
}

/** Does a row pass the simple filters of a data API address (eq, in, is.null)? Others are left to the server. */
function fits(row, params) {
  for (const [col, cond] of params) {
    if (['select', 'order', 'limit', 'offset', 'or', 'and'].includes(col) || !(col in row)) continue;
    const v = row[col] === null || row[col] === undefined ? null : String(row[col]);
    if (cond.startsWith('eq.') && v !== cond.slice(3)) return false;
    if (cond === 'is.null' && v !== null) return false;
    if (cond === 'not.is.null' && v === null) return false;
    if (cond.startsWith('in.(') && !cond.slice(4, -1).split(',').map((x) => x.replace(/^"|"$/g, '')).includes(v)) return false;
  }
  return true;
}

/** An answer of the data API with the compared item put in, or taken out. */
export async function withCompared(input, init, res) {
  const u = new URL(typeof input === 'string' ? input : input.url, location.href);
  const table = u.pathname.match(/\/rest\/v1\/([a-z_]+)$/)?.[1];
  if (table !== compared.kind || (init?.method || 'GET').toUpperCase() !== 'GET') return res;
  const params = [...u.searchParams];
  let body = null; try { body = await res.clone().json(); } catch { return res; }
  const one = !Array.isArray(body); let rows = one ? (res.ok ? [body] : []) : body;
  if (table === 'site_settings') {
    const row = compared.row === null ? null : { key: compared.target, value: compared.row };
    // An answer may leave the key out (select=value): the address says which setting it is.
    const asked = params.find(([k]) => k === 'key')?.[1];
    if (asked === `eq.${compared.target}`) rows = row ? [row] : [];   // without one the page shows its own standard look
    else { rows = rows.filter((r) => r.key !== compared.target); if (row && fits(row, params)) rows = [row, ...rows]; }
  } else {
    const at = rows.findIndex((r) => r.id === compared.target);
    const row = compared.row && { ...(rows[at] || {}), ...compared.row, id: compared.target };
    const show = row && fits(row, params);
    if (at >= 0) rows = show ? rows.map((r, i) => (i === at ? row : r)) : rows.filter((_, i) => i !== at);
    else if (show) rows = [row, ...rows];
  }
  if (one && !rows.length) return res.ok ? new Response('{"code":"PGRST116","message":"no rows"}', { status: 406, headers: { 'content-type': 'application/json' } }) : res;
  return new Response(JSON.stringify(one ? rows[0] : rows), { status: 200, headers: { 'content-type': 'application/json' } });
}
