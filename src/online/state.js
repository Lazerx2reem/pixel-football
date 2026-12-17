// Online rollback (docs/specs/phase7-2-rollback.md): the match state codec. Everything stepMatch
// reads or writes, saved into and restored from a preallocated Float64Array: the players (their
// commands and AI memory too), the ball, both teams and their human records, the rng, the clocks
// and states, the stats and goal log, the shoot-out / penalty record (m.pk), fouls and the free
// kick's set-up (m.fk), fatigue, tactics, substitutions and celebrations. The same buffer is the full-state resync message.
//
//   const c = createStateCodec(m)   the layout for matches built with m's options (the optional
//                                   parts present or not: pk, fouls, fk, tactics, bench, drill)
//   c.size                          doubles per saved state
//   c.save(m, F, o)                 m into F[o .. o + size)
//   c.restore(m, F, o)              F[o ..] into m: any match built with the same options (the
//                                   same createMatch call shape; its own player, team and input
//                                   slot objects)
//   stateHash(F, o, n)              a 32-bit hash of n saved doubles (every bit of each)
//
// Object references inside the graph are saved as indices: a player as its gi (-1 null), a human
// record (team.h2 or the team itself) as 0..3, an input slot (pk.slotT / slotK) as its place in
// the match's [team 0 ctrl, team 0 h2.ctrl, team 1 ctrl, team 1 h2.ctrl]. Profiles (team.skill) are
// constant without tactics and follow tactics.cur with them; the players' names (m.pname) follow
// bench.occ. What is not saved never changes after createMatch (the options, the names, the
// profiles, the bench players' values, the input slots themselves), or is rebuilt by every
// stepMatch before it is read (m.ev). Nothing here allocates after createStateCodec, and nothing
// is added to a sim object (the hidden-class rule): this file only reads and writes existing
// fields. tools/rollback_test.mjs checks the coverage field by field.

import { PSTAT_N } from '../sim/defs.js';

// FNV-1a over the bytes of n doubles from F[o].
export function stateHash(F, o, n) {
  const I = new Int32Array(F.buffer, F.byteOffset + o * 8, n * 2);
  let h = 2166136261;
  for (let i = 0; i < I.length; i++) {
    let w = I[i];
    h ^= w & 255; h = Math.imul(h, 16777619); w >>>= 8;
    h ^= w & 255; h = Math.imul(h, 16777619); w >>>= 8;
    h ^= w & 255; h = Math.imul(h, 16777619); w >>>= 8;
    h ^= w & 255; h = Math.imul(h, 16777619);
  }
  return h >>> 0;
}

const pref = (p) => (p === null ? -1 : p.gi);

// ---- players ---------------------------------------------------------------------------------------
const P_N = 47 + 16 + 28;            // the player, its cmd, its ai

