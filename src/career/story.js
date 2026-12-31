// Career story: the engine of the phone, the milestone scenes and the front pages
// (docs/specs/career-story.md), of the rival and of the awards (docs/specs/career-rival-awards.md).
// Pure and deterministic, like flow.js: plain JSON in state.story
// (ints only), no DOM, no Date, no Math.random, and NEVER a draw from the career stream
// (state.rng): what arrives is picked by a hash of (state.seed, season, round), so a career's
// results are the same with or without the story.
//
// (A reply that costs or earns money, or a manager's fitness, is the user's own act, like a
// transfer.)
//
// API. Hooks (flow.js calls them; each fills state.story and never throws):
//   blank() -> the story object of a new career
//   ensure(state)                 adds state.story when a save from before it has none, and fills up
//                                 a v1 story (v34.1) to v2; anything else is left as it is
//   onStart(state)                newCareer, after the world is made
//   onRound(state, report, x)     the end of playRound, before the last round's endSeason.
//                                 x = { posWas, hurt }: the league position before the round, and
//                                 a player of the user's club injured in it (-1 none)
//   onReview(state)               the season has ended (state.review is set)
//   onSeason(state, moved, from)  a new season has started (moved: at a new club; from: the old one)
//   onEnd(state)                  the career is over (after the last review): THE FAREWELL
// Reads (the screens call them; they never change the state):
//   unread(state) -> how many messages have something new to read
//   inbox(state) -> MessageView[], the newest first
//   book(state) -> PageView[], the newest first (the scrapbook)
//   nextBeat(state) -> Beat | null   the next scene, front page or awards night waiting to be shown
//   preMatch(state) -> Beat | null   the scene to play before the coming match, if any (THE BUS
//                                    before the career's first played match, THE TUNNEL before a
//                                    cup final the user plays, else THE RIVAL before the first
//                                    match against his club since the rivalry began)
//   shelf(state) -> ShelfRow[], the newest first: everything won
//   night(state) -> NightView | null   the awards of the season just ended; null outside its review
//   world(state) -> World            the names a catalogue's text is built from
//   clubMoney(state) -> [in, out]    the club's money the phone moved this season (the review
//                                    shows it apart from the gate money and the renewals)
// Actions (flow.js style: { ok: true, why: '', ... } or { ok: false, why }; refused = untouched):
//   read(state, i)                the message at inbox index i (as inbox() lists them) is read
//   canReply(state, i, pick) -> { ok, why }     why: 'NOT ENOUGH MONEY', 'ALREADY ANSWERED', ...
//   reply(state, i, pick) -> { ok, why, fx }    fx: the effects applied, [[FX.kind, amount], ...]
//   shiftBeat(state)              the beat nextBeat returned has been shown: drop it
//   markPre(state)                the scene preMatch returned has been shown (or skipped)
//   canSpeak(state, pick) -> { ok, why }        the speech on the awards night (pick 0..2): once, and
//                                 only while the night's beat is still waiting (shiftBeat ends it)
//   speak(state, pick) -> { ok, why, fx, say }  fx: the effects applied (XP outside XP_CAP)
//
// MessageView = {
//   i,                  its index for read / canReply / reply
//   id, from,           the catalogue id and SENDER
//   name,               the name to show ('MUM', 'J. ROWE')
//   look,               a LOOKS index 0..7 for the sender's face
//   season, round, label,   when it arrived ('L7')
//   bubbles: string[],  1..3 (each <= TEXT.BUBBLE)
//   replies: [{ t, fx, ok, why, bet }] (two) or [] for a message that needs no answer; bet: null,
//                       or what it bets: { k (BET), n, need, win: { fx }, lose: { fx } }
//   pick,               -1 not answered, 0 | 1 the reply chosen
//   say,                the sender's answer to the chosen reply ('' until answered)
//   open,               true while it can still be answered
//   lapsed,             true when the next round came before an answer
//   bet,                null, or the chosen reply's bet: { k (BET), n, need,
//                       state: 'on' | 'won' | 'lost', left (matches left), have (so far),
//                       text (the win / lose line once settled, else ''), fx (applied once settled) }
//   unread,             true when it holds something not yet read
// }
// PageView = { k, photo, season, round, label, head, deck, body: string[], a: number[] }
// Beat = { kind: 'scene', id (SCENE), a: number[] } | { kind: 'page', page: PageView }
//      | { kind: 'night', night: NightView }
// World = { pro (dispName or ''), first, sur, club(c) -> name, code(c) -> 3 letters,
//           pl(pid) -> 'J. ROWE' ('' for a bad id), plFirst(pid), mode,
//           rival ('J. ROWE'), rivalFirst, rivalSur ('' without one), rivalLook (0..7),
//           rivalClubNow (-1 none), boss(c) -> 'L. HARGREAVE', bossSur(c) }
// ShelfRow = { k (AWARD), a, season, round, label, text }
// NightView = { season, cats: [{ k, title, noms: [{ pid, club, name, line, look, me, ours }], win, me,
//   ours }], speech: null | { k, options: [{ t, fx, ok, why }], pick, say, fx } }   (the spec has each
//   field). A category without a nominee is left out. A nominee's club is the one he had on the last
//   match day (without one then: the club of his last goal of the season, else -1). A manager's own
//   nominee ('YOU') has the look of BOSS: a drawing takes the user's own face from sceneCtx.
// Scene args (Beat.a, 4 ints, -1 unused; by then the state has moved on to the next fixture):
//   SIGNING, OFFICE [the club joined]                BUS, TUNNEL [the opponent of the coming match]
//   GOAL [opponent, his club's goals, theirs]        HAT [opponent, his goals, his club's, theirs]
//   TROPHY [0 the cup | 1 the league, the beaten finalist (the league: -1)]      FAREWELL []
//   RIVAL [the opponent, the rival's player id (a manager's: -1)]
//
// state.story (ints only; every list bounded; save.js checks each field) = {
//   v: 2,
//   msgs: [{ id, s, r, a: [4], pick, st, n, bet }]   the inbox, the newest last (INBOX_MAX)
//       s, r: the season and round it came; pick -1 | 0 | 1; n: 1 something new to read
//       st: 0 can be answered, 1 answered, 2 lapsed, 3 needs no answer
//       bet: [] or [0 on | 1 won | 2 lost, matches left, count so far, kind, amount, kind, amount]
//            (the effects really applied when it settled; 0, 0 = none)
//   sent, year: message ids sent this career (the once-a-career ones) / this season (the others)
//   pages, pyear: the same for the front pages' kinds
//   due: [[id, rounds, a0..a3, held]]     messages on their way (DUE_MAX): held 0, a follow-up
//       booked by a reply (rounds to go); held 1, a milestone's second message (rounds it may
//       still wait before it is dropped)
//   seen: [SCENE_N]     per scene 0 | 1; SIGNING, OFFICE a bit per club; TROPHY 1 cup + 2 league
//   beats: [[1 scene | 2 page | 3 night, id, a0..a3, season, round]]     waiting to be shown
//       (QUEUE_MAX); a night's id is its season
//   book: [[page kind, a0..a3, season, round]]                 the scrapbook, newest last (BOOK_MAX)
//   last: the clock of the last message (rounds played in the career; -1 none yet)
//   plast, pn: the clock of the last front page (-1 none yet), the front pages of this season
//   xp: the phone's XP this season (0..XP_CAP)
//   money: [in, out]     the club's money the phone moved this season (a manager's; it is counted
//       in the ledger's gate and fees, so that the ledger still adds up to the budget)
//   run: [won, lost, unbeaten, winless, the pro's dry, his hot run]     matches in a row
//   played: 1 once the user has played a match himself (THE BUS comes before the first)
//   -- since v2 --
//   rival: who he is: a pro's: his player id; a manager's: the club he managed when the career
//       began (BOSS); -1 nobody fits
//   ron: 0 the rivalry has not begun, 1 it is on, 2 over for good (he left the world)
//   rclub, rmate: his club (-1 none) and 0 | 1 the pro's team-mate, as last noticed
//   derby: [matches against his club, the user's wins]     since the rivalry began
//   month: a pro: [matches, goals, the sum of his ratings]; a manager: [league matches, points, 0]
//   monthly, wins: monthly awards of the career; a manager's wins (an older save: since this season)
//   shelf: [[AWARD, season, round, a]]     everything won, the newest last (SHELF_MAX)
//   speech: [season, pick, kind, amount, kind, amount]     the last speech given and what it brought
//       (season 0, pick -1: none yet)
//   nclub: [[player id, club]]     the night's nominees and their clubs on the last match day (the
//       summer retires and releases players before the night is seen); [] during a season
// }
//
// The rival. A pro's: another club's player in his position, nearest in age, then the better one; a
// manager's: the club nearest in stars, then in base; ties by a hash of the seed. Picked at the
// career's start (an older save: when it is loaded) and fixed, but picked again by the same rule if,
// when the rivalry begins, he has no club or is already a team-mate. A manager who takes the rival's
// own club swaps with him: the rival goes to the club the user left (world.boss follows the swap).
//
// The last round and the season's end come together: a review message comes only when the round
// brought none, or when it is big. The summer counts as a long enough gap between messages.
// Messages lapse, and bets settle, only when a round is played: the last round's messages and the
// review's can be answered until the new season's first round.

