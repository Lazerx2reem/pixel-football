// Challenge mode (EXTRAS -> CHALLENGES, docs/specs/phase6-8-challenges.md): twelve match
// scenarios won for 1-3 stars, and a daily challenge seeded by the UTC date. Pure, no DOM; runs
// under Node (tools/challenge_test.mjs).
//
// A challenge (each CHALLENGES entry, and dailyChallenge's) is plain data:
//   id, name, date (the daily's UTC date 'YYYY-MM-DD'; '' for the twelve), brief [2 lines], home (the human's club, 0..15; the engine's team 0), away (the
//   CPU's club), level (0 ROOKIE .. 4 EXPERT, src/teams/teams.js LEVELS), weather (a WEATHER
//   name) and time (a TIMES name; the cage: INDOOR, always CLEAR), cage, minute (the match minute
//   it starts in: 0 a whole match from the kick-off, 45 the second half from its start), start
//   (createMatch `start` { score, half, time }, or null for a whole match from 0-0), off (the
//   human side's players sitting out: 0 or 1; it is player OFF_PLAYER, a forward), pens (a level
//   score at full time goes to a shoot-out), rules [3] and goals [3] (the stars, below), lines [4]
//   (the HUD's target line with 0..3 stars so far; prebuilt, the HUD never builds a string).
//
// Stars are cumulative: star n needs rules 1..n, so 3 stars always means 2 and 1 as well. Every
// rule is read from the end state alone (endState: the final score and the starting score, the
// human side's chip goals, a shoot-out's score and misses), never from how the match went:
//   margin n   your goals - theirs >= n at full time (n 0: not beaten)
//   scored n   you score n or more after the start       conceded n   they score n or fewer after it
//   chips n    n or more of your goals were chips (glog.chip)
//   won        a win, in the match or in the shoot-out   pensClean   a shoot-out won, every kick scored
// goals[k] = [the brief's words, the HUD's short words] for star k + 1.
//
// API:
//   CHALLENGES, CHALLENGE_IDS, DAILY_ID ('daily'), OFF_PLAYER, STAR_MAX (3)
//   challengeById(id) -> the challenge, or null
//   utcDate(ms) -> 'YYYY-MM-DD' (UTC);  validDate(s) -> bool (a real calendar date, 2000..2199)
//   dailyName(date) -> 'DAILY - 4 DEC';  dailyChallenge(date) -> the day's challenge (null: bad date)
//   challengeSpec(ch, edits, seed) -> the club match spec (Teams.matchSpec; null: bad clubs)
//   challengeOpts(ch, spec, slot, autoSwitch, fouls) -> createMatch options (see there: the one place a
//     challenge's match is configured)
//   prepareMatch(m, ch)   after createMatch: the players who sit out (setOff)
//   keepOff(m)            after every stepMatch: a player sitting out stays parked (a kick-off puts
//                         every player on his spot; this takes him off again before anything reads it)
//   endState(m, ch) -> { score, start, chips, shootout: null | { score, missed } } (the human's side first)
//   starsFor(ch, end) -> 0..3;  liveStars(ch, m) -> 0..3 if it ended now (allocation-free; the HUD)
//   ordinal(n) -> '75TH';  clockText(sec) -> '0:30';  startText(ch) -> the brief's start line

import { MATCH } from '../config.js';
import { Rng } from '../sim/rng.js';
import { setOff } from '../sim/match.js';
import { WEATHER, TIMES, INDOOR } from '../weather.js';
import { TEAM_CLUBS } from '../teams/data.js';
import { LEVELS, matchSpec, matchOpts } from '../teams/teams.js';

export const DAILY_ID = 'daily';
export const OFF_PLAYER = 4;       // the human side's player who sits out (never the kick-off taker, 3)
export const STAR_MAX = 3;
const MONTHS = ['JAN', 'FEB', 'MAR', 'APR', 'MAY', 'JUN', 'JUL', 'AUG', 'SEP', 'OCT', 'NOV', 'DEC'];

// ---- the star rules -----------------------------------------------------------------------------
const margin = (n) => ({ k: 'margin', n });
const scored = (n) => ({ k: 'scored', n });
const clean = () => ({ k: 'conceded', n: 0 });
const chips = (n) => ({ k: 'chips', n });
const won = () => ({ k: 'won', n: 0 });
const pensClean = () => ({ k: 'pensClean', n: 0 });

