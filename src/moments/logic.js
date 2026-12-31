// Moments (docs/specs/phase8-2-moments.md): eleven short story scenes of 10-14 s, won for 1-3
// stars, told as one player's rise from a park pitch to a cup final. Pure logic, no DOM; runs
// under Node (tools/moments_test.mjs).
//
// A scene is plain data (MOMENTS): who stands where, who has the ball, the clubs, the CPU's level,
// the seconds to play and the three star rules. It is played on the real pitch by a live match:
// the engine's 1p with the opt-in createMatch `drill` (a GOAL or a dead ball waits for us, the
// match clock never runs; `rush` lets the keeper come out at a breakaway), the clubs' kits and
// names, the hero always team 0's player 3 (HERO_NAME in every chapter).
//
// A session drives one match: beginMoment places the players and freezes the picture for FREEZE
// seconds (the caller does not step the match while frozen(s), only calls tickMoment); after that
// tickMoment runs once per sim tick, right after stepMatch. It watches the match (the ball, the
// goal log, the one-two, passes and shots), ends the scene and judges it. Nothing in tickMoment
// allocates: the session is made once (createMoment) and its end record is filled in place.
//
// How a scene ends: a goal (either side), the ball out, their keeper holding it, the other side on
// the ball for LOSE_TIME s (a scene where they start with it: only once we have had it), or time
// up; and LOOSE_TIME s after a shot of ours that nobody has picked up since (a miss off the post,
// a parry rolling away: no waiting for the clock). A defending scene (kind 'defend') ends when they score, when we win the ball, when the ball
// goes out or at time up. The penalty (kind 'pen') ends with the kick: a goal, or the flight over.
// What is seen is what counts: a shot still on its way to a goal when the clock or the loose-ball
// rule runs out is played out first (flying(): at most SHOT_WAIT s more), and at the end whoever
// holds the ball lets go of it where it is (finish()), so nothing rolls into a net after the word.
//
// Stars: rules[k] is star k + 1's rule; stars are cumulative (star n needs rules 1..n). Every rule
// reads the end record alone (judge(scene, e)), so the judge is tested on made-up end states:
//   goal                you scored                  within n     you scored within n s of play
//   noPass              no pass by your side        oneTwo       a one-two came back to you
//   goalOneTwo          a goal by the one-two's passer, the ball his since it came back
//   chip / charged      the goal was a chip / a charged (curling) shot
//   far                 the goal went in on the far side of the middle from where the hero started
//   through             the hero's through-ball reached a mate     assist   a mate scored, the hero's assist
//   firstTime           the scoring shot was hit within FIRST_TIME s of getting the ball
//   passed              a goal, after a pass of yours reached a mate
//   dist n              a goal from n px or more    firstShot    a goal with your first shot
//   survive             they did not score          noOnTarget   no shot on target against you
//   won                 the player you control won the ball (not a mate, not the keeper)
//   mateOrChip   the hero scored from a mate's pass, or a chip went in
//   corner              a goal CORNER px or more off the goal's middle
//   power n             a goal struck at n or more of the full charge
//
// API:
//   MOMENTS (11 scenes), MOMENT_IDS, CHAPTERS, STAR_MAX, HERO_NAME, FREEZE, LOSE_TIME, FIRST_TIME,
//   CORNER, END (end reasons), END_WORD (the HUD's big word for each)
//   momentById(id) -> the scene or null;  momentIndex(id) -> 0..10 or -1
//   unlocked(best, i) -> scene i can be played (the first always; then a star in the one before)
//   momentSpec(scene, seed) -> the club match spec (Teams.matchSpec, the default clubs; the hero named)
//   momentOpts(scene, spec, slot) -> createMatch options (the caller adds the weather)
//   createMoment() -> s;  beginMoment(s, m, scene);  frozen(s);  tickMoment(s, m)
//   judge(scene, e) -> 0..3;  ruleMet(rule, e) -> bool;  newEnd() -> a blank end record
//   buildHints() the key hints from player 1's bindings again (beginMoment calls it; never per frame)
//   hintFor(scene, pad) -> the brief's how-to line (pad: 0 keyboard, 1 pad, 2 touch)
//   dailyMoment(date) -> the day's scene (id DAILY_ID, chapter -1, not in MOMENTS), or null for a
//     bad date; made anew each call, the same for the same date. It plays like any other scene
//   dailyKind(date) -> which of DAILY_KINDS it is ('' for a bad date)
//   utcDate(ms), validDate(s) (the daily challenge's);  dayBefore(date) -> 'YYYY-MM-DD' ('' if bad)
//
// A scene's fields: id, name, title (the name; the daily moment's own, 16 characters at most), date
// ('' or the daily moment's 'YYYY-MM-DD'), chapter (0..2, -1 the daily moment's), brief [2 lines],
// home / away (club ids), level
// (0 ROOKIE .. 4 EXPERT), weather, time (of day), secs (seconds of play), kind ('score' | 'defend'
// | 'pen'), score (at the start), scoreText (the HUD's, '' none), lose (1 the loss rule always, 2
// once we have had the ball, 0 never), rush, players ([team, slot, [x, y], fx, fy, down?]: down,
// seconds he lies on the ground at the start), ball ([team,
// slot] the owner), hint, rules [3], goals [3 x [the brief's words, the HUD's short words]], lines
// (the HUD's words), side (the hero's side of the middle at the start: -1, 0, 1).
//
// Session fields read by the HUD and the UI: scene, t (seconds of play), left (seconds left),
// freeze (seconds of the opening picture still to hold), over, pt (seconds since the end), why
// (END), stars, met (Uint8Array(3): each rule met on its own), e (the end record).

import { FIELD, KEEPER, DT } from '../config.js';
import { ST, PS, PSTAT, PSTAT_N } from '../sim/defs.js';
import { drillLive } from '../sim/match.js';
import { startPenalty } from '../sim/pens.js';
import { place, allOff, giveTo } from '../training/logic.js';
import { matchSpec, matchOpts, defaultEdits } from '../teams/teams.js';
import { TEAM_CLUBS, CLUB_N } from '../teams/data.js';
import { TIMES } from '../weather.js';
import { Rng } from '../sim/rng.js';
import { utcDate, validDate, dailyName } from '../challenge/logic.js';
import { keyLabel } from '../keys.js';

export { utcDate, validDate };
export const STAR_MAX = 3;
export const CHAPTERS = ['THE PARK', 'THE CLUB', 'THE FINAL'];
export const HERO_NAME = 'K. KIPPS';
export const FREEZE = 0.6;          // seconds the opening picture holds before play
export const LOSE_TIME = 0.7;       // seconds the other side may have the ball before it is over
export const FIRST_TIME = 0.6;      // a "first-time" finish: struck within this long of getting it
export const CORNER = 15;           // px off the goal's middle (at the line) that counts as a corner
export const LOOSE_TIME = 2;        // seconds after a shot of ours with the ball nobody's: it is over
export const SHOT_WAIT = 3;         // ...but a shot still flying at a goal is waited for, this long at most
const SHOT_V = 30;                  // px/s towards the goal: slower than this it is not flying

