// Team AI. Fills the same per-player `cmd` struct a human fills, so the AI kicks,
// charges, tackles and dives through exactly the same code paths as a player.
//
// Fairness: the AI never reads the true ball after a strike. It reads team.perc,
// a perceived ball that keeps dead-reckoning the last motion it saw for
// `skill.reaction` seconds after every opposition touch, and it predicts with the
// same friction model a human eyeballs. No look-ahead into the simulation.
//
// Nothing here allocates: scratch values live in module-level variables.

import { DT, FIELD, WALL_PAD, GOAL, MATCH, PLAYER, KEEPER, BALL, KICK, FORMATION, FEEL, TEAMAI } from '../config.js';
import { PS, ACT, ownGoalX, oppGoalX, inOwnArea } from './defs.js';
import { sin as dsin, cos as dcos, exp as dexp, logAt } from './dmath.js';   // never Math.sin etc. (7.3)

// ---- scratch ----------------------------------------------------------------
// Scratch values live in one Float64Array. The engine boxes a fractional number on the
// heap whenever it is stored to a module-level `let`, passed as an argument to a call it
// did not inline, or returned from one - which would put garbage in the tick loop. So the
// helpers that run every tick take their fractional inputs, and leave their results, here.
const S = new Float64Array(33);
const IX = 0, IY = 1;            // predicted ball position / intercept point
const SEGT = 2;                  // param of closest point from segDist()
const HX = 3, HY = 4;            // home position
const BX = 5, BY = 6, BDX = 7, BDY = 8, BSP = 9, BSTOP = 10;   // prepared ball
const PSCORE = 11;               // score of the pass left in _pass
const TX = 12, TY = 13;          // in: moveTo() target
const BXN = 14, BYN = 15;        // in: perceived ball, normalised to our half / pitch height
const PHASE = 16, HPH = 17;      // team phase push; in: push used by home()
const MAXSP = 18, IT = 19;       // in: interceptTime() runner speed; out: its time
const BT = 20;                   // in: ballAt() time
const EX = 21, EY = 22;          // in: segment end for segDist(), query point for nearestOpp()
const OUT = 23;                  // out: segDist() / nearestOpp() distance
// The ball's ground friction and the players' speed factor in this match (m.grip, m.speed:
// the weather; exactly BALL.rollDecel, BALL.groundDrag and 1 without it), set once per think.
// Every runner speed here is match.js updatePlayer's product, p.sta (fatigue: exactly 1 without
// the opt-in `stamina`) included, so the AI's predictions use a tired player's real pace.
const GA = 24, GK = 25, WSPD = 26;
const QSC = 27, QRISK = 28, QOPP = 29;   // out: passScore() - one receiver's score, lane risk, nearest opponent
const XT = 30, XY = 31, XG = 32;         // out: shotCross() - time to the keeper's depth, y there, y at the goal line
let _pass = null;
// Support roles for this tick (supportRoles; docs/specs/prio-2-team-ai.md 2): the anchor kept
// back, the runner arriving for the strike, the link offering the short pass (null: none).
let _anc = null, _run = null, _lnk = null;
// Marking for this tick (markAssign; docs/specs/prio-2-team-ai.md 3): per outfielder (1..4) the
// opponent (1..4) he picks up, 0 none. Scratch, rebuilt every tick: no memory in the match.
const MK = new Int8Array(5);

const DR_N = 7;
const DR_COS = new Float32Array(DR_N), DR_SIN = new Float32Array(DR_N);
{
  const a = [0, 0.5, -0.5, 1.05, -1.05, 1.65, -1.65];
  for (let i = 0; i < DR_N; i++) { DR_COS[i] = dcos(a[i]); DR_SIN[i] = dsin(a[i]); }
}

function clearCmd(c) {
  c.mx = 0; c.my = 0; c.sprint = false; c.shoot = false; c.passPressed = false;
  c.tacklePressed = false; c.divePressed = false; c.passTo = null; c.hasAim = false; c.err = 0;
  c.chip = false; c.through = false; c.giveGo = false;    // the skill moves: humans only
}

// Distance from `o` to the segment a -> (S[EX], S[EY]): -> S[OUT], closest-point param -> S[SEGT].
function segDist(o, a) {
  const px = o.x, py = o.y, ax = a.x, ay = a.y;
  const dx = S[EX] - ax, dy = S[EY] - ay;
  const l2 = dx * dx + dy * dy;
  let t = l2 > 1e-6 ? ((px - ax) * dx + (py - ay) * dy) / l2 : 0;
  t = t < 0 ? 0 : t > 1 ? 1 : t;
  S[SEGT] = t;
  S[OUT] = Math.sqrt((px - (ax + dx * t)) * (px - (ax + dx * t)) + (py - (ay + dy * t)) * (py - (ay + dy * t)));
}

// ---- perception -------------------------------------------------------------
function perceive(m, team, dt) {
  const b = m.ball, pc = team.perc;
  if (b.shotId !== team.seenShot) {
    team.seenShot = b.shotId;
    // You know where your own kick is going; reading someone else's takes time.
    team.percDelay = (b.lastTouch !== null && b.lastTouch.team === team) ? 0 : team.skill.reaction;
  }
  if (team.percDelay > 0 && b.owner === null) {
    team.percDelay -= dt;
    const sp = Math.sqrt(pc.vx * pc.vx + pc.vy * pc.vy);
    if (sp > 1) {
      const ns = Math.max(0, sp - (S[GA] + S[GK] * sp) * dt) / sp;
      pc.vx *= ns; pc.vy *= ns;
    }
    pc.x += pc.vx * dt; pc.y += pc.vy * dt;
  } else {
    team.percDelay = 0;
    pc.x = b.x; pc.y = b.y; pc.z = b.z; pc.vx = b.vx; pc.vy = b.vy; pc.vz = b.vz;
  }
}

// Closed-form roll prediction (dv/dt = -(a + k v)) of the perceived ball.
function prepBall(pc) {
  S[BX] = pc.x; S[BY] = pc.y;
  S[BSP] = Math.sqrt(pc.vx * pc.vx + pc.vy * pc.vy);
  if (S[BSP] > 1) {
    S[BDX] = pc.vx / S[BSP]; S[BDY] = pc.vy / S[BSP];
    S[BSTOP] = 1 + S[GK] * S[BSP] / S[GA];
    logAt(S, BSTOP, BSTOP);                   // = log(S[BSTOP]), allocation-free (dmath.js)
    S[BSTOP] /= S[GK];
  } else { S[BDX] = 0; S[BDY] = 0; S[BSP] = 0; S[BSTOP] = 0; }
}

function ballAt() {
  if (S[BSP] === 0) { S[IX] = S[BX]; S[IY] = S[BY]; return; }
  const t = S[BT] > S[BSTOP] ? S[BSTOP] : S[BT];
  const k = S[GK], a = S[GA];
  const s = (S[BSP] + a / k) * (1 - dexp(-k * t)) / k - (a / k) * t;
  S[IX] = Math.min(Math.max(S[BX] + S[BDX] * s, FIELD.x0 - WALL_PAD + 3), FIELD.x1 + WALL_PAD - 3);
  S[IY] = Math.min(Math.max(S[BY] + S[BDY] * s, FIELD.y0 - WALL_PAD + 3), FIELD.y1 + WALL_PAD - 3);
}

// Earliest time `p` can meet the ball running at S[MAXSP]: time in S[IT], spot in S[IX]/S[IY].
function interceptTime(p) {
  const maxSp = S[MAXSP];
  for (let k = 0; k < 15; k++) {
    const t = 0.03 + k * 0.14;
    S[BT] = t; ballAt();
    if (Math.sqrt((S[IX] - p.x) * (S[IX] - p.x) + (S[IY] - p.y) * (S[IY] - p.y)) - PLAYER.controlR <= maxSp * t) { S[IT] = t; return; }
  }
  S[BT] = 2.2; ballAt();
  S[IT] = 2.2 + Math.sqrt((S[IX] - p.x) * (S[IX] - p.x) + (S[IY] - p.y) * (S[IY] - p.y)) / maxSp;
}

// ---- steering ---------------------------------------------------------------
// Steer `p` toward (S[TX], S[TY]), easing off inside `arrive` px.
function moveTo(p, sprint, arrive) {
  const c = p.cmd;
  const dx = S[TX] - p.x, dy = S[TY] - p.y, d = Math.sqrt(dx * dx + dy * dy);
  if (d < 1.2) { c.mx = 0; c.my = 0; return; }
  const s = Math.min(1, 0.35 + 0.65 * d / arrive);
  c.mx = (dx / d) * s; c.my = (dy / d) * s;
  c.sprint = sprint && d > 12;
}

// Formation spot for player i given the ball (S[BXN], S[BYN]) and push S[HPH]: -> S[HX], S[HY].
function home(team, i) {
  const nb = FORMATION.base[i];
  const nx = Math.min(Math.max(nb[0] + (S[BXN] - 0.5) * FORMATION.followX[i] + (i === 0 ? 0 : S[HPH]), 0.05), 0.93);
  const ny = Math.min(Math.max(nb[1] + (S[BYN] - 0.5) * FORMATION.followY[i], 0.07), 0.93);
  S[HX] = team.side > 0 ? FIELD.x0 + nx * FIELD.w : FIELD.x1 - nx * FIELD.w;
  S[HY] = FIELD.y0 + ny * FIELD.h;
}

