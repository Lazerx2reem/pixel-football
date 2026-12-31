// Records and achievements (EXTRAS -> RECORDS / ACHIEVEMENTS). Pure, no DOM; runs under Node.
//
// Saved as plain JSON under RECORDS_KEY:
//   { v: 1,
//     modes: { '1p':     { p, w, d, l, gf, ga },      1 PLAYER (the human side's view)
//              '2p':     { p, p1, p2, d, g },        2 PLAYERS: P1 wins, P2 wins, draws, goals
//              career:   { p, w, d, l, gf, ga },     CAREER (played matches only)
//              coop:     { p, w, d, l, gf, ga } },   TOGETHER VS CPU (2 PLAYERS co-op)
//     run: { cur, best },                            winning run against the CPU
//     cleanSheets,                                   matches against the CPU without conceding
//     biggest: null | { gf, ga, opp, mode },         biggest win by a human side (any mode)
//     most: null | { g, h, a, hg, ag, mode },        most goals in one match (both sides)
//     scorers: [{ name, g }],                        all-time scorers for human sides, most
//                                                    goals first, at most SCORER_CAP
//     ach: [id],                                     unlocked achievements, in unlock order
//     shootouts: { p, w },                           played shoot-outs of a human side against
//                                                    the CPU (1 PLAYER and CAREER), and won
//     drills: { gallery, gates, slalom, pens },      TRAINING bests: goals, gates passed, the
//                                                    slalom's time in tenths (lower is better;
//                                                    0 = none yet), goals + saves
//     challenges: { stars: { <id>: 1..3 },           CHALLENGES (src/challenge/logic.js): the best
//                   daily: { date, best } } }        stars of each challenge played (ids from
//                                                    CHALLENGE_IDS; absent = none yet), and the
//                                                    daily challenge's: its UTC date 'YYYY-MM-DD'
//                                                    and best 0..3 ('' and 0 = none yet)
// A save from before `shootouts` existed loads with { p: 0, w: 0 } (filled in before the
// strict check); otherwise 0 <= w <= p. Likewise a save from before co-op loads with `coop` all
// zeros (still v 1), one from before training with `drills` all zeros, and one from before
// challenges with `challenges` empty ({ stars: {}, daily: { date: '', best: 0 } }).
//
// API:
//   RECORDS_KEY = 'floodlight-fives.records.v1'
//   ACHIEVEMENTS   [{ id, name (<= 18 chars), desc (<= 36 chars) }]; later phases append
//   MODES          ['1p', '2p', 'career', 'coop']
//   defaultRecords() -> rec
//   encodeRecords(rec) -> string; decodeRecords(text) -> rec | null (strict; never throws)
//   loadRecords(storage) -> rec (defaults when missing or corrupt; never throws)
//   storeRecords(storage, rec) -> boolean
//   recordMatch(rec, summary) -> { newAchievements: [id] }   (mutates rec; never throws)
//   recordSeason(rec, { wonLeague, wonCup }) -> { newAchievements: [id] }   (career review)
//   recordTournament(rec, { won }) -> { newAchievements: [id] }   (SUMMER or NATIONS CUP: a human team
//                  won the final; VERSUS: either human)
//   recordDrill(rec, id, score) -> { best: bool (a new best), newAchievements: [] }   (TRAINING:
//                  id 'gallery' | 'gates' | 'slalom' | 'pens'; slalom: tenths, 0 = not finished)
//   recordTutorial(rec, { complete }) -> { newAchievements: [id] }   (GRADUATE: every step
//                  of the tutorial completed, none skipped)
//   drillBest(rec, id) -> the stored best (0 = none)
//   recordChallenge(rec, id, stars, date?) -> { best: bool (a new best), newAchievements: [id] }
//                  (CHALLENGES: id a CHALLENGE_IDS entry, or 'daily' with its UTC date: a new
//                  date replaces the old day's best, an older one is ignored; CHALLENGER: 3
//                  stars in any challenge)
//   challengeStars(rec, id) -> the best stars of a challenge (0..3)
//   dailyBest(rec, date) -> the best stars of that day's daily challenge (0: none, or another day)
//   achievement(id) -> the ACHIEVEMENTS entry or null
//   topScorers(rec, n) -> the first n scorers
//
// A match summary (main.js builds it once, at the first full-time frame):
//   { mode: '1p' | '2p' | 'career' | 'coop', humans: [bool, bool], codes: [code, code],
//     score: [hg, ag], difficulty: (-1 when no CPU side or unknown)
//       '1p' / 'coop': the club-match level 0..4 (ROOKIE, EASY, NORMAL, HARD, EXPERT)
//       'career': the career's own difficulty 0..2 (EASY, NORMAL, HARD),
//     goals: [{ t, name, og, chip }] in the order scored (name '' when unknown; chip: scored
//       with a chip shot, never an own goal; a summary without it counts as false),
//     players: [10 x { t, name, goals, assists }] (from m.pstat; name '' when unknown; with a bench,
//              substitutions, one per person who played, each his own spells),
//     clubs: [id, id] | null, stars: [s, s] | null, pens: [p0, p1] | null,
//     shootout: [p0, p1] | null }   shootout: a shoot-out PLAYED to the end in this match
//                                   (m.pensDone); a simulated one (abandoned) is not counted
//
// "Against the CPU" means a human side facing a CPU side (1 PLAYER, CO-OP and CAREER; co-op's
// humans are [true, false]: one side, played by two people). The won /
// drawn / lost columns, the winning run, clean sheets and every achievement about winning
// count only those. In 2 PLAYERS both sides are human: their goals go into the scorers,
// the biggest win and most goals, and HAT-TRICK / PLAYMAKER count for either side. A match
// is won, drawn or lost on its score; a cup shoot-out does not change that. A played shoot-out
// against the CPU counts in `shootouts` and can unlock SHOOT-OUT WIN (2 PLAYERS: not counted).
// SCORE A CHIP: a chip-shot goal (not an own goal) by any human side, in any mode (like HAT-TRICK).
// TEAM PLAYERS: a co-op win. TOURNAMENT WINNERS: a human team wins the SUMMER CUP or the NATIONS CUP (its played
// matches count in the usual modes as played: 1p / 2p / coop). Training never counts in the
// match records: only its bests (drills) and GRADUATE. Nor does a challenge: only its best stars
// (challenges) and CHALLENGER.

