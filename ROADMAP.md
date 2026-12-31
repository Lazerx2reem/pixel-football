# Floodlight Fives: roadmap and working notes

This file is the single place to pick up the roadmap after a fresh session (`/clear`). It records:
- what is done;
- what comes next, phase by phase;
- every decision the user made when asked;
- the rules each phase must follow.

The original plan was kept outside the repo, in a local plans folder. Where the two disagree, this file is newer and wins.

## Where we are (11 Dec 2026)
**Status: Phases 1-6 are DONE and verified (3-6 not play-tested yet), and pushed (4 Dec).** Phase 7.1 (online from the website through a Cloudflare relay, 5 Dec; see "Phase 7" below) is built, verified, deployed and pushed (5 Dec; live two-browser test 7/7 on the published site). Next: a play-test from two homes. **11 Dec:** online lag quick fix pushed (v25). Then, on main and NOT pushed yet: rollback netcode (7.2), and all 8 PRIORITY items (the user's play-test feedback: T for team management, support runs, 50-50 feedback, loose balls, the keeper's arrow, free kicks, defenders up and back). Full verification of main at v29 passed every suite, the fingerprint 73/73 and sim_matches. challenge's bot-daily went to 20 games a day; online's and training-ui's allocation checks failed once under load and passed on re-runs (online 83/83 twice at ~22 B/frame). Then **7.3 deterministic math** (src/sim/dmath.js: every sin/cos/exp/log/pow that feeds a match built from + - * / alone, so every browser computes the same match; the old code ended 23 of 34 test matches differently in Node and Chromium) merged at v30: every suite passed, test:xengine 5/5, the fingerprint 73/73 (rewritten) and sim_matches; online, extras and music failed once while the Mac slept and passed on a re-run with it awake. Not proven on real Safari or Firefox (not installed). Next: the user's OK to push, then their play-test. The CPU is easier now: a casual human at NORMAL has GD +1.19, was -0.18. Offer a retune after the play-test.

