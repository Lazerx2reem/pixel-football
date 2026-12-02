// Procedural art. Everything is drawn into palette-index buffers (so it is
// palette-exact by construction) and then converted to RGBA canvases that the
// renderer uploads as the sprite atlas and the pitch layer.
//
// If /assets/atlas.json lists externally generated art (see tools/build_atlas.py)
// those regions are painted over the procedural ones by name - the layout below
// is the contract between the two.

import { WORLD_W, WORLD_H, FIELD, WALL_PAD, GOAL, AREA_R, CENTRE_R, CAGE } from './config.js';
import { C, PAL_U8 } from './palette.js';
import { Rng } from './sim/rng.js';

export const ATLAS_W = 1024;
export const ATLAS_H = 1024;

// Player sheets: 12 columns x 3 rows of 16x16 cells, stacked vertically.
//   rows: 0 facing down, 1 facing up, 2 facing right (mirror for left)
//   cols: idle 0-1, run 2-5, kick 6-7, tackle 8-9, celebrate 10-11
//   sheets (default modes): 0-2 home outfield, 3 home keeper, 4-6 away outfield,
//   7 away keeper. Sheets 8-9 are only used by club and career matches, where every sheet is
//   repainted by paintKits (sheet = teamIdx * 5 + slot); 10-15 are their substitutes' (createMatch
//   `bench`: 10 + teamIdx * 3 + j), painted with them at kick-off.
export const CELL = 16;
export const SHEET_COLS = 12;
export const SHEET_H = 48;
export const FR = { IDLE: 0, RUN: 2, KICK: 6, TACKLE: 8, CELE: 10 };

// Where each player sheet sits in the atlas and how big its square cells are. The
// code-drawn sheets use 16px cells. Generated sheets may use larger cells (up to 32);
// those go in the lower half of the atlas (see applyExternalArt) and the scene reads
// the cell size from here.
export const KIT_COUNT = 16;
export const KIT_BIG_Y = 512;
export const KIT = {
  x: new Int16Array(KIT_COUNT), y: new Int16Array(KIT_COUNT), cell: new Int16Array(KIT_COUNT),
};
for (let i = 0; i < KIT_COUNT; i++) { KIT.x[i] = 0; KIT.y[i] = i * SHEET_H; KIT.cell[i] = CELL; }

export const SPR = {
  WHITE: [201, 1, 1, 1],
  CHECKER: [208, 0, 16, 16],
  BALL: [228, 0, 6, 6],        // 4 frames, 8px apart
  BALL_BIG: [228, 8, 8, 8],    // 4 frames, 8px apart
  SHADOW_P: [264, 0, 12, 5],
  SHADOW_B: [280, 0, 6, 3],
  SHADOW_B2: [288, 0, 4, 2],
  MARKER: [296, 0, 7, 5],
  FLASH: [304, 0, 3, 3],
  FONT: [200, 24, 6, 8],       // 16 columns x 4 rows, ASCII 32..95
  CROWD: [304, 24, 16, 16],    // 3 frames across, 4 variants down
  CROWD_BACK: [352, 24, 16, 16], // 2 frames down
  GOAL: [200, 96, 16, 80],
  TOWER: [224, 96, 12, 56],
  EMBLEM: [240, 96, 24, 24],
  // Touch controls (src/touch.js): the stick's base (a 50% dithered disc and its rim, radius
  // 20) and knob (a solid disc and its rim, radius 8). White masks, tinted at draw time.
  TOUCH_BASE: [400, 0, 41, 41],
  TOUCH_RIM: [444, 0, 41, 41],
  TOUCH_KNOB: [488, 0, 17, 17],
  TOUCH_KNOB_RIM: [488, 20, 17, 17],
  // The cage's front fence (scene.js _fence): a 16 px wide tile of diamond mesh, a white mask
  // (tinted at draw time), tiling across and down every 4 px.
  FENCE: [520, 0, 16, 32],
};

// Regions that external art may override, by name.
export const NAMED_REGIONS = {
  kit0: [0, 0, 192, 48], kit1: [0, 48, 192, 48], kit2: [0, 96, 192, 48], kit3: [0, 144, 192, 48],
  kit4: [0, 192, 192, 48], kit5: [0, 240, 192, 48], kit6: [0, 288, 192, 48], kit7: [0, 336, 192, 48],
  kit8: [0, 384, 192, 48], kit9: [0, 432, 192, 48],
  ball: [228, 0, 32, 6],
  ball_big: [228, 8, 32, 8],
  crowd: [304, 24, 48, 64],
  goal: [200, 96, 16, 80],
  tower: [224, 96, 12, 56],
  emblem: [240, 96, 24, 24],
};

// ---- index-buffer drawing ---------------------------------------------------
class Pix {
  constructor(w, h) {
    this.w = w; this.h = h;
    this.d = new Uint8Array(w * h).fill(C.NONE);
  }
  clear() { this.d.fill(C.NONE); return this; }
  set(x, y, c) { if (x >= 0 && y >= 0 && x < this.w && y < this.h) this.d[y * this.w + x] = c; }
  get(x, y) { return (x >= 0 && y >= 0 && x < this.w && y < this.h) ? this.d[y * this.w + x] : C.NONE; }
  rect(x, y, w, h, c) {
    for (let j = y; j < y + h; j++) for (let i = x; i < x + w; i++) this.set(i, j, c);
  }
  disc(cx, cy, r, c) {
    const r2 = r * r;
    for (let j = Math.floor(cy - r); j <= Math.ceil(cy + r); j++)
      for (let i = Math.floor(cx - r); i <= Math.ceil(cx + r); i++) {
        const dx = i + 0.5 - cx, dy = j + 0.5 - cy;
        if (dx * dx + dy * dy <= r2) this.set(i, j, c);
      }
  }
  // 1px outline around every opaque pixel (4-neighbourhood).
  outline(c) {
    const src = this.d.slice();
    const w = this.w, h = this.h;
    const op = (x, y) => x >= 0 && y >= 0 && x < w && y < h && src[y * w + x] !== C.NONE;
    for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) {
      if (src[y * w + x] !== C.NONE) continue;
      if (op(x - 1, y) || op(x + 1, y) || op(x, y - 1) || op(x, y + 1)) this.d[y * w + x] = c;
    }
    return this;
  }
  blit(dst, dx, dy) {
    for (let y = 0; y < this.h; y++) for (let x = 0; x < this.w; x++) {
      dst.set(dx + x, dy + y, this.d[y * this.w + x]);
    }
  }
  // Circle outline (midpoint), optionally clipped by a predicate.
  ring(cx, cy, r, c, clip) {
    let x = r, y = 0, err = 1 - r;
    const put = (px, py) => { if (!clip || clip(px, py)) this.set(px, py, c); };
    while (x >= y) {
      put(cx + x, cy + y); put(cx - x, cy + y); put(cx + x, cy - y); put(cx - x, cy - y);
      put(cx + y, cy + x); put(cx - y, cy + x); put(cx + y, cy - x); put(cx - y, cy - x);
      y++;
      if (err < 0) err += 2 * y + 1; else { x--; err += 2 * (y - x) + 1; }
    }
  }
  // RGBA bytes (w x h x 4) into dst; C.NONE pixels transparent black.
  rgba(dst) {
    for (let i = 0; i < this.d.length; i++) {
      const c = this.d[i], o = i * 4;
      if (c === C.NONE) { dst[o] = dst[o + 1] = dst[o + 2] = dst[o + 3] = 0; continue; }
      dst[o] = PAL_U8[c * 3]; dst[o + 1] = PAL_U8[c * 3 + 1]; dst[o + 2] = PAL_U8[c * 3 + 2]; dst[o + 3] = 255;
    }
    return dst;
  }
  toCanvas() {
    const cv = makeCanvas(this.w, this.h);
    const ctx = cv.getContext('2d');
    const img = ctx.createImageData(this.w, this.h);
    const o = img.data;
    for (let i = 0; i < this.d.length; i++) {
      const c = this.d[i];
      if (c === C.NONE) continue;
      o[i * 4] = PAL_U8[c * 3]; o[i * 4 + 1] = PAL_U8[c * 3 + 1]; o[i * 4 + 2] = PAL_U8[c * 3 + 2];
      o[i * 4 + 3] = 255;
    }
    ctx.putImageData(img, 0, 0);
    return cv;
  }
}

