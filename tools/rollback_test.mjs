// Online rollback (docs/specs/phase7-2-rollback.md), Node only: no browser, no server, no sockets.
//   1. the state codec (src/online/state.js): every field of the match graph saved and restored
//      (each leaf perturbed in turn), and the save / restore round trip on many seeds and every
//      mode the fingerprint covers (normal, 2P, pens, fouls, celebrations, subs, co-op, tactics,
//      fatigue, weather, the cage, quick matches 3V3 and 1V1), into the same match and into another built alike;
//      and the hidden-class rule (a restored match keeps the maps of a twin stepped without it);
//   2. the rollback session (src/online/rollback.js): two peers through a fake link (5-150 ms,
//      jitter, frame jitter, one run with arrivals reordered) with seeded human inputs, in versus,
//      co-op, 2P, celebrations, the cage, subs and shoot-outs: identical confirmed states, equal
//      to one match fed the same inputs, rollbacks within ROLLBACK_MAX, no desync, every
//      important event presented and none twice (the event dedupe);
//   3. the stall (latency past the window), a pause on the host, desync recovery (the guest off
//      by 1e-9: the hashes differ, the host's state restores it), a rebase, the time sync;
//   4. the cost of re-simulating ROLLBACK_MAX ticks (printed; fails over 4 ms).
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
import { createSession, createEventDedupe, eventWho, clockRate, DEDUPE_FAR, wordA, wordB, applyInput, CMD_SKIP, ROLLBACK_MAX, DEDUPE_TICKS } from '../src/online/rollback.js';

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
  'm.mode', 'm.difficulty', 'm.pens', 'm.feel', 'm.cage', 'm.stamina', 'm.drill', 'm.small', 'm.quick', 'm.info', 'm.ev', 'm.cele.on',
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
// direction as a WebSocket keeps it (opts.reorder: out of order too). At END both stop and
// exchange until every input is known; then the two matches must be identical, and identical
// to one match fed the same inputs on the same ticks.
const END = 6600;
function makeLink(o, rand) {
  const q = [[], []], last = [0, 0];
  return {
    sent: [0, 0],
    send(from, buf, now) {
      let at = now + o.lat + rand() * o.jit;
      if (!o.reorder && at < last[from]) at = last[from];
      last[from] = at;
      q[from].push({ at, buf });
      this.sent[from]++;
    },
    take(to, now, out) {
      const src = q[1 - to];
      src.sort((a, b) => a.at - b.at);
      while (src.length && src[0].at <= now) out.push(src.shift().buf);
    },
    idle() { return q[0].length === 0 && q[1].length === 0; },
  };
}
function makePeer(me, mode, seed) {
  const s0 = makeInputSlot(), s1 = makeInputSlot();
  const m = createMatch(optsFor(mode, seed, s0, s1));
  const ses = createSession({ m, me, slots: [s0, s1], mid: 7 });
  const P = { me, m, ses, pad: makePad(seed * 13 + me * 7 + 1), src: makeInputSlot(), acc: 0, rec: [], events: [], dd: createEventDedupe(),
    stallFrames: 0, lateStalls: 0, settle: 1e9, frames: 0, held: false, inbox: [], perturbAt: -1, rate: 0, aheadAt: [] };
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
  if (!P.held) {
    const r = clockRate(P.ses.ahead);
    P.rate += r;
    P.acc += dt * r;
    let steps = 0, stalled = false;
    while (P.acc >= DT && steps < 5) {
      if (P.ses.cur >= stopAt) { P.acc = 0; break; }
      if (!P.ses.canStep()) { stalled = true; break; }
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
// The reference: one match fed both recorded inputs on the same ticks.
function reference(mode, seed, H, G, n) {
  const s0 = makeInputSlot(), s1 = makeInputSlot();
  const m = createMatch(optsFor(mode, seed, s0, s1));
  const events = [];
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
  const H = makePeer(0, mode, seed), G = makePeer(1, mode, seed);
  if (o.perturb) G.perturbAt = o.perturb;
  if (o.settle) { H.settle = o.settle; G.settle = o.settle; }
  let now = 0, tH = 0, tG = (o.gStart || 0) + 0.004 + rand() * 0.01;
  const stopAt = o.end || END;
  let guard = 0;
  const holdFrom = o.hold ? o.hold[0] : -1, holdTo = o.hold ? o.hold[1] : -1;
  while (guard++ < 4e6) {
    now += 0.001;
    if (o.edit && !o.edit.done && now >= o.edit.at) { o.edit.fn(H.m); H.ses.rebase(); o.edit.done = true; }
    if (now >= tH) { H.held = now >= holdFrom && now < holdTo; peerFrame(H, 1 / 60, now, link, stopAt); tH += 1 / 60 + (rand() - 0.5) * o.fjit; }
    if (now >= tG) { peerFrame(G, 1 / 60, now, link, stopAt); tG += 1 / 60 + (rand() - 0.5) * o.fjit; }
    if (H.ses.cur >= stopAt && G.ses.cur >= stopAt && H.ses.remoteN >= stopAt && G.ses.remoteN >= stopAt && !H.ses.pending && !G.ses.pending &&
      !H.ses.stateDue && link.idle()) break;
  }
  const c = H.ses.codec, F = new Float64Array(c.size);
  c.save(H.m, F, 0); const hh = c.hash(F, 0);
  c.save(G.m, F, 0); const hg = c.hash(F, 0);
  const ref = reference(mode, seed, Int32Array.from(H.rec), Int32Array.from(G.rec), stopAt);
  c.save(ref.m, F, 0); const hr = c.hash(F, 0);
  return { H, G, hh, hg, hr, ref, link, secs: now };
}
const rbSum = (r) => `rollbacks ${r.H.ses.rollbacks}/${r.G.ses.rollbacks} (max ${r.H.ses.maxRollback}/${r.G.ses.maxRollback}), stalls ${r.H.stallFrames}/${r.G.stallFrames} frames, ` +
  `msgs ${r.link.sent[0]}/${r.link.sent[1]} in ${f1(r.secs)} s, checkpoints compared ${r.H.ses.checked}/${r.G.ses.checked}, desyncs ${r.H.ses.desyncs}/${r.G.ses.desyncs}`;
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
  // one-way 350 ms: more than the window (200 ms): each side waits for the other's inputs
  const r = linkRun('online', 97, { lat: 0.35, jit: 0.03, fjit: 0.004, end: 2400 });
  const rate = 2400 / r.secs / 60;
  check(`stall: 350 ms one way (beyond the ${ROLLBACK_MAX}-tick window): both wait for the other's inputs (the match runs at ${Math.round(rate * 100)}% speed), ` +
    'never predict past the window, and end identical (to each other and the reference)',
    r.hh === r.hg && r.hh === r.hr && r.H.stallFrames > 100 && r.G.stallFrames > 100 && r.H.ses.maxRollback <= ROLLBACK_MAX && r.G.ses.maxRollback <= ROLLBACK_MAX && rate < 0.75,
    rbSum(r));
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
    r.hh === r.hg && r.hh === r.hr && r.H.ses.desyncs >= 1 && r.G.ses.resyncs >= 1 && r.H.ses.resyncs >= 1,
    `desyncs ${r.H.ses.desyncs}/${r.G.ses.desyncs}, resyncs sent ${r.H.ses.resyncs}, applied ${r.G.ses.resyncs}; ` + rbSum(r));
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
  check(`time sync: the guest 0.3 s late; the host slows (mean clock rate ${(r.H.rate / r.H.frames).toFixed(3)}) until level: ` +
    `no stall after 40 s, ahead now ${r.H.ses.ahead.toFixed(2)} / ${r.G.ses.ahead.toFixed(2)} ticks`,
    r.hh === r.hg && r.H.lateStalls === 0 && r.G.lateStalls === 0 && Math.abs(r.H.ses.ahead) < 1.5 && Math.abs(r.G.ses.ahead) < 1.5 && r.H.stallFrames > 0,
    `stalls ${r.H.stallFrames}/${r.G.stallFrames} (after 40 s ${r.H.lateStalls}/${r.G.lateStalls}); ` + rbSum(r));
}

// ---- 4. the cost: re-simulating ROLLBACK_MAX ticks of a busy match ----------------------------------------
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
