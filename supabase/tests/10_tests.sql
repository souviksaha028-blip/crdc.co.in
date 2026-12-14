-- FILE #918 · Database tests · see docs/FILE-MAP.md
-- ============================================================================
-- CRDC database tests: slot engine, double-booking prevention, payment
-- finalisation, refunds on late payments, quotations, orders and RLS.
-- Each DO block raises an exception (failing the run) if an assertion fails.
-- ============================================================================
\set ON_ERROR_STOP 1

-- Fixtures -------------------------------------------------------------------
insert into auth.users (id, email, email_confirmed_at) values
  ('00000000-0000-0000-0000-0000000000a1', 'admin@example.com', now()),
  ('00000000-0000-0000-0000-0000000000b1', 'alice@example.com', now()),
  ('00000000-0000-0000-0000-0000000000b2', 'bob@example.com', now()),
  ('00000000-0000-0000-0000-0000000000b3', 'carol@example.com', now());
update public.profiles set role = 'admin' where id = '00000000-0000-0000-0000-0000000000a1';

insert into public.service_categories (slug, title) values ('painting', 'Painting');
insert into public.services (id, category, slug, title, duration_min, price_paise)
values ('00000000-0000-0000-0000-00000000c001', 'painting', 'colour-theory', 'Colour Theory', 60, 250000);
insert into public.services (id, category, slug, title, duration_min, price_paise, special_price_paise, discount_percent, deposit_percent)
values ('00000000-0000-0000-0000-00000000c002', 'painting', 'review', 'Review', 60, 500000, 400000, 10, 50);

-- A Monday at least a week ahead
select set_config('test.day', (current_date + 7 + ((8 - extract(isodow from current_date + 7)::int) % 7))::text, false);

create or replace function pg_temp.slot(h text) returns timestamptz language sql as $$
  select (current_setting('test.day')::date + h::time) at time zone 'Asia/Kolkata' $$;
create or replace function pg_temp.n_slots() returns int language sql as $$
  select count(*)::int from public.get_available_slots('00000000-0000-0000-0000-00000000c001', current_setting('test.day')::date) $$;

-- 1. Slot generation: 10:00–18:00, 60 min, 30 min step, break 13–14 → 12 slots
do $$ begin
  if pg_temp.n_slots() <> 12 then raise exception 'expected 12 slots, got %', pg_temp.n_slots(); end if;
end $$;

-- 2. Pricing: special price 4000 → 10% discount = 3600 → 50% deposit = 1800
do $$ declare s public.services; begin
  select * into s from public.services where id = '00000000-0000-0000-0000-00000000c002';
  if public.service_price(s) <> 360000 or public.service_charge(s) <> 180000 then raise exception 'pricing wrong: % %', public.service_price(s), public.service_charge(s); end if;
end $$;

-- 3. Alice holds 10:00; 10:00, 10:30 and 11:00 (buffer) disappear → 9 slots
select set_config('test.b_alice', (public.create_booking_hold('00000000-0000-0000-0000-0000000000b1', '00000000-0000-0000-0000-00000000c001',
  pg_temp.slot('10:00'), 'online', 'Alice', 'alice@example.com', '+91', 'Europe/London', 'Help with colour', '[]')).id::text, false);
do $$ begin
  if pg_temp.n_slots() <> 9 then raise exception 'expected 9 slots after hold, got %', pg_temp.n_slots(); end if;
  if (select status from public.bookings where id = current_setting('test.b_alice')::uuid) <> 'pending_payment' then raise exception 'hold status wrong'; end if;
  if (select amount_paise from public.bookings where id = current_setting('test.b_alice')::uuid) <> 250000 then raise exception 'amount wrong'; end if;
end $$;

-- 4. Bob cannot take the same or an overlapping slot, by function or by direct insert
do $$ begin
  begin
    perform public.create_booking_hold('00000000-0000-0000-0000-0000000000b2', '00000000-0000-0000-0000-00000000c001', pg_temp.slot('10:00'), 'online', 'Bob', 'bob@example.com', null, null, null, '[]');
    raise exception 'double booking was allowed';
  exception when others then
    if sqlerrm not like 'SLOT_UNAVAILABLE%' then raise; end if;
  end;
  begin
    insert into public.bookings (user_id, service_id, mode, starts_at, ends_at, blocked_until, customer_name, customer_email, status, hold_expires_at)
    values ('00000000-0000-0000-0000-0000000000b2', '00000000-0000-0000-0000-00000000c001', 'online', pg_temp.slot('10:30'), pg_temp.slot('11:30'), pg_temp.slot('11:45'), 'Bob', 'bob@example.com', 'confirmed', null);
    raise exception 'exclusion constraint did not fire';
  exception when exclusion_violation then null;
  end;
