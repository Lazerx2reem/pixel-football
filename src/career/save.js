// Career mode: save slot (spec 5.9). Pure; never logs; decode never throws.
//
// API:
//   SAVE_KEY = 'floodlight-fives.career.v1'
//   encode(state) -> string
//   decode(string) -> state | null    full validation; `table` is recomputed from `results`
//   load(storage) -> state | null     storage = window.localStorage (or any getItem/setItem)
//   store(storage, state) -> boolean
//   erase(storage) -> boolean

import { LOOKS, ROUND_KIND, ROUNDS, SEASONS, SQUAD } from './data.js';
import { XP_PER_POINT } from './model.js';
import { leagueFromSeats, computeTable, tieWinner, roundFixtures } from './schedule.js';
import { MONEY_MAX, NEWS_MAX, NEWS_LEN, validSurname } from './flow.js';

export const SAVE_KEY = 'floodlight-fives.career.v1';

export function encode(state) { return JSON.stringify(state); }

export function load(storage) {
  try {
    if (!storage) return null;
    const s = storage.getItem(SAVE_KEY);
    return typeof s === 'string' ? decode(s) : null;
  } catch (e) { return null; }
}

export function store(storage, state) {
  try {
    if (!storage) return false;
    storage.setItem(SAVE_KEY, encode(state));
    return true;
  } catch (e) { return false; }
}

export function erase(storage) {
  try { if (!storage) return false; storage.removeItem(SAVE_KEY); return true; } catch (e) { return false; }
}

export function decode(text) {
  try {
    if (typeof text !== 'string' || text.length > 4000000) return null;
    const s = JSON.parse(text);
    check(s);
    s.table = computeTable(s.results);
    return s;
  } catch (e) {
    return null;
  }
}

// ---- validation -------------------------------------------------------------------------
const BAD = { bad: true };
function fail() { throw BAD; }
function need(c) { if (!c) fail(); }
function isObj(x) { return x !== null && typeof x === 'object' && !Array.isArray(x); }
function obj(x, keys) {
  need(isObj(x));
  const k = Object.keys(x);
  need(k.length === keys.length);
  for (const key of keys) need(Object.prototype.hasOwnProperty.call(x, key));
  return x;
}
function int(x, lo, hi) { need(Number.isInteger(x) && x >= lo && x <= hi); return x; }
function int32(x) { need(Number.isInteger(x) && (x | 0) === x); return x; }
function str(x, min, max) {
  need(typeof x === 'string' && x.length >= min && x.length <= max);
  for (let i = 0; i < x.length; i++) { const c = x.charCodeAt(i); need(c >= 32 && c <= 95); }
  return x;
}
function arr(x, min, max) { need(Array.isArray(x) && x.length >= min && x.length <= max); return x; }
function oneOf(x, list) { need(list.indexOf(x) >= 0); return x; }
function pair(x, lo, hi) { arr(x, 2, 2); int(x[0], lo, hi); int(x[1], lo, hi); return x; }
const COUNT = 9999;
const RAT = 99999;

const TOP = ['v', 'seed', 'rng', 'mode', 'difficulty', 'season', 'round', 'phase', 'live', 'window',
  'userClub', 'proId', 'clubs', 'players', 'freeAgents', 'seats', 'league', 'cup', 'results', 'table',
  'bids', 'offers', 'objective', 'news', 'history', 'review', 'pro', 'report', 'autoRotate', 'ledger'];
const PKEYS = ['id', 'first', 'name', 'age', 'pos', 'pac', 'sho', 'pas', 'def', 'gk', 'pot', 'look',
  'fit', 'club', 's', 'c', 'val'];

function checkPlayer(p, i) {
  obj(p, PKEYS);
  need(p.id === i);
  str(p.first, 1, 12); str(p.name, 1, 12);
  int(p.age, 15, 50); int(p.pos, 0, 2);
  for (const k of ['pac', 'sho', 'pas', 'def', 'gk', 'pot']) int(p[k], 1, 99);
  int(p.look, 0, LOOKS.length - 1); int(p.fit, 0, 100); int(p.club, -2, 7);
  obj(p.s, ['apps', 'goals', 'assists', 'rat', 'cs', 'saves']);
  int(p.s.apps, 0, COUNT); int(p.s.goals, 0, COUNT); int(p.s.assists, 0, COUNT);
  int(p.s.rat, 0, RAT); int(p.s.cs, 0, COUNT); int(p.s.saves, 0, COUNT);
  obj(p.c, ['apps', 'goals', 'assists', 'rat']);
  int(p.c.apps, 0, COUNT); int(p.c.goals, 0, COUNT); int(p.c.assists, 0, COUNT); int(p.c.rat, 0, RAT);
  int(p.val, 0, MONEY_MAX);
}

