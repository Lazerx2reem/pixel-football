// Fouls, free kicks and penalties per match (docs/specs/phase6-5-fouls.md section 6): whole
// CPU v CPU matches with the createMatch option `fouls` on, no human at the controls.
//   node tools/fouls_measure.mjs [matches=300]          (npm run measure:fouls)
// Rows:
//   CPU v CPU with the stock profiles (src/config.js AI): easy v easy, NORMAL v NORMAL (the
//   tuning target: about 1.5-4 fouls a match and a penalty every 5-10 matches), hard v hard;
//   club matches as the game builds them (src/teams/teams.js matchSpec / matchOpts) at ROOKIE,
//   NORMAL and EXPERT, the human side played by the AI with its mate profile (the proxy of
//   tools/difficulty_calibrate.mjs; 3-star mirrors and 5 v 1 star pairs both ways).
// Per row: fouls a match (slides / standing challenges from behind), the share of matches with
// none, free kicks, penalties a match (one every n matches), penalty kicks scored / saved /
// missed, and goals a match; then the free kicks' "instant goals" (docs/specs/prio-3-free-kicks.md):
// goals within FAST seconds of a free kick's play resuming (the DEAD -> PLAY of a free kick), by the
// kicking side and against it, and per 100 free kicks, plus the seconds from the foul to play
// resuming. Seeds 7000 + i * 7919. Not a pass / fail: the NORMAL row says
// whether it is inside the target band. (The CPU shoots from range and its keeper claims most
// balls in his D, so CPU v CPU penalties stay far rarer than the spec's one in 5-10 matches,
// whatever the constants: see the spec's "Decisions taken". The dribbler row is the human case.)

import { createMatch, stepMatch, makeInputSlot } from '../src/sim/match.js';
import { ST, EV, PS, oppGoalX } from '../src/sim/defs.js';
import { FIELD } from '../src/config.js';
import * as T from '../src/teams/teams.js';

const N = Number.parseInt(process.argv[2], 10) > 0 ? Number.parseInt(process.argv[2], 10) : 300;
const GUARD = 60 * 900;
const FAST = 5;                // s: a goal this soon after a free kick resumes play is an "instant goal"
const FAST_TICKS = FAST * 60;
const MIRRORS = [3, 11], PAIRS = [[0, 7], [8, 15]];

function clubOpts(level, i, seed) {
  const k = i % 4, j = (i >> 2) & 1;
  let h, a;
  if (k < 2) { h = MIRRORS[k]; a = MIRRORS[k]; } else { const [s, w] = PAIRS[j]; [h, a] = k === 2 ? [s, w] : [w, s]; }
  const spec = T.matchSpec(T.defaultEdits(), h, a, [true, false], level, seed);
  const o = T.matchOpts(spec, null, null, false);
  return o;
}

// The dribbler: a stand-in for a human who runs the ball into the box (the CPU shoots from
// range and seldom carries it into the D). 1 PLAYER v the CPU at NORMAL, auto-switch on; on the
// ball he sprints at the middle of the goal and shoots inside DRIB_SHOOT of the goal line, off
// it he runs at the ball. Only its penalties for side 0 say something; the rest is a scripted pad.
// At his own free kick, once it can be taken (the ball at his feet in the dead ball), he shoots
// for goal with a near-full charge inside FK_SHOOT px of it, else he passes forward.
const DRIB_SHOOT = 22, FK_SHOOT = 150;
function dribble(m, s) {
  const t = m.teams[0], p = t.players[t.selected], b = m.ball;
  s.passPressed = false; s.sprintPressed = false;
  if (m.state === ST.DEAD && m.restart.kind === 1 && b.owner === p) {
    const gx = oppGoalX(t), dx = gx - p.x, dy = FIELD.cy - p.y, d = Math.sqrt(dx * dx + dy * dy) || 1;
    s.mx = dx / d; s.my = dy / d; s.sprint = false; s.shootPressed = false;
    if (d < FK_SHOOT) s.shoot = !(p.charging && p.charge >= 0.8);
    else { s.shoot = false; s.passPressed = true; }
    return;
  }
  const shot = s.shoot; s.shoot = false; s.shootPressed = false;
  let tx = b.x, ty = b.y;
  if (b.owner === p) {
    tx = oppGoalX(t); ty = FIELD.cy;
    if (Math.abs(tx - p.x) < DRIB_SHOOT && !shot) { s.shoot = true; s.shootPressed = true; }
  }
  const dx = tx - p.x, dy = ty - p.y, d = Math.sqrt(dx * dx + dy * dy) || 1;
  s.mx = dx / d; s.my = dy / d; s.sprint = b.owner === p;
}

