# Keepers that save long shots (build spec, v32)

From the user's play-test (19 Dec 2026): "whenever me or my friends try to shoot the ball from a
far-away distance, the goalkeeper just slides weirdly, and it always ends up as a goal." They
chose: a full-power corner shot from the halfway line, on target, should score **about 1 in 5**.

## Today (measured on v31: 240 shots a cell, a standing human striker, the keeper's own AI free)
Goals as a share of on-target corner shots (UP or DOWN held), the 2 PLAYERS / online keeper (the
`mate` profile). The 1 PLAYER NORMAL keeper is the same within a few points.

| distance | charge 0.4 | 0.7 | 1.0 |
|---|---|---|---|
| 90 px | 93% | 100% | 0% (13% on target) |
| 130 px | 31% | 44% | 0% |
| 170 px | 76% | 30% | 1% |
| 210 px | 65% | 77% | 86% |
| 250 px (the halfway line is 224) | 19% | 61% | 89% |

It gets easier to score from further out. Of 98 long-shot goals at 250 px, the keeper was lying on
the ground past the ball in 96.

**Why** (`src/sim/ai.js` keeperThink, the "incoming shot" branch; `src/sim/match.js` the dive in
updatePlayer and keeperTouch):
1. **He dives too early.** The rule is `|dy| > 9 && tt < 0.42`. A long shot is already inside
   0.42 s when he first sees it (after skill.reaction, 0.2-0.24 s), so he dives at once: 0.32 s
   before the ball at 210 px, 0.41 s at 250 px. A dive lasts KEEPER.diveTime (0.3 s), then
   diveRecover (0.5 s) on the ground, and a keeper in PS.RECOVER cannot touch the ball (the loose
   ball loop takes PS.NORMAL and PS.DIVE only).
2. **Every dive is full length.** diveSpeed x keeperDive, slowing to half, for 0.3 s: 30-40 px
   whatever the gap. The ball was about 21 px away, so he ends 13-17 px past it. On his feet he
   covers 33 px in 0.4 s (PLAYER.sprint x 0.95).