end $$;

-- 5. Payment finalisation confirms the booking, writes one invoice, and is idempotent
insert into public.payments (user_id, purpose, ref_id, amount_paise, razorpay_order_id)
values ('00000000-0000-0000-0000-0000000000b1', 'booking', current_setting('test.b_alice')::uuid, 250000, 'order_A');
select public.finalize_payment('order_A', 'pay_A', 'upi');
select public.finalize_payment('order_A', 'pay_A', 'upi');
do $$ begin
  if (select status || '/' || payment_status from public.bookings where id = current_setting('test.b_alice')::uuid) <> 'confirmed/paid' then raise exception 'booking not confirmed'; end if;
  if (select count(*) from public.invoices) <> 1 then raise exception 'expected exactly one invoice'; end if;
  if (select number from public.invoices) not like 'CRDC/20%/00001' then raise exception 'invoice number %', (select number from public.invoices); end if;
end $$;

-- 6. Expired holds free the slot; a late payment for a re-taken slot is flagged for refund
select set_config('test.b_bob', (public.create_booking_hold('00000000-0000-0000-0000-0000000000b2', '00000000-0000-0000-0000-00000000c001',
  pg_temp.slot('15:00'), 'in_person', 'Bob', 'bob@example.com', null, 'Asia/Kolkata', null, '[]')).id::text, false);
insert into public.payments (user_id, purpose, ref_id, amount_paise, razorpay_order_id)
values ('00000000-0000-0000-0000-0000000000b2', 'booking', current_setting('test.b_bob')::uuid, 250000, 'order_B');
update public.bookings set hold_expires_at = now() - interval '1 minute' where id = current_setting('test.b_bob')::uuid;
select public.create_booking_hold('00000000-0000-0000-0000-0000000000b3', '00000000-0000-0000-0000-00000000c001',
  pg_temp.slot('15:00'), 'online', 'Carol', 'carol@example.com', null, null, null, '[]');
select public.finalize_payment('order_B', 'pay_B', 'card');
do $$ begin
  if (select status || '/' || payment_status from public.bookings where id = current_setting('test.b_bob')::uuid) <> 'expired/refund_pending' then
    raise exception 'late payment not flagged: %', (select status || '/' || payment_status from public.bookings where id = current_setting('test.b_bob')::uuid); end if;
  if (select status from public.payments where razorpay_order_id = 'order_B') <> 'paid' then raise exception 'payment should be recorded'; end if;
end $$;

-- 7. Blocked dates have no slots
insert into public.availability_exceptions (date, kind, note) values (current_setting('test.day')::date + 1, 'holiday', 'Test holiday');
do $$ begin
  if exists (select 1 from public.get_available_slots('00000000-0000-0000-0000-00000000c001', current_setting('test.day')::date + 1)) then raise exception 'holiday has slots'; end if;
end $$;

-- 8. Custom hours override the weekly rule
insert into public.availability_exceptions (date, kind, start_time, end_time) values (current_setting('test.day')::date + 2, 'custom', '16:00', '18:00');
do $$ begin
  if (select count(*) from public.get_available_slots('00000000-0000-0000-0000-00000000c001', current_setting('test.day')::date + 2)) <> 3 then raise exception 'custom hours wrong'; end if;
end $$;

