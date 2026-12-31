// HUD and menus. Drawn after the post pass, straight into the lit buffer, using
// palette-index tints only - so UI pixels are always exact palette colours.
// Numbers are drawn digit by digit (no string building in the frame loop).
// Everything reachable from drawHud / drawResult / drawPause is allocation-free: no
// string concatenation, template strings, arrays or closures. Team names come from
// m.info (set once at match start) and scorer names from m.pname (pre-built strings).

import { VIEW_W, VIEW_H, TEAM_INFO, FIELD, GOAL, KICK, STAMINA, TACTIC, SUBS, FOUL, MATCH } from './config.js';
import { SPR, KIT } from './procgen.js';
import { C } from './palette.js';
import { ST } from './sim/defs.js';
import { NPERS, benchPerson, queuedFor } from './sim/match.js';
import { PK, PK_HIST } from './sim/pens.js';
import { UI } from './input.js';
import { titleHelp } from './keys.js';
import { POSS_RING_T } from './possession.js';
import { TITLE_ROWS } from './titlemenu.js';

const UI_OK = UI.OK, UI_RIGHT = UI.RIGHT, UI_MUTE = UI.MUTE;

const FONT = SPR.FONT, WHITE = SPR.WHITE;
export const DIFFS = ['easy', 'normal', 'hard'];       // the engine's difficulty strings
// The title's DIFFICULTY row: the club-match levels (src/teams/teams.js LEVELS), 0..4.
export const LEVEL_LABEL = ['ROOKIE', 'EASY', 'NORMAL', 'HARD', 'EXPERT'];
export const LEVEL_TINT = [C.SKY, C.G5, C.YELLOW, C.ORANGE, C.RED];
const NUM_MAX = 9999999;
// Shoot-out HUD strings, built once: 'KICK 1'.. (a taker without a name), the hints.
const KICK_STR = [];
for (let i = 0; i < PK_HIST; i++) KICK_STR.push('KICK ' + (i + 1));
const HINT_TAKER = 'UP/DOWN AIM - HOLD SHOOT, RELEASE';
const HINT_KEEPER = 'UP/DOWN MOVE - PASS+UP/DOWN DIVES';
// co-op (a side with two humans): the hint says whose turn it is (m.pk.whoT / whoK)
const HINT_TAKER_P = ['P1: ' + HINT_TAKER, 'P2: ' + HINT_TAKER];
const HINT_KEEPER_P = ['P1: ' + HINT_KEEPER, 'P2: ' + HINT_KEEPER];
// In-match tactics (the pause menu's TACTIC row, the HUD note): career model.js TACTICS' names.
export const TACTIC_NAMES = ['DEFENSIVE', 'BALANCED', 'ATTACKING'];
export const TACTIC_TINT = [C.SKY, C.YELLOW, C.ORANGE];

// ---- layout log (debug / tests only) -------------------------------------------------------
// setTextLog(array) makes every label / labelFit / num / numSigned / rating call push its
// text box { k: 't', s, x, y, w, h, cut } (glyph cells of the drawn characters, leading and
// trailing spaces left out, the drop shadow not counted), logGfx() a small graphic { k: 'g' }
// (stars, kit icons, heads, bars) and logCover() an opaque dialog panel { k: 'c' } that hides
// what was drawn before it. setTextLog(null) turns it off: then each call costs one compare.
let LOG = null;
export function setTextLog(a) { LOG = a || null; }
export function logGfx(x, y, w, h, s) { if (LOG !== null) LOG.push({ k: 'g', s, x, y, w, h }); }
export function logCover(x, y, w, h) { HIT.n = 0; if (LOG !== null) LOG.push({ k: 'c', x, y, w, h }); }
// A marker for the tests only ({ k: 'm' }: the layout check ignores it): where a transient HUD
// mark (the 50-50 ring, the keeper's arrow and power bar) was drawn, and a value (w: a bar's fill).
function logMark(x, y, w, h, s) { if (LOG !== null) LOG.push({ k: 'm', s, x, y, w, h }); }
function logText(s, n, x, y, scale, cut) {
  let a = 0, b = n;
  while (a < b && s.charCodeAt(a) === 32) a++;
  while (b > a && s.charCodeAt(b - 1) === 32) b--;
  if (a >= b) return;
  LOG.push({ k: 't', s: s.slice(a, b), x: x + a * 6 * scale, y, w: (b - a) * 6 * scale, h: 8 * scale, cut });
}

// ---- touch hit regions (src/touch.js) --------------------------------------------------------
// While a frame is drawn, the selectable rows and the tappable prompts register their view
// rectangles here (the view being drawn: 400x225 menu or 320x180 title / match), in drawing
// order. src/touch.js reads them on the next frame to turn a tap into cursor moves or a key:
//   hitRow(x, y, w, h, sel, axis)    a cursor row: sel = it is the selected one; axis 0 a list
//                                    moved by UP/DOWN, 1 a row of choices moved by LEFT/RIGHT
//                                    (one list of each per screen). A tap moves the cursor
//                                    there (one step a frame); a tap on the selected row is OK.
//   hitPick(x, y, w, h, sel, axis)   the same, but a tap on the selected one does nothing (tabs)
//   hitText(x, y, w, h, sel, axis)   a text entry field (a pick that also opens the phone's
//                                    keyboard through a hidden <input>)
//   hitKey(x, y, w, h, action)       a prompt that sends a key: a UI action, or HIT_ESC (BACK and
//                                    PAUSE, as the Escape key)
// An opaque dialog (logCover) forgets what was registered before it. Fixed typed arrays: no
// allocation, so the match HUD may register too. hitClear() starts each frame.
export const HIT_MAX = 96;
export const HIT_ROW = 0, HIT_PICK = 1, HIT_TEXT = 2, HIT_KEY = 3;
export const HIT_ESC = 100;
export const HIT = {
  n: 0,
  x: new Int16Array(HIT_MAX), y: new Int16Array(HIT_MAX), w: new Int16Array(HIT_MAX), h: new Int16Array(HIT_MAX),
  kind: new Uint8Array(HIT_MAX), a: new Uint8Array(HIT_MAX), sel: new Uint8Array(HIT_MAX),
};
export function hitClear() { HIT.n = 0; }
function hitAdd(x, y, w, h, kind, a, sel) {
  const i = HIT.n;
  if (i >= HIT_MAX) return;
  HIT.x[i] = x; HIT.y[i] = y; HIT.w[i] = w; HIT.h[i] = h;
  HIT.kind[i] = kind; HIT.a[i] = a; HIT.sel[i] = sel ? 1 : 0;
  HIT.n = i + 1;
}
export function hitRow(x, y, w, h, sel, axis) { hitAdd(x, y, w, h, HIT_ROW, axis === 1 ? 1 : 0, sel); }
export function hitPick(x, y, w, h, sel, axis) { hitAdd(x, y, w, h, HIT_PICK, axis === 1 ? 1 : 0, sel); }
export function hitText(x, y, w, h, sel, axis) { hitAdd(x, y, w, h, HIT_TEXT, axis === 1 ? 1 : 0, sel); }
export function hitKey(x, y, w, h, action) { hitAdd(x, y, w, h, HIT_KEY, action, false); }
// A centred prompt drawn by labelC (scale 1) as a key.
function hitKeyC(s, cx, y, action) { const w = s.length * 6; hitAdd(Math.round(cx - w / 2) - 3, y - 3, w + 6, 14, HIT_KEY, action, false); }

// Touch controls are showing (src/touch.js, set by main.js each frame): the menus' header gets
// a BACK button (career/screens.js frame()). Off until the first touch, off again after a key.
let TOUCH = false;
export function setTouchUi(on) { TOUCH = on === true; }
export function touchUi() { return TOUCH; }

// A controller is the device in use (main.js, each frame: the last press was a pad's and the touch
// controls are not up): every key hint drawn through label / labelC / labelR / labelFit names its
// buttons, ENTER -> A and ESC -> B ('ENTER - NEXT   ESC - BACK' reads 'A - NEXT   B - BACK'). Only
// a hint is changed, the key followed by ' - ': never the words about the keyboard itself (PRESS
// ENTER OR TAP TO SHARE, ENTER CONFIRMS IN MENUS), a hint for the player's own keys (TAP ENTER -
// SHOOT, ENTER - SHOOT: a pad shoots with B, and those lines have a pad's own wording), nor
// ENTER - SHARE (a pad's A cannot share). The changed strings are kept (PAD_WORDS), so a frame
// with a pad allocates nothing new.
let PAD = false;
export function setPadUi(on) { PAD = on === true; }
export function padUi() { return PAD; }
const PAD_WORDS = new Map(), PAD_WORDS_MAX = 256;
const PAD_RE = /\b(?:ENTER\/ESC|ENTER|ESC)(?= - (?!SHOOT|PASS|SPRINT|SKILL|MOVE|SWITCH|SKIP|SHARE))/g;
function padWord(w, i, s) {
  if (s.startsWith('TAP ', i - 4) || s.startsWith('HOLD ', i - 5)) return w;
  return w === 'ENTER' ? 'A' : w === 'ESC' ? 'B' : 'A/B';
}
export function padWords(s) {
  if (!PAD || !s || (s.indexOf('ENTER') < 0 && s.indexOf('ESC') < 0)) return s;
  let t = PAD_WORDS.get(s);
  if (t === undefined) {
    t = s.replace(PAD_RE, padWord);
    if (PAD_WORDS.size >= PAD_WORDS_MAX) PAD_WORDS.clear();
    PAD_WORDS.set(s, t);
  }
  return t;
}

export function rect(r, x, y, w, h, tint, alpha) {
  r.add(WHITE[0], WHITE[1], 1, 1, x, y, w, h, tint, alpha);
}

export function text(r, s, x, y, tint, scale) {
  if (!s) return;
  const w = 6 * scale, h = 8 * scale;
  for (let i = 0; i < s.length; i++) {
    let c = s.charCodeAt(i);
    if (c >= 97 && c <= 122) c -= 32;
    if (c > 32 && c < 96) {
      const g = c - 32;
      r.add(FONT[0] + (g & 15) * 6, FONT[1] + (g >> 4) * 8, 6, 8, x, y, w, h, tint, 1);
    }
    x += w;
  }
}

