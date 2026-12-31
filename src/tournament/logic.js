// The tournaments, "SUMMER CUP" (docs/specs/phase3-1-tournament.md) and "NATIONS CUP"
// (docs/specs/phase8-3-countries.md): the draw, the fixtures, the group tables, the knockout
// bracket, playing a round and the save. Pure and deterministic, no DOM; runs under Node.
// Randomness only from the cup's seed.
//
// Two cups, one format (CUPS): the SUMMER CUP with the 16 clubs (TEAM_CLUBS 0..15 with the
// user's TEAMS edits), the NATIONS CUP with the 16 countries (16..31). The cup itself always
// counts its teams 0..15 (club ids in a cup are these: groups, coin, results, clubs); the team
// id is the cup's `base` + that. The functions that reach the teams (matchFor, recordPlayed,
// commitPlayed, recoverLive, simScore, completeRound, playRound) take the base as their last
// argument (0 when left out: the SUMMER CUP), so a saved cup is the same JSON in either cup.
// Each cup has its own key (CUPS[k].key), with the same strict decoder.
//
// Format: 16 teams in 4 groups of 4 (A-D), a
// single round robin per group (3 matchdays x 2 matches per group), win 3 / draw 1. The top 2
// of each group go to the quarter-finals A1-B2, B1-A2, C1-D2, D1-C2; semi-finals W(QF1) v
// W(QF3), W(QF2) v W(QF4); then the final. A level knockout match goes to a shoot-out: played
// when a human plays it (createMatch `pens`), simulated with career shootout() otherwise.
// Rounds: 0 MD1, 1 MD2, 2 MD3, 3 QF, 4 SF, 5 F; round 6 = the cup is over.
//
// The cup (plain JSON, saved under TOURNAMENT_KEY):
//   { v: 1, seed, kind: '1p' | 'vs' | 'coop', clubs: [p1Club, p2Club (-1 unless 'vs')],
//     diff: 0..4 (the CPU's level, Teams.LEVELS), groups: [4][4] club ids (a permutation of
//     0..15), coin: [16] (a permutation of 0..15: coin[club], lower wins the last tie-break),
//     round: 0..6, results: [round][fixture] result (the rounds played, in fixture order),
//     cur: [fixture] result | null (the round under way; [] once the cup is over),
//     live: -1 | fixture index (a played match kicked off and not yet in) }
//   result = { h, a, hg, ag, pens: null | [ph, pa], how: 0 simulated | 1 played | 2 played,
//     the rest simulated (SIM TO FULL TIME, page closed) | 3 simulated as played (recovered) }
// The fixtures are never stored: they follow from the groups and the results (fixtures()),
// and the decoder checks every stored result against them.
//
// Human matches: a fixture with a human club. In VERSUS each human plays his own matches on
// his own keys as the only human (P1's first in a round), and a P1 v P2 fixture is a 2 PLAYERS
// match. Against the CPU the human club is always the engine's home side (team 0: co-op's two
// humans can only be there), so `swap` says the fixture is the other way round; results are
// always stored in fixture order.
//
// API:
//   TOURNAMENT_KEY (the SUMMER CUP's), NATIONS_KEY, CUPS: [2] { id: 'summer' | 'nations', name,
//     key, base (0 | 16), teams: 'CLUBS' | 'COUNTRIES' }
//   ROUNDS (6), ROUND_SHORT, ROUND_NAME, GROUP_NAMES, GROUP_DAYS, KINDS, HOW
//   newCup({ seed, kind, clubs, diff }) -> cup | null
//   fixtures(cup, round) -> [[h, a], ...] (8 / 8 / 8 / 4 / 2 / 1; [] when not drawn yet)
//   isKo(round), humanOf(cup, club) -> 0 P1 / 1 P2 / -1, isHumanFixture(cup, [h, a])
//   groupTable(cup, g, withCur) -> { [club]: { p, w, d, l, gf, ga, pts } } (16 rows, the
//     group's filled), groupOrder(cup, g, withCur) -> [4] club ids
//   nextHuman(cup) -> fixture index of the next human match to play this round, or -1
//   matchFor(cup, e, fi, base?) -> { fi, round, seed, ko, fixture, mode: '1p' | '2p' | 'coop', p2,
//     p1Side, swap, spec } | null   (fixture: the cup's ids; spec: Teams.matchSpec, the engine's
//     sides, team ids: base + the cup's)
//   kickOff(cup, fi) -> bool        sets live (the UI saves it before the match starts)
//   commitPlayed(cup, e, m, abandon, base?) -> result | null   the live match is over (matchOver) or
//     abandoned (the rest simulated from where it is; a shoot-out under way or to come is
//     simulated instead); the round completes at once when nothing is left to simulate
//   recordPlayed(cup, e, fi, hg, ag, pens, how, base?) -> result   a human fixture's result (fixture
//     order; pens used verbatim when valid on a level knockout, else simulated)
//   recoverLive(cup, e, base?) -> bool     a saved live match: simulated as played (how 3)
//   completeRound(cup, e, sim?, base?) -> bool   every other fixture simulated, the round stored
//     and the next one drawn (false while a human match is still to play). sim(e, cup, h, a,
//     seed, base) -> [hg, ag] replaces the engine (tests; h, a the cup's ids)
//   playRound(cup, e, { played: { [fi]: { hg, ag, pens } }, sim, base }) -> bool   tests: the
//     human results injected, then completeRound
//   champion(cup) -> club | -1, finishOf(cup, club) -> { stage 0 groups .. 3 final, 4 winner,
//     out, text }
//   simScore(e, cup, h, a, seed, base?) -> [hg, ag]   one CPU v CPU match on the engine (CLEAR NIGHT)
//   encodeCup / decodeCup (strict; never throws) / loadCup(storage, key?) / storeCup(storage, cup,
//     key?)   (key: a CUPS key, TOURNAMENT_KEY when left out)