import { CLUBS, LOOKS, ROUND_KIND, ROUND_LABELS, ROUNDS, SEASONS } from './data.js';
import { overall, slotOverall, XP_PER_POINT } from './model.js';
import { matchSeed, roundFixtures, standings, tieWinner } from './schedule.js';
import {
  FACTS0, SENDER, SENDER_NAME, FX, XP_CAP, BET, SCENE, SCENE_N, BOSS, MONTH_END, AWARD, NIGHT_CATS, SHELF_MAX,
  INBOX_MAX, BOOK_MAX, QUEUE_MAX, ARGS, ARG_MAX,
} from './story_defs.js';
import { MSGS as PRO_A } from './msgs_pro_a.js';
import { MSGS as PRO_B } from './msgs_pro_b.js';
import { MSGS as MGR } from './msgs_mgr.js';
import { MSGS as RIVAL_PRO } from './msgs_rival.js';
import { MSGS as RIVAL_MGR } from './msgs_rival_mgr.js';
import { MSGS as AWARDS_PRO } from './msgs_awards.js';
import { MSGS as AWARDS_MGR } from './msgs_awards_mgr.js';
import { SPEECH, CAT_TITLE, awardLine } from './awards.js';
import { PAGES } from './pages.js';

const MONEY_MAX = 9999999;            // as flow.js (which imports this file)
export const DUE_MAX = 8;             // messages on their way at once
export const RUN_MAX = 999;
export const HELD_ROUNDS = 3;         // a milestone's second message comes within this, or never
export const PAGE_BIG = 8;            // a front page of this weight always goes in; the others
export const PAGE_YEAR = 4;           // only while the season has had fewer than this,
export const PAGE_GAP = 3;            // and this many rounds after the last one
const NO_REPLY_YET = 0, ANSWERED = 1, LAPSED = 2, NO_ANSWER = 3;      // msgs[].st
const ON = 0, WON = 1, LOST = 2;                                      // msgs[].bet[0]
const TIRED = 70;                     // as flow.js
const LEAGUE_ROUNDS = ROUND_KIND.filter(k => k === 'L').length;
// the sender's face (LOOKS), by SENDER; MATE has his own
const FACE = [4, 2, 0, 0, 1, 7, 5, 3, 6, 7];
const SALT = { gap: 11, big: 12, pick: 13, page: 14, next: 15, rival: 16, night: 17 };
const SCENE_ROW = 1, PAGE_ROW = 2, NIGHT_ROW = 3;                     // beats[][0]
const GOODBYES = 3;                    // big messages on the career's last review
const RIVAL_ABS = 2;                  // the rivalry begins on the career's third round
const GOAL_MARKS = [10, 25, 50, 75, 100], APP_MARKS = [25, 50, 100], WIN_MARKS = [10, 25, 50];
const YOUNG_AGE = 21, NIGHT_APPS = 8, NOMS = 3;                       // (NIGHT_APPS: as flow.js awards)
export const NO_ARGS = Object.freeze(new Array(ARGS).fill(-1));

// ---- the catalogues (indexed at the first use: nothing runs at import time) -------------------
let cat = null, given = null, off = false, loud = false;
function catalogue() {
  if (cat) return cat;
  const list = x => (Array.isArray(x) ? x.filter(e => e && typeof e === 'object') : []);
  const msgs = given ? list(given.msgs) : [PRO_A, PRO_B, MGR, RIVAL_PRO, RIVAL_MGR, AWARDS_PRO, AWARDS_MGR].reduce((all, x) => all.concat(list(x)), []);
  const pages = given ? list(given.pages) : list(PAGES);
  cat = { msgs, pages, byId: new Map(msgs.map(e => [e.id, e])), byKind: new Map(pages.map(e => [e.k, e])) };
  return cat;
}
// Tests only: other catalogues ({ msgs, pages }); the hooks switched off altogether, or letting
// an error out.
export function setCatalogue(c) { given = c || {}; cat = null; }
export function resetCatalogue() { given = null; cat = null; }
export function setStoryOff(v) { off = !!v; }
export function setStoryLoud(v) { loud = !!v; }

// ---- small helpers ----------------------------------------------------------------------------
const ok = extra => Object.assign({ ok: true, why: '' }, extra || {});
const no = why => ({ ok: false, why });
const clampi = (v, a, b) => (v < a ? a : v > b ? b : v);
// A pick that never touches the career stream.
const hash = (state, clock, salt) => matchSeed(state.seed ^ 0x57a9e, state.season, clock, salt) >>> 0;
const push = (list, x, max) => { list.push(x); while (list.length > max) list.shift(); };
// Rounds played in the career when an event comes: 0 at its start.
const clockOf = f => (f.season - 1) * ROUNDS + (f.on === 'round' || f.on === 'review' ? f.round + 1 : 0);

const V1_KEYS = ['v', 'msgs', 'sent', 'year', 'pages', 'pyear', 'due', 'seen', 'beats', 'book', 'last', 'plast', 'pn', 'xp', 'money', 'run', 'played'];
const V1_SCENES = 9;                  // SCENE_N when v1 was live
const blankV2 = () => ({
  rival: -1, ron: 0, rclub: -1, rmate: 0, derby: [0, 0], month: [0, 0, 0], monthly: 0, wins: 0,
  shelf: [], speech: [0, -1, 0, 0, 0, 0], nclub: [],
});
export function blank() {
  return Object.assign({
    v: 2, msgs: [], sent: [], year: [], pages: [], pyear: [], due: [], seen: new Array(SCENE_N).fill(0),
    beats: [], book: [], last: -1, plast: -1, pn: 0, xp: 0, money: [0, 0], run: [0, 0, 0, 0, 0, 0], played: 0,
  }, blankV2());
}
// A career already under way when the story arrives: its runs of form from this season's results,
// and no THE BUS (his first match is long played). One with a v1 story: what v2 added, the rest kept.
export function ensure(state) {
  if (!state) return;
  const uc = state.userClub, old = state.story;
  if (old !== undefined) {
    const v1 = old && typeof old === 'object' && old.v === 1 && Object.keys(old).length === V1_KEYS.length && V1_KEYS.every(k => k in old);
    if (!v1 || !Array.isArray(old.seen) || old.seen.length !== V1_SCENES) return;     // (save.js judges it)
  }
  const st = old || blank();
  if (old) {
    Object.assign(st, blankV2(), { v: 2 });
    while (st.seen.length < SCENE_N) st.seen.push(0);
  } else if (state.season > 1 || state.round > 0) st.played = 1;
  for (const res of state.results) {
    for (const r of res) {
      if (r.h !== uc && r.a !== uc) continue;
      if (!old) addForm(st.run, resultOf(r, uc), proGoals(state, r.goals));
      if (state.mode === 'manager' && resultOf(r, uc) === 1) st.wins++;
    }
  }
  pickRival(state, st);
  state.story = st;
}

