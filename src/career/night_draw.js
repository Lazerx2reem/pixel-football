// Career story: the picture of the awards night (docs/specs/career-rival-awards.md, "The awards
// night"). Draw-only, the whole 400x225 view from the arguments alone, palette-exact (alpha 1, whole
// pixels), built with the scene kit K. Look at it with  node tools/night_look.mjs
//
//   nightCast(view, cat, ctx) -> kit specs to paint before drawing (at most 10). cat: a category's
//       index (noms, roll, win), -1 for the opening and the speech
//   drawNight(r, view, at, t, ctx)   at { part, cat, t, pick }; t: seconds since the night opened;
//       ctx: sceneCtx(state). The screen draws over y >= 206 always, and over 150..204 in the parts
//       'speech' and 'said'
//
// THE CAST. A category: 0 the host, 1..3 the nominees, 4.. the guests at the tables.
//   -1: 0 the host, 1 the user, 2 Mum (a manager: the kit man), 3 the gaffer (a manager: the
//   chairman), 4.. the guests.
//
// Everybody is in evening dress in his club's colours, so people are drawn here (figure, back): K.actor
// and K.bust look clothes up in the cast of the last *scene* played, which this is not. Only the heads
// come from the painted sheets.
import { C } from '../palette.js';
import { KIT } from '../procgen.js';
import { K } from './scenes.js';
import { CLUBS, LOOKS } from './data.js';
import { AWARD } from './story_defs.js';
import { CAT_TITLE, HOST, REACT, REACT_NAME, hostLine } from './awards.js';

const GUEST = 4, GUESTS = 5;
const NO = Object.freeze({});
const lookAt = i => LOOKS[i] || LOOKS[0];
const clubAt = c => CLUBS[c] || CLUBS[0];
const faceOf = (n, ctx) => (n.me ? ctx.lead : lookAt(n.look));

const HOST_LOOK = { skin: C.SKIN, skinD: C.TAN, hair: C.STEEL, hairHi: C.SILVER };      // silver-haired, nobody's double

// ---- the cast -------------------------------------------------------------------------------------
// A dinner jacket in the club's shirt colour, with a bow tie that shows on a white shirt.
function black(look, kit, o) {
  const second = kit.trim === kit.shirt ? kit.shorts : kit.trim;
  return K.suit(look, Object.assign({ jacket: kit.shirt, jacketD: kit.shirtD, legs: C.NIGHT, tie: second === C.WHITE || second === C.CHALK ? C.INK : second, bow: true }, o));
}
export function nightCast(view, cat, ctx) {
  const c = view.cats[cat], out = [K.suit(HOST_LOOK, { jacket: C.NIGHT, jacketD: C.PURPLE, legs: C.NIGHT, tie: C.SKY, bow: true })];
  if (c) {
    for (let i = 0; i < 3; i++) {
      const n = c.noms[i];                              // (an empty place still holds its sheet)
      out.push(n ? black(faceOf(n, ctx), clubAt(n.club).kit) : black(LOOKS[i], ctx.kit));
    }
  } else {
    out.push(black(ctx.lead, ctx.kit));
    out.push(ctx.pro ? K.cardigan(ctx.lead, { glasses: true }) : K.tracksuit(ctx.agent.look, { hair: 'cap', cap: ctx.kit.shirt }));
    out.push(ctx.pro ? K.suit(ctx.boss.look, { tie: ctx.kit.shirtD }) : K.suit(ctx.chair.look, { jacket: C.BROWN1, jacketD: C.BROWN0, legs: C.BROWN1, tie: C.YELLOW, hair: 'bald' }));
  }
  for (let i = 0; i < GUESTS; i++) {                    // his own table first, then the others'
    const m = ctx.mates[i], kit = i < 3 ? ctx.kit : clubAt(ctx.club + i).kit;
    out.push(black(i < 3 && m ? m.look : LOOKS[(ctx.club + i * 3) % LOOKS.length], kit, i === 3 ? { hair: 'long' } : NO));
  }
  return out.slice(0, 10);
}
const memo = { view: null, cat: 0, ctx: null, cast: [] };   // the same specs again, not new ones every frame
function castOf(view, cat, ctx) {
  if (memo.view !== view || memo.cat !== cat || memo.ctx !== ctx) { memo.cast = nightCast(view, cat, ctx); memo.view = view; memo.cat = cat; memo.ctx = ctx; }
  return memo.cast;
}

// ---- people -----------------------------------------------------------------------------------------
// The head in a sheet's cell for down, up, side (as in scenes.js): [column, row, x, y, w, h].
const HEAD24 = [[2, 0, 7, 5, 10, 8], [0, 1, 7, 4, 9, 9], [0, 2, 7, 4, 10, 8]];
const HEAD16 = [[0, 0, 4, 0, 8, 7], [0, 1, 4, 0, 8, 7], [0, 2, 5, 0, 7, 7]];

