# Phase 6.1: settings, controls and menu re-layout (build spec)

Read `ROADMAP.md` first: its "Working rules" and the "Phase 6" section apply. This step comes first because later Phase 6 steps add rows to EXTRAS and SETTINGS. The spec fixes the decisions; the builder reads the code and fills in the detail. Append a short "Decisions taken" list at the end of this file.

## 1. EXTRAS: 7 rows
- **New order:** TRAINING, CHALLENGES, ONLINE, RECORDS, ACHIEVEMENTS, SETTINGS, SAVES. The rows live in `EXTRAS_ROWS`, src/extras/ui.js; the drawing is in src/extras/screens.js:33-37, where a 6th row hits the rule at y 140 today. Re-lay it out so 7 rows plus the help line fit with no overlap at 400x225.
- **CHALLENGES and SAVES are placeholders** until steps 8 and 2. ENTER on them shows a short status message ("COMING SOON"), and the row text is a dimmer colour. Keep this simple: later steps replace it.
- **Touch:** the rows register tap regions as today (`hitRow`, src/ui.js).
- **Playtests:** update every playtest that walks the EXTRAS rows. Grep tools/ for it: playtest.mjs, playtest_extras.mjs, playtest_online.mjs, playtest_training.mjs, playtest_touch.mjs and any others.

## 2. SETTINGS scrolls
- **Today** `SETTINGS_MAX = 6` is hard-coded (src/extras/screens.js:129-150). `updSettings` (src/extras/ui.js:100-111) cycles through all rows, while the drawing stops at 6.
- **Make it a window that scrolls:**
  - about 6-7 visible rows, with up/down scroll arrows when there is more;
  - the cursor keeps the selected row visible;
  - the drawing and navigation agree;
  - touch: rows tap as today, and a swipe scrolls.
- **New rows**, in this order after the existing six:
  - `MUSIC` 0-10 (default 6), `EFFECTS` 0-10 (default 8), `CROWD` 0-10 (default 8);
  - `VIBRATION` ON/OFF (default ON);
  - `CONTROLS`, which opens the controls screen (section 4).
  - LEFT/RIGHT change a value; ENTER on CONTROLS opens it.
- **Storage:** `src/settings.js` adds the new fields to `SETTING_ROWS` and the decoder. Missing fields are filled with defaults BEFORE the strict check, so old saves load. An unknown value still falls back as today. The help line under the list describes the selected row (the current EXTRAS/SETTINGS help-line pattern, extras/ui.js:36).
- **Step 5 will add** a `FOULS` row. Leave the list easy to extend.

## 3. Volumes and vibration
- **src/audio.js:**
  - **Gains.** Separate the `music`, `sfx` and `crowd` gains, all feeding `master`. Music has no sources yet: step 7 adds them. Create the gain now and apply the MUSIC setting to it.
  - **Mapping.** Setting 0 is silent, and the volume rises roughly exponentially with the value. The default values must sound the same as today's mix: the crowd at `AUDIO.crowd` and the effects at today's level when CROWD and EFFECTS are 8.
  - **Muting.** M still mutes everything through `master` (`toggleMute`).
  - **Applying changes.** A new setting takes effect at once, in menus and in matches, without rebuilding the nodes per frame.
- **Vibration:**
  - `gamepad.vibrationActuator.playEffect('dual-rumble', {...})`;
  - short and weak for a kick, medium for a tackle or steal, long for a goal;
  - played only on the pad that drives the player involved (the kicker is `m.ball.lastTouch`; the pad-to-player rule is in src/input.js `tick()` 207-208);
  - triggered from `dispatch` (src/main.js ~794-819). Feature-detect it; where unsupported it does nothing, and it never throws.
  - Allocation-free per frame: reuse one options object.
  - VIBRATION OFF disables it.
  - Online guest: optional (if cheap, from `guestEvent`).

