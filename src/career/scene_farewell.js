// Career story: FAREWELL. The last night of a career: he walks out to the centre circle of the empty
// ground, the stand fills up once more in his mind, the floodlights go out, and his boots (a
// manager: his coat and whistle) hang on the peg. The kit: scenes.js.
import { C } from '../palette.js';
import { SCENE } from './story_defs.js';

const STAND = 3.3, LIGHTS = 7.1, PEG = 9.6;       // when the stand, the dark and the peg come
const OFF = [7.5, 7.85, 8.2, 8.95];                // the four floodlights go out
const ME = 0;
const COAT = { jacket: C.BROWN1, jacketD: C.BROWN0 };

export default {
  id: SCENE.FAREWELL, len: 12,
  cast(ctx, K) { return [ctx.pro ? K.player(ctx, ctx.pro.look) : K.coat(ctx.boss.look, COAT)]; },
  draw(r, t, ctx, K) {
    if (t < STAND) ground(r, t, ctx, K, 4);
    else if (t < LIGHTS) memory(r, t - STAND, ctx, K);
    else if (t < PEG) ground(r, t, ctx, K, 4 - OFF.filter(q => t >= q).length);
    else peg(r, t - PEG, ctx, K);
    K.cut(r, t, STAND); K.cut(r, t, LIGHTS); K.cut(r, t, PEG);
    K.fade(r, 1 - K.ramp(t, 0, 0.5));
    K.letterbox(r);
    const [one, two] = numbers(ctx);
    K.caption(r, 'ONE LAST LOOK.', t, 0.7, STAND - 0.1);
    K.caption(r, one, t, STAND + 0.3, two ? STAND + 2 : LIGHTS - 0.1);
    if (two) K.caption(r, two, t, STAND + 2.05, LIGHTS - 0.1);
    K.caption(r, ctx.pro ? `THANK YOU, ${ctx.pro.name}.` : 'THANK YOU, GAFFER.', t, PEG + 0.5, undefined, { tint: C.YELLOW });
  },
};

// The career in one or two lines; what there was none of is left out.
const many = (n, one, more) => `${n} ${n === 1 ? one : more}.`;
function numbers(ctx) {
  const p = ctx.pro, won = [];
  if (ctx.titles > 0) won.push(many(ctx.titles, 'LEAGUE TITLE', 'LEAGUE TITLES'));
  if (ctx.cups > 0) won.push(many(ctx.cups, 'CUP', 'CUPS'));
  if (!p) {
    return [ctx.seasons > 0 ? `${ctx.seasons} ${ctx.seasons === 1 ? 'SEASON' : 'SEASONS'} IN THE DUGOUT.` : 'A CAREER IN THE DUGOUT.',
      won.length ? won.join(' ') : 'NO SILVERWARE. NO REGRETS.'];
  }
  let a = 'EVERY MINUTE OF IT COUNTED.';
  if (p.apps > 0) {
    a = many(p.apps, 'MATCH', 'MATCHES');
    if (p.goals > 0) a += ' ' + many(p.goals, 'GOAL', 'GOALS');
    else if (p.assists > 0) a += ' ' + many(p.assists, 'ASSIST', 'ASSISTS');
  }
  return [a, won.join(' ')];
}

// ---- the empty ground, `lit` floodlights on -------------------------------------------------------
const GRASS = [[C.INK, C.NIGHT], [C.G0, C.G0], [C.G0, C.G1], [C.G1, C.G2], [C.G2, C.G3]];
const CX = 200, CY = 158;                          // the centre spot
const half = (R, h, y) => Math.floor(R * Math.sqrt(Math.max(0, 1 - (y * y) / (h * h))));

function seats(r, ctx, K, x0, y0, rows, w, h, lit) {
  const on = lit > 2 ? ctx.kit.shirt : lit > 0 ? ctx.kit.shirtD : C.NAVY, edge = lit > 2 ? ctx.kit.shirtD : C.NAVY;
  for (let j = 0; j < rows; j++) {
    const y = y0 + j * h;
    K.rect(r, 0, y, 400, h, C.NIGHT);
    for (let x = x0, i = 0; x < 400; x += w, i++) {
      if (i % 9 === 8) { K.rect(r, x, y, w, h, lit > 2 ? C.STEEL : C.SLATE); K.rect(r, x, y + h - 1, w, 1, C.NAVY); continue; }   // the steps
      K.rect(r, x, y + 1, w - 1, h - 2, edge); K.rect(r, x, y + 1, w - 1, (h - 2) >> 1, on);
    }
  }
}

