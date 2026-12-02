// Shared enums and tiny geometry helpers for the simulation. No DOM in src/sim.

import { FIELD, AREA_R } from '../config.js';

// Match states
// PENS: a penalty shoot-out after a level FULLTIME (opt-in createMatch option `pens`; src/sim/pens.js).
// PENALTY: a penalty in a match, after a foul in the fouler's own area (opt-in createMatch option
// `fouls`; pens.js startPenalty / stepPenalty): the set piece until the kick, then PLAY again.
export const ST = { KICKOFF: 0, PLAY: 1, GOAL: 2, DEAD: 3, HALFTIME: 4, FULLTIME: 5, PENS: 6, PENALTY: 7 };
// Player states
export const PS = { NORMAL: 0, SLIDE: 1, RECOVER: 2, STUN: 3, DIVE: 4, CELEBRATE: 5 };
// Events the simulation emits for audio / effects
export const EV = {
  KICK: 1, WHISTLE: 2, GOAL: 3, BOUNCE: 4, POST: 5, TACKLE: 6, SAVE: 7,
  STEAL: 8, SWITCH: 9, HALF: 10, FULL: 11, OUT: 12,
  PEN: 13,   // a shoot-out kick decided: a = 1 scored / 0 missed, x = kicking team index
  FOUL: 14,  // a foul given (opt-in `fouls`): a = the fouler's gi, x / y = the spot (the fouled carrier)
  SUB: 15,   // a substitution made (opt-in `bench`): a = the person on, x = the slot's gi, y = the team
};         // (types stay below 16: main.js guestEvCount)
// AI carrier actions
export const ACT = { NONE: 0, PASS: 1, SHOOT: 2 };
// Per-player match statistics: m.pstat[gi * PSTAT_N + PSTAT.X] (write-only for the sim)
export const PSTAT = {
  GOALS: 0, ASSISTS: 1, SHOTS: 2, PASSES: 3, PASS_OK: 4, TACKLES: 5, INTERCEPTS: 6, SAVES: 7, LOST: 8,
};
export const PSTAT_N = 9;
// Animation frame columns in a player sheet (must match procgen.js FR)
export const FRAME = { IDLE: 0, RUN: 2, KICK: 6, TACKLE: 8, CELE: 10 };

// Not for per-tick code: a number returned from a call the engine has not inlined is
// boxed on the heap. The sim writes Math.min(Math.max(v, a), b) in place instead.
export function clamp(v, a, b) { return v < a ? a : v > b ? b : v; }

export function ownGoalX(team) { return team.side > 0 ? FIELD.x0 : FIELD.x1; }
export function oppGoalX(team) { return team.side > 0 ? FIELD.x1 : FIELD.x0; }

// Is `o` (anything with x, y) inside the D in front of `team`'s own goal?
// (Takes the object, not its coordinates: fractional arguments get boxed by the engine.)
export function inOwnArea(team, o) {
  const dx = o.x - ownGoalX(team), dy = o.y - FIELD.cy;
  return dx * dx + dy * dy < AREA_R * AREA_R;
}

export function emit(m, type, a, x, y) {
  const e = m.ev;
  if (e.n >= e.type.length) return;
  e.type[e.n] = type; e.a[e.n] = a; e.x[e.n] = x; e.y[e.n] = y;
  e.n++;
}