// Why it ended (the HUD's big word: END_WORD)
export const END = { NONE: 0, GOAL: 1, SAVED: 2, LOST: 3, OUT: 4, TIME: 5, CONCEDED: 6, SAFE: 7, WON: 8, MISSED: 9 };
export const END_WORD = ['', 'GOAL!', 'SAVED!', 'LOST IT', 'OUT', 'TIME UP', 'THEY SCORED', 'SAFE!', 'WON IT!', 'NO GOAL'];

const X0 = FIELD.x0, X1 = FIELD.x1, CY = FIELD.cy;
const GK_X = X1 - KEEPER.lineMin, GK_X0 = X0 + KEEPER.lineMin;

// ---- the scenes -------------------------------------------------------------------------------
// Places: R(dx, dy) is dx px out from the goal we attack (the right-hand one) and dy below its
// middle; L(dx, dy) the same from our own goal (the left-hand one).
function R(dx, dy) { return [X1 - dx, CY + dy]; }
function L(dx, dy) { return [X0 + dx, CY + dy]; }
const goal = () => ({ k: 'goal', n: 0 });
const within = (n) => ({ k: 'within', n });
const rule = (k, n) => ({ k, n: n || 0 });

function make(d) {
  const sc = {
    id: d.id, name: d.name, title: d.title || d.name, date: d.date || '', chapter: d.chapter, brief: d.brief,
    home: d.home, away: d.away, level: d.level, weather: d.weather || 'CLEAR', time: d.light || 'NIGHT',
    secs: d.secs, kind: d.kind || 'score', score: d.score || [0, 0], scoreText: d.scoreText || '',
    lose: d.lose === undefined ? 1 : d.lose, rush: d.rush === true, pen: d.kind === 'pen',
    players: d.players, ball: d.ball || null, hint: d.hint || 'shoot', mods: d.mods || [],
    rules: d.rules, goals: d.goals, lines: d.goals.map((g) => g[1]), side: 0,
  };
  for (const p of d.players) if (p[0] === 0 && p[1] === 3) sc.side = p[2][1] > CY ? 1 : p[2][1] < CY ? -1 : 0;
  return sc;
}

