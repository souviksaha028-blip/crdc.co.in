-- FILE #901 · Database tables, security rules, booking slots · see docs/FILE-MAP.md
-- ============================================================================
-- CRDC — Database schema (Supabase / PostgreSQL 15+)
-- ----------------------------------------------------------------------------
-- Run once in the Supabase SQL editor (or `supabase db push`). Safe to re-run:
-- objects are created with IF NOT EXISTS / OR REPLACE where possible.
--
-- Security model
--   * Every table has Row Level Security enabled.
--   * Visitors (anon) can read published content and submit enquiries.
--   * Customers (authenticated) can read and act on their own records only.
--   * Staff roles (staff, editor, manager, admin) get permissions through
--     role_permissions; admin has everything. Roles live in profiles.role and
--     can only be changed by an admin.
--   * Money-moving operations (booking holds, payment confirmation, orders,
--     quotation payments) run in SECURITY DEFINER functions that only the
--     service_role (Edge Functions) may execute. Prices are always read from
--     the database, never trusted from the browser.
-- ============================================================================

create extension if not exists pgcrypto;

-- ---------------------------------------------------------------- helpers --
create or replace function public.touch_updated_at() returns trigger language plpgsql as $$
begin new.updated_at := now(); return new; end $$;

create or replace function public.short_code(prefix text) returns text language sql volatile security definer set search_path = public, extensions as $$
  select prefix || '-' || to_char(now() at time zone 'Asia/Kolkata', 'YY') || '-' || upper(substr(encode(gen_random_bytes(5), 'hex'), 1, 7))
$$;

-- ------------------------------------------------------- roles & profiles --
create table if not exists public.role_permissions (
  role text not null check (role in ('staff', 'editor', 'manager', 'admin')),
  perm text not null check (perm in ('content', 'bookings', 'shop', 'pricing', 'customers', 'analytics', 'settings', 'requests', 'education')),
  primary key (role, perm)
);
insert into public.role_permissions(role, perm) values
  ('admin','content'),('admin','bookings'),('admin','shop'),('admin','pricing'),('admin','customers'),('admin','analytics'),('admin','settings'),('admin','requests'),('admin','education'),
  ('manager','bookings'),('manager','shop'),('manager','pricing'),('manager','customers'),('manager','analytics'),('manager','requests'),('manager','education'),
  ('editor','content'),('editor','analytics'),
  ('staff','bookings'),('staff','requests')
on conflict do nothing;

create table if not exists public.profiles (
  id uuid primary key references auth.users(id) on delete cascade,
  email text,
  full_name text,
  phone text,
  country text,
  timezone text default 'Asia/Kolkata',
  address jsonb not null default '{}'::jsonb,
  role text not null default 'customer' check (role in ('customer', 'staff', 'editor', 'manager', 'admin')),
  marketing_opt_in boolean not null default false,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);
create index if not exists profiles_email_idx on public.profiles (lower(email));

create or replace function public.current_role_name() returns text language sql stable security definer set search_path = public as $$
  select coalesce((select role from public.profiles where id = auth.uid()), 'anon')
$$;
create or replace function public.is_staff() returns boolean language sql stable security definer set search_path = public as $$
  select coalesce((select role <> 'customer' from public.profiles where id = auth.uid()), false)
$$;
create or replace function public.is_admin() returns boolean language sql stable security definer set search_path = public as $$
  select coalesce((select role = 'admin' from public.profiles where id = auth.uid()), false)
$$;
create or replace function public.has_perm(p text) returns boolean language sql stable security definer set search_path = public as $$
  select exists (select 1 from public.profiles pr join public.role_permissions rp on rp.role = pr.role
                 where pr.id = auth.uid() and rp.perm = p)
$$;

-- New auth users get a profile automatically
create or replace function public.handle_new_user() returns trigger language plpgsql security definer set search_path = public as $$
begin
  insert into public.profiles (id, email, full_name, phone)
  values (new.id, new.email, new.raw_user_meta_data->>'full_name', new.raw_user_meta_data->>'phone')
  on conflict (id) do nothing;
  return new;
end $$;
drop trigger if exists on_auth_user_created on auth.users;
create trigger on_auth_user_created after insert on auth.users for each row execute function public.handle_new_user();

-- Only admins may change roles; email is kept in sync by the server
-- SECURITY INVOKER on purpose: current_user must be the caller's role, not the owner
create or replace function public.profiles_guard() returns trigger language plpgsql set search_path = public as $$
begin
  if new.role is distinct from old.role and not public.is_admin() and current_user not in ('postgres', 'service_role', 'supabase_admin') then
    raise exception 'Only an administrator can change roles';
  end if;
  new.updated_at := now();
  return new;
end $$;
drop trigger if exists profiles_guard on public.profiles;
create trigger profiles_guard before update on public.profiles for each row execute function public.profiles_guard();

-- --------------------------------------------------------------- settings --
create table if not exists public.site_settings (
  key text primary key,
  value jsonb not null default '{}'::jsonb,
  updated_at timestamptz not null default now(),
  updated_by uuid references auth.users(id) on delete set null
);

-- ---------------------------------------------------------------- entries --
-- One flexible table for journal, research, concepts, gallery, publications,
-- exhibitions, timeline, encyclopedia, library, interviews and FAQs.
create table if not exists public.entries (
  id uuid primary key default gen_random_uuid(),
  collection text not null check (collection ~ '^[a-z][a-z0-9_-]{1,40}$'),
  slug text not null check (slug ~ '^[a-z0-9][a-z0-9-]{0,120}$'),
  title text not null,
  subtitle text,
  summary text,
  body text,
  cover text,
  gallery jsonb not null default '[]'::jsonb,
  tags text[] not null default '{}',
  category text,
  data jsonb not null default '{}'::jsonb,
  status text not null default 'draft' check (status in ('draft', 'scheduled', 'published', 'archived')),
  publish_at timestamptz,
  sort integer not null default 0,
  author_id uuid references auth.users(id) on delete set null,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  unique (collection, slug)
);
create index if not exists entries_collection_idx on public.entries (collection, status, publish_at desc);
drop trigger if exists entries_touch on public.entries;
create trigger entries_touch before update on public.entries for each row execute function public.touch_updated_at();

-- Scheduled posts become public automatically once publish_at has passed.
create or replace function public.entry_is_public(e public.entries) returns boolean language sql stable as $$
  select e.status in ('published', 'scheduled') and coalesce(e.publish_at, e.created_at) <= now()
$$;

-- ------------------------------------------------------------ consultancy --
create table if not exists public.service_categories (
  id uuid primary key default gen_random_uuid(),
  slug text unique not null,
  title text not null,
  summary text,
  body text,
  image text,
  is_active boolean not null default true,
  sort integer not null default 0
);

create table if not exists public.services (
  id uuid primary key default gen_random_uuid(),
  category text references public.service_categories(slug) on update cascade on delete set null,
  slug text unique not null,
  title text not null,
  summary text,
  body text,
  image text,
  duration_min integer not null default 60 check (duration_min between 10 and 600),
  pricing_type text not null default 'fixed' check (pricing_type in ('fixed', 'hourly', 'quote')),
  price_paise integer check (price_paise >= 0),
  hourly_rate_paise integer check (hourly_rate_paise >= 0),
  special_price_paise integer check (special_price_paise >= 0),
  discount_percent numeric(5,2) not null default 0 check (discount_percent between 0 and 100),
  deposit_percent numeric(5,2) not null default 100 check (deposit_percent between 1 and 100),
  currency text not null default 'INR',
  modes text[] not null default '{online,in_person}',
  requires_approval boolean not null default false,
  max_per_day integer check (max_per_day > 0),
  buffer_min integer check (buffer_min >= 0),
  is_active boolean not null default true,
  sort integer not null default 0,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);
drop trigger if exists services_touch on public.services;
create trigger services_touch before update on public.services for each row execute function public.touch_updated_at();

-- Effective price in paise for one session (special price → discount → hourly)
create or replace function public.service_price(s public.services) returns integer language sql stable as $$
  select case
    when s.pricing_type = 'quote' then null
    when s.pricing_type = 'hourly' then round(coalesce(s.special_price_paise, s.hourly_rate_paise * s.duration_min / 60.0) * (1 - s.discount_percent / 100.0))::int
    else round(coalesce(s.special_price_paise, s.price_paise) * (1 - s.discount_percent / 100.0))::int
  end
$$;
-- Amount charged at booking (deposit percentage of the effective price)
create or replace function public.service_charge(s public.services) returns integer language sql stable as $$
  select round(public.service_price(s) * s.deposit_percent / 100.0)::int
$$;

-- ----------------------------------------------------- availability rules --
create table if not exists public.booking_settings (
  id integer primary key default 1 check (id = 1),
  timezone text not null default 'Asia/Kolkata',
  slot_interval_min integer not null default 30 check (slot_interval_min between 5 and 240),
  buffer_min integer not null default 15 check (buffer_min >= 0),
  max_per_day integer not null default 6 check (max_per_day > 0),
  min_notice_hours integer not null default 24 check (min_notice_hours >= 0),
  max_advance_days integer not null default 90 check (max_advance_days > 0),
  hold_minutes integer not null default 15 check (hold_minutes between 5 and 120),
  cancel_hours integer not null default 48,
  reschedule_hours integer not null default 24,
  daily_breaks jsonb not null default '[{"start":"13:00","end":"14:00"}]'::jsonb,
  auto_refund boolean not null default false,
  updated_at timestamptz not null default now()
);
insert into public.booking_settings (id) values (1) on conflict do nothing;

