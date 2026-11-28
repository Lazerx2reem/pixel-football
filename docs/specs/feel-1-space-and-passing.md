# Feel fix 1: space on the ball and passing (build spec)

From the user's play-test after Phase 2 (keyboard, NORMAL, clear weather, current build):
"the opponent players are not giving me enough space at all, also passing feels weird".
On passing they ticked all four: goes to the wrong mate, too slow / gets cut out, overruns or
falls short, control jumps oddly. They chose to fix all four and make the new feel the default
(no setting to compare).

Read `ROADMAP.md` first: its "Working rules" apply (opt-in engine changes, identical
fingerprints, no per-frame allocation, palette-exact screens, slow browser tests one at a time).

## Diagnosis (numbers from the code)
- **Glued presser.** The CPU chaser sprints at `PLAYER.sprint 86 x skill.speed 0.96 x level
  1.011` ≈ 83.5 px/s. A human carrier sprinting manages `86 x ballSprintMul 0.9` ≈ 77 px/s, so
  the presser always catches up. `pressCarrier` (ai.js) holds `stand = (1 - aggression) * 10 *
  pressDist` ≈ 6 px on NORMAL (x0.3 within 150 px of its goal; 0 when the carrier slows below
  20 px/s), inside `PLAYER.stealR` 7, so it is always in tackling range and steals roll every
  `stealCooldown`.
- **Slow passes.** `KICK.passBase 62 + passPerPx 0.96 * d` -> ~120 px/s at 60 px, ~158 at 100 px.
  An opponent kills dead any ball under `interceptMaxSpeed` 170, so anyone in the lane cuts it
  out.
