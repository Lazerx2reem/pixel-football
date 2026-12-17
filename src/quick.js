// Quick matches: PLAY NOW (docs/specs/phase8-1-quick-matches.md). Pure, no DOM; runs under Node
// (tools/quick_measure.mjs builds its matches with the same functions as the game).
//
// A quick match is a 1 PLAYER club match against the CPU with the engine's opt-in `quick` (one
// period of QUICK.seconds, golden goal, then the shoot-out) and, for 3V3 / 1V1, `small`. It is
// never in the records or the achievements (as challenges), never online.
//
// API:
//   FORMATS = [{ id, label, small, row }]   5V5 (small 0), 3V3 (small 2), 1V1 (small 1); the
//                                      settings' quickFormat is an index into it. row: the title's
//                                      PLAY NOW row offers it (1V1 does not: it missed its targets
//                                      in npm run measure:quick, docs/specs/phase8-1-quick-matches.md)
//   rowFormat(s) -> index              the settings' quickFormat when the row offers it, else 0
//   nextFormat(fmt, dir) -> index      the next format the row offers after fmt (dir 1) or
//                                      before it (dir -1), wrapping
//   QUICK_HOME = 3                     HOLLOWMEAD TOWN (3 stars): the club before the first
//                                      kick-off as player 1 (settings.quickClub -1)
//   quickClub(s) -> club id            the settings' last club kicked off with as player 1, or
//                                      QUICK_HOME
//   quickOpponent(home, seed, not) -> id   random (from the seed), within 1 star of home, never
//                                      home, and not `not` (the last opponent: PLAY AGAIN) when
//                                      another is there
//   quickLevel(s, played) -> 0..4      the title's DIFFICULTY (s.difficulty); a newcomer plays
//                                      ROOKIE (0) until one of: s.diffChosen (a DIFFICULTY was
//                                      chosen), played (a match in the records), s.quickWon (a
//                                      quick match won)
//   quickSpec(edits, home, away, level, seed) -> Teams.matchSpec (the human on the home side,
//                                      engine team 0) | null
//   quickOpts(spec, slot, fmt, s) -> createMatch options: matchOpts (mateDefend; auto-switch from
//                                      s.autoSwitch) plus feel, celebrate, quick, small (FORMATS[fmt])
//                                      and fouls (s.fouls). No stamina, tactics or bench. The
//                                      caller adds the weather (it needs the conditions too).
//   quickWon(m) -> bool                the human side (engine team 0) won it (a golden goal or the
//                                      shoot-out included); call at match over

import { TEAM_CLUBS } from './teams/data.js';
import * as Teams from './teams/teams.js';

export const FORMATS = [
  { id: '5v5', label: '5V5', small: 0, row: true },
  { id: '3v3', label: '3V3', small: 2, row: true },
  { id: '1v1', label: '1V1', small: 1, row: false },
];

export function rowFormat(s) {
  const f = s && Number.isInteger(s.quickFormat) ? s.quickFormat : 0;
  return f >= 0 && f < FORMATS.length && FORMATS[f].row ? f : 0;
}

export function nextFormat(fmt, dir) {
  const n = FORMATS.length;
  let f = fmt >= 0 && fmt < n ? fmt : 0;
  for (let k = 0; k < n; k++) {
    f = (f + (dir < 0 ? n - 1 : 1)) % n;
    if (FORMATS[f].row) return f;
  }
  return 0;
}

export const QUICK_HOME = 3;

export function quickClub(s) {
  const c = s && Number.isInteger(s.quickClub) ? s.quickClub : -1;
  return c >= 0 && c < TEAM_CLUBS.length ? c : QUICK_HOME;
}

export function quickOpponent(home, seed, not) {
  const st = TEAM_CLUBS[home].stars, pool = [];
  for (const c of TEAM_CLUBS) if (c.id !== home && c.id !== not && Math.abs(c.stars - st) <= 1) pool.push(c.id);
  if (pool.length === 0 && not !== undefined) return quickOpponent(home, seed);
  // (a mixed seed: consecutive seeds must not walk the pool in order)
  const h = Math.imul((seed | 0) ^ 0x9e3779b9, 0x85ebca6b) >>> 0;
  return pool[((h ^ (h >>> 13)) >>> 0) % pool.length];
}

export function quickLevel(s, played) {
  const d = s && Number.isInteger(s.difficulty) && s.difficulty >= 0 && s.difficulty < Teams.LEVELS.length ? s.difficulty : 2;
  if (s && (s.diffChosen === true || s.quickWon === true)) return d;
  return played ? d : 0;
}

export function quickSpec(edits, home, away, level, seed) {
  return Teams.matchSpec(edits, home, away, [true, false], level, seed);
}

export function quickOpts(spec, slot, fmt, s) {
  const o = Teams.matchOpts(spec, slot, null, !!(s && s.autoSwitch === true));
  o.feel = true;                          // space on the ball and passing (config FEEL)
  o.celebrate = true;                     // goal celebrations
  o.quick = true;                         // one period, golden goal, the shoot-out
  const f = FORMATS[fmt] || FORMATS[0];
  if (f.small !== 0) o.small = f.small;   // 3V3 / 1V1
  if (s && s.fouls === true) o.fouls = true;   // FOULS setting
  return o;
}

export function quickWon(m) {
  if (m.score[0] !== m.score[1]) return m.score[0] > m.score[1];
  return m.pensDone && m.pensScore[0] > m.pensScore[1];
}
