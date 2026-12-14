// FILE #911 · Server helper: common · see docs/FILE-MAP.md
// Shared helpers for CRDC Edge Functions (Deno).
import { createClient, type SupabaseClient } from 'npm:@supabase/supabase-js@2.120.0';

export const env = (k: string, required = true): string => {
  const v = Deno.env.get(k) ?? '';
  if (!v && required) throw new HttpError(500, `Server is not configured: missing ${k}`);
  return v;
};

export class HttpError extends Error {
  constructor(public status: number, message: string) { super(message); }
}

// CORS: only the site's own origin(s) may call these functions from a browser.
const allowed = () => (Deno.env.get('ALLOWED_ORIGINS') ?? Deno.env.get('SITE_URL') ?? '*').split(',').map((s) => s.trim());
export const cors = (req: Request) => {
  const origin = req.headers.get('origin') ?? '';
  const list = allowed();
  const allow = list.includes('*') ? '*' : list.includes(origin) ? origin : list[0];
  return {
    'Access-Control-Allow-Origin': allow,
    'Access-Control-Allow-Headers': 'authorization, x-client-info, apikey, content-type',
    'Access-Control-Allow-Methods': 'POST, OPTIONS',
    Vary: 'Origin',
  };
};

export const json = (req: Request, body: unknown, status = 200) =>
  new Response(JSON.stringify(body), { status, headers: { ...cors(req), 'Content-Type': 'application/json' } });

/** Wrap a handler with CORS, JSON errors and consistent logging. */
export const handle = (fn: (req: Request) => Promise<Response>) => async (req: Request) => {
  if (req.method === 'OPTIONS') return new Response('ok', { headers: cors(req) });
  try {
    if (req.method !== 'POST') throw new HttpError(405, 'Method not allowed');
    return await fn(req);
  } catch (e) {
    const status = e instanceof HttpError ? e.status : 400;
    let message = e instanceof Error ? e.message : String(e);
    // Postgres errors from our functions carry user-safe messages
    if (typeof e === 'object' && e && 'message' in e) message = String((e as { message: string }).message);
    console.error('[crdc]', status, message);
    return json(req, { error: message.replace(/^SLOT_UNAVAILABLE:\s*/, ''), code: message.startsWith('SLOT_UNAVAILABLE') ? 'SLOT_UNAVAILABLE' : undefined }, status);
  }
};

/** Service-role client: bypasses RLS. Use only after authorising the caller. */
export const admin = (): SupabaseClient =>
  createClient(env('SUPABASE_URL'), env('SUPABASE_SERVICE_ROLE_KEY'), { auth: { persistSession: false } });

/** Client acting as the calling user (RLS applies). */
export const asUser = (req: Request): SupabaseClient =>
  createClient(env('SUPABASE_URL'), env('SUPABASE_ANON_KEY'), {
    auth: { persistSession: false },
    global: { headers: { Authorization: req.headers.get('Authorization') ?? '' } },
  });

export async function requireUser(req: Request) {
  const token = (req.headers.get('Authorization') ?? '').replace(/^Bearer\s+/i, '');
  if (!token) throw new HttpError(401, 'Please sign in to continue');
  const { data, error } = await admin().auth.getUser(token);
  if (error || !data.user) throw new HttpError(401, 'Your session has expired. Please sign in again.');
  return data.user;
}

export async function requirePerm(req: Request, perm: string) {
  const user = await requireUser(req);
  const { data } = await asUser(req).rpc('has_perm', { p: perm });
  if (data !== true) throw new HttpError(403, 'You do not have permission for this action');
  return user;
}

export const must = <T>(r: { data: T | null; error: { message: string } | null }): T => {
  if (r.error) throw new HttpError(400, r.error.message);
  return r.data as T;
};

export const rupees = (paise: number, currency = 'INR') =>
  new Intl.NumberFormat('en-IN', { style: 'currency', currency }).format((paise ?? 0) / 100);

export const istTime = (iso: string, tz = 'Asia/Kolkata') =>
  new Intl.DateTimeFormat('en-IN', { dateStyle: 'full', timeStyle: 'short', timeZone: tz }).format(new Date(iso));

export const esc = (s: unknown) => String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]!));
