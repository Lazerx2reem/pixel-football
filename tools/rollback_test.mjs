// Online rollback (docs/specs/phase7-2-rollback.md), Node only: no browser, no server, no sockets.
//   1. the state codec (src/online/state.js): every field of the match graph saved and restored
//      (each leaf perturbed in turn), and the save / restore round trip on many seeds and every
//      mode the fingerprint covers (normal, 2P, pens, fouls, celebrations, subs, co-op, tactics,
//      fatigue, weather, the cage), into the same match and into another built alike;
//      and the hidden-class rule (a restored match keeps the maps of a twin stepped without it);
//   2. the rollback session (src/online/rollback.js): two peers through a fake link (5-150 ms,
//      jitter, frame jitter, one run with arrivals reordered) with seeded human inputs, in versus,
//      co-op, 2P, celebrations, the cage, subs and shoot-outs: identical confirmed states, equal
//      to one match fed the same inputs, rollbacks within ROLLBACK_MAX, no desync, every
//      important event presented and none twice (the event dedupe);
//   3. the stall (latency past the window), a pause on the host, desync recovery (the guest off
//      by 1e-9: the hashes differ, the host's state restores it), a rebase, the time sync;
//   4. the input delay (docs/specs/phase8-5-online-direct.md): each side's input acts `delay`
//      ticks on, on both computers; a link faster than the delay needs no rollback; the delay
//      chosen for a link; the clock easing off near the window's end;
//   5. a direct link (messages lost, repeated, out of order; one direction dead for a while):
//      every input still arrives (resent until acknowledged), no deadlock, identical states;
//   6. the cost of re-simulating ROLLBACK_MAX ticks (printed; fails over 4 ms).
//
//   node tools/rollback_test.mjs        (npm run test:rollback)

import { createMatch, stepMatch, makeInputSlot, setTactic, queueSub, stageFoul } from '../src/sim/match.js';
import { startPens } from '../src/sim/pens.js';
import { ST, EV } from '../src/sim/defs.js';
import { DT } from '../src/config.js';
import { AI } from '../src/config.js';
import { conditions } from '../src/weather.js';
import { tacticProfiles } from '../src/career/model.js';
import * as Teams from '../src/teams/teams.js';
import { createStateCodec } from '../src/online/state.js';
import { MODES, makePad, padTick, optsFor, extras, rnd32 } from './rollback_modes.mjs';
import { createSession, createEventDedupe, eventWho, clockRate, leadRate, inputDelayFor, DEDUPE_FAR, wordA, wordB, applyInput, CMD_SKIP, ROLLBACK_MAX, DEDUPE_TICKS,
  MAX_SEND, BITS_RB, DELAY_MIN, DELAY_MAX, DELAY_RTT, DELAY_RTT2, SLOW_FROM, RESEND, RESEND_FAST, RESEND_SLOW, DELAY_LIMIT, HASH_EVERY } from '../src/online/rollback.js';

let failed = 0, passed = 0;
function check(name, ok, detail) {
  if (ok) passed++; else failed++;
  console.log(`${ok ? 'PASS' : 'FAIL'}  ${name}${detail ? '  — ' + detail : ''}`);
}

// ---- 1a. coverage: every leaf of the graph is saved and restored ---------------------------------
// The walk visits the match's objects (not the input slots, the profiles, the options' constant
// parts or m.ev); for each number, boolean or reference it perturbs the value, checks the saved
// state changes, restores the unperturbed save and checks the value is back.
const CONST = new Set([
  'm.mode', 'm.difficulty', 'm.pens', 'm.feel', 'm.cage', 'm.stamina', 'm.drill', 'm.info', 'm.ev', 'm.cele.on',
  'p.team', 'p.role', 'p.idx', 'p.gi', 't.idx', 't.ctrl', 't.skill', 't.players', 'h.ctrl',
  'tac.sets', 'b.n', 'b.spd', 'b.aim', 'b.pow', 'b.pas', 'b.tak', 'b.sheet', 'b.pos', 'b.name', 'b.label', 'b.calls',
  'm.pname', 'm.teams', 'm.players',
]);
function coverage(m, codec) {
  const F0 = new Float64Array(codec.size), F1 = new Float64Array(codec.size);
  codec.save(m, F0, 0);
  const players = m.players, ents = new Set([...players, ...m.teams, m.teams[0].h2, m.teams[1].h2]);
  const slots = [m.teams[0].ctrl, m.teams[0].h2.ctrl, m.teams[1].ctrl, m.teams[1].h2.ctrl].filter((s) => s !== null);
  for (const s of slots) ents.add(s);
  const misses = [];
  let leaves = 0;
  function leaf(obj, key, label) {
    const v = obj[key];
    if (obj === m && v === null && (key === 'pk' || key === 'fouls' || key === 'fk' || key === 'tactics' || key === 'bench')) return true;   // (the shape)
    let alt;
    if (typeof v === 'number') alt = v + 1.5;
    else if (typeof v === 'boolean') alt = !v;
    else if (v === null || ents.has(v)) {
      if (v === null || players.includes(v)) alt = v === players[3] ? players[7] : players[3];
      else if (m.teams.includes(v)) alt = v === m.teams[0] ? m.teams[1] : m.teams[0];
      else if (slots.includes(v)) alt = v === slots[0] ? (slots.length > 1 ? slots[1] : null) : slots[0];
      else alt = null;
    } else return false;
    leaves++;
    obj[key] = alt;
    try { codec.save(m, F1, 0); } catch (e) { misses.push(`save threw (${e.message}): ${label}`); obj[key] = v; return true; }
    let same = true;
    for (let i = 0; i < F0.length; i++) if (!Object.is(F0[i], F1[i])) { same = false; break; }
    if (same) misses.push('not saved: ' + label);
    codec.restore(m, F0, 0);
    if (!Object.is(obj[key], v)) { misses.push('not restored: ' + label); obj[key] = v; }
    return true;
  }
  function walk(o, path, kind) {
    if (ArrayBuffer.isView(o) || Array.isArray(o)) {
      for (let i = 0; i < o.length; i++) {
        if (o[i] !== null && typeof o[i] === 'object' && !ents.has(o[i])) walk(o[i], `${path}[${i}]`, kind);
        else leaf(o, i, `${path}[${i}]`);
      }
      return;
    }
    for (const k of Object.keys(o)) {
      const d = Object.getOwnPropertyDescriptor(o, k);
      if (d.get || d.set) continue;
      if (CONST.has(`${kind}.${k}`)) continue;
      const v = o[k], label = `${path}.${k}`;
      if (v !== null && typeof v === 'object' && !ents.has(v)) {
        const sub = k === 'pk' ? 'pk' : k === 'tactics' ? 'tac' : k === 'bench' ? 'b' : k === 'h2' ? 'h' : kind + '.' + k;
        if (CONST.has(sub)) continue;
        walk(v, label, sub === kind + '.' + k ? kind + '.' + k : sub);
      } else if (!leaf(o, k, label) && typeof v !== 'string' && typeof v !== 'function' && v !== undefined) misses.push('unknown leaf: ' + label);
    }
  }
  walk(m, 'm', 'm');
  for (let t = 0; t < 2; t++) {
    const tm = m.teams[t];
    for (const k of Object.keys(tm)) {
      const d = Object.getOwnPropertyDescriptor(tm, k);
      if (d.get || d.set || CONST.has('t.' + k)) continue;
      const v = tm[k];
      if (k === 'h2') { for (const k2 of Object.keys(v)) { if (CONST.has('h.' + k2)) continue; const w = v[k2]; if (w !== null && typeof w === 'object' && !ents.has(w)) walk(w, `t${t}.h2.${k2}`, 'h.' + k2); else leaf(v, k2, `t${t}.h2.${k2}`); } continue; }
      if (v !== null && typeof v === 'object' && !ents.has(v)) walk(v, `t${t}.${k}`, 't.' + k);
      else leaf(tm, k, `t${t}.${k}`);
    }
  }
  for (const p of players) {
    for (const k of Object.keys(p)) {
      if (CONST.has('p.' + k)) continue;
      const v = p[k];
      if (v !== null && typeof v === 'object' && !ents.has(v)) walk(v, `p${p.gi}.${k}`, 'p.' + k);
      else leaf(p, k, `p${p.gi}.${k}`);
    }
  }
  return { misses, leaves };
}