// (x, y): the middle of the head's bottom edge. dir: down | up | right | left.
function head(r, i, spec, dir, x, y, s) {
  const d = dir === 'up' ? 1 : dir === 'down' ? 0 : 2, c = KIT.cell[i], h = (c >= 24 ? HEAD24 : HEAD16)[d], w = spec.wear;
  const sx = KIT.x[i] + h[0] * c + h[2], sy = KIT.y[i] + h[1] * c + h[3], dw = h[4] * s, dh = h[5] * s, dx = Math.round(x - dw / 2), dy = y - dh;
  if (w.hair === 'long') {                                // down the back, or a lock on each side of the face
    for (const a of d === 1 ? [[dx, dw]] : d === 0 ? [[dx - s, 3 * s], [dx + dw - 2 * s, 3 * s]] : [[dir === 'left' ? dx + dw - 4 * s : dx, 4 * s]]) {
      K.rect(r, a[0] - s, dy + 2 * s, a[1] + 2 * s, dh + s, C.INK); K.rect(r, a[0], dy + 2 * s, a[1], dh, spec.hair);
    }
  }
  if (dir === 'left') r.add(sx + h[4], sy, -h[4], h[5], dx, dy, dw, dh, -1, 1);
  else r.add(sx, sy, h[4], h[5], dx, dy, dw, dh, -1, 1);
  if (w.hair === 'long') {
    K.rect(r, dx, dy + 3 * s, s, dh - 2 * s, spec.hair);
    if (d < 2) K.rect(r, dx + dw - s, dy + 3 * s, s, dh - 2 * s, spec.hair);
  } else if (w.hair === 'bald' && d !== 1) K.rect(r, dx + 2 * s, dy + s, dw - 4 * s, 2 * s, spec.skin);
  else if (w.hair === 'cap') { K.rect(r, dx, dy - s, dw, 4 * s, C.INK); K.rect(r, dx + s, dy, dw - 2 * s, 2 * s, w.cap); }
  if (w.glasses && d === 0) {
    K.rect(r, dx + 2 * s, dy + 5 * s, 6 * s, s, C.INK);
    K.rect(r, dx + 2 * s, dy + 6 * s, 2 * s, s, C.CYAN); K.rect(r, dx + 6 * s, dy + 6 * s, 2 * s, s, C.CYAN);
  }
}

// Somebody seen from the front, on scenes.js's grid of 24. pose: stand | clap | aloft (both arms up) |
// wave | mic (a hand on the stand) | heart (a hand on the chest). o: { dir: where he looks (down), half:
// cut off at the waist, which is then at y }.
function figure(r, i, cast, pose, x, y, s, t, o) {
  o = o || NO;
  const spec = cast[i], w = spec.wear, x0 = Math.round(x) - 12 * s, y0 = Math.round(y) - (o.half ? 19 : 24) * s;
  const P = (gx, gy, gw, gh, tint) => K.rect(r, x0 + gx * s, y0 + gy * s, gw * s, gh * s, tint);
  if (!o.half) {
    P(6, 23, 12, 2, C.INK);
    for (const a of [8, 13]) { P(a - 1, 18, 5, 6, C.INK); P(a, 18, 3, 5, w.legs === C.NIGHT ? C.NAVY : w.legs); P(a, 22, 3, 1, w.shoes); }
  }
  P(6, 11, 12, 8, C.INK); P(7, 12, 10, 7, w.jacket);
  P(9, 12, 1, 4, w.jacketD); P(14, 12, 1, 4, w.jacketD); P(10, 16, 1, 3, w.jacketD);     // the lapels
  P(10, 12, 4, 3, w.shirt); P(11, 15, 2, 2, w.shirt);
  if (w.bow) { P(10, 12, 1, 2, w.tie); P(13, 12, 1, 2, w.tie); P(11, 13, 2, 1, w.tie); P(11, 15, 1, 1, C.STEEL); }
  else if (w.tie >= 0) P(11, 12, 2, 5, w.tie);
  const arm = (gx, up) => {                              // hanging, or up beside the head
    if (up) { P(gx - 1, 2, 4, 12, C.INK); P(gx, 5, 2, 8, w.jacket); P(gx, 4, 2, 1, w.shirt); P(gx, 3, 2, 1, spec.skin); return; }
    P(gx - 1, 12, 4, 7, C.INK); P(gx, 12, 2, 5, w.jacket); P(gx + (gx < 12 ? 1 : 0), 13, 1, 4, w.jacketD); P(gx, 17, 2, 1, spec.skin);
  };
  const beat = K.frame(t + i * 0.13, 7, 2);
  if (pose === 'aloft') { arm(5, true); arm(17, true); }
  else if (pose === 'wave') { arm(5, false); arm(17 + beat, true); }
  else if (pose === 'clap') {
    const g = beat;
    P(4, 12, 4, 6, C.INK); P(16, 12, 4, 6, C.INK); P(5, 12, 2, 5, w.jacket); P(17, 12, 2, 5, w.jacket);
    P(6, 14, 5 - g, 4, C.INK); P(13 + g, 14, 5 - g, 4, C.INK); P(6, 15, 4 - g, 2, w.jacketD); P(14 + g, 15, 4 - g, 2, w.jacketD);
    P(10 - g, 13, 2, 4, C.INK); P(12 + g, 13, 2, 4, C.INK); P(10 - g, 14, 2, 2, spec.skin); P(12 + g, 14, 2, 2, spec.skin);
  } else if (pose === 'mic') {
    arm(5, false); P(16, 12, 4, 5, C.INK); P(17, 12, 2, 4, w.jacket); P(17, 14, 6, 4, C.INK); P(17, 15, 4, 2, w.jacketD); P(21, 15, 2, 2, spec.skin);
  } else if (pose === 'heart') {
    arm(5, false); P(16, 12, 4, 6, C.INK); P(17, 12, 2, 5, w.jacket); P(12, 14, 6, 4, C.INK); P(14, 15, 4, 2, w.jacketD); P(12, 15, 2, 2, spec.skin);
  } else { arm(5, false); arm(17, false); }
  const nod = o.still ? 0 : K.frame(t + i * 0.7, 1.1, 2) * (s > 3 ? 2 : 1);
  head(r, i, spec, o.dir || 'down', x0 + 12 * s, y0 + 12 * s - 1 + nod, s);
}

