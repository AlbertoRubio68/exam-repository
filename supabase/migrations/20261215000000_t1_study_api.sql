-- Additive private study workflow for the untimed Tema 1 pilot.
revoke all on schema exam_private from public, anon, authenticated;

alter table exam_private.attempts add column if not exists deadline_at timestamptz;
alter table exam_private.attempts add column if not exists revision integer not null default 0;
alter table exam_private.attempts add column if not exists presentation_id uuid not null default gen_random_uuid();
alter table exam_private.attempt_questions add column if not exists viewed_at timestamptz;
create table exam_private.study_checks (
  attempt_id uuid not null references exam_private.attempts(attempt_id) on delete cascade,
  ordinal integer not null,
  selected_option smallint check (selected_option between 0 and 3),
  correct boolean not null,
  checked_at timestamptz not null default clock_timestamp(),
  primary key (attempt_id, ordinal),
  foreign key (attempt_id, ordinal) references exam_private.attempt_questions(attempt_id, ordinal)
);
create table exam_private.response_revisions (
  attempt_id uuid not null,
  ordinal integer not null,
  revision integer not null,
  selected_option smallint check (selected_option between 0 and 3),
  saved_at timestamptz not null default clock_timestamp(),
  primary key (attempt_id, ordinal, revision),
  foreign key (attempt_id, ordinal) references exam_private.attempt_questions(attempt_id, ordinal)
);
revoke all on all tables in schema exam_private from public, anon, authenticated;

create or replace function exam_private.start_study(p_user_id uuid,p_size integer,p_allow_seen boolean)
returns table(attempt_id uuid,question_id text,ordinal integer,presentation_id uuid,deadline timestamptz)
language plpgsql security definer set search_path=pg_catalog,exam_private as $$
declare v_id uuid; v_total int; v_unseen int;
begin
 if p_size not in (10,20,30,50) then raise exception using message='INVALID_SIZE'; end if;
 if not exists(select 1 from exam_private.pilot_access where user_id=p_user_id and active) then raise exception using message='PILOT_ACCESS_REQUIRED'; end if;
 select count(*),count(*) filter(where s.question_id is null) into v_total,v_unseen from exam_private.questions q left join exam_private.seen_questions s on s.user_id=p_user_id and s.question_id=q.question_id where q.topic_key='tema-1-general' and q.approved;
 if v_total<p_size then raise exception using message='INSUFFICIENT_QUESTIONS'; end if;
 if v_unseen<p_size and not coalesce(p_allow_seen,false) then raise exception using message='CONSENT_REQUIRED'; end if;
 insert into exam_private.attempts(user_id,topic_key,mode,question_count,allow_seen,consented_at,deadline_at) values(p_user_id,'tema-1-general','study',p_size,coalesce(p_allow_seen,false),case when p_allow_seen then clock_timestamp() end,null) returning exam_private.attempts.attempt_id into v_id;
 insert into exam_private.attempt_questions(attempt_id,ordinal,question_id)
 select v_id,row_number() over(order by x.bucket,random())::int,x.question_id from (select q.question_id,case when s.question_id is null then 0 else 1 end bucket from exam_private.questions q left join exam_private.seen_questions s on s.user_id=p_user_id and s.question_id=q.question_id where q.topic_key='tema-1-general' and q.approved order by bucket,random() limit p_size) x;
 return query select a.attempt_id,aq.question_id,aq.ordinal,a.presentation_id,a.deadline_at from exam_private.attempts a join exam_private.attempt_questions aq using(attempt_id) where a.attempt_id=v_id order by aq.ordinal;
end $$;

create or replace function exam_private.view_question(p_user_id uuid,p_attempt uuid,p_ordinal integer,p_presentation uuid)
returns table(question_id text,ordinal integer,prompt text,options jsonb,first_check jsonb)
language plpgsql security definer set search_path=pg_catalog,exam_private as $$
declare v_attempt exam_private.attempts%rowtype;
begin
 select * into v_attempt from exam_private.attempts where attempt_id=p_attempt and user_id=p_user_id for update;
 if not found or v_attempt.status<>'in_progress' then raise exception using message='ATTEMPT_UNAVAILABLE'; end if;
 if not exists(select 1 from exam_private.pilot_access where user_id=p_user_id and active) then raise exception using message='PILOT_ACCESS_REQUIRED'; end if;
 if v_attempt.presentation_id<>p_presentation then raise exception using message='PRESENTATION_MISMATCH'; end if;
 update exam_private.attempt_questions aq set viewed_at=coalesce(aq.viewed_at,clock_timestamp()) where aq.attempt_id=p_attempt and aq.ordinal=p_ordinal;
 insert into exam_private.seen_questions(user_id,question_id) select p_user_id,aq.question_id from exam_private.attempt_questions aq where aq.attempt_id=p_attempt and aq.ordinal=p_ordinal on conflict do nothing;
 return query select q.question_id,aq.ordinal,q.prompt,q.options,(select jsonb_build_object('selectedOption',c.selected_option,'correct',c.correct,'checkedAt',c.checked_at) from exam_private.study_checks c where c.attempt_id=p_attempt and c.ordinal=p_ordinal) from exam_private.attempt_questions aq join exam_private.questions q using(question_id) where aq.attempt_id=p_attempt and aq.ordinal=p_ordinal;
 if not found then raise exception using message='QUESTION_NOT_FOUND'; end if;
end $$;

