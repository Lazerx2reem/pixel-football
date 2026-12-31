// Career mode: every state transition (spec 5.7, 5.8). Pure and deterministic: functions
// mutate the state object they are given (plain JSON) and draw randomness only from the
// career stream (`state.rng`) or from per-match seeds. No DOM, no Date, no Math.random.
// Nothing runs at import time except defining things.
//
// API (the career UI is written against exactly this; see also the report):
//   newCareer(opts) -> state (throws Error on invalid opts); previewObjectives(seed)
//   canMove, movePlayer, autoPick(state, clubId), pickBest(state)
//   closeWindow; buyPlayer, sellNow, acceptBid (+ checkBuy, checkSellNow,
//   checkBid, buyPrice, sellNowPrice); swapLineup, setTactic, spendPoint
//   setAutoRotate(state, 0|1), tiredStarters(state) -> count of user starters with fit < 70
//   setControl(state, 0|1), teamControl(state): a pro's played matches, 0 only his own player (lock
//     mode), 1 the whole team (state.pro.team; docs/specs/career-control.md). matchSpec follows it:
//     spec.proSlot (his slot, both ways), spec.lock or spec.keep (createMatch `keep`)
//   matchSpec, matchOpts, summarize, simulate, simulateAsPlayed, abandon, leftProfiles, leftTactics,
//   playRound(state, played, opts?) (opts = { simFrom: minute } -> report.fixture.played 2;
//     opts.pens = [h, a]: the shoot-out the user played, for a level cup tie),
//   recoverLive, endSeason, nextSeason, legacy; objectiveFor, addNews; read helpers below.
//   clubStrength(state, c) = mean slot overall of the CURRENT line-up; bestStrength(state, c) =
//   the same for the club's best five (autoPick on a scratch copy, fitness ignored), which is
//   what objectives, strength ranks and offers use.
//   proTargetMet(state) -> boolean: THE season-target rule (FW goals >= value; DF apps >= 8 and
//   avgRating(s) >= value, i.e. the rounded average the screens show).
//   PEN_ORDER: shoot-out takers by line-up slot.
// Actions never throw: they return { ok: true, why: '' , ...extra } or { ok: false, why }
// (why = short uppercase reason for the UI) and leave the state untouched when refused.

import { Rng } from '../sim/rng.js';
import { createMatch, stepMatch, benchStats, NPERS } from '../sim/match.js';
import { ST, PSTAT, PSTAT_N } from '../sim/defs.js';
import { SUBS } from '../config.js';
import { PEN_ORDER, skipPens } from '../sim/pens.js';
import {
  CLUBS, LOOKS, FIRST_NAMES, fixtureKits, kitSpec, ROUND_LABELS, ROUND_KIND, ROUNDS, SEASONS,
  LEAGUE_PRIZES, CUP_PRIZES, GATE_PER_STAR, PRICE, START_BUDGET_MUL, OBJECTIVE_BONUS_MUL,
  SQUAD, FREE_AGENTS, FITNESS,
} from './data.js';
import {
  overall, slotOverall, effOverall, valueOf, makePlayer, makePro, teamSetup, humanProfile,
  difficultyProfile, matchRating, develop, retires, proXp, XP_PER_POINT, proWage,
  TACTICS_ENABLED, SLOT_POS, tacticOf, slotMods,
} from './model.js';
import {
  drawSeats, leagueFromSeats, drawCup, roundFixtures, cupAfterRound, tieWinner, matchSeed,
  shootout, emptyTable, addToTable, standings,
} from './schedule.js';
import {
  EXTRAS, INJ_WEIGHTS, ACADEMY_POT, injuryChance, unavailable, outFor, initialCon, renewFee,
  academyCost,
} from './extras.js';
import * as STORY from './story.js';

export const MONEY_MAX = 9999999;
export const NEWS_MAX = 40;
export const NEWS_LEN = 52;
export const REPORT_NEWS_MAX = 16;    // a round report's own news lines
export const ATTRS = ['pac', 'sho', 'pas', 'def'];
const MATCH_GUARD = 40000;
const PRO_SLOT = [-1, 2, 3];          // by pro.pos: DF slot 2, FW slot 3
export { PEN_ORDER };                         // shoot-out takers by line-up slot (src/sim/pens.js)
export const TIRED = 70;              // auto-rotation rests starters below this fitness

// ---- small helpers ---------------------------------------------------------------------
function withRng(state, fn) {
  const rng = new Rng(1);
  rng.s = state.rng;
  const r = fn(rng);
  state.rng = rng.s;
  return r;
}
function ri(rng, a, b) { return a + Math.floor(rng.next() * (b - a + 1)); }
const clampi = (v, a, b) => (v < a ? a : v > b ? b : v);
const money = v => clampi(Math.round(v), 0, MONEY_MAX);
const ok = extra => Object.assign({ ok: true, why: '' }, extra || {});
const no = why => ({ ok: false, why });

export function dispName(p) { return `${p.first.charAt(0)}. ${p.name}`; }

function clean(s) {
  let o = '';
  const u = String(s).toUpperCase();
  for (let i = 0; i < u.length && o.length < NEWS_LEN; i++) {
    const c = u.charCodeAt(i);
    o += c >= 32 && c <= 95 ? u[i] : ' ';
  }
  return o;
}
export function addNews(state, line, list) {
  const s = clean(line);
  state.news.push(s);
  while (state.news.length > NEWS_MAX) state.news.shift();
  if (list && list.length < REPORT_NEWS_MAX) list.push(s);
}

function insertSorted(arr, id) {
  let i = arr.length;
  while (i > 0 && arr[i - 1] > id) i--;
  arr.splice(i, 0, id);
}
function removeId(arr, id) {
  const i = arr.indexOf(id);
  if (i >= 0) arr.splice(i, 1);
}

export function isCpu(state, c) { return !(state.mode === 'manager' && c === state.userClub); }
export function proPlayer(state) { return state.proId >= 0 ? state.players[state.proId] : null; }
const isProId = (state, pid) => state.proId >= 0 && pid === state.proId;
// Injured or suspended (Phase 4): never picked, never put in the five (the pro never is).
const isOut = (state, pid) => !isProId(state, pid) && unavailable(state.players[pid]);
// '' when he can play, else 'INJURED' or 'SUSPENDED' (the swap refusal and the news).
export function outWhy(state, pid) {
  if (!validPid(state, pid) || !isOut(state, pid)) return '';
  return state.players[pid].inj > 0 ? 'INJURED' : 'SUSPENDED';
}

export function squadCounts(state, c) {
  let gk = 0, df = 0, fw = 0;
  for (const pid of state.clubs[c].squad) {
    const pos = state.players[pid].pos;
    if (pos === 0) gk++; else if (pos === 1) df++; else fw++;
  }
  return { n: gk + df + fw, gk, df, fw, out: df + fw };
}

export function avgRating(s) { return s.apps > 0 ? Math.round(s.rat / s.apps) : 0; }

// Value of a 25-year-old at a given overall (start budgets, objective bonus).
function valueAt(ovr, age) {
  return valueOf({ pos: 0, gk: ovr, pas: ovr, pac: ovr, sho: ovr, def: ovr, age, pot: ovr });
}

// ---- squad membership: the only writers ---------------------------------------------------
// _move/_retire/_add are the single writers of clubs[].squad, players[].club and freeAgents.
// Money moving in or out of the user's club is also counted in state.ledger (season review).
function _move(state, pid, to, fee) {
  const p = state.players[pid], from = p.club;
  if (from >= 0) {
    removeId(state.clubs[from].squad, pid);
    state.clubs[from].budget = money(state.clubs[from].budget + fee);
    if (from === state.userClub) state.ledger.tin = money(state.ledger.tin + fee);
  } else if (from === -1) removeId(state.freeAgents, pid);
  if (to >= 0) {
    insertSorted(state.clubs[to].squad, pid);
    state.clubs[to].budget = money(state.clubs[to].budget - fee);
    if (to === state.userClub) state.ledger.tout = money(state.ledger.tout + fee);
    keeperJoins(state, to, pid);
  } else insertSorted(state.freeAgents, pid);
  p.club = to;
  if (from >= 0) repair(state, from);
  if (to >= 0) repair(state, to);
}

// noRepair: the caller adds a replacement first and that addition repairs the club.
function _retire(state, pid, noRepair) {
  const p = state.players[pid], from = p.club;
  if (from >= 0) removeId(state.clubs[from].squad, pid);
  else if (from === -1) removeId(state.freeAgents, pid);
  p.club = -2;
  if (from >= 0 && !noRepair) repair(state, from);
}

function _add(state, p) {
  state.players.push(p);
  if (p.club >= 0) {
    insertSorted(state.clubs[p.club].squad, p.id);
    keeperJoins(state, p.club, p.id);
    repair(state, p.club);
  } else insertSorted(state.freeAgents, p.id);
  return p.id;
}

// A keeper joining the manager's club whose slot 0 holds an outfielder goes in goal (the
// outfielder drops to the bench). CPU clubs re-pick anyway.
function keeperJoins(state, c, pid) {
  if (isCpu(state, c) || state.players[pid].pos !== 0) return;
  const lu = state.clubs[c].lineup, g = lu[0];
  if (g >= 0 && g < state.players.length && state.players[g].club === c && state.players[g].pos !== 0) lu[0] = pid;
}

// Repairs a club's line-up after its squad changed: a CPU club re-picks; the manager's club
// only refills vacated slots with the best bench player for that slot. Slot 0 is only ever
// filled by a keeper while the squad has one (bench keepers first, else one moved from an
// outfield slot); outfield slots prefer outfielders. keeper = also put a keeper in goal when
// an outfielder holds slot 0 (season start), leaving the rest of the manager's five alone.
function repair(state, c, keeper) {
  if (isCpu(state, c)) { autoPick(state, c); return; }
  const club = state.clubs[c], lu = club.lineup;
  const seen = [];
  for (let s = 0; s < 5; s++) {
    const pid = lu[s];
    if (!(pid >= 0) || club.squad.indexOf(pid) < 0 || seen.indexOf(pid) >= 0) lu[s] = -1;
    else seen.push(pid);
  }
  fillSlots(state, club, lu, keeper);
}

// Fills the -1 slots of a line-up from the club's squad (repair, and the per-match cover of
// an unavailable starter). Injured or suspended players are left out; only when nobody
// available is left does a slot take the unavailable player back soonest (fewest rounds out).
function fillSlots(state, club, lu, keeper) {
  const P = state.players;
  if (lu[0] < 0 || (keeper && P[lu[0]].pos !== 0)) {
    let best = -1, bv = -1;
    for (const pid of club.squad) {
      if (P[pid].pos !== 0 || lu.indexOf(pid) >= 0 || isOut(state, pid)) continue;
      const v = effOverall(P[pid], 0, false);
      if (v > bv) { bv = v; best = pid; }
    }
    if (best >= 0) lu[0] = best;                 // an outfielder in goal drops to the bench
    else {
      let gs = -1;
      for (let s = 1; s < 5; s++) if (lu[s] >= 0 && P[lu[s]].pos === 0 && !isProId(state, lu[s])) { gs = s; break; }
      if (gs >= 0) { const g = lu[gs]; lu[gs] = lu[0]; lu[0] = g; }   // -1 is refilled below
    }
  }
  for (let s = 0; s < 5; s++) {
    if (lu[s] >= 0) continue;
    let best = -1, bv = -1;
    for (const pass of [0, 1]) {
      for (const pid of club.squad) {
        if (lu.indexOf(pid) >= 0 || isOut(state, pid)) continue;
        if (pass === 0 && (s === 0 ? P[pid].pos !== 0 : P[pid].pos === 0)) continue;
        const v = effOverall(P[pid], s, isProId(state, pid));
        if (v > bv) { bv = v; best = pid; }
      }
      if (best >= 0) break;
    }
    if (best < 0) {
      let bo = 1e9;
      for (const pid of club.squad) {
        if (lu.indexOf(pid) >= 0) continue;
        const o = outFor(P[pid]);
        if (o < bo) { bo = o; best = pid; }
      }
    }
    lu[s] = best;
  }
}

