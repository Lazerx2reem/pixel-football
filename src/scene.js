// World drawing: pitch layer, crowd, towers, y-sorted players / ball / goals,
// the camera and the light list. One sprite batch for the pitch quad and one
// for everything from the atlas. Nothing here allocates per frame.

import {
  VIEW_W, VIEW_H, WORLD_W, WORLD_H, FIELD, WALL_PAD, GOAL, LIGHTING, TOWERS, TOWER_H, CAMERA, DT, CAGE,
} from './config.js';
import { SPR, KIT } from './procgen.js';
import { ST, EV } from './sim/defs.js';
import { P_NONE, P_RAIN, P_SNOW, P_LEAF, MAX_PARTICLES } from './weather.js';
import { C } from './palette.js';

const MAX_ENT = 16;
const MAX_SPARK = 24;
const GOAL_KEY = FIELD.cy + GOAL.half + 0.5;
const CAM_MAX_X = WORLD_W - VIEW_W, CAM_MAX_Y = WORLD_H - VIEW_H;
const STAND_TOP = 6;                         // first crowd row (world y)
const BOARD_TOP = FIELD.y0 - WALL_PAD - 10;  // top edge of the advertising boards
const N_POOLS = LIGHTING.pools.length, N_STATIC = N_POOLS + TOWERS.length;
const KEEP_SIDE = 40, KEEP_TOP = 60, KEEP_BOTTOM = 12;   // keepFocus margins (feet, view px)
// Weather particles wrap around a span a little bigger than the view, anchored to the world.
const PART_W = VIEW_W + 32, PART_H = VIEW_H + 32;
const WHITE_SX = SPR.WHITE[0], WHITE_SY = SPR.WHITE[1];
// The cage's front fence (_fence): the cage's outer edges (the end walls' outer faces), the near
// kickboard's top, and the mesh / rail alphas (module constants: a fractional argument read from
// an object field would be boxed on every call).
const CAGE_XL = FIELD.x0 - WALL_PAD - 3, CAGE_XR = FIELD.x1 + WALL_PAD + 3, CAGE_BY = FIELD.y1 + WALL_PAD;
const MESH_A = CAGE.meshAlpha, RAIL_A = CAGE.railAlpha;
const FENCE_SX = SPR.FENCE[0], FENCE_SY = SPR.FENCE[1];
// Training ground-mark kinds (Scene.marks.k)
export const MARK = { CONE: 1, CONE_ON: 2, CONE_OFF: 3, SPOT: 4, DOT: 5, SIDE: 6 };

