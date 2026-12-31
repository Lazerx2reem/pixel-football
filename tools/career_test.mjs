// Career logic checks (spec section 8): world, schedule, kits, model, economy, save
// round trip + fuzz, determinism with save interleaving, two-copy identity, whole 5-season
// careers in both modes with random valid user actions and played (scripted-pad) matches.
//   node tools/career_test.mjs            (--extras: only the Phase 4 checks; --control: only the
//                                          pro's CONTROL choice)
// Deterministic (fixed seeds). One PASS/FAIL line per check; exits non-zero on any failure.

import { createMatch, stepMatch, makeInputSlot, queueSub, subWhy, SUB_WHY, benchStats, benchPerson, NPERS } from '../src/sim/match.js';
import { ST, PSTAT, PSTAT_N } from '../src/sim/defs.js';
import { C } from '../src/palette.js';
import {
  CLUBS, GK_KITS, LOOKS, FIRST_NAMES, SURNAMES, fixtureKits, ROUND_KIND, ROUNDS, SEASONS, PRICE,
  START_BUDGET_MUL, SQUAD, LEAGUE_PRIZES, FITNESS,
} from '../src/career/data.js';
import {
  overall, overallExact, WEIGHTS, slotOverall, valueOf, teamSetup, proXp, XP_PER_POINT, humanProfile,
  difficultyProfile,
} from '../src/career/model.js';
import {
  LEAGUE_DAYS, drawSeats, leagueFromSeats, drawCup, shootout, computeTable, standings, emptyTable,
  matchSeed, tieWinner,
} from '../src/career/schedule.js';
import * as F from '../src/career/flow.js';
import { encode, decode, load, store, SAVE_KEY } from '../src/career/save.js';
import { EXTRAS, ACADEMY_POT, potStars, initialCon, injuryChance, academyCost, withExtras } from '../src/career/extras.js';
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
  // (Phase 4: start + gate + tin - tout - fees - academy = budget)
  const L = s.ledger, bud = s.clubs[s.userClub].budget;
  if (s.phase === 'season' && L.start + L.gate + L.tin - L.tout - L.fees - L.academy !== bud) errs.push(`ledger ${L.start}+${L.gate}+${L.tin}-${L.tout}-${L.fees}-${L.academy} != budget ${bud}`);
  if (s.phase === 'review') {
    const r = s.review;
    if (r.budgetStart + r.gate + r.budgetDelta + r.transfersIn - r.transfersOut - L.fees - L.academy !== bud) errs.push('review money does not reconcile');
  }
  // slot 0 holds a keeper whenever the club has an available one (CPU clubs; the manager may
  // choose otherwise mid-season)
  const out = pid => pid !== s.proId && (P[pid].inj > 0 || P[pid].ban > 0);
  s.clubs.forEach((c, ci) => {
    if (s.mode === 'manager' && ci === s.userClub) return;
    if (P[c.lineup[0]].pos !== 0 && c.squad.some(pid => P[pid].pos === 0 && !out(pid))) errs.push(`club ${ci} outfielder in goal`);
    // no injured or suspended player in a CPU five while five others can play
    const avail = c.squad.filter(pid => !out(pid)).length;
    if (avail >= 5 && c.lineup.some(out)) errs.push(`club ${ci} fields an unavailable player`);
  });
  // the pro is never injured, suspended or booked; contracts 1..4 at clubs (0 only while a
  // renewal waits); bookings reset at 3
  if (s.mode === 'player' && (P[s.proId].inj || P[s.proId].ban || P[s.proId].book)) errs.push('pro injured or banned');
  const pending = s.phase === 'review' ? s.review.renewals.map(x => x.pid) : [];
  for (const p of P) {
    if (p.club >= 0 && !(p.con >= 1 && p.con <= 4) && !(p.con === 0 && pending.indexOf(p.id) >= 0)) errs.push(`contract ${p.id} ${p.con}`);
    if (p.book > 2 || p.ban > 2 || p.inj > 4) errs.push(`extras range ${p.id}`);
  }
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