{
  for (const mode of ['subs', 'coop', 'online', 'pens', 'tactics']) {
    const s0 = makeInputSlot(), s1 = makeInputSlot(), p0 = makePad(5), p1 = makePad(6);
    const m = createMatch(optsFor(mode, 77, s0, s1));
    const codec = createStateCodec(m);
    for (let k = 0; k < 900 && m.state !== ST.FULLTIME; k++) { padTick(p0, s0); padTick(p1, s1); extras(mode, m, k); stepMatch(m); }
    if (mode === 'pens' && m.pk.taker === null) startPens(m);
    const r = coverage(m, codec);
    check(`codec coverage (${mode}): each of ${r.leaves} leaves of the match graph is saved and restored (state ${codec.size} doubles)`,
      r.misses.length === 0 && r.leaves > 900, r.misses.slice(0, 8).join(', '));
  }
}

// ---- 1b. round trips -------------------------------------------------------------------------------------
// Save at tick t, step N with recorded inputs (hashing every tick), restore, step the same N
// again: the same hashes; and restored into another match built alike (its own slots): the same.
function hashNow(codec, m, F) { codec.save(m, F, 0); return codec.hash(F, 0); }
// at: optional, where to save instead of a tick from the seed (the first tick at which at(m) holds)
function roundTrip(mode, seed, at) {
  const s0 = makeInputSlot(), s1 = makeInputSlot(), p0 = makePad(seed * 3 + 1), p1 = makePad(seed * 7 + 2);
  const m = createMatch(optsFor(mode, seed, s0, s1));
  const codec = createStateCodec(m), F = new Float64Array(codec.size), S = new Float64Array(codec.size);
  const t = at ? 20000 : 60 + (seed * 131) % 1500, N = 240;
  let k = 0;
  for (; k < t && m.state !== ST.FULLTIME && !(at && at(m)); k++) { padTick(p0, s0); padTick(p1, s1); extras(mode, m, k); stepMatch(m); }
  const found = !at || at(m);
  codec.save(m, S, 0);
  const rec = [];
  const hA = [];
  for (let j = 0; j < N; j++) {
    padTick(p0, s0); padTick(p1, s1);
    rec.push([s0.mx, s0.my, s0.pass, s0.shoot, s0.sprint, s0.skill, s0.passPressed, s0.shootPressed, s0.sprintPressed, s0.skillPressed,
      s1.mx, s1.my, s1.pass, s1.shoot, s1.sprint, s1.skill, s1.passPressed, s1.shootPressed, s1.sprintPressed, s1.skillPressed]);
    extras(mode, m, k + j); stepMatch(m); hA.push(hashNow(codec, m, F));
  }
  const replay = (mm, a, b) => {
    const hs = [];
    for (let j = 0; j < N; j++) {
      const r = rec[j];
      a.mx = r[0]; a.my = r[1]; a.pass = r[2]; a.shoot = r[3]; a.sprint = r[4]; a.skill = r[5];
      a.passPressed = r[6]; a.shootPressed = r[7]; a.sprintPressed = r[8]; a.skillPressed = r[9];
      b.mx = r[10]; b.my = r[11]; b.pass = r[12]; b.shoot = r[13]; b.sprint = r[14]; b.skill = r[15];
      b.passPressed = r[16]; b.shootPressed = r[17]; b.sprintPressed = r[18]; b.skillPressed = r[19];
      extras(mode, mm, k + j); stepMatch(mm); hs.push(hashNow(codec, mm, F));
    }
    return hs;
  };
  codec.restore(m, S, 0);
  const hB = replay(m, s0, s1);
  const q0 = makeInputSlot(), q1 = makeInputSlot();
  const m2 = createMatch(optsFor(mode, seed, q0, q1));
  codec.restore(m2, S, 0);
  const hC = replay(m2, q0, q1);
  let bad = -1;
  for (let j = 0; j < N; j++) if (hA[j] !== hB[j] || hA[j] !== hC[j]) { bad = j; break; }
  const names = m.pname === null || m.pname.join() === m2.pname.join();     // (subs: the names follow who is on)
  return { ok: bad < 0 && names && found, bad, t: k, state: m.state, found };
}
{
  for (const mode of MODES) {
    let ok = 0, fails = [];
    const n = mode === 'normal' || mode === 'online' ? 12 : 6;
    for (let s = 1; s <= n; s++) { const r = roundTrip(mode, s * 101 + mode.length); if (r.ok) ok++; else fails.push(`seed ${s}: tick ${r.t}+${r.bad}`); }
    check(`round trip (${mode}): save, step 240, restore, step the same 240 - identical hashes every tick, also restored into another match built alike (${n} seeds)`,
      ok === n, fails.slice(0, 3).join(', '));
  }
  // free kicks (src/sim/freekick.js, m.fk): saved in the call, in the set-up and once takeable,
  // and the 240 ticks after cross the rest of the kick (the taker's touch, fk.last)
  const FK = [['the call', (m) => m.fk.phase === 0 && m.state === ST.DEAD && m.restart.kind === 1],
    ['the set-up', (m) => m.fk.phase === 1], ['takeable', (m) => m.fk.phase === 2],
    ['just taken', (m) => m.fk.last !== null && m.state === ST.PLAY]];
  for (const mode of ['fouls', 'coop', 'subs']) {
    let ok = 0, n = 0;
    const fails = [];
    for (const [name, at] of FK) {
      for (let s = 1; s <= 3; s++) {
        n++;
        const r = roundTrip(mode, s * 53 + name.length, at);
        if (r.ok) ok++; else fails.push(`${name} seed ${s}: ${r.found ? `tick ${r.t}+${r.bad}` : 'no free kick'}`);
      }
    }
    check(`round trip (${mode}) through free kicks: saved in the call, the set-up, once takeable and just after the kick - identical hashes for 240 ticks, also in another match (${n} runs)`,
      ok === n, fails.slice(0, 3).join(', '));
  }
}

// ---- 1c. the hidden-class rule: a restore keeps every object's shape ----------------------------
// A restored match and its twin stepped without the codec have the same maps (an integer field
// restored as a double would generalise its map: npm run test:rollback runs Node with
// --allow-natives-syntax for this; without it the check is skipped).
{
  let same = null;
  try { same = new Function('a', 'b', 'return %HaveSameMap(a, b)'); } catch (e) { same = null; }
  if (same === null) console.log('SKIP  hidden classes (run with --allow-natives-syntax: npm run test:rollback)');
  else {
    const mk = (s0, s1) => createMatch(optsFor('subs', 5, s0, s1));
    const a = mk(makeInputSlot(), makeInputSlot()), b = mk(makeInputSlot(), makeInputSlot()), twin = mk(makeInputSlot(), makeInputSlot());
    for (let i = 0; i < 2400; i++) { extras('subs', a, i); extras('subs', twin, i); stepMatch(a); stepMatch(twin); }
    const c = createStateCodec(a), F = new Float64Array(c.size);
    for (let k = 0; k < 300; k++) { c.save(a, F, 0); c.restore(b, F, 0); stepMatch(b); stepMatch(a); stepMatch(twin); }
    const objs = (m) => [m, m.ball, m.restart, m.glog, m.cele, m.rng, m.pk, m.teams[0].h2, m.teams[1].h2, m.teams[0].giveGo, m.teams[0].perc,
      ...m.players, ...m.players.map((p) => p.cmd), ...m.players.map((p) => p.ai), m.score, m.shots, m.saves, m.pensScore, m.pk.taken];
    const A = objs(b), T = objs(twin);
    const bad = [];
    for (let i = 0; i < A.length; i++) if (!same(A[i], T[i])) bad.push(i);
    check(`hidden classes: ${A.length} objects of a match restored 300 times have the maps of a twin stepped without the codec`, bad.length === 0, bad.join(','));
  }
}

