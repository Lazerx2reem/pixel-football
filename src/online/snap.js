// Online play's match messages (docs/specs/phase5-reach.md, 5.2): the host's snapshots and
// the guest's input, as Float32Array binary messages, and the guest's interpolation buffer.
// No DOM; runs under Node. Everything is allocated once (createHostSnap / createGuestSnaps /
// createGuestInput); nothing here allocates per frame.
//
// ---- a snapshot (host -> guest, about 60 a second) ----
//   S_KIND      K_SNAP
//   S_MID       the match number (the 'start' message's mid): older matches' snapshots are dropped
//   S_HT        host time (s) since that kick-off: the guest's clock follows it, DELAY behind
//   S_FRAME..   one goal-replay frame (src/replay.js layout, FRAME_FLOATS floats): players,
//               ball, state, score (the live score, also during a replay)
//   X_*         the rest of the HUD: clock, half, state time, the scorer of the last goal,
//               both selected players and their shot charge, shots and saves, flags (host
//               paused, a replay showing and its slow part), the replay's progress
//   (protocol 2, docs/specs/phase6-9-online.md:)
//   X_SEL0B..   co-op: team 0's second human (team.h2, the guest) - his player (-1: no
//               second human) and its shot charge
//   X_OWNER     the ball's owner (gi, -1 none: the co-op camera follows a human carrier)
//   X_SHOT      the ball's shotId (the penalty commentary)
//   X_PKF       bits: PKF_DUE m.pensDue, PKF_DONE m.pensDone, and of m.pk: humanT, humanK,
//               whoT, whoK, scored, saved, flight
//   X_PSC0/1    m.pensScore
//   X_PKPH..    m.pk (the shoot-out, or a penalty in a match): phase (-1: no m.pk), n, kt,
//               the taker's and the keeper's gi, aimY, end, taken[0], taken[1], then X_PKH:
//               the results the HUD shows, PKH_N a side (kicks k0.. of each side, k0 as the
//               HUD reckons it from taken: the latest five)
//   X_RKIND     m.restart.kind (fouls: 1 a free kick, 2 a penalty; 0 out of play)
//   X_FOUL0/1   m.fouls (0 without fouls)
//   X_EVN, X_EV the events of the ticks since the previous snapshot: EV_F floats each (type,
//               a, x, y, the gi of the ball's last toucher or -1), at most EV_MAX
// The host sends only the used part (preallocated views, one per event count). The guest
// reads every field as untrusted: indexes are range-checked, counts clamped, and a state that
// needs m.pk is never shown on a match that has none (applySnap).
//
// ---- the guest's input (guest -> host, on a change and at least every INPUT_EVERY ticks) ----
//   I_KIND K_INPUT, I_MX / I_MY the stick, I_BTN held buttons (1 pass, 2 shoot, 4 sprint,
//   8 skill), I_PASSN.. press counters: the host latches a press when a counter moves, so a press
//   between two host ticks (or two messages) is never lost and a repeated message never doubles one.

import { EV, ST } from '../sim/defs.js';
import { PK_HIST } from '../sim/pens.js';
import { FRAME_FLOATS, writeFrame, P_FLOATS, P_X, P_Y, P_FRAME, P_DIR, P_FLIP, P_JUMP, P_SHEET, BALL, B_X, B_Y, B_Z, B_ROLL, B_VX, B_VY, F_STATE, F_SCORE0, F_SCORE1, N_PLAYERS, SNAP as JUMP } from '../replay.js';