// Somebody at the tables, from behind, head and shoulders over y. mood: sit | clap | up (on his feet, arms high).
function back(r, i, cast, x, y, s, t, mood) {
  const spec = cast[i], w = spec.wear, up = mood === 'up', f = K.frame(t + x * 0.013, up ? 5 : 6, 2);
  y -= up ? 10 * s + f * 2 : 0;
  const P = (gx, gy, gw, gh, tint) => K.rect(r, x + gx * s, y + gy * s, gw * s, gh * s, tint);
  P(-7, -9, 14, 20, C.INK); P(-6, -8, 12, 19, w.jacket); P(0, -6, 1, 17, w.jacketD); P(-6, -4, 1, 15, w.jacketD); P(5, -4, 1, 15, w.jacketD);
  if (up) for (const a of [-8, 6]) { P(a - 1, -19 + f, 4, 14, C.INK); P(a, -16 + f, 2, 11, w.jacket); P(a, -18 + f, 2, 2, spec.skin); }
  else if (mood === 'clap') for (const a of [-9, 7]) { P(a - 1 + (a < 0 ? f : -f), -8, 4, 5, C.INK); P(a + (a < 0 ? f : -f), -7, 2, 3, spec.skin); }
  head(r, i, spec, 'up', x, y - 8 * s, s);
}

// ---- the awards ---------------------------------------------------------------------------------------
// Each on the same plinth, 18 x 22 * s, its foot at (x, y).
const INKS = { k: C.INK, y: C.YELLOW, o: C.ORANGE, c: C.CREAM, w: C.WHITE, s: C.SILVER, h: C.CHALK, t: C.STEEL, b: C.BROWN1, n: C.NAVY, r: C.RED, g: C.G4, p: C.PALE };
const PLINTH = ['.......kook.......', '....kkkkkkkkkk....', '....knnnnnnnnk....', '....knccccccnk....', '....knnnnnnnnk....', '....kkkkkkkkkk....'];
const ART = {
  [AWARD.BOOT]: ['..kkkkkk..........', '..kccyok..........', '..kcyyok..........', '..kcyyokk.........', '..kcyywyokk.......', '..kcyyywyyokkk....', '..kcyyyywyyyyokk..', '..kcyyyyyyyyyyyok.', '..koyyyyyyyyyyyok.', '..kooooooooooooook', '..kkkkkkkkkkkkkkkk', '...kk..kk...kk.kk.'],
  [AWARD.YOUNG]: ['........kk........', '.......kwwk.......', '.......kwpk.......', '......kwwppk......', '..kkkkkwhhpkkkkk..', '..kwwwwwhhhpppsk..', '...kwwhhhhhhpsk...', '....kwhhhhhpsk....', '....kwhhhhhpsk....', '...kwwhhppppssk...', '...kwhpkkkkpssk...', '..kwpkk....kksk...', '..kkk........kk...'],
  [AWARD.MOTS]: ['..kkkkkkkkkkkkkk..', '..kccccccccccook..', '..kcggggwggggrok..', '..kcgrggwgggrgok..', '..kcggrgwggggrok..', '..kcggggwggwggok..', '..kcgyggwgwgwgok..', '..kcggggwggwggok..', '..kcgyggwgggggok..', '..kcggygwggyggok..', '..kcggggwgggggok..', '..koooooooooooook.', '..kkkkkkkkkkkkkk..'],
  [AWARD.BEST]: ['......kkkkkk......', '....kkcccyyykk....', '...kccckkkkyyyk...', '..kccyykkkkyyyok..', '..kcyyyykkyyyyok..', '.kckkyyyyyyyykkok.', '.kckkkyyyyyykkkok.', '.kcykkyyyyyykkyok.', '.kcyyyyykkyyyyyok.', '..kcyyykkkkyyyok..', '..kcyyykkkkyyook..', '...kyyyyyyyyook...', '....kkooooookk....', '......kkkkkk......'],
};
const runs = {};                                          // art as [x, y, length, colour], made when first drawn
function runsOf(k) {
  if (runs[k]) return runs[k];
  const top = ART[k] || ART[AWARD.BEST], rows = top.concat(PLINTH), out = [], y0 = 22 - rows.length;
  rows.forEach((row, y) => {
    for (let x = 0; x < row.length;) {
      const ch = row[x]; let n = 1;
      while (row[x + n] === ch) n++;
      if (ch !== '.') out.push([x, y0 + y, n, INKS[ch]]);
      x += n;
    }
  });
  return (runs[k] = out);
}
function award(r, k, x, y, s, t) {
  x = Math.round(x) - 9 * s; y = Math.round(y) - 22 * s;
  for (const a of runsOf(k)) K.rect(r, x + a[0] * s, y + a[1] * s, a[2] * s, s, a[3]);
  const f = K.frame(t, 5, 11);                            // a glint
  if (f < 3) { const gx = 5 + f * 3, gy = 6 - f; K.rect(r, x + (gx - 1) * s, y + gy * s, 3 * s, s, C.WHITE); K.rect(r, x + gx * s, y + (gy - 1) * s, s, 3 * s, C.WHITE); }
}

