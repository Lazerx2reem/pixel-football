# Phase 2.2: new moves for humans (build spec)

Read `ROADMAP.md` first: its "Working rules" apply (opt-in engine changes, identical
fingerprints, no per-frame allocation, palette-exact 6x8 screens, strict storage decoders,
sw.js VERSION bump, slow browser tests one at a time). Where this spec and the roadmap's 2.2
notes differ, this spec wins. The user decided: **humans first, the CPU never uses these moves
yet** (teaching the CPU is a later step that rewrites the fingerprint on purpose).

## 1. Input: a SKILL button
- `src/input.js`: new keys `L` (`KeyL`, player 1) and `;` (`Semicolon`, player 2). Gamepad
  **Y** becomes SKILL. Today Y is one of the sprint buttons; sprint keeps LB, RB and RT. Tell
  the user about this in the report (README too).
- New slot fields `skill` (held) and `skillPressed` (went down since the last tick), set in
  `_slot` and `_mergePad` exactly like pass/shoot/sprint (pad: `skillLatch`).
  `makeInputSlot()` (match.js) gets both fields, born `false`.
- They are not UI keys (`_uiKey` ignores them). In text mode (name entry) `L` types a letter
  and `;` is swallowed, as today: check it in a test.
- The fingerprint's scripted pads never set them, so the fingerprints stay identical.

## 2. Engine (src/sim/match.js), human-only paths
Reading the slot happens only in `humanCmd`, so the CPU can never trigger a move.

New `p.cmd` fields `chip`, `through`, `giveGo` (bools). Add them to **both** `clearCmd`
functions (match.js and ai.js): otherwise a flag left on a player when the human switches away
would make the AI play a move.