// As main.js plays it: fatigue, tactics and the bench (vsCpu); a manager (and a pro playing the
// whole team) queues one sub (the SUBS panel) a quarter of the way in, on the first outfield slot
// with a man of its role on the bench (never the pro's own: refused).
function careerOpts(spec, slot) {
  const o = F.matchOpts(spec, slot);
  o.stamina = true; o.tactics = spec.tacSets; o.tactic = spec.tactics; o.bench = spec.bench;
  return o;
}
function queueOne(m, h) {
  for (let gi = h * 5 + 1; gi < h * 5 + 5; gi++) for (let j = 0; j < m.bench.n[h]; j++) if (queueSub(m, h, gi, benchPerson(h, j)) === SUB_WHY.OK) return gi;
  return -1;
}
function playUserMatch(state, spec, pad, abandonKind, stats) {
  const m = createMatch(careerOpts(spec, pad.slot));
  const h = spec.human, qAt = Math.floor(m.halfSeconds * 30);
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
    if (m.tick === qAt && (state.mode === 'manager' || F.teamControl(state))) queueOne(m, h);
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
      } else if (roll < 0.88) {
        r = F.pickBest(state);
      } else if (roll < 0.9) {
        r = F.upgradeAcademy(state); stats.upgrades += r.ok ? 1 : 0;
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
    renewed: 0, released: 0, promoted: 0, upgrades: 0, whole: 0,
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
      // manager: renew, release or leave each expiring contract; maybe promote a prospect
      if (state.mode === 'manager') {
        for (const x of state.review.renewals.slice()) {
          const roll = arng.next();
          const r = roll < 0.5 ? F.renewContract(state, x.pid) : roll < 0.8 ? F.releaseContract(state, x.pid) : null;
          if (r && r.ok) { if (roll < 0.5) stats.renewed++; else stats.released++; }
          state = after(state, 'renewal');
        }
        if (state.academy.prospects.length && arng.next() < 0.6) {
          const r = F.promoteProspect(state, Math.floor(arng.next() * state.academy.prospects.length));
          if (r.ok) stats.promoted++;
          state = after(state, 'promote');
        }
      }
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
    // a pro's CONTROL row: every other round only his own player, else the whole team
    if (state.mode === 'player') {
      if (!F.setControl(state, stats.rounds % 2).ok || state.pro.team !== stats.rounds % 2) stats.errs.push('setControl refused');
      state = after(state, 'setControl');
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
        if (F.teamControl(state)) stats.whole++;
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
  for (let t = 0; t < 2; t++) {
    const c = t ? spec.away : spec.home, P = state.players;
    const out = pid => pid !== state.proId && (P[pid].inj > 0 || P[pid].ban > 0);
    const avail = state.clubs[c].squad.filter(pid => !out(pid)).length;
    if (avail >= 5 && spec.pids.slice(t * 5, t * 5 + 5).some(out)) return `spec fields an unavailable player (${CLUBS[c].code})`;
  }
  for (let t = 0; t < 2; t++) for (let i = 0; i < 5; i++) if (spec.players[t][i].sheet !== t * 5 + i) return 'sheet';
  const uc = state.userClub;
  if ((spec.human === 0 ? spec.home : spec.away) !== uc) return 'spec human side';
  if (state.mode === 'player') {
    // the pro's slot; only him (lock mode) or the whole team (no lock, his slot kept on: `keep`)
    const l = spec.proSlot, hm = spec.human;
    if (!(l >= 1 && l <= 4) || spec.pids[hm * 5 + l] !== state.proId) return 'pro slot';
    if (F.teamControl(state)) {
      if (spec.lock[0] !== -1 || spec.lock[1] !== -1 || spec.keep[hm] !== l || spec.keep[1 - hm] !== -1) return 'pro whole-team spec';
    } else if (spec.lock[hm] !== l || spec.lock[1 - hm] !== -1 || spec.keep[0] !== -1 || spec.keep[1] !== -1) return 'pro lock';
  } else if (spec.lock[0] !== -1 || spec.lock[1] !== -1 || spec.keep[0] !== -1 || spec.keep[1] !== -1 || spec.proSlot !== -1) return 'manager lock';
  if (spec.aiProfiles.length !== 2 || spec.profiles.length !== 2) return 'profiles';
  // substitutions: up to 3 a side, available, not the pro, not in the line-up, own sheets and kits
  if (!Array.isArray(spec.bench) || spec.bench.length !== 2 || spec.benchPids.length !== 2 || spec.benchKits.length !== 6) return 'bench shape';
  for (let t = 0; t < 2; t++) {
    const B = spec.bench[t], ids = spec.benchPids[t], P = state.players;
    if (B.length > 3 || ids.length !== B.length) return 'bench size';
    for (let j = 0; j < B.length; j++) {
      const pid = ids[j], p = P[pid];
      if (spec.pids.includes(pid) || pid === state.proId || p.inj > 0 || p.ban > 0 || p.club !== (t ? spec.away : spec.home)) return 'bench player';
      if (B[j].sheet !== 10 + t * 3 + j || B[j].pos !== p.pos || B[j].name !== `${p.first[0]}. ${p.name}` || !spec.benchKits[t * 3 + j] || spec.benchKits[t * 3 + j].gk !== (p.pos === 0)) return 'bench entry';
      if (j > 0 && B[j - 1].pos > B[j].pos) return 'bench order';
    }
    for (let j = B.length; j < 3; j++) if (spec.benchKits[t * 3 + j] !== null) return 'bench kit for nobody';
  }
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
  // Phase 4 actions on a decoded state
  const b = clone(s), sq = b.clubs[b.userClub].squad;
  F.checkSwap(b, sq[0], sq[sq.length - 1]); F.swapLineup(b, sq[0], sq[sq.length - 1]); F.pickBest(b);
  if (b.review) for (const x of b.review.renewals.slice()) { F.renewContract(b, x.pid); F.releaseContract(b, x.pid); }
  F.promoteProspect(b, 0); F.upgradeAcademy(b);
  if (b.phase === 'review') F.nextSeason(b, -1);
  encode(b);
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
  const junk = [undefined, null, '', '{', '[]', '{"v":1', 'null', '1e999', '{"__proto__":{"v":1}}', 42, {}, 'true', '{"v":2}', '{"v":1,"players":[]}'];
  let junkOk = 0;
  for (const j of junk) { try { if (decode(j) === null) junkOk++; } catch (e) { thrown++; } }
  check('save-fuzz', thrown === 0 && exErr === 0 && junkOk === junk.length,
    `${tries} one-leaf mutations (null / 1e999 / -1 / wrong type / fraction / +1 / shortened arrays): ${nulls} rejected, ${valid} accepted and ` +
    `exercised without a throw; ${cuts} truncated texts (${cutNull} null); ${junkOk}/${junk.length} junk inputs null; decode threw ${thrown} times` +
    `${firstErr.length ? '; ' + firstErr.join(' | ') : ''}`);
  // targeted rejections
  const s = samples.find(x => x.phase === 'season' && x.mode === 'player') || samples[0];
  const bad = [];
  let nMut = 0;
  const mut = (name, f) => { nMut++; const o = clone(s); f(o); if (decode(JSON.stringify(o)) !== null) bad.push(name); };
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
  // Phase 4 (save v2)
  const ci = o => o.clubs[o.userClub].squad.find(pid => pid !== o.proId);
  mut('v 3', o => { o.v = 3; });
  mut('v 1 with v2 keys', o => { o.v = 1; });
  mut('inj 5', o => { o.players[ci(o)].inj = 5; });
  mut('ban 3', o => { o.players[ci(o)].ban = 3; });
  mut('book 3', o => { o.players[ci(o)].book = 3; });
  mut('con 5', o => { o.players[ci(o)].con = 5; });
  mut('con 0 at a club', o => { o.players[ci(o)].con = 0; });
  mut('inj missing', o => { delete o.players[ci(o)].inj; });
  mut('con fraction', o => { o.players[ci(o)].con = 1.5; });
  mut('ledger fees missing', o => { delete o.ledger.fees; });
  mut('ledger academy negative', o => { o.ledger.academy = -5; });
  mut('academy missing', o => { delete o.academy; });
  mut('academy level 4', o => { o.academy.level = 4; });
  mut('academy extra key', o => { o.academy.x = 1; });
  mut('prospects in season', o => { o.academy.prospects = [o.players.findIndex(p => p.club === -2)]; });
  mut('pro injured', o => { if (o.proId >= 0) o.players[o.proId].inj = 1; else o.v = 9; });
  mut('pro booked', o => { if (o.proId >= 0) o.players[o.proId].book = 1; else o.v = 9; });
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
    nMut += 8;
  } else bad.push('no review sample');
  const mgrRev = samples.find(x => x.phase === 'review' && x.mode === 'manager' && x.season < SEASONS);
  if (mgrRev) {
    // a manager review with a pending renewal and prospects (made here if the sample has none)
    const base = clone(mgrRev);
    if (!base.review.renewals.length) {
      const pid = base.clubs[base.userClub].squad[0];
      base.players[pid].con = 0; base.review.renewals.push({ pid, fee: 10 });
    }
    if (decode(JSON.stringify(base)) === null) bad.push('manager review with a renewal rejected');
    const mr = (name, f) => { nMut++; const o = clone(base); f(o); if (decode(JSON.stringify(o)) !== null) bad.push(name); };
    mr('renewals missing', o => { delete o.review.renewals; });
    mr('renewal of a CPU player', o => { const c = (o.userClub + 1) % 8, pid = o.clubs[c].squad[0]; o.players[pid].con = 0; o.review.renewals.push({ pid, fee: 5 }); });
    mr('renewal twice', o => { o.review.renewals.push(clone(o.review.renewals[0])); });
    mr('renewal on a running contract', o => { o.players[o.review.renewals[0].pid].con = 1; });
    mr('renewal fee negative', o => { o.review.renewals[0].fee = -1; });
    mr('prospect in a squad', o => { o.academy.prospects = [o.clubs[o.userClub].squad[1]]; });
    mr('four prospects', o => { const ids = o.players.filter(p => p.club === -2).map(p => p.id); while (ids.length < 4) ids.push(ids[0]); o.academy.prospects = ids.slice(0, 4); });
  } else bad.push('no manager review sample');
  // a fixture report played 2 with simFrom is accepted
  if (withFx) { const o = clone(withFx); o.report.fixture.played = 2; o.report.fixture.simFrom = 37; if (decode(JSON.stringify(o)) === null) bad.push('played 2 rejected'); }
  nMut += withFx ? 4 : 0;
  check('save-reject', bad.length === 0, `${nMut} targeted corruptions rejected (incl. autoRotate, ledger, review money fields, fixture played/simFrom, ` +
    `save v2: injuries / bans / bookings / contracts / ledger fees and academy / academy level and prospects / renewals / pro exempt); played 2 accepted` +
    `${bad.length ? '; accepted: ' + bad.join(', ') : ''}`);
}

// ---- 7. targeted rules (review findings) ----------------------------------------------------------
const mgrCareer = (seed, club, diff = 1) => F.newCareer({ seed, mode: 'manager', difficulty: diff, club });
const proCareer = (seed, club, pos) => F.newCareer({ seed, mode: 'player', difficulty: 1, club, pro: { first: 'ADAM', name: 'TESTER', pos, look: 0 } });
const POSN = ['GK', 'DF', 'FW'];

