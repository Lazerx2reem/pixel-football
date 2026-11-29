// EXTRAS drawing. Draw-only: each function takes the renderer, the UI context built by
// ui.js and the clock, and paints one whole SW x SH (400x225) menu screen with opaque panels
// through the src/ui.js primitives and the career screen helpers, palette-index tints only
// (palette-exact). Same layout and colours as the career and team screens: header strip
// y 1..16, content y TOP..202, footer rule at FOOT (206) with the prompt (or a message) at
// y 211. Menus may allocate (strings, small arrays); nothing here runs during a match.

import { rect, label, labelC, labelR, labelFit, hline, logGfx, hitKey } from '../ui.js';
import { UI } from '../input.js';
import { C } from '../palette.js';
import { frame, footer, row, crow, box, bar, SW, CX, MR } from '../career/screens.js';
import { SETTING_ROWS } from '../settings.js';
import { ACHIEVEMENTS, topScorers, goalsFor } from '../records.js';

const MODE_SHORT = { '1p': '1P', '2p': '2P', career: 'CAREER', coop: 'CO-OP' };

// One 5x5 pixel star (the career stars() shape).
function star(r, x, y, t) {
  logGfx(x, y + 1, 5, 5, 'star');
  const sy = y + 1;
  rect(r, x + 2, sy, 1, 1, t, 1);
  rect(r, x + 1, sy + 1, 3, 1, t, 1);
  rect(r, x, sy + 2, 5, 1, t, 1);
  rect(r, x + 1, sy + 3, 3, 1, t, 1);
  rect(r, x + 1, sy + 4, 1, 1, t, 1);
  rect(r, x + 3, sy + 4, 1, 1, t, 1);
}

// ---- menu -----------------------------------------------------------------------------------
function drawMenu(r, u) {
  frame(r, 'EXTRAS', '');
  const rows = u.rows;
  // five rows, 20 px apart (36..116), above the rule at 140
  const y0 = 36;
  for (let i = 0; i < rows.length; i++) crow(r, rows[i].label, CX, y0 + i * 20, u.sel === i, C.PALE, 180);
  const sel = rows[u.sel];
  hline(r, 80, 140, SW - 160, C.NAVY);
  if (sel) labelC(r, sel.help, CX, 150, C.PALE, 1);
  footer(r, u, 'ENTER - OPEN   UP/DOWN - CHOOSE', 'ESC - TITLE');
}

// ---- records --------------------------------------------------------------------------------
const COLS = [['P', 166], ['W', 196], ['D', 226], ['L', 256], ['GF', 292], ['GA', 328]];

function drawRecords(r, u) {
  const rec = u.records, M = rec.modes;
  const total = M['1p'].p + M['2p'].p + M.career.p + M.coop.p;
  frame(r, 'RECORDS', total + (total === 1 ? ' MATCH' : ' MATCHES'));
  // the mode table: header at 22, rule at 32, rows at 36 / 47 / 58 / 69, rule at 80
  label(r, 'MODE', 12, 22, C.STEEL, 1);
  for (const [n, x] of COLS) labelR(r, n, x, 22, C.STEEL);
  labelR(r, 'WIN %', MR, 22, C.STEEL);
  hline(r, 6, 32, SW - 12, C.NAVY);
  const modeRow = (name, s, y) => {
    label(r, name, 12, y, C.CHALK, 1);
    const v = [s.p, s.w, s.d, s.l, s.gf, s.ga];
    for (let k = 0; k < 6; k++) labelR(r, String(v[k]), COLS[k][1], y, k === 1 && v[k] > 0 ? C.G5 : C.WHITE);
    labelR(r, s.p > 0 ? Math.round(100 * s.w / s.p) + '%' : '-', MR, y, C.PALE);
  };
  modeRow('1 PLAYER', M['1p'], 36);
  modeRow('CO-OP', M.coop, 47);
  modeRow('CAREER', M.career, 58);
  const t = M['2p'];
  label(r, '2 PLAYERS', 12, 69, C.CHALK, 1);
  labelR(r, String(t.p), 166, 69, C.WHITE);
  // P1 / P2 wins, draws and goals, in place of W D L GF GA
  let x = 184;
  const part = (k, v) => {
    label(r, k, x, 69, C.STEEL, 1); x += (k.length + 1) * 6;
    const s = String(v);
    label(r, s, x, 69, C.WHITE, 1); x += (s.length + 2) * 6;
  };
  part('P1', t.p1); part('P2', t.p2); part('D', t.d); part('GOALS', t.g);
  hline(r, 6, 80, SW - 12, C.NAVY);

  // bests
  box(r, 8, 84, 188, 118, 'BESTS', C.YELLOW);
  const b = rec.biggest, m = rec.most;
  label(r, 'BIGGEST WIN', 16, 101, C.STEEL, 1);
  labelFit(r, b ? b.gf + '-' + b.ga + ' V ' + b.opp + ' (' + MODE_SHORT[b.mode] + ')' : '-', 16, 111, 174, b ? C.WHITE : C.STEEL, 0);
  label(r, 'MOST GOALS IN A MATCH', 16, 123, C.STEEL, 1);
  labelFit(r, m ? m.h + ' ' + m.hg + '-' + m.ag + ' ' + m.a + ' (' + MODE_SHORT[m.mode] + ')' : '-', 16, 133, 174, m ? C.WHITE : C.STEEL, 0);
  const pair = (k, v, y, tint) => { label(r, k, 16, y, C.STEEL, 1); labelR(r, v, 188, y, tint === undefined ? C.WHITE : tint); };
  const so = rec.shootouts || { p: 0, w: 0 };
  pair('WINNING RUN', rec.run.cur + ' (BEST ' + rec.run.best + ')', 146);
  pair('CLEAN SHEETS', String(rec.cleanSheets), 156);
  pair('GOALS SCORED', String(goalsFor(rec)), 166);
  pair('SHOOT-OUTS', 'WON ' + so.w + ' OF ' + so.p, 176);
  pair('ACHIEVEMENTS', rec.ach.length + '/' + ACHIEVEMENTS.length, 186, C.YELLOW);

  // top scorers
  box(r, 204, 84, 188, 118, 'TOP SCORERS', C.YELLOW);
  const top = topScorers(rec, 10);
  if (!top.length) labelC(r, 'NO GOALS YET', 298, 140, C.PALE, 1);
  for (let i = 0; i < top.length; i++) {
    const y = 99 + i * 10, s = top[i];
    labelR(r, String(i + 1), 226, y, i === 0 ? C.YELLOW : C.PALE);
    labelFit(r, s.name, 232, y, 126, i === 0 ? C.WHITE : C.CHALK, 0);
    labelR(r, String(s.g), 386, y, C.WHITE);
  }
  footer(r, u, 'ESC - BACK', 'VS CPU: 1 PLAYER, CO-OP AND CAREER');
}

