// SUMMER CUP logic tests (docs/specs/phase3-1-tournament.md section 6): src/tournament/logic.js
// under Node. The draw, the fixtures, tables and tie-breaks, the knockout pairing, shoot-outs,
// played results used verbatim, whole cups end to end (the engine and a fast stand-in), the
// strict decoder (fuzzed), live recovery, abandoned matches and the elimination path.
//
//   node tools/tournament_test.mjs

import * as L from '../src/tournament/logic.js';
import * as Tm from '../src/teams/teams.js';
import * as Records from '../src/records.js';
import { createMatch, stepMatch, matchOver, makeInputSlot } from '../src/sim/match.js';
import { ST } from '../src/sim/defs.js';
import { tieWinner } from '../src/career/schedule.js';
import { Rng } from '../src/sim/rng.js';

const results = [];
let failed = 0;
function check(name, ok, detail) {
  results.push({ name, ok });
  if (!ok) failed++;
  console.log(`${ok ? 'PASS' : 'FAIL'}  ${name}${detail ? '  — ' + detail : ''}`);
}
const same = (a, b) => JSON.stringify(a) === JSON.stringify(b);
const clone = (x) => JSON.parse(JSON.stringify(x));
const E = Tm.defaultEdits();

// A fast stand-in for the engine: a seeded score.
const fakeSim = (e, cup, h, a, seed) => { const r = new Rng(seed ^ 0x1234567); return [Math.floor(r.next() * 4), Math.floor(r.next() * 4)]; };
const levelSim = () => [1, 1];
// Human results for a round: { fi: { hg, ag, pens } } from a function of the fixture.
function humanPlayed(cup, fn) {
  const out = {};
  L.fixtures(cup, cup.round).forEach((f, fi) => { if (L.isHumanFixture(cup, f)) out[fi] = fn(f, fi); });
  return out;
}
function runCup(cup, sim, played, base) {
  let guard = 0;
  while (cup.round < L.ROUNDS && guard++ < 10) {
    if (!L.playRound(cup, E, { played: humanPlayed(cup, played || (() => ({ hg: 2, ag: 1, pens: null }))), sim, base })) return false;
  }
  return cup.round === L.ROUNDS;
}

// ---- the draw ---------------------------------------------------------------------------------
{
  const errs = [];
  const seen = [new Set(), new Set()];
  for (let seed = 1; seed <= 300; seed++) {
    for (const kind of L.KINDS) {
      const p1 = seed % 16, p2 = kind === 'vs' ? (seed * 7 + 3) % 16 === p1 ? (p1 + 1) % 16 : (seed * 7 + 3) % 16 : -1;
      const c = L.newCup({ seed, kind, clubs: [p1, p2], diff: seed % 5 });
      if (!c) { errs.push(`newCup ${seed} ${kind}`); continue; }
      const all = [].concat(...c.groups);
      if (c.groups.length !== 4 || c.groups.some(g => g.length !== 4) || new Set(all).size !== 16 || all.some(x => x < 0 || x > 15)) errs.push(`groups ${seed}`);
      if (new Set(c.coin).size !== 16) errs.push(`coin ${seed}`);
      if (kind === 'vs') {
        const g1 = c.groups.findIndex(g => g.includes(p1)), g2 = c.groups.findIndex(g => g.includes(p2));
        if (g1 === g2) errs.push(`vs same group ${seed}`);
      }
      if (kind === '1p') { seen[0].add(c.groups.findIndex(g => g.includes(p1))); seen[1].add(c.groups[c.groups.findIndex(g => g.includes(p1))].indexOf(p1)); }
      if (!same(c, L.newCup({ seed, kind, clubs: [p1, p2], diff: seed % 5 }))) errs.push(`not deterministic ${seed}`);
      if (c.round !== 0 || c.results.length || c.cur.length !== 8 || c.cur.some(x => x !== null) || c.live !== -1) errs.push(`start ${seed}`);
    }
  }
  // two different seeds draw differently (almost always)
  let diffDraws = 0;
  for (let s = 1; s <= 50; s++) if (!same(L.newCup({ seed: s, kind: '1p', clubs: [0, -1], diff: 2 }).groups, L.newCup({ seed: s + 1000, kind: '1p', clubs: [0, -1], diff: 2 }).groups)) diffDraws++;
  // bad arguments
  const bads = [null, {}, { seed: 1, kind: 'x', clubs: [0, -1], diff: 2 }, { seed: 1, kind: '1p', clubs: [16, -1], diff: 2 },
    { seed: 1, kind: '1p', clubs: [0, 3], diff: 2 }, { seed: 1, kind: 'vs', clubs: [4, 4], diff: 2 }, { seed: 1, kind: 'vs', clubs: [4, -1], diff: 2 },
    { seed: 1, kind: 'coop', clubs: [2, -1], diff: 5 }, { seed: 1, kind: 'coop', clubs: [2, -1], diff: 1.5 }];
  for (const b of bads) if (L.newCup(b) !== null) errs.push(`bad args accepted ${JSON.stringify(b)}`);
  check('draw: 4 groups of 4 (all 16 clubs), a 16-way coin, deterministic by seed; VERSUS clubs always in different groups; bad args -> null',
    errs.length === 0 && diffDraws >= 48, errs.slice(0, 5).join('; ') + ` (${diffDraws}/50 seeds draw differently)`);
  check('draw: a human club lands in every group and every seat over the seeds', seen[0].size === 4 && seen[1].size === 4, `groups ${[...seen[0]]}, seats ${[...seen[1]]}`);
}

// ---- fixtures ---------------------------------------------------------------------------------
{
  const errs = [];
  const c = L.newCup({ seed: 77, kind: '1p', clubs: [5, -1], diff: 2 });
  const pairs = new Map();
  for (let r = 0; r < 3; r++) {
    const fx = L.fixtures(c, r);
    if (fx.length !== 8) errs.push(`md${r + 1} ${fx.length}`);
    const ids = [].concat(...fx);
    if (new Set(ids).size !== 16) errs.push(`md${r + 1}: a club twice`);
    for (let fi = 0; fi < 8; fi++) {
      const [h, a] = fx[fi], g = fi >> 1;
      if (!c.groups[g].includes(h) || !c.groups[g].includes(a)) errs.push(`md${r + 1} ${fi} outside group ${g}`);
      const k = Math.min(h, a) + '-' + Math.max(h, a);
      pairs.set(k, (pairs.get(k) || 0) + 1);
    }
  }
  if (pairs.size !== 24 || [...pairs.values()].some(n => n !== 1)) errs.push(`pairs ${pairs.size}`);
  if (L.fixtures(c, 3).length || L.fixtures(c, 4).length || L.fixtures(c, 5).length) errs.push('knockouts drawn early');
  check('fixtures: 3 matchdays x 8, every club once a matchday, inside its group, every pair of a group exactly once (24); knockouts not drawn yet',
    errs.length === 0, errs.join('; '));
}