-- 9. RLS as Alice -------------------------------------------------------------
set role authenticated;
select set_config('request.jwt.claim.sub', '00000000-0000-0000-0000-0000000000b1', false);
do $$ begin
  if (select count(*) from public.bookings) <> 1 then raise exception 'alice sees % bookings', (select count(*) from public.bookings); end if;
  if (select count(*) from public.payments) <> 1 then raise exception 'alice payments visibility wrong'; end if;
  if (select count(*) from public.invoices) <> 1 then raise exception 'alice invoice visibility wrong'; end if;
  if (select count(*) from public.profiles) <> 1 then raise exception 'alice sees other profiles'; end if;
  begin update public.profiles set role = 'admin' where id = auth.uid(); raise exception 'role escalation allowed';
  exception when others then if sqlerrm not like 'Only an administrator%' then raise; end if; end;
  begin insert into public.entries (collection, slug, title) values ('journal', 'x', 'x'); raise exception 'customer wrote content';
  exception when insufficient_privilege then null; end;
  begin perform public.create_booking_hold(auth.uid(), '00000000-0000-0000-0000-00000000c001', now(), 'online', 'a', 'a@b.c', null, null, null, '[]'); raise exception 'customer called service-only function';
  exception when insufficient_privilege then null; end;
  begin perform public.finalize_payment('order_A', 'pay_x'); raise exception 'customer finalised a payment';
  exception when insufficient_privilege then null; end;
  begin perform public.admin_stats(30); raise exception 'customer saw stats';
  exception when others then if sqlerrm <> 'Not permitted' then raise; end if; end;
  begin update public.bookings set status = 'confirmed', amount_paise = 0;
    if exists (select 1 from public.bookings where amount_paise = 0) then raise exception 'customer edited booking'; end if;
  end;
end $$;
-- Alice reschedules (allowed: more than 24 h ahead) then cancels → refund pending
select public.reschedule_booking(current_setting('test.b_alice')::uuid, (current_setting('test.day')::date + '17:00'::time) at time zone 'Asia/Kolkata');
select public.cancel_booking(current_setting('test.b_alice')::uuid, 'Changed plans');
do $$ begin
  if (select status || '/' || payment_status || '/' || to_char(starts_at at time zone 'Asia/Kolkata', 'HH24:MI') from public.bookings where id = current_setting('test.b_alice')::uuid) <> 'cancelled/refund_pending/17:00' then
    raise exception 'reschedule/cancel wrong'; end if;
end $$;
-- Bob's data is invisible to Alice
select set_config('request.jwt.claim.sub', '00000000-0000-0000-0000-0000000000b2', false);
do $$ begin
  if exists (select 1 from public.bookings where user_id <> auth.uid()) then raise exception 'cross-user booking leak'; end if;
  begin perform public.cancel_booking(current_setting('test.b_alice')::uuid, 'x'); raise exception 'bob cancelled alice booking';
  exception when others then if sqlerrm <> 'Booking not found' then raise; end if; end;
end $$;
reset role;

-- 10. Visitors: published content only; enquiries allowed; spam limit ------------
insert into public.entries (collection, slug, title, status) values ('journal', 'draft-post', 'Draft', 'draft'), ('journal', 'live-post', 'Live', 'published'),
  ('journal', 'future-post', 'Future', 'scheduled');
update public.entries set publish_at = now() + interval '1 day' where slug = 'future-post';
set role anon;
select set_config('request.jwt.claim.sub', '', false);
do $$ begin
  if (select string_agg(slug, ',') from public.entries) <> 'live-post' then raise exception 'anon sees %', (select string_agg(slug, ',') from public.entries); end if;
  insert into public.requests (kind, name, email, data) values ('enquiry', 'V', 'v@example.com', '{"message":"hi"}');
  insert into public.requests (kind, name, email) values ('enquiry', 'V', 'v@example.com');
  insert into public.requests (kind, name, email) values ('enquiry', 'V', 'v@example.com');
  insert into public.requests (kind, name, email) values ('enquiry', 'V', 'v@example.com');
  insert into public.requests (kind, name, email) values ('enquiry', 'V', 'v@example.com');
  begin insert into public.requests (kind, name, email) values ('enquiry', 'V', 'v@example.com'); raise exception 'spam limit missing';
  exception when others then if sqlerrm not like 'Too many submissions%' then raise; end if; end;
  begin insert into public.requests (kind, name, email, status) values ('enquiry', 'W', 'w@example.com', 'completed'); end;
  if exists (select 1 from public.requests) then raise exception 'anon can read requests'; end if;
  begin perform 1 from public.bookings; end;
  if exists (select 1 from public.bookings) then raise exception 'anon can read bookings'; end if;
end $$;
reset role;
do $$ begin
  if (select status from public.requests where email = 'w@example.com') <> 'new' then raise exception 'anon could set request status'; end if;
end $$;

-- 11. Quotation: totals computed server-side; accept; deposit then balance ------
insert into public.requests (id, kind, user_id, name, email, data) values ('00000000-0000-0000-0000-00000000d001', 'commission', '00000000-0000-0000-0000-0000000000b1', 'Alice', 'alice@example.com', '{"type":"portrait"}');
insert into public.quotes (id, request_id, user_id, items, deposit_paise, status, total_paise)
values ('00000000-0000-0000-0000-00000000e001', '00000000-0000-0000-0000-00000000d001', '00000000-0000-0000-0000-0000000000b1',
  '[{"label":"Materials","amount_paise":1000000},{"label":"Labour","amount_paise":4000000}]', 1500000, 'sent', 1);
