// Career story: GOAL. A pro's first career goal: the shot past the keeper, the run to the corner
// with the whole team after him, and Mum in front of the TV at home. The kit: scenes.js.
import { C } from '../palette.js';
import { SCENE } from './story_defs.js';

const CORNER = 3.5, HOME = 6.2;         // when the corner and the living room come
const KICK = 0.95, HIT = 1.55;          // the shot: off his boot, into the net
const PRO = 0, KEEPER = 1, MUM = 2, MATE = 3;     // the cast (MATE and on: the team-mates)

export default {
  id: SCENE.GOAL, len: 9.4,
  cast(ctx, K) {
    const out = [
      K.player(ctx, ctx.lead),
      K.player(ctx.to.gkKit.fam !== ctx.kit.fam ? ctx.to : ctx, ctx.boss.look, true),    // (never in his colours)
      K.cardigan(ctx.lead),
    ];
    for (const m of ctx.mates) if (!m.gk && out.length < 7) out.push(K.player(ctx, m.look));
    return out;
  },
  draw(r, t, ctx, K) {
    if (t < CORNER) shot(r, t, ctx, K);
    else if (t < HOME) corner(r, t - CORNER, ctx, K);
    else home(r, t - HOME, ctx, K);
    K.cut(r, t, CORNER); K.cut(r, t, HOME);
    K.fade(r, 1 - K.ramp(t, 0, 0.3));
    K.letterbox(r);
    const who = ctx.pro ? ctx.pro.name : 'THE NEW BOY';
    if (t < HOME) {
      const against = ctx.to.id !== ctx.club ? [`AGAINST ${ctx.to.name}`] : [];
      K.caption(r, [`${who}'S FIRST CAREER GOAL`].concat(against), t, HIT + 0.35, HOME - 0.1, { tint: C.YELLOW });
    } else K.caption(r, 'MUM SAW EVERY SECOND OF IT.', t, HOME + 0.9);
  },
};

const DIGIT = { 9: ['###', '#.#', '###', '..#', '###'], 5: ['###', '#..', '###', '..#', '###'] };
function number(r, ctx, x, y, s, K) {    // on his back; (x, y): the middle of its top
  const g = DIGIT[ctx.pro ? ctx.pro.num : 9];
  for (let j = 0; j < 5; j++) for (let i = 0; i < 3; i++) if (g[j][i] === '#') K.rect(r, x + (i * 2 - 3) * s / 2, y + j * s, s, s, K.contrast(ctx.kit.shirt));
}

