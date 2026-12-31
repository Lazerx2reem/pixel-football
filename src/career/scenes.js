// Career story: the milestone scenes' player and the kit they are drawn with
// (docs/specs/career-story.md, "A scene"). Draw-only. Each scene is its own scene_<name>.js.
//
// THE FOUR EXPORTS (the screens call them)
//   sceneLen(id) -> seconds
//   sceneCast(id, ctx) -> kit specs for paintKits (index = sheet 0..9), or []
//   sceneCtx(state, a) -> ctx     what a scene may read (built from the career state by the caller)
//   drawScene(r, id, t, ctx)      t: seconds since it began; draws the whole 400x225 view
//
// A SCENE MODULE
//   export default {
//     id: SCENE.GOAL, len: 8,                 // seconds, 6..12
//     cast(ctx, K) { return [K.player(ctx, ctx.pro.look), K.suit(ctx.boss.look)]; },   // at most 10
//     draw(r, t, ctx, K) { ... },             // the whole view from t alone: keep no state
//   };
//   Look at one with:  node tools/scene_look.mjs goal --times 0.5,2,4,7
//   Rules: palette tints only (C.*), NEVER an alpha other than 1 (fades: K.dither, K.wipe, K.fade),
//   whole pixels (the kit rounds x and y itself), no Math.random (K.hash, K.rnd), and at most
//   about 3500 r.add calls a frame (the sprite batch holds 4096; dither and glow use the most).
//   The picture is y 18..189 between the letterbox bands (K.TOP, K.BOTTOM); the caption is in the
//   lower band. Draw the scene first, then K.wipe / K.fade, then K.letterbox, then K.caption.
//
// ctx (built by sceneCtx; every field is always there)
//   mode 'player' | 'manager'; season; seed (an int >= 0, the same all career); a [4 ints]
//   club, name, code, stars, kit, alt, chip, gkKit: the user's club now (kit objects of data.js)
//   to: the club in a[0] { id, name, code, stars, kit, alt, chip, gkKit } (SIGNING, OFFICE); the
//       user's own club when a[0] is no club. Not for TROPHY: there a[0] is 0 the cup, 1 the league
//   pro: null, or { first, sur, name 'J. ROWE', look (a LOOKS entry), fw, num (9 or 5), age,
//       goals, apps, assists (career totals), sGoals, sApps (this season) }
//   rival: null, or the career's rival { name 'P. BLAKE', sur, look, club (shaped as `to`; null: he
//       has none), boss (true: another club's manager), goals, apps (this season), cGoals (his
//       career), age (a manager: these four are 0) }
//   mates: up to 5 of the squad without the pro, the line-up first: { first, sur, name, look, gk }
//   boss, agent, chair: { look } the same people all career. In a manager's career the boss is him
//   lead: the look of the one the story is about (the pro, else the boss)
//   opp: the club met in the coming fixture, shaped as `to` + { mates }; null when there is none
//   seasons, titles, cups: seasons finished, leagues and cups won in them
//
// THE KIT K. x, y: view pixels (0..399, 0..224). s: a whole-number scale (actors 2 or 3; a close-up
// 5 or 6). tint: a palette index. o: an optional object of the options named.
//  time
//   ramp(t, a, b)             0 before a, 1 after b, straight in between
//   ease(t, a, b)             the same with a soft start and end
//   lerp(p, q, k)             p + (q - p) * k, rounded to a whole pixel
//   frame(t, fps, n)          a looping frame index 0..n-1
//   on(t, a, b)               a <= t < b
//   hash(i, j) / rnd(i, j)    an int >= 0 / a number 0..1 from two ints: always the same
//  people (kit specs, for cast)
//   player(ctx or a club, look, gk)   a player in the club's kit (gk true: the keeper's)
//   suit(look, o) coat(look, o) tracksuit(look, o) cardigan(look, o)   plain clothes: the boss / a
//                             chairman, a manager in winter / a reporter, a pro off duty / a coach,
//                             Mum. o: { jacket, jacketD, shirt, tie (-1 none), legs, shoes, hair
//                             'short' | 'long' | 'bald' | 'cap', cap (tint), glasses, skirt }
//  actors
//   actor(r, sheet, pose, dir, x, y, s, t, o)   feet at (x, y). pose: idle | run | kick | tackle | cele
//                             | stand (still; facing down he looks straight out, where idle looks aside)
//                             | sit (a seat about 5 * s high) | reach (dir left / right: an arm held
//                             out, for a handshake or a pointing hand). dir: down | up | right | left.
//                             o: { shadow: tint (default INK; -1 none), f: a frame held instead of the
//                             animation, fps }. People in plain clothes: idle, stand, run (a walk), cele, sit, reach.
//                             A player's cele shows his face whatever dir is
//   bust(r, sheet, dir, x, y, s)      head and shoulders only, cut off at y (a window, a TV, a car)
//   HEIGHT                    20: an actor is about 20 * s pixels tall
//  grounds and skies
//   sky(r, y0, y1, t, o)      night with twinkling stars; o: { stars: how many (60), glow: true: lighter low down }
//   pitch(r, y0, y1, o)       mown grass seen from the side, y0 the far edge; o: { line: y of a touchline }
//   crowd(r, x, y, w, rows, t, o)     spectators, rows of 16 * s; o: { s (1), fps (3; 7: wild) }
//   backs(r, y, t, o)         the backs of heads along the bottom, dark; y their top; o: { s (2), fps, gap }
//   tower(r, x, y, s, o)      a floodlight, foot at (x, y), 56 * s tall; o: { on (true), glow (radius) }
//   glow(r, x, y, R, tint)    a round dithered light
//   beam(r, x0, y0, w0, x1, y1, w1, tint)  a dithered cone of light, downwards from (x0, y0) to (x1, y1)
//   stadium(r, x, y, g, t, o) a ground far away, its middle at x, standing on y; g: the size (1 = 150
//                             wide, 60 tall; any number); o: { lit: towers lit, 0..4 }
//   road(r, y, h, off)        a road with dashes moved left by off pixels
//   tunnel(r, x, y, w, h, t, o)  a players' tunnel around a bright mouth (x, y, w, h: the opening);
//                             the walls fill the picture; o: { inside(r): draws the view in the mouth }
//  things
//   ball(r, x, y, s, spin, o) y: the ground under it; spin: a growing number turns it; o: { z: height, shadow }
//   goal(r, x, y, w, h, o)    a goal seen from the front, its foot in the middle at (x, y);
//                             o: { hit: [x, y, 0..1] the net pushed out there }
//   goalSide(r, x, y, s, flip)  the match's own goal, 16 x 80 * s, from its top left
//   badge(r, club, x, y, s)   the club's shield, 25 x 27 * s, from its top left (club: ctx, ctx.to, ctx.opp)
//   bus(r, x, y, s, t, o)     the team bus going right, 118 x 43 * s, tyres on y, x its left end;
//                             o: { club, speed (0: parked), faces: [sheet or -1 for each of 6 windows], beam }
//   shirt(r, kit, x, y, s, o) a shirt held up, 18 x 14 * s, x its middle, y its top; o: { num, skin: the
//                             holder's hands, club: the badge instead of a number }
//   trophy(r, kind, x, y, s, t)  foot at (x, y); 0 the cup (gold, handles, 18 x 22), 1 the league (silver)
//   desk(r, x, y, w, h, o)    from its top left; o: { tint, front }
//   sofa(r, x, y, s, tint)    64 x 24 * s, foot in the middle at (x, y); the seat is 9 * s above y
//   tv(r, x, y, s, t, o)      40 x 30 * s, foot in the middle; o: { inside(r, x, y, w, h) } else a match
//   boots(r, x, y, s, tint)   a pair, 16 x 7 * s, foot in the middle
//   window(r, x, y, w, h, t, o)  a window on the night; o: { lights: true: the ground's floodlights }
//   board(r, y0, y1, club)    a press wall, the badge and the code over and over
//   paper(r, x, y, w, h, k)   a sheet of paper, k 0..1 of the signature written
//   mic(r, x, y, s)           a microphone on a stand, foot at (x, y)
//   confetti(r, t, o)         falling paper; o: { n (90), tints, y0, y1 }; t from the moment it starts
//   flashes(r, t, x, y, w, h, o)  camera flashes in a box; o: { n: how busy (5), s (1) }
//  picture
//   rect(r, x, y, w, h, tint)   disc(r, x, y, R, tint)
//   dither(r, x, y, w, h, tint) every other pixel, in step over the whole view
//   text(r, str, x, y, tint, s) / textC (centred on x)   lettering that is part of the scenery
//   contrast(tint)            NIGHT or WHITE, whichever can be read on it
//   wipe(r, k)                blinds closing over the picture, k 0 open .. 1 shut
//   fade(r, k)                0 clear, then dithered, then black (hard steps)
//   cut(r, t, at, d)          a whole change of shot: the blinds shut before `at` and open after (d 0.3)
//   letterbox(r, k)           the two dark bands, k 0..1 (1) of the way in
//   caption(r, lines, t, from, to, o)  1 or 2 lines typed on in the lower band, each <= 46 characters;
//                             o: { tint }
//   TOP 18, BOTTOM 189, W 400, H 225

