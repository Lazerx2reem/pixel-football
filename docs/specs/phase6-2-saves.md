# Phase 6.2: save export and import (build spec)

Read `ROADMAP.md` first: its "Working rules" and the "Phase 6" section apply. Step 1 (docs/specs/phase6-1-settings-controls.md) is done: EXTRAS has a SAVES row that today only says COMING SOON. This step makes it real. The spec fixes the decisions; the builder reads the code and fills in the detail. Append a short "Decisions taken" list at the end of this file.

## What it is for
- Moving everything to another browser or computer (the saves live in localStorage, per exact origin: `localhost:3000`, `127.0.0.1:8080` and the GitHub Pages site are three separate stores).
- A backup before clearing site data.

## 1. What a save file holds
- **The seven storage keys,** each as its raw stored string:
  - `floodlight-fives.settings.v1` (src/settings.js `decodeSettings`);
  - `floodlight-fives.keys.v1` (src/keys.js `decodeKeys`);
  - `floodlight-fives.records.v1` (src/records.js `decodeRecords`);
  - `floodlight-fives.teams.v1` (src/teams/teams.js `decodeEdits`);
  - `floodlight-fives.tournament.v1` (src/tournament/logic.js `decodeCup`);
  - `floodlight-fives.career.v1` (src/career/save.js `decode`, which upgrades a v1 save);
  - `floodlight-fives.career.unseen` (src/career/ui.js, the string `'1'` or absent).
- **The file:** `{ "game": "floodlight-fives", "format": 1, "saved": "<ISO time>", "data": { "<key>": "<raw string>", ... } }`, pretty-printed is not needed.
- **One registry** of these keys (key, short label for the screens, its decoder) in a new module, so a later key is one line. Keep the decoders where they are; import them.

## 2. EXPORT
- Builds the file from storage: a key that is absent, or whose stored value fails its own decoder, is left out (the game already treats it as the default).
- Downloads it as `floodlight-fives-save-YYYY-MM-DD.json` (the local date): a `Blob`, `URL.createObjectURL`, a temporary `<a download>` clicked, the URL revoked a little later.
- Says what was saved ("SAVED 5 ITEMS TO YOUR DOWNLOADS"). With nothing stored it still downloads a valid file (settings at defaults are simply absent) and says so. With storage blocked: "STORAGE BLOCKED - NOTHING TO SAVE".

## 3. IMPORT
- **Choosing the file:** a hidden `<input type="file" accept=".json,application/json">` (visually hidden, not `display:none`, so iOS Safari opens it). Browsers only open a file chooser from inside a user-gesture event, and the game reads input in the frame loop, so:
  - the picker must be opened **synchronously inside the DOM event**: the keydown of the key that is ENTER (src/input.js keydown handler, ~97-137) and the touch end of a tap (src/touch.js `_end` ~234-257; today a menu tap is only queued there and acted on in the next frame, `_tap` ~373);
  - add a small hook for this (for example `input.onActivate`, set by the SAVES screen only while IMPORT is the selected row or the tap lands on the IMPORT row; it calls `fileInput.click()` and marks the press handled so the frame does not act on it twice). Nothing else changes in those handlers.
  - A pad's A button cannot open a file chooser (it is not a user gesture): show "PRESS ENTER OR TAP IMPORT TO CHOOSE A FILE".
  - Also accept a `.json` file dropped onto the page while the SAVES screen is open (`dragover` / `drop` on the window, only on that screen): the same path as a chosen file. Desktop convenience; skip it if it turns out to be messy, and say so.
- **Reading:** refuse a file over 8 MB before reading it. `File.text()`, then `JSON.parse` in a try. Refused with a clear message, changing nothing:
  - not JSON, or not an object;
  - `game` is not `floodlight-fives` or `format` is not 1: "THAT IS NOT A FLOODLIGHT FIVES SAVE FILE";
  - `data` missing or not an object.
- **Checking each key:** unknown keys in `data` are ignored. Each known key's value must be a string and pass its own decoder (the unseen flag: exactly `'1'`). A key that fails is DAMAGED and skipped; the others still import. If nothing passes: "NOTHING IN THAT FILE CAN BE USED", nothing changes.
- **The confirm screen** (400x225, palette-exact, frame_check clean): a header naming the file (trimmed to fit), one line per item in the registry order with its label and what happens: `REPLACE`, `DAMAGED - SKIPPED`, or `NOT IN FILE - KEPT`. A short summary where it is cheap and useful (for example the career's club and season, the records' match count). Then `IMPORT AND RESTART` and `CANCEL`, with **CANCEL selected first**. BACK is CANCEL.
- **Writing:**
  - only the keys that passed; keys not in the file are kept as they are;
  - the unseen flag follows the career: when the career is written, the unseen flag is written from the file, or removed if the file has none; when the career is not written, the flag is left alone;
  - write the strings exactly as they came (the decoders only check them; the game decodes again on load, which also upgrades a v1 career);
  - if a `setItem` throws (quota, blocked), put back every key already written to its old value (remove it if it was absent), and say "COULD NOT SAVE (STORAGE BLOCKED)"; nothing else changes and the page does not restart;
  - on success, `location.reload()`: the modules hold the old state in memory, so a restart is the only safe way to load the new one. Nothing writes storage on the way out from EXTRAS (main.js `pagehide` only commits a match in progress), but check that no in-memory state is written back after the import.
