// Moments checks (src/moments/logic.js and save.js, docs/specs/phase8-2-moments.md): the eleven
// scenes as data, every scene played in a real engine match through player 1's input slot by
// scripted players (tools/moments_bots.mjs): a planned player gets 3 stars in every scene, an idle
// one none in a scoring scene, a clumsy one (late, off target, half the charge) a star in every
// scene of chapter 1, and a "shoot at once" player is reported scene by scene (it must win none); the
// judge on made-up end states; the opening freeze; the locks; the save decoder, fuzzed.
// The daily moment: three years of days as data (the same scene for a date, words in their room, every
// kind, none twice running), each day played by a planned player (a star in 5 seeds of 8 at least), an
// idle and a "shoot at once" one; its part of the save and the day streak.
//   node tools/moments_test.mjs
// Deterministic (fixed seeds). One PASS/FAIL line per check; exits non-zero on any failure.

import { makeInputSlot, stepMatch } from '../src/sim/match.js';
import { DT } from '../src/config.js';
import { CLUB_N } from '../src/teams/data.js';
import { LEVELS } from '../src/teams/teams.js';
import { WEATHER, TIMES } from '../src/weather.js';
import * as L from '../src/moments/logic.js';
import * as S from '../src/moments/save.js';
import { play, setup, BOTS } from './moments_bots.mjs';

