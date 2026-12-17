// A free kick (opt-in createMatch `fouls`; docs/specs/prio-3-free-kicks.md): a set-up, then a first
// touch that is a pass or a shot, never a dribble. Pure logic, no DOM; allocates nothing per tick.
//
// The whole free kick is ST.DEAD with m.restart.kind 1 (given by match.js giveFoul), from the foul
// to the kick, so the clock is stopped. stepMatch's DEAD case calls stepFreeKick every tick:
//   0 .. FOUL.fkPlace   the call: everyone stops (match.js simulate with no commands, as before);
//   FOUL.fkPlace        place(): the queued subs are made, the ball is put on the spot, the taker
//                       picked (the fouled side's nearest outfield player) and every player given a
//                       spot to walk to (fk.tx / fk.ty by gi): the fouling side's wall when the spot
//                       is within FOUL.fkWallFrom of its goal (and the wall would stand at least
//                       FOUL.fkWallRoom from the goal centre), its keeper on his line, anyone of it
//                       inside FOUL.fkDist out to it; the taker's three team-mates to two short
//                       options either side of the ball and one further up and in;
//   .. FOUL.fkReady     everyone walks (runs when far) to his spot; nothing else happens;
//   FOUL.fkReady        ready(): the whistle; the taker is put behind the ball, on it, facing the
//                       goal he attacks; any opponent still inside FOUL.fkDist is moved out to it;
//   after               the taker takes it: a human through his slot (humanCmd: the stick turns him
//                       round the ball, PASS passes, SHOOT charges and shoots; he never moves with
//                       it), the CPU with a pass to an open team-mate after FOUL.fkCpuWait (and for
//                       a human who has not played it after FOUL.fkHumanMax). The rest keep walking
//                       to their spots, the opponents never inside FOUL.fkDist. Once the ball has
//                       left his feet the match is ST.PLAY (restart.kind 0) and fk.last is the
//                       taker: he cannot play it again until someone else has touched it
//                       (match.js possession). A 1V1 quick match (m.small 1) has no one else to:
//                       there fk.last stays null.
// m.fk (built in createMatch with `fouls`, else null): phase (0 the call, 1 the set-up, 2 takeable),
// taker (the player taking it, null outside one), last (the taker after his kick, until another
// touch or the next stoppage; null otherwise), tx / ty (each player's spot by gi).

import { FIELD, GOAL, PLAYER, KEEPER, FOUL } from '../config.js';
import { ST, PS, EV, ownGoalX, oppGoalX, emit } from './defs.js';
import { sin as dsin, cos as dcos } from './dmath.js';   // never Math.sin etc. (7.3)
import {
  updatePlayer, updateBall, takeBall, resetPlayer, resetBall, clearCmd, setPiece,
  humanCmd, humanOf, coopTake, separatePlayers, stoppageSubs,
} from './match.js';

export function makeFreeKick() {
  return { phase: 0, taker: null, last: null, tx: new Float64Array(10), ty: new Float64Array(10) };
}

// The taker's three team-mates' spots, relative to the ball, before the side's direction is applied:
// two short options either side (FOUL.fkMateR, 70 degrees off straight ahead) and one behind the
// ball (a safe ball back; it also comes 30% of the way to the middle across the pitch: place()).
const MATE_N = 3;
const MATE_DX = new Float64Array(MATE_N), MATE_DY = new Float64Array(MATE_N);
MATE_DX[0] = dcos(70 * Math.PI / 180) * FOUL.fkMateR; MATE_DY[0] = dsin(70 * Math.PI / 180) * FOUL.fkMateR;
MATE_DX[1] = MATE_DX[0]; MATE_DY[1] = -MATE_DY[0];
MATE_DX[2] = -50; MATE_DY[2] = 0;
const MARK = 9;            // px: a marker stands this far from his man, on the line to his own goal
const USED = new Uint8Array(5), SPOT_USED = new Uint8Array(MATE_N), MATES = new Int8Array(MATE_N);

function setTarget(fk, p, x, y) {
  fk.tx[p.gi] = Math.min(Math.max(x, FIELD.x0 + 4), FIELD.x1 - 4);
  fk.ty[p.gi] = Math.min(Math.max(y, FIELD.y0 + 4), FIELD.y1 - 4);
}

// q's target, if it is inside the circle (+ 2 px), out to FOUL.fkDist + 4 straight away from the
// ball (toward (ux, uy), his own goal, when he is on it or a line squeezes him).
function outOfCircle(fk, q, sx, sy, ux, uy) {
  const R = FOUL.fkDist;
  let dx = fk.tx[q.gi] - sx, dy = fk.ty[q.gi] - sy;
  const d = Math.sqrt(dx * dx + dy * dy);
  if (d >= R + 2) return;
  if (d < 0.5) { dx = ux; dy = uy; } else { dx /= d; dy /= d; }
  setTarget(fk, q, sx + dx * (R + 4), sy + dy * (R + 4));
  const tx = fk.tx[q.gi] - sx, ty = fk.ty[q.gi] - sy;
  if (tx * tx + ty * ty < R * R) setTarget(fk, q, sx + ux * (R + 4), sy + uy * (R + 4));
}

