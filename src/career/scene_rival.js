// Career story: RIVAL. Before the first match against the rival's club: the two line-ups across the
// centre circle and one pair of eyes, the two faces on a split screen with their numbers, and the
// whistle. A pro meets a player, a manager the other dugout. The kit: scenes.js.
import { C } from '../palette.js';
import { LOOKS } from './data.js';
import { BOSS, SCENE, TEXT } from './story_defs.js';

const SPLIT = 3, FACE = 6.6;            // when the split screen comes; when they stand nose to nose
const WHISTLE = 1.1;                    // into the last shot
const LEAD = 0, FOE = 1, OURS = 2, THEIRS = 5, REF = 8;   // the cast: the two, three and three behind them, the referee

export default {
  id: SCENE.RIVAL, len: 9,
  cast(ctx, K) {
    const foe = foeOf(ctx), us = { kit: ctx.kit }, them = { kit: shirts(ctx, foe) }, out = [];
    if (ctx.pro) out.push(K.player(us, ctx.lead), K.player(them, foe.look));
    else {
      out.push(K.coat(ctx.lead, { tie: tieOf(ctx.kit) }));
      out.push(K.suit(foe.look, { jacket: C.STEEL, jacketD: C.SLATE, legs: C.STEEL, tie: tieOf(foe.club.kit) }));
    }
    for (const m of men(ctx.mates, '', ctx)) out.push(K.player(us, m.look));
    for (const m of men(foe.mates, foe.name, ctx)) out.push(K.player(them, m.look));
    out.push(K.tracksuit(ctx.agent.look, { jacket: C.INK, jacketD: C.NIGHT, shirt: C.YELLOW, legs: C.INK, shoes: C.SLATE }));
    return out;
  },
  draw(r, t, ctx, K) {
    const foe = foeOf(ctx);
    if (t < SPLIT) lines(r, t, ctx, foe, K);
    else if (t < FACE) split(r, t - SPLIT, ctx, foe, K);
    else nose(r, t - FACE, ctx, foe, K);
    K.cut(r, t, SPLIT); K.cut(r, t, FACE);
    K.fade(r, 1 - K.ramp(t, 0, 0.3));
    K.letterbox(r);
    if (t < SPLIT) K.caption(r, foe.club.id === ctx.id ? 'ONE FACE IN PARTICULAR.' : `${foe.club.name}. AND ONE FACE IN PARTICULAR.`, t, 0.4, SPLIT - 0.1);
    else if (t < FACE) K.caption(r, versus(ctx, foe), t, SPLIT + 0.5, FACE - 0.1);
    else K.caption(r, ctx.pro ? 'NOBODY BLINKS.' : 'A SHORT, FIRM HANDSHAKE.', t, FACE + 0.3, undefined, { tint: C.YELLOW });
  },
};

// Who stands opposite: the rival; without one, the first man (or the manager) of the club to be met.
function foeOf(ctx) {
  const v = ctx.rival, met = ctx.opp || ctx.to;
  const club = v && v.club && v.club.id !== ctx.id ? v.club : met;
  const mates = ctx.opp && ctx.opp.id === club.id ? ctx.opp.mates : [];
  if (v) return { name: v.name, look: v.look, club, mates, goals: v.goals };
  if (!ctx.pro) { const b = BOSS[club.id]; return { name: `${b.first.charAt(0)}. ${b.sur}`, look: LOOKS[b.look], club, mates, goals: -1 }; }
  const m = mates.find(q => !q.gk);
  return { name: m ? m.name : club.code, look: (m || ctx.chair).look, club, mates, goals: -1 };
}
// Their shirts: the change kit when the two clubs' colours are alike.
const shirts = (ctx, foe) => (foe.club.kit.fam === ctx.kit.fam ? foe.club.alt : foe.club.kit);
const second = k => (k.trim === k.shirt ? k.shorts : k.trim);
const tieOf = k => (k.shirt === C.WHITE ? k.shorts : k.shirt);
function men(list, but, ctx) {
  const out = list.filter(m => !m.gk && m.name !== but).slice(0, 3), spare = [ctx.chair, ctx.boss, ctx.agent];
  while (out.length < 3) out.push(spare[out.length]);
  return out;
}
function versus(ctx, foe) {
  if (!ctx.pro) return [`${ctx.code} V ${foe.club.code}. YOU V ${foe.name}.`, 'TWO DUGOUTS. ONE TOUCHLINE.'];
  const d = foe.goals < 0 ? null : ctx.pro.sGoals - foe.goals;
  return [`${ctx.pro.name} V ${foe.name}`, d === null ? 'ONLY ONE GOES HOME SINGING.'
    : d > 0 ? 'AHEAD ON GOALS. FOR NOW.' : d < 0 ? 'BEHIND ON GOALS. FOR NOW.' : 'LEVEL ON GOALS. NOT FOR LONG.'];
}

