-- AUTH-1: private exam schema, RLS and least-privilege client grants.
-- Content files referenced by exam_versions remain in the private
-- `exam-content` Storage bucket. Client roles never receive those columns.

create extension if not exists pgcrypto;

create table public.profiles (
  id uuid primary key references auth.users(id) on delete cascade,
  email text not null,
  display_name text,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

create table public.exam_catalog (
  id text primary key,
  title text not null,
  subtitle text,
  category text not null check (category in ('official', 'generated', 'topic')),
  question_count integer not null default 0 check (question_count >= 0),
  duration_minutes integer check (duration_minutes is null or duration_minutes > 0),
  available boolean not null default true,
  price_cents integer not null default 0 check (price_cents >= 0),
  stripe_price_id text,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

create table public.exam_versions (
  id uuid primary key default gen_random_uuid(),
  exam_id text not null references public.exam_catalog(id) on delete cascade,
  version text not null,
  -- These paths are intentionally not granted to anon/authenticated.
  content_path text not null,
  pdf_path text,
  checksum text,
  is_current boolean not null default false,
  created_at timestamptz not null default now(),
  unique (exam_id, version),
  unique (id, exam_id)
);

create unique index exam_versions_one_current_idx
  on public.exam_versions (exam_id)
  where is_current;

create table public.entitlements (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references public.profiles(id) on delete cascade,
  exam_id text not null references public.exam_catalog(id) on delete cascade,
  source text not null check (source in ('purchase', 'subscription', 'grant')),
  stripe_subscription_id text,
  valid_from timestamptz not null default now(),
  valid_until timestamptz,
  created_at timestamptz not null default now(),
  unique (user_id, exam_id),
  check (valid_until is null or valid_until > valid_from)
);

create table public.stripe_customers (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null unique references public.profiles(id) on delete cascade,
  stripe_customer_id text not null unique,
  created_at timestamptz not null default now()
);

create table public.stripe_subscriptions (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references public.profiles(id) on delete cascade,
  stripe_subscription_id text not null unique,
  stripe_price_id text,
  status text not null check (status in ('active', 'past_due', 'canceled', 'incomplete')),
  current_period_end timestamptz,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

create table public.stripe_webhook_events (
  id uuid primary key default gen_random_uuid(),
  stripe_event_id text not null unique,
  type text not null,
  processed_at timestamptz,
  payload jsonb not null,
  status text not null check (status in ('processed', 'ignored', 'failed'))
);

create table public.exam_attempts (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references public.profiles(id) on delete cascade,
  exam_id text not null references public.exam_catalog(id) on delete cascade,
  exam_version_id uuid not null,
  started_at timestamptz not null default now(),
  submitted_at timestamptz,
  score numeric,
  status text not null check (status in ('in_progress', 'submitted', 'expired')),
  check (
    (status = 'in_progress' and submitted_at is null)
    or (status in ('submitted', 'expired') and submitted_at is not null)
  ),
  foreign key (exam_version_id, exam_id)
    references public.exam_versions(id, exam_id)
);

create table public.exam_attempt_answers (
  id uuid primary key default gen_random_uuid(),
  attempt_id uuid not null references public.exam_attempts(id) on delete cascade,
  question_id text not null,
  selected_option integer,
  is_correct boolean,
  answered_at timestamptz not null default now(),
  unique (attempt_id, question_id)
);

comment on table public.exam_versions is
  'Versioned private exam content. Storage paths are backend-only columns.';
comment on table public.stripe_webhook_events is
  'Backend idempotency ledger for Stripe events; never exposed to client roles.';
comment on table public.exam_attempts is
  'Server-owned exam attempts. Correctness and score are calculated by Edge Functions.';

-- Shared timestamp trigger. SECURITY INVOKER is sufficient because only backend
-- code owns writes to these tables.
create or replace function public.set_updated_at()
returns trigger
language plpgsql
set search_path = public
as $$
begin
  new.updated_at = now();
  return new;
end;
$$;

create trigger profiles_set_updated_at
before update on public.profiles
for each row execute function public.set_updated_at();

create trigger exam_catalog_set_updated_at
before update on public.exam_catalog
for each row execute function public.set_updated_at();

create trigger stripe_subscriptions_set_updated_at
before update on public.stripe_subscriptions
for each row execute function public.set_updated_at();

-- Keep the public profile row in sync with Supabase Auth. The trigger is the
-- only client-independent path that creates a profile during signup.
create or replace function public.handle_new_user()
returns trigger
language plpgsql
security definer
set search_path = public
as $$
begin
  insert into public.profiles (id, email)
  values (new.id, coalesce(new.email, ''))
  on conflict (id) do update
    set email = excluded.email,
        updated_at = now();
  return new;
end;
$$;

create trigger on_auth_user_created
after insert on auth.users
for each row execute function public.handle_new_user();

-- SECURITY DEFINER avoids recursive RLS evaluation when an exam_versions or
-- exam_attempts policy checks entitlements. It accepts only the current JWT
-- user, so granting EXECUTE cannot be used to inspect another user's data.
create or replace function public.has_current_entitlement(p_exam_id text)
returns boolean
language sql
stable
security definer
set search_path = public
as $$
  select exists (
    select 1
    from public.entitlements
    where user_id = auth.uid()
      and exam_id = p_exam_id
      and valid_from <= now()
      and (valid_until is null or valid_until > now())
  );
$$;

alter table public.profiles enable row level security;
alter table public.exam_catalog enable row level security;
alter table public.exam_versions enable row level security;
alter table public.entitlements enable row level security;
alter table public.stripe_customers enable row level security;
alter table public.stripe_subscriptions enable row level security;
alter table public.stripe_webhook_events enable row level security;
alter table public.exam_attempts enable row level security;
alter table public.exam_attempt_answers enable row level security;

-- Public catalog metadata is safe to display. Availability is enforced in the
-- policy so unpublished rows cannot leak through PostgREST.
create policy exam_catalog_select_anon
on public.exam_catalog
for select
to anon
using (available);

create policy exam_catalog_select_authenticated
on public.exam_catalog
for select
to authenticated
using (available);

create policy profiles_select_own
on public.profiles
for select
to authenticated
using (auth.uid() = id);

create policy profiles_update_own
on public.profiles
for update
to authenticated
using (auth.uid() = id)
with check (auth.uid() = id);

create policy entitlements_select_own
on public.entitlements
for select
to authenticated
using (auth.uid() = user_id);

-- Metadata access is itself entitlement-gated. The column grant below further
-- prevents clients from obtaining the private Storage object paths.
create policy exam_versions_select_with_entitlement
on public.exam_versions
for select
to authenticated
using (public.has_current_entitlement(exam_id));

create policy exam_attempts_select_own
on public.exam_attempts
for select
to authenticated
using (auth.uid() = user_id);

create policy exam_attempt_answers_select_own
on public.exam_attempt_answers
for select
to authenticated
using (
  exists (
    select 1
    from public.exam_attempts
    where exam_attempts.id = exam_attempt_answers.attempt_id
      and exam_attempts.user_id = auth.uid()
  )
);

-- No policies are created for Stripe tables: RLS plus no client grants keeps
-- them backend-only. Attempts and answers are also server-owned; Edge
-- Functions use service_role to insert/update them after authorization.

-- Start from no client access and grant only the operations used by the SPA.
revoke all on all tables in schema public from public, anon, authenticated;
revoke all on all sequences in schema public from public, anon, authenticated;
revoke all on function public.set_updated_at() from public, anon, authenticated;
revoke all on function public.handle_new_user() from public, anon, authenticated;
revoke all on function public.has_current_entitlement(text) from public, anon;

grant usage on schema public to anon, authenticated;
grant select (
  id,
  title,
  subtitle,
  category,
  question_count,
  duration_minutes,
  available,
  price_cents,
  created_at,
  updated_at
) on public.exam_catalog to anon, authenticated;
grant select on public.profiles to authenticated;
grant update (display_name) on public.profiles to authenticated;
grant select (id, exam_id, source, valid_from, valid_until, created_at)
  on public.entitlements to authenticated;
grant select (id, exam_id, version, checksum, is_current, created_at)
  on public.exam_versions to authenticated;
grant select on public.exam_attempts to authenticated;
grant select (id, attempt_id, question_id, selected_option, answered_at)
  on public.exam_attempt_answers to authenticated;
grant execute on function public.has_current_entitlement(text) to authenticated;

-- Supabase's service_role is the only application role allowed to mutate
-- content, billing and attempts from Edge Functions.
grant all on all tables in schema public to service_role;
grant all on all sequences in schema public to service_role;
grant usage on schema public to service_role;
grant execute on all functions in schema public to service_role;

-- Claim is atomic: concurrent webhook deliveries cannot both process the same
-- event. Failed claims remain retryable because Stripe retries 5xx responses.
-- A stale processing claim is also retryable after a crashed invocation, while
-- the short lease prevents a concurrent healthy invocation from being replayed.
alter table public.stripe_webhook_events
  drop constraint stripe_webhook_events_status_check,
  add constraint stripe_webhook_events_status_check
    check (status in ('processing', 'processed', 'ignored', 'failed'));
alter table public.stripe_webhook_events
  add column claimed_at timestamptz;

create or replace function public.claim_stripe_webhook_event(
  p_event_id text,
  p_type text,
  p_payload jsonb
)
returns boolean
language plpgsql
security definer
set search_path = public
as $$
declare
  affected integer;
begin
  insert into public.stripe_webhook_events (
    stripe_event_id,
    type,
    payload,
    status,
    claimed_at
  )
  values (p_event_id, p_type, p_payload, 'processing', now())
  on conflict (stripe_event_id) do nothing;

  get diagnostics affected = row_count;
  if affected = 1 then
    return true;
  end if;

  update public.stripe_webhook_events
  set type = p_type,
      payload = p_payload,
      status = 'processing',
      claimed_at = now(),
      processed_at = null
  where stripe_event_id = p_event_id
    and (
      status = 'failed'
      or (
        status = 'processing'
        and claimed_at < now() - interval '10 minutes'
      )
    );

  get diagnostics affected = row_count;
  return affected = 1;
end;
$$;

revoke execute on function public.claim_stripe_webhook_event(text, text, jsonb)
  from public, anon, authenticated;
grant execute on function public.claim_stripe_webhook_event(text, text, jsonb)
  to service_role;
