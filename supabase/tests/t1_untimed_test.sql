-- Synthetic contract tests for the private untimed Tema 1 pilot routines.
-- Run with: supabase test db (requires an available local Supabase/PostgreSQL stack).
begin;
select plan(24);

-- Keep fixtures isolated and synthetic. No legacy public exam rows are modified.
set local role postgres;
insert into auth.users(id,aud,role,email,encrypted_password,email_confirmed_at,created_at,updated_at,raw_app_meta_data,raw_user_meta_data)
values ('10000000-0000-0000-0000-000000000001','authenticated','authenticated','t1-pilot@example.test','',
        now(),now(),now(),'{}'::jsonb,'{}'::jsonb),
       ('20000000-0000-0000-0000-000000000002','authenticated','authenticated','t1-other@example.test','',
        now(),now(),now(),'{}'::jsonb,'{}'::jsonb)
on conflict (id) do nothing;
insert into exam_private.pilot_access(user_id, active)
values ('10000000-0000-0000-0000-000000000001', true);
insert into exam_private.questions(question_id, topic_key, prompt, options, correct_option, approved)
select 'q-' || n, 'tema-1-general', 'synthetic ' || n,
       '["a","b","c","d"]'::jsonb, (n % 4)::smallint, true
from generate_series(1, 55) n;
insert into exam_private.seen_questions(user_id, question_id)
select '10000000-0000-0000-0000-000000000001', 'q-' || n from generate_series(1, 40) n;
create temporary table public_attempt_count_before as
select count(*)::bigint as amount from public.exam_attempts;

select is((select count(*)::integer from exam_private.start_untimed_exam(
  '10000000-0000-0000-0000-000000000001', 'tema-1-general', 10, false)), 10,
  'selects requested N when unseen pool is sufficient');
select is((select count(distinct question_id)::integer from exam_private.start_untimed_exam(
  '10000000-0000-0000-0000-000000000001', 'tema-1-general', 10, false)), 10,
  'selection contains distinct questions');
select throws_ok($$select * from exam_private.start_untimed_exam(
  '10000000-0000-0000-0000-000000000001','tema-1-general',20,false)$$,
  'P0001', 'CONSENT_REQUIRED', 'requires consent to complete with seen questions');
select is((select count(*)::integer from exam_private.start_untimed_exam(
  '10000000-0000-0000-0000-000000000001','tema-1-general',20,true)),20,
  'consented selection remains full N');
select is((select count(*)::integer from exam_private.start_untimed_exam(
  '10000000-0000-0000-0000-000000000001','tema-1-general',30,true)),30,
  'supports N=30');
select is((select count(*)::integer from exam_private.start_untimed_exam(
  '10000000-0000-0000-0000-000000000001','tema-1-general',50,true)),50,
  'supports N=50');
select throws_ok($$select * from exam_private.start_untimed_exam(
  '10000000-0000-0000-0000-000000000001','tema-10-general',10,false)$$,
  'P0001','TOPIC_NOT_ALLOWED','rejects any other topic');
select throws_ok($$select * from exam_private.start_untimed_exam(
  '10000000-0000-0000-0000-000000000001','tema-1-general',15,false)$$,
  'P0001','INVALID_SIZE','rejects unsupported size');
select ok(not exists (
  select 1 from exam_private.start_untimed_exam(
    '10000000-0000-0000-0000-000000000001','tema-1-general',10,false) picked
  join exam_private.seen_questions seen using(question_id)
), 'unseen questions are preferred whenever enough exist');
select throws_ok($$select * from exam_private.start_untimed_exam(
  '20000000-0000-0000-0000-000000000002','tema-1-general',10,false)$$,
  'P0001','PILOT_ACCESS_REQUIRED','rejects identities without active access');
update exam_private.questions set approved=false where question_id in (
  select 'q-' || n from generate_series(1,46) n
);
select throws_ok($$select * from exam_private.start_untimed_exam(
  '10000000-0000-0000-0000-000000000001','tema-1-general',10,true)$$,
  'P0001','INSUFFICIENT_QUESTIONS','rejects insufficient eligible total even with consent');
update exam_private.questions set approved=true where question_id in (
  select 'q-' || n from generate_series(1,46) n
);

