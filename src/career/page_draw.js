// Career story: draws one front page of THE GAZETTE on the 400x225 menu view
// (docs/specs/career-story.md, "A front page"). Draw-only, palette-index tints only, nothing kept
// between frames.
//   drawPage(r, page, t, ctx)   page: a PageView (story.js); t: seconds since it opened (the page
//                               drops onto the desk in ARRIVE s, then lies still); ctx: { kit (the
//                               user's club kit), look (a LOOKS entry: the pro's, or the manager's
//                               club's first player's), club (id),
//                               rival: { look, kit, club } or null: the other one in a RIVALS photo }
// The bottom 19 px (y >= 206) stay plain INK for the screen's own prompt.
import { rect, text, logGfx } from '../ui.js';
import { SPR } from '../procgen.js';
import { C } from '../palette.js';
import { CLUBS, LOOKS } from './data.js';
import { PHOTO } from './story_defs.js';

const ARRIVE = 0.35;
const DESK_H = 206;
const PX = 36, PY = 4, PW = 328, PH = 198;             // the sheet
const IX = PX + 10, IW = PW - 20;                       // its inner column
const PICW = 144;                                       // the picture (its height is what is left)
const COLX = IX + PICW + 10, COLW = IW - PICW - 10;     // the text beside it

const clamp = (v, a, b) => (v < a ? a : v > b ? b : v);

// ---- words on paper (no drop shadow: it is print) ----------------------------------------------
function print(r, s, x, y, tint, scale) {
  if (!s) return;
  logGfx(x, y, s.length * 6 * scale, 8 * scale, 'print');
  text(r, s, x, y, tint, scale);
}
function printC(r, s, cx, y, tint, scale) { print(r, s, Math.round(cx - s.length * 3 * scale), y, tint, scale); }

// s in lines of at most n characters, broken at spaces (a longer word is cut).
function wrap(s, n) {
  const out = [];
  let line = '';
  const words = s.split(' ');
  for (let i = 0; i < words.length; i++) {
    let w = words[i];
    // an initial stays with its surname: C. HAWTHORNE
    if (w.length === 2 && w[1] === '.' && i + 1 < words.length && w.length + 1 + words[i + 1].length <= n) w += ' ' + words[++i];
    while (w.length > n) { if (line) { out.push(line); line = ''; } out.push(w.slice(0, n)); w = w.slice(n); }
    if (!w) continue;
    if (!line) line = w; else if (line.length + 1 + w.length <= n) line += ' ' + w; else { out.push(line); line = w; }
  }
  if (line) out.push(line);
  return out;
}

// Small print: grey bars, the last line of each paragraph short. seed varies the page.
function greek(r, x, y, w, y1, seed) {
  for (let i = 0; y + 2 <= y1; i++, y += 4) {
    const h = (seed * 31 + i * 17) % 11;
    if (i % 6 === 5) { rect(r, x, y, Math.round(w * (0.3 + h * 0.04)), 2, C.SILVER, 1); y += 2; } else {
      const a = Math.round(w * (0.25 + h * 0.045));
      rect(r, x, y, a, 2, C.SILVER, 1);
      rect(r, x + a + 2, y, w - a - 2, 2, C.SILVER, 1);
    }
  }
}

// ---- the picture ----------------------------------------------------------------------------------
// A picture is drawn through a pen: rects in cells of p.s px from (p.ox, p.oy), cut at its frame.
function box(p, x, y, w, h, tint) {
  let x0 = p.ox + x * p.s, y0 = p.oy + y * p.s, x1 = x0 + w * p.s, y1 = y0 + h * p.s;
  if (x0 < p.x) x0 = p.x; if (y0 < p.y) y0 = p.y;
  if (x1 > p.x + p.w) x1 = p.x + p.w; if (y1 > p.y + p.h) y1 = p.y + p.h;
  if (x1 > x0 && y1 > y0) rect(p.r, x0, y0, x1 - x0, y1 - y0, tint, 1);
}
// An atlas sprite at (x, y) px inside the picture, k times its size, cut at the frame.
function spr(p, S, sx, sy, sw, sh, x, y, k, tint) {
  const a = Math.max(0, Math.ceil(-x / k)), b = Math.max(0, Math.ceil(-y / k));
  const w = Math.min(sw, Math.floor((p.w - x) / k)) - a, h = Math.min(sh, Math.floor((p.h - y) / k)) - b;
  if (w > 0 && h > 0) p.r.add(S[0] + sx + a, S[1] + sy + b, w, h, p.x + x + a * k, p.y + y + b * k, w * k, h * k, tint, 1);
}
// Parts [x, y, w, h, tint] with an ink outline round them all; dx, dy in cells, flip: mirrored
// about x = 0.
function figure(p, parts, dx, dy, flip) {
  for (let pass = 0; pass < 2; pass++) for (const q of parts) {
    const x = dx + (flip ? -q[0] - q[2] : q[0]), e = pass === 0 ? 1 : 0;
    box(p, x - e, dy + q[1] - e, q[2] + 2 * e, q[3] + 2 * e, e ? C.INK : q[4]);
  }
}

