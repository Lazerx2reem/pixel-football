// MOMENTS drawing. Draw-only, palette-index tints only (palette-exact), the 6x8 font.
//   drawMomentsList(r, u)    the list: the day's Moment (its date, what it is, today's stars), then
//                            three chapters of scenes, each scene with its best stars (or LOCKED),
//                            the total out of 33, and under it the selected scene's first story
//                            line, what opens it, or the day streak (400x225; may allocate: never
//                            in a scene)
//   drawMomentsBrief(r, u)   the selected scene: its two story lines, the match-up, the three star
//                            targets, how to do it (the key hint), ENTER - PLAY (400x225); the
//                            day's: today's best and the day streak
//   drawMomentHud(r, m, scene, s, u)   over a scene (the 320x180 match view; blinks on
//                            scene.clock): the scene plate (top centre: its name, the score, the
//                            seconds left), the targets plate (top left), the human's marker (the
//                            penalty: the aim mark too), READY? / GO!, the big word at the end,
//                            the pause panel; the result panel alone once it is up. Allocation-free: every string is
//                            prebuilt (logic.js scenes, END_WORD, the constants here), numbers digit
//                            by digit, only whole numbers passed on.
//   RES_ROWS, RES_Y, RES_PITCH, RES_HIT_X, RES_HIT_W   the result panel's rows (ui.js activate)
// s: the session (logic.js createMoment); u: the UI context (ui.js).

import { rect, label, labelC, labelR, labelFit, num, hline, panel, menuRow, logGfx, logCover, hitKey, hitRow, HIT_ESC, LEVEL_LABEL, LEVEL_TINT, aimMark, padWords, padUi } from '../ui.js';
import { C } from '../palette.js';
import { frame, footer, row, SW, CX } from '../career/screens.js';
import { stars3 } from '../challenge/screens.js';
import { marker } from '../training/screens.js';
import { VIEW_W } from '../config.js';
import { TEAM_CLUBS } from '../teams/data.js';
import { ST } from '../sim/defs.js';
import { MOMENTS, CHAPTERS, STAR_MAX, END, END_WORD, hintFor } from './logic.js';

// One star, the 5x5 shape at `s` px a cell, its top-left at (x, y).
function star(r, x, y, t, s) {
  rect(r, x + 2 * s, y, s, s, t, 1);
  rect(r, x + s, y + s, 3 * s, s, t, 1);
  rect(r, x, y + 2 * s, 5 * s, s, t, 1);
  rect(r, x + s, y + 3 * s, 3 * s, s, t, 1);
  rect(r, x + s, y + 4 * s, s, s, t, 1);
  rect(r, x + 3 * s, y + 4 * s, s, s, t, 1);
}

// ---- the list (400x225) -----------------------------------------------------------------------
// The day's Moment at 22 (a star, its name 'DAILY - 31 DEC', what it is, NEW until a star is won
// today, today's stars). Each chapter: its name (YELLOW) with its stars out of its scenes' total on
// the right, then its scenes 11 px apart under it (the number, the name, LOCKED or the best stars).
// The next chapter's name is 13 px under the last scene. From the scenes' own chapters (3 + 4 + 4):
// the names at 34, 80 and 137, the scenes at 45-67, 91-124 and 148-181; a rule at 191 and the
// selected row's line at 195.
const L_NUM = 30, L_X = 50, L_STARS = 316, L_W = 312, DAY_Y = 22, CH_Y0 = 34, ROW_PITCH = 11, CH_GAP = 13;
const LINE_RULE = 191, LINE_Y = 195;
const CH_Y = [], ROW_Y = [];
for (let c = 0, y = CH_Y0; c < CHAPTERS.length; c++, y += CH_GAP) {
  CH_Y.push(y);
  for (const sc of MOMENTS) if (sc.chapter === c) ROW_Y.push(y += ROW_PITCH);
}
export function listRowY(i) { return i < 0 ? DAY_Y : ROW_Y[i]; }      // (i < 0: the day's Moment)

