// Real PostgreSQL integration tests. Never points at a hosted project.
import { test, before } from 'node:test';
import assert from 'node:assert/strict';
import { spawn, spawnSync } from 'node:child_process';
import { readFileSync } from 'node:fs';
const url = process.env.PROMOTION_TEST_DATABASE_URL;
if (!url || !/^postgres(?:ql)?:\/\/[^/]*@(?:127\.0\.0\.1|localhost):[0-9]+\/[a-z_]+$/.test(url)) {
  throw Error('PROMOTION_TEST_DATABASE_URL must explicitly select an ephemeral loopback test database');
}
const args = [url, '-X', '-qAt', '-v', 'ON_ERROR_STOP=1'];
function sql(text, ok = true) {
  const r = spawnSync('psql', args, { input: text, encoding: 'utf8', timeout: 20000 });
  if (r.error) throw r.error;
  if (ok) assert.equal(r.status, 0, r.stderr);
  else assert.notEqual(r.status, 0, 'expected PostgreSQL error');
  return r.stdout.trim();
}
const uuid = n => `00000000-0000-4000-8000-${String(n).padStart(12, '0')}`;
const checksum = 'a'.repeat(64);
const entry = (exam = 'a', predecessor = 1, target = 2, version = 'v2', digest = checksum) => ({ exam_id: exam,
  expected_current_id: uuid(predecessor), id: uuid(target), version,
  content_path: `exams/${exam}/${version}-${digest}.json`, pdf_path: null, checksum: digest });
const plan = (entries = [entry()], request = 100) => ({ request_id: uuid(request), entries });
const call = (p, role = 'service_role') => `set role ${role}; select public.promote_exam_versions_with_reset_v1('${JSON.stringify(p)}'::jsonb); reset role;`;
function reset() {
  sql(`truncate public.exam_version_promotions_v1, public.exam_attempts, public.exam_versions, public.exam_catalog cascade;
    insert into public.exam_catalog(id,title,category) values ('a','synthetic','topic'),('b','synthetic','topic');
    insert into public.exam_versions(id,exam_id,version,content_path,checksum,is_current) values
    ('${uuid(1)}','a','v1','exams/a/v1.json','old',true),('${uuid(11)}','b','v1','exams/b/v1.json','old',true);`);
}
before(() => {
  // Dedicated empty database only. Bootstrap Supabase roles/auth for the actual historical schema.
  sql(`create role anon; create role authenticated; create role service_role bypassrls;
    create schema auth; create table auth.users(id uuid primary key,email text);
    create function auth.uid() returns uuid language sql as $$select null::uuid$$;`);
  sql(readFileSync('supabase/migrations/20261110000000_auth_schema.sql', 'utf8'));
  sql(readFileSync('supabase/migrations/20261211000000_exam_version_promotion_v1.sql', 'utf8'));
  sql(readFileSync('supabase/migrations/20261213000000_exam_version_promotion_with_reset_v1.sql', 'utf8'));
  sql(readFileSync('supabase/migrations/20261214000000_exam_attempt_version_barriers.sql', 'utf8'));
});
test('submit RPC atomically persists corrected answers and rejects stale attempts', () => {
  reset();
  sql(`insert into auth.users values ('${uuid(120)}','submit@example.invalid');
    insert into public.exam_attempts(id,user_id,exam_id,exam_version_id,status) values
      ('${uuid(121)}','${uuid(120)}','a','${uuid(1)}','in_progress');`);
  assert.equal(sql(`set role service_role; select public.submit_exam_attempt_v1('${uuid(120)}','${uuid(121)}',
    '[{"question_id":"fraction","selected_option":1.5,"is_correct":false}]'::jsonb, 100); reset role;`), '{"status": "invalid"}');
  assert.equal(sql(`select count(*) from public.exam_attempt_answers where attempt_id='${uuid(121)}'`), '0');
  assert.equal(sql(`set role service_role; select public.submit_exam_attempt_v1('${uuid(120)}','${uuid(121)}',
    '[{"question_id":"q1","selected_option":1,"is_correct":true}]'::jsonb, 100); reset role;`), '{"status": "submitted"}');
  assert.equal(sql(`select status || ':' || score::text from public.exam_attempts where id='${uuid(121)}'`), 'submitted:100');
  assert.equal(sql(`select selected_option || ':' || is_correct::text from public.exam_attempt_answers where attempt_id='${uuid(121)}'`), '1:true');
  sql(call(plan([entry('a',1,2)])));
  assert.equal(sql(`set role service_role; select public.submit_exam_attempt_v1('${uuid(120)}','${uuid(121)}', '[]'::jsonb, 0); reset role;`), '{"status": "reset"}');
  sql(`insert into public.exam_attempts(id,user_id,exam_id,exam_version_id,status) values
    ('${uuid(122)}','${uuid(120)}','a','${uuid(1)}','in_progress')`, false);
  sql(`insert into public.exam_attempt_answers(attempt_id,question_id,selected_option) values ('${uuid(121)}','late',0)`, false);
});