function measure(make, drib) {
  const r = { n: 0, fouls: 0, slide: 0, stand: 0, none: 0, fk: 0, pens: 0, scored: 0, saved: 0, missed: 0, goals: 0,
    fkTaken: 0, fastFor: 0, fastAgainst: 0, gapTicks: 0 };
  for (let i = 0; i < N; i++) {
    const seed = 7000 + i * 7919;
    const o = make(i, seed);
    o.fouls = true;
    const m = createMatch(o);
    let g = 0, fouls = 0, last = m.state, shot = -1, taker = null, open = false;
    // the free kick being followed: its kicking side, the tick play resumed (-1 none), the foul's tick
    let fkTeam = -1, fkAt = -1, foulAt = -1, lastKind = 0, fkSide = -1;
    while (m.state !== ST.FULLTIME && g++ < GUARD) {
      if (m.state === ST.HALFTIME) m.skip = true;
      if (drib) dribble(m, o.ctrl0);
      stepMatch(m);
      for (let k = 0; k < m.ev.n; k++) {
        const t = m.ev.type[k];
        if (t === EV.FOUL) {
          fouls++;
          if (m.players[m.ev.a[k]].state === PS.SLIDE) r.slide++; else r.stand++;
          if (m.restart.kind === 2) r.pens++; else { r.fk++; foulAt = m.tick; fkSide = m.restart.team; }
        } else if (t === EV.GOAL && fkAt >= 0 && m.tick - fkAt <= FAST_TICKS) {
          if (m.ev.a[k] === fkTeam) r.fastFor++; else r.fastAgainst++;
          fkAt = -1;
        }
        if (t === EV.GOAL && open && m.ball.shotId === shot && m.ball.lastTouch === taker) { r.scored++; open = false; }
      }
      // a free kick resumes play (DEAD with restart.kind 1 the tick before -> PLAY)
      if (last === ST.DEAD && lastKind === 1 && m.state === ST.PLAY) {
        r.fkTaken++; fkAt = m.tick; fkTeam = fkSide;
        if (foulAt >= 0) r.gapTicks += m.tick - foulAt;
      }
      if (fkAt >= 0 && m.tick - fkAt > FAST_TICKS) fkAt = -1;
      lastKind = m.restart.kind;
      // a penalty kick: struck (PENALTY -> PLAY), then scored (above) or not once its flight ends
      if (last === ST.PENALTY && m.state === ST.PLAY) { open = true; shot = m.pk.shot; taker = m.pk.taker; }
      if (open && !m.pk.flight && m.state !== ST.GOAL) {
        open = false;
        if (m.ball.lastTouch === m.pk.keeper) r.saved++; else r.missed++;
      }
      if (open && m.state === ST.GOAL) open = false;
      last = m.state;
    }
    r.n++; r.fouls += fouls; if (fouls === 0) r.none++;
    r.goals += m.score[0] + m.score[1];
  }
  return r;
}

const f2 = (v) => v.toFixed(2);
function line(name, r) {
  const fpm = r.fouls / r.n, ppm = r.pens / r.n, kicks = r.scored + r.saved + r.missed;
  const every = r.pens > 0 ? `1 every ${(r.n / r.pens).toFixed(1)} matches` : 'none';
  return `${name.padEnd(22)} fouls ${f2(fpm)}/match (slides ${f2(r.slide / r.n)}, standing ${f2(r.stand / r.n)}; ` +
    `${(100 * r.none / r.n).toFixed(0)}% of matches none), free kicks ${f2(r.fk / r.n)}, penalties ${f2(ppm)}/match (${every}; ` +
    `${r.scored} scored, ${r.saved} saved, ${r.missed} missed of ${kicks}), goals ${f2(r.goals / r.n)}/match\n` +
    `${''.padEnd(22)} free kicks taken ${r.fkTaken}, goals within ${FAST} s of one: ${r.fastFor} by the kicking side, ${r.fastAgainst} against ` +
    `(${r.fkTaken ? (100 * r.fastFor / r.fkTaken).toFixed(1) : '-'} / ${r.fkTaken ? (100 * r.fastAgainst / r.fkTaken).toFixed(1) : '-'} per 100 free kicks), ` +
    `foul to play ${r.fkTaken ? (r.gapTicks / r.fkTaken / 60).toFixed(2) : '-'} s`;
}

const t0 = Date.now();
console.log(`fouls on, ${N} whole matches per row, no human at the controls`);
const rows = [
  ['CPU easy v easy', (i, seed) => ({ mode: 'demo', seed, skills: ['easy', 'easy'] })],
  ['CPU NORMAL v NORMAL', (i, seed) => ({ mode: 'demo', seed })],
  ['CPU hard v hard', (i, seed) => ({ mode: 'demo', seed, skills: ['hard', 'hard'] })],
  ['1P dribbler v NORMAL', (i, seed) => ({ mode: '1p', seed, ctrl0: makeInputSlot(), autoSwitch: [true, false] }), true],
  ['club ROOKIE (proxy)', (i, seed) => clubOpts(0, i, seed)],
  ['club NORMAL (proxy)', (i, seed) => clubOpts(2, i, seed)],
  ['club EXPERT (proxy)', (i, seed) => clubOpts(4, i, seed)],
];
for (const [name, make, drib] of rows) {
  const r = measure(make, drib);
  let tag = '';
  if (name === 'CPU NORMAL v NORMAL') {
    const fpm = r.fouls / r.n, ppm = r.pens / r.n;
    tag = `  [fouls ${fpm >= 1.5 && fpm <= 4 ? 'inside' : 'OUTSIDE'} the 1.5-4 band; penalties ${ppm >= 0.1 && ppm <= 0.2 ? 'inside' : 'outside'} 0.1-0.2]`;
  }
  console.log(line(name, r) + tag);
}
console.log(`${((Date.now() - t0) / 1000).toFixed(1)} s`);