// The free kick is placed (at FOUL.fkPlace): see the top of the file.
function place(m) {
  const fk = m.fk, r = m.restart, b = m.ball;
  if (m.bench !== null) stoppageSubs(m);      // subs: as play restarts
  const team = m.teams[r.team], opp = m.teams[1 - r.team], sx = r.x, sy = r.y, R = FOUL.fkDist;
  let taker = null, bd = 1e9;
  for (let i = 1; i < 5; i++) {
    const p = team.players[i];
    if (p.off) continue;
    const d = (p.x - sx) * (p.x - sx) + (p.y - sy) * (p.y - sy);
    if (d < bd) { bd = d; taker = p; }
  }
  if (taker === null) taker = team.players[0];     // (never in a match: some outfield player is always on)
  fk.taker = taker; fk.last = null;
  resetBall(b, sx, sy);
  for (let i = 0; i < 10; i++) { const p = m.players[i]; fk.tx[i] = p.x; fk.ty[i] = p.y; }

  // the taker: behind the ball, facing the goal he attacks
  let ax = oppGoalX(team) - sx, ay = FIELD.cy - sy;
  const al = Math.sqrt(ax * ax + ay * ay) || 1;
  ax /= al; ay /= al;
  fk.tx[taker.gi] = sx - ax * PLAYER.dribbleDist; fk.ty[taker.gi] = sy - ay * PLAYER.dribbleDist;

  // the taker's team-mates: the nearest free one to each spot, closest pair first
  const side = team.side;
  let nm = 0;
  for (let s = 0; s < MATE_N; s++) SPOT_USED[s] = 0;
  for (let i = 0; i < 5; i++) USED[i] = 0;
  for (let n = 0; n < MATE_N; n++) {
    let bi = -1, bs = -1, best = 1e9;
    for (let i = 1; i < 5; i++) {
      const q = team.players[i];
      if (q === taker || q.off || USED[i]) continue;
      for (let s = 0; s < MATE_N; s++) {
        if (SPOT_USED[s]) continue;
        const x = sx + side * MATE_DX[s], y = s === 2 ? sy + (FIELD.cy - sy) * 0.3 : sy + MATE_DY[s];
        const d = (q.x - x) * (q.x - x) + (q.y - y) * (q.y - y);
        if (d < best) { best = d; bi = i; bs = s; }
      }
    }
    if (bi < 0) break;
    USED[bi] = 1; SPOT_USED[bs] = 1;
    const y = bs === 2 ? sy + (FIELD.cy - sy) * 0.3 : sy + MATE_DY[bs];
    setTarget(fk, team.players[bi], sx + side * MATE_DX[bs], y);
    MATES[nm++] = team.players[bi].gi;
  }

  // the fouling side: the keeper on his line, a wall near goal, markers goal-side of the taker's
  // team-mates (the one nearest their goal first), the rest where they are; all out of the circle
  const og = ownGoalX(opp);
  let ux = og - sx, uy = FIELD.cy - sy;
  const gd = Math.sqrt(ux * ux + uy * uy) || 1;
  ux /= gd; uy /= gd;
  const k = opp.players[0];
  if (!k.off) {
    const ky = Math.min(Math.max((sy - FIELD.cy) * 0.25, -(GOAL.half - 6)), GOAL.half - 6);
    setTarget(fk, k, og + opp.side * KEEPER.lineMin, FIELD.cy + ky);
  }
  for (let i = 0; i < 5; i++) USED[i] = 0;
  if (gd < FOUL.fkWallFrom && gd >= R + FOUL.fkWallRoom) {
    const wx = sx + ux * R, wy = sy + uy * R;
    for (let n = 0; n < FOUL.fkWallN; n++) {
      let w = -1, wd = 1e9;
      for (let i = 1; i < 5; i++) {
        const q = opp.players[i];
        if (q.off || USED[i]) continue;
        const d = (q.x - wx) * (q.x - wx) + (q.y - wy) * (q.y - wy);
        if (d < wd) { wd = d; w = i; }
      }
      if (w < 0) break;
      USED[w] = 1;
      const o = (n - (FOUL.fkWallN - 1) * 0.5) * (PLAYER.radius * 2 + 0.4);
      setTarget(fk, opp.players[w], wx - uy * o, wy + ux * o);
    }
  }
  for (let n = 0; n < nm; n++) {
    // the unmarked team-mate nearest the fouling side's goal
    let mi = -1, md = 1e9;
    for (let j = 0; j < nm; j++) {
      const gi = MATES[j];
      if (gi < 0) continue;
      const d = (fk.tx[gi] - og) * (fk.tx[gi] - og) + (fk.ty[gi] - FIELD.cy) * (fk.ty[gi] - FIELD.cy);
      if (d < md) { md = d; mi = j; }
    }
    const gi = MATES[mi];
    MATES[mi] = -1;
    let gx = og - fk.tx[gi], gy = FIELD.cy - fk.ty[gi];
    const gl = Math.sqrt(gx * gx + gy * gy) || 1;
    const px = fk.tx[gi] + gx / gl * MARK, py = fk.ty[gi] + gy / gl * MARK;
    let w = -1, wd = 1e9;
    for (let i = 1; i < 5; i++) {
      const q = opp.players[i];
      if (q.off || USED[i]) continue;
      const d = (q.x - px) * (q.x - px) + (q.y - py) * (q.y - py);
      if (d < wd) { wd = d; w = i; }
    }
    if (w < 0) break;
    USED[w] = 2;
    setTarget(fk, opp.players[w], px, py);
  }
  for (let i = 1; i < 5; i++) { const q = opp.players[i]; if (!q.off && USED[i] !== 1) outOfCircle(fk, q, sx, sy, ux, uy); }   // (1: the wall)

  // a human side's selection moves to the taker (as takeBall does), so his marker shows now
  if (team.h2.ctrl === null) { if (team.ctrl !== null && team.lock < 0 && !taker.keeper) team.selected = taker.idx; }
  else if (team.lock < 0 && !taker.keeper) coopTake(m, team, taker);
  fk.phase = 1;
}

