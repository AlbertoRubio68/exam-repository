import { mkdtemp, writeFile, rm } from 'node:fs/promises';
import { join } from 'node:path';
import { execFileSync } from 'node:child_process';
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { promote, createTransport } from './promote-exam-versions.mjs';

const bytes = Buffer.from('{"examId":"sample","questions":[]}\n');
const checksum = createHash('sha256').update(bytes).digest('hex');
const uuid = n => `00000000-0000-4000-8000-${String(n).padStart(12, '0')}`;
const entry = () => ({ exam_id: 'sample', expected_current_id: uuid(1), id: uuid(2), version: 'v2',
  content_path: `exams/sample/v2-${checksum}.json`, checksum, pdf_path: null, bytes });
const plan = () => ({ request_id: uuid(3), entries: [entry()] });
const changed = [{ exam_id: 'sample', id: uuid(2) }];

function fakeTransport(overrides = {}) {
  const calls = [];
  let committed;
  return { calls,
    async current() { calls.push('current'); return committed ? [entry()] : [{id:uuid(1),pdf_path:null}]; },
    async receipt() { calls.push('receipt'); return committed; },
    async upload() { calls.push('upload'); },
    async download() { calls.push('download'); return bytes; },
    async rpc(payload) { calls.push('rpc'); committed = { payload, result: changed }; return changed; },
    ...overrides,
  };
}

test('apply checks current then immutable upload/read hash then CAS RPC', async () => {
  const transport = fakeTransport();
  const result = await promote(plan(), { apply: true, transport });
  assert.equal(result.status, 'committed');
  assert.deepEqual(transport.calls, ['receipt', 'current', 'upload', 'download', 'current', 'rpc', 'receipt', 'current']);
});

test('same-hash receipt reconciles predecessor without a second upload or RPC', async () => {
  const payload = (await promote(plan())).payload;
  const transport = fakeTransport({
    receipt: async () => ({ payload, result: [{ exam_id: 'sample', id: uuid(1) }] }),
    current: async () => [{ ...entry(), id: uuid(1), version: 'v1', content_path: 'exams/sample/v1.json' }],
  });
  assert.deepEqual(await promote(plan(), { apply: true, transport }),
    { status: 'committed', request_id: uuid(3), entries: [{ exam_id: 'sample', id: uuid(1) }] });
  assert.deepEqual(transport.calls, []);
});

test('rejects invalid entries before network', async () => {
  for (const change of [{checksum:'bad'}, {content_path:'../escape'}, {exam_id:'other'},
    {version:''}, {id:uuid(1)}, {pdf_path:'pdf/../bad.pdf'}, {extra:true}, {bytes:Buffer.from('{}')}]) {
    await assert.rejects(promote({ ...plan(), entries:[{...entry(),...change}] }), /Invalid/);
  }
  await assert.rejects(promote({...plan(), extra:true}), /Invalid/);
  await assert.rejects(promote({...plan(), entries:[{...entry(),version:2,content_path:`exams/sample/2-${checksum}.json`}]}), /Invalid/);
  await assert.rejects(promote({...plan(), entries:[]}), /Invalid/);
  await assert.rejects(promote({...plan(), entries:[entry(),entry()]}), /Invalid/);
});
test('current/PDF/checksum drift stops before RPC', async () => {
  for (const overrides of [
    {current: async () => []},
    {current: async () => [{id:uuid(1),pdf_path:'pdf/changed.pdf'}]},
    {download: async () => Buffer.from('drift')},
  ]) {
    const transport = fakeTransport(overrides);
    await assert.rejects(promote(plan(),{apply:true,transport}), /drift/i);
    assert.equal(transport.calls.includes('rpc'),false);
  }
});
test('ambiguous timeout reads own receipt but never blindly retries', async () => {
  const transport = fakeTransport({rpc:async () => { throw Error('timeout'); }});
  await assert.rejects(promote(plan(),{apply:true,transport}), /Ambiguous/);
});
test('timeout after commit reconciles own exact receipt without a second RPC', async () => {
  const transport = fakeTransport();
  const rpc = transport.rpc;
  transport.rpc = async payload => { await rpc(payload); throw Error('timeout after commit'); };
  assert.equal((await promote(plan(),{apply:true,transport})).status,'committed');
  assert.equal(transport.calls.filter(call => call === 'rpc').length,1);
});
test('divergent receipt stops before uploading', async () => {
  const transport = fakeTransport({receipt:async () => ({payload:{request_id:uuid(999),entries:[]}})});
  await assert.rejects(promote(plan(),{apply:true,transport}), /divergent/);
  assert.deepEqual(transport.calls,[]);
});