create or replace function exam_private.save_response(p_user_id uuid,p_attempt uuid,p_ordinal integer,p_option smallint,p_revision integer)
returns integer language plpgsql security definer set search_path=pg_catalog,exam_private as $$
declare v_revision integer;
begin
 if not exists(select 1 from exam_private.attempts where attempt_id=p_attempt and user_id=p_user_id and status='in_progress' and revision=p_revision for update) then raise exception using message='REVISION_CONFLICT'; end if;
 if not exists(select 1 from exam_private.pilot_access where user_id=p_user_id and active) then raise exception using message='PILOT_ACCESS_REQUIRED'; end if;
 if not exists(select 1 from exam_private.attempt_questions where attempt_id=p_attempt and ordinal=p_ordinal) then raise exception using message='QUESTION_NOT_FOUND'; end if;
 v_revision:=p_revision+1;
 insert into exam_private.responses(attempt_id,ordinal,selected_option) values(p_attempt,p_ordinal,p_option) on conflict(attempt_id,ordinal) do update set selected_option=excluded.selected_option,saved_at=clock_timestamp();
 insert into exam_private.response_revisions(attempt_id,ordinal,revision,selected_option) values(p_attempt,p_ordinal,v_revision,p_option);
 update exam_private.attempts set revision=v_revision where attempt_id=p_attempt;
 return v_revision;
end $$;

create or replace function exam_private.check_study(p_user_id uuid,p_attempt uuid,p_ordinal integer,p_option smallint)
returns table(correct boolean)
language plpgsql security definer set search_path=pg_catalog,exam_private as $$
declare v_correct smallint; v_saved smallint;
begin
 if not exists(select 1 from exam_private.attempts where attempt_id=p_attempt and user_id=p_user_id and status='in_progress' and mode='study') then raise exception using message='ATTEMPT_UNAVAILABLE'; end if;
 if not exists(select 1 from exam_private.pilot_access where user_id=p_user_id and active) then raise exception using message='PILOT_ACCESS_REQUIRED'; end if;
 select q.correct_option,r.selected_option into v_correct,v_saved from exam_private.attempt_questions aq join exam_private.questions q using(question_id) left join exam_private.responses r using(attempt_id,ordinal) where aq.attempt_id=p_attempt and aq.ordinal=p_ordinal;
 if not found then raise exception using message='QUESTION_NOT_FOUND'; end if;
 insert into exam_private.study_checks(attempt_id,ordinal,selected_option,correct) values(p_attempt,p_ordinal,coalesce(p_option,v_saved),coalesce(p_option,v_saved)=v_correct) on conflict do nothing;
 return query select c.correct from exam_private.study_checks c where c.attempt_id=p_attempt and c.ordinal=p_ordinal;
end $$;

create or replace function exam_private.restore_attempt(p_user_id uuid,p_attempt uuid)
returns table(attempt_id uuid,mode text,question_count integer,revision integer,presentation_id uuid,deadline timestamptz,ordinal integer,question_id text,prompt text,options jsonb,selected_option smallint,first_check jsonb)
language plpgsql security definer set search_path=pg_catalog,exam_private as $$
begin
 if not exists(select 1 from exam_private.attempts where attempt_id=p_attempt and user_id=p_user_id) then raise exception using message='ATTEMPT_NOT_FOUND'; end if;
 if not exists(select 1 from exam_private.pilot_access where user_id=p_user_id and active) then raise exception using message='PILOT_ACCESS_REQUIRED'; end if;
 return query select a.attempt_id,a.mode,a.question_count,a.revision,a.presentation_id,a.deadline_at,aq.ordinal,q.question_id,q.prompt,q.options,r.selected_option,(select jsonb_build_object('correct',c.correct,'selectedOption',c.selected_option,'checkedAt',c.checked_at) from exam_private.study_checks c where c.attempt_id=a.attempt_id and c.ordinal=aq.ordinal) from exam_private.attempts a join exam_private.attempt_questions aq using(attempt_id) join exam_private.questions q using(question_id) left join exam_private.responses r using(attempt_id,ordinal) where a.attempt_id=p_attempt order by aq.ordinal;
end $$;

create or replace function exam_private.latest_result(p_user_id uuid,p_topic text,p_mode text)
returns table(attempt_id uuid,completed_at timestamptz,correct_count integer,incorrect_count integer,blank_count integer,score numeric,deadline timestamptz)
language sql security definer set search_path=pg_catalog,exam_private as $$
 select a.attempt_id,r.completed_at,r.correct_count,r.incorrect_count,r.blank_count,r.score,a.deadline_at from exam_private.attempts a join exam_private.results r using(attempt_id) where a.user_id=p_user_id and a.topic_key=p_topic and a.mode=p_mode and a.status='submitted' order by r.completed_at desc limit 1
$$;

create or replace function exam_private.submit_owned(p_user_id uuid,p_attempt_id uuid)
returns table(correct_count integer,incorrect_count integer,blank_count integer,score numeric)
language plpgsql security definer set search_path=pg_catalog,exam_private as $$
begin
 if not exists(select 1 from exam_private.pilot_access where user_id=p_user_id and active) then raise exception using message='PILOT_ACCESS_REQUIRED'; end if;
 if not exists(select 1 from exam_private.attempts where attempt_id=p_attempt_id and user_id=p_user_id) then raise exception using message='ATTEMPT_NOT_FOUND'; end if;
 return query select * from exam_private.submit_attempt(p_attempt_id);
end $$;

revoke all on all functions in schema exam_private from public,anon,authenticated;
grant execute on function exam_private.start_study(uuid,integer,boolean),exam_private.view_question(uuid,uuid,integer,uuid),exam_private.save_response(uuid,uuid,integer,smallint,integer),exam_private.check_study(uuid,uuid,integer,smallint),exam_private.restore_attempt(uuid,uuid),exam_private.latest_result(uuid,text,text),exam_private.submit_owned(uuid,uuid) to service_role;
