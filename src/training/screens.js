// TRAINING drawing. Draw-only, palette-index tints only (palette-exact), the 6x8 font.
//   drawTrainingMenu(r, u)        the TRAINING menu, a whole 400x225 menu screen (may allocate:
//                                 it never runs during a drill)
//   drawTrainingHud(r, m, scene, s, t)   over a drill or the tutorial (the 320x180 match view;
//                                 the blinks run on scene.clock):
//                                 the human's marker, the status plate (top centre), the prompt
//                                 panel (bottom, or top when the action is low on the screen),
//                                 the pause panel and the result panel. Allocation-free: numbers
//                                 digit by digit, every string prebuilt (logic.js / here), and
//                                 only whole numbers passed to calls (a fractional number passed
//                                 to a call the engine has not inlined is boxed on the heap).
// s: the session (src/training/logic.js); t: the UI context (src/training/ui.js).

import { rect, label, labelC, labelR, num, numDigits, hline, panel, menuRow, logGfx, logCover, drawToast, drawHud, hitKey, HIT_ESC } from '../ui.js';
import { UI } from '../input.js';
import { C } from '../palette.js';
import { frame, footer, row, SW, MR } from '../career/screens.js';
import { SPR, KIT } from '../procgen.js';
import { VIEW_W } from '../config.js';
import { DRILL, DRILL_NAMES, PH, N_STEPS, STEP, STEP_NAMES, SPRINT_DIST, PEN_KICKS, stepPrompt, drillPrompt } from './logic.js';

// ---- the menu (400x225) ------------------------------------------------------------------------
export const MENU_HELP = [
  'NINE STEPS: EVERY MOVE IN THE GAME',
  'SCORE AS MANY AS YOU CAN IN 60 SECONDS',
  'PASS TO YOUR MATE THROUGH THE GATES: 60 S',
  'DRIBBLE ROUND THE CONES AND BACK: +2 S A MISS',
  PEN_KICKS + ' KICKS AND ' + PEN_KICKS + ' TO SAVE, IN TURN',
  'BACK TO EXTRAS',
];

// "25.4 S" from tenths
function tenthsStr(t) { return Math.floor(t / 10) + '.' + (t % 10) + ' S'; }

export function bestText(kind, rec, graduate) {
  if (kind === DRILL.TUTORIAL) return graduate ? 'COMPLETE' : '-';
  const d = rec ? rec.drills : null;
  if (!d) return '-';
  if (kind === DRILL.GALLERY) return d.gallery > 0 ? 'BEST ' + d.gallery : '-';
  if (kind === DRILL.GATES) return d.gates > 0 ? 'BEST ' + d.gates : '-';
  if (kind === DRILL.SLALOM) return d.slalom > 0 ? 'BEST ' + tenthsStr(d.slalom) : '-';
  return d.pens > 0 ? 'BEST ' + d.pens + '/' + (PEN_KICKS * 2) : '-';
}

export function drawTrainingMenu(r, u) {
  frame(r, 'TRAINING', 'EXTRAS', C.STEEL);
  const y0 = 34, dy = 22, x = 92;
  for (let i = 0; i <= DRILL_NAMES.length; i++) {
    const y = y0 + i * dy, sel = u.sel === i;
    if (i === DRILL_NAMES.length) { row(r, 'BACK', x, y, sel, C.PALE, 228); break; }
    row(r, DRILL_NAMES[i], x, y, sel, C.CHALK, 228);
    const b = bestText(i, u.records, u.graduate);
    labelR(r, b, 304, y, b === '-' ? C.SLATE : i === DRILL.TUTORIAL ? C.G5 : C.YELLOW);
  }
  hline(r, 60, 166, SW - 120, C.NAVY);
  labelC(r, MENU_HELP[u.sel], SW >> 1, 172, C.PALE, 1);
  footer(r, u, 'ENTER - START   UP/DOWN - CHOOSE', 'ESC - BACK');
}

// ---- the drill / tutorial HUD (320x180) --------------------------------------------------------
const CX = VIEW_W / 2;
const PLATE_X = 96, PLATE_W = 128;
const PROMPT_X = 6, PROMPT_W = VIEW_W - 12, PROMPT_H = 24;
export const PROMPT_LOW = 154, PROMPT_HIGH = 28;      // the prompt panel's top, bottom / top
const SHORT = ['TUTORIAL', 'SHOOTING GALLERY', 'PASSING GATES', 'DRIBBLE SLALOM', 'PENALTY PRACTICE'];

