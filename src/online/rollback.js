// Online rollback (docs/specs/phase7-2-rollback.md): both computers run the real match. Each
// owns one input slot (the host slot 0, the guest slot 1), records its own input every tick,
// sends it numbered to the other side, and steps the match at once with the other side's input
// for that tick if it has arrived, else a prediction (its last known input, the presses not
// repeated). When the other side's real input for an earlier tick arrives and differs from what
// was used, the saved state of that tick is restored (src/online/state.js) and the match is
// re-simulated to now with the corrected inputs. No DOM: runs under Node (tools/rollback_test.mjs).
// Everything is allocated in createSession; nothing per tick or per message.
//
// The input delay (docs/specs/phase8-5-online-direct.md): this side's input read at tick t acts
// at tick t + delay, on both computers, and is sent at once - so it reaches the other side up to
// `delay` ticks before it is needed, and a link faster than that needs no prediction at all.
// The messages may be lost, repeated or arrive out of order (a direct, unreliable link): each
// one carries every input the other side has not acknowledged, and one is sent again while any
// is unacknowledged and no new tick is stepped.
//
//   const s = createSession({ m, me, slots, delay })   m: the match (built from the same options
//                                on both computers); me: 0 the host, 1 the guest; slots: [host's,
//                                guest's] input slots of m (createMatch ctrl0 / ctrl1 / ctrl0b);
//                                delay: the input delay in ticks (0 when left out)
//   s.canStep()                  a tick may be stepped now (false: the other side is more than
//                                ROLLBACK_MAX ticks behind, or has not acknowledged this side's
//                                inputs of MAX_SEND ticks - a stall)
//   s.step(src)                  one tick: src (an input slot: mx, my, the buttons and presses)
//                                is this side's input, acting `delay` ticks on; s.cmd bits
//                                (CMD_*) go with it
//   s.receive(msg)               a message from the other side (K_RB or K_STATE): an Int32Array
//                                over all of it (an ArrayBuffer is taken too: tests)
//   s.update()                   once a frame, before stepping: the inputs received since are
//                                checked against what was used (a rollback when one differs),
//                                the confirmed checkpoints hashed and compared
//   s.message()                  the input message to send now (a preallocated view), or null;
//                                called once a frame (a frame with no new tick: the last one
//                                again every RESEND frames while inputs are unacknowledged)
//   s.stateMessage()             host: the full-state message due (a desync seen), or null
//   s.rebase()                   host, tests: the match was changed outside stepMatch; it is the
//                                truth at this tick - sent to the guest in full, never rolled back
//   s.warm(n)                    at kick-off: the state codec run n times (optimised before play)
//   s.onTick(m, resim)           set by the caller: after every stepMatch (resim: a re-simulated
//                                tick of a rollback); s.onRewind(k): before re-simulating the
//                                last k ticks (k ticks of presentation to take back); s.onJump():
//                                the match jumped (a resync ahead of this side): no continuity
//   s.cur                        ticks simulated (= m.tick); s.remoteN: the other side's inputs
//                                known, ticks 0 .. remoteN - 1; s.ahead: ticks this side is
//                                ahead of the other (the time sync: the caller slows its clock)
//   counters                     rollbacks, rolledTicks, maxRollback, stalls, desyncs, resyncs,
//                                resimMs (the last rollback's cost), sent, received
//
// An input is two int32 words: the stick (mx, my as int16 / 32767) and the buttons (held: 1 pass,
// 2 shoot, 4 sprint, 8 skill; pressed this tick: 16, 32, 64, 128; CMD_SKIP 256: OK at half time,
// either player's skips the break). Both computers step with the decoded values, so the local
// player's own input goes through the same rounding as the remote one.
//
// ---- the input message (K_RB, an Int32Array; word 0 is the float 3.0) ----
//   0 kind, 1 the match number (mid), 2 first tick, 3 count n, 4 ack (the sender's remoteN),
//   5 the sender's cur, 6 its advantage (cur - remoteN, x16, smoothed), 7 a checkpoint tick (-1
//   none), 8 its state hash, 9 resyncs (host: sent; guest: applied), 10, 11 spare, then n inputs.
// ---- the full state (K_STATE, a Float64Array; word 0 the float 4.0, word 1 the mid) ----
//   [1] tick X, [2] flags (1: a rebase, the floor moves to X), [3] the resync's number, then the
//   state (state.js layout). The guest restores it at X and re-simulates to its own tick.

