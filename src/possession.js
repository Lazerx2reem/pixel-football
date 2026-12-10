// 50-50 feedback (docs/specs/prio-1-ui.md, item 3): who won a contested or loose ball.
//
// Derived from the match every rendered frame, the way the HUD reads it: the ball's owner, his
// side, and who stood near the ball while nobody had it. Nothing here is sim state (the match is
// only read), so it works wherever a match is drawn: on the online guest the owner comes from
// the snapshots (src/online/snap.js X_OWNER), and a rollback client runs the same sim.
//
// A win fires when, in live play (ST.PLAY this frame and the one before), the ball gets a new
// owner and either
//   - his side is not the side that last had it (a tackle, a steal, an interception, a keeper
//     claiming a shot), or
//   - while it was loose, in one frame players of BOTH sides were within POSS.near px of it, the
//     ball on the ground and slower than POSS.slow (a 50-50 won by either side; a pass on its way
//     is faster than any pass starts, so a pass played under pressure is not one).
// A pass to a team-mate with no opponent near the ball never fires. A stoppage (any state but
// PLAY) only notes the side the restart gives the ball to, silently.
//
// API:
//   createPossession() -> pt
//   trackPossession(pt, m, frame, now)  once per rendered frame (frame: a counter, so an extra
//       render in the same frame does nothing; now: the game's tick count, whole ticks that stop
//       while the match is held (paused, a menu) and never go back (not m.tick: a snapshot guest's
//       match does not carry it, and a rollback takes it back) - no fractional sums, which the
//       baseline tiers would box every frame)
//   pt.who   the winner (a player of m) while the tag shows, else null
//   pt.tick0 `now` at the win; pt.el ticks since it (the HUD's ring reads it)
//   pt.wins  how many wins this match (tests)
// Fixed fields, no allocation per frame.

import { ST } from './sim/defs.js';
import { KICK, SIM_HZ } from './config.js';

export const POSS = {
  near: 14,        // px from the ball that counts as in the contest
  nearZ: 14,       // ...and the ball no higher than this (a ball in the air is nobody's 50-50)
  show: 1.0,       // s the HUD tag shows
  ring: 0.6,       // s the ring round the winner's feet pulses
  slow: 100,       // px/s: a loose ball slower than this can be a 50-50 (passes start at 105+)
};
// the same in match ticks (the tag's clock)
export const POSS_SHOW_T = Math.round(POSS.show * SIM_HZ), POSS_RING_T = Math.round(POSS.ring * SIM_HZ);

export function createPossession() {
  return {
    match: null, frame: -1, live: false,
    owner: null,             // the owner seen last frame (null: loose)
    side: -1,                // the side that last had the ball (-1: nobody yet)
    contest: false,          // while loose: both sides were at the ball in one frame
    who: null, wins: 0,
    tick0: 0, el: 0,
  };
}

// Which sides have a player within POSS.near px of the ball: bit 1 team 0, bit 2 team 1. Its own
// small function with one path, called on every live frame whether the ball is loose or not, so
// the engine optimises it early and keeps it optimised (trackPossession's rare branches send that
// function back to the interpreter now and then; a scan inside it, or one run only while the ball
// was loose, stayed in the baseline tiers, where every fractional value read is boxed: hundreds of
// bytes a frame on the online host and in the touch check's first seconds).
function nearBall(m) {
  const b = m.ball, ps = m.players, r2 = POSS.near * POSS.near;
  let near = 0;
  for (let i = 0; i < ps.length; i++) {
    const p = ps[i];
    const dx = p.x - b.x, dy = p.y - b.y;
    if (!p.off && dx * dx + dy * dy <= r2) near |= p.team.idx + 1;
  }
  return near;
}

export function trackPossession(pt, m, frame, now) {
  if (pt.frame === frame && pt.match === m) return;
  pt.frame = frame;
  const b = m.ball, o = b.owner;
  if (pt.match !== m) {
    pt.match = m; pt.live = false; pt.owner = o; pt.side = o !== null ? o.team.idx : -1;
    pt.contest = false; pt.who = null; pt.wins = 0; pt.tick0 = now; pt.el = 0;
    return;
  }
  if (pt.who !== null) {
    const el = now - pt.tick0;
    pt.el = el;
    if (el >= POSS_SHOW_T || el < 0) pt.who = null;
  }
  if (m.state !== ST.PLAY) {
    // a stoppage: the restart's taker (if he has it already) is the side with the ball; no tag
    pt.live = false; pt.owner = o;
    if (o !== null) pt.side = o.team.idx;
    pt.contest = false;
    if (m.state !== ST.GOAL) pt.who = null;
    return;
  }
  if (!pt.live) {
    // the first frame of play after a stoppage: noted, never a win
    pt.live = true; pt.owner = o;
    if (o !== null) pt.side = o.team.idx;
    return;
  }
  // Who is at the ball, on every live frame (see nearBall)
  const near = nearBall(m);
  if (o === null) {
    // loose: both sides at a slow ball on the ground in this frame
    if (near === 3 && b.z <= POSS.nearZ && b.vx * b.vx + b.vy * b.vy < POSS.slow * POSS.slow) pt.contest = true;
    pt.owner = null;
    return;
  }
  if (o === pt.owner) return;
  const w = o.team.idx;
  const won = (pt.side >= 0 && w !== pt.side) || (pt.owner === null && pt.contest);
  pt.owner = o; pt.side = w;
  pt.contest = false;
  if (won) { pt.who = o; pt.tick0 = now; pt.el = 0; pt.wins++; }
}

// ---- the keeper's distribution (docs/specs/prio-1-ui.md item 5) ------------------------------------
// The HUD's arrow and power bar read the keeper's plan from the sim (p.ai.passTo, p.ai.holdT) while
// he holds the ball; this watch only notices the release, to show the strength he gave it for
// KEEPER_HUD.rel s. createKeeperWatch() -> kw; trackKeeper(kw, m, frame, now) once per rendered frame
// (now as for trackPossession). kw.rel: the keeper who has just let it go (null: none), kw.tick0
// `now` at the release,
// kw.s[0] the ball's speed then over KICK.passMax (0..1).
export const KEEPER_HUD = { rel: 0.6 };
const REL_T = Math.round(KEEPER_HUD.rel * SIM_HZ);

export function createKeeperWatch() {
  return { match: null, frame: -1, k: null, rel: null, tick0: 0, s: new Float64Array(1) };
}

export function trackKeeper(kw, m, frame, now) {
  if (kw.frame === frame && kw.match === m) return;
  kw.frame = frame;
  if (kw.match !== m) { kw.match = m; kw.k = null; kw.rel = null; return; }
  if (kw.rel !== null) {
    const el = now - kw.tick0;
    if (el >= REL_T || el < 0) kw.rel = null;
  }
  const b = m.ball, o = b.owner, live = m.state === ST.PLAY;
  const k = live && o !== null && o.keeper && o.holding ? o : null;
  if (kw.k !== null && k === null && live && o !== kw.k && b.lastTouch === kw.k) {
    // he let it go: the strength of his throw or kick
    const s = Math.sqrt(b.vx * b.vx + b.vy * b.vy) / KICK.passMax;
    kw.rel = kw.k; kw.tick0 = now; kw.s[0] = s > 1 ? 1 : s;
  }
  if (!live) kw.rel = null;
  kw.k = k;
}
