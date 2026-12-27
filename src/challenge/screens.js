// CHALLENGES drawing. Draw-only, palette-index tints only (palette-exact), the 6x8 font.
//   drawChallengeList(r, u)    the list: the daily first, then the twelve, each with its best stars
//                              (a whole 400x225 menu screen; may allocate: never runs in a match)
//   drawChallengeBrief(r, u)   the selected challenge: its situation, the match-up and the three
//                              star targets, ENTER - PLAY (400x225)
//   drawTargetLine(r, ch, n)   in a challenge match (320x180): the plate under the scoreboard with
//                              the stars so far (n) and the next target (ch.lines[n], prebuilt)
//   drawChallengePause(r, u)   the pause panel: RESUME / RETRY / QUIT (320x180)
//   drawChallengeResult(r, m, u, clock)   the result: the score, the stars won, NEW BEST!, the next
//                              target, ENTER - RETRY / ESC - BACK; with a star or more the rows
//                              RETRY and SHARE (u.resSel), SHARE's message in its row (320x180)
//   SHARE_HIT                  [x, y, w, h] of the SHARE row (a tap there shares: ui.js activate)
// The in-match ones are allocation-free: every string is prebuilt (logic.js: ch.lines, and the
// constants here), numbers are drawn digit by digit, and only whole numbers are passed on.
// Stars are 5x5 pixel stars (the career / achievements shape), YELLOW lit and SLATE unlit.

import { rect, label, labelC, labelR, labelFit, num, numDigits, hline, panel, menuRow, logGfx, logCover, hitKey, HIT_ESC, scoreLine, LEVEL_LABEL, LEVEL_TINT, padWords } from '../ui.js';
import { UI } from '../input.js';
import { C } from '../palette.js';
import { frame, footer, row, SW, CX } from '../career/screens.js';
import { VIEW_W } from '../config.js';
import { TEAM_CLUBS } from '../teams/data.js';
import { CHALLENGES, STAR_MAX, startText } from './logic.js';

// One star, the 5x5 shape at `s` px a cell, its top-left at (x, y).
function star(r, x, y, t, s) {
  rect(r, x + 2 * s, y, s, s, t, 1);
  rect(r, x + s, y + s, 3 * s, s, t, 1);
  rect(r, x, y + 2 * s, 5 * s, s, t, 1);
  rect(r, x + s, y + 3 * s, 3 * s, s, t, 1);
  rect(r, x + s, y + 4 * s, s, s, t, 1);
  rect(r, x + 3 * s, y + 4 * s, s, s, t, 1);
}

// Three small stars, 7 px apart, the first n lit; (x, y) is the text line they sit on.
export function stars3(r, n, x, y) {
  logGfx(x, y + 1, 19, 5, 'stars');
  for (let i = 0; i < STAR_MAX; i++) star(r, x + i * 7, y + 1, i < n ? C.YELLOW : C.SLATE, 1);
}

// ---- the list (400x225) -----------------------------------------------------------------------
// The DAILY row at 26, a rule at 38, the twelve 12 px apart from 44 (to 176), a rule at 188 and
// the selected one's first brief line at 193. Each row: the name, its level, its best stars.
const L_X = 44, L_LEVEL = 236, L_STARS = 318, L_W = 320;
const LIST_Y0 = 44, LIST_PITCH = 12, DAILY_Y = 26;

export function listRowY(i) { return i === 0 ? DAILY_Y : LIST_Y0 + (i - 1) * LIST_PITCH; }

export function drawChallengeList(r, u) {
  const total = u.total;
  frame(r, 'CHALLENGES', 'STARS ' + total + '/' + (CHALLENGES.length * STAR_MAX), C.YELLOW);
  const n = u.rows.length;
  for (let i = 0; i < n; i++) {
    const ch = u.rows[i], y = listRowY(i), sel = u.sel === i;
    row(r, ch.name, L_X, y, sel, i === 0 ? C.CREAM : C.CHALK, L_W, 11);
    label(r, LEVEL_LABEL[ch.level], L_LEVEL, y, sel ? LEVEL_TINT[ch.level] : C.STEEL, 1);
    stars3(r, u.best[i], L_STARS, y);
  }
  hline(r, 20, 38, SW - 40, C.NAVY);
  hline(r, 20, 188, SW - 40, C.NAVY);
  const ch = u.rows[u.sel];
  if (ch) labelFit(r, u.sel === 0 ? 'A NEW ONE EVERY DAY (UTC): ' + ch.brief[0] : ch.brief[0], 12, 193, SW - 24, C.PALE, 1);
  footer(r, u, 'ENTER - SEE IT   UP/DOWN - CHOOSE', 'ESC - BACK');
}

// ---- the brief (400x225) ----------------------------------------------------------------------
// The two brief lines at 24 / 34, a rule at 46, the match-up rows 11 px apart from 52 (a label
// column at 40, the value at 120), a rule at 112, the three star targets 14 px apart from 120,
// YOUR BEST at 166 and a note at 182.
const B_LX = 40, B_VX = 120;