// The line under the list for the day's Moment: what it is, and the streak once there is one.
function dayLine(u) {
  // (62 characters fit; the streak first, so a very long one loses only the last words)
  if (u.dayStreak > 0) return 'DAY STREAK: ' + u.dayStreak + ' - YOUR LONGEST: ' + u.day.best + '. A NEW MOMENT EVERY DAY.';
  return 'ONE NEW MOMENT A DAY, THE SAME FOR EVERYONE. START A STREAK.';
}

export function drawMomentsList(r, u) {
  frame(r, 'MOMENTS', 'STARS ' + u.total + '/' + (MOMENTS.length * STAR_MAX), C.YELLOW);
  const d = u.daily, daySel = u.sel < 0;
  if (d !== null) {
    logGfx(L_NUM - 1, DAY_Y + 1, 5, 5, 'stars');
    star(r, L_NUM - 1, DAY_Y + 1, C.YELLOW, 1);
    row(r, d.name, L_X, DAY_Y, daySel, C.YELLOW, L_W, 11);
    label(r, d.title, L_X + (d.name.length + 2) * 6, DAY_Y, daySel ? C.PALE : C.STEEL, 1);
    if (u.dayStars === 0) label(r, 'NEW', L_STARS - 26, DAY_Y, C.LIME, 1);
    stars3(r, u.dayStars, L_STARS, DAY_Y);
  }
  for (let c = 0; c < CHAPTERS.length; c++) {
    const y = CH_Y[c];
    label(r, CHAPTERS[c], 24, y, C.YELLOW, 1);
    let n = 0, of = 0;
    for (let i = 0; i < MOMENTS.length; i++) if (MOMENTS[i].chapter === c) { n += u.best[i]; of += STAR_MAX; }
    labelR(r, n + '/' + of, SW - 30, y, C.STEEL);
  }
  for (let i = 0; i < MOMENTS.length; i++) {
    const sc = MOMENTS[i], y = listRowY(i), sel = u.sel === i, open = u.open[i];
    label(r, String(i + 1), L_NUM - (i + 1 >= 10 ? 6 : 0), y, sel ? C.WHITE : C.STEEL, 1);
    row(r, sc.name, L_X, y, sel, open ? C.CHALK : C.SLATE, L_W, 11);
    if (!open) label(r, 'LOCKED', L_STARS - 4, y, C.SLATE, 1);
    else stars3(r, u.best[i], L_STARS, y);
  }
  hline(r, 20, LINE_RULE, SW - 40, C.NAVY);
  if (daySel) labelFit(r, d !== null ? dayLine(u) : '', 12, LINE_Y, SW - 24, C.PALE, 1);
  else if (u.open[u.sel]) labelFit(r, MOMENTS[u.sel].brief[0], 12, LINE_Y, SW - 24, C.PALE, 1);
  else labelFit(r, 'LOCKED: WIN A STAR IN ' + MOMENTS[u.sel - 1].name + ' TO OPEN IT', 12, LINE_Y, SW - 24, C.SALMON, 1);
  footer(r, u, 'ENTER - SEE IT   UP/DOWN - CHOOSE', 'ESC - BACK');
}

// ---- the brief (400x225) ----------------------------------------------------------------------
// The two story lines at 26 / 37, a rule at 50, the match-up rows 11 px apart from 56 (a label
// column at 40, the value at 120), a rule at 102, the three star targets 13 px apart from 109, a
// rule at 149, the key hint at 155 (YELLOW), YOUR BEST at 172, a note at 188. The day's Moment:
// its date in the title bar and what it is on the right, today's best, and DAY STREAK beside it.
const B_LX = 40, B_VX = 120;

function info(r, name, y) { label(r, name, B_LX, y, C.STEEL, 1); }