// A front-facing head, 12 x 15 cells about x = 0, the chin at y = 0. mood 1 a shout, 0 a smile.
function headParts(L, mood) {
  const P = [
    [-2, -1, 4, 3, L.skinD],
    [-5, -11, 10, 10, L.skin], [-4, -1, 8, 1, L.skin], [-6, -8, 1, 3, L.skinD], [5, -8, 1, 3, L.skinD],
    [-5, -14, 10, 4, L.hair], [-4, -15, 8, 1, L.hair], [-6, -13, 1, 5, L.hair], [5, -13, 1, 5, L.hair],
    [-4, -14, 4, 1, L.hairHi], [-5, -13, 2, 1, L.hairHi],
    [-4, -9, 3, 1, L.hair], [1, -9, 3, 1, L.hair], [-3, -7, 1, 2, C.INK], [2, -7, 1, 2, C.INK],
    [0, -6, 1, 2, L.skinD], [3, -4, 2, 3, L.skinD],
  ];
  if (mood === 1) P.push([-2, -4, 4, 3, C.INK], [-2, -4, 4, 1, C.WHITE]);
  else P.push([-2, -3, 4, 1, C.INK], [-3, -4, 1, 1, C.INK], [2, -4, 1, 1, C.INK]);
  return P;
}
// A shirt's body under the chin, 20 cells wide, to 26 cells down; then the shorts.
function torso(K) {
  return [
    [-10, 2, 20, 22, K.shirt], [7, 4, 3, 20, K.shirtD], [-10, 22, 20, 2, K.shirtD],
    [-4, 2, 8, 1, K.trim], [-3, 3, 6, 1, K.trim], [-1, 4, 2, 1, K.trim],
    [3, 8, 3, 3, K.trim], [-10, 24, 20, 14, K.shorts], [7, 24, 3, 14, K.shortsD],
  ];
}

// The stand behind the action: the crowd, a hoarding in the club's colour, the grass.
function ground(p, K, rows, boardH) {
  const S = SPR.CROWD;
  rect(p.r, p.x, p.y, p.w, p.h, C.NIGHT, 1);
  for (let j = 0; j < rows; j++) for (let i = -1; i < p.w / 32; i++) {
    spr(p, S, ((i + j + 3) % 3) * 16, ((i * 3 + j * 2 + 6) % 4) * 16, 16, 16, i * 32 + (j % 2) * 16, j * 28, 2, -1);
  }
  const y = rows * 28 + 2;
  rect(p.r, p.x, p.y + y, p.w, p.h - y, C.G3, 1);
  rect(p.r, p.x, p.y + y, p.w, boardH, K.shirtD, 1);
  rect(p.r, p.x, p.y + y, p.w, 1, K.trim, 1);
  for (let i = 6; i < p.w; i += 26) rect(p.r, p.x + i, p.y + y + (boardH >> 1) - 1, Math.min(14, p.w - i), 3, K.trim, 1);
  for (let i = 0; i < p.w; i += 48) rect(p.r, p.x + i, p.y + y + boardH, Math.min(24, p.w - i), p.h - y - boardH, C.G4, 1);
}
function confetti(p, K) {
  for (let i = 0; i < 44; i++) {
    const x = (i * 53 + 7) % (p.w - 2), y = (i * 37 + 5) % (p.h - 3);
    rect(p.r, p.x + x, p.y + y, 2, i % 3 ? 2 : 3, i % 4 === 0 ? C.WHITE : i % 4 === 1 ? K.trim : i % 4 === 2 ? K.shirt : C.YELLOW, 1);
  }
}

