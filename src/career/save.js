// Career mode: save slot (spec 5.9). Pure; never logs; decode never throws.
// Format v2 (Phase 4: injuries, bans, contracts, the academy). A v1 save is upgraded on load:
// the new fields get their defaults BEFORE the strict check (no rng use), then v = 2.
// A save from before the story (docs/specs/career-story.md) gets an empty one the same way,
// and one with the first version of it (story.v 1, v34.1) is filled up to story.v 2.
//
// API:
//   SAVE_KEY = 'floodlight-fives.career.v1'   (the key stays; the stored object's v is 2)
//   UNSEEN_KEY = 'floodlight-fives.career.unseen'   '1' while a committed match's report has
//                                     not been shown (src/career/ui.js); kept beside the save
//   SAVE_V = 2
//   encode(state) -> string
//   decode(string) -> state | null    full validation; `table` is recomputed from `results`
//   upgradeV1(object) -> object       fills the v2 defaults into a parsed v1 save (throws on
//                                     anything that is not v1-shaped; decode turns that into null)
//   load(storage) -> state | null     storage = window.localStorage (or any getItem/setItem)
//   store(storage, state) -> boolean
//   erase(storage) -> boolean

import { LOOKS, ROUND_KIND, ROUNDS, SEASONS, SQUAD } from './data.js';
import { XP_PER_POINT } from './model.js';
import { leagueFromSeats, computeTable, tieWinner, roundFixtures } from './schedule.js';
import { MONEY_MAX, NEWS_MAX, NEWS_LEN, REPORT_NEWS_MAX, validSurname } from './flow.js';
import { EXTRAS, initialCon } from './extras.js';
import { ensure, DUE_MAX, HELD_ROUNDS, RUN_MAX } from './story.js';
import {
  AWARD_N, SHELF_MAX, SCENE_N, SCENE, FX_LIMIT, XP_CAP, INBOX_MAX, BOOK_MAX, QUEUE_MAX, ARGS, ARG_MAX, ID_MAX, PAGE_MAX,
} from './story_defs.js';

export const SAVE_KEY = 'floodlight-fives.career.v1';
export const UNSEEN_KEY = 'floodlight-fives.career.unseen';
export const SAVE_V = 2;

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
    if (isObj(s) && s.v === 1) upgradeV1(s);
    if (isObj(s)) ensure(s);                 // (does nothing to a story of this version, or to junk)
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
  'bids', 'offers', 'objective', 'news', 'history', 'review', 'pro', 'report', 'autoRotate', 'ledger', 'academy', 'story'];
const PKEYS = ['id', 'first', 'name', 'age', 'pos', 'pac', 'sho', 'pas', 'def', 'gk', 'pot', 'look',
  'fit', 'club', 's', 'c', 'val', 'inj', 'ban', 'book', 'con'];
const TOP_V1 = TOP.filter(k => k !== 'academy' && k !== 'story');
const PKEYS_V1 = PKEYS.slice(0, 17);
const REVIEW_KEYS = ['dev', 'retired', 'prize', 'budgetDelta', 'bonusPoints', 'awards',
  'budgetStart', 'gate', 'transfersIn', 'transfersOut', 'renewals'];

