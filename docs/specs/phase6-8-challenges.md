# Phase 6.8: challenge mode (build spec)

Read `ROADMAP.md` first: its "Working rules" and the "Phase 6" section apply. Steps 1 (settings and controls), 2 (saves), 3 (career balance) and 4 (the indoor cage, opt-in `cage`) are merged. Fouls (step 5) are being built in another lane at the same time: **do not depend on them** (section 6 says what to leave ready). The spec fixes the decisions; the builder reads the code and fills in the detail. Append a short "Decisions taken" list at the end of this file.

## The user's choice
"About 12 scenarios with 1-3 stars, plus a daily challenge."

## 1. Engine option `start` (createMatch)
- `start: { score: [a, b], half: 1 | 2, time: <seconds left in that half> }`, applied before the first `setupKickoff` (src/sim/match.js ~305).
  - The score starts at `score`. The goal log stays empty (the starting goals have no scorer, minute or replay); `m.score` is what the HUD shows.
  - `half: 2` starts in the second half: sides swapped and the kick-off team set as at half time (match.js ~1548-1551), `m.half = 2`.
  - `time` sets `m.time` (`m.halfSeconds` is unchanged, so the HUD minute reads right: 45 + elapsed).
- **Off means identical:** without the option nothing changes (fingerprint 57/57 identical, sim_matches equal to the reference except us/tick). Add a fingerprint case or two with `start` after confirming that, and `--write`.
- **Down to four:** the existing `setOff(p, true)` (match.js ~328, training uses it) parks a player for the whole match; use it for "play with four". Check that a parked player never gets the human's selection, the kick-off or a restart (the training drills already rely on most of this; test it in a real match).
- No other engine change in this step.

## 2. The scenarios (about 12)
Each scenario is data in a new module (for example `src/challenge/logic.js`, pure, no DOM, runs in Node): an id, a name, a two-line brief, the clubs (from the club list, src/teams/teams.js; the human plays one of them), the difficulty, weather and time of day, the pitch (`cage`), `start`, players off, `pens` (a shoot-out if level), and the star rules. Star rules are checked against the finished match: the final score and the human side's goals, conceded, chips (`glog.chip`), the shoot-out result. **1 star** is the basic target, **2** better, **3** hard.

A starting list (the builder may adjust names, numbers and clubs to make them fun and fair, and must play-test each one by simulation; report the CPU-bot results):
1. **LATE SHOW** - 0-1 down, 75th minute: 1 a draw, 2 a win, 3 a win by two.
2. **HOLD THE LINE** - 1-0 up, 80th minute, against EXPERT: 1 a win, 2 a clean sheet, 3 score again too.
3. **DOWN TO FOUR** - 0-0 at half time, four against five: 1 a draw, 2 a win, 3 a win by two.
4. **GIANT KILLERS** - the weakest club against the strongest, HARD, a full match: 1 a draw, 2 a win, 3 a clean-sheet win.
5. **GOAL RUSH** - 0-0, two minutes left in the second half (match minutes; check the real seconds): 1 one goal, 2 two, 3 three.
6. **COMEBACK KINGS** - 0-2 down at half time: 1 a draw, 2 a win, 3 a win by two.
7. **SNOW DERBY** - SNOW, 1-1 in the 70th minute: 1 a win, 2 a win by two, 3 a win without conceding again (the final score shows that: the opponents still on 1).
8. **STORM WARNING** - RAIN (or WINDY: the weathers are separate, pick one), 0-1 down in the 80th minute: 1 a draw, 2 a win, 3 a win by two.
- Keep every rule checkable from the end state (the score, the goal log, the shoot-out), so the stars never depend on watching the match.
9. **IN THE CAGE** - the cage, against EXPERT, a full match: 1 a draw, 2 a win, 3 a win by three.
10. **CHIP SHOP** - 0-0, second half: 1 a win, 2 score a chip, 3 two chips.
11. **SPOT KICKS** - 1-1, 88th minute, `pens: true`: 1 reach the shoot-out or win, 2 win (in the match or the shoot-out), 3 win the shoot-out without missing.
12. **CLEAN HANDS** - against EXPERT, a full match: 1 a draw, 2 a clean sheet, 3 a clean-sheet win.
- **Locked or open:** all open from the start (no unlock chain); the list shows each one's best stars.
- The human plays 1 PLAYER (keyboard, pad or touch, as in a 1P match). No co-op, no 2P.

