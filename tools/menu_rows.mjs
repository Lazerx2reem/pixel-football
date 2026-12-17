// Shared by the browser suites: find the title's rows and EXTRAS' rows by id, never by a
// number, a `% 7` or a count of DOWN presses, so a row added later breaks no suite that is not
// about it.
//
//   ROW, TITLE_N, TITLE_ROWS   src/titlemenu.js: ROW.ONE, ROW.TWO, ROW.DIFF, ROW.CAREER, ROW.CUP,
//                              ROW.EXTRAS ... (a title row's index, app.menu)
//   downs(from, to, n)         DOWN presses from row `from` to row `to` on a list of n rows that
//                              wraps
//   toTitleRow(page, press, row)   moves the title's cursor to `row` (a ROW value) with DOWN
//                              presses; press(key, n) is the suite's own key helper
//   setTitleRow(page, row)     puts the title's cursor on `row` directly (__pf.app.menu)
//   extrasRow(page, id)        the index of EXTRAS_ROWS' row `id` (src/extras/ui.js), read in the
//                              page (-1: none)
//   toExtrasRow(page, press, id)   moves EXTRAS' cursor to row `id` with DOWN presses
//
// The page helpers need the ?debug hook (__pf). They return the row reached, so a suite can
// check it.

import { ROW, TITLE_N, TITLE_ROWS } from '../src/titlemenu.js';

export { ROW, TITLE_N, TITLE_ROWS };

export function downs(from, to, n) { return ((to - from) % n + n) % n; }

export async function toTitleRow(page, press, row) {
  const at = await page.evaluate(() => __pf.app.menu);
  await press('ArrowDown', downs(at, row, TITLE_N));
  return page.evaluate(() => __pf.app.menu);
}

export function setTitleRow(page, row) {
  return page.evaluate((r) => { __pf.app.menu = r; }, row);
}

export function extrasRow(page, id) {
  return page.evaluate((x) => __pf.extras.ui.rows.findIndex((r) => r.id === x), id);
}

export async function toExtrasRow(page, press, id) {
  const r = await page.evaluate((x) => {
    const u = __pf.extras.ui;
    return { want: u.rows.findIndex((w) => w.id === x), at: u.sel, n: u.rows.length };
  }, id);
  if (r.want < 0) throw new Error(`no EXTRAS row '${id}'`);
  await press('ArrowDown', downs(r.at, r.want, r.n));
  return page.evaluate(() => __pf.extras.ui.sel);
}
