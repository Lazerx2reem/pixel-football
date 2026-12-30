// Career mode: the player model and its mapping onto the match engine.
// Pure and deterministic; randomness only through a passed `rng` (src/sim/rng.js Rng).
//
// API (stable):
//   POS = { GK: 0, DF: 1, FW: 2 }; SLOT_POS = [0, 1, 1, 2, 2]
//   overall(p) -> int                     by p.pos (GK 0.85 gk + 0.15 pas; DF/FW per spec 5.2)
//   overallExact(p) -> number             the same, unrounded
//   WEIGHTS: [3] per position (0 GK, 1 DF, 2 FW) { pac, sho, pas, def, gk } weights of overall()
//   slotOverall(p, slot) -> int           the formula of slot 0 GK, 1-2 DF, 3-4 FW
//   fitFactor(p, isPro) -> number         0.75 + 0.25 fit / 100 (1 for the pro)
//   effOverall(p, slot, isPro) -> number  slotOverall on effective (fitness-scaled) attributes, unrounded
//   valueOf(p) -> int $K                  from overall, age, pot
//   makePlayer(rng, { id, pos, age, ovr, pot?, look?, club }) -> player (overall within +-1 of ovr)
//   makePro({ id, first, name, pos, look, club }) -> the 17-year-old pro (pot 90)
//   teamSetup(players5, tactic, isProArr?) -> { profile, mods: [5 x { spd, aim, pow, pas, tak }] }
//   slotMods(p, keeper, isPro?) -> one player's mods (teamSetup's, in goal or outfield; a bench player's)
//   humanProfile(profile) -> profile      (the human side's AI team-mates)
//   difficultyProfile(profile, diff) -> profile   (CPU opponent in a played match; 0 easy, 1 normal, 2 hard)
//   TACTICS = ['DEFENSIVE', 'BALANCED', 'ATTACKING'], TACTICS_ENABLED
//   tacticOf(tactic) -> 0..2                  a stored tactic as teamSetup reads it (1 when missing)
//   tacticProfiles(profile) -> [d, b, a]      in-match tactics for a non-club side (AI[...] profiles)
//   PAR: [3] mean raw rating for slot types GK, DF, FW (measured by tools/career_calibrate.mjs)
//   rawRating(row, slot, gf, ga) -> number   spec 5.4 `raw` (before the PAR shift)
//   matchRating(row, slot, gf, ga) -> int tenths 30..100 (row = the 9 PSTAT values of that player)
//   MAP, DIFF: the calibrated engine mapping (read-only for callers; career_calibrate may override)
//
// Engine mapping (teamSetup), calibrated so every band of tools/career_calibrate.mjs passes:
//   keeper (slot 0) effective gk -> team `reaction` (0.50 at 50 .. 0.10 at 90), keeperSkill/Dive/Read,
//     and the keeper's own pace multiplier; outfield-four mean PAS -> `decide`; mean DEF -> `slide`;
//     mean overall -> `support`; per player: PAC -> spd, SHO -> aim (shot error) and pow, PAS -> pas,
//     DEF -> tak. shootThr 0.55 / shootRange 125 fixed. Tactic: aggression 0.05 / 0.45 / 0.65 with
//     slide +0.08 / 0 / -0.055 and push/drop shape changes. Effective attribute = attribute x fitFactor.
//   The pro develops naturally (flow.js calls develop() for him with pot 90); skill points come on top.
//   develop(p, rng, ageNow, scale?) -> overall change (one season end; does not age the player;
//     scale multiplies a young player's growth, default 1)
//   retires(p, rng) -> boolean (34+, certain at 37)
//   proXp(ratingTenths, result /* 1 win, 0 draw, -1 loss */, share) -> int
//   XP_PER_POINT = 30
//   proWage(p, stars?) -> int $K per week, from overall and the club's stars (1..5; default 2)
//   ATTR_MAX = 99, ATTR_MIN = 1

import { PROFILE_KEYS } from '../config.js';
import { FIRST_NAMES, SURNAMES, LOOKS } from './data.js';
import { pow as dpow } from '../sim/dmath.js';   // never Math.pow etc. (7.3): the same values in every browser