// Behind him, the goal straight ahead.
function shot(r, t, ctx, K) {
  const goal = t >= HIT, jump = goal ? 2 * K.frame(t, 8, 2) : 0;
  K.sky(r, 0, 60, t, { glow: true, stars: 30 });
  K.tower(r, 52, 84, 1, { glow: 14 }); K.tower(r, 348, 84, 1, { glow: 14 });
  K.rect(r, 0, 44, 400, 56, C.NIGHT);
  K.crowd(r, 0, 44 - jump, 400, 4, t, { fps: goal ? 8 : 2 });
  if (goal) K.flashes(r, t - HIT, 10, 46, 380, 40, { n: 14 });
  K.rect(r, 0, 95, 400, 11, C.INK);                                  // the boards behind the goal
  for (let i = 0; i < 6; i++) {
    K.rect(r, i * 68 - 2, 96, 66, 9, i & 1 ? C.NAVY : ctx.kit.shirt);
    K.textC(r, i & 1 ? 'FLOODLIT' : ctx.code, i * 68 + 31, 97, i & 1 ? C.PALE : K.contrast(ctx.kit.shirt));
  }
  K.pitch(r, 106, 225);
  K.rect(r, 0, 119, 400, 1, C.CHALK);                                // the goal line and the box
  for (let j = 0; j < 27; j++) { K.rect(r, 78 - j, 120 + j, 2, 1, C.CHALK); K.rect(r, 320 + j, 120 + j, 2, 1, C.CHALK); }
  K.rect(r, 51, 147, 298, 2, C.CHALK);
  const gx = 200, back = goal ? K.ramp(t, HIT, HIT + 0.08) * (1 - 0.6 * K.ramp(t, HIT + 0.3, HIT + 0.8)) : 0;
  K.goal(r, gx, 120, 176, 64);
  if (back > 0) bulge(r, 262, 78, back, K);
  // the ball: off his boot, up into the corner, down the net
  const k = K.ramp(t, KICK, HIT), gone = t - HIT;
  const bx = K.lerp(186, 262, k), by = K.lerp(170, 118, k);
  const z = gone < 0 ? 36 * Math.sin(k * Math.PI / 2) : gone < 0.25 ? 36 : gone < 0.6 ? 36 * (1 - Math.pow((gone - 0.25) / 0.35, 2)) : gone < 0.85 ? 5 * Math.sin((gone - 0.6) / 0.25 * Math.PI) : 0;
  const ball = () => {
    if (k > 0 && k < 1) for (let i = 1; i < 6; i++) {                 // its streak
      const q = Math.max(0, k - i * 0.07);
      K.dither(r, K.lerp(186, 262, q) - 3, K.lerp(170, 118, q) - 36 * Math.sin(q * Math.PI / 2) - 8, 7, 7, C.WHITE);
    }
    K.ball(r, bx, by, k < 0.6 ? 2 : 1, t * (k > 0 && gone < 0.6 ? 18 : 0), { z: Math.round(z), shadow: C.G0 });
  };
  if (goal) ball();
  // the keeper goes the right way, too late
  const d = K.ease(t, KICK + 0.2, HIT + 0.1), up = Math.sin(K.ramp(t, KICK + 0.2, HIT + 0.45) * Math.PI) * 13;
  if (d > 0) K.actor(r, KEEPER, 'tackle', 'left', K.lerp(196, 226, d), 126 - up, 2, t, { shadow: -1, f: 1 });
  else K.actor(r, KEEPER, 'idle', 'down', 196 + K.frame(t, 3, 2) * 2, 126, 2, t, { shadow: C.G0 });
  if (!goal) ball();
  // him
  const run = K.ramp(t, -0.2, KICK - 0.12), x = K.lerp(96, 164, run), y = K.lerp(206, 182, run);
  if (t < KICK - 0.12) { K.actor(r, PRO, 'run', 'up', x, y, 3, t, { shadow: C.G0 }); number(r, ctx, x, y - 29, 2, K); }
  else if (t < HIT + 0.35) {
    K.actor(r, PRO, 'kick', 'up', x, y, 3, t, { shadow: C.G0, f: t < KICK ? 0 : 1 }); number(r, ctx, x, y - 29, 2, K);
  } else K.actor(r, PRO, 'cele', 'down', x, y - Math.abs(Math.sin((t - HIT) * 7)) * 7, 3, t, { shadow: C.G0 });
}

// The net pushed out around (hx, hy): a mesh of its own over the goal's.
function bulge(r, hx, hy, push, K) {
  const at = (x, y) => {
    const q = Math.max(0, 1 - (x * x + y * y) / 700) * push;           // (never outside the posts and the bar)
    return [Math.min(283, Math.round(hx + x * (1 + q * 0.7))), Math.max(60, Math.round(hy + y * (1 + q * 0.7) + q * 3))];
  };
  for (let y = -24; y < 24; y += 6) for (let x = -24; x < 24; x += 6) {
    if (x * x + y * y > 640) continue;
    const [a, b] = at(x, y), [c, d] = at(x + 6, y), [e, f] = at(x, y + 6);
    K.rect(r, a, b, c - a + 1, 1, C.CHALK); K.rect(r, c, Math.min(b, d), 1, Math.abs(d - b) + 1, C.CHALK);
    K.rect(r, a, b, 1, f - b + 1, C.CHALK); K.rect(r, Math.min(a, e), f, Math.abs(e - a) + 1, 1, C.CHALK);
  }
}