// ---- the rival --------------------------------------------------------------------------------
// Who he is, by fixed rules (the header has them); -1 when nobody fits.
function pickRival(state, st) {
  const uc = state.userClub, P = state.players, tie = id => matchSeed(state.seed ^ 0x57a9e, 0, id, SALT.rival) >>> 0;
  let best = -1, key = null;
  const offer = (id, k) => {
    const i = key ? k.findIndex((v, j) => v !== key[j]) : 0;
    if (i >= 0 && (!key || k[i] < key[i])) { best = id; key = k; }
  };
  if (state.mode === 'player') {
    const me = P[state.proId];
    for (const p of P) if (p.id !== me.id && p.club >= 0 && p.club !== uc && p.pos === me.pos) offer(p.id, [Math.abs(p.age - me.age), -overall(p), tie(p.id), p.id]);
  } else {
    for (const c of CLUBS) if (c.id !== uc) offer(c.id, [Math.abs(c.stars - CLUBS[uc].stars), Math.abs(c.base - CLUBS[uc].base), tie(c.id), c.id]);
  }
  st.rival = best;
  st.rclub = best < 0 ? -1 : state.mode === 'player' ? P[best].club : best;
}
const rivalMan = state => (state.mode === 'player' && state.story && state.story.rival >= 0 ? state.players[state.story.rival] || null : null);
// His club at this moment (-1 none).
function rivalClubOf(state) {
  const st = state.story;
  if (!st || st.rival < 0) return -1;
  if (state.mode !== 'player') return st.rclub;
  const p = rivalMan(state);
  return p && p.club >= 0 ? p.club : -1;
}
// What an event finds changed about him: { intro, joined, moved }.
function rivalStep(state, on, round) {
  const st = state.story, uc = state.userClub, news = { intro: false, joined: false, moved: false };
  if (st.ron === 0 && on === 'round' && (state.season - 1) * ROUNDS + round >= RIVAL_ABS) {
    const c = rivalClubOf(state);
    if (c < 0 || c === uc) pickRival(state, st);
    if (st.rival < 0) return news;
    st.ron = 1; st.rclub = rivalClubOf(state); st.rmate = 0;
    news.intro = true;
  } else if (st.ron === 1 && state.mode === 'player') {
    const p = rivalMan(state);
    if (!p || p.club === -2) { st.ron = 2; st.rmate = 0; st.rclub = -1; return news; }
    const c = rivalClubOf(state), mate = c === uc;
    news.joined = mate && !st.rmate;
    news.moved = !mate && c >= 0 && c !== st.rclub;
    st.rmate = mate ? 1 : 0; st.rclub = c;
  }
  return news;
}

// ---- the month and the milestones ---------------------------------------------------------------
const reached = (marks, was, now) => marks.find(m => was < m && m <= now) || 0;
const average = (sum, apps) => (apps > 0 ? Math.round(sum / apps) : 0);
const myRating = (x, pid) => {
  const i = x.pids.indexOf(pid), b = i < 0 ? x.subs.find(q => q.pid === pid) : null;
  return i >= 0 ? x.ratings[i] : b ? b.rat : 0;
};
// The monthly award goes to the user (asked on the round that closes a month).
function monthWon(state) {
  const [n, m, rat] = state.story.month;
  if (n < 3) return false;
  return state.mode === 'player' ? average(rat, n) >= 75 && (state.players[state.proId].pos !== 2 || m >= 2) : m * 10 >= n * 23;
}
const onShelf = (st, k, season, round, a) => push(st.shelf, [k, season, round, a], SHELF_MAX);

// ---- the awards night -----------------------------------------------------------------------------
// The nominees of a category from the season's numbers, the winner first: the order of flow.js
// awards(), whose two winners these are. `aged`: the summer has made everybody a year older.
function ranked(state, k, aged) {
  const P = state.players;
  if (k === AWARD.MOTS) {
    const seeded = CLUBS.map(c => c.id).sort((a, b) => CLUBS[b].stars - CLUBS[a].stars || CLUBS[b].base - CLUBS[a].base || a - b);
    const final = standings(state.table), up = c => seeded.indexOf(c) - final.indexOf(c);
    return final.slice().sort((a, b) => up(b) - up(a) || final.indexOf(a) - final.indexOf(b)).slice(0, NOMS);
  }
  let list;
  if (k === AWARD.BOOT) {
    list = P.filter(p => p.s.goals > 0).sort((a, b) => b.s.goals - a.s.goals || b.s.assists - a.s.assists || a.s.apps - b.s.apps || a.id - b.id);
  } else {
    const least = Math.max(1, Math.min(NIGHT_APPS, P.reduce((n, p) => Math.max(n, p.s.apps), 0)));
    list = P.filter(p => p.s.apps >= least && (k !== AWARD.YOUNG || p.age - (aged ? 1 : 0) <= YOUNG_AGE))
      .sort((a, b) => b.s.rat * a.s.apps - a.s.rat * b.s.apps || b.s.apps - a.s.apps || a.id - b.id);
  }
  return list.slice(0, NOMS).map(p => p.id);
}
// On the last match day, before the summer: the nominees' clubs.
function noteClubs(state) {
  const rows = [];
  for (const k of NIGHT_CATS) if (k !== AWARD.MOTS) for (const pid of ranked(state, k, false)) if (!rows.some(r => r[0] === pid)) rows.push([pid, state.players[pid].club]);
  state.story.nclub = rows;
}
function nightClub(state, pid) {
  const row = state.story.nclub.find(r => r[0] === pid), c = row ? row[1] : state.players[pid].club;
  if (c >= 0) return c;
  for (let i = state.results.length - 1; i >= 0; i--) {
    for (const r of state.results[i]) for (const g of r.goals) if (g.pid === pid && !g.og) return g.t === 0 ? r.h : r.a;
  }
  return -1;
}
const nth = n => n + (n === 1 ? 'ST' : n === 2 ? 'ND' : n === 3 ? 'RD' : 'TH');
const tenths = v => `${Math.floor(v / 10)}.${v % 10}`;
// The night of the season just ended: [{ k, ids (as shown), win (an index), club(id), me(id) }].
function nightOf(state) {
  const uc = state.userClub, aged = state.phase === 'review' && state.season < SEASONS, out = [];
  for (const k of NIGHT_CATS) {
    const ids = ranked(state, k, aged), boss = k === AWARD.MOTS;
    if (!ids.length) continue;
    const top = ids.shift(), win = hash(state, k, SALT.night) % (ids.length + 1);
    ids.splice(win, 0, top);
    const club = id => (boss ? id : nightClub(state, id)), me = id => (boss ? state.mode === 'manager' && id === uc : id === state.proId);
    out.push({ k, ids, win, top, me, club, ours: id => club(id) === uc });
  }
  return out;
}
// The award his speech is for: the last he won (0: none).
const speechFor = cats => cats.reduce((k, c) => (c.me(c.top) ? c.k : k), 0);

// ---- the facts --------------------------------------------------------------------------------
const resultOf = (r, club) => (r.hg === r.ag && !r.pens ? 0 : tieWinner(r) === club ? 1 : -1);
const matchOf = x => ({ h: x.home, a: x.away, hg: x.hg, ag: x.ag, pens: x.pens });
const goalsOf = (goals, pid) => goals.filter(g => !g.og && g.pid === pid).length;
const proGoals = (state, goals) => (state.proId < 0 ? -1 : goalsOf(goals, state.proId));
function addForm(run, res, goals) {
  const up = (i, on) => { run[i] = on ? Math.min(RUN_MAX, run[i] + 1) : 0; };
  up(0, res === 1); up(1, res === -1); up(2, res >= 0); up(3, res <= 0);
  if (goals >= 0) { up(4, goals === 0); up(5, goals > 0); }
}

