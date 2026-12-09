// Team-AI shape measure (docs/specs/prio-2-team-ai.md): support runs, defenders stepping up and
// holding the back, and loose balls being claimed. Plays whole seeded matches headless and prints
// one row per scenario and side.
//   node tools/support_measure.mjs [matchesPerRow=40]
//
// Scenarios (all CLEAR, no fouls / stamina / tactics):
//   demo        CPU v CPU, the attract mode (both sides 'normal')
//   club proxy  HOL v HOL (3 stars) at NORMAL, the human side played entirely by the AI with its
//               mateProfile (the calibration's proxy): side 0 = mates, side 1 = CPU
//   club casual the same club match as the game ships it (mateProfile + mateDefend + autoSwitch +
//               feel) with tools/sim_matches.mjs's 'casual' bot on the pad
//   club idle   the same with nobody at the pad (only the AI mates play for side 0)
// Measured only in open play (ST.PLAY). adv = a player's or the ball's progress from his own goal
// line toward the other one, 0..1 of the pitch length.
//   support   the side has the ball, its carrier an outfielder past halfway (adv >= 0.5):
//             "ahead" = mean number of outfield mates within 120 px of the carrier and level with
//             or ahead of him (adv >= his - 15 px); ">=2" the share of those ticks with two or more;
//             "box" = share of final-third ticks (carrier adv >= 0.67) with a mate within 75 px of
//             the goal he attacks; "bunch" = share of the ticks the carrier has held it 0.6 s or
//             more (the players have had time to spread) with two of the side's outfielders
//             within 22 px of each other.
//   defenders "def adv" = the mean adv of the side's defenders (slots 1 and 2, not the carrier)
//             in those ticks; "slope" = least-squares slope of the defenders' mean adv on the
//             ball's adv over every tick the side has the ball (how far they move up with it);
//             "back" = share of support ticks with an outfield mate >= 67 px behind the carrier
//             (one covering player); "depth" = the mean distance (px) the deepest outfield mate
//             is behind the carrier.
//   holding   the other side has the ball in this side's half. Goal side = nearer the centre of
//             this side's goal (between it and the goal, not only nearer the goal line).
//             "goalside" = share of ticks with this side's two outfielders nearest its goal both
//             goal side of the ball; "free run" = share of ticks with an opposing outfielder (not
//             the carrier) goal side of the ball and no outfielder of this side within 40 px of
//             him and goal side of him.
//   loose     "claim" = the mean time (s) from the ball coming loose to someone owning it, over
//             episodes that end with an owner; ">1.5s" the share of those longer than 1.5 s;
//             "sit" = seconds per match the ball lies loose, slow (< 30 px/s) and on the ground,
//             with no pass on; "chase" = share of slow-loose ticks (< 60 px/s, no pass on) where
//             this side's nearest outfielder that no human plays is within 9 px of the ball or
//             running at it (>= 35 px/s toward it), or a close second (within 1.5 x his distance
//             + 10 px: the AI picks its chaser by the time to meet a moving ball), or a human's
//             player nearer it is.
// Exit 0 always (information). tools/engine_test.mjs check (x) imports playShape / newAcc and
// reads the same numbers.

import { createMatch, stepMatch, makeInputSlot } from '../src/sim/match.js';
import { ST, PS, ownGoalX, oppGoalX } from '../src/sim/defs.js';
import { FIELD, DT } from '../src/config.js';
import * as T from '../src/teams/teams.js';
import { fileURLToPath } from 'node:url';

const W = FIELD.w;

