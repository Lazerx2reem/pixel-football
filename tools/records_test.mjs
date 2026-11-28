// Records, achievements and settings checks (phase 1): the strict decoders (round trip and
// mutation fuzz against an independent validator), every achievement's trigger and a near
// miss that must not trigger it, the per-mode counts, the winning run, the top-scorer cap,
// storage failures, and a few real engine matches recorded end to end.
//   node tools/records_test.mjs
// Deterministic (fixed seeds). One PASS/FAIL line per check; exits non-zero on any failure.

import { createMatch, stepMatch } from '../src/sim/match.js';
import { ST, PSTAT, PSTAT_N } from '../src/sim/defs.js';
import { Rng } from '../src/sim/rng.js';
import * as T from '../src/teams/teams.js';
import { TEAM_CLUBS } from '../src/teams/data.js';
import * as R from '../src/records.js';
import * as S from '../src/settings.js';
import { createStats } from '../src/stats.js';

const T0 = Date.now();
let failed = 0, passed = 0;
function check(id, okv, msg) {
  if (okv) passed++; else failed++;
  console.log(`${okv ? 'PASS' : 'FAIL'}  (${id}) ${msg}`);
}
const same = (a, b) => JSON.stringify(a) === JSON.stringify(b);
const clone = (x) => JSON.parse(JSON.stringify(x));

// A summary: mode, score, humans by mode; goals as [t, name, og] triples; extra fields merged.
function sum(mode, hg, ag, extra) {
  const humans = mode === '2p' ? [true, true] : mode === 'career' && extra && extra.side === 1 ? [false, true] : [true, false];
  const goals = [];
  if (extra && extra.goals) for (const [t, name, og] of extra.goals) goals.push({ t, name, og: !!og });
  else {
    for (let i = 0; i < hg; i++) goals.push({ t: 0, name: 'A. HOME', og: false });
    for (let i = 0; i < ag; i++) goals.push({ t: 1, name: 'B. AWAY', og: false });
  }
  const players = [];
  for (let gi = 0; gi < 10; gi++) players.push({ t: gi < 5 ? 0 : 1, name: '', goals: 0, assists: 0 });
  if (extra && extra.players) for (const [gi, g, a] of extra.players) { players[gi].goals = g; players[gi].assists = a; }
  return {
    mode, humans, codes: ['HOM', 'AWY'], score: [hg, ag], difficulty: extra && extra.difficulty !== undefined ? extra.difficulty : mode === '2p' ? -1 : 1,
    goals, players, clubs: extra && extra.clubs || null, stars: extra && extra.stars || null, pens: null,
  };
}
function fresh() { return R.defaultRecords(); }
function got(rec, s) { return R.recordMatch(rec, s).newAchievements; }

