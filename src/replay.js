// Goal replays: a ring of the last REPLAY.ticks sim ticks (one frame per tick) and the
// playback that shows a goal again through a view object shaped like the parts of a match
// that Scene reads. Pure presentation: nothing here writes to the match. No DOM; runs under
// Node (tools/replay_test.mjs). Everything is allocated once, in createReplay().
//
// ---- The frame layout (FRAME_FLOATS floats per frame; phase 5's online play sends these) ----
//   players 0..9, P_FLOATS each, from offset 0:
//     P_X, P_Y        feet position (world px)
//     P_FRAME, P_DIR  sheet column and row
//     P_FLIP          1 mirrored, 0 not
//     P_JUMP          px the sprite is lifted
//     P_SHEET         the kit sheet (KIT.cell / KIT.x / KIT.y index)
//   the ball, B_FLOATS from offset BALL:
//     B_X, B_Y, B_Z, B_ROLL, B_VX, B_VY
//   F_STATE   m.state (ST.*)
//   F_SCORE0, F_SCORE1   m.score
// writeFrame(buf, off, m) stores a match at buf[off..off+FRAME_FLOATS); readFrame(buf, off, view)
// loads one frame into a view as a still (previous = current); pairFrames(buf, offA, offB, view)
// loads two frames as previous (A) and current (B), so drawing with scene.alpha = t shows the
// point t of the way from A to B (a jump of more than SNAP px, a restart, is not smeared).
//
// ---- createReplay() -> rp ----
//   rp.view      { state, score: [s0, s1], players: [10 x { x, y, px, py, frame, dir, flip, jump,
//                sheet }], ball: { x, y, z, px, py, pz, roll, vx, vy } }   (what Scene reads)
//   rp.reset()   forget every frame (each kick-off of a new match)
//   rp.record(m) after every stepMatch (and the event dispatch): the frame and up to EV_PER_TICK
//                of its events (KICK, POST, BOUNCE, SAVE, GOAL, WHISTLE); an EV.GOAL marks the
//                frame as rp.goalAt
//   rp.n         frames recorded since the reset; frame i (absolute) is kept while i >= n - ticks
//   rp.rewind(k) online rollback: the last k frames are taken back (they are recorded again,
//                corrected); a goal among them is forgotten until it is recorded again
//   rp.has(i), rp.off(i)   frame i is in the ring; its offset in rp.buf
//   rp.begin(sink)   plan and start the replay of the goal at rp.goalAt: false (and nothing
//                starts) when there is no goal in the ring or too little play before it
//   rp.dt        seconds since the last frame, set by the caller before each advance()
//   rp.advance(sink) move the replay on by rp.dt; rp.active false once it has ended by itself
//   rp.stop()    end it now
//   rp.alpha     for scene.alpha: how far between view's previous and current frame
//   rp.progress  0..1 through the whole replay; rp.part 0 real speed, 1 slow motion
//   sink         { cut(view): a new part starts (snap the camera); tick(view): one replayed sim
//                tick (scene.tick); event(type, view): a recorded event of that tick }
// Fractional inputs and outputs live in fields (rp.dt, rp.alpha, rp.progress), not in call
// arguments or return values, which the engine would box on the heap.
//
// The replay: the real-speed part runs from REPLAY.before ticks before the goal (never from
// before the last stoppage: a previous goal, half time) to REPLAY.after ticks after it; then
// the slow-motion part (REPLAY.slow x) from REPLAY.slowBefore before the goal to
// REPLAY.slowAfter after it. A goal from a penalty kick in a match (fouls: ST.PENALTY, the set
// piece, is a stoppage too) replays its run-up: from PEN_LEAD frames before the whistle that
// starts it, never from the placing of the players or from before the foul.

import { REPLAY, SIM_HZ } from './config.js';
import { ST, EV } from './sim/defs.js';

export const P_X = 0, P_Y = 1, P_FRAME = 2, P_DIR = 3, P_FLIP = 4, P_JUMP = 5, P_SHEET = 6;
export const P_FLOATS = 7;
export const N_PLAYERS = 10;
export const BALL = N_PLAYERS * P_FLOATS;                    // 70
export const B_X = 0, B_Y = 1, B_Z = 2, B_ROLL = 3, B_VX = 4, B_VY = 5;
export const B_FLOATS = 6;
export const F_STATE = BALL + B_FLOATS;                      // 76
export const F_SCORE0 = F_STATE + 1, F_SCORE1 = F_STATE + 2;
export const FRAME_FLOATS = F_STATE + 3;                     // 79
export const EV_PER_TICK = 4;
const PEN_LEAD = 15;               // a penalty kick's replay: frames of its set piece before the whistle
export const SNAP = 24;            // px: a bigger jump between two frames is a restart, not a run

