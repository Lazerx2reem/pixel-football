// Club teams for 1-player / 2-player: the user's edits (names, codes, surnames, line-ups,
// tactics) and the match setup. Pure and deterministic, no DOM; runs under Node.
//
// Edits (plain JSON, saved under TEAMS_KEY):
//   { v: 1, clubs: [16 x { name, code, names: [8 surnames], lineup: [5 squad indices], tactic }] }
// The edits hold the 16 clubs only (ids 0..15). The countries (ids 16..31, src/teams/nations.js)
// cannot be edited: every read of one gets its defaults, and every action on one is refused with
// NO_EDIT. A team id below is 0..31 (TEAM_N); an id the edits hold is 0..15 (CLUB_N).
//
// API:
//   TEAMS_KEY = 'floodlight-fives.teams.v1'
//   defaultEdits() -> e
//   encodeEdits(e) -> string; decodeEdits(text) -> e | null (strict; never throws)
//   loadEdits(storage) -> e (defaults when missing or corrupt; never throws)
//   storeEdits(storage, e) -> boolean             storage: any { getItem, setItem } (may throw)
//   club(e, id) -> { id, name, code, stars, league, kit, alt, players: [8], lineup: [5], tactic }
//                  (fresh objects) | null for a bad id; any team 0..31
//   clubEdit(e, id) -> the team's edit record { name, code, names, lineup, tactic }: e.clubs[id]
//                  for a club, the defaults for a country (shared: read only) | null for a bad id
//   canEdit(id) -> bool             a club (0..15): the actions below take it
//   NO_EDIT = 'COUNTRIES CANNOT BE EDITED' (the actions' why for a country)
//   strength(e, id) -> int                        mean slotOverall of the line-up, rounded
//   validClubName(s), validCode(s) -> boolean     the renameClub / setCode format rules
//   Actions, each -> { ok, why } (why <= 30 chars, uppercase, '' when ok); a refused action
//   leaves e untouched:
//     swap(e, id, a, b)                 squad indices 0..7 (career swapLineup semantics)
//     pickBest(e, id)                   the career best-five greedy
//     setTactic(e, id, t)               0 defensive, 1 balanced, 2 attacking
//     renameClub(e, id, name)           1..16 of A-Z 0-9 space - & . ; letter/digit at both
//                                       ends; no double spaces
//     setCode(e, id, code)              3 letters A-Z, unique among the 16, and not a country's
//     renamePlayer(e, id, i, surname)   career validSurname
//     resetClub(e, id)                  back to the club's defaults
//   LEVELS          the 5 club-match difficulty levels, 0 ROOKIE .. 4 EXPERT (DEFAULT_LEVEL 2,
//                   NORMAL): { name, engine, reaction, decide, aimErr, passErr, speed, keeper,
//                   aggression, slide, pressDist, tak, mate: { aggression, slide } }. Calibrated
//                   by tools/difficulty_calibrate.mjs (npm run calibrate:difficulty).
//   levelProfile(profile, level) -> the CPU side's profile at that level
//   mateProfile(profile, level) -> the human side's profile (its AI mates and keeper): press
//                   and tackle a little (aggression, a share of the club's slide), more on the
//                   low levels; 2 PLAYERS uses the NORMAL row for both sides
//   matchSpec(e, homeId, awayId, humans, difficulty 0..4, seed int) -> spec | null   (any two
//     teams 0..31: a club may play a country)
//     humans [h0, h1]: per side a bool (true = 1 human) or a count 0..2 (co-op: [2, 0], both
//     humans on the home side; a side of 2 needs the other to be 0, and only the home side can
//     have 2 - the engine's second slot is team 0's ctrl0b). spec.humans keeps them as given.
//     spec = { seed, home, away, humans, difficulty, kits: [10 kitSpec], players: [[5 mods],
//       [5 mods]], profiles: [p0, p1], info: [{ name: code, chip } x2], names: [10 'J. SURNAME'],
//       strengths: [s0, s1], tactics: [t0, t1], tacSets: [[d, b, a], [d, b, a]], bench, benchKits }
//     bench: [[3 e], [3 e]] the substitutes (createMatch `bench`, passed by main.js against the CPU):
//       the squad minus the line-up in squad order, e = { spd, aim, pow, pas, tak, sheet, pos, name }
//       (mods as teamSetup's for a keeper in goal or an outfielder, a CPU side's tak x its level's;
//       sheet 10 + t * 3 + j; name 'J. SURNAME'); benchKits: [6 kitSpec] their kits by sheet - 10.
//     tacSets: each side's profile at each tactic (0 DEFENSIVE, 1 BALANCED, 2 ATTACKING), built as
//       profiles is (teamSetup at that tactic, then mateProfile / levelProfile); the one at the
//       club's tactic equals profiles[t]. For the opt-in createMatch `tactics` (main.js, a match
//       against the CPU): matchOpts does not pass them.
//     mods = { spd, aim, pow, pas, tak, sheet } (sheet = team * 5 + slot, as in career); a CPU
//     side's tak is scaled by its level's tak.
//     Human sides get mateProfile, CPU sides levelProfile(profile, difficulty) (2 PLAYERS: both
//     sides' mates on the NORMAL row; co-op: the human side's mates at the difficulty).
//   plainBench() -> createMatch `bench` for a plain 1 PLAYER / co-op match (no clubs)
//   matchOpts(spec, slot0, slot1, autoSwitch?) -> createMatch options (mode '2p' when
//     humans[1], else '1p'; engine difficulty LEVELS[d].engine; mateDefend on for human sides;
//     autoSwitch [b0, b1] on for each side with a slot when autoSwitch is true). Co-op
//     (humans[0] 2): mode '1p' with ctrl0 = slot0 and ctrl0b = slot1 (both on team 0);
//     autoSwitch [true, false] works for both humans.
// (Career mode has its own difficulty: src/career/model.js DIFF / humanProfile, untouched here.)