do $$ begin
  if (select total_paise from public.quotes where id = '00000000-0000-0000-0000-00000000e001') <> 5000000 then raise exception 'quote total not recalculated'; end if;
end $$;
set role authenticated;
select set_config('request.jwt.claim.sub', '00000000-0000-0000-0000-0000000000b1', false);
select public.respond_quote('00000000-0000-0000-0000-00000000e001', true);
reset role;
do $$ declare a int; pt text; begin
  select amount_paise, part into a, pt from public.quote_amount_due('00000000-0000-0000-0000-0000000000b1', '00000000-0000-0000-0000-00000000e001');
  if a <> 1500000 or pt <> 'deposit' then raise exception 'deposit due wrong % %', a, pt; end if;
end $$;
insert into public.payments (user_id, purpose, ref_id, part, amount_paise, razorpay_order_id)
values ('00000000-0000-0000-0000-0000000000b1', 'quote', '00000000-0000-0000-0000-00000000e001', 'deposit', 1500000, 'order_Q1');
select public.finalize_payment('order_Q1', 'pay_Q1');
do $$ declare a int; pt text; begin
  select amount_paise, part into a, pt from public.quote_amount_due('00000000-0000-0000-0000-0000000000b1', '00000000-0000-0000-0000-00000000e001');
  if a <> 3500000 or pt <> 'balance' then raise exception 'balance due wrong % %', a, pt; end if;
  if (select status from public.requests where id = '00000000-0000-0000-0000-00000000d001') <> 'in_progress' then raise exception 'request status not advanced'; end if;
end $$;

-- 12. Artwork order: reserve, prevent second buyer, mark sold on payment --------
insert into public.artworks (id, slug, title, price_mode, price_paise, shipping_paise, status)
values ('00000000-0000-0000-0000-00000000f001', 'w1', 'Work One', 'fixed', 9000000, 200000, 'published');
select set_config('test.order', (public.create_order_hold('00000000-0000-0000-0000-0000000000b2', array['00000000-0000-0000-0000-00000000f001']::uuid[], '{"name":"Bob"}')).id::text, false);
do $$ begin
  if (select total_paise from public.orders where id = current_setting('test.order')::uuid) <> 9200000 then raise exception 'order total wrong'; end if;
  begin perform public.create_order_hold('00000000-0000-0000-0000-0000000000b3', array['00000000-0000-0000-0000-00000000f001']::uuid[], '{}'); raise exception 'reserved artwork sold twice';
  exception when others then if sqlerrm not like 'One or more artworks%' then raise; end if; end;
end $$;
insert into public.payments (user_id, purpose, ref_id, amount_paise, razorpay_order_id)
values ('00000000-0000-0000-0000-0000000000b2', 'order', current_setting('test.order')::uuid, 9200000, 'order_O1');
select public.finalize_payment('order_O1', 'pay_O1');
do $$ begin
  if (select availability from public.artworks where slug = 'w1') <> 'sold' then raise exception 'artwork not sold'; end if;
  if (select status from public.orders where id = current_setting('test.order')::uuid) <> 'paid' then raise exception 'order not paid'; end if;
  if (select count(*) from public.invoices) <> 4 then raise exception 'expected 4 invoices, got %', (select count(*) from public.invoices); end if;
end $$;

-- 13. Courses: interest when undated; paid hold when dated; waitlist when full --
insert into public.courses (id, slug, title, fee_paise, seats, status) values ('00000000-0000-0000-0000-00000000aa01', 'c1', 'Course', 100000, 1, 'published');
do $$ begin
  if (public.create_course_hold('00000000-0000-0000-0000-0000000000b1', '00000000-0000-0000-0000-00000000aa01', 'A', 'a@x.io', null)).status <> 'interest' then raise exception 'undated course should register interest'; end if;
  update public.courses set starts_on = current_date + 30 where slug = 'c1';
  if (public.create_course_hold('00000000-0000-0000-0000-0000000000b2', '00000000-0000-0000-0000-00000000aa01', 'B', 'b@x.io', null)).status <> 'pending_payment' then raise exception 'seat hold wrong'; end if;
  if (public.create_course_hold('00000000-0000-0000-0000-0000000000b3', '00000000-0000-0000-0000-00000000aa01', 'C', 'c@x.io', null)).status <> 'waitlist' then raise exception 'waitlist wrong'; end if;
