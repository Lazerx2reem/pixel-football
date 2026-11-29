// Career logic checks (spec section 8): world, schedule, kits, model, economy, save
// round trip + fuzz, determinism with save interleaving, two-copy identity, whole 5-season
// careers in both modes with random valid user actions and played (scripted-pad) matches.
//   node tools/career_test.mjs
// Deterministic (fixed seeds). One PASS/FAIL line per check; exits non-zero on any failure.

import { createMatch, stepMatch, makeInputSlot } from '../src/sim/match.js';
import { ST } from '../src/sim/defs.js';
import { C } from '../src/palette.js';
import {
  CLUBS, GK_KITS, LOOKS, FIRST_NAMES, SURNAMES, fixtureKits, ROUND_KIND, ROUNDS, SEASONS, PRICE,
  START_BUDGET_MUL, SQUAD, LEAGUE_PRIZES,
} from '../src/career/data.js';
import {
  overall, overallExact, WEIGHTS, slotOverall, valueOf, teamSetup, proXp, XP_PER_POINT, humanProfile,
  difficultyProfile,
} from '../src/career/model.js';
import {
  LEAGUE_DAYS, drawSeats, leagueFromSeats, drawCup, shootout, computeTable, standings, emptyTable,
  matchSeed,
} from '../src/career/schedule.js';
import * as F from '../src/career/flow.js';
import { encode, decode, load, store } from '../src/career/save.js';
import { Rng } from '../src/sim/rng.js';

const T0 = Date.now();
let failed = 0, passed = 0;
function check(id, okv, msg) {
  if (okv) passed++; else failed++;
  console.log(`${okv ? 'PASS' : 'FAIL'}  (${id}) ${msg}`);
}
function info(msg) { console.log(`INFO  ${msg}`); }
const clone = s => JSON.parse(JSON.stringify(s));

// ---- scripted pad (as tools/sim_fingerprint.mjs) ---------------------------------------------
function makePad(seed) { return { s: seed >>> 0 || 1, hold: 0, slot: makeInputSlot() }; }
function rnd(pad) { pad.s = (Math.imul(pad.s, 1103515245) + 12345) >>> 0; return (pad.s >>> 8) / 16777216; }
const DIRS = [[0, 0], [1, 0], [-1, 0], [0, 1], [0, -1], [0.7071, 0.7071], [0.7071, -0.7071], [-0.7071, 0.7071], [-0.7071, -0.7071]];
function drive(pad) {
  const s = pad.slot;
  s.passPressed = false; s.shootPressed = false; s.sprintPressed = false;
  if (pad.hold-- > 0) return;
  pad.hold = 4 + Math.floor(rnd(pad) * 22);
  const d = DIRS[Math.floor(rnd(pad) * DIRS.length)];
  s.mx = d[0]; s.my = d[1];
  const shoot = rnd(pad) < 0.3, sprint = rnd(pad) < 0.45, pass = rnd(pad) < 0.3;
  s.shootPressed = shoot && !s.shoot; s.shoot = shoot;
  s.sprintPressed = sprint && !s.sprint; s.sprint = sprint;
  s.passPressed = pass && !s.pass; s.pass = pass;
}

// ---- invariants ------------------------------------------------------------------------------
function allIntegers(x, path, out) {
  if (typeof x === 'number') { if (!Number.isInteger(x)) out.push(path); return; }
  if (Array.isArray(x)) { x.forEach((v, i) => allIntegers(v, path + '.' + i, out)); return; }
  if (x && typeof x === 'object') for (const k of Object.keys(x)) allIntegers(x[k], path + '.' + k, out);
}

function invariants(s, what) {
  const errs = [];
  const P = s.players, owner = new Array(P.length).fill(-3);
  P.forEach((p, i) => { if (p.id !== i) errs.push(`id ${i}`); });
  s.clubs.forEach((c, ci) => {
    if (c.id !== ci) errs.push(`club id ${ci}`);
    if (c.squad.length < SQUAD.MIN || c.squad.length > SQUAD.MAX) errs.push(`squad size ${ci}: ${c.squad.length}`);
    let gk = 0;
    for (const pid of c.squad) {
      if (owner[pid] !== -3) errs.push(`pid ${pid} twice`);
      owner[pid] = ci;
      if (P[pid].club !== ci) errs.push(`pid ${pid} club ${P[pid].club} != ${ci}`);
      if (P[pid].pos === 0) gk++;
    }
    if (gk < 1 || c.squad.length - gk < 5) errs.push(`club ${ci} positions gk ${gk}`);
    if (c.lineup.length !== 5 || new Set(c.lineup).size !== 5) errs.push(`club ${ci} lineup not 5 distinct`);
    for (const pid of c.lineup) if (c.squad.indexOf(pid) < 0) errs.push(`club ${ci} lineup ${pid} not in squad`);
    if (!(c.budget >= 0)) errs.push(`budget ${ci}`);
  });
  for (const pid of s.freeAgents) {
    if (owner[pid] !== -3) errs.push(`fa ${pid} twice`);
    owner[pid] = -1;
    if (P[pid].club !== -1) errs.push(`fa ${pid} club`);
  }
  P.forEach((p, i) => { if (owner[i] === -3 && p.club !== -2) errs.push(`pid ${i} nowhere (club ${p.club})`); });
  if (s.mode === 'player') {
    const pro = P[s.proId];
    if (pro.club !== s.userClub) errs.push('pro not at userClub');
    if (s.clubs[s.userClub].lineup.indexOf(s.proId) !== (pro.pos === 2 ? 3 : 2)) errs.push('pro not in his slot');
    if (pro.fit !== 100) errs.push('pro fitness');
  } else if (s.proId !== -1 || s.pro !== null) errs.push('manager pro fields');
  // table arithmetic
  const t = computeTable(s.results);
  if (JSON.stringify(t) !== JSON.stringify(s.table)) errs.push('table != results');
  let sp = 0, sw = 0, sl = 0, sgf = 0, sga = 0, lm = 0;
  for (let r = 0; r < s.results.length; r++) if (ROUND_KIND[r] === 'L') lm += s.results[r].length;
  for (const row of s.table) {
    sp += row.p; sw += row.w; sl += row.l; sgf += row.gf; sga += row.ga;
    if (row.pts !== 3 * row.w + row.d || row.p !== row.w + row.d + row.l) errs.push('table row arithmetic');
  }
  if (sp !== 2 * lm || sw !== sl || sgf !== sga) errs.push('table totals');
  // goals: sum of s.goals == sum of hg + ag minus own goals over this season's results
  let sg = 0, sa = 0, rg = 0;
  for (const p of P) { sg += p.s.goals; sa += p.s.assists; }
  for (const rr of s.results) for (const x of rr) { rg += x.hg + x.ag; for (const g of x.goals) rg -= g.og; }
  if (sg !== rg) errs.push(`season goals ${sg} != results ${rg}`);
  if (sa > sg) errs.push('assists > goals');
  const nonInt = [];
  allIntegers(s, 's', nonInt);
  if (nonInt.length) errs.push(`non-integer ${nonInt.slice(0, 3).join(',')}`);
  if (s.news.length > 40 || s.news.some(n => n.length > 52)) errs.push('news caps');
  for (const b of s.bids) if (!F.canMove(s, b.pid, b.club, b.fee)) errs.push('stale bid');
  if (s.history.length !== s.season - 1 + (s.phase === 'season' ? 0 : 1)) errs.push('history length');
  if (s.results.length !== s.round) errs.push('results length');
  // money: the season ledger reconciles with the user's budget
  const L = s.ledger, bud = s.clubs[s.userClub].budget;
  if (s.phase === 'season' && L.start + L.gate + L.tin - L.tout !== bud) errs.push(`ledger ${L.start}+${L.gate}+${L.tin}-${L.tout} != budget ${bud}`);
  if (s.phase === 'review') {
    const r = s.review;
    if (r.budgetStart + r.gate + r.budgetDelta + r.transfersIn - r.transfersOut !== bud) errs.push('review money does not reconcile');
  }
  // slot 0 holds a keeper whenever the club has one (CPU clubs; the manager may choose otherwise mid-season)
  s.clubs.forEach((c, ci) => {
    if (s.mode === 'manager' && ci === s.userClub) return;
    if (P[c.lineup[0]].pos !== 0 && c.squad.some(pid => P[pid].pos === 0)) errs.push(`club ${ci} outfielder in goal`);
  });
  // the season starts with a keeper in the user's goal (after that the manager's own swaps may
  // move one out; userActions checks that nothing else does)
  if ((what === 'newCareer' || what === 'nextSeason') && s.mode === 'manager' && s.phase === 'season' && P[s.clubs[s.userClub].lineup[0]].pos !== 0) errs.push('user club starts the season without a keeper in goal');
  for (const ln of F.legacy(s).lines) if (ln.length > 40) errs.push(`legacy line > 40: ${ln}`);
  const d = decode(encode(s));
  if (!d) errs.push('decode(encode(state)) failed');
  else if (encode(d) !== encode(s)) errs.push('round trip not identical');
  return errs;
}