import { PROFILE_KEYS } from '../config.js';
import { LOOKS, kitSpec } from '../career/data.js';
import { slotOverall, teamSetup, tacticOf, slotMods } from '../career/model.js';
import { bestFive, validSurname, dispName } from '../career/flow.js';
import { TEAM_CLUBS, ROSTERS, teamKits, CLUB_N, TEAM_N } from './data.js';

export const TEAMS_KEY = 'floodlight-fives.teams.v1';
export const NO_EDIT = 'COUNTRIES CANNOT BE EDITED';
const N = CLUB_N;            // the clubs the edits hold (the save format)
const SQUAD_N = 8;
const BENCH_N = 3;          // the squad minus the five who start
const BENCH_SHEET = 10;     // their kit sheets: 10 + side * 3 + j (procgen KIT_COUNT 16)

// ---- difficulty levels ------------------------------------------------------------------------
// The CPU side: reaction / decide are added (seconds), aimErr / passErr / speed multiply,
// keeper is added to keeperSkill; ball-winning: aggression / slide / pressDist multiply the
// club's values and tak multiplies each CPU player's tackling. mate: the human side's
// aggression and its share of the club's slide (mateProfile).
// Calibrated with tools/difficulty_calibrate.mjs (one strength axis from a weak to a strong
// set, every value moving together): against the old 3 levels (career DIFF) in its all-AI
// proxy, EXPERT ~ old HARD, NORMAL ~ halfway between old EASY and old NORMAL, even steps, and
// the CPU wins the ball less on every lower level.
// Retuned with the team-AI changes (docs/specs/prio-2-team-ai.md): ROOKIE..HARD each moved part
// of the way toward the next level's values (0.5 / 0.3 / 0.25 / 0.24), EXPERT unchanged.
// Keeper rush (docs/specs/keeper-rush-chips.md): HARD speed 1.021 -> 1.03, EXPERT 1.028 -> 1.05, with
// career DIFF hard (the old HARD anchor) 1.03 -> 1.055: keepers that stop breakaways made them easier.
export const LEVELS = [
  { name: 'ROOKIE', engine: 'easy', reaction: 0.01, decide: -0.001, aimErr: 1.014, passErr: 1.005, speed: 0.995, keeper: -0.01,
    aggression: 0.74, slide: 0.703, pressDist: 1.164, tak: 0.799, mate: { aggression: 0.425, slide: 1.15 } },
  { name: 'EASY', engine: 'easy', reaction: -0.008, decide: -0.017, aimErr: 0.944, passErr: 0.951, speed: 1.004, keeper: 0.008,
    aggression: 0.848, slide: 0.833, pressDist: 1.094, tak: 0.891, mate: { aggression: 0.385, slide: 1.07 } },
  { name: 'NORMAL', engine: 'normal', reaction: -0.026, decide: -0.031, aimErr: 0.879, passErr: 0.901, speed: 1.013, keeper: 0.026,
    aggression: 0.949, slide: 0.956, pressDist: 1.03, tak: 0.978, mate: { aggression: 0.337, slide: 0.975 } },
  { name: 'HARD', engine: 'hard', reaction: -0.042, decide: -0.045, aimErr: 0.818, passErr: 0.854, speed: 1.03, keeper: 0.042,
    aggression: 1.044, slide: 1.072, pressDist: 0.969, tak: 1.059, mate: { aggression: 0.3, slide: 0.876 } },
  { name: 'EXPERT', engine: 'hard', reaction: -0.056, decide: -0.057, aimErr: 0.764, passErr: 0.811, speed: 1.05, keeper: 0.056,
    aggression: 1.129, slide: 1.175, pressDist: 0.914, tak: 1.132, mate: { aggression: 0.3, slide: 0.8 } },
];
export const DEFAULT_LEVEL = 2;
const MATE_2P = 2;      // 2 PLAYERS: both sides get the NORMAL row's mates

