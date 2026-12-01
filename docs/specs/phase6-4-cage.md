# Phase 6.4: indoor cage pitch (build spec)

Read `ROADMAP.md` first: its "Working rules" and the "Phase 6" section apply. The spec fixes the decisions; you fill in the detail from the code. Append a "Decisions taken" list at the end when done.

The user chose: **a PITCH choice (GRASS / CAGE) on the friendly match-up screen only.** Career, tournament, training and challenges stay on grass for now. Online carries the flag (see 4).

## 1. Engine (opt-in `cage: true`)
- **Today the pitch already has boards.** In `collideWorld` (src/sim/match.js ~919-986) the ball rebounds off the touchline and end boards (`WALL_PAD` 5 px outside the lines, src/config.js:37) when `b.z < BOARD_H` (9). Higher, it goes out through `ballOut` (~875-897): a throw-in, a corner or a goal kick. `crossGoalLine` (~912) sends a ball over the bar out.
- **`cage: true`:**
  - the touchline and end-wall rebounds apply at any height;
  - on the end walls above the goal mouth, a ball over the crossbar rebounds off the wall/net behind and above the goal instead of going out;
  - there are no `ballOut` calls in cage play, so no throw-ins, corners or goal kicks.
  - Use `BALL.wallRest`, and perhaps a slightly different restitution for the net above the goal if it plays better: say what you chose.
  - The ball keeps its height (z) and vertical speed through a wall bounce, so lofted balls drop back into play.
- **Players** keep their clamp inside the lines (`updatePlayer` ~767-770).
- **The AI** needs no change (its ground prediction already clamps to the boards, ai.js ~98-99). Optional: model the rebound in `ballAt`, only behind the option (a new `S` slot).
- **Neutrality:** with the option absent or false, every path is identical. Fingerprint 54/54 must be confirmed before you add cage cases, then `--write`.

## 2. Look
- **A cage version of the pitch** (src/procgen.js `buildPitch` ~604-689 bakes the grass, lines and boards into one texture):
  - artificial-turf tint (still palette-exact);
  - mesh/fence boards instead of advertising boards;
  - an indoor feel.
- **Build and cache** it at kick-off like the weather looks:
  - the key comes from `pitchKey` (src/weather.js ~96-99) plus a cage letter;
  - cached in `pitchLooks`;
  - uploaded with `renderer.updateTexture` (src/main.js `applyConditions` ~267-286).
- **A front fence** drawn over the bottom boards and the near goal end, so the players read as "inside": a light pass in `Scene.draw` before `r.flush` (src/scene.js ~238), tinted quads as `_particles` / `_marks` do. Zero per-frame allocation. It must not hide the ball or the players badly; keep it subtle.
- **Indoors:** weather is forced CLEAR (no rain or snow particles, no wind), and the light is an indoor floodlit look (pick a time-of-day lighting that fits, or a new neutral light, through `scene.setConditions`).
- External art (`applyExternalArt`): if external art replaces the pitch, the cage look must still apply, or the closest sound equivalent. Say what you did.

## 3. Match-up screen (src/teams/ui.js + screens.js)
- **A PITCH row** with the existing KICK OFF / WEATHER / TIME rows: GRASS / CAGE.
  - It must fit at 400x225 with no overlap (frame_check), and keep the squad shortcuts and touch regions working.
  - When CAGE is chosen, the WEATHER and TIME rows show `INDOOR` and can't be changed.
  - Remembered for the session; the rematch keeps it.
- `Teams.matchOpts` / main.js `startTeamsMatch` pass `cage: true`. Co-op and 2P friendlies included.
- **Not** in career, tournament, training or the demo.
- The match HUD needs nothing new (optional: a tiny "CAGE" word by the weather icon).

## 4. Online
The host's `start` message (src/main.js ~577-592) carries the cage flag and the guest's validator accepts it. The guest renders the cage look. The guest never simulates, so it only needs the look. Online lobbies use the shared match-up screen: the host chooses PITCH like WEATHER.

## 5. Tests
- **tools/engine_test.mjs,** a new check:
  - with cage on, a lofted ball at every wall (touchlines, end walls, over the bar) rebounds and never makes `ST.DEAD` from out-of-play over a long run;
  - no `EV.OUT`;
  - goals still count normally;
  - determinism;
  - with cage off, everything is identical.
- **Fingerprint:** 54/54 identical first, then add 2-3 cage cases and `--write`.
- **tools/playtest_teams.mjs** (port 8145): the PITCH row, the INDOOR lock on weather/time, the squad shortcuts still working, frame_check; a cage match kicks off.
- **tools/playtest.mjs:** a palette-exact screenshot of a cage match; no per-frame allocation in a cage match (the usual method).
- **test:online:** the cage flag reaches the guest (if it fits the existing suite cheaply).
- All other suites pass; `sim_matches` equals the reference except us/tick; the calibrations pass (they stay on grass).
- README: the cage pitch.

## Decisions taken