import { Rng } from '../sim/rng.js';
import { ST } from '../sim/defs.js';
import { createMatch, stepMatch } from '../sim/match.js';
import { PEN_ORDER, skipPens } from '../sim/pens.js';
import { shootout, tieWinner, matchSeed, addToTable } from '../career/schedule.js';
import * as Teams from '../teams/teams.js';
import { ROSTERS, NATION_BASE } from '../teams/data.js';

export const TOURNAMENT_KEY = 'floodlight-fives.tournament.v1';
export const NATIONS_KEY = 'floodlight-fives.nations.v1';
export const CUPS = [
  { id: 'summer', name: 'SUMMER CUP', key: TOURNAMENT_KEY, base: 0, teams: 'CLUBS' },
  { id: 'nations', name: 'NATIONS CUP', key: NATIONS_KEY, base: NATION_BASE, teams: 'COUNTRIES' },
];
export const N_CLUBS = 16;
export const ROUNDS = 6;
export const ROUND_SHORT = ['MD1', 'MD2', 'MD3', 'QF', 'SF', 'F'];
export const ROUND_NAME = ['MATCHDAY 1', 'MATCHDAY 2', 'MATCHDAY 3', 'QUARTER-FINALS', 'SEMI-FINALS', 'FINAL'];
export const GROUP_NAMES = ['A', 'B', 'C', 'D'];
export const KINDS = ['1p', 'vs', 'coop'];
export const HOW = { SIM: 0, PLAYED: 1, ABANDONED: 2, RECOVERED: 3 };
// A group's seats 0..3 by matchday: every pair once.
export const GROUP_DAYS = [[[0, 1], [2, 3]], [[0, 2], [3, 1]], [[3, 0], [1, 2]]];
const MATCH_GUARD = 40000;
const FIX_N = [8, 8, 8, 4, 2, 1];

export function isKo(round) { return round >= 3 && round < ROUNDS; }

