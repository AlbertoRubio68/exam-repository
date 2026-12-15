-- Private, untimed Tema 1 general pilot SQL primitives.
-- This is intentionally isolated from public.exam_attempts and official exams.
create schema if not exists exam_private;
revoke all on schema exam_private from public, anon, authenticated, service_role;

create table exam_private.pilot_access (
  user_id uuid primary key references auth.users(id) on delete cascade,
  active boolean not null default false,
  lock_guard boolean not null default true check (lock_guard)
);
create table exam_private.questions (
  question_id text primary key,
  topic_key text not null,
  prompt text not null,
  options jsonb not null constraint questions_options_check check (
    case when jsonb_typeof(options) = 'array' then
      jsonb_array_length(options) = 4
      and jsonb_typeof(options->0) = 'string'
      and jsonb_typeof(options->1) = 'string'
      and jsonb_typeof(options->2) = 'string'
      and jsonb_typeof(options->3) = 'string'
    else false end
  ),
  correct_option smallint not null check (correct_option between 0 and 3),
  approved boolean not null default false
);
-- Serialize new selections against bank edits, including withdrawals/inserts.
create table exam_private.bank (
  singleton boolean primary key default true check (singleton),
  version uuid not null default gen_random_uuid(),
  guide_version text
);
insert into exam_private.bank default values;
create function exam_private.bump_bank() returns trigger
language plpgsql set search_path=pg_catalog as $$
begin
  update exam_private.bank set version=gen_random_uuid();
  return null;
end $$;
create trigger bank_changed before insert or update or delete or truncate on exam_private.questions
for each statement execute function exam_private.bump_bank();

create table exam_private.seen_questions (
  user_id uuid not null references auth.users(id) on delete cascade,
  question_id text not null references exam_private.questions(question_id),
  first_seen_at timestamptz not null default clock_timestamp(),
  primary key (user_id, question_id)
);
create table exam_private.attempts (
  attempt_id uuid primary key default gen_random_uuid(),
  user_id uuid not null references auth.users(id),
  topic_key text not null check (topic_key = 'tema-1-general'),
  mode text not null check (mode in ('exam','study')),
  question_count integer not null check (question_count in (10,20,30,50)),
  allow_seen boolean not null,
  consented_at timestamptz,
  status text not null default 'in_progress' check (status in ('in_progress','submitted')),
  created_at timestamptz not null default clock_timestamp(),
  submitted_at timestamptz,
  policy text not null default 'untimed-v1' check (policy='untimed-v1'),
  check ((allow_seen and consented_at is not null) or (not allow_seen and consented_at is null))
);
create table exam_private.attempt_questions (
  attempt_id uuid not null references exam_private.attempts(attempt_id) on delete cascade,
  ordinal integer not null check (ordinal > 0),
  bank_version uuid not null,
  guide_version text,
  prompt text not null,
  options jsonb not null,
  correct_option smallint not null,
  question_id text not null references exam_private.questions(question_id),
  primary key (attempt_id, ordinal),
  unique (attempt_id, question_id)
);
create function exam_private.pin_question() returns trigger
language plpgsql set search_path=pg_catalog as $$
begin
  select b.version,b.guide_version,q.prompt,q.options,q.correct_option
    into strict new.bank_version,new.guide_version,new.prompt,new.options,new.correct_option
    from exam_private.questions q cross join exam_private.bank b
    where q.question_id=new.question_id and q.approved and q.topic_key='tema-1-general';
  return new;
end $$;
create trigger pin_question before insert on exam_private.attempt_questions
for each row execute function exam_private.pin_question();

create table exam_private.responses (
  attempt_id uuid not null,
  ordinal integer not null,
  selected_option smallint check (selected_option between 0 and 3),
  saved_at timestamptz not null default clock_timestamp(),
  primary key (attempt_id, ordinal),
  foreign key (attempt_id, ordinal) references exam_private.attempt_questions(attempt_id, ordinal)
);
create table exam_private.results (
  attempt_id uuid primary key references exam_private.attempts(attempt_id),
  correct_count integer not null,
  incorrect_count integer not null,
  blank_count integer not null,
  score numeric(4,2),
  completed_at timestamptz not null default clock_timestamp(),
  check (score is null or score between 0 and 10)
);

create or replace function exam_private.start_untimed_exam(
  p_user_id uuid, p_topic_key text, p_size integer, p_allow_seen boolean
) returns table(attempt_id uuid, question_id text, ordinal integer)
language plpgsql security invoker
set search_path = pg_catalog, exam_private
as $$
declare
  v_attempt uuid;
  v_total integer;
  v_unseen integer;
