#!/usr/bin/env node
// Candidate backend-only update route. No credentials or network in dry-run.
import { createHash } from 'node:crypto';
import { isDeepStrictEqual } from 'node:util';
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;
const TOKEN = /^[A-Za-z0-9][A-Za-z0-9._-]{0,127}$/;
export const sha256 = bytes => createHash('sha256').update(bytes).digest('hex');

// Only the backend operator supplies this adapter; no browser integration.
export function createTransport({ url, key, fetchImpl = fetch }) {
  const parsed = new URL(url);
  if (parsed.protocol !== 'https:' || parsed.username || parsed.password ||
      parsed.pathname !== '/' || parsed.search || parsed.hash || !key) throw Error('Invalid backend configuration');
  const base = parsed.origin;
  async function send(path, options = {}) {
    let response;
    try {
      response = await fetchImpl(base + path, { ...options, redirect:'error', signal:AbortSignal.timeout(15000),
        headers:{Authorization:`Bearer ${key}`, apikey:key, ...options.headers} });
    } catch { throw Error('Backend transport failure'); }
    if (!response.ok) throw Error(`Backend HTTP ${response.status}`);
    return response;
  }
  async function rows(path) {
    const value = await (await send(path)).json();
    if (!Array.isArray(value)) throw Error('Invalid backend rows');
    return value;
  }
  return {
    current: id => rows(`/rest/v1/exam_versions?exam_id=eq.${encodeURIComponent(id)}&is_current=eq.true&select=id,exam_id,version,checksum,content_path,pdf_path`),
    async receipt(id) {
      const result = await rows(`/rest/v1/exam_version_promotions_v1?request_id=eq.${encodeURIComponent(id)}&select=payload,result`);
      if (result.length > 1) throw Error('Invalid backend receipt');
      return result[0] ?? null;
    },
    async upload(path, bytes) {
      // Retry of an orphan upload may conflict. Never replace; promote() downloads
      // and verifies the existing bytes before making any DB request.
      try { await send(`/storage/v1/object/exam-content/${path}`, { method:'POST',
        headers:{'Content-Type':'application/json','x-upsert':'false'},body:bytes }); }
      catch (error) { if (error.message !== 'Backend HTTP 409') throw error; }
    },
    async download(path) {
      return Buffer.from(await (await send(`/storage/v1/object/exam-content/${path}`)).arrayBuffer());
    },
    async rpc(payload) {
      return (await send('/rest/v1/rpc/promote_exam_versions_with_reset_v1', {method:'POST',
        headers:{'Content-Type':'application/json'},body:JSON.stringify({p_payload:payload})})).json();
    },
  };
}


export async function promote(plan, { apply = false, transport } = {}) {
  if (!plan || Object.keys(plan).sort().join(',') !== 'entries,request_id' ||
      typeof plan.request_id !== 'string' || !UUID.test(plan.request_id) || !Array.isArray(plan.entries) ||
      plan.entries.length < 1 || plan.entries.length > 100) throw Error('Invalid plan');
  const ids = new Set(), targets = new Set();
  const entries = plan.entries.map(entry => {
    const { bytes, ...identity } = entry;
    if (['exam_id','version','id','expected_current_id','checksum','content_path'].some(key => typeof entry[key] !== 'string') ||
        !TOKEN.test(entry.exam_id) || !TOKEN.test(entry.version) ||
        !UUID.test(entry.id) || !UUID.test(entry.expected_current_id) ||
        entry.id === entry.expected_current_id || ids.has(entry.exam_id) || targets.has(entry.id) ||
        !/^[0-9a-f]{64}$/.test(entry.checksum) ||
        entry.content_path !== `exams/${entry.exam_id}/${entry.version}-${entry.checksum}.json` ||
        !(entry.pdf_path === null || /^pdf\/[A-Za-z0-9._/-]+\.pdf$/.test(entry.pdf_path)) ||
        entry.pdf_path?.split('/').some(part => !part || part === '.' || part === '..') ||
        !Buffer.isBuffer(bytes) || sha256(bytes) !== entry.checksum ||
        JSON.parse(bytes.toString('utf8')).examId !== entry.exam_id ||
        Object.keys(identity).sort().join(',') !==
          'checksum,content_path,exam_id,expected_current_id,id,pdf_path,version') throw Error('Invalid entry');
    ids.add(entry.exam_id); targets.add(entry.id);
    return identity;
  }).sort((a, b) => a.exam_id < b.exam_id ? -1 : a.exam_id > b.exam_id ? 1 : 0);
  const payload = { request_id: plan.request_id, entries };
  if (!apply) return { dryRun: true, payload };
  if (!transport) throw Error('Explicit backend transport required');
  const same = isDeepStrictEqual;
  async function reconcile(receipt) {
    if (!receipt || !same(receipt.payload, payload)) throw Error('Ambiguous or divergent receipt: STOP');
    if (!Array.isArray(receipt.result) || receipt.result.length !== entries.length) {
      throw Error('Invalid receipt result: STOP');
    }
    for (const [index, e] of entries.entries()) {
      const applied = receipt.result[index];
      if (applied?.exam_id !== e.exam_id || ![e.id,e.expected_current_id].includes(applied.id)) {
        throw Error('Invalid receipt result: STOP');
      }
      const current = await transport.current(e.exam_id);
      const fields = applied.id === e.id
        ? ['exam_id','version','content_path','checksum','pdf_path'] : ['exam_id','checksum','pdf_path'];
      if (current.length !== 1 || current[0].id !== applied.id || fields.some(
        key => current[0][key] !== e[key])) throw Error('Superseded or drifted: STOP');
    }
    return { status: 'committed', request_id: payload.request_id, entries: receipt.result };
  }
  const previous = await transport.receipt(payload.request_id);
  if (previous) return reconcile(previous);
  async function checkCurrent(e) {
    const current = await transport.current(e.exam_id);
    if (current.length !== 1 || current[0].id !== e.expected_current_id ||
        current[0].pdf_path !== e.pdf_path) throw Error('Current/PDF drift: STOP');
  }
  for (const e of entries) await checkCurrent(e);
  for (const e of entries) {
    const bytes = plan.entries.find(item => item.exam_id === e.exam_id).bytes;
    await transport.upload(e.content_path, bytes); // must be create-only; conflict is verified, never overwritten
    if (sha256(await transport.download(e.content_path)) !== e.checksum) throw Error('Storage checksum drift: STOP');
  }
  for (const e of entries) await checkCurrent(e);
  try { await transport.rpc(payload); }
  catch { return reconcile(await transport.receipt(payload.request_id)); } // no blind retry or compensating PATCH
  return reconcile(await transport.receipt(payload.request_id));
}
