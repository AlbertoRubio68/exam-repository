-- RC3 guide, references and explanations for the private untimed T1-100 pilot.
-- Additive: existing rows keep NULL values until the content backfill runs.
alter table exam_private.questions
  add column reference text,
  add column explanation text;
alter table exam_private.attempt_questions
  add column reference text,
  add column explanation text;

create or replace function exam_private.pin_question() returns trigger
language plpgsql set search_path=pg_catalog as $$
begin
  select b.version,b.guide_version,q.prompt,q.options,q.correct_option,q.reference,q.explanation
    into strict new.bank_version,new.guide_version,new.prompt,new.options,new.correct_option,
      new.reference,new.explanation
    from exam_private.questions q cross join exam_private.bank b
    where q.question_id=new.question_id and q.approved and q.topic_key='tema-1-general';
  return new;
end $$;

-- Only called under the actor and owned-attempt locks. Never project global IDs or keys
-- outside the RC3 windows: closed attempts or a study question with a valid first check.
create or replace function exam_private.project_attempt(a exam_private.attempts, initial boolean)
returns jsonb language sql stable set search_path=pg_catalog,exam_private,pg_temp as $$
  select jsonb_build_object('attemptId',a.attempt_id,'presentationId',a.presentation_id,
    'mode',a.mode,'deadline',a.deadline_at,'size',a.question_count,
    'status',case when initial then 'in_progress' else a.status end,
    'revision',case when initial then 0 else a.revision end,
    'questions',jsonb_agg(jsonb_build_object('ordinal',q.ordinal,'prompt',q.prompt,'options',q.options)
      || case when initial then '{}'::jsonb else jsonb_build_object('selectedOption',r.selected_option,
        'firstCheck',case when c.correct is not null then jsonb_build_object('correct',c.correct,
          'selectedOption',c.selected_option,'revision',c.revision) end) end
      || jsonb_build_object(
        'correctOption',case when (not initial) and (a.status='submitted' or
          (a.mode='study' and c.correct is not null)) then q.correct_option end,
        'explanation',case when (not initial) and (a.status='submitted' or
          (a.mode='study' and c.correct is not null)) then q.explanation end,
        'reference',case when (not initial) and (a.status='submitted' or
          (a.mode='study' and c.correct is not null)) then q.reference end)
      order by q.ordinal))
  from exam_private.attempt_questions q
  left join exam_private.responses r using(attempt_id,ordinal)
  left join exam_private.study_checks c using(attempt_id,ordinal)
  where q.attempt_id=a.attempt_id
$$;

create or replace function public.t1_pilot(p_actor uuid, p_request jsonb) returns jsonb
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
  if op is null or op not in ('availability','start_exam','start_study','view','save','check','restore','submit','latest','guide') then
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
  if op='guide' then
    if a.mode='exam' and a.status='in_progress' then raise exception 'GUIDE_UNAVAILABLE'; end if;
    return jsonb_build_object('path','guides/guia-estudi-agentrural.pdf',
      'guideVersion',(select guide_version from exam_private.bank));
  end if;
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
