// Runs one browser suite on GitHub and judges it: node tools/ci_suite.mjs tools/playtest_touch.mjs
// The speed checks (60 fps, per-frame allocations) mean nothing on a shared machine with no
// graphics card: they are listed but do not fail the run, and are checked on a real computer
// before a release. Any other failed check, a crash or a suite that did not finish fails it.
import { spawn } from 'node:child_process';
import { appendFileSync } from 'node:fs';

const SPEED = /: 60 fps( while|$)|no per-frame allocation/;
const file = process.argv[2];
if (!file) { console.error('usage: node tools/ci_suite.mjs <suite file>'); process.exit(2); }

const t0 = Date.now();
const p = spawn(process.execPath, [file], {
  stdio: ['ignore', 'pipe', 'pipe'],
  env: { ...process.env, NODE_OPTIONS: '--import ./tools/ci_launch.mjs' },
});
let out = '';
for (const s of [p.stdout, p.stderr]) s.on('data', (d) => { out += d; process.stdout.write(d); });
const code = await new Promise((r) => p.on('close', r));

const lines = out.split('\n');
const fails = lines.filter((l) => l.startsWith('FAIL  ')).map((l) => l.slice(6));
const name = (l) => l.split('  — ')[0];
const speed = fails.filter((l) => SPEED.test(name(l))), real = fails.filter((l) => !SPEED.test(name(l)));
const passed = lines.filter((l) => l.startsWith('PASS  ')).length;
const finished = lines.some((l) => /^\d+\/\d+ checks passed|^(ALL PASSED|FAILED|OK): \d+ passed/.test(l)) && !/crashed:/.test(out);
const ok = finished && real.length === 0 && (code === 0 || speed.length > 0);

const mins = ((Date.now() - t0) / 60000).toFixed(1);
const md = [`### ${ok ? 'PASS' : 'FAIL'} ${file} (${process.platform}, ${mins} min)`,
  `${passed} passed, ${real.length} failed, ${speed.length} speed checks not counted${finished ? '' : ', DID NOT FINISH'}`,
  ...real.map((l) => `- FAILED: ${l.slice(0, 400)}`), ...speed.map((l) => `- speed: ${l.slice(0, 200)}`), ''].join('\n');
console.log('\n' + md);
if (process.env.GITHUB_STEP_SUMMARY) appendFileSync(process.env.GITHUB_STEP_SUMMARY, md + '\n');
process.exit(ok ? 0 : 1);