// First n characters of s (n clamped to the string), scale 1.
function textN(r, s, n, x, y, tint) {
  if (n > s.length) n = s.length;
  for (let i = 0; i < n; i++) {
    let c = s.charCodeAt(i);
    if (c >= 97 && c <= 122) c -= 32;
    if (c > 32 && c < 96) {
      const g = c - 32;
      r.add(FONT[0] + (g & 15) * 6, FONT[1] + (g >> 4) * 8, 6, 8, x, y, 6, 8, tint, 1);
    }
    x += 6;
  }
}

// Text with a 1px ink drop shadow, for legibility over the pitch.
export function label(r, s, x, y, tint, scale) {
  if (PAD) s = padWords(s);
  text(r, s, x + scale, y + scale, C.INK, scale);
  text(r, s, x, y, tint, scale);
  if (LOG !== null && s) logText(s, s.length, x, y, scale, false);
}

export function labelC(r, s, cx, y, tint, scale) {
  if (!s) return;
  if (PAD) s = padWords(s);
  label(r, s, Math.round(cx - s.length * 3 * scale), y, tint, scale);
}

// Right-aligned label ending at x (exclusive), scale 1. Returns the left edge.
export function labelR(r, s, x, y, tint) {
  if (!s) return x;
  if (PAD) s = padWords(s);
  x -= s.length * 6;
  label(r, s, x, y, tint, 1);
  return x;
}

// Label fitted into the box [x, x + w): at most floor(w / 6) characters (the rest is
// cut off), aligned 0 left (default), 1 centre, 2 right. Scale 1, with shadow.
export function labelFit(r, s, x, y, w, tint, align) {
  if (!s || w < 6) return;
  if (PAD) s = padWords(s);
  let n = Math.floor(w / 6);
  if (n > s.length) n = s.length;
  if (align === 1) x += (w - n * 6) >> 1;
  else if (align === 2) x += w - n * 6;
  textN(r, s, n, x + 1, y + 1, C.INK);
  textN(r, s, n, x, y, tint);
  if (LOG !== null) logText(s, n, x, y, 1, n < s.length);
}

function glyph(r, code, x, y, tint, scale) {
  const g = code - 32;
  r.add(FONT[0] + (g & 15) * 6, FONT[1] + (g >> 4) * 8, 6, 8, x + scale, y + scale, 6 * scale, 8 * scale, C.INK, 1);
  r.add(FONT[0] + (g & 15) * 6, FONT[1] + (g >> 4) * 8, 6, 8, x, y, 6 * scale, 8 * scale, tint, 1);
}

// Right-aligned integer ending at x (exclusive). Returns the left edge.
// NaN, Infinity and negatives draw as 0; values above 9999999 draw as 9999999.
export function num(r, v, x, y, tint, scale, minDigits) {
  const l = numRaw(r, v, x, y, tint, scale, minDigits);
  if (LOG !== null) LOG.push({ k: 't', s: '#', x: l, y, w: x - l, h: 8 * scale, cut: false });
  return l;
}
function numRaw(r, v, x, y, tint, scale, minDigits) {
  if (!(v > 0) || v === Infinity) v = 0;
  else if (v > NUM_MAX) v = NUM_MAX;
  else v = Math.floor(v);
  let n = 0;
  do {
    x -= 6 * scale;
    glyph(r, 48 + (v % 10), x, y, tint, scale);
    v = Math.floor(v / 10); n++;
  } while (v > 0 || n < minDigits);
  return x;
}

// How many digits num() draws for v (minimum 1).
export function numDigits(v) {
  if (!(v > 0) || v === Infinity) return 1;
  if (v > NUM_MAX) v = NUM_MAX;
  let n = 1;
  while (v >= 10) { v /= 10; n++; }
  return n;
}

// Signed integer, right-aligned ending at x: '+' before positives, '-' before
// negatives, plain 0. Same clamping as num(). Returns the left edge.
export function numSigned(r, v, x, y, tint, scale) {
  if (v !== v || v === Infinity || v === -Infinity) v = 0;
  v = Math.round(v);
  const neg = v < 0, x0 = x;
  x = numRaw(r, neg ? -v : v, x, y, tint, scale, 1);
  if (v !== 0) { x -= 6 * scale; glyph(r, neg ? 45 : 43, x, y, tint, scale); }
  if (LOG !== null) LOG.push({ k: 't', s: '#', x, y, w: x0 - x, h: 8 * scale, cut: false });
  return x;
}

// A rating held in tenths, drawn as e.g. 7.4 (65 -> 6.5, 100 -> 10.0), right-aligned
// ending at x. Non-finite or negative draws 0.0; capped at 99.9. Returns the left edge.
export function rating(r, tenths, x, y, tint, scale) {
  let t = tenths;
  if (!(t > 0) || t === Infinity) t = 0;
  t = Math.round(t);
  if (t > 999) t = 999;
  const x0 = x;
  x -= 6 * scale;
  glyph(r, 48 + (t % 10), x, y, tint, scale);
  x -= 6 * scale;
  glyph(r, 46, x, y, tint, scale);
  x = numRaw(r, Math.floor(t / 10), x, y, tint, scale, 1);
  if (LOG !== null) LOG.push({ k: 't', s: '#.#', x, y, w: x0 - x, h: 8 * scale, cut: false });
  return x;
}

// Horizontal 1px rule (default SLATE).
export function hline(r, x, y, w, tint) {
  rect(r, x, y, w, 1, tint === undefined ? C.SLATE : tint, 1);
}

// Panels are opaque: a blended panel would put off-palette colours on screen.
export function panel(r, x, y, w, h) {
  rect(r, x, y, w, h, C.INK, 1);
  rect(r, x, y, w, 1, C.SLATE, 1); rect(r, x, y + h - 1, w, 1, C.SLATE, 1);
  rect(r, x, y, 1, h, C.SLATE, 1); rect(r, x + w - 1, y, 1, h, C.SLATE, 1);
}

// List row, left-aligned at x: WHITE with a YELLOW '>' at x - 8 when selected,
// otherwise `tint` (default STEEL).
export function cursorRow(r, s, x, y, sel, tint) {
  hitRow(x - 10, y - 2, s.length * 6 + 14, 12, sel, 0);
  label(r, s, x, y, sel ? C.WHITE : tint === undefined ? C.STEEL : tint, 1);
  if (sel) label(r, '>', x - 8, y, C.YELLOW, 1);
}

// Centred menu row: WHITE between YELLOW '>' and '<' when selected, STEEL otherwise.
export function menuRow(r, s, cx, y, sel) {
  hitRow(Math.round(cx - s.length * 3) - 14, y - 2, s.length * 6 + 28, 11, sel, 0);
  labelC(r, s, cx, y, sel ? C.WHITE : C.STEEL, 1);
  if (sel && s) {
    const x = Math.round(cx - s.length * 3);
    label(r, '>', x - 10, y, C.YELLOW, 1);
    label(r, '<', x + s.length * 6 + 4, y, C.YELLOW, 1);
  }
}

export function scoreLine(r, m, y, scale) {
  // "BLUES 1 - 0 REDS", centred on the dash
  const info = m.info || TEAM_INFO;
  const cx = VIEW_W / 2, w = 6 * scale;
  glyph(r, 45, cx - w / 2, y, C.CHALK, scale);
  num(r, m.score[0], cx - w, y, C.WHITE, scale, 1);
  const a = info[0].name, b = info[1].name;
  const d0 = m.score[0] > 9 ? 2 : 1;
  label(r, a, cx - w - d0 * w - w - a.length * w, y, info[0].chip, scale);
  const rx = cx + w;
  const d1 = m.score[1] > 9 ? 2 : 1;
  num(r, m.score[1], rx + d1 * w, y, C.WHITE, scale, 1);
  label(r, b, rx + d1 * w + w, y, info[1].chip, scale);
}

function clock(r, m, cx, y, tint) {
  const s = Math.ceil(m.time);
  const mm = Math.floor(s / 60), ss = s % 60;
  glyph(r, 48 + mm, cx - 12, y, tint, 1);
  glyph(r, 58, cx - 6, y, tint, 1);
  glyph(r, 48 + Math.floor(ss / 10), cx, y, tint, 1);
  glyph(r, 48 + (ss % 10), cx + 6, y, tint, 1);
}

// "J. SURNAME 34'" (or "OWN GOAL 34'") under GOAL!, from the newest m.glog entry.
// Only when m.pname is set and the log holds every goal since the kick-off (it is not full, or
// it holds the whole score), so a goal past the 64-entry log never shows an older scorer. (A
// challenge's starting score - createMatch start - has no log entries: the log is not full.)
function scorerLine(r, m, y) {
  const g = m.glog, pn = m.pname;
  if (!pn || !g || !g.team) return;
  const n = g.n;
  if (!(n > 0) || n > g.team.length || (n === g.team.length && n !== m.score[0] + m.score[1])) return;
  const i = n - 1;
  if (g.team[i] !== m.lastGoalTeam) return;
  let s = 'OWN GOAL', tint = C.SALMON;
  if (!g.og[i]) {
    const gi = g.scorer[i];
    if (!(gi >= 0 && gi < 10)) return;
    s = pn[gi]; tint = C.WHITE;
    if (typeof s !== 'string' || s.length === 0) return;
  }
  let len = s.length;
  if (len > 40) len = 40;
  const mn = g.min[i], dm = numDigits(mn);
  const x = Math.round(VIEW_W / 2 - (len + 1 + dm + 1) * 3);
  textN(r, s, len, x + 1, y + 1, C.INK);
  textN(r, s, len, x, y, tint);
  const xe = x + (len + 1 + dm) * 6;
  num(r, mn, xe, y, C.CHALK, 1, 1);
  glyph(r, 39, xe, y, C.CHALK, 1);                     // '
}

// Pixel arrowhead with its tip at (x, y), pointing along (sx, sy) in -1..1 (not both 0).
// Cardinal: 4 px long, 7 wide. Diagonal: right-angle triangle, 5 px legs.
function arrowHead(r, x, y, sx, sy, tint) {
  if (sx !== 0 && sy !== 0) {
    for (let j = 0; j < 5; j++) rect(r, sx > 0 ? x - (4 - j) : x, y - sy * j, 5 - j, 1, tint, 1);
  } else if (sx !== 0) {
    for (let k = 0; k < 4; k++) rect(r, x - sx * k, y - k, 1, 2 * k + 1, tint, 1);
  } else {
    for (let k = 0; k < 4; k++) rect(r, x - k, y - sy * k, 2 * k + 1, 1, tint, 1);
  }
}

