// Goal replay unit tests (src/replay.js), in Node: the frame layout and its round trip, the
// ring and its wrap-around, interpolation, the event ring, and a whole replay of a real goal
// (CPU v CPU) planned and played with a fixed frame time: its parts, timings and sink calls,
// and that the match is not touched. A goal from a penalty in a match (fouls, ST.PENALTY)
// replays from just before the whistle of its run-up. The timings (phase 6: quicker replays):
// 0.6 s after the goal, about 5.8 s long.
//
//   node tools/replay_test.mjs        (npm run test:replay)

import * as RP from '../src/replay.js';
import { createMatch, stepMatch, makeInputSlot, stageFoul } from '../src/sim/match.js';
import { ST, EV } from '../src/sim/defs.js';
import { REPLAY, SIM_HZ } from '../src/config.js';

let failed = 0, passed = 0;
function check(name, ok, detail) {
  if (ok) passed++; else failed++;
  console.log(`${ok ? 'PASS' : 'FAIL'}  ${name}${detail ? '  — ' + detail : ''}`);
}
const f32 = Math.fround;

// A match-shaped object with every recorded field set from `k` (frame number).
function fakeMatch() {
  const players = [];
  for (let i = 0; i < 10; i++) players.push({ x: 0, y: 0, frame: 0, dir: 0, flip: false, jump: 0, sheet: 0 });
  return { players, ball: { x: 0, y: 0, z: 0, roll: 0, vx: 0, vy: 0 }, state: ST.PLAY, score: [0, 0],
    ev: { n: 0, type: new Uint8Array(16), a: new Float32Array(16), x: new Float32Array(16), y: new Float32Array(16) } };
}
function fill(m, k) {
  for (let i = 0; i < 10; i++) {
    const p = m.players[i];
    p.x = 100 + k * 0.5 + i * 3.25; p.y = 80 + i * 7.125 + (k % 7) * 0.1; p.frame = (k + i) % 12; p.dir = (k + i) % 4;
    p.flip = (k + i) % 2 === 1; p.jump = (k + i) % 4; p.sheet = i < 5 ? i % 4 : 4 + (i % 4);
  }
  const b = m.ball;
  b.x = 200 + k * 1.75; b.y = 150 - k * 0.3; b.z = (k % 10) * 1.1; b.roll = k * 2.5; b.vx = 105 + k; b.vy = -30.5;
  m.state = k % 3 === 0 ? ST.DEAD : ST.PLAY; m.score[0] = k % 5; m.score[1] = (k >> 2) % 9;
  m.ev.n = 0;
}

// ---- layout ---------------------------------------------------------------------------------
{
  const offs = [];
  for (let i = 0; i < 10; i++) for (const o of [RP.P_X, RP.P_Y, RP.P_FRAME, RP.P_DIR, RP.P_FLIP, RP.P_JUMP, RP.P_SHEET]) offs.push(i * RP.P_FLOATS + o);
  for (const o of [RP.B_X, RP.B_Y, RP.B_Z, RP.B_ROLL, RP.B_VX, RP.B_VY]) offs.push(RP.BALL + o);
  offs.push(RP.F_STATE, RP.F_SCORE0, RP.F_SCORE1);
  const uniq = new Set(offs);
  const dense = offs.every((o, i) => o === i);
  check('frame layout: 10 x 7 player floats, 6 ball floats, state, score0, score1 = 79 floats, every offset used once in order',
    RP.FRAME_FLOATS === 79 && RP.P_FLOATS === 7 && RP.BALL === 70 && RP.F_STATE === 76 && uniq.size === 79 && dense,
    `FRAME_FLOATS ${RP.FRAME_FLOATS}, BALL ${RP.BALL}, F_STATE ${RP.F_STATE}`);
}

