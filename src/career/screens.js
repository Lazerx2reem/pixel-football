// Career UI drawing (spec 6). Draw-only: each function takes the renderer, the UI context
// built by ui.js and the clock, and paints one whole SW x SH (400x225) menu screen with opaque
// panels through the src/ui.js primitives, palette-index tints only (palette-exact).
// No DOM, no randomness, no state changes: everything here reads. Menus may allocate
// (strings, small arrays); nothing here runs during a match.
//
// Layout (menu view, 400x225, 6x8 font, 63 columns between the margins): header strip
// y 1..16 (title left at ML, context right-aligned at MR, text at y 5), rule at y 17,
// content y TOP..202, footer rule at FOOT (206) with the prompt (or a message) at y 211.
// Colours: titles YELLOW, text CHALK, labels STEEL/PALE, help and prompts PALE, good G5,
// bad SALMON, the user's club YELLOW, the selected row on a NAVY bar with a SLATE rim and a
// YELLOW '>'. SLATE text is kept for disabled / locked / empty entries only.

import { panel, rect, label, labelC, labelR, labelFit, num, numSigned, rating, hline, logGfx, logCover, hitRow, hitPick, hitText, hitKey, HIT_ESC, touchUi, padWords } from '../ui.js';
import { UI } from '../input.js';
import { MENU_W, MENU_H } from '../config.js';
import { C } from '../palette.js';
import { CLUBS, LOOKS, ROUND_LABELS, ROUND_KIND, ROUNDS, SEASONS } from './data.js';
import { overall, slotOverall, TACTICS, TACTICS_ENABLED, XP_PER_POINT } from './model.js';
import * as M from './model.js';
import * as F from './flow.js';
import { tieWinner } from './schedule.js';
import { EXTRAS, ACADEMY_POT, potStars, academyCost } from './extras.js';
import { keyLabel } from '../keys.js';
import { drawPhone, drawMsg, drawPage, drawScene, drawNight } from './story_screens.js';

export const POS3 = ['GK', 'DF', 'FW'];
export const SLOT3 = ['GK', 'DF', 'DF', 'FW', 'FW'];
export const POS_WORD = ['GOALKEEPER', 'DEFENDER', 'FORWARD'];
export const KIND_NAME = { L: 'LEAGUE', QF: 'CUP QUARTER-FINAL', SF: 'CUP SEMI-FINAL', F: 'CUP FINAL' };
export const TABS = ['ALL', 'GK', 'DF', 'FW', 'FREE', 'BIDS', 'SELL'];
export const DIFF_WORD = ['EASY', 'NORMAL', 'HARD'];
const DIFF_TINT = [C.G5, C.YELLOW, C.RED];
const ATTR_KEYS = ['pac', 'sho', 'pas', 'def'];
const ATTR_NAMES = ['PACE', 'SHOOTING', 'PASSING', 'DEFENDING'];

// ---- text helpers --------------------------------------------------------------------------
export function ord(n) {
  const k = n % 100;
  if (k >= 11 && k <= 13) return n + 'TH';
  return n + (n % 10 === 1 ? 'ST' : n % 10 === 2 ? 'ND' : n % 10 === 3 ? 'RD' : 'TH');
}
export function money(v) { return '$' + (v > 0 ? v : 0) + 'K'; }
export function clubCode(c) { return c >= 0 && c < 8 ? CLUBS[c].code : c === -1 ? 'FA' : '---'; }
export function clubChip(c) { return c >= 0 && c < 8 ? CLUBS[c].kit.chip : C.STEEL; }
export function fmtRat(t) { return Math.floor(t / 10) + '.' + (t % 10); }
export function potBand(p) {
  let lo = Math.floor((p.pot - 5) / 5) * 5;
  if (lo < 40) lo = 40;
  return lo + '-' + Math.min(99, lo + 10);
}
// Starters below the fitness line when the manager has auto-rotate off (0 otherwise, and
// 0 until flow.js offers tiredStarters).
export function tiredCount(s) {
  if (s.mode !== 'manager' || s.autoRotate || typeof F.tiredStarters !== 'function') return 0;
  return F.tiredStarters(s) | 0;
}
// Whether the user may act on a transfer-list item now: { ok, why, price, ... } from flow.js.
export function transferCheck(s, tab, it) {
  if (tab === 'BIDS') return F.checkBid(s, s.bids.indexOf(it));
  if (tab === 'SELL') return F.checkSellNow(s, it);
  return F.checkBuy(s, it);
}
export function attrTint(v) { return v >= 80 ? C.G5 : v >= 65 ? C.CHALK : v >= 50 ? C.PALE : C.SALMON; }
export function ratTint(t) { return t >= 75 ? C.G5 : t >= 60 ? C.CHALK : C.SALMON; }
export function fitTint(f) { return f >= 85 ? C.G5 : f >= 70 ? C.YELLOW : C.SALMON; }
// 'INJ 2' (red) / 'BAN 1' (yellow) for a player who cannot play, else null.
export function outTag(p) {
  if (p.inj > 0) return { t: 'INJ ' + p.inj, tint: C.RED };
  if (p.ban > 0) return { t: 'BAN ' + p.ban, tint: C.YELLOW };
  return null;
}
// 'INJURED - 2 ROUNDS' / 'SUSPENDED - 1 MATCH' / '2 BOOKINGS' / '' (card and footers).
export function statusText(p) {
  if (p.inj > 0) return 'INJURED - ' + p.inj + ' ROUND' + (p.inj > 1 ? 'S' : '');
  if (p.ban > 0) return 'SUSPENDED - ' + p.ban + ' MATCH' + (p.ban > 1 ? 'ES' : '');
  if (p.book > 0) return p.book + ' BOOKING' + (p.book > 1 ? 'S' : '');
  return '';
}

// ---- layout constants ----------------------------------------------------------------------
export const SW = MENU_W, SH = MENU_H;     // the menu view: 400 x 225
export const CX = SW >> 1;                 // 200, the centre column
export const ML = 10;                      // left text margin
export const MR = SW - 10;                 // right text edge (right-aligned text ends here)
export const TOP = 22;                     // first content line
export const FOOT = SH - 19;               // footer rule (206); its text sits at FOOT + 5
const FY = FOOT + 5;

// ---- drawing helpers -----------------------------------------------------------------------
// With the touch controls showing (src/touch.js) the header's right end holds a BACK button
// (ESC): the context text moves left of it, and is left out when the title leaves no room.
export const BACK_X = SW - 47, BACK_W = 44;
export function frame(r, title, right, rightTint) {
  panel(r, 0, 0, SW, SH);
  rect(r, 1, 1, SW - 2, 16, C.NIGHT, 1);
  label(r, title, ML, 5, C.YELLOW, 1);
  let mr = MR;
  if (touchUi()) {
    rect(r, BACK_X, 2, BACK_W, 14, C.SLATE, 1);
    rect(r, BACK_X + 1, 3, BACK_W - 2, 12, C.NAVY, 1);
    label(r, '< BACK', BACK_X + 4, 5, C.WHITE, 1);
    hitKey(BACK_X - 14, 0, SW - BACK_X + 14, 20, HIT_ESC);
    mr = BACK_X - 6;
  }
  if (right && (mr === MR || ML + title.length * 6 + 12 <= mr - right.length * 6)) labelR(r, right, mr, 5, rightTint === undefined ? C.PALE : rightTint);
  hline(r, 1, 17, SW - 2, C.SLATE);
}

// The key a footer prompt part stands for (a tap on it sends it), or -1: 'ENTER - X' OK,
// 'ESC - X' / 'ENTER/ESC - X' ESC, 'LEFT - X' / 'RIGHT - X' those; UP/DOWN and LEFT/RIGHT
// parts are left to swipes. With a controller in use the parts read 'A - X' / 'B - X' / 'A/B - X'
// (ui.js padWords), and stand for the same keys.
function promptKey(s) {
  if (s.startsWith('ENTER/ESC') || s.startsWith('ESC') || s.startsWith('A/B -') || s.startsWith('B -')) return HIT_ESC;
  if (s.startsWith('ENTER') || s.startsWith('A -')) return UI.OK;
  if (s.startsWith('LEFT -')) return UI.LEFT;
  if (s.startsWith('RIGHT -')) return UI.RIGHT;
  return -1;
}
// Registers the key parts of a prompt drawn at (x, y): parts are separated by 2+ spaces.
export function hitPrompt(s, x, y) {
  let i = 0;
  const n = s.length;
  while (i < n) {
    while (i < n && s.charCodeAt(i) === 32) i++;
    let j = i;
    while (j < n && !(s.charCodeAt(j) === 32 && s.charCodeAt(j + 1) === 32)) j++;
    if (j > i) {
      const k = promptKey(s.slice(i, j));
      if (k >= 0) hitKey(x + i * 6 - 3, y - 4, (j - i) * 6 + 6, 16, k);
    }
    i = j;
  }
}

// The footer: a message while one is up (else the prompt) on the left, `right` on the right
// unless a message is too long to leave room for it.
export function footer(r, u, prompt, right) {
  // (a controller's words first: the prompt's parts are found, and `right` is placed, by length)
  prompt = padWords(prompt); right = padWords(right);
  hline(r, 1, FOOT, SW - 2, C.SLATE);
  const msg = !!(u.msg && u.now < u.msgUntil);
  if (msg) label(r, u.msg, ML, FY, u.msgTint, 1);
  else if (prompt) { label(r, prompt, ML, FY, C.PALE, 1); hitPrompt(prompt, ML, FY); }
  if (right && !(msg && (u.msg.length + right.length + 2) * 6 > MR - ML)) {
    labelR(r, right, MR, FY, C.PALE);
    hitPrompt(right, MR - right.length * 6, FY);
  }
}

// Highlight bar behind a row whose text sits at y (8 px glyphs): NAVY with a SLATE rim, h px
// tall (default 13: y - 3 .. y + 9), centred on the glyphs.
export function bar(r, x, y, w, tint, h) {
  const hh = h || 13, y0 = y - ((hh - 7) >> 1);
  const t = tint === undefined ? C.NAVY : tint;
  rect(r, x, y0, w, hh, t, 1);
  if (t === C.NAVY) { rect(r, x, y0, w, 1, C.SLATE, 1); rect(r, x, y0 + hh - 1, w, 1, C.SLATE, 1); }
}

// Left-aligned list row with the '>' cursor at x - 9 on a bar from x - 12.
export function row(r, s, x, y, sel, tint, w, h) {
  const hh = h || 13;
  hitRow(x - 12, y - ((hh - 7) >> 1), w || 190, hh, sel, 0);
  if (sel) { bar(r, x - 12, y, w || 190, undefined, h); label(r, '>', x - 9, y, C.YELLOW, 1); }
  label(r, s, x, y, sel ? C.WHITE : tint === undefined ? C.CHALK : tint, 1);
}

// Centred menu row on a bar.
export function crow(r, s, cx, y, sel, tint, w) {
  const hw = w || (s.length * 6 + 48);
  hitRow(Math.round(cx - hw / 2), y - 5, hw, 17, sel, 0);
  if (sel) {
    const bw = w || (s.length * 6 + 48);
    bar(r, Math.round(cx - bw / 2), y, bw);
    const x = Math.round(cx - s.length * 3);
    label(r, '>', x - 14, y, C.YELLOW, 1);
    label(r, '<', x + s.length * 6 + 8, y, C.YELLOW, 1);
  }
  labelC(r, s, cx, y, sel ? C.WHITE : tint === undefined ? C.PALE : tint, 1);
}

// Five 5x5 pixel stars, 7 px apart, the first n lit.
export function stars(r, n, x, y) {
  logGfx(x, y + 1, 33, 5, 'stars');
  for (let i = 0; i < 5; i++) {
    const t = i < n ? C.YELLOW : C.SLATE, sx = x + i * 7, sy = y + 1;
    rect(r, sx + 2, sy, 1, 1, t, 1);
    rect(r, sx + 1, sy + 1, 3, 1, t, 1);
    rect(r, sx, sy + 2, 5, 1, t, 1);
    rect(r, sx + 1, sy + 3, 3, 1, t, 1);
    rect(r, sx + 1, sy + 4, 1, 1, t, 1);
    rect(r, sx + 3, sy + 4, 1, 1, t, 1);
  }
}

// A small box with a title tab.
export function box(r, x, y, w, h, title, tint) {
  rect(r, x, y, w, h, C.SLATE, 1);
  rect(r, x + 1, y + 1, w - 2, h - 2, C.NIGHT, 1);
  if (title) label(r, title, x + 6, y + 5, tint === undefined ? C.PALE : tint, 1);
}

// A shirt/shorts/socks icon, 10 x 11, from a kit ({ shirt, shirtD, shorts, socks, trim }).
export function kitIcon(r, k, x, y) {
  logGfx(x, y, 10, 11, 'kit');
  rect(r, x, y, 10, 3, k.shirt, 1);
  rect(r, x + 4, y, 2, 1, k.trim, 1);
  rect(r, x, y + 2, 2, 1, k.shirtD, 1);
  rect(r, x + 8, y + 2, 2, 1, k.shirtD, 1);
  rect(r, x + 2, y + 3, 6, 3, k.shirt, 1);
  rect(r, x + 2, y + 5, 6, 1, k.shirtD, 1);
  // very dark shorts (STV's navy) vanish on the dark panels: give them a 1 px rim
  if (k.shorts === C.NAVY || k.shorts === C.NIGHT || k.shorts === C.INK) rect(r, x + 1, y + 6, 8, 4, C.STEEL, 1);
  rect(r, x + 2, y + 6, 6, 3, k.shorts, 1);
  rect(r, x + 2, y + 9, 2, 2, k.socks, 1);
  rect(r, x + 6, y + 9, 2, 2, k.socks, 1);
}

// A head from a LOOKS entry on an 8 x 11 grid of s-px cells.
export function head(r, look, x, y, s) {
  logGfx(x, y, 8 * s, 11 * s, 'head');
  const P = (gx, gy, w, h, t) => rect(r, x + gx * s, y + gy * s, w * s, h * s, t, 1);
  P(2, 0, 4, 1, look.hair); P(1, 1, 6, 1, look.hair); P(2, 1, 2, 1, look.hairHi);
  P(0, 2, 8, 1, look.hair); P(1, 2, 3, 1, look.hairHi);
  P(1, 3, 6, 4, look.skin); P(0, 3, 1, 2, look.hair); P(7, 3, 1, 2, look.hair);
  P(2, 4, 1, 1, C.INK); P(5, 4, 1, 1, C.INK);
  P(1, 6, 6, 1, look.skinD); P(2, 7, 4, 1, look.skinD);
  P(3, 8, 2, 1, look.skinD);
  P(0, 9, 8, 2, C.SLATE); P(3, 9, 2, 1, C.STEEL);
}

