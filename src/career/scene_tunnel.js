// Career story: TUNNEL. Before a cup final: the two teams wait side by side in the tunnel, the two
// at the front look each other in the eye, and they walk out to the cup. The kit: scenes.js.
import { C } from '../palette.js';
import { GK_KITS } from './data.js';
import { SCENE, TEXT } from './story_defs.js';

const STARE = 3.4, OUT = 6;             // when the two faces come; when they walk out
const LEAD = 0, OURS = 1, THEIRS = 5;   // the cast: the one at the front, four of his, five of theirs

export default {
  id: SCENE.TUNNEL, len: 10,
  cast(ctx, K) {
    const us = squad(ctx.mates, ctx, 4), them = squad(rivals(ctx), ctx, 4), kit = away(ctx);
    const [gkKit, gkThem] = GK_KITS.filter(g => g.fam !== ctx.kit.fam && g.fam !== kit.fam);   // as in a match: four kits, four colours
    const out = [ctx.pro ? K.player(ctx, ctx.lead) : K.coat(ctx.lead, { tie: ctx.kit.shirt })];
    for (const m of us) out.push(K.player({ kit: ctx.kit, gkKit }, m.look, m.gk));
    for (const m of them) out.push(K.player({ kit, gkKit: gkThem }, m.look, m.gk));
    if (!ctx.pro) out.push(K.suit((ctx.chair.look === ctx.lead ? ctx.agent : ctx.chair).look, { jacket: C.STEEL, jacketD: C.SLATE, legs: C.STEEL, tie: kit.shirt }));    // their manager
    return out;
  },
  draw(r, t, ctx, K) {
    if (t < STARE) waiting(r, t, ctx, K);
    else if (t < OUT) stare(r, t - STARE, ctx, K);
    else walk(r, t - OUT, ctx, K);
    K.cut(r, t, STARE); K.cut(r, t, OUT);
    K.fade(r, 1 - K.ramp(t, 0, 0.3));
    K.letterbox(r);
    if (t < STARE) K.caption(r, 'THE CUP FINAL.', t, 0.5, STARE - 0.1);
    else if (t < OUT) K.caption(r, 'ONLY ONE TEAM CAN LIFT IT.', t, STARE + 0.4, OUT - 0.1);
    else K.caption(r, versus(ctx), t, OUT + 0.7, undefined, { tint: C.YELLOW });
  },
};

function versus(ctx) {
  if (ctx.to.id === ctx.id) return 'OUT INTO THE LIGHTS.';                // no other club is known
  const s = `${ctx.name} V ${ctx.to.name}`;
  return s.length <= TEXT.CAPTION ? s : `${ctx.code} V ${ctx.to.code}`;
}
// Their shirts: the change kit when the two clubs' colours are alike.
function away(ctx) { return ctx.to.kit.fam === ctx.kit.fam ? ctx.to.alt : ctx.to.kit; }
function rivals(ctx) { return ctx.opp && ctx.opp.id === ctx.to.id ? ctx.opp.mates : []; }
// n people of a list, the keeper last; short lists are filled up with faces the career knows.
function squad(list, ctx, n) {
  const field = list.filter(m => !m.gk).slice(0, n - 1), gk = list.find(m => m.gk);
  const spare = [ctx.chair.look, ctx.agent.look, ctx.boss.look, ctx.lead];
  while (field.length < n - 1) field.push({ look: spare[field.length], gk: false });
  field.push(gk || { look: spare[3], gk: true });
  return field;
}
// Who leads the other line: their first player, or their manager beside ours.
const front = ctx => (ctx.pro ? THEIRS : THEIRS + 4);