test('submit rollback keeps old status and answers when status update fails', () => {
  reset();
  sql(`insert into auth.users values ('${uuid(130)}','rollback-submit@example.invalid');
    insert into public.exam_attempts(id,user_id,exam_id,exam_version_id,status) values
      ('${uuid(131)}','${uuid(130)}','a','${uuid(1)}','in_progress');
    create function public.fail_submit_update() returns trigger language plpgsql as $$begin
      if new.status = 'submitted' then raise exception 'injected submit failure'; end if; return new; end$$;
    create trigger fail_submit_update before update on public.exam_attempts for each row execute function public.fail_submit_update();`);
  sql(`set role service_role; select public.submit_exam_attempt_v1('${uuid(130)}','${uuid(131)}',
    '[{"question_id":"q1","selected_option":1,"is_correct":true}]'::jsonb, 100); reset role;`, false);
  assert.equal(sql(`select status from public.exam_attempts where id='${uuid(131)}'`), 'in_progress');
  assert.equal(sql(`select count(*) from public.exam_attempt_answers where attempt_id='${uuid(131)}'`), '0');
  sql('drop trigger fail_submit_update on public.exam_attempts; drop function public.fail_submit_update()');
});

test('attempt barrier functions are invoker and submit execute is service-role only', () => {
  assert.equal(sql(`select prosecdef from pg_proc where oid='public.submit_exam_attempt_v1(uuid,uuid,jsonb,numeric)'::regprocedure`), 'f');
  assert.equal(sql(`select proconfig @> array['search_path=pg_catalog'] from pg_proc where oid='public.submit_exam_attempt_v1(uuid,uuid,jsonb,numeric)'::regprocedure`), 't');
  assert.equal(sql(`select has_function_privilege('service_role','public.submit_exam_attempt_v1(uuid,uuid,jsonb,numeric)','execute')`), 't');
  assert.equal(sql(`select has_function_privilege('authenticated','public.submit_exam_attempt_v1(uuid,uuid,jsonb,numeric)','execute')`), 'f');
});