function makeCanvas(w, h) {
  const cv = document.createElement('canvas');
  cv.width = w; cv.height = h;
  return cv;
}

// ---- kits -------------------------------------------------------------------
const LOOKS = [
  { skin: C.SKIN, skinD: C.TAN, hair: C.BROWN0 },
  { skin: C.TAN, skinD: C.BROWN1, hair: C.INK },
  { skin: C.SKIN, skinD: C.TAN, hair: C.YELLOW },
  { skin: C.BROWN1, skinD: C.BROWN0, hair: C.INK },
  { skin: C.SKIN, skinD: C.TAN, hair: C.RUST },
];
const HOME = { shirt: C.SKY, shirtD: C.BLUE, shorts: C.CHALK, socks: C.PALE, trim: C.WHITE, boots: C.INK };
const AWAY = { shirt: C.RED, shirtD: C.MAROON, shorts: C.NIGHT, socks: C.SALMON, trim: C.CREAM, boots: C.INK };
const HOME_GK = { shirt: C.YELLOW, shirtD: C.ORANGE, shorts: C.NIGHT, socks: C.YELLOW, trim: C.INK, boots: C.INK, glove: C.WHITE };
const AWAY_GK = { shirt: C.LIME, shirtD: C.G4, shorts: C.NIGHT, socks: C.LIME, trim: C.INK, boots: C.INK, glove: C.WHITE };

const KITS = [
  { ...HOME, ...LOOKS[0] }, { ...HOME, ...LOOKS[1] }, { ...HOME, ...LOOKS[2] }, { ...HOME_GK, ...LOOKS[4] },
  { ...AWAY, ...LOOKS[3] }, { ...AWAY, ...LOOKS[0] }, { ...AWAY, ...LOOKS[4] }, { ...AWAY_GK, ...LOOKS[1] },
];

// ---- player frames ----------------------------------------------------------
// Feet anchor is the bottom-centre of the cell (x=8, y=15).

function legFB(t, x, pose, k) {
  if (pose === 0) {            // planted
    t.rect(x, 13, 2, 1, k.skin); t.rect(x, 14, 2, 1, k.socks); t.rect(x, 15, 2, 1, k.boots);
  } else if (pose === 1) {     // lifted
    t.rect(x, 13, 2, 1, k.socks); t.rect(x, 14, 2, 1, k.boots);
  } else if (pose === 2) {     // swung out to the side (kick)
    const s = x < 8 ? -1 : 1;
    t.rect(x, 13, 2, 1, k.skin); t.rect(x + s, 14, 2, 1, k.socks); t.rect(x + s * 2, 14, 2, 1, k.boots);
    t.set(x + s * 2 + (s > 0 ? 1 : 0), 13, k.boots);
  }
}

function armFB(t, x, pose, b, k) {
  const hand = k.glove !== undefined ? k.glove : k.skin;
  if (pose === 0) { t.set(x, 7 + b, k.shirtD); t.set(x, 8 + b, k.skin); t.set(x, 9 + b, hand); }
  else if (pose === 1) { t.set(x, 7 + b, k.shirtD); t.set(x, 8 + b, hand); }
  else if (pose === 2) {       // raised
    t.set(x, 7 + b, k.shirtD); t.set(x, 6 + b, k.shirtD);
    t.set(x, 5 + b, k.skin); t.set(x, 4 + b, k.skin); t.set(x, 3 + b, hand);
  } else if (pose === 3) {     // out wide (keeper ready / kick balance)
    const s = x < 8 ? -1 : 1;
    t.set(x, 7 + b, k.shirtD); t.set(x + s, 8 + b, k.skin); t.set(x + s, 9 + b, hand);
  }
}

function humanFB(t, back, k, o) {
  const b = o.bob;
  legFB(t, 5, o.lL, k); legFB(t, 9, o.lR, k);
  t.rect(5, 11 + b, 6, 2, k.shorts);
  t.rect(5, 7 + b, 6, 4, k.shirt);
  t.rect(5, 10 + b, 6, 1, k.shirtD);
  armFB(t, 4, o.aL, b, k); armFB(t, 11, o.aR, b, k);
  t.rect(5, 2 + b, 6, 5, k.skin);
  t.rect(5, 1 + b, 6, 2, k.hair);
  if (back) {
    t.rect(5, 1 + b, 6, 4, k.hair);
    t.set(5, 5 + b, k.hair); t.set(10, 5 + b, k.hair);
    t.rect(7, 8 + b, 2, 2, k.trim);          // shirt number blob
  } else {
    t.set(5, 3 + b, k.hair); t.set(10, 3 + b, k.hair);
    t.set(6, 4 + b, C.INK); t.set(9, 4 + b, C.INK);
    t.rect(6, 6 + b, 4, 1, k.skinD);
    t.rect(7, 7 + b, 2, 1, k.trim);          // collar
  }
}

function humanSide(t, k, o) {
  const b = o.bob;
  const hand = k.glove !== undefined ? k.glove : k.skin;
  // legs
  if (o.legs === 0) {          // standing
    t.rect(7, 13, 2, 1, k.skin); t.rect(7, 14, 2, 1, k.socks); t.rect(7, 15, 3, 1, k.boots);
  } else if (o.legs === 1) {   // stride: front leg reaching, back leg trailing
    t.set(9, 13, k.skin); t.set(10, 14, k.socks); t.rect(10, 15, 2, 1, k.boots);
    t.set(7, 13, k.skinD); t.set(6, 14, k.socks); t.rect(4, 14, 2, 1, k.boots);
  } else if (o.legs === 2) {   // passing: knee up
    t.rect(7, 13, 2, 1, k.skin); t.rect(7, 14, 2, 1, k.socks); t.rect(7, 15, 3, 1, k.boots);
    t.set(9, 13, k.socks); t.set(10, 13, k.boots);
  } else if (o.legs === 3) {   // wide stride
    t.set(9, 13, k.skin); t.set(10, 13, k.socks); t.set(11, 14, k.socks); t.rect(11, 15, 2, 1, k.boots);
    t.set(7, 13, k.skinD); t.set(6, 13, k.socks); t.set(5, 14, k.socks); t.rect(3, 14, 2, 1, k.boots);
  } else if (o.legs === 4) {   // kick: leg swung through
    t.set(7, 13, k.skinD); t.set(7, 14, k.socks); t.rect(7, 15, 2, 1, k.boots);
    t.set(9, 13, k.skin); t.rect(10, 13, 2, 1, k.socks); t.rect(12, 12, 1, 2, k.boots); t.set(13, 12, k.boots);
  } else if (o.legs === 5) {   // wind-up: leg cocked back
    t.set(8, 13, k.skin); t.set(8, 14, k.socks); t.rect(8, 15, 2, 1, k.boots);
    t.set(6, 13, k.skinD); t.set(5, 13, k.socks); t.set(4, 12, k.boots); t.set(4, 13, k.boots);
  }
  t.rect(6, 11 + b, 5, 2, k.shorts);
  t.rect(6, 7 + b, 5, 4, k.shirt);
  t.rect(6, 10 + b, 5, 1, k.shirtD);
  t.rect(6, 7 + b, 1, 4, k.shirtD);
  // arm
  if (o.arm === 0) { t.set(8, 8 + b, k.shirtD); t.set(8, 9 + b, k.skin); t.set(8, 10 + b, hand); }
  else if (o.arm === 1) { t.set(9, 8 + b, k.shirtD); t.set(10, 9 + b, k.skin); t.set(11, 9 + b, hand); }
  else if (o.arm === -1) { t.set(7, 8 + b, k.shirtD); t.set(6, 9 + b, k.skin); t.set(5, 9 + b, hand); }
  // head
  t.rect(6, 2 + b, 5, 5, k.skin);
  t.rect(6, 1 + b, 5, 2, k.hair);
  t.rect(6, 3 + b, 2, 2, k.hair);
  t.set(9, 4 + b, C.INK);
  t.rect(8, 6 + b, 3, 1, k.skinD);
}