const T0 = Date.now();
let failed = 0, passed = 0;
function check(id, okv, msg) {
  if (okv) passed++; else failed++;
  console.log(`${okv ? 'PASS' : 'FAIL'}  (${id}) ${msg}`);
}
const same = (a, b) => JSON.stringify(a) === JSON.stringify(b);
const FONT = /^[A-Z0-9 .,'!?:()/+%&-]*$/;
const SEEDS = (n) => Array.from({ length: n }, (_, i) => (i + 1) * 7919);
const M = L.MOMENTS;

// ---- the eleven: data ---------------------------------------------------------------------------
{
  const bad = [];
  for (const sc of M) {
    const why = [];
    if (!/^[a-z0-9-]+$/.test(sc.id)) why.push('id');
    if (sc.name.length < 1 || sc.name.length > 15 || !FONT.test(sc.name)) why.push('name');
    // the brief's lines fit the 400 px menu (64 chars), the result panel's targets 31, the HUD's 10
    if (sc.brief.length !== 2 || sc.brief.some((s) => s.length > 60 || !FONT.test(s))) why.push('brief');
    if (sc.goals.length !== 3 || sc.goals.some((g) => g[0].length > 31 || g[1].length > 10 || !FONT.test(g[0]) || !FONT.test(g[1]))) why.push('goals');
    if (sc.rules.length !== 3) why.push('rules');
    if (!(sc.home >= 0 && sc.home < CLUB_N && sc.away >= 0 && sc.away < CLUB_N && sc.home !== sc.away)) why.push('clubs');   // (clubs, never a country)
    if (!(sc.level >= 0 && sc.level < LEVELS.length)) why.push('level');
    if (!WEATHER.includes(sc.weather) || !TIMES.includes(sc.time)) why.push('weather');
    if (!(sc.secs >= 10 && sc.secs <= 20)) why.push('secs');
    if (!sc.pen) {
      const hero = sc.players.filter((p) => p[0] === 0 && p[1] === 3);
      if (hero.length !== 1) why.push('hero');
      if (!sc.ball || !sc.players.some((p) => p[0] === sc.ball[0] && p[1] === sc.ball[1])) why.push('ball');
      const keys = sc.players.map((p) => p[0] * 5 + p[1]);
      if (new Set(keys).size !== keys.length) why.push('twice');
    }
    for (let k = 0; k < 3; k++) if (!L.ruleMet(sc.rules[k], Object.assign(L.newEnd(), allTrue()))) why.push('rule ' + k);
    if (L.hintFor(sc, 0).length > 60 || L.hintFor(sc, 1).length > 60 || L.hintFor(sc, 2).length > 60) why.push('hint');
    if (why.length) bad.push(sc.id + ': ' + why.join(','));
  }
  check('data', M.length === 11 && new Set(L.MOMENT_IDS).size === 11 && L.CHAPTERS.length === 3 &&
    same(M.map((sc) => sc.chapter), [0, 0, 0, 1, 1, 1, 1, 2, 2, 2, 2]) && bad.length === 0,
    `11 scenes in 3 chapters (3 + 4 + 4), ids unique, words in the font and in their room, 10-20 s, the hero (slot 3) in every scene${bad.length ? ': ' + bad.join(' | ') : ''}`);
}
// an end record where every rule is met (each rule's own field)
function allTrue() {
  return { goal: true, t: 1, passes: 0, passOk: 1, oneTwo: true, fromOneTwo: true, chip: true, charged: true, far: true, through: true,
    assist: true, firstTime: true, dist: 500, shots: 1, survived: true, onTarget: 0, won: true, wonMe: true, mateAssist: true, corner: true, power: 1 };
}

// ---- the judge, on made-up end states -------------------------------------------------------------
{
  const e = (o) => Object.assign(L.newEnd(), o);
  const by = (id) => L.momentById(id);
  const cases = [
    ['win-it-back', { goal: true, t: 7.9 }, 3], ['win-it-back', { goal: true, t: 10 }, 2], ['win-it-back', { goal: true, t: 13 }, 1], ['win-it-back', {}, 0],
    ['one-on-one', { goal: true, t: 11, passes: 0 }, 1], ['one-on-one', { goal: true, t: 6, passes: 1 }, 2], ['one-on-one', { goal: true, t: 6 }, 3],
    ['give-and-go', { oneTwo: true }, 1], ['give-and-go', { goal: true }, 0], ['give-and-go', { oneTwo: true, goal: true }, 2],
    ['give-and-go', { oneTwo: true, goal: true, fromOneTwo: true }, 3],
    ['over-the-top', { goal: true, t: 2 }, 1], ['over-the-top', { goal: true, chip: true, t: 5 }, 2], ['over-the-top', { goal: true, chip: true, t: 3 }, 3],
    ['round-the-block', { goal: true, far: true }, 1], ['round-the-block', { goal: true, charged: true, far: true }, 3],
    ['thread-it', { through: true }, 1], ['thread-it', { through: true, goal: true, assist: true }, 2], ['thread-it', { through: true, goal: true, assist: true, firstTime: true }, 3],
    ['thread-it', { goal: true, assist: true, firstTime: true }, 0],
    ['two-on-one', { goal: true, t: 5 }, 1], ['two-on-one', { goal: true, passOk: 1, t: 7 }, 2], ['two-on-one', { goal: true, passOk: 1, t: 5 }, 3],
    ['from-distance', { goal: true, dist: 100, shots: 1 }, 1], ['from-distance', { goal: true, dist: 130, shots: 2 }, 2], ['from-distance', { goal: true, dist: 130, shots: 1 }, 3],
    ['hold-out', { survived: true, onTarget: 1 }, 1], ['hold-out', { survived: true, won: true }, 2], ['hold-out', { survived: true, won: true, wonMe: true }, 3],
    ['hold-out', { against: true, survived: false, wonMe: true }, 0],
    ['last-kick', { goal: true, t: 9 }, 1], ['last-kick', { goal: true, t: 7 }, 2], ['last-kick', { goal: true, t: 7, mateAssist: true }, 3], ['last-kick', { goal: true, t: 7, chip: true }, 3],
    ['the-final', { goal: true, power: 0.9 }, 1], ['the-final', { goal: true, corner: true, power: 0.7 }, 2], ['the-final', { goal: true, corner: true, power: 0.8 }, 3],
  ];
  const wrong = cases.filter(([id, o, n]) => L.judge(by(id), e(o)) !== n).map(([id, o, n]) => `${id} ${JSON.stringify(o)} -> ${L.judge(by(id), e(o))} (want ${n})`);
  check('judge', wrong.length === 0, `${cases.length} made-up end states judged right, stars cumulative (a later rule without the earlier ones is no star)${wrong.length ? ': ' + wrong.join(' | ') : ''}`);
}

// ---- the opening freeze ---------------------------------------------------------------------------
{
  const { m, s } = setup(M[0], 7919, makeInputSlot());
  const x0 = m.ball.x, t0 = m.time;
  let n = 0;
  while (L.frozen(s)) { L.tickMoment(s, m); n++; }
  const held = m.ball.x === x0 && s.t === 0 && s.left === M[0].secs;
  for (let i = 0; i < 10; i++) { stepMatch(m); L.tickMoment(s, m); }
  check('freeze', Math.abs(n * DT - L.FREEZE) < DT + 1e-9 && held && s.t > 0 && m.time === t0 && !s.over,
    `the opening picture holds ${(n * DT).toFixed(2)} s (FREEZE ${L.FREEZE}), nothing moves and no time runs; then the scene's clock runs (the match clock never does)`);
}

// ---- the scripted players -------------------------------------------------------------------------
const rows = [];
{
  const N = 8, seeds = SEEDS(N);
  const res = { good: [], idle: [], clumsy: [], rush: [] };
  for (let i = 0; i < M.length; i++) {
    for (const b of Object.keys(res)) {
      const n = b === 'idle' ? 4 : N;
      res[b].push(seeds.slice(0, n).map((sd) => play(M[i], sd, BOTS[b](i)).stars));
    }
  }
  const three = (a) => a.filter((x) => x === 3).length;
  const median = (a) => [...a].sort((x, y) => x - y)[a.length >> 1];
  for (let i = 0; i < M.length; i++) {
    rows.push(`${String(i + 1).padStart(2)} ${M[i].name.padEnd(16)} good 3* ${three(res.good[i])}/${N}   clumsy ${res.clumsy[i].join('')}   rush ${res.rush[i].join('')}   idle ${res.idle[i].join('')}`);
  }
  console.log('  stars per seed (8 seeds; idle 4):\n  ' + rows.join('\n  '));
  const noThree = M.filter((sc, i) => three(res.good[i]) === 0).map((sc) => sc.name);
  check('good', noThree.length === 0, `a planned player gets 3 stars in every scene (rates: ${M.map((sc, i) => three(res.good[i])).join(' ')} of ${N})${noThree.length ? ': none in ' + noThree.join(', ') : ''}`);
  const weak = M.filter((sc, i) => three(res.good[i]) < 3).map((sc) => sc.name);
  check('good-rate', weak.length === 0, `... in at least 3 of ${N} seeds each${weak.length ? ': fewer in ' + weak.join(', ') : ''}`);
  const idleWon = M.filter((sc, i) => sc.kind !== 'defend' && res.idle[i].some((x) => x > 0)).map((sc) => sc.name);
  check('idle', idleWon.length === 0, `touching nothing wins no star in any scoring scene${idleWon.length ? ': stars in ' + idleWon.join(', ') : ''}`);
  // (each park scene opens the next, so a beginner needs a star in all of them)
  const park = M.map((sc, i) => i).filter((i) => M[i].chapter === 0), ch1 = park.filter((i) => median(res.clumsy[i]) >= 1).length;
  check('clumsy', ch1 === park.length, `a clumsy player (1.5 s late, 14 px off target, half the charge) gets a star in ${ch1} of the ${park.length} park scenes (most of seeds)`);
  const trick = M.filter((sc, i) => three(res.rush[i]) > N / 4).map((sc) => sc.name);
  check('rush', trick.length === 0, `"shoot at once" wins no scene with 3 stars (at most 2 seeds of 8; 3 stars: ${M.map((sc, i) => three(res.rush[i])).join(' ')} of ${N})${trick.length ? ': too often in ' + trick.join(', ') : ''}`);
  // the same seed plays the same way
  const ti = L.momentIndex('thread-it');
  const a = play(M[ti], 7919, BOTS.good(ti)), b = play(M[ti], 7919, BOTS.good(ti));
  check('replay', a.stars === b.stars && a.ticks === b.ticks && same(a.e, b.e), 'a scene played twice with the same seed and player ends the same, tick for tick');
}

// ---- the end record in a real scene: what a goal was ----------------------------------------------
{
  const by = (id, sd, bot) => { const i = L.momentIndex(id); return play(M[i], sd, BOTS[bot](i)); };
  // (THREAD IT at the second seed: at the first the keeper saves the mate's shot, so there is no assist)
  const ot = by('over-the-top', 7919, 'good'), ti = by('thread-it', 2 * 7919, 'good'), gg = by('give-and-go', 7919, 'good');
  check('end-kinds', ot.e.chip && ot.why === L.END.GOAL && ti.e.through && ti.e.assist && ti.e.firstTime && gg.e.oneTwo && gg.e.fromOneTwo,
    `read from the match: OVER THE TOP's goal a chip, THREAD IT's a through-ball and a first-time assist, GIVE AND GO's from the one-two`);
  const idle = by('give-and-go', 7919, 'idle'), pen = by('the-final', 7919, 'idle');
  check('end-ways', idle.why === L.END.LOST && pen.why === L.END.TIME && pen.t >= L.momentById('the-final').secs - 1e-6 && idle.t < L.momentById('give-and-go').secs,
    `left alone, GIVE AND GO ends when they have the ball ${L.LOSE_TIME} s (${idle.t.toFixed(1)} s); THE FINAL's penalty not taken ends at time up`);
}

// ---- what is seen is what counts: nothing goes into a net after the scene has ended ----------------
// (A keeper's catch used to be let go with the shot's pace still on the ball: SAVED!, and then the
// ball rolled into his net.) Every scene, three players, 8 seeds: the scene over without a goal,
// play goes on for 4 s as on the screen, and the ball is never in either net. And a shot struck
// just before time is up is played out: the scene does not end at TIME UP with the ball in the air.
{
  const { FIELD, GOAL } = await import('../src/config.js');
  const inNet = (b) => Math.abs(b.y - FIELD.cy) < GOAL.half && (b.x > FIELD.x1 + 2 || b.x < FIELD.x0 - 2);
  let runs = 0; const late = [];
  for (let i = 0; i < M.length; i++) {
    for (const bn of ['good', 'clumsy', 'rush']) {
      for (const sd of SEEDS(8)) {
        const r = play(M[i], sd, BOTS[bn](i));
        runs++;
        if (r.why === L.END.GOAL || r.why === L.END.CONCEDED) continue;
        let hit = false;
        for (let k = 0; k < 240 && !hit; k++) { stepMatch(r.m); L.tickMoment(r.s, r.m); hit = inNet(r.m.ball); }
        if (hit) late.push(`${M[i].id}/${bn}/${sd}: ${L.END_WORD[r.why]}`);
      }
    }
  }
  check('late-goal', late.length === 0, `${runs} scenes played: none ends without a goal and then sees the ball go into a net${late.length ? ' - ' + late.slice(0, 6).join(', ') : ''}`);
  // the buzzer: FROM DISTANCE with 0.45 s left, a shot held 0.3 s and let go: in the air at time up
  const fd = M[L.momentIndex('from-distance')], slot = makeInputSlot();
  const { m, s } = setup(fd, 7919, slot);
  while (L.frozen(s)) L.tickMoment(s, m);
  s.t = fd.secs - 0.45;
  let k = 0, air = false, endT = -1;
  while (!s.over && k < 600) {
    slot.mx = 1; slot.my = -0.3; slot.shoot = k < 18; slot.shootPressed = k === 0;
    stepMatch(m); L.tickMoment(s, m); k++;
    if (!s.over && s.t > fd.secs + 1e-6 && m.ball.owner === null) air = true;
  }
  endT = s.t;
  let hit = false;
  if (s.why !== L.END.GOAL) for (let j = 0; j < 240 && !hit; j++) { stepMatch(m); L.tickMoment(s, m); hit = inNet(m.ball); }
  check('buzzer', s.over && air && endT > fd.secs && endT < fd.secs + L.SHOT_WAIT + 1e-6 && s.why !== L.END.TIME && !hit,
    `a shot in the air at time up is played out (ended ${L.END_WORD[s.why]} ${(endT - fd.secs).toFixed(2)} s after the clock, ${L.SHOT_WAIT} s at most), and nothing goes in after the word`);
}

// ---- locks ------------------------------------------------------------------------------------------
{
  const n = M.length, b = new Uint8Array(n);
  const open0 = M.map((sc, i) => L.unlocked(b, i));
  b[0] = 1; b[1] = 0; b[2] = 3;
  const open1 = M.map((sc, i) => L.unlocked(b, i));
  check('locks', same(open0, [true].concat(Array(n - 1).fill(false))) && same(open1.slice(0, 5), [true, true, false, true, false]) && !L.unlocked(b, n) && !L.unlocked(b, -1),
    'the first scene is always open; a star in a scene opens the next; nothing else');
}

// ---- the save --------------------------------------------------------------------------------------
{
  const mem = () => { const m = new Map(); return { m, getItem: (k) => (m.has(k) ? m.get(k) : null), setItem: (k, v) => { m.set(k, String(v)); }, removeItem: (k) => m.delete(k) }; };
  const st = mem();
  const best = new Uint8Array(M.length); best[0] = 3; best[1] = 1; best[M.length - 1] = 2;
  const w = S.saveBest(st, best);
  const back = S.loadBest(st);
  const text = st.m.get(S.MOMENTS_KEY);
  check('save', w && same([...back], [...best]) && same(JSON.parse(text), { v: 1, stars: { 'one-on-one': 3, 'give-and-go': 1, 'the-final': 2 } }) &&
    S.totalStars(back) === 6 && S.momentsSum(S.decodeMoments(text)) === '6/33 STARS' && S.MOMENTS_KEY === 'floodlight-fives.moments.v1',
    `round trip under ${S.MOMENTS_KEY}: ${text}`);
  const refused = ['', 'x', 'null', '[]', '1', '{}', '{"v":2,"stars":{}}', '{"v":1}', '{"v":1,"stars":[]}', '{"v":1,"stars":{"nope":1}}',
    '{"v":1,"stars":{"one-on-one":0}}', '{"v":1,"stars":{"one-on-one":4}}', '{"v":1,"stars":{"one-on-one":1.5}}', '{"v":1,"stars":{"one-on-one":"2"}}',
    '{"v":1,"stars":{},"x":1}', '{"v":"1","stars":{}}', 'x'.repeat(3000)];
  const let_ = refused.filter((t) => S.decodeMoments(t) !== null);
  const thrower = { getItem() { throw new Error('blocked'); }, setItem() { throw new Error('blocked'); } };
  const dam = mem(); dam.setItem(S.MOMENTS_KEY, '{"v":1,"stars":{"one-on-one":9}}');
  check('save-refusals', let_.length === 0 && S.decodeMoments(undefined) === null && S.decodeMoments(42) === null && same(JSON.parse(JSON.stringify(S.decodeMoments('{"v":1,"stars":{}}'))), { v: 1, stars: {} }) &&
    S.loadBest(thrower).every((x) => x === 0) && S.loadBest(dam).every((x) => x === 0) && S.loadBest(null).every((x) => x === 0) && S.saveBest(thrower, best) === false && S.saveBest(null, best) === false,
    `strict: ${refused.length} damaged texts refused; damaged, blocked or no storage loads as no stars and never throws${let_.length ? ': let through ' + let_.join(' | ') : ''}`);
  // a save from when FIRST TOUCH was the first scene: its stars are dropped, the others load
  const old = mem(); old.setItem(S.MOMENTS_KEY, '{"v":1,"stars":{"first-touch":3,"one-on-one":2,"thread-it":1}}');
  const ob = S.loadBest(old), od = S.decodeMoments(old.getItem(S.MOMENTS_KEY));
  S.saveBest(old, ob);
  check('save-old', ob[0] === 2 && ob[L.momentIndex('thread-it')] === 1 && S.totalStars(ob) === 3 && od !== null && S.momentsSum(od) === '3/33 STARS' &&
    same(JSON.parse(old.getItem(S.MOMENTS_KEY)), { v: 1, stars: { 'one-on-one': 2, 'thread-it': 1 } }),
    `an older save that names FIRST TOUCH loads without it, its other stars intact (${od === null ? 'refused' : S.momentsSum(od)}), and the next save leaves it out`);
  let seed = 77, bad = 0, ok = 0;
  const rnd = () => (seed = (Math.imul(seed, 1103515245) + 12345) & 0x7fffffff) / 0x7fffffff;
  for (let i = 0; i < 3000; i++) {
    const a = text.split('');
    const n = 1 + Math.floor(rnd() * 3);
    for (let j = 0; j < n; j++) a[Math.floor(rnd() * a.length)] = String.fromCharCode(32 + Math.floor(rnd() * 95));
    try {
      const d = S.decodeMoments(a.join(''));
      if (d !== null) {
        ok++;
        for (const [id, v] of Object.entries(d.stars)) if (!L.MOMENT_IDS.includes(id) || !Number.isInteger(v) || v < 1 || v > 3) bad++;
        if (Object.keys(d).length !== 2 || d.v !== 1) bad++;
      }
    } catch (e) { bad++; }
  }
  check('save-fuzz', bad === 0, `3000 mutated saves never throw and never pass a bad value (${ok} still valid)`);
}

// ---- the daily moment: data -------------------------------------------------------------------------
const DAY = 86400000, FROM = Date.UTC(2026, 11, 30);
const dates = (n) => Array.from({ length: n }, (_, i) => L.utcDate(FROM + i * DAY));
{
  const { FIELD } = await import('../src/config.js');
  const KNOWN = ['goal', 'within', 'noPass', 'oneTwo', 'goalOneTwo', 'chip', 'charged', 'far', 'through', 'assist', 'firstTime', 'passed', 'dist',
    'firstShot', 'survive', 'noOnTarget', 'won', 'mateOrChip', 'corner', 'power'];
  const D = dates(1100), bad = [], seen = {}, sides = new Set(), times = new Set();
  let twice = 0, prev = '';
  for (const date of D) {
    const sc = L.dailyMoment(date), why = [], k = L.dailyKind(date);
    if (!same(sc, L.dailyMoment(date))) why.push('not the same twice');
    if (sc.id !== L.DAILY_ID || sc.date !== date || sc.chapter !== -1 || !L.DAILY_KINDS.includes(k)) why.push('id');
    if (!/^DAILY - \d{1,2} [A-Z]{3}$/.test(sc.name) || sc.name.length > 19) why.push('name');
    if (sc.title.length < 1 || sc.title.length > 16 || !FONT.test(sc.title)) why.push('title');
    // (the eleven's room: the brief 60, the result panel 31, the HUD 10)
    if (sc.brief.length !== 2 || sc.brief.some((s) => s.length < 1 || s.length > 60 || !FONT.test(s))) why.push('brief');
    if (sc.goals.length !== 3 || sc.goals.some((g) => g[0].length > 31 || g[1].length > 10 || !FONT.test(g[0]) || !FONT.test(g[1]))) why.push('goals');
    if (sc.scoreText.length > 9 || !FONT.test(sc.scoreText)) why.push('scoreText');
    if (![sc.home, sc.away].every((c) => Number.isInteger(c) && c >= 0 && c < CLUB_N) || sc.home === sc.away) why.push('clubs');   // (the 16 clubs, never a country: the day's scene is the same on every version)
    if (!(sc.level >= 0 && sc.level < LEVELS.length)) why.push('level');
    if (sc.weather !== 'CLEAR' || !TIMES.includes(sc.time)) why.push('weather');
    if (!(sc.secs >= 10 && sc.secs <= 20)) why.push('secs');
    if (sc.rules.length !== 3 || sc.rules.some((r) => !KNOWN.includes(r.k) || !L.ruleMet(r, Object.assign(L.newEnd(), allTrue())))) why.push('rules');
    if (!sc.pen) {
      if (sc.players.filter((p) => p[0] === 0 && p[1] === 3).length !== 1) why.push('hero');
      if (!sc.ball || !sc.players.some((p) => p[0] === sc.ball[0] && p[1] === sc.ball[1])) why.push('ball');
      if (new Set(sc.players.map((p) => p[0] * 5 + p[1])).size !== sc.players.length) why.push('twice');
      if (!sc.players.every((p) => p[2][0] > FIELD.x0 && p[2][0] < FIELD.x1 && p[2][1] > FIELD.y0 && p[2][1] < FIELD.y1)) why.push('off the pitch');
    }
    for (let q = 0; q < 3; q++) if (!(L.hintFor(sc, q).length > 0 && L.hintFor(sc, q).length <= 60)) why.push('hint');
    if (k === prev) twice++;
    prev = k; seen[k] = (seen[k] || 0) + 1; sides.add(sc.side); times.add(sc.time);
    if (why.length) bad.push(date + ' ' + k + ': ' + why.join(','));
  }
  const n = L.DAILY_KINDS.length;
  check('daily-data', bad.length === 0 && sides.has(1) && sides.has(-1) && times.size === TIMES.length && M.every((sc) => sc.date === '' && sc.title === sc.name),
    `${D.length} days from ${D[0]}: the same scene each time it is asked for, words in the font and in their room, two clubs, everyone on the pitch, the hero there, three known rules; both ways up${bad.length ? ': ' + bad.slice(0, 5).join(' | ') : ''}`);
  check('daily-kinds', n >= 8 && new Set(L.DAILY_KINDS).size === n && L.DAILY_KINDS.every((k) => seen[k] > 0) && twice === 0,
    `${n} kinds, every one turns up (${L.DAILY_KINDS.map((k) => k + ' ' + (seen[k] || 0)).join(', ')}), never the same two days running (${twice})`);
  const no = ['', '2026-02-29', '2026-13-01', '2026-1-1', '2026-12-32', 'x', null, undefined, 20261231, '1999-12-31'];
  const steps = [['2027-01-01', '2026-12-31'], ['2027-03-01', '2027-02-28'], ['2028-03-01', '2028-02-29'], ['2027-05-01', '2027-04-30'], ['2027-05-18', '2027-05-17']];
  check('daily-dates', no.every((d) => L.dailyMoment(d) === null && L.dailyKind(d) === '' && L.dayBefore(d) === '') && steps.every(([a, b]) => L.dayBefore(a) === b),
    `a bad date has no scene (${no.length} tried); the day before is right over the ends of months and years and 29 Feb`);
}

// ---- the daily moment: every day can be won ------------------------------------------------------------
{
  const D = dates(1100), seeds = SEEDS(8), hard = [], idle = [], trick = [], by = {};
  let worst = 9, worstDate = '';
  for (const k of L.DAILY_KINDS) by[k] = { days: 0, n: [0, 0, 0, 0], low: 9 };
  for (const date of D) {
    const sc = L.dailyMoment(date), k = L.dailyKind(date), b = by[k];
    let won = 0, r3 = 0;
    for (const sd of seeds) {
      const n = play(sc, sd, BOTS.daily(sc)).stars;
      for (let i = 1; i <= n; i++) b.n[i]++;
      if (n > 0) won++;
      if (play(sc, sd, BOTS.rush()).stars === 3) r3++;
    }
    b.days++;
    if (won < b.low) b.low = won;
    if (won < worst) { worst = won; worstDate = date + ' ' + k; }
    if (won < 5) hard.push(date + ' ' + k + ' ' + won);
    if (r3 > 2) trick.push(date + ' ' + k + ' ' + r3);
    if (sc.kind !== 'defend' && seeds.slice(0, 2).some((sd) => play(sc, sd, BOTS.idle()).stars > 0)) idle.push(date + ' ' + k);
  }
  const pc = (b, i) => String(Math.round(100 * b.n[i] / (b.days * 8))).padStart(3) + '%';
  console.log('  the daily moment, a planned player (8 seeds a day):\n' + L.DAILY_KINDS.map((k) => `  ${k.padEnd(10)} ${String(by[k].days).padStart(4)} days   1* ${pc(by[k], 1)}   2* ${pc(by[k], 2)}   3* ${pc(by[k], 3)}   worst day ${by[k].low}/8`).join('\n'));
  check('daily-good', hard.length === 0, `on each of ${D.length} days a planned player wins a star in at least 5 of 8 seeds (the worst: ${worstDate}, ${worst})${hard.length ? ': fewer on ' + hard.slice(0, 6).join(', ') : ''}`);
  check('daily-idle', idle.length === 0, `touching nothing wins no star on a scoring day${idle.length ? ': stars on ' + idle.slice(0, 6).join(', ') : ''}`);
  check('daily-rush', trick.length === 0, `"shoot at once" wins no day with 3 stars (at most 2 seeds of 8)${trick.length ? ': too often on ' + trick.slice(0, 6).join(', ') : ''}`);
}

// ---- the daily moment: its save and its streak ---------------------------------------------------------
{
  const mem = () => { const m = new Map(); return { m, getItem: (k) => (m.has(k) ? m.get(k) : null), setItem: (k, v) => { m.set(k, String(v)); } }; };
  const zero = { last: '', stars: 0, streak: 0, best: 0 };
  const best = new Uint8Array(M.length); best[0] = 3; best[2] = 1;
  const d = { last: '2026-12-31', stars: 2, streak: 5, best: 9 }, st = mem();
  const plain = '{"v":1,"stars":{"one-on-one":3,"' + M[2].id + '":1}}';
  const w = S.saveBest(st, best, d), text = st.m.get(S.MOMENTS_KEY), dec = S.decodeMoments(text), old = mem();
  old.setItem(S.MOMENTS_KEY, plain);
  check('daily-save', w && text === plain.slice(0, -1) + ',"daily":{"last":"2026-12-31","stars":2,"streak":5,"best":9}}' && dec !== null && same(dec.daily, d) &&
    same(S.loadDaily(st), d) && same([...S.loadBest(st)], [...best]) && S.momentsSum(dec) === '4/33 STARS' &&
    [undefined, null, S.newDaily()].every((x) => S.encodeMoments(best, x) === plain) && S.decodeMoments(plain).daily === null &&
    same(S.loadDaily(old), zero) && same([...S.loadBest(old)], [...best]) && same(S.newDaily(), zero) && S.newDaily() !== S.newDaily(),
    `round trip beside the stars: ${text}; an older save loads as before, and with no day won the text is the same as ever`);
  const wrap = (x) => '{"v":1,"stars":{"one-on-one":3},"daily":' + x + '}';
  const part = (o) => wrap(JSON.stringify({ ...d, ...o }));
  const refused = [wrap('null'), wrap('[]'), wrap('{}'), wrap('1'), wrap('"x"'), part({ last: '' }), part({ last: '2026-02-29' }), part({ last: '2026-1-1' }), part({ last: 20261231 }),
    part({ stars: 0 }), part({ stars: 4 }), part({ stars: 1.5 }), part({ stars: '2' }), part({ streak: 0 }), part({ streak: -1 }), part({ streak: 2.5 }), part({ streak: '5' }),
    part({ streak: 10 }), part({ streak: 100001, best: 100001 }), part({ best: 0 }), part({ best: 4 }), part({ best: 100001 }), part({ best: null }), part({ best: undefined }),
    part({ x: 1 }), wrap('{"last":"2026-12-31","stars":2,"streak":5,"x":9}'), part({}).slice(0, -1) + ',"x":1}', '{"v":1,"daily":' + JSON.stringify(d) + '}'];
  const through = refused.filter((t) => S.decodeMoments(t) !== null);
  const dam = mem(); dam.setItem(S.MOMENTS_KEY, part({ stars: 9 }));
  const thrower = { getItem() { throw new Error('blocked'); }, setItem() { throw new Error('blocked'); } };
  check('daily-refusals', through.length === 0 && S.decodeMoments(part({ streak: 100000, best: 100000 })) !== null && S.decodeMoments(part({ streak: 9 })) !== null &&
    [dam, thrower, null, mem()].every((s) => same(S.loadDaily(s), zero)) && S.loadBest(dam).every((x) => x === 0) && S.saveBest(thrower, best, d) === false,
    `strict: ${refused.length} damaged daily parts refuse the whole text; damaged, blocked or no storage is no day won${through.length ? ': let through ' + through.join(' | ') : ''}`);

  // the streak, day by day: [date, stars] -> changed, then the record
  const run = S.newDaily(), wrong = [];
  const step = (date, stars, ch, want) => {
    const c = S.recordDaily(run, date, stars), got = [run.last, run.stars, run.streak, run.best];
    if (c !== ch || !same(got, want)) wrong.push(`${date} ${stars}: ${c} ${got}`);
    if (run.last !== '' && S.decodeMoments(S.encodeMoments(best, run)) === null) wrong.push(date + ': its own save is refused');
  };
  step('2026-12-30', 0, false, ['', 0, 0, 0]);
  step('2026-12-30', 1, true, ['2026-12-30', 1, 1, 1]);
  step('2026-12-31', 2, true, ['2026-12-31', 2, 2, 2]);
  step('2026-12-31', 1, false, ['2026-12-31', 2, 2, 2]);      // the same day again: worse, the same, better
  step('2026-12-31', 2, false, ['2026-12-31', 2, 2, 2]);
  step('2026-12-31', 3, true, ['2026-12-31', 3, 2, 2]);
  step('2027-01-01', 1, true, ['2027-01-01', 1, 3, 3]);       // over the year's end
  step('2026-12-31', 3, false, ['2027-01-01', 1, 3, 3]);      // an earlier day
  step('2027-01-02', 0, false, ['2027-01-01', 1, 3, 3]);
  step('2027-01-02', -1, false, ['2027-01-01', 1, 3, 3]);
  step('2027-02-30', 3, false, ['2027-01-01', 1, 3, 3]);
  step('', 3, false, ['2027-01-01', 1, 3, 3]);
  step('2027-01-03', 2, true, ['2027-01-03', 2, 1, 3]);       // a day missed: from 1 again, the longest kept
  step('2027-01-31', 1, true, ['2027-01-31', 1, 1, 3]);
  step('2027-02-01', 1, true, ['2027-02-01', 1, 2, 3]);       // over a month's end
  step('2027-02-28', 1, true, ['2027-02-28', 1, 1, 3]);
  step('2027-03-01', 1, true, ['2027-03-01', 1, 2, 3]);
  step('2028-02-28', 1, true, ['2028-02-28', 1, 1, 3]);
  step('2028-02-29', 1, true, ['2028-02-29', 1, 2, 3]);       // a leap year
  step('2028-03-01', 1, true, ['2028-03-01', 1, 3, 3]);
  step('2028-03-02', 3, true, ['2028-03-02', 3, 4, 4]);
  step('2032-02-28', 1, true, ['2032-02-28', 1, 1, 4]);
  step('2032-03-01', 1, true, ['2032-03-01', 1, 1, 4]);       // 29 Feb missed
  const full = { last: '2026-12-30', stars: 1, streak: 100000, best: 100000 };
  const top = S.recordDaily(full, '2026-12-31', 1) && S.decodeMoments(S.encodeMoments(best, full)) !== null;
  check('daily-streak', wrong.length === 0 && top, `23 days recorded: one more for the next day (over months, years and 29 Feb), from 1 after a day missed, a day's better stars kept, an earlier day ignored${wrong.length ? ': ' + wrong.join(' | ') : ''}`);
  const s0 = S.newDaily();
  check('daily-today', S.dailyStars(d, '2026-12-31') === 2 && S.dailyStars(d, '2027-01-01') === 0 && S.dailyStars(d, '2026-12-30') === 0 &&
    S.dailyStreak(d, '2026-12-31') === 5 && S.dailyStreak(d, '2027-01-01') === 5 && S.dailyStreak(d, '2027-01-02') === 0 && S.dailyStreak(d, '2026-12-30') === 0 &&
    ['', '2026-12-31', 'x'].every((x) => S.dailyStars(s0, x) === 0 && S.dailyStreak(s0, x) === 0) && S.dailyStreak(d, 'x') === 0,
    'the stars are the day\'s own; the streak still counts the day after and is gone the day after that');
}

console.log(`\n${failed ? 'FAILED' : 'OK'}: ${passed} passed, ${failed} failed (${((Date.now() - T0) / 1000).toFixed(1)}s)`);
process.exit(failed ? 1 : 0);