// Distance from (S[EX], S[EY]) to the nearest opponent: -> S[OUT].
function nearestOpp(opp) {
  const x = S[EX], y = S[EY];
  let best = 1e9;
  for (let i = 0; i < 5; i++) {
    const o = opp.players[i];
    const d = Math.sqrt((o.x - x) * (o.x - x) + (o.y - y) * (o.y - y));
    if (d < best) best = d;
  }
  S[OUT] = best;
}

// ---- passing ----------------------------------------------------------------
// Scores every team-mate as a pass target for `p`. Result in _pass / S[PSCORE].
function evalPass(team, opp, p) {
  _pass = null; S[PSCORE] = -1e9;
  for (let i = 0; i < 5; i++) {
    const q = team.players[i];
    passScore(team, opp, p, q);
    if (S[QSC] > S[PSCORE]) { S[PSCORE] = S[QSC]; _pass = q; }
  }
}

// One team-mate q as a pass target for p: his score -> S[QSC] (-1e9: he cannot be passed to: p
// himself, not on his feet, nearer than 22 or further than 235 px), the worst lane risk (0..1,
// after the lofted pass's discount) -> S[QRISK] and the nearest opponent's distance to him ->
// S[QOPP].
function passScore(team, opp, p, q) {
  S[QSC] = -1e9; S[QRISK] = 1; S[QOPP] = 0;
  if (q === p || q.state !== PS.NORMAL) return;
  const side = team.side, own = ownGoalX(team), gx = oppGoalX(team), gy = FIELD.cy;
  const adv = (p.x - own) * side / FIELD.w;
  {
    const d = Math.sqrt((q.x - p.x) * (q.x - p.x) + (q.y - p.y) * (q.y - p.y));
    if (d < 22 || d > 235) return;
    const qadv = (q.x - own) * side / FIELD.w;
    let sc = (qadv - adv) * 1.1;
    S[EX] = q.x; S[EY] = q.y; nearestOpp(opp);
    S[QOPP] = S[OUT];
    sc += Math.min(Math.max(S[OUT], 0), 40) / 40 * 0.35;
    let risk = 0;
    for (let j = 0; j < 5; j++) {
      const o = opp.players[j];
      S[EX] = q.x; S[EY] = q.y; segDist(o, p);
      const dd = S[OUT];
      if (S[SEGT] < 0.03) continue;
      const margin = dd - (4 + S[SEGT] * d * 0.2);
      const r = margin < 0 ? 1 : margin < 12 ? 1 - margin / 12 : 0;
      if (r > risk) risk = r;
    }
    if (d > KICK.passLoftDist) risk *= 0.55;      // lofted, sails over the middle
    sc -= risk * 0.9;
    if (q.keeper) sc -= 0.45;
    const qD = Math.sqrt((gx - q.x) * (gx - q.x) + (gy - q.y) * (gy - q.y));
    if (qD < 100) sc += 0.1 + 0.25 * (1 - qD / 100);
    S[QSC] = sc; S[QRISK] = risk;
  }
}

// ---- carrier ----------------------------------------------------------------
function decide(m, team, opp, p) {
  const a = p.ai, sk = team.skill, rng = m.rng, side = team.side;
  const gx = oppGoalX(team), gy = FIELD.cy;
  S[EX] = p.x; S[EY] = p.y; nearestOpp(opp);
  const dOpp = S[OUT];
  const pressure = dOpp < 20;
  const D = Math.sqrt((gx - p.x) * (gx - p.x) + (gy - p.y) * (gy - p.y));

  // Shot: three targets, judged on the gap to the keeper and bodies in the way.
  let shootScore = -1, aimY = gy;
  if (D < sk.shootRange && (gx - p.x) * side > 6) {
    const k = opp.players[0];
    const lim = GOAL.half - KICK.cornerInset;
    for (let s = -1; s <= 1; s++) {
      const ay = gy + s * lim;
      S[EX] = gx; S[EY] = ay; segDist(k, p);
      const gap = S[OUT];
      let block = 1e9;
      for (let i = 1; i < 5; i++) {
        const o = opp.players[i];
        S[EX] = gx; S[EY] = ay; segDist(o, p);
        const dd = S[OUT];
        if (S[SEGT] > 0.04 && dd < block) block = dd;
      }
      const dist = Math.sqrt((gx - p.x) * (gx - p.x) + (ay - p.y) * (ay - p.y));
      const open = Math.min(Math.max((gap - 5) / 20, 0), 1);
      let sc = (0.3 + 0.7 * open) * Math.min(Math.max(1.4 - dist / sk.shootRange, 0), 1)
        * (0.35 + 0.65 * Math.abs(gx - p.x) / dist);
      if (block < 5) sc -= 0.4;
      if (sc > shootScore) { shootScore = sc; aimY = ay; }
    }
    if (pressure) shootScore += 0.06;
    if (D < 45) shootScore += 0.3;          // point blank: just hit it
    // their keeper coming out at us (docs/specs/keeper-rush-chips.md): hit it before he smothers it
    // (no branch: a path first taken late in a match deoptimizes the hot code around it)
    shootScore += KEEPER.rushShoot * Math.min(k.ai.rush, 1);
    if (a.holdT > 3.5) shootScore += 0.15;
  }

  evalPass(team, opp, p);

  // Dribble: fan of directions around "toward goal", scored on space and progress.
  let bx = gx - p.x, by = gy - p.y;
  if (D > 70) by *= 0.35;                 // far out: mostly run upfield, not at the centre
  const bl = Math.sqrt(bx * bx + by * by) || 1;
  bx /= bl; by /= bl;
  let bestDr = -1e9, ddx = bx, ddy = by, bestClr = 0;
  for (let i = 0; i < DR_N; i++) {
    const dx = bx * DR_COS[i] - by * DR_SIN[i], dy = bx * DR_SIN[i] + by * DR_COS[i];
    const lx = p.x + dx * 24, ly = p.y + dy * 24;
    let sc = DR_COS[i] * 0.45;
    if (lx < FIELD.x0 + 5 || lx > FIELD.x1 - 5 || ly < FIELD.y0 + 5 || ly > FIELD.y1 - 5) sc -= 0.7;
    let clr = 1e9;
    for (let j = 0; j < 5; j++) {
      const o = opp.players[j];
      S[EX] = lx; S[EY] = ly; segDist(o, p);
      const dd = S[OUT];
      if (dd < clr) clr = dd;
    }
    sc += Math.min(Math.max(clr, 0), 36) / 36 * 0.6;
    if (clr < 9) sc -= 0.5;
    if (dx * a.dribX + dy * a.dribY > 0.9) sc += 0.08;
    if (sc > bestDr) { bestDr = sc; ddx = dx; ddy = dy; bestClr = clr; }
  }
  a.dribX = ddx; a.dribY = ddy;
  a.dribSprint = bestClr > 26 && dOpp > 14;

  if (shootScore > sk.shootThr) {
    a.act = ACT.SHOOT; a.aimY = aimY;
    a.wantCharge = Math.min(Math.max(0.2 + D / 240 + rng.sym(0.08), 0.15), 0.85);
    return;
  }
  let bias = pressure ? 0.25 : 0;
  if (a.holdT > 2.5) bias += 0.2;
  if (_pass !== null && (pressure || a.holdT > 0.6) && S[PSCORE] + bias > (pressure ? 0.25 : 0.4) + 0.5 * bestDr) {
    a.act = ACT.PASS; a.passTo = _pass;
    return;
  }
  if (a.holdT > 5) {
    // Stop dithering: get rid of it.
    if (D < sk.shootRange * 1.25 && (gx - p.x) * side > 6) {
      a.act = ACT.SHOOT; a.aimY = aimY; a.wantCharge = 0.6;
    } else if (_pass !== null) { a.act = ACT.PASS; a.passTo = _pass; }
  }
}

