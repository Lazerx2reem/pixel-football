// Career story: TROPHY. The cup or the league is won: the trophy is handed over on the podium, goes
// up over the captain's head, and the ground sings. In a manager's career his players throw him in
// the air. The kit: scenes.js.
import { C } from '../palette.js';
import { SCENE } from './story_defs.js';

const LIFT = 3.3, PARTY = 6.8;          // when the lift and the last shot come
const LEAD = 0, BOSS = 5, GIVER = 6;    // the cast: who lifts it, four mates (1..4), the boss, the man with the trophy

// What makes the cup and the league look different.
const CUP = { kind: 0, ribbon: [C.YELLOW, C.RED], board: C.MAROON, ink: C.YELLOW, ray: C.RUST, sign: 'CUP WINNERS' };
const LEAGUE = { kind: 1, ribbon: [C.WHITE, C.SKY], board: C.BLUE, ink: C.WHITE, ray: C.BLUE, sign: 'CHAMPIONS' };
const styleOf = ctx => (ctx.a[0] === 1 ? LEAGUE : CUP);

export default {
  id: SCENE.TROPHY, len: 10.5,
  cast(ctx, K) {
    const field = ctx.mates.filter(m => !m.gk), gk = ctx.mates.find(m => m.gk);
    const spare = [ctx.chair, ctx.agent, ctx.boss, ctx.chair, ctx.agent];
    const team = ctx.pro ? [{ look: ctx.lead }].concat(field) : field.slice();
    while (team.length < 4) team.push({ look: spare[team.length].look });
    const out = team.slice(0, 4).map(m => K.player(ctx, m.look));
    out.push(K.player(ctx, (gk || spare[4]).look, true));
    out.push(K.suit(ctx.boss.look, { tie: ctx.kit.shirt === C.WHITE ? C.NAVY : ctx.kit.shirt }));
    out.push(K.suit(ctx.agent.look, { jacket: C.STEEL, jacketD: C.SLATE, legs: C.STEEL, tie: styleOf(ctx).board }));
    return out;
  },
  draw(r, t, ctx, K) {
    const S = styleOf(ctx);
    if (t < LIFT) podium(r, t, ctx, K, S);
    else if (t < PARTY) lift(r, t - LIFT, ctx, K, S);
    else party(r, t - PARTY, ctx, K, S);
    K.cut(r, t, LIFT); K.cut(r, t, PARTY);
    K.fade(r, 1 - K.ramp(t, 0, 0.3));
    K.letterbox(r);
    if (t >= LIFT) {
      K.caption(r, S.kind ? [`${ctx.name} ARE CHAMPIONS!`, 'TOP OF THE LEAGUE. NOBODY ABOVE.']
        : [`${ctx.name} WIN THE CUP!`, 'THE CUP IS COMING HOME.'], t, LIFT + 1, undefined, { tint: C.YELLOW });
    }
  },
};

// The one who lifts it: the pro, else the first of the manager's players on the pitch.
const lead = ctx => (ctx.pro ? ctx.lead : (ctx.mates.find(m => !m.gk) || ctx.chair).look);
const second = k => (k.trim === k.shirt ? k.shorts : k.trim);

// The stand at night, from y 40 down to the grass at 132.
function stand(r, t, ctx, K, S, wild) {
  K.sky(r, 0, 60, t, { stars: 40 });
  for (const x of [30, 370]) K.tower(r, x, 76, 1, { glow: 20 });
  K.rect(r, 0, 58, 400, 74, C.INK);
  K.crowd(r, 0, 58, 400, 4, t, { fps: wild ? 7 : 4 });
  for (let i = 0; i < 100; i++) {                                       // scarves in the club's colours
    const y = 62 + K.hash(i, 12) % 54 - K.frame(t + K.rnd(i, 13), wild ? 6 : 3, 2) * 2;
    K.rect(r, K.hash(i, 11) % 396, y, 8, 2, i & 1 ? ctx.kit.shirt : second(ctx.kit));
  }
  for (let i = 0; i < 4; i++) flag(r, [62, 134, 252, 322][i], 110, 1, t + i * 0.4, ctx, K, i & 1);
  K.rect(r, 0, 120, 400, 13, C.INK); K.rect(r, 0, 121, 400, 11, S.board);
  for (let i = 0; i < 5; i++) K.textC(r, S.sign, 40 + i * 80, 123, S.ink);
  K.pitch(r, 133, 225);
}