// v1 -> v2: every v1 key must be there and no v2 key yet; the defaults are inj 0, ban 0,
// book 0, con initialCon(seed, id) (a hash: no rng draw, so loading never moves the career
// rng), ledger fees / academy 0, academy level 1 with no prospects, no pending renewals.
export function upgradeV1(s) {
  obj(s, TOP_V1);
  int32(s.seed);
  arr(s.players, 1, 5000);
  s.players.forEach((p, i) => {
    obj(p, PKEYS_V1);
    p.inj = 0; p.ban = 0; p.book = 0; p.con = initialCon(s.seed, i);
  });
  obj(s.ledger, ['start', 'gate', 'tin', 'tout']);
  s.ledger.fees = 0; s.ledger.academy = 0;
  if (s.review !== null) { obj(s.review, REVIEW_KEYS.slice(0, 10)); s.review.renewals = []; }
  s.academy = { level: 1, prospects: [] };
  s.v = SAVE_V;
  return s;
}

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
  int(p.inj, 0, 4); int(p.ban, 0, EXTRAS.banRed); int(p.book, 0, EXTRAS.bookLimit - 1); int(p.con, 0, EXTRAS.conMax);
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
  need(s.v === SAVE_V);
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
  obj(s.ledger, ['start', 'gate', 'tin', 'tout', 'fees', 'academy']);
  int(s.ledger.start, 0, MONEY_MAX); int(s.ledger.gate, 0, MONEY_MAX);
  int(s.ledger.tin, 0, MONEY_MAX); int(s.ledger.tout, 0, MONEY_MAX);
  int(s.ledger.fees, 0, MONEY_MAX); int(s.ledger.academy, 0, MONEY_MAX);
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
    const r = obj(s.review, REVIEW_KEYS);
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
    // contracts waiting for RENEW / RELEASE: the manager's own players on 0 seasons
    arr(r.renewals, 0, SQUAD.MAX);
    if (r.renewals.length) need(manager && s.season < SEASONS);
    const rp = [];
    for (const x of r.renewals) {
      obj(x, ['pid', 'fee']);
      int(x.pid, 0, np - 1); int(x.fee, 0, MONEY_MAX);
      need(owner[x.pid] === s.userClub && s.players[x.pid].con === 0 && rp.indexOf(x.pid) < 0);
      rp.push(x.pid);
    }
  } else need(s.review === null);
  // every player at a club has a contract, except those waiting in the renewals
  const pending = s.phase === 'review' ? s.review.renewals.map(x => x.pid) : [];
  for (let i = 0; i < np; i++) if (owner[i] >= 0 && s.players[i].con === 0) need(pending.indexOf(i) >= 0);

  // academy: level 1..3 (manager); this summer's prospects wait outside every squad
  obj(s.academy, ['level', 'prospects']);
  int(s.academy.level, 1, EXTRAS.academyMax);
  arr(s.academy.prospects, 0, EXTRAS.prospects);
  if (!manager) need(s.academy.level === 1);
  if (s.academy.prospects.length) need(manager && s.phase === 'review' && s.season < SEASONS);
  const seenPr = [];
  for (const pid of s.academy.prospects) {
    int(pid, 0, np - 1);
    need(owner[pid] === -3 && s.players[pid].club === -2 && seenPr.indexOf(pid) < 0);
    seenPr.push(pid);
  }

  // pro
  if (manager) need(s.pro === null);
  else {
    // the pre-match control choice (docs/specs/career-control.md): a save from before it has
    // none - only the pro himself, as every match was played then
    if (isObj(s.pro) && !Object.prototype.hasOwnProperty.call(s.pro, 'team')) s.pro.team = 0;
    const pr = obj(s.pro, ['xp', 'points', 'earned', 'earnings', 'wage', 'target', 'team']);
    int(pr.team, 0, 1);
    int(pr.xp, 0, XP_PER_POINT - 1); int(pr.points, 0, COUNT); int(pr.earned, 0, COUNT);
    int(pr.earnings, 0, MONEY_MAX); int(pr.wage, 0, MONEY_MAX);
    obj(pr.target, ['kind', 'value']);
    oneOf(pr.target.kind, ['goals', 'rating']); int(pr.target.value, 0, 999);
    const p = s.players[s.proId];
    need(p.club === s.userClub && (p.pos === 1 || p.pos === 2) && validSurname(p.name));
    need(p.inj === 0 && p.ban === 0 && p.book === 0);          // the pro is never injured or banned
    need(s.clubs[s.userClub].lineup.indexOf(s.proId) === (p.pos === 2 ? 3 : 2));
  }

  // report
  if (s.report !== null) checkReport(s.report, np);

  checkStory(s.story, s);
}

