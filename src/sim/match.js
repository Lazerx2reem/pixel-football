// Match simulation: players, ball physics, possession, rules and game states.
// Pure logic - no DOM, no rendering, no audio - so it can run headless in Node.
// stepMatch() advances exactly one fixed tick (config.DT) and allocates nothing.

import {
  DT, FIELD, WALL_PAD, BOARD_H, GOAL, MATCH, PLAYER, KEEPER, BALL, KICK, AI, FORMATION,
  WORLD_W, WORLD_H, TEAM_INFO, PROFILE_KEYS,
} from '../config.js';
import { Rng } from './rng.js';
import { ST, PS, EV, ACT, FRAME, PSTAT, PSTAT_N, ownGoalX, oppGoalX, inOwnArea, emit } from './defs.js';
import { thinkTeam } from './ai.js';

// V8 only gives a property an unboxed-double shape if it is born holding a non-integer.
// A field that starts as the integer 0 and later receives 0.25 changes the object's hidden
// class, and the property accesses that saw both shapes fall back to slow paths that box
// every number they read. So: fractional fields are created holding D, then zeroed.
const D = 0.5;
const IDLE_TICKS = 60;   // no input for this many ticks -> the human is not playing (ctrlTicks)

export function makeInputSlot() {
  const s = {
    mx: D, my: D, pass: false, shoot: false, sprint: false,
    passPressed: false, shootPressed: false, sprintPressed: false,
  };
  s.mx = 0; s.my = 0;
  return s;
}

function makeBall() {
  const b = {
    x: D, y: D, z: D, px: D, py: D, pz: D,
    vx: D, vy: D, vz: D, spin: D,
    owner: null, lastTouch: null, shotId: 0, inGoal: 0, out: false, roll: D,
  };
  b.x = b.px = FIELD.cx; b.y = b.py = FIELD.cy; b.z = b.pz = 0;
  b.vx = 0; b.vy = 0; b.vz = 0; b.spin = 0; b.roll = 0;
  return b;
}

function makePlayer(team, idx) {
  const p = {
    team, idx, keeper: idx === 0, role: idx === 0 ? 0 : idx < 3 ? 1 : 2,
    gi: team.idx * 5 + idx,
    sheet: team.idx * 4 + (idx === 0 ? 3 : (idx - 1) % 3),
    // Per-player multipliers (career): pace, shot error, shot power, pass error, tackling.
    spd: D, aim: D, pow: D, pas: D, tak: D,
    x: D, y: D, px: D, py: D, vx: D, vy: D, fx: D, fy: D,
    state: PS.NORMAL, stateT: D, stateDur: D,
    sdx: D, sdy: D, slideV0: D, slideV1: D, slideHit: false,
    kickCd: D, stealCd: D, kickAnim: D, charge: D, charging: false, holding: false,
    lastShotRolled: -1,
    dir: 2, flip: team.side < 0, frame: 0, animT: D, jump: 0,
    cmd: {
      mx: D, my: D, sprint: false, shoot: false, passPressed: false, tacklePressed: false,
      divePressed: false, diveDir: D, passTo: null, hasAim: false, aimX: D, aimY: D, err: D,
    },
    ai: {
      decT: D, act: ACT.NONE, passTo: null, aimY: D, wantCharge: D, err: D,
      dribX: D, dribY: D, dribSprint: false, supX: D, supY: D, supT: D,
      slideCd: D, holdT: D, ix: D, iy: D, it: D, readShot: -1, readOff: D,
    },
  };
  const c = p.cmd, a = p.ai;
  p.spd = 1; p.aim = 1; p.pow = 1; p.pas = 1; p.tak = 1;
  p.x = p.y = p.px = p.py = p.vx = p.vy = p.fy = 0; p.fx = team.side;
  p.stateT = p.stateDur = p.sdx = p.sdy = p.slideV0 = p.slideV1 = 0;
  p.kickCd = p.stealCd = p.kickAnim = p.charge = p.animT = 0;
  c.mx = c.my = c.diveDir = c.aimX = c.aimY = c.err = 0;
  a.decT = a.aimY = a.wantCharge = a.err = a.dribX = a.dribY = a.supX = a.supY = a.supT = 0;
  a.slideCd = a.holdT = a.ix = a.iy = a.it = a.readOff = 0;
  return p;
}

function makeTeam(idx, side, skill, ctrl) {
  const team = {
    idx, side, skill, ctrl, selected: 3, players: [],
    perc: { x: D, y: D, z: D, vx: D, vy: D, vz: D },
    percDelay: D, seenShot: -1, chaser: null, cover: null, marked: null,
    // Career: lock = the only player (1..4) the human controls, or -1; call = time left on
    // the human's call for the ball. lastTouch/prevTouch = this side's claim on the ball
    // (who scored / who assisted), ended by a deliberate play of the other side.
    lock: -1, call: D, lastTouch: null, prevTouch: null,
    // Lock mode, stats only: ticks since the human's slot last had any stick/button input
    // (an integer, saturating; born idle so a pad nobody touches earns no control share).
    idleTicks: IDLE_TICKS,
    // Opt-in (createMatch autoSwitch / mateDefend). autoSwitch state: swCd cooldown before
    // the next automatic switch, swT time to the next loose-ball check, swTick the tick it
    // last ran (a gap = a stoppage), swOwn the team that last owned the ball, swPassN the
    // m.passSeq seen, swLost / swPass pending "lost the ball" / "the CPU passed" switches.
    autoSwitch: false, mateDefend: false,
    swCd: D, swT: D, swTick: -10, swOwn: -1, swPassN: 0, swLost: false, swPass: false,
  };
  const pc = team.perc;
  pc.x = FIELD.cx; pc.y = FIELD.cy; pc.z = pc.vx = pc.vy = pc.vz = 0; team.percDelay = 0;
  team.call = 0; team.swCd = 0; team.swT = 0;
  for (let i = 0; i < 5; i++) team.players.push(makePlayer(team, i));
  return team;
}

