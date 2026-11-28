// Penalty shoot-out (ST.PENS). Opt-in: only a match created with `pens: true` that is level
// at full time comes here (match.js endHalf sets m.pensDue; stepMatch calls startPens after
// PEN.startDelay, then stepPens every tick until the shoot-out is decided).
// Pure logic, no DOM, and nothing allocated per tick: m.pk and its typed arrays are built
// once (makePens, at createMatch or on the first startPens).
//
// Every kick is taken at the right-hand goal (FIELD.x1) so the camera stays put: at each
// kick's setup the kicking team's side is set to 1 and the keeping team's to -1, so doShoot,
// inOwnArea and keeperTouch work unchanged. Five kicks each, alternating, then sudden death;
// takers in PEN_ORDER by player index. The match score, goal log, shots, saves and pstat are
// never changed (scoreGoal is not called; the stats are restored from a snapshot every tick).
// Penalty practice (a training drill, m.drill.kicks > 0): that many kicks each, alternating,
// whatever the score, then full time (src/training/logic.js); no drill: as above, unchanged.
//
// API:
//   PEN_ORDER = [3, 4, 2, 1, 0]   takers by player index (kick k uses PEN_ORDER[k % 5])
//   PK = { SETUP, AIM, FLIGHT, RESULT }   m.pk.phase
//   PK_HIST = 40                  kicks per side held in m.pk.hist
//   makePens(m) -> pk             the record (createMatch builds it when opts.pens)
//   startPens(m)                  start a shoot-out now (tests, penalty practice)
//   stepPens(m, dt)               one tick (stepMatch, in ST.PENS)
//   skipPens(m)                   abandon: back to FULLTIME with no shoot-out (idempotent)
//
// Co-op (a second human on a side, team.h2): that side's kicks alternate P1, P2, P1... (its
// kick k: P1 when k is even), and its keeper is P1 for the other side's odd kicks (1st, 3rd..)
// and P2 for its even ones. The human on duty gets that player as his selection (the other
// human's selection moves off it).
//
// m.pk fields: phase, t (time in phase), first (team that kicked first), n (kicks taken,
// both sides), kt (kicking team), taker / keeper (players), humanT / humanK (that player is
// human-controlled this kick), slotT / slotK (the input slot driving them, or null), whoT / whoK
// (which human: 0 P1, 1 P2 - co-op, team.h2), aimY (-1 top post side .. 1 bottom), charge (the strike's),
// dived, started (the taker has begun: the human keeper may dive), scored / saved (last
// kick), hist (Int8Array(2 * PK_HIST): [team * PK_HIST + kick] -1 not taken, 0 missed,
// 1 scored), taken [n0, n1], winner (-1 until decided), the stat snapshot (snap, stats,
// pstat, side), the CPU taker's plan (cpuAim, cpuCharge, cpuAt) and the CPU keeper's
// (gkDir -1 / 0 / 1, gkAt).

import { FIELD, GOAL, KICK, KEEPER, PEN } from '../config.js';
import { ST, PS, EV, emit } from './defs.js';
import { resetPlayer, resetBall, clearCmd, doShoot, updatePlayer, updateBall, possession } from './match.js';

export const PEN_ORDER = [3, 4, 2, 1, 0];
export const PK = { SETUP: 0, AIM: 1, FLIGHT: 2, RESULT: 3 };
export const PK_HIST = 40;

const D = 0.5;            // fractional fields are born fractional (see match.js)
const ROW_X = FIELD.cx + 8, ROW_DX = 13, ROW_DY = 13;   // the waiting players' rows
// The keeper's line: KEEPER.lineMin off the goal line, where keepers stand in open play (any
// closer and the goal frame, drawn in front of him, hides half of him).
const GK_X = FIELD.x1 - KEEPER.lineMin;