export class Scene {
  constructor(renderer, atlasTex, pitchTex) {
    this.r = renderer;
    this.atlas = atlasTex;
    this.pitch = pitchTex;
    // (Fractional fields are born holding 0.5, then zeroed below: see D in sim/match.js.)
    this.cx = 0.5; this.cy = 0.5; this.pcx = 0.5; this.pcy = 0.5;   // camera (float, top-left) + previous tick
    this.camX = 0; this.camY = 0;                           // whole-pixel camera used by the last draw
    this.shake = 0.5;
    this.flash = 0.5; this.flashX = 0.5; this.flashY = 0.5;       // goal light burst
    this.time = 0.5;
    this.excite = 0.5;
    this._tx = 0.5; this._ty = 0.5;                         // camera target
    // Per-frame values read by draw() and the HUD. They live here (not in call
    // arguments) because engines box fractional numbers passed between functions.
    this.alpha = 0.5;    // interpolation between the last two sim ticks
    this.clock = 0.5;    // real seconds, for UI blinks
    this.cx = this.cy = this.pcx = this.pcy = this.shake = this.flash = this.flashX = this.flashY = 0;
    this.time = this.excite = this.alpha = this.clock = this._tx = this._ty = 0;
    // Career pro mode: clamp the camera itself so the focus player stays well inside
    // the view (see _keep). Off in every other mode.
    this.keepFocus = false;
    // The last _target followed a goal celebration's scorer (m.cele.who): keepFocus waits.
    this._cel = false;
    this._lastState = -1;   // m.state seen by the last tick/snap (keepFocus kick-off snap)
    this.order = new Uint8Array(MAX_ENT);
    this.keys = new Float32Array(MAX_ENT);
    this.sparkX = new Float32Array(MAX_SPARK);
    this.sparkY = new Float32Array(MAX_SPARK);
    this.sparkT = new Float32Array(MAX_SPARK);
    this.sparkI = 0;

    // Per-match conditions (setConditions, at every kick-off; the defaults are CLEAR NIGHT).
    // Draw reads them, so a goal replay (drawn from a replay view) shows the same weather.
    this.amb = new Float64Array(LIGHTING.ambient);   // ambient light
    // Floodlight pool / tower lamp factors. Baked into the light records' intensities (the
    // static lights' copy and the ball glow) at kick-off, so draw passes whole-number gains to
    // addLight as before: a fractional gain there is boxed on every call (per-frame garbage).
    this.poolGain = 0.5; this.lampGain = 0.5;
    this.poolGain = 1; this.lampGain = 1;
    this.pKind = P_NONE; this.pCount = 0;             // weather particles: kind, how many
    this.driftX = 0.5; this.fallY = 0.5;              // their velocity (view px / s)
    this.driftX = 0; this.fallY = 0;
    this.ballTint = -1;                               // palette tint of the ball sprite, or -1
    // The indoor cage (conditions.cage, src/weather.js cageConditions): no stands or floodlight
    // towers (the hall is on the cage pitch texture), and the front fence over the play.
    this.cage = false;
    // Training (src/training/): the drill's ground marks (cones, the target spot, a gate's line),
    // or null. { n, x: Float32Array, y, k: Uint8Array } in world px, kinds MARK (export), drawn
    // on the grass under the players; the drill logic keeps it up to date.
    this.marks = null;
    // The particle pool: fixed random start, speed and phase per particle (made once).
    this.partX = new Float32Array(MAX_PARTICLES);
    this.partY = new Float32Array(MAX_PARTICLES);
    this.partS = new Float32Array(MAX_PARTICLES);
    this.partP = new Float32Array(MAX_PARTICLES);
    let ps = 0x2545f491;
    const pr = () => ((ps = (Math.imul(ps, 1103515245) + 12345) | 0) >>> 8) / 16777216;
    for (let i = 0; i < MAX_PARTICLES; i++) {
      this.partX[i] = pr(); this.partY[i] = pr(); this.partS[i] = 0.7 + pr() * 0.6; this.partP[i] = pr() * 6.283;
    }

    // Lights as flat [x, y, radius, intensity, r, g, b] records (world space).
    const L = LIGHTING;
    const sl = this.staticLights = new Float32Array(N_STATIC * 7);
    for (let i = 0; i < N_POOLS; i++) {
      const p = L.pools[i];
      sl.set([p[0] * WORLD_W, p[1] * WORLD_H, p[2], p[3], L.poolColor[0], L.poolColor[1], L.poolColor[2]], i * 7);
    }
    for (let i = 0; i < TOWERS.length; i++) {
      sl.set([TOWERS[i][0], TOWERS[i][1] - TOWER_H + 4, L.lampRadius, L.lampIntensity,
        L.lampColor[0], L.lampColor[1], L.lampColor[2]], (N_POOLS + i) * 7);
    }
    // [0..6] ball glow, [7..13] goal flash
    this.dynLights = new Float32Array([
      0, 0, L.ballRadius, L.ballIntensity, L.ballColor[0], L.ballColor[1], L.ballColor[2],
      0, 0, L.goalFlashRadius, 0, L.goalFlashColor[0], L.goalFlashColor[1], L.goalFlashColor[2],
    ]);
    // The static lights as drawn: staticLights with the pool / lamp factors applied.
    this.litLights = new Float32Array(sl);
  }