// opts: { mode: '1p'|'2p'|'demo'|'career', difficulty, seed, halfSeconds?, ctrl0?, ctrl1?,
//         skills?, profiles?, players?, lock?, info?, names? }
// `skills` ([name, name]) overrides the per-team AI profile (used by headless tests).
// Career options (any mode, all optional except `profiles` in mode 'career'):
//   profiles [skill0, skill1]  per-team skill objects (keys: PROFILE_KEYS); beat skills/difficulty
//   players  [[e x5], [e x5]]  e = { spd, aim, pow, pas, tak, sheet } copied onto the players
//   lock     [l0, l1]          1..4 = the only player that side's human controls, -1 = none
//   info     [{ name, chip }, { name, chip }] -> m.info (default TEAM_INFO)
//   names    string[10]        -> m.pname, indexed by player gi (default null)
// Opt-in options (any mode; off by default, and with them off nothing changes):
//   autoSwitch [b0, b1]  automatic player switching for that side's human (no effect without
//                        ctrl, or in lock mode): see autoSwitch() below
//   mateDefend [b0, b1]  the human side's AI mates help defend: while the opposition has the
//                        ball and the human is not on it, the cover man presses the carrier
//                        (with the side's aggression / slide; see ai.js thinkTeam)
// In mode 'career' ctrl0 and ctrl1 are taken as given (normally one of them null).
export function createMatch(opts) {
  const mode = opts.mode || '1p';
  const diff = opts.difficulty || 'normal';
  const half = opts.halfSeconds || MATCH.halfSeconds;
  let s0 = 'mate', s1 = diff, c0 = opts.ctrl0 || null, c1 = null;
  if (mode === '2p') { s1 = 'mate'; c1 = opts.ctrl1 || null; }
  else if (mode === 'demo') { s0 = 'normal'; s1 = 'normal'; c0 = null; }
  else if (mode === 'career') {
    if (!opts.profiles) throw new Error('createMatch: mode career needs opts.profiles');
    c1 = opts.ctrl1 || null;
  }
  if (opts.skills) { s0 = opts.skills[0]; s1 = opts.skills[1]; }
  let k0 = AI[s0], k1 = AI[s1];
  if (opts.profiles) { k0 = checkProfile(opts.profiles[0]); k1 = checkProfile(opts.profiles[1]); }

  const m = {
    mode, difficulty: diff, rng: new Rng(opts.seed || 1), tick: 0,
    state: ST.KICKOFF, stateT: D, half: 1, time: D, halfSeconds: D,
    score: [0, 0], shots: [0, 0], saves: [0, 0],
    teams: [], players: [], ball: makeBall(),
    ev: { n: 0, type: new Uint8Array(32), a: new Float32Array(32), x: new Float32Array(32), y: new Float32Array(32) },
    kickoffTeam: 0, firstKick: 0, scorer: null, lastGoalTeam: -1,
    restart: { x: D, y: D, team: 0, keeper: false },
    passTarget: null, passT: D, skip: false,
    passSeq: 0,                     // targeted passes played so far (autoSwitch reads it)
    // Career presentation: team names/chips for the HUD, player names by gi (or null).
    info: opts.info || TEAM_INFO, pname: opts.names || null,
    // Statistics, written by the sim and never read by it.
    pstat: new Int16Array(10 * PSTAT_N),
    glog: {
      n: 0, team: new Uint8Array(64), scorer: new Int8Array(64), assist: new Int8Array(64),
      min: new Uint8Array(64), og: new Uint8Array(64),
    },
    passFrom: null, shotBy: null,
    ctrlTicks: new Int32Array(2),   // ticks in PLAY with a human on a lock team, per team
    playTicks: 0,                   // ticks in PLAY (the denominator for ctrlTicks)
  };
  m.stateT = 0; m.time = half; m.halfSeconds = half; m.passT = 0; m.restart.x = 0; m.restart.y = 0;
  m.teams.push(makeTeam(0, 1, k0, c0));
  m.teams.push(makeTeam(1, -1, k1, c1));
  for (let t = 0; t < 2; t++) for (let i = 0; i < 5; i++) m.players.push(m.teams[t].players[i]);
  if (opts.players) {
    for (let t = 0; t < 2; t++) {
      const row = opts.players[t];
      for (let i = 0; i < 5; i++) {
        const e = row[i], p = m.teams[t].players[i];
        p.spd = num(e.spd, 'spd'); p.aim = num(e.aim, 'aim'); p.pow = num(e.pow, 'pow');
        p.pas = num(e.pas, 'pas'); p.tak = num(e.tak, 'tak');
        if (e.sheet !== undefined) p.sheet = e.sheet | 0;
      }
    }
  }
  if (opts.lock) {
    for (let t = 0; t < 2; t++) {
      const l = opts.lock[t];
      if (l !== -1 && !(l >= 1 && l <= 4 && (l | 0) === l)) throw new Error(`createMatch: bad lock ${l}`);
      m.teams[t].lock = l;
    }
  }
  for (let t = 0; t < 2; t++) {
    m.teams[t].autoSwitch = !!(opts.autoSwitch && opts.autoSwitch[t]);
    m.teams[t].mateDefend = !!(opts.mateDefend && opts.mateDefend[t]);
  }
  setupKickoff(m, 0);
  return m;
}

function num(v, key) {
  if (typeof v !== 'number' || !Number.isFinite(v)) throw new Error(`createMatch: bad ${key} ${v}`);
  return v;
}

function checkProfile(k) {
  for (let i = 0; i < PROFILE_KEYS.length; i++) num(k[PROFILE_KEYS[i]], PROFILE_KEYS[i]);
  return k;
}

// ---- statistics -------------------------------------------------------------
function stat(m, p, k) {
  const i = p.gi * PSTAT_N + k;
  if (m.pstat[i] < 32767) m.pstat[i]++;
}

// Every touch of the ball goes through here: the ball's last toucher and the side's claim.
function touch(m, p) {
  m.ball.lastTouch = p;
  const t = p.team;
  if (t.lastTouch !== p) { t.prevTouch = t.lastTouch; t.lastTouch = p; }
}

function clearClaims(m) {
  for (let t = 0; t < 2; t++) { m.teams[t].lastTouch = null; m.teams[t].prevTouch = null; }
}

// Dead ball / restart / end of half: nothing in flight carries over.
function clearPlay(m) {
  m.passFrom = null; m.shotBy = null;
  m.teams[0].call = 0; m.teams[1].call = 0;
}

// ---- setup helpers ----------------------------------------------------------
function resetPlayer(p, x, y) {
  p.x = p.px = x; p.y = p.py = y; p.vx = 0; p.vy = 0;
  p.fx = p.team.side; p.fy = 0;
  p.state = PS.NORMAL; p.stateT = 0;
  p.kickCd = 0; p.stealCd = 0; p.kickAnim = 0; p.charge = 0; p.charging = false; p.holding = false;
  p.ai.act = ACT.NONE; p.ai.decT = 0; p.ai.supT = 0; p.ai.holdT = 0; p.ai.slideCd = 0;
  p.ai.supX = x; p.ai.supY = y; p.ai.dribX = p.team.side; p.ai.dribY = 0;
  clearCmd(p.cmd);
}

function clearCmd(c) {
  c.mx = 0; c.my = 0; c.sprint = false; c.shoot = false; c.passPressed = false;
  c.tacklePressed = false; c.divePressed = false; c.passTo = null; c.hasAim = false; c.err = 0;
}

function resetBall(b, x, y) {
  b.x = b.px = x; b.y = b.py = y; b.z = b.pz = 0;
  b.vx = 0; b.vy = 0; b.vz = 0; b.spin = 0;
  b.owner = null; b.inGoal = 0; b.out = false;
}

function setupKickoff(m, teamIdx) {
  const { x0, x1, y0, cx, cy, w, h } = FIELD;
  m.state = ST.KICKOFF; m.stateT = 0; m.kickoffTeam = teamIdx; m.passTarget = null;
  clearPlay(m);
  resetBall(m.ball, cx, cy);
  for (let t = 0; t < 2; t++) {
    const team = m.teams[t];
    for (let i = 0; i < 5; i++) {
      const nb = FORMATION.kickoff[i];
      let x = team.side > 0 ? x0 + nb[0] * w : x1 - nb[0] * w;
      let y = y0 + nb[1] * h;
      if (t === teamIdx) {
        if (i === 3) { x = cx - team.side * 5; y = cy; }
        else if (i === 4) { x = cx - team.side * 16; y = cy + 30; }
      }
      resetPlayer(team.players[i], x, y);
    }
    team.selected = team.lock >= 0 ? team.lock : 3;
    team.chaser = null; team.cover = null;
    team.perc.x = cx; team.perc.y = cy; team.perc.z = 0; team.perc.vx = 0; team.perc.vy = 0; team.perc.vz = 0;
    team.percDelay = 0; team.seenShot = m.ball.shotId;
  }
}

// ---- kicks ------------------------------------------------------------------
function takeBall(m, p) {
  const b = m.ball, team = p.team, other = m.teams[1 - team.idx];
  const pf = m.passFrom;
  if (pf !== null) {
    if (pf !== p) {
      if (pf.team === team) stat(m, pf, PSTAT.PASS_OK);
      else stat(m, p, PSTAT.INTERCEPTS);
    }
    m.passFrom = null;
  }
  m.shotBy = null;
  b.owner = p; b.vz = 0; b.spin = 0; b.inGoal = 0;
  touch(m, p);
  if (p.state === PS.NORMAL) { other.lastTouch = null; other.prevTouch = null; }
  other.call = 0;
  if (p.idx === team.lock) team.call = 0;
  if (!p.holding) b.z = 0;
  p.charge = 0; p.charging = false;
  p.ai.act = ACT.NONE;
  p.ai.decT = team.skill.decide * (0.4 + 0.6 * m.rng.next());
  p.ai.holdT = 0;
  m.passTarget = null;
  if (team.ctrl && !p.keeper && team.lock < 0) team.selected = p.idx;
}