export function makePens(m) {
  const pk = {
    phase: PK.SETUP, t: D, first: 0, n: 0, kt: 0, taker: null, keeper: null,
    humanT: false, humanK: false, slotT: null, slotK: null, whoT: 0, whoK: 0, aimY: D, charge: D, dived: false, started: false,
    scored: false, saved: false, winner: -1,
    hist: new Int8Array(2 * PK_HIST), taken: [0, 0],
    snap: false, stats: new Int32Array(4), pstat: new Int16Array(m.pstat.length), side: new Int8Array(2),
    cpuAim: D, cpuCharge: D, cpuAt: D, gkDir: 0, gkAt: D,
  };
  pk.t = 0; pk.aimY = 0; pk.charge = 0; pk.cpuAim = 0; pk.cpuCharge = 0; pk.cpuAt = 0; pk.gkAt = 0;
  pk.hist.fill(-1);
  return pk;
}

function restoreStats(m) {
  const pk = m.pk, s = pk.stats;
  m.shots[0] = s[0]; m.shots[1] = s[1]; m.saves[0] = s[2]; m.saves[1] = s[3];
  m.pstat.set(pk.pstat);
}

export function startPens(m) {
  if (m.pk === null) m.pk = makePens(m);
  const pk = m.pk, s = pk.stats;
  s[0] = m.shots[0]; s[1] = m.shots[1]; s[2] = m.saves[0]; s[3] = m.saves[1];
  pk.pstat.set(m.pstat);
  pk.side[0] = m.teams[0].side; pk.side[1] = m.teams[1].side;
  pk.snap = true;
  m.pensDue = false; m.pensDone = false; m.pensScore[0] = 0; m.pensScore[1] = 0;
  m.state = ST.PENS; m.stateT = 0;
  m.passTarget = null; m.passFrom = null; m.shotBy = null;
  m.teams[0].call = 0; m.teams[1].call = 0;
  const b = m.ball;
  if (b.owner !== null) { b.owner.holding = false; b.owner = null; }
  pk.hist.fill(-1); pk.taken[0] = 0; pk.taken[1] = 0; pk.n = 0; pk.winner = -1;
  pk.first = m.rng.next() < 0.5 ? 0 : 1;
  pk.kt = pk.first;
  setupKick(m);
}

// Places everyone for the next kick (team pk.kt, its next taker in PEN_ORDER).
function setupKick(m) {
  const pk = m.pk, kt = pk.kt, kick = m.teams[kt], keep = m.teams[1 - kt];
  kick.side = 1; keep.side = -1;
  const taker = kick.players[PEN_ORDER[pk.taken[kt] % 5]], keeper = keep.players[0];
  pk.taker = taker; pk.keeper = keeper;
  pk.phase = PK.SETUP; pk.t = 0; pk.aimY = 0; pk.charge = 0;
  pk.dived = false; pk.started = false; pk.scored = false; pk.saved = false; pk.gkDir = 0; pk.gkAt = 0;
  pk.humanT = !!kick.ctrl && (kick.lock < 0 || kick.lock === taker.idx);
  pk.humanK = !!keep.ctrl && keep.lock < 0;
  // co-op: P2 on the kicking side's even kicks (2nd, 4th..), in goal for the other's
  const odd = (pk.taken[kt] & 1) === 1;
  pk.whoT = pk.humanT && kick.h2.ctrl !== null && odd ? 1 : 0;
  pk.whoK = pk.humanK && keep.h2.ctrl !== null && odd ? 1 : 0;
  pk.slotT = pk.humanT ? (pk.whoT ? kick.h2.ctrl : kick.ctrl) : null;
  pk.slotK = pk.humanK ? (pk.whoK ? keep.h2.ctrl : keep.ctrl) : null;
  const sx = FIELD.x1 - PEN.spotDist, cy = FIELD.cy;
  const b = m.ball;
  resetBall(b, sx, cy);
  b.lastTouch = null; b.roll = 0;
  resetPlayer(taker, sx - 5, cy);               // faces the goal (side 1)
  resetPlayer(keeper, GK_X, cy);                // faces the taker (side -1)
  for (let t = 0; t < 2; t++) {
    const tm = m.teams[t];
    let j = 0;
    for (let i = 0; i < 5; i++) {
      const p = tm.players[i];
      if (p === taker || p === keeper) continue;
      resetPlayer(p, ROW_X + j * ROW_DX, cy + (t === 0 ? -ROW_DY : ROW_DY));
      p.fx = 1; p.fy = 0;
      j++;
    }
    tm.chaser = null; tm.cover = null;
  }
  // HUD markers: the human taker, or 0 for the human keeper (lock mode keeps its player)
  if (pk.humanT) duty(kick, pk.whoT, taker.idx);
  if (pk.humanK) duty(keep, pk.whoK, 0);
}