**Gestures** (in `humanCmd`, for the human's player when he has the ball). Track per team:
`team.skHeld` (SKILL is down), `team.skUsed` (PASS or SHOOT was used while it was down).
- **SKILL + SHOOT = chip.** If SKILL is held when the charge starts, or pressed at any time
  during the charge, the shot is a chip (`p.chip` armed on the player; cleared when the charge
  ends). Release SHOOT as usual; `doShoot` sees `c.chip`.
- **SKILL + PASS = through-ball.** PASS pressed while SKILL is held: `c.through = true` with
  `c.passPressed`.
- **SKILL tapped alone = one-two.** On SKILL's release (or press and release in the same tick),
  if neither PASS nor SHOOT was used while it was down and the player still has the ball:
  `c.giveGo = true`. Using SKILL without the ball does nothing.

**Chip shot** (a branch in `doShoot`): aim exactly as today (facing goal -> inside the posts;
otherwise a lofted ball along the stick). New constants in `KICK`: `chipMin`, `chipMax`
(horizontal speed by charge, well below `shotMin..shotMax`), `chipLand` (the fraction of the
distance to the target at which it would land, e.g. 0.9), `chipVzMin`, `chipVzMax`. Pick `vz`
from the flight time to the landing point under `BALL.gravity` (260), clamped to
`chipVzMin..chipVzMax`; no curl (`spin = 0`); aim error a little above a normal shot's. It
counts as a shot (shots, SHOTS stat, `m.shotBy`) like any shot. Target behaviour (test it): from
70-110 px with the keeper 15-25 px off his line, the ball passes him above `KEEPER.reachZ` and
crosses the line under the bar (`GOAL.height`) in most seeded trials; against a keeper on his
line it is much easier to save than a driven shot.

**Through-ball** (a branch in `doPass`): the same receiver choice (aim assist in the stick
direction), but the ball is played into space ahead of him: lead `KICK.throughLead` (vs
`passLead` 0.75) plus `KICK.throughAhead` px further toward the opponents' goal
(`team.side`), clamped inside the pitch, at `KICK.throughSpeedMul` times the normal pass speed
(still capped sensibly). `m.passTarget` is the receiver, so the AI's existing "run onto a pass"
logic sends him after it; control moves to him as for any pass.

**One-two (give-and-go)**: a new per-team record `team.giveGo = { on, from, to, t, back }`
(born once in `makeTeam`; `from`/`to` player refs or null).
1. On `c.giveGo` the carrier P plays a short pass to the nearest outfield team-mate R within
   `KICK.giveGoMax` px (nothing happens if there is none). It is a normal targeted pass (stats,
   `passTarget`, `passSeq`), **but the selection stays on P** (doPass must not switch it).
2. The human keeps controlling P and runs on himself.
3. When R takes the ball while `giveGo.on`, `takeBall` does not move the selection to R, and on
   R's next AI think (a small hook at the top of `carrierThink` in ai.js, or a step in match.js
   right after `thinkTeam`, whichever is cleaner) R plays it straight back to P **first time**:
   a targeted pass to P led into his run (through-ball lead along P's velocity).
4. It ends (`on = false`) when P receives the return, when anyone else gets the ball, at any
   stoppage (`setupKickoff`, `doRestart`, `scoreGoal`, `endHalf`), or after `KICK.giveGoTime`
   (~2.5 s).
5. Auto-switch and manual switching keep working; a manual switch cancels the one-two.
With `giveGo.on` never set (no human SKILL), every path is identical to today.

**Chip goals.** `m.ball.chip` (born false in `makeBall`): `touch()` clears it (every touch),
and `doShoot`'s chip branch sets it after `kick()`. `scoreGoal` writes a new
`m.glog.chip[k]` (Uint8Array(64)) = the ball was a chip and it is not an own goal. Nothing in
the sim reads it.

## 3. UI and docs
- Title controls help (`drawTitle`, two lines at y 149 / 158): mention `L SKILL`, keeping
  each line inside the panel (e.g. `J SHOOT (HOLD) - K SPRINT/TACKLE - L SKILL`).
- README controls table: a SKILL row (`L` / `;` / Y) and a short "Skill moves" section
  (chip, through-ball, one-two and how to do each); sprint's gamepad buttons updated.
- Commentary (optional, only if cheap and allocation-free): a chip goal can use its own
  prebuilt line.

## 4. Records
- `matchSummary` goals get `chip: bool` from `m.glog.chip`.
- Append achievement `{ id: 'score-a-chip', name: 'SCORE A CHIP', desc: 'SCORE A GOAL WITH A
  CHIP SHOT' }`: any human side's chip goal (not an own goal), in any mode (like HAT-TRICK).
- records_test: the achievement unlocks from a summary with a chip goal and not otherwise.

## 5. Tests
- `tools/engine_test.mjs`, a new check per move, scripted through a human input slot with the
  scene held still (the pattern of check (l)):
  - chip: peak height above `KEEPER.reachZ`, horizontal speed below a normal shot at the same
    charge, lands near the target; the seeded "over the advanced keeper" rate above;
    `m.glog.chip` set on a chip goal and not on a normal goal;
  - through-ball: the ball's target point is further ahead of the receiver than a normal pass
    (more lead and the forward offset) and the pass is faster; control moves to the receiver;
  - one-two: the short pass goes to the nearest mate, `team.selected` stays on the passer, the
    receiver returns it within a few ticks of receiving, aimed ahead of the passer's run, and
    the passer receives it; the record clears on receipt, on loss and on timeout;
  - the CPU never plays a move: in long CPU-vs-CPU runs no chip/through/giveGo flag is ever set;
  - fingerprint: all 40 cases identical (`node tools/sim_fingerprint.mjs`), sim_matches equals
    the reference except us/tick, both calibrations pass.
- `tools/playtest.mjs`: `L` sets slot 0's skill; in 2P `;` sets slot 1's; neither triggers a UI
  action; in a name-entry screen `L` types L. A chip played through the real keyboard in a live
  match lifts the ball high. No per-frame allocation with SKILL used (the allocation check).
- sw.js VERSION bump.