function savePlayer(p, F, i) {
  F[i++] = p.spd; F[i++] = p.aim; F[i++] = p.pow; F[i++] = p.pas; F[i++] = p.tak; F[i++] = p.sta;
  F[i++] = p.sheet; F[i++] = p.keeper ? 1 : 0;
  F[i++] = p.x; F[i++] = p.y; F[i++] = p.px; F[i++] = p.py; F[i++] = p.vx; F[i++] = p.vy; F[i++] = p.fx; F[i++] = p.fy;
  F[i++] = p.state; F[i++] = p.stateT; F[i++] = p.stateDur;
  F[i++] = p.sdx; F[i++] = p.sdy; F[i++] = p.slideV0; F[i++] = p.slideV1; F[i++] = p.slideHit ? 1 : 0; F[i++] = p.slideFoul ? 1 : 0;
  F[i++] = p.kickCd; F[i++] = p.stealCd; F[i++] = p.kickAnim; F[i++] = p.charge;
  F[i++] = p.charging ? 1 : 0; F[i++] = p.holding ? 1 : 0; F[i++] = p.chip ? 1 : 0;
  F[i++] = p.lastShotRolled; F[i++] = p.off ? 1 : 0; F[i++] = p.cel;
  F[i++] = p.dir; F[i++] = p.flip ? 1 : 0; F[i++] = p.frame; F[i++] = p.animT; F[i++] = p.jump;
  F[i++] = p.role; F[i++] = p.idx; F[i++] = p.gi;            // (constant: a guard that the layout matches)
  F[i++] = 0; F[i++] = 0; F[i++] = 0; F[i++] = 0;            // (spare)
  const c = p.cmd;
  F[i++] = c.mx; F[i++] = c.my; F[i++] = c.sprint ? 1 : 0; F[i++] = c.shoot ? 1 : 0; F[i++] = c.passPressed ? 1 : 0;
  F[i++] = c.tacklePressed ? 1 : 0; F[i++] = c.divePressed ? 1 : 0; F[i++] = c.diveDir; F[i++] = pref(c.passTo);
  F[i++] = c.hasAim ? 1 : 0; F[i++] = c.aimX; F[i++] = c.aimY; F[i++] = c.err;
  F[i++] = c.chip ? 1 : 0; F[i++] = c.through ? 1 : 0; F[i++] = c.giveGo ? 1 : 0;
  const a = p.ai;
  F[i++] = a.decT; F[i++] = a.act; F[i++] = pref(a.passTo); F[i++] = a.aimY; F[i++] = a.wantCharge; F[i++] = a.err;
  F[i++] = a.dribX; F[i++] = a.dribY; F[i++] = a.dribSprint ? 1 : 0; F[i++] = a.supX; F[i++] = a.supY; F[i++] = a.supT;
  F[i++] = a.slideCd; F[i++] = a.holdT; F[i++] = a.ix; F[i++] = a.iy; F[i++] = a.it; F[i++] = a.readShot; F[i++] = a.readOff;
  F[i++] = a.jkTick; F[i++] = a.jkT; F[i++] = a.comT; F[i++] = a.comOn;
  F[i++] = a.planT;                                           // (the keeper's plan, prio 5)
  F[i++] = a.rush; F[i++] = a.rushT; F[i++] = a.lobShot; F[i++] = a.lobT;   // (the keeper's rush / lob read)
  return i;
}

function restorePlayer(p, F, i, ps) {
  p.spd = F[i++]; p.aim = F[i++]; p.pow = F[i++]; p.pas = F[i++]; p.tak = F[i++]; p.sta = F[i++];
  p.sheet = F[i++] | 0; p.keeper = F[i++] !== 0;
  p.x = F[i++]; p.y = F[i++]; p.px = F[i++]; p.py = F[i++]; p.vx = F[i++]; p.vy = F[i++]; p.fx = F[i++]; p.fy = F[i++];
  p.state = F[i++] | 0; p.stateT = F[i++]; p.stateDur = F[i++];
  p.sdx = F[i++]; p.sdy = F[i++]; p.slideV0 = F[i++]; p.slideV1 = F[i++]; p.slideHit = F[i++] !== 0; p.slideFoul = F[i++] !== 0;
  p.kickCd = F[i++]; p.stealCd = F[i++]; p.kickAnim = F[i++]; p.charge = F[i++];
  p.charging = F[i++] !== 0; p.holding = F[i++] !== 0; p.chip = F[i++] !== 0;
  p.lastShotRolled = F[i++] | 0; p.off = F[i++] !== 0; p.cel = F[i++] | 0;
  p.dir = F[i++] | 0; p.flip = F[i++] !== 0; p.frame = F[i++] | 0; p.animT = F[i++]; p.jump = F[i++] | 0;
  i += 3 + 4;
  const c = p.cmd;
  c.mx = F[i++]; c.my = F[i++]; c.sprint = F[i++] !== 0; c.shoot = F[i++] !== 0; c.passPressed = F[i++] !== 0;
  c.tacklePressed = F[i++] !== 0; c.divePressed = F[i++] !== 0; c.diveDir = F[i++];
  let r = F[i++]; c.passTo = r < 0 ? null : ps[r];
  c.hasAim = F[i++] !== 0; c.aimX = F[i++]; c.aimY = F[i++]; c.err = F[i++];
  c.chip = F[i++] !== 0; c.through = F[i++] !== 0; c.giveGo = F[i++] !== 0;
  const a = p.ai;
  a.decT = F[i++]; a.act = F[i++] | 0; r = F[i++]; a.passTo = r < 0 ? null : ps[r];
  a.aimY = F[i++]; a.wantCharge = F[i++]; a.err = F[i++];
  a.dribX = F[i++]; a.dribY = F[i++]; a.dribSprint = F[i++] !== 0; a.supX = F[i++]; a.supY = F[i++]; a.supT = F[i++];
  a.slideCd = F[i++]; a.holdT = F[i++]; a.ix = F[i++]; a.iy = F[i++]; a.it = F[i++]; a.readShot = F[i++] | 0; a.readOff = F[i++];
  a.jkTick = F[i++] | 0; a.jkT = F[i++]; a.comT = F[i++]; a.comOn = F[i++];
  a.planT = F[i++];
  a.rush = F[i++] | 0; a.rushT = F[i++]; a.lobShot = F[i++] | 0; a.lobT = F[i++];
  return i;
}