// ---- the list -------------------------------------------------------------------------------------
{
  const A = R.ACHIEVEMENTS, ids = new Set(A.map((a) => a.id));
  const bad = A.filter((a) => !/^[a-z0-9-]+$/.test(a.id) || typeof a.name !== 'string' || a.name.length < 1 || a.name.length > 18 ||
    typeof a.desc !== 'string' || a.desc.length < 1 || a.desc.length > 36 || !/^[A-Z0-9 .,'!+%/-]+$/.test(a.name + a.desc));
  check('ach-list', A.length === 16 && ids.size === A.length && bad.length === 0,
    `${A.length} achievements, unique ids, names <= 18 and descriptions <= 36 characters in the font${bad.length ? ': bad ' + bad.map((a) => a.id).join(',') : ''}`);
}

// ---- each achievement: trigger and near miss --------------------------------------------------
{
  const cases = [
    ['first-win', () => [sum('1p', 1, 0)], () => [sum('1p', 1, 1), sum('2p', 3, 0), sum('1p', 0, 2)]],
    ['hat-trick', () => [sum('1p', 3, 4, { players: [[3, 3, 0]] })], () => [sum('1p', 3, 4, { players: [[3, 2, 0], [8, 4, 0]] })]],
    ['clean-sheet', () => [sum('1p', 2, 0)], () => [sum('1p', 0, 0), sum('1p', 2, 1), sum('2p', 2, 0)]],
    ['thrashing', () => [sum('1p', 6, 1)], () => [sum('1p', 5, 1), sum('2p', 6, 0), sum('1p', 0, 7)]],
    ['giant-killer', () => [sum('1p', 1, 0, { clubs: [7, 0], stars: [2, 5] })],
      () => [sum('1p', 1, 0, { clubs: [7, 0], stars: [3, 4] }), sum('1p', 0, 1, { clubs: [7, 0], stars: [1, 5] }), sum('1p', 2, 0)]],
    ['comeback', () => [sum('1p', 3, 2, { goals: [[1, 'X'], [1, 'X'], [0, 'Y'], [0, 'Y'], [0, 'Y']] })],
      () => [sum('1p', 3, 2, { goals: [[1, 'X'], [0, 'Y'], [1, 'X'], [0, 'Y'], [0, 'Y']] }), sum('1p', 2, 2, { goals: [[1, 'X'], [1, 'X'], [0, 'Y'], [0, 'Y']] })]],
    // 1 PLAYER levels 0..4 (HARD 3, EXPERT 4); career keeps its own 0..2 (HARD 2)
    ['hard-win', () => [sum('1p', 1, 0, { difficulty: 3 })],
      () => [sum('1p', 1, 0, { difficulty: 2 }), sum('1p', 0, 0, { difficulty: 4 }), sum('career', 1, 0, { difficulty: 1 }), sum('1p', 1, 0, { difficulty: 5 })]],
    ['ten-wins', () => Array.from({ length: 10 }, (_, i) => sum(i % 2 ? 'career' : '1p', 1, 0)),
      () => Array.from({ length: 9 }, () => sum('1p', 1, 0)).concat([sum('2p', 1, 0), sum('2p', 0, 1), sum('1p', 1, 1)])],
    ['fifty-goals', () => [sum('1p', 25, 30), sum('career', 20, 0), sum('2p', 3, 2)], () => [sum('1p', 25, 30), sum('career', 20, 0), sum('2p', 2, 2)]],
    ['playmaker', () => [sum('career', 0, 4, { side: 1, players: [[7, 0, 3]] })], () => [sum('career', 0, 4, { side: 1, players: [[2, 0, 5], [7, 0, 2]] })]],
    ['derby-day', () => [sum('2p', 0, 0)], () => [sum('1p', 0, 0), sum('career', 0, 0)]],
    ['mirror-match', () => [sum('2p', 1, 1, { clubs: [4, 4], stars: [3, 3] })], () => [sum('2p', 1, 1, { clubs: [4, 5], stars: [3, 3] }), sum('1p', 1, 1)]],
    ['top-of-the-club', () => [sum('1p', 2, 1, { clubs: [0, 1], stars: [5, 5] })],
      () => [sum('1p', 2, 1, { clubs: [2, 0], stars: [4, 5] }), sum('1p', 1, 1, { clubs: [0, 1], stars: [5, 5] }), sum('2p', 2, 1, { clubs: [0, 1], stars: [5, 5] })]],
    ['career-debut', () => [sum('career', 0, 3)], () => [sum('1p', 0, 3), sum('2p', 1, 3)]],
  ];
  for (const [id, yes, no] of cases) {
    const r1 = fresh();
    let all = [];
    for (const s of yes()) all = all.concat(got(r1, s));
    const r2 = fresh();
    let none = [];
    for (const s of no()) none = none.concat(got(r2, s));
    const again = got(r1, yes()[0]);
    check(`ach-${id}`, all.includes(id) && r1.ach.includes(id) && !none.includes(id) && !r2.ach.includes(id) && !again.includes(id),
      `unlocks on its trigger (${all.includes(id)}), not on the near misses (${!none.includes(id)}), and only once`);
  }
  {
    const ex = got(fresh(), sum('1p', 2, 1, { difficulty: 4 })), ca = got(fresh(), sum('career', 2, 1, { difficulty: 2 }));
    const old = got(fresh(), sum('1p', 2, 1, { difficulty: 2 }));
    check('ach-hard-win-levels', ex.includes('hard-win') && ca.includes('hard-win') && !old.includes('hard-win'),
      `HARD WIN on 1 PLAYER EXPERT (4) ${ex.includes('hard-win')}, on career HARD (2) ${ca.includes('hard-win')}; not on 1 PLAYER NORMAL (2) ${!old.includes('hard-win')}`);
  }
  const r = fresh();
  const a = R.recordSeason(r, { wonLeague: 1, wonCup: 0 }).newAchievements;
  const b = R.recordSeason(r, { wonLeague: 0, wonCup: 1 }).newAchievements;
  const c = R.recordSeason(r, { wonLeague: 1, wonCup: 1 }).newAchievements;
  const n = fresh();
  const d = R.recordSeason(n, { wonLeague: 0, wonCup: 0 }).newAchievements.concat(R.recordSeason(n, null).newAchievements, R.recordSeason(n, { wonLeague: 2 }).newAchievements);
  check('ach-career-trophies', same(a, ['league-champions']) && same(b, ['cup-winners']) && c.length === 0 && d.length === 0,
    'LEAGUE CHAMPIONS / CUP WINNERS from a season history entry, once each; no trophy, nothing');
  const all = fresh();
  for (const x of R.ACHIEVEMENTS) all.ach.push(x.id);
  check('ach-all-reachable', R.decodeRecords(R.encodeRecords(all)) !== null, 'a records object with every achievement unlocked decodes');
}

// ---- per-mode counts, the run, bests -----------------------------------------------------------
{
  const r = fresh();
  const seq = [
    sum('1p', 2, 0), sum('1p', 3, 1), sum('1p', 1, 1), sum('1p', 0, 2), sum('1p', 4, 0), sum('1p', 1, 0), sum('1p', 2, 1),
    sum('career', 1, 0), sum('career', 0, 0, { side: 1 }), sum('career', 1, 3, { side: 1 }), sum('career', 2, 2),
    sum('2p', 3, 1), sum('2p', 1, 4), sum('2p', 2, 2), sum('2p', 0, 1),
  ];
  const runs = [];
  for (const s of seq) { R.recordMatch(r, s); runs.push(r.run.cur); }
  const M = r.modes;
  check('mode-1p', same(M['1p'], { p: 7, w: 5, d: 1, l: 1, gf: 13, ga: 5 }), JSON.stringify(M['1p']));
  check('mode-career', same(M.career, { p: 4, w: 2, d: 2, l: 0, gf: 6, ga: 3 }), `${JSON.stringify(M.career)} (the human's view on either side)`);
  check('mode-2p', same(M['2p'], { p: 4, p1: 1, p2: 2, d: 1, g: 14 }), `${JSON.stringify(M['2p'])} (P1 wins, P2 wins, draws, goals)`);
  check('win-run', same(runs.slice(0, 11), [1, 2, 0, 0, 1, 2, 3, 4, 0, 1, 0]) && r.run.best === 4 && r.run.cur === 0,
    `run after each match ${runs.join(',')}; best ${r.run.best} (2 PLAYERS neither extends nor breaks it)`);
  check('clean-sheets', r.cleanSheets === 5, `${r.cleanSheets} (vs the CPU only, wins and draws)`);
  check('biggest-win', same(r.biggest, { gf: 4, ga: 0, opp: 'AWY', mode: '1p' }), JSON.stringify(r.biggest));
  check('most-goals', same(r.most, { g: 5, h: 'HOM', a: 'AWY', hg: 1, ag: 4, mode: '2p' }), JSON.stringify(r.most));
  check('round-trip', R.decodeRecords(R.encodeRecords(r)) !== null && same(R.decodeRecords(R.encodeRecords(r)), r), 'encode -> decode gives the same records');
  // a bigger margin replaces, an equal margin with more goals replaces, otherwise kept
  const b = fresh();
  R.recordMatch(b, sum('1p', 3, 1)); R.recordMatch(b, sum('1p', 4, 2)); const b1 = clone(b.biggest);
  R.recordMatch(b, sum('1p', 2, 0)); const b2 = clone(b.biggest);
  R.recordMatch(b, sum('2p', 1, 5)); const b3 = clone(b.biggest);
  check('biggest-ties', b1.gf === 4 && b2.gf === 4 && same(b3, { gf: 5, ga: 1, opp: 'HOM', mode: '2p' }), 'margin first, then goals; a 2 PLAYERS winner counts');
}

// ---- top scorers ------------------------------------------------------------------------------------
{
  const r = fresh();
  // human side only, no own goals, names only
  R.recordMatch(r, sum('1p', 3, 2, { goals: [[0, 'A. ONE'], [0, 'A. ONE'], [1, 'C. CPU'], [0, 'B. TWO', 1], [1, 'C. CPU']] }));
  const first = clone(r.scorers);
  R.recordMatch(r, sum('career', 2, 1, { side: 1, goals: [[1, 'D. PRO'], [0, 'E. CPU'], [1, 'D. PRO']] }));
  R.recordMatch(r, sum('2p', 1, 1, { goals: [[0, 'F. P1'], [1, 'G. P2']] }));
  check('scorers-sides', same(first, [{ name: 'A. ONE', g: 2 }]) &&
    same(r.scorers.map((s) => s.name).sort(), ['A. ONE', 'D. PRO', 'F. P1', 'G. P2']),
    `human sides only, own goals and the CPU's goals left out, both sides in 2 PLAYERS: ${r.scorers.map((s) => s.name + ' ' + s.g).join(', ')}`);
  const c = fresh();
  for (let i = 0; i < R.SCORER_CAP + 25; i++) {
    const nm = 'P. N' + String.fromCharCode(65 + (i % 26)) + String.fromCharCode(65 + Math.floor(i / 26));
    const goals = [];
    for (let k = 0; k <= i % 3; k++) goals.push([0, nm]);
    R.recordMatch(c, sum('1p', goals.length, 0, { goals }));
  }
  R.recordMatch(c, sum('1p', 1, 0, { goals: [[0, 'Z. NEWEST']] }));
  const sorted = c.scorers.every((s, i) => i === 0 || c.scorers[i - 1].g >= s.g);
  const top10 = R.topScorers(c, 10);
  check('scorers-cap', c.scorers.length === R.SCORER_CAP && sorted && top10.length === 10 && top10.every((s) => s.g === 3) &&
    R.decodeRecords(R.encodeRecords(c)) !== null,
    `${R.SCORER_CAP + 26} names -> ${c.scorers.length} kept (the cap), most goals first, top 10 shown, still valid`);
  const over = fresh();
  for (let i = 0; i <= R.SCORER_CAP; i++) over.scorers.push({ name: 'X. ' + String.fromCharCode(65 + (i % 26)) + String.fromCharCode(65 + Math.floor(i / 26)), g: 1 });
  check('scorers-cap-decode', R.decodeRecords(R.encodeRecords(over)) === null, 'a stored list over the cap is refused');
}

// ---- bad summaries ----------------------------------------------------------------------------------
{
  let threw = 0;
  const r = fresh(), before = R.encodeRecords(r);
  const junk = [undefined, null, 5, 'x', [], {}, { mode: 'demo', humans: [true, false], score: [1, 0] }, { mode: '1p', humans: [false, false], score: [1, 0] },
    { mode: '1p', humans: [true, false], score: [-1, 0] }, { mode: '1p', humans: [true, false], score: [1.5, 0] }, { mode: '1p', humans: [true], score: [1, 0] },
    { mode: '1p', humans: [true, false], score: ['1', 0] }];
  for (const j of junk) { try { R.recordMatch(r, j); } catch (e) { threw++; } }
  const r2 = fresh();
  try { R.recordMatch(r2, { mode: '1p', humans: [true, false], score: [2, 0], codes: [5, null], goals: [{ t: 0, name: 'bad name' }, 3, { t: 2 }], players: 'x', stars: [9, 1] }); } catch (e) { threw++; }
  check('bad-summary', threw === 0 && R.encodeRecords(r) === before && r2.modes['1p'].w === 1 && r2.scorers.length === 0 && R.decodeRecords(R.encodeRecords(r2)) !== null,
    'junk summaries change nothing and never throw; bad fields inside a usable one are dropped (the result still counts)');
}

// ---- decode fuzz ----------------------------------------------------------------------------------
// An independent validator (written from the format in records.js's header, not its code).
function validRecords(x) {
  const obj = (o) => o !== null && typeof o === 'object' && !Array.isArray(o);
  const keysAre = (o, k) => obj(o) && same(Object.keys(o).sort(), k.slice().sort());
  const n = (v, lo = 0, hi = 1e9) => Number.isInteger(v) && v >= lo && v <= hi;
  const code = (s) => typeof s === 'string' && /^[A-Z0-9 .&-]{1,16}$/.test(s);
  if (!keysAre(x, ['v', 'modes', 'run', 'cleanSheets', 'biggest', 'most', 'scorers', 'ach']) || x.v !== 1) return false;
  if (!keysAre(x.modes, ['1p', '2p', 'career'])) return false;
  for (const m of ['1p', 'career']) {
    const s = x.modes[m];
    if (!keysAre(s, ['p', 'w', 'd', 'l', 'gf', 'ga']) || !Object.values(s).every((v) => n(v)) || s.w + s.d + s.l !== s.p) return false;
  }
  const t = x.modes['2p'];
  if (!keysAre(t, ['p', 'p1', 'p2', 'd', 'g']) || !Object.values(t).every((v) => n(v)) || t.p1 + t.p2 + t.d !== t.p) return false;
  if (!keysAre(x.run, ['cur', 'best']) || !n(x.run.cur) || !n(x.run.best) || x.run.cur > x.run.best) return false;
  if (!n(x.cleanSheets)) return false;
  const modes = ['1p', '2p', 'career'];
  if (x.biggest !== null) {
    const b = x.biggest;
    if (!keysAre(b, ['gf', 'ga', 'opp', 'mode']) || !n(b.gf, 1, 999) || !n(b.ga, 0, 999) || b.gf <= b.ga || !code(b.opp) || !modes.includes(b.mode)) return false;
  }
  if (x.most !== null) {
    const m = x.most;
    if (!keysAre(m, ['g', 'h', 'a', 'hg', 'ag', 'mode']) || !n(m.hg, 0, 999) || !n(m.ag, 0, 999) || m.g !== m.hg + m.ag || m.g < 1 ||
      !code(m.h) || !code(m.a) || !modes.includes(m.mode)) return false;
  }
  if (!Array.isArray(x.scorers) || x.scorers.length > R.SCORER_CAP) return false;
  const names = new Set();
  for (let i = 0; i < x.scorers.length; i++) {
    const s = x.scorers[i];
    if (!keysAre(s, ['name', 'g']) || typeof s.name !== 'string' || !/^[A-Z0-9 .'&-]{1,24}$/.test(s.name) || names.has(s.name) || !n(s.g, 1)) return false;
    if (i > 0 && x.scorers[i - 1].g < s.g) return false;
    names.add(s.name);
  }
  if (!Array.isArray(x.ach) || new Set(x.ach).size !== x.ach.length) return false;
  const ids = R.ACHIEVEMENTS.map((a) => a.id);
  return x.ach.every((id) => ids.includes(id));
}
{
  const rng = new Rng(9090);
  const ri = (n) => Math.floor(rng.next() * n);
  const base = fresh();
  for (const s of [sum('1p', 3, 1, { players: [[3, 3, 0]] }), sum('2p', 2, 5), sum('career', 1, 1), sum('1p', 0, 2)]) R.recordMatch(base, s);
  base.scorers.push({ name: "O'NEIL-ROSS", g: 1 });
  const text = R.encodeRecords(base);
  check('decode-base', R.decodeRecords(text) !== null && validRecords(JSON.parse(text)), 'the fuzz base decodes and passes the independent validator');
  const BADV = [-1, 0, 1, 3, 1.5, '1', null, true, false, [], {}, '', 'a', 'ABC', 'bad', 'X'.repeat(30), NaN, 1e12, 'first-win', 'nope', '1p', '3p'];
  const paths = [];
  (function walk(o, p) {
    if (o !== null && typeof o === 'object') for (const k of Object.keys(o)) { paths.push(p.concat(k)); walk(o[k], p.concat(k)); }
  })(base, []);
  let threw = 0, wrong = 0, accepted = 0, rejected = 0;
  const N_STRUCT = 4000, N_TEXT = 3000;
  for (let k = 0; k < N_STRUCT; k++) {
    const e = JSON.parse(text);
    const p = paths[ri(paths.length)];
    let o = e;
    for (let i = 0; i < p.length - 1; i++) o = o[p[i]];
    const key = p[p.length - 1], op = ri(5);
    if (op <= 1) o[key] = BADV[ri(BADV.length)];
    else if (op === 2) { if (Array.isArray(o)) o.splice(key, 1); else delete o[key]; }
    else if (op === 3) { if (Array.isArray(o)) o.push(clone(o[0])); else o.extra = 1; }
    else if (typeof o[key] === 'number') o[key] += ri(2) ? 1 : -1;
    else o[key] = null;
    let r;
    const js = JSON.stringify(e);         // (NaN and the like become null on the way)
    try { r = R.decodeRecords(js); } catch (err) { threw++; continue; }
    if (r) accepted++; else rejected++;
    if ((r !== null) !== validRecords(JSON.parse(js))) { wrong++; if (process.env.SHOW) console.log('disagree', r !== null, js); }
  }
  for (let k = 0; k < N_TEXT; k++) {
    const a = text.split('');
    const n = 1 + ri(3);
    for (let j = 0; j < n; j++) {
      const p = ri(a.length), op = ri(3);
      const ch = String.fromCharCode(32 + ri(95));
      if (op === 0) a[p] = ch; else if (op === 1) a.splice(p, 1); else a.splice(p, 0, ch);
    }
    const s = a.join('');
    let r;
    try { r = R.decodeRecords(s); } catch (err) { threw++; continue; }
    let parsed = null, parses = true;
    try { parsed = JSON.parse(s); } catch (err) { parses = false; }
    if (r) accepted++; else rejected++;
    if ((r !== null) !== (parses && validRecords(parsed))) { wrong++; if (process.env.SHOW) console.log('disagree-text', r !== null, s); }
  }
  for (const x of [undefined, null, 5, '', '[]', '{}', 'null', '"x"', 'x'.repeat(200000)]) {
    try { if (R.decodeRecords(x) !== null) wrong++; } catch (err) { threw++; }
  }
  check('decode-fuzz', threw === 0 && wrong === 0 && rejected > 0 && accepted > 0, `${N_STRUCT} structural + ${N_TEXT} text mutations: ` +
    `${accepted} accepted, ${rejected} rejected, ${wrong} disagree with an independent validator, ${threw} threw`);
}

// ---- storage -----------------------------------------------------------------------------------------
{
  const mem = () => { const m = new Map(); return { getItem: (k) => (m.has(k) ? m.get(k) : null), setItem: (k, v) => m.set(k, String(v)), m }; };
  const thrower = { getItem() { throw new Error('denied'); }, setItem() { throw new Error('denied'); } };
  const st = mem();
  const r = fresh(); R.recordMatch(r, sum('1p', 2, 0));
  const ok1 = R.storeRecords(st, r);
  const back = R.loadRecords(st);
  st.setItem(R.RECORDS_KEY, '{"v":1,"modes":');
  const corrupt = R.loadRecords(st);
  check('records-storage', ok1 && same(back, r) && same(corrupt, fresh()) && same(R.loadRecords(thrower), fresh()) && R.storeRecords(thrower, r) === false &&
    same(R.loadRecords(null), fresh()) && R.storeRecords(null, r) === false && R.RECORDS_KEY === 'floodlight-fives.records.v1',
    'store -> load round trip; corrupt, missing, throwing or no storage -> the defaults; a failed store returns false');
  // settings
  const s0 = S.defaultSettings();
  const s1 = clone(s0); S.cycleSetting(s1, 'commentary', 1); S.cycleSetting(s1, 'statsPage', -1); S.cycleSetting(s1, 'autoSwitch', 1);
  s1.difficulty = 4;
  const ok2 = S.storeSettings(st, s1);
  const sb = S.loadSettings(st);
  const decs = ['{"v":1}', '{"v":1,"commentary":false}', '{"v":2,"commentary":true}', '{"v":1,"commentary":"no"}', '{"v":1,"x":1}', '[]', 'null', '{"v":1,"statsPage":"off","commentary":true}', '{',
    '{"v":1,"autoSwitch":false,"difficulty":0}', '{"v":1,"difficulty":5}', '{"v":1,"difficulty":"2"}', '{"v":1,"autoSwitch":1}'];
  const dres = decs.map((d) => S.decodeSettings(d));
  const D = (o) => JSON.stringify(Object.assign({ v: 1, commentary: true, statsPage: 'auto', autoSwitch: true, difficulty: 2 }, o));
  check('settings', same(s0, { v: 1, commentary: true, statsPage: 'auto', autoSwitch: true, difficulty: 2 }) &&
    same(s1, { v: 1, commentary: false, statsPage: 'off', autoSwitch: false, difficulty: 4 }) && ok2 && same(sb, s1) &&
    same(dres.map((x) => (x ? JSON.stringify(x) : null)), [JSON.stringify(s0), D({ commentary: false }), null, null, null, null, null,
      D({ statsPage: 'off' }), null, D({ autoSwitch: false, difficulty: 0 }), null, null, null]) &&
    S.SETTING_ROWS.map((r) => r.key).join() === 'commentary,statsPage,autoSwitch' &&
    same(S.loadSettings(thrower), s0) && S.storeSettings(thrower, s1) === false && S.SETTINGS_KEY === 'floodlight-fives.settings.v1',
    'defaults ON / AUTO / AUTO-SWITCH ON / difficulty NORMAL (2); LEFT/RIGHT cycle; strict decode (a missing known key takes its default, ' +
    'so saves from before AUTO-SWITCH and the difficulty load); difficulty 0..4 only; blocked storage -> defaults, store false');
  // settings fuzz: never throws
  const rng = new Rng(77); let threw = 0;
  for (let k = 0; k < 2000; k++) {
    const a = S.encodeSettings(s1).split('');
    const p = Math.floor(rng.next() * a.length);
    a[p] = String.fromCharCode(32 + Math.floor(rng.next() * 95));
    try {
      const x = S.decodeSettings(a.join(''));
      if (x && !(x.v === 1 && [true, false].includes(x.commentary) && ['auto', 'off'].includes(x.statsPage) && [true, false].includes(x.autoSwitch) &&
        [0, 1, 2, 3, 4].includes(x.difficulty))) threw++;
    } catch (e) { threw++; }
  }
  check('settings-fuzz', threw === 0, '2000 mutated settings: never throws, never returns a bad value');
}

// ---- real matches, recorded end to end --------------------------------------------------------------
{
  const e = T.defaultEdits();
  const out = [];
  const rec = fresh();
  let okStats = true;
  for (let k = 0; k < 6; k++) {
    const home = (k * 5) % 16, away = (k * 7 + 3) % 16, two = k % 3 === 2;
    const spec = T.matchSpec(e, home, away, [true, two], k % 3, 1000 + k);
    const m = createMatch(T.matchOpts(spec, null, null));
    const st = createStats(); st.reset(m);
    for (let g = 0; g < 40000 && m.state !== ST.FULLTIME; g++) { if (m.state === ST.HALFTIME) m.skip = true; stepMatch(m); st.tick(m); }
    st.finish(m);
    if (st.pct[0] + st.pct[1] !== 100 || st.poss[0] + st.poss[1] <= 0 || st.potm < 0 || st.potmRating < 30 || st.potmRating > 100) okStats = false;
    for (let t = 0; t < 2; t++) if (st.onTarget[t] > m.shots[t] || st.passOk[t] > st.passes[t]) okStats = false;
    const goals = [];
    for (let i = 0; i < m.glog.n; i++) goals.push({ t: m.glog.team[i], name: m.glog.og[i] ? '' : m.pname[m.glog.scorer[i]], og: !!m.glog.og[i] });
    const players = [];
    for (let gi = 0; gi < 10; gi++) players.push({ t: gi < 5 ? 0 : 1, name: m.pname[gi], goals: m.pstat[gi * PSTAT_N + PSTAT.GOALS], assists: m.pstat[gi * PSTAT_N + PSTAT.ASSISTS] });
    R.recordMatch(rec, {
      mode: two ? '2p' : '1p', humans: [true, two], codes: [m.info[0].name, m.info[1].name], score: [m.score[0], m.score[1]],
      difficulty: two ? -1 : k % 3, goals, players, clubs: [home, away], stars: [TEAM_CLUBS[home].stars, TEAM_CLUBS[away].stars], pens: null,
    });
    out.push(`${m.info[0].name} ${m.score[0]}-${m.score[1]} ${m.info[1].name}`);
  }
  const M = rec.modes;
  check('engine-matches', okStats && M['1p'].p === 4 && M['2p'].p === 2 && R.decodeRecords(R.encodeRecords(rec)) !== null,
    `6 club matches (${out.join(', ')}): possession adds to 100, on target <= shots, a player of the match; records valid (${rec.scorers.length} scorers, ${rec.ach.length} achievements)`);
}

console.log(`\n${failed === 0 ? 'OK' : 'FAILED'}: ${passed} passed, ${failed} failed (${((Date.now() - T0) / 1000).toFixed(1)}s)`);
process.exit(failed === 0 ? 0 : 1);