import { rect as rectA, text, label } from '../ui.js';
import { C } from '../palette.js';
import { SPR, KIT, FR } from '../procgen.js';
import { CLUBS, GK_KITS, LOOKS, kitSpec } from './data.js';
import { roundFixtures } from './schedule.js';
import { BOSS, SCENE_NAME, TEXT } from './story_defs.js';
import signing from './scene_signing.js';
import office from './scene_office.js';
import bus from './scene_bus.js';
import goal from './scene_goal.js';
import hat from './scene_hat.js';
import tunnel from './scene_tunnel.js';
import trophy from './scene_trophy.js';
import farewell from './scene_farewell.js';
import rival from './scene_rival.js';

const W = 400, H = 225, TOP = 18, BOTTOM = 189;
const R0 = Math.round;

// The specs of the scene being drawn (drawScene sets it before every draw): actor() reads the
// clothes of people who are not players from it.
let CAST = [];

// ---- time ------------------------------------------------------------------------------------
const clamp01 = k => (k < 0 ? 0 : k > 1 ? 1 : k);
const ramp = (t, a, b) => (b <= a ? (t >= b ? 1 : 0) : clamp01((t - a) / (b - a)));
const ease = (t, a, b) => { const k = ramp(t, a, b); return k * k * (3 - 2 * k); };
const lerp = (p, q, k) => R0(p + (q - p) * k);
const frame = (t, fps, n) => Math.floor((t < 0 ? 0 : t) * fps) % n;
const on = (t, a, b) => t >= a && t < b;
function hash(i, j) {
  let h = Math.imul((i | 0) + 0x3c6ef372, 0x9e3779b1) ^ Math.imul((j | 0) + 0x1b873593, 0x85ebca6b);
  h = Math.imul(h ^ (h >>> 15), 0x2c1b3c6d);
  h = Math.imul(h ^ (h >>> 12), 0x297a2d39);
  return (h ^ (h >>> 15)) >>> 1;
}
const rnd = (i, j) => (hash(i, j) % 65536) / 65536;

// ---- picture ---------------------------------------------------------------------------------
function rect(r, x, y, w, h, tint) {
  if (w > 0 && h > 0) rectA(r, R0(x), R0(y), R0(w), R0(h), tint, 1);
}
function disc(r, x, y, R, tint) {
  x = R0(x); y = R0(y);
  for (let j = -R; j <= R; j++) {
    const w = Math.floor(Math.sqrt((R + 0.4) * (R + 0.4) - j * j));
    rect(r, x - w, y + j, 2 * w + 1, 1, tint);
  }
}
// The atlas's checker, its pattern kept in step with the view whatever the box.
function dither(r, x, y, w, h, tint) {
  x = R0(x); y = R0(y); w = R0(w); h = R0(h);
  if (x < 0) { w += x; x = 0; }
  if (y < 0) { h += y; y = 0; }
  if (x + w > W) w = W - x;
  if (y + h > H) h = H - y;
  const [cx, cy] = SPR.CHECKER;
  for (let j = 0; j < h; j += 14) for (let i = 0; i < w; i += 14) {
    const tw = Math.min(14, w - i), th = Math.min(14, h - j);
    r.add(cx + ((x + i) & 1), cy + ((y + j) & 1), tw, th, x + i, y + j, tw, th, tint, 1);
  }
}
const words = (r, s, x, y, tint, s1) => text(r, s, R0(x), R0(y), tint, s1 || 1);
const wordsC = (r, s, x, y, tint, s1) => text(r, s, R0(x - s.length * 3 * (s1 || 1)), R0(y), tint, s1 || 1);
const LIGHT = [C.PALE, C.CHALK, C.WHITE, C.G5, C.LIME, C.CREAM, C.YELLOW, C.ORANGE, C.SALMON, C.TAN, C.SKIN, C.CYAN, C.SILVER, C.SKY];
const contrast = tint => (LIGHT.indexOf(tint) >= 0 ? C.NIGHT : C.WHITE);

function wipe(r, k) {
  const w = R0(20 * clamp01(k));
  if (w > 0) for (let i = 0; i < 20; i++) rect(r, i * 20, 0, w, H, C.INK);
}
function fade(r, k) {
  if (k >= 0.67) rect(r, 0, 0, W, H, C.INK);
  else if (k >= 0.33) dither(r, 0, 0, W, H, C.INK);
}
function cut(r, t, at, d) {
  d = d || 0.3;
  if (t > at - d && t < at + d) wipe(r, t < at ? ramp(t, at - d, at - 0.05) : 1 - ramp(t, at + 0.05, at + d));
}
function letterbox(r, k) {
  k = k === undefined ? 1 : clamp01(k);
  const a = R0(TOP * k), b = R0((H - BOTTOM) * k);
  rect(r, 0, 0, W, a, C.INK); rect(r, 0, H - b, W, b, C.INK);
  if (a > 0) { rect(r, 0, a - 1, W, 1, C.NIGHT); rect(r, 0, H - b, W, 1, C.NIGHT); }
}
function caption(r, lines, t, from, to, o) {
  from = from || 0;
  if (t < from || (to !== undefined && t >= to)) return;
  const L = (Array.isArray(lines) ? lines : [lines]).slice(0, 2).map(s => String(s).slice(0, TEXT.CAPTION));
  let n = Math.max(0, Math.floor((t - from - 0.2) * 34) + 1);   // (once the plate is open)
  let w = 0;
  for (const s of L) if (s.length > w) w = s.length;
  const pw = w * 6 + 20, x0 = (W - pw) >> 1, h = L.length * 11 + 9, y0 = BOTTOM + ((H - BOTTOM - h) >> 1);
  const grow = R0(pw * ease(t, from, from + 0.2));
  rect(r, x0 + ((pw - grow) >> 1), y0, grow, h, C.NIGHT);
  rect(r, x0 + ((pw - grow) >> 1), y0, grow, 1, C.SLATE);
  for (let i = 0; i < L.length && n > 0; i++) {
    const s = L[i];
    label(r, s.slice(0, n), (W - s.length * 6) >> 1, y0 + 6 + i * 11, o && o.tint !== undefined ? o.tint : i === 0 ? C.WHITE : C.PALE, 1);
    n -= s.length;
  }
}

// ---- people ------------------------------------------------------------------------------------
// A kit spec (what paintKits takes) for people in plain clothes: the sheet gives the face and the
// hair; `wear` is what actor() draws the body from (paintKits ignores it).
function plain(look, wear, o) {
  const w = Object.assign({}, wear, o);
  return {
    shirt: w.jacket, shirtD: w.jacketD, shorts: w.legs, shortsD: w.legs, socks: w.legs, trim: w.shirt,
    skin: look.skin, skinD: look.skinD, hair: look.hair, hairHi: look.hairHi, gk: false, wear: w,
  };
}
const SUIT = { jacket: C.SLATE, jacketD: C.NAVY, shirt: C.WHITE, tie: C.RED, legs: C.SLATE, shoes: C.BROWN0, hair: 'short', open: true };
const COAT = { jacket: C.BROWN1, jacketD: C.BROWN0, shirt: C.CHALK, tie: C.MAROON, legs: C.SLATE, shoes: C.BROWN0, hair: 'short', open: true, long: true };
const TRACK = { jacket: C.STEEL, jacketD: C.SLATE, shirt: C.WHITE, tie: -1, legs: C.SLATE, shoes: C.CHALK, hair: 'short', open: false, stripe: true };
const CARDI = { jacket: C.PURPLE, jacketD: C.NAVY, shirt: C.SALMON, tie: -1, legs: C.STEEL, shoes: C.BROWN1, hair: 'long', open: true, skirt: true };

