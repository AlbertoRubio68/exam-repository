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
const entry = (exam = 'a', predecessor = 1, target = 2, version = 'v2') => ({ exam_id: exam,
  expected_current_id: uuid(predecessor), id: uuid(target), version,
  content_path: `exams/${exam}/${version}-${checksum}.json`, pdf_path: null, checksum });
const plan = (entries = [entry()], request = 100) => ({ request_id: uuid(request), entries });
const call = (p, role = 'service_role') => `set role ${role}; select public.promote_exam_versions_v1('${JSON.stringify(p)}'::jsonb); reset role;`;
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
});
test('success, exact retry, old UUID/metadata and attempt FK survive', () => {
  reset();
  sql(`insert into auth.users values ('${uuid(50)}','synthetic@example.invalid');
    insert into public.exam_attempts(user_id,exam_id,exam_version_id,status) values ('${uuid(50)}','a','${uuid(1)}','in_progress');`);
  const before = sql(`select to_jsonb(v)-'is_current' from public.exam_versions v where id='${uuid(1)}'`);
  sql(call(plan())); sql(call(plan()));
  assert.equal(sql(`select id from public.exam_versions where exam_id='a' and is_current`), uuid(2));
  assert.equal(sql(`select to_jsonb(v)-'is_current' from public.exam_versions v where id='${uuid(1)}'`), before);
  assert.equal(sql('select exam_version_id from public.exam_attempts'), uuid(1));
});
test('rollback after deactivation: trigger fails activation and restores pointer/receipt', () => {
  reset();
  sql(`create function public.test_fail() returns trigger language plpgsql as $$begin
    if new.is_current and new.version='v2' then raise exception 'injected activation failure'; end if; return new; end$$;
    create trigger test_fail before insert on public.exam_versions for each row execute function public.test_fail();`);
  sql(call(plan()), false);
  assert.equal(sql(`select id from public.exam_versions where exam_id='a' and is_current`), uuid(1));
  assert.equal(sql('select count(*) from public.exam_version_promotions_v1'), '0');
  sql('drop trigger test_fail on public.exam_versions; drop function public.test_fail()');
});
test('successful reversed batch commits one successor per exam', () => {
  reset();
  sql(call(plan([entry('b',11,12),entry()])));
  assert.equal(sql(`select string_agg(id::text,',' order by exam_id) from public.exam_versions where is_current`),`${uuid(2)},${uuid(12)}`);
  assert.equal(sql('select count(*) from public.exam_versions'),'4');
});
test('batch partial failure rolls back all exams', () => {
  reset(); sql(call(plan([entry(), entry('b', 99, 12)])), false);
  assert.equal(sql('select count(*) from public.exam_versions where is_current'), '2');
  assert.equal(sql(`select count(*) from public.exam_versions where version='v2'`), '0');
});
test('stale CAS, collision, divergent retry and retry after successor fail closed', () => {
  reset(); sql(call(plan([entry('a', 99)])), false);
  sql(`insert into public.exam_versions(id,exam_id,version,content_path) values ('${uuid(3)}','a','v2','collision')`);
  sql(call(plan()), false);
  sql(`delete from public.exam_versions where id='${uuid(3)}'`); // synthetic fixture only
  sql(call(plan()));
  sql(call(plan([entry('a',1,3)])), false);
  sql(call(plan([entry('a',2,3,'v3')],101)));
  sql(call(plan()), false);
  assert.equal(sql(`select id from public.exam_versions where exam_id='a' and is_current`), uuid(3));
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
  assert.equal(sql(`select prosecdef from pg_proc where oid='public.promote_exam_versions_v1(jsonb)'::regprocedure`),'f');
  assert.equal(sql(`select proconfig @> array['search_path=pg_catalog'] from pg_proc where oid='public.promote_exam_versions_v1(jsonb)'::regprocedure`),'t');
  assert.equal(sql(`select count(*) from pg_proc p, lateral aclexplode(p.proacl) a where p.oid='public.promote_exam_versions_v1(jsonb)'::regprocedure and a.grantee=0 and a.privilege_type='EXECUTE'`),'0');
  assert.equal(sql(`select has_function_privilege('anon','public.promote_exam_versions_v1(jsonb)','execute')`),'f');
  assert.equal(sql(`select has_function_privilege('authenticated','public.promote_exam_versions_v1(jsonb)','execute')`),'f');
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