function waiting(r, t, ctx, K) {
  K.rect(r, 0, 0, 400, 140, C.NAVY);                                    // the wall
  for (let j = 0; j < 7; j++) {                                         // its blocks
    K.rect(r, 0, 36 + j * 14, 400, 1, C.NIGHT);
    for (let i = 0; i < 11; i++) K.rect(r, i * 38 + (j & 1) * 19, 36 + j * 14, 1, 14, C.NIGHT);
  }
  K.rect(r, 0, 0, 400, 30, C.INK); K.rect(r, 0, 29, 400, 2, C.SLATE);    // the roof and its lamps, one of them tired
  for (let i = 0; i < 4; i++) {
    const lit = i !== 1 || K.hash(K.frame(t, 9, 60), 3) % 5 > 0, x = 24 + i * 84;
    K.rect(r, x, 25, 48, 5, C.INK); K.rect(r, x + 1, 26, 46, 3, lit ? C.CREAM : C.STEEL);
    if (lit) K.beam(r, x + 24, 31, 50, x + 24, 47, 76, C.SLATE);
  }
  K.rect(r, 0, 102, 400, 5, ctx.kit.shirt); K.rect(r, 0, 107, 400, 1, C.INK);
  K.badge(r, ctx, 76, 36, 2); K.badge(r, ctx.to, 214, 36, 2);
  for (let i = 0; i < 9; i++) for (const m of [-1, 1]) K.rect(r, 168 + m * (9 - i), 50 + i * 3, 5, 3, C.WHITE);   // V: the font's own reads as a U this big
  K.rect(r, 0, 138, 400, 87, C.SLATE); K.rect(r, 0, 136, 400, 3, C.INK);
  // the way out: the grass, the stand and the light that falls in
  K.rect(r, 356, 0, 44, 225, C.INK);
  K.crowd(r, 362, 34, 38, 6, t, { fps: 7 });
  K.rect(r, 362, 18, 38, 18, C.NIGHT); K.rect(r, 362, 128, 38, 97, C.G3); K.rect(r, 362, 128, 38, 3, C.CHALK);
  K.dither(r, 362, 18, 8, 171, C.WHITE);
  K.rect(r, 358, 18, 4, 171, C.CHALK);
  for (let j = 0; j < 50; j += 2) K.dither(r, 356 - 40 - j * 2.4, 139 + j, 40 + j * 2.4, 2, C.PALE);
  K.flashes(r, t, 364, 40, 34, 80, { n: 5 });
  // theirs along the wall, ours nearer
  for (let i = 0; i < 5; i++) {
    if (i === 4 && ctx.pro) continue;
    const at = ctx.pro ? i : (i + 1) % 5;
    K.actor(r, THEIRS + i, 'idle', 'right', 334 - at * 58, 152, 3, t, { shadow: C.NAVY });
  }
  for (let i = 3; i >= 0; i--) K.actor(r, OURS + i, 'idle', 'right', 246 - i * 58, 184, 3, t + i, { shadow: C.NAVY });
  const hop = t > 0.8 ? [0, 2, 5, 6, 5, 2][K.frame(t - 0.8, 13, 6)] : 0;                // on his toes
  K.actor(r, LEAD, ctx.pro ? 'stand' : 'idle', 'right', 304, 184 - (ctx.pro ? hop : 0), 3, t, { shadow: -1 });
  K.rect(r, 292, 184, 24, 2, C.NAVY);
}

function stare(r, t, ctx, K) {
  K.tunnel(r, 146, 40, 108, 104, t, { inside(q) {                       // between them, in the light: the cup
    K.sky(q, 18, 60, t, { stars: 10 });
    K.crowd(q, 146, 56, 108, 3, t, { fps: 7 });
    K.rect(q, 146, 104, 108, 44, C.G3); K.rect(q, 146, 104, 108, 2, C.CHALK);
    K.glow(q, 200, 90, 34, C.CREAM);
    plinth(q, 200, 140, 24, 24, K);
    K.trophy(q, 0, 200, 116, 2, t);
  } });
  const near = K.lerp(0, 10, K.ease(t, 0, 2.6)), b = K.frame(t, 1.6, 2);   // closer and closer; a breath
  K.bust(r, front(ctx), 'left', 312 - near, 189 + (1 - b) * 2, 9);
  K.bust(r, LEAD, 'right', 88 + near, 189 + b * 2, 9);
}

