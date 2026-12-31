// Career story: the phone, the milestone scenes and the front pages (docs/specs/career-story.md).
// This file is the CONTRACT every story module shares: ids, limits and the facts a catalogue
// entry may read. Constants only: nothing runs at import time, no DOM, no randomness.
//
// Ids are SAVED (state.story holds ints only), so a value here is never changed or reused: add
// new ones at the end.

// ---- who writes -----------------------------------------------------------------------------
// A message's `from`. MATE is a team-mate (or, for a manager, one of his players): his id is the
// message's first arg, a[0].
export const SENDER = {
  MUM: 0, AGENT: 1, BOSS: 2, MATE: 3, KITMAN: 4, CHAIR: 5, PHYSIO: 6, SCOUT: 7, FANS: 8, PRESS: 9,
};
export const SENDER_N = 10;
// The name on the phone (MATE: the player's own name instead).
export const SENDER_NAME = [
  'MUM', 'DEV - YOUR AGENT', 'THE GAFFER', '', 'STAN - KIT MAN', 'THE CHAIRMAN', 'THE PHYSIO',
  'THE CHIEF SCOUT', 'SUPPORTERS CLUB', 'THE GAZETTE',
];

// ---- what a reply does ------------------------------------------------------------------------
// An effect is a pair [FX.kind, amount]; a reply's `fx` is a list of pairs (or absent).
//   XP      the pro gains XP (amount 1..15; the engine caps the phone's XP at XP_CAP a season)
//   CASH    the pro's money (state.pro.earnings), $K, + or -; a reply he cannot pay for is refused
//   BUDGET  the manager's club budget, $K, + or -; a reply the club cannot pay for is refused
//   FIT     the manager's whole squad gains (or loses) fitness, clamped 0..100
// XP and CASH only mean something in a pro career, BUDGET and FIT in a manager's: the lint refuses
// the wrong ones for an entry's mode.
export const FX = { XP: 1, CASH: 2, BUDGET: 3, FIT: 4 };
export const XP_CAP = 30;             // the phone's XP in one season (30 XP = one skill point)
export const FX_LIMIT = { 1: [1, 15], 2: [-60, 60], 3: [-60, 60], 4: [-15, 15] };

// ---- bets -------------------------------------------------------------------------------------
// A reply may carry a bet: { k: BET.x, n, need, win: { fx, say }, lose: { fx, say } }. It is
// judged over the next n matches of the user's club (1..5; quick sims count), and settles the
// moment it is won or can no longer be won. `need` is the count wanted (default 1).
//   SCORE   the pro's goals in the window >= need           (pro)
//   ASSIST  the pro's assists >= need                        (pro)
//   RATING  the pro's ratings of 7.0 or more >= need         (pro)
//   WIN     the club's wins >= need                          (both)
//   UNBEATEN  no defeat in the n matches (need ignored)      (both)
//   CLEAN   clean sheets >= need                             (both)
//   GOALS   the club's goals >= need                         (both)
export const BET = { SCORE: 1, ASSIST: 2, RATING: 3, WIN: 4, UNBEATEN: 5, CLEAN: 6, GOALS: 7 };
export const BET_PRO = [1, 2, 3];

// ---- text budgets (6x8 font, capitals: char codes 32..95 only) ----------------------------------
export const TEXT = {
  BUBBLES: 3,        // a message is 1..3 bubbles
  BUBBLE: 76,        // characters in one bubble (the phone wraps it at WRAP)
  WRAP: 38,
  REPLY: 26,         // a reply's own words
  SAY: 76,           // the sender's answer to a reply; a bet's win / lose line
  HEAD: 24,          // a front page's headline (drawn at twice the size: 288 px at most)
  DECK: 44,          // the line under it
  BODY_LINES: 3, BODY: 44,
  CAPTION: 46,       // a scene's caption line
};

// ---- when a catalogue entry is looked at --------------------------------------------------------
//   round   after a round is played or simulated (the match facts below are set)
//   start   a new career, before its first match
//   season  a new season has just started (season 2 on; `moved` says whether at a new club)
//   review  a season has just ended (the final table, cup, awards and the target are known)
export const ON = ['round', 'start', 'season', 'review'];

