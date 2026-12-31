# Career story: the phone, the milestone scenes and the front pages

The user played a pro career and said: "it feels very repetitive with just games after games, I
want there to be like cutscenes, awards, messages to reply to". From the research shortlist
(ROADMAP, "Career: the user's play-test feedback") they picked the first two ideas:

1. **The phone.** Messages written from what just happened, each with two replies, some of which
   come back weeks later.
2. **Milestone scenes and front pages.** Short pixel scenes that each play once, and a newspaper
   page for the big days, kept in a scrapbook.

Both careers get them (a pro's and a manager's); the pro's is the one the user plays, so it comes
first whenever there is a choice.

## Rules (from what players of other career modes like and dislike)

- **Rare.** A message after about one match in two or three, never every match. At most one
  message, one scene and one front page after a round.
- **No repeats.** A message is sent once in a career (a few once a season). A scene plays once.
- **Written from what happened**: the goal, the red-hot run, the drought, the cup tie.
- **One screen, under 20 seconds, always skippable.** Nothing blocks the next match. No message has
  to be answered.
- **Real but small trade-offs.** A reply may give a little XP, cost or earn money, or be a bet on
  the next matches. **No meter that decays**, nothing to keep topped up.
- **Never a scripted result.** The story reads the matches; it never changes one.

## What must not change

- **A career's results.** The story never draws from the career stream (`state.rng`). What arrives
  is picked by a hash of `(state.seed, season, round, a salt)`. A career played with the same
  inputs has the same matches, transfers and injuries as before this feature.
- **The match engine.** No change to `src/sim/`. `node tools/sim_fingerprint.mjs` stays 73/73.
- **Old saves.** `SAVE_V` stays 2 and the key stays. A save from before the story loads: it gets an
  empty story before the strict check (as `pro.team` did). The validator stays strict: one new
  top-level key, `story`, with ints only, every list bounded.
- **Balance.** The phone's XP is capped at `XP_CAP` (30, one skill point) a season. Money amounts
  are match-day sized (tens of $K). `npm run calibrate` is not affected (it plays single matches).

## The contract

`src/career/story_defs.js` holds the ids, limits and the **facts** (`FACTS0`): every field a
catalogue entry may read, with its meaning. `tools/story_lint.mjs` checks every catalogue against
it. Catalogue code reads facts only, never the career state.

### The events

| `on` | when | match facts |
|---|---|---|
| `round` | after a round is played or simulated | set (when the club had a fixture) |
| `start` | a new career, before its first match | neutral |
| `season` | a new season has started (season 2 on) | neutral; `moved`, `from` |
| `review` | a season has ended | neutral; `finalPos`, `wonLeague`, `wonCup`, `met`, `boot`, `best`, `offers`, `last` |

### A message (`src/career/msgs_*.js`, `export const MSGS = [...]`)

```js
{
  id: 100,                  // an int in the file's range, never reused (it is saved)
  from: SENDER.MUM,         // MATE: a[0] is the player's id
  mode: 'player',           // 'player' | 'manager' (the file's)
  on: 'round',              // optional, default 'round'
  once: true,               // optional, default true: once a career. false: once a season
  big: false,               // optional. true: a milestone reaction, it arrives whatever the gap
  w: 3,                     // optional, 1..9, default 3: its weight among the entries that fit
  when: f => f.firstGoal,   // facts -> true | false
  args: f => [f.opp],       // optional: up to 4 ints kept with the message (ids, scores)
  text: (a, w) => ['...'],  // 1..3 bubbles, each <= 76 characters; w: the names (story.js world)
  replies: [                // two, or [] for a message that needs no answer
    { t: 'UP TO 26 CHARACTERS', say: 'THE ANSWER, UP TO 76', fx: [[FX.XP, 4]] },
    { t: '...', say: '...', bet: { k: BET.SCORE, n: 3, need: 2, win: { say, fx }, lose: { say, fx } } },
    // or: then: { id: 150, in: 3 }   -> the follow-up #150 arrives 3 rounds later
  ],
}
```

A **follow-up** is an entry with `follow: true`, no `when` and no `args`: it is only ever sent by
a reply's `then`, with the args of the message it follows (so a team-mate's follow-up follows a
message whose first arg is his id).

Text is capitals only (the 6x8 font: character codes 32..95), no line breaks: the phone wraps it.

### A front page (`src/career/pages.js`, `export const PAGES = [...]`)