create table if not exists public.availability_rules (
  id uuid primary key default gen_random_uuid(),
  weekday smallint not null check (weekday between 0 and 6),   -- 0 = Sunday
  start_time time not null,
  end_time time not null,
  is_active boolean not null default true,
  check (end_time > start_time)
);
insert into public.availability_rules (weekday, start_time, end_time)
select d, '10:00', '18:00' from generate_series(1, 6) d
where not exists (select 1 from public.availability_rules);

create table if not exists public.availability_exceptions (
  id uuid primary key default gen_random_uuid(),
  date date not null,
  kind text not null check (kind in ('blocked', 'holiday', 'custom')),
  start_time time,
  end_time time,
  note text,
  check (kind <> 'custom' or (start_time is not null and end_time is not null and end_time > start_time))
);
create index if not exists availability_exceptions_date_idx on public.availability_exceptions (date);

-- --------------------------------------------------------------- bookings --
create table if not exists public.bookings (
  id uuid primary key default gen_random_uuid(),
  code text unique not null default public.short_code('CRDC-B'),
  user_id uuid not null references auth.users(id) on delete restrict,
  service_id uuid not null references public.services(id) on delete restrict,
  service_title text,
  mode text not null check (mode in ('online', 'in_person')),
  starts_at timestamptz not null,
  ends_at timestamptz not null,
  blocked_until timestamptz not null,
  customer_name text not null,
  customer_email text not null,
  customer_phone text,
  customer_timezone text,
  requirement text,
  attachments jsonb not null default '[]'::jsonb,
  amount_paise integer not null default 0,
  currency text not null default 'INR',
  status text not null default 'pending_payment' check (status in ('pending_payment', 'pending_approval', 'confirmed', 'completed', 'cancelled', 'expired', 'rejected', 'no_show')),
  payment_status text not null default 'unpaid' check (payment_status in ('unpaid', 'paid', 'refund_pending', 'refunded', 'not_required')),
  hold_expires_at timestamptz,
  meeting_link text,
  admin_notes text,
  cancel_reason text,
  cancelled_at timestamptz,
  rescheduled_from timestamptz,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  check (ends_at > starts_at),
  -- The database itself refuses overlapping active bookings: no double booking,
  -- even if two customers pay at the same instant.
  constraint bookings_no_overlap exclude using gist (tstzrange(starts_at, blocked_until, '[)') with &&)
    where (status in ('pending_payment', 'pending_approval', 'confirmed'))
);
create index if not exists bookings_user_idx on public.bookings (user_id, starts_at desc);
create index if not exists bookings_time_idx on public.bookings (starts_at);
drop trigger if exists bookings_touch on public.bookings;
create trigger bookings_touch before update on public.bookings for each row execute function public.touch_updated_at();

create or replace function public.booking_is_active(b public.bookings) returns boolean language sql stable as $$
  select b.status in ('pending_approval', 'confirmed') or (b.status = 'pending_payment' and b.hold_expires_at > now())
$$;

-- --------------------------------------------------------------- artworks --
create table if not exists public.artworks (
  id uuid primary key default gen_random_uuid(),
  slug text unique not null,
  title text not null,
  year integer,
  medium text,
  dimensions text,
  material text,
  concept text,
  description text,
  category text,
  series text,
  images jsonb not null default '[]'::jsonb,
  price_paise integer check (price_paise >= 0),
  price_mode text not null default 'on_request' check (price_mode in ('fixed', 'on_request', 'contact')),
  currency text not null default 'INR',
  availability text not null default 'available' check (availability in ('available', 'reserved', 'sold', 'not_for_sale')),
  reserved_until timestamptz,
  shipping_info text,
  shipping_paise integer not null default 0 check (shipping_paise >= 0),
  coa boolean not null default true,
  edition text,
  featured boolean not null default false,
  sort integer not null default 0,
  status text not null default 'draft' check (status in ('draft', 'published', 'archived')),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  check (price_mode <> 'fixed' or price_paise is not null)
);
drop trigger if exists artworks_touch on public.artworks;
create trigger artworks_touch before update on public.artworks for each row execute function public.touch_updated_at();

create table if not exists public.orders (
  id uuid primary key default gen_random_uuid(),
  code text unique not null default public.short_code('CRDC-O'),
  user_id uuid not null references auth.users(id) on delete restrict,
  status text not null default 'pending_payment' check (status in ('pending_payment', 'paid', 'processing', 'shipped', 'delivered', 'cancelled', 'refunded', 'expired')),
  items jsonb not null default '[]'::jsonb,
  subtotal_paise integer not null default 0,
  shipping_paise integer not null default 0,
  total_paise integer not null default 0,
  currency text not null default 'INR',
  shipping_address jsonb not null default '{}'::jsonb,
  tracking jsonb not null default '{}'::jsonb,
  notes text,
  paid_at timestamptz,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);
create index if not exists orders_user_idx on public.orders (user_id, created_at desc);
drop trigger if exists orders_touch on public.orders;
create trigger orders_touch before update on public.orders for each row execute function public.touch_updated_at();

-- ------------------------------------------- requests (commissions etc.) --
create table if not exists public.requests (
  id uuid primary key default gen_random_uuid(),
  code text unique not null default public.short_code('CRDC-R'),
  kind text not null check (kind in ('commission', 'material', 'collaboration', 'research_submission', 'fellowship', 'enquiry', 'artwork_enquiry', 'interview')),
  user_id uuid references auth.users(id) on delete set null,
  name text not null check (length(name) between 1 and 200),
  email text not null check (email ~* '^[^@\s]+@[^@\s]+\.[^@\s]+$'),
  phone text,
  subject text,
  data jsonb not null default '{}'::jsonb,
  attachments jsonb not null default '[]'::jsonb,
  status text not null default 'new' check (status in ('new', 'reviewing', 'quoted', 'accepted', 'in_progress', 'completed', 'declined', 'closed')),
  admin_notes text,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);
create index if not exists requests_kind_idx on public.requests (kind, status, created_at desc);
drop trigger if exists requests_touch on public.requests;
create trigger requests_touch before update on public.requests for each row execute function public.touch_updated_at();

-- Bot protection (CAPTCHA). When site_settings 'security'.captcha_required is
-- true, visitors can no longer insert form submissions or newsletter sign-ups
-- directly: they must go through the submit-form Edge Function, which checks a
-- Cloudflare Turnstile token on the server first. Off by default.
create or replace function public.captcha_required() returns boolean language sql stable security definer set search_path = public as $$
  select coalesce((select (value->>'captcha_required')::boolean from public.site_settings where key = 'security'), false)
$$;

-- Spam protection: limit submissions per email address and size of payload
create or replace function public.requests_guard() returns trigger language plpgsql security definer set search_path = public as $$
begin
  if (select count(*) from public.requests where lower(email) = lower(new.email) and created_at > now() - interval '1 hour') >= 5 then
    raise exception 'Too many submissions. Please try again later.';
  end if;
  if pg_column_size(new.data) > 20000 then raise exception 'Submission is too large'; end if;
  if jsonb_array_length(new.attachments) > 10 then raise exception 'Too many attachments'; end if;
  if not public.is_staff() then new.status := 'new'; new.admin_notes := null; end if;
  return new;
end $$;
drop trigger if exists requests_guard on public.requests;
create trigger requests_guard before insert on public.requests for each row execute function public.requests_guard();

create table if not exists public.quotes (
  id uuid primary key default gen_random_uuid(),
  number text unique not null default public.short_code('CRDC-Q'),
  request_id uuid not null references public.requests(id) on delete cascade,
  user_id uuid references auth.users(id) on delete set null,
  title text,
  items jsonb not null default '[]'::jsonb,        -- [{label, category, amount_paise}]
  subtotal_paise integer not null default 0,
  discount_paise integer not null default 0,
  total_paise integer not null default 0 check (total_paise >= 0),
  deposit_paise integer not null default 0 check (deposit_paise >= 0),
  currency text not null default 'INR',
  message text,
  valid_until date,
  status text not null default 'draft' check (status in ('draft', 'sent', 'accepted', 'deposit_paid', 'paid', 'declined', 'expired', 'cancelled')),
  sent_at timestamptz,
  accepted_at timestamptz,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  check (deposit_paise <= total_paise)
);
drop trigger if exists quotes_touch on public.quotes;
create trigger quotes_touch before update on public.quotes for each row execute function public.touch_updated_at();

-- Server-side recalculation of quotation totals from the line items
create or replace function public.quotes_calc() returns trigger language plpgsql as $$
begin
  new.subtotal_paise := coalesce((select sum((i->>'amount_paise')::int) from jsonb_array_elements(new.items) i), 0);
  new.total_paise := greatest(new.subtotal_paise - coalesce(new.discount_paise, 0), 0);
  if new.deposit_paise > new.total_paise then new.deposit_paise := new.total_paise; end if;
  if new.status = 'sent' and new.sent_at is null then new.sent_at := now(); end if;
  return new;
end $$;
drop trigger if exists quotes_calc on public.quotes;
create trigger quotes_calc before insert or update on public.quotes for each row execute function public.quotes_calc();

-- --------------------------------------------------------------- courses --
create table if not exists public.courses (
  id uuid primary key default gen_random_uuid(),
  slug text unique not null,
  title text not null,
  category text,
  summary text,
  body text,
  image text,
  starts_on date,
  ends_on date,
  schedule text,
  mode text not null default 'in_person' check (mode in ('online', 'in_person', 'hybrid')),
  location text,
  fee_paise integer not null default 0 check (fee_paise >= 0),
  seats integer check (seats > 0),
  status text not null default 'draft' check (status in ('draft', 'published', 'closed', 'archived')),
  sort integer not null default 0,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);