// The ground at night, the grass from y 128; their half of the stand and ours.
function ground(r, t, ctx, foe, K, fps) {
  const them = shirts(ctx, foe);
  K.sky(r, 0, 70, t, { stars: 36 });
  for (const x of [40, 360]) K.tower(r, x, 76, 1, { glow: 20 });
  K.rect(r, 0, 56, 400, 64, C.INK);
  K.crowd(r, 0, 56, 400, 4, t, { fps });
  for (let i = 0; i < 100; i++) {
    const x = K.hash(i, 11) % 392, y = 60 + K.hash(i, 12) % 50, k = x < 196 ? ctx.kit : them;
    K.rect(r, x, y - K.frame(t + K.rnd(i, 13), fps, 2) * 2, 8, 2, i & 1 ? k.shirt : second(k));
  }
  K.rect(r, 0, 116, 400, 13, C.INK);
  K.rect(r, 0, 117, 200, 11, ctx.kit.shirtD); K.rect(r, 200, 117, 200, 11, them.shirtD);
  for (let i = 0; i < 8; i++) {
    const c = i < 4 ? ctx : foe.club, k = i < 4 ? ctx.kit : them;
    K.textC(r, c.code, 25 + i * 50, 119, K.contrast(k.shirtD));
  }
  K.pitch(r, 129, 225);
}

// The centre circle seen from the side: a flat ring about (200, y), and the halfway line.
function circle(r, y, rx, ry, K) {
  const half = j => (Math.abs(j) >= ry ? 0 : rx * Math.sqrt(1 - (j * j) / (ry * ry)));
  for (let j = 1 - ry; j < ry; j++) {
    const a = Math.round(half(j)), w = Math.max(3, a - Math.round(half(Math.abs(j) + 1)));   // out to where the next row begins
    K.rect(r, 200 - a, y + j, w, 1, C.CHALK); K.rect(r, 200 + a - w, y + j, w, 1, C.CHALK);
  }
  K.rect(r, 199, 130, 3, 95, C.CHALK);
}

function lines(r, t, ctx, foe, K) {
  ground(r, t, ctx, foe, K, 4);
  if (ctx.pro) circle(r, 164, 104, 20, K); else K.rect(r, 0, 157, 400, 3, C.CHALK);   // (two managers: the touchline)
  K.flashes(r, t, 6, 58, 388, 50, { n: 12 });
  // they walk in from the two sides and stop; the two at the front take one step more
  const k = K.ease(t, 0, 1.7), step = K.ease(t, 1.8, 2.5), o = { shadow: C.G1, fps: 6 };
  const pair = (a, b, dx, y, go, on) => {
    K.actor(r, a, on ? 'run' : 'idle', 'right', 200 - dx - go, y, 3, t, o);
    K.actor(r, b, on ? 'run' : 'idle', 'left', 200 + dx + go, y, 3, t + 0.1, o);
  };
  const go = K.lerp(110, 0, k), on = t < 1.65;
  for (let i = 2; i >= 0; i--) pair(OURS + i, THEIRS + i, 86 + i * 42, ctx.pro ? 152 + i * 14 : 146 + i * 3, go, on);
  if (ctx.pro) K.ball(r, 200, 168, 2, 0, { shadow: C.G1 });
  pair(LEAD, FOE, K.lerp(48, 30, step), ctx.pro ? 172 : 180, go, on || (t > 1.8 && t < 2.5));
}

