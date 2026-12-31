# Phase 8.2: Moments (v33)

Why: something to play in a minute. Twelve short scenes of 10-20 s, told as one player's rise from a park pitch to a cup final. Inspired by the bite-size levels of story football games; all names, scenes and words are our own.

## How it plays
- Title row MOMENTS (second, under PLAY NOW). The list: 12 scenes in three chapters of four (THE PARK, THE CLUB, THE FINAL), each with its best stars; the total out of 36. One star opens the next scene; a locked one says what opens it.
- **The brief:** two lines of story, then **all three star targets**, then ENTER - PLAY. The targets also show, small, during the scene.
- **The scene:** a 0.6 s freeze so the player can read the picture, then live. Normal controls on keyboard, pad and touch. A countdown shows.
- **It ends** on a goal, when the other side controls the ball for 0.7 s, when their keeper holds it, when the ball goes out, or at time up. Defending scenes end on their own terms.
- **The result:** stars, what was met and what was not, then NEXT (selected when a star was won), RETRY (selected otherwise), SHARE, LIST. Retry is instant, with no reload and no waiting. No energy, no timers, nothing to buy.
- **Fail fast, retry faster:** from the end of a failed scene to playing again takes one key press and under 1 s once the panel takes input.
- `R` is free: retries at any time in a scene, if the key is not bound to something else. On a gamepad: R3 (the right stick pressed in), always.

## The twelve
Star 1 is the scene itself; 2 and 3 are cumulative, as in challenges. Tune positions, levels, times and the third target freely, but keep each scene about its one idea and write the changes down.

| # | Scene | Idea | Stars 2 / 3 |
|---|---|---|---|
| 1 | FIRST TOUCH | score from close, the keeper beaten already | within 5 s / within 3 s |
| 2 | ONE ON ONE | beat the last defender and score | within 10 s / without passing |
| 3 | GIVE AND GO | a one-two opens the defence | score / score from the one-two |
| 4 | WIN IT BACK | tackle the carrier, then score | within 12 s / within 8 s |
| 5 | OVER THE TOP | the keeper charges out: chip him | with a chip / within 4 s |
| 6 | ROUND THE BLOCK | a curled shot round a defender | with a charged shot / into the far side of the goal |
| 7 | THREAD IT | a through-ball to a runner | an assist / first-time finish |
| 8 | TWO ON ONE | a counter against one defender | after a pass / within 6 s |
| 9 | FROM DISTANCE | a long shot | from 120+ px / first shot |
| 10 | HOLD OUT | a goal up, 12 s to survive | no shot on target against you / win the ball |
| 11 | LAST KICK | the last seconds, a goal down | within 8 s / a team-mate's assist or a chip |
| 12 | THE FINAL | one penalty to win the cup | into a corner / at 80%+ power, in a corner |

## Code
- New `src/moments/logic.js` (scenes as data, placing players, judging; pure, runs in Node), `ui.js`, `screens.js`. Follow `src/challenge/` for the flow and `src/training/logic.js` for placing (`place`, `giveTo`, `allOff`, `drillLive`). Share code rather than copy it where that is clean.
- The match is the engine's 1p with the opt-in `drill`, club kits and names. The hero is player slot 3, called by the surname in the story (one invented surname throughout).
- **The only engine change is an opt-in `drill.rush`**: today keepers never come out in a drill (`src/sim/ai.js`), and scene 5 needs it. Off: bit-identical. Scene 12 uses the existing penalty code.
- Saved under `floodlight-fives.moments.v1`: strict decoder, never throws, defaults when damaged; added to `src/saves.js`. Moments do not count as matches. No new achievement in this version.
- SHARE calls `src/share.js` (docs/specs/phase8-4-share.md). Until that is merged, code against its interface with a local stub.

## Checks
- `npm run test:moments` (Node): a scripted player gets 3 stars in **every** scene through the normal input slot; an idle player gets 0 in every scoring scene; a clumsy one (late, badly aimed) gets 1 star in most of chapter 1; the judge on made-up end states; the save decoder fuzzed; locks.
- `npm run test:moments-ui` (port 8167): list, lock, brief, scene, fail, retry, result, next, quit; keyboard and touch; palette and overlap checks; no allocation per frame; best stars survive a reload.
- test:engine, fingerprint 73/73 and the sim_matches diff for `drill.rush`.
- Screenshots of the list, a brief, every scene's opening picture and a result.