function ground(r, t, ctx, K, lit) {
  K.sky(r, 0, 100, t, { stars: 40, glow: lit > 1 });
  K.tower(r, 116, 78, 1, { on: lit > 1, glow: 18 }); K.tower(r, 284, 78, 1, { on: lit > 0, glow: 18 });
  K.rect(r, 0, 52, 400, 4, lit > 1 ? C.STEEL : C.SLATE); K.rect(r, 0, 56, 400, 6, C.INK);      // the roof's edge
  seats(r, ctx, K, 3, 62, 6, 6, 5, lit);
  K.rect(r, 0, 90, 400, 9, lit > 2 ? C.CHALK : lit > 0 ? C.STEEL : C.SLATE); K.rect(r, 0, 98, 400, 2, C.INK);
  for (let x = 20; x < 400; x += 72) K.text(r, ctx.code, x, 91, C.NIGHT, 1);
  // the grass, its lines, and at the end the one pool of light
  const line = lit > 2 ? C.CHALK : lit > 1 ? C.PALE : lit > 0 ? C.STEEL : C.NAVY, pool = lit === 1;
  let h = 5, i = 0;
  for (let y = 100; y < 200; i++) {
    K.rect(r, 0, y, 400, h, GRASS[lit][i & 1]);
    if (pool) for (let q = y; q < y + h; q++) { const w = half(74, 24, q - CY); if (w > 0 && Math.abs(q - CY) < 24) K.rect(r, CX - w, q, 2 * w, 1, i & 1 ? C.G3 : C.G2); }
    y += h; h = Math.round(h * 1.4) + 1;
  }
  K.rect(r, 0, 106, 400, 1, line);
  K.rect(r, CX - 1, 107, 2, 90, line);
  if (pool) K.rect(r, CX - 1, CY - 23, 2, 46, C.CHALK);
  for (let y = -26; y <= 26; y++) {
    const a = half(128, 26, y), b = Math.max(half(125, 25, y), 0), w = Math.max(2, a - b);
    K.rect(r, CX - a, CY + y, w, 1, line); K.rect(r, CX + a - w, CY + y, w, 1, line);
  }
  if (pool) {                                      // the last light, down to the near edge of its pool
    K.beam(r, 284, 30, 8, CX, CY, 146, C.CREAM);
    for (let q = 0; q < 24; q++) K.dither(r, CX - half(74, 24, q), CY + q, 2 * half(74, 24, q), 1, C.CREAM);
  }
  // the two near floodlights
  K.tower(r, 24, 146, 2, { on: lit > 3, glow: 34 }); K.tower(r, 376, 146, 2, { on: lit > 2, glow: 34 });
  const sh = lit > 1 ? C.G0 : lit > 0 ? C.G1 : C.INK;
  const x = K.lerp(52, CX, K.ramp(t, 0.1, 2.35)), y = CY + 4;
  if (t < 2.35) {
    K.actor(r, ME, 'run', 'right', x, y, 3, t, { shadow: sh, fps: 6 });
    if (ctx.pro) bag(r, x - 13, y - 17 - (K.frame(t, 6, 4) & 1) * 3, ctx, K, true);
  } else {
    if (ctx.pro) bag(r, CX - 32, y + 1, ctx, K, false);
    K.actor(r, ME, 'stand', t < OFF[2] ? 'up' : 'down', CX, y, 3, t, { shadow: sh });
  }
  if (lit === 0) K.dither(r, CX - 50, y - 62, 86, 70, C.INK);
}