function tackleFrame(t, dir, k, v) {
  const hand = k.glove !== undefined ? k.glove : k.skin;
  if (dir === 2) {             // sliding right: body low, leg leading
    t.rect(3, 7 + v, 4, 4, k.skin); t.rect(3, 6 + v, 4, 2, k.hair); t.set(3, 8 + v, k.hair);
    t.set(5, 9 + v, C.INK);
    t.rect(6, 10, 5, 3, k.shirt); t.rect(6, 12, 5, 1, k.shirtD);
    t.set(5, 12, k.skin); t.set(4, 13, hand);
    t.rect(9, 12, 3, 2, k.shorts);
    t.rect(11, 14, 2, 1, k.skin); t.set(13, 14, k.socks); t.rect(14, 13, 1, 2, k.boots);
    t.set(10, 14, k.socks); t.set(11, 13, k.boots);
  } else if (dir === 0) {      // sliding toward camera
    t.rect(5, 5 + v, 6, 5, k.skin); t.rect(5, 4 + v, 6, 2, k.hair);
    t.set(6, 7 + v, C.INK); t.set(9, 7 + v, C.INK);
    t.rect(4, 10, 8, 3, k.shirt); t.rect(4, 12, 8, 1, k.shirtD);
    t.set(3, 11, k.skin); t.set(12, 11, k.skin); t.set(3, 12, hand); t.set(12, 12, hand);
    t.rect(6, 13, 4, 1, k.shorts);
    t.rect(4, 13, 2, 1, k.socks); t.rect(10, 13, 2, 1, k.socks);
    t.rect(4, 14, 2, 2, k.boots); t.rect(10, 14, 2, 2, k.boots);
  } else {                     // sliding away
    t.rect(4, 9, 2, 1, k.boots); t.rect(10, 9, 2, 1, k.boots);
    t.rect(5, 6 + v, 6, 5, k.hair);
    t.rect(4, 11, 8, 3, k.shirt); t.rect(4, 13, 8, 1, k.shirtD);
    t.rect(7, 11, 2, 2, k.trim);
    t.set(3, 12, k.skin); t.set(12, 12, k.skin); t.set(3, 13, hand); t.set(12, 13, hand);
    t.rect(5, 14, 6, 2, k.shorts);
  }
}

function playerFrame(t, dir, col, k) {
  t.clear();
  if (col >= FR.CELE) {
    // Celebrations always face the camera.
    const f = col - FR.CELE;
    humanFB(t, false, k, { bob: f, lL: f ? 1 : 0, lR: 0, aL: 2, aR: 2 });
  } else if (col >= FR.TACKLE) {
    tackleFrame(t, dir, k, col - FR.TACKLE);
  } else if (dir === 2) {
    let o;
    switch (col) {
      case 0: o = { bob: 0, legs: 0, arm: 0 }; break;
      case 1: o = { bob: 1, legs: 0, arm: 0 }; break;
      case 2: o = { bob: 0, legs: 1, arm: -1 }; break;
      case 3: o = { bob: 1, legs: 2, arm: 0 }; break;
      case 4: o = { bob: 0, legs: 3, arm: 1 }; break;
      case 5: o = { bob: 1, legs: 0, arm: 0 }; break;
      case 6: o = { bob: 0, legs: 5, arm: 1 }; break;
      default: o = { bob: 0, legs: 4, arm: -1 }; break;
    }
    humanSide(t, k, o);
  } else {
    let o;
    switch (col) {
      case 0: o = { bob: 0, lL: 0, lR: 0, aL: 0, aR: 0 }; break;
      case 1: o = { bob: 1, lL: 0, lR: 0, aL: 0, aR: 0 }; break;
      case 2: o = { bob: 1, lL: 0, lR: 1, aL: 1, aR: 0 }; break;
      case 3: o = { bob: 0, lL: 0, lR: 0, aL: 0, aR: 0 }; break;
      case 4: o = { bob: 1, lL: 1, lR: 0, aL: 0, aR: 1 }; break;
      case 5: o = { bob: 0, lL: 0, lR: 0, aL: 0, aR: 0 }; break;
      case 6: o = { bob: 0, lL: 0, lR: 1, aL: 3, aR: 3 }; break;
      default: o = { bob: 0, lL: 0, lR: 2, aL: 3, aR: 3 }; break;
    }
    humanFB(t, dir === 1, k, o);
  }
  t.outline(C.INK);
}

// ---- font -------------------------------------------------------------------
// 5x7 glyphs for ASCII 32..95, one string of 35 bits per glyph, row-major.
const GLYPHS = {
  ' ': '00000000000000000000000000000000000',
  '!': '00100001000010000100001000000000100',
  '"': '01010010100101000000000000000000000',
  '#': '01010010101111101010111110101001010',
  '$': '00100011111010001110001011111000100',
  '%': '11000110010001000100010001001100011',
  '&': '01100100101010001000101011001001101',
  "'": '00100001000100000000000000000000000',
  '(': '00010001000100001000010000010000010',
  ')': '01000001000001000010000100010001000',
  '*': '00000101010111011111011101010100000',
  '+': '00000001000010011111001000010000000',
  ',': '00000000000000000000011000010001000',
  '-': '00000000000000011111000000000000000',
  '.': '00000000000000000000000000110001100',
  '/': '00001000010001000100010001000010000',
  '0': '01110100011001110101110011000101110',
  '1': '00100011000010000100001000010001110',
  '2': '01110100010000100010001000100011111',
  '3': '11110000010000101110000010000111110',
  '4': '00010001100101010010111110001000010',
  '5': '11111100001111000001000011000101110',
  '6': '00110010001000011110100011000101110',
  '7': '11111000010001000100010000100001000',
  '8': '01110100011000101110100011000101110',
  '9': '01110100011000101111000010001001100',
  ':': '00000011000110000000011000110000000',
  ';': '00000011000110000000011000010001000',
  '<': '00010001000100010000010000010000010',
  '=': '00000000001111100000111110000000000',
  '>': '01000001000001000001000100010001000',
  '?': '01110100010000100010001000000000100',
  '@': '01110100010000101101101011010101110',
  'A': '01110100011000111111100011000110001',
  'B': '11110100011000111110100011000111110',
  'C': '01110100011000010000100001000101110',
  'D': '11110100011000110001100011000111110',
  'E': '11111100001000011110100001000011111',
  'F': '11111100001000011110100001000010000',
  'G': '01110100011000010111100011000101111',
  'H': '10001100011000111111100011000110001',
  'I': '01110001000010000100001000010001110',
  'J': '00111000100001000010000101001001100',
  'K': '10001100101010011000101001001010001',
  'L': '10000100001000010000100001000011111',
  'M': '10001110111010110101100011000110001',
  'N': '10001110011010110011100011000110001',
  'O': '01110100011000110001100011000101110',
  'P': '11110100011000111110100001000010000',
  'Q': '01110100011000110001101011001001101',
  'R': '11110100011000111110101001001010001',
  'S': '01111100001000001110000010000111110',
  'T': '11111001000010000100001000010000100',
  'U': '10001100011000110001100011000101110',
  'V': '10001100011000110001100010101000100',
  'W': '10001100011000110101101011101110001',
  'X': '10001100010101000100010101000110001',
  'Y': '10001100010101000100001000010000100',
  'Z': '11111000010001000100010001000011111',
  '[': '01110010000100001000010000100001110',
  '\\': '10000100000100000100000100000100001',
  ']': '01110000100001000010000100001001110',
  '^': '00100010101000100000000000000000000',
  '_': '00000000000000000000000000000011111',
};

function drawFont(A) {
  const [fx, fy, cw, ch] = SPR.FONT;
  for (let code = 32; code < 96; code++) {
    const g = GLYPHS[String.fromCharCode(code)];
    if (!g) continue;
    const i = code - 32;
    const ox = fx + (i % 16) * cw, oy = fy + ((i / 16) | 0) * ch;
    for (let r = 0; r < 7; r++) for (let c = 0; c < 5; c++) {
      if (g.charCodeAt(r * 5 + c) === 49) A.set(ox + c, oy + r, C.WHITE);
    }
  }
}