// ---- time ---------------------------------------------------------------------------------------
// The match minute -> the half and the seconds left on its clock (45 minutes a half).
function at(minute) {
  const half = minute < 45 ? 1 : 2;
  return { half, time: (half * 45 - minute) / 45 * MATCH.halfSeconds };
}

export function ordinal(n) {
  const t = n % 100, u = n % 10;
  const s = t >= 11 && t <= 13 ? 'TH' : u === 1 ? 'ST' : u === 2 ? 'ND' : u === 3 ? 'RD' : 'TH';
  return n + s;
}

export function clockText(sec) {
  const s = Math.ceil(sec);
  const ss = s % 60;
  return Math.floor(s / 60) + ':' + (ss < 10 ? '0' : '') + ss;
}

// ---- building a challenge ---------------------------------------------------------------------
// d: { id, name, brief, home, away, level, weather?, time?, cage?, score?, minute?, off?, pens?,
//      rules, goals }
function make(d) {
  const minute = d.minute || 0, sc = d.score || [0, 0];
  const cage = d.cage === true;
  const ch = {
    id: d.id, name: d.name, date: d.date || '', brief: d.brief, home: d.home, away: d.away, level: d.level,
    weather: cage ? 'CLEAR' : d.weather || 'CLEAR', time: cage ? INDOOR : d.time || 'NIGHT', cage,
    minute, start: null, off: d.off || 0, pens: d.pens === true,
    rules: d.rules, goals: d.goals, lines: [],
  };
  if (minute > 0 || sc[0] > 0 || sc[1] > 0) {
    const a = at(minute);
    ch.start = { score: [sc[0], sc[1]], half: a.half, time: a.time };
  }
  for (let s = 0; s < STAR_MAX; s++) ch.lines.push(d.goals[s][1] + ' FOR ' + (s + 1) + (s ? ' STARS' : ' STAR'));
  ch.lines.push('ALL 3 STARS - SEE IT OUT');
  return ch;
}

