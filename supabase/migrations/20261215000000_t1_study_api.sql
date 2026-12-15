-- Local untimed pilot. The only API entry point is public.t1_pilot.
alter table exam_private.attempts
  add column deadline_at timestamptz check (deadline_at is null),
  add column revision integer not null default 0,
  add column presentation_id uuid not null default gen_random_uuid(),
  add column availability_revision text;
alter table exam_private.attempt_questions add column viewed_at timestamptz;

create table exam_private.response_revisions (
  attempt_id uuid not null,
  ordinal integer not null,
  revision integer not null,
  selected_option smallint check (selected_option between 0 and 3),
  saved_at timestamptz not null default clock_timestamp(),
  primary key (attempt_id, revision),
  foreign key (attempt_id, ordinal) references exam_private.attempt_questions(attempt_id, ordinal)
);
create table exam_private.study_checks (
  attempt_id uuid not null,
  ordinal integer not null,
  revision integer not null,
  selected_option smallint not null check (selected_option between 0 and 3),
  correct boolean not null,
  checked_at timestamptz not null default clock_timestamp(),
  primary key (attempt_id, ordinal),
  foreign key (attempt_id, revision) references exam_private.response_revisions,
  foreign key (attempt_id, ordinal) references exam_private.attempt_questions(attempt_id, ordinal)
);
create table exam_private.receipts (
  user_id uuid not null,
  operation text not null,
  request_key uuid not null,
  fingerprint bytea not null,
  attempt_id uuid not null references exam_private.attempts,
  revision integer not null,
  primary key (user_id, operation, request_key)
);
create table exam_private.retained (
  user_id uuid not null,
  topic_key text not null,
  mode text not null,
  closed_at timestamptz not null,
  attempt_id uuid not null references exam_private.results,
  primary key (user_id, topic_key, mode)
);

create function exam_private.availability(p_actor uuid, p_mode text, p_size integer)
returns jsonb language plpgsql set search_path=pg_catalog,exam_private,pg_temp as $$
declare
  total int;
  unseen int;
  bank_row exam_private.bank;
  token text;
begin
  select * into strict bank_row from exam_private.bank for share;
  select count(*), count(*) filter (where s.question_id is null)
    into total, unseen from exam_private.questions q
    left join exam_private.seen_questions s on s.user_id=p_actor and s.question_id=q.question_id
    where q.approved and q.topic_key='tema-1-general';
  -- History only grows, and any bank edit rotates the opaque generation.
  token := encode(sha256(convert_to(jsonb_build_array('v1',p_actor,p_mode,p_size,
    bank_row.version,bank_row.guide_version,total,unseen)::text,'UTF8')),'hex');
  return jsonb_build_object('total',total,'unseen',unseen,'availabilityRevision',token,
    'needsConsent',total>=p_size and unseen<p_size,'possibleSizes',
    array(select n from unnest(array[10,20,30,50]) n where n<=total));
end $$;

-- Only called under the actor and owned-attempt locks. Never project global IDs or keys.
create function exam_private.project_attempt(a exam_private.attempts, initial boolean)
returns jsonb language sql stable set search_path=pg_catalog,exam_private,pg_temp as $$
  select jsonb_build_object('attemptId',a.attempt_id,'presentationId',a.presentation_id,
    'mode',a.mode,'deadline',a.deadline_at,'size',a.question_count,
    'status',case when initial then 'in_progress' else a.status end,
    'revision',case when initial then 0 else a.revision end,
    'questions',jsonb_agg(jsonb_build_object('ordinal',q.ordinal,'prompt',q.prompt,'options',q.options)
      || case when initial then '{}'::jsonb else jsonb_build_object('selectedOption',r.selected_option,
        'firstCheck',case when c.correct is not null then jsonb_build_object('correct',c.correct,
          'selectedOption',c.selected_option,'revision',c.revision) end) end order by q.ordinal))
  from exam_private.attempt_questions q
  left join exam_private.responses r using(attempt_id,ordinal)
  left join exam_private.study_checks c using(attempt_id,ordinal)
  where q.attempt_id=a.attempt_id
$$;

create function exam_private.summary(p_id uuid) returns jsonb
language sql stable set search_path=pg_catalog,exam_private,pg_temp as $$
  select jsonb_build_object('attemptId',r.attempt_id,'completedAt',r.completed_at,
    'correct',r.correct_count,'incorrect',r.incorrect_count,'blank',r.blank_count,
    'score',r.score,'checked',c.n,'gradedAtClose',r.correct_count+r.incorrect_count-c.n)
  from exam_private.results r cross join lateral (
    select count(*) n from exam_private.study_checks where attempt_id=r.attempt_id
  ) c where r.attempt_id=p_id
$$;

create function exam_private.write_answer(a exam_private.attempts, req jsonb)
returns jsonb language plpgsql set search_path=pg_catalog,exam_private,pg_temp as $$
declare
  checking boolean := req->>'action'='check';
  pos int := (req->>'ordinal')::int;
  choice smallint := (req->>'selectedOption')::smallint;
  expected int := (req->>'revision')::int;
  next_rev int := a.revision+1;
  answer smallint;
  prior exam_private.study_checks;
