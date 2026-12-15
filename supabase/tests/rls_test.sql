-- RLS contract tests for Supabase roles.
--
-- Run with: supabase test db
-- The fixture data is created inside this transaction and rolled back at the end.
-- Tests deliberately exercise both the SQL grants and row-level policies:
--   * anon can only see available catalog metadata;
--   * authenticated users cannot see private versions without a current entitlement;
--   * an entitlement is scoped to its owner;
--   * profiles, attempts and Stripe tables are private.

begin;

select plan(18);

-- Supabase's auth schema owns this table. The trigger created by the migration
-- creates the matching public.profiles rows for both fixture users.
set local role postgres;
delete from public.exam_catalog
where id in ('rls-public', 'rls-hidden');
delete from auth.users
where id in (
  '10000000-0000-0000-0000-000000000001',
  '20000000-0000-0000-0000-000000000002'
);
insert into auth.users (
  id,
  aud,
  role,
  email,
  encrypted_password,
  email_confirmed_at,
  created_at,
  updated_at,
  raw_app_meta_data,
  raw_user_meta_data
)
values
  (
    '10000000-0000-0000-0000-000000000001',
    'authenticated',
    'authenticated',
    'rls-a@example.test',
    '',
    now(),
    now(),
    now(),
    '{}'::jsonb,
    '{}'::jsonb
  ),
  (
    '20000000-0000-0000-0000-000000000002',
    'authenticated',
    'authenticated',
    'rls-b@example.test',
    '',
    now(),
    now(),
    now(),
    '{}'::jsonb,
    '{}'::jsonb
  )
on conflict (id) do nothing;

insert into public.exam_catalog (
  id,
  title,
  category,
  question_count,
  duration_minutes,
  available,
  price_cents
)
values
  ('rls-public', 'RLS public catalog fixture', 'topic', 1, 5, true, 0),
  ('rls-hidden', 'RLS hidden catalog fixture', 'topic', 1, 5, false, 0);

insert into public.exam_versions (
  id,
  exam_id,
  version,
  content_path,
  pdf_path,
  checksum,
  is_current
)
values
  (
    '30000000-0000-0000-0000-000000000003',
    'rls-public',
    '2026.01.01',
    'rls-public/2026.01.01.json',
    'rls-public/2026.01.01.pdf',
    'sha256:fixture',
    true
  );

insert into public.entitlements (
  user_id,
  exam_id,
  source,
  valid_from,
  valid_until
)
values
  (
    '10000000-0000-0000-0000-000000000001',
    'rls-public',
    'grant',
    now() - interval '1 minute',
    now() + interval '1 hour'
  );

insert into public.exam_attempts (
  id,
  user_id,
  exam_id,
  exam_version_id,
  status
)
values
  (
    '40000000-0000-0000-0000-000000000004',
    '10000000-0000-0000-0000-000000000001',
    'rls-public',
    '30000000-0000-0000-0000-000000000003',
    'in_progress'
  );

insert into public.exam_attempt_answers (
  id,
  attempt_id,
  question_id,
  selected_option,
  is_correct
)
values (
  '50000000-0000-0000-0000-000000000005',
  '40000000-0000-0000-0000-000000000004',
  'q-1',
  2,
  true
);

-- Public catalog metadata is intentionally available to anon, but unavailable
-- catalog entries are filtered by the policy.
set local role anon;
select is(
  (select count(id) from public.exam_catalog),
  1::bigint,
  'anon sees only available catalog entries'
);

-- There is no anon grant on private exam versions.
select throws_ok(
  $$select count(*) from public.exam_versions$$,
  '42501', null,
  'anon cannot read private exam versions'
);

-- A user without an entitlement cannot read any exam version metadata.
set local role authenticated;
select set_config(
  'request.jwt.claims',
  '{"sub":"20000000-0000-0000-0000-000000000002","role":"authenticated"}',
  true
);
select is(
  (select count(id) from public.exam_versions),
  0::bigint,
  'authenticated user without entitlement sees no exam versions'
);

-- An entitlement grants metadata access, but private storage paths are not in
-- the authenticated column grant. Edge Functions use service_role to resolve
-- those paths after checking entitlement.
select set_config(
  'request.jwt.claims',
  '{"sub":"10000000-0000-0000-0000-000000000001","role":"authenticated"}',
  true
);
select is(
  (select count(id) from public.exam_versions),
  1::bigint,
  'authenticated user with a current entitlement sees its exam version'
);
select throws_ok(
  $$select content_path from public.exam_versions$$,
  '42501', null,
  'authenticated clients cannot read private storage paths'
);

-- Entitlements and profiles are owner-scoped.
select is(
  (select count(id) from public.entitlements),
  1::bigint,
  'user sees its own entitlement'
);
select is(
  (select count(id) from public.profiles),
  1::bigint,
  'user sees only its own profile'
);

select set_config(
  'request.jwt.claims',
  '{"sub":"20000000-0000-0000-0000-000000000002","role":"authenticated"}',
  true
);
select is(
  (select count(id) from public.entitlements),
  0::bigint,
  'user cannot see another user entitlement'
);
select is(
  (select count(id) from public.exam_attempts),
  0::bigint,
  'user cannot see another user attempt'
);
select is(
  (select count(id) from public.exam_attempt_answers),
  0::bigint,
  'user cannot see another user answer'
);

-- The attempts policy is owner-scoped and Stripe data has no client grant.
select set_config(
  'request.jwt.claims',
  '{"sub":"10000000-0000-0000-0000-000000000001","role":"authenticated"}',
  true
);
select is(
  (select count(id) from public.exam_attempts),
  1::bigint,
  'user sees its own attempt'
);
select is(
  (select count(id) from public.exam_attempt_answers),
  1::bigint,
  'user sees its own answer without the answer key'
);
select throws_ok(
  $$select is_correct from public.exam_attempt_answers$$,
  '42501', null,
  'authenticated clients cannot read answer correctness directly'
);
select throws_ok(
  $$select count(*) from public.stripe_customers$$,
  '42501', null,
  'authenticated clients cannot read Stripe customers'
);
select throws_ok(
  $$select count(*) from public.stripe_subscriptions$$,
  '42501', null,
  'authenticated clients cannot read Stripe subscriptions'
);
select throws_ok(
  $$select count(*) from public.stripe_webhook_events$$,
  '42501', null,
  'authenticated clients cannot read Stripe webhook events'
);
select throws_ok(
  $$insert into public.exam_attempts (user_id, exam_id, exam_version_id, status)
    values ('10000000-0000-0000-0000-000000000001', 'rls-public',
      '30000000-0000-0000-0000-000000000003', 'in_progress')$$,
  '42501', null,
  'authenticated clients cannot create server-owned attempts'
);

set local role anon;
select throws_ok(
  $$select count(*) from public.profiles$$,
  '42501', null,
  'anon cannot read profiles'
);

select * from finish();
rollback;