3. **He reads the shot as a straight line** (`pc.y + pc.vy * tt`). A charged shot curls back toward
   the middle (doShoot's spin, BALL.curve), so his target is too wide.
4. **Time to see it does not help his hands.** keeperTouch rolls keeperSkill minus a speed penalty
   plus 0.10 standing or 0.04 diving: about 47% for a full-power shot from any distance.

Under 100 px a hard shot arrives before he can react (0.13 s of flight against 0.2 s). That is
point-blank and is **not** part of this job.

## What to build (every keeper: the CPU's, the human side's, both sides online)
1. **Feet first.** If he can reach the ball's line on his feet before it arrives, he runs there and
   stays up.
2. **Dive late, and only as far as needed.** He dives only when running is not enough, and starts
   so that he meets the ball during the dive, not before it. The dive's length fits the gap.
   - Suggested: `c.diveDir` carries a fraction, not only +1 / -1. match.js sets `p.sdy = c.diveDir`,
     which scales the dive's speed, and diveDir is already in the rollback codec
     (`src/online/state.js`), so nothing new is saved. The drawing reads only its sign.
   - The shoot-out and a penalty in a match (`src/sim/pens.js`) pass +1 / -1 and must play exactly
     as before.
3. **Read the curl.** His target is where a curling shot will really cross, or he keeps correcting
   on his feet until he dives. His reaction time and keeperRead stay what they are.
4. **More time, better hands.** A shot struck from further away is a little easier to hold
   (keeperTouch). This is the tuning lever for the targets once 1-3 are in.

New numbers go in `KEEPER` in `src/config.js`, each with a comment.

## Targets (`npm run measure:shots` prints MET or MISSED for each)
Goals as a share of on-target corner shots, for the `mate` keeper and the 1 PLAYER NORMAL keeper.

| what | target | today |
|---|---|---|
| 210 and 250 px, charge 1.0 | 15-25% | 86-89% |
| 210 and 250 px, charge 0.7 | at most 30% | 61-77% |
| from 170 px out, the same charge: goals never rise with distance (5 points of noise allowed; 170 px at charge 1.0 left out, see Decisions taken) | holds | broken |
| 130 px, charge 0.7 (the edge of the area stays a threat) | 30-50% | 44% |
| 90 px, charge 0.4 and 0.7 | within 5 points of today | 93%, 100% |
| on-target long shots (210, 250 px) where he is in PS.RECOVER when the ball passes him | under 10% | about 90% |

Also:
- EASY's keeper lets in more than NORMAL's and HARD's fewer, at every distance from 130 px.
- `npm run measure:chips`: every target still MET.
- `npm run calibrate:difficulty` and `npm run calibrate`: the bands still pass. If they do not,
  report the numbers and stop: the CPU is not retuned in this job.

## Rules
- No allocation per tick. The keeper code keeps its shape for V8: read the comment above
  `breakaway` in ai.js (every load, sum and comparison runs on every call) and the one in
  rollback.js about getters before adding a branch that is rarely taken.
- No new field on a sim object unless it is in the rollback codec too (test:rollback fails
  otherwise). Deterministic code uses `src/sim/dmath.js`, never Math.sin / cos / exp / log / pow.
- The match changes for everyone, so the 73 fingerprint cases change. Regenerate
  `tools/sim_baseline.json` and `tools/sim_reference.txt` only at the end, and list the cases
  that changed.
- Online `PROTOCOL` (`src/online/net.js`) goes 3 -> 4: two players on different versions get the
  UPDATE message, not a desync.

## Tests
- New `tools/shot_measure.mjs` (`npm run measure:shots`), built like `tools/chip_measure.mjs`:
  the table above for the `mate` keeper and 1 PLAYER EASY / NORMAL / HARD, where the keeper is
  when the ball passes him (standing, diving, on the ground; short of it, past it), and the
  targets as MET / MISSED. It reads only fields every build has, so the same file measures v31.
- `tools/engine_test.mjs`, a new check (ab): a 250 px full-power corner shot: the keeper is not on
  the ground when it arrives and touches it in most seeds; a 210 px one the same; he stays on his
  feet when he can walk to it; a dive never ends more than the catch radius past the ball's line; a
  shoot-out kick and a penalty in a match play as before (their dives full length).

## Decisions taken
(the builders add theirs here)

Lane A (the keeper):
- **One function for the incoming shot.** keeperThink's "incoming shot" branch is now `shotThink`
  (ai.js), with `shotCross` beside it. Same gate as before (the perceived ball coming at our goal
  faster than 90 px/s, reaching his depth within 1.3 s, crossing the line within GOAL.half + 12
  of the centre), same read error (a.readOff, one draw a shot, keeperRead), same rng order.
- **The read (3).** `shotCross` steps the perceived ball the way updateBall moves it (curl and its
  decay, gravity and bounces, air drag and wind, the roll on the ground; 1/30 s steps, at most
  39) to his depth and to the goal line. The perc has no spin field, so the curl is the ball's
  spin read only on ticks when team.percDelay is 0, i.e. when the perc is the ball itself; before
  he has seen the shot he reads no curl. Nothing new is saved. He re-reads every tick, so he
  keeps correcting on his feet until he dives.
- **Feet first (1).** His reach on foot by the time the ball gets to his depth: from his pace
  toward the target now, accelerating at PLAYER.accel to his sprint (the same speed product as
  the keeper claim, p.sta included), plus KEEPER.catchR less KEEPER.feetSpare (2 px). If that
  covers the gap he runs and stays up.
- **Dive late, as far as needed (2).** Otherwise he runs at it and dives once it is
  KEEPER.diveLead (0.28 s) from him. c.diveDir = direction x fraction, the fraction the gap over
  the distance the full dive covers by the time the ball arrives, capped at 1 and so that the dive
  never ends more than diveCatchR - 1 px past his target. updatePlayer is unchanged
  (`p.sdy = c.diveDir`), so the dive keeps diveTime and diveRecover and only its speed and length
  shrink; pens.js still passes +1 / -1 and its dives are exactly as before.
- **More time, better hands (4).** keeperTouch adds KEEPER.farHands (0.27) x the shooter's
  distance from the keeper, from farFrom (100) to farTo (170) px, clamped 0..1, when the shot is
  a real attempt (m.shotBy) by the other side and nobody has touched it since. It uses the
  shooter's position at the touch (no strike position is saved), so a striker who keeps running
  after the shot gives the keeper less: the moving-striker block of measure:shots reads 23-26% at
  191 px against 19-21% standing at 210 px. A penalty (36 px) and nearly every CPU shot (inside
  100 px of the keeper) gain nothing. No new rng draw.
- **170 px at full charge cannot meet "never rises with distance".** Struck from 170 px at charge
  1.0 the ball reaches the line at the height of the bar: with the keeper out of the way, 2 of
  480 such shots go in, 226 hit the crossbar and most of the rest hit a post or go over. The
  "on-target" shots in that cell are the ones he touches on their way to the bar or over it, so
  it reads 1% today and after. With 210 / 250 px at 15-25% as the spec asks, the 1.0 column of
  that target is MISSED by construction; the 0.4 and 0.7 columns hold. Not changed in the game.
- **Side effect: no more dives at his own side's back-passes.** The old rule dived at anything
  rolling at goal more than 9 px from him within 0.42 s, his own team's passes included (119
  dives in 40 CPU matches); now he walks to them (9). He holds more back-passes cleanly, often
  with attackers close, which is why engine check (y) sees his pass plan change in more holds.