// ---- a human record: the team itself (P1) or team.h2 (P2), the same field names ----------------
const H_N = 18;
function saveHuman(h, F, i) {
  F[i++] = h.selected; F[i++] = h.idleTicks;
  F[i++] = h.swf[0]; F[i++] = h.swf[1]; F[i++] = h.swTick; F[i++] = h.swOwn; F[i++] = h.swPassN;
  F[i++] = h.swLost ? 1 : 0; F[i++] = h.swPass ? 1 : 0; F[i++] = h.skHeld ? 1 : 0; F[i++] = h.skUsed ? 1 : 0;
  const g = h.giveGo;
  F[i++] = g.on ? 1 : 0; F[i++] = pref(g.from); F[i++] = pref(g.to); F[i++] = g.t; F[i++] = g.back ? 1 : 0;
  F[i++] = pref(h.recv);
  F[i++] = pref(h.lchase);                                    // auto-switch's loose-ball hand-over
  return i;
}
function restoreHuman(h, F, i, ps) {
  h.selected = F[i++] | 0; h.idleTicks = F[i++] | 0;
  h.swf[0] = F[i++]; h.swf[1] = F[i++]; h.swTick = F[i++] | 0; h.swOwn = F[i++] | 0; h.swPassN = F[i++] | 0;
  h.swLost = F[i++] !== 0; h.swPass = F[i++] !== 0; h.skHeld = F[i++] !== 0; h.skUsed = F[i++] !== 0;
  const g = h.giveGo;
  g.on = F[i++] !== 0;
  let r = F[i++]; g.from = r < 0 ? null : ps[r];
  r = F[i++]; g.to = r < 0 ? null : ps[r];
  g.t = F[i++]; g.back = F[i++] !== 0;
  r = F[i++]; h.recv = r < 0 ? null : ps[r];
  r = F[i++]; h.lchase = r < 0 ? null : ps[r];
  return i;
}

// ---- a team (its own fields; P1's human record is saveHuman(team)) -------------------------------
const T_N = 18 + H_N + H_N;
function saveTeam(t, F, i) {
  F[i++] = t.side; F[i++] = t.lock;
  const pc = t.perc;
  F[i++] = pc.x; F[i++] = pc.y; F[i++] = pc.z; F[i++] = pc.vx; F[i++] = pc.vy; F[i++] = pc.vz;
  F[i++] = t.percDelay; F[i++] = t.seenShot; F[i++] = pref(t.chaser); F[i++] = pref(t.cover); F[i++] = pref(t.marked);
  F[i++] = t.call; F[i++] = pref(t.lastTouch); F[i++] = pref(t.prevTouch);
  F[i++] = t.autoSwitch ? 1 : 0; F[i++] = t.mateDefend ? 1 : 0;
  i = saveHuman(t, F, i);
  return saveHuman(t.h2, F, i);
}
function restoreTeam(t, F, i, ps) {
  t.side = F[i++] | 0; t.lock = F[i++] | 0;
  const pc = t.perc;
  pc.x = F[i++]; pc.y = F[i++]; pc.z = F[i++]; pc.vx = F[i++]; pc.vy = F[i++]; pc.vz = F[i++];
  // (the team object is in dictionary mode, its getters: a double stored there is a new heap
  // number, so its two double fields are written only when they differ, -0 included)
  let v = F[i++];
  if (t.percDelay !== v || 1 / t.percDelay !== 1 / v) t.percDelay = v;
  t.seenShot = F[i++] | 0;
  let r = F[i++]; t.chaser = r < 0 ? null : ps[r];
  r = F[i++]; t.cover = r < 0 ? null : ps[r];
  r = F[i++]; t.marked = r < 0 ? null : ps[r];
  v = F[i++];
  if (t.call !== v || 1 / t.call !== 1 / v) t.call = v;
  r = F[i++]; t.lastTouch = r < 0 ? null : ps[r];
  r = F[i++]; t.prevTouch = r < 0 ? null : ps[r];
  t.autoSwitch = F[i++] !== 0; t.mateDefend = F[i++] !== 0;
  i = restoreHuman(t, F, i, ps);
  return restoreHuman(t.h2, F, i, ps);
}

