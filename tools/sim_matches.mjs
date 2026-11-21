// Headless balance test: plays whole matches in Node with no rendering.
//   node tools/sim_matches.mjs [matchesPerCase]
//
// The "human" side is driven through the real input slot (same path as the
// keyboard) by scripted stand-ins of different ability:
//   idle   - never touches the controls            (every difficulty must be losable)
//   casual - runs at goal and shoots, no passing   (rough beginner)
//   sharp  - passes, picks corners, tackles        (every difficulty must be winnable)
// Exits non-zero if a difficulty is not both winnable and losable, or on NaN.

import { createMatch, stepMatch, makeInputSlot } from '../src/sim/match.js';
import { ST, PS, oppGoalX } from '../src/sim/defs.js';
import { FIELD, GOAL, DT } from '../src/config.js';

const N = parseInt(process.argv[2] || '40', 10);

function makeBot(level) {
  return { level, chargeT: 0, want: 0, tackleCd: 0, switchCd: 0, passCd: 0 };
}

function driveBot(m, slot, bot) {
  slot.mx = 0; slot.my = 0; slot.pass = false; slot.shoot = false; slot.sprint = false;
  slot.passPressed = false; slot.shootPressed = false; slot.sprintPressed = false;
  if (bot.level === 'idle' || m.state !== ST.PLAY) { bot.chargeT = 0; return; }
  const team = m.teams[0], opp = m.teams[1], p = team.players[team.selected], b = m.ball;
  const sharp = bot.level === 'sharp';
  bot.tackleCd -= DT; bot.switchCd -= DT; bot.passCd -= DT;
  const gx = oppGoalX(team), gy = FIELD.cy;

  if (b.owner === p) {
    const D = Math.hypot(gx - p.x, gy - p.y);
    let near = 1e9, no = null;
    for (const o of opp.players) { const d = Math.hypot(o.x - p.x, o.y - p.y); if (d < near) { near = d; no = o; } }
    if (bot.chargeT > 0 || D < (sharp ? 105 : 80)) {
      // charge and shoot; the sharp bot aims for the corner away from the keeper
      if (bot.chargeT === 0) bot.want = sharp ? 0.32 : 0.2 + 0.3 * m.rng.next();
      bot.chargeT += DT;
      const k = opp.players[0];
      slot.mx = team.side;
      slot.my = sharp ? (k.y > gy ? -1 : 1) : 0;
      if (bot.chargeT < bot.want) slot.shoot = true;
      else bot.chargeT = 0;        // release this tick
      return;
    }
    // dribble at goal, veer away from the nearest defender
    let dx = gx - p.x, dy = (gy - p.y) * 0.4;
    const dl = Math.hypot(dx, dy) || 1; dx /= dl; dy /= dl;
    if (no && near < 30) {
      const ax = p.x - no.x, ay = p.y - no.y, al = Math.hypot(ax, ay) || 1;
      dx += (ax / al) * 0.9; dy += (ay / al) * 0.9;
    }
    slot.mx = dx; slot.my = dy; slot.sprint = near > 22;
    if (sharp && near < 16 && bot.passCd <= 0) { slot.passPressed = true; bot.passCd = 0.4; }
    return;
  }
  bot.chargeT = 0;
  // chase the ball (what the player can see on screen: its current position + velocity)
  const lead = Math.min(0.35, Math.hypot(b.x - p.x, b.y - p.y) / 120);
  const tx = b.x + b.vx * lead, ty = b.y + b.vy * lead;
  const dx = tx - p.x, dy = ty - p.y, d = Math.hypot(dx, dy) || 1;
  slot.mx = dx / d; slot.my = dy / d; slot.sprint = true;
  const theirs = b.owner === null || b.owner.team !== team;
  if (theirs && bot.switchCd <= 0) {
    // switch if a team-mate is clearly closer
    let best = team.selected, bd = d;
    for (let i = 1; i < 5; i++) { const q = team.players[i]; const dd = Math.hypot(q.x - b.x, q.y - b.y); if (dd < bd - 14) { bd = dd; best = i; } }
    if (best !== team.selected) { slot.passPressed = true; bot.switchCd = 0.5; }
  }
  if (sharp && b.owner && b.owner.team !== team && d < 18 && d > 7 && bot.tackleCd <= 0) {
    slot.sprintPressed = true; bot.tackleCd = 1.2;
  }
}