function shuffle16(rng) {
  const a = [];
  for (let i = 0; i < N_CLUBS; i++) a.push(i);
  for (let i = N_CLUBS - 1; i > 0; i--) {
    const j = Math.floor(rng.next() * (i + 1));
    const t = a[i]; a[i] = a[j]; a[j] = t;
  }
  return a;
}
const isClub = c => Number.isInteger(c) && c >= 0 && c < N_CLUBS;
const groupOf = (groups, c) => { for (let g = 0; g < 4; g++) if (groups[g].indexOf(c) >= 0) return g; return -1; };

// ---- the draw -----------------------------------------------------------------------------------
export function newCup(o) {
  if (!o || typeof o !== 'object') return null;
  const kind = o.kind, clubs = o.clubs, diff = o.diff;
  if (KINDS.indexOf(kind) < 0 || !Array.isArray(clubs) || clubs.length !== 2) return null;
  if (!isClub(clubs[0])) return null;
  if (kind === 'vs' ? !isClub(clubs[1]) || clubs[1] === clubs[0] : clubs[1] !== -1) return null;
  if (!Number.isInteger(diff) || diff < 0 || diff >= Teams.LEVELS.length) return null;
  const seed = (o.seed | 0) || 1;
  const rng = new Rng(seed ^ 0x3c6ef372);
  const order = shuffle16(rng);
  const groups = [0, 1, 2, 3].map(g => order.slice(g * 4, g * 4 + 4));
  // VERSUS: the two human clubs in different groups (they can only meet in the knockouts):
  // P2's club swaps places with the club in the same seat of the next group.
  if (kind === 'vs') {
    const g1 = groupOf(groups, clubs[0]), g2 = groupOf(groups, clubs[1]);
    if (g1 === g2) {
      const k = groups[g2].indexOf(clubs[1]), ng = (g2 + 1) % 4;
      groups[g2][k] = groups[ng][k];
      groups[ng][k] = clubs[1];
    }
  }
  const coin = shuffle16(rng);
  const cup = {
    v: 1, seed, kind, clubs: [clubs[0], clubs[1]], diff, groups, coin,
    round: 0, results: [], cur: [], live: -1,
  };
  cup.cur = fixtures(cup, 0).map(() => null);
  return cup;
}

// ---- fixtures --------------------------------------------------------------------------------
export function fixtures(cup, round) {
  const R = cup.results;
  if (round < 3) {
    const out = [];
    for (let g = 0; g < 4; g++) for (const [x, y] of GROUP_DAYS[round]) out.push([cup.groups[g][x], cup.groups[g][y]]);
    return out;
  }
  if (round > R.length || round >= ROUNDS) return [];
  if (round === 3) {
    const s = [0, 1, 2, 3].map(g => groupOrder(cup, g, false));
    return [[s[0][0], s[1][1]], [s[1][0], s[0][1]], [s[2][0], s[3][1]], [s[3][0], s[2][1]]];
  }
  if (round === 4) {
    const w = R[3].map(tieWinner);
    return [[w[0], w[2]], [w[1], w[3]]];
  }
  return [[tieWinner(R[4][0]), tieWinner(R[4][1])]];
}

export function humanOf(cup, c) {
  if (c === cup.clubs[0]) return 0;
  if (cup.kind === 'vs' && c === cup.clubs[1]) return 1;
  return -1;
}
export function isHumanFixture(cup, f) { return humanOf(cup, f[0]) >= 0 || humanOf(cup, f[1]) >= 0; }

// ---- group tables ----------------------------------------------------------------------------
// The group-stage results so far (the stored matchdays, and with withCur the round under way).
function groupResults(cup, withCur) {
  const out = [];
  for (let r = 0; r < 3 && r < cup.results.length; r++) for (const x of cup.results[r]) out.push(x);
  if (withCur && cup.round < 3) for (const x of cup.cur) if (x) out.push(x);
  return out;
}