// ---- tables and tie-breaks ----------------------------------------------------------------------
// A hand-made group stage: results put in directly (fixture order), the rest 0-0.
function withGroup(seed, scores) {
  const c = L.newCup({ seed, kind: '1p', clubs: [0, -1], diff: 2 });
  for (let r = 0; r < 3; r++) {
    const fx = L.fixtures(c, r);
    c.results.push(fx.map(([h, a], fi) => {
      const s = scores(r, fi, h, a) || [0, 0];
      return { h, a, hg: s[0], ag: s[1], pens: null, how: L.isHumanFixture(c, [h, a]) ? 1 : 0 };
    }));
    c.round = r + 1;
  }
  c.cur = L.fixtures(c, 3).map(() => null);
  return c;
}
{
  const errs = [];
  // group A only (fi 0, 1 each matchday); seats s0..s3
  const c0 = L.newCup({ seed: 5, kind: '1p', clubs: [0, -1], diff: 2 }), A = c0.groups[0];
  // s0 beats everyone 1-0; s1 and s2 both 1 win (vs s3) 1 loss (vs s0) and draw each other,
  // s1's win 3-0, s2's 3-0 too, s1 v s2 a 2-2 draw: level on pts, gd, gf -> head-to-head level
  // too -> the coin. Then flip one score so gd decides.
  const S = (r, fi, h, a, tbl) => {
    if (fi > 1) return null;
    const k = A.indexOf(h) + '' + A.indexOf(a);
    return tbl[k] || null;
  };
  const base = { '01': [1, 0], '23': [3, 0], '02': [1, 0], '31': [0, 3], '30': [0, 1], '12': [2, 2] };
  const c = withGroup(5, (r, fi, h, a) => S(r, fi, h, a, base));
  const t = L.groupTable(c, 0, false), o = L.groupOrder(c, 0, false);
  if (t[A[0]].pts !== 9 || t[A[1]].pts !== 4 || t[A[2]].pts !== 4 || t[A[3]].pts !== 0) errs.push(`pts ${A.map(x => t[x].pts)}`);
  if (t[A[1]].p !== 3 || t[A[1]].w !== 1 || t[A[1]].d !== 1 || t[A[1]].l !== 1 || t[A[1]].gf !== 5 || t[A[1]].ga !== 3) errs.push(`row ${JSON.stringify(t[A[1]])}`);
  const coinFirst = c.coin[A[1]] < c.coin[A[2]] ? A[1] : A[2];
  if (o[0] !== A[0] || o[3] !== A[3] || o[1] !== coinFirst) errs.push(`coin order ${o} (coin ${c.coin[A[1]]}/${c.coin[A[2]]})`);
  // the same after a reload (the coin is stored)
  if (!same(L.groupOrder(L.decodeCup(L.encodeCup(c)), 0, false), o)) errs.push('order changed after reload');
  // goal difference: s2 beats s3 4-0 instead of 3-0
  const c2 = withGroup(5, (r, fi, h, a) => S(r, fi, h, a, Object.assign({}, base, { '23': [4, 0] })));
  if (L.groupOrder(c2, 0, false)[1] !== A[2]) errs.push('gd');
  // goals for: s1 beats s3 4-1, s2 beats s3 3-0: same gd, s1 more goals
  const c3 = withGroup(5, (r, fi, h, a) => S(r, fi, h, a, Object.assign({}, base, { '31': [1, 4] })));
  if (L.groupOrder(c3, 0, false)[1] !== A[1]) errs.push('gf');
  // a three-way tie: s1 beats s2 2-1, s2 beats s3 2-1, s3 beats s1 2-1, each loses 0-1 to s0
  // -> all on 3 pts, gd -1, gf 3, head-to-head 3 each -> the coin among the three
  const tri = { '01': [1, 0], '02': [1, 0], '30': [0, 1], '12': [2, 1], '23': [2, 1], '31': [2, 1] };
  const c4 = withGroup(5, (r, fi, h, a) => S(r, fi, h, a, tri));
  const o4 = L.groupOrder(c4, 0, false), rest = [A[1], A[2], A[3]].sort((x, y) => c4.coin[x] - c4.coin[y]);
  if (o4[0] !== A[0] || !same(o4.slice(1), rest)) errs.push(`three-way coin ${o4} want ${rest}`);
  // head-to-head deciding two: s1 (W s0 1-0, L s2 0-1, W s3 2-0) and s2 (L s0 0-1, W s1 1-0,
  // W s3 2-0) both 6 pts, 3-1: s2 beat s1
  const h2h = { '01': [0, 1], '02': [1, 0], '30': [0, 0], '12': [0, 1], '23': [2, 0], '31': [0, 2] };
  const c5 = withGroup(5, (r, fi, h, a) => S(r, fi, h, a, h2h));
  const t5 = L.groupTable(c5, 0, false), o5 = L.groupOrder(c5, 0, false);
  const lvl = t5[A[1]].pts === t5[A[2]].pts && t5[A[1]].gf === t5[A[2]].gf && t5[A[1]].ga === t5[A[2]].ga;
  if (!lvl || o5[0] !== A[2] || o5[1] !== A[1]) errs.push(`h2h ${o5} level ${lvl} (coin s1 ${c5.coin[A[1]]} s2 ${c5.coin[A[2]]})`);
  // the mirror (seats 1 and 2 swap roles): s1 beat s2, so s1 first - whatever the coin says
  const sw = [0, 2, 1, 3];
  const mirror = (tbl) => (r, fi, h, a) => {
    if (fi > 1) return null;
    const x = sw[A.indexOf(h)], y = sw[A.indexOf(a)];
    if (tbl[x + '' + y]) return tbl[x + '' + y];
    const v = tbl[y + '' + x];
    return v ? [v[1], v[0]] : null;
  };
  const o6 = L.groupOrder(withGroup(5, mirror(h2h)), 0, false);
  if (o6[0] !== A[1] || o6[1] !== A[2]) errs.push(`h2h mirror ${o6}`);
  check('tables: P W D L GF GA PTS (3 / 1 / 0); order by points, goal difference, goals for, head-to-head, then the stored coin (two- and three-way ties; same order after a reload)',
    errs.length === 0, errs.join('; '));
}