// Lock mode: when the ball is off screen (or hidden under the scoreboard plate), an
// arrow at the screen edge, clamped to x 4..315, y 28..175, points at it.
function edgeArrow(r, m, scene) {
  const b = m.ball, alpha = scene.alpha;
  const bx = Math.round(b.px + (b.x - b.px) * alpha) - scene.camX;
  const by = Math.round(b.py + (b.y - b.py) * alpha) - Math.round(b.pz + (b.z - b.pz) * alpha) - 1 - scene.camY;
  if (bx >= 0 && bx < VIEW_W && by >= 0 && by < VIEW_H && !(by < 26 && bx >= 103 && bx < 217)) return;
  const ax = bx < 4 ? 4 : bx > 315 ? 315 : bx;
  const ay = by < 28 ? 28 : by > 175 ? 175 : by;
  const dx = bx - ax, dy = by - ay;
  const adx = dx < 0 ? -dx : dx, ady = dy < 0 ? -dy : dy;
  const sx = adx * 5 < ady * 2 ? 0 : dx > 0 ? 1 : -1;
  const sy = ady * 5 < adx * 2 ? 0 : dy > 0 ? 1 : -1;
  if (sx === 0 && sy === 0) return;
  arrowHead(r, ax + 1, ay + 1, sx, sy, C.INK);
  arrowHead(r, ax, ay, sx, sy, C.YELLOW);
}

// ---- the team key (T; a pad's BACK) ----------------------------------------------------------
// main.js: T where the pause menu has no TACTIC or SUBS shows TEAM_TEXT[TEAM_MSG.*] (drawToast).
export const TEAM_MSG = { NONE: 0, PENS: 1 };
export const TEAM_TEXT = ['NO TACTICS OR SUBS IN THIS MATCH', 'NO TACTICS OR SUBS IN A SHOOT-OUT'];
// The kick-off line naming the key (drawHud, at the first kick-off of each half): set by main.js
// every frame before drawHud, 0 none (no TACTIC / SUBS in this match, or the touch controls),
// 1 the keyboard, 2 a pad.
const TEAM_HINT = ['', 'T - TACTIC AND SUBS', 'BACK - TACTIC AND SUBS'];
let teamHint = 0;
export function setTeamHint(k) { teamHint = k === 1 || k === 2 ? k : 0; }
// A career pro who plays the whole team (docs/specs/career-control.md): his own player (slot 1..4
// of side t) is marked, so the human always sees which one is him: the selection marker is YELLOW
// while it is on him, and a small YELLOW tick sits over his head while it is on a mate. Set by
// main.js every frame before its drawHud; side -1 none (every other match, lock mode included:
// there the marker is always on him). Read only for drawHud's humanSide, which only a career
// match passes as that side (training's drawHud passes -1).
let proSide = -1, proSlot = -1;
export function setProMark(t, slot) {
  const on = (t === 0 || t === 1) && slot >= 1 && slot <= 4;
  proSide = on ? t : -1; proSlot = on ? slot : -1;
}

// ---- in-match HUD -----------------------------------------------------------
// humanSide (career): the team index the human plays for; his marker is WHITE on
// either team. Omitted or -1: team 0 WHITE, team 1 YELLOW, as in 1P/2P. Co-op (team.h2.ctrl,
// a second human on the side): P1's marker WHITE, P2's YELLOW, each with a small 1 / 2 beside
// it and its own charge bar; in a shoot-out only the human on duty (m.pk.whoT / whoK).
// fouls (m.fouls): FREE KICK / PENALTY while the ball is dead after a foul (m.restart.kind),
// and in a penalty's set piece (ST.PENALTY) the shoot-out's markers, aim mark and hints.
export function drawHud(r, m, scene, showMarkers, humanSide) {
  const camX = scene.camX, camY = scene.camY, alpha = scene.alpha, time = scene.clock;
  const info = m.info || TEAM_INFO;
  const hs = humanSide >= 0 ? humanSide : -1;

  const pensOn = m.state === ST.PENS, penOn = m.state === ST.PENALTY, pk = m.pk;
  const onDuty = pensOn || penOn;
  // Selected-player markers and charge bars (world-anchored). In a shoot-out (or a penalty's
  // set piece) only over a human taker or a human keeper.
  if (showMarkers && m.state !== ST.FULLTIME) {
    let arrow = false;
    for (let t = 0; t < 2; t++) {
      const team = m.teams[t];
      if (!team.ctrl) continue;
      const coop = team.h2.ctrl !== null, nh = coop ? 2 : 1;
      for (let n = 0; n < nh; n++) {
        if (onDuty && !(t === pk.kt ? pk.humanT && pk.whoT === n : pk.humanK && pk.whoK === n)) continue;
        if (team.lock >= 0 && !onDuty) arrow = true;
        const p = team.players[n === 0 ? team.selected : team.h2.selected];
        const x = Math.round(p.px + (p.x - p.px) * alpha) - camX;
        const y = Math.round(p.py + (p.y - p.py) * alpha) - camY;
        const bob = (Math.floor(time * 4) & 1);
        const M = SPR.MARKER;
        const top = y - KIT.cell[p.sheet] - 6 - bob - p.jump;      // just above the head
        const white = coop ? n === 0 : hs >= 0 ? t === hs : t === 0;
        const tint = white && !(t === proSide && t === hs && p.idx === proSlot) ? C.WHITE : C.YELLOW;
        r.add(M[0], M[1], 7, 5, x - 3, top, 7, 5, C.INK, 1);
        r.add(M[0], M[1], 7, 5, x - 3, top - 1, 7, 5, tint, 1);
        if (coop) glyph(r, 49 + n, x + 5, top - 3, tint, 1);        // '1' / '2' beside it
        if (m.stamina && !onDuty) staminaBar(r, p, x, top - 6);
        if (p.charging) {
          const w = Math.round(12 * p.charge);
          rect(r, x - 7, y + 3, 14, 4, C.INK, 1);
          rect(r, x - 6, y + 4, w, 2, p.charge > 0.8 ? C.RED : p.charge > 0.45 ? C.ORANGE : C.YELLOW, 1);
        }
      }
    }
    if (arrow) edgeArrow(r, m, scene);
    // the pro's tick (setProMark) while the selection is on a mate (never in a shoot-out or a
    // penalty's set piece, where only the man on duty is marked)
    if (proSide >= 0 && proSide === hs && !onDuty) {
      const team = m.teams[proSide], p = team.players[proSlot];
      if (team.ctrl !== null && team.lock < 0 && team.selected !== proSlot && !p.off) {
        // (5, 3 and 1 px wide, close over his head: lower than the selection marker, which has
        // the stamina bar above it)
        const x = Math.round(p.px + (p.x - p.px) * alpha) - camX;
        const top = Math.round(p.py + (p.y - p.py) * alpha) - camY - KIT.cell[p.sheet] - 1 - p.jump;
        rect(r, x - 1, top + 1, 5, 1, C.INK, 1); rect(r, x, top + 2, 3, 1, C.INK, 1); rect(r, x + 1, top + 3, 1, 1, C.INK, 1);
        rect(r, x - 2, top, 5, 1, C.YELLOW, 1); rect(r, x - 1, top + 1, 3, 1, C.YELLOW, 1); rect(r, x, top + 2, 1, 1, C.YELLOW, 1);
      }
    }
  }

  // Scoreboard: a small plate, top centre.
  panel(r, 103, 1, 114, 24);
  scoreLine(r, m, 4, 1);
  const shootout = pensOn || (m.state === ST.FULLTIME && m.pensDue);
  if (shootout) {
    labelC(r, 'PENALTIES', VIEW_W / 2, 14, C.YELLOW, 1);
    drawPensHud(r, m, scene, info);
    return;
  }
  const low = m.time <= 10 && m.state === ST.PLAY && (Math.floor(time * 4) & 1) === 0;
  clock(r, m, VIEW_W / 2, 14, low ? C.RED : C.CHALK);
  label(r, m.half === 1 ? '1ST' : '2ND', VIEW_W / 2 - 40, 14, C.STEEL, 1);
  if (penOn) { drawPenaltyHud(r, m, scene, info); return; }

  // Big centre calls.
  if (m.state === ST.KICKOFF && m.stateT < 1.25) {
    labelC(r, m.half === 2 && m.time === m.halfSeconds ? 'SECOND HALF' : 'KICK OFF', VIEW_W / 2, 58, C.WHITE, 2);
    if (teamHint !== 0 && m.time === m.halfSeconds) labelC(r, TEAM_HINT[teamHint], VIEW_W / 2, 78, C.CHALK, 1);
  } else if (m.state === ST.GOAL) {
    const blink = Math.floor(time * 8) & 1;
    labelC(r, 'GOAL!', VIEW_W / 2, 52, blink ? C.YELLOW : C.WHITE, 3);
    if (m.lastGoalTeam >= 0) {
      labelC(r, info[m.lastGoalTeam].name, VIEW_W / 2, 80, info[m.lastGoalTeam].chip, 1);
      scorerLine(r, m, 90);
    }
  } else if (m.state === ST.HALFTIME) {
    panel(r, 80, 54, 160, 46);
    hitKey(80, 54, 160, 46, UI_OK);           // a tap on the panel goes on, as ENTER
    labelC(r, 'HALF TIME', VIEW_W / 2, 60, C.WHITE, 2);
    scoreLine(r, m, 82, 1);
  } else if (m.state === ST.DEAD && m.restart.kind === 2) {
    labelC(r, 'PENALTY', VIEW_W / 2, 58, C.WHITE, 2);
  }
  const tn = m.tactics !== null && tacticNote(r, m, info);
  let ny = tn ? 37 : 28;
  if (m.bench !== null && subNote(r, m, info, ny)) ny += 9;
  if (m.state === ST.DEAD && m.restart.kind === 1) freeKickCall(r, m, ny);
}