const clamp = (v, a, b) => (v < a ? a : v > b ? b : v);
const isLevel = d => Number.isInteger(d) && d >= 0 && d < LEVELS.length;
function ordered(profile) {
  const o = {};
  for (let i = 0; i < PROFILE_KEYS.length; i++) o[PROFILE_KEYS[i]] = profile[PROFILE_KEYS[i]];
  return o;
}

export function levelProfile(profile, level) {
  const o = ordered(profile), d = LEVELS[clamp(level | 0, 0, LEVELS.length - 1)];
  o.reaction = clamp(o.reaction + d.reaction, 0.05, 0.7);
  o.decide = clamp(o.decide + d.decide, 0.05, 0.7);
  o.aimErr *= d.aimErr; o.passErr *= d.passErr; o.speed *= d.speed;
  o.keeperSkill = clamp(o.keeperSkill + d.keeper, 0.2, 0.98);
  o.aggression = clamp(o.aggression * d.aggression, 0, 1);
  o.slide = clamp(o.slide * d.slide, 0, 1.2);
  o.pressDist *= d.pressDist;
  return o;
}

export function mateProfile(profile, level) {
  const o = ordered(profile), mt = LEVELS[clamp(level | 0, 0, LEVELS.length - 1)].mate;
  o.aggression = mt.aggression; o.slide = profile.slide * mt.slide; o.pressDist = 1;
  return o;
}

const ok = () => ({ ok: true, why: '' });
const no = why => ({ ok: false, why });
const isId = id => Number.isInteger(id) && id >= 0 && id < TEAM_N;      // any team
const isClubId = id => Number.isInteger(id) && id >= 0 && id < N;      // one the edits hold
// An action's refusal for a team it cannot change ('' when it can).
function noEdit(id) { return isClubId(id) ? '' : isId(id) ? NO_EDIT : 'BAD CLUB'; }
export function canEdit(id) { return isClubId(id); }
const isIdx = i => Number.isInteger(i) && i >= 0 && i < SQUAD_N;

// ---- defaults, format rules -----------------------------------------------------------------
function defaultClub(id) {
  const c = TEAM_CLUBS[id];
  return {
    name: c.name, code: c.code, names: ROSTERS[id].map(p => p.name),
    lineup: [0, 1, 2, 3, 4], tactic: 1,
  };
}

// The countries' records (never in the edits): built once, frozen.
const FIXED = [];
for (let id = N; id < TEAM_N; id++) {
  const d = defaultClub(id);
  Object.freeze(d.names); Object.freeze(d.lineup);
  FIXED.push(Object.freeze(d));
}