// ---- played shoot-outs (phase 2.1) --------------------------------------------------------------
// A played cup tie is level: the user's shoot-out (opts.pens) decides it when valid; anything
// else, and an abandoned shoot-out, falls back to the simulated shootout().
function pensChecks() {
  const errs = [], notes = [];
  // A career at its first cup round (QF, round 4).
  const s0 = mgrCareer(31, 2);
  while (s0.round < 4) F.playRound(s0, null);
  const spec = F.matchSpec(s0);
  if (!spec || spec.kind === 'L') { check('pens', false, 'no cup fixture at round 4'); return; }
  // The played match, forced level in the last seconds (pens on or off), to full time.
  // stop: 'ft' (first full-time frame), 'pens' (mid shoot-out), 'over' (shoot-out finished)
  const played = (pens, stop, uneven) => {
    const m = createMatch({ ...F.matchOpts(spec, makeInputSlot()), pens });
    let g = 0;
    while (m.state !== ST.FULLTIME && g++ < 60 * 900) {
      if (m.state === ST.HALFTIME) m.skip = true;
      if (m.half === 2 && m.state === ST.PLAY && m.time < 0.6) {
        const hi = Math.max(m.score[0], m.score[1]);
        m.score[0] = hi; m.score[1] = hi + (uneven ? 1 : 0);
      }
      stepMatch(m);
    }
    if (stop === 'pens') { while (m.state !== ST.PENS && g++ < 60 * 900) stepMatch(m); for (let i = 0; i < 100; i++) stepMatch(m); }
    if (stop === 'over') while (m.state !== ST.FULLTIME || m.pensDue) { stepMatch(m); if (g++ > 60 * 2000) break; }
    return m;
  };
  const fix = (st) => st.report && st.report.fixture;
  const same = (a, b) => JSON.stringify([a.hg, a.ag, a.pens, a.goals, a.shots, a.saves, a.ratings]) === JSON.stringify([b.hg, b.ag, b.pens, b.goals, b.shots, b.saves, b.ratings]);
  // reference: pens off, level -> the simulated shoot-out
  const ref = clone(s0);
  F.playRound(ref, played(false, 'ft'));
  const rf = fix(ref);
  if (!rf || rf.hg !== rf.ag || !Array.isArray(rf.pens) || rf.played !== 1) errs.push('reference: level played tie without a simulated shoot-out');
  // a valid played shoot-out decides the tie
  for (const pp of [[4, 3], [2, 4]]) {
    const st = clone(s0);
    F.playRound(st, played(false, 'ft'), { pens: pp });
    const f = fix(st);
    if (!f || JSON.stringify(f.pens) !== JSON.stringify(pp)) { errs.push(`opts.pens ${pp}: fixture.pens ${f && f.pens}`); continue; }
    const r = st.results[4].find((x) => x.h === spec.home && x.a === spec.away);
    const w = pp[0] > pp[1] ? spec.home : spec.away;
    if (!r || tieWinner(r) !== w || !st.cup.sf.flat().includes(w) || st.cup.sf.flat().includes(w === spec.home ? spec.away : spec.home)) errs.push(`opts.pens ${pp}: tie winner not ${w}`);
    const back = decode(encode(st));
    if (!back || JSON.stringify(back) !== JSON.stringify(st)) errs.push(`opts.pens ${pp}: save round trip`);
    notes.push(`[${pp}] -> ${f.pens.join('-')}, winner ${w}`);
  }
  // the real thing: a shoot-out played to the end in the engine goes in as played
  {
    const m = played(true, 'over'), st = clone(s0);
    if (!m.pensDone) errs.push('engine shoot-out did not finish');
    F.playRound(st, m, { pens: [m.pensScore[0], m.pensScore[1]] });
    const f = fix(st);
    if (!f || JSON.stringify(f.pens) !== JSON.stringify([m.pensScore[0], m.pensScore[1]]) || f.shots.join() !== rf.shots.join() || f.saves.join() !== rf.saves.join()) errs.push('engine shoot-out: fixture pens / stats');
    else notes.push(`engine shoot-out ${f.pens.join('-')} committed, stats as at full time`);
  }
  // invalid opts.pens fall back to the simulated shoot-out
  for (const [name, pp] of [['equal', [3, 3]], ['non-integer', [4.5, 3]], ['out of range', [100, 3]], ['not a pair', [4]], ['string', '4-3']]) {
    const st = clone(s0);
    F.playRound(st, played(false, 'ft'), { pens: pp });
    const f = fix(st);
    if (!f || !same(f, rf)) errs.push(`invalid opts.pens (${name}) did not fall back`);
  }
  {
    // on an unequal score: no shoot-out at all
    const st = clone(s0);
    F.playRound(st, played(false, 'ft', true), { pens: [4, 3] });
    const f = fix(st);
    if (!f || f.hg === f.ag || f.pens !== null) errs.push('opts.pens on an unequal score was not ignored');
    // on a league round: ignored
    const lg = mgrCareer(31, 2);
    const ls = F.matchSpec(lg);
    const lm = createMatch(F.matchOpts(ls, makeInputSlot()));
    let g = 0;
    while (lm.state !== ST.FULLTIME && g++ < 60 * 900) { if (lm.state === ST.HALFTIME) lm.skip = true; if (lm.half === 2 && lm.time < 0.6) lm.score[1] = lm.score[0]; stepMatch(lm); }
    F.playRound(lg, lm, { pens: [4, 3] });
    const lf = fix(lg);
    if (!lf || lg.report.kind !== 'L' || lf.pens !== null) errs.push('opts.pens on a league round was not ignored');
  }
  // abandoning in PENS / at FULLTIME with the shoot-out due -> the simulated shoot-out
  for (const stop of ['ft', 'pens']) {
    const m = played(true, stop);
    const at = stop === 'ft' ? m.state === ST.FULLTIME && m.pensDue : m.state === ST.PENS;
    const st = clone(s0);
    F.playRound(st, m);
    const f = fix(st);
    if (!at || !f || !same(f, rf) || f.played !== 1 || m.state !== ST.FULLTIME || m.pensDue || m.pensDone) errs.push(`abandon at ${stop}: not the simulated shoot-out`);
    // and through F.abandon (SIM TO FULL TIME) directly
    const m2 = played(true, stop);
    F.abandon(m2, spec);
    if (m2.state !== ST.FULLTIME || m2.pensDue || m2.pensDone || m2.teams[0].ctrl !== null || m2.teams[1].ctrl !== null) errs.push(`F.abandon at ${stop}`);
  }
  notes.push(`invalid / league / unequal fall back; abandoned in PENS and at FULLTIME+pensDue -> simulated ${rf.pens.join('-')}`);
  check('pens', errs.length === 0, `played shoot-outs: ${notes.join('; ')}${errs.length ? ': ' + errs.slice(0, 6).join('; ') : ''}`);
}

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

// ---- Phase 4: injuries, bans, contracts, academy, save v2 -----------------------------------------
const isOutP = (s, pid) => pid !== s.proId && (s.players[pid].inj > 0 || s.players[pid].ban > 0);

// Quick-sim careers, round by round: injury rate against the kick-off fitness, durations,
// healing; bookings -> bans, served only in matches; nobody unavailable in a five.
function injuryBanChecks() {
  const errs = [];
  let pm = 0, inj = 0, tiredPm = 0, tiredInj = 0, freshPm = 0, freshInj = 0, expect = 0;
  const dur = [0, 0, 0, 0, 0];
  let banY = 0, banR = 0, served = 0, carried = 0, spec = 0, cpuFives = 0, healed = 0, seasons = 0;
  for (const [seed, mode] of [[71, 'manager'], [72, 'player'], [73, 'manager'], [74, 'manager']]) {
    const s = mode === 'manager' ? mgrCareer(seed, seed % 8) : proCareer(seed, 6, 2), P = s.players;
    while (s.phase !== 'done') {
      if (s.phase === 'review') {
        F.nextSeason(s, -1);
        seasons++;
        if (s.phase === 'season') {
          if (P.some(p => p.inj > 0 || p.book > 0)) errs.push('injuries or bookings left after nextSeason');
          else healed++;
        }
        continue;
      }
      F.closeWindow(s);
      // who kicks off: the user's spec, the CPU stored fives (lineupOf covers them anyway)
      const fx = F.fixturesOf(s, s.round), sp = F.matchSpec(s);
      const kick = new Map();
      for (const f of fx) for (const c of f) {
        const lu = sp && (c === (sp.human === 0 ? sp.home : sp.away)) ? sp.pids.slice(sp.human * 5, sp.human * 5 + 5) : s.clubs[c].lineup;
        const avail = s.clubs[c].squad.filter(pid => !isOutP(s, pid)).length;
        if (avail >= 5 && lu.some(pid => isOutP(s, pid))) errs.push(`s${s.season} r${s.round}: ${CLUBS[c].code} fields an unavailable player`);
        if (sp && c === s.userClub) spec++; else cpuFives++;
        for (const pid of lu) if (pid !== s.proId) kick.set(pid, P[pid].fit);
      }
      const before = P.map(p => ({ inj: p.inj, ban: p.ban, book: p.book, club: p.club }));
      const playedClubs = new Set(fx.flat());
      F.playRound(s, null);
      for (const p of P) {
        const b = before[p.id];
        if (!b) continue;                     // joined during the round (academy, backfill)
        const k = kick.get(p.id);
        if (k !== undefined) {
          pm++; expect += injuryChance(k);
          const fresh = p.inj > Math.max(0, b.inj - 1);
          if (k < 70) tiredPm++; else freshPm++;
          if (fresh) { inj++; dur[p.inj]++; if (k < 70) tiredInj++; else freshInj++; }
        } else if (p.inj > Math.max(0, b.inj - 1)) errs.push(`${p.id} injured without playing`);
        // bans: a new one from 3 bookings (book back to 0) or a red (2); else served in matches
        if (p.ban > Math.max(0, b.ban - (playedClubs.has(b.club) ? 1 : 0))) {
          if (k === undefined) errs.push(`${p.id} banned without playing`);
          if (p.ban === 1 && b.book === 2 && p.book === 0) banY++;
          else if (p.ban === 2) banR++;
          else errs.push(`odd ban ${b.ban}/${b.book} -> ${p.ban}/${p.book}`);
        } else if (b.ban > 0 && b.club >= 0) {
          if (playedClubs.has(b.club)) { if (p.ban !== b.ban - 1) errs.push('ban not served in a match'); else served++; }
          else if (p.ban !== b.ban) errs.push('ban served in a round the club did not play'); else carried++;
        }
        if (p.id === s.proId && (p.inj || p.ban || p.book)) errs.push('the pro was injured or booked');
      }
    }
  }
  const rate = inj / pm, want = expect / pm;
  if (!(Math.abs(rate - want) < 0.35 * want)) errs.push(`injury rate ${(100 * rate).toFixed(2)}% vs expected ${(100 * want).toFixed(2)}%`);
  if (!(tiredInj / tiredPm > freshInj / freshPm)) errs.push('tired players are not injured more often');
  if (!(dur[1] > dur[3] && dur[2] > dur[4] && dur[1] + dur[2] > dur[3] + dur[4])) errs.push(`durations ${dur.slice(1).join('/')}`);
  if (!(banY > 0 && banR > 0 && served > 0 && carried > 0)) errs.push(`bans: ${banY} from bookings, ${banR} reds, ${served} served, ${carried} carried`);
  check('injuries-bans', errs.length === 0,
    `${seasons} seasons: ${inj} injuries in ${pm} player-matches = ${(100 * rate).toFixed(2)}% (expected ${(100 * want).toFixed(2)}% from kick-off fitness; ` +
    `tired ${(100 * tiredInj / tiredPm).toFixed(1)}% v fresh ${(100 * freshInj / freshPm).toFixed(1)}%), 1-4 rounds ${dur.slice(1).join('/')}, all healed at ${healed} season starts; ` +
    `bans ${banY} from 3 bookings + ${banR} reds, ${served} rounds served in matches, ${carried} carried over a round off; no unavailable player in ${spec} user specs / ${cpuFives} CPU fives; the pro never` +
    `${errs.length ? ': ' + [...new Set(errs)].slice(0, 4).join('; ') : ''}`);
}