function kick(m, p, dx, dy, speed, vz, spin) {
  const b = m.ball;
  b.owner = null;
  b.x = p.x + dx * 5; b.y = p.y + dy * 5;
  b.vx = dx * speed; b.vy = dy * speed; b.vz = vz; b.spin = spin;
  if (vz > 0 && b.z <= 0) b.z = 0.01;
  touch(m, p); b.shotId++;
  const other = m.teams[1 - p.team.idx];
  other.lastTouch = null; other.prevTouch = null;
  m.passFrom = null;
  p.holding = false;
  p.kickCd = PLAYER.kickCooldown; p.kickAnim = PLAYER.kickAnim;
  p.fx = dx; p.fy = dy; p.charge = 0; p.charging = false;
  emit(m, EV.KICK, speed, b.x, b.y);
}

function doPass(m, p) {
  const c = p.cmd, team = p.team, rng = m.rng;
  let t = c.passTo;
  let ix = c.mx, iy = c.my;
  let il = Math.sqrt(ix * ix + iy * iy);
  if (il < 0.2) { ix = p.fx; iy = p.fy; il = Math.sqrt(ix * ix + iy * iy) || 1; }
  ix /= il; iy /= il;

  if (!t) {
    // Aim assist: best team-mate inside a cone around the stick direction.
    let best = -1e9;
    for (let i = 0; i < 5; i++) {
      const q = team.players[i];
      if (q === p) continue;
      const dx = q.x - p.x, dy = q.y - p.y;
      const d = Math.sqrt(dx * dx + dy * dy);
      if (d < 12) continue;
      const cos = (dx * ix + dy * iy) / d;
      if (cos < KICK.passCone) continue;
      const s = cos * 2 - d / 280 - (q.keeper ? 0.4 : 0);
      if (s > best) { best = s; t = q; }
    }
  }

  if (!t) {
    kick(m, p, ix, iy, 190, 0, 0);
    m.shotBy = null;
    return;
  }
  let dx = t.x - p.x, dy = t.y - p.y;
  let d = Math.sqrt(dx * dx + dy * dy) || 1;
  let spd = Math.min(Math.max(KICK.passBase + KICK.passPerPx * d, KICK.passMin), KICK.passMax);
  // Lead the receiver a little.
  const lead = (d / spd) * KICK.passLead;
  const tx = Math.min(Math.max(t.x + t.vx * lead, FIELD.x0 + 4), FIELD.x1 - 4);
  const ty = Math.min(Math.max(t.y + t.vy * lead, FIELD.y0 + 4), FIELD.y1 - 4);
  dx = tx - p.x; dy = ty - p.y; d = Math.sqrt(dx * dx + dy * dy) || 1;
  spd = Math.min(Math.max(KICK.passBase + KICK.passPerPx * d, KICK.passMin), KICK.passMax);
  dx /= d; dy /= d;
  const err = c.passTo ? c.err : (rng.next() * 2 - 1) * (0.02 * p.pas);   // = rng.sym(), written out
  const cs = Math.cos(err), sn = Math.sin(err);
  const rx = dx * cs - dy * sn, ry = dx * sn + dy * cs;
  const loft = d > KICK.passLoftDist ? KICK.passLoftVz : 0;
  kick(m, p, rx, ry, loft ? spd * 0.92 : spd, loft, 0);
  m.shotBy = null;
  stat(m, p, PSTAT.PASSES); m.passFrom = p;
  m.passTarget = t; m.passT = 0; m.passSeq++;
  if (team.ctrl && !t.keeper && team.lock < 0) team.selected = t.idx;
}

function doShoot(m, p, charge) {
  const c = p.cmd, team = p.team, rng = m.rng;
  const gx = oppGoalX(team), gy = FIELD.cy;
  const lim = GOAL.half - KICK.cornerInset;
  let tx, ty, err, onGoal = true;   // onGoal: a real attempt (AI aim or facing goal)
  if (c.hasAim) {
    tx = c.aimX; ty = c.aimY; err = rng.sym(c.err);
  } else {
    let ix = c.mx, iy = c.my;
    let il = Math.sqrt(ix * ix + iy * iy);
    if (il < 0.2) { ix = p.fx; iy = p.fy; il = Math.sqrt(ix * ix + iy * iy) || 1; }
    ix /= il; iy /= il;
    const gdx = gx - p.x, gdy = gy - p.y;
    const gl = Math.sqrt(gdx * gdx + gdy * gdy) || 1;
    if ((ix * gdx + iy * gdy) / gl > KICK.aimAssistCos && Math.abs(gdx) > 4) {
      // Facing goal: aim inside the posts. Up/down picks a corner.
      tx = gx;
      if (Math.abs(c.my) > 0.35) ty = gy + (c.my > 0 ? lim : -lim);
      else ty = Math.min(Math.max(Math.abs(ix) > 0.2 ? p.y + (iy / ix) * gdx : p.y, gy - lim), gy + lim);
    } else {
      tx = p.x + ix * 100; ty = p.y + iy * 100; onGoal = false;
    }
    err = (rng.next() * 2 - 1) * ((KICK.humanAimErr + KICK.humanAimErrCharge * charge) * p.aim);   // = rng.sym()
  }
  let dx = tx - p.x, dy = ty - p.y;
  const d = Math.sqrt(dx * dx + dy * dy) || 1;
  dx /= d; dy /= d;
  const speed = (KICK.shotMin + (KICK.shotMax - KICK.shotMin) * charge) * p.pow;
  const vz = KICK.shotVzMin + (KICK.shotVzMax - KICK.shotVzMin) * charge * charge;
  // Charged shots curl back toward the middle of the goal; start them wider to compensate.
  let spin = 0;
  if (charge > 0.35) {
    let sign = dx * (gy - ty);
    sign = Math.abs(gy - ty) < 3 ? (rng.next() < 0.5 ? -1 : 1) : (sign > 0 ? 1 : -1);
    spin = sign * KICK.spin * charge;
    err -= 0.6 * spin * BALL.curve * Math.min(d, 160) / speed;
  }
  const cs = Math.cos(err), sn = Math.sin(err);
  kick(m, p, dx * cs - dy * sn, dx * sn + dy * cs, speed, vz, spin);
  m.shots[team.idx]++;
  stat(m, p, PSTAT.SHOTS);
  // Only real attempts can be saved: a hoof not aimed at goal leaves no shooter on record.
  m.shotBy = onGoal ? p : null;
}

function stun(p, t) {
  if (p.state === PS.CELEBRATE) return;
  p.state = PS.STUN; p.stateT = 0; p.stateDur = t; p.charging = false; p.charge = 0; p.holding = false;
}