begin
  if p_topic_key is distinct from 'tema-1-general' then raise exception using message='TOPIC_NOT_ALLOWED'; end if;
  if p_size is null or p_size not in (10,20,30,50) then raise exception using message='INVALID_SIZE'; end if;
  if not exists(select 1 from exam_private.pilot_access a where a.user_id=p_user_id and a.active for update) then
    raise exception using message='PILOT_ACCESS_REQUIRED';
  end if;
  perform 1 from exam_private.bank for share;
  select count(*), count(*) filter(where s.question_id is null)
    into v_total, v_unseen
  from exam_private.questions q
  left join exam_private.seen_questions s on s.user_id=p_user_id and s.question_id=q.question_id
  where q.topic_key='tema-1-general' and q.approved;
  if v_total < p_size then raise exception using message='INSUFFICIENT_QUESTIONS'; end if;
  if v_unseen < p_size and not coalesce(p_allow_seen,false) then
    raise exception using message='CONSENT_REQUIRED';
  end if;
  insert into exam_private.attempts as new_attempt(user_id,topic_key,mode,question_count,allow_seen,consented_at)
  values(p_user_id,p_topic_key,'exam',p_size,coalesce(p_allow_seen,false),
    case when p_allow_seen then clock_timestamp() else null end)
  returning new_attempt.attempt_id into v_attempt;
  insert into exam_private.attempt_questions(attempt_id,ordinal,question_id)
  select v_attempt, row_number() over(order by chosen.bucket, random())::integer, chosen.question_id
  from (
    select q.question_id, case when s.question_id is null then 0 else 1 end as bucket
    from exam_private.questions q
    left join exam_private.seen_questions s on s.user_id=p_user_id and s.question_id=q.question_id
    where q.topic_key='tema-1-general' and q.approved
    order by bucket, random()
    limit p_size
  ) chosen;
  if (select count(*) from exam_private.attempt_questions aq where aq.attempt_id=v_attempt) <> p_size then
    raise exception 'INCOMPLETE_SELECTION';
  end if;
  return query select v_attempt, aq.question_id, aq.ordinal
    from exam_private.attempt_questions aq where aq.attempt_id=v_attempt order by aq.ordinal;
end;
$$;

create or replace function exam_private.submit_attempt(p_attempt_id uuid)
returns table(correct_count integer, incorrect_count integer, blank_count integer, score numeric)
language plpgsql security invoker
set search_path = pg_catalog, exam_private
as $$
declare
  v_attempt exam_private.attempts%rowtype;
  v_correct integer;
  v_incorrect integer;
  v_blank integer;
  v_score numeric(4,2);
  v_closed_at timestamptz;
begin
  select * into v_attempt from exam_private.attempts where attempt_id=p_attempt_id for update;
  if not found then raise exception using message='ATTEMPT_NOT_FOUND'; end if;
  if v_attempt.status='submitted' then
    return query select x.correct_count,x.incorrect_count,x.blank_count,x.score
      from exam_private.results x where x.attempt_id=p_attempt_id;
    return;
  end if;
  -- Effective manual close is accepted under lock, not when the result is written.
  v_closed_at := clock_timestamp();
  select count(*) filter(where r.selected_option=aq.correct_option)::integer,
         count(*) filter(where r.selected_option is not null and r.selected_option<>aq.correct_option)::integer,
         count(*) filter(where r.selected_option is null)::integer
    into v_correct,v_incorrect,v_blank
  from exam_private.attempt_questions aq
  left join exam_private.responses r using(attempt_id,ordinal)
  where aq.attempt_id=p_attempt_id;
  if v_correct+v_incorrect+v_blank <> v_attempt.question_count or v_attempt.policy <> 'untimed-v1' then
    raise exception 'INVALID_SELECTION';
  end if;
  if v_attempt.mode='exam' then
    v_score := greatest(0::numeric, round(10::numeric *
      (v_correct::numeric - v_incorrect::numeric / 3) / v_attempt.question_count, 2));
  else
    v_score := null;
  end if;
  insert into exam_private.results(attempt_id,correct_count,incorrect_count,blank_count,score,completed_at)
  values(p_attempt_id,v_correct,v_incorrect,v_blank,v_score,v_closed_at);
  update exam_private.attempts set status='submitted',submitted_at=(
    select completed_at from exam_private.results where attempt_id=p_attempt_id)
    where attempt_id=p_attempt_id;
  return query select v_correct,v_incorrect,v_blank,v_score;
end;
$$;

revoke all on all tables in schema exam_private from public, anon, authenticated, service_role;
revoke all on all functions in schema exam_private from public, anon, authenticated, service_role;