// ---- the ball ----------------------------------------------------------------------------------------
const B_N = 18;
function saveBall(b, F, i) {
  F[i++] = b.x; F[i++] = b.y; F[i++] = b.z; F[i++] = b.px; F[i++] = b.py; F[i++] = b.pz;
  F[i++] = b.vx; F[i++] = b.vy; F[i++] = b.vz; F[i++] = b.spin;
  F[i++] = pref(b.owner); F[i++] = pref(b.lastTouch); F[i++] = b.shotId; F[i++] = b.inGoal; F[i++] = b.out ? 1 : 0;
  F[i++] = b.roll; F[i++] = b.chip ? 1 : 0;
  F[i++] = 0;                                                 // (spare)
  return i;
}
function restoreBall(b, F, i, ps) {
  b.x = F[i++]; b.y = F[i++]; b.z = F[i++]; b.px = F[i++]; b.py = F[i++]; b.pz = F[i++];
  b.vx = F[i++]; b.vy = F[i++]; b.vz = F[i++]; b.spin = F[i++];
  let r = F[i++]; b.owner = r < 0 ? null : ps[r];
  r = F[i++]; b.lastTouch = r < 0 ? null : ps[r];
  b.shotId = F[i++] | 0; b.inGoal = F[i++] | 0; b.out = F[i++] !== 0;
  b.roll = F[i++]; b.chip = F[i++] !== 0;
  i++;
  return i;
}

// typed and plain arrays of numbers
function saveArr(a, F, i) { for (let k = 0; k < a.length; k++) F[i++] = a[k]; return i; }
function restoreArr(a, F, i) { for (let k = 0; k < a.length; k++) a[k] = F[i++]; return i; }

// ---- the match's own fields ----------------------------------------------------------------------
const M_N = 40;
function saveMatch(m, F, i) {
  F[i++] = m.rng.s; F[i++] = m.tick; F[i++] = m.state; F[i++] = m.stateT; F[i++] = m.half; F[i++] = m.time; F[i++] = m.halfSeconds;
  F[i++] = m.score[0]; F[i++] = m.score[1]; F[i++] = m.shots[0]; F[i++] = m.shots[1]; F[i++] = m.saves[0]; F[i++] = m.saves[1];
  F[i++] = m.kickoffTeam; F[i++] = m.firstKick; F[i++] = pref(m.scorer); F[i++] = m.lastGoalTeam;
  const r = m.restart;
  F[i++] = r.x; F[i++] = r.y; F[i++] = r.team; F[i++] = r.keeper ? 1 : 0; F[i++] = r.kind;
  F[i++] = pref(m.passTarget); F[i++] = m.passT; F[i++] = m.skip ? 1 : 0; F[i++] = m.passSeq;
  F[i++] = pref(m.passFrom); F[i++] = pref(m.shotBy);
  F[i++] = m.ctrlTicks[0]; F[i++] = m.ctrlTicks[1]; F[i++] = m.playTicks;
  F[i++] = m.pensDue ? 1 : 0; F[i++] = m.pensDone ? 1 : 0; F[i++] = m.pensScore[0]; F[i++] = m.pensScore[1];
  F[i++] = m.grip; F[i++] = m.speed; F[i++] = m.windX; F[i++] = m.windY;
  F[i++] = m.golden ? 1 : 0;                                  // (quick matches: was the spare)
  return i;
}
function restoreMatch(m, F, i, ps) {
  m.rng.s = F[i++]; m.tick = F[i++] | 0; m.state = F[i++] | 0; m.stateT = F[i++]; m.half = F[i++] | 0; m.time = F[i++]; m.halfSeconds = F[i++];
  m.score[0] = F[i++] | 0; m.score[1] = F[i++] | 0; m.shots[0] = F[i++] | 0; m.shots[1] = F[i++] | 0; m.saves[0] = F[i++] | 0; m.saves[1] = F[i++] | 0;
  m.kickoffTeam = F[i++] | 0; m.firstKick = F[i++] | 0;
  let r = F[i++]; m.scorer = r < 0 ? null : ps[r];
  m.lastGoalTeam = F[i++] | 0;
  const rs = m.restart;
  rs.x = F[i++]; rs.y = F[i++]; rs.team = F[i++] | 0; rs.keeper = F[i++] !== 0; rs.kind = F[i++] | 0;
  r = F[i++]; m.passTarget = r < 0 ? null : ps[r];
  m.passT = F[i++]; m.skip = F[i++] !== 0; m.passSeq = F[i++] | 0;
  r = F[i++]; m.passFrom = r < 0 ? null : ps[r];
  r = F[i++]; m.shotBy = r < 0 ? null : ps[r];
  m.ctrlTicks[0] = F[i++]; m.ctrlTicks[1] = F[i++]; m.playTicks = F[i++] | 0;
  m.pensDue = F[i++] !== 0; m.pensDone = F[i++] !== 0; m.pensScore[0] = F[i++] | 0; m.pensScore[1] = F[i++] | 0;
  m.grip = F[i++]; m.speed = F[i++]; m.windX = F[i++]; m.windY = F[i++];
  m.golden = F[i++] !== 0;
  return i;
}

