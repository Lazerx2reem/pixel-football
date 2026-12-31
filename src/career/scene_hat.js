// Career story: HAT. A pro's first hat-trick: three goals seen from behind the net, the dressing
// room with the match ball in his hands, and what the team wrote on it. The kit: scenes.js.
import { C } from '../palette.js';
import { SCENE } from './story_defs.js';

const GAP = 1.1, ROOM = 3 * GAP + 0.35, CLOSE = 6.7;      // a goal each; the dressing room; the ball
const SAID = ROOM + 1.1;                                   // the first caption is read across the cut
const PRO = 0, KEEPER = 1, MATE = 2;                       // the cast (MATE and on: the team-mates)

export default {
  id: SCENE.HAT, len: 10.3,
  cast(ctx, K) {
    const out = [
      K.player(ctx, ctx.lead),
      K.player(ctx.to.gkKit.fam !== ctx.kit.fam ? ctx.to : ctx, ctx.boss.look, true),    // (never in his colours)
    ];
    for (const m of ctx.mates) if (!m.gk && out.length < 6) out.push(K.player(ctx, m.look));
    return out;
  },
  draw(r, t, ctx, K) {
    const n = Math.max(3, Math.min(99, ctx.a[1]));
    if (t < ROOM) goals(r, t, n, ctx, K);
    else if (t < CLOSE) room(r, t - ROOM, ctx, K);
    else signed(r, t - CLOSE, ctx, K);
    K.cut(r, t, GAP, 0.14); K.cut(r, t, 2 * GAP, 0.14); K.cut(r, t, ROOM); K.cut(r, t, CLOSE);
    K.fade(r, 1 - K.ramp(t, 0, 0.2));
    K.letterbox(r);
    const against = ctx.to.id !== ctx.club ? ` AGAINST ${ctx.to.name}` : '';
    if (t < SAID) K.caption(r, n > 3 ? `HAT-TRICK! ${n} GOALS${against}` : `A HAT-TRICK${against}`, t, SAID - 2.2, SAID, { tint: C.YELLOW });
    else if (t < CLOSE) K.caption(r, 'THE MATCH BALL IS HIS.', t, SAID + 0.1, CLOSE - 0.1);
    else K.caption(r, 'NOBODY OWNS UP TO THE MOUSTACHE.', t, CLOSE + 1.75);
  },
};

// ---- the goals: the camera stands behind the net ---------------------------------------------------
// each: he shoots from (x, y); the ball ends at (hx, hy); the keeper goes to kx
const GOALS = [
  { x: 120, y: 128, hx: 292, hy: 76, kx: 238, d: 'left' },
  { x: 268, y: 124, hx: 96, hy: 138, kx: 150, d: 'right' },
  { x: 214, y: 134, hx: 318, hy: 122, kx: 160, d: 'right' },
];
const BIG = {
  0: ['###', '#.#', '#.#', '#.#', '###'], 1: ['.#.', '##.', '.#.', '.#.', '###'], 2: ['###', '..#', '###', '#..', '###'],
  3: ['###', '..#', '.##', '..#', '###'], 4: ['#.#', '#.#', '###', '..#', '..#'], 5: ['###', '#..', '###', '..#', '###'],
  6: ['###', '#..', '###', '#.#', '###'], 7: ['###', '..#', '..#', '.#.', '.#.'], 8: ['###', '#.#', '###', '#.#', '###'],
  9: ['###', '#.#', '###', '..#', '###'],
};
function big(r, n, x, y, s, tint, K) {   // a figure in blocks, x its middle, with a dark edge
  const str = String(n), x0 = x - (str.length * 4 - 1) * s / 2;
  for (const e of [1, 0]) for (let q = 0; q < str.length; q++) {
    const g = BIG[str[q]];
    for (let j = 0; j < 5; j++) for (let i = 0; i < 3; i++) if (g[j][i] === '#') K.rect(r, x0 + (q * 4 + i) * s - e * 3, y + j * s - e * 3, s + e * 6, s + e * 6, e ? C.INK : tint);
  }
}