// ---- the twelve ---------------------------------------------------------------------------------
// Club ids: 0 BRK 5*, 1 CAS 5*, 2 FEN 4*, 3 HOL 3*, 4 MAR 3*, 5 STV 2*, 6 OAK 2*, 7 DUN 1*,
// 8 PHV 5*, 9 GUL 4*, 10 SEA 4*, 11 CRG 3*, 12 TID 3*, 13 MRK 2*, 14 CVW 2*, 15 BRN 1*.
// Levels: 0 ROOKIE, 1 EASY, 2 NORMAL, 3 HARD, 4 EXPERT. A minute is 2 s of the clock (a half is
// MATCH.halfSeconds = 90 s for 45 minutes), so the late starts are short: each one is play-tested
// by tools/challenge_test.mjs's CPU bot.
export const CHALLENGES = [
  make({
    id: 'late-show', name: 'LATE SHOW',
    brief: ['ONE DOWN IN THE 65TH MINUTE AND THE CROWD IS QUIET.', 'GET LEVEL - THEN GO AND WIN IT.'],
    home: 3, away: 4, level: 0, score: [0, 1], minute: 65,
    rules: [margin(0), margin(1), margin(2)],
    goals: [['A DRAW', 'DRAW'], ['A WIN', 'WIN'], ['WIN BY 2 OR MORE', 'WIN BY 2']],
  }),
  make({
    id: 'hold-the-line', name: 'HOLD THE LINE',
    brief: ['A GOAL UP WITH HALF AN HOUR LEFT, AGAINST ONE OF', 'THE BEST CLUBS ON EXPERT. KEEP THEM OUT.'],
    home: 2, away: 1, level: 4, score: [1, 0], minute: 60,
    rules: [margin(1), clean(), scored(1)],
    goals: [['A WIN', 'WIN'], ['A WIN WITH A CLEAN SHEET', 'CLEAN SHEET'], ['A CLEAN SHEET AND A GOAL OF YOUR OWN', 'SCORE AGAIN']],
  }),
  make({
    id: 'down-to-four', name: 'DOWN TO FOUR',
    brief: ['0-0 AT HALF TIME AND A MAN DOWN: FOUR AGAINST FIVE', 'FOR THE WHOLE SECOND HALF.'],
    home: 11, away: 12, level: 1, minute: 45, off: 1,
    rules: [margin(0), margin(1), margin(2)],
    goals: [['A DRAW', 'DRAW'], ['A WIN', 'WIN'], ['WIN BY 2 OR MORE', 'WIN BY 2']],
  }),
  make({
    id: 'giant-killers', name: 'GIANT KILLERS',
    brief: ['THE WEAKEST CLUB OF ALL AGAINST THE STRONGEST,', 'ON HARD. A WHOLE MATCH TO PULL OFF THE SHOCK.'],
    home: 15, away: 8, level: 3,
    rules: [margin(0), margin(1), clean()],
    goals: [['A DRAW', 'DRAW'], ['A WIN', 'WIN'], ['A WIN WITH A CLEAN SHEET', 'CLEAN SHEET']],
  }),
  make({
    id: 'goal-rush', name: 'GOAL RUSH',
    brief: ['0-0 WITH 20 MINUTES LEFT AND NOTHING TO LOSE.', 'SCORE AS MANY AS YOU CAN BEFORE THE WHISTLE.'],
    home: 9, away: 13, level: 0, minute: 70,
    rules: [scored(1), scored(2), scored(3)],
    goals: [['SCORE A GOAL', 'SCORE'], ['SCORE 2', 'SCORE 2'], ['SCORE 3', 'SCORE 3']],
  }),
  make({
    id: 'comeback-kings', name: 'COMEBACK KINGS',
    brief: ['TWO DOWN AT HALF TIME. THE MANAGER SAYS ONE GOAL', 'CHANGES EVERYTHING. PROVE HIM RIGHT.'],
    home: 5, away: 6, level: 0, score: [0, 2], minute: 45,
    rules: [margin(0), margin(1), margin(2)],
    goals: [['A DRAW', 'DRAW'], ['A WIN', 'WIN'], ['WIN BY 2 OR MORE', 'WIN BY 2']],
  }),
  make({
    id: 'snow-derby', name: 'SNOW DERBY',
    brief: ['1-1 ON THE HOUR IN A DERBY IN THE SNOW.', 'THE BALL STOPS DEAD IN IT - SHOOT EARLY.'],
    home: 0, away: 1, level: 1, weather: 'SNOW', time: 'DUSK', score: [1, 1], minute: 60,
    rules: [margin(1), margin(2), margin(3)],
    goals: [['A WIN', 'WIN'], ['WIN BY 2 OR MORE', 'WIN BY 2'], ['WIN BY 3 OR MORE', 'WIN BY 3']],
  }),
  make({
    id: 'storm-warning', name: 'STORM WARNING',
    brief: ['0-1 IN THE 70TH MINUTE IN THE POURING RAIN.', 'THE BALL SKIDS ON - KEEP YOUR PASSES SHORT.'],
    home: 10, away: 14, level: 1, weather: 'RAIN', time: 'NIGHT', score: [0, 1], minute: 70,
    rules: [margin(0), margin(1), margin(2)],
    goals: [['A DRAW', 'DRAW'], ['A WIN', 'WIN'], ['WIN BY 2 OR MORE', 'WIN BY 2']],
  }),
  make({
    id: 'in-the-cage', name: 'IN THE CAGE',
    brief: ['INDOORS AGAINST EXPERT: NOTHING GOES OUT, THE BALL', 'COMES BACK OFF THE WALLS. A WHOLE MATCH.'],
    home: 4, away: 0, level: 4, cage: true,
    rules: [margin(0), margin(1), margin(3)],
    goals: [['A DRAW', 'DRAW'], ['A WIN', 'WIN'], ['WIN BY 3 OR MORE', 'WIN BY 3']],
  }),
  make({
    id: 'chip-shop', name: 'CHIP SHOP',
    brief: ['0-0 AT HALF TIME AND THEIR KEEPER LIKES TO COME OUT.', 'WIN IT, AND LOB HIM WHILE YOU ARE AT IT.'],
    home: 13, away: 7, level: 2, minute: 45,
    rules: [margin(1), chips(1), chips(2)],
    goals: [['A WIN', 'WIN'], ['A WIN WITH A CHIPPED GOAL', 'SCORE A CHIP'], ['A WIN WITH TWO CHIPPED GOALS', '2 CHIPS']],
  }),
  make({
    id: 'spot-kicks', name: 'SPOT KICKS',
    brief: ['1-1 IN THE 85TH MINUTE OF A CUP TIE. LEVEL AT THE', 'END MEANS PENALTIES - NERVES OF STEEL.'],
    home: 12, away: 11, level: 2, score: [1, 1], minute: 85, pens: true,
    rules: [margin(0), won(), pensClean()],
    goals: [['REACH THE SHOOT-OUT, OR WIN', 'SHOOT-OUT'], ['WIN, IN THE MATCH OR ON PENALTIES', 'WIN'], ['WIN THE SHOOT-OUT WITHOUT A MISS', 'NO MISSES']],
  }),
  make({
    id: 'clean-hands', name: 'CLEAN HANDS',
    brief: ['A WHOLE MATCH AGAINST EXPERT. DEFEND FIRST:', 'KEEP A CLEAN SHEET, THEN NICK ONE IF YOU CAN.'],
    // Your side was CASTLEMERE (5 star) until the team AI's support and marking made the win
    // to nil come in over half of the bot's games; GULLSTONE (4 star) puts it back near a third.
    home: 9, away: 8, level: 4,
    rules: [margin(0), clean(), margin(1)],
    goals: [['A DRAW', 'DRAW'], ['A CLEAN SHEET', 'CLEAN SHEET'], ['A WIN WITH A CLEAN SHEET', 'WIN TO NIL']],
  }),
];
export const CHALLENGE_IDS = CHALLENGES.map((c) => c.id);

