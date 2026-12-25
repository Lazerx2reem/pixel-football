// Scripted players for the Moments scenes (src/moments/logic.js), shared by tools/moments_test.mjs.
// Each drives player 1's input slot only, as a person at the keys would (never the match itself).
//
//   play(scene, seed, bot) -> { stars, why, t, e, ticks }   one scene in a real engine match: the
//     input, stepMatch (not while the opening picture is frozen), then tickMoment, as the game does
//   BOTS.good(i)    a scene's own plan, aiming for 3 stars
//   BOTS.daily(sc)  a daily moment's plan by its kind, read off the scene (moved, mirrored)
//   BOTS.idle(i)    touches nothing
//   BOTS.rush(i)    shoots at once from where it starts (the one trick a scene must not reward)
//   BOTS.clumsy(i)  the scene's plan done late and badly aimed (chapter 1: about 1 star)
// (idle and rush need no index: they play a daily moment as they are)

import { createMatch, stepMatch, makeInputSlot } from '../src/sim/match.js';
import { FIELD, DT } from '../src/config.js';
import * as L from '../src/moments/logic.js';

const X1 = FIELD.x1, CY = FIELD.cy;

export function clr(sl) {
  sl.mx = 0; sl.my = 0; sl.pass = false; sl.shoot = false; sl.sprint = false; sl.skill = false;
  sl.passPressed = false; sl.shootPressed = false; sl.sprintPressed = false; sl.skillPressed = false;
}
function steer(sl, p, x, y) { const dx = x - p.x, dy = y - p.y, d = Math.hypot(dx, dy) || 1; sl.mx = dx / d; sl.my = dy / d; }

export function setup(scene, seed, slot) {
  const spec = L.momentSpec(scene, seed);
  const m = createMatch(L.momentOpts(scene, spec, slot));
  const s = L.createMoment();
  L.beginMoment(s, m, scene);
  return { m, s };
}

export function play(scene, seed, bot, maxT) {
  const slot = makeInputSlot();
  const { m, s } = setup(scene, seed, slot);
  const st = { k: 0, a: 0, b: 0, phase: 0, f: 0, fa: 0, fy: 0, late: 0 };      // the bot's own memory
  let ticks = 0;
  const lim = (maxT || 30) / DT;
  while (!s.over && ticks++ < lim) {
    clr(slot);
    if (!L.frozen(s)) { bot(slot, m, s, st); st.k++; }
    if (!L.frozen(s)) stepMatch(m);
    L.tickMoment(s, m);
  }
  return { stars: s.stars, why: s.why, t: s.t, e: { ...s.e }, ticks, m, s };
}

