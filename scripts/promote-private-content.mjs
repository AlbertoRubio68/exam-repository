#!/usr/bin/env node
// PREPARED NOT APPLIED: explicit local plan, no catalog/PDF/guide writes.
import { readFile, realpath } from 'node:fs/promises';
import { dirname, resolve, sep } from 'node:path';
import { promote, createTransport } from './promote-exam-versions.mjs';

try {
  const args = process.argv.slice(2);
  if (args[0] !== '--plan' || !args[1] || ![2,3].includes(args.length) ||
      (args.length === 3 && args[2] !== '--apply')) throw Error('Usage: --plan local-plan.json [--apply]');
  const planPath = await realpath(resolve(args[1]));
  const root = dirname(planPath) + sep;
  const plan = JSON.parse(await readFile(planPath,'utf8'));
  if (!Array.isArray(plan.entries)) throw Error('Invalid entries');
  for (const e of plan.entries) {
    if (typeof e.contentFile !== 'string') throw Error('Missing local contentFile');
    const path = await realpath(resolve(root,e.contentFile));
    if (!path.startsWith(root)) throw Error('Content file escapes plan directory');
    e.bytes = await readFile(path); delete e.contentFile;
  }
  const apply = args[2] === '--apply';
  // Validate fully before even reading secure environment values.
  const dryRun = await promote(plan);
  const result = apply ? await promote(plan, {apply:true, transport:createTransport({
    url:process.env.SUPABASE_URL, key:process.env.SUPABASE_SERVICE_ROLE_KEY,
  })}) : dryRun;
  console.log(JSON.stringify(result,null,2));
} catch {
  // Neither content, response bodies, private paths nor credentials enter logs.
  console.error('Promotion stopped; validate the local plan and reconcile the authorized request before any retry.');
  process.exitCode = 1;
}