## 3. The daily challenge
- **Seeded by the UTC date** (`YYYY-MM-DD`): the same challenge for everyone on a given day, a new one at UTC midnight.
- It picks one of the scenario templates whose numbers can vary (the score, the minute, the clubs, the weather, the difficulty) and fills them from a seeded RNG (the game's own `Rng`, not `Math.random`), with a name like "DAILY - 4 DEC".
- Unlimited attempts; the best stars of the day are kept. A new day replaces the old one.
- It must be fair: never a scenario the CPU bot cannot reach 1 star in (check a range of dates by simulation).

## 4. Records and achievements
- A new records field `challenges: { stars: { <id>: 0..3 }, daily: { date: 'YYYY-MM-DD', best: 0..3 } }`, in src/records.js. Old saves load: the decoder fills the field with its default before the strict check (the existing pattern for `drills`, records.js ~204-215). The strict check refuses unknown ids, values out of range and a bad date.
- **A challenge match does not count as a match** in the records (modes, runs, clean sheets, scorers, achievements from matches): `recordFinished` (src/main.js ~788) skips `recordMatch` for a challenge and stores the stars instead (only when better).
- **One new achievement,** for example "CHALLENGER: 3 STARS IN ANY CHALLENGE" (22 in all). Update the tests that count achievements.
- Saves (step 2) export the records key as it is, so the stars travel with it; nothing to change there.

## 5. Screens (400x225 menus, palette-exact, frame_check clean)
- **EXTRAS → CHALLENGES** (remove `soon: true` from the row in src/extras/ui.js, change its help line) opens the challenge list: the DAILY first (with today's date and best), then the 12, each with its best stars. Stars are drawn as small palette sprites or the font's `*`; filled in YELLOW, empty in SLATE. The total stars somewhere (for example "STARS 17/36").
- **The brief:** the selected challenge's situation and the three star targets, then ENTER to play (the match-up details: clubs, weather, pitch).
- **In the match:** the HUD shows a short target line under the scoreboard (prebuilt, for example "WIN BY 2 FOR 3 STARS"); the pause panel's QUIT goes back to the challenge list.
- **After the match:** a result screen with the stars earned (and "NEW BEST" when it is), RETRY / BACK.
- Follow the `create*Ui({input, sfx, storage})` pattern (ROADMAP "Working rules"): a new `SCREEN` value in src/main.js, src/challenge/{logic, ui, screens}.js, the training mode as the closest example of a mode that runs its own matches (`app.training`).
- Touch: rows tap (`hitRow`), as every other menu.
- Music (step 7a, another lane): no work needed; the menus get the menu music when it merges.

## 6. Ready for fouls
Fouls (step 5) will add a FOULS setting and an engine option `fouls`. Do not use them now. Leave a clear spot where a challenge's match options are built, so a later step can add `fouls` from the setting, and a foul-based scenario can be added later as one data entry.

## 7. Tests
- **Node `test:challenge`** (tools/challenge_test.mjs): every scenario builds valid createMatch options; the star rules for each scenario from constructed end states (score, conceded, chips, a shoot-out); the daily seed (the same date twice gives the same challenge, consecutive dates vary, a range of dates are all valid); the records field (defaults for an old save, strict refusals, only better stars stored); the engine `start` option (score, half, time, sides, the kick-off team; identical when off); a CPU bot reaching at least 1 star in each scenario over a number of seeds (report the rates).
- **Browser `test:challenge-ui`** (tools/playtest_challenge.mjs, port **8163**): EXTRAS → CHALLENGES, the list and the brief, play a challenge (step the match through `window.__pf` and force the end state), the result screen with stars, the stars stored and shown in the list, RETRY, the daily, a challenge not counting in the match records; no per-frame allocation in a challenge match; frame_check on every new screen; screenshots.
- **Update the playtests that check the CHALLENGES placeholder** (grep tools/ for `COMING SOON`).
- **All existing suites pass.** Fingerprint and sim_matches as in section 1; calibrations pass.
- **sw.js:** precache the new files; **do not change VERSION** (the merge does that). README: a "Challenges" section.

## How to work (this lane)
- Work only in this worktree (`.worktrees/ui`, branch `phase6-ui`). Do not commit, do not push, do not touch the main checkout or the other worktrees.
- Other agents run browser suites at the same time. Run **every** browser suite through the shared lock script (the path is given in your task). Node suites need no lock.
- The machine is slow. Known flaky checks: "title: 60 fps" and the per-frame allocation checks; re-run once before investigating.
- Report: what you built, the decisions, every suite's result, and the screenshot paths.

## Decisions taken
- **Engine `start`** (src/sim/match.js, the end of createMatch, just before the first `setupKickoff`; nothing else in the engine changed): `{ score: [a, b], half: 1 | 2, time }` is checked strictly (whole scores 0..99, half 1 or 2, 0 < time <= the half's length; anything else throws, like the other options). Half 2 swaps the ends and kicks off with `1 - firstKick`, as stepMatch does at half time. Without the option every path is as before: the fingerprint was 57/57 identical with the change in, then two cases were appended (`start/1p/h2`, `start/1p/h1`, 59 now) and written (tools/engine_test.mjs and tools/teams_test.mjs now expect 59/59); sim_matches equals the reference except the us/tick line.
- **Scorer names with a starting score:** the HUD's scorer line (src/ui.js) and the commentary's goal line (src/commentary.js) used to need the goal log to hold the whole score; a starting score has no log entries, so they now also accept a log that is not full. For every other match the two conditions are the same (a log under 64 entries always holds the whole score).
- **The minute and the clock:** a half is 90 s for 45 minutes, so a minute is 2 s. The spec's late starts left only seconds (two minutes left = 4 s; the 88th minute = 4 s), so the minutes were moved earlier and each scenario was tuned with the CPU bot (below): LATE SHOW 65th (spec 75th), HOLD THE LINE 60th (80th), GOAL RUSH 70th (two minutes left), SNOW DERBY 60th (70th), STORM WARNING 70th (80th), SPOT KICKS 85th (88th). The brief shows the minute and the real time left ("0-1, 65TH MINUTE - 0:50 TO PLAY").
- **Star rules are cumulative** (star n needs rules 1..n) and are read from the end state alone: the final and starting scores, your chip goals (`glog.chip`, own goals left out), the shoot-out's score and your misses (`pk.taken[0] - pensScore[0]`). Rule kinds: margin n, scored n (after the start), conceded n (after the start), chips n, won (in the match or the shoot-out), pensClean. SNOW DERBY's third star became "win by 3": "a win without conceding again" was met in almost every 2-star game, so stars 2 and 3 were the same.
- **The twelve** (your club at home, engine team 0; CPU-bot rates for 1+ / 2+ / 3 stars over 60 seeds): LATE SHOW HOL v MAR ROOKIE 0-1 65' draw / win / by 2 (85 / 38 / 15%); HOLD THE LINE FEN v CAS EXPERT 1-0 60' win / clean sheet / score again (82 / 73 / 35%); DOWN TO FOUR CRG v TID EASY 0-0 at half time, 4 v 5, draw / win / by 2 (83 / 57 / 27%); GIANT KILLERS BRN v PHV HARD whole match draw / win / win to nil (38 / 15 / 8%); GOAL RUSH GUL v MRK ROOKIE 0-0 70' score 1 / 2 / 3 (83 / 35 / 5%); COMEBACK KINGS STV v OAK ROOKIE 0-2 at half time draw / win / by 2 (67 / 50 / 17%); SNOW DERBY BRK v CAS EASY SNOW DUSK 1-1 60' win / by 2 / by 3 (77 / 37 / 20%); STORM WARNING SEA v CVW EASY RAIN NIGHT 0-1 70' draw / win / by 2 (57 / 23 / 5%); IN THE CAGE MAR v BRK EXPERT cage whole match draw / win / by 3 (62 / 42 / 5%); CHIP SHOP MRK v DUN NORMAL 0-0 at half time win / with a chip / with two (88 / 57 / 22%); SPOT KICKS TID v CRG NORMAL 1-1 85' pens: shoot-out or win / win / shoot-out without a miss (98 / 40 / 5%; 55 of 60 went to penalties); CLEAN HANDS CAS v PHV EXPERT whole match draw / clean sheet / win to nil (78 / 48 / 30%). SPOT KICKS is an even match-up on purpose: against a stronger CPU club the human-side taker scores far less often than the CPU's.
- **Down to four:** player 4 (a forward; never 3, who takes every kick-off and is selected at kick-offs) sits out with the existing `setOff`. `setupKickoff` re-places every player, so `keepOff` parks him again after every `stepMatch` (main.js tick, the bot), before anything reads him. Checked in real matches: never selected, never on the ball, never the last toucher, never a restart taker, never a scorer. A challenge never combines sitting out with penalties (the shoot-out order includes player 4).
- **The daily:** five templates (behind late, ahead against EXPERT, level and needing a win, two down at half time, goals against the clock), the clubs, weather, time of day, score, minute and level drawn from the game's `Rng` seeded by the UTC date's day number. A stronger CPU club (2+ stars more: a level off; 4+: another) and, when chasing, a start in the later half of the minutes take a level off. The CPU bot reached 1 star on every one of 120 dates from 2026-12-01 (10 games each; the hardest date 20%). The daily keeps its date on the challenge object (`date`), so a daily started before midnight is stored for its own day; an older day's result never replaces a newer day's.
- **Records:** `challenges.stars` holds only the challenges with 1..3 stars (absent = none; 0 is never stored), `daily` is `{ date: '', best: 0 }` until the first daily is played. The decoder fills the field for old saves and refuses unknown ids, values out of range, a bad date, a date-less best and extra keys. `recordChallenge` stores only a better result; 3 stars unlocks CHALLENGER (the 22nd achievement, last in the list).
- **In the game:** a challenge match is a 1 PLAYER club match (`app.mode '1p'`) with `app.challenge` set (reset by every other match start), so the HUD, commentary, stats, goal replays and the touch controls work as in any 1P match. Its own pause menu (RESUME / RETRY / QUIT TO CHALLENGES; Q quits) and result panel (stars, NEW BEST!, the next target, ENTER - RETRY / ESC - BACK, the achievement toast; no stats page) come from src/challenge/ui.js. The target line is drawn before the HUD (the markers stay on top), hidden during and before a shoot-out and at full time.
- **Settings:** auto-switch follows the setting; the SHOOT-OUTS setting does not apply (only SPOT KICKS has penalties); the WEATHER setting does not apply (each challenge has its own weather, never RANDOM); the user's club edits (names, codes, line-ups) are used, and the brief shows the edited codes.
- **Ready for fouls:** `challengeOpts` (src/challenge/logic.js) is the one place a challenge's createMatch options are built; a FOULS setting adds its option there, and a foul-based scenario is one more `make({...})` entry (plus a rule kind in `met` if it needs one).
- **Small things:** the list's total (STARS n/36) counts the twelve, not the daily; `scoreLine` in src/ui.js is exported for the result panel; `ui.testDate` lets tests fix the daily's date; sw.js precaches the three new files (VERSION unchanged); frame_check treats the new screen (8) as a menu.
- **Tests:** `test:challenge` (Node, 19 checks) covers the list, the star rules (65 end states), the daily (same date same challenge, 1098 dates in range, the name), the records decoder and `recordChallenge`, the `start` option (fields, off = unchanged, bad values refused, a goal from a starting score), the player sitting out, and the CPU bot's star rates (each challenge 1+ star in at least 30% and 3 stars in at most 50% of 60 games; every daily of 120 dates reached 1 star). `test:challenge-ui` (browser, port 8163, 28 checks) plays the screens end to end. Its allocation check warms up the same way tools/playtest.mjs does: several challenge matches are stepped to full time with the human passing and shooting on the ball (the engine's pass and shot code is event code and runs unoptimised at first). It then measures DOWN TO FOUR over three windows (the best under 32 B/frame, as everywhere), and src/challenge/ must sample 0 B in all three. tools/playtest_extras.mjs's CHALLENGES check now expects the list to open instead of COMING SOON.