function carrierThink(m, team, opp, p, dt) {
  const a = p.ai, c = p.cmd, sk = team.skill, rng = m.rng;
  a.holdT += dt;
  if (p.state !== PS.NORMAL) return;
  const gx = oppGoalX(team);

  // A human's one-two (match.js team.giveGo, or team.h2.giveGo for co-op's P2): the mate he
  // played it to returns it first time, a targeted pass into his run (doPass leads it). Never
  // on otherwise: the CPU makes no one-two.
  let gg = team.giveGo;
  if (!(gg.on && gg.to === p && !gg.back)) gg = team.h2.giveGo;
  if (gg.on && gg.to === p && !gg.back) {
    c.passTo = gg.from; c.passPressed = true; c.err = (rng.next() * 2 - 1) * (sk.passErr * p.pas);   // = rng.sym()
    c.mx = a.dribX; c.my = a.dribY;
    a.act = ACT.NONE;
    return;
  }

  // Career lock mode: the human's player called for it. (Only lock mode draws here.)
  if (a.act !== ACT.SHOOT && team.lock >= 0 && team.call > 0 && callPass(m, team, p)) {
    c.mx = a.dribX; c.my = a.dribY;
    a.act = ACT.NONE;
    return;
  }

  if (a.act !== ACT.SHOOT) {
    a.decT -= dt;
    if (a.decT <= 0) {
      a.decT = sk.decide * (0.7 + 0.6 * rng.next());
      decide(m, team, opp, p);
    }
  }
  if (a.act === ACT.SHOOT) {
    // Hold the button for real time, exactly like a player would.
    c.hasAim = true; c.aimX = gx; c.aimY = a.aimY; c.err = sk.aimErr * p.aim;
    const dx = gx - p.x, dy = a.aimY - p.y, d = Math.sqrt(dx * dx + dy * dy) || 1;
    c.mx = dx / d; c.my = dy / d;
    c.shoot = p.charge < a.wantCharge;
    return;
  }
  if (a.act === ACT.PASS) {
    c.passTo = a.passTo; c.passPressed = true; c.err = (rng.next() * 2 - 1) * (sk.passErr * p.pas);   // = rng.sym()
    c.mx = a.dribX; c.my = a.dribY;
    a.act = ACT.NONE;
    return;
  }
  c.mx = a.dribX; c.my = a.dribY; c.sprint = a.dribSprint;
}

// Lock mode: if the human's (locked) player is free and not on top of the carrier, play
// it to him. Fills p.cmd and clears the call; false if the call cannot be served now.
function callPass(m, team, p) {
  const hp = team.players[team.lock];
  if (hp === p || hp.state !== PS.NORMAL) return false;
  const dx = hp.x - p.x, dy = hp.y - p.y;
  if (dx * dx + dy * dy <= 14 * 14) return false;
  const c = p.cmd;
  // (rng.sym written out: no fractional argument or return across a call)
  c.passTo = hp; c.passPressed = true; c.err = (m.rng.next() * 2 - 1) * (team.skill.passErr * p.pas);
  team.call = 0;
  return true;
}

// ---- keeper -----------------------------------------------------------------
// The keeper's receiver while he has the ball (a.passTo, read by the HUD's arrow; a.planT the
// seconds since it was picked, or since he has had no one): picked (evalPass) when he has none or
// the one he has can no longer take a pass. From KP_MIN s after a pick he changes it only when it
// has gone bad, for a mate who scores KP_BAD more: an opponent within KP_MARK px of the receiver
// (marked), or, from KP_LATE s into the hold (he has waited for a lane), lane risk KP_RISK or
// more. (Changing for any better or any risky lane, as every tick's best did before, moved the
// arrow in about half the holds: the lane risk flickers as runners cross it.) He plays it no
// sooner than KP_SHOW s after the pick, so the arrow on screen is the pass. Leaves the plan's
// score in S[PSCORE] (-1e9: no one). Deterministic, no random draw.
const KP_MARK = 12, KP_RISK = 0.75, KP_LATE = 1.6, KP_MIN = 0.5, KP_BAD = 0.2, KP_SHOW = 0.25;
function keeperPlan(team, opp, p, dt) {
  const a = p.ai, q = a.passTo;
  a.planT += dt;
  if (q !== null) {
    passScore(team, opp, p, q);
    if (S[QSC] > -1e8) {
      const keep = S[QSC];
      if (a.planT >= KP_MIN && (S[QOPP] < KP_MARK || (a.holdT >= KP_LATE && S[QRISK] >= KP_RISK))) {
        evalPass(team, opp, p);
        if (_pass !== q && _pass !== null && S[PSCORE] > keep + KP_BAD) { a.passTo = _pass; a.planT = 0; return; }
      }
      S[PSCORE] = keep;
      return;
    }
  }
  evalPass(team, opp, p);
  if (_pass !== q) { a.passTo = _pass; a.planT = 0; }
}

// Is the opposing carrier o through on our goal (docs/specs/keeper-rush-chips.md 1)? Within
// KEEPER.rushFar of it, in front of it (not out wide or in a corner), heading at it (his run, or
// his facing when he is nearly still), and none of our outfielders goal side of him in the
// corridor to the goal. `keep`: the keeper is already out (a little more leeway).
// Every load, sum and comparison runs on every call (the answer is put together at the end):
// it runs each tick while they have the ball, and optimized code that meets one it has never
// run is thrown away; run unoptimized for seconds after, it boxed every double (test:online).
function breakaway(team, o, keep) {
  const side = team.side, gx = ownGoalX(team), gy = FIELD.cy;
  const ex = (o.x - gx) * side, ey = o.y - gy;
  const dc = Math.sqrt(ex * ex + ey * ey), d2 = dc * dc;
  const ux = gx - o.x, uy = gy - o.y;
  const vx = o.vx, vy = o.vy, fx = o.fx, fy = o.fy;
  const vl = Math.sqrt(vx * vx + vy * vy), fl = Math.sqrt(fx * fx + fy * fy) || 1;
  const slow = vl < KEEPER.rushSlow;
  const hx = slow ? fx : vx, hy = slow ? fy : vy, hl = slow ? fl : vl;
  const cosK = KEEPER.rushCosKeep, cosN = KEEPER.rushCos, far = KEEPER.rushFar;
  const inFront = ex > 0, near = dc <= far + (keep ? 15 : 0), inCone = Math.abs(ey) <= GOAL.half + KEEPER.rushCone * ex;
  const heading = (ux * hx + uy * hy) >= (keep ? cosK : cosN) * dc * hl;
  const lane = KEEPER.rushLane, laneK = KEEPER.rushLaneGoal - KEEPER.rushLane, stun = PS.STUN;
  let blocked = false;
  for (let i = 1; i < 5; i++) {
    const q = team.players[i];
    const qx = q.x - o.x, qy = q.y - o.y;
    const t = (qx * ux + qy * uy) / d2;
    const on = !q.off, up = q.state !== stun, ahead = t > 0, short = t < 1;
    const inLane = Math.abs(qx * uy - qy * ux) < (lane + laneK * t) * dc;
    if (on && up && ahead && short && inLane) blocked = true;
  }
  return inFront && near && inCone && heading && !blocked;
}

// The keeper's new plays (docs/specs/keeper-rush-chips.md), out of keeperThink so it stays small
// (V8's inlining budget: a bigger keeperThink / thinkTeam stopped exp being inlined into the roll
// model, and its return was boxed every tick). Each returns true when it has set his command. They
// take no fractional argument (a double passed to a call V8 does not inline is boxed: a heap
// number a call, every tick): the tick is config DT, as thinkTeam's dt always is.

// A lob: a chip on its way toward our goal and still above his reach (the ball is loose). He goes
// back toward where it crosses the line to get under it. Within KEEPER.lobOff of his line at the
// strike: once he has seen it (team.perc), at full pace. Further out (latched per strike in
// a.lobShot): caught off his line, he stands for lobRead x (1.6 - keeperRead) s from the strike
// (and until he has seen it), then backpedals, slower than he runs (backMul).
function lobThink(m, team, p) {
  const b = m.ball, pc = team.perc, a = p.ai, c = p.cmd, side = team.side, gx = ownGoalX(team), gy = FIELD.cy;
  if (!b.chip || b.vx * side >= 0 || (b.z <= KEEPER.reachZ && b.vz <= 0)) return false;
  if (a.lobShot !== b.shotId && (p.x - gx) * side > KEEPER.lobOff) { a.lobShot = b.shotId; a.lobT = 0; }
  const far = a.lobShot === b.shotId;
  if (!far && team.percDelay > 0) return false;
  a.rush = 0; a.rushT = 0;
  if (far) {
    a.lobT += DT;
    if (a.lobT < KEEPER.lobRead * (1.6 - team.skill.keeperRead) || team.percDelay > 0) return true;   // (cmd cleared: he stops)
  }
  S[TX] = gx + side * KEEPER.lobLine;
  S[TY] = pc.vx * side < 0 ? Math.min(Math.max(pc.y + pc.vy * (gx - pc.x) / pc.vx, gy - GOAL.half + 3), gy + GOAL.half - 3) : p.y;
  moveTo(p, !far, 2);
  if (far) { c.mx *= KEEPER.backMul; c.my *= KEEPER.backMul; }
  return true;
}