// Every field of FACTS0 for one event (o: { report, x } on 'round', { moved, from } on 'season', and
// news: what rivalStep found).
// The standing facts (the player, the club, the league) are filled on every event, the match's
// only after a match. Reads the state only; the match must already be counted (tally).
export function factsOf(state, on, o) {
  const f = Object.assign({}, FACTS0), P = state.players, uc = state.userClub, st = state.story;
  const rep = on === 'round' ? o.report : null, squad = state.clubs[uc].squad;
  f.on = on; f.mode = state.mode; f.season = state.season;
  f.round = rep ? rep.round : on === 'review' ? ROUNDS - 1 : 0;
  f.abs = (f.season - 1) * ROUNDS + f.round;
  f.kind = ROUND_KIND[f.round];
  f.club = uc; f.stars = CLUBS[uc].stars; f.seasons = SEASONS;
  // the league and the cup (before the first league match the table has no order: position 1)
  f.lp = state.table[uc].p;
  if (f.lp > 0) f.pos = standings(state.table).indexOf(uc) + 1;
  f.posWas = rep && f.lp > 1 ? o.x.posWas : f.pos;
  f.top = f.pos === 1 && f.lp >= 4;
  f.bottom = f.pos === 8 && f.lp >= 4;
  f.leagueDone = on === 'round' && f.kind === 'L' && f.lp === LEAGUE_ROUNDS;
  f.champions = f.leagueDone && f.pos === 1;
  f.inFinal = f.round < ROUNDS - 1 && !!state.cup.f && state.cup.f.indexOf(uc) >= 0;
  [f.winRun, f.lossRun, f.unbeatenRun, f.winlessRun] = st.run;
  // the match: every man of his side who played, with the slot he played in
  const x = rep && rep.fixture, mine = [];
  let top = 0;
  if (x) {
    const h = x.human;
    const men = x.pids.map((pid, gi) => ({ pid, gi, rat: x.ratings[gi], start: true }))
      .concat(x.subs.map(b => ({ pid: b.pid, gi: b.gi, rat: b.rat, start: false })));
    for (const m of men) { top = Math.max(top, m.rat); if ((m.gi < 5 ? 0 : 1) === h) mine.push(m); }
    const five = t => Math.round(x.pids.slice(t * 5, t * 5 + 5).reduce((n, pid, k) => n + slotOverall(P[pid], k), 0) / 5);
    f.match = true; f.played = x.played;
    f.opp = h ? x.home : x.away; f.oppStars = CLUBS[f.opp].stars; f.home = h === 0;
    f.gf = h ? x.ag : x.hg; f.ga = h ? x.hg : x.ag;
    f.res = resultOf(matchOf(x), uc);
    f.pens = x.pens !== null; f.cleanSheet = f.ga === 0;
    f.str = five(h); f.oppStr = five(1 - h);
    f.upset = f.res === 1 && f.oppStr - f.str >= 6;
    f.shock = f.res === -1 && f.str - f.oppStr >= 6;
    f.thrash = f.gf - f.ga >= 4; f.hammered = f.ga - f.gf >= 4;
    const early = f.kind === 'QF' || f.kind === 'SF';
    f.cupThrough = early && f.res === 1; f.cupOut = early && f.res === -1;
    f.cupWon = f.kind === 'F' && f.res === 1; f.cupLost = f.kind === 'F' && f.res === -1;
  }
  // the best rated of a list of men (the first on a tie), and his id (-1 none)
  const best = list => list.reduce((b, m) => (b === null || m.rat > b.rat ? m : b), null);
  const pidOf = m => (m ? m.pid : -1);
  if (state.mode === 'player') {
    const p = P[state.proId], pr = state.pro;
    f.pid = p.id; f.fw = p.pos === 2; f.age = p.age; f.ovr = overall(p); f.team = pr.team === 1;
    f.cGoals = p.c.goals; f.cApps = p.c.apps; f.sGoals = p.s.goals; f.sApps = p.s.apps;
    f.unspent = pr.points; f.cash = pr.earnings; f.wage = pr.wage;
    f.dry = st.run[4]; f.hot = st.run[5];
    f.target = onCourse(state, rep ? rep.round + 1 : 0) ? 1 : 0;
    f.keeper = state.clubs[uc].lineup[0];
    if (rep) f.points = rep.points;
    if (x) {
      const me = mine.find(m => m.pid === p.id);
      f.goals = goalsOf(x.goals, p.id);
      f.assists = x.goals.filter(g => !g.og && g.aid === p.id).length;
      f.rating = me ? me.rat : 0;
      f.motm = f.rating > 0 && f.rating === top;
      f.debut = p.c.apps === 1;
      f.firstGoal = f.goals > 0 && p.c.goals === f.goals;
      f.brace = f.goals === 2; f.hat = f.goals >= 3;
      f.mate = pidOf(best(mine.filter(m => m.pid !== p.id && m.gi % 5 !== 0)));
      f.mateGoals = f.mate >= 0 ? goalsOf(x.goals, f.mate) : 0;
      f.keeper = x.pids[x.human * 5];
    }
  } else {
    f.budget = state.clubs[uc].budget;
    f.objPos = state.objective.target;
    f.onTrack = f.pos <= f.objPos && f.lp >= 4;
    f.injured = squad.filter(pid => P[pid].inj > 0).length;
    f.banned = squad.filter(pid => P[pid].ban > 0).length;
    f.tired = state.clubs[uc].lineup.filter(pid => P[pid].fit < TIRED).length;
    f.window = state.window === 1;
    for (const pid of squad) if (P[pid].s.goals > f.topGunGoals) { f.topGun = pid; f.topGunGoals = P[pid].s.goals; }
    if (rep) f.hurt = o.x.hurt;
    if (x) {
      const s = best(mine);
      f.star = s.pid; f.starRating = s.rat;
      for (const m of mine) { const n = goalsOf(x.goals, m.pid); if (n > f.scorerGoals) { f.scorer = m.pid; f.scorerGoals = n; } }
      f.flop = mine.reduce((b, m) => (m.rat <= b.rat ? m : b)).pid;
      f.kid = pidOf(best(mine.filter(m => m.start && P[m.pid].age <= 19)));
    }
  }
  if (on === 'season') { f.moved = !!o.moved; f.from = o.moved ? o.from : -1; }
  if (on === 'review') {
    const r = state.history[state.history.length - 1];
    f.finalPos = r.pos; f.wonLeague = r.wonLeague === 1; f.wonCup = r.wonCup === 1;
    f.met = r.pro ? r.pro.targetMet === 1 : r.objective.met === 1;
    f.target = r.pro ? r.pro.targetMet : 0;
    f.boot = state.proId >= 0 && !!r.topScorer && r.topScorer.pid === state.proId;
    f.best = state.proId >= 0 && !!r.best && r.best.pid === state.proId;
    f.offers = state.offers.length; f.last = state.season === SEASONS;
    const cats = nightOf(state), won = k => cats.some(c => c.k === k && c.me(c.top));
    f.young = won(AWARD.YOUNG); f.mots = won(AWARD.MOTS);
    f.noms = cats.filter(c => c.ids.some(c.me)).length;
    if (state.mode === 'manager') f.mine = cats.filter(c => c.k !== AWARD.MOTS && c.ours(c.top)).length;
    f.speech = speechFor(cats) > 0;
    if (state.mode === 'player' && st.ron === 1) {
      f.rvBoot = !!r.topScorer && r.topScorer.pid === st.rival;
      f.rvBest = !!r.best && r.best.pid === st.rival;
    }
  }
  // the month and the milestones
  f.monthly = st.monthly;
  if (state.mode === 'manager') f.wins = st.wins;
  if (on === 'round') {
    const m = MONTH_END.indexOf(f.round), [n, sum, rat] = st.month;
    if (m >= 0) {
      f.monthEnd = true; f.month = m;
      if (state.mode === 'player') { f.mApps = n; f.mGoals = sum; f.mRating = average(rat, n); f.potm = monthWon(state); }
      else { f.mPlayed = n; f.mPts = sum; f.bossMonth = monthWon(state); }
    }
    if (x && state.mode === 'player') {
      f.goalMark = reached(GOAL_MARKS, f.cGoals - f.goals, f.cGoals);
      if (f.rating > 0) f.appMark = reached(APP_MARKS, f.cApps - 1, f.cApps);
    } else if (x && f.res === 1) f.winMark = reached(WIN_MARKS, st.wins - 1, st.wins);
  }
  // the fixture ahead, the rival
  if (on !== 'review' && state.phase === 'season' && state.round < ROUNDS) f.nextOpp = foe(state);
  if (st.ron === 1) rivalFacts(state, f, x, o.news || NONE);
  return f;
}
const NONE = Object.freeze({});
// The user's opponent in the coming round (-1 none).
function foe(state) {
  const uc = state.userClub, fx = roundFixtures(state, state.round).find(p => p[0] === uc || p[1] === uc);
  return !fx ? -1 : fx[0] === uc ? fx[1] : fx[0];
}
function rivalFacts(state, f, x, news) {
  const st = state.story, uc = state.userClub, p = rivalMan(state), c = rivalClubOf(state), mate = c === uc;
  f.rivalOn = true; f.rivalIntro = !!news.intro; f.rivalJoined = !!news.joined; f.rivalMoved = !!news.moved;
  f.rivalClub = c; f.rivalMate = mate;
  [f.derbies, f.derbyWins] = st.derby;
  if (c >= 0) {
    f.rivalStars = CLUBS[c].stars;
    // (as pos: before the first league match the table has no order)
    f.rivalPos = mate ? f.pos : f.lp > 0 ? standings(state.table).indexOf(c) + 1 : 1;
    f.rivalGap = state.table[uc].pts - state.table[c].pts;
    f.above = !mate && f.pos < f.rivalPos;
    f.rivalNext = !mate && f.nextOpp === c;
    if (f.on === 'review') f.rivalFinal = f.rivalPos;
  }
  const derby = isDerby(state, x, news);
  if (!p) {
    f.vsRival = derby;
    if (f.on === 'round') {
      const r = derby ? matchOf(x) : (state.results[f.round] || []).find(q => q.h === c || q.a === c);
      f.rvRes = r ? resultOf(r, c) : 0;
    }
    f.beatRival = f.on === 'review' && f.finalPos < f.rivalFinal;
    return;
  }
  const me = state.players[state.proId];
  f.rival = p.id; f.rvAge = p.age; f.rvOvr = overall(p);
  f.rvSGoals = p.s.goals; f.rvSApps = p.s.apps; f.rvCGoals = p.c.goals;
  f.race = f.sGoals - f.rvSGoals;
  const mine = average(me.s.rat, me.s.apps), his = average(p.s.rat, p.s.apps);
  if (me.s.apps >= 3 && p.s.apps >= 3) f.raceRat = mine - his;
  if (f.on === 'round') {
    f.rvRating = derby ? myRating(x, p.id) : 0;
    f.vsRival = f.rvRating > 0;
    f.rvGoals = f.vsRival ? goalsOf(x.goals, p.id) : (state.results[f.round] || []).reduce((n, r) => n + goalsOf(r.goals, p.id), 0);
  }
  // (the averages as they are shown: a tenth apart at least)
  if (f.on === 'review') f.beatRival = c >= 0 && (f.fw ? f.race > 0 : mine > his);
}
// A match against the rival's club (not one he joined only after it was played).
function isDerby(state, x, news) {
  const c = rivalClubOf(state);
  return !!x && c >= 0 && c !== state.userClub && !news.moved && (x.human ? x.home : x.away) === c;
}
// The season target at the present rate: his goals over the rounds gone, or his average rating.
function onCourse(state, rounds) {
  const s = state.players[state.proId].s, t = state.pro.target;
  if (!t || s.apps === 0) return false;
  return t.kind === 'goals' ? s.goals * ROUNDS >= t.value * rounds : Math.round(s.rat / s.apps) >= t.value;
}