function makeBot() { return { chargeT: 0, want: 0, switchCd: 0 }; }
// tools/difficulty_calibrate.mjs driveBot (= sim_matches 'casual': runs at goal and shoots,
// switches by hand); null bot = idle pad.
export function driveBot(m, slot, bot) {
  slot.mx = 0; slot.my = 0; slot.pass = false; slot.shoot = false; slot.sprint = false;
  slot.passPressed = false; slot.shootPressed = false; slot.sprintPressed = false;
  if (bot === null) return;
  if (m.state !== ST.PLAY) { bot.chargeT = 0; return; }
  const team = m.teams[0], opp = m.teams[1], p = team.players[team.selected], b = m.ball;
  bot.switchCd -= DT;
  const gx = oppGoalX(team), gy = FIELD.cy;
  if (b.owner === p) {
    const D = Math.hypot(gx - p.x, gy - p.y);
    let near = 1e9, no = null;
    for (const o of opp.players) { const d = Math.hypot(o.x - p.x, o.y - p.y); if (d < near) { near = d; no = o; } }
    if (bot.chargeT > 0 || D < 80) {
      if (bot.chargeT === 0) bot.want = 0.2 + 0.3 * ((m.tick * 2654435761 >>> 0) / 4294967296);
      bot.chargeT += DT;
      slot.mx = team.side; slot.my = 0;
      if (bot.chargeT < bot.want) slot.shoot = true; else bot.chargeT = 0;
      return;
    }
    let dx = gx - p.x, dy = (gy - p.y) * 0.4;
    const dl = Math.hypot(dx, dy) || 1; dx /= dl; dy /= dl;
    if (no && near < 30) {
      const ax = p.x - no.x, ay = p.y - no.y, al = Math.hypot(ax, ay) || 1;
      dx += (ax / al) * 0.9; dy += (ay / al) * 0.9;
    }
    slot.mx = dx; slot.my = dy; slot.sprint = near > 22;
    return;
  }
  bot.chargeT = 0;
  const lead = Math.min(0.35, Math.hypot(b.x - p.x, b.y - p.y) / 120);
  const tx = b.x + b.vx * lead, ty = b.y + b.vy * lead;
  const dx = tx - p.x, dy = ty - p.y, d = Math.hypot(dx, dy) || 1;
  slot.mx = dx / d; slot.my = dy / d; slot.sprint = true;
  const theirs = b.owner === null || b.owner.team !== team;
  if (theirs && bot.switchCd <= 0) {
    let best = team.selected, bd = d;
    for (let i = 1; i < 5; i++) { const q = team.players[i]; const dd = Math.hypot(q.x - b.x, q.y - b.y); if (dd < bd - 14) { bd = dd; best = i; } }
    if (best !== team.selected) { slot.passPressed = true; bot.switchCd = 0.5; }
  }
}

export function newAcc() {
  return {
    supT: 0, ahead: 0, ahead2: 0, ftT: 0, box: 0, bunch: 0, setT: 0, defAdv: 0, defN: 0, back: 0, depth: 0,
    sx: 0, sy: 0, sxx: 0, sxy: 0, sn: 0,
    holdT: 0, goalside: 0, freeRun: 0,
    slowT: 0, chase: 0,
  };
}
const adv = (team, x) => (x - ownGoalX(team)) * team.side / W;
const humanP = (team, p) => (team.ctrl !== null && team.players[team.selected] === p) ||
  (team.h2.ctrl !== null && team.players[team.h2.selected] === p);

function going(p, b, d) {
  return d < 9 || (p.vx * (b.x - p.x) + p.vy * (b.y - p.y)) / (d || 1) >= 35;
}