// fouls: a free kick (ST.DEAD with m.restart.kind 1, from the foul to the kick; docs/specs/
// prio-3-free-kicks.md), under the scoreboard and any tactic / sub note (y), clear of the taker's
// marker at the ball: FREE KICK, big, through the set-up; once it can be taken (FOUL.fkReady) a
// short line, with what he can do when a human has the ball (his selected player, P1's or P2's).
// (From the state, its time and the ball's owner: the online guest has them all from the snapshot.)
const FK_CALL = 'FREE KICK', FK_HINT = 'FREE KICK - PASS OR SHOOT';
function freeKickCall(r, m, y) {
  if (m.stateT < FOUL.fkReady) { labelC(r, FK_CALL, VIEW_W / 2, y + 1, C.WHITE, 2); return; }
  const o = m.ball.owner;
  let human = false;
  if (o !== null) {
    const t = o.team;
    human = (t.ctrl !== null && t.lock < 0 && t.players[t.selected] === o) || (t.ctrl !== null && t.lock === o.idx) ||
      (t.h2.ctrl !== null && t.players[t.h2.selected] === o);
  }
  labelC(r, human ? FK_HINT : FK_CALL, VIEW_W / 2, y + 1, C.WHITE, 1);
}

// ---- 50-50 feedback (src/possession.js; docs/specs/prio-1-ui.md item 3) -------------------------
// For POSS.show s after a contested or loose ball is won: a plate top left (clear of the
// scoreboard at 103..217 and the touch pause button right of it) with a bar in the winner's team
// colour, "<TEAM> BALL" and his name (m.pname; the team alone without names) in that colour; and
// for POSS.ring s a ring of pixels round his feet in the team colour, widening as it fades out.
// The ring's pixel offsets, prebuilt for every size it takes (rx 6..11, ry 2..4): the loop that
// draws it adds small integers only (this code runs a second at a time, often before the engine
// has optimised it, and there every fractional product would be boxed).
const RING_N = 24, RING_RX0 = 6, RING_NRX = 6, RING_RY0 = 2, RING_NRY = 3;
const RING_DX = new Int8Array(RING_NRX * RING_NRY * RING_N), RING_DY = new Int8Array(RING_NRX * RING_NRY * RING_N);
for (let a = 0; a < RING_NRX; a++) {
  for (let c = 0; c < RING_NRY; c++) {
    for (let i = 0; i < RING_N; i++) {
      const j = (a * RING_NRY + c) * RING_N + i, th = i * 2 * Math.PI / RING_N;
      RING_DX[j] = Math.round(Math.cos(th) * (RING_RX0 + a)); RING_DY[j] = Math.round(Math.sin(th) * (RING_RY0 + c));
    }
  }
}
// per tick of the ring (POSS.ring s): rx (6..11) and ry (2..4) widening as it fades, and whether it
// shows (it blinks, 3 ticks on and 3 off, in its second half)
const RING_AT = new Int8Array(POSS_RING_T * 3);
for (let e = 0; e < POSS_RING_T; e++) {
  const k = e / POSS_RING_T;
  RING_AT[e * 3] = 6 + Math.round(5 * k); RING_AT[e * 3 + 1] = 2 + Math.round(2 * k);
  RING_AT[e * 3 + 2] = ((Math.floor(e / 3) & 1) === 0 || k < 0.5) ? 1 : 0;
}
const PO_X = 4, PO_Y = 3;
// A player's feet on screen (interpolated, whole pixels) into FEET. Its own small one-path function,
// called by drawPossession on every frame (for nobody's ring too, on the first player), so the engine
// optimises it early: the fractional sums stay out of the code that runs only a second at a time
// (unoptimised there, each would be boxed).
const FEET = new Int32Array(2);
function feetAt(p, scene) {
  const alpha = scene.alpha;
  FEET[0] = Math.round(p.px + (p.x - p.px) * alpha) - scene.camX;
  FEET[1] = Math.round(p.py + (p.y - p.py) * alpha) - scene.camY;
}
export function drawPossession(r, m, scene, pt) {
  const p = pt.who;
  feetAt(p !== null ? p : m.players[0], scene);
  if (p === null) return;
  const info = m.info || TEAM_INFO, t = p.team.idx, tint = info[t].chip, el = pt.el;
  // the ring, under everything else of the HUD's (drawn first); its size and blink per tick from
  // RING_AT (whole numbers only: see the ring table above)
  if (el >= 0 && el < POSS_RING_T && !p.off) {
    const x = FEET[0], y = FEET[1];
    const rx = RING_AT[el * 3], ry = RING_AT[el * 3 + 1];
    if (RING_AT[el * 3 + 2] !== 0) {
      const j0 = ((rx - RING_RX0) * RING_NRY + (ry - RING_RY0)) * RING_N;
      for (let i = 0; i < RING_N; i++) {
        const px = x + RING_DX[j0 + i], py = y + RING_DY[j0 + i];
        rect(r, px, py + 1, 2, 1, C.INK, 1);
        rect(r, px, py, 2, 1, tint, 1);
      }
    }
    logMark(x - rx, y - ry, 2 * rx + 2, 2 * ry + 2, 'poss-ring');
  }
  // the plate
  const tn = info[t].name, pn = m.pname;
  const name = pn !== null && pn !== undefined && typeof pn[p.gi] === 'string' && pn[p.gi].length > 0 ? pn[p.gi] : '';
  let n = tn.length + 5;
  const nn = name.length > 14 ? 14 : name.length;
  if (nn > n) n = nn;
  const w = n * 6 + 12, h = name ? 22 : 13;
  panel(r, PO_X, PO_Y, w, h);
  rect(r, PO_X + 1, PO_Y + 1, 3, h - 2, tint, 1);
  label(r, tn, PO_X + 7, PO_Y + 3, tint, 1);
  label(r, 'BALL', PO_X + 7 + (tn.length + 1) * 6, PO_Y + 3, C.WHITE, 1);
  if (name) labelFit(r, name, PO_X + 7, PO_Y + 12, 14 * 6, tint, 0);
}

// ---- the keeper's distribution (sim/ai.js keeperPlan; docs/specs/prio-1-ui.md item 5) ------------
// While a keeper holds the ball in live play: a dotted line marching from his feet to his planned
// receiver's (p.ai.passTo; with no one, 44 px up the pitch: he will hoof it), an arrowhead at the
// receiver, CHALK over an ink shadow; and under him a power bar like the shot's charge bar that
// fills as he gets ready (ai.holdT over MATCH.keeperHold) up to the strength of that pass (the
// engine's pass speed for the distance, over KICK.passMax; a hoof KP_HOOF). After the release
// (src/possession.js trackKeeper) the bar shows the ball's real speed for KEEPER_HUD.rel s.
const KP_HOOF = 190, KP_GAP = 4;
// keeperBar's fill and full strength (0..1) go in KB (a fractional argument is boxed per call)
const KB = new Float64Array(2);
function keeperBar(r, x, y) {
  const w = Math.round(12 * KB[0]) | 0, full = KB[1];
  rect(r, x - 7, y + 3, 14, 4, C.INK, 1);
  if (w > 0) rect(r, x - 6, y + 4, w, 2, full > 0.8 ? C.RED : full > 0.45 ? C.ORANGE : C.YELLOW, 1);
  logMark(x - 6, y + 4, w, 2, 'keeper-power');
}
export function drawKeeper(r, m, scene, kw) {
  const camX = scene.camX, camY = scene.camY, alpha = scene.alpha;
  if (m.state === ST.PLAY) {
    for (let t = 0; t < 2; t++) {
      const k = m.teams[t].players[0];
      if (m.ball.owner !== k || !k.holding || k.off) continue;
      const q = k.ai.passTo;
      const kx = (Math.round(k.px + (k.x - k.px) * alpha) - camX) | 0, ky = (Math.round(k.py + (k.y - k.py) * alpha) - camY) | 0;
      let tx = kx + m.teams[t].side * 44, ty = ky, f = KP_HOOF / KICK.passMax;
      if (q !== null) {
        tx = (Math.round(q.px + (q.x - q.px) * alpha) - camX) | 0; ty = (Math.round(q.py + (q.y - q.py) * alpha) - camY) | 0;
        const d = Math.sqrt((q.x - k.x) * (q.x - k.x) + (q.y - k.y) * (q.y - k.y));
        let spd = KICK.passBase + KICK.passPerPx * d;
        spd = spd < KICK.passMin ? KICK.passMin : spd > KICK.passMax ? KICK.passMax : spd;
        if (d > KICK.passLoftDist) spd *= 0.92;
        f = spd / KICK.passMax;
      }
      // the line, marching toward the receiver, and the head
      const dx = tx - kx, dy = ty - ky, d = Math.sqrt(dx * dx + dy * dy);
      if (d >= 12) {
        const ux = dx / d, uy = dy / d;
        const ph = Math.floor(scene.clock * 12) % KP_GAP;
        for (let s = 7 + ph; s < d - 7; s += KP_GAP) {
          const px = Math.round(kx + ux * s) | 0, py = Math.round(ky + uy * s) | 0;
          rect(r, px, py + 1, 1, 1, C.INK, 1);
          rect(r, px, py, 1, 1, C.CHALK, 1);
        }
        const hx = Math.round(kx + ux * (d - 4)) | 0, hy = Math.round(ky + uy * (d - 4)) | 0;
        const sx = ux > 0.38 ? 1 : ux < -0.38 ? -1 : 0, sy = uy > 0.38 ? 1 : uy < -0.38 ? -1 : 0;
        arrowHead(r, hx, hy + 1, sx, sy, C.INK);
        arrowHead(r, hx, hy, sx, sy, C.WHITE);
        logMark(hx, hy, 1, 1, 'keeper-arrow');
      }
      let g = k.ai.holdT / MATCH.keeperHold;
      g = g < 0 ? 0 : g > 1 ? 1 : g;
      KB[0] = f * g; KB[1] = f;
      keeperBar(r, kx, ky);
    }
  }
  const kr = kw.rel;
  if (kr !== null && !kr.off) {
    const x = (Math.round(kr.px + (kr.x - kr.px) * alpha) - camX) | 0, y = (Math.round(kr.py + (kr.y - kr.py) * alpha) - camY) | 0;
    KB[0] = kw.s[0]; KB[1] = kw.s[0];
    keeperBar(r, x, y);
  }
}