// The balance tools' test hook (tools/career_season_sim.mjs): withExtras replaces EXTRAS values
// only while fn runs and puts every one back, also when fn throws; unknown keys are refused;
// with the injury and booking rates at 0 a whole season has no injury and no ban.
function extrasHookChecks() {
  const errs = [], before = JSON.stringify(EXTRAS);
  let inside = -1, injuries = 0, bans = 0;
  const r = withExtras({ injBase: 0, bookPerTackle: 0, redPerMatch: 0 }, () => {
    inside = EXTRAS.injBase + EXTRAS.bookPerTackle + EXTRAS.redPerMatch;
    const s = mgrCareer(91, 2), P = s.players;
    while (s.phase === 'season') {
      const b = P.map(p => [p.inj, p.ban]);
      F.playRound(s, null);
      P.forEach((p, i) => { if (b[i] && p.inj > Math.max(0, b[i][0] - 1)) injuries++; if (b[i] && p.ban > b[i][1]) bans++; });
    }
    return 7;
  });
  if (r !== 7 || inside !== 0) errs.push(`inside ${inside}, returned ${r}`);
  if (JSON.stringify(EXTRAS) !== before) errs.push('not restored');
  if (injuries || bans) errs.push(`${injuries} injuries / ${bans} bans with the rates at 0`);
  let threw = false;
  try { withExtras({ injBase: 0.5 }, () => { throw new Error('boom'); }); } catch (e) { threw = e.message === 'boom'; }
  if (!threw || JSON.stringify(EXTRAS) !== before) errs.push('not restored after a throw');
  let refused = false;
  try { withExtras({ injBase: 0.5, nope: 1 }, () => 0); } catch (e) { refused = true; }
  if (!refused || JSON.stringify(EXTRAS) !== before) errs.push('unknown key accepted or EXTRAS changed');
  check('extras-hook', errs.length === 0, `withExtras: values replaced only while fn runs, restored after a return and a throw, unknown keys refused; ` +
    `a season at rates 0 has no injury or ban${errs.length ? ': ' + errs.join('; ') : ''}`);
}

// Fewer than five can play; the swap refusals; the per-match cover and its news.
function availabilityChecks() {
  const errs = [], notes = [];
  const s = mgrCareer(81, 4), P = s.players, uc = 4, c = s.clubs[uc];
  F.closeWindow(s);
  while (!F.matchSpec(s)) F.playRound(s, null);
  for (const p of P) { p.inj = 0; p.ban = 0; }
  // the swap refusals
  const bench = c.squad.filter(pid => c.lineup.indexOf(pid) < 0 && P[pid].pos !== 0);
  P[bench[0]].inj = 2;
  const r1 = F.swapLineup(s, c.lineup[3], bench[0]);
  P[bench[0]].inj = 0; P[bench[0]].ban = 1;
  const r2 = F.swapLineup(s, bench[0], c.lineup[4]);
  const lu0 = c.lineup.slice();
  if (r1.ok || r1.why !== 'INJURED' || r2.ok || r2.why !== 'SUSPENDED' || c.lineup.join() !== lu0.join()) errs.push(`swap refusals ${r1.why}/${r2.why}`);
  P[bench[0]].ban = 0;
  const st = F.swapLineup(s, c.lineup[1], c.lineup[2]);         // two starters may still trade places
  if (!st.ok) errs.push('two starters could not swap');
  // the cover: a starter injured, auto-rotate on and off; news in the report
  for (const rot of [1, 0]) {
    const a = clone(s);
    F.setAutoRotate(a, rot);
    const A = a.players, ac = a.clubs[uc], starter = ac.lineup[3];
    for (const q of A) q.fit = 100;
    A[starter].inj = 2;
    const sp = F.matchSpec(a), mine = sp.pids.slice(sp.human * 5, sp.human * 5 + 5);
    if (mine.indexOf(starter) >= 0 || ac.lineup.indexOf(starter) !== 3) errs.push(`cover (rotate ${rot}): ${mine.join(',')}`);
    const rep = F.playRound(a, null);
    if (!rep.news.some(n => n.includes('INJURED - ') && n.endsWith('PLAYS'))) errs.push(`no cover news (rotate ${rot})`);
    if (rep.fixture.pids.indexOf(starter) >= 0) errs.push('covered starter played');
    if (rot === 1) notes.push(rep.news.find(n => n.endsWith('PLAYS')));
  }
  // fewer than five available: the ones back soonest come in, keeper handling as repair
  {
    const a = clone(s), A = a.players, ac = a.clubs[uc];
    const outs = ac.squad.filter(pid => A[pid].pos !== 0);
    outs.forEach((pid, i) => { A[pid].inj = 1 + (i % 4); });
    const avail = ac.squad.filter(pid => !isOutP(a, pid));
    F.pickBest(a);
    const lu = ac.lineup, need = 5 - avail.length;
    const back = outs.slice().sort((x, y) => (A[x].inj - A[y].inj) || (x - y)).slice(0, need);
    const set = new Set(lu);
    if (lu.length !== 5 || set.size !== 5 || !avail.every(pid => set.has(pid)) || !back.every(pid => set.has(pid))) errs.push(`short squad pick ${lu.join(',')} (avail ${avail.join(',')}, back ${back.join(',')})`);
    if (A[lu[0]].pos !== 0) errs.push('short squad: no keeper in goal');
    const sp = F.matchSpec(a);
    if (!sp || new Set(sp.pids).size !== 10) errs.push('short squad spec');
    notes.push(`${avail.length} available + ${need} back (${back.map(pid => 'INJ ' + A[pid].inj).join(', ')})`);
    const rep = F.playRound(a, null);
    if (!rep) errs.push('short squad round');
    // a CPU club the same
    const b = clone(s), B = b.players, cc = (uc + 1) % 8, bc = b.clubs[cc];
    bc.squad.forEach((pid, i) => { if (i < bc.squad.length - 3) B[pid].ban = 1 + (i % 2); });
    F.playRound(b, null);
    if (new Set(bc.lineup).size !== 5 || bc.lineup.some(pid => bc.squad.indexOf(pid) < 0)) errs.push('CPU short squad line-up');
  }
  check('availability', errs.length === 0, `swap refused with INJURED / SUSPENDED (two starters may trade places); an unavailable starter is covered for the match ` +
    `(auto-rotate on and off) with news '${notes[0]}'; fewer than five available: ${notes[1]}, keeper in goal` +
    `${errs.length ? ': ' + errs.slice(0, 4).join('; ') : ''}`);
}