// His bag, its foot in the middle at (x, y): on the shoulder (worn) or put down on the grass.
function bag(r, x, y, ctx, K, worn) {
  if (worn) for (let i = 0; i < 6; i++) K.rect(r, x + 2 + i * 2, y - 11 - i * 3, 3, 4, C.INK);
  else { K.rect(r, x - 6, y - 17, 12, 2, C.INK); K.rect(r, x - 6, y - 17, 2, 6, C.INK); K.rect(r, x + 4, y - 17, 2, 6, C.INK); }
  K.rect(r, x - 14, y - 12, 28, 11, C.INK); K.rect(r, x - 13, y - 13, 26, 13, C.INK);
  K.rect(r, x - 12, y - 11, 24, 9, ctx.kit.shirt); K.rect(r, x - 12, y - 5, 24, 3, ctx.kit.shirtD);
  K.rect(r, x - 7, y - 11, 2, 9, C.CHALK); K.rect(r, x + 5, y - 11, 2, 9, C.CHALK);
}

// ---- from behind him: block by block the empty stand fills up, as he remembers it -------------------
function memory(r, t, ctx, K) {
  K.sky(r, 0, 40, t, { stars: 20 });
  K.rect(r, 0, 26, 400, 5, C.STEEL); K.rect(r, 0, 31, 400, 7, C.INK);
  seats(r, ctx, K, -7, 38, 6, 12, 16, 4);
  for (let i = 0; i < 4; i++) {                    // the blocks between the steps, the middle ones first
    if (t < 0.7 + [0.9, 0, 0.45, 1.35][i]) continue;
    const x = -7 + i * 108, w = 96, n = Math.min(400, x + w) - Math.max(0, x);
    K.rect(r, Math.max(0, x), 38, n, 96, C.NIGHT);
    K.crowd(r, x, 38, w, 6, t + i * 0.3, { fps: 4 });
  }
  if (t > 1.2) K.flashes(r, t - 1.2, 10, 44, 380, 80, { n: 6 });
  K.rect(r, 0, 134, 400, 12, C.CHALK); K.rect(r, 0, 145, 400, 2, C.INK);
  for (let x = 14; x < 400; x += 66) K.text(r, ctx.code, x, 136, C.NIGHT, 1);
  K.pitch(r, 147, 200, { line: 154 });
  K.actor(r, ME, 'stand', 'up', 200, 214, 6, t, { shadow: -1 });
}