// ---- 2. two peers through a fake link ----------------------------------------------------------------
// Each peer runs frames on a simulated clock (60 a second, a little jitter): the messages that
// have arrived, s.update(), its tick clock (slowed by clockRate while ahead), s.step with its
// own seeded human inputs (pass, shoot, tackle, sprint, skill presses; either side's OK at half
// time), then its message. The link delays each message by a latency plus jitter, in order per
// direction as a WebSocket keeps it (opts.reorder: out of order too). A direct link's faults, for
// the input messages only (the full state goes by the reliable channel): opts.loss, the share
// lost; opts.dup, the share delivered twice; opts.dead [[from, t0, t1], ...], a direction (-1:
// both) losing everything between two times. At END both stop and exchange until every input is known; then
// the two matches must be identical, and identical to one match fed the same inputs on the same
// ticks (each side's `delay` ticks after it was read: opts.delay).
const END = 6600;
function makeLink(o, rand) {
  const q = [[], []], last = [0, 0];
  const isInput = (buf) => new Int32Array(buf, 0, 1)[0] === BITS_RB;
  return {
    sent: [0, 0], lost: [0, 0],
    send(from, buf, now) {
      this.sent[from]++;
      if (isInput(buf)) {
        const dead = o.dead && o.dead.some((d) => (d[0] === from || d[0] < 0) && now >= d[1] && now < d[2]);
        if (dead || (o.loss > 0 && rand() < o.loss)) { this.lost[from]++; return; }
        if (o.dup > 0 && rand() < o.dup) q[from].push({ at: now + o.lat + rand() * o.jit * 2, buf });
      }
      let at = now + o.lat + rand() * o.jit;
      if (!o.reorder && at < last[from]) at = last[from];
      last[from] = at;
      q[from].push({ at, buf });
    },
    take(to, now, out) {
      const src = q[1 - to];
      src.sort((a, b) => a.at - b.at);
      while (src.length && src[0].at <= now) out.push(src.shift().buf);
    },
    idle() { return q[0].length === 0 && q[1].length === 0; },
  };
}
function makePeer(me, mode, seed, delay) {
  const s0 = makeInputSlot(), s1 = makeInputSlot();
  const m = createMatch(optsFor(mode, seed, s0, s1));
  const ses = createSession({ m, me, slots: [s0, s1], mid: 7, delay });
  const P = { me, m, ses, pad: makePad(seed * 13 + me * 7 + 1), src: makeInputSlot(), acc: 0, rec: [], events: [], dd: createEventDedupe(),
    stallFrames: 0, slowFrames: 0, lateStalls: 0, settle: 1e9, frames: 0, held: false, inbox: [], perturbAt: -1, rate: 0, aheadSum: 0, aheadN: 0, maxUnacked: 0, jumps: 0 };
  ses.onJump = () => { P.jumps++; };
  ses.onTick = (mm) => {
    if (mm.tick === P.perturbAt) mm.players[3].x += 1e-9;      // (desync test: this engine differs here)
    for (let i = 0; i < mm.ev.n; i++) {
      const type = mm.ev.type[i], who = eventWho(mm, type, mm.ev.a[i]);
      if (!P.dd.seen(mm.tick, type, who)) P.events.push([mm.tick, type, who]);
    }
  };
  return P;
}
const copyOf = (v) => v.buffer.slice(v.byteOffset, v.byteOffset + v.byteLength);
function peerFrame(P, dt, now, link, stopAt) {
  P.frames++;
  P.inbox.length = 0;
  link.take(P.me, now, P.inbox);
  for (const b of P.inbox) P.ses.receive(b);
  P.ses.update();
  if (now > P.settle) { P.aheadSum += P.ses.ahead; P.aheadN++; }
  if (!P.held) {
    // the tick clock as src/main.js rbFrame runs it: slower while ahead of the other side (the
    // time sync), and easing off near the window's end
    const lead = leadRate(P.ses.cur - P.ses.remoteN);
    const r = clockRate(P.ses.ahead) * lead;
    if (lead < 1) P.slowFrames++;
    P.rate += r;
    P.acc += dt * r;
    let steps = 0, stalled = false;
    while (P.acc >= DT && steps < 5) {
      if (P.ses.cur >= stopAt) { P.acc = 0; break; }
      if (!P.ses.canStep()) { stalled = true; break; }
      const un = P.ses.cur + P.ses.delay - P.ses.peerAck;
      if (un > P.maxUnacked) P.maxUnacked = un;
      padTick(P.pad, P.src);
      if (P.m.state === ST.HALFTIME && P.m.stateT > 1 && (P.pad.s & 0x1f00) === 0x100) P.ses.cmd = CMD_SKIP;
      P.rec.push(wordA(P.src), wordB(P.src, P.ses.cmd));
      P.ses.step(P.src);
      P.acc -= DT; steps++;
    }
    if (stalled) { P.stallFrames++; if (now > P.settle) P.lateStalls++; if (P.acc > DT) P.acc = DT; }
    if (P.acc > DT) P.acc = DT;
  }
  const v = P.ses.message();
  if (v !== null) link.send(P.me, copyOf(v), now);
  const sm = P.ses.stateMessage();
  if (sm !== null) link.send(P.me, copyOf(sm), now);
}
// The reference: one match fed both recorded inputs on the same ticks (each `delay` ticks after
// it was read; the ticks before the first: still).
function reference(mode, seed, H0, G0, n, delay) {
  const s0 = makeInputSlot(), s1 = makeInputSlot();
  const m = createMatch(optsFor(mode, seed, s0, s1));
  const events = [];
  const d = delay | 0, H = new Int32Array(n * 2), G = new Int32Array(n * 2);
  for (let t = d; t < n; t++) { H[t * 2] = H0[(t - d) * 2]; H[t * 2 + 1] = H0[(t - d) * 2 + 1]; G[t * 2] = G0[(t - d) * 2]; G[t * 2 + 1] = G0[(t - d) * 2 + 1]; }
  for (let t = 0; t < n; t++) {
    applyInput(s0, H, t * 2); applyInput(s1, G, t * 2);
    if (((H[t * 2 + 1] | G[t * 2 + 1]) & CMD_SKIP) !== 0 && m.state === ST.HALFTIME) m.skip = true;
    stepMatch(m);
    for (let i = 0; i < m.ev.n; i++) events.push([m.tick, m.ev.type[i], eventWho(m, m.ev.type[i], m.ev.a[i])]);
  }
  return { m, events };
}
const IMPORTANT = [EV.GOAL, EV.WHISTLE, EV.HALF, EV.FULL, EV.SAVE, EV.POST, EV.FOUL, EV.PEN, EV.OUT];
function eventCheck(refEv, presented) {
  let missing = 0, missingAll = 0, extra = 0, twice = 0;
  const at = (t, type) => presented.some((e) => e[1] === type && Math.abs(e[0] - t) <= DEDUPE_TICKS);
  for (const [t, type, who] of refEv) {
    // (a burst - the same type by the same actor within DEDUPE_FAR, e.g. post then bar - is one
    // event to the dedupe by design: covered when another event of the burst was presented)
    const n = at(t, type) || who >= 0 && refEv.some((e) => e[1] === type && e[2] === who && e[0] !== t && Math.abs(e[0] - t) <= DEDUPE_FAR && at(e[0], type)) ? 1 : 0;
    if (n === 0) { missingAll++; if (IMPORTANT.includes(type)) missing++; if (process.env.RBDEBUG) console.log("missing", type, t); }
  }
  for (const [t, type] of presented) {
    const near = refEv.filter((e) => e[1] === type && Math.abs(e[0] - t) <= 2 * DEDUPE_TICKS + 2);
    if (near.length === 0) extra++;
  }
  // one event played twice: two presented events of the same type and actor near one reference
  // event that is alone of its kind there
  for (const [t, type, who] of refEv) {
    if (who < 0) continue;
    const near = (list, w) => list.filter((e) => e[1] === type && e[2] === who && Math.abs(e[0] - t) <= w).length;
    if (near(presented, DEDUPE_FAR) > 1 && near(refEv, 2 * DEDUPE_FAR) === 1) twice++;
  }
  return { missing, missingAll, extra, twice };
}
function linkRun(mode, seed, o) {
  let r = 1 + seed;
  const rand = () => { r = rnd32(r); return (r >>> 8) / 16777216; };
  const link = makeLink(o, rand);
  const H = makePeer(0, mode, seed, o.delay), G = makePeer(1, mode, seed, o.delay);
  if (o.perturb) G.perturbAt = o.perturb;
  if (o.settle) { H.settle = o.settle; G.settle = o.settle; }
  let now = 0, tH = 0, tG = (o.gStart || 0) + 0.004 + rand() * 0.01;
  const stopAt = o.end || END;
  let guard = 0;
  const holdFrom = o.hold ? o.hold[0] : -1, holdTo = o.hold ? o.hold[1] : -1;
  const gHoldFrom = o.gHold ? o.gHold[0] : -1, gHoldTo = o.gHold ? o.gHold[1] : -1;
  while (guard++ < 4e6) {
    now += 0.001;
    if (o.edit && !o.edit.done && now >= o.edit.at) { o.edit.fn(H.m); H.ses.rebase(); o.edit.done = true; }
    if (now >= tH) { H.held = now >= holdFrom && now < holdTo; peerFrame(H, 1 / 60, now, link, stopAt); tH += 1 / 60 + (rand() - 0.5) * o.fjit; }
    if (now >= tG) { G.held = now >= gHoldFrom && now < gHoldTo; peerFrame(G, 1 / 60, now, link, stopAt); tG += 1 / 60 + (rand() - 0.5) * o.fjit; }
    if (H.ses.cur >= stopAt && G.ses.cur >= stopAt && H.ses.remoteN >= stopAt && G.ses.remoteN >= stopAt && !H.ses.pending && !G.ses.pending &&
      !H.ses.stateDue && link.idle()) break;
  }
  const c = H.ses.codec, F = new Float64Array(c.size);
  c.save(H.m, F, 0); const hh = c.hash(F, 0);
  c.save(G.m, F, 0); const hg = c.hash(F, 0);
  const ref = reference(mode, seed, Int32Array.from(H.rec), Int32Array.from(G.rec), stopAt, o.delay);
  c.save(ref.m, F, 0); const hr = c.hash(F, 0);
  return { H, G, hh, hg, hr, ref, link, secs: now };
}
const rbSum = (r) => `rollbacks ${r.H.ses.rollbacks}/${r.G.ses.rollbacks} (max ${r.H.ses.maxRollback}/${r.G.ses.maxRollback}), stalls ${r.H.stallFrames}/${r.G.stallFrames} frames, ` +
  `slowed ${r.H.slowFrames}/${r.G.slowFrames}, msgs ${r.link.sent[0]}/${r.link.sent[1]}${r.link.lost[0] + r.link.lost[1] > 0 ? ` (lost ${r.link.lost[0]}/${r.link.lost[1]}, resent ${r.H.ses.resent}/${r.G.ses.resent})` : ''} ` +
  `in ${f1(r.secs)} s, checkpoints compared ${r.H.ses.checked}/${r.G.ses.checked}, desyncs ${r.H.ses.desyncs}/${r.G.ses.desyncs}`;
