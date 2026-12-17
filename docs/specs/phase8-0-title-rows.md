# Phase 8.0: the title rows as names, TEAMS in EXTRAS

Groundwork for 8.1-8.4, which all touch the title. No change to how matches play; `src/sim/` is not touched.

## What
1. **New `src/titlemenu.js`**, pure (no DOM; Node can import it). The one list of title rows, in order:
   `TITLE_ROWS = [{ id, label }]` and `ROW = { <ID>: index }` built from it, plus `TITLE_N`.
   Ids now: `one` 1 PLAYER, `two` 2 PLAYERS, `diff` DIFFICULTY, `career` CAREER, `cup` TOURNAMENT, `extras` EXTRAS.
   Later steps add `now` (PLAY NOW, first) and `moments` (second).
2. **`src/ui.js` drawTitle and `src/main.js` handleUi** use the ids, never a bare row number. Adding a row means one entry in `TITLE_ROWS` and one branch in handleUi.
3. **TEAMS leaves the title and becomes an EXTRAS row**, `{ id: 'teams' }`, after ONLINE (so TRAINING, CHALLENGES, ONLINE keep their places). ESC from TEAMS goes back to EXTRAS with TEAMS selected. 1 PLAYER / 2 PLAYERS still open the same screens and ESC there still goes to the title.
   EXTRAS now has 8 rows: fit them without overlap on 400x225 (tighter spacing, or scroll as SETTINGS does), tappable on touch.
4. **The title must have room for 8 rows** at 8 px. Remove the line 5-A-SIDE UNDER THE LIGHTS and lay the panel out from `TITLE_N`, checked at 6, 7 and 8 rows.
5. **The browser suites** find rows through `ROW` from `src/titlemenu.js` and EXTRAS rows through `EXTRAS_ROWS` ids, never literal numbers, `% 7` or "press DOWN n times" counts. A later row must not break a suite that is not about the title. Use one shared helper, `tools/menu_rows.mjs`.
6. README and the sw.js precache list updated (not `VERSION`).

## Checks
The suites whose files changed, one at a time. Screenshots of the title at 6 and 8 rows (a debug override is fine) and of EXTRAS. No sim run needed if `src/sim/` is untouched.

## Decisions taken
- **`ROW` keys are the ids in capitals:** `ROW.ONE`, `ROW.TWO`, `ROW.DIFF`, `ROW.CAREER`, `ROW.CUP`, `ROW.EXTRAS` (later `ROW.NOW`, `ROW.MOMENTS`). `ROW` is frozen. `app.menu` stays an index into `TITLE_ROWS`.
- **handleUi branches on the id** of the selected row (`TITLE_ROWS[app.menu].id`), so a new row is one `else if (id === 'now')` branch. Setting `app.menu` outside `0..TITLE_N-1` (a stale test) throws there: tests set rows through `ROW` only.
- **The title panel:** rows 8 px apart, then the rule and the two help lines; the panel is `8 n + 25` px high and centred in the band y 78..169 between FIVES (ends at 76) and the SOUND corner (171). Measured: 6 rows panel 87..159 (rows from 90), 7 rows 83..163, 8 rows 79..167. A ninth row does not fit without moving something else.
- **Arrows on a plain row** keep their old places (`cx - 42`, `cx + 36`) and move out for a label longer than TOURNAMENT, so `PLAY NOW: 5V5` does not collide with them. The `diff` row keeps its own drawing (`<` `>` round the label and level). 8.1's PLAY NOW row has LEFT/RIGHT like DIFFICULTY, so it will likely want its own branch in drawTitle the same way.
- **A debug override for screenshots and the layout check:** `setTitleRows(list | null)` in src/ui.js (`__pf.titleRows` with `?debug`) draws another list of rows; the cursor still walks `TITLE_ROWS`. `npm test` uses it to check the panel at 6, 7 and 8 rows.
- **EXTRAS keeps 18 px between rows:** eight rows fit (32..158, the rule at 178, the help at 188, the footer rule at 206), so no scrolling. More rows close up (`MENU_SPAN / n`, 150 px) instead. Each row's tap region is 17 px high, so rows stay tappable. TEAMS help line: `EDIT THE CLUBS: NAMES, LINE-UPS AND TACTICS`.
- **TEAMS -> EXTRAS:** teamsUi.update() returns `'extras'` when BACK leaves TEAMS' club list (`'title'` stays for 1 PLAYER / 2 PLAYERS). main.js then calls `extrasUi.open('teams')`: `open(id)` now takes an optional EXTRAS row id to select. The TEAMS picker's footer says `ESC - BACK`.
- **tools/menu_rows.mjs:** `ROW`, `TITLE_N`, `TITLE_ROWS` (imported from src/titlemenu.js under Node), `downs(from, to, n)`, `toTitleRow(page, press, row)`, `setTitleRow(page, row)`, `extrasRow(page, id)`, `toExtrasRow(page, press, id)`. EXTRAS ids are read in the page (`__pf.extras.ui.rows`) rather than imported, because src/extras/ui.js pulls in the drawing modules.
- **The suites** reach TEAMS through EXTRAS. New checks: the title's rows equal `TITLE_ROWS` with no TEAMS and no 5-A-SIDE line; the panel at 6, 7 and 8 rows (`npm test`); ESC from TEAMS goes back to EXTRAS on TEAMS (npm test, test:teams-ui, test:extras); the eight EXTRAS rows by taps, and BACK from TEAMS (test:touch).
- **tools/online_test.mjs:** only the menu walks changed (R.title, R.toOnline, the EXTRAS block and its row list), plus the import.
- **README:** EXTRAS lists TEAMS; TEAMS is under EXTRAS; TOURNAMENT sits between CAREER and EXTRAS; the stale "CHALLENGES is greyed out" line went; the two new files are listed.