// ---- effects ----------------------------------------------------------------------------------
// Applies a list of effects; returns what was really applied (the season's XP cap, an empty
// purse, the 0..100 of fitness). Money of the wrong career is never touched.
// `free`: a speech, whose XP is outside the season's cap.
function applyFx(state, fx, free) {
  const out = [], st = state.story;
  for (const [k, n] of fx || []) {
    let d = 0;
    if (k === FX.XP && state.pro) {
      const pr = state.pro;
      d = free ? Math.max(0, n) : clampi(n, 0, XP_CAP - st.xp);
      if (!free) st.xp += d;
      pr.xp += d;
      while (pr.xp >= XP_PER_POINT) { pr.xp -= XP_PER_POINT; pr.points++; pr.earned++; }
    } else if (k === FX.CASH && state.pro) {
      d = clampi(n, -state.pro.earnings, MONEY_MAX - state.pro.earnings);
      state.pro.earnings += d;
    } else if (k === FX.BUDGET && !state.pro) {
      d = addBudget(state, n);
    } else if (k === FX.FIT && !state.pro) {
      for (const pid of state.clubs[state.userClub].squad) {
        const p = state.players[pid], was = p.fit;
        p.fit = clampi(was + n, 0, 100);
        if (p.fit !== was) d = n;
      }
    }
    if (d !== 0) out.push([k, d]);
  }
  return out;
}
// The club's money moves with the season's ledger, which must always add up to the budget: money
// in counts as gate money (the review repeats that figure), money out as fees. story.money keeps
// the phone's share of both, so that the review can show it as the phone's.
function addBudget(state, n) {
  const c = state.clubs[state.userClub], L = state.ledger, M = state.story.money;
  if (n > 0) {
    const d = Math.min(n, MONEY_MAX - c.budget, MONEY_MAX - L.gate);
    c.budget += d; L.gate += d; M[0] += d;
    if (state.review) state.review.gate = L.gate;
    return d;
  }
  const d = Math.min(-n, c.budget, MONEY_MAX - L.fees);
  c.budget -= d; L.fees += d; M[1] += d;
  return -d;
}
const costOf = (fx, kind) => (fx || []).reduce((n, p) => (p[0] === kind && p[1] < 0 ? n - p[1] : n), 0);

// ---- bets -------------------------------------------------------------------------------------
const betNeed = b => (b.k === BET.UNBEATEN ? b.n : b.need || 1);
function betCount(k, f) {
  switch (k) {
    case BET.SCORE: return f.goals;
    case BET.ASSIST: return f.assists;
    case BET.RATING: return f.rating >= 70 ? 1 : 0;
    case BET.WIN: return f.res === 1 ? 1 : 0;
    case BET.UNBEATEN: return f.res >= 0 ? 1 : 0;
    case BET.CLEAN: return f.cleanSheet ? 1 : 0;
    case BET.GOALS: return f.gf;
    default: return 0;
  }
}
function betOf(m) {
  const e = catalogue().byId.get(m.id), rp = e && e.replies && e.replies[m.pick];
  return (rp && rp.bet) || null;
}
function closeBet(state, m, b, won) {
  const side = b && (won ? b.win : b.lose), fx = applyFx(state, side && side.fx);
  m.bet = [won ? WON : LOST, m.bet[1], m.bet[2], 0, 0, 0, 0];
  fx.slice(0, 2).forEach((p, i) => { m.bet[3 + i * 2] = p[0]; m.bet[4 + i * 2] = p[1]; });
  m.n = 1;
}
function settleBets(state, f) {
  for (const m of state.story.msgs) {
    if (m.bet.length === 0 || m.bet[0] !== ON) continue;
    const b = betOf(m);
    if (!b) { closeBet(state, m, null, false); continue; }     // its entry is gone from the catalogue
    const need = betNeed(b);
    m.bet[1]--;
    m.bet[2] = Math.min(RUN_MAX, m.bet[2] + betCount(b.k, f));
    // any number of goals or assists can come in one match, but only one win, clean sheet, ...
    const many = b.k === BET.SCORE || b.k === BET.ASSIST || b.k === BET.GOALS;
    if (m.bet[2] >= need) closeBet(state, m, b, true);
    else if (m.bet[1] <= 0 || (!many && m.bet[2] + m.bet[1] < need)) closeBet(state, m, b, false);
  }
}