// ---- players ----------------------------------------------------------------
function updatePlayer(m, p, dt) {
  const c = p.cmd, b = m.ball, team = p.team;
  if (p.kickCd > 0) p.kickCd -= dt;
  if (p.stealCd > 0) p.stealCd -= dt;
  if (p.kickAnim > 0) p.kickAnim -= dt;
  const hasBall = b.owner === p;
  let tvx = 0, tvy = 0;

  if (p.state === PS.NORMAL) {
    let mx = c.mx, my = c.my;
    let ml = Math.sqrt(mx * mx + my * my);
    if (ml > 1) { mx /= ml; my /= ml; ml = 1; }
    let max = p.keeper ? (c.sprint ? PLAYER.sprint * 0.95 : KEEPER.speed) : (c.sprint ? PLAYER.sprint : PLAYER.run);
    max *= team.skill.speed * p.spd;
    if (hasBall) max *= c.sprint ? PLAYER.ballSprintMul : PLAYER.ballRunMul;
    if (p.charging) max *= PLAYER.chargeMoveMul;
    if (p.holding) max *= 0.5;
    tvx = mx * max; tvy = my * max;
    if (p.keeper && !hasBall) {
      // Keepers always square up to the ball.
      const fx = b.x - p.x, fy = b.y - p.y, fl = Math.sqrt(fx * fx + fy * fy);
      if (fl > 1) { p.fx = fx / fl; p.fy = fy / fl; }
    } else if (ml > 0.15) {
      p.fx = mx / ml; p.fy = my / ml;
    }

    if (hasBall) {
      if (c.shoot) { p.charging = true; p.charge = Math.min(1, p.charge + dt / KICK.chargeTime); }
      else if (p.charging) doShoot(m, p, p.charge);
      else if (c.passPressed) doPass(m, p);
    } else {
      p.charging = false; p.charge = 0;
      if (c.tacklePressed && !p.keeper) {
        let sx = c.mx, sy = c.my;
        let sl = Math.sqrt(sx * sx + sy * sy);
        if (sl < 0.2) { sx = p.fx; sy = p.fy; sl = Math.sqrt(sx * sx + sy * sy) || 1; }
        p.state = PS.SLIDE; p.stateT = 0; p.stateDur = PLAYER.slideTime;
        p.sdx = sx / sl; p.sdy = sy / sl; p.fx = p.sdx; p.fy = p.sdy;
        p.slideV0 = PLAYER.slideV0; p.slideV1 = PLAYER.slideV1; p.slideHit = false;
        emit(m, EV.TACKLE, 0, p.x, p.y);
      } else if (c.divePressed && p.keeper) {
        p.state = PS.DIVE; p.stateT = 0; p.stateDur = KEEPER.diveTime;
        p.sdx = 0; p.sdy = c.diveDir;
        p.slideV0 = KEEPER.diveSpeed * team.skill.keeperDive; p.slideV1 = p.slideV0 * 0.5;
        p.slideHit = true;
      }
    }
  } else if (p.state === PS.SLIDE || p.state === PS.DIVE) {
    p.stateT += dt;
    const k = p.stateT / p.stateDur;
    const sp = p.slideV0 + (p.slideV1 - p.slideV0) * k;
    p.vx = p.sdx * sp; p.vy = p.sdy * sp;
    if (p.stateT >= p.stateDur) {
      p.state = PS.RECOVER; p.stateT = 0;
      p.stateDur = p.keeper ? KEEPER.diveRecover : PLAYER.slideRecover;
    }
  } else if (p.state === PS.RECOVER || p.state === PS.STUN) {
    p.stateT += dt;
    if (p.stateT >= p.stateDur) p.state = PS.NORMAL;
  }

  if (p.state !== PS.SLIDE && p.state !== PS.DIVE) {
    const ax = tvx - p.vx, ay = tvy - p.vy;
    const al = Math.sqrt(ax * ax + ay * ay), step = PLAYER.accel * dt;
    if (al <= step) { p.vx = tvx; p.vy = tvy; }
    else { p.vx += (ax / al) * step; p.vy += (ay / al) * step; }
  }
  p.x += p.vx * dt; p.y += p.vy * dt;
  if (p.x < FIELD.x0 + 1) { p.x = FIELD.x0 + 1; if (p.vx < 0) p.vx = 0; }
  else if (p.x > FIELD.x1 - 1) { p.x = FIELD.x1 - 1; if (p.vx > 0) p.vx = 0; }
  if (p.y < FIELD.y0 + 1) { p.y = FIELD.y0 + 1; if (p.vy < 0) p.vy = 0; }
  else if (p.y > FIELD.y1 - 1) { p.y = FIELD.y1 - 1; if (p.vy > 0) p.vy = 0; }
}

function separatePlayers(m) {
  const ps = m.players, min = PLAYER.radius * 2;
  for (let i = 0; i < 10; i++) {
    const a = ps[i];
    for (let j = i + 1; j < 10; j++) {
      const q = ps[j];
      const dx = q.x - a.x, dy = q.y - a.y;
      const d2 = dx * dx + dy * dy;
      if (d2 >= min * min || d2 < 1e-6) continue;
      const d = Math.sqrt(d2), push = (min - d) * 0.5;
      const nx = dx / d, ny = dy / d;
      a.x -= nx * push; a.y -= ny * push;
      q.x += nx * push; q.y += ny * push;
    }
  }
}

function updateAnim(p, dt) {
  const ax = Math.abs(p.fx), ay = Math.abs(p.fy);
  if (p.dir === 2) { if (ay > ax * 1.25) p.dir = p.fy > 0 ? 0 : 1; }
  else if (ax > ay * 1.25) p.dir = 2;
  else p.dir = p.fy > 0 ? 0 : 1;
  if (p.dir === 2) p.flip = p.fx < 0;
  p.jump = 0;
  const sp = Math.sqrt(p.vx * p.vx + p.vy * p.vy);
  if (p.state === PS.CELEBRATE) {
    p.animT += dt * 5;
    const f = Math.floor(p.animT) & 1;
    p.frame = FRAME.CELE + f; p.jump = f ? 3 : 0;
  } else if (p.state === PS.SLIDE || p.state === PS.DIVE) {
    if (p.state === PS.DIVE) p.dir = p.sdy > 0 ? 0 : 1;
    p.frame = FRAME.TACKLE;
  } else if (p.state === PS.RECOVER || p.state === PS.STUN) {
    p.frame = FRAME.TACKLE + 1;
  } else if (p.charging) {
    p.frame = FRAME.KICK;
  } else if (p.kickAnim > 0) {
    p.frame = FRAME.KICK + 1;
  } else if (sp > 6) {
    p.animT += sp * dt / 6.5;
    p.frame = FRAME.RUN + (Math.floor(p.animT) & 3);
  } else {
    p.animT += dt * 2.2;
    p.frame = FRAME.IDLE + (Math.floor(p.animT) & 1);
  }
}

// ---- ball -------------------------------------------------------------------
function hitPost(m, b, px, py) {
  const dx = b.x - px, dy = b.y - py;
  const rr = GOAL.postR + BALL.radius;
  const d2 = dx * dx + dy * dy;
  if (d2 >= rr * rr || d2 < 1e-6) return;
  const d = Math.sqrt(d2), nx = dx / d, ny = dy / d;
  b.x = px + nx * rr; b.y = py + ny * rr;
  const vn = b.vx * nx + b.vy * ny;
  if (vn < 0) {
    b.vx -= (1 + BALL.postRest) * vn * nx;
    b.vy -= (1 + BALL.postRest) * vn * ny;
    if (vn < -30) emit(m, EV.POST, -vn, b.x, b.y);
  }
}