// ---- misc sprites -----------------------------------------------------------
function drawBall(A) {
  // Small ball: 6x6 including outline. The dark panel walks around for a rolling look.
  const spots = [[2, 2], [3, 2], [3, 3], [2, 3]];
  for (let f = 0; f < 4; f++) {
    const t = new Pix(6, 6);
    t.rect(1, 1, 4, 4, C.WHITE);
    t.set(4, 4, C.PALE); t.set(3, 4, C.PALE); t.set(4, 3, C.PALE);
    t.set(spots[f][0], spots[f][1], C.SLATE);
    t.set(spots[(f + 2) % 4][0] === 2 ? 1 : 4, spots[(f + 2) % 4][1] === 2 ? 1 : 4, C.STEEL);
    // round the corners
    t.set(0, 0, C.NONE);
    const o = new Pix(6, 6);
    t.blit(o, 0, 0);
    for (let y = 0; y < 6; y++) for (let x = 0; x < 6; x++) {
      const edge = x === 0 || y === 0 || x === 5 || y === 5;
      const corner = (x === 0 || x === 5) && (y === 0 || y === 5);
      if (corner) o.set(x, y, C.NONE); else if (edge) o.set(x, y, C.INK);
    }
    o.blit(A, SPR.BALL[0] + f * 8, SPR.BALL[1]);

    // Big ball (airborne): 8x8.
    const b = new Pix(8, 8);
    b.disc(4, 4, 3.2, C.WHITE);
    b.set(5, 5, C.PALE); b.set(4, 5, C.PALE); b.set(5, 4, C.PALE);
    const bs = [[3, 2], [4, 3], [3, 4], [2, 3]][f];
    b.set(bs[0], bs[1], C.SLATE); b.set(bs[0] + 1, bs[1], C.SLATE);
    b.outline(C.INK);
    b.blit(A, SPR.BALL_BIG[0] + f * 8, SPR.BALL_BIG[1]);
  }
}

function drawShadows(A) {
  const p = new Pix(12, 5);
  p.rect(2, 0, 8, 5, C.INK); p.rect(0, 1, 12, 3, C.INK); p.rect(1, 0, 10, 1, C.NONE);
  p.rect(1, 4, 10, 1, C.NONE); p.rect(3, 0, 6, 1, C.INK); p.rect(3, 4, 6, 1, C.INK);
  p.rect(1, 1, 10, 3, C.INK);
  p.blit(A, SPR.SHADOW_P[0], SPR.SHADOW_P[1]);
  const b = new Pix(6, 3);
  b.rect(1, 0, 4, 3, C.INK); b.rect(0, 1, 6, 1, C.INK);
  b.blit(A, SPR.SHADOW_B[0], SPR.SHADOW_B[1]);
  const s = new Pix(4, 2);
  s.rect(0, 0, 4, 2, C.INK);
  s.blit(A, SPR.SHADOW_B2[0], SPR.SHADOW_B2[1]);
}

function drawUiBits(A) {
  A.rect(200, 0, 4, 4, C.WHITE);
  // 50% checker for palette-exact dimming of the screen.
  const [cx, cy] = SPR.CHECKER;
  for (let y = 0; y < 16; y++) for (let x = 0; x < 16; x++) if ((x + y) & 1) A.set(cx + x, cy + y, C.WHITE);
  // Player marker: small down arrow (white, tinted at draw time).
  const [mx, my] = SPR.MARKER;
  A.rect(mx, my, 7, 2, C.WHITE); A.rect(mx + 1, my + 2, 5, 1, C.WHITE);
  A.rect(mx + 2, my + 3, 3, 1, C.WHITE); A.set(mx + 3, my + 4, C.WHITE);
  // Camera flash sparkle.
  const [fx, fy] = SPR.FLASH;
  A.set(fx + 1, fy, C.WHITE); A.set(fx, fy + 1, C.WHITE); A.set(fx + 1, fy + 1, C.WHITE);
  A.set(fx + 2, fy + 1, C.WHITE); A.set(fx + 1, fy + 2, C.WHITE);
}

// The touch stick's discs: inside the rim (midpoint circle) a checker (base) or solid (knob).
function drawTouchBits(A) {
  const disc = (spr, rim, R, dither) => {
    const [x0, y0] = spr, [rx, ry] = rim, S = 2 * R + 1;
    const ring = new Pix(S, S);
    ring.ring(R, R, R, C.WHITE);
    ring.blit(A, rx, ry);
    for (let j = 0; j < S; j++) for (let i = 0; i < S; i++) {
      const dx = i - R, dy = j - R;
      if (dx * dx + dy * dy >= (R - 0.5) * (R - 0.5) || ring.get(i, j) !== C.NONE) continue;
      if (!dither || ((i + j) & 1) === 0) A.set(x0 + i, y0 + j, C.WHITE);
    }
  };
  disc(SPR.TOUCH_BASE, SPR.TOUCH_RIM, 20, true);
  disc(SPR.TOUCH_KNOB, SPR.TOUCH_KNOB_RIM, 8, false);
}

function drawCrowd(A, rnd) {
  const shirtSets = [
    [C.SKY, C.BLUE, C.SKY, C.CHALK, C.STEEL, C.SKY],
    [C.RED, C.MAROON, C.RED, C.SALMON, C.GREY, C.RED],
    [C.STEEL, C.YELLOW, C.SLATE, C.SKY, C.PURPLE, C.SILVER],
    [C.GREY, C.RED, C.SLATE, C.ORANGE, C.STEEL, C.PALE],
  ];
  const skins = [C.SKIN, C.TAN, C.BROWN1, C.SKIN];
  const hairs = [C.BROWN0, C.INK, C.INK, C.RUST, C.YELLOW];
  for (let v = 0; v < 4; v++) {
    // Six spectators per tile in two staggered rows; fix their looks per variant.
    const people = [];
    for (let i = 0; i < 6; i++) {
      people.push({
        x: (i % 3) * 5 + (i < 3 ? 0 : 2), y: i < 3 ? 1 : 9,
        shirt: shirtSets[v][i], skin: skins[(rnd.next() * 4) | 0], hair: hairs[(rnd.next() * 5) | 0],
        phase: (rnd.next() * 3) | 0,
      });
    }
    for (let f = 0; f < 3; f++) {
      const t = new Pix(16, 16);
      for (const p of people) {
        const st = (f + p.phase) % 3;        // 0 sit, 1 bob, 2 arms up
        const up = st === 0 ? 0 : 1;
        const x = p.x, y = p.y - up;
        const wrap = (px, py, c) => t.set(((px % 16) + 16) % 16, py, c);
        for (let i = 0; i < 5; i++) for (let j = 0; j < 4; j++) wrap(x + i, y + 3 + j, p.shirt);
        for (let i = 1; i < 4; i++) { wrap(x + i, y, p.hair); wrap(x + i, y + 1, p.skin); wrap(x + i, y + 2, p.skin); }
        if (st === 2) { wrap(x, y + 1, p.skin); wrap(x, y + 2, p.skin); wrap(x + 4, y + 1, p.skin); wrap(x + 4, y + 2, p.skin); }
      }
      t.blit(A, SPR.CROWD[0] + f * 16, SPR.CROWD[1] + v * 16);
    }
  }
  // Foreground silhouettes, seen from behind (bottom of the screen).
  for (let f = 0; f < 2; f++) {
    const t = new Pix(16, 16);
    const heads = [[1, 4 + f, C.INK], [9, 5 - f, C.NIGHT]];
    for (const [x, y, c] of heads) {
      t.rect(x + 1, y, 4, 4, c);
      t.rect(x, y + 1, 6, 2, c);
      t.rect(x - 1, y + 4, 8, 12, c);
      t.rect(x, y + 4, 6, 1, c === C.INK ? C.NIGHT : C.NAVY);
    }
    t.blit(A, SPR.CROWD_BACK[0], SPR.CROWD_BACK[1] + f * 16);
  }
}

function drawGoal(A) {
  // Left-hand goal; the right one is drawn mirrored. Local x=14 is the goal line.
  const t = new Pix(16, 80);
  const roof = GOAL.half * 2;          // rows 0..60 are the roof net seen from above
  const H = roof + GOAL.height;        // 78: ground at the near post
  for (let y = 1; y < roof; y++) for (let x = 2; x < 14; x++) {
    if ((x + y) % 4 === 0 || (x - y + 80) % 4 === 0) t.set(x, y, C.PALE);
  }
  for (let y = roof + 1; y < H; y++) for (let x = 2; x < 14; x++) {
    if (x % 2 === 0 || y % 3 === 0) t.set(x, y, C.STEEL);
  }
  t.rect(1, 0, 14, 1, C.SILVER);       // far top edge
  t.rect(1, roof, 14, 1, C.CHALK);     // near top edge
  t.rect(1, 0, 1, roof, C.SILVER);     // back top edge
  t.rect(1, roof, 1, GOAL.height, C.GREY);  // back stanchion
  t.rect(1, H, 13, 1, C.GREY);         // ground rail
  t.rect(14, 0, 2, roof, C.WHITE);     // crossbar
  t.rect(15, 0, 1, roof, C.PALE);
  t.rect(14, roof, 2, GOAL.height + 1, C.WHITE); // near post
  t.rect(15, roof, 1, GOAL.height + 1, C.SILVER);
  t.rect(14, GOAL.height, 2, 1, C.SILVER);       // hint of the far post's foot
  t.blit(A, SPR.GOAL[0], SPR.GOAL[1]);
}