drop trigger if exists courses_touch on public.courses;
create trigger courses_touch before update on public.courses for each row execute function public.touch_updated_at();

create table if not exists public.course_registrations (
  id uuid primary key default gen_random_uuid(),
  code text unique not null default public.short_code('CRDC-E'),
  course_id uuid not null references public.courses(id) on delete cascade,
  user_id uuid not null references auth.users(id) on delete cascade,
  name text not null,
  email text not null,
  phone text,
  status text not null default 'interest' check (status in ('interest', 'pending_payment', 'confirmed', 'waitlist', 'cancelled', 'expired')),
  amount_paise integer not null default 0,
  hold_expires_at timestamptz,
  created_at timestamptz not null default now()
);
create unique index if not exists course_reg_unique on public.course_registrations (course_id, user_id) where status in ('interest', 'pending_payment', 'confirmed', 'waitlist');

-- -------------------------------------------------- payments & invoices --
create table if not exists public.payments (
  id uuid primary key default gen_random_uuid(),
  user_id uuid references auth.users(id) on delete set null,
  purpose text not null check (purpose in ('booking', 'order', 'quote', 'course')),
  ref_id uuid not null,
  part text,                                   -- 'deposit' | 'balance' for quotations
  amount_paise integer not null check (amount_paise > 0),
  currency text not null default 'INR',
  razorpay_order_id text unique,
  razorpay_payment_id text unique,
  status text not null default 'created' check (status in ('created', 'paid', 'failed', 'refund_pending', 'refunded')),
  method text,
  raw jsonb,
  created_at timestamptz not null default now(),
  paid_at timestamptz
);
create index if not exists payments_ref_idx on public.payments (purpose, ref_id);

create sequence if not exists public.invoice_seq;
create table if not exists public.invoices (
  id uuid primary key default gen_random_uuid(),
  number text unique not null,
  user_id uuid references auth.users(id) on delete set null,
  payment_id uuid unique references public.payments(id) on delete restrict,
  purpose text not null,
  ref_id uuid,
  billed_to jsonb not null default '{}'::jsonb,
  items jsonb not null default '[]'::jsonb,
  total_paise integer not null,
  currency text not null default 'INR',
  issued_at timestamptz not null default now()
);

-- ------------------------------------------------- notifications & misc --
create table if not exists public.notifications (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references auth.users(id) on delete cascade,
  title text not null,
  body text,
  link text,
  read_at timestamptz,
  created_at timestamptz not null default now()
);
create index if not exists notifications_user_idx on public.notifications (user_id, created_at desc);

create table if not exists public.newsletter_subscribers (
  id uuid primary key default gen_random_uuid(),
  email text unique not null check (email ~* '^[^@\s]+@[^@\s]+\.[^@\s]+$'),
  name text,
  source text,
  created_at timestamptz not null default now(),
  unsubscribed_at timestamptz
);

create table if not exists public.page_views (
  id bigserial primary key,
  path text not null,
  referrer text,
  visitor text,
  created_at timestamptz not null default now()
);
create index if not exists page_views_time_idx on public.page_views (created_at desc);

create table if not exists public.audit_log (
  id bigserial primary key,
  actor uuid,
  action text not null,
  entity text,
  entity_id text,
  detail jsonb,
  created_at timestamptz not null default now()
);

-- =========================================================== FUNCTIONS ====

-- Release payment holds that have expired (called before any new hold)
create or replace function public.expire_stale_holds() returns void language plpgsql security definer set search_path = public as $$
begin
  update public.bookings set status = 'expired' where status = 'pending_payment' and hold_expires_at <= now();
  update public.orders set status = 'expired' where status = 'pending_payment' and created_at < now() - interval '30 minutes';
  update public.artworks set availability = 'available', reserved_until = null where availability = 'reserved' and reserved_until is not null and reserved_until <= now();
  update public.course_registrations set status = 'expired' where status = 'pending_payment' and hold_expires_at <= now();
end $$;


-- Available slots for one service on one date (studio time zone).
-- Single source of truth for both the booking page and the server checks.
create or replace function public.get_available_slots(p_service uuid, p_date date)
returns table (starts_at timestamptz, ends_at timestamptz)
language plpgsql stable security definer set search_path = public as $$
declare
  s public.services; cfg public.booking_settings; tz text; buffer interval; dur interval; step interval;
  day_cap int; taken int; win record; t timestamp; st timestamptz; en timestamptz;
  day_start timestamptz; day_end timestamptz;
begin
  select * into s from public.services where id = p_service and is_active;
  if not found then return; end if;
  select * into cfg from public.booking_settings where id = 1;
  tz := cfg.timezone;
  dur := make_interval(mins => s.duration_min);
  buffer := make_interval(mins => coalesce(s.buffer_min, cfg.buffer_min));
  step := make_interval(mins => cfg.slot_interval_min);
  day_cap := least(cfg.max_per_day, coalesce(s.max_per_day, cfg.max_per_day));

  if p_date < (now() at time zone tz)::date or p_date > (now() at time zone tz)::date + cfg.max_advance_days then return; end if;
  if exists (select 1 from public.availability_exceptions x where x.date = p_date and x.kind in ('blocked', 'holiday')) then return; end if;

  day_start := p_date::timestamp at time zone tz;
  day_end := (p_date + 1)::timestamp at time zone tz;
  select count(*) into taken from public.bookings b
   where b.starts_at >= day_start and b.starts_at < day_end and public.booking_is_active(b);
  if taken >= day_cap then return; end if;

  for win in
    select x.start_time, x.end_time from public.availability_exceptions x where x.date = p_date and x.kind = 'custom'
    union all
    select r.start_time, r.end_time from public.availability_rules r
     where r.is_active and r.weekday = extract(dow from p_date)
       and not exists (select 1 from public.availability_exceptions x where x.date = p_date and x.kind = 'custom')
    order by 1
  loop
    t := p_date + win.start_time;
    while t + dur <= p_date + win.end_time loop
      st := t at time zone tz; en := (t + dur) at time zone tz;
      if st >= now() + make_interval(hours => cfg.min_notice_hours)
         and not exists (   -- daily breaks
           select 1 from jsonb_array_elements(cfg.daily_breaks) br
            where tsrange(t, t + dur) && tsrange(p_date + (br->>'start')::time, p_date + (br->>'end')::time))
         and not exists (   -- existing bookings plus buffer
           select 1 from public.bookings b
            where public.booking_is_active(b) and tstzrange(b.starts_at, b.blocked_until) && tstzrange(st, en + buffer))
      then
        starts_at := st; ends_at := en; return next;
      end if;
      t := t + step;
    end loop;
  end loop;
end $$;

create or replace function public.get_available_dates(p_service uuid, p_from date, p_to date)
returns setof date language sql stable security definer set search_path = public as $$
  select d::date from generate_series(p_from, least(p_to, p_from + 62), interval '1 day') d
  where exists (select 1 from public.get_available_slots(p_service, d::date))
$$;

-- Hold a slot for payment. Service role only (called by the Edge Function).
create or replace function public.create_booking_hold(
  p_user uuid, p_service uuid, p_start timestamptz, p_mode text, p_name text, p_email text,
  p_phone text, p_tz text, p_requirement text, p_attachments jsonb
) returns public.bookings language plpgsql security definer set search_path = public as $$
declare s public.services; cfg public.booking_settings; b public.bookings; amount int;
begin
  perform public.expire_stale_holds();
  select * into s from public.services where id = p_service and is_active;
  if not found then raise exception 'Service not available'; end if;
  if s.pricing_type = 'quote' then raise exception 'This service is priced by quotation. Please send an enquiry.'; end if;
  if not (p_mode = any (s.modes)) then raise exception 'This service is not offered %', replace(p_mode, '_', '-'); end if;
  select * into cfg from public.booking_settings where id = 1;
  if not exists (select 1 from public.get_available_slots(p_service, (p_start at time zone cfg.timezone)::date) x where x.starts_at = p_start) then
    raise exception 'SLOT_UNAVAILABLE: This time is no longer available. Please choose another slot.';
  end if;
  amount := public.service_charge(s);
  insert into public.bookings (user_id, service_id, service_title, mode, starts_at, ends_at, blocked_until, customer_name, customer_email,
    customer_phone, customer_timezone, requirement, attachments, amount_paise, currency, status, payment_status, hold_expires_at)
  values (p_user, s.id, s.title, p_mode, p_start, p_start + make_interval(mins => s.duration_min),
    p_start + make_interval(mins => s.duration_min + coalesce(s.buffer_min, cfg.buffer_min)),
    left(p_name, 200), left(p_email, 200), left(p_phone, 40), left(p_tz, 64), left(p_requirement, 5000), coalesce(p_attachments, '[]'),
    amount, s.currency,
    case when amount > 0 then 'pending_payment' when s.requires_approval then 'pending_approval' else 'confirmed' end,
    case when amount > 0 then 'unpaid' else 'not_required' end,
    now() + make_interval(mins => cfg.hold_minutes))
  returning * into b;
  return b;
exception when exclusion_violation then
  raise exception 'SLOT_UNAVAILABLE: This time was just taken. Please choose another slot.';
end $$;