end $$;

-- 14. Admin analytics ---------------------------------------------------------
select public.track_view('/index.html', '', 'v1');
set role authenticated;
select set_config('request.jwt.claim.sub', '00000000-0000-0000-0000-0000000000a1', false);
do $$ declare s jsonb; begin
  s := public.admin_stats(30);
  if (s->>'views')::int <> 1 or (s->>'revenue_paise')::bigint <> 250000 + 250000 + 1500000 + 9200000 then raise exception 'stats wrong: %', s; end if;
  update public.profiles set role = 'editor' where email = 'bob@example.com';
end $$;
reset role;
do $$ begin
  if (select role from public.profiles where email = 'bob@example.com') <> 'editor' then raise exception 'admin could not set role'; end if;
end $$;


-- 15. CAPTCHA enforcement -----------------------------------------------------
insert into public.site_settings (key, value) values ('security', '{"captcha_required": true}');
set role anon;
do $$ begin
  begin insert into public.requests (kind, name, email) values ('enquiry', 'Bot', 'bot@example.com'); raise exception 'anon bypassed captcha (requests)';
  exception when insufficient_privilege then null; end;
  begin insert into public.newsletter_subscribers (email) values ('bot@example.com'); raise exception 'anon bypassed captcha (newsletter)';
  exception when insufficient_privilege then null; end;
end $$;
reset role;
-- The Edge Function inserts with the service role after verifying the token
set role service_role;
insert into public.requests (kind, name, email) values ('enquiry', 'Human', 'human@example.com');
reset role;
delete from public.site_settings where key = 'security';
set role anon;
insert into public.newsletter_subscribers (email) values ('ok@example.com');
reset role;


-- 14. Offline payment & tracking: commission and artwork purchase ----------------
insert into public.requests (id, kind, user_id, name, email, subject) values
  ('00000000-0000-0000-0000-00000000d101', 'commission', '00000000-0000-0000-0000-0000000000b2', 'Bob', 'bob@example.com', 'Portrait'),
  ('00000000-0000-0000-0000-00000000d102', 'artwork_enquiry', '00000000-0000-0000-0000-0000000000b2', 'Bob', 'bob@example.com', 'Artwork: W2');
insert into public.quotes (id, request_id, user_id, items, deposit_paise, status) values
  ('00000000-0000-0000-0000-00000000e101', '00000000-0000-0000-0000-00000000d101', '00000000-0000-0000-0000-0000000000b2', '[{"label":"Portrait","amount_paise":1000000}]', 400000, 'sent'),
  ('00000000-0000-0000-0000-00000000e102', '00000000-0000-0000-0000-00000000d102', '00000000-0000-0000-0000-0000000000b2', '[{"label":"W2","amount_paise":500000}]', 0, 'sent');
set role authenticated;
select set_config('request.jwt.claim.sub', '00000000-0000-0000-0000-0000000000b2', false);
do $$ begin
  -- receipt not allowed before acceptance
  begin insert into public.quote_payments (quote_id, user_id, amount_paise, file) values ('00000000-0000-0000-0000-00000000e101', auth.uid(), 400000, jsonb_build_object('path', auth.uid()::text || '/r.jpg'));
    raise exception 'receipt accepted before quote acceptance';
  exception when others then if sqlerrm not like 'This quotation is not awaiting payment%' then raise; end if; end;
end $$;
select public.respond_quote('00000000-0000-0000-0000-00000000e101', true);
select public.respond_quote('00000000-0000-0000-0000-00000000e102', true);
do $$ begin
  if (select stage from public.requests where id = '00000000-0000-0000-0000-00000000d101') <> 'accepted' then raise exception 'stage not accepted'; end if;
  -- customer cannot set payment details, change stage or confirm receipts
  update public.quotes set payment_link = 'x' where id = '00000000-0000-0000-0000-00000000e101';
  if (select payment_link from public.quotes where id = '00000000-0000-0000-0000-00000000e101') is not null then raise exception 'customer edited payment details'; end if;
  update public.requests set stage = 'delivered' where id = '00000000-0000-0000-0000-00000000d101';
  if (select stage from public.requests where id = '00000000-0000-0000-0000-00000000d101') <> 'accepted' then raise exception 'customer changed stage'; end if;
  begin insert into public.quote_payments (quote_id, user_id, amount_paise, file) values ('00000000-0000-0000-0000-00000000e101', auth.uid(), 400000, '{"path":"someoneelse/r.jpg"}');
    raise exception 'receipt outside own folder accepted';
  exception when others then if sqlerrm <> 'Please attach the payment receipt' then raise; end if; end;