function drawTower(A) {
  const t = new Pix(12, 56);
  t.rect(5, 9, 2, 47, C.SLATE);
  t.rect(5, 9, 1, 47, C.STEEL);
  for (let y = 14; y < 54; y += 8) { t.set(4, y, C.SLATE); t.set(7, y, C.SLATE); }
  t.rect(3, 54, 6, 2, C.NAVY);
  t.rect(0, 0, 12, 9, C.NAVY);
  t.rect(0, 0, 12, 1, C.SLATE);
  for (let j = 0; j < 2; j++) for (let i = 0; i < 3; i++) {
    t.rect(1 + i * 4, 2 + j * 3, 2, 2, C.WHITE);
    t.set(1 + i * 4 + 1, 2 + j * 3 + 1, C.CREAM);
  }
  t.blit(A, SPR.TOWER[0], SPR.TOWER[1]);
}

function drawEmblem(A) {
  const t = new Pix(24, 24);
  t.disc(12, 12, 10.5, C.WHITE);
  for (let y = 0; y < 24; y++) for (let x = 0; x < 24; x++) {
    if (t.get(x, y) === C.NONE) continue;
    const dx = x - 9, dy = y - 9;
    if (dx * dx + dy * dy > 150) t.set(x, y, C.PALE);
    if (dx * dx + dy * dy > 230) t.set(x, y, C.STEEL);
  }
  t.disc(12, 12, 3.2, C.NAVY);
  const spokes = [[12, 3], [20, 9], [17, 19], [7, 19], [4, 9]];
  for (const [x, y] of spokes) t.disc(x, y, 2.3, C.NAVY);
  // clip panels back to the ball
  const m = new Pix(24, 24); m.disc(12, 12, 10.5, 1);
  for (let i = 0; i < 576; i++) if (m.d[i] === C.NONE) t.d[i] = C.NONE;
  t.outline(C.INK);
  t.blit(A, SPR.EMBLEM[0], SPR.EMBLEM[1]);
}

// ---- atlas ------------------------------------------------------------------
export function buildAtlas() {
  const A = new Pix(ATLAS_W, ATLAS_H);
  const rnd = new Rng(7);
  const t = new Pix(CELL, CELL);
  for (let s = 0; s < KITS.length; s++) {
    for (let dir = 0; dir < 3; dir++) for (let col = 0; col < SHEET_COLS; col++) {
      playerFrame(t, dir, col, KITS[s]);
      t.blit(A, col * CELL, s * SHEET_H + dir * CELL);
    }
  }
  drawUiBits(A);
  drawBall(A);
  drawShadows(A);
  drawFont(A);
  drawCrowd(A, rnd);
  drawGoal(A);
  drawTower(A);
  drawEmblem(A);
  drawTouchBits(A);
  drawFence(A);
  return A.toCanvas();
}

// The cage's front fence mesh: two families of diagonals 4 px apart (chain-link diamonds).
function drawFence(A) {
  const [fx, fy, fw, fh] = SPR.FENCE;
  for (let y = 0; y < fh; y++) for (let x = 0; x < fw; x++) {
    if (((x + y) & 3) === 0 || ((x - y) & 3) === 0) A.set(fx + x, fy + y, C.WHITE);
  }
}

// ---- pitch layer ------------------------------------------------------------
export function buildPitch() {
  const P = new Pix(WORLD_W, WORLD_H);
  const rnd = new Rng(1234);
  const { x0, y0, x1, y1, cx, cy } = FIELD;
  const gx0 = x0 - WALL_PAD, gx1 = x1 + WALL_PAD, gy0 = y0 - WALL_PAD, gy1 = y1 + WALL_PAD;

  // Concrete everywhere, with terrace steps.
  for (let y = 0; y < WORLD_H; y++) for (let x = 0; x < WORLD_W; x++) {
    let c = C.NIGHT;
    if (y % 16 === 15) c = C.NAVY;
    else if (rnd.next() < 0.04) c = C.INK;
    P.set(x, y, c);
  }

  // Grass with mowing stripes and a little noise.
  for (let y = gy0; y < gy1; y++) for (let x = gx0; x < gx1; x++) {
    const stripe = (Math.floor((x - x0 + 320) / 32) & 1) === 0;
    let c = stripe ? C.G3 : C.G2;
    const r = rnd.next();
    if (r < 0.06) c = stripe ? C.G2 : C.G1;
    else if (r > 0.95) c = stripe ? C.G4 : C.G3;
    // faint cross-cut band every 24px
    else if (((y - y0 + 240) % 48) < 2 && r < 0.5) c = stripe ? C.G4 : C.G3;
    P.set(x, y, c);
  }
  // Goal recesses: ground under the nets.
  for (let y = cy - GOAL.half; y <= cy + GOAL.half; y++) {
    for (let x = x0 - GOAL.depth; x < gx0; x++) P.set(x, y, C.G1);
    for (let x = gx1; x <= x1 + GOAL.depth; x++) P.set(x, y, C.G1);
    for (let x = gx0; x < x0; x++) if (rnd.next() < 0.5) P.set(x, y, C.G2);
    for (let x = x1 + 1; x < gx1; x++) if (rnd.next() < 0.5) P.set(x, y, C.G2);
  }

  // Line markings.
  const L = C.CHALK;
  P.rect(x0, y0, x1 - x0 + 1, 1, L); P.rect(x0, y1, x1 - x0 + 1, 1, L);
  P.rect(x0, y0, 1, y1 - y0 + 1, L); P.rect(x1, y0, 1, y1 - y0 + 1, L);
  P.rect(cx, y0, 1, y1 - y0 + 1, L);
  P.ring(cx, cy, CENTRE_R, L);
  P.rect(cx - 1, cy - 1, 3, 3, L);
  P.ring(x0, cy, AREA_R, L, (px) => px > x0);
  P.ring(x1, cy, AREA_R, L, (px) => px < x1);
  P.rect(x0 + 32, cy, 2, 2, L); P.rect(x1 - 33, cy, 2, 2, L);

  // Advertising boards along the top (they face the camera).
  const top = gy0 - 10;
  const boardBg = [C.NAVY, C.MAROON, C.SLATE, C.PURPLE, C.NIGHT, C.BLUE];
  const boardFg = [C.CHALK, C.CREAM, C.CYAN, C.YELLOW, C.PALE, C.WHITE];
  for (let x = gx0 - 3; x < gx1 + 3; x++) {
    const panel = Math.floor((x - gx0 + 3) / 58);
    const bg = boardBg[panel % boardBg.length];
    for (let y = top; y < gy0; y++) P.set(x, y, bg);
    P.set(x, top, C.PALE);
    P.set(x, gy0, C.G0);                     // contact shadow on the grass
    if ((x - gx0 + 3) % 58 === 0) for (let y = top; y < gy0; y++) P.set(x, y, C.INK);
  }
  for (let panel = 0; panel * 58 < gx1 - gx0; panel++) {
    // Fake lettering: chunky blocks of varying width.
    let x = gx0 + panel * 58 + 4;
    const end = gx0 + (panel + 1) * 58 - 8;
    const fg = boardFg[panel % boardFg.length];
    while (x < end) {
      const w = 2 + ((rnd.next() * 3) | 0);
      const kind = (rnd.next() * 3) | 0;
      for (let i = 0; i < w; i++) for (let j = 0; j < 5; j++) {
        const on = kind === 0 ? true : kind === 1 ? (i === 0 || j === 0 || j === 4) : (i === w - 1 || j === 2 || j === 0);
        if (on) P.set(x + i, top + 3 + j, fg);
      }
      x += w + 1 + (rnd.next() < 0.25 ? 3 : 0);
    }
  }

  // End boards (seen edge-on) with gaps for the goals, and the bottom boards.
  for (let y = top; y < gy1 + 6; y++) {
    if (y >= cy - GOAL.half - 1 && y <= cy + GOAL.half + 1) continue;
    P.rect(gx0 - 3, y, 3, 1, C.SLATE); P.set(gx0 - 1, y, C.STEEL);
    P.rect(gx1, y, 3, 1, C.SLATE); P.set(gx1, y, C.STEEL);
    if (y >= gy0 && y < gy1) { P.set(gx0, y, C.G0); P.set(gx1 - 1, y, C.G0); }
  }
  for (let x = gx0 - 3; x < gx1 + 3; x++) {
    P.set(x, gy1, C.STEEL);
    for (let y = gy1 + 1; y < gy1 + 6; y++) P.set(x, y, (x - gx0 + 3) % 58 === 0 ? C.INK : C.NAVY);
    P.set(x, gy1 + 6, C.INK);
  }
  return P.toCanvas();
}