// ---- the facts ------------------------------------------------------------------------------------
// Everything `when(f)` and `args(f)` may read. The engine (story.js factsOf) fills EVERY field on
// every event; a field that does not apply holds the neutral value shown here. Catalogue code reads
// facts only: never the career state. All numbers are integers; ids are player ids / club ids.
export const FACTS0 = Object.freeze({
  on: 'round',           // which event (ON)
  mode: 'player',        // 'player' (a pro) | 'manager'
  season: 1,             // 1..5
  round: 0,              // 0..16, the round just played (the coming one on start / season)
  abs: 0,                // (season - 1) * 17 + round
  kind: 'L',             // 'L' | 'QF' | 'SF' | 'F'
  club: 0,               // the user's club id (0..7)
  stars: 1,              // its stars (1..5)
  seasons: 5,            // the career's length

  // --- the user's club's match this round (on 'round'; neutral otherwise) ---
  match: false,          // it had a fixture
  played: 0,             // 0 quick sim, 1 played, 2 played then simulated to full time
  opp: -1,               // the other club
  oppStars: 0,
  home: false,
  gf: 0, ga: 0,          // goals after 90 minutes
  res: 0,                // 1 won, 0 drew, -1 lost (a level cup tie: by the shoot-out)
  pens: false,           // decided on penalties
  cleanSheet: false,
  str: 0, oppStr: 0,     // line-up strengths
  upset: false,          // won against a side 6 or more stronger
  shock: false,          // lost to a side 6 or more weaker
  thrash: false,         // won by 4 or more
  hammered: false,       // lost by 4 or more
  // --- the league and the cup ---
  pos: 1,                // league position now (1..8)
  posWas: 1,             // before this round
  lp: 0,                 // league matches played
  top: false,            // pos 1 with at least 4 played
  bottom: false,         // pos 8 with at least 4 played
  leagueDone: false,     // this round was the league's last
  champions: false,      // leagueDone and pos 1
  cupThrough: false,     // won a quarter- or semi-final this round
  cupOut: false,         // knocked out this round (not the final)
  cupWon: false,         // won the final this round
  cupLost: false,        // lost the final this round
  inFinal: false,        // will play the final (set from the semi-final until it is played)
  // --- form: the club's matches in a row up to and including this one ---
  winRun: 0, lossRun: 0, unbeatenRun: 0, winlessRun: 0,

  // --- a pro (mode 'player'; neutral in a manager's career) ---
  pid: -1,               // the pro
  fw: false,             // a forward (else a defender)
  age: 17, ovr: 0,
  team: false,           // he plays his matches as the whole team (the CONTROL row)
  goals: 0, assists: 0,  // this match
  rating: 0,             // tenths, 30..100 (0: no match)
  motm: false,           // the best rating on the pitch
  cGoals: 0, cApps: 0,   // career totals after this match
  sGoals: 0, sApps: 0,   // this season
  debut: false,          // his first career match
  firstGoal: false,      // his first career goal came in this match
  brace: false, hat: false,
  dry: 0,                // matches in a row without a goal, up to this one
  hot: 0,                // matches in a row with a goal
  points: 0,             // skill points earned this round
  unspent: 0,            // skill points waiting to be spent
  cash: 0, wage: 0,      // $K
  target: 0,             // 1 on course for / has met the season target, 0 not yet
  mate: -1,              // a team-mate who played (the best rated outfield one); -1 none
  mateGoals: 0,          // his goals this match
  keeper: -1,            // his own keeper

  // --- a manager (mode 'manager'; neutral in a pro's career) ---
  budget: 0,             // $K
  objPos: 0,             // the board's target position (1..8)
  onTrack: false,        // pos <= objPos with at least 4 played
  star: -1,              // his best rated player this match
  starRating: 0,
  scorer: -1,            // his top scorer this match (-1 none)
  scorerGoals: 0,
  flop: -1,              // his worst rated player this match
  kid: -1,               // a starter aged 19 or under (-1 none)
  hurt: -1,              // a player of his injured this round (-1 none)
  injured: 0, banned: 0, // squad players out now
  tired: 0,              // starters under 70 fitness
  window: false,         // the transfer window is open
  topGun: -1,            // the squad's top scorer this season (-1 none)
  topGunGoals: 0,

  // --- on 'season' ---
  moved: false,          // at a new club this season
  from: -1,              // the club left (-1 none)
  // --- on 'review' (the season just ended) ---
  finalPos: 0,           // 1..8
  wonLeague: false, wonCup: false,
  met: false,            // the pro's target / the board's objective was met
  boot: false,           // the pro was the league's top scorer
  best: false,           // the pro was the player of the season
  offers: 0,             // offers on the table
  last: false,           // the career's last season
});

// ---- scenes (each plays once, except SIGNING and OFFICE: once per club) ----------------------------
export const SCENE = { SIGNING: 1, OFFICE: 2, BUS: 3, GOAL: 4, HAT: 5, TUNNEL: 6, TROPHY: 7, FAREWELL: 8 };
export const SCENE_N = 9;             // ids are 1..SCENE_N - 1
export const SCENE_NAME = ['', 'signing', 'office', 'bus', 'goal', 'hat', 'tunnel', 'trophy', 'farewell'];

// ---- front pages: the picture a page asks for (src/career/page_draw.js draws each) ------------------
export const PHOTO = { CELEBRATE: 1, TROPHY: 2, SIGNING: 3, DEJECTED: 4, BALL: 5, HANDSHAKE: 6, CROWD: 7 };
export const PHOTO_N = 8;

// ---- limits of the saved lists ------------------------------------------------------------------------
export const INBOX_MAX = 30;          // messages kept (the oldest drop off)
export const BOOK_MAX = 24;           // front pages kept in the scrapbook
export const QUEUE_MAX = 4;           // scenes / pages waiting to be shown
export const ARGS = 4;                // ints stored with a message / page / scene (-1: unused)
export const ARG_MAX = 9999;
export const ID_MAX = 999;            // message ids 1..999; page kinds 1..99
export const PAGE_MAX = 99;