test('success resets all attempts only for promoted exam and retry preserves later activity', () => {
  reset();
  sql(`insert into auth.users values ('${uuid(50)}','synthetic@example.invalid'),('${uuid(51)}','other@example.invalid');
    insert into public.exam_attempts(id,user_id,exam_id,exam_version_id,status,score,submitted_at) values
    ('${uuid(60)}','${uuid(50)}','a','${uuid(1)}','in_progress',null,null),
    ('${uuid(61)}','${uuid(51)}','a','${uuid(1)}','in_progress',null,null),
    ('${uuid(62)}','${uuid(50)}','b','${uuid(11)}','in_progress',null,null),
    ('${uuid(64)}','${uuid(51)}','b','${uuid(11)}','in_progress',null,null);
  insert into public.entitlements(user_id,exam_id,source,stripe_subscription_id) values
    ('${uuid(50)}','a','purchase','sub-synthetic-a'),('${uuid(51)}','b','subscription','sub-synthetic-b');
  insert into public.exam_attempt_answers(attempt_id,question_id,selected_option,is_correct) values
    ('${uuid(60)}','q1',1,true),('${uuid(61)}','q1',2,false),('${uuid(62)}','q1',1,true),('${uuid(64)}','q1',2,false);
    update public.exam_attempts set status='submitted', score=87, submitted_at=now() where id='${uuid(61)}';
    update public.exam_attempts set status='submitted', score=73, submitted_at=now() where id='${uuid(64)}';`);
  const before = sql(`select to_jsonb(v)-'is_current' from public.exam_versions v where id='${uuid(1)}'`);
  sql(call(plan()));
  assert.equal(sql(`select id from public.exam_versions where exam_id='a' and is_current`), uuid(2));
  assert.equal(sql(`select to_jsonb(v)-'is_current' from public.exam_versions v where id='${uuid(1)}'`), before);
  assert.equal(sql(`select count(*) from public.exam_attempts where exam_id='a'`), '0');
  assert.equal(sql(`select count(*) from public.exam_attempts where id='${uuid(61)}' and score=87`), '0');
  assert.equal(sql(`select count(*) from public.exam_attempt_answers where attempt_id='${uuid(61)}'`), '0');
  assert.equal(sql(`select count(*) from public.exam_attempts where exam_id='b'`), '2');
  assert.equal(sql(`select score from public.exam_attempts where id='${uuid(64)}'`), '73');
  assert.equal(sql(`select count(*) from public.exam_attempt_answers`), '2');
  assert.equal(sql(`select count(*) from public.profiles where id in ('${uuid(50)}','${uuid(51)}')`), '2');
  assert.equal(sql(`select count(*) from public.entitlements`), '2');
  assert.equal(sql(`select count(*) from public.entitlements where stripe_subscription_id like 'sub-synthetic-%'`), '2');
  assert.equal(sql(`select count(*) from public.exam_attempt_answers where attempt_id='${uuid(64)}'`), '1');
  // A fresh run created after success must survive exact request replay.
  sql(`insert into public.exam_attempts(id,user_id,exam_id,exam_version_id,status) values ('${uuid(63)}','${uuid(50)}','a','${uuid(2)}','in_progress')`);
  sql(call(plan()));
  assert.equal(sql(`select count(*) from public.exam_attempts where id='${uuid(63)}'`), '1');
});
test('rollback after deactivation: trigger fails activation and restores pointer/receipt', () => {
  reset();
  sql(`insert into auth.users values ('${uuid(70)}','rollback@example.invalid');
    insert into public.exam_attempts(id,user_id,exam_id,exam_version_id,status) values
    ('${uuid(71)}','${uuid(70)}','a','${uuid(1)}','in_progress');
    insert into public.exam_attempt_answers(attempt_id,question_id,selected_option) values ('${uuid(71)}','q1',1);`);
  sql(`create function public.test_fail() returns trigger language plpgsql as $$begin
    if new.is_current and new.version='v2' then raise exception 'injected activation failure'; end if; return new; end$$;
    create trigger test_fail before insert on public.exam_versions for each row execute function public.test_fail();`);
  sql(call(plan()), false);
  assert.equal(sql(`select id from public.exam_versions where exam_id='a' and is_current`), uuid(1));
  assert.equal(sql('select count(*) from public.exam_version_promotions_v1'), '0');
  assert.equal(sql(`select count(*) from public.exam_attempts where id='${uuid(71)}'`), '1');
  assert.equal(sql(`select count(*) from public.exam_attempt_answers where attempt_id='${uuid(71)}'`), '1');
  sql('drop trigger test_fail on public.exam_versions; drop function public.test_fail()');
});
test('successful reversed batch commits one successor per exam', () => {
  reset();
  sql(`insert into auth.users values ('${uuid(80)}','batch@example.invalid');
    insert into public.exam_attempts(user_id,exam_id,exam_version_id,status,submitted_at) values
    ('${uuid(80)}','a','${uuid(1)}','in_progress',null),('${uuid(80)}','b','${uuid(11)}','submitted',now());`);
  sql(call(plan([entry('b',11,12),entry()])));
  assert.equal(sql(`select string_agg(id::text,',' order by exam_id) from public.exam_versions where is_current`),`${uuid(2)},${uuid(12)}`);
  assert.equal(sql('select count(*) from public.exam_versions'),'4');
  assert.equal(sql('select count(*) from public.exam_attempts'),'0');
});
test('batch partial failure rolls back all exams and learner activity', () => {
  reset();
  sql(`insert into auth.users values ('${uuid(100)}','batch-a@example.invalid'),('${uuid(101)}','batch-b@example.invalid');
    insert into public.exam_attempts(id,user_id,exam_id,exam_version_id,status,score,submitted_at) values
    ('${uuid(110)}','${uuid(100)}','a','${uuid(1)}','in_progress',null,null),
    ('${uuid(111)}','${uuid(101)}','a','${uuid(1)}','in_progress',null,null),
    ('${uuid(112)}','${uuid(100)}','b','${uuid(11)}','in_progress',null,null),
    ('${uuid(113)}','${uuid(101)}','b','${uuid(11)}','in_progress',null,null);
    insert into public.exam_attempt_answers(attempt_id,question_id,selected_option,is_correct) values
    ('${uuid(110)}','q1',0,false),('${uuid(111)}','q1',1,true),
    ('${uuid(112)}','q1',2,false),('${uuid(113)}','q1',3,true);
    update public.exam_attempts set status='submitted', score=91, submitted_at=now() where id='${uuid(111)}';
    update public.exam_attempts set status='submitted', score=78, submitted_at=now() where id='${uuid(113)}';`);
  sql(call(plan([entry(), entry('b', 99, 12)])), false);
  assert.equal(sql('select count(*) from public.exam_versions where is_current'), '2');
  assert.equal(sql(`select count(*) from public.exam_versions where version='v2'`), '0');
  assert.equal(sql('select count(*) from public.exam_version_promotions_v1'), '0');
  assert.equal(sql('select count(*) from public.exam_attempts'), '4');
  assert.equal(sql('select count(*) from public.exam_attempt_answers'), '4');
  assert.equal(sql(`select string_agg(id::text || ':' || coalesce(score::text,'null'),',' order by id) from public.exam_attempts`),
    `${uuid(110)}:null,${uuid(111)}:91,${uuid(112)}:null,${uuid(113)}:78`);
});
test('stale CAS, collision, divergent retry and retry after successor fail closed', () => {
  reset(); sql(call(plan([entry('a', 99)])), false);
  sql(`insert into public.exam_versions(id,exam_id,version,content_path) values ('${uuid(3)}','a','v2','collision')`);
  sql(call(plan()), false);
  sql(`delete from public.exam_versions where id='${uuid(3)}'`); // synthetic fixture only
  sql(call(plan()));
  sql(call(plan([entry('a',1,3)])), false);
  sql(call(plan([entry('a',2,3,'v3', 'b'.repeat(64))],101)));
  sql(call(plan()), false);
  assert.equal(sql(`select id from public.exam_versions where exam_id='a' and is_current`), uuid(3));
});
test('same checksum is rejected without resetting learner activity', () => {
  reset();
  sql(`update public.exam_versions set checksum='${checksum}' where id='${uuid(1)}';
    insert into auth.users values ('${uuid(90)}','samehash@example.invalid');
    insert into public.exam_attempts(id,user_id,exam_id,exam_version_id,status) values
    ('${uuid(91)}','${uuid(90)}','a','${uuid(1)}','in_progress');`);
  sql(call(plan(), 'service_role'), false);
  assert.equal(sql(`select count(*) from public.exam_attempts where id='${uuid(91)}'`), '1');
  assert.equal(sql(`select id from public.exam_versions where exam_id='a' and is_current`), uuid(1));
});
test('invalid empty/duplicate/malformed identities, paths, checksum and missing current', () => {
  reset();
  for (const p of [plan([]), plan([entry(),entry()]), plan([{...entry(), id:uuid(1)}]),
    plan([{...entry(), exam_id:''}]),plan([{...entry(),expected_current_id:'bad'}]),
    plan([{...entry(), version:'../v2'}]),plan([{...entry(), content_path:'../escape'}]),
    plan([{...entry(), checksum:'bad'}]),plan([{...entry(), pdf_path:'pdf/../bad.pdf'}]),
    plan([{...entry(), extra:true}]),plan([{...entry(),version:2,content_path:`exams/a/2-${checksum}.json`}])]) sql(call(p), false);
  sql(`update public.exam_versions set is_current=false where exam_id='a'`);
  sql(call(plan()), false);
});
test('anon/authenticated denied RPC/receipt; service_role allowed; invoker/search_path fixed', () => {
  reset();
  for (const role of ['anon','authenticated']) {
    sql(call(plan(),role), false);
    sql(`set role ${role}; select * from public.exam_version_promotions_v1`, false);
  }
  sql(call(plan()));
  assert.equal(sql(`select prosecdef from pg_proc where oid='public.promote_exam_versions_with_reset_v1(jsonb)'::regprocedure`),'f');
  assert.equal(sql(`select proconfig @> array['search_path=pg_catalog'] from pg_proc where oid='public.promote_exam_versions_with_reset_v1(jsonb)'::regprocedure`),'t');
  assert.equal(sql(`select count(*) from pg_proc p, lateral aclexplode(p.proacl) a where p.oid='public.promote_exam_versions_with_reset_v1(jsonb)'::regprocedure and a.grantee=0 and a.privilege_type='EXECUTE'`),'0');
  assert.equal(sql(`select has_function_privilege('anon','public.promote_exam_versions_with_reset_v1(jsonb)','execute')`),'f');
  assert.equal(sql(`select has_function_privilege('authenticated','public.promote_exam_versions_with_reset_v1(jsonb)','execute')`),'f');
});
test('partial unique index rejects multiple current; existing identical noncurrent target is not reactivated', () => {
  reset();
  sql(`insert into public.exam_versions(exam_id,version,content_path,is_current) values ('a','extra','extra',true)`,false);
  const e = entry();
  sql(`insert into public.exam_versions(id,exam_id,version,content_path,checksum) values
    ('${e.id}','a','v2','${e.content_path}','${checksum}')`);
  sql(call(plan()),false);
  assert.equal(sql(`select id from public.exam_versions where exam_id='a' and is_current`),uuid(1));
});
test('READ COMMITTED is explicit; higher isolation fails closed', () => {
  reset();
  sql(`begin isolation level repeatable read; ${call(plan())} commit;`,false);
});

test('two READ COMMITTED sessions serialize; observer sees old until commit; loser CAS fails', async () => {
  reset();
  const child = spawn('psql', args, { stdio:['pipe','pipe','pipe'] });
  let out = '', err = '';
  child.stderr.on('data', chunk => { err += chunk; });
  const done = new Promise((resolve,reject) => {
    child.on('error',reject); child.on('close',code => code === 0 ? resolve() : reject(Error(err)));
  });
  const locked = new Promise(resolve => child.stdout.on('data', chunk => {
    out += chunk; if (out.includes('PROMOTED')) resolve();
  }));
  child.stdin.end(`begin isolation level read committed; ${call(plan())}\n\\echo PROMOTED\nselect pg_sleep(3); commit;`);
  await Promise.race([locked, done.then(() => { throw Error('no lock marker'); })]);
  assert.equal(sql(`select id from public.exam_versions where exam_id='a' and is_current`),uuid(1));
  // async second connection: spawnSync would still allow external session 1 to commit.
  sql(call(plan([entry('a',1,3,'v3')],101)),false);
  await done;
  assert.equal(sql(`select id from public.exam_versions where exam_id='a' and is_current`),uuid(2));
});