function player(club, look, gk) { return kitSpec(gk ? club.gkKit : club.kit, look, gk); }

// Where the head sits in a sheet's cell: [column, row, x, y, w, h] for down, up, side; by cell size.
const HEAD24 = [[2, 0, 7, 5, 10, 8], [0, 1, 7, 4, 9, 9], [0, 2, 7, 4, 10, 8]];
const HEAD16 = [[0, 0, 4, 0, 8, 7], [0, 1, 4, 0, 8, 7], [0, 2, 5, 0, 7, 7]];

function headOf(r, sheet, d, flip, x, y, s, w) {      // (x, y): the middle of its bottom edge
  const c = KIT.cell[sheet], h = (c >= 24 ? HEAD24 : HEAD16)[d];
  const sx = KIT.x[sheet] + h[0] * c + h[2], sy = KIT.y[sheet] + h[1] * c + h[3];
  const dw = h[4] * s, dh = h[5] * s, dx = R0(x - (h[4] / 2) * s), dy = R0(y - dh);
  // long hair behind the face
  if (w.hair === 'long') {
    const hr = w._hair;
    rect(r, dx - s, dy + 2 * s, dw + 2 * s, dh + s, C.INK);
    rect(r, dx, dy + 2 * s, dw, dh, hr);
  }
  if (flip) r.add(sx + h[4], sy, -h[4], h[5], dx, dy, dw, dh, -1, 1);
  else r.add(sx, sy, h[4], h[5], dx, dy, dw, dh, -1, 1);
  if (w.hair === 'long') {
    rect(r, dx, dy + 3 * s, s, dh - 2 * s, w._hair);
    if (d !== 2) rect(r, dx + dw - s, dy + 3 * s, s, dh - 2 * s, w._hair);
  } else if (w.hair === 'bald' && d !== 1) {
    rect(r, dx + 2 * s, dy + s, dw - 4 * s, 2 * s, w._skin);
  } else if (w.hair === 'cap') {
    const cap = w.cap === undefined ? C.MAROON : w.cap;
    rect(r, dx, dy - s, dw, 4 * s, C.INK);
    rect(r, dx + s, dy, dw - 2 * s, 2 * s, cap);
    if (d === 2) rect(r, flip ? dx - 2 * s : dx + dw - s, dy + 2 * s, 3 * s, s, C.INK);
  }
  if (w.glasses && d === 0) {
    rect(r, dx + 2 * s, dy + 5 * s, 6 * s, s, C.INK);
    rect(r, dx + 2 * s, dy + 6 * s, 2 * s, s, C.CYAN); rect(r, dx + 6 * s, dy + 6 * s, 2 * s, s, C.CYAN);
  }
}

// A person in plain clothes on a grid 24 wide: the feet at y 24, the head's foot at y 11.
function person(r, sheet, spec, pose, d, flip, x, y, s, t, o) {
  const w = spec.wear;
  if (w._hair === undefined) { w._hair = spec.hair; w._skin = spec.skin; }
  const x0 = R0(x) - 12 * s, y0 = R0(y) - 24 * s;
  const P = (gx, gy, gw, gh, tint) => rect(r, x0 + (flip ? 24 - gx - gw : gx) * s, y0 + gy * s, gw * s, gh * s, tint);
  const walk = pose === 'run', sit = pose === 'sit';
  const f = o.f !== undefined ? o.f & 3 : walk ? frame(t, o.fps || 7, 4) : 0;
  const breath = pose === 'idle' && o.f === undefined && frame(t + sheet * 0.7, 1.1, 2) === 1 ? 1 : 0;
  const up = sit ? 3 : pose === 'cele' ? -frame(t + sheet * 0.13, 5, 2) : walk && (f & 1) ? -1 : 0;     // the body's shift
  const legs = w.legs, shoe = w.shoes, bare = w.skirt ? spec.skin : legs;
  const leg = (gx, gy, gh) => { P(gx - 1, gy, 5, gh + 1, C.INK); P(gx, gy, 3, gh - 1, bare); P(gx, gy + gh - 1, 3, 1, shoe); };
  // legs
  if (d === 2) {
    if (sit) { P(8, 18, 11, 4, C.INK); P(9, 19, 9, 2, legs); leg(15, 20, 3); P(15, 19, 3, 2, legs); }
    else if (walk && f === 0) { leg(12, 19, 4); leg(7, 19, 3); }
    else if (walk && f === 2) { leg(7, 19, 4); leg(12, 19, 3); }
    else { leg(10, 19, 4); }
  } else {
    leg(8, 19, walk && f === 0 ? 3 : 4); leg(13, 19, walk && f === 2 ? 3 : 4);
    P(9, 18, 6, 2, legs);
  }
  const b = up;
  if (d === 2) {
    P(7, 11 + b, 9, 8, C.INK);
    P(8, 12 + b, 7, 7, w.jacket); P(8, 12 + b, 1, 7, w.jacketD);
    if (w.open) P(14, 12 + b, 1, 3, w.shirt);
    if (w.stripe) P(8, 15 + b, 7, 1, w.shirt);
    if (w.long && !sit) { P(7, 19 + b, 9, 3, C.INK); P(8, 19 + b, 7, 2, w.jacket); }
    if (w.skirt && !sit) { P(6, 18 + b, 11, 4, C.INK); P(7, 18 + b, 9, 3, legs); }
    if (pose === 'reach') { P(10, 12 + b, 11, 4, C.INK); P(10, 13 + b, 8, 2, w.jacket); P(18, 13 + b, 2, 2, spec.skin); }
    else if (pose === 'cele') { P(10, 5 + b, 4, 9, C.INK); P(11, 7 + b, 2, 6, w.jacket); P(11, 6 + b, 2, 1, spec.skin); }
    else {
      const a = walk ? (f === 0 ? 2 : f === 2 ? -1 : 0) : 0;
      P(10 + a, 13 + b, 3, 5, w.jacketD); P(10 + a, 17 + b, 3, 1, spec.skin);
    }
  } else {
    P(6, 11 + b, 12, 8, C.INK);
    if (pose !== 'cele') P(5, 12 + b, 14, 7, C.INK);
    P(7, 12 + b, 10, 7, w.jacket);
    if (pose === 'cele') {
      P(3, 4 + b, 4, 10, C.INK); P(17, 4 + b, 4, 10, C.INK);
      P(4, 6 + b, 2, 7, w.jacket); P(18, 6 + b, 2, 7, w.jacket);
      P(6, 12 + b, 1, 2, w.jacket); P(17, 12 + b, 1, 2, w.jacket);
      P(4, 5 + b, 2, 1, spec.skin); P(18, 5 + b, 2, 1, spec.skin);
    } else {
      P(6, 13 + b, 1, 4, w.jacket); P(17, 13 + b, 1, 4, w.jacket);
      P(8, 14 + b, 1, 4, w.jacketD); P(15, 14 + b, 1, 4, w.jacketD);
      P(6, 17 + b, 2, 1, spec.skin); P(16, 17 + b, 2, 1, spec.skin);
    }
    if (d === 1) P(12, 13 + b, 1, 6, w.jacketD);
    else if (w.open) {
      P(10, 12 + b, 4, 2, w.shirt); P(11, 14 + b, 2, 2, w.shirt);
      if (w.tie >= 0) P(11, 13 + b, 2, 4, w.tie);
      P(10, 14 + b, 1, 2, w.jacketD); P(13, 14 + b, 1, 2, w.jacketD);
      if (w.tie < 0) P(11, 16 + b, 2, 3, w.jacketD); else P(11, 17 + b, 1, 2, w.jacketD);
    } else { P(11, 12 + b, 2, 7, w.jacketD); P(11, 12 + b, 2, 1, w.shirt); }
    if (w.stripe) { P(6, 15 + b, 1, 1, w.shirt); P(17, 15 + b, 1, 1, w.shirt); P(8, 13 + b, 2, 1, w.shirt); P(14, 13 + b, 2, 1, w.shirt); }
    if (w.long && !sit) { P(6, 19 + b, 12, 3, C.INK); P(7, 19 + b, 10, 2, w.jacket); P(12, 19 + b, 1, 2, w.jacketD); }
    if (w.skirt && !sit) { P(6, 18 + b, 12, 4, C.INK); P(7, 18 + b, 10, 3, legs); }
  }
  headOf(r, sheet, d, flip, x0 + 12 * s, y0 + (12 + b + breath) * s - s, s, w);
}