// Attribute bar: value 1..99 over w px, 4 px tall.
function attrBar(r, v, x, y, w, tint) {
  logGfx(x, y, w, 4, 'bar');
  rect(r, x, y, w, 4, C.NAVY, 1);
  rect(r, x, y, Math.max(1, Math.round(w * Math.min(99, v) / 99)), 4, tint === undefined ? attrTint(v) : tint, 1);
}

// A 5 px progress bar, fraction f (0..1) of w lit in `tint`.
function meter(r, f, x, y, w, tint) {
  logGfx(x, y, w, 5, 'meter');
  rect(r, x, y, w, 5, C.NAVY, 1);
  if (f > 0) rect(r, x, y, Math.round(w * Math.min(1, f)), 5, tint, 1);
}

// "BRK 2 - 1 DUN" at scale s, centred on cx, codes in club colours.
function scoreLine(r, h, a, hg, ag, cx, y, s) {
  const left = clubCode(h) + ' ' + hg, right = ag + ' ' + clubCode(a);
  const cw = 6 * s;
  const total = left.length + 3 + right.length;
  const x0 = Math.round(cx - total * cw / 2);
  label(r, clubCode(h), x0, y, clubChip(h), s);
  label(r, String(hg), x0 + 4 * cw, y, C.WHITE, s);
  label(r, '-', x0 + (left.length + 1) * cw, y, C.STEEL, s);
  const xr = x0 + (left.length + 3) * cw;
  label(r, String(ag), xr, y, C.WHITE, s);
  label(r, clubCode(a), xr + (String(ag).length + 1) * cw, y, clubChip(a), s);
}

function resultLine(res) {
  let s = clubCode(res.h) + ' ' + res.hg + '-' + res.ag + ' ' + clubCode(res.a);
  if (res.pens) s += ' P' + res.pens[0] + '-' + res.pens[1];
  return s;
}

// A framed option card (wizard choices, offers): YELLOW rim and NAVY inside when on.
function card(r, x, y, w, h, on) {
  hitRow(x, y, w, h, on, 0);
  rect(r, x, y, w, h, on ? C.YELLOW : C.SLATE, 1);
  rect(r, x + 1, y + 1, w - 2, h - 2, on ? C.NAVY : C.NIGHT, 1);
}

// Draws a confirm dialog (NO / YES) over whatever is on screen.
export function drawConfirm(r, u) {
  const c = u.confirm;
  let wmax = 24;
  for (const l of c.lines) if (l.length > wmax) wmax = l.length;
  const w = Math.min(SW - 8, wmax * 6 + 36), h = 38 + c.lines.length * 12;
  const x = Math.round(CX - w / 2), y = Math.round(SH / 2 - h / 2);
  logCover(x - 1, y - 1, w + 2, h + 2);
  rect(r, x - 1, y - 1, w + 2, h + 2, C.INK, 1);
  panel(r, x, y, w, h);
  rect(r, x + 1, y + 1, w - 2, 1, C.YELLOW, 1);
  for (let i = 0; i < c.lines.length; i++) labelC(r, c.lines[i], CX, y + 9 + i * 12, i === 0 ? C.WHITE : C.CHALK, 1);
  const yy = y + h - 16;
  const opt = (s, cx, sel) => {
    hitRow(cx - 30, yy - 5, 60, 17, sel, 1);
    if (sel) { bar(r, cx - 26, yy, 52); label(r, '>', cx - 21, yy, C.YELLOW, 1); }
    labelC(r, s, cx, yy, sel ? (s === 'YES' ? C.G5 : C.WHITE) : C.PALE, 1);
  };
  opt('NO', CX - 34, c.sel === 0);
  opt('YES', CX + 34, c.sel === 1);
}

function drawPending(r, u) {
  const s = u.pending.text;
  const w = s.length * 6 + 40, h = 30;
  const x = Math.round(CX - w / 2), y = Math.round(SH / 2 - h / 2);
  logCover(x - 1, y - 1, w + 2, h + 2);
  rect(r, x - 1, y - 1, w + 2, h + 2, C.INK, 1);
  panel(r, x, y, w, h);
  labelC(r, s, CX, y + 11, C.WHITE, 1);
}

// ---- root ----------------------------------------------------------------------------------
function drawRoot(r, u, t) {
  frame(r, 'CAREER', 'FLOODLIGHT FIVES');
  labelC(r, 'CAREER MODE', CX, 30, C.CREAM, 2);
  labelC(r, 'FIVE SEASONS - EIGHT CLUBS - ONE LEAGUE AND A CUP', CX, 54, C.PALE, 1);
  const s = u.saved;
  box(r, 50, 70, 300, 54, s ? 'SAVED CAREER' : 'NO SAVED CAREER', s ? C.PALE : C.STEEL);
  if (s) {
    const club = CLUBS[s.userClub];
    let who = s.mode === 'manager' ? 'MANAGER OF ' + club.name : '';
    if (s.mode === 'player') {
      const p = s.players[s.proId];
      who = F.dispName(p) + ' (' + POS3[p.pos] + ') - ' + club.code;
    }
    labelC(r, who, CX, 91, C.WHITE, 1);
    let when = 'SEASON ' + s.season + ' OF ' + SEASONS;
    if (s.phase === 'season') when += ' - ' + (s.round < ROUNDS ? 'NEXT: ' + ROUND_LABELS[s.round] : '');
    else if (s.phase === 'review') when += ' - SEASON REVIEW';
    else when = 'CAREER COMPLETE';
    labelC(r, when + ' - ' + DIFF_WORD[s.difficulty], CX, 105, C.PALE, 1);
  } else {
    labelC(r, 'START A MANAGER OR A PRO CAREER', CX, 98, C.PALE, 1);
  }
  const items = u.rootItems;
  for (let i = 0; i < items.length; i++) crow(r, items[i].t, CX, 142 + i * 17, u.sel.root === i, undefined, 150);
  footer(r, u, 'ENTER - SELECT   ESC - TITLE');
}

// ---- wizard ---------------------------------------------------------------------------------
function wizFrame(r, u, title) {
  const w = u.wiz;
  frame(r, 'NEW CAREER - ' + title, 'STEP ' + (w.step + 1) + ' OF ' + w.steps.length);
}

function drawWizType(r, u) {
  wizFrame(r, u, 'TYPE');
  labelC(r, 'WHAT KIND OF CAREER?', CX, 28, C.CREAM, 1);
  const sel = u.wiz.mode === 'manager' ? 0 : 1;
  const opts = [
    ['MANAGER', 'TAKE ANY CLUB. PICK THE FIVE AND THE TACTIC,', 'BUY AND SELL, MEET THE BOARD OBJECTIVE.', 'PLAY MATCHES WITH THE WHOLE TEAM OR QUICK-SIM.'],
    ['PRO', 'CREATE A 17-YEAR-OLD FORWARD OR DEFENDER AT A', 'SMALL CLUB. PLAY EACH MATCH AS HIM ALONE OR AS', 'THE WHOLE TEAM. EARN XP, SPEND SKILL POINTS.'],
  ];
  for (let i = 0; i < 2; i++) {
    const y = 44 + i * 78;
    const on = sel === i;
    card(r, 30, y, 340, 70, on);
    label(r, opts[i][0], 50, y + 8, on ? C.WHITE : C.PALE, 2);
    if (on) label(r, '>', 37, y + 12, C.YELLOW, 1);
    for (let k = 1; k < 4; k++) label(r, opts[i][k], 50, y + 18 + k * 12, on ? C.CHALK : C.STEEL, 1);
  }
  footer(r, u, 'UP/DOWN - CHOOSE   ENTER - NEXT   ESC - BACK');
}

function drawWizDiff(r, u) {
  wizFrame(r, u, 'DIFFICULTY');
  labelC(r, 'HOW SHARP ARE THE OPPONENTS IN MATCHES YOU PLAY?', CX, 30, C.CREAM, 1);
  const desc = ['SLOWER OPPONENTS, A WEAKER KEEPER', 'THE CLUBS AS THEY ARE', 'QUICKER, SHARPER OPPONENTS'];
  for (let i = 0; i < 3; i++) {
    const y = 60 + i * 36, on = u.wiz.diff === i;
    hitRow(70, y - 6, 260, 30, on, 0);
    if (on) { bar(r, 70, y + 6, 260, undefined, 30); label(r, '>', 80, y + 6, C.YELLOW, 1); }
    label(r, DIFF_WORD[i], 96, y, DIFF_TINT[i], 1);
    label(r, desc[i], 96, y + 12, on ? C.CHALK : C.STEEL, 1);
  }
  labelC(r, 'QUICK SIMS AND OTHER FIXTURES ARE NOT AFFECTED.', CX, 180, C.PALE, 1);
  footer(r, u, 'UP/DOWN - CHOOSE   ENTER - NEXT   ESC - BACK');
}

function drawWizClub(r, u) {
  wizFrame(r, u, 'CLUB');
  const pro = u.wiz.mode === 'player';
  const ids = pro ? u.wiz.proClubs : [0, 1, 2, 3, 4, 5, 6, 7];
  label(r, 'CLUB', 28, 24, C.STEEL, 1);
  label(r, 'RATING', 150, 24, C.STEEL, 1);
  label(r, pro ? 'YOUR ROLE' : 'BOARD OBJECTIVE', 204, 24, C.STEEL, 1);
  hline(r, 8, 34, SW - 16, C.NAVY);
  const pitch = pro ? 18 : 14;
  for (let i = 0; i < ids.length; i++) {
    const c = ids[i], y = 40 + i * pitch, on = u.wiz.club === c;
    hitRow(8, y - 3, SW - 16, Math.min(pitch, 13), on, 0);
    if (on) { bar(r, 8, y, SW - 16); label(r, '>', 15, y, C.YELLOW, 1); }
    label(r, CLUBS[c].name, 28, y, on ? C.WHITE : CLUBS[c].kit.chip, 1);
    stars(r, CLUBS[c].stars, 150, y);
    if (pro) label(r, 'FIRST-TEAM PLACE', 204, y, on ? C.CHALK : C.PALE, 1);
    else {
      const ob = u.wiz.preview ? u.wiz.preview[c] : null;
      labelFit(r, ob ? ob.text : '', 204, y, MR - 204, on ? C.CHALK : C.PALE, 0);
    }
  }
  // detail of the selected club
  const c = u.wiz.club, cl = CLUBS[c];
  const y = pro ? 104 : 158;
  box(r, 8, y, SW - 16, 40, null);
  kitIcon(r, cl.kit, 20, y + 14);
  label(r, cl.name + ' (' + cl.code + ')', 42, y + 9, cl.kit.chip, 1);
  label(r, 'SQUAD RATING ABOUT ' + cl.base + '  -  ' + cl.stars + ' STAR' + (cl.stars > 1 ? 'S' : ''), 42, y + 23, C.PALE, 1);
  if (pro) {
    labelC(r, 'A PRO STARTS AT ONE OF THE THREE SMALLEST CLUBS.', CX, 164, C.PALE, 1);
    labelC(r, 'PLAY WELL AND BIGGER CLUBS WILL CALL.', CX, 178, C.PALE, 1);
  }
  footer(r, u, 'UP/DOWN - CHOOSE   ENTER - NEXT   ESC - BACK');
}

// Season-1 goals target over the clubs a pro can start at ('6 GOALS' or '5-6 GOALS').
function goalsWord(clubs) {
  let lo = 99, hi = 0;
  for (const c of clubs) { const g = F.proGoalTarget(1, CLUBS[c].stars); if (g < lo) lo = g; if (g > hi) hi = g; }
  return (lo === hi ? String(lo) : lo + '-' + hi) + ' GOALS';
}

function drawWizPos(r, u) {
  wizFrame(r, u, 'POSITION');
  labelC(r, 'WHERE DOES YOUR PRO PLAY?', CX, 30, C.CREAM, 1);
  const rows = [
    [2, 'FORWARD', 'PAC 62  SHO 60  PAS 55  DEF 40', 'SEASON TARGET: ' + goalsWord(u.wiz.proClubs) + ', RISING'],
    [1, 'DEFENDER', 'PAC 60  SHO 42  PAS 56  DEF 60', 'SEASON TARGET: AVERAGE RATING ' + fmtRat(F.PRO_DF_TARGET) + ' (' + F.PRO_MIN_APPS + '+ APPS)'],
  ];
  for (let i = 0; i < 2; i++) {
    const y = 50 + i * 62, on = u.wiz.pos === rows[i][0];
    card(r, 30, y, 340, 54, on);
    if (on) label(r, '>', 37, y + 8, C.YELLOW, 1);
    label(r, rows[i][1], 50, y + 8, on ? C.WHITE : C.PALE, 1);
    label(r, rows[i][2], 50, y + 22, on ? C.CHALK : C.STEEL, 1);
    label(r, rows[i][3], 50, y + 36, on ? C.PALE : C.STEEL, 1);
  }
  labelC(r, 'AGE 17 - HIGH POTENTIAL', CX, 184, C.PALE, 1);
  footer(r, u, 'UP/DOWN - CHOOSE   ENTER - NEXT   ESC - BACK');
}

function drawWizLook(r, u) {
  wizFrame(r, u, 'LOOK');
  labelC(r, 'CHOOSE A LOOK', CX, 30, C.CREAM, 1);
  for (let i = 0; i < LOOKS.length; i++) {
    const x = 28 + i * 44, y = 48, on = u.wiz.look === i;
    card(r, x, y, 36, 46, on);
    head(r, LOOKS[i], x + 6, y + 6, 3);
    labelC(r, String(i + 1), x + 18, y + 52, on ? C.YELLOW : C.PALE, 1);
  }
  head(r, LOOKS[u.wiz.look], CX - 20, 124, 5);
  footer(r, u, 'LEFT/RIGHT - CHOOSE   ENTER - NEXT   ESC - BACK');
}