function photoCelebrate(p, K, L) {
  ground(p, K, 2, 14);
  const arm = [
    [9, 3, 5, 6, K.shirt], [12, 0, 5, 6, K.shirt], [14, -3, 4, 5, K.shirtD],
    [14, -13, 4, 10, L.skin], [17, -11, 1, 8, L.skinD], [13, -18, 6, 5, L.skin], [13, -15, 6, 1, L.skinD],
  ];
  const left = arm.map(q => [-q[0] - q[2], q[1], q[2], q[3], q[4]]);
  figure(p, torso(K).concat(arm, left, headParts(L, 1)), 0, 21, false);
}

function photoDejected(p, K, L) {
  // an empty stand: rows of seats, one floodlight
  rect(p.r, p.x, p.y, p.w, p.h, C.NIGHT, 1);
  for (let j = 0; j < 4; j++) for (let i = 0; i < p.w - 7; i += 10) {
    rect(p.r, p.x + i + 2 + (j % 2) * 3, p.y + 18 + j * 11, 6, 6, C.NAVY, 1);
    rect(p.r, p.x + i + 2 + (j % 2) * 3, p.y + 18 + j * 11, 6, 1, C.SLATE, 1);
  }
  spr(p, SPR.TOWER, 0, 0, 12, 56, 8, 6, 1, -1);
  rect(p.r, p.x, p.y + 62, p.w, p.h - 62, C.G2, 1);
  rect(p.r, p.x, p.y + 62, p.w, 1, C.SILVER, 1);
  // the head bowed: mostly hair; the hands on the hips
  const head = [
    [-5, -2, 10, 10, L.skin], [-4, 8, 8, 1, L.skinD], [-6, 1, 1, 3, L.skinD], [5, 1, 1, 3, L.skinD],
    [-5, -5, 10, 6, L.hair], [-4, -6, 8, 1, L.hair], [-6, -4, 1, 5, L.hair], [5, -4, 1, 5, L.hair],
    [-4, -5, 4, 1, L.hairHi], [-5, -4, 3, 1, L.hairHi], [-3, 1, 2, 1, L.hair], [2, 1, 2, 1, L.hair],
    [-2, 2, 1, 1, L.hair], [1, 2, 1, 1, L.hair], [-4, 3, 1, 1, L.hair], [3, 3, 1, 1, L.hair],
    [-3, 4, 2, 1, C.INK], [1, 4, 2, 1, C.INK], [-1, 6, 2, 1, C.INK], [-2, 7, 1, 1, C.INK], [1, 7, 1, 1, C.INK],
  ];
  const arm = [
    [9, 5, 5, 6, K.shirt], [11, 9, 5, 5, K.shirtD], [14, 13, 4, 5, L.skin], [12, 17, 5, 4, L.skin], [9, 20, 5, 4, L.skin], [9, 23, 5, 1, L.skinD],
  ];
  const left = arm.map(q => [-q[0] - q[2], q[1], q[2], q[3], q[4]]);
  const body = torso(K).filter((q, i) => i < 3 || i > 5).map(q => [q[0], q[1] + 2, q[2], q[3], q[4]]);
  figure(p, body.concat(arm, left, head), 0, 14, false);
}

function photoTrophy(p, K) {
  rect(p.r, p.x, p.y, p.w, p.h, C.NAVY, 1);
  // light behind the cup, the crowd at its foot
  for (let i = 0; i < 9; i++) rect(p.r, p.x + 27 + i * 4, p.y + 4 + i * 2, p.w - 54 - i * 8, 1, C.SLATE, 1);
  for (let i = 0; i < p.w / 32; i++) spr(p, SPR.CROWD, (i % 3) * 16, (i % 4) * 16, 16, 16, i * 32, p.h - 34, 2, -1);
  confetti(p, K);
  const Y = C.YELLOW, O = C.ORANGE, H = C.CREAM;
  figure(p, [
    [-15, 4, 5, 2, Y], [-15, 6, 2, 8, Y], [-14, 13, 5, 2, O], [10, 4, 5, 2, Y], [13, 6, 2, 8, O], [9, 13, 5, 2, O],
    [-11, 0, 22, 3, H], [-10, 3, 20, 10, Y], [-9, 13, 18, 4, Y], [-7, 17, 14, 3, Y], [-4, 20, 8, 2, O],
    [-2, 22, 4, 6, Y], [-5, 28, 10, 2, O], [5, 3, 5, 10, O], [5, 13, 4, 4, O], [4, 17, 3, 3, O], [1, 22, 1, 6, O],
    [-8, 4, 2, 9, H], [-7, 13, 2, 3, H],
    // a small ball engraved on the bowl
    [-3, 6, 6, 6, C.WHITE], [-2, 5, 4, 8, C.WHITE], [-1, 8, 2, 2, C.NAVY], [-3, 6, 1, 1, C.NAVY], [2, 6, 1, 1, C.NAVY], [-2, 12, 1, 1, C.NAVY], [1, 12, 1, 1, C.NAVY],
    [-9, 30, 18, 8, C.BROWN1], [-9, 30, 18, 1, C.TAN], [-4, 33, 8, 3, C.SILVER],
    // the ribbons, tied to the handles
    [-16, 14, 4, 3, K.shirt], [-17, 17, 3, 12, K.shirt], [-13, 17, 2, 9, K.trim],
    [12, 14, 4, 3, K.shirt], [14, 17, 3, 12, K.shirtD], [11, 17, 2, 9, K.trim],
  ], 0, 7, false);
}