// A split screen: a colour each, the seam leaning; it slams shut from the two sides.
function split(r, t, ctx, foe, K) {
  const them = shirts(ctx, foe), k = K.ease(t, 0.15, 0.5), off = K.lerp(230, 0, k);
  K.rect(r, 0, 0, 400, 225, C.INK);
  const seam = y => 200 + Math.round((103 - y) * 0.22);
  for (let y = 18; y < 189; y += 3) {
    const m = seam(y), a = m - 2 - off, b = m + 3 + off;
    K.rect(r, 0, y, a, 3, ctx.kit.shirtD); K.rect(r, b, y, 400 - b, 3, them.shirtD);
    for (let i = 0; i < 4; i++) {                                       // bands of the shirt's colour, sliding
      const w = 18, x = ((i * 62 + Math.floor(t * 16) - y * 0.22 | 0) % 248 + 248) % 248 - 20;
      const x1 = Math.min(a, x + w), q = 400 - x - w, q0 = Math.max(b, q);
      if (x1 > Math.max(0, x)) K.rect(r, Math.max(0, x), y, x1 - Math.max(0, x), 3, ctx.kit.shirt);
      if (q + w > q0) K.rect(r, q0, y, q + w - q0, 3, them.shirt);
    }
    if (k >= 1) K.rect(r, m - 1, y, 3, 3, C.WHITE);
  }
  const near = K.lerp(0, 8, K.ease(t, 0.4, 3.4)), b = K.frame(t, 1.6, 2);
  K.bust(r, FOE, 'left', 322 - near + off, 190 + (1 - b) * 2, 8);
  K.bust(r, LEAD, 'right', 78 + near - off, 190 + b * 2, 8);
  if (t < 0.5) return;
  if (t < 0.6) K.dither(r, 0, 18, 400, 171, C.WHITE);                   // the two halves meet
  // the names at the top, the numbers between the faces
  plate(r, ctx.pro ? ctx.pro.name : 'YOU', 8, 26, ctx.kit, 0, K);
  plate(r, foe.name, 392, 26, them, 1, K);
  if (!ctx.pro || foe.goals < 0) {
    const q = K.ease(t, 0.7, 1), y = K.lerp(-60, 62, q);
    K.badge(r, ctx, 138, y, 2); K.badge(r, foe.club, 212, y, 2);
    if (q >= 1) { stars(r, 163, 124, ctx.stars, K); stars(r, 237, 124, foe.club.stars, K); }
    return;
  }
  if (t < 0.7) return;
  K.rect(r, 142, 60, 116, 74, C.INK); K.rect(r, 143, 61, 114, 72, C.NIGHT); K.rect(r, 143, 61, 114, 1, C.SLATE);
  K.textC(r, 'GOALS THIS', 200, 66, C.PALE); K.textC(r, 'SEASON', 200, 76, C.PALE);
  const n = K.ramp(t, 0.8, 1.7), a = Math.round(ctx.pro.sGoals * n), c = Math.round(foe.goals * n), done = n >= 1;
  K.textC(r, String(a), 172, 92, done && ctx.pro.sGoals >= foe.goals ? C.YELLOW : C.WHITE, 4);
  K.textC(r, String(c), 230, 92, done && foe.goals >= ctx.pro.sGoals ? C.YELLOW : C.WHITE, 4);
  K.rect(r, 199, 92, 2, 36, C.SLATE);
}
function plate(r, s, x, y, k, right, K) {
  const w = s.length * 12 + 12, x0 = right ? x - w : x;
  K.rect(r, x0 - 1, y - 1, w + 2, 26, C.INK); K.rect(r, x0, y, w, 24, k.shirt); K.rect(r, x0, y + 21, w, 3, second(k));
  K.text(r, s, x0 + 7, y + 3, K.contrast(k.shirt), 2);
}
const STAR = [[4, 0, 1], [3, 1, 3], [3, 2, 3], [0, 3, 9], [1, 4, 7], [2, 5, 5], [2, 6, 5], [1, 7, 3], [5, 7, 3], [1, 8, 1], [7, 8, 1]];
function stars(r, x, y, n, K) {
  K.rect(r, x - 32, y - 2, 64, 13, C.INK);
  for (let i = 0; i < 5; i++) {
    const a = x - 28 + i * 12, c = i < n ? C.YELLOW : C.SLATE;
    for (const q of STAR) K.rect(r, a + q[0], y + q[1], q[2], 1, c);
  }
}