// Human `who` (0 P1, 1 P2) of `team` plays player i this kick; the other human never shares him.
function duty(team, who, i) {
  const h2 = team.h2;
  if (who === 0) {
    if (h2.ctrl !== null && h2.selected === i) h2.selected = team.selected;
    team.selected = i;
  } else {
    if (team.selected === i) team.selected = h2.selected;
    h2.selected = i;
  }
}

export function stepPens(m, dt) {
  const pk = m.pk, b = m.ball, ps = m.players;
  pk.t += dt;
  for (let i = 0; i < 10; i++) {
    const p = ps[i];
    p.px = p.x; p.py = p.y;
    if (p !== pk.taker && p !== pk.keeper) { clearCmd(p.cmd); p.vx = 0; p.vy = 0; }
  }
  switch (pk.phase) {
    case PK.SETUP:
      b.px = b.x; b.py = b.y; b.pz = b.z;
      if (pk.t >= PEN.setupTime) {
        pk.phase = PK.AIM; pk.t = 0;
        startAim(m);
        emit(m, EV.WHISTLE, 0, 0, 0);
      }
      break;
    case PK.AIM:
      b.px = b.x; b.py = b.y; b.pz = b.z;
      aim(m, dt);
      break;
    case PK.FLIGHT:
      flight(m, dt);
      break;
    default:   // RESULT
      settle(m, dt);
      if (pk.t >= PEN.resultTime) afterKick(m);
      break;
  }
  if (pk.snap) restoreStats(m);
}

function startAim(m) {
  const pk = m.pk;
  if (pk.humanT) return;
  // CPU taker: where, how hard, and the run-up (shown as charging) before the strike.
  const rng = m.rng;
  const r = rng.next(), side = rng.next() < 0.5 ? -1 : 1;
  pk.cpuAim = r < PEN.cpuCorner ? side : r < PEN.cpuCorner + PEN.cpuCentre ? 0 : side * 0.5;
  pk.cpuCharge = PEN.cpuChargeMin + (PEN.cpuChargeMax - PEN.cpuChargeMin) * rng.next();
  pk.cpuAt = PEN.cpuRunMin + (PEN.cpuRunMax - PEN.cpuRunMin) * rng.next();
  pk.started = true;
}

// The keeper during AIM and FLIGHT. Human: UP/DOWN along the line, PASS or SHOOT with the
// stick up or down dives that way (once the taker has started, once per kick). CPU: stands
// until his planned dive (set at the strike).
function keeperStep(m, dt) {
  const pk = m.pk, kp = pk.keeper, c = kp.cmd;
  clearCmd(c);
  if (kp.state === PS.NORMAL) {
    if (pk.humanK) {
      const s = pk.slotK;
      let my = s.my;
      if (my > 1) my = 1; else if (my < -1) my = -1;
      c.my = my * PEN.keeperShuffle;
      if (!pk.dived && pk.started && (s.passPressed || s.shootPressed) && (my > 0.3 || my < -0.3)) {
        c.divePressed = true; c.diveDir = my > 0 ? 1 : -1; pk.dived = true;
      }
    } else if (!pk.dived && pk.phase === PK.FLIGHT && pk.gkDir !== 0 && pk.t >= pk.gkAt) {
      c.divePressed = true; c.diveDir = pk.gkDir; pk.dived = true;
    }
  }
  updatePlayer(m, kp, dt);
  if (kp.state === PS.NORMAL) {
    // on his line, between the posts
    const lim = GOAL.half - 3;
    kp.x = GK_X; kp.vx = 0;
    if (kp.y < FIELD.cy - lim) { kp.y = FIELD.cy - lim; if (kp.vy < 0) kp.vy = 0; }
    else if (kp.y > FIELD.cy + lim) { kp.y = FIELD.cy + lim; if (kp.vy > 0) kp.vy = 0; }
  }
}