## 4. CONTROLS screen (keyboard rebinding)
- **The screen** (400x225, palette-exact) lists the actions UP, DOWN, LEFT, RIGHT, PASS, SHOOT, SPRINT, SKILL, with a P1 column and a P2 column. Below them: RESET TO DEFAULTS and BACK.
- **Rebinding:** ENTER on a cell waits for a key ("PRESS A KEY - ESC CANCELS"), then binds it.
- **Refusals,** each shown with a clear message:
  - the global or menu keys: ESC, ENTER, BACKSPACE, M, T, F, Q, P and the backquote;
  - a key already used by the other player or by another action of the same player. Swapping is fine if you prefer: say which you chose.
- **Defaults** are today's keys: P1 WASD / SPACE / J / K / L, P2 the arrows plus `,` `.` `/` `;`. The extra defaults some actions have today must keep working when bindings are at defaults:
  - P1: C pass, V shoot, B sprint, and the arrows in 1-player mode;
  - P2: right Shift sprint.
- **Storage:** `floodlight-fives.keys.v1`, a strict decoder that never throws, with defaults on anything invalid.
- **src/input.js:**
  - today only the ~30 keys in the `K`/`CODE` tables (8-22) reach the game. Add a raw-code capture mode for the binding screen.
  - `tick()` (195-221) reads a binding table built once, not per frame, instead of the hard-wired keys.
  - The menu keys (`_uiKey` 124-142) stay fixed.
  - Text mode (name entry) is unaffected.
  - The pads stay fixed.
- **One helper, `keyLabel(player, action)`,** gives the display name (e.g. `J`, `SPACE`, `,`). Every hint uses it:
  - the title help lines (src/ui.js ~725-726);
  - the pause panel (src/ui.js ~746-747);
  - the training prompts (src/training/logic.js ~55-79). They are prebuilt strings because the HUD may not allocate; rebuild them when a session starts or bindings change, never per frame;
  - the teams screens (src/teams/screens.js ~42, 177, 180, 183);
  - the cup screens (src/tournament/screens.js ~349-352);
  - the online guest menu (src/online/screens.js ~147);
  - any other place that names a player key (grep for `WASD`, `SPACE`, ` J `, `ARROWS`).
  - Pad hints and touch hints are unchanged.
- The README's controls section explains rebinding, and the defaults stay documented.

## 5. Tests
- **test:extras:** the 7 EXTRAS rows; SETTINGS scrolling (every row reachable and visible when selected); volume values stored and applied (inspect the gain values through a test hook); the VIBRATION setting stored; frame_check on every new screen.
- **New browser suite `tools/playtest_controls.mjs`** (npm `test:controls`, port **8159**):
  - rebind P1 SHOOT to a new key, play a match, and check that key shoots while the old one doesn't;
  - rebind a P2 key in 2P;
  - the refusals;
  - the hints show the new key (the title help, a training prompt);
  - RESET;
  - corrupt storage gives the defaults;
  - no per-frame allocation in a match with custom bindings (the usual method and threshold);
  - screenshots.
- **All existing suites pass** (update the row walking). Fingerprint 54/54 identical; sim_matches equals the reference (except us/tick).
- **sw.js:** bump VERSION from v14 to v15, and precache any new file. README: settings and controls.