function checkGoal(g, np) {
  obj(g, ['t', 'pid', 'aid', 'min', 'og']);
  int(g.t, 0, 1); int(g.pid, -1, np - 1); int(g.aid, -1, np - 1); int(g.min, 1, 90); int(g.og, 0, 1);
}

function checkGoals(goals, hg, ag, np) {
  arr(goals, 0, 64);
  let n0 = 0, n1 = 0;
  for (const g of goals) { checkGoal(g, np); if (g.t === 0) n0++; else n1++; }
  need(n0 <= hg && n1 <= ag);
}

function checkPens(pens, kind, hg, ag) {
  if (kind !== 'L' && hg === ag) { pair(pens, 0, 99); need(pens[0] !== pens[1]); }
  else need(pens === null);
}

function checkAward(a, np, withGoals) {
  if (a === null) return;
  if (withGoals) { obj(a, ['pid', 'name', 'club', 'goals']); int(a.goals, 0, COUNT); }
  else { obj(a, ['pid', 'name', 'club', 'rat', 'apps']); int(a.rat, 0, 100); int(a.apps, 0, COUNT); }
  int(a.pid, 0, np - 1); str(a.name, 1, 16); int(a.club, -2, 7);
}

function partition8(pairs, n) {
  arr(pairs, n, n);
  const seen = [];
  for (const p of pairs) {
    pair(p, 0, 7);
    need(p[0] !== p[1] && seen.indexOf(p[0]) < 0 && seen.indexOf(p[1]) < 0);
    seen.push(p[0], p[1]);
  }
}

function same(a, b) { return JSON.stringify(a) === JSON.stringify(b); }