function f1(v) { return (Math.round(v * 10) / 10).toFixed(1); }
{
  const LINKS = [
    { name: 'LAN 5 ms', lat: 0.005, jit: 0.004, fjit: 0.002 },
    { name: 'cloud 40 ms + 25 jitter', lat: 0.04, jit: 0.025, fjit: 0.004 },
    { name: 'far 90 ms + 60 jitter', lat: 0.09, jit: 0.06, fjit: 0.004 },
    { name: '150 ms, reordered', lat: 0.15, jit: 0.05, fjit: 0.004, reorder: true },
  ];
  const runs = [['online', 11, 0], ['coop', 23, 1], ['online', 37, 2], ['2p', 41, 3], ['celebrate', 53, 1], ['cage', 61, 2], ['subs', 71, 0], ['pens', 83, 3]];
  for (const [mode, seed, li] of runs) {
    const L = LINKS[li];
    const r = linkRun(mode, seed, L);
    const eH = eventCheck(r.ref.events, r.H.events), eG = eventCheck(r.ref.events, r.G.events);
    const sameRef = r.hh === r.hr && r.hg === r.hr;
    const sc = `${r.ref.m.score[0]}-${r.ref.m.score[1]}`, same = r.H.m.score.join() === r.G.m.score.join() && r.H.m.score.join() === r.ref.m.score.join() &&
      r.H.m.glog.n === r.ref.m.glog.n && r.H.m.pensScore.join() === r.ref.m.pensScore.join();
    const okMax = r.H.ses.maxRollback <= ROLLBACK_MAX && r.G.ses.maxRollback <= ROLLBACK_MAX;
    check(`two peers, ${mode}, ${L.name}: identical confirmed states at tick ${END} on both and equal to one match fed the same inputs (score ${sc}, ` +
      `state ${r.ref.m.state}); every rollback within ROLLBACK_MAX ${ROLLBACK_MAX}; no desync`,
      sameRef && same && okMax && r.H.ses.desyncs === 0 && r.G.ses.desyncs === 0 && r.H.ses.rollbacks + r.G.ses.rollbacks > 0 && r.H.ses.checked > 100 && r.G.ses.checked > 100, rbSum(r));
    check(`  ...${mode}: every goal, whistle, save, post, foul, out and shoot-out kick of the reference is presented on both (by the dedupe's +-${DEDUPE_TICKS} ticks), none twice`,
      eH.missing === 0 && eG.missing === 0 && eH.twice === 0 && eG.twice === 0,
      `missing ${eH.missing}/${eG.missing} (any type ${eH.missingAll}/${eG.missingAll}), predicted-only ${eH.extra}/${eG.extra}, twice ${eH.twice}/${eG.twice}, ` +
      `re-simulated and not replayed ${r.H.dd.skipped}/${r.G.dd.skipped} of ${r.ref.events.length}`);
  }
}

// ---- 3. the stall, a pause, desync recovery, a rebase ------------------------------------------------
{
  // one-way 350 ms: more than the window (267 ms): each side waits for the other's inputs - the
  // clock eased off near the window's end (slow motion), a stall only at the end itself
  const r = linkRun('online', 97, { lat: 0.35, jit: 0.03, fjit: 0.004, end: 2400 });
  const rate = 2400 / r.secs / 60;
  check(`stall: 350 ms one way (beyond the ${ROLLBACK_MAX}-tick window): both wait for the other's inputs (the match runs at ${Math.round(rate * 100)}% speed), ` +
    'never predict past the window, and end identical (to each other and the reference)',
    r.hh === r.hg && r.hh === r.hr && r.H.slowFrames > 1000 && r.G.slowFrames > 1000 && r.H.ses.maxRollback <= ROLLBACK_MAX && r.G.ses.maxRollback <= ROLLBACK_MAX && rate < 0.85,
    `most unacknowledged ${r.H.maxUnacked}/${r.G.maxUnacked}; ` + rbSum(r));
}
{
  // the host holds 3 s (its pause, its goal replay): the guest predicts ROLLBACK_MAX ticks, then waits
  const r = linkRun('online', 101, { lat: 0.04, jit: 0.02, fjit: 0.004, end: 3000, hold: [20, 23] });
  check('a pause on the host (3 s without stepping): the guest stops within the window and both end identical',
    r.hh === r.hg && r.hh === r.hr && r.G.stallFrames > 150 && r.G.ses.maxRollback <= ROLLBACK_MAX, rbSum(r));
}
{
  // the guest's engine differs by 1e-9 at one tick (as a float difference between browsers would)
  const r = linkRun('online', 103, { lat: 0.04, jit: 0.02, fjit: 0.004, end: 3000, perturb: 1500 });
  check('desync recovery: the guest\'s state off by 1e-9 at tick 1500 is seen at the next checkpoint (hashes differ), the host sends its state, ' +
    'the guest restores it and re-simulates: both end identical (and equal to the reference)',
    r.hh === r.hg && r.hh === r.hr && r.H.ses.desyncs >= 1 && r.G.ses.resyncs >= 1 && r.H.ses.resyncs >= 1 && r.G.jumps === 0,
    `desyncs ${r.H.ses.desyncs}/${r.G.ses.desyncs}, resyncs sent ${r.H.ses.resyncs}, applied ${r.G.ses.resyncs}, jumps ${r.G.jumps}; ` + rbSum(r));
}
{
  // the host changes its match outside stepMatch (a test hook): the truth from that tick on
  const edit = { at: 15, fn: (m) => { const b = m.ball; b.owner = null; b.x = b.px = 300; b.y = b.py = 150; b.vx = 120; b.vy = -40; b.z = 0; b.vz = 0; } };
  const r = linkRun('online', 107, { lat: 0.04, jit: 0.02, fjit: 0.004, end: 2400, edit });
  check('a rebase (the host\'s match changed outside stepMatch): the guest takes the host\'s state at that tick and both end identical',
    r.hh === r.hg && r.G.ses.rebases === 1 && r.H.ses.desyncs === 0 && r.G.ses.desyncs === 0, `rebases ${r.G.ses.rebases}; ` + rbSum(r));
}