// ---- what arrives -----------------------------------------------------------------------------
// The entry's args as ARGS ints, or null when it does not fit these facts or breaks its contract.
function argsOf(e, f) {
  try {
    if (e.when(f) !== true) return null;
    const a = e.args ? e.args(f).slice() : [];
    while (a.length < ARGS) a.push(-1);
    if (a.length !== ARGS || a.some(v => !Number.isInteger(v) || v < -1 || v > ARG_MAX)) return null;
    return e.from === SENDER.MATE && a[0] < 0 ? null : a;
  } catch (err) { return null; }
}
// The entries of a catalogue that fit an event: [{ e, a: its args, w }].
function fits(list, f, done) {
  const out = [];
  for (const e of list) {
    if (e.follow || (e.mode !== f.mode && e.mode !== 'both') || (e.on || 'round') !== f.on || done(e)) continue;
    const a = argsOf(e, f);
    if (a) out.push({ e, a, w: e.w || 3 });
  }
  return out;
}
function heaviest(list, h) {
  const w = list.reduce((n, c) => Math.max(n, c.w), 0), top = list.filter(c => c.w === w);
  return top[h % top.length];
}
const sentList = (st, e) => (e.once === false ? st.year : st.sent);
const wasSent = (st, e) => sentList(st, e).indexOf(e.id) >= 0;

function deliver(state, f, e, a) {
  const st = state.story;
  push(st.msgs, {
    id: e.id, s: f.season, r: f.round, a: a.slice(), pick: -1,
    st: Array.isArray(e.replies) && e.replies.length === 2 ? NO_REPLY_YET : NO_ANSWER, n: 1, bet: [],
  }, INBOX_MAX);
  st.last = clockOf(f);
}
// The next message on its way that can go out now (held: 1 a held one, 0 a follow-up), taken off
// the list; null when there is none.
function takeDue(st, held) {
  for (let i = 0; i < st.due.length; i++) {
    const d = st.due[i];
    if (d[6] !== held || (!held && d[1] > 0)) continue;
    st.due.splice(i--, 1);
    const e = catalogue().byId.get(d[0]);
    if (!e || (!held && wasSent(st, e))) continue;       // (a held one was marked when it was held)
    if (!held) sentList(st, e).push(e.id);
    return { e, a: d.slice(2, 6) };
  }
  return null;
}
// At most one message an event (but for the goodbyes of the career's last review). A big one always goes first: the heaviest that fits, and one more
// is held for the next round. Then a held one, then a follow-up that is due (each waits, a held one
// not for long), then an ordinary one when the gap allows.
function sendOne(state, f) {
  const st = state.story, clock = clockOf(f), onRnd = f.on === 'round';
  const list = fits(catalogue().msgs, f, e => wasSent(st, e));
  let big = list.filter(c => c.e.big);
  if (f.on === 'review' && f.last && big.length) {        // the goodbyes: every big one, one a sender
    for (let n = 0; n < GOODBYES && big.length; n++) {
      const c = heaviest(big, hash(state, clock, SALT.big));
      sentList(st, c.e).push(c.e.id);
      deliver(state, f, c.e, c.a);
      big = big.filter(q => q.e.from !== c.e.from);
    }
    return;
  }
  let now = null, next = null;
  if (onRnd) for (const d of st.due) if (!d[6] && d[1] > 0) d[1]--;
  if (big.length) {
    now = heaviest(big, hash(state, clock, SALT.big));
    const rest = big.filter(c => c !== now), other = rest.filter(c => c.e.from !== now.e.from);
    // (nothing is held over the summer)
    if (rest.length && f.on !== 'review' && !(onRnd && f.round === ROUNDS - 1)) next = heaviest(other.length ? other : rest, hash(state, clock, SALT.next));
    sentList(st, now.e).push(now.e.id);
  } else if (onRnd) now = takeDue(st, 1) || takeDue(st, 0);
  if (onRnd) {                                 // a held one has waited a round more
    for (const d of st.due) if (d[6]) d[1]--;
    st.due = st.due.filter(d => !d[6] || d[1] > 0);
  }
  if (next && st.due.length < DUE_MAX) {
    sentList(st, next.e).push(next.e.id);
    st.due.push([next.e.id, HELD_ROUNDS, ...next.a, 1]);
  }
  if (!now && list.length) {
    const gap = 2 + hash(state, Math.max(0, st.last), SALT.gap) % 2;
    if (st.last < 0 || f.on === 'season' || clock - st.last >= gap) {
      let k = hash(state, clock, SALT.pick) % list.reduce((n, c) => n + c.w, 0);
      now = list.find(c => (k -= c.w) < 0);
      sentList(st, now.e).push(now.e.id);
    }
  }
  if (now) deliver(state, f, now.e, now.a);
}
function pickPage(state, f) {
  const st = state.story, clock = clockOf(f), listOf = e => (e.once === true ? st.pages : st.pyear);
  const room = st.pn < PAGE_YEAR && (st.plast < 0 || clock - st.plast >= PAGE_GAP);
  const list = fits(catalogue().pages, f, e => listOf(e).indexOf(e.k) >= 0).filter(c => room || c.w >= PAGE_BIG);
  if (!list.length) return null;
  const c = heaviest(list, hash(state, clock, SALT.page));
  listOf(c.e).push(c.e.k);
  st.plast = clock; st.pn++;
  push(st.book, [c.e.k, ...c.a, f.season, f.round], BOOK_MAX);
  return c;
}
function queueBeat(state, kind, id, a, f) {
  const b = a.slice();
  while (b.length < ARGS) b.push(-1);
  push(state.story.beats, [kind, id, ...b, f.season, f.round], QUEUE_MAX);
}
// The one scene of an event: [id, args, its bit in story.seen], or null.
function pickScene(state, f) {
  const seen = state.story.seen, fresh = (id, bit) => (seen[id] & bit) === 0;
  if (f.on === 'start' || (f.on === 'season' && f.moved)) {
    const id = state.mode === 'player' ? SCENE.SIGNING : SCENE.OFFICE, bit = 1 << f.club;
    return fresh(id, bit) ? [id, [f.club], bit] : null;
  }
  if (f.on !== 'round') return null;
  if (f.cupWon && fresh(SCENE.TROPHY, 1)) return [SCENE.TROPHY, [0, f.opp], 1];
  if (f.champions && fresh(SCENE.TROPHY, 2)) return [SCENE.TROPHY, [1], 2];
  if (f.played < 1) return null;
  if (f.firstGoal && fresh(SCENE.GOAL, 1)) return [SCENE.GOAL, [f.opp, f.gf, f.ga], 1];
  if (f.hat && fresh(SCENE.HAT, 1)) return [SCENE.HAT, [f.opp, f.goals, f.gf, f.ga], 1];
  return null;
}

// Counts a round before its facts are read: the form, the derbies, the month, the wins.
function tally(state, o) {
  const st = state.story, uc = state.userClub, x = o.report.fixture, pro = state.mode === 'player';
  if (x) {
    const res = resultOf(matchOf(x), uc), goals = proGoals(state, x.goals), M = st.month;
    addForm(st.run, res, goals);
    if (x.played >= 1) st.played = 1;
    if (!pro && res === 1) st.wins = Math.min(RUN_MAX, st.wins + 1);
    if (st.ron === 1 && isDerby(state, x, o.news)) {
      st.derby[0] = Math.min(RUN_MAX, st.derby[0] + 1);
      if (res === 1) st.derby[1] = Math.min(st.derby[0], st.derby[1] + 1);
    }
    const rat = pro ? myRating(x, state.proId) : 0;
    if (rat > 0) { M[0]++; M[1] += goals; M[2] += rat; }
    if (!pro && ROUND_KIND[o.report.round] === 'L') { M[0]++; M[1] += res === 1 ? 3 : res === 0 ? 1 : 0; }
  }
  if (MONTH_END.indexOf(o.report.round) >= 0 && monthWon(state)) st.monthly++;
}
// What a round, or the awards night, puts on the shelf.
function shelve(state, f) {
  const st = state.story, add = (k, a) => onShelf(st, k, f.season, f.round, a);
  if (f.on === 'round') {
    if (f.hat) add(AWARD.BALL, f.opp);
    if (f.goalMark) add(AWARD.GOALS, f.goalMark);
    if (f.appMark) add(AWARD.APPS, f.appMark);
    if (f.winMark) add(AWARD.WINS, f.winMark);
    if (f.champions) add(AWARD.LEAGUE, state.table[f.club].pts);
    if (f.cupWon) add(AWARD.CUP, f.opp);
    if (f.potm) add(AWARD.POTM, f.month);
    if (f.bossMonth) add(AWARD.MOTM, f.month);
  } else if (f.on === 'review') {
    for (const c of nightOf(state)) {
      if (!c.me(c.top)) continue;
      const s = c.k === AWARD.MOTS ? null : state.players[c.top].s;
      add(c.k, !s ? f.finalPos : c.k === AWARD.BOOT ? s.goals : average(s.rat, s.apps));
    }
  }
}