const me = (m) => m.teams[0].players[m.teams[0].selected];
const hero = (m) => m.teams[0].players[3];
const has = (m, p) => m.ball.owner === p;
// a held shot: shoot down for `n` ticks from tick st.a, then let go
function charge(sl, st, n) { if (st.k - st.a < n) sl.shoot = true; }
// Carry the ball in to `near` px of the goal, then shoot (held n ticks) at the corner away from
// the keeper. st.f: 0 carrying, 1 shooting (from tick st.fa). Returns true while shooting.
// Carry the ball toward (tx, ty), sprinting, stepping round a defender in the way (within 30 px
// ahead and 14 px of the line).
function dodge(sl, m, p, tx, ty) {
  steer(sl, p, tx, ty); sl.sprint = true;
  const ux = sl.mx, uy = sl.my, t1 = m.teams[1];
  for (let i = 1; i < 5; i++) {
    const d = t1.players[i];
    if (d.off) continue;
    const dx = d.x - p.x, dy = d.y - p.y;
    const ahead = dx * ux + dy * uy, lat = -dx * uy + dy * ux;
    if (ahead > 0 && ahead < 30 && Math.abs(lat) < 14) {
      const side = lat > 0 ? -1 : 1;            // away from him
      sl.mx = ux * 0.6 - uy * side * 0.8; sl.my = uy * 0.6 + ux * side * 0.8;
      return true;
    }
  }
  return false;
}
// No outfield opponent between him and the goal (goal-side of him, within 30 px of his line).
function clear(m, p) {
  const t1 = m.teams[1];
  for (let i = 1; i < 5; i++) { const d = t1.players[i]; if (!d.off && d.x > p.x - 4 && Math.abs(d.y - p.y) < 30) return false; }
  return true;
}
// A defender within r px of p.
function pressed(m, p, r) {
  const t1 = m.teams[1];
  for (let i = 1; i < 5; i++) { const d = t1.players[i]; if (!d.off && Math.hypot(d.x - p.x, d.y - p.y) < r) return true; }
  return false;
}
// One of theirs near the line from p to q (within 12 px of it, between them).
function blocked(m, p, q) {
  const t1 = m.teams[1], dx = q.x - p.x, dy = q.y - p.y, l = Math.hypot(dx, dy) || 1;
  for (let i = 1; i < 5; i++) {
    const d = t1.players[i];
    if (d.off) continue;
    const ax = d.x - p.x, ay = d.y - p.y, along = (ax * dx + ay * dy) / l, lat = Math.abs(-ax * dy + ay * dx) / l;
    if (along > 0 && along < l && lat < 12) return true;
  }
  return false;
}
// The carrier lays it off to a free mate (none of theirs within 30 px of him) when a defender is
// on him; true when he passed.
function layOff(sl, m, st, p) {
  if (st.f !== 0 || !has(m, p) || !pressed(m, p, 26)) return false;
  const t0 = m.teams[0];
  for (let i = 1; i < 5; i++) {
    const q = t0.players[i];
    if (q === p || q.off || q.keeper || pressed(m, q, 30) || q.x < p.x - 40 || blocked(m, p, q)) continue;
    steer(sl, p, q.x + 10, q.y); sl.passPressed = true;
    return true;
  }
  return false;
}
function finish(sl, m, st, p, near, n, off) {
  const k = m.teams[1].players[0];
  if (st.f === 0) {
    const tx = X1 - near + 4, ty = CY + (p.y > CY ? 8 : -8);
    dodge(sl, m, p, tx, ty);
    if (Math.abs(p.y - CY) < 40 && (p.x >= X1 - near || p.x >= X1 - 85 && clear(m, p))) { st.f = 1; st.fa = st.k; st.fy = k.y > CY ? -1 : 1; }
    return false;
  }
  sl.mx = 1; sl.my = st.fy + off / 40;
  // let go early when a defender is on him (a hurried shot beats no shot)
  if (st.k - st.fa < n && st.fy !== 0) sl.shoot = true;
  if (st.k - st.fa > 6 && pressed(m, p, 12)) st.fy = 0;
  return true;
}

