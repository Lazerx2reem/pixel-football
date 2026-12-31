// EXTRAS drawing. Draw-only: each function takes the renderer, the UI context built by
// ui.js and the clock, and paints one whole SW x SH (400x225) menu screen with opaque panels
// through the src/ui.js primitives and the career screen helpers, palette-index tints only
// (palette-exact). Same layout and colours as the career and team screens: header strip
// y 1..16, content y TOP..202, footer rule at FOOT (206) with the prompt (or a message) at
// y 211. Menus may allocate (strings, small arrays); nothing here runs during a match.

import { rect, label, labelC, labelR, labelFit, hline, logGfx, hitKey, hitRow } from '../ui.js';
import { UI } from '../input.js';
import { C } from '../palette.js';
import { frame, footer, row, crow, box, bar, SW, CX, MR } from '../career/screens.js';
import { NA, ACTION_NAMES, DEFAULT_KEYS, keyName, extraNames } from '../keys.js';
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
// The rows from y 32, 18 px apart (eight: 32..158), then the rule 2 px under the last row's
// slot (178) and the help line 10 px under it (188), above the footer rule (206). More rows
// than fit at 18 px close up (MENU_SPAN / n) so the help line stays in place. A row that is
// not there yet (soon: true; none now) is dimmer.
const MENU_Y0 = 32, MENU_PITCH = 18, MENU_SPAN = 150;
function drawMenu(r, u) {
  frame(r, 'EXTRAS', '');
  const rows = u.rows, n = rows.length;
  const pitch = Math.min(MENU_PITCH, Math.floor(MENU_SPAN / n));
  for (let i = 0; i < n; i++) crow(r, rows[i].label, CX, MENU_Y0 + i * pitch, u.sel === i, rows[i].soon ? C.SLATE : C.PALE, 180);
  const sel = rows[u.sel];
  const ry = MENU_Y0 + n * pitch + 2;
  hline(r, 80, ry, SW - 160, C.NAVY);
  if (sel) labelC(r, sel.help, CX, ry + 10, sel.soon ? C.STEEL : C.PALE, 1);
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
// A window of u.setVisible rows from u.setTop (ui.js keeps the cursor in it), 18 px apart from
// y 34; a small arrow above / below says there are more rows that way. Then the rule and the
// selected row's help line. A volume row (level) shows ten pips and its number; a link row
// (CONTROLS) shows what it opens.
const SET_Y0 = 34, SET_PITCH = 18;

// A 7x4 arrow pointing up (dir -1) or down (dir 1), centred on x.
function arrow(r, x, y, dir, t) {
  logGfx(x - 3, y, 7, 4, 'arrow');
  for (let i = 0; i < 4; i++) {
    const w = dir < 0 ? 1 + 2 * i : 7 - 2 * i;
    rect(r, x - (w >> 1), y + i, w, 1, t, 1);
  }
}

// Ten pips (0..10 lit) from x: 3 x 5 each, 4 px apart.
function pips(r, v, x, y, on) {
  logGfx(x, y + 1, 39, 5, 'pips');
  for (let i = 0; i < 10; i++) rect(r, x + i * 4, y + 1, 3, 5, i < v ? (on ? C.G5 : C.G4) : C.SLATE, 1);
}

function drawSettings(r, u) {
  const s = u.settings, rows = u.setRows, vis = u.setVisible, top = u.setTop;
  frame(r, 'SETTINGS', 'SAVED AT ONCE');
  for (let k = 0; k < vis; k++) {
    const i = top + k;
    if (i >= rows.length) break;
    const rw = rows[i], y = SET_Y0 + k * SET_PITCH, on = u.setSel === i;
    row(r, rw.label, 56, y, on, C.CHALK, 300);
    if (rw.id) {
      // a link: ENTER opens it
      labelC(r, rw.word, 276, y, on ? C.WHITE : C.PALE, 1);
      label(r, '>', 310, y, on ? C.YELLOW : C.STEEL, 1);
      continue;
    }
    if (on) { hitKey(228, y - 4, 22, 15, UI.LEFT); hitKey(302, y - 4, 22, 15, UI.RIGHT); }
    let vi = rw.values.indexOf(s[rw.key]);
    if (vi < 0) vi = 0;
    const w = rw.words[vi];
    label(r, '<', 236, y, on ? C.YELLOW : C.STEEL, 1);
    if (rw.level) {
      pips(r, rw.values[vi], 247, y, on);
      labelR(r, w, 305, y, w === 'OFF' ? C.SALMON : C.G5);
    } else labelC(r, w, 276, y, w === 'OFF' ? C.SALMON : C.G5, 1);
    label(r, '>', 310, y, on ? C.YELLOW : C.STEEL, 1);
  }
  // more rows above / below the window
  if (top > 0) arrow(r, CX, SET_Y0 - 12, -1, C.YELLOW);
  if (top + vis < rows.length) arrow(r, CX, SET_Y0 + vis * SET_PITCH - 7, 1, C.YELLOW);
  const sel = rows[u.setSel];
  const ry = SET_Y0 + vis * SET_PITCH + 2;
  hline(r, 80, ry, SW - 160, C.NAVY);
  if (sel) labelC(r, sel.help, CX, ry + 10, C.PALE, 1);
  if (sel && sel.id) footer(r, u, 'ENTER - OPEN   UP/DOWN - CHOOSE', 'ESC - BACK');
  else footer(r, u, 'LEFT/RIGHT - CHANGE   UP/DOWN - CHOOSE', 'ESC - BACK');
}

// ---- controls (key bindings) ----------------------------------------------------------------
// Column heads at 24, the rule at 34, the eight actions 14 px apart from 40 (a P1 and a P2 key
// box each), the rule at 152, RESET TO DEFAULTS at 160 and BACK at 176, then a line about the
// selected row (or the PRESS A KEY prompt) at 192.
const CTL_Y0 = 40, CTL_PITCH = 14, CTL_X = [210, 300], CTL_W = 72;
const CTL_ROW_Y = [160, 176];

function keyBox(r, cx, y, text, sel, wait, t) {
  const x = cx - (CTL_W >> 1);
  if (sel) {
    rect(r, x, y - 3, CTL_W, 13, wait ? C.YELLOW : C.PALE, 1);
    rect(r, x + 1, y - 2, CTL_W - 2, 11, C.NIGHT, 1);
  }
  if (wait) { if (Math.floor(t * 3) & 1) labelC(r, '?', cx, y, C.YELLOW, 1); return; }
  labelC(r, text, cx, y, sel ? C.WHITE : C.CHALK, 1);
}

// 'K', 'K AND B', 'K, B AND R-SHIFT'
function andList(names) {
  const n = names.length;
  return n < 2 ? names.join('') : names.slice(0, n - 1).join(', ') + ' AND ' + names[n - 1];
}

function drawControls(r, u, t) {
  const b = u.keys;
  frame(r, 'CONTROLS', 'KEYBOARD - PADS AND TOUCH STAY THE SAME');
  label(r, 'ACTION', 56, 24, C.STEEL, 1);
  labelC(r, 'PLAYER 1', CTL_X[0], 24, C.STEEL, 1);
  labelC(r, 'PLAYER 2', CTL_X[1], 24, C.STEEL, 1);
  hline(r, 6, 34, SW - 12, C.NAVY);
  for (let a = 0; a < NA; a++) {
    const y = CTL_Y0 + a * CTL_PITCH, on = u.ctlRow === a;
    hitRow(44, y - 3, 300, 13, on, 0);
    if (on) { bar(r, 44, y, 300); label(r, '>', 47, y, C.YELLOW, 1); }
    label(r, ACTION_NAMES[a], 56, y, on ? C.WHITE : C.CHALK, 1);
    for (let p = 0; p < 2; p++) {
      const cs = on && u.ctlCol === p;
      if (on) hitRow(CTL_X[p] - (CTL_W >> 1), y - 3, CTL_W, 13, u.ctlCol === p, 1);
      keyBox(r, CTL_X[p], y, keyName(p === 0 ? b.p1[a] : b.p2[a]), cs, cs && u.waiting, t);
    }
  }
  hline(r, 80, 152, SW - 160, C.NAVY);
  crow(r, 'RESET TO DEFAULTS', CX, CTL_ROW_Y[0], u.ctlRow === NA, C.PALE, 180);
  crow(r, 'BACK', CX, CTL_ROW_Y[1], u.ctlRow === NA + 1, C.PALE, 180);
  // the line about the selected row
  let info = '', tint = C.PALE;
  if (u.waiting) {
    info = 'P' + (u.ctlCol + 1) + ' ' + ACTION_NAMES[u.ctlRow] + ': PRESS A KEY - ESC CANCELS';
    tint = C.YELLOW;
  } else if (u.ctlRow < NA) {
    // the default, and the extra keys that work too while the action keeps its default: in
    // every mode, and in 1-player play only (ENTER shoots, right Shift sprints, the arrows move)
    const p = u.ctlCol, a = u.ctlRow, ex = extraNames(b, p, a), all = ex.all, one = ex.one;
    info = 'P' + (p + 1) + ' ' + ACTION_NAMES[a] + ' - DEFAULT ' + keyName(DEFAULT_KEYS[p][a]);
    if (all.length && one.length) info += ' - ' + andList(all) + ' TOO, ' + andList(one) + ' IN 1 PLAYER';
    else if (all.length) info += ' - ' + andList(all) + (all.length > 1 ? ' TOO' : ' WORKS TOO');
    else if (one.length) info += ' - IN 1 PLAYER ' + andList(one) + (one.length > 1 ? ' TOO' : ' WORKS TOO');
  } else if (u.ctlRow === NA) info = 'DEFAULTS: P1 WASD SPACE J L-SHIFT L  -  P2 ARROWS , . / ;';
  else info = 'BACK TO SETTINGS - CHANGES ARE SAVED AT ONCE';
  labelFit(r, info, 10, 192, SW - 20, tint, 1);
  if (u.waiting) footer(r, u, 'ESC - CANCEL', '');
  else footer(r, u, 'ENTER - CHANGE   ARROWS - CHOOSE', 'ESC - BACK');
}

// ---- saves ----------------------------------------------------------------------------------
// EXPORT SAVE FILE and IMPORT SAVE FILE at 32 and 50 (centred rows 200 wide), the rule at 70 and
// the selected row's help at 78, then the ON THIS BROWSER box (92..200): one line per item, 14 px
// apart from 112 (more than six items: 11 px apart from 108; eight fit), its name and what is stored (green: there, slate: nothing, salmon: damaged).
const SAVES_Y0 = 32, SAVES_PITCH = 18, SAVES_W = 200;
const SAVES_N = 2;

// The SAVES row under a tap at view (x, y) (the rows' tap regions, as crow() registers them), or -1.
export function savesRowAt(x, y) {
  if (!(x >= CX - SAVES_W / 2 && x < CX + SAVES_W / 2)) return -1;
  for (let i = 0; i < SAVES_N; i++) {
    const ry = SAVES_Y0 + i * SAVES_PITCH;
    if (y >= ry - 5 && y < ry + 12) return i;
  }
  return -1;
}

function drawSaves(r, u) {
  const info = u.saveInfo, blocked = !info || info.blocked, rows = u.saveRows;
  frame(r, 'SAVES', 'MOVE YOUR GAME TO ANOTHER BROWSER');
  for (let i = 0; i < rows.length; i++) crow(r, rows[i].label, CX, SAVES_Y0 + i * SAVES_PITCH, u.saveSel === i, blocked ? C.SLATE : C.PALE, SAVES_W);
  const ry = SAVES_Y0 + rows.length * SAVES_PITCH + 2;
  hline(r, 80, ry, SW - 160, C.NAVY);
  if (blocked) labelC(r, 'STORAGE BLOCKED - THIS BROWSER KEEPS NO SAVES', CX, ry + 8, C.SALMON, 1);
  else if (u.reading) labelC(r, 'READING THE FILE...', CX, ry + 8, C.YELLOW, 1);
  else labelC(r, rows[u.saveSel].help, CX, ry + 8, C.PALE, 1);
  box(r, 30, 92, 340, 108, 'ON THIS BROWSER', C.YELLOW);
  if (blocked) {
    labelC(r, 'STORAGE BLOCKED', CX, 126, C.SALMON, 1);
    labelC(r, 'THE BROWSER WILL NOT LET THE GAME READ OR SAVE', CX, 142, C.PALE, 1);
    labelC(r, '(A PRIVATE WINDOW, OR A SITE DATA SETTING)', CX, 154, C.STEEL, 1);
  } else {
    const L = info.lines, many = L.length > 6;
    for (let i = 0; i < L.length; i++) {
      const y = (many ? 108 : 112) + i * (many ? 11 : 14), ln = L[i];
      label(r, ln.item.label, 42, y, C.STEEL, 1);
      labelFit(r, ln.sum, 140, y, 222, ln.state === 'saved' ? C.G5 : ln.state === 'damaged' ? C.SALMON : C.SLATE, 0);
    }
  }
  footer(r, u, 'ENTER - SELECT   UP/DOWN - CHOOSE', 'ESC - BACK');
}

// ---- import: the confirm screen ---------------------------------------------------------------
// The file's name in the header, when it was saved at 24, the rule at 34, column heads at 40,
// one line per item 12 px apart from 54 (more than six items: 10 px apart from 50, eight fit; its name, what happens to it, what it holds after the
// import), the count at 130, the rule at 144, IMPORT AND RESTART at 156 and CANCEL at 174.
const IMP_Y0 = 54, IMP_PITCH = 12, IMP_ROW_Y = [156, 174];
const IMP_DO = { replace: ['REPLACE', C.YELLOW], damaged: ['DAMAGED - SKIPPED', C.SALMON], absent: ['NOT IN FILE - KEPT', C.STEEL] };

function drawImport(r, u) {
  const p = u.plan;
  frame(r, 'IMPORT', u.planName, C.WHITE);
  if (!p) { footer(r, u, 'ESC - BACK'); return; }
  labelC(r, u.planWhen, CX, 22, C.PALE, 1);
  hline(r, 6, 34, SW - 12, C.NAVY);
  label(r, 'ITEM', 16, 40, C.STEEL, 1);
  label(r, 'WHAT HAPPENS', 104, 40, C.STEEL, 1);
  label(r, 'AFTERWARDS', 222, 40, C.STEEL, 1);
  const cur = u.saveInfo && !u.saveInfo.blocked ? u.saveInfo.lines : null;
  for (let i = 0; i < p.items.length; i++) {
    const many = p.items.length > 6;
    const it = p.items[i], y = many ? 50 + i * 10 : IMP_Y0 + i * IMP_PITCH, d = IMP_DO[it.state] || IMP_DO.absent;
    label(r, it.item.label, 16, y, C.CHALK, 1);
    label(r, d[0], 104, y, d[1], 1);
    // what it holds afterwards: the file's for a replaced item, else what this browser keeps
    const kept = cur && cur[i] && cur[i].item === it.item ? cur[i] : null;
    if (it.state === 'replace') labelFit(r, it.sum, 222, y, 168, C.WHITE, 0);
    else if (kept) labelFit(r, kept.sum, 222, y, 168, kept.state === 'damaged' ? C.SALMON : C.STEEL, 0);
  }
  labelC(r, u.planCount, CX, 130, C.YELLOW, 1);
  hline(r, 80, 144, SW - 160, C.NAVY);
  const rows = u.importRows;
  for (let i = 0; i < rows.length; i++) crow(r, rows[i], CX, IMP_ROW_Y[i], u.planSel === i, C.PALE, SAVES_W);
  if (u.restarting) footer(r, u, 'RESTARTING THE GAME...', '');
  else footer(r, u, 'ENTER - SELECT   UP/DOWN - CHOOSE', 'ESC - CANCEL');
}

const DRAW = { menu: drawMenu, records: drawRecords, achievements: drawAchievements, settings: drawSettings, controls: drawControls, saves: drawSaves, import: drawImport };

export function drawExtras(r, u, t) {
  const fn = DRAW[u.screen];
  if (fn) fn(r, u, t);
  else { frame(r, 'EXTRAS', ''); footer(r, u, ''); }
}