// A flag of the club on its pole, the foot of the pole at (x, y); it waves in four steps.
function flag(r, x, y, s, t, ctx, K, flip) {
  const wave = [0, 1, 2, 1], a = flip ? second(ctx.kit) : ctx.kit.shirt, b = flip ? ctx.kit.shirt : second(ctx.kit);
  const P = (gx, gy, w, h, tint) => K.rect(r, x + gx * s, y + gy * s, w * s, h * s, tint);
  P(-1, -41, 3, 41, C.INK); P(0, -40, 1, 40, C.SILVER);
  for (let i = 0; i < 8; i++) {
    const v = wave[(i + 40 - K.frame(t, 7, 4)) % 4];
    P(2 + i * 4, -41 + v, 4, 22, C.INK); P(2 + i * 4, -40 + v, 4, 20, a); P(2 + i * 4, -34 + v, 4, 8, b);
  }
  P(34, -40, 1, 20, C.INK);
}

// He holds the trophy over his head: feet at (x, y), he at scale s, the trophy at scale ts.
function aloft(r, sheet, x, y, s, ts, t, ctx, K, S, look, dy) {
  K.actor(r, sheet, 'cele', 'down', x, y, s, t, { shadow: -1, f: 0 });
  K.trophy(r, S.kind, x, y - 21 * s + dy, ts, t);
  for (const a of [-7, 5]) { K.rect(r, x + (a - 1) * s, y - 24 * s + dy, 4 * s, 6 * s - dy, C.INK); K.rect(r, x + a * s, y - 23 * s + dy, 2 * s, 6 * s - dy, look.skin); }
}

// Rays of light fanning up from (x, y) to the top of the picture.
function rays(r, x, y, t, tint, K) {
  for (let i = 0; i < 6; i++) {
    const a = 0.32 + i * 0.5 + Math.sin(t * 0.8) * 0.1, p = 1 / Math.tan(a + 0.11), q = 1 / Math.tan(a - 0.11);
    for (let j = 2; j < y - 16; j += 3) {
      const x0 = Math.max(0, x + j * p), x1 = Math.min(400, x + j * q);
      if (x1 > x0) K.dither(r, x0, y - j, x1 - x0, 3, tint);
    }
  }
}

function podium(r, t, ctx, K, S) {
  stand(r, t, ctx, K, S, t > 2.4);
  K.rect(r, 29, 151, 342, 36, C.INK);                                   // the stage
  K.rect(r, 30, 152, 340, 7, C.CHALK); K.rect(r, 30, 152, 340, 1, C.WHITE); K.rect(r, 30, 159, 340, 27, S.board);
  for (let i = 0; i < 17; i++) K.rect(r, 30 + i * 20, 159, 10, 3, S.ribbon[i & 1]);
  K.textC(r, S.sign, 200, 165, S.ink, 2);
  K.badge(r, ctx, 60, 158, 1); K.badge(r, ctx, 315, 158, 1);
  const give = K.ease(t, 1.7, 2.3), got = t >= 2.3;
  const glad = t > 2.4 ? 'cele' : 'idle', o = { shadow: C.PALE };
  for (let i = 0; i < 4; i++) K.actor(r, 4 - i, glad, t > 2.4 ? 'down' : 'right', 54 + i * 37, 156, 3, t, o);
  K.actor(r, BOSS, glad, t > 2.4 ? 'down' : 'left', 334, 156, 3, t, o);
  const gx = K.lerp(298, 268, K.ease(t, 0.2, 1.5));
  K.actor(r, GIVER, got ? 'idle' : 'reach', 'left', gx, 156, 3, t, o);
  K.actor(r, LEAD, t > 1.4 ? 'reach' : 'idle', 'right', 204, 156, 3, t, o);
  K.trophy(r, S.kind, K.lerp(gx - 28, 234, give), 137, 2, t);
  K.flashes(r, t - 1.6, 6, 62, 388, 54, { n: 22 });
}