// ---- knockout pairing ---------------------------------------------------------------------------
{
  const errs = [];
  for (let seed = 1; seed <= 20; seed++) {
    const c = L.newCup({ seed, kind: '1p', clubs: [seed % 16, -1], diff: 2 });
    for (let r = 0; r < 3; r++) L.playRound(c, E, { played: humanPlayed(c, () => ({ hg: 1, ag: 0 })), sim: fakeSim });
    const s = [0, 1, 2, 3].map(g => L.groupOrder(c, g, false));
    const qf = L.fixtures(c, 3);
    if (!same(qf, [[s[0][0], s[1][1]], [s[1][0], s[0][1]], [s[2][0], s[3][1]], [s[3][0], s[2][1]]])) errs.push(`qf ${seed}`);
    L.playRound(c, E, { played: humanPlayed(c, () => ({ hg: 1, ag: 0 })), sim: fakeSim });
    const w = c.results[3].map(tieWinner), sf = L.fixtures(c, 4);
    if (!same(sf, [[w[0], w[2]], [w[1], w[3]]])) errs.push(`sf ${seed}`);
    L.playRound(c, E, { played: humanPlayed(c, () => ({ hg: 1, ag: 0 })), sim: fakeSim });
    const f = L.fixtures(c, 5);
    if (!same(f, [[tieWinner(c.results[4][0]), tieWinner(c.results[4][1])]])) errs.push(`f ${seed}`);
    L.playRound(c, E, { played: humanPlayed(c, () => ({ hg: 1, ag: 0 })), sim: fakeSim });
    if (L.champion(c) !== tieWinner(c.results[5][0]) || c.cur.length !== 0) errs.push(`champion ${seed}`);
  }
  check('knockouts: QF A1-B2, B1-A2, C1-D2, D1-C2; SF W(QF1) v W(QF3), W(QF2) v W(QF4); final; the champion is the final\'s winner', errs.length === 0, errs.slice(0, 4).join('; '));
}

// ---- shoot-outs: level knockouts, played pens verbatim --------------------------------------------
{
  const errs = [];
  const c = L.newCup({ seed: 31, kind: '1p', clubs: [3, -1], diff: 2 });
  runCup(c, levelSim, () => ({ hg: 2, ag: 2, pens: [5, 4] }));
  for (let r = 0; r < 6; r++) for (const x of c.results[r]) {
    if (r < 3 && x.pens !== null) errs.push(`group pens r${r}`);
    if (r >= 3 && (!x.pens || x.pens[0] === x.pens[1] || x.hg !== x.ag)) errs.push(`ko r${r} ${JSON.stringify(x)}`);
    if (r >= 3 && L.isHumanFixture(c, [x.h, x.a]) && !same(x.pens, [5, 4])) errs.push(`played pens not verbatim r${r}`);
  }
  // played pens that are not a decided shoot-out (equal, out of range) are replaced by a simulated one
  const c2 = L.newCup({ seed: 32, kind: '1p', clubs: [3, -1], diff: 2 });
  runCup(c2, levelSim, () => ({ hg: 0, ag: 0, pens: [3, 3] }));
  for (let r = 3; r < 6; r++) for (const x of c2.results[r]) if (!x.pens || x.pens[0] === x.pens[1]) errs.push(`bad pens kept r${r}`);
  // a played group match with pens given: no pens (the group stage has none)
  const c3 = L.newCup({ seed: 33, kind: '1p', clubs: [3, -1], diff: 2 });
  L.playRound(c3, E, { played: humanPlayed(c3, () => ({ hg: 1, ag: 1, pens: [4, 2] })), sim: fakeSim });
  if (c3.results[0].some(x => x.pens !== null)) errs.push('group pens kept');
  // a played result is stored verbatim (score and how)
  const hx = c3.results[0].find(x => L.isHumanFixture(c3, [x.h, x.a]));
  if (!hx || hx.hg !== 1 || hx.ag !== 1 || hx.how !== L.HOW.PLAYED) errs.push(`played result ${JSON.stringify(hx)}`);
  check('shoot-outs: every level knockout has a decided shoot-out (simulated, or the played one verbatim); a bad played one is simulated; never in the group stage',
    errs.length === 0, errs.slice(0, 4).join('; '));
}

// ---- whole cups --------------------------------------------------------------------------------
{
  const errs = [];
  let n = 0;
  for (let seed = 1; seed <= 300; seed++) {
    const kind = L.KINDS[seed % 3];
    const p1 = (seed * 5) % 16, p2 = kind === 'vs' ? (p1 + 1 + seed % 15) % 16 : -1;
    const c = L.newCup({ seed, kind, clubs: [p1, p2], diff: seed % 5 });
    const ok = runCup(c, fakeSim, (f, fi) => { const r = new Rng(seed * 31 + fi); const a = Math.floor(r.next() * 4), b = Math.floor(r.next() * 4); return { hg: a, ag: b, pens: a === b ? [4, 3] : null }; });
    if (!ok) { errs.push(`seed ${seed} stuck at ${c.round}`); continue; }
    if (L.champion(c) < 0) errs.push(`no champion ${seed}`);
    for (let r = 3; r < 6; r++) for (const x of c.results[r]) if (x.hg === x.ag && !(x.pens && x.pens[0] !== x.pens[1])) errs.push(`level ko without pens ${seed}`);
    const fins = [p1].concat(p2 >= 0 ? [p2] : []).map(x => L.finishOf(c, x));
    if (fins.some(f => f.stage === 4) !== (L.humanOf(c, L.champion(c)) >= 0)) errs.push(`finish ${seed}`);
    const dec = L.decodeCup(L.encodeCup(c));
    if (!dec || !same(dec, c)) errs.push(`decode ${seed}`);
    n++;
  }
  check(`whole cups (fast stand-in): ${n} cups end to end over 1P / VERSUS / co-op, one champion each, never a level knockout without a shoot-out, finishes agree, every cup decodes`,
    errs.length === 0 && n === 300, errs.slice(0, 4).join('; '));
}
{
  // the engine: CPU v CPU through Teams.matchSpec / matchOpts (CLEAR NIGHT, no feel)
  const errs = [];
  const t0 = Date.now();
  let goals = 0, games = 0, pens = 0;
  for (let seed = 1; seed <= 6; seed++) {
    const c = L.newCup({ seed: seed * 101, kind: L.KINDS[seed % 3], clubs: [seed, seed % 3 === 1 ? seed + 4 : -1], diff: seed % 5 });
    const snap = clone(c);
    if (!runCup(c, undefined, () => ({ hg: 1, ag: 0 }))) { errs.push(`seed ${seed} stuck`); continue; }
    if (L.champion(c) < 0) errs.push(`no champion ${seed}`);
    for (let r = 0; r < 6; r++) for (const x of c.results[r]) { if (x.how === 0) { goals += x.hg + x.ag; games++; } if (x.pens) pens++; }
    // deterministic: the same cup played again gives the same results
    if (seed <= 2) { runCup(snap, undefined, () => ({ hg: 1, ag: 0 })); if (!same(snap, c)) errs.push(`not deterministic ${seed}`); }
  }
  const avg = goals / games;
  check(`whole cups (engine): 6 cups, ${games} CPU v CPU matches, ${(avg).toFixed(2)} goals a match, ${pens} shoot-outs, deterministic (${((Date.now() - t0) / 1000).toFixed(1)} s)`,
    errs.length === 0 && avg > 0.5 && avg < 8, errs.slice(0, 4).join('; '));
}