function scoreGoal(m, end) {
  const b = m.ball;
  const conceding = m.teams[0].side === -end ? m.teams[0] : m.teams[1];
  const scoring = m.teams[1 - conceding.idx];
  m.score[scoring.idx]++;
  m.lastGoalTeam = scoring.idx;
  m.scorer = b.lastTouch;
  // Credit: the scoring side's claim; with no claim left it was put in by the other side.
  const g = m.glog, s = scoring.lastTouch;
  if (g.n < 64) {
    const k = g.n, hs = m.halfSeconds;
    g.team[k] = scoring.idx;
    g.min[k] = Math.min(45, Math.floor((hs - m.time) / hs * 45) + 1) + (m.half === 2 ? 45 : 0);
    if (s !== null) {
      g.scorer[k] = s.gi; g.og[k] = 0;
      g.assist[k] = scoring.prevTouch !== null ? scoring.prevTouch.gi : -1;
    } else {
      g.scorer[k] = b.lastTouch !== null ? b.lastTouch.gi : -1; g.og[k] = 1; g.assist[k] = -1;
    }
    g.n++;
  }
  if (s !== null) {
    stat(m, s, PSTAT.GOALS);
    if (scoring.prevTouch !== null) stat(m, scoring.prevTouch, PSTAT.ASSISTS);
  }
  m.passFrom = null; m.teams[0].call = 0; m.teams[1].call = 0;
  m.state = ST.GOAL; m.stateT = 0;
  for (let i = 0; i < 10; i++) {
    const p = m.players[i];
    p.charging = false; p.charge = 0;
    if (p.team === scoring) { p.state = PS.CELEBRATE; p.animT = i * 0.37; }
  }
  emit(m, EV.GOAL, scoring.idx, b.x, b.y);
}

function ballOut(m, end) {
  const b = m.ball, r = m.restart;
  const { x0, x1, y0, y1, cy } = FIELD;
  b.out = true;
  const last = b.lastTouch ? b.lastTouch.team.idx : 0;
  if (end === 0) {
    r.team = 1 - last; r.keeper = false;
    r.x = Math.min(Math.max(b.x, x0 + 12), x1 - 12);
    r.y = b.y < cy ? y0 + 7 : y1 - 7;
  } else {
    const def = m.teams[0].side === -end ? m.teams[0] : m.teams[1];
    if (last === def.idx) {
      r.team = 1 - def.idx; r.keeper = false;
      r.x = end < 0 ? x0 + 8 : x1 - 8;
      r.y = b.y < cy ? y0 + 8 : y1 - 8;
    } else {
      r.team = def.idx; r.keeper = true;
    }
  }
  clearPlay(m);
  m.state = ST.DEAD; m.stateT = 0;
  emit(m, EV.OUT, 0, b.x, b.y);
}

function crossGoalLine(m, b, gx, end, live) {
  const t = (gx - b.px) / (b.x - b.px);
  const yc = b.py + (b.y - b.py) * t;
  const zc = b.pz + (b.z - b.pz) * t;
  if (Math.abs(yc - FIELD.cy) >= GOAL.half - 0.5) return;
  if (zc < GOAL.height - 1) {
    b.inGoal = end;
    if (live) scoreGoal(m, end);
  } else if (zc < GOAL.height + 2.5) {
    // Crossbar.
    b.x = gx - end * 0.6;
    b.vx = -b.vx * BALL.postRest; b.vz *= 0.5;
    emit(m, EV.POST, Math.abs(b.vx), b.x, b.y);
  } else if (live) {
    ballOut(m, end);
  } else {
    b.out = true;
  }
}

function collideWorld(m, b) {
  const r = BALL.radius;
  const x0 = FIELD.x0, x1 = FIELD.x1, y0 = FIELD.y0, y1 = FIELD.y1, cy = FIELD.cy;
  const live = m.state === ST.PLAY;

  if (b.out) {
    // Dead ball drifting beyond the boards.
    b.vx -= b.vx * 4 * DT; b.vy -= b.vy * 4 * DT;
    b.x = Math.min(Math.max(b.x, 3), WORLD_W - 3); b.y = Math.min(Math.max(b.y, 3), WORLD_H - 3);
    return;
  }

  if (b.inGoal !== 0) {
    // In the net: heavy damping, held inside the box.
    const e = b.inGoal, gx = e < 0 ? x0 : x1;
    b.vx -= b.vx * BALL.netDamp * DT; b.vy -= b.vy * BALL.netDamp * DT;
    const back = gx + e * (GOAL.depth - r), front = gx + e * r;
    if ((b.x - back) * e > 0) { b.x = back; b.vx = -b.vx * 0.2; }
    if ((b.x - front) * e < 0) { b.x = front; b.vx = -b.vx * 0.2; }
    const ylim = GOAL.half - r;
    if (b.y < cy - ylim) { b.y = cy - ylim; b.vy = -b.vy * 0.2; }
    else if (b.y > cy + ylim) { b.y = cy + ylim; b.vy = -b.vy * 0.2; }
    if (b.z > GOAL.height - 2) { b.z = GOAL.height - 2; if (b.vz > 0) b.vz = -b.vz * 0.2; }
    return;
  }

  if (b.z < GOAL.height + 1) {
    hitPost(m, b, x0, cy - GOAL.half); hitPost(m, b, x0, cy + GOAL.half);
    hitPost(m, b, x1, cy - GOAL.half); hitPost(m, b, x1, cy + GOAL.half);
  }
  if (b.px >= x0 && b.x < x0) crossGoalLine(m, b, x0, -1, live);
  else if (b.px <= x1 && b.x > x1) crossGoalLine(m, b, x1, 1, live);
  if (b.inGoal !== 0 || b.out) return;

  // Side netting from the outside.
  if ((b.x < x0 - 0.5 || b.x > x1 + 0.5) && b.z < GOAL.height && Math.abs(b.y - cy) < GOAL.half + r) {
    const s = b.py < cy ? -1 : 1;
    b.y = cy + s * (GOAL.half + r);
    if (b.vy * s < 0) b.vy = -b.vy * 0.3;
  }

  // Boards: rebound if low enough, otherwise it is out of the cage.
  const wy0 = y0 - WALL_PAD + r, wy1 = y1 + WALL_PAD - r;
  const wx0 = x0 - WALL_PAD + r, wx1 = x1 + WALL_PAD - r;
  if (b.y < wy0) {
    if (b.z < BOARD_H) {
      b.y = wy0;
      if (b.vy < 0) { if (b.vy < -35) emit(m, EV.BOUNCE, -b.vy, b.x, b.y); b.vy = -b.vy * BALL.wallRest; b.vx *= 0.94; }
    } else if (b.y < wy0 - 2) { if (live) ballOut(m, 0); else b.out = true; }
  } else if (b.y > wy1) {
    if (b.z < BOARD_H) {
      b.y = wy1;
      if (b.vy > 0) { if (b.vy > 35) emit(m, EV.BOUNCE, b.vy, b.x, b.y); b.vy = -b.vy * BALL.wallRest; b.vx *= 0.94; }
    } else if (b.y > wy1 + 2) { if (live) ballOut(m, 0); else b.out = true; }
  }
  if (b.out) return;
  if (b.x < wx0) {
    if (b.z < BOARD_H) {
      b.x = wx0;
      if (b.vx < 0) { if (b.vx < -35) emit(m, EV.BOUNCE, -b.vx, b.x, b.y); b.vx = -b.vx * BALL.wallRest; b.vy *= 0.94; }
    } else if (b.x < wx0 - 2) { if (live) ballOut(m, -1); else b.out = true; }
  } else if (b.x > wx1) {
    if (b.z < BOARD_H) {
      b.x = wx1;
      if (b.vx > 0) { if (b.vx > 35) emit(m, EV.BOUNCE, b.vx, b.x, b.y); b.vx = -b.vx * BALL.wallRest; b.vy *= 0.94; }
    } else if (b.x > wx1 + 2) { if (live) ballOut(m, 1); else b.out = true; }
  }
}

