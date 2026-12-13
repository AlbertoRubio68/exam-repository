-- Prepared, additive attempt/version barriers. Not applied to any database.
begin;

create or replace function public.guard_exam_attempt_current_version_v1()
returns trigger
language plpgsql
security invoker
set search_path = pg_catalog
as $$
begin
  if tg_op = 'UPDATE' and (new.exam_id is distinct from old.exam_id
      or new.exam_version_id is distinct from old.exam_version_id
      or new.user_id is distinct from old.user_id) then
    raise exception 'Attempt identity is immutable';
  end if;
  perform 1 from public.exam_catalog where id = new.exam_id for share;
  if not found then raise exception 'Unknown exam'; end if;
  perform 1 from public.exam_versions
    where id = new.exam_version_id and exam_id = new.exam_id and is_current;
  if not found then raise exception 'Attempt version is no longer current'; end if;
  return new;
end;
$$;

create trigger exam_attempts_current_version_guard
before insert or update on public.exam_attempts
for each row execute function public.guard_exam_attempt_current_version_v1();

create or replace function public.guard_exam_answer_current_version_v1()
returns trigger
language plpgsql
security invoker
set search_path = pg_catalog
as $$
declare
  attempt public.exam_attempts%rowtype;
begin
  select * into attempt from public.exam_attempts where id = new.attempt_id;
  if not found then raise exception 'Attempt not found'; end if;
  if attempt.status <> 'in_progress' then raise exception 'Attempt is closed'; end if;
  perform 1 from public.exam_catalog where id = attempt.exam_id for share;
  if not found then raise exception 'Unknown exam'; end if;
  perform 1 from public.exam_versions
    where id = attempt.exam_version_id and exam_id = attempt.exam_id and is_current;
  if not found then raise exception 'Attempt version is no longer current'; end if;
  return new;
end;
$$;

create trigger exam_attempt_answers_current_version_guard
before insert or update on public.exam_attempt_answers
for each row execute function public.guard_exam_answer_current_version_v1();

create or replace function public.submit_exam_attempt_v1(
  p_user_id uuid,
  p_attempt_id uuid,
  p_answers jsonb,
  p_score numeric
)
returns jsonb
language plpgsql
volatile
security invoker
set search_path = pg_catalog
as $$
declare
  attempt public.exam_attempts%rowtype;
  answer jsonb;
begin
  if p_user_id is null or p_attempt_id is null or p_score is null
    or p_score < 0 or p_answers is null or jsonb_typeof(p_answers) is distinct from 'array' then
    return jsonb_build_object('status', 'invalid');
  end if;
  select * into attempt from public.exam_attempts where id = p_attempt_id;
  if not found then return jsonb_build_object('status', 'reset'); end if;
  if attempt.user_id <> p_user_id then return jsonb_build_object('status', 'forbidden'); end if;
  if attempt.status <> 'in_progress' then return jsonb_build_object('status', 'invalid'); end if;

  -- Same stable parent lock and lock order as promotion (one attempt/exam).
  perform 1 from public.exam_catalog where id = attempt.exam_id for share;
  if not found then return jsonb_build_object('status', 'reset'); end if;
  perform 1 from public.exam_versions
    where id = attempt.exam_version_id and exam_id = attempt.exam_id and is_current;
  if not found then return jsonb_build_object('status', 'reset'); end if;

  for answer in select value from jsonb_array_elements(p_answers) loop
    if jsonb_typeof(answer) is distinct from 'object'
      or (select array_agg(k order by k) from jsonb_object_keys(answer) k)
        is distinct from array['is_correct','question_id','selected_option']::text[]
      or jsonb_typeof(answer->'question_id') is distinct from 'string'
      or coalesce(answer->>'question_id','') = ''
      or (answer->'selected_option' <> 'null'::jsonb and (
        jsonb_typeof(answer->'selected_option') is distinct from 'number'
        or (answer->>'selected_option')::numeric <> pg_catalog.trunc((answer->>'selected_option')::numeric)
      ))
      or jsonb_typeof(answer->'is_correct') is distinct from 'boolean' then
      return jsonb_build_object('status', 'invalid');
    end if;
  end loop;

  insert into public.exam_attempt_answers(attempt_id, question_id, selected_option, is_correct)
  select p_attempt_id, a.value->>'question_id',
    case when a.value->'selected_option' = 'null'::jsonb then null
      else (a.value->>'selected_option')::integer end,
    (a.value->>'is_correct')::boolean
  from jsonb_array_elements(p_answers) a(value)
  on conflict (attempt_id, question_id) do update set
    selected_option = excluded.selected_option, is_correct = excluded.is_correct;

  update public.exam_attempts set status = 'submitted', submitted_at = pg_catalog.now(), score = p_score
    where id = p_attempt_id and user_id = p_user_id and status = 'in_progress';
  if not found then return jsonb_build_object('status', 'reset'); end if;
  return jsonb_build_object('status', 'submitted');
end;
$$;

revoke all on function public.guard_exam_attempt_current_version_v1() from public, anon, authenticated;
revoke all on function public.guard_exam_answer_current_version_v1() from public, anon, authenticated;
revoke all on function public.submit_exam_attempt_v1(uuid, uuid, jsonb, numeric) from public, anon, authenticated;
grant execute on function public.submit_exam_attempt_v1(uuid, uuid, jsonb, numeric) to service_role;
commit;