function infoRow(r, name, y) { label(r, name, B_LX, y, C.STEEL, 1); }

export function drawChallengeBrief(r, u) {
  const ch = u.ch, best = u.chBest, codes = u.codes;
  frame(r, ch.name, u.daily ? 'TODAY\'S CHALLENGE' : 'CHALLENGE ' + u.sel + ' OF ' + CHALLENGES.length, C.PALE);
  labelC(r, ch.brief[0], CX, 24, C.WHITE, 1);
  labelC(r, ch.brief[1], CX, 34, C.CHALK, 1);
  hline(r, 20, 46, SW - 40, C.NAVY);
  let y = 52;
  infoRow(r, 'MATCH', y);
  const h = codes[ch.home], a = codes[ch.away];
  let x = B_VX;
  label(r, h, x, y, TEAM_CLUBS[ch.home].kit.chip, 1); x += (h.length + 1) * 6;
  label(r, '(YOU) V', x, y, C.PALE, 1); x += 8 * 6;
  label(r, a, x, y, TEAM_CLUBS[ch.away].kit.chip, 1);
  y += 11;
  infoRow(r, 'LEVEL', y);
  label(r, LEVEL_LABEL[ch.level], B_VX, y, LEVEL_TINT[ch.level], 1);
  y += 11;
  infoRow(r, 'START', y);
  label(r, startText(ch), B_VX, y, C.WHITE, 1);
  y += 11;
  infoRow(r, 'PITCH', y);
  label(r, ch.cage ? 'THE CAGE - INDOORS' : 'GRASS - ' + ch.weather + ' - ' + ch.time, B_VX, y, C.WHITE, 1);
  y += 11;
  if (ch.off > 0 || ch.pens) infoRow(r, 'RULES', y);
  if (ch.off > 0) { label(r, '4 V 5: ONE OF YOUR FORWARDS SITS OUT', B_VX, y, C.YELLOW, 1); y += 11; }
  if (ch.pens) label(r, 'LEVEL AT FULL TIME: PENALTIES', B_VX, y, C.YELLOW, 1);
  hline(r, 20, 112, SW - 40, C.NAVY);
  for (let k = 0; k < STAR_MAX; k++) {
    const ty = 120 + k * 14, done = best > k;
    stars3(r, k + 1, B_LX, ty);
    label(r, ch.goals[k][0], B_LX + 28, ty, done ? C.G5 : C.WHITE, 1);
    if (done) labelR(r, 'DONE', SW - 40, ty, C.G5);
  }
  label(r, u.daily ? 'TODAY\'S BEST' : 'YOUR BEST', B_LX, 166, C.STEEL, 1);
  if (best > 0) stars3(r, best, B_VX, 166);
  else label(r, 'NOT PLAYED YET', B_VX, 166, C.SLATE, 1);
  labelC(r, u.daily ? 'A NEW DAILY CHALLENGE EVERY DAY AT MIDNIGHT (UTC)' : 'CHALLENGES DO NOT COUNT IN YOUR MATCH RECORDS', CX, 184, C.STEEL, 1);
  footer(r, u, 'ENTER - PLAY', 'ESC - BACK');
}

// ---- in a challenge match (320x180) -----------------------------------------------------------
const MX = VIEW_W / 2;
export const TARGET_Y = 26;

// The target plate: 12 px tall under the scoreboard plate (103..217 x 1..25), centred.
export function drawTargetLine(r, ch, n) {
  const s = ch.lines[n];
  const w = 6 + 19 + 5 + s.length * 6 + 5;
  const x = MX - (w >> 1);
  panel(r, x, TARGET_Y, w, 12);
  logGfx(x + 6, TARGET_Y + 4, 19, 5, 'stars');
  for (let i = 0; i < STAR_MAX; i++) star(r, x + 6 + i * 7, TARGET_Y + 4, i < n ? C.YELLOW : C.SLATE, 1);
  label(r, s, x + 30, TARGET_Y + 2, n >= STAR_MAX ? C.LIME : C.WHITE, 1);
}

const PAUSE_ROWS = ['RESUME', 'RETRY', 'QUIT TO CHALLENGES'];
export const PAUSE_N = PAUSE_ROWS.length;
export function drawChallengePause(r, u) {
  logCover(84, 46, 152, 76);
  panel(r, 84, 46, 152, 76);
  labelC(r, 'PAUSED', MX, 53, C.WHITE, 2);
  for (let i = 0; i < PAUSE_N; i++) menuRow(r, PAUSE_ROWS[i], MX, 76 + i * 11, u.pauseIdx === i);
  labelC(r, 'ESC - RESUME', MX, 110, C.SLATE, 1);
  hitKey(MX - 39, 107, 78, 14, HIT_ESC);
}