// Nose to nose over the ball (two managers: a handshake on the touchline), then the whistle.
function nose(r, t, ctx, foe, K) {
  ground(r, t, ctx, foe, K, t > WHISTLE ? 7 : 4);
  K.flashes(r, t, 6, 58, 388, 50, { n: t > WHISTLE ? 24 : 10 });
  const blow = t > WHISTLE, o = { shadow: C.G1 };
  if (ctx.pro) {
    circle(r, 172, 170, 32, K);
    referee(r, 292, 148, 3, t, K);
    K.actor(r, OURS, 'idle', 'right', 40, 166, 4, t, o); K.actor(r, THEIRS, 'idle', 'left', 360, 166, 4, t, o);
    const d = K.lerp(44, 36, K.ease(t, 0, 0.9));
    K.ball(r, 200, 184, 3, 0, { shadow: C.G1 });
    K.actor(r, LEAD, 'stand', 'right', 200 - d, 188, 6, t, o);
    K.actor(r, FOE, 'stand', 'left', 200 + d, 188, 6, t, o);
  } else {
    for (let i = 0; i < 3; i++) {                                       // the players wait, then they are off
      const run = blow ? (t - WHISTLE) * 46 : 0;
      K.actor(r, OURS + i, blow ? 'run' : 'idle', 'right', 40 + i * 50 + run, 146, 2, t + i * 0.2, o);
      K.actor(r, THEIRS + i, blow ? 'run' : 'idle', 'left', 360 - i * 50 - run, 146, 2, t + i * 0.2, o);
    }
    referee(r, 200, 137, 2, t, K);
    K.rect(r, 0, 152, 400, 3, C.CHALK);
    const d = K.lerp(74, 48, K.ease(t, 0, 0.7)), pose = t < 0.6 ? 'run' : 'reach', bob = t > 0.75 && t < 1.5 ? K.frame(t, 7, 2) * 2 : 0;
    K.actor(r, FOE, pose, 'left', 200 + d, 188 - bob, 5, t, o);
    K.actor(r, LEAD, pose, 'right', 200 - d, 188 - bob, 5, t, o);
  }
}
function referee(r, x, y, s, t, K) {
  K.actor(r, REF, t > WHISTLE - 0.25 && t < WHISTLE + 0.7 ? 'cele' : 'stand', 'down', x, y, s, t, { shadow: C.G1, f: 0 });
  const k = t - WHISTLE;
  if (k < 0 || k > 0.8) return;
  for (let i = 0; i < 3; i++) if (k > i * 0.1) for (const m of [-1, 1]) {   // the blast, both ways
    const a = x + m * (8 + i * 4) * s;
    K.rect(r, a - 1, y - (17 + i) * s, 2, (3 + 2 * i) * s, C.WHITE);
  }
}