function play(seed, difficulty, level, mode) {
  const slot = makeInputSlot();
  const bot = makeBot(level);
  const m = createMatch({ mode: mode || '1p', difficulty, seed, ctrl0: slot });
  let ticks = 0, poss = 0, live = 0;
  while (m.state !== ST.FULLTIME) {
    if (m.state === ST.HALFTIME) m.skip = true;
    driveBot(m, slot, bot);
    stepMatch(m);
    ticks++;
    if (m.state === ST.PLAY && m.ball.owner) { live++; if (m.ball.owner.team.idx === 0) poss++; }
    const b = m.ball;
    if (!(Number.isFinite(b.x) && Number.isFinite(b.y) && Number.isFinite(b.z))) throw new Error(`NaN ball at tick ${ticks} seed ${seed}`);
    for (const p of m.players) if (!(Number.isFinite(p.x) && Number.isFinite(p.y))) throw new Error(`NaN player at tick ${ticks} seed ${seed}`);
    if (ticks > 60 * 600) throw new Error(`match did not finish (state ${m.state}, seed ${seed})`);
  }
  return { gf: m.score[0], ga: m.score[1], sf: m.shots[0], sa: m.shots[1], poss: live ? poss / live : 0, ticks };
}

let failed = false;
const t0 = performance.now();
let totalTicks = 0;
const table = {};
for (const difficulty of ['easy', 'normal', 'hard']) {
  for (const level of ['idle', 'casual', 'sharp']) {
    let w = 0, d = 0, l = 0, gf = 0, ga = 0, sf = 0, sa = 0, poss = 0;
    for (let i = 0; i < N; i++) {
      const r = play(1000 + i * 7919 + difficulty.length * 31, difficulty, level);
      totalTicks += r.ticks;
      if (r.gf > r.ga) w++; else if (r.gf < r.ga) l++; else d++;
      gf += r.gf; ga += r.ga; sf += r.sf; sa += r.sa; poss += r.poss;
    }
    table[`${difficulty}/${level}`] = { w, d, l };
    console.log(`${difficulty.padEnd(6)} vs ${level.padEnd(6)}  W/D/L ${String(w).padStart(3)}/${String(d).padStart(3)}/${String(l).padStart(3)}` +
      `   goals ${(gf / N).toFixed(2)}-${(ga / N).toFixed(2)}   shots ${(sf / N).toFixed(1)}-${(sa / N).toFixed(1)}   poss ${(100 * poss / N).toFixed(0)}%`);
  }
}
// CPU vs CPU sanity (attract mode)
{
  let g = 0, s = 0;
  for (let i = 0; i < N; i++) { const r = play(55 + i * 104729, 'normal', 'idle', 'demo'); g += r.gf + r.ga; s += r.sf + r.sa; totalTicks += r.ticks; }
  console.log(`demo (cpu v cpu): ${(g / N).toFixed(2)} goals, ${(s / N).toFixed(1)} shots per match`);
}
const ms = performance.now() - t0;
console.log(`${totalTicks} ticks in ${ms.toFixed(0)} ms  (${(ms * 1000 / totalTicks).toFixed(2)} us/tick)`);

for (const difficulty of ['easy', 'normal', 'hard']) {
  const winnable = table[`${difficulty}/sharp`].w > 0;
  const losable = table[`${difficulty}/idle`].l > 0;
  console.log(`${difficulty}: winnable=${winnable} losable=${losable}`);
  if (!winnable || !losable) failed = true;
}
process.exit(failed ? 1 : 0);