// RUSH KEEPER (docs/specs/keeper-rush-chips.md 3; keeperThink calls this only while a human of
// this side - P1 or co-op's P2 - holds SKILL): while the other side has the ball, or a loose ball
// is nearer one of theirs than any outfielder of ours, he goes straight at the ball (a loose
// one: where he meets it), at sprint pace, for as long as it is held. A high loose ball is left
// to the reads above. Not in a drill. (Live play only: set pieces and shoot-outs never think.)
// (Out of thinkTeam, and called only while SKILL is held: inlined there it took the inlining
// budget moveTo needed, and the doubles at that call were boxed every tick.)
function rushHeld(m, team, opp, p) {
  const b = m.ball, o = b.owner;
  if (m.drill !== null || o !== null && o.team === team) return false;
  if (o === null) {
    let du = 1e9, dt2 = 1e9;
    for (let i = 1; i < 5; i++) {
      const q = team.players[i], r = opp.players[i];
      if (!q.off) { const d = (q.x - b.x) * (q.x - b.x) + (q.y - b.y) * (q.y - b.y); if (d < du) du = d; }
      if (!r.off) { const d = (r.x - b.x) * (r.x - b.x) + (r.y - b.y) * (r.y - b.y); if (d < dt2) dt2 = d; }
    }
    if (dt2 >= du) return false;
  }
  const pc = team.perc, a = p.ai, sk = team.skill;
  if (o === null && pc.z >= KEEPER.reachZ + 10) return false;
  a.rush = 2; a.rushT = 0;
  if (o === null) {
    S[MAXSP] = PLAYER.sprint * 0.95 * sk.speed * p.spd * p.sta * S[WSPD]; interceptTime(p);
    S[TX] = S[IX]; S[TY] = S[IY];
  } else { S[TX] = pc.x; S[TY] = pc.y; }
  moveTo(p, true, 1.5);
  return true;
}

// A breakaway (an opposing carrier through on goal with no one of ours in the way; not in a
// drill unless it asks for it: m.drill.rush, Moments). After KEEPER.rushDelay x (1 - keeperSkill) s he comes out along the carrier-to-goal
// line, further the nearer the carrier is; once the ball is within smotherDc of the goal, or
// smotherR of him, he goes straight at it (the smother: his hands in the area). He drops back to
// his usual spot once it is over.
function breakawayThink(m, team, p) {
  const b = m.ball, pc = team.perc, a = p.ai, o = b.owner;
  if (o === null || o.team === team || o.holding || (m.drill !== null && !m.drill.rush) || !breakaway(team, o, a.rush === 1)) {
    a.rush = 0; a.rushT = 0;
    return false;
  }
  a.rushT += DT;
  if (a.rushT < KEEPER.rushDelay * (1 - team.skill.keeperSkill)) return false;
  a.rush = 1;
  const gx = ownGoalX(team), gy = FIELD.cy;
  const dxg = pc.x - gx, dyg = pc.y - gy, dg = Math.sqrt(dxg * dxg + dyg * dyg) || 1;
  const kx = pc.x - p.x, ky = pc.y - p.y;
  if (dg < KEEPER.smotherDc || Math.sqrt(kx * kx + ky * ky) < KEEPER.smotherR) { S[TX] = pc.x; S[TY] = pc.y; moveTo(p, true, 1.5); return true; }
  const ro = Math.max(Math.min(KEEPER.lineMax + KEEPER.rushOut * (KEEPER.rushFar - dg), KEEPER.rushOutMax, dg - KEEPER.rushGap), KEEPER.lineMin);
  S[TX] = gx + (dxg / dg) * ro; S[TY] = gy + (dyg / dg) * ro;
  moveTo(p, true, 3);
  return true;
}

// Where an incoming shot crosses the keeper's depth (p.x) and our goal line: team.perc stepped
// the way match.js updateBall moves the ball (the curl and its decay, gravity and bounces, air
// drag and the wind, the roll on the ground), SH s a step, for at most SN steps. The curl is the
// ball's spin once he has seen the shot (team.percDelay 0: the perc is the ball this tick; the
// perc keeps no spin of its own), none before. -> S[XT] the time it reaches his depth (-1: it is
// already past him, 1e9: not within SN steps), S[XY] its y there, S[XG] its y at the goal line
// (where it is after SN steps if it gets no further). No fractional argument (see lobThink).
const SH = 1 / 30, SN = 39;
function shotCross(m, team, p) {
  const pc = team.perc, side = team.side, kx = p.x, gx = ownGoalX(team);
  const ga = S[GA], gk = S[GK], wx = m.windX * SH, wy = m.windY * SH;
  const spinK = 1 - BALL.spinDecay * SH, airK = 1 - BALL.airDrag * SH, grav = BALL.gravity * SH;
  let x = pc.x, y = pc.y, z = pc.z, vx = pc.vx, vy = pc.vy, vz = pc.vz;
  let w = (team.percDelay === 0 ? m.ball.spin : 0) * BALL.curve * SH;
  let xt = (x - kx) * side > 0 ? 1e9 : -1, xy = y, xg = y, t = 0;
  for (let i = 0; i < SN; i++) {
    const ox = x, oy = y, cx = -vy * w, cy = vx * w;
    vx += cx; vy += cy; w *= spinK;
    if (z > 0 || vz !== 0) {
      vz -= grav; z += vz * SH;
      if (z <= 0) {
        z = 0;
        if (vz < -45) { vz = -vz * BALL.bounce; vx *= BALL.bounceGrip; vy *= BALL.bounceGrip; } else vz = 0;
      }
    }
    if (z <= 0) {
      const sp = Math.sqrt(vx * vx + vy * vy), ns = Math.max(0, sp - (ga + gk * sp) * SH);
      const k = sp > 1e-6 ? ns / sp : 0;
      vx *= k; vy *= k;
    } else { vx = vx * airK + wx; vy = vy * airK + wy; }
    x += vx * SH; y += vy * SH; t += SH;
    xg = y;
    if (xt === 1e9 && (x - kx) * side <= 0) {
      const f = (ox - kx) / (ox - x);
      xt = t - SH + f * SH; xy = oy + (y - oy) * f;
    }
    if ((x - gx) * side <= 0) { xg = oy + (y - oy) * (ox - gx) / (ox - x); break; }
  }
  S[XT] = xt; S[XY] = xy; S[XG] = xg;
}

// An incoming shot (docs/specs/keeper-long-shots.md): where it crosses his depth, read with his
// error (a.readOff, drawn once a shot: keeperRead). FEET FIRST: when he can get there on his
// feet before it does (from his pace toward it now, accelerating to his sprint, plus his catch
// radius less KEEPER.feetSpare) he runs there and stays up. Otherwise he runs at it and DIVES
// LATE: once it is KEEPER.diveLead s from him, a dive only as long as the gap (c.diveDir a
// fraction: match.js scales the dive's speed by it), timed to reach its line as it gets there,
// and never ending more than the diving catch radius past that line. Re-read every tick, so he
// keeps correcting until he dives. True when he has set his command. No fractional argument.
function shotThink(m, team, p) {
  const pc = team.perc, side = team.side, gy = FIELD.cy;
  if (-pc.vx * side <= 90) return false;
  shotCross(m, team, p);
  const tt = S[XT];
  if (!(tt > 0 && tt < 1.3 && Math.abs(S[XG] - gy) < GOAL.half + 12)) return false;
  const a = p.ai, c = p.cmd, sk = team.skill, rng = m.rng;
  if (a.readShot !== team.seenShot) {
    a.readShot = team.seenShot;
    a.readOff = rng.next() < sk.keeperRead ? 0 : rng.sym(20);
  }
  const ty = Math.min(Math.max(S[XY] + a.readOff, gy - GOAL.half - 4), gy + GOAL.half + 4);
  const dy = ty - p.y, gap = Math.abs(dy), dir = dy > 0 ? 1 : -1;
  // on his feet: v0 his pace toward it now, up to vmax at PLAYER.accel
  const vmax = PLAYER.sprint * 0.95 * sk.speed * p.spd * p.sta * S[WSPD], acc = PLAYER.accel;
  const v0 = Math.min(Math.max(p.vy * dir, -vmax), vmax);
  const t1 = Math.min(tt, (vmax - v0) / acc);
  const feet = v0 * t1 + 0.5 * acc * t1 * t1 + vmax * (tt - t1) + KEEPER.catchR - KEEPER.feetSpare;
  // a dive: speed v1 x (1 - 0.5 s / diveTime) for diveTime s: dt0 px by the time it arrives, all px in all
  const T = KEEPER.diveTime, v1 = KEEPER.diveSpeed * sk.keeperDive, tm = Math.min(tt, T);
  const dt0 = v1 * (tm - tm * tm / (4 * T)), all = v1 * 0.75 * T;
  const frac = Math.min(1, gap / Math.max(dt0, 1), (gap + KEEPER.diveCatchR - 1) / all);
  if (gap > feet && tt <= KEEPER.diveLead) { c.divePressed = true; c.diveDir = dir * frac; }
  S[TX] = p.x; S[TY] = ty; moveTo(p, true, 1.5);
  return true;
}

