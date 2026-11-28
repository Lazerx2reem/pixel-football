// Training logic checks (src/training/logic.js, docs/specs/phase3-3-training.md): the tutorial's
// step rules (every step completed by scripted input, and the near misses that must not
// complete it), skipping, each drill's scoring, the gate-crossing geometry and the slalom's
// timing. Real engine matches (createMatch with the opt-in `drill`), driven through an input
// slot as a human would, the drill logic run once per tick after stepMatch as the game does.
//   node tools/training_test.mjs
// Deterministic (fixed seeds). One PASS/FAIL line per check; exits non-zero on any failure.

import { createMatch, stepMatch, makeInputSlot } from '../src/sim/match.js';
import { ST, PSTAT, PSTAT_N } from '../src/sim/defs.js';
import { FIELD, DT, KEEPER } from '../src/config.js';
import * as L from '../src/training/logic.js';

const T0 = Date.now();
let failed = 0, passed = 0;
function check(id, okv, msg) {
  if (okv) passed++; else failed++;
  console.log(`${okv ? 'PASS' : 'FAIL'}  (${id}) ${msg}`);
}
const f1 = (x) => x.toFixed(1);

function clr(sl) {
  sl.mx = 0; sl.my = 0; sl.pass = false; sl.shoot = false; sl.sprint = false; sl.skill = false;
  sl.passPressed = false; sl.shootPressed = false; sl.sprintPressed = false; sl.skillPressed = false;
}
function steer(sl, p, x, y) { const dx = x - p.x, dy = y - p.y, d = Math.hypot(dx, dy) || 1; sl.mx = dx / d; sl.my = dy / d; }

function session(kind, seed) {
  const slot = makeInputSlot();
  const o = L.drillOpts(kind);
  o.seed = seed; o.ctrl0 = slot;
  const m = createMatch(o);
  const s = L.createSession();
  L.beginSession(s, m, kind);
  return { m, s, slot };
}
// One tick as the game runs it: the human's input, stepMatch, then the drill.
function tick(x, drive) {
  clr(x.slot);
  if (drive) drive(x);
  stepMatch(x.m);
  L.tickSession(x.s, x.m);
}

// ---- options ----------------------------------------------------------------------------------
{
  const ok = [0, 1, 2, 3, 4].every((k) => {
    const o = L.drillOpts(k);
    return o.mode === '1p' && o.difficulty === 'normal' && o.feel === true && o.pens === (k === L.DRILL.PENS) &&
      o.drill.kind === L.DRILL_IDS[k] && o.drill.kicks === (k === L.DRILL.PENS ? 10 : 0) && !o.autoSwitch;
  });
  const m = createMatch({ ...L.drillOpts(1), seed: 1, ctrl0: makeInputSlot() });
  check('options', ok && m.drill !== null && m.drill.kind === 'gallery' && m.feel === true && L.DRILL_NAMES.join() === 'TUTORIAL,SHOOTING GALLERY,PASSING GATES,DRIBBLE SLALOM,PENALTY PRACTICE',
    'every drill: the engine\'s 1p v a NORMAL CPU, feel on, no auto-switch, the opt-in drill (penalty practice: pens, 10 kicks each)');
}