end $$;
reset role;
-- staff send payment details
update public.quotes set payment_link = 'https://example.com/pay', bank_details = 'A/c 123', payment_part = 'advance', payment_requested_at = now()
 where id in ('00000000-0000-0000-0000-00000000e101', '00000000-0000-0000-0000-00000000e102');
set role authenticated;
select set_config('request.jwt.claim.sub', '00000000-0000-0000-0000-0000000000b2', false);
insert into public.quote_payments (id, quote_id, user_id, amount_paise, status, file) values
  ('00000000-0000-0000-0000-00000000f101', '00000000-0000-0000-0000-00000000e101', '00000000-0000-0000-0000-0000000000b2', 400000, 'confirmed', '{"path":"00000000-0000-0000-0000-0000000000b2/r.jpg"}'),
  ('00000000-0000-0000-0000-00000000f102', '00000000-0000-0000-0000-00000000e102', '00000000-0000-0000-0000-0000000000b2', 500000, 'submitted', '{"path":"00000000-0000-0000-0000-0000000000b2/r2.jpg"}');
do $$ begin
  if (select status from public.quote_payments where id = '00000000-0000-0000-0000-00000000f101') <> 'submitted' then raise exception 'customer self-confirmed receipt'; end if;
  if (select stage from public.requests where id = '00000000-0000-0000-0000-00000000d101') <> 'payment_review' then raise exception 'stage not payment_review'; end if;
  update public.quote_payments set status = 'confirmed' where id = '00000000-0000-0000-0000-00000000f101';
  if (select status from public.quote_payments where id = '00000000-0000-0000-0000-00000000f101') <> 'submitted' then raise exception 'customer confirmed own receipt'; end if;
end $$;
-- admin confirms both
select set_config('request.jwt.claim.sub', '00000000-0000-0000-0000-0000000000a1', false);
update public.quote_payments set status = 'confirmed' where id in ('00000000-0000-0000-0000-00000000f101', '00000000-0000-0000-0000-00000000f102');
insert into public.request_updates (request_id, title, body) values ('00000000-0000-0000-0000-00000000d101', 'Sketch done', 'First layer.');
update public.requests set stage = 'drying' where id = '00000000-0000-0000-0000-00000000d101';
reset role;
do $$ begin
  if (select status from public.quotes where id = '00000000-0000-0000-0000-00000000e101') <> 'deposit_paid' then raise exception 'commission quote not deposit_paid'; end if;
  if (select status from public.quotes where id = '00000000-0000-0000-0000-00000000e102') <> 'paid' then raise exception 'artwork quote not paid'; end if;
  if (select stage from public.requests where id = '00000000-0000-0000-0000-00000000d102') <> 'payment_confirmed' then raise exception 'artwork stage wrong'; end if;
  if (select stage || '/' || status from public.requests where id = '00000000-0000-0000-0000-00000000d101') <> 'drying/in_progress' then raise exception 'commission stage wrong'; end if;
  if (select stage from public.request_updates where request_id = '00000000-0000-0000-0000-00000000d101') <> 'in_progress' then raise exception 'update stage not recorded'; end if;
  if (select count(*) from public.notifications where user_id = '00000000-0000-0000-0000-0000000000b2' and title in ('Payment details added', 'Payment confirmed', 'New progress update', 'Drying & waiting period')) < 6 then raise exception 'notifications missing'; end if;
end $$;
-- other customers see nothing
set role authenticated;
select set_config('request.jwt.claim.sub', '00000000-0000-0000-0000-0000000000b1', false);
do $$ begin
  if exists (select 1 from public.quote_payments where user_id <> auth.uid()) then raise exception 'receipt leak'; end if;
  if exists (select 1 from public.request_updates) then raise exception 'progress update leak'; end if;
end $$;
reset role;
update public.requests set stage = 'delivered' where id = '00000000-0000-0000-0000-00000000d101';
do $$ begin
  if (select status from public.requests where id = '00000000-0000-0000-0000-00000000d101') <> 'completed' then raise exception 'delivered not completed'; end if;
