# Phase 2.4: weather and time of day (build spec)

Read `ROADMAP.md` first: its "Working rules" apply. Where this spec and the roadmap's 2.4 notes
differ, this spec wins.

## 1. Conditions: new `src/weather.js` (pure, Node-runnable)
- `WEATHER = ['CLEAR', 'RAIN', 'SNOW', 'WINDY']`, `TIMES = ['NIGHT', 'DUSK', 'DAY']`
  (NIGHT is today's look).
- `conditions(weather, time, seed)` -> a plain object with everything the match and the renderer
  need: physics multipliers (`grip`, `speed`, `wind` x/y), look parameters (`mud`, `snow`,
  `stripes`, particle kind and count), and light (`ambient` [r, g, b], floodlight pool and lamp
  intensity factors). Exactly the neutral values for CLEAR + NIGHT.
- `pickWeather(seed)`: seeded random weather and time (for tournament and career played matches).

## 2. Feel (engine, opt-in)
- New createMatch option `weather` (the conditions object, or null). It sets per-match
  multipliers on `m`, **exactly 1 (wind 0) by default**:
  - `m.grip`: ball friction on the ground (`rollDecel`, `groundDrag`) in `updateBall`. RAIN:
    the ball skids on (less drag); SNOW: it dies quickly (more drag, lower bounce if you like).
  - `m.speed`: the player-speed line in `updatePlayer` (`max *= ...`). SNOW and RAIN a little
    slower.
  - `m.windX`, `m.windY`: a small constant acceleration on the ball while it is in the air.
  Multiply by these fields unconditionally (a multiply by exactly 1 and an add of exactly 0
  give bit-identical results), so there is no branch to get wrong; verify with the
  fingerprint.
- **The AI's copy of the friction model** (ai.js `perceive`, `prepBall`, `ballAt`) must read the
  same grip factor, through its `S` scratch array (set once per think from `m`), so the CPU
  judges the ball's roll correctly in the rain and snow.
- Born-fractional rule: fields on `m` that hold fractions are created holding the D value
  (0.5) and then set, like the rest of match.js.

## 3. Look
- **Pitch texture.** `buildPitch` (procgen.js ~580) gets parameters for mud patches (RAIN),
  snow cover (SNOW: white grass with the lines still visible) and stripe strength (DAY
  stronger). Built once per match at kick-off into a second canvas (or reused canvas) and
  uploaded with `renderer.updateTexture`; switch back to the plain pitch for CLEAR. Mind
  `applyExternalArt`: when external art replaces the pitch, the weather overlay still applies
  (or the closest sound equivalent: say what you did).
- **Particles.** Rain streaks and snowflakes drawn in `Scene.draw` after `_entities` and before
  the atlas flush (scene.js ~180), from a preallocated pool, moving with the wind, in palette
  colours. Zero allocation per frame. Cheap: the frame-time check must still pass.
- **Light.** `Scene.draw` reads a per-match ambient light and floodlight factors instead of the
  fixed `LIGHTING.ambient` / pool intensities. DUSK: warmer, darker ambient; DAY: bright
  ambient and the floodlights turned down. The quantize pass keeps every screen palette-exact.
- The menus (400x225) are not affected.

## 4. Choosing the weather
- **Friendlies:** a WEATHER choice on the match-up (vs) screen (src/teams/ui.js + screens):
  RANDOM / CLEAR / RAIN / SNOW / WINDY, and a TIME choice RANDOM / NIGHT / DUSK / DAY. LEFT and
  RIGHT already open the squads there, so use UP/DOWN to move between rows (e.g. KICK OFF,
  WEATHER, TIME) and LEFT/RIGHT to change a value when a weather/time row is selected; keep the
  existing squad shortcuts working when the KICK OFF row is selected, and say the controls on
  screen. Remembered for the session; the rematch keeps it (RANDOM re-rolls).
- **Settings:** a `WEATHER` row (default RANDOM: RANDOM / CLEAR / RAIN / SNOW / WINDY) that
  seeds the vs screen's default, and a `TIME` row is optional (only if the settings screen still
  fits; otherwise TIME defaults to RANDOM on the vs screen).
- **Career played matches** (and phase 3's tournament): `pickWeather(spec.seed)`.
- **CPU-vs-CPU simulations** (career quick sim, the other fixtures, calibrations): always CLEAR
  NIGHT (no option passed), so the career balance does not change.
- **The attract match** on the title: CLEAR NIGHT.
- HUD: a small weather icon or word next to the scoreboard plate is optional; the vs screen shows
  the choice.

## 5. Tests
- `node tools/sim_fingerprint.mjs`: all 40 cases identical, then add cases with weather on
  (one per weather) only after confirming the 40 are unchanged, and `--write`.
- `tools/engine_test.mjs`: physics multipliers at their neutral values give identical results;
  RAIN makes a rolled ball travel further and SNOW shorter; wind drifts a lofted ball; the AI's
  `ballAt` prediction matches the real ball's roll under each grip (small error); determinism.
- `tools/playtest.mjs` (or a new browser suite on port 8151+): palette-exact screenshots of every
  weather and every time of day; no per-frame allocation with RAIN and with SNOW on (the
  allocation check); the frame-time check still passes with particles on.
- `tools/playtest_teams.mjs` (port 8145): the vs screen's new rows (navigation, values, the
  squad shortcuts still work, frame_check).
- Career calibration passes unchanged (CPU fixtures are CLEAR).
- `sw.js`: add `src/weather.js`, bump VERSION.