const POSE = {
  idle: [FR.IDLE, 2, 1.1], run: [FR.RUN, 4, 9], kick: [FR.KICK, 2, 3], tackle: [FR.TACKLE, 2, 3], cele: [FR.CELE, 2, 4],
};
const NO = Object.freeze({});
function shadowAt(r, x, y, s, tint) {
  rect(r, x - 5 * s, y - 2 * s, 10 * s, s, tint); rect(r, x - 6 * s, y - s, 12 * s, s, tint); rect(r, x - 5 * s, y, 10 * s, s, tint);
}
function actor(r, sheet, pose, dir, x, y, s, t, o) {
  o = o || NO; x = R0(x); y = R0(y);
  const d = dir === 'up' ? 1 : dir === 'down' ? 0 : 2, flip = dir === 'left';
  const sh = o.shadow === undefined ? C.INK : o.shadow;
  if (sh >= 0) shadowAt(r, x, y, s, sh);
  const spec = CAST[sheet];
  if (spec && spec.wear) { person(r, sheet, spec, pose, d, flip, x, y, s, t, o); return; }
  const c = KIT.cell[sheet];
  const sit = pose === 'sit', reach = pose === 'reach';
  const still = pose === 'stand', p = still ? (d === 0 && c >= 24 ? POSE.run : POSE.idle) : POSE[pose] || POSE.idle;
  const f = o.f !== undefined ? o.f % p[1]
    : pose === 'idle' ? (frame(t + sheet * 0.9, 0.9, 3) === 2 ? 1 : 0)
      : sit || reach || still ? 0 : frame(t + (pose === 'cele' ? sheet * 0.13 : 0), o.fps || p[2], p[1]);
  const sx = KIT.x[sheet] + (p[0] + f) * c, sy = KIT.y[sheet] + d * c;
  const cut = sit ? (c >= 24 ? 6 : 4) : 0;             // rows of legs left out when seated
  const h = c - cut, x0 = x - (c >> 1) * s, y0 = y - (c - 1) * s + (sit ? 3 * s : 0);
  if (flip) r.add(sx + c, sy, -c, h, x0, y0, c * s, h * s, -1, 1);
  else r.add(sx, sy, c, h, x0, y0, c * s, h * s, -1, 1);
  if (!spec) return;
  if (sit) {
    const m = flip ? -1 : 1, box = (gx, gy, gw, gh, tint) => rect(r, m > 0 ? x + gx * s : x - (gx + gw) * s, y + gy * s, gw * s, gh * s, tint);
    if (d === 2) {
      box(-3, -5, 10, 4, C.INK); box(-2, -4, 5, 2, spec.shorts); box(3, -4, 3, 2, spec.skin);
      box(2, -3, 5, 4, C.INK); box(3, -4, 3, 2, spec.skin); box(3, -2, 3, 2, spec.shorts);
    } else {
      box(-5, -5, 10, 5, C.INK); box(-4, -5, 8, 1, spec.shorts);
      box(-4, -4, 3, 1, spec.skin); box(1, -4, 3, 1, spec.skin);
      box(-4, -3, 3, 2, spec.shorts); box(1, -3, 3, 2, spec.shorts);
    }
  } else if (reach) {
    const m = flip ? -1 : 1, box = (gx, gy, gw, gh, tint) => rect(r, m > 0 ? x + gx * s : x - (gx + gw) * s, y + gy * s, gw * s, gh * s, tint);
    box(-1, -10, 10, 4, C.INK); box(-1, -9, 4, 2, spec.shirt); box(3, -9, 5, 2, spec.skin);
  }
}

// Head and shoulders, cut off at y.
function bust(r, sheet, dir, x, y, s) {
  x = R0(x); y = R0(y);
  const d = dir === 'up' ? 1 : dir === 'down' ? 0 : 2, flip = dir === 'left', spec = CAST[sheet];
  if (spec && spec.wear) {
    const w = spec.wear;
    if (w._hair === undefined) { w._hair = spec.hair; w._skin = spec.skin; }
    rect(r, x - 7 * s, y - 4 * s, 14 * s, 4 * s, C.INK); rect(r, x - 6 * s, y - 5 * s, 12 * s, s, C.INK);
    rect(r, x - 6 * s, y - 3 * s, 12 * s, 3 * s, w.jacket); rect(r, x - 5 * s, y - 4 * s, 10 * s, s, w.jacket);
    if (d === 0) {
      rect(r, x - 2 * s, y - 4 * s, 4 * s, 2 * s, w.shirt); rect(r, x - s, y - 2 * s, 2 * s, 2 * s, w.tie >= 0 ? w.tie : w.shirt);
    } else if (d === 2 && w.open) rect(r, flip ? x - 4 * s : x + 3 * s, y - 4 * s, s, 3 * s, w.shirt);
    headOf(r, sheet, d, flip, x, y - 4 * s, s, w);
    return;
  }
  const c = KIT.cell[sheet], q = c >= 24 ? 17 : 10, col = d === 0 && c >= 24 ? 2 : 0;
  const sx = KIT.x[sheet] + col * c, sy = KIT.y[sheet] + d * c;
  if (flip) r.add(sx + c, sy, -c, q, x - (c >> 1) * s, y - q * s, c * s, q * s, -1, 1);
  else r.add(sx, sy, c, q, x - (c >> 1) * s, y - q * s, c * s, q * s, -1, 1);
}