// ---- the dressing room --------------------------------------------------------------------------
function peg(r, t, ctx, K) {
  K.rect(r, 0, 0, 400, 225, C.NAVY);
  for (let y = 18; y < 150; y += 12) {             // the tiled wall
    K.rect(r, 0, y, 400, 1, C.NIGHT);
    for (let x = ((y / 6) & 2) * 6; x < 400; x += 24) K.rect(r, x, y, 1, 12, C.NIGHT);
  }
  for (let y = 18; y < 189; y += 2) K.rect(r, 96 + (y - 18) * 0.12, y, 208, 2, C.SLATE);       // the light from the door
  for (let y = 18; y < 150; y += 12) K.rect(r, 97 + (y - 18) * 0.12, y, 206, 1, C.NAVY);
  K.rect(r, 0, 36, 400, 3, C.TAN); K.rect(r, 0, 39, 400, 3, C.BROWN1); K.rect(r, 0, 42, 400, 1, C.INK);   // the shelf
  K.rect(r, 0, 56, 400, 12, C.INK); K.rect(r, 0, 57, 400, 10, C.BROWN1); K.rect(r, 0, 57, 400, 1, C.TAN);  // the rail
  for (const x of [28, 82, 150, 246, 326, 378]) hook(r, x, 62, K);
  if (ctx.pro) {
    K.shirt(r, ctx.kit, 150, 70, 4, { num: ctx.pro.num });
    const sway = [0, 1, 0, -1][K.frame(t, 1.6, 4)] * (t < 2 ? 1 : 0);
    laces(r, 246, 66, 226 + sway, 100, K); laces(r, 246, 66, 268 + sway, 108, K);
    boot(r, 226 + sway, 98, 4, true, K); boot(r, 268 + sway, 106, 4, false, K);
  } else {
    coat(r, 150, 64, 4, K);
    const sway = [0, 1, 0, -1][K.frame(t, 1.6, 4)] * (t < 2 ? 1 : 0);
    whistle(r, 246, 66, sway, K);
  }
  K.rect(r, 0, 156, 400, 9, C.INK); K.rect(r, 0, 157, 400, 7, C.BROWN1); K.rect(r, 0, 157, 400, 1, C.TAN);    // the bench
  const won = [];                                  // what he won stands on the bench, three at most
  for (let i = 0; i < 3; i++) { if (i < ctx.titles) won.push(1); if (i < ctx.cups) won.push(0); }
  won.slice(0, 3).forEach((k, i) => K.trophy(r, k, 352 + [0, -28, 28][i], 158, 1, -1));
  for (const x of [40, 200, 360]) K.rect(r, x - 4, 165, 8, 30, C.INK);
  K.rect(r, 0, 180, 400, 20, C.INK);
}
function hook(r, x, y, K) {
  K.rect(r, x - 3, y - 3, 6, 7, C.INK); K.rect(r, x - 2, y - 2, 4, 5, C.SILVER); K.rect(r, x - 1, y + 3, 3, 4, C.SILVER);
}
function laces(r, x0, y0, x1, y1, K) {
  for (let y = y0; y < y1; y += 2) K.rect(r, x0 + (x1 - x0) * (y - y0) / (y1 - y0), y, 2, 2, C.CHALK);
}
// One boot from the side, hung by its laces: (x, y) the middle of its top.
function boot(r, x, y, s, flip, K) {
  const P = (a, b, w, h, c) => K.rect(r, flip ? x + (2.5 - a - w) * s : x + (a - 2.5) * s, y + b * s, w * s, h * s, c);
  P(-1, 0, 7, 8, C.INK); P(3, 3, 9, 5, C.INK); P(0, 1, 4, 6, C.RED); P(4, 4, 7, 3, C.RED);
  P(0, 0, 5, 1, C.NAVY); P(4, 3, 1, 1, C.WHITE); P(5, 4, 1, 1, C.WHITE); P(6, 4, 1, 2, C.WHITE); P(8, 5, 2, 1, C.SALMON);
  P(0, 7, 11, 1, C.NIGHT); for (const a of [0, 3, 7, 9]) P(a, 8, 1, 1, C.SILVER);
}
function coat(r, x, y, s, K) {
  const P = (a, b, w, h, c) => K.rect(r, x + a * s, y + b * s, w * s, h * s, c);
  P(-3, 0, 6, 3, C.INK); P(-6, 1, 12, 20, C.INK); P(-8, 3, 16, 13, C.INK);
  P(-5, 2, 10, 18, COAT.jacket); P(-7, 4, 2, 11, COAT.jacket); P(5, 4, 2, 11, COAT.jacket);
  P(-5, 5, 1, 13, COAT.jacketD); P(4, 5, 1, 13, COAT.jacketD); P(0, 5, 1, 15, COAT.jacketD);
  P(-2, 1, 4, 2, C.INK); P(-3, 2, 1, 4, C.TAN); P(2, 2, 1, 4, C.TAN); P(-2, 5, 1, 2, C.TAN); P(1, 5, 1, 2, C.TAN);
  P(1, 9, 1, 1, C.INK); P(1, 13, 1, 1, C.INK); P(-4, 13, 3, 1, COAT.jacketD); P(2, 15, 2, 1, COAT.jacketD);
}
function whistle(r, x, y, sway, K) {
  for (let i = 0; i < 46; i += 2) {
    const w = 12 * Math.sin(Math.PI * i / 46);
    K.rect(r, x - w + sway * i / 46, y + i, 2, 2, C.RED); K.rect(r, x + w + sway * i / 46, y + i, 2, 2, C.RED);
  }
  x += sway; y += 46;
  K.rect(r, x - 3, y - 2, 8, 8, C.INK); K.rect(r, x - 1, y, 4, 4, C.SILVER);
  K.disc(r, x, y + 17, 14, C.INK); K.rect(r, x, y + 3, 36, 14, C.INK);
  K.disc(r, x, y + 17, 12, C.SILVER); K.rect(r, x, y + 5, 34, 10, C.SILVER);
  K.rect(r, x - 2, y + 5, 36, 2, C.WHITE); K.rect(r, x + 10, y + 5, 7, 6, C.INK); K.disc(r, x, y + 18, 5, C.STEEL); K.disc(r, x, y + 18, 3, C.NIGHT);
}