// ---- 1. world -------------------------------------------------------------------------------
function worldChecks() {
  const errs = [];
  const want = [
    ['BRACKWATER UTD', 'BRK', 5, 78], ['CASTLEMERE CITY', 'CAS', 5, 76], ['FENWICK ATHLETIC', 'FEN', 4, 72],
    ['HOLLOWMEAD TOWN', 'HOL', 3, 69], ['MARSHBY ROVERS', 'MAR', 3, 67], ['STARLING VALE', 'STV', 2, 65],
    ['OAKHURST RANGERS', 'OAK', 2, 62], ['DUNMORE FC', 'DUN', 1, 60],
  ];
  CLUBS.forEach((c, i) => {
    const w = want[i];
    if (c.id !== i || c.name !== w[0] || c.code !== w[1] || c.stars !== w[2] || c.base !== w[3]) errs.push(`club ${i} data`);
  });
  if (FIRST_NAMES.length < 48 || SURNAMES.length < 96) errs.push('name list sizes');
  for (const n of FIRST_NAMES.concat(SURNAMES)) if (!/^[A-Z]{1,9}$/.test(n)) errs.push(`name ${n}`);
  if (LOOKS.length !== 8) errs.push('looks');
  const plan = [0, 0, 1, 1, 1, 2, 2, 2], faPlan = [0, 0, 1, 1, 1, 1, 1, 2, 2, 2, 2, 2];
  for (let seed = 1; seed <= 12; seed++) {
    for (const mode of ['manager', 'player']) {
      const s = F.newCareer({ seed: seed * 7777, mode, difficulty: seed % 3, club: mode === 'player' ? 5 + seed % 3 : seed % 8,
        pro: { first: FIRST_NAMES[seed], name: SURNAMES[seed], pos: 1 + seed % 2, look: seed % 8 } });
      const e = invariants(s);
      if (e.length) errs.push(`seed ${seed} ${mode}: ${e[0]}`);
      for (let i = 0; i < 64; i++) {
        const p = s.players[i];
        if (p.pos !== plan[i % 8]) errs.push(`gen pos ${i}`);
        if (p.age < 18 || p.age > 34) errs.push(`gen age ${i}`);
      }
      for (let k = 0; k < 12; k++) {
        const p = s.players[64 + k];
        if (p.pos !== faPlan[k] || overall(p) < 49 || overall(p) > 67) errs.push(`free agent ${64 + k} pos ${p.pos} ovr ${overall(p)}`);
      }
      for (const p of s.players) {
        if (p.pos !== 0 && (p.gk < 10 || p.gk > 25)) errs.push(`outfield gk ${p.id}`);
        if (p.val < 1) errs.push(`val ${p.id}`);
      }
      if (s.freeAgents.length < 6) errs.push('free agents');
      if (mode === 'player') {
        const pr = s.players[s.proId];
        const fw = pr.pos === 2;
        if (pr.age !== 17 || pr.pac !== (fw ? 62 : 60) || pr.sho !== (fw ? 60 : 42) || pr.pas !== (fw ? 55 : 56) ||
            pr.def !== (fw ? 40 : 60) || pr.gk !== 15 || pr.pot !== 90) errs.push('pro start attributes');
        if (CLUBS[s.userClub].stars > 2) errs.push('pro club stars');
      } else {
        if (!s.objective || s.objective.text.length > 30) errs.push('objective');
      }
      if (s.window !== 1 || s.round !== 0 || s.phase !== 'season' || s.season !== 1) errs.push('start phase');
    }
  }
  check('world', errs.length === 0, `8 clubs as specified, 8-man squads 2/3/3, 12 free agents 2/5/5 at 50-66, names, pro start, ` +
    `invariants for 24 new careers${errs.length ? ': ' + errs.slice(0, 4).join('; ') : ''}`);
  // starting budgets: a club whose squad the opening window left untouched still holds round(1.5 x value at base)
  const bErr = [];
  let untouched = 0;
  for (let seed = 1; seed <= 6; seed++) {
    const s = F.newCareer({ seed: seed * 31, mode: 'manager', difficulty: 1, club: 0 });
    for (let c = 0; c < 8; c++) {
      const orig = [0, 1, 2, 3, 4, 5, 6, 7].map(k => c * 8 + k);
      if (JSON.stringify(s.clubs[c].squad) !== JSON.stringify(orig)) continue;
      untouched++;
      const b = CLUBS[c].base;
      const want2 = Math.round(START_BUDGET_MUL * valueOf({ pos: 0, gk: b, pas: b, pac: b, sho: b, def: b, age: 25, pot: b }));
      if (s.clubs[c].budget !== want2) bErr.push(`club ${c} budget ${s.clubs[c].budget} != ${want2}`);
    }
  }
  if (!untouched) bErr.push('no untouched club to check');
  // newCareer refuses bad options
  const bad = [
    { seed: 1.5, mode: 'manager', difficulty: 1, club: 0 },
    { seed: 1, mode: 'boss', difficulty: 1, club: 0 },
    { seed: 1, mode: 'manager', difficulty: 3, club: 0 },
    { seed: 1, mode: 'manager', difficulty: 1, club: 8 },
    { seed: 1, mode: 'player', difficulty: 1, club: 0, pro: { first: 'ADAM', name: 'HILL', pos: 2, look: 0 } },
    { seed: 1, mode: 'player', difficulty: 1, club: 7, pro: { first: 'ADAM', name: 'HILL2', pos: 2, look: 0 } },
    { seed: 1, mode: 'player', difficulty: 1, club: 7, pro: { first: 'ADAM', name: ' HILL', pos: 2, look: 0 } },
    { seed: 1, mode: 'player', difficulty: 1, club: 7, pro: { first: 'ADAM', name: 'HILL', pos: 0, look: 0 } },
    { seed: 1, mode: 'player', difficulty: 1, club: 7, pro: { first: 'ADAM', name: 'ABCDEFGHIJ', pos: 2, look: 0 } },
  ];
  let thrown = 0;
  for (const o of bad) { try { F.newCareer(o); } catch (e) { thrown++; } }
  let fine = true;
  try { F.newCareer({ seed: 1, mode: 'player', difficulty: 1, club: 7, pro: { first: 'ZAK', name: "O'NEIL-X", pos: 1, look: 7 } }); } catch (e) { fine = false; }
  check('world-options', thrown === bad.length && fine && bErr.length === 0,
    `newCareer throws for ${thrown}/${bad.length} invalid option sets and accepts a valid pro; start budgets ${bErr.length ? bErr[0] : 'ok'}`);
  // previewObjectives equals the objective a manager career gets for each club
  let same = 0;
  const prev = F.previewObjectives(4242);
  for (let c = 0; c < 8; c++) {
    const s = F.newCareer({ seed: 4242, mode: 'manager', difficulty: 1, club: c });
    if (JSON.stringify(s.objective) === JSON.stringify({ kind: prev[c].kind, target: prev[c].target, text: prev[c].text })) same++;
  }
  check('world-objectives', same === 8, `previewObjectives(seed) matches newCareer's objective for ${same}/8 clubs (${prev.map(o => o.target).join(',')})`);
}

// ---- 2. schedule ------------------------------------------------------------------------------
function scheduleChecks() {
  const errs = [];
  for (let k = 0; k < 7; k++) {
    const seen = new Set();
    for (const [h, a] of LEAGUE_DAYS[k]) { seen.add(h); seen.add(a); }
    if (seen.size !== 8) errs.push(`day ${k} seats`);
  }
  const rng = new Rng(77);
  for (let t = 0; t < 200; t++) {
    const seats = drawSeats(rng);
    if (new Set(seats).size !== 8) errs.push('seats not a permutation');
    const L = leagueFromSeats(seats);
    if (L.length !== 14) errs.push('14 days');
    const pairs = new Set(), home1 = new Array(8).fill(0), seq = [[], [], [], [], [], [], [], []];
    L.forEach((day, d) => {
      const once = new Set();
      for (const [h, a] of day) {
        if (once.has(h) || once.has(a) || h === a) errs.push(`day ${d} club twice`);
        once.add(h); once.add(a);
        const key = h * 8 + a;
        if (pairs.has(key)) errs.push('ordered pair twice');
        pairs.add(key);
        if (d < 7) home1[h]++;
        seq[h].push('H'); seq[a].push('A');
      }
      if (once.size !== 8) errs.push(`day ${d} not all clubs`);
    });
    if (pairs.size !== 56) errs.push(`pairs ${pairs.size}`);
    for (let c = 0; c < 8; c++) {
      if (home1[c] < 3 || home1[c] > 4) errs.push(`club ${c} first-half home ${home1[c]}`);
      const run = seq[c].join('');
      if (run.includes('HHH') || run.includes('AAA')) errs.push(`club ${c} run > 2: ${run}`);
    }
    for (let k = 0; k < 7; k++) for (let j = 0; j < 4; j++) {
      if (L[7 + k][j][0] !== L[k][j][1] || L[7 + k][j][1] !== L[k][j][0]) errs.push('mirror');
    }
    const cup = drawCup(rng);
    if (new Set(cup.qf.flat()).size !== 8 || cup.sf[0] !== null || cup.f !== null) errs.push('cup draw');
  }
  check('schedule', errs.length === 0, `200 seat shuffles: each ordered pair once, each club once a day, 3-4 first-half home games, ` +
    `no run > 2, mirrored halves, cup QF partitions${errs.length ? ': ' + [...new Set(errs)].slice(0, 4).join('; ') : ''}`);
  // calendar
  const kinds = ROUND_KIND.join(' ');
  check('calendar', ROUNDS === 17 && kinds === 'L L L L QF L L L L L SF L L L L L F',
    `17 rounds ${kinds}`);
  // shoot-outs
  let level = 0, bad = 0, sd = 0, tot = 0;
  const cases = [[99, 1], [1, 99], [70, 70], [40, 90]];
  for (const [sho, gk] of cases) {
    for (let i = 0; i < 1500; i++) {
      const seed = matchSeed(i, 1, 4, i & 3);
      const p = shootout(seed, [sho, sho, sho, sho, sho], gk, [sho, sho, sho, sho, sho], gk);
      const q = shootout(seed, [sho, sho, sho, sho, sho], gk, [sho, sho, sho, sho, sho], gk);
      tot++;
      if (p[0] === p[1] || p[0] !== q[0] || p[1] !== q[1] || p[0] > 16 || p[1] > 16 || p[0] < 0) bad++;
      if (p[0] + p[1] > 10) sd++;
      if (Math.abs(p[0] - p[1]) !== 1 && p[0] + p[1] > 10) level++;
    }
  }
  check('shootout', bad === 0 && sd > 0 && level === 0,
    `${tot} shoot-outs: never level, deterministic, bounded; ${sd} went to sudden death (always decided by one)`);
  // standings tie-breaks
  const tb = emptyTable();
  const set = (c, pts, gf, ga) => { tb[c].pts = pts; tb[c].gf = gf; tb[c].ga = ga; };
  set(0, 10, 5, 5); set(1, 10, 6, 5); set(2, 10, 7, 6); set(3, 12, 1, 9); set(4, 10, 7, 6); set(5, 0, 0, 0); set(6, 0, 0, 0); set(7, 0, 0, 0);
  const order = standings(tb).join(',');
  check('standings', order === '3,2,4,1,0,5,6,7', `order by points, goal difference, goals for, id: ${order}`);
  // match seeds independent per fixture
  const seeds = new Set();
  for (let se = 1; se <= 5; se++) for (let r = 0; r < 17; r++) for (let f = 0; f < 4; f++) seeds.add(matchSeed(12345, se, r, f));
  check('match-seeds', seeds.size === 340, `${seeds.size}/340 distinct fixture seeds in one career`);
}

