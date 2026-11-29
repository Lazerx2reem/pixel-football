// Online play's match messages (docs/specs/phase5-reach.md, 5.2): the host's snapshots and
// the guest's input, as Float32Array binary messages, and the guest's interpolation buffer.
// No DOM; runs under Node. Everything is allocated once (createHostSnap / createGuestSnaps /
// createGuestInput); nothing here allocates per frame.
//
// ---- a snapshot (host -> guest, about 30 a second) ----
//   S_KIND      K_SNAP
//   S_MID       the match number (the 'start' message's mid): older matches' snapshots are dropped
//   S_HT        host time (s) since that kick-off: the guest's clock follows it, DELAY behind
//   S_FRAME..   one goal-replay frame (src/replay.js layout, FRAME_FLOATS floats): players,
//               ball, state, score (the live score, also during a replay)
//   X_*         the rest of the HUD: clock, half, state time, the scorer of the last goal,
//               both selected players and their shot charge, shots and saves, flags (host
//               paused, a replay showing and its slow part), the replay's progress
//   X_EVN, X_EV the events of the ticks since the previous snapshot: EV_F floats each (type,
//               a, x, y, the gi of the ball's last toucher or -1), at most EV_MAX
// The host sends only the used part (preallocated views, one per event count).
//
// ---- the guest's input (guest -> host, on a change and at least every INPUT_EVERY ticks) ----
//   I_KIND K_INPUT, I_MX / I_MY the stick, I_BTN held buttons (1 pass, 2 shoot, 4 sprint,
//   8 skill), I_PASSN.. press counters: the host latches a press when a counter moves, so a press
//   between two host ticks (or two messages) is never lost and a repeated message never doubles one.

import { EV } from '../sim/defs.js';
import { FRAME_FLOATS, writeFrame, P_FLOATS, P_X, P_Y, P_FRAME, P_DIR, P_FLIP, P_JUMP, P_SHEET, BALL, B_X, B_Y, B_Z, B_ROLL, B_VX, B_VY, F_STATE, F_SCORE0, F_SCORE1, N_PLAYERS, SNAP as JUMP } from '../replay.js';

export const K_SNAP = 1, K_INPUT = 2;
export const S_KIND = 0, S_MID = 1, S_HT = 2, S_FRAME = 3;
const X = S_FRAME + FRAME_FLOATS;
export const X_TIME = X, X_HALF = X + 1, X_STATET = X + 2, X_HALFSEC = X + 3, X_LASTGOAL = X + 4;
export const X_SEL0 = X + 5, X_SEL1 = X + 6, X_CHG0 = X + 7, X_CHGV0 = X + 8, X_CHG1 = X + 9, X_CHGV1 = X + 10;
export const X_SHOTS0 = X + 11, X_SHOTS1 = X + 12, X_SAVES0 = X + 13, X_SAVES1 = X + 14;
export const X_GN = X + 15, X_GTEAM = X + 16, X_GSCORER = X + 17, X_GOG = X + 18, X_GMIN = X + 19, X_GCHIP = X + 20;
export const X_FLAGS = X + 21, X_RPROG = X + 22, X_EVN = X + 23, X_EV = X + 24;
export const EV_MAX = 24, EV_F = 5;
export const SNAP_FLOATS = X_EV + EV_MAX * EV_F;
export const F_PAUSED = 1, F_REPLAY = 2, F_SLOW = 4;

export const SNAP_HZ = 30;                 // snapshots a second
export const DELAY = 0.1;                  // s: the guest shows the match this far behind the newest snapshot

export const I_KIND = 0, I_MX = 1, I_MY = 2, I_BTN = 3, I_PASSN = 4, I_SHOOTN = 5, I_SPRINTN = 6, I_SKILLN = 7;
export const INPUT_FLOATS = 8;
export const INPUT_EVERY = 6;              // ticks (100 ms): the guest's input is sent at least this often

