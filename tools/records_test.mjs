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
import { CHALLENGE_IDS } from '../src/challenge/logic.js';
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

// A summary: mode, score, humans by mode; goals as [t, name, og, chip]; extra fields merged.
function sum(mode, hg, ag, extra) {
  const humans = mode === '2p' ? [true, true] : mode === 'career' && extra && extra.side === 1 ? [false, true] : [true, false];
  const goals = [];
  if (extra && extra.goals) for (const [t, name, og, chip] of extra.goals) goals.push({ t, name, og: !!og, chip: !!chip });
  else {
    for (let i = 0; i < hg; i++) goals.push({ t: 0, name: 'A. HOME', og: false });
    for (let i = 0; i < ag; i++) goals.push({ t: 1, name: 'B. AWAY', og: false });
  }
  const players = [];
  for (let gi = 0; gi < 10; gi++) players.push({ t: gi < 5 ? 0 : 1, name: '', goals: 0, assists: 0 });
  if (extra && extra.players) for (const [gi, g, a] of extra.players) { players[gi].goals = g; players[gi].assists = a; }
  return {
    mode, humans, codes: ['HOM', 'AWY'], score: [hg, ag], difficulty: extra && extra.difficulty !== undefined ? extra.difficulty : mode === '2p' ? -1 : 1,
    goals, players, clubs: extra && extra.clubs || null, stars: extra && extra.stars || null,
    pens: extra && extra.pens || null, shootout: extra && extra.shootout || null,
  };
}
function fresh() { return R.defaultRecords(); }
function got(rec, s) { return R.recordMatch(rec, s).newAchievements; }