end $$;


-- 15. GST, HSN / SAC and PAN --------------------------------------------------
insert into public.site_settings (key, value) values ('tax', '{"gstin":"19ABCDE1234F1Z5","pan":"ABCDE1234F","legal_name":"CRDC","state":"West Bengal","gst_consultations":true,"gst_artworks":true}')
  on conflict (key) do update set value = excluded.value;
insert into public.requests (id, kind, user_id, name, email, subject) values
  ('00000000-0000-0000-0000-00000000d201', 'commission', '00000000-0000-0000-0000-0000000000b2', 'Bob', 'bob@example.com', 'Mural');
insert into public.quotes (id, request_id, user_id, items, discount_paise, deposit_paise, status, gst_mode, place_of_supply) values
  ('00000000-0000-0000-0000-00000000e201', '00000000-0000-0000-0000-00000000d201', '00000000-0000-0000-0000-0000000000b2',
   '[{"label":"Painting","hsn":"9701","gst_rate":5,"amount_paise":1000000},{"label":"Consulting","hsn":"998399","gst_rate":18,"amount_paise":200000}]',
   120000, 0, 'sent', 'exclusive', 'Maharashtra');
do $$ declare q public.quotes; begin
  select * into q from public.quotes where id = '00000000-0000-0000-0000-00000000e201';
  -- discount shared 100000 / 20000: 900000 x 5% + 180000 x 18% = 45000 + 32400
  if q.tax_paise <> 77400 or q.total_paise <> 1157400 then raise exception 'GST total wrong: % / %', q.tax_paise, q.total_paise; end if;
  if q.tax->>'pan' <> 'ABCDE1234F' or q.tax->>'state' <> 'West Bengal' then raise exception 'quote tax snapshot missing'; end if;
  update public.quotes set gst_mode = 'none' where id = q.id;
  if (select total_paise from public.quotes where id = q.id) <> 1080000 then raise exception 'GST not removed'; end if;
  update public.quotes set gst_mode = 'exclusive' where id = q.id;
  begin update public.quotes set items = '[{"label":"x","hsn":"97A1","amount_paise":100}]' where id = q.id; raise exception 'bad HSN accepted';
  exception when others then if sqlerrm not like 'HSN / SAC code must be%' then raise; end if; end;
  begin update public.quotes set items = '[{"label":"x","gst_rate":7,"amount_paise":100}]' where id = q.id; raise exception 'bad rate accepted';
  exception when others then if sqlerrm not like 'GST rate%' then raise; end if; end;
  begin update public.quotes set buyer_gstin = '12345' where id = q.id; raise exception 'bad GSTIN accepted';
  exception when others then if sqlerrm <> 'The client GSTIN is not valid' then raise; end if; end;
end $$;
-- the customer sees the PAN on their own bill, but not in public settings
set role authenticated;
select set_config('request.jwt.claim.sub', '00000000-0000-0000-0000-0000000000b2', false);
select public.respond_quote('00000000-0000-0000-0000-00000000e201', true);
do $$ begin
  if exists (select 1 from public.site_settings where key = 'tax') then raise exception 'customer can read tax settings'; end if;
  if (select tax->>'pan' from public.quotes where id = '00000000-0000-0000-0000-00000000e201') <> 'ABCDE1234F' then raise exception 'customer cannot see PAN on bill'; end if;
end $$;
set role anon;
do $$ begin if exists (select 1 from public.site_settings where key = 'tax') then raise exception 'anon can read tax settings'; end if; end $$;
reset role;
-- issued bills keep the details they were issued with
update public.site_settings set value = value || '{"pan":"ZZZZZ9999Z"}' where key = 'tax';
update public.quotes set message = 'Thanks' where id = '00000000-0000-0000-0000-00000000e201';
do $$ begin
  if (select tax->>'pan' from public.quotes where id = '00000000-0000-0000-0000-00000000e201') <> 'ABCDE1234F' then raise exception 'accepted quote tax changed'; end if;
end $$;
-- consultation invoice gets the service SAC and rate, GST inside the price
update public.services set sac = '998399', gst_rate = 18 where id = (select service_id from public.bookings order by created_at limit 1);
insert into public.invoices (number, user_id, purpose, ref_id, items, total_paise)
  select 'TEST/GST/1', b.user_id, 'booking', b.id, '[{"label":"Session","amount_paise":118000}]', 118000 from public.bookings b order by b.created_at limit 1;