test('receipt JSON object key order is irrelevant; exact retry never uploads', async () => {
  const payload = (await promote(plan())).payload;
  const transport = fakeTransport({
    receipt:async () => ({result:changed, payload: JSON.parse(JSON.stringify(payload, Object.keys({entries:1,request_id:1,checksum:1,content_path:1,exam_id:1,expected_current_id:1,id:1,pdf_path:1,version:1})))}),
    current:async () => [{...entry(),is_current:true}],
  });
  assert.equal((await promote(plan(),{apply:true,transport})).status,'committed');
  assert.deepEqual(transport.calls,[]);
});
test('superseded exact retry stops without reverting pointers', async () => {
  const payload = (await promote(plan())).payload;
  const transport = fakeTransport({receipt:async () => ({payload,result:changed}),current:async () => [{id:uuid(4)}]});
  await assert.rejects(promote(plan(),{apply:true,transport}), /Superseded/);
  assert.deepEqual(transport.calls,[]);
});

test('legacy non-dry import fails closed before content/dependency/network access', () => {
  assert.throws(() => execFileSync(process.execPath,
    ['scripts/import-exam-content.mjs','--source','/nonexistent-synthetic-source'],
    {env:{PATH:process.env.PATH},stdio:'pipe'}), error => {
      assert.match(error.stderr.toString(), /Legacy writes disabled/); return true;
    });
});

test('HTTP transport uses create-only Storage, sanitized errors and bounded backend calls', async () => {
  const calls = [];
  const transport = createTransport({url:'https://synthetic.supabase.co',key:'synthetic-only',
    fetchImpl:async (url,options) => { calls.push({url,options});
      return new Response(JSON.stringify([]),{status:200}); }});
  await transport.upload(entry().content_path,bytes);
  assert.equal(calls[0].options.headers['x-upsert'],'false');
  assert.equal(calls[0].options.redirect,'error');
  assert.ok(calls[0].options.signal instanceof AbortSignal);
  await transport.current('sample'); await transport.receipt(uuid(3)); await transport.rpc((await promote(plan())).payload);
  assert.match(calls[3].url,/\/rpc\/promote_exam_versions_with_reset_v1$/);
  assert.equal(JSON.parse(calls[3].options.body).p_payload.request_id,uuid(3));
  const failed = createTransport({url:'https://synthetic.supabase.co',key:'synthetic-only',
    fetchImpl:async () => new Response('private response must not leak',{status:500})});
  await assert.rejects(failed.current('sample'),/^Error: Backend HTTP 500$/);
});

test('CLI default dry-run validates a local synthetic object without credentials', async () => {
  const dir = await mkdtemp(join(process.cwd(),'.tmp-promotion-'));
  try {
    await writeFile(join(dir,'object.json'),bytes);
    const { bytes: ignored, ...identity } = entry();
    await writeFile(join(dir,'plan.json'),JSON.stringify({request_id:uuid(3),entries:[{...identity,contentFile:'object.json'}]}));
    const result = execFileSync(process.execPath,['scripts/promote-private-content.mjs','--plan',join(dir,'plan.json')],
      {env:{PATH:process.env.PATH},encoding:'utf8'});
    assert.equal(JSON.parse(result).dryRun,true);
    assert.equal(JSON.parse(result).payload.entries[0].checksum,checksum);
  } finally { await rm(dir,{recursive:true,force:true}); }
});

test('reconciliation rejects metadata drift even when target UUID matches', async () => {
  const payload = (await promote(plan())).payload;
  const transport = fakeTransport({receipt:async () => ({payload,result:changed}),current:async () => [{...entry(),checksum:'b'.repeat(64)}]});
  await assert.rejects(promote(plan(),{apply:true,transport}), /Superseded/);
});

test('dry-run validates bytes and emits RPC identity without network', async () => {
  const result = await promote(plan(), { transport: new Proxy({}, { get() { throw Error('network'); } }) });
  assert.equal(result.dryRun, true);
  assert.equal(result.payload.entries[0].checksum, checksum);
  assert.equal('bytes' in result.payload.entries[0], false);
});