## Decisions taken
- **EXTRAS layout:** 7 rows at y 32 + 18n, the rule at y 160 and the help line at y 170. CHALLENGES and SAVES are drawn in SLATE (STEEL help line); ENTER on them shows "COMING SOON" in orange and nothing else happens. They tap like the other rows.
- **SETTINGS window:** 7 visible rows, 18 px apart, with small up/down arrows above and below the window when rows are hidden. The cursor drags the window (`setTop`), so the selected row is always on screen. Touch: rows tap as before, and the menu swipes (UP/DOWN) move the cursor and the window with it. The new screen list is `SETTINGS_SCREEN = SETTING_ROWS.concat(SETTING_LINKS)`: stored settings live in `SETTING_ROWS`, and links (only CONTROLS for now) live in `SETTING_LINKS`. Step 5's `FOULS` goes at the end of `SETTING_ROWS`, which keeps it above CONTROLS.
- **Level rows (MUSIC, EFFECTS, CROWD):** 0 shows as OFF. LEFT/RIGHT stop at 0 and 10; ENTER steps up and wraps from 10 to OFF. Each row draws ten pips plus the number. Nothing is saved when a value doesn't change.
- **Volume mapping:** 3 dB per step, with 8 as unity, so 10 is about 2x, 6 is 0.5x and 1 is about 0.09x; 0 is silent. EFFECTS and CROWD at 8 sound exactly like today's mix. A crowd bus now sits between the crowd loop and `master`, and the crowd loop keeps its own `AUDIO.crowd` gain. The music bus has a 0.5 base gain, so MUSIC 6 comes out at 0.25; it has no sources until step 7. `setVolumes` ramps with `setTargetAtTime` (20 ms) and never rebuilds nodes. M still mutes through `master`.
- **Rumble:** a kick is 70 ms (weak 0.35, strong 0); a tackle or steal is 140 ms (0.55/0.45); a goal is 450 ms (0.85/0.9). A kick or steal rumbles the pad of the human driving the ball's last toucher, and a goal rumbles every human pad on the scoring side. The selected player is read just before `stepMatch`, so a kick that also switches the selection still finds its pad. Starting a slide doesn't rumble; a steal does. One options object is reused, and the code feature-detects and swallows errors, including a rejected promise. An online guest gets its own goals and its own kicks and steals, from `guestEvent`. Pause and the guest menu are unchanged because they name only the fixed menu keys (ENTER, Q).
- **Duplicate keys swap:** binding a key that another action of either player uses swaps the two keys, and the message says so ("SWAPPED: P2 UP IS NOW W"). Reserved keys are refused with the reason ("M TURNS THE SOUND ON/OFF - PICK ANOTHER KEY"), and the screen keeps waiting. Keys outside the bindable list (Tab, Caps Lock, the F keys, and so on) are refused with "THAT KEY CANNOT BE USED". ESC, pad B and the touch BACK button cancel the wait. While the screen waits, it captures raw `e.code` and no global key fires.
- **Bindable keys:** A-Z, 0-9, the arrows, Space, `, . / ; ' [ ] \ - =`, both Shifts, Insert/Delete/Home/End/Page Up/Page Down, and the numpad digits and operators. The 30 old key indices keep their numbers, and the extra codes are appended after them. The match reads an `Int16Array` table with 2 keys per action, one table each for 1P and 2P. It is built in `setBindings` and never per frame.
- **Extra default keys:** an extra key (P1 C/V/B and the arrows in 1P, P2 right Shift) works only while its action is still on its default key and no player in that mode has bound the extra key. Holding a key and its extra together now counts once: in 1P, D plus Right used to give a movement of 2 before normalisation, and now gives 1.
- **Labels:** `keyLabel(p, a)` and `keysLine(p)` come from the bindings in use. The move word is WASD or ARROWS at the defaults, then the four names joined with `/` up to 18 characters, and `MOVE KEYS` past that. The title help line is cached per bindings version, stays within 37 characters and gets shorter step by step (it drops "/SWITCH", "/TACKLE", then "/ARROWS"). Hint lines that can grow use `labelFit`. At the defaults every hint is byte-identical to before. Career lines (the PRO wizard, the prematch "YOU" row) use `keyLabel` too.
- **Training prompts:** the keyboard text is rebuilt by `buildPrompts()` at module load and at the start of every session, never per frame.
- **CONTROLS:** P1 and P2 columns, rows UP..SKILL, then RESET TO DEFAULTS and BACK. An info line names the default key and any extra key that works too. Changes are saved at once. RESET says so when the keys are already the defaults. Capture mode is switched off whenever the screen isn't CONTROLS.
- **Storage:** `floodlight-fives.keys.v1` holds `{ v: 1, p1: [8 codes], p2: [8 codes] }`. The decoder fills a missing player with defaults before the strict check, which needs 16 distinct bindable, non-reserved codes in at most 2000 characters. Anything else gives the defaults. With blocked storage a change still applies for the session, and the screen says "COULD NOT SAVE (STORAGE BLOCKED)".
- **sw.js** v15 precaches `src/keys.js`.
