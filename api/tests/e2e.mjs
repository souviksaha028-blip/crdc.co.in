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
    const msg = (list.messages || []).find((m) => Date.parse(m.Created) >= after);
    if (msg) return msg.Subject.match(/(\d{6})$/)[1];
    await new Promise((r) => setTimeout(r, 250));
  }
  throw new Error('no code email arrived');
};
let passed = 0;
const step = async (name, fn) => {
  try { await fn(); passed++; console.log('  ok  ', name); }
  catch (e) { console.log('  FAIL', name); console.log(e); process.exitCode = 1; throw e; }
};
const ok = (r) => { if (r.error) throw new Error(`${r.error.code || ''} ${r.error.message}`); return r.data; };

const anon = client(), alice = client(), bob = client(), admin = client();
const pw = 'correct horse 42';
let aliceId, bobId, serviceId, slot, bookingId, uploadPath;

await step('sign up two customers (auto-confirm) and sign in', async () => {
  aliceId = ok(await alice.auth.signUp({ email: 'alice@example.com', password: pw, options: { data: { full_name: 'Alice' } } })).user.id;
  bobId = ok(await bob.auth.signUp({ email: 'bob@example.com', password: pw })).user.id;
  const s = ok(await alice.auth.signInWithPassword({ email: 'alice@example.com', password: pw }));
  assert.equal(s.user.id, aliceId);
  assert.equal(s.user.user_metadata.full_name, 'Alice');
  const u = ok(await alice.auth.getUser());
  assert.equal(u.user.email, 'alice@example.com');
});

await step('wrong password and duplicate sign-up are refused safely', async () => {
  const r = await anon.auth.signInWithPassword({ email: 'alice@example.com', password: 'nope-nope' });
  assert.equal(r.error?.code, 'invalid_credentials');
  const d = await anon.auth.signUp({ email: 'alice@example.com', password: pw });
  assert.equal(d.error, null);                     // no hint that the address has an account
  assert.equal(d.data.session, null);
});

await step('profile row exists; customers see only their own', async () => {
  const mine = ok(await alice.from('profiles').select('id, full_name, role'));
  assert.deepEqual(mine, [{ id: aliceId, full_name: 'Alice', role: 'customer' }]);
  const none = ok(await anon.from('profiles').select('id'));
  assert.equal(none.length, 0);
});

await step('a customer cannot make themselves admin', async () => {
  await alice.from('profiles').update({ role: 'admin' }).eq('id', aliceId);
  const me = ok(await alice.from('profiles').select('role').eq('id', aliceId).single());
  assert.equal(me.role, 'customer');
});