function keeperThink(m, team, opp, p, dt) {
  const b = m.ball, pc = team.perc, sk = team.skill, a = p.ai, c = p.cmd, rng = m.rng;
  const side = team.side, gx = ownGoalX(team), gy = FIELD.cy;

  if (b.owner === p) {
    a.holdT += dt;
    c.mx = side * 0.5;
    if (p.state !== PS.NORMAL) return;
    if (team.lock >= 0 && team.call > 0 && callPass(m, team, p)) return;
    // The plan (the HUD's arrow, docs/specs/prio-1-ui.md item 5): his receiver, picked the first
    // tick he can and kept in a.passTo; he plays it to him once he is ready.
    keeperPlan(team, opp, p, dt);
    if ((a.holdT >= MATCH.keeperHold && a.planT >= KP_SHOW) || !p.holding) {
      if (a.passTo !== null && (S[PSCORE] > 0.15 || a.holdT > 2.0 || !p.holding)) {
        c.passTo = a.passTo; c.passPressed = true; c.err = (rng.next() * 2 - 1) * (sk.passErr * p.pas);   // = rng.sym()
      } else if (a.holdT > 2.0 || !p.holding) {
        c.mx = side; c.my = 0; c.passPressed = true;      // hoof it
      }
    }
    return;
  }
  a.act = ACT.NONE;
  a.passTo = null;                                        // the plan ends with the ball
  if (p.state !== PS.NORMAL) return;

  const loose = b.owner === null;
  const dxg = pc.x - gx, dyg = pc.y - gy;
  const dg = Math.sqrt(dxg * dxg + dyg * dyg) || 1;

  if (loose && lobThink(m, team, p)) return;

  // Incoming shot? Get across on his feet, or dive late (shotThink).
  if (loose && shotThink(m, team, p)) return;

  if ((team.ctrl && team.ctrl.skill === true || team.h2.ctrl !== null && team.h2.ctrl.skill === true) &&
    rushHeld(m, team, opp, p)) return;
  a.rush = a.rush === 2 ? 0 : a.rush;   // (no branch: see decide)

  // Claim a loose ball near goal if we get there first.
  if (loose && (dg < KEEPER.rushDist || inOwnArea(team, pc)) && pc.z < KEEPER.reachZ + 10) {
    S[MAXSP] = PLAYER.sprint * 0.95 * sk.speed * p.spd * p.sta * S[WSPD]; interceptTime(p);
    const tk = S[IT], kx = S[IX], ky = S[IY];
    if (Math.sqrt((kx - gx) * (kx - gx) + (ky - gy) * (ky - gy)) < KEEPER.rushDist + 6) {
      let to = 1e9;
      for (let i = 1; i < 5; i++) {
        const o = opp.players[i];
        const t = Math.sqrt((o.x - kx) * (o.x - kx) + (o.y - ky) * (o.y - ky)) / PLAYER.sprint;
        if (t < to) to = t;
      }
      if (tk < to * 0.9 + 0.05) { S[TX] = kx; S[TY] = ky; moveTo(p, true, 1.5); return; }
    }
  }

  if (breakawayThink(m, team, p)) return;

  // Otherwise sit on the ball-to-goal line, narrowing the angle as it gets close.
  const out = Math.min(Math.max(dg < 60 ? dg * 0.45 : dg * 0.2, KEEPER.lineMin), KEEPER.lineMax);
  const tx = gx + (dxg / dg) * out;
  const ty = Math.min(Math.max(gy + (dyg / dg) * out, gy - GOAL.half + 3), gy + GOAL.half - 3);
  S[TX] = tx; S[TY] = ty; moveTo(p, dg < 90, 3);
}

// ---- off the ball -----------------------------------------------------------
// Our outfielder `owner` has the ball: give the other outfielders the AI plays (not a human's
// player, not one out of a drill) a support role each -> _anc / _run / _lnk. The anchor is the
// deeper of the two defenders not on the ball; of the rest, the more advanced is the runner and
// the other the link (one left alone: the runner past halfway, else the link). No memory: once
// given, the roles pull the players apart, so they hold.
function supportRoles(team, owner, human, human2) {
  const side = team.side, ps = team.players;
  let a = null;
  for (let i = 1; i < 3; i++) {
    const p = ps[i];
    if (p === owner || i === human || i === human2 || p.off) continue;
    if (a === null || (p.x - a.x) * side < 0) a = p;
  }
  let r = null, l = null;
  for (let i = 1; i < 5; i++) {
    const p = ps[i];
    if (p === owner || p === a || i === human || i === human2 || p.off) continue;
    if (r === null) r = p;
    else if ((p.x - r.x) * side > 0) { l = r; r = p; } else l = p;
  }
  if (r !== null && l === null && (owner.x - ownGoalX(team)) * side < FIELD.w * 0.5) { l = r; r = null; }
  _anc = a; _run = r; _lnk = l;
}

// The role spot of p (role 1 anchor, 2 runner, 3 link) around the carrier: -> S[TX], S[TY].
// Needs home(team, p.idx) in S[HX] (the runner never goes deeper than his formation spot).
function roleSpot(team, opp, p, carrier, role) {
  const side = team.side, own = ownGoalX(team), W = FIELD.w, sk = team.skill;
  const cadv = (carrier.x - own) * side / W;
  let adv, y;
  if (role === 1) {
    // one covering player back: behind the carrier (closer with an attacking tactic: its push),
    // goal side of their most advanced outfielder, central and leaning to the ball's side
    adv = cadv - TEAMAI.anchorGap + (sk.push - FORMATION.attackPush) * TEAMAI.pushK;
    let od = 1;
    for (let i = 1; i < 5; i++) { const o = opp.players[i]; const oa = (o.x - own) * side / W; if (oa < od) od = oa; }
    if (adv > od - TEAMAI.anchorOpp) adv = od - TEAMAI.anchorOpp;
    adv = Math.min(Math.max(adv, TEAMAI.anchorMin), TEAMAI.anchorMax);
    y = FIELD.cy + (carrier.y - FIELD.cy) * TEAMAI.anchorY;
  } else if (role === 2) {
    // arriving for the strike: ahead of the carrier in the other channel (a central carrier: the
    // side he is on, so he never runs across him), then the far side of the box once the carrier
    // is in the final stretch
    const away = Math.abs(carrier.y - FIELD.cy) < TEAMAI.linkMid ? (p.y >= carrier.y ? 1 : -1) : (carrier.y >= FIELD.cy ? -1 : 1);
    if (cadv >= TEAMAI.boxFrom) {
      adv = 1 - TEAMAI.boxX / W;
      y = FIELD.cy + away * TEAMAI.boxY;
    } else {
      const hadv = (S[HX] - own) * side / W;
      adv = Math.min(Math.max(cadv + TEAMAI.runAhead, hadv), TEAMAI.runMax);
      y = FIELD.cy + away * TEAMAI.runY * FIELD.h;
    }
  } else {
    // the short pass: to the inside (a central carrier: the side he is on), a little ahead - or,
    // a defender, a little behind: he supports from there and is nearer home if it breaks down
    const sgn = Math.abs(carrier.y - FIELD.cy) < TEAMAI.linkMid ? (p.y >= carrier.y ? 1 : -1) : (carrier.y > FIELD.cy ? -1 : 1);
    adv = p.role === 1 ? Math.min(cadv - TEAMAI.linkBack / W, TEAMAI.linkDefMax) : cadv + TEAMAI.linkX / W;
    y = carrier.y + sgn * TEAMAI.linkY;
  }
  S[TX] = own + side * adv * W;
  S[TY] = y;
}

