// Career story: SIGNING. A pro joins a club (his first, or a move): he signs at the club's desk,
// shakes the boss's hand, then holds the shirt up for the cameras. The kit: scenes.js.
import { C } from '../palette.js';
import { SCENE } from './story_defs.js';

const SHAKE = 2.5, PHOTO = 4.2;         // when he stands up; when the press room comes
const KIT_ON = 0, OWN = 1, BOSS = 2, AGENT = 3, CHAIR = 4;      // the cast

export default {
  id: SCENE.SIGNING, len: 9.5,
  cast(ctx, K) {
    return [
      K.player(ctx.to, ctx.lead),
      K.tracksuit(ctx.lead),
      K.suit(ctx.boss.look, { tie: ctx.to.kit.shirt === C.WHITE ? C.NAVY : ctx.to.kit.shirt }),
      K.coat(ctx.agent.look, { glasses: true }),
      K.suit(ctx.chair.look, { jacket: C.BROWN1, jacketD: C.BROWN0, legs: C.BROWN1, tie: C.YELLOW, hair: 'bald' }),
    ];
  },
  draw(r, t, ctx, K) {
    if (t < PHOTO) office(r, t, ctx, K); else press(r, t - PHOTO, ctx, K);
    K.cut(r, t, PHOTO);
    K.fade(r, 1 - K.ramp(t, 0, 0.3));
    K.letterbox(r);
    const who = ctx.pro ? ctx.pro.name : 'NEW SIGNING';
    if (t < PHOTO) K.caption(r, ctx.pro && ctx.pro.apps > 0 ? 'A NEW CLUB. A NEW START.' : 'THE FIRST CONTRACT.', t, 0.5, PHOTO - 0.1);
    else K.caption(r, `${who} SIGNS FOR ${ctx.to.name}`, t, PHOTO + 0.4, undefined, { tint: C.YELLOW });
  },
};

function office(r, t, ctx, K) {
  const up = t >= SHAKE;
  K.rect(r, 0, 0, 400, 150, C.SLATE);                               // the wall and its panels
  K.rect(r, 0, 108, 400, 42, C.BROWN0); K.rect(r, 0, 106, 400, 2, C.BROWN1);
  for (let x = 6; x < 400; x += 44) { K.rect(r, x, 114, 36, 30, C.INK); K.rect(r, x + 1, 115, 35, 29, C.BROWN0); }
  K.rect(r, 0, 150, 400, 75, C.MAROON); K.rect(r, 0, 150, 400, 2, C.INK);
  K.dither(r, 0, 176, 400, 13, C.BROWN0);
  K.window(r, 36, 34, 92, 58, t);
  K.badge(r, ctx.to, 178, 30, 2);
  K.rect(r, 288, 74, 76, 3, C.TAN); K.rect(r, 288, 77, 76, 2, C.INK);     // the trophy shelf
  K.trophy(r, 0, 306, 74, 1, -1); K.trophy(r, 1, 326, 74, 1, -1); K.ball(r, 347, 74, 1, 0, { shadow: -1 });
  K.actor(r, AGENT, 'idle', 'left', 338, 168, 3, t, { shadow: C.BROWN0 });
  if (up) {
    const k = K.ease(t, SHAKE, SHAKE + 0.35), hand = K.frame(t, 5, 2);
    K.actor(r, BOSS, k < 1 ? 'idle' : 'reach', 'right', K.lerp(130, 157, k), 160 + (k < 1 ? 0 : hand), 3, t, { shadow: -1 });
    K.actor(r, OWN, k < 1 ? 'idle' : 'reach', 'left', K.lerp(232, 209, k), 160 + (k < 1 ? 0 : hand), 3, t, { shadow: -1 });
  } else {
    K.actor(r, BOSS, 'idle', 'right', 130, 160, 3, t, { shadow: -1 });
    K.actor(r, OWN, 'sit', 'down', 220, 162, 3, t, { shadow: -1 });
  }
  K.desk(r, 90, 146, 190, 44);
  const w = K.ramp(t, 0.7, 2.1);
  K.paper(r, 194, 138, 52, 20, w);
  if (!up) {                                                        // his hand and the pen
    const px = 215 + 24 * w, py = 151 + (w > 0 && w < 1 ? K.frame(t, 12, 2) : 0);
    K.rect(r, px + 1, py - 9, 3, 10, C.INK); K.rect(r, px + 2, py - 8, 1, 8, C.YELLOW);
    K.rect(r, px, py - 4, 9, 7, C.INK); K.rect(r, px + 1, py - 3, 7, 5, ctx.lead.skin);
  }
  K.rect(r, 112, 139, 18, 8, C.INK); K.rect(r, 113, 140, 16, 6, ctx.to.kit.shirt); K.rect(r, 113, 143, 16, 1, ctx.to.kit.shirtD);   // his new shirt, folded
}

function press(r, t, ctx, K) {
  K.board(r, 0, 146, ctx.to);
  K.rect(r, 0, 146, 400, 79, C.SLATE); K.rect(r, 0, 146, 400, 2, C.STEEL);
  K.dither(r, 0, 148, 400, 10, C.STEEL);
  K.actor(r, CHAIR, 'idle', 'down', 128, 158, 3, t, { shadow: C.NAVY });
  K.actor(r, BOSS, 'idle', 'down', 272, 158, 3, t, { shadow: C.NAVY });
  const lift = K.lerp(-14, 0, K.ease(t, 0.5, 0.9));                    // up comes the shirt, to his chin
  K.actor(r, KIT_ON, 'stand', 'down', 200, 160, 3, t, { shadow: C.NAVY });
  K.shirt(r, ctx.to.kit, 200, 136 - lift, 3, { num: ctx.pro ? ctx.pro.num : 9, skin: ctx.lead.skin });
  K.backs(r, 168, t, { s: 2, fps: 1.2 });
  K.flashes(r, t - 0.5, 8, 154, 384, 26, { n: 18 });
}
