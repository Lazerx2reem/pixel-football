// Regression fingerprint of the match engine for the non-career modes.
//   node tools/sim_fingerprint.mjs            compare against tools/sim_baseline.json
//   node tools/sim_fingerprint.mjs --write    record a new baseline (only when a change
//                                             to 1-player / 2-player / demo play is intended)
//
// Each case plays a whole match from a seed with scripted pad input and hashes the full
// physical state every 600 ticks and at full time. The hash covers every bit of every
// position, so any change to the simulation (including the order or number of random
// draws) shows up. Career-mode hooks must leave these cases untouched.

import { readFileSync, writeFileSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { createMatch, stepMatch, makeInputSlot, setTactic, queueSub } from '../src/sim/match.js';
import { ST } from '../src/sim/defs.js';
import { AI } from '../src/config.js';
import { conditions } from '../src/weather.js';
import { tacticProfiles } from '../src/career/model.js';
import * as Teams from '../src/teams/teams.js';

const BASELINE = resolve(dirname(fileURLToPath(import.meta.url)), 'sim_baseline.json');
const f64 = new Float64Array(1), u32 = new Uint32Array(f64.buffer);

function mix(h, v) {                      // FNV-1a over the 8 bytes of a double
  f64[0] = v;
  for (let k = 0; k < 2; k++) {
    let w = u32[k];
    for (let i = 0; i < 4; i++) { h ^= w & 255; h = Math.imul(h, 16777619); w >>>= 8; }
  }
  return h >>> 0;
}

function hashState(h, m) {
  const b = m.ball;
  h = mix(h, m.tick); h = mix(h, m.state); h = mix(h, m.half); h = mix(h, m.time);
  h = mix(h, m.score[0]); h = mix(h, m.score[1]);
  h = mix(h, m.shots[0]); h = mix(h, m.shots[1]); h = mix(h, m.saves[0]); h = mix(h, m.saves[1]);
  h = mix(h, b.x); h = mix(h, b.y); h = mix(h, b.z); h = mix(h, b.vx); h = mix(h, b.vy); h = mix(h, b.vz);
  h = mix(h, b.spin); h = mix(h, b.owner ? b.owner.team.idx * 5 + b.owner.idx : -1);
  for (const p of m.players) {
    h = mix(h, p.x); h = mix(h, p.y); h = mix(h, p.vx); h = mix(h, p.vy);
    h = mix(h, p.state); h = mix(h, p.frame); h = mix(h, p.dir); h = mix(h, p.charge);
  }
  h = mix(h, m.teams[0].selected); h = mix(h, m.teams[1].selected);
  if (m.teams[0].h2.ctrl !== null) h = mix(h, m.teams[0].h2.selected);   // co-op cases only
  if (m.fouls !== null) { h = mix(h, m.fouls[0]); h = mix(h, m.fouls[1]); }   // fouls cases only
  if (m.stamina) for (const p of m.players) h = mix(h, p.sta);                // stamina cases only
  if (m.tactics !== null) { h = mix(h, m.tactics.cur[0]); h = mix(h, m.tactics.cur[1]); }   // tactics cases only
  if (m.bench !== null) {                                                     // bench cases only
    for (let gi = 0; gi < 10; gi++) h = mix(h, m.bench.occ[gi]);
    h = mix(h, m.bench.made[0]); h = mix(h, m.bench.made[1]);
  }
  return h;
}

// Scripted pad: a seeded sequence of stick directions and button presses, so the
// human-control paths (aim assist, charging, switching, slide tackles) are exercised.
function makePad(seed) {
  return { s: seed >>> 0 || 1, hold: 0, slot: makeInputSlot() };
}
function rnd(pad) {
  pad.s = (Math.imul(pad.s, 1103515245) + 12345) >>> 0;
  return (pad.s >>> 8) / 16777216;
}
function drive(pad) {
  const s = pad.slot;
  s.passPressed = false; s.shootPressed = false; s.sprintPressed = false;
  if (pad.hold-- > 0) return;
  pad.hold = 4 + Math.floor(rnd(pad) * 22);
  const dirs = [[0, 0], [1, 0], [-1, 0], [0, 1], [0, -1], [0.7071, 0.7071], [0.7071, -0.7071], [-0.7071, 0.7071], [-0.7071, -0.7071]];
  const d = dirs[Math.floor(rnd(pad) * dirs.length)];
  s.mx = d[0]; s.my = d[1];
  const shoot = rnd(pad) < 0.3, sprint = rnd(pad) < 0.45, pass = rnd(pad) < 0.3;
  s.shootPressed = shoot && !s.shoot; s.shoot = shoot;
  s.sprintPressed = sprint && !s.sprint; s.sprint = sprint;
  s.passPressed = pass && !s.pass; s.pass = pass;
}

function run(c) {
  const p0 = makePad(c.seed * 31 + 7), p1 = makePad(c.seed * 131 + 3);
  const opts = { mode: c.mode, difficulty: c.difficulty, seed: c.seed, ctrl0: p0.slot, ctrl1: p1.slot };
  if (c.skills) opts.skills = c.skills;
  if (c.autoSwitch) opts.autoSwitch = c.autoSwitch;
  if (c.halfSeconds) opts.halfSeconds = c.halfSeconds;
  if (c.weather) opts.weather = conditions(c.weather, 'NIGHT', c.seed);
  if (c.feel) opts.feel = true;
  if (c.coop) opts.ctrl0b = p1.slot;        // co-op: P2 is team 0's second human (mode '1p')
  if (c.cage) opts.cage = true;
  if (c.fouls) opts.fouls = true;
  if (c.stamina) opts.stamina = true;
  if (c.tactics) {
    // plain sides: the AI[...] profiles as BALANCED (as main.js startMatch); a club match: the
    // spec's three profiles per side, each side on its club's tactic (as main.js vsCpu)
    if (c.club) {
      const spec = Teams.matchSpec(Teams.defaultEdits(), c.club[0], c.club[1], [c.mode !== 'demo', false], 2, c.seed);
      Object.assign(opts, Teams.matchOpts(spec, opts.ctrl0, null, false));
      opts.tactics = spec.tacSets; opts.tactic = spec.tactics;
      if (c.feel) opts.feel = true;
      if (c.stamina) opts.stamina = true;
      if (c.autoSwitch) opts.autoSwitch = c.autoSwitch;
      if (c.bench) opts.bench = spec.bench;
    } else {
      const sk = c.skills || (c.mode === 'demo' ? ['normal', 'normal'] : ['mate', c.difficulty]);
      opts.tactics = [tacticProfiles(AI[sk[0]]), tacticProfiles(AI[sk[1]])];
    }
  }
  if (c.bench === 'plain') opts.bench = Teams.plainBench();
  if (c.lock) opts.lock = c.lock;
  const m = createMatch(opts);
  let h = 2166136261, guard = 0;
  while (m.state !== ST.FULLTIME) {
    if (m.state === ST.HALFTIME && (c.seed & 1)) m.skip = true;
    if (c.mode !== 'demo') { drive(p0); if (c.mode === '2p' || c.coop) drive(p1); }
    if (c.switchAt) for (const [tk, t, k] of c.switchAt) if (m.tick === tk) setTactic(m, t, k);   // the pause menu's change
    if (c.subAt) for (const [tk, t, gi, pin] of c.subAt) if (m.tick === tk) queueSub(m, t, gi, pin);   // the SUBS panel's pick
    stepMatch(m);
    if (m.tick % 600 === 0) h = hashState(h, m);
    if (++guard > 60 * 900) throw new Error(`match did not finish: ${c.id}`);
  }
  for (let i = 0; i < 90; i++) stepMatch(m);          // the celebration after full time
  h = hashState(h, m);
  return { hash: h.toString(16).padStart(8, '0'), score: `${m.score[0]}-${m.score[1]}`, ticks: m.tick };
}

const cases = [];
for (const difficulty of ['easy', 'normal', 'hard']) {
  for (let i = 0; i < 6; i++) cases.push({ id: `1p/${difficulty}/${i}`, mode: '1p', difficulty, seed: 9001 + i * 613 + difficulty.length });
}
for (let i = 0; i < 6; i++) cases.push({ id: `2p/${i}`, mode: '2p', difficulty: 'normal', seed: 4242 + i * 977 });
for (let i = 0; i < 6; i++) cases.push({ id: `demo/${i}`, mode: 'demo', difficulty: 'normal', seed: 55 + i * 104729 });
for (let i = 0; i < 4; i++) cases.push({ id: `skills/${i}`, mode: 'demo', difficulty: 'normal', seed: 811 + i * 37, skills: i & 1 ? ['hard', 'easy'] : ['easy', 'hard'], halfSeconds: 60 });
// Opt-in automatic player switching (createMatch autoSwitch), appended after the 34 above.
for (let i = 0; i < 3; i++) cases.push({ id: `auto/1p/${i}`, mode: '1p', difficulty: 'normal', seed: 7301 + i * 811, autoSwitch: [true, false] });
for (let i = 0; i < 3; i++) cases.push({ id: `auto/2p/${i}`, mode: '2p', difficulty: 'normal', seed: 6203 + i * 977, autoSwitch: [true, true] });
// Opt-in weather (createMatch weather, src/weather.js conditions), appended after the 40 above:
// one per weather (CLEAR passes the neutral object: its result must equal the plain run's).
for (const [i, w] of ['CLEAR', 'RAIN', 'SNOW', 'WINDY'].entries()) cases.push({ id: `wx/${w.toLowerCase()}`, mode: '1p', difficulty: 'normal', seed: 3307 + i * 499, weather: w });
// Opt-in feel (createMatch feel: jockeying CPU, faster human passes, receive assist, calmer
// auto-switch; docs/specs/feel-1-space-and-passing.md), appended after the 44 above.
for (const [i, difficulty] of ['easy', 'normal', 'hard'].entries()) cases.push({ id: `feel/1p/${difficulty}`, mode: '1p', difficulty, seed: 8803 + i * 557, feel: true });
cases.push({ id: 'feel/auto/1p', mode: '1p', difficulty: 'normal', seed: 8911, feel: true, autoSwitch: [true, false] });
cases.push({ id: 'feel/auto/2p', mode: '2p', difficulty: 'normal', seed: 8923, feel: true, autoSwitch: [true, true] });
// Opt-in co-op (createMatch ctrl0b: a second human on team 0, scripted on the second pad;
// docs/specs/phase3-2-coop.md), appended after the 49 above.
for (const [i, difficulty] of ['easy', 'normal', 'hard'].entries()) cases.push({ id: `coop/${difficulty}`, mode: '1p', difficulty, seed: 9203 + i * 613, feel: true, coop: true });
cases.push({ id: 'coop/auto', mode: '1p', difficulty: 'normal', seed: 9419, feel: true, autoSwitch: [true, false], coop: true });
cases.push({ id: 'coop/nofeel', mode: '1p', difficulty: 'normal', seed: 9431, coop: true });
// Opt-in cage (createMatch cage: the indoor pitch, nothing goes out; docs/specs/phase6-4-cage.md),
// appended after the 54 above.
cases.push({ id: 'cage/1p', mode: '1p', difficulty: 'normal', seed: 9601, feel: true, cage: true });
cases.push({ id: 'cage/2p', mode: '2p', difficulty: 'normal', seed: 9613, feel: true, cage: true });
cases.push({ id: 'cage/coop', mode: '1p', difficulty: 'hard', seed: 9629, feel: true, coop: true, cage: true });
// Opt-in fouls (createMatch fouls: free kicks and penalties; docs/specs/phase6-5-fouls.md),
// appended after the 57 above. Seeds with fouls in them, penalties in all but 2p and demo.
cases.push({ id: 'fouls/1p', mode: '1p', difficulty: 'normal', seed: 9750, feel: true, autoSwitch: [true, false], fouls: true });
cases.push({ id: 'fouls/2p', mode: '2p', difficulty: 'normal', seed: 9808, feel: true, fouls: true });
cases.push({ id: 'fouls/demo', mode: 'demo', difficulty: 'normal', seed: 9901, skills: ['hard', 'hard'], fouls: true });
cases.push({ id: 'fouls/coop', mode: '1p', difficulty: 'normal', seed: 10014, feel: true, coop: true, fouls: true });
cases.push({ id: 'fouls/cage', mode: '2p', difficulty: 'normal', seed: 10187, feel: true, cage: true, fouls: true });
// Opt-in fatigue and in-match tactics (createMatch stamina / tactics; docs/specs/phase6-6a-fatigue-
// tactics.md), appended after the 62 above: stamina alone; both in 1P with the human changing
// tactic mid-match (setTactic, as the pause menu); co-op; a CPU v CPU match where the CPU's late
// change happens (both sides are the CPU's); a club match (the spec's three profiles per side).
cases.push({ id: 'stamina/1p', mode: '1p', difficulty: 'normal', seed: 10301, feel: true, stamina: true });
cases.push({ id: 'tactics/1p', mode: '1p', difficulty: 'hard', seed: 10313, feel: true, fouls: true, stamina: true, tactics: true, switchAt: [[3000, 0, 2], [9000, 0, 0]] });
cases.push({ id: 'tactics/coop', mode: '1p', difficulty: 'easy', seed: 10331, feel: true, coop: true, stamina: true, tactics: true, switchAt: [[5000, 0, 0]] });
cases.push({ id: 'tactics/demo', mode: 'demo', difficulty: 'normal', seed: 10357, stamina: true, tactics: true });
cases.push({ id: 'tactics/club', mode: '1p', difficulty: 'normal', seed: 10369, feel: true, stamina: true, tactics: true, club: [3, 11], autoSwitch: [true, false] });
// Opt-in substitutions (createMatch bench; docs/specs/phase6-6b-subs.md), appended after the 67
// above: a club match (the squad's three on the bench) with the human's picks queued and the CPU's
// late subs; a plain 1P match (teams.js plainBench) with fouls; co-op; lock mode (the manager subs
// the pro's side). Each has at least one CPU sub.
cases.push({ id: 'subs/club', mode: '1p', difficulty: 'normal', seed: 10401, feel: true, fouls: true, stamina: true, tactics: true, club: [3, 11], bench: 'club', subAt: [[2400, 0, 4, 12], [2400, 0, 1, 11]] });
cases.push({ id: 'subs/1p', mode: '1p', difficulty: 'hard', seed: 10433, feel: true, fouls: true, stamina: true, tactics: true, bench: 'plain', subAt: [[4000, 0, 3, 12]] });
cases.push({ id: 'subs/coop', mode: '1p', difficulty: 'normal', seed: 10459, feel: true, coop: true, stamina: true, tactics: true, bench: 'plain', subAt: [[7000, 0, 0, 10]] });
cases.push({ id: 'subs/lock', mode: '1p', difficulty: 'normal', seed: 10487, feel: true, fouls: true, stamina: true, bench: 'plain', lock: [3, -1] });

const out = {};
for (const c of cases) out[c.id] = run(c);

if (process.argv.includes('--write')) {
  writeFileSync(BASELINE, JSON.stringify(out, null, 1) + '\n');
  console.log(`wrote ${cases.length} cases to ${BASELINE}`);
  process.exit(0);
}
const base = JSON.parse(readFileSync(BASELINE, 'utf8'));
let bad = 0;
for (const c of cases) {
  const a = out[c.id], b = base[c.id];
  if (!b || a.hash !== b.hash || a.score !== b.score || a.ticks !== b.ticks) {
    bad++;
    console.log(`DIFF  ${c.id}: now ${a.hash} ${a.score} ${a.ticks}  baseline ${b ? `${b.hash} ${b.score} ${b.ticks}` : 'missing'}`);
  }
}
console.log(bad ? `${bad}/${cases.length} cases differ from the baseline` : `${cases.length}/${cases.length} cases identical to the baseline`);
process.exit(bad ? 1 : 0);