// ---- lettering -----------------------------------------------------------------------------------------
function word(r, s, x, y, tint, k) { K.text(r, s, x + (k || 1), y + (k || 1), C.INK, k); K.text(r, s, x, y, tint, k); }
function wordC(r, s, x, y, tint, k) { word(r, s, x - s.length * 3 * (k || 1), y, tint, k); }
function wrap(s, n) {
  const out = [];
  let line = '';
  for (const w of String(s).split(' ')) {
    if (line && line.length + 1 + w.length > n) { out.push(line); line = w; } else line = line ? line + ' ' + w : w;
  }
  if (line) out.push(line);
  return out;
}
// What somebody says, typed on. (x, y): the box's top left; tail: [x, y], where it comes from.
function bubble(r, s, x, y, n, t, tail) {
  const L = wrap(s, n), w = Math.max(...L.map(q => q.length)) * 6 + 13, h = L.length * 10 + 9;
  if (t < 0) return;
  // It points down when the speaker is under the box, else out of a side. The tail keeps to the
  // box's own edge (a short line makes a small box: the speaker may be past its corner).
  const under = tail && tail[1] > y + h && tail[0] >= x && tail[0] <= x + w, right = tail && tail[0] > x + w;
  const tx = tail ? Math.max(x + 8, Math.min(x + w - 9, tail[0])) : 0, ty = tail ? Math.max(y + 6, Math.min(y + h - 7, tail[1])) : 0;
  const step = (i, q, tint) => {
    if (under) K.rect(r, tx - q + (i >> 1), y + h - 1 + i, q * 2 + 1, 1, tint);
    else K.rect(r, right ? x + w - 1 + i : x - i, ty - q, 1, q * 2 + 1, tint);
  };
  if (tail) for (let i = 0; i < 9; i++) step(i, 5 - (i >> 1), C.INK);
  K.rect(r, x + 1, y, w - 2, h, C.INK); K.rect(r, x, y + 1, w, h - 2, C.INK);
  K.rect(r, x + 2, y + 1, w - 4, h - 2, C.CHALK); K.rect(r, x + 1, y + 2, w - 2, h - 4, C.CHALK);
  if (tail) for (let i = 0; i < 7; i++) step(i, 4 - (i >> 1), C.CHALK);
  let left = Math.floor(t * 45) + 1;
  L.forEach((q, i) => { if (left > 0) K.text(r, q.slice(0, left), x + 7, y + 5 + i * 10, C.NIGHT); left -= q.length; });
}

// ---- the hall --------------------------------------------------------------------------------------------
// The stage's back wall down to `floor`, the boards below it, the curtains (open: 0 shut .. 1 drawn back).
function stage(r, t, floor, open) {
  K.rect(r, 0, 0, 400, floor, C.NIGHT);
  K.rect(r, 40, 0, 320, floor, C.NAVY);
  for (let i = 0; i < 9; i++) {                           // a fan of rays on the backdrop
    const a = 0.2 + i * 0.34, p = 1 / Math.tan(a), q = 1 / Math.tan(a + 0.17);
    for (let j = 0; j < floor; j += 4) {
      const x0 = Math.max(40, 200 + j * q), x1 = Math.min(360, 200 + j * p);
      if (x1 > x0) K.dither(r, x0, floor - j - 4, x1 - x0, 4, C.BLUE);
    }
  }
  K.rect(r, 0, floor, 400, 225 - floor, C.BROWN0);
  for (let i = 0, y = floor; y < 225; i++, y += 7 + i * 2) K.rect(r, 0, y, 400, 1, i ? C.INK : C.TAN);
  for (let i = 0; i < 12; i++) K.rect(r, K.hash(i, 5) % 390, floor + 2 + K.hash(i, 6) % (222 - floor), 12, 1, C.BROWN1);
  curtains(r, floor, open);
}
function curtains(r, floor, open) {
  const w = K.lerp(204, 34, open);
  for (const side of [0, 1]) for (let x = 0; x < w; x += 11) {
    const q = Math.min(11, w - x), a = side ? 400 - x - q : x;
    K.rect(r, a, 0, q, floor + 3, C.MAROON); K.rect(r, a + 1, 0, Math.min(2, q), floor + 2, C.RED); K.rect(r, a + q - 3, 0, 3, floor + 3, C.BROWN0);
  }
  for (const x of [w - 2, 400 - w]) K.rect(r, x, 0, 2, floor + 3, C.YELLOW);
}
function bulbs(r, x0, x1, y, t) {
  for (let i = 0, x = x0; x <= x1; i++, x += 10) { const a = (i + K.frame(t, 3, 3)) % 3 === 0; K.rect(r, x, y, 3, 3, a ? C.WHITE : C.ORANGE); K.rect(r, x + 1, y + 1, 1, 1, a ? C.CREAM : C.YELLOW); }
}
// A pool of light on the boards at (x, y) and its cone from above.
function spot(r, x, y, w, tint, fromX) {
  K.beam(r, fromX === undefined ? x : fromX, 0, 12, x, y, w, tint);
  for (let j = -5; j <= 5; j++) { const q = Math.round(w / 2 * Math.sqrt(1 - j * j / 36)); K.rect(r, x - q, y + j, q * 2, 1, C.BROWN1); }
}
// A round table with its cloth, a candle and glasses; its middle at (x, y).
function table(r, x, y, w, t) {
  const h = Math.round(w / 7);
  for (let j = -h; j <= h; j++) { const q = Math.round(w / 2 * Math.sqrt(1 - j * j / (h * h + 1))); K.rect(r, x - q - 1, y + j, q * 2 + 2, 1, C.INK); K.rect(r, x - q, y + j, q * 2, 1, j > h - 3 ? C.PALE : C.CHALK); }
  K.rect(r, x - w / 2 + 2, y + h, w - 4, 225 - y - h, C.STEEL);
  for (let i = 0; i < 7; i++) K.rect(r, x - w / 2 + 4 + i * (w - 6) / 7, y + h, 2, 225 - y - h, C.PALE);
  K.rect(r, x - 1, y - 9, 3, 9, C.INK); K.rect(r, x, y - 8, 1, 8, C.WHITE); K.rect(r, x - (K.frame(t + x, 6, 2)), y - 11, 2, 3, C.YELLOW);
  for (const a of [-0.3, 0.28]) { const gx = x + w * a; K.rect(r, gx, y - 5, 4, 4, C.CYAN); K.rect(r, gx, y - 3, 4, 2, C.MAROON); K.rect(r, gx + 1, y - 1, 1, 3, C.STEEL); }
}
// The front of the room: tables, and the guests' backs along the bottom of the picture.
const SEATS = [24, 72, 118, 164, 212, 258, 306, 352, 392];
function room(r, cast, t, mood) {
  for (const x of [48, 188, 330]) table(r, x, 184, 92, t);
  SEATS.forEach((x, i) => {
    const g = GUEST + i % GUESTS;
    back(r, g, cast, x, 206 + (i % 3) * 3, 2, t, mood === 'other' ? (i % 4 === 1 ? 'sit' : 'clap') : mood);
  });
}

