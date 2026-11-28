# Phase 2.3: goal replays (build spec)

Read `ROADMAP.md` first: its "Working rules" apply. Where this spec and the roadmap's 2.3 notes
differ, this spec wins. **The sim is never touched**: a replay is pure presentation, and a match
plays out identically with replays on or off.

## 1. Recording: new `src/replay.js`
- `createReplay()` -> an object holding one preallocated `Float32Array` ring of `REPLAY.ticks`
  (360 = 6 s) frames, plus a small preallocated `Uint8Array` event ring (event type per tick, up
  to 4 per tick: KICK, POST, BOUNCE, SAVE, GOAL, WHISTLE, so the replay can play their sounds).
- **One documented frame layout** (exported offsets; phase 5's online play sends these frames):
  per player (10): x, y, frame, dir, flip, jump, sheet; ball: x, y, z, roll, vx, vy; then
  m.state, score0, score1. Export `FRAME_FLOATS`, the offsets, `writeFrame(buf, off, m)` and
  `readFrame(buf, off, view)` so another module can reuse them.
- `record(m)`: main.js `tick()` calls it right after `stepMatch` (and the event dispatch). No
  allocation. `reset()` at every kick-off of a new match (main.js `kickoff()`).
- A **view object** built once, shaped like what `Scene` reads (scene.js `_target`, `tick`,
  `draw`, `_entities`): `{ state, players: [10 x { x, y, px, py, frame, dir, flip, jump, sheet }],
  ball: { x, y, z, px, py, pz, roll, vx, vy } }`. Playback fills it by interpolating between two
  recorded frames (write the interpolated values into both `p*` and the current fields, so the
  scene's own alpha does not matter, or drive `scene.alpha` with the fraction: either is fine).

## 2. Playback (main.js)
- **Trigger:** `EV.GOAL` in a human match (modes 1p, 2p, career; never the attract match) with
  the REPLAYS setting on. Shoot-out kicks emit `EV.PEN`, not `EV.GOAL`, so they never replay.
- **When:** let the live goal celebration run for `REPLAY.startDelay` (~1.2 s of the GOAL state,
  so `GOAL!` and the scorer line are seen), then main.js stops calling `tick()` (no
  `stepMatch`, no `input.tick`, no stats/commentary ticks) and plays the replay instead.
- **What it shows:** the last ~4 s before the goal up to ~0.4 s after it at real speed, then the
  final ~1.5 s before the goal again in slow motion (~0.35x). The camera follows the replay's
  ball through `scene.tick(view, null)` once per replayed tick (snap the camera at the start).
  Sounds: replay the recorded KICK/POST/SAVE/BOUNCE events at real speed (optional in slow
  motion); no goal horn the second time is fine.
- **Overlay (320x180):** a `REPLAY` tag (blinking, top-left, clear of the scoreboard plate) and
  a slim progress bar; the scoreboard shows the current score. No markers, no ticker, no
  centre calls. Palette colours, 6x8 font, no allocation.
- **Skip:** any key or pad button ends it at once. Add a press counter to `Input` (incremented
  on every keydown and pad button press) and compare it; also take the UI edges the press made,
  so the skip press does not also pause the game or kick the ball. When the replay ends, clear
  the input latches (a key pressed during the replay must not fire after it).
- **Afterwards** stepping resumes exactly where it stopped (same GOAL state and `stateT`), the
  scene's camera is snapped back to the live match, and the match continues identically.
- Pausing: PAUSE skips the replay (it is "any key"); a hidden tab ends the replay too.

## 3. Setting
`src/settings.js`: append `{ key: 'replays', label: 'REPLAYS', values: [true, false], words:
['ON', 'OFF'], help: 'SHOW A REPLAY AFTER EVERY GOAL' }` (default ON). The SETTINGS screen
already fits six rows after 2.1. README settings table updated.

**Every existing browser test must turn replays off** (e.g. through the `__pf.settings` object
or a seeded settings store) unless the test is about replays, so their timings do not change.
`__pf` gets a `replay` handle for tests.

## 4. Tests
- `tools/playtest.mjs` (port 8137):
  - with replays on, a goal in a live 1P match starts a replay after the delay; the tag shows
    (screenshot); it plays real speed then slow motion and ends by itself; the match then resumes
    (state, stateT and score exactly as when it stopped);
  - a key press skips it at once and does not kick the ball or pause;
  - **identical results:** the same seeded match (scripted input, many goals) played to full
    time with replays on and with replays off ends with the same score, glog and pstat;
  - **no per-frame allocation** during a replay and during live play with replays on (same
    method and threshold as the existing allocation check);
  - palette-exact screenshot of a replay frame.
- A Node unit test for `src/replay.js` (ring wrap-around, frame layout round-trip, interpolation)
  in a small `tools/replay_test.mjs` with an npm script `test:replay`.
- Fingerprints and sim_matches unchanged (nothing in src/sim changes).
- `sw.js`: add `src/replay.js`, bump VERSION.