// ---- host ---------------------------------------------------------------------------------------
// hs.events(m)               after every tick: the tick's events (m.ev) join the next snapshot
// hs.event(type, a, x, y, lt) one event of the host's goal replay (the sounds it plays; lt -2:
//                            silent there, the flash only)
// hs.write(m, src)           the snapshot of match m, its frame from src (m, or the replay's view);
//                            set hs.mid, hs.ht, hs.flags, hs.prog first. Returns the view to send.
export function createHostSnap() {
  const buf = new Float32Array(SNAP_FLOATS);
  const views = [];
  for (let k = 0; k <= EV_MAX; k++) views.push(buf.subarray(0, X_EV + k * EV_F));
  const hs = { buf, views, n: 0, mid: 0, ht: 0.5, prog: 0.5, flags: 0, dropped: 0, sent: 0, events, event, write, clear };
  hs.ht = 0; hs.prog = 0;

  function clear() { hs.n = 0; }

  // Over EV_MAX (many ticks between two snapshots: a slow frame), the rest are dropped, except
  // that a goal or a whistle takes the last place.
  function push(type, a, x, y, lt) {
    let o = X_EV + hs.n * EV_F;
    if (hs.n >= EV_MAX) {
      hs.dropped++;
      if (type !== EV.GOAL && type !== EV.HALF && type !== EV.FULL && type !== EV.WHISTLE) return;
      o = X_EV + (EV_MAX - 1) * EV_F;
      buf[o] = type; buf[o + 1] = a; buf[o + 2] = x; buf[o + 3] = y; buf[o + 4] = lt;
      return;
    }
    buf[o] = type; buf[o + 1] = a; buf[o + 2] = x; buf[o + 3] = y; buf[o + 4] = lt;
    hs.n++;
  }

  function events(m) {
    const ev = m.ev, lt = m.ball.lastTouch;
    const g = lt !== null ? lt.gi : -1;
    for (let i = 0; i < ev.n; i++) push(ev.type[i], ev.a[i], ev.x[i], ev.y[i], g);
  }

  function event(type, a, x, y, lt) { push(type, a, x, y, lt); }

  function write(m, src) {
    buf[S_KIND] = K_SNAP; buf[S_MID] = hs.mid; buf[S_HT] = hs.ht;
    writeFrame(buf, S_FRAME, src);
    buf[S_FRAME + F_SCORE0] = m.score[0]; buf[S_FRAME + F_SCORE1] = m.score[1];
    buf[X_TIME] = m.time; buf[X_HALF] = m.half; buf[X_STATET] = m.stateT; buf[X_HALFSEC] = m.halfSeconds;
    buf[X_LASTGOAL] = m.lastGoalTeam;
    const t0 = m.teams[0], t1 = m.teams[1];
    const p0 = t0.players[t0.selected], p1 = t1.players[t1.selected];
    buf[X_SEL0] = t0.selected; buf[X_SEL1] = t1.selected;
    buf[X_CHG0] = p0.charging ? 1 : 0; buf[X_CHGV0] = p0.charge;
    buf[X_CHG1] = p1.charging ? 1 : 0; buf[X_CHGV1] = p1.charge;
    buf[X_SHOTS0] = m.shots[0]; buf[X_SHOTS1] = m.shots[1]; buf[X_SAVES0] = m.saves[0]; buf[X_SAVES1] = m.saves[1];
    const g = m.glog, n = g.n;
    buf[X_GN] = n;
    if (n > 0 && n <= g.team.length) {
      const i = n - 1;
      buf[X_GTEAM] = g.team[i]; buf[X_GSCORER] = g.scorer[i]; buf[X_GOG] = g.og[i] ? 1 : 0; buf[X_GMIN] = g.min[i];
      buf[X_GCHIP] = g.chip && g.chip[i] ? 1 : 0;
    } else { buf[X_GTEAM] = -1; buf[X_GSCORER] = -1; buf[X_GOG] = 0; buf[X_GMIN] = 0; buf[X_GCHIP] = 0; }
    buf[X_FLAGS] = hs.flags; buf[X_RPROG] = hs.prog;
    buf[X_EVN] = hs.n;
    const v = views[hs.n];
    hs.n = 0;
    hs.sent++;
    return v;
  }

  return hs;
}

// The guest's press counters into the host's slot (team 1's): held state as sent, a press
// latched when its counter moved since the last tick. r: the last input message received.
export function createRemoteInput() {
  const r = { last: new Float32Array(INPUT_FLOATS), seen: new Float32Array(4), got: 0, apply, take, reset };
  function reset() { r.last.fill(0); r.seen.fill(0); r.got = 0; }
  // a message (any Float32Array view of INPUT_FLOATS floats)
  function take(a) {
    if (a.length < INPUT_FLOATS || a[I_KIND] !== K_INPUT) return false;
    for (let i = 0; i < INPUT_FLOATS; i++) r.last[i] = a[i];
    if (r.got === 0) { for (let k = 0; k < 4; k++) r.seen[k] = a[I_PASSN + k]; }   // no press from before the first message
    r.got++;
    return true;
  }
  function apply(s) {
    const L = r.last, S = r.seen;
    let mx = L[I_MX], my = L[I_MY];
    if (!(mx >= -1 && mx <= 1)) mx = 0;             // NaN, out of range
    if (!(my >= -1 && my <= 1)) my = 0;
    s.mx = mx; s.my = my;
    const b = L[I_BTN] | 0;
    s.pass = (b & 1) !== 0; s.shoot = (b & 2) !== 0; s.sprint = (b & 4) !== 0; s.skill = (b & 8) !== 0;
    s.passPressed = L[I_PASSN] !== S[0]; s.shootPressed = L[I_SHOOTN] !== S[1];
    s.sprintPressed = L[I_SPRINTN] !== S[2]; s.skillPressed = L[I_SKILLN] !== S[3];
    S[0] = L[I_PASSN]; S[1] = L[I_SHOOTN]; S[2] = L[I_SPRINTN]; S[3] = L[I_SKILLN];
  }
  return r;
}