begin
  if checking and a.mode<>'study' then raise exception 'ATTEMPT_UNAVAILABLE'; end if;
  select correct_option into answer from exam_private.attempt_questions
    where attempt_id=a.attempt_id and ordinal=pos;
  if not found then raise exception 'QUESTION_NOT_FOUND'; end if;
  if checking and choice is null then
    select selected_option into choice from exam_private.responses where attempt_id=a.attempt_id and ordinal=pos;
    if choice is null then raise exception 'ANSWER_REQUIRED'; end if;
  end if;
  select * into prior from exam_private.study_checks where attempt_id=a.attempt_id and ordinal=pos;
  if found then
    if not checking or prior.selected_option is distinct from choice then raise exception 'ANSWER_LOCKED'; end if;
    if expected not in (prior.revision-1,a.revision) then raise exception 'REVISION_CONFLICT'; end if;
    return jsonb_build_object('revision',prior.revision,'correct',prior.correct);
  end if;
  if expected is distinct from a.revision then raise exception 'REVISION_CONFLICT'; end if;
  insert into exam_private.responses(attempt_id,ordinal,selected_option) values(a.attempt_id,pos,choice)
    on conflict(attempt_id,ordinal) do update set selected_option=excluded.selected_option,saved_at=clock_timestamp();
  insert into exam_private.response_revisions(attempt_id,ordinal,revision,selected_option)
    values(a.attempt_id,pos,next_rev,choice);
  update exam_private.attempts set revision=next_rev where attempt_id=a.attempt_id;
  if checking then
    insert into exam_private.study_checks(attempt_id,ordinal,revision,selected_option,correct)
      values(a.attempt_id,pos,next_rev,choice,choice=answer);
    return jsonb_build_object('revision',next_rev,'correct',choice=answer);
  end if;
  return jsonb_build_object('revision',next_rev);
end $$;

create function public.t1_pilot(p_actor uuid, p_request jsonb) returns jsonb
language plpgsql security definer set search_path=pg_catalog,exam_private,pg_temp as $$
declare
  op text := p_request->>'action';
  starting boolean := op in ('start_exam','start_study');
  topic constant text := 'tema-1-general';
  modality text := case when starting then substr(op,7) else p_request->>'mode' end;
  sz int;
  avail jsonb;
  id uuid;
  pos int;
  key_id uuid;
  digest bytea;
  receipt exam_private.receipts;
  a exam_private.attempts;
  q exam_private.attempt_questions;
  reply jsonb;
  unavailable constant jsonb := '{"processed":true,"detailAvailable":false}';