// fatigue (m.stamina): the selected player's stamina, a 9 x 4 bar over his marker (its top-left at
// x - 4, y): 7 px of fill from STAMINA.floor (empty) to 1 (full), G5 / YELLOW / ORANGE as it runs
// down, the rest SLATE.
function staminaBar(r, p, x, y) {
  let k = (p.sta - STAMINA.floor) / (1 - STAMINA.floor);
  k = k < 0 ? 0 : k > 1 ? 1 : k;
  const w = Math.round(7 * k);
  logGfx(x - 4, y, 9, 4, 'stamina');
  rect(r, x - 4, y, 9, 4, C.INK, 1);
  rect(r, x - 3, y + 1, 7, 2, C.SLATE, 1);
  if (w > 0) rect(r, x - 3, y + 1, w, 2, k > 0.6 ? C.G5 : k > 0.3 ? C.YELLOW : C.ORANGE, 1);
  if (LOG !== null) LOG.push({ k: 'g', s: 'stamina-fill', x: x - 3, y: y + 1, w, h: 2 });
}

// in-match tactics (m.tactics): "<TEAM> GO <TACTIC>" under the scoreboard for TACTIC.noteTicks after
// a change (the CPU's, or the human's from the pause menu), while the match is on. True if drawn.
function tacticNote(r, m, info) {
  const nt = m.tactics.note, t = nt[0];
  if (t < 0 || m.tick - nt[2] >= TACTIC.noteTicks || m.state === ST.FULLTIME || m.state === ST.HALFTIME) return false;
  const k = nt[1], name = info[t].name, tn = TACTIC_NAMES[k];
  const x = Math.round(VIEW_W / 2 - (name.length + 4 + tn.length) * 3);
  label(r, name, x, 28, info[t].chip, 1);
  label(r, 'GO', x + (name.length + 1) * 6, 28, C.WHITE, 1);
  label(r, tn, x + (name.length + 4) * 6, 28, TACTIC_TINT[k], 1);
  return true;
}

// substitutions (m.bench): "<TEAM> SUB: J. SMITH ON, K. JONES OFF" (the call prebuilt at kick-off,
// bench.calls) under the scoreboard for SUBS.noteTicks after a sub, at y (below a tactic note). True if drawn.
function subNote(r, m, info, y) {
  const b = m.bench, nt = b.note, t = nt[0];
  if (t < 0 || m.tick - nt[3] >= SUBS.noteTicks || m.state === ST.FULLTIME) return false;
  const call = b.calls[(nt[1] - 10) * NPERS + nt[2]];
  if (typeof call !== 'string') return false;
  const name = info[t].name, n = name.length + 1 + call.length;
  const x = Math.max(4, Math.round(VIEW_W / 2 - n * 3));
  label(r, name, x, y, info[t].chip, 1);
  labelFit(r, call, x + (name.length + 1) * 6, y, VIEW_W - 4 - (x + (name.length + 1) * 6), C.WHITE, 0);
  return true;
}

// ---- goal replay HUD ----------------------------------------------------------
// While a goal replay plays (src/replay.js, src/main.js): the scoreboard plate with the match's
// score and clock as they are now, and top left a plate with the REPLAY tag (its red dot blinks;
// SLOW beside it in the slow-motion part) over a slim progress bar. No markers, no ticker, no
// centre calls. rp: the replay (progress 0..1, part 0 real speed / 1 slow motion).
// Bottom centre, the skip hint over a bar that fills while it is held (skip: main.js skipHud
// { hint: one of the SKIP_ strings, fill 0..1 }; null on the online guest, who cannot skip).
const RP_X = 4, RP_Y = 3, RP_W = 84, RP_H = 22, RP_BAR = RP_W - 10;
export const SKIP_KB = 'HOLD ENTER - SKIP';            // the keyboard, 1 player
export const SKIP_KB2 = 'HOLD SPACE OR ENTER - SKIP';  // the keyboard, 2 players (VERSUS, co-op)
export const SKIP_PAD = 'HOLD A - SKIP';               // a pad was used last
export const SKIP_TOUCH = 'HOLD TO SKIP';              // touch was used last
const SK_H = 20, SK_Y = VIEW_H - 3 - SK_H;
export function drawReplayHud(r, m, scene, rp, skip) {
  panel(r, 103, 1, 114, 24);
  scoreLine(r, m, 4, 1);
  clock(r, m, VIEW_W / 2, 14, C.CHALK);
  label(r, m.half === 1 ? '1ST' : '2ND', VIEW_W / 2 - 40, 14, C.STEEL, 1);
  panel(r, RP_X, RP_Y, RP_W, RP_H);
  logGfx(RP_X + 5, RP_Y + 5, 5, 5, 'dot');
  if ((Math.floor(scene.clock * 2.5) & 1) === 0) {
    rect(r, RP_X + 6, RP_Y + 5, 3, 1, C.RED, 1); rect(r, RP_X + 5, RP_Y + 6, 5, 3, C.RED, 1); rect(r, RP_X + 6, RP_Y + 9, 3, 1, C.RED, 1);
  }
  label(r, 'REPLAY', RP_X + 14, RP_Y + 4, C.WHITE, 1);
  if (rp.part === 1) label(r, 'SLOW', RP_X + 56, RP_Y + 4, C.SKY, 1);
  const bx = RP_X + 5, by = RP_Y + 15;
  logGfx(bx, by, RP_BAR, 3, 'bar');
  rect(r, bx, by, RP_BAR, 3, C.SLATE, 1);
  const w = Math.round(RP_BAR * rp.progress);
  if (w > 0) rect(r, bx, by, w < RP_BAR ? w : RP_BAR, 3, rp.part === 1 ? C.SKY : C.YELLOW, 1);
  if (skip === null) return;
  const s = skip.hint, tw = s.length * 6, pw = tw + 10, px = (VIEW_W - pw) >> 1;
  panel(r, px, SK_Y, pw, SK_H);
  label(r, s, px + 5, SK_Y + 4, C.CHALK, 1);
  const hx = px + 5, hy = SK_Y + 14;
  logGfx(hx, hy, tw, 3, 'bar');
  rect(r, hx, hy, tw, 3, C.SLATE, 1);
  const hw = Math.round(tw * skip.fill);
  if (hw > 0) rect(r, hx, hy, hw < tw ? hw : tw, 3, C.WHITE, 1);
}

// One shoot-out dot, 5 x 5: v 1 scored (G5), 0 missed (RED), -1 still to take (hollow).
function penDot(r, x, y, v) {
  logGfx(x, y, 5, 5, 'dot');
  const t = v > 0 ? C.G5 : v === 0 ? C.RED : C.STEEL;
  rect(r, x + 1, y, 3, 1, t, 1); rect(r, x, y + 1, 5, 3, t, 1); rect(r, x + 1, y + 4, 3, 1, t, 1);
  if (v < 0) rect(r, x + 1, y + 1, 3, 3, C.INK, 1);
}

// The shoot-out HUD (ST.PENS, and FULLTIME with the shoot-out due): the tally under the plate,
// the big calls, the taker line and the hints, the human taker's aim mark. Allocation-free:
// names come from m.info / m.pname, 'KICK n' and the hints are prebuilt. (The clock is read
// here, not passed in: a fractional argument to a call that is not inlined is boxed.)
function drawPensHud(r, m, scene, info) {
  const pk = m.pk, pensOn = m.state === ST.PENS, cx = VIEW_W / 2;
  // tally: a row per team, a dot per kick (the five regulation kicks, or the latest five)
  panel(r, 103, 26, 114, 22);
  if (pk !== null) {
    const rounds = pk.taken[0] > pk.taken[1] ? pk.taken[0] : pk.taken[1];
    const k0 = rounds > 5 ? rounds - 5 : 0;
    for (let t = 0; t < 2; t++) {
      const y = 29 + t * 9;
      labelFit(r, info[t].name, 107, y, 36, info[t].chip, 0);
      for (let i = 0; i < 5; i++) penDot(r, 147 + i * 8, y + 1, penAt(pk, t, k0 + i));
      num(r, m.pensScore[t], 213, y, C.WHITE, 1, 1);
    }
  }
  // big calls
  if (!pensOn || (pk.n === 0 && pk.phase === PK.SETUP)) {
    labelC(r, 'PENALTIES', cx, 58, C.WHITE, 2);
  } else if (pk.phase === PK.RESULT) {
    if (pk.scored) labelC(r, 'GOAL!', cx, 52, (Math.floor(scene.clock * 8) & 1) ? C.YELLOW : C.WHITE, 3);
    else labelC(r, pk.saved ? 'SAVED!' : 'MISSED!', cx, 56, pk.saved ? C.SKY : C.SALMON, 2);
  }
  if (!pensOn) return;
  // the human taker's aim on the goal line
  if (pk.humanT && pk.phase === PK.AIM) aimMark(r, m, scene);
  // the taker, and the hints for the humans
  if (pk.phase === PK.SETUP || pk.phase === PK.AIM) {
    const tk = pk.taker, pn = m.pname, k = pk.taken[pk.kt];
    takerPlate(r, m, info, pn && typeof pn[tk.gi] === 'string' && pn[tk.gi].length ? pn[tk.gi] : KICK_STR[k < PK_HIST ? k : PK_HIST - 1]);
  }
}

// A penalty in a match (fouls, ST.PENALTY; src/sim/pens.js startPenalty): the scoreboard and the
// stopped clock as ever (drawHud), PENALTY while the players are placed, then the shoot-out's aim
// mark (on the goal it is taken at) and its taker line and hints. Allocation-free as the above.
function drawPenaltyHud(r, m, scene, info) {
  const pk = m.pk, tk = pk.taker, pn = m.pname;
  if (pk.phase === PK.SETUP) labelC(r, 'PENALTY', VIEW_W / 2, 58, C.WHITE, 2);
  else if (pk.humanT && pk.phase === PK.AIM) aimMark(r, m, scene);
  takerPlate(r, m, info, pn && typeof pn[tk.gi] === 'string' && pn[tk.gi].length ? pn[tk.gi] : 'PENALTY');
}

// The human taker's aim on the goal line of the goal the kick is at (m.pk.end).
// (exported: Moments draws it over its own HUD)
export function aimMark(r, m, scene) {
  const pk = m.pk;
  const ax = (pk.end > 0 ? FIELD.x1 : FIELD.x0) - scene.camX;
  const ay = Math.round(FIELD.cy + pk.aimY * (GOAL.half - KICK.cornerInset)) - scene.camY;
  logGfx(ax - 2, ay - 2, 5, 5, 'aim');
  rect(r, ax - 2, ay - 2, 5, 5, C.INK, 1);
  rect(r, ax - 1, ay - 1, 3, 3, C.YELLOW, 1);
}