  // The weather and time of day for this match (src/weather.js conditions(), or null for
  // CLEAR NIGHT). Once per kick-off; allocates nothing.
  setConditions(c) {
    const a = c ? c.ambient : LIGHTING.ambient;
    this.amb[0] = a[0]; this.amb[1] = a[1]; this.amb[2] = a[2];
    this.poolGain = c ? c.pool : 1; this.lampGain = c ? c.lamp : 1;
    const SL = this.staticLights, LL = this.litLights;
    for (let i = 0; i < N_STATIC; i++) {
      LL[i * 7 + 3] = SL[i * 7 + 3] * (i < N_POOLS ? this.poolGain : this.lampGain);
    }
    this.dynLights[3] = LIGHTING.ballIntensity * this.poolGain;
    this.pKind = c ? c.particles : P_NONE;
    this.pCount = c ? Math.min(c.count, MAX_PARTICLES) : 0;
    this.driftX = c ? c.driftX : 0; this.fallY = c ? c.fallY : 0;
    this.ballTint = c ? c.ballTint : -1;
    this.cage = !!(c && c.cage);
  }

  _target(m, focus) {
    const b = m.ball;
    // Goal celebrations (createMatch celebrate, m.cele): in the goal state the camera follows the
    // scorer leading it, so his run and slide are on screen (a replay's view has no m.cele).
    const cw = m.state === ST.GOAL && m.cele !== undefined ? m.cele.who : null;
    this._cel = cw !== null;
    let tx, ty;
    if (cw !== null) {
      tx = cw.x; ty = cw.y - 6;
    } else {
      tx = b.x + Math.min(Math.max(b.vx * CAMERA.leadX, -42), 42);
      ty = b.y - b.z * 0.35 + Math.min(Math.max(b.vy * CAMERA.leadY, -22), 22);
      if (focus !== null && m.state === ST.PLAY) {
        tx += (focus.x - tx) * CAMERA.playerBias;
        ty += (focus.y - ty) * CAMERA.playerBias;
      }
    }
    this._tx = Math.min(Math.max(tx - VIEW_W / 2, 0), CAM_MAX_X);
    this._ty = Math.min(Math.max(ty - VIEW_H / 2 - 4, 0), CAM_MAX_Y);
    if (this.keepFocus && focus !== null && !this._cel) {
      this._tx = Math.min(Math.max(
        Math.min(Math.max(this._tx, focus.x - (VIEW_W - KEEP_SIDE)), focus.x - KEEP_SIDE), 0), CAM_MAX_X);
      this._ty = Math.min(Math.max(
        Math.min(Math.max(this._ty, focus.y - (VIEW_H - KEEP_BOTTOM)), focus.y - KEEP_TOP), 0), CAM_MAX_Y);
    }
  }

  // keepFocus: the camera (not only its target) keeps the focus player's feet at
  // least KEEP_SIDE px from the left/right edges, KEEP_TOP px from the top (clear of
  // the scoreboard, the sprite and its marker) and KEEP_BOTTOM px from the bottom.
  _keep(focus) {
    this.cx = Math.min(Math.max(
      Math.min(Math.max(this.cx, focus.x - (VIEW_W - KEEP_SIDE)), focus.x - KEEP_SIDE), 0), CAM_MAX_X);
    this.cy = Math.min(Math.max(
      Math.min(Math.max(this.cy, focus.y - (VIEW_H - KEEP_BOTTOM)), focus.y - KEEP_TOP), 0), CAM_MAX_Y);
  }

  snap(m, focus) {
    this._target(m, focus);
    this.cx = this._tx; this.cy = this._ty;
    if (this.keepFocus && focus !== null && !this._cel) this._keep(focus);
    this.pcx = this.cx; this.pcy = this.cy;
    this.shake = 0; this.flash = 0;
    this._lastState = m.state;
  }