export const POS = { GK: 0, DF: 1, FW: 2 };
export const SLOT_POS = [0, 1, 1, 2, 2];
export const ATTR_MIN = 1;
export const ATTR_MAX = 99;
export const XP_PER_POINT = 30;

const clampi = (v, a, b) => (v < a ? a : v > b ? b : v);
const lerp = (a, b, t) => a + (b - a) * t;

// ---- Overall ------------------------------------------------------------------------------
export const WEIGHTS = [
  { pac: 0, sho: 0, pas: 0.15, def: 0, gk: 0.85 },
  { pac: 0.25, sho: 0.10, pas: 0.25, def: 0.40, gk: 0 },
  { pac: 0.30, sho: 0.40, pas: 0.20, def: 0.10, gk: 0 },
];
const W0 = WEIGHTS[0], W1 = WEIGHTS[1], W2 = WEIGHTS[2];
// (same term order as the original formulas, so results are bit-identical)
function ovrRaw(pac, sho, pas, def, gk, pos) {
  if (pos === 0) return W0.gk * gk + W0.pas * pas;
  if (pos === 1) return W1.def * def + W1.pac * pac + W1.pas * pas + W1.sho * sho;
  return W2.sho * sho + W2.pac * pac + W2.pas * pas + W2.def * def;
}
export function overall(p) { return Math.round(ovrRaw(p.pac, p.sho, p.pas, p.def, p.gk, p.pos)); }
export function overallExact(p) { return ovrRaw(p.pac, p.sho, p.pas, p.def, p.gk, p.pos); }
export function slotOverall(p, slot) {
  return Math.round(ovrRaw(p.pac, p.sho, p.pas, p.def, p.gk, SLOT_POS[slot]));
}
export function fitFactor(p, isPro) { return isPro ? 1 : 0.75 + 0.25 * p.fit / 100; }
export function effOverall(p, slot, isPro) {
  return ovrRaw(p.pac, p.sho, p.pas, p.def, p.gk, SLOT_POS[slot]) * fitFactor(p, isPro);
}

// ---- Value --------------------------------------------------------------------------------
// ~40 at 50, 100 at 60, 260 at 70, 670 at 80, 1700 at 90 (x2.55 per 10 points); age factor
// 1 at 22-27, down to 0.35 at 34+; young players are valued partly on potential.
const AGE_OLD = [1, 0.9, 0.8, 0.7, 0.6, 0.5, 0.42, 0.35];   // 27..34
export function valueOf(p) {
  const o = overall(p);
  let eff = o, af = 1;
  if (p.age < 23) {
    const k = clampi((23 - p.age) * 0.06, 0, 0.36);
    eff = o + Math.max(0, p.pot - o) * k;
    af = clampi(0.8 + 0.04 * (p.age - 17), 0.8, 1);
  } else if (p.age > 27) {
    af = AGE_OLD[clampi(p.age - 27, 0, 7)];
  }
  const v = 40 * dpow(2.55, (eff - 50) / 10) * af;
  return Math.max(5, Math.round(v));
}

// ---- Creation -----------------------------------------------------------------------------
const W = [
  null,
  { pac: 0.25, sho: 0.10, pas: 0.25, def: 0.40 },
  { pac: 0.30, sho: 0.40, pas: 0.20, def: 0.10 },
];
// typical offsets from the target overall per position: [pac, sho, pas, def]
const OFF = [null, [0, -14, -2, 4], [1, 3, -2, -20]];

function ri(rng, a, b) { return a + Math.floor(rng.next() * (b - a + 1)); }

function fitOutfield(p, ovr) {
  // shift all four attributes until the overall lands on ovr (weights sum to 1)
  for (let it = 0; it < 12; it++) {
    const d = ovr - ovrRaw(p.pac, p.sho, p.pas, p.def, p.gk, p.pos);
    if (Math.abs(d) < 0.5) break;
    const s = Math.round(d) || (d > 0 ? 1 : -1);
    p.pac = clampi(p.pac + s, ATTR_MIN, ATTR_MAX); p.sho = clampi(p.sho + s, ATTR_MIN, ATTR_MAX);
    p.pas = clampi(p.pas + s, ATTR_MIN, ATTR_MAX); p.def = clampi(p.def + s, ATTR_MIN, ATTR_MAX);
  }
}