// A copy of a line-up for one match with every unavailable starter replaced (fillSlots).
function coverLineup(state, c, lu) {
  let any = false;
  for (let s = 0; s < 5; s++) if (lu[s] >= 0 && isOut(state, lu[s])) { lu[s] = -1; any = true; }
  if (any) fillSlots(state, state.clubs[c], lu, false);
  return lu;
}

export function canMove(state, pid, to, fee) { return moveWhy(state, pid, to, fee) === ''; }

// '' when the move is allowed, else a short reason (<= 30 chars). Seller and buyer limits name
// the club, or speak to the manager when it is his.
function moveWhy(state, pid, to, fee) {
  if (!Number.isInteger(pid) || pid < 0 || pid >= state.players.length) return 'NO SUCH PLAYER';
  if (isProId(state, pid)) return 'NOT FOR SALE';
  if (!Number.isInteger(fee) || fee < 0 || fee > MONEY_MAX) return 'BAD FEE';
  if (!Number.isInteger(to) || to < -1 || to > 7) return 'NO SUCH CLUB';
  const p = state.players[pid], from = p.club;
  if (from === -2) return 'NOT FOR SALE';
  if (from === to) return 'ALREADY THERE';
  if (from >= 0) {
    const k = squadCounts(state, from), you = !isCpu(state, from), code = CLUBS[from].code;
    if (k.n - 1 < SQUAD.MIN) return you ? `YOU MUST KEEP ${SQUAD.MIN} PLAYERS` : `${code} MUST KEEP ${SQUAD.MIN} PLAYERS`;
    if (p.pos === 0 && k.gk - 1 < 1) return you ? 'YOU NEED A KEEPER' : `${code} NEEDS A KEEPER`;
    if (p.pos !== 0 && k.out - 1 < 5) return you ? 'YOU NEED 5 OUTFIELDERS' : `${code} NEEDS 5 OUTFIELDERS`;
  }
  if (to >= 0) {
    const you = !isCpu(state, to), code = CLUBS[to].code;
    if (state.clubs[to].squad.length + 1 > SQUAD.MAX) return you ? `YOUR SQUAD IS FULL (${SQUAD.MAX})` : `${code} SQUAD IS FULL`;
    if (state.clubs[to].budget < fee) return you ? 'NOT ENOUGH MONEY' : `${code} CANNOT AFFORD IT`;
  }
  return '';
}

// Public single writer for transfers (callers check canMove; the pro is never moved here).
export function movePlayer(state, pid, to, fee) {
  if (!canMove(state, pid, to, fee)) return false;
  _move(state, pid, to, fee);
  return true;
}

// The autoPick greedy on a scratch line-up: the pro holds his slot; keeper first (a keeper
// whenever the squad has a free one); then the best (player, slot) pair among the open
// outfield slots, repeatedly (outfielders while there are enough; ties lower id).
// val(p, slot, isPro) -> number.
// avail: leave out the injured and suspended (line-ups); when fewer are available than there
// are open slots, the unavailable come back in order of fewest rounds out (then id).
function pickFive(state, c, val, avail) {
  const club = state.clubs[c], lu = [-1, -1, -1, -1, -1];
  const P = state.players;
  if (state.proId >= 0 && P[state.proId].club === c) lu[PRO_SLOT[P[state.proId].pos]] = state.proId;
  let free = club.squad.filter(pid => lu.indexOf(pid) < 0);   // ascending ids
  if (avail) {
    const need = lu.filter(x => x < 0).length;
    const fit = free.filter(pid => !isOut(state, pid));
    if (fit.length < need) {
      const out = free.filter(pid => isOut(state, pid));
      out.sort((a, b) => (outFor(P[a]) - outFor(P[b])) || (a - b));
      for (let i = 0; fit.length < need && i < out.length; i++) fit.push(out[i]);
      fit.sort((a, b) => a - b);
    }
    free = fit;
  }
  if (lu[0] < 0) {
    const anyGk = free.some(pid => P[pid].pos === 0);
    let best = -1, bv = -1;
    for (const pid of free) {
      if (anyGk && P[pid].pos !== 0) continue;
      const v = val(P[pid], 0, isProId(state, pid));
      if (v > bv) { bv = v; best = pid; }
    }
    lu[0] = best; removeId(free, best);
  }
  let open = 0;
  for (let s = 1; s < 5; s++) if (lu[s] < 0) open++;
  const outOnly = free.filter(pid => P[pid].pos !== 0).length >= open;
  for (;;) {
    let bp = -1, bs = -1, bv = -1;
    for (let s = 1; s < 5; s++) {
      if (lu[s] >= 0) continue;
      for (const pid of free) {
        if (outOnly && P[pid].pos === 0) continue;
        const v = val(P[pid], s, isProId(state, pid));
        if (v > bv || (v === bv && pid < bp)) { bv = v; bp = pid; bs = s; }
      }
    }
    if (bs < 0) break;
    lu[bs] = bp; removeId(free, bp);
  }
  return lu;
}

export function autoPick(state, c) {
  state.clubs[c].lineup = pickFive(state, c, effOverall, true);
}

function autoPickCpu(state) {
  for (let c = 0; c < 8; c++) if (isCpu(state, c)) autoPick(state, c);
}

function sumSlots(state, lu) {
  let s = 0;
  for (let i = 0; i < 5; i++) s += slotOverall(state.players[lu[i]], i);
  return s;
}
// Mean slot overall (fitness ignored) of the club's current line-up.
export function clubStrength(state, c) { return Math.round(sumSlots(state, state.clubs[c].lineup) / 5); }
// The club's best five from its whole squad (fitness, injuries and bans ignored; never the
// current line-up).
export function bestFive(state, c) { return pickFive(state, c, (p, s) => slotOverall(p, s)); }
export function bestStrength(state, c) { return Math.round(sumSlots(state, bestFive(state, c)) / 5); }
function strengthRank(state) {
  const st = [];
  for (let c = 0; c < 8; c++) st.push(sumSlots(state, bestFive(state, c)));
  const ids = [0, 1, 2, 3, 4, 5, 6, 7];
  ids.sort((a, b) => (st[b] - st[a]) || (a - b));
  return ids;
}

// ---- fitness: auto-rotation -------------------------------------------------------------------
function rotates(state) {
  return state.mode === 'manager' && state.autoRotate === 1 && state.phase === 'season';
}
// The user's line-up after auto-rotation (a copy; the current one when rotation is off): a
// starter below TIRED fitness makes way for a bench player of the slot's position with a
// higher effective slot overall (slot 0: only a bench keeper who is also fitter). Repeated to
// a fixed point (each change raises the five's total), so applying it twice changes nothing.
function rotatedLineup(state) {
  const club = state.clubs[state.userClub], lu = club.lineup.slice(), P = state.players;
  if (!rotates(state)) return lu;
  for (let it = 0; it < 25; it++) {
    let changed = false;
    for (const s of [1, 2, 3, 4, 0]) {
      const pid = lu[s];
      if (!(pid >= 0) || isProId(state, pid)) continue;
      const p = P[pid];
      if (p.fit >= TIRED) continue;
      let best = -1, bv = effOverall(p, s, false);
      for (const b of club.squad) {
        const q = P[b];
        if (lu.indexOf(b) >= 0 || isProId(state, b) || q.pos !== SLOT_POS[s] || isOut(state, b)) continue;
        if (s === 0 && !(q.fit > p.fit)) continue;
        const v = effOverall(q, s, false);
        if (v > bv) { bv = v; best = b; }
      }
      if (best >= 0) { lu[s] = best; changed = true; }
    }
    if (!changed) break;
  }
  return lu;
}
function rotate(state) {
  if (rotates(state)) state.clubs[state.userClub].lineup = rotatedLineup(state);
}
// The five a club fields in a match: the user's after auto-rotation; every unavailable
// starter covered for this match only (the stored line-up keeps him).
function lineupOf(state, c) {
  return coverLineup(state, c, c === state.userClub ? rotatedLineup(state) : state.clubs[c].lineup.slice());
}

export function setAutoRotate(state, v) {
  if (state.mode !== 'manager') return no('MANAGER ONLY');
  if (state.phase === 'done') return no('CAREER OVER');
  if (v !== 0 && v !== 1) return no('BAD SETTING');
  state.autoRotate = v;
  rotate(state);
  return ok();
}

export function tiredStarters(state) {
  let n = 0;
  for (const pid of state.clubs[state.userClub].lineup) {
    if (pid >= 0 && !isProId(state, pid) && state.players[pid].fit < TIRED) n++;
  }
  return n;
}

// ---- player generation -------------------------------------------------------------------
// Phase 4 fields on every player: injury rounds, ban matches, bookings, contract seasons.
function extraFields(state, p, con) {
  p.inj = 0; p.ban = 0; p.book = 0;
  p.con = con === undefined ? initialCon(state.seed, p.id) : con;
  return p;
}
function newPlayer(state, rng, pos, age, ovr, club, pot) {
  const o = { id: state.players.length, pos, age, ovr, club };
  if (pot !== undefined) o.pot = pot;
  return extraFields(state, makePlayer(rng, o));
}
function youth(state, rng, pos, club, ageLo, ageHi) {
  const base = club >= 0 ? CLUBS[club].base : 60;
  const age = ri(rng, ageLo, ageHi);
  const ovr = clampi(base - 15 + ri(rng, -3, 3), 42, 66);
  const p = newPlayer(state, rng, pos, age, ovr, club);
  p.con = EXTRAS.youthCon;
  return _add(state, p);
}
// A player who has just joined a club by transfer: a 2-4 season contract.
function signCon(state, rng, pid) {
  state.players[pid].con = ri(rng, EXTRAS.boughtMin, EXTRAS.boughtMax);
}

function generateWorld(state, rng) {
  for (let c = 0; c < 8; c++) {
    const b = CLUBS[c].base;
    state.clubs.push({ id: c, budget: money(START_BUDGET_MUL * valueAt(b, 25)), tactic: 1, lineup: [], squad: [] });
    const plan = [
      [0, b + ri(rng, -2, 2)], [0, b - 7 + ri(rng, -3, 3)],
      [1, b + ri(rng, -2, 3)], [1, b + ri(rng, -3, 2)], [1, b - 6 + ri(rng, -3, 3)],
      [2, b + ri(rng, -2, 3)], [2, b + ri(rng, -3, 2)], [2, b - 6 + ri(rng, -3, 3)],
    ];
    for (const [pos, ovr] of plan) {
      const p = newPlayer(state, rng, pos, ri(rng, 18, 33), ovr, c);
      state.players.push(p);
      state.clubs[c].squad.push(p.id);
    }
  }
  const fa = [0, 0, 1, 1, 1, 1, 1, 2, 2, 2, 2, 2];
  for (const pos of fa) {
    const p = newPlayer(state, rng, pos, ri(rng, 19, 32), ri(rng, FREE_AGENTS.OVR_MIN + 1, FREE_AGENTS.OVR_MAX - 1), -1);
    state.players.push(p);
    state.freeAgents.push(p.id);
  }
  for (let c = 0; c < 8; c++) autoPick(state, c);
}