function goals(r, t, n, ctx, K) {
  const i = Math.min(2, Math.floor(t / GAP)), g = GOALS[i], u = t - i * GAP;
  const KICK = 0.22, HIT = 0.5, k = K.ramp(u, KICK, HIT), goal = u >= HIT;
  K.sky(r, 0, 40, t, { stars: 16 });
  K.rect(r, 0, 30, 400, 44, C.NIGHT);
  K.crowd(r, 0, 28 - (goal ? 2 * K.frame(t, 9, 2) : 0), 400, 3, t, { fps: goal ? 9 : 3 });
  K.rect(r, 0, 72, 400, 9, C.INK); K.rect(r, 0, 73, 400, 7, ctx.kit.shirt);
  K.pitch(r, 80, 225);
  K.rect(r, 40, 132, 320, 2, C.CHALK);
  K.rect(r, 0, 166, 400, 3, C.CHALK);
  if (goal) K.actor(r, PRO, 'cele', 'down', g.x, g.y - Math.abs(Math.sin((u - HIT) * 8)) * 6, 2, t, { shadow: C.G0 });
  else K.actor(r, PRO, 'kick', 'down', g.x, g.y, 2, t, { shadow: C.G0, f: u < KICK ? 0 : 1 });
  const d = K.ease(u, KICK + 0.05, HIT + 0.1), up = Math.sin(K.ramp(u, KICK, HIT + 0.35) * Math.PI) * 14;
  if (d > 0) K.actor(r, KEEPER, 'tackle', g.d, K.lerp(200, g.kx, d), 174 - up, 3, t, { shadow: -1, f: 1 });
  else K.actor(r, KEEPER, 'idle', 'up', 200, 172, 3, t, { shadow: C.G0 });
  // the ball comes at us, and grows
  const s = k < 0.35 ? 1 : k < 0.7 ? 2 : k < 1 ? 3 : 4;
  const push = goal ? (u < HIT + 0.12 ? 1 : 1 - 0.45 * K.ramp(u, HIT + 0.12, HIT + 0.4)) : 0;
  K.ball(r, K.lerp(g.x + 8, g.hx, k), K.lerp(g.y, g.hy, k) + 4 * s - 12 * Math.sin(k * Math.PI) + (goal ? 26 * Math.pow(K.ramp(u, HIT + 0.15, GAP + 0.2), 2) : 0), s, u < HIT + 0.1 ? t * 20 : 0, { shadow: -1 });
  net(r, g.hx, g.hy, push, K);
  if (goal) {
    const count = i < 2 ? i + 1 : 3 + Math.floor((n - 3) * K.ramp(u, 0.7, 0.95));   // 4, 5 .. run up at the end
    big(r, count, g.hx > 200 ? 74 : 326, 60, u < HIT + 0.08 ? 18 : 14, C.YELLOW, K);
  }
}
// The net between us and the pitch, pushed out around (hx, hy).
function net(r, hx, hy, push, K) {
  const at = (x, y) => {
    const dx = x - hx, dy = y - hy, q = Math.max(0, 1 - (dx * dx + dy * dy) / 3600) * push;
    return [Math.round(x + dx * q * 0.55), Math.round(y + dy * q * 0.55 + q * 5)];
  };
  for (let y = 26; y < 200; y += 14) for (let x = 14; x < 392; x += 14) {
    const [a, b] = at(x, y), [c, d] = at(x + 14, y), [e, f] = at(x, y + 14), mx = (a + c) >> 1, my = (b + f) >> 1;
    K.rect(r, a, b, mx - a, 1, C.PALE); K.rect(r, mx, d, c - mx, 1, C.PALE); if (b !== d) K.rect(r, mx, Math.min(b, d), 1, Math.abs(d - b) + 1, C.PALE);
    K.rect(r, a, b, 1, my - b, C.PALE); K.rect(r, e, my, 1, f - my, C.PALE); if (a !== e) K.rect(r, Math.min(a, e), my, Math.abs(e - a) + 1, 1, C.PALE);
  }
  K.rect(r, 0, 18, 400, 9, C.INK); K.rect(r, 0, 19, 400, 6, C.WHITE); K.rect(r, 0, 23, 400, 2, C.SILVER);       // the bar and the posts
  for (const x of [4, 386]) { K.rect(r, x - 1, 19, 11, 206, C.INK); K.rect(r, x, 19, 9, 206, C.WHITE); K.rect(r, x + 6, 25, 3, 200, C.SILVER); }
}