// ---- round trip -----------------------------------------------------------------------------
{
  const m = fakeMatch(), buf = new Float32Array(RP.FRAME_FLOATS * 3), view = RP.makeView();
  let bad = 0;
  for (const k of [0, 17, 233]) {
    fill(m, k);
    RP.writeFrame(buf, RP.FRAME_FLOATS, m);
    RP.readFrame(buf, RP.FRAME_FLOATS, view);
    for (let i = 0; i < 10; i++) {
      const p = m.players[i], v = view.players[i];
      if (v.x !== f32(p.x) || v.y !== f32(p.y) || v.px !== v.x || v.py !== v.y || v.frame !== p.frame || v.dir !== p.dir ||
        v.flip !== (p.flip ? 1 : 0) || v.jump !== p.jump || v.sheet !== p.sheet) bad++;
    }
    const b = m.ball, vb = view.ball;
    if (vb.x !== f32(b.x) || vb.y !== f32(b.y) || vb.z !== f32(b.z) || vb.roll !== f32(b.roll) || vb.vx !== f32(b.vx) || vb.vy !== f32(b.vy) ||
      vb.px !== vb.x || vb.py !== vb.y || vb.pz !== vb.z) bad++;
    if (view.state !== m.state || view.score[0] !== m.score[0] || view.score[1] !== m.score[1]) bad++;
  }
  const untouched = buf.subarray(0, RP.FRAME_FLOATS).every((v) => v === 0) && buf.subarray(2 * RP.FRAME_FLOATS).every((v) => v === 0);
  check('writeFrame / readFrame round trip (float32 positions, whole-number fields exact, previous = current); writes only its own frame',
    bad === 0 && untouched, `${bad} mismatches`);
}

// ---- ring wrap-around -----------------------------------------------------------------------
{
  const rp = RP.createReplay(), m = fakeMatch();
  const N = 1000, len = rp.buf.length;
  for (let k = 0; k < N; k++) { fill(m, k); rp.record(m); }
  let bad = 0;
  const view = RP.makeView();
  for (let i = N - REPLAY.ticks; i < N; i++) {
    RP.readFrame(rp.buf, rp.off(i), view);
    if (view.ball.x !== f32(200 + i * 1.75) || view.players[3].frame !== (i + 3) % 12 || view.score[1] !== (i >> 2) % 9) bad++;
  }
  const kept = rp.has(N - 1) && rp.has(N - REPLAY.ticks) && !rp.has(N - REPLAY.ticks - 1) && !rp.has(N) && !rp.has(-1);
  check(`ring: ${N} frames into ${REPLAY.ticks} slots keeps exactly the last ${REPLAY.ticks}, in place (no growth), each frame where off(i) says`,
    bad === 0 && kept && rp.n === N && rp.buf.length === len && len === REPLAY.ticks * RP.FRAME_FLOATS, `${bad} wrong frames, n ${rp.n}`);
  rp.reset();
  check('reset forgets every frame and the goal', rp.n === 0 && rp.goalAt === -1 && !rp.has(0) && rp.begin({ cut() {}, tick() {}, event() {} }) === false);
}

// ---- interpolation --------------------------------------------------------------------------
{
  const m = fakeMatch(), buf = new Float32Array(RP.FRAME_FLOATS * 2), view = RP.makeView();
  fill(m, 10); RP.writeFrame(buf, 0, m);
  fill(m, 11); m.players[4].x += 40;               // player 4 jumps 40 px: a restart, not a run
  RP.writeFrame(buf, RP.FRAME_FLOATS, m);
  RP.pairFrames(buf, 0, RP.FRAME_FLOATS, view);
  let bad = 0;
  const t = 0.375, lerp = (a, b) => a + (b - a) * t;
  for (let i = 0; i < 10; i++) {
    if (i === 4) continue;
    const v = view.players[i];
    const ex = lerp(f32(100 + 10 * 0.5 + i * 3.25), f32(100 + 11 * 0.5 + i * 3.25));
    if (Math.abs((v.px + (v.x - v.px) * t) - ex) > 1e-4 || v.frame !== (11 + i) % 12) bad++;
  }
  const b = view.ball;
  const bx = b.px + (b.x - b.px) * t, by = b.py + (b.y - b.py) * t, bz = b.pz + (b.z - b.pz) * t;
  if (Math.abs(bx - lerp(f32(217.5), f32(219.25))) > 1e-4 || Math.abs(by - lerp(f32(147), f32(146.7))) > 1e-4 || Math.abs(bz - lerp(f32(0), f32(1.1))) > 1e-4) bad++;
  const p4 = view.players[4];
  check('pairFrames: previous = frame A, current = frame B, so scene.alpha t draws t of the way (players, ball x/y/z); a jump over SNAP px is not smeared',
    bad === 0 && p4.px === p4.x && p4.py === p4.y, `${bad} mismatches; jumper px ${p4.px} x ${p4.x}`);
}