// ---- weather pitch (phase 2.4) ---------------------------------------------------
// weatherPitch(src, dst, look): the pitch layer for a weather / time of day, as a transform of
// the plain pitch's RGBA pixels (src, WORLD_W x WORLD_H) into dst. It works on whatever the
// plain pitch is - the code-drawn one or external art (applyExternalArt) - by reading each
// pixel's palette index (the nearest colour for art that is not palette-exact), and writes
// palette colours only; pixels it does not change are copied as they are. look (from
// src/weather.js conditions): { mud, snow, stripes }, 0 / 1 each.
//   stripes  (DAY) the light mowing bands one green lighter: stronger stripes
//   mud      (RAIN) brown, churned patches in the goalmouths, the centre circle and a few
//            other spots, worn grass around them, the lines smudged there, and puddles
//   snow     (SNOW) the grass snow-grey (SILVER and PALE, CHALK flecks: the lit frame stays
//            short of white, so the WHITE snowflakes show), trampled PALE / STEEL in
//            the goalmouths and the centre; the lines are brushed clear: dark green on the
//            snow, so they stay visible; snow on the terrace steps
// Pure (no DOM); deterministic (its own Rng).
const G_LO = C.G1, G_HI = C.G5;                    // the grass greens the transform recolours

function nearestIndex(r, g, b) {
  let best = 0, bd = 1e9;
  for (let i = 0; i < 32; i++) {
    const dr = r - PAL_U8[i * 3], dg = g - PAL_U8[i * 3 + 1], db = b - PAL_U8[i * 3 + 2];
    const d = dr * dr * 0.3 + dg * dg * 0.5 + db * db * 0.2;
    if (d < bd) { bd = d; best = i; }
  }
  return best;
}

export function weatherPitch(src, dst, look) {
  dst.set(src);
  if (!look || (!look.mud && !look.snow && !look.stripes)) return dst;
  const W = WORLD_W, H = WORLD_H, N = W * H;
  const { x0, y0, x1, y1, cx, cy } = FIELD;
  const gx0 = x0 - WALL_PAD, gx1 = x1 + WALL_PAD, gy0 = y0 - WALL_PAD, gy1 = y1 + WALL_PAD;
  // palette index of every pixel (255: transparent)
  const idx = new Uint8Array(N), cache = new Map();
  for (let i = 0; i < N; i++) {
    const o = i * 4;
    if (src[o + 3] < 128) { idx[i] = 255; continue; }
    const key = (src[o] << 16) | (src[o + 1] << 8) | src[o + 2];
    let v = cache.get(key);
    if (v === undefined) { v = nearestIndex(src[o], src[o + 1], src[o + 2]); cache.set(key, v); }
    idx[i] = v;
  }
  const out = new Uint8Array(N);
  out.fill(255);                                    // 255: unchanged
  const set = (i, c) => { out[i] = c; };
  const rnd = new Rng(4321);
  const isGreen = (v) => v >= G_LO && v <= G_HI;
  const isLine = (v) => v === C.CHALK || v === C.WHITE;

  // Worn / churned areas: soft blobs (goalmouths, centre, a few random spots).
  const blobs = [[x0 + 18, cy, 34, 44], [x1 - 18, cy, 34, 44], [cx, cy, 30, 26]];
  for (let k = 0; k < 6; k++) {
    blobs.push([x0 + 60 + rnd.next() * (x1 - x0 - 120), y0 + 30 + rnd.next() * (y1 - y0 - 60), 10 + rnd.next() * 14, 8 + rnd.next() * 10]);
  }
  const wear = (x, y) => {
    let f = 0;
    for (let k = 0; k < blobs.length; k++) {
      const b = blobs[k], dx = (x - b[0]) / b[2], dy = (y - b[1]) / b[3];
      const v = 1 - (dx * dx + dy * dy);
      if (v > f) f = v;
    }
    return f;
  };

  // (the grass and the goal recesses under the nets; anything not green or a line is left)
  for (let y = gy0; y < gy1; y++) {
    for (let x = x0 - GOAL.depth; x <= x1 + GOAL.depth; x++) {
      const i = y * W + x, v = idx[i];
      if (v === 255) continue;
      let c = v;
      if (look.stripes && !look.snow && isGreen(c) && c < G_HI) {
        const light = (Math.floor((x - x0 + 320) / 32) & 1) === 0;
        if (light) c = c + 1;
      }
      const r = rnd.next();
      const f = (look.mud || look.snow) ? wear(x, y) + (r - 0.5) * 0.35 : 0;
      if (look.mud) {
        if (isGreen(c)) {
          if (f > 0.62) c = r < 0.18 ? C.BROWN1 : C.BROWN0;
          else if (f > 0.42) c = r < 0.55 ? C.G1 : c;
        } else if (isLine(c) && f > 0.62 && r < 0.45) c = C.BROWN1;
      }
      if (look.snow) {
        if (isGreen(c)) {
          if (f > 0.7) c = f > 0.9 && r < 0.12 ? C.G2 : r < 0.6 ? C.PALE : C.SILVER;   // trampled
          else c = r < 0.3 ? C.PALE : r > 0.93 ? C.CHALK : C.SILVER;
        } else if (isLine(c)) c = f > 0.7 && r < 0.3 ? C.G3 : C.G2;   // brushed clear
      }
      if (c !== v) set(i, c);
    }
  }
  if (look.mud) {
    // puddles: small SLATE ellipses with a STEEL glint, on the grass away from the lines
    for (let k = 0; k < 7; k++) {
      const px = Math.round(x0 + 30 + rnd.next() * (x1 - x0 - 60)), py = Math.round(y0 + 16 + rnd.next() * (y1 - y0 - 32));
      const rw = 3 + Math.floor(rnd.next() * 4), rh = 1 + Math.floor(rnd.next() * 2);
      for (let dy = -rh; dy <= rh; dy++) for (let dx = -rw; dx <= rw; dx++) {
        if ((dx * dx) / (rw * rw) + (dy * dy) / (rh * rh) > 1) continue;
        const i = (py + dy) * W + px + dx, v = out[i] === 255 ? idx[i] : out[i];
        if (isLine(v)) continue;
        set(i, dy === -rh || (dx === -rw + 1 && dy <= 0) ? C.STEEL : C.SLATE);
      }
    }
  }
  if (look.snow) {
    // snow on the terraces (outside the pitch, the boards and the goals)
    for (let y = 0; y < H; y++) for (let x = 0; x < W; x++) {
      if (x >= gx0 - 4 && x < gx1 + 4 && y >= gy0 - 11 && y < gy1 + 8) continue;
      const i = y * W + x, v = idx[i];
      if (v === C.NAVY && y % 16 === 15) { if (rnd.next() < 0.7) set(i, C.SILVER); }
      else if (v === C.NIGHT && y % 16 === 14) { if (rnd.next() < 0.35) set(i, C.PALE); }
      else if ((v === C.NIGHT || v === C.INK) && rnd.next() < 0.025) set(i, C.STEEL);
    }
  }
  for (let i = 0; i < N; i++) {
    const c = out[i];
    if (c === 255) continue;
    const o = i * 4;
    dst[o] = PAL_U8[c * 3]; dst[o + 1] = PAL_U8[c * 3 + 1]; dst[o + 2] = PAL_U8[c * 3 + 2]; dst[o + 3] = 255;
  }
  return dst;
}