function drawWizName(r, u, t) {
  wizFrame(r, u, 'NAME');
  const w = u.wiz;
  labelC(r, 'TYPE YOUR PRO\'S SURNAME', CX, 28, C.CREAM, 1);
  labelC(r, 'LETTERS, SPACE, \' AND -, UP TO 9 CHARACTERS', CX, 40, C.PALE, 1);
  // NAME field
  const on0 = w.nameRow === 0, fx = 139;
  if (on0) label(r, '>', fx - 44, 64, C.YELLOW, 1);
  label(r, 'NAME', fx - 32, 64, on0 ? C.WHITE : C.PALE, 1);
  hitText(fx - 48, 56, 122 + 48 + 8, 23, on0, 0);
  rect(r, fx, 58, 122, 19, on0 ? C.YELLOW : C.SLATE, 1);
  rect(r, fx + 1, 59, 120, 17, C.NIGHT, 1);
  label(r, w.name, fx + 6, 60, C.WHITE, 2);
  if (Math.floor(t * 3) & 1 && w.name.length < 9) rect(r, fx + 6 + w.name.length * 12, 74, 10, 2, C.YELLOW, 1);
  // preview
  const trimmed = w.name.trim();
  const valid = F.validSurname(trimmed);
  labelC(r, 'SHOWN AS', CX, 90, C.STEEL, 1);
  labelC(r, valid ? w.first.charAt(0) + '. ' + trimmed : '-', CX, 102, valid ? C.WHITE : C.SALMON, 1);
  labelC(r, 'FIRST NAME ' + w.first, CX, 114, C.PALE, 1);
  crow(r, 'RANDOM NAME', CX, 138, w.nameRow === 1, undefined, 130);
  crow(r, 'DONE', CX, 155, w.nameRow === 2, valid ? C.PALE : C.SLATE, 130);
  if (!valid) labelC(r, trimmed.length === 0 ? 'THE NAME IS EMPTY' : 'SPACES, - AND \' ONLY BETWEEN LETTERS', CX, 180, C.SALMON, 1);
  else labelC(r, 'TYPE ON ANY ROW - BACKSPACE DELETES', CX, 180, C.PALE, 1);
  footer(r, u, 'ENTER - OK   ESC - BACK');
}

function drawWizConfirm(r, u) {
  wizFrame(r, u, 'CONFIRM');
  const w = u.wiz, cl = CLUBS[w.club];
  labelC(r, 'READY TO START?', CX, 28, C.CREAM, 1);
  const L = [];
  L.push(['CAREER', w.mode === 'manager' ? 'MANAGER' : 'PRO']);
  L.push(['DIFFICULTY', DIFF_WORD[w.diff]]);
  L.push(['CLUB', cl.name]);
  if (w.mode === 'manager') {
    const ob = w.preview ? w.preview[w.club] : null;
    L.push(['OBJECTIVE', ob ? ob.text : '-']);
  } else {
    L.push(['PLAYER', w.first.charAt(0) + '. ' + w.name.trim() + ', ' + POS_WORD[w.pos]]);
    L.push(['AGE', '17']);
  }
  const bh = 16 + L.length * 15, by = 42;
  box(r, 40, by, 320, bh, null);
  for (let i = 0; i < L.length; i++) {
    label(r, L[i][0], 54, 52 + i * 15, C.STEEL, 1);
    labelFit(r, L[i][1], 136, 52 + i * 15, 180, i === 2 ? cl.kit.chip : C.WHITE, 0);
  }
  kitIcon(r, cl.kit, 333, 52);
  if (w.mode === 'player') head(r, LOOKS[w.look], 326, 78, 3);
  crow(r, 'START CAREER', CX, by + bh + 20, w.confirmRow === 0, undefined, 150);
  crow(r, 'CHANGE', CX, by + bh + 37, w.confirmRow === 1, undefined, 150);
  footer(r, u, 'ENTER - SELECT   ESC - BACK');
}

// ---- hub ------------------------------------------------------------------------------------
function drawHub(r, u, t) {
  const s = u.state, uc = s.userClub, cl = CLUBS[uc];
  const pro = F.proPlayer(s);
  frame(r, cl.name, 'SEASON ' + s.season + '/' + SEASONS + '  ' + (s.round < ROUNDS ? ROUND_LABELS[s.round] : ''));
  // window line
  if (s.window === 1 && s.mode === 'manager') {
    rect(r, 1, 18, SW - 2, 13, C.NAVY, 1);
    labelC(r, 'TRANSFER WINDOW OPEN - CLOSES AT KICK-OFF', CX, 21, C.G5, 1);
  }
  // menu (left)
  const items = u.hubItems;
  // (a manager's 11 rows are set 12 px apart, from higher up, to end above the news)
  const mgr = s.mode === 'manager', my = mgr ? 37 : 41, pitch = mgr ? 12 : 13;
  for (let i = 0; i < items.length; i++) {
    const it = items[i], y = my + i * pitch, on = u.sel.hub === i;
    let tint = C.CHALK;
    if (it.id === 'play') tint = C.WHITE;
    if (it.id === 'save') tint = C.PALE;
    row(r, it.t, 24, y, on, tint, 162, pitch);
    if (it.id === 'pro' && s.pro.points > 0) label(r, s.pro.points + ' PT' + (s.pro.points > 1 ? 'S' : ''), 112, y, Math.floor(t * 2) & 1 ? C.YELLOW : C.ORANGE, 1);
    if (it.id === 'phone' && u.unread > 0) label(r, u.unread + ' NEW', 112, y, Math.floor(t * 2) & 1 ? C.YELLOW : C.ORANGE, 1);
    if (it.id === 'transfers') label(r, s.window ? 'OPEN' : '', 112, y, C.G5, 1);
  }
  // fixture box (right)
  const bx = 186, bw = SW - 8 - bx, bc = bx + (bw >> 1), br = bx + bw - 7;
  const fi = F.userFixtureIndex(s, s.round);
  const kind = ROUND_KIND[s.round];
  box(r, bx, 36, bw, 60, 'THIS ROUND: ' + ROUND_LABELS[s.round] + ' ' + (kind === 'L' ? 'LEAGUE' : 'CUP'));
  if (fi >= 0) {
    const fx = F.fixturesOf(s, s.round)[fi];
    scoreLineVs(r, fx[0], fx[1], bc, 54);
    const home = fx[0] === uc;
    const opp = home ? fx[1] : fx[0];
    label(r, home ? 'HOME' : 'AWAY', bx + 7, 80, home ? C.G5 : C.ORANGE, 1);
    // strengths labelled by side: 'YOU 68  CAS 76  2ND'
    let x = labelR(r, kind === 'L' && s.table[opp].p > 0 ? ord(F.positionOf(s, opp)) : '', br, 80, C.PALE);
    if (x < br) x -= 12;
    x = labelR(r, String(F.clubStrength(s, opp)), x, 80, C.CHALK);
    x = labelR(r, clubCode(opp) + ' ', x, 80, clubChip(opp));
    x = labelR(r, String(F.clubStrength(s, uc)), x - 12, 80, C.CHALK);
    labelR(r, 'YOU ', x, 80, C.YELLOW);
  } else {
    labelC(r, 'NO MATCH THIS ROUND', bc, 58, C.PALE, 1);
    labelC(r, kind === 'L' ? '' : 'OUT OF THE CUP', bc, 74, C.SALMON, 1);
  }
  // club / pro box
  const lx = bx + 7;
  box(r, bx, 101, bw, 62, null);
  if (!pro) {
    const pos = F.positionOf(s, uc), played = s.table[uc].p;
    label(r, 'POSITION', lx, 107, C.STEEL, 1);
    labelR(r, played > 0 ? ord(pos) : '-', br, 107, C.WHITE);
    label(r, 'BUDGET', lx, 120, C.STEEL, 1);
    labelR(r, money(s.clubs[uc].budget), br, 120, C.G5);
    const tired = tiredCount(s);
    if (tired > 0) {
      labelC(r, tired + ' STARTER' + (tired > 1 ? 'S' : '') + ' TIRED - SQUAD', bc, 133, Math.floor(t * 2) & 1 ? C.SALMON : C.ORANGE, 1);
    } else {
      label(r, 'STRENGTH', lx, 133, C.STEEL, 1);
      labelR(r, String(F.clubStrength(s, uc)), br, 133, C.CHALK);
    }
    const ob = s.objective;
    if (ob) {
      label(r, 'BOARD', lx, 146, C.STEEL, 1);
      const ontrack = played === 0 ? C.CHALK : pos <= ob.target ? C.G5 : C.SALMON;
      labelFit(r, ob.text, lx + 42, 146, br - lx - 42, ontrack, 2);
    }
  } else {
    const ovr = overall(pro);
    label(r, F.dispName(pro), lx, 107, C.YELLOW, 1);
    labelR(r, 'OVR ' + ovr, br, 107, C.WHITE);
    label(r, 'XP', lx, 120, C.STEEL, 1);
    meter(r, s.pro.xp / XP_PER_POINT, lx + 24, 121, 96, C.LIME);
    labelR(r, s.pro.xp + '/' + XP_PER_POINT, br, 120, C.CHALK);
    label(r, 'POINTS', lx, 133, C.STEEL, 1);
    labelR(r, String(s.pro.points), br, 133, s.pro.points > 0 ? C.YELLOW : C.CHALK);
    const tg = s.pro.target, ps = pro.s;
    label(r, 'TARGET', lx, 146, C.STEEL, 1);
    if (tg && tg.kind === 'goals') {
      labelR(r, ps.goals + '/' + tg.value + ' GOALS', br, 146, ps.goals >= tg.value ? C.G5 : C.CHALK);
    } else if (tg) {
      const avg = F.avgRating(ps);
      labelR(r, (ps.apps ? fmtRat(avg) : '-') + '/' + fmtRat(tg.value) + ' (' + ps.apps + '/8)', br, 146,
        ps.apps >= 8 && avg >= tg.value ? C.G5 : C.CHALK);
    }
  }
  // news
  hline(r, 8, 169, SW - 16, C.NAVY);
  label(r, 'NEWS', ML, 175, C.PALE, 1);
  const n = s.news.length;
  for (let i = 0; i < 3 && i < n; i++) {
    labelFit(r, s.news[n - 1 - i], 46, 175 + i * 10, MR - 46, i === 0 ? C.WHITE : C.PALE, 0);
  }
  footer(r, u, 'ENTER - SELECT   ESC - SAVE, CAREER MENU');
}

// "BRK  V  DUN" at scale 2 centred on cx.
function scoreLineVs(r, h, a, cx, y) {
  label(r, clubCode(h), cx - 66, y, clubChip(h), 2);
  labelC(r, 'V', cx, y + 4, C.STEEL, 1);
  label(r, clubCode(a), cx + 30, y, clubChip(a), 2);
}

// ---- pre-match ----------------------------------------------------------------------------
const CTL_X = 22, CTL_W = 108;       // a pro's CONTROL row: its left edge, the width of the choice
function drawPrematch(r, u, t) {
  const sp = u.preview, ps = u.previewState;
  frame(r, sp.label + ' - ' + KIND_NAME[sp.kind], 'SEASON ' + sp.season + '/' + SEASONS);
  for (let side = 0; side < 2; side++) {
    const c = side ? sp.away : sp.home, x = side ? 204 : 8;
    const you = side === sp.human;
    box(r, x, 22, 188, 132, null);
    kitIcon(r, sp.kits[side * 5 + 1], x + 8, 30);
    kitIcon(r, sp.kits[side * 5], x + 21, 30);
    label(r, CLUBS[c].name, x + 38, 28, clubChip(c), 1);
    label(r, (side ? 'AWAY' : 'HOME') + (you ? ' - YOU' : ''), x + 38, 40, you ? C.YELLOW : C.PALE, 1);
    label(r, 'STRENGTH', x + 8, 56, C.STEEL, 1);
    // the five shown (auto-rotation may differ from the stored line-up), same rule as clubStrength
    let sum = 0;
    for (let i = 0; i < 5; i++) sum += slotOverall(ps.players[sp.pids[side * 5 + i]], i);
    label(r, String(Math.round(sum / 5)), x + 62, 56, C.WHITE, 1);
    labelR(r, 'OVR', x + 152, 56, C.STEEL);
    labelR(r, 'FIT', x + 180, 56, C.STEEL);
    hline(r, x + 5, 67, 178, C.NAVY);
    for (let i = 0; i < 5; i++) {
      const pid = sp.pids[side * 5 + i], p = ps.players[pid], y = 74 + i * 15;
      const isPro = pid === ps.proId;
      if (isPro) bar(r, x + 3, y, 182);
      label(r, SLOT3[i], x + 8, y, C.STEEL, 1);
      labelFit(r, F.dispName(p), x + 28, y, 96, isPro ? C.YELLOW : C.CHALK, 0);
      const so = slotOverall(p, i);
      labelR(r, String(so), x + 152, y, attrTint(so));
      labelR(r, String(p.fit), x + 180, y, fitTint(p.fit));
    }
  }
  // footer info. A pro has the CONTROL row here (docs/specs/career-control.md): '<' the choice
  // '>' (only his own player, or the whole team: LEFT / RIGHT, or a tap on the row) and what
  // the pass key does with it.
  if (u.state.mode === 'manager') {
    labelFit(r, 'YOU CONTROL THE WHOLE TEAM - ' + keyLabel(0, 'pass') + ' SWITCHES PLAYER', 10, 162, SW - 20, C.PALE, 1);
  } else {
    const team = F.teamControl(ps);
    label(r, 'CONTROL', CTL_X, 162, C.WHITE, 1);
    label(r, '<', CTL_X + 50, 162, C.YELLOW, 1);
    labelFit(r, team ? 'THE WHOLE TEAM' : 'ONLY ' + F.dispName(ps.players[ps.proId]), CTL_X + 60, 162, CTL_W, team ? C.G5 : C.YELLOW, 1);
    label(r, '>', CTL_X + 62 + CTL_W, 162, C.YELLOW, 1);
    labelFit(r, keyLabel(0, 'pass') + (team ? ' SWITCHES PLAYER' : ' CALLS FOR THE BALL'), CTL_X + 76 + CTL_W, 162, SW - 10 - (CTL_X + 76 + CTL_W), C.PALE, 0);
    hitKey(CTL_X - 4, 157, 74 + CTL_W + 8, 17, UI.RIGHT);
  }
  // tactics: 'TACTIC BALANCED  -  CAS ATTACKING'
  const me = sp.human === 0 ? sp.home : sp.away, opp = sp.human === 0 ? sp.away : sp.home;
  const tMe = TACTICS[ps.clubs[me].tactic] || '-', tOpp = TACTICS[ps.clubs[opp].tactic] || '-';
  const tl = 'TACTIC ' + tMe + '  -  ' + clubCode(opp) + ' ' + tOpp;
  let x = Math.round(CX - tl.length * 3);
  label(r, 'TACTIC', x, 175, C.STEEL, 1); x += 42;
  label(r, tMe, x, 175, tacticTint(ps.clubs[me].tactic), 1); x += tMe.length * 6;
  label(r, '-', x + 12, 175, C.STEEL, 1); x += 30;
  label(r, clubCode(opp), x, 175, clubChip(opp), 1); x += 24;
  label(r, tOpp, x, 175, tacticTint(ps.clubs[opp].tactic), 1);
  labelC(r, 'DIFFICULTY ' + DIFF_WORD[u.state.difficulty] + (sp.kind !== 'L' ? ' - LEVEL AT FULL TIME: PENALTIES' : ''), CX, 188, C.PALE, 1);
  const ready = u.now >= u.guardUntil;
  footer(r, u, '', 'ESC - BACK');
  if (!(u.msg && u.now < u.msgUntil)) {
    label(r, 'ENTER - KICK OFF', ML, FY, ready && (Math.floor(t * 2) & 1) ? C.WHITE : C.CHALK, 1);
    hitPrompt('ENTER - KICK OFF', ML, FY);
    if (u.state.mode === 'manager') { label(r, 'LEFT - SQUAD', 136, FY, C.PALE, 1); hitPrompt('LEFT - SQUAD', 136, FY); }
    else label(r, 'LEFT/RIGHT - CONTROL', 136, FY, C.PALE, 1);
  }
}
export function tacticTint(t) { return t === 0 ? C.SKY : t === 2 ? C.ORANGE : C.WHITE; }