// "mm:ss" right-aligned ending at x (s: whole seconds).
function clockAt(r, s, x, y, tint) {
  const l = num(r, s % 60, x, y, tint, 1, 2);
  label(r, ':', l - 6, y, tint, 1);
  num(r, Math.floor(s / 60), l - 6, y, tint, 1, 1);
}

// Tenths as "12.3", right-aligned ending at x; returns the left edge.
function tenthsAt(r, t, x, y, tint, scale) {
  const w = 6 * scale;
  const l = num(r, t % 10, x, y, tint, scale, 1);
  label(r, '.', l - w, y, tint, scale);
  return num(r, Math.floor(t / 10), l - w, y, tint, scale, 1);
}

// The human's marker over his player and his charge bar (as the match HUD's).
// (exported: Moments draws it too)
export function marker(r, m, scene, p) {
  const camX = scene.camX, camY = scene.camY, alpha = scene.alpha;
  const x = Math.round(p.px + (p.x - p.px) * alpha) - camX;
  const y = Math.round(p.py + (p.y - p.py) * alpha) - camY;
  const bob = (Math.floor(scene.clock * 4) & 1);
  const M = SPR.MARKER;
  const top = y - KIT.cell[p.sheet] - 6 - bob - p.jump;
  r.add(M[0], M[1], 7, 5, x - 3, top, 7, 5, C.INK, 1);
  r.add(M[0], M[1], 7, 5, x - 3, top - 1, 7, 5, C.WHITE, 1);
  if (p.charging) {
    const w = Math.round(12 * p.charge);
    rect(r, x - 7, y + 3, 14, 4, C.INK, 1);
    rect(r, x - 6, y + 4, w, 2, p.charge > 0.8 ? C.RED : p.charge > 0.45 ? C.ORANGE : C.YELLOW, 1);
  }
  return y | 0;
}

// A 7x6 pixel tick.
function tick(r, x, y, tint) {
  logGfx(x, y, 7, 6, 'tick');
  rect(r, x, y + 3, 1, 1, tint, 1);
  rect(r, x + 1, y + 4, 1, 1, tint, 1);
  rect(r, x + 2, y + 5, 1, 1, tint, 1);
  rect(r, x + 3, y + 4, 1, 1, tint, 1);
  rect(r, x + 4, y + 3, 1, 1, tint, 1);
  rect(r, x + 5, y + 2, 1, 1, tint, 1);
  rect(r, x + 6, y + 1, 1, 1, tint, 1);
}

function statusPlate(r, s) {
  panel(r, PLATE_X, 1, PLATE_W, 24);
  if (s.kind === DRILL.TUTORIAL) {
    labelC(r, STEP_NAMES[s.step], CX, 4, C.YELLOW, 1);
    // the steps: done (green), this one (yellow rim), to come
    const x0 = CX - ((N_STEPS * 12 - 4) >> 1);
    logGfx(x0, 15, N_STEPS * 12 - 4, 6, 'steps');
    for (let i = 0; i < N_STEPS; i++) {
      const x = x0 + i * 12;
      if (s.stepOk[i]) rect(r, x, 15, 8, 6, C.G5, 1);
      else if (i === s.step) { rect(r, x, 15, 8, 6, C.YELLOW, 1); rect(r, x + 1, 16, 6, 4, C.INK, 1); }
      else rect(r, x, 15, 8, 6, C.SLATE, 1);
    }
    return;
  }
  labelC(r, SHORT[s.kind], CX, 4, C.YELLOW, 1);
  const L = PLATE_X + 6, R = PLATE_X + PLATE_W - 6;
  if (s.kind === DRILL.SLALOM) {
    label(r, 'TIME', L, 14, C.STEEL, 1);
    tenthsAt(r, Math.floor(s.t * 10) | 0, L + 66, 14, s.started ? C.WHITE : C.STEEL, 1);
    label(r, 'MISS', R - 42, 14, C.STEEL, 1);
    num(r, s.misses, R, 14, s.misses > 0 ? C.SALMON : C.WHITE, 1, 1);
    return;
  }
  label(r, s.kind === DRILL.GALLERY ? 'GOALS' : 'GATES', L, 14, C.STEEL, 1);
  num(r, s.score, L + 36 + numDigits(s.score) * 6, 14, C.WHITE, 1, 1);
  clockAt(r, Math.ceil(s.left) | 0, R, 14, s.left <= 10 && (Math.floor(s.t * 4) & 1) === 0 ? C.RED : C.CHALK);
}