// ---- human matches: matchFor ----------------------------------------------------------------------
{
  const errs = [];
  // 1P: the human club is the engine's home side; swap when it is the fixture's away side
  for (const kind of L.KINDS) {
    for (let seed = 1; seed <= 12; seed++) {
      const p1 = seed % 16, p2 = kind === 'vs' ? (seed + 5) % 16 : -1;
      const c = L.newCup({ seed, kind, clubs: [p1, p2], diff: 3 });
      const fx = L.fixtures(c, 0);
      fx.forEach((f, fi) => {
        const x = L.matchFor(c, E, fi);
        if (!L.isHumanFixture(c, f)) { if (x !== null) errs.push('cpu fixture has a match'); return; }
        if (!x) { errs.push(`no match ${kind} ${seed}`); return; }
        const hc = L.humanOf(c, f[0]) >= 0 ? f[0] : f[1];
        if (x.spec.home !== hc || x.swap !== (hc === f[1])) errs.push(`side ${kind} ${seed}`);
        if (x.mode !== (kind === 'coop' ? 'coop' : '1p')) errs.push(`mode ${kind}`);
        if (kind === 'coop' && x.spec.humans[0] !== 2) errs.push('coop humans');
        if (x.p2 !== (kind === 'vs' && hc === p2)) errs.push(`p2 ${kind} ${seed}`);
        if (x.spec.difficulty !== 3 || x.ko || x.round !== 0 || x.fi !== fi) errs.push('fields');
        // the spec drives a match: co-op gets ctrl0b, the human's slot is on team 0
        const s0 = makeInputSlot(), s1 = makeInputSlot();
        const m = createMatch(Tm.matchOpts(x.spec, s0, s1, true));
        if (m.teams[0].ctrl !== s0 || m.teams[1].ctrl !== null || (kind === 'coop') !== (m.teams[0].h2.ctrl === s1)) errs.push(`slots ${kind}`);
      });
    }
  }
  // VERSUS P1 v P2 in a knockout: a 2P match in fixture order, p1Side
  let met = 0;
  for (let seed = 1; seed <= 400 && met < 3; seed++) {
    const c = L.newCup({ seed, kind: 'vs', clubs: [seed % 16, (seed + 3) % 16], diff: 2 });
    runCupTo(c, 3);
    for (let r = 3; r < 6 && c.round < 6; r++) {
      const fx = L.fixtures(c, c.round);
      const fi = fx.findIndex(f => L.humanOf(c, f[0]) >= 0 && L.humanOf(c, f[1]) >= 0);
      if (fi >= 0) {
        const x = L.matchFor(c, E, fi);
        if (!x || x.mode !== '2p' || x.swap || x.spec.home !== fx[fi][0] || x.p1Side !== (fx[fi][0] === c.clubs[0] ? 0 : 1) || !x.ko || !x.spec.humans[0] || !x.spec.humans[1]) errs.push(`2p ${seed}`);
        const m = createMatch(Tm.matchOpts(x.spec, makeInputSlot(), makeInputSlot(), false));
        if (m.mode !== '2p' || !m.teams[0].ctrl || !m.teams[1].ctrl) errs.push(`2p match ${seed}`);
        met++;
        break;
      }
      L.playRound(c, E, { played: humanPlayed(c, () => ({ hg: 1, ag: 0 })), sim: fakeSim });
    }
  }
  if (met < 3) errs.push(`P1 v P2 met only ${met} times`);
  // P1's match first in a round with both
  const cv = L.newCup({ seed: 9, kind: 'vs', clubs: [2, 12], diff: 2 });
  const f1 = L.nextHuman(cv), fx1 = L.fixtures(cv, 0)[f1];
  if (L.humanOf(cv, fx1[0]) !== 0 && L.humanOf(cv, fx1[1]) !== 0) errs.push('P1 not first');
  check('human matches: the human club is the engine home side (swap when away); co-op [2, 0] with ctrl0b; VERSUS P2 alone (p2) and P1 v P2 as a 2P match in fixture order (p1Side); P1\'s match first',
    errs.length === 0, errs.slice(0, 5).join('; '));
}
function runCupTo(c, round) {
  while (c.round < round) L.playRound(c, E, { played: humanPlayed(c, () => ({ hg: 1, ag: 0 })), sim: fakeSim });
}