export function challengeById(id) {
  for (let i = 0; i < CHALLENGES.length; i++) if (CHALLENGES[i].id === id) return CHALLENGES[i];
  return null;
}

// ---- dates (UTC) -----------------------------------------------------------------------------------
export function utcDate(ms) {
  const d = new Date(ms);
  const y = d.getUTCFullYear(), mo = d.getUTCMonth() + 1, da = d.getUTCDate();
  return y + '-' + (mo < 10 ? '0' : '') + mo + '-' + (da < 10 ? '0' : '') + da;
}

export function validDate(s) {
  if (typeof s !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(s)) return false;
  const y = +s.slice(0, 4), mo = +s.slice(5, 7), da = +s.slice(8, 10);
  if (y < 2000 || y > 2199 || mo < 1 || mo > 12 || da < 1) return false;
  return utcDate(Date.UTC(y, mo - 1, da)) === s;
}

function dayNumber(s) { return Math.round(Date.UTC(+s.slice(0, 4), +s.slice(5, 7) - 1, +s.slice(8, 10)) / 86400000); }

export function dailyName(date) {
  if (!validDate(date)) return 'DAILY';
  return 'DAILY - ' + (+date.slice(8, 10)) + ' ' + MONTHS[+date.slice(5, 7) - 1];
}