// ---- the dressing room -----------------------------------------------------------------------------
function room(r, t, ctx, K) {
  K.rect(r, 0, 0, 400, 150, C.STEEL);                                  // tiles, pegs, the bench
  for (let y = 24; y < 150; y += 12) K.rect(r, 0, y, 400, 1, C.SLATE);
  for (let y = 24, j = 0; y < 150; y += 12, j++) for (let x = (j & 1) * 12; x < 400; x += 24) K.rect(r, x, y, 1, 12, C.SLATE);
  K.rect(r, 0, 74, 400, 5, C.INK); K.rect(r, 0, 75, 400, 3, C.TAN);
  for (let i = 0; i < 7; i++) if (i !== 3) { K.rect(r, 31 + i * 56, 78, 3, 5, C.INK); K.shirt(r, ctx.kit, 32 + i * 56, 82, 2, { num: i === 0 ? 1 : undefined }); }
  if (ctx.a[2] >= 0 && ctx.a[3] >= 0 && ctx.to.id !== ctx.club) {      // the result, chalked up
    const s = `${ctx.code} ${ctx.a[2]} - ${ctx.a[3]} ${ctx.to.code}`, w = s.length * 12 + 20;
    K.rect(r, 200 - w / 2 - 3, 27, w + 6, 34, C.INK); K.rect(r, 200 - w / 2 - 2, 28, w + 4, 32, C.TAN); K.rect(r, 200 - w / 2, 30, w, 28, C.G1);
    K.textC(r, s, 200, 37, C.CHALK, 2);
  }
  K.rect(r, 0, 150, 400, 75, C.SLATE); K.rect(r, 0, 149, 400, 2, C.INK);
  for (let i = 0; i < 9; i++) K.rect(r, i * 50, 151, 1, 74, C.NAVY);
  K.rect(r, 0, 170, 400, 1, C.NAVY);
  K.rect(r, 0, 138, 400, 8, C.INK); K.rect(r, 0, 139, 400, 5, C.TAN);
  for (const x of [16, 130, 266, 380]) K.rect(r, x, 146, 5, 10, C.INK);
  const n = ctx._cast ? ctx._cast.length - MATE : 0;
  const hop = i => Math.abs(Math.sin(t * 6 + i * 1.4)) * 5;
  if (n > 2) K.actor(r, MATE + 2, 'cele', 'down', 82, 162 - hop(1), 3, t, { shadow: C.NAVY });
  if (n > 1) K.actor(r, MATE + 1, 'cele', 'down', 270, 164 - hop(2), 3, t, { shadow: C.NAVY });
  if (n > 3) K.actor(r, MATE + 3, 'cele', 'down', 330, 160 - hop(3), 3, t, { shadow: C.NAVY });
  // one of them signs the ball while he holds it out; then up it goes
  const k = K.ease(t, 0.1, 0.5), aloft = t >= 1.9, h = aloft ? Math.round(Math.abs(Math.sin((t - 1.9) * 6)) * 6) : 0;
  if (n > 0) {
    K.actor(r, MATE, aloft ? 'cele' : k < 1 ? 'run' : 'reach', aloft ? 'down' : 'right', K.lerp(100, 142, k), 178 - (aloft ? hop(4) : 0), 3, t, { shadow: C.NAVY });
  }
  K.actor(r, PRO, aloft ? 'cele' : 'reach', aloft ? 'down' : 'left', 208, 178 - h, 3, t, { shadow: C.NAVY, f: aloft ? 0 : undefined });
  if (aloft) K.ball(r, 208, 178 - h - 55, 3, 0, { shadow: -1 });
  else {
    K.ball(r, 180, 151, 3, 0, { shadow: -1 });
    if (n > 0 && k === 1) {
      const w = t < 1.6 ? K.frame(t, 9, 3) : 0;
      K.rect(r, 163 + w, 136 + (w & 1) * 2, 13, 5, C.INK); K.rect(r, 164 + w, 137 + (w & 1) * 2, 10, 3, C.RED);
      if (t > 0.8) K.rect(r, 176, 139, 2, 2, C.RED); if (t > 1.1) K.rect(r, 178, 137, 3, 2, C.RED); if (t > 1.4) K.rect(r, 181, 139, 3, 2, C.RED);
    }
  }
}

