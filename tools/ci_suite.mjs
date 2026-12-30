// Runs one browser suite on GitHub and judges it: node tools/ci_suite.mjs tools/playtest_touch.mjs
// The machines there have no real graphics card and draw 15-30 frames a second, so:
//   - the speed checks (60 fps, per-frame allocations, 60 online messages a second) are listed but
//     never fail the run; they are checked on a real computer before a release;
//   - online_test's natural play check is excused only when it compared too few checkpoints for its
//     minute (fewer frames, fewer checkpoints; at least 5) and found no desync;
//   - a suite with any other failed check, a crash or no end runs once more. It passes only if a run
//     got to its end and every check that failed passed in the other run; the summary says SECOND
//     TRY and names them, so a check that keeps needing it is seen.
import { spawn } from 'node:child_process';
import { appendFileSync } from 'node:fs';

const SPEED = /: 60 fps( while|$)|no per-frame allocation|^the inputs go both ways at about 60 messages/;
const FEW = /checkpoints compared host ([5-9]|\d\d+) guest ([5-9]|\d\d+); desyncs 0\/0;/;
const file = process.argv[2];
if (!file) { console.error('usage: node tools/ci_suite.mjs <suite file>'); process.exit(2); }

const name = (l) => l.split('  — ')[0];
const excused = (l) => SPEED.test(name(l)) || (/^no desyncs in natural play/.test(l) && FEW.test(l));

async function run() {
  const p = spawn(process.execPath, [file], {
    stdio: ['ignore', 'pipe', 'pipe'],
    env: { ...process.env, NODE_OPTIONS: '--import ./tools/ci_launch.mjs' },
  });
  let out = '';
  for (const s of [p.stdout, p.stderr]) s.on('data', (d) => { out += d; process.stdout.write(d); });
  const code = await new Promise((r) => p.on('close', r));
  const lines = out.split('\n');
  const fails = lines.filter((l) => l.startsWith('FAIL  ')).map((l) => l.slice(6));
  const passed = lines.filter((l) => l.startsWith('PASS  ')).map((l) => name(l.slice(6)));
  const speed = fails.filter(excused), real = fails.filter((l) => !excused(l));
  const finished = lines.some((l) => /^\d+\/\d+ checks passed|^(ALL PASSED|FAILED|OK): \d+ passed/.test(l)) && !/crashed:/.test(out);
  // (a bad exit code with no failed check to explain it is a failure too)
  const ended = finished && (code === 0 || fails.length > 0);
  return { passed, speed, real, ended, ok: ended && real.length === 0 };
}

const t0 = Date.now();
const runs = [await run()];
if (!runs[0].ok) { console.log('\n---- second try ----\n'); runs.push(await run()); }
const [a, b] = runs;
const covered = (x, y) => x.real.every((l) => y.passed.includes(name(l)));
const ok = a.ok || (b !== undefined && (a.ended || b.ended) && covered(a, b) && covered(b, a));

const mins = ((Date.now() - t0) / 60000).toFixed(1);
const md = [`### ${ok ? (b ? 'PASS ON THE SECOND TRY' : 'PASS') : 'FAIL'} ${file} (${process.platform}, ${mins} min)`];
for (const [i, r] of runs.entries()) {
  md.push(`${b ? `try ${i + 1}: ` : ''}${r.passed.length} passed, ${r.real.length} failed, ${r.speed.length} speed checks not counted${r.ended ? '' : ', DID NOT FINISH'}`, '',
    ...r.real.map((l) => `- FAILED: ${l.slice(0, 600)}`), ...r.speed.map((l) => `- speed: ${l.slice(0, 200)}`), '');
}
console.log('\n' + md.join('\n'));
if (process.env.GITHUB_STEP_SUMMARY) appendFileSync(process.env.GITHUB_STEP_SUMMARY, md.join('\n') + '\n');
process.exit(ok ? 0 : 1);