// ---- event ring -----------------------------------------------------------------------------
{
  const rp = RP.createReplay(), m = fakeMatch();
  const push = (t) => { m.ev.type[m.ev.n++] = t; };
  fill(m, 0); push(EV.TACKLE); push(EV.KICK); push(EV.SWITCH); push(EV.BOUNCE); rp.record(m);
  fill(m, 1); push(EV.POST); push(EV.SAVE); push(EV.GOAL); push(EV.WHISTLE); push(EV.KICK); rp.record(m);
  fill(m, 2); rp.record(m);
  const e = (i) => Array.from(rp.evs.subarray((i % REPLAY.ticks) * RP.EV_PER_TICK, (i % REPLAY.ticks + 1) * RP.EV_PER_TICK)).join();
  check('event ring: KICK / POST / BOUNCE / SAVE / GOAL / WHISTLE kept (4 a tick), others left out; an EV.GOAL marks goalAt',
    e(0) === `${EV.KICK},${EV.BOUNCE},0,0` && e(1) === `${EV.POST},${EV.SAVE},${EV.GOAL},${EV.WHISTLE}` && e(2) === '0,0,0,0' && rp.goalAt === 1,
    `${e(0)} | ${e(1)} | ${e(2)}, goalAt ${rp.goalAt}`);
}