function emptyTable(n) {
  const t = [];
  for (let i = 0; i < n; i++) t.push({ p: 0, w: 0, d: 0, l: 0, gf: 0, ga: 0, pts: 0 });
  return t;
}

export function groupTable(cup, g, withCur) {
  const t = emptyTable(N_CLUBS), ids = cup.groups[g];
  for (const x of groupResults(cup, withCur)) if (ids.indexOf(x.h) >= 0) addToTable(t, x.h, x.a, x.hg, x.ag);
  return t;
}

// Points, goal difference, goals for; then, among the clubs still level on all three, the
// points from the matches between them (head-to-head); then the stored coin.
export function groupOrder(cup, g, withCur) {
  const t = groupTable(cup, g, withCur), ids = cup.groups[g].slice();
  const key = (c) => [t[c].pts, t[c].gf - t[c].ga, t[c].gf];
  const cmp = (x, y) => {
    const a = key(x), b = key(y);
    return (b[0] - a[0]) || (b[1] - a[1]) || (b[2] - a[2]);
  };
  ids.sort((x, y) => cmp(x, y) || (cup.coin[x] - cup.coin[y]));
  const res = groupResults(cup, withCur);
  for (let i = 0; i < ids.length;) {
    let j = i + 1;
    while (j < ids.length && cmp(ids[i], ids[j]) === 0) j++;
    if (j - i > 1) {
      const cl = ids.slice(i, j), h2h = {};
      for (const c of cl) h2h[c] = 0;
      for (const x of res) {
        if (cl.indexOf(x.h) < 0 || cl.indexOf(x.a) < 0) continue;
        if (x.hg > x.ag) h2h[x.h] += 3; else if (x.hg < x.ag) h2h[x.a] += 3; else { h2h[x.h]++; h2h[x.a]++; }
      }
      cl.sort((x, y) => (h2h[y] - h2h[x]) || (cup.coin[x] - cup.coin[y]));
      for (let k = 0; k < cl.length; k++) ids[i + k] = cl[k];
    }
    i = j;
  }
  return ids;
}

// ---- human matches ---------------------------------------------------------------------------
export function nextHuman(cup) {
  if (cup.round >= ROUNDS) return -1;
  const fx = fixtures(cup, cup.round);
  let best = -1, bestWho = 9;
  for (let fi = 0; fi < fx.length; fi++) {
    if (cup.cur[fi] || !isHumanFixture(cup, fx[fi])) continue;
    // P1's match first (a P1 v P2 match counts as P1's)
    const a = humanOf(cup, fx[fi][0]), b = humanOf(cup, fx[fi][1]);
    const who = Math.min(a < 0 ? 9 : a, b < 0 ? 9 : b);
    if (who < bestWho) { best = fi; bestWho = who; }
  }
  return best;
}

// A cup's base: 0 (SUMMER CUP, left out) or NATION_BASE.
const baseOf = (b) => (b === NATION_BASE ? NATION_BASE : 0);

export function matchFor(cup, e, fi, base) {
  if (cup.round >= ROUNDS) return null;
  const b = baseOf(base);
  const fx = fixtures(cup, cup.round)[fi];
  if (!fx || !isHumanFixture(cup, fx)) return null;
  const round = cup.round, seed = matchSeed(cup.seed, 0, round, fi), ko = isKo(round);
  const hh = humanOf(cup, fx[0]), ha = humanOf(cup, fx[1]);
  const out = { fi, round, seed, ko, fixture: [fx[0], fx[1]], mode: '1p', p2: false, p1Side: 0, swap: false, spec: null };
  if (hh >= 0 && ha >= 0) {
    out.mode = '2p';
    out.p1Side = hh === 0 ? 0 : 1;
    out.spec = Teams.matchSpec(e, b + fx[0], b + fx[1], [true, true], cup.diff, seed);
  } else {
    const hc = hh >= 0 ? fx[0] : fx[1], cc = hh >= 0 ? fx[1] : fx[0];
    out.swap = hh < 0;
    out.mode = cup.kind === 'coop' ? 'coop' : '1p';
    out.p2 = humanOf(cup, hc) === 1;
    out.spec = Teams.matchSpec(e, b + hc, b + cc, [cup.kind === 'coop' ? 2 : true, false], cup.diff, seed);
  }
  return out.spec ? out : null;
}