// ---- grounds and skies ---------------------------------------------------------------------------
function sky(r, y0, y1, t, o) {
  o = o || NO;
  const h = y1 - y0, a = y0 + R0(h * 0.45), b = y0 + R0(h * 0.8);
  rect(r, 0, y0, W, h, C.INK);
  rect(r, 0, a, W, y1 - a, C.NIGHT); dither(r, 0, a - 6, W, 6, C.NIGHT);
  if (o.glow) { rect(r, 0, b, W, y1 - b, C.NAVY); dither(r, 0, b - 8, W, 8, C.NAVY); }
  const n = o.stars === undefined ? 60 : o.stars;
  for (let i = 0; i < n; i++) {
    const x = hash(i, 1) % W, y = y0 + hash(i, 2) % Math.max(1, R0(h * 0.85)), k = hash(i, 3) % 10;
    const dim = frame(t + rnd(i, 4) * 5, 0.8, 5) === 0;
    rect(r, x, y, 1, 1, dim ? C.SLATE : k < 2 ? C.WHITE : k < 6 ? C.PALE : C.STEEL);
    if (k === 0 && !dim) { rect(r, x - 1, y, 3, 1, C.PALE); rect(r, x, y - 1, 1, 3, C.PALE); rect(r, x, y, 1, 1, C.WHITE); }
  }
}
function pitch(r, y0, y1, o) {
  o = o || NO;
  rect(r, 0, y0, W, y1 - y0, C.G2);
  let y = y0, h = 4, i = 0;
  while (y < y1) {
    const e = Math.min(y1, y + h);
    if (i & 1) rect(r, 0, y, W, e - y, C.G3);
    y = e; h = R0(h * 1.45) + 1; i++;
  }
  rect(r, 0, y0, W, 1, C.G1);
  for (let j = 0; j < 70; j++) {
    const gy = y0 + 2 + hash(j, 21) % Math.max(1, y1 - y0 - 2);
    rect(r, hash(j, 22) % W, gy, 2, 1, (j & 1) ? C.G1 : C.G4);
  }
  if (o.line !== undefined) rect(r, 0, o.line, W, 2, C.CHALK);
}
function crowd(r, x, y, w, rows, t, o) {
  o = o || NO;
  const S = SPR.CROWD, s = o.s || 1, c = 16 * s, beat = Math.floor(t * (o.fps || 3));
  x = R0(x); y = R0(y); w = R0(w);
  for (let j = 0; j < rows; j++) for (let i = 0; i * c < w; i++) {
    const v = (i * 5 + j * 3) & 3, f = (beat + i + j * 2) % 3, cw = Math.min(16, Math.ceil((w - i * c) / s));
    r.add(S[0] + f * 16, S[1] + v * 16, cw, 16, x + i * c, y + j * c, cw * s, c, -1, 1);
  }
}
function backs(r, y, t, o) {
  o = o || NO;
  const B = SPR.CROWD_BACK, s = o.s || 2, c = 16 * s, gap = o.gap || 0, f = Math.floor(t * (o.fps || 2));
  for (let i = 0; i * (c + gap) < W; i++) {
    const y1 = R0(y) + ((i * 7) & 3) * s;
    r.add(B[0], B[1] + ((f + i) & 1) * 16, 16, 16, i * (c + gap), y1, c, c, -1, 1);
    if (y1 + c < H) rect(r, i * (c + gap), y1 + c, c, H - y1 - c, C.INK);
  }
}
function glow(r, x, y, R, tint) {
  x = R0(x); y = R0(y); R = R0(R);
  const q = R > 14 ? 2 : 1;
  for (let j = -R; j < R; j += q) {
    const w = Math.floor(Math.sqrt(Math.max(0, R * R - (j + q / 2) * (j + q / 2))));
    if (w > 0) dither(r, x - w, y + j, 2 * w, q, tint);
  }
}
function beam(r, x0, y0, w0, x1, y1, w1, tint) {
  const n = y1 - y0;
  for (let j = 0; j < n; j += 2) {
    const k = j / n, w = w0 + (w1 - w0) * k;
    dither(r, x0 + (x1 - x0) * k - w / 2, y0 + j, w, Math.min(2, n - j), tint);
  }
}
function tower(r, x, y, s, o) {
  o = o || NO;
  const T = SPR.TOWER, lit = o.on !== false;
  x = R0(x); y = R0(y);
  if (lit && o.glow !== 0) glow(r, x, y - 51 * s, o.glow || 16 * s, C.STEEL);
  r.add(T[0], T[1], 12, 56, x - 6 * s, y - 56 * s, 12 * s, 56 * s, -1, 1);
  if (!lit) for (let j = 0; j < 2; j++) for (let i = 0; i < 3; i++) rect(r, x + (-5 + i * 4) * s, y + (-54 + j * 3) * s, 2 * s, 2 * s, C.SLATE);
}
function stadium(r, x, y, g, t, o) {
  o = o || NO;
  const lit = o.lit === undefined ? 4 : o.lit, w = 150 * g, h = 24 * g;
  const TX = [-0.5, -0.27, 0.27, 0.5], ORDER = [1, 2, 0, 3];
  if (lit > 0) {                                        // the light over the bowl
    const lw = w * (0.4 + 0.12 * lit), lh = R0((10 + 5 * lit) * g);
    for (let j = 0; j < lh; j += 2) {
      const q = Math.sqrt(1 - (j / lh) * (j / lh)) * lw;
      dither(r, x - q / 2, y - h - j - 2, q, 2, C.SLATE);
    }
  }
  for (let i = 0; i < 4; i++) {
    const isOn = ORDER.indexOf(i) < lit, tx = x + TX[i] * w, th = (i === 0 || i === 3 ? 60 : 52) * g;
    const pw = Math.max(1, R0(1.5 * g)), hw = Math.max(5, R0(11 * g)), hh = Math.max(3, R0(6 * g));
    if (isOn) glow(r, tx, y - th, 13 * g, C.STEEL);
    rect(r, tx - pw / 2, y - th, pw, th, C.STEEL);
    rect(r, tx - hw / 2, y - th, hw, hh, isOn ? C.WHITE : C.SLATE);
    if (isOn) rect(r, tx - hw / 2, y - th + hh - 1, hw, 1, C.CREAM);
  }
  rect(r, x - w / 2, y - h, w, h, C.NAVY);
  rect(r, x - w * 0.42, y - h - 4 * g, w * 0.84, 4 * g + 1, C.NAVY);
  rect(r, x - w * 0.42, y - h - 4 * g, w * 0.84, Math.max(1, R0(g)), C.SLATE);
  rect(r, x - w / 2, y - h, w * 0.08, Math.max(1, R0(g)), C.SLATE); rect(r, x + w * 0.42, y - h, w * 0.08, Math.max(1, R0(g)), C.SLATE);
  const n = 13, step = w / n;                          // the lit gates
  for (let i = 0; i < n; i++) {
    const gx = x - w / 2 + (i + 0.3) * step;
    rect(r, gx, y - 7 * g, step * 0.4, 7 * g, lit > 0 ? C.YELLOW : C.SLATE);
    rect(r, gx, y - 16 * g, step * 0.4, 3 * g, lit > 1 && (hash(i, 8) & 3) ? C.TAN : C.SLATE);
  }
}
function road(r, y, h, off) {
  rect(r, 0, y, W, h, C.NAVY);
  rect(r, 0, y, W, 2, C.SLATE);
  const m = ((R0(off) % 60) + 60) % 60;
  for (let x = -m; x < W; x += 60) rect(r, x, y + (h >> 1), 30, 2, C.PALE);
  for (let i = 0; i < 40; i++) {
    const x = (((hash(i, 31) % 440) - R0(off)) % 440 + 440) % 440 - 20;
    rect(r, x, y + 4 + hash(i, 32) % Math.max(1, h - 6), 4, 1, C.NIGHT);
  }
}
function tunnel_(r, x, y, w, h, t, o) {
  o = o || NO;
  if (o.inside) o.inside(r);
  else {
    rect(r, x, y, w, h, C.INK); crowd(r, x, y, w, Math.ceil(h * 0.55 / 16), t, { fps: 5 });
    rect(r, x, y + h * 0.55, w, h * 0.45, C.G3); rect(r, x, y + h * 0.55, w, 2, C.G4);
  }
  rect(r, 0, 0, W, y, C.NIGHT); rect(r, 0, y, x, H - y, C.NIGHT); rect(r, x + w, y, W - x - w, H - y, C.NIGHT);
  const yb = y + h;
  rect(r, 0, yb, W, H - yb, C.SLATE);
  for (let j = yb; j < H; j += 2) {                    // the walls lean in towards the mouth; light on the floor
    const k = (j - yb) / (H - yb), xl = x * (1 - k), xr = x + w + (W - x - w) * k;
    rect(r, 0, j, xl, 2, C.NIGHT); rect(r, xr, j, W - xr, 2, C.NIGHT);
    if (k < 0.7) dither(r, x - 10 * k, j, w + 20 * k, 2, C.PALE);
  }
  for (let i = 1; i < 5; i++) {                        // joints in the walls and the roof
    const k = i / 5, ax = R0(x * k), bx = R0(W - (W - x - w) * k), ay = R0(y * k);
    rect(r, ax, ay, 1, lerp(H, yb, k) - ay, C.NAVY); rect(r, bx - 1, ay, 1, lerp(H, yb, k) - ay, C.NAVY);
    rect(r, ax, ay, bx - ax, 1, C.NAVY);
  }
  rect(r, x - 4, y - 4, w + 8, 4, C.STEEL); rect(r, x - 4, y, 4, h, C.STEEL); rect(r, x + w, y, 4, h, C.STEEL);
  rect(r, x - 1, y - 1, w + 2, 1, C.CHALK); rect(r, x - 1, y, 1, h, C.CHALK); rect(r, x + w, y, 1, h, C.CHALK);
}