begin
  -- A single row serializes all modes, seen history, retries and revocation per learner.
  perform 1 from exam_private.pilot_access where user_id=p_actor and active for update;
  if not found then raise exception 'PILOT_ACCESS_REQUIRED'; end if;
  if op is null or op not in ('availability','start_exam','start_study','view','save','check','restore','submit','latest') then
    raise exception 'UNKNOWN_ACTION';
  end if;
  if starting or op in ('availability','latest') then
    if modality is null or modality not in ('exam','study') then raise exception 'INVALID_INPUT'; end if;
    if op='latest' then
      select r.attempt_id into id from exam_private.retained r
        join exam_private.attempts owned using(user_id,topic_key,mode,attempt_id)
        where r.user_id=p_actor and r.topic_key=topic and r.mode=modality and owned.status='submitted';
      return exam_private.summary(id);
    end if;
    if jsonb_typeof(p_request->'size') is distinct from 'number' or (p_request->>'size')::int not in (10,20,30,50)
      then raise exception 'INVALID_SIZE'; end if;
    sz := (p_request->>'size')::int;
    if op='availability' then return exam_private.availability(p_actor,modality,sz); end if;
    if jsonb_typeof(p_request->'allowSeen') is distinct from 'boolean' or
       jsonb_typeof(p_request->'availabilityRevision') is distinct from 'string' then raise exception 'INVALID_INPUT'; end if;
    digest := sha256(convert_to(jsonb_build_array('v1',op,sz,p_request->'allowSeen',p_request->'availabilityRevision')::text,'UTF8'));
  else
    id := (p_request->>'attemptId')::uuid;
  end if;
  if op in ('save','check','view') then
    if jsonb_typeof(p_request->'ordinal') is distinct from 'number' then raise exception 'INVALID_INPUT'; end if;
    pos := (p_request->>'ordinal')::int;
  end if;
  if op in ('save','check') then
    if jsonb_typeof(p_request->'revision') is distinct from 'number' or (p_request->>'revision')::int<0
       or not (p_request ? 'selectedOption') or jsonb_typeof(p_request->'selectedOption') not in ('number','null')
       or (p_request->>'selectedOption')::int not between 0 and 3 then raise exception 'INVALID_INPUT'; end if;
    digest := sha256(convert_to(jsonb_build_array('v1',op,id,pos,p_request->'revision',p_request->'selectedOption')::text,'UTF8'));
  end if;
  if starting or op='save' then
    key_id := (p_request->>'idempotencyKey')::uuid;
    if key_id is null then raise exception 'INVALID_INPUT'; end if;
    select * into receipt from exam_private.receipts
      where user_id=p_actor and operation=op and request_key=key_id;
    if found then
      if receipt.fingerprint<>digest then raise exception 'IDEMPOTENCY_CONFLICT'; end if;
      id := receipt.attempt_id;
    end if;
  end if;
  if starting and id is null then
    avail := exam_private.availability(p_actor,modality,sz);
    if avail->>'availabilityRevision' is distinct from p_request->>'availabilityRevision' then
      raise exception 'AVAILABILITY_CHANGED';
    end if;
    select s.attempt_id into id from exam_private.start_untimed_exam(p_actor,topic,sz,(p_request->>'allowSeen')::boolean) s limit 1;
    update exam_private.attempts set mode=modality,availability_revision=avail->>'availabilityRevision'
      where attempt_id=id;
    insert into exam_private.receipts values(p_actor,op,key_id,digest,id,0);
  end if;
  select * into a from exam_private.attempts where attempt_id=id and user_id=p_actor for update;
  if not found then raise exception 'ATTEMPT_NOT_FOUND'; end if;
  if a.status='submitted' and not exists(select 1 from exam_private.retained where user_id=p_actor
      and topic_key=topic and mode=a.mode and attempt_id=id) then return unavailable; end if;
  if starting or op='restore' then return exam_private.project_attempt(a,starting); end if;
  if op='save' and receipt.attempt_id is not null then return jsonb_build_object('revision',receipt.revision); end if;
  if op='submit' then
    if a.status='in_progress' then
      perform exam_private.submit_attempt(id);
      insert into exam_private.retained as current_result
        select p_actor,topic,a.mode,r.completed_at,id from exam_private.results r where r.attempt_id=id
        on conflict(user_id,topic_key,mode) do update set closed_at=excluded.closed_at,attempt_id=excluded.attempt_id
        where (excluded.closed_at,excluded.attempt_id)>(current_result.closed_at,current_result.attempt_id);
      if not found then return unavailable; end if;
    end if;
    return exam_private.summary(id);
  end if;
  if a.status<>'in_progress' then raise exception 'ATTEMPT_UNAVAILABLE'; end if;
  if op='view' then
    if a.presentation_id is distinct from (p_request->>'presentationId')::uuid then raise exception 'PRESENTATION_MISMATCH'; end if;
    update exam_private.attempt_questions set viewed_at=coalesce(viewed_at,clock_timestamp())
      where attempt_id=id and ordinal=pos returning * into q;
    if not found then raise exception 'QUESTION_NOT_FOUND'; end if;
    insert into exam_private.seen_questions(user_id,question_id) values(p_actor,q.question_id) on conflict do nothing;
    return (exam_private.project_attempt(a,false)->'questions')->(pos-1);
  end if;
  reply := exam_private.write_answer(a,p_request);
  if op='save' then
    insert into exam_private.receipts values(p_actor,op,key_id,digest,id,(reply->>'revision')::int);
  end if;
  return reply;
end $$;

revoke all on all tables in schema exam_private from public,anon,authenticated,service_role;
revoke all on all functions in schema exam_private from public,anon,authenticated,service_role;
revoke all on function public.t1_pilot(uuid,jsonb) from public,anon,authenticated,service_role;
create role t1_executor nologin noinherit nobypassrls;
grant usage on schema exam_private to t1_executor;
grant select on exam_private.questions,exam_private.bank,exam_private.pilot_access to t1_executor;
-- PostgreSQL requires UPDATE on at least one column for row locks.
grant update(singleton) on exam_private.bank to t1_executor;
grant update(lock_guard) on exam_private.pilot_access to t1_executor;
grant select,insert on exam_private.attempts,exam_private.attempt_questions,exam_private.responses,
  exam_private.results,exam_private.seen_questions,exam_private.response_revisions,exam_private.receipts,
  exam_private.study_checks,exam_private.retained to t1_executor;
grant update(viewed_at) on exam_private.attempt_questions to t1_executor;
grant update(mode,availability_revision,revision,status,submitted_at) on exam_private.attempts to t1_executor;
grant update(selected_option,saved_at) on exam_private.responses to t1_executor;
grant update(closed_at,attempt_id) on exam_private.retained to t1_executor;
grant execute on function exam_private.start_untimed_exam(uuid,text,integer,boolean),
  exam_private.submit_attempt(uuid),exam_private.availability(uuid,text,integer),
  exam_private.project_attempt(exam_private.attempts,boolean),exam_private.summary(uuid),
  exam_private.write_answer(exam_private.attempts,jsonb) to t1_executor;
grant create on schema public to t1_executor;
alter function public.t1_pilot(uuid,jsonb) owner to t1_executor;
revoke create on schema public from t1_executor;
grant execute on function public.t1_pilot(uuid,jsonb) to service_role;