export function kickOff(cup, fi) {
  if (cup.round >= ROUNDS || cup.live >= 0) return false;
  const fx = fixtures(cup, cup.round)[fi];
  if (!fx || cup.cur[fi] || !isHumanFixture(cup, fx)) return false;
  cup.live = fi;
  return true;
}

function runToEnd(m) {
  for (let g = 0; g < MATCH_GUARD && m.state !== ST.FULLTIME; g++) {
    if (m.state === ST.HALFTIME) m.skip = true;
    stepMatch(m);
  }
  return m;
}

// An abandoned match: nobody at the controls any more (both humans of a co-op side), each side
// keeps the profile it played with; the rest runs to full time. A shoot-out under way or still
// to come is dropped (the round simulates one).
function leave(m) {
  for (let t = 0; t < 2; t++) {
    const tm = m.teams[t];
    tm.ctrl = null; tm.h2.ctrl = null; tm.lock = -1; tm.call = 0;
  }
  if (m.state !== ST.PENS) runToEnd(m);
  skipPens(m);
  return m;
}

function simPens(e, h, a, seed, base) {
  const H = base + h, A = base + a;
  const lh = Teams.clubEdit(e, H).lineup, la = Teams.clubEdit(e, A).lineup, RH = ROSTERS[H], RA = ROSTERS[A];
  return shootout(seed, PEN_ORDER.map(s => RH[lh[s]].sho), RH[lh[0]].gk, PEN_ORDER.map(s => RA[la[s]].sho), RA[la[0]].gk);
}
const clampG = v => (Number.isInteger(v) ? (v < 0 ? 0 : v > 99 ? 99 : v) : 0);
const goodPens = p => Array.isArray(p) && p.length === 2 && Number.isInteger(p[0]) && Number.isInteger(p[1]) &&
  p[0] >= 0 && p[0] <= 99 && p[1] >= 0 && p[1] <= 99 && p[0] !== p[1];

export function recordPlayed(cup, e, fi, hg, ag, pens, how, base) {
  const round = cup.round, fx = fixtures(cup, round)[fi];
  const h = clampG(hg), a = clampG(ag);
  let p = null;
  if (isKo(round) && h === a) p = goodPens(pens) ? [pens[0], pens[1]] : simPens(e, fx[0], fx[1], matchSeed(cup.seed, 0, round, fi), baseOf(base));
  const res = { h: fx[0], a: fx[1], hg: h, ag: a, pens: p, how };
  cup.cur[fi] = res;
  if (cup.live === fi) cup.live = -1;
  return res;
}

export function commitPlayed(cup, e, m, abandon, base) {
  if (cup.live < 0 || !m) return null;
  const fi = cup.live, info = matchFor(cup, e, fi, base);
  if (!info) { cup.live = -1; return null; }
  if (abandon) leave(m);
  const s0 = m.score[0], s1 = m.score[1];
  let pens = null;
  if (!abandon && m.pensDone) pens = [m.pensScore[0], m.pensScore[1]];
  if (info.swap && pens) pens = [pens[1], pens[0]];
  const res = recordPlayed(cup, e, fi, info.swap ? s1 : s0, info.swap ? s0 : s1, pens, abandon ? HOW.ABANDONED : HOW.PLAYED, base);
  if (cup.cur.every(x => x)) completeRound(cup, e, null, base);
  return res;
}

export function recoverLive(cup, e, base) {
  if (cup.live < 0) return false;
  const fi = cup.live, info = matchFor(cup, e, fi, base);
  if (!info) { cup.live = -1; return true; }
  const m = runToEnd(createMatch(Teams.matchOpts(info.spec, null, null)));
  const s0 = m.score[0], s1 = m.score[1];
  recordPlayed(cup, e, fi, info.swap ? s1 : s0, info.swap ? s0 : s1, null, HOW.RECOVERED, base);
  return true;
}