{
  // the time sync: the guest starts 0.3 s (18 ticks) after the host; the host, ahead, runs its
  // clock a few percent slow until the two are level (no visible jump: never faster than 1x)
  const r = linkRun('online', 109, { lat: 0.03, jit: 0.015, fjit: 0.004, end: 3600, gStart: 0.3, settle: 40 });
  // (ahead: its mean over the last 20 s - one reading swings a tick or so with the link's jitter)
  const aH = r.H.aheadSum / r.H.aheadN, aG = r.G.aheadSum / r.G.aheadN;
  check(`time sync: the guest 0.3 s late; the host slows (mean clock rate ${(r.H.rate / r.H.frames).toFixed(3)}) until level: ` +
    `no stall after 40 s, ahead over the last 20 s ${aH.toFixed(2)} / ${aG.toFixed(2)} ticks`,
    r.hh === r.hg && r.H.lateStalls === 0 && r.G.lateStalls === 0 && Math.abs(aH) < 1 && Math.abs(aG) < 1 && r.H.slowFrames + r.H.stallFrames > 0 && r.H.rate / r.H.frames < 0.999,
    `stalls ${r.H.stallFrames}/${r.G.stallFrames} (after 40 s ${r.H.lateStalls}/${r.G.lateStalls}); ` + rbSum(r));
}

// ---- 4. the input delay ---------------------------------------------------------------------------------------
{
  // each side's input acts `delay` ticks after it was read, on both computers: the two end
  // identical and equal to one match fed the same inputs `delay` ticks late
  const runs = [['online', 113, 2, { name: 'cloud 40 ms + 25 jitter', lat: 0.04, jit: 0.025, fjit: 0.004 }],
    ['coop', 127, 3, { name: 'far 90 ms + 60 jitter', lat: 0.09, jit: 0.06, fjit: 0.004 }],
    ['pens', 131, 4, { name: '150 ms, reordered', lat: 0.15, jit: 0.05, fjit: 0.004, reorder: true }],
    ['fouls', 137, 2, { name: 'LAN 5 ms', lat: 0.005, jit: 0.004, fjit: 0.002 }]];
  for (const [mode, seed, delay, L] of runs) {
    const r = linkRun(mode, seed, Object.assign({ delay }, L));
    const eH = eventCheck(r.ref.events, r.H.events), eG = eventCheck(r.ref.events, r.G.events);
    check(`input delay ${delay} (${mode}, ${L.name}): identical confirmed states on both, equal to one match fed each side's inputs ${delay} ticks after they were read; ` +
      'no desync; every important event presented once',
      r.hh === r.hg && r.hh === r.hr && r.H.ses.desyncs === 0 && r.G.ses.desyncs === 0 && r.H.ses.checked > 100 && r.H.ses.maxRollback <= ROLLBACK_MAX && r.G.ses.maxRollback <= ROLLBACK_MAX &&
      eH.missing === 0 && eG.missing === 0 && eH.twice === 0 && eG.twice === 0, rbSum(r));
  }
}
{
  // a link faster than the delay: the other side's input is there before its tick, so next to
  // nothing is predicted or corrected (the same link without the delay rolls back all match long;
  // a frame that runs late can still cost one)
  const L = { lat: 0.005, jit: 0.004, fjit: 0.002, end: 3600 };
  const r0 = linkRun('online', 139, Object.assign({ delay: 0 }, L)), r2 = linkRun('online', 139, Object.assign({ delay: 2 }, L));
  const L3 = { lat: 0.012, jit: 0.006, fjit: 0.002, end: 3600 };
  const r3 = linkRun('online', 149, Object.assign({ delay: 3 }, L3));
  const few = (r) => r.H.ses.rollbacks <= 3 && r.G.ses.rollbacks <= 3 && r.H.ses.maxRollback <= 2 && r.G.ses.maxRollback <= 2;
  check('a link faster than the delay needs next to no rollback in a minute: 5 ms with delay 2, 15 ms with delay 3 (3 at most, 2 ticks deep; delay 0 on the first: over 100 a side)',
    r2.hh === r2.hg && r2.hh === r2.hr && few(r2) && r3.hh === r3.hg && r3.hh === r3.hr && few(r3) && r0.H.ses.rollbacks > 100 && r0.G.ses.rollbacks > 100,
    `rollbacks: delay 0 ${r0.H.ses.rollbacks}/${r0.G.ses.rollbacks}, delay 2 ${r2.H.ses.rollbacks}/${r2.G.ses.rollbacks}, 15 ms delay 3 ${r3.H.ses.rollbacks}/${r3.G.ses.rollbacks}`);
}
{
  // desync recovery and a rebase with a delay (the guest's own inputs read ahead stand through both)
  const r = linkRun('online', 151, { lat: 0.04, jit: 0.02, fjit: 0.004, end: 3000, perturb: 1500, delay: 3 });
  check('input delay 3, desync recovery: the guest off by 1e-9 at tick 1500 takes the host\'s state and both end identical (and equal to the reference)',
    r.hh === r.hg && r.hh === r.hr && r.H.ses.desyncs >= 1 && r.G.ses.resyncs >= 1 && r.G.jumps === 0, `desyncs ${r.H.ses.desyncs}/${r.G.ses.desyncs}, resyncs applied ${r.G.ses.resyncs}, jumps ${r.G.jumps}; ` + rbSum(r));
  const edit = { at: 15, fn: (m) => { const b = m.ball; b.owner = null; b.x = b.px = 300; b.y = b.py = 150; b.vx = 120; b.vy = -40; b.z = 0; b.vz = 0; } };
  const q = linkRun('online', 157, { lat: 0.04, jit: 0.02, fjit: 0.004, end: 2400, edit, delay: 2 });
  check('input delay 2, a rebase: the guest takes the host\'s state at that tick and both end identical',
    q.hh === q.hg && q.G.ses.rebases === 1 && q.H.ses.desyncs === 0 && q.G.ses.desyncs === 0, `rebases ${q.G.ses.rebases}; ` + rbSum(q));
  // a rebase far ahead of the guest (it jumps): the host 1.5 s ahead when its match is edited
  const edit2 = { at: 12, fn: edit.fn };
  const j = linkRun('online', 163, { lat: 0.03, jit: 0.01, fjit: 0.004, end: 2400, edit: edit2, delay: 2, gHold: [10.4, 12.2] });
  check('input delay 2, a rebase ahead of the guest (held 1.8 s): it jumps to the host\'s tick and both end identical',
    j.hh === j.hg && j.G.ses.rebases === 1 && j.G.jumps === 1 && j.H.ses.desyncs === 0 && j.G.ses.desyncs === 0, `rebases ${j.G.ses.rebases}, jumps ${j.G.jumps}; ` + rbSum(j));
  // a desync on a link faster than the delay: the host knows the guest's inputs past the guest's
  // own tick, and still sends its state at a tick the guest has reached - a correction (a
  // rollback), never a jump (which would cut a replay short and snap the camera)
  for (const [seed, lat, delay] of [[211, 0.002, 4], [223, 0.006, 3], [227, 0.001, 2]]) {
    const f = linkRun('online', seed, { lat, jit: 0.001, fjit: 0.002, end: 2400, perturb: 900, delay });
    check(`a desync on a ${lat * 1000} ms link with delay ${delay} (the guest's inputs reach the host before their tick): the host's state is for a tick the guest has reached - no jump - and both end identical`,
      f.hh === f.hg && f.hh === f.hr && f.H.ses.desyncs >= 1 && f.G.ses.resyncs >= 1 && f.G.jumps === 0, `desyncs ${f.H.ses.desyncs}, resyncs applied ${f.G.ses.resyncs}, jumps ${f.G.jumps}; ` + rbSum(f));
  }
  // ...and on a slow one (the guest's tick as last heard is up to the window and the delay behind
  // the host)
  for (const [seed, lat, delay] of [[241, 0.345, 4]]) {
    const f = linkRun('online', seed, { lat, jit: 0.004, fjit: 0.002, end: 2400, perturb: 900, delay });
    check(`a desync on a ${lat * 1000} ms link with delay ${delay} (the guest's tick as last heard up to ${ROLLBACK_MAX + delay} behind the host): one state sent, no jump, and both end identical`,
      f.hh === f.hg && f.hh === f.hr && f.H.ses.desyncs >= 1 && f.G.ses.resyncs >= 1 && f.G.jumps === 0, `desyncs ${f.H.ses.desyncs}, resyncs applied ${f.G.ses.resyncs}, jumps ${f.G.jumps}; ` + rbSum(f));
  }
}
{
  // the delay chosen for a link (the round trip between the two players), and the clock's rate
  // near the window's end
  const d = [-1, 0, 30, DELAY_RTT, DELAY_RTT + 1, DELAY_RTT2, DELAY_RTT2 + 1, 400, NaN].map(inputDelayFor);
  let mono = true, last = 1;
  for (let k = 0; k <= ROLLBACK_MAX + 4; k++) { const v = leadRate(k); if (v > last || !(v > 0.2)) mono = false; last = v; }
  check(`the delay for a link: ${DELAY_MIN} ticks up to a ${DELAY_RTT} ms round trip, ${DELAY_MIN + 1} up to ${DELAY_RTT2} ms, ${DELAY_MAX} beyond; ${DELAY_MIN + 1} when it is not known; ` +
    `the clock: full rate up to ${SLOW_FROM} ticks ahead, then slower each tick, never stopped (${leadRate(ROLLBACK_MAX).toFixed(2)} at the window's end)`,
    d.join(',') === [3, 2, 2, 2, 3, 3, 4, 4, 3].join(',') && mono && leadRate(SLOW_FROM) === 1 && leadRate(0) === 1 && leadRate(-5) === 1 && leadRate(SLOW_FROM + 1) < 1 &&
    leadRate(ROLLBACK_MAX) < leadRate(ROLLBACK_MAX - 1), d.join(','));
}