// Clubs (src/teams/data.js ids): the park BRN (15) v CVW (14); the club TID (12) v MRK (13) and
// CRG (11); the final SEA (10) v PHV (8).
export const MOMENTS = [
  // ---- THE PARK ----
  make({
    id: 'one-on-one', name: 'ONE ON ONE', chapter: 0, light: 'DAY',
    brief: ['SUNDAY MORNING IN THE PARK. ONE DEFENDER LEFT, AND', 'HIS SOCKS ARE ROUND HIS ANKLES. TAKE HIM ON AND SCORE.'],
    home: 15, away: 14, level: 0, secs: 12, hint: 'dribble', mods: [[1, 1, 'spd', 0.75], [1, 1, 'tak', 0.25]],
    players: [[0, 3, R(222, 12), 1, 0], [0, 4, R(196, -72), 1, 0], [1, 1, R(140, -18), -1, 0], [1, 0, [GK_X, CY], -1, 0]],
    ball: [0, 3],
    rules: [goal(), within(10), rule('noPass')],
    goals: [['SCORE', 'SCORE'], ['SCORE WITHIN 10 SECONDS', 'IN 10 S'], ['DO IT ALL YOURSELF: NO PASSES', 'NO PASS']],
  }),
  make({
    id: 'give-and-go', name: 'GIVE AND GO', chapter: 0, light: 'DAY',
    brief: ['TWO OF THEM ARE COMING. PASS, RUN, GET IT BACK:', 'THE OLDEST TRICK IN THE PARK.'],
    home: 15, away: 14, level: 0, secs: 12, hint: 'onetwo',
    players: [[0, 3, R(175, 22), 1, 0], [0, 4, R(130, -34), -1, 0], [1, 1, R(128, 22), -1, 0], [1, 2, R(212, -14), 1, 0], [1, 0, [GK_X, CY], -1, 0]],
    ball: [0, 3],
    rules: [rule('oneTwo'), goal(), rule('goalOneTwo')],
    goals: [['PLAY A ONE-TWO', 'ONE-TWO'], ['SCORE', 'SCORE'], ['SCORE STRAIGHT FROM THE ONE-TWO', 'FROM IT']],
  }),
  make({
    id: 'win-it-back', name: 'WIN IT BACK', chapter: 0, light: 'DAY',
    brief: ['THEIR DEFENDER IS SHOWING OFF ON THE BALL.', 'TAKE IT OFF HIM, THEN MAKE HIM SORRY.'],
    home: 15, away: 14, level: 0, secs: 14, lose: 2, hint: 'tackle', mods: [[1, 1, 'spd', 0.8]],
    players: [[0, 3, R(170, 6), 1, 0], [1, 1, R(118, 10), -1, 0], [1, 0, [GK_X, CY], -1, 0]],
    ball: [1, 1],
    rules: [goal(), within(12), within(8)],
    goals: [['WIN THE BALL AND SCORE', 'SCORE'], ['SCORE WITHIN 12 SECONDS', 'IN 12 S'], ['SCORE WITHIN 8 SECONDS', 'IN 8 S']],
  }),
  // ---- THE CLUB ----
  make({
    id: 'over-the-top', name: 'OVER THE TOP', chapter: 1, light: 'DUSK',
    brief: ['A SCOUT SAW IT ALL. NOW KIPPS PLAYS FOR A CLUB, AND', 'THEIR KEEPER RUNS OUT AT EVERYTHING. CHIP HIM.'],
    home: 12, away: 13, level: 1, secs: 10, rush: true, hint: 'chip',
    players: [[0, 3, R(125, 6), 1, 0], [1, 0, R(48, 2), -1, 0], [1, 1, R(172, 24), 1, 0]],
    ball: [0, 3],
    rules: [goal(), rule('chip'), within(4)],
    goals: [['SCORE', 'SCORE'], ['SCORE WITH A CHIP', 'A CHIP'], ['CHIP HIM WITHIN 4 SECONDS', 'IN 4 S']],
  }),
  make({
    id: 'round-the-block', name: 'ROUND THE BLOCK', chapter: 1, light: 'DUSK',
    brief: ['A DEFENDER THE SIZE OF A FRIDGE IS IN THE WAY.', 'HE WILL NOT MOVE, SO BEND IT ROUND HIM.'],
    home: 12, away: 13, level: 1, secs: 10, hint: 'curl', mods: [[1, 1, 'spd', 0.04], [1, 1, 'tak', 0]],
    players: [[0, 3, R(92, 48), 0.8, -0.6], [1, 1, R(64, 30), -0.8, 0.6], [1, 0, [GK_X, CY], -1, 0]],
    ball: [0, 3],
    rules: [goal(), rule('charged'), rule('far')],
    goals: [['SCORE', 'SCORE'], ['SCORE WITH A CHARGED SHOT', 'CURL IT'], ['CURL IT INTO THE FAR HALF', 'FAR SIDE']],
  }),
  make({
    id: 'thread-it', name: 'THREAD IT', chapter: 1, light: 'DUSK',
    brief: ['YOUR MATE IS OFF ON A RUN, WAVING HIS ARMS', 'LIKE A WINDMILL. SLIDE IT INTO HIS PATH.'],
    home: 12, away: 11, level: 1, secs: 12, hint: 'through',
    players: [[0, 3, R(210, 26), 1, 0], [0, 4, R(158, -8), 1, 0], [1, 1, R(128, -46), -1, 0], [1, 2, R(124, 28), -1, 0], [1, 0, [GK_X, CY], -1, 0]],
    ball: [0, 3],
    rules: [rule('through'), rule('assist'), rule('firstTime')],
    goals: [['A THROUGH-BALL TO YOUR MATE', 'THROUGH'], ['HE SCORES FROM IT', 'ASSIST'], ['HE HITS IT FIRST TIME', '1ST TIME']],
  }),
  make({
    id: 'two-on-one', name: 'TWO ON ONE', chapter: 1, light: 'DUSK',
    brief: ['A COUNTER! TWO OF YOU, ONE OF THEM, AND HE LOOKS', 'WORRIED. MAKE HIM PICK THE WRONG ONE.'],
    home: 12, away: 11, level: 1, secs: 10, hint: 'pass', mods: [[1, 1, 'tak', 0.6]],
    players: [[0, 3, R(195, 28), 1, 0], [0, 4, R(185, -42), 1, 0], [1, 1, R(118, -4), -1, 0], [1, 0, [GK_X, CY], -1, 0]],
    ball: [0, 3],
    rules: [goal(), rule('passed'), within(6)],
    goals: [['SCORE', 'SCORE'], ['SCORE AFTER A PASS', 'PASS IT'], ['SCORE WITHIN 6 SECONDS', 'IN 6 S']],
  }),
  // ---- THE FINAL ----
  make({
    id: 'from-distance', name: 'FROM DISTANCE', chapter: 2,
    brief: ['THE CUP SEMI-FINAL. NOBODY IS CLOSING KIPPS DOWN.', 'THEY WILL BE IN A SECOND. HIT IT FROM THERE!'],
    home: 10, away: 8, level: 0, secs: 10, hint: 'power',
    players: [[0, 3, R(195, 60), 1, 0], [1, 1, R(84, -46), -1, 0], [1, 2, R(236, 46), 1, 0], [1, 0, [GK_X, CY], -1, 0]],
    ball: [0, 3],
    rules: [goal(), rule('dist', 120), rule('firstShot')],
    goals: [['SCORE', 'SCORE'], ['SCORE FROM 120 OR MORE OUT', 'FROM 120'], ['WITH YOUR FIRST SHOT', '1ST SHOT']],
  }),
  make({
    id: 'hold-out', name: 'HOLD OUT', chapter: 2, kind: 'defend', lose: 0,
    brief: ['1-0 UP WITH 12 SECONDS LEFT, AND THEY ARE ALL', 'COMING. KEEP THEM OUT. NO HEROICS. WELL, MAYBE ONE.'],
    home: 10, away: 8, level: 2, secs: 12, score: [1, 0], scoreText: '1-0 UP', hint: 'defend', mods: [[0, 1, 'tak', 0.3]],
    players: [[1, 3, L(150, 12), -1, 0], [1, 4, L(128, -52), -1, 0], [1, 2, L(176, 62), -1, 0],
      [0, 0, [GK_X0, CY], 1, 0], [0, 3, L(98, 18), 1, 0], [0, 1, L(80, -30), 1, 0]],
    ball: [1, 3],
    rules: [rule('survive'), rule('noOnTarget'), rule('won')],
    goals: [['DO NOT LET THEM SCORE', 'NO GOAL'], ['NO SHOT ON TARGET', 'NO SHOTS'], ['WIN THE BALL BACK YOURSELF', 'WIN IT']],
  }),
  make({
    id: 'last-kick', name: 'LAST KICK', chapter: 2,
    brief: ['THE FINAL. 0-1 DOWN IN THE LAST MINUTE. THE FANS', 'ARE BITING THEIR NAILS. AND THEIR SCARVES.'],
    home: 10, away: 8, level: 2, secs: 12, score: [0, 1], scoreText: '0-1 DOWN', hint: 'pass',
    players: [[0, 3, R(165, 0), 1, 0], [0, 4, R(140, -52), 1, 0], [0, 2, R(205, 50), 1, 0],
      [1, 1, R(108, -22), -1, 0], [1, 2, R(100, 32), -1, 0], [1, 0, [GK_X, CY], -1, 0]],
    ball: [0, 3],
    rules: [goal(), within(8), rule('mateOrChip')],
    goals: [['SCORE TO MAKE IT 1-1', 'SCORE'], ['SCORE WITHIN 8 SECONDS', 'IN 8 S'], ['FROM A MATE\'S PASS, OR A CHIP', 'PASS/CHIP']],
  }),
  make({
    id: 'the-final', name: 'THE FINAL', chapter: 2, kind: 'pen',
    brief: ['1-1, THE LAST KICK OF THE FINAL: A PENALTY. WHO TAKES', 'IT? KIPPS, OF COURSE. SCORE AND THE CUP IS YOURS.'],
    home: 10, away: 8, level: 2, secs: 10, score: [1, 1], scoreText: '1-1', hint: 'pen',
    players: [], ball: null,
    rules: [goal(), rule('corner'), rule('power', 0.8)],
    goals: [['SCORE THE PENALTY', 'SCORE'], ['INTO A CORNER', 'CORNER'], ['A CORNER, AT 80% POWER OR MORE', '80% POWER']],
  }),
];
export const MOMENT_IDS = MOMENTS.map((s) => s.id);

export function momentIndex(id) {
  for (let i = 0; i < MOMENTS.length; i++) if (MOMENTS[i].id === id) return i;
  return -1;
}
export function momentById(id) { const i = momentIndex(id); return i < 0 ? null : MOMENTS[i]; }

export function unlocked(best, i) { return i === 0 || (i > 0 && i < MOMENTS.length && best[i - 1] > 0); }