export function writeFrame(buf, off, m) {
  const ps = m.players;
  for (let i = 0; i < N_PLAYERS; i++) {
    const p = ps[i], o = off + i * P_FLOATS;
    buf[o + P_X] = p.x; buf[o + P_Y] = p.y;
    buf[o + P_FRAME] = p.frame; buf[o + P_DIR] = p.dir; buf[o + P_FLIP] = p.flip ? 1 : 0;
    buf[o + P_JUMP] = p.jump; buf[o + P_SHEET] = p.sheet;
  }
  const b = m.ball, o = off + BALL;
  buf[o + B_X] = b.x; buf[o + B_Y] = b.y; buf[o + B_Z] = b.z;
  buf[o + B_ROLL] = b.roll; buf[o + B_VX] = b.vx; buf[o + B_VY] = b.vy;
  buf[off + F_STATE] = m.state;
  buf[off + F_SCORE0] = m.score[0]; buf[off + F_SCORE1] = m.score[1];
}

// The whole-number fields go through `| 0`, so they stay small integers in the view.
function current(buf, off, view) {
  const ps = view.players;
  for (let i = 0; i < N_PLAYERS; i++) {
    const p = ps[i], o = off + i * P_FLOATS;
    p.x = buf[o + P_X]; p.y = buf[o + P_Y];
    p.frame = buf[o + P_FRAME] | 0; p.dir = buf[o + P_DIR] | 0; p.flip = buf[o + P_FLIP] | 0;
    p.jump = buf[o + P_JUMP] | 0; p.sheet = buf[o + P_SHEET] | 0;
  }
  const b = view.ball, o = off + BALL;
  b.x = buf[o + B_X]; b.y = buf[o + B_Y]; b.z = buf[o + B_Z];
  b.roll = buf[o + B_ROLL]; b.vx = buf[o + B_VX]; b.vy = buf[o + B_VY];
  view.state = buf[off + F_STATE] | 0;
  view.score[0] = buf[off + F_SCORE0] | 0; view.score[1] = buf[off + F_SCORE1] | 0;
}

export function readFrame(buf, off, view) {
  current(buf, off, view);
  const ps = view.players;
  for (let i = 0; i < N_PLAYERS; i++) { const p = ps[i]; p.px = p.x; p.py = p.y; }
  const b = view.ball;
  b.px = b.x; b.py = b.y; b.pz = b.z;
}

export function pairFrames(buf, offA, offB, view) {
  current(buf, offB, view);
  const ps = view.players;
  for (let i = 0; i < N_PLAYERS; i++) {
    const p = ps[i], o = offA + i * P_FLOATS;
    const ax = buf[o + P_X], ay = buf[o + P_Y];
    if (Math.abs(p.x - ax) + Math.abs(p.y - ay) > SNAP) { p.px = p.x; p.py = p.y; }
    else { p.px = ax; p.py = ay; }
  }
  const b = view.ball, o = offA + BALL;
  const ax = buf[o + B_X], ay = buf[o + B_Y], az = buf[o + B_Z];
  if (Math.abs(b.x - ax) + Math.abs(b.y - ay) + Math.abs(b.z - az) > SNAP) { b.px = b.x; b.py = b.y; b.pz = b.z; }
  else { b.px = ax; b.py = ay; b.pz = az; }
}

// (Fractional fields are born holding 0.5, then zeroed: see D in sim/match.js.)
export function makeView() {
  const players = [];
  for (let i = 0; i < N_PLAYERS; i++) {
    const p = { x: 0.5, y: 0.5, px: 0.5, py: 0.5, frame: 0, dir: 0, flip: 0, jump: 0, sheet: 0 };
    p.x = p.y = p.px = p.py = 0;
    players.push(p);
  }
  const ball = { x: 0.5, y: 0.5, z: 0.5, px: 0.5, py: 0.5, pz: 0.5, roll: 0.5, vx: 0.5, vy: 0.5 };
  ball.x = ball.y = ball.z = ball.px = ball.py = ball.pz = ball.roll = ball.vx = ball.vy = 0;
  return { state: ST.KICKOFF, score: [0, 0], players, ball };
}

const TICKS = REPLAY.ticks;