- **Receiver not running onto it.** `doPass` moves the human's selection to the receiver at the
  kick; thinkTeam then skips him (he is the human), so he runs wherever the keys still point
  (usually the passer's direction), overrunning or leaving the ball's line.
- **Target choice** (`doPass` aim assist: `cos*2 - d/280`, cone `passCone` 0.55) ignores
  opponents in the lane.
- **Auto-switch** (`SW_COOLDOWN` 0.35 s) is new to the user and can switch again soon after.

## The option
New createMatch option **`feel: true`** -> `m.feel` (default false). With it off every path is
identical: fingerprints, `sim_matches`, `calibrate`, `calibrate:pens` unchanged. main.js sets
`feel: true` for every match with a human (1P, 2P, club matches from TEAMS, career played
matches), never for the attract match, CPU-vs-CPU simulations or calibrations of CPU fixtures.
"Human carrier" below = the ball owner is the player a human is controlling right now
(`team.ctrl` and `owner === team.players[team.selected]`, or the lock player in career Pro mode).

## 1. The CPU jockeys instead of gluing (ai.js, only vs a human carrier with m.feel)
In `pressCarrier` (and the `mateHelp` press path is the human side's, leave it): when `m.feel`
and the carrier is a human carrier:
- Far away (> `FEEL.jockeyNear`, ~26 px): close down as today (sprint allowed).
- Within `jockeyNear`: **no sprint**, run pace at most; hold a goal-side stand-off of
  `FEEL.stand` px (about 12-16 on NORMAL; smaller on harder levels: derive it from the
  profile's `aggression`/`pressDist` so the LEVELS keep their order), mirroring the carrier's
  movement (keep the lead term) rather than charging the ball.
- **Commit** to a tackle only now and then: a per-defender timer; when it fires the defender
  steps in to the ball for a short burst (`FEEL.commitTime`, ~0.45 s, sprint allowed) so the
  existing steal roll in `possession()` / a slide can happen. The time between commits comes
  from the profile (more aggressive = more often; roughly every 1.2-2.5 s on NORMAL) and is
  shorter when the carrier is near the CPU's goal or standing still (but never instant).
- Slides at a human carrier only during a commit.
- Steals still work exactly as today when the defender is within `stealR` (no change in
  `possession`), so the stand-off itself is what gives space.
The second CPU man (cover) is unchanged.

## 2. Faster human passes (match.js doPass, m.feel and a human pass)
Human passes (the aim-assist path, not `c.passTo` AI passes, and not chips) travel faster:
e.g. `FEEL.passBase` / `FEEL.passPerPx` / `FEEL.passMin` / `FEEL.passMax` replacing the KICK
values for a human pass. Targets: a 60 px pass >= ~165 px/s, a 120 px pass ~210-225 px/s, and
**never above ~225 px/s** (a team-mate's `trapMaxSpeed` is 235; faster ricochets off him). The
lead keeps working with the new speed. Through-balls (2.2) scale from the new base the same way
they did from the old one; the one-two passes too.

## 3. The receiver runs onto the ball (human team, m.feel)
When a human's targeted pass is played to a team-mate R (normal pass, through-ball, one-two
return to the passer, a keeper's throw by a human? no: only human passes) and the selection
moves to R (or R is already the selected player, as in the one-two return):
- New per-team record `team.recv` (player or null), set in `doPass`.
- While `team.recv === R`, the ball is not owned, and `m.passTarget === R`: thinkTeam treats R
  as an AI player for movement: he is the chaser (the existing passTarget bonus) and runs to
  meet the ball (intercept point; sprint when needed). `humanCmd` does not copy the stick into
  his `mx/my` (buttons: ignore PASS/SHOOT/SKILL presses for him until he has it; a SWITCH
  press (PASS without the ball) cancels the assist and switches as today).
- It ends when R takes the ball (the human's keys drive him from that tick), when anyone else
  touches it, when `passTarget` is cleared, at any stoppage, or on a manual switch.
- The HUD marker is already over R (selected), so the user sees who is receiving.
- Auto-switch never acts while `team.recv` is set or while the team's own pass is in flight.

## 4. Smarter pass target and calmer auto-switch
- **Target** (doPass aim assist, m.feel and a human pass): keep the cone, but score: stronger
  weight on the angle to the pointed direction (e.g. `cos * 3`), distance as now, keeper as now,
  and **a penalty for a blocked lane**: any opponent within ~8 px of the segment from the passer
  to the receiver's lead point (not behind the passer) costs ~1.0; an opponent within ~10 px of
  the receiver costs ~0.3. If every candidate is blocked the best one is still chosen (the
  stick decides). Allocation-free (reuse locals; no closures).
- **Auto-switch** with m.feel: cooldown `FEEL.swCooldown` ~0.6 s (vs 0.35), loose-ball margin
  up a little (e.g. >= 30 px and <= 0.65x), and no automatic switch while our own pass is in
  flight or `team.recv` is set. With m.feel off the existing constants are used (the 6
  auto-switch fingerprint cases must stay identical).

## Constants
A new `FEEL` block in config.js with every number above, commented.

## Difficulty levels
`npm run calibrate:difficulty` checks the 5 club levels stay evenly spaced. Run it with
`feel` on for the human side (that is how the game is played now); if the bands move, re-tune
`LEVELS` (src/teams/teams.js) or the FEEL level scaling until they pass again, and report the
before/after numbers. CPU-vs-CPU and the career calibration must not change.

## Evidence to report (scripted human bot vs CPU, NORMAL, many seeds; feel off vs on)
- mean distance from a human carrier to the nearest opponent while he has the ball;
- mean time a human keeps the ball per possession, and steals against the human per minute;
- human pass completion rate, and the share of completed passes received without the human
  steering (receive assist);
- how often the aim assist picks a receiver with a blocked lane;
- automatic switches per minute.
Put this measurement in a tool (e.g. `tools/feel_measure.mjs`, npm script `measure:feel`) so it
can be re-run when the user gives more feedback. Aim for clearly more space (e.g. carrier-to-
nearest-opponent up by at least ~50 %, steals against the human down by ~30-50 % on NORMAL)
while HARD/EXPERT still press noticeably harder than ROOKIE/EASY.

## Tests
- `node tools/sim_fingerprint.mjs`: the existing 44 cases identical BEFORE adding new ones;
  then add a few `feel: true` cases (1P with scripted input) and `--write`; report the count.
- `node tools/sim_matches.mjs` equal to the reference except us/tick; `calibrate`,
  `calibrate:pens` pass unchanged; `calibrate:difficulty` passes (after any re-tune).
- `tools/engine_test.mjs` new check: jockey stand-off and no-sprint inside `jockeyNear` vs a
  human carrier; commits happen and steals still occur; human pass speeds within the targets
  and under 235; the receiver meets the ball with the stick held in the passer's direction (it
  overran before); a blocked-lane receiver is passed over for an open one; auto-switch waits
  the new cooldown and never fires mid-pass; with feel off nothing changes.
- All browser suites pass (one at a time; replays and weather off as they already do).
- README: a short note in the controls/gameplay section (the receiver runs onto your passes;
  defenders jockey). ROADMAP is updated by the lead, not by you.
