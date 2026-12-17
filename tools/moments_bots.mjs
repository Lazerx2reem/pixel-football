// Scripted players for the Moments scenes (src/moments/logic.js), shared by tools/moments_test.mjs.
// Each drives player 1's input slot only, as a person at the keys would (never the match itself).
//
//   play(scene, seed, bot) -> { stars, why, t, e, ticks }   one scene in a real engine match: the
//     input, stepMatch (not while the opening picture is frozen), then tickMoment, as the game does
//   BOTS.good(i)    a scene's own plan, aiming for 3 stars
//   BOTS.idle(i)    touches nothing
//   BOTS.rush(i)    shoots at once from where it starts (the one trick a scene must not reward)
//   BOTS.clumsy(i)  the scene's plan done late and badly aimed (chapter 1: about 1 star)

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
  const st = { k: 0, a: 0, b: 0, phase: 0, f: 0, fa: 0, fy: 0 };      // the bot's own memory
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
function finish(sl, m, st, p, near, n, off) {
  const k = m.teams[1].players[0];
  if (st.f === 0) {
    const tx = X1 - near + 4, ty = CY + (p.y > CY ? 8 : -8);
    dodge(sl, m, p, tx, ty);
    if (p.x >= X1 - near || p.x >= X1 - 85 && clear(m, p)) { st.f = 1; st.fa = st.k; st.fy = k.y > CY ? -1 : 1; }
    return false;
  }
  sl.mx = 1; sl.my = st.fy + off / 40;
  if (st.k - st.fa < n) sl.shoot = true;
  return true;
}