// ---- the goal log ------------------------------------------------------------------------------------
function saveGlog(g, F, i) {
  F[i++] = g.n;
  i = saveArr(g.team, F, i); i = saveArr(g.scorer, F, i); i = saveArr(g.assist, F, i);
  i = saveArr(g.min, F, i); i = saveArr(g.og, F, i); return saveArr(g.chip, F, i);
}
function restoreGlog(g, F, i) {
  g.n = F[i++] | 0;
  i = restoreArr(g.team, F, i); i = restoreArr(g.scorer, F, i); i = restoreArr(g.assist, F, i);
  i = restoreArr(g.min, F, i); i = restoreArr(g.og, F, i); return restoreArr(g.chip, F, i);
}

// ---- celebrations (m.cele) ---------------------------------------------------------------------------
function saveCele(c, F, i) {
  F[i++] = pref(c.who); F[i++] = c.kind; F[i++] = c.cx; F[i++] = c.cy; F[i++] = c.ix; F[i++] = c.iy;
  return saveArr(c.slot, F, i);
}
function restoreCele(c, F, i, ps) {
  const r = F[i++]; c.who = r < 0 ? null : ps[r];
  c.kind = F[i++] | 0; c.cx = F[i++]; c.cy = F[i++]; c.ix = F[i++]; c.iy = F[i++];
  return restoreArr(c.slot, F, i);
}