// ---- the daily moment -------------------------------------------------------------------------------
// One scene a UTC day, the same for everyone, drawn from the date's own seeded Rng: a template
// (DAILY: the shapes of the scenes above), the two clubs, the time of day, the whole set-up
// mirrored top to bottom or not, and small moves, seconds, a level and star rules within ranges
// that tools/moments_test.mjs plays through (a planned player wins a star every day). The CPU
// club's own ratings would make some days much harder than others: a template that leans on beating
// their keeper or outrunning a defender takes clubs of `max` stars or fewer, and a club of 4 or 5
// stars takes a level off. The seeds are not the daily challenge's (src/challenge/logic.js), so the
// two dailies of a day have nothing to do with each other.
//
// A template: kind (its id), title, max (their club's most stars), levels [lo, hi], lines (the
// brief's second line, one of them), build(r, x, v): fills x (what make() takes); v is 1, or -1
// for the mirrored set-up, and the hero always starts on v's side of the middle.
export const DAILY_ID = 'daily';
const keeper = () => [1, 0, [GK_X, CY], -1, 0];
const inS = (n) => ['SCORE WITHIN ' + n + ' SECONDS', 'IN ' + n + ' S'];
const DAILY = [
  { // one defender, and a mate nobody has to use
    kind: 'breakaway', title: 'BREAKAWAY', max: 5, levels: [0, 1],
    lines: ['ONE DEFENDER LEFT, AND HE HAS SEEN BETTER DAYS.', 'ONE MAN BETWEEN YOU AND THE KEEPER. LEAVE HIM THERE.'],
    build(r, x, v) {
      x.secs = 12; x.hint = 'dribble'; x.mods = [[1, 1, 'spd', 0.7], [1, 1, 'tak', 0.2]];
      x.players = [[0, 3, R(r.int(205, 228), v * r.int(8, 24)), 1, 0], [0, 4, R(196, v * -72), 1, 0], [1, 1, R(r.int(130, 150), v * r.int(-20, 0)), -1, 0], keeper()];
      const n = r.int(9, 10), solo = r.int(0, 1);
      x.rules = [goal(), within(n), rule(solo ? 'noPass' : 'firstShot')];
      x.goals = [['SCORE', 'SCORE'], inS(n), solo ? ['DO IT ALL YOURSELF: NO PASSES', 'NO PASS'] : ['WITH YOUR FIRST SHOT', '1ST SHOT']];
    },
  },
  { // pass, run, get it back
    kind: 'onetwo', title: 'THERE AND BACK', max: 5, levels: [0, 2],
    lines: ['LEND YOUR MATE THE BALL. HE IS GOOD FOR IT.', 'PASS, RUN, GET IT BACK. THEN THE EASY BIT: SCORE.'],
    build(r, x, v) {
      x.secs = 12; x.hint = 'onetwo';
      const dx = r.int(168, 182), dy = r.int(16, 28);
      x.players = [[0, 3, R(dx, v * dy), 1, 0], [0, 4, R(dx - r.int(40, 48), v * -r.int(28, 40)), -1, 0], [1, 1, R(dx - 47, v * dy), -1, 0], [1, 2, R(dx + 37, v * -14), 1, 0], keeper()];
      const n = r.int(7, 8), quick = r.int(0, 1);
      x.rules = [rule('oneTwo'), goal(), quick ? within(n) : rule('goalOneTwo')];
      x.goals = [['PLAY A ONE-TWO', 'ONE-TWO'], ['SCORE', 'SCORE'], quick ? inS(n) : ['SCORE STRAIGHT FROM THE ONE-TWO', 'FROM IT']];
    },
  },
  { // they have it: take it, then score
    kind: 'winback', title: 'PICKPOCKET', max: 4, levels: [0, 1],
    lines: ['THEIR DEFENDER IS ADMIRING THE BALL. RELIEVE HIM OF IT.', 'HE HAS THE BALL AND NO IDEA. TAKE IT AND SCORE.'],
    build(r, x, v) {
      x.secs = 14; x.lose = 2; x.hint = 'tackle'; x.mods = [[1, 1, 'spd', 0.8]];
      const dx = r.int(160, 178), dy = r.int(6, 16);
      x.players = [[0, 3, R(dx, v * dy), 1, 0], [1, 1, R(dx - r.int(44, 54), v * (dy + r.int(-4, 4))), -1, 0], keeper()];
      const a = r.int(11, 12), b = r.int(7, 8);
      x.rules = [goal(), within(a), within(b)];
      x.goals = [['WIN THE BALL AND SCORE', 'SCORE'], inS(a), inS(b)];
    },
  },
  { // the keeper runs out: chip him
    kind: 'chip', title: 'RUSH HOUR', max: 5, levels: [0, 2],
    lines: ['THEIR KEEPER HAS LEFT HIS LINE. HE MAY REGRET IT. CHIP.', 'THE KEEPER IS COMING OUT TO SAY HELLO. GO OVER HIM.'],
    build(r, x, v) {
      x.secs = 10; x.rush = true; x.hint = 'chip';
      const dx = r.int(116, 134), dy = r.int(4, 26), n = r.int(3, 4);
      x.players = [[0, 3, R(dx, v * dy), 1, 0], [1, 0, R(r.int(44, 52), v * r.int(0, 8)), -1, 0], [1, 1, R(dx + 47, v * (dy + 18)), 1, 0]];
      x.rules = [goal(), rule('chip'), within(n)];
      x.goals = [['SCORE', 'SCORE'], ['SCORE WITH A CHIP', 'A CHIP'], ['CHIP HIM WITHIN ' + n + ' SECONDS', 'IN ' + n + ' S']];
    },
  },
  { // a man in the way who does not move
    kind: 'curl', title: 'ROUND THE HOUSES', max: 3, levels: [0, 1],
    lines: ['HE IS IN THE WAY AND HE LIKES IT THERE. BEND IT ROUND.', 'THAT DEFENDER HAS PUT DOWN ROOTS. CURL IT ROUND HIM.'],
    build(r, x, v) {
      x.secs = 10; x.hint = 'curl'; x.mods = [[1, 1, 'spd', 0.04], [1, 1, 'tak', 0]];
      const dx = r.int(72, 82), dy = r.int(20, 30), far = r.int(0, 1);
      x.players = [[0, 3, R(dx, v * dy), 0.8, v * -0.6], [1, 1, R(dx - r.int(24, 34), v * (dy - r.int(0, 6))), -0.8, v * 0.6], keeper()];
      x.rules = [goal(), rule('charged'), rule(far ? 'far' : 'firstShot')];
      x.goals = [['SCORE', 'SCORE'], ['SCORE WITH A CHARGED SHOT', 'CURL IT'], far ? ['CURL IT INTO THE FAR HALF', 'FAR SIDE'] : ['WITH YOUR FIRST SHOT', '1ST SHOT']];
    },
  },
  { // a through-ball for a runner
    kind: 'through', title: 'MIND THE GAP', max: 5, levels: [0, 2],
    lines: ['A MATE IS RUNNING AND THERE IS A GAP. JOIN THE DOTS.', 'YOUR MATE HAS SET OFF WITHOUT THE BALL. SEND IT ON.'],
    build(r, x, v) {
      x.secs = 12; x.hint = 'through';
      const dx = r.int(204, 216), n = r.int(5, 6), first = r.int(0, 1);
      x.players = [[0, 3, R(dx, v * r.int(20, 32)), 1, 0], [0, 4, R(dx - 52, v * -r.int(4, 12)), 1, 0], [1, 1, R(128, v * -r.int(44, 52)), -1, 0], [1, 2, R(124, v * r.int(26, 34)), -1, 0], keeper()];
      x.rules = [rule('through'), rule('assist'), first ? rule('firstTime') : within(n)];
      x.goals = [['A THROUGH-BALL TO YOUR MATE', 'THROUGH'], ['HE SCORES FROM IT', 'ASSIST'], first ? ['HE HITS IT FIRST TIME', '1ST TIME'] : inS(n)];
    },
  },
  { // a counter: two of you, one of them
    kind: 'twoone', title: 'DOUBLE TROUBLE', max: 3, levels: [0, 1],
    lines: ['TWO OF YOU, ONE OF THEM. HE HAS DONE THE SUMS TOO.', 'A COUNTER, TWO AGAINST ONE. SHARING IS ENCOURAGED.'],
    build(r, x, v) {
      x.secs = 10; x.hint = 'pass'; x.mods = [[1, 1, 'tak', 0.6]];
      const dx = r.int(182, 200), n = r.int(6, 7);
      x.players = [[0, 3, R(dx, v * r.int(24, 36)), 1, 0], [0, 4, R(dx - 10, v * -r.int(36, 46)), 1, 0], [1, 1, R(r.int(112, 122), v * -r.int(0, 8)), -1, 0], keeper()];
      x.rules = [goal(), rule('passed'), within(n)];
      x.goals = [['SCORE', 'SCORE'], ['SCORE AFTER A PASS', 'PASS IT'], inS(n)];
    },
  },
  { // nobody near him: hit it
    kind: 'distance', title: 'LONG SHOT', max: 3, levels: [0, 1],
    lines: ['NOBODY IS CLOSING KIPPS DOWN. A MISTAKE. HAVE A GO.', 'IT IS A LONG WAY OUT. THE BALL DOES NOT KNOW THAT.'],
    build(r, x, v) {
      x.secs = 10; x.hint = 'power';
      const n = r.int(10, 11) * 10;
      x.players = [[0, 3, R(r.int(142, 158), v * r.int(10, 15)), 1, 0], [1, 1, R(84, v * -46), -1, 0], [1, 2, R(196, v * 46), 1, 0], keeper()];
      x.rules = [goal(), rule('dist', n), rule('charged')];
      x.goals = [['SCORE', 'SCORE'], ['SCORE FROM ' + n + ' OR MORE OUT', 'FROM ' + n], ['WITH A CHARGED SHOT', 'CHARGED']];
    },
  },
  { // a goal up, and they are coming
    kind: 'holdout', title: 'PARK THE BUS', max: 4, levels: [1, 2],
    lines: ['A GOAL UP, SECONDS LEFT, AND THEY ALL WANT A WORD.', 'IN FRONT, JUST. KEEP THEM OUT AND SAY NOTHING.'],
    build(r, x, v) {
      const g = r.int(0, 2);
      x.kind = 'defend'; x.lose = 0; x.secs = r.int(11, 13); x.hint = 'defend'; x.mods = [[0, 1, 'tak', 0.3]];
      x.score = [g + 1, g]; x.scoreText = (g + 1) + '-' + g + ' UP';
      x.players = [[1, 3, L(r.int(145, 158), v * r.int(8, 20)), -1, 0], [1, 4, L(128, v * -r.int(46, 58)), -1, 0], [1, 2, L(176, v * r.int(54, 68)), -1, 0],
        [0, 0, [GK_X0, CY], 1, 0], [0, 3, L(r.int(94, 102), v * r.int(14, 24)), 1, 0], [0, 1, L(80, v * -r.int(24, 34)), 1, 0]];
      x.ball = [1, 3];
      x.rules = [rule('survive'), rule('noOnTarget'), rule('won')];
      x.goals = [['DO NOT LET THEM SCORE', 'NO GOAL'], ['NO SHOT ON TARGET', 'NO SHOTS'], ['WIN THE BALL BACK YOURSELF', 'WIN IT']];
    },
  },
  { // a goal down at the death, with mates
    kind: 'late', title: 'STOPPAGE TIME', max: 3, levels: [0, 1],
    lines: ['A GOAL DOWN AT THE DEATH. THE REFEREE IS EYEING HIS WATCH.', 'LAST ATTACK, A GOAL DOWN. SOME FANS HAVE LEFT ALREADY.'],
    build(r, x, v) {
      const g = r.int(0, 2), n = r.int(8, 9), h = r.int(0, 1);
      x.secs = 12; x.hint = 'pass'; x.score = [g, g + 1]; x.scoreText = g + '-' + (g + 1) + ' DOWN';
      x.players = [[0, 3, R(r.int(163, 175), v * r.int(4, 14)), 1, 0], [0, 4, R(140, v * -r.int(48, 58)), 1, 0], [0, 2, R(205, v * 50), 1, 0],
        [1, 1, R(108, v * -r.int(14, 24)), -1, 0], [1, 2, R(100, v * r.int(28, 38)), -1, 0], keeper()];
      x.rules = [goal(), rule('passed'), h ? rule('mateOrChip') : within(n)];
      x.goals = [['SCORE TO MAKE IT ' + (g + 1) + '-' + (g + 1), 'SCORE'], ['SCORE AFTER A PASS', 'PASS IT'], h ? ['FROM A MATE\'S PASS, OR A CHIP', 'PASS/CHIP'] : inS(n)];
    },
  },
  { // the penalty
    kind: 'pen', title: 'SPOT KICK', max: 5, levels: [0, 2],
    lines: ['A PENALTY. NOBODY ELSE WANTED IT, SO IT IS YOURS.', 'A PENALTY, AND THE REGULAR TAKER HAS A COUGH.'],
    build(r, x) {
      const g = r.int(0, 3), pw = r.int(7, 8);
      x.kind = 'pen'; x.secs = 10; x.hint = 'pen'; x.score = [g, g]; x.scoreText = g + '-' + g;
      x.players = []; x.ball = null;
      x.rules = [goal(), rule('corner'), rule('power', pw / 10)];
      x.goals = [['SCORE THE PENALTY', 'SCORE'], ['INTO A CORNER', 'CORNER'], ['A CORNER, AT ' + pw + '0% POWER OR MORE', pw + '0% POWER']];
    },
  },
];
export const DAILY_KINDS = DAILY.map((t) => t.kind);