-- Reserve artworks for checkout. Service role only.
create or replace function public.create_order_hold(p_user uuid, p_artworks uuid[], p_address jsonb)
returns public.orders language plpgsql security definer set search_path = public as $$
declare o public.orders; items jsonb; sub int; ship int; n int;
begin
  perform public.expire_stale_holds();
  if coalesce(array_length(p_artworks, 1), 0) = 0 then raise exception 'Your cart is empty'; end if;
  select count(*) into n from public.artworks
   where id = any (p_artworks) and status = 'published' and price_mode = 'fixed' and availability = 'available';
  if n <> array_length(p_artworks, 1) then raise exception 'One or more artworks are no longer available for purchase'; end if;
  select jsonb_agg(jsonb_build_object('artwork_id', id, 'title', title, 'slug', slug, 'price_paise', price_paise, 'image', images->0) order by title),
         sum(price_paise), sum(shipping_paise)
    into items, sub, ship from public.artworks where id = any (p_artworks);
  update public.artworks set availability = 'reserved', reserved_until = now() + interval '30 minutes' where id = any (p_artworks);
  insert into public.orders (user_id, items, subtotal_paise, shipping_paise, total_paise, shipping_address)
  values (p_user, items, sub, ship, sub + ship, coalesce(p_address, '{}')) returning * into o;
  return o;
end $$;

-- Course registration (interest without payment, or a paid seat hold). Service role only.
create or replace function public.create_course_hold(p_user uuid, p_course uuid, p_name text, p_email text, p_phone text)
returns public.course_registrations language plpgsql security definer set search_path = public as $$
declare c public.courses; r public.course_registrations; used int; st text;
begin
  perform public.expire_stale_holds();
  select * into c from public.courses where id = p_course and status = 'published';
  if not found then raise exception 'Course not open for registration'; end if;
  select count(*) into used from public.course_registrations where course_id = c.id and status in ('pending_payment', 'confirmed');
  st := case when c.fee_paise = 0 or c.starts_on is null then 'interest'
             when c.seats is not null and used >= c.seats then 'waitlist'
             else 'pending_payment' end;
  insert into public.course_registrations (course_id, user_id, name, email, phone, status, amount_paise, hold_expires_at)
  values (c.id, p_user, p_name, p_email, p_phone, st, case when st = 'pending_payment' then c.fee_paise else 0 end,
          case when st = 'pending_payment' then now() + interval '20 minutes' end)
  returning * into r;
  return r;
exception when unique_violation then raise exception 'You are already registered for this course';
end $$;

-- Amount due on a quotation for its owner. Service role only.
create or replace function public.quote_amount_due(p_user uuid, p_quote uuid)
returns table (amount_paise integer, part text) language plpgsql security definer set search_path = public as $$
declare q public.quotes;
begin
  select * into q from public.quotes where id = p_quote and user_id = p_user;
  if not found then raise exception 'Quotation not found'; end if;
  if q.valid_until is not null and q.valid_until < current_date and q.status in ('sent', 'accepted') then raise exception 'This quotation has expired'; end if;
  if q.status in ('sent', 'accepted') and q.deposit_paise > 0 and q.deposit_paise < q.total_paise then
    amount_paise := q.deposit_paise; part := 'deposit';
  elsif q.status in ('sent', 'accepted') then amount_paise := q.total_paise; part := 'full';
  elsif q.status = 'deposit_paid' then amount_paise := q.total_paise - q.deposit_paise; part := 'balance';
  else raise exception 'Nothing is due on this quotation';
  end if;
  return next;
end $$;

-- Confirm a verified payment and every record that depends on it.
-- Idempotent: safe to call from both the verify endpoint and the webhook.
create or replace function public.finalize_payment(p_order_id text, p_payment_id text, p_method text default null)
returns public.payments language plpgsql security definer set search_path = public as $$
declare p public.payments; b public.bookings; o public.orders; inv_no text; billed jsonb; items jsonb; fy text;
begin
  select * into p from public.payments where razorpay_order_id = p_order_id for update;
  if not found then raise exception 'Unknown payment order %', p_order_id; end if;
  if p.status = 'paid' then return p; end if;

  update public.payments set status = 'paid', razorpay_payment_id = p_payment_id, method = p_method, paid_at = now()
   where id = p.id returning * into p;

  if p.purpose = 'booking' then
    begin
      update public.bookings set payment_status = 'paid',
        status = case when status in ('pending_payment', 'expired') then
                   case when (select requires_approval from public.services where id = service_id) then 'pending_approval' else 'confirmed' end
                 else status end
       where id = p.ref_id returning * into b;
    exception when exclusion_violation then
      -- The hold expired and the slot was taken before payment arrived:
      -- keep the money on record and flag the booking for refund.
      update public.bookings set payment_status = 'refund_pending', admin_notes = coalesce(admin_notes || E'\n', '') || 'Paid after hold expired; slot taken. Refund required.'
       where id = p.ref_id returning * into b;
    end;
    items := jsonb_build_array(jsonb_build_object('label', b.service_title || ' — ' || to_char(b.starts_at at time zone 'Asia/Kolkata', 'DD Mon YYYY HH24:MI') || ' IST', 'amount_paise', p.amount_paise));
    billed := jsonb_build_object('name', b.customer_name, 'email', b.customer_email, 'phone', b.customer_phone);
    insert into public.notifications (user_id, title, body, link)
    values (p.user_id, 'Booking confirmed', b.service_title || ' · ' || b.code, 'customer/bookings.html');
  elsif p.purpose = 'order' then
    update public.orders set status = 'paid', paid_at = now() where id = p.ref_id returning * into o;
    update public.artworks set availability = 'sold', reserved_until = null
     where id in (select (i->>'artwork_id')::uuid from jsonb_array_elements(o.items) i);
    items := (select jsonb_agg(jsonb_build_object('label', i->>'title', 'amount_paise', (i->>'price_paise')::int)) from jsonb_array_elements(o.items) i)
             || case when o.shipping_paise > 0 then jsonb_build_array(jsonb_build_object('label', 'Shipping', 'amount_paise', o.shipping_paise)) else '[]'::jsonb end;
    billed := o.shipping_address;
    insert into public.notifications (user_id, title, body, link) values (p.user_id, 'Order received', 'Order ' || o.code || ' is paid.', 'customer/orders.html');
  elsif p.purpose = 'quote' then
    update public.quotes set status = case when p.part = 'deposit' then 'deposit_paid' else 'paid' end, accepted_at = coalesce(accepted_at, now())
     where id = p.ref_id;
    update public.requests set status = 'in_progress' where id = (select request_id from public.quotes where id = p.ref_id);
    items := jsonb_build_array(jsonb_build_object('label', 'Quotation ' || (select number from public.quotes where id = p.ref_id) || ' — ' || coalesce(p.part, 'payment'), 'amount_paise', p.amount_paise));
    billed := (select jsonb_build_object('name', r.name, 'email', r.email, 'phone', r.phone) from public.requests r join public.quotes q on q.request_id = r.id where q.id = p.ref_id);
    insert into public.notifications (user_id, title, body, link) values (p.user_id, 'Payment received', 'Thank you — your quotation payment is confirmed.', 'customer/requests.html');
  elsif p.purpose = 'course' then
    update public.course_registrations set status = 'confirmed' where id = p.ref_id;
    items := (select jsonb_build_array(jsonb_build_object('label', c.title, 'amount_paise', p.amount_paise)) from public.course_registrations r join public.courses c on c.id = r.course_id where r.id = p.ref_id);
    billed := (select jsonb_build_object('name', name, 'email', email, 'phone', phone) from public.course_registrations where id = p.ref_id);
    insert into public.notifications (user_id, title, body, link) values (p.user_id, 'Registration confirmed', 'Your course seat is confirmed.', 'customer/dashboard.html');
  end if;

  fy := case when extract(month from now()) >= 4 then to_char(now(), 'YYYY') || '-' || to_char(now() + interval '1 year', 'YY')
             else to_char(now() - interval '1 year', 'YYYY') || '-' || to_char(now(), 'YY') end;
  inv_no := 'CRDC/' || fy || '/' || lpad(nextval('public.invoice_seq')::text, 5, '0');
  insert into public.invoices (number, user_id, payment_id, purpose, ref_id, billed_to, items, total_paise, currency)
  values (inv_no, p.user_id, p.id, p.purpose, p.ref_id, coalesce(billed, '{}'), coalesce(items, '[]'), p.amount_paise, p.currency);
  insert into public.audit_log (actor, action, entity, entity_id, detail)
  values (p.user_id, 'payment.paid', p.purpose, p.ref_id::text, jsonb_build_object('order', p_order_id, 'payment', p_payment_id, 'amount', p.amount_paise));
  return p;
end $$;

-- Customer (or staff) reschedules a booking within the policy window.
create or replace function public.reschedule_booking(p_booking uuid, p_start timestamptz)
returns public.bookings language plpgsql security definer set search_path = public as $$
declare b public.bookings; cfg public.booking_settings; s public.services; staff boolean := public.has_perm('bookings');
begin
  select * into b from public.bookings where id = p_booking for update;
  if not found or (b.user_id <> auth.uid() and not staff) then raise exception 'Booking not found'; end if;
  if b.status not in ('confirmed', 'pending_approval') then raise exception 'Only confirmed bookings can be rescheduled'; end if;
  select * into cfg from public.booking_settings where id = 1;
  if not staff and b.starts_at < now() + make_interval(hours => cfg.reschedule_hours) then
    raise exception 'Bookings can be rescheduled up to % hours before the session', cfg.reschedule_hours;
  end if;
  select * into s from public.services where id = b.service_id;
  -- Free our own slot while we check the new one
  update public.bookings set status = 'expired' where id = b.id;
  if not exists (select 1 from public.get_available_slots(b.service_id, (p_start at time zone cfg.timezone)::date) x where x.starts_at = p_start) then
    raise exception 'SLOT_UNAVAILABLE: That time is not available';
  end if;
  update public.bookings set status = b.status, rescheduled_from = b.starts_at, starts_at = p_start,
    ends_at = p_start + make_interval(mins => s.duration_min),
    blocked_until = p_start + make_interval(mins => s.duration_min + coalesce(s.buffer_min, cfg.buffer_min))
  where id = b.id returning * into b;
  insert into public.notifications (user_id, title, body, link) values (b.user_id, 'Booking rescheduled', b.service_title || ' · ' || b.code, 'customer/bookings.html');
  return b;