function keeperTouch(m, k) {
  const b = m.ball, rng = m.rng;
  const rvx = b.vx - k.vx, rvy = b.vy - k.vy;
  const speed = Math.sqrt(rvx * rvx + rvy * rvy);      // ball speed relative to the keeper
  const mine = b.lastTouch !== null && b.lastTouch.team === k.team;
  const vsShot = m.shotBy !== null && m.shotBy.team !== k.team;   // stats only
  if (speed < 115 || mine) {
    if (vsShot) stat(m, k, PSTAT.SAVES);
    k.holding = true; takeBall(m, k);
    return;
  }
  if (k.lastShotRolled === b.shotId) return;   // already beaten by this strike
  k.lastShotRolled = b.shotId;
  let p = k.team.skill.keeperSkill - Math.max(0, speed - 170) / 520 + (k.state === PS.DIVE ? 0.04 : 0.1);
  p = Math.min(Math.max(p, 0.1), 0.96);
  if (rng.next() < p) {
    m.saves[k.team.idx]++;
    if (vsShot) stat(m, k, PSTAT.SAVES);
    if (speed < 235 || rng.next() < 0.35) {
      k.holding = true; takeBall(m, k);
      if (k.state === PS.DIVE) { k.state = PS.NORMAL; }
      emit(m, EV.SAVE, 1, b.x, b.y);
    } else {
      // Parry back into play.
      b.vx = k.team.side * speed * (0.3 + 0.2 * rng.next());
      b.vy = rng.sym(speed * 0.4) + (b.y - k.y) * 5;
      b.vz = 40 + rng.next() * 50; if (b.z <= 0) b.z = 0.01;
      b.spin = 0; touch(m, k); b.shotId++;
      m.passFrom = null;
      k.lastShotRolled = b.shotId;
      k.kickCd = 0.4;
      emit(m, EV.SAVE, 0, b.x, b.y);
    }
  } else {
    k.kickCd = 0.5;
  }
}

function possession(m) {
  const b = m.ball, rng = m.rng, ps = m.players;

  // Slide tackles knock the ball loose.
  for (let i = 0; i < 10; i++) {
    const p = ps[i];
    if (p.state !== PS.SLIDE || p.slideHit) continue;
    const hx = p.x + p.sdx * 3 - b.x, hy = p.y + p.sdy * 3 - b.y;
    if (b.z >= 7 || hx * hx + hy * hy >= PLAYER.slideHitR * PLAYER.slideHitR) continue;
    const o = b.owner;
    if (o !== null && (o.team === p.team || o.holding)) continue;
    p.slideHit = true;
    if (o !== null) {
      stun(o, PLAYER.stunOnSlide); o.kickCd = 0.5;
      stat(m, p, PSTAT.TACKLES); stat(m, o, PSTAT.LOST);
    }
    b.owner = null;
    b.vx = p.sdx * 125 + rng.sym(30); b.vy = p.sdy * 125 + rng.sym(30);
    b.vz = 28; if (b.z <= 0) b.z = 0.01;
    b.spin = 0; touch(m, p); b.shotId++;
    m.passFrom = null;
    emit(m, EV.STEAL, 1, b.x, b.y);
  }

  const o = b.owner;
  if (o !== null) {
    if (o.holding) return;
    // Standing challenges: get a foot on it and you may nick it.
    for (let i = 0; i < 10; i++) {
      const q = ps[i];
      if (q.team === o.team || q.state !== PS.NORMAL || q.stealCd > 0 || q.kickCd > 0) continue;
      const gk = q.keeper && inOwnArea(q.team, b);
      const R = gk ? KEEPER.catchR : PLAYER.stealR;
      const dx = q.x - b.x, dy = q.y - b.y;
      if (dx * dx + dy * dy >= R * R) continue;
      q.stealCd = PLAYER.stealCooldown;
      let chance = PLAYER.stealChance * q.tak;
      if ((q.x - o.x) * o.fx + (q.y - o.y) * o.fy < 0) chance *= PLAYER.stealBehindMul;
      if (o.charging) chance += 0.15;
      if (gk) chance = 0.85;
      if (rng.next() < chance) {
        stat(m, q, PSTAT.TACKLES); stat(m, o, PSTAT.LOST);
        stun(o, PLAYER.stunOnSteal); o.kickCd = 0.45;
        if (gk) q.holding = true;
        takeBall(m, q);
        emit(m, EV.STEAL, 0, b.x, b.y);
        return;
      }
    }
    return;
  }

  // Loose ball: nearest eligible player.
  let best = null, bd = 1e9, bestGk = false;
  for (let i = 0; i < 10; i++) {
    const p = ps[i];
    if (p.kickCd > 0) continue;
    const gk = p.keeper && inOwnArea(p.team, b);
    if (p.state !== PS.NORMAL && !(gk && p.state === PS.DIVE)) continue;
    if (b.z > (gk ? KEEPER.reachZ : PLAYER.controlZ)) continue;
    const R = gk ? (p.state === PS.DIVE ? KEEPER.diveCatchR : KEEPER.catchR) : PLAYER.controlR;
    const dx = p.x - b.x, dy = p.y - b.y;
    const d2 = dx * dx + dy * dy;
    if (d2 < R * R && d2 < bd) { bd = d2; best = p; bestGk = gk; }
  }
  if (best === null) return;
  const rvx = b.vx - best.vx, rvy = b.vy - best.vy;
  const rs = Math.sqrt(rvx * rvx + rvy * rvy);
  if (bestGk) {
    keeperTouch(m, best);
  } else if (rs > (b.lastTouch !== null && b.lastTouch.team !== best.team ? PLAYER.interceptMaxSpeed : PLAYER.trapMaxSpeed)) {
    // Too hot to handle: it ricochets off the player.
    let nx = b.x - best.x, ny = b.y - best.y;
    const nl = Math.sqrt(nx * nx + ny * ny) || 1;
    nx /= nl; ny /= nl;
    const vn = rvx * nx + rvy * ny;
    if (vn < 0) { b.vx -= 1.5 * vn * nx; b.vy -= 1.5 * vn * ny; }
    b.vx *= 0.42; b.vy *= 0.42;
    b.vz = 30 + rng.next() * 40; if (b.z <= 0) b.z = 0.01;
    b.spin = 0; touch(m, best); b.shotId++;
    m.passFrom = null;
    best.kickCd = 0.22;
    emit(m, EV.KICK, 90, b.x, b.y);
  } else {
    takeBall(m, best);
  }
}

function updateBall(m, dt) {
  const b = m.ball;
  b.px = b.x; b.py = b.y; b.pz = b.z;
  const o = b.owner;
  if (o !== null) {
    if (o.state !== PS.NORMAL) {
      b.owner = null;          // dropped (stunned / celebrating)
      o.holding = false;
    } else {
      const dd = o.holding ? 3 : PLAYER.dribbleDist + (o.cmd.sprint ? 1.5 : 0);
      let tx = o.x + o.fx * dd;
      const ty = o.y + o.fy * dd;
      // You cannot dribble into your own net.
      const og = ownGoalX(o.team);
      tx = o.team.side > 0 ? Math.max(tx, og + 1.0) : Math.min(tx, og - 1.0);
      const k = Math.min(1, 22 * dt);
      b.x += (tx - b.x) * k; b.y += (ty - b.y) * k;
      b.vx = o.vx; b.vy = o.vy; b.vz = 0; b.spin = 0;
      b.z = o.holding ? 7 : 0;
      b.roll += Math.sqrt(o.vx * o.vx + o.vy * o.vy) * dt;
      // Walking it over the line counts.
      if (m.state === ST.PLAY && !o.holding && Math.abs(b.y - FIELD.cy) < GOAL.half - 1) {
        if (b.x < FIELD.x0 - 1) { b.owner = null; b.inGoal = -1; scoreGoal(m, -1); }
        else if (b.x > FIELD.x1 + 1) { b.owner = null; b.inGoal = 1; scoreGoal(m, 1); }
      }
      return;
    }
  }

  let sp = Math.sqrt(b.vx * b.vx + b.vy * b.vy);
  if (b.spin !== 0 && sp > 1) {
    const a = b.spin * BALL.curve * sp * dt;
    const nx = -b.vy / sp, ny = b.vx / sp;
    b.vx += nx * a; b.vy += ny * a;
    b.spin -= b.spin * BALL.spinDecay * dt;
  }
  if (b.z > 0 || b.vz !== 0) {
    b.vz -= BALL.gravity * dt;
    b.z += b.vz * dt;
    if (b.z <= 0) {
      b.z = 0;
      if (b.vz < -45) {
        emit(m, EV.BOUNCE, -b.vz * 0.6, b.x, b.y);
        b.vz = -b.vz * BALL.bounce; b.vx *= BALL.bounceGrip; b.vy *= BALL.bounceGrip;
      } else b.vz = 0;
    }
  }
  sp = Math.sqrt(b.vx * b.vx + b.vy * b.vy);
  if (b.z <= 0) {
    const ns = Math.max(0, sp - (BALL.rollDecel + BALL.groundDrag * sp) * dt);
    const s = sp > 1e-6 ? ns / sp : 0;
    b.vx *= s; b.vy *= s;
  } else {
    b.vx -= b.vx * BALL.airDrag * dt; b.vy -= b.vy * BALL.airDrag * dt;
  }
  b.x += b.vx * dt; b.y += b.vy * dt;
  b.roll += sp * dt;
  collideWorld(m, b);
}