function lift(r, t, ctx, K, S) {
  K.rect(r, 0, 0, 400, 225, C.INK);
  K.sky(r, 0, 120, t, { stars: 50, glow: true });
  for (const x of [48, 352]) K.tower(r, x, 122, 2, { glow: 30 });
  if (t > 0.8) rays(r, 200, 124, t, S.ray, K);
  K.crowd(r, 0, 112, 400, 3, t, { s: 2, fps: 7 });
  K.dither(r, 0, 112, 400, 77, C.NIGHT);
  const up = K.ease(t, 0.35, 0.8), high = up >= 1, foot = K.lerp(244, 117, up);
  K.flashes(r, t - 0.6, 8, 100, 384, 80, { n: 26 });
  const pose = high ? 'cele' : 'idle';
  for (const [i, x] of [[4, 40], [3, 360], [2, 108]]) K.actor(r, i, pose, 'down', x, 214, 4, t, { shadow: -1 });
  K.actor(r, ctx.pro ? 1 : BOSS, pose, 'down', 292, 214, 4, t, { shadow: -1 });
  if (foot < 141) aloft(r, LEAD, 200, 222, 5, 4, t, ctx, K, S, lead(ctx), high ? -K.frame(t, 4, 2) * 2 : foot - 117);
  else {
    K.actor(r, LEAD, 'stand', 'down', 200, 222, 5, t, { shadow: -1 });
    K.trophy(r, S.kind, 200, foot, 4, t);
  }
  K.confetti(r, t - 0.7, { n: 130, tints: [ctx.kit.shirt, second(ctx.kit), S.ribbon[0], S.ribbon[1]] });
}

function party(r, t, ctx, K, S) {
  stand(r, t, ctx, K, S, true);
  K.flashes(r, t, 6, 62, 388, 54, { n: 20 });
  const jump = i => [0, 3, 5, 3][K.frame(t + i * 0.17, 9, 4)];
  const man = (i, x, y) => {
    K.rect(r, x - 15, y - 1, 30, 3, C.G1);
    K.actor(r, i, 'cele', 'down', x, y - jump(i), 3, t, { shadow: -1 });
  };
  if (ctx.pro) {                                                        // up on their shoulders with it
    aloft(r, LEAD, 200, 154, 3, 2, t, ctx, K, S, ctx.lead, 0);
    flag(r, 24, 182, 2, t, ctx, K, 0);
    man(3, 124, 184); man(BOSS, 280, 184); man(4, 334, 184);
    man(1, 178, 184); man(2, 222, 184);
  } else {                                                              // the manager goes up, and up again
    const k = (t % 1.1) / 1.1;
    K.actor(r, BOSS, 'cele', 'down', 200, 146 - Math.round(4 * k * (1 - k) * 44), 3, t, { shadow: -1 });
    man(3, 156, 178); man(4, 244, 178); man(1, 178, 184); man(2, 222, 184);
    flag(r, 24, 182, 2, t, ctx, K, 0);
    K.rect(r, 301, 183, 30, 3, C.G1);
    aloft(r, LEAD, 316, 184, 3, 2, t, ctx, K, S, lead(ctx), 0);
  }
  K.confetti(r, t + 3, { n: 170, tints: [ctx.kit.shirt, second(ctx.kit), S.ribbon[0], S.ribbon[1]] });
}