// The story (story.js has the shape): ints only, every list bounded.
function checkStory(t, s) {
  obj(t, ['v', 'msgs', 'sent', 'year', 'pages', 'pyear', 'due', 'seen', 'beats', 'book', 'last', 'plast', 'pn', 'xp', 'money', 'run', 'played',
    'rival', 'ron', 'rclub', 'rmate', 'derby', 'month', 'monthly', 'wins', 'shelf', 'speech', 'nclub']);
  need(t.v === 2);
  const args = a => { arr(a, ARGS, ARGS); for (const v of a) int(v, -1, ARG_MAX); };
  const when = (season, round) => { int(season, 1, s.season); int(round, 0, ROUNDS - 1); };
  const ids = (list, max) => { arr(list, 0, max); list.forEach((v, i) => { int(v, 1, max); need(list.indexOf(v) === i); }); };
  const fx = (k, n) => { int(k, 0, 4); if (k === 0) need(n === 0); else int(n, Math.min(0, FX_LIMIT[k][0]), FX_LIMIT[k][1]); };
  ids(t.sent, ID_MAX); ids(t.year, ID_MAX); ids(t.pages, PAGE_MAX); ids(t.pyear, PAGE_MAX);
  arr(t.msgs, 0, INBOX_MAX);
  for (const m of t.msgs) {
    obj(m, ['id', 's', 'r', 'a', 'pick', 'st', 'n', 'bet']);
    int(m.id, 1, ID_MAX); when(m.s, m.r); args(m.a);
    int(m.pick, -1, 1); int(m.st, 0, 3); int(m.n, 0, 1);
    need((m.pick >= 0) === (m.st === 1));                       // a reply picked: answered
    arr(m.bet, 0, 7);
    if (m.bet.length === 0) continue;
    need(m.bet.length === 7 && m.st === 1);
    const [state, left, have, k1, n1, k2, n2] = m.bet;
    int(state, 0, 2); int(left, state === 0 ? 1 : 0, 5); int(have, 0, RUN_MAX);
    fx(k1, n1); fx(k2, n2);
    if (state === 0) need(k1 === 0 && k2 === 0);
  }
  arr(t.due, 0, DUE_MAX);
  for (const d of t.due) {
    arr(d, ARGS + 3, ARGS + 3);
    int(d[0], 1, ID_MAX); args(d.slice(2, 2 + ARGS)); int(d[ARGS + 2], 0, 1);
    int(d[1], 0, d[ARGS + 2] ? HELD_ROUNDS : 6);
  }
  arr(t.seen, SCENE_N, SCENE_N);
  t.seen.forEach((v, id) => int(v, 0, id === 0 ? 0 : id === SCENE.SIGNING || id === SCENE.OFFICE ? 255 : id === SCENE.TROPHY ? 3 : 1));
  arr(t.beats, 0, QUEUE_MAX);
  for (const b of t.beats) {
    arr(b, ARGS + 4, ARGS + 4);
    int(b[0], 1, 3); int(b[1], 1, b[0] === 1 ? SCENE_N - 1 : b[0] === 2 ? PAGE_MAX : SEASONS);
    args(b.slice(2, 2 + ARGS)); when(b[ARGS + 2], b[ARGS + 3]);
    if (b[0] === 3) need(b[1] === b[ARGS + 2]);                 // an awards night: its season
  }
  arr(t.book, 0, BOOK_MAX);
  for (const b of t.book) {
    arr(b, ARGS + 3, ARGS + 3);
    int(b[0], 1, PAGE_MAX); args(b.slice(1, 1 + ARGS)); when(b[ARGS + 1], b[ARGS + 2]);
  }
  const clock = SEASONS * ROUNDS;
  int(t.last, -1, clock); int(t.plast, -1, clock); int(t.pn, 0, PAGE_MAX);
  int(t.xp, 0, XP_CAP);
  // the phone's share of the season's gate money and fees (a manager's; a pro's phone moves none)
  arr(t.money, 2, 2);
  int(t.money[0], 0, s.mode === 'manager' ? s.ledger.gate : 0);
  int(t.money[1], 0, s.mode === 'manager' ? s.ledger.fees : 0);
  arr(t.run, 6, 6); for (const v of t.run) int(v, 0, RUN_MAX);
  int(t.played, 0, 1);
  // the rival: a pro's is a player, a manager's a club
  const pro = s.mode === 'player', np = s.players.length;
  int(t.rival, -1, pro ? np - 1 : 7); need(!pro || t.rival !== s.proId);
  int(t.ron, 0, pro ? 2 : 1); need(t.ron === 0 || t.rival >= 0);
  int(t.rclub, -1, 7); int(t.rmate, 0, pro ? 1 : 0);
  need(pro || (t.rival >= 0) === (t.rclub >= 0));
  arr(t.derby, 2, 2); int(t.derby[0], 0, RUN_MAX); int(t.derby[1], 0, t.derby[0]);
  // the month, the counters, the shelf, the awards night
  arr(t.month, 3, 3); int(t.month[0], 0, ROUNDS); int(t.month[1], 0, COUNT); int(t.month[2], 0, pro ? 100 * ROUNDS : 0);
  int(t.monthly, 0, RUN_MAX); int(t.wins, 0, pro ? 0 : RUN_MAX);
  arr(t.shelf, 0, SHELF_MAX);
  for (const w of t.shelf) { arr(w, 4, 4); int(w[0], 1, AWARD_N - 1); when(w[1], w[2]); int(w[3], 0, ARG_MAX); }
  arr(t.speech, 6, 6);
  int(t.speech[0], 0, s.season); int(t.speech[1], t.speech[0] ? 0 : -1, t.speech[0] ? 2 : -1);
  fx(t.speech[2], t.speech[3]); fx(t.speech[4], t.speech[5]);
  if (!t.speech[0]) need(t.speech[2] === 0 && t.speech[4] === 0);
  arr(t.nclub, 0, 9);
  t.nclub.forEach((x, i) => { arr(x, 2, 2); int(x[0], 0, np - 1); int(x[1], -2, 7); need(t.nclub.findIndex(y => y[0] === x[0]) === i); });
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
  arr(r.news, 0, REPORT_NEWS_MAX);
  for (const n of r.news) str(n, 0, NEWS_LEN);
  if (r.fixture !== null) {
    // substitutions (6.6b): a report from before them has no subs - none were made
    if (isObj(r.fixture) && !Object.prototype.hasOwnProperty.call(r.fixture, 'subs')) r.fixture.subs = [];
    const f = obj(r.fixture, ['fi', 'home', 'away', 'hg', 'ag', 'pens', 'human', 'played', 'simFrom', 'goals', 'shots', 'saves', 'pids', 'ratings', 'subs']);
    int(f.fi, 0, 3); int(f.home, 0, 7); int(f.away, 0, 7); need(f.home !== f.away);
    int(f.hg, 0, 99); int(f.ag, 0, 99);
    checkPens(f.pens, r.kind, f.hg, f.ag);
    int(f.human, 0, 1); int(f.played, 0, 2);
    if (f.played === 2) int(f.simFrom, 0, 90); else need(f.simFrom === 0);
    checkGoals(f.goals, f.hg, f.ag, np);
    pair(f.shots, 0, COUNT); pair(f.saves, 0, COUNT);
    arr(f.pids, 10, 10); for (const pid of f.pids) int(pid, 0, np - 1);
    arr(f.ratings, 10, 10); for (const x of f.ratings) int(x, 30, 100);
    // each sub who came on: his id (not a starter, once), the slot he took, his rating, the minute
    arr(f.subs, 0, 6);
    const seen = [];
    for (const x of f.subs) {
      obj(x, ['pid', 'gi', 'rat', 'min']);
      int(x.pid, 0, np - 1); need(f.pids.indexOf(x.pid) < 0 && seen.indexOf(x.pid) < 0); seen.push(x.pid);
      int(x.gi, 0, 9); int(x.rat, 30, 100); int(x.min, 1, 90);
    }
  }
}