// ---- the plans --------------------------------------------------------------------------------------
// late: ticks to wait first; aimOff: px off the planned aim (clumsy); hold: shot charge scale
function plans(late, aimOff, hold) {
  const W = (st) => st.k >= late;
  return [
    // 1 FIRST TOUCH: shoot at once, low and hard, at the far side of the goal
    (sl, m, s, st) => {
      const p = me(m);
      steer(sl, p, X1, CY + 14 + aimOff);
      if (W(st) && has(m, p) && st.phase === 0) { st.phase = 1; st.a = st.k; }
      if (st.phase === 1) charge(sl, st, 6 * hold);
    },
    // 2 ONE ON ONE: take the defender on (a swerve when he comes close), shoot past the keeper
    (sl, m, s, st) => {
      const p = me(m);
      if (!has(m, p) && st.f === 0 || !W(st)) return;
      finish(sl, m, st, p, 52, 8 * hold, aimOff);
    },
    // 3 GIVE AND GO: tap SKILL at once (the one-two), run on, take it back and shoot
    (sl, m, s, st) => {
      const p = me(m), h = hero(m);
      if (st.phase === 0) { steer(sl, h, X1 - 60, CY + 30); if (W(st)) { sl.skillPressed = true; st.phase = 1; } return; }
      if (st.phase === 1) {
        steer(sl, p, X1 - 70, CY + 16); sl.sprint = true;
        if (has(m, h)) { st.phase = 2; st.a = st.k; }
        return;
      }
      steer(sl, p, X1, CY - 14 + aimOff);
      if (has(m, p)) charge(sl, st, 8 * hold);
    },
    // 4 WIN IT BACK: chase him down, slide in, then go and score
    (sl, m, s, st) => {
      const p = me(m), b = m.ball;
      if (!W(st)) return;
      if (b.owner === null || b.owner.team !== m.teams[0]) {
        steer(sl, p, b.x, b.y); sl.sprint = true;
        if (Math.hypot(p.x - b.x, p.y - b.y) < 12 && st.k % 6 === 0) sl.sprintPressed = true;
        st.phase = 0;
        return;
      }
      if (st.phase === 0) { st.phase = 1; st.a = st.k; }
      steer(sl, p, X1, CY + 10 + aimOff);
      if (p.x > X1 - 75) { if (st.phase === 1) { st.phase = 2; st.a = st.k; } charge(sl, st, 9 * hold); } else sl.sprint = true;
    },
    // 5 OVER THE TOP: the chip at once over the keeper who is coming
    (sl, m, s, st) => {
      const p = me(m);
      steer(sl, p, X1, CY + aimOff);
      if (!W(st) || !has(m, p) && st.phase === 0) return;
      if (st.phase === 0) { st.phase = 1; st.a = st.k; }
      sl.skill = st.k - st.a < 20;
      charge(sl, st, 14 * hold);
    },
    // 6 ROUND THE BLOCK: aim at the far post, hold the shot past a third (it curls)
    (sl, m, s, st) => {
      const p = me(m);
      if (!has(m, p) && st.phase === 0) return;
      sl.mx = 0.6; sl.my = -0.8 + aimOff / 40;
      if (W(st) && st.phase === 0) { st.phase = 1; st.a = st.k; }
      if (st.phase === 1) charge(sl, st, 34 * hold);
    },
    // 7 THREAD IT: SKILL + PASS ahead of the runner, then he strikes it first time
    (sl, m, s, st) => {
      const p = me(m), h = hero(m), q = m.teams[0].players[4];
      if (st.phase === 0) {
        steer(sl, h, q.x + 60, q.y + 4);
        if (W(st)) { sl.skill = true; if (st.k - late === 3) { sl.passPressed = true; st.phase = 1; } }
        return;
      }
      steer(sl, p, X1, CY + 14 + aimOff);
      if (st.phase === 1 && has(m, q)) { st.phase = 2; st.a = st.k; }
      if (st.phase === 2) { if (st.k - st.a < 5 * hold) sl.shoot = true; }
      else if (st.phase === 1 && m.ball.owner === null && Math.hypot(m.ball.x - q.x, m.ball.y - q.y) < 14) sl.shoot = true;
    },
    // 8 TWO ON ONE: square it to the mate, then he runs in and scores
    (sl, m, s, st) => {
      const p = me(m), h = hero(m), q = m.teams[0].players[4];
      if (st.phase === 0) { steer(sl, h, q.x + 30, q.y); if (W(st) && st.k > 2) { sl.passPressed = true; st.phase = 1; } return; }
      if (!has(m, p)) { sl.mx = 1; return; }
      steer(sl, p, X1, CY + 12 + aimOff);
      if (p.x > X1 - 80) { if (st.phase === 1) { st.phase = 2; st.a = st.k; } charge(sl, st, 8 * hold); } else sl.sprint = true;
    },
    // 9 FROM DISTANCE: two steps infield, then a hard shot at the far top corner
    (sl, m, s, st) => {
      const p = me(m);
      if (!has(m, p) && st.phase < 2) return;
      if (st.phase === 0) { steer(sl, p, X1 - 135, CY + 30); if (st.k > 14 + late) { st.phase = 1; st.a = st.k; } return; }
      sl.mx = 1; sl.my = -1 + aimOff / 40;
      if (st.phase === 1) { if (st.k - st.a < 26 * hold) sl.shoot = true; else st.phase = 2; }
    },
    // 10 HOLD OUT: take the player nearest the ball, go at the ball, tackle
    (sl, m, s, st) => {
      const p = me(m), b = m.ball;
      steer(sl, p, b.x - 4, b.y); sl.sprint = true;
      const d = Math.hypot(p.x - b.x, p.y - b.y);
      if (d < 13 && st.k % 5 === 0) sl.sprintPressed = true;
      // switch to whoever is nearer the ball
      if (st.k % 30 === 15) {
        let best = p, bd = d;
        for (let i = 1; i < 5; i++) { const q = m.teams[0].players[i]; if (q.off) continue; const dd = Math.hypot(q.x - b.x, q.y - b.y); if (dd < bd - 20) { best = q; bd = dd; } }
        if (best !== p) sl.passPressed = true;
      }
    },
    // 11 LAST KICK: to the mate, and back to the hero, who shoots
    (sl, m, s, st) => {
      const p = me(m), h = hero(m), q = m.teams[0].players[4];
      if (st.phase === 0) { steer(sl, h, q.x, q.y); if (W(st) && st.k > 2) { sl.passPressed = true; st.phase = 1; } return; }
      if (st.phase === 1) {
        if (has(m, q)) { st.phase = 2; st.a = st.k; }
        return;
      }
      if (st.phase === 2) {
        steer(sl, q, X1 - 20, CY);
        if (st.k - st.a > 10) { steer(sl, q, h.x + 20, h.y); sl.passPressed = true; st.phase = 3; }
        return;
      }
      if (!has(m, h)) { steer(sl, h, X1 - 30, CY); return; }
      if (st.phase === 3) { st.phase = 4; st.a = st.k; }
      steer(sl, h, X1, CY - 14 + aimOff);
      charge(sl, st, 8 * hold);
    },
    // 12 THE FINAL: aim at the top corner, hold the shot to 85%, let go
    (sl, m, s, st) => {
      const pk = m.pk;
      if (pk.phase !== 1) return;       // AIM
      if (st.phase === 0) { st.phase = 1; st.a = st.k; }
      sl.my = st.k - st.a < 25 ? -1 + aimOff / 30 : 0;
      if (st.k - st.a >= 25 + late && st.k - st.a < 25 + late + 40 * hold) sl.shoot = true;
    },
  ];
}

const GOOD = plans(0, 0, 1);
const CLUMSY = plans(150, 14, 0.5);

// shoots at once: holds the stick at the goal and taps SHOOT (a penalty: straight away)
function rushBot(sl, m, s, st) {
  const p = me(m);
  if (m.state === 7) { if (m.pk.phase === 1 && st.a < 4) { sl.shoot = true; st.a++; } return; }
  steer(sl, p, X1, CY);
  if (st.k < 4) sl.shoot = true;
}

export const BOTS = {
  good: (i) => GOOD[i],
  clumsy: (i) => CLUMSY[i],
  idle: () => () => {},
  rush: () => rushBot,
};