function aim(m, dt) {
  const pk = m.pk, tk = pk.taker;
  keeperStep(m, dt);
  if (pk.humanT) {
    const s = pk.slotT;
    let my = s.my;
    if (my > 1) my = 1; else if (my < -1) my = -1;
    if (my > 0.2 || my < -0.2) {
      // the aim follows the stick; a centred stick keeps it
      const st = PEN.aimRate * dt, d = my - pk.aimY;
      pk.aimY = d > st ? pk.aimY + st : d < -st ? pk.aimY - st : my;
    }
    if (s.shoot) {
      tk.charging = true; pk.started = true;
      tk.charge = Math.min(1, tk.charge + dt / KICK.chargeTime);
    } else if (tk.charging) {
      strike(m, tk.charge);
      return;
    }
    if (pk.t >= PEN.aimMax) { pk.aimY = 0; strike(m, 0.5); }
  } else {
    const k = pk.t / pk.cpuAt;
    tk.charging = true; tk.charge = pk.cpuCharge * (k < 1 ? k : 1);
    if (pk.t >= pk.cpuAt) { pk.aimY = pk.cpuAim; strike(m, pk.cpuCharge); }
  }
}

function strike(m, charge) {
  const pk = m.pk, tk = pk.taker, c = tk.cmd, b = m.ball;
  clearCmd(c);
  c.hasAim = true; c.aimX = FIELD.x1; c.aimY = FIELD.cy + pk.aimY * (GOAL.half - KICK.cornerInset);
  c.err = pk.humanT
    ? (KICK.humanAimErr + KICK.humanAimErrCharge * charge) * tk.aim * PEN.humanErrMul
    : tk.team.skill.aimErr * tk.aim * PEN.cpuErrMul;
  pk.charge = charge;
  doShoot(m, tk, charge);
  clearCmd(c);
  pk.phase = PK.FLIGHT; pk.t = 0; pk.started = true;
  if (!pk.humanK) {
    // CPU keeper: reads the side the shot will cross the line, or guesses.
    const rng = m.rng, sk = pk.keeper.team.skill;
    let read = sk.keeperRead * PEN.readMul;
    if (read > 1) read = 1;
    if (rng.next() < read) {
      const dy = (b.vx > 1 ? b.y + b.vy * (FIELD.x1 - b.x) / b.vx : b.y) - FIELD.cy;
      pk.gkDir = dy > PEN.centreBand ? 1 : dy < -PEN.centreBand ? -1 : 0;
    } else {
      const r = rng.next();
      pk.gkDir = r < 1 / 3 ? -1 : r < 2 / 3 ? 0 : 1;
    }
    pk.gkAt = PEN.cpuDiveDelay;
  }
}

function flight(m, dt) {
  const pk = m.pk, tk = pk.taker, b = m.ball;
  clearCmd(tk.cmd);
  updatePlayer(m, tk, dt);
  keeperStep(m, dt);
  updateBall(m, dt);
  if (!b.out && b.inGoal === 0) possession(m);
  // A shot off the post that stays in play may still go in; one coming back out is a miss.
  if (b.inGoal !== 0) endKick(m, true);
  else if (b.out || b.owner !== null || b.vx < -1 || pk.t >= PEN.flightMax) endKick(m, false);
}