  // Once per sim tick.
  tick(m, focus) {
    this._target(m, focus);
    const k = 1 - Math.exp(-CAMERA.stiffness * DT);
    this.pcx = this.cx; this.pcy = this.cy;
    if (this.keepFocus && focus !== null && m.state === ST.KICKOFF && this._lastState !== ST.KICKOFF) {
      // Kick-off: the players were just teleported to their marks. Cut once, cleanly, to
      // the kick-off framing (no interpolated smear of a clamp jump, no slide after it).
      this.cx = this._tx; this.cy = this._ty;
      this._keep(focus);
      this.pcx = this.cx; this.pcy = this.cy;
    } else {
      this.cx += (this._tx - this.cx) * k;
      this.cy += (this._ty - this.cy) * k;
      if (this.keepFocus && focus !== null && !this._cel) this._keep(focus);
    }
    this._lastState = m.state;
    this.time += DT;
    if (this.shake > 0) this.shake = Math.max(0, this.shake - DT);
    if (this.flash > 0) this.flash = Math.max(0, this.flash - DT * 0.7);
    // (a penalty in a match, fouls' ST.PENALTY: the crowd up as for a shoot-out kick)
    const want = m.state === ST.GOAL ? 1 : (m.state === ST.FULLTIME || m.state === ST.HALFTIME || m.state === ST.PENS) ? 0.45
      : m.state === ST.PENALTY ? 0.5 : this._danger(m);
    this.excite += (want - this.excite) * (want > this.excite ? 0.12 : 0.02);
    for (let i = 0; i < MAX_SPARK; i++) if (this.sparkT[i] > 0) this.sparkT[i] -= DT;
    // Cameras pop in the stands while the crowd is up.
    if (this.excite > 0.6 && Math.random() < 0.5) this._spark();
  }

  _danger(m) {
    // Crowd gets louder as the ball nears either goal.
    const b = m.ball;
    const d = Math.min(Math.abs(b.x - FIELD.x0), Math.abs(b.x - FIELD.x1));
    return m.state === ST.PLAY ? Math.min(Math.max(0.5 - d / 240, 0), 0.5) : 0;
  }

  _spark() {
    const i = this.sparkI = (this.sparkI + 1) % MAX_SPARK;
    const side = Math.random();
    if (side < 0.6) {
      this.sparkX[i] = this.camX + Math.random() * VIEW_W;
      this.sparkY[i] = STAND_TOP + Math.random() * (BOARD_TOP - STAND_TOP - 6);
    } else {
      this.sparkX[i] = side < 0.8 ? Math.random() * 46 : WORLD_W - 46 + Math.random() * 46;
      this.sparkY[i] = this.camY + Math.random() * VIEW_H;
    }
    this.sparkT[i] = 0.09;
  }

  onEvent(type, a, x, y) {
    if (type === EV.GOAL) {
      this.shake = CAMERA.shakeGoal; this.flash = 1; this.flashX = x; this.flashY = y;
    } else if (type === EV.PEN) {
      // a shoot-out goal: flash at the goal mouth (every kick is at the right-hand goal), no shake
      if (a === 1) { this.flash = 1; this.flashX = FIELD.x1; this.flashY = FIELD.cy; }
    } else if (type === EV.POST) {
      this.shake = Math.max(this.shake, CAMERA.shakePost);
    }
  }

  // Draws the world into the scene buffer and runs the lighting/quantize pass.
  // `dim` (0..1) darkens the floodlights behind menus. Uses this.alpha.
  draw(m, dim) {
    const r = this.r, alpha = this.alpha;
    let camX = Math.round(this.pcx + (this.cx - this.pcx) * alpha);
    let camY = Math.round(this.pcy + (this.cy - this.pcy) * alpha);
    if (this.shake > 0) {
      const s = Math.ceil(this.shake * 6);
      camX += Math.round(Math.sin(this.time * 71) * s);
      camY += Math.round(Math.cos(this.time * 53) * s * 0.6);
    }
    camX = Math.min(Math.max(camX, 0), CAM_MAX_X); camY = Math.min(Math.max(camY, 0), CAM_MAX_Y);
    this.camX = camX; this.camY = camY;

    r.beginWorld(camX, camY);
    r.add(camX, camY, VIEW_W, VIEW_H, 0, 0, VIEW_W, VIEW_H, -1, 1);
    r.flush(this.pitch);

    this._crowd(camX, camY);
    if (!this.cage) this._towers(camX, camY);
    this._entities(m, camX, camY);
    if (this.pCount > 0) this._particles(camX, camY);
    if (this.cage) this._fence(camX, camY);
    r.flush(this.atlas);

    // ---- lights (the match's ambient and floodlight factors: setConditions) ----
    const A = this.amb, lit = 1 - dim * 0.62;
    r.ambient[0] = A[0] * (1 - dim * 0.45);
    r.ambient[1] = A[1] * (1 - dim * 0.45);
    r.ambient[2] = A[2] * (1 - dim * 0.3);
    r.clearLights();
    const SL = this.litLights;
    for (let i = 0; i < N_POOLS; i++) r.addLight(SL, i * 7, camX, camY, lit);
    for (let i = N_POOLS; i < N_STATIC; i++) r.addLight(SL, i * 7, camX, camY, 1);
    const b = m.ball, D = this.dynLights;
    D[0] = b.px + (b.x - b.px) * alpha;
    D[1] = b.py + (b.y - b.py) * alpha - (b.pz + (b.z - b.pz) * alpha);
    r.addLight(D, 0, camX, camY, lit);
    if (this.flash > 0) {
      D[7] = this.flashX; D[8] = this.flashY; D[10] = this.flash * this.flash * 0.9;
      r.addLight(D, 7, camX, camY, 1);
    }
    r.post();
  }