function supportThink(m, team, opp, p, carrier, dt) {
  const a = p.ai, sk = team.skill, rng = m.rng, side = team.side;
  const own = ownGoalX(team);
  const role = p === _anc ? 1 : p === _run ? 2 : p === _lnk ? 3 : 0;
  a.supT -= dt;
  if (a.supT <= 0) {
    a.supT = 0.35 + 0.25 * rng.next();
    S[HPH] = sk.push; home(team, p.idx);
    let hx = S[HX], hy = S[HY];
    // with a role (an outfielder on the ball), sample around the role spot instead
    if (role > 0) { roleSpot(team, opp, p, carrier, role); hx = S[TX]; hy = S[TY]; }
    const cadv = (carrier.x - own) * side / FIELD.w;
    let best = -1e9, sx = hx, sy = hy;
    for (let k = 0; k < 6; k++) {
      let cx, cy, sc = 0;
      if (k === 0) { cx = a.supX; cy = a.supY; sc = 0.08; }
      else if (k === 1) { cx = hx; cy = hy; }
      else { cx = hx + rng.sym(46) * sk.support; cy = hy + rng.sym(52) * sk.support; }
      cx = Math.min(Math.max(cx, FIELD.x0 + 10), FIELD.x1 - 10); cy = Math.min(Math.max(cy, FIELD.y0 + 10), FIELD.y1 - 10);
      S[EX] = cx; S[EY] = cy; nearestOpp(opp);
      sc += Math.min(Math.max(S[OUT], 0), 45) / 45 * 0.5;
      let clear = 1e9;
      for (let j = 0; j < 5; j++) {
        const o = opp.players[j];
        S[EX] = cx; S[EY] = cy; segDist(o, carrier);
        const dd = S[OUT];
        if (S[SEGT] > 0.03 && dd < clear) clear = dd;
      }
      sc += Math.min(Math.max(clear, 0), 20) / 20 * 0.4;
      const advN = (cx - own) * side / FIELD.w;
      if (role > 0) {
        // stay near the role spot; the anchor stays behind the carrier
        sc -= Math.sqrt((cx - hx) * (cx - hx) + (cy - hy) * (cy - hy)) / TEAMAI.spotK;
        if (role === 1 && advN > cadv - TEAMAI.anchorBehind) sc -= 0.5;
      } else {
        sc += advN * 0.35;
        if (p.idx === 1 && advN > S[BXN]) sc -= 0.5;      // one defender always stays behind the ball
      }
      if (advN > 0.955) sc -= 0.4;
      const dc = Math.sqrt((cx - carrier.x) * (cx - carrier.x) + (cy - carrier.y) * (cy - carrier.y));
      if (dc < 40) sc -= 0.5; else if (dc > 190) sc -= 0.3;
      for (let j = 1; j < 5; j++) {
        const q = team.players[j];
        if (q === p || q === carrier) continue;
        if (Math.sqrt((q.ai.supX - cx) * (q.ai.supX - cx) + (q.ai.supY - cy) * (q.ai.supY - cy)) < 45) sc -= 0.4;
      }
      sc -= Math.sqrt((cx - p.x) * (cx - p.x) + (cy - p.y) * (cy - p.y)) / 400;
      if (sc > best) { best = sc; sx = cx; sy = cy; }
    }
    a.supX = sx; a.supY = sy;
  }
  // with a role he moves with the carrier between picks (the spot leads by his run; not the
  // runner's spot in the box, which is the goal's), and keeps out of the carrier's way
  let tx = a.supX, ty = a.supY;
  if (role > 0) {
    if (role !== 2 || (carrier.x - own) * side < TEAMAI.boxFrom * FIELD.w) { tx += carrier.vx * TEAMAI.lead; ty += carrier.vy * TEAMAI.lead; }
    // (clear of where he is and of where his run takes him in TEAMAI.clearT s)
    for (let k = 0; k < 2; k++) {
      const qx = carrier.x + carrier.vx * TEAMAI.clearT * k, qy = carrier.y + carrier.vy * TEAMAI.clearT * k;
      const dx = tx - qx, dy = ty - qy, dd = Math.sqrt(dx * dx + dy * dy);
      if (dd < TEAMAI.clearR) {
        if (dd < 1) { tx = qx; ty = qy + (qy > FIELD.cy ? -TEAMAI.clearR : TEAMAI.clearR); }
        else { tx = qx + dx / dd * TEAMAI.clearR; ty = qy + dy / dd * TEAMAI.clearR; }
      }
    }
    tx = Math.min(Math.max(tx, FIELD.x0 + 10), FIELD.x1 - 10);
    ty = Math.min(Math.max(ty, FIELD.y0 + 10), FIELD.y1 - 10);
  }
  const d = Math.sqrt((tx - p.x) * (tx - p.x) + (ty - p.y) * (ty - p.y));
  S[TX] = tx; S[TY] = ty; moveTo(p, d > 40, 5);
}

// We do not have the ball: who picks up whom -> MK. The opposition's outfielders other than the
// carrier, most dangerous first - runners (nearer the centre of our goal than the ball) before the
// rest, each group nearest our goal first - each by the nearest free player: a defender (slot 1 or
// 2) for anyone in our half (TEAMAI.markFrom), a forward only for a runner in our part of the pitch
// (TEAMAI.trackFrom, deeper with a defensive tactic: the profile's drop). Free = not the chaser or
// the cover, not a human's, on his feet. "Nearest" is measured from halfway between where he is
// and his last target, so a marker keeps his man. A human side without mateDefend (career
// manager: the human does the defending) picks up only the runners.
function markAssign(team, opp, owner, chaser, cover, human, human2) {
  const side = team.side, own = ownGoalX(team), W = FIELD.w, pc = team.perc;
  const runOnly = human >= 0 && team.lock < 0 && !team.mateDefend;
  const bD = (pc.x - own) * (pc.x - own) + (pc.y - FIELD.cy) * (pc.y - FIELD.cy);
  const track = TEAMAI.trackFrom + (team.skill.drop - FORMATION.defendDrop) * TEAMAI.dropK;
  MK[1] = 0; MK[2] = 0; MK[3] = 0; MK[4] = 0;
  let taken = 0;
  for (let n = 0; n < 4; n++) {
    let tj = -1, td = 1e18;
    for (let j = 1; j < 5; j++) {
      if ((taken & (1 << j)) !== 0) continue;
      const o = opp.players[j];
      if (o === owner || o.off) continue;
      let d = (o.x - own) * (o.x - own) + (o.y - FIELD.cy) * (o.y - FIELD.cy);
      if (d >= bD) d += 1e9;                  // not a runner: after the runners
      if (d < td) { td = d; tj = j; }
    }
    if (tj < 0) break;
    taken |= 1 << tj;
    const o = opp.players[tj];
    const oAdv = (o.x - own) * side / W;
    if (oAdv > TEAMAI.markFrom) continue;
    const runner = td < 1e9 && oAdv < track;
    if (runOnly && !runner) continue;
    let bi = 0, bd = 1e9;
    for (let i = 1; i < 5; i++) {
      const p = team.players[i];
      if (MK[i] !== 0 || p === chaser || p === cover || i === human || i === human2 || p.off || p.state !== PS.NORMAL) continue;
      if (p.role !== 1 && !runner) continue;
      const mx = (p.x + p.ai.supX) * 0.5 - o.x, my = (p.y + p.ai.supY) * 0.5 - o.y;
      const d = mx * mx + my * my;
      if (d < bd) { bd = d; bi = i; }
    }
    if (bi > 0) MK[bi] = tj;
  }
}

// Off the ball while we do not have it. A marker (MK) stands goal side of his man, nudged toward
// the ball, never level with him; a defender with nobody to mark holds his formation spot (the
// team's drop), goal side of the ball; a forward with nobody holds his spot.
function defendThink(team, opp, p, owner) {
  S[HPH] = S[PHASE]; home(team, p.idx);
  let tx = S[HX], ty = S[HY];
  const side = team.side, own = ownGoalX(team), pc = team.perc;
  const mk = MK[p.idx];
  let sprint = false;
  if (mk > 0) {
    // (where his man will be in TEAMAI.markLead s: a runner is not left to run off him)
    const o = opp.players[mk], ox = o.x + o.vx * TEAMAI.markLead, oy = o.y + o.vy * TEAMAI.markLead;
    const dx = own - ox, dy = FIELD.cy - oy, dl = Math.sqrt(dx * dx + dy * dy) || 1;
    tx = ox + (dx / dl) * TEAMAI.goalSide; ty = oy + (dy / dl) * TEAMAI.goalSide;
    const bx = pc.x - ox, by = pc.y - oy, bl = Math.sqrt(bx * bx + by * by);
    if (bl > 1) { tx += (bx / bl) * TEAMAI.ballSide; ty += (by / bl) * TEAMAI.ballSide; }
    if ((tx - ox) * side > -TEAMAI.goalMin) tx = ox - side * TEAMAI.goalMin;
    sprint = (p.x - o.x) * side > -TEAMAI.goalMin;          // beaten: get back goal side
    // a man trailing the ball (further from our goal than it): hold the back line at his width
    if ((o.x - own) * (o.x - own) + (o.y - FIELD.cy) * (o.y - FIELD.cy) >= (pc.x - own) * (pc.x - own) + (pc.y - FIELD.cy) * (pc.y - FIELD.cy)) {
      const bAdv = (pc.x - own) * side / FIELD.w;
      if ((tx - own) * side / FIELD.w > bAdv - TEAMAI.zoneBehind) tx = own + side * Math.max(bAdv - TEAMAI.zoneBehind, 0.04) * FIELD.w;
    }
  } else if (p.role === 1) {
    const bAdv = (pc.x - own) * side / FIELD.w;
    if ((tx - own) * side / FIELD.w > bAdv - TEAMAI.zoneBehind) tx = own + side * Math.max(bAdv - TEAMAI.zoneBehind, 0.04) * FIELD.w;
  }
  p.ai.supX = tx; p.ai.supY = ty;
  const d = Math.sqrt((tx - p.x) * (tx - p.x) + (ty - p.y) * (ty - p.y));
  S[TX] = tx; S[TY] = ty; moveTo(p, sprint || d > (mk > 0 ? TEAMAI.markSprint : 50), mk > 0 ? TEAMAI.markArrive : 5);
}

// Close the carrier down; timid teams stand off, bold ones dive in (and may slide).
function pressCarrier(m, team, p, owner, dt) {
  const pc = team.perc, sk = team.skill, a = p.ai, c = p.cmd;
  const gx = ownGoalX(team), gy = FIELD.cy;
  let stand = (1 - sk.aggression) * 10 * sk.pressDist;
  const dxg = gx - pc.x, dyg = gy - pc.y, dg = Math.sqrt(dxg * dxg + dyg * dyg) || 1;
  if (dg < 150) stand *= 0.3;
  if (Math.sqrt(owner.vx * owner.vx + owner.vy * owner.vy) < 20) stand = 0;      // standing still: go and take it
  const d = Math.sqrt((pc.x - p.x) * (pc.x - p.x) + (pc.y - p.y) * (pc.y - p.y));
  const lead = Math.min(0.3, d / 90);
  const tx = pc.x + owner.vx * lead + (dxg / dg) * stand;
  const ty = pc.y + owner.vy * lead + (dyg / dg) * stand;
  S[TX] = tx; S[TY] = ty; moveTo(p, d > 24, 1.5);
  if (d < 18 && d > 8 && a.slideCd <= 0 && m.rng.next() < sk.slide * dt) slideAt(team, p, owner);
}