// The whistle (at FOUL.fkReady): the taker on the ball behind it, the opponents out of the circle.
function ready(m) {
  const fk = m.fk, r = m.restart, b = m.ball, taker = fk.taker, team = taker.team;
  let ax = oppGoalX(team) - r.x, ay = FIELD.cy - r.y;
  const al = Math.sqrt(ax * ax + ay * ay) || 1;
  ax /= al; ay /= al;
  resetPlayer(taker, r.x - ax * PLAYER.dribbleDist, r.y - ay * PLAYER.dribbleDist);
  taker.fx = ax; taker.fy = ay;
  resetBall(b, r.x, r.y);
  setPiece(m);
  takeBall(m, taker);
  keepOut(m);
  fk.phase = 2;
  emit(m, EV.WHISTLE, 0, 0, 0);
}

// No opponent of the taker inside FOUL.fkDist of the ball: anyone there is put on the circle,
// straight out (or toward his own goal when he stands on the ball or a line squeezes him), and
// keeps only his speed along it.
function keepOut(m) {
  const r = m.restart, sx = r.x, sy = r.y, R = FOUL.fkDist, opp = m.teams[1 - r.team];
  for (let i = 0; i < 5; i++) {
    const q = opp.players[i];
    if (q.off) continue;
    let dx = q.x - sx, dy = q.y - sy;
    const d = Math.sqrt(dx * dx + dy * dy);
    if (d >= R) continue;
    let ux = ownGoalX(opp) - sx, uy = FIELD.cy - sy;
    const ul = Math.sqrt(ux * ux + uy * uy) || 1;
    ux /= ul; uy /= ul;
    if (d < 0.5) { dx = ux; dy = uy; } else { dx /= d; dy /= d; }
    let x = Math.min(Math.max(sx + dx * R, FIELD.x0 + 2), FIELD.x1 - 2);
    let y = Math.min(Math.max(sy + dy * R, FIELD.y0 + 2), FIELD.y1 - 2);
    if ((x - sx) * (x - sx) + (y - sy) * (y - sy) < (R - 0.5) * (R - 0.5)) { x = sx + ux * R; y = sy + uy * R; }   // (a line squeezed him)
    q.x = x; q.y = y;
    // his speed into the circle is lost; along it he keeps going (round it, to his spot)
    let nx = x - sx, ny = y - sy;
    const nl = Math.sqrt(nx * nx + ny * ny) || 1;
    nx /= nl; ny /= nl;
    const vn = q.vx * nx + q.vy * ny;
    if (vn < 0) { q.vx -= vn * nx; q.vy -= vn * ny; }
  }
}

// A player walks (runs when far) to his spot; there he faces the ball.
function walk(m, p) {
  const fk = m.fk, c = p.cmd, b = m.ball;
  clearCmd(c);
  const dx = fk.tx[p.gi] - p.x, dy = fk.ty[p.gi] - p.y, d = Math.sqrt(dx * dx + dy * dy);
  if (d < 1.5) {
    if (p.state === PS.NORMAL && !p.keeper) {
      const fx = b.x - p.x, fy = b.y - p.y, fl = Math.sqrt(fx * fx + fy * fy);
      if (fl > 1) { p.fx = fx / fl; p.fy = fy / fl; }
    }
    return;
  }
  const k = d < 8 ? d / 8 : 1;
  c.mx = dx / d * k; c.my = dy / d * k; c.sprint = d > 30;
}