// ---- a played engine match committed (kick-off, match over, swap, played pens) ------------------
function playTo(m, cond) {
  for (let g = 0; g < 60000 && !cond(m); g++) { if (m.state === ST.HALFTIME) m.skip = true; stepMatch(m); }
}
{
  const errs = [];
  // a knockout with the human away, forced level at full time: a shoot-out with nobody at the
  // keys (the human taker strikes at PEN.aimMax), committed at match over
  let done = 0;
  for (let seed = 1; seed <= 200 && done < 2; seed++) {
    const c = L.newCup({ seed, kind: '1p', clubs: [seed % 16, -1], diff: 2 });
    runCupTo(c, 3);
    const fi = L.nextHuman(c);
    if (fi < 0) continue;
    const x = L.matchFor(c, E, fi);
    if (!x.swap) continue;
    if (!L.kickOff(c, fi) || c.live !== fi || L.kickOff(c, fi)) { errs.push('kickOff'); break; }
    if (!L.decodeCup(L.encodeCup(c))) errs.push('live cup does not decode');
    const o = Tm.matchOpts(x.spec, makeInputSlot(), null, false);
    o.pens = true; o.halfSeconds = 6;
    const m = createMatch(o);
    playTo(m, (mm) => mm.half === 2 && mm.time < 0.3 && mm.state === ST.PLAY);
    m.score[0] = 1; m.score[1] = 1;
    playTo(m, matchOver);
    if (!m.pensDone) { errs.push('no shoot-out'); break; }
    const res = L.commitPlayed(c, E, m, false);
    const want = [m.pensScore[1], m.pensScore[0]];                // swapped back to fixture order
    if (!res || res.how !== L.HOW.PLAYED || !same(res.pens, want) || res.h !== x.fixture[0] || res.hg !== 1 || res.ag !== 1 || c.live !== -1) errs.push(`commit ${JSON.stringify(res)} want pens ${want}`);
    if (c.cur[fi] !== res || L.commitPlayed(c, E, m, false) !== null) errs.push('committed twice');
    done++;
  }
  if (done < 2) errs.push(`only ${done} swapped knockouts found`);
  check('a played match: kickOff sets live (and decodes), the played shoot-out goes in verbatim (swapped back to fixture order), live cleared, committed once',
    errs.length === 0, errs.join('; '));
}
{
  const errs = [];
  // abandoned: mid-match (the rest simulated, how 2) and mid-shoot-out (pens simulated)
  const c = L.newCup({ seed: 44, kind: 'coop', clubs: [6, -1], diff: 1 });
  const fi = L.nextHuman(c), x = L.matchFor(c, E, fi);
  L.kickOff(c, fi);
  const m = createMatch(Tm.matchOpts(x.spec, makeInputSlot(), makeInputSlot(), true));
  playTo(m, (mm) => mm.half === 2);
  const res = L.commitPlayed(c, E, m, true);
  if (!res || res.how !== L.HOW.ABANDONED || m.state !== ST.FULLTIME || m.teams[0].ctrl !== null || m.teams[0].h2.ctrl !== null) errs.push(`abandon mid-match ${JSON.stringify(res)}`);
  // the same abandon gives the same result (deterministic from where it was left)
  const c2 = L.newCup({ seed: 44, kind: 'coop', clubs: [6, -1], diff: 1 });
  L.kickOff(c2, fi);
  const m2 = createMatch(Tm.matchOpts(x.spec, makeInputSlot(), makeInputSlot(), true));
  playTo(m2, (mm) => mm.half === 2);
  if (!same(L.commitPlayed(c2, E, m2, true), res)) errs.push('abandon not deterministic');
  // in a knockout shoot-out
  let found = false;
  for (let seed = 1; seed <= 100 && !found; seed++) {
    const k = L.newCup({ seed, kind: '1p', clubs: [seed % 16, -1], diff: 2 });
    runCupTo(k, 3);
    const kf = L.nextHuman(k);
    if (kf < 0) continue;
    const kx = L.matchFor(k, E, kf);
    L.kickOff(k, kf);
    const o = Tm.matchOpts(kx.spec, makeInputSlot(), null, false); o.pens = true; o.halfSeconds = 6;
    const km = createMatch(o);
    playTo(km, (mm) => mm.half === 2 && mm.time < 0.3 && mm.state === ST.PLAY);
    km.score[0] = 0; km.score[1] = 0;
    playTo(km, (mm) => mm.state === ST.PENS && mm.pk.n >= 2);
    const kr = L.commitPlayed(k, E, km, true);
    if (!kr || kr.how !== L.HOW.ABANDONED || kr.hg !== kr.ag || !kr.pens || kr.pens[0] === kr.pens[1] || km.state !== ST.FULLTIME || km.pensDue) errs.push(`abandon in pens ${JSON.stringify(kr)}`);
    found = true;
  }
  if (!found) errs.push('no knockout found');
  check('abandoned (SIM TO FULL TIME / page closed): the rest simulated from where it was (co-op: both humans off), how 2, deterministic; in a shoot-out: the shoot-out simulated',
    errs.length === 0, errs.join('; '));
}

// ---- live recovery ------------------------------------------------------------------------------
{
  const errs = [];
  const c = L.newCup({ seed: 61, kind: 'vs', clubs: [1, 14], diff: 4 });
  const fi = L.nextHuman(c);
  L.kickOff(c, fi);
  const saved = L.encodeCup(c);
  const a = L.decodeCup(saved), b = L.decodeCup(saved);
  if (!a || a.live !== fi) errs.push('live save');
  if (!L.recoverLive(a, E) || a.live !== -1 || !a.cur[fi] || a.cur[fi].how !== L.HOW.RECOVERED) errs.push(`recover ${JSON.stringify(a.cur[fi])}`);
  L.recoverLive(b, E);
  if (!same(a, b)) errs.push('recovery not deterministic');
  if (L.recoverLive(a, E)) errs.push('recovered twice');
  if (!L.decodeCup(L.encodeCup(a))) errs.push('recovered cup does not decode');
  // the other human's match is still to play; then the round completes
  const f2 = L.nextHuman(a);
  if (f2 < 0 || f2 === fi) errs.push('P2 match gone');
  if (L.completeRound(a, E, fakeSim)) errs.push('completed with a human match to play');
  L.kickOff(a, f2); L.recoverLive(a, E);
  if (!L.completeRound(a, E, fakeSim) || a.round !== 1) errs.push('round did not complete');
  // a knockout recovered level -> simulated pens
  check('live recovery: a saved live match is simulated as played (how 3), deterministic, once; the round waits for the other human match, then completes',
    errs.length === 0, errs.join('; '));
}