// ---- guest --------------------------------------------------------------------------------------
// gi.tick(slot) once per guest tick, after input.tick(): returns the message to send now, or null
export function createGuestInput() {
  const buf = new Float32Array(INPUT_FLOATS);
  const gi = { buf, age: 0, sent: 0, tick, reset };
  function reset() { buf.fill(0); buf[I_KIND] = K_INPUT; gi.age = INPUT_EVERY; }
  function tick(s) {
    const btn = (s.pass ? 1 : 0) | (s.shoot ? 2 : 0) | (s.sprint ? 4 : 0) | (s.skill ? 8 : 0);
    let ch = buf[I_MX] !== s.mx || buf[I_MY] !== s.my || buf[I_BTN] !== btn;
    if (s.passPressed) { buf[I_PASSN] = (buf[I_PASSN] + 1) % 65536; ch = true; }
    if (s.shootPressed) { buf[I_SHOOTN] = (buf[I_SHOOTN] + 1) % 65536; ch = true; }
    if (s.sprintPressed) { buf[I_SPRINTN] = (buf[I_SPRINTN] + 1) % 65536; ch = true; }
    if (s.skillPressed) { buf[I_SKILLN] = (buf[I_SKILLN] + 1) % 65536; ch = true; }
    buf[I_MX] = s.mx; buf[I_MY] = s.my; buf[I_BTN] = btn;
    gi.age++;
    if (!ch && gi.age < INPUT_EVERY) return null;
    gi.age = 0;
    gi.sent++;
    return buf;
  }
  reset();
  return gi;
}