// ---- 3. kits ------------------------------------------------------------------------------
function kitChecks() {
  const BANNED = ['INK', 'NIGHT', 'NAVY', 'SLATE', 'G0', 'G1', 'G2', 'G3', 'G4', 'G5', 'LIME', 'CREAM', 'SALMON', 'BROWN0', 'BROWN1', 'TAN', 'SKIN'];
  const banned = BANNED.filter(k => C[k] !== undefined).map(k => C[k]);
  const errs = [];
  if (banned.length !== BANNED.length) errs.push(`palette names missing: ${BANNED.filter(k => C[k] === undefined).join(',')}`);
  let n = 0;
  for (let h = 0; h < 8; h++) for (let a = 0; a < 8; a++) {
    if (h === a) continue;
    n++;
    const k = fixtureKits(h, a);
    const fams = new Set([k.home.fam, k.away.fam, k.homeGk.fam, k.awayGk.fam]);
    if (fams.size !== 4) errs.push(`${h}-${a} fams ${[...fams]}`);
    if (k.home.chip === k.away.chip) errs.push(`${h}-${a} chips`);
    for (const x of [k.home, k.away, k.homeGk, k.awayGk]) if (banned.indexOf(x.shirt) >= 0) errs.push(`${h}-${a} banned shirt ${x.shirt}`);
    const wantAlt = CLUBS[a].kit.fam === CLUBS[h].kit.fam;
    if ((k.away === CLUBS[a].alt) !== wantAlt) errs.push(`${h}-${a} alt rule`);
    if (GK_KITS.indexOf(k.homeGk) < 0 || GK_KITS.indexOf(k.awayGk) < 0) errs.push('keeper kit not from GK_KITS');
  }
  check('kits', errs.length === 0 && n === 56, `${n} ordered fixtures: four distinct fams, distinct chips, no banned shirt, alt only on a fam clash` +
    `${errs.length ? ': ' + errs.slice(0, 4).join('; ') : ''}`);
}

// ---- 4. model ------------------------------------------------------------------------------
function modelChecks() {
  const errs = [];
  const base = { pos: 2, pac: 60, sho: 60, pas: 60, def: 60, gk: 15, age: 25, pot: 60 };
  for (const pos of [0, 1, 2]) {
    for (const k of ['pac', 'sho', 'pas', 'def', 'gk']) {
      const a = Object.assign({}, base, { pos }), b = Object.assign({}, a, { [k]: a[k] + 20 });
      if (overall(b) < overall(a)) errs.push(`overall falls with ${k} pos ${pos}`);
      for (let sl = 0; sl < 5; sl++) if (slotOverall(b, sl) < slotOverall(a, sl)) errs.push(`slotOverall falls with ${k}`);
    }
  }
  let prev = 0;
  for (let o = 40; o <= 95; o += 5) {
    const v = valueOf({ pos: 0, gk: o, pas: o, pac: o, sho: o, def: o, age: 25, pot: o });
    if (v <= prev) errs.push(`value not rising at ${o}`);
    prev = v;
  }
  prev = 1e9;
  for (let age = 27; age <= 36; age++) {
    const v = valueOf({ pos: 0, gk: 70, pas: 70, pac: 70, sho: 70, def: 70, age, pot: 70 });
    if (v > prev) errs.push(`value rising with age ${age}`);
    prev = v;
  }
  const mk = o => ({ pos: 1, pac: o, sho: o, pas: o, def: o, gk: o, fit: 100, age: 25, pot: o });
  const lo = teamSetup([mk(60), mk(60), mk(60), mk(60), mk(60)], 1), hi = teamSetup([mk(80), mk(80), mk(80), mk(80), mk(80)], 1);
  if (!(hi.profile.reaction <= lo.profile.reaction && hi.profile.aimErr <= lo.profile.aimErr && hi.mods[3].spd >= lo.mods[3].spd)) errs.push('teamSetup not monotone');
  const tired = teamSetup([mk(80), mk(80), mk(80), mk(80), mk(80)].map(p => Object.assign(p, { fit: 40 })), 1);
  if (!(tired.mods[3].spd <= hi.mods[3].spd)) errs.push('fitness has no effect');
  // overallExact / WEIGHTS (the UI's skill-point hints) agree with overall()
  const wr = new Rng(5);
  for (let i = 0; i < 500; i++) {
    const q = { pos: i % 3, pac: 1 + Math.floor(wr.next() * 99), sho: 1 + Math.floor(wr.next() * 99), pas: 1 + Math.floor(wr.next() * 99),
      def: 1 + Math.floor(wr.next() * 99), gk: 1 + Math.floor(wr.next() * 99) };
    const w = WEIGHTS[q.pos];
    const byW = w.pac * q.pac + w.sho * q.sho + w.pas * q.pas + w.def * q.def + w.gk * q.gk;
    if (overall(q) !== Math.round(overallExact(q)) || Math.abs(byW - overallExact(q)) > 1e-9) { errs.push('overallExact/WEIGHTS disagree'); break; }
  }
  for (const w of WEIGHTS) if (Math.abs(w.pac + w.sho + w.pas + w.def + w.gk - 1) > 1e-9) errs.push('WEIGHTS do not sum to 1');
  if (JSON.stringify(F.PEN_ORDER) !== '[3,4,2,1,0]') errs.push('PEN_ORDER');
  check('model', errs.length === 0, `overall/slotOverall rise with their attributes, value rises with overall and falls past 27, ` +
    `teamSetup monotone in overall and fitness; overallExact and WEIGHTS agree with overall(); PEN_ORDER exported${errs.length ? ': ' + errs.slice(0, 4).join('; ') : ''}`);
}

// ---- 5. economy ------------------------------------------------------------------------------
function economyChecks() {
  const errs = [];
  if (!(PRICE.BID_MAX < PRICE.FREE && PRICE.SELL_NOW < PRICE.BID_MIN && PRICE.FREE <= PRICE.BUY)) errs.push('price multipliers');
  for (let v = 1; v < 5000; v++) {
    const maxSale = Math.max(Math.floor(PRICE.BID_MAX * v), Math.floor(PRICE.SELL_NOW * v));
    const minBuy = Math.min(Math.ceil(PRICE.FREE * v), Math.ceil(PRICE.BUY * v));
    if (!(maxSale < minBuy)) { errs.push(`max sale ${maxSale} >= min buy ${minBuy} at value ${v}`); break; }
  }
  const s = F.newCareer({ seed: 31, mode: 'manager', difficulty: 1, club: 0 });
  for (const p of s.players) {
    if (p.club === -2) continue;
    if (p.club >= 0 && F.sellNowPrice(s, p.id) >= F.buyPrice(s, p.id)) errs.push('sell >= buy');
  }
  for (const b of s.bids) if (b.fee >= s.players[b.pid].val) errs.push('bid >= value');
  const up = [];
  for (let c = 0; c < 8; c++) {
    const b = CLUBS[c].base;
    const v = o => valueOf({ pos: 0, gk: o, pas: o, pac: o, sho: o, def: o, age: 25, pot: o });
    const budget = Math.round(START_BUDGET_MUL * v(b));
    const can4 = Math.ceil(PRICE.BUY * v(b + 4)) <= budget + Math.floor(PRICE.BID_MIN * v(b));
    const can8 = Math.ceil(PRICE.BUY * v(b + 8)) <= budget;
    up.push(`${CLUBS[c].code} ${budget}`);
    if (!can4) errs.push(`${CLUBS[c].code} cannot afford a +4 upgrade after selling`);
    if (can8) errs.push(`${CLUBS[c].code} can afford base+8 without selling`);
  }
  if (LEAGUE_PRIZES.length !== 8) errs.push('prize table');
  check('economy', errs.length === 0, `max sale price < min purchase price for every value 1..4999; every club can afford one +4 starter after ` +
    `selling at 0.80 but not base+8 outright; start budgets ${up.join(' ')}${errs.length ? ': ' + errs.slice(0, 3).join('; ') : ''}`);
}