- **Git:** Phases 1-6 are committed and pushed. A local commit after each verified step; push only with the user's OK.
- **Current numbers:** fingerprint 73 cases (rewritten by prio 5 on top of the team AI); sw.js VERSION v30 after 7.3 (v29 prio 1/3/5, v28 the team AI), v30 on the 7.3 branch; 22 achievements; 28 test suites (29 with 7.3's test:xengine; table below).
- **Specs:** `docs/specs/` has one per feature (phase2-1..2-4, feel-1, phase3-1..3-3, phase4-career-extras, phase5-reach). The builders appended "Decisions taken" where relevant. A spec wins over the notes here.

## PRIORITY: the user's play-test feedback (11 Dec 2026)
The user asked for these to be the priority, ahead of the "Later" list. Their own words are summarised per item. Each needs a spec in docs/specs/ before it's built.

Some items change the sim (AI, loose balls, free kicks, and 4 if the keeper's pass changes). Those rewrite the fingerprint on purpose and need `calibrate:difficulty` and the fouls / subs measures re-checked. Items 1, 3 and 5 are mostly UI.

Phase 7.2 (rollback) is being built in a worktree and touches src/main.js's online paths. Build these on top of it, or merge carefully. Rollback needs the sim deterministic, which it stays.

1. **A key for team management.** The user can't find the TACTIC / SUBS controls (today only in the pause menu).
   - `T` in a match opens them, pausing as the pause menu does.
   - `T` toggles scanlines and vignette today (src/input.js UI.FX; README key table). That moves: SETTINGS only, or another key. Ask, or decide and record it.
   - Touch and gamepad need an equivalent. The README key tables and the training tutorial need updating.
   - **DONE (11 Dec, spec docs/specs/prio-1-ui.md).** `T` (UI.TEAM, was UI.FX) opens the pause menu on TACTIC (or SUBS) wherever it offers them (1P, co-op, career, cup); `T` again closes it. 2P versus and the online host: a 1.5 s toast `NO TACTICS OR SUBS IN THIS MATCH`. Pad: BACK / View (button 8). Touch: the on-screen pause button already opens the same menu. A kick-off hint `T - TACTIC AND SUBS` (pad: `BACK - ...`). The scanlines moved to the new SETTINGS row SCREEN EFFECTS (default ON, saved). README updated; the tutorial has no T step to change. test:controls and test:extras grew checks for all of it.
2. **Team-mates support the attacker.** When a team-mate carries the ball forward, the others follow and make support runs: options to pass to and someone arriving for the shot. The user: "the players should be following the striker so that they can support him as he goes for strike."
   - **DONE (items 2, 4, 7, 8 together; spec docs/specs/prio-2-team-ai.md).** While a side has the ball its carrier's mates take three roles: a runner ahead in the far channel (in the box once the carrier is in the final third), a link for the short pass, and one defender kept back as the anchor. Demo: mates level or ahead within 120 px 0.66 -> 1.09, two or more 7% -> 28%, a mate in the box 2% -> 25%, bunching 10.8% -> 10.0%. Knobs in `TEAMAI` (config.js). Engine check (x), `npm run measure:support`.
3. **Possession feedback on 50-50s.** When a contested ball is won, show clearly which team and player now has it, e.g. a short flash on the marker or a HUD tag with the player's name in the team colour.
   - **DONE (11 Dec).** src/possession.js (render side only, no sim state): on a change of side, or a loose ball won after both sides were within 14 px of it in the same frame, a 1 s plate top left (`<TEAM> BALL` and the name in the team colour) and a widening ring at his feet. Same-side passes and restarts never fire. Works on the online guest (it reads the snapshot's owner). npm test checks the tracker and the live HUD.
4. **Loose balls are collected.** When nobody has the ball, the closest player runs to it and takes it automatically:
   - CPU players, and team-mates of the human;
   - with auto-switch, control goes to that player.
   - The user: "the closest player should run to the ball and automatically get the ball". Today a loose ball can sit unclaimed.
   - **DONE.** The human side's nearest AI mate now goes whenever the human's player is not going for it (not only when 0.3 s quicker); after an auto-switch for a loose ball the new player runs to it under the AI until he has it, or the stick points away, or a button is pressed (`h.lchase`). Nearest player going: idle-pad side 80% -> 97.5%, a loose ball sits 0.19 -> 0.07 s; claimed within 1.5 s 99.5%. The keeper and the 0.6 s wait are unchanged.
5. **The keeper's distribution, shown.** When the goalkeeper has the ball:
   - an arrow shows which player he will pass to and in which direction;
   - with the power of the throw or kick as it builds and as he releases it.
   - **DONE (11 Dec), a sim change.** The keeper picks his receiver at the pickup (`keeperPlan` in ai.js, `ai.passTo` + factory field `ai.planT`), changes it only if the receiver gets marked or the lane stays risky late, and passes no sooner than 0.25 s after a pick, so the arrow shown is the pass (engine check (y): 18/18). HUD: a dotted arrow to the receiver (a 44 px arrow upfield for a hoof) and a power bar that fills to the planned strength, then shows the release strength for 0.6 s. Online: drawn on the rollback guest too (its own match; the codec saves `ai.planT`), and `T` there says NO TACTICS OR SUBS as on the host. Fingerprint and sim_reference rewritten (again on the merged 7.2 + free kicks code); calibrate:difficulty and calibrate pass on the code merged with main at 2a469d9 (before/after in the spec). sw.js v29.
6. **Free kicks: no instant restart, and no dribbling away.**
   - Today a free kick restarts at once from the spot, which can give an instant goal.
   - Add a gap between the award and the kick (the players set up, the whistle).
   - The taker's first touch must be a pass to a team-mate (or a shot, if allowed; decide in the spec), not a dribble.
   - **DONE (11 Dec, branch worktree-agent-a3dd177950ca84f33, not merged or play-tested).** Spec and decisions: docs/specs/prio-3-free-kicks.md. The free kick stays `ST.DEAD` (restart.kind 1, the clock stopped) from the foul to the kick: the call (0.5 s), then the ball placed, the taker at it, the fouling side 40 px off (`FOUL.fkDist`; a wall of two near goal, the rest marking goal-side), the taker's mates short and one behind; the whistle at 2.0 s and the line FREE KICK (- PASS OR SHOOT for a human). The taker cannot dribble: a human aims and passes or shoots (a direct shot is allowed: the spot is always outside the D, the defenders back); the CPU always passes, to the most open mate; an idle human's kick is played for him after 8 s. He cannot touch it again before someone else has. New src/sim/freekick.js, `m.fk`; sw v26. Fingerprint: 66/73 identical, the 7 cases with a free kick in them rewritten. Instant goals (`measure:fouls`, the kicking side scoring within 5 s of the kick, per 100 free kicks): CPU NORMAL 3.8 -> 2.6, club NORMAL 10.6 -> 3.5. Rollback (7.2) must save and restore `m.fk` (phase, taker, last, tx, ty): done on the 7.2 branch.
7. **Defenders push up in attack.** When their side attacks, the defenders move up with play, keeping the team compact, to support the midfielders and strikers.
   - **DONE.** The defenders' line follows the ball at slope 0.36 -> 0.55 and sits at adv 0.31 -> 0.41 while the carrier is in the other half; one defender (the anchor) stays back, deeper with a DEFENSIVE tactic.
8. **Defenders hold the back when defending.** When the other side pushes, the defenders cover the whole area behind: goal side, spread across the width, no gaps for a runner.
   - **DONE.** Runners (opponents nearer our goal than the ball) are picked up first, each by the nearest free defender, who stands goal side of where his man is going; the rest hold a zonal line goal side of the ball. All-AI sides: a free runner 21% -> 13% of defending ticks, goal side 94% -> 91-96%. Trade-off: the human's mates push up more, so on a counter they are caught upfield more often (casual-human match: goal side 86.5% -> 70%). LEVELS ROOKIE..HARD retuned so `calibrate:difficulty` keeps its bands; the human side is now stronger at NORMAL (casual bot GD -0.18 -> +0.78), and the challenges are easier for the bot; CLEAN HANDS moved to a 4-star side (FENWICK) to stay in its band; with the free kicks the other challenges are much easier for the bot too (GIANT KILLERS 1+ star 30% -> 88%), worth a look. Career manager mates (no mateDefend) pick up runners only, which keeps the career bands; career PAR re-measured. The career PAS band (PAS 85 v 70) fell to about 0 under the marking; PAS now also sets the pass pace (`KICK.pasSpeed`), back to +10.8.

## Career: the user's play-test feedback (31 Dec 2026)
The user played a player (pro) career and asked for two things.

1. **A choice before every match: play as your own player, or as the whole team.**
   - **BUILT 31 Dec, committed and pushed as `v33.3` on the user's word (with `v33.2`, the pad's stick buttons); spec `docs/specs/career-control.md`.** A pro's pre-match screen has a CONTROL row: `ONLY <J. SURNAME>` (lock mode, as before) or `THE WHOLE TEAM` (played as a manager's match: switching, the human's subs but never his own player, his player marked in yellow). LEFT / RIGHT or a tap; saved with the career (`state.pro.team`), an older save loads on his own player. Quick sims never read it. No fingerprint or PROTOCOL change (one opt-in engine option, `keep`).
   - Checks: `npm run test:career` (new check `control`; the pro careers alternate the choice), the new `npm run test:career-control` (the pre-match screen and the HUD marker through their real code in Node, 29 checks), the fingerprint 73/73 unchanged, engine, rollback 42, pad 40.
   - **Seen once in the hidden test browser (31 Dec, a one-off script, 13/13):** an older save opens on the pro, both pre-match screens palette-exact with clean layout, the choice saved at once and kept after a reload, a whole-team match with no lock, the SUBS panel refusing the pro with YOUR OWN PLAYER STAYS ON and taking a mate off, full XP at full time, no page errors; exact frames of the yellow marker and tick. The tick was made larger after that look (5 px wide). **Not played by a person yet.** The browser suite `test:career-ui` has no whole-team block yet (it passed 162/162 before the push, with `test:controls` 55/55). (The hidden test browser had gone from the Mac; it was downloaded again with the user's yes.)
   - To feel in the play-test: with the whole team the mates leave the defending to the human, exactly as in a manager's match (the script that stopped playing lost 11-0 on EASY). 1 PLAYER's helping mates (`mateDefend`) could be turned on here if it feels too passive: the user's call.
2. **More personality between matches** ("it feels very repetitive with just games after games ... cutscenes, awards, messages to reply to or who knows maybe even driving"). **Researched 31 Dec; the user picked the first two (the phone, and the milestone scenes with front pages): BUILT 31 Dec and pushed as `v34.1`, see "The career story" under the list. Then (31 Dec, after seeing the pictures: "these look amazing") they asked for 3 and 4, the rival and the awards night: BUILT 31 Dec and pushed as `v34.2` on the user's word (in one push with `v35`, the countries), see "The rival and the awards" under the list. 5 to 7 are not built.** What other games' reviews say, in short: small, funny, reactive moments are liked; the same moment on a loop, meters that need upkeep and scenes that cannot be skipped are not. The shortlist, in the order recommended:
   1. **The phone.** A message after about one match in two or three, from Mum, the agent, the boss, a team-mate or a rival, written from what just happened (a hat-trick, a red card, a drought, a derby); two replies; some come back weeks later. One small "career event" system that most of the rest plugs into.
   2. **Milestone scenes and front pages.** Ten-second pixel scenes that each play once (signing, the bus to the debut, the first goal, a cup final's tunnel), and a newspaper page for the big days, kept in a scrapbook.
   3. **A named rival.** Same age, another club; texts, turns up at key fixtures, races the pro for top scorer; may join his club later.
   4. **Awards night, and awards between trophies.** Nominees, an envelope, a choice of speech; player of the month, hat-trick balls, the 50th goal.
   5. **Something to spend the wages on.** A room that fills up (poster, console, dog, a bigger flat, a gift for Mum): cosmetic, never needing upkeep.
   6. **Bets and oddball matches.** A team-mate's bet on a training drill; a street or cage kickabout with silly rules about twice a season (the CAGE pitch and the drills exist).
   7. **Driving: a gag at most.** A 20-30 second "late for the match" dodge once a season, skippable, only after the phone and the scenes exist. As a system (a city to drive through) the evidence is poor and it needs new controls, art and touch support. A team bus scene gives most of the charm.
   - Rules for all of them: rare (never every match), no repeats, triggered by what happened, one screen and under 20 seconds, always skippable, real trade-offs, no meters that decay, spread over the whole career, never a scripted defeat.
   - Skip: energy / mood bars, a press conference every match, a walkable hub, a casino.
   - **The career story (shortlist 1 and 2): BUILT 31 Dec by parallel agents on one contract; committed and pushed as `v34.1` on the user's word ("commit and push the story work"); spec `docs/specs/career-story.md`.**
     - **The phone.** A hub row PHONE (`n NEW`) in both careers, with two tabs: MESSAGES and SCRAPBOOK. 159 messages in three catalogues (`src/career/msgs_pro_a.js` Mum, the agent, the fans, the press; `msgs_pro_b.js` the gaffer, team-mates, Stan the kit man; `msgs_mgr.js` the chairman, the fans, the physio, the press, the scout, a player), each fired by facts of what just happened (`FACTS0` in `story_defs.js`). Two replies with small effects shown before sending (a pro's XP, at most 30 a season from the phone, and cash; a manager's budget and squad fitness), bets on the next matches, follow-ups rounds later. About one round in two or three brings one; the milestone ones (`big`) always come; a message can be answered until the next round is played.
     - **Scenes.** Eight, drawn from the game's own sprites on the 400x225 menu view (`scenes.js` and `scene_*.js`): SIGNING, OFFICE, BUS, GOAL, HAT, TUNNEL, TROPHY (the cup, the league), FAREWELL. 9 to 12 s each, shown once, skipped with OK or BACK after 0.5 s. A quick sim never plays a scene about a match (BUS, GOAL, HAT, TUNNEL).
     - **Front pages.** 27 kinds of THE GAZETTE (`pages.js`, drawn by `page_draw.js`), kept in the scrapbook (the last 24). Pacing: a page of weight 8 or more always, the others at most 4 a season and 3 rounds apart.
     - **The engine** (`story.js`): pure, ints only in one new save key `state.story` (`SAVE_V` stays 2; an older save gets an empty one, with no BUS), and it never draws from the career stream, so a career's results are the same with or without it (checked to the last number over five seasons in each mode). Hooks in `flow.js`: `onStart`, `onRound`, `onReview`, `onSeason`, `onEnd`. A manager's phone money sits in the ledger's gate and fees (it still adds up) and the season review shows it as its own row, THE PHONE (`story.money`).
     - **Hub rows moved:** PHONE comes after STATS, so a pro's hub has 9 rows and a manager's 11 (10 and 12 with ADVANCE).
     - **Checks:** `npm run lint:story` (every text in its budget with the longest names, every effect inside its limits), `npm run test:story` (the engine, 92), `npm run test:story-ui` (the screens through their real code in Node, 99), `test:career` 46, `test:career-control` 29, `test:teams` 28, pad 40, the fingerprint 73/73 unchanged; in the hidden test browser `test:career-ui` 170 (8 new: a new pro career opens on THE SIGNING, the phone with a reply sent and saved, THE BUS between KICK OFF and the first match with the kits painted right after it, the front page after the report; every new screen palette-exact with a clean layout, the atlas back to its boot state after SAVE AND EXIT). Looked at: every scene and all 27 front pages as PNGs (`node tools/scene_look.mjs`, `node tools/page_look.mjs`; both write under `.playtest/`).
     - **Choices made where the user was not asked (theirs to change):** both careers get it; messages are rare on purpose; a first career goal scored in a quick sim never gets its GOAL scene; TROPHY plays for the first cup and the first league title only; THE TUNNEL plays once a career.
     - **Built on v33.3, then carried onto v34** (the root checkout was fast-forwarded to a24740e with the work on top: no conflicts, no commit); the Node checks and `test:career-ui` were run again there.
     - **Not played by a person yet.**
   - **Play-test after the story (31 Dec): "the energy or the stamina of the players decreases very quickly ... it should be a bit gradual or slower."** Taken as the bar over the player in a match (`STAMINA` in `src/config.js`; a pro who holds sprint had an empty bar by half time and again by the hour). Drain about halved: sprint 0.0019 -> 0.0010 a second, run 0.00012 -> 0.00007; rest, floor and half time unchanged. Measured (`npm run measure:stamina`): a constant sprinter 0.93 at half time and 0.88 at the end (half his bar, then a fifth; he never reaches the floor), a mixed player 0.98, the CPU's outfielders 0.96 to 0.98. `SUBS.tired` 0.985 -> 0.990 so the CPU still makes 0.75 to 1.1 subs a match (`npm run measure:subs`). The fingerprint's nine fatigue cases were recorded again (the other 64 identical); engine test, `test:career` 46, career-control 29, rollback 65 pass; `npm test` 125 (its stamina bar check now sprints to 0.97; its 50-50 HUD check no longer depends on which player the play before left selected). Career fitness between matches (`FITNESS` in `src/career/data.js`: 28 a match, 40% back a round) was NOT changed: ask if that was the one meant. Pushed with `v34.2`. The match plays differently with it, so online's `PROTOCOL` went up in the same release (8, with the countries).
   - **The rival and the awards (shortlist 3 and 4): BUILT 31 Dec by six parallel agents on a second contract; committed and pushed as `v34.2` on the user's word ("add all new things to main"); spec `docs/specs/career-rival-awards.md`.**
     - **The rival.** A pro's is a real player of another club in his own position, the nearest to him in age (then the better one, then a hash of the seed); a manager's is the manager of the club nearest in stars (the eight managers are named in `story_defs.js` `BOSS`). The rivalry begins on the career's third round. He is only read, never steered: his goals, his club and his moves are the career's own, so he may sign for the pro's club and become a team-mate; if he retires the rivalry is over; a manager who takes the rival's job swaps clubs with him. 69 messages (`msgs_rival.js` 42, `msgs_rival_mgr.js` 27): his own texts (`J. ROWE - YOUR RIVAL`) above all, and what Mum, the agent, the gaffer, the chairman, the fans and the paper say about him.
     - **Scene 9, THE RIVAL** (`scene_rival.js`, 9 s): between KICK OFF and the first played match against his club after the rivalry began, once a career (THE TUNNEL and THE BUS go first; it waits for the next such match).
     - **Awards on the way.** Four months a season (they end after the 4th, 9th, 13th and 17th rounds): player of the month (3 matches at 7.5 or better, a forward also 2 goals), manager of the month (3 league matches at 2.3 points a match or better). Milestones: a pro's 10th, 25th, 50th, 75th, 100th goal and 25th, 50th, 100th match, a manager's 10th, 25th, 50th win. 53 messages (`msgs_awards.js` 31, `msgs_awards_mgr.js` 22). Everything won goes on a shelf (`story.shelf`, 40 at most): the phone's third tab, AWARDS.
     - **The awards night** at every season's end, before the review, both careers (`awards.js` the words, `night_draw.js` the drawing, the screen `night` in `story_ui.js`): THE GOLDEN BOOT, YOUNG PLAYER OF THE SEASON (21 or under), MANAGER OF THE SEASON (the biggest rise over the place the stars predict), PLAYER OF THE SEASON; up to three nominees each, an envelope, a winner; the boot and the player of the season agree with the season record. When the user himself wins, a speech: three to choose from (a pro's XP, outside the phone's season cap, or cash; a manager's budget), each with its own reaction shot. Given once; skipped, it is gone.
     - **17 new front pages** (k 28 to 44, 44 kinds in all) with two new photos (the two rivals head to head, an award in a spotlight).
     - **The last day brings more than one goodbye:** on the final review every `big` message that fits is sent (3 at most, one a sender), so the rival's farewell does not push out Mum's or the gaffer's.
     - **The save:** `state.story` v2 (`SAVE_V` stays 2); a v1 story (v34.1's) and a story-less save are filled up before the strict check, nothing lost. Checked with real v34.1 saves made by the committed v34.1 code (both careers; saved at the start, mid-season and in the review): each loads, keeps its messages and scrapbook, plays on two seasons to the same results v34.1 would have had, and saves again.
     - **Checks:** `lint:story` OK over nine catalogues and the night's words (pro 101 + 42 + 31, manager 58 + 27 + 22 messages, 44 pages); `test:story` 123 (the same results with and without the story over five seasons in both modes; the rival picked the same way every time; the months, milestones, shelf, night and speech; v1 stories; junk refused); `test:story-ui` 152; `test:career` 46; `test:career-control` 29; `test:teams` 28; pad 40; the fingerprint 73/73 unchanged; in the hidden test browser `test:career-ui` 174 (4 new: the AWARDS tab, THE RIVAL before the match against his club, the whole awards night before the review, each part palette-exact) and `test:pwa` 15 (97 files). Looked at: the night's every part in both careers (`node tools/night_look.mjs`), the scene, the new pages, and the real-game screenshots.
     - **Choices made where the user was not asked (theirs to change):** the rival is fixed for the career; the rivalry starts in round 3 of season 1; in a simulated first season the user himself rarely wins an award (3 of 50), so a speech depends on playing well; the manager's rival "finished above" page shares the last day with the board's target page; the night's hint sits in the footer (in the corner it covered long titles).
     - **Not played by a person yet.** `sw.js` went to `v34.2` with the 7 new files (and on to `v35` in the same push).

### Phase 1 and the first play-test fixes
- **Phase 1 is DONE:** match stats page, commentary ticker, records + 16 achievements, installable app (PWA), and the EXTRAS menu with RECORDS / ACHIEVEMENTS / SETTINGS.
- **Fixes from the user's play-test, DONE:**
  1. **Difficulty:** 5 levels (ROOKIE, EASY, NORMAL, HARD, EXPERT) for club matches.
     - Evenly spaced, with the CPU tackling less on lower levels.
     - The human side's AI team-mates help defend (`mateProfile` plus the opt-in engine option `mateDefend`).
     - Checked by `npm run calibrate:difficulty`.
     - **Career difficulty was deliberately left unchanged.** Offer to ease it the same way if the user asks.
  2. **Auto-switch:** control jumps to the best team-mate when you lose the ball, when the CPU passes, or when a loose ball is clearly nearer a team-mate.
     - Opt-in engine option `autoSwitch`; setting AUTO-SWITCH ON/OFF, default ON.
     - Never in career Pro (lock) mode.
     - **Not yet felt by a real person.** If the user says it switches too eagerly, raise the cooldown (0.35 s) and the loose-ball margin (≥24 px and ≤0.7× distance).
  3. **Menus at 80% size:** every menu screen (career, teams, extras) draws on a 400×225 canvas (`renderer.beginMenu()`, `MENU_W/MENU_H` in config.js, `SW/SH` in career/screens.js), laid out again with more room.
     - Title, matches and in-match panels stay 320×180.
     - The user chose "full-screen, more room" over a framed window.

### Phase 2: on the pitch (DONE 3 Dec, play-tested)
Built one Opus agent at a time (they all touch match.js/main.js): 2.1 → 2.2 → 2.3 → 2.4.
- **2.1 shoot-outs: DONE and verified (2 Dec).** All suites pass. New: `npm run calibrate:pens` (6 bands), engine check (m), career check (pens), npm test 52 checks, career-ui 134, extras 78, records 40. sw.js VERSION v2. The npm test checks "title: 60 fps" and "no per-frame allocations (club match)" are occasionally flaky on this machine; re-run once before investigating.
- **2.2 moves: DONE and verified (2 Dec).** SKILL = `L` / `;` / pad Y (Y no longer sprints; sprint = LB/RB/RT; user told). Chip, through-ball, one-two; achievement SCORE A CHIP (18 total). New KICK.chip*/through*/giveGo* constants. engine check (n), npm test 56, records 42, sw.js v3. Feel notes for the user's play-test: long chips need more charge; the one-two return leads a straight runner by ~12 px (raise the lead if it feels off).
- **2.3 replays: DONE and verified (3 Dec).** src/replay.js (79-float frame layout, exported for phase 5), REPLAYS setting (default ON), `npm run test:replay` (13), npm test 68, extras 80, sw.js v4. Browser tests turn replays off via `window.__pfReplaysOff` (addInitScript). A replay is ~9.3 s (4.4 s real speed + 4.9 s slow at 0.35x), skippable; ask the user if it feels long.
- **2.4 weather: DONE and verified (3 Dec).** src/weather.js; createMatch `weather` option (m.grip / m.speed / m.windX/Y, neutral 1/1/0/0); RAIN grip 0.78 speed 0.97, SNOW grip 1.45 speed 0.93, WINDY 30 px/s² seeded. NIGHT/DUSK/DAY light. Match-up screen rows KICK OFF / WEATHER / TIME; WEATHER setting (default RANDOM); career played matches use pickWeather(seed); CPU sims, demo and calibrations always CLEAR NIGHT. Browser tests set `window.__pfWeatherOff`. sw.js v5. DUSK barely changes the grass (palette greens); tell the user if they ask.
- **Play-test feedback after Phase 2 (3 Dec):** "opponents don't give me space; passing feels weird" (keyboard, NORMAL, clear, current build; all four passing complaints ticked). The user chose all four fixes as the new default: CPU jockeys instead of gluing, faster human passes, the receiver runs onto the ball, smarter pass target + calmer auto-switch. Spec: `docs/specs/feel-1-space-and-passing.md` (opt-in createMatch `feel`, on for every human match; set in main.js only). **DONE and verified (3 Dec). User play-tested: "much much better"; go ahead with Phase 3.** FEEL block in config.js; `npm run measure:feel` (scripted passing bot, feel off/on per level). NORMAL: space 20->29 px, steals/min 4.4->2.4, pass completion 69->86%, auto-switches/min 15->6. Stand-off ~30 ROOKIE / 22 NORMAL / 16 EXPERT px. Trade-off: a dribble-only bot got worse (NORMAL GD +2.6 -> -0.2); if the user says dribbling feels blocked, lower FEEL.standK. Fingerprint 49 cases (44 + 5 feel). npm test 77, career-ui 138, teams-ui 88, sw.js v6. LEVELS unchanged.
- Earlier: the user could not see ROOKIE etc. because the offline cache served an old copy (sw.js VERSION was not bumped when the 5 levels were added). Now always bump VERSION.

### Phase 3: new modes (DONE 3 Dec, overnight; not play-tested)
Order changed: 3.2 co-op first (the tournament offers co-op), then 3.1, then 3.3.
- **3.2 co-op: DONE and verified (3 Dec).** 2 PLAYERS -> VERSUS / TOGETHER VS CPU. createMatch `ctrl0b`; P2's per-human state in `team.h2` (makeHuman); `team.ctrl2/selected2` are accessors; switch timers are a `swf` Float64Array (boxing fix). Records mode `coop` + CO-OP row; achievement TEAM PLAYERS (19 total). Fingerprint 54 (49 + 5 co-op). npm test 87, teams-ui 102, extras 88, records 46. sw.js v8. Deviations: P1 passing to P2's player keeps both selections; an AI pass moves no selection until the receiver takes the ball; co-op refused in lock mode. The co-op allocation check (best ~21-29 B/frame vs 32) is near its limit and failed once at 71: treat like the other flaky allocation checks, re-run once. The teams-ui "both keyboards" check now retries if auto-switch changes a selection mid-window.
- **Co-op allocation check: FIXED (test only).** No game allocation: the check left `app.profile` on (performance.now heap numbers) and its warm-up never latched sprint (V8 deopt in humanCmd's tackle branch during the windows). Warm-ups are now 5 matches (co-op and 1P), profiler off for the co-op windows. Co-op now ~6-12 B/frame.
- **3.1 tournament: DONE and verified (3 Dec).** src/tournament/{logic,ui,screens}.js; title has 7 rows (spacing 8 px; TOURNAMENT between CAREER and TEAMS; TEAMS = 5, EXTRAS = 6); SCREEN.TOURNAMENT = 5; `app.cupHalf` test hook; achievement TOURNAMENT WINNERS (20). test:tournament 15, test:tournament-ui (8151) 35, records 47. sw.js v9. Decisions: vs the CPU the human club is always engine team 0 (results stored in fixture order); remaining CPU fixtures simulate after the result panel; early-left results show in ORANGE. Play-test notes: title rows are tight at 8 px; champion footer says ENTER and ESC - CUP MENU (redundant).
- **3.3 training: DONE and verified (3 Dec).** src/training/{logic,ui,screens}.js; createMatch `drill` (m.drill), `p.off` (parked at -400,-400), drill.hold, drill.kicks; scene.marks; input.lastPad. TRAINING is the FIRST EXTRAS row (RECORDS/ACHIEVEMENTS/SETTINGS moved down). SCREEN.TRAINING = 6. Records `drills` field + GRADUATE (21 achievements). test:training 11, test:training-ui (8153) 26, extras 90, records 51. sw.js v10. Play-test notes: shooting gallery may be easy (bot ~30 goals/60 s); in passing gates the mate can be off screen; GRADUATE needs all 9 steps (skips don't count). The drill allocation check failed once at 205 B/frame in a full sequential run, then passed at 13: watch it.

### Phase 4: career extras (DONE 3 Dec, overnight; not play-tested)
- New src/career/extras.js (constants/helpers). Injuries (1.5%/match, up to 4x when tired, 1-4 rounds), bookings from tackles (4%/tackle, 3 -> 1-match ban; red 0.3% -> 2), out players covered from the bench with news; `swapLineup` refuses INJURED/SUSPENDED; `bestFive` ignores availability (teams unaffected). Contracts (manager): renew 15% of value or release, CPU auto-renews. Academy: 3 prospects each summer, levels 1-3 (150K/300K), hub ACADEMY screen. Ledger fees/academy in the money invariant. Save v2 under the same key, v1 upgraded before the strict check. career_test 43 (`--extras` runs only Phase 4 checks), career-ui 158, save-reject 55. playtest_extras career seed 9101 -> 9104. sw.js v11. Calibrate unchanged (it runs engine matches only; career balance effect of injuries not measured). Play-test notes: review footer can show the previous page's message; a GK can cover at FW when the bench is out. The agent left a stray empty temp file outside the project (user told; path in local memory; not deleted).

### Phase 5: reach (DONE 4 Dec, overnight; not play-tested)
- **5.1 touch: DONE and verified (3 Dec, overnight).** src/touch.js: hidden until the first touch, hidden again by a key or pad press (`input.padPresses`). The controls fill `input.touchPad`, merged into slot 0. They are drawn after `present()` via `renderer.beginOverlay` and sit in the letterbox bars when a bar is ≥ BW+4 view px wide, otherwise in the pitch's bottom corners. Tap-to-select through hit regions registered while drawing (`hitRow`/`hitPick`/`hitText`/`hitKey` in src/ui.js); footer prompts are tappable; `< BACK` plate in menu headers; swipes everywhere. Hidden `<input>` for names. index.html viewport meta updated. test:touch (8155) 36. I widened the buttons from 38 to 42 px (SPRINT fills the button edge to edge). sw.js v13. Full list of which screens got tap rows vs swipe-only is in the spec's "Decisions taken (5.1)".
- **5.2 online: DONE and verified (4 Dec, overnight).**
  - Server: `server/server.mjs` + `server/ws.mjs` (~20 KB, zero deps). `npm run server` = 0.0.0.0:8090 and prints the Wi-Fi addresses; options `--host` / `--port`. Whitelisted static files; cross-origin refused; limits of 64 sockets, 30 s lobby, 256 KB messages.
  - Game: `src/online/{net,ui,screens,snap}.js`. ONLINE is the 2nd EXTRAS row (TRAINING, ONLINE, RECORDS, ACHIEVEMENTS, SETTINGS). Host-authoritative: 30 Hz Float32 snapshots (the replay frame + 23 extras + events); the guest renders 0.1 s behind. Host-only pause; OPPONENT LEFT; online matches not recorded; no shoot-outs or stats page online.
  - Tests: test:online 40 (server on 127.0.0.1:8157 only; refuses any other host), test:ws 39. sw.js v14.
  - Never bound beyond loopback overnight. The user decides about the macOS incoming-connections prompt on first real use.

### How the overnight run was agreed
- **Overnight run (3 Dec, user asleep):** the user asked for Phase 3 AND Phase 4 to run in the background, one after another: 3.2 → 3.1 → 3.3 → Phase 4, each verified before the next. The user said they have **no saved career**, so the save v2 change is safe for them (still keep the v1 upgrade path). No play-test stop between Phase 3 and 4 this time; stop after Phase 4 and show both. No commits. The user then added: "might as well schedule the next stuff if it gets done quickly", so Phase 5 follows Phase 4: 5.1 touch, then 5.2 online (spec `docs/specs/phase5-reach.md`; the online server is tested on 127.0.0.1 only and never bound to the LAN overnight; the macOS incoming-connections prompt is the user's call). Phase 4 spec: `docs/specs/phase4-career-extras.md`. "Later" items (CPU skill moves rewriting the fingerprint, easing career difficulty) are NOT queued: ask first.
- Before each next agent started, I verified the step myself: every suite run one at a time, the fingerprint, the sim diff and the screenshots.

### Play-test notes (things to ask the user about or fix)
- **Career balance with injuries/bans:** `calibrate` only plays single engine matches, so the effect over a season is unmeasured. If the user finds career harder, measure whole simulated seasons.
- **Shooting gallery** may be too easy (a scripted bot scores ~30 in 60 s).
- **Passing gates:** the mate can be off screen.
- **Title menu:** 7 rows at 8 px spacing are tight.
- **Champion screen footer** says ENTER - CUP MENU and ESC - CUP MENU (redundant).
- **Career review footer** can show the previous page's status message.
- **A GK can cover at FW** when the rest of the bench is injured or banned.
- **Online:** no shoot-outs or stats page; online matches are not recorded. The first real `npm run server` may trigger the macOS incoming-connections prompt (the user's choice).
- **Replay length** (~9.3 s) and **auto-switch eagerness** were never confirmed by the user.
- **Stray file outside the project:** an empty `smoke.mjs` in the system temp folder, left by a Phase 4 agent (path in local memory). The user was told; delete only if they say so.
- **Flaky checks:** "title: 60 fps" and the per-frame allocation checks (1P, co-op, shoot-out, drill, online host). Re-run once before investigating. The drill one once read 205 B/frame, then 13. The online host check has the thinnest margin: about 20 B/frame always sits at `runFrame`'s entry line on the host (since at least sw v19), so a busy machine can push its best window past 32 (36.4 once at v20, then 23.0 on the re-run). Worth a look if it starts failing twice in a row. **The allocation checks are load-sensitive:** with several builds running, V8's background compiler is starved, so a sim function deoptimized by a rare branch (collideWorld, updateBall) stays unoptimized for seconds and a window reads 100-400 B/frame from that function's entry line. The same code passes on a quieter machine (traced: only ordinary warm-up deopts, never disabled). Re-run on a calmer machine before investigating.

## Phase 6: the user's picks (4 Dec 2026, DONE and verified; not play-tested)
The user asked "what new things can we add/improve?" and picked these from a menu, answering follow-up questions. Each step gets a spec `docs/specs/phase6-N-<name>.md` (the spec wins over this list), one Opus agent, my verification, then a local commit. **Push only with the user's OK, at the end.**

**Steps in order:**
0. Housekeeping:
   - roadmap/README fixes;
   - grill-with-docs skill installed (personal, with its `grilling` + `domain-modeling` dependencies);
   - **GitHub Pages build.** Pages is enabled on main/root at https://lazerx2reem.github.io/pixel-football/ but had never built (404). The user confirms the push first.
1. Settings, controls and menu re-layout:
   - EXTRAS goes to 7 rows: TRAINING, CHALLENGES, ONLINE, RECORDS, ACHIEVEMENTS, SETTINGS, SAVES;
   - SETTINGS scrolls;
   - MUSIC / EFFECTS / CROWD volumes and VIBRATION;
   - CONTROLS screen: rebind P1 + P2 keys (`floodlight-fives.keys.v1`); every on-screen key hint follows the bindings.
   - **DONE and verified (4 Dec).** Commit 1683bee. test:extras 104, test:controls (8159) 32. Decisions in the spec.
1b. **Easier default keys** (added 4 Dec, testers found the keys hard on the hand). The user decided: ENTER shoots for P1 in 1-player play (not in 2-player modes, where Enter is among P2's keys); SHIFT sprints for P1 (left Shift always, right Shift too in 1-player); J and K keep working; no other helpers (no sprint toggle, easy shooting or auto sprint). Command was rejected because Cmd+W closes the tab. Spec docs/specs/phase6-1b-easier-keys.md.
   - **DONE and verified.** src/keys.js gives each action up to 4 live keys (the 1-player-only extras: Enter / numpad Enter shoot, right Shift sprints); a press that opens or closes a panel (half time, the result, a replay, pause) is ignored for 0.4 s (`OK_GUARD`, `takeOk`/`dropOk`); `__pf.drive(n, ms)` runs frames with made-up times for the tests. test:controls 46. Merged in 5cfa795, sw v19.
   - The controls allocation check failed at about 1000 B/frame: the test set `m.__tag` on the live match (see the working rule on sim objects). Fixed in the test (3d83f45); no game change.
2. Save export/import as a downloaded/uploaded .json file (EXTRAS → SAVES). Every key is checked by its own decoder; a bad file changes nothing.
   - **DONE and verified (4 Dec).** src/saves.js (pure) + src/extras/files.js; `input.onActivate` opens the file chooser inside the key/tap event (iOS needs that); drag-and-drop too. test:saves (8161) 47. Merged in 02ab625, sw v18.
3. Career balance: simulate whole seasons with and without Phase 4's injuries/bans. If career got harder:
   - tune the rates down;
   - give career the 5 club difficulty levels (ROOKIE-EXPERT).
   - This is an intentional balance change, reported.
   - **DONE and verified (4 Dec): no change needed.** 540 simulated seasons per variant: with injuries/bans vs without, +0.16 ± 0.26 points, −0.09 places, +3.0 pp objectives, inside the noise band. New `npm run measure:career` (tools/career_season_sim.mjs); test:career 44. Commit 99ac968, merged in df8a347.
4. Indoor cage pitch:
   - opt-in `cage`: the ball rebounds at any height and nothing goes out;
   - a PITCH row (GRASS/CAGE) on the friendly match-up screen only;
   - indoors means CLEAR weather.
   - **DONE and verified (4 Dec).** Fingerprint 57 (3 cage cases); engine check (s); npm test 92, teams-ui 110, touch 37, online 42. Merged in e53e2d9, sw v17. Not done (optional in the spec): the AI rebound model and a HUD CAGE word.
5. Fouls and free kicks:
   - lenient, **ON by default** (FOULS setting);
   - free kicks, and a penalty for a foul in the area (single-kick path in pens.js);
   - every human match, off in CPU sims and training;
   - career's simulated bookings unchanged.
   - **DONE and verified.** Opt-in `fouls`: a slide that misses the ball but takes the carrier, and slides or standing tackles from behind; one rng draw per incident. After a foul the ball is dead 1.2 s, then a free kick through `doRestart` (opponents 38 px away), or in the area `ST.PENALTY` (= 7) through the shoot-out's pieces with the goal end as a parameter. `EV.FOUL` = 14; `m.fouls`; FOULS setting row (default ON, above CONTROLS: SETTINGS has 12 rows). On in 1P, 2P, co-op, career and cup played matches; off online, in training, the demo and sims. Fingerprint 62 (57 unchanged + 5 fouls). New `npm run measure:fouls`; `calibrate:difficulty --fouls` passes too. Merged in ba44437, sw v20. Decisions in docs/specs/phase6-5-fouls.md.
   - **Measured** (300 matches a row): CPU NORMAL v NORMAL 2.23 fouls a match (easy 0.54, hard 5.42); club ROOKIE / NORMAL / EXPERT 0.85 / 1.19 / 1.44.
   - **For the play-test, the user's call:** penalties are rare: about 1 in 75 CPU-v-CPU matches, 1 in 33 for a human who dribbles into the area (the spec hoped for 1 in 5-10). It is the shape of play, not the numbers: the CPU shoots from range and its keeper claims most balls in the D, so even every foul chance at 1 gives only 1 in 40. More penalties would need a design change (a penalty zone bigger than the D, or a CPU that carries the ball into the area).
6. In-match tactics, fatigue and subs:
   - every match vs the CPU (1P, co-op, career, cup); the CPU uses them too;
   - opt-in `stamina` / `bench`; up to 3 subs;
   - pause menu RESUME / TACTIC / SUBS.
   - **6a fatigue and tactics: DONE and verified.** Opt-in `stamina` (floor 0.85; a sprinter reaches it about the hour, a mixed player ends near 0.95) and `tactics` (team.skill repointed; the CPU attacks when losing late). One pause menu for every match (RESUME / TACTIC / SUBS / SIM TO FULL TIME where they apply; challenges keep their own). calibrate:difficulty with both on: all bands pass. Merged in 8b48e12, sw v21. Spec docs/specs/phase6-6a-fatigue-tactics.md.
   - **6b substitutions: DONE and verified.** Opt-in `bench`: up to 3 subs a side, made only as play restarts after a stoppage (the kick-off after a goal or half time, a throw, corner, goal kick, free kick or penalty). The human picks in the pause menu's SUBS panel (off, on, CONFIRM; ON AT THE NEXT STOPPAGE); the CPU subs its most tired outfielder below 0.985 stamina from 60% of the match (about 0.8 subs a match, median minute 66; `npm run measure:subs`). A sub copies the newcomer into the same player object (no new fields); a pstat snapshot per sub plus an occupancy log keep stats, POTM, records and career per person (`benchStats`). Career: the bench is the best available keeper / defender / forward plus the best of the rest; fitness loss follows minutes played; the pro's manager makes the subs (THE MANAGER MAKES THE SUBS); a page closed normally plays the live match on with its subs, a killed page re-simulates with the original line-ups as before. Not done: the career report's YOUR RATINGS still lists only the five starters. Fingerprint 73 (69 + 4 bench). Merged in 7c790a8, sw v22. Spec docs/specs/phase6-6b-subs.md.
7. Music and celebrations:
   - procedural chiptune, title + menus only (MUSIC volume);
   - goal celebrations from existing frames (opt-in `celebrate`).
   - **7a music: DONE and verified.** src/music.js (two original tracker scores rendered by direct synthesis, 3 ms a frame) + `sfx.setMusic(track)` in src/audio.js. Title piece on the title, menu piece on every menu, silence in matches and drills. test:music (8165) 37. Merged in 53db5c0, sw v19. Decisions in docs/specs/phase6-7a-music.md.
   - **7b celebrations: DONE and verified.** Opt-in `celebrate` (on in 1P, 2P, co-op, club, career and cup played matches; off online, in training, the demo, challenges and every simulation): the scorer runs to the corner and knee-slides (odd goals) or hops with arms up (even goals), his mates join him one by one, the conceding side walks back; the camera follows the scorer; the goal state lasts 4.6 s (was 3.4). No rng and the kick-off puts everyone back, so results are identical with it on (`sim_fingerprint.mjs --celebrate`: 73/73). The replay (0.6 s after the goal) freezes the match, so most of the celebration plays live after it. Merged in de68f32, sw v22. Spec docs/specs/phase6-7b-celebrations.md.
8. Challenge mode:
   - about 12 scenarios with 1-3 stars, plus a daily challenge seeded by the date;
   - opt-in `start` (score / half / time);
   - records field `challenges`.
   - **DONE and verified.** src/challenge/{logic,ui,screens}.js; createMatch `start` (score, half, clock; off identical); 12 scenarios (minutes moved earlier than the spec's: a match minute is 2 s) and a daily from 5 templates seeded by the UTC day; records `challenges` + CHALLENGER (22 achievements); a challenge is not a match in the records. Fingerprint 64 (62 + 2 start). test:challenge 19, test:challenge-ui (8163) 28. Merge follow-ups by me: the challenge panels use 1b's OK guard; the FOULS setting reaches challenges (`challengeOpts(..., fouls)`), and the bot plays with fouls on: GIANT KILLERS reaches 1 star in exactly 30% of bot games, the test's floor (deterministic, but no headroom; look at it in the play-test).
9. Online:
   - co-op vs the CPU over Wi-Fi;
   - shoot-outs and in-match penalties online;
   - a protocol version check between builds.
   - NOT the stats page, NOT records.
   - **DONE and verified.** Protocol 2 (net.js `PROTOCOL`): each side's first message is `{ t: 'hi', v }`; a mismatch or an older build shows UPDATE THE GAME / ON BOTH COMPUTERS on both new screens. The lobby offers VERSUS / TOGETHER VS CPU; TOGETHER is the engine's co-op with the guest as P2 (yellow). Shoot-outs (SHOOT-OUTS setting) and fouls with match penalties (FOULS setting) work online; the guest takes and saves its own kicks. No sim change. Celebrations, stamina, tactics and subs stay off online. test:online 60. Merged in 031a463, sw v21. Spec docs/specs/phase6-9-online.md.
- **Added by the user: quicker goal replays, hold to skip.** DONE and verified (sw v21). Replays start 0.6 s after the goal (was 1.2) and last 5.8 s (was 9.3). A fresh 0.5 s hold of ENTER / SPACE / J / a PASS key / pad A / a touch skips, with a HOLD ... - SKIP hint and bar; a tap does nothing; ESC, P and START still skip at once; M, T, F and ` now work during a replay. `input.presses` is gone. Spec docs/specs/phase6-replay-quicker.md.
10. Final verification and ROADMAP/memory update. **Ask the user before pushing**, then rebuild Pages and smoke-test the live site.
   - **Final verification DONE** on main at v22 (every suite below, fingerprint 73/73, `sim_matches` equal to the reference but for us/tick). Found and fixed on the way: the extras check "career: ENTER on the stats page goes on to the report" pressed ENTER before the result panel takes OK (2.0 s after full time, 1b's guard) on a loaded machine; the test now waits (4d634ea).
   - **For the play-test:** penalties are rare (step 5); GIANT KILLERS reaches 1 star in exactly 30% of bot games (step 8); challenges have no stamina, tactics or subs; a tap no longer skips a replay (hold 0.5 s, or ESC); celebrations make every goal 1.2 s longer; the online host's allocation check has a thin margin (it read 36 and 23 B/frame on a loaded machine and passes when quiet).

**Parallel lanes (the user chose 3, 4 Dec):** every lane is a worktree; `main` only receives merges. **All lanes are merged** (4 Dec); the worktrees in `.worktrees/` can be removed once the push is done.
- **UI lane,** `.worktrees/ui` on `phase6-ui`: 2 → 8.
- **Keys lane,** `.worktrees/keys` on `phase6-keys`: 1b (the user's request mid-run; merged first).
- **Audio lane** (the career worktree after step 3), `.worktrees/career` on `phase6-music`: 7a music.
- **Engine lane,** `.worktrees/engine` on `phase6-engine`: 4 → 5 → 6a (fatigue, tactics, pause menu) → 6b (subs) → 7b celebrations.
- `.worktrees/verify` is a detached checkout of main where I run the full verification.
- **Added when the user asked to run the other agents too:** 7b celebrations in `.worktrees/career` on `phase6-celebrate`, and 9 online in `.worktrees/keys` on `phase6-online` (both from main at 2c14826). The engine lane now does 6a, then 6b (subs) after 6a merges.

**Stopped 4 Dec by the weekly usage limit, resumed the same day** (all of it since finished and merged). At the stop:
- 5 fouls: resumed, finished, verified and merged by me (sw v20). The engine lane then started 6a.
- 8 challenges (`.worktrees/ui`): started (src/challenge/, `start` in match.js); resume that agent.
- 7a music and 1b keys: finished, verified and merged by me after the stop (sw v19).

How the lanes work:
- The worktrees sit in `.worktrees/`, listed in `.git/info/exclude`; their `node_modules` is a symlink to the main one.
- Every browser suite runs through the shared lock script (`blk.sh` in the session scratchpad), so suites never share ports at once.
- Lane agents don't bump the sw.js VERSION and don't commit. I merge each branch into main, bump VERSION, run the full verification, then commit.

**Not picked (do not do unless asked):** the play-test fix list (except the README Limits line), CPU skill moves, kit designer, CI, tidying main.js.

**Facts from planning:**
- **The pitch already has boards.** Only lofted balls go out (`collideWorld`, `crossGoalLine`).
- **Players are external art,** so celebrations reuse the existing frames (no paid art).
- **Subs need a slot-occupancy log.** pstat, glog and records are keyed by `gi`.
- **New event types must be < 16** (main.js `guestEvCount`).
- **The shared `AI[...]` profile objects must never be mutated** (match.js:231).
- **GitHub Pages publishes everything in the repo root,** including docs/, tools/, server/ and ROADMAP.md. Keep local paths and personal details out of tracked files.

## Phase 7: online from anywhere (5 Dec 2026)
7.1. **Online play from the website, with nothing to run.** The user asked that nobody has to run `npm run server`; asked where and how, they chose players at home AND on the same Wi-Fi, and a free Cloudflare relay. Spec docs/specs/phase7-online-anywhere.md.
   - **DONE and verified.** `relay/` (own package.json with wrangler; not cached by sw.js): a Worker plus one Durable Object per room on the WebSocket Hibernation API, the same pairing protocol as server/server.mjs with the role in the URL (`/ws?host`, `/ws?join=CODE`); an Origin allowlist (the Pages site and local pages); pings answered by the runtime's auto-response; a host alone closes after 30 minutes; nothing logged or stored. src/online/net.js tries the page's own `/ws` (the LAN server; never on *.github.io), then `RELAY_URL`; `net.rtt` (PING n MS in the lobbies), `net.viaCloud`; the guest's delay is 0.15 s through the cloud (0.1 on the LAN). The game-to-game protocol is unchanged (2). New `npm run test:relay` (29; `--live <url>` runs 11 checks against a running relay).
   - **Deployed (with the user's yes)** to the user's Cloudflare account (free plan): `wss://floodlight-fives-relay.floodlight-fives.workers.dev/ws` (workers.dev subdomain `floodlight-fives`). Live checks 11/11 (34 ms round trip from here); two local game pages paired through it. wrangler's login token is kept inside the project, in the git-ignored `relay/.wrangler/` (wrangler run with `XDG_CONFIG_HOME=relay/.wrangler/config`), never in the home folder.
   - **Pushed (5 Dec, with the user's OK):** Pages serves v23; a live Playwright test on https://lazerx2reem.github.io/pixel-football/ (two browsers, real menus, the real relay) passed 7/7: room code, join, version check, VERSUS picks, a match with snapshots (~30/s) and the guest's input flowing, OPPONENT LEFT, no console errors.
   - **Fix (11 Dec): stale copies.** The user's friend joined from an old cached copy (its ONLINE screen still said npm run server): sw.js was cache-first, so a returning player ran the old version until a second load. sw.js is now network-first (revalidated past Pages' max-age; the cache only offline or after 4 s), v24; test:pwa checks one reload runs a published update (13; fails with the old worker). Players with v23 or older still need one reload, once.
   - **Latency, quick fix (11 Dec).** The user: the friend (the guest) sees passes and slide tackles late; asked, they chose "rollback, quick fix first". The guest's press went ~35 ms to the host, waited for the next tick and a snapshot (30/s), ~35 ms back, then 150 ms of buffer: about 250 ms. Now the host sends a snapshot every tick (SNAP_HZ 60) and the guest's buffer adapts (src/online/snap.js `gs.adapt`): the spread of arrival lags over the last 2 s + one snapshot gap + 12 ms, 35-250 ms, rising at once and falling ~20 ms/s; it starts at 0.1 (LAN) / 0.15 (cloud). Expected ~110-150 ms in all on a good link. RING 32 -> 48. test:snap 44 (the RELAY_URL check, stale since the deploy, now checks the deployed URL), test:online 78. sw v25. Pushed 11 Dec with the user's OK; live two-browser test through the real relay 8/8 (59 snapshots/s, guest input reaches the host). Measured from here: the relay's arrivals come in clumps (lag above the minimum p50 15, p90 79, max 111 ms; rtt 23-97 ms between runs), so the buffer settled at 127-177 ms: the network's jitter, not the game, limits the snapshot path. Rollback (7.2) is the real fix.
   - **Free-plan limits:** about 6 hours of online matches a day in total (10 before snapshots went to 60 a second; 4.5 with 7.2's rollback, 60 messages a second each way); past that, connections fail until 00:00 UTC (CAN'T REACH THE GAME SERVER) and `npm run server` still works on a Wi-Fi.
   - **For the play-test:** the guest's lag through the cloud (DELAY_CLOUD 0.15 s in src/online/snap.js), ideally from two different homes.

7.2. **Rollback netcode (11 Dec, built on branch `phase7-2-rollback`, not pushed).** The user chose "rollback, quick fix first"; the quick fix is above. Spec docs/specs/phase7-2-rollback.md, with "Decisions taken" at its end.
   - **What it is:** both computers run the match. The inputs are numbered and go both ways, at most 60 messages a second each way. A side predicts the other's input (the last one, presses dropped), and when the real one differs it restores and re-simulates. The stall is at ROLLBACK_MAX 12 ticks, with WAITING after 0.5 s. Time sync uses GGPO's frame advantage, at most 4% slower. Every 30 confirmed ticks both sides hash the state; on a mismatch the host sends its full state (`net.desyncs`). PROTOCOL 3. The 7.1 snapshot path stays behind `ONLINE_MODE = 'snap'` in src/main.js.
   - **Files:** src/online/state.js (the codec: 1772 doubles for a versus match, free kicks' `m.fk` included; every leaf of the match graph checked, so a field another lane adds fails test:rollback until it is saved), src/online/rollback.js (the session), src/main.js (`rbFrame`, `rbOnTick`: replay recording, the event dedupe, commentary, camera), net.js (K_RB / K_STATE to `net.rb`). src/sim is untouched (fingerprint 73/73, sim_matches identical).
   - **Out of the input stream:** pause stays host-driven (`{t:'pause'}`; the guest holds). Replays are local to each computer: the same tick on both, every frame confirmed, the host's REPLAYS setting, a skip ends both (`{t:'rskip'}`). The kick-off choices travel in `start` (now with `rb`, `auto`, `replays`). OK at half time is a command bit in the input.
   - **Measured:** re-simulating 12 ticks takes about 0.07 ms (Node, this machine; the state is restored every tick to keep restore hot). Own input shows on own screen after 1 tick, on both computers (test:online). No desyncs in natural play. Rollbacks on the LAN: a few a second, at most 7-10 ticks. Host allocation 27-45 B/frame (passes on the best window, under 32; the sim's dictionary-mode team object is part of what is left). sw v27 (main merged in at v26 with free kicks). Suites: test:rollback 42, test:online 83, test:snap 46.
   - **For the play-test:** the feel of the other player's runner on a slow link (corrections of up to 0.2 s); WAITING when one tab is in the background. (Desyncs between browsers: fixed by 7.3.)

7.3. **Deterministic math (11 Dec, branch `worktree-agent-ad1172a4cd49058ee`, not merged or pushed).** Rollback runs the same match on both computers, so it must give the same bits in every engine. Spec docs/specs/phase7-3-deterministic-math.md, with "Decisions taken" (the full list of calls replaced, accuracy, cost, evidence).
   - **What:** new src/sim/dmath.js: sin, cos, exp, log, pow from + - * /, exact range reduction (Cody-Waite), fixed Taylor kernels, an exact power-of-two table and a 2^(j/64) table built at load. It replaces every Math transcendental that feeds a match: ai.js (the roll model's exp / log, the DR tables), match.js (kick error, chip, RING_CS), pens.js (the arc), freekick.js (the mates), weather.js (the wind), career/model.js (money curves) and training/logic.js. Accuracy a few ulp (worst 1.8e-15, pow); sim cost +1.4% a tick. The AI's log and the kicks' sin / cos go through allocation-free forms (`logAt`, `sinCosAt`: Float64Array in and out, warmed up at load): test:training-ui's drill check caught a boxed return from dmath.log, which TurboFan does not inline into thinkTeam.
   - **Found on the way:** Math.* is not even the same between two V8s: Node 22 and Chromium 159 differ in 3-10% of sin / cos / exp / log / pow values (1 ulp). The old sim ended 23 of 34 fingerprint matches in a different state in Node and in Chromium; now all 34 are identical. Two Chrome versions would have desynced too.
   - **Guard:** engine check (z) scans the 23 modules that feed a match for any Math transcendental, `**` or a Math alias (outside dmath.js), and tests dmath against Math.* and known values. New `npm run test:xengine`: the same fingerprint (dmath's bits, 34 whole matches) in Node and a Chromium page. Safari and Firefox are not installed here: unproven by a run, covered by the IEEE argument in the spec.
   - **A deliberate sim change:** every fingerprint hash changed (all 73 kept their score and length); sim_baseline.json and sim_reference.txt rewritten. calibrate:difficulty, calibrate and calibrate:pens pass (pens identical; before/after in the spec); measure:fouls unchanged but for one row. No test seed moved. sw v30.

7.4. **Keeper rush and chips that work (16 Dec, from the user's chip question; merged into main 17 Dec at v31, not pushed; online host allocation about 5 B/frame above main in paired runs).** Spec docs/specs/keeper-rush-chips.md, with "Decisions taken".
   - **What:** every keeper comes out at a real breakaway (a carrier through on goal, heading at it, nobody of his in the corridor), narrows the angle and smothers once it is close; a chip over a keeper well off his line is read late and he backpedals slowly, so it drops in; on his line he gets under it. **RUSH KEEPER:** hold SKILL while defending and your keeper charges the ball (P1, P2, co-op, online, touch). The chip's charge now sets its flight time and it crosses the line about 11 px up. CPU carriers shoot sooner when the keeper is out at them (they still never chip).
   - **Measured** (`npm run measure:chips`, new): breakaway chips (0.4-0.8) 29% -> 72%, driven shots there 72% -> 55%; keeper 30+ px out at the strike 0% -> 100%; chips v a keeper normally placed 25% -> 14% (driven 22-24%); RUSH KEEPER reaches a carrier 80 px out in 0.77 s, a chip over him scores 67%. Every target MET.
   - **A deliberate sim change:** fingerprint 73/73 and sim_reference rewritten; demo goals 1.38 -> 0.90 a match (keepers stop breakaways). Retuned: career DIFF hard speed 1.03 -> 1.055, LEVELS HARD 1.021 -> 1.03, EXPERT 1.028 -> 1.05; calibrate, calibrate:difficulty and calibrate:pens pass. New engine check (aa); state codec +4 doubles a player. sim cost about +1% a tick (sim_matches 3.18 -> 3.21 us). No breakaway rush in training drills. The new keeper code is shaped for V8 (the spec's "Code shape": no fractional argument to a call V8 does not inline, nothing hot it never ran; it inlines the same functions as main): test:online's host check passes at main's level again (best window 20-26 B/frame on a quiet machine; main and branch both miss 32 at times under heavy load). sw v31.

## Phase 8.3: countries and the NATIONS CUP (built Dec 2026, released 31 Dec as v35; not play-tested)
Spec docs/specs/phase8-3-countries.md, with "Decisions taken".
   - **What it is:** 16 countries next to the 16 clubs (ids 16-31, `src/teams/nations.js`; every player invented; 12x9 flags drawn in code, `src/teams/flags.js`). The match pickers have four pages (the two leagues, NATIONS 1/2 and 2/2) in 1 PLAYER, 2 PLAYERS and online, and a country can play a club. TOURNAMENT first asks which cup, SUMMER CUP or NATIONS CUP, each with its own saved cup (`floodlight-fives.nations.v1`, one more row in SAVES). TEAMS stays the 16 clubs: a country's squad opens to look at only (COUNTRIES CANNOT BE EDITED). TOURNAMENT WINNERS counts either cup.
   - **Not touched:** `src/sim/`, the career, the TEAMS save (16 clubs, byte for byte), an existing SUMMER CUP save, the twelve challenges and the daily one (the dailies of 1,100 dates compared with v34.1's: the same).
   - **Released on top of v34.2 (31 Dec, on the user's word, "add all new things to main"):** the build had waited on an older main and was merged at release; the only conflicts were README's file list, the protocol line and its check. Online's `PROTOCOL` is 8, one step for both changes of this release: v34.2's slower stamina bar (the match plays differently) and the team ids 0-31 in `pick` and `start`. sw.js v35, 99 files. `relay/` and `server/` unchanged: nothing to deploy.
   - **Checks at release:** on the merged build every Node suite (`test:teams` 32: the data rules and the kit clashes for every pairing of the 32, club v country too; `test:tournament` 19: whole Nations Cups, old saves, fuzz; `test:story` 123, `test:story-ui` 152, `test:career` 46, rollback 66, direct 39, snap 46, the rest as before), the fingerprint 73/73 and `sim_matches` equal to the reference; in the hidden test browser `test:online` 92 (a country each: BRAZIL v BRAZIL), `test:teams-ui` 116, `test:tournament-ui` 39, `test:saves` 47, `test:pwa` 15 (99 files). The 16 browser suites then run on GitHub from the `test` branch before main moves. Looked at: the NATIONS pages, a country v a club, the choice of cup.
   - **For the play-test:** the NATIONS pages in the pickers (flags, kits that never clash, a country v a club), a NATIONS CUP from the draw to the final, and an online match with a country each.

## Phase 8.5: online that stays smooth (31 Dec 2026, DONE and verified; not play-tested)
The user play-tested online with friends in one city, each on home Wi-Fi: every match lagged and stuttered. Spec docs/specs/phase8-5-online-direct.md, with the measurements and "Decisions taken".
   - **Why it lagged:** the relay is a long way round for some providers (a round trip of 110-280 ms between two players a few kilometres apart), and 7.2's rollback stopped at 200 ms. Several pairs at once is not a cause (a room is its own object).
   - **Stage 1, the netcode:** an input delay of 2-4 ticks chosen at kick-off from the players' round trip (`start` carries `dl`); ROLLBACK_MAX 12 -> 16; every input message repeats all unacknowledged inputs (MAX_SEND 64) and is sent again while any is owed; the clock eases from 11 ticks ahead (slow motion before a stop); the host holds its first tick for the guest's start; the online tick clock starts half a tick in; corrections are eased on screen (render-time offsets, the match untouched).
   - **Stage 2, the direct link:** new src/online/rtc.js - one unordered, no-retransmit WebRTC data channel between the two browsers for the input messages only; the relay passes its signalling (`{ t: 'rtc' }`) and stays the control plane (lobby, pause, the host's state, leaving). Public STUN only. The path is chosen by measured round trip (K_PING / K_PONG on each); "doubt" sends by both paths; a dead link is closed and the host tries again (3, 10, 30 s; counted afresh after a link that held a minute). The lobby says DIRECT n MS or PING n MS.
   - **Reviewed and hardened (two independent reviews, then fixes with a check for each):** a resync is a rollback on the guest, never a jump (the host sends the tick the guest has reached; 26 saved states); a hash from before a resync is not compared (no false second desync on a link that reorders); resends back off to four a second while the other page runs no frames; the tick clock keeps its half-tick offset after a replay and a stall; a direct link that turns 45 ms slower than the relay hands the inputs back and is retaken when it is not (the relay measured afresh first, so a home network's bad moment keeps the link); doubt counted in ticks (as fast on a 30 Hz screen); the other page cannot replay the relay's own words, flood offers or candidates, or fake a pong.
   - **Numbers:** PROTOCOL 7 (6 was the countries build's number while it waited and never went out; the countries were released as 8). sw.js v34 here. `relay/` and `server/` unchanged: nothing to deploy.
   - **Privacy:** with a direct link each browser learns the other's public IP address, and two public STUN servers see the players' addresses (README, Online).
   - **Not done (stage 3):** relayed media for pairs that cannot connect directly (Cloudflare TURN or a small regional server); to be decided after a play-test.
   - **For the play-test:** two homes on different providers: does the lobby say DIRECT, what the number is, and how the match feels; then the same with one player on a phone's hotspot.

## Working rules (apply to every phase)
- **Process:**
  - Deliver phase by phase. At the end of each phase:
    - every test suite passes;
    - show the user screenshots;
    - stop so they can play it before the next phase starts.
  - Write a detailed spec for a phase, then build it, using an agent if large; **agents run on Opus only, never Sonnet**.
  - Verify the agent's work yourself: run the suites and look at screenshots.
- **Keep the test load down (the user's rule, 17 Dec 2026).** A full run of every suite kept the Mac at 8+ busy cores for a long time.
  - **After a change, a merge or an agent's step:** run only the suites for what it touched (the table under "Test suites and ports" says what each covers). Add the Node-only checks that guard the engine whenever sim code changed: `npm run test:engine`, `node tools/sim_fingerprint.mjs` and the `sim_matches` diff. They are cheap.
  - **The full verification** (every suite, below) runs **once, just before a push**, not after every step or merge.
  - **The `calibrate*` and `measure:*` scripts** simulate hundreds of matches on every core. Run them only when balance is being tuned or a spec asks for their numbers.
  - **One browser suite at a time**, never two at once. Every browser suite launches Chromium with the GPU flags (`--use-angle=metal`), as `npm test` does: without them Chromium draws in software on the CPU.
- **The engine must give identical results unless a feature is switched on.** Every engine change is opt-in: a new createMatch option, a new input-slot field, or a per-match multiplier that is exactly 1 by default.
  - `node tools/sim_fingerprint.mjs` currently has **62 cases** (34 original + 6 auto-switch + 4 weather + 5 feel + 5 co-op + 3 cage + 5 fouls). All must stay identical.
  - Add new cases only after confirming the existing ones are unchanged, then `--write`.
  - `node tools/sim_matches.mjs` output must equal `tools/sim_reference.txt`, except the us/tick line.
  - The career calibration (`npm run calibrate`) and `calibrate:difficulty` must keep passing.
- **No allocation per frame in match paths.** Prebuild strings and objects at kick-off. The allocation check in `npm test` measures this.
- **Never add a property to a sim object after it is built** (the match, its teams, players, the ball), tests included. One extra property changes the object's hidden class, and V8 then deoptimizes the sim: every later match in that page allocates (a test's `m.__tag` cost about 1000 B/frame). To find the same match again, keep a reference on `window` and compare by identity.
- **Screens:**
  - Palette-exact: 32 colours.
  - Menus are 400×225; title and matches are 320×180.
  - The 6×8 font.
  - No overlaps. `tools/frame_check.mjs` checks text overlap on menus.
- **Storage:** each new feature gets its own key, `floodlight-fives.<thing>.v1`, with a strict decoder that never throws and falls back to defaults (pattern: src/teams/teams.js, src/records.js, src/settings.js).
- **New screens** follow `create*Ui({input,sfx,storage})` → `{open, update, draw, screen, ui}`, plus a SCREEN value in main.js and branches in handleUi, render and frame.
- **New files must be added to the `sw.js` precache list**; `test:pwa` checks the list matches the files on disk. Bump `VERSION` in sw.js whenever the game changes.
- **Do not change** the user's machine outside the project without an explicit yes. A "how do I" question is not a yes. That covers router settings, firewall, global config and installs.
- **No paid fal jobs** without stating the cost first.
- **Keep the user's email and personal details private.**
- **Browser tests are slow** on this machine (up to about 5 min each). Run them one at a time. Key presses can land in one slow frame; `R.press` in playtest_career.mjs waits for frames between keys.

## Test suites and ports
| Script | What | Count now |
|---|---|---|
| `npm test` (port 8137) | main browser playtest | 125 |
| `npm run test:engine` | engine checks (a)–(z); (z) the deterministic-math guard and dmath against Math.* | all pass |
| `npm run test:replay` | replay ring and frame layout | 16 |
| `npm run calibrate:pens` | shoot-out balance bands | 6 bands PASS |
| `npm run test:teams` | club and country data and logic | 32 |
| `npm run test:career` | career logic (`--extras`: Phase 4 checks only; `--control`: the pro's CONTROL choice only) | 46 |
| `npm run test:career-control` | the pro's CONTROL row and marker: the pre-match screen and the HUD through their real code, in Node | 29 |
| `npm run lint:story` | the career story's catalogues against the contract (text budgets, effects, bets, follow-ups) | OK |
| `npm run test:story` | the career story's engine: what arrives and when, replies, bets, the rival, the months and the awards night, the save (v1 stories too), the same results with and without it | 123 |
| `npm run test:story-ui` | the phone, a message, a front page, a scene and the awards night through their real code, in Node | 152 |
| `npm run calibrate` | career balance bands | PASS |
| `npm run calibrate:difficulty` | 5 club levels evenly spaced | PASS |
| `npm run test:records` | records/achievements | 52 |
| `npm run test:tournament` | cup logic (SUMMER CUP and NATIONS CUP) | 19 |
| `npm run test:training` | drill and tutorial logic | 11 |
| `npm run test:ws` | WebSocket framing | 41 |
| `npm run test:relay` | the cloud relay (`--live <url>`: against a running one) | 29 |
| `npm run test:career-ui` (8139) | career screens (the story's scenes, front pages and awards night are on only in its pro block and its two story blocks) | 174 |
| `npm run test:teams-ui` (8145) | club and country screens, co-op menus, PITCH | 116 |
| `npm run test:extras` (8149) | extras, stats, commentary, settings | 114 |
| `npm run test:pwa` (8147, plus 8146) | installable app, offline, updates on the next load | 15 |
| `npm run test:tournament-ui` (8151) | SUMMER CUP and NATIONS CUP screens | 39 |
| `npm run test:training-ui` (8153) | tutorial and drills | 26 |
| `npm run test:touch` (8155) | touch controls (phone contexts) | 40 |
| `npm run test:online` (8157, plus 8158 python) | host + guest pages, server on 127.0.0.1 only; the static-site + relay flow; rollback (the input delay, latency, desyncs, replays, message rate) and the snap fallback; a direct link between two pages (taken, eased corrections, cut and remade) | 92 |
| `npm run test:controls` (8159) | key rebinding, hints, rumble, the 1b keys and OK guards, replay hold | 50 |
| `npm run test:saves` (8161) | save export / import | 47 |
| `npm run test:music` (8165) | title and menu music (writes .playtest/music/*.wav) | 37 |
| `npm run test:challenge` | challenge rules, stars, daily seed (bot-daily: 20 games a day) | 19 |
| `npm run test:challenge-ui` (8163) | challenge screens and matches | 28 |
| `npm run test:snap` | online snapshot format, adaptive guest delay, net.js relay choice, rollback dispatch | 46 |
| `npm run test:rollback` | online rollback: state codec coverage / round trips / hidden classes, two peers through a fake link, stall, desync recovery, time sync, the input delay, a lossy / repeating / reordering link, the session's rules one at a time (message size, stale messages, a jump, the tick a resync is sent for, resending), cost | 66 |
| `npm run test:direct` | online play's direct link with a fake clock, relay and WebRTC: signalling, the path the inputs take, doubt, a dead link, the retries, a slow link handed back to the relay, what a hostile page may send; two real sessions over both paths (cut both ways; one way with a 30 Hz guest) | 39 |
| `npm run test:xengine` (127.0.0.1, a port the system picks) | dmath's bits and 34 whole matches: the same fingerprint in Node and a Chromium page | 5 |
| `npm run icons` (8148) | regenerates icons | – |
| `npm run measure:feel` | feel numbers per level (not a pass/fail) | – |
| `npm run measure:career` | career seasons with/without injuries (not a pass/fail) | – |
| `npm run measure:fouls` | fouls and penalties per match by level (not a pass/fail) | – |
| `npm run measure:stamina` | fatigue per role (not a pass/fail) | – |
| `npm run measure:subs` | CPU subs per match (not a pass/fail) | – |
| `npm run measure:chips` | chips v the keeper: on his line, come out, a breakaway, RUSH KEEPER (MET / MISSED per spec target, not a pass/fail) | – |
| `npm run measure:support` | team shape: support runs, defenders' line, goal side, loose balls (not a pass/fail) | – |

- **Ports in use:** 8137, 8139, 8145, 8147, 8148, 8149, 8151, 8153, 8155, 8157, 8158, 8159, 8161, 8163 and 8165.
- **Never use:** `npm run serve` (8080, the user's play server), `npm run server` (8090, LAN) or port 3000 (the user's website).
- **Full verification** (only before a push; see "Keep the test load down" under Working rules): run every suite one at a time, plus `node tools/sim_fingerprint.mjs` and the `sim_matches` diff. A script for this lives in the session scratchpad (`verify.sh`); the scratchpad may be cleared.

## Current menu layout (for reference)
- **Title rows (7, spacing 8 px):** 1 PLAYER, 2 PLAYERS (then VERSUS / TOGETHER VS CPU), DIFFICULTY (5 levels, remembered), CAREER, TOURNAMENT, TEAMS, EXTRAS.
- **EXTRAS:** TRAINING, ONLINE, RECORDS, ACHIEVEMENTS, SETTINGS. Rows are defined in `EXTRAS_ROWS` in src/extras/ui.js. Any playtest that walks these rows must follow this order.
- **SETTINGS (13 rows since prio 1):** started as COMMENTARY, STATS PAGE, AUTO-SWITCH, SHOOT-OUTS, REPLAYS, WEATHER; SCREEN EFFECTS (`screenFx`) is the 12th row, after FOULS and before CONTROLS. The difficulty is stored here too. Playtests that walk the rows (test:extras, test:controls) follow this order.
- **SCREEN values in main.js:** TOURNAMENT = 5, TRAINING = 6 (online has its own screens too).
- **Achievements (21, in src/records.js):** FIRST WIN, HAT-TRICK, CLEAN SHEET, THRASHING, GIANT KILLER, COMEBACK, HARD WIN, TEN WINS, FIFTY GOALS, PLAYMAKER, DERBY DAY, MIRROR MATCH, TOP OF THE CLUB, CAREER DEBUT, LEAGUE CHAMPIONS, CUP WINNERS, SHOOT-OUT WIN, SCORE A CHIP, TEAM PLAYERS, TOURNAMENT WINNERS, GRADUATE. Later phases append to the list.
- **Record modes:** 1p, 2p, coop, career (online is not recorded; training drills keep best scores in `drills`).

---

## Phase 2: on the pitch (DONE; the specs in docs/specs/ describe what was built)
Four features, in this order: shoot-outs, new moves, replays, weather.

### 2.1 Playable shoot-outs
- **Engine state.** A new state `ST.PENS` in src/sim/defs.js, as a NEW case in the `stepMatch` switch (match.js); the existing cases are unchanged.
  - It is entered only after FULLTIME, only when the new createMatch option `pens: true` is set and the score is level. That keeps the fingerprints identical.
- **New `src/sim/pens.js`:**
  - Places the taker on the spot and the keeper on the line (follow the `doRestart` pattern).
  - 5 kicks each, alternating, then sudden death.
  - Takers come in `PEN_ORDER` order (career/flow.js: `[3,4,2,1,0]`).
- **Human taker:** aim with the stick and hold/release SHOOT to charge, using the existing `doShoot`.
- **Human keeper:** stick direction plus PASS or SHOOT to dive. This is new code, in the PENS path only. Today a human never controls the keeper.
- **CPU taker:** picks a corner, with error from the player's shooting attribute.
- **CPU keeper:** the existing `keeperThink` shot read.
- **Goals in PENS** are counted by a new branch in `collideWorld`. They must NOT call `scoreGoal`, because that would change the score and glog.
- **Where shoot-outs happen:**
  - tournament knockouts (phase 3);
  - career cup ties the user plays;
  - an optional SETTINGS row "DRAW → PENALTIES" for friendlies (default OFF).
- **The career commit is the delicate part:**
  - Today `commitCareerMatch` (main.js) commits at the first FULLTIME frame. It must move to "match over": FULLTIME with no shoot-out due, or PENS finished.
  - `F.playRound` gets `opts.pens`, used only for the user's own played fixture (flow.js ~902-907, ~932-936).
  - When the page is closed mid-shoot-out, SIM TO FULL TIME is used, or the game reloads, keep the existing simulated shoot-out (`shootout()` in career/schedule.js).
  - `checkPens` in save.js already accepts any unequal pair on a level cup tie.
- **Result screen** (`drawResult`, ui.js): show penalties in every mode, not just career.
- **Records:** add a SHOOT-OUT WIN achievement, and count shoot-out results.
- **Tests:**
  - engine tests for PENS: scoring, sudden death, the human keeper dive, the CPU taker;
  - a career test that the commit happens after the shoot-out, plus the fallbacks;
  - playtest checks for the shoot-out screens.

### 2.2 New moves (HUMANS ONLY; the user decided "humans first, CPU later")
- **A new SKILL key per player:** P1 `L`, P2 `;` (Semicolon), gamepad Y.
  - Add them to src/input.js (the `K`/`CODE` maps, `_slot`, `_mergePad`) as NEW slot fields `skill` and `skillPressed`.
  - The fingerprint's scripted pad never sets them, so the fingerprints stay identical.
  - Check that `L` and `;` don't clash with any menu/text-entry key handling.
- **SKILL + SHOOT = chip shot:** a high, slower lob over the keeper. Add a chip branch in `doShoot` with new `KICK.chip*` constants in config.js.
- **SKILL + PASS = through-ball:** played into space ahead of the receiver, with more lead and pace than a normal pass. Add a branch in `doPass` (normal lead is `KICK.passLead` 0.75).
- **SKILL tapped alone = one-two:**
  - A short pass to the nearest team-mate. You KEEP control of the passer, who runs forward.
  - The receiver plays it back first time into the passer's run.
  - Use `m.passTarget`/`m.passFrom` and a new `team.giveGo` record. Normally control moves to the receiver; not in this case.
- **The CPU must NOT use the moves yet.** Teaching the CPU is a later step that rewrites the fingerprint on purpose.
- **Also:** update the controls help on the title, the README controls table and the tutorial text (phase 3).
- **Achievement:** SCORE A CHIP (a goal from a chip).
- **Tests:** an engine test for each move (ball height, speed, lead, the give-and-go return), and a fingerprint check that it is unchanged.

### 2.3 Goal replays
- **Recording.** New `src/replay.js` keeps a ring buffer of about 6 s (360 ticks) in a PREALLOCATED Float32Array:
  - for each player: x, y, frame, dir, flip, jump;
  - the ball: x, y, z, roll, vx, vy;
  - the match state and any events.
  - Record in main.js `tick()` after `stepMatch`.
- **Playback.**
  - **Trigger:** on EV.GOAL, main.js stops calling `stepMatch`.
  - **How it plays:** the clip plays through a "replay view" object with the same fields `scene.draw` reads (scene.js `_entities` ~255-316, `_target` ~68-84), first at real speed, then in slow motion.
  - **Overlay and skipping:** a "REPLAY" tag shows. Any key skips.
  - **Afterwards:** stepping resumes and the sim continues exactly where it left off.
  - The sim is untouched, so results stay identical.
- **Settings:** a REPLAYS ON/OFF row (default ON). Tests turn replays off unless a test is about them.
- **Online play (phase 5) reuses this snapshot format.**
- **Tests:** a replay plays and can be skipped; zero allocation per frame with replays on; match results are identical with replays on and off.

### 2.4 Weather and pitches
- **Conditions** (new `src/weather.js`):
  - weather: CLEAR, RAIN, SNOW, WINDY;
  - time of day: NIGHT (today's look), DUSK, DAY.
- **Look:**
  - **Pitch texture.** `buildPitch` (procgen.js ~580-665) gets parameters for mud patches, snow cover and stripe strength. The texture is swapped with `renderer.updateTexture`.
  - **Particles.** Rain and snow are drawn between `_entities` and `flush` (scene.js ~180) and are preallocated.
  - **Light.** `Scene.draw` reads a per-match ambient light instead of the fixed `LIGHTING.ambient` (config.js ~188-207). DAY turns the floodlights down.
- **Feel.** Per-match multipliers on `m`, exactly 1 by default, keep the fingerprints identical:
  - ball grip;
  - player speed;
  - wind drift.
  - They are applied in `updateBall` and the player-speed line (match.js ~400).
  - The AI's copy of the friction model (`ai.js` perceive / prepBall / ballAt) must read the same factor through its `S` scratch.
- **Choosing the weather:**
  - **Friendlies:** a WEATHER choice on the match-up (vs) screen: RANDOM / CLEAR / RAIN / SNOW / WINDY. LEFT/RIGHT on the vs screen already open the squads, so design the control, e.g. an UP/DOWN row.
  - **Settings:** a default weather row.
  - **Tournament and career played matches:** seeded random.
  - **CPU-vs-CPU simulations:** always CLEAR, so the career balance does not change.
- **Tests:** palette-exact screenshots of every weather and time of day; physics multipliers at 1 give identical results; allocation stays zero with rain on.

---

## Phase 3: new modes (DONE; original plan notes, the specs describe what was built)
### 3.1 Club tournament: "SUMMER CUP"
- **Title menu:** a new TOURNAMENT row. Update every playtest that walks the title rows.
- **Format:**
  - 16 clubs: 4 groups of 4, each playing 3 matches.
  - The top 2 of each group go to the quarter-finals, then semi-finals and the final.
  - Knockout ties use the playable shoot-out (2.1).
- **Players:** 1 or 2 humans; in 2P each picks a club, and they can meet. Co-op (3.2) is also allowed.
- **Club edits from TEAMS** (names, codes, line-ups, tactics) apply.
- **Code:** new `src/tournament/` (`logic.js` pure and Node-runnable, `ui.js`, `screens.js`), stored under `floodlight-fives.tournament.v1`.
  - A `live` flag plus recovery after a page close, like career `recoverLive`.
- **Reuse from career/schedule.js:** `shootout`, `tieWinner`, `matchSeed`, `addToTable`. The 8-club helpers (`drawCup`, `standings`, `emptyTable`) are copied and generalised inside the tournament module; career code is not edited.
- **CPU-vs-CPU games:** `Teams.matchSpec(e,h,a,[false,false],level,seed)` → `createMatch(Teams.matchOpts(...))` → a local `runToEnd` → `F.summarize`. This is the pattern in tools/teams_test.mjs (~528-543). `F.simulate` cannot take a teams spec.
- **Screens (400×225):** group tables, fixtures, bracket (borrow career's `drawTie`), result.
- **Achievement:** TOURNAMENT WINNERS.
- **Tests:** `tools/tournament_test.mjs` (Node) and a playtest on a new port.

### 3.2 Two players together vs the CPU (co-op)
- **Engine, opt-in:**
  - A second controller per team: `team.ctrl2`, `team.selected2`, and a createMatch option (e.g. `ctrl0b`).
  - `humanCmd` runs for both.
  - `switchSelection`, `takeBall`, `doPass` and auto-switch never select the player the other human controls.
  - In ai.js (~457) the single `human` index becomes two, both skipped.
  - With no second controller, every path is identical to today.
- **HUD:** two markers (P1 and P2 colours). main.js `focusOf` follows the ball carrier or the midpoint between the two.
- **Menus:** 2 PLAYERS asks VERSUS or TOGETHER VS CPU.
  - `Teams.matchSpec` humans becomes a per-side count, and `matchOpts` maps both slots to team 0.
  - The result screen uses the 1P verdict (YOU WIN / YOU LOSE).
- **Input:** `input.twoPlayer` already gives two key sets and pad slots.
- **Also:** co-op is available in the tournament. New fingerprint cases are added for co-op.

### 3.3 Training and tutorial
- **Location:** a TRAINING row in EXTRAS, in a new `src/training/`.
- **Tutorial:** step by step on the real pitch: move, sprint, pass, shoot, charge and curl, tackle, then chip / through-ball / one-two. Each step shows a prompt and completes when the matching game event is seen.
- **Drills:**
  - shooting gallery: goals against the keeper in 60 s;
  - passing through gates;
  - dribble slalom;
  - penalty practice, reusing PENS.
- **Engine, opt-in:**
  - `m.drill` places the players.
  - Players not in the drill get `p.off`: off the pitch and ignored by the AI and collisions. It is false by default.
  - A drill clock replaces the match clock.
- **Best drill scores** go to records.

---

## Phase 4: career extras (save format v2) (DONE; original plan notes)
- **Determinism.** All randomness goes through `withRng` (flow.js ~52-58), so careers stay deterministic.
- **Injuries:**
  - After each round, each player who played has a small chance of injury. The chance rises at low fitness. An injured player misses 1-4 rounds.
  - Injured players are left out of `pickFive`, `rotatedLineup`, `repair`, `swapLineup` (refused with "INJURED") and `buildSpec`.
  - Injuries are shown on the squad and report screens.
- **Suspensions:**
  - The engine has no fouls, so bookings are drawn in the career layer from each player's tackles (pstat TACKLES).
  - 3 bookings bring a 1-round ban; a rare red card brings a 2-round ban.
  - The same exclusions apply as for injuries.
- **Contracts:**
  - Each player gets 1-4 years.
  - At the end of a season, players with expiring contracts ask for a renewal fee: pay it or they leave as free agents. CPU clubs renew automatically.
  - The fee goes through a new `ledger.fees`.
  - The budget invariant (career_test.mjs ~114-119, save.js ~283-288) becomes start + gate + tin − tout − fees − academy = budget.
- **Youth academy:**
  - At the end of each season the academy offers 3 prospects (`youth()` with potential shown as stars). The user promotes one or none.
  - The academy level (1-3) can be upgraded with budget (`ledger.academy`). A higher level means better potential.
- **Save v2:**
  - New fields: `inj`, `ban`, `book`, `con` on each player; `ledger.fees`/`academy`; `state.academy`.
  - `decode` upgrades a v1 save by filling defaults BEFORE the strict check, so existing careers keep working.
  - Update `PKEYS`, `TOP`, `checkPlayer` and `check()` (save.js) and `blankState` (flow.js).
- **Tests:**
  - career_test: new invariants, a v1→v2 upgrade check, new mutation cases (the 'save-reject' count message).
  - Re-run `calibrate`; balance bands may need a small, intentional retune, so tell the user.
  - playtest_career: checks for the new screens.

---

## Phase 5: reach (DONE; original plan notes)
### 5.1 Touch controls
- **Code:** new `src/touch.js`. The controls appear only once a touch is seen.
- **On-screen controls:** a virtual stick on the left; PASS, SHOOT, SPRINT and SKILL buttons on the right. They are drawn in the letterbox bars when there is room, and over the pitch corners otherwise.
- **Input:** touches fill a pad-shaped state merged with `_mergePad` in `input.tick()`.
- **View coordinates:**
  - `((clientX - rect.left) * dpr - renderer.vx) / renderer.scale` for 320×180;
  - the menu view uses `renderer.mvx` / `menuScale` (400×225).
- **Menus:** tap a row to choose it, swipe to move, with a BACK button.
- **Renaming:** focus a hidden `<input>` so the phone keyboard opens.
- **Tests:** Playwright with `hasTouch`.

### 5.2 Online play
- **User decision:** a small server file in the repo is OK ("we can do the server for 1MB"). It runs on the user's laptop ONLY while playing.
  - Copy-paste codes and free cloud hosts were offered and not chosen.
- **Server:** `server/server.mjs`, zero dependencies, well under 1 MB.
  - It serves the game files and a minimal WebSocket (`node:http` + `node:crypto`).
  - Rooms of 2 with a 4-letter code.
  - It logs nothing and stores nothing.
  - It starts with `npm run server` and prints the LAN address a friend should open.
- **Netcode, host-authoritative.** Math functions can differ slightly between browsers, so the guest never simulates.
  - The guest sends its input slot to the host when it changes.
  - The host fills team 1's slot from those messages.
  - About 30 times a second, the host sends snapshots in the REPLAY format (2.3), plus the score, clock and events.
  - The guest interpolates between snapshots, renders them, and plays sounds from the events.
- **Screens:**
  - ONLINE in EXTRAS: HOST shows the code; JOIN takes a typed code, reusing the name-entry screen.
  - Each player picks a club on the pick screens, then the shared vs screen.
  - On disconnect, "OPPONENT LEFT" shows, then the title.
- **Reach:**
  - The first target is a friend on the SAME Wi-Fi.
  - A friend elsewhere needs router port forwarding or a hosted copy. That is outside the project: ask the user before touching anything.
  - macOS may ask once whether Node may accept connections. That choice is the user's.
- **Tests:** `tools/online_test.mjs` starts the server, opens two Playwright pages (host and guest), plays a short match, and checks that the guest sees the same score and clock.

---

## Later (after phase 5, or when the user asks)
- **The CPU uses chips, through-balls and one-twos.** The fingerprint is rewritten on purpose and the calibrations re-checked.
- **Career difficulty eased like club matches.** Offered; the user has not asked yet.
- **Auto-switch tuning** after the user's real play feedback.