function photoSigning(p, K, L) {
  // a press backdrop: small balls and bars, chequered
  rect(p.r, p.x, p.y, p.w, p.h, C.PALE, 1);
  for (let j = 0; j < 4; j++) for (let i = 0; i < 6; i++) {
    const x = i * 26 + 4, y = j * 28 + 3;
    if ((i + j) % 2) spr(p, SPR.EMBLEM, 0, 0, 24, 24, x, y, 1, -1);
    else { box(p, (p.x - p.ox + x) / p.s, (p.y - p.oy + y + 8) / p.s, 8, 2, K.shirtD); box(p, (p.x - p.ox + x) / p.s, (p.y - p.oy + y + 14) / p.s, 5, 1, K.shirtD); }
  }
  // the player in a dark jacket, the shirt held up in front
  const J = C.SLATE, D = C.NAVY;
  const jacket = [[-11, 2, 22, 40, J], [8, 4, 3, 38, D], [-3, 2, 6, 7, C.WHITE], [-1, 3, 2, 6, D]];
  const shirt = [
    [-9, 13, 18, 28, K.shirt], [-14, 13, 6, 7, K.shirt], [8, 13, 6, 7, K.shirt], [-14, 19, 6, 2, K.shirtD], [8, 19, 6, 2, K.shirtD],
    [6, 21, 3, 20, K.shirtD], [-3, 13, 6, 1, K.trim], [-2, 14, 4, 1, K.trim], [3, 18, 3, 3, K.trim], [-5, 24, 9, 2, K.trim], [-5, 28, 9, 2, K.trim],
  ];
  const hands = [
    [-16, 5, 5, 6, J], [11, 5, 5, 6, D], [-17, 9, 4, 4, D], [13, 9, 4, 4, D],
    [-15, 11, 5, 5, L.skin], [10, 11, 5, 5, L.skin], [-15, 13, 5, 1, L.skinD], [10, 13, 5, 1, L.skinD],
  ];
  figure(p, jacket.concat(headParts(L, 0)), 0, 17, false);
  figure(p, shirt, 0, 17, false);
  figure(p, hands, 0, 17, false);
}

function photoBall(p, K) {
  // the ball in the back of the net
  rect(p.r, p.x, p.y, p.w, p.h, C.NIGHT, 1);
  const gy = p.h - 26;
  for (let y = 0; y < gy; y += 32) for (let x = 0; x < p.w; x += 32) spr(p, SPR.FENCE, 0, 0, 16, 16, x, y, 2, C.SLATE);
  rect(p.r, p.x, p.y + gy, p.w, p.h - gy, C.G3, 1);
  for (let i = 0; i < p.w; i += 48) rect(p.r, p.x + i, p.y + gy, 24, p.h - gy, C.G4, 1);
  rect(p.r, p.x, p.y, 7, p.h - 18, C.WHITE, 1); rect(p.r, p.x + 5, p.y, 2, p.h - 18, C.SILVER, 1);
  const cx = (p.w >> 1) + 2, by = p.h - 10;
  rect(p.r, p.x + cx - 30, p.y + by - 5, 64, 6, C.G1, 1); rect(p.r, p.x + cx - 22, p.y + by - 7, 48, 10, C.G1, 1);
  spr(p, SPR.EMBLEM, 0, 0, 24, 24, cx - 36, by - 72, 3, -1);
  // a rosette in the club's colours
  const X = p.w - 26, Y = 24;
  const q = (x, y, w, h, c) => rect(p.r, p.x + X + x, p.y + Y + y, w, h, c, 1);
  q(-8, 8, 7, 22, C.INK); q(1, 8, 7, 22, C.INK); q(-7, 8, 5, 21, K.shirt); q(2, 8, 5, 21, K.shirtD);
  q(-12, -9, 24, 18, C.INK); q(-9, -12, 18, 24, C.INK);
  q(-11, -8, 22, 16, K.shirt); q(-8, -11, 16, 22, K.shirt); q(-7, -6, 14, 12, K.trim); q(-6, -7, 12, 14, K.trim); q(-4, -4, 8, 8, C.YELLOW);
}