export function clubEdit(e, id) {
  if (!isId(id)) return null;
  return id < N ? e.clubs[id] : FIXED[id - N];
}

export function defaultEdits() {
  const clubs = [];
  for (let id = 0; id < N; id++) clubs.push(defaultClub(id));
  return { v: 1, clubs };
}

export function validClubName(s) {
  return typeof s === 'string' && s.length >= 1 && s.length <= 16 &&
    /^[A-Z0-9](?:[A-Z0-9 &.-]*[A-Z0-9])?$/.test(s) && s.indexOf('  ') < 0;
}
export function validCode(s) { return typeof s === 'string' && /^[A-Z]{3}$/.test(s); }

// ---- encode / decode / storage ----------------------------------------------------------------
export function encodeEdits(e) { return JSON.stringify(e); }

const BAD = { bad: true };
function need(c) { if (!c) throw BAD; }
function isObj(x) { return x !== null && typeof x === 'object' && !Array.isArray(x); }
function keys(x, list) {
  need(isObj(x));
  const k = Object.keys(x);
  need(k.length === list.length);
  for (const key of list) need(Object.prototype.hasOwnProperty.call(x, key));
}
function int(x, lo, hi) { need(Number.isInteger(x) && x >= lo && x <= hi); }
function arr(x, n) { need(Array.isArray(x) && x.length === n); }

function check(e) {
  keys(e, ['v', 'clubs']);
  need(e.v === 1);
  arr(e.clubs, N);
  const codes = [];
  for (let id = 0; id < N; id++) {
    const c = e.clubs[id];
    keys(c, ['name', 'code', 'names', 'lineup', 'tactic']);
    need(validClubName(c.name));
    need(validCode(c.code) && codes.indexOf(c.code) < 0);
    codes.push(c.code);
    arr(c.names, SQUAD_N);
    for (let i = 0; i < SQUAD_N; i++) need(validSurname(c.names[i]));
    arr(c.lineup, 5);
    for (let i = 0; i < 5; i++) {
      int(c.lineup[i], 0, SQUAD_N - 1);
      need(c.lineup.indexOf(c.lineup[i]) === i);
    }
    int(c.tactic, 0, 2);
  }
}

export function decodeEdits(text) {
  try {
    if (typeof text !== 'string' || text.length > 100000) return null;
    const e = JSON.parse(text);
    check(e);
    return e;
  } catch (err) {
    return null;
  }
}

export function loadEdits(storage) {
  try {
    if (storage) {
      const s = storage.getItem(TEAMS_KEY);
      if (typeof s === 'string') {
        const e = decodeEdits(s);
        if (e) return e;
      }
    }
  } catch (err) { /* fall through to the defaults */ }
  return defaultEdits();
}

export function storeEdits(storage, e) {
  try {
    if (!storage) return false;
    storage.setItem(TEAMS_KEY, encodeEdits(e));
    return true;
  } catch (err) { return false; }
}

// ---- reads ------------------------------------------------------------------------------------
function squadOf(e, id) {
  const names = clubEdit(e, id).names, out = [];
  for (let i = 0; i < SQUAD_N; i++) out.push(Object.assign({}, ROSTERS[id][i], { name: names[i] }));
  return out;
}

export function club(e, id) {
  if (!isId(id)) return null;
  const c = TEAM_CLUBS[id], ec = clubEdit(e, id);
  return {
    id, name: ec.name, code: ec.code, stars: c.stars, league: c.league,
    kit: Object.assign({}, c.kit), alt: Object.assign({}, c.alt),
    players: squadOf(e, id), lineup: ec.lineup.slice(), tactic: ec.tactic,
  };
}

export function strength(e, id) {
  if (!isId(id)) return 0;
  const lu = clubEdit(e, id).lineup, R = ROSTERS[id];
  let s = 0;
  for (let i = 0; i < 5; i++) s += slotOverall(R[lu[i]], i);
  return Math.round(s / 5);
}