## Decisions taken
- **The hero** is K. KIPPS, team 0's slot 3 in every scene, with his own skills (the engine's player multipliers: speed 1.04, aim 0.75, power 1.05, passing 0.9). The clubs are the default ones (not the player's edits), so the story is the same for everyone: the park BRN v CVW, the club TID v MRK / CRG, the final SEA v PHV.
- **Scene lengths** are 10-14 s (the spec says 10-20): every scene is about one quick idea. THE FINAL gives 10 s to take the penalty.
- **Tuning against scripted players** (tools/moments_bots.mjs), each change for the scene's one idea: FIRST TOUCH's keeper lies in the mud for 2.6 s (the engine's own stun) and the last defender starts far back and slow; ONE ON ONE's defender has 0.75 speed and 0.25 tackling ("socks round his ankles") and Kipps starts 222 px out, so a shot from there does not go in; GIVE AND GO's second defender chases from behind, so the one-two really opens the way; WIN IT BACK's show-off is slower (0.8) and at ROOKIE; ROUND THE BLOCK's defender is a fridge (he does not move or tackle); FROM DISTANCE at ROOKIE, Kipps starts 195 px out and the near defender is out of the shooting line; TWO ON ONE's defender tackles at 0.6; HOLD OUT at NORMAL, your second defender tackles at 0.3. Levels: the park ROOKIE, the club EASY, the final NORMAL.
- **Third targets changed:** none of the spec's twelve; HOLD OUT's third ("win the ball") is won only by the player you control (not a mate or the keeper), WIN THE BALL BACK YOURSELF, so standing still never wins it.
- **How a scene ends**, beyond the spec: 2 s after a shot of ours that nobody has picked up since (a miss off the post, a parry rolling away), NO GOAL, rather than waiting for the clock. WIN IT BACK starts with them on the ball, so the 0.7 s rule counts only once we have had it. A defending scene ends WON IT! when our side wins the ball, SAFE! when the ball goes dead or at time up, THEY SCORED on a goal. The penalty ends with the kick (NO GOAL once the flight is over) or at time up.
- **Rules read from the match:** a chip from the goal log; a charged shot = the shot had spin (the engine curls a shot held past 0.35); the far side = the ball went in on the other side of the goal's middle from where Kipps started; first time = struck within 0.6 s of getting the ball; a corner = 15 px or more off the goal's middle; power = the charge of the strike.
- **The HUD** is the scene's own (src/moments/screens.js), not drawHud: the scene plate where the scoreboard sits (its name, the story's score, the seconds left in tenths), the targets plate top left (green once met, salmon when missed, at the end), the human's marker (training's), the penalty's aim mark (ui.js aimMark, now exported). READY? during the 0.6 s freeze, GO! for half a second, the big end word for 0.7 s, then the result panel alone.
- **The result panel** has four rows, NEXT / RETRY / SHARE / LIST; a row that cannot be used (no next scene open, no star to share) is grey and the cursor skips it. NEXT opens the next scene's brief rather than playing it at once, so its story is read first. ESC on the panel goes to the list. It takes ENTER from 1.1 s after the end (0.7 s word + OK_GUARD); a retry is playing again after its 0.6 s freeze.
- **R** is a new UI action (input.js UI.RETRY), raised only while no player's binding uses the key. It retries in play, paused or on the result.
- **SHARE** is the challenge pattern: momentLine(name, stars), the hook only while the result panel takes OK with a star, the token that ignores a late outcome, the pad message.
- **The save** is `{ "v": 1, "stars": { "<scene id>": 1..3 } }`; anything else is refused and loads as no stars. It is the SAVES screen's eighth key (MOMENTS, "N/36 STARS"); with more than six items the ON THIS BROWSER list is 11 px apart and the import list 10 px.
- **The title row** MOMENTS is the first row on this branch (lane A puts PLAY NOW above it); ESC from the list comes back to it.
- **The clumsy check** ("1 star in most of chapter 1") is read as at least one star: a beginner who waits 1.5 s, aims 14 px off and holds shots half as long still opens the next scene in all four park scenes.
- **"Shoot at once"** (the rush bot) wins 3 stars only in FIRST TOUCH, whose idea that is. Elsewhere at most 1 seed in 8 (FROM DISTANCE: a weak early shot that the keeper misjudges). The engine's keepers save hard long shots more often than soft ones; that is the engine's, left alone.
- **FIRST TOUCH removed (30 Dec 2026)**, after the owner's play-test: a tap-in past a keeper lying in the mud was a poor first scene, and a player who opens MOMENTS is taken to know the basic controls, so nothing teaches them here and nothing replaces it. Now 11 scenes and 33 stars: THE PARK has three (9 stars), THE CLUB and THE FINAL four each. ONE ON ONE is the first scene, always open, and its brief opens the story (SUNDAY MORNING IN THE PARK). The table and the entries above are as first built. The list's rows follow each scene's chapter (src/moments/screens.js). A save that still names `first-touch` is not damaged: that id is ignored, the other stars load, and the next save leaves it out. "Shoot at once" now wins no scene, and the clumsy player must get a star in all three park scenes.
- **The scripted players, after the keepers learnt to save long shots (30 Dec 2026, docs/specs/keeper-long-shots.md).** No scene changed. FROM DISTANCE's good player shoots harder and from nearer the middle (from about 155 px at nearly the full bar; before, from 162 px at half of it): 3 stars in 97 of 200 other seeds. LAST KICK's lets the mate carry the ball for 0.75 s while the hero runs into the box, and shoots hard from about 72 px (before, a soft first-time shot from 132 px): 131 of 200.

