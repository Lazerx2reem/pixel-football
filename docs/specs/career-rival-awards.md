# Career story, part two: the rival and the awards

The user saw the phone, the scenes and the front pages (`docs/specs/career-story.md`, v34.1) and
asked for the next two ideas of the shortlist: "build the rival and award nights".

1. **A named rival.** Somebody to measure the career against: he texts, he turns up at the big
   fixtures, he races the pro for the goals, and he may end up in the same dressing room.
2. **Awards.** An awards night at the end of every season (nominees, an envelope, a speech to
   choose), and smaller awards on the way: player of the month, the hat-trick's match ball, the
   50th goal. Everything won stays on a shelf.

This document adds to `career-story.md`: its rules, its contract and its ownership rules all
stand. Read that one first.

## What must not change

- **A career's results.** Nothing here draws from `state.rng` or changes a player, a club, a
  fixture or a transfer. The rival is somebody who is already in the world; the story only reads
  him. A career has the same matches with or without all this (`tools/story_test.mjs` checks it).
- **The match engine**: `node tools/sim_fingerprint.mjs` stays 73/73.
- **Saves.** `SAVE_V` stays 2. `state.story` goes from `v: 1` to `v: 2`: a v1 story (v34.1 is
  live, so real saves hold one) is filled up to v2 before the strict check, the same way a save
  with no story gets one. Nothing of a v1 story is lost. The validator stays strict: ints only,
  every list bounded.
- **Everything already written.** No id, fact, scene or page of part one changes meaning. New
  facts are added at the end of `FACTS0`; they are neutral where they do not apply, so every
  existing catalogue entry behaves as before.

## The rival

### Who he is

- **A pro's rival** is a player of another club, picked when the career starts (or when an older
  save first gets this feature): an outfield player in the pro's own position (a forward for a
  forward, a defender for a defender), the nearest to him in age (then the better one, then a
  hash of the seed). He is a real player of the world: his goals, his club and his moves are
  whatever the career's simulation makes them.
- **A manager's rival** is the manager of another club: the club nearest to his own in stars (then
  in `base`; then a hash of the seed). The eight clubs' managers are named in
  `story_defs.js` (`BOSS`); the user is his own club's manager.
- **He is fixed for the career.** If a pro's rival ends up with no club, the facts about his club
  go neutral (`rivalClub` -1) and the catalogue stays quiet about it. If he ever leaves the world
  altogether, the rivalry is over: `rivalOn` goes false for good.
- **The rivalry begins on the career's third round** (`abs >= 2`; for an older save: on the next
  round it plays). That event has `rivalIntro`; from it on `rivalOn` is true. Until then every
  rival fact is neutral.
