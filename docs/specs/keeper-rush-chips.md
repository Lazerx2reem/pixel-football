# Keeper rush and chips that work (build spec)

From the user's play-test question (16 Dec 2026): "When does a chip shot even work? The
goalkeeper usually stays right at the back of the goal, so anytime you try the chip shot, it's
just going to either go over the goalkeeper, or the goalkeeper will just catch it. Is there an
AI built for the goalkeeper for it to work? Can you call the goalkeeper in front so that the
other person can try chip shot?" They chose: keepers rush a breakaway and read lobs late, **and**
a button that calls your own keeper out.

## Today (measured 16 Dec, scratch probe, 24 seeded chips a cell, the keeper's own AI free)
- **The chip (SKILL + SHOOT, humans only; src/sim/match.js doShoot, the `c.chip` branch).**
  Charge sets the horizontal speed (KICK.chipMin..chipMax x pow). vz is solved so the ball
  lands KICK.chipLand x the distance to the aim point, clamped to chipVzMin..chipVzMax.
- **The keeper (src/sim/ai.js, keeper think).** He sits on the ball-to-goal line,
  KEEPER.lineMin..lineMax (7..26 px) off his line: dg x 0.2 when far, x 0.45 inside 60 px. He
  claims a loose ball within rushDist (52) or in his area once it is below reachZ + 10. He never
  comes out at a carrier.
- **Why chips fail.** reachZ (20) is above the bar (GOAL.height 18), so a keeper who gets under
  a chip catches it. A chip is slow (75-150 px/s v 245+ driven), so he has about a second to
  get there. There is no keeper behaviour for lobs.
- **Result: two narrow sweet spots.** Chip goals of 24 straight at goal:

  | distance | charge 0.2 / 0.4 / 0.6 / 0.8 / 1.0 |
  |---|---|
  | 60 px | 0 / 0 / 6 / 3 / 4 |
  | 90 px | 0 / 5 / 4 / 5 / 8 |
  | 120 px | 0 / 0 (over) / 0 / 24 / 24 |
  | 150 px | 6 / 5 / 0 (over) / 0 (over) / 0 |
  | 180 px | 0 / 1 / 4 / 24 / 0 (over) |

  Most failures are catches; the rest go over the bar.

## What to build
### 1. The keeper comes out at a breakaway (the AI, every keeper: CPU and the human's side)
When an opposing carrier is in front of goal, heading at it, and none of our outfielders is
goal side of him in the way (a corridor between him and the goal), the keeper leaves his line.
He closes down on the carrier-to-goal line, further the nearer the carrier is, to narrow the
angle and block. When the carrier is close enough, he goes for the ball (a smother: the existing
claim / dive). He goes back to his normal positioning when the threat ends (a defender back in
the way, the ball passed away, the carrier turned away).
- Only in a real breakaway. A carrier shielding in the corner or crossing does not pull him
  out.
- Scaled by the side's keeper skill (the LEVELS keeper values). A better keeper times the rush
  better; he is no more reckless.
- He may leave his area (AREA_R) on a rush, but plays with hands only inside it, as today.