function photoHandshake(p, K, L) {
  // the boardroom: a panelled wall, the club's pennant, two people at the table
  rect(p.r, p.x, p.y, p.w, p.h, C.BROWN1, 1);
  for (let i = 0; i < p.w; i += 24) rect(p.r, p.x + i, p.y, 1, p.h, C.BROWN0, 1);
  rect(p.r, p.x, p.y + 10, p.w, 1, C.BROWN0, 1);
  for (let i = 0; i < 12; i++) rect(p.r, p.x + (p.w >> 1) - 12 + i, p.y + 6 + i * 2, 24 - i * 2, 2, i < 2 ? K.trim : K.shirt, 1);
  const suit = (J, D, tie) => [
    [-10, 2, 20, 40, J], [-10, 4, 3, 38, D], [-1, 2, 6, 9, C.WHITE], [1, 3, 2, 8, tie],
    [8, 8, 6, 6, J], [11, 12, 6, 5, J], [16, 14, 3, 4, C.WHITE],
  ];
  const O = LOOKS[(LOOKS.indexOf(L) + 5) % LOOKS.length] || L;
  figure(p, suit(C.SLATE, C.NAVY, K.shirt === C.WHITE ? K.trim : K.shirt).concat(headParts(L, 0)), -21, 18, false);
  figure(p, suit(C.GREY, C.NIGHT, C.RED).concat(headParts(O, 0)), 21, 18, true);
  figure(p, [[-3, 32, 4, 5, L.skin], [0, 31, 4, 5, O.skin], [-2, 34, 4, 1, L.skinD]], 0, 0, false);
}

function photoCrowd(p, K) {
  rect(p.r, p.x, p.y, p.w, p.h, C.NIGHT, 1);
  // the roof and its lamps, then the stand
  rect(p.r, p.x, p.y, p.w, 9, C.SLATE, 1); rect(p.r, p.x, p.y + 8, p.w, 1, C.STEEL, 1);
  for (let i = 10; i < p.w - 8; i += 24) rect(p.r, p.x + i, p.y + 10, 8, 2, C.CREAM, 1);
  for (let j = 0; j < 4; j++) for (let i = -1; i < p.w / 32; i++) {
    spr(p, SPR.CROWD, (((i + j) % 3) + 3) % 3 * 16, ((i * 3 + j + 7) % 4) * 16, 16, 16, i * 32 + (j % 2) * 16, 15 + j * 24, 2, -1);
  }
  // a banner across the front rows, two flags, scarves held up
  const flag = (x, y) => {
    rect(p.r, p.x + x - 1, p.y + y - 1, 3, 45, C.INK, 1); rect(p.r, p.x + x, p.y + y, 1, 44, C.SILVER, 1);
    for (let i = 0; i < 6; i++) {
      const dy = i === 1 || i === 2 ? -1 : i === 4 || i === 5 ? 1 : 0, w = 6;
      rect(p.r, p.x + x + 1 + i * w, p.y + y + dy - 1, w, 23, C.INK, 1);
      rect(p.r, p.x + x + 1 + i * w, p.y + y + dy, w, 21, K.shirt, 1);
      rect(p.r, p.x + x + 1 + i * w, p.y + y + dy + 7, w, 7, K.trim, 1);
    }
    rect(p.r, p.x + x + 37, p.y + y, 1, 23, C.INK, 1);
  };
  flag(14, 18); flag(90, 24);
  const scarf = (x, y) => {
    rect(p.r, p.x + x - 1, p.y + y - 1, 30, 8, C.INK, 1);
    for (let i = 0; i < 7; i++) rect(p.r, p.x + x + i * 4, p.y + y, 4, 6, i % 2 ? K.trim : K.shirt, 1);
  };
  scarf(58, 52); scarf(8, 68); scarf(106, 72);
  const by = p.h - 20;
  rect(p.r, p.x, p.y + by, p.w, 20, K.shirtD, 1); rect(p.r, p.x, p.y + by, p.w, 1, K.trim, 1);
  for (let i = -1; i < 3; i++) spr(p, SPR.EMBLEM, 0, 0, 24, 16, i * 54 + 33, by + 3, 1, -1);
}