// The CPU's free kick: a pass to the team-mate (on his feet, 14-220 px away) with the most space
// (his nearest opponent, up to 40 px), the clearest lane (an opponent within 10 px of the pass's
// line costs up to 1), some progress toward goal, the keeper marked down, and a little rng jitter.
// 1V1 (m.small 1): never his keeper, so it is the knock ahead along his facing (match.js doPass).
function cpuPass(m, p) {
  const team = p.team, opp = m.teams[1 - team.idx], c = p.cmd, rng = m.rng;
  clearCmd(c);
  let best = null, bs = -1e9;
  for (let i = 0; i < 5; i++) {
    const q = team.players[i];
    if (q === p || q.off || q.state !== PS.NORMAL || (m.small === 1 && q.keeper)) continue;   // (1V1: never back to his keeper)
    const dx = q.x - p.x, dy = q.y - p.y, d2 = dx * dx + dy * dy;
    if (d2 < 14 * 14 || d2 > 220 * 220) continue;
    let near = 40, lane = 0;
    for (let j = 0; j < 5; j++) {
      const o = opp.players[j];
      if (o.off) continue;
      const od = Math.sqrt((o.x - q.x) * (o.x - q.x) + (o.y - q.y) * (o.y - q.y));
      if (od < near) near = od;
      const u = ((o.x - p.x) * dx + (o.y - p.y) * dy) / d2;
      if (u <= 0.05 || u >= 1) continue;
      const ex = o.x - p.x - dx * u, ey = o.y - p.y - dy * u, el = Math.sqrt(ex * ex + ey * ey);
      if (el < 10 && 1 - el / 10 > lane) lane = 1 - el / 10;
    }
    const sc = near / 40 + (q.x - p.x) * team.side / 200 - lane - (q.keeper ? 0.6 : 0) + rng.next() * 0.25;
    if (sc > bs) { bs = sc; best = q; }
  }
  c.passPressed = true;
  if (best === null) return;                 // nobody in range: the aim assist along his facing
  const dx = best.x - p.x, dy = best.y - p.y, d = Math.sqrt(dx * dx + dy * dy) || 1;
  c.passTo = best; c.mx = dx / d; c.my = dy / d;
  c.err = (rng.next() * 2 - 1) * (team.skill.passErr * p.pas);   // = rng.sym(), written out
}

// One tick of a free kick (stepMatch's DEAD case with m.restart.kind 1). In the call (phase 0)
// stepMatch has already run simulate with no commands; this only places the kick when it is time.
export function stepFreeKick(m, dt) {
  const fk = m.fk;
  if (fk.phase === 0) {
    if (m.stateT >= FOUL.fkPlace) place(m);
    return;
  }
  if (fk.phase === 1 && m.stateT >= FOUL.fkReady) ready(m);
  const ps = m.players, taker = fk.taker, b = m.ball, take = fk.phase === 2;
  for (let i = 0; i < 10; i++) {
    const p = ps[i];
    p.px = p.x; p.py = p.y;
    if (p.off) continue;
    if (p !== taker || !take) walk(m, p);
  }
  if (take) {
    const team = taker.team, h = humanOf(team, taker);
    const human = h !== null && !(m.stateT >= FOUL.fkReady + FOUL.fkHumanMax && !taker.charging);
    if (human) { humanCmd(m, team, h); taker.cmd.sprint = false; }   // (no sprint: the ball stays on the spot)
    else if (m.stateT >= FOUL.fkReady + (h !== null ? FOUL.fkHumanMax : FOUL.fkCpuWait)) cpuPass(m, taker);
    else clearCmd(taker.cmd);
  }
  for (let i = 0; i < 10; i++) { const p = ps[i]; if (!p.off) updatePlayer(m, p, dt); }
  separatePlayers(m);
  if (take) {
    if (b.owner !== taker) {
      // played: the ball is live (this tick's ball step runs in PLAY: a goal, the ball out)
      m.state = ST.PLAY; m.stateT = 0;
      m.restart.kind = 0;
      // (1V1, m.small 1: no one else to touch it first; he may play his knock ahead again)
      fk.phase = 0; fk.taker = null; fk.last = m.small === 1 ? null : taker;
    } else {
      // he never moves with it: back behind the ball, still, facing where he aims
      const r = m.restart;
      taker.x = r.x - taker.fx * PLAYER.dribbleDist; taker.y = r.y - taker.fy * PLAYER.dribbleDist;
      taker.vx = 0; taker.vy = 0;
      keepOut(m);
    }
  }
  updateBall(m, dt);
}