- **Walls:** the cage only removes the height test (`b.z < BOARD_H || m.cage`) on the four board rebounds in `collideWorld`, so the walls use `BALL.wallRest` (0.62) and the same `vx/vy *= 0.94` and `EV.BOUNCE` as the boards; z and vz are untouched, so a lofted ball drops back into play.
- **The net above a goal:** in `crossGoalLine`, a ball over the bar in the cage meets a net hung in the plane of the goal line (the ball is put back at `gx - end * 0.6`, like a post hit, so it never travels over the goal's roof). Restitution `BALL.cageNetRest` 0.3 (softer than the walls: a ball over the bar drops near the goal line instead of pinging back to midfield), `vy *= 0.94`, z and vz kept, an `EV.BOUNCE` at half intensity when it comes in faster than 35 px/s. No `ballOut`, `EV.OUT` or DEAD ball ever happens in the cage (engine check (s): 0 over 5 whole matches; on grass the same pads put it out 34 times).
- **Players** keep their clamp; **the AI** is unchanged (no `ballAt` rebound model): its ground-roll prediction already clamps to the boards, and only lofted balls behave differently.
- **Neutrality:** `cage: !!opts.cage` is the only new match field; 54/54 confirmed before the cage cases. Three fingerprint cases added (`cage/1p` 1P normal feel, `cage/2p` 2P normal feel, `cage/coop` co-op hard feel), then `--write`: 57/57. `tools/teams_test.mjs` and `tools/engine_test.mjs` now expect 57/57.
- **Conditions:** `cageConditions(seed)` in src/weather.js = `conditions('CLEAR', 'INDOOR', seed)` + `cage: 1`. INDOOR is a new light (not one of the TIMES choices): ambient [0.7, 0.74, 0.84] (an even, cool hall light), floodlight pools 0.42, tower lamps 0. Engine values are the neutral CLEAR ones (grip 1, speed 1, no wind, no particles).
- **The cage pitch** (`cagePitch` in src/procgen.js, key `'C'` from `pitchKey`, cached in `pitchLooks`, uploaded by `applyConditions` like the weather looks) is drawn entirely in code as palette indices: a hall floor and back wall (roof truss, cladding, steel columns, two banners lettered FLOODLIGHT and FIVES in the game's own 5x7 glyphs, exit signs), artificial turf (G4 with darker roll seams every 32 px, light noise), white lines, the far fence (dark mesh, top rail, posts every 48 px) above a steel kickboard, the end walls with the goal gaps, and a near kickboard. No weather is applied over it (indoors is always CLEAR).
- **External art:** the cage pitch is code-drawn whether or not `applyExternalArt` replaced the pitch (it never reads `pitchBase`, unlike `weatherPitch`): the cage, its fences and its hall have to line up with the engine's walls, which pitch art drawn for grass would not. The shipped `assets/atlas.json` has no pitch frame today, so nothing is lost; the players and ball are the atlas's as usual (checked with the generated art and with `?procedural`).
- **Scene:** with `cage` set, the floodlight towers, the stands and their camera flashes are not drawn (the cage's back wall replaces them); the foreground crowd heads still are (spectators outside the near fence). The front fence (`Scene._fence`) is drawn after the particles, before `r.flush`: 16 px tiles of a white diamond-mesh mask (`SPR.FENCE`, 16x32 in the atlas) tinted INK at alpha 0.45, 22 px tall on the near kickboard, a CHALK top rail and SILVER/SLATE posts at alpha 0.7 every 48 px plus the right corner. Only the visible tiles are drawn, with module-level constants: zero allocation. Over the players and ball it darkens them a little and never hides them.
- **Match-up screen:** PITCH is the fourth row (KICK OFF, WEATHER, TIME, PITCH at y 135/146/157/168), so the existing rows keep their indices for keys, taps and online; the club boxes are 6 px shorter (TACTIC / SECOND KIT at y 121) to make room above the controls line at 180. CAGE shows CYAN with "INDOORS - THE WALLS KEEP IT IN"; GRASS "OUTDOORS - THROW-INS, CORNERS". With CAGE, WEATHER and TIME show INDOOR (PALE, no arrows, STEEL labels), are skipped by UP/DOWN (`vsStep`) and register no tap region (`vsLocked`); their choices are kept and come back with GRASS. The footer hint on KICK OFF reads "UP/DOWN - WEATHER, TIME, PITCH" (or "UP/DOWN - PITCH" in the cage). The choice (`u.pitch`) is kept for the session and by the rematch. The HUD is unchanged.
- **Modes:** `startTeamsMatch` passes `cage: true` and the cage conditions for 1P, 2P and co-op friendlies; career, tournament, training and the demo never do. `startMatch` takes `opts.cage === true` for the tests only (never for the demo).
- **Online:** the host's `vs` message carries `pitch` (the guest's match-up shows the same rows), and the `start` message carries `cage` (with weather CLEAR and time INDOOR). The guest's validator accepts `cage` absent, false or true, and with true only CLEAR / INDOOR; it builds the match with `cage` and the cage conditions, so it draws the same look.
- **Tests added:** engine check (s); playtest_teams: the PITCH row, the INDOOR lock (2 tap rows, keys skip the locked rows), squad shortcuts with CAGE, GRASS restoring the choices, a cage kick-off (CLEAR / INDOOR, pitch 'C'), the rematch, the session memory, co-op and 2P cage matches; playtest.mjs: a palette-exact cage match, the front fence band, a lofted ball rebounding high off the far wall, and no per-frame allocation in a cage match; playtest_touch: PITCH taps; online_test: the cage reaches the guest (and the next start without it is grass again).