// Two of them, chin to chin: each on his own club's colour, a jagged seam between. A page's a[3] = 1:
// two managers, in coats and scarves. No rival: a shape in the dark.
function photoRivals(p, K, L, rival, coats) {
  const none = !rival || !rival.look, home = rival && CLUBS[rival.club];
  let Q = (rival && rival.kit) || (home ? home.kit : null);
  if (home && Q && home.kit !== K && Q.fam === K.fam && home.kit.fam === K.fam) Q = home.alt;   // alike: the change shirt (one club now: the same)
  if (!Q || none) Q = { shirt: C.NIGHT, shirtD: C.SLATE, trim: C.NIGHT, shorts: C.NIGHT, shortsD: C.NIGHT };
  const mid = p.w >> 1, N = 8;
  for (let y = 0; y < p.h; y += 2) {
    const k = y % (2 * N), x = mid + (k < N ? k : 2 * N - k) - 4 + (((y / (2 * N)) | 0) % 2 ? 3 : -3), h = Math.min(2, p.h - y);
    rect(p.r, p.x, p.y + y, x, h, K.shirtD, 1); rect(p.r, p.x + x, p.y + y, p.w - x, h, Q.shirtD, 1);
    if (y % 12 < 4) { rect(p.r, p.x, p.y + y, x, h, K.shirt, 1); rect(p.r, p.x + x, p.y + y, p.w - x, h, Q.shirt, 1); }
    rect(p.r, p.x + x - 3, p.y + y, 6, h, C.INK, 1); rect(p.r, p.x + x - 2, p.y + y, 4, h, C.WHITE, 1);
  }
  const body = (k, J, D) => (coats
    ? [[-12, 2, 24, 40, J], [-12, 4, 3, 38, D], [-6, 1, 12, 4, k.shirt], [-3, 1, 3, 4, k.trim], [3, 1, 2, 4, k.trim], [1, 5, 5, 13, k.shirt], [1, 9, 5, 2, k.trim], [1, 14, 5, 2, k.trim]]
    : [[-12, 3, 24, 40, k.shirt], [-12, 4, 3, 38, k.shirtD], [-4, 2, 8, 2, k.trim], [-3, 4, 6, 1, k.trim], [4, 9, 3, 3, k.trim]]);
  figure(p, body(K, C.BROWN1, C.BROWN0).concat(stare(L)), -18, 19, false);
  if (none) {
    figure(p, body(Q, C.NIGHT, C.NIGHT).concat(stare(L)).map(q => [q[0], q[1], q[2], q[3], C.NIGHT]), 18, 19, true);
    text(p.r, '?', p.x + p.w - 41, p.y + 14, C.WHITE, 3);
  } else figure(p, body(Q, C.STEEL, C.SLATE).concat(stare(rival.look)), 18, 19, true);
}
// A head turned to the right, a hard look: the brows down, the mouth a line.
function stare(L) {
  return [
    [-3, -1, 5, 3, L.skinD],
    [-5, -11, 10, 10, L.skin], [-4, -1, 8, 1, L.skin], [5, -6, 1, 2, L.skin], [-4, -8, 2, 3, L.skinD],
    [-5, -14, 10, 4, L.hair], [-4, -15, 8, 1, L.hair], [-6, -13, 2, 7, L.hair], [5, -13, 1, 3, L.hair],
    [-4, -14, 5, 1, L.hairHi], [-5, -13, 2, 1, L.hairHi],
    [-1, -9, 2, 1, L.hair], [1, -8, 1, 1, L.hair], [4, -8, 1, 1, L.hair], [0, -7, 1, 2, C.INK], [4, -7, 1, 2, C.INK],
    [0, -3, 4, 1, C.INK], [-4, -3, 2, 2, L.skinD],
  ];
}