```js
{ k: 1, mode: 'player' | 'manager' | 'both', on: 'round', once: true /* a career; default false: a season */,
  w: 8, photo: PHOTO.CELEBRATE, when: f => ..., args: f => [...],
  head: (a, w) => '<= 24', deck: (a, w) => '<= 44', body: (a, w) => ['<= 44', ...up to 3] }
```

### The engine (`src/career/story.js`)

Its API and the shapes it returns (`MessageView`, `PageView`, `Beat`, `World`) are fixed in the
header of `src/career/story.js`. Behaviour:

- **`state.story`** holds, as ints only: the inbox (newest last, at most `INBOX_MAX`; each item its
  catalogue id, when it arrived, its 4 args, the reply picked, its state, the bet's progress), the
  ids already sent (career / this season), the follow-ups due, the scenes already played, the
  queue of beats waiting to be shown (`QUEUE_MAX`), the scrapbook (`BOOK_MAX`), the round of the
  last message, the phone's XP this season, and what the facts need remembered between rounds (the
  runs of form, the pro's dry / hot run, whether the first played match has happened).
- **After each event** it builds the facts, then:
  1. settles the bets (a bet counts the user's club's matches from the round after the reply; it
     is won the moment the count is reached, lost when it can no longer be reached);
  2. on a `round` only: lets every unanswered message **lapse** (a reply must be sent before the
     next round is played; a season's last round runs the review in the same step, so the
     review and the new season never lapse anything);
  3. delivers a follow-up that is due (it counts as this round's message), unless a big message
     fits this round: then the follow-up waits a round;
  4. else picks one message: the entries of the career's mode and this event whose `when` is true
     and that have not been sent (career, or this season for `once: false`). A `big` one always
     arrives (the heaviest; ties by the hash). When two or more big ones fit (a milestone has a
     reaction from home and one from the dressing room), one runner-up is **held** with its args
     and arrives as the next round's message; it waits while a new big one goes first, and is
     dropped after 3 rounds or at the season's end. Others only when the gap since the last
     message is at least 2 or 3 rounds (the hash picks which), weighted by `w`;
  5. picks at most one front page (the highest `w` that fits, ties by the hash; `once`), puts it
     in the scrapbook and queues it. A page of `w` 8 or more always goes in; a lesser one only
     when fewer than 4 have gone in this season and the last was at least 3 rounds ago;
  6. queues at most one scene (below).
- **A reply** applies its `fx` at once (XP through the same points rule as a match's XP, up to the
  season's cap; CASH to `pro.earnings`; BUDGET to the club's budget inside the ledger's money
  invariant (in as gate money, out as fees; `story.money` keeps the phone's share of both, and the
  season review shows it as its own row, THE PHONE); FIT to every squad player), starts its bet, books its follow-up. A reply whose cost
  cannot be paid is refused (`canReply`). An answered or lapsed message cannot be answered again.
  Money never goes below zero: a lost bet takes what is there, and the view says what it took.
- **Standing facts** (who the pro is, his totals, his money, the league position, the manager's
  budget and squad) are filled on every event; only the match's own facts are neutral off `round`.
  On `review` the season's totals are those of the season that just ended.
- **Scenes** (ids in `SCENE`; `a` = their args):

  | scene | when | plays |
  |---|---|---|
  | SIGNING | a pro's new career; a pro's move to a new club | before the hub |
  | OFFICE | a manager's new career; a manager's new job | before the hub |
  | BUS | before the career's first **played** match | after KICK OFF, before the match |
  | GOAL | the pro's first career goal, in a **played** match | after the report |
  | HAT | the pro's first hat-trick, in a played match | after the report |
  | TUNNEL | before a cup final the user plays (once a career) | after KICK OFF |
  | TROPHY | the cup won, or the league won (once each a career) | after the report |
  | FAREWELL | the career's last season has ended | before the summary |

  A quick sim never plays a scene about the match (BUS, GOAL, HAT, TUNNEL); TROPHY and the
  messages and pages still come.
- **Order after a round:** the report, then the scene, then the front page, then the hub (or the
  season review). The phone is never opened for the player: the hub's PHONE row shows `1 NEW`.

### The screens (`src/career/story_ui.js`, `src/career/story_screens.js`, edits to `ui.js` / `screens.js`)

- **Hub:** a `PHONE` row (after STATS), with a blinking `n NEW` while something is unread. The row
  list must still fit above the NEWS line in both careers.
- **`phone`:** two tabs, MESSAGES and SCRAPBOOK (LEFT / RIGHT). MESSAGES lists the inbox, newest
  first: the sender's face and name, when (`S2 L7`), the first words, and a mark for unread, a bet
  that is running, won, lost, or NO REPLY. SCRAPBOOK lists the front pages: headline and when.
- **`msg`:** one message as a chat: the sender's bubbles, then the two replies as rows (UP / DOWN,
  ENTER; a reply's effect shown beside it in words: `+4 XP`, `-$20K`, `BET: 2 GOALS IN 3`), and once
  answered: your reply as a bubble on the right, the sender's answer, the bet's state, the result.
  A reply that cannot be paid for is greyed, and says why when chosen.
- **`page`:** a front page (drawn by `page_draw.js`), ENTER / ESC to go on.
- **`scene`:** a scene (drawn by `scenes.js`), with its kits painted first through the `paint`
  callback main.js passes in. Any of ENTER / ESC / a tap skips it after 0.5 s; it ends by itself.
- Every state change is saved at once (a reply, a message read, a beat shown).
- The story API is taken from `opts.story` when a test passes one in, else from `story.js`.

### A scene (`src/career/scenes.js` + one `src/career/scene_<name>.js` each)

- A scene is `{ id, len (seconds, 6..12), cast(ctx) -> kit specs, draw(r, t, ctx, K) }`: draw-only,
  the whole 400x225 view, palette-exact, the 6x8 font for its one or two caption lines.
- **Actors are the game's own player sprites**, painted for the scene (`paintKits`: the club's
  kit, the pro's look, plain clothes for people who are not players), drawn at 2x or 3x. Props
  (a bus, a desk, a sofa and a TV, a trophy, a tunnel, floodlights, confetti) are rects and the
  atlas's own sprites (the crowd, the towers, the goal, the ball, the emblem).
- No new art files, no atlas change, no sound files (the existing `sfx` blips and the whistle may
  be used by the screen that plays it).

## Who owns which file

One agent per row; nobody edits a file they do not own (ask in the report instead).

| owner | files |
|---|---|
| orchestrator | this spec, `src/career/story_defs.js`, `tools/story_lint.mjs`, `sw.js`, `README.md`, `ROADMAP.md`, `package.json`, `tools/playtest_career.mjs` |
| engine | `src/career/story.js`, `src/career/flow.js`, `src/career/save.js`, `tools/story_test.mjs`, `tools/career_test.mjs` |
| screens | `src/career/story_ui.js`, `src/career/story_screens.js`, `src/career/ui.js`, `src/career/screens.js`, `src/main.js` (the `paint` callback only), `tools/story_ui_test.mjs` |
| pro messages A | `src/career/msgs_pro_a.js` (ids 100..199: MUM, AGENT, FANS, PRESS) |
| pro messages B | `src/career/msgs_pro_b.js` (ids 200..299: BOSS, MATE, KITMAN) |
| manager messages | `src/career/msgs_mgr.js` (ids 300..399) |
| pages | `src/career/pages.js`, `src/career/page_draw.js`, `tools/page_look.mjs` |
| scene kit | `src/career/scenes.js`, `src/career/scene_signing.js`, `src/career/scene_bus.js`, `tools/scene_look.mjs`; it also creates the six placeholders below |
| scenes (second wave, after the kit) | `src/career/scene_goal.js`, `scene_hat.js`, `scene_tunnel.js`, `scene_trophy.js`, `scene_farewell.js`, `scene_office.js` |

## Checks

- `node tools/story_lint.mjs`: the catalogues against the contract.
- `node tools/story_test.mjs` (engine): the hooks through whole simulated careers in both modes
  (how often a message comes, no repeats, the caps, lapses, bets, follow-ups, effects, the money
  invariant, scenes once), determinism, that a career's results are the same as without the story,
  the save (round trip, a save from before the story, junk).
- `node tools/story_ui_test.mjs` (screens): the phone, a message, a reply, the scrapbook, a page
  and a scene through the real UI code in Node with a fake input, storage and renderer; clean
  layout (`tools/frame_check.mjs`).
- Unchanged and still passing: `npm run test:career`, `test:career-control`, `test:teams`,
  `node tools/sim_fingerprint.mjs`.
- One short browser look at the end (the orchestrator), and `test:career-ui` before any push.
