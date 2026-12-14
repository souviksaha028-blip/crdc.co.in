// FILE #910 · Server: public form submit (with captcha) · see docs/FILE-MAP.md
// POST /functions/v1/submit-form   (deploy with --no-verify-jwt)
// Public form submissions protected by Cloudflare Turnstile (CAPTCHA).
//   { type: 'request', captcha_token, kind, name, email, phone?, subject?, data?, attachments? }
//   { type: 'newsletter', captcha_token, email, source? }
// The token is verified with Cloudflare on the server BEFORE anything is stored.
// The database still applies its own checks (spam limit, sizes, status).
import { handle, json, admin, env, HttpError } from '../_shared/util.ts';

const KINDS = ['commission', 'material', 'collaboration', 'research_submission', 'fellowship', 'enquiry', 'artwork_enquiry', 'interview'];
const text = (v: unknown, max: number) => (v === undefined || v === null ? null : String(v).trim().slice(0, max) || null);

async function verifyTurnstile(token: string, ip: string | null) {
  if (!token) throw new HttpError(400, 'Please complete the security check.');
  const form = new FormData();
  form.append('secret', env('TURNSTILE_SECRET_KEY'));
  form.append('response', token);
  if (ip) form.append('remoteip', ip);
  const res = await fetch('https://challenges.cloudflare.com/turnstile/v0/siteverify', { method: 'POST', body: form });
  const out = await res.json().catch(() => ({}));
  if (!out.success) {
    console.warn('[crdc] turnstile rejected', out['error-codes']);
    throw new HttpError(403, 'The security check failed or expired. Please try again.');
  }
}

/** The signed-in user, if the caller sent a real session (visitors send only the anon key). */
async function optionalUser(req: Request) {
  const token = (req.headers.get('Authorization') ?? '').replace(/^Bearer\s+/i, '');
  if (!token) return null;
  const { data } = await admin().auth.getUser(token);
  return data?.user ?? null;
}

Deno.serve(handle(async (req) => {
  const body = await req.json();
  const ip = (req.headers.get('cf-connecting-ip') ?? req.headers.get('x-forwarded-for') ?? '').split(',')[0].trim() || null;
  await verifyTurnstile(String(body.captcha_token ?? ''), ip);
  const db = admin();

  if (body.type === 'newsletter') {
    const email = text(body.email, 320);
    if (!email) throw new HttpError(400, 'Please enter your email address.');
    const { error } = await db.from('newsletter_subscribers').insert({ email, source: text(body.source, 60) });
    if (error && !/duplicate|unique/i.test(error.message)) throw new HttpError(400, error.message);
    return json(req, { ok: true });
  }

  if (body.type === 'request') {
    if (!KINDS.includes(body.kind)) throw new HttpError(400, 'Unknown form');
    const user = await optionalUser(req);
    // Attachments must be files this visitor uploaded: their own folder, or the anonymous folder.
    const folder = user ? user.id : 'anon';
    const attachments = (Array.isArray(body.attachments) ? body.attachments : []).slice(0, 10)
      .filter((a: { path?: unknown }) => typeof a?.path === 'string' && a.path.startsWith(folder + '/') && !a.path.includes('..'))
      .map((a: { path: string; name?: unknown; size?: unknown; type?: unknown }) => ({ path: a.path, name: text(a.name, 200), size: Number(a.size) || 0, type: text(a.type, 100) }));
    const data = body.data && typeof body.data === 'object' && !Array.isArray(body.data) ? body.data : {};
    const id = crypto.randomUUID();
    const { error } = await db.from('requests').insert({
      id, kind: body.kind, user_id: user?.id ?? null,
      name: text(body.name, 200), email: text(body.email, 320), phone: text(body.phone, 40), subject: text(body.subject, 300),
      data, attachments,
    });
    if (error) throw new HttpError(400, error.message);
    return json(req, { id });
  }

  throw new HttpError(400, 'Unknown submission type');
}));