// ---- the tutorial: every step by scripted input ------------------------------------------------
// The script for step st (k = ticks since the step began, cycling every 2 s).
function tutor(st, k) {
  return (x) => {
    const { m, s, slot } = x, t0 = m.teams[0], p = t0.players[t0.selected], b = m.ball, q = t0.players[4];
    switch (st) {
      case L.STEP.MOVE: steer(slot, p, s.spot[0], s.spot[1]); break;
      case L.STEP.SPRINT: slot.mx = 1; slot.sprint = true; break;
      case L.STEP.PASS: steer(slot, p, q.x, q.y); if (k.n % 120 === 10 && b.owner === p) slot.passPressed = true; break;
      case L.STEP.SHOOT: steer(slot, p, FIELD.x1, FIELD.cy - 20); if (k.n % 120 > 10 && k.n % 120 < 13) slot.shoot = true; break;
      case L.STEP.CURL: steer(slot, p, FIELD.x1, FIELD.cy); if (k.n % 120 > 10 && k.n % 120 < 50) slot.shoot = true; break;
      case L.STEP.TACKLE: steer(slot, p, b.x, b.y); if (Math.hypot(p.x - b.x, p.y - b.y) < 20 && k.n % 10 === 0) slot.sprintPressed = true; break;
      case L.STEP.CHIP: steer(slot, p, FIELD.x1, FIELD.cy); if (k.n % 120 > 10 && k.n % 120 < 40) { slot.skill = true; slot.shoot = true; } break;
      case L.STEP.THROUGH:
        if (b.owner === p) { steer(slot, p, q.x, q.y); if (k.n % 120 > 10 && k.n % 120 < 20) slot.skill = true; if (k.n % 120 === 15) slot.passPressed = true; } else slot.mx = 1;
        break;
      default: if (b.owner === p && k.n % 120 === 10) slot.skillPressed = true; slot.mx = 1; break;
    }
    k.n++;
  };
}
{
  const res = [];
  let allOk = true;
  for (let st = 0; st < L.N_STEPS; st++) {
    const x = session(L.DRILL.TUTORIAL, 100 + st);
    for (let i = 0; i < st; i++) L.skipStep(x.s, x.m);
    const k = { n: 0 };
    let t = 0;
    while (x.s.phase === L.PH.PLAY && x.s.step === st && t++ < 60 * 60) tick(x, tutor(st, k));
    const ok = x.s.step === st && x.s.phase === L.PH.WAIT && x.s.stepOk[st] === 1 && x.s.stepOk.reduce((a, v) => a + v, 0) === 1;
    if (!ok) allOk = false;
    res.push(`${L.STEP_NAMES[st]} ${ok ? f1(t * DT) + ' s' : 'NOT DONE'}`);
  }
  check('tutorial-steps', allOk, `each step completed by scripted input (skipped to): ${res.join(', ')}`);
}
// the whole tutorial in one go: nine ticks, DONE! between steps, then over with 9/9
{
  const x = session(L.DRILL.TUTORIAL, 7);
  let t = 0, waits = 0, lastPh = L.PH.PLAY;
  const k = { n: 0 };
  let step = -1;
  while (!x.s.done && t++ < 60 * 300) {
    if (x.s.step !== step) { step = x.s.step; k.n = 0; }
    tick(x, x.s.phase === L.PH.PLAY ? tutor(x.s.step, k) : null);
    if (x.s.phase === L.PH.WAIT && lastPh !== L.PH.WAIT) waits++;
    lastPh = x.s.phase;
  }
  check('tutorial-run', x.s.done && x.s.phase === L.PH.OVER && x.s.score === 9 && waits === 9 && x.m.state === ST.DEAD,
    `the nine steps in one run: ${x.s.score}/9 in ${f1(t * DT)} s, ${waits} DONE! pauses, then the result (the match frozen: ${x.m.state === ST.DEAD})`);
}