// Contracts: a season off each, CPU clubs renew, the user's renew (fee) or release (refusals).
function contractChecks() {
  const errs = [], notes = [];
  // world contracts 1..4 from the seed hash; bought players 2..4
  const w = mgrCareer(91, 2), WP = w.players;
  if (!WP.every(p => p.con >= 1 && p.con <= 4 && p.inj === 0 && p.ban === 0 && p.book === 0)) errs.push('world contracts');
  // (players the CPU clubs signed in the opening window have a new 2-4 contract)
  const stay = p => (p.id < 64 && p.club === p.id >> 3) || (p.id >= 64 && p.id < 76 && p.club === -1);
  if (WP.some(p => stay(p) && p.con !== initialCon(w.seed, p.id)) || WP.filter(stay).length < 60) errs.push('world contract not initialCon');
  const fa = w.freeAgents.find(pid => F.checkBuy(w, pid).ok);
  if (fa !== undefined) { F.buyPlayer(w, fa); if (!(WP[fa].con >= 2 && WP[fa].con <= 4)) errs.push('bought con'); }
  // season end
  let s = null;
  for (let seed = 92; seed < 140 && !s; seed++) {
    const t = mgrCareer(seed, seed % 8);
    for (const pid of t.clubs[t.userClub].squad.slice(0, 3)) t.players[pid].con = 1;      // three expire
    const pre = t.players.map(p => ({ con: p.con, club: p.club }));
    while (t.phase === 'season') F.playRound(t, null);
    if (t.review.renewals.length < 3) continue;
    for (const p of t.players) {
      const b = pre[p.id];
      if (!b || b.club < 0 || p.club !== b.club) continue;
      const cpu = b.club !== t.userClub;
      if (b.con > 1 && p.con !== b.con - 1) errs.push(`con ${b.con} -> ${p.con}`);
      if (b.con === 1 && cpu && !(p.con >= 2 && p.con <= 3)) errs.push(`CPU renewal ${p.con}`);
      if (b.con === 1 && !cpu && (p.con !== 0 || !t.review.renewals.some(x => x.pid === p.id))) errs.push('user renewal not pending');
    }
    s = t;
  }
  if (!s) { check('contracts', false, 'no career with three renewals'); return; }
  const P = s.players, uc = s.userClub, club = s.clubs[uc];
  const [x0, x1, x2] = s.review.renewals.map(x => clone(x));
  if (x0.fee !== Math.max(1, Math.round(0.15 * P[x0.pid].val))) errs.push('fee is not 15% of value');
  // not enough money
  const keep = club.budget;
  club.budget = x0.fee - 1;
  const poor = F.renewContract(s, x0.pid);
  club.budget = keep;
  // renew
  const L0 = s.ledger.fees, b0 = club.budget;
  const rn = F.renewContract(s, x0.pid);
  if (poor.ok || poor.why !== 'NOT ENOUGH MONEY' || !rn.ok || club.budget !== b0 - x0.fee || s.ledger.fees !== L0 + x0.fee || !(P[x0.pid].con >= 2 && P[x0.pid].con <= 3)) errs.push('renew');
  if (F.renewContract(s, x0.pid).ok) errs.push('renewed twice');
  // undecided renewals at the next season: each leaves while the squad can lose him, else stays
  const pre2 = clone(s), n8 = pre2.clubs[uc].squad.length;
  // release, then a release below the minimum squad is refused
  const rl = F.releaseContract(s, x1.pid);
  if (!rl.ok || P[x1.pid].club !== -1 || s.freeAgents.indexOf(x1.pid) < 0) errs.push('release');
  const a = clone(s), A = a.players, ac = a.clubs[uc];
  while (ac.squad.length > 7) { const pid = ac.squad.find(q => q !== x2.pid && A[q].pos !== 0 && F.canMove(a, q, -1, 0)); if (pid === undefined) break; F.movePlayer(a, pid, -1, 0); }
  const refused = F.releaseContract(a, x2.pid);
  if (ac.squad.length !== 7 || refused.ok || !/KEEP 7|KEEPER|OUTFIELDERS/.test(refused.why)) errs.push(`short release ${refused.why}`);
  F.nextSeason(pre2, -1);
  const fate = [x1, x2].map(x => pre2.players[x.pid].club === -1 ? 'LEFT' : pre2.players[x.pid].club === uc && pre2.players[x.pid].con === 1 ? 'STAYED' : '?');
  const left = fate.filter(f => f === 'LEFT').length;
  if (fate.indexOf('?') >= 0 || pre2.clubs[uc].squad.length < 7 || (n8 >= 9 ? left !== 2 : left !== n8 - 7)) errs.push(`undecided ${fate.join('/')} from ${n8}`);
  if (left && !pre2.news.some(n => n.endsWith('LEAVES - CONTRACT ENDED'))) errs.push('no LEAVES news');
  if (left < 2 && !pre2.news.some(n => n.endsWith('STAYS ONE MORE SEASON'))) errs.push('no STAYS news');
  notes.push(`undecided from a squad of ${n8}: ${fate.join(' / ')}`);
  notes.push(`fee ${x0.fee} (15% of ${P[x0.pid].val}), renewed for ${P[x0.pid].con}, refused '${poor.why}' / '${refused.why}'`);
  // money: the review reconciles with the fees
  const rv = s.review, bud = club.budget;
  if (rv.budgetStart + rv.gate + rv.budgetDelta + rv.transfersIn - rv.transfersOut - s.ledger.fees - s.ledger.academy !== bud) errs.push('review money with fees');
  // pro careers: every contract renews by itself, no renewals page
  const q = proCareer(93, 6, 2);
  while (q.phase === 'season') F.playRound(q, null);
  if (q.review.renewals.length || q.players.some(p => p.club >= 0 && p.con < 1)) errs.push('pro career renewals');
  check('contracts', errs.length === 0, `world 1-4 (seeded), bought 2-4; a season off each; CPU clubs renew 2-3; ${notes.join('; ')}; ` +
    `undecided ones leave at the next season (stay one season at the minimum squad); pro careers renew all` +
    `${errs.length ? ': ' + errs.slice(0, 5).join('; ') : ''}`);
}

// The academy: three prospects a summer with potential by level, promote one, upgrades.
function academyChecks() {
  const errs = [], rows = [];
  const base = mgrCareer(101, 5);
  while (base.round < 16) F.playRound(base, null);
  for (let lv = 1; lv <= 3; lv++) {
    let lo = 99, hi = 0, stars = new Set(), n = 0;
    for (let k = 0; k < 12; k++) {
      const s = clone(base);
      s.academy.level = lv; s.rng = (s.rng + k * 7919) | 0;
      F.playRound(s, null);
      const pr = s.academy.prospects;
      if (pr.length !== 3) errs.push(`level ${lv}: ${pr.length} prospects`);
      for (const pid of pr) {
        const p = s.players[pid];
        if (p.club !== -2 || p.age < 16 || p.age > 17 || p.con !== 3) errs.push('prospect shape');
        if (p.pot < ACADEMY_POT[lv][0] || p.pot > ACADEMY_POT[lv][1]) errs.push(`level ${lv} pot ${p.pot}`);
        lo = Math.min(lo, p.pot); hi = Math.max(hi, p.pot); stars.add(potStars(p.pot)); n++;
      }
    }
    rows.push(`L${lv} pot ${lo}-${hi} stars ${[...stars].sort().join('')}`);
  }
  // promote one: he joins on 3 seasons, the others are gone at the next season
  const s = clone(base);
  F.playRound(s, null);
  const pr = s.academy.prospects.slice(), uc = s.userClub, c = s.clubs[uc];
  const full = clone(s);
  while (full.clubs[uc].squad.length < 10) { const pid = full.freeAgents[0]; full.players[pid].club = uc; full.freeAgents.shift(); full.clubs[uc].squad.push(pid); full.clubs[uc].squad.sort((a, b) => a - b); full.players[pid].con = 2; }
  const rf = F.promoteProspect(full, 0);
  const n0 = c.squad.length;
  const rp = F.promoteProspect(s, 1);
  if (rf.ok || rf.why !== 'YOUR SQUAD IS FULL (10)') errs.push(`full squad promote ${rf.why}`);
  if (!rp.ok || c.squad.length !== n0 + 1 || s.players[pr[1]].club !== uc || s.players[pr[1]].con !== 3 || s.academy.prospects.length) errs.push('promote');
  if (F.promoteProspect(s, 0).ok) errs.push('promoted twice');
  if (decode(encode(s)) === null) errs.push('promoted state does not save');
  F.nextSeason(s, -1);
  if (s.players[pr[0]].club !== -2 || s.academy.prospects.length) errs.push('unchosen prospects not gone');
  // upgrades: 150K to level 2, 300K to level 3, then refused; not enough money refused
  const u = clone(s), uclub = u.clubs[uc];
  uclub.budget = 1000; u.ledger.start += 1000 - s.clubs[uc].budget;
  const a1 = F.upgradeAcademy(u), a2 = F.upgradeAcademy(u), a3 = F.upgradeAcademy(u);
  const poor = clone(s); poor.clubs[uc].budget = 149;
  const a0 = F.upgradeAcademy(poor);
  if (!a1.ok || a1.price !== academyCost(1) || !a2.ok || a2.price !== academyCost(2) || a3.ok || u.academy.level !== 3 ||
      u.ledger.academy !== academyCost(1) + academyCost(2) || uclub.budget !== 1000 - academyCost(1) - academyCost(2) || a0.ok || a0.why !== 'NOT ENOUGH MONEY') {
    errs.push(`upgrades ${a1.price}/${a2.price}/${a3.why}/${a0.why}`);
  }
  const L = u.ledger;
  if (L.start + L.gate + L.tin - L.tout - L.fees - L.academy !== uclub.budget) errs.push('ledger with academy');
  const pq = proCareer(102, 6, 1);
  if (F.upgradeAcademy(pq).ok) errs.push('academy in a pro career');
  check('academy', errs.length === 0, `3 prospects aged 16-17 each summer: ${rows.join(', ')}; promote one (3 seasons; refused with a full squad), the rest gone; ` +
    `upgrades $${academyCost(1)}K / $${academyCost(2)}K in ledger.academy, refused at level 3, short of money and in a pro career` +
    `${errs.length ? ': ' + errs.slice(0, 5).join('; ') : ''}`);
}

