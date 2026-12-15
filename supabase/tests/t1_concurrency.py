"""Run once on a fresh disposable T1 database. Requires only psql and Python."""

import json
import os
import subprocess
import uuid
from concurrent.futures import ThreadPoolExecutor
from contextlib import contextmanager
from threading import Barrier

if not __debug__ or not os.environ.get('PGHOST', '').startswith('/') or not os.getenv('PGDATABASE'):
    raise SystemExit('Require assertions, explicit PGDATABASE and private Unix socket PGHOST')

actor = str(uuid.uuid4())
cmd = ['psql', '-XqAt', '-v', 'ON_ERROR_STOP=1', '-v', 'VERBOSITY=verbose', '-v', 'actor=' + actor]


def sql(statement, req=None, expected=None):
    result = subprocess.run(cmd + ['-v', 'req=' + json.dumps(req)], input=statement,
                            capture_output=True, text=True, timeout=15)
    if expected:
        assert result.returncode == 3 and expected in result.stderr, result.stderr
        return None
    assert result.returncode == 0, result.stderr
    return result.stdout.strip()


rpc = "set role service_role; select public.t1_pilot(:'actor', :'req'::jsonb);"


def call(req):
    return json.loads(sql(rpc, req))


def race(left, right):
    barrier = Barrier(2, timeout=10)

    def contender(request):
        barrier.wait()
        return json.loads(sql(wrapper + "set role service_role; select pg_temp.invoke(:'actor', :'req');", request))

    with ThreadPoolExecutor(2) as pool:
        return list(pool.map(contender, [left, right]))


wrapper = """
create function pg_temp.invoke(actor uuid, req jsonb) returns jsonb language plpgsql as $$
begin
  return public.t1_pilot(actor,req);
exception when sqlstate 'P0001' then
  return jsonb_build_object('error',sqlerrm);
end $$;
"""

assert sql("select current_setting('listen_addresses')='' and not exists(select from exam_private.questions);") == 't'
sql("""
begin;
insert into auth.users(id,email) values(:'actor','race@example.invalid');
insert into exam_private.pilot_access values(:'actor',true);
insert into exam_private.questions(question_id,topic_key,prompt,options,correct_option,approved)
select 'race-'||n,'tema-1-general','synthetic','["a","b","c","d"]',0,true from generate_series(1,10) n;
commit;
""")

availability = dict(action='availability', mode='study', size=10)
start = dict(action='start_study', size=10, allowSeen=False, idempotencyKey=str(uuid.uuid4()),
             availabilityRevision=call(availability)['availabilityRevision'])
a, b = race(start, start)
assert a == b and a['revision'] == 0
assert sql("select count(*) from exam_private.attempts where user_id=:'actor';") == '1'
print('simultaneous start: single attempt')

check = dict(action='check', attemptId=a['attemptId'], ordinal=1, revision=0, selectedOption=0)
checks = race(check, dict(check, selectedOption=1))
assert checks.count({'error': 'ANSWER_LOCKED'}) == 1
win = next(i for i, item in enumerate(checks) if 'correct' in item)
assert checks[win] == dict(revision=1, correct=win == 0)
assert call(dict(check, selectedOption=win)) == checks[win]
assert sql('select count(*) from exam_private.study_checks;') == '1'
print('competing checks: one winner, one ANSWER_LOCKED')

save = dict(check, action='save', ordinal=2, revision=1, idempotencyKey=str(uuid.uuid4()))
assert race(save, save) == [{'revision': 2}] * 2
assert sql('select count(*) from exam_private.response_revisions;') == '2'
assert sql('select count(*) from exam_private.receipts;') == '2'
assert call(dict(check, ordinal=2, selectedOption=None, revision=2)) == dict(correct=True, revision=3)
print('simultaneous save: one revision; null check uses persisted selection')

submit = dict(action='submit', attemptId=a['attemptId'])
late = dict(save, revision=3, ordinal=3, idempotencyKey=str(uuid.uuid4()))
saved, result = race(late, submit)
assert saved in [{'revision': 4}, {'error': 'ATTEMPT_UNAVAILABLE'}]
assert result['blank'] == (7 if 'revision' in saved else 8)
assert result['checked'] == 2 and result['incorrect'] == win
assert call(submit) == result
assert sql('select count(*) from exam_private.results;') == '1'
print('save vs submit: only committed answers scored, one result')

@contextmanager
def held_update(statement):
    with subprocess.Popen(cmd, stdin=subprocess.PIPE, stdout=subprocess.PIPE, text=True) as session:
        assert session.stdin is not None and session.stdout is not None
        session.stdin.write("begin; " + statement + ";\nselect 'locked';\n")
        session.stdin.flush()
        assert session.stdout.readline().strip() == 'locked'
        yield
        session.communicate('commit;\n', timeout=10)
        assert session.returncode == 0


latest = dict(action='latest', mode='study')
second = call(dict(start, idempotencyKey=str(uuid.uuid4())))
third = call(dict(start, idempotencyKey=str(uuid.uuid4())))
results = race(dict(submit, attemptId=second['attemptId']), dict(submit, attemptId=third['attemptId']))
retained = call(latest)
assert retained in results
assert retained['attemptId'] == sql('select attempt_id from exam_private.results order by completed_at desc, attempt_id desc limit 1;')
assert call(submit) == dict(processed=True, detailAvailable=False)
print('competing closures: one latest, replaced replay has no detail')

blocked = "set lock_timeout='250ms'; " + rpc
timeout = '55P03: canceling statement due to lock timeout'
stale = dict(start, idempotencyKey=str(uuid.uuid4()))
with held_update("update exam_private.questions set prompt='v2'"):
    sql(blocked, stale, timeout)
sql(rpc, stale, 'P0001: AVAILABILITY_CHANGED')
assert sql('select count(*) from exam_private.attempts;') == '3'
print('concurrent bank change: stale start rejected despite unchanged counts')

with held_update("update exam_private.pilot_access set active=false where user_id=:'actor'"):
    for request in [latest, start, save, submit]:
        sql(blocked, request, timeout)
for request in [latest, start, save, submit]:
    sql(rpc, request, 'P0001: PILOT_ACCESS_REQUIRED')
print('revocation: operations blocked during update, denied after commit')