// The taker line (his side's name, then nm: his name or a stand-in) and under it the hints for
// the humans on duty, on a dark plate (they can sit over the stand).
function takerPlate(r, m, info, nm) {
  const pk = m.pk, t = pk.kt, tn = info[t].name, cx = VIEW_W / 2;
  let n = nm.length;
  if (n > 24) n = 24;
  const x = Math.round(cx - (tn.length + 2 + n) * 3);
  // co-op: the hint names the human on duty
  const ht = m.teams[t].h2.ctrl !== null ? HINT_TAKER_P[pk.whoT] : HINT_TAKER;
  const hk = m.teams[1 - t].h2.ctrl !== null ? HINT_KEEPER_P[pk.whoK] : HINT_KEEPER;
  let w = (tn.length + 2 + n) * 6, h = 13;
  if (pk.humanT) { h += 10; if (w < ht.length * 6) w = ht.length * 6; }
  if (pk.humanK) { h += 10; if (w < hk.length * 6) w = hk.length * 6; }
  panel(r, cx - (w >> 1) - 6, 145, w + 12, h);
  label(r, tn, x, 148, info[t].chip, 1);
  labelFit(r, nm, x + (tn.length + 2) * 6, 148, n * 6, C.WHITE, 0);
  let y = 159;
  if (pk.humanT) { labelC(r, ht, cx, y, C.PALE, 1); y += 10; }
  if (pk.humanK) labelC(r, hk, cx, y, C.PALE, 1);
}
function penAt(pk, t, k) { return k < PK_HIST ? pk.hist[t * PK_HIST + k] : -1; }

// ---- result screen ----------------------------------------------------------
// Career (mode 'career'): the verdict is from `side`'s view (0 or 1). In every mode, when the
// score is level and pens0 / pens1 are a decided shoot-out (both >= 0, not equal) the panel
// shows PENALTIES and the shoot-out instead of DRAW: career / 1P YOU WIN 4-3 / YOU LOSE 3-4
// (1P's human is side 0; co-op ('coop') reads as 1P); 2P <NAME> WIN 4-3 (mirror match P1 WINS / P2 WINS), the score from
// the winner's side, at scale 1 when scale 2 would not fit the panel. Career: one prompt.
// page 0 is the result, page 1 the match stats (st: src/stats.js after finish(), or null
// when the STATS PAGE setting is OFF: no page 1 and no hint). cont (a SUMMER CUP match): the
// verdict as its mode, the one career prompt ENTER - CONTINUE (no rematch). Online (mode 'online'
// on the host, 'guest' on the guest): versus reads as 2P (<NAME> WIN!), co-op (team 0 has a second
// human, m.teams[0].h2) as 1P (YOU WIN! / YOU LOSE), with the online prompts.
export function drawResult(r, m, mode, scene, side, pens0, pens1, page, st, cont) {
  const time = scene.clock;
  const info = m.info || TEAM_INFO;
  const cx = VIEW_W / 2;
  const stats = st && st.ready ? st : null;
  panel(r, 62, 28, 196, stats ? 134 : 124);     // 10 px more for the LEFT/RIGHT hint
  if (stats && page === 1) {
    drawStatsPage(r, m, mode, stats, time, cont === true);
    return;
  }
  labelC(r, 'FULL TIME', cx, 36, C.WHITE, 2);
  scoreLine(r, m, 60, 1);
  const a = m.score[0], b = m.score[1];
  const shot = a === b && pens0 >= 0 && pens1 >= 0 && pens0 !== pens1;
  const coop = m.teams[0].h2.ctrl !== null;
  const versus = mode === '2p' || ((mode === 'online' || mode === 'guest') && !coop);
  if (shot) {
    labelC(r, 'PENALTIES', cx, 71, C.CHALK, 1);
    if (versus) {
      const w = pens0 > pens1 ? 0 : 1, tint = info[w].chip;
      const mirror = info[0].name === info[1].name;
      pensVerdict(r, mirror ? (w ? 'P2' : 'P1') : info[w].name, mirror ? 'WINS' : 'WIN',
        w ? pens1 : pens0, w ? pens0 : pens1, tint);
    } else {
      const s = mode === 'career' && side === 1 ? 1 : 0;
      const pm = s === 0 ? pens0 : pens1, pt = s === 0 ? pens1 : pens0;
      const win = pm > pt;
      pensVerdict(r, '', win ? 'YOU WIN' : 'YOU LOSE', pm, pt, win ? C.YELLOW : C.SALMON);
    }
  } else if (mode === 'career') {
    const s = side === 1 ? 1 : 0;
    const mine = m.score[s], theirs = m.score[1 - s];
    if (mine === theirs) labelC(r, 'DRAW', cx, 76, C.CHALK, 2);
    else if (mine > theirs) labelC(r, 'YOU WIN!', cx, 76, C.YELLOW, 2);
    else labelC(r, 'YOU LOSE', cx, 76, C.SALMON, 2);
  } else if (a === b) labelC(r, 'DRAW', cx, 76, C.CHALK, 2);
  else if (mode === '1p' || mode === 'coop' || coop) labelC(r, a > b ? 'YOU WIN!' : 'YOU LOSE', cx, 76, a > b ? C.YELLOW : C.SALMON, 2);
  else {
    // "<NAME> WIN!" drawn in two parts, laid out exactly as labelC would the joined string.
    // Mirror match (same club both sides): the code can't tell them apart, so say P1 / P2.
    const w = a > b ? 0 : 1, tint = info[w].chip;
    const mirror = info[0].name === info[1].name;
    const nm = mirror ? (w ? 'P2' : 'P1') : info[w].name, word = mirror ? 'WINS!' : 'WIN!';
    const x = Math.round(cx - (nm.length + 1 + word.length) * 6);
    label(r, nm, x, 76, tint, 2);
    label(r, word, x + (nm.length + 1) * 12, 76, tint, 2);
  }
  // stats
  labelC(r, 'SHOTS', cx, 102, C.STEEL, 1);
  num(r, m.shots[0], cx - 30, 102, C.CHALK, 1, 1);
  num(r, m.shots[1], cx + 30 + (m.shots[1] > 9 ? 12 : 6), 102, C.CHALK, 1, 1);
  labelC(r, 'SAVES', cx, 112, C.STEEL, 1);
  num(r, m.saves[0], cx - 30, 112, C.CHALK, 1, 1);
  num(r, m.saves[1], cx + 30 + (m.saves[1] > 9 ? 12 : 6), 112, C.CHALK, 1, 1);
  if (mode === 'career' || cont === true) {
    if (Math.floor(time * 2) & 1) labelC(r, 'ENTER - CONTINUE', cx, 132, C.WHITE, 1);
    hitKeyC('ENTER - CONTINUE', cx, 132, UI_OK);
  } else if (mode === 'guest') {
    // ONLINE, the guest: the host chooses the rematch (src/online/)
    labelC(r, 'THE HOST CHOOSES A REMATCH', cx, 128, C.CHALK, 1);
    labelC(r, 'ESC - LEAVE', cx, 139, C.STEEL, 1);
    hitKeyC('ESC - LEAVE', cx, 139, HIT_ESC);
  } else if (mode === 'online') {
    if (Math.floor(time * 2) & 1) labelC(r, 'ENTER - REMATCH', cx, 128, C.WHITE, 1);
    labelC(r, 'ESC - LEAVE', cx, 139, C.STEEL, 1);
    hitKeyC('ENTER - REMATCH', cx, 128, UI_OK);
    hitKeyC('ESC - LEAVE', cx, 139, HIT_ESC);
  } else {
    if (Math.floor(time * 2) & 1) labelC(r, 'ENTER - REMATCH', cx, 128, C.WHITE, 1);
    labelC(r, 'ESC - TITLE', cx, 139, C.STEEL, 1);
    hitKeyC('ENTER - REMATCH', cx, 128, UI_OK);
    hitKeyC('ESC - TITLE', cx, 139, HIT_ESC);
  }
  if (stats) { labelC(r, 'LEFT/RIGHT - STATS', cx, 151, C.SLATE, 1); hitKeyC('LEFT/RIGHT - STATS', cx, 151, UI_RIGHT); }
}

// "[NAME ]WORD pm-pt" centred under PENALTIES: scale 2 at y 82, or scale 1 at y 86 when it
// would not fit the 196 px result panel.
function pensVerdict(r, nm, word, pm, pt, tint) {
  const dm = numDigits(pm), dt = numDigits(pt);
  const n = (nm ? nm.length + 1 : 0) + word.length + 1 + dm + 1 + dt;
  const sc = n * 12 <= 188 ? 2 : 1, cw = 6 * sc, y = sc === 2 ? 82 : 86;
  let x = Math.round(VIEW_W / 2 - n * cw / 2);
  if (nm) { label(r, nm, x, y, tint, sc); x += (nm.length + 1) * cw; }
  label(r, word, x, y, tint, sc);
  const xe = x + (word.length + 1 + dm) * cw;
  num(r, pm, xe, y, tint, sc, 1);
  glyph(r, 45, xe, y, tint, sc);
  num(r, pt, xe + cw + dt * cw, y, tint, sc, 1);
}

// Left-aligned integer starting at x. Returns the right edge.
function numL(r, v, x, y, tint) {
  const n = numDigits(v);
  num(r, v, x + n * 6, y, tint, 1, 1);
  return x + n * 6;
}
// "v%" or "ok/att pct%" laid out from x (align 0) or ending at x (align 2). Returns nothing.
function pctCell(r, v, x, y, tint, align) {
  if (align === 2) x -= (numDigits(v) + 1) * 6;
  x = numL(r, v, x, y, tint);
  glyph(r, 37, x, y, tint, 1);
}
function passCell(r, ok, att, x, y, tint, align) {
  const pct = att > 0 ? Math.round(100 * ok / att) : 0;
  if (align === 2) x -= (numDigits(ok) + 1 + numDigits(att) + 1 + numDigits(pct) + 1) * 6;
  x = numL(r, ok, x, y, tint);
  glyph(r, 47, x, y, C.STEEL, 1);
  x = numL(r, att, x + 6, y, tint);
  pctCell(r, pct, x + 6, y, C.STEEL, 0);
}

const STAT_ROWS = ['POSSESSION', 'SHOTS', 'ON TARGET', 'SAVES', 'PASSES', 'TACKLES', 'INTERCEPTIONS', 'FOULS'];
const NO_NAME = ['NO. 1', 'NO. 2', 'NO. 3', 'NO. 4', 'NO. 5'];