end $$;

-- Customer (or staff) cancels a booking. Refund is then handled by the Edge Function.
create or replace function public.cancel_booking(p_booking uuid, p_reason text default null)
returns public.bookings language plpgsql security definer set search_path = public as $$
declare b public.bookings; cfg public.booking_settings; staff boolean := public.has_perm('bookings');
begin
  select * into b from public.bookings where id = p_booking for update;
  if not found or (b.user_id <> auth.uid() and not staff) then raise exception 'Booking not found'; end if;
  if b.status not in ('pending_payment', 'confirmed', 'pending_approval') then raise exception 'This booking cannot be cancelled'; end if;
  select * into cfg from public.booking_settings where id = 1;
  if not staff and b.status <> 'pending_payment' and b.starts_at < now() + make_interval(hours => cfg.cancel_hours) then
    raise exception 'Bookings can be cancelled up to % hours before the session. Please contact us.', cfg.cancel_hours;
  end if;
  update public.bookings set status = 'cancelled', cancelled_at = now(), cancel_reason = left(p_reason, 1000),
    payment_status = case when payment_status = 'paid' then 'refund_pending' else payment_status end
  where id = b.id returning * into b;
  return b;
end $$;

-- Customer accepts or declines a quotation
create or replace function public.respond_quote(p_quote uuid, p_accept boolean)
returns public.quotes language plpgsql security definer set search_path = public as $$
declare q public.quotes;
begin
  update public.quotes set status = case when p_accept then 'accepted' else 'declined' end, accepted_at = case when p_accept then now() end
   where id = p_quote and user_id = auth.uid() and status = 'sent' returning * into q;
  if not found then raise exception 'Quotation not available'; end if;
  update public.requests set status = case when p_accept then 'accepted' else 'declined' end where id = q.request_id;
  return q;
end $$;

-- Attach anonymous submissions to the account with the same (verified) email
create or replace function public.claim_requests() returns integer language plpgsql security definer set search_path = public as $$
declare n int; em text;
begin
  select email into em from auth.users where id = auth.uid() and email_confirmed_at is not null;
  if em is null then return 0; end if;
  update public.requests set user_id = auth.uid() where user_id is null and lower(email) = lower(em);
  get diagnostics n = row_count;
  update public.quotes q set user_id = auth.uid() from public.requests r where q.request_id = r.id and r.user_id = auth.uid() and q.user_id is null;
  return n;
end $$;

-- Lightweight privacy-friendly page view counter (no IPs, no cookies)
create or replace function public.track_view(p_path text, p_ref text, p_visitor text) returns void
language sql security definer set search_path = public as $$
  insert into public.page_views (path, referrer, visitor) values (left(p_path, 300), left(p_ref, 300), left(p_visitor, 64));
$$;

-- Dashboard statistics for staff with the analytics permission
create or replace function public.admin_stats(p_days integer default 30) returns jsonb
language plpgsql stable security definer set search_path = public as $$
declare since timestamptz := now() - make_interval(days => p_days); r jsonb;
begin
  if not public.has_perm('analytics') then raise exception 'Not permitted'; end if;
  select jsonb_build_object(
    'views', (select count(*) from page_views where created_at >= since),
    'visitors', (select count(distinct visitor) from page_views where created_at >= since),
    'bookings', (select count(*) from bookings where created_at >= since and status in ('confirmed', 'completed', 'pending_approval')),
    'orders', (select count(*) from orders where created_at >= since and status in ('paid', 'processing', 'shipped', 'delivered')),
    'revenue_paise', (select coalesce(sum(amount_paise), 0) from payments where status = 'paid' and paid_at >= since),
    'requests', (select count(*) from requests where created_at >= since),
    'customers', (select count(*) from profiles where role = 'customer'),
    'top_pages', (select coalesce(jsonb_agg(t), '[]') from (select path, count(*) n from page_views where created_at >= since group by path order by n desc limit 8) t),
    'top_services', (select coalesce(jsonb_agg(t), '[]') from (select service_title title, count(*) n from bookings where created_at >= since and status in ('confirmed', 'completed') group by service_title order by n desc limit 6) t),
    'top_artworks', (select coalesce(jsonb_agg(t), '[]') from (select regexp_replace(path, '.*slug=', '') slug, count(*) n from page_views where created_at >= since and path like '%artwork.html?slug=%' group by 1 order by n desc limit 6) t),
    'requests_by_kind', (select coalesce(jsonb_object_agg(kind, n), '{}') from (select kind, count(*) n from requests where created_at >= since group by kind) t),
    'daily', (select coalesce(jsonb_agg(t order by d), '[]') from (
        select gs::date d,
          (select count(*) from page_views where created_at::date = gs::date) views,
          (select coalesce(sum(amount_paise), 0) from payments where status = 'paid' and paid_at::date = gs::date) revenue
        from generate_series(since::date, now()::date, interval '1 day') gs) t)
  ) into r;
  return r;
end $$;

-- ================================================================= RLS =====
alter table public.role_permissions enable row level security;
alter table public.profiles enable row level security;
alter table public.site_settings enable row level security;
alter table public.entries enable row level security;
alter table public.service_categories enable row level security;
alter table public.services enable row level security;
alter table public.booking_settings enable row level security;
alter table public.availability_rules enable row level security;
alter table public.availability_exceptions enable row level security;
alter table public.bookings enable row level security;
alter table public.artworks enable row level security;
alter table public.orders enable row level security;
alter table public.requests enable row level security;
alter table public.quotes enable row level security;
alter table public.courses enable row level security;
alter table public.course_registrations enable row level security;
alter table public.payments enable row level security;
alter table public.invoices enable row level security;
alter table public.notifications enable row level security;
alter table public.newsletter_subscribers enable row level security;
alter table public.page_views enable row level security;
alter table public.audit_log enable row level security;

do $$
declare t text;
begin
  -- drop existing policies so this file can be re-run after edits
  for t in select format('drop policy if exists %I on %I.%I', policyname, schemaname, tablename) from pg_policies where schemaname = 'public' loop
    execute t;
  end loop;
end $$;

create policy rp_read on public.role_permissions for select using (public.is_staff());
create policy rp_admin on public.role_permissions for all using (public.is_admin()) with check (public.is_admin());

create policy profiles_self_read on public.profiles for select using (id = auth.uid() or public.has_perm('customers') or public.has_perm('bookings'));
create policy profiles_self_update on public.profiles for update using (id = auth.uid() or public.is_admin()) with check (id = auth.uid() or public.is_admin());

create policy settings_read on public.site_settings for select using (true);
create policy settings_write on public.site_settings for all
  using (public.has_perm('settings') or (public.has_perm('content') and (key like 'page:%' or key in ('nav', 'footer'))))
  with check (public.has_perm('settings') or (public.has_perm('content') and (key like 'page:%' or key in ('nav', 'footer'))));

create policy entries_read on public.entries for select using (public.entry_is_public(entries) or public.has_perm('content'));
create policy entries_write on public.entries for all using (public.has_perm('content')) with check (public.has_perm('content'));

create policy svc_cat_read on public.service_categories for select using (is_active or public.has_perm('pricing'));
create policy svc_cat_write on public.service_categories for all using (public.has_perm('pricing') or public.has_perm('content')) with check (public.has_perm('pricing') or public.has_perm('content'));
create policy svc_read on public.services for select using (is_active or public.has_perm('pricing'));
create policy svc_write on public.services for all using (public.has_perm('pricing')) with check (public.has_perm('pricing'));

create policy bset_read on public.booking_settings for select using (true);
create policy bset_write on public.booking_settings for update using (public.has_perm('bookings')) with check (public.has_perm('bookings'));
create policy arules_read on public.availability_rules for select using (true);
create policy arules_write on public.availability_rules for all using (public.has_perm('bookings')) with check (public.has_perm('bookings'));
create policy aexc_read on public.availability_exceptions for select using (true);
create policy aexc_write on public.availability_exceptions for all using (public.has_perm('bookings')) with check (public.has_perm('bookings'));

-- Bookings are created only by create_booking_hold (service role); customers read their own
create policy bookings_read on public.bookings for select using (user_id = auth.uid() or public.has_perm('bookings'));
create policy bookings_staff on public.bookings for update using (public.has_perm('bookings')) with check (public.has_perm('bookings'));

create policy artworks_read on public.artworks for select using (status = 'published' or public.has_perm('shop'));
create policy artworks_write on public.artworks for all using (public.has_perm('shop')) with check (public.has_perm('shop'));
create policy orders_read on public.orders for select using (user_id = auth.uid() or public.has_perm('shop'));
create policy orders_staff on public.orders for update using (public.has_perm('shop')) with check (public.has_perm('shop'));

