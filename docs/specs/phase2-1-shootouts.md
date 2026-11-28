# Phase 2.1: playable shoot-outs (build spec)

Read `ROADMAP.md` first: its "Working rules" apply to everything here (opt-in engine changes,
identical fingerprints, no per-frame allocation, palette-exact 6x8 screens, strict storage
decoders, sw.js precache + VERSION bump, slow browser tests run one at a time).

Where this spec and the roadmap's 2.1 notes differ, this spec wins. Deliberate differences:
- **No change to `collideWorld` is needed.** With `m.state !== ST.PLAY`, `crossGoalLine` already
  sets `b.inGoal` (in the net) or `b.out` (wide / over) without calling `scoreGoal`. pens.js reads
  those flags.
- **The CPU keeper does not use `keeperThink` as-is.** Its perception delay (`skill.reaction`,
  0.12-0.40 s) is longer than a penalty's flight (about 0.1-0.2 s), so it would never move. It
  makes a guess at the strike instead, using the same profile fields (`keeperRead`, `keeperDive`,
  `keeperSkill`). Details below.

## 1. Engine (src/sim)

### 1.1 New state, event and option
- `src/sim/defs.js`: `ST.PENS = 6`; `EV.PEN = 13` (a = 1 scored / 0 missed, x = kicking team index).
- `createMatch` option `pens: true` (default false). Sets `m.pens = true`. Also add on every match:
  `m.pensDue = false`, `m.pensDone = false`, `m.pensScore = [0, 0]`, `m.pk = null`
  (`m.pk` is built by `createMatch` when `opts.pens`, else lazily by `startPens`). Document the
  option in the createMatch comment block with the other opt-in options.
- `endHalf` (second half): exactly as today, plus: if `m.pens && m.score[0] === m.score[1]`,
  set `m.pensDue = true` (nobody celebrates; `w` is already -1, so this is unchanged).
- `stepMatch`: keep the existing cases byte-for-byte. Turn the FULLTIME `default:` into
  `simulate(m, dt, false); if (m.pensDue && m.stateT >= PEN.startDelay) startPens(m);` and add
  `case ST.PENS: stepPens(m, dt); break;`. With `pens` off, `pensDue` is never true, so every
  existing path is identical. `updateAnim` still runs for all players after the switch.
- New exported helper in match.js: `matchOver(m)` = `m.state === ST.FULLTIME && !m.pensDue`.
  Everything outside the sim that today means "the match is finished" by `state === FULLTIME`
  uses this instead (main.js, career/ui.js where relevant).