// ---- the ball ----------------------------------------------------------------------------------------
const X = 200, Y = 104, R = 78;          // the middle and the size of it
// Signatures: [x, y from the ball's middle, width, ink, a salt]; the last is written as we look
const SIGN = [[-30, -48, 38, C.BLUE, 1], [-68, -14, 30, C.RED, 2], [40, -10, 30, C.NIGHT, 3], [-56, 30, 32, C.NIGHT, 4], [-14, 56, 36, C.BLUE, 5], [18, -34, 34, C.PURPLE, 6], [28, 32, 34, C.RED, 7]];
function signed(r, t, ctx, K) {
  K.rect(r, 0, 0, 400, 225, C.BROWN1);                                   // on the dressing room's bench
  for (let y = 26, j = 0; y < 225; y += 42, j++) {
    K.rect(r, 0, y, 400, 2, C.INK); K.rect(r, 0, y + 2, 400, 1, C.TAN);
    for (let i = 0; i < 9; i++) K.rect(r, K.hash(i, j + 11) % 400, y + 8 + K.hash(i, j + 31) % 30, 20 + K.hash(i, 9) % 40, 1, C.BROWN0);
  }
  K.disc(r, X + 9, Y + 8, R + 2, C.BROWN0);
  K.disc(r, X, Y, R + 3, C.INK); K.disc(r, X, Y, R, C.PALE); K.disc(r, X - 3, Y - 3, R - 5, C.CHALK); K.disc(r, X - 9, Y - 9, R - 20, C.WHITE);
  const P = (a, d) => [Math.cos(a) * d, Math.sin(a) * d];
  for (let i = 0; i < 5; i++) {                                          // the seams, and a patch at the end of each
    const a = -Math.PI / 2 + i * Math.PI * 0.4, p = P(a, 46), q = P(a + Math.PI * 0.4, 46);
    seam(r, p, q, K); seam(r, p, P(a, 60), K); patch(r, a, K);
  }
  const W1 = 0.3, W2 = 0.95, SWAP = 1.15, M1 = 1.35, M2 = 2.1;                        // the last name; the moustache
  SIGN.forEach((g, i) => scribble(r, g, i < 6 ? 1 : K.ramp(t, W1, W2), K));
  if (t > M1) for (const x of [-13, 9]) K.rect(r, X + x, Y - 10, 5, 7, C.INK);
  const m = K.ramp(t, M1, M2);
  for (let i = -30; i < -30 + 61 * m; i++) {
    const a = Math.abs(i), mid = a < 24 ? 5 * Math.sin(a / 24 * Math.PI) : -(a - 24) * 1.6, th = a < 24 ? 5 + 6 * Math.sin(Math.min(1, (a + 3) / 24) * Math.PI) : 4;
    K.rect(r, X + i, Y + 8 + mid - th / 2, 1, th, C.INK);
  }
  // whose hand is it? The first is a team-mate's; the second wears a keeper's glove
  const wob = K.frame(t, 14, 3) * 2;
  const mate = ctx.mates.find(q => !q.gk), g = SIGN[6];
  if (t < SWAP) {
    const off = K.ease(t, W2, SWAP) * 170;
    hand(r, X + g[0] + g[2] * K.ramp(t, W1, W2) + off, Y + g[1] - (t > W1 && t < W2 ? wob : 0) + off * 0.8, mate ? mate.look.skin : C.SKIN, ctx.kit.shirt, C.RED, K);
  } else {
    const off = (1 - K.ease(t, SWAP, M1) + K.ease(t, M2 + 0.1, M2 + 0.45)) * 170;
    hand(r, X - 30 + 60 * m + off, Y + 8 - (m > 0 && m < 1 ? wob : 0) + off * 0.8, C.WHITE, ctx.gkKit.shirt, C.INK, K);
  }
}
function inBall(x, y) { return x * x + y * y < (R - 1) * (R - 1); }
function seam(r, p, q, K) {
  const n = Math.ceil(Math.max(Math.abs(q[0] - p[0]), Math.abs(q[1] - p[1])));
  for (let i = 0; i <= n; i++) K.rect(r, X + p[0] + (q[0] - p[0]) * i / n, Y + p[1] + (q[1] - p[1]) * i / n, 1, 1, C.PALE);
}
function patch(r, a, K) {                 // a dark five-sided patch over the edge of the ball
  const cx = Math.cos(a) * 76, cy = Math.sin(a) * 76;
  for (let y = -20; y <= 20; y++) {
    let x0 = 99, x1 = -99;
    for (let x = -20; x <= 20; x++) {
      if (!inBall(cx + x, cy + y)) continue;
      let ok = true;
      for (let i = 0; i < 5; i++) { const b = a + i * Math.PI * 0.4; if (x * Math.cos(b) + y * Math.sin(b) > 16) ok = false; }
      if (ok) { x0 = Math.min(x0, x); x1 = Math.max(x1, x); }
    }
    if (x1 >= x0) K.rect(r, X + Math.round(cx) + x0, Y + Math.round(cy) + y, x1 - x0 + 1, 1, C.NAVY);
  }
}
function scribble(r, g, k, K) {           // a big first letter, a wave, a line under it
  const [gx, gy, w, ink, q] = g, n = Math.round(w * k), f = 0.8 + K.rnd(q, 1) * 0.5;
  let last = 0;
  for (let i = 0; i < n; i++) {
    const amp = i < 9 ? 7 : 3 + 1.5 * Math.sin(i * 0.31 + q);
    const y = Math.round(Math.sin(i * (i < 9 ? 0.75 : f) + q) * amp - i * 0.08);
    const a = i ? Math.min(last, y) : y, b = i ? Math.max(last, y) : y;
    K.rect(r, X + gx + i, Y + gy + a, 2, b - a + 1, ink); last = y;
  }
  if (k > 0.8) K.rect(r, X + gx + 6, Y + gy + 9, (w - 6) * (k - 0.8) * 5, 1, ink);
}
function hand(r, x, y, skin, sleeve, ink, K) {      // the pen's tip at (x, y), the arm from the lower right
  x = Math.round(x); y = Math.round(y);
  for (let i = 0; i < 110; i += 2) K.rect(r, x + 34 + i, y + 26 + i * 0.8, 34, 34, C.INK);
  for (let i = 0; i < 110; i += 2) K.rect(r, x + 37 + i, y + 29 + i * 0.8, 28, 28, sleeve);
  for (let i = 0; i < 26; i++) K.rect(r, x + i, y + i - 1, 6, 6, C.INK);
  for (let i = 4; i < 26; i++) K.rect(r, x + i + 1, y + i, 4, 4, i < 8 ? ink : i < 11 ? C.SILVER : ink === C.INK ? C.SLATE : ink);
  K.rect(r, x + 12, y + 14, 38, 34, C.INK); K.rect(r, x + 15, y + 11, 32, 40, C.INK);
  K.rect(r, x + 15, y + 14, 32, 34, skin);
  for (let i = 0; i < 3; i++) K.rect(r, x + 12, y + 22 + i * 9, 18, 2, C.INK);      // the fingers
}