// ---- actions ----------------------------------------------------------------------------------
export function swap(e, id, a, b) {
  if (noEdit(id)) return no(noEdit(id));
  if (!isIdx(a) || !isIdx(b) || a === b) return no('PICK TWO PLAYERS');
  const lu = e.clubs[id].lineup;
  const la = lu.indexOf(a), lb = lu.indexOf(b);
  if (la < 0 && lb < 0) return no('BOTH ON THE BENCH');
  if (la >= 0 && lb >= 0) { lu[la] = b; lu[lb] = a; }
  else if (la >= 0) lu[la] = b;
  else lu[lb] = a;
  return ok();
}

export function pickBest(e, id) {
  if (noEdit(id)) return no(noEdit(id));
  const st = { proId: -1, players: ROSTERS[id], clubs: [{ squad: [0, 1, 2, 3, 4, 5, 6, 7] }] };
  const lu = bestFive(st, 0);
  const cl = e.clubs[id];
  for (let i = 0; i < 5; i++) cl.lineup[i] = lu[i];
  return ok();
}

export function setTactic(e, id, t) {
  if (noEdit(id)) return no(noEdit(id));
  if (!Number.isInteger(t) || t < 0 || t > 2) return no('BAD TACTIC');
  e.clubs[id].tactic = t;
  return ok();
}

export function renameClub(e, id, name) {
  if (noEdit(id)) return no(noEdit(id));
  if (typeof name !== 'string' || name.length < 1 || name.length > 16) return no('NAME: 1 TO 16 CHARACTERS');
  if (!validClubName(name)) return no('NAME: A-Z 0-9 SPACE - & .');
  e.clubs[id].name = name;
  return ok();
}

export function setCode(e, id, code) {
  if (noEdit(id)) return no(noEdit(id));
  if (!validCode(code)) return no('CODE: 3 LETTERS A-Z');
  for (let j = 0; j < N; j++) if (j !== id && e.clubs[j].code === code) return no('CODE ALREADY IN USE');
  for (let j = N; j < TEAM_N; j++) if (TEAM_CLUBS[j].code === code) return no('A COUNTRY HAS THAT CODE');
  e.clubs[id].code = code;
  return ok();
}

export function renamePlayer(e, id, i, surname) {
  if (noEdit(id)) return no(noEdit(id));
  if (!isIdx(i)) return no('BAD PLAYER');
  if (!validSurname(surname)) return no('NAME: 1 TO 9 LETTERS A-Z');
  e.clubs[id].names[i] = surname;
  return ok();
}

export function resetClub(e, id) {
  if (noEdit(id)) return no(noEdit(id));
  const d = defaultClub(id);
  // the default code may have been taken by another club meanwhile
  for (let j = 0; j < N; j++) if (j !== id && e.clubs[j].code === d.code) return no(`CODE ${d.code} TAKEN BY ${e.clubs[j].code}`);
  e.clubs[id] = d;
  return ok();
}

// ---- match setup ------------------------------------------------------------------------------
// A side's human count from a bool or an int 0..2, or -1 when it is neither.
function humanCount(h) {
  if (h === true) return 1;
  if (h === false) return 0;
  return Number.isInteger(h) && h >= 0 && h <= 2 ? h : -1;
}