// A stored v1 save (the format before Phase 4) loads, upgrades to v2 and plays on.
function toV1(state) {
  const o = clone(state);
  o.v = 1;
  for (const p of o.players) { delete p.inj; delete p.ban; delete p.book; delete p.con; }
  delete o.ledger.fees; delete o.ledger.academy;
  delete o.academy; delete o.story;
  if (o.review) delete o.review.renewals;
  return o;
}
function v1Checks() {
  const errs = [], rows = [];
  const cases = [];
  const m = mgrCareer(111, 3);
  for (let i = 0; i < 6; i++) F.playRound(m, null);
  cases.push(['manager mid-season', m]);
  const p = proCareer(112, 7, 2);
  while (p.phase === 'season') F.playRound(p, null);
  cases.push(['pro review', p]);
  const d = mgrCareer(113, 1);
  for (let g = 0; g < 200 && d.phase !== 'done'; g++) { if (d.phase === 'season') F.playRound(d, null); else F.nextSeason(d, -1); }
  cases.push(['manager done', d]);
  for (const [lab, st] of cases) {
    // a v1 save has no injuries, bookings, fees or academy yet
    const src = clone(st);
    for (const q of src.players) { q.inj = 0; q.ban = 0; q.book = 0; }
    src.ledger.fees = 0; src.ledger.academy = 0;
    const v1 = toV1(src), text = JSON.stringify(v1);
    const storage = { m: new Map([[SAVE_KEY, text]]), getItem(k) { return this.m.has(k) ? this.m.get(k) : null; }, setItem(k, v) { this.m.set(k, v); } };
    const got = load(storage);
    if (!got) { errs.push(`${lab}: v1 save did not load`); continue; }
    if (got.v !== 2 || got.rng !== v1.rng || got.seed !== v1.seed) errs.push(`${lab}: v ${got.v}, rng moved`);
    if (!got.players.every(q => q.inj === 0 && q.ban === 0 && q.book === 0 && q.con === initialCon(got.seed, q.id))) errs.push(`${lab}: defaults`);
    if (JSON.stringify(got.academy) !== '{"level":1,"prospects":[]}' || got.ledger.fees !== 0 || got.ledger.academy !== 0) errs.push(`${lab}: academy / ledger defaults`);
    if (got.review && JSON.stringify(got.review.renewals) !== '[]') errs.push(`${lab}: renewals default`);
    const again = decode(encode(got));
    if (!again || encode(again) !== encode(got) || JSON.parse(encode(got)).v !== 2) errs.push(`${lab}: re-encode as v2`);
    // the upgraded career plays on
    try {
      if (got.phase === 'season') F.playRound(got, null);
      else if (got.phase === 'review') F.nextSeason(got, -1);
      if (decode(encode(got)) === null) errs.push(`${lab}: invalid after playing on`);
    } catch (e) { errs.push(`${lab}: ${e.message}`); }
    // a v1 save that already has a v2 field, or a broken v1 player, is refused
    const mixed = clone(v1); mixed.players[0].con = 2;
    const broken = clone(v1); delete broken.players[0].fit;
    const noLedger = clone(v1); delete noLedger.ledger;
    if (decode(JSON.stringify(mixed)) !== null || decode(JSON.stringify(broken)) !== null || decode(JSON.stringify(noLedger)) !== null) errs.push(`${lab}: bad v1 accepted`);
    rows.push(lab);
  }
  check('save-v1-upgrade', errs.length === 0, `v1 saves (${rows.join(', ')}) load from storage, get inj/ban/book 0, con = initialCon(seed, id), ledger fees/academy 0, ` +
    `academy level 1, no renewals; rng untouched; re-encode as v2 and play on; mixed or broken v1 saves -> null` +
    `${errs.length ? ': ' + errs.slice(0, 4).join('; ') : ''}`);
}

// ---- 6.6b substitutions -----------------------------------------------------------------------------
// A played match with subs (both sides): each player's stats, apps and goals his own; fitness lost
// by the share of the match played (a sub less than a starter, an unused bench player nothing);
// the report's subs; the save round trip (and a report from before subs loads, with none); bad
// subs refused by the decoder; lock mode (the pro) refused, his manager subs the side, never him;
// a page closed mid-match (abandon: the same live match run out) keeps the subs made and the ones
// queued; recoverLive (no live match left) simulates the original line-ups and says so.
function subsChecks() {
  const errs = [], notes = [];
  const P0 = (st) => st.players;
  const rec = (x) => Math.min(100, x + Math.ceil(FITNESS.RECOVER * (100 - x)));
  // -- a manager's match: two subs of his, the CPU's late ones
  {
    const st = F.newCareer({ seed: 71, mode: 'manager', difficulty: 1, club: 2 });
    F.closeWindow(st);
    while (!F.matchSpec(st)) F.playRound(st, null);
    for (const pid of st.clubs[0].squad.concat(...st.clubs.map(c => c.squad))) if (pid !== st.proId) P0(st)[pid].fit = 64;
    const sp = F.matchSpec(st), h = sp.human, pad = makePad(4242);
    const m = createMatch(careerOpts(sp, pad.slot));
    let q = 0, gn = 0;
    const by = [];                                   // who scored each goal (the person in the slot)
    while (m.state !== ST.FULLTIME) {
      if (m.state === ST.HALFTIME) m.skip = true;
      if (m.tick === 600) { if (queueOne(m, h) >= 0) q++; if (queueOne(m, h) >= 0) q++; }
      drive(pad); stepMatch(m);
      while (gn < m.glog.n) { const s = m.glog.scorer[gn]; by.push(s >= 0 ? m.bench.occ[s] : -1); gn++; }
    }
    const bs = benchStats(m), P = P0(st);
    const pidOf = (pi) => (pi < 10 ? sp.pids[pi] : (sp.benchPids[pi - 10 < 3 ? 0 : 1][(pi - 10) % 3]));
    const pre = new Map(), apps = new Map(), goals = new Map();
    for (let pi = 0; pi < NPERS; pi++) {
      const pid = pi < 10 || (pi - 10) % 3 < sp.benchPids[pi - 10 < 3 ? 0 : 1].length ? pidOf(pi) : -1;
      if (pid >= 0) { pre.set(pi, P[pid].fit); apps.set(pi, P[pid].s.apps); goals.set(pi, P[pid].s.goals); }
    }
    const rep = F.playRound(st, m);
    const f = rep.fixture;
    let subsIn = 0, fitOk = 0, fitN = 0;
    for (const [pi, f0] of pre) {
      const pid = pidOf(pi), p = st.players[pid], on = bs.slot[pi] >= 0;
      const loss = on ? Math.round((bs.slot[pi] % 5 === 0 ? FITNESS.LOSS_GK : FITNESS.LOSS) * bs.share[pi]) : 0;
      fitN++; if (p.fit === rec(Math.max(0, f0 - loss))) fitOk++;
      else errs.push(`fitness ${pi}: ${f0} -> ${p.fit}, want ${rec(Math.max(0, f0 - loss))} (share ${bs.share[pi].toFixed(2)})`);
      if (p.s.apps - apps.get(pi) !== (on ? 1 : 0)) errs.push(`apps ${pi}`);
      let g = 0;
      for (let k = 0; k < m.glog.n; k++) if (!m.glog.og[k] && bs.scorer[k] === pi) g++;
      if (p.s.goals - goals.get(pi) !== g) errs.push(`goals ${pi}: +${p.s.goals - goals.get(pi)}, log ${g}`);
      if (pi >= 10 && on) {
        subsIn++;
        const x = f.subs.find(z => z.pid === pid);
        if (bs.team[pi] === h && (!x || x.gi !== bs.slot[pi] || x.min !== Math.max(1, bs.on[pi]))) errs.push(`report sub ${pi}`);
      }
    }
    const mineIn = f.subs.length, wantIn = m.bench.made[h] + m.bench.made[1 - h];
    if (q !== 2 || m.bench.made[h] < 2 || m.bench.made[1 - h] < 1 || mineIn !== wantIn) errs.push(`subs: queued ${q}, made ${m.bench.made.join('/')}, report ${mineIn}`);
    for (let k = 0; k < f.goals.length; k++) if (f.goals[k].pid !== (by[k] >= 0 && !m.glog.og[k] ? pidOf(by[k]) : f.goals[k].pid)) errs.push(`goal ${k} pid`);
    const fullLoss = st.players[sp.pids[h * 5 + 2]];
    notes.push(`manager match ${m.score.join('-')}: ${m.bench.made[h]} subs of his + ${m.bench.made[1 - h]} by the CPU, fitness by minutes ${fitOk}/${fitN}, ${subsIn} subs' apps / goals their own`);
    // save round trip with subs; a report from before subs; bad subs refused
    const d = decode(encode(st));
    if (!d || encode(d) !== encode(st) || !d.report.fixture.subs.length) errs.push('round trip with subs');
    const old = JSON.parse(encode(st)); delete old.report.fixture.subs;
    const od = decode(JSON.stringify(old));
    if (!od || !Array.isArray(od.report.fixture.subs) || od.report.fixture.subs.length !== 0) errs.push('old report without subs');
    const bad = [
      (r) => { r.fixture.subs[0].pid = r.fixture.pids[0]; },            // a starter
      (r) => { r.fixture.subs.push(Object.assign({}, r.fixture.subs[0])); },   // twice
      (r) => { r.fixture.subs[0].min = 0; },
      (r) => { r.fixture.subs[0].gi = 10; },
      (r) => { r.fixture.subs[0].rat = 101; },
      (r) => { r.fixture.subs[0].extra = 1; },
      (r) => { r.fixture.subs = {}; },
    ];
    let refused = 0;
    for (const b of bad) { const x = JSON.parse(encode(st)); b(x.report); if (decode(JSON.stringify(x)) === null) refused++; }
    if (refused !== bad.length) errs.push(`bad subs refused ${refused}/${bad.length}`);
    notes.push(`save round trip with ${f.subs.length} subs, an old report loads with none, ${refused}/${bad.length} bad subs refused`);
    void fullLoss;
  }
  // -- lock mode: refused; the manager subs the pro's side, never the pro
  {
    let mgr = 0, pro = 0, refused = 0, n = 0;
    for (const seed of [81, 82, 83, 84]) {
      const st = F.newCareer({ seed, mode: 'player', difficulty: 1, club: 5, pro: { first: 'ELI', name: 'NASH', pos: 2, look: 1 } });
      F.closeWindow(st);
      while (!F.matchSpec(st)) F.playRound(st, null);
      const sp = F.matchSpec(st), h = sp.human, l = sp.lock[h], pad = makePad(seed);
      const m = createMatch(careerOpts(sp, pad.slot));
      if (subWhy(m, h, h * 5 + (l === 1 ? 2 : 1), benchPerson(h, 1)) === SUB_WHY.LOCK && queueSub(m, h, h * 5 + 4, benchPerson(h, 2)) === SUB_WHY.LOCK && m.bench.qn[h] === 0 && m.bench.cpu[h] === 1) refused++;
      while (m.state !== ST.FULLTIME) { if (m.state === ST.HALFTIME) m.skip = true; drive(pad); stepMatch(m); }
      n++;
      mgr += m.bench.made[h];
      for (let L = 0; L < m.bench.ln; L++) if (m.bench.lt[L] === h && m.bench.lgi[L] === h * 5 + l) pro++;
      F.playRound(st, m);
      if (st.players[st.proId].fit !== 100) errs.push('pro fitness');
    }
    if (refused !== n || pro !== 0 || mgr < 1) errs.push(`lock: refused ${refused}/${n}, manager subs ${mgr}, the pro subbed ${pro}`);
    notes.push(`lock mode: refused ${refused}/${n}, the manager made ${mgr} subs, the pro never off (${pro})`);
  }
  // -- a page closed mid-match: abandon() runs out the same match (subs made and queued survive);
  //    recoverLive (no live match) simulates the original line-ups and says so
  {
    // (seed 91 until the team AI of priority items 2/4/7/8: its second half then had no restart
    // for the queued pick)
    const st = F.newCareer({ seed: 92, mode: 'manager', difficulty: 2, club: 4 });
    F.closeWindow(st);
    while (!F.matchSpec(st)) F.playRound(st, null);
    const copy = clone(st);
    const sp = F.matchSpec(st), h = sp.human, pad = makePad(17);
    const m = createMatch(careerOpts(sp, pad.slot));
    let made = 0;
    while (m.state !== ST.FULLTIME && !(m.half === 2 && m.bench.made[h] >= 1)) {
      if (m.state === ST.HALFTIME) m.skip = true;
      if (m.tick === 600) queueOne(m, h);
      drive(pad); stepMatch(m);
    }
    made = m.bench.made[h];
    const second = queueOne(m, h);                     // picked just before the page closed
    const occ = Array.from(m.bench.occ);
    F.abandon(m, sp);
    const kept = occ.every((pi, gi) => pi < 10 || gi === second || (gi / 5 | 0) !== h || m.bench.occ[gi] === pi);   // the human side's subs stay on (his own last pick aside)
    const rep = F.playRound(st, m, { simFrom: 60 });
    const nSubs = rep.fixture.subs.length;
    if (made < 1 || !kept || m.bench.made[h] < made + (second >= 0 ? 1 : 0) || nSubs !== m.bench.made[0] + m.bench.made[1]) errs.push(`abandon: made ${made}, kept ${kept}, after ${m.bench.made[h]}, report ${nSubs}`);
    copy.live = 1;
    F.recoverLive(copy);
    if (copy.report.fixture.subs.length !== 0 || copy.report.news.indexOf('MATCH ABANDONED - RESULT SIMULATED') < 0) errs.push('recoverLive');
    notes.push(`page closed after ${made} sub(s) and one more picked: abandon kept them and made the pick (${m.bench.made[h]} for the human side, ${nSubs} in the report); ` +
      `recoverLive with no live match: the original line-ups simulated, no subs, MATCH ABANDONED - RESULT SIMULATED`);
  }
  check('subs', errs.length === 0, `substitutions: ${notes.join('; ')}${errs.length ? ': ' + errs.slice(0, 6).join('; ') : ''}`);
}