function sample(m, t, A) {
  const team = m.teams[t], opp = m.teams[1 - t], b = m.ball, o = b.owner;
  const ps = team.players;
  if (o !== null && o.team === team) {
    const ba = adv(team, b.x);
    let dsum = 0, dn = 0;
    for (let i = 1; i < 3; i++) if (ps[i] !== o) { dsum += adv(team, ps[i].x); dn++; }
    if (dn > 0) { const y = dsum / dn; A.sx += ba; A.sy += y; A.sxx += ba * ba; A.sxy += ba * y; A.sn++; }
    if (!o.keeper && adv(team, o.x) >= 0.5) {
      const oa = adv(team, o.x);
      A.supT++;
      let ah = 0, deepest = 1e9, minPair = 1e9;
      for (let i = 1; i < 5; i++) {
        const p = ps[i];
        for (let j = i + 1; j < 5; j++) { const d = Math.hypot(p.x - ps[j].x, p.y - ps[j].y); if (d < minPair) minPair = d; }
        if (p === o) continue;
        const pa = adv(team, p.x);
        if (pa >= oa - 15 / W && Math.hypot(p.x - o.x, p.y - o.y) < 120) ah++;
        if (pa < deepest) deepest = pa;
      }
      A.ahead += ah; if (ah >= 2) A.ahead2++;
      if (o.ai.holdT >= 0.6) { A.setT++; if (minPair < 22) A.bunch++; }
      if (deepest <= oa - 67 / W) A.back++;
      A.depth += (oa - deepest) * W;
      if (dn > 0) { A.defAdv += dsum / dn; A.defN++; }
      if (oa >= 0.67) {
        A.ftT++;
        const gx = oppGoalX(team);
        for (let i = 1; i < 5; i++) { const p = ps[i]; if (p !== o && Math.hypot(p.x - gx, p.y - FIELD.cy) < 75) { A.box++; break; } }
      }
    }
  } else if (o !== null && adv(team, b.x) <= 0.5) {
    A.holdT++;
    const gx = ownGoalX(team), gd = (x, y) => Math.hypot(x - gx, y - FIELD.cy);
    const ba = gd(b.x, b.y);
    let a1 = 1e9, a2 = 1e9;
    for (let i = 1; i < 5; i++) {
      const a = gd(ps[i].x, ps[i].y);
      if (a < a1) { a2 = a1; a1 = a; } else if (a < a2) a2 = a;
    }
    if (a2 < ba) A.goalside++;
    let free = false;
    for (let j = 1; j < 5 && !free; j++) {
      const q = opp.players[j];
      if (q === o) continue;
      const qa = gd(q.x, q.y);
      if (qa >= ba) continue;
      let marked = false;
      for (let i = 1; i < 5; i++) {
        const p = ps[i];
        if (gd(p.x, p.y) < qa && Math.hypot(p.x - q.x, p.y - q.y) < 40) { marked = true; break; }
      }
      if (!marked) free = true;
    }
    if (free) A.freeRun++;
  } else if (o === null && m.passTarget === null) {
    const sp = Math.hypot(b.vx, b.vy);
    if (sp < 60 && b.z < 4) {
      let best = null, bd = 1e9;
      for (let i = 1; i < 5; i++) {
        const p = ps[i];
        if (p.off || p.state !== PS.NORMAL || humanP(team, p)) continue;
        const d = Math.hypot(p.x - b.x, p.y - b.y);
        if (d < bd) { bd = d; best = p; }
      }
      if (best !== null) {
        A.slowT++;
        let ok = going(best, b, bd);
        // a close second (the AI picks its chaser by the time to meet a moving ball, not by
        // distance), or a human's player nearer the ball, running at it counts too
        for (let i = 1; i < 5 && !ok; i++) {
          const p = ps[i];
          if (p.off || p.state !== PS.NORMAL) continue;
          const d = Math.hypot(p.x - b.x, p.y - b.y);
          if ((humanP(team, p) ? d < bd : d <= bd * 1.5 + 10) && going(p, b, d)) ok = true;
        }
        if (ok) A.chase++;
      }
    }
  }
}