// ---- human control ----------------------------------------------------------
function switchSelection(m, team) {
  const b = m.ball;
  let best = -1, bd = 1e9, second = -1, sd = 1e9;
  for (let i = 1; i < 5; i++) {
    const p = team.players[i];
    let d = Math.sqrt((p.x - b.x) * (p.x - b.x) + (p.y - b.y) * (p.y - b.y));
    if (p.state !== PS.NORMAL) d += 60;
    if (d < bd) { second = best; sd = bd; best = i; bd = d; }
    else if (d < sd) { second = i; sd = d; }
  }
  const pick = best === team.selected ? second : best;
  if (pick > 0 && pick !== team.selected) {
    team.selected = pick;
    emit(m, EV.SWITCH, team.idx, 0, 0);
    // A manual switch wins: no automatic one for a moment, and nothing pending.
    if (team.autoSwitch) { team.swCd = SW_COOLDOWN; team.swLost = false; team.swPass = false; }
  }
}

// ---- automatic player switching (opt-in: team.autoSwitch) ------------------------------
// Runs at the start of every live tick, before the AI thinks, for a side with autoSwitch on.
// It acts only for a human (ctrl) outside lock mode, while his side does not have the ball
// and his player is not mid-slide/dive, never within SW_COOLDOWN of any switch, and never
// picks the keeper. Three triggers, in this order:
//   1 lost the ball: possession went from us to them (tackle, interception, steal; not a
//     keeper's catch) -> the mate quickest to the carrier (switchSelection's distance, +60 when
//     not on his feet), a little in favour of one goal-side of the ball; kept if it is already
//     the selected player;
//   2 the CPU passed: an opponent played a targeted pass -> the mate nearest the point where
//     the receiver meets the ball (the receiver projected onto the ball's path);
//   3 loose ball: no owner, no pass in flight (ours is handled by takeBall) -> checked every
//     SW_LOOSE_EVERY s; switches when a mate is clearly nearer: SW_LOOSE_PX closer AND within
//     SW_LOOSE_K of the selected player's distance. The band works both ways (hysteresis):
//     going back needs the old player to be clearly nearer in turn.
// A trigger that cannot act yet (cooldown, a slide) stays pending while it still applies.
// No random draws, no allocation.
const SW_COOLDOWN = 0.35;
const SW_LOOSE_EVERY = 0.25;
const SW_LOOSE_PX = 24;
const SW_LOOSE_K = 0.7;
const SW_GOALSIDE = 12;

function autoSelect(m, team, pick) {
  team.swLost = false; team.swPass = false; team.swCd = SW_COOLDOWN;
  if (pick <= 0 || pick === team.selected) return;
  team.selected = pick;
  emit(m, EV.SWITCH, team.idx, 0, 0);
}

function autoSwitch(m, team, dt) {
  const b = m.ball, o = b.owner;
  const fresh = m.tick !== team.swTick + 1;
  team.swTick = m.tick;
  if (team.swCd > 0) team.swCd -= dt;
  if (team.swT > 0) team.swT -= dt;
  if (fresh) {
    // First live tick after a stoppage: start tracking, nothing carried over.
    team.swLost = false; team.swPass = false; team.swT = 0;
    team.swOwn = o === null ? -1 : o.team.idx; team.swPassN = m.passSeq;
    return;
  }
  // Events since the last tick.
  if (o !== null) {
    const ot = o.team.idx;
    if (ot === team.idx) { team.swLost = false; team.swPass = false; }
    else if (team.swOwn === team.idx && !o.holding) team.swLost = true;
    team.swOwn = ot;
  } else team.swLost = false;
  if (m.passSeq !== team.swPassN) {
    team.swPassN = m.passSeq;
    if (m.passTarget !== null && m.passTarget.team !== team) team.swPass = true;
  }
  if (m.passTarget === null || m.passTarget.team === team || o !== null) team.swPass = false;

  if (!team.ctrl || team.lock >= 0) return;
  if (o !== null && o.team === team) return;
  const sel = team.players[team.selected];
  if (sel.state === PS.SLIDE || sel.state === PS.DIVE || team.swCd > 0) return;

  if (team.swLost) {
    let best = team.selected, bd = 1e9;
    for (let i = 1; i < 5; i++) {
      const p = team.players[i];
      let d = Math.sqrt((p.x - b.x) * (p.x - b.x) + (p.y - b.y) * (p.y - b.y));
      if (p.state !== PS.NORMAL) d += 60;
      if ((p.x - b.x) * team.side < 0) d -= SW_GOALSIDE;
      if (d < bd || (d === bd && i === team.selected)) { bd = d; best = i; }
    }
    autoSelect(m, team, best);
    return;
  }
  if (team.swPass) {
    const t = m.passTarget;
    let px = t.x, py = t.y;
    const sp = Math.sqrt(b.vx * b.vx + b.vy * b.vy);
    if (sp > 1) {
      const ux = b.vx / sp, uy = b.vy / sp;
      let s = (t.x - b.x) * ux + (t.y - b.y) * uy;
      if (s < 0) s = 0;
      px = b.x + ux * s; py = b.y + uy * s;
    }
    let best = team.selected, bd = 1e9;
    for (let i = 1; i < 5; i++) {
      const p = team.players[i];
      let d = Math.sqrt((p.x - px) * (p.x - px) + (p.y - py) * (p.y - py));
      if (p.state !== PS.NORMAL) d += 60;
      if (d < bd) { bd = d; best = i; }
    }
    autoSelect(m, team, best);
    return;
  }
  if (o === null && m.passTarget === null && team.swT <= 0) {
    team.swT = SW_LOOSE_EVERY;
    let best = -1, bd = 1e9, ds = 1e9;
    for (let i = 1; i < 5; i++) {
      const p = team.players[i];
      let d = Math.sqrt((p.x - b.x) * (p.x - b.x) + (p.y - b.y) * (p.y - b.y));
      if (p.state !== PS.NORMAL) d += 60;
      if (i === team.selected) ds = d;
      if (d < bd) { bd = d; best = i; }
    }
    if (best > 0 && best !== team.selected && bd <= ds - SW_LOOSE_PX && bd <= ds * SW_LOOSE_K) autoSelect(m, team, best);
  }
}