// ---- achievements ---------------------------------------------------------------------------
function drawAchievements(r, u) {
  const rec = u.records, got = rec.ach, n = ACHIEVEMENTS.length, vis = u.achVisible;
  frame(r, 'ACHIEVEMENTS', got.length + '/' + n + ' UNLOCKED', C.YELLOW);
  const pitch = Math.floor(180 / vis), top = 22;
  for (let k = 0; k < vis; k++) {
    const i = u.achTop + k;
    if (i >= n) break;
    const a = ACHIEVEMENTS[i], on = got.indexOf(a.id) >= 0, sel = u.achSel === i, y = top + 4 + k * pitch;
    if (sel) { bar(r, 6, y + 5, 368, undefined, pitch); label(r, '>', 10, y, C.YELLOW, 1); }
    star(r, 22, y, on ? C.YELLOW : C.SLATE);
    label(r, a.name, 34, y, on ? C.WHITE : sel ? C.PALE : C.STEEL, 1);
    labelR(r, on ? 'UNLOCKED' : 'LOCKED', 368, y, on ? C.G5 : sel ? C.PALE : C.STEEL);
    label(r, a.desc, 34, y + 10, on ? C.CHALK : sel ? C.PALE : C.STEEL, 1);
  }
  // scroll bar
  const sx = 382, sh = 180;
  rect(r, sx, top, 3, sh, C.NIGHT, 1);
  rect(r, sx + 1, top, 1, sh, C.SLATE, 1);
  const th = Math.max(8, Math.round(sh * Math.min(1, vis / n)));
  const ty = top + (n > vis ? Math.round((sh - th) * u.achTop / (n - vis)) : 0);
  rect(r, sx, ty, 3, th, C.PALE, 1);
  footer(r, u, 'UP/DOWN - SCROLL', 'ESC - BACK');
}

// ---- settings -------------------------------------------------------------------------------
// Rows at 40 + i * 18: room for six (SETTINGS_MAX) above the rule at 152 and the help line.
const SETTINGS_MAX = 6;
function drawSettings(r, u) {
  const s = u.settings;
  frame(r, 'SETTINGS', 'SAVED AT ONCE');
  for (let i = 0; i < SETTING_ROWS.length && i < SETTINGS_MAX; i++) {
    const rw = SETTING_ROWS[i], y = 40 + i * 18, on = u.setSel === i;
    row(r, rw.label, 56, y, on, C.CHALK, 300);
    if (on) { hitKey(228, y - 4, 22, 15, UI.LEFT); hitKey(302, y - 4, 22, 15, UI.RIGHT); }
    let vi = rw.values.indexOf(s[rw.key]);
    if (vi < 0) vi = 0;
    const w = rw.words[vi];
    label(r, '<', 236, y, on ? C.YELLOW : C.STEEL, 1);
    labelC(r, w, 276, y, w === 'OFF' ? C.SALMON : C.G5, 1);
    label(r, '>', 310, y, on ? C.YELLOW : C.STEEL, 1);
  }
  const sel = SETTING_ROWS[u.setSel];
  hline(r, 80, 40 + SETTINGS_MAX * 18 + 4, SW - 160, C.NAVY);
  if (sel) labelC(r, sel.help, CX, 40 + SETTINGS_MAX * 18 + 14, C.PALE, 1);
  footer(r, u, 'LEFT/RIGHT - CHANGE   UP/DOWN - CHOOSE', 'ESC - BACK');
}

const DRAW = { menu: drawMenu, records: drawRecords, achievements: drawAchievements, settings: drawSettings };

export function drawExtras(r, u, t) {
  const fn = DRAW[u.screen];
  if (fn) fn(r, u, t);
  else { frame(r, 'EXTRAS', ''); footer(r, u, ''); }
}