export const K_SNAP = 1, K_INPUT = 2;
export const S_KIND = 0, S_MID = 1, S_HT = 2, S_FRAME = 3;
const X = S_FRAME + FRAME_FLOATS;
export const X_TIME = X, X_HALF = X + 1, X_STATET = X + 2, X_HALFSEC = X + 3, X_LASTGOAL = X + 4;
export const X_SEL0 = X + 5, X_SEL1 = X + 6, X_CHG0 = X + 7, X_CHGV0 = X + 8, X_CHG1 = X + 9, X_CHGV1 = X + 10;
export const X_SHOTS0 = X + 11, X_SHOTS1 = X + 12, X_SAVES0 = X + 13, X_SAVES1 = X + 14;
export const X_GN = X + 15, X_GTEAM = X + 16, X_GSCORER = X + 17, X_GOG = X + 18, X_GMIN = X + 19, X_GCHIP = X + 20;
export const X_FLAGS = X + 21, X_RPROG = X + 22;
export const X_SEL0B = X + 23, X_CHG0B = X + 24, X_CHGV0B = X + 25, X_OWNER = X + 26, X_SHOT = X + 27;
export const X_PKF = X + 28, X_PSC0 = X + 29, X_PSC1 = X + 30;
export const X_PKPH = X + 31, X_PKN = X + 32, X_PKKT = X + 33, X_PKTK = X + 34, X_PKKP = X + 35;
export const X_PKAIM = X + 36, X_PKEND = X + 37, X_PKT0 = X + 38, X_PKT1 = X + 39;
export const PKH_N = 5;
export const X_PKH = X + 40;                       // .. X + 49: PKH_N results of team 0, then of team 1
export const X_RKIND = X + 50, X_FOUL0 = X + 51, X_FOUL1 = X + 52;
export const X_EVN = X + 53, X_EV = X + 54;
export const EV_MAX = 24, EV_F = 5;
export const SNAP_FLOATS = X_EV + EV_MAX * EV_F;
export const F_PAUSED = 1, F_REPLAY = 2, F_SLOW = 4;
export const PKF_DUE = 1, PKF_DONE = 2, PKF_HUMANT = 4, PKF_HUMANK = 8, PKF_WHOT = 16, PKF_WHOK = 32,
  PKF_SCORED = 64, PKF_SAVED = 128, PKF_FLIGHT = 256;

// The first shoot-out kick the HUD shows of each side (src/ui.js drawPensHud): the latest five.
export function pkFirst(t0, t1) {
  const rounds = t0 > t1 ? t0 : t1;
  return rounds > PKH_N ? rounds - PKH_N : 0;
}