// ---- report ---------------------------------------------------------------------------------
function scorerRows(fx, team) {
  const rows = [];
  for (const g of fx.goals) {
    if (g.t !== team) continue;
    const key = g.og ? 'OG' + g.pid : 'P' + g.pid;
    let rw = null;
    for (const x of rows) if (x.key === key) rw = x;
    if (!rw) { rw = { key, pid: g.pid, og: g.og, mins: [] }; rows.push(rw); }
    rw.mins.push(g.min);
  }
  return rows;
}

function drawReport(r, u, t) {
  const s = u.state, rep = s.report, fx = rep.fixture;
  const pages = fx ? 2 : 1;
  frame(r, rep.label + ' - ' + KIND_NAME[rep.kind], 'SEASON ' + rep.season + '/' + SEASONS + '  PAGE ' + (u.page + 1) + '/' + pages);
  const last = u.page === pages - 1;
  if (fx && u.page === 0) {
    scoreLine(r, fx.home, fx.away, fx.hg, fx.ag, CX, 25, 2);
    const side = fx.human, mine = side === 0 ? fx.hg : fx.ag, theirs = side === 0 ? fx.ag : fx.hg;
    let verdict = mine > theirs ? 'WIN' : mine < theirs ? 'DEFEAT' : 'DRAW';
    let tint = mine > theirs ? C.G5 : mine < theirs ? C.SALMON : C.CHALK;
    if (fx.pens) {
      const pm = side === 0 ? fx.pens[0] : fx.pens[1], pt = side === 0 ? fx.pens[1] : fx.pens[0];
      verdict = (pm > pt ? 'WON ' : 'LOST ') + pm + '-' + pt + ' ON PENALTIES';
      tint = pm > pt ? C.G5 : C.SALMON;
    }
    labelC(r, verdict, CX, 48, tint, 1);
    labelC(r, fx.played === 2 ? 'PLAYED TO ' + (fx.simFrom | 0) + '\' - REST SIMULATED' : fx.played ? 'PLAYED' : 'SIMULATED', CX, 60, C.PALE, 1);
    hline(r, 8, 72, SW - 16, C.NAVY);
    for (let team = 0; team < 2; team++) {
      const x = team ? 210 : 14, c = team ? fx.away : fx.home;
      label(r, clubCode(c) + ' SCORERS', x, 78, clubChip(c), 1);
      const rows = scorerRows(fx, team);
      if (!rows.length) label(r, '-', x, 92, C.STEEL, 1);
      const cap = rows.length > 8 ? 7 : 8;
      for (let i = 0; i < rows.length && i < cap; i++) {
        const rw = rows[i], y = 92 + i * 10;
        const p = rw.pid >= 0 ? s.players[rw.pid] : null;
        const nm = p ? F.dispName(p) : '?';
        const isPro = rw.pid === s.proId && !rw.og;
        labelFit(r, rw.og ? nm + ' OG' : nm, x, y, 96, rw.og ? C.SALMON : isPro ? C.YELLOW : C.CHALK, 0);
        const shown = rw.mins.length > 3 ? 2 : rw.mins.length;
        let m = '';
        for (let k = 0; k < shown; k++) m += (k ? ' ' : '') + rw.mins[k] + '\'';
        if (rw.mins.length > shown) m += ' +' + (rw.mins.length - shown);
        labelFit(r, m, x + 102, y, 72, C.PALE, 0);
      }
      if (rows.length > 8) label(r, '+' + (rows.length - 7) + ' MORE', x, 92 + 7 * 10, C.PALE, 1);
    }
    hline(r, 8, 174, SW - 16, C.NAVY);
    labelC(r, 'SHOTS', CX, 180, C.STEEL, 1);
    num(r, fx.shots[0], CX - 30, 180, C.CHALK, 1, 1); label(r, String(fx.shots[1]), CX + 30, 180, C.CHALK, 1);
    labelC(r, 'SAVES', CX, 192, C.STEEL, 1);
    num(r, fx.saves[0], CX - 30, 192, C.CHALK, 1, 1); label(r, String(fx.saves[1]), CX + 30, 192, C.CHALK, 1);
  } else {
    // ratings (when there was a fixture)
    if (fx) {
      const side = fx.human, c = side ? fx.away : fx.home;
      label(r, 'YOUR RATINGS - ' + clubCode(c), 12, 25, C.PALE, 1);
      for (let i = 0; i < 5; i++) {
        const gi = side * 5 + i, pid = fx.pids[gi], p = s.players[pid], y = 39 + i * 12;
        const isPro = pid === s.proId;
        if (isPro) bar(r, 8, y, 186, undefined, 12);
        // GK J. SURNAME 2G 1A 7.4: name 32..128, goals 134.., assists 156.., rating ..190
        label(r, SLOT3[i], 12, y, C.STEEL, 1);
        labelFit(r, F.dispName(p), 32, y, 96, isPro ? C.YELLOW : C.CHALK, 0);
        let g = 0, a = 0;
        for (const x of fx.goals) { if (x.og) continue; if (x.pid === pid) g++; if (x.aid === pid) a++; }
        if (g) label(r, g + 'G', 134, y, C.G5, 1);
        if (a) label(r, a + 'A', 154, y, C.PALE, 1);
        rating(r, fx.ratings[gi], 190, y, ratTint(fx.ratings[gi]), 1);
      }
    } else {
      label(r, 'NO MATCH FOR YOU', 12, 39, C.PALE, 1);
      label(r, 'THIS ROUND', 12, 51, C.PALE, 1);
    }
    // other results
    label(r, 'OTHER RESULTS', 212, 25, C.PALE, 1);
    let k = 0;
    for (let i = 0; i < rep.results.length; i++) {
      if (fx && i === fx.fi) continue;
      label(r, resultLine(rep.results[i]), 212, 39 + k * 12, C.CHALK, 1);
      k++;
    }
    if (!k) label(r, '-', 212, 39, C.STEEL, 1);
    hline(r, 8, 104, SW - 16, C.NAVY);
    // position, money, xp
    let y = 110;
    label(r, 'LEAGUE POSITION', 12, y, C.STEEL, 1);
    labelR(r, ord(rep.pos), 190, y, C.WHITE);
    if (s.mode === 'player') {
      // the pro is paid each round; the gate goes to the club
      const wage = rep.wage !== undefined ? rep.wage : s.pro.wage;
      label(r, 'WAGE EARNED', 212, y, C.STEEL, 1);
      labelR(r, '+' + money(wage), MR, y, C.G5);
    } else if (rep.gate > 0) {
      label(r, 'GATE MONEY', 212, y, C.STEEL, 1);
      labelR(r, '+' + money(rep.gate), MR, y, C.G5);
    }
    y += 12;
    if (s.mode === 'player') {
      label(r, 'XP EARNED', 12, y, C.STEEL, 1);
      labelR(r, '+' + rep.xp, 190, y, C.LIME);
      label(r, 'SKILL POINTS', 212, y, C.STEEL, 1);
      labelR(r, rep.points > 0 ? '+' + rep.points : '0', MR, y, rep.points > 0 ? C.YELLOW : C.CHALK);
    } else {
      label(r, 'BUDGET', 12, y, C.STEEL, 1);
      labelR(r, money(s.clubs[s.userClub].budget), 190, y, C.G5);
    }
    hline(r, 8, 136, SW - 16, C.NAVY);
    y = 142;
    const news = rep.news || [];
    const start = news.length > 5 ? news.length - 5 : 0;
    for (let i = start; i < news.length; i++) {
      labelFit(r, news[i], 12, y, MR - 12, C.CHALK, 0);
      y += 12;
    }
  }
  let next = 'NEXT';
  if (last) next = s.phase === 'review' ? 'SEASON REVIEW' : s.phase === 'done' ? 'CAREER SUMMARY' : 'CONTINUE';
  footer(r, u, 'ENTER - ' + next + (u.page > 0 ? '   ESC - BACK' : ''));
}

// ---- squad ----------------------------------------------------------------------------------
function drawSquad(r, u) {
  const s = u.state, club = s.clubs[s.userClub];
  frame(r, 'SQUAD - ' + CLUBS[s.userClub].name, 'STRENGTH ' + F.clubStrength(s, s.userClub) + '  ' + club.squad.length + '/10');
  // NAME 70..142 (12 characters), the INJ / BAN tag at 146, then right-aligned columns
  const cols = [['CON', 196], ['AGE', 218], ['OVR', 242], ['PAC', 266], ['SHO', 290], ['PAS', 314], ['DEF', 338], ['GK', 362], ['FIT', 388]];
  label(r, 'SLOT', 12, 23, C.STEEL, 1); label(r, 'POS', 44, 23, C.STEEL, 1); label(r, 'NAME', 70, 23, C.STEEL, 1);
  for (const [n, x] of cols) labelR(r, n, x, 23, C.STEEL);
  hline(r, 6, 32, SW - 12, C.NAVY);
  const rows = u.squadRows;
  let extra = 0;
  for (let i = 0; i < rows.length; i++) {
    const rw = rows[i];
    let y = 37 + i * 12;
    if (rw.kind !== 'p') y = 37 + 10 * 12 + 5 + 13 * extra++;     // TACTIC, AUTO-ROTATE, AUTO-PICK
    const on = u.sel.squad === i;
    if (rw.kind === 'p') {
      const p = s.players[rw.pid], marked = u.mark === rw.pid;
      hitRow(6, y - 2, SW - 12, 12, on, 0);
      if (marked) bar(r, 6, y, SW - 12, C.PURPLE, 12);
      else if (on) bar(r, 6, y, SW - 12, undefined, 12);
      if (on) label(r, '>', 4 + 2, y, C.YELLOW, 1);
      label(r, rw.slot >= 0 ? SLOT3[rw.slot] : 'SUB', 16, y, rw.slot >= 0 ? C.PALE : C.STEEL, 1);
      label(r, POS3[p.pos], 46, y, C.STEEL, 1);
      const tag = outTag(p);
      labelFit(r, F.dispName(p), 70, y, 72, tag ? C.STEEL : on || marked ? C.WHITE : rw.slot >= 0 ? C.CHALK : C.PALE, 0);
      if (tag) label(r, tag.t, 146, y, tag.tint, 1);
      labelR(r, String(p.con), 196, y, p.con <= 1 ? C.ORANGE : C.PALE);
      labelR(r, String(p.age), 218, y, C.CHALK);
      const o = rw.slot >= 0 ? slotOverall(p, rw.slot) : overall(p);
      labelR(r, String(o), 242, y, rw.slot >= 0 && o < overall(p) - 3 ? C.SALMON : C.WHITE);
      const v = [p.pac, p.sho, p.pas, p.def, p.gk];
      for (let k = 0; k < 5; k++) labelR(r, String(v[k]), cols[3 + k][1], y, attrTint(v[k]));
      labelR(r, String(p.fit), 388, y, fitTint(p.fit));
      if (i === 4 && rows[5] && rows[5].kind === 'p') hline(r, 6, y + 9, SW - 12, C.SLATE);
    } else if (rw.kind === 'tactic') {
      row(r, 'TACTIC', 18, y, on, C.CHALK, SW - 12);
      const tn = TACTICS[club.tactic];
      label(r, '<', 124, y, on ? C.YELLOW : C.STEEL, 1);
      labelC(r, tn, 166, y, tacticTint(club.tactic), 1);
      label(r, '>', 202, y, on ? C.YELLOW : C.STEEL, 1);
    } else if (rw.kind === 'rotate') {
      row(r, 'AUTO-ROTATE', 18, y, on, C.CHALK, SW - 12);
      const onoff = s.autoRotate ? 'ON' : 'OFF';
      label(r, '<', 124, y, on ? C.YELLOW : C.STEEL, 1);
      labelC(r, onoff, 166, y, s.autoRotate ? C.G5 : C.PALE, 1);
      label(r, '>', 202, y, on ? C.YELLOW : C.STEEL, 1);
      const tired = tiredCount(s);
      label(r, s.autoRotate ? 'RESTS TIRED STARTERS' : tired > 0 ? tired + ' STARTER' + (tired > 1 ? 'S' : '') + ' TIRED' : 'STARTERS FIT',
        222, y, !s.autoRotate && tired > 0 ? C.SALMON : C.PALE, 1);
    } else {
      row(r, 'AUTO-PICK BEST FIVE', 18, y, on, C.CHALK, SW - 12);
    }
  }
  const sel = rows[u.sel.squad];
  let prompt = 'ENTER - MARK   RIGHT - CARD   ESC - BACK';
  const selP = sel && sel.kind === 'p' ? s.players[sel.pid] : null;
  if (u.mark >= 0) prompt = 'ENTER - SWAP WITH MARKED   ESC - UNMARK';
  else if (selP && outTag(selP)) prompt = statusText(selP) + (sel.slot >= 0 ? ' - COVERED IN MATCHES' : '') + '   ESC - BACK';
  else if (sel && sel.kind === 'tactic') prompt = 'LEFT/RIGHT - CHANGE TACTIC   ESC - BACK';
  else if (sel && sel.kind === 'rotate') prompt = 'LEFT/RIGHT - AUTO-ROTATE ON/OFF   ESC - BACK';
  else if (sel && sel.kind === 'auto') prompt = 'ENTER - PICK THE BEST FIVE   ESC - BACK';
  footer(r, u, prompt);
}

