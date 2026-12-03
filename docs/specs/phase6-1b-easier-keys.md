# Phase 6.1b: easier default keys (build spec)

Read `ROADMAP.md` first: its "Working rules" and the "Phase 6" section apply. Step 1 (docs/specs/phase6-1-settings-controls.md, with its "Decisions taken") built the bindings: src/keys.js (defaults, extra keys, labels), src/input.js (the binding table), the CONTROLS screen and every key hint. Read that spec and src/keys.js first. The spec fixes the decisions; the builder reads the code and fills in the detail. Append a short "Decisions taken" list at the end of this file.

## Why
Play-testers found the keyboard controls hard on the hand. The user decided (4 Dec):
- **RETURN (Enter) shoots for player 1 in 1-player play.** Not in the 2-player modes, where Enter sits among player 2's keys.
- **SHIFT sprints for player 1** (and tackles without the ball, as the sprint key does today).
- No other helpers (no toggles, no easy shooting).

## 1. The new keyboard defaults
- **Player 1 SPRINT:** the default becomes **left Shift** (`ShiftLeft`) in every mode. In 1-player play **right Shift** sprints too (P2 is not playing, so it is free). **K keeps working** as an extra key, like B today.
- **Player 1 SHOOT:** the stored default stays **J** (it is P1's shoot in 2-player modes). In 1-player play **Enter** (and the numpad Enter) shoot too, as a 1-player extra like the arrows. **J and V keep working.**
- **Player 2 is unchanged** (the arrows, `,` pass, `.` shoot, `/` sprint, `;` skill, right Shift sprint).
- **"1-player play"** means wherever the bindings table is built for one keyboard player (src/keys.js `liveCodes(..., two = false)`): 1 PLAYER, career, SUMMER CUP, training and the tutorial, and online (one player per computer). 2 PLAYERS VERSUS and TOGETHER (co-op) are 2-player.
- **The extra-key rule stays:** an extra works while its action is still on its default and no player in the mode has bound that key (step 1, "Extra default keys"). The binding table in src/input.js holds 2 keys per action today; make room for the extras that now exist (P1 SPRINT in 1-player: left Shift, K, B, right Shift; P1 SHOOT in 1-player: J, V, Enter, numpad Enter). It is still built once in `setBindings`, never per frame.
- **Enter stays reserved** on the CONTROLS screen (it cannot be bound to an action: it is the menu key). Shift is already bindable.
- **Saved bindings:** a player who saved custom keys keeps them. Nobody outside this machine has saved keys yet (step 1 is not published), so no migration is needed.
- **Pads and touch are unchanged.**

## 2. Enter in a match
Enter is also the menu OK key (`UI.OK`), which a match reads in a few places (src/main.js ~1013-1138): the half-time skip, the pause panel, the full-time result panel, the career and cup result screens, a replay skip if there is one, the online guest menu. With Enter now shooting in 1-player play:
- **A shooting press must never also act as OK.** Holding or pressing Enter to shoot when the half ends, a goal goes in or the final whistle blows must not skip the half-time break, a replay or the result panel. Those need a fresh press of Enter made after they appeared (a short guard of about 0.4 s too, so a press already on its way does not count). Find every `take(UI.OK)` reached during a match and decide each; list them in "Decisions taken".
- **While paused,** Enter resumes as today (no shooting happens while paused).
- **The shoot-out:** a human taker shoots with SHOOT as before; check Enter does not also trigger an OK there.

## 3. The hints
- **Every hint shows the key for the mode it is about** (`keyLabel`, src/keys.js; the sites are listed in step 1's spec, section 4):
  - 1-player hints (the title help, the pause panel, the training and tutorial prompts, career and cup screens, online) show **ENTER** for SHOOT and **SHIFT** for SPRINT;
  - 2-player hints (the match-up screens for VERSUS and TOGETHER) show **J** and **L-SHIFT** for player 1;
  - a player who rebound SHOOT or SPRINT sees his own key, as today.
- `keyLabel` needs to know which kind of hint it is drawing (for example a `two` argument, or separate 1-player labels); keep the title help's 37-character limit and its shortening steps (step 1, "Labels"). "ENTER SHOOT - SHIFT SPRINT/TACKLE - L SKILL" is too long, so the title falls back to the shorter form.
- **The CONTROLS screen:** P1 SPRINT shows L-SHIFT, P1 SHOOT shows J; the info line under the table names the extra keys ("ENTER SHOOTS TOO IN 1 PLAYER", "K AND R-SHIFT (1 PLAYER) SPRINT TOO", or similar, fitting the line).
- **README:** the controls table shows the new defaults (1 player: WASD or the arrows, SPACE pass, ENTER or J shoot, SHIFT or K sprint, L skill; 2 players: as before but P1 sprints with left Shift or K).

## 4. Tests
- **test:controls** (tools/playtest_controls.mjs): in a 1P match Enter shoots (a charged shot leaves the foot) and left and right Shift sprint (the player's speed is the sprint speed); J and K still work; in a 2P match Enter does not shoot and right Shift is P2's sprint, while left Shift sprints for P1; a held Enter at the final whistle does not skip the result panel, and at half time does not skip the break; the title help and a training prompt say ENTER and SHIFT; the CONTROLS screen info lines; rebinding P1 SHOOT to another key turns the Enter extra off (the rule above); screenshots.
- **Node:** if src/keys.js has unit checks (test:controls or elsewhere), extend them: `liveCodes` for the new extras in 1-player and 2-player, labels per mode, the decoder still accepts the old defaults as custom keys.
- **Update every suite that expects the old hints** (grep tools/ for `K SPRINT`, `J SHOOT`, `WASD`, `SPRINT/TACKLE`).
- **All existing suites pass.** Fingerprint 54/54 identical; sim_matches equals the reference (except us/tick). No engine change.
- **sw.js:** **do not change VERSION** (the merge does that).

## How to work (this lane)
- Work only in this worktree (`.worktrees/keys`, branch `phase6-keys`). Do not commit, do not push, do not touch the main checkout or the other worktrees.
- Three other agents run browser suites at the same time. Run **every** browser suite through the shared lock script (the path is given in your task). Node suites need no lock.
- The machine is slow. Known flaky checks: "title: 60 fps" and the per-frame allocation checks; re-run once before investigating.
- Report: what you changed, the decisions (especially every in-match OK site), every suite's result, and the screenshot paths.

## Decisions taken
- **Defaults (src/keys.js):** P1 SPRINT is stored as left Shift (`ShiftLeft`); K became an extra (every mode, like B). P1 SHOOT stays J. The extras, in the order `liveCodes` lists them: P1 PASS C; P1 SHOOT V, then Enter and numpad Enter (1 player only); P1 SPRINT K, B, then right Shift (1 player only); P1 moves the arrows (1 player only); P2 SPRINT right Shift. The rule is unchanged: an extra works while its action is on its default and no player in the mode binds the key. Enter can never be bound, so it shoots in 1-player play whenever P1 SHOOT is on J.
- **Binding table (src/input.js):** `MAX_LIVE = 4` keys per action (P1 SHOOT and SPRINT in 1 player have four), so the `Int16Array` is 2 modes x 2 players x 8 actions x 4. Still built only in `setBindings`; Enter and numpad Enter share one key index, and an index is stored once per action. `_held` reads the four entries; no allocation.
- **Old saves:** a stored P1 set with SPRINT on K (the old default) loads unchanged as custom keys, so its SPRINT extras (B, both Shifts) are off and SHOOT's are on. No migration (the spec: nobody outside this machine has saved keys).
- **Labels:** `keyLabel(p, a, two)` and `keysLine(p, two)`; the names are cached per `setBindings`. A 1-player hint (`two` false, the default) shows ENTER for P1 SHOOT while Enter shoots (SHOOT on J), and SHIFT for P1 SPRINT while it is on left Shift and right Shift sprints too (L-SHIFT if P1 gave right Shift to another action). 2-player hints, P2 and rebound keys show the key's own name. Only `bothKeysLine` (the 2 PLAYERS mode screen, the VERSUS and co-op match-ups, a cup's 2P / co-op match-up) passes `two`; every other site is 1-player: the title help, training and tutorial prompts, the career lines, the cup's "P1 PLAYS ALONE" line, the online "YOUR KEYS" line. "P2 PLAYS ALONE" uses P2's keys, which have no 1-player names.
- **Title help:** at the defaults `WASD/ARROWS MOVE - SPACE PASS/SWITCH` and `ENTER SHOOT - SHIFT SPRINT - L SKILL` (36 characters; the /TACKLE form is 43). One shortening step was added at the end: if the line still does not fit 37, it drops the SKILL part (for example SKILL on R-SHIFT gives `ENTER SHOOT - L-SHIFT SPRINT`).
- **CONTROLS line:** `P1 SHOOT - DEFAULT J - V TOO, ENTER IN 1 PLAYER`, `P1 SPRINT - DEFAULT L-SHIFT - K AND B TOO, R-SHIFT IN 1 PLAYER` (62 characters, fits the 63), `P1 UP - DEFAULT W - IN 1 PLAYER UP WORKS TOO`, `P2 SPRINT - DEFAULT / - R-SHIFT WORKS TOO`. A single extra says WORKS TOO, several say TOO; extras that only 1-player play keeps (e.g. P2 bound K) move to the IN 1 PLAYER part. The RESET row says `DEFAULTS: P1 WASD SPACE J L-SHIFT L  -  P2 ARROWS , . / ;`. Built by `extraNames(b, p, a)` in keys.js.
- **Pause panel:** unchanged. It names only ENTER - RESUME and Q, which are not player keys.
- **OK in a match.** Two helpers in src/input.js: `takeOk()` takes the OK edge and calls `dropOk()`, which clears the held and latched state of the menu OK keys (Enter, Space, J) and pad A's pass latch. A key that confirmed therefore counts in play only once it is pressed again. `OK_GUARD = 0.4` s. Every site:
  1. **Half time skip** (main.js): OK only from `m.stateT >= OK_GUARD`, through `takeOk` (a press at or just after the whistle is ignored, and the press that skips does not charge a shot at the second-half kick-off). The engine's own 0.6 s minimum is unchanged.
  2. **Result panel** of a friendly (rematch), career (on to the report), SUMMER CUP (back to the cup): OK from `RESULT_DELAY + OK_GUARD` = 2.0 s (the panel shows from 1.6 s), through `takeOk`. LEFT/RIGHT (stats page) and ESC/Q unchanged.
  3. **Online host's result panel** (rematch): the same 2.0 s and `takeOk`.
  4. **Pause panels:** 1P/2P (ENTER - RESUME), career and cup (RESUME / SIM TO FULL TIME): no guard (they are opened by the player's own ESC; Enter resumes as before), but read with `takeOk`, so the Enter that resumes does not charge a shot when play goes on.
  5. **Online guest menu** (ENTER - BACK TO IT): like a pause panel: no guard, `takeOk`.
  6. **Goal replay skip** (any key, main.js): a press in the replay's first `OK_GUARD` s (real time, `replay.elapsed`) is let go and does not end it; later presses end it as before. `endReplay` now also calls `dropOk`. (The replay already starts 1.2 s after the goal, and presses made before it starts never counted.)
  7. **Training:** the drill / tutorial result (ENTER - AGAIN) takes OK from `0.9 + OK_GUARD` = 1.3 s via `takeOk`; the training pause menu (RESUME / SKIP STEP or RESTART / QUIT) uses `takeOk`, no guard. The OK cleared when the pause opens is unchanged.
  8. **Not in a match:** the title, menus and lobby screens read OK as before.
  - The guard and `takeOk` apply to the OK edge whatever made it (Enter, Space, J, pad A or START, a tap), which keeps them simple. Pad A passes and Space / J pass and shoot, so they benefit the same way.
- **Shoot-out:** nothing reads OK while a shoot-out is due or under way (no pause aside), so Enter only shoots (and dives as the human keeper, as SHOOT does). Its result panel is site 2.
- **README:** the controls table has 1 player / 2 players columns with the new defaults; the notes on Enter, the extras, the hints and the tutorial keys are updated.
- **Tests:** test:controls checks the new defaults and extras (Node), labels per mode, `extraNames`, the old defaults loading as custom keys, the hints (title, tutorial, gallery, 2 PLAYERS), frame_check on the changed 320x180 frames, a 1P match (Enter / numpad Enter / J / V shoot; both Shifts, K and B sprint at the sprint speed), the pause panel (the Enter that resumes does not shoot), a 2P match (Enter does not shoot, right Shift is P2's sprint, left Shift and K P1's), the OK guard at half time, the result panel and a replay (deterministic frames via `__pf.drive`), the shoot-out taken with Enter, the CONTROLS lines, and that rebinding SHOOT turns Enter off. The alloc check now uses R-SHIFT as the custom sprint. Updated for the guard: npm test (half time and result wait for 0.45 s / 2.05 s; the replay skip presses 0.5 s in), test:touch (the half-time tap waits 0.45 s), test:online (the host's rematch waits 2.05 s), test:training-ui (new prompts; the drill result is checked 90 ticks after the end).