// ---- cage pitch (phase 6.4, docs/specs/phase6-4-cage.md) --------------------------------------
// cagePitch(dst): the indoor cage's pitch layer (WORLD_W x WORLD_H RGBA bytes into dst), drawn
// from code like buildPitch and on the same geometry (FIELD, WALL_PAD: the engine's walls).
//   - artificial turf: bright, even green with a fine grain and the faint seams of its rolls,
//     crisp WHITE lines; the ground under the nets darker
//   - kickboards instead of advertising boards, and the far fence above them: diamond mesh over
//     the hall's back wall, posts every CAGE.postStep px, a top rail at CAGE.fenceTop; the end
//     walls (seen edge-on) run up to it as posts
//   - the hall around the cage: a tiled floor beyond the end walls and the near kickboard, a
//     back wall with steel columns, a roof girder, two hanging banners and exit signs
// External art never replaces it (the cage is its own venue, drawn to the engine's walls);
// a weather look is never applied to it (indoors is always CLEAR). Pure (no DOM); deterministic.
export function cagePitch(dst) {
  const P = new Pix(WORLD_W, WORLD_H);
  const rnd = new Rng(2468);
  const { x0, y0, x1, y1, cx, cy } = FIELD;
  const gx0 = x0 - WALL_PAD, gx1 = x1 + WALL_PAD, gy0 = y0 - WALL_PAD, gy1 = y1 + WALL_PAD;
  const top = gy0 - 10, ft = CAGE.fenceTop, step = CAGE.postStep;
  const post = (x) => (x - (gx0 - 3)) % step === 0;

  // The hall floor: dark tiles, 16 px, everywhere the cage and the back wall do not cover.
  for (let y = 0; y < WORLD_H; y++) for (let x = 0; x < WORLD_W; x++) {
    let c = C.NIGHT;
    if (x % 16 === 0 || y % 16 === 0) c = C.NAVY;
    else if (rnd.next() < 0.03) c = C.INK;
    P.set(x, y, c);
  }
  // The back wall (from the roof down to the far kickboard, between the end walls' outer
  // edges): cladding panels, steel columns, a roof girder.
  const bx0 = gx0 - 3, bx1 = gx1 + 3;
  for (let y = 0; y < top; y++) for (let x = bx0; x < bx1; x++) {
    let c = (x - bx0) % 24 === 0 ? C.INK : C.NIGHT;
    if (y < 5) c = y === 4 ? C.INK : (x + y) % 6 === 0 ? C.STEEL : C.SLATE;     // the girder (a truss)
    else if (y === 5) c = C.INK;
    P.set(x, y, c);
  }
  for (let k = 0; k < 6; k++) {                     // columns, between the fence posts
    const x = bx0 + 24 + k * 96;
    if (x + 3 > bx1) break;
    for (let y = 5; y < top; y++) { P.set(x, y, C.STEEL); P.set(x + 1, y, C.SLATE); P.set(x + 2, y, C.NAVY); }
  }
  // Two banners hung on the wall above the fence, lettered in the game's own 5x7 glyphs.
  const banner = (x, text, bg, fg) => {
    const w = text.length * 6 + 7;
    P.rect(x, 8, w, 13, bg);
    P.rect(x, 8, w, 1, C.INK); P.rect(x, 20, w, 1, C.INK);
    for (let k = 0; k < text.length; k++) {
      const g = GLYPHS[text[k]];
      for (let r = 0; r < 7; r++) for (let c = 0; c < 5; c++) if (g.charCodeAt(r * 5 + c) === 49) P.set(x + 4 + k * 6 + c, 11 + r, fg);
    }
  };
  banner(cx - 150, 'FLOODLIGHT', C.MAROON, C.CREAM);
  banner(cx + 92, 'FIVES', C.BLUE, C.WHITE);
  // Exit signs by the corners (green boxes, a white mark).
  for (const x of [bx0 + 6, bx1 - 15]) { P.rect(x, 10, 9, 5, C.G4); P.rect(x + 1, 11, 7, 3, C.G3); P.rect(x + 3, 11, 2, 3, C.WHITE); P.set(x + 5, 12, C.WHITE); }

  // Artificial turf: bright and even, a fine grain, the seams of 32 px rolls a shade darker.
  for (let y = gy0; y < gy1; y++) for (let x = gx0; x < gx1; x++) {
    const roll = Math.floor((x - x0 + 320) / 32) & 1, r = rnd.next();
    let c = C.G4;
    if ((x - x0 + 320) % 32 === 0) c = r < 0.7 ? C.G3 : C.G4;            // a seam
    else if (r < (roll ? 0.09 : 0.05)) c = C.G3;
    else if (r > 0.99) c = C.G5;
    P.set(x, y, c);
  }
  // Goal recesses: the ground under the nets (darker turf).
  for (let y = cy - GOAL.half; y <= cy + GOAL.half; y++) {
    for (let x = x0 - GOAL.depth; x < gx0; x++) P.set(x, y, rnd.next() < 0.2 ? C.G3 : C.G2);
    for (let x = gx1; x <= x1 + GOAL.depth; x++) P.set(x, y, rnd.next() < 0.2 ? C.G3 : C.G2);
  }
  // Line markings, crisp white.
  const L = C.WHITE;
  P.rect(x0, y0, x1 - x0 + 1, 1, L); P.rect(x0, y1, x1 - x0 + 1, 1, L);
  P.rect(x0, y0, 1, y1 - y0 + 1, L); P.rect(x1, y0, 1, y1 - y0 + 1, L);
  P.rect(cx, y0, 1, y1 - y0 + 1, L);
  P.ring(cx, cy, CENTRE_R, L);
  P.rect(cx - 1, cy - 1, 3, 3, L);
  P.ring(x0, cy, AREA_R, L, (px) => px > x0);
  P.ring(x1, cy, AREA_R, L, (px) => px < x1);
  P.rect(x0 + 32, cy, 2, 2, L); P.rect(x1 - 33, cy, 2, 2, L);

  // The far fence: diamond mesh over the back wall, from the top rail down to the kickboard.
  for (let y = ft; y < top; y++) for (let x = bx0; x < bx1; x++) {
    if (((x + y) & 3) === 0 || ((x - y) & 3) === 0) P.set(x, y, (x + 2 * y) % 11 === 0 ? C.STEEL : C.SLATE);
  }
  for (let x = bx0; x < bx1; x++) {
    P.set(x, ft, C.STEEL); P.set(x, ft + 1, C.SLATE);                     // top rail
    P.set(x, top - 1, C.SLATE);                                           // bottom rail
    if (post(x)) for (let y = ft; y < top; y++) { P.set(x, y, C.STEEL); P.set(x + 1, y, C.SLATE); }
  }
  // The far kickboard (it faces the camera): a dark board, a light top edge, posts' feet.
  for (let x = bx0; x < bx1; x++) {
    for (let y = top; y < gy0; y++) P.set(x, y, y < top + 2 ? C.SLATE : y > gy0 - 3 ? C.INK : C.NAVY);
    P.set(x, top, C.STEEL);
    if (post(x)) for (let y = top; y < gy0; y++) P.set(x, y, C.SLATE);
    if (x >= gx0 && x < gx1) P.set(x, gy0, C.G3);                         // contact shadow on the turf
  }
  // End walls (seen edge-on), up to the fence's top rail, with gaps for the goals.
  for (let y = ft; y < gy1 + 6; y++) {
    if (y >= cy - GOAL.half - 1 && y <= cy + GOAL.half + 1) continue;
    P.rect(gx0 - 3, y, 3, 1, C.SLATE); P.set(gx0 - 1, y, C.STEEL);
    P.rect(gx1, y, 3, 1, C.SLATE); P.set(gx1, y, C.STEEL);
    if (y >= gy0 && y < gy1) { P.set(gx0, y, C.G3); P.set(gx1 - 1, y, C.G3); }
  }
  // The near kickboard (the front fence stands on it: scene.js _fence).
  for (let x = gx0 - 3; x < gx1 + 3; x++) {
    P.set(x, gy1, C.STEEL);
    for (let y = gy1 + 1; y < gy1 + 6; y++) P.set(x, y, post(x) ? C.SLATE : C.NAVY);
    P.set(x, gy1 + 6, C.INK);
  }
  return P.rgba(dst);
}