// ---- the daily challenge ----------------------------------------------------------------------------
// One of these templates, its numbers drawn from the date's own seeded Rng (the same for everyone
// on a UTC day): the clubs (two different ones), the weather and time of day, the score, the
// minute and the level. Each template's level range suits its start; a stronger CPU club takes a
// level off, and so does a late start when you are chasing (late: the later half of the minutes).
// The CPU bot reaches 1 star on every date checked by tools/challenge_test.mjs.
const DAILY = [
  { // behind: one down late on
    kind: 'behind', levels: [0, 2], minutes: [62, 72], late: true,
    build(r, x) {
      const a = r.int(0, 1);
      x.score = [a, a + 1];
      x.brief = [(a ? a + '-' + (a + 1) : 'ONE DOWN') + ' IN THE ' + ordinal(x.minute) + ' MINUTE.', 'DRAW FOR A STAR - WIN FOR MORE.'];
      x.rules = [margin(0), margin(1), margin(2)];
      x.goals = [['A DRAW', 'DRAW'], ['A WIN', 'WIN'], ['WIN BY 2 OR MORE', 'WIN BY 2']];
    },
  },
  { // ahead: a goal up, see it out
    kind: 'ahead', levels: [4, 4], minutes: [56, 64],
    build(r, x) {
      const a = r.int(0, 1);
      x.score = [a + 1, a];
      x.brief = [(a + 1) + '-' + a + ' UP IN THE ' + ordinal(x.minute) + ' MINUTE.', 'HOLD ON - AND KILL IT OFF IF YOU CAN.'];
      x.rules = [margin(1), clean(), scored(2)];
      x.goals = [['A WIN', 'WIN'], ['A WIN, LETTING NONE IN', 'NO GOALS IN'], ['THAT, AND 2 MORE GOALS OF YOUR OWN', 'SCORE 2 MORE']];
    },
  },
  { // level: all square, win it
    kind: 'level', levels: [0, 2], minutes: [55, 65], late: true,
    build(r, x) {
      const a = r.int(0, 2);
      x.score = [a, a];
      x.brief = [a + '-' + a + ' IN THE ' + ordinal(x.minute) + ' MINUTE.', 'A DRAW IS NO GOOD TODAY: WIN IT.'];
      x.rules = [margin(1), margin(2), margin(3)];
      x.goals = [['A WIN', 'WIN'], ['WIN BY 2 OR MORE', 'WIN BY 2'], ['WIN BY 3 OR MORE', 'WIN BY 3']];
    },
  },
  { // comeback: two down at the break
    kind: 'comeback', levels: [0, 1], minutes: [45, 45],
    build(r, x) {
      x.score = [0, 2];
      x.brief = ['0-2 AT HALF TIME.', 'A WHOLE HALF TO TURN IT ROUND.'];
      x.rules = [margin(0), margin(1), margin(2)];
      x.goals = [['A DRAW', 'DRAW'], ['A WIN', 'WIN'], ['WIN BY 2 OR MORE', 'WIN BY 2']];
    },
  },
  { // rush: goals against the clock
    kind: 'rush', levels: [0, 1], minutes: [65, 70], late: true,
    build(r, x) {
      x.score = [0, 0];
      x.brief = ['0-0 WITH ' + (90 - x.minute) + ' MINUTES LEFT.', 'GOALS, GOALS, GOALS.'];
      x.rules = [scored(1), scored(2), scored(3)];
      x.goals = [['SCORE A GOAL', 'SCORE'], ['SCORE 2', 'SCORE 2'], ['SCORE 3', 'SCORE 3']];
    },
  },
];
export const DAILY_KINDS = DAILY.map((t) => t.kind);

function dateSeed(date) { return (Math.imul(dayNumber(date) + 7919, 0x2c1b3c6d) ^ 0x0da11e) | 0 || 1; }

export function dailyChallenge(date) {
  if (!validDate(date)) return null;
  const rng = new Rng(dateSeed(date));
  rng.next();
  const r = { int: (lo, hi) => lo + Math.min(hi - lo, Math.floor(rng.next() * (hi - lo + 1))) };
  const t = DAILY[r.int(0, DAILY.length - 1)];
  const home = r.int(0, 15);
  let away = r.int(0, 14);
  if (away >= home) away++;
  const weather = WEATHER[r.int(0, WEATHER.length - 1)], time = TIMES[r.int(0, TIMES.length - 1)];
  let level = r.int(t.levels[0], t.levels[1]);
  const x = { minute: r.int(t.minutes[0], t.minutes[1]) };
  // a stronger CPU club, or (chasing a result: late) a start in the later half of the range: a level off
  const gap = TEAM_CLUBS[away].stars - TEAM_CLUBS[home].stars;
  if (gap >= 2) level--;
  if (gap >= 4) level--;
  if (t.late && x.minute * 2 > t.minutes[0] + t.minutes[1]) level--;
  if (level < 0) level = 0;
  t.build(r, x);
  return make({
    id: DAILY_ID, name: dailyName(date), date, brief: x.brief, home, away, level, weather, time,
    score: x.score, minute: x.minute, rules: x.rules, goals: x.goals,
  });
}

// ---- the match ----------------------------------------------------------------------------------------
// The club match for a challenge (src/teams/teams.js matchSpec: the human's club at home, as
// engine team 0, against the CPU's at the challenge's level; edits: the user's club edits).
export function challengeSpec(ch, edits, seed) {
  return matchSpec(edits, ch.home, ch.away, [true, false], ch.level, seed);
}