  // Rain streaks, snowflakes or blown leaves, from the fixed pool: each particle's place is a
  // function of the clock (no per-frame state), wrapped around the view and anchored to the
  // world (they slide past as the camera moves). Palette tints only; lit like the rest.
  _particles(camX, camY) {
    const r = this.r, n = this.pCount, kind = this.pKind, t = this.clock;
    const PX = this.partX, PY = this.partY, PS = this.partS, PP = this.partP;
    const dx = this.driftX, fy = this.fallY;
    for (let i = 0; i < n; i++) {
      const gust = kind === P_LEAF && (i & 3) === 0;      // WINDY: every 4th one a gust line
      const s = gust ? PS[i] * 1.9 : PS[i];
      let x = PX[i] * PART_W + dx * s * t - camX;
      let y = PY[i] * PART_H + fy * s * t - camY;
      if (kind !== P_RAIN) {
        // flakes and leaves sway
        x += Math.sin(t * (kind === P_SNOW ? 1.1 : 3.2) * s + PP[i]) * (kind === P_SNOW ? 5 : 3);
        y += kind === P_SNOW ? 0 : Math.sin(t * 2.3 + PP[i]) * 6;
      }
      x -= Math.floor(x / PART_W) * PART_W; y -= Math.floor(y / PART_H) * PART_H;
      const ix = Math.round(x) - 16, iy = Math.round(y) - 16;
      if (kind === P_RAIN) {
        // a 1 x 4 streak, the lower half one pixel downwind
        const tint = (i & 1) === 0 ? C.PALE : C.STEEL;
        r.add(WHITE_SX, WHITE_SY, 1, 1, ix, iy, 1, 2, tint, 1);
        r.add(WHITE_SX, WHITE_SY, 1, 1, ix + ((i & 3) === 0 ? 1 : 0), iy + 2, 1, 2, tint, 1);
      } else if (kind === P_SNOW) {
        const big = i % 3 === 0;
        r.add(WHITE_SX, WHITE_SY, 1, 1, ix, iy, big ? 2 : 1, big ? 2 : 1, (i & 1) === 0 ? C.WHITE : C.CHALK, 1);
      } else if (gust) {
        r.add(WHITE_SX, WHITE_SY, 1, 1, ix, iy, 6 + (i % 3) * 2, 1, C.PALE, 1);
      } else {
        // a leaf, fluttering between flat and upright
        const k = i % 3, flat = Math.sin(t * 7 * s + PP[i]) > 0;
        r.add(WHITE_SX, WHITE_SY, 1, 1, ix, iy, flat ? 2 : 1, flat ? 1 : 2, k === 0 ? C.ORANGE : k === 1 ? C.RUST : C.YELLOW, 1);
        r.add(WHITE_SX, WHITE_SY, 1, 1, ix + 1, iy + 1, 1, 1, k === 0 ? C.RUST : C.BROWN1, 1);
      }
    }
  }