await step('make an admin (database), admin signs in and sees everyone', async () => {
  ok(await admin.auth.signUp({ email: 'admin@example.com', password: pw }));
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
  const s = ok(await dave.auth.signUp({ email: 'dave@example.com', password: pw }));
  const token = s.session.access_token;

  assert.equal((await api('register/options', {})).status, 401, 'adding a passkey needs a signed-in account');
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

  // Dave becomes staff: a passkey sign-in needs no emailed code (the device checked face/finger)
  await mysql("UPDATE profiles SET role = 'admin' WHERE email = 'dave@example.com'");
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

await step('admin adds staff by email and picks their sections; staff can do only those', async () => {
  const boss = client();
  ok(await boss.auth.signUp({ email: 'erin@example.com', password: pw }));
  await mysql("UPDATE profiles SET role = 'admin' WHERE email = 'erin@example.com'");
  const t0 = Date.now() - 2000;
  assert.equal((await boss.auth.signInWithPassword({ email: 'erin@example.com', password: pw })).error?.code, 'mfa_required');
  ok(await boss.auth.verifyOtp({ email: 'erin@example.com', token: await codeFor('erin@example.com', t0), type: 'email' }));

  const notAdmin = await alice.functions.invoke('staff-invite', { body: { email: 'x@example.com', permissions: [] } });
  assert.ok(notAdmin.error, 'only an admin can add staff');
  const t1 = Date.now() - 1000;
  const r = ok(await boss.functions.invoke('staff-invite', { body: { email: 'Frank@Example.com', full_name: 'Frank', permissions: ['bookings', 'nonsense'] } }));
  assert.equal(r.created, true);
  assert.deepEqual(r.permissions, ['bookings']);

  // Frank opens the emailed link, which signs him in, and chooses a password
  let html = '';
  for (let i = 0; i < 20 && !html; i++) {
    const list = await (await fetch(`${MAIL}/api/v1/search?query=${encodeURIComponent('to:frank@example.com')}`)).json();
    const m = (list.messages || []).find((x) => Date.parse(x.Created) >= t1 && /staff account/.test(x.Subject));
    if (m) html = (await (await fetch(`${MAIL}/api/v1/message/${m.ID}`)).json()).HTML; else await new Promise((res) => setTimeout(res, 250));
  }
  const link = html.match(/href="([^"]*\/api\/auth\/v1\/verify[^"]*)"/)[1].replace(/&amp;/g, '&');
  const loc = (await fetch(link, { redirect: 'manual' })).headers.get('location');
  const h = new URLSearchParams(loc.split('#')[1]);
  assert.equal(h.get('type'), 'recovery');
  const frank = client();
  ok(await frank.auth.setSession({ access_token: h.get('access_token'), refresh_token: h.get('refresh_token') }));
  ok(await frank.auth.updateUser({ password: 'frank password 1' }));
  const me = ok(await frank.from('profiles').select('role, permissions').eq('email', 'frank@example.com').single());
  assert.deepEqual(me, { role: 'staff', permissions: 'bookings' });

  // Bookings: yes. Prices: no, until the admin ticks it.
  ok(await frank.from('availability_rules').select('id'));
  const before = ok(await frank.from('services').update({ title: 'Changed by Frank' }).eq('id', serviceId).select());
  assert.equal(before.length, 0, 'no pricing access yet');
  const self = await frank.from('profiles').update({ permissions: 'bookings,pricing,settings' }).eq('email', 'frank@example.com');
  assert.ok(self.error, 'staff cannot give themselves more access');
  ok(await boss.from('profiles').update({ permissions: 'bookings,pricing' }).eq('email', 'frank@example.com'));
  const after = ok(await frank.from('services').update({ title: 'Consultation' }).eq('id', serviceId).select());
  assert.equal(after.length, 1, 'pricing access works once given');

  // Remove access: back to a customer
  ok(await boss.from('profiles').update({ role: 'customer', permissions: null }).eq('email', 'frank@example.com'));
  assert.equal(ok(await frank.from('services').update({ title: 'x' }).eq('id', serviceId).select()).length, 0);
  // Inviting someone who already has an account keeps their password
  const again = ok(await boss.functions.invoke('staff-invite', { body: { email: 'frank@example.com', designation: 'Writer', staff_type: 'collaborator', permissions: ['content:own'] } }));
  assert.equal(again.created, false);
  assert.equal(await mysql("SELECT CONCAT_WS('|', role, permissions, designation, staff_type) FROM profiles WHERE email = 'frank@example.com'"), 'staff|content:own|Writer|collaborator');
  assert.ok((await frank.from('profiles').update({ designation: 'Director' }).eq('email', 'frank@example.com')).error, 'staff cannot change their own designation');

  // "Own posts only": Frank adds, edits and deletes his posts, but cannot touch or see others' drafts
  const theirs = ok(await boss.from('entries').insert({ collection: 'journal', slug: 'boss-draft', title: 'Boss draft', status: 'draft' }).select().single());
  const frankId = await mysql("SELECT id FROM profiles WHERE email = 'frank@example.com'");
  const mine = ok(await frank.from('entries').insert({ collection: 'journal', slug: 'frank-post', title: 'Frank post', status: 'draft', author_id: frankId }).select().single());
  assert.equal((await frank.from('entries').insert({ collection: 'journal', slug: 'fake', title: 'x', status: 'draft', author_id: theirs.author_id || 'x' })).error != null, true, 'cannot post as someone else');
  assert.equal(ok(await frank.from('entries').update({ title: 'Frank post 2' }).eq('id', mine.id).select()).length, 1);
  assert.equal(ok(await frank.from('entries').update({ title: 'Hacked' }).eq('id', theirs.id).select()).length, 0, 'cannot edit others\' posts');
  assert.equal(ok(await frank.from('entries').select('id').eq('id', theirs.id)).length, 0, 'cannot see others\' drafts');
  assert.ok((await frank.from('entries').update({ author_id: theirs.author_id }).eq('id', mine.id)).error, 'cannot hand a post to someone else');
  ok(await frank.from('entries').delete().eq('id', theirs.id));
  assert.equal(await mysql(`SELECT COUNT(*) FROM entries WHERE id = '${theirs.id}'`), '1', 'cannot delete others\' posts');
  ok(await frank.from('entries').delete().eq('id', mine.id));
  assert.equal(await mysql(`SELECT COUNT(*) FROM entries WHERE id = '${mine.id}'`), '0');
  // "All posts": now he can edit the boss's draft
  ok(await boss.from('profiles').update({ permissions: 'content' }).eq('email', 'frank@example.com'));
  assert.equal(ok(await frank.from('entries').update({ title: 'Edited by Frank' }).eq('id', theirs.id).select()).length, 1);
});

console.log(`${passed} checks passed`);