// The createMatch options for a challenge: the club match's (matchOpts: the human on team 0,
// mateDefend, auto-switch from the setting) plus the challenge's own. The caller adds the weather
// (conditions / cageConditions: the renderer needs them too) and, after createMatch, calls
// prepareMatch. Every option a challenge's match gets is set here, in one place: a later setting
// (FOULS) or a scenario that needs another engine option adds it below.
export function challengeOpts(ch, spec, slot, autoSwitch, fouls) {
  const o = matchOpts(spec, slot, null, autoSwitch === true);
  o.feel = true;                       // every match with a human (config FEEL)
  if (fouls === true) o.fouls = true;  // the FOULS setting, as every human match vs the CPU
  if (ch.cage) o.cage = true;
  if (ch.pens) o.pens = true;
  if (ch.start) o.start = { score: [ch.start.score[0], ch.start.score[1]], half: ch.start.half, time: ch.start.time };
  return o;
}

// After createMatch: who sits out.
export function prepareMatch(m, ch) {
  if (ch.off > 0) setOff(m.teams[0].players[OFF_PLAYER], true);
}

const OFF_X = -400;     // where setOff parks a player (src/sim/match.js OFF_X / OFF_Y)
export function keepOff(m) {
  const ps = m.teams[0].players;
  for (let i = 1; i < 5; i++) {
    const p = ps[i];
    if (p.off && p.x !== OFF_X) setOff(p, true);
  }
}

// ---- stars --------------------------------------------------------------------------------------------
export function endState(m, ch) {
  const g = m.glog;
  let c = 0;
  for (let i = 0; i < g.n && i < g.team.length; i++) if (g.team[i] === 0 && g.chip[i] && !g.og[i]) c++;
  const s0 = ch.start ? ch.start.score : [0, 0];
  const so = m.pensDone ? { score: [m.pensScore[0], m.pensScore[1]], missed: m.pk ? m.pk.taken[0] - m.pensScore[0] : 0 } : null;
  return { score: [m.score[0], m.score[1]], start: [s0[0], s0[1]], chips: c, shootout: so };
}

function met(r, sc0, sc1, st0, st1, ch, soWin, soMiss) {
  switch (r.k) {
    case 'margin': return sc0 - sc1 >= r.n;
    case 'scored': return sc0 - st0 >= r.n;
    case 'conceded': return sc1 - st1 <= r.n;
    case 'chips': return ch >= r.n;
    case 'won': return sc0 > sc1 || (sc0 === sc1 && soWin);
    case 'pensClean': return sc0 === sc1 && soWin && soMiss === 0;
    default: return false;
  }
}

export function starsFor(ch, e) {
  const so = e.shootout;
  const soWin = !!so && so.score[0] > so.score[1], soMiss = so ? so.missed : 99;
  let s = 0;
  while (s < STAR_MAX && met(ch.rules[s], e.score[0], e.score[1], e.start[0], e.start[1], e.chips, soWin, soMiss)) s++;
  return s;
}

// The stars if the match ended now (the HUD's target line). Reads the match directly; no allocation.
export function liveStars(ch, m) {
  const g = m.glog, st = ch.start;
  let c = 0;
  for (let i = 0; i < g.n && i < g.team.length; i++) if (g.team[i] === 0 && g.chip[i] === 1 && g.og[i] === 0) c++;
  const done = m.pensDone, soWin = done && m.pensScore[0] > m.pensScore[1];
  const soMiss = done && m.pk !== null ? m.pk.taken[0] - m.pensScore[0] : 99;
  const st0 = st !== null ? st.score[0] : 0, st1 = st !== null ? st.score[1] : 0;
  let s = 0;
  while (s < STAR_MAX && met(ch.rules[s], m.score[0], m.score[1], st0, st1, c, soWin, soMiss)) s++;
  return s;
}

// ---- text -----------------------------------------------------------------------------------------------
// The brief's start line: "0-1, 70TH MINUTE - 0:40 TO PLAY" / "0-0 AT HALF TIME - 1:30 TO PLAY" /
// "A WHOLE MATCH - 2 X 1:30".
export function startText(ch) {
  const st = ch.start;
  if (st === null) return 'A WHOLE MATCH FROM THE KICK-OFF - 2 X ' + clockText(MATCH.halfSeconds);
  const sc = st.score[0] + '-' + st.score[1];
  const left = clockText(st.time) + ' TO PLAY';
  if (st.half === 2 && st.time >= MATCH.halfSeconds) return sc + ' AT HALF TIME - ' + left;
  return sc + ', ' + ordinal(ch.minute) + ' MINUTE - ' + left;
}

export function levelName(level) { return LEVELS[level] ? LEVELS[level].name : '?'; }
