// Career story: the phone, the milestone scenes and the front pages (docs/specs/career-story.md).
// This file is the CONTRACT every story module shares: ids, limits and the facts a catalogue
// entry may read. Constants only: nothing runs at import time, no DOM, no randomness.
//
// Ids are SAVED (state.story holds ints only), so a value here is never changed or reused: add
// new ones at the end.

// ---- who writes -----------------------------------------------------------------------------
// A message's `from`. MATE is a team-mate (or, for a manager, one of his players): his id is the
// message's first arg, a[0].
// RIVAL is the career's rival (docs/specs/career-rival-awards.md): a pro's is a player of another
// club, a manager's the manager of another club. His name is the world's (`w.rival`), not an arg.
export const SENDER = {
  MUM: 0, AGENT: 1, BOSS: 2, MATE: 3, KITMAN: 4, CHAIR: 5, PHYSIO: 6, SCOUT: 7, FANS: 8, PRESS: 9,
  RIVAL: 10,
};
export const SENDER_N = 11;
// The name on the phone (MATE: the player's own name instead; RIVAL: his name, then ' - YOUR RIVAL').
export const SENDER_NAME = [
  'MUM', 'DEV - YOUR AGENT', 'THE GAFFER', '', 'STAN - KIT MAN', 'THE CHAIRMAN', 'THE PHYSIO',
  'THE CHIEF SCOUT', 'SUPPORTERS CLUB', 'THE GAZETTE', '',
];
// The eight clubs' managers, by club id (made-up people). In a manager's career the user is his own
// club's manager and this row of it is not used. first <= 7 letters, sur <= 9; look: a LOOKS index.
export const BOSS = [
  { first: 'LEN', sur: 'HARGREAVE', look: 5 }, { first: 'VIC', sur: 'DELACOURT', look: 3 },
  { first: 'RON', sur: 'PELLOW', look: 7 }, { first: 'TERRY', sur: 'OAKES', look: 1 },
  { first: 'ENZO', sur: 'BELLANTI', look: 6 }, { first: 'DES', sur: 'QUILL', look: 0 },
  { first: 'ARCHIE', sur: 'BRANDT', look: 2 }, { first: 'NOEL', sur: 'FAIRLEY', look: 4 },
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
  SPEECH: 26,        // a speech's own words (a row, like a reply); what the room does: SAY
  SHELF: 34,         // an award's line on the shelf
  NOM: 22,           // a nominee's line under his name ('19 GOALS IN 14')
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

  // ===== added for the rival and the awards (docs/specs/career-rival-awards.md) =====
  // --- the rival. A pro's: a player of another club who plays in the pro's position, about his
  // age. A manager's: the manager of the club nearest to his own in stars. Everything here is
  // neutral until the rivalry begins (rivalOn), on the career's third round. ---
  rivalOn: false,        // the rivalry has begun (true from the event it begins on)
  rivalIntro: false,     // this is the event it begins on (always a 'round')
  rival: -1,             // pro: the rival's player id; manager: -1. (His name: w.rival, w.rivalSur)
  rivalClub: -1,         // his club now; a manager's: the rival manager's club. -1: he has no club
  rivalStars: 0,         // its stars
  rivalMate: false,      // pro: he now plays for the pro's own club
  rivalJoined: false,    // pro: he became a team-mate since the last event (his move, or the pro's)
  rivalMoved: false,     // pro: he changed clubs since the last event, to a club that is not the pro's
  rivalPos: 0,           // his club's league position (0: no club)
  rivalGap: 0,           // league points: the user's club's minus his club's (0: no club)
  above: false,          // the user's club is above his club in the table (false: no club, or the same club)
  vsRival: false,        // on 'round': the match was against his club (pro: and he played in it)
  nextOpp: -1,           // the club the user plays next (-1: no fixture; on 'review': -1)
  rivalNext: false,      // ...and it is the rival's club (never true when rivalMate)
  derbies: 0,            // matches against his club since the rivalry began, this one included
  derbyWins: 0,          // ...that the user's club won
  // pro only:
  rvAge: 0, rvOvr: 0,
  rvGoals: 0,            // on 'round': his goals this round (in his own club's match, whoever it was against)
  rvRating: 0,           // on 'round' with vsRival: his rating in the match, tenths (else 0)
  rvSGoals: 0, rvSApps: 0,   // his season
  rvCGoals: 0,           // his career goals
  race: 0,               // the pro's season goals minus his
  raceRat: 0,            // the pro's season average rating minus his, tenths (0 until both have 3 apps)
  // manager only:
  rvRes: 0,              // on 'round': the rival club's result: 1 won, -1 lost, 0 drew or did not play
  // on 'review':
  beatRival: false,      // pro: more goals than him this season (two defenders: the better average
                         // rating); manager: finished above his club. false when he has no club
  rvBoot: false,         // pro: the rival was the league's top scorer
  rvBest: false,         // pro: the rival was the player of the season
  rivalFinal: 0,         // his club's final position (0: no club)

  // --- the month (MONTH_END: the rounds that close one) ---
  monthEnd: false,       // on 'round': this round closed a month
  month: 0,              // which month it was, 0..3 (its name: MONTH_NAME)
  mApps: 0, mGoals: 0,   // pro: his matches and goals in the month
  mRating: 0,            // pro: his average rating in the month, tenths (0: no match)
  potm: false,           // pro: he is THE GAZETTE's player of the month (monthEnd, mApps >= 3,
                         // mRating >= 75, and a forward also needs mGoals >= 2)
  mPlayed: 0, mPts: 0,   // manager: the club's league matches and league points in the month
  bossMonth: false,      // manager: he is the manager of the month (monthEnd, mPlayed >= 3,
                         // mPts * 10 >= mPlayed * 23: 2.3 points a match)
  monthly: 0,            // monthly awards won in the career, this one included
  // --- milestones (the round number reached in this match, else 0) ---
  goalMark: 0,           // pro: his career goals reached 10, 25, 50, 75 or 100 in this match
  appMark: 0,            // pro: this was his 25th, 50th or 100th career match
  winMark: 0,            // manager: this was his 10th, 25th or 50th win of the career
  wins: 0,               // manager: his career wins, this one included
  // --- the awards night, on 'review' (boot and best are above) ---
  young: false,          // pro: he is the young player of the season
  mots: false,           // manager: he is the manager of the season
  noms: 0,               // awards the user himself is nominated for tonight (0..3; a manager: 0..1)
  mine: 0,               // manager: awards won tonight by players of his club (0..3)
  speech: false,         // the user himself won something tonight, so there is a speech to give
});