function check(s) {
  obj(s, TOP);
  need(s.v === 1);
  int32(s.seed); int32(s.rng);
  oneOf(s.mode, ['manager', 'player']);
  int(s.difficulty, 0, 2);
  int(s.season, 1, SEASONS);
  int(s.round, 0, ROUNDS);
  oneOf(s.phase, ['season', 'review', 'done']);
  int(s.live, 0, 1); int(s.window, 0, 1);
  int(s.userClub, 0, 7);
  int(s.autoRotate, 0, 1);
  // season money counters of the user's club (season review reconciliation)
  obj(s.ledger, ['start', 'gate', 'tin', 'tout']);
  int(s.ledger.start, 0, MONEY_MAX); int(s.ledger.gate, 0, MONEY_MAX);
  int(s.ledger.tin, 0, MONEY_MAX); int(s.ledger.tout, 0, MONEY_MAX);
  const manager = s.mode === 'manager';

  // players
  arr(s.players, 1, 5000);
  const np = s.players.length;
  s.players.forEach(checkPlayer);
  if (manager) need(s.proId === -1); else int(s.proId, 0, np - 1);

  // clubs and membership
  arr(s.clubs, 8, 8);
  const owner = new Array(np).fill(-3);
  s.clubs.forEach((c, i) => {
    obj(c, ['id', 'budget', 'tactic', 'lineup', 'squad']);
    need(c.id === i);
    int(c.budget, 0, MONEY_MAX); int(c.tactic, 0, 2);
    arr(c.squad, SQUAD.MIN, SQUAD.MAX);
    let gk = 0;
    for (const pid of c.squad) {
      int(pid, 0, np - 1);
      need(owner[pid] === -3);
      owner[pid] = i;
      need(s.players[pid].club === i);
      if (s.players[pid].pos === 0) gk++;
    }
    need(gk >= 1 && c.squad.length - gk >= 5);
    arr(c.lineup, 5, 5);
    for (let k = 0; k < 5; k++) {
      int(c.lineup[k], 0, np - 1);
      need(owner[c.lineup[k]] === i && c.lineup.indexOf(c.lineup[k]) === k);
    }
  });
  arr(s.freeAgents, 0, 1000);
  for (const pid of s.freeAgents) {
    int(pid, 0, np - 1);
    need(owner[pid] === -3);
    owner[pid] = -1;
    need(s.players[pid].club === -1);
  }
  for (let i = 0; i < np; i++) need(owner[i] === -3 ? s.players[i].club === -2 : s.players[i].club === owner[i]);

  // phase / round
  if (s.phase === 'season') need(s.round <= ROUNDS - 1);
  else need(s.round === ROUNDS);
  if (s.phase === 'done') need(s.season === SEASONS);
  if (s.window === 1) need(s.phase === 'season' && (s.round === 0 || s.round === 8));
  if (s.live === 1) need(s.phase === 'season');

  // calendar
  arr(s.seats, 8, 8);
  for (let k = 0; k < 8; k++) { int(s.seats[k], 0, 7); need(s.seats.indexOf(s.seats[k]) === k); }
  arr(s.league, 14, 14);
  for (const day of s.league) partition8(day, 4);
  need(same(s.league, leagueFromSeats(s.seats)));
  obj(s.cup, ['qf', 'sf', 'f']);
  partition8(s.cup.qf, 4);
  arr(s.cup.sf, 2, 2);
  arr(s.results, s.round, s.round);
  need(s.results.length === s.round);
  // results and cup progress, round by round
  const realSf = s.cup.sf, realF = s.cup.f;
  s.cup.sf = [null, null]; s.cup.f = null;
  for (let r = 0; r < s.results.length; r++) {
    const kind = ROUND_KIND[r];
    const fx = roundFixtures(s, r);
    const res = arr(s.results[r], fx.length, fx.length);
    need(fx.length > 0);
    res.forEach((x, i) => {
      obj(x, ['h', 'a', 'hg', 'ag', 'pens', 'goals']);
      need(x.h === fx[i][0] && x.a === fx[i][1]);
      int(x.hg, 0, 99); int(x.ag, 0, 99);
      checkPens(x.pens, kind, x.hg, x.ag);
      checkGoals(x.goals, x.hg, x.ag, np);
    });
    if (kind === 'QF') s.cup.sf = [[tieWinner(res[0]), tieWinner(res[1])], [tieWinner(res[2]), tieWinner(res[3])]];
    if (kind === 'SF') s.cup.f = [tieWinner(res[0]), tieWinner(res[1])];
  }
  need(same(realSf, s.cup.sf) && same(realF, s.cup.f));
  s.cup.sf = realSf; s.cup.f = realF;
  need(s.table !== undefined);

  // bids and offers
  arr(s.bids, 0, SQUAD.MAX);
  if (s.bids.length) need(manager && s.window === 1);
  const bp = [], bc = [];
  for (const b of s.bids) {
    obj(b, ['pid', 'club', 'fee']);
    int(b.pid, 0, np - 1); int(b.club, 0, 7); int(b.fee, 0, MONEY_MAX);
    need(owner[b.pid] === s.userClub && b.club !== s.userClub && s.players[b.pid].id !== s.proId);
    need(bp.indexOf(b.pid) < 0 && bc.indexOf(b.club) < 0);
    bp.push(b.pid); bc.push(b.club);
  }
  arr(s.offers, 0, 3);
  if (s.offers.length) need(s.phase === 'review' && s.season < SEASONS);
  const oc = [];
  for (const o of s.offers) {
    obj(o, ['club', 'kind', 'wage']);
    int(o.club, 0, 7); int(o.wage, 0, MONEY_MAX);
    oneOf(o.kind, [manager ? 'job' : 'transfer']);
    need(o.club !== s.userClub && oc.indexOf(o.club) < 0);
    oc.push(o.club);
  }

  // objective, news
  if (manager) {
    obj(s.objective, ['kind', 'target', 'text']);
    oneOf(s.objective.kind, ['league']); oneOf(s.objective.target, [2, 4, 6, 7]); str(s.objective.text, 1, 30);
  } else need(s.objective === null);
  arr(s.news, 0, NEWS_MAX);
  for (const n of s.news) str(n, 0, NEWS_LEN);

  // history
  arr(s.history, 0, SEASONS);
  need(s.history.length === s.season - 1 + (s.phase === 'season' ? 0 : 1));
  s.history.forEach((h, i) => {
    obj(h, ['season', 'club', 'pos', 'wonLeague', 'wonCup', 'cupRound', 'objective', 'topScorer', 'best', 'pro']);
    need(h.season === i + 1);
    int(h.club, 0, 7); int(h.pos, 1, 8); int(h.wonLeague, 0, 1); int(h.wonCup, 0, 1); int(h.cupRound, 1, 4);
    need(h.wonLeague === (h.pos === 1 ? 1 : 0) && h.wonCup === (h.cupRound === 4 ? 1 : 0));
    if (manager) {
      obj(h.objective, ['kind', 'target', 'met']);
      oneOf(h.objective.kind, ['league']); oneOf(h.objective.target, [2, 4, 6, 7]); int(h.objective.met, 0, 1);
      need(h.pro === null);
    } else {
      need(h.objective === null);
      obj(h.pro, ['apps', 'goals', 'assists', 'rat', 'ovr', 'targetMet']);
      int(h.pro.apps, 0, COUNT); int(h.pro.goals, 0, COUNT); int(h.pro.assists, 0, COUNT);
      int(h.pro.rat, 0, 100); int(h.pro.ovr, 1, 99); int(h.pro.targetMet, 0, 1);
    }
    checkAward(h.topScorer, np, true); checkAward(h.best, np, false);
  });

  // review
  if (s.phase === 'review') {
    const r = obj(s.review, ['dev', 'retired', 'prize', 'budgetDelta', 'bonusPoints', 'awards',
      'budgetStart', 'gate', 'transfersIn', 'transfersOut']);
    int(r.budgetStart, 0, MONEY_MAX); int(r.gate, 0, MONEY_MAX);
    int(r.transfersIn, 0, MONEY_MAX); int(r.transfersOut, 0, MONEY_MAX);
    need(r.budgetStart === s.ledger.start && r.gate === s.ledger.gate &&
      r.transfersIn === s.ledger.tin && r.transfersOut === s.ledger.tout);
    arr(r.dev, 0, 20);
    for (const d of r.dev) { obj(d, ['pid', 'd']); int(d.pid, 0, np - 1); int(d.d, -99, 99); }
    arr(r.retired, 0, 200);
    for (const x of r.retired) {
      obj(x, ['name', 'pos', 'age', 'club', 'newPid']);
      str(x.name, 1, 16); int(x.pos, 0, 2); int(x.age, 15, 51); int(x.club, -1, 7); int(x.newPid, -1, np - 1);
    }
    int(r.prize, 0, MONEY_MAX); int(r.budgetDelta, 0, MONEY_MAX); int(r.bonusPoints, 0, 99);
    obj(r.awards, ['topScorer', 'best']);
    checkAward(r.awards.topScorer, np, true); checkAward(r.awards.best, np, false);
  } else need(s.review === null);

  // pro
  if (manager) need(s.pro === null);
  else {
    const pr = obj(s.pro, ['xp', 'points', 'earned', 'earnings', 'wage', 'target']);
    int(pr.xp, 0, XP_PER_POINT - 1); int(pr.points, 0, COUNT); int(pr.earned, 0, COUNT);
    int(pr.earnings, 0, MONEY_MAX); int(pr.wage, 0, MONEY_MAX);
    obj(pr.target, ['kind', 'value']);
    oneOf(pr.target.kind, ['goals', 'rating']); int(pr.target.value, 0, 999);
    const p = s.players[s.proId];
    need(p.club === s.userClub && (p.pos === 1 || p.pos === 2) && validSurname(p.name));
    need(s.clubs[s.userClub].lineup.indexOf(s.proId) === (p.pos === 2 ? 3 : 2));
  }

  // report
  if (s.report !== null) checkReport(s.report, np);
}