// The corner flag, the wall of supporters, the arms out.
function corner(r, t, ctx, K) {
  K.rect(r, 0, 0, 400, 118, C.NIGHT);
  K.crowd(r, 0, 14 - 3 * K.frame(t, 7, 2), 400, 4, t, { s: 2, fps: 8 });
  K.flashes(r, t, 10, 24, 380, 80, { n: 16 });
  const nm = ctx.pro ? `${ctx.pro.num} ${ctx.pro.sur}` : ctx.name, w = Math.max(nm.length * 6, 60) + 20;
  K.rect(r, 200 - w / 2 - 2, 24, w + 4, 40, C.INK); K.rect(r, 200 - w / 2, 26, w, 36, C.SLATE); K.rect(r, 200 - w / 2 + 1, 27, w - 2, 34, C.INK);     // the scoreboard
  if (K.frame(t, 4, 4) < 3) K.textC(r, 'GOAL', 200, 30, C.YELLOW, 2);
  K.textC(r, nm, 200, 49, C.ORANGE);
  K.rect(r, 0, 112, 400, 18, C.INK); K.rect(r, 0, 113, 400, 15, ctx.kit.shirt);
  for (let i = 0; i < 5; i++) K.textC(r, ctx.name, i * 116 - 32, 117, K.contrast(ctx.kit.shirt));
  K.pitch(r, 130, 225);
  for (let j = 0; j < 60; j++) K.rect(r, 352 - j * 0.9, 138 + j, 3, 1, C.CHALK);                 // the two lines meet at the flag
  K.rect(r, 0, 138, 354, 2, C.CHALK);
  K.rect(r, 351, 96, 4, 45, C.INK); K.rect(r, 352, 97, 2, 43, C.CREAM);
  const wave = K.frame(t, 6, 2);
  for (let i = 0; i < 9; i++) K.rect(r, 354 + i * 2, 97 + ((i + wave) >> 2 & 1), 2, 13 - i, i & 1 ? C.RED : C.SALMON);
  // the team-mates come from behind, and up he goes
  const n = ctx._cast ? ctx._cast.length - MATE : 0, at = [[-21, 4], [21, 4], [-62, -4], [62, -4]];
  const k0 = K.ease(t, -0.5, 1.15), px = K.lerp(40, 226, k0), py = K.lerp(156, 176, k0);
  const lift = n > 1 ? 32 * K.ease(t, 1.45, 1.75) : 0, hop = Math.abs(Math.sin(t * 7));
  const mate = i => {
    const a = 1.0 + (i ^ 1) * 0.16, k = K.ramp(t, a - 1.1, a), x = K.lerp(-60 - i * 34, 226 + at[i][0] * (i < 2 && !lift ? 1.8 : 1), k), y = 176 + at[i][1];
    if (k < 1) K.actor(r, MATE + i, 'run', 'right', x, y, 3, t + i * 0.3, { shadow: C.G0 });
    else K.actor(r, MATE + i, 'cele', 'down', x, y - (i < 2 && lift ? hop * 3 : Math.abs(Math.sin(t * 8 + i * 1.3)) * 7), 3, t + i * 0.2, { shadow: C.G0 });
  };
  for (let i = 2; i < Math.min(4, n); i++) mate(i);
  const him = () => {
    if (t >= 1.15) { K.actor(r, PRO, 'cele', 'down', px, py - lift - hop * (lift ? 3 : 9), 3, t, { shadow: lift ? -1 : C.G0 }); return; }
    const tilt = Math.round(Math.sin(t * 9));                         // an aeroplane
    K.actor(r, PRO, 'run', 'down', px, py, 3, t, { shadow: C.G0 });
    for (const m of [-1, 1]) {
      const y = py - 28 + m * tilt * 3, box = (a, b, w, h, c) => K.rect(r, m > 0 ? px + a : px - a - w, y + b, w, h, c);
      box(12, -3, 27, 12, C.INK); box(12, 0, 9, 6, ctx.kit.shirt); box(21, 0, 15, 6, ctx.lead.skin);
    }
  };
  if (lift) him();                                                    // on their shoulders: behind the two
  for (let i = 0; i < Math.min(2, n); i++) mate(i);
  if (!lift) him();
  K.confetti(r, t - 0.4, { n: 70, tints: [ctx.kit.shirt, ctx.kit.trim, C.YELLOW], y1: 180 });
}