## The day's Moment (30 Dec 2026)
One scene a day, the same for everyone, new at midnight UTC (the DAILY challenge's convention). It is the row above the story in the list, always open.
- **Made from the date** (`logic.js dailyMoment(date)`, a date-seeded Rng of its own): one of eleven templates on the story's shapes (BREAKAWAY, THERE AND BACK, PICKPOCKET, RUSH HOUR, ROUND THE HOUSES, MIND THE GAP, DOUBLE TROUBLE, LONG SHOT, PARK THE BUS, STOPPAGE TIME, SPOT KICK), the two clubs (KIPPS on loan at the home one), the time of day, the set-up mirrored top to bottom or not, small moves of the places, the seconds, the level and some of the star rules. Existing rule kinds only; no engine change; weather always CLEAR.
- **Order:** blocks of eleven days, every template once a block in an order of its own, never the same two days running.
- **Even days:** a template that leans on beating their keeper or outrunning a defender only draws clubs of so many stars, and a club of 4 or 5 stars takes a level off.
- **Stars and streak** live in the same stored JSON, one optional key: `"daily": { "last", "stars", "streak", "best" }` (the last UTC day a star was won, its best stars, the days in a row up to it, the longest run). A star on the day after `last` adds one; a later day starts again at 1; an earlier date (a clock put back) changes nothing. The streak shows while `last` is today or yesterday. The day's stars are not part of the 33. A result counts for the scene's own date, so a scene still open when the day turns is not lost.
- **Screens:** the list's top row (a star, DAILY - 31 DEC, the template's title, NEW until a star is won today, today's stars) and the line under the list (the streak and the longest); the brief (TODAY, DAY STREAK); the result (DAY STREAK n when it grew, no NEXT; RETRY selected until three stars, then LIST). The list's rows moved up to make room (chapter names 13 px under the last scene).
- **SHARE:** `FLOODLIGHT FIVES DAILY MOMENT 31 DEC - 2/3 STARS - 5 DAYS IN A ROW` (the streak from 2 days up).
- **Checks:** `npm run test:moments`: 1100 days from 30 Dec 2026 (data, text room, both ways up, the order), a planned player wins a star in at least 5 of 8 seeds on every one of them, an idle one never on a scoring day, "shoot at once" never 3 stars in more than 2 seeds of 8, the save's strictness and the streak over month ends, year ends and 29 Feb. `npm run test:moments-ui`: the row, the brief, a day won, the next day, a day missed (the date fixed in the page).
- **Known:** one star is cheap on some days (a shot at once scores often in LONG SHOT, SPOT KICK and RUSH HOUR; PARK THE BUS can be survived by standing still, as HOLD OUT can); the second and third stars need the plan. LONG SHOT starts closer in than FROM DISTANCE (today's keepers hold most shots from 180 px and more). All of it is tuned against scripted players, not yet against people.
