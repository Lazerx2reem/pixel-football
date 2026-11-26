// Career mode: calendar, league table, cup draw and shoot-outs (spec 5.5, 5.7).
// Pure and deterministic. Randomness only through a passed Rng; nothing runs at import time
// except building constant tables.
//
// API:
//   LEAGUE_DAYS: [7][4] seat pairs [home, away] of the first half (spec 5.5)
//   leagueDay(round) -> 0..13 for a league round, -1 for a cup round
//   drawSeats(rng) -> [8] club ids by seat (seats[k] = club sitting at seat k)
//   leagueFromSeats(seats) -> [14][4][h, a] club ids; days 7..13 mirror days 0..6
//   drawCup(rng) -> { qf: [4][h, a], sf: [null, null], f: null }
//   roundFixtures(state, round) -> [[h, a], ...] (4 league / 4 QF / 2 SF / 1 F; [] if not drawn yet)
//   tieWinner(result) -> club id that goes through (score, then shoot-out)
//   cupAfterRound(cup, round, roundResults) -> sets cup.sf after the QF round, cup.f after the SF round
//   matchSeed(seed, season, round, fi) -> int32 != 0, independent of the career rng
//   shootout(seed, takersH, keeperH, takersA, keeperA) -> [h, a] (h !== a); takers = 5 sho
//            values in kick order, keeper = gk value of the keeper facing them
//   emptyTable() -> [8] { p, w, d, l, gf, ga, pts }   (index = club id)
//   addToTable(table, h, a, hg, ag)
//   computeTable(results) -> table from the league rounds in results
//   standings(table) -> [8] club ids: points, goal difference, goals for, then club id

import { Rng } from '../sim/rng.js';
import { ROUND_KIND } from './data.js';

export const LEAGUE_DAYS = [
  [[0, 7], [1, 6], [2, 5], [3, 4]],
  [[7, 1], [0, 2], [6, 3], [4, 5]],
  [[7, 2], [3, 1], [4, 0], [5, 6]],
  [[3, 7], [2, 4], [1, 5], [6, 0]],
  [[7, 4], [5, 3], [6, 2], [0, 1]],
  [[5, 7], [4, 6], [3, 0], [1, 2]],
  [[6, 7], [0, 5], [1, 4], [2, 3]],
];

const DAY_OF_ROUND = [];
{
  let d = 0;
  for (let r = 0; r < ROUND_KIND.length; r++) DAY_OF_ROUND.push(ROUND_KIND[r] === 'L' ? d++ : -1);
}
export function leagueDay(round) {
  return round >= 0 && round < DAY_OF_ROUND.length ? DAY_OF_ROUND[round] : -1;
}

function shuffle8(rng) {
  const a = [0, 1, 2, 3, 4, 5, 6, 7];
  for (let i = 7; i > 0; i--) {
    const j = Math.floor(rng.next() * (i + 1));
    const t = a[i]; a[i] = a[j]; a[j] = t;
  }
  return a;
}

export function drawSeats(rng) { return shuffle8(rng); }

export function leagueFromSeats(seats) {
  const first = LEAGUE_DAYS.map(day => day.map(([h, a]) => [seats[h], seats[a]]));
  const second = first.map(day => day.map(([h, a]) => [a, h]));
  return first.concat(second);
}

export function drawCup(rng) {
  const o = shuffle8(rng);
  return { qf: [[o[0], o[1]], [o[2], o[3]], [o[4], o[5]], [o[6], o[7]]], sf: [null, null], f: null };
}

export function roundFixtures(state, round) {
  const kind = ROUND_KIND[round];
  if (kind === 'L') return state.league[leagueDay(round)];
  if (kind === 'QF') return state.cup.qf;
  if (kind === 'SF') return state.cup.sf.every(x => x) ? state.cup.sf : [];
  if (kind === 'F') return state.cup.f ? [state.cup.f] : [];
  return [];
}

export function tieWinner(r) {
  if (r.hg !== r.ag) return r.hg > r.ag ? r.h : r.a;
  return r.pens && r.pens[0] > r.pens[1] ? r.h : r.a;
}

export function cupAfterRound(cup, round, res) {
  const kind = ROUND_KIND[round];
  if (kind === 'QF') {
    cup.sf = [[tieWinner(res[0]), tieWinner(res[1])], [tieWinner(res[2]), tieWinner(res[3])]];
  } else if (kind === 'SF') {
    cup.f = [tieWinner(res[0]), tieWinner(res[1])];
  }
}

// Integer hash (murmur3 finaliser over a few mixed words).
function fmix(h) {
  h ^= h >>> 16; h = Math.imul(h, 0x85ebca6b);
  h ^= h >>> 13; h = Math.imul(h, 0xc2b2ae35);
  h ^= h >>> 16;
  return h | 0;
}
export function matchSeed(seed, season, round, fi) {
  let h = fmix((seed | 0) ^ 0x2545f491);
  h = fmix(h ^ Math.imul(season + 1, 0x9e3779b1));
  h = fmix(h ^ Math.imul(round + 1, 0x7feb352d));
  h = fmix(h ^ Math.imul(fi + 1, 0x846ca68b));
  return h || 1;
}

export function shootout(seed, takersH, keeperH, takersA, keeperA) {
  const rng = new Rng(seed ^ 0x5bd1e995);
  const chance = (sho, gk) => {
    const p = 0.75 + (sho - gk) / 200;
    return p < 0.55 ? 0.55 : p > 0.92 ? 0.92 : p;
  };
  const kick = (takers, keeper, k) => (rng.next() < chance(takers[k % 5], keeper) ? 1 : 0);
  let h = 0, a = 0;
  for (let k = 0; k < 5; k++) {
    h += kick(takersH, keeperA, k);
    if (h > a + (5 - k) || a > h + (4 - k)) return [h, a];
    a += kick(takersA, keeperH, k);
    if (h > a + (4 - k) || a > h + (4 - k)) return [h, a];
  }
  for (let k = 5; k < 15; k++) {
    const kh = kick(takersH, keeperA, k), ka = kick(takersA, keeperH, k);
    h += kh; a += ka;
    if (kh !== ka) return [h, a];
  }
  if (rng.next() < 0.5) h++; else a++;
  return [h, a];
}

export function emptyTable() {
  const t = [];
  for (let i = 0; i < 8; i++) t.push({ p: 0, w: 0, d: 0, l: 0, gf: 0, ga: 0, pts: 0 });
  return t;
}

export function addToTable(table, h, a, hg, ag) {
  const H = table[h], A = table[a];
  H.p++; A.p++; H.gf += hg; H.ga += ag; A.gf += ag; A.ga += hg;
  if (hg > ag) { H.w++; A.l++; H.pts += 3; }
  else if (hg < ag) { A.w++; H.l++; A.pts += 3; }
  else { H.d++; A.d++; H.pts++; A.pts++; }
}

export function computeTable(results) {
  const t = emptyTable();
  for (let r = 0; r < results.length; r++) {
    if (ROUND_KIND[r] !== 'L') continue;
    for (const x of results[r]) addToTable(t, x.h, x.a, x.hg, x.ag);
  }
  return t;
}

export function standings(table) {
  const ids = [0, 1, 2, 3, 4, 5, 6, 7];
  ids.sort((x, y) => {
    const a = table[x], b = table[y];
    return (b.pts - a.pts) || ((b.gf - b.ga) - (a.gf - a.ga)) || (b.gf - a.gf) || (x - y);
  });
  return ids;
}