// ---- a real goal, replayed ------------------------------------------------------------------
// CPU v CPU (seeded): stepped and recorded like main.js tick() until a goal, then REPLAY.startDelay
// into the celebration; then the replay plays at a fixed 60 fps.
function snapshot(m) {
  return JSON.stringify({ t: m.tick, s: m.state, st: m.stateT, sc: m.score, b: [m.ball.x, m.ball.y, m.ball.z, m.ball.vx], p: m.players.map((p) => [p.x, p.y, p.frame]) });
}
function playToGoal(seed, nth) {
  const m = createMatch({ mode: 'demo', difficulty: 'normal', seed });
  const rp = RP.createReplay();
  let goals = 0, guard = 0;
  while (guard++ < 60 * 60 * 6) {
    stepMatch(m); rp.record(m);
    for (let i = 0; i < m.ev.n; i++) if (m.ev.type[i] === EV.GOAL) goals++;
    if (goals >= nth && m.state === ST.GOAL && m.stateT >= REPLAY.startDelay) return { m, rp };
    if (m.state === ST.FULLTIME) break;
  }
  return null;
}
{
  let g = null, seed = 11;
  for (; seed < 60 && !g; seed++) g = playToGoal(seed, 1);
  if (!g) check('a CPU v CPU goal to replay', false, 'no goal found');
  else {
    const { m, rp } = g;
    const before = snapshot(m);
    const calls = { cut: 0, tick: 0, ev: 0, goalEv: 0, kicks: 0, partAtCut: [] };
    let lastK = -1, monotonic = true;
    const sink = {
      cut() { calls.cut++; calls.partAtCut.push(rp.part); lastK = rp.k; },
      tick() { calls.tick++; if (rp.k !== lastK + 1) monotonic = false; lastK = rp.k; },
      event(t) { calls.ev++; if (t === EV.GOAL) calls.goalEv++; if (t === EV.KICK) calls.kicks++; },
    };
    const ok = rp.begin(sink);
    const [a0, a1, b0, b1] = rp.seg;
    const gAt = rp.goalAt;
    const frames = [0, 0];
    let partOrder = '', prog = -1, progUp = true, alphaOk = true, viewGoal = false;
    for (let f = 0; f < 60 * 30 && rp.active; f++) {
      if (!partOrder.endsWith(String(rp.part))) partOrder += rp.part;
      frames[rp.part]++;
      rp.dt = 1 / 60;
      rp.advance(sink);
      if (rp.progress < prog) progUp = false;
      prog = rp.progress;
      if (rp.active && !(rp.alpha >= 0 && rp.alpha < 1)) alphaOk = false;
      if (rp.view.state === ST.GOAL) viewGoal = true;
    }
    const realS = frames[0] / 60, slowS = frames[1] / 60;
    const wantReal = (a1 - a0) / SIM_HZ, wantSlow = (b1 - b0) / (SIM_HZ * REPLAY.slow);
    check(`replay plan: real speed from ${REPLAY.before} ticks before the goal to ${REPLAY.after} after, slow motion from ${REPLAY.slowBefore} before to ${REPLAY.slowAfter} after`,
      ok && a0 === gAt - REPLAY.before && a1 === gAt + REPLAY.after && b0 === gAt - REPLAY.slowBefore && b1 === gAt + REPLAY.slowAfter && rp.has(a0) && rp.has(a1 + 1 - 1),
      `seed ${seed - 1}: goal at frame ${gAt}, n ${rp.n}; parts ${a0}..${a1} and ${b0}..${b1}`);
    check('replay plays real speed then slow motion and ends by itself; timings match the plan (+-2 frames); progress 0 -> 1, never back; alpha in [0, 1)',
      partOrder === '01' && !rp.active && Math.abs(frames[0] - (a1 - a0)) <= 2 && Math.abs(frames[1] - wantSlow * 60) <= 2 && prog === 1 && progUp && alphaOk,
      `real ${realS.toFixed(2)} s (plan ${wantReal.toFixed(2)}), slow ${slowS.toFixed(2)} s (plan ${wantSlow.toFixed(2)}), total ${(realS + slowS).toFixed(2)} s; parts ${partOrder}`);
    check('sink: one camera cut per part, one tick per replayed sim tick in order, the recorded events (the goal in both parts); the view reaches the GOAL frames',
      calls.cut === 2 && calls.partAtCut.join() === '0,1' && monotonic && calls.tick === (a1 - a0 - 1) + (b1 - b0 - 1) && calls.goalEv === 2 && calls.kicks > 0 && viewGoal,
      `cuts ${calls.cut}, ticks ${calls.tick}, events ${calls.ev} (goal ${calls.goalEv}, kicks ${calls.kicks})`);
    check('the match is not touched by a replay', snapshot(m) === before);
    // phase 6 (quicker replays): 0.6 s into the celebration; real speed 2.5 s before the goal to
    // 0.3 s after, slow motion 1 s before to 0.2 s after at 0.4x: 2.8 + 3 = 5.8 s (5.5-6 wanted)
    const total = realS + slowS;
    check('the quicker timings: starts 0.6 s after the goal; real speed -2.5 s..+0.3 s (2.8 s), slow motion -1 s..+0.2 s at 0.4x (3 s); 5.5-6 s in all',
      REPLAY.startDelay === 0.6 && REPLAY.before === 150 && REPLAY.after === 18 && REPLAY.slowBefore === 60 && REPLAY.slowAfter === 12 &&
      REPLAY.slow === 0.4 && Math.abs(rp.total - 5.8) < 1e-9 && total >= 5.5 && total <= 6.0 && Math.abs(realS - 2.8) <= 2 / 60 && Math.abs(slowS - 3) <= 2 / 60,
      `start ${REPLAY.startDelay} s after the goal; real ${realS.toFixed(2)} s + slow ${slowS.toFixed(2)} s = ${total.toFixed(2)} s (plan ${rp.total.toFixed(2)} s); was 1.2 s and 4.4 + 4.86 = 9.26 s`);
    // stop() ends it at once
    rp.begin(sink); rp.dt = 0.5; rp.advance(sink); const mid = rp.active; rp.stop();
    check('stop() ends a replay at once', mid && !rp.active);
  }
  // a goal soon after the previous goal's kick-off: the replay starts after that celebration
  {
    const rp = RP.createReplay(), m = fakeMatch();
    let k = 0;
    const run = (n, st) => { for (let j = 0; j < n; j++, k++) { fill(m, k); m.state = st; rp.record(m); } };
    // the goal 40 ticks sooner after the kick-off than REPLAY.before (60 of them KICKOFF frames)
    const after = REPLAY.before - 40;
    run(200, ST.PLAY); run(100, ST.GOAL); run(60, ST.KICKOFF); run(after - 60, ST.PLAY);
    const ko = k - after;                        // the first KICKOFF frame
    fill(m, k); m.state = ST.GOAL; m.ev.type[0] = EV.GOAL; m.ev.n = 1; rp.record(m); k++;
    run(36, ST.GOAL);
    const ok = rp.begin({ cut() {}, tick() {}, event() {} });
    check(`a replay never starts before the last stoppage (a goal ${after} ticks after the previous celebration: from its kick-off)`,
      ok && rp.goalAt === ko + after && rp.seg[0] === ko && rp.seg[2] === rp.goalAt - REPLAY.slowBefore,
      `goal at ${rp.goalAt}, kick-off frame ${ko}, replay from ${rp.seg[0]}, slow motion from ${rp.seg[2]}`);
  }
  // a goal from a penalty in a match (fouls): from PEN_LEAD (15) set-piece frames before the
  // whistle of the run-up, never from the placing of the players or before the foul
  {
    const rp = RP.createReplay(), m = fakeMatch();
    let k = 0;
    const run = (n, st) => { for (let j = 0; j < n; j++, k++) { fill(m, k); m.state = st; rp.record(m); } };
    run(100, ST.PLAY); run(72, ST.DEAD); run(60, ST.PENALTY);
    const wh = k;
    fill(m, k); m.state = ST.PENALTY; m.ev.type[0] = EV.WHISTLE; m.ev.n = 1; rp.record(m); k++;
    run(40, ST.PENALTY); run(30, ST.PLAY);
    fill(m, k); m.state = ST.GOAL; m.ev.type[0] = EV.GOAL; m.ev.n = 1; rp.record(m); k++;
    run(72, ST.GOAL);
    const ok = rp.begin({ cut() {}, tick() {}, event() {} });
    check('a goal from a penalty kick replays its run-up: from 15 set-piece frames before the whistle',
      ok && rp.seg[0] === wh - 15 && rp.seg[2] === Math.max(rp.goalAt - REPLAY.slowBefore, rp.seg[0]),
      `whistle at ${wh}, goal at ${rp.goalAt}, replay from ${rp.seg[0]}`);
  }
  // the same in a real match: a foul in the area (src/sim/match.js stageFoul), the CPU's penalty
  {
    let found = null;
    for (let seed = 301; seed < 340 && !found; seed++) {
      const m = createMatch({ mode: '1p', difficulty: 'normal', seed, ctrl0: makeInputSlot(), fouls: true });
      const rp = RP.createReplay();
      let g = 0, staged = false, whistle = -1, pen0 = -1, goal = false, foul = -1;
      while (g++ < 60 * 40 && !(goal && m.state === ST.GOAL && m.stateT >= REPLAY.startDelay)) {
        if (!staged && m.state === ST.PLAY) { stageFoul(m, true, 1); staged = true; }
        const was = m.state;
        stepMatch(m); rp.record(m);
        for (let i = 0; i < m.ev.n; i++) {
          if (m.ev.type[i] === EV.FOUL && foul < 0) foul = rp.n - 1;
          if (m.ev.type[i] === EV.WHISTLE && m.state === ST.PENALTY) whistle = rp.n - 1;
          if (m.ev.type[i] === EV.GOAL) goal = true;
        }
        if (was !== ST.PENALTY && m.state === ST.PENALTY) pen0 = rp.n - 1;
        if (staged && !goal && m.state !== ST.PENALTY && m.state !== ST.DEAD && was === ST.PLAY && m.state !== ST.PLAY) break;
      }
      if (goal && m.state === ST.GOAL && whistle > 0 && m.glog.n === 1) found = { rp, whistle, pen0, foul, seed };
    }
    // (from 15 frames before the whistle, or REPLAY.before ticks before the goal when that is
    // later: a goal well after the kick, off a rebound, replays its last 2.5 s)
    const ok = found && found.rp.begin({ cut() {}, tick() {}, event() {} });
    const from = found ? Math.max(found.whistle - 15, found.rp.goalAt - REPLAY.before) : -1;
    check('a real penalty goal (the CPU taker) replays from 15 frames before the run-up whistle (at most REPLAY.before ticks before the goal), after the foul and the placing',
      !!ok && found.rp.seg[0] === from && found.rp.seg[0] > found.pen0 && found.pen0 > found.foul,
      found ? `seed ${found.seed}: foul at ${found.foul}, set piece from ${found.pen0}, whistle ${found.whistle}, goal ${found.rp.goalAt}, replay from ${found.rp.seg[0]}` : 'no penalty goal found');
  }
  // too little play before a goal: no replay
  {
    const rp = RP.createReplay(), m = fakeMatch();
    for (let k = 0; k < 20; k++) { fill(m, k); m.state = ST.PLAY; if (k === 19) { m.ev.type[0] = EV.GOAL; m.ev.n = 1; } rp.record(m); }
    check(`no replay with under ${REPLAY.minTicks} ticks of play before the goal`, rp.goalAt === 19 && rp.begin({ cut() {}, tick() {}, event() {} }) === false && !rp.active);
  }
}

console.log(`\n${passed}/${passed + failed} checks passed`);
process.exit(failed ? 1 : 0);
