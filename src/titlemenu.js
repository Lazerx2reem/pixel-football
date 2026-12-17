// The title screen's rows: the one list of them, in order (pure: no DOM, Node imports it).
//
//   TITLE_ROWS   [{ id, label }], top to bottom
//   TITLE_N      how many
//   ROW          { <ID>: index }: the row of each id, the id in capitals (ROW.NOW, ROW.DIFF, ROW.EXTRAS)
//
// src/ui.js drawTitle draws the rows and lays the panel out from their number; src/main.js
// handleUi moves the cursor (app.menu, an index here) and acts on the selected row's id. The
// browser suites find rows through ROW (tools/menu_rows.mjs), never by a number. Adding a row:
// one entry here and one branch in handleUi.

export const TITLE_ROWS = [
  { id: 'now', label: 'PLAY NOW' },         // drawn with the format (PLAY NOW: 5V5); LEFT / RIGHT change it,
                                            // ENTER kicks off a quick match (src/quick.js); the row at boot
  { id: 'one', label: '1 PLAYER' },
  { id: 'two', label: '2 PLAYERS' },
  { id: 'diff', label: 'DIFFICULTY' },      // drawn with the level; LEFT / RIGHT change it
  { id: 'career', label: 'CAREER' },
  { id: 'cup', label: 'TOURNAMENT' },
  { id: 'extras', label: 'EXTRAS' },
];

export const TITLE_N = TITLE_ROWS.length;

export const ROW = {};
for (let i = 0; i < TITLE_N; i++) ROW[TITLE_ROWS[i].id.toUpperCase()] = i;
Object.freeze(ROW);