// ---- careers ----------------------------------------------------------------------------------
const ABANDON_KINDS = ['tick1', 'goal', 'halftime', 'charging'];

function playUserMatch(state, spec, pad, abandonKind, stats) {
  const m = createMatch(F.matchOpts(spec, pad.slot));
  const h = spec.human;
  if (m.teams[h].ctrl !== pad.slot || m.teams[1 - h].ctrl !== null || m.teams[h].lock !== spec.lock[h] || m.teams[1 - h].lock !== -1) {
    stats.errs.push(`matchOpts wiring (human ${h})`);
  }
  if (h === 0) stats.home++; else stats.away++;
  let guard = 0, cut = false;
  while (m.state !== ST.FULLTIME && guard++ < 40000) {
    if (abandonKind) {
      const t = m.teams[h], sel = t.players[t.selected];
      if ((abandonKind === 'tick1' && m.tick >= 1) || (abandonKind === 'goal' && m.state === ST.GOAL) ||
          (abandonKind === 'halftime' && m.state === ST.HALFTIME) || (abandonKind === 'charging' && sel.charging)) {
        cut = true;
        break;
      }
      if (m.half === 2 && m.time < 5) { cut = true; break; }       // condition never met: abandon late
    }
    if (m.state === ST.HALFTIME) m.skip = true;
    drive(pad);
    stepMatch(m);
  }
  if (abandonKind) {
    F.abandon(m, spec);
    if (m.state !== ST.FULLTIME || m.teams[0].ctrl !== null || m.teams[1].ctrl !== null || m.teams[0].lock !== -1 || m.teams[1].lock !== -1) {
      stats.errs.push(`abandon(${abandonKind}) did not finish cleanly`);
    }
    stats.abandoned.push(abandonKind + (cut ? '' : '?'));
  }
  return m;
}

// Random valid user actions (manager: transfers, swaps, tactics; pro: points).
function userActions(state, arng, after, stats) {
  const n = Math.floor(arng.next() * 4);
  for (let k = 0; k < n; k++) {
    const roll = arng.next();
    let r = null, kind = '';
    const keeperIn = s => s.mode === 'manager' && s.players[s.clubs[s.userClub].lineup[0]].pos === 0;
    const hadKeeper = keeperIn(state);
    if (state.mode === 'manager') {
      const uc = state.userClub, sq = state.clubs[uc].squad;
      if (roll < 0.25 && state.window === 1) {
        const cands = state.players.filter(p => p.club !== uc && p.club !== -2 && F.checkBuy(state, p.id).ok);
        if (cands.length) { r = F.buyPlayer(state, cands[Math.floor(arng.next() * cands.length)].id); stats.buys += r.ok ? 1 : 0; }
      } else if (roll < 0.35 && state.window === 1) {
        const pid = sq[Math.floor(arng.next() * sq.length)];
        r = F.sellNow(state, pid); stats.sells += r.ok ? 1 : 0;
      } else if (roll < 0.5 && state.window === 1 && state.bids.length) {
        r = F.acceptBid(state, Math.floor(arng.next() * state.bids.length)); stats.bidsAccepted += r.ok ? 1 : 0;
      } else if (roll < 0.75) {
        const a = sq[Math.floor(arng.next() * sq.length)], b = sq[Math.floor(arng.next() * sq.length)];
        r = F.swapLineup(state, a, b); stats.swaps += r.ok ? 1 : 0; kind = 'swap';
      } else if (roll < 0.85) {
        r = F.setTactic(state, Math.floor(arng.next() * 3)); stats.tactics += r.ok ? 1 : 0;
      } else if (roll < 0.9) {
        r = F.pickBest(state);
      } else {
        // refused actions must not change the state
        const before = encode(state);
        const x = state.window === 1 ? F.buyPlayer(state, state.clubs[uc].squad[0]) : F.buyPlayer(state, state.freeAgents[0] ?? 0);
        const y = F.spendPoint(state, 'pac');
        if (x.ok || y.ok || encode(state) !== before) stats.errs.push('refused action changed state');
        stats.refused++;
      }
    } else {
      if (state.pro.points > 0 && roll < 0.9) {
        r = F.spendPoint(state, F.ATTRS[Math.floor(arng.next() * 4)]); stats.points += r.ok ? 1 : 0;
      } else {
        const before = encode(state);
        const x = F.buyPlayer(state, 0), y = F.swapLineup(state, 0, 1), z = F.setTactic(state, 2);
        if (x.ok || y.ok || z.ok || encode(state) !== before) stats.errs.push('pro-mode manager action changed state');
        stats.refused++;
      }
    }
    if (r && typeof r.ok !== 'boolean') stats.errs.push('action result shape');
    // only the manager's own swap may take the keeper out of goal (a sale of the starting
    // keeper must bring the other keeper in)
    if (kind !== 'swap' && hadKeeper && !keeperIn(state) && state.clubs[state.userClub].squad.some(pid => state.players[pid].pos === 0)) {
      stats.errs.push(`s${state.season} r${state.round}: a non-swap action put an outfielder in the user's goal`);
    }
    state = after(state, 'action');
  }
  return state;
}

function runCareer(seed, mode, opts) {
  const stats = {
    errs: [], rounds: 0, played: 0, abandoned: [], home: 0, away: 0, buys: 0, sells: 0, bidsAccepted: 0, swaps: 0,
    tactics: 0, points: 0, refused: 0, offersTaken: 0, nextSeason: 0, roundMs: 0, live: 0, copies: 0, specChecks: 0,
  };
  const arng = new Rng(seed * 13 + 5);
  const clubPick = mode === 'player' ? 5 + (seed % 3) : seed % 8;
  let state = F.newCareer({
    seed, mode, difficulty: seed % 3, club: clubPick,
    pro: { first: FIRST_NAMES[seed % FIRST_NAMES.length], name: SURNAMES[seed % SURNAMES.length], pos: 1 + (seed % 2), look: seed % 8 },
  });
  const after = (s, what) => {
    if (opts.invariants) {
      const e = invariants(s, what);
      if (e.length) stats.errs.push(`${what} s${s.season} r${s.round}: ${e.slice(0, 2).join('; ')}`);
    }
    if (opts.interleave) {
      const d = decode(encode(s));
      if (!d) { stats.errs.push(`decode failed after ${what}`); return s; }
      return d;
    }
    return s;
  };
  state = after(state, 'newCareer');
  let userFixtures = 0, abandonsLeft = opts.abandons || 0, ak = seed % 4;
  let liveDone = !opts.live;
  for (let guard = 0; guard < 200 && state.phase !== 'done'; guard++) {
    if (state.phase === 'review') {
      const e = offerErrors(state);
      if (e) stats.errs.push(e);
      const oi = state.offers.length && arng.next() < 0.6 ? Math.floor(arng.next() * state.offers.length) : -1;
      if (oi >= 0) stats.offersTaken++;
      if (state.season === SEASONS && state.offers.length) stats.errs.push('offers in season 5');
      if (!state.review) stats.errs.push('review missing');
      const r = F.nextSeason(state, oi);
      if (!r.ok) stats.errs.push('nextSeason refused');
      stats.nextSeason++;
      state = after(state, 'nextSeason');
      continue;
    }
    state = userActions(state, arng, after, stats);
    // live handling once per career: the page "closes" during a played match
    if (!liveDone && state.round === 5 && F.matchSpec(state)) {
      liveDone = true;
      F.closeWindow(state);
      state.live = 1;
      const storage = { m: new Map(), getItem(k) { return this.m.has(k) ? this.m.get(k) : null; }, setItem(k, v) { this.m.set(k, v); } };
      if (!store(storage, state)) stats.errs.push('store failed');
      const loaded = load(storage);
      if (!loaded || loaded.live !== 1) stats.errs.push('live save did not load');
      else {
        const r0 = loaded.round;
        if (!F.recoverLive(loaded) || loaded.round !== r0 + 1 || loaded.live !== 0 ||
            loaded.news.indexOf('MATCH ABANDONED - RESULT SIMULATED') < 0 || F.recoverLive(loaded)) stats.errs.push('live handling');
        state = loaded;
        stats.live++;
        stats.rounds++;
        state = after(state, 'recoverLive');
        continue;
      }
    }
    // two deep copies through playRound give identical JSON
    if (opts.copies && state.round % 6 === 3) {
      const a = clone(state), b = clone(state);
      F.playRound(a, null); F.playRound(b, null);
      if (JSON.stringify(a) !== JSON.stringify(b)) stats.errs.push('two copies differ');
      stats.copies++;
    }
    // the user chooses PLAY MATCH / QUICK SIM / ADVANCE: window closes first
    F.closeWindow(state);
    state = after(state, 'closeWindow');
    const spec = F.matchSpec(state);
    const pre = encode(state);
    if (spec) {
      // spec checks: pure, shaped as documented
      const again = F.matchSpec(state);
      if (JSON.stringify(again) !== JSON.stringify(spec) || encode(state) !== pre) stats.errs.push('matchSpec not pure');
      const e = specErrors(state, spec);
      if (e) stats.errs.push(e);
      stats.specChecks++;
    }
    let played = null, simFrom = -1;
    if (spec) {
      userFixtures++;
      if (userFixtures % 3 === 1) {
        const pad = makePad(seed * 1000 + state.season * 31 + state.round);
        const abandonKind = abandonsLeft > 0 && userFixtures % 9 === 4 ? ABANDON_KINDS[ak++ % 4] : null;
        if (abandonKind) { abandonsLeft--; simFrom = 10 + 7 * abandonsLeft; }
        played = playUserMatch(state, spec, pad, abandonKind, stats);
        stats.played++;
      }
    }
    const t0 = performance.now();
    const rep = F.playRound(state, played, simFrom >= 0 ? { simFrom } : undefined);
    stats.roundMs += performance.now() - t0;
    stats.rounds++;
    const wantPlayed = played ? (simFrom >= 0 ? 2 : 1) : 0;
    if (!rep) stats.errs.push('playRound returned null in season');
    else if (spec && (!rep.fixture || rep.fixture.played !== wantPlayed || rep.fixture.simFrom !== Math.max(0, simFrom) ||
      rep.fixture.home !== spec.home)) stats.errs.push('report fixture');
    else if (!spec && rep.fixture !== null) stats.errs.push('report fixture without a spec');
    if (state.live !== 0) stats.errs.push('live not cleared');
    state = after(state, 'playRound');
  }
  // exactly five seasons
  if (state.phase !== 'done' || state.season !== SEASONS || state.history.length !== SEASONS || stats.rounds !== SEASONS * ROUNDS) {
    stats.errs.push(`career end: phase ${state.phase} season ${state.season} history ${state.history.length} rounds ${stats.rounds}`);
  }
  if (F.playRound(state, null) !== null || F.nextSeason(state, -1).ok) stats.errs.push('actions after the end');
  const lg = F.legacy(state);
  if (['S', 'A', 'B', 'C', 'D'].indexOf(lg.grade) < 0) stats.errs.push('legacy grade');
  stats.grade = lg.grade; stats.score = lg.score;
  stats.final = encode(state);
  stats.state = state;
  return stats;
}