// ---- the plans --------------------------------------------------------------------------------------
// late: seconds to wait first (a number, or an array, one for each scene); aimOff: px off the
// planned aim (clumsy); hold: shot charge scale
function plans(lateS, aimOff, hold) {
  const lt = (i) => Math.round((typeof lateS === 'number' ? lateS : lateS[i]) / DT);
  const W = (st) => st.k >= st.late;
  const fns = [
    // 1 ONE ON ONE: take the defender on (a swerve when he comes close), shoot past the keeper
    (sl, m, s, st) => {
      const p = me(m);
      if (!has(m, p) && st.f === 0 || !W(st)) return;
      finish(sl, m, st, p, 70, 14 * hold, aimOff);
    },
    // 2 GIVE AND GO: tap SKILL at once (the one-two), run on, take it back, carry it in and shoot
    (sl, m, s, st) => {
      const p = me(m), h = hero(m);
      if (st.phase === 0) { steer(sl, h, X1 - 60, CY + 30); if (W(st)) { sl.skillPressed = true; st.phase = 1; } return; }
      if (st.phase === 1) {
        steer(sl, p, X1 - 70, CY + 16); sl.sprint = true;
        if (has(m, h)) st.phase = 2;
        return;
      }
      if (has(m, p) || st.f === 1) finish(sl, m, st, p, 55, 40 * hold, aimOff);
    },
    // 3 WIN IT BACK: chase him down, slide in, then go and score
    (sl, m, s, st) => {
      const p = me(m), b = m.ball;
      if (!W(st)) return;
      if (st.f === 0 && (b.owner === null || b.owner.team !== m.teams[0])) {
        steer(sl, p, b.x, b.y); sl.sprint = true;
        if (b.owner !== null && Math.hypot(p.x - b.x, p.y - b.y) < 12 && st.k % 6 === 0) sl.sprintPressed = true;
        return;
      }
      if (has(m, p) || st.f === 1) finish(sl, m, st, p, 55, 40 * hold, aimOff);
    },
    // 4 OVER THE TOP: the chip at once over the keeper who is coming
    (sl, m, s, st) => {
      const p = me(m);
      steer(sl, p, X1, CY + aimOff);
      if (!W(st) || !has(m, p) && st.phase === 0) return;
      if (st.phase === 0) { st.phase = 1; st.a = st.k; }
      sl.skill = st.k - st.a < 20;
      charge(sl, st, 40 * hold);
    },
    // 5 ROUND THE BLOCK: aim at the far post, hold the shot past a third (it curls)
    (sl, m, s, st) => {
      const p = me(m);
      if (!has(m, p) && st.phase === 0) return;
      sl.mx = 0.6; sl.my = -0.8 + aimOff / 40;
      if (W(st) && st.phase === 0) { st.phase = 1; st.a = st.k; }
      if (st.phase === 1) charge(sl, st, 40 * hold);
    },
    // 6 THREAD IT: SKILL + PASS ahead of the runner, then he strikes it first time
    (sl, m, s, st) => {
      const p = me(m), h = hero(m), q = m.teams[0].players[4];
      if (st.phase === 0) {
        steer(sl, h, X1 - 80, CY - 5);
        if (W(st)) { sl.skill = true; if (st.k - st.late === 3) { sl.passPressed = true; st.phase = 1; } }
        return;
      }
      steer(sl, p, X1, CY + (m.teams[1].players[0].y > CY ? -14 : 14) + aimOff);
      if (st.phase === 1 && has(m, q)) { st.phase = 2; st.a = st.k; }
      if (st.phase === 2) { if (st.k - st.a < 5 * hold) sl.shoot = true; }
      else if (st.phase === 1 && m.ball.owner === null && Math.hypot(m.ball.x - q.x, m.ball.y - q.y) < 14) sl.shoot = true;
    },
    // 7 TWO ON ONE: square it to the mate; whoever has it runs in, lays it off when the defender
    // comes, and scores
    (sl, m, s, st) => {
      const p = me(m), h = hero(m), q = m.teams[0].players[4];
      if (st.phase === 0) { steer(sl, h, q.x + 30, q.y); if (W(st) && st.k > 2) { sl.passPressed = true; st.phase = 1; } return; }
      if (!has(m, p) && st.f === 0) { sl.mx = 1; return; }
      if (layOff(sl, m, st, p)) return;
      finish(sl, m, st, p, 55, 40 * hold, aimOff);
    },
    // 8 FROM DISTANCE: a few steps in and toward the middle, then from 180 out a hard shot (held 40
    // ticks, nearly the full bar; struck from about 155) a little up: it curls in, some 12 px
    // inside the lower post
    (sl, m, s, st) => {
      const p = me(m);
      if (!has(m, p) && st.phase < 2) return;
      if (st.phase === 0) { steer(sl, p, X1 - 120, CY - 20); sl.sprint = true; if (p.x >= X1 - 180 && st.k > st.late) { st.phase = 1; st.a = st.k; } return; }
      sl.mx = 0.9; sl.my = -0.15 + aimOff / 40;
      if (st.phase === 1) { if (st.k - st.a < 40 * hold) sl.shoot = true; else st.phase = 2; }
    },
    // 9 HOLD OUT: control whoever is nearest the ball, get goal-side of it and stand in (a
    // standing challenge keeps the ball; a slide only to stop a shot from close)
    (sl, m, s, st) => {
      const p = me(m), b = m.ball, x0 = FIELD.x0;
      steer(sl, p, b.x - 5, b.y + (CY - b.y) * 0.1); sl.sprint = true;
      const d = Math.hypot(p.x - b.x, p.y - b.y);
      if (d < 12 && b.x < x0 + 70 && st.k % 5 === 0 && st.k >= st.late) sl.sprintPressed = true;
      if (st.k % 20 === 10) {
        let best = p, bd = d;
        for (let i = 1; i < 5; i++) { const q = m.teams[0].players[i]; if (q.off) continue; const dd = Math.hypot(q.x - b.x, q.y - b.y); if (dd < bd - 15) { best = q; bd = dd; } }
        if (best !== p) sl.passPressed = true;
      }
    },
    // 10 LAST KICK: to the mate up front, who carries it on while the hero runs into the box, and
    // back to him; he shoots hard, away from the keeper
    (sl, m, s, st) => {
      const p = me(m), h = hero(m), q = m.teams[0].players[4];
      if (st.phase === 0) { steer(sl, h, q.x, q.y); if (W(st) && st.k > 2) { sl.passPressed = true; st.phase = 1; } return; }
      if (st.phase === 1) { if (has(m, q)) { st.phase = 2; st.a = st.k; } return; }
      if (st.phase === 2) {
        if (!has(m, q)) return;
        steer(sl, q, X1 - 40, CY - 30);
        if (st.k - st.a > 44) { steer(sl, q, h.x + 25, h.y); sl.passPressed = true; st.phase = 3; }
        return;
      }
      if (st.phase === 3) {
        steer(sl, p, X1 - 50, CY);
        if (has(m, h)) { st.phase = 4; st.a = st.k + 1; st.fy = m.teams[1].players[0].y > CY ? -1 : 1; }      // (his side, picked once)
        return;
      }
      sl.mx = 1; sl.my = 0.3 * st.fy;
      charge(sl, st, 40 * hold);
    },
    // 11 THE FINAL: aim at the top corner, hold the shot to 85%, let go
    (sl, m, s, st) => {
      const pk = m.pk;
      if (pk.phase !== 1) return;       // AIM
      if (st.phase === 0) { st.phase = 1; st.a = st.k; }
      sl.my = st.k - st.a < 25 ? -1 + aimOff / 30 : 0;
      if (st.k - st.a >= 25 + st.late && st.k - st.a < 25 + st.late + 40 * hold) sl.shoot = true;
    },
  ];
  // each plan reads its wait from the bot's memory (st.late, set on its first tick)
  return fns.map((f, i) => (sl, m, s, st) => { if (st.k === 0) st.late = lt(i); f(sl, m, s, st); });
}