// ---- things --------------------------------------------------------------------------------------
function ball(r, x, y, s, spin, o) {
  o = o || NO;
  const B = SPR.BALL_BIG, f = Math.floor(Math.abs(spin || 0)) & 3, z = o.z || 0;
  const sh = o.shadow === undefined ? C.INK : o.shadow;
  if (sh >= 0) { rect(r, x - 2 * s, y - s, 5 * s, s, sh); rect(r, x - 3 * s, y, 7 * s, Math.max(1, s >> 1), sh); }
  r.add(B[0] + f * 8, B[1], 8, 8, R0(x) - 4 * s, R0(y - z) - 8 * s, 8 * s, 8 * s, -1, 1);
}
function goal_(r, x, y, w, h, o) {
  o = o || NO; x = R0(x - w / 2); y = R0(y - h);
  const F = SPR.FENCE;
  for (let j = 0; j < h; j += 32) for (let i = 0; i < w; i += 16) {
    const tw = Math.min(16, w - i), th = Math.min(32, h - j);
    r.add(F[0], F[1], tw, th, x + i, y + j, tw, th, C.STEEL, 1);
  }
  if (o.hit && o.hit[2] > 0) glow(r, o.hit[0], o.hit[1], 4 + 16 * o.hit[2], C.CHALK);
  rect(r, x + 5, y + h - 1, w - 10, 1, C.GREY);
  rect(r, x - 1, y - 1, w + 2, 5, C.INK); rect(r, x - 1, y, 5, h, C.INK); rect(r, x + w - 4, y, 5, h, C.INK);
  rect(r, x, y, w, 3, C.WHITE); rect(r, x, y, 3, h, C.WHITE); rect(r, x + w - 3, y, 3, h, C.WHITE);
  rect(r, x + 3, y + 2, w - 6, 1, C.SILVER); rect(r, x + 2, y + 3, 1, h - 3, C.SILVER); rect(r, x + w - 1, y + 3, 1, h - 3, C.SILVER);
}
function goalSide(r, x, y, s, flip) {
  const G = SPR.GOAL;
  if (flip) r.add(G[0] + 16, G[1], -16, 80, R0(x), R0(y), 16 * s, 80 * s, -1, 1);
  else r.add(G[0], G[1], 16, 80, R0(x), R0(y), 16 * s, 80 * s, -1, 1);
}
function badge(r, club, x, y, s) {
  x = R0(x); y = R0(y);
  const k = club.kit, P = (a, b, w, h, tint) => rect(r, x + a * s, y + b * s, w * s, h * s, tint);
  // a shield: [inset, rows] from the top down
  const rows = [[0, 14], [1, 3], [2, 2], [3, 2], [5, 2], [7, 2], [9, 2]];
  const shield = (g, tint, cutTop) => {
    let yy = 0;
    for (const [i, n] of rows) {
      const a = i + g, w = 25 - 2 * a, y1 = Math.max(yy, cutTop), y2 = yy + n - (i === 9 ? g : 0);
      if (w > 0 && y2 > y1) P(a, y1, w, y2 - y1, tint);
      yy += n;
    }
  };
  shield(0, C.INK, 0); shield(1, k.trim === k.shirt ? k.shorts : k.trim, 1); shield(2, k.shirt, 2);
  P(2, 2, 21, 9, k.shirtD);
  words(r, club.code, x + 4 * s, y + 3 * s, contrast(k.shirtD), s);
  const B = SPR.BALL_BIG;
  r.add(B[0], B[1], 8, 8, x + 8 * s, y + 13 * s, 8 * s, 8 * s, -1, 1);
}
function bus_(r, x, y, s, t, o) {
  o = o || NO; x = R0(x); y = R0(y);
  const club = o.club || o, k = club.kit, sp = o.speed === undefined ? 1 : o.speed;
  const bob = sp > 0 && frame(t, 6, 5) === 0 ? 1 : 0;
  const y0 = y - 43 * s + bob;
  const P = (a, b, w, h, tint) => rect(r, x + a * s, y0 + b * s, w * s, h * s, tint);
  if (o.beam !== false) {                               // the headlight on the road
    for (let j = 0; j < 14 * s; j += 2) dither(r, x + 117 * s, y0 + 29 * s + j, (10 + j / s * 3.2) * s, 2, C.CREAM);
  }
  rect(r, x + 2 * s, y - s, 114 * s, 3 * s, C.INK);
  P(1, 1, 116, 37, C.INK); P(3, 0, 111, 39, C.INK); P(0, 5, 118, 32, C.INK);
  P(3, 1, 111, 37, k.shirt); P(1, 5, 116, 31, k.shirt);
  P(4, 1, 109, 2, k.shirtD); P(1, 33, 116, 4, k.shirtD);
  P(20, -2, 26, 3, C.INK); P(21, -1, 24, 2, C.STEEL);
  const line = k.trim === k.shirt || (k.shirt === C.CYAN) ? k.shorts : k.trim;
  P(1, 20, 116, 1, line); P(1, 31, 116, 1, line);
  const faces = o.faces || [];
  for (let i = 0; i < 6; i++) {
    const wx = 5 + i * 16;
    P(wx - 1, 5, 16, 14, C.INK); P(wx, 6, 14, 12, C.YELLOW); P(wx, 6, 14, 2, C.CREAM);
    P(wx, 15, 14, 3, C.BROWN1);
    const f = faces[i];
    if (f >= 0) bust(r, f, 'right', x + (wx + 7) * s, y0 + 18 * s, s);
    P(wx - 1, 18, 16, 1, C.INK); P(wx - 1, 5, 16, 1, C.INK);
    P(wx - 1, 5, 1, 14, C.INK); P(wx + 14, 5, 1, 14, C.INK);
  }
  // the door and the windscreen
  P(101, 6, 7, 27, C.INK); P(102, 7, 5, 11, C.PALE); P(102, 19, 5, 13, k.shirtD);
  P(110, 5, 8, 15, C.INK); P(111, 6, 7, 13, C.PALE); P(114, 6, 1, 6, C.WHITE);
  P(114, 27, 4, 4, C.CREAM); P(0, 24, 2, 5, C.RED);
  const nm = club.name || '';
  words(r, nm, x + (50 - nm.length * 3) * s, y0 + 22 * s, contrast(k.shirt), s);
  for (const wx of [22, 88]) {
    const cx = x + wx * s, cy = y - 7 * s;
    disc(r, cx, cy, 9 * s, C.INK); disc(r, cx, cy, 7 * s, C.NIGHT); disc(r, cx, cy, 4 * s, C.SILVER); disc(r, cx, cy, s, C.INK);
    const f = sp > 0 ? frame(t * sp, 14, 4) : 0;
    const D = [[1, 0], [0.7, 0.7], [0, 1], [-0.7, 0.7]][f];
    for (const m of [-3, 3]) rect(r, cx + (D[0] * m - 0.5) * s, cy + (D[1] * m - 0.5) * s, s, s, C.SLATE);
  }
}
const DIGIT = {
  9: ['###', '#.#', '###', '..#', '###'], 5: ['###', '#..', '###', '..#', '###'],
  1: ['.#.', '##.', '.#.', '.#.', '###'],
};
function shirt(r, k, x, y, s, o) {
  o = o || NO; x = R0(x) - 9 * s; y = R0(y);
  const P = (a, b, w, h, tint) => rect(r, x + a * s, y + b * s, w * s, h * s, tint);
  P(3, 0, 12, 15, C.INK); P(0, 0, 18, 7, C.INK); P(-1, 1, 20, 5, C.INK);
  P(4, 1, 10, 13, k.shirt); P(1, 1, 16, 4, k.shirt); P(0, 2, 18, 3, k.shirt);
  P(0, 4, 3, 1, k.trim); P(15, 4, 3, 1, k.trim); P(4, 5, 1, 8, k.shirtD); P(13, 5, 1, 8, k.shirtD); P(4, 13, 10, 1, k.shirtD);
  P(7, 1, 4, 1, k.trim); P(8, 0, 2, 1, C.INK);
  const g = DIGIT[o.num];
  if (g) for (let j = 0; j < 5; j++) for (let i = 0; i < 3; i++) if (g[j][i] === '#') P(6 + i * 2, 3 + j * 2, 2, 2, contrast(k.shirt));
  if (o.club) badge(r, o.club, x + 9 * s - 12, y + 4 * s, 1);
  if (o.skin !== undefined) for (const a of [1, 14]) { P(a - 1, -1, 5, 4, C.INK); P(a, 0, 3, 2, o.skin); }
}
function trophy_(r, kind, x, y, s, t) {
  x = R0(x) - 9 * s; y = R0(y) - 22 * s;
  const a = kind === 1 ? C.CHALK : C.YELLOW, b = kind === 1 ? C.SILVER : C.ORANGE, hi = kind === 1 ? C.WHITE : C.CREAM;
  const P = (gx, gy, w, h, tint) => rect(r, x + gx * s, y + gy * s, w * s, h * s, tint);
  P(5, 18, 8, 1, C.INK); P(3, 18, 12, 4, C.INK); P(4, 19, 10, 2, kind === 1 ? C.NAVY : C.BROWN1);
  P(6, 20, 6, 1, hi);
  if (kind === 1) {                                     // a tall cup with a lid and ribbons
    P(4, 2, 10, 11, C.INK); P(5, 1, 8, 13, C.INK); P(7, -2, 4, 4, C.INK); P(7, 13, 4, 6, C.INK);
    P(8, -1, 2, 2, b); P(5, 3, 8, 9, a); P(6, 2, 6, 11, a); P(8, 13, 2, 5, b);
    P(11, 3, 2, 9, b); P(6, 4, 1, 6, hi); P(5, 5, 8, 1, b);
    P(1, 4, 4, 1, C.INK); P(1, 4, 1, 6, C.INK); P(2, 5, 2, 7, C.RED); P(13, 4, 4, 1, C.INK); P(16, 4, 1, 6, C.INK); P(14, 5, 2, 7, C.SKY);
  } else {
    P(3, 0, 12, 9, C.INK); P(4, 8, 10, 4, C.INK); P(7, 11, 4, 8, C.INK);
    P(0, 1, 4, 7, C.INK); P(14, 1, 4, 7, C.INK); P(1, 2, 3, 5, b); P(14, 2, 3, 5, b); P(2, 3, 2, 3, C.INK); P(14, 3, 2, 3, C.INK);
    P(4, 1, 10, 7, a); P(5, 8, 8, 2, a); P(7, 10, 4, 1, b); P(8, 11, 2, 7, b); P(4, 1, 10, 1, hi);
    P(5, 3, 1, 5, hi); P(11, 2, 3, 6, b); P(11, 8, 2, 2, b);
  }
  const f = frame(t || 0, 5, 9);                        // a glint
  if (f < 2) { const gx = 5 + f * 5; P(gx - 1, 4, 3, 1, C.WHITE); P(gx, 3, 1, 3, C.WHITE); }
}
function desk(r, x, y, w, h, o) {
  o = o || NO;
  const a = o.tint === undefined ? C.BROWN1 : o.tint, f = o.front === undefined ? C.BROWN0 : o.front;
  rect(r, x - 1, y - 1, w + 2, h + 1, C.INK);
  rect(r, x, y, w, 7, a); rect(r, x, y, w, 1, C.TAN);
  rect(r, x + 4, y + 8, w - 8, h - 8, f);
  const n = Math.max(1, R0(w / 60)), pw = (w - 8) / n;
  for (let i = 0; i < n; i++) { rect(r, x + 8 + i * pw, y + 12, pw - 8, h - 17, C.INK); rect(r, x + 9 + i * pw, y + 13, pw - 10, h - 19, f); }
}
function sofa(r, x, y, s, tint) {
  x = R0(x) - 32 * s; y = R0(y) - 24 * s;
  const d = tint === undefined ? C.MAROON : tint, D = d === C.MAROON ? C.BROWN0 : C.NAVY;
  const P = (a, b, w, h, c) => rect(r, x + a * s, y + b * s, w * s, h * s, c);
  P(5, 0, 54, 20, C.INK); P(6, 1, 52, 14, d); P(6, 1, 52, 1, C.SALMON); P(31, 2, 2, 12, D);
  P(6, 14, 52, 7, C.INK); P(7, 15, 24, 4, d); P(33, 15, 24, 4, d); P(6, 19, 52, 3, D);
  P(0, 7, 8, 15, C.INK); P(1, 8, 6, 13, d); P(56, 7, 8, 15, C.INK); P(57, 8, 6, 13, d);
  P(3, 22, 3, 2, C.INK); P(58, 22, 3, 2, C.INK);
}
function tv(r, x, y, s, t, o) {
  o = o || NO; x = R0(x) - 20 * s; y = R0(y) - 30 * s;
  const P = (a, b, w, h, c) => rect(r, x + a * s, y + b * s, w * s, h * s, c);
  P(0, 0, 40, 26, C.INK); P(1, 1, 38, 24, C.SLATE); P(2, 2, 36, 21, C.INK); P(10, 26, 20, 4, C.INK); P(12, 27, 16, 2, C.SLATE);
  if (o.inside) { o.inside(r, x + 3 * s, y + 3 * s, 34 * s, 19 * s); return; }
  P(3, 3, 34, 19, C.G3); P(3, 3, 34, 4, C.NAVY); P(3, 7, 34, 1, C.CHALK); P(20, 7, 1, 15, C.CHALK);
  for (let i = 0; i < 6; i++) {
    const a = 6 + (i * 5 + frame(t + i, 2, 5)) % 28, b = 9 + (i * 3) % 10;
    P(a, b, 2, 3, i & 1 ? C.RED : C.SKY);
  }
  P(5 + frame(t, 6, 28), 14 + frame(t, 3, 4), 1, 1, C.WHITE);
}
function boots(r, x, y, s, tint) {
  x = R0(x) - 8 * s; y = R0(y) - 7 * s;
  const c = tint === undefined ? C.RED : tint;
  for (const [a, b] of [[5, -1], [0, 0]]) {
    const P = (gx, gy, w, h, q) => rect(r, x + (a + gx) * s, y + (b + gy) * s, w * s, h * s, q);
    P(0, 0, 5, 6, C.INK); P(3, 2, 8, 4, C.INK); P(1, 1, 3, 4, c); P(4, 3, 6, 2, c); P(4, 3, 3, 1, C.WHITE);
    P(1, 0, 3, 1, C.NAVY); P(0, 6, 11, 1, C.INK); P(2, 6, 1, 1, C.SILVER); P(5, 6, 1, 1, C.SILVER); P(8, 6, 1, 1, C.SILVER);
  }
}
function window_(r, x, y, w, h, t, o) {
  o = o || NO; x = R0(x); y = R0(y);
  rect(r, x - 3, y - 3, w + 6, h + 6, C.INK); rect(r, x - 2, y - 2, w + 4, h + 4, C.TAN);
  rect(r, x, y, w, h, C.INK); rect(r, x, y + h * 0.5, w, h * 0.5, C.NIGHT);
  for (let i = 0; i < w * h / 260; i++) rect(r, x + 1 + hash(i, 41) % (w - 2), y + 1 + hash(i, 42) % Math.max(1, R0(h * 0.5)), 1, 1, i & 1 ? C.PALE : C.STEEL);
  if (o.lights !== false) stadium(r, x + w / 2, y + h, Math.min(w / 190, h / 75), t);
  rect(r, x + (w >> 1) - 1, y, 2, h, C.TAN); rect(r, x - 4, y + h + 2, w + 8, 3, C.BROWN1);
}
function board(r, y0, y1, club) {
  rect(r, 0, y0, W, y1 - y0, C.NAVY);
  for (let j = 0, y = y0 + 6; y < y1; j++, y += 34) for (let i = -1; i < 9; i++) {
    const x = i * 52 + (j & 1) * 26;
    if ((i + j) & 1) badge(r, club, x + 8, y, 1);
    else { rect(r, x + 6, y + 5, 26, 15, club.kit.shirt); words(r, club.code, x + 10, y + 9, contrast(club.kit.shirt), 1); }
  }
  rect(r, 0, y1 - 2, W, 2, C.INK);
}
function paper(r, x, y, w, h, k) {
  rect(r, x - 1, y - 1, w + 2, h + 2, C.INK); rect(r, x, y, w, h, C.CHALK);
  for (let i = 0; i * 4 + 4 < h - 6; i++) rect(r, x + 4, y + 4 + i * 4, (w - 8) * (0.6 + 0.4 * rnd(i, 51)), 1, C.STEEL);
  const n = R0((w * 0.5) * clamp01(k));
  for (let i = 0; i < n; i += 2) rect(r, x + w * 0.4 + i, y + h - 5 + [0, -2, 1, -1, 2, 0][(i >> 1) % 6], 2, 1, C.BLUE);
}
function mic(r, x, y, s) {
  const P = (a, b, w, h, c) => rect(r, x + a * s, y + b * s, w * s, h * s, c);
  P(-3, -1, 7, 1, C.INK); P(-1, -10, 3, 10, C.INK); P(0, -10, 1, 9, C.STEEL); P(-1, -14, 3, 5, C.INK); P(0, -13, 1, 3, C.STEEL);
}
const PAPER = [C.RED, C.YELLOW, C.SKY, C.WHITE, C.G5, C.ORANGE];
function confetti(r, t, o) {
  o = o || NO;
  if (t < 0) return;
  const n = o.n || 90, T = o.tints || PAPER, y0 = o.y0 === undefined ? TOP : o.y0, y1 = o.y1 === undefined ? BOTTOM : o.y1, h = y1 - y0 + 8;
  for (let i = 0; i < n; i++) {
    const v = 28 + rnd(i, 61) * 34, d = t * v - rnd(i, 62) * h * 1.2;
    if (d < 0) continue;                                // not let go yet
    const y = y0 - 4 + d % h, x = (hash(i, 63) % W) + Math.sin(t * 2.2 + i) * 6, f = frame(t + i * 0.37, 6, 3);
    rect(r, x, y, f === 0 ? 3 : 2, f === 1 ? 3 : f === 0 ? 1 : 2, T[i % T.length]);
  }
}
function flashes(r, t, x, y, w, h, o) {
  o = o || NO;
  const n = o.n || 5, s = o.s || 1;
  for (let i = 0; i < n; i++) {
    const per = 0.8 + rnd(i, 71) * 0.9, q = t / per + rnd(i, 72), c = Math.floor(q), k = (q - c) * per;
    if (t < 0 || k > 0.16) continue;
    const fx = R0(x + rnd(i * 97 + c, 73) * w), fy = R0(y + rnd(i * 97 + c, 74) * h), R = (k < 0.09 ? 6 : 3) * s;
    if (k < 0.09) glow(r, fx, fy, R + 3 * s, C.CREAM);
    rect(r, fx - R, fy - (s >> 1), 2 * R + 1, s, C.WHITE); rect(r, fx - (s >> 1), fy - R, s, 2 * R + 1, C.WHITE);
    rect(r, fx - 2 * s, fy - 2 * s, 4 * s + 1, 4 * s + 1, C.WHITE);
  }
}