// Paint externally generated art over the procedural atlas / pitch.
export function applyExternalArt(atlasCanvas, pitchCanvas, image, frames) {
  const actx = atlasCanvas.getContext('2d');
  for (const name in frames) {
    const f = frames[name];
    if (name === 'pitch') {
      if (f.w === WORLD_W && f.h === WORLD_H) {
        pitchCanvas.getContext('2d').drawImage(image, f.x, f.y, f.w, f.h, 0, 0, f.w, f.h);
      }
      continue;
    }
    const kit = /^kit(\d)$/.exec(name);
    if (kit && +kit[1] < KIT_COUNT && f.w !== SHEET_COLS * CELL) {
      // A player sheet with larger cells: 12 x 3 square cells of 17..32 px.
      const i = +kit[1], c = f.w / SHEET_COLS;
      if (c !== Math.floor(c) || c < CELL || c > 32 || f.h !== c * 3) continue;
      const perRow = Math.floor(ATLAS_W / f.w);
      const x = (i % perRow) * f.w, y = KIT_BIG_Y + Math.floor(i / perRow) * f.h;
      actx.clearRect(x, y, f.w, f.h);
      actx.drawImage(image, f.x, f.y, f.w, f.h, x, y, f.w, f.h);
      KIT.x[i] = x; KIT.y[i] = y; KIT.cell[i] = c;
      continue;
    }
    const r = NAMED_REGIONS[name];
    if (!r || r[2] !== f.w || r[3] !== f.h) continue;
    actx.clearRect(r[0], r[1], r[2], r[3]);
    actx.drawImage(image, f.x, f.y, f.w, f.h, r[0], r[1], r[2], r[3]);
  }
}

// ---- career kits ------------------------------------------------------------
// Career matches repaint all KIT_COUNT player sheets in club colours and put the
// default sheets back afterwards. The atlas canvas is read exactly once (the
// snapshot in captureDefaultKits); everything after that is putImageData only.
//
// Generated mode (KIT.cell[0] !== CELL after applyExternalArt): every sheet is a
// per-pixel palette remap of the generated kit0 sheet taken from the snapshot, laid
// out like applyExternalArt does. Code-drawn mode: every sheet is redrawn with
// playerFrame at (0, i * SHEET_H).

let kitSnap = null;                                // ImageData of the whole default atlas
const kitSnapX = new Int16Array(KIT_COUNT), kitSnapY = new Int16Array(KIT_COUNT);
const kitSnapCell = new Int16Array(KIT_COUNT);
let palLookup = null;                              // packed 0xRRGGBB -> palette index

function paletteLookup() {
  if (palLookup === null) {
    palLookup = new Map();
    for (let i = 0; i < 32; i++) {
      palLookup.set((PAL_U8[i * 3] << 16) | (PAL_U8[i * 3 + 1] << 8) | PAL_U8[i * 3 + 2], i);
    }
  }
  return palLookup;
}

// Once at boot, after applyExternalArt and before any paintKits.
export function captureDefaultKits(atlasCanvas) {
  kitSnap = atlasCanvas.getContext('2d').getImageData(0, 0, ATLAS_W, ATLAS_H);
  kitSnapX.set(KIT.x); kitSnapY.set(KIT.y); kitSnapCell.set(KIT.cell);
}

// specs: up to KIT_COUNT entries of { shirt, shirtD, shorts, shortsD, socks, trim, skin,
// skinD, hair, hairHi, gk } (palette indices; gk boolean), by sheet; a missing or null entry
// leaves its sheet as it is (a side with fewer substitutes, or a list of the first ten). Sets
// KIT.x/y/cell for the sheets painted. The caller re-uploads the texture (Renderer.updateTexture).
export function paintKits(atlasCanvas, specs) {
  if (kitSnap === null) captureDefaultKits(atlasCanvas);   // still the default atlas here
  const ctx = atlasCanvas.getContext('2d');
  const c = kitSnapCell[0];
  if (c !== CELL) {
    const w = SHEET_COLS * c, h = 3 * c;
    const perRow = Math.floor(ATLAS_W / w);
    const bx = kitSnapX[0], by = kitSnapY[0];
    const src = kitSnap.data;
    const lookup = paletteLookup();
    // Index of each base pixel in the palette, or 255 when it is not an exact palette
    // colour (transparent pixels included): those are copied unchanged.
    const idx = new Uint8Array(w * h);
    for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) {
      const o = ((by + y) * ATLAS_W + bx + x) * 4;
      const p = src[o + 3] === 255 ? lookup.get((src[o] << 16) | (src[o + 1] << 8) | src[o + 2]) : undefined;
      idx[y * w + x] = p === undefined ? 255 : p;
    }
    const remap = new Uint8Array(32);
    for (let i = 0; i < KIT_COUNT; i++) {
      const s = specs[i];
      if (!s) continue;
      for (let k = 0; k < 32; k++) remap[k] = k;
      remap[C.SKY] = s.shirt; remap[C.BLUE] = s.shirtD; remap[C.CYAN] = s.shirt;
      remap[C.WHITE] = s.shorts; remap[C.CHALK] = s.shorts;
      remap[C.SILVER] = s.shortsD; remap[C.PALE] = s.shortsD;
      remap[C.SKIN] = s.skin; remap[C.TAN] = s.skinD; remap[C.SALMON] = s.skinD;
      remap[C.BROWN0] = s.hair; remap[C.BROWN1] = s.hairHi;
      const img = new ImageData(w, h);
      const d = img.data;
      for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) {
        const o = (y * w + x) * 4, so = ((by + y) * ATLAS_W + bx + x) * 4, p = idx[y * w + x];
        if (p === 255) {
          d[o] = src[so]; d[o + 1] = src[so + 1]; d[o + 2] = src[so + 2]; d[o + 3] = src[so + 3];
        } else {
          const q = remap[p] * 3;
          d[o] = PAL_U8[q]; d[o + 1] = PAL_U8[q + 1]; d[o + 2] = PAL_U8[q + 2]; d[o + 3] = 255;
        }
      }
      const x = (i % perRow) * w, y = KIT_BIG_Y + Math.floor(i / perRow) * h;
      ctx.putImageData(img, x, y);
      KIT.x[i] = x; KIT.y[i] = y; KIT.cell[i] = c;
    }
  } else {
    const t = new Pix(CELL, CELL);
    const sheet = new Pix(SHEET_COLS * CELL, SHEET_H);
    for (let i = 0; i < KIT_COUNT; i++) {
      const s = specs[i];
      if (!s) continue;
      const k = {
        shirt: s.shirt, shirtD: s.shirtD, shorts: s.shorts, socks: s.socks, trim: s.trim,
        boots: C.INK, skin: s.skin, skinD: s.skinD, hair: s.hair,
      };
      if (s.gk) k.glove = C.WHITE;          // key absent otherwise: procgen tests k.glove !== undefined
      sheet.clear();
      for (let dir = 0; dir < 3; dir++) for (let col = 0; col < SHEET_COLS; col++) {
        playerFrame(t, dir, col, k);
        t.blit(sheet, col * CELL, dir * CELL);
      }
      const img = new ImageData(sheet.w, sheet.h);
      const d = img.data;
      for (let j = 0; j < sheet.d.length; j++) {
        const p = sheet.d[j];
        if (p === C.NONE) continue;
        d[j * 4] = PAL_U8[p * 3]; d[j * 4 + 1] = PAL_U8[p * 3 + 1]; d[j * 4 + 2] = PAL_U8[p * 3 + 2];
        d[j * 4 + 3] = 255;
      }
      ctx.putImageData(img, 0, i * SHEET_H);
      KIT.x[i] = 0; KIT.y[i] = i * SHEET_H; KIT.cell[i] = CELL;
    }
  }
}

// Puts the default atlas and KIT layout back (no-op before captureDefaultKits).
export function restoreKits(atlasCanvas) {
  if (kitSnap === null) return;
  atlasCanvas.getContext('2d').putImageData(kitSnap, 0, 0);
  KIT.x.set(kitSnapX); KIT.y.set(kitSnapY); KIT.cell.set(kitSnapCell);
}