create policy requests_insert on public.requests for insert with check ((user_id is null or user_id = auth.uid()) and not public.captcha_required());
create policy requests_read on public.requests for select using (user_id = auth.uid() or public.has_perm('requests'));
create policy requests_staff on public.requests for update using (public.has_perm('requests')) with check (public.has_perm('requests'));
create policy requests_delete on public.requests for delete using (public.is_admin());

create policy quotes_read on public.quotes for select using ((user_id = auth.uid() and status <> 'draft') or public.has_perm('requests'));
create policy quotes_staff on public.quotes for all using (public.has_perm('requests') and public.has_perm('pricing')) with check (public.has_perm('requests') and public.has_perm('pricing'));

create policy courses_read on public.courses for select using (status in ('published', 'closed') or public.has_perm('education'));
create policy courses_write on public.courses for all using (public.has_perm('education')) with check (public.has_perm('education'));
create policy creg_read on public.course_registrations for select using (user_id = auth.uid() or public.has_perm('education'));
create policy creg_staff on public.course_registrations for update using (public.has_perm('education')) with check (public.has_perm('education'));

create policy payments_read on public.payments for select using (user_id = auth.uid() or public.has_perm('shop') or public.has_perm('bookings'));
create policy invoices_read on public.invoices for select using (user_id = auth.uid() or public.has_perm('shop') or public.has_perm('bookings'));

create policy notif_read on public.notifications for select using (user_id = auth.uid());
create policy notif_update on public.notifications for update using (user_id = auth.uid()) with check (user_id = auth.uid());
create policy notif_staff_insert on public.notifications for insert with check (public.is_staff());

create policy news_insert on public.newsletter_subscribers for insert with check (unsubscribed_at is null and not public.captcha_required());
create policy news_staff on public.newsletter_subscribers for select using (public.has_perm('customers'));

create policy views_staff on public.page_views for select using (public.has_perm('analytics'));
create policy audit_staff on public.audit_log for select using (public.is_admin());

-- ============================================================= GRANTS =====
grant usage on schema public to anon, authenticated, service_role;
grant select on all tables in schema public to anon, authenticated;
grant insert, update, delete on all tables in schema public to authenticated;
grant insert on public.requests, public.newsletter_subscribers to anon;
grant all on all tables in schema public to service_role;
grant usage, select on all sequences in schema public to authenticated, service_role;

-- Functions: revoke every default execute grant, then grant deliberately.
-- Supabase grants execute on new functions to anon and authenticated directly
-- (not only through PUBLIC), so all three must be revoked here.
revoke execute on all functions in schema public from public, anon, authenticated;
alter default privileges in schema public revoke execute on functions from public, anon, authenticated;
grant execute on function public.get_available_slots(uuid, date), public.get_available_dates(uuid, date, date),
  public.track_view(text, text, text), public.service_price(public.services), public.service_charge(public.services),
  public.entry_is_public(public.entries), public.booking_is_active(public.bookings),
  public.is_staff(), public.is_admin(), public.has_perm(text), public.current_role_name(), public.short_code(text),
  public.captcha_required() to anon, authenticated;
grant execute on function public.reschedule_booking(uuid, timestamptz), public.cancel_booking(uuid, text),
  public.respond_quote(uuid, boolean), public.claim_requests(), public.admin_stats(integer) to authenticated;
grant execute on all functions in schema public to service_role;

-- Pin search_path on helpers that are not SECURITY DEFINER (Supabase advisor)
alter function public.touch_updated_at() set search_path = public;
alter function public.entry_is_public(public.entries) set search_path = public;
alter function public.service_price(public.services) set search_path = public;
alter function public.service_charge(public.services) set search_path = public;
alter function public.booking_is_active(public.bookings) set search_path = public;
alter function public.quotes_calc() set search_path = public;
-- trigger functions need no grants; money-moving functions remain service_role only:
--   create_booking_hold, create_order_hold, create_course_hold, quote_amount_due, finalize_payment, expire_stale_holds

-- ============================================================ STORAGE =====
do $$
begin
  if exists (select 1 from information_schema.schemata where schema_name = 'storage') then
    insert into storage.buckets (id, name, public, file_size_limit)
    values ('media', 'media', true, 52428800), ('uploads', 'uploads', false, 20971520)
    on conflict (id) do nothing;

    execute 'drop policy if exists media_read on storage.objects';
    execute 'drop policy if exists media_write on storage.objects';
    execute 'drop policy if exists uploads_insert_own on storage.objects';
    execute 'drop policy if exists uploads_insert_anon on storage.objects';
    execute 'drop policy if exists uploads_read on storage.objects';
    execute $p$create policy media_read on storage.objects for select using (bucket_id = 'media')$p$;
    execute $p$create policy media_write on storage.objects for all using (bucket_id = 'media' and (public.has_perm('content') or public.has_perm('shop')))
              with check (bucket_id = 'media' and (public.has_perm('content') or public.has_perm('shop')))$p$;
    -- customers upload into a folder named after their user id
    execute $p$create policy uploads_insert_own on storage.objects for insert to authenticated
              with check (bucket_id = 'uploads' and (storage.foldername(name))[1] = auth.uid()::text)$p$;
    -- visitors without an account may upload into anon/ (write-only, never readable by anon)
    execute $p$create policy uploads_insert_anon on storage.objects for insert to anon
              with check (bucket_id = 'uploads' and (storage.foldername(name))[1] = 'anon')$p$;
    execute $p$create policy uploads_read on storage.objects for select
              using (bucket_id = 'uploads' and ((storage.foldername(name))[1] = auth.uid()::text or public.has_perm('requests') or public.has_perm('bookings')))$p$;
  end if;
end $$;

-- ================================================ OFFLINE PAYMENT & TRACKING =
-- Commissions and artwork purchases are never paid through the website's
-- payment gateway. After the client accepts a quotation, staff add payment
-- instructions (a payment link and/or bank details). The client pays outside
-- the website, uploads the receipt, and staff check and confirm it. The work
-- then moves through stages that the client follows from their account.
alter table public.quotes add column if not exists payment_link text;
alter table public.quotes add column if not exists bank_details text;
alter table public.quotes add column if not exists payment_note text;
alter table public.quotes add column if not exists payment_part text check (payment_part in ('advance', 'balance', 'full'));
alter table public.quotes add column if not exists payment_requested_at timestamptz;

alter table public.requests add column if not exists stage text check (stage in
  ('accepted', 'payment_requested', 'payment_review', 'payment_confirmed', 'in_progress', 'drying', 'packaging', 'out_for_delivery', 'delivered'));
alter table public.requests add column if not exists stage_changed_at timestamptz;

-- Receipts uploaded by the client
create table if not exists public.quote_payments (
  id uuid primary key default gen_random_uuid(),
  quote_id uuid not null references public.quotes(id) on delete cascade,
  user_id uuid not null references auth.users(id) on delete cascade,
  part text not null default 'advance' check (part in ('advance', 'balance', 'full')),
  amount_paise integer not null check (amount_paise > 0),
  reference text check (length(reference) <= 120),
  note text check (length(note) <= 1000),
  file jsonb not null default '{}'::jsonb,          -- {path, name, size, type}
  status text not null default 'submitted' check (status in ('submitted', 'confirmed', 'rejected')),
  admin_note text,
  reviewed_by uuid references auth.users(id) on delete set null,
  reviewed_at timestamptz,
  created_at timestamptz not null default now()
);
create index if not exists quote_payments_quote_idx on public.quote_payments (quote_id, created_at);

-- Progress updates posted by staff (text and photos)
create table if not exists public.request_updates (
  id uuid primary key default gen_random_uuid(),
  request_id uuid not null references public.requests(id) on delete cascade,
  stage text,
  title text check (length(title) <= 200),
  body text check (length(body) <= 5000),
  images jsonb not null default '[]'::jsonb,        -- [{path, name}] in the private uploads bucket
  created_by uuid references auth.users(id) on delete set null,
  created_at timestamptz not null default now()
);
create index if not exists request_updates_req_idx on public.request_updates (request_id, created_at);

create or replace function public.stage_label(s text) returns text language sql immutable as $$
  select case s when 'accepted' then 'Quotation accepted' when 'payment_requested' then 'Payment requested'
    when 'payment_review' then 'Receipt under review' when 'payment_confirmed' then 'Payment confirmed'
    when 'in_progress' then 'Work in progress' when 'drying' then 'Drying & waiting period' when 'packaging' then 'Packaging'
    when 'out_for_delivery' then 'Out for delivery' when 'delivered' then 'Delivered' else coalesce(s, '') end
$$;

-- Accepting a quotation opens the payment stage
create or replace function public.respond_quote(p_quote uuid, p_accept boolean)
returns public.quotes language plpgsql security definer set search_path = public as $$
declare q public.quotes;
begin
  update public.quotes set status = case when p_accept then 'accepted' else 'declined' end, accepted_at = case when p_accept then now() end
   where id = p_quote and user_id = auth.uid() and status = 'sent' returning * into q;
  if not found then raise exception 'Quotation not available'; end if;
  update public.requests set status = case when p_accept then 'accepted' else 'declined' end,
         stage = case when p_accept then 'accepted' else stage end where id = q.request_id;
  return q;
end $$;

-- Staff send payment instructions: tell the client
create or replace function public.quotes_payment_requested() returns trigger language plpgsql security definer set search_path = public as $$
begin
  if new.payment_requested_at is distinct from old.payment_requested_at and new.payment_requested_at is not null then
    update public.requests set stage = 'payment_requested'
     where id = new.request_id and coalesce(stage, 'accepted') in ('accepted', 'payment_review', 'payment_requested');
    if new.user_id is not null then
      insert into public.notifications (user_id, title, body, link) values (new.user_id, 'Payment details added',
        new.number || ': ' || case new.payment_part when 'balance' then 'balance' when 'full' then 'full payment' else 'advance' end || ' payment details are ready in your account.', 'customer/requests.html');
    end if;
  end if;
  return new;