// Everything an event brings, in the spec's order (the scene is shown before the front page, the
// awards night after it).
function event(state, on, given0) {
  const st = state.story, o = Object.assign({}, given0);
  o.news = rivalStep(state, on, on === 'round' ? o.report.round : 0);
  if (on === 'round') tally(state, o);
  let f = factsOf(state, on, o);
  shelve(state, f);
  if (on === 'round') {
    if (f.match) settleBets(state, f);
    for (const m of st.msgs) if (m.st === NO_REPLY_YET) m.st = LAPSED;
    f = factsOf(state, on, o);               // the bets may have moved his money and points
  }
  sendOne(state, f);
  if (on === 'review') st.due = st.due.filter(d => !d[6]);
  const page = pickPage(state, f), scene = pickScene(state, f);
  if (scene) { st.seen[scene[0]] |= scene[2]; queueBeat(state, SCENE_ROW, scene[0], scene[1], f); }
  if (page) queueBeat(state, PAGE_ROW, page.e.k, page.a, f);
  if (on === 'review') queueBeat(state, NIGHT_ROW, f.season, [], f);
  if (f.monthEnd) st.month = [0, 0, 0];
  if (on === 'round' && f.round === ROUNDS - 1) noteClubs(state);
}

// ---- the hooks --------------------------------------------------------------------------------
// The story is an extra: whatever goes wrong in it, the career goes on.
function hook(state, fn) {
  if (off) return;
  try { ensure(state); fn(state.story); } catch (err) { if (loud) throw err; }
}
export function onStart(state) { hook(state, st => { pickRival(state, st); event(state, 'start', {}); }); }
export function onRound(state, report, x) { hook(state, () => event(state, 'round', { report, x })); }
export function onReview(state) { hook(state, () => event(state, 'review', {})); }
export function onSeason(state, moved, from) {
  hook(state, st => {
    st.year = []; st.pyear = []; st.pn = 0; st.xp = 0; st.money = [0, 0];       // (a new ledger too)
    st.month = [0, 0, 0]; st.nclub = [];
    if (moved) {
      st.run.fill(0, 0, 4);                  // the runs of form were the old club's
      if (state.mode === 'manager' && st.rclub === state.userClub) st.rclub = from;     // they swap clubs
    }
    event(state, 'season', { moved, from });
  });
}
export function onEnd(state) {
  hook(state, st => {
    st.due = [];
    if (st.seen[SCENE.FAREWELL]) return;
    st.seen[SCENE.FAREWELL] = 1;
    queueBeat(state, SCENE_ROW, SCENE.FAREWELL, [], { season: state.season, round: ROUNDS - 1 });
  });
}