// ---- the list -------------------------------------------------------------------------------------
{
  const A = R.ACHIEVEMENTS, ids = new Set(A.map((a) => a.id));
  const bad = A.filter((a) => !/^[a-z0-9-]+$/.test(a.id) || typeof a.name !== 'string' || a.name.length < 1 || a.name.length > 18 ||
    typeof a.desc !== 'string' || a.desc.length < 1 || a.desc.length > 36 || !/^[A-Z0-9 .,'!+%/-]+$/.test(a.name + a.desc));
  check('ach-list', A.length === 22 && ids.size === A.length && bad.length === 0,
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
    // a PLAYED shoot-out won against the CPU; not a lost one, a simulated one (pens only), 2 PLAYERS
    ['shoot-out-win', () => [sum('career', 1, 1, { side: 1, shootout: [3, 5] })],
      () => [sum('1p', 1, 1, { shootout: [2, 4] }), sum('career', 2, 2, { pens: [4, 3] }), sum('2p', 0, 0, { shootout: [5, 4] }), sum('1p', 2, 1, { shootout: [4, 3] })]],
    // a chip goal by a human side (any mode, either side in 2 PLAYERS, a lost match too); not the
    // CPU's chip, not an own goal flagged as a chip, not an ordinary goal
    ['score-a-chip', () => [sum('1p', 1, 2, { goals: [[1, 'X'], [0, 'Y', false, true], [1, 'X']] })],
      () => [sum('1p', 1, 1, { goals: [[0, 'Y'], [1, 'X', false, true]] }), sum('1p', 1, 0, { goals: [[0, '', true, true]] }),
        sum('career', 2, 0, { side: 1, goals: [[0, 'Y', false, true], [0, 'Y']] }), sum('2p', 1, 1)]],
    // a co-op win; not a co-op draw or loss, not a 1 PLAYER or 2 PLAYERS win
    ['team-players', () => [sum('coop', 2, 1)], () => [sum('coop', 1, 1), sum('coop', 0, 3), sum('1p', 2, 1), sum('2p', 3, 0), sum('career', 1, 0)]],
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
    const p2 = got(fresh(), sum('2p', 0, 1, { goals: [[1, 'X', false, true]] }));
    const away = got(fresh(), sum('career', 0, 1, { side: 1, goals: [[1, 'X', false, true]] }));
    const bad = got(fresh(), { ...sum('1p', 1, 0), goals: [{ t: 0, name: 'Y', og: false, chip: 1 }] });
    check('ach-score-a-chip-sides', p2.includes('score-a-chip') && away.includes('score-a-chip') && !bad.includes('score-a-chip'),
      `SCORE A CHIP for 2 PLAYERS' player 2 (${p2.includes('score-a-chip')}) and a career side away (${away.includes('score-a-chip')}); chip must be true, not 1 (${!bad.includes('score-a-chip')})`);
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
  {
    const t = fresh();
    const w1 = R.recordTournament(t, { won: true }).newAchievements, w2 = R.recordTournament(t, { won: true }).newAchievements;
    const z = fresh();
    const l = R.recordTournament(z, { won: false }).newAchievements.concat(R.recordTournament(z, null).newAchievements, R.recordTournament(z, { won: 2 }).newAchievements);
    check('ach-tournament-winners', same(w1, ['tournament-winners']) && w2.length === 0 && l.length === 0 && t.ach.includes('tournament-winners') && R.decodeRecords(R.encodeRecords(t)) !== null,
      'TOURNAMENT WINNERS from a SUMMER CUP won, once; not lost, null or junk; the save still decodes');
  }
  const all = fresh();
  for (const x of R.ACHIEVEMENTS) all.ach.push(x.id);
  check('ach-all-reachable', R.decodeRecords(R.encodeRecords(all)) !== null, 'a records object with every achievement unlocked decodes');
}

// ---- shoot-outs ----------------------------------------------------------------------------------
{
  const r = fresh();
  R.recordMatch(r, sum('1p', 1, 1, { shootout: [4, 3] }));              // won
  R.recordMatch(r, sum('1p', 0, 0, { shootout: [2, 4] }));              // lost
  R.recordMatch(r, sum('career', 2, 2, { side: 1, shootout: [5, 4] })); // lost (away side)
  R.recordMatch(r, sum('career', 2, 2, { pens: [3, 4] }));              // simulated (abandoned): not counted
  R.recordMatch(r, sum('2p', 1, 1, { shootout: [4, 3] }));              // 2 PLAYERS: not counted
  R.recordMatch(r, sum('1p', 2, 1, { shootout: [4, 3] }));              // not level: not a shoot-out
  R.recordMatch(r, sum('1p', 1, 1, { shootout: [3, 3] }));              // undecided: ignored
  const so = r.shootouts, M = r.modes;
  check('shootout-counts', so.p === 3 && so.w === 1 && M['1p'].d === 3 && M['1p'].w === 1 && M.career.d === 2 && M.career.w === 0 &&
    r.ach.includes('shoot-out-win') && R.decodeRecords(R.encodeRecords(r)) !== null,
    `played shoot-outs v the CPU ${so.p}, won ${so.w} (simulated, 2 PLAYERS, unequal score and level pens not counted); W/D/L unchanged: 1P ${M['1p'].w}/${M['1p'].d}/${M['1p'].l}, career ${M.career.w}/${M.career.d}/${M.career.l}`);
  // an old save (no shootouts field) still loads, with { p: 0, w: 0 }
  const old = JSON.parse(R.encodeRecords(r));
  delete old.shootouts;
  const dec = R.decodeRecords(JSON.stringify(old));
  const bad = [{ p: 1, w: 2 }, { p: -1, w: 0 }, { p: 1.5, w: 0 }, { p: 1 }, { p: 1, w: 0, x: 1 }, null, [1, 0], '1-0'].map((v) => {
    const e = JSON.parse(R.encodeRecords(r)); e.shootouts = v; return R.decodeRecords(JSON.stringify(e));
  });
  check('shootout-decode', dec !== null && same(dec.shootouts, { p: 0, w: 0 }) && same(dec.ach, r.ach) && bad.every((x) => x === null),
    `a save without shootouts loads as { p: 0, w: 0 }; ${bad.filter((x) => x === null).length}/${bad.length} bad shootouts values refused`);
}

// ---- co-op (TOGETHER VS CPU): its own mode row; vs the CPU like 1 PLAYER -------------------------
{
  const r = fresh();
  const seq = [sum('coop', 2, 0, { goals: [[0, 'A. ONE'], [0, 'A. TWO']] }), sum('coop', 1, 1), sum('coop', 0, 2), sum('coop', 5, 0), sum('1p', 1, 0)];
  const runs = [];
  for (const s of seq) { R.recordMatch(r, s); runs.push(r.run.cur); }
  const M = r.modes;
  check('mode-coop', same(M.coop, { p: 4, w: 2, d: 1, l: 1, gf: 8, ga: 3 }) && same(M['1p'], { p: 1, w: 1, d: 0, l: 0, gf: 1, ga: 0 }) &&
    same(runs, [1, 0, 0, 1, 2]) && r.cleanSheets === 3 && same(r.biggest, { gf: 5, ga: 0, opp: 'AWY', mode: 'coop' }) &&
    r.ach.includes('first-win') && r.ach.includes('team-players') && r.ach.includes('thrashing') &&
    same(r.scorers.map((x) => x.name).sort(), ['A. HOME', 'A. ONE', 'A. TWO']) && R.decodeRecords(R.encodeRecords(r)) !== null,
    `co-op ${JSON.stringify(M.coop)} (1P apart: ${JSON.stringify(M['1p'])}); the run ${runs.join(',')}, clean sheets ${r.cleanSheets}, biggest ${JSON.stringify(r.biggest)}; FIRST WIN, TEAM PLAYERS, THRASHING; scorers ${r.scorers.map((x) => x.name).join(', ')}`);
  // co-op wins count toward TEN WINS, its goals toward FIFTY GOALS
  const t = fresh();
  for (let i = 0; i < 9; i++) R.recordMatch(t, sum('1p', 1, 0));
  const ten = got(t, sum('coop', 1, 0));
  const f = fresh();
  R.recordMatch(f, sum('1p', 25, 30));
  const fifty = got(f, sum('coop', 25, 0));
  check('coop-counts', ten.includes('ten-wins') && fifty.includes('fifty-goals') && R.winsVsCpu(t) === 10 && R.goalsFor(f) === 50,
    `9 1P wins + 1 co-op win -> TEN WINS (${ten.includes('ten-wins')}); 25 + 25 co-op goals -> FIFTY GOALS (${fifty.includes('fifty-goals')})`);
  // a save from before co-op (no modes.coop; and one without shootouts too) loads, coop all zeros
  const old = JSON.parse(R.encodeRecords(r));
  delete old.modes.coop;
  const dec = R.decodeRecords(JSON.stringify(old));
  delete old.shootouts;
  const older = R.decodeRecords(JSON.stringify(old));
  const bad = [{ p: 1, w: 2, d: 0, l: 0, gf: 0, ga: 0 }, { p: 1, w: 1, d: 0, l: 0, gf: 0 }, null, { p: 1, w: 1, d: 0, l: 0, gf: 0, ga: 0, x: 1 }, [0, 0]].map((v) => {
    const e = JSON.parse(R.encodeRecords(r)); e.modes.coop = v; return R.decodeRecords(JSON.stringify(e));
  });
  check('coop-decode', dec !== null && same(dec.modes.coop, { p: 0, w: 0, d: 0, l: 0, gf: 0, ga: 0 }) && same(dec.modes['1p'], M['1p']) && dec.v === 1 &&
    older !== null && same(older.modes.coop, dec.modes.coop) && bad.every((x) => x === null) && R.MODES.includes('coop'),
    `a save without modes.coop loads with zeros (v 1 kept; also without shootouts); ${bad.filter((x) => x === null).length}/${bad.length} bad coop rows refused`);
}

// ---- training: drill bests, old saves, GRADUATE ---------------------------------------------------
{
  const r = fresh();
  const d0 = same(r.drills, { gallery: 0, gates: 0, slalom: 0, pens: 0 });
  const a = R.recordDrill(r, 'gallery', 7).best, b = R.recordDrill(r, 'gallery', 5).best, c = R.recordDrill(r, 'gallery', 9).best;
  const z = R.recordDrill(r, 'gates', 0).best;
  const s1 = R.recordDrill(r, 'slalom', 254).best, s2 = R.recordDrill(r, 'slalom', 300).best, s3 = R.recordDrill(r, 'slalom', 201).best;
  const s0 = R.recordDrill(r, 'slalom', 0).best;
  const p1 = R.recordDrill(r, 'pens', 12).best;
  const junk = [R.recordDrill(r, 'nope', 5), R.recordDrill(r, 'gates', -1), R.recordDrill(r, 'gates', 1.5), R.recordDrill(r, 'pens', '3'), R.recordDrill(r, 'pens', 5000)].every((x) => x.best === false);
  check('drill-bests', d0 && a && !b && c && !z && s1 && !s2 && s3 && !s0 && p1 && junk &&
    same(r.drills, { gallery: 9, gates: 0, slalom: 201, pens: 12 }) && R.drillBest(r, 'slalom') === 201 && R.drillBest(r, 'x') === 0,
    `defaults all 0; higher is better (gallery 7 -> 5 no -> 9 yes), slalom lower is better (25.4 -> 30.0 no -> 20.1 yes, 0 never), junk refused: ${JSON.stringify(r.drills)}`);
  // training counts in nothing else
  const m0 = JSON.stringify(r.modes), ach0 = r.ach.length;
  check('drill-no-match-records', JSON.stringify(fresh().modes) === m0 && ach0 === 0 && r.scorers.length === 0 && r.run.best === 0,
    'drill scores change no match record and unlock nothing');
  // an old save (no drills) loads with zeros; bad drills are refused
  const old = JSON.parse(R.encodeRecords(r));
  delete old.drills;
  const dec = R.decodeRecords(JSON.stringify(old));
  const bad = [{ gallery: 1, gates: 0, slalom: 0 }, { gallery: -1, gates: 0, slalom: 0, pens: 0 }, { gallery: 1.5, gates: 0, slalom: 0, pens: 0 },
    { gallery: 0, gates: 0, slalom: 0, pens: 0, x: 1 }, null, [0, 0, 0, 0], { gallery: '1', gates: 0, slalom: 0, pens: 0 }].map((v) => {
    const e = JSON.parse(R.encodeRecords(r)); e.drills = v; return R.decodeRecords(JSON.stringify(e));
  });
  const rt = R.decodeRecords(R.encodeRecords(r));
  check('drill-decode', dec !== null && same(dec.drills, { gallery: 0, gates: 0, slalom: 0, pens: 0 }) && bad.every((x) => x === null) && rt !== null && same(rt.drills, r.drills),
    `a save without drills loads with zeros; ${bad.filter((x) => x === null).length}/${bad.length} bad drills refused; round trip keeps them`);
  // GRADUATE: the whole tutorial, nothing skipped
  const g = fresh();
  const n1 = R.recordTutorial(g, { complete: false }).newAchievements, n2 = R.recordTutorial(g, null).newAchievements;
  const n3 = R.recordTutorial(g, { complete: true }).newAchievements, n4 = R.recordTutorial(g, { complete: true }).newAchievements;
  const ga = R.achievement('graduate');
  check('graduate', n1.length === 0 && n2.length === 0 && same(n3, ['graduate']) && n4.length === 0 && same(g.ach, ['graduate']) &&
    ga !== null && ga.name === 'GRADUATE' && ga.desc === 'FINISH THE TUTORIAL' && R.ACHIEVEMENTS[20] === ga,
    'GRADUATE (the 21st achievement) unlocks once, on a tutorial finished with every step done');
  // CHALLENGER (the last): 3 stars in any challenge, once; never from a match
  const cr = fresh();
  const c1 = R.recordChallenge(cr, 'late-show', 2).newAchievements, c2 = R.recordChallenge(cr, 'daily', 3, '2026-12-04').newAchievements;
  const c3 = R.recordChallenge(cr, 'goal-rush', 3).newAchievements;
  const ca = R.achievement('challenger');
  check('challenger', c1.length === 0 && same(c2, ['challenger']) && c3.length === 0 && same(cr.ach, ['challenger']) &&
    ca !== null && ca.name === 'CHALLENGER' && ca.desc === '3 STARS IN ANY CHALLENGE' && R.ACHIEVEMENTS[R.ACHIEVEMENTS.length - 1] === ca &&
    same(cr.challenges, { stars: { 'late-show': 2, 'goal-rush': 3 }, daily: { date: '2026-12-04', best: 3 } }) && R.decodeRecords(R.encodeRecords(cr)) !== null,
    'CHALLENGER (the last achievement) unlocks once, on 3 stars in a challenge (the daily too); the stars kept per challenge and for the day');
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
  // shootouts: may be missing (an old save: { p: 0, w: 0 }); otherwise { p, w }, 0 <= w <= p
  if (obj(x) && !Object.prototype.hasOwnProperty.call(x, 'shootouts')) x = { ...x, shootouts: { p: 0, w: 0 } };
  // modes.coop: may be missing (a save from before co-op: all zeros)
  if (obj(x) && obj(x.modes) && !Object.prototype.hasOwnProperty.call(x.modes, 'coop')) x = { ...x, modes: { ...x.modes, coop: { p: 0, w: 0, d: 0, l: 0, gf: 0, ga: 0 } } };
  // drills: may be missing (a save from before training: all zeros); otherwise
  // { gallery, gates, slalom, pens }, whole numbers >= 0 (slalom in tenths, 0 = none)
  if (obj(x) && !Object.prototype.hasOwnProperty.call(x, 'drills')) x = { ...x, drills: { gallery: 0, gates: 0, slalom: 0, pens: 0 } };
  // challenges: may be missing (a save from before challenges: none played); otherwise
  // { stars: { <a CHALLENGE_IDS id>: 1..3 }, daily: { date: '' (best 0) or a real 'YYYY-MM-DD', best: 0..3 } }
  if (obj(x) && !Object.prototype.hasOwnProperty.call(x, 'challenges')) x = { ...x, challenges: { stars: {}, daily: { date: '', best: 0 } } };
  if (!keysAre(x, ['v', 'modes', 'run', 'cleanSheets', 'biggest', 'most', 'scorers', 'ach', 'shootouts', 'drills', 'challenges']) || x.v !== 1) return false;
  const ch = x.challenges;
  if (!keysAre(ch, ['stars', 'daily']) || !obj(ch.stars) || !keysAre(ch.daily, ['date', 'best']) || !n(ch.daily.best, 0, 3)) return false;
  if (!Object.keys(ch.stars).every((id) => CHALLENGE_IDS.includes(id) && n(ch.stars[id], 1, 3))) return false;
  const dd = ch.daily.date;
  if (dd === '') { if (ch.daily.best !== 0) return false; } else {
    if (typeof dd !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(dd)) return false;
    const [yy, mm, da] = dd.split('-').map(Number), t = new Date(Date.UTC(yy, mm - 1, da));
    if (yy < 2000 || yy > 2199 || t.getUTCFullYear() !== yy || t.getUTCMonth() !== mm - 1 || t.getUTCDate() !== da) return false;
  }
  const dr = x.drills;
  if (!keysAre(dr, ['gallery', 'gates', 'slalom', 'pens']) || !n(dr.gallery, 0, 9999) || !n(dr.gates, 0, 9999) || !n(dr.slalom, 0, 99999) || !n(dr.pens, 0, 999)) return false;
  if (!keysAre(x.shootouts, ['p', 'w']) || !n(x.shootouts.p) || !n(x.shootouts.w) || x.shootouts.w > x.shootouts.p) return false;
  if (!keysAre(x.modes, ['1p', '2p', 'career', 'coop'])) return false;
  for (const m of ['1p', 'career', 'coop']) {
    const s = x.modes[m];
    if (!keysAre(s, ['p', 'w', 'd', 'l', 'gf', 'ga']) || !Object.values(s).every((v) => n(v)) || s.w + s.d + s.l !== s.p) return false;
  }
  const t = x.modes['2p'];
  if (!keysAre(t, ['p', 'p1', 'p2', 'd', 'g']) || !Object.values(t).every((v) => n(v)) || t.p1 + t.p2 + t.d !== t.p) return false;
  if (!keysAre(x.run, ['cur', 'best']) || !n(x.run.cur) || !n(x.run.best) || x.run.cur > x.run.best) return false;
  if (!n(x.cleanSheets)) return false;
  const modes = ['1p', '2p', 'career', 'coop'];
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
  for (const s of [sum('1p', 3, 1, { players: [[3, 3, 0]] }), sum('2p', 2, 5), sum('career', 1, 1), sum('1p', 0, 2), sum('coop', 2, 1)]) R.recordMatch(base, s);
  base.scorers.push({ name: "O'NEIL-ROSS", g: 1 });
  R.recordChallenge(base, 'late-show', 2); R.recordChallenge(base, 'goal-rush', 3); R.recordChallenge(base, 'daily', 1, '2026-12-04');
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
  const s1 = clone(s0); S.cycleSetting(s1, 'commentary', 1); S.cycleSetting(s1, 'statsPage', -1); S.cycleSetting(s1, 'autoSwitch', 1); S.cycleSetting(s1, 'drawPens', 1); S.cycleSetting(s1, 'replays', 1);
  S.cycleSetting(s1, 'weather', -1);
  // volume levels stop at their ends (wrap only when asked: ENTER), VIBRATION cycles
  S.cycleSetting(s1, 'music', -1); S.cycleSetting(s1, 'effects', 1); S.cycleSetting(s1, 'effects', 1); S.cycleSetting(s1, 'effects', 1);
  S.cycleSetting(s1, 'crowd', 1); S.cycleSetting(s1, 'crowd', 1); S.cycleSetting(s1, 'crowd', 1, true); S.cycleSetting(s1, 'vibration', 1);
  S.cycleSetting(s1, 'fouls', -1); S.cycleSetting(s1, 'screenFx', 1);
  const lv = { v: 1, music: 0 };
  for (let i = 0; i < 12; i++) S.cycleSetting(lv, 'music', -1);
  const lvLow = lv.music; S.cycleSetting(lv, 'music', -1, true);
  s1.difficulty = 4; s1.quickFormat = 1; s1.quickClub = 9; s1.diffChosen = true; s1.quickWon = true;
  const ok2 = S.storeSettings(st, s1);
  const sb = S.loadSettings(st);
  const decs = ['{"v":1}', '{"v":1,"commentary":false}', '{"v":2,"commentary":true}', '{"v":1,"commentary":"no"}', '{"v":1,"x":1}', '[]', 'null', '{"v":1,"statsPage":"off","commentary":true}', '{',
    '{"v":1,"autoSwitch":false,"difficulty":0}', '{"v":1,"difficulty":5}', '{"v":1,"difficulty":"2"}', '{"v":1,"autoSwitch":1}',
    '{"v":1,"drawPens":true}', '{"v":1,"drawPens":"on"}', '{"v":1,"replays":false}', '{"v":1,"replays":0}',
    '{"v":1,"weather":"snow"}', '{"v":1,"weather":"SNOW"}', '{"v":1,"weather":"fog"}',
    '{"v":1,"music":0,"effects":10,"crowd":3}', '{"v":1,"music":11}', '{"v":1,"crowd":-1}', '{"v":1,"effects":5.5}', '{"v":1,"music":"6"}',
    '{"v":1,"vibration":false}', '{"v":1,"vibration":"off"}', '{"v":1,"fouls":false}', '{"v":1,"fouls":1}',
    '{"v":1,"screenFx":false}', '{"v":1,"screenFx":"off"}',
    '{"v":1,"quickFormat":2,"quickClub":15,"diffChosen":true,"quickWon":true}', '{"v":1,"quickFormat":3}', '{"v":1,"quickClub":16}', '{"v":1,"quickClub":-2}',
    '{"v":1,"diffChosen":1}', '{"v":1,"quickWon":"yes"}', '{"v":1,"quickClub":0}'];
  const dres = decs.map((d) => S.decodeSettings(d));
  const base = { v: 1, commentary: true, statsPage: 'auto', autoSwitch: true, drawPens: false, replays: true, weather: 'random', music: 6, effects: 8, crowd: 8, vibration: true, fouls: true, screenFx: true, difficulty: 2,
    quickFormat: 0, quickClub: -1, diffChosen: false, quickWon: false };
  const D = (o) => JSON.stringify(Object.assign({}, base, o));
  check('settings', same(s0, base) &&
    same(s1, { v: 1, commentary: false, statsPage: 'off', autoSwitch: false, drawPens: true, replays: false, weather: 'windy', music: 5, effects: 10, crowd: 0, vibration: false, fouls: false, screenFx: false, difficulty: 4,
      quickFormat: 1, quickClub: 9, diffChosen: true, quickWon: true }) &&
    ok2 && same(sb, s1) && lvLow === 0 && lv.music === 10 &&
    same(dres.map((x) => (x ? JSON.stringify(x) : null)), [JSON.stringify(s0), D({ commentary: false }), null, null, null, null, null,
      D({ statsPage: 'off' }), null, D({ autoSwitch: false, difficulty: 0 }), null, null, null, D({ drawPens: true }), null, D({ replays: false }), null,
      D({ weather: 'snow' }), null, null, D({ music: 0, effects: 10, crowd: 3 }), null, null, null, null, D({ vibration: false }), null, D({ fouls: false }), null, D({ screenFx: false }), null,
      D({ quickFormat: 2, quickClub: 15, diffChosen: true, quickWon: true }), null, null, null, null, null, D({ quickClub: 0 })]) &&
    S.SETTING_ROWS.map((r) => r.key).join() === 'commentary,statsPage,autoSwitch,drawPens,replays,weather,music,effects,crowd,vibration,fouls,screenFx' &&
    S.SETTINGS_SCREEN.map((r) => r.label).join() === 'COMMENTARY,STATS PAGE,AUTO-SWITCH,SHOOT-OUTS,REPLAYS,WEATHER,MUSIC,EFFECTS,CROWD,VIBRATION,FOULS,SCREEN EFFECTS,CONTROLS' &&
    same(S.loadSettings(thrower), s0) && S.storeSettings(thrower, s1) === false && S.SETTINGS_KEY === 'floodlight-fives.settings.v1',
    'defaults ON / AUTO / AUTO-SWITCH ON / SHOOT-OUTS OFF / REPLAYS ON / WEATHER RANDOM / MUSIC 6 / EFFECTS 8 / CROWD 8 / VIBRATION ON / FOULS ON / SCREEN EFFECTS ON / difficulty NORMAL (2); ' +
    'LEFT/RIGHT cycle (WEATHER LEFT wraps to WINDY; a volume stops at 0 and 10, ENTER wraps 10 -> 0); ' +
    'strict decode (a missing known key takes its default, so saves from before AUTO-SWITCH, SHOOT-OUTS, REPLAYS, WEATHER, the volumes, VIBRATION, FOULS, SCREEN EFFECTS and the difficulty load; ' +
    'weather random/clear/rain/snow/windy only; volumes whole 0..10 only); difficulty 0..4 only; PLAY NOW: quickFormat 0..2, quickClub -1..15, diffChosen / quickWon booleans (defaults 0, -1, false, false); the screen lists CONTROLS last; blocked storage -> defaults, store false');
  // settings fuzz: never throws
  const rng = new Rng(77); let threw = 0;
  for (let k = 0; k < 2000; k++) {
    const a = S.encodeSettings(s1).split('');
    const p = Math.floor(rng.next() * a.length);
    a[p] = String.fromCharCode(32 + Math.floor(rng.next() * 95));
    try {
      const x = S.decodeSettings(a.join(''));
      const lvl = (v) => Number.isInteger(v) && v >= 0 && v <= 10;
      if (x && !(x.v === 1 && [true, false].includes(x.commentary) && ['auto', 'off'].includes(x.statsPage) && [true, false].includes(x.autoSwitch) && [true, false].includes(x.drawPens) && [true, false].includes(x.replays) &&
        lvl(x.music) && lvl(x.effects) && lvl(x.crowd) && [true, false].includes(x.vibration) && [true, false].includes(x.fouls) && [0, 1, 2, 3, 4].includes(x.difficulty) &&
        [0, 1, 2].includes(x.quickFormat) && Number.isInteger(x.quickClub) && x.quickClub >= -1 && x.quickClub <= 15 && [true, false].includes(x.diffChosen) && [true, false].includes(x.quickWon))) threw++;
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
