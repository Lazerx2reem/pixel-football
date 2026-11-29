# Phase 4: career extras (save format v2) (build spec)

Built AFTER Phase 3 (co-op, tournament, training) is verified. Read `ROADMAP.md` first: its
"Working rules" apply. Where this spec and the roadmap's Phase 4 notes differ, this spec wins.
This spec fixes the design decisions; the builder reads the career code
(src/career/flow.js, save.js, model.js, schedule.js, ui.js, screens.js, data.js) and fills in
the code-level detail. Write any extra decisions you take into a short "Decisions taken" list
at the end of this file.

The user has no saved career, but old (v1) saves must still load and upgrade.

## 0. Ground rules
- **Career layer only.** The match engine (src/sim/*) is not touched. Fingerprints (49 + the
  Phase 3 cases) and `sim_matches` stay identical.
- **Determinism.** Every random draw goes through `withRng` (flow.js ~54) with the career
  `rng`; no Math.random. The same seed and the same choices always give the same career.
- **Constants** in one exported block (e.g. `EXTRAS` in flow.js or a new `src/career/extras.js`
  if flow.js gets too big; a new file goes into the sw.js precache).
- **Calibration.** `npm run calibrate` must pass. Injuries and bans weaken squads a little, so
  a small, intentional retune of the bands or the new constants is allowed: say exactly what
  changed and why in the report.

## 1. Injuries
- After each round (where `playRound` applies fitness today), each player who played that round
  (every club, CPU too) has a chance of injury: base `injBase` (~1.5% per match), rising as
  fitness falls below `TIRED` (70) up to ~4x at fitness 40. An injured player misses 1-4 rounds
  (weighted towards 1-2). `p.inj` = rounds left (0 = fit); it counts down each round, including
  cup-only rounds where his club does not play (one round = one step of `state.round`).
- Injured players heal over the summer break (set to 0 at `nextSeason`).
- **The pro (player career mode, `state.proId`) is never injured or banned**: the user would
  lose their matches. Keep it simple and say so on no screen.

## 2. Suspensions (bookings)
- The engine has no fouls, so bookings are drawn in the career layer after each round from each
  player's tackles that match (pstat TACKLES via the summary, for played and simulated games):
  each tackle has a small chance `bookPerTackle` (~4%) of a yellow; a rare straight red
  (`redPerMatch` ~0.3% per player per match, only if he made a tackle).
- `p.book` = yellows this season; on reaching 3 -> `p.ban = 1` and `p.book = 0`. A red ->
  `p.ban = 2`. Bans count down like injuries (only rounds his club plays count for bans, so a
  ban is served in matches). Bookings reset at `nextSeason`; bans carry over.
- The pro is exempt (as above).

## 3. Who can play
- A player with `inj > 0` or `ban > 0` is **unavailable**. He is left out of `pickFive`,
  `rotatedLineup`, `repair` and `buildSpec` (CPU and user), and `swapLineup` refuses to put him
  in the five with the reason `INJURED` or `SUSPENDED` (shown like the other refusals).
- If the user's saved line-up holds an unavailable player when a match is built, the auto-pick
  replaces him for that match (manager mode, auto-rotate on or off) and a news line says so.
- A club always fields 5: if fewer than 5 are available (rare), the least-injured available
  rule is: take unavailable players back in order of fewest rounds left (never a GK rule
  break; mirror `repair`'s keeper handling). Test this edge case.

## 4. Contracts (manager mode only)
- `p.con` = seasons left on the contract, 1-4 (new players: seeded 1-4; youth prospects 3;
  players bought: 2-4).
- At the end of a season (in `endSeason`/the review, before `nextSeason` ages players):
  `con` falls by 1. Players reaching 0:
  - **CPU clubs** renew automatically (2-3 seasons), no money moves.
  - **User's club**: a RENEWALS step in the season review lists them with a fee
    (`renewFee` = a fraction of `val`, e.g. 15%, rounded like other money). The user chooses
    RENEW (pays, `con` = 2-3) or RELEASE (he becomes a free agent: `club = -1`, the existing
    free-agent path) for each. Cannot renew without the budget. A club must keep at least the
    minimum squad (and a keeper): releasing below it is refused with a clear reason.
- The fee is recorded in a new `ledger.fees`.
- In player career mode, contracts exist on players (so the data is uniform) but CPU clubs
  renew all; no renewal screen.

## 5. Youth academy (manager mode only)
- `state.academy = { level: 1..3, prospects: [] }`.
- At the end of each season (with the review), the academy offers **3 prospects** built with
  `youth()` (age 16-17), potential higher with level (level 1: pot ~55-70, 2: ~60-78, 3:
  ~66-86, by seeded draw). Potential is shown as 1-5 stars (pot bands), current overall as now.
  The user may PROMOTE ONE (he joins the squad on a 3-season contract; refused if the squad is
  full) or none. Unchosen prospects are gone.
- **Upgrade**: on the academy screen, UPGRADE costs `academyCost[level]` (e.g. 150k to level 2,
  300k to level 3; tune to the budget scale in data.js) and is recorded in `ledger.academy`.
  Upgrades take effect for the next intake.
- Where: a new `ACADEMY` entry in the manager hub (career/ui.js + screens.js), 400x225,
  palette-exact, no overlap (frame_check).

## 6. Money invariant
`start + gate + tin - tout - fees - academy = budget` everywhere it is checked today
(career_test.mjs ~114-119, save.js ~283-288 and the review fields). The season review shows
the two new lines (RENEWALS, ACADEMY).

## 7. Save v2
- Storage key unchanged (`floodlight-fives.career.v1`); the stored object's `v` becomes **2**.
- New fields: on each player `inj`, `ban`, `book`, `con`; `ledger.fees`, `ledger.academy`;
  `state.academy`; the review gets its new fields (if any) and the pending renewals/prospects
  state needed to resume mid-review after a reload.
- `decode` upgrades a v1 save by filling defaults **before** the strict check: `inj 0`, `ban 0`,
  `book 0`, `con` a deterministic 1-4 from the player id (no rng use, so loading never changes
  the rng), fees/academy 0, `academy { level 1, prospects [] }`. Then `v = 2`. A v2 save is
  checked strictly (new keys in `PKEYS`, `TOP`, `checkPlayer`, `check()`; `blankState` writes
  v2). Anything else still fails to `null` without throwing.

## 8. Screens
- Squad screen: an `INJ n` / `BAN n` tag (palette colours, e.g. red/yellow) on unavailable
  players and the contract years (`CON n`) in manager mode, without overlap at 400x225.
- Round report: injury and suspension news lines ("J. SMITH INJURED - 2 ROUNDS",
  "K. JONES SUSPENDED - 1 MATCH"), user's club only (keep the news list's NEWS_MAX/NEWS_LEN).
- Season review: RENEWALS step, then ACADEMY intake, then the existing flow. ENTER/ESC flows as
  in the rest of career; the pause/reload recovery must not lose a pending choice.
- Footer help lines as elsewhere.

## 9. Records
Nothing new required. Optional: no new achievement (keep the count at whatever Phase 3 leaves).

## 10. Tests
- `tools/career_test.mjs`: injuries happen at the expected rate over many seasons and heal;
  bans from 3 bookings and reds, served in matches; unavailable players never in any line-up
  or spec (CPU and user, over many seeded seasons); the 5-available edge case; contracts tick
  down, CPU renews, user renew/release with fees and refusals; academy intake (3, stars by
  level), promote one, upgrade cost; the money invariant every round of many seasons; the pro
  is never injured/banned; determinism (same seed + choices -> same state); **v1 -> v2
  upgrade** (a stored v1 save loads, upgrades, re-encodes as v2, rng untouched); new mutation
  cases for the strict check (update the 'save-reject' count message).
- `npm run calibrate`: passes (report any retune).
- `tools/playtest_career.mjs` (8139): squad tags, a refused swap of an injured player, the
  renewals and academy steps of a season review, the academy upgrade, frame_check/palette on
  each new screen; screenshots.
- All other suites still pass; fingerprints identical. sw.js VERSION bump (and new files).
  README: a short career section on injuries, bans, contracts and the academy.

## Decisions taken (builder)
- **Constants** live in a new `src/career/extras.js` (`EXTRAS`, precached in sw.js v11):
  injBase 1.5%, x4 at fitness 40 (linear from 70), durations 1/2/3/4 rounds weighted
  40/30/20/10%; bookPerTackle 4% (at most one yellow a match), redPerMatch 0.3% (only with
  a tackle); renewFee 15% of value (min $1K); academy upgrades $150K (to 2) and $300K (to 3).
- **Injury chance uses the fitness at kick-off** (before the match's fitness loss), so a
  player sent out tired is the one at risk.
- **Order after a round:** injuries count down for everyone, bans for players whose club
  played; then the round's new injuries and bookings are drawn (fixture order, engine slot
  order), so a new `inj n` means exactly n rounds missed.
- **The cover is per match, not stored:** an unavailable starter in the user's saved five
  is replaced only in that match's spec (best available bench player for the slot, the
  `repair` rules), with a report line "X INJURED - Y PLAYS"; the stored line-up keeps him,
  so he is back in the five when fit. `pickBest` / CPU `autoPick` leave him out outright.
- **`bestFive` / `bestStrength` ignore injuries and bans** (as they ignore fitness): board
  objectives, strength ranks and offers measure the squad, not this week's five. (It is
  also what the teams module calls.)
- **Fewer than five available:** the unavailable come back by fewest rounds out (the larger
  of inj and ban), then id. With no available keeper an available outfielder goes in goal
  (as `repair` does without a keeper); an unavailable keeper is not brought back for that.
- **Swaps:** `swapLineup` refuses only a player coming in from the bench (INJURED /
  SUSPENDED); two starters may still trade places. The UI checks first (`checkSwap`) and
  says "J. SMITH IS INJURED" before any out-of-position question.
- **Contracts:** world players get `initialCon(seed, id)` (a hash, 1-4: no rng draw, so the
  world is generated exactly as before); youth (academy replacements, backfill, prospects)
  3; every transfer into a club (CPU or user, bids, backfill from the free agents, the pro's
  move) draws 2-4. Contracts tick only at clubs, after development and ageing and before
  retirements, so the academy replacements start on fresh ones. Free agents keep theirs.
- **Undecided renewals** at `nextSeason`: each leaves as a free agent while the squad can
  lose him, else stays one season for free (news line). A manager taking a new job leaves
  them to the old club, which renews them like a CPU club. `nextSeason` never refuses, so
  `offerStrengths` still works on copies.
- **Review order (manager, seasons 1-4):** RENEWALS, ACADEMY, then table, awards, dev,
  retired, offers (as the spec reads). Both pages always show (empty states say so).
  Decisions apply at once and are saved, so a reload resumes with only the undecided ones.
- **Review money:** no duplicate review fields; the review's RENEWALS and ACADEMY lines read
  `ledger.fees` / `ledger.academy`, and the review invariant is
  `budgetStart + gate + budgetDelta + transfersIn - transfersOut - fees - academy = budget`.
- **Prospects** are real players with `club -2` (outside every squad) listed in
  `state.academy.prospects`; the unchosen ones stay in `players` as club -2, like retired
  players. Positions GK 1/7, DF 3/7, FW 3/7; overall from the club base (min of base-15+-3
  and pot-6). Stars: <60 one, 60-67 two, 68-74 three, 75-81 four, 82+ five.
- **Academy upgrades** only during the season (hub ACADEMY), not in the review; the level
  belongs to the manager and moves with him to a new job. Pro careers keep level 1.
- **Report news** is capped at 16 lines (`REPORT_NEWS_MAX`, the validator's old limit).
  Yellow cards alone make no news; bans and injuries of the user's club do.
- **Save v2:** `upgradeV1` requires the exact v1 key sets (a v1 save carrying any v2 field is
  rejected). The validator also checks: the pro has inj/ban/book 0; every club player has
  con >= 1 unless he is in `review.renewals` (con 0, user's club, manager, season < 5);
  prospects only in a manager review before season 5; academy level 1 in pro careers.
- **Calibration:** `npm run calibrate` is engine-only (synthetic teams), so no retune.
- **Tests:** `node tools/career_test.mjs --extras` runs only the five Phase 4 checks.
  playtest_extras' LEAGUE CHAMPIONS / CUP WINNERS career seed moved 9101 -> 9104 (the
  careers changed with the new draws; 9101 no longer wins both).