function plinth(r, x, y, w, h, K) {
  K.rect(r, x - w / 2 - 1, y - h - 1, w + 2, h + 2, C.INK);
  K.rect(r, x - w / 2, y - h, w, h, C.CHALK); K.rect(r, x - w / 2, y - h, w, 3, C.WHITE);
  K.rect(r, x + w / 2 - 4, y - h + 3, 4, h - 3, C.PALE);
}

function ground(r, t, ctx, K) {
  const them = away(ctx);
  K.sky(r, 0, 76, t, { stars: 40 });
  for (const x of [48, 352]) K.tower(r, x, 78, 1, { glow: 22 });
  K.rect(r, 0, 60, 400, 72, C.INK);
  K.crowd(r, 0, 60, 400, 4, t, { fps: 7 });
  for (let i = 0; i < 90; i++) {                                        // scarves: their half and ours
    const x = K.hash(i, 11) % 396, y = 64 + K.hash(i, 12) % 54, k = x < 200 ? ctx.kit : them;
    K.rect(r, x, y - K.frame(t + K.rnd(i, 13), 4, 2) * 2, 8, 2, i & 1 ? k.shirt : k.trim === k.shirt ? k.shorts : k.trim);
  }
  K.flashes(r, t, 6, 62, 388, 54, { n: 16 });
  K.rect(r, 0, 122, 400, 12, C.INK); K.rect(r, 0, 123, 400, 10, C.NAVY);
  for (let i = 0; i < 5; i++) K.textC(r, 'CUP FINAL', 40 + i * 80, 124, i & 1 ? C.WHITE : C.YELLOW);
  K.pitch(r, 134, 225, { line: 142 });
  K.rect(r, 168, 150, 64, 75, C.MAROON); K.rect(r, 168, 150, 64, 1, C.RED);   // the carpet to the cup
  for (let j = 0; j < 75; j += 2) { K.rect(r, 168 - j * 0.5, 150 + j, j * 0.5, 2, C.MAROON); K.rect(r, 232, 150 + j, j * 0.5, 2, C.MAROON); }
  K.glow(r, 200, 112, 30, C.CREAM);
  plinth(r, 200, 156, 24, 20, K);
  K.trophy(r, 0, 200, 136, 2, t);
}

function walk(r, t, ctx, K) {
  const k = K.ease(t, 0.2, 2.6);                                        // the mouth opens until it is the whole view
  if (k < 1) {
    const x = K.lerp(118, -8, k), y = K.lerp(56, -8, k);
    K.tunnel(r, x, y, 400 - 2 * x, K.lerp(156, 236, k) - y, t, { inside(q) {
      ground(q, t, ctx, K);
      if (t < 0.9) K.dither(q, x, y, 400 - 2 * x, 160, C.WHITE);        // the glare, until the eyes are used to it
    } });
  } else ground(r, t, ctx, K);
  // from behind: the two at the front, then the lines, nearer and larger; they stop before the cup
  const go = K.ease(t, 0, 3.1), pose = t < 3.1 ? 'run' : 'idle', sh = k < 0.6 ? C.NAVY : C.G1;
  const two = (a, b, dx, y, s, p) => {
    K.actor(r, a, pose, 'up', 200 - dx, y, s, t + p, { shadow: sh, fps: 5 });
    K.actor(r, b, pose, 'up', 200 + dx, y, s, t + p + 0.1, { shadow: sh, fps: 5 });
  };
  const them = i => THEIRS + (ctx.pro ? i : i - 1);
  two(LEAD, front(ctx), 60, K.lerp(188, 180, go), 3, 0);
  two(OURS, them(1), 108, K.lerp(210, 202, go), 4, 0.35);
  two(OURS + 1, them(2), 166, K.lerp(244, 232, go), 5, 0.7);
}