function endKick(m, scored) {
  const pk = m.pk, kt = pk.kt, tk = pk.taker, k = pk.taken[kt];
  pk.scored = scored;
  pk.saved = !scored && m.ball.lastTouch === pk.keeper;
  if (k < PK_HIST) pk.hist[kt * PK_HIST + k] = scored ? 1 : 0;
  pk.taken[kt] = k + 1; pk.n++;
  if (scored) {
    m.pensScore[kt]++;
    tk.state = PS.CELEBRATE; tk.stateT = 0; tk.animT = 0; tk.charging = false; tk.charge = 0;
  }
  pk.phase = PK.RESULT; pk.t = 0;
  emit(m, EV.PEN, scored ? 1 : 0, kt, 0);
}

// RESULT: the ball and the two players settle; nobody plays it.
function settle(m, dt) {
  const pk = m.pk;
  clearCmd(pk.taker.cmd); clearCmd(pk.keeper.cmd);
  updatePlayer(m, pk.taker, dt);
  updatePlayer(m, pk.keeper, dt);
  updateBall(m, dt);
}

// Decided? In the first five each, as soon as one side cannot catch up; then sudden death at
// the end of any round with unequal scores; after PEN.maxRounds each, at random.
function afterKick(m) {
  const pk = m.pk, s = m.pensScore, t0 = pk.taken[0], t1 = pk.taken[1];
  const dk = m.drill !== null ? m.drill.kicks : 0;
  if (dk > 0) {
    // penalty practice (a drill): dk kicks each whatever the score, then over
    if (t0 < dk || t1 < dk) { pk.kt = 1 - pk.kt; setupKick(m); return; }
    finish(m, s[0] >= s[1] ? 0 : 1);
    return;
  }
  let w = -1;
  if (t0 < 5 || t1 < 5) {
    const r0 = t0 < 5 ? 5 - t0 : 0, r1 = t1 < 5 ? 5 - t1 : 0;
    if (s[0] > s[1] + r1) w = 0;
    else if (s[1] > s[0] + r0) w = 1;
  } else if (t0 === t1) {
    if (s[0] !== s[1]) w = s[0] > s[1] ? 0 : 1;
    else if (t0 >= PEN.maxRounds) { w = m.rng.next() < 0.5 ? 0 : 1; s[w]++; }
  }
  if (w < 0) { pk.kt = 1 - pk.kt; setupKick(m); return; }
  finish(m, w);
}

function finish(m, w) {
  const pk = m.pk;
  pk.winner = w;
  restoreStats(m);
  m.teams[0].side = pk.side[0]; m.teams[1].side = pk.side[1];
  m.pensDone = true;
  m.state = ST.FULLTIME; m.stateT = 0;
  for (let i = 0; i < 10; i++) {
    const p = m.players[i];
    p.charging = false; p.charge = 0;
    if (p.team.idx === w) { p.state = PS.CELEBRATE; p.animT = i * 0.37; }
    else if (p.state === PS.CELEBRATE) p.state = PS.NORMAL;
  }
  emit(m, EV.FULL, w, 0, 0);
}

// Abandoning (SIM TO FULL TIME, the page closing): a shoot-out under way or still to come is
// dropped; the match is at FULLTIME as if it had none (the career simulates one instead).
export function skipPens(m) {
  if (m.state !== ST.PENS && !m.pensDue) return;
  const pk = m.pk;
  if (m.state === ST.PENS && pk !== null && pk.snap) {
    restoreStats(m);
    m.teams[0].side = pk.side[0]; m.teams[1].side = pk.side[1];
  }
  m.state = ST.FULLTIME; m.stateT = 0;
  m.pensDue = false; m.pensDone = false; m.pensScore[0] = 0; m.pensScore[1] = 0;
  const b = m.ball;
  if (b.owner !== null) { b.owner.holding = false; b.owner = null; }
  b.vx = 0; b.vy = 0; b.vz = 0; b.spin = 0;
  for (let i = 0; i < 10; i++) {
    const p = m.players[i];
    p.charging = false; p.charge = 0;
    if (p.state === PS.CELEBRATE) p.state = PS.NORMAL;
  }
}
