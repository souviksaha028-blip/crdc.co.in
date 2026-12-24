// FILE #1021 · API end-to-end test: the site's own Supabase library against the PHP API · see docs/FILE-MAP.md
// Run by api/tests/run.sh. Uses js/vendor/supabase.js exactly as the pages do, so a pass
// means the pages can switch to the PHP API by changing only the address.
import crypto from 'node:crypto';
import assert from 'node:assert/strict';
// The browser copy, loaded as an ES module (run.sh copies it to a .mjs file)
const { createClient } = await import(process.env.SUPABASE_JS);

const BASE = process.env.API_URL;             // e.g. http://127.0.0.1:8099/api
const KEY_SECRET = process.env.RZP_SECRET;
const WEBHOOK_SECRET = process.env.RZP_WEBHOOK_SECRET;
const mysql = (sql) => process.env.MYSQL_EXEC && import('node:child_process').then(({ execFileSync }) =>
  execFileSync('bash', ['-c', `${process.env.MYSQL_EXEC} -N -e "$0"`, sql], { encoding: 'utf8' }).trim());

const client = () => createClient(BASE, 'public-anon-key-not-used', { auth: { persistSession: false, autoRefreshToken: false } });
const MAIL = process.env.MAIL_API;
/** The latest sign-in code emailed to an address (caught by the local mail server). */
const codeFor = async (to, after = 0) => {
  for (let i = 0; i < 20; i++) {
    const list = await (await fetch(`${MAIL}/api/v1/search?query=${encodeURIComponent('to:' + to)}`)).json();
    const msg = (list.messages || []).find((m) => Date.parse(m.Created) >= after && /\d{6}$/.test(m.Subject));
    if (msg) return msg.Subject.match(/(\d{6})$/)[1];
    await new Promise((r) => setTimeout(r, 250));
  }
  throw new Error('no code email arrived');
};
/** Did an email whose subject matches arrive for this address? */
const codeless = async (to, re) => {
  for (let i = 0; i < 20; i++) {
    const list = await (await fetch(`${MAIL}/api/v1/search?query=${encodeURIComponent('to:' + to)}`)).json();
    if ((list.messages || []).some((m) => re.test(m.Subject))) return true;
    await new Promise((r) => setTimeout(r, 250));
  }
  return false;
};
let passed = 0;
const step = async (name, fn) => {
  try { await fn(); passed++; console.log('  ok  ', name); }
  catch (e) { console.log('  FAIL', name); if (e.ctx?.text) console.log('  body:', await e.ctx.text().catch(() => '')); console.log(e); process.exitCode = 1; throw e; }
};
const ok = (r) => {
  if (!r.error) return r.data;
  const err = new Error(`${r.error.code || ''} ${r.error.message}`); err.ctx = r.error.context; throw err;
};

const anon = client(), alice = client(), bob = client(), admin = client();
const pw = 'correct horse 42';
// Registration details every new account gives (first, middle or none, surname, birth date, phone, education, discipline).
const reg = (first, extra = {}) => ({ data: { first_name: first, no_middle_name: true, last_name: 'Tester', birth_date: '1990-04-12', phone: '+91 98765 43210', education: 'Graduate', discipline: 'Painting', ...extra } });
let aliceId, bobId, serviceId, slot, bookingId, uploadPath, emmaPostId;

await step('sign up two customers (auto-confirm) and sign in', async () => {
  aliceId = ok(await alice.auth.signUp({ email: 'alice@example.com', password: pw, options: reg('Alice') })).user.id;
  bobId = ok(await bob.auth.signUp({ email: 'bob@example.com', password: pw, options: reg('Bob') })).user.id;
  const s = ok(await alice.auth.signInWithPassword({ email: 'alice@example.com', password: pw }));
  assert.equal(s.user.id, aliceId);
  assert.equal(s.user.user_metadata.full_name, 'Alice Tester');
  const u = ok(await alice.auth.getUser());
  assert.equal(u.user.email, 'alice@example.com');
});

await step('wrong password and duplicate sign-up are refused safely', async () => {
  const r = await anon.auth.signInWithPassword({ email: 'alice@example.com', password: 'nope-nope' });
  assert.equal(r.error?.code, 'invalid_credentials');
  const d = await anon.auth.signUp({ email: 'alice@example.com', password: pw, options: reg('Alice') });
  assert.equal(d.error, null);                     // no hint that the address has an account
  assert.equal(d.data.session, null);
});

await step('profile row exists; customers see only their own', async () => {
  const mine = ok(await alice.from('profiles').select('id, full_name, role'));
  assert.deepEqual(mine, [{ id: aliceId, full_name: 'Alice Tester', role: 'customer' }]);
  const none = ok(await anon.from('profiles').select('id'));
  assert.equal(none.length, 0);
});

await step('a customer cannot make themselves admin', async () => {
  await alice.from('profiles').update({ role: 'admin' }).eq('id', aliceId);
  const me = ok(await alice.from('profiles').select('role').eq('id', aliceId).single());
  assert.equal(me.role, 'customer');
});

await step('make an admin (database), admin signs in and sees everyone', async () => {
  ok(await admin.auth.signUp({ email: 'admin@example.com', password: pw, options: reg('Admin') }));
  await mysql("UPDATE profiles SET role = 'admin' WHERE email = 'admin@example.com'");
  // Staff sign in in two steps: the password alone only sends a code
  const t0 = Date.now() - 2000;
  const step1 = await admin.auth.signInWithPassword({ email: 'admin@example.com', password: pw });
  assert.equal(step1.error?.code, 'mfa_required');
  assert.equal(step1.data.session, null);
  const code = await codeFor('admin@example.com', t0);
  ok(await admin.auth.verifyOtp({ email: 'admin@example.com', token: code, type: 'email' }));
  const all = ok(await admin.from('profiles').select('id', { count: 'exact' }));
  assert.equal(all.length, 3);
  assert.equal(ok(await admin.rpc('is_admin')), true);
  assert.equal(ok(await alice.rpc('is_admin')), false);
});

await step('admin creates a service and opening hours; public can read active services', async () => {
  const svc = ok(await admin.from('services').insert({ slug: 'consult', title: 'Consultation', duration_min: 60, price_paise: 150000, modes: ['online'], sac: '998311', gst_rate: 18 }).select().single());
  serviceId = svc.id;
  const rules = [0, 1, 2, 3, 4, 5, 6].map((weekday) => ({ weekday, start_time: '10:00', end_time: '18:00' }));
  ok(await admin.from('availability_rules').insert(rules));
  const pub = ok(await anon.from('services').select('id, title, modes, price_paise').eq('is_active', true));
  assert.deepEqual(pub, [{ id: serviceId, title: 'Consultation', modes: ['online'], price_paise: 150000 }]);
  const denied = await alice.from('services').insert({ slug: 'x', title: 'x', modes: [] });
  assert.ok(denied.error, 'customer must not create services');
});

await step('filters, ordering, ranges and counts behave like Supabase', async () => {
  ok(await admin.from('service_categories').insert([{ slug: 'b', title: 'B', sort: 2 }, { slug: 'a', title: 'A', sort: 1 }, { slug: 'c', title: 'C', sort: 3, is_active: false }]));
  const r = await anon.from('service_categories').select('slug', { count: 'exact' }).order('sort', { ascending: false }).range(0, 0);
  assert.deepEqual(ok(r), [{ slug: 'b' }]);         // inactive 'c' is hidden from visitors
  assert.equal(r.count, 2);
  assert.equal((await admin.from('service_categories').select('slug', { count: 'exact', head: true })).count, 3);
  const f = ok(await anon.from('service_categories').select('slug').in('slug', ['a', 'b', 'c']).or('sort.eq.1,sort.eq.2').order('slug'));
  assert.deepEqual(f.map((x) => x.slug), ['a', 'b']);
  const m = await anon.from('service_categories').select('slug').eq('slug', 'zzz').maybeSingle();
  assert.equal(m.data, null); assert.equal(m.error, null);
});

await step('open slots are listed in the studio time zone', async () => {
  const d = new Date(Date.now() + 3 * 86400e3).toISOString().slice(0, 10);
  const slots = ok(await anon.rpc('get_available_slots', { p_service: serviceId, p_date: d }));
  assert.ok(slots.length > 5, 'expected several free slots');
  slot = slots[0].starts_at;
  assert.match(slot, /T04:30:00(\.0+)?(\+00:00|Z)$/);     // 10:00 IST
});

await step('booking: pay, verify signature, confirm, invoice', async () => {
  const r = ok(await alice.functions.invoke('payments-create', { body: { purpose: 'booking', service_id: serviceId, starts_at: slot, mode: 'online', name: 'Alice' } }));
  bookingId = r.booking.id;
  assert.equal(r.checkout.amount, 150000);
  const order = r.checkout.order_id, pay = 'pay_' + order.slice(6);
  const sig = crypto.createHmac('sha256', KEY_SECRET).update(`${order}|${pay}`).digest('hex');
  const bad = await alice.functions.invoke('payments-verify', { body: { razorpay_order_id: order, razorpay_payment_id: pay, razorpay_signature: 'f'.repeat(64) } });
  assert.ok(bad.error, 'a forged signature must fail');
  const v = ok(await alice.functions.invoke('payments-verify', { body: { razorpay_order_id: order, razorpay_payment_id: pay, razorpay_signature: sig } }));
  assert.equal(v.booking.status, 'confirmed');
  const b = ok(await alice.from('bookings').select('status, payment_status, services(title)').eq('id', bookingId).single());
  assert.deepEqual(b, { status: 'confirmed', payment_status: 'paid', services: { title: 'Consultation' } });
  const inv = ok(await alice.from('invoices').select('number, total_paise'));
  assert.equal(inv.length, 1);
  assert.match(inv[0].number, /^CRDC\/\d{4}-\d{2}\/\d{5}$/);
});

await step('the same slot cannot be booked twice', async () => {
  const r = await bob.functions.invoke('payments-create', { body: { purpose: 'booking', service_id: serviceId, starts_at: slot, mode: 'online' } });
  assert.ok(r.error, 'second booking must fail');
  const j = await r.error.context.json();
  assert.equal(j.code, 'SLOT_UNAVAILABLE');
});

await step('webhook: bad signature refused, good one confirms a second booking', async () => {
  const d = new Date(Date.now() + 4 * 86400e3).toISOString().slice(0, 10);
  const s2 = ok(await anon.rpc('get_available_slots', { p_service: serviceId, p_date: d }))[1].starts_at;
  const r = ok(await bob.functions.invoke('payments-create', { body: { purpose: 'booking', service_id: serviceId, starts_at: s2, mode: 'online' } }));
  const order = r.checkout.order_id;
  const body = JSON.stringify({ event: 'payment.captured', payload: { payment: { entity: { id: 'pay_' + order.slice(6), order_id: order, amount: 150000, currency: 'INR', method: 'card', status: 'captured' } } } });
  const post = (sig) => fetch(`${BASE}/functions/v1/razorpay-webhook`, { method: 'POST', headers: { 'Content-Type': 'application/json', 'X-Razorpay-Signature': sig }, body });
  assert.equal((await post('bad')).status, 401);
  const res = await post(crypto.createHmac('sha256', WEBHOOK_SECRET).update(body).digest('hex'));
  assert.equal(res.status, 200);
  const b = ok(await bob.from('bookings').select('status').eq('id', r.booking.id).single());
  assert.equal(b.status, 'confirmed');
});

await step('customers cannot see each other\'s bookings or payments', async () => {
  const seen = ok(await bob.from('bookings').select('id').eq('id', bookingId));
  assert.equal(seen.length, 0);
  const pays = ok(await bob.from('payments').select('user_id'));
  assert.ok(pays.every((p) => p.user_id === bobId));
  const del = ok(await bob.from('bookings').delete().eq('id', bookingId).select());
  assert.equal(del.length, 0);
});

await step('admin refund goes through Razorpay and marks the payment refunded', async () => {
  const p = ok(await admin.from('payments').select('id').eq('ref_id', bookingId).single());
  const denied = await alice.functions.invoke('admin-refund', { body: { payment_id: p.id } });
  assert.ok(denied.error, 'customers cannot refund');
  ok(await admin.functions.invoke('admin-refund', { body: { payment_id: p.id } }));
  const after = ok(await admin.from('payments').select('status').eq('id', p.id).single());
  assert.equal(after.status, 'refunded');
});

await step('enquiry form: bot check required, then saved and visible to staff only', async () => {
  const bad = await anon.functions.invoke('submit-form', { body: { type: 'request', kind: 'enquiry', name: 'Visitor', email: 'v@example.com', data: { message: 'Hello' }, captcha_token: 'bad-token' } });
  assert.ok(bad.error, 'a failed bot check must be refused');
  const used = await anon.functions.invoke('submit-form', { body: { type: 'request', kind: 'commission', name: 'Visitor', email: 'v@example.com', data: { message: 'Hello' }, captcha_token: 'used-token' } });
  const uj = await used.error.context.json();
  assert.equal(uj.code, 'captcha_failed'); assert.match(uj.error, /timeout-or-duplicate/, 'Cloudflare\'s reason is shown, so the page can ask once more');
  assert.equal(await mysql("SELECT COUNT(*) FROM audit_log WHERE action = 'form.captcha_failed'"), '2', 'and recorded for the administrator');
  ok(await anon.functions.invoke('submit-form', { body: { type: 'request', kind: 'enquiry', name: 'Visitor', email: 'v@example.com', data: { message: 'Hello' }, captcha_token: 'good-token' } }));
  const staff = ok(await admin.from('requests').select('kind, code'));
  assert.equal(staff.length, 1);
  assert.match(staff[0].code, /^CRDC-R-\d{2}-/);
  assert.equal(ok(await bob.from('requests').select('id')).length, 0);
});

await step('uploads: own folder only; signed links; list; files never run as pages', async () => {
  // How the pages will send files (stage 4): the bytes, not the Blob (see Storage.php upload)
  const blob = new Blob(['%PDF-1.4 test'], { type: 'application/pdf' });
  const asBlob = await alice.storage.from('uploads').upload(`${aliceId}/blob.pdf`, blob);
  assert.match(asBlob.error?.message || '', /arrayBuffer/, 'a bare Blob gets a clear message');
  const named = new FormData(); named.append('file', blob, 'named.pdf');
  ok(await alice.storage.from('uploads').upload(`${aliceId}/named.pdf`, named));
  const f = await blob.arrayBuffer();
  uploadPath = `${aliceId}/brief.pdf`;
  ok(await alice.storage.from('uploads').upload(uploadPath, f, { contentType: 'application/pdf', upsert: false }));
  const dup = await alice.storage.from('uploads').upload(uploadPath, f);
  assert.ok(dup.error, 'no overwrite without upsert');
  const other = await alice.storage.from('uploads').upload(`${bobId}/x.pdf`, f);
  assert.ok(other.error, 'cannot write into another customer\'s folder');
  ok(await anon.storage.from('uploads').upload('anon/visitor.pdf', f));
  const sneaky = await anon.storage.from('uploads').upload('anon/../x.pdf', f);
  assert.ok(sneaky.error, 'path tricks refused');
  const list = ok(await alice.storage.from('uploads').list(aliceId, { limit: 100, sortBy: { column: 'created_at', order: 'desc' } }));
  assert.deepEqual(list.map((x) => x.name).sort(), ['brief.pdf', 'named.pdf']);
  assert.ok(list.every((x) => x.metadata.size === 13 && x.metadata.mimetype === 'application/pdf'));
  assert.equal((await bob.storage.from('uploads').createSignedUrl(uploadPath, 60)).error?.message ? 'refused' : 'allowed', 'refused');
  const url = ok(await alice.storage.from('uploads').createSignedUrl(uploadPath, 60)).signedUrl;
  const got = await fetch(url);
  assert.equal(got.status, 200);
  assert.equal(await got.text(), '%PDF-1.4 test');
  assert.equal(got.headers.get('x-content-type-options'), 'nosniff');
  assert.match(got.headers.get('content-security-policy'), /sandbox/);
  const staffUrl = ok(await admin.storage.from('uploads').createSignedUrl('anon/visitor.pdf', 60)).signedUrl;
  assert.equal((await fetch(staffUrl)).status, 200);
  const forged = await fetch(url.replace(/token=[^&]+/, 'token=abc'));
  assert.equal(forged.status, 400);
  ok(await admin.storage.from('media').upload('2026-12/page.html', new TextEncoder().encode('<script>alert(1)</script>'), { contentType: 'text/html' }));
  const html = await fetch(admin.storage.from('media').getPublicUrl('2026-12/page.html').data.publicUrl);
  assert.equal(html.headers.get('content-type'), 'application/octet-stream');
  assert.match(html.headers.get('content-disposition'), /^attachment/);
  const noMedia = await alice.storage.from('media').upload('2026-12/x.png', f);
  assert.ok(noMedia.error, 'customers cannot write to media');
});

await step('sign out ends the session everywhere; refresh token rotates', async () => {
  const s = ok(await bob.auth.signInWithPassword({ email: 'bob@example.com', password: pw })).session;
  const r = ok(await bob.auth.refreshSession({ refresh_token: s.refresh_token })).session;
  assert.notEqual(r.refresh_token, s.refresh_token);
  const reuse = await client().auth.refreshSession({ refresh_token: s.refresh_token });
  assert.ok(reuse.error, 'an old refresh token must not work again');
  const token = r.access_token;
  ok(await bob.auth.signOut());
  const res = await fetch(`${BASE}/rest/v1/bookings?select=id`, { headers: { Authorization: `Bearer ${token}`, apikey: 'x' } });
  assert.deepEqual(await res.json(), []);
});

await step('sign in with a one-time email code', async () => {
  const carol = client();
  ok(await carol.auth.signInWithOtp({ email: 'carol@example.com', options: { data: { full_name: 'Carol' } } }));
  const code = await codeFor('carol@example.com');
  const wrong = await carol.auth.verifyOtp({ email: 'carol@example.com', token: code === '000000' ? '111111' : '000000', type: 'email' });
  assert.equal(wrong.error?.code, 'otp_expired', 'a wrong code is refused');
  const s = ok(await carol.auth.verifyOtp({ email: 'carol@example.com', token: code, type: 'email' }));
  assert.equal(s.user.email, 'carol@example.com');
  const me = ok(await carol.from('profiles').select('full_name, role').single());
  assert.deepEqual(me, { full_name: 'Carol', role: 'customer' });
  const again = await client().auth.verifyOtp({ email: 'carol@example.com', token: code, type: 'email' });
  assert.ok(again.error, 'a code works only once');
  const noAccount = await anon.auth.signInWithOtp({ email: 'nobody@example.com', options: { shouldCreateUser: false } });
  assert.equal(noAccount.error, null);   // same answer, no account made, no email sent
  assert.equal(await mysql("SELECT COUNT(*) FROM users WHERE email = 'nobody@example.com'"), '0');
});

await step('staff cannot sign in with a code alone', async () => {
  const t0 = Date.now();
  ok(await anon.auth.signInWithOtp({ email: 'admin@example.com', options: { shouldCreateUser: false } }));
  await new Promise((r) => setTimeout(r, 1500));
  const list = await (await fetch(`${MAIL}/api/v1/search?query=${encodeURIComponent('to:admin@example.com')}`)).json();
  assert.equal(list.messages.filter((m) => Date.parse(m.Created) >= t0 - 500).length, 0, 'no code is sent for a code-only staff sign-in');
  const wrongPw = await client().auth.signInWithPassword({ email: 'admin@example.com', password: 'wrong password!' });
  assert.equal(wrongPw.error?.code, 'invalid_credentials', 'a wrong password sends no code');
});

await step('Face ID / fingerprint: add a passkey, sign in with it, replays and other sites refused', async () => {
  const ORIGIN = new URL(BASE).origin, RP = new URL(BASE).hostname;
  const sha = (b) => crypto.createHash('sha256').update(b).digest();
  const b64u = (b) => Buffer.from(b).toString('base64url');
  // Tiny CBOR encoder: enough for a "none" attestation and a COSE key
  const head = (mt, n) => n < 24 ? Buffer.from([mt << 5 | n]) : n < 256 ? Buffer.from([mt << 5 | 24, n]) : Buffer.from([mt << 5 | 25, n >> 8, n & 255]);
  const cbor = (v) => {
    if (Buffer.isBuffer(v)) return Buffer.concat([head(2, v.length), v]);
    if (typeof v === 'string') { const b = Buffer.from(v); return Buffer.concat([head(3, b.length), b]); }
    if (typeof v === 'number') return v >= 0 ? head(0, v) : head(1, -1 - v);
    if (v instanceof Map) return Buffer.concat([head(5, v.size), ...[...v].flatMap(([k, x]) => [cbor(k), cbor(x)])]);
    throw new Error('cbor');
  };
  const { privateKey, publicKey } = crypto.generateKeyPairSync('ec', { namedCurve: 'P-256' });
  const jwk = publicKey.export({ format: 'jwk' });
  const credId = crypto.randomBytes(16);
  const api = async (path, body, token, origin = ORIGIN) => {
    const r = await fetch(`${BASE}/auth/v1/passkey/${path}`, { method: body === undefined ? 'GET' : 'POST',
      headers: { 'Content-Type': 'application/json', apikey: 'x', Origin: origin, ...(token ? { Authorization: `Bearer ${token}` } : {}) },
      body: body === undefined ? undefined : JSON.stringify(body) });
    return { status: r.status, data: await r.json() };
  };
  const dave = client();
  const s = ok(await dave.auth.signUp({ email: 'dave@example.com', password: pw, options: reg('Dave') }));
  const token = s.session.access_token;

  assert.equal((await api('register/options', {})).status, 401, 'adding a passkey needs a signed-in account');
  assert.equal((await api('register/options', {}, token)).status, 403, 'Face ID is for the administrator only');
  // Dave becomes the administrator: a passkey sign-in needs no emailed code (the device checked face/finger)
  await mysql("UPDATE profiles SET role = 'admin' WHERE email = 'dave@example.com'");
  const o = (await api('register/options', {}, token)).data;
  assert.equal(o.rp.id, RP);
  const cose = new Map([[1, 2], [3, -7], [-1, 1], [-2, Buffer.from(jwk.x, 'base64url')], [-3, Buffer.from(jwk.y, 'base64url')]]);
  const regAuth = Buffer.concat([sha(RP), Buffer.from([0x45, 0, 0, 0, 0]), Buffer.alloc(16), Buffer.from([0, credId.length]), credId, cbor(cose)]);
  const regClient = Buffer.from(JSON.stringify({ type: 'webauthn.create', challenge: o.challenge, origin: ORIGIN }));
  const added = await api('register/verify', { id: b64u(credId), name: 'Test phone', clientDataJSON: b64u(regClient),
    attestationObject: b64u(cbor(new Map([['fmt', 'none'], ['attStmt', new Map()], ['authData', regAuth]]))) }, token);
  assert.equal(added.status, 200, JSON.stringify(added.data));
  assert.equal((await api('list', undefined, token)).data.length, 1);
  assert.equal((await alice.from('passkeys').select('*')).error != null || (await alice.from('passkeys').select('*')).data.length === 0, true, 'passkeys are not readable through the REST API');

  let count = 0;
  const assertion = async (origin = ORIGIN, flags = 0x05) => {
    const lo = (await api('login/options', {}, null, origin)).data;
    const cd = Buffer.from(JSON.stringify({ type: 'webauthn.get', challenge: lo.challenge, origin }));
    const ad = Buffer.concat([sha(RP), Buffer.from([flags]), Buffer.from([0, 0, 0, ++count])]);
    const sig = crypto.sign('sha256', Buffer.concat([ad, sha(cd)]), privateKey);
    return { id: b64u(credId), clientDataJSON: b64u(cd), authenticatorData: b64u(ad), signature: b64u(sig) };
  };
  const a1 = await assertion();
  const r1 = await api('login/verify', a1);
  assert.equal(r1.status, 200, JSON.stringify(r1.data));
  const viaKey = client();
  ok(await viaKey.auth.setSession({ access_token: r1.data.access_token, refresh_token: r1.data.refresh_token }));
  assert.equal(ok(await viaKey.auth.getUser()).user.email, 'dave@example.com');
  assert.equal(ok(await viaKey.rpc('is_admin')), true);

  assert.notEqual((await api('login/verify', a1)).status, 200, 'the same signed answer cannot be used twice');
  assert.equal((await api('login/options', {}, null, 'https://evil.example')).status, 400, 'other websites are refused');
  assert.notEqual((await api('login/verify', await assertion(ORIGIN, 0x01))).status, 200, 'no face/finger/PIN check = refused');
  const forged = await assertion(); forged.signature = b64u(crypto.sign('sha256', Buffer.from('x'), crypto.generateKeyPairSync('ec', { namedCurve: 'P-256' }).privateKey));
  assert.notEqual((await api('login/verify', forged)).status, 200, 'a signature from another key is refused');

  const bobKeys = (await api('list', undefined, (await bob.auth.getSession()).data.session?.access_token)).data;
  assert.ok(!Array.isArray(bobKeys) || bobKeys.length === 0, 'others cannot see the passkey');
  const id = (await api('list', undefined, r1.data.access_token)).data[0].id;
  await api('delete', { id }, r1.data.access_token);
  assert.equal((await api('list', undefined, r1.data.access_token)).data.length, 0);
});

// ===================================================================== roles & permissions ==
// Three accounts: the administrator (Erin), an employee (Emma) and a collaborator (Colin).
const boss = client(), emma = client(), colin = client();
const EMMA_PW = 'emma initial 1', COLIN_PW = 'colin initial 1';
let emmaId, colinId, bossId;
/** Staff sign in: password, then the emailed code. */
const staffSignIn = async (c, email, password) => {
  const t0 = Date.now() - 300;
  const first = await c.auth.signInWithPassword({ email, password });
  assert.equal(first.error?.code, 'mfa_required', `${email}: ${first.error?.message}`);
  return ok(await c.auth.verifyOtp({ email, token: await codeFor(email, t0), type: 'email' }));
};
const manage = (c, body) => c.functions.invoke('staff-manage', { body });
const denied = async (r, why) => { const res = await r; assert.ok(res.error, why); return res; };
const changedRows = async (r) => ok(await r).length;
const drafts = (c, body) => c.functions.invoke('drafts', { body });
const review = (c, body) => c.functions.invoke('review', { body });

await step('administrator: creates an employee and a collaborator with an initial password', async () => {
  ok(await boss.auth.signUp({ email: 'erin@example.com', password: pw, options: reg('Erin') }));
  await mysql("UPDATE profiles SET role = 'admin' WHERE email = 'erin@example.com'");
  bossId = (await staffSignIn(boss, 'erin@example.com', pw)).user.id;

  await denied(manage(alice, { action: 'list' }), 'a customer cannot open roles & permissions');
  const cat = ok(await manage(boss, { action: 'catalog' }));
  assert.deepEqual(cat.slice(0, 9).map((c) => c.label), ['Content & Posts', 'Daily Journal', 'Research', 'Bookings', 'Booking Availability', 'Consultant Assignment', 'Requests & Quotes', 'Payment Links', 'Artwork Management']);

  await denied(manage(boss, { action: 'create', email: 'emma@example.com', full_name: 'Emma', staff_type: 'employee', password: EMMA_PW, password_confirm: 'different 123' }), 'passwords must match');
  await denied(manage(boss, { action: 'create', email: 'emma@example.com', full_name: 'Emma', staff_type: 'employee', password: 'short' }), 'weak passwords are refused');
  await denied(manage(boss, { action: 'create', email: 'alice@example.com', full_name: 'Alice', staff_type: 'employee', password: 'some password 1' }), 'an existing account keeps its own password');
  const t1 = Date.now() - 1000;
  const e = ok(await manage(boss, { action: 'create', email: 'Emma@Example.com', full_name: 'Emma', designation: 'Studio manager', staff_type: 'employee', password: EMMA_PW, password_confirm: EMMA_PW,
    permissions: ['content.view', 'content.create', 'content.edit_own', 'research.view', 'bookings.view', 'bookings.approve', 'orders.view', 'orders.status',
      'requests.view', 'requests.quote_create', 'requests.quote_edit', 'nonsense', 'staff.manage'] }));
  emmaId = e.person.id;
  assert.equal(e.created, true);
  assert.deepEqual(e.person.permissions, ['content.view', 'content.create', 'content.edit_own', 'research.view', 'bookings.view', 'bookings.approve',
    'requests.view', 'requests.quote_create', 'requests.quote_edit', 'orders.view', 'orders.status'], 'unknown permissions are dropped');
  const c = ok(await manage(boss, { action: 'create', email: 'colin@example.com', full_name: 'Colin', designation: 'Writer', staff_type: 'collaborator', password: COLIN_PW,
    permissions: ['content.create', 'content.edit_own'] }));
  colinId = c.person.id;
  assert.equal(c.person.staff_type, 'collaborator');
  await denied(manage(boss, { action: 'create', email: 'colin@example.com', full_name: 'Colin', staff_type: 'collaborator', password: COLIN_PW }), 'no duplicate accounts');

  const hash = await mysql("SELECT password_hash FROM users WHERE email = 'emma@example.com'");
  assert.match(hash, /^\$2y\$/, 'only a bcrypt hash is stored');
  assert.ok(!hash.includes(EMMA_PW));
  let mail;
  for (let i = 0; i < 20 && !mail; i++) {
    const list = await (await fetch(`${MAIL}/api/v1/search?query=${encodeURIComponent('to:emma@example.com')}`)).json();
    const m = (list.messages || []).find((x) => Date.parse(x.Created) >= t1 && /administration account/.test(x.Subject));
    if (m) mail = (await (await fetch(`${MAIL}/api/v1/message/${m.ID}`)).json()).HTML; else await new Promise((res) => setTimeout(res, 250));
  }
  assert.ok(mail && /admin\/login\.html/.test(mail), 'a welcome email with the sign-in link');
  assert.ok(!mail.includes(EMMA_PW), 'the password is never emailed');
  const people = ok(await manage(boss, { action: 'list' }));
  assert.deepEqual(people.filter((p) => !p.is_admin).map((p) => [p.email, p.staff_type, p.is_active]).sort(),
    [['colin@example.com', 'collaborator', true], ['emma@example.com', 'employee', true]]);
  assert.equal(JSON.stringify(people).includes('password_hash'), false);

  // The administrator's own bank and payment details
  ok(await boss.from('site_settings').upsert([{ key: 'tax', value: { legal_name: 'CRDC', gstin: '', account_name: 'CRDC', bank_name: 'SBI', account_no: '123456789012', ifsc: 'SBIN0001234', upi: 'crdc@sbi' } },
    { key: 'payment_details', value: { bank_details: 'CRDC, SBI, 123456789012, SBIN0001234', payment_link: '', note: 'Advance is non-refundable.' } }]));
});

await step('employee: signs in with email, password and code; sees only what was given', async () => {
  await staffSignIn(emma, 'emma@example.com', EMMA_PW);
  const me = ok(await emma.functions.invoke('my-access', { body: {} }));
  assert.equal(me.is_admin, false);
  assert.deepEqual(me.password, { pending_at: null, decided: null, decided_at: null }, 'they work with the password they were given');
  assert.deepEqual(me.permissions.filter((p) => p.startsWith('orders.')), ['orders.view', 'orders.status']);
  await denied(emma.functions.invoke('change-password', { body: { current_password: 'wrong one 123', new_password: 'emma own password 2' } }), 'current password required');
  ok(await emma.functions.invoke('change-password', { body: { current_password: EMMA_PW, new_password: 'emma own password 2' } }));
  assert.ok(ok(await emma.functions.invoke('my-access', { body: {} })).password.pending_at, 'the change waits for the administrator');
  assert.equal((await client().auth.signInWithPassword({ email: 'emma@example.com', password: 'emma own password 2' })).error?.code, 'invalid_credentials', 'and does not work yet');
  await denied(emma.auth.updateUser({ password: 'around the back 9' }), 'no way around the approval');
  const pwOf = async (id) => ok(await manage(boss, { action: 'list' })).find((p) => p.id === id).password;
  assert.equal(ok(await manage(boss, { action: 'password_show', user_id: emmaId })).password, EMMA_PW, 'the administrator can look up the password they gave');
  assert.ok(!(await mysql(`SELECT given_enc FROM staff_passwords WHERE user_id = '${emmaId}'`)).includes('emma'), 'kept encrypted');
  await denied(manage(emma, { action: 'password_show', user_id: colinId }), 'only the administrator');
  await denied(manage(boss, { action: 'password_decide', user_id: emmaId, request_id: colinId, approve: true }), 'the answer belongs to one request');
  const wait1 = (await pwOf(emmaId)).pending;
  assert.equal(wait1.how, 'change');
  ok(await manage(boss, { action: 'password_decide', user_id: emmaId, request_id: wait1.id, approve: true }));
  assert.equal((await pwOf(emmaId)).given, false, 'approved: the given password is gone');
  await denied(manage(boss, { action: 'password_show', user_id: emmaId }), 'their own password is locked');
  assert.ok((await emma.functions.invoke('my-access', { body: {} })).error, 'signed out everywhere');
  await staffSignIn(emma, 'emma@example.com', 'emma own password 2');
  assert.equal((await client().auth.signInWithPassword({ email: 'emma@example.com', password: EMMA_PW })).error?.code, 'invalid_credentials', 'old password no longer works');

  // Administrator-only: roles & permissions, passwords and Face ID, bank & payment details
  await denied(manage(emma, { action: 'list' }), 'employees cannot open roles & permissions');
  await denied(manage(emma, { action: 'update', user_id: emmaId, permissions: ['content.publish'] }), 'or give themselves more');
  assert.ok((await emma.from('profiles').update({ permissions: 'content.publish,content.edit_all' }).eq('id', emmaId)).error, 'not through the data API either');
  assert.ok((await emma.from('profiles').update({ is_active: true, role: 'admin' }).eq('id', emmaId)).error);
  assert.equal(await changedRows(emma.from('profiles').update({ full_name: 'Hacked' }).eq('id', bossId).select()), 0, 'cannot change anyone else');
  assert.equal(await changedRows(emma.from('role_permissions').select('*')), 0);
  assert.equal(await changedRows(emma.from('audit_log').select('*')), 0);
  const tax = ok(await emma.from('site_settings').select('value').eq('key', 'tax').single()).value;
  assert.equal(tax.legal_name, 'CRDC');
  for (const k of ['account_no', 'ifsc', 'upi', 'bank_name', 'account_name']) assert.equal(tax[k], undefined, `bank field ${k} is hidden`);
  assert.deepEqual(ok(await emma.from('site_settings').select('value').eq('key', 'payment_details').single()).value, { note: 'Advance is non-refundable.' });
  await denied(emma.from('site_settings').select('key').ilike('value', '%1234%'), 'cannot search inside settings to guess bank details');
  assert.ok((await emma.from('site_settings').update({ value: { bank_details: 'Mine' } }).eq('key', 'payment_details').select()).data?.length !== 1, 'cannot change payment details');
  assert.ok((await emma.from('site_settings').upsert({ key: 'payment_details', value: { bank_details: 'Mine' } })).error);
  assert.equal(JSON.parse(await mysql("SELECT value FROM site_settings WHERE `key` = 'payment_details'")).bank_details, 'CRDC, SBI, 123456789012, SBIN0001234');
  const token = (await emma.auth.getSession()).data.session.access_token;
  const pk = await fetch(`${BASE}/auth/v1/passkey/register/options`, { method: 'POST', headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${token}` }, body: '{}' });
  assert.equal(pk.status, 403, 'Face ID is administrator-only');
  const pay = await mysql(`SELECT id FROM payments WHERE ref_id = '${bookingId}'`);
  await denied(emma.functions.invoke('admin-refund', { body: { payment_id: pay } }), 'refunds are administrator-only');
  assert.equal(ok(await emma.from('payments').select('raw')).every((p) => p.raw === null), true, 'raw payment data hidden');
});

/** The newest reset email to an address since t0: its link. */
const resetLink = async (to, t0) => {
  for (let i = 0; i < 40; i++) {
    const list = await (await fetch(`${MAIL}/api/v1/search?query=${encodeURIComponent('to:' + to)}`)).json();
    const m = (list.messages || []).find((x) => Date.parse(x.Created) >= t0 && /Reset your CRDC password/.test(x.Subject));
    if (m) return (await (await fetch(`${MAIL}/api/v1/message/${m.ID}`)).json()).HTML.match(/href="([^"]+)"/)[1].replace(/&amp;/g, '&');
    await new Promise((res) => setTimeout(res, 250));
  }
  return null;
};

await step('forgot password: each account opens its own window; staff wait for approval, nobody is signed in by the link', async () => {
  const SITE = BASE.replace(/\/api$/, '');
  const anon = client();
  const ask = async (email, page) => { const t0 = Date.now() - 300; ok(await anon.auth.resetPasswordForEmail(email, { redirectTo: SITE + page })); return resetLink(email, t0); };
  const use = (body) => client().functions.invoke('team-reset', { body });
  const link = await ask('colin@example.com', '/customer/reset.html');   // asked on the visitors' page
  assert.match(link, /\/collaborator\/reset\.html#t=/, 'a collaborator gets the collaborator window');
  const token = link.split('#t=')[1];
  const old = await fetch(`${BASE}/auth/v1/verify?token=${token}&type=recovery&redirect_to=${encodeURIComponent(SITE + '/customer/reset.html')}`, { redirect: 'manual' });
  assert.ok(!/access_token/.test(old.headers.get('location')) && /collaborator\/reset\.html/.test(old.headers.get('location')), 'the link never signs them in');
  assert.equal(ok(await use({ token })).window, 'collab');
  await denied(use({ token, password: 'short' }), 'weak passwords are refused');
  assert.equal(ok(await use({ token, password: 'colin chose this 5' })).pending, true);
  await denied(use({ token, password: 'colin chose this 6' }), 'a link works once');
  const st = async () => ok(await manage(boss, { action: 'list' })).find((p) => p.id === colinId).password;
  const wait = (await st()).pending;
  assert.equal(wait.how, 'reset');
  assert.equal(ok(await boss.functions.invoke('my-access', { body: {} })).password_requests, 1);
  ok(await manage(boss, { action: 'password_decide', user_id: colinId, request_id: wait.id, approve: false }));
  assert.equal((await client().auth.signInWithPassword({ email: 'colin@example.com', password: 'colin chose this 5' })).error?.code, 'invalid_credentials', 'declined: the new one never works');
  assert.equal(ok(await manage(boss, { action: 'password_show', user_id: colinId })).password, COLIN_PW, 'the given one stays');

  assert.match(await ask('erin@example.com', '/customer/reset.html'), /\/admin\/administrator-reset\.html#t=/, 'the administrator window');
  const bobLink = await ask('bob@example.com', '/customer/reset.html');
  assert.match(bobLink, /auth\/v1\/verify.*customer/, 'a visitor keeps the visitor window');
  assert.equal(await mysql(`SELECT COUNT(*) FROM staff_passwords WHERE pending_id IS NOT NULL`), '0');

  // The administrator gives a new password, and holds an account
  ok(await manage(boss, { action: 'password_set', user_id: colinId, password: 'given again 77' }));
  assert.equal((await client().auth.signInWithPassword({ email: 'colin@example.com', password: COLIN_PW })).error?.code, 'invalid_credentials');
  ok(await manage(boss, { action: 'password_set', user_id: colinId, password: COLIN_PW }));
  const list = await (await fetch(`${MAIL}/api/v1/search?query=${encodeURIComponent('to:colin@example.com')}`)).json();
  for (const m of list.messages) { const h = (await (await fetch(`${MAIL}/api/v1/message/${m.ID}`)).json()).HTML; assert.ok(!h.includes(COLIN_PW) && !h.includes('given again 77'), 'no email holds a password'); }
  assert.ok(!(await mysql("SELECT GROUP_CONCAT(COALESCE(detail, '')) FROM audit_log")).includes('given again 77'), 'nor the activity log');
  await denied(manage(boss, { action: 'password_show', user_id: bossId }), 'not for the administrator account');
});

await step('employee: every action is checked on the server, one by one', async () => {
  // Content: view + create + edit own, always as drafts. Nothing reaches the website without the administrator.
  const bossDraft = ok(await boss.from('entries').insert({ collection: 'concepts', slug: 'boss-draft', title: 'Boss draft', status: 'draft', author_id: bossId }).select().single());
  assert.equal(ok(await emma.from('entries').select('id').eq('id', bossDraft.id)).length, 1, 'View content shows drafts');
  await denied(emma.from('entries').insert({ collection: 'concepts', slug: 'emma-live', title: 'Live', status: 'draft', author_id: emmaId }), 'no direct writes to the website');
  assert.equal(await changedRows(emma.from('entries').update({ title: 'Hacked' }).eq('id', bossDraft.id).select().then((r) => (r.error ? { data: [] } : r))), 0);
  const d1 = ok(await drafts(emma, { action: 'save', kind: 'entries', op: 'create', data: { collection: 'concepts', slug: 'emma-post', title: 'Emma post', status: 'published', summary: 'First' } })).revision;
  assert.equal(d1.status, 'draft');
  assert.equal(d1.data.status, undefined, 'staff cannot choose to publish');
  assert.equal(await mysql("SELECT COUNT(*) FROM entries WHERE slug = 'emma-post'"), '0', 'a draft does not change the website');
  await denied(drafts(emma, { action: 'save', kind: 'entries', target_id: bossDraft.id, data: { title: 'Hacked' } }), 'cannot edit others\' posts');
  await denied(drafts(emma, { action: 'save', kind: 'entries', op: 'create', data: { collection: 'research', slug: 'r1', title: 'R' } }), 'Research is a separate category');
  await denied(drafts(emma, { action: 'save', kind: 'entries', op: 'create', data: { collection: 'concepts', slug: 'pic', title: 'P', cover: 'media/x.jpg' } }), 'no Manage images permission');
  await denied(drafts(emma, { action: 'save', kind: 'artworks', op: 'create', data: { slug: 'a1', title: 'A' } }), 'Artworks is separate');
  await denied(drafts(emma, { action: 'save', kind: 'site_settings', target_id: 'payment_details', data: { bank_details: 'Mine' } }), 'bank details: administrator only');
  const sub = ok(await drafts(emma, { action: 'submit', id: d1.id, comment: 'Please check the summary' })).revision;
  assert.equal(sub.status, 'pending');
  await denied(drafts(emma, { action: 'save', id: d1.id, data: { title: 'Changed while waiting' } }), 'cannot change a submitted draft');
  await denied(review(emma, { action: 'approve', id: d1.id }), 'employees cannot approve');
  await denied(review(emma, { action: 'list' }), 'or see the approvals list');
  assert.equal(await changedRows(emma.from('content_revisions').update({ status: 'approved' }).eq('id', d1.id).select().then((r) => (r.error ? { data: [] } : r))), 0, 'or change the status through the data API');
  assert.equal(await mysql(`SELECT status FROM content_revisions WHERE id = '${d1.id}'`), 'pending');
  assert.equal(ok(await emma.from('content_revisions').select('id')).length, 1, 'staff see only their own drafts');

  // Administrator: sees it, compares, asks for corrections; Emma corrects and resubmits; approved and published.
  assert.equal(ok(await review(boss, { action: 'count' })).pending, 1);
  const lst = ok(await review(boss, { action: 'list' }));
  assert.deepEqual([lst[0].id, lst[0].author_name, lst[0].author_type, lst[0].section], [d1.id, 'Emma', 'employee', 'content']);
  ok(await review(boss, { action: 'changes', id: d1.id, feedback: 'Add a longer summary' }));
  const back = ok(await drafts(emma, { action: 'mine' }));
  assert.deepEqual([back[0].status, back[0].admin_feedback], ['changes_requested', 'Add a longer summary']);
  ok(await drafts(emma, { action: 'save', id: d1.id, data: { ...d1.data, summary: 'A longer, corrected summary' } }));
  ok(await drafts(emma, { action: 'submit', id: d1.id }));
  const det = ok(await review(boss, { action: 'get', id: d1.id }));
  assert.equal(det.revision.data.summary, 'A longer, corrected summary');
  assert.equal(det.author.email, 'emma@example.com');
  assert.equal(det.revision.history.map((h) => h.status).join(','), 'draft,pending,changes_requested,draft,pending,review', 'every step is kept');
  const appr = ok(await review(boss, { action: 'approve', id: d1.id })).revision;
  assert.equal(appr.status, 'approved');
  const live = ok(await anon.from('entries').select('id, title, summary, status, author_id').eq('slug', 'emma-post').single());
  assert.deepEqual([live.status, live.summary, live.author_id], ['published', 'A longer, corrected summary', emmaId], 'only approved content becomes public');
  emmaPostId = live.id;
  const vers = ok(await review(boss, { action: 'versions', kind: 'entries', target_id: live.id }));
  assert.equal(vers[0].action, 'published');

  // Emma edits her published post: the website keeps the approved text until the next approval.
  await denied(drafts(emma, { action: 'save', kind: 'entries', target_id: live.id, data: { title: 'Emma post (new title)', category: 'Ideas' } }), 'no Manage categories permission');
  const d2 = ok(await drafts(emma, { action: 'save', kind: 'entries', target_id: live.id, data: { title: 'Emma post (new title)' } })).revision;
  ok(await drafts(emma, { action: 'submit', id: d2.id }));
  assert.equal(ok(await anon.from('entries').select('title').eq('id', live.id).single()).title, 'Emma post', 'website unchanged while waiting');
  ok(await review(boss, { action: 'reject', id: d2.id, feedback: 'Keep the old title' }));
  assert.equal(ok(await anon.from('entries').select('title').eq('id', live.id).single()).title, 'Emma post', 'rejected work stays unpublished');
  await denied(drafts(emma, { action: 'save', kind: 'entries', target_id: live.id, op: 'delete' }), 'Edit does not include Delete');
  // Bookings: view + approve. Not edit, not cancel. Calendar: nothing.
  await mysql(`UPDATE bookings SET status = 'pending_approval' WHERE id = '${bookingId}'`);
  await denied(emma.from('bookings').update({ meeting_link: 'https://meet.example/x' }).eq('id', bookingId), 'no Edit bookings');
  await denied(emma.from('bookings').update({ status: 'cancelled' }).eq('id', bookingId), 'no Cancel bookings');
  assert.equal(await changedRows(emma.from('bookings').update({ status: 'confirmed' }).eq('id', bookingId).select('status')), 1, 'approve works');
  await denied(emma.rpc('cancel_booking', { p_booking: bookingId }), 'cancel through the function is refused too');
  assert.equal(ok(await emma.rpc('has_perm', { p: 'calendar.view' })), false);
  await denied(emma.from('availability_exceptions').insert({ date: '2030-01-01', kind: 'closed' }), 'Calendar is separate from Bookings');
  await denied(emma.from('booking_settings').update({ max_per_day: 9 }).eq('id', 1).select().then((r) => (r.data?.length ? r : { error: 'none' })), 'no booking settings');

  // Orders: view + status. Not delivery, not cancel. Artworks: nothing at all.
  const orderId = crypto.randomUUID();
  await mysql(`INSERT INTO orders (id, code, user_id, status, items, shipping_address, tracking) VALUES ('${orderId}', 'CRDC-O-TEST1', '${aliceId}', 'paid', '[]', '{}', '{}')`);
  assert.equal(await changedRows(emma.from('orders').update({ status: 'processing' }).eq('id', orderId).select('id')), 1);
  await denied(emma.from('orders').update({ tracking: { courier: 'X', number: '1' } }).eq('id', orderId), 'no delivery information');
  await denied(emma.from('orders').update({ status: 'cancelled' }).eq('id', orderId), 'no Cancel orders');
  await denied(emma.from('orders').update({ total_paise: 1 }).eq('id', orderId), 'amounts are administrator-only');
  await denied(emma.from('artworks').insert({ slug: 'a1', title: 'A' }), 'Artworks is separate from Orders');

  // Requests & quotes: create and edit draft quotes, but not approve them or touch bank details.
  const reqId = await mysql("SELECT id FROM requests LIMIT 1");
  await denied(emma.from('quotes').insert({ request_id: reqId, title: 'Q', items: [{ label: 'Work', amount_paise: 100000 }], bank_details: 'Emma bank' }), 'no bank details on quotes');
  const q = ok(await emma.from('quotes').insert({ request_id: reqId, title: 'Q', items: [{ label: 'Work', amount_paise: 100000 }] }).select().single());
  assert.equal(await changedRows(emma.from('quotes').update({ title: 'Q2' }).eq('id', q.id).select('id')), 1, 'edit quote');
  await denied(emma.from('quotes').update({ status: 'sent' }).eq('id', q.id), 'no Approve quotes');
  assert.equal(await changedRows(emma.from('requests').update({ status: 'reviewing' }).eq('id', reqId).select('id')), 0, 'no request status permission');
  ok(await boss.from('quotes').update({ status: 'sent', bank_details: 'CRDC private account 999' }).eq('id', q.id));
  assert.equal(ok(await boss.from('quotes').select('bank_details').eq('id', q.id).single()).bank_details, 'CRDC private account 999');
  assert.equal(ok(await emma.from('quotes').select('bank_details, payment_link').eq('id', q.id).single()).bank_details, null, 'staff never see bank details on quotes');
  await denied(emma.from('quotes').select('id').eq('bank_details', 'CRDC private account 999'), 'or search for them');
  assert.equal(await mysql(`SELECT status FROM requests WHERE id = '${reqId}'`), 'quoted', 'sending a quote marks the request quoted');
});

await step('collaborator: own posts only; changes and revocations apply at once; deactivate and reactivate', async () => {
  await staffSignIn(colin, 'colin@example.com', COLIN_PW);
  const bossDraft = await mysql("SELECT id FROM entries WHERE slug = 'boss-draft'");
  assert.equal(ok(await colin.from('entries').select('id').eq('id', bossDraft)).length, 0, 'no View permission: others\' drafts are hidden');
  assert.equal(ok(await colin.from('bookings').select('id')).length, 0, 'no bookings');
  assert.equal(ok(await colin.from('orders').select('id')).length, 0, 'no orders');
  // Colin writes a post; the administrator corrects it and publishes it.
  const cd = ok(await drafts(colin, { action: 'save', kind: 'entries', op: 'create', data: { collection: 'concepts', slug: 'colin-post', title: 'Colin post', body: '<p>Hello wrold</p>' } })).revision;
  ok(await drafts(colin, { action: 'submit', id: cd.id }));
  ok(await review(boss, { action: 'admin_draft', id: cd.id, data: { ...cd.data, body: '<p>Hello world</p>' } }));
  assert.equal(await mysql("SELECT COUNT(*) FROM entries WHERE slug = 'colin-post'"), '0', 'an admin draft is not published either');
  ok(await review(boss, { action: 'approve', id: cd.id }));
  const post = ok(await colin.from('entries').select('id, body, status').eq('slug', 'colin-post').single());
  assert.deepEqual([post.status, post.body], ['published', '<p>Hello world</p>'], 'the corrected version is published');
  // Colin may edit his own post (as a draft): the revocation applies to his very next request
  const cd2 = ok(await drafts(colin, { action: 'save', kind: 'entries', target_id: post.id, data: { title: 'Colin post, edited' } })).revision;
  ok(await manage(boss, { action: 'update', user_id: colinId, category: 'content', actions: ['content.create'] }));
  await denied(drafts(colin, { action: 'submit', id: cd2.id }), 'revoked immediately, also for a draft saved earlier');
  await denied(drafts(colin, { action: 'save', kind: 'entries', target_id: post.id, data: { title: 'Again' } }), 'and for new drafts');
  const audit = ok(await boss.from('audit_log').select('action, detail').eq('entity_id', colinId).eq('action', 'staff.update').order('id'));
  assert.deepEqual(audit.at(-1).detail.revoked, ['content.edit_own'], 'changes are logged');
  // Other details: designation and type
  const upd = ok(await manage(boss, { action: 'update', user_id: colinId, designation: 'Guest writer', staff_type: 'employee' }));
  assert.deepEqual([upd.person.designation, upd.person.staff_type, upd.person.permissions], ['Guest writer', 'employee', ['content.create']]);

  // Deactivate: signed out everywhere, cannot sign in; reactivate: can again
  ok(await manage(boss, { action: 'set_active', user_id: colinId, active: false }));
  assert.equal(ok(await colin.from('entries').select('id').eq('id', post.id)).length, 1, 'published post is still public');
  assert.ok((await drafts(colin, { action: 'save', kind: 'entries', op: 'create', data: { collection: 'concepts', slug: 'x2', title: 'x' } })).error, 'deactivated: nothing works');
  assert.ok((await colin.functions.invoke('my-access', { body: {} })).error, 'treated as signed out');
  assert.equal((await client().auth.signInWithPassword({ email: 'colin@example.com', password: COLIN_PW })).error?.code, 'user_banned');
  await denied(manage(boss, { action: 'set_active', user_id: bossId, active: false }), 'the administrator cannot be deactivated');
  ok(await manage(boss, { action: 'set_active', user_id: colinId, active: true }));
  const again = client();
  await mysql(`DELETE FROM auth_tokens WHERE user_id = '${colinId}' AND purpose = 'login_otp'`);   // one code a minute: let a new one be sent now
  await staffSignIn(again, 'colin@example.com', COLIN_PW);
  assert.deepEqual(ok(await again.functions.invoke('my-access', { body: {} })).permissions, ['content.create']);
  await denied(again.functions.invoke('change-password', { body: { current_password: EMMA_PW, new_password: 'take over 12345' } }), 'only their own password');

  // Remove access completely: back to a customer
  ok(await manage(boss, { action: 'remove', user_id: colinId }));
  assert.equal(await mysql(`SELECT CONCAT_WS('|', role, COALESCE(permissions, '-')) FROM profiles WHERE id = '${colinId}'`), 'customer|-');
});

await step('website sections: each has its own permission; Full access never reaches administrator-only settings', async () => {
  const cat = ok(await manage(boss, { action: 'catalog' }));
  const web = cat.filter((c) => c.group === 'Website management').map((c) => c.label);
  assert.deepEqual(web, ['Site & Contact', 'Colours & Logo', 'Navigation', 'Footer', 'Homepage', 'About', 'Founding Story', 'Founder', 'Fellowship Page', 'Design Studio (homepage, Artwork, Gallery and Chitrankan Studio pages)',
    'Fonts & Typography', 'Privacy & Terms', 'Support Contacts (on Bills)', 'Bills: Letterhead, GST, PAN & Bank Account', 'Import Starter Content']);
  assert.equal(JSON.stringify(cat).includes('publish'), false, 'publishing is never a staff permission');
  ok(await boss.from('site_settings').upsert([{ key: 'page:home', value: { title: 'Welcome', hero_images: ['media/a.jpg'] } }, { key: 'nav', value: [{ label: 'Home', href: 'index.html' }] }]));
  // Homepage: edit (no images). About: view only. Navigation: nothing.
  ok(await manage(boss, { action: 'update', user_id: emmaId, category: 'web_home', actions: ['web_home.view', 'web_home.edit'] }));
  ok(await manage(boss, { action: 'update', user_id: emmaId, category: 'web_about', actions: ['web_about.view'] }));
  const h = ok(await drafts(emma, { action: 'save', kind: 'site_settings', target_id: 'page:home', data: { title: 'Welcome to CRDC', hero_images: ['media/a.jpg'] } })).revision;
  assert.equal(h.section, 'web_home');
  await denied(drafts(emma, { action: 'save', kind: 'site_settings', target_id: 'page:home', data: { title: 'Welcome to CRDC', hero_images: ['media/b.jpg'] } }), 'Homepage images need Change images');
  await denied(drafts(emma, { action: 'save', kind: 'site_settings', target_id: 'page:about', data: { title: 'About' } }), 'About is view only');
  await denied(drafts(emma, { action: 'save', kind: 'site_settings', target_id: 'nav', data: [] }), 'Navigation: no access');
  await denied(drafts(emma, { action: 'save', kind: 'site_settings', target_id: 'typography', data: { roles: {} } }), 'Typography needs Fonts & Typography');
  await denied(emma.from('site_settings').update({ value: { title: 'Direct' } }).eq('key', 'page:home').select().then((r) => (r.data?.length ? r : { error: 'refused' })), 'never directly');
  // Full access to the Homepage: images too, but still no bank details, roles or other sections.
  ok(await manage(boss, { action: 'update', user_id: emmaId, category: 'web_home', actions: ['web_home.view', 'web_home.edit', 'web_home.media'] }));
  ok(await drafts(emma, { action: 'save', id: h.id, data: { title: 'Welcome to CRDC', hero_images: ['media/b.jpg'] } }));
  await denied(drafts(emma, { action: 'save', kind: 'site_settings', target_id: 'payment_details', data: { note: 'x' } }), 'bank & payment details stay administrator-only');
  await denied(drafts(emma, { action: 'save', kind: 'site_settings', target_id: 'security', data: { captcha_required: false } }), 'security settings too');
  await denied(manage(emma, { action: 'list' }), 'roles & permissions too');
  ok(await drafts(emma, { action: 'submit', id: h.id }));
  ok(await review(boss, { action: 'approve', id: h.id }));
  assert.deepEqual(ok(await anon.from('site_settings').select('value').eq('key', 'page:home').single()).value, { title: 'Welcome to CRDC', hero_images: ['media/b.jpg'] });

  // Bills: letterhead, GST and PAN only. The bank account in a draft is dropped and the administrator's is kept.
  ok(await manage(boss, { action: 'update', user_id: emmaId, category: 'web_bills', actions: ['web_bills.view', 'web_bills.edit'] }));
  const b = ok(await drafts(emma, { action: 'save', kind: 'site_settings', target_id: 'tax', data: { legal_name: 'CRDC Studio', account_no: '000000000000', upi: 'emma@upi' } })).revision;
  assert.equal(b.data.account_no, undefined, 'bank fields are removed from staff drafts');
  assert.equal(b.base.account_no, undefined, 'and are not shown to staff');
  ok(await drafts(emma, { action: 'submit', id: b.id }));
  ok(await review(boss, { action: 'approve', id: b.id }));
  const tax = JSON.parse(await mysql("SELECT value FROM site_settings WHERE `key` = 'tax'"));
  assert.deepEqual([tax.legal_name, tax.account_no, tax.upi], ['CRDC Studio', '123456789012', 'crdc@sbi']);
});

await step('version history: compare, restore an earlier version, recover deleted content', async () => {
  const id = (await mysql("SELECT id FROM entries WHERE slug = 'boss-draft'"));
  ok(await boss.from('entries').update({ title: 'Boss draft v2' }).eq('id', id));
  ok(await boss.from('entries').update({ title: 'Boss draft v3' }).eq('id', id));
  const v = ok(await review(boss, { action: 'versions', kind: 'entries', target_id: id }));
  assert.deepEqual(v.map((x) => [x.action, x.data.title]), [['edited', 'Boss draft v3'], ['edited', 'Boss draft v2'], ['created', 'Boss draft']]);
  await denied(review(emma, { action: 'restore', version_id: v[2].id }), 'only the administrator restores');
  ok(await review(boss, { action: 'restore', version_id: v[2].id }));
  assert.equal(await mysql(`SELECT title FROM entries WHERE id = '${id}'`), 'Boss draft');
  ok(await boss.from('entries').delete().eq('id', id));
  const gone = ok(await review(boss, { action: 'deleted' }));
  const del = gone.find((x) => x.target_id === id);
  assert.ok(del, 'deleted content is listed for recovery');
  ok(await review(boss, { action: 'restore', version_id: del.id }));
  assert.equal(await mysql(`SELECT title FROM entries WHERE id = '${id}'`), 'Boss draft', 'recovered');
  assert.equal(ok(await review(boss, { action: 'deleted' })).some((x) => x.target_id === id), false);
  // Settings keep their history too (by value).
  const hv = ok(await review(boss, { action: 'versions', kind: 'site_settings', target_id: 'page:home' }));
  assert.deepEqual(hv.map((x) => x.action).slice(0, 2), ['published', 'created']);
  assert.equal(hv[0].data.title, 'Welcome to CRDC');
});

await step('activity log: every action recorded with who, where, before and after; nobody can change it', async () => {
  ok(await emma.functions.invoke('activity', { body: { action: 'visit', page: 'admin-content', section: 'content' } }));
  const rows = ok(await boss.from('audit_log').select('action, actor_name, actor_email, actor_type, section, outcome, status, old_value, new_value, detail').eq('actor_email', 'emma@example.com').order('id'));
  const acts = rows.map((r) => r.action);
  for (const a of ['login', 'password.requested', 'draft.create', 'draft.update', 'draft.submit', 'denied', 'visit']) assert.ok(acts.includes(a), `${a} is recorded`);
  assert.ok(rows.every((r) => r.actor_name === 'Emma' && r.actor_type === 'employee'));
  assert.ok(rows.some((r) => r.outcome === 'denied' && r.section === 'web_about'), 'refused attempts are recorded with their section');
  assert.ok(rows.some((r) => r.action === 'update' && r.section === 'orders' && r.old_value?.status === 'paid' && r.new_value?.status === 'processing'), 'old and new values');
  const bossActs = ok(await boss.from('audit_log').select('action, status, detail').in('action', ['review.approve', 'review.changes', 'review.reject', 'version.restore']));
  assert.ok(bossActs.some((r) => r.action === 'review.approve' && r.status === 'approved'));
  assert.ok(bossActs.some((r) => r.action === 'review.reject' && r.status === 'rejected'));
  assert.ok(bossActs.some((r) => r.action === 'version.restore'));
  const failed = ok(await boss.from('audit_log').select('action, outcome').eq('actor_email', 'colin@example.com').eq('action', 'login_blocked'));
  assert.equal(failed.length, 1, 'sign-in attempts of a deactivated account are recorded');
  // Nobody can alter or delete the history, not even the administrator.
  assert.equal(ok(await emma.from('audit_log').select('id')).length, 0, 'staff cannot read it');
  assert.ok((await emma.from('audit_log').insert({ action: 'fake' })).error, 'or write to it');
  const n = await mysql('SELECT COUNT(*) FROM audit_log');
  await emma.from('audit_log').delete().gt('id', 0);
  await boss.from('audit_log').delete().gt('id', 0);
  await boss.from('audit_log').update({ action: 'x' }).gt('id', 0);
  assert.ok(Number(await mysql('SELECT COUNT(*) FROM audit_log')) >= Number(n), 'nothing deleted');
  assert.equal(await mysql("SELECT COUNT(*) FROM audit_log WHERE action = 'x'"), '0', 'nothing changed');
});

// ------------------------------------------------------------------ custom bookings & private client links --
const custom = (c, body) => c.functions.invoke('custom-booking', { body });
const link = (body) => anon.functions.invoke('booking-link', { body });
const tokenOf = (u) => decodeURIComponent(u.split('#t=')[1]);
let customId, customToken, ninaId;
const nina = client();

await step('a new collaborator for the studio modules (no permissions yet)', async () => {
  ninaId = ok(await manage(boss, { action: 'create', email: 'nina@example.com', full_name: 'Nina', designation: 'Photographer', staff_type: 'collaborator', password: 'nina initial 12', permissions: [] })).person.id;
  await staffSignIn(nina, 'nina@example.com', 'nina initial 12');
});

await step('custom booking: the administrator prepares a booking with price, discount, tax and an advance', async () => {
  const day = new Date(Date.now() + 6 * 86400e3).toISOString().slice(0, 10);
  const r = ok(await custom(boss, { action: 'save', booking: {
    customer_name: 'Dana Client', customer_email: 'Dana@Example.com', customer_phone: '+91 90000 00000', client_location: 'Kolkata', client_notes: 'Prefers mornings',
    service_id: serviceId, title: 'Private studio consultation', description: '<p>A <strong>personal</strong> session.</p><script>alert(1)</script>', starts_at: `${day}T15:00:00+05:30`,
    duration_min: 90, mode: 'in_person', meeting_details: 'CRDC studio, ground floor', special_instructions: 'Bring samples',
    payment_terms: 'Advance is non-refundable.', pricing: { currency: 'INR', price_paise: 1000000, discount_type: 'percent', discount_value: 10, tax_label: 'GST', tax_percent: 18, payment_mode: 'deposit', deposit_type: 'percent', deposit_value: 50 },
  } })).booking;
  customId = r.id;
  assert.equal(r.status, 'draft');
  assert.equal(r.kind, 'custom');
  assert.equal(r.customer_email, 'dana@example.com');
  assert.deepEqual([r.pricing.discount_paise, r.pricing.tax_paise, r.amount_paise, r.deposit_paise], [100000, 162000, 1062000, 531000]);
  assert.ok(!r.description.includes('<script'), 'scripts are removed from the description');
  assert.equal(r.link_token_hash, undefined);
  await denied(custom(alice, { action: 'list' }), 'customers cannot make bookings for others');
  await denied(custom(emma, { action: 'save', booking: { customer_name: 'X', customer_email: 'x@example.com', title: 'X' } }), 'needs the custom bookings permission');
  ok(await custom(boss, { action: 'save', booking: { customer_name: 'X', customer_email: 'x@example.com', title: 'Draft at the same time', starts_at: `${day}T15:30:00+05:30`, duration_min: 30, pricing: { price_paise: 100 } } }));
});

await step('custom booking: private link opens without an account, shows no ids, and records "viewed"', async () => {
  const g = ok(await custom(boss, { action: 'generate_link', id: customId }));
  assert.match(g.link, /\/pages\/client-booking\/client-booking\.html#t=[A-Za-z0-9_-]{43}$/);
  customToken = tokenOf(g.link);
  assert.equal(g.booking.status, 'link_generated');
  const clash = (await custom(boss, { action: 'list' })).data.find((b) => b.title === 'Draft at the same time');
  const cl = await custom(boss, { action: 'generate_link', id: clash.id });
  assert.equal((await cl.error.context.json()).code, 'SLOT_UNAVAILABLE', 'once a link is out, the time is held: no double booking');
  const day = g.booking.starts_at.slice(0, 10);
  const free = ok(await anon.rpc('get_available_slots', { p_service: serviceId, p_date: day })).map((x) => x.starts_at);
  assert.ok(!free.some((t) => Date.parse(t) === Date.parse(g.booking.starts_at)), 'and clients cannot book it on the website');
  const viaApi = ok(await boss.from('bookings').select('*').eq('id', customId).single());
  assert.equal(viaApi.link_token_hash, null, 'the token is never returned by the data API');
  assert.equal(viaApi.link_token_enc, null);
  assert.ok(!(await mysql(`SELECT CONCAT(link_token_hash, link_token_enc) FROM bookings WHERE id = '${customId}'`)).includes(customToken), 'the token is not stored in plain text');
  const pv = ok(await custom(boss, { action: 'preview', id: customId }));
  assert.equal(pv.status, 'link_generated', 'the staff preview shows the client page without marking it viewed');
  assert.equal(pv.id, undefined);
  const v = ok(await link({ action: 'view', token: customToken }));
  assert.equal(v.status, 'viewed');
  assert.equal(v.title, 'Private studio consultation');
  assert.deepEqual([v.total_paise, v.deposit_paise, v.due_now_paise, v.balance_paise], [1062000, 531000, 531000, 1062000]);
  assert.equal(v.reference, null, 'the reference comes with confirmation');
  const raw = JSON.stringify(v);
  assert.ok(!raw.includes(customId) && !raw.includes('Prefers mornings') && !/"id"|created_by|admin_notes/.test(raw), 'no internal ids or staff notes');
  await denied(link({ action: 'view', token: 'x'.repeat(43) }), 'a wrong token finds nothing');
  const sent = ok(await custom(boss, { action: 'send_link', id: customId, message: 'Looking forward to it.' }));
  assert.equal(sent.booking.status, 'viewed', 'already viewed stays viewed');
  assert.ok(await codeless('dana@example.com', /Your booking with CRDC/), 'the client receives the link by email');
});

await step('custom booking: changes after sending are shown to the client; client can request changes', async () => {
  const r = ok(await custom(boss, { action: 'save', id: customId, booking: { pricing: { currency: 'INR', price_paise: 1200000, discount_type: 'percent', discount_value: 10, tax_label: 'GST', tax_percent: 18, payment_mode: 'deposit', deposit_type: 'percent', deposit_value: 50 } } }));
  assert.deepEqual(r.changes, ['Total price', 'Advance payment']);
  assert.equal(r.booking.version, 2);
  const v = ok(await link({ action: 'view', token: customToken }));
  assert.equal(v.updates.length, 1, 'the client sees what changed since their last visit');
  assert.deepEqual(v.updates[0].changes, ['Total price', 'Advance payment']);
  assert.equal(ok(await link({ action: 'view', token: customToken })).updates.length, 0, 'once');
  const c = ok(await link({ action: 'request_changes', token: customToken, message: 'Could we start at 4 pm?' }));
  assert.equal(c.status, 'change_requested');
  const d = ok(await custom(boss, { action: 'get', id: customId }));
  assert.equal(d.booking.client_messages.at(-1).message, 'Could we start at 4 pm?');
});

await step('custom booking: advance then balance, confirmed only after server-side verification', async () => {
  const p1 = ok(await link({ action: 'pay', token: customToken }));
  assert.equal(p1.part, 'deposit');
  assert.equal(p1.checkout.amount, 637200);   // 50% of 12,744.00
  const order = p1.checkout.order_id, pay = 'pay_' + order.slice(6);
  await denied(link({ action: 'verify', token: customToken, razorpay_order_id: order, razorpay_payment_id: pay, razorpay_signature: 'f'.repeat(64) }), 'a forged signature fails');
  assert.equal(await mysql(`SELECT status FROM bookings WHERE id = '${customId}'`), 'awaiting_payment', 'returning from the payment page alone confirms nothing');
  const sig = (o, p) => crypto.createHmac('sha256', KEY_SECRET).update(`${o}|${p}`).digest('hex');
  const v1 = ok(await link({ action: 'verify', token: customToken, razorpay_order_id: order, razorpay_payment_id: pay, razorpay_signature: sig(order, pay) }));
  assert.equal(v1.booking.status, 'partially_paid');
  assert.equal(v1.booking.paid_paise, 637200);
  assert.match(v1.booking.reference, /^CRDC-B-/);
  const p2 = ok(await link({ action: 'pay', token: customToken }));
  assert.equal(p2.part, 'balance');
  assert.equal(p2.checkout.amount, 1274400 - 637200);
  const o2 = p2.checkout.order_id, pay2 = 'pay_' + o2.slice(6);
  const v2 = ok(await link({ action: 'verify', token: customToken, razorpay_order_id: o2, razorpay_payment_id: pay2, razorpay_signature: sig(o2, pay2) }));
  assert.equal(v2.booking.status, 'confirmed');
  assert.equal(v2.booking.balance_paise, 0);
  assert.equal(await mysql(`SELECT COUNT(*) FROM invoices WHERE ref_id = '${customId}'`), '2', 'an invoice for each payment');
  const cal = ok(await boss.from('bookings').select('id').in('status', ['confirmed']).eq('id', customId));
  assert.equal(cal.length, 1, 'on the administration calendar');
  assert.ok(await codeless('dana@example.com', /confirmed/i), 'confirmation email');
  assert.ok(Number(await mysql(`SELECT COUNT(*) FROM notifications WHERE user_id = '${bossId}' AND link LIKE '%custom=${customId}%'`)) >= 2, 'the administrator is notified');
  await denied(link({ action: 'pay', token: customToken }), 'nothing more to pay');
});

await step('custom booking: employees see only the bookings they made; links can be replaced and cancelled', async () => {
  ok(await manage(boss, { action: 'update', user_id: ninaId, category: 'bookings', actions: ['bookings.custom'] }));
  const day = new Date(Date.now() + 8 * 86400e3).toISOString().slice(0, 10);
  const mine = ok(await custom(nina, { action: 'save', booking: { customer_name: 'Ravi', customer_email: 'ravi@example.com', title: 'Material review', starts_at: `${day}T11:00:00+05:30`, duration_min: 60, pricing: { price_paise: 300000 } } })).booking;
  assert.equal(mine.created_by, ninaId);
  const list = ok(await custom(nina, { action: 'list' }));
  assert.deepEqual(list.map((b) => b.id), [mine.id], 'only their own');
  await denied(custom(nina, { action: 'get', id: customId }), 'not the administrator\'s bookings');
  assert.equal(ok(await nina.from('bookings').select('id')).length, 1, 'the data API agrees');
  const g = ok(await custom(nina, { action: 'generate_link', id: mine.id }));
  await denied(custom(nina, { action: 'send_link', id: mine.id }), 'sending needs the links permission');
  const oldTok = tokenOf(g.link);
  const rep = ok(await custom(boss, { action: 'replace_link', id: mine.id }));
  await denied(link({ action: 'view', token: oldTok }), 'the replaced link stops working');
  assert.equal(ok(await link({ action: 'view', token: tokenOf(rep.link) })).title, 'Material review');
  ok(await custom(boss, { action: 'revoke_link', id: mine.id }));
  await denied(link({ action: 'view', token: tokenOf(rep.link) }), 'a cancelled link stops working');
});

// ------------------------------------------------------------------------------------------ Daily Journal --
await step('daily journal: its own permissions; staff never publish; the administrator approves or schedules', async () => {
  ok(await manage(boss, { action: 'update', user_id: ninaId, category: 'journal', actions: ['journal.create', 'journal.edit_own', 'journal.upload_images'] }));
  await denied(drafts(emma, { action: 'save', kind: 'entries', op: 'create', data: { collection: 'journal', slug: 'e-j', title: 'E' } }), 'Content & Posts does not include the Daily Journal');
  const blocks = [{ type: 'text', html: '<p>Natural pigments today.</p>' }, { type: 'image', src: 'media/edited/2026-12/a.jpg', caption: 'Test strips', width: 'full' }];
  const j = ok(await drafts(nina, { action: 'save', kind: 'entries', op: 'create', data: { collection: 'journal', slug: 'material-research', title: '15 December — Material Research at CRDC', summary: 'Pigments', data: { blocks, location: 'Studio', date: '2026-12-15' } } })).revision;
  await denied(drafts(nina, { action: 'save', id: j.id, data: { ...j.data, data: { blocks: [...blocks, { type: 'video', src: 'media/originals/2026-12/clip.mp4' }] } } }), 'videos need their own permission');
  await denied(drafts(nina, { action: 'submit', id: j.id }), 'submitting needs its own permission');
  ok(await manage(boss, { action: 'update', user_id: ninaId, category: 'journal', actions: ['journal.create', 'journal.edit_own', 'journal.upload_images', 'journal.upload_videos', 'journal.submit'] }));
  ok(await drafts(nina, { action: 'save', id: j.id, data: { ...j.data, data: { ...j.data.data, blocks: [...blocks, { type: 'video', src: 'media/originals/2026-12/clip.mp4', poster: 'media/edited/2026-12/p.jpg' }], schedule_at: new Date(Date.now() + 2 * 86400e3).toISOString() } } }));
  ok(await drafts(nina, { action: 'submit', id: j.id }));
  assert.equal(await mysql("SELECT COUNT(*) FROM entries WHERE slug = 'material-research'"), '0');
  await denied(drafts(nina, { action: 'save', kind: 'site_settings', target_id: 'journal', data: { categories: ['Studio'] } }), 'categories need their own permission');
  ok(await review(boss, { action: 'approve', id: j.id }));
  assert.equal(await mysql("SELECT status FROM entries WHERE slug = 'material-research'"), 'scheduled', 'the requested date is kept');
  assert.equal(ok(await anon.from('entries').select('id').eq('slug', 'material-research')).length, 0, 'not public before its date');
  const j2 = ok(await drafts(nina, { action: 'save', kind: 'entries', op: 'create', data: { collection: 'journal', slug: 'studio-day', title: 'Studio day', data: { blocks } } })).revision;
  ok(await drafts(nina, { action: 'submit', id: j2.id }));
  ok(await review(boss, { action: 'approve', id: j2.id }));
  const pub = ok(await anon.from('entries').select('title, data, author_id').eq('slug', 'studio-day').single());
  assert.equal(pub.data.blocks[1].type, 'image');
  assert.equal(pub.author_id, ninaId);
  await denied(drafts(nina, { action: 'discard', id: ok(await drafts(nina, { action: 'save', kind: 'entries', op: 'create', data: { collection: 'journal', slug: 'tmp', title: 'Tmp' } })).revision.id }), 'deleting drafts needs its own permission');
});

// --------------------------------------------------------------------------- Creative Editor & Media --
await step('media: originals are kept, edits are new versions, usage is checked before deleting', async () => {
  const media = (c, body) => c.functions.invoke('media', { body });
  const png = Uint8Array.from(Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==', 'base64'));
  const up = (c, path, opts = {}) => c.storage.from('media').upload(path, png, { contentType: 'image/png', ...opts });
  ok(await manage(boss, { action: 'update', user_id: ninaId, category: 'media', actions: [] }));
  assert.ok((await up(nina, 'originals/2026-12/c1.png')).error, 'uploading needs the Upload permission');
  ok(await manage(boss, { action: 'update', user_id: ninaId, category: 'media', actions: ['media.upload', 'media.image', 'media.edit_own'] }));
  ok(await up(nina, 'originals/2026-12/c1.png'));
  const orig = ok(await media(nina, { action: 'register', path: 'originals/2026-12/c1.png', name: 'c1.png', section: 'journal', width: 1, height: 1 })).asset;
  assert.equal(orig.role, 'original');
  ok(await up(nina, 'edited/2026-12/c1-edit.png'));
  const ed = ok(await media(nina, { action: 'register', path: 'edited/2026-12/c1-edit.png', role: 'edited', original_id: orig.id, recipe: { brightness: 10, crop: { x: 0, y: 0, w: 1, h: 1 } } })).asset;
  assert.equal(ed.original_id, orig.id);
  assert.ok((await up(boss, 'originals/2026-12/c1.png', { upsert: true })).error, 'an original is never overwritten, not even by the administrator');
  assert.equal(ok(await boss.storage.from('media').remove(['originals/2026-12/c1.png'])).length, 0, 'or deleted through storage');
  ok(await manage(boss, { action: 'update', user_id: ninaId, category: 'journal', actions: ['journal.create'] }));
  assert.ok((await nina.storage.from('media').upload('originals/2026-12/v.mp4', png, { contentType: 'video/mp4' })).error, 'videos need a video permission');
  await denied(media(nina, { action: 'list' }), 'the library needs its own permission');
  const lib = ok(await media(boss, { action: 'list' })).assets;
  const row = lib.find((a) => a.id === orig.id);
  assert.equal(row.versions, 1);
  ok(await boss.from('entries').insert({ collection: 'gallery', slug: 'uses-edit', title: 'Uses edit', status: 'published', cover: ed.url, author_id: bossId }));
  const d = ok(await media(boss, { action: 'get', id: ed.id }));
  assert.equal(d.usage.length, 1);
  assert.equal(d.usage[0].public, true);
  assert.equal(d.versions.length, 2, 'original and edited version together');
  const lk = ok(await media(boss, { action: 'lookup', urls: [ed.url, 'https://example.com/x.png'] })).items;
  assert.equal(lk[ed.url].original.id, orig.id, 'approvals find the original behind an edited file');
  assert.equal(Object.keys(lk).length, 1);
  const del = await media(boss, { action: 'delete', id: ed.id });
  assert.equal(del.error && (await del.error.context.json()).code, 'MEDIA_IN_USE', 'deleting used media warns first');
  ok(await manage(boss, { action: 'update', user_id: ninaId, category: 'media', actions: ['media.upload', 'media.image', 'media.edit_own', 'media.delete'] }));
  assert.equal((await (await media(nina, { action: 'archive', id: ed.id })).error.context.json()).code, 'MEDIA_IN_USE', 'staff cannot archive what the website uses');
  ok(await up(boss, 'originals/2026-12/c2.png'));
  const other = ok(await media(boss, { action: 'register', path: 'originals/2026-12/c2.png' })).asset;
  const rep = ok(await media(boss, { action: 'replace', id: ed.id, with_id: other.id }));
  assert.equal(rep.replaced.length, 1);
  assert.match(await mysql("SELECT cover FROM entries WHERE slug = 'uses-edit'"), /c2\.png$/, 'replaced on the website, with a version kept');
  assert.equal(ok(await media(boss, { action: 'get', id: ed.id })).usage.length, 0);
  ok(await media(boss, { action: 'delete', id: ed.id }));
  assert.equal(ok(await media(boss, { action: 'get', id: orig.id })).versions.length, 1, 'the original stays');
});

// --------------------------------------------------------------------------- Artwork Management --
let sculptureId, seriesId, artId;
await step('artworks: category -> series -> artwork; staff need the categories & series permission; drafts only', async () => {
  await denied(drafts(nina, { action: 'save', kind: 'artwork_categories', op: 'create', data: { slug: 'sculpture-x', title: 'Sculpture' } }), 'categories need artworks.taxonomy');
  ok(await manage(boss, { action: 'update', user_id: ninaId, category: 'artworks', actions: ['artworks.view', 'artworks.create', 'artworks.edit', 'artworks.taxonomy', 'artworks.images'] }));
  assert.ok((await nina.from('artwork_categories').insert({ slug: 'direct', title: 'Direct', status: 'published' })).error, 'staff never write public content directly');
  const c = ok(await drafts(nina, { action: 'save', kind: 'artwork_categories', op: 'create', data: { slug: 'marble-works', title: 'Marble Works', summary: 'Carved stone' } })).revision;
  ok(await drafts(nina, { action: 'submit', id: c.id }));
  assert.equal(ok(await anon.from('artwork_categories').select('id').eq('slug', 'marble-works')).length, 0, 'not public before approval');
  sculptureId = ok(await review(boss, { action: 'approve', id: c.id })).revision.target_id;
  seriesId = ok(await boss.from('artwork_series').insert({ slug: 'eroded-forms', title: 'Eroded Forms', category_id: sculptureId, artist: 'Souvik Saha', year: '2024',
    artist_statement: '<p>Stone keeps time.</p>', related_research: [], status: 'published' }).select().single()).id;
  const pub = ok(await anon.from('artwork_series').select('title, artist_statement, photos').eq('slug', 'eroded-forms').single());
  assert.equal(pub.artist_statement, '<p>Stone keeps time.</p>');
  assert.deepEqual(pub.photos, [], 'list columns default to []');
});

await step('artworks: price stays on the server unless "Show price to public" is Yes; private photographs hidden', async () => {
  const imgs = [{ src: 'media/edited/2026-12/front.jpg', caption: 'Front', view: 'front' }, { src: 'media/edited/2026-12/back.jpg', view: 'back', public: false, cover: true }, 'media/edited/2026-12/side.jpg'];
  const a = ok(await boss.from('artworks').insert({ slug: 'relief-1', title: 'Relief I', series_id: seriesId, images: imgs, price_paise: 4500000, show_price: false,
    st_enquiry_price: true, status: 'published' }).select().single());
  artId = a.id;
  assert.equal(a.category_id, sculptureId, 'the series sets the category');
  assert.equal(a.category, 'marble-works'); assert.equal(a.series, 'Eroded Forms');
  assert.equal(a.price_mode, 'on_request', 'the older column follows the flags');
  assert.equal(a.images.filter((i) => i.cover).length, 1);
  assert.equal(a.images[0].cover, true, 'a private photograph cannot be the cover');
  const seen = ok(await anon.from('artworks').select('*').eq('slug', 'relief-1').single());
  assert.equal(seen.price_paise, null, 'hidden price removed for visitors');
  assert.equal(seen.images.length, 2, 'private photograph removed');
  assert.equal(ok(await anon.from('artworks').select('price_paise').eq('slug', 'relief-1').single()).price_paise, null, 'also when asked for the column alone');
  const emb = ok(await anon.from('artwork_series').select('title, artworks(slug, price_paise)').eq('slug', 'eroded-forms').single());
  assert.equal(emb.artworks[0].price_paise, null, 'and inside embedded rows');
  assert.ok((await anon.from('artworks').select('id').gt('price_paise', 1000)).error, 'visitors cannot search by price');
  assert.ok((await anon.from('artworks').select('id').order('price_paise')).error, 'or sort by it');
  assert.equal(ok(await nina.from('artworks').select('price_paise').eq('id', artId).single()).price_paise, 4500000, 'staff with view see it');
  await denied(boss.from('artworks').update({ show_price: true, price_paise: null }).eq('id', artId).then((r) => r), 'showing a price needs a price');
  ok(await boss.from('artworks').update({ show_price: true }).eq('id', artId));
  assert.equal(ok(await anon.from('artworks').select('price_paise, price_mode').eq('slug', 'relief-1').single()).price_paise, 4500000, 'shown when Yes');
});

await step('artworks: independent status flags; Sold Out stays in the archive; orders keep the flags in step', async () => {
  const r = ok(await boss.from('artworks').update({ st_sold_out: true, st_part_of_larger: true, st_enquiry_image: true }).eq('id', artId).select().single());
  assert.equal(r.availability, 'sold'); assert.equal(r.st_available, false, 'sold is not available');
  assert.equal(r.st_part_of_larger && r.st_enquiry_image, true, 'the other flags stay as set');
  assert.equal(ok(await anon.from('artworks').select('id').eq('slug', 'relief-1')).length, 1, 'sold works stay public');
  await mysql(`UPDATE artworks SET availability = 'available' WHERE id = '${artId}'`);   // (database only: no hook)
  ok(await boss.from('artworks').update({ availability: 'reserved' }).eq('id', artId));
  const r2 = ok(await boss.from('artworks').select('st_sold_out, st_available').eq('id', artId).single());
  assert.deepEqual(r2, { st_sold_out: false, st_available: false }, 'a reservation updates the flags');
});

await step('artworks: prices, photographs and details each need their own permission (drafts too)', async () => {
  await denied(drafts(nina, { action: 'save', kind: 'artworks', target_id: artId, data: { price_paise: 100 } }), 'price needs artworks.price');
  await denied(drafts(nina, { action: 'save', kind: 'artworks', target_id: artId, data: { st_sold_out: true } }), 'status needs artworks.details');
  const d = ok(await drafts(nina, { action: 'save', kind: 'artworks', target_id: artId, data: { story: '<p>Found in a quarry.</p>', images: [{ src: 'media/edited/2026-12/new.jpg' }] } })).revision;
  ok(await drafts(nina, { action: 'submit', id: d.id }));
  ok(await review(boss, { action: 'approve', id: d.id }));
  const r = ok(await boss.from('artworks').select('story, images, status').eq('id', artId).single());
  assert.equal(r.story, '<p>Found in a quarry.</p>'); assert.equal(r.images[0].src, 'media/edited/2026-12/new.jpg'); assert.equal(r.status, 'published');
  const ins = await drafts(nina, { action: 'save', kind: 'artworks', op: 'create', data: { slug: 'n1', title: 'N1', price_paise: 5 } });
  assert.ok(ins.error, 'a new artwork with a price needs artworks.price');
  const n2 = ok(await drafts(nina, { action: 'save', kind: 'artworks', op: 'create', data: { slug: 'n2', title: 'N2', series_id: seriesId } })).revision;
  ok(await drafts(nina, { action: 'submit', id: n2.id }));
  ok(await review(boss, { action: 'approve', id: n2.id }));
  assert.equal(await mysql("SELECT CONCAT(category_id = '" + sculptureId + "', show_price, st_available) FROM artworks WHERE slug = 'n2'"), '101');
  const log = await mysql(`SELECT COUNT(*) FROM audit_log WHERE section = 'artworks' AND actor = '${ninaId}'`);
  assert.ok(Number(log) >= 3, 'every staff step is in the activity log');
});

await step('artworks: old category and series words become real categories and series (import / upgrade)', async () => {
  const a = ok(await boss.from('artworks').insert({ slug: 'old-way', title: 'Old way', category: 'paintings', series: 'Green After Rain', images: ['assets/x.jpg'], price_mode: 'fixed', price_paise: 120000, availability: 'available', status: 'published' }).select().single());
  assert.ok(a.category_id && a.series_id);
  assert.equal(a.show_price, true); assert.equal(a.st_available, true);
  assert.equal(a.images[0].src, 'assets/x.jpg'); assert.equal(a.images[0].cover, true);
  assert.equal(await mysql("SELECT category_id FROM artwork_series WHERE slug = 'green-after-rain'"), a.category_id);
});

// ---------------------------------------------------------------------- Collaboration Management --
const profs = (c, body) => c.functions.invoke('professions', { body });
let collabId;
await step('collaborators: typed professions become one category each, whatever the spelling', async () => {
  const a = ok(await boss.from('collaborators').insert({ slug: 'meera', name: 'Meera Das', profession: '  photographers ', website: 'meera.example.com',
    social: [{ label: 'Instagram', url: 'https://instagram.com/meera' }, { label: 'empty', url: '' }], status: 'published', featured: true,
    photos: [{ src: 'media/edited/2026-12/m1.jpg', caption: 'At work', featured: true }, { src: 'media/edited/2026-12/m2.jpg', public: false, featured: true }] }).select().single());
  collabId = a.id;
  assert.equal(a.profession, 'Photographers'); assert.ok(a.profession_id);
  assert.equal(a.website, 'https://meera.example.com', 'a bare address gets https://');
  assert.equal(a.social.length, 1, 'empty links dropped');
  assert.equal(a.photos[1].featured, false, 'a private photograph cannot be featured');
  const b = ok(await boss.from('collaborators').insert({ slug: 'arun', name: 'Arun', profession: 'PHOTOGRAPHER', status: 'published' }).select().single());
  assert.equal(b.profession_id, a.profession_id, 'capitals and plurals land in the same category');
  ok(await boss.from('collaborators').insert({ slug: 'lena', name: 'Lena', profession: 'Stone-carver', status: 'draft' }));
  ok(await boss.from('collaborators').insert({ slug: 'ravi', name: 'Ravi', profession: 'stone carvers', status: 'published' }));
  assert.equal(await mysql('SELECT COUNT(*) FROM professions'), '2');
  assert.equal(await mysql("SELECT COUNT(*) FROM audit_log WHERE action = 'profession.create'"), '2', 'new categories are logged');
  await denied(boss.from('collaborators').insert({ slug: 'bad', name: 'Bad', website: 'javascript:alert(1)' }).then((r) => r), 'only web addresses');
  await denied(boss.from('collaborators').insert({ slug: 'noname', name: ' ' }).then((r) => r), 'a name is needed');
});

await step('collaborators: visitors see published profiles and public photographs only', async () => {
  const list = ok(await anon.from('collaborators').select('slug').order('slug'));
  assert.deepEqual(list.map((r) => r.slug), ['arun', 'meera', 'ravi'], 'drafts are not public');
  const m = ok(await anon.from('collaborators').select('photos').eq('slug', 'meera').single());
  assert.equal(m.photos.length, 1, 'private photograph removed for visitors');
  const pub = ok(await profs(anon, { action: 'list' })).professions;
  assert.deepEqual(pub.map((p) => [p.name, p.count]).sort(), [['Photographers', 2], ['Stone-carver', 1]]);
  assert.ok(!('total' in pub[0]), 'visitors do not see draft counts');
  assert.ok((await anon.from('collaborators').insert({ slug: 'x', name: 'X' })).error, 'visitors cannot add anyone');
});

await step('collaborators: staff need each permission and only save drafts; the administrator publishes', async () => {
  await denied(drafts(nina, { action: 'save', kind: 'collaborators', op: 'create', data: { slug: 'sana', name: 'Sana', profession: 'Weaver' } }), 'needs collaborators.create');
  ok(await manage(boss, { action: 'update', user_id: ninaId, category: 'collaborators', actions: ['collaborators.view', 'collaborators.create', 'collaborators.edit'] }));
  assert.ok((await nina.from('collaborators').insert({ slug: 'direct', name: 'Direct', status: 'published' })).error, 'staff never write public content directly');
  await denied(drafts(nina, { action: 'save', kind: 'collaborators', op: 'create', data: { slug: 'sana', name: 'Sana', photos: [{ src: 'media/x.jpg' }] } }), 'photographs need collaborators.media');
  assert.ok((await nina.from('collaborators').update({ featured: false }).eq('id', collabId)).error || (await mysql(`SELECT featured FROM collaborators WHERE id = '${collabId}'`)) === '1', 'featuring is administrator-only');
  const d = ok(await drafts(nina, { action: 'save', kind: 'collaborators', op: 'create', data: { slug: 'sana', name: 'Sana', profession: 'Weavers', story: '<p>Looms.</p>' } })).revision;
  assert.equal(d.title, 'Sana', 'drafts are named after the collaborator');
  assert.equal(await mysql("SELECT COUNT(*) FROM professions WHERE norm_key = 'weaver'"), '0', 'no category until it is published');
  ok(await drafts(nina, { action: 'submit', id: d.id }));
  assert.equal(ok(await anon.from('collaborators').select('id').eq('slug', 'sana')).length, 0, 'not public before approval');
  ok(await review(boss, { action: 'approve', id: d.id }));
  const s = ok(await anon.from('collaborators').select('profession, profession_id, story, featured').eq('slug', 'sana').single());
  assert.equal(s.profession, 'Weavers'); assert.ok(s.profession_id); assert.equal(s.featured, false);
  assert.equal(ok(await nina.from('collaborators').select('slug').eq('slug', 'lena')).length, 1, 'staff with view see drafts');
});

await step('collaborators: rename a category (permission), merge two (administrator only); old names keep working', async () => {
  const all = ok(await profs(boss, { action: 'list' })).professions;
  const photo = all.find((p) => p.name === 'Photographers'); const stone = all.find((p) => p.name === 'Stone-carver'); const weave = all.find((p) => p.name === 'Weavers');
  assert.equal(stone.total, 2, 'staff see drafts in the count');
  await denied(profs(nina, { action: 'rename', id: stone.id, name: 'Stone carving' }), 'rename needs collaborators.professions');
  ok(await manage(boss, { action: 'update', user_id: ninaId, category: 'collaborators', actions: ['collaborators.view', 'collaborators.create', 'collaborators.edit', 'collaborators.professions'] }));
  ok(await profs(nina, { action: 'rename', id: stone.id, name: 'Sculptors' }));
  const clash = await profs(nina, { action: 'rename', id: weave.id, name: 'sculptor' });
  assert.equal(clash.error?.context?.status, 409, 'a name that already exists asks for a merge');
  await denied(profs(nina, { action: 'merge', from_id: weave.id, into_id: stone.id }), 'merging is administrator-only');
  const m = ok(await profs(boss, { action: 'merge', from_id: stone.id, into_id: photo.id }));
  assert.equal(m.moved, 2);
  const left = ok(await profs(boss, { action: 'list' })).professions.map((p) => p.name).sort();
  assert.deepEqual(left, ['Photographers', 'Weavers'], 'the merged category disappears');
  const t = ok(await boss.from('collaborators').insert({ slug: 'tara', name: 'Tara', profession: 'Stone carver', status: 'published' }).select().single());
  assert.equal(t.profession_id, photo.id, 'its first name files people under the kept category');
  const u = ok(await boss.from('collaborators').insert({ slug: 'uma', name: 'Uma', profession: 'sculptor', status: 'published' }).select().single());
  assert.equal(u.profession_id, photo.id, 'so does the name it was renamed to');
  assert.equal(await mysql("SELECT COUNT(*) FROM audit_log WHERE action IN ('profession.rename', 'profession.merge')"), '2');
});

// ------------------------------------------------------------------------------ Student Community --
const stu = (c, body) => c.functions.invoke('students', { body });
const sam = client(), mia = client(), kid = client();
let samId, miaId, samPost;
const linkIn = async (to, re) => {
  for (let i = 0; i < 20; i++) {
    const list = await (await fetch(`${MAIL}/api/v1/search?query=${encodeURIComponent('to:' + to)}`)).json();
    const m = (list.messages || []).find((x) => re.test(x.Subject));
    if (m) { const full = await (await fetch(`${MAIL}/api/v1/message/${m.ID}`)).json(); return decodeURIComponent(full.HTML.match(/#t=([A-Za-z0-9_%-]+)/)[1]); }
    await new Promise((r) => setTimeout(r, 250));
  }
  throw new Error('no link email arrived');
};
const yearsAgo = (y, extraDays = 0) => { const d = new Date(); d.setFullYear(d.getFullYear() - y); d.setDate(d.getDate() - extraDays); return d.toISOString().slice(0, 10); };
const terms = { accept_terms: true, accept_privacy: true, accept_licence: true };
// MY STUDIO opens only after CRDC approves a Student Collaboration request (the full request flow is tested further on)
let approvals = 0;
const approveStudent = (uid) => mysql(`INSERT INTO collaboration_requests (id, code, user_id, kind, status, stage, statement, links, files, decided_at) VALUES (UUID(), 'CRDC-C-T-${++approvals}', '${uid}', 'student', 'approved', 'account_created', 'Test approval for the student steps.', '[]', '[]', UTC_TIMESTAMP(6)); INSERT INTO collab_accounts (id, user_id, request_id, kind, code, name) SELECT UUID(), user_id, id, 'student', CONCAT('CRDC-SCL-T', ${approvals}), 'Test student' FROM collaboration_requests WHERE code = 'CRDC-C-T-${approvals}'`);

await step('students: email code, terms and age are checked before a studio opens', async () => {
  samId = ok(await sam.auth.signUp({ email: 'sam@example.com', password: pw, options: reg('Sam') })).user.id;
  ok(await sam.auth.signInWithPassword({ email: 'sam@example.com', password: pw }));
  assert.equal(ok(await stu(sam, { action: 'me' })).student, null);
  assert.equal(ok(await stu(sam, { action: 'access' })).studio, false, 'no MY STUDIO for an ordinary customer');
  assert.equal(ok(await stu(sam, { action: 'me' })).can_enrol, false);
  await denied(stu(sam, { action: 'send_code' }), 'no studio before a Student Collaboration request is approved');
  await mysql(`INSERT INTO collaboration_requests (id, code, user_id, kind, status, statement, links, files) VALUES (UUID(), 'CRDC-C-T-P', '${samId}', 'student', 'submitted', 'Pending request for the student steps.', '[]', '[]')`);
  await denied(stu(sam, { action: 'send_code' }), 'a pending request is not enough');
  assert.equal(ok(await stu(sam, { action: 'access' })).studio, false, 'no MY STUDIO while the request is pending');
  await mysql("UPDATE collaboration_requests SET status = 'rejected', stage = 'declined' WHERE code = 'CRDC-C-T-P'");
  await denied(stu(sam, { action: 'send_code' }), 'nor a rejected one');
  await approveStudent(samId);
  assert.equal(ok(await stu(sam, { action: 'access' })).studio, true, 'MY STUDIO after approval');
  const t0 = Date.now() - 1000;
  ok(await stu(sam, { action: 'send_code' }));
  const code = await codeFor('sam@example.com', t0);
  await denied(stu(sam, { action: 'enrol', code, display_name: 'Sam Roy', birth_date: yearsAgo(22), accept_terms: true }), 'all three agreements are needed');
  await denied(stu(sam, { action: 'enrol', code: '000000', display_name: 'Sam Roy', birth_date: yearsAgo(22), ...terms }), 'a wrong code is refused');
  const me = ok(await stu(sam, { action: 'enrol', code, display_name: 'Sam Roy', birth_date: yearsAgo(22), institution: 'Govt. Art College', city: 'Kolkata', ...terms }));
  assert.equal(me.student.status, 'active'); assert.equal(me.student.publish_mode, 'approval'); assert.equal(me.student.show_city, true);
  await denied(stu(sam, { action: 'enrol', code, display_name: 'Again', birth_date: yearsAgo(22), ...terms }), 'enrol once only');
  const kidId = ok(await kid.auth.signUp({ email: 'kid@example.com', password: pw, options: reg('Kid') })).user.id; ok(await kid.auth.signInWithPassword({ email: 'kid@example.com', password: pw }));
  await approveStudent(kidId);
  const t1 = Date.now() - 1000; ok(await stu(kid, { action: 'send_code' }));
  const r = await stu(kid, { action: 'enrol', code: await codeFor('kid@example.com', t1), display_name: 'Kid', birth_date: yearsAgo(12, 300), ...terms });
  assert.equal(r.error?.context?.status, 403, 'under 13 cannot enrol');
  await denied(stu(boss, { action: 'send_code' }), 'staff accounts are not students');
  assert.ok((await anon.from('student_profiles').select('*')).error, 'student tables are not in the data API');
});

await step('students: 13 to 17 wait for a guardian; private details stay private', async () => {
  miaId = ok(await mia.auth.signUp({ email: 'mia@example.com', password: pw, options: reg('Mia') })).user.id;
  ok(await mia.auth.signInWithPassword({ email: 'mia@example.com', password: pw }));
  await approveStudent(miaId);
  const t0 = Date.now() - 1000; ok(await stu(mia, { action: 'send_code' }));
  const code = await codeFor('mia@example.com', t0);
  await denied(stu(mia, { action: 'enrol', code, display_name: 'Mia', birth_date: yearsAgo(15), guardian_email: 'mia@example.com', guardian_name: 'Mum', ...terms }), 'the guardian needs their own email');
  const me = ok(await stu(mia, { action: 'enrol', code, display_name: 'Mia K', birth_date: yearsAgo(15), city: 'Howrah', institution: 'St. Paul School', guardian_email: 'parent@example.com', guardian_name: 'Rina K', ...terms }));
  assert.equal(me.student.status, 'pending_guardian'); assert.equal(me.student.show_city, false, 'minors: city and school hidden');
  const d = ok(await stu(mia, { action: 'save_post', data: { title: 'Ink study' } })).post;   // drafts are fine while waiting
  await denied(stu(mia, { action: 'submit', id: d.id }), 'nothing is published before the guardian answers');
  await denied(stu(mia, { action: 'update_profile', show_city: true }), 'a minor cannot make their city public');
  const old = await linkIn('parent@example.com', /approve/i);
  ok(await stu(mia, { action: 'resend_guardian' }));
  await new Promise((r) => setTimeout(r, 600));
  const list = await (await fetch(`${MAIL}/api/v1/search?query=${encodeURIComponent('to:parent@example.com')}`)).json();
  assert.equal(list.messages.length, 2, 'a second link was sent');
  const latest = await (await fetch(`${MAIL}/api/v1/message/${list.messages[0].ID}`)).json();
  const token = decodeURIComponent(latest.HTML.match(/#t=([A-Za-z0-9_%-]+)/)[1]);
  assert.notEqual(token, old);
  assert.equal((await stu(anon, { action: 'guardian_decide', token: old, decision: 'approve' })).error?.context?.status, 409, 'the replaced link no longer works');
  const view = ok(await stu(anon, { action: 'guardian_view', token }));
  assert.equal(view.student.display_name, 'Mia K'); assert.equal(view.student.age, 15); assert.ok(!('birth_date' in view.student));
  assert.equal((await stu(anon, { action: 'guardian_view', token: 'x'.repeat(43) })).error?.context?.status, 404);
  ok(await stu(anon, { action: 'guardian_decide', token, decision: 'approve' }));
  assert.equal(ok(await stu(mia, { action: 'me' })).student.status, 'active');
  assert.ok(await codeless('mia@example.com', /studio is open/i), 'the student is told');
  assert.equal((await stu(anon, { action: 'guardian_decide', token, decision: 'decline' })).error?.context?.status, 409, 'answered once');
});

await step('students: approval mode (A): CRDC approves; private work and pictures stay safe', async () => {
  await denied(sam.storage.from('media').upload(`students/${miaId}/x.jpg`, new Uint8Array([1, 2, 3]), { contentType: 'image/jpeg' }), 'only their own folder');
  await denied(sam.storage.from('media').upload(`students/${samId}/x.html`, new Uint8Array([1, 2, 3]), { contentType: 'text/html' }), 'pictures only');
  ok(await sam.storage.from('media').upload(`students/${samId}/study.jpg`, new Uint8Array([255, 216, 255, 224]), { contentType: 'image/jpeg' }));
  await denied(sam.storage.from('media').upload(`students/${samId}/study.jpg`, new Uint8Array([1]), { contentType: 'image/jpeg', upsert: true }), 'no overwriting');
  await denied(stu(sam, { action: 'save_post', data: { title: 'X', cover: 'assets/images/works/ruin.jpg' } }), 'pictures from their own studio only');
  samPost = ok(await stu(sam, { action: 'save_post', data: { title: 'Pigment Field', kind: 'artwork', discipline: 'Painting', year: 2026, summary: 'Ochre on gesso',
    cover: `students/${samId}/study.jpg`, body: '<p onclick="steal()">Hello <script>alert(1)</script><a href="javascript:x">bad</a> <a href="https://example.com">good</a></p><iframe src="https://evil"></iframe>' } })).post;
  assert.ok(!/script|onclick|javascript|iframe/i.test(samPost.body), 'unsafe HTML removed: ' + samPost.body);
  assert.ok(samPost.body.includes('href="https://example.com"'));
  assert.ok(samPost.cover.includes(`students/${samId}/study.jpg`));
  assert.equal(ok(await stu(anon, { action: 'public_list' })).total, 0, 'drafts are private');
  ok(await stu(sam, { action: 'submit', id: samPost.id }));
  assert.equal(ok(await stu(anon, { action: 'public_list' })).total, 0, 'not public before approval');
  await denied(stu(mia, { action: 'save_post', id: samPost.id, data: { title: 'Mine now' } }), 'another student cannot touch it');
  await denied(stu(nina, { action: 'moderate', id: samPost.id, decision: 'approve' }), 'moderating needs students.moderate');
  ok(await manage(boss, { action: 'update', user_id: ninaId, category: 'students', actions: ['students.view', 'students.moderate'] }));
  const staffList = ok(await stu(nina, { action: 'admin_list' })).students;
  const mrow = staffList.find((s) => s.display_name === 'Mia K');
  assert.equal(mrow.age_group, '13–17'); assert.ok(!('guardian_email' in mrow) && !('email' in mrow) && !('age' in mrow), 'staff do not see personal details');
  assert.equal(ok(await stu(boss, { action: 'admin_list' })).students.find((s) => s.display_name === 'Mia K').guardian_email, 'parent@example.com', 'the administrator does');
  assert.equal(ok(await stu(nina, { action: 'admin_posts' })).posts.filter((p) => p.title === 'Ink study').length, 0, 'drafts stay private from CRDC too');
  await denied(stu(nina, { action: 'moderate', id: samPost.id, decision: 'request_changes' }), 'feedback needed');
  ok(await stu(nina, { action: 'moderate', id: samPost.id, decision: 'request_changes', feedback: 'Add the size.' }));
  ok(await stu(sam, { action: 'save_post', id: samPost.id, data: { summary: 'Ochre on gesso, 30 × 40 cm' } }));
  ok(await stu(sam, { action: 'submit', id: samPost.id }));
  await denied(stu(nina, { action: 'moderate', id: samPost.id, decision: 'approve' }), 'only the administrator approves');
  ok(await stu(nina, { action: 'moderate', id: samPost.id, decision: 'comment', feedback: 'Looks good.' }));
  assert.equal(ok(await stu(boss, { action: 'moderate', id: samPost.id, decision: 'approve_draft' })).post.status, 'approved');
  assert.equal(ok(await stu(anon, { action: 'public_list' })).total, 0, 'approved is not yet published');
  ok(await stu(boss, { action: 'moderate', id: samPost.id, decision: 'publish' }));
  const pub = ok(await stu(anon, { action: 'public_list' }));
  assert.equal(pub.total, 1); assert.equal(pub.posts[0].student.institution, 'Govt. Art College');
  assert.ok(!('birth_date' in pub.posts[0].student) && !('user_id' in pub.posts[0].student) && !('id' in pub.posts[0]));
  assert.deepEqual(pub.filters.disciplines, ['Painting']);
  assert.equal(ok(await stu(anon, { action: 'public_post', slug: pub.posts[0].slug })).post.title, 'Pigment Field');
  const hist = ok(await stu(sam, { action: 'history', id: samPost.id })).history;
  assert.deepEqual(hist.map((h) => h.action).slice(0, 4), ['publish', 'approve_draft', 'comment', 'submit']);
  // Editing published work in approval mode takes it off the site until approved again.
  const e = ok(await stu(sam, { action: 'save_post', id: samPost.id, data: { title: 'Pigment Field I' } }));
  assert.equal(e.post.status, 'draft'); assert.ok(e.note);
  assert.equal(ok(await stu(anon, { action: 'public_list' })).total, 0);
  ok(await stu(sam, { action: 'submit', id: samPost.id })); ok(await stu(boss, { action: 'moderate', id: samPost.id, decision: 'approve' }));
});

await step('students: no direct publishing, restricted mode, hide/hold, suspend; administrator-only rules', async () => {
  await denied(stu(nina, { action: 'set_mode', user_id: miaId, mode: 'restricted' }), 'modes are administrator-only');
  await denied(stu(boss, { action: 'set_mode', user_id: miaId, mode: 'direct' }), 'nobody publishes without approval');
  const p = ok(await stu(mia, { action: 'save_post', data: { title: 'River Sketch', summary: 'Pencil' } })).post;
  assert.equal(ok(await stu(mia, { action: 'submit', id: p.id })).post.status, 'submitted');
  ok(await stu(boss, { action: 'moderate', id: p.id, decision: 'approve' }));
  const mp = ok(await stu(anon, { action: 'public_student', slug: 'mia-k' }));
  assert.equal(mp.posts.length, 1); assert.ok(!('city' in mp.student) && !('institution' in mp.student), 'a minor’s city and school stay hidden');
  await denied(stu(nina, { action: 'moderate', id: p.id, decision: 'hide' }), 'hiding needs students.hide');
  ok(await manage(boss, { action: 'update', user_id: ninaId, category: 'students', actions: ['students.view', 'students.moderate', 'students.hide'] }));
  ok(await stu(nina, { action: 'moderate', id: p.id, decision: 'hold' }));
  assert.equal(ok(await stu(anon, { action: 'public_student', slug: 'mia-k' })).posts.length, 0, 'held work leaves the site');
  await denied(stu(mia, { action: 'save_post', id: p.id, data: { title: 'Changed' } }), 'held work is locked');
  await denied(stu(mia, { action: 'delete_post', id: p.id }), 'and cannot be deleted by the student');
  await denied(stu(nina, { action: 'moderate', id: p.id, decision: 'restore' }), 'publishing again is the administrator\'s');
  ok(await stu(boss, { action: 'moderate', id: p.id, decision: 'restore' }));
  ok(await stu(boss, { action: 'set_mode', user_id: miaId, mode: 'restricted' }));
  const q = ok(await stu(mia, { action: 'save_post', data: { title: 'Private work' } })).post;
  assert.equal((await stu(mia, { action: 'submit', id: q.id })).error?.context?.status, 403, 'restricted: keep work, cannot publish');
  await denied(stu(nina, { action: 'suspend', user_id: samId }), 'suspending is administrator-only');
  ok(await stu(boss, { action: 'suspend', user_id: samId, reason: 'Copyright check' }));
  assert.equal(ok(await stu(anon, { action: 'public_list' })).posts.filter((x) => x.title.startsWith('Pigment')).length, 0, 'a suspended student’s work leaves the site');
  await denied(stu(sam, { action: 'save_post', data: { title: 'While suspended' } }), 'a suspended student cannot work');
  await denied(sam.storage.from('media').upload(`students/${samId}/later.jpg`, new Uint8Array([1]), { contentType: 'image/jpeg' }), 'or upload');
  ok(await stu(boss, { action: 'reactivate', user_id: samId }));
  assert.equal(ok(await stu(anon, { action: 'public_list' })).posts.filter((x) => x.title.startsWith('Pigment')).length, 1);
  await denied(stu(nina, { action: 'admin_delete_post', id: p.id }), 'deleting needs students.delete');
  ok(await stu(boss, { action: 'admin_delete_post', id: p.id }));
  const log = await mysql("SELECT GROUP_CONCAT(DISTINCT action ORDER BY action) FROM audit_log WHERE section = 'students'");
  for (const a of ['student.enrol', 'student.guardian_approved', 'student.submit', 'student.approve', 'student.approve_draft', 'student.publish', 'student.comment', 'student.hold', 'student.mode', 'student.suspend', 'student.reactivate', 'student.admin_delete']) {
    assert.ok(log.includes(a), `activity log has ${a}`);
  }
});

await step('students: homepage card: 18+ design their own, under 18 get CRDC’s template, the administrator corrects and sets the template', async () => {
  assert.equal(ok(await stu(sam, { action: 'me' })).can_design, true, '22 years old: designs the card');
  assert.equal(ok(await stu(mia, { action: 'me' })).can_design, false, '15 years old: CRDC’s template');
  const design = { bg: { kind: 'color', value: '#112233' }, info: 'right', valign: 'top', text: 'light', fit: 'cover', scale: 200 };
  await denied(stu(sam, { action: 'save_post', id: samPost.id, data: { layout: { ...design, bg: { kind: 'color', value: 'red; background:url(x)' } } } }), 'colours are checked');
  await denied(stu(sam, { action: 'save_post', id: samPost.id, data: { layout: { ...design, bg: { kind: 'image', value: `students/${miaId}/x.jpg` } } } }), 'a background picture from their own studio only');
  await denied(stu(sam, { action: 'save_post', id: samPost.id, data: { layout: { ...design, bg: { kind: 'image', value: 'assets/images/works/ruin.jpg' } } } }), 'not the site’s pictures either');
  const saved = ok(await stu(sam, { action: 'save_post', id: samPost.id, data: { layout: { ...design, info: 'middle', extra: '<script>' } } })).post;
  assert.deepEqual(saved.layout, { bg: { kind: 'color', value: '#112233' }, info: 'left', valign: 'top', text: 'light', fit: 'cover', scale: 100 }, 'unknown values fall back, size is capped');
  ok(await stu(sam, { action: 'save_post', id: samPost.id, data: { layout: { ...design, bg: { kind: 'image', value: `students/${samId}/study.jpg` } } } }));
  ok(await stu(sam, { action: 'submit', id: samPost.id })); ok(await stu(boss, { action: 'moderate', id: samPost.id, decision: 'approve' }));
  const pub = ok(await stu(anon, { action: 'public_list' })).posts.find((x) => x.title.startsWith('Pigment'));
  assert.equal(pub.layout.info, 'right'); assert.ok(pub.layout.bg.value.endsWith(`students/${samId}/study.jpg`), 'the published card is the student’s design');
  // Under 18: whatever is sent, the card is CRDC’s template.
  ok(await stu(boss, { action: 'set_mode', user_id: miaId, mode: 'approval' }));
  const m = ok(await stu(mia, { action: 'save_post', data: { title: 'Clay Bird', summary: 'Fired clay', layout: design } })).post;
  assert.equal(m.layout, null, 'a minor’s design is not stored');
  ok(await stu(mia, { action: 'submit', id: m.id })); ok(await stu(boss, { action: 'moderate', id: m.id, decision: 'approve' }));
  const tpl = ok(await stu(anon, { action: 'template' }));
  assert.deepEqual(ok(await stu(anon, { action: 'public_student', slug: 'mia-k' })).posts.find((x) => x.title === 'Clay Bird').layout, tpl.template);
  await denied(stu(nina, { action: 'set_template', layout: { bg: { kind: 'preset', value: 'lapis' } } }), 'the template is administrator-only');
  ok(await stu(boss, { action: 'set_template', layout: { bg: { kind: 'preset', value: 'lapis' }, info: 'right', valign: 'bottom', text: 'light', fit: 'contain', scale: 80 } }));
  assert.equal(ok(await stu(anon, { action: 'public_student', slug: 'mia-k' })).posts.find((x) => x.title === 'Clay Bird').layout.bg.value, 'lapis', 'the new template is used at once');
  // The administrator corrects a card (a picture from the site or the media library is allowed for CRDC).
  await denied(stu(nina, { action: 'admin_edit_post', id: m.id, data: { layout: design } }), 'correcting is administrator-only');
  await denied(stu(boss, { action: 'admin_edit_post', id: m.id, data: { layout: { ...design, bg: { kind: 'image', value: 'https://evil.example/x.jpg' } } } }), 'outside pictures refused');
  ok(await stu(boss, { action: 'admin_edit_post', id: m.id, data: { layout: { ...design, bg: { kind: 'image', value: 'assets/images/works/ruin.jpg' } }, note: 'Card adjusted' } }));
  const card = ok(await stu(boss, { action: 'admin_post', id: m.id }));
  assert.equal(card.card.bg.value, 'assets/images/works/ruin.jpg'); assert.equal(card.post.layout.scale, 100);
  assert.equal(ok(await stu(anon, { action: 'public_student', slug: 'mia-k' })).posts.find((x) => x.title === 'Clay Bird').layout.bg.kind, 'image');
  ok(await stu(boss, { action: 'admin_edit_post', id: m.id, data: { layout: null } }));
  assert.equal(ok(await stu(anon, { action: 'public_student', slug: 'mia-k' })).posts.find((x) => x.title === 'Clay Bird').layout.bg.value, 'lapis', 'back to the template');
  const log = await mysql("SELECT GROUP_CONCAT(DISTINCT action ORDER BY action) FROM audit_log WHERE section = 'students'");
  assert.ok(log.includes('student.template'), 'template changes are logged');
});

await step('homepage statistics: counted from the database, administrator adjustments, nothing made up', async () => {
  const stats = (c) => c.functions.invoke('stats', { body: {} });
  const s0 = ok(await stats(anon));
  assert.equal(s0.counts.student_works, +(await mysql("SELECT COUNT(*) FROM student_posts p JOIN student_profiles s ON s.user_id = p.student_id WHERE p.status = 'published' AND s.status = 'active' AND s.kind = 'student'")));
  assert.equal(s0.counts.artworks, +(await mysql("SELECT COUNT(*) FROM artworks WHERE status = 'published'")));
  for (const it of s0.items) assert.ok(it.value > 0 && it.label, 'zero counts are not shown');
  assert.ok(!s0.items.some((x) => x.source === 'student_works'), 'only the default numbers until the administrator chooses');
  await denied(nina.from('site_settings').upsert({ key: 'stats', value: { items: [] } }), 'staff cannot change the numbers directly');
  ok(await boss.from('site_settings').upsert({ key: 'stats', value: { show: true, title: 'In numbers', items: [
    { source: 'student_works', label: 'Student works', add: 5, show: true }, { source: 'consultations', show: true },
    { source: 'custom', label: 'Years of research', value: '12+', show: true }, { source: 'custom', label: '', value: '3', show: true },
    { source: 'artworks', show: false }, { source: 'nonsense', label: 'Fake', add: 999 }] } }));
  const s1 = ok(await stats(anon));
  assert.equal(s1.title, 'In numbers');
  assert.deepEqual(s1.items.map((x) => [x.source, x.label, x.value]), [['student_works', 'Student works', s0.counts.student_works + 5],
    ...(s0.counts.consultations ? [['consultations', 'Consultations completed', s0.counts.consultations]] : []), ['custom', 'Years of research', '12+']],
    'counted + added; empty, hidden, unknown and zero lines are left out');
  ok(await boss.from('site_settings').upsert({ key: 'stats', value: { show: false, items: [{ source: 'student_works', show: true }] } }));
  assert.equal(ok(await stats(anon)).items.length, 0, 'the section can be switched off');
  ok(await boss.from('site_settings').delete().eq('key', 'stats'));
});

const bill = (c, body) => c.functions.invoke('bills', { body });
const st = (r) => r.error?.context?.status;

await step('bills: GST per line from approved codes, worked out on the server; "supplier not registered" until CRDC has a GSTIN', async () => {
  const msgOf = async (r) => { const j = await r.error?.context?.json?.().catch(() => null); return j?.error || j?.message || r.error?.message || ''; };
  assert.ok((await boss.from('bills').select('*')).error, 'bills are not in the data API');
  assert.equal(st(await bill(anon, { action: 'list' })), 401);
  assert.equal(st(await bill(sam, { action: 'list' })), 403, 'customers cannot list bills');
  assert.equal(st(await bill(nina, { action: 'save', customer: { name: 'X' } })), 403, 'preparing bills needs billing.create');
  ok(await manage(boss, { action: 'update', user_id: ninaId, category: 'billing', actions: ['billing.view', 'billing.create', 'billing.issue'] }));
  const s0 = ok(await bill(nina, { action: 'settings' }));
  assert.equal(s0.registered, false, 'no GSTIN saved yet');
  assert.equal(s0.can_tax, false, 'staff do not approve tax details');
  assert.deepEqual(s0.treatments.map((t) => t.key), ['taxable', 'nil_rated', 'exempt', 'non_gst', 'out_of_scope', 'unregistered']);
  // Not registered: every line is "Supplier not registered", no GST whatever the browser sends.
  const nb = ok(await bill(nina, { action: 'save', kind: 'gst', total_paise: 1, customer: { name: 'Sam Roy', email: 'SAM@example.com', state: 'West Bengal' },
    items: [{ label: 'Pigment workshop', qty: 2, rate_paise: 100000, gst_rate: 18, treatment: 'taxable' }, { label: '' }] })).bill;
  assert.equal(nb.status, 'draft'); assert.equal(nb.number ?? null, null);
  assert.equal(nb.kind, 'non_gst', 'the type follows the lines, not the browser');
  assert.equal(nb.total_paise, 200000, 'total from the lines, not from the browser');
  assert.equal(nb.tax_paise, 0, 'no GST while not registered');
  assert.equal(nb.items.length, 1); assert.equal(nb.items[0].gst_rate, null); assert.equal(nb.items[0].treatment, 'unregistered');
  assert.equal(nb.supplier.title, 'Bill'); assert.ok(/not registered/i.test(nb.supplier.declaration));
  assert.equal(nb.user_id, samId, 'linked to the customer account by email');
  await denied(bill(nina, { action: 'save', id: nb.id, customer: { name: 'Sam', gstin: 'BAD' }, items: [] }), 'a bad customer GSTIN is refused');
  await denied(bill(nina, { action: 'save', customer: { name: 'Sam', state: 'Atlantis' } }), 'states come from the list');
  const tax = ok(await boss.from('site_settings').select('value').eq('key', 'tax').single()).value;
  ok(await boss.from('site_settings').update({ value: { ...tax, gstin: '19ABCDE1234F1Z5', state: 'West Bengal' } }).eq('key', 'tax'));
  assert.equal(ok(await bill(nina, { action: 'settings' })).registered, true);
  // Registered: each line needs its own treatment; one rate is never applied to mixed lines.
  const lines = [{ label: 'Restoration of a painting', treatment: 'taxable', hsn: '998729', qty: 1, rate_paise: 1000000, gst_rate: 18 },
    { label: 'Painting', treatment: 'taxable', hsn: '9701', qty: 2, rate_paise: 250050, gst_rate: 5 }];
  const g = ok(await bill(nina, { action: 'save', customer: { name: 'Studio Pvt Ltd', state: 'West Bengal', gstin: '19AAACS1234K1Z2' }, place_of_supply: 'West Bengal', items: lines })).bill;
  assert.equal(g.kind, 'gst');
  // Same state: CGST + SGST. 10,000.00 @18% + 2 x 2,500.50 @5% = 15,001.00 taxable, 2,050.05 GST, total rounded to the rupee.
  assert.deepEqual([g.taxable_paise, g.tax_paise, g.cgst_paise, g.sgst_paise, g.igst_paise, g.total_paise, g.round_off_paise], [1500100, 205005, 102502, 102503, 0, 1705100, -5]);
  let r = ok(await bill(nina, { action: 'save', id: g.id, customer: { ...g.customer, state: 'Maharashtra', gstin: '' }, place_of_supply: 'Maharashtra', items: lines })).bill;
  assert.deepEqual([r.cgst_paise, r.sgst_paise, r.igst_paise], [0, 0, 205005], 'another state: IGST');
  r = ok(await bill(nina, { action: 'save', id: g.id, customer: g.customer, place_of_supply: 'West Bengal', items: lines })).bill;
  assert.equal(st(await bill(nina, { action: 'issue', id: g.id })), 403, 'GST tax invoices: someone who approves tax details');
  await denied(bill(nina, { action: 'save', customer: { name: 'Y', state: 'Maharashtra', gstin: '19AAACS1234K1Z2' } }), 'GSTIN state code must match the state');
  const inc = ok(await bill(nina, { action: 'save', price_mode: 'inclusive', customer: { name: 'Walk-in' }, place_of_supply: 'West Bengal', items: [{ label: 'Print', treatment: 'taxable', hsn: '4911', qty: 1, rate_paise: 1180000, gst_rate: 18 }] })).bill;
  assert.deepEqual([inc.taxable_paise, inc.tax_paise, inc.total_paise], [1000000, 180000, 1180000], 'prices that include GST');
  await denied(bill(boss, { action: 'save', id: inc.id, items: [{ label: 'Print', treatment: 'taxable', qty: 1, rate_paise: 100, gst_rate: 12 }], customer: { name: 'W' } }), '12% is no longer a GST rate');
  const nohsn = ok(await bill(boss, { action: 'save', customer: { name: 'Z' }, place_of_supply: 'West Bengal', items: [{ label: 'Thing', treatment: 'taxable', qty: 1, rate_paise: 100, gst_rate: 18 }] })).bill;
  await denied(bill(boss, { action: 'issue', id: nohsn.id }), 'GST lines need a code');
  const notype = ok(await bill(boss, { action: 'save', customer: { name: 'Z' }, place_of_supply: 'West Bengal', items: [{ label: 'Thing', qty: 1, rate_paise: 100 }] })).bill;
  assert.match(await msgOf(await bill(boss, { action: 'issue', id: notype.id })), /how GST applies/, 'every line is classified before issue');
  ok(await bill(boss, { action: 'delete', id: nohsn.id })); ok(await bill(boss, { action: 'delete', id: notype.id }));
  // Codes must be approved (with the date they were checked) before a bill can use them.
  assert.match(await msgOf(await bill(boss, { action: 'issue', id: g.id })), /not approved/, 'the starter list is not approved');
  const approve = async (code, extra = {}) => {
    const c = ok(await bill(boss, { action: 'codes', q: code })).codes.find((x) => x.code === code);
    return ok(await bill(boss, { action: 'code_save', id: c.id, code, description: c.description, treatment: c.treatment, rate: c.rate, source: 'GST portal search', verified_on: '2026-12-15', approve: true, ...extra })).code;
  };
  assert.equal(st(await bill(nina, { action: 'code_approve', ids: [g.id] })), 403, 'staff cannot approve codes');
  const c1 = await approve('998729'); assert.equal(c1.approved, true); assert.ok(c1.approved_by);
  await approve('9701');
  const gi = ok(await bill(boss, { action: 'issue', id: g.id })).bill;
  assert.match(gi.number, /^TI\/\d\d-\d\d\/00001$/);
  assert.equal(gi.status, 'issued'); assert.equal(gi.supplier.gstin, '19ABCDE1234F1Z5'); assert.equal(gi.supplier.title, 'Tax Invoice');
  assert.equal(gi.items[0].tax_ref.code, '998729'); assert.equal(gi.items[0].tax_ref.source, 'GST portal search'); assert.equal(gi.items[0].tax_ref.verified_on, '2026-12-15');
  assert.ok(gi.items[0].tax_ref.approved_by && gi.items[0].tax_ref.approved_at, 'who approved the code and when, frozen on the bill');
  // A later change to the code needs a new approval but leaves the issued bill as it was.
  const c1b = await approve('998729', { approve: false, description: 'Restoration services (edited)' });
  assert.equal(c1b.approved, false, 'changing a code clears its approval');
  assert.equal(ok(await bill(boss, { action: 'get', id: gi.id })).bill.items[0].tax_ref.description, c1.description, 'the issued bill keeps its frozen copy');
  await approve('998729');
  assert.equal(st(await bill(boss, { action: 'save', id: g.id, customer: { name: 'Changed' }, items: [] })), 409, 'issued bills cannot be edited');
  assert.equal(st(await bill(boss, { action: 'delete', id: g.id })), 409, 'or deleted');
  assert.equal(st(await bill(boss, { action: 'issue', id: g.id })), 409, 'or issued twice');
  // A registered bill with no GST: staff may issue it; "Supplier not registered" is no longer allowed.
  await denied(bill(nina, { action: 'save', id: nb.id, customer: nb.customer, items: [{ ...nb.items[0], treatment: 'unregistered' }] }), 'not registered is refused once registered');
  const future = new Date(Date.now() + 3 * 864e5).toISOString().slice(0, 10);
  const nbItems = [{ label: 'Pigment workshop', qty: 2, rate_paise: 100000, treatment: 'out_of_scope' }];
  ok(await bill(nina, { action: 'save', id: nb.id, bill_date: future, customer: nb.customer, items: nbItems }));
  await denied(bill(nina, { action: 'issue', id: nb.id }), 'no bills dated in the future');
  ok(await bill(nina, { action: 'save', id: nb.id, customer: nb.customer, items: nbItems }));
  const ni = ok(await bill(nina, { action: 'issue', id: nb.id })).bill;
  assert.match(ni.number, /^BL\/\d\d-\d\d\/00001$/, 'bills without GST have their own series');
  assert.equal(ni.supplier.title, 'Bill of Supply', 'once registered, a bill without GST is a bill of supply');
  assert.equal(ni.items[0].tax_ref.label, 'Not a supply (out of scope)', 'the treatment is printed, never a blanket “exempt”');
  assert.equal(ni.supplier.account_no, undefined, 'staff never see the bank account');
  assert.equal(ok(await bill(boss, { action: 'get', id: ni.id })).bill.supplier.account_no, '123456789012');
  // Line or group calculation: 3 lines of ₹0.05 at 18% are 1 paisa each per line, 2 paise for the group.
  const calcItems = [1, 2, 3].map((n) => ({ label: `Card ${n}`, treatment: 'taxable', hsn: '9701', qty: 1, rate_paise: 10, gst_rate: 5 }));
  const lineB = ok(await bill(boss, { action: 'save', customer: { name: 'Calc' }, place_of_supply: 'Maharashtra', items: calcItems })).bill;
  assert.equal(lineB.tax_paise, 3, 'per line: rounded on each line');
  const t2 = ok(await boss.from('site_settings').select('value').eq('key', 'tax').single()).value;
  ok(await boss.from('site_settings').update({ value: { ...t2, calc_mode: 'total' } }).eq('key', 'tax'));
  assert.equal(ok(await bill(boss, { action: 'save', id: lineB.id, customer: { name: 'Calc' }, place_of_supply: 'Maharashtra', items: calcItems })).bill.tax_paise, 2, 'per group of lines with the same treatment and rate');
  ok(await boss.from('site_settings').update({ value: t2 }).eq('key', 'tax'));
  ok(await bill(boss, { action: 'delete', id: lineB.id }));
  // The customer sees their issued bill, nothing else.
  const mine = ok(await bill(sam, { action: 'mine' })).bills;
  assert.deepEqual(mine.map((x) => x.number), [ni.number]);
  assert.equal(ok(await bill(sam, { action: 'get', id: ni.id })).bill.total_paise, 200000);
  assert.equal(st(await bill(sam, { action: 'get', id: g.id })), 404, 'not someone else’s bill');
  assert.equal(st(await bill(sam, { action: 'get', id: inc.id })), 404, 'not a draft');
  // Cancel: administrator only, with a reason; the number stays.
  assert.equal(st(await bill(nina, { action: 'cancel', id: gi.id, reason: 'x' })), 403);
  await denied(bill(boss, { action: 'cancel', id: gi.id, reason: '' }), 'a reason is needed');
  const gc = ok(await bill(boss, { action: 'cancel', id: gi.id, reason: 'Wrong customer' })).bill;
  assert.equal(gc.status, 'cancelled'); assert.equal(gc.number, gi.number);
  const copy = ok(await bill(nina, { action: 'duplicate', id: gi.id })).bill;
  assert.equal(copy.status, 'draft'); assert.equal(copy.kind, 'gst'); assert.equal(copy.items.length, 2); assert.equal(copy.items[0].tax_ref ?? null, null, 'a copy is checked again when issued');
  const next = ok(await bill(boss, { action: 'issue', id: copy.id })).bill;
  assert.match(next.number, /\/00002$/, 'numbers are never reused');
  const log = await mysql("SELECT GROUP_CONCAT(DISTINCT action ORDER BY action) FROM audit_log WHERE section = 'billing'");
  for (const a of ['bill.create', 'bill.edit', 'bill.issue', 'bill.cancel', 'bill.delete_draft']) assert.ok(log.includes(a), `activity log has ${a}`);
});

await step('bills: HSN/SAC codes show their source; CSV import is previewed, then confirmed (administrator)', async () => {
  const { codes } = ok(await bill(nina, { action: 'codes', q: '9701' }));
  assert.equal(codes[0].rate, 5); assert.equal(codes[0].source, 'GST portal search'); assert.equal(codes[0].approved, true, 'approved in the step before');
  const c4911 = ok(await bill(nina, { action: 'codes', q: '4911' })).codes[0];
  assert.match(c4911.source, /CRDC list/); assert.equal(c4911.verified_on, null); assert.equal(c4911.approved, false, 'the starter list waits for approval');
  assert.ok(ok(await bill(nina, { action: 'codes', q: 'restoration' })).codes.some((c) => c.code === '998729' && c.kind === 'sac'));
  assert.equal(st(await bill(sam, { action: 'codes' })), 403);
  assert.equal(st(await bill(nina, { action: 'code_save', code: '4421', description: 'x', rate: 18 })), 403, 'codes: administrator only');
  assert.equal(st(await bill(nina, { action: 'codes_import', rows: [{ code: '4421', description: 'x' }], source: 's' })), 403);
  const rows = [{ code: '9701', description: 'Paintings, drawings and pastels executed entirely by hand; collages, mosaics', rate: '5%' },
    { code: '4421', description: 'Other articles of wood', rate: '18' }, { code: 'abc', description: 'Bad' }, { code: '9703', description: 'Sculptures', rate: '12' }];
  await denied(bill(boss, { action: 'codes_import', rows }), 'the source is required');
  const before = Number(await mysql('SELECT COUNT(*) FROM tax_codes'));
  const pv = ok(await bill(boss, { action: 'codes_import', rows, source: 'Accountant sheet Dec 2026', verified_on: '2026-12-16' }));
  assert.equal(pv.preview, true);
  assert.deepEqual(pv.summary, { added: 1, updated: 1, unchanged: 0, skipped: 2 });
  assert.equal(Number(await mysql('SELECT COUNT(*) FROM tax_codes')), before, 'the preview saves nothing');
  const ap = ok(await bill(boss, { action: 'codes_import', rows, source: 'Accountant sheet Dec 2026', verified_on: '2026-12-16', apply: true, file_name: 'codes.csv' }));
  assert.deepEqual(ap.summary, pv.summary);
  const c97 = ok(await bill(nina, { action: 'codes', q: '9701' })).codes[0];
  assert.equal(c97.verified_on, '2026-12-16'); assert.equal(c97.source, 'Accountant sheet Dec 2026');
  assert.equal(c97.approved, false, 'an imported change needs a fresh approval');
  assert.equal(ok(await bill(nina, { action: 'imports' })).imports[0].file_name, 'codes.csv');
  // The same file again changes nothing; a code repeated inside one file is imported once
  assert.deepEqual(ok(await bill(boss, { action: 'codes_import', rows, source: 'Accountant sheet Dec 2026', verified_on: '2026-12-16' })).summary, { added: 0, updated: 0, unchanged: 2, skipped: 2 }, 'a second import of the same file adds nothing');
  const dup = ok(await bill(boss, { action: 'codes_import', rows: [{ code: '4202', description: 'Trunks and cases', rate: '18' }, { code: '4202', description: 'Trunks and cases', rate: '18' }], source: 'test' }));
  assert.equal(dup.summary.added, 1); assert.match(dup.skipped[0].reason, /Repeats row 2/);
  const saved = ok(await bill(boss, { action: 'code_save', code: '4421', description: 'Other articles of wood', rate: '', source: 'Typed', active: false })).code;
  assert.equal(saved.rate, null); assert.equal(saved.active, false);
  assert.ok(!ok(await bill(nina, { action: 'codes', q: '4421' })).codes.some((c) => c.id === saved.id), 'switched-off codes are not offered');
});

const PNG_A = 'iVBORw0KGgoAAAANSUhEUgAAACAAAAAYCAYAAACbU/80AAAAK0lEQVR4nO3OIQEAAAgDMHJSiyI0hBg3E/Ornb6kEhAQEBAQEBAQEBBIBx60MdRqU0EtkAAAAABJRU5ErkJggg==';
const PNG_MASK = 'iVBORw0KGgoAAAANSUhEUgAAACAAAAAYCAYAAACbU/80AAAAGUlEQVR4nO3BAQEAAACCIP+vbkhAAQAA7wYMGAABYZNGoAAAAABJRU5ErkJggg==';
const PNG_SMALL = 'iVBORw0KGgoAAAANSUhEUgAAABAAAAAQCAYAAAAf8/9hAAAAEklEQVR4nGNgGAWjYBSMAggAAAQQAAFVN1rQAAAAAElFTkSuQmCC';
const ai = (c, body) => c.functions.invoke('ai', { body });

await step('AI Image Assistant: permission, key stays on the server, result saved as a new file, discard, usage log and monthly limit', async () => {
  assert.equal(st(await ai(anon, { action: 'status' })), 401);
  assert.equal(st(await ai(sam, { action: 'status' })), 403, 'customers cannot use it');
  const s0 = ok(await ai(nina, { action: 'status' }));
  assert.equal(s0.configured, true); assert.equal(s0.allowed, false); assert.equal(s0.limit, 3);
  assert.ok(!JSON.stringify(s0).includes('sk-test'), 'the key never leaves the server');
  assert.equal(st(await ai(nina, { action: 'edit', prompt: 'Remove the background', image: PNG_A })), 403, 'needs the AI permission');
  ok(await manage(boss, { action: 'update', user_id: ninaId, category: 'media', actions: ['media.upload', 'media.image', 'media.edit_own', 'media.ai'] }));
  assert.equal(ok(await ai(nina, { action: 'status' })).allowed, true);
  await denied(ai(nina, { action: 'edit', prompt: 'x', image: PNG_A }), 'an instruction is required');
  await denied(ai(nina, { action: 'edit', prompt: 'Remove the background', image: 'not an image' }), 'only PNG pictures');
  await denied(ai(nina, { action: 'edit', prompt: 'Remove the background', image: PNG_A, mask: PNG_SMALL }), 'the mask must match the picture');
  const r = ok(await ai(nina, { action: 'edit', prompt: 'Remove the background and preserve the sculpture', image: `data:image/png;base64,${PNG_A}`, mask: PNG_MASK }));
  assert.match(r.url, /\/media\/originals\/\d{4}-\d{2}\/ai-/); assert.equal(r.width, 32); assert.equal(r.used, 1);
  const asset = ok(await nina.functions.invoke('media', { body: { action: 'get', id: r.asset_id } })).asset;
  assert.equal(asset.section, 'ai'); assert.equal(asset.recipe.ai.prompt, 'Remove the background and preserve the sculpture'); assert.equal(asset.recipe.ai.masked, true);
  assert.equal((await fetch(r.url)).status, 200, 'the result is a real file');
  // A failed request is logged but not counted
  await denied(ai(nina, { action: 'edit', prompt: 'please fail', image: PNG_A }), 'an AI refusal is shown');
  const nc = await denied(ai(nina, { action: 'edit', prompt: 'no credit please', image: PNG_A }), 'no credit is shown');
  const ncj = await nc.error.context.json(); assert.match(ncj.error || ncj.message || '', /no credit left/, 'an empty AI account is named plainly');
  assert.equal(ok(await ai(nina, { action: 'status' })).used, 1);
  // Discard deletes the generated file; another person cannot touch the request
  assert.equal(st(await ai(emma, { action: 'discard', job_id: r.job_id })), 403);
  assert.equal(ok(await ai(nina, { action: 'discard', job_id: r.job_id })).deleted, true);
  assert.notEqual((await fetch(r.url)).status, 200, 'the file is gone');
  assert.equal(st(await nina.functions.invoke('media', { body: { action: 'get', id: r.asset_id } })), 404);
  const r2 = ok(await ai(nina, { action: 'edit', prompt: 'Warmer light', image: PNG_A }));
  ok(await ai(nina, { action: 'applied', job_id: r2.job_id }));
  ok(await ai(nina, { action: 'discard', job_id: r2.job_id }));
  assert.equal((await fetch(r2.url)).status, 200, 'an applied result is kept');
  ok(await ai(nina, { action: 'edit', prompt: 'Cooler light', image: PNG_A }));
  assert.equal(st(await ai(nina, { action: 'edit', prompt: 'One more', image: PNG_A })), 429, 'monthly limit');
  // Administrator: history and limit
  assert.equal(st(await ai(nina, { action: 'limit', limit: 100 })), 403);
  assert.equal(st(await ai(nina, { action: 'history' })), 403);
  const h = ok(await ai(boss, { action: 'history' }));
  assert.deepEqual(h.jobs.map((j) => j.status), ['ok', 'applied', 'error', 'error', 'discarded']);
  assert.equal(h.jobs[0].email, 'nina@example.com');
  assert.equal(ok(await ai(boss, { action: 'limit', limit: 10 })).limit, 10);
  ok(await ai(nina, { action: 'edit', prompt: 'One more', image: PNG_A }));
  assert.ok((await boss.from('ai_jobs').select('*')).error, 'the usage log is not in the data API');
  const log = await mysql("SELECT COUNT(*) FROM audit_log WHERE action = 'ai.image_edit'");
  assert.equal(Number(log), 6, 'every request is in the activity history');
});

const design = (c, body) => c.functions.invoke('design', { body });
const homeDesign = async () => ok(await anon.from('site_settings').select('value').eq('key', 'design:home').single()).value;
const copy = (v) => JSON.parse(JSON.stringify(v));
const saveDesign = (c, data) => drafts(c, { action: 'save', kind: 'site_settings', op: 'update', target_id: 'design:home', data });
await step('Homepage Design Studio: only safe values are stored; the administrator publishes; every version is kept', async () => {
  const dirty = { theme: { colors: { bg: '#0d1530', heading: 'red;}body{display:none', text: 'rgba(241, 235, 223, .9)' }, heading_font: 'comic' },
    sections: [
      { id: 'opening', type: 'builtin', key: 'opening', locked: true, style: { pad_top: 99, bg: { image: 'javascript:alert(1)', overlay: '#00000080', blur: 4 } } },
      { id: 'hello', type: 'text', content: { title: '<script>alert(1)</script>Welcome', text: 'Line one', buttons: [{ label: 'Book', href: 'javascript:alert(1)' }, { label: 'Visit', href: 'pages/booking/booking.html', style: 'gold' }] }, style: { surface: 'dark' } },
      { id: 'x', type: 'html', content: { html: '<b>hi</b>' } },
      { id: 'pic', type: 'image', content: { src: 'https://example.com/a.jpg"onerror="x', alt: 'A' }, style: { bg: { image: '/api/storage/v1/object/public/media/originals/2026-12/a.jpg' } } },
      { id: 'works', type: 'builtin', key: 'works', hidden: true },
      { id: 'works2', type: 'builtin', key: 'works' },
      { id: 'feed1', type: 'feed', content: { source: 'students', limit: 50 } },
    ] };
  ok(await boss.from('site_settings').upsert({ key: 'design:home', value: dirty }));
  const pub = await homeDesign();
  assert.equal(pub.theme.colors.bg, '#0d1530'); assert.equal(pub.theme.colors.heading, undefined, 'CSS text is never stored'); assert.equal(pub.theme.heading_font, undefined);
  assert.deepEqual(pub.sections.map((x) => x.id), ['opening', 'hello', 'pic', 'works', 'feed1'], 'unknown types and duplicate homepage sections are dropped');
  const [op, hello, pic, , feed] = pub.sections;
  assert.equal(op.style.pad_top, 20); assert.equal(op.style.bg.image, undefined); assert.equal(op.style.bg.overlay, '#00000080'); assert.equal(op.locked, true);
  assert.equal(hello.content.title, '<script>alert(1)</script>Welcome', 'text stays plain text (the page escapes it)');
  assert.deepEqual(hello.content.buttons, [{ label: 'Visit', href: 'pages/booking/booking.html', style: 'gold' }], 'javascript: links are dropped');
  assert.equal(pic.content.src, undefined); assert.equal(pic.style.bg.image, '/api/storage/v1/object/public/media/originals/2026-12/a.jpg');
  assert.equal(feed.content.limit, 12);
  const v = ok(await review(boss, { action: 'versions', kind: 'site_settings', target_id: 'design:home' }));
  assert.equal(v[0].action, 'created'); assert.equal(v[0].section, 'design');
});

await step('Homepage Design Studio: staff need the permission, save drafts only, cannot touch locked sections; the administrator approves', async () => {
  const pub = await homeDesign();
  assert.equal(st(await design(sam, { action: 'status' })), 403, 'customers cannot use it');
  await denied(saveDesign(nina, pub), 'needs Homepage Design Studio: edit');
  ok(await manage(boss, { action: 'update', user_id: ninaId, category: 'design', actions: ['design.view', 'design.edit'] }));
  await denied(nina.from('site_settings').upsert({ key: 'design:home', value: pub }), 'staff never write the live design');
  const touch = copy(pub); touch.sections[0].style.pad_top = 2;
  const no = await denied(saveDesign(nina, touch), 'a locked section cannot be changed');
  assert.match(JSON.stringify(await no.error.context.json()), /locked by the administrator/);
  const gone = copy(pub); gone.sections = gone.sections.filter((x) => x.id !== 'opening');
  await denied(saveDesign(nina, gone), 'a locked section cannot be removed');
  const lock = copy(pub); lock.sections[1].locked = true;
  await denied(saveDesign(nina, lock), 'only the administrator locks');
  const lockTheme = copy(pub); lockTheme.lock_theme = true;
  await denied(saveDesign(nina, lockTheme), 'only the administrator locks the theme');
  const pic = copy(pub); pic.sections[1].style.bg = { image: '/api/storage/v1/object/public/media/originals/2026-12/b.jpg' };
  await denied(saveDesign(nina, pic), 'pictures need Homepage Design Studio: pictures and videos');
  // Allowed: reorder (the locked section moves with the others, unchanged), restyle, add a section
  const mine = copy(pub); mine.sections.reverse();
  mine.sections.find((x) => x.id === 'hello').style.pad_top = 3;
  mine.sections.push({ id: 'staff-note', type: 'text', content: { title: 'From the studio' } });
  const rev = ok(await saveDesign(nina, mine)).revision;
  assert.equal(rev.section, 'design');
  ok(await drafts(nina, { action: 'submit', id: rev.id }));
  assert.equal((await homeDesign()).sections[0].id, 'opening', 'nothing changes before approval');
  ok(await review(boss, { action: 'approve', id: rev.id }));
  const live = await homeDesign();
  assert.equal(live.sections.at(-1).id, 'staff-note'); assert.equal(live.sections.find((x) => x.id === 'hello').style.pad_top, 3);
  assert.deepEqual(live.sections.find((x) => x.id === 'opening'), pub.sections[0], 'the locked section is unchanged');
  // With the pictures permission, a picture can be proposed
  ok(await manage(boss, { action: 'update', user_id: ninaId, category: 'design', actions: ['design.view', 'design.edit', 'design.media'] }));
  const pic2 = copy(live); pic2.sections.find((x) => x.id === 'hello').style.bg = { image: '/api/storage/v1/object/public/media/originals/2026-12/b.jpg', blur: 3 };
  const r2 = ok(await saveDesign(nina, pic2)).revision;
  ok(await drafts(nina, { action: 'discard', id: r2.id }));
  // Version history: put the administrator's first design back
  const vs = ok(await review(boss, { action: 'versions', kind: 'site_settings', target_id: 'design:home' }));
  assert.ok(vs.some((x) => x.action === 'published'));
  ok(await review(boss, { action: 'restore', version_id: vs.find((x) => x.action === 'created').id }));
  assert.equal((await homeDesign()).sections.some((x) => x.id === 'staff-note'), false, 'restored');
  const log = await mysql("SELECT COUNT(*) FROM audit_log WHERE section = 'design'");
  assert.ok(Number(log) >= 4, 'who changed the homepage design is in the activity log');
});

await step('Homepage Design Studio: AI design assistant proposes (Claude, key on the server), never publishes or invents pictures', async () => {
  const pub = await homeDesign();
  const imgUsed = ok(await ai(nina, { action: 'status' })).used;
  assert.equal(ok(await design(nina, { action: 'status' })).allowed, false);
  assert.equal(st(await design(nina, { action: 'ai', prompt: 'Create an elegant art museum homepage', design: pub })), 403, 'needs the AI permission');
  ok(await manage(boss, { action: 'update', user_id: ninaId, category: 'design', actions: ['design.view', 'design.edit', 'design.ai'] }));
  const s0 = ok(await design(nina, { action: 'status' }));
  assert.equal(s0.configured, true); assert.equal(s0.allowed, true); assert.equal(s0.model, 'claude-opus-5-5'); assert.equal(s0.limit, 2);
  assert.ok(!JSON.stringify(s0).includes('sk-ant-test'), 'the key never leaves the server');
  await denied(design(nina, { action: 'ai', prompt: 'x', design: pub }), 'a request is required');
  const r = ok(await design(nina, { action: 'ai', prompt: 'Create an elegant art museum homepage. Use dark navy, antique gold and warm ivory', design: pub }));
  assert.match(r.summary, /elegant/);
  assert.ok(!JSON.stringify(r).includes('sk-ant-test'));
  const d = r.design;
  assert.equal(d.theme.colors.heading, '#101a3a'); assert.equal(d.theme.colors.text, undefined, 'unsafe values are dropped');
  assert.equal(d.sections[0].id, 'ai-intro');
  assert.equal(d.sections.find((x) => x.id === 'ai-pic').content.src, undefined, 'no invented pictures');
  assert.ok(!d.sections.some((x) => x.type === 'html'));
  assert.equal(d.sections.find((x) => x.id === 'works').hidden, true, 'homepage sections are hidden, never deleted');
  assert.deepEqual(d.sections.find((x) => x.id === 'opening'), pub.sections.find((x) => x.id === 'opening'), 'locked sections stay as they are');
  assert.equal(d.sections.find((x) => x.id === 'pic').style.bg.image, pub.sections.find((x) => x.id === 'pic').style.bg.image, 'pictures already in the design may stay');
  assert.deepEqual(await homeDesign(), pub, 'a proposal is never published by itself');
  assert.equal(st(await design(emma, { action: 'ai_result', job_id: r.job_id, status: 'applied' })), 403);
  ok(await design(nina, { action: 'ai_result', job_id: r.job_id, status: 'applied' }));
  // A refusal is shown and not counted
  assert.equal(st(await design(nina, { action: 'ai', prompt: 'please refuse this', design: pub })), 422);
  assert.equal(ok(await design(nina, { action: 'status' })).used, 1);
  ok(await design(nina, { action: 'ai', prompt: 'Calmer, with more space', design: pub }));
  assert.equal(st(await design(nina, { action: 'ai', prompt: 'One more', design: pub })), 429, 'monthly limit');
  assert.equal(st(await design(nina, { action: 'limit', limit: 50 })), 403);
  assert.equal(ok(await design(boss, { action: 'limit', limit: 5 })).limit, 5);
  ok(await design(nina, { action: 'ai', prompt: 'One more', design: pub }));
  assert.equal(ok(await ai(nina, { action: 'status' })).used, imgUsed, 'design requests do not count towards the image AI limit');
  assert.equal(Number(await mysql("SELECT COUNT(*) FROM ai_jobs WHERE kind = 'design'")), 4);
  assert.equal(Number(await mysql("SELECT COUNT(*) FROM audit_log WHERE action = 'design.ai'")), 4);
});

await step('Homepage Design Studio: the AI design assistant also works with only an OpenAI (GPT) key', async () => {
  const fs = await import('node:fs');
  const cfgFile = process.env.CRDC_CONFIG;
  let bump = Date.now() / 1000 + 10;
  const settle = () => { bump += 10; fs.utimesSync(cfgFile, bump, bump); return new Promise((r) => setTimeout(r, 2300)); };   // PHP's file cache rechecks the settings file's time every 2 seconds
  const orig = fs.readFileSync(cfgFile, 'utf8');
  assert.ok(orig.includes("'anthropic' => ['api_key' => 'sk-ant-test'"));
  fs.writeFileSync(cfgFile, orig.replace("'anthropic' => ['api_key' => 'sk-ant-test'", "'anthropic' => ['api_key' => ''"));
  await settle();
  try {
    const pub = await homeDesign();
    let s0 = ok(await design(nina, { action: 'status' }));
    for (let i = 0; i < 8 && s0.provider !== 'openai'; i++) { await settle(); s0 = ok(await design(nina, { action: 'status' })); }   // a busy machine can be slow to see the new settings
    assert.equal(s0.configured, true); assert.equal(s0.provider, 'openai'); assert.equal(s0.model, 'gpt-6.3-astra');
    assert.ok(!JSON.stringify(s0).includes('sk-test'), 'the key never leaves the server');
    const r = ok(await design(nina, { action: 'ai', prompt: 'Darker and calmer', design: pub }));
    assert.match(r.summary, /GPT/); assert.equal(r.model, 'gpt-6.3-astra');
    assert.equal(r.design.sections[0].id, 'gpt-intro');
    assert.equal(r.design.theme.colors.text, undefined, 'unsafe values are dropped');
    assert.equal(r.design.sections.find((x) => x.id === 'gpt-pic').content.src, undefined, 'no invented pictures');
    assert.equal(r.design.sections.find((x) => x.id === 'works').hidden, true, 'homepage sections are hidden, never deleted');
    assert.deepEqual(r.design.sections.find((x) => x.id === 'opening'), pub.sections.find((x) => x.id === 'opening'), 'locked sections stay as they are');
    assert.deepEqual(await homeDesign(), pub, 'a proposal is never published by itself');
    assert.equal(st(await design(nina, { action: 'ai', prompt: 'please refuse this', design: pub })), 422, 'a refusal is shown');
    assert.equal(await mysql(`SELECT provider FROM ai_jobs WHERE id = '${r.job_id}'`), 'openai');
    fs.writeFileSync(cfgFile, orig.replace("'anthropic' => ['api_key' => 'sk-ant-test'", "'anthropic' => ['provider' => 'openai', 'api_key' => 'sk-ant-test'"));
    await settle();
    assert.equal(ok(await design(nina, { action: 'status' })).provider, 'openai', 'GPT can be chosen when both keys are set');
  } finally { fs.writeFileSync(cfgFile, orig); await settle(); }
  assert.equal(ok(await design(nina, { action: 'status' })).provider, 'anthropic', 'with both keys, Claude is used');
});

// ------------------------------------------------- booking availability (phase 7) --
const consult = (c, body) => c.functions.invoke('consult', { body });
const ist = (days = 0) => new Date(Date.now() + days * 86400e3).toLocaleDateString('en-CA', { timeZone: 'Asia/Kolkata' });
const cal = async (service, date) => ok(await anon.rpc('get_booking_calendar', { p_service: service, p_month: date.slice(0, 7) }));
const stateOn = async (service, date) => (await cal(service, date)).dates[date]?.state;
const settings = (c, v) => c.from('booking_settings').update(v).eq('id', 1).select();
const codeOf = async (r) => (await r.error?.context?.json?.())?.code;
const msgOf = async (r) => { const j = await r.error?.context?.json?.().catch(() => null); return j?.error || j?.message || r.error?.message || ''; };
const hold = (c, body) => c.functions.invoke('payments-create', { body: { purpose: 'booking', mode: 'online', name: 'Client', ...body } });
const payHold = async (c, r) => {
  const order = r.checkout.order_id, pay = 'pay_' + order.slice(6);
  const sig = crypto.createHmac('sha256', KEY_SECRET).update(`${order}|${pay}`).digest('hex');
  return ok(await c.functions.invoke('payments-verify', { body: { razorpay_order_id: order, razorpay_payment_id: pay, razorpay_signature: sig } }));
};
let p7, p7Wed, ravi, sita, uma, kids, course;

await step('booking window: the whole year stays visible, only the window can be booked, also through the API', async () => {
  if (!(await bob.auth.getSession()).data.session) ok(await bob.auth.signInWithPassword({ email: 'bob@example.com', password: pw }));
  ok(await settings(boss, { max_advance_days: 14, release_mode: 'rolling', calendar_months: 12, min_notice_hours: 24, max_per_day: 20 }));
  p7 = ok(await boss.from('services').insert({ slug: 'p7-consult', title: 'Sculpture consultation', duration_min: 60, price_paise: 100000, modes: ['online'] }).select().single());
  const c = await cal(p7.id, ist(20));
  assert.equal(c.last_open, ist(14));
  assert.equal(c.dates[ist(20)].state, 'soon', 'beyond the window: visible but "opens soon"');
  if (ist(10).slice(0, 7) === ist(20).slice(0, 7)) assert.equal(c.dates[ist(10)].state, 'open');
  const far = await cal(p7.id, ist(330));
  assert.ok(Object.keys(far.dates).length > 20 && Object.values(far.dates).every((d) => ['soon', 'holiday', 'blocked', 'closed'].includes(d.state)), 'eleven months ahead is still shown');
  assert.equal(Object.keys((await cal(p7.id, ist(420))).dates).length, 0, 'not beyond the visible calendar');
  assert.deepEqual(ok(await anon.rpc('get_available_slots', { p_service: p7.id, p_date: ist(20) })), []);
  const t = ok(await anon.rpc('get_available_slots', { p_service: p7.id, p_date: ist(3) }))[0].starts_at;
  const later = new Date(Date.parse(t) + 17 * 86400e3).toISOString();
  const r = await hold(alice, { service_id: p7.id, starts_at: later });
  assert.equal(await codeOf(r), 'SLOT_UNAVAILABLE', 'a changed request cannot book outside the window');
  // Changing the window applies at once
  ok(await settings(boss, { max_advance_days: 30 }));
  assert.equal(await stateOn(p7.id, ist(20)), 'open');
  ok(await settings(boss, { max_advance_days: 14 }));
});

await step('booking window: weekly, monthly and custom release; the window and the release never conflict', async () => {
  const isoDay = (d) => { const n = new Date(d + 'T00:00:00Z').getUTCDay(); return n === 0 ? 7 : n; };
  const add = (d, n) => new Date(Date.parse(d + 'T00:00:00Z') + n * 86400e3).toISOString().slice(0, 10);
  const today = ist(0); const wd = isoDay(today);
  const sunday = add(today, 7 - wd);
  ok(await settings(boss, { max_advance_days: 60, release_mode: 'weekly', release_weekday: wd === 7 ? 7 : wd + 1 }));
  assert.equal((await cal(p7.id, today)).last_open, wd === 7 ? add(sunday, 7) : sunday, 'weekly: this week only until the release day');
  ok(await settings(boss, { release_weekday: 1 }));
  assert.equal((await cal(p7.id, today)).last_open, add(sunday, 7), 'weekly: after the release day the next week is open too');
  const endOf = (d) => { const [y, m] = d.split('-').map(Number); return new Date(Date.UTC(y, m, 0)).toISOString().slice(0, 10); };
  const day = Number(today.slice(8));
  ok(await settings(boss, { release_mode: 'monthly', release_monthday: 28 }));
  assert.equal((await cal(p7.id, today)).last_open, day >= 28 ? [endOf(add(endOf(today), 1)), add(today, 60)].sort()[0] : endOf(today));
  const bad = await settings(boss, { release_mode: 'custom', release_until: null });
  assert.ok(bad.error, 'custom release needs a date');
  ok(await settings(boss, { release_mode: 'custom', release_until: add(today, 5) }));
  assert.equal((await cal(p7.id, today)).last_open, add(today, 5));
  ok(await settings(boss, { release_mode: 'custom', release_until: add(today, 90) }));
  assert.equal((await cal(p7.id, today)).last_open, add(today, 60), 'the advance window still limits a later release date');
  ok(await settings(boss, { max_advance_days: 14, release_mode: 'rolling', release_until: null }));
  // Only the administrator changes the window and the release; staff with booking settings may change the rest
  ok(await manage(boss, { action: 'update', user_id: ninaId, category: 'bookings', actions: ['bookings.view', 'bookings.settings'] }));
  await denied(settings(nina, { max_advance_days: 365 }), 'staff cannot change the booking window');
  await denied(settings(nina, { auto_assign: true }), 'or automatic assignment');
  assert.equal(ok(await settings(nina, { buffer_min: 20 })).length, 1);
  ok(await settings(boss, { buffer_min: 15 }));
});

await step('availability: holidays (also yearly), blocked days and time slots, closed days, full days; leave stays private', async () => {
  const lastYear = (d) => `${Number(d.slice(0, 4)) - 1}${d.slice(4)}`;
  ok(await boss.from('availability_exceptions').insert([
    { date: lastYear(ist(3)), kind: 'holiday', yearly: true, note: 'Studio founding day' },
    { date: ist(5), end_date: ist(6), kind: 'blocked', note: 'Exhibition install' },
    { date: ist(7), kind: 'blocked', start_time: '10:00', end_time: '12:00', note: 'Studio visit' },
  ]));
  assert.equal(await stateOn(p7.id, ist(3)), 'holiday');
  assert.equal((await cal(p7.id, ist(3))).dates[ist(3)].note, 'Studio founding day');
  assert.equal(await stateOn(p7.id, ist(5)), 'blocked'); assert.equal(await stateOn(p7.id, ist(6)), 'blocked');
  const s7 = ok(await anon.rpc('get_available_slots', { p_service: p7.id, p_date: ist(7) }));
  assert.ok(s7.length && s7.every((s) => new Date(s.starts_at).toISOString().slice(11, 16) >= '06:30'), 'nothing before 12:00 IST on the blocked morning');
  const r = await hold(alice, { service_id: p7.id, starts_at: `${ist(7)}T04:30:00Z` });
  assert.equal(await codeOf(r), 'SLOT_UNAVAILABLE');
  // A service with its own hours: Wednesdays only
  p7Wed = ok(await boss.from('services').insert({ slug: 'p7-wed', title: 'Wednesday review', duration_min: 60, price_paise: 50000, modes: ['online'] }).select().single());
  ok(await boss.from('availability_rules').insert({ service_id: p7Wed.id, weekday: 3, start_time: '11:00', end_time: '15:00' }));
  for (let i = 2; i < 10; i++) {
    const d = ist(i); if (d === ist(3) || d === ist(5) || d === ist(6)) continue;
    const st = await stateOn(p7Wed.id, d);
    assert.equal(st, new Date(d + 'T00:00:00Z').getUTCDay() === 3 ? 'open' : 'closed', d);
  }
  // Full: the day's limit for the service is reached
  ok(await boss.from('services').update({ max_per_day: 1 }).eq('id', p7.id));
  const t8 = ok(await anon.rpc('get_available_slots', { p_service: p7.id, p_date: ist(8) }))[0].starts_at;
  ok(await hold(bob, { service_id: p7.id, starts_at: t8 }));
  assert.equal(await stateOn(p7.id, ist(8)), 'full');
  ok(await boss.from('services').update({ max_per_day: null }).eq('id', p7.id));
  // Staff need the availability permissions
  await denied(nina.from('availability_exceptions').insert({ date: ist(9), kind: 'holiday' }), 'no calendar permission');
});

await step('consultants: clients see names only; automatic assignment picks a free consultant; never two clients at once', async () => {
  [ravi, sita, uma] = ok(await boss.from('consultants').insert([
    { name: 'Ravi', title: 'Sculptor', email: 'ravi@example.com', sort: 1 }, { name: 'Sita', title: 'Material researcher', email: 'sita@example.com', sort: 2 },
    { name: 'Uma', title: 'Painter', email: 'uma@example.com', sort: 3 }]).select().order('sort'));
  ok(await boss.from('consultant_services').insert([{ consultant_id: ravi.id, service_id: p7.id }, { consultant_id: sita.id, service_id: p7.id }]));
  const pub = ok(await anon.from('consultants').select('name, email, phone'));
  assert.ok(pub.length === 3 && pub.every((c) => c.email === null), 'contact details are not public');
  await denied(nina.from('consultants').insert({ name: 'X' }), 'only the administrator adds consultants');
  ok(await boss.from('availability_exceptions').insert({ date: ist(10), kind: 'blocked', consultant_id: sita.id, note: 'Personal leave' }));
  assert.equal(ok(await anon.from('availability_exceptions').select('id').not('consultant_id', 'is', null)).length, 0, 'leave is not public');
  ok(await settings(boss, { auto_assign: true }));
  const slot9 = ok(await anon.rpc('get_available_slots', { p_service: p7.id, p_date: ist(9) }))[2].starts_at;
  const a = ok(await hold(alice, { service_id: p7.id, starts_at: slot9 }));
  const pa = await payHold(alice, a);
  assert.equal(pa.booking.consultant.name, 'Ravi');
  const b = ok(await hold(bob, { service_id: p7.id, starts_at: slot9 }));
  assert.equal(ok(await admin.from('bookings').select('consultant_id').eq('id', b.booking.id).single()).consultant_id, sita.id, 'the second consultant takes the same time');
  await payHold(bob, b);
  assert.equal(await codeOf(await hold(alice, { service_id: p7.id, starts_at: slot9 })), 'SLOT_UNAVAILABLE', 'both consultants are busy');
  assert.ok(await codeless('alice@example.com', /booking is confirmed/i));
  assert.ok(await codeless('ravi@example.com', /assigned to you/i), 'the consultant is told');
  // On leave: only Ravi can take day 10
  const s10 = ok(await anon.rpc('get_available_slots', { p_service: p7.id, p_date: ist(10) }))[0].starts_at;
  const c10 = ok(await hold(bob, { service_id: p7.id, starts_at: s10 }));
  assert.equal(ok(await admin.from('bookings').select('consultant_id').eq('id', c10.booking.id).single()).consultant_id, ravi.id);
  globalThis.p7Bookings = { alice: a.booking.id, bob: b.booking.id };
});

await step('consultants: manual assignment checks who is free; client, consultant and administrator are told; it is logged', async () => {
  const { alice: aId, bob: bId } = globalThis.p7Bookings;
  assert.equal((await consult(alice, { action: 'assign', booking_id: bId, consultant_id: uma.id })).error?.context?.status, 403, 'clients cannot assign');
  assert.equal((await consult(nina, { action: 'assign', booking_id: bId, consultant_id: uma.id })).error?.context?.status, 403, 'needs the assignment permission');
  ok(await manage(boss, { action: 'update', user_id: ninaId, category: 'consultants', actions: ['consultants.view', 'consultants.assign'] }));
  const el = ok(await consult(nina, { action: 'eligible', booking_id: bId }));
  const by = Object.fromEntries(el.consultants.map((c) => [c.name, c]));
  assert.equal(by.Ravi.available, false); assert.match(by.Ravi.reason, /booking/);
  assert.equal(by.Sita.current, true); assert.equal(by.Uma.available, true); assert.equal(by.Uma.offers_service, false);
  const clash = await consult(nina, { action: 'assign', booking_id: bId, consultant_id: ravi.id });
  assert.equal(clash.error?.context?.status, 409, 'a consultant is never booked twice at once');
  const r = ok(await consult(nina, { action: 'assign', booking_id: bId, consultant_id: uma.id }));
  assert.deepEqual(r.notified.sort(), ['administrator', 'client', 'consultant']);
  assert.ok(await codeless('bob@example.com', /consultant has changed/i));
  assert.ok(await codeless('uma@example.com', /assigned to you/i));
  assert.ok(await codeless('sita@example.com', /no longer assigned/i));
  assert.equal(Number(await mysql(`SELECT COUNT(*) FROM audit_log WHERE section = 'consultants' AND action = 'reassign' AND entity_id = '${bId}'`)), 1);
  const note = ok(await bob.from('notifications').select('title').eq('title', 'Your CRDC consultant has changed'));
  assert.equal(note.length, 1);
  // Without automatic assignment, an unassigned booking holds the whole studio until someone is assigned
  ok(await settings(boss, { auto_assign: false }));
  const s11 = ok(await anon.rpc('get_available_slots', { p_service: p7.id, p_date: ist(11) }))[0].starts_at;
  const u = ok(await hold(alice, { service_id: p7.id, starts_at: s11 }));
  await payHold(alice, u);
  assert.equal(ok(await alice.from('bookings').select('consultant_id').eq('id', u.booking.id).single()).consultant_id, null);
  assert.equal(await codeOf(await hold(bob, { service_id: p7.id, starts_at: s11 })), 'SLOT_UNAVAILABLE');
  ok(await consult(nina, { action: 'assign', booking_id: u.booking.id, consultant_id: sita.id }));
  assert.ok(await codeless('alice@example.com', /consultation has been assigned/i));
  assert.equal(ok(await alice.from('bookings').select('consultant_id').eq('id', aId).single()).consultant_id, ravi.id);
  const sneak = await nina.from('bookings').update({ consultant_id: uma.id }).eq('id', aId).select();
  assert.ok(sneak.error || sneak.data.length === 0, 'not around the assignment checks');
  ok(await manage(boss, { action: 'update', user_id: ninaId, category: 'bookings', actions: ['bookings.view', 'bookings.edit'] }));
  await denied(nina.from('bookings').update({ consultant_id: uma.id }).eq('id', aId).select(), 'not even with booking edit rights');
  assert.equal(ok(await alice.from('bookings').select('consultant_id').eq('id', aId).single()).consultant_id, ravi.id);
});

await step('classes: seats, ages, deposit or full payment; courses are booked from their first session', async () => {
  kids = ok(await boss.from('services').insert({ slug: 'p7-kids', title: 'Children’s drawing', duration_min: 60, price_paise: 50000, deposit_percent: 50, payment_choice: 'choice',
    modes: ['in_person'], format: 'class', group_mode: 'group', capacity: 2, age_min: 5, age_max: 12 }).select().single());
  assert.equal((await consult(nina, { action: 'series_save', service_id: kids.id, recurrence: 'weekly', first_date: ist(2), time: '16:00', count: 3, capacity: 2 })).error?.context?.status, 403);
  await denied(boss.from('services').insert({ slug: 'p7-bad', title: 'x', duration_min: 60, modes: ['online'], age_min: 10, age_max: 5 }), 'ages in order');
  const busy = await consult(boss, { action: 'series_save', service_id: kids.id, recurrence: 'once', first_date: ist(9), time: new Date(Date.parse(ok(await admin.from('bookings').select('starts_at').eq('id', globalThis.p7Bookings.alice).single()).starts_at)).toLocaleTimeString('en-GB', { timeZone: 'Asia/Kolkata', hour: '2-digit', minute: '2-digit' }), capacity: 2, consultant_id: ravi.id });
  assert.equal(busy.error?.context?.status, 409, 'a class cannot clash with the consultant’s appointments');
  const ser = ok(await consult(boss, { action: 'series_save', service_id: kids.id, recurrence: 'weekly', first_date: ist(2), time: '16:00', count: 3, capacity: 2, consultant_id: ravi.id, title: 'Saturday sketchers' }));
  assert.equal(ser.sessions, 3); assert.equal(ser.series.booking, 'session');
  assert.equal(await stateOn(kids.id, ist(2)), 'open');
  assert.equal(await stateOn(kids.id, ist(4)), 'none', 'no class that day');
  const [sess] = ok(await anon.rpc('get_available_slots', { p_service: kids.id, p_date: ist(2) }));
  assert.equal(sess.seats_left, 2); assert.equal(sess.bookable, true); assert.equal(sess.consultant, 'Ravi');
  assert.match(await msgOf(await hold(alice, { service_id: kids.id, session_id: sess.session_id })), /name and age/);
  assert.match(await msgOf(await hold(alice, { service_id: kids.id, session_id: sess.session_id, participant: { name: 'Tara', age: 14 } })), /ages 5–12/);
  const a = ok(await hold(alice, { service_id: kids.id, session_id: sess.session_id, participant: { name: 'Tara', age: 8 }, pay_option: 'full' }));
  assert.equal(a.checkout.amount, 50000, 'paid in full');
  const b = ok(await hold(bob, { service_id: kids.id, session_id: sess.session_id, participant: { name: 'Arun', age: 9 } }));
  assert.equal(b.checkout.amount, 25000, 'the advance');
  assert.equal(await codeOf(await hold(alice, { service_id: kids.id, session_id: sess.session_id, participant: { name: 'Mira', age: 6 } })), 'SLOT_UNAVAILABLE', 'never more than the seats');
  assert.equal(await stateOn(kids.id, ist(2)), 'full');
  const pa = await payHold(alice, a);
  assert.equal(pa.booking.status, 'confirmed');
  const row = ok(await alice.from('bookings').select('session_id, participant, consultant_id').eq('id', a.booking.id).single());
  assert.deepEqual(row, { session_id: sess.session_id, participant: { name: 'Tara', age: 8 }, consultant_id: ravi.id });
  assert.match(await msgOf(await consult(boss, { action: 'series_update', id: ser.series.id, capacity: 1 })), /already booked/);
  assert.match(await msgOf(await consult(boss, { action: 'session_cancel', session_id: sess.session_id })), /hold a place/);
  // The class keeps its consultant busy for appointments at that time
  ok(await settings(boss, { auto_assign: true }));
  ok(await boss.from('services').update({ consultant_id: ravi.id }).eq('id', p7.id));
  const at16 = ok(await anon.rpc('get_available_slots', { p_service: p7.id, p_date: ist(2) })).map((s) => new Date(s.starts_at).toISOString().slice(11, 16));
  assert.ok(!at16.includes('10:30') && !at16.includes('10:00'), 'Ravi teaches at 16:00 IST');
  ok(await boss.from('services').update({ consultant_id: null }).eq('id', p7.id));
  // A course: one booking for all sessions, from the first session only
  course = ok(await boss.from('services').insert({ slug: 'p7-course', title: 'Anatomy course', duration_min: 90, price_paise: 300000, modes: ['in_person'], format: 'course', group_mode: 'group', capacity: 5 }).select().single());
  const cs = ok(await consult(boss, { action: 'series_save', service_id: course.id, recurrence: 'weekly', first_date: ist(4), time: '11:00', count: 4, capacity: 5 }));
  assert.equal(cs.series.booking, 'series');
  const list = ok(await consult(boss, { action: 'sessions', service_id: course.id })).series[0].sessions;
  assert.match(await msgOf(await hold(bob, { service_id: course.id, session_id: list[1].id })), /first session/);
  const [first] = ok(await anon.rpc('get_available_slots', { p_service: course.id, p_date: ist(4) }));
  assert.equal(first.sessions.length, 4);
  const cb = ok(await hold(bob, { service_id: course.id, session_id: first.session_id }));
  assert.equal(cb.checkout.amount, 300000);
  assert.equal(await stateOn(course.id, ist(11)), 'course', 'later sessions are part of the course');
  assert.equal(ok(await consult(boss, { action: 'sessions', service_id: course.id })).series[0].taken, 1);
});

// ------------------------------------------------- integration and QA (phase 8) --
let maxC, vicC, maxId;

await step('permission matrix: Full access in every category still leaves every administrator-only action locked', async () => {
  const cat = ok(await manage(boss, { action: 'catalog' }));
  const all = cat.flatMap((c) => c.actions.map((a) => a.key));
  const views = cat.flatMap((c) => c.actions.filter((a) => a.level === 'view').map((a) => a.key));
  assert.ok(cat.some((c) => c.label === 'Booking Availability') && cat.some((c) => c.label === 'Consultant Assignment') && cat.some((c) => c.label === 'Consultancy & Teaching Services'));
  maxId = ok(await manage(boss, { action: 'create', email: 'max@example.com', full_name: 'Max', staff_type: 'employee', password: 'max initial 123', permissions: all })).person.id;
  ok(await manage(boss, { action: 'create', email: 'vic@example.com', full_name: 'Vic', staff_type: 'employee', password: 'vic initial 123', permissions: views }));
  maxC = client(); vicC = client();
  await staffSignIn(maxC, 'max@example.com', 'max initial 123'); await staffSignIn(vicC, 'vic@example.com', 'vic initial 123');
  const mine = ok(await maxC.functions.invoke('my-access', { body: {} }));
  assert.equal(mine.is_admin, false);
  for (const t of ['content.publish', 'artworks.publish', 'research.publish']) assert.ok(!mine.permissions.includes(t), `${t} is never given to staff`);
  // Administrator-only, whatever the categories say
  await denied(settings(maxC, { max_advance_days: 365 }), 'the booking window');
  await denied(settings(maxC, { auto_assign: false }), 'automatic assignment');
  await denied(settings(maxC, { release_mode: 'custom', release_until: ist(200) }), 'the release rule');
  await denied(maxC.from('consultants').insert({ name: 'Sneaky' }), 'adding consultants');
  assert.equal(st(await maxC.functions.invoke('review', { body: { action: 'approve', id: '00000000-0000-4000-8000-000000000000' } })), 403, 'approving and publishing');
  assert.equal(st(await maxC.functions.invoke('staff-manage', { body: { action: 'create', email: 'evil@example.com', full_name: 'E', staff_type: 'employee', permissions: [] } })), 403, 'adding staff');
  assert.equal(st(await maxC.functions.invoke('admin-refund', { body: { payment_id: '00000000-0000-4000-8000-000000000000' } })), 403, 'refunds');
  assert.equal(st(await bill(maxC, { action: 'codes_import', rows: [] })), 403, 'tax code imports');
  assert.equal(st(await maxC.functions.invoke('students', { body: { action: 'set_mode', student_id: samId, mode: 'direct' } })), 403, 'student publishing mode');
  assert.equal(st(await maxC.functions.invoke('students', { body: { action: 'suspend', student_id: samId, reason: 'x' } })), 403, 'suspending students');
  assert.equal(st(await profs(maxC, { action: 'merge', from_id: '00000000-0000-4000-8000-000000000000', into_id: '00000000-0000-4000-8000-000000000001' })), 403, 'merging professions');
  assert.equal(st(await maxC.functions.invoke('design', { body: { action: 'limit', limit: 999 } })), 403, 'the AI limit');
  const bk = ok(await maxC.from('bookings').select('id,payment_status').eq('id', bookingId).single());
  await denied(maxC.from('bookings').update({ payment_status: bk.payment_status === 'refunded' ? 'paid' : 'refunded' }).eq('id', bk.id).select(), 'payment status');
  await denied(maxC.from('bookings').update({ amount_paise: 1 }).eq('id', bk.id).select(), 'the amount paid');
  const tax = ok(await maxC.from('site_settings').select('value').eq('key', 'tax').single()).value;
  assert.ok(!tax.account_no, 'bank details stay hidden from staff');
  assert.equal(ok(await boss.from('bookings').select('payment_status').eq('id', bk.id).single()).payment_status, bk.payment_status);
});

await step('permission matrix: View only reads but cannot change anything in the new categories', async () => {
  assert.ok(ok(await consult(vicC, { action: 'overview' })).consultants.length >= 3, 'can see consultants');
  ok(await bill(vicC, { action: 'list' }));
  await denied(vicC.from('availability_exceptions').insert({ date: ist(30), kind: 'holiday' }), 'no holidays');
  await denied(vicC.from('availability_rules').insert({ weekday: 1, start_time: '08:00', end_time: '09:00' }), 'no hours');
  assert.equal(st(await consult(vicC, { action: 'assign', booking_id: globalThis.p7Bookings?.[0] || bookingId, consultant_id: uma.id })), 403, 'no assignment');
  assert.equal(st(await consult(vicC, { action: 'series_save', service_id: kids.id, recurrence: 'once', first_date: ist(20), time: '10:00', capacity: 3 })), 403, 'no class scheduling');
  assert.equal(st(await bill(vicC, { action: 'save', kind: 'non_gst', customer: { name: 'X' } })), 403, 'no bills');
  assert.equal(st(await vicC.functions.invoke('drafts', { body: { action: 'save', kind: 'services', op: 'create', data: { slug: 'v', title: 'V' } } })) >= 400, true, 'no service drafts');
  const before = ok(await boss.from('services').select('price_paise').eq('id', p7.id).single()).price_paise;
  const r = await vicC.from('services').update({ price_paise: 1 }).eq('id', p7.id).select();
  assert.ok(r.error || !r.data.length);
  assert.equal(ok(await boss.from('services').select('price_paise').eq('id', p7.id).single()).price_paise, before, 'prices unchanged');
  // No access at all: visitors and customers
  for (const c of [anon, alice]) {
    assert.ok([401, 403].includes(st(await consult(c, { action: 'overview' }))));
    assert.ok([401, 403].includes(st(await consult(c, { action: 'sessions' }))));
    assert.ok([401, 403].includes(st(await bill(c, { action: 'list' }))));
  }
});

await step('security: clients and students cannot change what they pay, who leads, or other people’s data through the API', async () => {
  const mine = ok(await alice.from('bookings').select('id,amount_paise,consultant_id,user_id').limit(50));
  assert.ok(mine.length && mine.every((b) => b.user_id === aliceId), 'clients only see their own bookings');
  const b0 = mine[0];
  for (const ch of [{ amount_paise: 1 }, { consultant_id: uma.id }, { status: 'confirmed', payment_status: 'paid' }, { seats: 50 }]) {
    const r = await alice.from('bookings').update(ch).eq('id', b0.id).select();
    assert.ok(r.error || !r.data.length, JSON.stringify(ch));
  }
  const after = ok(await boss.from('bookings').select('amount_paise,consultant_id').eq('id', b0.id).single());
  assert.equal(after.amount_paise, b0.amount_paise); assert.equal(after.consultant_id, b0.consultant_id);
  await denied(alice.from('availability_exceptions').insert({ date: ist(3), kind: 'blocked' }), 'clients cannot block dates');
  await denied(alice.from('class_sessions').insert({ id: crypto.randomUUID(), series_id: crypto.randomUUID(), service_id: kids.id, seq: 1, starts_at: new Date().toISOString(), ends_at: new Date().toISOString() }), 'or add sessions');
  // Students: no direct writes to posts, and nobody sees another student's unpublished work
  await denied(sam.from('student_posts').insert({ id: crypto.randomUUID(), student_id: samId, slug: 'x', title: 'X', status: 'published' }), 'students publish only through the checks');
  assert.ok((await sam.from('student_posts').select('id')).error && (await anon.from('student_posts').select('id')).error, 'student posts are not in the data API at all');
  const pub = ok(await anon.functions.invoke('students', { body: { action: 'public_list', limit: 50 } })).posts || [];
  assert.ok(pub.every((x) => !x.status || x.status === 'published'), 'only published work is listed');
  // Hidden prices never leave the server
  const hidden = ok(await anon.from('artworks').select('price_paise,show_price').eq('show_price', false));
  assert.ok(hidden.every((a) => a.price_paise == null), 'hidden artwork prices are removed');
});

await step('security: the booking window holds for classes too, and the last seat is sold once', async () => {
  // A class session beyond the window cannot be booked, even with its id
  const far = ok(await consult(boss, { action: 'series_save', service_id: kids.id, recurrence: 'once', first_date: ist(40), time: '10:00', capacity: 4 }));
  const farId = ok(await consult(boss, { action: 'sessions', service_id: kids.id })).series.find((x) => x.id === far.series.id).sessions[0].id;
  assert.match(await msgOf(await hold(alice, { service_id: kids.id, session_id: farId, participant: { name: 'Tara', age: 8 } })), /open soon/i);
  // Two clients race for the only seat
  const solo = ok(await boss.from('services').insert({ slug: 'p8-solo', title: 'One-seat workshop', duration_min: 60, price_paise: 20000, modes: ['in_person'], format: 'class', group_mode: 'group', capacity: 1 }).select().single());
  ok(await consult(boss, { action: 'series_save', service_id: solo.id, recurrence: 'once', first_date: ist(6), time: '09:00', capacity: 1 }));
  const [sess] = ok(await anon.rpc('get_available_slots', { p_service: solo.id, p_date: ist(6) }));
  const res = await Promise.all([hold(alice, { service_id: solo.id, session_id: sess.session_id }), hold(bob, { service_id: solo.id, session_id: sess.session_id })]);
  assert.equal(res.filter((r) => !r.error).length, 1, 'exactly one hold wins');
  assert.equal(ok(await anon.rpc('get_available_slots', { p_service: solo.id, p_date: ist(6) }))[0].seats_left, 0);
});

await step('bills: a discount on one line is applied before tax and shown on that line', async () => {
  const b = ok(await bill(boss, { action: 'save', kind: 'non_gst', customer: { name: 'Line Discount' },
    items: [{ label: 'Workshop', qty: 2, rate_paise: 50000, discount_percent: 10 }, { label: 'Materials', qty: 1, rate_paise: 20000 }] })).bill;
  assert.equal(b.items[0].amount_paise, 90000); assert.equal(b.items[0].discount_percent, 10); assert.equal(b.items[0].gross_paise, 100000);
  assert.equal(b.total_paise, 110000);
  await denied(bill(boss, { action: 'save', id: b.id, kind: 'non_gst', customer: { name: 'X' }, items: [{ label: 'A', qty: 1, rate_paise: 100, discount_percent: 150 }] }), 'at most 100%');
});

const structure = (c, body) => c.functions.invoke('structure', { body });
await step('site structure: the four folders and the menu are built from the database', async () => {
  const { nav } = ok(await structure(anon, { action: 'nav' }));
  const labels = nav.map((n) => n.label);
  // Third addendum order; Chitrankan Studio stays a draft (hidden) until its page is designed from the studio's photographs
  assert.deepEqual(labels.filter((l) => ['Institution', 'Art', 'Chitrankan Studio', 'Research', 'Consultancy and Teaching', 'Material Innovation Studio', 'Daily Journal', 'Learn'].includes(l)),
    ['Institution', 'Art', 'Research', 'Consultancy and Teaching', 'Material Innovation Studio', 'Daily Journal', 'Learn']);
  const research = nav.find((n) => n.label === 'Research').children;
  assert.ok(!research.some((c) => /material list|catalogue/i.test(c.label)), 'the material catalogue is not under Research');
  const cmd = nav.find((n) => n.label === 'Material Innovation Studio').children;
  assert.deepEqual(cmd.map((c) => [c.label, c.href]), [['Material Catalogue', 'materials.html#catalogue'], ['Request a Material', 'materials.html#request']]);
  assert.deepEqual(nav.find((n) => n.label === 'Learn').children.map((c) => c.label), ['Education and Workshop', 'Research Fellowship', 'FAQ']);
  // visitors and customers never see the editing view
  assert.ok((await structure(anon, { action: 'tree' })).error, 'anonymous');
  assert.ok((await structure(alice, { action: 'tree' })).error, 'customer');
});

let cmtyId, diaryId;
await step('site structure: the administrator adds a main heading and a category with its own posts', async () => {
  cmtyId = ok(await structure(boss, { action: 'save', row: { title: 'Community', kind: 'heading', status: 'published', nav_note: 'x' } })).row.id;
  const diary = ok(await structure(boss, { action: 'save', row: { title: 'Workshop Diary', parent_id: cmtyId, kind: 'posts', status: 'published', description: 'Notes from workshops.' } })).row;
  diaryId = diary.id; assert.equal(diary.slug, 'workshop-diary');
  const { nav } = ok(await structure(anon, { action: 'nav' }));
  assert.deepEqual(nav.find((n) => n.label === 'Community').children, [{ label: 'Workshop Diary', href: 'topic.html?c=workshop-diary', note: '' }]);
  const c = ok(await structure(anon, { action: 'category', slug: 'workshop-diary' })).category;
  assert.equal(c.parent.title, 'Community'); assert.equal(c.description, 'Notes from workshops.');
  ok(await boss.from('entries').insert({ collection: 'posts', category_id: diaryId, slug: 'first-day', title: 'First day', status: 'published', body: '<p>Hello</p>', data: {}, gallery: [], tags: [] }));
  const posts = ok(await anon.from('entries').select('slug').eq('category_id', diaryId));
  assert.deepEqual(posts.map((p) => p.slug), ['first-day']);
  // the same name again gets its own address; links must be site pages or https
  assert.equal(ok(await structure(boss, { action: 'save', row: { title: 'Workshop Diary', parent_id: cmtyId, status: 'draft' } })).row.slug, 'workshop-diary-2');
  assert.match(await msgOf(await structure(boss, { action: 'save', row: { title: 'Bad', parent_id: cmtyId, kind: 'link', href: 'javascript:alert(1)' } })), /https/);
  // never under itself
  assert.match(await msgOf(await structure(boss, { action: 'save', row: { id: cmtyId, parent_id: diaryId } })), /under itself/);
  // a category with posts, or with sub-categories, is not deleted; built-in ones never
  assert.match(await msgOf(await structure(boss, { action: 'delete', id: diaryId })), /still holds 1 post/);
  assert.match(await msgOf(await structure(boss, { action: 'delete', id: cmtyId })), /sub-categories first/);
  const { rows } = ok(await structure(boss, { action: 'tree' }));
  const faq = rows.find((r) => r.slug === 'faq');
  assert.match(await msgOf(await structure(boss, { action: 'delete', id: faq.id })), /Built-in/);
  // renaming a built-in keeps its address; the menu follows
  ok(await structure(boss, { action: 'save', row: { id: faq.id, title: 'FAQs', slug: 'something-else' } }));
  const learn = ok(await structure(anon, { action: 'nav' })).nav.find((n) => n.label === 'Learn').children;
  assert.ok(learn.some((c) => c.label === 'FAQs' && c.href === 'faq.html'));
  // reorder the main headings: Community first
  const tops = rows.filter((r) => !r.parent_id).sort((a, b) => a.sort - b.sort).map((r) => r.id);
  ok(await structure(boss, { action: 'order', parent_id: null, ids: [cmtyId, ...tops.filter((x) => x !== cmtyId)] }));
  assert.equal(ok(await structure(anon, { action: 'nav' })).nav[0].label, 'Community');
});

await step('site structure: staff add drafts only; publishing, reordering and published rows are the administrator\'s', async () => {
  ok(await manage(boss, { action: 'update', user_id: emmaId, permissions: ['content.view', 'content.create', 'content.categories'] }));
  const d = ok(await structure(emma, { action: 'save', row: { title: 'Staff Idea', parent_id: cmtyId, kind: 'posts', status: 'published' } })).row;
  assert.equal(d.status, 'draft', 'saved as a draft whatever was asked');
  assert.ok(!ok(await structure(anon, { action: 'nav' })).nav.find((n) => n.label === 'Community').children.some((c) => c.label === 'Staff Idea'), 'drafts stay off the menu');
  assert.ok((await structure(anon, { action: 'category', slug: d.slug })).error, 'and off the website');
  ok(await structure(emma, { action: 'save', row: { id: d.id, title: 'Staff Idea 2' } }));
  assert.match(await msgOf(await structure(emma, { action: 'save', row: { id: diaryId, title: 'Hacked' } })), /administrator/);
  assert.match(await msgOf(await structure(emma, { action: 'order', parent_id: cmtyId, ids: [] })), /administrator/);
  ok(await structure(emma, { action: 'delete', id: d.id }));   // their own draft
  ok(await manage(boss, { action: 'update', user_id: emmaId, permissions: ['content.view'] }));
  assert.match(await msgOf(await structure(emma, { action: 'save', row: { title: 'No', parent_id: cmtyId } })), /permission/);
  // tidy up for the checks after this one
  await mysql(`DELETE FROM entries WHERE category_id = '${diaryId}'`);
  for (const r of ok(await structure(boss, { action: 'tree' })).rows.filter((r) => r.parent_id === cmtyId)) ok(await structure(boss, { action: 'delete', id: r.id }));
  ok(await structure(boss, { action: 'delete', id: cmtyId }));
});

// ---------------------------------------------------------------------- Phase 3: artwork, gallery, commission portal --
const gal = (c, body) => c.functions.invoke('gallery', { body });
const cms = (c, body) => c.functions.invoke('commission', { body });
const send = (c, kind, data, extra = {}) => c.functions.invoke('submit-form', { body: { type: 'request', kind, name: 'Visitor', email: 'v3@example.com', data, captcha_token: 'good-token', ...extra } });
let kavya, kavyaArt;
await step('artwork switches: founder\'s and collaborators\' artwork; public, sale and enquiries are the administrator\'s', async () => {
  kavya = ok(await boss.from('collaborators').insert({ slug: 'kavya', name: 'Kavya Rao', profession: 'Painter', status: 'published' }).select().single());
  assert.deepEqual([kavya.art_public, kavya.art_sale, kavya.art_gallery, kavya.art_enquiries].map(Boolean), [true, false, true, true], 'safe defaults: not for sale');
  kavyaArt = ok(await boss.from('artworks').insert({ slug: 'river-study', title: 'River Study', collaborator_id: kavya.id, images: [{ src: 'media/edited/2026-12/river.jpg', caption: 'River' }],
    price_paise: 200000, show_price: true, price_mode: 'fixed', availability: 'available', status: 'published' }).select().single());
  assert.match(await msgOf(await boss.from('artworks').insert({ slug: 'nobody', title: 'Nobody', collaborator_id: crypto.randomUUID() })), /collaborator/i);
  // visitors: the work is public but not for sale, so no price and no purchase
  const seen = ok(await anon.from('artworks').select('*').eq('slug', 'river-study').single());
  assert.equal(seen.for_sale, false); assert.equal(seen.enquiries, true);
  assert.equal(seen.show_price, false); assert.equal(seen.price_paise, null, 'the price stays on the server');
  assert.equal(seen.availability, 'not_for_sale');
  const founders = ok(await anon.from('artworks').select('slug').is('collaborator_id', null));
  assert.ok(founders.length > 0 && !founders.some((a) => a.slug === 'river-study'), 'founder\'s artwork is separate');
  assert.deepEqual(ok(await anon.from('artworks').select('slug').not('collaborator_id', 'is', null)).map((a) => a.slug), ['river-study']);
  const buy = await alice.functions.invoke('payments-create', { body: { purpose: 'order', artwork_ids: [kavyaArt.id], shipping_address: { name: 'Alice', line1: '1 Road', city: 'Kolkata', postcode: '700001' } } });
  assert.ok(buy.error, 'sale switch off: the server refuses an order');
  // enquiries: open, then closed by the administrator
  ok(await send(anon, 'artwork_enquiry', { artwork: 'river-study', message: 'Is it available?' }));
  ok(await boss.from('collaborators').update({ art_enquiries: false }).eq('id', kavya.id));
  assert.match(await msgOf(await send(anon, 'artwork_enquiry', { artwork: 'river-study', message: 'Again?' })), /not open/);
  assert.equal(ok(await anon.from('artworks').select('*').eq('slug', 'river-study').single()).enquiries, false);
  // public off: the work leaves the website (staff still see it)
  ok(await boss.from('collaborators').update({ art_public: false }).eq('id', kavya.id));
  assert.equal(ok(await anon.from('artworks').select('id').eq('slug', 'river-study')).length, 0, 'hidden from visitors');
  assert.equal(ok(await boss.from('artworks').select('id').eq('slug', 'river-study')).length, 1, 'kept for CRDC');
  // only the administrator sets the switches, also through drafts
  ok(await manage(boss, { action: 'update', user_id: emmaId, permissions: ['collaborators.view', 'collaborators.edit', 'collaborators.create', 'content.view', 'requests.view'] }));
  assert.match(await msgOf(await drafts(emma, { action: 'save', kind: 'collaborators', target_id: kavya.id, data: { art_sale: true } })), /administrator/);
  assert.match(await msgOf(await drafts(emma, { action: 'save', kind: 'collaborators', op: 'create', data: { slug: 'zed', name: 'Zed', art_public: false } })), /administrator/);
  ok(await boss.from('collaborators').update({ art_public: true, art_enquiries: true }).eq('id', kavya.id));
});

let exhId, galKeys;
await step('gallery: pictures collected from published content, once each; hiding, featuring, captions and order are the administrator\'s', async () => {
  const exh = ok(await boss.from('entries').insert({ collection: 'exhibitions', slug: 'river-show', title: 'River Show', status: 'published', cover: 'media/edited/2026-12/river.jpg',
    gallery: [{ src: 'media/edited/2026-12/install.jpg', caption: 'Installation view' }], data: { date: '2026-11-01', end_date: '2026-11-20', location: 'Kolkata', artists: ['Kavya Rao', 'Souvik Saha'], history: '<p>First shown in Delhi.</p>' }, tags: [] }).select().single());
  exhId = exh.id;
  ok(await boss.from('entries').insert({ collection: 'exhibitions', slug: 'draft-show', title: 'Draft', status: 'draft', cover: 'media/edited/2026-12/secret.jpg', gallery: [], data: {}, tags: [] }));
  let r = ok(await gal(anon, { action: 'list' }));
  const srcs = r.items.map((i) => i.src);
  assert.equal(srcs.filter((s) => s === 'media/edited/2026-12/river.jpg').length, 1, 'a picture used twice is shown once');
  assert.ok(srcs.includes('media/edited/2026-12/install.jpg'), 'exhibition pictures are collected');
  assert.ok(!srcs.includes('media/edited/2026-12/secret.jpg'), 'drafts are not');
  assert.ok(!srcs.includes('media/edited/2026-12/back.jpg'), 'private artwork photographs are not');
  assert.ok(r.facets.artists.includes('Kavya Rao') && r.facets.categories.some((c) => c.key === 'exhibition'));
  const only = ok(await gal(anon, { action: 'list', category: 'exhibition' })).items;
  assert.ok(only.length >= 1 && only.every((i) => i.category === 'exhibition'), 'filter by category');
  assert.ok(ok(await gal(anon, { action: 'list', artist: 'Kavya Rao' })).items.every((i) => i.artist === 'Kavya Rao'), 'filter by artist');
  // the collaborator's gallery switch
  ok(await boss.from('collaborators').update({ art_gallery: false }).eq('id', kavya.id));
  assert.ok(!ok(await gal(anon, { action: 'list' })).items.some((i) => i.category === 'artwork' && i.artist === 'Kavya Rao'), 'gallery switch off');
  ok(await boss.from('collaborators').update({ art_gallery: true }).eq('id', kavya.id));
  // who may manage it
  assert.ok((await gal(anon, { action: 'admin_list' })).error, 'visitors');
  assert.ok((await gal(alice, { action: 'admin_list' })).error, 'customers');
  const staffView = ok(await gal(emma, { action: 'admin_list' }));
  assert.equal(staffView.can_edit, false, 'staff with content.view only look');
  const install = staffView.items.find((i) => i.src === 'media/edited/2026-12/install.jpg');
  assert.match(await msgOf(await gal(emma, { action: 'update', key: install.key, hidden: true })), /administrator/);
  // hide, feature with a caption, reorder
  ok(await gal(boss, { action: 'update', key: install.key, hidden: true }));
  assert.ok(!ok(await gal(anon, { action: 'list' })).items.some((i) => i.key === install.key), 'hidden from visitors');
  assert.equal(ok(await gal(boss, { action: 'admin_list' })).items.find((i) => i.key === install.key).hidden, true, 'still listed for CRDC');
  ok(await gal(boss, { action: 'update', key: install.key, hidden: false }));
  const all = ok(await gal(boss, { action: 'admin_list' })).items;
  const last = all[all.length - 1];
  ok(await gal(boss, { action: 'update', key: last.key, featured: true, caption: 'Chosen by CRDC' }));
  r = ok(await gal(anon, { action: 'list' }));
  assert.equal(r.items[0].key, last.key, 'featured first'); assert.equal(r.items[0].caption, 'Chosen by CRDC');
  ok(await gal(boss, { action: 'update', key: last.key, featured: false, caption: '' }));
  galKeys = all.map((i) => i.key).reverse();
  ok(await gal(boss, { action: 'order', ids: galKeys }));
  assert.deepEqual(ok(await gal(anon, { action: 'list' })).items.map((i) => i.key), galKeys, 'CRDC\'s order');
  assert.ok(Number(await mysql("SELECT COUNT(*) FROM audit_log WHERE action LIKE 'gallery.%'")) >= 4, 'logged');
  // the pictures are not copied: one record per address
  assert.equal(await mysql("SELECT COUNT(*) FROM gallery_items WHERE src = 'media/edited/2026-12/river.jpg'"), '1');
});

await step('conservation requests and the commission portal: private project record, history, portfolio with public parts only', async () => {
  ok(await send(anon, 'conservation', { artwork_type: 'Painting on canvas', condition: 'Flaking paint at the edges', urgency: 'Within a few weeks', services: ['Cleaning', 'Consolidation'] }));
  const cons = ok(await boss.from('requests').select('id, kind, subject').eq('kind', 'conservation'));
  assert.equal(cons.length, 1);
  ok(await alice.functions.invoke('submit-form', { body: { type: 'request', kind: 'commission', name: 'Alice', email: 'alice@example.com', subject: 'Relief for our hall', data: { type: 'relief', description: 'A marble relief' }, captcha_token: 'good-token' } }));
  const req = ok(await boss.from('requests').select('*').eq('kind', 'commission').eq('email', 'alice@example.com').order('created_at', { ascending: false }).limit(1).single());
  assert.equal(req.project, null);
  // clients cannot write or read the project record
  assert.ok((await alice.from('requests').insert({ kind: 'enquiry', name: 'A', email: 'alice@example.com', data: {}, project: { description: 'x' } })).error || await mysql("SELECT COUNT(*) FROM requests WHERE project IS NOT NULL") === '0', 'not on insert');
  assert.ok((await cms(alice, { action: 'get', id: req.id })).error, 'clients never open the project record');
  // staff with view only read; saving needs requests.status
  assert.match(await msgOf(await cms(emma, { action: 'save', id: req.id, description: 'x' })), /permission/);
  const bad = await cms(boss, { action: 'save', id: req.id, reference: [{ path: `${aliceId}/x.jpg`, name: 'x' }] });
  assert.match(await msgOf(bad), /private folder/);
  ok(await cms(boss, { action: 'save', id: req.id, description: 'A relief for the entrance hall, 120 × 80 cm.', client: { organisation: 'Hall Trust', city: 'Kolkata', notes: 'Prefers calls after 6' },
    reference: [{ path: `requests/${req.id}/ref-a.jpg`, name: 'ref-a.jpg' }], finished: [{ src: 'media/edited/2026-12/done.jpg', caption: 'Finished relief' }, { src: 'media/edited/2026-12/detail.jpg' }] }));
  assert.equal(ok(await alice.from('requests').select('project').eq('id', req.id).single()).project, null, 'the client\'s own request does not show it');
  const view = ok(await cms(emma, { action: 'get', id: req.id }));
  assert.equal(view.project.client.organisation, 'Hall Trust'); assert.equal(view.can_save, false);
  assert.ok(view.history.some((h) => h.what === 'Request received') && view.history.some((h) => /commission\.save/.test(h.what)), 'full history');
  // the portfolio: only completed work, as a draft, with nothing private in it
  assert.match(await msgOf(await cms(boss, { action: 'portfolio', id: req.id, title: 'Hall Relief' })), /completed/);
  ok(await boss.from('requests').update({ status: 'completed' }).eq('id', req.id));
  const { id: entryId } = ok(await cms(boss, { action: 'portfolio', id: req.id, title: 'Hall Relief', summary: 'Marble relief for an entrance hall.', medium: 'Marble', year: '2026' }));
  const e = ok(await boss.from('entries').select('*').eq('id', entryId).single());
  assert.equal(e.collection, 'commissions'); assert.equal(e.status, 'draft');
  assert.equal(e.cover, 'media/edited/2026-12/done.jpg'); assert.equal(e.gallery.length, 1);
  const text = JSON.stringify(e);
  for (const secret of ['Hall Trust', 'alice@example.com', 'Alice', 'calls after 6', 'ref-a.jpg']) assert.ok(!text.includes(secret), `no ${secret}`);
  assert.equal(ok(await anon.from('entries').select('id').eq('collection', 'commissions')).length, 0, 'drafts stay private');
  assert.ok(!ok(await gal(anon, { action: 'list' })).items.some((i) => i.src === 'media/edited/2026-12/done.jpg'));
  ok(await boss.from('entries').update({ status: 'published' }).eq('id', entryId));
  assert.equal(ok(await anon.from('entries').select('slug').eq('collection', 'commissions')).length, 1, 'published: in the public portfolio');
  assert.ok(ok(await gal(anon, { action: 'list', category: 'commission' })).items.some((i) => i.src === 'media/edited/2026-12/done.jpg'), 'and in the gallery');
  assert.match(await msgOf(await cms(boss, { action: 'portfolio', id: req.id, title: 'Again' })), /already in the portfolio/);
  ok(await manage(boss, { action: 'update', user_id: emmaId, permissions: ['content.view'] }));
});

// ---------------------------------- consultancy & teaching workflow (master plan phase 4) --
const cities = (c, body) => c.functions.invoke('cities', { body });
const wf = (c, body) => c.functions.invoke('completion', { body });
const mailTo = async (to, re) => {
  for (let i = 0; i < 20; i++) {
    const list = await (await fetch(`${MAIL}/api/v1/search?query=${encodeURIComponent('to:' + to)}`)).json();
    const m = (list.messages || []).find((x) => re.test(x.Subject));
    if (m) return (await fetch(`${MAIL}/api/v1/message/${m.ID}`)).json();
    await new Promise((r) => setTimeout(r, 250));
  }
  return null;
};
const runCron = () => import('node:child_process').then(({ execFileSync }) =>
  execFileSync('php', [new URL('../cron.php', import.meta.url).pathname], { env: { ...process.env }, encoding: 'utf8' }));
let p4, kolkata, delhi, p4Book, emmaCon, p4Slots = [];

await step('cities: managed by the administrator, services per city, in-person bookings only where offered', async () => {
  ok(await settings(boss, { approval_all: true, auto_complete_days: 30, max_advance_days: 14, release_mode: 'rolling', release_until: null }));
  p4 = ok(await boss.from('services').insert({ slug: 'p4-watercolour', title: 'Watercolour lesson', duration_min: 60, price_paise: 120000, modes: ['online', 'in_person'] }).select().single());
  for (let d = 2; d <= 13 && p4Slots.length < 4; d++) {
    const s = ok(await anon.rpc('get_available_slots', { p_service: p4.id, p_date: ist(d) }));
    p4Slots.push(...s.slice(0, 4 - p4Slots.length).map((x) => x.starts_at));
  }
  assert.ok(p4Slots.length >= 2, 'open slots for the workflow tests');
  assert.equal(ok(await cities(anon, { action: 'list' })).any_open, false);
  await denied(cities(nina, { action: 'save', row: { name: 'Kolkata' } }), 'staff without pricing.manage cannot add cities');
  await denied(cities(alice, { action: 'admin' }), 'customers cannot see the admin list');
  kolkata = ok(await cities(boss, { action: 'save', row: { name: 'Kolkata', state: 'West Bengal', venue: 'Salt Lake studio' }, services: [p4.id] })).id;
  delhi = ok(await cities(boss, { action: 'save', row: { name: 'Delhi', state: 'Delhi' }, services: [] })).id;
  assert.match(await msgOf(await cities(boss, { action: 'save', row: { name: 'Kolkata', state: 'West Bengal' } })), /already on the list/);
  assert.match(await msgOf(await cities(boss, { action: 'save', row: { name: 'Pune' }, services: [p7.id] })), /offered in person/, 'an online-only service cannot be offered in a city');
  const pub = ok(await cities(anon, { action: 'list', service_id: p4.id }));
  assert.equal(pub.any_open, true);
  assert.deepEqual(pub.cities.map((c) => c.name), ['Kolkata'], 'only cities that offer the service');
  assert.ok(!('venue' in pub.cities[0]), 'the venue is told after booking, not listed publicly');
  assert.match(await msgOf(await hold(alice, { service_id: p4.id, starts_at: p4Slots[0], mode: 'in_person' })), /Choose the city/);
  assert.match(await msgOf(await hold(alice, { service_id: p4.id, starts_at: p4Slots[0], mode: 'in_person', city_id: delhi })), /not offered in person in that city/);
  ok(await cities(boss, { action: 'save', row: { id: kolkata, name: 'Kolkata', state: 'West Bengal', venue: 'Salt Lake studio', open_from: ist(20) }, services: [p4.id] }));
  assert.match(await msgOf(await hold(alice, { service_id: p4.id, starts_at: p4Slots[0], mode: 'in_person', city_id: kolkata })), /not open on that date/);
  ok(await cities(boss, { action: 'save', row: { id: kolkata, name: 'Kolkata', state: 'West Bengal', venue: 'Salt Lake studio' }, services: [p4.id] }));
  assert.ok(ok(await hold(alice, { service_id: p4.id, starts_at: p4Slots[1], mode: 'online' })).booking.id, 'online needs no city');
  await mysql(`UPDATE bookings SET status = 'cancelled' WHERE service_id = '${p4.id}'`);
  ok(await cities(boss, { action: 'delete', id: delhi }));
  await denied(cities(nina, { action: 'delete', id: kolkata }), 'only the administrator deletes cities');
});

await step('paid booking: awaiting administrative approval, invoice PDF emailed separately from the confirmation', async () => {
  const r = ok(await hold(alice, { service_id: p4.id, starts_at: p4Slots[0], mode: 'in_person', city_id: kolkata, name: 'Alice' }));
  p4Book = r.booking.id;
  const v = await payHold(alice, r);
  assert.equal(v.booking.status, 'pending_approval', 'every paid booking waits for approval');
  const b = ok(await alice.from('bookings').select('status, payment_status, city_id').eq('id', p4Book).single());
  assert.deepEqual(b, { status: 'pending_approval', payment_status: 'paid', city_id: kolkata });
  const rec = ok(await wf(alice, { action: 'record', booking_id: p4Book })).booking;
  assert.equal(rec.stage.label, 'Payment received – awaiting administrative approval');
  assert.equal(rec.city.name, 'Kolkata');
  const conf = await mailTo('alice@example.com', /awaiting administrative approval/);
  assert.ok(conf, 'booking confirmation email');
  const invMail = await mailTo('alice@example.com', /^Invoice CRDC\//);
  assert.ok(invMail, 'a separate invoice email');
  assert.ok(invMail.Attachments.some((a) => /\.pdf$/.test(a.FileName) && a.ContentType === 'application/pdf' && a.Size > 800), 'with the invoice PDF attached');
  assert.ok(!(conf.Attachments || []).length, 'the confirmation itself has no attachment');
});

await step('invoice PDF: the client and staff can download it, nobody else', async () => {
  const inv = ok(await alice.from('invoices').select('id, number').eq('ref_id', p4Book).single());
  const pdf = ok(await alice.functions.invoke('invoice', { body: { action: 'pdf', id: inv.id } }));
  const bytes = Buffer.from(pdf.pdf, 'base64');
  assert.equal(bytes.subarray(0, 5).toString(), '%PDF-');
  assert.ok(bytes.toString('latin1').includes(inv.number), 'the invoice number is in the document');
  assert.ok(bytes.toString('latin1').trimEnd().endsWith('%%EOF'));
  assert.equal(pdf.filename, 'Invoice-' + inv.number.replace(/[^A-Za-z0-9-]+/g, '-') + '.pdf');
  await denied(bob.functions.invoke('invoice', { body: { action: 'pdf', id: inv.id } }), 'another client cannot');
  await denied(anon.functions.invoke('invoice', { body: { action: 'pdf', id: inv.id } }), 'nor a visitor');
  assert.ok(ok(await boss.functions.invoke('invoice', { body: { action: 'pdf', id: inv.id } })).pdf.length > 1000);
});

await step('teacher role: approval, assignment, "Class completed" only by the assigned teacher, then the client confirms', async () => {
  ok(await manage(boss, { action: 'update', user_id: ninaId, permissions: ['bookings.view', 'bookings.settings'] }));
  // Emma becomes a Teacher: a staff account linked to a consultant
  assert.match(await msgOf(await manage(boss, { action: 'update', user_id: emmaId, staff_type: 'principal' })), /account type/);
  ok(await manage(boss, { action: 'update', user_id: emmaId, staff_type: 'teacher' }));
  emmaCon = ok(await boss.from('consultants').insert({ name: 'Emma (teacher)', user_id: emmaId, auto_assign: false }).select().single());
  const me = ok(await emma.functions.invoke('my-access', { body: {} }));
  assert.equal(me.staff_type, 'teacher'); assert.equal(me.is_teacher, true);
  assert.equal(ok(await nina.functions.invoke('my-access', { body: {} })).is_teacher, false);
  assert.equal(st(await wf(bob, { action: 'my_classes' })), 403, 'clients have no class list');
  ok(await consult(boss, { action: 'assign', booking_id: p4Book, consultant_id: emmaCon.id }));
  assert.match(await msgOf(await wf(emma, { action: 'teacher_complete', booking_id: p4Book })), /not been approved/);
  // The administrator approves: recorded, and the client is told
  ok(await boss.from('bookings').update({ status: 'confirmed' }).eq('id', p4Book));
  assert.ok(await mailTo('alice@example.com', /approved/), 'approval email');
  let rec = ok(await wf(alice, { action: 'record', booking_id: p4Book })).booking;
  assert.ok(rec.approved_at); assert.equal(rec.teacher, 'Emma (teacher)'); assert.equal(rec.stage.label, 'Approved – teacher assigned');
  assert.match(await msgOf(await wf(emma, { action: 'teacher_complete', booking_id: p4Book })), /once it has started/);
  await mysql(`UPDATE bookings SET starts_at = UTC_TIMESTAMP(6) - INTERVAL 3 HOUR, ends_at = UTC_TIMESTAMP(6) - INTERVAL 2 HOUR WHERE id = '${p4Book}'`);
  assert.match(await msgOf(await wf(alice, { action: 'student_confirm', booking_id: p4Book, happened: true })), /not confirmed this session yet/);
  assert.equal(st(await wf(nina, { action: 'teacher_complete', booking_id: p4Book })), 403, 'staff without bookings.edit, not the teacher');
  assert.equal(st(await wf(bob, { action: 'teacher_complete', booking_id: p4Book })), 403);
  // Clients cannot write the workflow fields themselves
  await denied(alice.from('bookings').update({ teacher_completed_at: new Date().toISOString() }).eq('id', p4Book).select().single(), 'no direct writes');
  const mine = ok(await wf(emma, { action: 'my_classes' }));
  assert.ok(mine.classes.find((c) => c.id === p4Book).can_complete);
  ok(await wf(emma, { action: 'teacher_complete', booking_id: p4Book, note: 'Washes and glazing' }));
  assert.match(await msgOf(await wf(emma, { action: 'teacher_complete', booking_id: p4Book })), /already confirmed/);
  assert.ok(await mailTo('alice@example.com', /Please confirm your session/), 'the client is asked to confirm');
  rec = ok(await wf(alice, { action: 'record', booking_id: p4Book })).booking;
  assert.ok(rec.teacher_completed_at && rec.stage.auto_on, 'teacher confirmation date and the automatic completion date');
  assert.equal(rec.completion_note, 'Washes and glazing');
  assert.equal(st(await wf(bob, { action: 'record', booking_id: p4Book })), 403);
  assert.equal(st(await wf(bob, { action: 'student_confirm', booking_id: p4Book, happened: true })), 403, 'only the client who booked');
  assert.match(await msgOf(await wf(alice, { action: 'student_confirm', booking_id: p4Book, happened: false })), /what happened/);
  ok(await wf(alice, { action: 'student_confirm', booking_id: p4Book, happened: true }));
  const fin = ok(await boss.from('bookings').select('status, student_response, student_confirmed_at, auto_completed_at').eq('id', p4Book).single());
  assert.equal(fin.status, 'completed'); assert.equal(fin.student_response, 'confirmed'); assert.ok(fin.student_confirmed_at); assert.equal(fin.auto_completed_at, null);
  assert.match(await msgOf(await wf(alice, { action: 'student_confirm', booking_id: p4Book, happened: true })), /already completed/);
});

await step('no answer from the client: completed automatically after the set days; a reported problem is not', async () => {
  if (!(await bob.auth.getSession()).data.session) ok(await bob.auth.signInWithPassword({ email: 'bob@example.com', password: pw }));
  const made = [];
  // Fresh open slots: earlier steps hold some of p4Slots (an online hold on p4Slots[1] may still be live)
  const free = [];
  for (let d = 2; d <= 13 && free.length < 2; d++) {
    const s = ok(await anon.rpc('get_available_slots', { p_service: p4.id, p_date: ist(d) }));
    if (s.length) free.push(s[0].starts_at);
  }
  assert.equal(free.length, 2, 'two open slots on different days');
  for (const t of free) {
    const r = ok(await hold(bob, { service_id: p4.id, starts_at: t, mode: 'in_person', city_id: kolkata, name: 'Bob' }));
    await payHold(bob, r); made.push(r.booking.id);
    ok(await consult(boss, { action: 'assign', booking_id: r.booking.id, consultant_id: emmaCon.id }));
    ok(await boss.from('bookings').update({ status: 'confirmed' }).eq('id', r.booking.id));
  }
  await mysql(`UPDATE bookings SET starts_at = UTC_TIMESTAMP(6) - INTERVAL 40 DAY, ends_at = UTC_TIMESTAMP(6) - INTERVAL 40 DAY + INTERVAL 1 HOUR WHERE id IN ('${made.join("','")}')`);
  for (const id of made) ok(await wf(emma, { action: 'teacher_complete', booking_id: id }));
  ok(await wf(bob, { action: 'student_confirm', booking_id: made[1], happened: false, note: 'The teacher did not come' }));
  // Only the administrator sets the number of days
  await denied(settings(nina, { auto_complete_days: 1 }), 'staff cannot change the automatic completion');
  await denied(settings(nina, { approval_all: false }), 'or switch approval off');
  assert.ok((await settings(boss, { auto_complete_days: 0 })).error, 'at least one day');
  await mysql(`UPDATE bookings SET teacher_completed_at = UTC_TIMESTAMP(6) - INTERVAL 29 DAY WHERE id IN ('${made.join("','")}')`);
  runCron();
  assert.equal(await mysql(`SELECT status FROM bookings WHERE id = '${made[0]}'`), 'confirmed', 'not before the 30 days');
  ok(await settings(boss, { auto_complete_days: 28 }));
  const out = await runCron();
  assert.match(out, /auto-completed 1 booking/);
  const a = ok(await boss.from('bookings').select('status, auto_completed_at, student_response').eq('id', made[0]).single());
  assert.equal(a.status, 'completed'); assert.ok(a.auto_completed_at); assert.equal(a.student_response, null);
  assert.equal(await mysql(`SELECT status FROM bookings WHERE id = '${made[1]}'`), 'confirmed', 'a reported problem waits for CRDC');
  assert.equal(ok(await wf(bob, { action: 'record', booking_id: made[0] })).booking.stage.label, 'Completed (confirmed automatically)');
  ok(await settings(boss, { auto_complete_days: 30, approval_all: false }));
});

// ---------------------------------- payment links and the email log (master plan phase 5) --
const plinks = (c, body) => c.functions.invoke('paylinks', { body });
const plink = (body) => anon.functions.invoke('pay-link', { body });
const tokenIn = (msg) => (msg?.HTML || '').match(/#t=([A-Za-z0-9_-]{40,64})/)?.[1];
const sigOf = (o, p) => crypto.createHmac('sha256', KEY_SECRET).update(`${o}|${p}`).digest('hex');
let carolLink, carolToken;

await step('payment links: permissions, private link by email, server-verified payment, invoice, approval', async () => {
  ok(await manage(boss, { action: 'update', user_id: ninaId, permissions: [] }));
  await denied(plinks(nina, { action: 'list' }), 'no Payment Links permission: nothing');
  await denied(plinks(alice, { action: 'list' }), 'customers never');
  ok(await manage(boss, { action: 'update', user_id: ninaId, permissions: ['paylinks.view'] }));
  assert.ok(Array.isArray(ok(await plinks(nina, { action: 'list' })).links), 'view only: the list');
  await denied(plinks(nina, { action: 'create', kind: 'commission', customer_name: 'X', customer_email: 'x@example.com', title: 'X', amount_paise: 10000 }), 'but no new links');
  assert.match(await msgOf(await plinks(boss, { action: 'create', kind: 'commission', customer_name: 'Carol', customer_email: 'not-an-email', title: 'T', amount_paise: 10000 })), /email/);
  assert.match(await msgOf(await plinks(boss, { action: 'create', kind: 'commission', customer_name: 'Carol', customer_email: 'carol@example.com', title: 'T', amount_paise: 50 })), /at least/);
  const r = ok(await plinks(boss, { action: 'create', kind: 'commission', customer_name: 'Carol', customer_email: 'carol@example.com', customer_phone: '+91 90000 00000',
    title: 'Commission: river at dusk, oil on canvas — advance', description: 'Advance to begin the commission.', amount_paise: 250000, send: true, message: 'As discussed.' }));
  carolLink = r.link;
  assert.equal(r.sent, true); assert.match(carolLink.code, /^CRDC-L-/); assert.equal(carolLink.status, 'pending'); assert.ok(carolLink.link.includes('pages/pay/pay.html#t='));
  const mail = await mailTo('carol@example.com', /Payment request from CRDC/);
  carolToken = tokenIn(mail);
  assert.ok(carolToken, 'the email carries the private link');
  // The public page: only what the client needs
  const v = ok(await plink({ action: 'view', token: carolToken })).link;
  assert.equal(v.amount_paise, 250000); assert.equal(v.status, 'pending'); assert.equal(v.payments_online, true);
  assert.equal(v.id, undefined, 'no ids'); assert.equal(v.customer_email, undefined, 'no email address');
  assert.equal((await plink({ action: 'view', token: 'x'.repeat(43) })).error?.context?.status, 404, 'a wrong token finds nothing');
  // Pay: a forged signature fails, the real one is checked with Razorpay on the server
  const c = ok(await plink({ action: 'pay', token: carolToken })).checkout;
  assert.equal(c.amount, 250000); assert.equal(c.prefill.email, 'carol@example.com');
  const pay = 'pay_' + c.order_id.slice(6);
  assert.ok((await plink({ action: 'verify', token: carolToken, razorpay_order_id: c.order_id, razorpay_payment_id: pay, razorpay_signature: 'f'.repeat(64) })).error, 'forged signature');
  assert.equal(ok(await plink({ action: 'view', token: carolToken })).link.status, 'pending', 'returning to the site is not a payment');
  const c2 = ok(await plink({ action: 'pay', token: carolToken })).checkout;
  const pay2 = 'pay_' + c2.order_id.slice(6);
  const done = ok(await plink({ action: 'verify', token: carolToken, razorpay_order_id: c2.order_id, razorpay_payment_id: pay2, razorpay_signature: sigOf(c2.order_id, pay2) }));
  assert.equal(done.status, 'paid'); assert.equal(done.link.status, 'paid'); assert.equal(done.link.approval, 'awaiting');
  assert.match(await msgOf(await plink({ action: 'pay', token: carolToken })), /already paid/);
  const row = ok(await plinks(boss, { action: 'get', id: carolLink.id })).link;
  assert.equal(row.payment.reference, pay2); assert.ok(row.paid_at); assert.ok(row.invoice?.number, 'invoice made'); assert.equal(row.link, null, 'a paid link is no longer shown');
  assert.equal(await mysql(`SELECT purpose FROM payments WHERE razorpay_order_id = '${c2.order_id}'`), 'link');
  assert.equal(await mysql(`SELECT JSON_UNQUOTE(JSON_EXTRACT(billed_to, '$.email')) FROM invoices WHERE id = '${row.invoice.id}'`), 'carol@example.com');
  // Emails: the client's confirmation, the invoice with its PDF, the administrator's notice
  assert.ok(await codeless('carol@example.com', /Payment received – awaiting administrative approval/));
  const inv = await mailTo('carol@example.com', /^Invoice CRDC\//);
  assert.ok(inv?.Attachments?.some((a) => a.ContentType === 'application/pdf'), 'invoice PDF attached');
  assert.ok(await codeless('studio@example.com', /approval needed/));
  // Approval: needs paylinks.approve; a rejection needs a reason for the client
  ok(await manage(boss, { action: 'update', user_id: ninaId, permissions: ['paylinks.view', 'paylinks.create', 'paylinks.send'] }));
  await denied(plinks(nina, { action: 'decide', id: carolLink.id, decision: 'approved' }), 'no approve permission');
  assert.equal(ok(await plinks(nina, { action: 'list' })).can.approve, false);
  assert.match(await msgOf(await plinks(boss, { action: 'decide', id: carolLink.id, decision: 'rejected' })), /reason/);
  const ap = ok(await plinks(boss, { action: 'decide', id: carolLink.id, decision: 'approved', note: 'We begin next week.' })).link;
  assert.equal(ap.approval, 'approved');
  assert.ok(await codeless('carol@example.com', /^Approved — /));
  assert.match(await msgOf(await plinks(boss, { action: 'decide', id: carolLink.id, decision: 'approved' })), /waiting for approval/);
  assert.equal(ok(await plink({ action: 'view', token: carolToken })).link.approval, 'approved');
});

await step('payment links: expiry by cron, cancel, quotation links, the webhook, the email log', async () => {
  // Staff with create + send make a link; it expires when its date passes
  const d = ok(await plinks(nina, { action: 'create', kind: 'material', customer_name: 'Dev', customer_email: 'dev@example.com', title: 'Custom gesso panels', amount_paise: 180000, send: true })).link;
  const tok = tokenIn(await mailTo('dev@example.com', /Payment request/));
  await mysql(`UPDATE payment_links SET expires_at = UTC_TIMESTAMP(6) - INTERVAL 1 MINUTE WHERE id = '${d.id}'`);
  assert.equal(ok(await plink({ action: 'view', token: tok })).link.status, 'expired');
  assert.match(await msgOf(await plink({ action: 'pay', token: tok })), /expired/);
  assert.match(await runCron(), /expired 1 payment link/);
  assert.equal(await mysql(`SELECT status FROM payment_links WHERE id = '${d.id}'`), 'expired');
  const until = new Date(Date.now() + 5 * 86400e3).toISOString().slice(0, 10);
  assert.equal(ok(await plinks(nina, { action: 'extend', id: d.id, expires_at: until })).link.status, 'pending', 'reopened');
  ok(await plinks(nina, { action: 'cancel', id: d.id }));
  assert.match(await msgOf(await plink({ action: 'pay', token: tok })), /cancelled/);
  assert.match(await msgOf(await plinks(boss, { action: 'cancel', id: carolLink.id })), /already paid/);
  const counts = ok(await plinks(boss, { action: 'list' })).counts;
  assert.ok(counts.cancelled >= 1 && counts.paid >= 1);

  // A quotation link: what is due now, paid through the signed webhook, updates the quotation by itself
  ok(await send(anon, 'commission', { message: 'A portrait please' }, { name: 'Quin', email: 'quin@example.com' }));
  const reqId = await mysql("SELECT id FROM requests WHERE email = 'quin@example.com' ORDER BY created_at DESC LIMIT 1");
  const q = ok(await boss.from('quotes').insert({ request_id: reqId, title: 'Portrait', items: [{ label: 'Portrait in oil', amount_paise: 400000 }], deposit_paise: 100000 }).select().single());
  assert.match(await msgOf(await plinks(boss, { action: 'quote_link', quote_id: q.id })), /Send the quotation/);
  ok(await boss.from('quotes').update({ status: 'sent' }).eq('id', q.id));
  await denied(plinks(nina, { action: 'quote_link', quote_id: q.id }), 'quotations also need Approve quotes');
  const ql = ok(await plinks(boss, { action: 'quote_link', quote_id: q.id, send: true })).link;
  assert.equal(ql.amount_paise, 100000); assert.equal(ql.part, 'deposit'); assert.equal(ql.kind, 'quote');
  assert.equal(ok(await plinks(boss, { action: 'quote_link', quote_id: q.id, send: false })).link.id, ql.id, 'asking again gives the same link');
  const qs = ok(await boss.from('quotes').select('payment_link, payment_part').eq('id', q.id).single());
  assert.ok(qs.payment_link.includes('#t=')); assert.equal(qs.payment_part, 'advance');
  const qtok = tokenIn(await mailTo('quin@example.com', /Payment request/));
  const co = ok(await plink({ action: 'pay', token: qtok })).checkout;
  const body = JSON.stringify({ event: 'payment.captured', payload: { payment: { entity: { id: 'pay_' + co.order_id.slice(6), order_id: co.order_id, amount: 100000, currency: 'INR', method: 'upi', status: 'captured' } } } });
  const hook = await fetch(`${BASE}/functions/v1/razorpay-webhook`, { method: 'POST', headers: { 'Content-Type': 'application/json', 'X-Razorpay-Signature': crypto.createHmac('sha256', WEBHOOK_SECRET).update(body).digest('hex') }, body });
  assert.equal(hook.status, 200);
  assert.equal(await mysql(`SELECT status FROM quotes WHERE id = '${q.id}'`), 'deposit_paid', 'the quotation moved on');
  const qp = ok(await plinks(boss, { action: 'get', id: ql.id })).link;
  assert.equal(qp.status, 'paid'); assert.equal(qp.approval, null, 'a quotation needs no second approval');
  assert.ok(await codeless('quin@example.com', /Payment received — /));
  // The next link for this quotation is the balance
  assert.equal(ok(await plinks(boss, { action: 'quote_link', quote_id: q.id, send: false })).link.amount_paise, 300000);

  // Request progress reaches the client by email as well
  ok(await boss.from('requests').update({ stage: 'in_progress' }).eq('id', reqId));
  assert.ok(await codeless('quin@example.com', /Work in progress · /));

  // The email log: every email, its event and result; administrator only, no bodies
  await denied(nina.functions.invoke('email-log', { body: {} }), 'staff cannot read the email log');
  // a second address for approval emails: the administrator's alone, told to both addresses, never readable through the data API
  const el = (c, body) => c.functions.invoke('email-log', { body }); await denied(el(nina, { action: 'copy', email: 'x@example.com' })); await denied(el(boss, { action: 'copy', email: 'not an address' })); await denied(el(boss, { action: 'copy', email: ok(await el(boss, {})).own }), 'the own address');
  assert.equal(ok(await el(boss, { action: 'copy', email: 'Second@Example.com' })).sent, true); assert.equal(ok(await el(boss, {})).copy, 'second@example.com'); assert.equal(ok(await el(boss, { q: 'second address' })).emails.length, 1); await denied(boss.from('notice_copies').select('*'));
  ok(await el(boss, { action: 'copy', email: '' })); assert.equal(ok(await el(boss, {})).copy, '');
  const log = ok(await boss.functions.invoke('email-log', { body: { q: 'carol@example.com' } }));
  assert.ok(log.emails.length >= 4 && log.emails.every((m) => m.recipient === 'carol@example.com'));
  assert.ok(log.emails.some((m) => m.event === 'paylink.sent' && m.status === 'sent'));
  assert.ok(log.emails.some((m) => m.event === 'invoice' && m.attachments === 1));
  assert.equal(log.emails[0].html, undefined, 'no bodies');
  assert.ok(ok(await boss.functions.invoke('email-log', { body: { status: 'sent' } })).counts.sent > 5);
  assert.ok(Number(await mysql("SELECT COUNT(*) FROM email_log WHERE subject REGEXP 'code: [0-9]{6}'")) === 0, 'sign-in codes are masked in the log');
  ok(await manage(boss, { action: 'update', user_id: ninaId, permissions: [] }));
});

await step('every role on the server: the Media Library chooser and administrator-only screens', async () => {
  const media = (c, body) => c.functions.invoke('media', { body });
  if (!(await alice.auth.getSession()).data.session) ok(await alice.auth.signInWithPassword({ email: 'alice@example.com', password: pw }));
  const outsiders = [['visitor', anon], ['customer', alice], ['collaborator', colin], ['staff without permissions', nina]];
  for (const [who, c] of outsiders) {
    await denied(media(c, { action: 'list' }), `${who}: no Media Library`);
    await denied(c.functions.invoke('email-log', { body: {} }), `${who}: no email log`);
    await denied(manage(c, { action: 'list' }), `${who}: no roles & permissions`);
    await denied(gal(c, { action: 'admin_list' }), `${who}: no gallery manager`);
    await denied(gal(c, { action: 'order', ids: [] }), `${who}: cannot reorder the gallery`);
    await denied(plinks(c, { action: 'list' }), `${who}: no payment links`);
  }
  await denied(wf(alice, { action: 'my_classes' }), 'a customer has no classes to complete');
  // The chooser's search and filters are applied on the server
  const all = ok(await media(boss, { action: 'list', all_versions: true, limit: 300 }));
  assert.ok(all.assets.length > 0 && Array.isArray(all.sections), 'library with its sections');
  const imgs = ok(await media(boss, { action: 'list', kind: 'image', limit: 300 })).assets;
  assert.ok(imgs.length > 0 && imgs.every((a) => a.kind === 'image'), 'type filter');
  const one = imgs[0];
  const word = String(one.name || one.title || one.path || '').split(/[^A-Za-z0-9]+/).find((w) => w.length > 2);
  if (word) assert.ok(ok(await media(boss, { action: 'list', q: word, limit: 300 })).assets.some((a) => a.id === one.id), 'search finds it');
  assert.equal(ok(await media(boss, { action: 'list', q: 'no-such-file-zzqx', limit: 300 })).assets.length, 0, 'search narrows');
});

await step('administrator: full access, sees bank details, old section permissions still understood', async () => {
  const tax = ok(await boss.from('site_settings').select('value').eq('key', 'tax').single()).value;
  assert.equal(tax.account_no, '123456789012');
  ok(await boss.from('site_settings').update({ value: { ...tax, upi: 'crdc@ybl' } }).eq('key', 'tax'));
  assert.equal(ok(await boss.functions.invoke('my-access', { body: {} })).is_admin, true);
  assert.equal(ok(await boss.rpc('has_perm', { p: 'orders.cancel' })), true);
  // A person saved by the earlier version ("content:own,bookings") keeps working with the new checks
  await mysql(`UPDATE profiles SET role = 'staff', permissions = 'content:own,bookings' WHERE id = '${emmaId}'`);
  const me = ok(await emma.functions.invoke('my-access', { body: {} }));
  assert.ok(me.permissions.includes('calendar.add') && me.permissions.includes('content.edit_own') && !me.permissions.includes('content.edit_all'));
});

/* ---------------------------------------------------------------- Phase A (additional requirements) -- */
const collab = (c, body) => c.functions.invoke('collab-requests', { body });

await step('registration details: required on sign-up, checked on the server, kept private', async () => {
  await mysql("DELETE FROM login_attempts WHERE bucket LIKE 'signup:%'");   // the sign-up limit per address is not what this step tests
  const c = client();
  await denied(c.auth.signUp({ email: 'reg1@example.com', password: pw, options: reg('Rita', { birth_date: '' }) }), 'date of birth is required');
  await denied(c.auth.signUp({ email: 'reg1@example.com', password: pw, options: reg('Rita', { birth_date: '2999-01-01' }) }), 'no future birth date');
  await denied(c.auth.signUp({ email: 'reg1@example.com', password: pw, options: reg('R1t@') }), 'names are letters only');
  await denied(c.auth.signUp({ email: 'reg1@example.com', password: pw, options: reg('Rita', { no_middle_name: false }) }), 'a middle name or "I have no middle name"');
  await denied(c.auth.signUp({ email: 'reg1@example.com', password: pw, options: reg('Rita', { phone: 'call me' }) }), 'a real contact number');
  assert.equal(await mysql("SELECT COUNT(*) FROM users WHERE email = 'reg1@example.com'"), '0', 'nothing was created');
  ok(await c.auth.signUp({ email: 'reg1@example.com', password: pw, options: reg('Rita', { no_middle_name: false, middle_name: 'Devi' }) }));
  ok(await c.auth.signInWithPassword({ email: 'reg1@example.com', password: pw }));
  const me = ok(await c.from('profiles').select('first_name, middle_name, last_name, full_name, birth_date, education, discipline').single());
  assert.deepEqual([me.first_name, me.middle_name, me.last_name, me.full_name, String(me.birth_date).slice(0, 10), me.education], ['Rita', 'Devi', 'Tester', 'Rita Devi Tester', '1990-04-12', 'Graduate']);
  await denied(c.from('profiles').update({ birth_date: '2999-01-01' }).eq('id', (await c.auth.getUser()).data.user.id).select(), 'a profile update is checked too');
  // An account made before these questions can complete them later; the server builds the full name
  const olive = client(); const t1 = Date.now() - 300;
  ok(await olive.auth.signInWithOtp({ email: 'olive@example.com' }));
  ok(await olive.auth.verifyOtp({ email: 'olive@example.com', token: await codeFor('olive@example.com', t1), type: 'email' }));
  const oid = (await olive.auth.getUser()).data.user.id;
  ok(await olive.from('profiles').update({ first_name: 'Olive', middle_name: null, last_name: 'Sen', birth_date: '1985-02-03', phone: '+91 90000 11111', education: 'Postgraduate', discipline: 'Sculpture' }).eq('id', oid));
  assert.equal(ok(await olive.from('profiles').select('full_name').single()).full_name, 'Olive Sen');
});

await step('invited accounts: a booking for an unregistered email links only after the email code, with no second account', async () => {
  const day = new Date(Date.now() + 23 * 86400e3).toISOString().slice(0, 10);
  const b = ok(await custom(boss, { action: 'save', booking: { customer_name: 'Gina New', customer_email: 'gina@example.com', title: 'Invited consultation', starts_at: `${day}T08:05:00+05:30`, duration_min: 30, pricing: { price_paise: 50000 } } })).booking;
  ok(await custom(boss, { action: 'generate_link', id: b.id }));
  const t0 = Date.now() - 500;
  ok(await custom(boss, { action: 'send_link', id: b.id }));
  const mail = await mailTo('gina@example.com', /./);
  assert.ok(/Open your CRDC account/.test(mail.HTML || mail.Text || ''), 'the email invites them to an account');
  assert.ok(/invite=1/.test(mail.HTML || ''), 'with the code sign-in link');
  const q = async () => (await mysql(`SELECT IFNULL(user_id, 'none') FROM bookings WHERE id = '${b.id}'`));
  assert.equal(await q(), 'none');
  // A password sign-up alone (no verified address) does not see it
  const g = client();
  ok(await g.auth.signUp({ email: 'gina@example.com', password: pw, options: reg('Gina') }));
  ok(await g.auth.signInWithPassword({ email: 'gina@example.com', password: pw }));
  assert.equal(await q(), 'none', 'not linked before the address is verified');
  assert.equal((ok(await g.from('bookings').select('id').eq('id', b.id)) || []).length, 0);
  // The emailed code proves the address: now it is theirs, on the same account
  ok(await g.auth.signInWithOtp({ email: 'gina@example.com', options: { shouldCreateUser: false } }));
  ok(await g.auth.verifyOtp({ email: 'gina@example.com', token: await codeFor('gina@example.com', t0 + 400), type: 'email' }));
  const gid = (await g.auth.getUser()).data.user.id;
  assert.equal(await q(), gid, 'linked after the code');
  assert.equal(await mysql("SELECT COUNT(*) FROM users WHERE email = 'gina@example.com'"), '1', 'one account');
  assert.equal((ok(await g.from('bookings').select('id').eq('id', b.id)) || []).length, 1, 'the customer sees it');
  // A later booking for a verified customer is linked straight away and the email has no invitation
  const b2 = ok(await custom(boss, { action: 'save', booking: { customer_name: 'Gina New', customer_email: 'GINA@example.com', title: 'Second session', starts_at: `${day}T08:50:00+05:30`, duration_min: 30, pricing: { price_paise: 50000 } } })).booking;
  assert.equal(b2.user_id, gid);
});

let quinn;
// Files of an application, made here: a real PNG and a small PDF, each a little different
const PNG1 = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNkYPhfDwAChwGA60e6kgAAAABJRU5ErkJggg==', 'base64');
const appFile = async (c, uid, slot, name, body = Buffer.concat([PNG1, Buffer.from(name)]), type = 'image/png') => {
  const path = `${uid}/collab/${Math.random().toString(36).slice(2)}-${name}`; ok(await c.storage.from('uploads').upload(path, body, { contentType: type })); return { slot, path, name };
};
const pdfBytes = Buffer.from('%PDF-1.4\n1 0 obj<</Type/Catalog/Pages 2 0 R>>endobj 2 0 obj<</Type/Pages/Kids[]/Count 0>>endobj\ntrailer<</Root 1 0 R>>\n%%EOF');
const dayFrom = (months) => { const d = new Date(); d.setUTCDate(1); d.setUTCMonth(d.getUTCMonth() + months); return d.toISOString().slice(0, 10); };
const artistData = { full_name: 'Alice Tester', phone: '+91 90000 22222', city: 'Pune', country: 'India', biography: 'I carve marble.', practice: 'Sculpture', statement: 'I carve marble reliefs and would like to research lime plasters with CRDC.' };
const studentData = { full_name: 'Sam Tester', phone: '+91 90000 33333', birth_date: '2003-05-06', course: 'Bachelor of Fine Arts', level: 'graduate', duration: '4', admission_date: dayFrom(-20), study: 'studying', college: 'College of Art', university: 'State University', university_address: '1 University Road',
  city: 'Mumbai', country: 'India', interest: 'Conservation drawing', statement: 'I would like to learn conservation drawing and keep my work in MY STUDIO.' };

await step('applications: eligibility comes from the dates and today, never from the applicant', async () => {
  const e = async (x) => ok(await collab(alice, { action: 'eligibility', data: { ...studentData, ...x } })).eligibility;
  assert.equal((await e({})).result, 'eligible', 'still studying');
  assert.equal((await e({ study: 'completed', completion_date: dayFrom(-23), admission_date: dayFrom(-71) })).result, 'eligible', 'a graduate has two years');
  assert.equal((await e({ study: 'completed', completion_date: dayFrom(-25), admission_date: dayFrom(-73) })).result, 'ineligible', 'and not more');
  assert.equal((await e({ level: 'postgraduate', duration: '2', study: 'completed', completion_date: dayFrom(-5), admission_date: dayFrom(-29) })).result, 'eligible', 'a postgraduate has six months');
  assert.equal((await e({ level: 'postgraduate', duration: '2', study: 'completed', completion_date: dayFrom(-7), admission_date: dayFrom(-31) })).result, 'ineligible');
  assert.equal((await e({ admission_date: dayFrom(-60) })).result, 'pending', 'longer than the course lasts');
  assert.equal((await e({ admission_date: dayFrom(3) })).result, 'ineligible', 'not started yet');
  assert.equal((await e({ study: 'completed', completion_date: dayFrom(3) })).result, 'incomplete', 'completed in the future');
});

await step('applications: artists apply, are asked for more, interviewed and accepted; the account stays the same one', async () => {
  await denied(collab(alice, { action: 'list' }), 'applicants cannot list applications');
  await denied(collab(emma, { action: 'submit', kind: 'artist', data: artistData }), 'staff accounts cannot apply');
  const photo = await appFile(alice, aliceId, 'photo', 'me.png'); const folio = await appFile(alice, aliceId, 'portfolio', 'folio.pdf', pdfBytes, 'application/pdf');
  const send = (x = {}) => collab(alice, { action: 'submit', kind: 'artist', data: artistData, files: [photo, folio], links: [{ label: 'Works', url: 'https://example.org/alice' }], ...x });
  await denied(send({ data: { ...artistData, city: '' } }), 'every required field');
  await denied(send({ data: { ...artistData, statement: 'too short' } }), 'a real statement');
  await denied(send({ files: [photo] }), 'a portfolio'); await denied(send({ links: [] }), 'a work sample or a link');
  await denied(send({ links: ['javascript:alert(1)'] }), 'only web links');
  await denied(send({ files: [photo, { ...folio, path: `${bobId}/collab/x.pdf` }] }), 'only their own files');
  await denied(send({ files: [await appFile(alice, aliceId, 'photo', 'fake.png', pdfBytes), folio] }), 'the content of a file is checked, not its name');
  const r = ok(await send()).request;
  assert.match(r.code, /^CRDC-C-/); assert.equal(r.stage, 'new'); assert.equal(r.status, 'submitted');
  await denied(send(), 'one open application of a kind');
  await mailTo('alice@example.com', /Artist Collaboration application was received/);
  // Documents of an application: its owner and reviewers, nobody else
  assert.ok((await bob.storage.from('uploads').createSignedUrl(photo.path, 60)).error, 'not for another visitor');
  assert.ok((await emma.storage.from('uploads').createSignedUrl(photo.path, 60)).error || (await mysql(`SELECT permissions LIKE '%collaborators.view%' FROM profiles WHERE id = '${emmaId}'`)) === '1', 'not for other staff');
  ok(await alice.storage.from('uploads').createSignedUrl(photo.path, 60));
  assert.ok((await alice.storage.from('uploads').upload(photo.path, PNG1, { contentType: 'image/png', upsert: true })).error, 'a sent document cannot be exchanged behind the reviewer\'s back');
  // A reviewer who is not the administrator can review and ask, but decides nothing final
  quinn = client();
  ok(await manage(boss, { action: 'create', email: 'quinn@example.com', full_name: 'Quinn', staff_type: 'assistant', password: 'quinn initial 12', permissions: ['collaborators.view', 'collaborators.edit'] }));
  await staffSignIn(quinn, 'quinn@example.com', 'quinn initial 12');
  const newRequests = async (c) => ok(await c.functions.invoke('my-access', { body: {} })).collab_requests;
  assert.equal(await newRequests(boss), 1, 'the number in the menu'); assert.equal(await newRequests(quinn), 1); assert.equal(await newRequests(alice), 0, 'never for the applicant');
  const listed = ok(await collab(quinn, { action: 'list', q: 'alice@', kind: 'artist', group: 'new' }));
  assert.deepEqual(listed.requests.map((x) => x.id), [r.id]); assert.equal(listed.is_admin, false);
  assert.equal(ok(await collab(quinn, { action: 'list', q: 'nobody like this' })).requests.length, 0);
  for (const a of ['approve_interview', 'final_approve', 'decline', 'interview_held']) await denied(collab(quinn, { action: a, id: r.id, note: 'x', date: dayFrom(-1) }), `${a} is the administrator's`);
  await denied(collab(quinn, { action: 'more_info', id: r.id }), 'what is needed must be said');
  ok(await collab(quinn, { action: 'more_info', id: r.id, note: 'Please add a clearer photograph.' }));
  assert.equal(await newRequests(boss), 0, 'answered'); await mailTo('alice@example.com', /more information needed/);
  const old = ok(await collab(alice, { action: 'mine' })).requests[0].files.find((f) => f.slot === 'photo');
  const up = ok(await collab(alice, { action: 'submit', id: r.id, data: artistData, links: [{ url: 'https://example.org/alice' }], files: [await appFile(alice, aliceId, 'photo', 'me2.png')], remove: [old.id] })).request;
  assert.equal(up.stage, 'info_resubmitted'); assert.equal(up.files.length, 2);
  let g = ok(await collab(boss, { action: 'get', id: r.id })).request;
  assert.ok(g.files.some((f) => f.id === old.id && f.replaced), 'the earlier photograph is kept for the history'); assert.match(g.files[0].code, /^CRDC-(DOC|PFL)-\d{5}$/);
  // Approving for interview is not the acceptance
  await denied(collab(boss, { action: 'final_approve', id: r.id }), 'no acceptance before the interview');
  ok(await collab(boss, { action: 'approve_interview', id: r.id }));
  assert.equal(await mysql(`SELECT role FROM profiles WHERE id = '${aliceId}'`), 'customer', 'still an ordinary account');
  await mailTo('alice@example.com', /shortlisted for an interview/);
  await denied(collab(boss, { action: 'interview_held', id: r.id, date: dayFrom(2), note: 'x' }), 'not in the future');
  ok(await collab(boss, { action: 'interview_held', id: r.id, date: dayFrom(-1), note: 'Private: a good conversation.' }));
  assert.ok(!JSON.stringify(ok(await collab(alice, { action: 'mine' }))).includes('Private:'), 'the applicant never reads internal notes');
  ok(await collab(boss, { action: 'final_approve', id: r.id }));
  assert.equal(await mysql(`SELECT role FROM profiles WHERE id = '${aliceId}'`), 'customer', 'accepted, but no account yet');
  const acc = (c, b) => c.functions.invoke('collab-accounts', { body: b }); const pre = ok(await acc(boss, { action: 'prepare', id: r.id })); assert.match(pre.code, /^CRDC-ACL-/);
  await denied(acc(quinn, { action: 'create', id: r.id, name: 'Alice', email: 'alice@example.com', code: pre.code }), 'accounts are the administrator\'s');
  ok(await acc(boss, { action: 'create', id: r.id, name: pre.name, email: 'alice@example.com', code: pre.code, permissions: ['content.create', 'content.edit_own'], gallery: true, editor: true }));
  assert.equal(await mysql(`SELECT CONCAT(role, ',', staff_type, ',', permissions) FROM profiles WHERE id = '${aliceId}'`), 'staff,collaborator,content.create,content.edit_own');
  assert.equal(await mysql("SELECT COUNT(*) FROM users WHERE email = 'alice@example.com'"), '1', 'no new account');
  assert.ok((await alice.auth.getUser()).error || (await alice.from('profiles').select('id')).error, 'signed out everywhere');
  assert.ok(!/password (is|:)/i.test((await mailTo('alice@example.com', /Welcome to CRDC/))?.HTML || ''), 'no password in the email');
  await denied(collab(boss, { action: 'decline', id: r.id, note: 'x' }), 'a decided application stays decided');
  g = ok(await collab(boss, { action: 'get', id: r.id })).request;
  assert.deepEqual(g.history.map((h) => h.event).reverse(), ['Application sent', 'More information requested', 'Information sent again', 'Documents changed', 'Review started', 'Approved for interview', `Interview held on ${new Date(dayFrom(-1)).toLocaleDateString('en-GB', { day: 'numeric', month: 'long', year: 'numeric', timeZone: 'UTC' })}`, 'Collaboration accepted', 'Account creation pending', 'Artist Collaborator account created and activated', 'Welcome email sent']);
});

await step('applications: a student needs a checked student ID; a different decision needs the administrator and a reason', async () => {
  const files = [await appFile(sam, samId, 'photo', 's.png'), await appFile(sam, samId, 'student_id', 'id.png'), await appFile(sam, samId, 'portfolio', 'p.pdf', pdfBytes, 'application/pdf')];
  const send = (x, f = files) => collab(sam, { action: 'submit', kind: 'student', data: { ...studentData, ...x }, files: f });
  await denied(send({}, [files[0], files[2]]), 'the student ID card is required');
  await denied(send({ study: 'completed', completion_date: dayFrom(-30), admission_date: dayFrom(-78) }), 'an ineligible application is refused with the reason');
  const s = ok(await send({ admission_date: dayFrom(-60) })).request; assert.equal(s.eligibility.result, 'pending');
  await denied(collab(boss, { action: 'approve_interview', id: s.id }), 'eligibility first');
  await denied(collab(quinn, { action: 'confirm', id: s.id, eligible: true, note: 'ok' }), 'the student ID is not checked yet');
  const doc = ok(await collab(quinn, { action: 'get', id: s.id })).request.files.find((f) => f.slot === 'student_id');
  await denied(collab(quinn, { action: 'document', id: s.id, file: doc.id, verdict: 'refused' }), 'a refusal needs a reason');
  const g = ok(await collab(quinn, { action: 'document', id: s.id, file: doc.id, verdict: 'verified' })).request;
  assert.equal(g.stage, 'in_review'); assert.equal(g.files.find((f) => f.id === doc.id).checked_by, 'Quinn');
  await denied(collab(quinn, { action: 'confirm', id: s.id, eligible: true, note: 'Letter seen' }), 'only the administrator decides against the calculation');
  await denied(collab(boss, { action: 'confirm', id: s.id, eligible: true }), 'and only with a reason');
  ok(await collab(boss, { action: 'confirm', id: s.id, eligible: true, note: 'Enrolment letter seen.' }));
  ok(await collab(boss, { action: 'approve_interview', id: s.id }));
  // The interview inside the website: planned, waiting room, conversation, recording with consent, assessment, end.
  const iv = (c, action, x = {}) => c.functions.invoke('collab-interviews', { body: { action, ...x } });
  const soon = new Date(Date.now() + 5 * 6e4 + 330 * 6e4).toISOString(); const plan = { request: s.id, date: soon.slice(0, 10), time: soon.slice(11, 16), minutes: 30, instructions: 'Bring samples.', internal_note: 'Only for the team.', interviewers: [{ id: ninaId, host: true }] };
  await denied(iv(quinn, 'schedule', plan), 'planning is the administrator\'s'); await denied(iv(boss, 'schedule', { ...plan, interviewers: [{ id: samId }] }), 'the applicant is no interviewer');
  const id = ok(await iv(boss, 'schedule', plan)).request.interviews[0].id;
  await denied(iv(mia, 'get', { id }), 'strangers do not see it'); await denied(iv(quinn, 'get', { id }), 'staff who are not assigned do not either');
  assert.ok(!JSON.stringify(ok(await iv(sam, 'get', { id }))).includes('Only for the team'), 'the applicant sees no internal note');
  let st = ok(await iv(sam, 'enter', { id })); assert.equal(st.me.state, 'waiting'); await denied(iv(sam, 'video', { id }), 'no video before being let in');
  st = ok(await iv(nina, 'enter', { id })); assert.equal(st.host, true); ok(await iv(nina, 'admit', { id, user: samId }));
  ok(await iv(nina, 'say', { id, body: 'Team only', team: true })); ok(await iv(sam, 'say', { id, body: 'Good morning' }));
  st = ok(await iv(sam, 'state', { id })); assert.equal(st.me.state, 'in'); assert.ok(!JSON.stringify(st).includes('Team only'), 'team messages stay with the team');
  if (st.video) {
    ok(await iv(sam, 'video', { id }));   // a free Daily account: video works, recording is refused before anybody is asked
    const refused = await iv(nina, 'record_ask', { id }); assert.ok(refused.error, 'no recording on a free plan'); assert.equal(ok(await iv(nina, 'state', { id })).rec, 'off');
    const fs = await import('node:fs'); const f = process.env.CRDC_CONFIG.replace(/config\.php$/, 'razorpay.json'); fs.writeFileSync(f, JSON.stringify({ ...JSON.parse(fs.readFileSync(f, 'utf8')), daily_paid: true }));
    ok(await iv(nina, 'record_ask', { id })); await denied(iv(nina, 'record_start', { id }), 'not before everybody agreed'); ok(await iv(sam, 'consent', { id, yes: true })); ok(await iv(nina, 'record_start', { id })); await denied(iv(nina, 'recordings', { id }), 'recordings are the administrator\'s'); }
  await denied(iv(sam, 'assess', { id, submit: true, recommendation: 'yes' }), 'the applicant assesses nobody'); ok(await iv(nina, 'assess', { id, submit: true, recommendation: 'yes', comments: 'Careful hand.' }));
  ok(await iv(nina, 'end', { id })); await denied(iv(sam, 'say', { id, body: 'x' }), 'the room is closed');
  assert.ok(!JSON.stringify(ok(await collab(sam, { action: 'mine' }))).includes('Careful hand'), 'the applicant never reads an assessment');
  assert.equal(ok(await collab(boss, { action: 'get', id: s.id })).request.interviews[0].assessments.length, 1); ok(await collab(boss, { action: 'final_review', id: s.id }));
  ok(await collab(boss, { action: 'final_approve', id: s.id, note: 'Welcome.' }));
  assert.equal(await mysql(`SELECT role FROM profiles WHERE id = '${samId}'`), 'customer', 'a student keeps the visitor & student account');
  assert.equal(ok(await stu(sam, { action: 'access' })).studio, true);
});

await step('staff directory: real counts, sections per person and the history of changes (administrator only)', async () => {
  const d = ok(await manage(boss, { action: 'directory' }));
  const people = d.people;
  const count = (t) => people.filter((p) => !p.is_admin && p.staff_type === t).length;
  assert.equal(d.counts.total, people.length);
  assert.equal(d.counts.collaborators, count('collaborator'));
  assert.equal(d.counts.assistants, count('assistant'));
  assert.ok(d.counts.assistants >= 1 && d.counts.collaborators >= 1);
  assert.equal(String(d.counts.students), await mysql('SELECT COUNT(*) FROM student_profiles'));
  const a = people.find((p) => p.email === 'alice@example.com');
  assert.equal(a.staff_type, 'collaborator');
  assert.deepEqual(a.categories.map((c) => c.key), ['content']);
  const h = ok(await manage(boss, { action: 'history', user_id: a.id })).history;
  assert.ok(h.some((x) => x.action === 'staff.role_changed' && x.detail.to === 'collaborator'), 'the role change is in the history');
  await denied(manage(quinn, { action: 'directory' }), 'reviewers cannot open the directory');
});

// ------------------------------------------------- addendum C: Book a Teacher, demo, cash, multi-day --
const bkf = (c, body) => c.functions.invoke('bookings', { body });
const slotsOf = async (service, date, extra = {}) => ok(await anon.rpc('get_available_slots', { p_service: service, p_date: date, ...extra }));
let pc, pat, patId;
const pcDays = [];
await step('Book a Teacher: clients choose a teacher, see only their times, and book several days with one payment', async () => {
  ok(await settings(boss, { approval_all: false, auto_assign: false, max_advance_days: 40, release_mode: 'rolling', release_until: null, min_notice_hours: 24 }));
  pc = ok(await boss.from('services').insert({ slug: 'pc-teacher', title: 'Book a Teacher — Hobby', duration_min: 60, price_paise: 80000, modes: ['online'],
    teacher_choice: 'choose', max_sessions: 3, demo: 'free', demo_duration_min: 30, cash_allowed: true }).select().single());
  ok(await boss.from('consultant_services').insert([{ consultant_id: ravi.id, service_id: pc.id }, { consultant_id: sita.id, service_id: pc.id }]));
  pat = client();
  ok(await pat.auth.signUp({ email: 'pat@example.com', password: pw, options: reg('Pat') }));
  ok(await pat.auth.signInWithPassword({ email: 'pat@example.com', password: pw }));
  patId = (await pat.auth.getUser()).data.user.id;
  const t = ok(await bkf(anon, { action: 'teachers', service_id: pc.id }));
  assert.equal(t.choice, 'choose');
  assert.deepEqual(t.teachers.map((x) => x.name), ['Ravi', 'Sita'], 'only teachers linked to the service');
  assert.ok(t.teachers.every((x) => !('email' in x) && !('phone' in x)), 'no contact details');
  // Days with free times for Ravi, well inside the window
  for (let i = 25; i < 40 && pcDays.length < 4; i++) if ((await slotsOf(pc.id, ist(i), { p_consultant: ravi.id })).length) pcDays.push(ist(i));
  assert.equal(pcDays.length, 4);
  const first = (await slotsOf(pc.id, pcDays[0], { p_consultant: ravi.id }))[0];
  assert.equal(first.consultant, 'Ravi', 'the chosen teacher is shown on each time');
  assert.equal((await slotsOf(pc.id, pcDays[0], { p_consultant: uma.id })).length, 0, 'a teacher who does not take the service has no times');
  assert.match(await msgOf(await hold(pat, { service_id: pc.id, starts_at: first.starts_at })), /Choose your teacher/);
  // Leave: Ravi is away on the second day; a group with that day is refused whole
  ok(await boss.from('availability_exceptions').insert({ date: pcDays[1], kind: 'blocked', consultant_id: ravi.id, note: 'Leave' }));
  assert.equal((await slotsOf(pc.id, pcDays[1], { p_consultant: ravi.id })).length, 0);
  const sitaDay1 = (await slotsOf(pc.id, pcDays[1], { p_consultant: sita.id }))[0];
  assert.ok(sitaDay1, 'the other teacher is still free that day');
  const pick = async (d) => (await slotsOf(pc.id, d, { p_consultant: ravi.id }))[0].starts_at;
  const before = await mysql(`SELECT COUNT(*) FROM bookings WHERE user_id = '${patId}'`);
  const bad = await hold(pat, { service_id: pc.id, consultant_id: ravi.id, starts: [await pick(pcDays[0]), sitaDay1.starts_at] });
  assert.equal(await codeOf(bad), 'SLOT_UNAVAILABLE');
  assert.equal(await mysql(`SELECT COUNT(*) FROM bookings WHERE user_id = '${patId}'`), before, 'nothing of a refused group is kept');
  assert.match(await msgOf(await hold(pat, { service_id: pc.id, consultant_id: ravi.id, starts: [pcDays[0], pcDays[2], pcDays[3], pcDays[1]].map((d) => `${d}T05:00:00Z`) })), /at most 3/);
  // Three days with Ravi: one payment for all three
  const starts = [await pick(pcDays[0]), await pick(pcDays[2]), await pick(pcDays[3])];
  const r = ok(await hold(pat, { service_id: pc.id, consultant_id: ravi.id, starts }));
  assert.equal(r.checkout.amount, 240000, 'the total of the three sessions');
  assert.equal(r.booking.sessions, 3);
  const rows = ok(await admin.from('bookings').select('*').eq('user_id', patId).order('starts_at'));
  assert.equal(rows.length, 3);
  assert.ok(rows.every((x) => x.group_id && x.group_id === rows[0].group_id && x.consultant_id === ravi.id && x.status === 'pending_payment'));
  // Nobody else gets Ravi at those times, but Sita is still free then
  assert.equal(await codeOf(await hold(bob, { service_id: pc.id, consultant_id: ravi.id, starts_at: starts[1] })), 'SLOT_UNAVAILABLE');
  assert.ok((await slotsOf(pc.id, pcDays[2], { p_consultant: sita.id })).some((x) => x.starts_at === starts[1]));
  const paid = await payHold(pat, r);
  assert.equal(paid.status, 'paid');
  const after = ok(await admin.from('bookings').select('status, payment_status').eq('group_id', rows[0].group_id));
  assert.ok(after.every((x) => x.status === 'confirmed' && x.payment_status === 'paid'), 'every session is confirmed by the one payment');
  assert.equal(await mysql(`SELECT JSON_LENGTH(items) FROM invoices WHERE ref_id = '${rows[0].id}'`), '3', 'one invoice line per session');
  const g = ok(await bkf(pat, { action: 'group', booking_id: rows[1].id }));
  assert.equal(g.sessions.length, 3);
  assert.equal((await bkf(bob, { action: 'group', booking_id: rows[1].id })).error?.context?.status, 404, 'not someone else’s');
  const mail = await mailTo('pat@example.com', /booking is confirmed/i);
  assert.ok(mail && starts.every((x) => mail.HTML.includes(new Date(x).toLocaleString('en-GB', { timeZone: 'Asia/Kolkata', day: 'numeric' }))), 'the email lists the sessions');
});

let cashBk;
await step('demo classes (free or paid, one per client) and cash that counts only when staff confirm it', async () => {
  const d = pcDays[1];
  const demo = (await slotsOf(pc.id, d, { p_consultant: sita.id, p_demo: true }))[0];
  assert.equal(Date.parse(demo.ends_at) - Date.parse(demo.starts_at), 30 * 60e3, 'a demo class has its own length');
  const fr = ok(await hold(pat, { service_id: pc.id, consultant_id: sita.id, starts_at: demo.starts_at, booking_type: 'demo' }));
  assert.equal(fr.free, true);
  const db = ok(await admin.from('bookings').select('*').eq('id', fr.booking.id).single());
  assert.deepEqual([db.booking_type, db.amount_paise, db.payment_status, db.payment_method, db.status], ['demo', 0, 'not_required', 'none', 'confirmed']);
  assert.equal(Number(await mysql(`SELECT COUNT(*) FROM payments WHERE ref_id = '${db.id}'`)), 0, 'no payment for a free demo');
  assert.match(await msgOf(await hold(pat, { service_id: pc.id, consultant_id: sita.id, starts_at: (await slotsOf(pc.id, pcDays[3], { p_consultant: sita.id, p_demo: true }))[0].starts_at, booking_type: 'demo' })), /already booked the demo/);
  assert.match(await msgOf(await hold(pat, { service_id: p7.id, starts_at: (await slotsOf(p7.id, ist(3)))[0]?.starts_at || `${ist(3)}T05:00:00Z`, booking_type: 'demo' })), /no demo class/);
  ok(await boss.from('services').update({ demo: 'paid', demo_price_paise: 20000 }).eq('id', pc.id));
  const pd = ok(await hold(bob, { service_id: pc.id, consultant_id: sita.id, starts_at: (await slotsOf(pc.id, pcDays[3], { p_consultant: sita.id, p_demo: true }))[0].starts_at, booking_type: 'demo' }));
  assert.equal(pd.checkout.amount, 20000, 'a paid demo class has its own price');
  // Cash: booked, waits for approval, stays unpaid
  const cs = (await slotsOf(pc.id, d, { p_consultant: sita.id })).at(-1);
  const c = ok(await hold(pat, { service_id: pc.id, consultant_id: sita.id, starts_at: cs.starts_at, pay_method: 'cash' }));
  assert.equal(c.cash, true);
  cashBk = ok(await admin.from('bookings').select('*').eq('id', c.booking.id).single());
  assert.deepEqual([cashBk.status, cashBk.payment_status, cashBk.payment_method, cashBk.hold_expires_at], ['pending_approval', 'unpaid', 'cash', null]);
  assert.equal(Number(await mysql(`SELECT COUNT(*) FROM payments WHERE ref_id = '${cashBk.id}'`)), 0);
  assert.ok(await mailTo('pat@example.com', /awaiting approval/i), 'the client is told how to pay');
  ok(await boss.from('services').update({ cash_allowed: false }).eq('id', pc.id));
  assert.match(await msgOf(await hold(bob, { service_id: pc.id, consultant_id: sita.id, starts_at: (await slotsOf(pc.id, pcDays[3], { p_consultant: sita.id })).at(-1).starts_at, pay_method: 'cash' })), /paid online only/);
  // Nobody marks it paid by editing the booking, not even the administrator
  await denied(boss.from('bookings').update({ payment_status: 'paid' }).eq('id', cashBk.id).select(), 'payment status');
  await denied(boss.from('bookings').update({ amount_paise: 1 }).eq('id', cashBk.id).select(), 'the price');
  // Confirming cash needs its own permission and the exact amount
  assert.equal((await bkf(nina, { action: 'cash_confirm', booking_id: cashBk.id, amount_paise: 80000 })).error?.context?.status, 403);
  ok(await manage(boss, { action: 'update', user_id: ninaId, category: 'bookings', actions: ['bookings.view', 'bookings.cash', 'bookings.create'] }));
  assert.match(await msgOf(await bkf(nina, { action: 'cash_confirm', booking_id: cashBk.id, amount_paise: 8000 })), /must be/);
  const cc = ok(await bkf(nina, { action: 'cash_confirm', booking_id: cashBk.id, amount_paise: 80000, receipt: 'R-17' }));
  assert.ok(cc.invoice, 'an invoice is issued');
  const now = ok(await admin.from('bookings').select('payment_status, cash_confirmed_by, cash_receipt').eq('id', cashBk.id).single());
  assert.deepEqual([now.payment_status, now.cash_confirmed_by, now.cash_receipt], ['paid', ninaId, 'R-17']);
  assert.equal(await mysql(`SELECT CONCAT(method, ',', status, ',', amount_paise) FROM payments WHERE ref_id = '${cashBk.id}'`), 'cash,paid,80000');
  assert.equal(Number(await mysql(`SELECT COUNT(*) FROM audit_log WHERE action = 'payment.cash_received' AND actor = '${ninaId}'`)), 1, 'who received it is logged');
  assert.ok(await mailTo('pat@example.com', /^Invoice/), 'the invoice is emailed');
  assert.match(await msgOf(await bkf(nina, { action: 'cash_confirm', booking_id: cashBk.id, amount_paise: 80000 })), /already recorded/);
  // A cash refund is recorded without Razorpay
  const payId = await mysql(`SELECT id FROM payments WHERE ref_id = '${cashBk.id}'`);
  ok(await boss.functions.invoke('admin-refund', { body: { payment_id: payId } }));
  assert.equal(await mysql(`SELECT status FROM payments WHERE id = '${payId}'`), 'refunded');
});

await step('staff book for a customer: cash or free, several dates, a year ahead; online goes through a private link', async () => {
  assert.equal((await bkf(bob, { action: 'staff_create', service_id: pc.id, starts: [], name: 'X', email: 'x@example.com' })).error?.context?.status, 403, 'customers cannot');
  const days = [];
  for (let i = 45; i < 70 && days.length < 2; i++) { const sl = ok(await bkf(nina, { action: 'staff_slots', service_id: pc.id, date: ist(i), consultant_id: uma.id })).slots; if (sl.length) days.push(sl[0].starts_at); }
  assert.equal(days.length, 0, 'a teacher not linked to the service has no times, for staff too');
  for (let i = 45; i < 70 && days.length < 2; i++) { const sl = ok(await bkf(nina, { action: 'staff_slots', service_id: pc.id, date: ist(i) })).slots; if (sl.length) days.push(sl[0].starts_at); }
  assert.equal(days.length, 2, 'staff see times beyond the booking window');
  const r = ok(await bkf(nina, { action: 'staff_create', service_id: pc.id, starts: days, name: 'Newcomer', email: 'newcomer@example.com', mode: 'online', pay_method: 'none', amount_paise: 0 }));
  assert.equal(r.bookings.length, 2);
  const rows = ok(await admin.from('bookings').select('*').in('id', r.bookings.map((x) => x.id)));
  assert.ok(rows.every((x) => x.status === 'confirmed' && x.payment_status === 'not_required' && x.created_by === ninaId && x.user_id === null && x.group_id));
  const m = await mailTo('newcomer@example.com', /booking is confirmed/i);
  assert.ok(m && /Open your CRDC account/.test(m.HTML), 'someone without an account is invited');
  assert.match(await msgOf(await bkf(nina, { action: 'staff_create', service_id: pc.id, starts: [days[0]], name: 'Again', email: 'again@example.com', pay_method: 'none', amount_paise: 0 })), /no longer available|just taken/, 'never two bookings at once');
  assert.match(await msgOf(await bkf(nina, { action: 'staff_create', service_id: pc.id, starts: [days[1]], name: 'Online', email: 'online@example.com', pay_method: 'online' })), /custom booking/);
  assert.match(await msgOf(await bkf(nina, { action: 'staff_create', service_id: pc.id, starts: [days[1]], name: 'Odd', email: 'odd@example.com', pay_method: 'none', amount_paise: 5000 })), /price 0/);
  const later = ok(await bkf(nina, { action: 'staff_slots', service_id: pc.id, date: days[1].slice(0, 10) })).slots.at(-1);
  const c = ok(await bkf(nina, { action: 'staff_create', service_id: pc.id, starts: [later.starts_at], name: 'Cash Client', email: 'cashclient@example.com', pay_method: 'cash', amount_paise: 50000 }));
  const cb = ok(await admin.from('bookings').select('status, payment_status, amount_paise').eq('id', c.bookings[0].id).single());
  assert.deepEqual([cb.status, cb.payment_status, cb.amount_paise], ['confirmed', 'unpaid', 50000], 'booked by staff, the cash still waits for confirmation');
  // the client has no account: confirming their cash still records it and emails the invoice (found in acceptance testing)
  ok(await bkf(nina, { action: 'cash_confirm', booking_id: c.bookings[0].id, amount_paise: 50000, receipt: 'R-18' }));
  assert.equal(ok(await admin.from('bookings').select('payment_status').eq('id', c.bookings[0].id).single()).payment_status, 'paid');
  assert.equal(Number(await mysql(`SELECT COUNT(*) FROM audit_log WHERE action = 'booking.staff_created'`)), 2);
});

const bdocs = (c, body) => c.functions.invoke('billdocs', { body });
const btpl = (c, body) => c.functions.invoke('billtemplates', { body });
const PDF_MIN = Buffer.from('%PDF-1.4\n1 0 obj<<>>endobj\ntrailer<<>>\n%%EOF\n').toString('base64');
await step('GST treatments, documents kept with bills (encrypted, masked), bill designs, pay by QR link or record a payment', async () => {
  // Treatments: built-in ones keep how they work; staff cannot change them.
  const tr = ok(await bill(boss, { action: 'treatments' })).treatments;
  assert.ok(tr.find((t) => t.key === 'exempt').charges_gst === false);
  assert.equal(st(await bill(nina, { action: 'treatment_save', key: 'exempt', label: 'X' })), 403);
  ok(await bill(boss, { action: 'treatment_save', key: 'exempt', label: 'Exempt supply', note: 'Exempt supply (notification)', charges_gst: true, code_rule: 'none' }));
  const ex = ok(await bill(boss, { action: 'treatments' })).treatments.find((t) => t.key === 'exempt');
  assert.deepEqual([ex.label, ex.charges_gst, ex.code_rule], ['Exempt supply', false, 'required'], 'the wording changes, the rule does not');
  await denied(bill(boss, { action: 'treatment_save', key: 'taxable', label: 'GST applicable', active: false }), '“GST applicable” cannot be switched off');
  // An issued bill to attach documents to and pay.
  const c9701 = ok(await bill(boss, { action: 'codes', q: '998729', approved: true })).codes[0];
  assert.ok(c9701?.approved, 'approved code');
  const b0 = ok(await bill(boss, { action: 'save', customer: { name: 'Doc Client', email: 'docclient@example.com', state: 'West Bengal' }, place_of_supply: 'West Bengal',
    items: [{ label: 'Restoration of a small painting', treatment: 'taxable', hsn: '998729', qty: 1, rate_paise: 100000, gst_rate: c9701.rate }] })).bill;
  // Documents: permission, types from the administrator, the file and the number encrypted, the number masked.
  const types = ok(await bdocs(boss, { action: 'types' })).types;
  const pan = types.find((t) => t.name === 'PAN card'); const po = types.find((t) => t.name === 'Purchase order');
  assert.ok(pan.sensitive && pan.allow_on_bill && pan.retention_days === 365);
  assert.equal(st(await bdocs(nina, { action: 'list', bill_id: b0.id })), 403, 'documents need billing.documents');
  assert.equal(st(await bdocs(sam, { action: 'list', bill_id: b0.id })), 403);
  assert.equal(st(await bdocs(nina, { action: 'type_save', name: 'Aadhaar' })), 403, 'types: administrator only');
  ok(await manage(boss, { action: 'update', user_id: ninaId, category: 'billing', actions: ['billing.view', 'billing.create', 'billing.issue', 'billing.documents'] }));
  await denied(bdocs(nina, { action: 'upload', bill_id: b0.id, type_id: pan.id, reference: 'ABCDE1234F', file: { name: 'pan.png', type: 'image/png', data: PDF_MIN } }), 'the bytes must match the type');
  await denied(bdocs(nina, { action: 'upload', bill_id: b0.id, type_id: pan.id, reference: 'ABCDE1234F', file: { name: 'pan.exe', type: 'application/x-msdownload', data: PDF_MIN } }), 'only PDF and pictures');
  const d1 = ok(await bdocs(nina, { action: 'upload', bill_id: b0.id, type_id: pan.id, reference: 'ABCDE1234F', show_on_bill: true,
    file: { name: 'pan.png', type: 'image/png', data: PNG_A }, extracted: { pan: 'ABCDE1234F', name: 'Doc Client', aadhaar: '1234 5678 9012' } })).document;
  assert.equal(d1.reference, null, 'a sensitive number is never sent whole');
  assert.equal(d1.reference_masked, '••••••234F');
  assert.deepEqual(Object.keys(d1.extracted).sort(), ['name', 'pan'], 'only the fields CRDC needs are kept');
  assert.ok(d1.reviewed_by, 'reviewed by a person');
  const stored = await mysql(`SELECT CONCAT(reference_enc, '|', reference_tail) FROM bill_documents WHERE id = '${d1.id}'`);
  assert.ok(!stored.includes('ABCDE1234F') && stored.endsWith('|234F'), 'the number is encrypted at rest');
  assert.equal(ok(await bdocs(nina, { action: 'reveal', id: d1.id })).reference, 'ABCDE1234F', 'revealed on purpose');
  assert.equal(ok(await bdocs(nina, { action: 'file', id: d1.id })).data, PNG_A, 'the file comes back as uploaded');
  const d2 = ok(await bdocs(nina, { action: 'upload', bill_id: b0.id, type_id: po.id, reference: 'PO-4500012', show_on_bill: true, file: { name: 'po.pdf', type: 'application/pdf', data: PDF_MIN } })).document;
  assert.equal(d2.reference, 'PO-4500012', 'other numbers are shown');
  const log = await mysql("SELECT GROUP_CONCAT(DISTINCT action ORDER BY action) FROM audit_log WHERE action LIKE 'bill_document.%'");
  for (const a of ['bill_document.reveal', 'bill_document.upload', 'bill_document.view']) assert.ok(log.includes(a), a);
  // Designs: required fields stay; the bill is frozen with its design and masked references.
  const tl = ok(await btpl(boss, { action: 'list' }));
  assert.equal(st(await btpl(nina, { action: 'save', name: 'Mine', layout: tl.default_layout })), 403, 'designs need billing.design');
  const noItems = { ...tl.default_layout, elements: tl.default_layout.elements.filter((e) => e.key !== 'items') };
  assert.match(await msgOf(await btpl(boss, { action: 'save', name: 'Broken', layout: noItems })), /required|Line items/i, 'line items cannot be removed');
  const hidden = { ...tl.default_layout, elements: tl.default_layout.elements.map((e) => (e.key === 'customer' ? { ...e, hidden: true } : e)) };
  assert.match(await msgOf(await btpl(boss, { action: 'save', name: 'Broken', layout: hidden })), /required|Bill to/i, 'or hidden');
  const moved = { ...tl.default_layout, elements: tl.default_layout.elements.filter((e) => e.key !== 'words').map((e) => (e.key === 'notes' ? { ...e, x: 20, size: 11, font: 'serif' } : e)) };
  const t1 = ok(await btpl(boss, { action: 'save', name: 'Studio', layout: moved })).template;
  assert.equal(t1.is_default, true, 'the first design becomes the default');
  ok(await bill(boss, { action: 'save', id: b0.id, template_id: t1.id, customer: b0.customer, place_of_supply: 'West Bengal', items: b0.items }));
  const bi = ok(await bill(boss, { action: 'issue', id: b0.id })).bill;
  assert.equal(bi.template.layout.elements.find((e) => e.key === 'notes').font, 'serif');
  const docsOnBill = bi.documents.map((d) => d.value).sort();
  assert.deepEqual(docsOnBill, ['PO-4500012', '••••••234F'], 'printed references: the sensitive one masked');
  ok(await btpl(boss, { action: 'save', id: t1.id, name: 'Studio', layout: tl.default_layout }));
  assert.equal(ok(await bill(boss, { action: 'get', id: bi.id })).bill.template.layout.elements.find((e) => e.key === 'notes').font, 'serif', 'an issued bill keeps its design');
  // Pay by the QR link: a private link for the amount due, paid and verified on the server; no invoice on top of the bill.
  assert.equal(st(await bill(sam, { action: 'pay_link', id: bi.id })), 403);
  const withLink = ok(await bill(nina, { action: 'pay_link', id: bi.id })).bill;
  assert.equal(withLink.pay.amount_paise, bi.total_paise); assert.ok(withLink.pay.url.includes('#t='));
  assert.equal(ok(await bill(nina, { action: 'pay_link', id: bi.id })).bill.pay.code, withLink.pay.code, 'the same link is reused');
  const tok = withLink.pay.url.split('#t=')[1];
  const v = ok(await plink({ action: 'view', token: tok })).link;
  assert.equal(v.amount_paise, bi.total_paise); assert.equal(v.customer_email, undefined);
  const co = ok(await plink({ action: 'pay', token: tok })).checkout;
  const pid = 'pay_' + co.order_id.slice(6);
  const paid = ok(await plink({ action: 'verify', token: tok, razorpay_order_id: co.order_id, razorpay_payment_id: pid, razorpay_signature: sigOf(co.order_id, pid) }));
  assert.equal(paid.status, 'paid');
  const after = ok(await bill(boss, { action: 'get', id: bi.id })).bill;
  assert.equal(after.payment_status, 'paid'); assert.equal(after.paid_paise, bi.total_paise);
  assert.equal(Number(await mysql(`SELECT COUNT(*) FROM invoices i JOIN payments p ON p.id = i.payment_id WHERE p.razorpay_order_id = '${co.order_id}'`)), 0, 'the bill is the invoice');
  await denied(bill(nina, { action: 'record_payment', id: bi.id, method: 'cash', amount_paise: 1 }), 'already paid');
  // Record a payment received another way: exact amount, a reference unless cash.
  const b2 = ok(await bill(boss, { action: 'issue', id: ok(await bill(boss, { action: 'save', customer: { name: 'Bank Client' }, place_of_supply: 'West Bengal',
    items: [{ label: 'Talk', treatment: 'out_of_scope', qty: 1, rate_paise: 50000 }] })).bill.id })).bill;
  await denied(bill(nina, { action: 'record_payment', id: b2.id, method: 'bank', amount_paise: b2.total_paise }), 'a bank payment needs its reference');
  await denied(bill(nina, { action: 'record_payment', id: b2.id, method: 'cash', amount_paise: 100 }), 'the amount due, exactly');
  assert.equal(ok(await bill(nina, { action: 'record_payment', id: b2.id, method: 'bank', reference: 'UTR123', amount_paise: b2.total_paise })).bill.payment_status, 'paid');
  // Retention: a document past its date loses its file, the record stays.
  await mysql(`UPDATE bill_documents SET delete_after = '2000-01-01' WHERE id = '${d1.id}'`);
  await runCron();
  const gone = ok(await bdocs(nina, { action: 'list', bill_id: bi.id })).documents.find((d) => d.id === d1.id);
  assert.ok(gone.file_deleted_at, 'file deleted after its retention period'); assert.equal(gone.has_reference, true, 'the record stays');
  assert.equal(st(await bdocs(nina, { action: 'file', id: d1.id })), 410);
});

await step('GST on priced items: only an approved code, only by someone who approves tax details; quotations per line', async () => {
  const a9701 = ok(await bill(boss, { action: 'codes', q: '998729', approved: true })).codes[0];
  await denied(boss.from('services').update({ tax_treatment: 'taxable', sac: '998399', gst_rate: 18 }).eq('id', p7.id), 'an unapproved code is refused');
  ok(await boss.from('services').update({ tax_treatment: 'taxable', sac: '998729', gst_rate: 18 }).eq('id', p7.id));
  assert.equal(ok(await boss.from('services').select('tax_treatment').eq('id', p7.id).single()).tax_treatment, 'taxable');
  ok(await manage(boss, { action: 'update', user_id: ninaId, category: 'pricing', actions: ['pricing.view', 'pricing.manage'] }));
  await denied(nina.from('services').update({ gst_rate: 5 }).eq('id', p7.id), 'staff never change GST directly');
  await denied(boss.from('services').update({ tax_treatment: 'exempt', sac: null, gst_rate: null }).eq('id', p7.id), 'exempt needs its code');
  // Quotation lines: each its own treatment; one rate never covers mixed lines.
  const reqId = await mysql("SELECT id FROM requests LIMIT 1");
  const q = ok(await boss.from('quotes').insert({ request_id: reqId, title: 'Mixed', items: [
    { label: 'Painting restoration', treatment: 'taxable', hsn: '998729', qty: 1, rate_paise: 100000, amount_paise: 100000, gst_rate: a9701.rate },
    { label: 'Courier (pure agent)', treatment: 'out_of_scope', qty: 1, rate_paise: 20000, amount_paise: 20000, gst_rate: 18 }] }).select().single());
  assert.equal(q.gst_mode, 'exclusive'); assert.equal(q.tax_paise, Math.round(100000 * a9701.rate / 100), 'GST only on the GST line');
  assert.equal(q.items[1].gst_rate, undefined, 'no rate on a line without GST');
  await denied(boss.from('quotes').insert({ request_id: reqId, title: 'Bad', items: [{ label: 'X', treatment: 'taxable', hsn: '4421', qty: 1, amount_paise: 1000, gst_rate: 18 }] }), 'unapproved code');
});

await step('saved customers: kept from a bill or added, searched to fill the next bill, checked like a bill', async () => {
  assert.equal(st(await bill(sam, { action: 'customers' })), 403, 'customers never see them');
  const b = ok(await bill(nina, { action: 'save', save_customer: true, customer: { name: 'Riverside Gallery LLP', gstin: '27AAPFU0939F1ZV', state: 'Maharashtra', address: '5 Marine Drive, Mumbai 400020', email: 'accounts@riverside.example' },
    place_of_supply: 'Maharashtra', items: [{ label: 'Talk', treatment: 'out_of_scope', qty: 1, rate_paise: 10000 }] })).bill;
  let list = ok(await bill(nina, { action: 'customers', q: 'AAPFU' })).customers;
  assert.equal(list.length, 1); assert.equal(list[0].name, 'Riverside Gallery LLP'); assert.ok(list[0].last_used_at);
  // the same GSTIN again updates the saved entry, never a second one
  ok(await bill(nina, { action: 'save', id: b.id, save_customer: true, customer: { ...b.customer, phone: '+91 22 0000 0000' }, place_of_supply: 'Maharashtra', items: b.items }));
  list = ok(await bill(nina, { action: 'customers', q: 'riverside' })).customers;
  assert.equal(list.length, 1); assert.equal(list[0].phone, '+91 22 0000 0000');
  await denied(bill(nina, { action: 'customer_save', customer: { name: 'Odd', gstin: '19AAPFU0939F1ZV', state: 'Maharashtra' } }), 'the GSTIN must match the state');
  await denied(bill(nina, { action: 'customer_save', customer: { name: '' } }), 'a name is needed');
  const added = ok(await bill(nina, { action: 'customer_save', customer: { name: 'Walk-in Collector', state: 'West Bengal' } })).customer;
  ok(await bill(nina, { action: 'customer_delete', id: added.id }));
  assert.equal(ok(await bill(nina, { action: 'customers', q: 'Walk-in' })).customers.length, 0);
  assert.equal(ok(await bill(nina, { action: 'get', id: b.id })).bill.customer.name, 'Riverside Gallery LLP', 'bills keep their own copy');
  assert.ok((await boss.from('bill_customers').select('*')).error, 'not in the data API');
  ok(await bill(nina, { action: 'delete', id: b.id }));
});

await step('customers keep their own billing details: only their own, seen and used by staff, never changed by staff', async () => {
  assert.equal(st(await anon.functions.invoke('bills', { body: { action: 'my_details' } })), 401, 'signed out');
  assert.equal(ok(await bill(sam, { action: 'my_details' })).details, null);
  await denied(bill(sam, { action: 'my_details_save', details: { name: 'Sam Studio', gstin: '19AAPFU0939F1ZV', state: 'Maharashtra' } }), 'the GSTIN must match the state');
  let mine = ok(await bill(sam, { action: 'my_details_save', checked: true, details: { name: 'Sam Studio', gstin: '27aapfu0939f1zv', state: 'Maharashtra', address: '1 Hill Road, Mumbai 400050' } })).details;
  assert.equal(mine.gstin, '27AAPFU0939F1ZV'); assert.equal(mine.email, 'sam@example.com', 'defaults to the account email'); assert.ok(mine.checked_at); assert.ok(mine.from_customer);
  // a second save updates the same row; a staff entry with the same GSTIN may exist alongside it
  mine = ok(await bill(sam, { action: 'my_details_save', details: { name: 'Sam Studio', gstin: '27AAPFU0939F1ZV', state: 'Maharashtra', address: '2 Hill Road, Mumbai 400050', phone: '+91 90000 00000' } })).details;
  assert.equal(mine.address, '2 Hill Road, Mumbai 400050'); assert.equal(mine.checked_at, null, 'changed without checking the document again');
  assert.equal(ok(await bill(mia, { action: 'my_details' })).details, null, 'another customer sees nothing');
  assert.equal(st(await bill(sam, { action: 'customers' })), 403, 'customers still cannot list saved customers');
  const list = ok(await bill(nina, { action: 'customers', q: 'Sam Studio' })).customers;
  assert.equal(list.length, 1); assert.ok(list[0].from_customer);
  await denied(bill(nina, { action: 'customer_save', id: list[0].id, customer: { name: 'Changed by staff', state: 'Maharashtra' } }), 'staff cannot change it');
  await denied(bill(nina, { action: 'customer_delete', id: list[0].id }), 'staff cannot remove it');
  // used on a bill: the bill links to the customer's account; their saved entry is marked used, not copied or changed
  const b = ok(await bill(nina, { action: 'save', save_customer: true, customer: { name: mine.name, gstin: mine.gstin, state: mine.state, address: mine.address, email: mine.email },
    place_of_supply: 'Maharashtra', items: [{ label: 'Talk', treatment: 'out_of_scope', qty: 1, rate_paise: 10000 }] })).bill;
  const after = ok(await bill(nina, { action: 'customers', q: 'Sam Studio' })).customers;
  assert.equal(after.length, 1, 'no staff copy'); assert.ok(after[0].last_used_at);
  assert.equal(ok(await bill(sam, { action: 'my_details' })).details.address, '2 Hill Road, Mumbai 400050');
  const notes = await mysql("SELECT COUNT(*) FROM notifications WHERE title LIKE 'New billing details: Sam Studio' OR title LIKE 'Billing details changed: Sam Studio'");
  assert.ok(+notes >= 2, 'the administrator is told');
  ok(await bill(nina, { action: 'delete', id: b.id }));
  ok(await bill(sam, { action: 'my_details_delete' }));
  assert.equal(ok(await bill(sam, { action: 'my_details' })).details, null);
  assert.equal(ok(await bill(nina, { action: 'customers', q: 'Sam Studio' })).customers.length, 0);
});

await step('a customer without a GSTIN can have their PAN on the bill: one number, checked, kept on the issued bill', async () => {
  const save = (details) => bill(sam, { action: 'my_details_save', checked: true, details: { name: 'Sam Person', state: 'West Bengal', address: '3 Lake Road, Kolkata 700029', ...details } });
  await denied(save({ pan: 'ABCP1234F' }), 'a bad PAN is refused');
  await denied(save({ pan: 'ZZZPZ9999Z', gstin: '19AAPFU0939F1ZV' }), 'a PAN must match the GSTIN');
  let mine = ok(await save({ pan: 'aapfu 0939f', gstin: '19AAPFU0939F1ZV' })).details;
  assert.equal(mine.gstin, '19AAPFU0939F1ZV'); assert.equal(mine.pan, '', 'the GSTIN already contains the PAN');
  mine = ok(await save({ pan: 'abcpe 1234f' })).details;
  assert.equal(mine.pan, 'ABCPE1234F'); assert.equal(mine.gstin, '');
  assert.equal(ok(await bill(sam, { action: 'my_details_save', details: { name: 'Sam Person', state: 'West Bengal', address: '3 Lake Road, Kolkata 700029', pan: 'ABCPE1234G' } })).details.checked_at, null, 'a changed PAN is unchecked');
  mine = ok(await save({ pan: 'ABCPE1234F' })).details;
  assert.equal(+(await mysql("SELECT (SELECT COUNT(*) FROM notifications WHERE body LIKE '%ABCPE1234%') + (SELECT COUNT(*) FROM audit_log WHERE CONCAT_WS(' ', detail, old_value, new_value) LIKE '%ABCPE1234%')")), 0, 'the PAN is in no notice or log');
  const list = ok(await bill(nina, { action: 'customers', q: 'abcpe1234f' })).customers;
  assert.equal(list.length, 1); assert.equal(list[0].pan, 'ABCPE1234F');
  const item = [{ label: 'Talk', treatment: 'out_of_scope', qty: 1, rate_paise: 10000 }];
  const b = ok(await bill(nina, { action: 'save', save_customer: true, customer: { name: mine.name, pan: mine.pan, state: mine.state, address: mine.address, email: mine.email }, place_of_supply: 'West Bengal', items: item })).bill;
  assert.equal(ok(await bill(nina, { action: 'customers', q: 'Sam Person' })).customers.length, 1, 'no staff copy');
  const issued = ok(await bill(boss, { action: 'issue', id: b.id })).bill;
  assert.equal(issued.customer.pan, 'ABCPE1234F');
  ok(await bill(sam, { action: 'my_details_delete' }));
  assert.equal(ok(await bill(sam, { action: 'get', id: b.id })).bill.customer.pan, 'ABCPE1234F', 'the issued bill keeps it');
  // staff entries: the same PAN updates one entry; a GSTIN later replaces the PAN
  const cs = (customer) => bill(nina, { action: 'customer_save', customer });
  const one = ok(await cs({ name: 'Pan Collector', pan: 'BBBPE1234F', email: 'pan@example.com' })).customer;
  assert.equal(ok(await cs({ name: 'Pan Collector', pan: 'BBBPE1234F', phone: '1' })).customer.id, one.id);
  assert.notEqual(ok(await cs({ name: 'Other', pan: 'CCCPE1234F', email: 'pan@example.com' })).customer.id, one.id, 'another PAN is another customer');
  const up = ok(await bill(nina, { action: 'customer_save', id: one.id, customer: { name: 'Pan Collector', gstin: '19BBBPE1234F1Z5' } })).customer;
  assert.equal(up.pan, ''); assert.equal(up.gstin, '19BBBPE1234F1Z5');
});

const rv = (c, body) => c.functions.invoke('reviews', { body });
await step('reviews: only after a completed booking or an ended course, moderated, counted from approved reviews only', async () => {
  // fresh sessions: earlier steps may have ended theirs on the server
  // (Alice's account became a collaborator account earlier, so she signs in with a code like staff)
  if ((await alice.auth.signInWithPassword({ email: 'alice@example.com', password: pw })).error?.code === 'mfa_required') await staffSignIn(alice, 'alice@example.com', pw);
  if ((await bob.auth.signInWithPassword({ email: 'bob@example.com', password: pw })).error?.code === 'mfa_required') await staffSignIn(bob, 'bob@example.com', pw);
  // nothing is shown or counted before any review exists: no invented ratings
  assert.deepEqual(ok(await rv(anon, { action: 'list', type: 'service', id: p4.id })).reviews, []);
  assert.equal(st(await rv(anon, { action: 'eligible' })), 401);
  const el = ok(await rv(alice, { action: 'eligible' })).items;
  assert.ok(el.some((i) => i.kind === 'booking' && i.id === p4Book), 'the completed booking can be reviewed');
  const other = ok(await alice.from('bookings').select('id').neq('status', 'completed').limit(1)).at(0);
  if (other) await denied(rv(alice, { action: 'submit', booking_id: other.id, rating: 5 }), 'only completed bookings');
  await denied(rv(bob, { action: 'submit', booking_id: p4Book, rating: 5 }), 'not their booking');
  await denied(rv(alice, { action: 'submit', booking_id: p4Book, rating: 6 }), 'rating 1 to 5');
  const mine = ok(await rv(alice, { action: 'submit', booking_id: p4Book, rating: 4, body: 'Clear and patient.\nWould book again.' })).review;
  assert.equal(mine.status, 'pending');
  let sum = ok(await rv(anon, { action: 'summary', services: [p4.id] }));
  assert.equal(sum.services[p4.id], undefined, 'pending reviews are not counted');
  assert.equal(st(await rv(alice, { action: 'admin' })), 403, 'clients cannot moderate');
  assert.equal(st(await rv(nina, { action: 'moderate', id: mine.id, do: 'approve' })), 403, 'staff need reviews.moderate');
  await denied(rv(boss, { action: 'moderate', id: mine.id, do: 'hide' }), 'hiding needs a note');
  ok(await rv(boss, { action: 'moderate', id: mine.id, do: 'approve' }));
  sum = ok(await rv(anon, { action: 'summary', services: [p4.id] }));
  assert.deepEqual(sum.services[p4.id], { count: 1, average: 4, highlight: false });
  const pub = ok(await rv(anon, { action: 'list', type: 'service', id: p4.id })).reviews;
  assert.equal(pub.length, 1); assert.equal(pub[0].name, 'Alice T.'); assert.ok(!('email' in pub[0]), 'no private details');
  // the highlight follows the published rule and cannot be set below 3 reviews or a 4.0 average
  await denied(rv(boss, { action: 'settings_save', settings: { enabled: true, highlight: true, min_reviews: 1, min_average: 4 } }), 'at least 3');
  await denied(rv(nina, { action: 'settings_save', settings: { enabled: true } }), 'administrator only');
  ok(await rv(boss, { action: 'settings_save', settings: { enabled: true, highlight: true, label: 'Highly rated', min_reviews: 3, min_average: 4 } }));
  assert.equal(ok(await rv(anon, { action: 'summary', services: [p4.id] })).services[p4.id].highlight, false, 'one review is not enough');
  // staff reply; the client's words stay theirs; an edit goes back to waiting
  ok(await rv(boss, { action: 'moderate', id: mine.id, do: 'reply', reply: 'Thank you, Alice.' }));
  assert.equal(ok(await rv(anon, { action: 'list', type: 'service', id: p4.id })).reviews[0].reply, 'Thank you, Alice.');
  const ed = ok(await rv(alice, { action: 'submit', booking_id: p4Book, rating: 5, show_name: false })).review;
  assert.equal(ed.id, mine.id, 'one review per booking'); assert.equal(ed.status, 'pending');
  assert.equal(ok(await rv(anon, { action: 'summary', services: [p4.id] })).services[p4.id], undefined);
  ok(await rv(boss, { action: 'moderate', id: mine.id, do: 'approve' }));
  assert.equal(ok(await rv(anon, { action: 'list', type: 'service', id: p4.id })).reviews[0].name, 'A CRDC client');
  // removed: gone from the site and the client cannot edit it
  ok(await rv(boss, { action: 'moderate', id: mine.id, do: 'remove', note: 'test' }));
  assert.equal(ok(await rv(anon, { action: 'summary', services: [p4.id] })).services[p4.id], undefined);
  await denied(rv(alice, { action: 'submit', booking_id: p4Book, rating: 5 }), 'removed reviews stay removed');
  const list = ok(await rv(boss, { action: 'admin', status: 'removed' }));
  assert.equal(list.reviews[0].note, 'test');
  // a course place counts once the course has ended
  await mysql(`INSERT INTO courses (id, slug, title, status, starts_on, ends_on) VALUES ('c0000000-0000-4000-8000-000000000001', 'past-course', 'Past course', 'closed', '2026-01-05', '2026-01-09')`);
  await mysql(`INSERT INTO course_registrations (id, code, course_id, user_id, name, email, status) VALUES ('c0000000-0000-4000-8000-000000000002', 'CR-T1', 'c0000000-0000-4000-8000-000000000001', '${aliceId}', 'Alice', 'alice@example.com', 'confirmed')`);
  const cr = ok(await rv(alice, { action: 'submit', registration_id: 'c0000000-0000-4000-8000-000000000002', rating: 5 })).review;
  await denied(rv(bob, { action: 'submit', registration_id: 'c0000000-0000-4000-8000-000000000002', rating: 1 }), 'not their place');
  ok(await rv(alice, { action: 'withdraw', id: cr.id }));
  assert.ok((await boss.from('reviews').select('*')).error, 'not in the data API');
});

const fnt = (c, body) => c.functions.invoke('fonts', { body });
await step('fonts: only real font files, stored safely, real weights only, never removed while in use; free-layout sections cleaned', async () => {
  const fs = await import('node:fs');
  const ttf = fs.readFileSync(new URL('../../assets/fonts/crdc-matra.ttf', import.meta.url));
  const file = { name: 'test-display.ttf', data: ttf.toString('base64') };
  assert.equal(st(await fnt(anon, { action: 'list' })), 401);
  assert.equal(st(await fnt(nina, { action: 'list' })), 403, 'staff need the fonts permission');
  // the file's own bytes decide: an HTML page named .woff2 is refused, so is a mismatched name
  const fake = Buffer.concat([Buffer.from('<html><script>alert(1)</script>'), Buffer.alloc(2000, 32)]);
  await denied(fnt(boss, { action: 'upload', display_name: 'Fake', file: { name: 'x.woff2', data: fake.toString('base64') } }), 'not a font');
  await denied(fnt(boss, { action: 'upload', display_name: 'Wrong', file: { name: 'x.woff2', data: file.data } }), 'name must match the format');
  const info = ok(await fnt(boss, { action: 'inspect', file })).file;
  assert.deepEqual([info.format, info.family, info.weight, info.italic, info.checked], ['ttf', 'CRDC Matra', [400, 400], false, 'file']);
  // the weight stated at upload loses to the weight in the file
  const up = ok(await fnt(boss, { action: 'upload', display_name: 'Test Display', category: 'display', weight: 700, style: 'italic', file }));
  assert.match(up.note, /Regular \(400\)/);
  const f = up.fonts.find((x) => x.id === up.font_id);
  assert.match(f.css_name, /^cf-[0-9a-f]{8}$/); assert.deepEqual(f.files.map((x) => [x.weight, x.style]), [[[400, 400], 'normal']]);
  await denied(fnt(boss, { action: 'upload', font_id: f.id, file }), 'the same file twice');
  // served as a font, never as a page; the general upload cannot add fonts
  const res = await fetch(`${BASE}/storage/v1/object/public/media/${f.files[0].src.split('/media/')[1]}`);
  assert.equal(res.status, 200); assert.equal(res.headers.get('content-type'), 'font/ttf'); assert.equal(res.headers.get('x-content-type-options'), 'nosniff');
  assert.match(res.headers.get('content-security-policy') || '', /sandbox/);
  assert.ok((await boss.storage.from('media').upload('fonts/mine.ttf', ttf, { contentType: 'font/ttf' })).error, 'fonts only through functions/v1/fonts');
  assert.ok((await boss.storage.from('media').upload('2026-12/a.woff2', ttf, { contentType: 'font/woff2' })).error, 'no font files elsewhere either');
  // the public list is the server's own
  const pub = ok(await anon.from('site_settings').select('value').eq('key', 'fonts').single()).value;
  assert.ok(pub.fonts.some((x) => x.id === f.css_name && x.files[0].format === 'ttf'));
  ok(await boss.from('site_settings').upsert({ key: 'fonts', value: { fonts: [{ id: 'cf-00000000', files: [{ src: 'https://evil.example/x.woff2' }] }] } }));
  assert.deepEqual(ok(await anon.from('site_settings').select('value').eq('key', 'fonts').single()).value, pub, 'a written font list is replaced by the real one');
  // typography: only real faces (this font has Regular 400 and no italic)
  ok(await boss.from('site_settings').upsert({ key: 'typography', value: { roles: { headings: { family: f.css_name, weight: 700, italic: true, scale: { d: 1.2, m: 9 }, transform: 'upper' }, body: { family: 'serif', weight: 800, size: { m: 15 } }, bogus: { family: 'x' } }, pages: { about: { roles: { nav: { family: 'sans', weight: 300 } } }, 'Bad Page': { roles: {} } } } }));
  const t = ok(await anon.from('site_settings').select('value').eq('key', 'typography').single()).value;
  assert.deepEqual(t.roles.headings, { family: f.css_name, weight: 400, scale: { d: 1.2, m: 2 }, transform: 'upper' }, 'nearest real weight, no fake italic, size in range');
  assert.equal(t.roles.body.weight, 600, 'Cormorant has 400 to 600'); assert.equal(t.roles.bogus, undefined);
  assert.deepEqual(Object.keys(t.pages), ['about']);
  // in use: cannot be removed; switching off needs a confirmation
  const used = ok(await fnt(boss, { action: 'usage', id: f.id })).usage;
  assert.ok(used.some((u) => u.key === 'typography' && u.state === 'live'));
  assert.equal(st(await fnt(boss, { action: 'delete', id: f.id })), 409);
  assert.equal(st(await fnt(boss, { action: 'update', id: f.id, enabled: false })), 409);
  ok(await fnt(boss, { action: 'update', id: f.id, enabled: false, confirm: true }));
  assert.ok(!ok(await anon.from('site_settings').select('value').eq('key', 'fonts').single()).value.fonts.some((x) => x.id === f.css_name), 'switched off: not offered to pages');
  ok(await fnt(boss, { action: 'update', id: f.id, enabled: true }));
  // free-layout section: plain values only
  const before = await homeDesign();
  ok(await boss.from('site_settings').upsert({ key: 'design:home', value: { sections: [{ id: 'free1', type: 'canvas', content: { width: 'full', mobile: 'stack', h: { d: 99999 }, elements: [
    { id: 't1', type: 'text', text: '<script>alert(1)</script>', font: f.css_name, weight: 900, italic: true, color: 'red;background:url(x)', box: { d: { x: 5, y: 5, w: 50, h: 20 } } },
    { id: 'b1', type: 'button', label: 'Go', href: 'javascript:alert(1)', box: { d: { x: 5, y: 40, w: 20, h: 10 } } },
    { id: 'v1', type: 'video', src: 'https://www.youtube.com/watch?v=abcdefgh', autoplay: true, muted: false, box: { d: { x: 50, y: 0, w: 50, h: 50 } } },
    { id: 'n1', type: 'image', src: 'x.jpg' },
    { id: 's1', type: 'slideshow', slides: [{ src: 'a.jpg' }, { src: 'javascript:x' }], box: { d: { x: 0, y: 60, w: 40, h: 40 } } }] } }] } }));
  const d = await homeDesign();
  const c = d.sections.find((x) => x.id === 'free1').content;
  assert.equal(c.h.d, 6000); assert.equal(c.mobile, 'stack');
  const [tx, bt, vd, sl] = c.elements;
  assert.equal(tx.text, '<script>alert(1)</script>', 'kept as plain text (the page escapes it)'); assert.equal(tx.weight, 400); assert.equal(tx.italic, undefined); assert.equal(tx.color, undefined);
  assert.equal(bt.href, undefined, 'unsafe link dropped');
  assert.equal(vd.muted, true, 'a video that plays by itself is muted');
  assert.equal(c.elements.length, 4, 'an element without a computer box is dropped');
  assert.deepEqual(sl.slides, [{ src: 'a.jpg' }]);
  assert.equal(st(await fnt(boss, { action: 'delete', id: f.id })), 409, 'used by the homepage design too');
  ok(await boss.from('site_settings').upsert({ key: 'design:home', value: before }));
  ok(await boss.from('site_settings').upsert({ key: 'typography', value: {} }));
  ok(await fnt(boss, { action: 'delete', id: f.id }));
  assert.equal((await fetch(`${BASE}/storage/v1/object/public/media/${f.files[0].src.split('/media/')[1]}`)).status, 400, 'its file is gone');
});

const srch = (c, body) => c.functions.invoke('search', { body });
await step('search: published content for everyone, private records only for those allowed, drafts only for staff', async () => {
  // something public and something private that share one word
  const art = ok(await boss.from('artworks').insert({ slug: 'qz-lapis-river', title: 'Qzlapis River', artist: 'Test Artist', status: 'published', images: [] }).select().single());
  const draft = ok(await boss.from('artworks').insert({ slug: 'qz-lapis-draft', title: 'Qzlapis Draft', status: 'draft', images: [] }).select().single());
  const res = ok(await boss.from('entries').insert({ collection: 'research', slug: 'qz-lapis-study', title: 'Qzlapis study', summary: 'pigment', status: 'published' }).select().single());
  const hid = ok(await boss.from('entries').insert({ collection: 'research', slug: 'qz-lapis-hidden', title: 'Qzlapis hidden', status: 'draft' }).select().single());
  const titles = (r) => r.groups.flatMap((g) => g.items.map((i) => i.title));
  const keys = (r) => r.groups.map((g) => g.key);

  assert.equal(st(await srch(anon, { q: 'q' })), 400, 'two letters at least');
  const pub = ok(await srch(anon, { q: 'qzlapis' }));
  assert.deepEqual(titles(pub).sort(), ['Qzlapis River', 'Qzlapis study']);
  assert.equal(pub.groups.find((g) => g.key === 'artworks').items[0].href, 'artwork.html?slug=qz-lapis-river');
  assert.equal(pub.groups.find((g) => g.key === 'research').items[0].href, 'research-project.html?slug=qz-lapis-study');
  // %, _ and quotes are searched as text
  assert.deepEqual(ok(await srch(anon, { q: '%%' })).groups, []);
  assert.deepEqual(ok(await srch(anon, { q: "qzlapis' OR 1=1 --" })).groups, []);
  // the website search never shows drafts, even to the administrator
  assert.ok(!titles(ok(await srch(boss, { q: 'qzlapis' }))).includes('Qzlapis Draft'));
  // the administration search: staff only, and only the groups their permissions open
  assert.equal(st(await srch(anon, { q: 'qzlapis', scope: 'admin' })), 403);
  assert.equal(st(await srch(bob, { q: 'qzlapis', scope: 'admin' })), 403, 'a customer is not staff');
  const adm = ok(await srch(boss, { q: 'qzlapis', scope: 'admin' }));
  assert.ok(titles(adm).includes('Qzlapis Draft') && titles(adm).includes('Qzlapis hidden'), 'the administrator finds drafts');
  assert.equal(adm.groups.find((g) => g.key === 'artworks').items.find((i) => i.title === 'Qzlapis Draft').href, `admin/artworks.html?open=${draft.id}`);
  ok(await manage(boss, { action: 'update', user_id: ninaId, permissions: [] }));
  const nn = ok(await srch(nina, { q: 'qzlapis', scope: 'admin' }));
  assert.deepEqual(nn.groups, [], 'no permissions, nothing found');
  assert.deepEqual(nn.types, []);
  // customers' details: the administrator finds a customer by email; nobody else does
  const cust = ok(await srch(boss, { q: 'bob@example.com', scope: 'admin' }));
  assert.ok(cust.groups.find((g) => g.key === 'customers')?.items.some((i) => i.title.includes('Bob')));
  for (const who of [anon, bob]) {
    const r = ok(await srch(who, { q: 'bob@example.com' }));
    assert.ok(!keys(r).includes('customers') && !keys(r).some((k) => k.startsWith('my_') && who === anon));
  }
  assert.ok(!keys(ok(await srch(nina, { q: 'bob@example.com', scope: 'admin' }))).includes('customers'));
  // a customer finds their own bookings, never someone else's
  const theirs = ok(await boss.from('bookings').select('code,user_id').neq('status', 'draft').not('user_id', 'is', null).limit(50));
  const other = theirs.find((b) => b.user_id !== bobId); const own = theirs.find((b) => b.user_id === bobId);
  if (other) assert.deepEqual(ok(await srch(bob, { q: other.code })).groups.filter((g) => g.key === 'my_bookings'), [], 'another client\'s booking');
  if (other) assert.deepEqual(ok(await srch(anon, { q: other.code })).groups, [], 'visitors find no bookings');
  if (own) assert.ok(ok(await srch(bob, { q: own.code })).groups.some((g) => g.key === 'my_bookings'));
  // staff with one permission get that group only
  ok(await manage(boss, { action: 'update', user_id: ninaId, permissions: ['artworks.view'] }));
  const n2 = ok(await srch(nina, { q: 'qzlapis', scope: 'admin' }));
  assert.deepEqual(keys(n2), ['artworks']); assert.equal(n2.groups[0].total, 2);
  // bills for someone who keeps the bills, but still no customer accounts
  ok(await manage(boss, { action: 'update', user_id: ninaId, permissions: ['billing.view'] }));
  assert.deepEqual(ok(await srch(nina, { q: 'qzlapis', scope: 'admin' })).types.map((t) => t.key), ['bills']);
  ok(await manage(boss, { action: 'update', user_id: ninaId, permissions: [] }));
  // one kind at a time, with paging
  const one = ok(await srch(anon, { q: 'qzlapis', type: 'artworks' }));
  assert.deepEqual(keys(one), ['artworks']);
  for (const id of [art.id, draft.id]) ok(await boss.from('artworks').delete().eq('id', id));
  for (const id of [res.id, hid.id]) ok(await boss.from('entries').delete().eq('id', id));
});

/* ------------------------------------------------ third addendum: sign-out after inactivity, sign-in slideshow -- */
await step('sessions: signed out on the server after the inactivity time; only real activity keeps a session', async () => {
  const sess = (c, action = 'status') => c.functions.invoke('session', { body: { action } });
  assert.deepEqual(ok(await sess(anon, 'policy')), { idle_minutes: 30, warn_seconds: 120 }, 'default: 30 minutes, warning 2 minutes before');
  assert.equal(st(await sess(anon)), 401, 'no session, no status');
  const c = client();
  const uid = ok(await c.auth.signUp({ email: 'idle@example.com', password: pw, options: reg('Ida') })).user.id;
  ok(await c.auth.signInWithPassword({ email: 'idle@example.com', password: pw }));
  const sid = JSON.parse(Buffer.from((await c.auth.getSession()).data.session.access_token.split('.')[1], 'base64url')).session_id;
  const s0 = ok(await sess(c));
  assert.ok(s0.remaining_seconds > 1790 && s0.remaining_seconds <= 1800);
  const back = (min) => mysql(`UPDATE auth_sessions SET active_at = UTC_TIMESTAMP(6) - INTERVAL ${min} MINUTE WHERE id = '${sid}'`);
  const ago = async () => Number(await mysql(`SELECT TIMESTAMPDIFF(SECOND, active_at, UTC_TIMESTAMP(6)) FROM auth_sessions WHERE id = '${sid}'`));
  // reading and status checks are not activity; a change sent to the server is; so is the browser's ping
  await back(10);
  ok(await c.from('profiles').select('id').eq('id', uid)); ok(await sess(c));
  assert.ok(await ago() >= 599, 'reading does not count');
  ok(await c.rpc('claim_requests'));
  assert.ok(await ago() < 5, 'a change counts');
  await back(10); ok(await sess(c, 'ping')); assert.ok(await ago() < 5, '"Stay signed in" counts');
  // after 30 minutes without activity the session is ended on the server: the access token and the refresh token stop working
  await back(31);
  assert.equal(st(await sess(c)), 401);
  assert.equal(await mysql(`SELECT COUNT(*) FROM auth_sessions WHERE id = '${sid}'`), '0', 'the session row is gone');
  assert.ok((await c.auth.refreshSession()).error, 'the refresh token no longer works');
  assert.equal(((await c.from('profiles').select('id').eq('id', uid)).data || []).length, 0, 'no private data without signing in again');
  // the administrator can change the time; values are kept within safe limits on the server
  await denied(bob.from('site_settings').upsert({ key: 'session', value: { idle_minutes: 480 } }).select(), 'only the administrator');
  const put = async (v) => ok(await boss.from('site_settings').upsert({ key: 'session', value: v }).select().single()).value;
  assert.deepEqual(await put({ idle_minutes: 45, warn_seconds: 999 }), { idle_minutes: 45, warn_seconds: 300 });
  assert.deepEqual(await put({ idle_minutes: 1 }), { idle_minutes: 30, warn_seconds: 120 }, 'too short: back to 30 minutes');
  assert.deepEqual(await put({ idle_minutes: 10, warn_seconds: 60 }), { idle_minutes: 10, warn_seconds: 60 });
  assert.deepEqual(ok(await sess(anon, 'policy')), { idle_minutes: 10, warn_seconds: 60 });
  const c2 = client(); ok(await c2.auth.signInWithPassword({ email: 'idle@example.com', password: pw }));
  const sid2 = JSON.parse(Buffer.from((await c2.auth.getSession()).data.session.access_token.split('.')[1], 'base64url')).session_id;
  await mysql(`UPDATE auth_sessions SET active_at = UTC_TIMESTAMP(6) - INTERVAL 11 MINUTE WHERE id = '${sid2}'`);
  assert.equal(st(await sess(c2)), 401, 'the new time applies');
  ok(await boss.from('site_settings').delete().eq('key', 'session'));
  // the sign-in slideshow: public, and only the site's own or media-library pictures
  const slides = ok(await boss.from('site_settings').upsert({ key: 'login_slides', value: { interval: 99, slides: [
    { image: 'assets/images/works/ruin.jpg', section: 'Art · Earlier works', title: 'Ruin', text: 'From the collection', alt: 'Painting' },
    { image: 'javascript:alert(1)', title: 'x' }, { image: 'https://evil.example/x.jpg', title: 'y' }, { image: '../../crdc-config.php', title: 'z' },
    { image: '/api/storage/v1/object/public/media/originals/2026-12/a.webp', title: 'Studio' }] } }).select().single()).value;
  assert.equal(slides.interval, 7);
  assert.deepEqual(slides.slides.map((x) => x.title), ['Ruin', 'Studio']);
  assert.deepEqual(slides.slides.map((x) => x.section), ['Art · Earlier works', ''], 'the section line is kept');
  assert.equal(ok(await anon.from('site_settings').select('value').eq('key', 'login_slides').single()).value.slides.length, 2, 'visitors can read it');
  ok(await boss.from('site_settings').delete().eq('key', 'login_slides'));
  // where the administrator dragged the links: only the four windows and their own links, kept inside the page
  const lay = ok(await boss.from('site_settings').upsert({ key: 'login_layout', value: {
    collab: { customer: { x: 78.333, y: 74.6 }, admin: { x: 120, y: -5 }, staff: { x: 1, y: 1 } }, evil: { a: { x: 1, y: 1 } }, customer: { admin: { x: 'x', y: 2 } } } }).select().single()).value;
  assert.deepEqual(lay, { collab: { customer: { x: 78.33, y: 74.6 }, admin: { x: 100, y: 0 } } });
  const lay2 = ok(await boss.from('site_settings').upsert({ key: 'login_layout', value: {
    customer: { admin: { x: 5, y: 5 }, text: { title: '  Welcome <b>in</b>  ', hello: 'A\r\n\n\n\nB\u0007', link_admin: 'Team', link_staff: 'no', evil: 'x', foot: 42 },
      bg: 'assets/images/ui/artist-login.jpg' },
    staff: { bg: 'javascript:alert(1)', text: 'nope' }, admin: { bg: '/api/storage/v1/object/public/media/originals/2026-12/w.jpg' } } }).select().single()).value;
  assert.deepEqual(lay2, { customer: { text: { hello: 'A\n\nB', title: 'Welcome <b>in</b>', link_admin: 'Team' }, bg: 'assets/images/ui/artist-login.jpg' },
    admin: { bg: '/api/storage/v1/object/public/media/originals/2026-12/w.jpg' } }, 'writing is plain text, pictures only the site\'s own, a half-placed window keeps its usual places');
  assert.ok((await anon.from('site_settings').upsert({ key: 'login_layout', value: {} })).error, 'only the administrator arranges them');
  ok(await boss.from('site_settings').delete().eq('key', 'login_layout'));
});

await step('founders\' artwork categories, gallery filters by whose work, hand-picked homepage slideshows', async () => {
  // the three Founders' Artwork categories (setup), and only the administrator marks a category as one
  const fc = ok(await anon.from('artwork_categories').select('slug,founders').eq('founders', true).order('sort'));
  assert.deepEqual(fc.map((c) => c.slug), ['philosophy-deconstruction', 'metaphysics-light-absorption-theory', 'shadow-theory']);
  ok(await manage(boss, { action: 'update', user_id: ninaId, category: 'artworks', actions: ['artworks.view', 'artworks.taxonomy'] }));
  const fx = ok(await drafts(nina, { action: 'save', kind: 'artwork_categories', op: 'create', data: { slug: 'f-x', title: 'X', founders: true } })).revision;
  assert.equal((typeof fx.data === 'string' ? JSON.parse(fx.data) : fx.data).founders, undefined, 'a staff draft never carries the Founders\' choice');
  assert.ok((await nina.from('artwork_categories').update({ founders: true }).eq('slug', 'shadow-theory')).error, 'nor can staff set it directly');
  // gallery: whose work
  const g = ok(await gal(anon, { action: 'list' }));
  assert.deepEqual(g.facets.groups.map((x) => x.key), ['founders', 'collaborators', 'students']);
  for (const k of ['founders', 'collaborators', 'students']) {
    const items = ok(await gal(anon, { action: 'list', group: k })).items;
    assert.ok(items.every((i) => i.group === k), `only ${k}`);
  }
  assert.ok(ok(await gal(anon, { action: 'list', group: 'collaborators' })).items.some((i) => i.title === 'River Study'), 'a collaborator\'s artwork is under collaborators');
  assert.ok(!ok(await gal(anon, { action: 'list', group: 'founders' })).items.some((i) => i.title === 'River Study'), 'and not under founders');
  const pubPosts = ok(await stu(anon, { action: 'public_list', limit: 100 })).posts.map((p) => p.title);
  const studentPics = ok(await gal(anon, { action: 'list', group: 'students' })).items;
  assert.ok(studentPics.every((i) => pubPosts.includes(i.title)), 'only published student work reaches the gallery');
  // slideshows: candidates and preview are the administrator's
  assert.ok((await gal(emma, { action: 'showcase_candidates' })).error, 'staff cannot pick');
  assert.ok((await gal(anon, { action: 'showcase', preview: { artists: { items: [] } } })).error, 'visitors cannot preview');
  const cand = ok(await gal(boss, { action: 'showcase_candidates' }));
  assert.ok(cand.artists.some((a) => a.id === kavyaArt.id), 'a public collaborator artwork can be picked');
  const draftArt = ok(await boss.from('artworks').insert({ slug: 'unseen-collab', title: 'Unseen', collaborator_id: kavya.id, images: [{ src: 'media/edited/2026-12/unseen.jpg' }], status: 'draft' }).select().single());
  assert.ok(!cand.artists.some((a) => a.id === draftArt.id), 'a draft cannot');
  assert.ok((await anon.from('site_settings').upsert({ key: 'home_showcase', value: {} })).error, 'only the administrator saves the slideshows');
  const many = Array.from({ length: 9 }, () => crypto.randomUUID());
  const saved = ok(await boss.from('site_settings').upsert({ key: 'home_showcase', value: {
    artists: { published: 'yes', interval: 99, transition: 'spin', items: [kavyaArt.id, kavyaArt.id, draftArt.id, 'nope', ...many] },
    students: { published: false, items: cand.students.slice(0, 1).map((s) => s.id) }, evil: { items: [1] } } }).select().single()).value;
  assert.deepEqual(Object.keys(saved).sort(), ['artists', 'students']);
  assert.equal(saved.artists.interval, 15); assert.equal(saved.artists.transition, 'fade'); assert.equal(saved.artists.published, true);
  assert.equal(saved.artists.items.length, 6, 'at most six, no repeats, real ids only');
  assert.equal(saved.artists.items[0], kavyaArt.id);
  const shown = ok(await gal(anon, { action: 'showcase' }));
  assert.deepEqual(shown.artists.items.map((i) => i.id), [kavyaArt.id], 'drafts and unknown ids are left out when shown');
  assert.deepEqual(shown.students.items, [], 'an unpublished slideshow shows nothing');
  if (cand.students.length) {
    const prev = ok(await gal(boss, { action: 'showcase', preview: { students: { published: false, items: [cand.students[0].id] } } }));
    assert.equal(prev.students.items[0].id, cand.students[0].id, 'the administrator previews unsaved choices');
  }
  // a collaborator's "public" switch off removes the pick at once
  ok(await boss.from('collaborators').update({ art_public: false }).eq('id', kavya.id));
  assert.deepEqual(ok(await gal(anon, { action: 'showcase' })).artists.items, []);
  ok(await boss.from('collaborators').update({ art_public: true }).eq('id', kavya.id));
  ok(await boss.from('artworks').delete().eq('id', draftArt.id));
  ok(await boss.from('site_settings').delete().eq('key', 'home_showcase'));
});

await step('advance pop-ups: only the administrator writes them; visitors get published posts inside their dates; links and pictures are checked; timing is cleaned', async () => {
  const live = ok(await boss.from('advance_posts').insert({ title: '  Open studio  ', body: 'Line one\r\n\n\n\nLine two\u0007', link_url: 'pages/booking/booking.html', link_label: 'Book', image: 'assets/images/works/ruin.jpg', status: 'published', priority: 5 }).select().single());
  assert.equal(live.title, 'Open studio'); assert.equal(live.body, 'Line one\n\nLine two', 'plain text, tidied');
  const draft = ok(await boss.from('advance_posts').insert({ title: 'Draft', status: 'draft' }).select().single());
  const ended = ok(await boss.from('advance_posts').insert({ title: 'Ended', status: 'published', starts_at: '2025-01-01T00:00:00Z', ends_at: '2025-02-01T00:00:00Z' }).select().single());
  const later = ok(await boss.from('advance_posts').insert({ title: 'Later', status: 'published', starts_at: new Date(Date.now() + 864e5).toISOString() }).select().single());
  assert.match(await msgOf(await boss.from('advance_posts').insert({ title: 'Bad link', link_url: 'javascript:alert(1)' })), /link/i);
  assert.match(await msgOf(await boss.from('advance_posts').insert({ title: 'Bad link 2', link_url: '//evil.example/x' })), /link/i);
  assert.match(await msgOf(await boss.from('advance_posts').insert({ title: 'Bad picture', image: 'https://evil.example/x.jpg' })), /picture/i);
  assert.match(await msgOf(await boss.from('advance_posts').update({ title: '   ' }).eq('id', live.id)), /title/i);
  assert.ok((await boss.from('advance_posts').insert({ title: 'Backwards', starts_at: '2026-02-01T00:00:00Z', ends_at: '2026-01-01T00:00:00Z' })).error, 'the end comes after the start');
  // who sees what
  const seen = ok(await anon.from('advance_posts').select('id,title'));
  assert.deepEqual(seen.map((p) => p.id), [live.id], 'visitors: published and inside the dates only');
  assert.equal(ok(await alice.from('advance_posts').select('id')).length, 1, 'customers too');
  assert.equal(ok(await boss.from('advance_posts').select('id')).length, 4, 'the administrator sees all');
  // only the administrator writes
  await denied(emma.from('advance_posts').insert({ title: 'Staff', status: 'published' }), 'staff cannot add pop-ups');
  assert.equal(ok(await emma.from('advance_posts').update({ title: 'x' }).eq('id', live.id).select()).length, 0, 'or change them');
  assert.ok((await anon.from('advance_posts').insert({ title: 'Anon' })).error, 'visitors cannot');
  // timing
  const t = ok(await boss.from('site_settings').upsert({ key: 'advance', value: { enabled: 'no', first_delay: -5, interval: 5, per_visit: 99, repeat: 'hourly', evil: 1 } }).select().single()).value;
  assert.deepEqual(t, { enabled: false, first_delay: 0, interval: 20, per_visit: 10, repeat: 'day' });
  assert.equal(ok(await anon.from('site_settings').select('value').eq('key', 'advance').single()).value.interval, 20, 'visitors read the timing');
  assert.ok((await alice.from('site_settings').upsert({ key: 'advance', value: {} })).error, 'only the administrator sets it');
  ok(await boss.from('site_settings').delete().eq('key', 'advance'));
  for (const p of [live, draft, ended, later]) ok(await boss.from('advance_posts').delete().eq('id', p.id));
});

await step('Edit Page Design: the Artwork and Gallery pages keep their records; only safe values; staff draft, the administrator publishes', async () => {
  const pageDesign = async (k) => ok(await anon.from('site_settings').select('value').eq('key', k).single()).value;
  const dirty = { sections: [
    { id: 'hero', type: 'builtin', key: 'hero', content: { eyebrow: 'Founders’ Artwork', title: '<b>Three</b> ways', text: 'Plain', html: '<i>x</i>' }, style: { surface: 'dark' } },
    { id: 'opening', type: 'builtin', key: 'opening' },
    { id: 'listing', type: 'builtin', key: 'listing', hidden: true, content: { title: 'Rewritten records' }, style: { surface: 'parchment', pad_top: 99 } },
    { id: 'listing2', type: 'builtin', key: 'listing' },
    { id: 'pic', type: 'image', content: { src: 'assets/images/works/ruin.jpg', alt: 'Ruin', title: 'From the studio' } },
    { id: 'free', type: 'canvas', content: { elements: [{ id: 'e1', type: 'text', text: 'Hello', box: { d: { x: 10, y: 10, w: 40, h: 20 } } }] } },
  ],
  // edits made by clicking elements on the page
  edits: [
    { sec: 'hero', sel: 'div.wrap > h1', one: true, text: '  Rewritten  ', s: { color: '#7a1f2b', font: 'sans', size: 999, weight: 650, dx: 40, dy: -12, evil: 'x', bg: 'red;}' }, m: { dy: 8, color: '#000' } },
    { sec: 'listing', sel: 'section.section > div.wrap > div.grid > a.work-card > h3', one: true, text: 'A different artwork title', src: 'assets/images/works/ruin.jpg', s: { upper: true } },
    { sec: 'hero', sel: 'h1 { } body', s: { color: '#000' } },
    { sec: 'hero', sel: 'div.wrap > p:hover', s: { color: '#000' } },
    { sec: 'nowhere', sel: 'h1', s: { color: '#000' } },
    { sec: 'pic', sel: 'img', one: true, src: 'javascript:alert(1)', s: { radius: 12 } },
  ] };
  for (const key of ['design:artworks', 'design:gallery']) {
    ok(await boss.from('site_settings').upsert({ key, value: dirty }));
    const d = await pageDesign(key);
    assert.deepEqual(d.sections.map((x) => x.id), ['hero', 'listing', 'pic', 'free'], `${key}: homepage sections and duplicates are dropped`);
    const [hero, list] = d.sections;
    assert.deepEqual(hero.content, { eyebrow: 'Founders’ Artwork', title: '<b>Three</b> ways', text: 'Plain' }, 'the heading keeps plain wording only (the page writes it as text)');
    assert.equal(list.hidden, false, 'the records part of the page can never be hidden');
    assert.deepEqual(list.content, [], 'nor rewritten');
    assert.equal(list.style.surface, 'parchment'); assert.equal(list.style.pad_top, 20, 'but it can be restyled');
    assert.deepEqual(d.edits, [
      { sec: 'hero', sel: 'div.wrap > h1', s: { color: '#7a1f2b', font: 'sans', size: 240, weight: 700, dx: 40, dy: -12 }, m: { dy: 8, color: '#000' }, one: true, text: 'Rewritten' },
      { sec: 'listing', sel: 'section.section > div.wrap > div.grid > a.work-card > h3', s: { upper: true } },
      { sec: 'pic', sel: 'img', s: { radius: 12 }, one: true },
    ], 'element edits: only known looks; never CSS text or odd selectors; the records keep their own wording and pictures');
    const v = ok(await review(boss, { action: 'versions', kind: 'site_settings', target_id: key }));
    assert.ok(v.length >= 1, 'every published version is kept');
  }
  // the homepage design does not accept the pages' own sections
  const home = await homeDesign();
  ok(await boss.from('site_settings').upsert({ key: 'design:home', value: { ...home, sections: [...home.sections, { id: 'listing', type: 'builtin', key: 'listing' }] } }));
  assert.ok(!(await homeDesign()).sections.some((x) => x.id === 'listing'));
  ok(await boss.from('site_settings').upsert({ key: 'design:home', value: home }));
  // staff: need the permission, draft only; pictures need design.media; the administrator approves
  const pub = await pageDesign('design:gallery');
  const save = (c, data) => drafts(c, { action: 'save', kind: 'site_settings', op: 'update', target_id: 'design:gallery', data });
  ok(await manage(boss, { action: 'update', user_id: ninaId, category: 'design', actions: [] }));
  await denied(save(nina, pub), 'needs the Design Studio permission');
  ok(await manage(boss, { action: 'update', user_id: ninaId, category: 'design', actions: ['design.view', 'design.edit'] }));
  await denied(nina.from('site_settings').upsert({ key: 'design:gallery', value: pub }), 'staff never write the live page design');
  const pic = copy(pub); pic.sections[2].content.src = 'assets/images/works/strata-of-becoming.jpg';
  await denied(save(nina, pic), 'changing pictures needs design.media');
  const mine = copy(pub); mine.sections[0].content.title = 'Surfaces, seen closely.';
  const rev = ok(await save(nina, mine)).revision;
  assert.equal((await pageDesign('design:gallery')).sections[0].content.title, '<b>Three</b> ways', 'a draft changes nothing live');
  ok(await drafts(nina, { action: 'submit', id: rev.id }));
  ok(await review(boss, { action: 'approve', id: rev.id }));
  assert.equal((await pageDesign('design:gallery')).sections[0].content.title, 'Surfaces, seen closely.', 'approved and published');
  ok(await manage(boss, { action: 'update', user_id: ninaId, category: 'design', actions: [] }));
  ok(await boss.from('site_settings').delete().in('key', ['design:artworks', 'design:gallery']));
});

await step('addresses: Indian PIN codes checked, map location kept only with consent and never public, PIN directory served', async () => {
  const before = ok(await alice.from('profiles').select('address').eq('id', aliceId).single()).address;
  assert.match(await msgOf(await alice.from('profiles').update({ address: { line1: '1 Road', postcode: '01234', country: 'India' } }).eq('id', aliceId)), /PIN code/);
  assert.match(await msgOf(await alice.from('profiles').update({ address: { line1: '1 Road', postcode: '7000' } }).eq('id', aliceId)), /PIN code/, 'no country means India');
  const set = async (address) => { ok(await alice.from('profiles').update({ address }).eq('id', aliceId)); return ok(await alice.from('profiles').select('address').eq('id', aliceId).single()).address; };
  let a = await set({ line1: ' 12 Park Street ', locality: 'Council House Street', city: 'Kolkata', district: 'Kolkata', state: 'West Bengal', postcode: '700 001', country: 'India', lat: 22.55, lng: 88.35, evil: '<x>' });
  assert.deepEqual(a, { line1: '12 Park Street', locality: 'Council House Street', city: 'Kolkata', district: 'Kolkata', state: 'West Bengal', postcode: '700001', country: 'India' }, 'no map location without the tick; unknown fields dropped');
  a = await set({ line1: '12 Park Street', postcode: '700001', country: 'India', lat: 22.551234567, lng: 88.352, map: true });
  assert.equal(a.lat, 22.551235); assert.equal(a.map, true, 'kept with consent');
  a = await set({ line1: '10 Downing St', postcode: 'SW1A 2AA', country: 'United Kingdom' });
  assert.equal(a.postcode, 'SW1A 2AA', 'other countries keep their own postcodes');
  // never public: other people cannot read the profile (and its map location)
  assert.equal(ok(await anon.from('profiles').select('address').eq('id', aliceId)).length, 0);
  assert.equal(ok(await sam.from('profiles').select('address').eq('id', aliceId)).length, 0);
  // the PIN directory is a static file on the site
  const { readFileSync } = await import('node:fs');
  const d = JSON.parse(readFileSync(new URL('../../assets/data/pin/700.json', import.meta.url), 'utf8')); assert.ok(d.p['700001'].length > 5); assert.equal(d.s[d.p['700001'][0][3]], 'West Bengal');
  ok(await alice.from('profiles').update({ address: before || {} }).eq('id', aliceId));
});

await step('accounts & GST: finance permissions on the server, input tax credit only after review, GSTR-2B matching, nothing sent to the portal, everything logged', async () => {
  const fin = (c, body) => c.functions.invoke('finance', { body });
  assert.ok((await boss.from('expenses').select('*')).error, 'expenses are not in the data API');
  assert.ok((await boss.from('gst_returns').select('*')).error, 'returns are not in the data API');
  assert.equal(st(await fin(anon, { action: 'settings' })), 401);
  assert.equal(st(await fin(alice, { action: 'settings' })), 403, 'customers see nothing');
  const keep = ok(await boss.from('profiles').select('permissions').eq('id', emmaId).single()).permissions;
  ok(await manage(boss, { action: 'update', user_id: emmaId, permissions: ['finance.view'] }));
  const s = ok(await fin(emma, { action: 'settings' }));
  assert.deepEqual(s.can, { view: true, manage: false, approve: false, export: false, admin: false });
  const bill = { bill_date: '2026-04-20', supplier_name: 'E2E Paints', supplier_gstin: '19AAACE1234B1Z5', invoice_no: 'P/0007', category: 'Art materials & supplies', gst_rate: '18', taxable_paise: 100000 };
  assert.equal(st(await fin(emma, { action: 'expense_save', ...bill })), 403, 'view only cannot add');
  assert.equal(st(await fin(emma, { action: 'export', what: 'purchases', from: '2026-04-01', to: '2026-04-30' })), 403, 'view only cannot export');
  ok(await manage(boss, { action: 'update', user_id: emmaId, permissions: ['finance.view', 'finance.manage'] }));
  assert.match(await msgOf(await fin(emma, { action: 'expense_save', ...bill, supplier_state: 'Delhi' })), /state code/);
  assert.match(await msgOf(await fin(emma, { action: 'expense_save', ...bill, total_paise: 200000 })), /does not match/);
  const e = ok(await fin(emma, { action: 'expense_save', ...bill })).expense;
  assert.equal(e.cgst_paise + e.sgst_paise, 18000); assert.equal(e.total_paise, 118000);
  assert.equal(e.itc_status, 'review', 'credit is never assumed from the GST on a bill');
  assert.equal(st(await fin(emma, { action: 'expense_itc', id: e.id, status: 'eligible' })), 403, 'reviewing credit needs finance.approve');
  assert.equal(st(await fin(emma, { action: 'expense_delete', id: e.id })), 403, 'only the administrator deletes');
  assert.match(await msgOf(await fin(boss, { action: 'expense_itc', id: e.id, status: 'ineligible' })), /why/);
  assert.equal(ok(await fin(boss, { action: 'expense_itc', id: e.id, status: 'eligible', note: 'checked' })).expense.itc_status, 'eligible');
  const changed = ok(await fin(emma, { action: 'expense_save', ...bill, id: e.id, taxable_paise: 120000 })).expense;
  assert.equal(changed.itc_status, 'review', 'changed amounts go back to review');
  // documents: encrypted, type checked from the bytes
  const pdf = Buffer.from('%PDF-1.4\n%%EOF\n').toString('base64');
  assert.match(await msgOf(await fin(emma, { action: 'file_add', id: e.id, file: { name: 'x.pdf', type: 'application/pdf', data: Buffer.from('<html>').toString('base64') } })), /does not match/);
  const files = ok(await fin(emma, { action: 'file_add', id: e.id, file: { name: 'bill.pdf', type: 'application/pdf', data: pdf } })).files;
  assert.equal(ok(await fin(emma, { action: 'file_get', id: e.id, path: files[0].path })).data, pdf);
  // GSTR-2B: read and matched (same supplier and number, leading zeros ignored), never sent anywhere
  const sup = ok(await fin(boss, { action: 'settings' }));
  const g2b = { data: { gstin: sup.gstin || '19ABCDE1234F1Z5', rtnprd: '042026', docdata: { b2b: [{ ctin: '19AAACE1234B1Z5', trdnm: 'E2E PAINTS', inv: [{ inum: 'P/7', dt: '20-04-2026', val: 1416, pos: '19', rev: 'N', itcavl: 'Y', items: [{ num: 1, rt: 18, txval: 1200, igst: 0, cgst: 108, sgst: 108, cess: 0 }] }] }] } } };
  if (sup.gstin) assert.match(await msgOf(await fin(emma, { action: 'portal_import', json: JSON.stringify({ data: { ...g2b.data, gstin: '27AAAAA0000A1Z5' } }) })), /not CRDC/);
  assert.match(await msgOf(await fin(emma, { action: 'portal_import', json: '{"x":1}' })), /GSTR-2B/);
  ok(await fin(emma, { action: 'portal_import', json: JSON.stringify(g2b), file_name: 'e2e.json' }));
  const list = ok(await fin(emma, { action: 'expenses', from: '2026-04-01', to: '2026-04-30' })).expenses;
  assert.equal(list.find((x) => x.id === e.id).match_status, 'matched');
  // sales come from issued documents; summary is labelled an estimate; a return is "filed" only with an ARN, by the administrator
  const g = ok(await fin(emma, { action: 'gst', period: '042026' }));
  assert.match(g.estimate, /not a filed return/);
  assert.equal(g.totals.gst.itc_review.total, 21600, 'credit under review is not counted as eligible');
  assert.equal(g.totals.gst.itc_eligible.total, 0);
  assert.equal(st(await fin(emma, { action: 'return_mark', form: 'GSTR-1', period: '042026', status: 'filed', arn: 'AA1904260012345', filed_on: '2026-05-10' })), 403);
  assert.match(await msgOf(await fin(boss, { action: 'return_mark', form: 'GSTR-1', period: '042026', status: 'filed', arn: 'ok', filed_on: '2026-05-10' })), /ARN/);
  ok(await fin(boss, { action: 'return_mark', form: 'GSTR-1', period: '042026', status: 'filed', arn: 'AA1904260012345', filed_on: '2026-05-10' }));
  assert.equal(ok(await fin(emma, { action: 'gst', period: '042026' })).returns['GSTR-1'].arn, 'AA1904260012345');
  const csv = ok(await fin(boss, { action: 'export', what: 'purchases', from: '2026-04-01', to: '2026-04-30' }));
  const text = Buffer.from(csv.data, 'base64').toString();
  assert.match(text, /E2E Paints/); assert.match(text, /Needs review/); assert.match(text, /In GSTR-2B/);
  if (sup.registered) assert.ok(ok(await fin(boss, { action: 'export', what: 'gstr1', period: '042026', check: true })).counts);
  else assert.match(await msgOf(await fin(boss, { action: 'export', what: 'gstr1', period: '042026' })), /GSTIN/);
  // income-tax records and the log
  assert.match(await msgOf(await fin(emma, { action: 'record_save', kind: 'liability', record_date: '2026-05-01', title: 'Loan' })), /amount/);
  const rec = ok(await fin(emma, { action: 'record_save', kind: 'asset', record_date: '2026-05-01', title: 'Bank balance', amount_paise: 5000000 })).record;
  assert.equal(rec.fy, '26-27');
  assert.equal(st(await fin(emma, { action: 'log' })), 403, 'the log is the administrator’s');
  const log = ok(await fin(boss, { action: 'log' })).log.map((x) => x.action);
  for (const a of ['finance.expense.add', 'finance.itc.eligible', 'finance.gstr2b.import', 'finance.file.view', 'finance.export.purchases', 'finance.return.filed']) assert.ok(log.includes(a), `logged: ${a}`);
  ok(await fin(boss, { action: 'record_delete', id: rec.id }));
  ok(await fin(boss, { action: 'expense_delete', id: e.id }));
  ok(await manage(boss, { action: 'update', user_id: emmaId, permissions: String(keep || '').split(',').filter(Boolean) }));
});

await step('security: failed sign-ins and lock-outs logged without full addresses, blocked-content reports accepted, only the administrator reads the log, API answers carry their own CSP', async () => {
  const before = (await boss.from('audit_log').select('id').eq('section', 'security')).data?.length ?? 0;
  const who = `e2e-sec-${Date.now()}@example.org`;
  const r = await anon.auth.signInWithPassword({ email: who, password: 'not-the-password' });
  assert.ok(r.error, 'wrong sign-in refused');
  const rows = ok(await boss.from('audit_log').select('action, detail, outcome').eq('section', 'security').eq('action', 'login_failed').order('id', { ascending: false }).limit(1));
  assert.equal(rows[0].detail.account, 'no account');
  assert.match(rows[0].detail.email, /^e2\*\*\*@example\.org$/, 'email kept masked');
  assert.ok(!JSON.stringify(rows[0]).includes(who), 'full address never stored');
  // the browser's report about blocked page content
  const rep = await fetch(`${BASE}/functions/v1/csp-report`, { method: 'POST', headers: { 'content-type': 'application/csp-report' },
    body: JSON.stringify({ 'csp-report': { 'document-uri': 'https://x/pages/about/about.html?t=SECRET', 'effective-directive': 'script-src-elem', 'blocked-uri': `https://e2e-${Date.now()}.example/x.js?k=SECRET` } }) });
  assert.equal(rep.status, 204);
  const csp = ok(await boss.from('audit_log').select('detail').eq('section', 'security').eq('action', 'csp').order('id', { ascending: false }).limit(1));
  assert.equal(csp[0].detail.page, '/pages/about/about.html');
  assert.ok(!JSON.stringify(csp[0]).includes('SECRET'), 'query strings are not kept');
  const after = ok(await boss.from('audit_log').select('id').eq('section', 'security')).length;
  assert.ok(after >= before + 2);
  assert.deepEqual(ok(await alice.from('audit_log').select('id').eq('section', 'security')), [], 'a visitor cannot read the security log');
  const res = await fetch(`${BASE}/rest/v1/services?select=id&limit=1`, { headers: { apikey: 'x' } });
  assert.equal(res.headers.get('content-security-policy'), "default-src 'none'; frame-ancestors 'none'");
});

await step('Design Studio pages: every public page has a design, created pages (admin only) can be renamed, published, duplicated, deleted and restored, drafts stay hidden', async () => {
  const fs = await import('node:fs'); const path = await import('node:path');
  const root = path.resolve(path.dirname(new URL(import.meta.url).pathname), '../..');
  // every page folder is in the Design Studio's page list (js/sitepages.js) and on the server (Design::SITE_PAGES)
  const list = fs.readFileSync(`${root}/js/sitepages.js`, 'utf8');
  const php = fs.readFileSync(`${root}/api/lib/Design.php`, 'utf8');
  const ids = [...list.matchAll(/^\s*\['([a-z0-9-]+)', '([a-z0-9-]+)\.html'/gm)].map((m) => [m[1], m[2]]);
  for (const dir of fs.readdirSync(`${root}/pages`)) {
    if (['artwork-details', 'page'].includes(dir)) continue;
    const hit = ids.find(([, file]) => file === dir);
    assert.ok(hit, `pages/${dir} is in js/sitepages.js`);
    if (!['artworks', 'gallery', 'studio'].includes(hit[0])) assert.ok(php.includes(`'${hit[0]}'`), `${hit[0]} is in Design::SITE_PAGES`);
  }
  const pg = (c, body) => c.functions.invoke('pages', { body });
  const pageDesign = async (k) => (await anon.from('site_settings').select('value').eq('key', k).maybeSingle()).data?.value;
  // a built-in page's design: heading + content (never hidden, never rewritten)
  ok(await boss.from('site_settings').upsert({ key: 'design:about', value: { sections: [{ id: 'listing', type: 'builtin', key: 'listing', hidden: true, content: { title: 'x' }, style: { pad_top: 3 } }, { id: 'hero', type: 'builtin', key: 'hero', content: { title: 'About' } }, { id: 'opening', type: 'builtin', key: 'opening' }] } }));
  const about = await pageDesign('design:about');
  assert.deepEqual(about.sections.map((x) => [x.id, x.hidden]), [['listing', false], ['hero', false]], 'content kept visible, homepage sections dropped');
  assert.deepEqual(about.sections[0].content, [], 'content not rewritten');
  await denied(pg(alice, { action: 'create', title: 'Mine' }), 'a visitor cannot create pages');
  await denied(pg(alice, { action: 'list' }), 'a visitor cannot list pages');
  const made = ok(await pg(boss, { action: 'create', title: 'Open Studio Day', description: 'Doors open.' })).page;
  assert.equal(made.slug, 'open-studio-day'); assert.equal(made.status, 'draft');
  assert.equal(ok(await pg(boss, { action: 'create', title: 'About' })).page.slug, 'about-2', 'built-in page names stay free');
  await denied(pg(anon, { action: 'get', slug: made.slug }), 'a draft page is not shown to visitors');
  await denied(pg(anon, { action: 'get', slug: made.slug, preview: true }), 'not even with the preview flag');
  ok(await pg(boss, { action: 'get', slug: made.slug, preview: true }));
  ok(await boss.from('site_settings').upsert({ key: `design:page:${made.slug}`, value: { sections: [{ id: 'hero', type: 'builtin', key: 'hero' }, { id: 'listing', type: 'builtin', key: 'listing' }, { id: 'txt', type: 'text', content: { title: 'Welcome' } }] } }));
  assert.deepEqual((await pageDesign(`design:page:${made.slug}`)).sections.map((x) => x.id), ['hero', 'txt'], 'a created page has only a heading of its own');
  const pubd = ok(await pg(boss, { action: 'update', id: made.id, status: 'published', title: 'Open Studio' })).page;
  assert.equal(pubd.slug, made.slug, 'renaming keeps the address');
  assert.equal(ok(await pg(anon, { action: 'get', slug: made.slug })).page.title, 'Open Studio');
  const dup = ok(await pg(boss, { action: 'duplicate', from: 'about', title: 'About again' })).page;
  assert.deepEqual((await pageDesign(`design:page:${dup.slug}`)).sections.map((x) => x.id), ['hero'], 'a copy of a built-in page keeps its heading, not its records');
  const dup2 = ok(await pg(boss, { action: 'duplicate', from: `page:${made.slug}`, title: 'Open Studio 2' })).page;
  assert.deepEqual((await pageDesign(`design:page:${dup2.slug}`)).sections.map((x) => x.id), ['hero', 'txt']);
  assert.equal(dup2.description, 'Doors open.');
  await denied(pg(alice, { action: 'delete', id: made.id }), 'a visitor cannot delete pages');
  const menu = ok(await boss.functions.invoke('structure', { body: { action: 'save', row: { title: 'Open studio', kind: 'page', href: `page.html?p=${made.slug}`, status: 'draft' } } })).row;
  await denied(pg(boss, { action: 'delete', id: made.id }), 'not deleted while a menu entry opens it');
  ok(await boss.functions.invoke('structure', { body: { action: 'delete', id: menu.id } }));
  ok(await pg(boss, { action: 'delete', id: made.id }));
  await denied(pg(anon, { action: 'get', slug: made.slug }), 'a deleted page is not found');
  const l = ok(await pg(boss, { action: 'list' }));
  assert.ok(l.deleted.some((x) => x.id === made.id) && !l.pages.some((x) => x.id === made.id));
  assert.equal(ok(await pg(boss, { action: 'restore', id: made.id })).page.status, 'draft', 'restored as a draft');
  const log = ok(await boss.from('audit_log').select('action').eq('section', 'design')).map((x) => x.action);
  for (const a of ['page.create', 'page.publish', 'page.duplicate', 'page.delete', 'page.restore']) assert.ok(log.includes(a), `logged: ${a}`);
  ok(await boss.from('site_settings').delete().in('key', ['design:about', `design:page:${made.slug}`, `design:page:${dup.slug}`, `design:page:${dup2.slug}`]));
});

await step('Design Studio element tools: lock, overlap and layer kept as plain values; free-layout elements can be locked', async () => {
  const value = { sections: [{ id: 'hero', type: 'builtin', key: 'hero' }, { id: 'listing', type: 'builtin', key: 'listing' },
    { id: 'free', type: 'canvas', content: { elements: [{ id: 'e1', type: 'text', text: 'Hi', locked: true, box: { d: { x: 1, y: 1, w: 20, h: 10 } } }, { id: 'e2', type: 'text', text: 'Yo', locked: 'no', box: { d: { x: 1, y: 1, w: 20, h: 10 } } }] } }],
    edits: [{ sec: 'hero', sel: 'div.wrap > h1', s: { lock: true, overlap: true, z: 5000, dx: 10 }, m: { z: 3, lock: true } }, { sec: 'hero', sel: 'div.wrap > p', s: { overlap: 'yes', z: -4 } }] };
  ok(await boss.from('site_settings').upsert({ key: 'design:contact', value }));
  const d = ok(await anon.from('site_settings').select('value').eq('key', 'design:contact').single()).value;
  assert.deepEqual(d.edits[0].s, { dx: 10, lock: true, overlap: true, z: 999 }, 'lock, overlap and a layer within 0-999');
  assert.equal(d.edits[0].m, undefined, 'lock, overlap and layer belong to every screen');
  assert.deepEqual(d.edits[1].s, { z: 0 }, 'odd values dropped or clamped');
  const els = d.sections.find((x) => x.id === 'free').content.elements;
  assert.equal(els[0].locked, true); assert.equal(els[1].locked, undefined);
  ok(await boss.from('site_settings').delete().eq('key', 'design:contact'));
});

await step('Design Studio screens: own settings for tablets, phones and added width ranges; sizes that follow the screen; the design assistant leaves them alone', async () => {
  const key = 'design:contact'; const read = async () => ok(await anon.from('site_settings').select('value').eq('key', key).single()).value;
  const put = async (value) => { ok(await boss.from('site_settings').upsert({ key, value })); return read(); };
  const secs = [{ id: 'hero', type: 'builtin', key: 'hero' }, { id: 'listing', type: 'builtin', key: 'listing' }];
  const d = await put({ v: 2, screens: [{ id: 'xtv', name: 'Gallery TV', from: 1800, to: 2200 }, { id: 'xtall', name: 'Over two devices', from: 900, to: 1500 }, { id: 'xtv', from: 1 }, { id: '}body{', from: 5 }, { id: 'xbig', name: 'Wall', from: 2400 }, { id: 'xback', from: 600, to: 300 }],
    sections: [{ ...secs[0], style: { pad_top: 4, pad_top_t: 3, pad_top_m: 99, min_height_t: 60, align_m: 'center', align_t: 'evil', hide_tablet: true, hide_computer: true, box: { fluid: true, pl: 40 }, box_t: { pl: 30, fluid: true, z: 4 }, box_m: { pl: 9999, lay: 'grid', cols: 2 },
      x: { xtv: { pad_top: 9, align: 'right', hide: false, box: { pl: 80, overlap: true }, evil: 1 }, xnone: { pad_top: 1 } }, bg: { layers: [{ type: 'color', color: '#112233', off_m: true, off_t: 'x' }] } } }, secs[1]],
    items: [{ id: 'iaaaa1', type: 'gallery', sec: 'listing', cols: 4, cols_t: 3, cols_m: 99, slides: [] }],
    edits: [{ sec: 'hero', sel: 'div.wrap > h1', one: true, s: { fluid: true, size: 80, hide: true }, t: { size: 50, hide: false, color: '#112233', lock: true }, m: { size: 34, italic: false, lay: 'grid', cols: 1 }, x: { xtv: { size: 999, dx: 12, fluid: true }, xnone: { size: 9 }, xbig: { evil: 1 } } }] });
  assert.deepEqual(d.screens, [{ id: 'xtv', name: 'Gallery TV', from: 1800, to: 2200 }, { id: 'xtall', name: 'Over two devices', from: 900, to: 1024 }, { id: 'xbig', name: 'Wall', from: 2400 }], 'a range stays within one device; odd ones are dropped');
  const sized = await put({ ...d, edits: [{ sec: 'hero', sel: 'div.wrap > h1', one: true, s: { w: 300, kb: -283.592, kr: 'x' }, m: { w: 200, kb: -90000 } }] }); assert.deepEqual([sized.edits[0].s, sized.edits[0].m], [{ w: 300, kb: -283.59 }, { w: 200, kb: -4000 }], 'the space a resized element leaves');
  const under = (bg) => put({ ...d, sections: d.sections.map((x, i) => (i ? x : { ...x, style: { ...x.style, bg } })) }).then((v) => v.sections[0].style?.bg);
  assert.deepEqual(await under({ image: 'assets/images/works/ruin.jpg', opacity: 40, pic_on: false, through: true, mix: 'screen' }), { image: 'assets/images/works/ruin.jpg', opacity: 40, pic_on: false, through: true, mix: 'screen' }, 'the main picture under a slideshow keeps its switches');
  assert.deepEqual(await under({ image: 'assets/images/works/ruin.jpg', through: 'yes', pic_on: 1, mix: 'difference' }), { image: 'assets/images/works/ruin.jpg' }, 'only real switches and known mixes');
  const surface = (style) => put({ ...d, sections: d.sections.map((x, i) => (i ? x : { ...x, style })) }).then((v) => v.sections[0].style);
  assert.deepEqual(await surface({ surface: 'own', surf: { src: 'assets/images/works/ruin.jpg', size: 180, opacity: 160, text: 'light', fit: 'x', evil: 1 } }), { surface: 'own', surf: { src: 'assets/images/works/ruin.jpg', size: 180, opacity: 100, text: 'light' } }, 'an uploaded texture as the surface');
  assert.deepEqual(await surface({ surface: 'blank', surf: { src: 'javascript:alert(1)', texture: 'nope', color: 'red;' } }), { surface: 'blank' }, 'blank surface; bad texture values dropped');
  const e = d.edits[0];
  assert.deepEqual(e.s, { fluid: true, size: 80, hide: true }); assert.deepEqual(e.t, { size: 50, hide: false, color: '#112233' }, 'shown on tablets though hidden on computers; the lock is shared');
  assert.deepEqual(e.m, { size: 34, italic: false, lay: 'grid', cols: 1 }); assert.deepEqual(e.x, { xtv: { size: 240, dx: 12 } }, 'only ranges the design has');
  const st = d.sections[0].style;
  assert.deepEqual([st.pad_top, st.pad_top_t, st.pad_top_m, st.min_height_t, st.align_m, st.align_t, st.hide_tablet, st.hide_computer], [4, 3, 20, 60, 'center', undefined, true, true]);
  assert.deepEqual([st.box, st.box_t, st.box_m], [{ fluid: true, pl: 40 }, { pl: 30 }, { pl: 500, lay: 'grid', cols: 2 }]); assert.deepEqual(st.x, { xtv: { pad_top: 9, align: 'right', hide: false, box: { pl: 80 } } });
  assert.equal(st.bg.layers[0].off_m, true); assert.equal(st.bg.layers[0].off_t, undefined); assert.deepEqual([d.items[0].cols_t, d.items[0].cols_m], [3, 6]);
  assert.deepEqual(await put(d), d, 'saving again changes nothing');
  ok(await boss.from('site_settings').delete().eq('key', key));
});

await step('Design Studio blocks: added content, background layers and box settings are plain checked values; embeds from four sites only; locks and media permission cover them; older designs keep their choices', async () => {
  const key = 'design:contact'; const read = async () => ok(await anon.from('site_settings').select('value').eq('key', key).single()).value;
  const put = async (value) => { ok(await boss.from('site_settings').upsert({ key, value })); return read(); };
  const secs = [{ id: 'hero', type: 'builtin', key: 'hero' }, { id: 'listing', type: 'builtin', key: 'listing' }];
  const d = await put({ v: 2, sections: [{ ...secs[0], style: {
    box: { mt: 9999, pl: 40, bw: 3, border: '#112233', shadow: { x: 4, blur: 9999, color: 'red;}', inset: true, evil: 1 }, lay: 'table', overlap: true, z: 4, wp: 50, hide: true },
    bg: { layers: [{ type: 'color', color: '#112233', opacity: 400, blend: 'multiply' }, { type: 'texture', texture: 'nope', scale: 1 }, { type: 'html', code: '<b>' }, { type: 'video', src: 'javascript:alert(1)' },
      ...Array.from({ length: 9 }, () => ({ type: 'gradient', from: '#000000', to: '#ffffff', kind: 'radial' }))] } } }, secs[1]],
  items: [
    { id: 'iaaaa1', type: 'heading', sec: 'hero', in: 'div.wrap', text: '<b>Hi</b>', level: 'h1', at: 'start' },
    { id: 'iaaaa1', type: 'text', sec: 'hero', text: 'same name twice' },
    { id: 'iaaaa2', type: 'button', sec: 'listing', label: 'Go', href: 'javascript:alert(1)', style: 'evil', new_tab: true },
    { id: 'iaaaa3', type: 'embed', sec: 'listing', src: 'https://evil.example/embed' }, { id: 'iaaaa4', type: 'embed', sec: 'listing', src: 'https://www.youtube.com/watch?v=dQw4w9WgXcQ' },
    { id: 'iaaaa5', type: 'embed', sec: 'listing', src: 'https://www.youtube.com.evil.example/embed/dQw4w9WgXcQ' },
    { id: 'iaaaa6', type: 'html', sec: 'hero', text: '<script>' }, { id: 'iaaaa7', type: 'box', sec: 'nowhere' }, { id: 'iaaaa8', type: 'box', sec: 'hero', in: 'div{}body' },
    { id: 'iaaab1', type: 'image', sec: 'listing', src: 'assets/images/works/ruin.jpg', pos: '12.5% 80.25%', zoom: 9000 },
    { id: 'iaaaa9', type: 'gallery', sec: 'listing', cols: 99, slides: [{ src: 'assets/images/works/ruin.jpg', alt: 'Ruin', pos: '33.33% 7%', zoom: 145.5, fit: 'contain', evil: 1 }, { src: 'javascript:1' }], free: { x: 900, y: 5 } },
  ],
  edits: [{ sec: 'hero', sel: 'ds-item.it-iaaaa1', s: { pt: 20, lay: 'grid', cols: 40, hc: '#abcdef', self: 'center', bs: 'wavy' }, bg: { layers: [{ type: 'color', color: '#112233' }] }, m: { pt: 5, dy: 3 } }] });
  const st0 = d.sections[0].style;
  assert.deepEqual(st0.box, { mt: 500, pl: 40, bw: 3, border: '#112233', shadow: { x: 4, blur: 300, inset: true }, overlap: true, z: 4 }, 'a section: only its own box settings, within limits');
  assert.equal(st0.bg.layers.length <= 8, true); assert.deepEqual(st0.bg.layers[0], { type: 'color', color: '#112233', opacity: 100, blend: 'multiply' });
  assert.equal(st0.bg.layers[1].texture, 'grain'); assert.ok(!st0.bg.layers.some((l) => l.type === 'html')); assert.equal(st0.bg.layers.find((l) => l.type === 'video').src, undefined);
  assert.deepEqual(d.items.map((x) => x.id), ['iaaaa1', 'iaaaa2', 'iaaaa3', 'iaaaa4', 'iaaaa5', 'iaaab1', 'iaaaa9'], 'unknown kinds, places and repeated names are dropped');
  const item = (id) => d.items.find((x) => x.id === id);
  assert.deepEqual(item('iaaaa1'), { id: 'iaaaa1', type: 'heading', sec: 'hero', in: 'div.wrap', at: 'start', text: '<b>Hi</b>', level: 'h2' }, 'wording is kept as plain text (the page writes it as text)');
  assert.deepEqual([item('iaaaa2').href, item('iaaaa2').new_tab, item('iaaaa2').style], [undefined, undefined, 'solid'], 'no script links');
  assert.deepEqual([item('iaaaa3').src, item('iaaaa5').src], [undefined, undefined], 'other websites cannot be embedded'); assert.match(item('iaaaa4').src, /youtube/);
  assert.equal(item('iaaaa9').cols, 6); assert.equal(item('iaaaa9').slides.length, 1); assert.equal(item('iaaaa9').free.x, 150);
  assert.deepEqual(item('iaaaa9').slides[0], { src: 'assets/images/works/ruin.jpg', alt: 'Ruin', pos: '33.33% 7%', zoom: 145.5, fit: 'contain' }, 'each picture keeps its own place and size'); assert.deepEqual([item('iaaab1').pos, item('iaaab1').zoom], ['12.5% 80.25%', 600]);
  const [p1] = (await put({ ...d, edits: [{ sec: 'hero', sel: 'div.wrap > img', s: { ppos: '10% 20.5%', pzoom: 2000, pfit: 'contain' }, m: { ppos: '10%;} body{', pzoom: 100, pfit: 'evil' } }], sections: [{ ...d.sections[0], style: { bg: { image: 'assets/images/works/ruin.jpg', pos: '1.234% 5%', zoom: 100, layers: [{ type: 'slideshow', slides: [{ src: 'assets/images/works/ruin.jpg', pos: '101% 0%', zoom: 'x', fit: 'fill' }] }] } } }, d.sections[1]] })).edits;
  assert.deepEqual([p1.s, p1.m], [{ ppos: '10% 20.5%', pzoom: 600, pfit: 'contain' }, { pzoom: 100 }], 'a picture inside its frame: only positions and sizes');
  const bg1 = (await boss.from('site_settings').select('value').eq('key', key).single()).data.value.sections[0].style.bg; assert.deepEqual([bg1.pos, bg1.zoom, bg1.layers[0].slides], [undefined, undefined, [{ src: 'assets/images/works/ruin.jpg' }]]); await put(d);
  assert.deepEqual(d.edits[0].s, { pt: 20, lay: 'grid', cols: 12, hc: '#abcdef', self: 'center' }); assert.equal(d.edits[0].bg.layers.length, 1); assert.deepEqual(d.edits[0].m, { pt: 5, dy: 3 });
  const showOf = async (l) => { const show = { type: 'slideshow', slides: [{ src: 'assets/images/works/ruin.jpg' }], ...l }; const x = await put({ ...d, items: [{ id: 'iaaac1', sec: 'hero', ...show }], sections: [{ ...d.sections[0], style: { bg: { layers: [show] } } }] }); return [x.items[0], x.sections[0].style.bg.layers[0]].map((v) => [v.transition, v.change]); };
  assert.deepEqual(await showOf({ transition: 'circle', change: 2.5 }), [['circle', 2.5], ['circle', 2.5]], 'how the pictures change, and in how many seconds');
  assert.deepEqual(await showOf({ transition: 'spin', change: 99 }), [['fade', 10], ['fade', 10]]); assert.deepEqual(await showOf({ transition: 'none', change: 'x' }), [['none', undefined], ['none', undefined]]);
  assert.deepEqual(await put(d), d, 'saving again changes nothing');
  // staff: a new picture in an added item or a layer needs design.media; a locked section keeps what was added to it
  ok(await manage(boss, { action: 'update', user_id: ninaId, category: 'design', actions: ['design.view', 'design.edit'] }));
  const locked = await put({ ...d, sections: [{ ...d.sections[0], locked: true }, d.sections[1]] });
  const save = (data) => drafts(nina, { action: 'save', kind: 'site_settings', op: 'update', target_id: key, data });
  const words = copy(locked); words.items.find((x) => x.id === 'iaaaa2').label = 'Visit us'; ok(await save(words));
  const pic = copy(locked); pic.items.find((x) => x.id === 'iaaaa9').slides.push({ src: 'assets/images/works/strata-of-becoming.jpg' }); await denied(save(pic), 'a picture in added content needs design.media');
  const lay = copy(locked); lay.edits.push({ sec: 'listing', sel: 'section', s: {}, bg: { layers: [{ type: 'image', src: 'assets/images/works/strata-of-becoming.jpg' }] } }); await denied(save(lay), 'a picture in a background layer needs design.media');
  const inLocked = copy(locked); inLocked.items.find((x) => x.id === 'iaaaa1').text = 'Changed'; await denied(save(inLocked), 'content added to a locked section is locked too');
  ok(await manage(boss, { action: 'update', user_id: ninaId, category: 'design', actions: [] }));
  // a design saved before: the background was counted among the section's <div>s
  const old = await put({ v: 1, sections: [{ ...secs[0], style: { bg: { overlay: '#00000080' } } }, secs[1]],
    edits: [{ sec: 'hero', sel: 'div.wrap:nth-of-type(2) > h1', s: { size: 40 } }, { sec: 'listing', sel: 'div.wrap:nth-of-type(2)', s: { radius: 4 } }] });
  assert.equal(old.v, 2); assert.deepEqual(old.edits.map((e) => e.sel), ['div.wrap:nth-of-type(1) > h1', 'div.wrap:nth-of-type(2)']);
  ok(await boss.from('site_settings').delete().eq('key', key));
});

await step('Design Studio drafts: private to each person, never visible to visitors, two devices cannot overwrite each other unseen, cleaned like a published design', async () => {
  const studio = (c, body) => c.functions.invoke('studio', { body }); const key = 'design:contact';
  const design = (size) => ({ v: 2, sections: [{ id: 'hero', type: 'builtin', key: 'hero' }, { id: 'listing', type: 'builtin', key: 'listing' }], edits: [{ sec: 'hero', sel: 'div.wrap > h1', one: true, s: { size, evil: 'x' } }] });
  await denied(studio(anon, { action: 'draft_get', page: 'contact' }), 'signed out'); await denied(studio(alice, { action: 'draft_get', page: 'contact' }), 'a visitor account');
  ok(await manage(boss, { action: 'update', user_id: ninaId, category: 'design', actions: ['design.view'] }));
  assert.equal(ok(await studio(nina, { action: 'draft_get', page: 'contact' })).draft, null); await denied(studio(nina, { action: 'draft_save', page: 'contact', data: design(40), version: null }), 'viewing is not editing');
  ok(await manage(boss, { action: 'update', user_id: ninaId, category: 'design', actions: ['design.view', 'design.edit'] }));
  await denied(studio(boss, { action: 'draft_get', page: 'no-such-page' })); await denied(studio(boss, { action: 'draft_save', page: 'contact', version: null }), 'nothing to save');
  const before = ok(await studio(boss, { action: 'draft_get', page: 'contact' }));
  const one = ok(await studio(boss, { action: 'draft_save', page: 'contact', data: design(40), version: null, base_hash: before.live_hash })); assert.deepEqual([one.version, one.stale], [1, false]);
  assert.equal((await anon.from('site_settings').select('value').eq('key', key).maybeSingle()).data, null, 'the website has not changed');
  for (const t of ['design_drafts', 'design_templates', 'design_saved', 'design_marks']) for (const c of [anon, alice, nina]) { const r = await c.from(t).select('*'); assert.ok(r.error || r.data.length === 0, `${t} is not readable from outside`); }
  const got = ok(await studio(boss, { action: 'draft_get', page: 'contact' })).draft; assert.deepEqual(got.data.edits[0].s, { size: 40 }, 'checked values only');
  assert.equal(ok(await studio(nina, { action: 'draft_get', page: 'contact' })).draft, null, 'nobody sees the draft of another person');
  assert.equal(ok(await studio(nina, { action: 'draft_save', page: 'contact', data: design(20), version: null })).version, 1);
  // a second device
  assert.equal(ok(await studio(boss, { action: 'draft_save', page: 'contact', data: design(41), version: 1 })).version, 2);
  const late = ok(await studio(boss, { action: 'draft_save', page: 'contact', data: design(42), version: 1 })); assert.equal(late.conflict, true); assert.equal(late.draft.data.edits[0].s.size, 41, 'nothing is overwritten');
  assert.equal(ok(await studio(boss, { action: 'draft_save', page: 'contact', data: design(43), version: null })).conflict, true);
  assert.equal(ok(await studio(boss, { action: 'draft_save', page: 'contact', data: design(42), version: 1, force: true })).version, 3, 'unless the person chooses to');
  assert.deepEqual(ok(await studio(boss, { action: 'draft_list' })).drafts.map((x) => x.design), ['contact']);
  // published in the meantime
  ok(await boss.from('site_settings').upsert({ key, value: design(60) })); assert.equal(ok(await studio(boss, { action: 'draft_get', page: 'contact' })).draft.stale, true);
  assert.equal(ok(await studio(boss, { action: 'draft_get', page: 'contact' })).draft.data.edits[0].s.size, 42, 'publishing never touches a draft');
  ok(await studio(boss, { action: 'draft_drop', page: 'contact' })); assert.equal(ok(await studio(boss, { action: 'draft_get', page: 'contact' })).draft, null);
  assert.equal(ok(await studio(boss, { action: 'draft_save', page: 'contact', data: design(44), version: 3 })).conflict, true, 'thrown away elsewhere: asked first');
  assert.equal(ok(await studio(nina, { action: 'draft_get', page: 'contact' })).draft.data.edits[0].s.size, 20, 'the other person keeps theirs');
  ok(await studio(nina, { action: 'draft_drop', page: 'contact' })); ok(await boss.from('site_settings').delete().eq('key', key));
});

await step('Design Studio templates: blocks and sections kept for any page, plain checked values, changed only by their maker or the administrator, restored after deleting', async () => {
  const studio = (c, body) => c.functions.invoke('studio', { body });
  const block = { v: 2, sections: [{ id: 't1', type: 'text' }], items: [{ id: 'ibox01', type: 'box', sec: 't1' }, { id: 'ihead1', type: 'heading', sec: 't1', in: 'ds-item.it-ibox01', text: 'Visit <b>us</b>' }, { id: 'ibtn01', type: 'button', sec: 't1', in: 'ds-item.it-ibox01', label: 'Go', href: 'javascript:alert(1)' }],
    edits: [{ sec: 't1', sel: 'ds-item.it-ibox01', one: true, s: { bg: '#112233', pt: 9999 }, bg: { layers: [{ type: 'color', color: '#445566' }] } }] };
  await denied(studio(alice, { action: 'templates' })); await denied(studio(nina, { action: 'template_save', name: ' ', kind: 'block', data: block }), 'a name'); await denied(studio(nina, { action: 'template_save', name: 'X', kind: 'page', data: block }));
  await denied(studio(nina, { action: 'template_save', name: 'X', kind: 'block', data: { ...block, items: [] } }), 'nothing in it');
  await denied(studio(nina, { action: 'template_save', name: 'X', kind: 'section', data: { v: 2, sections: [{ id: 'hero', type: 'builtin', key: 'hero' }] } }), 'a page’s own section is not a template');
  const t = ok(await studio(nina, { action: 'template_save', name: '  Visit   us ', kind: 'block', data: block })).template; assert.deepEqual([t.name, t.kind, t.types], ['Visit us', 'block', ['box', 'heading', 'button']]);
  const full = ok(await studio(boss, { action: 'template_get', id: t.id })).template; assert.equal(full.data.items[2].href, undefined, 'no script links'); assert.equal(full.data.items[1].in, 'ds-item.it-ibox01'); assert.ok(full.data.edits[0].s.pt <= 500); assert.equal(full.data.edits[0].bg.layers.length, 1);
  const b = ok(await studio(boss, { action: 'template_save', name: 'Band', kind: 'section', data: { v: 2, sections: [{ id: 'text-abc', type: 'text', content: { title: 'Hello' }, locked: true }], items: [], edits: [] } })).template; assert.equal(b.section, 'text'); assert.equal(ok(await studio(boss, { action: 'template_get', id: b.id })).template.data.sections[0].locked, false);
  assert.deepEqual(ok(await studio(nina, { action: 'templates' })).templates.map((x) => [x.name, x.may_change]), [['Band', false], ['Visit us', true]]);
  for (const action of ['template_rename', 'template_delete', 'template_restore']) await denied(studio(nina, { action, id: b.id, name: 'Mine' }), `${action} of someone else's`);
  assert.equal(ok(await studio(nina, { action: 'template_rename', id: t.id, name: 'Visit CRDC' })).template.name, 'Visit CRDC');
  ok(await studio(boss, { action: 'template_delete', id: t.id })); await denied(studio(nina, { action: 'template_get', id: t.id }));
  const after = ok(await studio(nina, { action: 'templates' })); assert.deepEqual([after.templates.length, after.deleted.map((x) => x.name)], [1, ['Visit CRDC']]);
  ok(await studio(nina, { action: 'template_restore', id: t.id })); assert.equal(ok(await studio(nina, { action: 'templates' })).templates.length, 2);
  for (const id of [t.id, b.id]) ok(await studio(boss, { action: 'template_delete', id }));
  ok(await manage(boss, { action: 'update', user_id: ninaId, category: 'design', actions: [] })); await denied(studio(nina, { action: 'templates' }), 'permission taken away');
});

await step('Saved Designs: drafts, templates and published versions in one library; opened exactly as saved, applied to one page only, nothing overwritten or lost', async () => {
  const lib = (c, action, body = {}) => c.functions.invoke('studio', { body: { action, ...body } }); const run = async (c, a, b) => ok(await lib(c, a, b)); const key = 'design:contact';
  const design = (size, more = {}) => ({ v: 2, theme: { colors: { bg: '#112233' } }, sections: [{ id: 'hero', type: 'builtin', key: 'hero', content: { title: `Title ${size}`, size: 'tall' }, style: { min_height: 50 } }, { id: 'text-aaa', type: 'text', content: { title: 'Mine' }, style: { colors: { bg: '#445566' } } }, { id: 'listing', type: 'builtin', key: 'listing', style: { pad_top: 3 } }],
    items: [{ id: 'iaaaa1', type: 'heading', sec: 'text-aaa', text: 'Added' }, { id: 'iaaaa2', type: 'heading', sec: 'listing', text: 'Among the records' }], edits: [{ sec: 'hero', sel: 'div.wrap > h1', one: true, text: 'Words', s: { size } }, { sec: 'text-aaa', sel: 'ds-item.it-iaaaa1', one: true, s: { size: 33 } }], ...more });
  const live = async (k) => (await anon.from('site_settings').select('value').eq('key', k).maybeSingle()).data?.value ?? null;
  await denied(lib(anon, 'library'), 'signed out'); await denied(lib(alice, 'library'), 'a visitor account'); await denied(lib(nina, 'library'), 'staff without the permission');
  ok(await manage(boss, { action: 'update', user_id: ninaId, category: 'design', actions: ['design.view'] }));
  ok(await boss.from('site_settings').upsert({ key, value: design(40) })); ok(await boss.from('site_settings').upsert({ key, value: design(41) }));
  const seen = (await run(nina, 'library')).designs.filter((d) => d.page === 'contact' && d.type === 'published'); assert.deepEqual(seen.slice(0, 2).map((d) => [d.type, d.status, d.may_change]), [['published', 'live', false], ['published', 'earlier', false]]);
  await denied(lib(nina, 'library_save', { name: 'X', kind: 'draft', page: 'contact', data: design(1) }), 'viewing is not editing'); await denied(lib(nina, 'library_copy', { ref: seen[0].ref, kind: 'draft', name: 'X' }));
  ok(await manage(boss, { action: 'update', user_id: ninaId, category: 'design', actions: ['design.view', 'design.edit'] }));
  // a draft of one's own
  await denied(lib(nina, 'library_save', { name: '  ', kind: 'draft', page: 'contact', data: design(1) }), 'a name'); await denied(lib(nina, 'library_save', { name: 'X', kind: 'page', page: 'contact', data: design(1) })); await denied(lib(nina, 'library_save', { name: 'X', kind: 'draft', page: 'nowhere', data: design(1) }));
  const d1 = (await run(nina, 'library_save', { name: '  Spring   look ', kind: 'draft', page: 'contact', data: { ...design(50), evil: 'x' } })).design; assert.deepEqual([d1.name, d1.type, d1.page, d1.version], ['Spring look', 'draft', 'contact', 1]);
  const got = (await run(nina, 'library_get', { ref: d1.ref })).design; assert.equal(got.data.evil, undefined); assert.equal(got.data.edits[0].s.size, 50); assert.equal(got.data.items.length, 2);
  assert.ok(!(await run(boss, 'library')).designs.some((d) => d.ref === d1.ref), 'a draft is its maker’s'); for (const a of ['library_get', 'library_delete', 'library_rename', 'library_copy', 'library_apply']) await denied(lib(boss, a, { ref: d1.ref, name: 'X', kind: 'draft', page: 'contact', how: 'draft' }), a);
  const v2 = (await run(nina, 'library_save', { id: d1.ref.slice(6), version: 1, data: design(51) })).design; assert.equal(v2.version, 2);
  const late = await run(nina, 'library_save', { id: d1.ref.slice(6), version: 1, data: design(52) }); assert.equal(late.conflict, true); assert.equal(late.design.data.edits[0].s.size, 51, 'nothing is overwritten unseen');
  // a template: used by everybody, changed by its maker or the administrator
  const t = (await run(boss, 'library_copy', { ref: seen[1].ref, kind: 'template', name: 'House style' })).design; assert.equal(t.type, 'template'); assert.deepEqual((await run(nina, 'library_get', { ref: t.ref })).design.data, (await run(nina, 'library_get', { ref: seen[1].ref })).design.data, 'exactly as it was published');
  await denied(lib(nina, 'library_save', { id: t.ref.slice(6), version: 1, data: design(1) }), 'somebody else’s template'); await denied(lib(nina, 'library_delete', { ref: t.ref })); assert.equal((await run(nina, 'library')).designs.find((d) => d.ref === t.ref).may_change, false);
  // another page: its own words and records stay, the look and the added sections come
  const about = { v: 2, sections: [{ id: 'hero', type: 'builtin', key: 'hero', content: { title: 'About us' } }, { id: 'listing', type: 'builtin', key: 'listing', locked: true }, { id: 'text-old', type: 'text', content: { title: 'Old' } }], items: [{ id: 'iold01', type: 'heading', sec: 'text-old', text: 'Old' }, { id: 'iown01', type: 'heading', sec: 'listing', text: 'Own' }], edits: [{ sec: 'hero', sel: 'div.wrap > h1', one: true, s: { size: 9 } }] };
  ok(await boss.from('site_settings').upsert({ key: 'design:about', value: about })); const aboutLive = await live('design:about');
  const fit = (await run(nina, 'library_get', { ref: t.ref, page: 'about' })).design; const f = fit.data;
  assert.deepEqual(f.sections.map((s) => s.id), ['hero', 'text-aaa', 'listing']); assert.deepEqual([f.sections[0].content.title, f.sections[0].content.size, f.sections[0].style.min_height], ['About us', 'tall', 50]); assert.equal(f.sections[2].locked, true); assert.equal(f.sections[2].style.pad_top, 3);
  assert.deepEqual(f.items.map((x) => x.id), ['iaaaa1', 'iown01']); assert.deepEqual(f.edits.map((e) => [e.sec, e.s.size, e.text]), [['hero', 40, undefined], ['text-aaa', 33, undefined]]); assert.equal(f.theme.colors.bg, '#112233'); assert.equal(fit.left_out, 1);
  const home = (await run(boss, 'library_get', { ref: t.ref, page: 'home' })).design.data; assert.equal(home.sections.filter((s) => s.type === 'builtin').length, 18, 'every section of the homepage is still there'); assert.ok(home.sections.some((s) => s.id === 'text-aaa'));
  // as a draft: a draft that is already there is kept
  ok(await lib(nina, 'draft_save', { page: 'about', data: about, version: null })); const ap = await run(nina, 'library_apply', { ref: t.ref, page: 'about', how: 'draft', keep_name: 'About: before' }); assert.equal(ap.kept, 'About: before');
  assert.deepEqual((await run(nina, 'draft_get', { page: 'about' })).draft.data, f, 'as previewed'); assert.deepEqual(await live('design:about'), aboutLive, 'the website has not changed'); assert.equal((await run(nina, 'library_get', { ref: t.ref })).design.version, 1, 'nor has the template');
  const kept = (await run(nina, 'library')).designs.find((d) => d.name === 'About: before'); assert.equal((await run(nina, 'library_get', { ref: kept.ref })).design.data.sections[2].id, 'text-old');
  const s = (await run(nina, 'library_apply', { ref: t.ref, page: 'about', how: 'saved', title: 'Trial' })).design; assert.deepEqual([s.page, s.type], ['about', 'draft']);
  for (const how of ['live', 'new']) await denied(lib(nina, 'library_apply', { ref: t.ref, page: 'about', how, title: 'X' }), 'only the administrator'); await denied(lib(nina, 'library_apply', { ref: t.ref, page: 'about', how: 'x' }));
  // published at once, and an earlier version brought back
  const contactLive = await live(key); await run(boss, 'library_apply', { ref: t.ref, page: 'about', how: 'live' }); assert.deepEqual(await live('design:about'), f); assert.deepEqual(await live(key), contactLive, 'no other page changes');
  const vs = (await run(boss, 'library')).designs.filter((d) => d.page === 'about' && d.type === 'published'); assert.deepEqual(vs.slice(0, 2).map((d) => d.status), ['live', 'earlier']);
  await run(boss, 'library_apply', { ref: vs[1].ref, page: 'about', how: 'live' }); assert.deepEqual(await live('design:about'), aboutLive, 'exactly as before');
  // a new page
  const np = await run(boss, 'library_apply', { ref: t.ref, how: 'new', title: 'Library trial' }); assert.match(np.page, /^page:library-trial/); const nd = await live(`design:${np.page}`); assert.deepEqual(nd.sections.map((x) => [x.id, x.content.title]), [['hero', undefined], ['text-aaa', 'Mine']]);
  const page = (await boss.functions.invoke('pages', { body: { action: 'list' } })).data.pages.find((x) => `page:${x.slug}` === np.page); assert.equal(page.status, 'draft'); ok(await boss.functions.invoke('pages', { body: { action: 'delete', id: page.id } }));
  assert.equal((await run(boss, 'library')).designs.find((d) => d.page === np.page).page_gone, true); await denied(lib(boss, 'library_apply', { ref: t.ref, page: np.page, how: 'draft' }), 'a deleted page');
  // names, deleting and bringing back
  const at = (await run(nina, 'library')).designs.find((d) => d.ref === d1.ref).updated_at; await run(nina, 'library_rename', { ref: d1.ref, name: 'Summer look' }); const rn = (await run(nina, 'library')).designs.find((d) => d.ref === d1.ref); assert.deepEqual([rn.name, rn.updated_at], ['Summer look', at]);
  const list = async (c) => { const r = await run(c, 'library'); return [r.designs.map((d) => d.ref), r.deleted.map((d) => d.ref)]; };
  await run(nina, 'library_delete', { ref: d1.ref }); let [on, off] = await list(nina); assert.ok(!on.includes(d1.ref) && off.includes(d1.ref)); await denied(lib(nina, 'library_get', { ref: d1.ref })); await run(nina, 'library_restore', { ref: d1.ref }); [on] = await list(nina); assert.ok(on.includes(d1.ref));
  await run(nina, 'library_rename', { ref: 'draft:about', name: 'My about' }); assert.equal((await run(nina, 'library')).designs.find((d) => d.ref === 'draft:about').name, 'My about');
  const gone = await run(nina, 'library_delete', { ref: 'draft:about' }); assert.equal((await run(nina, 'draft_get', { page: 'about' })).draft, null); await run(nina, 'library_restore', { ref: gone.restore }); const back = (await run(nina, 'library_get', { ref: gone.restore })).design; assert.equal(back.name, 'My about'); assert.deepEqual(back.data, f, 'nothing is lost');
  const old = (await run(boss, 'library')).designs.find((d) => d.page === 'about' && d.status === 'earlier'); await denied(lib(nina, 'library_delete', { ref: old.ref })); await denied(lib(nina, 'library_rename', { ref: old.ref, name: 'X' })); await run(boss, 'library_rename', { ref: old.ref, name: 'Opening week' });
  await run(boss, 'library_delete', { ref: old.ref }); [on, off] = await list(boss); assert.ok(!on.includes(old.ref) && off.includes(old.ref)); assert.ok(ok(await boss.functions.invoke('review', { body: { action: 'versions', kind: 'site_settings', target_id: 'design:about' } })).some((v) => `version:${v.id}` === old.ref), 'the history keeps it');
  await run(boss, 'library_restore', { ref: old.ref }); assert.equal((await run(boss, 'library')).designs.find((d) => d.ref === old.ref).name, 'Opening week');
  await denied(lib(boss, 'library_delete', { ref: (await run(boss, 'library')).designs.find((d) => d.page === 'about' && d.status === 'live').ref }), 'what visitors see now');
  // a design submitted for approval
  const rev = ok(await nina.functions.invoke('drafts', { body: { action: 'save', kind: 'site_settings', op: 'update', target_id: key, data: design(61) } })).revision; assert.equal((await run(nina, 'library')).designs.find((d) => d.ref === `rev:${rev.id}`).status, 'draft'); await denied(lib(boss, 'library_get', { ref: `rev:${rev.id}` }), 'not submitted yet');
  ok(await nina.functions.invoke('drafts', { body: { action: 'submit', id: rev.id } })); assert.equal((await run(boss, 'library_get', { ref: `rev:${rev.id}` })).design.data.edits[0].s.size, 61); await denied(lib(nina, 'library_apply', { ref: t.ref, page: 'contact', how: 'draft' }), 'waiting for approval'); await denied(lib(nina, 'library_delete', { ref: `rev:${rev.id}` }));
  const tc = async (action, body = {}) => ok(await boss.functions.invoke('team-chat', { body: { action, ...body } })); const box = (await tc('list')).chats.find((c) => /^I submitted changes for your approval/.test(c.last?.text || ''));
  assert.ok(box?.unread >= 1, 'the submission is an unread message for the administrator'); assert.equal((await tc('open', { chat: box.id })).messages.at(-1).about.id, rev.id, 'with the change attached');
  ok(await nina.functions.invoke('drafts', { body: { action: 'withdraw', id: rev.id } })); const rg = await run(nina, 'library_delete', { ref: `rev:${rev.id}` }); assert.ok(rg.restore.startsWith('saved:'));
  for (const c of [nina, boss]) for (const d of (await run(c, 'library')).designs) if (d.ref.startsWith('saved:') && d.may_delete) await run(c, 'library_delete', { ref: d.ref });
  for (const k of [key, 'design:about']) ok(await boss.from('site_settings').delete().eq('key', k)); ok(await manage(boss, { action: 'update', user_id: ninaId, category: 'design', actions: [] })); await denied(lib(nina, 'library'), 'permission taken away');
});

await step('Job orders: given by the administrator or with permission, answered by each person, checked first by somebody with that permission, finally approved by the administrator only, seen by nobody else', async () => {
  const jo = (c, action, body = {}) => c.functions.invoke('jobs', { body: { action, ...body } }); const run = async (c, a, b) => ok(await jo(c, a, b)); const day = (n) => new Date(Date.now() + n * 864e5).toISOString().slice(0, 10);
  const cole = client(); const coleId = ok(await manage(boss, { action: 'create', email: 'cole@example.com', full_name: 'Cole', staff_type: 'teacher', password: 'cole initial 12', permissions: [] })).person.id; await staffSignIn(cole, 'cole@example.com', 'cole initial 12');
  ok(await manage(boss, { action: 'update', user_id: ninaId, category: 'jobs', actions: [] })); ok(await manage(boss, { action: 'update', user_id: emmaId, category: 'jobs', actions: [] })); const ids = (l) => l.jobs.map((x) => x.id);
  await denied(jo(anon, 'list'), 'signed out'); await denied(jo(bob, 'list'), 'a visitor'); assert.deepEqual(await run(bob, 'count'), { takes_part: false, waiting: 0 });
  await denied(jo(emma, 'people')); await denied(jo(emma, 'save', { title: 'X', people: [ninaId] }), 'giving needs the permission'); await denied(jo(emma, 'list', { which: 'all' }));
  for (const p of (await run(boss, 'access')).people) if (p.actions.length) ok(await manage(boss, { action: 'update', user_id: p.id, category: 'jobs', actions: [] }));   // earlier steps gave some people everything
  // the administrator gives one to two people
  const pick = (await run(boss, 'people')).people; assert.ok(pick.some((p) => p.id === ninaId && p.type === 'collaborator') && !pick.some((p) => p.id === bossId || p.id === bobId), 'no administrators, no visitors');
  for (const bad of [{ title: ' ' }, { people: [] }, { people: [bobId] }, { people: [bossId] }, { due_on: '2026-02-30' }, { due_on: day(-3) }, { files: [{ path: `${ninaId}/x.png`, name: 'x' }] }]) await denied(jo(boss, 'save', { title: 'Photograph', people: [ninaId], ...bad }), JSON.stringify(bad));
  const j = (await run(boss, 'save', { title: 'Photograph the column', details: 'Four sides', priority: 'urgent', due_on: day(5), people: [ninaId, emmaId], evil: 1 })).job; assert.match(j.code, /^CRDC-JO-\d{4}$/); assert.equal(j.state, 'open'); assert.equal(j.people.length, 2);
  assert.ok(ids(await run(nina, 'list')).includes(j.id)); await denied(jo(cole, 'get', { id: j.id }), 'not in it'); await denied(jo(bob, 'get', { id: j.id })); assert.equal((await run(nina, 'count')).waiting, 1); assert.ok((await nina.functions.invoke('my-access', { body: {} })).data.jobs === 1);
  // each person's own steps
  const st = (c, to, more = {}) => jo(c, 'step', { id: j.id, to, ...more }); await denied(st(nina, 'completed', { person: ninaId }), 'nobody approves their own work'); await denied(st(nina, 'done', { person: emmaId }), 'nor moves somebody else'); await denied(st(emma, 'declined', { text: 'On leave' }), 'nobody refuses a job directly');
  await denied(jo(emma, 'ask', { id: j.id }), 'a reason'); await denied(jo(cole, 'ask', { id: j.id, text: 'x' }), 'not in it'); ok(await jo(emma, 'ask', { id: j.id, text: 'On leave', until: day(4) })); await denied(jo(emma, 'answer', { id: j.id, person: emmaId, how: 'release' }), 'not one’s own request'); await denied(jo(nina, 'answer', { id: j.id, person: emmaId, how: 'release' }), 'nor a colleague');
  assert.ok((await run(boss, 'get', { id: j.id })).job.people.find((p) => p.id === emmaId).asked, 'the giver sees the request'); ok(await jo(boss, 'answer', { id: j.id, person: emmaId, how: 'later', until: day(4) })); assert.ok(!(await run(boss, 'get', { id: j.id })).job.people.find((p) => p.id === emmaId).asked); await denied(jo(boss, 'answer', { id: j.id, person: emmaId, how: 'keep' }), 'answered already'); ok(await jo(emma, 'ask', { id: j.id, text: 'Not at all' })); ok(await jo(boss, 'answer', { id: j.id, person: emmaId, how: 'release' })); ok(await st(nina, 'accepted')); await denied(st(nina, 'accepted'), 'only once'); ok(await st(nina, 'in_progress'));
  const png = new Uint8Array(Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==', 'base64')).buffer; const t = { contentType: 'image/png' };
  ok(await nina.storage.from('jobs').upload(`${ninaId}/p.png`, png, t)); assert.ok((await cole.storage.from('jobs').upload(`${ninaId}/q.png`, png, t)).error); assert.ok((await bob.storage.from('jobs').upload(`${bobId}/q.png`, png, t)).error, 'visitors cannot add files'); assert.ok((await cole.storage.from('jobs').download(`${ninaId}/p.png`)).error); assert.ok(!(await nina.storage.from('jobs').list('')).data?.length);
  const d = ok(await st(nina, 'done', { text: 'All four', files: [{ path: `${ninaId}/p.png`, name: 'Side.png' }] })).job; assert.equal(d.state, 'final', 'nobody checks yet: straight to the administrator'); assert.equal((await run(boss, 'count')).waiting >= 1, true); assert.equal(d.notes.at(-1).files[0].name, 'Side.png'); assert.ok((await run(boss, 'get', { id: j.id })).job.notes.at(-1).files[0].url);
  await denied(st(boss, 'returned', { person: ninaId }), 'what to correct'); ok(await st(boss, 'returned', { person: ninaId, text: 'Sharper please' })); ok(await st(nina, 'done')); assert.equal(ok(await st(boss, 'completed', { person: ninaId })).job.state, 'completed');
  await denied(jo(boss, 'save', { id: j.id, title: 'Photograph', people: [emmaId] }), 'who has done it stays'); await denied(jo(nina, 'save', { id: j.id, title: 'X', people: [ninaId] })); await denied(jo(nina, 'cancel', { id: j.id }));
  // with permission: their own jobs, not those of others
  // the first check: separate from giving, and never the last word
  const may = (id, ...a) => manage(boss, { action: 'update', user_id: id, category: 'jobs', actions: a.map((x) => 'jobs.' + x) }); ok(await may(coleId, 'check')); await denied(jo(cole, 'save', { title: 'X', people: [ninaId] }), 'checking is not giving'); await denied(jo(cole, 'access')); await denied(jo(cole, 'people'));
  const q = (await run(boss, 'save', { title: 'Clean the brushes', people: [ninaId, coleId] })).job; const sq = (c, to, more = {}) => jo(c, 'step', { id: q.id, to, person: ninaId, ...more }); await denied(sq(cole, 'checked'), 'not finished yet');
  assert.equal(ok(await jo(nina, 'step', { id: q.id, to: 'done' })).job.state, 'check'); assert.equal((await run(cole, 'list', { which: 'check' })).jobs.some((x) => x.id === q.id), true); await denied(jo(nina, 'list', { which: 'check' })); await denied(sq(emma, 'checked')); await denied(sq(cole, 'completed'), 'the final approval is the administrator’s'); await denied(sq(cole, 'returned'), 'what to correct');
  ok(await sq(cole, 'returned', { text: 'Again please' })); ok(await jo(nina, 'step', { id: q.id, to: 'done' })); const w0 = (await run(boss, 'count')).waiting; assert.equal(ok(await sq(cole, 'checked', { text: 'Good' })).job.state, 'final'); assert.equal((await run(boss, 'count')).waiting, w0 + 1); await denied(sq(cole, 'returned', { text: 'x' }), 'now with the administrator'); assert.ok(ok(await boss.from('notifications').select('title').like('link', '%' + q.id)).some((x) => /Final approval/.test(x.title)) );
  await denied(sq(nina, 'completed'), 'not oneself'); assert.equal(ok(await sq(boss, 'returned', { text: 'One more' })).job.state, 'open'); ok(await jo(nina, 'step', { id: q.id, to: 'done' })); await denied(sq(cole, 'rejected'), 'a reason'); assert.equal(ok(await sq(cole, 'rejected', { text: 'Not this' })).job.people.find((x) => x.id === ninaId).status, 'rejected'); await denied(sq(cole, 'new'), 'asking again needs change'); ok(await sq(boss, 'new')); ok(await jo(nina, 'step', { id: q.id, to: 'done' })); ok(await sq(cole, 'checked')); assert.equal(ok(await sq(boss, 'completed')).job.people.find((x) => x.id === ninaId).status, 'completed');
  assert.equal(ok(await jo(cole, 'step', { id: q.id, to: 'done' })).job.state, 'final', 'a checker’s own work goes to the administrator'); await denied(jo(cole, 'step', { id: q.id, to: 'checked' })); await denied(jo(cole, 'step', { id: q.id, to: 'checked', person: coleId }));
  assert.ok((await run(boss, 'access')).people.find((x) => x.id === coleId).actions.includes('jobs.check')); ok(await may(coleId));
  // giving, for one kind of people at a time
  ok(await may(emmaId, 'give_teachers')); assert.ok((await run(emma, 'people')).people.every((x) => x.type === 'teacher')); await denied(jo(emma, 'save', { title: 'X', people: [ninaId] }), 'not to collaborators'); const e1 = (await run(emma, 'save', { title: 'Prepare the class', people: [coleId] })).job; await denied(jo(emma, 'cancel', { id: e1.id }), 'cancelling is separate'); await denied(jo(emma, 'save', { id: e1.id, title: 'Y', people: [coleId] }), 'changing is separate'); ok(await jo(cole, 'step', { id: e1.id, to: 'done' })); await denied(jo(emma, 'step', { id: e1.id, to: 'completed', person: coleId }), 'the giver does not approve'); await run(boss, 'cancel', { id: e1.id });
  ok(await may(emmaId, 'give_teachers', 'give_collaborators', 'give_staff', 'change', 'cancel')); await denied(jo(emma, 'cancel', { id: j.id }), 'given by somebody else'); await denied(jo(emma, 'save', { title: 'X', people: [emmaId] }), 'not to oneself'); await denied(jo(emma, 'list', { which: 'all' }));
  const k = (await run(emma, 'save', { title: 'Label the shelves', people: [ninaId] })).job; assert.equal(k.by, 'You'); assert.deepEqual(ids(await run(emma, 'list', { which: 'given' })), [k.id, e1.id]); ok(await jo(nina, 'step', { id: k.id, to: 'done' })); ok(await jo(boss, 'step', { id: k.id, to: 'completed', person: ninaId }));
  const w = (await run(emma, 'save', { id: k.id, title: 'Label all shelves', people: [ninaId, coleId] })).job; assert.deepEqual([w.title, w.people.length], ['Label all shelves', 2]); ok(await jo(cole, 'note', { id: k.id, text: 'Which labels?' })); await run(emma, 'cancel', { id: k.id }); await denied(jo(cole, 'step', { id: k.id, to: 'accepted' }), 'cancelled'); await denied(jo(emma, 'save', { id: k.id, title: 'X', people: [ninaId] }));
  ok(await manage(boss, { action: 'update', user_id: emmaId, category: 'jobs', actions: [] })); await denied(jo(emma, 'save', { title: 'X', people: [ninaId] }), 'permission taken away'); assert.ok(!(await nina.from('job_orders').select('*')).data?.length, 'not through the data API');
});

await step('Approval, drafts and tracing: approving publishes nothing, a draft is saved in its place with its references, every version stays, group work is told person by person', async () => {
  const jo = (c, action, body = {}) => c.functions.invoke('jobs', { body: { action, ...body } }); const tr = (c, action, body = {}) => c.functions.invoke('trace', { body: { action, ...body } });
  const mk = async (n, name, perms) => { const c = client(); c.id = ok(await manage(boss, { action: 'create', email: `tr-${n}@example.com`, full_name: name, staff_type: 'employee', password: 'given word 77', permissions: perms })).person.id; await staffSignIn(c, `tr-${n}@example.com`, 'given word 77'); return c; };
  const w = await mk('w', 'Wren Writer', ['journal.view', 'journal.create', 'journal.edit_all', 'journal.submit', 'design.view', 'design.edit']), m = await mk('m', 'Milo Mate', []); const gid = ok(await boss.functions.invoke('team-chat', { body: { action: 'group_save', name: 'Column group', members: [w.id, m.id] } })).chat;
  const j = ok(await jo(boss, 'save', { title: 'Column page', people: [w.id, m.id], group_id: gid, parts: { [w.id]: { area: 'Design Studio', task: 'Heading' } }, tasks: [{ text: 'Larger heading' }, { text: 'A post' }, { text: 'Footer colour' }] })).job; assert.match(j.group.code, /^CRDC-GRP-\d{3}$/); assert.equal(j.work.tasks.length, 3);
  await denied(tr(anon, 'options'), 'signed out'); await denied(jo(boss, 'save', { title: 'x', people: [w.id], group_id: bossId }), 'no such group');
  // submitted for the job order, sent back, submitted again: both versions stay
  const key = 'design:contact'; const design = (size) => ({ v: 2, sections: [{ id: 'hero', type: 'builtin', key: 'hero' }, { id: 'listing', type: 'builtin', key: 'listing' }], edits: [{ sec: 'hero', sel: 'div.wrap > h1', one: true, s: { size } }] });
  let r = ok(await drafts(w, { action: 'save', kind: 'site_settings', op: 'update', target_id: key, data: design(61), job_id: j.id })).revision; const o = ok(await tr(w, 'options', { id: r.id })); assert.deepEqual([o.jobs.length, o.now.job_id], [1, j.id]); const ids = o.jobs[0].tasks.map((t) => t.id);
  await denied(drafts(w, { action: 'submit', id: r.id, job_id: bossId }), 'a job order that is not theirs'); ok(await drafts(w, { action: 'submit', id: r.id, job_id: j.id, tasks: [ids[0]], extra: 'Moved the button' }));
  const d = ok(await review(boss, { action: 'get', id: r.id })).trace; assert.deepEqual([d.state, d.person.name, d.group.id, d.job.id, d.extra], ['review', 'Wren Writer', gid, j.id, 'Moved the button']); assert.match(d.code, /^CRDC-SUB-\d{4}$/); assert.match(d.person.code, /^CRDC-EMP-\d{4}$/); assert.match(d.place, /^Design Studio > Page designs > Contact/);
  ok(await review(boss, { action: 'changes', id: r.id, feedback: 'Smaller' })); ok(await drafts(w, { action: 'save', id: r.id, data: design(55) })); ok(await drafts(w, { action: 'submit', id: r.id })); const size = async (round) => ok(await tr(boss, 'submission', { id: r.id, round })).after.edits[0].s.size; assert.deepEqual([await size(1), await size(2)], [61, 55]);
  // two separate steps, neither changes the website; only the administrator
  for (const a of ['accept', 'store']) await denied(review(w, { action: a, id: r.id }), 'not one’s own work'); await denied(review(boss, { action: 'store', id: r.id }), 'a draft only after approval');
  ok(await review(boss, { action: 'accept', id: r.id })); r = ok(await review(boss, { action: 'store', id: r.id })).revision; assert.equal(await mysql(`SELECT COUNT(*) FROM site_settings WHERE \`key\` = '${key}' AND value LIKE '%"size":55%'`), '0', 'nothing published'); assert.match(r.draft.code, /^CRDC-DRF-\d{4}$/);
  const dr = ok(await tr(boss, 'draft', { id: r.draft.id })).draft; assert.deepEqual([dr.person.id, dr.group.id, dr.job.id, dr.approver.id, dr.revision_id], [w.id, gid, j.id, bossId, r.id]); assert.ok(dr.approved_at && dr.created_at); for (const c of [w, m, anon]) { await denied(tr(c, 'draft', { id: r.draft.id })); await denied(tr(c, 'drafts')); await denied(tr(c, 'people')); }
  assert.equal(ok(await boss.functions.invoke('studio', { body: { action: 'library' } })).designs.find((x) => x.trace?.id === dr.id)?.trace.code, dr.code, 'in the drafts of the Design Studio');
  // saved as a draft: the job is done for them; opened again they go on from the draft, and approving again makes a new version of the same draft
  const at = async (c = boss) => ok(await jo(c, 'get', { id: j.id })).job.people.find((p) => p.id === w.id); assert.equal(r.job_done, true); assert.equal((await at(w)).status, 'completed'); assert.equal(ok(await jo(m, 'get', { id: j.id })).job.mine, 'new', 'a colleague still has their part');
  await denied(review(w, { action: 'reopen', id: r.id, feedback: 'x' }), 'the administrator reopens'); await denied(review(boss, { action: 'reopen', id: r.id }), 'what is still to do'); ok(await review(boss, { action: 'reopen', id: r.id, feedback: 'A little larger' })); assert.deepEqual([(await at(w)).status, (await at(w)).reopened], ['returned', true]); await denied(review(boss, { action: 'reopen', id: r.id, feedback: 'x' }), 'only once');
  const back = ok(await tr(boss, 'draft', { id: dr.id })).draft; assert.deepEqual([back.state, back.reopened], ['draft', true], 'the draft stays'); ok(await drafts(w, { action: 'save', id: r.id, data: design(57) })); ok(await drafts(w, { action: 'submit', id: r.id })); assert.equal((await at()).status, 'returned', 'not done before it is approved'); ok(await review(boss, { action: 'accept', id: r.id })); assert.equal((await at()).status, 'returned', 'approved, but neither published nor kept yet');
  const twice = ok(await review(boss, { action: 'store', id: r.id })).revision.draft; assert.deepEqual([twice.id, twice.code, twice.version], [dr.id, dr.code, 2]); assert.deepEqual(ok(await tr(boss, 'draft', { id: dr.id })).versions.map((x) => x.data.edits[0].s.size), [57, 55]); assert.equal(ok(await tr(boss, 'draft', { id: dr.id })).draft.reopened, false); assert.deepEqual([(await at()).status, (await at()).reopened], ['completed', false]);
  // a post: corrected as version 2, back to version 1, published from the draft
  const e = ok(await drafts(w, { action: 'save', kind: 'entries', op: 'create', data: { collection: 'journal', slug: 'wren-post', title: 'Wren post', body: '<p>One</p>' }, job_id: j.id })).revision; ok(await drafts(w, { action: 'submit', id: e.id, tasks: [ids[1]] })); ok(await review(boss, { action: 'accept', id: e.id })); const did = ok(await review(boss, { action: 'store', id: e.id })).revision.draft.id;
  ok(await review(boss, { action: 'store', id: e.id, data: { ...e.data, body: '<p>Two</p>' } })); ok(await tr(boss, 'draft_restore', { id: did, version: 1 })); const v = ok(await tr(boss, 'draft', { id: did })).versions; assert.deepEqual(v.map((x) => x.data.body), ['<p>One</p>', '<p>Two</p>', '<p>One</p>'], 'nothing is overwritten');
  assert.ok(ok(await tr(boss, 'drafts', { kinds: ['entries'], sections: ['journal'] })).drafts.some((x) => x.id === did)); ok(await jo(boss, 'step', { id: j.id, person: w.id, to: 'returned', text: 'One more line' })); assert.equal((await at()).reopened, true, 'reopened in the job order'); assert.equal(ok(await review(boss, { action: 'approve', id: e.id })).revision.job_done, true, 'published: done'); assert.equal(ok(await tr(boss, 'draft', { id: did })).draft.state, 'published'); assert.equal(await mysql("SELECT body FROM entries WHERE slug = 'wren-post'"), '<p>One</p>');
  // the job order: asked against done, person by person; a colleague sees less; the finished job is a submission too
  await denied(jo(w, 'step', { id: j.id, to: 'done' }), 'the job is done'); ok(await jo(boss, 'step', { id: j.id, person: w.id, to: 'returned', text: 'Hand it in, please' })); ok(await jo(w, 'step', { id: j.id, to: 'done', text: 'Done' })); const full = ok(await jo(boss, 'get', { id: j.id })).job.work; assert.deepEqual(full.tasks.map((t) => t.state), ['done', 'done', 'open']); assert.equal(full.extra.length, 1); assert.equal(full.drafts.length, 2); const less = ok(await jo(m, 'get', { id: j.id })).job.work; assert.equal(less.full, false); assert.ok(!JSON.stringify(less).includes('Moved the button')); await denied(tr(m, 'submission', { id: r.id }), 'a colleague’s submission');
  const h = ok(await review(boss, { action: 'list', status: ['pending'] })); const hand = (h.revisions || h).find((x) => x.kind === 'job' && x.target_id === j.id) || { id: await mysql(`SELECT id FROM content_revisions WHERE kind = 'job' AND target_id = '${j.id}'`) }; ok(await review(boss, { action: 'accept', id: hand.id })); assert.equal(await mysql(`SELECT status FROM job_people WHERE job_id = '${j.id}' AND user_id = '${w.id}'`), 'completed');
  const ev = ok(await tr(boss, 'person', { id: w.id })).events.map((x) => x.what); for (const x of ['job.given', 'job.completed', 'job.reopened', 'sub.pending', 'sub.changes_requested', 'sub.accepted', 'sub.stored', 'sub.approved']) assert.ok(ev.includes(x), x); await denied(tr(m, 'person', { id: w.id }), 'somebody else’s history'); assert.equal(ok(await tr(w, 'person')).mine, true);
  const told = (await mysql(`SELECT GROUP_CONCAT(title SEPARATOR '|') FROM notifications WHERE user_id = '${w.id}'`)); for (const x of [/Submitted for approval/, /Changes requested/, /Approved: /, /Saved as a draft/]) assert.match(told, x); assert.ok(!(await w.from('approved_drafts').select('*')).data?.length && !(await w.from('submission_versions').select('*')).data?.length, 'not through the data API');
});

await step('Review pages: each version its own page, compared with the instructions, decided by whoever may; withdrawal, deleted job orders, delete history', async () => {
  const jo = (c, action, body = {}) => c.functions.invoke('jobs', { body: { action, ...body } }); const tr = (c, action, body = {}) => c.functions.invoke('trace', { body: { action, ...body } }); const J = async (...a) => ok(await jo(...a)).job; const T = async (...a) => ok(await tr(...a));
  const mk = async (n, name, perms) => { const c = client(); c.id = ok(await manage(boss, { action: 'create', email: `rv-${n}@example.com`, full_name: name, staff_type: 'employee', password: 'given word 77', permissions: perms })).person.id; await staffSignIn(c, `rv-${n}@example.com`, 'given word 77'); return c; };
  const w = await mk('w', 'Rhea Writer', ['journal.view', 'journal.create', 'journal.submit', 'journal.delete_own']), m = await mk('m', 'Moss Mate', []), l = await mk('l', 'Lena Lead', ['jobs.give_staff', 'jobs.change', 'jobs.approve']); const told = (c) => mysql(`SELECT GROUP_CONCAT(title SEPARATOR '|') FROM notifications WHERE user_id = '${c.id}'`);
  const j = await J(l, 'save', { title: 'Marble post', people: [w.id, m.id], tasks: [{ text: 'Write about marble' }, { text: 'Add a picture' }] }); const stage = async (c = w) => (await J(boss, 'get', { id: j.id })).people.find((p) => p.id === c.id).stage; assert.equal(await stage(), 'assigned');
  // submitted: a page with its own address, for the administrator, the assigner and the person themselves
  const e = ok(await drafts(w, { action: 'save', kind: 'entries', op: 'create', data: { collection: 'journal', slug: 'rhea-post', title: 'Rhea post', body: '<p>Marble</p>' }, job_id: j.id })).revision; const asks = (await T(w, 'options', { id: e.id })).jobs[0].asks; assert.equal(asks.length, 2);
  const k1 = ok(await drafts(w, { action: 'submit', id: e.id, job_id: j.id, answers: [{ ref: asks[0].ref, how: 'done', text: 'Two lines' }, { ref: asks[1].ref, how: 'not_done' }], extra: 'Changed the title' })).revision.review.key; assert.equal(await stage(), 'pending_approval');
  for (const c of [m, anon, bob]) await denied(tr(c, 'review_open', { id: k1 }), 'not with the address alone'); const own = await T(w, 'review_open', { id: k1 }); assert.ok(own.mine && !own.may.approve && !own.may.compare); await denied(tr(w, 'review_decide', { id: k1, how: 'approve' }), 'own work');
  let p = await T(l, 'review_open', { id: k1 }); assert.match(p.page.code, /^CRDC-REV-\d{5}$/); assert.ok(p.may.approve && !p.may.publish); assert.ok(p.items.length >= 3 && p.items.every((i) => !i.verdict), 'nothing is completed before somebody checked it'); assert.deepEqual((await J(l, 'get', { id: j.id })).work.tasks.map((t) => t.state), ['working', 'open']);
  const line = p.items.find((i) => i.kind === 'asked'); await denied(tr(w, 'review_compare', { id: k1, item: line.id, verdict: 'done' })); await T(l, 'review_compare', { id: k1, item: line.id, verdict: 'done' }); assert.equal((await J(l, 'get', { id: j.id })).work.tasks[0].state, 'done');
  await denied(tr(l, 'review_decide', { id: k1, how: 'publish' }), 'the administrator publishes'); await denied(tr(l, 'review_decide', { id: k1, how: 'changes' }), 'what has to change'); await T(l, 'review_decide', { id: k1, how: 'changes', text: 'The picture, please' }); assert.equal(await stage(), 'changes_requested');
  const k2 = ok(await drafts(w, { action: 'submit', id: e.id })).revision.review.key; assert.notEqual(k2, k1); await denied(tr(l, 'review_decide', { id: k1, how: 'approve' }), 'an old version'); p = await T(l, 'review_decide', { id: k2, how: 'approve' }); assert.equal(p.page.decision, 'accepted'); assert.equal(p.page.by, 'Lena Lead'); assert.equal(await mysql("SELECT COUNT(*) FROM entries WHERE slug = 'rhea-post'"), '0', 'approved, not published');
  // the assigner without the permission decides nothing
  ok(await manage(boss, { action: 'update', user_id: l.id, permissions: ['jobs.give_staff', 'jobs.change'] })); await denied(tr(l, 'review_decide', { id: k2, how: 'store' })); assert.equal((await T(l, 'review_open', { id: k2 })).may.approve, false);
  // withdrawal: asked with a reason, answered by somebody else
  await denied(jo(m, 'withdraw', { id: j.id, text: '' })); ok(await jo(m, 'withdraw', { id: j.id, text: 'I am ill' })); assert.equal(await stage(m), 'withdrawal_requested'); const ask = (await J(l, 'get', { id: j.id })).withdrawals[0]; await denied(jo(m, 'withdraw_answer', { id: j.id, request: ask.id, how: 'approve' })); ok(await jo(l, 'withdraw_answer', { id: j.id, request: ask.id, how: 'approve' })); assert.equal(await stage(m), 'withdrawal_approved'); assert.match(await told(m), /Withdrawal approved/); await denied(jo(m, 'step', { id: j.id, to: 'done' }));
  // everything under the job order; history leaves the view, not the records
  const rec = ok(await jo(boss, 'record', { id: j.id })); assert.deepEqual([rec.submissions.length, rec.approvals.length, rec.withdrawals.length], [2, 2, 1]); assert.ok(rec.statuses.length > 6 && rec.drafts.length === 1); const less = ok(await jo(m, 'record', { id: j.id })); assert.equal(less.submissions.length, 0, 'not the work of others');
  const x = rec.work.find((y) => !y.locked); await denied(tr(l, 'history_delete', { entries: [{ key: x.key, label: 'x' }] })); await T(boss, 'history_delete', { entries: [{ key: x.key, label: 'x' }], text: 'Tidy' }); assert.ok(!ok(await jo(boss, 'record', { id: j.id })).work.some((y) => y.key === x.key)); await T(boss, 'history_restore', { entries: [{ key: x.key, label: 'x' }] }); assert.ok(ok(await jo(boss, 'record', { id: j.id })).work.some((y) => y.key === x.key));
  // the job order deleted and restored
  await denied(jo(l, 'delete', { id: j.id })); ok(await jo(boss, 'delete', { id: j.id, text: 'Not needed' })); await denied(jo(w, 'get', { id: j.id })); await denied(tr(w, 'review_open', { id: k2 })); await denied(jo(l, 'deleted')); const d = ok(await jo(boss, 'deleted')).deleted.find((y) => y.id === j.id); assert.deepEqual([d.reason, d.people.length, d.submissions.length], ['Not needed', 2, 1]); assert.match(await told(w), /deleted/i);
  await denied(jo(w, 'restore', { id: j.id })); ok(await jo(boss, 'restore', { id: j.id })); assert.equal((await J(w, 'get', { id: j.id })).id, j.id); assert.equal((await T(w, 'review_open', { id: k2 })).page.decision, 'accepted');
});

await step('Messages: student to student, artist to artist, a request with two approvals, the administrator reads all, suspends and stops', async () => {
  const chat = (c, action, body = {}) => c.functions.invoke('team-chat', { body: { action, ...body } }); const run = async (c, a, b) => ok(await chat(c, a, b)); const P = {};
  for (const [n, name, type] of [['sa', 'Asha Student', 'teacher'], ['sb', 'Bimal Student', 'teacher'], ['aa', 'Ila Artist', 'collaborator'], ['ab', 'Omar Artist', 'collaborator'], ['em', 'Plain Employee', 'employee']]) {
    P[n] = client(); P[n].id = ok(await manage(boss, { action: 'create', email: `ms-${n}@example.com`, full_name: name, staff_type: type, password: 'given word 77', permissions: [] })).person.id;
    if (type === 'teacher') await mysql(`UPDATE profiles SET role = 'customer', staff_type = NULL, permissions = NULL WHERE id = '${P[n].id}'; INSERT INTO student_profiles (user_id, slug, display_name, birth_date, disciplines, links, terms_version, terms_accepted_at, email_verified_at, status) VALUES ('${P[n].id}', 'ms-${n}', '${name}', '${n === 'sa' ? '2011-01-01' : '2000-01-01'}', '["Painting"]', '[]', '1', NOW(), NOW(), 'active'); INSERT INTO collab_accounts (id, user_id, kind, code, name) VALUES (UUID(), '${P[n].id}', 'student', CONCAT('CRDC-SCL-', LEFT(MD5(UUID()), 8)), 'Test')`);
    if (type === 'teacher') ok(await P[n].auth.signInWithPassword({ email: `ms-${n}@example.com`, password: 'given word 77' })); else await staffSignIn(P[n], `ms-${n}@example.com`, 'given word 77');
  }
  const { sa, sb, aa, ab, em } = P; assert.deepEqual(await run(bob, 'count'), { takes_part: false, unread: 0 }); assert.equal((await run(sa, 'count')).takes_part, true);
  // finding
  const f = await run(sa, 'find', { q: 'a' }); assert.ok(f.students.some((x) => x.id === sb.id) && !f.students.some((x) => x.id === sa.id) && f.artists.some((x) => x.id === aa.id)); assert.ok(!JSON.stringify(f).includes('@') && !JSON.stringify(f).includes('birth'), 'no addresses, no birth dates');
  const g = await run(aa, 'find'); assert.ok(g.artists.some((x) => x.id === ab.id) && !g.students.length); assert.deepEqual(await run(em, 'find'), { students: [], artists: [] });
  // student to student, artist to artist: at once
  const s1 = (await run(sa, 'write', { person: sb.id })).chat; assert.equal((await run(sb, 'write', { person: sa.id })).chat, s1, 'one conversation for two people'); await run(sa, 'send', { chat: s1, text: 'Hello Bimal' }); assert.equal((await run(sb, 'count')).unread, 1);
  assert.equal((await run(sb, 'open', { chat: s1 })).messages.at(-1).by, 'Asha Student'); for (const c of [aa, em, bob]) await denied(chat(c, 'open', { chat: s1 }), 'nobody else'); const a1 = (await run(aa, 'write', { person: ab.id })).chat; await run(ab, 'send', { chat: a1, text: 'Hello Ila' });
  await denied(chat(aa, 'write', { person: sa.id }), 'an artist does not start with a student'); await denied(chat(em, 'write', { person: aa.id })); await denied(chat(sa, 'write', { person: em.id })); await denied(chat(sa, 'write', { person: bossId })); await denied(chat(sa, 'write', { person: sa.id }));
  const png = new Uint8Array(Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==', 'base64')).buffer; const as = { contentType: 'image/png' }; const up = (c, id, n) => c.storage.from('chat').upload(`${id}/${n}.png`, png, as);
  ok(await up(sa, s1, 'p')); assert.ok((await up(aa, s1, 'q')).error); assert.ok((await aa.storage.from('chat').download(`${s1}/p.png`)).error); const pm = (await run(sa, 'send', { chat: s1, files: [{ path: `${s1}/p.png`, name: 'p.png' }] })).message; assert.equal(pm.files.length, 1);
  // a request: the artist accepts, the administrator approves
  await denied(chat(sa, 'write', { person: aa.id }), 'a request needs words'); const r1 = (await run(sa, 'write', { person: aa.id, text: 'May I ask about marble?' })).chat; const no = async (why) => { for (const c of [sa, aa]) await denied(chat(c, 'send', { chat: r1, text: 'x' }), why); assert.ok((await up(sa, r1, 'z')).error, why); };
  await no('not before the approval'); await denied(chat(sa, 'decide', { chat: r1, to: 'accepted' }), 'not by the student'); await denied(chat(aa, 'decide', { chat: r1, to: 'open' }), 'not opened by the artist'); await denied(chat(sb, 'decide', { chat: r1, to: 'accepted' })); await denied(chat(boss, 'decide', { chat: r1, to: 'open' }), 'the artist first');
  const w0 = (await run(boss, 'count')).unread; assert.ok(Array.isArray((await run(aa, 'open', { chat: r1 })).works)); assert.equal((await run(aa, 'decide', { chat: r1, to: 'accepted' })).state, 'accepted'); await no('not before the administrator'); assert.equal((await run(boss, 'count')).unread, w0 + 1); assert.ok(ok(await boss.from('notifications').select('title').like('link', '%' + r1)).some((x) => /Approve a conversation/.test(x.title)));
  await denied(chat(aa, 'decide', { chat: r1, to: 'open' })); assert.equal((await run(boss, 'decide', { chat: r1, to: 'open' })).state, 'open'); await run(sa, 'send', { chat: r1, text: 'Thank you' }); await run(aa, 'send', { chat: r1, text: 'Welcome' });
  const r2 = (await run(sb, 'write', { person: ab.id, text: 'Please' })).chat; await run(ab, 'decide', { chat: r2, to: 'declined' }); await denied(chat(sb, 'write', { person: ab.id, text: 'Again' }), 'not again at once');
  // the administrator sees and may stop every one
  const all = (await run(boss, 'list', { box: 'pairs' })).chats; for (const id of [s1, a1, r1, r2]) assert.ok(all.some((c) => c.id === id)); assert.ok(!(await run(boss, 'list')).chats.some((c) => c.kind === 'pair')); assert.ok(!(await run(sa, 'list', { box: 'pairs' })).chats.some((c) => c.id === a1));
  const seen = await run(boss, 'open', { chat: s1 }); assert.equal(seen.messages[0].text, 'Hello Bimal'); assert.equal(seen.people.find((x) => x.id === sa.id).minor, true); assert.equal((await run(sb, 'open', { chat: s1 })).people.some((x) => 'minor' in x), false, 'only the administrator sees who is under 18');
  await run(sb, 'report', { chat: s1 }); assert.equal((await run(sa, 'open', { chat: s1 })).reported, false, 'the other one is not told'); assert.equal((await run(boss, 'open', { chat: s1 })).reported, true); await denied(chat(sb, 'delete', { id: pm.id }), 'not somebody else’s'); await run(boss, 'delete', { id: pm.id }); assert.equal((await run(sa, 'open', { chat: s1 })).messages.at(-1).deleted, true);
  await run(boss, 'decide', { chat: s1, to: 'stopped' }); await denied(chat(sa, 'send', { chat: s1, text: 'x' })); await run(sa, 'open', { chat: s1 }); await denied(chat(sa, 'decide', { chat: s1, to: 'open' })); await run(boss, 'decide', { chat: s1, to: 'open' }); await run(sa, 'send', { chat: s1, text: 'Again' });
  // messages suspended for one person
  await denied(chat(sa, 'access')); await denied(chat(sa, 'allow', { person: sa.id, on: true })); assert.ok((await run(boss, 'allow', { person: aa.id, on: false })).people.find((x) => x.id === aa.id).off);
  for (const [c, id] of [[aa, r1], [sa, r1], [ab, a1]]) await denied(chat(c, 'send', { chat: id, text: 'x' }), 'suspended'); await run(aa, 'open', { chat: r1 }); assert.deepEqual((await run(aa, 'find')).artists, []); assert.ok(!(await run(sb, 'find')).artists.some((x) => x.id === aa.id)); await denied(chat(sb, 'write', { person: aa.id, text: 'Hi' }));
  const dm = (await run(aa, 'list')).chats.find((c) => c.kind === 'direct').id; await run(aa, 'send', { chat: dm, text: 'Why?' }); await run(boss, 'allow', { person: aa.id, on: true }); await run(aa, 'send', { chat: r1, text: 'Back' });
  await mysql(`UPDATE student_profiles SET status = 'suspended' WHERE user_id = '${sa.id}'`); await denied(chat(sa, 'list'), 'a suspended student'); await denied(chat(sb, 'send', { chat: s1, text: 'x' }), 'and nobody writes to them');
  ok(await boss.functions.invoke('account-delete', { body: { action: 'delete', user_id: sa.id, confirm: 'DELETE' } })); await denied(chat(sb, 'open', { chat: s1 }), 'gone with the account');
});

await step('My Gallery: private pictures of artists and students, versions, copies for their work, and the administrator’s switches', async () => {
  const gal = (c, action, body = {}) => c.functions.invoke('my-gallery', { body: { action, ...body } }); const run = async (c, action, body) => ok(await gal(c, action, body)); const G = {};
  for (const [n, name, type] of [['st', 'Gauri Student', 'teacher'], ['s2', 'Gopal Student', 'teacher'], ['ar', 'Gita Artist', 'collaborator'], ['em', 'Gagan Employee', 'employee']]) {
    G[n] = client(); G[n].id = ok(await manage(boss, { action: 'create', email: `mg-${n}@example.com`, full_name: name, staff_type: type, password: 'given word 77', permissions: n === 'ar' ? ['content.create', 'content.edit_own'] : [] })).person.id;
    if (type === 'teacher') await mysql(`UPDATE profiles SET role = 'customer', staff_type = NULL, permissions = NULL WHERE id = '${G[n].id}'; INSERT INTO student_profiles (user_id, slug, display_name, birth_date, disciplines, links, terms_version, terms_accepted_at, email_verified_at, status) VALUES ('${G[n].id}', 'mg-${n}', '${name}', '2000-01-01', '["Painting"]', '[]', '1', NOW(), NOW(), 'active'); INSERT INTO collab_accounts (id, user_id, kind, code, name) VALUES (UUID(), '${G[n].id}', 'student', CONCAT('CRDC-SCL-', LEFT(MD5(UUID()), 8)), 'Test')`);
    if (type === 'teacher') ok(await G[n].auth.signInWithPassword({ email: `mg-${n}@example.com`, password: 'given word 77' })); else await staffSignIn(G[n], `mg-${n}@example.com`, 'given word 77');
  }
  const { st, s2, ar, em } = G; const none = { kind: null, gallery: false, editor: false };
  assert.deepEqual(await run(st, 'access'), { kind: 'student', gallery: true, editor: true }); assert.equal((await run(ar, 'access')).kind, 'artist'); for (const c of [bob, em, boss]) assert.deepEqual(await run(c, 'access'), none, 'visitors, employees and the administrator have none'); await denied(gal(bob, 'list')); await denied(gal(em, 'list'));
  const png = new Uint8Array(Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==', 'base64')).buffer; const as = { contentType: 'image/png' }; const up = (c, path, data = png) => c.storage.from('gallery').upload(path, data, as);
  const p1 = `${st.id}/a.png`; ok(await up(st, p1)); for (const [c, path] of [[bob, `${bob.id || bobId}/a.png`], [s2, `${st.id}/b.png`], [st, `${st.id}/x.html`], [st, `${st.id}/sub/x.png`], [em, `${em.id}/a.png`]]) assert.ok((await up(c, path)).error, path); assert.ok((await up(st, p1)).error, 'never overwritten');
  const o = (await run(st, 'register', { path: p1, name: 'a.png', title: 'Stone' })).item; assert.match(o.code, /^CRDC-PIC-\d{5}$/); assert.equal(o.width, 1); assert.equal((await run(st, 'register', { path: p1 })).item.id, o.id, 'recorded once'); assert.equal((await fetch(BASE + o.link)).status, 200); assert.notEqual((await fetch(`${BASE}/storage/v1/object/public/gallery/${p1}`)).status, 200);
  ok(await up(st, `${st.id}/bad.png`, new TextEncoder().encode('<script>1</script>').buffer)); await denied(gal(st, 'register', { path: `${st.id}/bad.png` }), 'not a picture'); assert.ok((await st.storage.from('gallery').download(`${st.id}/bad.png`)).error, 'and not kept'); await denied(gal(s2, 'register', { path: p1 }));
  ok(await up(st, `${st.id}/e.png`)); const v = (await run(st, 'register', { path: `${st.id}/e.png`, original_id: o.id, recipe: { adjust: { light: 5 } } })).item; assert.equal(v.original_id, o.id); assert.equal(v.recipe.adjust.light, 5);
  // nobody else, not even the administrator through the storage
  for (const c of [s2, ar, bob, em, boss]) { assert.ok((await c.storage.from('gallery').download(p1)).error); for (const a of ['update', 'delete', 'use']) await denied(gal(c, a, { id: o.id, for: 'studio' })); } assert.ok((await st.storage.from('gallery').remove([p1])).data.length === 0); assert.ok(!(await st.from('my_gallery_items').select('*')).data?.length, 'not through the data API');
  // a copy for their own work
  const u = (await run(st, 'use', { id: v.id, for: 'studio' })).url; assert.ok(u.includes(`/media/students/${st.id}/gallery-${v.id}.png`)); assert.equal((await fetch(u)).status, 200); await denied(gal(st, 'use', { id: v.id, for: 'draft' })); const post = ok(await st.functions.invoke('students', { body: { action: 'save_post', id: '', data: { title: 'From my gallery', kind: Object.keys(ok(await st.functions.invoke('students', { body: { action: 'me' } })).kinds)[0], cover: u, media: [] } } })).post; assert.ok(post.cover.includes(v.id));
  ok(await up(ar, `${ar.id}/a.png`)); const ao = (await run(ar, 'register', { path: `${ar.id}/a.png`, title: 'Relief' })).item; const d1 = await run(ar, 'use', { id: ao.id, for: 'draft' }); assert.equal((await run(ar, 'use', { id: ao.id, for: 'draft' })).asset_id, d1.asset_id, 'copied once'); await denied(gal(ar, 'use', { id: ao.id, for: 'studio' }));
  // the administrator's switches
  await denied(gal(st, 'people')); await denied(gal(ar, 'set', { who: ar.id, gallery: true, editor: true })); await denied(gal(boss, 'set', { who: bobId, gallery: true, editor: true }), 'not for a visitor'); await denied(gal(boss, 'set', { who: em.id, gallery: true, editor: true }));
  const all = await run(boss, 'people'); assert.equal(all.people.find((x) => x.id === st.id).pictures, 2); assert.ok(!all.people.some((x) => [em.id, bobId, bossId].includes(x.id))); await run(boss, 'set', { who: st.id, gallery: true, editor: false }); assert.deepEqual(await run(st, 'access'), { kind: 'student', gallery: true, editor: false });
  ok(await up(st, `${st.id}/f.png`)); await denied(gal(st, 'register', { path: `${st.id}/f.png`, original_id: o.id }), 'no editor'); await run(boss, 'set', { who: 'student', gallery: false, editor: false }); assert.equal((await run(st, 'access')).gallery, true, 'their own setting wins'); assert.equal((await run(s2, 'access')).gallery, false); await denied(gal(s2, 'list')); assert.equal((await run(ar, 'access')).editor, true);
  await run(boss, 'reset', { who: st.id }); await denied(gal(st, 'list')); assert.ok((await up(st, `${st.id}/g.png`)).error); assert.ok((await st.storage.from('gallery').download(p1)).error); await run(boss, 'set', { who: 'student', gallery: true, editor: true }); assert.equal((await run(st, 'list')).items.length, 2, 'the pictures are still there'); assert.equal(ok(await ar.functions.invoke('my-access', { body: {} })).my_gallery.gallery, true);
  await mysql(`UPDATE student_profiles SET status = 'suspended' WHERE user_id = '${s2.id}'`); assert.deepEqual(await run(s2, 'access'), none, 'not while suspended');
  assert.equal((await run(st, 'list')).limit, 300 * 1048576); await mysql(`UPDATE my_gallery_items SET size_bytes = 314572790 WHERE id = '${v.id}'`); ok(await up(st, `${st.id}/h.png`).then((r) => r.error ? { data: 1 } : r)); await denied(gal(st, 'register', { path: `${st.id}/h.png` }), 'the gallery is full'); await mysql(`UPDATE my_gallery_items SET size_bytes = 70 WHERE id = '${v.id}'`);
  assert.equal((await run(st, 'delete', { id: o.id })).deleted, 2); assert.equal((await run(st, 'list')).items.length, 0); assert.notEqual((await fetch(BASE + v.link)).status, 200); assert.equal((await fetch(u)).status, 200, 'the work keeps its copy');
  ok(await boss.functions.invoke('account-delete', { body: { action: 'delete', user_id: ar.id, confirm: 'DELETE' } })); assert.notEqual((await fetch(BASE + ao.link)).status, 200, 'gone with the account');
});

await step('Team: a submission is seen before and after, messages stay between their people, a deleted account leaves the records and cannot come back', async () => {
  const chat = (c, action, body = {}) => c.functions.invoke('team-chat', { body: { action, ...body } }); const del = (c, action, id, more = {}) => c.functions.invoke('account-delete', { body: { action, user_id: id, ...more } });
  ok(await manage(boss, { action: 'update', user_id: ninaId, category: 'design', actions: ['design.view', 'design.edit'] }));
  const key = 'design:contact'; const design = (title) => ({ v: 2, sections: [{ id: 'hero', type: 'builtin', key: 'hero', content: { title } }] }); ok(await boss.from('site_settings').upsert({ key, value: design('Old words') }));
  const rev = ok(await nina.functions.invoke('drafts', { body: { action: 'save', kind: 'site_settings', op: 'update', target_id: key, data: design('New words') } })).revision; ok(await nina.functions.invoke('drafts', { body: { action: 'submit', id: rev.id } }));
  const seen = async () => { const d = ok(await boss.functions.invoke('review', { body: { action: 'get', id: rev.id } })); return [d.before.sections[0].content.title, d.after.sections[0].content.title]; };
  assert.deepEqual(await seen(), ['Old words', 'New words']); ok(await boss.functions.invoke('review', { body: { action: 'approve', id: rev.id } })); assert.deepEqual(await seen(), ['Old words', 'New words'], 'also once it is published');
  await denied(nina.functions.invoke('review', { body: { action: 'direct' } }), 'administrator only');
  // messages
  await denied(chat(anon, 'list')); await denied(chat(bob, 'list'), 'not for visitors'); const mine = ok(await chat(nina, 'list')); assert.equal(mine.team.length, 0); const id = mine.chats.find((c) => c.kind === 'direct').id;
  const m = ok(await chat(nina, 'send', { chat: id, text: 'I changed the heading 🎨', about: rev.id })).message; assert.equal(m.about.id, rev.id); assert.equal(m.text, 'I changed the heading 🎨');
  assert.equal(ok(await chat(boss, 'start', { person: ninaId })).chat, id); assert.equal(ok(await chat(boss, 'open', { chat: id })).messages.at(-1).id, m.id); await denied(chat(bob, 'open', { chat: id }));
  await denied(chat(nina, 'group_save', { name: 'X', members: [ninaId] }), 'groups are the administrator’s'); const g = ok(await chat(boss, 'group_save', { name: 'Team', members: [ninaId] })); const gid = g.chat || g.id; ok(await chat(nina, 'send', { chat: gid, text: 'Hello all' }));
  const png = new Uint8Array(Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==', 'base64')).buffer; const asPng = { contentType: 'image/png' };
  ok(await nina.storage.from('chat').upload(`${id}/p.png`, png, asPng)); assert.ok((await bob.storage.from('chat').upload(`${id}/q.png`, png, asPng)).error); assert.ok((await bob.storage.from('chat').download(`${id}/p.png`)).error); assert.equal(ok(await chat(nina, 'send', { chat: id, files: [{ path: `${id}/p.png`, name: 'p.png' }] })).message.files.length, 1);
  assert.ok(!(await nina.from('team_messages').select('*')).data?.length, 'not through the data API');
  // deleting
  await denied(del(nina, 'delete', bobId, { confirm: 'DELETE' })); await denied(del(boss, 'delete', bossId, { confirm: 'DELETE' }), 'never an administrator'); await denied(del(boss, 'delete', ninaId), 'DELETE must be typed');
  assert.ok((await bob.from('profiles').update({ deleted_at: '2026-01-01T00:00:00Z' }).eq('id', bobId)).error, 'nobody marks themselves as deleted');
  const plan = ok(await del(boss, 'preview', ninaId)); assert.ok(plan.stays.some((x) => /approval/.test(x.label))); assert.equal(ok(await del(boss, 'delete', ninaId, { confirm: 'DELETE' })).records_kept, true);
  await denied(chat(nina, 'list'), 'signed out at once'); const p = ok(await boss.from('profiles').select('*').eq('id', ninaId))[0]; assert.equal(p.email, null); assert.match(p.full_name, /\(deleted account\)$/); assert.ok(p.deleted_at && !p.is_active); await denied(del(boss, 'delete', ninaId, { confirm: 'DELETE' }), 'only once');
  assert.deepEqual(await seen(), ['Old words', 'New words'], 'their work stays readable'); assert.equal(ok(await chat(boss, 'open', { chat: gid })).messages.at(-1).text, 'Hello all'); await denied(chat(boss, 'open', { chat: id }), 'the direct conversation is gone');
  const orders = ok(await boss.from('orders').select('id').eq('user_id', bobId)).length; ok(await del(boss, 'delete', bobId, { confirm: 'DELETE' })); assert.equal(ok(await boss.from('orders').select('id').eq('user_id', bobId)).length, orders, 'orders stay');
  ok(await boss.from('site_settings').delete().eq('key', key));
});

console.log(`${passed} checks passed`);
