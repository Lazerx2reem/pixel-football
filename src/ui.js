// HUD and menus. Drawn after the post pass, straight into the lit buffer, using
// palette-index tints only - so UI pixels are always exact palette colours.
// Numbers are drawn digit by digit (no string building in the frame loop).
// Everything reachable from drawHud / drawResult / drawPause is allocation-free: no
// string concatenation, template strings, arrays or closures. Team names come from
// m.info (set once at match start) and scorer names from m.pname (pre-built strings).

import { VIEW_W, VIEW_H, TEAM_INFO } from './config.js';
import { SPR, KIT } from './procgen.js';
import { C } from './palette.js';
import { ST } from './sim/defs.js';

const FONT = SPR.FONT, WHITE = SPR.WHITE;
export const DIFFS = ['easy', 'normal', 'hard'];       // the engine's difficulty strings
// The title's DIFFICULTY row: the club-match levels (src/teams/teams.js LEVELS), 0..4.
export const LEVEL_LABEL = ['ROOKIE', 'EASY', 'NORMAL', 'HARD', 'EXPERT'];
export const LEVEL_TINT = [C.SKY, C.G5, C.YELLOW, C.ORANGE, C.RED];
const MENU = ['1 PLAYER', '2 PLAYERS', 'DIFFICULTY', 'CAREER', 'TEAMS', 'EXTRAS'];
const NUM_MAX = 9999999;

// ---- layout log (debug / tests only) -------------------------------------------------------
// setTextLog(array) makes every label / labelFit / num / numSigned / rating call push its
// text box { k: 't', s, x, y, w, h, cut } (glyph cells of the drawn characters, leading and
// trailing spaces left out, the drop shadow not counted), logGfx() a small graphic { k: 'g' }
// (stars, kit icons, heads, bars) and logCover() an opaque dialog panel { k: 'c' } that hides
// what was drawn before it. setTextLog(null) turns it off: then each call costs one compare.
let LOG = null;
export function setTextLog(a) { LOG = a || null; }
export function logGfx(x, y, w, h, s) { if (LOG !== null) LOG.push({ k: 'g', s, x, y, w, h }); }
export function logCover(x, y, w, h) { if (LOG !== null) LOG.push({ k: 'c', x, y, w, h }); }
function logText(s, n, x, y, scale, cut) {
  let a = 0, b = n;
  while (a < b && s.charCodeAt(a) === 32) a++;
  while (b > a && s.charCodeAt(b - 1) === 32) b--;
  if (a >= b) return;
  LOG.push({ k: 't', s: s.slice(a, b), x: x + a * 6 * scale, y, w: (b - a) * 6 * scale, h: 8 * scale, cut });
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
  text(r, s, x + scale, y + scale, C.INK, scale);
  text(r, s, x, y, tint, scale);
  if (LOG !== null && s) logText(s, s.length, x, y, scale, false);
}

export function labelC(r, s, cx, y, tint, scale) {
  if (!s) return;
  label(r, s, Math.round(cx - s.length * 3 * scale), y, tint, scale);
}

// Right-aligned label ending at x (exclusive), scale 1. Returns the left edge.
export function labelR(r, s, x, y, tint) {
  if (!s) return x;
  x -= s.length * 6;
  label(r, s, x, y, tint, 1);
  return x;
}

// Label fitted into the box [x, x + w): at most floor(w / 6) characters (the rest is
// cut off), aligned 0 left (default), 1 centre, 2 right. Scale 1, with shadow.
export function labelFit(r, s, x, y, w, tint, align) {
  if (!s || w < 6) return;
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
  label(r, s, x, y, sel ? C.WHITE : tint === undefined ? C.STEEL : tint, 1);
  if (sel) label(r, '>', x - 8, y, C.YELLOW, 1);
}

// Centred menu row: WHITE between YELLOW '>' and '<' when selected, STEEL otherwise.
export function menuRow(r, s, cx, y, sel) {
  labelC(r, s, cx, y, sel ? C.WHITE : C.STEEL, 1);
  if (sel && s) {
    const x = Math.round(cx - s.length * 3);
    label(r, '>', x - 10, y, C.YELLOW, 1);
    label(r, '<', x + s.length * 6 + 4, y, C.YELLOW, 1);
  }
}