// ---- the tutorial: near misses ----------------------------------------------------------------
// A shot struck into the goal by the human's player (spin / chip as given), the step's rule
// then read: complete or not.
function strike(x, spin, chip) {
  const { m } = x, t0 = m.teams[0], p = t0.players[t0.selected], b = m.ball;
  const k = m.teams[1].players[0];
  if (!k.off) { k.x = k.px = FIELD.x1 - KEEPER.lineMin; k.y = k.py = FIELD.cy - 25; k.kickCd = 3; }
  b.owner = null; p.holding = false;
  b.x = b.px = FIELD.x1 - 40; b.y = b.py = FIELD.cy + 10; b.z = b.pz = 0;
  b.vx = 320; b.vy = 0; b.vz = 0; b.spin = spin; b.chip = chip; b.lastTouch = p; t0.lastTouch = p; b.shotId++;
  m.shots[0]++;                                   // (as doShoot counts it)
  m.passFrom = null;
  for (let i = 0; i < 120 && x.s.phase === L.PH.PLAY && m.state !== ST.GOAL; i++) tick(x, null);
  for (let i = 0; i < 4 && x.s.phase === L.PH.PLAY; i++) tick(x, null);
  return { goal: m.score[0] > 0, done: x.s.stepOk[x.s.step] === 1 };
}
{
  const at = (st, seed) => { const x = session(L.DRILL.TUTORIAL, seed); for (let i = 0; i < st; i++) L.skipStep(x.s, x.m); return x; };
  const a = strike(at(L.STEP.CURL, 3), 0, false), b = strike(at(L.STEP.CURL, 3), 0.8, false);
  const c = strike(at(L.STEP.CHIP, 4), 0, false), d = strike(at(L.STEP.CHIP, 4), 0, true);
  const e = strike(at(L.STEP.SHOOT, 5), 0, false);
  // MOVE: 8 px from the spot is not there; 6 px is
  const mv = at(L.STEP.MOVE, 6), hp = mv.m.teams[0].players[3];
  hp.x = hp.px = mv.s.spot[0] + 8; hp.y = hp.py = mv.s.spot[1]; tick(mv, null);
  const far = mv.s.stepOk[0];
  hp.x = hp.px = mv.s.spot[0] + 6; hp.y = hp.py = mv.s.spot[1]; hp.vx = hp.vy = 0; tick(mv, null);
  const near = mv.s.stepOk[0];
  // SPRINT: running without the sprint held covers no sprint distance
  const sp = at(L.STEP.SPRINT, 8);
  for (let i = 0; i < 120; i++) tick(sp, (x) => { x.slot.mx = 1; });
  const run = sp.s.dist;
  for (let i = 0; i < 30; i++) tick(sp, (x) => { x.slot.mx = 1; x.slot.sprint = true; });
  check('tutorial-near-misses',
    a.goal && !a.done && b.goal && b.done && c.goal && !c.done && d.goal && d.done && e.goal && e.done && far === 0 && near === 1 && run === 0 && sp.s.dist > 20,
    `CHARGE AND CURL: a goal without spin ${a.done ? 'COUNTS' : 'does not count'}, with spin ${b.done ? 'counts' : 'DOES NOT'}; ` +
    `CHIP: a goal that is not a chip ${c.done ? 'COUNTS' : 'does not count'}, a chip ${d.done ? 'counts' : 'DOES NOT'}; SHOOT: a goal ${e.done ? 'counts' : 'DOES NOT'}; ` +
    `MOVE: 8 px off the spot ${far ? 'COUNTS' : 'does not'}, 6 px ${near ? 'counts' : 'DOES NOT'}; SPRINT: 2 s running unsprinted ${f1(run)} px, then sprinting ${f1(sp.s.dist)} px`);
}
// PASS v THROUGH-BALL: a plain pass received completes PASS, not THROUGH-BALL; ONE-TWO: a plain
// pass and the ball back is not a one-two
{
  const at = (st, seed) => { const x = session(L.DRILL.TUTORIAL, seed); for (let i = 0; i < st; i++) L.skipStep(x.s, x.m); return x; };
  const plain = (x) => {
    const k = { n: 0 };
    let t = 0;
    const ok0 = (m) => { let n = 0; for (let i = 0; i < 5; i++) n += m.pstat[i * PSTAT_N + PSTAT.PASS_OK]; return n; };
    const n0 = ok0(x.m);
    while (ok0(x.m) === n0 && t++ < 600) {
      tick(x, (y) => { const t0 = y.m.teams[0], p = t0.players[t0.selected], q = t0.players[4]; if (y.m.ball.owner === p) { steer(y.slot, p, q.x, q.y); if (k.n++ % 60 === 5) y.slot.passPressed = true; } });
    }
    return ok0(x.m) > n0;
  };
  const th = at(L.STEP.THROUGH, 11), r1 = plain(th);
  const ps = at(L.STEP.PASS, 12), r2 = plain(ps);
  for (let i = 0; i < 3; i++) tick(ps, null);
  check('tutorial-pass-kinds', r1 && th.s.stepOk[L.STEP.THROUGH] === 0 && r2 && ps.s.stepOk[L.STEP.PASS] === 1,
    `a plain pass received: THROUGH-BALL ${th.s.stepOk[L.STEP.THROUGH] ? 'COMPLETE' : 'not complete'}, PASS ${ps.s.stepOk[L.STEP.PASS] ? 'complete' : 'NOT COMPLETE'}`);
}
// skipping: SKIP STEP moves on without the tick; nine skips end it with 0/9
{
  const x = session(L.DRILL.TUTORIAL, 21);
  const steps = [];
  for (let i = 0; i < 9; i++) { steps.push(x.s.step); L.skipStep(x.s, x.m); }
  L.skipStep(x.s, x.m);         // over: nothing more
  check('tutorial-skip', steps.join() === '0,1,2,3,4,5,6,7,8' && x.s.done && x.s.score === 0 && x.s.stepOk.every((v) => v === 0),
    `steps ${steps.join(',')} skipped -> over, ${x.s.score}/9, no step ticked`);
}