// ---- the parts ---------------------------------------------------------------------------------------------
function opening(r, view, at, t, ctx, cast) {
  const q = at.t, floor = 134;
  stage(r, t, floor, K.ease(q, 0.15, 1));
  if (q > 0.6) {
    spot(r, 118, floor + 8, 56, C.STEEL, 60);
    K.rect(r, 77, 17, 246, 48, C.INK); K.rect(r, 78, 18, 244, 46, C.MAROON); K.rect(r, 84, 24, 232, 34, C.NIGHT);
    bulbs(r, 80, 318, 20, t); bulbs(r, 80, 318, 59, t + 0.3);
    wordC(r, 'AWARDS NIGHT', 200, 30, C.YELLOW, 3);
    wordC(r, 'SEASON ' + view.season, 200, 71, C.PALE);
    const cats = view.cats;
    cats.forEach((c, i) => {                              // tonight's prizes
      const x = 288 - (cats.length - 1) * 15 + i * 30;
      K.rect(r, x - 12, 126, 24, 14, C.INK); K.rect(r, x - 11, 127, 22, 12, C.PURPLE); K.rect(r, x - 11, 127, 22, 2, C.PALE);
      award(r, c.k, x, 127, 1, t + i * 0.5);
    });
    figure(r, 0, cast, 'mic', 112, 146, 2, t); K.mic(r, 134, 146, 2);
    bubble(r, hostLine(HOST.open, view.season), 146, 82, 30, q - 0.9, [140, 91]);
  }
  chandelier(r, 60, t); chandelier(r, 340, t);
  K.rect(r, 0, 150, 400, 75, C.NIGHT); K.rect(r, 0, 150, 400, 2, C.ORANGE); bulbs(r, 4, 396, 153, t);
  for (const x of [40, 120, 200, 280, 360]) table(r, x, 166, 52, t);
  room(r, cast, t, q > 0.8 && q < 2.1 ? 'clap' : 'sit');
  K.fade(r, 1 - K.ramp(q, 0, 0.3));
}
function chandelier(r, x, t) {
  K.rect(r, x, 0, 1, 14, C.YELLOW); K.rect(r, x - 14, 14, 29, 2, C.ORANGE); K.rect(r, x - 8, 19, 17, 2, C.ORANGE);
  for (let i = -2; i <= 2; i++) { K.rect(r, x + i * 7 - 1, 10, 3, 4, C.CREAM); K.rect(r, x + i * 7, 16, 1, 2 + (i + K.frame(t, 2, 2) & 1), C.CYAN); }
}

// A nominee's card, 120 wide, from (x, y): the face before the club's colours, the badge, the name, the line.
const CARD = 120;
function card(r, i, n, cast, x, y, t, o) {
  const club = clubAt(n.club), k = club.kit, own = n.me || n.ours, edge = o.lit ? C.WHITE : own ? C.YELLOW : C.STEEL;
  K.rect(r, x - 1, y - 1, CARD + 2, 118, C.INK); K.rect(r, x, y, CARD, 116, edge); K.rect(r, x + 2, y + 2, CARD - 4, 112, C.INK);
  K.rect(r, x + 3, y + 3, CARD - 6, 72, C.SLATE);
  K.dither(r, x + 3, y + 3, CARD - 6, 72, k.shirtD === C.PALE ? C.STEEL : k.shirtD);
  K.badge(r, club, x + 6, y + 6, 1);
  figure(r, i + 1, cast, 'stand', x + 66, y + 80, 4, t, { half: true, dir: o.dir, still: o.still });
  K.rect(r, x + 2, y + 75, CARD - 4, 39, own ? C.BLUE : C.NIGHT); K.rect(r, x + 2, y + 75, CARD - 4, 1, edge);
  wordC(r, n.name, x + CARD / 2, y + 80, own ? C.YELLOW : C.WHITE);
  const L = wrap(n.line, 18).slice(0, 2);
  L.forEach((s, j) => wordC(r, s, x + CARD / 2, y + (L.length > 1 ? 92 : 97) + j * 10, own ? C.CREAM : C.PALE));
  if (own) {                                              // the flag that says why it is yellow
    const s = n.me ? 'YOU' : 'OURS', w = s.length * 6 + 7;
    if (n.name !== 'YOU') { K.rect(r, x + CARD - w - 3, y + 3, w, 13, C.INK); K.rect(r, x + CARD - w - 2, y + 3, w - 1, 12, C.YELLOW); K.text(r, s, x + CARD - w + 1, y + 5, C.NIGHT); }
  }
}
const cardX = (i, n) => 200 - (n * CARD + (n - 1) * 10) / 2 + i * (CARD + 10);