-- Score tests use a controlled fixture selection, not the random picker.
insert into exam_private.attempts(attempt_id,user_id,topic_key,mode,question_count,status,allow_seen,consented_at)
values ('20000000-0000-0000-0000-000000000001','10000000-0000-0000-0000-000000000001',
        'tema-1-general','exam',20,'in_progress',true,clock_timestamp());
insert into exam_private.attempt_questions(attempt_id, ordinal, question_id)
select '20000000-0000-0000-0000-000000000001', n, 'q-' || n
from generate_series(1,20) n;
insert into exam_private.responses(attempt_id,ordinal,selected_option)
select '20000000-0000-0000-0000-000000000001', aq.ordinal,
       case when aq.ordinal<=15 then q.correct_option
            when aq.ordinal<=18 then (q.correct_option+1)%4
            else null end
from exam_private.attempt_questions aq
join exam_private.questions q using(question_id)
where aq.attempt_id='20000000-0000-0000-0000-000000000001';
select is((exam_private.submit_attempt('20000000-0000-0000-0000-000000000001')).correct_count,15,
  'computes correct answers server-side');
select is((exam_private.submit_attempt('20000000-0000-0000-0000-000000000001')).incorrect_count,3,
  'computes incorrect answers server-side');
select is((exam_private.submit_attempt('20000000-0000-0000-0000-000000000001')).blank_count,2,
  'computes unanswered items as blanks');
select is((exam_private.submit_attempt('20000000-0000-0000-0000-000000000001')).score,7.00::numeric,
  'matches canonical 15/3/2 exam score without per-item rounding');

insert into exam_private.attempts(attempt_id,user_id,topic_key,mode,question_count,status,allow_seen,consented_at)
values ('30000000-0000-0000-0000-000000000001','10000000-0000-0000-0000-000000000001',
        'tema-1-general','exam',10,'in_progress',true,clock_timestamp());
insert into exam_private.attempt_questions(attempt_id, ordinal, question_id)
select '30000000-0000-0000-0000-000000000001', n, 'q-' || n
from generate_series(1,10) n;
select is((exam_private.submit_attempt('30000000-0000-0000-0000-000000000001')).score,0.00::numeric,
  'score floor is zero');

insert into exam_private.attempts(attempt_id,user_id,topic_key,mode,question_count,status,allow_seen,consented_at)
values ('40000000-0000-0000-0000-000000000001','10000000-0000-0000-0000-000000000001',
        'tema-1-general','study',10,'in_progress',true,clock_timestamp());
insert into exam_private.attempt_questions(attempt_id, ordinal, question_id)
select '40000000-0000-0000-0000-000000000001', n, 'q-' || n
from generate_series(1,10) n;
select ok((exam_private.submit_attempt('40000000-0000-0000-0000-000000000001')).score is null,
  'study summary omits exam score');
select is((select count(*)::bigint from public.exam_attempts),
  (select amount from public_attempt_count_before),
  'legacy public exam attempts are untouched');
select ok(not exists (
  select 1 from pg_proc p
  cross join lateral aclexplode(coalesce(p.proacl,acldefault('f',p.proowner))) acl
  where p.oid='exam_private.start_untimed_exam(uuid,text,integer,boolean)'::regprocedure
    and acl.grantee=0 and acl.privilege_type='EXECUTE'
), 'PUBLIC cannot directly execute selection');
select ok(not has_function_privilege('anon','exam_private.start_untimed_exam(uuid,text,integer,boolean)','EXECUTE'),
  'anon cannot directly execute selection');
select ok(not has_function_privilege('authenticated','exam_private.start_untimed_exam(uuid,text,integer,boolean)','EXECUTE'),
  'authenticated cannot directly execute selection');
select ok(not has_function_privilege('anon','exam_private.submit_attempt(uuid)','EXECUTE'),
  'anon cannot directly execute correction');
select ok(not has_function_privilege('authenticated','exam_private.submit_attempt(uuid)','EXECUTE'),
  'authenticated cannot directly execute correction');
select ok(not exists (
  select 1 from pg_proc p
  cross join lateral aclexplode(coalesce(p.proacl,acldefault('f',p.proowner))) acl
  where p.oid='exam_private.submit_attempt(uuid)'::regprocedure
    and acl.grantee=0 and acl.privilege_type='EXECUTE'
), 'PUBLIC cannot directly execute correction');
select * from finish();
rollback;