export function matchSpec(e, homeId, awayId, humans, difficulty, seed) {
  if (!isId(homeId) || !isId(awayId)) return null;
  if (!Array.isArray(humans) || humans.length !== 2) return null;
  const n0 = humanCount(humans[0]), n1 = humanCount(humans[1]);
  if (n0 < 0 || n1 < 0 || n1 > 1 || n0 + n1 > 2) return null;
  if (!isLevel(difficulty)) return null;
  if (!Number.isInteger(seed)) return null;
  const kits = teamKits(homeId, awayId);
  const spec = {
    seed, home: homeId, away: awayId, humans: [humans[0], humans[1]], difficulty,
    kits: [], players: [], profiles: [], info: [], names: [], strengths: [], tactics: [], tacSets: [],
    bench: [], benchKits: [],
  };
  const L = LEVELS[difficulty], mateLevel = n1 > 0 ? MATE_2P : difficulty;
  for (let t = 0; t < 2; t++) {
    const id = t ? awayId : homeId, ec = clubEdit(e, id), squad = squadOf(e, id);
    const ps = ec.lineup.map(i => squad[i]);
    // teamSetup reads p.fit: everyone is fresh (fitness 100)
    for (const p of ps) p.fit = 100;
    const su = teamSetup(ps, ec.tactic);
    const kit = t ? kits.away : kits.home, gk = t ? kits.awayGk : kits.homeGk;
    const row = [];
    for (let i = 0; i < 5; i++) {
      const p = ps[i], m = su.mods[i];
      spec.kits.push(kitSpec(i === 0 ? gk : kit, LOOKS[p.look], i === 0));
      spec.names.push(dispName(p));
      row.push({ spd: m.spd, aim: m.aim, pow: m.pow, pas: m.pas, tak: humans[t] ? m.tak : m.tak * L.tak, sheet: t * 5 + i });
    }
    spec.players.push(row);
    const side = (pr) => (humans[t] ? mateProfile(pr, mateLevel) : levelProfile(pr, difficulty));
    spec.profiles.push(side(su.profile));
    spec.info.push({ name: ec.code, chip: kit.chip });
    spec.strengths.push(strength(e, id));
    spec.tactics.push(ec.tactic);
    // in-match tactics (createMatch `tactics`): the side's profile at each tactic, built the same
    // way; the one at the club's own tactic equals spec.profiles[t] field for field
    const set = [];
    for (let k = 0; k < 3; k++) set.push(k === tacticOf(ec.tactic) ? side(su.profile) : side(teamSetup(ps, k).profile));
    spec.tacSets.push(set);
    // substitutions (createMatch `bench`): the three of the squad who do not start, in squad order,
    // each with his mods for the slot he would come on in (a keeper in goal) and his own sheet
    const bench = [];
    for (let i = 0; i < SQUAD_N; i++) {
      if (ec.lineup.indexOf(i) >= 0) continue;
      const p = squad[i], j = bench.length, keeper = p.pos === 0;
      p.fit = 100;
      const md = slotMods(p, keeper);
      bench.push({ spd: md.spd, aim: md.aim, pow: md.pow, pas: md.pas, tak: humans[t] ? md.tak : md.tak * L.tak,
        sheet: BENCH_SHEET + t * BENCH_N + j, pos: p.pos, name: dispName(p) });
      spec.benchKits.push(kitSpec(keeper ? gk : kit, LOOKS[p.look], keeper));
    }
    spec.bench.push(bench);
  }
  return spec;
}

// A plain 1 PLAYER / co-op match (no clubs: startMatch): a bench of three a side, built as that
// mode builds its starters - every multiplier 1, the default kit sheets, no names: a keeper on the
// side's keeper sheet, a defender and a forward on its second and third outfield sheets.
export function plainBench() {
  const out = [];
  for (let t = 0; t < 2; t++) {
    const e = (sheet, pos) => ({ spd: 1, aim: 1, pow: 1, pas: 1, tak: 1, sheet, pos });
    out.push([e(t * 4 + 3, 0), e(t * 4 + 1, 1), e(t * 4 + 2, 2)]);
  }
  return out;
}

export function matchOpts(spec, slot0, slot1, autoSwitch) {
  const two = !!spec.humans[1];
  const ctrl0 = spec.humans[0] ? slot0 || null : null, ctrl1 = two ? slot1 || null : null;
  const auto = autoSwitch === true;
  const o = {
    mode: two ? '2p' : '1p', difficulty: LEVELS[spec.difficulty].engine, seed: spec.seed,
    profiles: [spec.profiles[0], spec.profiles[1]], players: spec.players,
    info: spec.info, names: spec.names,
    ctrl0, ctrl1,
    mateDefend: [!!spec.humans[0], two],
    autoSwitch: [auto && ctrl0 !== null, auto && ctrl1 !== null],
  };
  // co-op: P2 is team 0's second human
  if (spec.humans[0] === 2 && ctrl0 !== null && slot1) o.ctrl0b = slot1;
  return o;
}