export function makePlayer(rng, o) {
  const pos = o.pos, age = o.age, ovr = clampi(Math.round(o.ovr), 20, 95);
  const first = FIRST_NAMES[Math.floor(rng.next() * FIRST_NAMES.length)];
  const name = SURNAMES[Math.floor(rng.next() * SURNAMES.length)];
  const look = o.look !== undefined ? o.look : Math.floor(rng.next() * LOOKS.length);
  let pac, sho, pas, def, gk;
  if (pos === 0) {
    pas = clampi(ovr - 12 + ri(rng, -6, 6), 25, 90);
    pac = clampi(ovr - 25 + ri(rng, -6, 6), 20, 80);
    sho = clampi(ovr - 35 + ri(rng, -6, 6), 15, 70);
    def = clampi(ovr - 28 + ri(rng, -6, 6), 15, 75);
    gk = clampi(Math.round((ovr - 0.15 * pas) / 0.85), ATTR_MIN, ATTR_MAX);
  } else {
    const off = OFF[pos];
    pac = clampi(ovr + off[0] + ri(rng, -6, 6), ATTR_MIN, ATTR_MAX);
    sho = clampi(ovr + off[1] + ri(rng, -6, 6), ATTR_MIN, ATTR_MAX);
    pas = clampi(ovr + off[2] + ri(rng, -5, 5), ATTR_MIN, ATTR_MAX);
    def = clampi(ovr + off[3] + ri(rng, -6, 6), ATTR_MIN, ATTR_MAX);
    gk = ri(rng, 10, 25);
  }
  let pot = o.pot;
  if (pot === undefined || pot === null) {
    const room = age <= 20 ? ri(rng, 6, 20) : age <= 23 ? ri(rng, 2, 10) : ri(rng, 0, 2);
    pot = ovr + room;
  }
  const p = {
    id: o.id, first, name, age, pos, pac, sho, pas, def, gk, pot: 0, look, fit: 100,
    club: o.club,
    s: { apps: 0, goals: 0, assists: 0, rat: 0, cs: 0, saves: 0 },
    c: { apps: 0, goals: 0, assists: 0, rat: 0 },
    val: 0,
  };
  if (pos !== 0) fitOutfield(p, ovr);
  else {
    for (let it = 0; it < 4 && Math.abs(ovrRaw(p.pac, p.sho, p.pas, p.def, p.gk, 0) - ovr) >= 0.5; it++) {
      p.gk = clampi(p.gk + (ovr > ovrRaw(p.pac, p.sho, p.pas, p.def, p.gk, 0) ? 1 : -1), ATTR_MIN, ATTR_MAX);
    }
  }
  p.pot = clampi(Math.max(Math.round(pot), overall(p)), ATTR_MIN, ATTR_MAX);
  p.val = valueOf(p);
  return p;
}

export function makePro(o) {
  const fw = o.pos === 2;
  const p = {
    id: o.id, first: o.first, name: o.name, age: 17, pos: fw ? 2 : 1,
    pac: fw ? 62 : 60, sho: fw ? 60 : 42, pas: fw ? 55 : 56, def: fw ? 40 : 60, gk: 15,
    pot: 90, look: o.look, fit: 100, club: o.club,
    s: { apps: 0, goals: 0, assists: 0, rat: 0, cs: 0, saves: 0 },
    c: { apps: 0, goals: 0, assists: 0, rat: 0 },
    val: 0,
  };
  p.val = valueOf(p);
  return p;
}

// ---- Engine mapping -----------------------------------------------------------------------
// All of this is calibrated by tools/career_calibrate.mjs against spec 5.3.
export const TACTICS = ['DEFENSIVE', 'BALANCED', 'ATTACKING'];
export const TACTICS_ENABLED = true;

