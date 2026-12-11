// The cross-engine fingerprint (docs/specs/phase7-3-deterministic-math.md): plain ES module with
// no Node imports, so the same file runs in Node and in a browser page (tools/xengine_test.mjs
// loads it in Chromium; it would run as is in Safari or Firefox).
//
//   dmathHash()     FNV-1a over the bits of src/sim/dmath.js's sin, cos, exp, log and pow on fixed
//                   grids (80 000 values): 'all sin cos exp log pow', one hash over everything,
//                   then one per function. dmath must give these bits in every engine.
//   matchesHash()   plays whole seeded matches in every mode the rollback tests cover (the online
//                   versus shape in each weather and time of day, the wind included) with seeded
//                   human-like pads on both slots, and hashes the full saved state (the rollback
//                   codec, every bit of every field) every 600 ticks and at the end.
//                   -> { hash, cases: [{ id, score, ticks, hash }] }
//   mathHash()      the same grids through Math.* (for comparison only: engines may differ here)

import { createMatch, stepMatch, makeInputSlot } from '../src/sim/match.js';
import { ST } from '../src/sim/defs.js';
import { conditions, WEATHER, TIMES } from '../src/weather.js';
import * as Teams from '../src/teams/teams.js';
import { createStateCodec, stateHash } from '../src/online/state.js';
import * as D from '../src/sim/dmath.js';
import { MODES, makePad, padTick, optsFor, extras } from './rollback_modes.mjs';

const f64 = new Float64Array(1), u32 = new Uint32Array(f64.buffer);
function mix(h, v) {
  f64[0] = v;
  for (let k = 0; k < 2; k++) {
    let w = u32[k];
    for (let i = 0; i < 4; i++) { h ^= w & 255; h = Math.imul(h, 16777619); w >>>= 8; }
  }
  return h >>> 0;
}
const hex = (h) => (h >>> 0).toString(16).padStart(8, '0');

// The grids: exact inputs (integers over powers of two), so every engine evaluates the same x.
// -> 'all sin cos exp log pow' (a hash over everything, then one per function)
function gridHash(sin, cos, exp, log, pow) {
  let hs = 2166136261, hc = 2166136261, he = 2166136261, hl = 2166136261, hp = 2166136261;
  for (let i = -5000; i < 5000; i++) {
    const a = i / 1024;                         // [-4.9, 4.9]: the sim's angles
    hs = mix(hs, sin(a)); hc = mix(hc, cos(a));
    const b = i * 9.875;                        // [-49375, 49365]: large arguments
    hs = mix(hs, sin(b)); hc = mix(hc, cos(b));
  }
  for (let i = -5000; i < 5000; i++) {
    he = mix(he, exp(i / 256));                 // [-19.5, 19.5]: the AI's roll model and beyond
    he = mix(he, exp(i * 0.1453125));           // [-726, 726]: subnormals and overflow
    hl = mix(hl, log((i + 5001) / 512));        // (0, 19.5]
    hp = mix(hp, pow(1.09, i / 64));            // the career model's curves
  }
  const all = mix(mix(mix(mix(mix(2166136261, hs), hc), he), hl), hp);
  return [all, hs, hc, he, hl, hp].map(hex).join(' ');
}
export function dmathHash() { return gridHash(D.sin, D.cos, D.exp, D.log, D.pow); }
export function mathHash() { return gridHash(Math.sin, Math.cos, Math.exp, Math.log, Math.pow); }

function play(id, o, mode, seed, out) {
  const m = createMatch(o);
  const codec = createStateCodec(m);
  const F = new Float64Array(codec.size);
  const s0 = o.ctrl0, s1 = o.ctrl1, p0 = makePad(seed * 7 + 1), p1 = makePad(seed * 13 + 5);
  let h = 2166136261, k = 0;
  while (m.state !== ST.FULLTIME && k < 20000) {
    if (s0) padTick(p0, s0);
    if (s1) padTick(p1, s1);
    extras(mode, m, k);
    stepMatch(m);
    k++;
    if (k % 600 === 0) { codec.save(m, F, 0); h = mix(h, stateHash(F, 0, codec.size)); }
  }
  codec.save(m, F, 0);
  h = mix(h, stateHash(F, 0, codec.size));
  out.push({ id, score: `${m.score[0]}-${m.score[1]}`, ticks: m.tick, hash: hex(h) });
  return h;
}

export function matchesHash(seeds = 2) {
  const cases = [];
  let h = 2166136261;
  for (const mode of MODES) {
    for (let s = 0; s < seeds; s++) {
      const seed = 4101 + s * 977 + MODES.indexOf(mode) * 31;
      const o = optsFor(mode, seed, makeInputSlot(), makeInputSlot());
      h = mix(h, play(`${mode}/${s}`, o, mode, seed, cases));
    }
  }
  // the online versus shape (src/main.js startOnlineHost) in every weather and time of day
  for (let w = 0; w < WEATHER.length; w++) {
    for (let t = 0; t < TIMES.length; t++) {
      const seed = 9001 + w * 101 + t * 17;
      const spec = Teams.matchSpec(Teams.defaultEdits(), (w * 3 + t) % 16, (w * 5 + t + 7) % 16, [true, true], 2, seed);
      const o = Teams.matchOpts(spec, makeInputSlot(), makeInputSlot(), true);
      o.feel = true; o.pens = true; o.fouls = true; o.halfSeconds = 40;
      o.weather = conditions(WEATHER[w], TIMES[t], seed);
      h = mix(h, mix(mix(0, o.weather.windX), o.weather.windY));
      h = mix(h, play(`online/${WEATHER[w].toLowerCase()}/${TIMES[t].toLowerCase()}`, o, 'online', seed, cases));
    }
  }
  return { hash: hex(h), cases };
}