import { CHALLENGE_IDS, DAILY_ID, validDate } from './challenge/logic.js';

export const RECORDS_KEY = 'floodlight-fives.records.v1';
export const MODES = ['1p', '2p', 'career', 'coop'];
export const SCORER_CAP = 40;

export const ACHIEVEMENTS = [
  { id: 'first-win', name: 'FIRST WIN', desc: 'BEAT THE CPU FOR THE FIRST TIME' },
  { id: 'hat-trick', name: 'HAT-TRICK', desc: 'ONE OF YOUR PLAYERS SCORES 3' },
  { id: 'clean-sheet', name: 'CLEAN SHEET', desc: 'BEAT THE CPU WITHOUT CONCEDING' },
  { id: 'thrashing', name: 'THRASHING', desc: 'BEAT THE CPU BY 5 GOALS OR MORE' },
  { id: 'giant-killer', name: 'GIANT KILLER', desc: 'WIN WITH 2+ STARS FEWER THAN THE CPU' },
  { id: 'comeback', name: 'COMEBACK', desc: 'WIN AFTER BEING 2 GOALS DOWN' },
  { id: 'hard-win', name: 'HARD WIN', desc: 'BEAT THE CPU ON HARD OR EXPERT' },
  { id: 'ten-wins', name: 'TEN WINS', desc: 'BEAT THE CPU 10 TIMES' },
  { id: 'fifty-goals', name: 'FIFTY GOALS', desc: 'SCORE 50 GOALS IN ALL' },
  { id: 'playmaker', name: 'PLAYMAKER', desc: 'ONE OF YOUR PLAYERS MAKES 3 ASSISTS' },
  { id: 'derby-day', name: 'DERBY DAY', desc: 'PLAY A 2 PLAYERS MATCH' },
  { id: 'mirror-match', name: 'MIRROR MATCH', desc: 'PLAY A CLUB AGAINST ITSELF' },
  { id: 'top-of-the-club', name: 'TOP OF THE CLUB', desc: 'BEAT THE CPU WITH A 5-STAR CLUB' },
  { id: 'career-debut', name: 'CAREER DEBUT', desc: 'PLAY A CAREER MATCH' },
  { id: 'league-champions', name: 'LEAGUE CHAMPIONS', desc: 'WIN THE LEAGUE IN A CAREER' },
  { id: 'cup-winners', name: 'CUP WINNERS', desc: 'WIN THE CUP IN A CAREER' },
  { id: 'shoot-out-win', name: 'SHOOT-OUT WIN', desc: 'WIN A SHOOT-OUT AGAINST THE CPU' },
  { id: 'score-a-chip', name: 'SCORE A CHIP', desc: 'SCORE A GOAL WITH A CHIP SHOT' },
  { id: 'team-players', name: 'TEAM PLAYERS', desc: 'WIN A CO-OP MATCH' },
  { id: 'tournament-winners', name: 'TOURNAMENT WINNERS', desc: 'WIN THE SUMMER OR NATIONS CUP' },
  { id: 'graduate', name: 'GRADUATE', desc: 'FINISH THE TUTORIAL' },
  { id: 'challenger', name: 'CHALLENGER', desc: '3 STARS IN ANY CHALLENGE' },
];