// Home: the same goal on the TV, and nobody is sitting down.
const UP = 0.75;
function home(r, t, ctx, K) {
  K.rect(r, 0, 0, 400, 148, C.BROWN1);                                 // the wallpaper, the skirting, the carpet
  for (let x = 4; x < 400; x += 16) K.rect(r, x, 0, 3, 142, C.BROWN0);
  K.rect(r, 0, 142, 400, 6, C.TAN); K.rect(r, 0, 148, 400, 77, C.MAROON); K.rect(r, 0, 148, 400, 1, C.INK);
  K.dither(r, 0, 149, 400, 8, C.BROWN0);
  K.window(r, 172, 38, 54, 50, t, { lights: false });
  for (const x of [162, 222]) { K.rect(r, x, 32, 14, 66, C.INK); K.rect(r, x + 1, 33, 12, 64, C.PURPLE); K.rect(r, x + 5, 33, 2, 64, C.NAVY); }
  K.rect(r, 158, 30, 82, 3, C.TAN);
  K.rect(r, 252, 44, 40, 42, C.INK); K.rect(r, 253, 45, 38, 40, C.YELLOW); K.rect(r, 256, 48, 32, 34, C.PALE);   // him, framed
  K.bust(r, PRO, 'down', 272, 82, 2);
  K.glow(r, 372, 82, 34, C.TAN);                                      // the lamp
  K.rect(r, 370, 92, 4, 66, C.INK); K.rect(r, 371, 92, 2, 65, C.TAN); K.rect(r, 362, 156, 20, 4, C.INK);
  for (let i = 0; i < 18; i++) K.rect(r, 364 - (i >> 1), 74 + i, 16 + (i >> 1) * 2, 1, C.CREAM);
  K.rect(r, 20, 150, 128, 24, C.INK); K.rect(r, 21, 151, 126, 21, C.BROWN1); K.rect(r, 21, 151, 126, 2, C.TAN); K.rect(r, 84, 156, 2, 13, C.INK);
  K.tv(r, 84, 152, 3, t, { inside: (q, x, y, w, h) => replay(q, x, y, w, h, t, ctx, K) });
  K.sofa(r, 296, 176, 2, C.BLUE);
  const up = t >= UP, k = K.ramp(t, UP, UP + 0.25);
  if (!up) K.actor(r, MUM, 'sit', 'left', 282, 172, 3, t, { shadow: -1 });
  else {
    const hop = k < 1 ? k * 8 : Math.abs(Math.sin((t - UP) * 7)) * 8;
    K.actor(r, MUM, 'cele', k < 1 ? 'left' : 'down', K.lerp(282, 236, k), 180 - hop, 3, t, { shadow: C.BROWN0 });
    const f = K.ramp(t, UP, UP + 0.7), mx = K.lerp(208, 192, f), my = 150 - Math.sin(f * Math.PI) * 50 + f * 34;    // there goes the tea
    if (f < 1) { K.rect(r, mx - 1, my - 1, 9, 9, C.INK); K.rect(r, mx, my, 7, 7, C.CHALK); K.rect(r, mx + 8, my + 1, 2, 4, C.CHALK); }
    else { K.rect(r, 191, 181, 9, 6, C.INK); K.rect(r, 192, 182, 7, 4, C.CHALK); }
    for (let i = 0; i < 5; i++) if (f > 0 && f < 1) K.rect(r, mx + 4 + i * 4 * f, my - 5 - K.hash(i, 3) % 8, 2, 2, C.TAN);
  }
}
function replay(r, x, y, w, h, t, ctx, K) {                              // x, y, w, h: the screen (102 x 57)
  if (t < 1.5) {
    const k = K.ramp(t, 0.15, 0.6), hit = t >= 0.6;
    K.rect(r, x, y, w, h, C.G3); K.crowd(r, x, y, w, 1, t, { fps: 7 }); K.rect(r, x, y + 16, w, 2, ctx.kit.shirt);
    K.goal(r, x + 58, y + 46, 72, 34, { hit: [x + 80, y + 24, hit ? 0.4 : 0] });
    K.actor(r, KEEPER, k > 0.4 ? 'tackle' : 'idle', k > 0.4 ? 'left' : 'down', x + 56 + 10 * k, y + 47, 1, t, { shadow: -1, f: 1 });
    K.actor(r, PRO, hit ? 'cele' : 'kick', hit ? 'down' : 'up', x + 24, y + 55, 1, t, { shadow: C.G1, f: hit ? undefined : k > 0 ? 1 : 0 });
    K.ball(r, K.lerp(x + 31, x + 80, k), K.lerp(y + 53, y + 28, k), 1, t * 12, { shadow: -1 });
  } else {
    K.rect(r, x, y, w, h, C.NAVY); K.crowd(r, x, y, w, 3, t, { fps: 7 });
    K.bust(r, PRO, 'down', x + (w >> 1), y + h - 9, 3);
    K.rect(r, x, y + h - 11, w, 11, C.YELLOW); if (K.frame(t, 3, 4) < 3) K.textC(r, 'GOAL', x + (w >> 1), y + h - 9, C.NIGHT);
  }
}