// The brief's first line: [before the club's name, after it] (a name is 16 characters at most).
const LOAN = [
  ['KIPPS IS ON LOAN AT ', ' TODAY.'],
  ['ON LOAN AT ', ' FOR A DAY. LUNCH INCLUDED.'],
  ['', ' HAVE KIPPS FOR A DAY. THE KIT NEARLY FITS.'],
  ['', ' WERE A MAN SHORT. KIPPS HAD HIS BOOTS.'],
];

function dayNumber(date) { return Math.round(Date.UTC(+date.slice(0, 4), +date.slice(5, 7) - 1, +date.slice(8, 10)) / 86400000); }
function dice(seed) {
  const rng = new Rng(seed | 0 || 1);
  rng.next();
  return { int: (lo, hi) => lo + Math.min(hi - lo, Math.floor(rng.next() * (hi - lo + 1))) };
}

// The templates come round in blocks: each block of DAILY.length days has every one once, in an
// order of its own; a block that would open with the last one's closing kind swaps its first two.
function blockOrder(b) {
  const r = dice(Math.imul(b + 5087, 0x1f3d5b79) ^ 0x3a7c15), o = DAILY.map((t, i) => i);
  for (let i = o.length - 1; i > 0; i--) { const j = r.int(0, i), t = o[i]; o[i] = o[j]; o[j] = t; }
  return o;
}
function dayTemplate(day) {
  const n = DAILY.length, b = Math.floor(day / n), k = day - b * n, o = blockOrder(b);
  if (k < 2 && o[0] === blockOrder(b - 1)[n - 1]) return DAILY[o[1 - k]];
  return DAILY[o[k]];
}
export function dailyKind(date) { return validDate(date) ? dayTemplate(dayNumber(date)).kind : ''; }