// ---- 5. a direct link: messages lost, repeated, out of order ---------------------------------------------
{
  const runs = [
    ['online', 167, { name: '20 ms, 5% lost, 5% twice, out of order', lat: 0.02, jit: 0.03, fjit: 0.004, reorder: true, loss: 0.05, dup: 0.05, delay: 2 }],
    ['coop', 173, { name: '35 ms, 30% lost', lat: 0.035, jit: 0.02, fjit: 0.004, reorder: true, loss: 0.3, delay: 3 }],
    ['subs', 179, { name: '10 ms, 2% lost, no delay', lat: 0.01, jit: 0.01, fjit: 0.004, reorder: true, loss: 0.02, dup: 0.02, delay: 0 }],
  ];
  for (const [mode, seed, L] of runs) {
    const r = linkRun(mode, seed, L);
    const eH = eventCheck(r.ref.events, r.H.events), eG = eventCheck(r.ref.events, r.G.events);
    check(`a direct link (${mode}, ${L.name}): every input arrives (each message repeats the unacknowledged ones): identical states, equal to the reference, no desync, ` +
      `never more than MAX_SEND (${MAX_SEND}) unacknowledged`,
      r.hh === r.hg && r.hh === r.hr && r.H.ses.desyncs === 0 && r.G.ses.desyncs === 0 && r.link.lost[0] > 50 && r.link.lost[1] > 50 &&
      r.H.maxUnacked < MAX_SEND && r.G.maxUnacked < MAX_SEND && eH.missing === 0 && eG.missing === 0 && eH.twice === 0 && eG.twice === 0,
      `most unacknowledged ${r.H.maxUnacked}/${r.G.maxUnacked}; ` + rbSum(r));
  }
}
{
  // one direction dead for 2 s, then both for 3 s: each side stops within the window, the last
  // inputs are sent again until acknowledged, and play carries on from where it stopped
  const r = linkRun('online', 181, { lat: 0.02, jit: 0.01, fjit: 0.004, end: 3000, delay: 2, dead: [[0, 12, 14], [-1, 25, 28]] });
  check('a direct link dead one way for 2 s, then both ways for 3 s: both wait within the window (no input lost: resent until acknowledged) and end identical, equal to the reference',
    r.hh === r.hg && r.hh === r.hr && r.H.stallFrames > 150 && r.G.stallFrames > 150 && r.H.ses.resent > 20 && r.G.ses.resent > 20 &&
    r.H.maxUnacked < MAX_SEND && r.G.maxUnacked < MAX_SEND && r.H.ses.maxRollback <= ROLLBACK_MAX && r.G.ses.maxRollback <= ROLLBACK_MAX && r.H.ses.desyncs === 0,
    `most unacknowledged ${r.H.maxUnacked}/${r.G.maxUnacked}; ` + rbSum(r));
}
{
  // quiet when nothing is owed: two sessions, one steps 6 ticks and stops; its inputs are sent
  // again until the other (never stepping) acknowledges them, then neither sends anything
  const mk = (me) => { const s0 = makeInputSlot(), s1 = makeInputSlot(); return createSession({ m: createMatch(optsFor('online', 191, s0, s1)), me, slots: [s0, s1], mid: 3, delay: 2 }); };
  const A = mk(0), B = mk(1), src = makeInputSlot();
  let aSent = 0, bSent = 0, aLate = 0, bLate = 0, firstB = -1;
  for (let f = 0; f < 200; f++) {
    if (f < 6) A.step(src);
    const va = A.message();
    // (A's first 12 messages are lost: it goes on sending the same inputs)
    if (va !== null) { aSent++; if (f >= 100) aLate++; if (aSent > 12) B.receive(copyOf(va)); }
    const vb = B.message();
    if (vb !== null) { bSent++; if (f >= 100) bLate++; if (firstB < 0) firstB = f; A.receive(copyOf(vb)); }
  }
  // (B's own first inputs - still, for the delay's ticks - are owed to A too: sent at once, and
  // again until one of A's messages arrives with the acknowledgement)
  // ...and then old messages turn up again (a direct link repeats and reorders them): each is
  // answered with one acknowledgement at most, which itself asks for no answer
  const oldA = copyOf(A.message() || new Int32Array(0)), aKeep = [];
  {
    const C = mk(0); for (let f = 0; f < 6; f++) { C.step(src); aKeep.push(copyOf(C.message())); }   // (A's six first messages, as they were)
  }
  let aDup = 0, bDup = 0, tail = 0;
  for (let f = 0; f < 120; f++) {
    if (f < 40) B.receive(aKeep[(f * 5) % 6]);               // (40 of them, in any order)
    const va = A.message(); if (va !== null) { aDup++; if (f >= 60) tail++; B.receive(copyOf(va)); }
    const vb = B.message(); if (vb !== null) { bDup++; if (f >= 60) tail++; A.receive(copyOf(vb)); }
  }
  check('quiet when nothing is owed: inputs lost 12 times over are sent again until acknowledged (an acknowledgement alone answers them), then neither side sends; ' +
    `40 old messages arriving again are answered with an acknowledgement every ${RESEND} frames at most, which draws no answer back, and then it is quiet again`,
    B.remoteN === 8 && A.peerAck === 8 && A.remoteN === 2 && B.peerAck === 2 && aSent > 12 && aSent < 20 && firstB === 0 && bSent >= 2 && bSent < 16 && aLate === 0 && bLate === 0 && A.resent > 0 &&
    oldA.byteLength === 0 && bDup >= 8 && bDup <= 11 && aDup === 0 && tail === 0,
    `A sent ${aSent} (resent ${A.resent}), B sent ${bSent} (first at frame ${firstB}), after frame 100: ${aLate}/${bLate}; B has ${B.remoteN} of A's inputs, A knows of ${A.peerAck}; ` +
    `the 40 old ones: B answered ${bDup} times, A ${aDup}, after they stopped ${tail}`);
}