export const DRILL_KEYS = ['gallery', 'gates', 'slalom', 'pens'];
function defaultDrills() { return { gallery: 0, gates: 0, slalom: 0, pens: 0 }; }
function defaultChallenges() { return { stars: {}, daily: { date: '', best: 0 } }; }

const NUM_MAX = 1e9;
const NAME_RE = /^[A-Z0-9 .'&-]{1,24}$/;
const CODE_RE = /^[A-Z0-9 .&-]{1,16}$/;

export function achievement(id) {
  for (let i = 0; i < ACHIEVEMENTS.length; i++) if (ACHIEVEMENTS[i].id === id) return ACHIEVEMENTS[i];
  return null;
}

export function defaultRecords() {
  return {
    v: 1,
    modes: {
      '1p': { p: 0, w: 0, d: 0, l: 0, gf: 0, ga: 0 },
      '2p': { p: 0, p1: 0, p2: 0, d: 0, g: 0 },
      career: { p: 0, w: 0, d: 0, l: 0, gf: 0, ga: 0 },
      coop: { p: 0, w: 0, d: 0, l: 0, gf: 0, ga: 0 },
    },
    run: { cur: 0, best: 0 },
    cleanSheets: 0,
    biggest: null,
    most: null,
    scorers: [],
    ach: [],
    shootouts: { p: 0, w: 0 },
    drills: defaultDrills(),
    challenges: defaultChallenges(),
  };
}

// ---- encode / decode / storage ----------------------------------------------------------------
export function encodeRecords(rec) { return JSON.stringify(rec); }

const BAD = { bad: true };
function need(c) { if (!c) throw BAD; }
function isObj(x) { return x !== null && typeof x === 'object' && !Array.isArray(x); }
function keys(x, list) {
  need(isObj(x));
  const k = Object.keys(x);
  need(k.length === list.length);
  for (const key of list) need(Object.prototype.hasOwnProperty.call(x, key));
}
function int(x, lo, hi) { need(Number.isInteger(x) && x >= lo && x <= (hi === undefined ? NUM_MAX : hi)); }

const WDL = ['p', 'w', 'd', 'l', 'gf', 'ga'];
const TWO = ['p', 'p1', 'p2', 'd', 'g'];

function check(r) {
  keys(r, ['v', 'modes', 'run', 'cleanSheets', 'biggest', 'most', 'scorers', 'ach', 'shootouts', 'drills', 'challenges']);
  need(r.v === 1);
  keys(r.modes, MODES);
  for (const m of ['1p', 'career', 'coop']) {
    const s = r.modes[m];
    keys(s, WDL);
    for (const k of WDL) int(s[k], 0);
    need(s.w + s.d + s.l === s.p);
  }
  const t = r.modes['2p'];
  keys(t, TWO);
  for (const k of TWO) int(t[k], 0);
  need(t.p1 + t.p2 + t.d === t.p);
  keys(r.run, ['cur', 'best']);
  int(r.run.cur, 0); int(r.run.best, 0);
  need(r.run.cur <= r.run.best);
  int(r.cleanSheets, 0);
  if (r.biggest !== null) {
    const b = r.biggest;
    keys(b, ['gf', 'ga', 'opp', 'mode']);
    int(b.gf, 1, 999); int(b.ga, 0, 999);
    need(b.gf > b.ga);
    need(typeof b.opp === 'string' && CODE_RE.test(b.opp));
    need(MODES.indexOf(b.mode) >= 0);
  }
  if (r.most !== null) {
    const m = r.most;
    keys(m, ['g', 'h', 'a', 'hg', 'ag', 'mode']);
    int(m.hg, 0, 999); int(m.ag, 0, 999);
    need(m.g === m.hg + m.ag && m.g >= 1);
    need(typeof m.h === 'string' && CODE_RE.test(m.h) && typeof m.a === 'string' && CODE_RE.test(m.a));
    need(MODES.indexOf(m.mode) >= 0);
  }
  need(Array.isArray(r.scorers) && r.scorers.length <= SCORER_CAP);
  const seen = new Set();
  for (let i = 0; i < r.scorers.length; i++) {
    const s = r.scorers[i];
    keys(s, ['name', 'g']);
    need(typeof s.name === 'string' && NAME_RE.test(s.name) && !seen.has(s.name));
    seen.add(s.name);
    int(s.g, 1);
    if (i > 0) need(r.scorers[i - 1].g >= s.g);
  }
  keys(r.shootouts, ['p', 'w']);
  int(r.shootouts.p, 0); int(r.shootouts.w, 0);
  need(r.shootouts.w <= r.shootouts.p);
  keys(r.drills, DRILL_KEYS);
  int(r.drills.gallery, 0, 9999); int(r.drills.gates, 0, 9999);
  int(r.drills.slalom, 0, 99999); int(r.drills.pens, 0, 999);
  keys(r.challenges, ['stars', 'daily']);
  const cs = r.challenges.stars;
  need(isObj(cs));
  for (const id of Object.keys(cs)) { need(CHALLENGE_IDS.indexOf(id) >= 0); int(cs[id], 1, 3); }
  const dy = r.challenges.daily;
  keys(dy, ['date', 'best']);
  int(dy.best, 0, 3);
  need(dy.date === '' ? dy.best === 0 : validDate(dy.date));
  need(Array.isArray(r.ach));
  const got = new Set();
  for (const id of r.ach) {
    need(typeof id === 'string' && achievement(id) !== null && !got.has(id));
    got.add(id);
  }
}

export function decodeRecords(text) {
  try {
    if (typeof text !== 'string' || text.length > 100000) return null;
    const r = JSON.parse(text);
    // a save from before shoot-outs were counted
    if (isObj(r) && !Object.prototype.hasOwnProperty.call(r, 'shootouts')) r.shootouts = { p: 0, w: 0 };
    // a save from before co-op
    if (isObj(r) && isObj(r.modes) && !Object.prototype.hasOwnProperty.call(r.modes, 'coop')) r.modes.coop = { p: 0, w: 0, d: 0, l: 0, gf: 0, ga: 0 };
    // a save from before training
    if (isObj(r) && !Object.prototype.hasOwnProperty.call(r, 'drills')) r.drills = defaultDrills();
    // a save from before challenges
    if (isObj(r) && !Object.prototype.hasOwnProperty.call(r, 'challenges')) r.challenges = defaultChallenges();
    check(r);
    return r;
  } catch (err) {
    return null;
  }
}

export function loadRecords(storage) {
  try {
    if (storage) {
      const s = storage.getItem(RECORDS_KEY);
      if (typeof s === 'string') {
        const r = decodeRecords(s);
        if (r) return r;
      }
    }
  } catch (err) { /* the defaults */ }
  return defaultRecords();
}

export function storeRecords(storage, rec) {
  try {
    if (!storage) return false;
    storage.setItem(RECORDS_KEY, encodeRecords(rec));
    return true;
  } catch (err) { return false; }
}

// ---- reads --------------------------------------------------------------------------------------
export function topScorers(rec, n) { return rec.scorers.slice(0, n); }
export function winsVsCpu(rec) { return rec.modes['1p'].w + rec.modes.career.w + rec.modes.coop.w; }
export function goalsFor(rec) { return rec.modes['1p'].gf + rec.modes.career.gf + rec.modes['2p'].g + rec.modes.coop.gf; }

// ---- recording ----------------------------------------------------------------------------------
function cap(v) { return v > NUM_MAX ? NUM_MAX : v; }
function add(o, k, n) { o[k] = cap(o[k] + n); }
function goodInt(x, hi) { return Number.isInteger(x) && x >= 0 && x <= hi; }
function cleanName(s) { return typeof s === 'string' && NAME_RE.test(s) ? s : ''; }
function cleanCode(s) { return typeof s === 'string' && CODE_RE.test(s) ? s : '---'; }

function unlock(rec, id, out) {
  if (rec.ach.indexOf(id) >= 0 || !achievement(id)) return;
  rec.ach.push(id);
  out.push(id);
}

// The summary, checked and copied (null when it cannot be used).
function readSummary(s) {
  if (!isObj(s) || MODES.indexOf(s.mode) < 0) return null;
  if (!Array.isArray(s.humans) || s.humans.length !== 2) return null;
  const humans = [s.humans[0] === true, s.humans[1] === true];
  if (!humans[0] && !humans[1]) return null;
  if (!Array.isArray(s.score) || s.score.length !== 2 || !goodInt(s.score[0], 999) || !goodInt(s.score[1], 999)) return null;
  const codes = Array.isArray(s.codes) && s.codes.length === 2 ? [cleanCode(s.codes[0]), cleanCode(s.codes[1])] : ['---', '---'];
  const goals = [];
  if (Array.isArray(s.goals)) {
    for (const g of s.goals) {
      if (!isObj(g) || (g.t !== 0 && g.t !== 1)) continue;
      goals.push({ t: g.t, name: cleanName(g.name), og: !!g.og, chip: g.chip === true && !g.og });
    }
  }
  const players = [];
  if (Array.isArray(s.players)) {
    for (const p of s.players) {
      if (!isObj(p) || (p.t !== 0 && p.t !== 1)) continue;
      players.push({ t: p.t, name: cleanName(p.name), goals: goodInt(p.goals, 999) ? p.goals : 0, assists: goodInt(p.assists, 999) ? p.assists : 0 });
    }
  }
  const stars = Array.isArray(s.stars) && s.stars.length === 2 && goodInt(s.stars[0], 5) && goodInt(s.stars[1], 5) ? [s.stars[0], s.stars[1]] : null;
  const clubs = Array.isArray(s.clubs) && s.clubs.length === 2 && goodInt(s.clubs[0], 999) && goodInt(s.clubs[1], 999) ? [s.clubs[0], s.clubs[1]] : null;
  const difficulty = goodInt(s.difficulty, s.mode === 'career' ? 2 : 4) ? s.difficulty : -1;
  const so = s.shootout;
  const shootout = Array.isArray(so) && so.length === 2 && goodInt(so[0], 99) && goodInt(so[1], 99) && so[0] !== so[1] &&
    s.score[0] === s.score[1] ? [so[0], so[1]] : null;
  return { mode: s.mode, humans, score: [s.score[0], s.score[1]], codes, goals, players, stars, clubs, difficulty, shootout };
}

function addScorer(rec, name) {
  const list = rec.scorers;
  let i = -1;
  for (let k = 0; k < list.length; k++) if (list[k].name === name) { i = k; break; }
  let e;
  if (i >= 0) { e = list[i]; list.splice(i, 1); e.g = cap(e.g + 1); } else e = { name, g: 1 };
  // the newest scorer first among equals (a stable sort keeps it there), so a fresh name is
  // not the one dropped at the cap
  list.unshift(e);
  list.sort((a, b) => b.g - a.g);
  if (list.length > SCORER_CAP) list.length = SCORER_CAP;
}

// Lowest goal difference side t was ever at, from the order of the goals.
function worstDiff(goals, t) {
  let d = 0, lo = 0;
  for (const g of goals) { d += g.t === t ? 1 : -1; if (d < lo) lo = d; }
  return lo;
}

export function recordMatch(rec, summary) {
  const out = [];
  try {
    const s = readSummary(summary);
    if (!s) return { newAchievements: out };
    const [h, a] = s.score;
    const tot = h + a;
    // per mode
    if (s.mode === '2p') {
      const m = rec.modes['2p'];
      add(m, 'p', 1); add(m, h > a ? 'p1' : a > h ? 'p2' : 'd', 1); add(m, 'g', tot);
    }
    for (let t = 0; t < 2; t++) {
      if (!s.humans[t]) continue;
      const mine = s.score[t], theirs = s.score[1 - t];
      const vsCpu = !s.humans[1 - t];
      const win = mine > theirs;
      if (vsCpu && s.mode !== '2p') {
        const m = rec.modes[s.mode];
        add(m, 'p', 1); add(m, win ? 'w' : mine === theirs ? 'd' : 'l', 1); add(m, 'gf', mine); add(m, 'ga', theirs);
        if (win) { rec.run.cur = cap(rec.run.cur + 1); if (rec.run.cur > rec.run.best) rec.run.best = rec.run.cur; } else rec.run.cur = 0;
        if (theirs === 0) add(rec, 'cleanSheets', 1);
        if (s.shootout) {
          const so = rec.shootouts;
          add(so, 'p', 1);
          if (s.shootout[t] > s.shootout[1 - t]) { add(so, 'w', 1); unlock(rec, 'shoot-out-win', out); }
        }
        if (win) {
          unlock(rec, 'first-win', out);
          if (s.mode === 'coop') unlock(rec, 'team-players', out);
          if (theirs === 0) unlock(rec, 'clean-sheet', out);
          if (mine - theirs >= 5) unlock(rec, 'thrashing', out);
          if (worstDiff(s.goals, t) <= -2) unlock(rec, 'comeback', out);
          if (s.mode === 'career' ? s.difficulty === 2 : s.difficulty >= 3) unlock(rec, 'hard-win', out);
          if (s.stars && s.stars[t] + 2 <= s.stars[1 - t]) unlock(rec, 'giant-killer', out);
          if (s.stars && s.stars[t] === 5) unlock(rec, 'top-of-the-club', out);
        }
      }
      if (win) {
        const b = rec.biggest, mg = mine - theirs;
        if (b === null || mg > b.gf - b.ga || (mg === b.gf - b.ga && mine > b.gf)) {
          rec.biggest = { gf: mine, ga: theirs, opp: s.codes[1 - t], mode: s.mode };
        }
      }
      for (const p of s.players) {
        if (p.t !== t) continue;
        if (p.goals >= 3) unlock(rec, 'hat-trick', out);
        if (p.assists >= 3) unlock(rec, 'playmaker', out);
      }
      for (const g of s.goals) if (g.t === t && !g.og && g.name) addScorer(rec, g.name);
      for (const g of s.goals) if (g.t === t && g.chip) unlock(rec, 'score-a-chip', out);
    }
    if (tot > 0 && (rec.most === null || tot > rec.most.g)) {
      rec.most = { g: tot, h: s.codes[0], a: s.codes[1], hg: h, ag: a, mode: s.mode };
    }
    if (s.mode === '2p') unlock(rec, 'derby-day', out);
    if (s.mode === 'career') unlock(rec, 'career-debut', out);
    if (s.mode !== 'career' && s.clubs && s.clubs[0] === s.clubs[1]) unlock(rec, 'mirror-match', out);
    if (winsVsCpu(rec) >= 10) unlock(rec, 'ten-wins', out);
    if (goalsFor(rec) >= 50) unlock(rec, 'fifty-goals', out);
  } catch (e) { /* a bad summary records what it could */ }
  return { newAchievements: out };
}

export function recordSeason(rec, season) {
  const out = [];
  try {
    if (isObj(season)) {
      if (season.wonLeague === 1 || season.wonLeague === true) unlock(rec, 'league-champions', out);
      if (season.wonCup === 1 || season.wonCup === true) unlock(rec, 'cup-winners', out);
    }
  } catch (e) { /* nothing */ }
  return { newAchievements: out };
}

export function recordTournament(rec, cup) {
  const out = [];
  try {
    if (isObj(cup) && (cup.won === true || cup.won === 1)) unlock(rec, 'tournament-winners', out);
  } catch (e) { /* nothing */ }
  return { newAchievements: out };
}

// TRAINING: a drill's score against its best (the slalom: lower is better, 0 = no time).
export function recordDrill(rec, id, score) {
  let best = false;
  try {
    if (DRILL_KEYS.indexOf(id) >= 0 && goodInt(score, id === 'slalom' ? 99999 : id === 'pens' ? 999 : 9999)) {
      const d = rec.drills, old = d[id];
      if (id === 'slalom') best = score > 0 && (old === 0 || score < old);
      else best = score > 0 && score > old;
      if (best) d[id] = score;
    }
  } catch (e) { best = false; }
  return { best, newAchievements: [] };
}

export function recordTutorial(rec, t) {
  const out = [];
  try {
    if (isObj(t) && t.complete === true) unlock(rec, 'graduate', out);
  } catch (e) { /* nothing */ }
  return { newAchievements: out };
}

export function drillBest(rec, id) {
  return rec && isObj(rec.drills) && DRILL_KEYS.indexOf(id) >= 0 ? rec.drills[id] : 0;
}

// CHALLENGES: a finished challenge's stars against its best (the daily: against today's best; a
// new date replaces the old day's). 3 stars anywhere unlocks CHALLENGER.
export function recordChallenge(rec, id, stars, date) {
  let best = false;
  const out = [];
  try {
    if (!goodInt(stars, 3)) return { best, newAchievements: out };
    const c = rec.challenges;
    if (id === DAILY_ID) {
      if (!validDate(date)) return { best, newAchievements: out };
      if (c.daily.date !== '' && date < c.daily.date) return { best, newAchievements: out };   // an older day's
      if (c.daily.date !== date) { c.daily = { date, best: 0 }; }
      if (stars > c.daily.best) { c.daily.best = stars; best = true; }
    } else if (CHALLENGE_IDS.indexOf(id) >= 0) {
      const old = goodInt(c.stars[id], 3) ? c.stars[id] : 0;
      if (stars > old) { c.stars[id] = stars; best = true; }
    } else return { best, newAchievements: out };
    if (stars === 3) unlock(rec, 'challenger', out);
  } catch (e) { best = false; }
  return { best, newAchievements: out };
}

export function challengeStars(rec, id) {
  const s = rec && isObj(rec.challenges) && isObj(rec.challenges.stars) ? rec.challenges.stars[id] : 0;
  return goodInt(s, 3) && Object.prototype.hasOwnProperty.call(rec.challenges.stars, id) ? s : 0;
}

export function dailyBest(rec, date) {
  const d = rec && isObj(rec.challenges) ? rec.challenges.daily : null;
  return d && d.date === date && goodInt(d.best, 3) ? d.best : 0;
}