// The guest's buffer of received snapshots (a ring of RING) and its clock.
//   gs.reset(mid)       a new match: forget every snapshot
//   gs.push(a)          a received snapshot (a Float32Array): kept when it is this match's
//   gs.advance(dt)      the guest clock moves on by dt (s), following the newest snapshot DELAY
//                       behind; then gs.a / gs.b are the pair to show and gs.t how far between
//   gs.apply(m)         that point into the shadow match m (positions interpolated, the rest from
//                       the later snapshot); px = x, so the scene needs no alpha for them
//   gs.off(i)           snapshot i's offset in gs.ring
//   events: snapshots evDone + 1 .. a have passed and their events are due (the caller reads
//   them from gs.ring and sets evDone = a)
const RING = 32;
export function createGuestSnaps() {
  const ring = new Float32Array(RING * SNAP_FLOATS);
  const gs = {
    ring, n: 0, mid: -1, a: -1, b: -1, t: 0.5, gt: 0.5, evDone: -1, started: false, got: 0,
    reset, push, advance, apply, off,
  };
  gs.t = 0; gs.gt = 0;

  function off(i) { return (i % RING) * SNAP_FLOATS; }
  function reset(mid) { gs.mid = mid; gs.n = 0; gs.a = -1; gs.b = -1; gs.t = 0; gs.gt = 0; gs.evDone = -1; gs.started = false; }

  function push(v) {
    if (v.length < X_EV || v[S_KIND] !== K_SNAP || v[S_MID] !== gs.mid) return false;
    let n = v[X_EVN] | 0;
    if (n < 0) n = 0; else if (n > EV_MAX) n = EV_MAX;
    const len = X_EV + n * EV_F;
    if (v.length < len) return false;
    const o = off(gs.n);
    for (let i = 0; i < len; i++) ring[o + i] = v[i];
    ring[o + X_EVN] = n;
    gs.n++; gs.got++;
    return true;
  }

  function advance(dt) {
    const n = gs.n;
    if (n === 0) return;
    const newest = ring[off(n - 1) + S_HT];
    const target = newest - DELAY;
    if (!gs.started) { gs.started = true; gs.gt = target; }
    else {
      gs.gt += dt;
      const d = target - gs.gt;
      if (d > 0.5 || d < -0.5) gs.gt = target;        // far off (a stall, a hidden tab): jump
      else gs.gt += d * 0.05;                        // else drift gently towards it
    }
    const lo = n > RING ? n - RING : 0;
    let a = n - 1;
    while (a > lo && ring[off(a) + S_HT] > gs.gt) a--;
    if (ring[off(a) + S_HT] > gs.gt || a === n - 1) {
      // before the oldest kept, or past the newest: hold that one still
      gs.a = a; gs.b = a; gs.t = 0;
    } else {
      const ha = ring[off(a) + S_HT], hb = ring[off(a + 1) + S_HT];
      gs.a = a; gs.b = a + 1;
      gs.t = hb > ha ? (gs.gt - ha) / (hb - ha) : 1;
      if (gs.t > 1) gs.t = 1;
    }
    if (gs.evDone < lo - 1) gs.evDone = lo - 1;
  }

  function apply(m) {
    if (gs.a < 0) return;
    const A = off(gs.a) + S_FRAME, B = off(gs.b) + S_FRAME, t = gs.t, R = ring;
    const ps = m.players;
    for (let i = 0; i < N_PLAYERS; i++) {
      const p = ps[i], oa = A + i * P_FLOATS, ob = B + i * P_FLOATS;
      const ax = R[oa + P_X], ay = R[oa + P_Y], bx = R[ob + P_X], by = R[ob + P_Y];
      if (Math.abs(bx - ax) + Math.abs(by - ay) > JUMP) { p.x = bx; p.y = by; }
      else { p.x = ax + (bx - ax) * t; p.y = ay + (by - ay) * t; }
      p.px = p.x; p.py = p.y;
      p.frame = R[ob + P_FRAME] | 0; p.dir = R[ob + P_DIR] | 0; p.flip = R[ob + P_FLIP] !== 0;
      p.jump = R[ob + P_JUMP] | 0; p.sheet = R[ob + P_SHEET] | 0;
    }
    const b = m.ball, oa = A + BALL, ob = B + BALL;
    const ax = R[oa + B_X], ay = R[oa + B_Y], az = R[oa + B_Z], bx = R[ob + B_X], by = R[ob + B_Y], bz = R[ob + B_Z];
    if (Math.abs(bx - ax) + Math.abs(by - ay) + Math.abs(bz - az) > JUMP) { b.x = bx; b.y = by; b.z = bz; }
    else { b.x = ax + (bx - ax) * t; b.y = ay + (by - ay) * t; b.z = az + (bz - az) * t; }
    b.px = b.x; b.py = b.y; b.pz = b.z;
    b.roll = R[ob + B_ROLL]; b.vx = R[ob + B_VX]; b.vy = R[ob + B_VY];
    const o = off(gs.b);
    m.state = R[B + F_STATE] | 0;
    m.score[0] = R[B + F_SCORE0] | 0; m.score[1] = R[B + F_SCORE1] | 0;
    m.time = R[o + X_TIME]; m.half = R[o + X_HALF] | 0; m.stateT = R[o + X_STATET];
    m.halfSeconds = R[o + X_HALFSEC]; m.lastGoalTeam = R[o + X_LASTGOAL] | 0;
    const t0 = m.teams[0], t1 = m.teams[1];
    const s0 = R[o + X_SEL0] | 0, s1 = R[o + X_SEL1] | 0;
    if (s0 >= 0 && s0 < 5) t0.selected = s0;
    if (s1 >= 0 && s1 < 5) t1.selected = s1;
    const p0 = t0.players[t0.selected], p1 = t1.players[t1.selected];
    p0.charging = R[o + X_CHG0] !== 0; p0.charge = R[o + X_CHGV0];
    p1.charging = R[o + X_CHG1] !== 0; p1.charge = R[o + X_CHGV1];
    m.shots[0] = R[o + X_SHOTS0] | 0; m.shots[1] = R[o + X_SHOTS1] | 0;
    m.saves[0] = R[o + X_SAVES0] | 0; m.saves[1] = R[o + X_SAVES1] | 0;
    const g = m.glog, gn = R[o + X_GN] | 0;
    if (gn > 0 && gn <= g.team.length) {
      const i = gn - 1, sc = R[o + X_GSCORER] | 0;
      g.team[i] = R[o + X_GTEAM] | 0; g.scorer[i] = sc; g.og[i] = R[o + X_GOG] !== 0 ? 1 : 0; g.min[i] = R[o + X_GMIN] | 0;
      if (g.chip) g.chip[i] = R[o + X_GCHIP] !== 0 ? 1 : 0;
    }
    g.n = gn >= 0 && gn <= g.team.length ? gn : 0;
  }

  return gs;
}