// ---- the drills: scoring -------------------------------------------------------------------------
// Shooting gallery: 60 s of scripted shooting; the score is the goals; the ball comes back
// to a fresh spot in front of goal after every shot.
{
  const x = session(L.DRILL.GALLERY, 11);
  let t = 0, spots = 0, last = -1;
  const time0 = x.m.time;
  while (!x.s.done && t++ < 60 * 70) {
    const k = t % 90;
    tick(x, (y) => {
      const p = y.m.teams[0].players[3];
      steer(y.slot, p, FIELD.x1, FIELD.cy + (t % 180 < 90 ? -22 : 22));
      if (y.m.ball.owner === p && k > 20 && k < 40) y.slot.shoot = true;
    });
    const b = x.m.ball;
    if (b.owner === x.m.teams[0].players[3] && x.m.shots[0] !== last) { last = x.m.shots[0]; spots++; }
  }
  const s = x.s;
  check('gallery', s.done && t === 3600 && s.score === x.m.score[0] && s.score > 5 && x.m.shots[0] > s.score && x.m.time === time0 && x.m.teams[1].players[0].off === false &&
    x.m.players.filter((p) => !p.off).length === 2,
    `60.0 s (${t} ticks): ${s.score} goals from ${x.m.shots[0]} shots = the score; the match clock never ran; only the human's player and the CPU keeper on the pitch`);
}
// Passing gates: lined up through the gate -> gates; straight at the mate (the gate is off the
// line between them) -> passes received but no gates.
function gates(lineUp, seed) {
  const x = session(L.DRILL.GATES, seed);
  let t = 0, recv = 0;
  const ok0 = (m) => { let n = 0; for (let i = 0; i < 5; i++) n += m.pstat[i * PSTAT_N + PSTAT.PASS_OK]; return n; };
  const n0 = ok0(x.m);
  while (!x.s.done && t++ < 60 * 70) {
    tick(x, (y) => {
      const t0 = y.m.teams[0], p = t0.players[t0.selected], q = t0.players[t0.selected === 3 ? 4 : 3], g = y.s.gate, b = y.m.ball;
      if (b.owner !== p) return;
      if (!lineUp) { steer(y.slot, p, q.x, q.y); if (t % 15 === 0) y.slot.passPressed = true; return; }
      const gx = (g[0] + g[2]) / 2, gy = (g[1] + g[3]) / 2;
      const dx = gx - q.x, dy = gy - q.y, d = Math.hypot(dx, dy) || 1;
      const tx = gx + dx / d * 40, ty = gy + dy / d * 40;
      if (Math.hypot(tx - p.x, ty - p.y) > 4) steer(y.slot, p, tx, ty);
      else { steer(y.slot, p, q.x, q.y); if (t % 15 === 0) y.slot.passPressed = true; }
    });
  }
  recv = ok0(x.m) - n0;
  return { s: x.s, recv, t };
}
{
  const a = gates(true, 31), b = gates(false, 32);
  check('gates', a.s.done && a.t === 3600 && a.s.score > 5 && a.s.score <= a.recv && b.s.done && b.recv > 10 && b.s.score <= b.recv * 0.15,
    `lined up through the gate: ${a.s.score} gates from ${a.recv} passes received; straight at the mate: ${b.s.score} gates from ${b.recv} passes received (the gate is off the line)`);
}
// Penalty practice: ten kicks each, the score = goals + saves.
{
  const x = session(L.DRILL.PENS, 41);
  let t = 0;
  while (!x.s.done && t++ < 60 * 600) {
    const k = t % 90;
    tick(x, (y) => {
      const pk = y.m.pk;
      if (pk && pk.kt === 0) { y.slot.my = t % 200 < 100 ? -1 : 1; y.slot.mx = 1; if (k > 30 && k < 60) y.slot.shoot = true; }
      else if (pk && pk.phase !== 0 && t % 50 === 0) { y.slot.my = t % 100 < 50 ? -1 : 1; y.slot.passPressed = true; }
    });
  }
  const s = x.s, m = x.m;
  check('pens', s.done && s.kicks === 20 && m.pk.taken[0] === 10 && m.pk.taken[1] === 10 && s.score === m.pensScore[0] + s.saves && s.saves <= 10 - m.pensScore[1] && m.state === ST.FULLTIME,
    `${s.kicks} kicks (10 each), ${m.pensScore[0]} scored + ${s.saves} saved (the CPU scored ${m.pensScore[1]}) = ${s.score}`);
}