  // The stands (not in the cage: its hall is on the pitch texture), camera flashes, and the
  // backs of heads along the bottom edge (in the cage: people watching through the front fence).
  _crowd(camX, camY) {
    const r = this.r, B = SPR.CROWD_BACK;
    const fps = 2.2 + this.excite * 6;
    const beat = Math.floor(this.time * fps);
    const tx0 = Math.floor(camX / 16), tx1 = Math.floor((camX + VIEW_W - 1) / 16);
    if (!this.cage) this._stands(camX, camY, beat, tx0, tx1);
    // Foreground: backs of heads along the bottom edge.
    const by = WORLD_H - 18;
    if (by < camY + VIEW_H) {
      const f = Math.floor(this.time * (1.2 + this.excite * 4));
      for (let tx = tx0; tx <= tx1; tx++) {
        r.add(B[0], B[1] + ((f + tx) & 1) * 16, 16, 16, tx * 16 - camX, by - camY + ((tx * 7) & 3), 16, 16, -1, 1);
      }
    }
  }

  _stands(camX, camY, beat, tx0, tx1) {
    const r = this.r, S = SPR.CROWD;
    // Top stand: three rows behind the boards.
    for (let row = 0; row < 3; row++) {
      const wy = STAND_TOP + row * 16;
      if (wy + 16 <= camY || wy >= camY + VIEW_H) continue;
      for (let tx = tx0; tx <= tx1; tx++) {
        const v = (tx * 5 + row * 3) & 3, f = (beat + tx + row * 2) % 3;
        r.add(S[0] + f * 16, S[1] + v * 16, 16, 16, tx * 16 - camX, wy - camY, 16, 16, -1, 1);
      }
    }
    // End stands (both sides), from the top stand down.
    const ty0 = Math.max(3, Math.floor((camY - STAND_TOP) / 16));
    const ty1 = Math.min(19, Math.floor((camY + VIEW_H - 1 - STAND_TOP) / 16));
    for (let ty = ty0; ty <= ty1; ty++) {
      const wy = STAND_TOP + ty * 16;
      for (let k = 0; k < 6; k++) {
        const wx = k < 3 ? k * 16 : WORLD_W - 48 + (k - 3) * 16;
        if (wx + 16 <= camX || wx >= camX + VIEW_W) continue;
        const v = (k * 5 + ty * 3) & 3, f = (beat + k + ty * 2) % 3;
        r.add(S[0] + f * 16, S[1] + v * 16, 16, 16, wx - camX, wy - camY, 16, 16, -1, 1);
      }
    }
    // Camera flashes.
    const F = SPR.FLASH;
    for (let i = 0; i < MAX_SPARK; i++) {
      if (this.sparkT[i] <= 0) continue;
      r.add(F[0], F[1], 3, 3, Math.round(this.sparkX[i]) - camX, Math.round(this.sparkY[i]) - camY, 3, 3, -1, 1);
    }
  }

  // The cage's front fence, over the near kickboard and the play just inside it, so the players
  // read as inside the cage: a subtle diamond mesh (SPR.FENCE, a white mask tinted SILVER at
  // MESH_A) in 16 px tiles anchored to the world (it never crawls), a top rail and posts every
  // CAGE.postStep px from the left end wall (the kickboard's own) plus the right corner, at
  // RAIL_A. Palette tints, whole pixels; lit like the rest. Only what the view shows.
  _fence(camX, camY) {
    const r = this.r, h = CAGE.frontH, y = CAGE_BY - h - camY;
    if (y >= VIEW_H || CAGE_BY + 6 - camY < 0) return;
    const a = camX > CAGE_XL ? camX : CAGE_XL, b = camX + VIEW_W < CAGE_XR ? camX + VIEW_W : CAGE_XR;
    for (let tx = CAGE_XL + ((a - CAGE_XL) >> 4) * 16; tx < b; tx += 16) {
      const w = CAGE_XR - tx < 16 ? CAGE_XR - tx : 16;
      r.add(FENCE_SX, FENCE_SY, w, h, tx - camX, y, w, h, C.INK, MESH_A);
    }
    r.add(WHITE_SX, WHITE_SY, 1, 1, a - camX, y, b - a, 1, C.CHALK, RAIL_A);
    const s = CAGE.postStep;
    for (let px = CAGE_XL + Math.floor((a - CAGE_XL) / s) * s; px < b; px += s) this._post(px - camX, y, h);
    if (CAGE_XR - 2 >= a && CAGE_XR - 2 < b) this._post(CAGE_XR - 2 - camX, y, h);
  }