// ---- the shoot-out / penalty record (m.pk) -------------------------------------------------------------
// slots: [team 0 ctrl, team 0 h2.ctrl, team 1 ctrl, team 1 h2.ctrl]; humans: [team 0, its h2, team 1, its h2]
function indexOf4(a, x) {
  if (x === null) return -1;
  for (let k = 0; k < 4; k++) if (a[k] === x) return k;
  return -2;                                                  // (not in the match: an error, see save)
}
function savePk(pk, F, i, slots, humans) {
  F[i++] = pk.phase; F[i++] = pk.t; F[i++] = pk.first; F[i++] = pk.n; F[i++] = pk.kt;
  F[i++] = pref(pk.taker); F[i++] = pref(pk.keeper); F[i++] = pk.humanT ? 1 : 0; F[i++] = pk.humanK ? 1 : 0;
  F[i++] = indexOf4(slots, pk.slotT); F[i++] = indexOf4(slots, pk.slotK); F[i++] = pk.whoT; F[i++] = pk.whoK;
  F[i++] = pk.aimY; F[i++] = pk.charge; F[i++] = pk.dived ? 1 : 0; F[i++] = pk.started ? 1 : 0;
  F[i++] = pk.scored ? 1 : 0; F[i++] = pk.saved ? 1 : 0; F[i++] = pk.winner;
  F[i++] = pk.taken[0]; F[i++] = pk.taken[1]; F[i++] = pk.snap ? 1 : 0;
  F[i++] = pk.cpuAim; F[i++] = pk.cpuCharge; F[i++] = pk.cpuAt; F[i++] = pk.gkDir; F[i++] = pk.gkAt;
  F[i++] = pk.end; F[i++] = pk.flight ? 1 : 0; F[i++] = indexOf4(humans, pk.duty); F[i++] = pk.shot;
  i = saveArr(pk.hist, F, i); i = saveArr(pk.stats, F, i); i = saveArr(pk.pstat, F, i);
  return saveArr(pk.side, F, i);
}
function restorePk(pk, F, i, ps, slots, humans) {
  pk.phase = F[i++] | 0; pk.t = F[i++]; pk.first = F[i++] | 0; pk.n = F[i++] | 0; pk.kt = F[i++] | 0;
  let r = F[i++]; pk.taker = r < 0 ? null : ps[r];
  r = F[i++]; pk.keeper = r < 0 ? null : ps[r];
  pk.humanT = F[i++] !== 0; pk.humanK = F[i++] !== 0;
  r = F[i++]; pk.slotT = r < 0 ? null : slots[r];
  r = F[i++]; pk.slotK = r < 0 ? null : slots[r];
  pk.whoT = F[i++] | 0; pk.whoK = F[i++] | 0;
  pk.aimY = F[i++]; pk.charge = F[i++]; pk.dived = F[i++] !== 0; pk.started = F[i++] !== 0;
  pk.scored = F[i++] !== 0; pk.saved = F[i++] !== 0; pk.winner = F[i++] | 0;
  pk.taken[0] = F[i++] | 0; pk.taken[1] = F[i++] | 0; pk.snap = F[i++] !== 0;
  pk.cpuAim = F[i++]; pk.cpuCharge = F[i++]; pk.cpuAt = F[i++]; pk.gkDir = F[i++] | 0; pk.gkAt = F[i++];
  pk.end = F[i++] | 0; pk.flight = F[i++] !== 0;
  r = F[i++]; pk.duty = r < 0 ? null : humans[r];
  pk.shot = F[i++] | 0;
  i = restoreArr(pk.hist, F, i); i = restoreArr(pk.stats, F, i); i = restoreArr(pk.pstat, F, i);
  return restoreArr(pk.side, F, i);
}