// The awards night: a gold star on its stand, the spotlight on it, the curtain in the club's colour.
function photoAward(p, K) {
  rect(p.r, p.x, p.y, p.w, p.h, K.shirtD, 1);
  for (let i = 0; i < p.w; i += 16) { rect(p.r, p.x + i, p.y, 5, p.h, C.INK, 1); rect(p.r, p.x + i + 9, p.y, Math.min(3, p.w - i - 9), p.h, K.shirt, 1); }
  const floor = p.h - 20, mid = p.w >> 1;
  rect(p.r, p.x, p.y + floor, p.w, p.h - floor, C.BROWN0, 1); rect(p.r, p.x, p.y + floor, p.w, 1, C.TAN, 1);
  for (let y = 0; y < floor + 8; y += 2) {                        // the beam, from above
    const w = 14 + Math.round(y * 0.42);
    rect(p.r, p.x + mid - w, p.y + y, w * 2, 2, C.SLATE, 1); rect(p.r, p.x + mid - w + 8, p.y + y, w * 2 - 16, 2, C.STEEL, 1);
  }
  const pool = (w, y, h, c) => rect(p.r, p.x + mid - w, p.y + floor + y, w * 2, h, c, 1);
  pool(56, 6, 8, C.STEEL); pool(48, 4, 12, C.STEEL); pool(40, 6, 8, C.PALE);
  const Y = C.YELLOW, O = C.ORANGE, H = C.CREAM, star = [];
  // the star's rows: half widths, two cells a row at its foot
  const half = [1, 1, 2, 2, 3, 3, 12, 11, 9, 7, 6, 6, 7, 7];
  half.forEach((w, i) => star.push([-w, i, 2 * w, 1, Y], [w > 6 ? w - 3 : w - 1, i, w > 6 ? 3 : 1, 1, O]));
  star.push([-8, 14, 6, 1, Y], [2, 14, 6, 1, O], [-8, 15, 4, 1, Y], [4, 15, 4, 1, O], [-1, 1, 1, 6, H], [-8, 7, 7, 1, H], [-5, 9, 2, 3, H]);
  const by = Math.floor((floor + 10) / 2) - 13, sy = by - 21;
  figure(p, [[-9, 0, 18, 13, C.BROWN1], [-9, 0, 18, 1, C.TAN], [6, 1, 3, 12, C.BROWN0], [-6, 4, 11, 5, C.YELLOW], [-4, 6, 7, 1, C.BROWN0]], 0, by, false);
  figure(p, [[-1, 13, 3, 6, O], [-5, 19, 10, 2, Y], [2, 19, 3, 2, O]], 0, sy, false);
  figure(p, star, 0, sy, false);
  figure(p, [[-3, 17, 6, 2, K.shirt], [-6, 18, 3, 6, K.shirt], [3, 18, 3, 5, K.trim]], 0, sy, false);
  for (const [x, y] of [[26, 16], [112, 22], [100, 58], [36, 54]]) { rect(p.r, p.x + x - 3, p.y + y, 7, 1, C.WHITE, 1); rect(p.r, p.x + x, p.y + y - 3, 1, 7, C.WHITE, 1); }
}

function photoNone(p, K) {
  rect(p.r, p.x, p.y, p.w, p.h, K.shirtD, 1);
  spr(p, SPR.EMBLEM, 0, 0, 24, 24, (p.w >> 1) - 36, (p.h >> 1) - 36, 3, -1);
}

function picture(r, kind, x, y, w, h, K, L, rival, coats) {
  rect(r, x, y, w, h, C.INK, 1);
  const p = { r, x: x + 2, y: y + 2, w: w - 4, h: h - 4, s: 2, ox: x + (w >> 1), oy: y + 2 };
  if (kind === PHOTO.CELEBRATE) photoCelebrate(p, K, L);
  else if (kind === PHOTO.TROPHY) photoTrophy(p, K);
  else if (kind === PHOTO.SIGNING) photoSigning(p, K, L);
  else if (kind === PHOTO.DEJECTED) photoDejected(p, K, L);
  else if (kind === PHOTO.BALL) photoBall(p, K);
  else if (kind === PHOTO.HANDSHAKE) photoHandshake(p, K, L);
  else if (kind === PHOTO.CROWD) photoCrowd(p, K);
  else if (kind === PHOTO.RIVALS) photoRivals(p, K, L, rival, coats);
  else if (kind === PHOTO.AWARD) photoAward(p, K);
  else photoNone(p, K);
}