end $$;
drop trigger if exists quotes_payment_requested on public.quotes;
create trigger quotes_payment_requested after update on public.quotes for each row execute function public.quotes_payment_requested();

-- Client uploads a receipt
create or replace function public.quote_payments_guard() returns trigger language plpgsql security definer set search_path = public as $$
declare q public.quotes;
begin
  select * into q from public.quotes where id = new.quote_id;
  if not found then raise exception 'Quotation not found'; end if;
  if not public.has_perm('requests') then
    if q.user_id is distinct from auth.uid() then raise exception 'Not your quotation'; end if;
    if q.status not in ('accepted', 'deposit_paid') then raise exception 'This quotation is not awaiting payment'; end if;
    if (select count(*) from public.quote_payments where user_id = auth.uid() and created_at > now() - interval '1 day') >= 10 then
      raise exception 'Too many receipts today. Please contact us.';
    end if;
    new.user_id := auth.uid(); new.status := 'submitted'; new.admin_note := null; new.reviewed_by := null; new.reviewed_at := null;
    if coalesce(new.file->>'path', '') !~ ('^' || auth.uid()::text || '/') then raise exception 'Please attach the payment receipt'; end if;
  else
    new.user_id := coalesce(new.user_id, q.user_id);
  end if;
  update public.requests set stage = 'payment_review'
   where id = q.request_id and coalesce(stage, 'accepted') in ('accepted', 'payment_requested');
  return new;
end $$;
drop trigger if exists quote_payments_guard on public.quote_payments;
create trigger quote_payments_guard before insert on public.quote_payments for each row execute function public.quote_payments_guard();

-- Staff confirm or reject a receipt
create or replace function public.quote_payments_review() returns trigger language plpgsql security definer set search_path = public as $$
declare q public.quotes; r public.requests; paid integer;
begin
  if new.status = old.status then return new; end if;
  if old.status <> 'submitted' then raise exception 'This receipt has already been reviewed'; end if;
  new.reviewed_by := auth.uid(); new.reviewed_at := now();
  select * into q from public.quotes where id = new.quote_id;
  select * into r from public.requests where id = q.request_id;
  if new.status = 'confirmed' then
    paid := coalesce((select sum(amount_paise) from public.quote_payments where quote_id = q.id and status = 'confirmed' and id <> new.id), 0) + new.amount_paise;
    update public.quotes set status = case when paid >= total_paise then 'paid' when paid >= deposit_paise then 'deposit_paid' else status end where id = q.id;
    if coalesce(r.stage, 'accepted') in ('accepted', 'payment_requested', 'payment_review') then
      update public.requests set status = 'in_progress',
             stage = case when r.kind = 'commission' then 'in_progress' else 'payment_confirmed' end where id = r.id;
    end if;
    insert into public.notifications (user_id, title, body, link) values (new.user_id, 'Payment confirmed',
      'We have received ₹' || to_char(new.amount_paise / 100.0, 'FM99,99,99,990.00') || ' for ' || q.number || '. Thank you.', 'customer/requests.html');
  elsif new.status = 'rejected' then
    if r.stage = 'payment_review' and not exists (select 1 from public.quote_payments where quote_id = q.id and status = 'submitted' and id <> new.id) then
      update public.requests set stage = 'payment_requested' where id = r.id;
    end if;
    insert into public.notifications (user_id, title, body, link) values (new.user_id, 'Receipt could not be confirmed',
      coalesce(nullif(new.admin_note, ''), 'Please check the payment and upload the receipt again, or contact us.'), 'customer/requests.html');
  end if;
  return new;
end $$;
drop trigger if exists quote_payments_review on public.quote_payments;
create trigger quote_payments_review before update on public.quote_payments for each row execute function public.quote_payments_review();

-- Stage changes and progress updates notify the client
create or replace function public.requests_stage_notify() returns trigger language plpgsql security definer set search_path = public as $$
begin
  if new.stage is distinct from old.stage then
    new.stage_changed_at := now();
    if new.stage = 'delivered' then new.status := 'completed'; end if;
    if new.user_id is not null and new.stage in ('in_progress', 'drying', 'packaging', 'out_for_delivery', 'delivered') then
      insert into public.notifications (user_id, title, body, link)
      values (new.user_id, public.stage_label(new.stage), new.code || ' · ' || coalesce(new.subject, ''), 'customer/requests.html');
    end if;
  end if;
  return new;
end $$;
drop trigger if exists requests_stage_notify on public.requests;
create trigger requests_stage_notify before update on public.requests for each row execute function public.requests_stage_notify();

create or replace function public.request_updates_notify() returns trigger language plpgsql security definer set search_path = public as $$
declare r public.requests;
begin
  select * into r from public.requests where id = new.request_id;
  new.created_by := auth.uid();
  if new.stage is null then new.stage := r.stage; end if;
  if r.user_id is not null then
    insert into public.notifications (user_id, title, body, link)
    values (r.user_id, 'New progress update', r.code || ': ' || coalesce(nullif(new.title, ''), 'the studio shared an update.'), 'customer/requests.html');
  end if;
  return new;
end $$;
drop trigger if exists request_updates_notify on public.request_updates;
create trigger request_updates_notify before insert on public.request_updates for each row execute function public.request_updates_notify();

alter table public.quote_payments enable row level security;
alter table public.request_updates enable row level security;
drop policy if exists quote_payments_read on public.quote_payments;
drop policy if exists quote_payments_insert on public.quote_payments;
drop policy if exists quote_payments_staff on public.quote_payments;
create policy quote_payments_read on public.quote_payments for select using (user_id = auth.uid() or public.has_perm('requests'));
create policy quote_payments_insert on public.quote_payments for insert to authenticated with check (user_id = auth.uid() or public.has_perm('requests'));
create policy quote_payments_staff on public.quote_payments for update using (public.has_perm('requests')) with check (public.has_perm('requests'));
drop policy if exists request_updates_read on public.request_updates;
drop policy if exists request_updates_staff on public.request_updates;
create policy request_updates_read on public.request_updates for select
  using (public.has_perm('requests') or exists (select 1 from public.requests r where r.id = request_id and r.user_id = auth.uid()));
create policy request_updates_staff on public.request_updates for all using (public.has_perm('requests')) with check (public.has_perm('requests'));
grant select, insert, update on public.quote_payments to authenticated;
grant select, insert, update, delete on public.request_updates to authenticated;
grant all on public.quote_payments, public.request_updates to service_role;

-- Staff may store progress photos in the client's private folder
do $$
begin
  if exists (select 1 from information_schema.schemata where schema_name = 'storage') then
    execute 'drop policy if exists uploads_insert_staff on storage.objects';
    execute $p$create policy uploads_insert_staff on storage.objects for insert to authenticated
              with check (bucket_id = 'uploads' and public.has_perm('requests'))$p$;
  end if;
end $$;

-- Requests whose quotation was accepted before stages existed
update public.requests r set stage = 'accepted'
 where r.stage is null and exists (select 1 from public.quotes q where q.request_id = r.id and q.status = 'accepted');