do $$ declare i public.invoices; begin
  select * into i from public.invoices where number = 'TEST/GST/1';
  if i.id is null then raise exception 'test invoice not created'; end if;
  if i.items->0->>'hsn' <> '998399' or (i.items->0->>'gst_rate')::numeric <> 18 then raise exception 'invoice codes missing: %', i.items; end if;
  if i.tax->>'mode' <> 'inclusive' or i.tax->>'gstin' <> '19ABCDE1234F1Z5' or i.tax->>'place_of_supply' <> 'West Bengal' then raise exception 'invoice tax snapshot wrong: %', i.tax; end if;
  begin update public.services set sac = 'abc' where sac = '998399'; raise exception 'bad SAC accepted';
  exception when check_violation then null; end;
end $$;
update public.site_settings set value = value || '{"gst_consultations":false}' where key = 'tax';
insert into public.invoices (number, user_id, purpose, ref_id, items, total_paise)
  select 'TEST/GST/2', b.user_id, 'booking', b.id, '[{"label":"Session","amount_paise":118000}]', 118000 from public.bookings b order by b.created_at limit 1;
do $$ begin
  if (select tax->>'mode' from public.invoices where number = 'TEST/GST/2') <> 'none' then raise exception 'GST applied while switched off'; end if;
end $$;

-- 16. Bill layout: rounding to the rupee, ship-to, letterhead snapshot -------
update public.site_settings set value = value || '{"tagline":"Creative Research","address":"Studio road","udyam":"UDYAM-WB-00-0000001","upi":"crdc@oksbi","account_no":"123456789","signature":"data:image/png;base64,AAAA","logo":"","gst_quotes":true}' where key = 'tax';
insert into public.requests (id, kind, user_id, name, email, subject) values
  ('00000000-0000-0000-0000-00000000d202', 'commission', '00000000-0000-0000-0000-0000000000b2', 'Bob', 'bob@example.com', 'Print');
insert into public.quotes (id, request_id, user_id, items, deposit_paise, status, gst_mode, place_of_supply, ship_address) values
  ('00000000-0000-0000-0000-00000000e202', '00000000-0000-0000-0000-00000000d202', '00000000-0000-0000-0000-0000000000b2',
   '[{"label":"Print","details":"A3 giclée","unit":"pcs","hsn":"4911","gst_rate":18,"amount_paise":123456}]', 0, 'draft', 'exclusive', 'West Bengal', '  Gallery, Kolkata  ');
do $$ declare q public.quotes; begin
  select * into q from public.quotes where id = '00000000-0000-0000-0000-00000000e202';
  -- 1234.56 + 18% (222.22) = 1456.78 → 1457.00, round off +0.22
  if q.tax_paise <> 22222 or q.total_paise <> 145700 or q.round_off_paise <> 22 then raise exception 'round off wrong: % / % / %', q.tax_paise, q.total_paise, q.round_off_paise; end if;
  if q.ship_address <> 'Gallery, Kolkata' then raise exception 'ship address not kept: %', q.ship_address; end if;
  if q.tax->>'udyam' <> 'UDYAM-WB-00-0000001' or q.tax->>'upi' <> 'crdc@oksbi' or q.tax->>'signature' is null or q.tax->>'tagline' <> 'Creative Research' then raise exception 'letterhead not in snapshot: %', q.tax; end if;
  if q.tax ? 'logo' or q.tax ? 'gst_quotes' then raise exception 'empty or non-text settings in snapshot: %', q.tax; end if;
  update public.quotes set items = '[{"label":"Print","amount_paise":100040}]', gst_mode = 'none' where id = q.id;
  select * into q from public.quotes where id = q.id;
  if q.total_paise <> 100000 or q.round_off_paise <> -40 then raise exception 'round down wrong: % / %', q.total_paise, q.round_off_paise; end if;
  begin update public.quotes set items = jsonb_build_array(jsonb_build_object('label', 'x', 'amount_paise', 100, 'details', repeat('a', 4001))) where id = q.id; raise exception 'long details accepted';
  exception when others then if sqlerrm not like 'Line details are too long%' then raise; end if; end;
end $$;

\echo '  ✓ slots, pricing, holds, double-booking, payments, refunds, RLS, spam limit, quotes, orders, courses, analytics, captcha, offline payments & tracking, GST & HSN, bill layout'