export function dayBefore(date) { return validDate(date) ? utcDate((dayNumber(date) - 1) * 86400000) : ''; }

export function dailyMoment(date) {
  if (!validDate(date)) return null;
  const day = dayNumber(date), t = dayTemplate(day), r = dice(Math.imul(day + 3571, 0x5bd1e995) ^ 0x4d0e7);
  // the 16 clubs only (ids 0..CLUB_N - 1), never a country: the day's scene is the same on every
  // version of the game, and you are on loan at a club
  let away = r.int(0, CLUB_N - 1);
  while (TEAM_CLUBS[away].stars > t.max) away = r.int(0, CLUB_N - 1);
  let home = r.int(0, CLUB_N - 2);
  if (home >= away) home++;
  const x = { id: DAILY_ID, name: dailyName(date), title: t.title, date, chapter: -1, home, away, light: TIMES[r.int(0, TIMES.length - 1)], ball: [0, 3] };
  x.level = r.int(t.levels[0], t.levels[1]);
  if (TEAM_CLUBS[away].stars >= 4 && x.level > 0) x.level--;
  const loan = LOAN[r.int(0, LOAN.length - 1)];
  x.brief = [loan[0] + TEAM_CLUBS[home].name + loan[1], t.lines[r.int(0, t.lines.length - 1)]];
  t.build(r, x, r.int(0, 1) ? 1 : -1);
  return make(x);
}

// ---- the key hints (the brief's how-to line) ----------------------------------------------------
// [keyboard, pad, touch]; the keyboard's from player 1's keys now (buildHints).
const HINT = {
  shoot: ['', 'B - SHOOT (HOLD TO CHARGE)', 'SHOOT (HOLD TO CHARGE)'],
  dribble: ['', 'RT - SPRINT   B - SHOOT', 'SPRINT, THEN SHOOT'],
  onetwo: ['', 'TAP RB - ONE-TWO: IT PASSES, YOU RUN ON', 'TAP SKILL - ONE-TWO: IT PASSES, YOU RUN ON'],
  tackle: ['', 'X NEAR HIM - SLIDE TACKLE', 'SPRINT NEAR HIM - SLIDE TACKLE'],
  chip: ['', 'HOLD X, THEN LET GO - CHIP', 'HOLD SKILL AND SHOOT, LET GO OF SHOOT'],
  curl: ['', 'HOLD B PAST A THIRD OF THE BAR - IT CURLS', 'HOLD SHOOT PAST A THIRD - IT CURLS'],
  through: ['', 'AIM AT HIM - PRESS Y: THROUGH-BALL', 'HOLD SKILL - TAP PASS: THROUGH-BALL'],
  pass: ['', 'A - PASS   B - SHOOT', 'PASS, THEN SHOOT'],
  power: ['', 'HOLD B LONGER FOR MORE POWER', 'HOLD SHOOT LONGER FOR MORE POWER'],
  defend: ['', 'LB - SWITCH PLAYER   X - TACKLE', 'PASS - SWITCH   SPRINT - TACKLE'],
  pen: ['', 'STICK - AIM   HOLD B, LET GO - SHOOT', 'STICK - AIM   HOLD SHOOT, LET GO'],
};
export function buildHints() {
  const pass = keyLabel(0, 'pass'), shoot = keyLabel(0, 'shoot');
  const sprint = keyLabel(0, 'sprint'), skill = keyLabel(0, 'skill');
  const up = keyLabel(0, 'up'), down = keyLabel(0, 'down');
  HINT.shoot[0] = shoot + ' - SHOOT (HOLD TO CHARGE)';
  HINT.dribble[0] = sprint + ' - SPRINT   ' + shoot + ' - SHOOT';
  HINT.onetwo[0] = 'TAP ' + skill + ' - ONE-TWO: IT PASSES, YOU RUN ON';
  HINT.tackle[0] = sprint + ' NEAR HIM - SLIDE TACKLE';
  HINT.chip[0] = 'HOLD ' + skill + ' AND ' + shoot + ', LET GO OF ' + shoot + ' - CHIP';
  HINT.curl[0] = 'HOLD ' + shoot + ' PAST A THIRD OF THE BAR - IT CURLS';
  HINT.through[0] = 'HOLD ' + skill + ' - TAP ' + pass + ': THROUGH-BALL';
  HINT.pass[0] = pass + ' - PASS   ' + shoot + ' - SHOOT';
  HINT.power[0] = 'HOLD ' + shoot + ' LONGER FOR MORE POWER';
  HINT.defend[0] = pass + ' - SWITCH PLAYER   ' + sprint + ' - TACKLE';
  HINT.pen[0] = up + '/' + down + ' - AIM   HOLD ' + shoot + ', LET GO - SHOOT';
}
buildHints();
export function hintFor(scene, pad) { return HINT[scene.hint][pad === 2 ? 2 : pad ? 1 : 0]; }

// ---- the match --------------------------------------------------------------------------------------
// The club match (Teams.matchSpec with the default clubs: the story is the same for everyone), the
// hero named in player 3's slot.
// The hero is the same player in every chapter (HERO: his skills, the engine's player
// multipliers: spd / pow up is better, aim / pas down is better); a scene's `mods` change others
// ([team, slot, key, x]: that multiplier times x - the park defender's socks round his ankles).
export const HERO = { spd: 1.04, aim: 0.75, pow: 1.05, pas: 0.9 };
export function momentSpec(scene, seed) {
  const spec = matchSpec(defaultEdits(), scene.home, scene.away, [true, false], scene.level, seed);
  if (!spec) return null;
  spec.names[3] = HERO_NAME;
  const h = spec.players[0][3];
  h.spd = HERO.spd; h.aim = HERO.aim; h.pow = HERO.pow; h.pas = HERO.pas;
  for (const md of scene.mods) spec.players[md[0]][md[1]][md[2]] *= md[3];
  return spec;
}