-- =========================================================================
-- GST, HSN / SAC CODES AND PAN ON BILLS
-- Tax details live in site_settings 'tax' (staff-only: it holds the PAN):
--   { gstin, pan, legal_name, state, gst_quotes, gst_consultations, gst_artworks }
-- Quotations: each line may carry hsn + gst_rate; gst_mode 'exclusive' adds
-- GST on top (CGST+SGST within the studio's state, IGST otherwise). Totals
-- are recalculated here, never trusted from the browser.
-- Consultations and artwork orders are paid at the listed price, so their
-- invoices show the GST contained in it ('inclusive').
-- Every quotation and invoice keeps a copy of the tax details it was issued
-- with, so later changes in Settings never alter an issued bill.
-- =========================================================================
alter table public.quotes add column if not exists gst_mode text not null default 'none';
alter table public.quotes add column if not exists place_of_supply text;
alter table public.quotes add column if not exists buyer_gstin text;
alter table public.quotes add column if not exists buyer_address text;
alter table public.quotes add column if not exists tax_paise integer not null default 0;
alter table public.quotes add column if not exists tax jsonb not null default '{}'::jsonb;
alter table public.quotes drop constraint if exists quotes_gst_mode_check;
alter table public.quotes add constraint quotes_gst_mode_check check (gst_mode in ('none', 'exclusive'));
alter table public.services add column if not exists sac text;
alter table public.services add column if not exists gst_rate numeric(5,2);
alter table public.artworks add column if not exists hsn text;
alter table public.artworks add column if not exists gst_rate numeric(5,2);
alter table public.invoices add column if not exists tax jsonb not null default '{}'::jsonb;
do $$
begin
  alter table public.services drop constraint if exists services_tax_check;
  alter table public.services add constraint services_tax_check check ((sac is null or sac ~ '^[0-9]{4,8}$') and (gst_rate is null or gst_rate in (0, 0.25, 3, 5, 18, 40)));
  alter table public.artworks drop constraint if exists artworks_tax_check;
  alter table public.artworks add constraint artworks_tax_check check ((hsn is null or hsn ~ '^[0-9]{4,8}$') and (gst_rate is null or gst_rate in (0, 0.25, 3, 5, 18, 40)));
end $$;

-- PAN and GSTIN settings are readable by staff only
drop policy if exists settings_read on public.site_settings;
create policy settings_read on public.site_settings for select
  using (key <> 'tax' or public.has_perm('settings') or public.has_perm('pricing') or public.has_perm('requests'));

create or replace function public.tax_snapshot() returns jsonb language sql stable security definer set search_path = public as $$
  select jsonb_strip_nulls(jsonb_build_object('gstin', nullif(v->>'gstin', ''), 'pan', nullif(v->>'pan', ''), 'legal_name', nullif(v->>'legal_name', ''), 'state', nullif(v->>'state', '')))
    from (select coalesce((select value from public.site_settings where key = 'tax'), '{}'::jsonb) v) s
$$;
revoke all on function public.tax_snapshot() from public, anon, authenticated;

create or replace function public.quotes_calc() returns trigger language plpgsql security definer set search_path = public as $$
declare sub integer; disc integer; tax integer := 0; it jsonb; a integer; net integer; r numeric;
begin
  -- validate line codes and rates
  for it in select * from jsonb_array_elements(coalesce(new.items, '[]'::jsonb)) loop
    if coalesce(it->>'hsn', '') <> '' and (it->>'hsn') !~ '^[0-9]{4,8}$' then
      raise exception 'HSN / SAC code must be 4 to 8 digits: %', it->>'hsn';
    end if;
    if coalesce(it->>'gst_rate', '') <> '' and (it->>'gst_rate')::numeric not in (0, 0.25, 3, 5, 18, 40) then
      raise exception 'GST rate % is not a valid rate', it->>'gst_rate';
    end if;
  end loop;
  if coalesce(new.buyer_gstin, '') <> '' and upper(new.buyer_gstin) !~ '^[0-9]{2}[A-Z]{5}[0-9]{4}[A-Z][1-9A-Z]Z[0-9A-Z]$' then
    raise exception 'The client GSTIN is not valid';
  end if;
  new.buyer_gstin := nullif(upper(trim(coalesce(new.buyer_gstin, ''))), '');
  sub := coalesce((select sum((i->>'amount_paise')::int) from jsonb_array_elements(new.items) i), 0);
  disc := least(greatest(coalesce(new.discount_paise, 0), 0), sub);
  if new.gst_mode = 'exclusive' and sub > 0 then
    for it in select * from jsonb_array_elements(new.items) loop
      a := coalesce((it->>'amount_paise')::int, 0);
      net := a - round(disc::numeric * a / sub)::int;
      r := coalesce(nullif(it->>'gst_rate', '')::numeric, 0);
      tax := tax + round(net::numeric * r / 100)::int;
    end loop;
  end if;
  new.subtotal_paise := sub;
  new.tax_paise := tax;
  new.total_paise := greatest(sub - coalesce(new.discount_paise, 0), 0) + tax;
  if new.deposit_paise > new.total_paise then new.deposit_paise := new.total_paise; end if;
  -- the tax details are fixed once the client has accepted
  if new.status in ('draft', 'sent') then new.tax := public.tax_snapshot(); end if;
  if new.status = 'sent' and new.sent_at is null then new.sent_at := now(); end if;
  return new;
end $$;

-- Invoices for consultations and artwork orders: add codes, rates and the
-- tax details at the moment of issue.
create or replace function public.invoices_tax() returns trigger language plpgsql security definer set search_path = public as $$
declare cfg jsonb; s public.services; o public.orders; art public.artworks; arr jsonb := '[]'::jsonb; it jsonb; i integer := 0;
        on_ boolean := false; pos text; first_hsn text; first_rate numeric;
begin
  cfg := coalesce((select value from public.site_settings where key = 'tax'), '{}'::jsonb);
  if new.purpose = 'booking' and coalesce((cfg->>'gst_consultations')::boolean, false) then
    select sv.* into s from public.bookings b join public.services sv on sv.id = b.service_id where b.id = new.ref_id;
    if s.id is not null then
      on_ := true;
      new.items := (select coalesce(jsonb_agg(x || jsonb_strip_nulls(jsonb_build_object('hsn', s.sac, 'gst_rate', s.gst_rate))), '[]'::jsonb) from jsonb_array_elements(new.items) x);
      pos := cfg->>'state'; -- services to an unregistered client: the supplier's location
    end if;
  elsif new.purpose = 'order' and coalesce((cfg->>'gst_artworks')::boolean, false) then
    select * into o from public.orders where id = new.ref_id;
    if o.id is not null then
      on_ := true;
      for it in select * from jsonb_array_elements(new.items) loop
        if i < jsonb_array_length(o.items) then
          select * into art from public.artworks where id = (o.items->i->>'artwork_id')::uuid;
          if i = 0 then first_hsn := art.hsn; first_rate := art.gst_rate; end if;
          arr := arr || jsonb_build_array(it || jsonb_strip_nulls(jsonb_build_object('hsn', art.hsn, 'gst_rate', art.gst_rate)));
        else -- shipping is taxed with the goods it carries
          arr := arr || jsonb_build_array(it || jsonb_strip_nulls(jsonb_build_object('hsn', first_hsn, 'gst_rate', first_rate)));
        end if;
        i := i + 1;
      end loop;
      new.items := arr;
      pos := coalesce(nullif(new.billed_to->>'state', ''), cfg->>'state');
    end if;
  end if;
  new.tax := public.tax_snapshot() || jsonb_build_object('mode', case when on_ then 'inclusive' else 'none' end)
             || case when pos is not null then jsonb_build_object('place_of_supply', pos) else '{}'::jsonb end;
  return new;
end $$;
drop trigger if exists invoices_tax on public.invoices;
create trigger invoices_tax before insert on public.invoices for each row execute function public.invoices_tax();

-- ---------------------------------------------------------------------------
-- Bill layout: letterhead, bank and signature on bills; ship-to address;
-- quotation totals rounded to the rupee.
-- ---------------------------------------------------------------------------
alter table public.quotes add column if not exists ship_address text;
alter table public.quotes add column if not exists round_off_paise integer not null default 0;

create or replace function public.tax_snapshot() returns jsonb language sql stable security definer set search_path = public as $$
  select coalesce(jsonb_object_agg(k, v->>k), '{}'::jsonb)
    from (select coalesce((select value from public.site_settings where key = 'tax'), '{}'::jsonb) v) s,
         unnest(array['gstin', 'pan', 'legal_name', 'state', 'tagline', 'subline', 'address', 'phone', 'email', 'udyam', 'logo',
                      'signature', 'signatory', 'signatory_title', 'upi', 'account_name', 'bank_name', 'account_no', 'ifsc', 'branch', 'terms']) k
   where jsonb_typeof(v->k) = 'string' and btrim(v->>k) <> ''
$$;
revoke all on function public.tax_snapshot() from public, anon, authenticated;

create or replace function public.quotes_calc() returns trigger language plpgsql security definer set search_path = public as $$
declare sub integer; disc integer; tax integer := 0; it jsonb; a integer; net integer; r numeric; raw integer;
begin
  -- validate line codes, rates and text
  for it in select * from jsonb_array_elements(coalesce(new.items, '[]'::jsonb)) loop
    if coalesce(it->>'hsn', '') <> '' and (it->>'hsn') !~ '^[0-9]{4,8}$' then
      raise exception 'HSN / SAC code must be 4 to 8 digits: %', it->>'hsn';
    end if;
    if coalesce(it->>'gst_rate', '') <> '' and (it->>'gst_rate')::numeric not in (0, 0.25, 3, 5, 18, 40) then
      raise exception 'GST rate % is not a valid rate', it->>'gst_rate';
    end if;
    if length(coalesce(it->>'details', '')) > 4000 then raise exception 'Line details are too long (4000 characters at most)'; end if;
  end loop;
  if coalesce(new.buyer_gstin, '') <> '' and upper(new.buyer_gstin) !~ '^[0-9]{2}[A-Z]{5}[0-9]{4}[A-Z][1-9A-Z]Z[0-9A-Z]$' then
    raise exception 'The client GSTIN is not valid';
  end if;
  new.buyer_gstin := nullif(upper(trim(coalesce(new.buyer_gstin, ''))), '');
  new.ship_address := nullif(trim(coalesce(new.ship_address, '')), '');
  sub := coalesce((select sum((i->>'amount_paise')::int) from jsonb_array_elements(new.items) i), 0);
  disc := least(greatest(coalesce(new.discount_paise, 0), 0), sub);
  if new.gst_mode = 'exclusive' and sub > 0 then
    for it in select * from jsonb_array_elements(new.items) loop
      a := coalesce((it->>'amount_paise')::int, 0);
      net := a - round(disc::numeric * a / sub)::int;
      r := coalesce(nullif(it->>'gst_rate', '')::numeric, 0);
      tax := tax + round(net::numeric * r / 100)::int;
    end loop;
  end if;
  new.subtotal_paise := sub;
  new.tax_paise := tax;
  raw := greatest(sub - coalesce(new.discount_paise, 0), 0) + tax;
  new.total_paise := (round(raw / 100.0) * 100)::int;  -- to the nearest rupee
  new.round_off_paise := new.total_paise - raw;
  if new.deposit_paise > new.total_paise then new.deposit_paise := new.total_paise; end if;
  -- the tax details are fixed once the client has accepted
  if new.status in ('draft', 'sent') then new.tax := public.tax_snapshot(); end if;
  if new.status = 'sent' and new.sent_at is null then new.sent_at := now(); end if;
  return new;
end $$;