// One whole match of a scenario ('demo' | 'proxy' | 'casual' | 'idle'), match number i (its seed).
export function playShape(kind, i) {
  let m, slot = null, bot = null;
  if (kind === 'demo') {
    m = createMatch({ mode: 'demo', seed: 55 + i * 104729 });
  } else {
    const e = T.defaultEdits();
    const spec = T.matchSpec(e, 3, 3, [true, false], 2, 5000 + i * 7919);
    if (kind !== 'proxy') slot = makeInputSlot();
    const o = T.matchOpts(spec, slot, null, kind !== 'proxy');
    if (kind !== 'proxy') o.feel = true;
    m = createMatch(o);
    if (kind === 'casual') bot = makeBot();
  }
  const A = [newAcc(), newAcc()];
  let looseT = -1, claimN = 0, claimS = 0, claimLong = 0, sit = 0, guard = 0;
  while (m.state !== ST.FULLTIME) {
    if (m.state === ST.HALFTIME) m.skip = true;
    if (slot !== null) driveBot(m, slot, bot);
    stepMatch(m);
    if (++guard > 60 * 900) throw new Error('match did not finish');
    if (m.state !== ST.PLAY) { looseT = -1; continue; }
    const b = m.ball;
    if (b.owner === null) {
      if (looseT < 0) looseT = 0; else looseT += DT;
      if (m.passTarget === null && b.z < 1 && Math.hypot(b.vx, b.vy) < 30) sit += DT;
    } else if (looseT >= 0) {
      claimN++; claimS += looseT; if (looseT > 1.5) claimLong++;
      looseT = -1;
    }
    sample(m, 0, A[0]); sample(m, 1, A[1]);
  }
  return { A, claimN, claimS, claimLong, sit, goals: m.score[0] + m.score[1], shots: m.shots[0] + m.shots[1] };
}

export function addAcc(a, b) { for (const k in a) a[k] += b[k]; }
export function slopeOf(A) { return (A.sn * A.sxy - A.sx * A.sy) / (A.sn * A.sxx - A.sx * A.sx); }
const pc = (n, d) => (d ? (100 * n / d).toFixed(1) + '%' : '-');

if (process.argv[1] && fileURLToPath(import.meta.url) === process.argv[1]) main();

function main() {
const N = parseInt(process.argv.find(a => /^\d+$/.test(a)) || '40', 10);
console.log(`team-AI shape, ${N} matches per row (docs/specs/prio-2-team-ai.md; see the header for each column)`);
console.log('row                  ahead  >=2    box    bunch  def adv slope  back   depth | goalside free run | chase  | claim  >1.5s  sit/match | goals shots');
const t0 = Date.now();
for (const kind of ['demo', 'proxy', 'casual', 'idle']) {
  const S = [newAcc(), newAcc()];
  let claimN = 0, claimS = 0, claimLong = 0, sit = 0, goals = 0, shots = 0;
  for (let i = 0; i < N; i++) {
    const r = playShape(kind, i);
    addAcc(S[0], r.A[0]); addAcc(S[1], r.A[1]);
    claimN += r.claimN; claimS += r.claimS; claimLong += r.claimLong; sit += r.sit; goals += r.goals; shots += r.shots;
  }
  const rows = kind === 'demo' ? [['demo (both sides)', (() => { const s = newAcc(); addAcc(s, S[0]); addAcc(s, S[1]); return s; })()]]
    : [[`${kind}: mates side`, S[0]], [`${kind}: CPU side`, S[1]]];
  for (const [name, A] of rows) {
    const slope = slopeOf(A);
    console.log(`${name.padEnd(20)} ${(A.ahead / A.supT).toFixed(2).padStart(5)}  ${pc(A.ahead2, A.supT).padStart(6)} ${pc(A.box, A.ftT).padStart(6)} ${pc(A.bunch, A.setT).padStart(6)}` +
      `  ${(A.defAdv / A.defN).toFixed(3)}  ${slope.toFixed(2).padStart(5)} ${pc(A.back, A.supT).padStart(6)} ${(A.depth / A.supT).toFixed(0).padStart(5)}` +
      ` | ${pc(A.goalside, A.holdT).padStart(7)}  ${pc(A.freeRun, A.holdT).padStart(6)} | ${pc(A.chase, A.slowT).padStart(6)} |` +
      ` ${(claimS / claimN).toFixed(2).padStart(5)}  ${pc(claimLong, claimN).padStart(6)} ${(sit / N).toFixed(2).padStart(6)} s  | ${(goals / N).toFixed(2)} ${(shots / N).toFixed(1)}`);
  }
}
console.log(`${((Date.now() - t0) / 1000).toFixed(1)} s`);
}