export function drawMomentsBrief(r, u) {
  const day = u.sel < 0, sc = day ? u.daily : MOMENTS[u.sel];
  if (sc === null) return;
  const best = day ? u.dayStars : u.best[u.sel];
  frame(r, sc.name, day ? 'TODAY - ' + sc.title : CHAPTERS[sc.chapter] + ' - ' + (u.sel + 1) + ' OF ' + MOMENTS.length, C.PALE);
  labelC(r, sc.brief[0], CX, 26, C.WHITE, 1);
  labelC(r, sc.brief[1], CX, 37, C.WHITE, 1);
  hline(r, 20, 50, SW - 40, C.NAVY);
  let y = 56;
  info(r, 'MATCH', y);
  const h = TEAM_CLUBS[sc.home], a = TEAM_CLUBS[sc.away];
  let x = B_VX;
  label(r, h.code, x, y, h.kit.chip, 1); x += (h.code.length + 1) * 6;
  label(r, '(KIPPS) V', x, y, C.PALE, 1); x += 10 * 6;
  label(r, a.code, x, y, a.kit.chip, 1);
  y += 11;
  info(r, 'SCORE', y);
  label(r, sc.scoreText || '0-0', B_VX, y, C.WHITE, 1);
  label(r, 'LEVEL', 220, y, C.STEEL, 1);
  label(r, LEVEL_LABEL[sc.level], 262, y, LEVEL_TINT[sc.level], 1);
  y += 11;
  info(r, 'TIME', y);
  label(r, sc.pen ? sc.secs + ' S TO TAKE IT' : sc.secs + ' SECONDS', B_VX, y, C.WHITE, 1);   // (the long words ran into PITCH at 220)
  label(r, 'PITCH', 220, y, C.STEEL, 1);
  label(r, sc.time, 262, y, C.WHITE, 1);
  hline(r, 20, 102, SW - 40, C.NAVY);
  for (let k = 0; k < STAR_MAX; k++) {
    const ty = 109 + k * 13, done = best > k;
    stars3(r, k + 1, B_LX, ty);
    label(r, sc.goals[k][0], B_LX + 28, ty, done ? C.G5 : C.WHITE, 1);
    if (done) labelR(r, 'DONE', SW - 40, ty, C.G5);
  }
  hline(r, 20, 149, SW - 40, C.NAVY);
  labelC(r, hintFor(sc, u.touch > 0 ? 2 : u.pad ? 1 : 0), CX, 155, C.YELLOW, 1);
  label(r, day ? 'TODAY' : 'YOUR BEST', B_LX, 172, C.STEEL, 1);
  if (best > 0) stars3(r, best, B_VX, 172);
  else label(r, day ? 'NO STAR YET' : 'NOT PLAYED YET', B_VX, 172, C.SLATE, 1);
  if (day) {
    label(r, 'DAY STREAK', 220, 172, C.STEEL, 1);
    label(r, String(u.dayStreak), 286, 172, u.dayStreak > 0 ? C.YELLOW : C.SLATE, 1);
  }
  labelC(r, day ? 'A NEW ONE EVERY DAY AT MIDNIGHT UTC, THE SAME FOR EVERYONE' : padUi() ? 'R3 (RIGHT STICK) RETRIES. MOMENTS DO NOT COUNT AS MATCHES' : 'R RETRIES AT ANY TIME. MOMENTS DO NOT COUNT AS MATCHES', CX, 188, C.STEEL, 1);
  footer(r, u, 'ENTER - PLAY', 'ESC - BACK');
}

// ---- in a scene (320x180) ---------------------------------------------------------------------
const MX = VIEW_W / 2;
const PLATE_X = 103, PLATE_W = 114;          // where the match's scoreboard sits

// "12.3" right-aligned ending at x (t: tenths); returns the left edge.
function tenthsAt(r, t, x, y, tint) {
  const l = num(r, t % 10, x, y, tint, 1, 1);
  label(r, '.', l - 6, y, tint, 1);
  return num(r, Math.floor(t / 10), l - 6, y, tint, 1, 1);
}

// The scene plate: its name, then the score (when the story has one) and the seconds left.
// (q8: the clock in eighths of a second, a whole number: the blinks)
function scenePlate(r, sc, s, q8) {
  panel(r, PLATE_X, 1, PLATE_W, 24);
  labelC(r, sc.name, MX, 4, C.YELLOW, 1);
  if (sc.scoreText) label(r, sc.scoreText, PLATE_X + 6, 14, C.PALE, 1);
  const t = Math.ceil(s.left * 10 - 1e-6) | 0;
  const low = !s.over && s.freeze <= 0 && t <= 30 && ((q8 >> 1) & 1) === 0;
  tenthsAt(r, t, PLATE_X + PLATE_W - 18, 14, low ? C.RED : s.freeze > 0 ? C.STEEL : C.CHALK);
  label(r, 'S', PLATE_X + PLATE_W - 12, 14, C.STEEL, 1);
}