// feel (m.feel), the chaser against a human carrier (docs/specs/feel-1-space-and-passing.md 1):
// he heads for a goal-side stand-off spot from the ball that follows the carrier's run (the
// lead term, as pressCarrier) - sprinting while further than FEEL.jockeyNear from the ball, at
// run pace at most inside it (jockeying, no slide) - and now and then commits: FEEL.commitTime
// straight at the ball, sprinting, when the steal roll in possession() or a slide can happen
// (possession() itself is unchanged: within PLAYER.stealR he may nick it). The time between
// commits (and the stand-off) comes from the profile's aggression and pressDist; it runs
// faster near our goal and against a carrier standing still, never under FEEL.commitMinWait.
function drawCommit(m, sk, a) {
  const jf = (1 - sk.aggression) * sk.pressDist / FEEL.jfRef;
  a.comT = (FEEL.commitMin + (FEEL.commitMax - FEEL.commitMin) * m.rng.next()) * Math.min(Math.max(jf, FEEL.gapMulMin), FEEL.gapMulMax);
  a.jkT = 0;
}

function jockey(m, team, p, owner, dt) {
  const pc = team.perc, sk = team.skill, a = p.ai;
  const gx = ownGoalX(team), gy = FIELD.cy;
  const dxg = gx - pc.x, dyg = gy - pc.y, dg = Math.sqrt(dxg * dxg + dyg * dyg) || 1;
  const osp = Math.sqrt(owner.vx * owner.vx + owner.vy * owner.vy);
  const d = Math.sqrt((pc.x - p.x) * (pc.x - p.x) + (pc.y - p.y) * (pc.y - p.y));
  const lead = Math.min(0.3, d / 90);
  if (a.jkTick !== m.tick - 1) { a.comOn = 0; drawCommit(m, sk, a); }     // a fresh press
  a.jkTick = m.tick;
  if (a.comOn <= 0 && d <= FEEL.jockeyNear) {
    a.jkT += dt;
    let rate = 1;
    if (dg < FEEL.nearGoal) rate *= FEEL.nearGoalRate;
    if (osp < FEEL.stillSpeed) rate *= FEEL.stillRate;
    a.comT -= dt * rate;
    if (a.comT <= 0 && a.jkT >= FEEL.commitMinWait) a.comOn = FEEL.commitTime;
  }
  if (a.comOn > 0) {
    // commit: in at the ball
    a.comOn -= dt;
    if (a.comOn <= 0) drawCommit(m, sk, a);
    S[TX] = pc.x + owner.vx * lead; S[TY] = pc.y + owner.vy * lead; moveTo(p, true, 1.5);
    if (d < 18 && d > 8 && a.slideCd <= 0 && m.rng.next() < sk.slide * dt) slideAt(team, p, owner);
    return;
  }
  let stand = FEEL.standK * (1 - sk.aggression) * sk.pressDist;
  if (dg < FEEL.nearGoal) stand *= FEEL.standNearGoal;
  stand = Math.min(Math.max(stand, FEEL.standMin), FEEL.standMax);
  S[TX] = pc.x + owner.vx * lead + (dxg / dg) * stand;
  S[TY] = pc.y + owner.vy * lead + (dyg / dg) * stand;
  if (d > FEEL.jockeyNear) moveTo(p, true, 1.5);
  else moveTo(p, false, FEEL.jockeyArrive);
}

// feel, receive assist (team.recv): the human's player a human pass was played to runs to meet
// it - the earliest point he reaches at run pace (sprinting when that is tight) - and once he
// is on the ball's line ahead of it, waits there for it (no head-on rush: a hot ball ricochets).
function receiveRun(team, p) {
  const run = PLAYER.run * team.skill.speed * p.spd * p.sta * S[WSPD];
  if (S[BSP] > 1) {
    const rx = p.x - S[BX], ry = p.y - S[BY];
    const along = rx * S[BDX] + ry * S[BDY];
    const ex = rx - S[BDX] * along, ey = ry - S[BDY] * along;
    S[BT] = S[BSTOP]; ballAt();
    const reach = (S[IX] - S[BX]) * S[BDX] + (S[IY] - S[BY]) * S[BDY];
    if (along > 0 && along < reach + 2 && ex * ex + ey * ey < (PLAYER.controlR - 1.5) * (PLAYER.controlR - 1.5)) {
      p.cmd.mx = 0; p.cmd.my = 0;
      return;
    }
  }
  S[MAXSP] = run; interceptTime(p);
  const dx = S[IX] - p.x, dy = S[IY] - p.y;
  const d = Math.sqrt(dx * dx + dy * dy);
  S[TX] = S[IX]; S[TY] = S[IY];
  moveTo(p, d - PLAYER.controlR > run * FEEL.recvSprintAt * S[IT], FEEL.recvArrive);
}

function slideAt(team, p, owner) {
  const pc = team.perc, a = p.ai, c = p.cmd;
  const sx = pc.x + owner.vx * 0.2 - p.x, sy = pc.y + owner.vy * 0.2 - p.y;
  const sl = Math.sqrt(sx * sx + sy * sy) || 1;
  c.mx = sx / sl; c.my = sy / sl; c.tacklePressed = true;
  a.slideCd = 1.6;
}

// mateDefend (opt-in, a human side outside lock mode, the opposition on the ball): the
// cover man - goal-side of the ball - steps up and presses the carrier once it is within
// MATE_PRESS_NEAR of him, unless the human is already on it (within MATE_PRESS_CLEAR of the
// ball and goal-side of it). Holding his cover spot he may still slide in when the carrier
// passes close (8..18 px, at the side's slide rate). The human always stays the chaser.
const MATE_PRESS_CLEAR = 24;
const MATE_PRESS_NEAR = 22;

// Loose balls on a human side (docs/specs/prio-2-team-ai.md 1, thinkTeam): the human's player is
// "going for it" when he is within LOOSE_NEAR s of it or running at the meeting point at LOOSE_ON
// px/s or more; while he is, a mate takes it only if LOOSE_CLEAR s quicker (LOOSE_KEEP once he is
// the chaser).
const LOOSE_CLEAR = TEAMAI.looseClear, LOOSE_KEEP = TEAMAI.looseKeep;
const LOOSE_NEAR = TEAMAI.looseNear, LOOSE_ON = TEAMAI.looseOn;

// Tests only (tools/engine_test.mjs, check o): where the AI's roll model puts a perceived ball
// `pc` ({ x, y, vx, vy }) after t seconds in match m (its grip), through the same prepBall /
// ballAt the AI thinks with. Result in out[0], out[1]. Never called by the game.
export function rollPrediction(m, pc, t, out) {
  S[GA] = BALL.rollDecel * m.grip; S[GK] = BALL.groundDrag * m.grip;
  prepBall(pc);
  S[BT] = t; ballAt();
  out[0] = S[IX]; out[1] = S[IY];
  return out;
}