import { stepMatch } from '../sim/match.js';
import { ST } from '../sim/defs.js';
import { createStateCodec } from './state.js';

export const K_RB = 3, K_STATE = 4;
export const ROLLBACK_MAX = 16;           // ticks (267 ms): the most a side predicts ahead
export const HASH_EVERY = 30;             // confirmed ticks between two state hashes
export const MAX_SEND = 64;               // inputs a message carries at most: every unacknowledged one
export const RESEND = 4;                  // frames between two sends of the same inputs (none new)
export const RESEND_FAST = 15;            // such sends with no acknowledgement in between: then slower,
export const RESEND_SLOW = 15;            // a send every this many frames (the other side runs no frames)
export const DELAY_LIMIT = 8;             // ticks: the longest input delay a session takes
export const CMD_SKIP = 256;
const IN_RING = 512;                      // ticks of inputs kept (both sides, and what was used)
const RING = ROLLBACK_MAX + DELAY_LIMIT + 2;   // saved states (the window, and the host's resync tick: stateMessage)
const HEAD = 12;
const H_RING = 16;                        // checkpoint hashes kept per side
const Q = 32767;
// word 0 of a message as an int32: the float32 bits of K_RB / K_STATE
const KB = new Float32Array([K_RB, K_STATE]), KBI = new Int32Array(KB.buffer);
export const BITS_RB = KBI[0], BITS_STATE = KBI[1];

export function encodeStick(v) {
  if (!(v >= -1)) return v !== v ? 0 : -Q;     // (NaN: still)
  if (v > 1) return Q;
  return Math.round(v * Q);
}
// The two words of an input slot (presses as the slot latched them this tick).
export function wordA(s) { return (encodeStick(s.mx) & 0xffff) | (encodeStick(s.my) << 16); }
export function wordB(s, cmd) {
  return (s.pass ? 1 : 0) | (s.shoot ? 2 : 0) | (s.sprint ? 4 : 0) | (s.skill ? 8 : 0) |
    (s.passPressed ? 16 : 0) | (s.shootPressed ? 32 : 0) | (s.sprintPressed ? 64 : 0) | (s.skillPressed ? 128 : 0) | (cmd & CMD_SKIP);
}
// Both words into W[k], W[k + 1] (the session's way: an int32 past the 31-bit small-integer
// range is boxed on the heap when returned or kept in a variable, never in a typed array).
export function encodeInput(s, cmd, W, k) {
  W[k] = (encodeStick(s.mx) & 0xffff) | (encodeStick(s.my) << 16);
  W[k + 1] = wordB(s, cmd);
}
// Into a sim slot: the words W[k], W[k + 1].
export function applyInput(s, W, k) {
  const b = W[k + 1];
  s.mx = ((W[k] << 16) >> 16) / Q; s.my = (W[k] >> 16) / Q;
  s.pass = (b & 1) !== 0; s.shoot = (b & 2) !== 0; s.sprint = (b & 4) !== 0; s.skill = (b & 8) !== 0;
  s.passPressed = (b & 16) !== 0; s.shootPressed = (b & 32) !== 0; s.sprintPressed = (b & 64) !== 0; s.skillPressed = (b & 128) !== 0;
}

// The tick clock's rate for this side (1, or a few percent slower while it runs ahead of the
// other side: GGPO's frame advantage, ahead = (my advantage - the other's) / 2 ticks).
export const SYNC_MAX = 0.04;
export function clockRate(ahead) {
  if (!(ahead > 0.75)) return 1;
  const k = (ahead - 0.75) * 0.01;
  return 1 - (k < SYNC_MAX ? k : SYNC_MAX);
}
// The same into out[i] (no number returned: a fractional return value is boxed on the heap).
export function clockRateTo(ahead, out, i) {
  const k = (ahead - 0.75) * 0.01;
  out[i] = !(ahead > 0.75) ? 1 : 1 - (k < SYNC_MAX ? k : SYNC_MAX);
}