// ---- the views --------------------------------------------------------------------------------
const shortName = (first, sur) => `${first.charAt(0)}. ${sur}`;
// Who manages a club: BOSS, but for the two that swapped when the user took the rival's own club.
function bossOf(state, c) {
  const st = state.story;
  if (state.mode === 'manager' && st && st.rival >= 0 && st.rclub >= 0) {
    if (c === st.rclub) return BOSS[st.rival];
    if (c === st.rival) return BOSS[st.rclub];
  }
  return BOSS[c];
}
export function world(state) {
  const P = state.players, pro = state.proId >= 0 ? P[state.proId] : null;
  const pl = pid => (Number.isInteger(pid) && pid >= 0 && pid < P.length ? shortName(P[pid].first, P[pid].name) : '');
  const st = state.story, man = rivalMan(state), rv = man ? { first: man.first, sur: man.name, look: man.look } : state.mode === 'manager' && st && BOSS[st.rival];
  const boss = c => (c >= 0 && c < 8 ? bossOf(state, c) : null);
  return {
    rival: rv ? shortName(rv.first, rv.sur) : '', rivalFirst: rv ? rv.first : '', rivalSur: rv ? rv.sur : '',
    rivalLook: rv ? rv.look % LOOKS.length : 0, rivalClubNow: rivalClubOf(state),
    boss: c => { const b = boss(c); return b ? shortName(b.first, b.sur) : ''; },
    bossSur: c => { const b = boss(c); return b ? b.sur : ''; },
    mode: state.mode,
    pro: pro ? pl(pro.id) : '', first: pro ? pro.first : '', sur: pro ? pro.name : '',
    club: c => (c >= 0 && c < 8 ? CLUBS[c].name : ''),
    code: c => (c >= 0 && c < 8 ? CLUBS[c].code : ''),
    pl,
    plFirst: pid => (Number.isInteger(pid) && pid >= 0 && pid < P.length ? P[pid].first : ''),
  };
}
export function clubMoney(state) {
  const m = state && state.story ? state.story.money : null;
  return m ? [m[0], m[1]] : [0, 0];
}
// The messages that can be shown, the newest first (an entry gone from the catalogue is skipped).
function shown(state) {
  const st = state && state.story, out = [];
  if (!st) return out;
  const w = world(state);
  for (let i = st.msgs.length - 1; i >= 0; i--) {
    const m = st.msgs[i], e = catalogue().byId.get(m.id), rs = e && Array.isArray(e.replies) ? e.replies : [];
    if (!e || (m.st !== NO_ANSWER && rs.length !== 2)) continue;
    try { out.push({ m, e, w, bubbles: e.text(m.a, w) }); } catch (err) { /* skipped */ }
  }
  return out;
}
function betView(m) {
  const b = m.bet.length ? betOf(m) : null;
  if (!b) return null;
  const s = m.bet[0], done = s !== ON;
  return {
    state: ['on', 'won', 'lost'][s], left: m.bet[1], have: m.bet[2], need: betNeed(b),
    k: b.k, n: b.n,
    text: done ? (s === WON ? b.win : b.lose).say : '',
    fx: done ? [[m.bet[3], m.bet[4]], [m.bet[5], m.bet[6]]].filter(p => p[0] !== 0) : [],
  };
}
// What a reply bets, as the phone shows it before it is sent.
function stakes(b) {
  const fx = side => ((side && side.fx) || []).map(q => q.slice());
  return b ? { k: b.k, n: b.n, need: betNeed(b), win: { fx: fx(b.win) }, lose: { fx: fx(b.lose) } } : null;
}
const rivalName = (state, w) => (w.rival ? `${w.rival} - ${state.mode === 'player' ? 'YOUR RIVAL' : w.code(w.rivalClubNow)}` : 'YOUR RIVAL');
export function unread(state) { return shown(state).filter(v => v.m.n === 1).length; }
export function inbox(state) {
  return shown(state).map(({ m, e, w, bubbles }, i) => {
    const mate = e.from === SENDER.MATE, p = mate ? state.players[m.a[0]] : null, his = e.from === SENDER.RIVAL;
    return {
      i, id: m.id, from: e.from, name: mate ? w.pl(m.a[0]) : his ? rivalName(state, w) : SENDER_NAME[e.from] || '',
      look: (mate ? (p ? p.look : 0) : his ? w.rivalLook : FACE[e.from] || 0) % LOOKS.length,
      season: m.s, round: m.r, label: ROUND_LABELS[m.r], bubbles,
      replies: m.st === NO_ANSWER ? [] : e.replies.map((rp, k) => {
        const c = answerable(state, m, e, k);
        return { t: rp.t, fx: (rp.fx || []).map(q => q.slice()), ok: c.ok, why: c.why, bet: stakes(rp.bet) };
      }),
      pick: m.pick, say: m.pick >= 0 ? e.replies[m.pick].say : '',
      open: m.st === NO_REPLY_YET, lapsed: m.st === LAPSED, bet: betView(m), unread: m.n === 1,
    };
  });
}
function pageView(state, k, a, season, round) {
  const e = catalogue().byKind.get(k);
  if (!e) return null;
  try {
    const w = world(state);
    return { k, photo: e.photo, season, round, label: ROUND_LABELS[round], head: e.head(a, w), deck: e.deck(a, w), body: e.body(a, w), a: a.slice() };
  } catch (err) { return null; }
}
export function book(state) {
  if (!state || !state.story) return [];
  return state.story.book.map(b => pageView(state, b[0], b.slice(1, 5), b[5], b[6])).filter(v => v).reverse();
}
export function shelf(state) {
  if (!state || !state.story) return [];
  const w = world(state);
  return state.story.shelf.map(([k, season, round, a]) => ({ k, a, season, round, label: ROUND_LABELS[round], text: awardLine(k, a, w) })).reverse();
}
export function night(state) {
  if (!state || !state.story || state.phase !== 'review') return null;
  const cats = nightOf(state), P = state.players, w = world(state), final = standings(state.table), k = speechFor(cats);
  const nom = (c, id) => {
    const me = c.me(id), seat = { club: c.club(id), me, ours: c.ours(id) };
    if (c.k === AWARD.MOTS) return Object.assign({ pid: -1, name: me ? 'YOU' : w.boss(id), line: `FINISHED ${nth(final.indexOf(id) + 1)}`, look: bossOf(state, id).look }, seat);
    const p = P[id], s = p.s;
    return Object.assign({
      pid: id, name: w.pl(id), look: p.look,
      line: c.k === AWARD.BOOT ? `${s.goals} GOAL${s.goals === 1 ? '' : 'S'} IN ${s.apps}` : `AVERAGE ${tenths(average(s.rat, s.apps))} IN ${s.apps}`,
    }, seat);
  };
  return {
    season: state.season,
    cats: cats.map(c => ({ k: c.k, title: CAT_TITLE[c.k], noms: c.ids.map(id => nom(c, id)), win: c.win, me: c.me(c.top), ours: c.ours(c.top) })),
    speech: k ? speechView(state, k) : null,
  };
}
function speechView(state, k) {
  const [season, pick, ...q] = state.story.speech, given0 = season === state.season;
  return {
    k, options: SPEECH[k].map((o, i) => { const c = canSpeak(state, i); return { t: o.t, fx: (o.fx || []).map(p => p.slice()), ok: c.ok, why: c.why }; }),
    pick: given0 ? pick : -1, say: given0 ? SPEECH[k][pick].say : '',
    fx: given0 ? [q.slice(0, 2), q.slice(2, 4)].filter(p => p[0] !== 0) : [],
  };
}
const nightWaits = state => state.phase === 'review' && state.story.beats.some(b => b[0] === NIGHT_ROW && b[1] === state.season);
function beatView(state, b) {
  const a = b.slice(2, 6);
  if (b[0] === SCENE_ROW) return { kind: 'scene', id: b[1], a };
  if (b[0] === NIGHT_ROW) return state.phase === 'review' && b[1] === state.season ? { kind: 'night', night: night(state) } : null;
  const page = pageView(state, b[1], a, b[6], b[7]);
  return page ? { kind: 'page', page } : null;
}
export function nextBeat(state) {
  if (!state || !state.story) return null;
  for (const b of state.story.beats) { const v = beatView(state, b); if (v) return v; }
  return null;
}
// THE TUNNEL before a cup final, else THE BUS before his first match, else THE RIVAL (one of them at
// most: the rival waits for the next match against his club).
export function preMatch(state) {
  const st = state && state.story;
  if (!st || state.phase !== 'season') return null;
  const opp = foe(state), a = [opp, -1, -1, -1];
  if (opp < 0) return null;
  if (ROUND_KIND[state.round] === 'F' && !st.seen[SCENE.TUNNEL]) return { kind: 'scene', id: SCENE.TUNNEL, a };
  if (!st.played && !st.seen[SCENE.BUS]) return { kind: 'scene', id: SCENE.BUS, a };
  if (st.ron === 1 && !st.seen[SCENE.RIVAL] && opp === rivalClubOf(state)) {
    return { kind: 'scene', id: SCENE.RIVAL, a: [opp, state.mode === 'player' ? st.rival : -1, -1, -1] };
  }
  return null;
}

// ---- the actions ------------------------------------------------------------------------------
const whyShut = m => (m.st === ANSWERED ? 'ALREADY ANSWERED' : m.st === LAPSED ? 'TOO LATE TO ANSWER' : 'NO ANSWER NEEDED');
function answerable(state, m, e, pick) {
  if (m.st !== NO_REPLY_YET) return no(whyShut(m));
  if (state.phase === 'done') return no('CAREER OVER');
  if (pick !== 0 && pick !== 1) return no('NO SUCH REPLY');
  return canPay(state, e.replies[pick].fx) ? ok() : no('NOT ENOUGH MONEY');
}
function canPay(state, fx) {
  return costOf(fx, state.pro ? FX.CASH : FX.BUDGET) <= (state.pro ? state.pro.earnings : state.clubs[state.userClub].budget);
}
const at = (state, i) => (Number.isInteger(i) && i >= 0 ? shown(state)[i] : undefined);

export function read(state, i) {
  const v = at(state, i);
  if (!v) return no('NO SUCH MESSAGE');
  v.m.n = 0;
  return ok();
}
export function canReply(state, i, pick) {
  const v = at(state, i);
  return v ? answerable(state, v.m, v.e, pick) : no('NO SUCH MESSAGE');
}
export function reply(state, i, pick) {
  const c = canReply(state, i, pick);
  if (!c.ok) return c;
  const { m, e } = at(state, i), rp = e.replies[pick], st = state.story;
  m.pick = pick; m.st = ANSWERED; m.n = 0;
  const fx = applyFx(state, rp.fx);
  if (rp.bet) m.bet = [ON, rp.bet.n, 0, 0, 0, 0, 0];
  if (rp.then && st.due.length < DUE_MAX) st.due.push([rp.then.id, rp.then.in, ...m.a, 0]);
  return ok({ fx });
}
export function canSpeak(state, pick) {
  if (!state || !state.story || !nightWaits(state)) return no('NO AWARDS NIGHT');
  const k = speechFor(nightOf(state));
  if (!k) return no('NO SPEECH TO GIVE');
  if (state.story.speech[0] === state.season) return no('SPEECH ALREADY GIVEN');
  if (pick !== 0 && pick !== 1 && pick !== 2) return no('NO SUCH SPEECH');
  return canPay(state, SPEECH[k][pick].fx) ? ok() : no('NOT ENOUGH MONEY');
}
export function speak(state, pick) {
  const c = canSpeak(state, pick);
  if (!c.ok) return c;
  const sp = SPEECH[speechFor(nightOf(state))][pick], fx = applyFx(state, sp.fx, true), row = [state.season, pick];
  for (let i = 0; i < 2; i++) row.push(...(fx[i] || [0, 0]));
  state.story.speech = row;
  return ok({ fx, say: sp.say });
}
export function shiftBeat(state) {
  const q = state && state.story ? state.story.beats : [];
  // with it go the pages before it that can no longer be shown (nextBeat passed over them)
  const i = q.findIndex(b => beatView(state, b));
  if (i < 0) return no('NOTHING WAITING');
  q.splice(0, i + 1);
  return ok();
}
export function markPre(state) {
  const b = preMatch(state);
  if (!b) return no('NOTHING WAITING');
  state.story.seen[b.id] = 1;
  return ok();
}
