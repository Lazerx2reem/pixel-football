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
- **One table of knobs.** The names above (`LOOSE.*`, `DEF.*`) became one export, `TEAMAI` in
  src/config.js, every value commented. The loose-ball pair kept today's 0.3 s (`looseClear`)
  and added `looseKeep` 0.15 s (hysteresis for a mate already going) and `looseNear` 0.12 s (the
  human's player counts as "on it" when that close in time, whatever his velocity).
- **The hand-over is new state.** `h.lchase` (on `team` and on `team.h2`) is created in
  makeHuman / makeTeam and cleared by stopHuman, switchSelection, autoSelect and a per-tick
  `checkChase` (ball owned, a pass on, not his player any more, not NORMAL). A stick within
  `chaseCos` (60 degrees) of the ball or under 0.3 of full tilt keeps the AI running him; any
  button, or the stick pushed further off, hands him back at once. The hand-over also gives way
  to a mate quicker by `looseClear`, so an auto-switched player who turns out slower does not
  keep the ball waiting. The rollback codec (src/online/state.js) saves `lchase` as a player
  index in the human record's spare slot, next to `recv`, so the state size is unchanged. The
  marking table (`MK`) and the support roles are module scratch, rebuilt every tick before they
  are read, so nothing in them carries over between ticks.
- **Three roles while we have the ball, not a free search.** The carrier's mates get one role
  each: **anchor** (the deeper defender, never the human's player): `anchorGap` behind the
  carrier, more with a defensive tactic, never past their most advanced outfielder, between
  adv 0.12 and 0.52; **runner** (the most advanced of the rest): ahead of the ball in the
  channel away from the carrier, and in the box (`boxFrom` adv 0.6, `boxX` 52 px from the line)
  once the carrier is in the final third; **link** (the other): a short pass inside the
  carrier, a little behind him if he is a defender. A central carrier keeps each mate on his
  own side, so two do not swap channels and meet. The sampled search around the role's spot
  and the steering stay as they were; the target leads the carrier by 0.3 s and keeps
  `clearR` 34 px from him now and 0.5 s along his run, which is what stopped the bunching.
  A keeper carrying the ball gets no roles (his distribution is the UI lane's).
- **No offside.** The game has no offside rule, so "onside-ish" from the plan is not
  modelled: the runner's depth is capped by `runMax` (adv 0.85) instead.
- **Marking is runners first.** Threats are ordered: opponents nearer our goal than the ball
  first, then the rest, each by distance to goal; a threat past `markFrom` (adv 0.5 of their
  attack) is left to zonal cover. `markFrom` went from 0.62 (first try) to 0.5: further up it
  pulled the back two out of shape. The tracking depth follows the tactic's `drop`
  (`dropK`), so DEFENSIVE tracks deeper. The marker is goal side by `goalSide` 11 px of where
  his man will be in 0.25 s, nudged to the ball's side, and sprints when beaten.
- **The measures were redefined once while building.** "Goal side" is by distance to the goal
  centre (not x alone, which counted a defender out wide as goal side), and the loose-ball
  "chase" counts a close second (within 1.5x + 10 px) as going. The old code was re-measured
  with the same definitions; the numbers in the spec's "Today" are the first definitions, the
  report and the ROADMAP use the final ones for both.
- **The human's side now plays better than before, and the levels were retuned.** With the
  step 3 AI the calibration's casual human at NORMAL went from GD -0.18 to about +0.8, and the
  proxy gap ROOKIE -> EASY grew out of its band (0.93 > 0.91). LEVELS ROOKIE..HARD were moved
  toward the next level (the per-level values, not the shape of the table; EXPERT unchanged)
  until every band passed. The casual human at NORMAL is still ahead (+0.78, win 54.5% against
  36.5% for the old NORMAL): the human's mates got the support runs and the loose balls too,
  and the "not worse" band only asks that the human side is not hurt. Left as it is and
  flagged: the user asked for better mates.
- **Challenges got easier too; one was moved back into its band.** The challenge bot (the
  casual human with the shipped mates) earns more stars almost everywhere: GIANT KILLERS 1+
  star 30% -> 52%, IN THE CAGE 55% -> 70%, CLEAN HANDS 3 stars 25% -> 55%. Only CLEAN HANDS
  broke the test's band (3 stars in at most half), so its side changed from CASTLEMERE (5
  star) to a 4-star side. GULLSTONE gave 32% before the merge with main's free kicks, which
  make every challenge easier for the bot again (main alone: CLEAN HANDS 25% -> 43%, with the
  team AI 55% on GULLSTONE); FENWICK (4 star) gives 1+ 85%, 3 stars 42% on the merged code. The
  rest were left alone, though several are now much easier for the bot (GIANT KILLERS 1+ star
  30% before both changes, 45% with the free kicks, 88% with both).
- **Career manager matches: the mates pick up runners only.** Career's played matches give
  the human's mates `humanProfile` (no pressing) and no mateDefend: "the human does the
  defending". With full marking for them the career calibration's casual bot won 61.6% at
  hard (band: at most 50%; 39.4% before). A human side outside lock mode without mateDefend
  now marks only the runners (opponents nearer our goal than the ball): 40.6%. Club, cup,
  challenge and co-op matches have mateDefend on and keep full marking; the CPU and career
  Pro mates too.
- **Career ratings re-measured.** `PAR` in src/career/model.js (the mean raw rating per slot
  type over CPU matches, which the calibration measures) moved from [61.1, 62.5, 70.3] to
  [62.0, 65.1, 67.3]: defenders now do more, forwards are marked. The mean ratings are back to
  6.50 / 6.51 / 6.50.
- **PAS sets the pass pace (the PAS band).** `npm run calibrate` checks that a side with PAS 85
  beats one with PAS 70 (W - L at least +5 points). With the new marking it fell from +10.8 to
  about 0: with no marking it is +13.2, with runners-only marking for everyone +2.5. PAS mapped
  to the decision interval and the pass error; passes were still 98% completed, but a faster,
  more accurate passer no longer gained when every forward has a man goal side of him. Tried
  first, none reliably past +5: a looser marker (`goalSide` 18 / 22 / 26), a flatter or
  reversed decide curve, a stronger pass-error effect, and a penalty for passing to a tightly
  marked mate. Decided (by the coordinator): re-map PAS, keep the marking. Now the passer's
  `pas` multiplier (from the career model's PAS, as before) also sets the ball's pace in
  doPass: x (1 + `KICK.pasSpeed` x (1 - pas)), within `pasSpeedMin` / `pasSpeedMax` (0.8 ..
  1.25), so a good passer plays it firmer and it reaches his mate before the marker closes.
  `pasSpeed` 1.0 (PAS 85 -> x1.25 at the clamp, PAS 50 -> x0.8). At 1000 matches: +6.1 at 0.5,
  +10.1 at 1.0; at the band's 500: +10.8, every other career band still passing. pas 1 (every
  player without ratings: demo, sims, tests) changes nothing, so the sim reference is
  identical; club sides carry their players' PAS, so 2 fingerprint club cases moved and
  calibrate:difficulty was re-run. No new field and no new rng draw. Ideas (b) (a PAS-scaled
  marking penalty in the receiver choice) and (c) (through-ball interception) were not needed.
- PAR re-measured once more with the pass pace: [61.5, 64.8, 67.8].
- **A trade-off on counters.** The human's mates now push up behind an attack, so on a lost
  ball they are further from goal: in the casual-human match the human side's back two were
  goal side 70% of defending ticks (86.5% before) and a free runner showed in 16% (11%),
  while for the all-AI sides free runners fell from about 21% to 13%.
  The markers sprint back when beaten; a deeper `anchorGap` or `trackFrom` would buy it back
  at the cost of item 7.
- **Two seeded tests moved.** The extras suite's career with the league and the cup won was seed
  9105 while 9104 no longer won the cup, and is 9104 again since PAS sets the pass pace, and the career subs check's abandoned match is seed 92 (91's
  second half had no restart for the queued pick). Both are the simulated results moving, not a
  change in what is checked.
- **One engine test fixed.** Check (u) step 8 assumed only one side changes tactic in a tick;
  with the new AI both sometimes do on the same tick, so the test now allows that.