// Page 1 of the result panel: both teams' numbers either side of the row names, then the
// player of the match. Allocation-free (prebuilt strings and digit drawing only). A match with
// fouls on (m.fouls) has an eighth row, FOULS (the fouls each side gave away), and the rows
// below sit a little tighter to make room.
function drawStatsPage(r, m, mode, st, time, cont) {
  const info = m.info || TEAM_INFO, cx = VIEW_W / 2;
  const L = 70, R = 250, f = m.fouls, nr = f !== null ? 8 : 7;
  const y0 = f !== null ? 45 : 46, yl = f !== null ? 118 : 110, yp = f !== null ? 121 : 114;
  const yn = f !== null ? 130 : 124, yc = f !== null ? 141 : 139;
  label(r, info[0].name, L, 33, info[0].chip, 1);
  labelC(r, 'MATCH STATS', cx, 33, C.WHITE, 1);
  labelR(r, info[1].name, R, 33, info[1].chip);
  hline(r, 66, 43, 188, C.NAVY);
  for (let i = 0; i < nr; i++) {
    const y = y0 + i * 9;
    labelC(r, STAT_ROWS[i], cx, y, C.STEEL, 1);
    let a = 0, b = 0;
    if (i === 0) { a = st.pct[0]; b = st.pct[1]; }
    else if (i === 1) { a = m.shots[0]; b = m.shots[1]; }
    else if (i === 2) { a = st.onTarget[0]; b = st.onTarget[1]; }
    else if (i === 3) { a = m.saves[0]; b = m.saves[1]; }
    else if (i === 4) { a = st.passOk[0]; b = st.passOk[1]; }
    else if (i === 5) { a = st.tackles[0]; b = st.tackles[1]; }
    else if (i === 6) { a = st.intercepts[0]; b = st.intercepts[1]; }
    else { a = f[0]; b = f[1]; }
    const ta = a > b ? C.WHITE : C.CHALK, tb = b > a ? C.WHITE : C.CHALK;
    if (i === 0) { pctCell(r, a, L, y, ta, 0); pctCell(r, b, R, y, tb, 2); }
    else if (i === 4) { passCell(r, a, st.passes[0], L, y, ta, 0); passCell(r, b, st.passes[1], R, y, tb, 2); }
    else { numL(r, a, L, y, ta); num(r, b, R, y, tb, 1, 1); }
  }
  hline(r, 66, yl, 188, C.NAVY);
  labelC(r, 'PLAYER OF THE MATCH', cx, yp, C.STEEL, 1);
  const gi = st.potm;
  if (gi >= 0 && gi < 10) {
    const t = st.potmTeam, pn = m.pname;
    let nm = st.potmName ? st.potmName : pn && typeof pn[gi] === 'string' && pn[gi].length ? pn[gi] : NO_NAME[gi % 5];
    let n = nm.length;
    if (n > 18) n = 18;
    const code = info[t].name, rl = st.potmRating >= 100 ? 4 : 3;
    const w = (n + 2 + code.length + 2 + rl) * 6, x = Math.round(cx - w / 2);
    labelFit(r, nm, x, yn, n * 6, C.WHITE, 0);
    label(r, code, x + (n + 2) * 6, yn, info[t].chip, 1);
    rating(r, st.potmRating, x + w, yn, C.YELLOW, 1);
  }
  if (mode === 'career' || cont) {
    if (Math.floor(time * 2) & 1) labelC(r, 'ENTER - CONTINUE', cx, yc, C.WHITE, 1);
  } else {
    // "ENTER - REMATCH   ESC - TITLE", the first part blinking
    const x = Math.round(cx - 29 * 3);
    if (Math.floor(time * 2) & 1) label(r, 'ENTER - REMATCH', x, yc, C.WHITE, 1);
    label(r, 'ESC - TITLE', x + 18 * 6, yc, C.STEEL, 1);
  }
  labelC(r, 'LEFT/RIGHT - RESULT', cx, 151, C.SLATE, 1);
}

// "ACHIEVEMENT! <NAME>" under the result panel (s prebuilt at full time).
export function drawToast(r, s) {
  if (!s) return;
  let n = s.length;
  if (n > 50) n = 50;
  const w = n * 6 + 16, x = Math.round(VIEW_W / 2 - w / 2);
  rect(r, x - 1, 164, w + 2, 15, C.INK, 1);
  panel(r, x, 165, w, 13);
  rect(r, x + 1, 166, w - 2, 1, C.YELLOW, 1);
  labelFit(r, s, x + 8, 168, n * 6, C.YELLOW, 0);
}

// ---- title ------------------------------------------------------------------
// The rows are src/titlemenu.js TITLE_ROWS, 8 px apart in a panel laid out from their number:
// the rows, then a rule and the two help lines, all inside the panel, which is centred in the
// band between FIVES (ends at y 76) and the SOUND corner (171): TITLE_TOP..TITLE_BOT. Eight
// rows fit (the panel is 8 n + 25 px high). The row with id 'diff' shows the level, with its
// arrows outside. (The CRT corner went: T is the team key now and the scanlines are SETTINGS
// -> SCREEN EFFECTS. The line 5-A-SIDE UNDER THE LIGHTS went in 8.0, to make room for rows.)
const TITLE_TOP = 78, TITLE_BOT = 170, TITLE_PITCH = 8;
// The layout for the rows drawn now (set once, and again by setTitleRows; never per frame).
const TL = { rows: TITLE_ROWS, n: 0, diff: -1, top: 0, h: 0, y0: 0, rule: 0 };
function titleLayout(rows) {
  const n = rows.length, h = n * TITLE_PITCH + 25;
  TL.rows = rows; TL.n = n; TL.h = h;
  TL.diff = -1;
  for (let i = 0; i < n; i++) if (rows[i].id === 'diff') TL.diff = i;
  TL.top = TITLE_TOP + Math.max(0, (TITLE_BOT - TITLE_TOP - h) >> 1);
  TL.y0 = TL.top + 3;
  TL.rule = TL.y0 + n * TITLE_PITCH + 1;
}
titleLayout(TITLE_ROWS);
// Debug / tests only: draw these rows ([{ id, label }]) instead of TITLE_ROWS (null: back to
// them), to see the panel with more or fewer rows. The cursor (main.js) still walks TITLE_ROWS.
export function setTitleRows(rows) { titleLayout(rows || TITLE_ROWS); }

export function drawTitle(r, menuIndex, diffIndex, scene, muted) {
  const time = scene.clock;
  const cx = VIEW_W / 2;
  const E = SPR.EMBLEM;
  const bob = Math.round(Math.sin(time * 2.4) * 2);
  r.add(E[0], E[1], 24, 24, cx - 12, 1 + bob, 24, 24, -1, 1);
  labelC(r, 'FLOODLIGHT', cx, 27, C.CREAM, 3);
  labelC(r, 'FIVES', cx, 52, C.WHITE, 3);

  const rows = TL.rows, rule = TL.rule;
  panel(r, 46, TL.top, 228, TL.h);
  for (let i = 0; i < TL.n; i++) {
    const y = TL.y0 + i * TITLE_PITCH;
    const sel = i === menuIndex;
    hitRow(47, y - 1, 226, 8, sel, 0);
    const tint = sel ? C.WHITE : C.STEEL;
    const s = rows[i].label;
    if (i !== TL.diff) {
      labelC(r, s, cx, y, tint, 1);
      // the arrows at their old places, moved out for a label longer than TOURNAMENT
      const hw = s.length * 3;
      if (sel) { label(r, '>', cx - Math.max(42, hw + 12), y, C.YELLOW, 1); label(r, '<', cx + Math.max(36, hw + 6), y, C.YELLOW, 1); }
    } else {
      const d = LEVEL_LABEL[diffIndex];
      const w = (s.length + 2 + d.length) * 6;
      const x = Math.round(cx - w / 2);
      label(r, s, x, y, tint, 1);
      label(r, d, x + (s.length + 2) * 6, y, LEVEL_TINT[diffIndex], 1);
      if (sel) { label(r, '<', x - 12, y, C.YELLOW, 1); label(r, '>', x + w + 6, y, C.YELLOW, 1); }
    }
  }
  rect(r, 54, rule, 212, 1, C.SLATE, 1);
  if (TOUCH) {
    // the touch controls are on (src/touch.js): the same help, for thumbs
    labelC(r, 'TAP A ROW TO CHOOSE, AGAIN TO GO', cx, rule + 2, C.PALE, 1);
    labelC(r, 'PLAY: LEFT STICK - RIGHT BUTTONS', cx, rule + 11, C.PALE, 1);
  } else if (PAD) {
    // a controller is in use: its buttons (README: the gamepad's attacking and defending sets)
    labelC(r, 'STICK MOVE - A PASS - LB SWITCH', cx, rule + 2, C.PALE, 1);
    labelC(r, 'B SHOOT - RT SPRINT - X CHIP/TACKLE', cx, rule + 11, C.PALE, 1);
  } else {
    // player 1's keys (src/keys.js: the bindings; the lines are built once per change)
    const help = titleHelp();
    labelFit(r, help[0], 47, rule + 2, 226, C.PALE, 1);
    labelFit(r, help[1], 47, rule + 11, 226, C.PALE, 1);
  }
  label(r, muted ? (TOUCH ? 'SOUND OFF' : PAD ? 'L3 SOUND OFF' : 'M SOUND OFF') : (TOUCH ? 'SOUND ON' : PAD ? 'L3 SOUND ON' : 'M SOUND ON'), 3, 171, C.STEEL, 1);
  hitKey(0, 168, 72, 12, UI_MUTE);
}

// ---- the pause menu (one for every match; main.js handleUi) ---------------------------------------
// Row kinds.
export const PAUSE_ROW = { RESUME: 0, TACTIC: 1, SUBS: 2, SIM: 3, QUIT: 4 };
// The rows of a match's pause menu into `out` (a Uint8Array of 4 or more); returns how many:
// RESUME, TACTIC (tactic: in-match tactics against the CPU, not in a shoot-out), SUBS (subs: a
// bench, not in a shoot-out), then SIM TO FULL TIME / SIM SHOOT-OUT (sim: career and the cup) or
// QUIT TO TITLE.
export function pauseRows(out, tactic, sim, subs) {
  let n = 0;
  out[n++] = PAUSE_ROW.RESUME;
  if (tactic) out[n++] = PAUSE_ROW.TACTIC;
  if (subs) out[n++] = PAUSE_ROW.SUBS;
  out[n++] = sim ? PAUSE_ROW.SIM : PAUSE_ROW.QUIT;
  return n;
}
const PZ_W = 150, PZ_ROW = 12;