// ---- gate geometry ---------------------------------------------------------------------------------
{
  const G = L.gateCrossed;
  const cases = [
    [G(0, 0, 10, 0, 5, -5, 5, 5), true, 'across the middle'],
    [G(0, 0, 10, 0, 5, 0, 5, 5), true, 'through an end (touching counts)'],
    [G(0, 0, 4, 0, 5, -5, 5, 5), false, 'stops short'],
    [G(6, 0, 10, 0, 5, -5, 5, 5), false, 'starts past it'],
    [G(0, 6, 10, 6, 5, -5, 5, 5), false, 'passes beside it'],
    [G(0, -10, 0, 10, 5, -5, 5, 5), false, 'parallel'],
    [G(5, -8, 5, 8, 5, -5, 5, 5), false, 'along it (collinear)'],
    [G(0, 0, 10, 10, 10, 0, 0, 10), true, 'diagonal X'],
    [G(10, 0, 0, 0, 5, -5, 5, 5), true, 'either direction'],
  ];
  const bad = cases.filter((c) => c[0] !== c[1]);
  check('gate-geometry', bad.length === 0, `${cases.length - bad.length}/${cases.length}: ${cases.map((c) => c[2]).join(', ')}${bad.length ? '; wrong: ' + bad.map((c) => c[2]).join(', ') : ''}`);
}

// ---- the slalom: timing -----------------------------------------------------------------------------
// route: 'weave' (every cone on its side), 'wrong' (every cone on the other side: all missed),
// 'out' (never comes back).
function slalom(route) {
  const x = session(L.DRILL.SLALOM, 51);
  const pts = [];
  for (let i = 0; i < L.SLALOM_N; i++) pts.push([L.slalomConeX(i), FIELD.cy + L.slalomSide(i, true) * (route === 'wrong' ? -14 : 14)]);
  pts.push([L.SLALOM_TURN + 10, FIELD.cy]);
  if (route !== 'out') {
    for (let i = L.SLALOM_N - 1; i >= 0; i--) pts.push([L.slalomConeX(i), FIELD.cy + L.slalomSide(i, false) * (route === 'wrong' ? -14 : 14)]);
    pts.push([L.SLALOM_START - 20, FIELD.cy]);
  }
  let wp = 0, t = 0, startT = -1;
  while (!x.s.done && t++ < 60 * 200) {
    tick(x, (y) => {
      const p = y.m.teams[0].players[3];
      const w = pts[Math.min(wp, pts.length - 1)];
      if (wp >= pts.length) { y.slot.mx = 0; return; }
      steer(y.slot, p, w[0], w[1]);
      if (Math.hypot(w[0] - p.x, w[1] - p.y) < 8) wp++;
    });
    if (startT < 0 && x.s.started) startT = t;
  }
  return { s: x.s, ticks: t - startT + 1 };
}
{
  const w = slalom('weave'), st = slalom('wrong'), o = slalom('out');
  const wt = w.s.score, expW = Math.round(w.ticks * DT * 10);
  check('slalom', w.s.done && w.s.misses === 0 && Math.abs(wt - expW) <= 1 && wt > 50 &&
    st.s.done && st.s.misses === 12 && st.s.score === Math.round((st.s.t + 24) * 10) &&
    o.s.done && o.s.score === 0 && Math.abs(o.s.t - L.SLALOM_MAX) < 0.02,
    `weaving: ${w.s.misses} missed, ${(wt / 10).toFixed(1)} s (${w.ticks} ticks from the start line = ${(expW / 10).toFixed(1)} s); ` +
    `every cone on the wrong side: ${st.s.misses} missed, ${f1(st.s.t)} s + 24 s = ${(st.s.score / 10).toFixed(1)} s; never back: given up at ${f1(o.s.t)} s, no time (${o.s.score})`);
}

console.log(`\n${failed === 0 ? 'OK' : 'FAILED'}: ${passed} passed, ${failed} failed (${((Date.now() - T0) / 1000).toFixed(1)}s)`);
process.exit(failed === 0 ? 0 : 1);