// SHARE's messages, by ui.js SHARE_* (0 none), and their tints
const SHARE_MSG = ['', 'COPIED - PASTE IT TO A FRIEND', 'SHARED', 'COULD NOT SHARE', 'PRESS ENTER OR TAP TO SHARE'];
const SHARE_TINT = [C.WHITE, C.G5, C.G5, C.SALMON, C.YELLOW];
// With a star or more: RETRY at 126, SHARE at 137, ESC - BACK at 148 (11 px apart).
const RES_Y = 126, RES_PITCH = 11;
export const SHARE_HIT = [MX - 45, RES_Y + RES_PITCH - 2, 90, RES_PITCH];

// A row of the result panel: centred, WHITE between YELLOW '>' and '<' when selected (its text
// blinking, as the panel's prompts do), STEEL otherwise.
function resRow(r, s, y, sel, lit) {
  s = padWords(s);          // (a controller's words: the arrows sit by the words as drawn)
  if (!sel) { labelC(r, s, MX, y, C.STEEL, 1); return; }
  if (lit) labelC(r, s, MX, y, C.WHITE, 1);
  const x = MX - s.length * 3;
  label(r, '>', x - 10, y, C.YELLOW, 1);
  label(r, '<', x + s.length * 6 + 4, y, C.YELLOW, 1);
}

const STARS_WORD = ['NO STARS', '1 STAR', '2 STARS', '3 STARS!'];
const STARS_TINT = [C.SALMON, C.WHITE, C.WHITE, C.YELLOW];
const BEST_WORD = ['NO STARS YET', 'YOUR BEST: 1 STAR', 'YOUR BEST: 2 STARS', 'YOUR BEST: 3 STARS'];

export function drawChallengeResult(r, m, u, clock) {
  const blink2 = Math.floor(clock * 2) & 1, blink4 = Math.floor(clock * 4) & 1;
  logCover(62, 22, 196, 138);
  panel(r, 62, 22, 196, 138);
  labelC(r, u.ch.name, MX, 29, C.YELLOW, 1);
  hline(r, 70, 40, 180, C.NAVY);
  scoreLine(r, m, 45, 1);
  if (m.pensDone) {
    // "PENALTIES 4-3" centred
    const p0 = m.pensScore[0], p1 = m.pensScore[1], d0 = numDigits(p0), d1 = numDigits(p1);
    const x = MX - ((10 + d0 + 1 + d1) * 3);
    label(r, 'PENALTIES', x, 56, C.STEEL, 1);
    num(r, p0, x + (10 + d0) * 6, 56, C.WHITE, 1, 1);
    label(r, '-', x + (10 + d0) * 6, 56, C.CHALK, 1);
    num(r, p1, x + (11 + d0 + d1) * 6, 56, C.WHITE, 1, 1);
  }
  // the stars won, big (15 x 15, 22 px apart)
  const n = u.stars;
  logGfx(MX - 29, 68, 59, 15, 'stars');
  for (let i = 0; i < STAR_MAX; i++) star(r, MX - 29 + i * 22, 68, i < n ? C.YELLOW : C.SLATE, 3);
  labelC(r, STARS_WORD[n], MX, 88, STARS_TINT[n], 1);
  if (u.newBest) labelC(r, 'NEW BEST!', MX, 99, blink4 ? C.YELLOW : C.WHITE, 1);
  else labelC(r, BEST_WORD[u.resBest], MX, 99, C.STEEL, 1);
  if (n < STAR_MAX) labelC(r, u.ch.lines[n], MX, 110, C.PALE, 1);
  hline(r, 70, 122, 180, C.NAVY);
  if (n === 0) {
    if (blink2) labelC(r, 'ENTER - RETRY', MX, 128, C.WHITE, 1);
    labelC(r, 'ESC - BACK', MX, 141, C.STEEL, 1);
    hitKey(MX - 42, 125, 84, 14, UI.OK);
    hitKey(MX - 33, 138, 66, 14, HIT_ESC);
    return;
  }
  // RETRY, SHARE (or what SHARE did), BACK. SHARE's region sends DOWN when a tap reaches the
  // queue (it is taken in the tap's own event first: ui.js activate), so it never retries.
  const share = u.resSel === 1;
  resRow(r, share ? 'RETRY' : 'ENTER - RETRY', RES_Y, !share, blink2);
  const msg = u.shareMsg;
  if (msg > 0) labelC(r, SHARE_MSG[msg], MX, RES_Y + RES_PITCH, SHARE_TINT[msg], 1);
  else resRow(r, share ? 'ENTER - SHARE' : 'SHARE', RES_Y + RES_PITCH, share, blink2);
  labelC(r, 'ESC - BACK', MX, RES_Y + 2 * RES_PITCH, C.STEEL, 1);
  hitKey(MX - 45, RES_Y - 2, 90, RES_PITCH, UI.OK);
  hitKey(SHARE_HIT[0], SHARE_HIT[1], SHARE_HIT[2], SHARE_HIT[3], UI.DOWN);
  hitKey(MX - 33, RES_Y + 2 * RES_PITCH - 2, 66, RES_PITCH, HIT_ESC);
}