// ---- simulation and rounds -------------------------------------------------------------------
export function simScore(e, cup, h, a, seed, base) {
  const b = baseOf(base);
  const spec = Teams.matchSpec(e, b + h, b + a, [false, false], cup.diff, seed);
  const m = runToEnd(createMatch(Teams.matchOpts(spec, null, null)));
  return [m.score[0], m.score[1]];
}

export function completeRound(cup, e, sim, base) {
  if (cup.round >= ROUNDS || cup.live >= 0) return false;
  const b = baseOf(base);
  const round = cup.round, fx = fixtures(cup, round);
  for (let fi = 0; fi < fx.length; fi++) if (!cup.cur[fi] && isHumanFixture(cup, fx[fi])) return false;
  const run = typeof sim === 'function' ? sim : simScore;
  for (let fi = 0; fi < fx.length; fi++) {
    if (cup.cur[fi]) continue;
    const [h, a] = fx[fi], seed = matchSeed(cup.seed, 0, round, fi);
    const sc = run(e, cup, h, a, seed, b);
    const hg = clampG(sc[0]), ag = clampG(sc[1]);
    cup.cur[fi] = { h, a, hg, ag, pens: isKo(round) && hg === ag ? simPens(e, h, a, seed, b) : null, how: HOW.SIM };
  }
  cup.results.push(cup.cur);
  cup.round++;
  cup.cur = cup.round < ROUNDS ? fixtures(cup, cup.round).map(() => null) : [];
  return true;
}

export function playRound(cup, e, opts) {
  const o = opts || {}, played = o.played || {};
  if (cup.round >= ROUNDS) return false;
  const fx = fixtures(cup, cup.round);
  for (let fi = 0; fi < fx.length; fi++) {
    if (cup.cur[fi] || !isHumanFixture(cup, fx[fi])) continue;
    const p = played[fi];
    if (!p) return false;
    recordPlayed(cup, e, fi, p.hg, p.ag, p.pens, HOW.PLAYED, o.base);
  }
  return completeRound(cup, e, o.sim, o.base);
}

export function champion(cup) {
  return cup.round >= ROUNDS && cup.results[5] && cup.results[5][0] ? tieWinner(cup.results[5][0]) : -1;
}

const STAGE_OUT = ['OUT IN THE GROUP STAGE', 'OUT IN THE QUARTER-FINAL', 'OUT IN THE SEMI-FINAL', 'RUNNERS-UP'];
const STAGE_IN = ['IN THE GROUP STAGE', 'IN THE QUARTER-FINALS', 'IN THE SEMI-FINALS', 'IN THE FINAL'];
// How far a club got: stage 0 groups, 1 QF, 2 SF, 3 final, 4 won the cup; out = knocked out.
export function finishOf(cup, c) {
  let stage = 0;
  for (let r = 3; r < ROUNDS; r++) {
    const fx = r < cup.round ? cup.results[r].map(x => [x.h, x.a]) : r === cup.round ? fixtures(cup, r) : [];
    if (!fx.some(f => f[0] === c || f[1] === c)) break;
    stage = r - 2;
    if (r < cup.round) {
      const x = cup.results[r].find(y => y.h === c || y.a === c);
      if (tieWinner(x) !== c) return { stage, out: true, text: STAGE_OUT[stage] };
      if (r === 5) return { stage: 4, out: false, text: 'CHAMPIONS' };
    }
  }
  if (stage === 0 && cup.round >= 3) return { stage, out: true, text: STAGE_OUT[0] };
  return { stage, out: false, text: STAGE_IN[stage] };
}