function checkReport(r, np) {
  obj(r, ['season', 'round', 'label', 'kind', 'fixture', 'results', 'pos', 'gate', 'xp', 'points', 'wage', 'news']);
  int(r.season, 1, SEASONS); int(r.round, 0, ROUNDS - 1); str(r.label, 1, 4);
  oneOf(r.kind, ['L', 'QF', 'SF', 'F']);
  need(r.kind === ROUND_KIND[r.round]);
  arr(r.results, 1, 4);
  for (const x of r.results) {
    obj(x, ['h', 'a', 'hg', 'ag', 'pens']);
    int(x.h, 0, 7); int(x.a, 0, 7); int(x.hg, 0, 99); int(x.ag, 0, 99);
    checkPens(x.pens, r.kind, x.hg, x.ag);
  }
  int(r.pos, 1, 8); int(r.gate, 0, MONEY_MAX); int(r.xp, 0, 999); int(r.points, 0, 99);
  int(r.wage, 0, MONEY_MAX);
  arr(r.news, 0, 16);
  for (const n of r.news) str(n, 0, NEWS_LEN);
  if (r.fixture !== null) {
    const f = obj(r.fixture, ['fi', 'home', 'away', 'hg', 'ag', 'pens', 'human', 'played', 'simFrom', 'goals', 'shots', 'saves', 'pids', 'ratings']);
    int(f.fi, 0, 3); int(f.home, 0, 7); int(f.away, 0, 7); need(f.home !== f.away);
    int(f.hg, 0, 99); int(f.ag, 0, 99);
    checkPens(f.pens, r.kind, f.hg, f.ag);
    int(f.human, 0, 1); int(f.played, 0, 2);
    if (f.played === 2) int(f.simFrom, 0, 90); else need(f.simFrom === 0);
    checkGoals(f.goals, f.hg, f.ag, np);
    pair(f.shots, 0, COUNT); pair(f.saves, 0, COUNT);
    arr(f.pids, 10, 10); for (const pid of f.pids) int(pid, 0, np - 1);
    arr(f.ratings, 10, 10); for (const x of f.ratings) int(x, 30, 100);
  }
}