// ---- the page ---------------------------------------------------------------------------------------
export function drawPage(r, page, t, ctx) {
  const K = (ctx && ctx.kit) || (ctx && CLUBS[ctx.club] ? CLUBS[ctx.club].kit : CLUBS[0].kit);
  const L = (ctx && ctx.look) || LOOKS[0];
  const seed = Number.isInteger(page.k) ? page.k : 0;

  // the desk: dark boards, a pencil at the side
  rect(r, 0, 0, 400, DESK_H, C.BROWN0, 1);
  for (let y = 33; y < DESK_H; y += 34) rect(r, 0, y, 400, 1, C.NIGHT, 1);
  for (let i = 0; i < 6; i++) rect(r, (i * 67 + 30) % 400, i * 34, 1, 33, C.NIGHT, 1);
  rect(r, 380, 60, 6, 70, C.INK, 1); rect(r, 379, 58, 5, 66, C.YELLOW, 1); rect(r, 382, 58, 2, 66, C.ORANGE, 1);
  rect(r, 379, 52, 5, 6, C.SALMON, 1); rect(r, 380, 124, 3, 4, C.SKIN, 1); rect(r, 381, 128, 1, 3, C.INK, 1);

  // the page drops in from above and slows down
  const f = 1 - clamp((t > 0 ? t : 0) / ARRIVE, 0, 1);
  const py = PY - Math.round(210 * f * f);
  rect(r, PX + 4, Math.max(0, py + 4), PW, Math.max(0, PH + Math.min(0, py + 4)), C.INK, 1);
  rect(r, PX + 2, py + 2, PW, PH, C.SILVER, 1); rect(r, PX + 2, py + PH + 1, PW, 1, C.GREY, 1); rect(r, PX + PW + 1, py + 2, 1, PH, C.GREY, 1);
  rect(r, PX, py, PW, PH, C.CHALK, 1);

  // the masthead, the date line between two rules
  let y = py + 6;
  const cx = PX + (PW >> 1);
  printC(r, 'THE GAZETTE', cx, y, C.MAROON, 2);
  rect(r, IX, y + 3, 72, 1, C.MAROON, 1); rect(r, IX, y + 10, 72, 1, C.MAROON, 1);
  rect(r, IX + IW - 72, y + 3, 72, 1, C.MAROON, 1); rect(r, IX + IW - 72, y + 10, 72, 1, C.MAROON, 1);
  y += 18;
  rect(r, IX, y, IW, 1, C.INK, 1);
  let date = 'SEASON ' + (page.season > 0 ? page.season : 1);
  // the last round is the cup final's day, and the day the season's awards are given
  const lb = page.label === 'F' ? 'FINAL DAY' : page.label === 'QF' || page.label === 'SF' ? 'CUP ' + page.label : page.label;
  if (lb) date += ' - ' + lb;
  print(r, date, IX, y + 3, C.SLATE, 1);
  print(r, 'PRICE 40P', IX + IW - 54, y + 3, C.SLATE, 1);
  rect(r, IX, y + 12, IW, 1, C.INK, 1);
  y += 17;

  // the headline: three times the size when it is short, twice when not, two lines if it must
  const head = String(page.head || ''), big = head.length * 18 <= IW;
  const s = big ? 3 : 2;
  for (const line of wrap(head, Math.floor(IW / (6 * s))).slice(0, 2)) {
    // printed twice, 1 px apart: bold, so it outweighs the masthead
    const x = Math.round(cx - line.length * 3 * s);
    text(r, line, x + 1, y, C.INK, s); print(r, line, x, y, C.INK, s);
    y += 8 * s;
  }
  y += 2;
  const deck = String(page.deck || '');
  if (deck) { printC(r, deck, cx, y, C.MAROON, 1); y += 11; }
  rect(r, IX, y, IW, 1, C.SILVER, 1);
  y += 4;

  // the picture on the left, a line of small print under it; the story on the right
  const end = py + PH - 7;
  picture(r, page.photo, IX, y, PICW, end - y - 5, K, L, (ctx && ctx.rival) || null, !!page.a && page.a[3] === 1);
  rect(r, IX, end - 2, 96, 2, C.SILVER, 1);
  const lines = wrap((page.body || []).join(' '), Math.floor(COLW / 6)).slice(0, 7);
  let ty = y;
  for (const line of lines) { print(r, line, COLX, ty, C.INK, 1); ty += 10; }
  ty += 2;
  const half = (COLW - 8) >> 1;
  rect(r, COLX, ty, COLW, 1, C.SILVER, 1);
  greek(r, COLX, ty + 4, half, end, seed);
  greek(r, COLX + half + 8, ty + 4, half, end, seed + 5);
  rect(r, COLX + half + 3, ty + 4, 1, Math.max(0, end - ty - 4), C.SILVER, 1);
}