// Messages of the SUBS row and panel (main.js): 1..6 a refusal, as sim/match.js SUB_WHY; then
// the panel's own (SUB_MSG). SUB_TEXT[k] is drawn; 0 none.
export const SUB_MSG = { QUEUED: 7, CANCELLED: 8, NO_KEEPER: 9, NO_ONE: 10, OWN: 11 };
const SUB_TEXT = ['', 'NO SUBS LEFT', 'A KEEPER ONLY FOR A KEEPER', 'HE HAS ALREADY PLAYED',
  'THE MANAGER MAKES THE SUBS', 'NOT POSSIBLE', 'ALREADY PICKED', 'ON AT THE NEXT STOPPAGE',
  'SUB CANCELLED', 'NO KEEPER ON THE BENCH', 'NO ONE LEFT TO COME ON', 'YOUR OWN PLAYER STAYS ON'];

// The pause panel: PAUSED over the rows (pauseRows), the cursor on row `index`. The TACTIC row reads
// TACTIC and the choice `tac` (0..2) in its colour, with '<' '>' round it when selected (a LEFT /
// RIGHT row, like the title's DIFFICULTY). pens: in or before a shoot-out (SIM SHOOT-OUT). note: a
// SUB_TEXT message under the rows (the SUBS row refused in lock mode), 0 none. The panel grows with
// the rows and stays centred on the view. Rows tap (hitRow): a tap moves the cursor, a tap on the
// selected row is OK.
export function drawPause(r, rows, n, index, tac, pens, note) {
  const msg = note > 0 && note < SUB_TEXT.length ? SUB_TEXT[note] : '';
  const h = 38 + n * PZ_ROW + (msg ? PZ_ROW : 0), y0 = Math.round(VIEW_H / 2 - h / 2), cx = VIEW_W / 2;
  const w = Math.max(PZ_W, msg.length * 6 + 16);
  panel(r, Math.round(cx - w / 2), y0, w, h);
  logCover(Math.round(cx - w / 2), y0, w, h);
  labelC(r, 'PAUSED', cx, y0 + 8, C.WHITE, 2);
  if (msg) labelC(r, msg, cx, y0 + 32 + n * PZ_ROW + 2, C.YELLOW, 1);
  for (let i = 0; i < n; i++) {
    const y = y0 + 32 + i * PZ_ROW, sel = i === index, k = rows[i];
    if (k === PAUSE_ROW.TACTIC) {
      const t = tac === 0 || tac === 2 ? tac : 1, name = TACTIC_NAMES[t];
      const w = (8 + name.length) * 6, x = Math.round(cx - w / 2);
      hitRow(x - 14, y - 2, w + 28, 11, sel, 0);
      label(r, 'TACTIC', x, y, sel ? C.WHITE : C.STEEL, 1);
      label(r, name, x + 48, y, TACTIC_TINT[t], 1);
      if (sel) { label(r, '<', x - 12, y, C.YELLOW, 1); label(r, '>', x + w + 6, y, C.YELLOW, 1); }
    } else {
      menuRow(r, k === PAUSE_ROW.RESUME ? 'RESUME' : k === PAUSE_ROW.SUBS ? 'SUBS' : k === PAUSE_ROW.SIM ? (pens ? 'SIM SHOOT-OUT' : 'SIM TO FULL TIME') : 'QUIT TO TITLE', cx, y, sel);
    }
  }
}

// The pause menu's SUBS panel (main.js subsPanel) for side t of match m: left the five on the pitch
// (role, name, 6a's stamina bar), right the bench (role, name; ON / OFF once used), below the subs
// queued for the next stoppage (their prebuilt calls) and the step's hint. step 0: the cursor `idx`
// on the five (who comes off), 1 on the bench (who comes on for slot `off`), 2 CONFIRM (bench
// person `on` for slot `off`). note: a SUB_TEXT message in place of the hint. The active list's rows
// tap (hitRow); ENTER and ESC are prompts (hitKey). Opaque, 320x180, nothing allocated.
const SB_X = 16, SB_Y = 10, SB_W = VIEW_W - 32, SB_H = VIEW_H - 20, SB_COL = 150, SB_ROW = 11;
const ROLE = ['GK', 'DF', 'FW'];
function slotRole(s) { return s === 0 ? 0 : s < 3 ? 1 : 2; }
export function drawSubs(r, m, t, step, idx, off, on, note) {
  const b = m.bench, names = b.label, x0 = SB_X, y0 = SB_Y, xl = x0 + 14, xr = x0 + SB_COL + 6;
  panel(r, x0, y0, SB_W, SB_H);
  logCover(x0, y0, SB_W, SB_H);
  label(r, 'SUBSTITUTIONS', x0 + 8, y0 + 6, C.WHITE, 1);
  const left = SUBS.max - b.made[t] - b.qn[t];
  const lx = x0 + SB_W - 8 - 6;
  labelR(r, 'SUBS LEFT ', lx, y0 + 6, C.STEEL);
  num(r, left < 0 ? 0 : left, lx + 6, y0 + 6, left > 0 ? C.YELLOW : C.RED, 1, 1);
  hline(r, x0 + 4, y0 + 17, SB_W - 8);
  label(r, 'ON THE PITCH', xl, y0 + 22, step === 0 ? C.WHITE : C.STEEL, 1);
  label(r, 'BENCH', xr, y0 + 22, step === 1 ? C.WHITE : C.STEEL, 1);
  // the five on the pitch: role, name (SKY: a sub queued for him; YELLOW: picked to come off)
  for (let s = 0; s < 5; s++) {
    const gi = t * 5 + s, y = y0 + 34 + s * SB_ROW, p = m.players[gi], sel = step === 0 && s === idx;
    const q = queuedFor(m, t, gi);
    if (step === 0) hitRow(xl - 10, y - 2, SB_COL - 6, SB_ROW, sel, 0);
    if (sel) label(r, '>', xl - 8, y, C.YELLOW, 1);
    label(r, ROLE[slotRole(s)], xl, y, C.SLATE, 1);
    const tint = gi === off && step > 0 ? C.YELLOW : q >= 0 ? C.SKY : sel ? C.WHITE : C.STEEL;
    labelFit(r, names[b.occ[gi]], xl + 18, y, 96, tint, 0);
    staminaBar(r, p, xl + 122, y + 2);
  }
  // the bench: role, name, then ON (now on the pitch) / OFF (been on and off); dimmed when he
  // cannot come on for the slot picked
  for (let j = 0; j < b.n[t]; j++) {
    const pin = benchPerson(t, j), y = y0 + 34 + j * SB_ROW, sel = step === 1 && j === idx;
    const st = b.st[pin], role = b.pos[pin - 10];
    const fits = off < 0 || step === 0 || (role === 0) === (off % 5 === 0);
    let queued = false;
    for (let i = 0; i < b.qn[t]; i++) if (b.qin[t * SUBS.max + i] === pin) queued = true;
    if (step === 1) hitRow(xr - 10, y - 2, SB_W - SB_COL - 8, SB_ROW, sel, 0);
    if (sel) label(r, '>', xr - 8, y, C.YELLOW, 1);
    label(r, ROLE[role], xr, y, C.SLATE, 1);
    const tint = pin === on && step === 2 ? C.YELLOW : queued ? C.SKY : st !== 0 || !fits ? C.SLATE : sel ? C.WHITE : C.STEEL;
    labelFit(r, names[pin], xr + 18, y, 84, tint, 0);
    if (st !== 0) label(r, st === 1 ? 'ON' : 'OFF', xr + 108, y, C.SLATE, 1);
  }
  if (b.n[t] === 0) label(r, 'NO ONE', xr + 18, y0 + 34, C.SLATE, 1);
  hline(r, x0 + 4, y0 + 92, SB_W - 8);
  // the subs queued for the next stoppage
  let y = y0 + 97;
  for (let i = 0; i < b.qn[t]; i++, y += 10) {
    const gi = b.qgi[t * SUBS.max + i], pin = b.qin[t * SUBS.max + i];
    const call = b.calls[(pin - 10) * NPERS + b.occ[gi]];
    if (typeof call === 'string') labelFit(r, call, x0 + 8, y, SB_W - 16, C.SKY, 0);
  }
  // the step: its hint (or the message), the CONFIRM row, the keys
  const msg = note > 0 && note < SUB_TEXT.length ? SUB_TEXT[note] : '';
  const cx = x0 + SB_W / 2, hy = y0 + SB_H - 34;
  if (step === 2) {
    const call = b.calls[(on - 10) * NPERS + b.occ[off]];
    if (typeof call === 'string') labelFit(r, call, x0 + 8, hy - 2, SB_W - 16, C.WHITE, 1);
    menuRow(r, 'CONFIRM', cx, hy + 10, true);
  } else {
    labelC(r, msg ? msg : step === 0 ? 'WHO COMES OFF?' : 'WHO COMES ON?', cx, hy + 4, msg ? C.YELLOW : C.CHALK, 1);
  }
  const ky = y0 + SB_H - 12;
  label(r, 'ENTER - PICK', x0 + 8, ky, C.SLATE, 1);
  hitKey(x0 + 5, ky - 3, 12 * 6 + 6, 14, UI_OK);
  labelR(r, 'ESC - BACK', x0 + SB_W - 8, ky, C.SLATE);
  hitKey(x0 + SB_W - 8 - 60 - 3, ky - 3, 66, 14, HIT_ESC);
}

// Small frame-time readout (debug overlay), along the bottom of the view drawn into
// (320x180 match / title, 400x225 menus).
export function drawDebug(r, fps, msAvg, msMax) {
  const H = r.targetH;
  rect(r, 0, H - 9, 132, 9, C.INK, 1);
  text(r, 'FPS', 2, H - 8, C.G5, 1);
  num(r, fps, 40, H - 8, C.WHITE, 1, 2);
  text(r, 'MS', 46, H - 8, C.G5, 1);
  num(r, msAvg, 76, H - 8, C.WHITE, 1, 2);
  text(r, 'MAX', 82, H - 8, C.G5, 1);
  num(r, msMax, 130, H - 8, C.WHITE, 1, 2);
}