function nominees(r, view, c, at, t, ctx, cast) {
  const q = at.t, n = c.noms.length;
  stage(r, t, 158, 1);
  bulbs(r, 38, 358, 2, t);
  wordC(r, c.title || CAT_TITLE[c.k], 200, 9, C.YELLOW, 2);
  spot(r, 46, 200, 70, C.SLATE, 10); spot(r, 350, 200, 70, C.SLATE, 390);
  c.noms.forEach((m, i) => {
    const k = K.ease(q, 0.15 + i * 0.35, 0.5 + i * 0.35);
    if (k > 0) card(r, i, m, cast, cardX(i, n), K.lerp(-120, 30, k), t, NO);
  });
  K.rect(r, 327, 188, 46, 18, C.INK); K.rect(r, 328, 189, 44, 17, C.PURPLE); K.rect(r, 328, 189, 44, 2, C.PALE);
  award(r, c.k, 350, 190, 2, t);
  figure(r, 0, cast, 'mic', 40, 208, 3, t); K.mic(r, 73, 208, 3);
  bubble(r, hostLine(HOST.noms[c.k] || HOST.noms[AWARD.BEST], view.season), 92, 164, 32, q - 0.5, [70, 172]);
}

function envelope(r, view, c, at, t, ctx, cast) {
  const q = at.t, n = c.noms.length, lit = n > 1 ? K.frame(q, q < 1.1 ? 9 : 5, n) : 0;
  stage(r, t, 158, 1);
  K.dither(r, 0, 0, 400, 225, C.INK);
  wordC(r, c.title || CAT_TITLE[c.k], 200, 9, C.YELLOW, 2);
  c.noms.forEach((m, i) => {                              // a light runs over the faces; they try not to look
    const x = cardX(i, n), dir = K.hash(i + Math.floor(q * 2.2), 9) % 3;
    card(r, i, m, cast, x, 30, t, { lit: i === lit, still: true, dir: dir === 0 ? 'left' : dir === 1 ? 'right' : 'down' });
    if (i !== lit) K.dither(r, x, 30, CARD, 74, C.INK);
  });
  // the envelope in the host's hands: the flap goes up, the card comes out
  const flap = K.ease(q, 0.25, 0.7), out = K.ease(q, 0.8, 1.6), x = 200, y = 158 + (q < 0.8 ? K.frame(q, 14, 2) : 0), W = 140, H = 46, host = cast[0];
  const x0 = x - W / 2, up = Math.round(20 * flap);
  if (flap > 0.3) for (let j = 0; j < up; j++) { const w = W * (1 - j / 24); K.rect(r, x - w / 2 - 1, y - j - 1, w + 2, 2, C.INK); K.rect(r, x - w / 2, y - j, w, 1, C.TAN); }
  if (out > 0) {
    const cy = y + 4 - Math.round(24 * out);
    K.rect(r, x0 + 7, cy - 1, W - 14, 40, C.INK); K.rect(r, x0 + 8, cy, W - 16, 38, C.WHITE); K.rect(r, x0 + 10, cy + 2, W - 20, 1, C.YELLOW);
    K.textC(r, HOST.roll, x, cy + 7, C.NIGHT);
  }
  K.rect(r, x0 - 1, y, W + 2, H + 1, C.INK); K.rect(r, x0, y + 1, W, H - 1, C.CREAM);
  for (let j = 0; j < 22; j++) { K.rect(r, x0 + j * 3.1, y + H - 1 - j, 3, 1, C.TAN); K.rect(r, x0 + W - 3 - j * 3.1, y + H - 1 - j, 3, 1, C.TAN); }
  if (flap <= 0.3) for (let j = 0; j < 22; j++) { const w = W * (1 - j / 23); K.rect(r, x - w / 2, y + 1 + j, w, 1, C.CREAM); K.rect(r, x - w / 2, y + 1 + j, 3, 1, C.TAN); K.rect(r, x + w / 2 - 3, y + 1 + j, 3, 1, C.TAN); }
  if (q < 0.5) { K.disc(r, x, y + 23, 6, C.INK); K.disc(r, x, y + 23, 5, C.RED); K.rect(r, x - 2, y + 20, 3, 2, C.SALMON); }
  for (const side of [-1, 1]) {                           // his hands and his cuffs
    const hx = x + side * (W / 2 + 1), a = side < 0 ? -1 : 0;
    K.rect(r, hx - 9, y + 20, 18, 17, C.INK); K.rect(r, hx - 8, y + 21, 16, 15, host.skin);
    for (let j = 0; j < 3; j++) K.rect(r, hx + (side < 0 ? 1 : -8), y + 24 + j * 4, 7, 1, host.skinD);
    K.rect(r, a ? hx - 17 : hx + 8, y + 19, 9, 20, C.INK); K.rect(r, a ? hx - 16 : hx + 9, y + 20, 7, 18, C.WHITE);
    K.rect(r, a ? 0 : hx + 16, y + 17, a ? hx - 16 : 400 - hx - 16, 24, C.INK); K.rect(r, a ? 0 : hx + 17, y + 18, a ? hx - 17 : 400 - hx - 17, 22, C.NAVY);
  }
}