// ---- player card ----------------------------------------------------------------------------
// The OVR badge, top right.
function ovrBadge(r, ovr) {
  rect(r, 326, 22, 64, 36, C.SLATE, 1);
  rect(r, 327, 23, 62, 34, C.NAVY, 1);
  labelC(r, 'OVR', 358, 26, C.PALE, 1);
  labelC(r, String(ovr), 358, 38, C.WHITE, 2);
}

// 'APPS GOALS ASSISTS AVG' for this season and the career, header at y.
function seasonStats(r, p, y) {
  const hdr = ['APPS', 'GOALS', 'ASSISTS', 'AVG'];
  const xs = [184, 246, 316, 386];
  for (let k = 0; k < 4; k++) labelR(r, hdr[k], xs[k], y, C.STEEL);
  const st = [['THIS SEASON', p.s], ['CAREER', p.c]];
  for (let i = 0; i < 2; i++) {
    const yy = y + 13 + i * 13, q = st[i][1];
    label(r, st[i][0], 12, yy, C.PALE, 1);
    labelR(r, String(q.apps), xs[0], yy, C.CHALK);
    labelR(r, String(q.goals), xs[1], yy, C.CHALK);
    labelR(r, String(q.assists), xs[2], yy, C.CHALK);
    if (q.apps > 0) rating(r, F.avgRating(q), xs[3], yy, ratTint(F.avgRating(q)), 1);
    else labelR(r, '-', xs[3], yy, C.STEEL);
  }
}

function drawCard(r, u) {
  const s = u.state, p = s.players[u.cardPid];
  const isPro = p.id === s.proId;
  const prospect = s.academy && s.academy.prospects.indexOf(p.id) >= 0;
  frame(r, 'PLAYER CARD', p.club >= 0 ? CLUBS[p.club].name : p.club === -1 ? 'FREE AGENT' : prospect ? 'ACADEMY PROSPECT' : 'RETIRED', prospect ? C.G5 : clubChip(p.club));
  label(r, F.dispName(p), 12, 25, isPro ? C.YELLOW : C.WHITE, 2);
  const head1 = POS_WORD[p.pos] + ' - AGE ' + p.age + (isPro ? ' - YOU' : '');
  label(r, head1, 12, 46, C.PALE, 1);
  const st = statusText(p);
  if (st) label(r, '- ' + st, 12 + (head1.length + 1) * 6, 46, p.inj > 0 ? C.RED : p.ban > 0 ? C.YELLOW : C.ORANGE, 1);
  ovrBadge(r, overall(p));
  hline(r, 8, 63, SW - 16, C.NAVY);
  const keys = ['pac', 'sho', 'pas', 'def', 'gk'], names = ['PACE', 'SHOOTING', 'PASSING', 'DEFENDING', 'KEEPING'];
  for (let i = 0; i < 5; i++) {
    const y = 70 + i * 13, v = p[keys[i]];
    // attributes that do not count for his position are dimmed
    const used = p.pos === 0 ? (i === 2 || i === 4) : i < 4;
    label(r, names[i], 12, y, used ? C.PALE : C.SLATE, 1);
    labelR(r, String(v), 106, y, used ? attrTint(v) : C.SLATE);
    attrBar(r, v, 114, y + 2, 84, used ? attrTint(v) : C.SLATE);
  }
  const info = [
    ['POTENTIAL', potBand(p), C.CHALK],
    ['VALUE', money(p.val), C.G5],
    ['FITNESS', String(p.fit), fitTint(p.fit)],
  ];
  if (p.club >= 0 && p.club !== s.userClub && s.mode === 'manager') info.push(['PRICE', money(F.buyPrice(s, p.id)), C.CHALK]);
  if (p.club === -1) info.push(['PRICE', money(F.buyPrice(s, p.id)), C.CHALK]);
  if (p.club >= 0 && s.mode === 'manager') info.push(['CONTRACT', p.con + ' SEASON' + (p.con === 1 ? '' : 'S'), p.con <= 1 ? C.ORANGE : C.CHALK]);
  for (let i = 0; i < info.length; i++) {
    const y = 70 + i * 13;
    label(r, info[i][0], 232, y, C.STEEL, 1);
    labelR(r, info[i][1], MR, y, info[i][2]);
  }
  hline(r, 8, 138, SW - 16, C.NAVY);
  seasonStats(r, p, 145);
  if (p.pos === 0) label(r, 'CLEAN SHEETS ' + p.s.cs + '   SAVES ' + p.s.saves + ' (THIS SEASON)', 12, 188, C.PALE, 1);
  footer(r, u, 'ENTER/ESC - BACK');
}

// ---- my pro ---------------------------------------------------------------------------------
// Overall gained per attribute point (a weight from model.js): '+.4', '+1.0', '<.1'.
function gainText(w) {
  if (!(w > 0)) return '+0';
  const k = Math.round(w * 100);                 // hundredths: 0.4 -> '+.4', 0.25 -> '+.25'
  if (k === 0) return '<.01';
  if (k >= 100) return '+' + Math.floor(k / 100) + '.' + Math.floor((k % 100) / 10);
  return '+.' + (k % 10 === 0 ? String(k / 10) : (k < 10 ? '0' : '') + k);
}
// How far the exact overall is from the shown one to the next (0..1), -1 when unknown.
function ovrFraction(p, ovr) {
  if (typeof M.overallExact !== 'function') return -1;
  const f = M.overallExact(p) - (ovr - 0.5);
  return f !== f ? -1 : f < 0 ? 0 : f > 0.999 ? 0.999 : f;
}

function drawPro(r, u, t) {
  const s = u.state, p = F.proPlayer(s), pr = s.pro;
  frame(r, 'MY PRO - ' + F.dispName(p), CLUBS[p.club].name, clubChip(p.club));
  const ovr = overall(p);
  label(r, POS_WORD[p.pos] + ' - AGE ' + p.age, 12, 25, C.PALE, 1);
  label(r, 'SKILL POINTS', 170, 25, C.STEEL, 1);
  label(r, String(pr.points), 254, 25, pr.points > 0 ? (Math.floor(t * 2) & 1 ? C.YELLOW : C.ORANGE) : C.CHALK, 1);
  ovrBadge(r, ovr);
  // XP to the next skill point, and the overall's way to its next point
  label(r, 'XP', 12, 38, C.STEEL, 1);
  meter(r, pr.xp / XP_PER_POINT, 90, 39, 150, C.LIME);
  label(r, pr.xp + '/' + XP_PER_POINT, 248, 38, C.CHALK, 1);
  label(r, 'TO OVR ' + (ovr + 1), 12, 50, C.STEEL, 1);
  const frac = ovrFraction(p, ovr);
  meter(r, frac >= 0 ? frac : 0, 90, 51, 150, C.SKY);
  if (frac >= 0) label(r, Math.floor(frac * 100 + 1e-6) + '%', 248, 50, C.CHALK, 1);      // 57.6 is 57.5999...
  hline(r, 8, 63, SW - 16, C.NAVY);
  // per attribute: value, bar, [+] when a point can go there, overall gained per point
  const wts = M.WEIGHTS ? M.WEIGHTS[p.pos] : null;
  for (let i = 0; i < 4; i++) {
    const y = 70 + i * 15, on = u.sel.pro === i, v = p[ATTR_KEYS[i]];
    hitRow(8, y - 3, 256, 13, on, 0);
    if (on) { bar(r, 8, y, 256); label(r, '>', 12, y, C.YELLOW, 1); }
    label(r, ATTR_NAMES[i], 24, y, on ? C.WHITE : C.CHALK, 1);
    labelR(r, String(v), 112, y, attrTint(v));
    attrBar(r, v, 120, y + 2, 70);
    if (pr.points > 0 && v < 99) label(r, '[+]', 198, y, on ? C.YELLOW : C.PALE, 1);
    if (wts) label(r, gainText(wts[ATTR_KEYS[i]]), 226, y, on ? C.WHITE : C.PALE, 1);
  }
  // right side: target, wage, earnings
  const tg = pr.target, ps = p.s;
  const rx = 278;
  label(r, 'TARGET', rx, 70, C.STEEL, 1);
  if (tg && tg.kind === 'goals') {
    label(r, ps.goals + ' OF ' + tg.value + ' GOALS', rx, 82, ps.goals >= tg.value ? C.G5 : C.CHALK, 1);
  } else if (tg) {
    label(r, 'AVG ' + fmtRat(tg.value) + ', 8+ APPS', rx, 82, C.CHALK, 1);
    label(r, 'NOW ' + (ps.apps ? fmtRat(F.avgRating(ps)) : '-') + ' IN ' + ps.apps, rx, 94, ps.apps >= 8 && F.avgRating(ps) >= tg.value ? C.G5 : C.PALE, 1);
  }
  label(r, 'MET: +3 POINTS', rx, 106, C.PALE, 1);
  label(r, 'WAGE', rx, 122, C.STEEL, 1);
  labelR(r, money(pr.wage) + '/WK', MR, 122, C.CHALK);
  label(r, 'EARNED', rx, 134, C.STEEL, 1);
  labelR(r, money(pr.earnings), MR, 134, C.G5);
  hline(r, 8, 148, SW - 16, C.NAVY);
  seasonStats(r, p, 155);
  const why = wts ? '+.N = OVR PER POINT   ' : '';
  footer(r, u, (pr.points > 0 ? 'ENTER - SPEND   ' : 'XP ' + XP_PER_POINT + ' = 1 POINT   ') + why + 'ESC - BACK');
}

// ---- table ----------------------------------------------------------------------------------
const TCOLS = [['P', 196], ['W', 222], ['D', 248], ['L', 274], ['GF', 304], ['GA', 332], ['GD', 360], ['PTS', 388]];
function drawLeague(r, s, y0, pitch, highlight) {
  label(r, 'CLUB', 34, y0, C.STEEL, 1);
  for (const [n, x] of TCOLS) labelR(r, n, x, y0, C.STEEL);
  hline(r, 6, y0 + 10, SW - 12, C.NAVY);
  const order = F.standingsOf(s);
  for (let i = 0; i < 8; i++) {
    const c = order[i], t = s.table[c], y = y0 + 16 + i * pitch;
    const me = c === s.userClub;
    if (me && highlight) bar(r, 6, y, SW - 12, undefined, Math.min(13, pitch));
    labelR(r, String(i + 1), 24, y, i === 0 ? C.YELLOW : C.PALE);
    label(r, CLUBS[c].name, 34, y, me ? C.YELLOW : C.CHALK, 1);
    const v = [t.p, t.w, t.d, t.l, t.gf, t.ga];
    for (let k = 0; k < 6; k++) labelR(r, String(v[k]), TCOLS[k][1], y, me ? C.WHITE : C.CHALK);
    const gd = t.gf - t.ga;
    numSigned(r, gd, 360, y, gd > 0 ? C.G5 : gd < 0 ? C.SALMON : C.CHALK, 1);
    labelR(r, String(t.pts), 388, y, me ? C.YELLOW : C.WHITE);
  }
}

function drawTable(r, u) {
  const s = u.state;
  frame(r, 'LEAGUE TABLE', 'SEASON ' + s.season + '/' + SEASONS + '  ' + (s.round < ROUNDS ? 'BEFORE ' + ROUND_LABELS[s.round] : 'FINAL'));
  drawLeague(r, s, 24, 15, true);
  const y = 160;
  hline(r, 6, y, SW - 12, C.NAVY);
  label(r, 'PRIZE MONEY: 1ST $400K ... 8TH $50K', 12, y + 7, C.PALE, 1);
  if (s.mode === 'manager' && s.objective) {
    const pos = F.positionOf(s, s.userClub);
    const okk = pos <= s.objective.target;
    label(r, 'BOARD: ' + s.objective.text, 12, y + 21, C.CHALK, 1);
    if (s.table[s.userClub].p > 0) labelR(r, okk ? 'ON TRACK' : 'BELOW TARGET', MR, y + 21, okk ? C.G5 : C.SALMON);
  } else if (s.mode === 'player') {
    label(r, 'TIES: POINTS, GOAL DIFFERENCE, GOALS FOR', 12, y + 21, C.PALE, 1);
  }
  footer(r, u, 'ENTER/ESC - BACK');
}

// ---- fixtures -------------------------------------------------------------------------------
function drawFixtures(r, u) {
  const s = u.state, uc = s.userClub;
  frame(r, 'FIXTURES - ' + CLUBS[uc].code, 'SEASON ' + s.season + '/' + SEASONS);
  const sch = F.userSchedule(s);
  let out = false;
  for (let i = 0; i < sch.length; i++) {
    const f = sch[i], y = 24 + i * 10;
    const cur = s.phase === 'season' && i === s.round;
    if (cur) { bar(r, 6, y, SW - 12, undefined, 10); label(r, '>', 8, y, C.YELLOW, 1); }
    label(r, f.label, 18, y, f.kind === 'L' ? C.PALE : C.CREAM, 1);
    label(r, f.kind === 'L' ? 'LEAGUE' : f.kind === 'QF' ? 'CUP QF' : f.kind === 'SF' ? 'CUP SF' : 'CUP FINAL', 50, y, C.STEEL, 1);
    if (f.h < 0) {
      const drawn = F.fixturesOf(s, i).length > 0;
      label(r, out || drawn ? 'OUT OF THE CUP' : 'TO BE DRAWN', 148, y, out ? C.SLATE : C.PALE, 1);
      continue;
    }
    const home = f.h === uc, opp = home ? f.a : f.h;
    label(r, home ? 'H' : 'A', 130, y, home ? C.G5 : C.ORANGE, 1);
    label(r, CLUBS[opp].name, 148, y, cur ? C.WHITE : CLUBS[opp].kit.chip, 1);
    if (f.result) {
      const x = f.result, my = home ? x.hg : x.ag, th = home ? x.ag : x.hg;
      let res = my > th ? 'W' : my < th ? 'L' : 'D';
      if (x.pens) {
        const pm = home ? x.pens[0] : x.pens[1], pt = home ? x.pens[1] : x.pens[0];
        res = pm > pt ? 'W' : 'L';
        label(r, 'P' + pm + '-' + pt, 316, y, C.PALE, 1);
      }
      label(r, my + '-' + th, 276, y, C.WHITE, 1);
      label(r, res, 376, y, res === 'W' ? C.G5 : res === 'L' ? C.SALMON : C.CHALK, 1);
      if (f.kind !== 'L' && tieWinner(x) !== uc) out = true;
    } else if (i < s.round) {
      label(r, '-', 276, y, C.STEEL, 1);
    }
  }
  footer(r, u, 'ENTER/ESC - BACK', 'W/D/L FROM YOUR SIDE');
}