// ---- entry ------------------------------------------------------------------
export function thinkTeam(m, team, dt) {
  const b = m.ball, sk = team.skill, rng = m.rng, side = team.side;
  const opp = m.teams[1 - team.idx];
  S[GA] = BALL.rollDecel * m.grip; S[GK] = BALL.groundDrag * m.grip; S[WSPD] = m.speed;
  perceive(m, team, dt);
  const pc = team.perc;
  const owner = b.owner;
  const weHave = owner !== null && owner.team === team;
  const theyHave = owner !== null && !weHave;
  const human = team.ctrl ? team.selected : -1;
  // co-op (match.js team.h2): the second human's player, skipped like the first (-1: none)
  const human2 = team.h2.ctrl !== null ? team.h2.selected : -1;
  // feel: the receiver of our human's pass, played by the AI until he has it (match.js team.recv;
  // recv2 for co-op's P2)
  const recv = team.recv, recv2 = team.h2.recv;
  // auto-switch's loose-ball hand-over (match.js h.lchase): the player control was just handed to
  // keeps running to the ball under the AI until the human steers elsewhere (lc2: co-op's P2)
  let lc = team.lchase, lc2 = team.h2.lchase;
  // feel: the opposition carrier is the player a human controls -> our chaser jockeys him
  const ot = owner !== null ? owner.team : null;
  const jock = m.feel && theyHave && (ot.ctrl && ot.players[ot.selected] === owner ||
    ot.h2.ctrl !== null && ot.players[ot.h2.selected] === owner);
  // assist: a human picks his player and the mates help him (1p/2p, career manager). In
  // lock mode (career pro) the human only ever plays team.lock, so the mates play on.
  const assist = human >= 0 && team.lock < 0;
  const hold = m.drill !== null && m.drill.hold[team.idx];
  if (team.call > 0) team.call -= dt;
  const gx = ownGoalX(team), gy = FIELD.cy;
  const bxN = Math.min(Math.max((pc.x - gx) * side / FIELD.w, 0), 1);
  const byN = Math.min(Math.max((pc.y - FIELD.y0) / FIELD.h, 0), 1);
  team.marked = null;

  // Who goes to the ball: best intercept time, with hysteresis. (mate: the best of the players
  // no human plays, for the human side's loose-ball rule below)
  let chaser = null, cover = null, press = false, mateHelp = false, mate = null;
  if (!weHave) {
    prepBall(pc);
    let bt = 1e9, mt = 1e9;
    for (let i = 1; i < 5; i++) {
      const p = team.players[i];
      // The locked player is only a candidate while a pass is on its way to him.
      if (!assist && i === human && p !== m.passTarget) { p.ai.it = 9; continue; }
      if (p.state !== PS.NORMAL || p.off) { p.ai.it = 9; continue; }
      S[MAXSP] = PLAYER.sprint * sk.speed * p.spd * p.sta * S[WSPD];
      interceptTime(p);
      let t = S[IT];
      p.ai.it = t; p.ai.ix = S[IX]; p.ai.iy = S[IY];
      if (p === team.chaser) t -= 0.18;
      if (p === m.passTarget) t -= 0.5;
      if (t < bt) { bt = t; chaser = p; }
      if (i !== human && i !== human2 && t < mt) { mt = t; mate = p; }
    }
    if (assist) {
      // Mates leave the ball to the human (co-op: to the human nearer it, by intercept time;
      // ties P1) while the opposition has it. A loose ball (docs/specs/prio-2-team-ai.md 1): the
      // best mate goes for it when he is clearly quicker (LOOSE_CLEAR; LOOSE_KEEP once he is
      // going), or whenever the human's player is not going for it himself - unless it is our
      // own pass on its way (the old rule: the human's receiver has it).
      let hp = team.players[human];
      if (human2 >= 0 && team.players[human2].ai.it < hp.ai.it) hp = team.players[human2];
      const isH = chaser === team.players[human] || human2 >= 0 && chaser === team.players[human2];
      if (theyHave || chaser === null) {
        if (!isH) chaser = hp;
      } else {
        let on = true;
        if (m.passTarget === null || m.passTarget.team !== team) {
          const dx = hp.ai.ix - hp.x, dy = hp.ai.iy - hp.y;
          on = hp.state === PS.NORMAL && (hp.ai.it < LOOSE_NEAR ||
            hp.vx * dx + hp.vy * dy >= LOOSE_ON * Math.sqrt(dx * dx + dy * dy));
        }
        if (isH) { if (!on && mate !== null) chaser = mate; }
        else if (on && chaser.ai.it > hp.ai.it - (chaser === team.chaser ? LOOSE_KEEP : LOOSE_CLEAR)) chaser = hp;
      }
      // co-op: an AI mate's pass to a mate no human plays - he goes to meet it (takeBall then
      // gives him to a human)
      const pt = m.passTarget;
      if (human2 >= 0 && !theyHave && pt !== null && pt.team === team && pt.idx !== human && pt.idx !== human2 &&
        !pt.keeper && pt.state === PS.NORMAL) chaser = pt;
    }
    // A human's one-two on its way out: the mate it was played to goes to meet it.
    const gg = team.giveGo, g2 = team.h2.giveGo;
    if (gg.on && !gg.back && !theyHave && gg.to.state === PS.NORMAL && gg.to.idx !== human && gg.to.idx !== human2) chaser = gg.to;
    if (g2.on && !g2.back && !theyHave && g2.to.state === PS.NORMAL && g2.to.idx !== human && g2.to.idx !== human2) chaser = g2.to;
    if (recv !== null) chaser = recv;
    if (recv2 !== null) chaser = recv2;
    // (a hand-over gives way to a mate clearly quicker to the ball: the human's player is his again)
    if (lc !== null) { if (mate !== null && mate.ai.it < lc.ai.it - LOOSE_CLEAR) { team.lchase = null; lc = null; } else chaser = lc; }
    if (lc2 !== null) { if (mate !== null && mate.ai.it < lc2.ai.it - LOOSE_CLEAR) { team.h2.lchase = null; lc2 = null; } else chaser = lc2; }
    // Second man: goal-side cover.
    const dxg = gx - pc.x, dyg = gy - pc.y, dg = Math.sqrt(dxg * dxg + dyg * dyg) || 1;
    // (A human side's cover man steps in and challenges once the ball nears our box.)
    const cd = assist && theyHave && dg < 115 ? 0 : Math.min(30 * sk.pressDist, dg * 0.6);
    const cx = pc.x + (dxg / dg) * cd, cy = pc.y + (dyg / dg) * cd;
    let bd = 1e9;
    for (let i = 1; i < 5; i++) {
      const p = team.players[i];
      if (p === chaser || i === human || i === human2 || p.state !== PS.NORMAL || p.off) continue;
      let d = Math.sqrt((p.x - cx) * (p.x - cx) + (p.y - cy) * (p.y - cy));
      if (p === team.cover) d -= 10;
      if (d < bd) { bd = d; cover = p; }
    }
    if (cover !== null) { cover.ai.ix = cx; cover.ai.iy = cy; }
    if (cover !== null && assist && theyHave && team.mateDefend && !owner.holding) {
      mateHelp = true;
      const hp = team.players[human];
      let hOn = (hp.x - pc.x) * side < 0 &&
        Math.sqrt((hp.x - pc.x) * (hp.x - pc.x) + (hp.y - pc.y) * (hp.y - pc.y)) <= MATE_PRESS_CLEAR;
      if (!hOn && human2 >= 0) {
        // co-op: either human on it
        const h2 = team.players[human2];
        hOn = (h2.x - pc.x) * side < 0 &&
          Math.sqrt((h2.x - pc.x) * (h2.x - pc.x) + (h2.y - pc.y) * (h2.y - pc.y)) <= MATE_PRESS_CLEAR;
      }
      press = !hOn && (cover.x - pc.x) * side < 0 &&
        Math.sqrt((cover.x - pc.x) * (cover.x - pc.x) + (cover.y - pc.y) * (cover.y - pc.y)) < MATE_PRESS_NEAR;
    }
  }
  team.chaser = chaser; team.cover = cover;
  if (!weHave) markAssign(team, opp, owner, chaser, cover, human, human2);
  S[PHASE] = weHave ? sk.push : theyHave ? -sk.drop : 0;
  S[BXN] = bxN; S[BYN] = byN;
  _anc = null; _run = null; _lnk = null;
  if (weHave && !owner.keeper) supportRoles(team, owner, human, human2);

  for (let i = 0; i < 5; i++) {
    if (i === human && team.players[i] !== recv && team.players[i] !== lc ||
      i === human2 && team.players[i] !== recv2 && team.players[i] !== lc2) {
      // Lock mode: the pro's support spot is where he actually is, so mates space around him.
      if (!assist) { const hp = team.players[i]; hp.ai.supX = hp.x; hp.ai.supY = hp.y; }
      continue;
    }
    const p = team.players[i], a = p.ai, c = p.cmd;
    clearCmd(c);
    // drills (match.js m.drill): a player out of the drill does nothing; a held side's players
    // stand still unless on the ball or running onto a human's pass
    if (p.off) continue;
    if (hold && owner !== p && p !== recv && p !== recv2) continue;
    if (a.slideCd > 0) a.slideCd -= dt;
    if (p.keeper) { keeperThink(m, team, opp, p, dt); continue; }
    if (owner === p) { carrierThink(m, team, opp, p, dt); continue; }
    a.act = ACT.NONE;
    // without the ball: the next spell with it picks a support spot at once
    if (!weHave) a.supT = 0;
    if (p.state !== PS.NORMAL) continue;

    if (p === recv || p === recv2) {
      receiveRun(team, p);
    } else if (p === chaser) {
      if (!theyHave) {
        S[TX] = a.ix; S[TY] = a.iy; moveTo(p, true, 1.5);
      } else if (owner.holding) {
        defendThink(team, opp, p, owner);
      } else if (jock) {
        jockey(m, team, p, owner, dt);
      } else {
        pressCarrier(m, team, p, owner, dt);
      }
    } else if (weHave) {
      supportThink(m, team, opp, p, owner, dt);
    } else if (p === cover && press) {
      pressCarrier(m, team, p, owner, dt);
    } else if (p === cover) {
      const d = Math.sqrt((a.ix - p.x) * (a.ix - p.x) + (a.iy - p.y) * (a.iy - p.y));
      a.supX = a.ix; a.supY = a.iy;
      S[TX] = a.ix; S[TY] = a.iy; moveTo(p, d > 30, 4);
      if (mateHelp) {
        const db = Math.sqrt((pc.x - p.x) * (pc.x - p.x) + (pc.y - p.y) * (pc.y - p.y));
        if (db < 18 && db > 8 && a.slideCd <= 0 && rng.next() < sk.slide * dt) slideAt(team, p, owner);
      }
    } else {
      defendThink(team, opp, p, owner);
    }
  }
}
