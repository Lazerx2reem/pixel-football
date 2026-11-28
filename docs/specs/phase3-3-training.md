# Phase 3.3: training and tutorial (build spec)

Built LAST in Phase 3. Read `ROADMAP.md` first: its "Working rules" apply. Where this spec and
the roadmap's 3.3 notes differ, this spec wins.

## 1. Where
EXTRAS gets a `TRAINING` row (EXTRAS_ROWS in src/extras/ui.js). Code in a new `src/training/`
(`logic.js` pure where possible, `ui.js` with the usual `create*Ui` pattern, `screens.js`).
TRAINING menu: `TUTORIAL`, `SHOOTING GALLERY`, `PASSING GATES`, `DRIBBLE SLALOM`,
`PENALTY PRACTICE`, each with its best score shown, BACK.

## 2. Engine (opt-in)
- createMatch option `drill: { kind, ... }` -> `m.drill` (null by default: every path identical;
  fingerprints unchanged).
- `p.off` (false by default) per player: an off player is placed outside the pitch, skipped by
  the AI (`thinkTeam`), by `separatePlayers`, by `possession` and by every selection/auto-switch
  path, and not drawn (scene `_entities` skips him).
- A drill clock replaces the match clock: no halves, no full time from the clock; the drill
  logic decides when it ends. No CPU attacking in drills unless the drill says so (the CPU
  keeper plays normally in the shooting gallery and penalty practice).
- The drill logic (training/logic.js) runs once per tick after `stepMatch`, reads the match and
  its events, keeps score, resets the ball/players (through small exported engine helpers, as
  pens.js does) and ends the drill. Allocation-free per tick.
- `feel: true` (the receive assist and fast passes matter in the passing drill).

## 3. Tutorial
On the real pitch, step by step, each step with a one- or two-line prompt panel (320x180, the
6x8 font, top or bottom so it never covers the action) and a tick when it completes:
1. MOVE (reach a marked spot), 2. SPRINT (hold sprint over a distance), 3. PASS (complete a
pass to a mate), 4. SHOOT (score past a passive keeper), 5. CHARGE AND CURL (score with a
charged, curling shot from an angle), 6. TACKLE (win the ball from a CPU dribbler: sprint/slide
near him), 7. CHIP (score with SKILL+SHOOT over an advanced keeper), 8. THROUGH-BALL
(SKILL+PASS into a running mate), 9. ONE-TWO (tap SKILL, get it back). Each step completes when
the matching game event is seen (e.g. a goal whose `glog.chip` is set). ESC pauses with
`SKIP STEP` / `QUIT`. The prompts show the real keys (keyboard; a pad's buttons when a pad is
in use). The README/tutorial controls text must match the game's actual controls.

## 4. Drills (scores go to records)
- **Shooting gallery**: 60 s, the ball respawns at a random spot in front of goal after each
  shot; goals against the CPU keeper (NORMAL keeper). Score = goals.
- **Passing gates**: 60 s, pairs of cones (drawn sprites, palette colours) appear; complete a
  pass to the mate through the gate (the ball's path crosses the gate segment and the mate
  receives it). Score = gates passed.
- **Dribble slalom**: a fixed slalom of cones; time to dribble through all of them and back
  (miss a cone: +2 s). Score = best time (lower is better).
- **Penalty practice**: reuses PENS (pens.js `startPens`): 10 kicks against the CPU keeper,
  then 10 saves against CPU takers (or alternate); score = goals scored + saves made.
- A result panel at the end: score, best, NEW BEST! when beaten, ENTER - AGAIN, ESC - BACK.

## 5. Records
`src/records.js`: a new stored field `drills: { gallery, gates, slalom, pens }` (best scores;
slalom in tenths of a second, 0 = none yet), filled with defaults when missing before the strict
check (old saves load), checked strictly otherwise. Achievement appended:
`{ id: 'graduate', name: 'GRADUATE', desc: 'FINISH THE TUTORIAL' }`. Training does NOT count
in the match records.

## 6. Tests
- Engine: `p.off` players never touch the ball or the AI; drill clock; with no drill everything
  identical (fingerprints).
- Node test for training/logic.js (`npm run test:training`): step completion rules, scoring,
  gate crossing geometry, slalom timing.
- `tools/records_test.mjs`: drills field, old saves, GRADUATE.
- Browser suite `tools/playtest_training.mjs` (npm `test:training-ui`, port **8153**): the
  TRAINING menu, every tutorial step completed by scripted input, every drill started, scored
  and ended, result panel, frame_check / palette, no per-frame allocation in a drill;
  screenshots.
- `playtest_extras.mjs`: the TRAINING row. sw.js: new files, VERSION bump. README: training.