// ---- objectives ----------------------------------------------------------------------------
const OBJ_TEXT = { 2: 'FINISH IN THE TOP 2', 4: 'FINISH IN THE TOP 4', 6: 'FINISH IN THE TOP 6', 7: 'AVOID FINISHING BOTTOM' };
// By the rank of the club's best five (whole squad, fitness ignored), never its current line-up.
export function objectiveFor(state, c) {
  const rank = strengthRank(state).indexOf(c);
  const target = rank < 2 ? 2 : rank < 4 ? 4 : rank < 6 ? 6 : 7;
  return { kind: 'league', target, text: OBJ_TEXT[target] };
}

// Pro season targets. FW: 8 + 2 (season - 1) goals, scaled down at weaker clubs (fewer chances);
// DF: average rating 6.5 with >= 8 apps.
export const PRO_DF_TARGET = 65;
export const PRO_MIN_APPS = 8;
const GOAL_SCALE = [1, 0.75, 0.8, 0.9, 1, 1];          // by club stars
export function proGoalTarget(season, stars) {
  return Math.max(4, Math.round((8 + 2 * (season - 1)) * GOAL_SCALE[stars]));
}
function proTarget(state) {
  const p = proPlayer(state);
  if (p.pos !== 2) return { kind: 'rating', value: PRO_DF_TARGET };
  return { kind: 'goals', value: proGoalTarget(state.season, CLUBS[state.userClub].stars) };
}
// The pro's natural growth: develop() at pot 90, scaled by his season form (average rating
// 6.0 -> PRO_DEV.lo, 7.0 and up -> PRO_DEV.hi), since skill points come on top.
export const PRO_DEV = { lo: 0.1, hi: 0.5 };
function proDevScale(s) {
  const a = s.apps > 0 ? s.rat / s.apps : 60;
  return PRO_DEV.lo + (PRO_DEV.hi - PRO_DEV.lo) * clampi((a - 60) / 10, 0, 1);
}
// THE season-target rule (endSeason, review and every screen): FW goals >= value; DF the
// rounded average rating (as shown) >= value with at least 8 apps.
export function proTargetMet(state) {
  if (!state.pro || !state.pro.target) return false;
  const s = proPlayer(state).s, t = state.pro.target;
  return t.kind === 'goals' ? s.goals >= t.value : (s.apps >= PRO_MIN_APPS && avgRating(s) >= t.value);
}

function blankState(seed, mode, difficulty, club) {
  return {
    v: 2, seed, rng: new Rng(seed).s, mode, difficulty, season: 1, round: 0, phase: 'season',
    live: 0, window: 0, userClub: club, proId: -1, autoRotate: 1,
    clubs: [], players: [], freeAgents: [], seats: [], league: [],
    cup: { qf: [], sf: [null, null], f: null }, results: [], table: emptyTable(),
    bids: [], offers: [], objective: null, news: [], history: [], review: null, pro: null, report: null,
    ledger: { start: 0, gate: 0, tin: 0, tout: 0, fees: 0, academy: 0 },
    academy: { level: 1, prospects: [] }, story: STORY.blank(),
  };
}

export function previewObjectives(seed) {
  const st = blankState(seed | 0, 'manager', 1, 0);
  withRng(st, rng => generateWorld(st, rng));
  const out = [];
  for (let c = 0; c < 8; c++) out.push(Object.assign({ club: c }, objectiveFor(st, c)));
  return out;
}

