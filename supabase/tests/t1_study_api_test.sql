-- Synthetic local integration assertions; run after both T1 migrations.
begin;
do $$
declare u uuid:='10000000-0000-0000-0000-000000000001'; v uuid; v_exam uuid; pres uuid; rev int; c boolean; n int; result record; sz int;
begin
 insert into auth.users(id,email) values(u,'synthetic@example.invalid');
 insert into exam_private.pilot_access values(u,true);
 insert into exam_private.questions(question_id,topic_key,prompt,options,correct_option,approved)
 select 'synthetic-'||i,'tema-1-general','Synthetic prompt '||i,'["a","b","c","d"]'::jsonb,0,true from generate_series(1,50) i;
 select s.attempt_id,s.presentation_id into v,pres from exam_private.start_study(u,10,false) s limit 1;
 if (select count(*) from exam_private.attempt_questions where attempt_id=v)<>10 then raise exception 'size'; end if;
 if (select deadline_at from exam_private.attempts where attempt_id=v) is not null then raise exception 'deadline must be null'; end if;
 perform * from exam_private.view_question(u,v,1,pres);
 begin
   perform * from exam_private.view_question(u,v,1,gen_random_uuid());
   raise exception 'presentation binding missing';
 exception when others then if sqlerrm='presentation binding missing' then raise; end if; end;
 if (select count(*) from exam_private.attempt_questions where attempt_id=v and viewed_at is not null)<>1 then raise exception 'view not recorded'; end if;
 rev:=exam_private.save_response(u,v,1,0::smallint,0);
 if rev<>1 then raise exception 'revision'; end if;
 select x.correct into c from exam_private.check_study(u,v,1,0::smallint) x;
 if not c then raise exception 'check incorrect'; end if;
 select x.correct into c from exam_private.check_study(u,v,1,1::smallint) x;
 if not c then raise exception 'first check not immutable'; end if;
 if (select count(*) from exam_private.study_checks where attempt_id=v and ordinal=1)<>1 then raise exception 'check count'; end if;
 select * into result from exam_private.submit_owned(u,v);
 if result.correct_count<>1 or result.score is not null then raise exception 'study result'; end if;
 select * into result from exam_private.submit_owned(u,v);
 if result.correct_count<>1 then raise exception 'submit not idempotent'; end if;
 if (select count(*) from exam_private.latest_result(u,'tema-1-general','study'))<>1 then raise exception 'latest'; end if;
 select s.attempt_id into v_exam from exam_private.start_untimed_exam(u,'tema-1-general',10,false) s limit 1;
 select * into result from exam_private.submit_owned(u,v_exam);
 if result.score is null then raise exception 'exam score missing'; end if;
 for sz in select unnest(array[10,20,30,50]) loop
   if (select count(*) from exam_private.start_study(u,sz,true))<>sz then raise exception 'study size %',sz; end if;
   if (select count(*) from exam_private.start_untimed_exam(u,'tema-1-general',sz,true))<>sz then raise exception 'exam size %',sz; end if;
 end loop;
 insert into exam_private.seen_questions(user_id,question_id) select u,question_id from exam_private.questions on conflict do nothing;
 begin
   perform * from exam_private.start_study(u,10,false);
   raise exception 'consent unexpectedly omitted';
 exception when others then if sqlerrm='consent unexpectedly omitted' then raise; end if; end;
 if (select count(*) from exam_private.start_study(u,10,true))<>10 then raise exception 'consented start'; end if;
 begin
   perform * from exam_private.restore_attempt('20000000-0000-0000-0000-000000000002',v);
   raise exception 'ownership check missing';
 exception when others then if sqlerrm='ownership check missing' then raise; end if; end;
 update exam_private.pilot_access set active=false where user_id=u;
 begin
   perform * from exam_private.start_study(u,10,false);
   raise exception 'expected access revoked failure';
 exception when others then if sqlerrm='expected access revoked failure' then raise; end if; end;
end $$;
rollback;