// The tick clock's rate for the window: `lead` ticks ahead of the other side's inputs (s.cur -
// s.remoteN). Near the window's end the clock eases off, so a late link shows as a moment of slow
// motion (the frames between two ticks are drawn in between) where it would freeze and jump; at
// ROLLBACK_MAX the session stalls as before. Into out[i] (see clockRateTo).
export const SLOW_FROM = ROLLBACK_MAX - 5;
const SLOW = new Float64Array([1, 0.92, 0.82, 0.7, 0.55, 0.4]);
export function leadRate(lead) {
  const k = lead - SLOW_FROM;
  return k <= 0 ? 1 : SLOW[k < 5 ? k : 5];
}
export function leadRateTo(lead, out, i) {
  const k = lead - SLOW_FROM;
  out[i] = k <= 0 ? 1 : SLOW[k < 5 ? k : 5];
}

// The input delay for a link: rtt, the round trip between the two players in ms (-1: not known).
// The delay covers the one-way trip when it can (no prediction, no correction to see), from
// DELAY_MIN (33 ms, under what a player notices) to DELAY_MAX (67 ms) on a slow link: a tick more
// about halves the corrections a link of that speed shows (measured: the spec's table).
export const DELAY_MIN = 2, DELAY_MAX = 4;
export const DELAY_RTT = 60, DELAY_RTT2 = 110;       // ms: round trips up to these take DELAY_MIN, DELAY_MIN + 1
export function inputDelayFor(rtt) {
  if (!(rtt >= 0)) return DELAY_MIN + 1;
  return rtt <= DELAY_RTT ? DELAY_MIN : rtt <= DELAY_RTT2 ? DELAY_MIN + 1 : DELAY_MAX;
}

// Sounds and effects after a rollback: an event already presented is not presented again when
// its tick is re-simulated, or when it lands a few ticks away (the other side's real input moved
// it): the same type within DEDUPE_TICKS ticks, or the same type and the same actor (`who`: the
// kicker, the ball's last toucher for a tackle, save or steal, the team for a goal, the fouler; -1
// none: a switch, whose quick repeats are real) within DEDUPE_FAR.
// seen(t, type, who) records it and says whether it was there already.
export const DEDUPE_TICKS = 3, DEDUPE_FAR = ROLLBACK_MAX;
export function eventWho(m, type, a) {
  switch (type) {
    case 1: case 6: case 7: case 8: case 5: { const p = m.ball.lastTouch; return p !== null ? p.gi : -1; }   // KICK TACKLE SAVE STEAL POST
    case 3: case 14: return a | 0;            // GOAL (the team), FOUL (the fouler)
    default: return -1;
  }
}
export function createEventDedupe() {
  const N = 64;
  const tk = new Int32Array(N).fill(-1000), ty = new Uint8Array(N), wh = new Int8Array(N);
  const d = { i: 0, skipped: 0, seen, reset };
  function reset() { tk.fill(-1000); d.i = 0; }
  function seen(t, type, who) {
    for (let j = 0; j < N; j++) {
      if (ty[j] !== type) continue;
      const dt = tk[j] - t;
      if ((dt >= -DEDUPE_TICKS && dt <= DEDUPE_TICKS) || (who >= 0 && wh[j] === who && dt >= -DEDUPE_FAR && dt <= DEDUPE_FAR)) { d.skipped++; return true; }
    }
    tk[d.i] = t; ty[d.i] = type; wh[d.i] = who; d.i = (d.i + 1) % N;
    return false;
  }
  return d;
}