export function createReplay() {
  const buf = new Float32Array(TICKS * FRAME_FLOATS);
  const evs = new Uint8Array(TICKS * EV_PER_TICK);
  const seg = new Int32Array(4);       // [a0, a1, b0, b1]: the two parts, absolute frame numbers
  const rp = {
    buf, evs, seg, view: makeView(),
    n: 0, goalAt: -1,
    active: false, part: 0, k: 0,       // k: view holds the frame pair (k, k + 1)
    pos: 0.5, elapsed: 0.5, total: 0.5, dt: 0.5, alpha: 0.5, progress: 0.5,
    reset, record, rewind, has, off, begin, advance, stop,
  };
  rp.pos = rp.elapsed = rp.total = rp.dt = rp.alpha = rp.progress = 0;

  function reset() {
    rp.n = 0; rp.goalAt = -1; rp.active = false;
  }

  function record(m) {
    const n = rp.n, slot = n % TICKS;
    writeFrame(buf, slot * FRAME_FLOATS, m);
    const e0 = slot * EV_PER_TICK;
    for (let j = 0; j < EV_PER_TICK; j++) evs[e0 + j] = 0;
    const ev = m.ev;
    let k = 0;
    for (let j = 0; j < ev.n; j++) {
      const t = ev.type[j];
      if (t === EV.KICK || t === EV.POST || t === EV.BOUNCE || t === EV.SAVE || t === EV.GOAL || t === EV.WHISTLE) {
        if (k < EV_PER_TICK) evs[e0 + k++] = t;
        if (t === EV.GOAL) rp.goalAt = n;
      }
    }
    rp.n = n + 1;
  }

  function rewind(k) {
    rp.n = rp.n > k ? rp.n - k : 0;
    if (rp.goalAt >= rp.n) rp.goalAt = -1;
  }

  function has(i) { return i >= 0 && i < rp.n && i >= rp.n - TICKS; }
  function off(i) { return (i % TICKS) * FRAME_FLOATS; }

  function begin(sink) {
    const g = rp.goalAt, n = rp.n;
    rp.active = false;
    if (!has(g)) return false;
    let a0 = g - REPLAY.before;
    if (a0 < n - TICKS) a0 = n - TICKS;
    if (a0 < 0) a0 = 0;
    // never from before the last stoppage (a previous goal's celebration, half time)
    for (let i = g - 1; i >= a0; i--) {
      const s = buf[off(i) + F_STATE];
      if (s === ST.PENALTY) { a0 = penaltyStart(i, a0); break; }
      if (s !== ST.KICKOFF && s !== ST.PLAY && s !== ST.DEAD) { a0 = i + 1; break; }
    }
    if (g - a0 < REPLAY.minTicks) return false;
    const a1 = Math.min(g + REPLAY.after, n - 1);
    const b0 = Math.max(g - REPLAY.slowBefore, a0), b1 = Math.min(g + REPLAY.slowAfter, n - 1);
    seg[0] = a0; seg[1] = a1; seg[2] = b0; seg[3] = b1;
    rp.total = (a1 - a0) / SIM_HZ + (b1 - b0) / (SIM_HZ * REPLAY.slow);
    rp.elapsed = 0; rp.progress = 0;
    rp.active = true;
    rp.part = 0;
    enter(a0, sink);
    return true;
  }

  // Frame i (the last of a penalty's set piece, ST.PENALTY) back to the whistle of its run-up,
  // then PEN_LEAD set-piece frames more; never past lo or out of the set piece.
  function penaltyStart(i, lo) {
    let j = i;
    while (j > lo && !whistled(j) && buf[off(j - 1) + F_STATE] === ST.PENALTY) j--;
    if (!whistled(j)) return j;
    let k = j;
    while (k > lo && j - k < PEN_LEAD && buf[off(k - 1) + F_STATE] === ST.PENALTY) k--;
    return k;
  }
  function whistled(i) {
    const e0 = (i % TICKS) * EV_PER_TICK;
    for (let j = 0; j < EV_PER_TICK; j++) {
      const t = evs[e0 + j];
      if (t === 0) break;
      if (t === EV.WHISTLE) return true;
    }
    return false;
  }

  // A part starts at frame `start`: the camera cuts to it.
  function enter(start, sink) {
    rp.pos = start; rp.k = start; rp.alpha = 0;
    pairFrames(buf, off(start), off(start + 1), rp.view);
    sink.cut(rp.view);
    events(start + 1, sink);
  }

  function events(i, sink) {
    const e0 = (i % TICKS) * EV_PER_TICK;
    for (let j = 0; j < EV_PER_TICK; j++) {
      const t = evs[e0 + j];
      if (t === 0) break;
      sink.event(t, rp.view);
    }
  }

  function advance(sink) {
    if (!rp.active) return;
    const dt = rp.dt;
    rp.pos += dt * SIM_HZ * (rp.part === 0 ? 1 : REPLAY.slow);
    rp.elapsed += dt;
    const end = rp.part === 0 ? seg[1] : seg[3];
    if (rp.pos >= end) {
      if (rp.part === 0) { rp.part = 1; enter(seg[2], sink); }
      else { rp.active = false; rp.progress = 1; return; }
    } else {
      const kk = Math.floor(rp.pos);
      while (rp.k < kk) {
        const k = ++rp.k;
        pairFrames(buf, off(k), off(k + 1), rp.view);
        sink.tick(rp.view);
        events(k + 1, sink);
      }
      rp.alpha = rp.pos - rp.k;
    }
    const p = rp.total > 0 ? rp.elapsed / rp.total : 1;
    rp.progress = p < 1 ? p : 1;
  }

  function stop() { rp.active = false; }

  return rp;
}