### 1.2 New `src/sim/pens.js`
Imports what it needs from match.js (export the internal helpers it uses, e.g. `resetPlayer`,
`resetBall`, `doShoot`, `updatePlayer`, `updateBall`, `possession`, with a comment "used by
pens.js"; a circular import is fine because nothing runs at module load). No DOM, no allocation
per tick (the `m.pk` record and its typed arrays are built once).

Exports:
- `PEN_ORDER = [3, 4, 2, 1, 0]` (takers by player index; kick k uses `PEN_ORDER[k % 5]`). Move it
  here; `src/career/flow.js` imports and re-exports it so its API is unchanged.
- `startPens(m)`: snapshot `m.shots`, `m.saves`, `m.pstat` into `m.pk` (preallocated copies),
  clear `pensDue`, set `m.state = ST.PENS`, `m.stateT = 0`, first kicking team =
  `m.rng.next() < 0.5 ? 0 : 1`, then set up kick 0. Exported so tests (and phase 3's penalty
  practice) can start a shoot-out directly.
- `stepPens(m, dt)`: one tick (below).
- `skipPens(m)`: for abandoning. If `m.state === ST.PENS` or `m.pensDue`: restore the snapshot
  (if one was taken), `m.state = ST.FULLTIME`, `m.stateT = 0`, `pensDue = false`,
  `pensDone = false`, ball loose and still. Idempotent; does nothing otherwise.

`m.pk` fields (all preallocated): `phase` (SETUP, AIM, FLIGHT, RESULT), `t` (time in phase),
`first` (team that kicks first), `n` (kicks taken, both sides), `kt` (kicking team), `taker`,
`keeper` (player refs), `humanT` / `humanK` (bool: that player is human-controlled this kick),
`aimY` (-1..1), `charge`, `dived` (bool), `scored` (bool, last kick), `hist` (Int8Array(2 * 40):
per side per kick, -1 not taken, 0 missed, 1 scored), `taken` ([0, 0]), snapshot arrays,
and the CPU taker's plan (`cpuAim`, `cpuCharge`, `cpuAt`) and keeper's plan (`gkDir`, `gkAt`).

**Geometry.** Every kick is at the right-hand goal (`FIELD.x1`) so the camera stays put. At each
kick's setup set `teams[kt].side = 1` and `teams[1-kt].side = -1`, so `oppGoalX(kicker) =
FIELD.x1` and `ownGoalX(keeperTeam) = FIELD.x1` (doShoot, inOwnArea and keeperTouch then work
unchanged). Spot: `(FIELD.x1 - PEN.spotDist, FIELD.cy)`, inside the D (`AREA_R` 46). Taker
`resetPlayer` 5 px behind the spot facing the goal; ball `resetBall` on the spot; keeper
`resetPlayer` on the line (`FIELD.x1 - 2`, cy) facing the taker. Everyone else: `resetPlayer`
into two still rows near the centre circle (kicking team on one row, the other team on the
other), every tick of the shoot-out their cmd is cleared and they do not move. Players stay in
`PS.NORMAL` except the taker after a goal (CELEBRATE) and a diving keeper.

**Who is human.** `humanT = !!teams[kt].ctrl && (teams[kt].lock < 0 || teams[kt].lock === taker.idx)`;
`humanK = !!teams[1-kt].ctrl && teams[1-kt].lock < 0` (in career Pro/lock mode the human takes
only his own kick and never keeps goal). For the HUD marker set the human team's `selected` to
the taker's index or 0 for the keeper; drawHud draws markers in PENS only over a human taker or
keeper (see 3.2).

**Phases of one kick:**
1. SETUP (`PEN.setupTime`, ~1.0 s): positions as above; nothing moves. At the end emit
   `EV.WHISTLE` and go to AIM.
2. AIM:
   - Human taker (reads `teams[kt].ctrl`): `aimY` follows the stick's vertical axis (`s.my`,
     -1 = top post side, +1 = bottom); left/right is ignored and the taker does not move.
     Holding SHOOT charges (`p.charging = true`, `p.charge += dt / KICK.chargeTime`, max 1;
     the existing charge bar shows it). Releasing SHOOT strikes. If no strike after
     `PEN.aimMax` (~10 s), strike automatically at charge 0.5 to the centre.
   - CPU taker: at AIM start pick `cpuAim` (corners, sides or centre; mostly corners) and
     `cpuCharge` from `m.rng`, and a run-up time `cpuAt` (~0.6-1.3 s) shown as charging; strike
     when it elapses.
   - **Strike = `doShoot(m, taker, charge)` with `cmd.hasAim = true`**, `aimX = FIELD.x1`,
     `aimY = FIELD.cy + aimY * (GOAL.half - KICK.cornerInset)`, and `cmd.err`:
     human `(KICK.humanAimErr + KICK.humanAimErrCharge * charge) * p.aim * PEN.humanErrMul`;
     CPU `teams[kt].skill.aimErr * p.aim * PEN.cpuErrMul`. So full power into a corner risks
     a miss, and a player's shooting attribute (`p.aim`) matters. Go to FLIGHT.
   - Human keeper during AIM: UP/DOWN shuffles along the line (`|y - cy| <= GOAL.half - 3`,
     slow, no forward movement). PASS or SHOOT *pressed* dives (`cmd.divePressed`,
     `diveDir = sign(s.my)`; a dive with the stick centred does nothing). A dive is allowed once
     the taker has started (human taker charging, or the CPU run-up started), once per kick.
   - CPU keeper: decides at the strike (see FLIGHT).
3. FLIGHT: step the taker, keeper and ball with the normal `updatePlayer` (keeper dive physics)
   and `updateBall`; while the ball is not out and not in the goal, run `possession(m)` so the
   keeper can catch or parry it through `keeperTouch` (only the keeper is near; the taker has a
   kick cooldown). CPU keeper at the strike: with probability `skill.keeperRead * PEN.readMul`
   (clamped) it reads the side the shot will cross (the y where the ball's path meets the line;
   within `PEN.centreBand` of cy = stay), otherwise it guesses left / stay / right at random;
   it dives (or stays) after `PEN.cpuDiveDelay`. The kick ends:
   - **scored** as soon as `b.inGoal !== 0`;
   - **missed** when `b.out` (wide or over), when the keeper holds it (`b.owner === keeper`),
     when it is parried away (moving away from goal), or after `PEN.flightMax` (~2 s) without
     going in. A shot off the post that then goes in counts.
   On the result: `hist`/`taken`/`m.pensScore` update; emit `EV.PEN` (a = 1/0, x = kt); a
   scorer celebrates (`PS.CELEBRATE`). Go to RESULT.
4. RESULT (`PEN.resultTime`, ~1.5 s): ball and players settle. Then check whether it is
   decided: during the first five each, as soon as one side cannot catch up (same rule as
   `shootout()` in career/schedule.js); after five each, at the end of any round with unequal
   scores (sudden death). Cap at `PEN.maxRounds` (20) per side, then decide with `m.rng` (like
   `shootout()`'s fallback). Not decided: next kicker = the other team (alternating), set up
   the next kick. Decided: restore the stat snapshot, `pensDone = true`, `m.state =
   ST.FULLTIME`, `m.stateT = 0`, the winners celebrate, emit `EV.FULL` with the winner index.

**Match stats are untouched by the shoot-out.** `doShoot` and `keeperTouch` bump `m.shots`,
`m.saves` and `m.pstat`; restore them from the snapshot at the end of every PENS tick
(`Int16Array.prototype.set` from the preallocated copy: no allocation). `scoreGoal` is never
called, so `m.score` and `m.glog` never change. Tests check all of this.

### 1.3 Constants
New `PEN` object in config.js: `startDelay` (pause after the full-time whistle before the
shoot-out starts, ~2.5 s), `spotDist` (~36), `setupTime`, `resultTime`, `aimMax`, `flightMax`,
`humanErrMul`, `cpuErrMul`, `readMul`, `centreBand`, `cpuDiveDelay`, `cpuRunMin/Max`,
`maxRounds`. **Tune them with a small Node calibration** (add it to engine_test as a check, or
a `tools/pens_calibrate.mjs` with an npm script `calibrate:pens`):
- CPU vs CPU, 'normal' profiles, many seeded shoot-outs: conversion 65-85 %.
- Scripted human taker vs a 'normal' CPU keeper: full charge into a corner scores 65-90 %; a
  weak shot to the centre scores under 50 %; a full-power corner shot sometimes misses the
  target (wide) but under 25 %.
- CPU taker vs a scripted human keeper who dives the right way at the strike: saves 30-60 %;
  who never dives: saves under 20 %.
Record the measured numbers in the test output.

## 2. Career wiring (the delicate part)
- `main.js startCareerMatch`: `o.pens = spec.kind !== 'L'` (cup ties the user plays).
- **Commit at "match over"**, not the first FULLTIME frame: main.js `handleUi`, `render`,
  `recordFinished`, the visibilitychange handler and the attract loop use `matchOver(m)`.
  During the pause before the shoot-out and during it, the match is still "in progress": PAUSE
  works, the result panel does not show.
- `career/ui.js matchDone(m)`: when `m.pensDone`, commit with
  `{ pens: [m.pensScore[0], m.pensScore[1]] }`; otherwise as today.
- `flow.js playRound(state, played, opts)`: new `opts.pens`, used **only** for the user's own
  played fixture, and only if it is valid: two integers 0..99, not equal, on a cup round
  (`kind !== 'L'`) whose played score is level. Otherwise it is ignored and the existing
  simulated `shootout()` decides, exactly as today. Thread it through `playRoundR` as a new
  argument; `recoverLive` passes nothing.
- **Abandoning** (SIM TO FULL TIME, the page closing, `recoverLive` after a reload) keeps the
  simulated shoot-out:
  - `flow.js abandon(m, spec)`: `if (m.state !== ST.PENS) runToEnd(m); skipPens(m);` (runToEnd
    stops at the first FULLTIME, which may have `pensDue`).
  - `career/ui.js abandoned(m)`: for a match already at FULLTIME or in PENS, `skipPens(m)` then
    commit as a played match (`played` 1; the 90 minutes were played); otherwise as today.
  - Afterwards the match is at FULLTIME with `pensDue` false, so `recordFinished` records it,
    and the result panel shows the report's simulated shoot-out (app.pens0/1, as today).
- `checkPens` in save.js already accepts any unequal pair: no save-format change.
- The pause menu's second row reads `SIM SHOOT-OUT` instead of `SIM TO FULL TIME` while the
  match is in PENS or `pensDue` (pass a flag to `drawPause`).

## 3. Friendlies, UI and records

### 3.1 Settings row
`src/settings.js` SETTING_ROWS: append `{ key: 'drawPens', label: 'SHOOT-OUTS', values: [false,
true], words: ['OFF', 'ON'], help: 'A DRAWN FRIENDLY GOES TO PENALTIES' }` (default OFF; old
saves load because missing keys take defaults). main.js `startMatch` (modes '1p' and '2p', never
'demo') and `startTeamsMatch` set `o.pens = settings.drawPens === true`. The SETTINGS screen
lays rows out at `64 + i * 24`; with a 4th row that hits the divider at y 140. Re-space it so
**six** rows fit without overlap (2.3 adds REPLAYS and 2.4 a default WEATHER), e.g. rows at
`40 + i * 18`, divider and help text moved below the last possible row; `frame_check` must
pass. README's settings table gets the row.

### 3.2 In-match HUD (src/ui.js drawHud), 320x180
In `ST.PENS`, and in FULLTIME with `pensDue`:
- The scoreboard plate stays (match score). Its clock row shows `PENALTIES` instead of the
  clock and `1ST/2ND`.
- A tally panel just under the plate: one row per team (team name in its chip colour), a dot per
  kick (scored, missed, still to take) for the five regulation kicks, or the latest five in sudden
  death, and the shoot-out score. Use palette colours only. No overlap with the plate.
- Big centre calls: `PENALTIES` (scale 2) during the pause before the shoot-out and the first
  setup; `GOAL!` / `SAVED!` / `MISSED!` during RESULT (`SAVED!` when the keeper touched it last).
- Bottom line during SETUP/AIM: the taker's team and name (`m.pname` when set, else the team
  name and `KICK n`). For a human taker a one-line hint (aim and hold/release SHOOT); for a human
  keeper a one-line hint (UP/DOWN and PASS to dive). Hide the commentary ticker during PENS
  (main.js `app.ticker` condition) so the two don't overlap.
- Human taker in AIM: a small yellow mark on the goal line at the aim point.
- Markers: in PENS draw a marker only over a human taker or human keeper.
- Zero allocation: no string building per frame (prebuild team/taker strings into `m.pk` or a
  module cache at kick setup; there are at most 10 distinct taker strings per match).

### 3.3 Result panel (src/ui.js drawResult)
Show penalties in **every** mode when `pens0`/`pens1` are a decided shoot-out on a level score:
career and 1P as today (`PENALTIES` then `YOU WIN 4-3` / `YOU LOSE 3-4` from the human's side;
1P's human is side 0); 2P: `PENALTIES` then `<NAME> WIN 4-3` (mirror match `P1 WINS 4-3` /
`P2 WINS 4-3`), the score from the winner's side, fitting the 196 px panel (drop to scale 1 if a
long name would not fit). main.js sets `app.pens0/pens1` from `m.pensScore` at match over for
non-career matches with `m.pensDone`; career keeps reading the report (equal to the played
shoot-out when one was played).

### 3.4 Sounds and effects
main.js `dispatch`: `EV.PEN` with a = 1 plays `sfx.goal()`; a miss plays nothing extra (the
save/post sounds already fired). `scene.onEvent`: `EV.PEN` with a = 1 flashes like a goal (no
shake). Do NOT emit `EV.GOAL` in the shoot-out (2.3's replays trigger on EV.GOAL). Commentary
needs no change (its EV.SAVE line is fine; EV.PEN is ignored).

### 3.5 Records (src/records.js)
- Summary field `shootout: [p0, p1] | null`: the **played** shoot-out only (`m.pensDone`); a
  simulated one after abandoning does not count. main.js `matchSummary` fills it.
- New stored field `shootouts: { p, w }`: shoot-outs a human side played against the CPU
  (1 PLAYER and CAREER) and won. 2 PLAYERS shoot-outs are not counted. The decoder fills
  `{ p: 0, w: 0 }` when the field is missing **before** the strict check (old saves keep
  loading), and checks `0 <= w <= p` otherwise. Keep `v: 1`.
- Append achievement `{ id: 'shoot-out-win', name: 'SHOOT-OUT WIN', desc: 'WIN A SHOOT-OUT
  AGAINST THE CPU' }`. W/D/L stay as they are (a shoot-out does not change a draw).
- RECORDS screen (extras/screens.js): a `SHOOT-OUTS` row in the BESTS box, `WON w OF p`. Re-space
  the box's rows so nothing overlaps (frame_check).
- Update records.js's header comment.

## 4. Tests (all existing suites must still pass; fingerprints unchanged)
- `tools/engine_test.mjs`, new check (m) shoot-outs:
  - a match with `pens: true` forced level near the end of the second half goes FULLTIME
    (`pensDue`) -> PENS after `PEN.startDelay` -> FULLTIME with `pensDone`, `pensScore`
    unequal; the decided rule is right (early finish in the first five, sudden death after);
  - `m.score`, `m.glog`, `m.shots`, `m.saves`, `m.pstat` are identical before and after;
  - same seed, same shoot-out (determinism); no NaN;
  - human taker (scripted slot): aiming up with a full charge sends the ball at the top half of
    the goal; human keeper: stick down + PASS during the CPU run-up -> keeper in `PS.DIVE` with
    `sdy = 1`; a dive with the stick centred does nothing;
  - CPU taker: a worse `aim` multiplier misses more (statistical, fixed seeds);
  - `skipPens` from PENS and from FULLTIME+pensDue gives FULLTIME, `!pensDue`, `!pensDone`;
  - `pens: false` (default) on a level match: FULLTIME with `pensDue` false (unchanged).
  - the calibration numbers from 1.3.
- `tools/career_test.mjs`:
  - a level played cup tie with `{ pens: [4, 3] }` -> `report.fixture.pens` is `[4, 3]` and the
    tie winner follows it; the save round-trips;
  - invalid `opts.pens` (equal, non-integer, on a league round, on an unequal score) falls back
    to the simulated `shootout()` result;
  - abandoning a match in PENS / in FULLTIME+pensDue gives the simulated shoot-out.
- `tools/records_test.mjs`: shoot-out counts, the achievement (played shoot-outs only, vs CPU
  only), an old save without `shootouts` still loads, a bad `shootouts` is refused.
- `tools/playtest.mjs` (browser, port 8137), new checks:
  - SHOOT-OUTS setting default OFF: a level friendly ends with the result panel, no PENS;
  - with it ON: a 1P match forced level reaches PENS; screenshot the HUD during a human kick
    and during a CPU kick; the human scores or misses through the real input slot; the result
    panel shows `PENALTIES` and `YOU WIN`/`YOU LOSE n-m`; screenshot it;
  - palette-exact screenshots in PENS;
  - no per-frame allocation during a shoot-out (same method and threshold as the live-play
    check).
- `tools/playtest_career.mjs` (port 8139): a played cup tie forced level: `app.committed` stays
  false during the shoot-out and becomes true at match over, with the report's pens equal to
  `m.pensScore`; SIM SHOOT-OUT from the pause menu mid-shoot-out commits a simulated result.
- `tools/playtest_extras.mjs` (port 8149): the SHOOT-OUTS settings row (cycles, saves, layout)
  and the RECORDS row; frame_check passes.
- `sw.js`: add `src/sim/pens.js`, bump VERSION; `npm run test:pwa` passes.
- `node tools/sim_fingerprint.mjs` (40 cases identical), `node tools/sim_matches.mjs` equal to
  `tools/sim_reference.txt` except the us/tick line, `npm run calibrate`,
  `npm run calibrate:difficulty` pass.

## 5. Docs
README: shoot-out controls (taker: UP/DOWN aim, hold and release SHOOT; keeper: UP/DOWN, PASS or
SHOOT to dive), the SHOOT-OUTS setting, the new achievement if achievements are listed.