export function validSurname(s) {
  if (typeof s !== 'string' || s.length < 1 || s.length > 9) return false;
  // letters, with single spaces, hyphens or apostrophes inside: O'NEIL, ASH-LEE, VAN DYK
  if (!/^[A-Z](?:[A-Z]|[ '-](?=[A-Z]))*$/.test(s)) return false;
  return true;
}

// opts: { seed, mode: 'manager'|'player', difficulty: 0|1|2, club: 0..7,
//         pro: { first, name, pos: 1|2, look: 0..7 } (player mode) }
export function newCareer(opts) {
  const o = opts || {};
  if (!Number.isInteger(o.seed)) throw new Error('newCareer: seed must be an integer');
  if (o.mode !== 'manager' && o.mode !== 'player') throw new Error('newCareer: bad mode');
  if (!(Number.isInteger(o.difficulty) && o.difficulty >= 0 && o.difficulty <= 2)) throw new Error('newCareer: bad difficulty');
  if (!(Number.isInteger(o.club) && o.club >= 0 && o.club <= 7)) throw new Error('newCareer: bad club');
  const seed = o.seed | 0;
  const state = blankState(seed, o.mode, o.difficulty, o.club);
  if (o.mode === 'player') {
    const pr = o.pro || {};
    if (CLUBS[o.club].stars > 2) throw new Error('newCareer: a pro starts at a club of 2 stars or fewer');
    if (pr.pos !== 1 && pr.pos !== 2) throw new Error('newCareer: pro.pos must be 1 (DF) or 2 (FW)');
    if (!(Number.isInteger(pr.look) && pr.look >= 0 && pr.look < LOOKS.length)) throw new Error('newCareer: bad pro.look');
    if (!validSurname(pr.name)) throw new Error('newCareer: bad pro.name');
    if (FIRST_NAMES.indexOf(pr.first) < 0) throw new Error('newCareer: pro.first must come from FIRST_NAMES');
  }
  withRng(state, rng => {
    generateWorld(state, rng);
    if (o.mode === 'player') {
      const pr = o.pro;
      const p = extraFields(state, makePro({ id: state.players.length, first: pr.first, name: pr.name, pos: pr.pos, look: pr.look, club: o.club }));
      state.proId = p.id;
      state.pro = { xp: 0, points: 0, earned: 0, earnings: 0, wage: proWage(p, CLUBS[o.club].stars), target: null, team: 0 };
      _add(state, p);
      if (state.clubs[o.club].squad.length > SQUAD.MAX) releaseForPro(state, o.club);
    }
    startSeason(state, rng);
  });
  STORY.onStart(state);
  return state;
}

// ---- season start ---------------------------------------------------------------------------
function startSeason(state, rng) {
  state.seats = drawSeats(rng);
  state.league = leagueFromSeats(state.seats);
  state.cup = drawCup(rng);
  for (let c = 0; c < 8; c++) repair(state, c, true);   // the user's club too: a keeper in goal, a valid five
  autoPickCpu(state);
  rotate(state);
  const uc = state.userClub;
  state.ledger = { start: state.clubs[uc].budget, gate: 0, tin: 0, tout: 0, fees: 0, academy: 0 };
  if (state.mode === 'manager') state.objective = objectiveFor(state, uc);
  else {
    state.pro.target = proTarget(state);
    state.pro.wage = proWage(proPlayer(state), CLUBS[uc].stars);
  }
  const code = CLUBS[state.userClub].code;
  addNews(state, `SEASON ${state.season} OF ${SEASONS} - ${code}`);
  if (state.mode === 'manager') addNews(state, `BOARD: ${state.objective.text}`);
  else {
    const t = state.pro.target;
    addNews(state, t.kind === 'goals' ? `TARGET: ${t.value} GOALS` : `TARGET: AVERAGE RATING ${fmtRating(t.value)}`);
  }
  openWindowR(state, rng);
}

export function fmtRating(t) { return `${Math.floor(t / 10)}.${t % 10}`; }

// ---- transfer windows ------------------------------------------------------------------------
export function buyPrice(state, pid) {
  const p = state.players[pid];
  return Math.ceil((p.club === -1 ? PRICE.FREE : PRICE.BUY) * p.val);
}
export function sellNowPrice(state, pid) { return Math.floor(PRICE.SELL_NOW * state.players[pid].val); }

function openWindowR(state, rng) {
  if (state.phase !== 'season' || (state.round !== 0 && state.round !== 8) || state.window === 1) return false;
  state.window = 1;
  addNews(state, `TRANSFER WINDOW OPEN (${ROUND_LABELS[state.round]})`);
  cpuTransfers(state, rng);
  if (state.mode === 'manager') makeBids(state, rng);
  return true;
}
// (Windows open only from inside the season flow: round 0 at season start, round 8 after round 7.)

function cpuTransfers(state, rng) {
  const P = state.players;
  const order = [];
  for (let c = 0; c < 8; c++) if (isCpu(state, c)) order.push(c);
  for (let i = order.length - 1; i > 0; i--) {
    const j = Math.floor(rng.next() * (i + 1));
    const t = order[i]; order[i] = order[j]; order[j] = t;
  }
  const moved = [];                       // a player changes club at most once per window
  for (const c of order) {
    if (rng.next() < 0.35) continue;
    const club = state.clubs[c];
    // release a surplus bench player
    if (club.squad.length >= 9) {
      let w = -1;
      for (const pid of club.squad) {
        if (club.lineup.indexOf(pid) >= 0 || isProId(state, pid)) continue;
        if (w < 0 || overall(P[pid]) < overall(P[w]) || (overall(P[pid]) === overall(P[w]) && P[pid].age > P[w].age)) w = pid;
      }
      if (w >= 0 && canMove(state, w, -1, 0)) _move(state, w, -1, 0);
    }
    // upgrade the weakest starting slot
    let ws = -1, cur = 999;
    for (let s = 0; s < 5; s++) {
      const pid = club.lineup[s];
      if (isProId(state, pid)) continue;
      const v = slotOverall(P[pid], s);
      if (v < cur) { cur = v; ws = s; }
    }
    if (ws < 0) continue;
    let best = -1, bso = -1, bprice = 0;
    for (let pid = 0; pid < P.length; pid++) {
      const p = P[pid];
      if (p.club === -2 || p.club === c || moved.indexOf(pid) >= 0) continue;
      if (p.club >= 0 && !isCpu(state, p.club)) continue;
      const so = slotOverall(p, ws);
      if (so < cur + 3) continue;
      const price = buyPrice(state, pid);
      if (price > club.budget * 0.8) continue;
      if (!canMove(state, pid, c, price)) continue;
      if (so > bso || (so === bso && price < bprice)) { best = pid; bso = so; bprice = price; }
    }
    if (best >= 0) {
      const from = P[best].club;
      _move(state, best, c, bprice);
      signCon(state, rng, best);
      moved.push(best);
      if (from === state.userClub || c === state.userClub || bso >= 75) {
        addNews(state, `${CLUBS[c].code} SIGN ${dispName(P[best])} ${from >= 0 ? `FROM ${CLUBS[from].code}` : '(FREE)'}`);
      }
    }
  }
}

function makeBids(state, rng) {
  const uc = state.userClub, used = [];
  const squad = state.clubs[uc].squad.slice();
  for (const pid of squad) {
    if (rng.next() >= 0.3) continue;
    const p = state.players[pid];
    const fee = Math.floor(p.val * (PRICE.BID_MIN + (PRICE.BID_MAX - PRICE.BID_MIN) * rng.next()));
    const start = Math.floor(rng.next() * 8);
    for (let k = 0; k < 8; k++) {
      const c = (start + k) % 8;
      if (c === uc || used.indexOf(c) >= 0) continue;
      if (!canMove(state, pid, c, fee)) continue;
      state.bids.push({ pid, club: c, fee });
      used.push(c);
      addNews(state, `BID: ${CLUBS[c].code} OFFER $${fee}K FOR ${dispName(p)}`);
      break;
    }
  }
}

function pruneBids(state) {
  state.bids = state.bids.filter(b => state.players[b.pid].club === state.userClub && canMove(state, b.pid, b.club, b.fee));
}

// CPU backfill: one signing for the position the club is furthest below 2 GK / 3 DF / 3 FW.
function backfillOne(state, rng, c, forcePos) {
  let pos = forcePos;
  if (pos === undefined) {
    const k = squadCounts(state, c);
    const def = [SQUAD.START_GK - k.gk, SQUAD.START_DF - k.df, SQUAD.START_FW - k.fw];
    pos = 0;
    for (let i = 1; i < 3; i++) if (def[i] > def[pos]) pos = i;
  }
  let best = -1;
  for (const pid of state.freeAgents) {
    const p = state.players[pid];
    if (p.pos !== pos) continue;
    if (best < 0 || overall(p) > overall(state.players[best])) best = pid;
  }
  if (best >= 0) { _move(state, best, c, 0); signCon(state, rng, best); }
  else youth(state, rng, pos, c, 17, 18);
}

function closeWindowR(state, rng) {
  if (state.window !== 1) return false;
  if (state.bids.length) addNews(state, 'BIDS EXPIRED');
  state.bids = [];
  state.window = 0;
  for (let c = 0; c < 8; c++) {
    if (!isCpu(state, c)) continue;
    while (state.clubs[c].squad.length < SQUAD.START) backfillOne(state, rng, c);
  }
  autoPickCpu(state);
  return true;
}
export function closeWindow(state) { return withRng(state, rng => closeWindowR(state, rng)); }

// ---- manager actions -----------------------------------------------------------------------
function validPid(state, pid) { return Number.isInteger(pid) && pid >= 0 && pid < state.players.length; }
function windowOpen(state) { return state.mode === 'manager' && state.phase === 'season' && state.window === 1; }

export function checkBuy(state, pid) {
  if (state.mode !== 'manager') return no('MANAGER ONLY');
  if (!windowOpen(state)) return no('WINDOW CLOSED');
  if (!validPid(state, pid)) return no('NO SUCH PLAYER');
  const p = state.players[pid];
  if (p.club === -2 || isProId(state, pid)) return no('NOT FOR SALE');
  if (p.club === state.userClub) return no('ALREADY YOURS');
  const price = buyPrice(state, pid);
  if (state.clubs[state.userClub].squad.length >= SQUAD.MAX) return no(`YOUR SQUAD IS FULL (${SQUAD.MAX})`);
  if (state.clubs[state.userClub].budget < price) return no('NOT ENOUGH MONEY');
  const why = moveWhy(state, pid, state.userClub, price);
  if (why) return no(why);
  return ok({ price });
}
export function buyPlayer(state, pid) {
  const r = checkBuy(state, pid);
  if (!r.ok) return r;
  const p = state.players[pid], from = p.club;
  _move(state, pid, state.userClub, r.price);
  withRng(state, rng => signCon(state, rng, pid));
  pruneBids(state);
  addNews(state, `SIGNED ${dispName(p)} ${from >= 0 ? `FROM ${CLUBS[from].code}` : '(FREE AGENT)'} $${r.price}K`);
  return r;
}

export function checkSellNow(state, pid) {
  if (state.mode !== 'manager') return no('MANAGER ONLY');
  if (!windowOpen(state)) return no('WINDOW CLOSED');
  if (!validPid(state, pid) || state.players[pid].club !== state.userClub) return no('NOT IN YOUR SQUAD');
  const price = sellNowPrice(state, pid);
  const why = moveWhy(state, pid, -1, price);
  if (why) return no(why);
  return ok({ price });
}
export function sellNow(state, pid) {
  const r = checkSellNow(state, pid);
  if (!r.ok) return r;
  _move(state, pid, -1, r.price);
  pruneBids(state);
  addNews(state, `RELEASED ${dispName(state.players[pid])} FOR $${r.price}K`);
  return r;
}

export function checkBid(state, index) {
  if (state.mode !== 'manager') return no('MANAGER ONLY');
  if (!windowOpen(state)) return no('WINDOW CLOSED');
  if (!Number.isInteger(index) || index < 0 || index >= state.bids.length) return no('NO SUCH BID');
  const b = state.bids[index];
  const why = moveWhy(state, b.pid, b.club, b.fee);
  if (why) return no(why);
  return ok({ price: b.fee, pid: b.pid, club: b.club });
}
export function acceptBid(state, index) {
  const r = checkBid(state, index);
  if (!r.ok) return r;
  state.bids.splice(index, 1);
  _move(state, r.pid, r.club, r.price);
  withRng(state, rng => signCon(state, rng, r.pid));
  pruneBids(state);
  addNews(state, `SOLD ${dispName(state.players[r.pid])} TO ${CLUBS[r.club].code} $${r.price}K`);
  return r;
}

// Swap two of the manager's players: both starters -> swap slots; one starter -> the other
// takes his slot.
// An injured or suspended player cannot come into the five (refused with INJURED or
// SUSPENDED); two starters may still trade places.
export function checkSwap(state, a, b) {
  if (state.mode !== 'manager') return no('MANAGER ONLY');
  if (state.phase === 'done') return no('CAREER OVER');
  const club = state.clubs[state.userClub];
  if (!validPid(state, a) || !validPid(state, b) || a === b) return no('PICK TWO PLAYERS');
  if (club.squad.indexOf(a) < 0 || club.squad.indexOf(b) < 0) return no('NOT IN YOUR SQUAD');
  const la = club.lineup.indexOf(a), lb = club.lineup.indexOf(b);
  if (la < 0 && lb < 0) return no('BOTH ON THE BENCH');
  const comes = la < 0 ? a : lb < 0 ? b : -1;
  if (comes >= 0 && outWhy(state, comes)) return no(outWhy(state, comes));
  return ok();
}
export function swapLineup(state, a, b) {
  const r = checkSwap(state, a, b);
  if (!r.ok) return r;
  const club = state.clubs[state.userClub];
  const la = club.lineup.indexOf(a), lb = club.lineup.indexOf(b);
  if (la >= 0 && lb >= 0) { club.lineup[la] = b; club.lineup[lb] = a; }
  else if (la >= 0) club.lineup[la] = b;
  else club.lineup[lb] = a;
  return ok();
}

export function pickBest(state) {
  if (state.mode !== 'manager') return no('MANAGER ONLY');
  if (state.phase === 'done') return no('CAREER OVER');
  autoPick(state, state.userClub);
  return ok();
}

export function setTactic(state, t) {
  if (state.mode !== 'manager') return no('MANAGER ONLY');
  if (!TACTICS_ENABLED) return no('TACTICS DISABLED');
  if (state.phase === 'done') return no('CAREER OVER');
  if (!Number.isInteger(t) || t < 0 || t > 2) return no('BAD TACTIC');
  state.clubs[state.userClub].tactic = t;
  return ok();
}

export function spendPoint(state, attr) {
  if (state.mode !== 'player') return no('PRO ONLY');
  if (state.phase === 'done') return no('CAREER OVER');
  if (ATTRS.indexOf(attr) < 0) return no('BAD ATTRIBUTE');
  if (state.pro.points <= 0) return no('NO POINTS');
  const p = proPlayer(state);
  if (p[attr] >= 99) return no('MAXED');
  p[attr]++;
  state.pro.points--;
  return ok();
}

// The pro's played matches (docs/specs/career-control.md): 0 he controls only his own player (lock
// mode), 1 the whole team, as a manager's match is played. Chosen on the pre-match screen and
// kept (state.pro.team), so the next match opens on the last choice; a quick sim never reads it.
export function teamControl(state) { return state.mode === 'player' && !!state.pro && state.pro.team === 1; }
export function setControl(state, team) {
  if (state.mode !== 'player') return no('PRO ONLY');
  if (state.phase === 'done') return no('CAREER OVER');
  if (state.live === 1) return no('MATCH UNDER WAY');
  if (team !== 0 && team !== 1) return no('BAD CONTROL');
  state.pro.team = team;
  return ok();
}

// ---- fixtures and match specs ----------------------------------------------------------------
export function fixturesOf(state, round) { return roundFixtures(state, round); }

// The user's club over the 17 rounds: { round, label, kind, h, a, result } with h/a = -1 when
// the club has no fixture (cup not reached, or knocked out); result = the stored result or null.
export function userSchedule(state) {
  const out = [], uc = state.userClub;
  for (let r = 0; r < ROUNDS; r++) {
    const row = { round: r, label: ROUND_LABELS[r], kind: ROUND_KIND[r], h: -1, a: -1, result: null };
    const fx = r < state.results.length ? state.results[r].map(x => [x.h, x.a]) : roundFixtures(state, r);
    for (let i = 0; i < fx.length; i++) {
      if (fx[i][0] !== uc && fx[i][1] !== uc) continue;
      row.h = fx[i][0]; row.a = fx[i][1];
      if (r < state.results.length) row.result = state.results[r][i];
    }
    out.push(row);
  }
  return out;
}
export function userFixtureIndex(state, round) {
  const fx = roundFixtures(state, round);
  for (let i = 0; i < fx.length; i++) if (fx[i][0] === state.userClub || fx[i][1] === state.userClub) return i;
  return -1;
}

function buildSpec(state, fi, fx, human) {
  const h = fx[0], a = fx[1], P = state.players;
  const kits = fixtureKits(h, a);
  const out = {
    seed: matchSeed(state.seed, state.season, state.round, fi), kind: ROUND_KIND[state.round],
    label: ROUND_LABELS[state.round], season: state.season, round: state.round, fi,
    home: h, away: a, human, difficulty: state.difficulty, lock: [-1, -1],
    // a pro's played fixture: proSlot = his slot (1..4) on the human's side, -1 otherwise; keep =
    // per side the slot the human may not sub (createMatch `keep`): his own when he plays the
    // whole team (teamControl; with lock mode the engine keeps the locked player by itself)
    proSlot: -1, keep: [-1, -1],
    info: [{ name: CLUBS[h].code, chip: kits.home.chip }, { name: CLUBS[a].code, chip: kits.away.chip }],
    names: [], pids: [], kits: [], players: [], profiles: [], aiProfiles: [],
    // a played fixture (human 0 / 1) only: in-match tactics (createMatch `tactics`, main.js):
    // tactics = each side's starting tactic (its club's), tacSets = its profile at each tactic as
    // `profiles` builds it, aiTacSets = the plain ones as `aiProfiles` (see leftTactics)
    tactics: null, tacSets: null, aiTacSets: null,
    // and substitutions (createMatch `bench`, main.js): bench = per side up to 3 { spd, aim, pow,
    // pas, tak, sheet, pos, name } (benchOf; sheet 10 + t * 3 + j), benchPids their player ids,
    // benchKits [6] their kits by sheet - 10 (null where a side has fewer)
    bench: null, benchPids: null, benchKits: null,
  };
  if (human >= 0) {
    out.tactics = []; out.tacSets = []; out.aiTacSets = [];
    out.bench = []; out.benchPids = []; out.benchKits = [null, null, null, null, null, null];
  }
  // the human plays the whole side (a manager; a pro who chose THE WHOLE TEAM), or only his pro
  const whole = state.mode === 'manager' || teamControl(state);
  for (let t = 0; t < 2; t++) {
    const c = t ? a : h, club = state.clubs[c], lu = lineupOf(state, c);
    const ps = lu.map(pid => P[pid]);
    const isPro = lu.map(pid => isProId(state, pid));
    const su = teamSetup(ps, club.tactic, isPro);
    const kit = t ? kits.away : kits.home, gk = t ? kits.awayGk : kits.homeGk;
    const row = [];
    for (let i = 0; i < 5; i++) {
      const p = ps[i];
      out.pids.push(p.id);
      out.names.push(dispName(p));
      out.kits.push(kitSpec(i === 0 ? gk : kit, LOOKS[p.look], i === 0));
      const m = su.mods[i];
      row.push({ spd: m.spd, aim: m.aim, pow: m.pow, pas: m.pas, tak: m.tak, sheet: t * 5 + i });
    }
    out.players.push(row);
    out.aiProfiles.push(su.profile);
    // the whole side: the human does the defending (humanProfile); only his pro: the four mates
    // are fully AI
    const played = (pr) => (t !== human ? difficultyProfile(pr, state.difficulty)
      : whole ? humanProfile(pr) : Object.assign({}, pr));
    if (human < 0) out.profiles.push(Object.assign({}, su.profile));
    else out.profiles.push(played(su.profile));
    if (human >= 0) {
      const tc = tacticOf(club.tactic), set = [], ai = [];
      for (let k = 0; k < 3; k++) {
        const pr = k === tc ? su.profile : teamSetup(ps, k, isPro).profile;
        set.push(played(pr)); ai.push(pr);
      }
      out.tactics.push(tc); out.tacSets.push(set); out.aiTacSets.push(ai);
      const bl = benchOf(state, c, lu), row = [];
      for (let j = 0; j < bl.length; j++) {
        const p = P[bl[j]], keeper = p.pos === 0, md = slotMods(p, keeper, false);
        row.push({ spd: md.spd, aim: md.aim, pow: md.pow, pas: md.pas, tak: md.tak, sheet: 10 + t * 3 + j, pos: p.pos, name: dispName(p) });
        out.benchKits[t * 3 + j] = kitSpec(keeper ? gk : kit, LOOKS[p.look], keeper);
      }
      out.bench.push(row); out.benchPids.push(bl);
    }
    if (human === t && state.mode === 'player') {
      out.proSlot = lu.indexOf(state.proId);
      if (whole) out.keep[t] = out.proSlot; else out.lock[t] = out.proSlot;
    }
  }
  return out;
}

// A played fixture's substitutes for club c (line-up lu): up to 3 of the squad who do not start and
// can play (not injured or banned): the best keeper, defender and forward (effective overall at
// their own slot type), then the best of the rest, outfielders first; listed keeper, defenders,
// forwards (squad order on ties).
function benchOf(state, c, lu) {
  const P = state.players;
  const free = state.clubs[c].squad.filter(pid => lu.indexOf(pid) < 0 && !isOut(state, pid) && !isProId(state, pid));
  const val = pid => effOverall(P[pid], P[pid].pos === 0 ? 0 : P[pid].pos === 1 ? 1 : 3, false);
  const best = (ok) => {
    let b = -1, bv = -1;
    for (const pid of free) { if (out.indexOf(pid) >= 0 || !ok(P[pid])) continue; const v = val(pid); if (v > bv) { bv = v; b = pid; } }
    return b;
  };
  const out = [];
  for (const pos of [0, 1, 2]) { const b = best(p => p.pos === pos); if (b >= 0) out.push(b); }
  while (out.length < 3) {
    let b = best(p => p.pos !== 0);
    if (b < 0) b = best(() => true);
    if (b < 0) break;
    out.push(b);
  }
  return out.map((pid, i) => [P[pid].pos, i, pid]).sort((a, b) => a[0] - b[0] || a[1] - b[1]).map(x => x[2]);
}

export function matchSpec(state) {
  if (state.phase !== 'season' || state.round < 0 || state.round >= ROUNDS) return null;
  const fi = userFixtureIndex(state, state.round);
  if (fi < 0) return null;
  const fx = roundFixtures(state, state.round)[fi];
  return buildSpec(state, fi, fx, fx[0] === state.userClub ? 0 : 1);
}

export function matchOpts(spec, slot) {
  const s = slot || null;
  return {
    mode: 'career', difficulty: 'normal', seed: spec.seed,
    profiles: [spec.profiles[0], spec.profiles[1]], players: spec.players,
    lock: [spec.lock[0], spec.lock[1]], keep: [spec.keep[0], spec.keep[1]], info: spec.info, names: spec.names,
    ctrl0: spec.human === 0 ? s : null, ctrl1: spec.human === 1 ? s : null,
  };
}

export function summarize(m) {
  const g = m.glog, goals = [];
  for (let i = 0; i < g.n && i < 64; i++) {
    goals.push({ t: g.team[i], scorer: g.scorer[i], assist: g.assist[i], min: g.min[i], og: g.og[i] });
  }
  const pt = m.playTicks;
  return {
    score: [m.score[0], m.score[1]], shots: [m.shots[0], m.shots[1]], saves: [m.saves[0], m.saves[1]],
    pstat: Array.from(m.pstat), goals,
    ctrlShare: [pt > 0 ? m.ctrlTicks[0] / pt : 0, pt > 0 ? m.ctrlTicks[1] / pt : 0],
    persons: personsOf(m),
  };
}

// A match with substitutions (m.bench): every person's part (match.js benchStats), as plain
// arrays: slot (the gi he played in, -1 never on), share (of the match he was on), on (the minute
// he came on; 0 a starter), pstat (PSTAT_N per person), scorer / assist (the person for each goal,
// as goals[k].scorer / assist by gi) and occ (who was in each slot at the end). null without one.
function personsOf(m) {
  const st = benchStats(m);
  if (st === null) return null;
  return {
    slot: Array.from(st.slot), share: Array.from(st.share), on: Array.from(st.on), pstat: Array.from(st.pstat),
    scorer: Array.from(st.scorer), assist: Array.from(st.assist), occ: Array.from(m.bench.occ),
  };
}

// The player id of person pi in a played fixture's spec (pids by gi, then benchPids), or -1.
function personPid(sp, pi) {
  if (pi >= 0 && pi < 10) return sp.pids[pi];
  if (pi < 10 || pi >= NPERS || !sp.benchPids) return -1;
  const B = SUBS.bench, t = pi - 10 < B ? 0 : 1, j = pi - 10 - t * B, row = sp.benchPids[t];
  return row && j < row.length ? row[j] : -1;
}

function runToEnd(m) {
  for (let g = 0; g < MATCH_GUARD && m.state !== ST.FULLTIME; g++) {
    if (m.state === ST.HALFTIME) m.skip = true;
    stepMatch(m);
  }
  return m;
}

// Quick-sim and CPU fixtures: plain profiles.
export function simulate(spec) {
  const o = matchOpts(spec, null);
  o.profiles = [spec.aiProfiles[0], spec.aiProfiles[1]];
  // a pro's fixture simulates the same whichever control he last chose (as it always has: his slot
  // locked, nobody at the controls)
  if (spec.proSlot >= 0) o.lock[spec.human] = spec.proSlot;
  return summarize(runToEnd(createMatch(o)));
}

// The profiles once the human has left a played match (SIM TO FULL TIME, or the page closed):
// the human side keeps its played profile (humanProfile in manager mode), so walking out never
// swaps in the stronger plain AI for it; the CPU keeps its difficulty profile on normal and
// hard, but on easy goes back to the plain one, or walking out would beat a quick sim.
export function leftProfiles(spec) {
  const out = [spec.profiles[0], spec.profiles[1]], h = spec.human;
  if ((h === 0 || h === 1) && spec.difficulty === 0) out[1 - h] = spec.aiProfiles[1 - h];
  return out;
}

// A played fixture that was never finished (page closed: recoverLive): the whole match with
// leftProfiles, nobody at the controls.
export function simulateAsPlayed(spec) {
  const o = matchOpts(spec, null);
  o.lock = [-1, -1];
  o.profiles = leftProfiles(spec);
  return summarize(runToEnd(createMatch(o)));
}

// leftProfiles for a match with in-match tactics: each side's three profiles once the human has
// left (the side's tacSets, the CPU's plain aiTacSets on easy). Each side keeps the tactic it has.
export function leftTactics(spec) {
  const out = [spec.tacSets[0], spec.tacSets[1]], h = spec.human;
  if ((h === 0 || h === 1) && spec.difficulty === 0) out[1 - h] = spec.aiTacSets[1 - h];
  return out;
}

// The rest of an abandoned match (SIM TO FULL TIME) runs with leftProfiles. A shoot-out under
// way or still to come is dropped (skipPens): the round simulates one instead (shootout()).
// In-match tactics (m.tactics): every side keeps its tactic as it stands, played with leftTactics
// (the match's own sets are rewritten: the spec's are never touched); the CPU's late changes
// (cpuTactics) go on in the simulated rest, the human's side never changes again.
export function abandon(m, spec) {
  const pr = leftProfiles(spec), tac = m.tactics, lt = tac !== null && spec.tacSets ? leftTactics(spec) : null;
  for (let t = 0; t < 2; t++) {
    const tm = m.teams[t];
    tm.ctrl = null; tm.lock = -1; tm.call = 0; tm.skill = pr[t];
    if (lt !== null) {
      const set = tac.sets[t];
      for (let k = 0; k < 3; k++) set[k] = lt[t][k];
      tm.skill = set[tac.cur[t]];
    }
  }
  if (m.state !== ST.PENS) runToEnd(m);
  skipPens(m);
  return m;
}

// ---- playing a round -----------------------------------------------------------------------
export function standingsOf(state) { return standings(state.table); }
export function positionOf(state, c) { return standings(state.table).indexOf(c) + 1; }

function scoreLine(r) {
  const s = `${CLUBS[r.h].code} ${r.hg}-${r.ag} ${CLUBS[r.a].code}`;
  return r.pens ? `${s} (${r.pens[0]}-${r.pens[1]} PENS)` : s;
}

// played = the finished engine match of the user's fixture, or null (quick sim / advance).
// opts = { simFrom: minute }: the match was abandoned at that minute and the rest simulated
// (report.fixture.played 2, simFrom = minute); otherwise played 1 for a played match, 0 else.
// opts.pens = [h, a]: the shoot-out the user played (m.pensScore). Used only for the user's
// own played fixture, and only when valid: two integers 0..99, not equal, on a cup round
// whose played score is level. Otherwise ignored, and shootout() decides as for any tie.
export function playRound(state, played, opts) {
  if (state.phase !== 'season' || state.round < 0 || state.round >= ROUNDS) return null;
  const o = opts && typeof opts === 'object' ? opts : {};
  const simFrom = played && Number.isFinite(o.simFrom) ? clampi(Math.floor(o.simFrom), 0, 90) : -1;
  const pp = o.pens;
  const pens = played && simFrom < 0 && Array.isArray(pp) && pp.length === 2 && Number.isInteger(pp[0]) && Number.isInteger(pp[1]) &&
    pp[0] >= 0 && pp[0] <= 99 && pp[1] >= 0 && pp[1] <= 99 && pp[0] !== pp[1] ? [pp[0], pp[1]] : null;
  return withRng(state, rng => playRoundR(state, played || null, rng, simFrom, false, pens));
}

function playRoundR(state, played, rng, simFrom, asPlayed, playedPens) {
  closeWindowR(state, rng);
  rotate(state);
  const round = state.round, kind = ROUND_KIND[round], P = state.players, uc = state.userClub;
  const posWas = positionOf(state, uc);
  const spec = matchSpec(state);
  const fx = roundFixtures(state, round);
  const specs = fx.map((f, fi) => (spec && spec.fi === fi ? spec : buildSpec(state, fi, f, -1)));
  const sums = specs.map(sp => {
    if (sp === spec && played) {
      if (played.state !== ST.FULLTIME || played.pensDue) abandon(played, spec);   // not over: the rest simulated
      return summarize(played);
    }
    if (sp === spec && asPlayed) return simulateAsPlayed(sp);
    return simulate(sp);
  });
  const news = [], res = [];
  // the user's starters who cannot play were covered for this match (lineupOf): say who
  if (spec && state.mode === 'manager') {
    const stored = state.clubs[uc].lineup, mine = spec.pids.slice(spec.human * 5, spec.human * 5 + 5);
    for (let s = 0; s < 5; s++) {
      const pid = stored[s];
      if (pid >= 0 && mine.indexOf(pid) < 0 && outWhy(state, pid)) addNews(state, `${dispName(P[pid])} ${outWhy(state, pid)} - ${dispName(P[mine[s]])} PLAYS`, news);
    }
  }
  // per fixture: the players who played (sp.pids by engine slot, then any subs), their kick-off
  // fitness and tackles
  const who = [], fit0 = [], tackles = [];
  const report = {
    season: state.season, round, label: ROUND_LABELS[round], kind, fixture: null,
    results: [], pos: 0, gate: 0, xp: 0, points: 0, wage: 0, news,
  };
  for (let fi = 0; fi < specs.length; fi++) {
    const sp = specs[fi], sum = sums[fi];
    const hg = clampi(sum.score[0], 0, 99), ag = clampi(sum.score[1], 0, 99);
    let pens = null;
    if (kind !== 'L' && hg === ag && sp === spec && played && playedPens) {
      pens = [playedPens[0], playedPens[1]];     // the shoot-out the user played
    } else if (kind !== 'L' && hg === ag) {
      // the fives that played (sp.pids: the stored line-ups unless a starter was covered; with
      // substitutions, the five on the pitch at the end)
      const ps = sum.persons, end = ps ? ps.occ.map(pi => personPid(sp, pi)) : sp.pids;
      const lh = end.slice(0, 5), la = end.slice(5, 10);
      pens = shootout(sp.seed, PEN_ORDER.map(s => P[lh[s]].sho), P[lh[0]].gk, PEN_ORDER.map(s => P[la[s]].sho), P[la[0]].gk);
    }
    // (with substitutions the person on the pitch at the time: sum.persons.scorer / assist)
    const pg = sum.persons;
    const goals = sum.goals.map((g, k) => ({
      t: g.t, pid: pg ? personPid(sp, pg.scorer[k]) : g.scorer >= 0 && g.scorer < 10 ? sp.pids[g.scorer] : -1,
      aid: pg ? personPid(sp, pg.assist[k]) : g.assist >= 0 && g.assist < 10 ? sp.pids[g.assist] : -1, min: clampi(g.min, 1, 90), og: g.og ? 1 : 0,
    }));
    const r = { h: sp.home, a: sp.away, hg, ag, pens, goals };
    res.push(r);
    report.results.push({ h: r.h, a: r.a, hg, ag, pens });
    // player stats, ratings, fitness: the ten starters by gi (as sp.pids), then (a played match
    // with substitutions) each sub who came on. With substitutions every person counts only his
    // own spell (sum.persons), and loses fitness for the share of the match he played: a sub who
    // played 20 minutes less than a starter, an unused one none (he is not in the list).
    const ratings = [], f0 = [], tk = [], ids = sp.pids.slice(), subs = [];
    fit0.push(f0); tackles.push(tk); who.push(ids);
    const per = sum.persons;
    const n = per ? 10 + per.slot.slice(10).filter(x => x >= 0).length : 10;
    for (let k = 0, pi = 0; k < n; k++, pi++) {
      if (k >= 10) { while (per.slot[pi] < 0) pi++; ids.push(personPid(sp, pi)); }
      const gi = k < 10 ? k : per.slot[pi], t = gi < 5 ? 0 : 1, slot = gi % 5, p = P[ids[k]];
      const gf = t ? ag : hg, ga = t ? hg : ag;
      const row = per ? per.pstat.slice(pi * PSTAT_N, pi * PSTAT_N + PSTAT_N) : sum.pstat.slice(gi * PSTAT_N, gi * PSTAT_N + PSTAT_N);
      const rat = matchRating(row, slot, gf, ga);
      if (k < 10) ratings.push(rat);
      else subs.push({ pid: p.id, gi, rat, min: clampi(per.on[pi], 1, 90) });
      f0.push(p.fit); tk.push(row[PSTAT.TACKLES]);
      const s = p.s, c = p.c;
      s.apps++; c.apps++;
      s.goals += row[PSTAT.GOALS]; c.goals += row[PSTAT.GOALS];
      s.assists += row[PSTAT.ASSISTS]; c.assists += row[PSTAT.ASSISTS];
      s.rat += rat; c.rat += rat;
      s.saves += row[PSTAT.SAVES];
      if (slot === 0 && ga === 0) s.cs++;
      const loss = slot === 0 ? FITNESS.LOSS_GK : FITNESS.LOSS;
      if (!isProId(state, p.id)) p.fit = Math.max(0, p.fit - (per ? Math.round(loss * per.share[pi]) : loss));
      if (isProId(state, p.id)) {
        // the share of the match he was at the controls: lock mode counts it in the engine
        // (ctrlShare: not idle); with the whole team it is the part played before SIM TO FULL TIME
        const share = !(sp === spec && played) ? 0 : spec.lock[t] >= 0 ? sum.ctrlShare[t] : simFrom >= 0 ? simFrom / 90 : 1;
        const xp = proXp(rat, Math.sign(gf - ga), share);
        const pr = state.pro;
        pr.xp += xp;
        report.xp += xp;
        while (pr.xp >= XP_PER_POINT) { pr.xp -= XP_PER_POINT; pr.points++; pr.earned++; report.points++; }
        if (row[PSTAT.GOALS] > 0) addNews(state, `${dispName(p)} SCORES ${row[PSTAT.GOALS] > 1 ? row[PSTAT.GOALS] + ' ' : ''}(${ROUND_LABELS[round]})`, news);
      }
    }
    if (kind === 'L') addToTable(state.table, r.h, r.a, hg, ag);
    // gate money
    if (kind === 'F') {
      const half = Math.floor(GATE_PER_STAR * CLUBS[r.h].stars / 2);
      state.clubs[r.h].budget = money(state.clubs[r.h].budget + half);
      state.clubs[r.a].budget = money(state.clubs[r.a].budget + half);
      if (r.h === uc || r.a === uc) report.gate = half;
    } else {
      const g = GATE_PER_STAR * CLUBS[r.h].stars;
      state.clubs[r.h].budget = money(state.clubs[r.h].budget + g);
      if (r.h === uc) report.gate = g;
    }
    if (sp === spec) {
      report.fixture = {
        fi, home: r.h, away: r.a, hg, ag, pens, human: spec.human,
        played: played ? (simFrom >= 0 ? 2 : 1) : 0, simFrom: played && simFrom >= 0 ? simFrom : 0,
        goals: goals.slice(), shots: sum.shots.slice(), saves: sum.saves.slice(),
        pids: sp.pids.slice(), ratings, subs,
      };
      addNews(state, `${kind !== 'L' ? 'CUP ' : ''}${ROUND_LABELS[round]}: ${scoreLine(r)}`, news);
    } else if (kind !== 'L') {
      addNews(state, `CUP ${ROUND_LABELS[round]}: ${scoreLine(r)}`, news);
    }
  }
  state.ledger.gate = money(state.ledger.gate + report.gate);
  state.results.push(res);
  cupAfterRound(state.cup, round, res);
  if (kind !== 'L') {
    for (const r of res) {
      if (r.h !== uc && r.a !== uc) continue;
      const w = tieWinner(r);
      if (kind === 'F') addNews(state, w === uc ? `${CLUBS[uc].code} WIN THE CUP!` : `${CLUBS[uc].code} LOSE THE CUP FINAL`, news);
      else if (w !== uc) addNews(state, `${CLUBS[uc].code} ARE OUT OF THE CUP`, news);
    }
    if (kind === 'F' && res.length && res[0].h !== uc && res[0].a !== uc) addNews(state, `${CLUBS[tieWinner(res[0])].code} WIN THE CUP`, news);
  }
  const injWas = P.map(p => p.inj);
  injuriesAndBans(state, rng, specs, who, fit0, tackles, news);
  // (each injury counted down a round first: longer than that is a new one)
  const hurt = state.clubs[uc].squad.find(pid => P[pid].inj > Math.max(0, injWas[pid] - 1));
  // recovery, pro wage, CPU line-ups
  for (const p of P) {
    if (p.club === -2) continue;
    if (isProId(state, p.id)) { p.fit = 100; continue; }
    p.fit = Math.min(100, p.fit + Math.ceil(FITNESS.RECOVER * (100 - p.fit)));
  }
  if (state.pro) { report.wage = state.pro.wage; state.pro.earnings = money(state.pro.earnings + state.pro.wage); }
  autoPickCpu(state);
  rotate(state);
  state.live = 0;
  report.pos = positionOf(state, uc);
  state.report = report;
  state.round++;
  if (state.round === 8) openWindowR(state, rng);
  // the story reads the round before the season's end ages the players and settles the money
  STORY.onRound(state, report, { posWas, hurt: hurt === undefined ? -1 : hurt });
  if (state.round === ROUNDS) { endSeasonR(state, rng); STORY.onReview(state); }
  return report;
}

// After a round: injuries count down every round, bans only when the player's club played;
// then each player who played (CPU sides too, never the pro) may be injured (more likely the
// more tired he kicked off) and booked from his tackles (3 bookings -> 1-match ban; a rare
// straight red -> 2). News of the user's club go into the report.
function injuriesAndBans(state, rng, specs, who, fit0, tackles, news) {
  const P = state.players, E = EXTRAS, uc = state.userClub;
  const playedClubs = [];
  for (const sp of specs) playedClubs.push(sp.home, sp.away);
  for (const p of P) {
    if (p.inj > 0) p.inj--;
    if (p.ban > 0 && p.club >= 0 && playedClubs.indexOf(p.club) >= 0) p.ban--;
  }
  for (let fi = 0; fi < specs.length; fi++) {
    const ids = who[fi];
    for (let gi = 0; gi < ids.length; gi++) {
      const pid = ids[gi], p = P[pid];
      if (isProId(state, pid)) continue;
      const mine = p.club === uc;
      if (rng.next() < injuryChance(fit0[fi][gi])) {
        let r = rng.next(), n = INJ_WEIGHTS.length;
        for (let k = 0; k < INJ_WEIGHTS.length; k++) { r -= INJ_WEIGHTS[k]; if (r < 0) { n = k + 1; break; } }
        p.inj = Math.max(p.inj, n);
        if (mine) addNews(state, `${dispName(p)} INJURED - ${n} ROUND${n > 1 ? 'S' : ''}`, news);
      }
      const t = tackles[fi][gi];
      if (t <= 0) continue;
      if (rng.next() < E.redPerMatch) {
        p.ban = Math.max(p.ban, E.banRed);
        if (mine) addNews(state, `${dispName(p)} SUSPENDED - ${E.banRed} MATCHES (RED CARD)`, news);
        continue;
      }
      let yellow = false;
      for (let k = 0; k < t && !yellow; k++) if (rng.next() < E.bookPerTackle) yellow = true;
      if (!yellow) continue;
      p.book++;
      if (p.book >= E.bookLimit) {
        p.book = 0;
        p.ban = Math.max(p.ban, E.banBookings);
        if (mine) addNews(state, `${dispName(p)} SUSPENDED - ${E.banBookings} MATCH (${E.bookLimit} BOOKINGS)`, news);
      }
    }
  }
}

// A save with live === 1 (the page closed during a played match): that fixture is simulated
// with the profiles as played (simulateAsPlayed), never the plain AI profiles, so walking out
// of a match cannot help the user. report.fixture.played = 0.
export function recoverLive(state) {
  if (state.live !== 1) return false;
  state.live = 0;
  if (state.phase === 'season' && state.round >= 0 && state.round < ROUNDS &&
      withRng(state, rng => playRoundR(state, null, rng, -1, true))) {
    addNews(state, 'MATCH ABANDONED - RESULT SIMULATED');
    if (state.report && state.report.news.length < REPORT_NEWS_MAX) state.report.news.push('MATCH ABANDONED - RESULT SIMULATED');
  }
  return true;
}

// ---- season end ------------------------------------------------------------------------------
function awards(state) {
  let ts = null, best = null;
  const P = state.players;
  let maxApps = 0;
  for (const p of P) if (p.s.apps > maxApps) maxApps = p.s.apps;
  const thr = Math.min(8, maxApps);
  for (const p of P) {
    const s = p.s;
    if (s.goals > 0) {
      if (!ts) ts = p;
      else {
        const t = ts.s;
        if (s.goals > t.goals || (s.goals === t.goals && (s.assists > t.assists || (s.assists === t.assists && s.apps < t.apps)))) ts = p;
      }
    }
    if (s.apps > 0 && s.apps >= thr) {
      if (!best) best = p;
      else {
        const b = best.s, l = s.rat * b.apps, r = b.rat * s.apps;
        if (l > r || (l === r && s.apps > b.apps)) best = p;
      }
    }
  }
  return {
    topScorer: ts ? { pid: ts.id, name: dispName(ts), club: ts.club, goals: ts.s.goals } : null,
    best: best ? { pid: best.id, name: dispName(best), club: best.club, rat: avgRating(best.s), apps: best.s.apps } : null,
  };
}

function cupRoundOf(state, c) {
  // 1 out in QF, 2 out in SF, 3 runner-up, 4 winner
  const res = state.results;
  const f = res[16] && res[16][0];
  if (f && (f.h === c || f.a === c)) return tieWinner(f) === c ? 4 : 3;
  if (res[10] && res[10].some(r => r.h === c || r.a === c)) return 2;
  return 1;
}

export function endSeason(state) {
  if (state.phase !== 'season' || state.round !== ROUNDS) return false;
  withRng(state, rng => endSeasonR(state, rng));
  STORY.onReview(state);
  return true;
}

function endSeasonR(state, rng) {
  const P = state.players, uc = state.userClub;
  state.window = 0; state.bids = [];
  // 1 awards
  const aw = awards(state);
  // 2 prize money, objective / target
  const order = standings(state.table);
  const prize = [0, 0, 0, 0, 0, 0, 0, 0];
  for (let i = 0; i < 8; i++) prize[order[i]] += LEAGUE_PRIZES[i];
  for (let c = 0; c < 8; c++) {
    const cr = cupRoundOf(state, c);
    prize[c] += cr === 4 ? CUP_PRIZES.winner : cr === 3 ? CUP_PRIZES.runnerUp : cr === 2 ? CUP_PRIZES.semi : 0;
  }
  for (let c = 0; c < 8; c++) state.clubs[c].budget = money(state.clubs[c].budget + prize[c]);
  const pos = order.indexOf(uc) + 1;
  let objective = null, bonus = 0, bonusPoints = 0, proRec = null;
  if (state.mode === 'manager') {
    const met = pos <= state.objective.target ? 1 : 0;
    objective = { kind: state.objective.kind, target: state.objective.target, met };
    if (met) bonus = money(OBJECTIVE_BONUS_MUL * valueAt(CLUBS[uc].base, 25));
    state.clubs[uc].budget = money(state.clubs[uc].budget + bonus);
    addNews(state, met ? 'BOARD: OBJECTIVE MET' : 'BOARD: OBJECTIVE MISSED');
  } else {
    const p = proPlayer(state), s = p.s;
    const met = proTargetMet(state);
    if (met) { bonusPoints = 3; state.pro.points += 3; state.pro.earned += 3; }
    proRec = { apps: s.apps, goals: s.goals, assists: s.assists, rat: avgRating(s), ovr: overall(p), targetMet: met ? 1 : 0 };
    addNews(state, met ? 'SEASON TARGET MET: +3 POINTS' : 'SEASON TARGET MISSED');
  }
  const cr = cupRoundOf(state, uc);
  // 3 history
  state.history.push({
    season: state.season, club: uc, pos, wonLeague: pos === 1 ? 1 : 0, wonCup: cr === 4 ? 1 : 0, cupRound: cr,
    objective, topScorer: aw.topScorer, best: aw.best, pro: proRec,
  });
  const champ = CLUBS[order[0]].code;
  addNews(state, `${champ} ARE CHAMPIONS`);
  const L = state.ledger;
  const review = {
    dev: [], retired: [], prize: prize[uc], budgetDelta: prize[uc] + bonus, bonusPoints, awards: aw,
    budgetStart: L.start, gate: L.gate, transfersIn: L.tin, transfersOut: L.tout,
    renewals: [],
  };
  state.offers = [];
  // 4 development, ageing, retirement, values, offers
  if (state.season < SEASONS) {
    const n = P.length;
    for (let i = 0; i < n; i++) {
      const p = P[i];
      if (p.club === -2) continue;
      let d;
      if (isProId(state, i)) {
        // the pro grows like a high-potential youngster (pot 90); skill points come on top and
        // are never trimmed away (his ceiling for this step is at least his current overall)
        const pot = p.pot;
        p.pot = Math.max(pot, overall(p));
        d = develop(p, rng, p.age, proDevScale(p.s));
        p.pot = pot;
      } else d = develop(p, rng, p.age);
      if (p.club === uc) review.dev.push({ pid: i, d });
    }
    for (let i = 0; i < n; i++) if (P[i].club !== -2) P[i].age++;
    // a season off every contract (the academy replacements below start on fresh ones)
    for (let i = 0; i < n; i++) if (P[i].club >= 0 && P[i].con > 0) P[i].con--;
    for (let i = 0; i < n; i++) {
      const p = P[i];
      if (p.club === -2 || isProId(state, i)) continue;
      if (!retires(p, rng)) continue;
      const from = p.club;
      // the academy replacement joins before the line-up is repaired, so a retiring keeper's
      // place in goal goes to a keeper
      _retire(state, i, from >= 0);
      let newPid = -1;
      if (from >= 0) newPid = youth(state, rng, p.pos, from, 17, 18);
      if (from >= 0) review.retired.push({ name: dispName(p), pos: p.pos, age: p.age, club: from, newPid });
    }
    for (const p of P) if (p.club !== -2) p.val = valueOf(p);
    expiringContracts(state, rng, review);
    if (state.mode === 'manager') academyIntake(state, rng);
    if (state.pro) state.pro.wage = proWage(proPlayer(state), CLUBS[uc].stars);
    makeOffers(state, rng, objective);
  }
  for (let c = 0; c < 8; c++) repair(state, c);
  state.review = review;
  state.phase = 'review';
}

// Contracts run out: CPU clubs (and every club in a pro career) renew for 2-3 seasons; the
// manager's expiring players wait in review.renewals for RENEW (a fee) or RELEASE.
function expiringContracts(state, rng, review) {
  const P = state.players;
  let mine = 0;
  for (const p of P) {
    if (p.club < 0 || p.con > 0) continue;
    if (isCpu(state, p.club)) p.con = ri(rng, EXTRAS.renewMin, EXTRAS.renewMax);
    else { review.renewals.push({ pid: p.id, fee: renewFee(p) }); mine++; }
  }
  if (mine) addNews(state, `${mine} CONTRACT${mine > 1 ? 'S' : ''} TO RENEW - SEASON REVIEW`);
}

// The summer's academy intake (manager): three 16-17-year-olds, potential by academy level.
// They wait outside every squad (club -2) until one is promoted; the rest are gone at the
// next season.
function academyIntake(state, rng) {
  const uc = state.userClub, E = EXTRAS, lv = clampi(state.academy.level, 1, E.academyMax);
  const band = ACADEMY_POT[lv], POSS = [0, 1, 1, 1, 2, 2, 2];
  state.academy.prospects = [];
  for (let k = 0; k < E.prospects; k++) {
    const pos = POSS[Math.floor(rng.next() * POSS.length)];
    const age = ri(rng, E.prospectAgeLo, E.prospectAgeHi);
    const pot = ri(rng, band[0], band[1]);
    const ovr = clampi(Math.min(CLUBS[uc].base - 15 + ri(rng, -3, 3), pot - 6), 40, 66);
    const p = newPlayer(state, rng, pos, age, ovr, -2, pot);
    p.con = E.youthCon;
    state.players.push(p);
    state.academy.prospects.push(p.id);
  }
}

function makeOffers(state, rng, objective) {
  const uc = state.userClub;
  const str = [];
  for (let c = 0; c < 8; c++) str.push(bestStrength(state, c));
  if (state.mode === 'player') {
    const p = proPlayer(state), o = overall(p), h = state.history[state.history.length - 1];
    const good = !!(h && h.pro && (h.pro.targetMet || (h.pro.apps > 0 && h.pro.rat >= 70)));
    const offer = c => {
      const w = proWage(p, CLUBS[c].stars) * (1 + 0.15 * rng.next());
      state.offers.push({ club: c, kind: 'transfer', wage: Math.max(1, Math.round(w)) });
    };
    if (good) {
      // clubs at or above his club's strength, strongest first, within reach of his overall
      let cands = [];
      for (let c = 0; c < 8; c++) if (c !== uc && str[c] >= str[uc] && str[c] <= Math.max(o + 8, str[uc] + 2)) cands.push(c);
      if (!cands.length) {
        for (let c = 0; c < 8; c++) if (c !== uc && str[c] >= str[uc]) cands.push(c);
        cands.sort((a, b) => (str[a] - str[b]) || (a - b));
        cands = cands.slice(0, 1);
      }
      cands.sort((a, b) => (str[b] - str[a]) || (a - b));
      for (const c of cands) {
        if (state.offers.length >= 3) break;
        if (state.offers.length && rng.next() < 0.3) continue;   // the strongest always calls
        offer(c);
      }
    } else if (rng.next() < 0.5) {
      // a poor season: at most one offer, from a similar or weaker club
      const cands = [];
      for (let c = 0; c < 8; c++) if (c !== uc && str[c] <= str[uc] + 2) cands.push(c);
      if (cands.length) offer(cands[Math.floor(rng.next() * cands.length)]);
    }
  } else if (objective && objective.met) {
    const cands = [];
    for (let c = 0; c < 8; c++) if (c !== uc && str[c] > str[uc]) cands.push(c);
    cands.sort((a, b) => (str[a] - str[b]) || (a - b));
    for (const c of cands) {
      if (state.offers.length >= 2) break;
      if (rng.next() < 0.4) continue;
      state.offers.push({ club: c, kind: 'job', wage: 0 });
    }
  }
  for (const of of state.offers) addNews(state, `OFFER FROM ${CLUBS[of.club].name}`);
}

// When a club that would exceed 10 takes the pro, its lowest-overall other player of his
// position (else the lowest outfielder) goes to the free agents.
function releaseForPro(state, c) {
  const P = state.players, pro = proPlayer(state);
  let w = -1;
  for (const pass of [pro.pos, -1]) {
    for (const pid of state.clubs[c].squad) {
      const p = P[pid];
      if (pid === state.proId || p.pos === 0 || (pass >= 0 && p.pos !== pass)) continue;
      if (w < 0 || overall(p) < overall(P[w])) w = pid;
    }
    if (w >= 0) break;
  }
  if (w >= 0) _move(state, w, -1, 0);
}

function transferPro(state, rng, to) {
  const from = state.userClub;
  _move(state, state.proId, to, 0);
  signCon(state, rng, state.proId);
  if (state.clubs[to].squad.length > SQUAD.MAX) releaseForPro(state, to);
  for (let g = 0; g < 10; g++) {
    const k = squadCounts(state, from);
    if (k.n >= SQUAD.MIN && k.gk >= 1 && k.out >= 5) break;
    backfillOne(state, rng, from, k.gk < 1 ? 0 : undefined);
  }
  state.userClub = to;
  autoPick(state, from); autoPick(state, to);
}

// What each season-end choice leads to: the strength of the five the user's club fields when
// the next season starts (offers[i], then stay), found by running nextSeason on copies, so the
// offers page shows exactly what the hub will (the pro in the side, the academy and repairs
// done). [] when there is no next season.
export function offerStrengths(state) {
  if (state.phase !== 'review' || state.season >= SEASONS) return { offers: [], stay: 0 };
  const after = i => {
    const t = JSON.parse(JSON.stringify(state));
    return nextSeason(t, i).ok ? clubStrength(t, t.userClub) : 0;
  };
  const offers = [];
  for (let i = 0; i < state.offers.length; i++) offers.push(after(i));
  return { offers, stay: after(-1) };
}

export function nextSeason(state, offerIndex) {
  if (state.phase !== 'review') return no('NOT AT SEASON END');
  if (state.season >= SEASONS) {
    state.phase = 'done'; state.review = null; state.offers = [];
    addNews(state, 'CAREER OVER');
    STORY.onEnd(state);
    return ok();
  }
  const oi = Number.isInteger(offerIndex) ? offerIndex : -1;
  if (oi >= state.offers.length || oi < -1) return no('NO SUCH OFFER');
  const left = state.userClub;
  let offerWage = 0;
  withRng(state, rng => {
    settleRenewals(state, rng, oi >= 0 && state.offers[oi].kind === 'job');
    state.academy.prospects = [];             // the prospects nobody promoted are gone
    if (oi >= 0) {
      const of = state.offers[oi];
      if (of.kind === 'transfer') {
        transferPro(state, rng, of.club);
        offerWage = of.wage;
        addNews(state, `${dispName(proPlayer(state))} JOINS ${CLUBS[of.club].name}`);
      } else {
        const old = state.userClub;
        state.userClub = of.club;
        autoPick(state, old);
        addNews(state, `NEW JOB: MANAGER OF ${CLUBS[of.club].name}`);
      }
    }
    const newJob = oi >= 0 && state.offers[oi].kind === 'job';
    state.results = []; state.table = emptyTable(); state.bids = []; state.offers = [];
    state.review = null; state.report = null;
    for (const p of state.players) {
      const s = p.s;
      s.apps = 0; s.goals = 0; s.assists = 0; s.rat = 0; s.cs = 0; s.saves = 0;
      p.fit = 100;
      p.inj = 0; p.book = 0;                  // injuries heal over the summer; bans carry over
    }
    // a new manager starts from the club's best five, not the last CPU rotation
    if (newJob) autoPick(state, state.userClub);
    state.season++; state.round = 0; state.phase = 'season'; state.live = 0; state.window = 0;
    // free-agent top-up with 17-20-year-olds, position furthest below 2 GK / 5 DF / 5 FW
    for (let g = 0; g < 40 && state.freeAgents.length < FREE_AGENTS.COUNT; g++) {
      const k = [0, 0, 0];
      for (const pid of state.freeAgents) k[state.players[pid].pos]++;
      const def = [FREE_AGENTS.GK - k[0], FREE_AGENTS.DF - k[1], FREE_AGENTS.FW - k[2]];
      let pos = 0;
      for (let i = 1; i < 3; i++) if (def[i] > def[pos]) pos = i;
      youth(state, rng, pos, -1, 17, 20);
    }
    startSeason(state, rng);
    // a transfer offer's wage stands if it beats the formula wage
    if (offerWage > 0) state.pro.wage = Math.max(state.pro.wage, offerWage);
  });
  STORY.onSeason(state, state.userClub !== left, left);
  return ok();
}

// Renewals still undecided when the next season starts: a manager leaving for a new job
// leaves them to the old club (it renews, as CPU clubs do); otherwise each leaves as a free
// agent, unless the squad cannot lose him (then he stays one more season, no fee).
function settleRenewals(state, rng, newJob) {
  const rv = state.review;
  if (!rv || !rv.renewals) return;
  const list = rv.renewals.slice();
  rv.renewals = [];
  for (const x of list) {
    const p = state.players[x.pid];
    if (p.club !== state.userClub) continue;
    if (newJob) p.con = ri(rng, EXTRAS.renewMin, EXTRAS.renewMax);
    else if (moveWhy(state, x.pid, -1, 0) === '') {
      _move(state, x.pid, -1, 0);
      addNews(state, `${dispName(p)} LEAVES - CONTRACT ENDED`);
    } else {
      p.con = 1;
      addNews(state, `${dispName(p)} STAYS ONE MORE SEASON`);
    }
  }
}

// ---- contracts and the academy (manager; Phase 4) -------------------------------------------
function reviewOpen(state) { return state.mode === 'manager' && state.phase === 'review' && !!state.review; }
function renewalIndex(state, pid) {
  if (!reviewOpen(state) || !Array.isArray(state.review.renewals)) return -1;
  return state.review.renewals.findIndex(x => x.pid === pid);
}

export function checkRenew(state, pid) {
  if (state.mode !== 'manager') return no('MANAGER ONLY');
  const i = renewalIndex(state, pid);
  if (i < 0) return no('NO CONTRACT TO RENEW');
  const fee = state.review.renewals[i].fee;
  if (state.clubs[state.userClub].budget < fee) return no('NOT ENOUGH MONEY');
  return ok({ price: fee, index: i });
}
// RENEW: pays the fee (ledger.fees) for a new 2-3 season contract.
export function renewContract(state, pid) {
  const r = checkRenew(state, pid);
  if (!r.ok) return r;
  const p = state.players[pid], club = state.clubs[state.userClub];
  club.budget = money(club.budget - r.price);
  state.ledger.fees = money(state.ledger.fees + r.price);
  state.review.renewals.splice(r.index, 1);
  p.con = withRng(state, rng => ri(rng, EXTRAS.renewMin, EXTRAS.renewMax));
  addNews(state, `RENEWED ${dispName(p)} - ${p.con} SEASONS $${r.price}K`);
  return ok({ price: r.price, con: p.con });
}

export function checkRelease(state, pid) {
  if (state.mode !== 'manager') return no('MANAGER ONLY');
  const i = renewalIndex(state, pid);
  if (i < 0) return no('NO CONTRACT TO END');
  const why = moveWhy(state, pid, -1, 0);
  if (why) return no(why);
  return ok({ index: i });
}
// RELEASE: he leaves as a free agent (refused below the minimum squad, or without a keeper).
export function releaseContract(state, pid) {
  const r = checkRelease(state, pid);
  if (!r.ok) return r;
  state.review.renewals.splice(r.index, 1);
  _move(state, pid, -1, 0);
  addNews(state, `${dispName(state.players[pid])} LEAVES - CONTRACT ENDED`);
  return ok();
}

export function checkPromote(state, index) {
  if (state.mode !== 'manager') return no('MANAGER ONLY');
  if (!reviewOpen(state)) return no('NOT AT SEASON END');
  const pr = state.academy.prospects;
  if (!Number.isInteger(index) || index < 0 || index >= pr.length) return no('NO SUCH PROSPECT');
  if (state.clubs[state.userClub].squad.length >= SQUAD.MAX) return no(`YOUR SQUAD IS FULL (${SQUAD.MAX})`);
  return ok({ pid: pr[index] });
}
// PROMOTE one prospect onto a 3-season contract; the others are gone.
export function promoteProspect(state, index) {
  const r = checkPromote(state, index);
  if (!r.ok) return r;
  const p = state.players[r.pid];
  state.academy.prospects = [];
  p.con = EXTRAS.youthCon;
  _move(state, r.pid, state.userClub, 0);
  addNews(state, `${dispName(p)} PROMOTED FROM THE ACADEMY`);
  return r;
}

export function checkUpgrade(state) {
  if (state.mode !== 'manager') return no('MANAGER ONLY');
  if (state.phase !== 'season') return no('ONLY DURING THE SEASON');
  const lv = state.academy.level;
  if (lv >= EXTRAS.academyMax) return no('ACADEMY AT THE TOP LEVEL');
  const cost = academyCost(lv);
  if (state.clubs[state.userClub].budget < cost) return no('NOT ENOUGH MONEY');
  return ok({ price: cost, level: lv + 1 });
}
// UPGRADE the academy one level (ledger.academy); it shows from the next intake.
export function upgradeAcademy(state) {
  const r = checkUpgrade(state);
  if (!r.ok) return r;
  const club = state.clubs[state.userClub];
  club.budget = money(club.budget - r.price);
  state.ledger.academy = money(state.ledger.academy + r.price);
  state.academy.level = r.level;
  addNews(state, `ACADEMY UPGRADED TO LEVEL ${r.level} - $${r.price}K`);
  return r;
}

// ---- legacy ----------------------------------------------------------------------------------
// Weighted by expectation, not raw trophies: each season's finish is compared with what was
// expected (the board's objective line for a manager; the club's stars for a pro), and
// trophies and awards count more the smaller the club (a 1-star title is worth 6x a 5-star one).
const GRADES = ['S', 'A', 'B', 'C', 'D'];
export const TROPHY_WEIGHT = [1, 3, 2.2, 1.5, 0.9, 0.5];      // by club stars
const EXPECT_BY_STARS = [7, 7, 6, 5, 3, 2];                   // expected finish by club stars
function expectedPos(r) {
  return r.objective ? r.objective.target : EXPECT_BY_STARS[CLUBS[r.club].stars];
}
export function legacy(state) {
  const H = state.history, lines = [];
  let score = 0, leagues = 0, cups = 0, objs = 0, awardsWon = 0, places = 0, trophy = 0;
  const manager = state.mode === 'manager';
  for (const r of H) {
    const w = TROPHY_WEIGHT[CLUBS[r.club].stars];
    leagues += r.wonLeague; cups += r.wonCup;
    if (r.objective && r.objective.met) objs++;
    places += expectedPos(r) - r.pos;
    trophy += w * (r.wonLeague * 10 + r.wonCup * 6 + (r.cupRound === 3 ? 2 : 0));
  }
  trophy = Math.round(trophy);
  const sign = n => (n > 0 ? '+' : '') + n;
  let cut;
  if (manager) {
    score += 2 * trophy + 5 * places + 5 * objs;
    for (const r of H) {
      const w = TROPHY_WEIGHT[CLUBS[r.club].stars];
      if (r.topScorer && r.topScorer.club === r.club) { score += 3 * w; awardsWon++; }
      if (r.best && r.best.club === r.club) { score += 3 * w; awardsWon++; }
    }
    lines.push(`LEAGUE TITLES ${leagues}  CUPS ${cups}`, `TROPHY POINTS ${trophy} (BY CLUB STARS)`,
      `PLACES VS EXPECTED ${sign(places)}`, `OBJECTIVES MET ${objs} OF ${H.length}`);
    cut = [130, 75, 40, 15];
  } else {
    const p = proPlayer(state), c = p.c;
    let targets = 0;
    for (const r of H) {
      if (r.topScorer && r.topScorer.pid === state.proId) { score += 10; awardsWon++; }
      if (r.best && r.best.pid === state.proId) { score += 10; awardsWon++; }
      if (r.pro && r.pro.targetMet) { score += 6; targets++; }
    }
    score += trophy + 2 * places;
    const avg = avgRating(c);
    score += Math.round(c.goals * (p.pos === 2 ? 1 : 2) + c.assists + Math.max(0, avg - 60) + Math.max(0, overall(p) - 60));
    lines.push(`APPS ${c.apps}  GOALS ${c.goals}  ASSISTS ${c.assists}`, `AVERAGE RATING ${fmtRating(avg)}  OVERALL ${overall(p)}`,
      `TARGETS MET ${targets} OF ${H.length}`, `LEAGUE TITLES ${leagues}  CUPS ${cups}`,
      `TROPHY POINTS ${trophy} (BY CLUB STARS)`, `PLACES VS EXPECTED ${sign(places)}`);
    cut = [150, 105, 65, 30];
  }
  lines.push(`AWARDS ${awardsWon}`);
  score = Math.max(0, Math.round(score));
  let gi = 4;
  for (let i = 0; i < 4; i++) if (score >= cut[i]) { gi = i; break; }
  return { grade: GRADES[gi], score, lines };
}
