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
| from 170 px out, the same charge: goals never rise with distance (5 points of noise allowed) | holds | broken |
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