  _post(x, y, h) {
    const r = this.r;
    r.add(WHITE_SX, WHITE_SY, 1, 1, x, y, 1, h + 6, C.SILVER, RAIL_A);
    r.add(WHITE_SX, WHITE_SY, 1, 1, x + 1, y + 1, 1, h + 5, C.SLATE, RAIL_A);
  }

  _towers(camX, camY) {
    const r = this.r, T = SPR.TOWER;
    for (let i = 0; i < TOWERS.length; i++) {
      // The base disappears behind the boards.
      const h = TOWER_H - (TOWERS[i][1] - BOARD_TOP);
      r.add(T[0], T[1], 12, h, TOWERS[i][0] - 6 - camX, TOWERS[i][1] - TOWER_H - camY, 12, h, -1, 1);
    }
  }

  // The drill's ground marks (this.marks): a cone (5 px tall, white band), a done / lit cone, the
  // target spot (a ring that pulses), a dot of a gate's line. Palette tints; lit like the rest.
  _marks(camX, camY) {
    const r = this.r, mk = this.marks, n = mk.n, pulse = (Math.floor(this.time * 3) & 1) === 0;
    for (let i = 0; i < n; i++) {
      const x = Math.round(mk.x[i]) - camX, y = Math.round(mk.y[i]) - camY, k = mk.k[i];
      if (x < -8 || x > VIEW_W + 8 || y < -8 || y > VIEW_H + 8) continue;
      if (k === MARK.DOT) { r.add(WHITE_SX, WHITE_SY, 1, 1, x, y, 1, 1, C.PALE, 1); continue; }
      if (k === MARK.SIDE) {      // a 2x2 yellow dot (the side to pass a slalom cone on)
        r.add(WHITE_SX, WHITE_SY, 1, 1, x, y + 1, 2, 2, C.INK, 0.5);
        r.add(WHITE_SX, WHITE_SY, 1, 1, x, y, 2, 2, pulse ? C.YELLOW : C.CREAM, 1);
        continue;
      }
      if (k === MARK.SPOT) {
        const t = pulse ? C.YELLOW : C.CREAM;
        r.add(WHITE_SX, WHITE_SY, 1, 1, x - 3, y - 3, 7, 1, t, 1);
        r.add(WHITE_SX, WHITE_SY, 1, 1, x - 3, y + 3, 7, 1, t, 1);
        r.add(WHITE_SX, WHITE_SY, 1, 1, x - 5, y - 2, 2, 5, t, 1);
        r.add(WHITE_SX, WHITE_SY, 1, 1, x + 4, y - 2, 2, 5, t, 1);
        r.add(WHITE_SX, WHITE_SY, 1, 1, x, y, 1, 1, t, 1);
        continue;
      }
      // a cone: CONE orange, CONE_ON (the next one / passed) yellow, CONE_OFF (missed) red
      const body = k === MARK.CONE_ON ? C.YELLOW : k === MARK.CONE_OFF ? C.RED : C.ORANGE;
      r.add(WHITE_SX, WHITE_SY, 1, 1, x - 3, y, 7, 1, C.INK, 0.5);
      r.add(WHITE_SX, WHITE_SY, 1, 1, x - 3, y - 1, 7, 1, C.RUST, 1);
      r.add(WHITE_SX, WHITE_SY, 1, 1, x - 2, y - 2, 5, 1, body, 1);
      r.add(WHITE_SX, WHITE_SY, 1, 1, x - 1, y - 3, 3, 1, C.WHITE, 1);
      r.add(WHITE_SX, WHITE_SY, 1, 1, x - 1, y - 4, 3, 1, body, 1);
      r.add(WHITE_SX, WHITE_SY, 1, 1, x, y - 5, 1, 1, body, 1);
    }
  }