// ---- main ---------------------------------------------------------------------------------------
const ONLY_EXTRAS = process.argv.includes('--extras');
if (process.argv.includes('--control')) {
  controlChecks();
  console.log(`${failed ? 'FAILED' : 'OK'}: ${passed} passed, ${failed} failed`);
  process.exit(failed ? 1 : 0);
}
if (ONLY_EXTRAS) {
  injuryBanChecks(); extrasHookChecks(); availabilityChecks(); contractChecks(); academyChecks(); v1Checks(); subsChecks();
  console.log(`${failed ? 'FAILED' : 'OK'}: ${passed} passed, ${failed} failed`);
  process.exit(failed ? 1 : 0);
}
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
    const ok = st.errs.length === 0 && st.played >= 20 && st.abandoned.length === 3 && st.live === 1 && st.home > 0 && st.away > 0 &&
      (mode === 'manager' ? st.whole === 0 : st.whole >= 5 && st.whole <= st.played - 5);
    check(`career ${lab}`, ok, `${st.rounds} rounds, ${st.played} played (${st.home} home / ${st.away} away), abandoned ${st.abandoned.join('/')}, ` +
      (mode === 'manager' ? `buys ${st.buys} sells ${st.sells} bids ${st.bidsAccepted} swaps ${st.swaps} tactics ${st.tactics} ` +
        `renewed ${st.renewed} released ${st.released} promoted ${st.promoted} academy upgrades ${st.upgrades}` : `points spent ${st.points}, ${st.whole} played with the whole team`) +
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
pensChecks();
injuryBanChecks();
extrasHookChecks();
availabilityChecks();
contractChecks();
academyChecks();
v1Checks();
subsChecks();

// ---- the pro's pre-match control choice (docs/specs/career-control.md) ---------------------------
// state.pro.team 0 only his own player (lock mode), 1 the whole team: the spec, the engine wiring,
// subs (the human's, never the pro himself), XP, quick sims, abandoning, recovery and the save.
function controlChecks() {
  const errs = [], notes = [];
  const fresh = (seed, pos) => {
    const st = F.newCareer({ seed, mode: 'player', difficulty: 1, club: 5, pro: { first: 'ELI', name: 'NASH', pos, look: 1 } });
    F.closeWindow(st);
    while (!F.matchSpec(st)) F.playRound(st, null);
    return st;
  };
  const same = (a, b) => JSON.stringify(a) === JSON.stringify(b);
  // -- the writer
  {
    const st = fresh(301, 2);
    if (st.pro.team !== 0 || F.teamControl(st)) errs.push('a new pro does not start on his own player');
    for (const bad of [2, -1, '1', null, undefined, 0.5, true]) {
      const before = JSON.stringify(st), r = F.setControl(st, bad);
      if (r.ok || JSON.stringify(st) !== before) errs.push(`setControl accepted ${String(bad)}`);
    }
    st.live = 1;
    if (F.setControl(st, 1).ok || st.pro.team !== 0) errs.push('setControl accepted during a live match');
    st.live = 0;
    if (!F.setControl(st, 1).ok || st.pro.team !== 1 || !F.teamControl(st)) errs.push('setControl(1) refused');
    if (!F.setControl(st, 0).ok || st.pro.team !== 0) errs.push('setControl(0) refused');
    const mg = mgrCareer(302, 2), before = JSON.stringify(mg);
    if (F.setControl(mg, 1).ok || JSON.stringify(mg) !== before || F.teamControl(mg)) errs.push('setControl accepted for a manager');
  }
  // -- the spec: same fixture, same players, kits and bench; only who the human plays differs
  let specs = 0;
  for (const [seed, pos] of [[303, 2], [304, 1]]) {
    const st = fresh(seed, pos);
    const lockSp = F.matchSpec(st);
    F.setControl(st, 1);
    const sp = F.matchSpec(st), h = sp.human, slot = pos === 2 ? 3 : 2;
    const e = specErrors(st, sp);
    if (e) errs.push(`team spec: ${e}`);
    if (lockSp.lock[h] !== slot || lockSp.proSlot !== slot || !same(lockSp.keep, [-1, -1])) errs.push('lock spec: lock / proSlot / keep');
    if (!same(sp.lock, [-1, -1]) || sp.proSlot !== slot || sp.keep[h] !== slot || sp.keep[1 - h] !== -1) errs.push('team spec: lock / proSlot / keep');
    if (sp.pids[h * 5 + slot] !== st.proId) errs.push('team spec: proSlot is not the pro');
    for (const k of ['seed', 'pids', 'names', 'kits', 'players', 'aiProfiles', 'bench', 'benchPids', 'benchKits', 'tactics', 'aiTacSets', 'info']) {
      if (!same(sp[k], lockSp[k])) errs.push(`team spec: ${k} differs from the lock spec`);
    }
    if (!same(sp.profiles[h], humanProfile(sp.aiProfiles[h]))) errs.push('team spec: the human side is not humanProfile');
    if (!same(lockSp.profiles[h], sp.aiProfiles[h])) errs.push('lock spec: the human side is not the plain profile');
    if (!same(sp.profiles[1 - h], difficultyProfile(sp.aiProfiles[1 - h], st.difficulty)) || !same(sp.profiles[1 - h], lockSp.profiles[1 - h])) errs.push('team spec: the CPU side');
    for (let k = 0; k < 3; k++) if (!same(sp.tacSets[h][k], humanProfile(sp.aiTacSets[h][k]))) errs.push(`team spec: tactic ${k} of the human side is not humanProfile`);
    // quick sims never read the choice
    if (!same(F.simulate(sp), F.simulate(lockSp))) errs.push('a quick sim differs with the choice');
    const a = clone(st), b = clone(st);
    b.pro.team = 0;
    F.playRound(a, null); F.playRound(b, null);
    b.pro.team = 1;
    if (!same(a, b)) errs.push('a quick-simmed round differs with the choice');
    specs++;
  }
  // -- the engine: the human plays the whole side and makes the subs, but never takes the pro off
  let played = 0, subs = 0, kept = 0, xpOk = 0;
  for (const seed of [305, 306, 307]) {
    const st = fresh(seed, 2);
    F.setControl(st, 1);
    const sp = F.matchSpec(st), h = sp.human, l = sp.proSlot, pad = makePad(seed);
    const m = createMatch(careerOpts(sp, pad.slot));
    const tm = m.teams[h];
    if (tm.ctrl !== pad.slot || tm.lock !== -1 || m.teams[1 - h].ctrl !== null || m.teams[1 - h].lock !== -1) errs.push('team match: wiring');
    if (m.bench.cpu[h] !== 0 || m.bench.cpu[1 - h] !== 1 || m.bench.keep[h] !== l || m.bench.keep[1 - h] !== -1) errs.push('team match: bench cpu / keep');
    if (m.tactics.cpu[h] !== 0 || m.tactics.cpu[1 - h] !== 1) errs.push('team match: tactics side');
    // his own slot is refused for every bench player (LOCK for an outfielder; a keeper is refused
    // as a keeper first); a mate's is not
    let own = 0, locked = 0;
    for (let j = 0; j < m.bench.n[h]; j++) {
      const w = subWhy(m, h, h * 5 + l, benchPerson(h, j)), q = queueSub(m, h, h * 5 + l, benchPerson(h, j));
      if (w !== SUB_WHY.OK && q === w) own++;
      if (w === SUB_WHY.LOCK) locked++;
    }
    if (own !== m.bench.n[h] || locked < 1 || m.bench.qn[h] !== 0) errs.push(`team match: the pro could be subbed (${own}/${m.bench.n[h]} refused, ${locked} as his own)`);
    else kept++;
    const mate = l === 3 ? 4 : 3;
    let q = -1;
    for (let j = 0; j < m.bench.n[h] && q < 0; j++) if (queueSub(m, h, h * 5 + mate, benchPerson(h, j)) === SUB_WHY.OK) q = j;
    let switched = false;
    while (m.state !== ST.FULLTIME) {
      if (m.state === ST.HALFTIME) m.skip = true;
      drive(pad); stepMatch(m);
      if (tm.selected !== l) switched = true;
    }
    if (!switched) errs.push('team match: the selection never left the pro');
    if (q >= 0 && m.bench.made[h] < 1) errs.push('team match: the queued sub never came on');
    subs += m.bench.made[h];
    for (let L = 0; L < m.bench.ln; L++) if (m.bench.lt[L] === h && m.bench.lgi[L] === h * 5 + l) errs.push('team match: the pro went off');
    if (m.ctrlTicks[h] !== 0) errs.push('team match: lock-mode control ticks counted');
    const xp0 = st.pro.xp, pts0 = st.pro.earned;
    const rep = F.playRound(st, m);
    const f = rep.fixture, mine = h === 0 ? f.hg : f.ag, theirs = h === 0 ? f.ag : f.hg;
    const want = proXp(f.ratings[h * 5 + l], Math.sign(mine - theirs), 1);
    if (rep.xp !== want || (st.pro.earned - pts0) * XP_PER_POINT + st.pro.xp - xp0 !== want) errs.push(`team match: xp ${rep.xp}, wanted the full share ${want}`);
    else xpOk++;
    if (f.played !== 1 || st.players[st.proId].fit !== 100 || st.live !== 0 || st.pro.team !== 1) errs.push('team match: the committed round');
    if (!decode(encode(st))) errs.push('team match: the save after it does not load');
    played++;
  }
  // -- SIM TO FULL TIME with the whole team: the XP share is the part he played
  {
    const st = fresh(308, 2);
    F.setControl(st, 1);
    const sp = F.matchSpec(st), h = sp.human, pad = makePad(308);
    const m = createMatch(careerOpts(sp, pad.slot));
    for (let i = 0; i < 2000; i++) { drive(pad); stepMatch(m); }
    const rep = F.playRound(st, m, { simFrom: 30 });
    const f = rep.fixture, mine = h === 0 ? f.hg : f.ag, theirs = h === 0 ? f.ag : f.hg;
    const want = proXp(f.ratings[h * 5 + sp.proSlot], Math.sign(mine - theirs), 30 / 90);
    if (f.played !== 2 || f.simFrom !== 30 || rep.xp !== want) errs.push(`abandoned team match: xp ${rep.xp}, wanted ${want} (a third of the match played)`);
    // (the round builds its own spec: compare by value, at the tactic the side ended on)
    if (m.teams[h].ctrl !== null || !same(m.teams[h].skill, sp.tacSets[h][m.tactics.cur[h]]) || F.leftProfiles(sp)[h] !== sp.profiles[h] ||
        !same(sp.tacSets[h][m.tactics.cur[h]], humanProfile(sp.aiTacSets[h][m.tactics.cur[h]]))) errs.push('abandoned team match: the side did not keep its played profile');
  }
  // -- the page closed mid-match: simulated as played (the human side humanProfile, nobody on it)
  {
    const st = fresh(309, 2);
    F.setControl(st, 1);
    const sp = F.matchSpec(st), a = clone(st);
    a.live = 1;
    const want = F.simulateAsPlayed(sp);
    if (!F.recoverLive(a)) errs.push('recoverLive refused');
    const f = a.report && a.report.fixture;
    if (!f || f.hg !== want.score[0] || f.ag !== want.score[1] || f.played !== 0) errs.push('recovered team match is not the as-played simulation');
    const h = sp.human, pro = a.report ? a.report.xp : -1;
    const wantXp = f ? proXp(f.ratings[h * 5 + sp.proSlot], Math.sign((h === 0 ? f.hg : f.ag) - (h === 0 ? f.ag : f.hg)), 0) : -2;
    if (pro !== wantXp) errs.push(`recovered team match: xp ${pro}, wanted the unplayed share ${wantXp}`);
  }
  // -- the save: the choice round-trips; a save from before it loads on his own player; junk is refused
  {
    const st = fresh(310, 1);
    F.setControl(st, 1);
    const got = decode(encode(st));
    if (!got || got.pro.team !== 1) errs.push('save: the choice did not round-trip');
    const old = clone(st);
    delete old.pro.team;
    const up = decode(JSON.stringify(old));
    if (!up || up.pro.team !== 0 || !Object.prototype.hasOwnProperty.call(up.pro, 'team')) errs.push('save: a save without the choice did not load on his own player');
    else { F.setControl(up, 1); if (!decode(encode(up))) errs.push('save: an upgraded save does not re-save'); }
    let refused = 0;
    const bad = [2, -1, '1', null, 0.5, true];
    for (const v of bad) { const x = clone(st); x.pro.team = v; if (decode(JSON.stringify(x)) === null) refused++; }
    if (refused !== bad.length) errs.push(`save: bad choices refused ${refused}/${bad.length}`);
    const mg = mgrCareer(311, 2);
    if (mg.pro !== null || !decode(encode(mg))) errs.push('save: a manager has no choice');
  }
  // -- the engine option on its own: junk is refused, and without a bench it is ignored
  {
    const st = fresh(312, 2);
    F.setControl(st, 1);
    const sp = F.matchSpec(st);
    let threw = 0;
    for (const k of [0, 5, 1.5, '2']) {
      const o = careerOpts(sp, makeInputSlot());
      o.keep = sp.human === 0 ? [k, -1] : [-1, k];
      try { createMatch(o); } catch (e) { threw++; }
    }
    if (threw !== 4) errs.push(`createMatch accepted a bad keep (${threw}/4 refused)`);
    try { if (createMatch(F.matchOpts(sp, null)).bench !== null) errs.push('matchOpts has a bench'); } catch (e) { errs.push('keep without a bench threw'); }
  }
  notes.push(`${specs} specs, ${played} whole-team matches (${subs} subs by the human, the pro kept on in ${kept}, full XP in ${xpOk})`);
  check('control', errs.length === 0 && specs === 2 && played === 3 && subs >= 1 && kept === 3 && xpOk === 3,
    `a pro's CONTROL choice: setControl (player careers, 0 / 1, not during a live match); THE WHOLE TEAM gives a spec with no lock, ` +
    `humanProfile for his side and keep = his slot (players, kits, bench as the lock spec); the human makes the subs but never his own; ` +
    `full XP for a played match, the played part after SIM TO FULL TIME, the unplayed share after a closed page; quick sims never read it; ` +
    `the save keeps it and an older save loads on his own player (${notes.join('; ')})${errs.length ? ': ' + errs.slice(0, 4).join('; ') : ''}`);
}
controlChecks();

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
