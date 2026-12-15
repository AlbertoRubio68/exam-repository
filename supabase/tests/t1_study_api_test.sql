-- Synthetic, disposable DB only. Unexpected SQLSTATEs must fail the test.
begin;
set local plpgsql.check_asserts = on;
select plan(1);
create function pg_temp.expect_error(actor uuid, req jsonb, expected text) returns void
language plpgsql as $$
begin
  begin
    perform public.t1_pilot(actor,req);
  exception when sqlstate 'P0001' then
    if sqlerrm=expected then return; end if;
    raise;
  end;
  raise exception 'missing rejection: %',expected;
end $$;
create function pg_temp.start_request(actor uuid, modality text, n int, consent boolean) returns jsonb
language sql as $$
  select jsonb_build_object('action','start_'||modality,'size',n,'allowSeen',consent,
    'idempotencyKey',gen_random_uuid(),'availabilityRevision',public.t1_pilot(actor,
      jsonb_build_object('action','availability','size',n,'mode',modality))->>'availabilityRevision')
$$;

-- Deterministic failure after the mutations but before the receipt can commit.
create function pg_temp.fail_receipt() returns trigger language plpgsql as $$
begin
  if current_setting('test.fail_receipt',true)='yes' then raise exception 'TEST_RECEIPT_FAILURE'; end if;
  return new;
end $$;
create trigger receipt_failure before insert on exam_private.receipts for each row execute function pg_temp.fail_receipt();

-- Override only the synthetic close clock to exercise ties and late materialization.
create function pg_temp.close_clock() returns trigger language plpgsql as $$
begin
  new.completed_at:=coalesce(nullif(current_setting('test.closed',true),'')::timestamptz,new.completed_at);
  return new;
end $$;
create trigger close_clock before insert on exam_private.results for each row execute function pg_temp.close_clock();

do $$
declare
  u uuid:=gen_random_uuid(); other uuid:=gen_random_uuid();
  initial jsonb; start_req jsonb; target jsonb; view_req jsonb; save_req jsonb; check_req jsonb;
  restore_req jsonb; submit_req jsonb; guide_req jsonb; latest_req jsonb:='{"action":"latest","mode":"study"}';
  result jsonb; first_result jsonb; req jsonb; second jsonb; exam jsonb; unrelated jsonb;
  id uuid; winner uuid; loser uuid; role_name text; modality text; sz int;
  legacy_count int := (select count(*) from public.exam_attempts);