  _entities(m, camX, camY) {
    const r = this.r, ps = m.players, b = m.ball, alpha = this.alpha;
    const keys = this.keys, order = this.order;
    // entity ids: 0..9 players, 10 ball, 11 left goal, 12 right goal
    for (let i = 0; i < 10; i++) keys[i] = ps[i].py + (ps[i].y - ps[i].py) * alpha;
    const bx = Math.round(b.px + (b.x - b.px) * alpha);
    const byf = b.py + (b.y - b.py) * alpha;
    const by = Math.round(byf);
    const bz = Math.round(b.pz + (b.z - b.pz) * alpha);
    keys[10] = byf + 0.2;
    keys[11] = GOAL_KEY; keys[12] = GOAL_KEY;
    for (let i = 0; i < 13; i++) order[i] = i;
    for (let i = 1; i < 13; i++) {          // insertion sort: nearly sorted frame to frame
      const id = order[i], k = keys[id];
      let j = i - 1;
      while (j >= 0 && keys[order[j]] > k) { order[j + 1] = order[j]; j--; }
      order[j + 1] = id;
    }

    // Shadows first, on the grass.
    const SP = SPR.SHADOW_P;
    for (let i = 0; i < 10; i++) {
      const p = ps[i];
      if (p.off) continue;                     // out of the drill (training)
      const x = Math.round(p.px + (p.x - p.px) * alpha), y = Math.round(keys[i]);
      r.add(SP[0], SP[1], 12, 5, x - 6 - camX, y - 3 - camY, 12, 5, -1, 0.42);
    }
    if (this.marks !== null) this._marks(camX, camY);
    if (bz < 10) {
      const SB = SPR.SHADOW_B;
      r.add(SB[0], SB[1], 6, 3, bx - 3 - camX, by - 1 - camY, 6, 3, -1, 0.5);
    } else {
      const SB = SPR.SHADOW_B2;
      r.add(SB[0], SB[1], 4, 2, bx - 2 - camX, by - camY, 4, 2, -1, 0.4);
    }

    const G = SPR.GOAL;
    for (let n = 0; n < 13; n++) {
      const id = order[n];
      if (id < 10) {
        const p = ps[id];
        if (p.off) continue;
        const c = KIT.cell[p.sheet];             // feet anchor: bottom-centre of the cell
        const x = Math.round(p.px + (p.x - p.px) * alpha) - (c >> 1) - camX;
        const y = Math.round(keys[id]) - (c - 1) - p.jump - camY;
        if (x < -c || x > VIEW_W || y < -c || y > VIEW_H) continue;
        const sx = KIT.x[p.sheet] + p.frame * c, sy = KIT.y[p.sheet] + p.dir * c;
        if (p.flip) r.add(sx + c, sy, -c, c, x, y, c, c, -1, 1);
        else r.add(sx, sy, c, c, x, y, c, c, -1, 1);
      } else if (id === 10) {
        const f = Math.floor(b.roll / 3) & 3, bt = this.ballTint;
        if (bz > 16) {
          const S = SPR.BALL_BIG;
          r.add(S[0] + f * 8, S[1], 8, 8, bx - 4 - camX, by - 6 - bz - camY, 8, 8, bt, 1);
        } else {
          const S = SPR.BALL;
          r.add(S[0] + f * 8, S[1], 6, 6, bx - 3 - camX, by - 4 - bz - camY, 6, 6, bt, 1);
        }
      } else if (id === 11) {
        r.add(G[0], G[1], 16, 80, FIELD.x0 - 14 - camX, FIELD.cy - GOAL.half - GOAL.height - camY, 16, 80, -1, 1);
      } else {
        r.add(G[0] + 16, G[1], -16, 80, FIELD.x1 - 1 - camX, FIELD.cy - GOAL.half - GOAL.height - camY, 16, 80, -1, 1);
      }
    }
  }
}