// The targets: a star and the HUD's short words for each (at the end: met LIME, missed SALMON).
const T_X = 2, T_W = 76;
function targetsPlate(r, sc, s) {
  panel(r, T_X, 1, T_W, 34);
  logGfx(T_X + 5, 5, 5, 25, 'stars');
  for (let k = 0; k < STAR_MAX; k++) {
    const y = 4 + k * 10, met = s.over && s.met[k] === 1 && s.stars > k;
    star(r, T_X + 5, y + 1, met ? C.YELLOW : C.SLATE, 1);
    label(r, sc.lines[k], T_X + 14, y, !s.over ? C.PALE : met ? C.LIME : C.SALMON, 1);
  }
}

const PAUSE_ROWS = ['RESUME', 'RETRY', 'QUIT TO MOMENTS'];
export const PAUSE_N = PAUSE_ROWS.length;
function pausePanel(r, u) {
  logCover(84, 46, 152, 76);
  panel(r, 84, 46, 152, 76);
  labelC(r, 'PAUSED', MX, 53, C.WHITE, 2);
  for (let i = 0; i < PAUSE_N; i++) menuRow(r, PAUSE_ROWS[i], MX, 76 + i * 11, u.pauseIdx === i);
  labelC(r, 'ESC - RESUME', MX, 110, C.SLATE, 1);
  hitKey(MX - 39, 107, 78, 14, HIT_ESC);
}

// The big word once it is over (before the result panel): GOAL! blinks, a fail in SALMON.
function endWord(r, s, q8) {
  const w = END_WORD[s.why], good = s.why === END.GOAL || s.why === END.SAFE || s.why === END.WON;
  const blink = q8 & 1;
  labelC(r, w, MX, 56, good ? (blink ? C.YELLOW : C.WHITE) : C.SALMON, 3);
}

// SHARE's messages, by ui.js SHARE_* (0 none), and their tints
const SHARE_MSG = ['', 'COPIED - PASTE IT TO A FRIEND', 'SHARED', 'COULD NOT SHARE', 'PRESS ENTER OR TAP TO SHARE'];
const SHARE_TINT = [C.WHITE, C.G5, C.G5, C.SALMON, C.YELLOW];
const STARS_WORD = ['NO STARS', '1 STAR', '2 STARS', '3 STARS!'];
const STARS_TINT = [C.SALMON, C.WHITE, C.WHITE, C.YELLOW];
const BEST_WORD = ['HAVE ANOTHER GO', 'YOUR BEST: 1 STAR', 'YOUR BEST: 2 STARS', 'YOUR BEST: 3 STARS'];
// The rows: NEXT, RETRY, SHARE, LIST (ui.js RES_*), 10 px apart from RES_Y; a row that cannot be
// used (no next scene open, nothing to share) is SLATE and the cursor skips it.
export const RES_ROWS = ['NEXT', 'RETRY', 'SHARE', 'LIST'];
const RES_SEL = ['ENTER - NEXT', 'ENTER - RETRY', 'ENTER - SHARE', 'ENTER - LIST'];
export const RES_Y = 132, RES_PITCH = 10, RES_HIT_X = MX - 50, RES_HIT_W = 100;
const P_X = 44, P_W = 232, P_Y = 20, P_H = 156;