// ---- cup ------------------------------------------------------------------------------------
const TIE_W = 104, TIE_H = 28;
// One tie box, top-left (x, y): the two clubs on lines y + 6 and y + 16.
function drawTie(r, s, h, a, res, x, y) {
  const uc = s.userClub;
  const win = res ? tieWinner(res) : -1;
  const sides = [[h, res ? res.hg : -1, res && res.pens ? res.pens[0] : -1], [a, res ? res.ag : -1, res && res.pens ? res.pens[1] : -1]];
  rect(r, x, y, TIE_W, TIE_H, C.SLATE, 1);
  rect(r, x + 1, y + 1, TIE_W - 2, TIE_H - 2, C.NIGHT, 1);
  for (let k = 0; k < 2; k++) {
    const c = sides[k][0], yy = y + 5 + k * 11;
    if (c < 0) { label(r, 'TBD', x + 7, yy, C.STEEL, 1); continue; }
    const lost = win >= 0 && win !== c;
    label(r, CLUBS[c].code, x + 7, yy, c === uc ? C.YELLOW : lost ? C.STEEL : CLUBS[c].kit.chip, 1);
    if (sides[k][1] >= 0) label(r, String(sides[k][1]), x + 40, yy, lost ? C.PALE : C.WHITE, 1);
    if (sides[k][2] >= 0) label(r, '(' + sides[k][2] + ')', x + 58, yy, C.PALE, 1);
    if (win === c) label(r, '<', x + 90, yy, C.YELLOW, 1);
  }
}

function drawCup(r, u) {
  const s = u.state, cup = s.cup, R = s.results;
  frame(r, 'CUP', 'SEASON ' + s.season + '/' + SEASONS + '  ONE LEG - PENALTIES IF LEVEL');
  const X = [14, 148, 282], mid = TIE_H >> 1;
  label(r, 'QUARTER-FINALS', X[0], 24, C.PALE, 1);
  label(r, 'SEMI-FINALS', X[1], 24, C.PALE, 1);
  label(r, 'FINAL', X[2], 24, C.PALE, 1);
  const qy = [38, 78, 120, 160];
  for (let i = 0; i < 4; i++) {
    const t = cup.qf[i];
    drawTie(r, s, t[0], t[1], R[4] ? R[4][i] : null, X[0], qy[i]);
    rect(r, X[0] + TIE_W, qy[i] + mid, 13, 1, C.SLATE, 1);
  }
  const sy = [(qy[0] + qy[1]) >> 1, (qy[2] + qy[3]) >> 1];
  const j1 = X[0] + TIE_W + 13, j2 = X[1] + TIE_W + 13;
  for (let i = 0; i < 2; i++) {
    rect(r, j1, qy[i * 2] + mid, 1, qy[i * 2 + 1] - qy[i * 2] + 1, C.SLATE, 1);
    rect(r, j1, sy[i] + mid, X[1] - j1, 1, C.SLATE, 1);
    const t = cup.sf[i];
    drawTie(r, s, t ? t[0] : -1, t ? t[1] : -1, R[10] && t ? R[10][i] : null, X[1], sy[i]);
    rect(r, X[1] + TIE_W, sy[i] + mid, 13, 1, C.SLATE, 1);
  }
  const fy = (sy[0] + sy[1]) >> 1;
  rect(r, j2, sy[0] + mid, 1, sy[1] - sy[0] + 1, C.SLATE, 1);
  rect(r, j2, fy + mid, X[2] - j2, 1, C.SLATE, 1);
  const f = cup.f;
  const fr = R[16] && f ? R[16][0] : null;
  drawTie(r, s, f ? f[0] : -1, f ? f[1] : -1, fr, X[2], fy);
  const fc = X[2] + (TIE_W >> 1);
  if (fr) {
    const w = tieWinner(fr);
    labelC(r, 'WINNERS', fc, fy + 44, C.PALE, 1);
    labelC(r, CLUBS[w].code, fc, fy + 57, w === s.userClub ? C.YELLOW : CLUBS[w].kit.chip, 2);
  } else {
    labelC(r, 'PRIZES', fc, fy + 44, C.PALE, 1);
    labelC(r, 'WIN $200K', fc, fy + 57, C.CHALK, 1);
    labelC(r, 'FINAL $100K', fc, fy + 69, C.CHALK, 1);
    labelC(r, 'SEMI $50K', fc, fy + 81, C.CHALK, 1);
  }
  footer(r, u, 'ENTER/ESC - BACK', 'ROUNDS 5, 11 AND 17');
}

// ---- stats ----------------------------------------------------------------------------------
function drawStats(r, u) {
  const s = u.state;
  frame(r, 'STATS', 'SEASON ' + s.season + '/' + SEASONS + '  LEAGUE AND CUP');
  const P = s.players;
  const sc = P.filter(p => p.s.goals > 0);
  sc.sort((a, b) => (b.s.goals - a.s.goals) || (b.s.assists - a.s.assists) || (a.s.apps - b.s.apps) || (a.id - b.id));
  // same eligibility as the season award: min(8, most apps by anyone)
  let maxApps = 0;
  for (const p of P) if (p.s.apps > maxApps) maxApps = p.s.apps;
  const thr = Math.max(1, Math.min(8, maxApps));
  const rt = P.filter(p => p.s.apps >= thr);
  rt.sort((a, b) => (b.s.rat * a.s.apps - a.s.rat * b.s.apps) || (b.s.apps - a.s.apps) || (a.id - b.id));
  // Columns (186 px each, x = 8 and 206): name x+6..x+102 (16 chars), club code x+110..x+128,
  // first number right-aligned at x+154, second at x+180.
  const cols = [[sc, 'TOP SCORERS', 'G', 'A', 8], [rt, 'TOP RATINGS', 'AVG', 'AP', 206]];
  for (const [list, title, h1, h2, x] of cols) {
    label(r, title, x + 6, 24, C.PALE, 1);
    labelR(r, h1, x + 154, 36, C.STEEL);
    labelR(r, h2, x + 180, 36, C.STEEL);
    hline(r, x, 46, 186, C.NAVY);
    if (!list.length) label(r, 'NONE YET', x + 6, 52, C.STEEL, 1);
    for (let i = 0; i < list.length && i < 12; i++) {
      const p = list[i], y = 52 + i * 12;
      const mine = p.club === s.userClub, isPro = p.id === s.proId;
      if (isPro) bar(r, x, y, 186, undefined, 12);
      labelFit(r, F.dispName(p), x + 6, y, 96, isPro ? C.YELLOW : i === 0 ? C.WHITE : C.CHALK, 0);
      label(r, clubCode(p.club), x + 110, y, mine ? C.YELLOW : clubChip(p.club), 1);
      if (title === 'TOP SCORERS') {
        labelR(r, String(p.s.goals), x + 154, y, C.WHITE);
        labelR(r, String(p.s.assists), x + 180, y, C.PALE);
      } else {
        const a = F.avgRating(p.s);
        rating(r, a, x + 154, y, ratTint(a), 1);
        labelR(r, String(p.s.apps), x + 180, y, C.PALE);
      }
    }
  }
  rect(r, CX - 1, 22, 1, 178, C.NAVY, 1);
  footer(r, u, 'ENTER/ESC - BACK', 'RATINGS: ' + thr + '+ APPS (AP)');
}

// ---- transfers ------------------------------------------------------------------------------
// Tabs as small framed boxes from x along y (text at y + 3); returns nothing.
// The tabs are touch picks along LEFT/RIGHT; `active` false (the cursor is elsewhere): none
// of them is the selected one.
export function tabs(r, names, sel, x, y, active) {
  for (let i = 0; i < names.length; i++) {
    const w = (names[i].length + 2) * 6 + 2, on = sel === i;
    hitPick(x, y - 2, w + 3, 18, on && active !== false, 1);
    rect(r, x, y, w, 14, on ? C.YELLOW : C.SLATE, 1);
    rect(r, x + 1, y + 1, w - 2, 12, on ? C.NAVY : C.NIGHT, 1);
    label(r, names[i], x + 7, y + 3, on ? C.WHITE : C.PALE, 1);
    x += w + 3;
  }
}

function drawTransfers(r, u) {
  const s = u.state, uc = s.userClub, open = s.window === 1;
  const n = s.clubs[uc].squad.length;
  const st = open ? 'WINDOW OPEN' : 'CLOSED - OPENS ' + (s.round < 8 && s.phase === 'season' ? 'BEFORE ' + ROUND_LABELS[8] : 'NEXT SEASON');
  frame(r, 'TRANSFERS', st + '  SQUAD ' + n + '/10', open ? C.G5 : C.SALMON);
  // tabs (a navy strip behind them while the cursor is on the tab bar)
  const onTabs = u.tSel < 0;
  if (onTabs) { rect(r, 3, 19, 264, 18, C.NAVY, 1); }
  hitPick(3, 19, 264, 18, onTabs, 0);            // the tab bar: the list's row -1
  tabs(r, TABS, u.tab, 8, 21, onTabs);
  labelR(r, money(s.clubs[uc].budget), MR, 24, C.G5);
  const tab = TABS[u.tab], list = u.tList, per = u.tPer;
  const page = Math.floor(Math.max(0, u.tSel) / per), pages = Math.max(1, Math.ceil(list.length / per));
  // header row
  const y0 = 43;
  if (tab === 'BIDS') {
    label(r, 'FROM', 18, y0, C.STEEL, 1); label(r, 'PLAYER', 54, y0, C.STEEL, 1);
    labelR(r, 'POS', 206, y0, C.STEEL); labelR(r, 'OVR', 240, y0, C.STEEL);
    labelR(r, 'VALUE', 310, y0, C.STEEL); labelR(r, 'BID', MR, y0, C.STEEL);
  } else {
    label(r, 'NAME', 18, y0, C.STEEL, 1);
    if (tab !== 'SELL') label(r, 'CLUB', 126, y0, C.STEEL, 1);
    labelR(r, 'POS', 184, y0, C.STEEL); labelR(r, 'AGE', 214, y0, C.STEEL);
    labelR(r, 'OVR', 244, y0, C.STEEL); labelR(r, 'POT', 294, y0, C.STEEL);
    labelR(r, 'VALUE', 342, y0, C.STEEL); labelR(r, tab === 'SELL' ? 'SELL' : 'PRICE', MR, y0, C.STEEL);
  }
  hline(r, 6, y0 + 10, SW - 12, C.NAVY);
  if (!list.length) {
    const empty = tab === 'BIDS' ? (open ? 'NO BIDS FOR YOUR PLAYERS' : 'BIDS ONLY ARRIVE IN A WINDOW') : 'NOBODY HERE';
    labelC(r, empty, CX, 100, C.PALE, 1);
  }
  // Rows the user cannot act on now (window open) are dimmed; the reason is in the detail.
  for (let k = 0; k < per; k++) {
    const i = page * per + k;
    if (i >= list.length) break;
    const it = list[i], y = 59 + k * 11, on = u.tSel === i;
    hitRow(6, y - 2, SW - 12, 11, on, 0);
    const dim = open && !transferCheck(s, tab, it).ok;
    const tx = (tint) => (dim ? (on ? C.PALE : C.SLATE) : tint);
    if (on) { bar(r, 6, y, SW - 12, undefined, 11); label(r, '>', 8, y, C.YELLOW, 1); }
    if (tab === 'BIDS') {
      const b = it, p = s.players[b.pid];
      label(r, clubCode(b.club), 18, y, tx(clubChip(b.club)), 1);
      labelFit(r, F.dispName(p), 54, y, 108, tx(on ? C.WHITE : C.CHALK), 0);
      labelR(r, POS3[p.pos], 206, y, tx(C.PALE));
      labelR(r, String(overall(p)), 240, y, tx(attrTint(overall(p))));
      labelR(r, money(p.val), 310, y, tx(C.PALE));
      labelR(r, money(b.fee), MR, y, tx(C.G5));
    } else {
      const p = s.players[it];
      labelFit(r, F.dispName(p), 18, y, 96, tx(on ? C.WHITE : C.CHALK), 0);
      if (tab !== 'SELL') label(r, clubCode(p.club), 126, y, tx(p.club >= 0 ? clubChip(p.club) : C.PALE), 1);
      labelR(r, POS3[p.pos], 184, y, tx(C.PALE));
      labelR(r, String(p.age), 214, y, tx(C.CHALK));
      labelR(r, String(overall(p)), 244, y, tx(attrTint(overall(p))));
      labelR(r, potBand(p), 294, y, tx(C.PALE));
      labelR(r, money(p.val), 342, y, tx(C.PALE));
      if (tab === 'SELL') labelR(r, money(F.sellNowPrice(s, it)), MR, y, tx(C.ORANGE));
      else {
        const price = F.buyPrice(s, it);
        labelR(r, money(price), MR, y, tx(price <= s.clubs[uc].budget ? C.G5 : C.SALMON));
      }
    }
  }
  // detail for the selected player: attributes; season apps and goals, then what ENTER does
  // (or why it cannot)
  hline(r, 6, 172, SW - 12, C.NAVY);
  const cur = u.tSel >= 0 ? list[u.tSel] : undefined;
  let allowed = false;
  if (cur !== undefined) {
    const p = s.players[tab === 'BIDS' ? cur.pid : cur];
    label(r, 'PAC ' + p.pac + '  SHO ' + p.sho + '  PAS ' + p.pas + '  DEF ' + p.def + '  GK ' + p.gk + '   FIT ' + p.fit, 12, 178, C.PALE, 1);
    label(r, p.s.apps + ' AP ' + p.s.goals + ' G', 12, 191, C.PALE, 1);
    const chk = transferCheck(s, tab, cur);
    allowed = chk.ok;
    if (chk.ok) {
      const what = tab === 'BIDS' ? 'ACCEPT ' : tab === 'SELL' ? 'SELL NOW FOR ' : 'BUY FOR ';
      labelR(r, what + money(chk.price), MR, 191, C.G5);
    } else labelFit(r, chk.why === 'WINDOW CLOSED' ? 'THE WINDOW IS CLOSED' : chk.why, 90, 191, MR - 90, C.SALMON, 2);
  } else if (onTabs) {
    labelC(r, list.length ? 'DOWN OR ENTER - INTO THE LIST' : '', CX, 184, C.PALE, 1);
  }
  const parts = [];
  if (onTabs) parts.push('LEFT/RIGHT - TAB', 'DOWN - LIST');
  else {
    if (allowed) parts.push(tab === 'BIDS' ? 'ENTER - ACCEPT' : tab === 'SELL' ? 'ENTER - SELL' : 'ENTER - BUY');
    parts.push('RIGHT - CARD', 'LEFT - TABS');
  }
  parts.push('ESC - BACK');
  const right = pages > 1 ? 'PAGE ' + (page + 1) + '/' + pages : '';
  let prompt = parts.join('   ');
  const cols = Math.floor((MR - ML) / 6);
  while (parts.length > 1 && prompt.length + right.length + 3 > cols) { parts.pop(); prompt = parts.join('   '); }
  footer(r, u, prompt, right);
}

