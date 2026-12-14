-- FILE #922 · Test data for the MySQL copy test · see docs/FILE-MAP.md
-- Test data for database/tests/run.sh: odd characters, JSON, arrays, time zones,
-- a user without email, invoice counter. Loaded on top of supabase/seed.sql.
alter table auth.users add column if not exists encrypted_password text, add column if not exists last_sign_in_at timestamptz, add column if not exists created_at timestamptz default now(), add column if not exists updated_at timestamptz default now();
insert into auth.users (id, email, encrypted_password, email_confirmed_at, raw_user_meta_data) values
 ('11111111-1111-1111-1111-111111111111','admin@example.com','$2a$10$abcdefghijklmnopqrstuuJ5x3Bq1Vb5Vf6Qy0XfQ1m0n6vK6eD2a', now(), '{"full_name":"Ädmin \"O''Neil\" \\ back"}'),
 ('22222222-2222-2222-2222-222222222222','cust@example.com','$2a$10$zyxwvutsrqponmlkjihgfeJ5x3Bq1Vb5Vf6Qy0XfQ1m0n6vK6eD2a', null, '{"full_name":"Customer\nNewline"}'),
 ('33333333-3333-3333-3333-333333333333', null, null, null, '{}');
update public.profiles set role='admin', address='{"city":"Kolkata","pin":"700001"}' where id='11111111-1111-1111-1111-111111111111';
insert into public.bookings (user_id, service_id, service_title, mode, starts_at, ends_at, blocked_until, customer_name, customer_email, attachments, amount_paise, status)
 select '22222222-2222-2222-2222-222222222222', id, title, 'online', '2027-01-05 10:00+05:30', '2027-01-05 11:00+05:30', '2027-01-05 11:15+05:30', 'Cust 😀', 'cust@example.com', '[{"path":"x/y.pdf"}]', 150000, 'confirmed' from public.services where is_active limit 1;
insert into public.requests (kind, user_id, name, email, subject, data) values ('commission','22222222-2222-2222-2222-222222222222','Cust','cust@example.com','Big painting','{"size":"4x6 ft","notes":"tab\there"}');
insert into public.quotes (request_id, user_id, items, status) select id, user_id, '[{"label":"Canvas","amount_paise":500000}]', 'sent' from public.requests;
insert into public.payments (user_id, purpose, ref_id, amount_paise, razorpay_order_id, status, raw) select user_id, 'booking', id, 150000, 'order_TEST1', 'paid', '{"a":1}' from public.bookings;
select nextval('public.invoice_seq'); select nextval('public.invoice_seq');
insert into public.invoices (number, user_id, payment_id, purpose, total_paise) select 'CRDC/26-27/00002', user_id, id, 'booking', 150000 from public.payments;
insert into public.course_registrations (course_id, user_id, name, email, status) select id, '22222222-2222-2222-2222-222222222222', 'Cust', 'cust@example.com', 'cancelled' from public.courses limit 1;
insert into public.course_registrations (course_id, user_id, name, email, status) select id, '22222222-2222-2222-2222-222222222222', 'Cust', 'cust@example.com', 'confirmed' from public.courses limit 1;
insert into public.notifications (user_id, title) values ('22222222-2222-2222-2222-222222222222','Hello');
insert into public.page_views (path) select '/p/' || g from generate_series(1,250) g;
insert into public.audit_log (actor, action, detail) values ('11111111-1111-1111-1111-111111111111','test','{"k":[1,2]}');
insert into public.newsletter_subscribers (email) values ('n@example.com');
