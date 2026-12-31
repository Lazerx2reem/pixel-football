// Career story: BUS. Before the career's first played match: the team bus through the night, the
// face at the window, and the floodlit ground at the end of the road. The kit: scenes.js.
import { C } from '../palette.js';
import { SCENE } from './story_defs.js';

const CLOSE = 3.4, GROUND = 6.4;        // when the window and the ground come
const LEAD = 0;

export default {
  id: SCENE.BUS, len: 10.5,
  cast(ctx, K) {
    const out = [ctx.pro ? K.tracksuit(ctx.lead, own(ctx)) : K.coat(ctx.lead)];
    for (const m of ctx.mates) out.push(K.tracksuit(m.look, own(ctx)));
    return out;
  },
  draw(r, t, ctx, K) {
    if (t < CLOSE) journey(r, t, ctx, K);
    else if (t < GROUND) atWindow(r, t, ctx, K);
    else arrival(r, t - GROUND, ctx, K);
    K.cut(r, t, CLOSE); K.cut(r, t, GROUND);
    K.fade(r, 1 - K.ramp(t, 0, 0.3));
    K.letterbox(r);
    if (t < GROUND) K.caption(r, 'THE ROAD TO THE GROUND.', t, 0.6, CLOSE - 0.1);
    else K.caption(r, 'MATCHDAY. THE FIRST OF MANY.', t, GROUND + 0.7, undefined, { tint: C.YELLOW });
  },
};

// The club's tracksuit.
function own(ctx) { return { jacket: ctx.kit.shirt, jacketD: ctx.kit.shirtD, shirt: ctx.kit.trim, legs: C.SLATE }; }

function journey(r, t, ctx, K) {
  K.sky(r, 0, 130, t, { glow: true });
  K.disc(r, 330, 44, 11, C.CREAM); K.disc(r, 335, 41, 9, C.INK);       // the moon
  for (let i = 0; i < 14; i++) {                                       // hills, then houses, each at its own pace
    const x = ((i * 46 - t * 8) % 644 + 644) % 644 - 80, h = 16 + K.hash(i, 5) % 22;
    K.rect(r, x, 130 - h, 74, h, C.NIGHT); K.rect(r, x + 12, 125 - h, 50, 6, C.NIGHT); K.rect(r, x + 26, 122 - h, 22, 4, C.NIGHT);
  }
  for (let i = 0; i < 9; i++) {
    const x = ((i * 58 - t * 34) % 522 + 522) % 522 - 60, h = 20 + K.hash(i, 6) % 14, w = 30 + K.hash(i, 7) % 12;
    K.rect(r, x, 138 - h, w, h, C.NAVY);
    for (let j = 0; j < 6; j++) K.rect(r, x + j * 2, 137 - h - j, w - j * 4, 1, C.NAVY);
    for (let q = 0; q < 2; q++) K.rect(r, x + 6 + q * 13, 144 - h, 5, 6, (K.hash(i, 9 + q) & 1) ? C.YELLOW : C.SLATE);
  }
  K.rect(r, 0, 138, 400, 14, C.G0); K.dither(r, 0, 138, 400, 3, C.G1);
  K.road(r, 150, 75, t * 190);
  K.bus(r, K.lerp(-250, 70, K.ease(t, -1.2, 2.2)), 176, 2, t, { club: ctx, faces: [2, -1, 3, 1, -1, LEAD] });
  for (let i = 0; i < 2; i++) {                                         // lamp posts go by in front
    const x = ((i * 330 + 200 - t * 330) % 660 + 660) % 660 - 60;
    K.rect(r, x, 30, 4, 170, C.INK); K.rect(r, x + 1, 31, 1, 169, C.SLATE); K.rect(r, x - 18, 30, 22, 3, C.SLATE); K.rect(r, x - 18, 33, 12, 3, C.CREAM);
  }
}

function atWindow(r, t, ctx, K) {
  const k = ctx.kit, bump = K.frame(t, 5, 6) === 0 ? 1 : 0;
  K.rect(r, 0, 0, 400, 225, k.shirt);                                   // the side of the bus
  K.rect(r, 0, 164, 400, 4, k.shirtD); K.rect(r, 0, 172, 400, 2, k.shirtD);
  for (const x of [-116, 92, 300]) {
    K.rect(r, x - 5, 31, 194, 128, k.shirtD); K.rect(r, x - 3, 33, 190, 124, C.INK);
    K.rect(r, x, 36, 184, 118, C.BROWN0);                               // inside: the wall, the rack, the light
    K.rect(r, x, 36, 184, 8, C.CREAM); K.rect(r, x, 44, 184, 3, C.YELLOW); K.rect(r, x, 47, 184, 10, C.BROWN1);
    K.dither(r, x, 57, 184, 10, C.BROWN1);
    K.rect(r, x + 24, 82, 66, 72, C.INK); K.rect(r, x + 26, 84, 62, 70, C.NAVY); K.rect(r, x + 32, 80, 50, 14, C.CHALK);   // his seat
  }
  K.bust(r, LEAD, 'right', 182, 155 + bump, 8);
  let by = ctx.mates.findIndex(m => m.look !== ctx.lead);               // the seat in front: somebody with another face
  by = by < 0 ? 0 : by;
  if (ctx.mates.length) K.bust(r, by + 1, 'right', 390, 155 + bump, 8);
  // street lights slide over the glass
  const sx = 420 - ((t - CLOSE) * 300) % 560;
  for (let j = 0; j < 118; j += 2) K.dither(r, sx - j * 0.5, 36 + j, 26, 2, C.CREAM);
  for (let j = 0; j < 118; j += 2) K.dither(r, sx + 36 - j * 0.5, 36 + j, 6, 2, C.CREAM);
  for (const x of [68, 276]) { K.rect(r, x, 31, 24, 128, k.shirt); K.rect(r, x, 31, 1, 128, C.INK); K.rect(r, x + 23, 31, 1, 128, C.INK); }
}

function arrival(r, t, ctx, K) {
  const g = 1.35 + 0.45 * K.ease(t, 0, 4), lit = Math.min(4, Math.floor(t / 0.45));
  K.sky(r, 0, 152, t, { glow: true });
  K.stadium(r, 226, 152, g, t, { lit });
  K.rect(r, 0, 152, 400, 12, C.G0); K.dither(r, 0, 152, 400, 3, C.G1);
  K.road(r, 162, 63, 0);
  const k = K.ease(t, -0.6, 3), x = K.lerp(-130, 60, k);
  K.bus(r, x, 176, 1, t, { club: ctx, speed: k < 1 ? 1 : 0, faces: [2, -1, 3, 1, -1, LEAD] });
  K.backs(r, 172, t, { s: 1, fps: 2.5 });
}