const GOOD = plans([1.5, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0], 0, 1);
// a beginner: stands still for 1.5 s first, aims 14 px off, holds shots half as long
const CLUMSY = plans(1.5, 14, 0.5);

// shoots at once: holds the stick at the goal and taps SHOOT (a penalty: straight away)
function rushBot(sl, m, s, st) {
  const p = me(m);
  if (m.state === 7) { if (m.pk.phase === 1 && st.a < 4) { sl.shoot = true; st.a++; } return; }
  steer(sl, p, X1, CY);
  if (st.k < 4) sl.shoot = true;
}

// ---- the daily moment ---------------------------------------------------------------------------------
// A plan for each of its kinds (L.DAILY_KINDS), reading the scene it is given: v is the hero's side
// of the middle (1 below, -1 above), so a mirrored day is played mirrored. The shots are ones the
// arrow keys can play: straight on, or a full diagonal for a corner.

// Carry it in on side `sd` of the middle, `lane` px off it, to about `near` px from the line, then
// a shot held n ticks, straight on: it goes in beside the keeper, who covers the middle.
function score(sl, m, st, p, sd, n, near = 50, lane = 28) {
  if (st.f === 0) {
    const ty = CY + sd * lane;
    dodge(sl, m, p, p.x > X1 - near - 12 ? X1 - near + 22 : X1 - near - 3, ty);
    if (p.x >= X1 - near && (Math.abs(p.y - ty) < 7 || p.x >= X1 - near + 20 || pressed(m, p, 16))) { st.f = 1; st.fa = st.k; }
    return;
  }
  sl.mx = 1;
  if (st.k - st.fa < n && !(st.k - st.fa > 6 && pressed(m, p, 12))) sl.shoot = true;
  else st.fa = -99;
}
const DAILY = {
  // round the defender (dodge), in on goal, shoot
  breakaway: (sl, m, s, st, v) => { const p = me(m); if (has(m, p) || st.f === 1) score(sl, m, st, p, v, 12); },
  // SKILL at once, run on past the defender, take it back, in and shoot
  onetwo: (sl, m, s, st, v) => {
    const p = me(m), h = hero(m);
    if (st.phase === 0) { steer(sl, h, X1 - 60, CY + v * 30); sl.skillPressed = true; st.phase = 1; return; }
    if (st.phase === 1) { steer(sl, p, X1 - 70, CY + v * 16); sl.sprint = true; if (has(m, h)) st.phase = 2; return; }
    if (has(m, p) || st.f === 1) score(sl, m, st, p, v, 10, 70, 24);
  },
  // chase him down and slide in, then go and score
  winback: (sl, m, s, st, v) => {
    const p = me(m), b = m.ball;
    if (st.f === 0 && (b.owner === null || b.owner.team !== m.teams[0])) {
      steer(sl, p, b.x, b.y); sl.sprint = true;
      if (b.owner !== null && Math.hypot(p.x - b.x, p.y - b.y) < 12 && st.k % 6 === 0) sl.sprintPressed = true;
      return;
    }
    if (has(m, p) || st.f === 1) score(sl, m, st, p, p.y > CY ? 1 : -1, 12);
  },
  // the chip at once, straight on
  chip: (sl, m, s, st) => {
    const p = me(m);
    steer(sl, p, X1, CY);
    if (!has(m, p) && st.phase === 0) return;
    if (st.phase === 0) { st.phase = 1; st.a = st.k; }
    sl.skill = st.k - st.a < 45;
    charge(sl, st, 40);
  },
  // the diagonal for the far corner, held just past a third: it curls round him
  curl: (sl, m, s, st, v) => {
    const p = me(m);
    if (!has(m, p) && st.phase === 0) return;
    sl.mx = 1; sl.my = -v;
    if (st.phase === 0) { st.phase = 1; st.a = st.k; }
    charge(sl, st, 22);
  },
  // SKILL + PASS ahead of the runner, who strikes it first time
  through: (sl, m, s, st, v) => {
    const p = me(m), h = hero(m), q = m.teams[0].players[4];
    if (st.phase === 0) {
      steer(sl, h, X1 - 80, CY - v * 5); sl.skill = true;
      if (st.k === 3) { sl.passPressed = true; st.phase = 1; }
      return;
    }
    if (st.phase === 1 && has(m, q)) st.phase = 2;
    if (st.phase === 2) score(sl, m, st, p, p.y > CY ? 1 : -1, 8, 60, 22);
    else steer(sl, p, X1 - 60, CY - v * 15);
  },
  // square it to the mate; whoever has it runs in, lays it off when the defender comes, and scores
  twoone: (sl, m, s, st, v) => {
    const p = me(m), h = hero(m), q = m.teams[0].players[4];
    if (st.phase === 0) { steer(sl, h, q.x + 30, q.y); if (st.k > 2) { sl.passPressed = true; st.phase = 1; } return; }
    if (!has(m, p) && st.f === 0) { sl.mx = 1; return; }
    if (layOff(sl, m, st, p)) return;
    score(sl, m, st, p, p.y > CY ? 1 : -1, 10, 70, 28);
  },
  // from where he stands, nearly the whole bar straight on
  distance: (sl, m, s, st) => {
    const p = me(m);
    if (!has(m, p) && st.phase === 0) return;
    if (st.phase === 0) { st.phase = 1; st.a = st.k; }
    sl.mx = 1;
    charge(sl, st, 40);
  },
  // as HOLD OUT
  holdout: (sl, m, s, st) => GOOD[8](sl, m, s, st),
  // to the mate up front, who takes it in; whoever is closed down lays it off
  late: (sl, m, s, st, v) => DAILY.twoone(sl, m, s, st, v),
  // the corner on one side, the shot held to 85%
  pen: (sl, m, s, st) => {
    if (m.pk.phase !== 1) return;       // AIM
    if (st.phase === 0) { st.phase = 1; st.a = st.k; }
    sl.my = st.k - st.a < 25 ? -1 : 0;
    if (st.k - st.a >= 25 && st.k - st.a < 65) sl.shoot = true;
  },
};
function dailyBot(scene) {
  const f = DAILY[L.dailyKind(scene.date)], v = scene.side || 1;
  return (sl, m, s, st) => f(sl, m, s, st, v);
}

export const BOTS = {
  daily: dailyBot,
  good: (i) => GOOD[i],
  clumsy: (i) => CLUMSY[i],
  idle: () => () => {},
  rush: () => rushBot,
};
