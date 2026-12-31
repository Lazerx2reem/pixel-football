// Career story: OFFICE. A manager's first day at a club: the chairman hands him the key and shakes
// his hand, then he stands alone at the window and watches his squad train. The kit: scenes.js.
import { C } from '../palette.js';
import { SCENE } from './story_defs.js';

const ALONE = 5;                        // when the chairman has gone
const IN = 1.7, KEY = 1.9, SHAKE = 2.9; // they are in; the key goes over; the handshake
const BOSS = 0, CHAIR = 1, SQUAD = 2;   // the cast; the squad's sheets come last
const LINE = [
  'THE ROOF LEAKS. THE KETTLE WORKS.',
  'ONE KETTLE. ONE BUCKET. ONE JOB TO DO.',
  'ONE TROPHY ON THE SHELF. ROOM FOR MORE.',
  'THE LAST MANAGER LEFT A NOTE: GOOD LUCK.',
  'THE TROPHY CABINET IS FULL. NO PRESSURE.',
];
const SUIT = { jacket: C.SLATE, jacketD: C.NAVY };

export default {
  id: SCENE.OFFICE, len: 9.8,
  cast(ctx, K) {
    const out = [
      K.suit(ctx.boss.look, { ...SUIT, tie: ctx.to.kit.shirt === C.WHITE ? C.NAVY : ctx.to.kit.shirt }),
      K.suit(ctx.chair.look, { jacket: C.BROWN1, jacketD: C.BROWN0, legs: C.BROWN1, tie: C.YELLOW, hair: 'bald' }),
    ];
    for (let i = 0; i < 4; i++) out.push(K.player(ctx.to, (ctx.mates[i] || ctx.agent).look));
    return out;
  },
  draw(r, t, ctx, K) {
    if (t < ALONE) welcome(r, t, ctx, K); else alone(r, t - ALONE, ctx, K);
    K.cut(r, t, ALONE);
    K.fade(r, 1 - K.ramp(t, 0, 0.3));
    K.letterbox(r);
    if (t < ALONE) K.caption(r, `THE NEW MANAGER OF ${ctx.to.name}`, t, 0.6, ALONE - 0.1, { tint: C.YELLOW });
    else K.caption(r, LINE[Math.max(1, Math.min(5, ctx.to.stars)) - 1], t, ALONE + 1);
  },
};

const poor = ctx => ctx.to.stars <= 2;

// The training pitch behind a window (x, y, w, h); the wall is drawn round it afterwards.
function training(r, x, y, w, h, s, t, ctx, K) {
  const wet = poor(ctx), g = y + Math.round(h * 0.42);
  K.rect(r, x, y, w, h, wet ? C.PALE : C.CYAN);
  for (let i = 0; i < 3; i++) {                                     // clouds
    const cx = x + (i * w * 0.45 + t * 3) % (w * 1.2) - w * 0.1, cy = y + h * (0.08 + 0.09 * (i & 1));
    K.rect(r, cx, cy + 3 * s, 22 * s, 3 * s, wet ? C.STEEL : C.WHITE); K.rect(r, cx + 5 * s, cy, 11 * s, 4 * s, wet ? C.STEEL : C.WHITE);
  }
  for (let i = 0; i * 9 * s < w; i++) { const b = (6 + K.hash(i, 3) % 5) * s; K.rect(r, x + i * 9 * s, g - b, 10 * s, b, i & 1 ? C.G1 : C.G0); }
  K.rect(r, x, g, w, h, C.G3);
  for (let i = 0; i * 24 * s < w; i += 2) K.rect(r, x + i * 24 * s, g, 24 * s, h, C.G4);
  K.rect(r, x, g + 2 * s, w, s, C.CHALK);
  K.goal(r, x + w * 0.76, g + 4 * s, 34 * s, 16 * s);
  // two of them run laps at the back, two come the other way with the ball
  const lap = w + 60 * s, at = (q, v) => (((q * s + t * v * s) % lap) + lap) % lap - 30 * s;
  for (let i = 0; i < 2; i++) K.actor(r, SQUAD + i, 'run', 'right', x + at(20 + i * 80, 26), g + (13 + i * 2) * s, s, t + i * 0.2, { shadow: C.G2 });
  for (let i = 0; i < 2; i++) K.actor(r, SQUAD + 2 + i, 'run', 'left', x + at(110 + i * 70, -22), g + (25 + i * 2) * s, s, t + i * 0.3, { shadow: C.G2 });
  K.ball(r, x + at(110, -22) - 9 * s, g + 26 * s, 1, t * 8, { shadow: C.G2 });
  if (wet) for (let i = 0; i < w * h / 260; i++) K.rect(r, x + K.hash(i, 11) % w, y + (K.hash(i, 12) + Math.floor(t * 150)) % h, 1, 3 * s, C.WHITE);
}