// Pro offers follow performance: a good season (target met or average rating >= 7.0) brings
// offers from clubs at least as strong (best five); a poor one at most one, from a similar or
// weaker club. Manager job offers only from stronger clubs after a met objective.
function offerErrors(state) {
  const uc = state.userClub, h = state.history[state.history.length - 1];
  const str = c => F.bestStrength(state, c);
  for (const o of state.offers) {
    if (Object.keys(o).join(',') !== 'club,kind,wage' || o.club === uc) return 'offer shape';
  }
  if (state.mode === 'player') {
    const good = h.pro.targetMet || (h.pro.apps > 0 && h.pro.rat >= 70);
    if (h.pro.targetMet !== (F.proTargetMet(state) ? 1 : 0)) return 'pro verdict differs from proTargetMet';
    if (good && state.offers.some(o => str(o.club) < str(uc))) return 'good season: offer from a weaker club';
    if (!good && (state.offers.length > 1 || state.offers.some(o => str(o.club) > str(uc) + 2))) return 'poor season: too many / too strong offers';
  } else {
    if (state.offers.length && !(h.objective && h.objective.met)) return 'job offer without a met objective';
    if (state.offers.some(o => str(o.club) <= str(uc))) return 'job offer from a club not stronger';
  }
  return '';
}