// ---- tactics (m.tactics) and substitutions (m.bench) ---------------------------------------------------
function saveTactics(tac, F, i) {
  i = saveArr(tac.cur, F, i); i = saveArr(tac.cpu, F, i); i = saveArr(tac.changes, F, i);
  i = saveArr(tac.rolled, F, i); return saveArr(tac.note, F, i);
}
function restoreTactics(m, tac, F, i) {
  i = restoreArr(tac.cur, F, i); i = restoreArr(tac.cpu, F, i); i = restoreArr(tac.changes, F, i);
  i = restoreArr(tac.rolled, F, i); i = restoreArr(tac.note, F, i);
  m.teams[0].skill = tac.sets[0][tac.cur[0]]; m.teams[1].skill = tac.sets[1][tac.cur[1]];
  return i;
}
function saveBench(b, F, i) {
  i = saveArr(b.occ, F, i); i = saveArr(b.at, F, i); i = saveArr(b.st, F, i); i = saveArr(b.on, F, i); i = saveArr(b.off, F, i);
  i = saveArr(b.made, F, i); i = saveArr(b.cpu, F, i); i = saveArr(b.keep, F, i);
  i = saveArr(b.qn, F, i); i = saveArr(b.qgi, F, i); i = saveArr(b.qin, F, i);
  F[i++] = b.ln;
  i = saveArr(b.lt, F, i); i = saveArr(b.lgi, F, i); i = saveArr(b.lout, F, i); i = saveArr(b.lin, F, i);
  i = saveArr(b.lgoal, F, i); i = saveArr(b.lmin, F, i); i = saveArr(b.ltick, F, i);
  i = saveArr(b.pst, F, i); i = saveArr(b.base, F, i); return saveArr(b.note, F, i);
}
function restoreBench(m, b, F, i, pname0) {
  i = restoreArr(b.occ, F, i); i = restoreArr(b.at, F, i); i = restoreArr(b.st, F, i); i = restoreArr(b.on, F, i); i = restoreArr(b.off, F, i);
  i = restoreArr(b.made, F, i); i = restoreArr(b.cpu, F, i); i = restoreArr(b.keep, F, i);
  i = restoreArr(b.qn, F, i); i = restoreArr(b.qgi, F, i); i = restoreArr(b.qin, F, i);
  b.ln = F[i++] | 0;
  i = restoreArr(b.lt, F, i); i = restoreArr(b.lgi, F, i); i = restoreArr(b.lout, F, i); i = restoreArr(b.lin, F, i);
  i = restoreArr(b.lgoal, F, i); i = restoreArr(b.lmin, F, i); i = restoreArr(b.ltick, F, i);
  i = restoreArr(b.pst, F, i); i = restoreArr(b.base, F, i); i = restoreArr(b.note, F, i);
  // the names follow who is in each slot (applySub writes the newcomer's; nobody comes back)
  const pn = m.pname;
  if (pn !== null && b.name !== null && pname0 !== null) {
    for (let gi = 0; gi < 10; gi++) { const pi = b.occ[gi]; pn[gi] = pi >= 10 ? b.name[pi] : pname0[gi]; }
  }
  return i;
}
// The free kick (src/sim/freekick.js): phase, taker, last, each player's spot.
function saveFk(fk, F, i) {
  F[i++] = fk.phase; F[i++] = pref(fk.taker); F[i++] = pref(fk.last);
  const tx = fk.tx, ty = fk.ty;     // (own loops: one more array kind through saveArr / restoreArr made every save 4x and restore 7x slower)
  for (let k = 0; k < 10; k++) { F[i++] = tx[k]; F[i++] = ty[k]; }
  return i;
}
function restoreFk(fk, F, i, ps) {
  fk.phase = F[i++] | 0; let r = F[i++]; fk.taker = r < 0 ? null : ps[r]; r = F[i++]; fk.last = r < 0 ? null : ps[r];
  const tx = fk.tx, ty = fk.ty;
  for (let k = 0; k < 10; k++) { tx[k] = F[i++]; ty[k] = F[i++]; }
  return i;
}

function benchSize(b) {
  return b.occ.length + b.at.length + b.st.length + b.on.length + b.off.length + b.made.length + b.cpu.length + b.keep.length +
    b.qn.length + b.qgi.length + b.qin.length + 1 + b.lt.length + b.lgi.length + b.lout.length + b.lin.length +
    b.lgoal.length + b.lmin.length + b.ltick.length + b.pst.length + b.base.length + b.note.length;
}

// The layout's shape: which optional parts the match has (a restore needs the same).
function shapeOf(m) {
  return (m.pk !== null ? 1 : 0) | (m.fouls !== null ? 2 : 0) | (m.tactics !== null ? 4 : 0) | (m.bench !== null ? 8 : 0) |
    (m.teams[0].h2.ctrl !== null ? 16 : 0) | (m.fk !== null ? 32 : 0);
}