// The wall round the window's hole, down to y1, and the window's frame.
function wall(r, x, y, w, h, y1, K) {
  K.rect(r, 0, 0, 400, y, C.TAN); K.rect(r, 0, y + h, 400, y1 - y - h, C.TAN);
  K.rect(r, 0, y, x, h, C.TAN); K.rect(r, x + w, y, 400 - x - w, h, C.TAN);
  const bar = (a, b, c, d) => K.rect(r, a, b, c, d, C.INK);
  bar(x - 5, y - 5, w + 10, 5); bar(x - 5, y + h, w + 10, 5); bar(x - 5, y, 5, h); bar(x + w, y, 5, h);
  const f = (a, b, c, d) => K.rect(r, a, b, c, d, C.CHALK);
  f(x - 4, y - 4, w + 8, 3); f(x - 4, y + h + 1, w + 8, 3); f(x - 4, y, 3, h); f(x + w + 1, y, 3, h);
}

// ---- the chairman shows him in ------------------------------------------------------------------
function welcome(r, t, ctx, K) {
  training(r, 104, 32, 124, 62, 1, t, ctx, K);
  wall(r, 104, 32, 124, 62, 150, K);
  K.rect(r, 165, 32, 2, 62, C.CHALK);
  K.rect(r, 0, 112, 400, 38, C.BROWN0); K.rect(r, 0, 110, 400, 2, C.BROWN1);
  K.rect(r, 0, 150, 400, 75, C.STEEL); K.rect(r, 0, 150, 400, 2, C.INK); K.dither(r, 0, 172, 400, 17, C.SLATE);
  K.rect(r, 22, 50, 58, 102, C.INK); K.rect(r, 25, 53, 52, 99, C.CHALK); K.rect(r, 25, 118, 52, 34, C.SILVER);   // the open door
  K.rect(r, 6, 50, 17, 106, C.INK); K.rect(r, 8, 52, 13, 102, C.BROWN1); K.rect(r, 10, 60, 9, 34, C.BROWN0); K.rect(r, 10, 102, 9, 40, C.BROWN0);
  K.badge(r, ctx.to, 250, 34, 2);
  tactics(r, 320, 36, 66, 56, K);
  const k = K.ramp(t, 0.1, IN), walk = t < IN, hand = t >= SHAKE + 0.2 && t < 4.4 ? K.frame(t, 5, 2) : 0;
  const cx = K.lerp(116, 214, k), bx = K.lerp(36, 166, k);
  const give = K.on(t, KEY, KEY + 0.8), shake = K.on(t, SHAKE, 4.5);
  K.actor(r, CHAIR, walk ? 'run' : give || shake ? 'reach' : 'stand', walk ? 'right' : 'left', cx, 170 + hand, 3, t, { shadow: C.SLATE });
  K.actor(r, BOSS, walk ? 'run' : K.on(t, KEY + 0.4, SHAKE - 0.1) || shake ? 'reach' : 'stand', 'right', bx, 170 + hand, 3, t, { shadow: C.SLATE });
  if (K.on(t, KEY, SHAKE - 0.1)) key(r, K.lerp(193, 187, K.ease(t, KEY + 0.4, KEY + 0.75)), 146, K);
  K.desk(r, 262, 152, 130, 44);
  lamp(r, 372, 152, K); phone(r, 336, 152, K);
  K.paper(r, 278, 143, 34, 13, 0);
}
function key(r, x, y, K) {
  K.rect(r, x - 6, y - 6, 12, 12, C.INK); K.rect(r, x - 3, y + 4, 7, 17, C.INK); K.rect(r, x + 2, y + 10, 7, 10, C.INK);
  K.rect(r, x - 4, y - 4, 8, 8, C.YELLOW); K.rect(r, x - 1, y - 2, 2, 3, C.INK); K.rect(r, x - 1, y + 4, 3, 15, C.YELLOW);
  K.rect(r, x + 2, y + 12, 4, 2, C.YELLOW); K.rect(r, x + 2, y + 16, 5, 2, C.YELLOW); K.rect(r, x - 4, y - 4, 8, 1, C.CREAM);
}
function tactics(r, x, y, w, h, K) {
  K.rect(r, x - 3, y - 3, w + 6, h + 6, C.INK); K.rect(r, x - 2, y - 2, w + 4, h + 4, C.SILVER); K.rect(r, x, y, w, h, C.G2);
  K.rect(r, x + 3, y + 3, w - 6, 1, C.CHALK); K.rect(r, x + 3, y + h - 4, w - 6, 1, C.CHALK);
  K.rect(r, x + 3, y + 3, 1, h - 6, C.CHALK); K.rect(r, x + w - 4, y + 3, 1, h - 6, C.CHALK); K.rect(r, x + (w >> 1), y + 3, 1, h - 6, C.CHALK);
  for (const [a, b] of [[0.12, 0.5], [0.28, 0.25], [0.28, 0.75], [0.42, 0.38], [0.42, 0.62]]) K.rect(r, x + w * a - 2, y + h * b - 2, 5, 5, C.YELLOW);
  for (const [a, b] of [[0.88, 0.5], [0.72, 0.25], [0.72, 0.75], [0.58, 0.5]]) { K.rect(r, x + w * a - 2, y + h * b, 5, 1, C.WHITE); K.rect(r, x + w * a, y + h * b - 2, 1, 5, C.WHITE); }
}
function lamp(r, x, y, K) {
  K.rect(r, x - 7, y - 3, 14, 3, C.INK); K.rect(r, x - 1, y - 18, 3, 15, C.INK);
  K.rect(r, x - 10, y - 26, 20, 10, C.INK); K.rect(r, x - 8, y - 25, 16, 7, C.G2); K.rect(r, x - 8, y - 18, 16, 1, C.CREAM);
}
function phone(r, x, y, K) {
  K.rect(r, x - 9, y - 9, 18, 9, C.INK); K.rect(r, x - 7, y - 6, 14, 5, C.RED); K.rect(r, x - 11, y - 13, 22, 5, C.INK); K.rect(r, x - 9, y - 12, 18, 2, C.RED);
}