function resultPanel(r, m, sc, s, u, q8) {
  const blink2 = (q8 >> 2) & 1, blink4 = (q8 >> 1) & 1;
  logCover(P_X, P_Y, P_W, P_H);
  panel(r, P_X, P_Y, P_W, P_H);
  labelC(r, sc.name, MX, P_Y + 6, C.YELLOW, 1);
  labelC(r, END_WORD[s.why], MX, P_Y + 17, C.PALE, 1);
  hline(r, P_X + 8, P_Y + 28, P_W - 16, C.NAVY);
  // the stars won, big (15 x 15, 22 px apart)
  const n = s.stars;
  logGfx(MX - 29, P_Y + 33, 59, 15, 'stars');
  for (let i = 0; i < STAR_MAX; i++) star(r, MX - 29 + i * 22, P_Y + 33, i < n ? C.YELLOW : C.SLATE, 3);
  labelC(r, STARS_WORD[n], MX, P_Y + 52, STARS_TINT[n], 1);
  if (u.isDaily && u.streakUp) {
    // the day's Moment, the streak just longer: DAY STREAK n (the number digit by digit)
    const v = u.dayStreak;
    let w = 6;
    for (let t = v; t >= 10; t = Math.floor(t / 10)) w += 6;
    const x = MX - ((66 + w) >> 1);
    label(r, 'DAY STREAK', x, P_Y + 62, blink4 ? C.YELLOW : C.WHITE, 1);
    num(r, v, x + 66 + w, P_Y + 62, blink4 ? C.YELLOW : C.WHITE, 1, 1);
  } else if (u.newBest) labelC(r, 'NEW BEST!', MX, P_Y + 62, blink4 ? C.YELLOW : C.WHITE, 1);
  else labelC(r, BEST_WORD[u.resBest], MX, P_Y + 62, C.STEEL, 1);
  hline(r, P_X + 8, P_Y + 73, P_W - 16, C.NAVY);
  // each target, met or not
  for (let k = 0; k < STAR_MAX; k++) {
    const y = P_Y + 77 + k * 10, met = s.met[k] === 1 && n > k;
    star(r, P_X + 10, y + 1, met ? C.YELLOW : C.SLATE, 1);
    label(r, sc.goals[k][0], P_X + 20, y, met ? C.G5 : C.STEEL, 1);
  }
  hline(r, P_X + 8, RES_Y - 4, P_W - 16, C.NAVY);
  for (let i = 0; i < RES_ROWS.length; i++) {
    const y = RES_Y + i * RES_PITCH, on = u.resOk[i] === 1, sel = u.resSel === i;
    if (i === 2 && u.shareMsg > 0) { labelC(r, SHARE_MSG[u.shareMsg], MX, y, SHARE_TINT[u.shareMsg], 1); continue; }
    if (!on) { labelC(r, RES_ROWS[i], MX, y, C.SLATE, 1); continue; }
    hitRow(RES_HIT_X, y - 1, RES_HIT_W, RES_PITCH, sel, 0);
    if (!sel) { labelC(r, RES_ROWS[i], MX, y, C.STEEL, 1); continue; }
    const t = padWords(RES_SEL[i]), x = MX - t.length * 3;      // (a controller's words: the arrows sit by them)
    if (blink2) labelC(r, t, MX, y, C.WHITE, 1);
    label(r, '>', x - 10, y, C.YELLOW, 1);
    label(r, '<', x + t.length * 6 + 4, y, C.YELLOW, 1);
  }
}

export function drawMomentHud(r, m, scene, s, u) {
  const sc = s.scene;
  if (sc === null) return;
  // the blinks from the clock in eighths (a whole number: no fractional number passed on)
  const q8 = Math.floor(scene.clock * 8) | 0;
  const team = m.teams[0];
  if (!u.paused && !s.over) {
    if (!sc.pen || m.state === ST.PENALTY) marker(r, m, scene, sc.pen && m.pk !== null ? m.pk.taker : team.players[team.selected]);
    if (sc.pen && m.pk !== null && m.pk.phase === 1) aimMark(r, m, scene);
  }
  // the result panel alone (it lists the targets itself)
  if (s.over && s.pt >= u.resultDelay) { resultPanel(r, m, sc, s, u, q8); return; }
  scenePlate(r, sc, s, q8);
  targetsPlate(r, sc, s);
  if (s.over) { endWord(r, s, q8); return; }
  if (u.paused) { pausePanel(r, u); return; }
  // READY? while the picture holds, GO! as it starts: high, clear of the players
  if (s.freeze > 0) labelC(r, 'READY?', MX, 40, C.WHITE, 2);
  else if (s.t < 0.5) labelC(r, 'GO!', MX, 40, C.YELLOW, 2);
}