// ---- the human's elimination path ----------------------------------------------------------------
{
  const errs = [];
  let groupsOut = 0, koOut = 0, champs = 0;
  for (let seed = 1; seed <= 60; seed++) {
    const c = L.newCup({ seed, kind: '1p', clubs: [seed % 16, -1], diff: 2 });
    const lose = seed % 3 === 0;                      // lose every played match
    let outAt = -1;
    while (c.round < L.ROUNDS) {
      const f = L.finishOf(c, c.clubs[0]);
      const nh = L.nextHuman(c);
      if (f.out && nh >= 0) errs.push(`out but a match ${seed}`);
      if (f.out && outAt < 0) outAt = c.round;
      if (!f.out && c.round >= 3 && nh < 0) errs.push(`in but no match ${seed} r${c.round}`);
      if (c.round < 3 && nh < 0) errs.push(`no group match ${seed}`);
      L.playRound(c, E, { played: humanPlayed(c, (fx) => { const home = L.humanOf(c, fx[0]) >= 0; return lose ? { hg: home ? 0 : 3, ag: home ? 3 : 0 } : { hg: home ? 3 : 0, ag: home ? 0 : 3 }; }), sim: fakeSim });
    }
    const f = L.finishOf(c, c.clubs[0]);
    if (lose) { if (f.stage !== 0 || !f.out || f.text !== 'OUT IN THE GROUP STAGE' || outAt !== 3) errs.push(`lose ${seed} ${f.text} ${outAt}`); else groupsOut++; }
    else { if (f.stage !== 4 || L.champion(c) !== c.clubs[0] || f.text !== 'CHAMPIONS') errs.push(`win ${seed} ${f.text}`); else champs++; }
  }
  // out in a knockout round: win the groups, lose the QF
  const c = L.newCup({ seed: 8, kind: '1p', clubs: [8, -1], diff: 2 });
  while (c.round < L.ROUNDS) {
    L.playRound(c, E, { played: humanPlayed(c, (fx) => { const home = L.humanOf(c, fx[0]) >= 0, win = c.round < 3; return { hg: home === win ? 2 : 0, ag: home === win ? 0 : 2 }; }), sim: fakeSim });
  }
  const fq = L.finishOf(c, 8);
  if (fq.text === 'OUT IN THE QUARTER-FINAL' && fq.out && fq.stage === 1) koOut++;
  else errs.push(`qf ${fq.text}`);
  check(`elimination: out (groups ${groupsOut}, QF ${koOut}) -> no more human matches, the rest simulates round by round to a champion; winners ${champs}x CHAMPIONS`,
    errs.length === 0 && groupsOut > 0 && champs > 0, errs.slice(0, 4).join('; '));
}

// ---- the strict decoder -----------------------------------------------------------------------------
{
  const errs = [];
  // valid saves at every stage decode to themselves
  const c = L.newCup({ seed: 90, kind: 'vs', clubs: [0, 15], diff: 2 });
  const stages = [clone(c)];
  while (c.round < L.ROUNDS) { L.playRound(c, E, { played: humanPlayed(c, () => ({ hg: 1, ag: 1, pens: [3, 2] })), sim: fakeSim }); stages.push(clone(c)); }
  for (const s of stages) if (!same(L.decodeCup(L.encodeCup(s)), s)) errs.push(`valid stage ${s.round}`);
  // mutations: every one must give null, and nothing may throw
  const mid = stages[4];
  const muts = [
    (s) => { s.v = 2; }, (s) => { delete s.coin; }, (s) => { s.extra = 1; }, (s) => { s.seed = 0; }, (s) => { s.seed = 1.5; },
    (s) => { s.kind = 'xx'; }, (s) => { s.kind = '1p'; }, (s) => { s.clubs = [0, 0]; }, (s) => { s.clubs[0] = 16; }, (s) => { s.diff = 5; },
    (s) => { s.groups[0][0] = s.groups[1][0]; }, (s) => { s.groups.pop(); }, (s) => { s.groups[1] = s.groups[1].slice(0, 3); },
    (s) => { const g0 = s.groups.findIndex(g => g.includes(s.clubs[0])), g1 = s.groups.findIndex(g => g.includes(s.clubs[1])); const k = s.groups[g1].indexOf(s.clubs[1]); s.groups[g1][k] = s.groups[g0][(s.groups[g0].indexOf(s.clubs[0]) + 1) % 4]; s.groups[g0][(s.groups[g0].indexOf(s.clubs[0]) + 1) % 4] = s.clubs[1]; },
    (s) => { s.coin[0] = s.coin[1]; }, (s) => { s.round = 5; }, (s) => { s.round = 7; }, (s) => { s.results.pop(); },
    (s) => { s.results[0][0].hg = -1; }, (s) => { s.results[0][0].hg = 100; }, (s) => { s.results[0][0].h = s.results[0][1].h; },
    (s) => { s.results[0][0].pens = [3, 2]; }, (s) => { const x = s.results[3].find(y => y.pens); if (x) x.pens = null; else s.results[3][0].pens = [1, 2]; },
    (s) => { const x = s.results[3].find(y => y.pens); if (x) x.pens = [2, 2]; else s.results[3][0].hg = 'x'; },
    (s) => { s.results[3][0] = Object.assign({}, s.results[3][0], { h: s.results[3][0].a, a: s.results[3][0].h }); },
    (s) => { s.results[0][0].how = 5; }, (s) => { const x = s.results[0].find(y => L.isHumanFixture(s, [y.h, y.a])); x.how = 0; },
    (s) => { const x = s.results[0].find(y => !L.isHumanFixture(s, [y.h, y.a])); x.how = 1; },
    (s) => { s.results[1][2].extra = 1; }, (s) => { s.cur.pop(); }, (s) => { s.cur[0] = { h: 0, a: 1, hg: 0, ag: 0, pens: null, how: 0 }; },
    (s) => { s.live = 0; s.cur[0] = null; const fx = L.fixtures(s, s.round); if (L.isHumanFixture(s, fx[0])) s.live = 99; },
    (s) => { s.live = 1.5; }, (s) => { s.live = 'x'; }, (s) => { s.results[2] = s.results[2].slice(0, 7); },
  ];
  let rejected = 0, threw = 0, applied = 0;
  for (const mut of muts) {
    const s = clone(mid);
    try { mut(s); } catch (e) { errs.push('mutation crashed: ' + mut); continue; }
    applied++;
    let d;
    try { d = L.decodeCup(L.encodeCup(s)); } catch (e) { threw++; continue; }
    if (d === null) rejected++;
    else if (!same(d, mid)) errs.push(`accepted: ${mut.toString().slice(0, 70)}`);
    else errs.push(`no-op mutation: ${mut.toString().slice(0, 70)}`);
  }
  // random fuzz: byte flips / truncations of a valid save, and junk values
  const text = L.encodeCup(mid);
  const r = new Rng(12345);
  let fuzzNull = 0, fuzzOk = 0;
  for (let i = 0; i < 3000; i++) {
    let t = text;
    const k = Math.floor(r.next() * 4);
    if (k === 0) t = t.slice(0, Math.floor(r.next() * t.length));
    else if (k === 1) { const p = Math.floor(r.next() * t.length); t = t.slice(0, p) + String.fromCharCode(32 + Math.floor(r.next() * 90)) + t.slice(p + 1); }
    else if (k === 2) { const p = Math.floor(r.next() * t.length); t = t.slice(0, p) + t.slice(p + 1); }
    else { const p = Math.floor(r.next() * t.length); t = t.slice(0, p) + '9' + t.slice(p); }
    let d;
    try { d = L.decodeCup(t); } catch (e) { threw++; continue; }
    if (d === null) fuzzNull++;
    else if (L.decodeCup(L.encodeCup(d)) && same(L.decodeCup(L.encodeCup(d)), d)) fuzzOk++;
    else errs.push('fuzz accepted a cup that does not round-trip');
  }
  for (const j of [undefined, null, 1, '', 'null', '[]', '{}', '"x"', 'x'.repeat(200000), {}, [], true]) {
    try { if (L.decodeCup(j) !== null) errs.push(`junk ${String(j).slice(0, 10)}`); } catch (e) { threw++; }
  }
  // storage: blocked / throwing storage never throws
  const bad = { getItem() { throw new Error('no'); }, setItem() { throw new Error('no'); } };
  let st = true;
  try { st = L.loadCup(bad) === null && L.storeCup(bad, mid) === false && L.loadCup(null) === null && L.storeCup(null, mid) === false; } catch (e) { st = false; }
  const mem = new Map(), store = { getItem: (k) => (mem.has(k) ? mem.get(k) : null), setItem: (k, v) => mem.set(k, v) };
  L.storeCup(store, mid);
  if (!same(L.loadCup(store), mid) || !mem.has('floodlight-fives.tournament.v1')) errs.push('store/load');
  check(`strict decoder: valid saves at every stage round-trip; ${rejected}/${applied} targeted corruptions -> null; ${fuzzNull} of 3000 fuzzed saves -> null (${fuzzOk} still valid cups); junk -> null; never throws; blocked storage is safe`,
    errs.length === 0 && threw === 0 && rejected === applied && st, errs.slice(0, 5).join('; ') + (threw ? ` threw ${threw}` : ''));
}