// ---- alone at the window ---------------------------------------------------------------------------
function alone(r, t, ctx, K) {
  const X = 92, Y = 28, WW = 216, HH = 112;
  training(r, X, Y, WW, HH, 2, t + 1.5, ctx, K);
  wall(r, X, Y, WW, HH, 160, K);
  K.rect(r, X + 142, Y, 4, HH, C.CHALK);
  K.rect(r, 0, 160, 400, 65, C.BROWN0); K.rect(r, 0, 158, 400, 2, C.BROWN1);
  K.rect(r, X - 10, Y + HH + 4, WW + 20, 6, C.INK); K.rect(r, X - 9, Y + HH + 5, WW + 18, 4, C.CHALK);
  K.badge(r, ctx.to, 14, 34, 2);
  const st = ctx.to.stars;
  if (st >= 5) cabinet(r, 322, 30, 70, 150, t, K);
  else {
    if (poor(ctx)) { drip(r, 74, t, K); drawers(r, 324, 120, K); kettle(r, 354, 120, t, K); }
    else {
      K.rect(r, 320, 80, 74, 4, C.BROWN1); K.rect(r, 320, 84, 74, 2, C.INK);
      K.trophy(r, st > 3 ? 1 : 0, 338, 80, 1, t);
      if (st > 3) K.trophy(r, 0, 366, 80, 1, -1);
      drawers(r, 324, 120, K);
      tactics(r, 14, 104, 62, 42, K);
      if (st > 3) {                                                   // the note, on the drawers
        K.rect(r, 330, 92, 50, 29, C.INK); K.rect(r, 331, 93, 48, 27, C.CREAM);
        K.text(r, 'GOOD', 343, 97, C.BLUE, 1); K.text(r, 'LUCK', 343, 107, C.BLUE, 1);
      }
    }
  }
  back(r, 152, 204, 5, t, ctx.boss.look.skin, K);
}
// The manager from behind, his hands clasped behind his back.
function back(r, x, y, s, t, skin, K) {
  K.actor(r, BOSS, 'stand', 'up', x, y, s, t, { shadow: -1 });
  const P = (a, b, w, h, c) => K.rect(r, x + (a - 12) * s, y + (b - 24) * s, w * s, h * s, c);
  P(6, 17, 2, 1, SUIT.jacket); P(16, 17, 2, 1, SUIT.jacket);
  P(8, 16, 3, 1, SUIT.jacketD); P(13, 16, 3, 1, SUIT.jacketD); P(8, 18, 8, 1, SUIT.jacketD);
  P(8, 17, 2, 1, SUIT.jacket); P(14, 17, 2, 1, SUIT.jacket);
  K.rect(r, x - 2 * s - 1, y - 7 * s - 1, 4 * s + 2, s + 2, C.INK); K.rect(r, x - 2 * s, y - 7 * s, 4 * s, s, skin);
}
function drip(r, x, t, K) {
  K.rect(r, x - 22, 18, 44, 5, C.BROWN1); K.rect(r, x - 14, 23, 26, 3, C.BROWN1);      // the damp patch
  const q = (t * 1.1) % 1, y = 26 + 138 * q * q;
  K.rect(r, x - 1, y, 3, 5, C.BLUE); K.rect(r, x, y + 1, 1, 3, C.WHITE);
  if (q < 0.15) { K.rect(r, x - 7, 160, 2, 2, C.BLUE); K.rect(r, x + 7, 158, 2, 2, C.BLUE); }
  K.rect(r, x - 17, 164, 34, 4, C.INK); K.rect(r, x - 15, 167, 30, 19, C.INK); K.rect(r, x - 15, 165, 30, 2, C.BLUE);
  K.rect(r, x - 14, 168, 28, 17, C.SILVER); K.rect(r, x - 14, 168, 4, 17, C.WHITE); K.rect(r, x + 9, 168, 5, 17, C.STEEL); K.rect(r, x - 14, 174, 28, 1, C.STEEL);
}
function drawers(r, x, y, K) {
  K.rect(r, x - 1, y - 1, 64, 72, C.INK); K.rect(r, x, y, 62, 70, C.STEEL); K.rect(r, x, y, 62, 2, C.SILVER);
  for (let i = 0; i < 3; i++) { K.rect(r, x + 4, y + 5 + i * 22, 54, 19, C.INK); K.rect(r, x + 5, y + 6 + i * 22, 52, 17, C.SLATE); K.rect(r, x + 23, y + 12 + i * 22, 16, 3, C.SILVER); }
}
function kettle(r, x, y, t, K) {
  K.rect(r, x - 12, y - 16, 24, 16, C.INK); K.rect(r, x - 9, y - 20, 18, 5, C.INK); K.rect(r, x - 19, y - 14, 9, 5, C.INK); K.rect(r, x - 19, y - 17, 5, 6, C.INK);
  K.rect(r, x - 10, y - 15, 20, 13, C.RED); K.rect(r, x - 7, y - 18, 14, 3, C.RED); K.rect(r, x - 17, y - 13, 8, 3, C.RED); K.rect(r, x - 8, y - 14, 3, 9, C.SALMON);
  K.rect(r, x - 7, y - 28, 14, 3, C.INK); K.rect(r, x - 8, y - 27, 3, 9, C.INK); K.rect(r, x + 5, y - 27, 3, 9, C.INK);
  for (let i = 0; i < 4; i++) {                                         // steam
    const q = (t * 0.8 + i / 4) % 1, a = 3 + Math.round(q * 4);
    K.rect(r, x - 18 + Math.round(Math.sin(q * 7 + i) * 3) - (a >> 1), y - 22 - q * 28, a, a, C.WHITE);
  }
}
function cabinet(r, x, y, w, h, t, K) {
  K.rect(r, x - 3, y - 3, w + 6, h + 6, C.INK); K.rect(r, x - 2, y - 2, w + 4, h + 4, C.BROWN1); K.rect(r, x + 2, y + 2, w - 4, h - 4, C.NAVY);
  for (let j = 0; j < 4; j++) {
    const yy = y + 35 + j * 36;
    for (let i = 0; i < 3; i++) K.trophy(r, (i + j) & 1, x + 13 + i * 22, yy, 1, t + i * 0.7 + j * 0.4);
    K.rect(r, x + 2, yy, w - 4, 3, C.TAN); K.rect(r, x + 2, yy + 3, w - 4, 1, C.INK);
  }
}