export const MAP = {
  // Team values, linear in an outfield-four mean of effective attributes, written as the
  // value at 50 and at 90: [v50, v90] (clamped to the range given in teamSetup).
  decide: [0.40, 0.12],          // from mean PAS (decision interval: passing quality)
  slide: [0.15, 0.31],           // from mean DEF (pressing: slide-tackle rate)
  support: [0.6, 1.0],           // from mean overall
  aimErr: 0.08, passErr: 0.07, speed: 0.96, shootThr: 0.55, shootRange: 125, pressDist: 1.0,
  // tactic 0 defensive / 1 balanced / 2 attacking
  aggression: [0.05, 0.45, 0.65], push: [0.08, 0.11, 0.14], drop: [0.10, 0.07, 0.04],
  tSlide: [0.08, 0, -0.055], tPress: [1, 1, 1],
  // keeper, from slot 0's effective gk: [v50, v90]
  reaction: [0.50, 0.10], keeperSkill: [0.45, 0.85], keeperDive: [0.8, 1.0], keeperRead: [0.55, 1.0],
  // per-player multipliers: 1 + k * (attribute - 70) / 15
  spd: 0.025, aim: -0.7, pow: 0.15, pas: -0.3, tak: 0.2,
  gkSpd: 0.08,                   // the keeper's pace multiplier comes from his gk
};

const tOf = (o) => (o - 50) / 40;
const L = (pair, x) => lerp(pair[0], pair[1], tOf(x));
function attrMod(x, k, lo, hi) { return clampi(1 + k * (x - 70) / 15, lo, hi); }

export function teamSetup(players5, tactic, isProArr) {
  const M = MAP;
  const tc = clampi(tactic === undefined ? 1 : tactic | 0, 0, 2);
  let sO = 0, sPas = 0, sDef = 0;
  const mods = [];
  for (let i = 0; i < 5; i++) {
    const p = players5[i], pro = !!(isProArr && isProArr[i]), f = fitFactor(p, pro);
    if (i > 0) { sO += effOverall(p, i, pro); sPas += p.pas * f; sDef += p.def * f; }
    mods.push(slotMods(p, i === 0, pro));
  }
  const k0 = players5[0];
  const G = k0.gk * fitFactor(k0, !!(isProArr && isProArr[0]));
  const profile = {
    reaction: clampi(L(M.reaction, G), 0.08, 0.5),
    decide: clampi(L(M.decide, sPas / 4), 0.06, 0.6),
    aimErr: M.aimErr,
    passErr: M.passErr,
    shootThr: M.shootThr,
    shootRange: M.shootRange,
    aggression: M.aggression[tc],
    pressDist: M.pressDist * M.tPress[tc],
    slide: clampi(L(M.slide, sDef / 4) + M.tSlide[tc], 0, 1.2),
    speed: M.speed,
    support: clampi(L(M.support, sO / 4), 0.3, 1.2),
    keeperSkill: clampi(L(M.keeperSkill, G), 0.2, 0.98),
    keeperDive: clampi(L(M.keeperDive, G), 0.6, 1.1),
    keeperRead: clampi(L(M.keeperRead, G), 0.3, 1),
    push: M.push[tc],
    drop: M.drop[tc],
  };
  return { profile: orderProfile(profile), mods };
}

function orderProfile(src) {
  const o = {};
  for (let i = 0; i < PROFILE_KEYS.length; i++) o[PROFILE_KEYS[i]] = src[PROFILE_KEYS[i]];
  return o;
}

// One player's engine multipliers (teamSetup's mods) as he plays in goal (keeper: pace from his gk)
// or outfield; a bench player's for the slot he would come on in (createMatch `bench`).
export function slotMods(p, keeper, isPro) {
  const M = MAP, f = fitFactor(p, !!isPro);
  return {
    spd: keeper ? attrMod(p.gk * f, M.gkSpd, 0.7, 1.3) : attrMod(p.pac * f, M.spd, 0.7, 1.3),
    aim: attrMod(p.sho * f, M.aim, 0.2, 2.5),
    pow: attrMod(p.sho * f, M.pow, 0.7, 1.3),
    pas: attrMod(p.pas * f, M.pas, 0.2, 2.5),
    tak: attrMod(p.def * f, M.tak, 0.2, 2.5),
  };
}