- **He may become a team-mate** (his transfer, or the pro's move): `rivalMate`, with
  `rivalJoined` on the event that notices it. Nothing forces it. A team-mate rival still races
  the pro (`race`), but there is no fixture against him (`vsRival`, `rivalNext` are false).

### The facts (in `FACTS0`, each with its meaning)

`rivalOn rivalIntro rival rivalClub rivalStars rivalMate rivalJoined rivalMoved rivalPos rivalGap
above vsRival nextOpp rivalNext derbies derbyWins` (both careers); `rvAge rvOvr rvGoals rvRating
rvSGoals rvSApps rvCGoals race raceRat` (a pro's); `rvRes` (a manager's); on `review`:
`beatRival rvBoot rvBest rivalFinal`.

`nextOpp` is filled whether or not there is a rival.

### His name

`world(state)` gains: `rival` (`'J. ROWE'`; a manager's rival: `'R. PELLOW'`), `rivalFirst`,
`rivalSur`, `rivalLook` (a `LOOKS` index), `rivalClubNow` (a club id or -1), and for any club
`boss(c)` (`'L. HARGREAVE'`) and `bossSur(c)`. Text is built from these and from `club(c)`: the
rival is never an arg. Budgets: `rival` and `boss(c)` are at most 12 characters, `rivalSur` and
`bossSur(c)` at most 9.

A message `from: SENDER.RIVAL` shows his face and `<name> - YOUR RIVAL` (a manager's rival:
`<name> - <his club's code>`). Its `when` must need `f.rivalOn` (the lint checks).

### Scene: THE RIVAL (`SCENE.RIVAL`, 9)

Plays once a career, between KICK OFF and the match, before the first match against the rival's
club that the user **plays** after the rivalry began (`preMatch`; THE TUNNEL and THE BUS go first
if they are due, and this one waits for the next such match). Its args: `[the opponent, the
rival's player id or -1]`. About 9 seconds: the two of them, face to face (a pro and the rival
player; a manager and the rival manager), their clubs' colours, their numbers side by side.
`sceneCtx` gains `ctx.rival` (below) so a scene can draw him.

## The awards

### The month

A month ends after rounds 3, 8, 12 and 16 (`MONTH_END`; their names: `MONTH_NAME`). The engine
keeps the month's totals and, on the round that closes it, sets `monthEnd`, `month` and:

- a pro: `mApps`, `mGoals`, `mRating`, and `potm` when he is the player of the month (at least 3
  matches, an average of 7.5 or more, and for a forward 2 goals or more);
- a manager: `mPlayed`, `mPts` (league matches only), and `bossMonth` when he is the manager of
  the month (at least 3 league matches at 2.3 points a match or better).

`monthly` counts the monthly awards of the career.

### Milestones

`goalMark` (a pro's 10th, 25th, 50th, 75th, 100th career goal came in this match), `appMark` (his
25th, 50th, 100th match), `winMark` and `wins` (a manager's 10th, 25th, 50th win).

### The shelf

Everything won is kept: `state.story.shelf`, a list of `[kind, season, round, a]`, at most
`SHELF_MAX`, the oldest dropped first. The engine adds a row when the thing happens (whatever the
phone does): `POTM`, `MOTM`, `BALL` (every hat-trick, played or simulated), `GOALS`, `APPS`,
`WINS`, `LEAGUE`, `CUP`, and at the awards night `BOOT`, `BEST`, `YOUNG` (a pro's own) and `MOTS`
(a manager's own). `AWARD` in `story_defs.js` says what `a` is for each kind. The phone shows the
shelf as a third tab, **AWARDS**; a row's words come from `awards.js` `awardLine(k, a, w)`.

### The awards night

At every season's end, in both careers, after the last round's own scene and front page and
before the season review: a beat of a new kind, `night`.

**Categories** (`NIGHT_CATS`, in this order): THE GOLDEN BOOT, YOUNG PLAYER OF THE SEASON, MANAGER
OF THE SEASON, PLAYER OF THE SEASON. Each has up to three nominees and a winner, worked out from
the season that just ended by fixed rules (no randomness; ties by the rules of `flow.js`
`awards()`, then the lower id):

- BOOT: the league's three top scorers. The winner is the season record's `topScorer`.
- BEST: the three best average ratings among those with enough matches (the threshold of
  `awards()`). The winner is the season record's `best`.
- YOUNG: the same, among players aged 21 or under on the season's last match day.
- MOTS: the clubs ordered by how far they finished above where their stars rank them (then the
  higher finish, then the lower club id): the first three, the first wins. A nominee is that
  club's manager (`BOSS`); the user's own club in a manager's career is the user (`'YOU'`).

**The view** (`night(state)`; also carried by the beat):

```js
NightView = {
  season,
  cats: [{
    k,                    // an AWARD kind (NIGHT_CATS)
    title,                // awards.js CAT_TITLE[k]
    noms: [{              // 1..3, in the order they are shown (a hash decides where the winner stands)
      pid,                // the player (-1: a manager)
      club,               // his club
      name,               // 'J. ROWE'; a manager: 'L. HARGREAVE'; the user as a manager: 'YOU'
      line,               // <= TEXT.NOM: '19 GOALS IN 14', 'AVERAGE 7.8 IN 15', 'FINISHED 2ND'
      look,               // a LOOKS index
      me,                 // the user himself (the pro; the manager)
      ours,               // of the user's club
    }],
    win,                  // the winner's index in noms
    me, ours,             // the winner is the user himself / of the user's club
  }],
  speech: null | {        // set when the user himself won at least one category
    k,                    // the award it is for: the last he won in NIGHT_CATS order
    options: [{ t, fx, ok, why }],   // three (awards.js SPEECH[k]); ok / why as a reply's
    pick,                 // -1 until given, then 0..2
    say,                  // what the room did ('' until given)
    fx,                   // the effects applied ([] until given)
  },
}
```

`night(state)` is null outside a season review. **A speech** is given once (`speak(state, pick)`,
`canSpeak`); its effects are applied like a reply's, except that a speech's XP is **outside** the
phone's season cap. Leaving the night without a speech gives none: the chance is gone when the
beat is dropped.

**How the night runs** (the screen; `at` is what it tells the drawing):

```js
at = { part, cat, t, pick }
// part: 'open' | 'noms' | 'roll' | 'win' | 'speech' | 'said'
// cat:  the category's index in view.cats (noms, roll, win), else -1
// t:    seconds since this part began
// pick: the speech under the cursor (speech) or the one given (said), else -1
```

- `open` for `NIGHT.OPEN` seconds (or OK); then for each category `noms` for `NIGHT.NOMS` seconds
  (or OK), `roll` for `NIGHT.ROLL` seconds (or OK), `win` until OK.
- After the last category, when a speech is owed: `speech` (UP / DOWN, OK gives it; BACK gives
  none and ends the night), then `said` until OK.
- BACK before that: straight to `speech` when one is owed, else the night ends.
- The cast is painted (`nightCast(view, cat, ctx)` through the `paint` callback, as a scene's)
  at the opening and whenever the category changes; `cat` -1 is the opening and the speech.

**Facts on `review`:** `young`, `mots`, `noms`, `mine`, `speech` (with `boot` and `best` from
part one). They describe the same night the view shows.

## The engine (`src/career/story.js`, `save.js`, `flow.js`)

- **`state.story` v2** adds (ints only; the exact fields are the engine's, documented in the
  header of `story.js`, each one checked in `save.js`): the rival (a pro's: his player id; a
  manager's: the club), what the rival facts need remembered (begun or not, his last club, the
  derbies and wins), the month's totals, the career's counters (monthly awards, a manager's wins),
  the shelf, and the season a speech was last given.
- **v1 to v2**: before the strict check, as for a save with no story. `seen` grows with
  `SCENE_N`; `QUEUE_MAX` is now 6.
- **New API** (same style as part one's):

  ```
  shelf(state) -> [{ k, a, season, round, label, text }]   the newest first
  night(state) -> NightView | null
  canSpeak(state, pick) -> { ok, why }
  speak(state, pick) -> { ok, why, fx, say }
  nextBeat(state) may now return { kind: 'night', night: NightView }
  preMatch(state) may now return THE RIVAL
  world(state): rival, rivalFirst, rivalSur, rivalLook, rivalClubNow, boss(c), bossSur(c)
  inbox(state): a RIVAL message's name and look
  ```
- The four new catalogues join the three of part one. A `night` beat that can no longer be shown
  (the review is over) is passed over like a page that cannot.

## The screens (`story_ui.js`, `story_screens.js`, `ui.js`, `screens.js`)

- **The phone** gets a third tab, **AWARDS**: the shelf, newest first: a small picture of the
  award, its line, when (`S2 L7`). Empty: a line saying so.
- **`night`**: the awards night, run as above; its picture is `night_draw.js`
  `drawNight(r, view, at, t, ctx)` (t: seconds since the night opened; ctx: `sceneCtx(state)`),
  with the footer's hints over it as on a scene. The speech rows and their effects are the
  screen's own (like a message's replies). Every change is saved at once (a speech given, the
  beat dropped).
- **THE RIVAL** plays through the same path as THE TUNNEL.
- **A front page's ctx** gains `rival`: `{ look (a LOOKS entry), kit, club }` or null (from
  `world(state)`), for the `RIVALS` photo.
- A message from the rival looks like any other (the engine gives the name and the face).

## The words and the drawing of the night (`awards.js`, `night_draw.js`)

- `awards.js` exports `SPEECH` (by `NIGHT_CATS` kind: three `{ t, say, fx }`), `CAT_TITLE` and
  `awardLine(k, a, w)`; the lint checks them (`node tools/story_lint.mjs night`). It may export
  more for `night_draw.js` (the host's lines).
- `night_draw.js` exports `nightCast(view, cat, ctx)` and `drawNight(r, view, at, t, ctx)`: the
  whole 400x225 view, palette-exact, built from the scene kit (`K` of `scenes.js`): a hall, a
  stage, the host at the microphone, the nominees with their names and lines, the envelope, the
  winner in the light (and the room on its feet when the winner is `me` or `ours`), the speech.
  The bottom band (y >= 206) is the screen's footer. `tools/night_look.mjs` renders it to PNGs
  (as `tools/scene_look.mjs` does a scene).

## Catalogues

| file | ids | mode | what |
|---|---|---|---|
| `src/career/msgs_rival.js` | 400..449 | player | the pro's rival: his own texts above all, and what Mum, the agent, the gaffer, the mates and the paper say about him |
| `src/career/msgs_rival_mgr.js` | 450..499 | manager | the rival manager: his texts, and what the chairman, the fans and the paper say |
| `src/career/msgs_awards.js` | 500..549 | player | the month, the milestones, the awards night |
| `src/career/msgs_awards_mgr.js` | 550..599 | manager | the same for a manager |
| `src/career/pages.js` | k 28.. | | new front pages for both ideas; photos `RIVALS` and `AWARD` |

**The rival's voice.** A rival, not a villain: cocky, funny, quick to needle and quick to admit a
good goal. It warms over the seasons (by season 4 they are nearly friends, and say so only by
accident). Never nasty, never about anything but football. A manager's rival is an old hand who
plays mind games through the phone and the paper.

## Who owns which file

| owner | files |
|---|---|
| orchestrator | this spec, `src/career/story_defs.js`, `tools/story_lint.mjs`, `sw.js`, `README.md`, `ROADMAP.md`, `package.json`, `tools/playtest_career.mjs` |
| engine | `src/career/story.js`, `src/career/save.js`, `src/career/flow.js`, `tools/story_test.mjs`, `tools/career_test.mjs` |
| screens | `src/career/story_ui.js`, `src/career/story_screens.js`, `src/career/ui.js`, `src/career/screens.js`, `tools/story_ui_test.mjs` |
| night | `src/career/awards.js`, `src/career/night_draw.js`, `tools/night_look.mjs` |
| rival scene and pages | `src/career/scene_rival.js`, `src/career/scenes.js` (the registry line and `ctx.rival`), `src/career/pages.js`, `src/career/page_draw.js`, `tools/scene_look.mjs`, `tools/page_look.mjs` |
| rival messages | `src/career/msgs_rival.js`, `src/career/msgs_rival_mgr.js` |
| awards messages | `src/career/msgs_awards.js`, `src/career/msgs_awards_mgr.js` |

`ctx.rival` (from `sceneCtx`): `{ name, sur, look (a LOOKS entry), club (as ctx.to: the club's
kit and names; null without a club), boss (true: a manager), goals, cGoals, apps, age }` or null.

## Checks

- `node tools/story_lint.mjs`: all nine catalogues and the night's words.
- `node tools/story_test.mjs`: part one's checks, and: the rival is picked the same way every
  time and never changes a result; his facts through whole careers in both modes; the intro once;
  the months and the milestones; the shelf; the night's view against the season record; a speech
  once; v1 stories and story-less saves load and play on; junk is refused.
- `node tools/story_ui_test.mjs`: the AWARDS tab, the night from the opening to a speech and to a
  skipped one, THE RIVAL before a match, clean layout.
- Unchanged and still passing: `test:career`, `test:career-control`, `test:teams`,
  `node tools/sim_fingerprint.mjs`.
- One short browser look at the end (the orchestrator), `test:career-ui` before any push.

## As built (31 Dec): where it differs from, or adds to, the above

- **Rounds are counted from 0 in `MONTH_END`** (as `f.round` is): a month ends after the 4th, 9th,
  13th and 17th rounds of the season.
- **The saved story, v2** (`story.js` header has the exact shapes): `rival`, `ron` (0 not begun, 1
  on, 2 over), `rclub`, `rmate`, `derby` `[matches, wins]`, `month`, `monthly`, `wins`, `shelf`,
  `speech` `[season, pick, kind, amount, kind, amount]`, `nclub` (the nominees' clubs on the last
  match day, kept so the night still knows them after the summer's releases). A night beat is a
  row of kind 3 in `beats`.
- **The rival.** If the man picked has no club or is already a team-mate when the rivalry should
  begin, he is picked again (and again the next round if nobody fits). A pro's rival who retires
  ends the rivalry for good (`ron` 2); his name stays on the old messages. A manager who takes
  the rival's own club swaps with him: the rival goes to the club the user left, and `boss(c)` /
  `bossSur(c)` follow (the man is `BOSS[story.rival]`, his club `story.rclub`).
- **Older saves:** a manager's wins count from the season the save was upgraded in; the month
  under way is partial; the shelf starts empty.
- **The night.** Empty categories are left out. The young player's limit is 21 by his age during
  the season. The speech is for the last award the user won in `NIGHT_CATS` order, and only
  while the night's beat is waiting. The hint (`ENTER - NEXT   ESC - TO THE END`) is in the
  footer, not the corner (it covered long titles). OK is ignored for the first half second of
  each part except the envelope.
- **A manager's speech pays in budget only**: squad fitness given at a season's end does nothing
  (the summer puts everybody back to 100).
- **The last review of a career** sends every `big` message that fits (3 at most, the heaviest
  first, one a sender) so that the farewells do not push each other out. Every other event still
  sends one message at most.
- **No `speech` front page**: the awards pages (k 38, 39, 42, 43, 44) and part one's k 19 and k 20
  cover every award the user can win.
- **`night_draw.js` draws its own people** (the scene kit's actors read a cast that only
  `drawScene` sets): the head boxes `HEAD24` / `HEAD16` are copied from `scenes.js` and must be
  changed in both.
- **Known and left:** a nominee with no club on the season's last match day would be drawn in
  club 0's colours (never seen in 140 nights); a fitness reply to a monthly award that arrives
  on the season's last round does nothing either.