export const SNAP_HZ = 60;                 // snapshots a second (one a tick)
export const DELAY = 0.1;                  // s: the guest's starting delay behind the newest snapshot (LAN)
export const DELAY_CLOUD = 0.15;           // s: the same through the cloud relay (more jitter on the internet)
export const DELAY_MIN = 0.035, DELAY_MAX = 0.25;   // s: the adaptive delay stays between these
export const DELAY_MARGIN = 0.012;         // s: on top of the jitter and one snapshot's gap
export const JIT_N = 120;                  // arrivals (2 s) the adaptive delay looks back over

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
    // co-op: the second human on team 0 (the guest)
    const h2 = t0.h2;
    if (h2.ctrl !== null) {
      const q = t0.players[h2.selected];
      buf[X_SEL0B] = h2.selected; buf[X_CHG0B] = q.charging ? 1 : 0; buf[X_CHGV0B] = q.charge;
    } else { buf[X_SEL0B] = -1; buf[X_CHG0B] = 0; buf[X_CHGV0B] = 0; }
    const b = m.ball;
    buf[X_OWNER] = b.owner !== null ? b.owner.gi : -1;
    buf[X_SHOT] = b.shotId;
    // the shoot-out and a penalty in a match (m.pk), fouls
    let f = (m.pensDue ? PKF_DUE : 0) | (m.pensDone ? PKF_DONE : 0);
    buf[X_PSC0] = m.pensScore[0]; buf[X_PSC1] = m.pensScore[1];
    const pk = m.pk;
    if (pk !== null) {
      f |= (pk.humanT ? PKF_HUMANT : 0) | (pk.humanK ? PKF_HUMANK : 0) | (pk.whoT === 1 ? PKF_WHOT : 0) |
        (pk.whoK === 1 ? PKF_WHOK : 0) | (pk.scored ? PKF_SCORED : 0) | (pk.saved ? PKF_SAVED : 0) | (pk.flight ? PKF_FLIGHT : 0);
      buf[X_PKPH] = pk.phase; buf[X_PKN] = pk.n; buf[X_PKKT] = pk.kt;
      buf[X_PKTK] = pk.taker !== null ? pk.taker.gi : -1; buf[X_PKKP] = pk.keeper !== null ? pk.keeper.gi : -1;
      buf[X_PKAIM] = pk.aimY; buf[X_PKEND] = pk.end;
      const n0 = pk.taken[0], n1 = pk.taken[1], k0 = pkFirst(n0, n1);
      buf[X_PKT0] = n0; buf[X_PKT1] = n1;
      for (let t = 0; t < 2; t++) {
        for (let i = 0; i < PKH_N; i++) {
          const k = k0 + i;
          buf[X_PKH + t * PKH_N + i] = k < PK_HIST ? pk.hist[t * PK_HIST + k] : -1;
        }
      }
    } else {
      buf[X_PKPH] = -1; buf[X_PKN] = 0; buf[X_PKKT] = 0; buf[X_PKTK] = -1; buf[X_PKKP] = -1;
      buf[X_PKAIM] = 0; buf[X_PKEND] = 1; buf[X_PKT0] = 0; buf[X_PKT1] = 0;
      for (let i = 0; i < 2 * PKH_N; i++) buf[X_PKH + i] = -1;
    }
    buf[X_PKF] = f;
    buf[X_RKIND] = m.restart.kind;
    const fo = m.fouls;
    buf[X_FOUL0] = fo !== null ? fo[0] : 0; buf[X_FOUL1] = fo !== null ? fo[1] : 0;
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
//   gs.advance(dt)      the guest clock moves on by dt (s), following the newest snapshot gs.delay
//                       behind; then gs.a / gs.b are the pair to show and gs.t how far between
//   gs.delay            s behind the newest snapshot: starts at DELAY, or DELAY_CLOUD through the
//                       cloud relay (main.js sets it when the guest's match starts)
//   gs.adapt            when true (main.js), gs.delay follows the measured jitter: the spread of
//                       (arrival time - host time) over the last JIT_N snapshots, plus one
//                       snapshot's gap and DELAY_MARGIN, kept in DELAY_MIN .. DELAY_MAX. It rises
//                       at once and falls slowly (about 20 ms a second). gs.jitter: that spread.
//   gs.push(a, at)      at: the arrival time in s (default performance.now() / 1000)
//   gs.apply(m)         that point into the shadow match m (positions interpolated, the rest from
//                       the later snapshot); px = x, so the scene needs no alpha for them
//   gs.off(i)           snapshot i's offset in gs.ring
//   events: snapshots evDone + 1 .. a have passed and their events are due (the caller reads
//   them from gs.ring and sets evDone = a)
const RING = 48;                           // 0.8 s at 60 a second: more than DELAY_MAX + a stall
const DELAY_FALL = 0.00035;                // s: the delay comes down by this much a snapshot at most
export function createGuestSnaps() {
  const ring = new Float32Array(RING * SNAP_FLOATS);
  const lag = new Float64Array(JIT_N);      // arrival time - host time of the last JIT_N snapshots
  const gs = {
    ring, n: 0, mid: -1, a: -1, b: -1, t: 0.5, gt: 0.5, evDone: -1, started: false, got: 0, delay: DELAY,
    adapt: false, jitter: 0, lagN: 0,
    reset, push, advance, apply, off,
  };
  gs.t = 0; gs.gt = 0;

  function off(i) { return (i % RING) * SNAP_FLOATS; }
  function reset(mid) { gs.mid = mid; gs.n = 0; gs.a = -1; gs.b = -1; gs.t = 0; gs.gt = 0; gs.evDone = -1; gs.started = false; gs.lagN = 0; gs.jitter = 0; }

  // The delay from the spread of arrival lags: the snapshot to show next must have arrived even
  // when it came as late as any of the last JIT_N did.
  function adaptDelay(at, ht) {
    lag[gs.lagN % JIT_N] = at - ht;
    gs.lagN++;
    const k = gs.lagN < JIT_N ? gs.lagN : JIT_N;
    if (k < 10) return;
    let lo = lag[0], hi = lag[0];
    for (let i = 1; i < k; i++) { const l = lag[i]; if (l < lo) lo = l; else if (l > hi) hi = l; }
    gs.jitter = hi - lo;
    let want = gs.jitter + 1 / SNAP_HZ + DELAY_MARGIN;
    if (want < DELAY_MIN) want = DELAY_MIN; else if (want > DELAY_MAX) want = DELAY_MAX;
    if (want >= gs.delay) gs.delay = want;
    else gs.delay = gs.delay - DELAY_FALL > want ? gs.delay - DELAY_FALL : want;
  }

  function push(v, at) {
    if (v.length < X_EV || v[S_KIND] !== K_SNAP || v[S_MID] !== gs.mid) return false;
    let n = v[X_EVN] | 0;
    if (n < 0) n = 0; else if (n > EV_MAX) n = EV_MAX;
    const len = X_EV + n * EV_F;
    if (v.length < len) return false;
    const o = off(gs.n);
    for (let i = 0; i < len; i++) ring[o + i] = v[i];
    ring[o + X_EVN] = n;
    gs.n++; gs.got++;
    if (gs.adapt) adaptDelay(at !== undefined ? at : performance.now() / 1000, v[S_HT]);
    return true;
  }

  function advance(dt) {
    const n = gs.n;
    if (n === 0) return;
    const newest = ring[off(n - 1) + S_HT];
    const target = newest - gs.delay;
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
    applyExtra(m, R, o);
  }

  return gs;
}