// createMatch options: the club match's (matchOpts: the human on team 0, mateDefend; no
// auto-switch), feel on, the opt-in drill (rush: keepers come out), fouls for the penalty (its
// set piece lives in m.pk, which the engine builds only with fouls or pens). No fatigue, tactics,
// subs or celebrations. The caller adds the weather.
export function momentOpts(scene, spec, slot) {
  const o = matchOpts(spec, slot, null, false);
  o.feel = true;
  o.drill = { kind: 'moment', hold: [false, false], kicks: 0, rush: scene.rush };
  if (scene.pen) o.fouls = true;
  return o;
}

// ---- the session ------------------------------------------------------------------------------------
// The end record (fractional fields born fractional, see src/sim/match.js D).
export function newEnd() {
  const e = {
    goal: false, against: false, t: 0.5, passes: 0, passOk: 0, oneTwo: false, fromOneTwo: false,
    chip: false, charged: false, far: false, through: false, assist: false, firstTime: false,
    dist: 0.5, shots: 0, survived: false, onTarget: 0, won: false, wonMe: false, mateAssist: false,
    corner: false, power: 0.5,
  };
  clearEnd(e);
  return e;
}

function clearEnd(e) {
  e.goal = false; e.against = false; e.t = 0; e.passes = 0; e.passOk = 0; e.oneTwo = false; e.fromOneTwo = false;
  e.chip = false; e.charged = false; e.far = false; e.through = false; e.assist = false; e.firstTime = false;
  e.dist = 0; e.shots = 0; e.survived = false; e.onTarget = 0; e.won = false; e.wonMe = false; e.mateAssist = false;
  e.corner = false; e.power = 0;
}

export function createMoment() {
  const s = {
    scene: null, t: 0.5, left: 0.5, freeze: 0.5, pt: 0.5, over: false, why: 0, stars: 0,
    met: new Uint8Array(STAR_MAX), e: newEnd(),
    theirs: 0.5,            // seconds the other side has had the ball, running
    had: false,             // our side has had the ball
    passSeq: 0, okN: 0, shotN: 0, saveN: 0,
    thrPass: false,         // the pass in flight is the hero's through-ball
    ggFrom: null, ogt: false,   // the one-two's passer once it came back, and he has kept it since
    owner: null, gotAt: 0.5,    // the ball's owner last tick, and when he got it
    sel: null,              // the player the human controlled last tick (who won the ball)
    shotSpin: false, shotDist: 0.5, shotHeld: 0.5, shotCharge: 0.5,
    lastCharge: 0.5,        // the human's player's charge at the end of the last tick (a shot's power)
    struck: false,          // the penalty: the kick is (or was) in flight
    loose: 0.5,             // seconds since our last shot with the ball still nobody's (-1: none pending)
  };
  s.t = 0; s.left = 0; s.freeze = 0; s.pt = 0; s.theirs = 0; s.gotAt = 0;
  s.shotDist = 0; s.shotHeld = 0; s.shotCharge = 0; s.lastCharge = 0; s.loose = -1;
  return s;
}

function teamOk(m) {
  let n = 0;
  for (let i = 0; i < 5; i++) n += m.pstat[i * PSTAT_N + PSTAT.PASS_OK];
  return n;
}

export function beginMoment(s, m, scene) {
  buildHints();
  s.scene = scene; s.t = 0; s.left = scene.secs; s.freeze = FREEZE; s.pt = 0; s.over = false; s.why = END.NONE;
  s.stars = 0; s.met.fill(0); clearEnd(s.e);
  s.theirs = 0; s.had = false; s.thrPass = false; s.ggFrom = null; s.ogt = false; s.owner = null; s.gotAt = 0; s.sel = null;
  s.shotSpin = false; s.shotDist = 0; s.shotHeld = 0; s.shotCharge = 0; s.lastCharge = 0; s.struck = false; s.loose = -1;
  m.score[0] = scene.score[0]; m.score[1] = scene.score[1];
  const t0 = m.teams[0];
  t0.selected = 3;
  if (scene.pen) {
    // the penalty: every player on (on the arc), the set piece of a foul on the hero in their D
    const r = m.restart;
    r.team = 0; r.kind = 2; r.x = X1 - 30; r.y = CY;
    startPenalty(m);
  } else {
    allOff(m);
    for (const p of scene.players) {
      const q = m.teams[p[0]].players[p[1]];
      place(q, p[2][0], p[2][1], p[3], p[4]);
      if (p[5]) { q.state = PS.STUN; q.stateT = 0; q.stateDur = p[5]; }     // (the engine's own stun)
    }
    const b = scene.ball;
    giveTo(m, m.teams[b[0]].players[b[1]]);
    t0.selected = 3;
    drillLive(m);
    if (b[0] === 0) s.had = true;
    s.owner = m.ball.owner;
  }
  s.passSeq = m.passSeq; s.okN = teamOk(m); s.shotN = m.shots[0]; s.saveN = m.saves[0];
}

export function frozen(s) { return s.freeze > 0; }

// ---- the end ------------------------------------------------------------------------------------------
function finish(s, m, why) {
  s.over = true; s.why = why; s.pt = 0;
  const e = s.e;
  e.t = s.t;
  e.onTarget = m.saves[0] - s.saveN + (e.against ? 1 : 0);
  if (s.scene.kind === 'defend') e.survived = !e.against;
  // play stops: a drill's GOAL or DEAD ball waits for us, and we never restart it
  if (m.state !== ST.GOAL) { m.state = ST.DEAD; m.stateT = 0; }
  // (whoever has the ball lets go of it where it is: a keeper's catch is dropped at his feet, not
  // sent on into his net with the shot's pace)
  const b = m.ball;
  if (b.owner !== null) { b.owner.holding = false; b.owner = null; b.vx = 0; b.vy = 0; b.vz = 0; }
  s.stars = judge(s.scene, e);
  const r = s.scene.rules;
  for (let k = 0; k < STAR_MAX; k++) s.met[k] = ruleMet(r[k], e) ? 1 : 0;
}