// ---- season review --------------------------------------------------------------------------
// '6 OF 12 GOALS - MISSED', 'AVG 6.8 OF 6.5 - MET', 'AVG 7.1 OF 6.8, 5 OF 8 APPS - MISSED'.
function targetLine(s, pr) {
  const tg = (pr && pr.target) || s.pro.target, verdict = pr.targetMet ? ' - MET' : ' - MISSED';
  if (!tg) return pr.targetMet ? 'MET' : 'MISSED';
  if (tg.kind === 'goals') return pr.goals + ' OF ' + tg.value + ' GOALS' + verdict;
  let t = 'AVG ' + (pr.apps ? fmtRat(pr.rat) : '-') + ' OF ' + fmtRat(tg.value);
  if (pr.apps < 8) t += ', ' + pr.apps + ' OF 8 APPS';
  return t + verdict;
}

function drawReview(r, u) {
  const s = u.state, rv = s.review, h = s.history[s.history.length - 1];
  const pages = u.reviewPages, pg = pages[u.page];
  frame(r, 'SEASON ' + s.season + ' REVIEW', 'PAGE ' + (u.page + 1) + '/' + pages.length);
  let prompt = 'ENTER - NEXT' + (u.page > 0 ? '   ESC - BACK' : '');
  if (pg === 'table') {
    drawLeague(r, s, 24, 13, true);
    const order = F.standingsOf(s);
    const champ = order[0];
    const fr = s.results[16] && s.results[16][0];
    const cupW = fr ? tieWinner(fr) : -1;
    hline(r, 6, 146, SW - 12, C.NAVY);
    label(r, 'CHAMPIONS', 12, 153, C.PALE, 1);
    label(r, CLUBS[champ].name, 12, 165, champ === s.userClub ? C.YELLOW : CLUBS[champ].kit.chip, 1);
    label(r, 'CUP WINNERS', 210, 153, C.PALE, 1);
    label(r, cupW >= 0 ? CLUBS[cupW].name : '-', 210, 165, cupW === s.userClub ? C.YELLOW : clubChip(cupW), 1);
    const cupTxt = ['', 'OUT IN THE QUARTER-FINALS', 'OUT IN THE SEMI-FINALS', 'CUP RUNNERS-UP', 'CUP WINNERS!'][h.cupRound] || '';
    labelC(r, CLUBS[h.club].code + ' FINISHED ' + ord(h.pos) + ' - ' + cupTxt, CX, 185, h.wonLeague || h.wonCup ? C.YELLOW : C.CHALK, 1);
  } else if (pg === 'awards') {
    label(r, 'AWARDS', 12, 25, C.PALE, 1);
    const aw = rv.awards;
    label(r, 'TOP SCORER', 12, 39, C.STEEL, 1);
    if (aw.topScorer) {
      const t = aw.topScorer;
      label(r, t.name + ' (' + clubCode(t.club) + ')', 124, 39, t.pid === s.proId || t.club === s.userClub ? C.YELLOW : C.CHALK, 1);
      labelR(r, t.goals + ' GOALS', MR, 39, C.WHITE);
    } else label(r, '-', 124, 39, C.STEEL, 1);
    label(r, 'PLAYER OF THE', 12, 53, C.STEEL, 1);
    label(r, 'SEASON', 12, 63, C.STEEL, 1);
    if (aw.best) {
      const b = aw.best;
      label(r, b.name + ' (' + clubCode(b.club) + ')', 124, 53, b.pid === s.proId || b.club === s.userClub ? C.YELLOW : C.CHALK, 1);
      labelR(r, 'AVG ' + fmtRat(b.rat) + ' IN ' + b.apps, MR, 53, C.WHITE);
    } else label(r, '-', 124, 53, C.STEEL, 1);
    hline(r, 6, 77, SW - 12, C.NAVY);
    if (s.mode === 'manager') {
      label(r, 'THE BOARD', 12, 84, C.PALE, 1);
      const ob = h.objective;
      label(r, 'OBJECTIVE', 12, 97, C.STEEL, 1);
      label(r, ob ? (ob.target === 7 ? 'AVOID FINISHING BOTTOM' : 'FINISH IN THE TOP ' + ob.target) : '-', 124, 97, C.CHALK, 1);
      label(r, 'FINISHED', 12, 109, C.STEEL, 1);
      label(r, ord(h.pos), 124, 109, C.WHITE, 1);
      if (ob) labelR(r, ob.met ? 'OBJECTIVE MET' : 'OBJECTIVE MISSED', MR, 109, ob.met ? C.G5 : C.SALMON);
      hline(r, 6, 122, SW - 12, C.NAVY);
      // the season's money, reconciling: start + gate + sales - buys + prize + bonus = now
      label(r, 'MONEY THIS SEASON', 12, 129, C.PALE, 1);
      const bonus = rv.budgetDelta - rv.prize;
      const L = [], R = [];
      if (rv.budgetStart !== undefined) L.push(['BUDGET AT START', money(rv.budgetStart), C.CHALK]);
      // the phone's money (career story) is in the ledger's gate and fees: shown as its own row
      const pm = u.S && u.S.clubMoney ? u.S.clubMoney(s) : [0, 0], pnet = pm[0] - pm[1];
      if (rv.gate !== undefined) L.push(['GATE MONEY', '+' + money(Math.max(0, rv.gate - pm[0])), C.G5]);
      // ledger: transfersIn = fees received (sales), transfersOut = fees paid (signings)
      if (rv.transfersIn !== undefined) L.push(['PLAYERS SOLD', '+' + money(rv.transfersIn), rv.transfersIn > 0 ? C.G5 : C.PALE]);
      if (rv.transfersOut !== undefined) L.push(['PLAYERS BOUGHT', (rv.transfersOut > 0 ? '-' : '') + money(rv.transfersOut), rv.transfersOut > 0 ? C.SALMON : C.PALE]);
      R.push(['PRIZE MONEY', '+' + money(rv.prize), C.G5]);
      R.push(['BOARD BONUS', '+' + money(bonus), bonus > 0 ? C.G5 : C.PALE]);
      // Phase 4: contract renewals and academy upgrades paid this season (the ledger)
      const fees = Math.max(0, (s.ledger.fees | 0) - pm[1]), acad = s.ledger.academy | 0;
      if (pm[0] > 0 || pm[1] > 0) L.push(['THE PHONE', (pnet > 0 ? '+' : pnet < 0 ? '-' : '') + money(Math.abs(pnet)), pnet > 0 ? C.G5 : pnet < 0 ? C.SALMON : C.PALE]);
      R.push(['RENEWALS', (fees > 0 ? '-' : '') + money(fees), fees > 0 ? C.SALMON : C.PALE]);
      R.push(['ACADEMY', (acad > 0 ? '-' : '') + money(acad), acad > 0 ? C.SALMON : C.PALE]);
      R.push(['BUDGET NOW', money(s.clubs[h.club].budget), C.WHITE]);
      for (let i = 0; i < L.length; i++) {
        label(r, L[i][0], 12, 141 + i * 12, C.STEEL, 1);
        labelR(r, L[i][1], 188, 141 + i * 12, L[i][2]);
      }
      for (let i = 0; i < R.length; i++) {
        label(r, R[i][0], 212, 141 + i * 12, C.STEEL, 1);
        labelR(r, R[i][1], MR, 141 + i * 12, R[i][2]);
      }
      rect(r, CX, 138, 1, 64, C.NAVY, 1);
    } else {
      const pr = h.pro;
      label(r, 'YOUR SEASON', 12, 84, C.PALE, 1);
      if (pr) {
        label(r, 'APPS ' + pr.apps + '   GOALS ' + pr.goals + '   ASSISTS ' + pr.assists, 12, 98, C.CHALK, 1);
        label(r, 'AVERAGE RATING', 12, 112, C.STEEL, 1);
        rating(r, pr.rat, 140, 112, ratTint(pr.rat), 1);
        label(r, 'OVERALL ' + pr.ovr, 212, 112, C.WHITE, 1);
        label(r, 'SEASON TARGET', 12, 126, C.STEEL, 1);
        label(r, targetLine(s, pr), 104, 126, pr.targetMet ? C.G5 : C.SALMON, 1);
        if (pr.targetMet) label(r, 'BONUS: +' + rv.bonusPoints + ' SKILL POINTS', 104, 138, C.G5, 1);
      }
      label(r, 'CLUB FINISHED ' + ord(h.pos), 12, 160, C.PALE, 1);
      label(r, 'EARNINGS SO FAR ' + money(s.pro.earnings), 12, 174, C.PALE, 1);
    }
  } else if (pg === 'dev') {
    label(r, 'SQUAD DEVELOPMENT - ' + CLUBS[s.userClub].code, 12, 25, C.PALE, 1);
    labelR(r, 'AGE', 214, 38, C.STEEL); labelR(r, 'OVR', 256, 38, C.STEEL); labelR(r, 'CHANGE', 322, 38, C.STEEL);
    hline(r, 6, 48, SW - 12, C.NAVY);
    const dev = rv.dev.slice().sort((a, b) => (b.d - a.d) || (a.pid - b.pid));
    for (let i = 0; i < dev.length && i < 10; i++) {
      const p = s.players[dev[i].pid], y = 54 + i * 12, d = dev[i].d;
      label(r, POS3[p.pos], 12, y, C.STEEL, 1);
      label(r, F.dispName(p), 36, y, p.club === -2 ? C.STEEL : C.CHALK, 1);
      labelR(r, String(p.age), 214, y, C.CHALK);
      labelR(r, String(overall(p)), 256, y, C.WHITE);
      if (d === 0) labelR(r, '-', 322, y, C.PALE);
      else numSigned(r, d, 322, y, d > 0 ? C.G5 : C.SALMON, 1);
      if (p.club === -2) label(r, 'RETIRED', 334, y, C.STEEL, 1);
    }
    if (!dev.length) labelC(r, 'NO CHANGES', CX, 80, C.PALE, 1);
    if (dev.length > 10) label(r, '+' + (dev.length - 10) + ' MORE', 12, 176, C.PALE, 1);
    if (s.mode === 'player') {
      labelC(r, 'SKILL POINTS TO SPEND ON YOUR PRO: ' + s.pro.points, CX, 190, C.YELLOW, 1);
    }
  } else if (pg === 'retired') {
    label(r, 'RETIREMENTS', 12, 25, C.PALE, 1);
    hline(r, 6, 36, SW - 12, C.NAVY);
    const list = rv.retired;
    if (!list.length) labelC(r, 'NOBODY RETIRED THIS SUMMER', CX, 80, C.PALE, 1);
    const cap = list.length > 13 ? 12 : 13;
    for (let i = 0; i < list.length && i < cap; i++) {
      const x = list[i], y = 42 + i * 11, mine = x.club === s.userClub;
      label(r, clubCode(x.club), 12, y, mine ? C.YELLOW : clubChip(x.club), 1);
      label(r, POS3[x.pos], 40, y, C.STEEL, 1);
      label(r, x.name, 64, y, mine ? C.WHITE : C.CHALK, 1);
      label(r, 'AGE ' + x.age, 158, y, C.PALE, 1);
      if (x.newPid >= 0) {
        const np = s.players[x.newPid];
        label(r, '> ' + F.dispName(np) + ' (' + np.age + ')', 222, y, mine ? C.G5 : C.PALE, 1);
      }
    }
    if (list.length > 13) label(r, '+' + (list.length - 12) + ' MORE', 12, 42 + 12 * 11, C.PALE, 1);
    labelC(r, 'EACH IS REPLACED BY A YOUNGSTER FROM THE ACADEMY', CX, 190, C.PALE, 1);
  } else if (pg === 'renewals') {
    prompt = drawRenewals(r, u);
  } else if (pg === 'academy') {
    prompt = drawIntake(r, u);
  } else if (pg === 'offers') {
    const job = s.mode === 'manager';
    if (!u.offerStr) u.offerStr = F.offerStrengths(s);         // once per review (cleared in toReview)
    const ost = u.offerStr;
    label(r, job ? 'JOB OFFERS' : 'TRANSFER OFFERS', 12, 25, C.PALE, 1);
    if (!s.offers.length) {
      labelC(r, job ? (h.objective && h.objective.met ? 'NO CLUB CAME CALLING THIS TIME' : 'MEET THE OBJECTIVE TO ATTRACT OFFERS') : 'NO OFFERS THIS SUMMER', CX, 60, C.PALE, 1);
    }
    for (let i = 0; i < s.offers.length; i++) {
      const of = s.offers[i], c = of.club, y = 40 + i * 34, on = u.sel.offers === i;
      card(r, 30, y, 340, 29, on);
      if (on) label(r, '>', 37, y + 11, C.YELLOW, 1);
      kitIcon(r, CLUBS[c].kit, 50, y + 9);
      label(r, CLUBS[c].name, 68, y + 5, CLUBS[c].kit.chip, 1);
      stars(r, CLUBS[c].stars, 180, y + 5);
      label(r, 'STR ' + (ost.offers[i] || F.clubStrength(s, c)), 68, y + 17, C.PALE, 1);
      if (of.kind === 'transfer') {
        const up = of.wage - s.pro.wage;
        labelR(r, 'WAGE ' + money(of.wage) + '/WK', 362, y + 17, up > 0 ? C.G5 : C.CHALK);
      } else labelFit(r, 'BOARD: ' + F.objectiveFor(s, c).text, 128, y + 17, 234, C.PALE, 2);
    }
    const ys = 40 + Math.max(1, s.offers.length) * 34 + 10;
    let stay = 'START SEASON ' + (s.season + 1);
    if (s.offers.length) {
      stay = 'STAY AT ' + CLUBS[s.userClub].code + '  STR ' + (ost.stay || F.clubStrength(s, s.userClub));
      if (s.mode === 'player') stay += '  ' + money(s.pro.wage) + '/WK';
    }
    crow(r, stay, CX, ys, u.sel.offers === s.offers.length, C.CHALK, Math.max(180, stay.length * 6 + 48));
    prompt = 'ENTER - CHOOSE   ESC - BACK';
  } else if (pg === 'end') {
    labelC(r, 'THE FIFTH SEASON IS OVER', CX, 64, C.CREAM, 1);
    labelC(r, 'YOUR CAREER IS COMPLETE', CX, 84, C.WHITE, 2);
    labelC(r, 'SEE HOW IT WILL BE REMEMBERED', CX, 120, C.PALE, 1);
    prompt = 'ENTER - CAREER SUMMARY   ESC - BACK';
  }
  footer(r, u, prompt);
}