begin
  foreach role_name in array array['anon','authenticated','service_role'] loop
    assert not has_schema_privilege(role_name,'exam_private','USAGE');
    assert not exists(select from pg_class where relnamespace='exam_private'::regnamespace and relkind='r'
      and has_table_privilege(role_name,oid,'SELECT,INSERT,UPDATE,DELETE'));
    assert not exists(select from pg_proc where pronamespace='exam_private'::regnamespace
      and has_function_privilege(role_name,oid,'EXECUTE'));
    assert has_function_privilege(role_name,'public.t1_pilot(uuid,jsonb)','EXECUTE')=(role_name='service_role');
  end loop;
  assert not exists(select from pg_roles where rolname='t1_executor' and (rolsuper or rolcanlogin or rolbypassrls));
  assert not has_column_privilege('t1_executor','exam_private.questions','correct_option','UPDATE');
  assert not has_column_privilege('t1_executor','exam_private.pilot_access','user_id','UPDATE');
  assert not has_column_privilege('t1_executor','exam_private.pilot_access','active','UPDATE');
  insert into auth.users(id,email) values(u,'a@example.invalid'),(other,'b@example.invalid');
  insert into exam_private.pilot_access values(u,true),(other,true);
  update exam_private.bank set guide_version='guide-v1';
  insert into exam_private.questions(question_id,topic_key,prompt,options,correct_option,approved,reference,explanation)
    select 'synthetic-'||i,'tema-1-general','v1','["a","b","c","d"]',0,true,'ref-'||i,'exp-'||i from generate_series(1,50) i;
  declare
    bad jsonb; failed_constraint text;
    generation uuid := (select version from exam_private.bank);
  begin
    for bad in select value from jsonb_array_elements('[
      [{"text":"a","correct":true},null,"c","d"],
      [{"correct":true},"b","c","d"], ["a",null,"c","d"],
      ["a","b",["c"],"d"], ["a","b","c",false], [1,"b","c","d"],
      ["a","b","c"], ["a","b","c","d","e"], {}, null, "abcd"
    ]') loop
      begin
        insert into exam_private.questions(question_id,topic_key,prompt,options,correct_option,approved)
          values ('valid-peer','tema-1-general','v1','["a","b","c","d"]',0,true),
                 ('invalid','tema-1-general','v1',bad,0,true);
        raise exception 'accepted invalid options: %',bad;
      exception when check_violation then
        get stacked diagnostics failed_constraint = constraint_name;
        assert failed_constraint='questions_options_check';
      end;
      assert (select version from exam_private.bank)=generation;
      assert not exists(select from exam_private.questions where question_id in ('valid-peer','invalid'));
    end loop;
  end;
  perform pg_temp.expect_error(gen_random_uuid(),latest_req,'PILOT_ACCESS_REQUIRED');
  perform pg_temp.expect_error(u,'{"action":"availability","size":40,"mode":"exam"}','INVALID_SIZE');
  perform pg_temp.expect_error(u,'{"action":"constructor"}','UNKNOWN_ACTION');
  start_req:=pg_temp.start_request(u,'study',10,false);
  perform pg_temp.expect_error(u,start_req-'idempotencyKey','INVALID_INPUT');
  set local test.fail_receipt='yes';
  perform pg_temp.expect_error(u,start_req,'TEST_RECEIPT_FAILURE');
  assert not exists(select from exam_private.attempts where user_id=u);
  set local test.fail_receipt='no';
  set local role service_role;
  initial:=public.t1_pilot(u,start_req);
  reset role;
  assert initial->'deadline'='null' and initial->>'revision'='0';
  assert jsonb_array_length(initial->'questions')=10;
  assert not exists(select from jsonb_array_elements(initial->'questions') item
    where item-array['ordinal','prompt','options','correctOption','explanation','reference']<>'{}');
  assert not exists(select from jsonb_array_elements(initial->'questions') item
    where item->'correctOption'<>'null' or item->'explanation'<>'null' or item->'reference'<>'null');
  assert public.t1_pilot(u,start_req)=initial;
  assert (select count(*) from exam_private.attempts where user_id=u)=1;
  assert public.t1_pilot(u,latest_req) is null;
  perform pg_temp.expect_error(u,start_req||'{"size":20}','IDEMPOTENCY_CONFLICT');
  id:=(initial->>'attemptId')::uuid;
  assert (select bool_and(aq.reference='ref-'||substr(aq.question_id,11)
      and aq.explanation='exp-'||substr(aq.question_id,11))
    from exam_private.attempt_questions aq where attempt_id=id);
  target:=jsonb_build_object('attemptId',id);
  guide_req:=target||'{"action":"guide"}';
  view_req:=target||jsonb_build_object('action','view','ordinal',1,'presentationId',initial->'presentationId');
  restore_req:=target||'{"action":"restore"}';
  submit_req:=target||'{"action":"submit"}';
  check_req:=target||'{"action":"check","ordinal":1,"selectedOption":0,"revision":0}';
  save_req:=target||jsonb_build_object('action','save','ordinal',2,'selectedOption',1,'revision',1,'idempotencyKey',gen_random_uuid());
  foreach req in array array[view_req,restore_req,check_req,save_req,submit_req,guide_req] loop
    perform pg_temp.expect_error(other,req||jsonb_build_object('userId',u),'ATTEMPT_NOT_FOUND');
  end loop;
  assert public.t1_pilot(u,guide_req)=jsonb_build_object('path','guides/guia-estudi-agentrural.pdf',
    'guideVersion','guide-v1');
  perform pg_temp.expect_error(u,view_req-'presentationId','PRESENTATION_MISMATCH');
  perform pg_temp.expect_error(u,view_req||'{"presentationId":null}','PRESENTATION_MISMATCH');
  perform pg_temp.expect_error(u,view_req||jsonb_build_object('presentationId',gen_random_uuid()),'PRESENTATION_MISMATCH');
  perform pg_temp.expect_error(u,view_req||'{"ordinal":11}','QUESTION_NOT_FOUND');
  assert not exists(select from exam_private.seen_questions where user_id in (u,other));
  assert not exists(select from exam_private.attempt_questions where attempt_id=id and viewed_at is not null);
  req:=pg_temp.start_request(u,'exam',50,true);
  perform public.t1_pilot(u,view_req);
  perform public.t1_pilot(u,view_req);
  assert (select count(*) from exam_private.seen_questions where user_id=u)=1;
  assert (select count(*) from exam_private.attempt_questions where attempt_id=id and viewed_at is not null)=1;
  perform pg_temp.expect_error(u,req,'AVAILABILITY_CHANGED');
  perform pg_temp.expect_error(u,pg_temp.start_request(u,'exam',50,false),'CONSENT_REQUIRED');
  assert (select count(*) from exam_private.attempts where user_id=u)=1;
  assert (public.t1_pilot(other,'{"action":"availability","mode":"exam","size":50}')->>'unseen')='50';
  exam:=public.t1_pilot(u,pg_temp.start_request(u,'exam',50,true));
  perform pg_temp.expect_error(u,jsonb_build_object('action','guide','attemptId',exam->>'attemptId'),'GUIDE_UNAVAILABLE');
  assert (select ordinal from exam_private.attempt_questions join exam_private.seen_questions using(question_id)
    where user_id=u and attempt_id=(exam->>'attemptId')::uuid)=50;
  -- View the already seen question so the shared history remains unchanged.
  result:=public.t1_pilot(u,jsonb_build_object('action','view','attemptId',exam->'attemptId',
    'presentationId',exam->'presentationId','ordinal',50));
  assert result='{"ordinal":50,"prompt":"v1","options":["a","b","c","d"],"selectedOption":null,"firstCheck":null,"correctOption":null,"explanation":null,"reference":null}';
  result:=public.t1_pilot(u,jsonb_build_object('action','restore','attemptId',exam->'attemptId'));
  assert jsonb_array_length(exam->'questions')=50 and jsonb_array_length(result->'questions')=50;
  for i in 1..50 loop
    assert exam->'questions'->(i-1)=jsonb_build_object('ordinal',i,'prompt','v1','options','["a","b","c","d"]'::jsonb,
      'correctOption',null::int,'explanation',null::text,'reference',null::text);
    assert result->'questions'->(i-1)=(exam->'questions'->(i-1))||'{"selectedOption":null,"firstCheck":null}'::jsonb;
  end loop;
  req:=pg_temp.start_request(u,'study',10,false);
  update exam_private.bank set guide_version='guide-v2';
  update exam_private.questions set prompt='v2',options='["d","c","b","a"]',correct_option=3,approved=false,
    reference='ref-v2',explanation='exp-v2';
  perform pg_temp.expect_error(u,req,'AVAILABILITY_CHANGED');
  perform pg_temp.expect_error(u,pg_temp.start_request(u,'study',10,true),'INSUFFICIENT_QUESTIONS');
  assert public.t1_pilot(u,start_req)=initial;
  assert public.t1_pilot(u,view_req) @> '{"prompt":"v1","options":["a","b","c","d"]}';
  assert public.t1_pilot(u,restore_req)#>'{questions,0,options}'='["a","b","c","d"]';
  assert (select bool_and(guide_version='guide-v1' and bank_version<>(select version from exam_private.bank))
    from exam_private.attempt_questions where attempt_id=id);
  assert (select bool_and(aq.reference='ref-'||substr(aq.question_id,11)
      and aq.explanation='exp-'||substr(aq.question_id,11))
    from exam_private.attempt_questions aq where attempt_id=id);
  perform pg_temp.expect_error(u,check_req||'{"selectedOption":null}','ANSWER_REQUIRED');
  perform pg_temp.expect_error(u,check_req||'{"selectedOption":4}','INVALID_INPUT');
  perform pg_temp.expect_error(u,save_req-'selectedOption','INVALID_INPUT');
  perform pg_temp.expect_error(u,save_req-'idempotencyKey','INVALID_INPUT');
  perform pg_temp.expect_error(u,check_req||'{"revision":1}','REVISION_CONFLICT');
  perform pg_temp.expect_error(u,check_req||'{"ordinal":11}','QUESTION_NOT_FOUND');
  assert public.t1_pilot(u,check_req)='{"correct":true,"revision":1}';
  assert public.t1_pilot(u,check_req)='{"correct":true,"revision":1}';
  assert public.t1_pilot(u,restore_req)#>>'{questions,0,reference}' =
    (select 'ref-'||substr(question_id,11) from exam_private.attempt_questions where attempt_id=id and ordinal=1);
  assert public.t1_pilot(u,restore_req)#>>'{questions,0,explanation}' =
    (select 'exp-'||substr(question_id,11) from exam_private.attempt_questions where attempt_id=id and ordinal=1);
  assert public.t1_pilot(u,restore_req)#>>'{questions,0,correctOption}' =
    (select correct_option::text from exam_private.attempt_questions where attempt_id=id and ordinal=1);
  assert public.t1_pilot(u,restore_req)#>'{questions,1,correctOption}'='null'
    and public.t1_pilot(u,restore_req)#>'{questions,1,explanation}'='null'
    and public.t1_pilot(u,restore_req)#>'{questions,1,reference}'='null';
  perform pg_temp.expect_error(u,check_req||'{"selectedOption":3}','ANSWER_LOCKED');
  perform pg_temp.expect_error(u,save_req||'{"ordinal":1,"selectedOption":null}','ANSWER_LOCKED');
  assert (select selected_option from exam_private.responses where attempt_id=id and ordinal=1)=0;
  assert (select count(*) from exam_private.study_checks where attempt_id=id)=1;
  set local test.fail_receipt='yes';
  perform pg_temp.expect_error(u,save_req,'TEST_RECEIPT_FAILURE');
  set local test.fail_receipt='no';
  assert (select revision from exam_private.attempts where attempt_id=id)=1;
  assert (select count(*) from exam_private.response_revisions where attempt_id=id)=1;
  assert not exists(select from exam_private.responses where attempt_id=id and ordinal=2);
  assert public.t1_pilot(u,save_req)='{"revision":2}';
  assert public.t1_pilot(u,save_req)='{"revision":2}';
  perform pg_temp.expect_error(u,save_req||'{"selectedOption":0}','IDEMPOTENCY_CONFLICT');
  perform pg_temp.expect_error(u,save_req||jsonb_build_object('idempotencyKey',gen_random_uuid()),'REVISION_CONFLICT');
  assert public.t1_pilot(u,restore_req)#>>'{questions,0,firstCheck,correct}'='true';
  assert public.t1_pilot(u,restore_req)#>>'{questions,1,selectedOption}'='1';
  assert public.t1_pilot(u,restore_req)#>'{questions,1,correctOption}'='null'
    and public.t1_pilot(u,restore_req)#>'{questions,1,explanation}'='null'
    and public.t1_pilot(u,restore_req)#>'{questions,1,reference}'='null';
  assert public.t1_pilot(u,start_req)=initial;
  set local test.closed='2026-01-01 UTC';
  first_result:=public.t1_pilot(u,submit_req);
  assert first_result @> '{"correct":1,"incorrect":1,"blank":8,"checked":1,"gradedAtClose":1,"score":null}';
  assert public.t1_pilot(u,submit_req)=first_result;
  assert public.t1_pilot(u,restore_req)->>'status'='submitted';
  assert public.t1_pilot(u,guide_req)=jsonb_build_object('path','guides/guia-estudi-agentrural.pdf',
    'guideVersion','guide-v2');
  assert public.t1_pilot(u,restore_req)#>>'{questions,1,reference}'<>'null'
    and public.t1_pilot(u,restore_req)#>>'{questions,1,explanation}'<>'null'
    and public.t1_pilot(u,restore_req)#>>'{questions,1,correctOption}'<>'null';
  assert public.t1_pilot(u,latest_req)=first_result;
  assert public.t1_pilot(u,save_req)='{"revision":2}';
  perform pg_temp.expect_error(u,check_req,'ATTEMPT_UNAVAILABLE');
  perform pg_temp.expect_error(u,check_req||jsonb_build_object('attemptId',exam->'attemptId'),'ATTEMPT_UNAVAILABLE');
  perform public.t1_pilot(u,save_req||jsonb_build_object('attemptId',exam->'attemptId','idempotencyKey',gen_random_uuid(),
    'revision',0,'selectedOption',0));
  result:=public.t1_pilot(u,submit_req||jsonb_build_object('attemptId',exam->'attemptId'));
  assert result @> '{"correct":1,"score":0.20}';
  assert public.t1_pilot(u,jsonb_build_object('action','guide','attemptId',exam->>'attemptId'))
    =jsonb_build_object('path','guides/guia-estudi-agentrural.pdf','guideVersion','guide-v2');
  update exam_private.questions set approved=true;
  unrelated:=public.t1_pilot(other,pg_temp.start_request(other,'study',10,false));
  perform public.t1_pilot(other,submit_req||jsonb_build_object('attemptId',unrelated->'attemptId'));
  second:=public.t1_pilot(u,pg_temp.start_request(u,'study',20,false));
  req:=submit_req||jsonb_build_object('attemptId',second->'attemptId');
  assert public.t1_pilot(u,latest_req)=first_result;
  begin
    set local test.closed='2026-01-02 UTC';
    perform public.t1_pilot(u,req);
    assert public.t1_pilot(u,latest_req)->'attemptId'=second->'attemptId';
    raise sqlstate 'Z0001';
  exception when sqlstate 'Z0001' then null; end;
  assert public.t1_pilot(u,latest_req)=first_result;
  assert not exists(select from exam_private.results where attempt_id=(second->>'attemptId')::uuid);
  perform public.t1_pilot(u,req);
  winner:=greatest(id,(second->>'attemptId')::uuid);
  loser:=least(id,(second->>'attemptId')::uuid);
  assert public.t1_pilot(u,latest_req)->>'attemptId'=winner::text;
  assert public.t1_pilot(u,restore_req||jsonb_build_object('attemptId',loser))='{"processed":true,"detailAvailable":false}';
  assert public.t1_pilot(u,jsonb_build_object('action','guide','attemptId',loser))='{"processed":true,"detailAvailable":false}';
  set local test.closed='2025-01-01 UTC';
  second:=public.t1_pilot(u,pg_temp.start_request(u,'study',10,false));
  assert public.t1_pilot(u,submit_req||jsonb_build_object('attemptId',second->'attemptId'))='{"processed":true,"detailAvailable":false}';
  assert public.t1_pilot(u,latest_req)->>'attemptId'=winner::text;
  set local test.closed='2026-01-03 UTC';
  second:=public.t1_pilot(u,pg_temp.start_request(u,'study',30,false));
  perform public.t1_pilot(u,submit_req||jsonb_build_object('attemptId',second->'attemptId'));
  assert public.t1_pilot(u,latest_req)->'attemptId'=second->'attemptId';
  assert public.t1_pilot(other,latest_req)->'attemptId'=unrelated->'attemptId';
  assert public.t1_pilot(u,latest_req||'{"mode":"exam"}')=result;
  update exam_private.pilot_access set active=false where user_id=u;
  foreach req in array array[latest_req,restore_req,start_req,save_req,check_req,submit_req,view_req,guide_req] loop
    perform pg_temp.expect_error(u,req,'PILOT_ACCESS_REQUIRED');
  end loop;
  update exam_private.pilot_access set active=true where user_id=u;
  foreach req in array array[restore_req,submit_req,start_req,save_req] loop
    assert public.t1_pilot(u,req)='{"processed":true,"detailAvailable":false}';
  end loop;
  assert (select count(*) from exam_private.seen_questions where user_id=u)=1;
  foreach modality in array array['exam','study'] loop
    foreach sz in array array[10,20,30,50] loop
      result:=public.t1_pilot(u,pg_temp.start_request(u,modality,sz,true));
      assert jsonb_array_length(result->'questions')=sz and result->'deadline'='null';
      assert result#>>'{questions,0,prompt}'='v2';
    end loop;
  end loop;
  assert (select count(*) from public.exam_attempts)=legacy_count;
end $$;
select pass('T1 RPC: ACL, ownership, consent, snapshots, answer locks, rollback, retention and replay');
select * from finish();
rollback;