// ---- encode / decode / storage ------------------------------------------------------------------
export function encodeCup(cup) { return JSON.stringify(cup); }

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
function perm16(a) {
  need(Array.isArray(a) && a.length === N_CLUBS);
  const seen = new Set();
  for (const x of a) { int(x, 0, N_CLUBS - 1); need(!seen.has(x)); seen.add(x); }
}
function checkResult(cup, x, f, round) {
  keys(x, ['h', 'a', 'hg', 'ag', 'pens', 'how']);
  need(x.h === f[0] && x.a === f[1]);
  int(x.hg, 0, 99); int(x.ag, 0, 99);
  if (isKo(round) && x.hg === x.ag) need(goodPens(x.pens));
  else need(x.pens === null);
  int(x.how, 0, 3);
  need(isHumanFixture(cup, f) ? x.how >= 1 : x.how === 0);
}

function check(c) {
  keys(c, ['v', 'seed', 'kind', 'clubs', 'diff', 'groups', 'coin', 'round', 'results', 'cur', 'live']);
  need(c.v === 1);
  need(Number.isInteger(c.seed) && c.seed !== 0 && c.seed >= -2147483648 && c.seed <= 2147483647);
  need(KINDS.indexOf(c.kind) >= 0);
  need(Array.isArray(c.clubs) && c.clubs.length === 2 && isClub(c.clubs[0]));
  if (c.kind === 'vs') need(isClub(c.clubs[1]) && c.clubs[1] !== c.clubs[0]);
  else need(c.clubs[1] === -1);
  int(c.diff, 0, Teams.LEVELS.length - 1);
  need(Array.isArray(c.groups) && c.groups.length === 4);
  for (const g of c.groups) need(Array.isArray(g) && g.length === 4);
  perm16([].concat(c.groups[0], c.groups[1], c.groups[2], c.groups[3]));
  if (c.kind === 'vs') need(groupOf(c.groups, c.clubs[0]) !== groupOf(c.groups, c.clubs[1]));
  perm16(c.coin);
  int(c.round, 0, ROUNDS);
  need(Array.isArray(c.results) && c.results.length === c.round);
  // each stored round against the fixtures that follow from the rounds before it
  const t = { kind: c.kind, clubs: c.clubs, groups: c.groups, coin: c.coin, results: [], round: 0, cur: [] };
  for (let r = 0; r < c.round; r++) {
    const fx = fixtures(t, r), R = c.results[r];
    need(Array.isArray(R) && R.length === FIX_N[r] && fx.length === FIX_N[r]);
    for (let fi = 0; fi < fx.length; fi++) checkResult(t, R[fi], fx[fi], r);
    t.results.push(R);
    t.round = r + 1;
  }
  need(Array.isArray(c.cur));
  if (c.round === ROUNDS) {
    need(c.cur.length === 0);
    need(c.live === -1);
    return;
  }
  const fx = fixtures(t, c.round);
  need(c.cur.length === fx.length && fx.length === FIX_N[c.round]);
  for (let fi = 0; fi < fx.length; fi++) if (c.cur[fi] !== null) checkResult(t, c.cur[fi], fx[fi], c.round);
  need(Number.isInteger(c.live));
  if (c.live !== -1) {
    int(c.live, 0, fx.length - 1);
    need(c.cur[c.live] === null && isHumanFixture(t, fx[c.live]));
  }
}

export function decodeCup(text) {
  try {
    if (typeof text !== 'string' || text.length > 100000) return null;
    const c = JSON.parse(text);
    check(c);
    return c;
  } catch (err) {
    return null;
  }
}

function cupKey(key) { return key === NATIONS_KEY ? NATIONS_KEY : TOURNAMENT_KEY; }

export function loadCup(storage, key) {
  try {
    if (storage) {
      const s = storage.getItem(cupKey(key));
      if (typeof s === 'string') return decodeCup(s);
    }
  } catch (err) { /* no cup */ }
  return null;
}

export function storeCup(storage, cup, key) {
  try {
    if (!storage) return false;
    storage.setItem(cupKey(key), encodeCup(cup));
    return true;
  } catch (err) { return false; }
}
