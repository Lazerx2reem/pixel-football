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
