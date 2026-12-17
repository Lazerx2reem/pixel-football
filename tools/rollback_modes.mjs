// Shared by tools/rollback_test.mjs: seeded human-like pads and the createMatch options of every
// mode the rollback tests cover (docs/specs/phase7-2-rollback.md).

import { setTactic, queueSub, stageFoul } from '../src/sim/match.js';
import { startPens } from '../src/sim/pens.js';
import { ST } from '../src/sim/defs.js';
import { AI } from '../src/config.js';
import { conditions } from '../src/weather.js';
import { tacticProfiles } from '../src/career/model.js';
import * as Teams from '../src/teams/teams.js';

// ---- helpers ----------------------------------------------------------------------------------------
// A seeded stream of human-like inputs: stick directions held a while, pass / shoot / sprint /
// skill presses (the latches for one tick), held buttons.
export function rnd32(s) { return (Math.imul(s, 1103515245) + 12345) >>> 0; }
export function makePad(seed) { return { s: (seed >>> 0) || 1, hold: 0, mx: 0, my: 0, btn: 0 }; }
const DIRS = [[0, 0], [1, 0], [-1, 0], [0, 1], [0, -1], [0.7071, 0.7071], [0.7071, -0.7071], [-0.7071, 0.7071], [-0.7071, -0.7071], [0.31, -0.95]];
// fills slot s with the pad's next tick
export function padTick(pad, s) {
  s.passPressed = false; s.shootPressed = false; s.sprintPressed = false; s.skillPressed = false;
  if (pad.hold-- <= 0) {
    pad.s = rnd32(pad.s); pad.hold = 3 + (pad.s >>> 27);
    pad.s = rnd32(pad.s); const d = DIRS[(pad.s >>> 8) % DIRS.length];
    s.mx = d[0]; s.my = d[1];
    pad.s = rnd32(pad.s); const r = pad.s >>> 8;
    const pass = (r & 7) < 2, shoot = ((r >> 3) & 7) < 2, sprint = ((r >> 6) & 3) < 2, skill = ((r >> 8) & 15) === 0;
    s.passPressed = pass && !s.pass; s.shootPressed = shoot && !s.shoot; s.sprintPressed = sprint && !s.sprint; s.skillPressed = skill && !s.skill;
    s.pass = pass; s.shoot = shoot; s.sprint = sprint; s.skill = skill;
  }
}

// createMatch options for a mode (slots: [s0, s1]).
export function optsFor(mode, seed, s0, s1) {
  const o = { mode: '1p', difficulty: 'normal', seed, ctrl0: s0, ctrl1: s1, halfSeconds: 40 };
  switch (mode) {
    case '2p': o.mode = '2p'; o.autoSwitch = [true, true]; o.feel = true; break;
    case 'pens': o.mode = '2p'; o.pens = true; o.feel = true; break;
    case 'fouls': o.feel = true; o.fouls = true; o.autoSwitch = [true, false]; break;
    case 'celebrate': o.mode = '2p'; o.celebrate = true; o.feel = true; break;
    case 'coop': o.ctrl0b = s1; o.feel = true; o.autoSwitch = [true, false]; o.fouls = true; o.pens = true; break;
    case 'tactics': o.tactics = [tacticProfiles(AI.mate), tacticProfiles(AI.normal)]; o.stamina = true; break;
    case 'subs': {
      const spec = Teams.matchSpec(Teams.defaultEdits(), 2, 9, [true, false], 2, seed);
      Object.assign(o, Teams.matchOpts(spec, s0, s1, true));
      o.halfSeconds = 40; o.feel = true; o.stamina = true; o.tactics = spec.tacSets; o.tactic = spec.tactics; o.bench = spec.bench;
      o.celebrate = true; o.fouls = true;
      break;
    }
    case 'online': {        // as an online versus match (src/main.js startOnlineHost)
      const spec = Teams.matchSpec(Teams.defaultEdits(), 3, 11, [true, true], 2, seed);
      Object.assign(o, Teams.matchOpts(spec, s0, s1, true));
      o.halfSeconds = 40; o.feel = true; o.pens = true; o.fouls = true;
      break;
    }
    case 'weather': o.weather = conditions('WINDY', 'DUSK', seed); o.cage = false; o.feel = true; break;
    case 'cage': o.mode = '2p'; o.cage = true; o.feel = true; break;
    case 'quick3':          // as a quick 3V3 (src/main.js startQuick), short enough to reach golden goal
    case 'quick1':
      o.quick = true; o.small = mode === 'quick3' ? 2 : 1; o.halfSeconds = 20; o.feel = true; o.fouls = true; o.celebrate = true;
      o.autoSwitch = [true, false];
      break;
    default: o.feel = true; break;     // normal 1P
  }
  return o;
}
export const MODES = ['normal', '2p', 'pens', 'fouls', 'celebrate', 'coop', 'tactics', 'subs', 'online', 'weather', 'cage', 'quick3', 'quick1'];

// The mode's extra events at tick k of a run (the same on every replay of it): a shoot-out
// started, a foul staged, a tactic changed, a sub queued.
export function extras(mode, m, k) {
  if (mode === 'pens' && k === 300 && m.state !== ST.PENS && m.state !== ST.FULLTIME) startPens(m);
  if ((mode === 'fouls' || mode === 'subs' || mode === 'coop') && k % 97 === 0 && m.state === ST.PLAY) stageFoul(m, (k & 2) !== 0, (k >> 7) & 1);
  if (mode === 'tactics' && k === 150) setTactic(m, 0, 2);
  if (mode === 'subs' && k === 120) queueSub(m, 0, 2, 10);
}