// ---- the NATIONS CUP (docs/specs/phase8-3-countries.md) ------------------------------------------
{
  // the cups: two, the same format, a base each and their own keys
  const errs = [];
  if (L.CUPS.length !== 2 || L.CUPS[0].name !== 'SUMMER CUP' || L.CUPS[0].key !== L.TOURNAMENT_KEY || L.CUPS[0].base !== 0) errs.push('summer');
  if (L.CUPS[1].name !== 'NATIONS CUP' || L.CUPS[1].key !== 'floodlight-fives.nations.v1' || L.NATIONS_KEY !== L.CUPS[1].key || L.CUPS[1].base !== 16) errs.push('nations');
  if (L.TOURNAMENT_KEY !== 'floodlight-fives.tournament.v1') errs.push('summer key moved');
  // storage: each cup under its own key, one never touches the other
  const m = new Map(), st = { getItem: k => (m.has(k) ? m.get(k) : null), setItem: (k, v) => m.set(k, String(v)) };
  const a = L.newCup({ seed: 5, kind: '1p', clubs: [3, -1], diff: 2 }), b = L.newCup({ seed: 6, kind: 'vs', clubs: [0, 9], diff: 1 });
  L.storeCup(st, a); L.storeCup(st, b, L.NATIONS_KEY);
  if (m.size !== 2 || m.get(L.TOURNAMENT_KEY) !== L.encodeCup(a) || m.get(L.NATIONS_KEY) !== L.encodeCup(b)) errs.push('store keys');
  if (!same(L.loadCup(st), a) || !same(L.loadCup(st, L.TOURNAMENT_KEY), a) || !same(L.loadCup(st, L.NATIONS_KEY), b)) errs.push('load keys');
  if (L.loadCup({ getItem: () => null }, L.NATIONS_KEY) !== null || L.loadCup(null, L.NATIONS_KEY) !== null) errs.push('none');
  check('NATIONS CUP: CUPS = SUMMER CUP (base 0, its old key) and NATIONS CUP (base 16, floodlight-fives.nations.v1); each saved and loaded under its own key only',
    errs.length === 0, errs.join('; '));
}
{
  // the cup's ids stay 0..15; the teams are base + id: specs, simulated shoot-outs from the
  // countries' squads, and the same JSON shape as a SUMMER CUP
  const errs = [];
  for (const kind of L.KINDS) {
    const c = L.newCup({ seed: 77, kind, clubs: [4, kind === 'vs' ? 11 : -1], diff: 3 });
    const fi = L.nextHuman(c), x = L.matchFor(c, E, fi, 16), y = L.matchFor(c, E, fi);
    if (!x || !y) { errs.push(`${kind} no match`); continue; }
    if (!same(x.fixture, y.fixture) || x.swap !== y.swap || x.mode !== y.mode || x.seed !== y.seed) errs.push(`${kind} shape`);
    if (x.spec.home !== y.spec.home + 16 || x.spec.away !== y.spec.away + 16) errs.push(`${kind} spec ids ${x.spec.home} ${x.spec.away}`);
    if (x.spec.info[0].name !== Tm.club(E, x.spec.home).code) errs.push(`${kind} codes`);
  }
  // a level knockout simulated: the shoot-out from the countries' takers
  const c = L.newCup({ seed: 9, kind: '1p', clubs: [0, -1], diff: 2 }), d = clone(c);
  runCup(c, levelSim, () => ({ hg: 1, ag: 1, pens: null }), 16);
  runCup(d, levelSim, () => ({ hg: 1, ag: 1, pens: null }));
  const pc = c.results[3].map(x => x.pens).join(), pd = d.results[3].map(x => x.pens).join();
  if (pc === pd) errs.push('shoot-outs did not use the countries');
  if (!L.decodeCup(L.encodeCup(c)) || Object.keys(c).join() !== Object.keys(d).join()) errs.push('format');
  check('NATIONS CUP: the cup counts 0..15, matchFor\'s spec plays base + id (16..31: the countries\' codes), simulated shoot-outs take the countries\' squads; the same JSON shape',
    errs.length === 0, errs.join('; '));
}
{
  // whole NATIONS CUPS on the engine, every mode, deterministic
  const errs = [];
  const t0 = Date.now();
  let goals = 0, games = 0;
  for (let seed = 1; seed <= 3; seed++) {
    const kind = L.KINDS[seed % 3];
    const c = L.newCup({ seed: seed * 313, kind, clubs: [seed * 2, kind === 'vs' ? seed * 2 + 7 : -1], diff: (seed * 2) % 5 });
    const snap = clone(c);
    if (!runCup(c, undefined, () => ({ hg: 0, ag: 0, pens: null }), 16)) { errs.push(`seed ${seed} stuck`); continue; }
    if (L.champion(c) < 0) errs.push(`no champion ${seed}`);
    for (let r = 0; r < 6; r++) for (const x of c.results[r]) if (x.how === 0) { goals += x.hg + x.ag; games++; }
    const dec = L.decodeCup(L.encodeCup(c));
    if (!dec || !same(dec, c)) errs.push(`decode ${seed}`);
    if (seed === 1) { runCup(snap, undefined, () => ({ hg: 0, ag: 0, pens: null }), 16); if (!same(snap, c)) errs.push('not deterministic'); }
  }
  // a NATIONS CUP's engine results differ from a SUMMER CUP's on the same seed (other teams)
  const s1 = L.newCup({ seed: 4242, kind: '1p', clubs: [0, -1], diff: 2 }), s2 = clone(s1);
  L.playRound(s1, E, { played: humanPlayed(s1, () => ({ hg: 1, ag: 0 })), base: 16 });
  L.playRound(s2, E, { played: humanPlayed(s2, () => ({ hg: 1, ag: 0 })) });
  if (same(s1.results, s2.results)) errs.push('same results as the clubs');
  check(`NATIONS CUP: 3 whole cups on the engine (1P, VERSUS, co-op), ${games} CPU v CPU matches, ${(goals / Math.max(1, games)).toFixed(2)} goals a match, one champion each, decode, deterministic (${((Date.now() - t0) / 1000).toFixed(1)} s)`,
    errs.length === 0, errs.slice(0, 4).join('; '));
}
{
  // a SUMMER CUP saved before the NATIONS CUP existed loads as it is, under its old key; both
  // keys use the one strict decoder
  const errs = [];
  const OLD_SAVE = '{"v":1,"seed":123457,"kind":"vs","clubs":[3,12],"diff":2,"groups":[[2,12,0,11],[7,3,8,4],[5,14,10,15],[13,6,9,1]],"coin":[15,6,14,11,12,1,13,4,7,5,3,10,2,8,9,0],"round":2,"results":[[{"h":2,"a":12,"hg":2,"ag":1,"pens":null,"how":1},{"h":0,"a":11,"hg":1,"ag":1,"pens":null,"how":0},{"h":7,"a":3,"hg":2,"ag":1,"pens":null,"how":1},{"h":8,"a":4,"hg":7,"ag":0,"pens":null,"how":0},{"h":5,"a":14,"hg":1,"ag":1,"pens":null,"how":0},{"h":10,"a":15,"hg":2,"ag":3,"pens":null,"how":0},{"h":13,"a":6,"hg":3,"ag":0,"pens":null,"how":0},{"h":9,"a":1,"hg":1,"ag":2,"pens":null,"how":0}],[{"h":2,"a":0,"hg":0,"ag":2,"pens":null,"how":0},{"h":11,"a":12,"hg":2,"ag":1,"pens":null,"how":1},{"h":7,"a":8,"hg":0,"ag":4,"pens":null,"how":0},{"h":4,"a":3,"hg":2,"ag":1,"pens":null,"how":1},{"h":5,"a":10,"hg":1,"ag":4,"pens":null,"how":0},{"h":15,"a":14,"hg":1,"ag":1,"pens":null,"how":0},{"h":13,"a":9,"hg":0,"ag":5,"pens":null,"how":0},{"h":1,"a":6,"hg":4,"ag":1,"pens":null,"how":0}]],"cur":[null,null,null,null,null,null,null,null],"live":3}';   // a mid-cup VERSUS save (round 2, a match live) written by the code before 8.3
  const old = L.decodeCup(OLD_SAVE);
  if (!old || L.encodeCup(old) !== OLD_SAVE) errs.push('old save does not round-trip byte for byte');
  const m = new Map([[L.TOURNAMENT_KEY, OLD_SAVE]]), st = { getItem: k => (m.has(k) ? m.get(k) : null), setItem: (k, v) => m.set(k, v) };
  if (!same(L.loadCup(st), old) || L.loadCup(st, L.NATIONS_KEY) !== null) errs.push('old save under the wrong key');
  // fuzz: the NATIONS CUP saves go through the same decoder (a few mutations of a finished one)
  const c = L.newCup({ seed: 31, kind: 'coop', clubs: [7, -1], diff: 4 });
  runCup(c, fakeSim, null, 16);
  const text = L.encodeCup(c), rng = new Rng(808);
  let threw = 0, acc = 0;
  for (let k = 0; k < 2000; k++) {
    const a = text.split(''), p = Math.floor(rng.next() * a.length);
    a[p] = String.fromCharCode(32 + Math.floor(rng.next() * 95));
    m.set(L.NATIONS_KEY, a.join(''));
    try { if (L.loadCup(st, L.NATIONS_KEY)) acc++; } catch (e) { threw++; }
  }
  if (threw) errs.push(`${threw} threw`);
  check(`NATIONS CUP: an old SUMMER CUP save loads byte for byte under its own key; 2000 mutated NATIONS CUP saves: ${acc} accepted, none threw`,
    errs.length === 0, errs.join('; '));
}

// ---- records: TOURNAMENT WINNERS -----------------------------------------------------------------
{
  const rec = Records.defaultRecords();
  const a = Records.recordTournament(rec, { won: false }), b = Records.recordTournament(rec, { won: true }), c = Records.recordTournament(rec, { won: true });
  const ach = Records.achievement('tournament-winners');
  check('records: TOURNAMENT WINNERS (WIN THE SUMMER OR NATIONS CUP) unlocks once, only for a win; the save still decodes',
    a.newAchievements.length === 0 && same(b.newAchievements, ['tournament-winners']) && c.newAchievements.length === 0 &&
    ach && ach.name === 'TOURNAMENT WINNERS' && ach.desc === 'WIN THE SUMMER OR NATIONS CUP' && Records.decodeRecords(Records.encodeRecords(rec)) !== null);
}

console.log(`\n${results.filter((r) => r.ok).length}/${results.length} checks passed`);
process.exit(failed ? 1 : 0);
