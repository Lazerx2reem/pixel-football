// Challenge mode checks (src/challenge/logic.js, docs/specs/phase6-8-challenges.md): the twelve
// scenarios and their createMatch options, the star rules from constructed end states, the daily
// challenge's date seed, the records field, the engine's opt-in `start`, a player sitting out in
// a real match, and the CPU bot's star rates (tools/challenge_bot.mjs) in every scenario and over
// a range of daily challenges.
//   node tools/challenge_test.mjs
// Deterministic (fixed seeds). One PASS/FAIL line per check; exits non-zero on any failure.

import { createMatch, stepMatch, makeInputSlot, matchOver } from '../src/sim/match.js';
import { ST, oppGoalX } from '../src/sim/defs.js';
import { FIELD, MATCH } from '../src/config.js';
import { WEATHER, TIMES, INDOOR, conditions, cageConditions } from '../src/weather.js';
import { TEAM_CLUBS } from '../src/teams/data.js';
import * as T from '../src/teams/teams.js';
import * as R from '../src/records.js';
import * as L from '../src/challenge/logic.js';
import { playChallenge } from './challenge_bot.mjs';

const T0 = Date.now();
let failed = 0, passed = 0;
function check(id, okv, msg) {
  if (okv) passed++; else failed++;
  console.log(`${okv ? 'PASS' : 'FAIL'}  (${id}) ${msg}`);
}
const same = (a, b) => JSON.stringify(a) === JSON.stringify(b);
const pct = (k, n) => Math.round(100 * k / n);
const FONT = /^[A-Z0-9 .,'!?:()/+%&-]*$/;

// ---- the twelve: data ---------------------------------------------------------------------------
{
  const C = L.CHALLENGES, ids = new Set(C.map((c) => c.id));
  const bad = [];
  for (const c of C) {
    const why = [];
    if (!/^[a-z0-9-]+$/.test(c.id) || c.id === L.DAILY_ID) why.push('id');
    if (typeof c.name !== 'string' || c.name.length < 1 || c.name.length > 20 || !FONT.test(c.name)) why.push('name');
    if (!Array.isArray(c.brief) || c.brief.length !== 2 || c.brief.some((s) => typeof s !== 'string' || s.length > 60 || !FONT.test(s))) why.push('brief');
    if (!(c.home >= 0 && c.home < 16 && c.away >= 0 && c.away < 16 && c.home !== c.away)) why.push('clubs');
    if (!(c.level >= 0 && c.level < T.LEVELS.length && (c.level | 0) === c.level)) why.push('level');
    if (c.cage ? c.weather !== 'CLEAR' || c.time !== INDOOR : !WEATHER.includes(c.weather) || !TIMES.includes(c.time)) why.push('weather');
    if (c.start !== null && !(c.start.half === (c.minute < 45 ? 1 : 2) && c.start.time > 0 && c.start.time <= MATCH.halfSeconds)) why.push('start');
    if (!(c.off === 0 || c.off === 1) || (c.off && c.pens)) why.push('off');
    if (c.rules.length !== 3 || c.goals.length !== 3 || c.goals.some((g) => g.length !== 2 || g[0].length > 44 || g[1].length > 14 || !FONT.test(g[0] + g[1]))) why.push('rules');
    if (c.lines.length !== 4 || c.lines.some((s) => s.length > 34 || !FONT.test(s))) why.push('lines');
    if (c.date !== '') why.push('date');
    if (why.length) bad.push(c.id + ':' + why.join('/'));
  }
  check('list', C.length === 12 && ids.size === 12 && same(L.CHALLENGE_IDS, C.map((c) => c.id)) && bad.length === 0 && L.challengeById('late-show') === C[0] && L.challengeById('x') === null,
    `12 challenges, unique ids, names / briefs / targets / HUD lines in the font and short enough to fit, two different clubs, a level, a weather, a start in range${bad.length ? ': bad ' + bad.join(', ') : ''}`);
  const lines = C[0].lines;
  check('hud-lines', lines[0] === 'DRAW FOR 1 STAR' && lines[1] === 'WIN FOR 2 STARS' && lines[2] === 'WIN BY 2 FOR 3 STARS' && lines[3] === 'ALL 3 STARS - SEE IT OUT',
    `the HUD's prebuilt target lines: ${lines.join(' | ')}`);
  const st = C.map((c) => L.startText(c));
  check('start-text', st[0] === '0-1, 65TH MINUTE - 0:50 TO PLAY' && st[2] === '0-0 AT HALF TIME - 1:30 TO PLAY' && st[3] === 'A WHOLE MATCH FROM THE KICK-OFF - 2 X 1:30' &&
    st.every((s) => s.length <= 44) && L.ordinal(1) === '1ST' && L.ordinal(12) === '12TH' && L.ordinal(73) === '73RD' && L.ordinal(62) === '62ND',
    `the brief's start lines (a minute is 2 s of the clock): ${st.slice(0, 4).join(' | ')}`);
}

// ---- every scenario builds valid createMatch options ------------------------------------------
{
  const edits = T.defaultEdits(), bad = [];
  for (const c of L.CHALLENGES) {
    try {
      const spec = L.challengeSpec(c, edits, 777);
      const slot = makeInputSlot();
      const o = L.challengeOpts(c, spec, slot, true);
      o.weather = c.cage ? cageConditions(777) : conditions(c.weather, c.time, 777);
      const m = createMatch(o);
      L.prepareMatch(m, c);
      const s0 = c.start ? c.start.score : [0, 0];
      const ok = spec.home === c.home && spec.away === c.away && spec.difficulty === c.level && o.ctrl0 === slot && o.ctrl1 === null && o.feel === true &&
        !!o.cage === c.cage && !!o.pens === c.pens && m.cage === c.cage && m.pens === c.pens &&
        same(Array.from(m.score), s0) && m.half === (c.start ? c.start.half : 1) && m.time === (c.start ? c.start.time : MATCH.halfSeconds) &&
        m.glog.n === 0 && m.state === ST.KICKOFF && m.teams[0].players[L.OFF_PLAYER].off === (c.off > 0);
      if (!ok) bad.push(c.id);
    } catch (e) { bad.push(c.id + ' threw ' + e.message); }
  }
  check('options', bad.length === 0, `every scenario: the club match spec (human club at home, the level), challengeOpts (feel, cage, pens, start), createMatch starts at the score, half and clock, empty goal log, the player sitting out parked${bad.length ? ': bad ' + bad.join(', ') : ''}`);
}

// ---- the star rules from constructed end states -----------------------------------------------
{
  const E = (score, start, chips, so) => ({ score, start, chips: chips || 0, shootout: so || null });
  // [id, [final score, chips?, shoot-out?] -> stars]
  const cases = {
    'late-show': [[[0, 1], 0], [[1, 1], 1], [[2, 1], 2], [[3, 1], 3], [[4, 3], 2], [[0, 2], 0]],
    'hold-the-line': [[[1, 0], 2], [[2, 0], 3], [[2, 1], 1], [[1, 1], 0], [[3, 1], 1]],
    'down-to-four': [[[0, 0], 1], [[1, 0], 2], [[2, 0], 3], [[0, 1], 0], [[3, 2], 2]],
    'giant-killers': [[[0, 0], 1], [[1, 1], 1], [[1, 0], 3], [[2, 1], 2], [[0, 1], 0]],
    'goal-rush': [[[0, 0], 0], [[1, 0], 1], [[2, 3], 2], [[3, 0], 3], [[0, 2], 0]],
    'comeback-kings': [[[1, 2], 0], [[2, 2], 1], [[3, 2], 2], [[4, 2], 3], [[4, 3], 2]],
    'snow-derby': [[[1, 1], 0], [[2, 1], 1], [[3, 1], 2], [[4, 1], 3], [[4, 2], 2], [[1, 2], 0]],
    'storm-warning': [[[0, 1], 0], [[1, 1], 1], [[2, 1], 2], [[3, 1], 3]],
    'in-the-cage': [[[0, 0], 1], [[1, 0], 2], [[2, 0], 2], [[3, 0], 3], [[4, 1], 3], [[0, 1], 0]],
    'chip-shop': [[[1, 0], 1], [[1, 0, 1], 2], [[2, 0, 2], 3], [[0, 0, 2], 0], [[1, 1, 1], 0], [[3, 2, 1], 2]],
    'spot-kicks': [[[1, 1], 1], [[1, 1, 0, [3, 4, 1]], 1], [[1, 1, 0, [4, 3, 1]], 2], [[1, 1, 0, [5, 4, 0]], 3], [[2, 1], 2], [[1, 2], 0], [[3, 1], 2]],
    'clean-hands': [[[0, 0], 2], [[1, 0], 3], [[1, 1], 1], [[2, 1], 1], [[0, 1], 0]],
  };
  const bad = [];
  let n = 0;
  for (const c of L.CHALLENGES) {
    const s0 = c.start ? c.start.score : [0, 0];
    for (const [x, want] of cases[c.id]) {
      const so = x[3] ? { score: [x[3][0], x[3][1]], missed: x[3][2] } : null;
      const got = L.starsFor(c, E([x[0], x[1]], s0, x[2], so));
      n++;
      if (got !== want) bad.push(`${c.id} ${JSON.stringify(x)}: ${got} not ${want}`);
    }
  }
  check('stars', bad.length === 0, `${n} constructed end states over the 12 (score, starting score, chips, a shoot-out won / lost / without a miss): stars as the rules say, cumulative${bad.length ? ': ' + bad.join('; ') : ''}`);
}

// ---- the daily challenge ---------------------------------------------------------------------------
{
  const a = L.dailyChallenge('2026-12-04'), b = L.dailyChallenge('2026-12-04');
  check('daily-same', a !== null && same(a, b) && a.name === 'DAILY - 4 DEC' && a.id === L.DAILY_ID && a.date === '2026-12-04' && L.dailyName('2027-01-31') === 'DAILY - 31 JAN',
    `the same date twice gives the same challenge: ${a && a.name}, ${a && TEAM_CLUBS[a.home].code} v ${a && TEAM_CLUBS[a.away].code}, ${a && T.LEVELS[a.level].name}, ${a && a.weather} ${a && a.time}, ${a && L.startText(a)}`);
  // a range of dates: every one valid; consecutive dates vary; every template and many clubs used
  const t0 = Date.UTC(2026, 0, 1), N = 3 * 366, bad = [], kinds = new Set(), homes = new Set(), aways = new Set();
  let prev = null, repeats = 0, built = 0;
  const edits = T.defaultEdits();
  for (let d = 0; d < N; d++) {
    const date = L.utcDate(t0 + d * 86400000), c = L.dailyChallenge(date);
    const why = [];
    if (!c) { bad.push(date + ' null'); continue; }
    if (!(c.home !== c.away && c.home >= 0 && c.home < 16 && c.away >= 0 && c.away < 16)) why.push('clubs');
    if (!(c.level >= 0 && c.level <= 4)) why.push('level');
    if (!WEATHER.includes(c.weather) || !TIMES.includes(c.time)) why.push('weather');
    if (!c.start || !(c.start.time > 0 && c.start.time <= MATCH.halfSeconds) || c.start.half !== 2) why.push('start');
    if (c.brief.some((s) => s.length > 60 || !FONT.test(s)) || c.lines.some((s) => s.length > 34 || !FONT.test(s)) || c.date !== date) why.push('text');
    if (why.length) bad.push(date + ':' + why.join('/'));
    if (prev && same({ ...prev, name: '', date: '' }, { ...c, name: '', date: '' })) repeats++;
    prev = c;
    kinds.add(kindOf(c)); homes.add(c.home); aways.add(c.away);
    if (d % 30 === 0) {
      const spec = L.challengeSpec(c, edits, d + 1);
      const o = L.challengeOpts(c, spec, makeInputSlot(), true);
      o.weather = conditions(c.weather, c.time, d + 1);
      const m = createMatch(o);
      if (m.score[0] === c.start.score[0] && m.score[1] === c.start.score[1] && m.half === 2) built++;
    }
  }
  check('daily-range', bad.length === 0 && repeats === 0 && homes.size === 16 && aways.size === 16 && L.DAILY_KINDS.every((k) => kinds.has(k)) && built === Math.ceil(N / 30),
    `${N} consecutive dates from 2026-01-01: all valid (two clubs, a level, weather, a second-half start, text that fits), no two days in a row the same, all ${L.DAILY_KINDS.length} templates and all 16 clubs on each side used, createMatch builds a sample of ${built}${bad.length ? ': bad ' + bad.slice(0, 5).join(', ') : ''}`);
  const nul = ['', 'x', '2026-02-29', '2026-13-01', '2026-00-10', '1999-12-31', '2200-01-01', '2026-1-01', null, 20261204].map((s) => L.dailyChallenge(s));
  check('daily-dates', nul.every((x) => x === null) && L.validDate('2028-02-29') && !L.validDate('2026-02-29') && L.utcDate(Date.UTC(2026, 11, 4, 23, 59)) === '2026-12-04' &&
    L.utcDate(Date.UTC(2026, 11, 5, 0, 0)) === '2026-12-05',
    'a bad date (not a real calendar date, outside 2000..2199, not YYYY-MM-DD) has no daily; utcDate turns at UTC midnight');
}
function kindOf(c) {
  const r = c.rules.map((x) => x.k + x.n).join(',');
  if (r === 'scored1,scored2,scored3') return 'rush';
  if (r === 'margin1,conceded0,scored2') return 'ahead';
  if (r === 'margin1,margin2,margin3') return 'level';
  return c.minute === 45 ? 'comeback' : 'behind';
}

// ---- records ---------------------------------------------------------------------------------------
{
  const r = R.defaultRecords();
  const d0 = same(r.challenges, { stars: {}, daily: { date: '', best: 0 } });
  const a1 = R.recordChallenge(r, 'late-show', 2), a2 = R.recordChallenge(r, 'late-show', 1), a3 = R.recordChallenge(r, 'late-show', 3);
  const a4 = R.recordChallenge(r, 'goal-rush', 0);
  const j1 = [R.recordChallenge(r, 'nope', 2), R.recordChallenge(r, 'late-show', 4), R.recordChallenge(r, 'late-show', 1.5), R.recordChallenge(r, 'late-show', '3'),
    R.recordChallenge(r, 'daily', 2), R.recordChallenge(r, 'daily', 2, '2026-02-30')];
  check('records-better', d0 && a1.best && !a2.best && a3.best && !a4.best && r.challenges.stars['late-show'] === 3 && !('goal-rush' in r.challenges.stars) &&
    j1.every((x) => !x.best && x.newAchievements.length === 0) && R.challengeStars(r, 'late-show') === 3 && R.challengeStars(r, 'goal-rush') === 0 && same(r.ach, ['challenger']),
    `defaults empty; only a better result is stored (2, then 1 kept at 2, then 3); 0 stars stores nothing; junk (unknown id, 4, 1.5, '3', a daily without a real date) changes nothing: ${JSON.stringify(r.challenges)}`);
  const d = R.defaultRecords();
  const b1 = R.recordChallenge(d, 'daily', 1, '2026-12-04'), b2 = R.recordChallenge(d, 'daily', 2, '2026-12-04'), b3 = R.recordChallenge(d, 'daily', 1, '2026-12-04');
  const after4 = JSON.parse(JSON.stringify(d.challenges.daily));
  const b4 = R.recordChallenge(d, 'daily', 1, '2026-12-05'), after5 = JSON.parse(JSON.stringify(d.challenges.daily));
  const b5 = R.recordChallenge(d, 'daily', 3, '2026-12-04');
  check('records-daily', b1.best && b2.best && !b3.best && same(after4, { date: '2026-12-04', best: 2 }) && b4.best && same(after5, { date: '2026-12-05', best: 1 }) &&
    !b5.best && same(d.challenges.daily, { date: '2026-12-05', best: 1 }) && R.dailyBest(d, '2026-12-05') === 1 && R.dailyBest(d, '2026-12-04') === 0 && d.ach.length === 0,
    'the day\'s best kept (1, 2, then 1 kept at 2); a new day replaces it (1 on the 5th); an older day\'s result is ignored; dailyBest is 0 for another day');
  // old saves, strict refusals
  const full = R.defaultRecords();
  R.recordChallenge(full, 'snow-derby', 2); R.recordChallenge(full, 'daily', 1, '2026-12-04');
  const text = R.encodeRecords(full);
  const old = JSON.parse(text); delete old.challenges;
  const dec = R.decodeRecords(JSON.stringify(old));
  const mut = (f) => { const e = JSON.parse(text); f(e); return R.decodeRecords(JSON.stringify(e)); };
  const bad = [
    mut((e) => { e.challenges.stars.nope = 1; }), mut((e) => { e.challenges.stars.daily = 1; }), mut((e) => { e.challenges.stars['snow-derby'] = 0; }),
    mut((e) => { e.challenges.stars['snow-derby'] = 4; }), mut((e) => { e.challenges.stars['snow-derby'] = 1.5; }), mut((e) => { e.challenges.stars['snow-derby'] = '2'; }),
    mut((e) => { e.challenges.stars = []; }), mut((e) => { e.challenges.daily.date = '2026-02-30'; }), mut((e) => { e.challenges.daily.date = 'today'; }),
    mut((e) => { e.challenges.daily.best = 4; }), mut((e) => { e.challenges.daily = { date: '', best: 2 }; }), mut((e) => { e.challenges.daily.extra = 1; }),
    mut((e) => { e.challenges.extra = {}; }), mut((e) => { delete e.challenges.daily; }), mut((e) => { e.challenges = null; }),
  ];
  const rt = R.decodeRecords(text);
  check('records-decode', dec !== null && same(dec.challenges, { stars: {}, daily: { date: '', best: 0 } }) && bad.every((x) => x === null) && rt !== null && same(rt.challenges, full.challenges),
    `a save from before challenges loads with none played; ${bad.filter((x) => x === null).length}/${bad.length} bad challenge fields refused (unknown id, out of range, a bad date, extra keys); round trip keeps them`);
  // a challenge is never a match in the records
  const m = R.defaultRecords();
  const before = JSON.stringify({ ...m, challenges: null, ach: null });
  R.recordChallenge(m, 'in-the-cage', 3); R.recordChallenge(m, 'daily', 2, '2026-12-04');
  check('records-no-match', JSON.stringify({ ...m, challenges: null, ach: null }) === before && same(m.ach, ['challenger']),
    'recording a challenge changes no match record (modes, runs, clean sheets, scorers, bests): only its stars and CHALLENGER');
}

// ---- the engine's opt-in start -------------------------------------------------------------------
{
  const base = (start) => {
    const o = { mode: '1p', difficulty: 'normal', seed: 4711, ctrl0: makeInputSlot(), ctrl1: null, feel: true };
    if (start !== undefined) o.start = start;
    return createMatch(o);
  };
  const m0 = base(), m1 = base({ score: [1, 2], half: 1, time: 40 }), m2 = base({ score: [0, 1], half: 2, time: 50 });
  const m3 = base({ score: [3, 3], half: 2, time: MATCH.halfSeconds });
  check('start-fields', m1.score[0] === 1 && m1.score[1] === 2 && m1.half === 1 && m1.time === 40 && m1.halfSeconds === MATCH.halfSeconds && m1.glog.n === 0 &&
    m1.teams[0].side === m0.teams[0].side && m1.kickoffTeam === m0.kickoffTeam && m1.state === ST.KICKOFF &&
    m2.half === 2 && m2.time === 50 && m2.teams[0].side === -m0.teams[0].side && m2.teams[1].side === -m0.teams[1].side && m2.kickoffTeam === 1 - m0.firstKick &&
    m3.time === MATCH.halfSeconds && m3.half === 2 && m0.half === 1 && m0.time === MATCH.halfSeconds && m0.score[0] === 0 && m0.score[1] === 0,
    `score, half, clock (halfSeconds unchanged); half 2: ends swapped, the other side kicks off (as at half time): sides ${m0.teams[0].side}/${m2.teams[0].side}, kick-off ${m0.kickoffTeam}/${m2.kickoffTeam}`);
  // identical when absent or null
  const runHash = (m) => { const h = []; for (let i = 0; i < 4000; i++) { stepMatch(m); if (i % 500 === 0) h.push(m.ball.x, m.ball.y, m.players[3].x, m.score[0], m.score[1], m.time); } return h.join(','); };
  const hA = runHash(base()), hB = runHash(base(null)), hC = runHash(base(undefined));
  check('start-off', hA === hB && hA === hC, 'without start (absent, null or undefined) the match runs exactly the same');
  // bad values throw
  const badStarts = [{ score: [-1, 0], half: 1, time: 10 }, { score: [1.5, 0], half: 1, time: 10 }, { score: [1], half: 1, time: 10 }, { score: 'x', half: 1, time: 10 },
    { score: [100, 0], half: 1, time: 10 }, { score: [0, 0], half: 3, time: 10 }, { score: [0, 0], half: 2, time: 0 }, { score: [0, 0], half: 2, time: 91 },
    { score: [0, 0], half: 2, time: NaN }, { score: [0, 0], half: '2', time: 10 }];
  let threw = 0;
  for (const s of badStarts) { try { base(s); } catch (e) { threw++; } }
  check('start-bad', threw === badStarts.length, `${threw}/${badStarts.length} bad start values refused (createMatch throws)`);
  // a goal after a 65th-minute start: the score goes on from the start, the log's minute reads right
  const m = base({ score: [0, 1], half: 2, time: 50 });
  let g = 0;
  while (m.state !== ST.PLAY && g++ < 600) stepMatch(m);
  const t0 = m.teams[0], b = m.ball, p = t0.players[3], gx = oppGoalX(t0);
  const k = m.teams[1].players[0]; k.kickCd = 3; k.y = k.py = FIELD.cy - 45;
  b.owner = null; b.x = b.px = gx - t0.side * 40; b.y = b.py = FIELD.cy; b.z = 0; b.vx = t0.side * 300; b.vy = 0; b.vz = 0; b.spin = 0;
  b.out = false; b.inGoal = 0; b.lastTouch = p; t0.lastTouch = p; b.shotId++;
  g = 0;
  while (m.state !== ST.GOAL && g++ < 240) stepMatch(m);
  const min = m.glog.min[0];
  check('start-goal', m.state === ST.GOAL && m.score[0] === 1 && m.score[1] === 1 && m.glog.n === 1 && m.glog.team[0] === 0 && min >= 66 && min <= 67,
    `a goal soon after a 0-1, 65th-minute start: ${m.score[0]}-${m.score[1]}, one log entry, minute ${min}`);
  // the stars if it ended now (liveStars, the HUD's) match starsFor at the end of every bot game below
}

// ---- a player sitting out, in a real match -------------------------------------------------------
{
  // DOWN TO FOUR as it is (the second half: the CPU kicks off), and the same four against five
  // over a whole match (your kick-off first, and after every goal against you)
  const c4 = L.challengeById('down-to-four'), whole = { ...c4, start: null, minute: 0 };
  let ticks = 0, selected = 0, owned = 0, touched = 0, moved = 0, scored = 0, restarts = 0, kickoffs = 0, kickTaker = 0;
  const out = [];
  for (const seed of [11, 22, 33, 44, 55, 66]) {
    let prevState = -1;
    const r = playChallenge(seed > 33 ? whole : c4, seed, {
      trace(m) {
        const t = m.teams[0], off = t.players[L.OFF_PLAYER];
        ticks++;
        if (t.selected === L.OFF_PLAYER) selected++;
        if (m.ball.owner === off) owned++;
        if (m.ball.lastTouch === off || t.lastTouch === off) touched++;
        if (off.x !== -400 || off.y !== -400 || !off.off) moved++;
        // a restart: out of a dead ball or a kick-off into play (the taker on the ball then)
        if (m.state === ST.PLAY && (prevState === ST.DEAD || prevState === ST.KICKOFF)) {
          restarts++;
          if (prevState === ST.KICKOFF && m.kickoffTeam === 0) kickoffs++;
          if (m.ball.owner === off || m.ball.lastTouch === off) kickTaker++;
        }
        prevState = m.state;
      },
    });
    for (let i = 0; i < r.m.glog.n; i++) if (r.m.glog.team[i] === 0 && !r.m.glog.og[i] && r.m.glog.scorer[i] === L.OFF_PLAYER) scored++;
    out.push(`${r.end.score[0]}-${r.end.score[1]}`);
  }
  check('off-player', ticks > 20000 && selected === 0 && owned === 0 && touched === 0 && moved === 0 && scored === 0 && kickTaker === 0 && restarts > 6 && kickoffs >= 3,
    `four against five, 6 bot games (3 DOWN TO FOUR, 3 whole matches: ${out.join(', ')}; ${ticks} ticks, ${restarts} restarts, ${kickoffs} of them your kick-offs): the player sitting out is never selected, never on the ball or its last toucher, never scores, never takes a kick-off or a restart, and stays parked off the pitch after every tick (ticks where he was: selected ${selected}, on the ball ${owned}, touched it ${touched}, not parked ${moved}, took a restart ${kickTaker}; goals ${scored})`);
}

// ---- the CPU bot: star rates in every scenario ------------------------------------------------------
const rateRows = [];
{
  const N = 60;
  const bad = [];
  let mism = 0, games = 0;
  for (const c of L.CHALLENGES) {
    const h = [0, 0, 0, 0];
    let so = 0;
    for (let i = 0; i < N; i++) {
      const r = playChallenge(c, 1000 + i * 7919);
      h[r.stars]++; games++;
      if (r.end.shootout) so++;
      if (L.liveStars(c, r.m) !== r.stars) mism++;
    }
    const r1 = pct(N - h[0], N), r2 = pct(h[2] + h[3], N), r3 = pct(h[3], N);
    rateRows.push(`${c.name.padEnd(15)} 1+ ${String(r1).padStart(3)}%  2+ ${String(r2).padStart(3)}%  3 ${String(r3).padStart(3)}%${c.pens ? `  (${so}/${N} to a shoot-out)` : ''}`);
    if (r1 < 30 || r3 > 50) bad.push(`${c.id} ${r1}/${r3}`);
  }
  for (const row of rateRows) console.log('      ' + row);
  check('bot-rates', bad.length === 0 && mism === 0,
    `the CPU bot over ${N} seeds in each of the 12: 1 star in at least 30% of games, 3 stars in at most half (fair, and hard at the top); liveStars equals starsFor at the end of all ${games}${bad.length ? ': bad ' + bad.join(', ') : ''}`);
}

// ---- the CPU bot: the daily over a range of dates ------------------------------------------------------
{
  const D = 120, N = 20, t0 = Date.UTC(2026, 11, 1);   // 20 games a day: 10 could all miss on a 40% day
  const byKind = {}, zero = [];
  let worst = { r: 2, date: '' };
  for (let d = 0; d < D; d++) {
    const date = L.utcDate(t0 + d * 86400000), c = L.dailyChallenge(date);
    let one = 0;
    for (let i = 0; i < N; i++) if (playChallenge(c, 2000 + i * 7919).stars >= 1) one++;
    const k = kindOf(c), b = byKind[k] || (byKind[k] = { n: 0, one: 0, min: N });
    b.n++; b.one += one; if (one < b.min) b.min = one;
    if (one === 0) zero.push(date);
    if (one / N < worst.r) worst = { r: one / N, date, c };
  }
  const rows = Object.entries(byKind).map(([k, b]) => `${k} ${b.n} days ${pct(b.one, b.n * N)}% (lowest ${pct(b.min, N)}%)`);
  check('bot-daily', zero.length === 0,
    `${D} daily challenges from 2026-12-01, ${N} bot games each: every day reached 1 star (${rows.join('; ')}; hardest ${worst.date}, ${TEAM_CLUBS[worst.c.home].code} v ${TEAM_CLUBS[worst.c.away].code} ${T.LEVELS[worst.c.level].name}, ${pct(worst.r * N, N)}%)${zero.length ? ': no star on ' + zero.join(', ') : ''}`);
}

console.log(`\n${failed ? 'FAILED' : 'OK'}: ${passed} passed, ${failed} failed (${((Date.now() - T0) / 1000).toFixed(1)}s)`);
process.exit(failed ? 1 : 0);
