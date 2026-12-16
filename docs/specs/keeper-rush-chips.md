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
(The builder fills this in.)