// RENEWALS (manager review, page 1): the expiring players with RENEW $fee / RELEASE, then
// the decisions taken (this visit) and CONTINUE. Returns the footer prompt.
function drawRenewals(r, u) {
  const s = u.state, list = s.review.renewals, P = s.players, n = list.length;
  label(r, 'CONTRACTS ENDING - ' + CLUBS[s.userClub].code, 12, 25, C.PALE, 1);
  labelR(r, 'BUDGET ' + money(s.clubs[s.userClub].budget), MR, 25, C.G5);
  label(r, 'POS', 12, 38, C.STEEL, 1); label(r, 'NAME', 40, 38, C.STEEL, 1);
  labelR(r, 'AGE', 142, 38, C.STEEL); labelR(r, 'OVR', 170, 38, C.STEEL);
  label(r, 'RENEW (2-3 SEASONS)', 196, 38, C.STEEL, 1); label(r, 'OR', 330, 38, C.STEEL, 1);
  hline(r, 6, 48, SW - 12, C.NAVY);
  let y = 54;
  if (!n && !u.renDone.length) labelC(r, 'NO CONTRACTS END THIS SUMMER', CX, 80, C.PALE, 1);
  for (let i = 0; i < n; i++, y += 12) {
    const x = list[i], p = P[x.pid], on = u.sel.ren === i;
    hitRow(6, y - 3, SW - 12, 12, on, 0);
    if (on) { hitRow(190, y - 3, 78, 12, u.renCol === 0, 1); hitRow(320, y - 3, 56, 12, u.renCol === 1, 1); }
    if (on) { bar(r, 6, y, SW - 12, undefined, 12); label(r, '>', 8, y, C.YELLOW, 1); }
    label(r, POS3[p.pos], 18, y, C.STEEL, 1);
    labelFit(r, F.dispName(p), 40, y, 72, on ? C.WHITE : C.CHALK, 0);
    labelR(r, String(p.age), 142, y, C.CHALK);
    labelR(r, String(overall(p)), 170, y, attrTint(overall(p)));
    const can = x.fee <= s.clubs[s.userClub].budget;
    const rc = on && u.renCol === 0, lc = on && u.renCol === 1;
    if (rc) rect(r, 192, y - 2, 74, 11, C.SLATE, 1);
    label(r, 'RENEW ' + money(x.fee), 196, y, rc ? C.WHITE : can ? C.G5 : C.SALMON, 1);
    if (lc) rect(r, 322, y - 2, 52, 11, C.SLATE, 1);
    label(r, 'RELEASE', 326, y, lc ? C.WHITE : C.ORANGE, 1);
  }
  for (let i = 0; i < u.renDone.length && i < 10 - n; i++, y += 12) {
    const d = u.renDone[i], p = P[d.pid];
    label(r, POS3[p.pos], 18, y, C.SLATE, 1);
    labelFit(r, F.dispName(p), 40, y, 72, C.PALE, 0);
    label(r, d.t, 196, y, d.tint, 1);
  }
  const cy = Math.max(y + 8, 100);
  crow(r, n ? 'CONTINUE (' + n + ' UNDECIDED)' : 'CONTINUE', CX, cy, u.sel.ren >= n, C.CHALK, 200);
  labelC(r, 'UNDECIDED PLAYERS LEAVE AS FREE AGENTS', CX, 190, C.PALE, 1);
  if (u.sel.ren < n) return 'LEFT/RIGHT - RENEW OR RELEASE   ENTER - CHOOSE';
  return 'ENTER - CONTINUE' + (u.page > 0 ? '   ESC - BACK' : '');
}

// ACADEMY intake (manager review, page 2): three prospects with potential stars; PROMOTE one.
function drawIntake(r, u) {
  const s = u.state, pr = s.academy.prospects, P = s.players, lv = s.academy.level, n = pr.length;
  const band = ACADEMY_POT[lv] || ACADEMY_POT[1];
  label(r, 'ACADEMY INTAKE - LEVEL ' + lv, 12, 25, C.PALE, 1);
  labelR(r, 'SQUAD ' + s.clubs[s.userClub].squad.length + '/10', MR, 25, C.PALE);
  if (!n) {
    if (u.promoted >= 0) {
      const p = P[u.promoted];
      labelC(r, F.dispName(p) + ' (' + POS3[p.pos] + ', ' + p.age + ') JOINS THE SQUAD', CX, 64, C.G5, 1);
      labelC(r, 'ON A ' + EXTRAS.youthCon + '-SEASON CONTRACT', CX, 78, C.PALE, 1);
    } else labelC(r, 'NO PROSPECTS THIS SUMMER', CX, 64, C.PALE, 1);
  }
  for (let i = 0; i < n; i++) {
    const p = P[pr[i]], y = 40 + i * 40, on = u.sel.acad === i;
    card(r, 30, y, 340, 35, on);
    if (on) label(r, '>', 37, y + 13, C.YELLOW, 1);
    label(r, F.dispName(p), 50, y + 6, on ? C.WHITE : C.CHALK, 1);
    label(r, POS_WORD[p.pos] + ' - AGE ' + p.age, 50, y + 20, C.PALE, 1);
    label(r, 'OVR', 180, y + 6, C.STEEL, 1);
    label(r, String(overall(p)), 204, y + 6, attrTint(overall(p)), 1);
    label(r, 'POTENTIAL', 180, y + 20, C.STEEL, 1);
    stars(r, potStars(p.pot), 240, y + 20);
    const k = p.pos === 0 ? [['GK', p.gk], ['PAS', p.pas]] : [['PAC', p.pac], ['SHO', p.sho], ['PAS', p.pas], ['DEF', p.def]];
    for (let j = 0; j < k.length; j++) {
      const xx = 284 + (j & 1) * 42, yy = y + 6 + (j >> 1) * 14;
      label(r, k[j][0], xx, yy, C.STEEL, 1);
      labelR(r, String(k[j][1]), xx + 34, yy, attrTint(k[j][1]));
    }
  }
  const cy = n ? 40 + n * 40 + 8 : 104;
  crow(r, n ? 'PROMOTE NOBODY - CONTINUE' : 'CONTINUE', CX, cy, u.sel.acad >= n, C.CHALK, 220);
  labelC(r, 'LEVEL ' + lv + ': POTENTIAL ABOUT ' + band[0] + '-' + band[1] + '. UPGRADE IT IN THE HUB.', CX, 190, C.PALE, 1);
  if (u.sel.acad < n) return 'ENTER - PROMOTE   RIGHT - CARD' + (u.page > 0 ? '   ESC - BACK' : '');
  return 'ENTER - CONTINUE' + (u.page > 0 ? '   ESC - BACK' : '');
}

// ---- academy (hub) --------------------------------------------------------------------------
function drawAcademy(r, u, t) {
  const s = u.state, uc = s.userClub, lv = s.academy.level, max = EXTRAS.academyMax;
  frame(r, 'ACADEMY - ' + CLUBS[uc].name, 'LEVEL ' + lv + '/' + max);
  labelC(r, 'EVERY SUMMER ' + EXTRAS.prospects + ' PROSPECTS AGED ' + EXTRAS.prospectAgeLo + '-' + EXTRAS.prospectAgeHi + ' ARRIVE.', CX, 26, C.CREAM, 1);
  labelC(r, 'PROMOTE ONE IN THE SEASON REVIEW ON A ' + EXTRAS.youthCon + '-SEASON CONTRACT.', CX, 38, C.PALE, 1);
  // the three levels: potential range and stars (lo..hi)
  for (let l = 1; l <= max; l++) {
    const y = 56 + (l - 1) * 26, on = l === lv, b = ACADEMY_POT[l];
    if (on) bar(r, 30, y + 4, 340, undefined, 22);
    label(r, 'LEVEL ' + l, 44, y, on ? C.YELLOW : l < lv ? C.PALE : C.STEEL, 1);
    label(r, 'POTENTIAL ' + b[0] + '-' + b[1], 104, y, on ? C.WHITE : C.PALE, 1);
    stars(r, potStars(b[1]), 220, y);
    label(r, l === 1 ? 'FREE' : money(academyCost(l - 1)), 262, y, l <= lv ? C.STEEL : C.CHALK, 1);
    label(r, l < lv ? 'DONE' : on ? 'NOW' : '', 320, y, on ? C.G5 : C.STEEL, 1);
    label(r, l === 1 ? 'MOSTLY SQUAD PLAYERS' : l === 2 ? 'NOW AND THEN A STARTER' : 'FUTURE STARS', 104, y + 10, on ? C.CHALK : C.STEEL, 1);
  }
  hline(r, 8, 136, SW - 16, C.NAVY);
  label(r, 'BUDGET', 44, 144, C.STEEL, 1);
  labelR(r, money(s.clubs[uc].budget), 356, 144, C.G5);
  const chk = F.checkUpgrade(s);
  const txt = lv >= max ? 'TOP LEVEL REACHED' : 'UPGRADE TO LEVEL ' + (lv + 1) + ' - ' + money(academyCost(lv));
  crow(r, txt, CX, 166, true, lv >= max ? C.STEEL : C.CHALK, 240);
  if (lv < max) labelC(r, chk.ok ? 'SHOWS FROM THE NEXT INTAKE' : chk.why, CX, 184, chk.ok ? C.PALE : C.SALMON, 1);
  footer(r, u, (lv < max ? 'ENTER - UPGRADE   ' : '') + 'ESC - BACK');
}

// ---- career summary -------------------------------------------------------------------------
function drawSummary(r, u) {
  const s = u.state, lg = u.legacy;
  frame(r, 'CAREER SUMMARY', s.mode === 'manager' ? 'MANAGER' : 'PRO - ' + F.dispName(F.proPlayer(s)));
  // per-season records
  const mgr = s.mode === 'manager';
  label(r, 'SEASON', 12, 24, C.STEEL, 1); label(r, 'CLUB', 66, 24, C.STEEL, 1); label(r, 'POS', 102, 24, C.STEEL, 1);
  label(r, 'CUP', 136, 24, C.STEEL, 1);
  if (mgr) label(r, 'BOARD', 184, 24, C.STEEL, 1);
  else { labelR(r, 'APPS', 214, 24, C.STEEL); labelR(r, 'G', 238, 24, C.STEEL); labelR(r, 'A', 262, 24, C.STEEL); labelR(r, 'AVG', 298, 24, C.STEEL); }
  hline(r, 6, 34, 304, C.NAVY);
  const CUP = ['', 'QF', 'SF', 'FINAL', 'WON'];
  for (let i = 0; i < s.history.length; i++) {
    const h = s.history[i], y = 40 + i * 13;
    label(r, String(h.season), 24, y, C.CHALK, 1);
    label(r, clubCode(h.club), 66, y, clubChip(h.club), 1);
    label(r, ord(h.pos), 102, y, h.wonLeague ? C.YELLOW : C.CHALK, 1);
    label(r, CUP[h.cupRound] || '-', 136, y, h.wonCup ? C.YELLOW : C.PALE, 1);
    if (mgr) {
      if (h.objective) label(r, h.objective.met ? 'MET' : 'MISSED', 184, y, h.objective.met ? C.G5 : C.SALMON, 1);
    } else if (h.pro) {
      labelR(r, String(h.pro.apps), 214, y, C.CHALK);
      labelR(r, String(h.pro.goals), 238, y, C.CHALK);
      labelR(r, String(h.pro.assists), 262, y, C.CHALK);
      rating(r, h.pro.rat, 298, y, ratTint(h.pro.rat), 1);
      if (h.pro.targetMet) label(r, '*', 302, y, C.YELLOW, 1);
    }
  }
  // grade
  rect(r, 322, 22, 68, 72, C.SLATE, 1);
  rect(r, 323, 23, 66, 70, C.NAVY, 1);
  labelC(r, 'LEGACY', 356, 28, C.PALE, 1);
  labelC(r, lg.grade, 356, 46, lg.grade === 'S' || lg.grade === 'A' ? C.YELLOW : lg.grade === 'B' ? C.G5 : C.CHALK, 4);
  hline(r, 6, 108, SW - 12, C.NAVY);
  // (the first two rows share the line with SCORE / SO FAR on the right)
  for (let i = 0; i < lg.lines.length && i < 7; i++) labelFit(r, lg.lines[i], 12, 115 + i * 12, i < 2 ? 300 : MR - 12, C.CHALK, 0);
  labelR(r, 'SCORE ' + lg.score, MR, 115, C.PALE);
  if (s.phase !== 'done') labelR(r, 'SO FAR', MR, 127, C.PALE);
  footer(r, u, 'ENTER/ESC - BACK');
}

// ---- busy screen (between a match and the report) -------------------------------------------
function drawBlank(r, u) {
  frame(r, 'CAREER', '');
  footer(r, u, '');
}

export const DRAW = {
  root: drawRoot,
  'wiz-type': drawWizType, 'wiz-diff': drawWizDiff, 'wiz-club': drawWizClub, 'wiz-pos': drawWizPos,
  'wiz-look': drawWizLook, 'wiz-name': drawWizName, 'wiz-proclub': drawWizClub, 'wiz-confirm': drawWizConfirm,
  hub: drawHub, prematch: drawPrematch, report: drawReport, squad: drawSquad, card: drawCard, pro: drawPro,
  table: drawTable, fixtures: drawFixtures, cup: drawCup, stats: drawStats, transfers: drawTransfers,
  review: drawReview, summary: drawSummary, match: drawBlank, academy: drawAcademy,
  phone: drawPhone, msg: drawMsg, page: drawPage, scene: drawScene, night: drawNight,      // story_screens.js
};

export function drawScreen(r, u, t) {
  const fn = DRAW[u.screen] || drawBlank;
  fn(r, u, t);
  if (u.confirm) drawConfirm(r, u);
  if (u.pending) drawPending(r, u);
}