function winner(r, view, c, at, t, ctx, cast) {
  const q = at.t, w = Math.min(Math.max(0, c.win), c.noms.length - 1), n = c.noms[w], own = c.me || c.ours, club = clubAt(n.club);
  stage(r, t, 146, 1);
  if (own) for (const [i, x] of [[0, 30], [1, 210]]) K.beam(r, x + 100 * i, 0, 8, x + 60 + Math.round(Math.sin(t * 1.6 + i * 2) * 50), 146, 50, i ? C.SKY : C.PURPLE);
  spot(r, 112, 186, 104, C.STEEL); K.beam(r, 112, 0, 6, 112, 150, 60, C.PALE);
  const hop = own ? [0, 2, 4, 2][K.frame(t, 8, 4)] : 0, lift = K.ease(q, 0.35, 0.7), foot = 190 - hop;
  if (lift >= 1) { figure(r, w + 1, cast, 'aloft', 112, foot, 5, t, { still: true }); award(r, c.k, 112, foot - 107, 3, t); hands(r, cast[w + 1], 112, foot, 5); }
  else { figure(r, w + 1, cast, 'stand', 112, foot, 5, t, { still: true }); award(r, c.k, 112, K.lerp(foot - 6, foot - 107, lift), 3, t); }
  figure(r, 0, cast, 'clap', 372, 172, 3, t, { dir: 'left' });
  room(r, cast, t, own ? 'up' : 'other');
  if (own) { K.confetti(r, q, { n: c.me ? 130 : 80, y0: 0, y1: 206, tints: [C.YELLOW, C.WHITE, ctx.kit.shirt, ctx.kit.shirtD] }); K.flashes(r, q, 200, 90, 190, 70, { n: 10 }); }
  else K.flashes(r, q, 20, 150, 360, 30, { n: 4 });
  const X = 206, tone = own ? C.YELLOW : C.WHITE;         // who it is
  word(r, c.title || CAT_TITLE[c.k], X, 14, C.PALE);
  word(r, c.me ? 'IT IS YOU!' : c.ours ? 'ONE OF OURS!' : 'THE WINNER', X, 28, own ? C.LIME : C.STEEL);
  word(r, n.name, X, 40, tone, 2);
  K.badge(r, club, X, 60, 1); word(r, club.name, X + 31, 63, C.WHITE); word(r, n.line, X + 31, 75, C.PALE);
  if (own) { K.rect(r, X, 57, n.name.length * 12, 1, C.YELLOW); }
  const L = c.me ? HOST.me : c.ours ? HOST.ours : HOST.other;
  bubble(r, hostLine(L, view.season + at.cat), 226, 98, 18, q - 0.7, [354, 122]);
  if (q < 0.12) K.dither(r, 0, 0, 400, 225, C.WHITE);
}
// The hands again, over the foot of the award.
function hands(r, spec, x, y, s) {
  for (const a of [-7, 5]) { K.rect(r, x + (a - 1) * s, y - 22 * s, 4 * s, 3 * s, C.INK); K.rect(r, x + a * s, y - 21 * s, 2 * s, 2 * s, spec.skin); }
}