export function createSession(o) {
  const m = o.m, me = o.me === 1 ? 1 : 0, other = 1 - me;
  const slots = o.slots;
  const D = o.delay > 0 ? (o.delay < DELAY_LIMIT ? o.delay | 0 : DELAY_LIMIT) : 0;     // the input delay, ticks
  const codec = o.codec || createStateCodec(m);
  const size = codec.size;
  const states = new Float64Array(RING * size);
  const stTick = new Int32Array(RING).fill(-1);
  const scratch = new Float64Array(size);
  const localIn = new Int32Array(IN_RING * 2), remoteIn = new Int32Array(IN_RING * 2), used = new Int32Array(IN_RING * 2);
  // messages: one buffer, a view per input count (nothing made per message)
  const out = new ArrayBuffer((HEAD + MAX_SEND * 2) * 4);
  const outI = new Int32Array(out), outF = new Float32Array(out);
  const outViews = [];
  for (let n = 0; n <= MAX_SEND; n++) outViews.push(new Int32Array(out, 0, HEAD + n * 2));
  const st = new ArrayBuffer((4 + size) * 8);
  const stF = new Float64Array(st), stI = new Int32Array(st), stF32 = new Float32Array(st);
  // checkpoint hashes: this side's and the other's (tick, hash)
  const myHT = new Int32Array(H_RING).fill(-1), myHH = new Uint32Array(H_RING);
  const peerHT = new Int32Array(H_RING).fill(-1), peerHH = new Uint32Array(H_RING);
  const T = new Float64Array(4);             // [0] my advantage (smoothed), [1] the peer's, [2] resim ms, [3] its start
  const now = o.now || (() => (typeof performance !== 'undefined' ? performance.now() : Date.now()));

  const s = {
    m, me, codec, mid: o.mid | 0,
    cur: m.tick, remoteN: m.tick, floor: m.tick, cmd: 0, delay: D,
    peerAck: m.tick, peerCur: m.tick, sentEnd: m.tick, idle: 0, ackDue: false, resends: 0,
    pending: false, checkFrom: m.tick,       // inputs received since update(): from this tick
    lastHash: -1, lastMyHash: -1, lastMyHashV: 0,
    syncOut: 0, syncIn: 0, peerSync: 0, stateDue: false,
    rollbacks: 0, rolledTicks: 0, maxRollback: 0, stalls: 0, desyncs: 0, resyncs: 0, rebases: 0, checked: 0,
    sent: 0, resent: 0, received: 0, gaps: 0,
    ahead: 0.5, resimMs: 0.5,
    onTick: null, onRewind: null, onJump: null,
    timing: true,                            // time each rollback (resimMs; performance.now allocates)
    canStep, step, receive, update, message, stateMessage, rebase, warm, hashAt, remoteInput, localInput,
    // (no getters here: an accessor in an object literal puts it in dictionary mode, where every
    // double stored, s.ahead each tick, is a new heap number)
  };
  s.ahead = 0; s.resimMs = 0;

  // (the second: every message must hold all the other side has not acknowledged - from the floor
  // on, after a rebase - which is MAX_SEND ticks at most)
  function canStep() {
    if (s.cur - s.remoteN >= ROLLBACK_MAX) return false;
    return s.cur + D - (s.peerAck > s.floor ? s.peerAck : s.floor) < MAX_SEND;
  }

  // The remote input used for tick t into W[0], W[1]: known, or predicted (the last known one,
  // W[2], W[3], presses and commands dropped; nothing known yet: still).
  const W = new Int32Array(4);
  function predictInto(t) {
    const k = (t & (IN_RING - 1)) * 2;
    if (t < s.remoteN) { W[0] = remoteIn[k]; W[1] = remoteIn[k + 1]; return; }
    W[0] = W[2]; W[1] = W[3] & 15;
  }

  // One tick of the match from the logs (local input of tick t, the remote one used / predicted).
  function simTick(t, resim) {
    const k = (t & (IN_RING - 1)) * 2;
    predictInto(t);
    used[k] = W[0]; used[k + 1] = W[1];
    applyInput(slots[me], localIn, k);
    applyInput(slots[other], W, 0);
    // OK at half time (either player): the break is skipped, as on one computer
    if (((localIn[k + 1] | W[1]) & CMD_SKIP) !== 0 && m.state === ST.HALFTIME) m.skip = true;
    const r = t % RING;
    codec.save(m, states, r * size); stTick[r] = t;
    // the state just saved restored at once (it changes nothing): restore runs every tick, so the
    // engine keeps it optimised for the rollbacks (a cold restore is slower and allocates); and
    // every two-peer test then checks it against a match never restored
    codec.restore(m, states, r * size);
    stepMatch(m);
    if (s.onTick !== null) s.onTick(m, resim);
  }

  function step(src) {
    // the input read now acts at tick t + D (the ticks before the first: still)
    const t = s.cur, k = ((t + D) & (IN_RING - 1)) * 2;
    encodeInput(src, s.cmd, localIn, k);
    s.cmd = 0;
    simTick(t, false);
    s.cur = t + 1;
    // the time sync: how far this side runs ahead of the other's inputs (smoothed)
    T[0] += ((s.cur - s.remoteN) - T[0]) * 0.05;
    s.ahead = (T[0] - T[1]) * 0.5;
  }

  // Restore tick d's saved state and re-simulate to s.cur (d >= s.floor, in the ring).
  function rollbackTo(d, resync) {
    const r = d % RING;
    if (stTick[r] !== d) return false;
    const n = s.cur - d;
    if (s.timing) T[3] = now();
    codec.restore(m, states, r * size);
    if (s.onRewind !== null) s.onRewind(n);
    for (let t = d; t < s.cur; t++) simTick(t, true);
    if (s.timing) { T[2] = now() - T[3]; s.resimMs = T[2]; }
    if (resync) return true;                  // (a resync's re-simulation: counted apart)
    s.rollbacks++; s.rolledTicks += n;
    if (n > s.maxRollback) s.maxRollback = n;
    return true;
  }

  // ---- receiving ----
  // msg: an Int32Array over the whole message (net.js makes it, in the message handler), or an
  // ArrayBuffer (tests). Nothing is allocated here for an Int32Array.
  function receive(msg) {
    const I = msg instanceof Int32Array ? msg : msg instanceof ArrayBuffer && (msg.byteLength & 3) === 0 ? new Int32Array(msg) : null;
    if (I === null || I.length < 2) return false;
    if (I[0] === BITS_RB) return takeInputs(I);
    if (I[0] === BITS_STATE && me === 1 && I.length === stI.length) return takeState(I);
    return false;
  }

  function takeInputs(I) {
    if (I.length < HEAD || I[1] !== s.mid) return false;
    const first = I[2], n = I[3];
    if (!(n >= 0 && n <= MAX_SEND) || I.length < HEAD + n * 2) return false;
    s.received++;
    // it starts before what this side has: the other side has not had this side's acknowledgement
    // (its message() answers with one even when there is no new tick to send)
    if (first < s.remoteN) s.ackDue = true;
    if (I[4] > s.peerAck) { s.peerAck = I[4]; s.resends = 0; }
    // (the other side's clock: from its newest message only - one may arrive after a later one)
    if (I[5] >= s.peerCur) {
      s.peerCur = I[5];
      T[1] = I[6] / 16;
      if (me === 1) s.peerSync = I[9];                  // (the host's resyncs sent)
    }
    if (me === 0 && I[9] > s.syncIn) s.syncIn = I[9];   // (the guest's resyncs applied)
    // inputs: contiguous from remoteN (older ones are known; a gap waits for a resend)
    const before = s.remoteN;
    for (let j = 0; j < n; j++) {
      const t = first + j;
      if (t < s.remoteN) continue;
      if (t > s.remoteN) { s.gaps++; break; }
      const k = (t & (IN_RING - 1)) * 2;
      remoteIn[k] = W[2] = I[HEAD + j * 2]; remoteIn[k + 1] = W[3] = I[HEAD + j * 2 + 1];
      s.remoteN = t + 1;
    }
    if (s.remoteN > before) {
      if (!s.pending || before < s.checkFrom) s.checkFrom = before;
      s.pending = true;
    }
    // the other side's checkpoint hash (the host ignores the guest's until its resync is applied:
    // by this message's own count, as one sent before the resync may arrive after a later one)
    const ht = I[7];
    if (ht > peerLast && (me === 1 || I[9] >= s.syncOut)) {
      peerLast = ht;
      const r = (ht / HASH_EVERY | 0) % H_RING;
      peerHT[r] = ht; peerHH[r] = I[8] >>> 0;
      compare(ht);
    }
    return true;
  }

  let peerLast = -1;                         // the newest checkpoint of the other side's taken

  // Guest: the host's full state at tick X (a resync, or a rebase: the floor moves to X).
  function takeState(I) {
    stI.set(I);
    if (stI[1] !== s.mid) return false;
    const X = stF[1], flags = stF[2], id = stF[3];
    s.received++;
    if (id <= s.syncIn) return false;
    s.syncIn = id;
    if ((flags & 1) !== 0) { s.floor = X; s.rebases++; }
    else s.resyncs++;
    if (s.remoteN < X) s.remoteN = X;
    // the checkpoints so far are moot: hashed again from here
    myHT.fill(-1); peerHT.fill(-1); s.lastHash = X - (X % HASH_EVERY); s.lastMyHash = -1; peerLast = -1;
    if (X > s.cur) {
      // ahead of this side (a rebase; a resync, by the input delay at most): jump there; the ticks
      // between are never played here (inputs read so far stand; up to X + D with none: still)
      for (let t = s.cur + D; t < X + D; t++) { const k = (t & (IN_RING - 1)) * 2; localIn[k] = 0; localIn[k + 1] = 0; }
      codec.restore(m, stF, 4);
      s.cur = X; s.sentEnd = X; s.floor = X;
      stTick.fill(-1);
      if (s.onJump !== null) s.onJump();
      return true;
    }
    const r = X % RING;
    for (let i = 0; i < size; i++) states[r * size + i] = stF[4 + i];
    stTick[r] = X;
    s.pending = false;
    rollbackTo(X, true);
    return true;
  }

  // ---- once a frame ----
  function update() {
    if (s.pending) {
      s.pending = false;
      // the first tick whose remote input now differs from the one used
      const end = s.cur;
      let d = -1;
      for (let t = s.checkFrom < s.floor ? s.floor : s.checkFrom; t < end; t++) {
        predictInto(t);
        const k = (t & (IN_RING - 1)) * 2;
        if (used[k] !== W[0] || used[k + 1] !== W[1]) { d = t; break; }
      }
      if (d >= 0) {
        if (end - d > ROLLBACK_MAX + 1 || !rollbackTo(d)) s.stalls++;      // (cannot: never with the stall)
      }
    }
    // checkpoints confirmed now: both inputs known up to them, and stepped
    const conf = s.cur < s.remoteN ? s.cur : s.remoteN;
    let k = s.lastHash + HASH_EVERY;
    if (s.lastHash < 0) k = HASH_EVERY * Math.ceil((s.floor + 1) / HASH_EVERY);
    while (k <= conf) {
      const h = hashAt(k);
      if (h >= 0) {
        const r = (k / HASH_EVERY | 0) % H_RING;
        myHT[r] = k; myHH[r] = h;
        s.lastMyHash = k; s.lastMyHashV = h;
        compare(k);
      }
      s.lastHash = k;
      k += HASH_EVERY;
    }
  }

  // The state hash at tick k (the live match, or saved in the ring), or -1 when not kept.
  function hashAt(k) {
    if (k === s.cur) { codec.save(m, scratch, 0); return codec.hash(scratch, 0); }
    const r = k % RING;
    if (stTick[r] !== k) return -1;
    return codec.hash(states, r * size);
  }

  // Both hashes of checkpoint k known: equal, or a desync (the host sends its state).
  function compare(k) {
    const r = (k / HASH_EVERY | 0) % H_RING;
    if (myHT[r] !== k || peerHT[r] !== k) return;
    peerHT[r] = -1;                           // (compared once)
    s.checked++;
    if (myHH[r] === peerHH[r]) return;
    s.desyncs++;
    // (the resync's number is taken now: the guest's hashes count again once it has applied it)
    if (me === 0 && s.syncIn >= s.syncOut) { s.stateDue = true; s.syncOut++; }
  }

  // ---- sending ----
  function message() {
    const end = s.cur + D;                      // this side's inputs are read up to here
    if (end <= s.sentEnd) {
      // nothing new (a stall, a pause, a replay): the last inputs again every RESEND frames while
      // the other side has not acknowledged them (a message can be lost on a direct link), or an
      // acknowledgement alone when the other side is still sending what this side has. After
      // RESEND_FAST such sends with no acknowledgement at all (the other side's page is hidden
      // and runs no frames): every RESEND_SLOW frames.
      const owed = s.peerAck < end;
      if (!owed && !s.ackDue) return null;
      if (++s.idle < (s.ackDue || s.resends < RESEND_FAST ? RESEND : RESEND_SLOW)) return null;
      s.resent++;
      if (owed && s.resends < RESEND_FAST) s.resends++;
    } else s.resends = 0;
    s.idle = 0; s.ackDue = false;
    // from the oldest the other side still needs (its ack), the newest MAX_SEND at most
    let from = s.peerAck > s.floor ? s.peerAck : s.floor;
    if (from < end - MAX_SEND) from = end - MAX_SEND;
    if (from > end) from = end;
    const n = end - from;
    outF[0] = K_RB;
    outI[1] = s.mid; outI[2] = from; outI[3] = n; outI[4] = s.remoteN; outI[5] = s.cur;
    outI[6] = Math.round(T[0] * 16);
    outI[7] = s.lastMyHash; outI[8] = s.lastMyHashV | 0;
    outI[9] = me === 0 ? s.syncOut : s.syncIn;
    for (let j = 0; j < n; j++) {
      const k = ((from + j) & (IN_RING - 1)) * 2;
      outI[HEAD + j * 2] = localIn[k]; outI[HEAD + j * 2 + 1] = localIn[k + 1];
    }
    s.sentEnd = end;
    s.sent++;
    return outViews[n];
  }

  // Host: the full state at its newest confirmed tick the guest has reached (its cur as last
  // heard: with an input delay its inputs are known past it, and a state ahead of the guest would
  // be a jump there, not a correction), when a desync was seen (or a rebase).
  function stateMessage() {
    if (me !== 0 || !s.stateDue) return null;
    s.stateDue = false;
    let X = s.cur < s.remoteN ? s.cur : s.remoteN, flags = 0;
    if (X > s.peerCur) X = s.peerCur;
    if (rebaseAt >= 0) { X = rebaseAt; flags = 1; rebaseAt = -1; }
    if (X < s.floor) X = s.floor;
    const r = X % RING;
    if (X !== s.cur && stTick[r] === X) { for (let i = 0; i < size; i++) stF[4 + i] = states[r * size + i]; }
    else {
      codec.save(m, stF, 4); X = s.cur;
      if (flags !== 0) { s.floor = X; if (s.remoteN < X) s.remoteN = X; }   // (the guest starts here)
    }
    stF[1] = X; stF[2] = flags; stF[3] = s.syncOut;
    stF32[0] = K_STATE; stI[1] = s.mid;
    if (flags === 0) s.resyncs++;
    peerHT.fill(-1); peerLast = -1;
    return stF;
  }
  let rebaseAt = -1;

  // Host (tests): the match was changed outside stepMatch: this tick is the truth from now on
  // (never rolled back past), and the guest gets it in full.
  function rebase() {
    s.floor = s.cur;
    if (s.remoteN < s.cur) s.remoteN = s.cur;
    s.pending = false;
    stTick.fill(-1);
    myHT.fill(-1); peerHT.fill(-1); s.lastHash = s.cur - (s.cur % HASH_EVERY); s.lastMyHash = -1; peerLast = -1;
    s.rebases++;
    if (me === 0) { s.stateDue = true; rebaseAt = s.cur; s.syncOut++; }
  }

  // Before play: the state codec's restore and save run n times on the match as it is (restoring
  // the state just saved changes nothing), so the engine has optimised them before the first
  // rollback (a cold restore is slower, and allocates).
  function warm(n) {
    for (let k = 0; k < n; k++) { codec.save(m, scratch, 0); codec.restore(m, scratch, 0); if (k % 8 === 0) codec.hash(scratch, 0); }
  }

  // tests: the inputs of tick t (this side's / the other's as known)
  function localInput(t) { const k = (t & (IN_RING - 1)) * 2; return [localIn[k], localIn[k + 1]]; }
  function remoteInput(t) { const k = (t & (IN_RING - 1)) * 2; return [remoteIn[k], remoteIn[k + 1]]; }

  return s;
}