// Our goal: what kind of goal it was (the goal log's newest entry and the last shot of ours).
function ourGoal(s, m) {
  const e = s.e, g = m.glog, k = g.n - 1, sc = s.scene;
  e.goal = true;
  const scorer = k >= 0 ? g.scorer[k] : -1, assist = k >= 0 ? g.assist[k] : -1, og = k >= 0 && g.og[k] === 1;
  e.chip = k >= 0 && g.chip[k] === 1;
  e.charged = !og && s.shotSpin;
  e.dist = og ? 0 : s.shotDist;
  e.firstTime = !og && s.shotHeld <= FIRST_TIME + 1e-6;
  e.assist = !og && scorer >= 0 && scorer < 5 && scorer !== 3 && assist === 3;
  e.mateAssist = !og && scorer === 3 && assist >= 0 && assist < 5 && assist !== 3;
  e.fromOneTwo = !og && s.ogt && s.ggFrom !== null && scorer === s.ggFrom.gi;
  const dy = m.ball.y - CY;
  e.far = sc.side !== 0 && dy * sc.side <= -3;
  e.corner = dy >= CORNER || dy <= -CORNER;
  e.power = sc.pen && m.pk !== null ? m.pk.charge : s.shotCharge;
}

// A shot on target is still on its way to the goal of the side `to` attacks (the ball nobody's,
// moving at that goal: a parry, a post or a block sends it elsewhere or slows it, and it is over).
function flying(m, to) {
  const b = m.ball, by = m.shotBy;
  return b.owner === null && by !== null && by.team === to && (to.idx === 0 ? b.vx > SHOT_V : b.vx < -SHOT_V);
}

export function tickMoment(s, m) {
  if (s.over) { s.pt += DT; return; }
  if (s.freeze > 0) {
    s.freeze -= DT;
    if (s.freeze < 1e-9) s.freeze = 0;
    return;
  }
  const sc = s.scene, e = s.e, t0 = m.teams[0], t1 = m.teams[1], b = m.ball, o = b.owner;
  s.t += DT;
  s.left = sc.secs - s.t;
  if (s.left < 0) s.left = 0;

  // passes: one played by us (the hero's through-ball marked), one received by a mate
  if (m.passSeq !== s.passSeq) {
    s.passSeq = m.passSeq;
    const pf = m.passFrom;
    if (pf !== null && pf.team === t0) {
      e.passes++;
      s.thrPass = pf === t0.players[3] && pf.cmd.through === true;
    } else s.thrPass = false;
  }
  const ok = teamOk(m);
  if (ok !== s.okN) {
    if (s.thrPass) e.through = true;
    s.thrPass = false;
    e.passOk += ok - s.okN; s.okN = ok;
  }
  // the ball's owner: when he got it (first-time finishes), whether we have had it
  if (o !== s.owner) {
    s.owner = o;
    s.gotAt = s.t;
    if (o !== null && o.team === t0) {
      if (!s.had || sc.kind === 'defend') { e.won = true; e.wonMe = o === s.sel && !o.keeper; }
      s.had = true;
    }
    if (o !== null && o !== s.ggFrom) s.ogt = false;
  }
  // the one-two: back to its passer
  const gg = t0.giveGo;
  if (gg.on && gg.back) s.ggFrom = gg.from;
  if (s.ggFrom !== null && o === s.ggFrom && !e.oneTwo) { e.oneTwo = true; s.ogt = true; }
  // a shot of ours: what kind (read on the tick it was struck)
  if (m.shots[0] !== s.shotN) {
    s.shotN = m.shots[0];
    e.shots++;
    s.shotSpin = b.spin !== 0;
    const dx = X1 - b.x, dy = CY - b.y;
    s.shotDist = Math.sqrt(dx * dx + dy * dy);
    s.shotHeld = s.t - s.gotAt;
    s.shotCharge = s.lastCharge;
    s.loose = 0;
  }
  if (s.loose >= 0) { if (o === null) s.loose += DT; else s.loose = -1; }
  s.lastCharge = t0.players[t0.selected].charge;
  s.sel = t0.players[t0.selected];
  // the penalty's kick
  if (sc.pen && m.pk.flight) s.struck = true;

  // ---- the end?
  if (m.state === ST.GOAL) {
    if (m.lastGoalTeam === 0) { ourGoal(s, m); finish(s, m, END.GOAL); }
    else { e.against = true; finish(s, m, END.CONCEDED); }
    return;
  }
  // (the clock's end waits for a shot in the air, SHOT_WAIT s at most)
  const late = s.t - sc.secs;
  if (sc.kind === 'defend') {
    if (e.won) finish(s, m, END.WON);
    else if (m.state === ST.DEAD || (late >= -1e-6 && !(late < SHOT_WAIT && flying(m, t1)))) finish(s, m, END.SAFE);
    return;
  }
  if (sc.pen) {
    if (s.struck && !m.pk.flight && m.state !== ST.PENALTY) finish(s, m, END.MISSED);
    else if (!s.struck && s.left <= 1e-6) finish(s, m, END.TIME);
    return;
  }
  if (m.state === ST.DEAD) { finish(s, m, END.OUT); return; }
  if (o !== null && o === t1.players[0] && o.holding) { finish(s, m, END.SAVED); return; }
  if (o !== null && o.team === t1 && (sc.lose === 1 || sc.lose === 2 && s.had)) {
    s.theirs += DT;
    if (s.theirs >= LOSE_TIME - 1e-9) { finish(s, m, END.LOST); return; }
  } else if (o !== null) s.theirs = 0;
  const fly = flying(m, t0);
  if (s.loose >= LOOSE_TIME - 1e-9 && !(fly && s.loose < LOOSE_TIME + SHOT_WAIT)) { finish(s, m, END.MISSED); return; }
  if (late >= -1e-6 && !(fly && late < SHOT_WAIT)) finish(s, m, END.TIME);
}

// ---- stars -----------------------------------------------------------------------------------------------
export function ruleMet(r, e) {
  switch (r.k) {
    case 'goal': return e.goal;
    case 'within': return e.goal && e.t <= r.n + 1e-6;
    case 'noPass': return e.passes === 0;
    case 'oneTwo': return e.oneTwo;
    case 'goalOneTwo': return e.goal && e.fromOneTwo;
    case 'chip': return e.goal && e.chip;
    case 'charged': return e.goal && e.charged;
    case 'far': return e.goal && e.far;
    case 'through': return e.through;
    case 'assist': return e.goal && e.assist;
    case 'firstTime': return e.goal && e.firstTime;
    case 'passed': return e.goal && e.passOk > 0;
    case 'dist': return e.goal && e.dist >= r.n;
    case 'firstShot': return e.goal && e.shots === 1;
    case 'survive': return !e.against && e.survived;
    case 'noOnTarget': return !e.against && e.onTarget === 0;
    case 'won': return e.wonMe;
    case 'mateOrChip': return e.goal && (e.mateAssist || e.chip);
    case 'corner': return e.goal && e.corner;
    case 'power': return e.goal && e.power >= r.n - 1e-6;
    default: return false;
  }
}

export function judge(scene, e) {
  let n = 0;
  while (n < STAR_MAX && ruleMet(scene.rules[n], e)) n++;
  return n;
}