// The protocol 2 fields of the snapshot at R[o..] into the shadow match m (gs.apply): co-op's
// second human, the ball's owner and shot, the shoot-out / penalty record (m.pk, when the match
// has one: the host's start said pens or fouls), the restart's kind and the foul counts. Every
// value is untrusted: indexes are checked, counts masked, and a state that needs m.pk (PENS,
// PENALTY) is never left on a match without a usable one. Allocation-free.
export function applyExtra(m, R, o) {
  const t0 = m.teams[0], h2 = t0.h2, ps = m.players;
  if (h2.ctrl !== null) {
    const sb = R[o + X_SEL0B] | 0;
    if (sb >= 0 && sb < 5) h2.selected = sb;
    const q = t0.players[h2.selected];
    q.charging = R[o + X_CHG0B] !== 0; q.charge = R[o + X_CHGV0B];
  }
  const b = m.ball, ow = R[o + X_OWNER] | 0;
  b.owner = ow >= 0 && ow < 10 ? ps[ow] : null;
  b.shotId = R[o + X_SHOT] | 0;
  const f = R[o + X_PKF] | 0;
  m.pensDue = m.pens && (f & PKF_DUE) !== 0;
  m.pensDone = m.pens && (f & PKF_DONE) !== 0;
  m.pensScore[0] = R[o + X_PSC0] & 255; m.pensScore[1] = R[o + X_PSC1] & 255;
  const pk = m.pk;
  if (pk !== null && R[o + X_PKPH] >= 0) {
    pk.phase = R[o + X_PKPH] & 3; pk.n = R[o + X_PKN] & 255;
    const kt = R[o + X_PKKT] === 1 ? 1 : 0;
    pk.kt = kt;
    const tk = R[o + X_PKTK] | 0, kp = R[o + X_PKKP] | 0;
    pk.taker = ps[tk >= 0 && tk < 10 ? tk : kt * 5 + 4];
    pk.keeper = ps[kp >= 0 && kp < 10 ? kp : (1 - kt) * 5];
    const ay = R[o + X_PKAIM];
    pk.aimY = ay >= -1 && ay <= 1 ? ay : 0;
    pk.end = R[o + X_PKEND] < 0 ? -1 : 1;
    pk.humanT = (f & PKF_HUMANT) !== 0; pk.humanK = (f & PKF_HUMANK) !== 0;
    pk.whoT = (f & PKF_WHOT) !== 0 ? 1 : 0; pk.whoK = (f & PKF_WHOK) !== 0 ? 1 : 0;
    pk.scored = (f & PKF_SCORED) !== 0; pk.saved = (f & PKF_SAVED) !== 0; pk.flight = (f & PKF_FLIGHT) !== 0;
    const n0 = R[o + X_PKT0] & 255, n1 = R[o + X_PKT1] & 255, k0 = pkFirst(n0, n1);
    pk.taken[0] = n0; pk.taken[1] = n1;
    for (let t = 0; t < 2; t++) {
      for (let i = 0; i < PKH_N; i++) {
        const k = k0 + i;
        if (k >= PK_HIST) break;
        const v = R[o + X_PKH + t * PKH_N + i];
        pk.hist[t * PK_HIST + k] = v > 0 ? 1 : v === 0 ? 0 : -1;
      }
    }
  }
  if ((m.state === ST.PENS || m.state === ST.PENALTY) && (pk === null || pk.taker === null)) m.state = ST.DEAD;
  const rk = R[o + X_RKIND] | 0;
  m.restart.kind = rk >= 0 && rk <= 2 ? rk : 0;
  const fo = m.fouls;
  if (fo !== null) { fo[0] = R[o + X_FOUL0] & 255; fo[1] = R[o + X_FOUL1] & 255; }
}