### 2. Lobs beat a keeper caught off his line
A keeper with a chip (`ball.chip`) in flight above reachZ and heading over him to the goal:
- reacts after a short delay (the side's keeper read; shorter on harder levels);
- then backpedals at a reduced speed (backwards is slower than forwards).

A chip over a keeper well off his line therefore drops in. A chip at a keeper on or near his
line is still caught. No randomness beyond the match rng the keeper already draws from (the
same draws per tick as today where nothing changed is not required; determinism is).

### 3. RUSH KEEPER: hold SKILL while defending (humans only)
SKILL without the ball does nothing today ("SKILL without the ball does nothing" in humanCmd).
While the other side has the ball, or a loose ball is nearer them, holding SKILL sends your
keeper charging straight at the carrier (or the ball), at sprint pace, for as long as it is
held. Releasing it, or your side winning the ball, sends him back to his normal behaviour.
It's your gamble: block or smother the shot, or get chipped or rounded.
- Works for P1 and P2, in co-op (either human), online (the SKILL bit is already in the input
  words; check that it reaches the sim on both computers) and on touch (the SKILL button).
- Not in shoot-outs or set pieces; a drill may ignore it.
- Help texts that list what SKILL does gain "SKILL - RUSH KEEPER (DEFENDING)" where they
  describe keys (README controls, the in-game controls or help screen if it lists SKILL), within
  each screen's width rules.

### 4. The chip's flight: no narrow sweet spots against a keeper off his line
Retune the chip (KICK.chip* values, and the vz solve if needed) so that from about 70-200 px a
charge in the sensible middle of the range drops under the bar behind a keeper who has come out.
The table above shows big "over the bar" holes at 120-180 px.

## Targets (a measurement tool: tools/chip_measure.mjs, npm run measure:chips)
Seeded scenes through a human input slot, like engine check (n)'s strike helper, with the
keeper's AI free.
- **Keeper on his line or normally placed (no rush), chips from 70-200 px:** chips score less
  often than driven shots overall. A chip is a choice, not the best shot.
- **A breakaway (attacker through alone, 60-140 px out):**
  - the keeper rushes in most scenes, and comes at least 30 px off his line before the shot;
  - a chip at a mid charge (0.4-0.8) scores in at least 60% of scenes;
  - a driven shot scores less often than it does today against an unrushed keeper.
- **RUSH KEEPER held:** the keeper reaches a carrier 80 px out within about 1 s. A chip over
  him then scores at least 60% of the time.
- **Report:** the full before / after table above.

## Must still hold
- **Sim rules:** deterministic (no Math.random, no clock; dmath for any transcendental, as the
  engine guard requires); no allocation per tick; no property added to a sim object after it is
  built (new fields in the factories).
- **Online:** any new per-keeper or per-team state goes in the rollback codec
  (src/online/state.js), and test:rollback's coverage check passes.
- **Speed:** the per-tick cost stays within about 10% of today's.
- **Re-checks:** this is a deliberate behaviour change. Rewrite the fingerprint and
  sim_reference. Re-run calibrate:difficulty (keep its bands), calibrate, calibrate:pens,
  measure:fouls and measure:subs; report before and after.
- **CPU attackers:** they don't chip; that is the "Later" list's item. The challenge bot does
  chip, so check test:challenge still passes.
- **Versions:** sw.js VERSION bump (v31).
- **Tests:** engine check (n)'s chip cases are updated for the new flight. New engine checks
  cover:
  - the breakaway rush;
  - no rush when a defender is in the way;
  - the late read of a lob;
  - RUSH KEEPER on and off, and on P2's slot;
  - the rush state round-tripping through the rollback codec.
- **Docs:** README (controls, how chips work); ROADMAP.md (a short entry); "Decisions taken"
  at the end of this spec.

## Decisions taken
- **The breakaway rush (src/sim/ai.js `breakaway`, keeperThink).** A breakaway is an opposing
  carrier, not holding the ball, within KEEPER.rushFar (160) px of our goal centre, in front of
  it (|dy| <= GOAL.half + 0.6 x his distance from the line: not a corner or a cross from wide),
  heading at it (his run within cos 0.55 of the way to goal; his facing when slower than 20 px/s;
  cos 0.3 once the keeper is out, and rushFar + 15) and none of our outfielders (not stunned) goal
  side of him in a corridor 10 px either side of his line at the carrier, widening to 38 px at
  the goal line. The keeper leaves his line KEEPER.rushDelay x (1 - keeperSkill) s after it
  starts (0.5 s scale: about 0.16 s at NORMAL, 0.08 s at EXPERT; the skill sets his timing, not
  his depth), sprints to lineMax + 0.3 x (160 - the carrier's distance) px out along the
  carrier-to-goal line (at most 50, and at least 24 px short of the carrier) and, once the ball
  is within smotherDc (60) px of the goal or smotherR (14) px of him, goes straight at it: the
  smother is the existing standing challenge (his hands only inside AREA_R, an outfielder's
  challenge outside it). Any other state (a defender back in the corridor, a pass, the carrier
  turned away) puts him back on his usual spot. State: p.ai.rush (0 / 1 breakaway / 2 RUSH
  KEEPER) and p.ai.rushT, new fields in makePlayer, reset by resetPlayer. Not in a training drill
  (the shooting gallery is a fixed exercise; there the keeper plays as before).
- **Code shape:** the new plays are small functions beside keeperThink (lobThink, rushHeld,
  breakawayThink). Written inline first, they grew keeperThink and thinkTeam past V8's inlining
  budget: exp stopped being inlined into the roll model and its result was boxed every tick
  (test:training-ui's drill check went from about 15-35 to 160-290 B/frame). Three more costs
  showed on the online host, which re-simulates up to 12 ticks a rollback (test:online's host
  check, best window 47-63 B/frame against main's 28 under the same load): the RUSH KEEPER test
  ran in thinkTeam every tick, and inlined there it took the budget moveTo needed; lobThink /
  breakawayThink took the tick (a double) as an argument, which V8 boxes at a call it does not
  inline; and a branch first taken late in a match (decide's bonus against a rushing keeper,
  keeperThink's RUSH KEEPER reset; breakaway's far end) deoptimizes the hot code around it,
  which then runs unoptimized, boxing every double, until it is optimized again. Now the SKILL
  test sits in keeperThink and rushHeld is called only while SKILL is held, the helpers use
  config DT (thinkTeam's dt always is), those two are written without a branch, and breakaway
  (run each tick while they have the ball) does every load, sum and comparison on every call and
  puts the answer together at the end. TurboFan inlines the same functions as on main.
- **The lob (keeperThink, first block for a loose ball).** A chip (`ball.chip`) going toward our
  goal and above reachZ (or rising): if the keeper is more than KEEPER.lobOff (28 px: beyond his
  usual lineMax of 26) off his line at the strike he is latched to it (p.ai.lobShot = shotId,
  p.ai.lobT): he stands for lobRead x (1.6 - keeperRead) s (0.45 scale: 0.36 s NORMAL, 0.27 s
  hard, 0.47 s easy) and until he has perceived it, then backpedals toward where it crosses the
  line at backMul (0.5) x his pace. Nearer his line he goes back at once (once perceived) at
  sprint pace to 3 px off the line where it crosses: on his usual spot he gets under it. The
  latch uses the true ball's chip flag and direction (he knows it was chipped); where it
  crosses comes from his perceived ball. No new random draws.
- **RUSH KEEPER (keeperThink -> rushHeld).** Read straight from the side's input
  slots each tick (P1's `team.ctrl.skill` or co-op's P2 `team.h2.ctrl.skill`), so it is the same
  bit on both computers online (the rollback input word's bit 8; the snap fallback carries it
  too) and on touch (the SKILL button sets `skill`). On while held, our side not on the ball, and
  the other side on it or (a loose ball) one of theirs nearer it than any outfielder of ours;
  never in a drill; never at set pieces or in shoot-outs (they do not run thinkTeam; a penalty
  in flight's flightKeeper overrides). He sprints straight at the ball (a loose one: where he
  meets it), but the lob and incoming-shot reads come first, and a high loose ball is left to
  them. humanCmd is unchanged (SKILL without the ball still starts no move).
- **The CPU carrier v a keeper out at him:** decide() adds KEEPER.rushShoot (0.25) to the shot
  score while their keeper's rush flag is on, so the CPU hits it before the smother. The CPU still
  never chips.
- **The chip's flight (match.js doShoot).** The charge sets the flight time to the aim point:
  KICK.chipTMax 1.12 s (no charge) .. chipTMin 0.72 s (full), + chipTPer 0.0012 s per px beyond
  100. The horizontal speed covers the distance from the ball's start (5 px out) in that time
  with air drag (the 1 - e^-kT bracket as a 5-term series: plain arithmetic, no dmath call); vz
  puts it chipLineZ (13) px up there (about 11 with the tick integration): under the bar, and
  over a keeper well off his line. A chip not at goal lands on its aim point. p.pow no longer
  scales a chip (it is touch). chipMin / chipMax / chipLand / chipVzMin / chipVzMax are gone.
- **Retunes for balance:** the rush made every keeper better at breakaways, so the CPU got easier:
  career DIFF hard speed 1.03 -> 1.055 (`played, hard: casual wins <= 50%` had gone to 62%), and,
  since DIFF hard is calibrate:difficulty's old HARD anchor, LEVELS HARD speed 1.021 -> 1.03 and
  EXPERT 1.028 -> 1.05. Every band of calibrate, calibrate:difficulty and calibrate:pens passes.
- **Tests:** engine check (n): the not-at-goal chip lands on its aim point (100 px); "AI keeper
  free" now compares a keeper come out 35-50 px (chips beat driven shots, 60%+) with one 15-30 px
  out (chips a third or fewer); new check (aa): the breakaway rush (6 seeds), no rush with a
  defender in the way or a carrier out wide, the late lob read and the slow backpedal, the near
  keeper's catch, RUSH KEEPER for P1, P2 (2 PLAYERS) and co-op's P2, off, released, with the ball,
  and the rush / lob state round-tripping through the codec. Check (u) counts 4 speed products
  with p.sta in ai.js (RUSH KEEPER's is the new one). test:rollback's event check now counts a
  burst (the same type by the same actor within DEDUPE_FAR, e.g. post then bar 4 ticks apart),
  which the dedupe merges by design, as presented; the new play produced one in the pens run.
- **Online:** 4 doubles more per player in the state codec (rush, rushT, lobShot, lobT; state
  1802 doubles); the coverage check passes. sw.js v31.
- **In-game text:** no screen describes what SKILL does (the title's help names the key only, in 37
  characters), so the new line is in the README controls (and the touch section); no screen
  changed.
- **Measured** (`npm run measure:chips`, before -> after): see ROADMAP.md 7.4 and the builder's
  report; every target MET.