export const K = Object.freeze({
  W, H, TOP, BOTTOM, HEIGHT: 20,
  ramp, ease, lerp, frame, on, hash, rnd,
  player, suit: (look, o) => plain(look, SUIT, o), coat: (look, o) => plain(look, COAT, o),
  tracksuit: (look, o) => plain(look, TRACK, o), cardigan: (look, o) => plain(look, CARDI, o),
  actor, bust,
  sky, pitch, crowd, backs, tower, glow, beam, stadium, road, tunnel: tunnel_,
  ball, goal: goal_, goalSide, badge, bus: bus_, shirt, trophy: trophy_, desk, sofa, tv, boots, window: window_,
  board, paper, mic, confetti, flashes,
  rect, disc, dither, text: words, textC: wordsC, contrast, wipe, fade, cut, letterbox, caption,
});

// ---- what a scene may read ---------------------------------------------------------------------
const okClub = c => Number.isInteger(c) && c >= 0 && c < CLUBS.length;
function clubOf(c) {
  const k = CLUBS[c];
  let gk = GK_KITS[0];                                  // the first keeper kit of another colour family
  for (const g of GK_KITS) if (g.fam !== k.kit.fam) { gk = g; break; }
  return { id: k.id, name: k.name, code: k.code, stars: k.stars, kit: k.kit, alt: k.alt, chip: k.kit.chip, gkKit: gk };
}
const lookOf = p => LOOKS[p.look] || LOOKS[0];
function matesOf(state, c, skip) {
  const club = state.clubs[c], ids = [];
  for (const pid of club.lineup.concat(club.squad)) if (pid >= 0 && state.players[pid] && pid !== skip && ids.indexOf(pid) < 0) ids.push(pid);
  return ids.slice(0, 5).map(pid => {
    const p = state.players[pid];
    return { first: p.first, sur: p.name, name: `${p.first.charAt(0)}. ${p.name}`, look: lookOf(p), gk: p.pos === 0 };
  });
}
// The rival as the saved story knows him: a pro's by his player id, a manager's by his club's.
function rivalOf(state) {
  const id = state.story ? state.story.rival : -1;
  if (!Number.isInteger(id) || id < 0) return null;
  if (state.mode !== 'player') {
    // (the man is the one who began at club `id`; his club now is `rclub`: the two differ once the
    // user has taken his job and he the user's)
    const b = okClub(id) ? BOSS[id] : null, at = okClub(state.story.rclub) ? state.story.rclub : id;
    return b ? { name: `${b.first.charAt(0)}. ${b.sur}`, sur: b.sur, look: lookOf(b), club: clubOf(at), boss: true, goals: 0, cGoals: 0, apps: 0, age: 0 } : null;
  }
  const p = state.players[id];
  if (!p || id === state.proId) return null;
  const s = p.s || {}, c = p.c || {};
  return {
    name: `${p.first.charAt(0)}. ${p.name}`, sur: p.name, look: lookOf(p), club: okClub(p.club) ? clubOf(p.club) : null, boss: false,
    goals: s.goals || 0, cGoals: c.goals || 0, apps: s.apps || 0, age: p.age,
  };
}
export function sceneCtx(state, a) {
  const uc = okClub(state.userClub) ? state.userClub : 0, seed = (state.seed | 0) >>> 1;
  const args = [0, 1, 2, 3].map(i => (a && Number.isInteger(a[i]) ? a[i] : -1));
  const me = clubOf(uc), hist = state.history || [];
  const p = state.mode === 'player' && state.proId >= 0 ? state.players[state.proId] : null;
  const who = salt => ({ look: LOOKS[hash(seed, salt) % LOOKS.length] });
  const c = (p && p.c) || {};
  const ctx = Object.assign({}, me, {
    club: uc, mode: state.mode, season: state.season, seed, a: args,
    to: clubOf(okClub(args[0]) ? args[0] : uc),
    pro: p ? {
      first: p.first, sur: p.name, name: `${p.first.charAt(0)}. ${p.name}`, look: lookOf(p), fw: p.pos === 2,
      num: p.pos === 2 ? 9 : 5, age: p.age, goals: c.goals || 0, apps: c.apps || 0, assists: c.assists || 0,
      sGoals: (p.s && p.s.goals) || 0, sApps: (p.s && p.s.apps) || 0,
    } : null,
    mates: matesOf(state, uc, p ? state.proId : -1),
    boss: who(101), agent: who(102), chair: who(103), opp: null, rival: rivalOf(state),
    seasons: hist.length, titles: hist.filter(h => h.wonLeague).length, cups: hist.filter(h => h.wonCup).length,
  });
  ctx.lead = ctx.pro ? ctx.pro.look : ctx.boss.look;
  if (state.phase === 'season') {
    for (const f of roundFixtures(state, state.round) || []) {
      if (!f || (f[0] !== uc && f[1] !== uc)) continue;
      const o = f[0] === uc ? f[1] : f[0];
      if (okClub(o)) ctx.opp = Object.assign(clubOf(o), { mates: matesOf(state, o, -1) });
    }
  }
  return ctx;
}

// ---- the registry --------------------------------------------------------------------------------
const SCENES = [];
for (const s of [signing, office, bus, goal, hat, tunnel, trophy, farewell, rival]) SCENES[s.id] = s;

export function sceneLen(id) { return SCENES[id] ? SCENES[id].len : 6; }
export function sceneCast(id, ctx) { return SCENES[id] ? SCENES[id].cast(ctx, K).slice(0, 10) : []; }
export function drawScene(r, id, t, ctx) {
  t = t > 0 ? t : 0;
  const s = SCENES[id];
  if (!s) {
    rect(r, 0, 0, W, H, C.INK); letterbox(r);
    caption(r, (SCENE_NAME[id] || 'SCENE').toUpperCase(), t, 0);
    return;
  }
  if (ctx._castId !== id) { ctx._cast = sceneCast(id, ctx); ctx._castId = id; }   // built once, not every frame
  CAST = ctx._cast;
  s.draw(r, t, ctx, K);
}