// A stored tactic as teamSetup reads it: 0..2, BALANCED (1) when missing.
export function tacticOf(tactic) { return clampi(tactic === undefined ? 1 : tactic | 0, 0, 2); }

// In-match tactics (docs/specs/phase6-6a-fatigue-tactics.md) for a side whose profile is not a
// club's (1 PLAYER / co-op without clubs: the AI[...] difficulty profiles, played as BALANCED):
// [DEFENSIVE, BALANCED, ATTACKING], fresh objects in PROFILE_KEYS order (base is never written).
// BALANCED is a copy of base; the other two move aggression, pressDist, slide, push and drop by
// the steps career's tactics take from BALANCED (MAP.aggression, tPress, tSlide, push, drop), with
// teamSetup's clamps. (Club sides build theirs with teamSetup(players5, t) for t = 0, 1, 2.)
export function tacticProfiles(base) {
  const M = MAP, out = [];
  for (let t = 0; t < 3; t++) {
    const o = orderProfile(base);
    if (t !== 1) {
      o.aggression = clampi(o.aggression + (M.aggression[t] - M.aggression[1]), 0, 1);
      o.pressDist = o.pressDist * (M.tPress[t] / M.tPress[1]);
      o.slide = clampi(o.slide + (M.tSlide[t] - M.tSlide[1]), 0, 1.2);
      o.push = o.push + (M.push[t] - M.push[1]);
      o.drop = o.drop + (M.drop[t] - M.drop[1]);
    }
    out.push(o);
  }
  return out;
}

export function humanProfile(profile) {
  const o = orderProfile(profile);
  o.aggression = 0; o.slide = 0; o.pressDist = 1;
  return o;
}

// diff 0 easy, 1 normal, 2 hard: the CPU side of a played match. (hard speed 1.03 -> 1.055 with the
// keeper rush, docs/specs/keeper-rush-chips.md: keepers stopping breakaways made hard easier to beat)
export const DIFF = [
  { reaction: 0.14, decide: 0.10, aimErr: 1.5, passErr: 1.4, speed: 0.93, keeper: -0.15 },
  { reaction: 0, decide: 0, aimErr: 1, passErr: 1, speed: 1, keeper: 0 },
  { reaction: -0.06, decide: -0.06, aimErr: 0.75, passErr: 0.8, speed: 1.055, keeper: 0.06 },
];
export function difficultyProfile(profile, diff) {
  const o = orderProfile(profile), d = DIFF[clampi(diff | 0, 0, 2)];
  o.reaction = clampi(o.reaction + d.reaction, 0.05, 0.6);
  o.decide = clampi(o.decide + d.decide, 0.05, 0.6);
  o.aimErr *= d.aimErr; o.passErr *= d.passErr; o.speed *= d.speed;
  o.keeperSkill = clampi(o.keeperSkill + d.keeper, 0.2, 0.98);
  return o;
}

// ---- Ratings ------------------------------------------------------------------------------
// Mean raw rating per slot type (GK, DF, FW) over CPU matches at 70 (career_calibrate).
// Re-measured with the team AI of docs/specs/prio-2-team-ai.md (was [61.1, 62.5, 70.3]): the
// defenders now step up and pick up runners, the forwards get marked (and PAS sets the pass pace).
export const PAR = [61.5, 64.8, 67.8];

// The unshifted rating (spec 5.4 `raw`); matchRating = clamp(round(65 + raw - PAR), 30, 100).
export function rawRating(row, slot, gf, ga) {
  let raw = 60 + 10 * row[0] + 6 * row[1] + 0.1 * row[4] - 0.5 * (row[3] - row[4]) + 0.4 * row[5]
    + 1 * row[6] + 4 * row[7] - 0.4 * row[8];
  raw += gf > ga ? 4 : gf < ga ? -4 : 0;
  if (slot <= 2) raw += ga === 0 ? 8 : -3 * Math.max(0, ga - 1);
  return raw;
}
export function matchRating(row, slot, gf, ga) {
  return clampi(Math.round(65 + rawRating(row, slot, gf, ga) - PAR[SLOT_POS[slot]]), 30, 100);
}