// Penalty practice: the shoot-out HUD (scoreboard, tally, the taker's hints) and a plate with
// goals and saves.
function pensPlate(r, s) {
  panel(r, 2, 1, 96, 24);
  label(r, 'GOALS', 8, 4, C.STEEL, 1);
  num(r, s.score - s.saves, 92, 4, C.WHITE, 1, 1);
  label(r, 'SAVES', 8, 14, C.STEEL, 1);
  num(r, s.saves, 92, 14, C.WHITE, 1, 1);
}

function promptPanel(r, s, t) {
  const y = t.promptTop ? PROMPT_HIGH : PROMPT_LOW;
  panel(r, PROMPT_X, y, PROMPT_W, PROMPT_H);
  if (s.kind === DRILL.TUTORIAL && s.phase === PH.WAIT) {
    // the step's tick
    const w = 5 * 6 + 11;
    tick(r, CX - (w >> 1), y + 4, C.LIME);
    label(r, 'DONE!', CX - (w >> 1) + 11, y + 4, C.LIME, 1);
    labelC(r, s.step + 1 < N_STEPS ? 'NEXT STEP COMING UP' : 'THAT IS THE LOT!', CX, y + 14, C.PALE, 1);
    return;
  }
  const pad = t.touch > 0 ? 2 : t.pad;
  const lines = s.kind === DRILL.TUTORIAL ? stepPrompt(s.step, pad) : drillPrompt(s.kind, pad);
  labelC(r, lines[0], CX, y + 4, C.WHITE, 1);
  if (lines[1]) labelC(r, lines[1], CX, y + 14, C.YELLOW, 1);
}

const PAUSE_ROW = ['RESUME', 'SKIP STEP', 'QUIT'];
const PAUSE_ROW_DRILL = ['RESUME', 'RESTART', 'QUIT'];
function pausePanel(r, s, t) {
  logCover(92, 46, 136, 76);
  panel(r, 92, 46, 136, 76);
  labelC(r, 'PAUSED', CX, 53, C.WHITE, 2);
  const rows = s.kind === DRILL.TUTORIAL ? PAUSE_ROW : PAUSE_ROW_DRILL;
  for (let i = 0; i < 3; i++) menuRow(r, rows[i], CX, 76 + i * 11, t.pauseIdx === i);
  labelC(r, 'ESC - RESUME', CX, 110, C.SLATE, 1);
  hitKey(CX - 39, 107, 78, 14, HIT_ESC);
}

// The score, centred at y: scale 2 (slalom: a time, or DID NOT FINISH).
function bigScore(r, s, y) {
  if (s.kind === DRILL.SLALOM) {
    if (s.score <= 0) { labelC(r, 'DID NOT FINISH', CX, y + 4, C.SALMON, 1); return; }
    const w = (numDigits(Math.floor(s.score / 10)) + 2) * 12 + 12;      // "12.3 S"
    const x = Math.round(CX - w / 2);
    tenthsAt(r, s.score, x + w - 12, y, C.WHITE, 2);
    label(r, 'S', x + w - 6, y + 8, C.STEEL, 1);
    return;
  }
  const n = s.kind === DRILL.TUTORIAL ? N_STEPS : 0;
  if (n > 0) {
    // "7/9"
    const w = (numDigits(s.score) + 2) * 12;
    const x = Math.round(CX - w / 2);
    num(r, s.score, x + numDigits(s.score) * 12, y, s.score === n ? C.G5 : C.WHITE, 2, 1);
    label(r, '/', x + numDigits(s.score) * 12, y, C.STEEL, 2);
    num(r, n, x + w, y, C.WHITE, 2, 1);
    return;
  }
  const w = numDigits(s.score) * 12;
  num(r, s.score, Math.round(CX + w / 2), y, C.WHITE, 2, 1);
}

