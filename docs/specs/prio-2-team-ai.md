# Priority items 2, 4, 7 and 8: team AI (build spec)

From the user's play-test feedback (ROADMAP.md "PRIORITY", 11 Dec 2026). Their words:
- **2:** "The players should be following the striker so that they can support him as he goes
  for strike."
- **4:** "If the ball is not in possession by any player, the closest player should run to the
  ball and automatically get the ball."
- **7:** "He starts dribbling, defenders should also move along with the player so that they can
  support the striker and the midfielders."
- **8:** "When the opponent is pushing, the defender should be good at defending the entire
  background."

Other lanes run at the same time: the T key, the 50-50 HUD and the keeper's distribution (UI
lane), fouls and free kicks (free-kick lane), src/main.js's online paths and src/online/
(rollback lane). This lane changes src/sim/ai.js and, for item 4's hand-over, a little of
src/sim/match.js. It does not touch the keeper's distribution, the foul / free-kick code or
main.js.

## These are deliberate behaviour changes
Unlike earlier phases, these are not opt-in: the user wants the team AI itself to play
better, for the CPU and the human's AI team-mates alike, so the fingerprint
(tools/sim_fingerprint.mjs, 73 cases) and tools/sim_reference.txt are rewritten on purpose.
Everything else still holds:
- the sim stays deterministic (no Math.random, no clock, no extra rng draws: the rollback lane
  relies on it);
- no allocation per tick, and no property added to a sim object after it is built (new fields
  are created in the factories);
- the per-tick cost stays within about 20% of today's;
- `calibrate:difficulty` keeps its bands (retune inside the existing LEVELS values if needed);
  `measure:fouls` and `measure:subs` are re-run and reported.

## Today (numbers from tools/support_measure.mjs, 40 matches a row, before)
- **Support is thin.** When a side carries the ball past halfway, on average 0.66 mates are
  within 120 px and level with or ahead of the carrier; two or more only 7% of the time; a mate
  within 75 px of the goal in only 2% of final-third possession.
- **The back stays far back.** The defenders sit at adv 0.31 (0 = own goal line, 1 = theirs)
  while the carrier is in the other half; they follow the ball at slope 0.36; the deepest mate
  is 170 px behind the carrier on average (the pitch is 448 px long).
- **Holding the back is fair but leaky.** The two deepest outfielders are goal side of the ball
  ~94% of the time, but an opposing runner ahead of the ball with nobody goal side of him within
  40 px shows in ~20% of defending ticks.
- **Loose balls on the human side.** The CPU's nearest outfielder goes for a slow loose ball
  ~98% of the time; the human side's nearest AI mate only ~75%: the mates leave every loose ball
  to the human's player unless one is 0.3 s quicker to it (ai.js thinkTeam, `assist`), even
  when the human is not going for it.

## 1. Loose balls (item 4)
- **CPU side:** unchanged in kind: the outfielder with the best intercept time sprints to the
  meeting point and `possession()` gives it to him when it reaches his feet.
- **The human side's mates** (assist: a human picks his player, not lock mode): the best AI
  mate goes for a loose ball when he is quicker to it than the human's player by `LOOSE.clear`
  (0.3 s, as today), **or whenever the human's player is not going for it** - not running at
  the meeting point (velocity toward it under `LOOSE.onIt` px/s) and not already on it. So an
  idle or busy human never leaves a ball sitting while a mate stands near it, and a human who is
  running for it is not crowded. Co-op: the nearer human is the one checked.
- **Auto-switch hand-over** (AUTO-SWITCH on; `autoSwitch`): its loose-ball trigger is
  unchanged (a mate clearly nearer, never the keeper, the 0.6 s wait with feel). New: the
  player it hands control to keeps running to the ball under the AI (`h.lchase`, like the feel
  receive assist) until he has it, or until the human steers away from it (the stick pushed
  more than ~60 degrees off the ball) or presses any button, or a pass is played, or play stops.
  Without that the hand-over stopped the chaser dead whenever the stick was idle.
- **Collecting on arrival** is today's `possession()`: no change.

## 2. Support runs (items 2 and 7: the side has the ball, its carrier an outfielder)
The three other outfielders the AI plays get a role each, every tick (no allocation, no rng):
- **anchor** (one covering player back): the deeper of the two defenders (slots 1, 2) not on
  the ball, with a little hysteresis (`team.anchor`). His spot is `SUP.anchorGap` behind the
  carrier (less with an ATTACKING tactic, more with DEFENSIVE: it follows the profile's
  `push`), never past `SUP.anchorMax` of the pitch, never deeper than `SUP.anchorMin`, and goal
  side of the opponents' most advanced outfielder; across: central, leaning to the ball's side.
- **runner** (arriving for the strike): the most advanced of the other two. Ahead of the
  carrier (`SUP.runAhead`, at least his formation spot) in the channel away from the carrier;
  once the carrier is in the final stretch (`SUP.boxFrom`) he makes for the far side of the
  box, `SUP.boxX` px out from the goal line and `SUP.boxY` px off centre, for the cut-back or
  the rebound.
- **link** (the short pass): the other one, `SUP.linkY` px to the inside of the carrier and a
  little ahead (`SUP.linkX`).
- The existing support sampler (supportThink: re-picked every 0.35-0.6 s, the same rng draws,
  scored on space, a clear passing lane, distance from the carrier and from team-mates' spots)
  now samples around the role spot instead of the formation spot, scores distance from that spot
  instead of raw progress, and keeps the anchor behind the carrier. So runs still look for space
  and avoid bunching.
- A human's own player (lock mode, co-op) gets no role; the AI plays around him as today.
- With the keeper on the ball (his distribution is the UI lane's), or the side without the
  ball, nothing changes here.

## 3. Holding the back (item 8: the side does not have the ball)
The chaser and the cover man (the goal-side second man; mateDefend's press) are unchanged. The
other outfielders the AI plays:
- **Marking, assigned once a tick:** the opposition's outfielders other than the carrier,
  most dangerous first (nearest our goal), each picked up by the nearest free defender (slot 1 or
  2); a free forward picks one up only if he is a runner in our half and nearer our goal than the
  ball (`DEF.trackFrom`, deeper-tracking with a DEFENSIVE tactic: it follows the profile's
  `drop`). The marker stands goal side of his man (`DEF.goalSide` px toward our goal, nudged
  toward the ball's line) and never level with or past him.
- **Zonal cover:** a defender with nobody to mark holds his formation line (the team's `drop`
  as today), goal side of the ball, on the other side of the middle from the nearest team-mate
  covering the back, so the width is covered and there is no big gap.
- This replaces today's "role 1 marks the opponent nearest his spot within 75 px, else holds
  his spot", whose two defenders could leave a runner who started further away.

## Measures and checks
- `npm run measure:support` (tools/support_measure.mjs): the shape numbers above for the demo,
  the club proxy, a club match with the scripted casual human and one with an idle pad.
- Engine check (x), over seeded matches: on a loose ball the nearest AI player is heading for it
  and it is owned within 1.5 s in most cases; with the ball past halfway two mates are within
  support distance level or ahead in a good share of ticks; the defenders' mean position tracks
  the ball (slope) with one player kept back; when defending the back two are goal side; the
  auto-switch hand-over runs the new player to the ball and gives way to the stick.

## Decisions taken
(filled in while building)