// ---- Development, retirement ---------------------------------------------------------------
const KEYS = ['pac', 'sho', 'pas', 'def'];

function addPoints(p, n, rng) {
  // spread n (+/-) single points over the attributes, weighted by the position formula
  const w = p.pos === 0 ? null : W[p.pos];
  const step = n > 0 ? 1 : -1;
  for (let k = 0; k < Math.abs(n); k++) {
    if (p.pos === 0) {
      if (rng.next() < 0.8) p.gk = clampi(p.gk + step, ATTR_MIN, ATTR_MAX);
      else p.pas = clampi(p.pas + step, ATTR_MIN, ATTR_MAX);
    } else {
      let r = rng.next(), key = 'def';
      for (let i = 0; i < 4; i++) { r -= w[KEYS[i]]; if (r < 0) { key = KEYS[i]; break; } }
      p[key] = clampi(p[key] + step, ATTR_MIN, ATTR_MAX);
    }
  }
}

// scale (default 1) multiplies the growth of a young player (flow.js scales the pro's by form).
export function develop(p, rng, ageNow, scale) {
  const before = overall(p);
  const k = Number.isFinite(scale) ? clampi(scale, 0, 2) : 1;
  const age = ageNow === undefined ? p.age : ageNow;
  const apps = p.s ? p.s.apps : 0;
  const avg = apps > 0 ? p.s.rat / apps : 60;
  if (age <= 23) {
    const room = Math.max(0, p.pot - before);
    const rate = 0.10 + 0.14 * Math.min(apps, 14) / 14 + clampi((avg - 62) / 60, -0.05, 0.12) - 0.02 * Math.max(0, age - 20);
    // attribute points: about 3 per overall point
    let pts = Math.round((room * rate * 3 + rng.next() * 2) * k);
    pts = Math.min(pts, room * 3 + 2);
    addPoints(p, pts, rng);
    while (overall(p) > p.pot) addPoints(p, -1, rng);
  } else if (age <= 29) {
    addPoints(p, Math.floor(rng.next() * 5) - 2, rng);
  } else {
    const loss = 2 + (age - 30) + Math.floor(rng.next() * 3);
    if (p.pos !== 0) {
      const pace = Math.min(loss, 1 + Math.floor((age - 29) / 2));
      p.pac = clampi(p.pac - pace, ATTR_MIN, ATTR_MAX);
      addPoints(p, -(loss - pace), rng);
    } else addPoints(p, -loss, rng);
  }
  return overall(p) - before;
}

const RETIRE = [0.25, 0.45, 0.7];   // 34, 35, 36
export function retires(p, rng) {
  if (p.age >= 37) return true;
  if (p.age < 34) return false;
  return rng.next() < RETIRE[p.age - 34];
}

// ---- Pro ----------------------------------------------------------------------------------
export function proXp(ratingTenths, result, share) {
  const base = Math.round((ratingTenths - 30) / 2) + (result > 0 ? 6 : result === 0 ? 2 : 0);
  const s = clampi(Number.isFinite(share) ? share : 0, 0, 1);
  return Math.round(base * (0.5 + 0.5 * s));
}

// $K a week: grows ~9% per overall point; a 5-star club pays twice what a 1-star club pays
// (club factor 0.8 at 1 star .. 1.6 at 5 stars; 2 stars = 1.0).
export function proWage(p, stars) {
  const st = Number.isInteger(stars) ? clampi(stars, 1, 5) : 2;
  // $4K a week at overall 58 for a 2-star club; x0.8 at 1 star up to x1.6 at 5 (whole $K, so
  // the base must be large enough for clubs to differ)
  return Math.max(1, Math.round(4 * dpow(1.09, overall(p) - 58) * (0.6 + 0.2 * st)));
}
