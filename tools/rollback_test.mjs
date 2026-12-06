// Online rollback (docs/specs/phase7-2-rollback.md), Node only: no browser, no server, no sockets.
//   1. the state codec (src/online/state.js): every field of the match graph saved and restored
//      (each leaf perturbed in turn), and the save / restore round trip on many seeds and every
//      mode the fingerprint covers (normal, 2P, pens, fouls, celebrations, subs, co-op, tactics,
//      fatigue, weather, the cage), into the same match and into another built alike;
//   (later sections: the rollback session, two peers through a fake link, desync recovery,
//   event dedupe, the cost)
//
//   node tools/rollback_test.mjs        (npm run test:rollback)

import { createMatch, stepMatch, makeInputSlot, setTactic, queueSub, stageFoul } from '../src/sim/match.js';
import { startPens } from '../src/sim/pens.js';
import { ST } from '../src/sim/defs.js';
import { AI } from '../src/config.js';
import { conditions } from '../src/weather.js';
import { tacticProfiles } from '../src/career/model.js';
import * as Teams from '../src/teams/teams.js';
import { createStateCodec } from '../src/online/state.js';
import { MODES, makePad, padTick, optsFor, extras } from './rollback_modes.mjs';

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
    if (obj === m && v === null && (key === 'pk' || key === 'fouls' || key === 'tactics' || key === 'bench')) return true;   // (the shape)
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
function roundTrip(mode, seed) {
  const s0 = makeInputSlot(), s1 = makeInputSlot(), p0 = makePad(seed * 3 + 1), p1 = makePad(seed * 7 + 2);
  const m = createMatch(optsFor(mode, seed, s0, s1));
  const codec = createStateCodec(m), F = new Float64Array(codec.size), S = new Float64Array(codec.size);
  const t = 60 + (seed * 131) % 1500, N = 240;
  let k = 0;
  for (; k < t && m.state !== ST.FULLTIME; k++) { padTick(p0, s0); padTick(p1, s1); extras(mode, m, k); stepMatch(m); }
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
  return { ok: bad < 0 && names, bad, t: k, state: m.state };
}
{
  for (const mode of MODES) {
    let ok = 0, fails = [];
    const n = mode === 'normal' || mode === 'online' ? 12 : 6;
    for (let s = 1; s <= n; s++) { const r = roundTrip(mode, s * 101 + mode.length); if (r.ok) ok++; else fails.push(`seed ${s}: tick ${r.t}+${r.bad}`); }
    check(`round trip (${mode}): save, step 240, restore, step the same 240 - identical hashes every tick, also restored into another match built alike (${n} seeds)`,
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

console.log(`\n${passed} passed, ${failed} failed`);
process.exit(failed ? 1 : 0);