- **Check (y), measured (round 2): not back-passes.** Over (y)'s 40 CPU matches and 120 more,
  no keeper pickup was a pass aimed at him (m.passTarget the keeper: 0 of 220 holds). The
  own-side pickups are ricochets: an opponent's shot blocked by one of ours (PLAYER
  interceptMaxSpeed: x 0.42, about 100 px/s), with the shooter still close (nearest opponent
  at the pickup 32 px on average, v31 28-32 px; kick to pickup 0.27-0.30 s, v31 0.24-0.28 s).
  v31 dived at those (346 dives at own-side balls in the 120 matches) and often "held" the
  ball mid-dive, a hold that updateBall drops within a few ticks (42 of v31's 111 holds lasted
  under 0.3 s; none can change plan). Real holds change plan at the same rate in both builds:
  v31 42 of 69 (61%), own-side 29 of 43 (67%); now 103 of 152 (68%), own-side 86 of 127
  (68%). So (y)'s share rose because the keeper now holds about three times as many blocked
  shots, under pressure, where keeperPlan's late re-pick (KP_LATE) fires in about two holds
  of three, and because the unflippable dive fumbles left the count. Skipping shotThink for
  a ball last touched by his own side made it worse (47 of 67, 70%: he claims more of them),
  so it was not taken. Passing (y) means changing keeperPlan or the check; left to the
  orchestrator.
- **Check (y) changed, keeperPlan not (the orchestrator, after a second measurement).** Same
  result on my own run: of holds of 0.3 s or more, the plan changed in 10 of 22 on v31 and 25
  of 38 now on (y)'s seeds, 25 of 39 and 45 of 71 on 80 more, and 60 of 79 changes now come at
  or after 1.6 s into the hold, which is keeperPlan's one late re-pick after waiting for a lane
  (designed, and the pass still goes to the arrow shown the tick before). The old measure
  ("changed in at most half the holds") passed on v31 only because 14 of its 36 holds were
  dive fumbles too short to change. (y) now measures flicker directly: the plan changes more
  than once in at most 15% of holds (v31 2 of 36, now 5 of 46) and before 1.6 s in at most 25%
  (v31 3 of 36, now 8 of 46). The early changes are picks whose receiver could no longer take
  a pass, more common now that he holds the ball in a crowded goalmouth.
- **The hands bonus does not move the calibrations.** With KEEPER.farHands = 0,
  calibrate:difficulty and calibrate's eq70 / eq80 / eq58 print exactly the same numbers as
  with 0.27: in those all-CPU matches no shot is struck from 100 px or more from the keeper.
  Their shift comes from changes 1-3.
- **Balance, not retuned (as this spec says).** calibrate:difficulty: the EASY -> NORMAL gap is
  0.492 against its band 0.607..1.012 (v31 0.665); every other band passes. calibrate: 70 v 70
  goals a match 2.34 (band 2.4-4.0; v31 2.51) and draws 31.8% (band 15-30%; v31 29.0%) fail;
  every other band passes. The 73 fingerprint cases all changed (baseline and sim_reference.txt
  rewritten); sim_matches' demo goals 1.23 -> 1.65 a match.
- **Retuned afterwards (30 Dec 2026, v32.1).** The EASY -> NORMAL gap of about 0.5 was accepted
  as it plays: calibrate:difficulty lets that one gap be up to 45% under the step (0.501 now,
  0.432..0.983). The two calibrate bands were brought back with the clubs' mapping
  (src/career/model.js MAP), the keepers untouched: aimErr 0.09 -> 0.08 (a club's shots are a
  little straighter) and the attacking tactic's aggression 0.60 -> 0.65. 70 v 70: goals 2.50 a
  match, draws 25.0% (500 matches; over 2000 matches the old values gave 2.36 and 28.4%, so the
  31.8% was mostly the small sample); every band of calibrate, calibrate:difficulty and
  calibrate:pens passes. 3 of the 73 fingerprint cases changed (tactics/demo, tactics/club,
  subs/club); sim_reference.txt did not. PROTOCOL 4 -> 5 (online sides are clubs too).

The orchestrator:
- **The "never rises with distance" target leaves out 170 px at charge 1.0.** Lane A showed that
  cell cannot score whatever the keeper does (the ball arrives at the height of the bar), so
  comparing it with 210 / 250 px says nothing about the keeper. `tools/shot_measure.mjs` skips it.
- **The "Today" table above came from a noisier sample** (240 shots a cell, four of them sharing a
  match seed). With `npm run measure:shots` (1440 independent shots a cell) v31 reads, for the
  mate keeper at charge 1.0: 74% from 210 px and 88% from 250 px; at 0.7: 77% and 60%; and 73%
  from 170 px at charge 0.4, with the keeper on the ground in 97%.