- **Storage blocked** when SAVES opens: EXPORT and IMPORT both say "STORAGE BLOCKED".

## 4. The SAVES screen
- EXTRAS → SAVES opens it (remove `soon: true` from the row in src/extras/ui.js, change its help line). Rows: `EXPORT SAVE FILE`, `IMPORT SAVE FILE`, each with a help line under the list in the EXTRAS/SETTINGS pattern. BACK returns to EXTRAS.
- Under the rows, a short "ON THIS BROWSER" list of what is stored now (career yes/no with the club, a cup in progress, records' matches played, edited clubs, custom controls), so the player knows what an export will contain. Keep it to the lines that fit.
- Touch: the rows tap as usual (`hitRow`). The confirm screen's two choices tap too.
- Follow how the other EXTRAS screens are built (src/extras/ui.js `UPD`, src/extras/screens.js `DRAW`). Put the pure logic (build the file, parse and check a file, write it with rollback) in a module that runs in Node without a DOM, so it can be unit-tested; keep the DOM parts (Blob, `<a>`, `<input type=file>`, `location.reload`) in a thin layer.

## 5. Tests
- **New browser suite `tools/playtest_saves.mjs`** (npm `test:saves`, port **8161**; it also unit-tests the pure module in Node first):
  - unit: build from a fake storage (absent keys, a damaged key left out), parse (foreign `game`, wrong `format`, not JSON, a damaged key skipped while others pass, unknown keys ignored, the 8 MB limit), write with rollback (a storage whose `setItem` throws on the third key leaves storage exactly as before), the unseen-flag rule;
  - browser: seed a context with a career (use a fixture or play the career setup through `window.__pf`), records, a club edit, custom settings and custom keys; EXPORT and catch the download (`page.waitForEvent('download')`), check its name and that it parses;
  - a fresh context with nothing stored: SAVES → IMPORT, pressing ENTER opens the chooser (`page.waitForEvent('filechooser')`), choose the exported file, the confirm screen lists the items, CANCEL changes nothing, then IMPORT AND RESTART: after the reload the career CONTINUE is there with the same club and season, the records, the club edit, the settings and the keys are restored;
  - the same in a touch context (`hasTouch: true`): a tap on the IMPORT row opens the chooser;
  - refusals: a foreign JSON file, a text file, a file with one damaged key (the rest imports, the screen says DAMAGED - SKIPPED);
  - frame_check on SAVES, the confirm screen and every message; screenshots.
- **Update the playtests that check the SAVES placeholder** (grep tools/ for `COMING SOON` and `saves`).
- **All existing suites pass.** Fingerprint 54/54 identical; sim_matches equals the reference (except us/tick). No engine change in this step.
- **sw.js:** precache the new module(s); **do not change VERSION** (the merge does that). README: a short "Moving your saves" section.

## How to work (this lane)
- Work only in this worktree (`.worktrees/ui`, branch `phase6-ui`). Do not commit, do not push, do not touch the main checkout or the other worktrees (`.worktrees/career`, `.worktrees/engine`, `.worktrees/verify`).
- Two other agents run browser suites at the same time. Run **every** browser suite through the shared lock script, for example `<blk.sh> npm run -s test:saves` (the path is given in your task). Node suites need no lock.
- The machine is slow. Known flaky checks: "title: 60 fps" and the per-frame allocation checks; re-run once before investigating.
- Report: what you built, the decisions, every suite's result, and the screenshot paths.

## Decisions taken
- **Modules:** `src/saves.js` is the pure part (the registry `SAVE_ITEMS`, `buildSave`, `readSave`, `writeSave`, `onBrowser`, `fileName`, `savedWhen`); `src/extras/files.js` is the thin browser side (the download, the hidden file chooser, a dropped file, the reload); the screens are in src/extras/ui.js (`updSaves`, `updImport`) and screens.js (`drawSaves`, `drawImport`). The career flag's key is now exported from src/career/save.js (`UNSEEN_KEY`, imported by career/ui.js), so it is written in one place.
- **Registry order** (the screens and the file follow it): CAREER, the career report flag, SUMMER CUP, RECORDS, TEAMS, SETTINGS, CONTROLS. The flag has `follows: career`: it has no line of its own on either screen and is not counted in "SAVED n ITEMS". A damaged flag counts as no flag (removed when the career is written).
- **The press-time hook:** `input.onActivate`. In keydown it is offered every keyboard menu-OK key (ENTER, NumpadEnter, SPACE, J), not only ENTER, and it acts only with IMPORT selected and no UP/DOWN waiting in the same frame. In touchend it gets the tap's view x, y and acts when the tap lands on the IMPORT row (`savesRowAt`, the same rectangle `crow()` registers), whichever row is selected; the cursor moves to IMPORT. When it acts, the key sets no UI edge and the tap is not queued. The hook is set while SAVES or its confirm screen is open (only SAVES acts) and main.js clears it on every other screen, like the key capture.
- **Drop:** done (not messy). `dragover` / `drop` on the window are taken only while the hook is set and storage is usable; elsewhere the browser keeps its own behaviour. A file dropped on the confirm screen replaces the file shown there.
- **Messages:** EXPORT: "SAVED n ITEMS TO YOUR DOWNLOADS", "NOTHING STORED YET - SAVED AN EMPTY SAVE FILE", "STORAGE BLOCKED - NOTHING TO SAVE", "COULD NOT MAKE THE FILE IN THIS BROWSER". IMPORT: "PRESS ENTER OR TAP IMPORT TO CHOOSE A FILE" (a pad's A), "STORAGE BLOCKED - NOTHING CAN BE IMPORTED", "THAT FILE IS TOO BIG FOR A SAVE FILE (OVER 8 MB)", "COULD NOT READ THAT FILE", "THAT FILE IS NOT A SAVE FILE (IT IS NOT JSON)", "THAT IS NOT A FLOODLIGHT FIVES SAVE FILE" (also JSON that is not an object; `format` must be the number 1), "THAT SAVE FILE HAS NO DATA IN IT", "NOTHING IN THAT FILE CAN BE USED", "NOTHING CHANGED" (CANCEL), "COULD NOT SAVE (STORAGE BLOCKED)". A SAVES result stays up 6 s (the other EXTRAS messages 2.5 s).
- **SAVES screen:** the two rows at y 32 / 50, the help line at 78, then an ON THIS BROWSER box with one line per item: green what is stored ("FENWICK ATHLETIC - SEASON 1", "NEXT: QUARTER-FINALS", "12 MATCHES, 3 ACHIEVEMENTS", "2 CLUBS EDITED", "3 SETTINGS CHANGED", "1 KEY CHANGED"), slate when absent ("NO CAREER", "ALL AT THE DEFAULTS"...), salmon "DAMAGED - LEFT OUT OF A SAVE FILE". It is read when SAVES opens and after each action, never per frame. With storage blocked (no storage, or `getItem` throws) the rows are slate, the help line and the box say STORAGE BLOCKED, and a dropped file is not taken.
- **Confirm screen:** header "IMPORT" with the file's name (the font's characters only, others shown as `?`; at most 46 characters with the middle cut, so it fits beside the touch BACK button), "THIS SAVE FILE WAS MADE ON YYYY-MM-DD HH:MM" (local) when `saved` is a valid time, then ITEM / WHAT HAPPENS / AFTERWARDS: AFTERWARDS is the file's summary for REPLACE and this browser's for DAMAGED - SKIPPED and NOT IN FILE - KEPT. Then "n ITEMS WILL BE REPLACED, THEN THE GAME RESTARTS", IMPORT AND RESTART and CANCEL (CANCEL first, BACK = CANCEL). Its changing lines are built once when the file arrives.
- **Writing:** `writeSave` reads every old value first (a read failure writes nothing), writes in registry order, and on a throw puts back every key touched, newest first (removed when it was absent). A failed write returns to SAVES with COULD NOT SAVE (STORAGE BLOCKED). On success the screen shows RESTARTING THE GAME..., the hook is dropped and nothing else runs until the reload. Checked: nothing writes storage on the way out (main.js `pagehide` only commits a match; no module writes on load), and the test compares every stored string after the reload with the file.
- **Browser details:** the download URL is revoked after 10 s; `File.text()` with a `FileReader` fallback; the input's value is cleared before each pick so the same file can be chosen twice; a file over 8 MB is refused from `file.size`, before it is read. EXPORT runs from the frame (inside the key's transient activation), not from the hook.
- **Tests:** `npm run test:saves` (port 8161): 14 Node checks on src/saves.js, then the browser (seeded export, fresh import by ENTER, CANCEL / ESC, IMPORT AND RESTART, the career / cup / records / club edit / settings / keys after the reload, five refusals, too big by drop, a dropped file, a damaged key, a write failing on the 3rd key, blocked storage, the pad's A, the touch flow). test:extras: SAVES is no longer a placeholder (it opens; its text is PALE), CHALLENGES still is.