// ---- 5b. the session's rules, one at a time (hand-made messages) ----------------------------------------
// an input message as the other side would send it: n still inputs from `first`
function handMsg(first, n, ack, cur, o) {
  const I = new Int32Array(12 + n * 2);
  new Float32Array(I.buffer, 0, 1)[0] = 3;
  I[1] = 7; I[2] = first; I[3] = n; I[4] = ack; I[5] = cur;
  I[6] = o && o.adv ? o.adv : 0; I[7] = o && o.ht !== undefined ? o.ht : -1; I[8] = o && o.hh ? o.hh : 0; I[9] = o && o.sync ? o.sync : 0;
  return I.buffer;
}
const hashOf = (P) => { const c = P.ses.codec, F = new Float64Array(c.size); c.save(P.m, F, 0); return c.hash(F, 0); };
{
  // the message's size: the other side's inputs keep coming (the window never stops this side),
  // its acknowledgement never does (every message of this side's is lost)
  const A = makePeer(0, 'online', 193, 2).ses, src = makeInputSlot();
  let steps = 0, from0 = true, n = 0;
  for (let f = 0; f < 200; f++) {
    A.receive(handMsg(A.remoteN, 1, 0, A.remoteN));
    A.update();
    if (A.canStep()) { A.step(src); steps++; }
    const v = A.message();
    if (v !== null) { if (v[2] !== 0) from0 = false; n = v[3]; }
  }
  const stopped = steps, stoppedN = n;
  // ...then it acknowledges 10: 10 more ticks
  A.receive(handMsg(A.remoteN, 0, 10, A.remoteN));
  let more = 0, from = -1;
  for (let f = 0; f < 50; f++) { A.receive(handMsg(A.remoteN, 1, 10, A.remoteN)); A.update(); if (A.canStep()) { A.step(src); more++; } const v = A.message(); if (v !== null) from = v[2]; }
  check(`the message's size: a side whose inputs are not acknowledged stops after ${MAX_SEND - 2} ticks (MAX_SEND ${MAX_SEND} inputs with the delay's 2), so every message still starts at the first ` +
    `unacknowledged one; 10 acknowledged: 10 more. MAX_SEND is more than the window can leave unacknowledged on a link that loses nothing (2 x (${ROLLBACK_MAX} + the delay, ${DELAY_LIMIT} at most))`,
    stopped === MAX_SEND - 2 && from0 && stoppedN === MAX_SEND && more === 10 && from === 10 && MAX_SEND > 2 * (ROLLBACK_MAX + DELAY_LIMIT),
    `stepped ${stopped}, the last message ${stoppedN} inputs from tick ${from0 ? 0 : '> 0'}; then ${more} more, from tick ${from}`);
}
{
  // messages out of order: an older one's acknowledgement and clock do not replace a newer one's
  const mk = () => makePeer(0, 'online', 197, 2).ses;
  const A = mk(), B = mk(), src = makeInputSlot();
  for (const S of [A, B]) {
    for (let f = 0; f < 30; f++) { S.receive(handMsg(f, 1, f, f + 1, { adv: 32 })); S.update(); S.step(src); S.message(); }
    S.receive(handMsg(30, 1, 31, 31, { adv: 160 }));
  }
  A.receive(handMsg(20, 1, 12, 20, { adv: -320 }));       // (sent long before, arrives now)
  for (const S of [A, B]) { S.update(); S.step(src); }
  check('messages out of order: an older one\'s acknowledgement, tick and clock reading do not replace a newer one\'s',
    A.peerAck === 31 && A.peerCur === 31 && A.remoteN === 31 && A.ahead === B.ahead && B.peerAck === 31 && B.ahead < -4, `ack ${A.peerAck}, the other side's tick ${A.peerCur}, ahead ${A.ahead.toFixed(3)} (without the old one ${B.ahead.toFixed(3)})`);
}
{
  // a rebase ahead of the guest: the ticks it jumps over were never played there, so its inputs
  // for them are still - not whatever the log held from 512 ticks before
  const H = makePeer(0, 'online', 199, 2), G = makePeer(1, 'online', 199, 2);
  const fr = (P, Q) => { P.ses.update(); if (P.ses.canStep()) { padTick(P.pad, P.src); P.ses.step(P.src); } const v = P.ses.message(); if (v !== null && Q) Q.ses.receive(copyOf(v)); };
  for (let f = 0; f < 600; f++) { fr(H, G); fr(G, H); }
  const cur0 = G.ses.cur;
  for (let f = 0; f < 40; f++) fr(H, null);             // (the guest's page hidden: the host plays to the window's end)
  H.ses.rebase(); H.ses.message();
  const sm = copyOf(H.ses.stateMessage()), X = H.ses.cur;
  const span = (t0, t1) => { const a = []; for (let t = t0; t < t1; t++) a.push(G.ses.localInput(t).join()); return a; };
  const oldLog = span(cur0 + 2, X + 2), read = span(cur0, cur0 + 2).join(' ');
  G.ses.receive(sm);
  const newLog = span(cur0 + 2, X + 2), readAfter = span(cur0, cur0 + 2).join(' ');
  for (let f = 0; f < 300; f++) { fr(H, G); fr(G, H); }
  for (let f = 0; f < 20; f++) { const a = H.ses.message(); if (a !== null) G.ses.receive(copyOf(a)); const b = G.ses.message(); if (b !== null) H.ses.receive(copyOf(b)); H.ses.update(); G.ses.update(); }
  check(`a jump (a rebase ${X - cur0} ticks ahead of the guest): the guest's inputs for the ticks it never played are still (the log held ${oldLog.filter((x) => x !== '0,0').length} old ones there), ` +
    'the two read before the jump stand, and both end identical',
    X - cur0 >= ROLLBACK_MAX && G.jumps === 1 && oldLog.some((x) => x !== '0,0') && newLog.every((x) => x === '0,0') && read === readAfter && G.ses.cur === H.ses.cur && hashOf(H) === hashOf(G) && H.ses.desyncs === 0,
    `jumps ${G.jumps}, tick ${cur0} -> ${X}, non-still after ${newLog.filter((x) => x !== '0,0').length}, hashes ${hashOf(H) === hashOf(G) ? 'equal' : 'DIFFER'}, desyncs ${H.ses.desyncs}`);
}
{
  // a desync, the host's state sent and applied - then a message the guest sent before it had the
  // state arrives late (out of order, or by the other path): its checkpoint hash is of the
  // guest's old, wrong match and must not count as a second desync
  const H = makePeer(0, 'online', 229, 2), G = makePeer(1, 'online', 229, 2);
  G.perturbAt = 40;
  const fr = (P, Q, hold) => { P.ses.update(); if (P.ses.canStep()) P.ses.step(P.src); const v = P.ses.message(); const c = v !== null ? copyOf(v) : null; if (c !== null && !hold) Q.ses.receive(c); return c; };
  let state = null, held = null, before = null, after = null;
  for (let f = 0; f < 200; f++) {
    fr(H, G, false);
    const sm = H.ses.stateMessage();
    const hold = held === null && state !== null;        // (the guest's last message before the state lands: kept back)
    if (sm !== null && state === null) state = copyOf(sm);
    const c = fr(G, H, hold);
    if (hold) held = c;
    if (state !== null && held !== null && H.ses.syncIn === 0) G.ses.receive(state);
    if (held !== null && H.ses.syncIn === 1 && before === null) {
      before = [H.ses.desyncs, H.ses.syncOut];
      H.ses.receive(held);
      after = [H.ses.desyncs, H.ses.syncOut, H.ses.stateDue];
    }
  }
  const heldSync = held !== null ? new Int32Array(held)[9] : -1, heldHash = held !== null ? new Int32Array(held)[7] : -1;
  check('a message the guest sent before it had the host\'s state, arriving after one sent since (out of order): its checkpoint hash is not compared - one desync, one state sent, both end identical',
    before !== null && heldSync === 0 && heldHash >= HASH_EVERY && before.join() === '1,1' && after.join() === '1,1,false' && H.ses.desyncs === 1 && G.ses.resyncs === 1 && G.jumps === 0 && hashOf(H) === hashOf(G),
    `the late message: resyncs applied ${heldSync}, hash of checkpoint ${heldHash}; desyncs/states before ${before}, after ${after}; in the end desyncs ${H.ses.desyncs}, resyncs applied ${G.ses.resyncs}`);
}
{
  // the tick the host's state is sent for: the guest's own tick as last heard - up to the window
  // and the longest delay behind the host, and its saved states reach that far back. (A tick it
  // no longer had would go out as its newest state instead: one built on guessed inputs.)
  const H = makePeer(0, 'online', 251, DELAY_LIMIT), T = makePeer(0, 'online', 251, DELAY_LIMIT);
  const known = 30 + DELAY_LIMIT;                             // the guest at tick 30: its inputs are known DELAY_LIMIT past it
  for (const P of [H, T]) P.ses.receive(handMsg(0, known, 0, 30));
  const stepIt = (P) => { P.ses.update(); padTick(P.pad, P.src); P.ses.step(P.src); P.ses.message(); };
  while (H.ses.canStep()) stepIt(H);                           // (to the window's end)
  for (let k = 0; k < 30; k++) stepIt(T);                      // (a twin, stopped at the guest's tick)
  H.ses.update();
  H.ses.receive(handMsg(known, 0, 0, 30, { ht: HASH_EVERY, hh: 12345 }));     // (the guest's hash of checkpoint 30 differs)
  const sm = H.ses.stateMessage();
  const F = new Float64Array(T.ses.codec.size); T.ses.codec.save(T.m, F, 0);
  let same = sm !== null && sm.length === F.length + 4;
  for (let i = 0; same && i < F.length; i++) if (!Object.is(sm[4 + i], F[i])) same = false;
  check(`the state the host sends for a desync is of the tick the guest was last heard at, not its own newest: ${ROLLBACK_MAX + DELAY_LIMIT} ticks back at the most (the window and the longest delay), and still kept`,
    H.ses.cur === known + ROLLBACK_MAX && H.ses.desyncs === 1 && sm !== null && sm[1] === 30 && sm[2] === 0 && sm[3] === 1 && same,
    `the host at tick ${H.ses.cur}, the guest's inputs known to ${H.ses.remoteN}, its tick 30: the state sent is tick ${sm !== null ? sm[1] : '-'}'s, ${same ? 'equal to' : 'NOT'} a twin's stopped there`);
}
{
  // the other side runs no frames (its page is hidden): this side's last inputs are sent again
  // every RESEND frames RESEND_FAST times over, then every RESEND_SLOW
  const A = makePeer(0, 'online', 233, 2).ses, src = makeInputSlot();
  for (let f = 0; f < 6; f++) { A.step(src); A.message(); }
  const count = (frames) => { let c = 0; for (let f = 0; f < frames; f++) if (A.message() !== null) c++; return c; };
  const fast = count(RESEND * RESEND_FAST), slow = count(RESEND_SLOW * 20);
  // a message of the other side's that shows it lacks this side's acknowledgement: answered promptly all the same
  A.receive(handMsg(0, 1, 0, 1));
  A.receive(handMsg(0, 1, 0, 1));                          // (the same again: it has not had this side's acknowledgement)
  let wait = 0; while (A.message() === null && wait < 100) wait++;
  // it acknowledges some (it is there again): quick again; with no more, slow once more
  A.receive(handMsg(A.remoteN, 0, 3, 1));
  const fastAck = count(RESEND * 5);
  count(RESEND * RESEND_FAST + RESEND_SLOW * 2);
  const slow2 = count(RESEND_SLOW * 4);
  // a new tick: quick again
  A.receive(handMsg(1, 1, 3, 2));
  A.step(src); A.message();
  const fast2 = count(RESEND * RESEND_FAST);
  // acknowledged: nothing more
  A.receive(handMsg(2, 0, A.cur + 2, 2));
  const quiet = count(200);
  check(`resending with no answer: every ${RESEND} frames ${RESEND_FAST} times, then every ${RESEND_SLOW} (the other side's page is hidden: a quarter of the messages); a message that needs an ` +
    'acknowledgement is still answered within those few frames, an acknowledgement of some or a new tick makes it quick again, and all acknowledged it stops',
    fast === RESEND_FAST && slow === 20 && wait === RESEND - 1 && fastAck === 5 && slow2 === 4 && fast2 === RESEND_FAST && quiet === 0,
    `${fast} in the first ${RESEND * RESEND_FAST} frames, ${slow} in the next ${RESEND_SLOW * 20}; an answer after ${wait + 1} frames; some acknowledged: ${fastAck} in ${RESEND * 5} frames, then slow again (${slow2} in ${RESEND_SLOW * 4}); ` +
    `after a new tick ${fast2}; all acknowledged: ${quiet}`);
}