// He is behind the lectern, the award beside the microphone. Everything that matters is above y 150.
const HOLD = { 0: 'heart', 1: 'wave', 2: 'aloft' };
function atMic(r, view, at, t, ctx, cast, x, said) {
  const k = view.speech ? view.speech.k : AWARD.BEST;
  spot(r, x, 150, 150, C.STEEL); K.beam(r, x, 0, 10, x, 146, 84, C.PALE);
  figure(r, 1, cast, said ? HOLD[at.pick] || 'stand' : 'stand', x, 133, 5, t, { half: true });
  K.rect(r, x - 61, 123, 122, 102, C.INK); K.rect(r, x - 60, 124, 120, 5, C.TAN); K.rect(r, x - 56, 129, 112, 96, C.BROWN1); K.rect(r, x - 52, 133, 104, 92, C.BROWN0);
  K.badge(r, ctx, x - 12, 124, 1);
  award(r, k, x + 42, 125, 2, t);
  K.mic(r, x - 34, 125, 2); K.rect(r, x - 36, 94, 6, 7, C.INK); K.rect(r, x - 35, 95, 4, 5, C.SILVER);
  return k;
}
function heads(r, cast, t, mood) {                        // the room, over the edge of the stage
  K.rect(r, 0, 170, 400, 55, C.NIGHT);
  [18, 66, 334, 382].forEach((x, i) => back(r, GUEST + i % GUESTS, cast, x, 162 + (i % 2) * 4, 2, t, mood));
  [110, 158, 206, 254, 300].forEach((x, i) => back(r, GUEST + (i + 2) % GUESTS, cast, x, 186 + (i % 2) * 4, 2, t, mood));
}
function speech(r, view, at, t, ctx, cast) {
  stage(r, t, 140, 1);
  const k = atMic(r, view, at, t, ctx, cast, 200, false);
  wordC(r, 'YOUR SPEECH', 200, 6, C.YELLOW, 2);
  wordC(r, CAT_TITLE[k] || '', 200, 25, C.PALE);
  heads(r, cast, t, 'sit');
  K.flashes(r, at.t, 40, 60, 320, 70, { n: 4 });
}
function said(r, view, at, t, ctx, cast) {
  const q = at.t, sp = view.speech, pick = at.pick >= 0 ? at.pick : sp && sp.pick >= 0 ? sp.pick : 0;
  const k0 = sp ? sp.k : AWARD.BEST, who = (REACT[k0] || REACT[AWARD.BEST])[pick] || 'MATES';
  stage(r, t, 140, 1);
  atMic(r, view, { pick }, t, ctx, cast, 112, true);
  heads(r, cast, t, pick === 1 && q > 1 ? 'up' : 'clap');
  if (pick === 1) K.confetti(r, q - 1.2, { n: 60, y0: 0, y1: 150, tints: [C.YELLOW, C.WHITE, ctx.kit.shirt] });
  const words = sp && sp.options && sp.options[pick] ? sp.options[pick].t : '';
  if (words) bubble(r, words, 12, 6, 28, q, [112, 40]);
  if (q > 0.8) reaction(r, who, cast, t, q - 0.8, ctx, pick);
}
// The camera finds the one it was about: a framed close-up on the right, 144 x 112.
function reaction(r, who, cast, t, q, ctx, pick) {
  const x = 238, y = 24, w = 144, h = 112, k = K.ease(q, 0, 0.2);
  if (k < 1) { K.rect(r, x + (w - w * k) / 2, y, w * k, h, C.CHALK); return; }
  K.rect(r, x - 3, y - 3, w + 6, h + 6, C.INK); K.rect(r, x - 2, y - 2, w + 4, h + 4, C.YELLOW); K.rect(r, x, y, w, h, C.NIGHT);
  for (let i = 0; i < 16; i++) K.disc(r, x + 6 + K.hash(i, 81) % (w - 12), y + 6 + K.hash(i, 82) % 60, 2, i & 1 ? C.NAVY : C.SLATE);
  const cx = x + w / 2, base = y + h - 14;
  if (who === 'MATES') {
    for (const [i, dx] of [[1, -38], [2, 38], [0, 0]]) figure(r, GUEST + i, cast, i ? 'clap' : 'aloft', cx + dx, base - K.frame(t + i * 0.3, 6, 2) * 2 + (i ? 0 : 6), 4, t, { half: true });
  } else if (who === 'MUM' || who === 'STAN') {
    figure(r, 2, cast, 'heart', cx, base, 4, t, { half: true });
    const top = base - 32 - 4 * 8;                        // tears, and what they are about
    for (const a of [-1, 1]) for (let i = 0; i < 2; i++) { const d = (q * 22 + i * 13 + (a > 0 ? 6 : 0)) % 26; K.rect(r, cx + a * 11 - 1, top + 29 + d, 3, 4, C.CYAN); K.rect(r, cx + a * 11, top + 29 + d, 1, 1, C.WHITE); }
    for (let i = 0; i < 4; i++) { const d = (q * 16 + i * 21) % 84; heart(r, cx + [-52, 50, -40, 40][i], base - 8 - d, 2); }
  } else {
    figure(r, 3, cast, 'stand', cx, base, 4, t, { half: true, still: true, dir: K.frame(q, 0.8, 3) === 1 ? 'left' : 'down' });
    if (who === 'CHAIR' || pick !== 0) {                  // he sweats
      for (let i = 0; i < 3; i++) { const d = (q * 18 + i * 11) % 32; K.rect(r, cx + [-25, 23, 27][i], base - 62 + d, 3, 4, C.CYAN); }
      if (who === 'GAFFER') soup(r, cx, base, t);
    } else { K.rect(r, cx + 20, base - 22, 26, 20, C.INK); K.rect(r, cx + 21, base - 21, 24, 18, C.CHALK); for (let i = 0; i < 4; i++) K.rect(r, cx + 24, base - 18 + i * 4, K.lerp(0, 17, K.ramp(q, i * 0.6, i * 0.6 + 0.6)), 1, C.BLUE); }
  }
  K.rect(r, x, y + h - 14, w, 14, C.YELLOW); K.textC(r, REACT_NAME[who], cx, y + h - 11, C.NIGHT);
}
function heart(r, x, y, s) {
  const P = (a, b, w, h, c) => K.rect(r, x + a * s, y + b * s, w * s, h * s, c);
  P(0, 0, 2, 1, C.RED); P(3, 0, 2, 1, C.RED); P(0, 1, 5, 1, C.RED); P(1, 2, 3, 1, C.RED); P(2, 3, 1, 1, C.RED); P(0, 0, 1, 1, C.SALMON);
}
function soup(r, x, y, t) {
  K.rect(r, x - 23, y - 11, 46, 12, C.INK); K.rect(r, x - 22, y - 10, 44, 3, C.ORANGE); K.rect(r, x - 22, y - 7, 44, 7, C.CHALK);
  for (let i = 0; i < 3; i++) K.rect(r, x - 12 + i * 11 + K.frame(t + i * 0.3, 3, 2), y - 18, 1, 5, C.PALE);
}

export function drawNight(r, view, at, t, ctx) {
  t = t > 0 ? t : 0;
  const c = view.cats[at.cat], cast = castOf(view, c ? at.cat : -1, ctx);
  const a = { part: at.part, cat: at.cat, t: at.t > 0 ? at.t : 0, pick: at.pick };
  if (at.part === 'speech') speech(r, view, a, t, ctx, cast);
  else if (at.part === 'said') said(r, view, a, t, ctx, cast);
  else if (c && c.noms.length && at.part === 'noms') nominees(r, view, c, a, t, ctx, cast);
  else if (c && c.noms.length && at.part === 'roll') envelope(r, view, c, a, t, ctx, cast);
  else if (c && c.noms.length && at.part === 'win') winner(r, view, c, a, t, ctx, cast);
  else opening(r, view, a, t, ctx, cast);
}