// ---- the months ---------------------------------------------------------------------------------
// A month ends after these rounds (0-based, of the 17). The cup rounds count for a pro's apps,
// goals and rating; a manager's month counts league matches only.
export const MONTH_END = [3, 8, 12, 16];
export const MONTH_NAME = ['SEPTEMBER', 'NOVEMBER', 'FEBRUARY', 'MAY'];

// ---- awards (the shelf on the phone, the awards night) --------------------------------------------
// Saved ids. The shelf keeps [kind, season, round, a]: `a` is the kind's own number (below).
export const AWARD = {
  POTM: 1,       // a pro's player of the month. a: the month 0..3
  MOTM: 2,       // manager of the month. a: the month
  BOOT: 3,       // the golden boot, his own (a pro). a: his goals
  BEST: 4,       // player of the season, his own (a pro). a: his average rating, tenths
  YOUNG: 5,      // young player of the season, his own (a pro). a: his average rating, tenths
  MOTS: 6,       // manager of the season. a: the final position
  BALL: 7,       // a hat-trick's match ball (a pro). a: the opponent's club id
  GOALS: 8,      // career goals (a pro). a: 10, 25, 50, 75 or 100
  APPS: 9,       // career matches (a pro). a: 25, 50 or 100
  WINS: 10,      // career wins (a manager). a: 10, 25 or 50
  LEAGUE: 11,    // the league title. a: the points
  CUP: 12,       // the cup. a: the beaten finalist's club id
};
export const AWARD_N = 13;
export const SHELF_MAX = 40;
// The awards night's categories, in the order they are given out.
export const NIGHT_CATS = [AWARD.BOOT, AWARD.YOUNG, AWARD.MOTS, AWARD.BEST];
// Seconds: the opening, the nominees before the envelope, the envelope before the winner.
export const NIGHT = { OPEN: 2.6, NOMS: 3.2, ROLL: 1.8 };

// ---- scenes (each plays once, except SIGNING and OFFICE: once per club) ----------------------------
export const SCENE = { SIGNING: 1, OFFICE: 2, BUS: 3, GOAL: 4, HAT: 5, TUNNEL: 6, TROPHY: 7, FAREWELL: 8, RIVAL: 9 };
export const SCENE_N = 10;            // ids are 1..SCENE_N - 1
export const SCENE_NAME = ['', 'signing', 'office', 'bus', 'goal', 'hat', 'tunnel', 'trophy', 'farewell', 'rival'];

// ---- front pages: the picture a page asks for (src/career/page_draw.js draws each) ------------------
// RIVALS: the two of them head to head (the page's ctx.rival has the other one). AWARD: an award on
// its stand, in the spotlight.
export const PHOTO = { CELEBRATE: 1, TROPHY: 2, SIGNING: 3, DEJECTED: 4, BALL: 5, HANDSHAKE: 6, CROWD: 7, RIVALS: 8, AWARD: 9 };
export const PHOTO_N = 10;

// ---- limits of the saved lists ------------------------------------------------------------------------
export const INBOX_MAX = 30;          // messages kept (the oldest drop off)
export const BOOK_MAX = 24;           // front pages kept in the scrapbook
export const QUEUE_MAX = 6;           // scenes / pages / an awards night waiting to be shown
export const ARGS = 4;                // ints stored with a message / page / scene (-1: unused)
export const ARG_MAX = 9999;
export const ID_MAX = 999;            // message ids 1..999; page kinds 1..99
export const PAGE_MAX = 99;