// ---- 6. the cost: re-simulating ROLLBACK_MAX ticks of a busy match ----------------------------------------
{
  const s0 = makeInputSlot(), s1 = makeInputSlot(), p0 = makePad(3), p1 = makePad(4);
  const m = createMatch(optsFor('coop', 211, s0, s1));
  const ses = createSession({ m, me: 0, slots: [s0, s1], mid: 1 });
  const src = makeInputSlot();
  // a busy moment: live play, everyone near the ball
  for (let k = 0; k < 1500; k++) { padTick(p0, src); ses.step(src); ses.remoteN = ses.cur; }
  const msg = new Int32Array(12 + 2 * 32);
  const times = [];
  for (let rep = 0; rep < 400; rep++) {
    // step ROLLBACK_MAX predicted ticks, then the other side's input for the first of them differs
    const from = ses.cur;
    for (let k = 0; k < ROLLBACK_MAX; k++) { padTick(p0, src); ses.step(src); }
    msg[0] = 0; new Float32Array(msg.buffer, 0, 1)[0] = 3;
    msg[1] = 1; msg[2] = from; msg[3] = ROLLBACK_MAX; msg[4] = from; msg[5] = from;
    for (let k = 0; k < ROLLBACK_MAX; k++) { padTick(p1, s1); msg[12 + k * 2] = wordA(s1) ^ ((rep & 1) << 3); msg[13 + k * 2] = wordB(s1, 0) | 4; }
    ses.receive(msg.buffer.slice(0, (12 + ROLLBACK_MAX * 2) * 4));
    const n0 = ses.rollbacks;
    ses.update();
    if (ses.rollbacks > n0) times.push(ses.resimMs);
  }
  times.sort((a, b) => a - b);
  const mean = times.reduce((a, b) => a + b, 0) / (times.length || 1), p95 = times[Math.floor(times.length * 0.95)] || 0;
  console.log(`      cost: restoring and re-simulating ${ROLLBACK_MAX} ticks (state ${ses.codec.size} doubles, saved every tick): mean ${mean.toFixed(3)} ms, ` +
    `95th percentile ${p95.toFixed(3)} ms, ${times.length} rollbacks (state ${m.state}, ${m.score.join('-')})`);
  check(`cost: re-simulating ROLLBACK_MAX (${ROLLBACK_MAX}) ticks of a busy match takes ${mean.toFixed(3)} ms on average (limit 4 ms)`, times.length > 300 && mean < 4,
    `mean ${mean.toFixed(3)} ms`);
}

console.log(`\n${passed} passed, ${failed} failed`);
process.exit(failed ? 1 : 0);
