#!/usr/bin/env node
// The swarm's checks runner. Every repo devSwarm drives carries this file, byte for byte, at .swarm/run-checks.mjs,
// beside its .swarm/checks.json, and its CI runs its checks through it. A worker's sandbox runs the same file on the same
// list, so the sandbox and CI can't drift apart (devSwarm WORK-ONE-CHECKS-FILE). The original is devSwarm's
// flow/swarm/run-checks.mjs, pinned by hash there; never edit a copy.
//
//   node .swarm/run-checks.mjs install            the install steps, in order, stopping at the first that fails
//   node .swarm/run-checks.mjs checks             every check, in order, each run even when one before it failed
//   node .swarm/run-checks.mjs checks --report F  also writes each check's result to F as JSON
//
// Each step runs with `sh -c` in its workdir, under the caller's environment. A check that compares against a base reads
// SWARM_BASE, which the caller sets (CI: the PR's base; a sandbox: the step's base). Exits 1 when any step failed.
import { spawnSync } from 'node:child_process';
import { readFileSync, writeFileSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const root = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const [list, flag, reportPath] = process.argv.slice(2);
if ((list !== 'install' && list !== 'checks') || (flag !== undefined && flag !== '--report') || (flag && !reportPath)) {
  console.error('usage: node .swarm/run-checks.mjs install|checks [--report <file>]');
  process.exit(2);
}

const file = JSON.parse(readFileSync(join(root, '.swarm', 'checks.json'), 'utf8'));
const steps = file[list];
if (!Array.isArray(steps)) {
  console.error(`.swarm/checks.json has no "${list}" list`);
  process.exit(2);
}

const results = [];
for (const step of steps) {
  const cwd = join(root, step.workdir);
  console.log(`\n== ${list === 'install' ? 'install' : 'check'} "${step.name}" in ${step.workdir}: ${step.run}`);
  const r = spawnSync('sh', ['-c', step.run], { cwd, env: process.env, encoding: 'utf8', maxBuffer: 1024 * 1024 * 1024, stdio: ['inherit', 'pipe', 'pipe'] });
  if (r.stdout) process.stdout.write(r.stdout);
  if (r.stderr) process.stderr.write(r.stderr);
  const exit = r.status ?? 1;
  const out = `${r.stdout ?? ''}${r.stderr ?? ''}${r.error ? `\n${r.error.message}` : ''}`;
  results.push({ name: step.name, passed: exit === 0, exit, output: out });
  console.log(`== "${step.name}" ${exit === 0 ? 'passed' : `failed (exit ${exit})`}`);
  if (exit !== 0 && list === 'install') break;
}

if (reportPath) writeFileSync(reportPath, `${JSON.stringify(results, null, 2)}\n`);
const failed = results.filter((r) => !r.passed).map((r) => r.name);
console.log(failed.length ? `\n${failed.length} failed: ${failed.join(', ')}` : `\nall ${results.length} passed`);
process.exit(failed.length ? 1 : 0);