function specErrors(state, spec) {
  if (spec.kits.length !== 10 || spec.names.length !== 10 || spec.pids.length !== 10) return 'spec array lengths';
  for (let i = 0; i < 10; i++) {
    const k = spec.kits[i];
    if (k.gk !== (i % 5 === 0)) return 'spec keeper kit flag';
    if (i % 5 === 0 && !GK_KITS.some(g => g.shirt === k.shirt && g.shirtD === k.shirtD)) return 'keeper not in a GK kit';
    for (const key of ['shirt', 'shirtD', 'shorts', 'shortsD', 'socks', 'trim', 'skin', 'skinD', 'hair', 'hairHi']) {
      if (!Number.isInteger(k[key])) return `kit field ${key}`;
    }
    if (!/^[A-Z]\. [A-Z '-]{1,12}$/.test(spec.names[i])) return `name ${spec.names[i]}`;
  }
  if (new Set(spec.pids).size !== 10) return 'spec pids not distinct';
  for (let t = 0; t < 2; t++) for (let i = 0; i < 5; i++) if (spec.players[t][i].sheet !== t * 5 + i) return 'sheet';
  const uc = state.userClub;
  if ((spec.human === 0 ? spec.home : spec.away) !== uc) return 'spec human side';
  if (state.mode === 'player') {
    const l = spec.lock[spec.human];
    if (spec.pids[spec.human * 5 + l] !== state.proId || spec.lock[1 - spec.human] !== -1) return 'pro lock';
  } else if (spec.lock[0] !== -1 || spec.lock[1] !== -1) return 'manager lock';
  if (spec.aiProfiles.length !== 2 || spec.profiles.length !== 2) return 'profiles';
  if (spec.info[0].name !== CLUBS[spec.home].code || spec.info[1].name !== CLUBS[spec.away].code || spec.info[0].chip === spec.info[1].chip) return 'info';
  return '';
}

// ---- 6. save fuzz ------------------------------------------------------------------------------
function leaves(x, path, out) {
  if (Array.isArray(x)) {
    out.push({ path, arr: true });
    x.forEach((v, i) => leaves(v, path.concat(i), out));
  } else if (x && typeof x === 'object') {
    for (const k of Object.keys(x)) leaves(x[k], path.concat(k), out);
  } else out.push({ path, arr: false });
}
function setAt(o, path, v) {
  let x = o;
  for (let i = 0; i < path.length - 1; i++) x = x[path[i]];
  x[path[path.length - 1]] = v;
}
function getAt(o, path) { let x = o; for (const k of path) x = x[k]; return x; }

function exercise(s) {
  // every pure function on a decoded state must run without throwing
  F.matchSpec(s); F.legacy(s); F.standingsOf(s); F.positionOf(s, s.userClub);
  for (let c = 0; c < 8; c++) F.clubStrength(s, c);
  const a = clone(s);
  if (a.phase === 'season') { F.closeWindow(a); const sp = F.matchSpec(a); if (sp) createMatch(F.matchOpts(sp, makeInputSlot())); F.playRound(a, null); }
  else if (a.phase === 'review') F.nextSeason(a, a.offers.length ? 0 : -1);
  F.recoverLive(clone(s));
  encode(a);
}

function saveChecks(samples) {
  // round trip
  let rt = 0;
  for (const s of samples) { const d = decode(encode(s)); if (d && encode(d) === encode(s)) rt++; }
  check('save-roundtrip', rt === samples.length, `${rt}/${samples.length} sampled states (all phases, both modes) round-trip identically`);
  // fuzz
  const rng = new Rng(2024);
  let tries = 0, nulls = 0, valid = 0, thrown = 0, exErr = 0, cuts = 0, cutNull = 0;
  const firstErr = [];
  for (const s of samples) {
    const text = encode(s);
    const L = [];
    leaves(JSON.parse(text), [], L);
    for (let k = 0; k < 140; k++) {
      const leaf = L[Math.floor(rng.next() * L.length)];
      const o = JSON.parse(text);
      const kind = Math.floor(rng.next() * 6);
      let t;
      if (leaf.path.length === 0) continue;
      if (leaf.arr) {
        const a = getAt(o, leaf.path);
        if (kind < 3 && a.length) a.length = Math.floor(rng.next() * a.length);
        else setAt(o, leaf.path, kind === 3 ? null : {});
        t = JSON.stringify(o);
      } else if (kind === 0) { setAt(o, leaf.path, null); t = JSON.stringify(o); }
      else if (kind === 1) { setAt(o, leaf.path, '__INF__'); t = JSON.stringify(o).replace('"__INF__"', '1e999'); }
      else if (kind === 2) { setAt(o, leaf.path, -1); t = JSON.stringify(o); }
      else if (kind === 3) { const v = getAt(o, leaf.path); setAt(o, leaf.path, typeof v === 'string' ? 7 : 'x'); t = JSON.stringify(o); }
      else if (kind === 4) { const v = getAt(o, leaf.path); setAt(o, leaf.path, typeof v === 'number' ? v + 0.5 : []); t = JSON.stringify(o); }
      else { const v = getAt(o, leaf.path); setAt(o, leaf.path, typeof v === 'number' ? v + 1 : v); t = JSON.stringify(o); }
      tries++;
      let d;
      try { d = decode(t); } catch (e) { thrown++; continue; }
      if (d === null) { nulls++; continue; }
      valid++;
      try { exercise(d); } catch (e) { exErr++; if (firstErr.length < 3) firstErr.push(`${leaf.path.join('.')}: ${e.message}`); }
    }
    for (let k = 0; k < 40; k++) {
      const cut = Math.floor(rng.next() * text.length);
      cuts++;
      let d;
      try { d = decode(text.slice(0, cut)); } catch (e) { thrown++; continue; }
      if (d === null) cutNull++;
      else { try { exercise(d); } catch (e) { exErr++; } }
    }
  }
  const junk = [undefined, null, '', '{', '[]', '{"v":1', 'null', '1e999', '{"__proto__":{"v":1}}', 42, {}, 'true'];
  let junkOk = 0;
  for (const j of junk) { try { if (decode(j) === null) junkOk++; } catch (e) { thrown++; } }
  check('save-fuzz', thrown === 0 && exErr === 0 && junkOk === junk.length,
    `${tries} one-leaf mutations (null / 1e999 / -1 / wrong type / fraction / +1 / shortened arrays): ${nulls} rejected, ${valid} accepted and ` +
    `exercised without a throw; ${cuts} truncated texts (${cutNull} null); ${junkOk}/${junk.length} junk inputs null; decode threw ${thrown} times` +
    `${firstErr.length ? '; ' + firstErr.join(' | ') : ''}`);
  // targeted rejections
  const s = samples.find(x => x.phase === 'season' && x.mode === 'player') || samples[0];
  const bad = [];
  const mut = (name, f) => { const o = clone(s); f(o); if (decode(JSON.stringify(o)) !== null) bad.push(name); };
  mut('budget 1e999', o => { o.clubs[0].budget = 1e15; });
  mut('phase season at round 17', o => { o.round = 17; });
  mut('results length', o => { o.results.push([]); });
  mut('lineup not in squad', o => { o.clubs[1].lineup[0] = o.freeAgents[0]; });
  mut('player in two squads', o => { o.clubs[2].squad.push(o.clubs[3].squad[0]); });
  mut('player id', o => { o.players[3].id = 4; });
  mut('null name', o => { o.players[5].name = null; });
  mut('lowercase name', o => { o.players[5].name = 'smith'; });
  mut('pro in slot 1', o => { if (o.proId >= 0) { const l = o.clubs[o.userClub].lineup; const i = l.indexOf(o.proId); [l[1], l[i]] = [l[i], l[1]]; } else o.round = 99; });
  mut('bids in pro mode', o => { o.bids = [{ pid: o.clubs[o.userClub].squad[0], club: (o.userClub + 1) % 8, fee: 10 }]; });
  mut('pens on a league game', o => { if (o.results[0]) o.results[0][0].pens = [3, 2]; else o.seed = 1.5; });
  mut('league not from seats', o => { const t = o.league[0][0]; o.league[0][0] = o.league[0][1]; o.league[0][1] = t; });
  mut('extra key', o => { o.hack = 1; });
  mut('history length', o => { o.history.push(null); });
  mut('squad of 6', o => { const c = o.clubs.find(c => c.id !== o.userClub); while (c.squad.length > 6) { const pid = c.squad.pop(); o.players[pid].club = -2; } });
  mut('autoRotate 2', o => { o.autoRotate = 2; });
  mut('autoRotate missing', o => { delete o.autoRotate; });
  mut('ledger negative', o => { o.ledger.tin = -1; });
  mut('ledger extra key', o => { o.ledger.x = 0; });
  const withFx = samples.find(x => x.report && x.report.fixture);
  const mutFx = (name, f) => { const o = clone(withFx); f(o.report.fixture); if (decode(JSON.stringify(o)) !== null) bad.push(name); };
  if (withFx) {
    mutFx('fixture played 3', f => { f.played = 3; });
    mutFx('simFrom without played 2', f => { f.played = 1; f.simFrom = 30; });
    mutFx('simFrom 91', f => { f.played = 2; f.simFrom = 91; });
    mutFx('simFrom missing', f => { delete f.simFrom; });
  } else bad.push('no sample with a fixture report');
  const withRev = samples.find(x => x.phase === 'review');
  if (withRev) {
    for (const k of ['budgetStart', 'gate', 'transfersIn', 'transfersOut']) {
      const o = clone(withRev); o.review[k] += 1; if (decode(JSON.stringify(o)) !== null) bad.push(`review ${k} != ledger`);
      const q = clone(withRev); delete q.review[k]; if (decode(JSON.stringify(q)) !== null) bad.push(`review ${k} missing`);
    }
  } else bad.push('no review sample');
  // a fixture report played 2 with simFrom is accepted
  if (withFx) { const o = clone(withFx); o.report.fixture.played = 2; o.report.fixture.simFrom = 37; if (decode(JSON.stringify(o)) === null) bad.push('played 2 rejected'); }
  check('save-reject', bad.length === 0, `31 targeted corruptions rejected (incl. autoRotate, ledger, review money fields, fixture played/simFrom); played 2 accepted` +
    `${bad.length ? '; accepted: ' + bad.join(', ') : ''}`);
}

// ---- 7. targeted rules (review findings) ----------------------------------------------------------
const mgrCareer = (seed, club, diff = 1) => F.newCareer({ seed, mode: 'manager', difficulty: diff, club });
const proCareer = (seed, club, pos) => F.newCareer({ seed, mode: 'player', difficulty: 1, club, pro: { first: 'ADAM', name: 'TESTER', pos, look: 0 } });
const POSN = ['GK', 'DF', 'FW'];

function keeperRetireChecks() {
  const errs = [];
  let cases = 0;
  for (const [seed, club] of [[5, 3], [6, 1], [7, 6]]) {
    const s = mgrCareer(seed, club), P = s.players, c = s.clubs[club];
    const backup = c.squad.find(pid => P[pid].pos === 0 && c.lineup[0] !== pid);
    if (!F.sellNow(s, backup).ok) { errs.push(`seed ${seed}: could not sell the backup keeper`); continue; }
    P[c.lineup[0]].age = 36;                                  // 37 at season end: certain retirement
    const cpu = (club + 1) % 8;
    for (const pid of s.clubs[cpu].squad) if (P[pid].pos === 0) P[pid].age = 36;   // a CPU club loses both
    while (s.phase === 'season') F.playRound(s, null);
    const chk = (when) => {
      for (const cc of [club, cpu]) {
        const lu = s.clubs[cc].lineup;
        if (P[lu[0]].pos !== 0) errs.push(`seed ${seed} ${when}: ${CLUBS[cc].code} has ${POSN[P[lu[0]].pos]} in goal (${lu.map(x => POSN[P[x].pos]).join(' ')})`);
      }
    };
    if (!s.review.retired.some(x => x.club === club && x.pos === 0)) errs.push(`seed ${seed}: keeper did not retire`);
    chk('review');
    F.nextSeason(s, -1);
    chk('next season');
    F.closeWindow(s);
    const sp = F.matchSpec(s);
    if (sp && P[sp.pids[sp.human * 5]].pos !== 0) errs.push(`seed ${seed}: first fixture without a keeper`);
    cases++;
  }
  // a manager's deliberate outfielder in goal is fixed at season start; a keeper joining goes in goal
  {
    const s = mgrCareer(21, 2), P = s.players, uc = 2, c = s.clubs[uc];
    const fw = c.squad.find(pid => P[pid].pos === 2 && c.lineup.indexOf(pid) < 0) ?? c.lineup[3];
    F.swapLineup(s, c.lineup[0], fw);
    if (P[c.lineup[0]].pos === 0) errs.push('swap did not put an outfielder in goal');
    const fa = s.freeAgents.find(pid => P[pid].pos === 0);
    if (fa !== undefined && F.checkBuy(s, fa).ok) {
      F.buyPlayer(s, fa);
      if (c.lineup[0] !== fa) errs.push('a keeper joining a club with an outfielder in goal did not go in goal');
    }
    F.swapLineup(s, c.lineup[0], c.squad.find(pid => P[pid].pos === 2 && c.lineup.indexOf(pid) < 0) ?? c.lineup[4]);
    while (s.phase === 'season') F.playRound(s, null);
    F.nextSeason(s, -1);
    if (P[c.lineup[0]].pos !== 0) errs.push('season start left an outfielder in goal');
  }
  check('keeper-retire', errs.length === 0 && cases === 3,
    `a retiring keeper (manager club with one keeper, CPU club losing both) is replaced in goal by a keeper at review, season start and the first fixture; ` +
    `a joining keeper goes in goal; season start puts a keeper in goal${errs.length ? ': ' + errs.slice(0, 3).join('; ') : ''}`);
}

function objectiveChecks() {
  const errs = [];
  const seen = [];
  for (const club of [0, 1, 2, 5]) {
    const s = mgrCareer(7, club), P = s.players, c = s.clubs[club];
    const before = JSON.stringify(F.objectiveFor(s, club)), bs = F.bestStrength(s, club), cs0 = F.clubStrength(s, club);
    // cripple the line-up: a forward in goal, the keepers up front
    const fws = c.squad.filter(p => P[p].pos === 2), gks = c.squad.filter(p => P[p].pos === 0);
    F.swapLineup(s, c.lineup[0], fws[0]);
    const gk2 = gks.find(p => c.lineup.indexOf(p) < 0);
    if (gk2 !== undefined) F.swapLineup(s, c.lineup[3], gk2);
    const after = JSON.stringify(F.objectiveFor(s, club));
    if (before !== after || F.bestStrength(s, club) !== bs) errs.push(`${CLUBS[club].code}: objective ${before} -> ${after}`);
    if (!(F.clubStrength(s, club) < cs0)) errs.push(`${CLUBS[club].code}: crippling did not lower the line-up strength`);
    seen.push(`${CLUBS[club].code} ${JSON.parse(after).target}`);
  }
  check('objective-best-five', errs.length === 0, `a crippled line-up (forward in goal, keepers up front) changes neither the board objective nor bestStrength: ${seen.join(', ')}` +
    `${errs.length ? ': ' + errs.slice(0, 3).join('; ') : ''}`);
}

function liveProfileChecks() {
  const errs = [];
  let n = 0;
  for (const [mode, seed, club, diff] of [['manager', 9, 6, 2], ['manager', 10, 1, 0], ['player', 12, 6, 2]]) {
    const s = mode === 'manager' ? mgrCareer(seed, club, diff) : F.newCareer({ seed, mode, difficulty: diff, club, pro: { first: 'ADAM', name: 'TESTER', pos: 2, look: 0 } });
    F.closeWindow(s);
    while (!F.matchSpec(s)) F.playRound(s, null);
    const spec = F.matchSpec(s), h = spec.human;
    const wantH = mode === 'manager' ? humanProfile(spec.aiProfiles[h]) : spec.aiProfiles[h];
    if (JSON.stringify(spec.profiles[h]) !== JSON.stringify(wantH)) errs.push(`${mode}: human side not as played`);
    if (mode === 'manager' && JSON.stringify(spec.profiles[h]) === JSON.stringify(spec.aiProfiles[h])) errs.push('manager human side equals the plain profile');
    if (JSON.stringify(spec.profiles[1 - h]) !== JSON.stringify(difficultyProfile(spec.aiProfiles[1 - h], diff))) errs.push(`${mode}: CPU side not difficultyProfile`);
    // abandon (SIM TO FULL TIME): the rest runs with the profiles as played
    const m = createMatch(F.matchOpts(spec, makeInputSlot()));
    for (let i = 0; i < 900 && m.state !== ST.FULLTIME; i++) stepMatch(m);
    F.abandon(m, spec);
    // left: the human side as played; the CPU as played on normal/hard, plain on easy
    const left = F.leftProfiles(spec);
    if (left[h] !== spec.profiles[h]) errs.push(`${mode}: left profile of the human side is not as played`);
    if (left[1 - h] !== (diff === 0 ? spec.aiProfiles[1 - h] : spec.profiles[1 - h])) errs.push(`${mode}: left CPU profile wrong for difficulty ${diff}`);
    if (m.teams[0].skill !== left[0] || m.teams[1].skill !== left[1]) errs.push(`${mode}: abandon used other profiles`);
    if (m.state !== ST.FULLTIME) errs.push('abandon did not finish');
    // recoverLive (page closed mid-match): the fixture is simulated as played, never with plain profiles
    const a = clone(s);
    a.live = 1;
    const want = F.simulateAsPlayed(spec), plain = F.simulate(spec);
    F.recoverLive(a);
    const f = a.report && a.report.fixture;
    if (!f || f.hg !== want.score[0] || f.ag !== want.score[1] || f.played !== 0) errs.push(`${mode}: recovered result is not the as-played simulation`);
    if (f && JSON.stringify(want) !== JSON.stringify(plain) && f.hg === plain.score[0] && f.ag === plain.score[1] && JSON.stringify(f.goals.map(g => g.min)) === JSON.stringify(plain.goals.map(g => g.min))) errs.push(`${mode}: recovered result equals the plain simulation`);
    n++;
  }
  // pro mode on easy: setAutoRotate is manager only
  {
    const s = F.newCareer({ seed: 77, mode: 'player', difficulty: 0, club: 7, pro: { first: 'ADAM', name: 'TESTER', pos: 2, look: 0 } });
    const before = JSON.stringify(s), r = F.setAutoRotate(s, 0);
    if (r.ok || JSON.stringify(s) !== before) errs.push('setAutoRotate accepted in pro mode');
  }
  check('live-profiles', errs.length === 0 && n === 3, `spec.profiles: manager human side humanProfile, CPU side difficultyProfile; abandon() and recoverLive() use leftProfiles ` +
    `(human side as played, CPU plain on easy), never the plain profiles for the human side (3 fixtures, both modes)${errs.length ? ': ' + errs.slice(0, 3).join('; ') : ''}`);
}

function rotateChecks() {
  const errs = [];
  const s = mgrCareer(33, 3), P = s.players, uc = 3, c = s.clubs[uc];
  F.closeWindow(s);
  while (!F.matchSpec(s)) F.playRound(s, null);
  for (const pid of c.squad) P[pid].fit = 100;
  if (s.autoRotate !== 1) errs.push('autoRotate default is not 1');
  // a tired forward and a bench forward who is his equal when fresh
  const tired = c.lineup[3];
  const bench = c.squad.find(pid => P[pid].pos === 2 && c.lineup.indexOf(pid) < 0);
  if (bench === undefined) errs.push('no bench forward in the test squad');
  else {
    for (const k of ['pac', 'sho', 'pas', 'def']) P[bench][k] = P[tired][k];
    P[tired].fit = 50;
    // the keeper is tired too, but the bench keeper is worse: he stays
    const gk = c.lineup[0], gk2 = c.squad.find(pid => P[pid].pos === 0 && pid !== gk);
    P[gk].fit = 60;
    if (gk2 !== undefined) P[gk2].gk = Math.max(1, P[gk].gk - 25);
    if (F.tiredStarters(s) !== 2) errs.push(`tiredStarters ${F.tiredStarters(s)} != 2`);
    const side = sp => sp.pids.slice(sp.human * 5, sp.human * 5 + 5);
    let sp = F.matchSpec(s);
    if (side(sp)[3] !== bench || side(sp)[0] !== gk) errs.push('matchSpec does not reflect the rotation');
    const pre = encode(s);
    if (F.setAutoRotate(s, 2).ok || encode(s) !== pre) errs.push('setAutoRotate(2) accepted');
    if (!F.setAutoRotate(s, 0).ok || s.autoRotate !== 0) errs.push('setAutoRotate(0) refused');
    sp = F.matchSpec(s);
    if (side(sp)[3] !== tired) errs.push('rotation applied while off');
    if (!F.setAutoRotate(s, 1).ok || c.lineup[3] !== bench || c.lineup[0] !== gk || F.tiredStarters(s) !== 1) errs.push('setAutoRotate(1) did not rest the forward only');
    // the manager puts him back: playRound rotates again before the match and the report shows it
    F.swapLineup(s, bench, tired);
    const rep = F.playRound(s, null);
    if (!rep.fixture || rep.fixture.pids.slice(rep.fixture.human * 5)[3] !== bench) errs.push('playRound did not rotate before the match');
    // the pro's slot is never touched
    const q = proCareer(34, 6, 2);
    F.closeWindow(q);
    const pro = q.players[q.proId];
    q.autoRotate = 1;
    const ln = q.clubs[q.userClub].lineup.slice();
    F.playRound(q, null);
    if (q.clubs[q.userClub].lineup[3] !== q.proId || pro.fit !== 100) errs.push('pro slot touched');
    void ln;
  }
  check('auto-rotate', errs.length === 0, `autoRotate defaults to 1; a starter below 70 fitness makes way for a better-effective bench player of his position ` +
    `(matchSpec, setAutoRotate, playRound); a tired keeper stays when the bench keeper is worse; tiredStarters counts; setAutoRotate(2) refused` +
    `${errs.length ? ': ' + errs.slice(0, 3).join('; ') : ''}`);
}

function dfVerdictChecks() {
  const errs = [];
  let done = 0;
  for (let seed = 1; seed <= 20 && done < 1; seed++) {
    const s = proCareer(seed, 6, 1);
    while (s.round < 16) F.playRound(s, null);
    if (F.matchSpec(s)) continue;                 // want a final round without the pro
    for (const [rat, want] of [[65 * 14 - 7, 1], [65 * 14 - 8, 0], [70 * 7, 0]]) {
      const a = clone(s), p = a.players[a.proId];
      p.s.apps = rat === 70 * 7 ? 7 : 14; p.s.rat = rat;
      const shown = F.avgRating(p.s), live = F.proTargetMet(a);
      F.playRound(a, null);
      const h = a.history[a.history.length - 1].pro;
      if (h.targetMet !== want || (live ? 1 : 0) !== want || h.rat !== shown) errs.push(`apps ${p.s.apps} rat ${rat}: shown ${shown}, verdict ${h.targetMet}, want ${want}`);
    }
    if (s.pro.target.kind !== 'rating' || s.pro.target.value !== 65) errs.push(`DF target ${JSON.stringify(s.pro.target)}`);
    done++;
  }
  check('df-verdict', errs.length === 0 && done === 1, `DF target 6.5 with >= 8 apps judged on the rounded average the screens show (6.45 -> 6.5 met, 6.44 missed, 7.0 in 7 apps missed)` +
    `${errs.length ? ': ' + errs.slice(0, 3).join('; ') : ''}`);
}

function reasonChecks() {
  const errs = [], got = [];
  const want = (r, why) => { got.push(r.why); if (r.ok || r.why !== why) errs.push(`want '${why}' got ${r.ok ? 'ok' : `'${r.why}'`}`); };
  const s = mgrCareer(41, 0), P = s.players, uc = 0, c = s.clubs[uc];
  // sell down to the minimum
  const bench = () => c.squad.filter(pid => c.lineup.indexOf(pid) < 0 && P[pid].pos !== 0);
  want(F.checkSellNow(s, c.squad[0] + 1000), 'NOT IN YOUR SQUAD');
  F.sellNow(s, bench()[0]);
  want(F.checkSellNow(s, c.lineup[3]), `YOU MUST KEEP ${SQUAD.MIN} PLAYERS`);
  // buy to 9, sell the backup keeper, then the last keeper
  const faGk = s.freeAgents.filter(pid => P[pid].pos !== 0);
  F.buyPlayer(s, faGk[0]); F.buyPlayer(s, faGk[1]);
  const gks = c.squad.filter(pid => P[pid].pos === 0);
  F.sellNow(s, gks.find(pid => pid !== c.lineup[0]));
  want(F.checkSellNow(s, c.lineup[0]), 'YOU NEED A KEEPER');
  // buy until full
  for (let g = 0; g < 10 && c.squad.length < SQUAD.MAX; g++) {
    const fa = s.freeAgents.find(pid => F.checkBuy(s, pid).ok);
    if (fa === undefined) break;
    F.buyPlayer(s, fa);
  }
  if (c.squad.length === SQUAD.MAX) want(F.checkBuy(s, s.freeAgents[0]), `YOUR SQUAD IS FULL (${SQUAD.MAX})`);
  else errs.push('could not fill the squad');
  F.sellNow(s, bench()[0]);
  const keep = c.budget;
  c.budget = 0;
  want(F.checkBuy(s, s.freeAgents[0]), 'NOT ENOUGH MONEY');
  c.budget = keep;
  // CPU sellers at their limits
  const cpu = 4, cs = s.clubs[cpu].squad;
  for (let g = 0; g < 5 && cs.length > SQUAD.MIN; g++) {
    const pid = cs.find(x => s.clubs[cpu].lineup.indexOf(x) < 0 && F.canMove(s, x, -1, 0));
    if (pid === undefined || !F.movePlayer(s, pid, -1, 0)) break;
  }
  want(F.checkBuy(s, s.clubs[cpu].lineup[3]), `${CLUBS[cpu].code} MUST KEEP ${SQUAD.MIN} PLAYERS`);
  const cpu2 = 5, c2 = s.clubs[cpu2];
  for (let g = 0; g < 4 && c2.squad.length < SQUAD.MIN + 2; g++) F.movePlayer(s, s.freeAgents.find(pid => P[pid].pos !== 0), cpu2, 0);
  F.movePlayer(s, c2.squad.find(pid => P[pid].pos === 0 && c2.lineup[0] !== pid), -1, 0);
  want(F.checkBuy(s, c2.lineup[0]), `${CLUBS[cpu2].code} NEEDS A KEEPER`);
  want(F.checkBuy(s, uc === 0 ? c.squad[0] : 0), 'ALREADY YOURS');
  const retired = P.findIndex(p => p.club === -2);
  if (retired >= 0) want(F.checkBuy(s, retired), 'NOT FOR SALE');
  F.closeWindow(s);
  want(F.checkBuy(s, s.freeAgents[0]), 'WINDOW CLOSED');
  want(F.checkSellNow(s, c.squad[0]), 'WINDOW CLOSED');
  for (const w of got) if (w.length > 30 || w !== w.toUpperCase()) errs.push(`reason '${w}' not short uppercase`);
  // bids expire with the window
  let expired = 0;
  for (let seed = 1; seed < 40 && !expired; seed++) {
    const b = mgrCareer(seed, seed % 8);
    if (!b.bids.length) continue;
    F.closeWindow(b);
    if (b.news.indexOf('BIDS EXPIRED') >= 0 && !b.bids.length) expired++;
    else errs.push('no BIDS EXPIRED news');
  }
  if (!expired) errs.push('no career with bids found');
  check('transfer-reasons', errs.length === 0, `refusals name the reason (${[...new Set(got)].join(' / ')}); a window closing with bids adds BIDS EXPIRED` +
    `${errs.length ? ': ' + errs.slice(0, 4).join('; ') : ''}`);
}

// Pro arc: a scripted pro (match rating 7.0, 50% wins, full control) against an all-quick-sim pro;
// points are spent on the attribute with the largest weight x room (as the UI hints).
function proArc(seed, club, pos, scripted) {
  const s = proCareer(seed, club, pos);
  const spend = () => {
    const p = s.players[s.proId], w = WEIGHTS[p.pos];
    while (s.pro.points > 0) {
      let a = 'pac', bv = -1;
      for (const k of F.ATTRS) { const v = w[k] * (100 - p[k]); if (v > bv) { bv = v; a = k; } }
      if (!F.spendPoint(s, a).ok) break;
    }
  };
  let k = 0, met = 0;
  while (s.phase !== 'done') {
    if (s.phase === 'review') { spend(); F.nextSeason(s, -1); continue; }
    const p = s.players[s.proId];
    if (scripted) p.s.rat = 70 * p.s.apps;
    const xp0 = s.pro.xp, earned0 = s.pro.earned, pts0 = s.pro.points;
    const rep = F.playRound(s, null);
    if (scripted && rep && rep.fixture && rep.fixture.pids.indexOf(s.proId) >= 0) {
      const bonus = s.phase === 'review' && s.history[s.history.length - 1].pro.targetMet ? 3 : 0;
      let xp = xp0 + proXp(70, k++ % 2 ? 1 : -1, 1), gain = 0;
      while (xp >= XP_PER_POINT) { xp -= XP_PER_POINT; gain++; }
      s.pro.xp = xp; s.pro.earned = earned0 + gain + bonus; s.pro.points = pts0 + gain + bonus;
    }
    if (s.phase === 'review' && s.history[s.history.length - 1].pro.targetMet) met++;
    spend();
  }
  return { ovr: overall(s.players[s.proId]), earned: s.pro.earned, met };
}

function proArcChecks() {
  const rows = [], errs = [];
  for (const [pos, club, seed] of [[2, 6, 11], [1, 7, 12]]) {
    const a = proArc(seed, club, pos, true), b = proArc(seed, club, pos, false);
    rows.push(`${POSN[pos]} ${CLUBS[club].code}: scripted 7.0 ovr ${a.ovr} (${a.earned} pts, targets ${a.met}/5), quick-sim ovr ${b.ovr} (${b.earned} pts, targets ${b.met}/5)`);
    if (a.ovr < PRO_BAND[0] || a.ovr > PRO_BAND[1]) errs.push(`${POSN[pos]} scripted ovr ${a.ovr} outside ${PRO_BAND.join('-')}`);
    if (!(b.ovr <= a.ovr - PRO_GAP) || !(b.earned < a.earned)) errs.push(`${POSN[pos]} quick-sim ${b.ovr} not clearly below ${a.ovr}`);
  }
  check('pro-arc', errs.length === 0, `${rows.join('; ')} (band ${PRO_BAND.join('-')}, quick-sim >= ${PRO_GAP} lower)${errs.length ? ': ' + errs.join('; ') : ''}`);
}
const PRO_BAND = [75, 88], PRO_GAP = 5;

// ---- main ---------------------------------------------------------------------------------------
worldChecks();
scheduleChecks();
kitChecks();
modelChecks();
economyChecks();

// whole careers: 6 seeds x 2 modes with invariants after every action
const SEEDS = [11, 202, 3003, 40004, 500005, 6000006];
const samples = [];
const careerRows = [];
let totalRounds = 0, totalMs = 0;
for (const mode of ['manager', 'player']) {
  for (const seed of SEEDS) {
    const st = runCareer(seed, mode, { invariants: true, abandons: 3, live: true, copies: seed === SEEDS[0] });
    totalRounds += st.rounds; totalMs += st.roundMs;
    const lab = `${mode}/${seed}`;
    const ok = st.errs.length === 0 && st.played >= 20 && st.abandoned.length === 3 && st.live === 1 && st.home > 0 && st.away > 0;
    check(`career ${lab}`, ok, `${st.rounds} rounds, ${st.played} played (${st.home} home / ${st.away} away), abandoned ${st.abandoned.join('/')}, ` +
      (mode === 'manager' ? `buys ${st.buys} sells ${st.sells} bids ${st.bidsAccepted} swaps ${st.swaps} tactics ${st.tactics}` : `points spent ${st.points}`) +
      `, offers taken ${st.offersTaken}, refused ${st.refused}, live ${st.live}, specs ${st.specChecks}, grade ${st.grade} (${st.score})` +
      `${st.errs.length ? ' ERR: ' + [...new Set(st.errs)].slice(0, 4).join(' | ') : ''}`);
    careerRows.push({ lab, st });
    if (st.copies) check(`two-copies ${lab}`, !st.errs.some(e => e.includes('copies')), `${st.copies} round(s) played from two deep copies give identical JSON`);
    const s = st.state;
    samples.push(s);
  }
}
info(`average playRound ${(totalMs / totalRounds).toFixed(1)} ms over ${totalRounds} rounds (4 headless matches each, about 1 of 3 user fixtures played with a pad outside the timer)`);

// determinism with save interleaving: same seed + same actions, one copy round-trips through decode(encode()) after every action
for (const mode of ['manager', 'player']) {
  const a = careerRows.find(r => r.lab === `${mode}/${SEEDS[1]}`).st;
  const b = runCareer(SEEDS[1], mode, { invariants: false, interleave: true, abandons: 3, live: true });
  check(`determinism ${mode}`, a.final === b.final && b.errs.length === 0,
    `straight run and save-interleaved run of seed ${SEEDS[1]} end with identical encode() (${a.final.length} bytes)${b.errs.length ? ' ERR ' + b.errs[0] : ''}`);
}

// targeted rules and the pro arc
keeperRetireChecks();
objectiveChecks();
liveProfileChecks();
rotateChecks();
dfVerdictChecks();
reasonChecks();
proArcChecks();

// save round trip + fuzz on states from many phases
{
  const extra = [];
  const s1 = F.newCareer({ seed: 9, mode: 'manager', difficulty: 2, club: 3 });
  extra.push(clone(s1));                                   // window open with bids
  for (let i = 0; i < 6; i++) F.playRound(s1, null);
  extra.push(clone(s1));
  const s2 = F.newCareer({ seed: 10, mode: 'player', difficulty: 0, club: 5, pro: { first: 'ELI', name: 'NASH', pos: 1, look: 2 } });
  for (let i = 0; i < 11; i++) F.playRound(s2, null);
  extra.push(clone(s2));
  while (s2.phase === 'season') F.playRound(s2, null);
  extra.push(clone(s2));                                   // review with offers
  for (const s of [s1]) { while (s.phase === 'season') F.playRound(s, null); extra.push(clone(s)); }
  saveChecks(extra.concat(samples.slice(0, 2), samples.slice(6, 8)));
}

const secs = ((Date.now() - T0) / 1000).toFixed(1);
console.log(`${failed ? 'FAILED' : 'OK'}: ${passed} passed, ${failed} failed in ${secs} s`);
process.exit(failed ? 1 : 0);