// "BEST n" centred at y.
function bestLine(r, s, t, y) {
  const b = t.best;
  if (s.kind === DRILL.SLALOM) {
    if (b <= 0) { labelC(r, 'NO BEST TIME YET', CX, y, C.STEEL, 1); return; }
    const w = 5 * 6 + (numDigits(Math.floor(b / 10)) + 2) * 6 + 12;     // "BEST 12.3 S"
    const x = Math.round(CX - w / 2);
    label(r, 'BEST', x, y, C.STEEL, 1);
    const e = x + 30 + (numDigits(Math.floor(b / 10)) + 2) * 6;
    tenthsAt(r, b, e, y, C.YELLOW, 1);
    label(r, 'S', e + 6, y, C.STEEL, 1);
    return;
  }
  const w = 5 * 6 + numDigits(b) * 6;
  const x = Math.round(CX - w / 2);
  label(r, 'BEST', x, y, C.STEEL, 1);
  num(r, b, x + w, y, C.YELLOW, 1, 1);
}

function resultPanel(r, s, t, scene) {
  const blink2 = Math.floor(scene.clock * 2) & 1, blink3 = Math.floor(scene.clock * 3) & 1, blink4 = Math.floor(scene.clock * 4) & 1;
  logCover(66, 30, 188, 118);
  panel(r, 66, 30, 188, 118);
  labelC(r, SHORT[s.kind], CX, 37, C.YELLOW, 1);
  hline(r, 74, 48, 172, C.NAVY);
  if (s.kind === DRILL.TUTORIAL) {
    labelC(r, 'STEPS DONE', CX, 53, C.STEEL, 1);
    bigScore(r, s, 64);
    if (s.score === N_STEPS) labelC(r, 'TUTORIAL COMPLETE!', CX, 88, blink3 ? C.YELLOW : C.WHITE, 1);
    else labelC(r, 'SKIPPED STEPS DO NOT COUNT', CX, 88, C.STEEL, 1);
  } else {
    labelC(r, s.kind === DRILL.SLALOM ? 'TIME' : s.kind === DRILL.PENS ? 'GOALS + SAVES' : s.kind === DRILL.GALLERY ? 'GOALS' : 'GATES PASSED', CX, 53, C.STEEL, 1);
    bigScore(r, s, 64);
    bestLine(r, s, t, 86);
    if (t.newBest) labelC(r, 'NEW BEST!', CX, 97, blink4 ? C.YELLOW : C.WHITE, 1);
  }
  hline(r, 74, 110, 172, C.NAVY);
  if (blink2) labelC(r, 'ENTER - AGAIN', CX, 117, C.WHITE, 1);
  labelC(r, 'ESC - BACK', CX, 130, C.STEEL, 1);
  hitKey(CX - 42, 114, 84, 14, UI.OK);
  hitKey(CX - 33, 127, 66, 14, HIT_ESC);
}

export function drawTrainingHud(r, m, scene, s, t) {
  const over = s.phase === PH.OVER;
  if (s.kind === DRILL.PENS) {
    if (!over) drawHud(r, m, scene, !t.paused, -1);
    pensPlate(r, s);
  } else {
    const team = m.teams[0];
    if (!t.paused && !over) {
      const p = team.players[team.selected];
      const y = marker(r, m, scene, p);
      if (s.kind === DRILL.TUTORIAL && s.step === STEP.SPRINT && s.phase === PH.PLAY) {
        // the distance sprinted so far, under him
        const x = Math.round(p.px + (p.x - p.px) * scene.alpha) - scene.camX;
        const w = Math.round(20 * s.dist / SPRINT_DIST);
        logGfx(x - 11, y + 3, 22, 4, 'sprint');
        rect(r, x - 11, y + 3, 22, 4, C.INK, 1);
        rect(r, x - 10, y + 4, w, 2, C.SKY, 1);
      }
    }
    statusPlate(r, s);
    if (!over && !t.paused) promptPanel(r, s, t);
  }
  if (over) {
    if (s.pt >= t.resultDelay) {
      resultPanel(r, s, t, scene);
      if (t.toast) drawToast(r, t.toast);
    }
  } else if (t.paused) pausePanel(r, s, t);
}