export function createStateCodec(m0) {
  const shape = shapeOf(m0);
  const g = m0.glog;
  let size = 2 + M_N + B_N + 2 * T_N + 10 * P_N + m0.pstat.length + 1 + g.team.length * 6 + 6 + m0.cele.slot.length;
  if (m0.fouls !== null) size += m0.fouls.length;
  if (m0.fk !== null) size += 3 + m0.fk.tx.length + m0.fk.ty.length;
  if (m0.pk !== null) size += 32 + m0.pk.hist.length + m0.pk.stats.length + m0.pk.pstat.length + m0.pk.side.length;
  if (m0.tactics !== null) { const t = m0.tactics; size += t.cur.length + t.cpu.length + t.changes.length + t.rolled.length + t.note.length + 1; }
  if (m0.bench !== null) size += benchSize(m0.bench);
  if (m0.pstat.length !== 10 * PSTAT_N) throw new Error('state codec: unexpected pstat length');
  // the starters' names as built (m.pname with a bench is the match's own copy, written by subs)
  const pname0 = m0.bench !== null && m0.pname !== null ? m0.pname.slice() : null;
  // the hash views: made once per buffer it is asked about (two kept: the ring and a scratch)
  let hashBuf = null, hashI = null, hashBuf2 = null, hashI2 = null;

  const c = {
    size, shape,
    save(m, F, o) {
      if (shapeOf(m) !== shape) throw new Error('state codec: another match shape');
      const ps = m.players, t0 = m.teams[0], t1 = m.teams[1];
      let i = o;
      F[i++] = size; F[i++] = shape;
      i = saveMatch(m, F, i);
      i = saveBall(m.ball, F, i);
      i = saveTeam(t0, F, i); i = saveTeam(t1, F, i);
      for (let k = 0; k < 10; k++) i = savePlayer(ps[k], F, i);
      i = saveArr(m.pstat, F, i);
      i = saveGlog(m.glog, F, i);
      i = saveCele(m.cele, F, i);
      if (m.fouls !== null) i = saveArr(m.fouls, F, i);
      if (m.fk !== null) i = saveFk(m.fk, F, i);
      if (m.pk !== null) {
        SL[0] = t0.ctrl; SL[1] = t0.h2.ctrl; SL[2] = t1.ctrl; SL[3] = t1.h2.ctrl;
        HU[0] = t0; HU[1] = t0.h2; HU[2] = t1; HU[3] = t1.h2;
        i = savePk(m.pk, F, i, SL, HU);
      }
      if (m.tactics !== null) { i = saveTactics(m.tactics, F, i); F[i++] = 0; }
      if (m.bench !== null) i = saveBench(m.bench, F, i);
      if (i - o !== size) throw new Error(`state codec: wrote ${i - o} of ${size}`);
      return i;
    },
    restore(m, F, o) {
      if (shapeOf(m) !== shape || F[o] !== size || F[o + 1] !== shape) throw new Error('state codec: another match shape');
      const ps = m.players, t0 = m.teams[0], t1 = m.teams[1];
      let i = o + 2;
      i = restoreMatch(m, F, i, ps);
      i = restoreBall(m.ball, F, i, ps);
      i = restoreTeam(t0, F, i, ps); i = restoreTeam(t1, F, i, ps);
      for (let k = 0; k < 10; k++) i = restorePlayer(ps[k], F, i, ps);
      i = restoreArr(m.pstat, F, i);
      i = restoreGlog(m.glog, F, i);
      i = restoreCele(m.cele, F, i, ps);
      if (m.fouls !== null) i = restoreArr(m.fouls, F, i);
      if (m.fk !== null) i = restoreFk(m.fk, F, i, ps);
      if (m.pk !== null) {
        SL[0] = t0.ctrl; SL[1] = t0.h2.ctrl; SL[2] = t1.ctrl; SL[3] = t1.h2.ctrl;
        HU[0] = t0; HU[1] = t0.h2; HU[2] = t1; HU[3] = t1.h2;
        i = restorePk(m.pk, F, i, ps, SL, HU);
      }
      if (m.tactics !== null) { i = restoreTactics(m, m.tactics, F, i); i++; }
      if (m.bench !== null) i = restoreBench(m, m.bench, F, i, pname0);
      SL[0] = SL[1] = SL[2] = SL[3] = null; HU[0] = HU[1] = HU[2] = HU[3] = null;
      return i;
    },
    // the hash of a state saved at F[o] (F: a buffer of whole states, made once)
    hash(F, o) {
      if (hashBuf2 === F) return hashOf(hashI2, o * 2, size * 2);
      if (hashBuf !== F) { hashBuf2 = hashBuf; hashI2 = hashI; hashBuf = F; hashI = new Int32Array(F.buffer, F.byteOffset, F.length * 2); }
      return hashOf(hashI, o * 2, size * 2);
    },
  };
  const SL = [null, null, null, null], HU = [null, null, null, null];
  return c;
}

function hashOf(I, o2, n2) {
  let h = 2166136261;
  for (let i = o2, e = o2 + n2; i < e; i++) {
    let w = I[i];
    h ^= w & 255; h = Math.imul(h, 16777619); w >>>= 8;
    h ^= w & 255; h = Math.imul(h, 16777619); w >>>= 8;
    h ^= w & 255; h = Math.imul(h, 16777619); w >>>= 8;
    h ^= w & 255; h = Math.imul(h, 16777619);
  }
  return h >>> 0;
}