function humanCmd(m, team) {
  const s = team.ctrl, b = m.ball;
  const p = team.players[team.selected];
  const c = p.cmd;
  clearCmd(c);
  c.mx = s.mx; c.my = s.my; c.sprint = s.sprint; c.shoot = s.shoot;
  if (b.owner === p) {
    c.passPressed = s.passPressed;
  } else {
    const theirs = b.owner === null || b.owner.team !== team;
    if (s.passPressed) {
      if (team.lock >= 0) {
        // Call for the ball: a team-mate has it, or a pass is on its way to one.
        if (!theirs || (b.owner === null && m.passTarget !== null && m.passTarget.team === team && m.passTarget !== p)) {
          team.call = PLAYER.callTime;
          emit(m, EV.SWITCH, team.idx, 0, 0);
        }
      }
      else if (theirs) switchSelection(m, team);
    }
    if (s.sprintPressed && theirs) {
      const d = Math.sqrt((p.x - b.x) * (p.x - b.x) + (p.y - b.y) * (p.y - b.y));
      if (d < PLAYER.tackleTrigger) {
        // Slide toward the ball unless the stick says otherwise.
        if (Math.sqrt(c.mx * c.mx + c.my * c.my) < 0.2 && d > 0.5) { c.mx = (b.x - p.x) / d; c.my = (b.y - p.y) / d; }
        c.tacklePressed = true;
      }
    }
  }
}

// ---- flow -------------------------------------------------------------------
function simulate(m, dt, live) {
  if (live) {
    if (m.teams[0].autoSwitch) autoSwitch(m, m.teams[0], dt);
    if (m.teams[1].autoSwitch) autoSwitch(m, m.teams[1], dt);
    thinkTeam(m, m.teams[0], dt);
    thinkTeam(m, m.teams[1], dt);
    if (m.teams[0].ctrl) humanCmd(m, m.teams[0]);
    if (m.teams[1].ctrl) humanCmd(m, m.teams[1]);
  } else {
    for (let i = 0; i < 10; i++) clearCmd(m.players[i].cmd);
  }
  for (let i = 0; i < 10; i++) {
    const p = m.players[i];
    p.px = p.x; p.py = p.y;
    updatePlayer(m, p, dt);
  }
  separatePlayers(m);
  updateBall(m, dt);
  if (m.state === ST.PLAY && !m.ball.out && m.ball.inGoal === 0) possession(m);
  if (m.passTarget !== null) { m.passT += dt; if (m.passT > 2.5) m.passTarget = null; }
}

function doRestart(m) {
  const r = m.restart, b = m.ball, team = m.teams[r.team];
  let taker = team.players[0];
  if (r.keeper) {
    r.x = ownGoalX(team) + team.side * 10; r.y = FIELD.cy;
  } else {
    let bd = 1e9;
    for (let i = 1; i < 5; i++) {
      const p = team.players[i];
      const d = Math.sqrt((p.x - r.x) * (p.x - r.x) + (p.y - r.y) * (p.y - r.y));
      if (d < bd) { bd = d; taker = p; }
    }
  }
  resetPlayer(taker, r.x, r.y);
  let fx = FIELD.cx - r.x, fy = FIELD.cy - r.y;
  const fl = Math.sqrt(fx * fx + fy * fy) || 1;
  taker.fx = fx / fl; taker.fy = fy / fl;
  resetBall(b, r.x + taker.fx * 4, r.y + taker.fy * 4);
  taker.holding = r.keeper;
  clearClaims(m);
  takeBall(m, taker);
  // Give the taker room.
  const opp = m.teams[1 - r.team];
  for (let i = 0; i < 5; i++) {
    const q = opp.players[i];
    q.stealCd = 1.0;
    if (q.state !== PS.NORMAL) { q.state = PS.NORMAL; }
    let dx = q.x - r.x, dy = q.y - r.y;
    let d = Math.sqrt(dx * dx + dy * dy);
    if (d >= 38) continue;
    if (d < 0.5) { dx = FIELD.cx - r.x; dy = FIELD.cy - r.y; d = Math.sqrt(dx * dx + dy * dy) || 1; }
    q.x = Math.min(Math.max(r.x + (dx / d) * 38, FIELD.x0 + 2), FIELD.x1 - 2);
    q.y = Math.min(Math.max(r.y + (dy / d) * 38, FIELD.y0 + 2), FIELD.y1 - 2);
    q.px = q.x; q.py = q.y; q.vx = 0; q.vy = 0;
  }
  for (let t = 0; t < 2; t++) { m.teams[t].seenShot = b.shotId; m.teams[t].percDelay = 0; }
  m.state = ST.PLAY; m.stateT = 0;
  emit(m, EV.WHISTLE, 0, 0, 0);
}

function endHalf(m) {
  const b = m.ball;
  if (b.owner !== null) { b.owner.holding = false; b.owner = null; }
  clearPlay(m);
  for (let i = 0; i < 10; i++) { m.players[i].charging = false; m.players[i].charge = 0; }
  if (m.half === 1) {
    m.state = ST.HALFTIME; m.stateT = 0; m.skip = false;
    emit(m, EV.HALF, 0, 0, 0);
  } else {
    m.state = ST.FULLTIME; m.stateT = 0;
    const w = m.score[0] > m.score[1] ? 0 : m.score[1] > m.score[0] ? 1 : -1;
    for (let i = 0; i < 10; i++) {
      const p = m.players[i];
      if (p.team.idx === w) { p.state = PS.CELEBRATE; p.animT = i * 0.37; }
    }
    emit(m, EV.FULL, w, 0, 0);
  }
}

export function stepMatch(m) {
  const dt = DT;
  m.ev.n = 0;
  m.tick++;
  m.stateT += dt;
  for (let t = 0; t < 2; t++) {
    const tm = m.teams[t], s = tm.ctrl;
    if (s === null || tm.lock < 0) continue;
    if (s.mx !== 0 || s.my !== 0 || s.pass || s.shoot || s.sprint || s.passPressed || s.shootPressed || s.sprintPressed) tm.idleTicks = 0;
    else if (tm.idleTicks < IDLE_TICKS) tm.idleTicks++;
  }

  switch (m.state) {
    case ST.KICKOFF:
      for (let i = 0; i < 10; i++) { const p = m.players[i]; p.px = p.x; p.py = p.y; }
      m.ball.px = m.ball.x; m.ball.py = m.ball.y; m.ball.pz = m.ball.z;
      if (m.stateT >= MATCH.kickoffDelay) {
        m.state = ST.PLAY; m.stateT = 0;
        clearClaims(m);
        takeBall(m, m.teams[m.kickoffTeam].players[3]);
        emit(m, EV.WHISTLE, 0, 0, 0);
      }
      break;
    case ST.PLAY:
      m.playTicks++;
      for (let t = 0; t < 2; t++) {
        const tm = m.teams[t];
        if (tm.ctrl && tm.lock >= 0 && tm.idleTicks < IDLE_TICKS) m.ctrlTicks[t]++;
      }
      simulate(m, dt, true);
      if (m.state === ST.PLAY) {
        m.time -= dt;
        if (m.time <= 0) { m.time = 0; endHalf(m); }
      }
      break;
    case ST.GOAL:
      simulate(m, dt, false);
      if (m.stateT >= MATCH.goalDelay) setupKickoff(m, 1 - m.lastGoalTeam);
      break;
    case ST.DEAD:
      simulate(m, dt, false);
      if (m.stateT >= MATCH.deadDelay) doRestart(m);
      break;
    case ST.HALFTIME:
      simulate(m, dt, false);
      if (m.stateT >= MATCH.halftimeDelay || (m.skip && m.stateT > 0.6)) {
        m.teams[0].side = -m.teams[0].side; m.teams[1].side = -m.teams[1].side;
        m.half = 2; m.time = m.halfSeconds;
        setupKickoff(m, 1 - m.firstKick);
      }
      break;
    default:   // FULLTIME: keep the scene alive behind the result screen
      simulate(m, dt, false);
      break;
  }
  for (let i = 0; i < 10; i++) updateAnim(m.players[i], dt);
}