function scoreLine(r, m, y, scale) {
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
// Only when m.pname is set and the log holds every goal of the match, so a goal
// past the 64-entry log never shows an older scorer.
function scorerLine(r, m, y) {
  const g = m.glog, pn = m.pname;
  if (!pn || !g || !g.team) return;
  const n = g.n;
  if (!(n > 0) || n > g.team.length || n !== m.score[0] + m.score[1]) return;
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

// ---- in-match HUD -----------------------------------------------------------
// humanSide (career): the team index the human plays for; his marker is WHITE on
// either team. Omitted or -1: team 0 WHITE, team 1 YELLOW, as in 1P/2P.
export function drawHud(r, m, scene, showMarkers, humanSide) {
  const camX = scene.camX, camY = scene.camY, alpha = scene.alpha, time = scene.clock;
  const info = m.info || TEAM_INFO;
  const hs = humanSide >= 0 ? humanSide : -1;

  // Selected-player markers and charge bars (world-anchored).
  if (showMarkers && m.state !== ST.FULLTIME) {
    let arrow = false;
    for (let t = 0; t < 2; t++) {
      const team = m.teams[t];
      if (!team.ctrl) continue;
      if (team.lock >= 0) arrow = true;
      const p = team.players[team.selected];
      const x = Math.round(p.px + (p.x - p.px) * alpha) - camX;
      const y = Math.round(p.py + (p.y - p.py) * alpha) - camY;
      const bob = (Math.floor(time * 4) & 1);
      const M = SPR.MARKER;
      const top = y - KIT.cell[p.sheet] - 6 - bob - p.jump;      // just above the head
      const white = hs >= 0 ? t === hs : t === 0;
      r.add(M[0], M[1], 7, 5, x - 3, top, 7, 5, C.INK, 1);
      r.add(M[0], M[1], 7, 5, x - 3, top - 1, 7, 5, white ? C.WHITE : C.YELLOW, 1);
      if (p.charging) {
        const w = Math.round(12 * p.charge);
        rect(r, x - 7, y + 3, 14, 4, C.INK, 1);
        rect(r, x - 6, y + 4, w, 2, p.charge > 0.8 ? C.RED : p.charge > 0.45 ? C.ORANGE : C.YELLOW, 1);
      }
    }
    if (arrow) edgeArrow(r, m, scene);
  }

  // Scoreboard: a small plate, top centre.
  panel(r, 103, 1, 114, 24);
  scoreLine(r, m, 4, 1);
  const low = m.time <= 10 && m.state === ST.PLAY && (Math.floor(time * 4) & 1) === 0;
  clock(r, m, VIEW_W / 2, 14, low ? C.RED : C.CHALK);
  label(r, m.half === 1 ? '1ST' : '2ND', VIEW_W / 2 - 40, 14, C.STEEL, 1);

  // Big centre calls.
  if (m.state === ST.KICKOFF && m.stateT < 1.25) {
    labelC(r, m.half === 2 && m.time === m.halfSeconds ? 'SECOND HALF' : 'KICK OFF', VIEW_W / 2, 58, C.WHITE, 2);
  } else if (m.state === ST.GOAL) {
    const blink = Math.floor(time * 8) & 1;
    labelC(r, 'GOAL!', VIEW_W / 2, 52, blink ? C.YELLOW : C.WHITE, 3);
    if (m.lastGoalTeam >= 0) {
      labelC(r, info[m.lastGoalTeam].name, VIEW_W / 2, 80, info[m.lastGoalTeam].chip, 1);
      scorerLine(r, m, 90);
    }
  } else if (m.state === ST.HALFTIME) {
    panel(r, 80, 54, 160, 46);
    labelC(r, 'HALF TIME', VIEW_W / 2, 60, C.WHITE, 2);
    scoreLine(r, m, 82, 1);
  }
}

// ---- result screen ----------------------------------------------------------
// Career (mode 'career'): the verdict is from `side`'s view (0 or 1); when the score
// is level and pens0 / pens1 are a decided shoot-out (both >= 0, not equal) the panel
// shows PENALTIES and YOU WIN 4-3 / YOU LOSE 3-4 instead of DRAW. One prompt.
// page 0 is the result, page 1 the match stats (st: src/stats.js after finish(), or null
// when the STATS PAGE setting is OFF: no page 1 and no hint).
export function drawResult(r, m, mode, scene, side, pens0, pens1, page, st) {
  const time = scene.clock;
  const info = m.info || TEAM_INFO;
  const cx = VIEW_W / 2;
  const stats = st && st.ready ? st : null;
  panel(r, 62, 28, 196, stats ? 134 : 124);     // 10 px more for the LEFT/RIGHT hint
  if (stats && page === 1) {
    drawStatsPage(r, m, mode, stats, time);
    return;
  }
  labelC(r, 'FULL TIME', cx, 36, C.WHITE, 2);
  scoreLine(r, m, 60, 1);
  const a = m.score[0], b = m.score[1];
  if (mode === 'career') {
    const s = side === 1 ? 1 : 0;
    const mine = m.score[s], theirs = m.score[1 - s];
    if (mine === theirs && pens0 >= 0 && pens1 >= 0 && pens0 !== pens1) {
      const pm = s === 0 ? pens0 : pens1, pt = s === 0 ? pens1 : pens0;
      const win = pm > pt, tint = win ? C.YELLOW : C.SALMON;
      const word = win ? 'YOU WIN' : 'YOU LOSE';
      const dm = numDigits(pm), dt = numDigits(pt);
      labelC(r, 'PENALTIES', cx, 71, C.CHALK, 1);
      const x = Math.round(cx - (word.length + 1 + dm + 1 + dt) * 6);
      label(r, word, x, 82, tint, 2);
      const xe = x + (word.length + 1 + dm) * 12;
      num(r, pm, xe, 82, tint, 2, 1);
      glyph(r, 45, xe, 82, tint, 2);
      num(r, pt, xe + 12 + dt * 12, 82, tint, 2, 1);
    } else if (mine === theirs) labelC(r, 'DRAW', cx, 76, C.CHALK, 2);
    else if (mine > theirs) labelC(r, 'YOU WIN!', cx, 76, C.YELLOW, 2);
    else labelC(r, 'YOU LOSE', cx, 76, C.SALMON, 2);
  } else if (a === b) labelC(r, 'DRAW', cx, 76, C.CHALK, 2);
  else if (mode === '1p') labelC(r, a > b ? 'YOU WIN!' : 'YOU LOSE', cx, 76, a > b ? C.YELLOW : C.SALMON, 2);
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
  if (mode === 'career') {
    if (Math.floor(time * 2) & 1) labelC(r, 'ENTER - CONTINUE', cx, 132, C.WHITE, 1);
  } else {
    if (Math.floor(time * 2) & 1) labelC(r, 'ENTER - REMATCH', cx, 128, C.WHITE, 1);
    labelC(r, 'ESC - TITLE', cx, 139, C.STEEL, 1);
  }
  if (stats) labelC(r, 'LEFT/RIGHT - STATS', cx, 151, C.SLATE, 1);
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

const STAT_ROWS = ['POSSESSION', 'SHOTS', 'ON TARGET', 'SAVES', 'PASSES', 'TACKLES', 'INTERCEPTIONS'];
const NO_NAME = ['NO. 1', 'NO. 2', 'NO. 3', 'NO. 4', 'NO. 5'];

// Page 1 of the result panel: both teams' numbers either side of the row names, then the
// player of the match. Allocation-free (prebuilt strings and digit drawing only).
function drawStatsPage(r, m, mode, st, time) {
  const info = m.info || TEAM_INFO, cx = VIEW_W / 2;
  const L = 70, R = 250;
  label(r, info[0].name, L, 33, info[0].chip, 1);
  labelC(r, 'MATCH STATS', cx, 33, C.WHITE, 1);
  labelR(r, info[1].name, R, 33, info[1].chip);
  hline(r, 66, 43, 188, C.NAVY);
  for (let i = 0; i < STAT_ROWS.length; i++) {
    const y = 46 + i * 9;
    labelC(r, STAT_ROWS[i], cx, y, C.STEEL, 1);
    let a = 0, b = 0;
    if (i === 0) { a = st.pct[0]; b = st.pct[1]; }
    else if (i === 1) { a = m.shots[0]; b = m.shots[1]; }
    else if (i === 2) { a = st.onTarget[0]; b = st.onTarget[1]; }
    else if (i === 3) { a = m.saves[0]; b = m.saves[1]; }
    else if (i === 4) { a = st.passOk[0]; b = st.passOk[1]; }
    else if (i === 5) { a = st.tackles[0]; b = st.tackles[1]; }
    else { a = st.intercepts[0]; b = st.intercepts[1]; }
    const ta = a > b ? C.WHITE : C.CHALK, tb = b > a ? C.WHITE : C.CHALK;
    if (i === 0) { pctCell(r, a, L, y, ta, 0); pctCell(r, b, R, y, tb, 2); }
    else if (i === 4) { passCell(r, a, st.passes[0], L, y, ta, 0); passCell(r, b, st.passes[1], R, y, tb, 2); }
    else { numL(r, a, L, y, ta); num(r, b, R, y, tb, 1, 1); }
  }
  hline(r, 66, 110, 188, C.NAVY);
  labelC(r, 'PLAYER OF THE MATCH', cx, 114, C.STEEL, 1);
  const gi = st.potm;
  if (gi >= 0 && gi < 10) {
    const t = st.potmTeam, pn = m.pname;
    let nm = pn && typeof pn[gi] === 'string' && pn[gi].length ? pn[gi] : NO_NAME[gi % 5];
    let n = nm.length;
    if (n > 18) n = 18;
    const code = info[t].name, rl = st.potmRating >= 100 ? 4 : 3;
    const w = (n + 2 + code.length + 2 + rl) * 6, x = Math.round(cx - w / 2);
    labelFit(r, nm, x, 124, n * 6, C.WHITE, 0);
    label(r, code, x + (n + 2) * 6, 124, info[t].chip, 1);
    rating(r, st.potmRating, x + w, 124, C.YELLOW, 1);
  }
  if (mode === 'career') {
    if (Math.floor(time * 2) & 1) labelC(r, 'ENTER - CONTINUE', cx, 139, C.WHITE, 1);
  } else {
    // "ENTER - REMATCH   ESC - TITLE", the first part blinking
    const x = Math.round(cx - 29 * 3);
    if (Math.floor(time * 2) & 1) label(r, 'ENTER - REMATCH', x, 139, C.WHITE, 1);
    label(r, 'ESC - TITLE', x + 18 * 6, 139, C.STEEL, 1);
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
// Rows: 0 1 PLAYER, 1 2 PLAYERS, 2 DIFFICULTY (with the level), 3 CAREER, 4 TEAMS, 5 EXTRAS.
export function drawTitle(r, menuIndex, diffIndex, scene, muted, fx) {
  const time = scene.clock;
  const cx = VIEW_W / 2;
  const E = SPR.EMBLEM;
  const bob = Math.round(Math.sin(time * 2.4) * 2);
  r.add(E[0], E[1], 24, 24, cx - 12, 1 + bob, 24, 24, -1, 1);
  labelC(r, 'FLOODLIGHT', cx, 27, C.CREAM, 3);
  labelC(r, 'FIVES', cx, 52, C.WHITE, 3);
  labelC(r, '5-A-SIDE UNDER THE LIGHTS', cx, 78, C.STEEL, 1);

  panel(r, 46, 88, 228, 81);
  for (let i = 0; i < MENU.length; i++) {
    const y = 91 + i * 9;
    const sel = i === menuIndex;
    const tint = sel ? C.WHITE : C.STEEL;
    if (i !== 2) {
      labelC(r, MENU[i], cx, y, tint, 1);
      if (sel) { label(r, '>', cx - 42, y, C.YELLOW, 1); label(r, '<', cx + 36, y, C.YELLOW, 1); }
    } else {
      const d = LEVEL_LABEL[diffIndex];
      const w = (MENU[i].length + 2 + d.length) * 6;
      const x = Math.round(cx - w / 2);
      label(r, MENU[i], x, y, tint, 1);
      label(r, d, x + (MENU[i].length + 2) * 6, y, LEVEL_TINT[diffIndex], 1);
      if (sel) { label(r, '<', x - 12, y, C.YELLOW, 1); label(r, '>', x + w + 6, y, C.YELLOW, 1); }
    }
  }
  rect(r, 54, 146, 212, 1, C.SLATE, 1);
  labelC(r, 'WASD/ARROWS MOVE - SPACE PASS/SWITCH', cx, 149, C.PALE, 1);
  labelC(r, 'J SHOOT (HOLD) - K SPRINT/TACKLE', cx, 158, C.PALE, 1);
  label(r, muted ? 'M SOUND OFF' : 'M SOUND ON', 3, 171, C.STEEL, 1);
  const f = fx ? 'T CRT ON' : 'T CRT OFF';
  label(r, f, VIEW_W - 3 - f.length * 6, 171, C.STEEL, 1);
}

// Pause panel. career: a two-row menu RESUME / SIM TO FULL TIME with the cursor on
// row `index` (0 or 1). Otherwise the 1P/2P panel as before.
export function drawPause(r, career, index) {
  panel(r, 92, 58, 136, 62);
  labelC(r, 'PAUSED', VIEW_W / 2, 66, C.WHITE, 2);
  if (career) {
    menuRow(r, 'RESUME', VIEW_W / 2, 90, index !== 1);
    menuRow(r, 'SIM TO FULL TIME', VIEW_W / 2, 102, index === 1);
    return;
  }
  labelC(r, 'ENTER - RESUME', VIEW_W / 2, 92, C.CHALK, 1);
  labelC(r, 'Q - QUIT TO TITLE', VIEW_W / 2, 103, C.STEEL, 1);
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
